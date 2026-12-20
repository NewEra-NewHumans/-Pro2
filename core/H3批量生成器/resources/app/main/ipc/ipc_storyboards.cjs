"use strict";
const { swallow: __swallow } = require("../core/swallow.cjs");

/**
 * 定稿分镜同步与单格重绘 IPC 路由模块（从 main.cjs 独立拆分）
 */

const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

function registerStoryboardsIpc({
  handle,
  engine,
  DEFAULT_WORKSPACE_PATHS,
  WORKFLOW_ROOT_DIR,
  PYTHON_CMD,
  LOCAL_API_TOKEN,
}) {
  function syncFinalScriptsToStoryboards(sbDir, finalScriptDir, promptDir) {
    const scriptMtimeMap = new Map();
    if (!finalScriptDir || !fs.existsSync(finalScriptDir)) return scriptMtimeMap;

    const titleNormalizeMap = {
      "土豆里藏着父亲的一生": "藏在土豆里的金块",
      "1030藏在土豆里的金块": "藏在土豆里的金块",
      "1030白漆底下是金子": "白漆底下是金子",
      "1030黄金竹炭": "黄金竹炭",
      "黑炭里的真金": "黄金竹炭",
      "黑布底下的黄金山洞": "黄金山洞的考验",
      "后备箱的金砖": "废车里的黄金家底",
      "后备箱里的金砖": "废车里的黄金家底",
      "1028嫁妆银镯": "嫁妆银镯",
      "1028泥坑里的皇冠": "泥坑里的皇冠",
      "1028宝妈帮盲人": "泥水里的白手帕",
      "1027改造破旧飞机仓": "改造破旧飞机仓",
      "剧本定稿_教堂内的演讲": "教堂里的最后一通语音",
    };

    const fallbackImgDirMap = {};

    // 预扫描 workspace_data/定稿分镜 下所有子文件夹，方便按文件夹名快速匹配，同时收集散落在目录下的定稿剧本
    const animFolderIndex = new Map();
    const extraFinalMdFiles = [];
    const scanFinalPanelsRoot = (rootDir, isNestedDateTree = false) => {
      try {
        if (!rootDir || !fs.existsSync(rootDir)) return;
        for (const item of fs.readdirSync(rootDir)) {
          if (item === "完成" || item === "_拼图预览" || item === "zc" || item.startsWith(".")) continue;
          const itemFull = path.join(rootDir, item);
          try {
            if (!fs.statSync(itemFull).isDirectory()) continue;
            if (!isNestedDateTree) {
              animFolderIndex.set(item, itemFull);
              for (const sf of fs.readdirSync(itemFull)) {
                if (sf.endsWith(".md") && /定稿/.test(sf) && !sf.endsWith("_提示词.md")) {
                  extraFinalMdFiles.push(path.join(itemFull, sf));
                }
              }
            }
            for (const sub of fs.readdirSync(itemFull)) {
              if (sub === "完成" || sub === "_拼图预览" || sub === "zc") continue;
              const subFull = path.join(itemFull, sub);
              try {
                if (!fs.statSync(subFull).isDirectory()) continue;
                if (!isNestedDateTree) {
                  animFolderIndex.set(sub, subFull);
                } else {
                  for (const leaf of fs.readdirSync(subFull)) {
                    if (leaf === "完成" || leaf === "_拼图预览" || leaf === "zc") continue;
                    const leafFull = path.join(subFull, leaf);
                    try {
                      if (fs.statSync(leafFull).isDirectory()) {
                        animFolderIndex.set(leaf, leafFull);
                        for (const sf of fs.readdirSync(leafFull)) {
                          if (sf.endsWith(".md") && /定稿/.test(sf) && !sf.endsWith("_提示词.md")) {
                            extraFinalMdFiles.push(path.join(leafFull, sf));
                          }
                        }
                      }
                    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_storyboards.cjs:scanFinalPanelsRoot", _swallowErr); }
                  }
                }
              } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_storyboards.cjs:scanFinalPanelsRoot", _swallowErr); }
            }
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_storyboards.cjs:scanFinalPanelsRoot", _swallowErr); }
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_storyboards.cjs:scanFinalPanelsRoot", _swallowErr); }
    };
    scanFinalPanelsRoot(engine.proMeta.finalPanelsDir || DEFAULT_WORKSPACE_PATHS.finalPanelsDir, false);

    // 预扫描 h3_prompts 中的 图片文件夹 映射 + 每段（1-1、1-2...）精确绑定的图片文件名列表
    const promptImgDirMap = new Map();
    const promptSegImgMap = new Map();
    const promptOnlyFileMap = new Map();
    try {
      if (promptDir && fs.existsSync(promptDir)) {
        for (const pf of fs.readdirSync(promptDir)) {
          if (!pf.endsWith("_提示词.md")) continue;
          const fullPf = path.join(promptDir, pf);
          const rawName = pf.replace(/_提示词\.md$/i, "").replace(/^\d{4}/, "").trim();
          const normName = titleNormalizeMap[rawName] || rawName;
          const txt = fs.readFileSync(fullPf, "utf8");
          promptOnlyFileMap.set(normName, fullPf);
          const m = txt.match(/图片文件夹[：:]\s*([^\r\n]+)/);
          if (m && m[1]) {
            const pDir = m[1].trim();
            if (fs.existsSync(pDir)) promptImgDirMap.set(normName, pDir);
          }
          const segMap = promptSegImgMap.get(normName) || new Map();
          let curPromptSeg = "";
          for (const pl of txt.split(/\r?\n/)) {
            const sm = pl.match(/^##\s+(\d+-\d+)/);
            if (sm) {
              curPromptSeg = sm[1];
              if (!segMap.has(curPromptSeg)) segMap.set(curPromptSeg, []);
              continue;
            }
            const im = pl.match(/^图片[：:]\s*(.+)$/);
            if (im && curPromptSeg) {
              const list = segMap.get(curPromptSeg) || [];
              for (const rawPart of im[1].split(/\s*[|｜,]\s*|(?<=\.(?:png|jpe?g|webp|bmp|gif|svg))\s*[，、;；]\s*/i)) {
                const cleanPart = rawPart.trim().replace(/^["'`]+|["'`]+$/g, "");
                if (/\.(?:png|jpg|jpeg|webp)$/i.test(cleanPart) && !list.includes(cleanPart)) {
                  list.push(cleanPart);
                }
              }
              for (const fnMatch of im[1].matchAll(/\b(\d{1,3}(?:-\d+)?(?:\s*\(\d+\))?\.(?:png|jpg|jpeg|webp))/gi)) {
                if (!list.includes(fnMatch[1])) list.push(fnMatch[1]);
              }
              segMap.set(curPromptSeg, list);
            }
          }
          if (segMap.size > 0) promptSegImgMap.set(normName, segMap);
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_storyboards.cjs:syncFinalScriptsToStoryboards", _swallowErr); }

    // 1. 聚合 02_定稿 与 D:\动画 下的所有定稿文件（含无剧本的纯提示词项目）
    const scriptGroups = new Map();
    const registerScriptFile = (fullPath, isFromMainDir, isFromPromptOnly = false) => {
      const f = path.basename(fullPath);
      if (!f.endsWith(".md")) return;
      let st;
      try {
        st = fs.statSync(fullPath);
        if (!st.isFile()) return;
      } catch {
        return;
      }
      let rawTitle = f
        .replace(/_(?:完整定稿_剧情版与生成版|生成版定稿|剧情版定稿|定稿剧本|定稿|提示词)\.md$/i, "")
        .replace(/^剧本定稿_/, "剧本定稿_")
        .replace(/\.md$/i, "")
        .replace(/^\d{4}/, "")
        .trim();
      const cleanName = titleNormalizeMap[rawTitle] || titleNormalizeMap[f.replace(/\.md$/i, "")] || rawTitle;
      if (!scriptGroups.has(cleanName)) {
        scriptGroups.set(cleanName, {
          cleanName,
          genPath: "",
          plotPath: "",
          singlePath: "",
          mtimeMs: 0,
          dateStr: "",
          isFromPromptOnly: Boolean(isFromPromptOnly),
        });
      }
      const entry = scriptGroups.get(cleanName);
      if (!isFromPromptOnly) entry.isFromPromptOnly = false;
      const isCanonical = rawTitle === cleanName;
      if (f.includes("生成版")) {
        if (!entry.genPath || (isCanonical && isFromMainDir)) entry.genPath = fullPath;
      } else if (f.includes("剧情版")) {
        if (!entry.plotPath || (isCanonical && isFromMainDir)) entry.plotPath = fullPath;
      } else {
        if (!entry.singlePath || (isCanonical && isFromMainDir)) entry.singlePath = fullPath;
      }

      if (st.mtimeMs > entry.mtimeMs) {
        entry.mtimeMs = st.mtimeMs;
        const d = st.mtime;
        entry.dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      }
    };

    try {
      for (const f of fs.readdirSync(finalScriptDir)) {
        registerScriptFile(path.join(finalScriptDir, f), true, false);
      }
      for (const extraFull of extraFinalMdFiles) {
        registerScriptFile(extraFull, false, false);
      }
      for (const [normName, fullPf] of promptOnlyFileMap.entries()) {
        if (!scriptGroups.has(normName) && promptImgDirMap.has(normName)) {
          registerScriptFile(fullPf, false, true);
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_storyboards.cjs:syncFinalScriptsToStoryboards", _swallowErr); }

    for (const [cleanName, entry] of scriptGroups.entries()) {
      scriptMtimeMap.set(cleanName, entry.mtimeMs);
      const genTxt = entry.genPath ? fs.readFileSync(entry.genPath, "utf8") : "";
      const plotTxt = entry.plotPath ? fs.readFileSync(entry.plotPath, "utf8") : "";
      const singleTxt = entry.singlePath ? fs.readFileSync(entry.singlePath, "utf8") : "";
      const combinedTxt = `${genTxt}\n${plotTxt}\n${singleTxt}`;

      // 2. 自动定位该定稿对应的图片文件夹
      let imgDir = "";
      const pathMatches = combinedTxt.match(/[C-Z]:\\动画\\[^`"'）)>|\r\n]+/g) || [];
      for (const rawP of pathMatches) {
        let candidate = rawP
          .replace(/\\(?:_拼图预览|zc|完成)(?:\\.*)?$/i, "")
          .replace(/\\[^\\]+\.(?:png|jpg|jpeg|webp|md)$/i, "")
          .replace(/[\\/\s]+$/, "")
          .trim();
        if (candidate && !candidate.includes("\\完成\\") && fs.existsSync(candidate)) {
          try {
            if (fs.statSync(candidate).isDirectory()) {
              imgDir = candidate;
              break;
            }
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_storyboards.cjs:syncFinalScriptsToStoryboards", _swallowErr); }
        }
      }

      if (!imgDir && promptImgDirMap.has(cleanName)) {
        imgDir = promptImgDirMap.get(cleanName);
      }

      if (!imgDir) {
        const tokenMatches = combinedTxt.match(/\b((?:09|10|11|12)\d{2}[\u4e00-\u9fa5A-Za-z0-9_-]+)/g) || [];
        for (const rawTok of tokenMatches) {
          const cleanTok = rawTok.replace(/-\d+张.*$/, "").trim();
          if (animFolderIndex.has(cleanTok)) {
            imgDir = animFolderIndex.get(cleanTok);
            break;
          }
          for (const [k, v] of animFolderIndex.entries()) {
            if (k === cleanTok || k.startsWith(cleanTok) || cleanTok.startsWith(k)) {
              imgDir = v;
              break;
            }
          }
          if (imgDir) break;
        }
      }

      if (!imgDir && fallbackImgDirMap[cleanName] && fs.existsSync(fallbackImgDirMap[cleanName])) {
        imgDir = fallbackImgDirMap[cleanName];
      }

      if (!imgDir || !fs.existsSync(imgDir)) continue;

      const folderKeyOverrideMap = {
        "藏在土豆里的金块": "土豆里藏着父亲的一生",
        "白漆底下是金子": "1030白漆底下是金子",
      };
      const baseFolderName = path.basename(imgDir);
      const isGenericFolder = /^(?:新建文件夹|New\s*Folder|Downloads|Desktop)/i.test(baseFolderName);
      const folderKey =
        folderKeyOverrideMap[cleanName] ||
        (entry.isFromPromptOnly || isGenericFolder ? cleanName : baseFolderName);
      const outPanelDir = path.join(sbDir, folderKey, "_final_panels");
      const manifestPath = path.join(outPanelDir, "manifest.json");

      // 如果已有版本匹配的 manifest.json 且剧本未更新，仅补充 cleanName 与最新 scriptMtime
      if (fs.existsSync(manifestPath)) {
        try {
          const oldMf = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
          if (oldMf && oldMf.version === 10 && Array.isArray(oldMf.groups) && oldMf.groups.length > 0) {
            if (oldMf.scriptMtime && oldMf.scriptMtime >= entry.mtimeMs) {
              if (oldMf.cleanName !== cleanName) {
                oldMf.cleanName = cleanName;
                fs.writeFileSync(manifestPath, JSON.stringify(oldMf, null, 2), "utf8");
              }
              continue;
            }
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_storyboards.cjs:syncFinalScriptsToStoryboards", _swallowErr); }
      }

      // 3. 读取图片文件夹中的所有分镜与资产图（按自然序号排序，数字编号图排前、命名资产图随后，过滤 000 封面海报图）
      let allImgFiles = [];
      try {
        allImgFiles = fs
          .readdirSync(imgDir)
          .filter((fn) => /\.(png|jpg|jpeg|webp)$/i.test(fn) && !/^grid_/i.test(fn))
          .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_storyboards.cjs:syncFinalScriptsToStoryboards", _swallowErr); }
      if (!allImgFiles.length) continue;

      const isCoverZero = (fn) => /^0+(?:\s*\(\d+\))?\.(png|jpg|jpeg|webp)$/i.test(fn);
      const isNumberedShot = (fn) =>
        /^\d{1,3}(?:-\d+)?(?:\s*\(\d+\))?\.(png|jpg|jpeg|webp)$/i.test(fn) && !isCoverZero(fn);
      const validImgFiles = allImgFiles.filter((fn) => !isCoverZero(fn));
      const numberedImgs = validImgFiles.filter((fn) => isNumberedShot(fn));
      const assetImgs = validImgFiles.filter((fn) => !isNumberedShot(fn));
      // 将全部有效图片（数字场景/分镜图 + 命名定妆/道具图）统一纳入候选池，确保混合命名文件夹中「本段用图」点名的任意资产图均不丢失
      const storyboardImgs = [...numberedImgs, ...assetImgs];

      // 检测同名不同后缀（如 002.png 场景图 vs 002.jpg 人物定妆图），冲突时保留扩展名区分
      const stemCounts = new Map();
      for (const fn of storyboardImgs) {
        const stem = fn.replace(/\.(png|jpg|jpeg|webp)$/i, "").toLowerCase();
        stemCounts.set(stem, (stemCounts.get(stem) || 0) + 1);
      }

      // 智能识别图片视觉层级：0=场景/分镜图（排最前），1=人物定妆/三视图/肖像（排第二），2=道具卡（排第三）
      const escapeRegExpStr = (s) => String(s || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const getAssetVisualRank = (fn) => {
        if (/^P\d+_/i.test(fn) || /道具/.test(fn)) return 2;
        if (/^C\d+_/i.test(fn) || /肖像|定妆|三视图|角色/.test(fn)) return 1;
        if (/^S\d+_/i.test(fn)) return 0;
        const tblRe = new RegExp(`\\|\\s*\`?${escapeRegExpStr(fn)}\`?\\s*\\|[^\\r\\n]*`, "i");
        const tblMatch = combinedTxt.match(tblRe);
        if (tblMatch) {
          if (/道具/.test(tblMatch[0]) && !/场景/.test(tblMatch[0])) return 2;
          if (/三视图|定妆|肖像/.test(tblMatch[0])) return 1;
        }
        return 0;
      };

      // 确保输出目录存在并同步最新图片到 _final_panels 下（防止旧缓存错位）
      try {
        fs.mkdirSync(outPanelDir, { recursive: true });
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_storyboards.cjs:syncFinalScriptsToStoryboards", _swallowErr); }

      const resolveShotPath = (fileName, idx) => {
        const srcPath = path.join(imgDir, fileName);
        const ext = path.extname(fileName) || ".png";
        const dstPath = path.join(outPanelDir, `shot_${String(idx + 1).padStart(3, "0")}${ext}`);
        try {
          fs.copyFileSync(srcPath, dstPath);
          return dstPath;
        } catch {
          return srcPath;
        }
      };

      const shotItems = storyboardImgs.map((fn, idx) => {
        const stem = fn.replace(/\.(png|jpg|jpeg|webp)$/i, "");
        const hasCollision = (stemCounts.get(stem.toLowerCase()) || 0) > 1;
        const displayLbl = hasCollision ? fn : stem;
        return {
          shotNo: idx + 1,
          fileName: fn,
          shortLabel: displayLbl,
          label: displayLbl,
          visualRank: getAssetVisualRank(fn),
          prefixNum: (fn.match(/^(\d+)/) || ["", ""])[1],
          path: resolveShotPath(fn, idx),
        };
      });

      // 4. 解析生成版/定稿正文中的场次（第X场）与分段（段 X-Y）
      // 优先选择包含最多分段标题（### 段 X-Y / ### X-Y）的文本源；若《爸爸吃饱了》生成版仅写了第一场，则合并剧情版与生成版
      const countSegHeaders = (txt) =>
        (
          String(txt || "").match(
            /^#{2,4}\s*(?:生成段\s*`?\d+-\d+[a-z]?`?|段\s*`?\d+-\d+[a-z]?`?|第\s*\d+\s*段|第\s*`?\d+-\d+[a-z]?`?\s*段|段落\s*`?\d+-\d+[a-z]?`?|`?\d+-\d+[a-z]?`?)/gim
          ) || []
        ).length;
      let parseSource = genTxt || singleTxt || plotTxt;
      if (genTxt && plotTxt && countSegHeaders(plotTxt) > countSegHeaders(genTxt)) {
        parseSource = plotTxt + "\n\n" + genTxt;
      }
      const lines = parseSource.split(/\r?\n/);

      const escapeHtml = (s) =>
        String(s || "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");

      const formatBodyToHtml = (bodyLines) => {
        const htmlParts = [];
        for (const rawLine of bodyLines) {
          const line = rawLine.trim();
          if (!line || line === "---") continue;
          if (/^-\s*\*\*(衔接|计时依据|标记)\*\*/.test(line)) continue;
          if (/^\*\*【调用微切片】\*\*/.test(line)) continue;
          // 过滤重复的本段用图/对应实拍图（已在段落卡片头部药丸展示）
          if (/^(?:[-*]\s*)?\*\*(?:本段)?(?:用图|对应实拍图)[^*]*\*\*/.test(line)) continue;

          // 起始/结尾状态或情绪曲线等结构化小标签行
          const metaTagMatch = line.match(/^(?:[-*]\s*)?\*\*(起始状态|结尾状态|情绪曲线|本场场景|场景设定|光源|核心道具)\*\*\s*[：:]\s*(.+)$/);
          if (metaTagMatch) {
            const tagKey = escapeHtml(metaTagMatch[1]);
            const tagVal = escapeHtml(metaTagMatch[2])
              .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
              .replace(/`([^`]+)`/g, "<code>$1</code>");
            htmlParts.push(
              `<div class="sb-meta-row"><span class="sb-meta-tag">${tagKey}</span><span class="sb-meta-val">${tagVal}</span></div>`
            );
            continue;
          }

          // 镜头标题行
          if (/^(?:-\s*)?\*\*(?:镜\s*\d+|第\s*\d+\s*镜)[^*]*\*\*/.test(line)) {
            const rawLens = line.replace(/^-\s*/, "");
            const lensMatch = rawLens.match(/^\*\*([^*]+)\*\*\s*[：:]?\s*(.*)$/);
            if (lensMatch) {
              const headText = escapeHtml(lensMatch[1].trim());
              const restText = lensMatch[2]
                ? escapeHtml(lensMatch[2].trim())
                    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
                    .replace(/`([^`]+)`/g, "<code>$1</code>")
                : "";
              htmlParts.push(
                `<div class="sb-shot-header"><span class="sb-shot-pill">🎬 ${headText}</span>${
                  restText ? `<span class="sb-shot-inline-desc">${restText}</span>` : ""
                }</div>`
              );
            } else {
              const cleanLens = escapeHtml(rawLens).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
              htmlParts.push(`<div class="sb-shot-header"><span class="sb-shot-pill">🎬 ${cleanLens}</span></div>`);
            }
            continue;
          }
          // 切镜提示行
          if (line.startsWith("✂") || line.startsWith("`✂")) {
            htmlParts.push(`<div class="sb-cut-line">${escapeHtml(line.replace(/`/g, ""))}</div>`);
            continue;
          }
          // 菲语台词行 <d>[Filipino] ...</d>（中文）
          const dMatch = line.match(/<d>\[[^\]]*\]\s*([^<]+)<\/d>\s*(?:[（(]([^）)]+)[）)])?/);
          if (dMatch) {
            const fil = escapeHtml(dMatch[1].trim());
            const zh = dMatch[2] ? escapeHtml(dMatch[2].trim()) : "";
            const prefixPart = line.split("<d>")[0].replace(/^[-*]\s*/, "").trim();
            const spkClean = prefixPart
              ? escapeHtml(prefixPart.replace(/\*\*/g, "").replace(/[：:]$/, "").trim())
              : "台词";
            htmlParts.push(
              `<div class="sb-dialogue-box">` +
                `<div class="sb-dlg-top"><span class="sb-dlg-spk">💬 ${spkClean}</span>` +
                (zh ? `<span class="sb-dlg-zh">「${zh}」</span>` : "") +
                `</div>` +
                `<div class="sb-dlg-fil">"${fil}"</div>` +
                `</div>`
            );
            continue;
          }
          // 角色对白行 **Role**：...
          const spkMatch = line.match(/^(?:[-*]\s*)?\*\*([^*]{1,25})\*\*(?:（([^）]*)）)?[：:]\s*(.+)$/);
          if (spkMatch && !/^(起始状态|结尾状态|用图|情绪曲线|声音|镜头与动作明细|本场|场景设定|光源|道具)/.test(spkMatch[1])) {
            const spkName = escapeHtml(spkMatch[1].trim());
            const spkMood = spkMatch[2] ? escapeHtml(spkMatch[2].trim()) : "";
            const spkBody = escapeHtml(spkMatch[3].trim())
              .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
              .replace(/\*([^*]+)\*/g, "<i>$1</i>");
            htmlParts.push(
              `<div class="sb-dialogue-box">` +
                `<div class="sb-dlg-top"><span class="sb-dlg-spk">💬 ${spkName}${spkMood ? ` · ${spkMood}` : ""}</span></div>` +
                `<div class="sb-dlg-zh">${spkBody}</div>` +
                `</div>`
            );
            continue;
          }
          // 常规动作、人物表情或状态描述
          let formatted = escapeHtml(line.replace(/^[-*]\s+/, ""))
            .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
            .replace(/`([^`]+)`/g, "<code>$1</code>");
          htmlParts.push(`<div class="sb-action-line">${formatted}</div>`);
        }
        return htmlParts.join("");
      };

      const plotSegMap = new Map();
      const plotSceneMap = new Map();
      if (plotTxt) {
        const pLines = plotTxt.split(/\r?\n/);
        let pScene = "";
        let pSeg = "";
        let pSegLines = [];
        let pSceneLines = [];
        const flushPlotSeg = () => {
          if (pSeg && pSegLines.length > 0) {
            plotSegMap.set(pSeg, formatBodyToHtml(pSegLines));
          }
          pSeg = "";
          pSegLines = [];
        };
        const flushPlotScene = () => {
          flushPlotSeg();
          if (pScene && pSceneLines.length > 0) {
            plotSceneMap.set(pScene, formatBodyToHtml(pSceneLines));
          }
          pSceneLines = [];
        };
        for (const rawPl of pLines) {
          const pl = rawPl.trim();
          const pSceneM =
            pl.match(/^#{1,4}\s*(?:[一二三四五六七八九十]+、)?(第[一二三四五六七八九十\d]+场)\s*[｜|：:\s—-]*(.*)$/) ||
            pl.match(/^\*\*(第[一二三四五六七八九十\d]+场)\s*[｜|：:\s—-]*([^*]+)\*\*$/);
          if (pSceneM) {
            flushPlotScene();
            pScene = pSceneM[1].trim();
            continue;
          }
          const pSegM =
            pl.match(
              /^#{2,4}\s*(?:生成段\s*`?(\d+-\d+[a-z]?)`?|段\s*`?(\d+-\d+[a-z]?)`?|第\s*\d+\s*段[：:\s]*`?(\d+-\d+[a-z]?)`?|第\s*`?(\d+-\d+[a-z]?)`?\s*段|段落\s*`?(\d+-\d+[a-z]?)`?|`?(\d+-\d+[a-z]?)`?)(?:[｜|：:\s—-]*(.*))?$/i
            ) || pl.match(/^[-*]\s*\*\*(\d+-\d+[a-z]?)（([^）]+)）\*\*[：:]\s*(.*)$/i);
          if (pSegM) {
            flushPlotSeg();
            const isB = pl.startsWith("-") || pl.startsWith("*");
            pSeg = isB ? pSegM[1] : (pSegM[1] || pSegM[2] || pSegM[3] || pSegM[4] || pSegM[5] || pSegM[6]);
            if (isB && pSegM[3]) pSegLines.push(pSegM[3].trim());
            else if (!isB && pSegM[7]) pSegLines.push(`**${pSegM[7].trim()}**`);
            continue;
          }
          if (pSeg) pSegLines.push(rawPl);
          else if (pScene) pSceneLines.push(rawPl);
        }
        flushPlotScene();
      }

      const parsedScenes = [];
      let curScene = null;
      let curSeg = null;
      const imgTokenRegex = /\b(\d{1,3}(?:-\d+)?(?:\s*\(\d+\))?\.(?:png|jpg|jpeg|webp))/gi;
      const backtickImgRegex = /`([^`\r\n/|]+?\.(?:png|jpg|jpeg|webp))`/gi;
      const pushExplicitImg = (arr, fn) => {
        const cleanFn = String(fn || "").trim();
        if (!cleanFn || isCoverZero(cleanFn)) return;
        if (!arr.some((x) => x.toLowerCase() === cleanFn.toLowerCase())) {
          arr.push(cleanFn);
        }
      };

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];

        // 匹配场次标题：# 第一场... / ## 第一场... / ### 第一场... / **第一场｜...**
        const sceneMatch =
          line.match(/^#{1,4}\s*(?:[一二三四五六七八九十]+、)?(第[一二三四五六七八九十\d]+场)\s*[｜|：:\s—-]*(.*)$/) ||
          line.match(/^\*\*(第[一二三四五六七八九十\d]+场)\s*[｜|：:\s—-]*([^*]+)\*\*$/);
        if (sceneMatch) {
          const sBadge = sceneMatch[1].trim();
          const sRest = sceneMatch[2]
            .replace(/\*\*$/g, "")
            .replace(/（对应[^）]*）/g, "")
            .trim();
          let existingScene = parsedScenes.find((s) => s.sceneBadge === sBadge);
          if (!existingScene) {
            existingScene = {
              sceneBadge: sBadge,
              sceneMeta: sRest,
              segments: [],
              bodyLines: [],
            };
            parsedScenes.push(existingScene);
          } else if (sRest && sRest.length > existingScene.sceneMeta.length) {
            existingScene.sceneMeta = sRest;
          }
          curScene = existingScene;
          curSeg = null;
          continue;
        }

        // 匹配分段标题：### 生成段 1-1｜... / ### 段 `1-1`｜... / ### 第 1 段：`1-1`... / #### 段落 1-1... / #### 1-1｜... / - **1-1（...）**：...
        const segMatch =
          line.match(
            /^#{2,4}\s*(?:生成段\s*`?(\d+-\d+[a-z]?)`?|段\s*`?(\d+-\d+[a-z]?)`?|第\s*\d+\s*段[：:\s]*`?(\d+-\d+[a-z]?)`?|第\s*`?(\d+-\d+[a-z]?)`?\s*段|段落\s*`?(\d+-\d+[a-z]?)`?|`?(\d+-\d+[a-z]?)`?)(?:[｜|：:\s—-]*(.*))?$/i
          ) || line.match(/^[-*]\s*\*\*(\d+-\d+[a-z]?)（([^）]+)）\*\*[：:]\s*(.*)$/i);
        if (segMatch) {
          const isBulletSeg = line.startsWith("-") || line.startsWith("*");
          const segIdNum = isBulletSeg
            ? segMatch[1]
            : segMatch[1] || segMatch[2] || segMatch[3] || segMatch[4] || segMatch[5] || segMatch[6];
          const segRest = isBulletSeg ? `${segMatch[2]}｜${segMatch[3]}` : (segMatch[7] || "").trim();
          const sceneIdxNum = parseInt(segIdNum.split("-")[0], 10) || 1;
          const cnNums = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
          const expectedBadge = `第${cnNums[sceneIdxNum] || sceneIdxNum}场`;

          if (!curScene || curScene.sceneBadge !== expectedBadge) {
            let targetScene = parsedScenes.find((s) => s.sceneBadge === expectedBadge);
            if (!targetScene) {
              targetScene = {
                sceneBadge: expectedBadge,
                sceneMeta: "",
                segments: [],
                bodyLines: [],
              };
              parsedScenes.push(targetScene);
            }
            curScene = targetScene;
          }

          const durMatch = segRest.match(/(\d+(?:\.\d+)?)\s*(?:秒|s\b)/i);
          const cleanSegTitle = segRest
            .replace(/^[（(]\s*\d+(?:\.\d+)?\s*(?:秒|s)\s*[）)]$/i, "")
            .replace(/^[（(]\s*\d+\s*(?:秒|s)\s*[｜|·]\s*/i, "")
            .replace(/[｜|·]\s*\d+\s*(?:秒|s)\s*[）)]?$/i, "")
            .replace(/（时长[：:]\s*\d+秒[^）]*）/g, "")
            .replace(/[｜|]\s*`?\d{1,3}[^`]*$/g, "")
            .replace(/^[（(]\s*\d+(?:\.\d+)?\s*(?:秒|s)$/i, "")
            .replace(/[）)]$/, "")
            .trim();

          // 如果同名段已存在（如先扫了剧情版 bullet，再扫到生成版详细段落），则合并更新
          let existingSeg = curScene.segments.find((x) => x.segNum === segIdNum);
          if (!existingSeg) {
            existingSeg = {
              segNum: segIdNum,
              id: `段 ${segIdNum}`,
              title: cleanSegTitle || `段 ${segIdNum}`,
              rawHeader: line.replace(/^#{2,4}\s*/, "").trim(),
              durationSec: durMatch ? Math.round(parseFloat(durMatch[1])) : 0,
              hasExplicitUseLine: false,
              explicitFiles: [],
              bodyLines: [],
            };
            curScene.segments.push(existingSeg);
          } else {
            if (cleanSegTitle && (!existingSeg.title || existingSeg.title === existingSeg.id || existingSeg.title.length > 60)) {
              existingSeg.title = cleanSegTitle;
            }
            if (durMatch && !existingSeg.durationSec) {
              existingSeg.durationSec = Math.round(parseFloat(durMatch[1]));
            }
          }
          curSeg = existingSeg;
          if (isBulletSeg && segMatch[3]) {
            curSeg.bodyLines.push(segMatch[3]);
          }
          if (/对应|用图/.test(segRest)) {
            curSeg.hasExplicitUseLine = true;
            for (const m of segRest.matchAll(backtickImgRegex)) {
              pushExplicitImg(curSeg.explicitFiles, m[1]);
            }
          }
          for (const m of segRest.matchAll(imgTokenRegex)) {
            pushExplicitImg(curSeg.explicitFiles, m[1]);
          }
          continue;
        }

        // 如果遇到后续章节总表（## 三、全剧生成段时长核算总表），暂停往上一个分段塞无关表头
        if (/^#{1,2}\s*(?:[三五六七八九十]+、|全片时长)/.test(line) && !/生成版/.test(line) && parsedScenes.some((s) => s.segments.length > 0)) {
          curSeg = null;
          curScene = null;
          continue;
        }

        if (curSeg) {
          curSeg.bodyLines.push(line);
          if (!line.trim().startsWith("|") && /用图|对应实拍图|绑定图片|^图片[：:]/.test(line.trim())) {
            curSeg.hasExplicitUseLine = true;
            for (const m of line.matchAll(backtickImgRegex)) {
              pushExplicitImg(curSeg.explicitFiles, m[1]);
            }
            for (const m of line.matchAll(imgTokenRegex)) {
              pushExplicitImg(curSeg.explicitFiles, m[1]);
            }
          }
          if (!curSeg.durationSec) {
            const dm = line.match(/=\s*\*\*(\d+(?:\.\d+)?)\s*秒\*\*/) || line.match(/^时长[：:]\s*(\d+(?:\.\d+)?)/);
            if (dm) curSeg.durationSec = Math.round(parseFloat(dm[1]));
          }
        } else if (curScene) {
          curScene.bodyLines.push(line);
        }
      }

      // 为仅写了「### 段 1-1（13 秒）」而未在标题行附带剧情摘要的段落，自动从正文中「镜X【...】」提炼段落标题
      for (const sc of parsedScenes) {
        for (const sg of sc.segments) {
          if (!sg.title || sg.title === sg.id || /^段\s*\d+-\d+$/.test(sg.title)) {
            const shotBeats = [];
            for (const bl of sg.bodyLines) {
              const bm = bl.match(/^\s*[-*]?\s*\*\*(?:镜\s*\d+|第\s*\d+\s*镜)\s*【([^】]+)】/);
              if (bm && bm[1]) {
                const cleanBeat = bm[1]
                  .replace(/^(?:爆点|纪实模式|诗意凝视模式|叙事性微距特写|同机位转场前半拍|同机位转场后半拍|直视镜头口播\s*\d*)\s*[·｜|]\s*/g, "")
                  .replace(/\s*\+\s*0\.5x\s*慢动作冲击/g, "")
                  .replace(/（[^）]*）/g, "")
                  .trim();
                if (cleanBeat) shotBeats.push(cleanBeat);
              }
            }
            if (shotBeats.length > 0) {
              sg.title = shotBeats.join(" → ");
            }
          }
        }
      }

      // 补充未写单独「### 段 X-Y」子标题的场次（如《爸爸吃饱了》第二场～第六场在场次标题写 2-1～2-6）
      parsedScenes.forEach((sc, sIdx) => {
        if (sc.segments.length === 0 && (sc.bodyLines.length > 0 || sc.sceneMeta)) {
          const rangeMatch = sc.sceneMeta.match(/(\d+)-(\d+)[～~-](?:\d+-)?(\d+)/);
          const durMatch = sc.sceneMeta.match(/(\d+(?:\.\d+)?)\s*(?:秒|s\b)/i);
          const totalSceneSec = durMatch ? Math.round(parseFloat(durMatch[1])) : 20;
          const cleanLoc = sc.sceneMeta
            .split(/[｜|]/)[0]
            .replace(/（[^）]*）/g, "")
            .trim();
          const segId = rangeMatch ? `${rangeMatch[1]}-${rangeMatch[2]}~${rangeMatch[3]}` : `${sIdx + 1}-1`;
          sc.segments.push({
            segNum: segId,
            id: `段 ${segId}`,
            title: cleanLoc || `${sc.sceneBadge}剧情`,
            rawHeader: `${sc.sceneBadge}｜${sc.sceneMeta}`,
            durationSec: totalSceneSec,
            hasExplicitUseLine: false,
            explicitFiles: [],
            bodyLines: [...sc.bodyLines],
          });
        }
      });

      // 5. 为每个分段绑定对应的 shotItems（优先 100% 忠实绑定「本段用图」与 _提示词.md 精确用图）
      const allSegments = [];
      for (const sc of parsedScenes) {
        for (const sg of sc.segments) {
          allSegments.push({ scene: sc, seg: sg });
        }
      }

      const promptSegMapForDrama = promptSegImgMap.get(cleanName);
      const groups = [];
      if (allSegments.length > 0) {
        // 1) 先从每个分段自身的 bodyLines 中提取分镜图，再用 _提示词.md 补齐（含拆分出的子段如 2-3、2-4）
        const explicitlyClaimed = new Set();
        for (const { seg } of allSegments) {
          if (!seg.explicitFiles.length) {
            const bodyTxt = seg.bodyLines.join("\n");
            for (const m of bodyTxt.matchAll(imgTokenRegex)) {
              if (!isCoverZero(m[1])) seg.explicitFiles.push(m[1]);
            }
          }
          if (promptSegMapForDrama) {
            const pImgs = promptSegMapForDrama.get(seg.segNum) || [];
            if (pImgs.length > 0) seg.hasExplicitUseLine = true;
            for (const fn of pImgs) {
              if (!isCoverZero(fn) && !seg.explicitFiles.some((x) => x.toLowerCase() === fn.toLowerCase())) {
                seg.explicitFiles.push(fn);
              }
            }
          }
        }
        // 如果 _提示词.md 里有比定稿多拆出来的子段（如定稿写 2-1、2-2，而提示词拆成 2-1、2-2、2-3、2-4），将其用图并入同场最后一个分段
        if (promptSegMapForDrama) {
          for (const [pSegId, pImgs] of promptSegMapForDrama.entries()) {
            if (!allSegments.some(({ seg }) => seg.segNum === pSegId)) {
              const sNum = pSegId.split("-")[0];
              const sameSceneSegs = allSegments.filter(({ seg }) => seg.segNum.split("-")[0] === sNum);
              const lastSeg = sameSceneSegs.length ? sameSceneSegs[sameSceneSegs.length - 1].seg : null;
              if (lastSeg) {
                if (pImgs.length > 0) lastSeg.hasExplicitUseLine = true;
                for (const fn of pImgs) {
                  if (!isCoverZero(fn) && !lastSeg.explicitFiles.some((x) => x.toLowerCase() === fn.toLowerCase())) {
                    lastSeg.explicitFiles.push(fn);
                  }
                }
              }
            }
          }
        }
        for (const { seg } of allSegments) {
          for (const fn of seg.explicitFiles) explicitlyClaimed.add(fn.toLowerCase());
        }

        const dramaHasExplicitUseLines = allSegments.some(({ seg }) => seg.hasExplicitUseLine);

        // 记录已被前序场次认领的镜头（仅在无显式「本段用图」的旧版纯编号分镜剧中启用跨场去重）
        const shotOwnerScene = new Map();
        let lastMaxPrefixNum = 0;

        for (let segIdx = 0; segIdx < allSegments.length; segIdx++) {
          const { scene, seg } = allSegments[segIdx];
          let nextSegFirstPrefix = Infinity;
          for (let k = segIdx + 1; k < allSegments.length; k++) {
            const nxtFiles = allSegments[k].seg.explicitFiles || [];
            if (nxtFiles.length) {
              const np = parseInt((nxtFiles[0].match(/^(\d+)/) || ["", "0"])[1], 10);
              if (np > lastMaxPrefixNum) {
                nextSegFirstPrefix = np;
                break;
              }
            }
          }

          const matchedShots = [];
          const missingPrefixes = new Set();
          const prefixes = new Set();
          let segBasePrefix = 0;

          for (const fn of seg.explicitFiles) {
            const reqPrefix = (fn.match(/^(\d+)/) || ["", ""])[1];
            const reqNum = parseInt(reqPrefix || "0", 10);
            const found = shotItems.find((it) => it.fileName.toLowerCase() === fn.toLowerCase());
            const isNumPanel = Boolean(found && isNumberedShot(found.fileName));

            // 若分段已明确写了「本段用图」，100% 忠实保留其点名的所有场景图、角色三视图与道具卡，绝不跨场误删！
            if (!seg.hasExplicitUseLine && !dramaHasExplicitUseLines) {
              if (isNumPanel && shotOwnerScene.has(found.shotNo) && shotOwnerScene.get(found.shotNo) !== scene.sceneBadge) {
                continue;
              }
              if (isNumPanel && segBasePrefix > 0 && reqNum > 0 && reqNum < segBasePrefix - 1) {
                continue;
              }
              if (isNumPanel && segBasePrefix > 0 && reqNum > nextSegFirstPrefix && nextSegFirstPrefix >= segBasePrefix) {
                continue;
              }
            }
            if (isNumPanel && !segBasePrefix && reqNum > 0) segBasePrefix = reqNum;
            if (isNumPanel && reqPrefix) prefixes.add(reqPrefix);

            if (found) {
              if (!matchedShots.includes(found)) {
                matchedShots.push(found);
                if (isNumPanel) shotOwnerScene.set(found.shotNo, scene.sceneBadge);
              }
            } else if (reqPrefix) {
              missingPrefixes.add(reqPrefix);
            }
          }

          // 若显式用图中有文件名在磁盘上写成了带括号变体（如写 010.png 实际为 010 (3).png），按编号前缀兜底找回；
          // 仅在无显式「本段用图」的旧版分镜剧中才自动扫同前缀未认领变体，防止把 002.png 场景图误塞进只用 002.jpg 角色图的场次
          const prefixesToFallback = seg.hasExplicitUseLine || dramaHasExplicitUseLines ? missingPrefixes : prefixes;
          for (const pref of prefixesToFallback) {
            for (const it of shotItems) {
              if (!isNumberedShot(it.fileName)) continue;
              if (
                !seg.hasExplicitUseLine &&
                !dramaHasExplicitUseLines &&
                shotOwnerScene.has(it.shotNo) &&
                shotOwnerScene.get(it.shotNo) !== scene.sceneBadge
              ) {
                continue;
              }
              if (
                it.prefixNum === pref &&
                !matchedShots.includes(it) &&
                (missingPrefixes.has(pref) || !explicitlyClaimed.has(it.fileName.toLowerCase()) || matchedShots.length === 0)
              ) {
                matchedShots.push(it);
                explicitlyClaimed.add(it.fileName.toLowerCase());
                shotOwnerScene.set(it.shotNo, scene.sceneBadge);
              }
            }
          }

          // 按「0=场景/分镜图 ➔ 1=角色定妆/肖像 ➔ 2=道具卡」稳定排序（同层级保持剧本「本段用图」原始书写顺序）
          matchedShots.sort((a, b) => (a.visualRank ?? 0) - (b.visualRank ?? 0));
          for (const ms of matchedShots) {
            const p = parseInt(ms.prefixNum || "0", 10);
            if (p > lastMaxPrefixNum) lastMaxPrefixNum = p;
          }
          seg.shots = matchedShots;
        }

        // 针对《爸爸吃饱了》（1019食盐拌饭）等写中文描述性图片名（如 盐巴拌饭特写.png）的剧目，按分镜画面内容精确映射 6 个场次
        const scenePrefixRules =
          cleanName === "爸爸吃饱了"
            ? {
                第一场: ["001", "002", "003"],
                第二场: ["004", "005", "006", "007"],
                第三场: ["008", "009"],
                第四场: ["010", "011", "012"],
                第五场: ["013", "014", "015"],
                第六场: ["016"],
              }
            : null;

        if (scenePrefixRules || allSegments.every(({ seg }) => !seg.shots || seg.shots.length === 0)) {
          if (scenePrefixRules) {
            for (const sc of parsedScenes) {
              const prefs = scenePrefixRules[sc.sceneBadge] || [];
              const scShots = shotItems.filter((it) => prefs.includes(it.prefixNum));
              if (scShots.length && sc.segments.length) {
                let c = 0;
                sc.segments.forEach((sg, idx) => {
                  const remSegs = sc.segments.length - idx;
                  const remShots = scShots.length - c;
                  const take = Math.max(1, Math.round(remShots / remSegs));
                  sg.shots = scShots.slice(c, c + take);
                  c += take;
                  if (!sg.shots.length && scShots.length) {
                    sg.shots = [scShots[scShots.length - 1]];
                  }
                });
              }
            }
          } else {
            const fallbackPool =
              numberedImgs.length > 0 ? shotItems.filter((it) => isNumberedShot(it.fileName)) : shotItems;
            let cursor = 0;
            allSegments.forEach(({ seg }, idx) => {
              const remainSegs = allSegments.length - idx;
              const remainShots = fallbackPool.length - cursor;
              const take = Math.max(1, Math.round(remainShots / remainSegs));
              seg.shots = fallbackPool.slice(cursor, cursor + take);
              cursor += take;
            });
          }
        } else if (!dramaHasExplicitUseLines) {
          // 仅对未写显式「本段用图」的旧版纯数字编号分镜剧，将个别漏点名的相邻分镜图就近归入
          const assignedShotNos = new Set();
          for (const { seg } of allSegments) {
            for (const im of seg.shots || []) assignedShotNos.add(im.shotNo);
          }
          for (const it of shotItems) {
            if (!isNumberedShot(it.fileName)) continue;
            if (!assignedShotNos.has(it.shotNo)) {
              let targetSeg = null;
              for (const { seg } of allSegments) {
                if ((seg.shots || []).some((x) => x.shotNo <= it.shotNo)) {
                  targetSeg = seg;
                }
              }
              if (!targetSeg && allSegments.length) targetSeg = allSegments[0].seg;
              if (targetSeg) {
                targetSeg.shots.push(it);
                targetSeg.shots.sort((a, b) => a.shotNo - b.shotNo);
              }
            }
          }
        }

        // 每一场完整作为一个场次卡片（不再拆分为上/中/下）
        let groupCounter = 1;
        for (const sc of parsedScenes) {
          const segs = sc.segments.filter((sg) => sg.shots && sg.shots.length > 0);
          if (!segs.length) continue;

          const badge = sc.sceneBadge;
          const imgMap = new Map();
          let chunkSec = 0;
          const segPills = [];
          const detailBlocks = [];

          for (const sg of segs) {
            chunkSec += sg.durationSec || 10;
            for (const im of sg.shots) {
              if (!imgMap.has(im.shotNo)) {
                imgMap.set(im.shotNo, {
                  shotNo: im.shotNo,
                  label: im.shortLabel,
                  visualRank: im.visualRank ?? 0,
                  path: im.path,
                });
              }
            }
            const shotNumsStr = sg.shots.map((im) => im.shortLabel).join("、");
            const durLabel = sg.durationSec ? `${sg.durationSec}秒 · ` : "";
            const segBodyHtml = formatBodyToHtml(sg.bodyLines);
            const segBaseId = String(sg.segNum || "").replace(/[a-z]+$/i, "");
            const plotBodyHtml = plotSegMap.get(sg.segNum) || (segBaseId ? plotSegMap.get(segBaseId) : "") || "";
            const genBodyHtml = genTxt ? segBodyHtml : "";
            segPills.push({
              id: sg.id,
              title: sg.title || "",
              durationSec: sg.durationSec || 10,
              shots: sg.shots.map((im) => im.shotNo),
              shotLabels: sg.shots.map((im) => ({
                shotNo: im.shotNo,
                label: im.shortLabel,
                path: im.path,
              })),
              meta: `${durLabel}用图 ${shotNumsStr}`,
              full: `${sg.id}｜${sg.title}`,
              bodyHtml: segBodyHtml,
              plotBodyHtml,
              genBodyHtml,
            });
            detailBlocks.push(
              `<div style="margin-bottom:10px;"><b style="color:var(--text);">${escapeHtml(sg.id)}（${
                sg.durationSec || 10
              }秒｜用图 ${escapeHtml(sg.shots.map((x) => x.shortLabel).join("、"))}）</b>：${escapeHtml(
                sg.title
              )}<div style="margin-top:4px;padding-left:6px;">${segBodyHtml}</div></div>`
            );
          }

          // 场次卡片主图按「0=场景/分镜图 ➔ 1=角色定妆/肖像 ➔ 2=道具卡」稳定排序，同层级内保持本场出场顺序
          const groupImgs = [...imgMap.values()]
            .sort((a, b) => (a.visualRank ?? 0) - (b.visualRank ?? 0))
            .map(({ shotNo, label, path: imgPath }) => ({ shotNo, label, path: imgPath }));
          const combinedSegTitles = segs
            .map((sg) => sg.title.replace(/^【[^】]+】\s*/, ""))
            .join(" & ");
          const sceneLoc = sc.sceneMeta
            .split(/[｜|]/)[0]
            .replace(/（[^）]*）/g, "")
            .trim();
          const fullSceneTitle = `${combinedSegTitles}${sceneLoc ? `（${sceneLoc} · ${chunkSec}秒）` : `（${chunkSec}秒）`}`;

          groups.push({
            groupNo: groupCounter++,
            sceneBadge: badge,
            sceneTitle: fullSceneTitle,
            rawHeader: `${badge}｜${fullSceneTitle}`,
            colspan: groupImgs.length,
            images: groupImgs,
            segments: segPills,
            plotSceneHtml: plotSceneMap.get(badge) || "",
            detailHtml: detailBlocks.join("<hr style='border:none;border-top:1px dashed var(--line-soft);margin:8px 0;'>"),
          });
        }
      } else if (parsedScenes.length > 0) {
        // 兜底：对于仅按「第一场、第二场」分段而未写「段 1-1」的定稿，将分镜图均匀分配到各场次（每场合并为一组，不拆上下）
        const perScene = Math.max(1, Math.ceil(shotItems.length / parsedScenes.length));
        let cursor = 0;
        let groupCounter = 1;
        for (let sIdx = 0; sIdx < parsedScenes.length; sIdx++) {
          const sc = parsedScenes[sIdx];
          const slice =
            sIdx === parsedScenes.length - 1
              ? shotItems.slice(cursor)
              : shotItems.slice(cursor, cursor + perScene);
          cursor += slice.length;
          if (!slice.length) continue;

          const badge = sc.sceneBadge;
          const imgs = slice.map((im) => ({
            shotNo: im.shotNo,
            label: im.shortLabel,
            path: im.path,
          }));
          const shotNumsStr = slice.map((im) => im.shortLabel).join("、");
          const fallbackBodyHtml = formatBodyToHtml(sc.bodyLines);
          groups.push({
            groupNo: groupCounter++,
            sceneBadge: badge,
            sceneTitle: sc.sceneMeta || `${cleanName} · ${badge}`,
            rawHeader: `${badge}｜${sc.sceneMeta}`,
            colspan: imgs.length,
            images: imgs,
            segments: [
              {
                id: `段 ${sIdx + 1}-1`,
                title: sc.sceneMeta || `${cleanName} · ${badge}`,
                durationSec: 12,
                shots: slice.map((im) => im.shotNo),
                shotLabels: imgs,
                meta: `用图 ${shotNumsStr}`,
                full: `${badge}｜${sc.sceneMeta}`,
                bodyHtml: fallbackBodyHtml,
              },
            ],
            detailHtml: fallbackBodyHtml,
          });
        }
      }

      if (groups.length > 0) {
        const totalSec = allSegments.reduce((acc, x) => acc + (x.seg.durationSec || 10), 0) || 150;
        const mins = Math.floor(totalSec / 60);
        const secs = totalSec % 60;
        const isFlowProject = /通道[：:]\s*flow|模型[：:].*(?:omni|veo|flow)/i.test(combinedTxt);
        const manifestObj = {
          version: 10,
          autoGenerated: true,
          isAdHocPromptProject: Boolean(entry.isFromPromptOnly),
          defaultPlatform: isFlowProject ? "flow" : undefined,
          scriptMtime: entry.mtimeMs,
          cleanName,
          plotFilePath: entry.plotPath || "",
          genFilePath: entry.genPath || entry.singlePath || "",
          plotText: plotTxt || "",
          genText: genTxt || singleTxt || "",
          date: entry.dateStr || "2026-11-03",
          duration: `${mins}分${String(secs).padStart(2, "0")}秒 (${shotItems.length}图/${totalSec}s)`,
          sceneId: folderKey,
          title: folderKey === cleanName ? cleanName : `${folderKey} · ${cleanName}`,
          totalShots: shotItems.length,
          allDraftPanels: shotItems.map((x) => x.path),
          groups,
        };
        try {
          fs.writeFileSync(manifestPath, JSON.stringify(manifestObj, null, 2), "utf8");
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_storyboards.cjs:syncFinalScriptsToStoryboards", _swallowErr); }
      }
    }
    return scriptMtimeMap;
  }

  handle("h3:getStoryboards", async () => {
    const primaryDraftDir =
      engine.proMeta.draftStoryboardDir ||
      engine.settings.draftStoryboardDir ||
      DEFAULT_WORKSPACE_PATHS.draftStoryboardDir;
    const legacyOutputDir = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "output");
    const sbDirs = [...new Set([primaryDraftDir, legacyOutputDir].filter((d) => d && fs.existsSync(d)))];
    const sbDir = sbDirs[0] || primaryDraftDir;
    const finalScriptDir =
      engine.proMeta.finalStoryboardDir ||
      engine.settings.finalStoryboardDir ||
      DEFAULT_WORKSPACE_PATHS.finalStoryboardDir;
    const promptDir = engine.settings.watchDir || DEFAULT_WORKSPACE_PATHS.watchDir;
    const jsonDir = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "scenes_json");
    const dramaMap = new Map();

    // 先自动扫描 02_定稿 下的所有最新定稿与对应图片文件夹，自动生成/更新 _final_panels/manifest.json
    const scriptMtimeMap = syncFinalScriptsToStoryboards(legacyOutputDir, finalScriptDir, promptDir);

    const extractCleanBookName = (rawStr) => {
      const m = String(rawStr || "").match(/《([^》]+)》/);
      if (m) return m[1].trim();
      return String(rawStr || "")
        .replace(/^\d{4}/, "")
        .replace(/^.*·\s*/, "")
        .trim();
    };

    const readCroppedPanels = (folderName) => {
      for (const baseD of sbDirs) {
        const cDir = path.join(baseD, folderName, "cropped");
        if (fs.existsSync(cDir)) {
          const list = fs
            .readdirSync(cDir)
            .filter((f) => /\.(png|jpg|jpeg|webp)$/i.test(f))
            .sort()
            .map((f) => path.join(cDir, f));
          if (list.length > 0) return list;
        }
      }
      return [];
    };

    const readPanelPlatforms = (folderName, count = 9) => {
      for (const baseD of sbDirs) {
        const pmPath = path.join(baseD, folderName, "panel_meta.json");
        if (fs.existsSync(pmPath)) {
          try {
            const pm = JSON.parse(fs.readFileSync(pmPath, "utf8"));
            const defP = String(pm.default_platform || engine.proMeta.defaultImagePlatform || "grok").toLowerCase();
            const panelsObj = (pm && pm.panels) || {};
            const arr = [];
            for (let i = 1; i <= count; i++) {
              const item = panelsObj[String(i)];
              arr.push(String((item && item.platform) || defP).toLowerCase());
            }
            return arr;
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_storyboards.cjs:readPanelPlatforms", _swallowErr); }
        }
      }
      const fallbackP = String(engine.proMeta.defaultImagePlatform || "grok").toLowerCase();
      return Array.from({ length: count }, () => fallbackP);
    };

    const readJsonMeta = (stem) => {
      const jf = path.join(jsonDir, `${stem}.json`);
      if (!fs.existsSync(jf)) return null;
      try {
        return JSON.parse(fs.readFileSync(jf, "utf8"));
      } catch {
        return null;
      }
    };

    try {
      if (sbDirs.length > 0) {
        const folderOwnerMap = new Map();
        for (const baseD of sbDirs) {
          for (const f of fs.readdirSync(baseD)) {
            try {
              const fullF = path.join(baseD, f);
              if (fs.statSync(fullF).isDirectory() && !folderOwnerMap.has(f)) {
                folderOwnerMap.set(f, baseD);
              }
            } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_storyboards.cjs:registerStoryboardsIpc", _swallowErr); }
          }
        }
        const allFolders = [...folderOwnerMap.keys()];

        // 1. 收集所有英文 slug（合并 full_<slug> 与 scene_01_<slug> / scene_02_<slug>）
        const slugs = new Set();
        for (const f of allFolders) {
          let m = f.match(/^full_(.+)$/);
          if (m) slugs.add(m[1]);
          m = f.match(/^scene_\d+_(.+)$/);
          if (m) slugs.add(m[1]);
        }

        for (const slug of slugs) {
          const fullMeta = readJsonMeta(`full_${slug}`);
          const s1Meta = readJsonMeta(`scene_01_${slug}`);
          const s2Meta = readJsonMeta(`scene_02_${slug}`);

          const slugTitleMap = {
            coffee_comeback: "那杯泼醒我的咖啡",
            gold_cave: "黄金山洞的考验",
            gold_foil_iron: "金锡纸包着的铁块",
            gold_mangoes: "藏在烂果筐里的黄金",
            junk_car_gold: "废车里的黄金家底",
            muddy_bread: "泥水里的面包与半颗鸡蛋",
            rainy_bakeshop: "雨夜里的那扇甜品店门",
            silver_bracelet: "嫁妆银镯",
            spanish_treasure: "古木箱里的黄金与一袋米",
            yamashita_treasure: "泥坑里的皇冠",
          };
          const rawTitle =
            (fullMeta && (fullMeta.drama_title || fullMeta.scene_title || fullMeta.title)) ||
            (s1Meta && (s1Meta.drama_title || s1Meta.scene_title || s1Meta.title)) ||
            slugTitleMap[slug] ||
            slug;
          const cleanName = slugTitleMap[slug] || extractCleanBookName(rawTitle);

          const s1Panels = readCroppedPanels(`scene_01_${slug}`);
          const s2Panels = readCroppedPanels(`scene_02_${slug}`);
          let fullPanels = readCroppedPanels(`full_${slug}`);
          if (!fullPanels.length) {
            fullPanels = [...s1Panels, ...s2Panels];
          }
          if (!fullPanels.length) continue;

          // 提取每格中文镜头描述
          const extractShotsFromMeta = (metaObj, count, offset = 0) => {
            const arr = (metaObj && (metaObj.panels || metaObj.shots)) || [];
            const res = [];
            for (let i = 0; i < count; i++) {
              const pObj = arr[i];
              const txt =
                typeof pObj === "string"
                  ? pObj
                  : pObj
                  ? pObj.label || pObj.shot || pObj.title || pObj.prompt || ""
                  : "";
              res.push(txt || `初稿分镜 #${offset + i + 1}`);
            }
            return res;
          };

          let shots = [];
          if (s1Panels.length || s2Panels.length) {
            shots = [
              ...extractShotsFromMeta(s1Meta, s1Panels.length || 9, 0),
              ...extractShotsFromMeta(s2Meta, s2Panels.length || 9, s1Panels.length || 9),
            ];
          }
          if (shots.length < fullPanels.length) {
            const fullShots = extractShotsFromMeta(fullMeta, fullPanels.length, 0);
            for (let i = shots.length; i < fullPanels.length; i++) {
              shots.push(fullShots[i] || `初稿分镜 #${i + 1}`);
            }
          }

          // 同时为尚未单独导生图定稿的剧目（如《泥水里的面包与半颗鸡蛋》《雨夜里的那扇甜品店门》）按真实场次（第一场~第五场）构造分组
          const fallbackGroups = [];
          const cnNums = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
          const sceneBucketMap = new Map();
          for (let i = 0; i < fullPanels.length; i++) {
            const shotTxt = String(shots[i] || "");
            const sm = shotTxt.match(/^\s*\d+[、.]\s*(\d+)-(\d+)([A-Za-z]?)\s*[｜|：:]\s*(.*)$/);
            const sceneNum = sm ? parseInt(sm[1], 10) : i < 9 ? 1 : 2;
            const segId = sm ? `段 ${sm[1]}-${sm[2]}` : `段 ${sceneNum}-1`;
            const desc = sm ? sm[4].trim() : shotTxt;
            const badge = `第${cnNums[sceneNum] || sceneNum}场`;
            if (!sceneBucketMap.has(badge)) {
              sceneBucketMap.set(badge, {
                badge,
                images: [],
                segMap: new Map(),
                detailLines: [],
              });
            }
            const b = sceneBucketMap.get(badge);
            const shotNo = i + 1;
            const shortLbl = String(shotNo).padStart(3, "0");
            b.images.push({
              shotNo,
              label: shortLbl,
              path: fullPanels[i],
            });
            if (!b.segMap.has(segId)) {
              b.segMap.set(segId, { id: segId, shots: [], descs: [] });
            }
            b.segMap.get(segId).shots.push(shotNo);
            b.segMap.get(segId).descs.push(desc);
            b.detailLines.push(
              `<div style="margin-bottom:6px;"><b style="color:var(--text);">#${String(shotNo).padStart(2, "0")}（${segId}）</b>：${desc}</div>`
            );
          }

          let gIdx = 1;
          for (const [, b] of sceneBucketMap) {
            const segPills = [...b.segMap.values()].map((sg) => ({
              id: sg.id,
              shots: sg.shots,
              meta: `用图 ${sg.shots.map((n) => String(n).padStart(3, "0")).join("、")}`,
              full: `${sg.id}｜${sg.descs[0] || ""}`,
            }));
            fallbackGroups.push({
              groupNo: gIdx++,
              sceneBadge: b.badge,
              sceneTitle: [...b.segMap.values()].map((sg) => sg.descs[0] || sg.id).join(" & "),
              images: b.images,
              segments: segPills,
              detailHtml: b.detailLines.join(""),
            });
          }

          let draftMtime = 0;
          try {
            const jfPath = path.join(jsonDir, `full_${slug}.json`);
            const s1Path = path.join(jsonDir, `scene_01_${slug}.json`);
            if (fs.existsSync(jfPath)) draftMtime = Math.max(draftMtime, fs.statSync(jfPath).mtimeMs);
            if (fs.existsSync(s1Path)) draftMtime = Math.max(draftMtime, fs.statSync(s1Path).mtimeMs);
            for (const pImg of fullPanels) {
              if (fs.existsSync(pImg)) draftMtime = Math.max(draftMtime, fs.statSync(pImg).mtimeMs);
            }
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_storyboards.cjs:registerStoryboardsIpc", _swallowErr); }

          let panelPlatforms = [];
          if (s1Panels.length || s2Panels.length) {
            panelPlatforms = [
              ...readPanelPlatforms(`scene_01_${slug}`, s1Panels.length || 9),
              ...readPanelPlatforms(`scene_02_${slug}`, s2Panels.length || 9),
            ];
          } else {
            panelPlatforms = readPanelPlatforms(`full_${slug}`, fullPanels.length);
          }

          dramaMap.set(cleanName, {
            dramaKey: cleanName,
            title: `《${cleanName}》`,
            hasRealDraft: true,
            hasRealFinal: false,
            mtimeMs: scriptMtimeMap.get(cleanName) || draftMtime,
            draft: {
              sceneId: `full_${slug}`,
              title: `《${cleanName}》`,
              panels: fullPanels,
              shots,
              panelPlatforms,
            },
            final: {
              sceneId: `full_${slug}`,
              title: `《${cleanName}》`,
              totalShots: fullPanels.length,
              groups: fallbackGroups,
            },
          });
        }

        // 2. 扫描所有带 _final_panels/manifest.json 的定稿分镜目录，与初稿同名剧目自动合并到同一个剧本项！
        const aliasMap = {
          "1103黑眼圈": "打翻的一盘菜与未接的妈妈来电",
          "1103百万巨款": "掉落的医院账单与百万巨款",
          "1102假金条": "金锡纸包着的铁块",
          "1101金矿宝箱": "古木箱里的黄金与一袋米",
          "1101改造地下室": "废弃地下室里的圣母小礼堂",
          "1031改造小破店": "改造奶奶的梦想小店",
          "1031一杯咖啡": "那杯泼醒我的咖啡",
          "1031山洞里的金矿": "黄金山洞的考验",
          "土豆里藏着父亲的一生": "藏在土豆里的金块",
          "1030藏在土豆里的金块": "藏在土豆里的金块",
          "1030白漆底下是金子": "白漆底下是金子",
          "1030黄金竹炭": "黄金竹炭",
          "1029金芒果": "藏在烂果筐里的黄金",
          "1029后备箱的金砖": "废车里的黄金家底",
          "1028嫁妆银镯": "嫁妆银镯",
          "1028泥坑里的皇冠": "泥坑里的皇冠",
          "1019食盐拌饭": "爸爸吃饱了",
        };

        for (const f of allFolders) {
          const ownerBase = folderOwnerMap.get(f) || sbDir;
          let manifestPath = path.join(ownerBase, f, "_final_panels", "manifest.json");
          if (!fs.existsSync(manifestPath)) {
            manifestPath = path.join(legacyOutputDir, f, "_final_panels", "manifest.json");
          }
          if (!fs.existsSync(manifestPath)) continue;
          try {
            const mf = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
            if (!mf || !Array.isArray(mf.groups) || !mf.groups.length) continue;

            let cleanName = aliasMap[f] || mf.cleanName || "";
            if (!cleanName) {
              const parenMatch = String(mf.title || "").match(/（([^）]+)）/);
              if (parenMatch) cleanName = parenMatch[1].trim();
              else cleanName = extractCleanBookName(mf.title || f);
            }

            const flatFinalPanels = [];
            const flatFinalShots = [];
            for (const g of mf.groups) {
              for (const im of g.images || []) {
                flatFinalPanels.push(im.path);
                flatFinalShots.push(`${im.label ? im.label + " · " : ""}${g.sceneBadge} · ${g.sceneTitle}`);
              }
            }

            let finalMtime = scriptMtimeMap.get(cleanName) || mf.scriptMtime || 0;
            if (!finalMtime) {
              try {
                finalMtime = fs.statSync(manifestPath).mtimeMs;
              } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_storyboards.cjs:registerStoryboardsIpc", _swallowErr); }
            }

            const existing = dramaMap.get(cleanName);
            if (existing) {
              existing.hasRealFinal = true;
              existing.mtimeMs = Math.max(existing.mtimeMs || 0, finalMtime);
              existing.final = {
                ...mf,
                title: f === cleanName ? `《${cleanName}》` : `《${cleanName}》 (${f})`,
              };
            } else {
              dramaMap.set(cleanName, {
                dramaKey: cleanName,
                title: `《${cleanName}》`,
                hasRealDraft: Boolean(mf.isAdHocPromptProject),
                hasRealFinal: true,
                mtimeMs: finalMtime,
                draft: {
                  sceneId: f,
                  title: `《${cleanName}》`,
                  panels: flatFinalPanels,
                  shots: flatFinalShots,
                  defaultPlatform: mf.defaultPlatform || undefined,
                },
                final: {
                  ...mf,
                  title: f === cleanName ? `《${cleanName}》` : `《${cleanName}》 (${f})`,
                },
              });
            }
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_storyboards.cjs:registerStoryboardsIpc", _swallowErr); }
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_storyboards.cjs:registerStoryboardsIpc", _swallowErr); }

    // 排序：按最新创作/修改时间倒序排列（刚生成的初稿分镜或刚写好的最新定稿永远排第一！）
    const unified = [...dramaMap.values()].sort((a, b) => {
      const mtimeDiff = (b.mtimeMs || 0) - (a.mtimeMs || 0);
      if (Math.abs(mtimeDiff) > 1000) return mtimeDiff;
      if (a.hasRealFinal !== b.hasRealFinal) {
        return a.hasRealFinal ? -1 : 1;
      }
      const scoreA = (a.hasRealDraft ? 1 : 0) + (a.hasRealFinal ? 2 : 0);
      const scoreB = (b.hasRealDraft ? 1 : 0) + (b.hasRealFinal ? 2 : 0);
      if (scoreB !== scoreA) return scoreB - scoreA;
      return a.dramaKey.localeCompare(b.dramaKey, "zh-CN");
    });

    return {
      dramas: unified,
      storyboards: unified.map((d) => d.draft),
      finalStoryboards: unified.map((d) => d.final),
    };
  });

  handle("h3:regenStoryboardPanel", async ({ sceneId, panelIndex, platform }) => {
    const chosenPlatform = String(platform || engine.proMeta.defaultImagePlatform || "grok").toLowerCase();
    // 先确认真的有东西可以重画，再改设置、亮「进行中」。找不到就如实报错，不能假装已触发
    const slug = String(sceneId || "").replace(/^full_/, "").replace(/^scene_\d+_/, "");
    const jsonDir = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "scenes_json");
    let localPanelNum = Number(panelIndex || 1);
    const ownScene = String(sceneId || "").match(/^scene_(\d+)_/);
    let sceneNum = ownScene ? Number(ownScene[1]) : 1;
    if (localPanelNum > 9) {
      sceneNum = Math.ceil(localPanelNum / 9);
      localPanelNum = ((localPanelNum - 1) % 9) + 1;
    }
    const candidateJson = slug
      ? [
          path.join(jsonDir, `scene_${String(sceneNum).padStart(2, "0")}_${slug}.json`),
          path.join(jsonDir, `full_${slug}.json`),
          path.join(jsonDir, `${sceneId}.json`),
        ].find((p) => fs.existsSync(p))
      : "";
    if (!candidateJson) {
      const msg = `没有重画：找不到分镜「${sceneId}」的场景配置文件。这部剧的图不是用旧版九宫格流程生成的，请改用生图功能（workbench_generate_image），把原图作为参考图重新生成这一格`;
      engine.emitToast(msg, "warning");
      return { ok: false, error: msg };
    }
    if (chosenPlatform === "grok" || chosenPlatform === "gpt") {
      engine.proMeta.defaultImagePlatform = chosenPlatform;
      engine.saveProMeta();
      engine.syncToUserConfigJson();
    }

    try {
      // P0-8 修复：分镜重绘并发防撞锁 + 显式透传全能号 --browser/--port/--user-data-dir/--profile-dir
      let hubExecEnv = {};
      let hubAccountId = "";
      let hubExec = null;
      let tabReleased = false;
      const releaseHubTab = () => {
        if (tabReleased) return;
        tabReleased = true;
        if (hubAccountId && engine && engine.identityHubManager) {
          engine.identityHubManager.releasePlatformTab(hubAccountId, chosenPlatform);
        }
        if (engine && engine._sbRegenBusyAccounts) {
          engine._sbRegenBusyAccounts.delete(hubAccountId || `default:${chosenPlatform}`);
        }
      };
      if (!engine._sbRegenBusyAccounts) engine._sbRegenBusyAccounts = new Set();

      if (engine && engine.identityHubManager && typeof engine.identityHubManager.resolveExecutionParams === "function") {
        hubExec = engine.identityHubManager.resolveExecutionParams(chosenPlatform);
        if (hubExec && hubExec.ok) {
          hubAccountId = hubExec.accountId;
          hubExecEnv = hubExec.envOverrides || {};
        }
      }
      const lockKey = hubAccountId || `default:${chosenPlatform}`;
      if (engine._sbRegenBusyAccounts.has(lockKey)) {
        engine.emitToast(`⏳ [${chosenPlatform.toUpperCase()}] 分镜重绘正在进行中，请等待当前格完成后再试`, "warning");
        return { ok: false, error: `[${chosenPlatform.toUpperCase()}] 正在重画另一格，请等它完成后再试` };
      }
      engine._sbRegenRunningPlatform = chosenPlatform;
      engine.emitState();
      engine._sbRegenBusyAccounts.add(lockKey);
      if (hubAccountId && engine && engine.identityHubManager) {
        engine.identityHubManager.acquirePlatformTab(hubAccountId, chosenPlatform, { spawnBrowser: false });
        engine.emitToast(
          `🌐 已调度统一账号【${hubExec.label} · ${hubExec.profileDir}】执行 [${chosenPlatform.toUpperCase()}] 生图`,
          "info"
        );
      }

      const runnerPy = path.join(WORKFLOW_ROOT_DIR, "core", "workflow_runner.py");
      const regenArgs = [runnerPy, "--run", candidateJson, "--regen-panel", String(localPanelNum), "--platform", chosenPlatform];
      if (hubExec && hubExec.ok) {
        regenArgs.push("--browser", "chrome");
        if (hubExec.cdpPort) regenArgs.push("--port", String(hubExec.cdpPort));
        if (hubExec.userDataDir) regenArgs.push("--user-data-dir", String(hubExec.userDataDir));
        if (hubExec.profileDir) regenArgs.push("--profile-dir", String(hubExec.profileDir));
      }
      let proc;
      try {
        proc = spawn(PYTHON_CMD, regenArgs, {
          cwd: WORKFLOW_ROOT_DIR,
          windowsHide: true,
          env: {
            ...process.env,
            ...hubExecEnv,
            H3_WORKBENCH_EXEC_TOKEN: LOCAL_API_TOKEN,
            PYTHONIOENCODING: "utf-8",
          },
        });
      } catch (spawnErr) {
        releaseHubTab();
        throw spawnErr;
      }
      proc.on("error", (e) => {
        releaseHubTab();
        engine._sbRegenRunningPlatform = "";
        engine.emitToast(`⚠️ 调用 ${PYTHON_CMD} 失败：${e && e.message}`, "error");
        engine.emitState();
      });
      let regenErr = "";
      if (proc.stderr) proc.stderr.on("data", (d) => (regenErr = (regenErr + d.toString("utf8")).slice(-400)));
      if (proc.stdout) proc.stdout.resume();
      engine.emitToast(`已开始用 ${chosenPlatform.toUpperCase()} 重画第 ${panelIndex} 格`, "info");
      proc.on("close", (code) => {
        if (code !== 0 && code !== null) {
          const why = regenErr.trim().split(/\r?\n/).pop() || `退出码 ${code}`;
          engine.emitToast(`第 ${panelIndex} 格重画失败：${why.slice(0, 160)}`, "error");
        }
        releaseHubTab();
        engine._sbRegenRunningPlatform = "";
        engine.storyboardRev = (engine.storyboardRev || 0) + 1;
        engine.emitState();
      });
    } catch (err) {
      engine._sbRegenRunningPlatform = "";
      engine.emitState();
      const msg = `第 ${panelIndex} 格重画没有启动：${(err && err.message) || err}`;
      engine.emitToast(msg, "error");
      return { ok: false, error: msg };
    }
    return { ok: true, platform: chosenPlatform };
  });

  return { syncFinalScriptsToStoryboards };
}

module.exports = { registerStoryboardsIpc };
