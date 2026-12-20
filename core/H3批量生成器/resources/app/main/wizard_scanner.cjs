"use strict";
const { swallow: __swallow } = require("./core/swallow.cjs");

/**
 * 创作向导目录扫描与缓存引擎（从 ipc_wizard.cjs 拆出）
 * 负责：剧目扫描、旧版目录检测、图片资产收集、分段进度缓存、20s 自动同步缓存
 */
module.exports = function createWizardScanner(deps) {
  const {
    engine,
    fs,
    path,
    WORKFLOW_ROOT_DIR,
    DEFAULT_WORKSPACE_PATHS,
    sanitizeDramaFolderName,
    resolveDramaProjectDirs,
  } = deps;

  const _segProgressCache = new Map();
  const _pngDimCache = new Map();
  const _dramaImagesCache = new Map();
  let _canvasAutoCache = { key: "", ts: 0, data: null };
  let _legacyDataCache = { ts: 0, data: null };

  function invalidateCache() {
    _canvasAutoCache = { key: "", ts: 0, data: null };
    _dramaImagesCache.clear();
  }

  function computeDirsMtimeSig(rootDirs) {
    const parts = [];
    const walk = (dir, depth) => {
      if (!dir || depth > 2) return;
      try {
        if (!fs.existsSync(dir)) return;
        const st = fs.statSync(dir);
        parts.push(`${dir}=${Math.floor(st.mtimeMs || 0)}`);
        if (depth < 2) {
          for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            if (!ent.isDirectory() || ent.name.startsWith(".")) continue;
            walk(path.join(dir, ent.name), depth + 1);
          }
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:walk", _swallowErr); }
    };
    for (const d of rootDirs) {
      if (d) walk(d, 0);
    }
    return parts.join("|");
  }

  async function getCanvasData(payload = {}) {
    const requestedCacheKey = String((payload && payload.drama) || "").trim();
    if (
      payload &&
      payload.autoSync &&
      _canvasAutoCache.data &&
      _canvasAutoCache.key === requestedCacheKey &&
      Date.now() - _canvasAutoCache.ts < 20000
    ) {
      return _canvasAutoCache.data;
    }
    const { pathToFileURL } = require("url");
    const wsRoot = path.join(WORKFLOW_ROOT_DIR, "workspace_data");
    const projectsRoot =
      (engine.proMeta && engine.proMeta.projectsRootDir) || DEFAULT_WORKSPACE_PATHS.projectsRootDir;
    const draftDir = (engine.proMeta && engine.proMeta.draftScriptsDir) || DEFAULT_WORKSPACE_PATHS.draftScriptsDir;
    const finalDir = (engine.proMeta && engine.proMeta.finalStoryboardDir) || DEFAULT_WORKSPACE_PATHS.finalStoryboardDir;
    const promptDir = (engine.settings && engine.settings.watchDir) || DEFAULT_WORKSPACE_PATHS.watchDir;
    const draftSbDir = (engine.proMeta && engine.proMeta.draftStoryboardDir) || DEFAULT_WORKSPACE_PATHS.draftStoryboardDir;
    const finalPanelsDir = (engine.proMeta && engine.proMeta.finalPanelsDir) || DEFAULT_WORKSPACE_PATHS.finalPanelsDir;
    const videoOutDir = (engine.settings && engine.settings.outputDir) || DEFAULT_WORKSPACE_PATHS.videoOutputDir;
    const hiddenFile = path.join(wsRoot, "config", "wizard_hidden_dramas.json");

    const readHiddenDramas = () => {
      try {
        if (!fs.existsSync(hiddenFile)) return [];
        const arr = JSON.parse(fs.readFileSync(hiddenFile, "utf8").replace(/^\uFEFF/, ""));
        return Array.isArray(arr) ? arr.map((s) => String(s || "").trim()).filter(Boolean) : [];
      } catch {
        return [];
      }
    };
    const hiddenSet = new Set(readHiddenDramas());

    const safeReadText = (fp, maxChars = 2400) => {
      try {
        if (!fp || !fs.existsSync(fp)) return "";
        const txt = fs.readFileSync(fp, "utf8").replace(/^\uFEFF/, "");
        return txt.length > maxChars ? txt.slice(0, maxChars) + "\n\n...（已截断，点「打开文件」看全文）" : txt;
      } catch {
        return "";
      }
    };

    const isIgnoredNonDramaFile = (fileName) => {
      const base = String(fileName || "").replace(/\.md$/i, "").trim();
      if (!base) return true;
      return /^(?:.*反馈|readme|说明|使用说明|模板|规范|清单|运行日志|notes?|changelog|todo)$/i.test(base);
    };

    const listMdFiles = (dir, excludeNonDrama = true) => {
      try {
        if (!dir || !fs.existsSync(dir)) return [];
        return fs.readdirSync(dir)
          .filter((f) => /\.md$/i.test(f) && !f.startsWith(".") && (!excludeNonDrama || !isIgnoredNonDramaFile(f)))
          .map((f) => {
            const full = path.join(dir, f);
            const st = fs.statSync(full);
            return { name: f, path: full, mtimeMs: st.mtimeMs || 0 };
          })
          .sort((a, b) => b.mtimeMs - a.mtimeMs);
      } catch {
        return [];
      }
    };

    const normalizeDramaKey = (name) => {
      let s = String(name || "").replace(/\.md$/i, "").trim();
      let prev = "";
      while (s !== prev) {
        prev = s;
        s = s.replace(/(_完整定稿_剧情版与生成版|_剧情版初稿|_剧情版定稿|_生成版定稿|_定稿剧本|_图片提示词|_分镜提示词|_定妆提示词|_人物设定|_角色设定|_服装设定|_场景设定|_故事大纲|_大纲|_初稿|_定稿|_提示词|_分镜图|_分镜)$/g, "").trim();
      }
      return s;
    };

    const isAuxPromptOrMetaFile = (fileName) =>
      /(_图片提示词|_分镜提示词|_定妆提示词|_人物设定|_角色设定|_服装设定|_场景设定|_故事大纲|_大纲)\.md$/i.test(String(fileName || ""));

    const dramaMap = new Map();
    const ensureDrama = (title) => {
      const key = normalizeDramaKey(title);
      if (!key || isIgnoredNonDramaFile(key)) return null;
      if (!dramaMap.has(key)) {
        dramaMap.set(key, {
          title: key,
          stage: "未开始",
          draftFile: "",
          imagePromptFile: "",
          finalFile: "",
          storyFinalFile: "",
          genFinalFile: "",
          promptFile: "",
          mtimeMs: 0,
          _mtimes: { draft: 0, final: 0, storyFinal: 0, genFinal: 0, prompt: 0 },
        });
      }
      return dramaMap.get(key);
    };

    // 1. 读剧目索引（兼容 raw.剧目 字典与旧版数组格式）
    try {
      const idxPath = path.join(wsRoot, "剧目索引.json");
      if (fs.existsSync(idxPath)) {
        const raw = JSON.parse(fs.readFileSync(idxPath, "utf8").replace(/^\uFEFF/, ""));
        if (raw && raw["剧目"] && typeof raw["剧目"] === "object" && !Array.isArray(raw["剧目"])) {
          for (const [title, it] of Object.entries(raw["剧目"])) {
            const d = ensureDrama(title);
            if (d && it && typeof it === "object") {
              if (it["阶段"]) d.stage = String(it["阶段"]);
              if (it["图片文件夹"]) d.externalImagesDir = String(it["图片文件夹"]).trim();
            }
          }
        } else {
          const items = Array.isArray(raw) ? raw : (raw && typeof raw === "object" ? Object.values(raw) : []);
          for (const it of items) {
            const title = (it && (it.title || it.name || it.剧名)) || "";
            const d = ensureDrama(title);
            if (d) {
              if (it.stage) d.stage = String(it.stage);
              if (it["图片文件夹"]) d.externalImagesDir = String(it["图片文件夹"]).trim();
            }
          }
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:getCanvasData", _swallowErr); }

    const applyDraftCandidate = (d, f) => {
      d.mtimeMs = Math.max(d.mtimeMs, f.mtimeMs);
      if (isAuxPromptOrMetaFile(f.name)) {
        if (!d.imagePromptFile) d.imagePromptFile = f.path;
        return;
      }
      if (!d.draftFile || f.mtimeMs > d._mtimes.draft) {
        d.draftFile = f.path;
        d._mtimes.draft = f.mtimeMs;
      }
      if (d.stage === "未开始") d.stage = "初稿";
    };

    const applyFinalCandidate = (d, f) => {
      d.mtimeMs = Math.max(d.mtimeMs, f.mtimeMs);
      if (f.name.includes("剧情版")) {
        if (!d.storyFinalFile || f.mtimeMs > d._mtimes.storyFinal) {
          d.storyFinalFile = f.path;
          d._mtimes.storyFinal = f.mtimeMs;
        }
      } else if (f.name.includes("生成版")) {
        if (!d.genFinalFile || f.mtimeMs > d._mtimes.genFinal) {
          d.genFinalFile = f.path;
          d._mtimes.genFinal = f.mtimeMs;
        }
      }
      const isGen = f.name.includes("生成版");
      if (!d.finalFile || (isGen && !d.finalFile.includes("生成版")) || f.mtimeMs > d._mtimes.final) {
        d.finalFile = f.path;
        d._mtimes.final = f.mtimeMs;
      }
      if (d.stage === "未开始" || d.stage === "初稿") d.stage = "定稿";
    };

    const applyPromptCandidate = (d, f) => {
      d.mtimeMs = Math.max(d.mtimeMs, f.mtimeMs);
      if (!d.promptFile || f.mtimeMs > d._mtimes.prompt) {
        d.promptFile = f.path;
        d._mtimes.prompt = f.mtimeMs;
      }
      d.stage = "跑片/提示词";
    };

    // 2. 统一只扫描「一剧一文件夹」目录（projectsRoot/<剧名>/01_剧本 & 02_图片与分镜 & 03_视频提示词）
    // 旧版分散目录（scripts_md / 初稿分镜 / 定稿分镜 / h3_prompts / 视频片段）不再读取，仅检测残留用于提示用户通过 AI 一键迁移
    const detectLegacyDramaData = () => {
      if (_legacyDataCache.data && Date.now() - _legacyDataCache.ts < 60000) {
        return _legacyDataCache.data;
      }
      const legacyItems = [];
      const ignoreFiles = new Set(["反馈.md", "flow_提示词.md", "readme.md"]);
      const ignoreDirs = new Set(["__manual__", "记录", "_拼图预览", ".git"]);
      const checkMdDir = (dir, kind) => {
        if (!dir || !fs.existsSync(dir)) return;
        try {
          for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            if (ent.isFile() && /\.md$/i.test(ent.name) && !ignoreFiles.has(ent.name.toLowerCase())) {
              legacyItems.push({ kind, name: ent.name, path: path.join(dir, ent.name) });
            }
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:checkMdDir", _swallowErr); }
      };
      const checkSubDirs = (dir, kind) => {
        if (!dir || !fs.existsSync(dir)) return;
        try {
          for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            if (ent.isDirectory() && !ignoreDirs.has(ent.name)) {
              legacyItems.push({ kind, name: ent.name, path: path.join(dir, ent.name) });
            }
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:checkSubDirs", _swallowErr); }
      };
      checkMdDir(draftDir, "旧版初稿");
      checkMdDir(finalDir, "旧版定稿");
      checkMdDir(promptDir, "旧版提示词");
      checkSubDirs(draftSbDir, "旧版初稿分镜");
      checkSubDirs(finalPanelsDir, "旧版定稿分镜");
      checkSubDirs(path.join(WORKFLOW_ROOT_DIR, "workspace_data", "视频片段"), "旧版视频片段");
      const resLegacy = {
        hasLegacy: legacyItems.length > 0,
        count: legacyItems.length,
        sampleItems: legacyItems.slice(0, 8).map((x) => `${x.kind}: ${x.name}`),
      };
      _legacyDataCache = { ts: Date.now(), data: resLegacy };
      return resLegacy;
    };

    if (projectsRoot && fs.existsSync(projectsRoot)) {
      try {
        for (const ent of fs.readdirSync(projectsRoot, { withFileTypes: true })) {
          if (!ent.isDirectory() || ent.name.startsWith("_") || ent.name.startsWith(".")) continue;
          const d = ensureDrama(ent.name);
          if (!d) continue;
          const pkg = resolveDramaProjectDirs(projectsRoot, ent.name);
          d.projectDir = pkg.root;
          // 性能优化：已从左侧列表隐藏的历史老剧无需深度扫描子目录和 statSync，仅保留剧名供「＋加入剧本」恢复
          if (hiddenSet.has(d.title) && d.title !== requestedCacheKey) continue;
          for (const f of listMdFiles(pkg.scripts)) {
            if (isAuxPromptOrMetaFile(f.name) || f.name.includes("初稿")) {
              applyDraftCandidate(d, f);
            } else if (f.name.includes("定稿")) {
              applyFinalCandidate(d, f);
            }
          }
          for (const f of listMdFiles(pkg.prompts)) {
            applyPromptCandidate(d, f);
          }
          // 轻量检测 02_图片与分镜（含 初稿分镜 / 定稿分镜）目录自身修改时间，避免逐张图片 statSync 拖慢主进程
          for (const imgSub of [pkg.images, path.join(pkg.images, "初稿分镜"), path.join(pkg.images, "定稿分镜")]) {
            try {
              if (!imgSub || !fs.existsSync(imgSub)) continue;
              const st = fs.statSync(imgSub);
              d.mtimeMs = Math.max(d.mtimeMs, st.mtimeMs || 0);
            } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:getCanvasData", _swallowErr); }
          }
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:getCanvasData", _swallowErr); }
    }

    // 2.6 计算每部剧的完片进度（带 mtime 缓存，且跳过隐藏剧，避免轮询时重复读取 50+ 份提示词文件造成卡顿）
    for (const d of dramaMap.values()) {
      d.totalSegs = 0;
      d.doneSegs = 0;
      d.allDone = false;
      if (hiddenSet.has(d.title) && d.title !== requestedCacheKey) continue;
      try {
        if (!d.promptFile || !fs.existsSync(d.promptFile)) continue;
        const pStat = fs.statSync(d.promptFile);
        const promptMtime = pStat.mtimeMs || 0;
        const cached = _segProgressCache.get(d.promptFile);
        if (cached && cached.promptMtime === promptMtime) {
          let dirsUnchanged = true;
          for (const cd of cached.candDirs) {
            try {
              const curM = fs.existsSync(cd.dir) ? (fs.statSync(cd.dir).mtimeMs || 0) : -1;
              if (curM !== cd.mtimeMs) { dirsUnchanged = false; break; }
            } catch { dirsUnchanged = false; break; }
          }
          if (dirsUnchanged) {
            d.totalSegs = cached.totalSegs;
            d.doneSegs = cached.doneSegs;
            d.allDone = cached.allDone;
            d.mtimeMs = Math.max(d.mtimeMs, cached.maxMp4MtimeMs || 0);
            if (d.allDone) d.stage = "已完成";
            continue;
          }
        }

        const pTxt = fs.readFileSync(d.promptFile, "utf8").replace(/^\uFEFF/, "");
        const segIds = [];
        for (const ln of pTxt.split(/\r?\n/)) {
          const mSeg = ln.match(/^##\s+([^\s#]+)\s*$/);
          if (mSeg) segIds.push(mSeg[1].trim());
        }
        d.totalSegs = segIds.length;
        const outMatch = pTxt.match(/^输出文件夹\s*[:：]\s*(.+)$/m);
        const rawCandDirs = [];
        if (outMatch && outMatch[1].trim()) rawCandDirs.push(outMatch[1].trim());
        if (d.projectDir) rawCandDirs.push(path.join(d.projectDir, "04_生成成片"));
        const candDirsMeta = rawCandDirs.map((dir) => {
          try {
            return { dir, mtimeMs: dir && fs.existsSync(dir) ? (fs.statSync(dir).mtimeMs || 0) : -1 };
          } catch {
            return { dir, mtimeMs: -1 };
          }
        });
        let maxMp4MtimeMs = 0;
        let doneCnt = 0;
        if (d.totalSegs > 0) {
          const mp4Stems = new Set();
          for (const cd of candDirsMeta) {
            if (!cd.dir || cd.mtimeMs < 0) continue;
            for (const f of fs.readdirSync(cd.dir, { withFileTypes: true })) {
              if (!f.isFile() || !/\.mp4$/i.test(f.name)) continue;
              const st = fs.statSync(path.join(cd.dir, f.name));
              if (st.size < 1024) continue;
              maxMp4MtimeMs = Math.max(maxMp4MtimeMs, st.mtimeMs || 0);
              d.mtimeMs = Math.max(d.mtimeMs, st.mtimeMs || 0);
              mp4Stems.add(f.name.replace(/\.mp4$/i, "").toLowerCase());
            }
          }
          for (const sid of segIds) {
            const low = sid.toLowerCase();
            if (mp4Stems.has(low) || [...mp4Stems].some((stem) => stem.startsWith(low + "-"))) {
              doneCnt++;
            }
          }
        }
        d.doneSegs = doneCnt;
        if (d.totalSegs > 0 && doneCnt >= d.totalSegs) {
          d.allDone = true;
          d.stage = "已完成";
        }
        _segProgressCache.set(d.promptFile, {
          promptMtime,
          candDirs: candDirsMeta,
          totalSegs: d.totalSegs,
          doneSegs: d.doneSegs,
          allDone: d.allDone,
          maxMp4MtimeMs,
        });
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:getCanvasData", _swallowErr); }
    }

    const pubState = engine.getPublicState();
    const loadedBaseName = pubState.projectPath ? path.basename(pubState.projectPath) : "";
    const loadedTitle = (loadedBaseName && !isIgnoredNonDramaFile(loadedBaseName)) ? normalizeDramaKey(loadedBaseName) : "";
    if (loadedTitle) {
      const d = ensureDrama(loadedTitle);
      if (d && !d.promptFile) d.promptFile = pubState.projectPath;
    }

    const allDramas = [...dramaMap.values()].sort((a, b) => b.mtimeMs - a.mtimeMs);
    const hiddenDramas = allDramas.filter((d) => hiddenSet.has(d.title)).map((d) => d.title);
    const dramas = allDramas.filter((d) => !hiddenSet.has(d.title));
    const requested = normalizeDramaKey(payload.drama || "");
    const activeMeta =
      dramas.find((d) => d.title === requested) ||
      dramas.find((d) => d.title === loadedTitle) ||
      dramas[0] ||
      { title: requested || "新短剧项目", stage: "新创意", draftFile: "", finalFile: "", promptFile: "", mtimeMs: 0 };

    // 2.7 图片文件夹自动识别（26.11.17）：剧目索引里没填「图片文件夹」时，从定稿/提示词/初稿文件开头的「图片文件夹：」行读取
    const detectImagesDirFromFiles = (meta) => {
      const files = [meta.genFinalFile, meta.storyFinalFile, meta.finalFile, meta.promptFile, meta.draftFile];
      for (const fp of files) {
        try {
          if (!fp || !fs.existsSync(fp)) continue;
          const head = fs.readFileSync(fp, "utf8").replace(/^﻿/, "").slice(0, 8000);
          for (const ln of head.split(/\r?\n/)) {
            const m = ln.match(/(?:^|[\s>*\-。；;，,])(?:\*\*)?(?:图片文件夹|图片目录|素材文件夹|Image\s*Folder|Image\s*Dir)(?:\*\*)?\s*[:：]\s*(.+)$/i);
            if (!m) continue;
            let rest = m[1].trim();
            let cand = "";
            const bt = rest.match(/^`([^`]+)`/);
            if (bt) cand = bt[1].trim();
            else cand = rest.replace(/[（(].*$/, "").replace(/[`*。；;]/g, "").trim();
            if (cand && fs.existsSync(cand) && fs.statSync(cand).isDirectory()) return cand;
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:detectImagesDirFromFiles", _swallowErr); }
      }
      return "";
    };
    if (activeMeta && activeMeta.title) {
      if (activeMeta.externalImagesDir && fs.existsSync(activeMeta.externalImagesDir)) {
        activeMeta.imagesDirSource = "index";
      } else {
        const autoDir = detectImagesDirFromFiles(activeMeta);
        if (autoDir) {
          activeMeta.externalImagesDir = autoDir;
          activeMeta.imagesDirSource = "auto";
        } else {
          activeMeta.imagesDirSource = "";
        }
      }
    }

    // 3. 收集该剧图片资产（区分「初稿/工程图 assets」与「定稿分镜图 finalAssets」）
    const collectImagesForDrama = (title, onlyFinal = false) => {
      const pkgDirs = projectsRoot ? resolveDramaProjectDirs(projectsRoot, title) : null;
      const dramaMeta = dramaMap.get(normalizeDramaKey(title));
      const extDir = dramaMeta && dramaMeta.externalImagesDir ? dramaMeta.externalImagesDir : "";
      const imgCacheKey = `${title || ""}|${onlyFinal ? 1 : 0}|${extDir}|${pkgDirs ? pkgDirs.images : ""}`;
      const watchDirsForSig = [];
      if (pkgDirs && pkgDirs.images) watchDirsForSig.push(pkgDirs.images);
      if (extDir) watchDirsForSig.push(extDir);
      const curDirsSig = computeDirsMtimeSig(watchDirsForSig);
      const hitImgCache = _dramaImagesCache.get(imgCacheKey);
      if (hitImgCache && hitImgCache.dirsSig === curDirsSig) {
        return hitImgCache.result;
      }

      const results = [];
      const seen = new Set();
      const seenNames = new Set();
      const pushImg = (fp, tag) => {
        if (seen.has(fp)) return;
        if (onlyFinal) {
          const nameKey = path.basename(fp).normalize("NFC").toLowerCase();
          if (seenNames.has(nameKey)) return;
          seenNames.add(nameKey);
        }
        seen.add(fp);
        try {
          let mtimeMs = 0;
          let size = 0;
          try {
            const st = fs.statSync(fp);
            mtimeMs = st.mtimeMs || 0;
            size = st.size || 0;
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:pushImg", _swallowErr); }
          results.push({
            name: path.basename(fp),
            path: fp,
            url: pathToFileURL(fp).href,
            tag,
            mtimeMs,
            size,
          });
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:pushImg", _swallowErr); }
      };
      const DRAMA_SLUG_ALIASES = {
        "黄金芒果": ["golden_mango"],
        "生锈的摩托": ["rusty_motorcycle"],
        "海上瓶子小教堂": ["bottle_chapel"],
        "药店门口": ["pharmacy_door"],
        "借来的一天": ["borrowed_day"],
        "一把旧伞": ["old_umbrella"],
        "卡车沙子旁白": ["kache"],
        "甜品店门": ["tmdh"],
        "雨夜里的那扇甜品店门": ["tmdh"],
      };
      const matchesDramaFolderName = (entName, fullPath) => {
        if (!title) return true;
        if (entName.includes(title) || entName.includes("_拼图预览")) return true;
        const lowerName = entName.toLowerCase();
        for (const [k, slugs] of Object.entries(DRAMA_SLUG_ALIASES)) {
          if (title.includes(k) || k.includes(title)) {
            if (slugs.some((s) => lowerName.includes(s))) return true;
          }
        }
        try {
          const previewHtml = path.join(fullPath, "storyboard_preview.html");
          if (fs.existsSync(previewHtml)) {
            const head = fs.readFileSync(previewHtml, "utf8").slice(0, 2048);
            if (head.includes(title)) return true;
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:matchesDramaFolderName", _swallowErr); }
        return false;
      };
      const scanDirImgs = (dir, tag, depth = 0, skipFinalSubdir = false) => {
        if (!dir || !fs.existsSync(dir) || depth > 4) return;
        try {
          const entries = fs.readdirSync(dir, { withFileTypes: true });
          for (const ent of entries) {
            const full = path.join(dir, ent.name);
            if (ent.isDirectory()) {
              if (skipFinalSubdir && ent.name === "定稿分镜") continue;
              if (
                ent.name === "_备选未用" ||
                ent.name === "_archive" ||
                ent.name === "_old" ||
                ent.name === "_修改前备份" ||
                ent.name === "_拼图预览" ||
                ent.name.startsWith("_")
              ) continue;
              // 跳过混排修正九宫格的临时裁切目录（如 cropped/g1_v2、g1_修正版）：
              // 修正九宫格的格号与原镜号并非 1:1 对应，真正映射好的新版已覆盖进原目录（如 cropped/g1/）且旧版在 _修改前备份/
              if (/(?:_v\d+|_修正|_fix|_regen)$/i.test(ent.name)) {
                const baseSibling = path.join(dir, ent.name.replace(/(?:_v\d+|_修正.*|_fix.*|_regen.*)$/i, ""));
                if (fs.existsSync(baseSibling)) continue;
              }
              if (depth === 0 && !matchesDramaFolderName(ent.name, full)) continue;
              scanDirImgs(full, ent.name.includes("_拼图预览") ? "拼图预览" : tag, depth + 1, skipFinalSubdir);
            } else if (/\.(png|jpg|jpeg|webp)$/i.test(ent.name)) {
              if (ent.name.startsWith("_参考底图") || ent.name.startsWith(".")) continue;
              if (depth === 0 && title && !ent.name.includes(title)) continue;
              pushImg(full, tag);
            }
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:scanDirImgs", _swallowErr); }
      };
      if (onlyFinal) {
        if (extDir && fs.existsSync(extDir)) {
          // 外部图片文件夹：先收根目录的成品图，再收子文件夹（如 zc 定妆图）；跳过 _拼图预览 / _备选未用 等下划线开头的整理目录，同名图只留一张
          const scanExtFolder = (dir, depth) => {
            if (!dir || depth > 3) return;
            let entries = [];
            try {
              entries = fs.readdirSync(dir, { withFileTypes: true });
            } catch {
              return;
            }
            for (const ent of entries) {
              if (ent.isFile() && /\.(png|jpg|jpeg|webp)$/i.test(ent.name)) pushImg(path.join(dir, ent.name), depth === 0 ? "定稿分镜" : "定妆/资产");
            }
            for (const ent of entries) {
              if (!ent.isDirectory() || ent.name.startsWith("_") || ent.name.startsWith(".")) continue;
              scanExtFolder(path.join(dir, ent.name), depth + 1);
            }
          };
          scanExtFolder(extDir, 0);
        }
        if (pkgDirs && fs.existsSync(pkgDirs.images)) {
          const finalSubDir = path.join(pkgDirs.images, "定稿分镜");
          if (fs.existsSync(finalSubDir)) {
            scanDirImgs(finalSubDir, "定稿分镜", 1, false);
          }
        }
        // 快速读取 PNG 头尺寸（仅读前 24 字节，零依赖，带 mtime+size 缓存）识别 2K 精绘成品 vs 低清九宫格裁切占位图
        for (const it of results) {
          const dimKey = `${it.path}|${Math.floor(it.mtimeMs || 0)}|${it.size || 0}`;
          const cachedDim = _pngDimCache.get(dimKey);
          let w = 0;
          let h = 0;
          if (cachedDim) {
            w = cachedDim.w;
            h = cachedDim.h;
          } else {
            try {
              const fd = fs.openSync(it.path, "r");
              const buf = Buffer.alloc(24);
              const n = fs.readSync(fd, buf, 0, 24, 0);
              fs.closeSync(fd);
              if (n >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
                w = buf.readUInt32BE(16);
                h = buf.readUInt32BE(20);
              }
            } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:collectImagesForDrama", _swallowErr); }
            if (_pngDimCache.size > 4000) _pngDimCache.clear();
            _pngDimCache.set(dimKey, { w, h });
          }
          it.width = w;
          it.height = h;
          it.is2kReady = Math.max(w, h) >= 1500 || (it.size || 0) >= 1500000;
        }
        results.sort((a, b) => {
          const rank = (name) => {
            if (/^C\d+/i.test(name)) return 10;
            if (/^P\d+/i.test(name)) return 20;
            if (/^S\d+/i.test(name)) return 30;
            if (/^\d+-\d+/i.test(name)) return 40;
            return 50;
          };
          const ra = rank(a.name);
          const rb = rank(b.name);
          if (ra !== rb) return ra - rb;
          return a.name.localeCompare(b.name, "zh-Hans-CN", { numeric: true });
        });
        if (_dramaImagesCache.size > 60) _dramaImagesCache.clear();
        _dramaImagesCache.set(imgCacheKey, { dirsSig: curDirsSig, result: results });
        return results;
      }
      if (pkgDirs && fs.existsSync(pkgDirs.images)) {
        scanDirImgs(pkgDirs.images, "工程分镜", 1, true);
      }
      if (results.length === 0) {
        if (pkgDirs && fs.existsSync(pkgDirs.images)) {
          const finalSubDir = path.join(pkgDirs.images, "定稿分镜");
          if (fs.existsSync(finalSubDir)) scanDirImgs(finalSubDir, "定稿分镜", 1, false);
        }
        if (extDir && fs.existsSync(extDir)) {
          scanDirImgs(extDir, "素材图", 1, false);
        }
      }
      // 将同镜多版本（_修改前备份 / _v2 / g1_v2 / 修正版）聚合到同一张卡片内，默认展示最新版 V2/V3
      const groupDraftImageVersions = (rawList, rootImagesDir) => {
        if (!Array.isArray(rawList) || rawList.length === 0) return [];
        const normalizeStem = (s) =>
          String(s || "")
            .replace(/\.[^.]+$/, "")
            .replace(/(?:[_\-\s]?(?:v\d+|修正版|改版|重画|新版|final))$/i, "")
            .trim()
            .toLowerCase();

        const canonicalKeyFor = (fp, isBackup = false) => {
          const base = path.basename(fp);
          const rel = rootImagesDir
            ? path.relative(rootImagesDir, fp).replace(/\\/g, "/")
            : base;
          const lowerRel = rel.toLowerCase();

          // 1) _修改前备份 里的命名：cropped_g1_panel_01.png 或 _修改前备份/g1/panel_01.png -> cropped/g1/panel_01；1-1.png -> shot/1-1
          if (isBackup) {
            const mBackCrop = base.match(/^cropped_([^_]+?)(?:_v\d+)?_(panel_\d+)/i);
            if (mBackCrop) {
              return `cropped/${mBackCrop[1].toLowerCase()}/${mBackCrop[2].toLowerCase()}`;
            }
            const mBackSub = lowerRel.match(/_修改前备份\/([^/]+)\/([^/]+)$/);
            if (mBackSub && /^panel_\d+/i.test(mBackSub[2])) {
              const sub = mBackSub[1].replace(/(?:[_\-]?v\d+|_修正版|_改版)$/i, "");
              return `cropped/${sub}/${normalizeStem(mBackSub[2])}`;
            }
          }

          // 1b) 标准剧本场次镜号命名：1-1.png / 1-1_v2.png / 2-3a.png -> shot/1-1
          const shotStem = normalizeStem(base);
          if (/^\d+-\d+[a-z]?$/i.test(shotStem)) {
            return `shot/${shotStem}`;
          }

          // 2) 兼容旧版 cropped/<g1>/panel_XX.png -> cropped/g1/panel_XX
          const mCrop = lowerRel.match(/cropped\/([^/]+)\/([^/]+)$/);
          if (mCrop) {
            const sub = mCrop[1].replace(/(?:[_\-]?v\d+|_修正版|_改版)$/i, "");
            const stem = normalizeStem(mCrop[2]);
            return `cropped/${sub}/${stem}`;
          }

          // 3) 九宫格整图：grid_01_第1至3场.png / grid_01_修正版.png -> grid_01
          const mGrid = base.match(/^(grid[_\-]?\d+)/i);
          if (mGrid) return `grid/${mGrid[1].toLowerCase().replace("-", "_")}`;

          // 4) 定妆 / 道具 / 空镜图：C01_xxx / P01_xxx / S01_xxx
          return `asset/${normalizeStem(base)}`;
        };

        // 收集 _修改前备份 里的 V1 历史图
        const backupCandidates = [];
        const collectBackups = (dir, depth = 0) => {
          if (!dir || depth > 3 || !fs.existsSync(dir)) return;
          try {
            for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
              const full = path.join(dir, ent.name);
              if (ent.isDirectory()) {
                if (ent.name === "_修改前备份") {
                  const walkBackup = (bDir, bDepth = 0) => {
                    if (bDepth > 2) return;
                    for (const bf of fs.readdirSync(bDir, { withFileTypes: true })) {
                      const bfp = path.join(bDir, bf.name);
                      if (bf.isDirectory()) {
                        walkBackup(bfp, bDepth + 1);
                      } else if (bf.isFile() && /\.(png|jpg|jpeg|webp)$/i.test(bf.name)) {
                        try {
                          const st = fs.statSync(bfp);
                          backupCandidates.push({
                            name: bf.name,
                            path: bfp,
                            url: pathToFileURL(bfp).href,
                            tag: "备份旧版",
                            mtimeMs: st.mtimeMs || 0,
                            size: st.size || 0,
                            isBackup: true,
                          });
                        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:walkBackup", _swallowErr); }
                      }
                    }
                  };
                  walkBackup(full, 0);
                } else if (!ent.name.startsWith("_")) {
                  collectBackups(full, depth + 1);
                }
              }
            }
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:collectBackups", _swallowErr); }
        };
        if (rootImagesDir) collectBackups(rootImagesDir, 0);

        const groupMap = new Map();
        const groupOrder = [];
        const addToGroup = (key, item) => {
          if (!groupMap.has(key)) {
            groupMap.set(key, []);
            groupOrder.push(key);
          }
          groupMap.get(key).push(item);
        };

        for (const item of rawList) {
          addToGroup(canonicalKeyFor(item.path, false), { ...item, isBackup: false });
        }
        // 只把能匹配到现有正图分组的备份文件归为该镜头的 V1，避免孤立备份占卡片
        for (const bk of backupCandidates) {
          const bkKey = canonicalKeyFor(bk.path, true);
          if (groupMap.has(bkKey)) {
            groupMap.get(bkKey).push(bk);
          }
        }

        const out = [];
        for (const key of groupOrder) {
          const arr = groupMap.get(key) || [];
          if (!arr.length) continue;
          // 排序：备份旧版在前，其次按修改时间升序，再按是否带 v2/修正版 升序
          arr.sort((a, b) => {
            if (Boolean(a.isBackup) !== Boolean(b.isBackup)) return a.isBackup ? -1 : 1;
            const aVer = /(?:_v(\d+)|修正版)/i.test(a.path) ? 1 : 0;
            const bVer = /(?:_v(\d+)|修正版)/i.test(b.path) ? 1 : 0;
            const tDiff = (a.mtimeMs || 0) - (b.mtimeMs || 0);
            if (Math.abs(tDiff) > 2000) return tDiff;
            return aVer - bVer;
          });
          // 去重：如果 g1/panel_01.png 与 g1_v2/panel_01.png 字节大小完全一致且非备份，保留主路径只留 1 份
          const deduped = [];
          for (const it of arr) {
            const dup = deduped.find(
              (x) => !x.isBackup && !it.isBackup && x.size > 0 && x.size === it.size
            );
            if (dup) {
              // 保留较短/主目录路径（如 cropped/g1/panel_01.png 优于 g1_v2）
              if (it.path.length < dup.path.length) {
                Object.assign(dup, it);
              }
              continue;
            }
            deduped.push(it);
          }

          const versions = deduped.map((it, idx) => ({
            label: `V${idx + 1}`,
            name: it.name,
            path: it.path,
            url: it.url,
            mtimeMs: it.mtimeMs || 0,
            isBackup: Boolean(it.isBackup),
          }));
          const latest = versions[versions.length - 1];
          const primaryNonBackup = [...deduped].reverse().find((x) => !x.isBackup) || deduped[deduped.length - 1];
          const relDisplay = rootImagesDir
            ? path.relative(rootImagesDir, primaryNonBackup.path).replace(/\\/g, "/").replace(/^初稿分镜\/cropped\//, "").replace(/^cropped\//, "")
            : primaryNonBackup.name;
          out.push({
            name: primaryNonBackup.name,
            displaySub: relDisplay,
            path: latest.path,
            url: latest.url,
            tag: primaryNonBackup.tag,
            mtimeMs: latest.mtimeMs,
            versionLabel: latest.label,
            versionCount: versions.length,
            versions,
            groupKey: key,
            allPaths: deduped.map((x) => x.path),
          });
        }
        // 按清晰制作顺序排序：角色 C01 -> 道具 P01 -> 空镜 S01 -> 分镜单镜(1-1/g1/g2) -> 九宫格整图 grid_01
        const rankOf = (it) => {
          const n = String(it.name || "");
          if (/^C\d+/i.test(n)) return 1;
          if (/^P\d+/i.test(n)) return 2;
          if (/^S\d+/i.test(n)) return 3;
          if (/^grid/i.test(n)) return 5;
          return 4;
        };
        out.sort((a, b) => {
          const rDiff = rankOf(a) - rankOf(b);
          if (rDiff !== 0) return rDiff;
          return String(a.displaySub || a.name).localeCompare(String(b.displaySub || b.name), "zh-Hans-CN", { numeric: true });
        });
        return out;
      };

      const grouped = groupDraftImageVersions(results, pkgDirs ? pkgDirs.images : "");
      if (_dramaImagesCache.size > 60) _dramaImagesCache.clear();
      _dramaImagesCache.set(imgCacheKey, { dirsSig: curDirsSig, result: grouped });
      return grouped;
    };

    // 4. 解析提示词段（优先用当前加载的 engine 状态，否则快速扫描 promptFile）
    const activePkgDirs = projectsRoot ? resolveDramaProjectDirs(projectsRoot, activeMeta.title) : null;
    const videoDirsToScan = [];
    const pushVideoDir = (d) => {
      if (!d) return;
      const norm = path.resolve(String(d).trim());
      if (!videoDirsToScan.includes(norm) && fs.existsSync(norm)) videoDirsToScan.push(norm);
    };
    if (activePkgDirs && activePkgDirs.videos) pushVideoDir(activePkgDirs.videos);
    if (activeMeta.promptFile && fs.existsSync(activeMeta.promptFile)) {
      try {
        const rawPrompt = fs.readFileSync(activeMeta.promptFile, "utf8");
        for (const ln of rawPrompt.split(/\r?\n/).slice(0, 40)) {
          const cleanLn = ln.replace(/^\uFEFF/, "").trim();
          const mOut = cleanLn.match(/^(?:输出文件夹|输出目录|成片文件夹|Output\s*Folder|Output\s*Dir)\s*[:：]\s*(.+)$/i);
          if (mOut && mOut[1]) pushVideoDir(mOut[1].trim());
          const mImg = cleanLn.match(/^(?:图片文件夹|图片目录|素材文件夹|Image\s*Folder|Image\s*Dir)\s*[:：]\s*(.+)$/i);
          if (mImg && mImg[1]) {
            const imgD = mImg[1].trim();
            pushVideoDir(path.join(path.dirname(path.dirname(imgD)), "完成", path.basename(imgD)));
          }
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:getCanvasData", _swallowErr); }
    }
    const cleanTitleDir = sanitizeDramaFolderName(activeMeta.title);
    if (videoOutDir) {
      if (cleanTitleDir) pushVideoDir(path.join(videoOutDir, cleanTitleDir));
      pushVideoDir(path.join(videoOutDir, activeMeta.title));
    }
    const defaultOutRoot = path.join(wsRoot, "output");
    if (cleanTitleDir) pushVideoDir(path.join(defaultOutRoot, cleanTitleDir));
    pushVideoDir(path.join(defaultOutRoot, activeMeta.title));

    let activeVideoCount = 0;
    let activeVideoFiles = [];
    const seenMp4 = new Set();
    let resolvedVideoOutDir = (activePkgDirs && fs.existsSync(activePkgDirs.videos)) ? activePkgDirs.videos : videoOutDir;
    for (const vDir of videoDirsToScan) {
      try {
        const mp4s = fs.readdirSync(vDir).filter((f) => /\.mp4$/i.test(f));
        if (mp4s.length > 0 && resolvedVideoOutDir === videoOutDir) resolvedVideoOutDir = vDir;
        for (const f of mp4s) {
          const fp = path.join(vDir, f);
          if (seenMp4.has(fp)) continue;
          let st = null;
          try { st = fs.statSync(fp); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:getCanvasData", _swallowErr); }
          if (!st || st.size < 1024) continue;
          seenMp4.add(fp);
          activeVideoFiles.push({ name: f, path: fp, url: pathToFileURL(fp).href, mtimeMs: st.mtimeMs || 0 });
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:getCanvasData", _swallowErr); }
    }
    activeVideoFiles.sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0));
    activeVideoCount = activeVideoFiles.length;

    let segments = [];
    const isSameLoadedProject =
      Boolean(loadedTitle && loadedTitle === activeMeta.title && Array.isArray(pubState.segments)) &&
      (!activeMeta.promptFile || !pubState.projectPath || path.resolve(activeMeta.promptFile) === path.resolve(pubState.projectPath));
    if (isSameLoadedProject) {
      segments = pubState.segments.map((s) => ({
        name: s.name,
        status: s.status || "pending",
        duration: s.duration || "",
        videoPath: s.outputPath || "",
        videoUrl: s.outputPath && fs.existsSync(s.outputPath) ? pathToFileURL(s.outputPath).href : "",
      }));
    } else if (activeMeta.promptFile && fs.existsSync(activeMeta.promptFile)) {
      try {
        const rawPrompt = fs.readFileSync(activeMeta.promptFile, "utf8");
        const matches = [...rawPrompt.matchAll(/^#{1,3}\s+([^\r\n]+)/gm)];
        for (const m of matches) {
          const h = m[1].trim();
          const segM = h.match(/(\d+-\d+)/);
          if (segM) {
            const segId = segM[1];
            const esc = segId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const re = new RegExp(`(^|[^0-9a-zA-Z\\-])${esc}([^0-9a-zA-Z]|$)`);
            const hit = activeVideoFiles.find((f) => re.test(f.name));
            segments.push({
              name: segId,
              status: hit ? "已完成" : "ready",
              duration: "",
              videoPath: hit ? hit.path : "",
              videoUrl: hit ? hit.url : "",
            });
          }
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:getCanvasData", _swallowErr); }
    }

    // 5. 读图片/定稿反馈数据
    let draftImageFeedbacks = {};
    let draftFeedbackMdPath = "";
    let finalFeedbackData = { selectedImages: [], excludedImages: [], addedImages: [], removedImages: [], imageNotes: {}, updatedAt: "" };
    let finalFeedbackMdPath = "";
    try {
      if (activePkgDirs && activePkgDirs.images) {
        draftFeedbackMdPath = path.join(activePkgDirs.images, "初稿图片反馈.md");
        const draftJson = path.join(activePkgDirs.images, ".draft_image_feedback.json");
        const legacyJson = path.join(activePkgDirs.images, ".image_feedback.json");
        const readJson = fs.existsSync(draftJson) ? draftJson : (fs.existsSync(legacyJson) ? legacyJson : "");
        if (readJson) {
          const parsed = JSON.parse(fs.readFileSync(readJson, "utf8").replace(/^\uFEFF/, ""));
          if (parsed && typeof parsed === "object") draftImageFeedbacks = parsed;
        }
      }
      if (activePkgDirs && activePkgDirs.root) {
        finalFeedbackMdPath = path.join(activePkgDirs.root, "定稿反馈.md");
        const finalJson = path.join(activePkgDirs.root, ".final_feedback.json");
        if (fs.existsSync(finalJson)) {
          const parsedFinal = JSON.parse(fs.readFileSync(finalJson, "utf8").replace(/^\uFEFF/, ""));
          if (parsedFinal && typeof parsedFinal === "object") {
            finalFeedbackData = {
              selectedImages: Array.isArray(parsedFinal.selectedImages) ? parsedFinal.selectedImages : [],
              excludedImages: Array.isArray(parsedFinal.excludedImages) ? parsedFinal.excludedImages : [],
              addedImages: Array.isArray(parsedFinal.addedImages) ? parsedFinal.addedImages : [],
              removedImages: Array.isArray(parsedFinal.removedImages) ? parsedFinal.removedImages : [],
              sceneOverrides: (parsedFinal.sceneOverrides && typeof parsedFinal.sceneOverrides === "object") ? parsedFinal.sceneOverrides : {},
              imageNotes: (parsedFinal.imageNotes && typeof parsedFinal.imageNotes === "object") ? parsedFinal.imageNotes : {},
              updatedAt: String(parsedFinal.updatedAt || ""),
            };
          }
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_scanner.cjs:getCanvasData", _swallowErr); }

    const legacyData = detectLegacyDramaData();
    const draftFullText = safeReadText(activeMeta.draftFile, 24000);
    const storyFinalFullText = safeReadText(activeMeta.storyFinalFile, 120000);
    const genFinalFullText = safeReadText(activeMeta.genFinalFile, 120000);
    const promptFullText = safeReadText(activeMeta.promptFile, 120000);
    const finalPreview =
      activeMeta.finalFile &&
      activeMeta.finalFile !== activeMeta.storyFinalFile &&
      activeMeta.finalFile !== activeMeta.genFinalFile
        ? safeReadText(activeMeta.finalFile, 24000)
        : "";
    const resultPayload = {
      dramas,
      hiddenDramas,
      legacyData,
      activeDrama: {
        ...activeMeta,
        pkgDirs: activePkgDirs,
        videoCount: activeVideoCount,
        draftFullText,
        finalPreview,
        storyFinalFullText,
        genFinalFullText,
        promptFullText,
        assets: collectImagesForDrama(activeMeta.title, false),
        finalAssets: collectImagesForDrama(activeMeta.title, true),
        finalImagesDir: (activeMeta.externalImagesDir && fs.existsSync(activeMeta.externalImagesDir))
          ? activeMeta.externalImagesDir
          : (activePkgDirs ? path.join(activePkgDirs.images, "定稿分镜") : ""),
        draftImageFeedbacks,
        draftFeedbackMdPath,
        finalFeedbackData,
        finalFeedbackMdPath,
        segments,
        videoFiles: activeVideoFiles,
        videoOutDir: resolvedVideoOutDir,
      },
      loadedProjectPath: pubState.projectPath || "",
    };
    _canvasAutoCache = { key: requestedCacheKey, ts: Date.now(), data: resultPayload };
    return resultPayload;
  }

  return {
    getCanvasData,
    invalidateCache,
  };
};
