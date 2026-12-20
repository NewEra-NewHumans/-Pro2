"use strict";
const { swallow: __swallow } = require("../core/swallow.cjs");

/**
 * 剧目档案、日报工具箱与海报选择 IPC 路由模块（从 main.cjs 独立拆分）
 */

const fs = require("node:fs");
const path = require("node:path");
const { createAutoShutdownManager } = require("../core/auto_shutdown.cjs");

function registerToolkitIpc({
  handle,
  engine,
  APPDATA_DIR,
  DEFAULT_WORKSPACE_PATHS,
  WORKFLOW_ROOT_DIR,
  readPortableSeed,
  dialog,
  getMainWindow,
  getManualController = null,
  syncFinalScriptsToStoryboards,
}) {
  const TOOLKIT_FILE = path.join(APPDATA_DIR, "studio_toolkit_data.json");

  function loadToolkitStore() {
    let store = {
      defaultQuota: "2个难，2分钟~3分钟",
      dailyReports: {},
      dramaArchives: {},
      customDramas: [],
    };
    try {
      const seed = readPortableSeed();
      if (seed && seed.toolkit && typeof seed.toolkit === "object") {
        store = { ...store, ...seed.toolkit };
      }
      if (fs.existsSync(TOOLKIT_FILE)) {
        const raw = JSON.parse(fs.readFileSync(TOOLKIT_FILE, "utf8"));
        if (raw && typeof raw === "object") {
          store = { ...store, ...raw };
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_toolkit.cjs:loadToolkitStore", _swallowErr); }
    return store;
  }

  function saveToolkitStore(store) {
    try {
      fs.writeFileSync(TOOLKIT_FILE, JSON.stringify(store, null, 2), "utf8");
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_toolkit.cjs:saveToolkitStore", _swallowErr); }
  }

  function getMp4DurationSec(filePath) {
    try {
      const stat = fs.statSync(filePath);
      const fd = fs.openSync(filePath, "r");
      try {
        let offset = 0;
        const headerBuf = Buffer.alloc(16);
        while (offset + 8 <= stat.size) {
          const bytesRead = fs.readSync(fd, headerBuf, 0, 16, offset);
          if (bytesRead < 8) break;
          let boxSize = headerBuf.readUInt32BE(0);
          const boxType = headerBuf.toString("ascii", 4, 8);
          let headerSize = 8;
          if (boxSize === 1 && bytesRead >= 16) {
            boxSize = Number(headerBuf.readBigUInt64BE(8));
            headerSize = 16;
          } else if (boxSize === 0) {
            boxSize = stat.size - offset;
          }
          if (boxSize < headerSize) break;

          if (boxType === "moov") {
            const readLen = Math.min(boxSize, 512 * 1024);
            const moovBuf = Buffer.alloc(readLen);
            fs.readSync(fd, moovBuf, 0, readLen, offset);
            const mvhdIdx = moovBuf.indexOf(Buffer.from("mvhd", "ascii"));
            if (mvhdIdx >= 4) {
              const ver = moovBuf.readUInt8(mvhdIdx + 4);
              if (ver === 0 && mvhdIdx + 24 <= moovBuf.length) {
                const timeScale = moovBuf.readUInt32BE(mvhdIdx + 16);
                const duration = moovBuf.readUInt32BE(mvhdIdx + 20);
                if (timeScale > 0) return duration / timeScale;
              } else if (ver === 1 && mvhdIdx + 32 <= moovBuf.length) {
                const timeScale = moovBuf.readUInt32BE(mvhdIdx + 24);
                const duration = Number(moovBuf.readBigUInt64BE(mvhdIdx + 28));
                if (timeScale > 0) return duration / timeScale;
              }
            }
            break;
          }
          offset += boxSize;
        }
      } finally {
        fs.closeSync(fd);
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_toolkit.cjs:getMp4DurationSec", _swallowErr); }
    return 0;
  }

  function calcFinishedFolderDuration(dirPath) {
    if (!dirPath || !fs.existsSync(dirPath)) return null;
    let files = [];
    try {
      files = fs.readdirSync(dirPath).filter((f) => f.toLowerCase().endsWith(".mp4"));
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_toolkit.cjs:calcFinishedFolderDuration", _swallowErr); }
    if (!files.length) return null;

    const segMap = new Map();
    const splitParents = new Set();

    for (const f of files) {
      if (/^202\d{5}/.test(f)) continue;
      const m = f.match(/^(\d+-\d+)([a-zA-Z]?)(?:-(\d+))?\.mp4$/i);
      if (!m) continue;
      const numPart = m[1];
      const letterPart = (m[2] || "").toLowerCase();
      const rerunVer = m[3] ? parseInt(m[3], 10) : 0;
      if (letterPart === "a") splitParents.add(numPart);

      const baseId = `${numPart}${letterPart}`;
      const fullP = path.join(dirPath, f);
      let mtime = 0;
      try {
        mtime = fs.statSync(fullP).mtimeMs;
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_toolkit.cjs:calcFinishedFolderDuration", _swallowErr); }
      const prev = segMap.get(baseId);
      if (!prev || rerunVer > prev.rerunVer || (rerunVer === prev.rerunVer && mtime > prev.mtime)) {
        const dur = getMp4DurationSec(fullP);
        if (dur > 0) {
          segMap.set(baseId, {
            baseId,
            numPart,
            letterPart,
            rerunVer,
            mtime,
            dur,
          });
        }
      }
    }

    const activeSegs = [...segMap.values()].filter((x) => !(x.letterPart === "" && splitParents.has(x.numPart)));
    if (!activeSegs.length) return null;

    let totalSec = 0;
    for (const s of activeSegs) totalSec += s.dur;
    const roundedSec = Math.round(totalSec);
    const mins = Math.floor(roundedSec / 60);
    const secs = roundedSec % 60;
    return {
      count: activeSegs.length,
      totalSec: roundedSec,
      text: `${mins}分${String(secs).padStart(2, "0")}秒 (${activeSegs.length}镜/${roundedSec}s)`,
    };
  }

  function discoverWorkspaceDramasForToolkit(store) {
    const legacyOutputDir = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "output");
    const sbDir = legacyOutputDir;
    const finalScriptDir =
      engine.proMeta.finalStoryboardDir ||
      engine.settings.finalStoryboardDir ||
      DEFAULT_WORKSPACE_PATHS.finalStoryboardDir;
    const promptDir = engine.settings.watchDir || DEFAULT_WORKSPACE_PATHS.watchDir;

    syncFinalScriptsToStoryboards(sbDir, finalScriptDir, promptDir);

    const itemsMap = new Map();

    const titleNormalizeMap = {
      "土豆里藏着父亲的一生": "藏在土豆里的金块",
      "1030藏在土豆里的金块": "藏在土豆里的金块",
      "1030白漆底下是金子": "白漆底下是金子",
      "1030黄金竹炭": "黄金竹炭",
      "黑炭里的真金": "黄金竹炭",
      "黑布底下的黄金山洞": "黄金山洞的考验",
      "后备箱的金砖": "废车里的黄金家底",
      "1029后备箱的金砖": "废车里的黄金家底",
      "1028嫁妆银镯": "嫁妆银镯",
      "1028泥坑里的皇冠": "泥坑里的皇冠",
      "1019食盐拌饭": "爸爸吃饱了",
      "教堂内的演讲": "教堂里的最后一通语音",
      "泥水里的白手帕": "宝妈帮盲人",
      "1028宝妈帮盲人": "宝妈帮盲人",
    };
    const normTitle = (raw) => {
      const t = String(raw || "").replace(/^\d{4}/, "").trim();
      return titleNormalizeMap[raw] || titleNormalizeMap[t] || t;
    };

    // 1. 扫描所有完成视频目录与提示词目录，优先按实际跑出来的 .mp4 视频文件计算真实总时长，并记录每个剧本对应的图片文件夹
    const actualVideoDurMap = new Map();
    const promptDurMap = new Map();
    const promptDateMap = new Map();
    const promptImgDirMap = new Map();

    const fallbackImgDirMap = {};

    const tryRegisterFinishedDir = (dramaName, finDir) => {
      const cName = normTitle(dramaName);
      if (!cName || actualVideoDurMap.has(cName)) return;
      const calc = calcFinishedFolderDuration(finDir);
      if (calc && calc.count > 0) {
        actualVideoDurMap.set(cName, calc.text);
      }
    };

    try {
      if (fs.existsSync(promptDir)) {
        for (const f of fs.readdirSync(promptDir)) {
          if (!f.endsWith("_提示词.md")) continue;
          const rawTitle = f.replace(/_提示词\.md$/i, "").trim();
          const cleanTitle = normTitle(rawTitle);
          const fullMd = path.join(promptDir, f);
          const stat = fs.statSync(fullMd);
          const d = stat.mtime;
          const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
          promptDateMap.set(cleanTitle, ymd);

          const txt = fs.readFileSync(fullMd, "utf8");
          const outMatch = txt.match(/输出文件夹[：:]\s*([^\r\n]+)/);
          const imgMatch = txt.match(/图片文件夹[：:]\s*([^\r\n]+)/);
          if (imgMatch && imgMatch[1].trim() && fs.existsSync(imgMatch[1].trim())) {
            promptImgDirMap.set(cleanTitle, imgMatch[1].trim());
          }
          if (outMatch && outMatch[1].trim()) {
            tryRegisterFinishedDir(cleanTitle, outMatch[1].trim());
          }
          if (!actualVideoDurMap.has(cleanTitle) && imgMatch && imgMatch[1].trim()) {
            const imgDir = imgMatch[1].trim();
            const subFinRoot = path.join(imgDir, "完成");
            if (fs.existsSync(subFinRoot)) {
              tryRegisterFinishedDir(cleanTitle, subFinRoot);
              for (const sf of fs.readdirSync(subFinRoot)) {
                const sfp = path.join(subFinRoot, sf);
                try {
                  if (fs.statSync(sfp).isDirectory()) {
                    tryRegisterFinishedDir(cleanTitle, sfp);
                  }
                } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_toolkit.cjs:discoverWorkspaceDramasForToolkit", _swallowErr); }
              }
            }
          }

          let totalSec = 0;
          let segCnt = 0;
          for (const m of txt.matchAll(/时长[：:]\s*(\d+)/g)) {
            totalSec += parseInt(m[1], 10) || 0;
            segCnt++;
          }
          if (totalSec > 0) {
            const mins = Math.floor(totalSec / 60);
            const secs = totalSec % 60;
            promptDurMap.set(cleanTitle, `${mins}分${String(secs).padStart(2, "0")}秒 (${segCnt}镜/${totalSec}s)`);
          }
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_toolkit.cjs:discoverWorkspaceDramasForToolkit", _swallowErr); }

    // 补充扫描当前工作区视频产出目录（跨机器动态路径，零盘符硬编码）
    try {
      const videoRoot = engine.proMeta.videoOutputDir || DEFAULT_WORKSPACE_PATHS.videoOutputDir;
      if (videoRoot && fs.existsSync(videoRoot)) {
        for (const sub of fs.readdirSync(videoRoot)) {
          const subP = path.join(videoRoot, sub);
          try {
            if (fs.statSync(subP).isDirectory()) {
              tryRegisterFinishedDir(sub, subP);
            }
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_toolkit.cjs:discoverWorkspaceDramasForToolkit", _swallowErr); }
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_toolkit.cjs:discoverWorkspaceDramasForToolkit", _swallowErr); }

    const aliasMap = {
      "1103黑眼圈": { name: "打翻的一盘菜与未接的妈妈来电", date: "2026-11-03" },
      "1103百万巨款": { name: "掉落的医院账单与百万巨款", date: "2026-11-03" },
      "1102假金条": { name: "金锡纸包着的铁块", date: "2026-11-02" },
      "1101金矿宝箱": { name: "古木箱里的黄金与一袋米", date: "2026-11-01" },
      "1101改造地下室": { name: "废弃地下室里的圣母小礼堂", date: "2026-11-01" },
      "1031改造小破店": { name: "改造奶奶的梦想小店", date: "2026-11-01" },
      "1031一杯咖啡": { name: "那杯泼醒我的咖啡", date: "2026-10-31" },
      "1031山洞里的金矿": { name: "黄金山洞的考验", date: "2026-10-31" },
      "土豆里藏着父亲的一生": { name: "藏在土豆里的金块", date: "2026-10-30" },
      "1030藏在土豆里的金块": { name: "藏在土豆里的金块", date: "2026-10-30" },
      "1030白漆底下是金子": { name: "白漆底下是金子", date: "2026-10-30" },
      "1030黄金竹炭": { name: "黄金竹炭", date: "2026-10-30" },
      "1029金芒果": { name: "藏在烂果筐里的黄金", date: "2026-10-29" },
      "1029后备箱的金砖": { name: "废车里的黄金家底", date: "2026-10-29" },
      "1028嫁妆银镯": { name: "嫁妆银镯", date: "2026-10-28" },
      "1028泥坑里的皇冠": { name: "泥坑里的皇冠", date: "2026-10-28" },
      "1027-伊凡-教堂故事": { name: "教堂里的最后一通语音", date: "2026-10-28" },
      "1028宝妈帮盲人": { name: "宝妈帮盲人", date: "2026-10-28" },
      "1019食盐拌饭": { name: "爸爸吃饱了", date: "2026-10-21" },
    };

    try {
      if (fs.existsSync(sbDir)) {
        const allFolders = fs.readdirSync(sbDir).filter((f) => {
          try {
            return fs.statSync(path.join(sbDir, f)).isDirectory();
          } catch {
            return false;
          }
        });

        // 仅放入已定稿的剧本（带 _final_panels/manifest.json 的定稿剧目），不放初稿剧目
        for (const f of allFolders) {
          let manifestPath = path.join(sbDir, f, "_final_panels", "manifest.json");
          if (!fs.existsSync(manifestPath)) {
            manifestPath = path.join(legacyOutputDir, f, "_final_panels", "manifest.json");
          }
          if (!fs.existsSync(manifestPath)) continue;
          try {
            const mf = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
            const alias = aliasMap[f];
            const cleanName =
              (alias && alias.name) ||
              mf.cleanName ||
              String(mf.title || f)
                .replace(/^.*·\s*/, "")
                .trim();
            let firstImg = "";
            if (Array.isArray(mf.groups)) {
              for (const g of mf.groups) {
                if (g.images && g.images[0] && g.images[0].path) {
                  firstImg = g.images[0].path;
                  break;
                }
              }
            }
            const dateStr =
              (alias && alias.date) ||
              mf.date ||
              promptDateMap.get(cleanName) ||
              "2026-11-01";
            // 优先采用已生成完毕的真实 .mp4 视频总时长，未跑完视频时才回退至提示词/剧本预估时长
            const actualDur = actualVideoDurMap.get(cleanName);
            const durStr =
              actualDur ||
              promptDurMap.get(cleanName) ||
              mf.duration ||
              `2分30秒 (${mf.totalShots || 24}镜)`;

            const origImgDir =
              promptImgDirMap.get(cleanName) ||
              (fallbackImgDirMap[cleanName] && fs.existsSync(fallbackImgDirMap[cleanName])
                ? fallbackImgDirMap[cleanName]
                : firstImg
                ? path.dirname(firstImg)
                : "");

            itemsMap.set(cleanName, {
              id: cleanName,
              title: cleanName,
              posterPath: firstImg,
              imageDir: origImgDir,
              date: dateStr,
              duration: durStr,
              hasActualVideoDur: Boolean(actualDur),
              link: "",
              effect: "",
              limitPush: 0,
              summary: "",
            });
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_toolkit.cjs:discoverWorkspaceDramasForToolkit", _swallowErr); }
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_toolkit.cjs:discoverWorkspaceDramasForToolkit", _swallowErr); }

    const validEffects = new Set(["", "大爆贴", "小爆贴", "一般偏上", "一般", "不好"]);

    // 合并用户已保存的编辑字段（海报、FB链接、效果标签、限流、总结），但时长始终以真实跑出视频时长为准
    const normalizePosterStr = (val, fallback = "") => {
      if (typeof val === "string" && val.trim() && val !== "[object Object]" && fs.existsSync(val.trim())) {
        return val.trim();
      }
      if (val && typeof val === "object" && !val.canceled && typeof val.filePath === "string" && val.filePath.trim()) {
        return val.filePath.trim();
      }
      return fallback || "";
    };

    const savedMap = store.dramaArchives || {};
    for (const [key, item] of itemsMap.entries()) {
      if (savedMap[key]) {
        const cleanPoster = normalizePosterStr(savedMap[key].posterPath, item.posterPath);
        const merged = {
          ...item,
          ...savedMap[key],
          posterPath: cleanPoster,
          imageDir: item.imageDir || savedMap[key].imageDir || (cleanPoster ? path.dirname(cleanPoster) : ""),
          duration: item.duration,
          date: item.date || savedMap[key].date,
        };
        if (!validEffects.has(merged.effect)) merged.effect = "";
        itemsMap.set(key, merged);
      }
    }
    for (const custom of store.customDramas || []) {
      if (custom && custom.id && custom.isCustom && !itemsMap.has(custom.id)) {
        if (/^[a-z0-9_]+$/i.test(custom.title || "")) continue;
        const sv = savedMap[custom.id] || {};
        const cPoster = normalizePosterStr(sv.posterPath, normalizePosterStr(custom.posterPath, ""));
        const merged = {
          ...custom,
          ...sv,
          posterPath: cPoster,
          imageDir: sv.imageDir || custom.imageDir || (cPoster ? path.dirname(cPoster) : ""),
        };
        if (!validEffects.has(merged.effect)) merged.effect = "";
        itemsMap.set(custom.id, merged);
      }
    }

    return [...itemsMap.values()].sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")));
  }

  handle("h3:getToolkitData", async () => {
    const store = loadToolkitStore();
    const dramas = discoverWorkspaceDramasForToolkit(store);
    return {
      defaultQuota: store.defaultQuota || "2个难，2分钟~3分钟",
      dailyReports: store.dailyReports || {},
      quickMemo: store.quickMemo || "",
      dramas,
    };
  });

  handle("h3:saveToolkitData", async (payload) => {
    const store = loadToolkitStore();
    if (payload && typeof payload === "object") {
      if (payload.defaultQuota !== undefined) {
        store.defaultQuota = String(payload.defaultQuota);
      }
      if (payload.quickMemo !== undefined) {
        store.quickMemo = String(payload.quickMemo);
      }
      if (payload.dailyReports && typeof payload.dailyReports === "object") {
        store.dailyReports = payload.dailyReports;
      }
      if (Array.isArray(payload.dramas)) {
        store.dramaArchives = store.dramaArchives || {};
        const customList = [];
        for (const d of payload.dramas) {
          if (!d || !d.id) continue;
          if (/^[a-z0-9_]+$/i.test(d.title || "")) continue;
          store.dramaArchives[d.id] = d;
          if (d.isCustom) customList.push(d);
        }
        store.customDramas = customList;
      }
      saveToolkitStore(store);
    }
    return {
      ok: true,
      defaultQuota: store.defaultQuota,
      dailyReports: store.dailyReports,
      quickMemo: store.quickMemo || "",
      dramas: discoverWorkspaceDramasForToolkit(store),
    };
  });

  handle("h3:browsePosterImage", async (payload) => {
    let startDir = "";
    const fallbackImgDirMap = {};

    const tryResolveDir = (p) => {
      if (!p || typeof p !== "string") return "";
      const trimmed = p.trim();
      if (!trimmed) return "";
      try {
        if (fs.existsSync(trimmed)) {
          const st = fs.statSync(trimmed);
          return path.resolve(st.isDirectory() ? trimmed : path.dirname(trimmed));
        }
        const parent = path.dirname(trimmed);
        if (parent && fs.existsSync(parent)) {
          return path.resolve(parent);
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_toolkit.cjs:tryResolveDir", _swallowErr); }
      return "";
    };

    if (typeof payload === "string") {
      startDir = tryResolveDir(payload);
    } else if (payload && typeof payload === "object") {
      const titleKey = String(payload.title || payload.id || "").trim();
      const mappedOrigDir = fallbackImgDirMap[titleKey] || fallbackImgDirMap[String(payload.id || "").trim()] || "";
      startDir =
        tryResolveDir(payload.imageDir) ||
        tryResolveDir(mappedOrigDir) ||
        tryResolveDir(payload.posterPath);
      // 如果 posterPath 指向 _final_panels 缓存目录，而原始图片文件夹存在，优先跳到原始图片文件夹
      if (startDir && startDir.includes("_final_panels") && mappedOrigDir && fs.existsSync(mappedOrigDir)) {
        startDir = path.resolve(mappedOrigDir);
      }
    }

    const dlgOpts = {
      title: "选择剧目竖版海报或分镜图",
      properties: ["openFile"],
      filters: [{ name: "图片文件", extensions: ["png", "jpg", "jpeg", "webp", "bmp", "gif", "jfif"] }],
    };
    if (startDir) {
      dlgOpts.defaultPath = startDir;
    }

    const res = await dialog.showOpenDialog(typeof getMainWindow === "function" ? getMainWindow() : null, dlgOpts);
    if (res.canceled || !res.filePaths.length) return "";
    return res.filePaths[0];
  });

  // ==================== 自动关机调度引擎（任务跑完后关机 / 定时关机 + 60s 安全缓冲） ====================
  const autoShutdown = createAutoShutdownManager({
    getActiveJobCount: () => {
      let total = 0;
      if (engine) {
        total += Array.isArray(engine.jobs) ? engine.jobs.length : 0;
        total += Array.isArray(engine.queue) ? engine.queue.length : 0;
        if (engine.contexts && typeof engine.contexts.values === "function") {
          for (const ctx of engine.contexts.values()) {
            if (!ctx || ctx === engine.view) continue;
            total += Array.isArray(ctx.jobs) ? ctx.jobs.length : 0;
            total += Array.isArray(ctx.queue) ? ctx.queue.length : 0;
          }
        }
      }
      if (typeof getManualController === "function") {
        const mc = getManualController();
        if (mc && typeof mc.getPublicState === "function") {
          const ms = mc.getPublicState();
          const mTasks = Array.isArray(ms && ms.tasks) ? ms.tasks : [];
          total += mTasks.filter((t) => t && (t.status === "排队中" || t.status === "生成中")).length;
        }
      }
      return total;
    },
    onStatusChange: (st) => {
      try {
        const win = typeof getMainWindow === "function" ? getMainWindow() : null;
        if (win && !win.isDestroyed() && win.webContents) {
          win.webContents.send("h3:autoShutdownUpdated", st);
        }
      } catch (_swallowErr) {
        typeof __swallow === "function" && __swallow("ipc_toolkit.cjs:autoShutdown.notify", _swallowErr);
      }
    },
    onLog: (msg) => engine && typeof engine.log === "function" && engine.log(msg),
    onToast: (msg, type) => engine && typeof engine.emitToast === "function" && engine.emitToast(msg, type),
  });
  if (engine) engine._autoShutdownManager = autoShutdown;

  handle("h3:getAutoShutdownStatus", () => autoShutdown.getStatus());
  handle("h3:setAutoShutdown", (payload = {}) => autoShutdown.configure(payload || {}));
  handle("h3:cancelAutoShutdown", () => autoShutdown.cancel({ silent: false }));
}

module.exports = { registerToolkitIpc };
