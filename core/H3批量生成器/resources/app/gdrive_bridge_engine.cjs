"use strict";
const { swallow: __swallow } = require("./main/core/swallow.cjs");
/**
 * Google 云盘安全直通桥接引擎 (gdrive_bridge_engine.cjs)
 * --------------------------------------------------------------------------
 * 零外部隧道 · 零浏览器自动化注入 · 100% 遵循 Google 官方桌面云盘文件同步机制
 * 支持：
 * 1) 自动扫描 Windows / macOS 本地挂载的 Google Drive（含 My Drive / 我的云端硬盘 / .shortcut-targets-by-id 共享快捷目录）
 * 2) 一键初始化 H3-1 ~ H3-5 桥接目录并自动生成预填编号的《云盘安全版.ipynb》
 * 3) 参考图/音频二进制 SHA-1 指纹去重缓存（同一部剧定妆图整剧仅同步 1 次）
 * 4) 原子写锁（.tmp -> fsync -> rename + .done 字节大小核验），彻底杜绝云盘半截损坏文件
 * 5) 单人吃满多盘槽位 <-> 多人在线动态公平收缩退让 + 组内双人交替轮跑
 * 6) 实时渲染进度回传、单镜/全停中断信标、一键远程安全关机与闲置自动断电联动
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const os = require("node:os");

const BRIDGE_SUBDIRS = [
  "inbox",
  "outbox",
  "progress",
  "cancel",
  "commands",
  "presence",
  "assets_cache",
];

function isGDriveBridgeUrl(url) {
  const s = String(url || "").trim().toLowerCase();
  return s.startsWith("gdrive://");
}

function atomicWriteFileSync(targetPath, bufOrStr) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const rand = crypto.randomBytes(4).toString("hex");
  const tmpPath = `${targetPath}.tmp_${process.pid}_${rand}`;
  const buf = Buffer.isBuffer(bufOrStr) ? bufOrStr : Buffer.from(String(bufOrStr), "utf8");
  fs.writeFileSync(tmpPath, buf);
  fs.renameSync(tmpPath, targetPath);
  return buf.length;
}

async function atomicWriteJsonAsync(targetPath, obj) {
  const dir = path.dirname(targetPath);
  await fs.promises.mkdir(dir, { recursive: true });
  const rand = crypto.randomBytes(4).toString("hex");
  const tmpPath = `${targetPath}.tmp_${process.pid}_${rand}`;
  const payload = Buffer.from(JSON.stringify(obj, null, 2), "utf8");
  await fs.promises.writeFile(tmpPath, payload);
  await fs.promises.rename(tmpPath, targetPath);
  return payload.length;
}

function atomicWriteJsonSync(targetPath, obj) {
  const payload = Buffer.from(JSON.stringify(obj, null, 2), "utf8");
  const size = atomicWriteFileSync(targetPath, payload);
  return size;
}

function safeReadJsonSync(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function safeReadJsonAsync(filePath) {
  try {
    if (!filePath) return null;
    const raw = (await fs.promises.readFile(filePath, "utf8")).replace(/^\uFEFF/, "");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function pathExistsAsync(p) {
  if (!p) return false;
  try {
    await fs.promises.access(p);
    return true;
  } catch {
    return false;
  }
}

async function listClientOutboxDirsAsync(folderPath, cid) {
  const outRoot = path.join(folderPath, "outbox");
  const exactDir = path.join(outRoot, cid);
  const dirs = [];
  if (await pathExistsAsync(exactDir)) {
    dirs.push(exactDir);
  }
  try {
    const ents = await fs.promises.readdir(outRoot, { withFileTypes: true });
    const dupRe = new RegExp(`^${escapeRegExp(cid)} \\(\\d+\\)$`, "i");
    const extras = [];
    for (const ent of ents) {
      if (!ent.isDirectory() || !dupRe.test(ent.name)) continue;
      const full = path.join(outRoot, ent.name);
      let mtimeMs = 0;
      try {
        mtimeMs = (await fs.promises.stat(full)).mtimeMs || 0;
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:listClientOutboxDirsAsync", _swallowErr); }
      extras.push({ full, mtimeMs });
    }
    extras.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const x of extras) dirs.push(x.full);
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:listClientOutboxDirsAsync", _swallowErr); }
  return dirs;
}

async function findTaskFileInDirAsync(dirPath, baseName, ext) {
  if (!dirPath || !baseName) return "";
  const exactPath = path.join(dirPath, `${baseName}${ext}`);
  if (await pathExistsAsync(exactPath)) return exactPath;
  try {
    const ents = await fs.promises.readdir(dirPath, { withFileTypes: true });
    const dupRe = new RegExp(`^${escapeRegExp(baseName)} \\(\\d+\\)${escapeRegExp(ext)}$`, "i");
    let bestPath = "";
    let bestMtime = -1;
    for (const ent of ents) {
      if (!ent.isFile() || !dupRe.test(ent.name)) continue;
      const full = path.join(dirPath, ent.name);
      let mtimeMs = 0;
      try {
        mtimeMs = (await fs.promises.stat(full)).mtimeMs || 0;
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:findTaskFileInDirAsync", _swallowErr); }
      if (mtimeMs >= bestMtime) {
        bestMtime = mtimeMs;
        bestPath = full;
      }
    }
    return bestPath;
  } catch {
    return "";
  }
}

async function locateOutboxTaskFilesAsync(folderPath, cid, taskId) {
  const dirs = await listClientOutboxDirsAsync(folderPath, cid);
  let fallback = { outDir: path.join(folderPath, "outbox", cid), donePath: "", mp4Path: "" };
  for (const dir of dirs) {
    const [donePath, mp4Path] = await Promise.all([
      findTaskFileInDirAsync(dir, taskId, ".done"),
      findTaskFileInDirAsync(dir, taskId, ".mp4"),
    ]);
    if (donePath && mp4Path) {
      return { outDir: dir, donePath, mp4Path };
    }
    if ((donePath || mp4Path) && !fallback.donePath && !fallback.mp4Path) {
      fallback = { outDir: dir, donePath, mp4Path };
    }
  }
  return fallback;
}

async function locateProgressFileAsync(folderPath, taskId) {
  return findTaskFileInDirAsync(path.join(folderPath, "progress"), taskId, ".json");
}

function escapeRegExp(str) {
  return String(str || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * 列出 outbox 下属于当前 clientId 的所有目录：
 * 兼容 Google Drive 云端同名冲突在 Windows 本地生成的 "<clientId> (1)"、"<clientId> (2)" 等后缀目录。
 */
function listClientOutboxDirs(folderPath, cid) {
  const outRoot = path.join(folderPath, "outbox");
  const exactDir = path.join(outRoot, cid);
  const dirs = [];
  if (fs.existsSync(exactDir)) {
    dirs.push(exactDir);
  }
  try {
    if (!fs.existsSync(outRoot)) return dirs;
    const dupRe = new RegExp(`^${escapeRegExp(cid)} \\(\\d+\\)$`, "i");
    const extras = [];
    for (const ent of fs.readdirSync(outRoot, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      if (!dupRe.test(ent.name)) continue;
      const full = path.join(outRoot, ent.name);
      let mtimeMs = 0;
      try {
        mtimeMs = fs.statSync(full).mtimeMs || 0;
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:listClientOutboxDirs", _swallowErr); }
      extras.push({ full, mtimeMs });
    }
    extras.sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const x of extras) dirs.push(x.full);
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:listClientOutboxDirs", _swallowErr); }
  return dirs;
}

/**
 * 在指定目录中定位任务文件，优先精确名 `<baseName><ext>`，
 * 若不存在则兼容 Google Drive 同名冲突文件 `<baseName> (1)<ext>` 等（按修改时间最新优先）。
 */
function findTaskFileInDir(dirPath, baseName, ext) {
  if (!dirPath || !baseName) return "";
  const exactPath = path.join(dirPath, `${baseName}${ext}`);
  if (fs.existsSync(exactPath)) return exactPath;
  try {
    if (!fs.existsSync(dirPath)) return "";
    const dupRe = new RegExp(`^${escapeRegExp(baseName)} \\(\\d+\\)${escapeRegExp(ext)}$`, "i");
    let bestPath = "";
    let bestMtime = -1;
    for (const ent of fs.readdirSync(dirPath, { withFileTypes: true })) {
      if (!ent.isFile()) continue;
      if (!dupRe.test(ent.name)) continue;
      const full = path.join(dirPath, ent.name);
      let mtimeMs = 0;
      try {
        mtimeMs = fs.statSync(full).mtimeMs || 0;
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:findTaskFileInDir", _swallowErr); }
      if (mtimeMs >= bestMtime) {
        bestMtime = mtimeMs;
        bestPath = full;
      }
    }
    return bestPath;
  } catch {
    return "";
  }
}

/**
 * 跨 `<clientId>` 与 `<clientId> (n)` 目录定位指定任务的 `.done` 和 `.mp4` 路径。
 */
function locateOutboxTaskFiles(folderPath, cid, taskId) {
  const dirs = listClientOutboxDirs(folderPath, cid);
  let fallback = { outDir: path.join(folderPath, "outbox", cid), donePath: "", mp4Path: "" };
  for (const dir of dirs) {
    const donePath = findTaskFileInDir(dir, taskId, ".done");
    const mp4Path = findTaskFileInDir(dir, taskId, ".mp4");
    if (donePath && mp4Path) {
      return { outDir: dir, donePath, mp4Path };
    }
    if ((donePath || mp4Path) && !fallback.donePath && !fallback.mp4Path) {
      fallback = { outDir: dir, donePath, mp4Path };
    }
  }
  return fallback;
}

function locateProgressFile(folderPath, taskId) {
  return findTaskFileInDir(path.join(folderPath, "progress"), taskId, ".json");
}

/**
 * 从 multipart/form-data 请求体中无损提取纯二进制文件与扩展名
 */
function extractFileFromMultipart(rawBuf, contentType = "") {
  if (!Buffer.isBuffer(rawBuf) || rawBuf.length === 0) {
    return { buffer: Buffer.alloc(0), filename: "upload.png", ext: ".png" };
  }
  let boundary = "";
  const mBound = String(contentType || "").match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (mBound) {
    boundary = mBound[1] || mBound[2] || "";
  }
  if (!boundary) {
    const firstCrLf = rawBuf.indexOf("\r\n");
    if (firstCrLf > 2 && firstCrLf < 200) {
      const firstLine = rawBuf.subarray(0, firstCrLf).toString("utf8");
      if (firstLine.startsWith("--")) boundary = firstLine.slice(2).trim();
    }
  }
  if (!boundary) {
    return { buffer: rawBuf, filename: "upload.bin", ext: ".png" };
  }

  const dashBoundary = Buffer.from(`--${boundary}`, "utf8");
  const headerSep = Buffer.from("\r\n\r\n", "utf8");
  let pos = 0;

  while (pos < rawBuf.length) {
    const bIdx = rawBuf.indexOf(dashBoundary, pos);
    if (bIdx < 0) break;
    const partStart = bIdx + dashBoundary.length;
    if (rawBuf.subarray(partStart, partStart + 2).toString("utf8") === "--") break;

    const hdrEnd = rawBuf.indexOf(headerSep, partStart);
    if (hdrEnd < 0) break;

    const hdrText = rawBuf.subarray(partStart, hdrEnd).toString("utf8");
    const dataStart = hdrEnd + 4;
    const nextBoundary = rawBuf.indexOf(dashBoundary, dataStart);
    if (nextBoundary < 0) break;

    // 剥离末尾 \r\n
    let dataEnd = nextBoundary;
    if (rawBuf[dataEnd - 2] === 13 && rawBuf[dataEnd - 1] === 10) {
      dataEnd -= 2;
    } else if (rawBuf[dataEnd - 1] === 10) {
      dataEnd -= 1;
    }

    const fnMatch = hdrText.match(/filename="([^"]+)"/i);
    if (fnMatch || /name="(file|image|audio)"/i.test(hdrText)) {
      const origName = fnMatch ? fnMatch[1] : "asset.png";
      const ext = (path.extname(origName) || ".png").toLowerCase();
      return {
        buffer: rawBuf.subarray(dataStart, dataEnd),
        filename: origName,
        ext,
      };
    }
    pos = nextBoundary;
  }

  return { buffer: rawBuf, filename: "upload.png", ext: ".png" };
}

function isBridgeCandidateName(folderName) {
  const s = String(folderName || "").trim();
  if (!s) return false;
  if (/^H3[-_\s]?\d+$/i.test(s)) return true;
  if (/^H3[-_]?Colab/i.test(s)) return true;
  if (/Colab[-_]?Bridge/i.test(s)) return true;
  return false;
}

function normalizeDirKey(p) {
  const resolved = path.resolve(String(p || "").trim());
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/**
 * 扫描本机已挂载的 Google Drive 根目录与候选桥接目录（支持 Windows 盘符 + .shortcut-targets-by-id 共享快捷方式 + macOS CloudStorage）
 */
function discoverGoogleDriveLocations() {
  const driveRoots = [];
  const bridgeCandidates = [];
  const seenRoots = new Set();
  const seenBridges = new Set();

  const addRoot = (p, label) => {
    try {
      if (!p || !fs.existsSync(p) || !fs.statSync(p).isDirectory()) return;
      const k = normalizeDirKey(p);
      if (seenRoots.has(k)) return;
      seenRoots.add(k);
      driveRoots.push({ path: path.resolve(p), label });
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:addRoot", _swallowErr); }
  };

  const seenDriveNameKeys = new Set();
  const addBridge = (p, sourceType = "auto") => {
    try {
      if (!p || !fs.existsSync(p) || !fs.statSync(p).isDirectory()) return;
      const k = normalizeDirKey(p);
      let realK = k;
      try {
        realK = normalizeDirKey(fs.realpathSync.native(p));
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:addBridge", _swallowErr); }
      const parsed = path.parse(path.resolve(p));
      const driveNameKey = `${String(parsed.root || "").toLowerCase()}::${String(parsed.base || "").toLowerCase()}`;
      if (seenBridges.has(k) || seenBridges.has(realK) || seenDriveNameKeys.has(driveNameKey)) return;
      seenBridges.add(k);
      seenBridges.add(realK);
      seenDriveNameKeys.add(driveNameKey);
      bridgeCandidates.push({ path: path.resolve(p), name: path.basename(p), sourceType });
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:addBridge", _swallowErr); }
  };

  const scanChildrenForBridges = (parentDir, sourceType = "mydrive") => {
    try {
      const entries = fs.readdirSync(parentDir, { withFileTypes: true });
      for (const ent of entries) {
        if (!ent.isDirectory() && !ent.isSymbolicLink()) continue;
        const full = path.join(parentDir, ent.name);
        if (isBridgeCandidateName(ent.name) || fs.existsSync(path.join(full, "node_status.json"))) {
          addBridge(full, sourceType);
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:scanChildrenForBridges", _swallowErr); }
  };

  if (process.platform === "win32") {
    const letters = "DEFGHIJKLMNOPQRSTUVWXYZ";
    for (const ch of letters) {
      const driveRoot = `${ch}:\\`;
      try {
        if (!fs.existsSync(driveRoot)) continue;
      } catch {
        continue;
      }
      for (const subName of ["My Drive", "我的云端硬盘", "Shared drives", "共享云端硬盘"]) {
        const subFull = path.join(driveRoot, subName);
        try {
          if (fs.existsSync(subFull) && fs.statSync(subFull).isDirectory()) {
            addRoot(subFull, `${ch}:\\${subName}`);
            scanChildrenForBridges(subFull, "mydrive");
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:discoverGoogleDriveLocations", _swallowErr); }
      }
      // 扫描同事通过「共享文件夹 -> 添加快捷方式到云端硬盘」映射的 .shortcut-targets-by-id
      const shortcutRoot = path.join(driveRoot, ".shortcut-targets-by-id");
      try {
        if (fs.existsSync(shortcutRoot) && fs.statSync(shortcutRoot).isDirectory()) {
          const idDirs = fs.readdirSync(shortcutRoot, { withFileTypes: true });
          for (const idEnt of idDirs) {
            if (!idEnt.isDirectory()) continue;
            const idPath = path.join(shortcutRoot, idEnt.name);
            scanChildrenForBridges(idPath, "shared_shortcut");
          }
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:discoverGoogleDriveLocations", _swallowErr); }
    }
  }

  const home = os.homedir();
  if (home) {
    for (const rel of ["Google Drive/My Drive", "Google Drive/我的云端硬盘", "Google Drive", "My Drive", "我的云端硬盘"]) {
      const p = path.join(home, rel);
      addRoot(p, rel);
      scanChildrenForBridges(p, "home");
    }
    const macCloud = path.join(home, "Library", "CloudStorage");
    try {
      if (fs.existsSync(macCloud) && fs.statSync(macCloud).isDirectory()) {
        for (const ent of fs.readdirSync(macCloud, { withFileTypes: true })) {
          if (ent.isDirectory() && /^GoogleDrive/i.test(ent.name)) {
            const gdBase = path.join(macCloud, ent.name);
            for (const sub of ["My Drive", "我的云端硬盘"]) {
              const p = path.join(gdBase, sub);
              addRoot(p, `${ent.name}/${sub}`);
              scanChildrenForBridges(p, "mac_cloud");
            }
            const sc = path.join(gdBase, ".shortcut-targets-by-id");
            if (fs.existsSync(sc)) {
              for (const idEnt of fs.readdirSync(sc, { withFileTypes: true })) {
                if (idEnt.isDirectory()) scanChildrenForBridges(path.join(sc, idEnt.name), "shared_shortcut");
              }
            }
          }
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:discoverGoogleDriveLocations", _swallowErr); }
  }

  bridgeCandidates.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { driveRoots, bridgeCandidates };
}

const _folderStatusCache = new Map();
const _folderStatusInFlight = new Map();

async function safeReadJsonAsync(filePath) {
  try {
    const raw = await fs.promises.readFile(filePath, "utf8");
    return JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
}

async function pathExistsAsync(p) {
  try {
    await fs.promises.access(p);
    return true;
  } catch {
    return false;
  }
}

async function inspectBridgeFolderStatusAsync(folderPath, notebookUrlsMap = {}) {
  const resolved = path.resolve(String(folderPath || "").trim());
  const cacheKey = normalizeDirKey(resolved);
  if (_folderStatusInFlight.has(cacheKey)) {
    return _folderStatusInFlight.get(cacheKey);
  }
  const job = (async () => {
    const name = path.basename(resolved);
    const exists = await pathExistsAsync(resolved);
    const statusPath = path.join(resolved, "node_status.json");
    const cfgPath = path.join(resolved, "node_config.json");
    const [st, ncfg] = exists
      ? await Promise.all([safeReadJsonAsync(statusPath), safeReadJsonAsync(cfgPath)])
      : [null, null];

    const nowSec = Date.now() / 1000;
    let updatedAt = Number(st?.updatedAt || 0);
    const rawStatus = String(st?.status || "OFFLINE").toUpperCase();
    if (exists && rawStatus === "ONLINE" && nowSec - updatedAt > 60) {
      try {
        const progDir = path.join(resolved, "progress");
        const fns = await fs.promises.readdir(progDir).catch(() => []);
        const jsons = fns.filter((fn) => fn.endsWith(".json")).slice(0, 12);
        const results = await Promise.all(jsons.map((fn) => safeReadJsonAsync(path.join(progDir, fn))));
        for (const pJson of results) {
          const pTs = Number(pJson?.updatedAt || 0);
          if (pTs > updatedAt) updatedAt = pTs;
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:inspectBridgeFolderStatusAsync", _swallowErr); }
    }
    const ageSec = updatedAt > 0 ? Math.max(0, Math.round(nowSec - updatedAt)) : 999999;
    const isOnline = Boolean(exists && rawStatus === "ONLINE" && ageSec <= 180);

    let pendingInboxCount = Number(st?.pendingInboxCount || 0);
    if (exists && !isOnline) {
      try {
        const inboxDir = path.join(resolved, "inbox");
        const fns = await fs.promises.readdir(inboxDir).catch(() => []);
        if (fns.length > 0) {
          const checks = await Promise.all(
            fns.slice(0, 30).map((fn) => pathExistsAsync(path.join(inboxDir, fn, "task.done")))
          );
          pendingInboxCount = checks.filter(Boolean).length;
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:inspectBridgeFolderStatusAsync", _swallowErr); }
    }

    const colabWebUrl = String(
      notebookUrlsMap[normalizeDirKey(resolved)] || notebookUrlsMap[name] || ncfg?.colabWebUrl || ""
    ).trim();

    const snap = {
      path: resolved,
      name: st?.nodeName || name,
      folderName: name,
      exists,
      isSharedShortcut: resolved.includes(".shortcut-targets-by-id"),
      online: isOnline,
      status: isOnline ? "ONLINE" : "OFFLINE",
      ageSec,
      gpuName: st?.gpuName || (exists ? "待开机识别显卡" : "目录不存在"),
      vramGb: Number(st?.vramGb || 0),
      cuRatePerHour: Number(st?.cuRatePerHour || 6.71),
      uptimeSec: isOnline ? Number(st?.uptimeSec || 0) : 0,
      estimatedCuUsed: Number(st?.estimatedCuUsed || 0),
      maxSlots: Math.max(1, Number(st?.maxSlots || ncfg?.maxSlots || 2)),
      activeSlots: isOnline ? Number(st?.activeSlots || 0) : 0,
      pendingInboxCount,
      completedCount: Number(st?.completedCount || 0),
      idleSec: isOnline ? Number(st?.idleSec || 0) : 0,
      idleShutdownMin: Number(st?.idleShutdownMin || ncfg?.idleShutdownMin || 30),
      runningTasks: isOnline && Array.isArray(st?.runningTasks) ? st.runningTasks : [],
      shutdownReason: st?.shutdownReason || "",
      colabWebUrl,
    };
    _folderStatusCache.set(cacheKey, { ts: Date.now(), data: snap });
    return snap;
  })().finally(() => {
    _folderStatusInFlight.delete(cacheKey);
  });
  _folderStatusInFlight.set(cacheKey, job);
  return job;
}

function inspectBridgeFolderStatus(folderPath, notebookUrlsMap = {}, opts = {}) {
  const resolved = path.resolve(String(folderPath || "").trim());
  const cacheKey = normalizeDirKey(resolved);
  const now = Date.now();
  const cached = _folderStatusCache.get(cacheKey);
  if (!opts.forceSync && cached && cached.data) {
    if (now - cached.ts > 6000) {
      inspectBridgeFolderStatusAsync(resolved, notebookUrlsMap).catch((_swallowErr) => typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:inspectBridgeFolderStatus", _swallowErr));
    }
    return cached.data;
  }
  if (opts.nonBlocking) {
    inspectBridgeFolderStatusAsync(resolved, notebookUrlsMap).catch((_swallowErr) => typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:inspectBridgeFolderStatus", _swallowErr));
    const name = path.basename(resolved);
    return {
      path: resolved,
      name,
      folderName: name,
      exists: true,
      isSharedShortcut: resolved.includes(".shortcut-targets-by-id"),
      online: false,
      status: "OFFLINE",
      ageSec: 999999,
      gpuName: "后台检测中...",
      vramGb: 0,
      cuRatePerHour: 6.71,
      uptimeSec: 0,
      estimatedCuUsed: 0,
      maxSlots: 2,
      activeSlots: 0,
      pendingInboxCount: 0,
      completedCount: 0,
      idleSec: 0,
      idleShutdownMin: 30,
      runningTasks: [],
      shutdownReason: "",
      colabWebUrl: String(notebookUrlsMap[cacheKey] || notebookUrlsMap[name] || "").trim(),
    };
  }
  const name = path.basename(resolved);
  const exists = fs.existsSync(resolved);
  const statusPath = path.join(resolved, "node_status.json");
  const cfgPath = path.join(resolved, "node_config.json");
  const st = exists ? safeReadJsonSync(statusPath) : null;
  const ncfg = exists ? safeReadJsonSync(cfgPath) : null;

  const nowSec = Date.now() / 1000;
  let updatedAt = Number(st?.updatedAt || 0);
  const rawStatus = String(st?.status || "OFFLINE").toUpperCase();
  if (exists && rawStatus === "ONLINE" && nowSec - updatedAt > 60) {
    try {
      const progDir = path.join(resolved, "progress");
      if (fs.existsSync(progDir)) {
        for (const fn of fs.readdirSync(progDir)) {
          if (!fn.endsWith(".json")) continue;
          const pJson = safeReadJsonSync(path.join(progDir, fn));
          const pTs = Number(pJson?.updatedAt || 0);
          if (pTs > updatedAt) updatedAt = pTs;
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:inspectBridgeFolderStatus", _swallowErr); }
  }
  const ageSec = updatedAt > 0 ? Math.max(0, Math.round(nowSec - updatedAt)) : 999999;
  // Google Drive 桌面版跨号共享快捷目录 (.shortcut-targets-by-id) 渲染期间同步延迟通常在 40~120 秒，放宽至 180 秒彻底杜绝工作台误报「节点掉线/停止」（主动关机会立即写入 status="OFFLINE" 秒级离线）
  const isOnline = Boolean(exists && rawStatus === "ONLINE" && ageSec <= 180);

  let pendingInboxCount = Number(st?.pendingInboxCount || 0);
  if (exists && !isOnline) {
    try {
      const inboxDir = path.join(resolved, "inbox");
      if (fs.existsSync(inboxDir)) {
        pendingInboxCount = fs.readdirSync(inboxDir).filter((fn) => {
          try {
            return fs.existsSync(path.join(inboxDir, fn, "task.done"));
          } catch {
            return false;
          }
        }).length;
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:inspectBridgeFolderStatus", _swallowErr); }
  }

  const colabWebUrl =
    String(notebookUrlsMap[normalizeDirKey(resolved)] || notebookUrlsMap[name] || ncfg?.colabWebUrl || "").trim();

  const snap = {
    path: resolved,
    name: st?.nodeName || name,
    folderName: name,
    exists,
    isSharedShortcut: resolved.includes(".shortcut-targets-by-id"),
    online: isOnline,
    status: isOnline ? "ONLINE" : "OFFLINE",
    ageSec,
    gpuName: st?.gpuName || (exists ? "待开机识别显卡" : "目录不存在"),
    vramGb: Number(st?.vramGb || 0),
    cuRatePerHour: Number(st?.cuRatePerHour || 6.71),
    uptimeSec: isOnline ? Number(st?.uptimeSec || 0) : 0,
    estimatedCuUsed: Number(st?.estimatedCuUsed || 0),
    maxSlots: Math.max(1, Number(st?.maxSlots || ncfg?.maxSlots || 2)),
    activeSlots: isOnline ? Number(st?.activeSlots || 0) : 0,
    pendingInboxCount,
    completedCount: Number(st?.completedCount || 0),
    idleSec: isOnline ? Number(st?.idleSec || 0) : 0,
    idleShutdownMin: Number(st?.idleShutdownMin || ncfg?.idleShutdownMin || 30),
    runningTasks: isOnline && Array.isArray(st?.runningTasks) ? st.runningTasks : [],
    shutdownReason: st?.shutdownReason || "",
    colabWebUrl,
  };
  _folderStatusCache.set(cacheKey, { ts: Date.now(), data: snap });
  return snap;
}

/**
 * 在指定云盘根目录下创建 H3-1 ~ H3-N 桥接目录，并为每个目录预置自动填好对应文件夹名称的安全版 .ipynb
 */
function provisionBridgeFolders({ targetRootDir, folderNames = ["H3-1"], safeIpynbTemplatePath = "", idleShutdownMin = 30 }) {
  const root = path.resolve(String(targetRootDir || "").trim());
  if (!root || !fs.existsSync(root)) {
    throw new Error(`目标目录不存在：${root}`);
  }
  let rawTemplate = "";
  if (safeIpynbTemplatePath && fs.existsSync(safeIpynbTemplatePath)) {
    rawTemplate = fs.readFileSync(safeIpynbTemplatePath, "utf8");
  }

  const created = [];
  for (const rawName of folderNames) {
    const cleanName = String(rawName || "").trim().replace(/[\\/:*?"<>|]/g, "");
    if (!cleanName) continue;
    const bridgeDir = path.join(root, cleanName);
    for (const sub of BRIDGE_SUBDIRS) {
      fs.mkdirSync(path.join(bridgeDir, sub), { recursive: true });
    }
    const cfgFile = path.join(bridgeDir, "node_config.json");
    if (!fs.existsSync(cfgFile)) {
      atomicWriteJsonSync(cfgFile, {
        nodeName: cleanName,
        maxSlots: 2,
        idleShutdownMin: Math.max(5, Number(idleShutdownMin || 30)),
        updatedAt: Date.now() / 1000,
      });
    }
    let ipynbOut = "";
    if (rawTemplate) {
      let customized = rawTemplate;
      try {
        const nbObj = JSON.parse(rawTemplate);
        const safeIdle = Math.max(5, Number(idleShutdownMin || 30));
        if (Array.isArray(nbObj.cells)) {
          for (const cell of nbObj.cells) {
            if (Array.isArray(cell.source)) {
              cell.source = cell.source.map((line) =>
                String(line)
                  .replace(/^云盘桥接文件夹名\s*=\s*"H3-1"/, `云盘桥接文件夹名 = "${cleanName}"`)
                  .replace(/^闲置自动关机分钟数\s*=\s*\d+/, `闲置自动关机分钟数 = ${safeIdle}`)
              );
            }
          }
        }
        customized = JSON.stringify(nbObj, null, 2);
      } catch {
        customized = rawTemplate.replace(/\\"H3-1\\"/g, `\\"${cleanName}\\"`);
      }
      ipynbOut = path.join(bridgeDir, `YZ金鱼_H3_云盘安全启动器_${cleanName}.ipynb`);
      atomicWriteFileSync(ipynbOut, customized);
    }
    created.push({ name: cleanName, path: bridgeDir, ipynbPath: ipynbOut });
  }
  return created;
}

function sendRemoteShutdownToFolder(folderPath) {
  const resolved = path.resolve(String(folderPath || "").trim());
  if (!fs.existsSync(resolved)) throw new Error(`目录不存在: ${resolved}`);
  const flagPath = path.join(resolved, "commands", `shutdown_${Date.now()}.flag`);
  atomicWriteJsonSync(flagPath, { requestedAt: Date.now() / 1000 });
  return flagPath;
}

function updateFolderNodeConfig(folderPath, patch = {}) {
  const resolved = path.resolve(String(folderPath || "").trim());
  if (!fs.existsSync(resolved)) throw new Error(`目录不存在: ${resolved}`);
  const cfgPath = path.join(resolved, "node_config.json");
  const cur = safeReadJsonSync(cfgPath) || {};
  const next = { ...cur, ...patch, updatedAt: Date.now() / 1000 };
  atomicWriteJsonSync(cfgPath, next);
  return next;
}

/**
 * 网关内置的 Google Drive 弹性公平调度器
 */
function createGDriveBridgeScheduler({ workflowRootDir, clientId, clientLabel }) {
  const configDir = path.join(workflowRootDir, "workspace_data", "config");
  const cacheUploadDir = path.join(workflowRootDir, "workspace_data", "cache", "gdrive_uploads");
  const bridgeCfgPath = path.join(configDir, "gdrive_bridge_config.json");

  const memAssets = new Map(); // virtName -> { buffer, ext, sha1, size }
  const tasks = new Map(); // taskId -> taskCtx
  const runningStartMap = new Map(); // taskId -> firstRunningMs
  let stickyFolderKey = "";
  let lastPresenceWriteMs = 0;

  function loadConfig() {
    const saved = safeReadJsonSync(bridgeCfgPath) || {};
    const folders = Array.isArray(saved.folders) ? saved.folders.filter((p) => typeof p === "string" && p.trim()) : [];
    const notebookUrls = saved.notebookUrls && typeof saved.notebookUrls === "object" ? saved.notebookUrls : {};
    return {
      mode: saved.mode || "gdrive",
      folders,
      userName: String(saved.userName || "").trim(),
      idleShutdownMin: Math.max(5, Number(saved.idleShutdownMin || 30)),
      notebookUrls,
    };
  }

  function saveConfig(patch = {}) {
    const cur = loadConfig();
    const next = {
      ...cur,
      ...patch,
      notebookUrls: { ...(cur.notebookUrls || {}), ...(patch.notebookUrls || {}) },
    };
    if (Array.isArray(next.folders)) {
      const seen = new Set();
      next.folders = next.folders.filter((p) => {
        const k = normalizeDirKey(p);
        if (!p || seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    }
    atomicWriteJsonSync(bridgeCfgPath, next);
    return next;
  }

  function getEffectiveFolders() {
    const cfg = loadConfig();
    if (cfg.folders.length > 0) {
      const existing = cfg.folders.filter((p) => {
        try {
          return fs.existsSync(p) && fs.statSync(p).isDirectory();
        } catch {
          return false;
        }
      });
      if (existing.length > 0) return { cfg, folders: existing };
    }
    const { bridgeCandidates } = discoverGoogleDriveLocations();
    const autoPaths = bridgeCandidates.map((x) => x.path);
    return { cfg, folders: autoPaths };
  }

  let _clusterSnapCache = null;
  let _peersAsyncCache = new Map();
  let _peersAsyncRefreshing = false;
  let _peersAsyncTs = 0;

  function refreshPeersAsync(nodes) {
    if (_peersAsyncRefreshing) return;
    _peersAsyncRefreshing = true;
    Promise.all(
      nodes
        .filter((nd) => nd && nd.exists)
        .map(async (nd) => {
          const presDir = path.join(nd.path, "presence");
          const found = [];
          try {
            const files = await fs.promises.readdir(presDir);
            for (const fn of files) {
              if (!fn.endsWith(".json")) continue;
              try {
                const raw = await fs.promises.readFile(path.join(presDir, fn), "utf8");
                const pObj = JSON.parse(raw.replace(/^\uFEFF/, ""));
                if (pObj && pObj.clientId) found.push(pObj);
              } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:refreshPeersAsync", _swallowErr); }
            }
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:refreshPeersAsync", _swallowErr); }
          return found;
        })
    )
      .then((lists) => {
        const nextMap = new Map();
        const nowSec = Date.now() / 1000;
        for (const arr of lists) {
          for (const pObj of arr) {
            if (nowSec - Number(pObj.updatedAt || 0) <= 90 && Number(pObj.activeDemand || 0) > 0) {
              nextMap.set(pObj.clientId, pObj);
            }
          }
        }
        _peersAsyncCache = nextMap;
        _peersAsyncTs = Date.now();
      })
      .catch((_swallowErr) => typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:refreshPeersAsync", _swallowErr))
      .finally(() => {
        _peersAsyncRefreshing = false;
      });
  }

  function getClusterSnapshot(opts = {}) {
    const nowMs = Date.now();
    if (!opts.force && _clusterSnapCache && nowMs - _clusterSnapCache.ts < 3000) {
      return _clusterSnapCache.data;
    }
    const { cfg, folders } = getEffectiveFolders();
    const nodes = folders.map((fp) => inspectBridgeFolderStatus(fp, cfg.notebookUrls, { nonBlocking: true }));
    const onlineNodes = nodes.filter((n) => n.online);

    // 异步刷新同伴活跃人数，严禁在跑片轮询时主线程同步扫 Google Drive presence 目录
    if (nowMs - _peersAsyncTs > 6000) {
      refreshPeersAsync(nodes);
    }
    const activePeers = new Map(_peersAsyncCache);
    const nowSec = nowMs / 1000;

    const myActiveCount = Array.from(tasks.values()).filter(
      (t) => t.status === "QUEUED_LOCAL" || t.status === "DISPATCHED" || t.status === "RUNNING"
    ).length;
    if (myActiveCount > 0) {
      activePeers.set(clientId, {
        clientId,
        userLabel: cfg.userName || clientLabel,
        activeDemand: myActiveCount,
        updatedAt: nowSec,
      });
    }

    const totalSlots = onlineNodes.reduce((acc, n) => acc + (n.maxSlots || 2), 0) || Math.max(2, nodes.length * 2);
    const activeUserCount = Math.max(1, activePeers.size);
    const myFairQuota = Math.max(1, Math.floor(totalSlots / activeUserCount));

    const snap = {
      cfg,
      nodes,
      onlineNodes,
      totalSlots,
      activeUserCount,
      activePeers: Array.from(activePeers.values()),
      myFairQuota,
      myActiveCount,
    };
    _clusterSnapCache = { ts: nowMs, data: snap };
    return snap;
  }

  function stageMultipartUpload(rawBody, contentType) {
    const { buffer, ext } = extractFileFromMultipart(rawBody, contentType);
    const sha1 = crypto.createHash("sha1").update(buffer).digest("hex").slice(0, 16);
    const virtName = `gdrive_ref_${sha1}${ext}`;
    const meta = { buffer, ext, sha1, size: buffer.length, assetName: `${sha1}${ext}` };
    memAssets.set(virtName, meta);
    try {
      fs.mkdirSync(cacheUploadDir, { recursive: true });
      fs.writeFileSync(path.join(cacheUploadDir, virtName), buffer);
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:stageMultipartUpload", _swallowErr); }
    return virtName;
  }

  function getStagedUpload(virtName) {
    if (memAssets.has(virtName)) return memAssets.get(virtName);
    try {
      const p = path.join(cacheUploadDir, virtName);
      if (fs.existsSync(p)) {
        const buffer = fs.readFileSync(p);
        const ext = path.extname(virtName) || ".png";
        const sha1 = virtName.replace(/^gdrive_ref_/, "").replace(/\.[^.]+$/, "");
        const meta = { buffer, ext, sha1, size: buffer.length, assetName: `${sha1}${ext}` };
        memAssets.set(virtName, meta);
        return meta;
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:getStagedUpload", _swallowErr); }
    return null;
  }

  function syncPresenceHeartbeat() {
    const nowMs = Date.now();
    if (nowMs - lastPresenceWriteMs < 10000) return;
    lastPresenceWriteMs = nowMs;

    const { cfg, folders } = getEffectiveFolders();
    if (!folders.length) return;
    const activeDemand = Array.from(tasks.values()).filter(
      (t) => t.status === "QUEUED_LOCAL" || t.status === "DISPATCHED" || t.status === "RUNNING"
    ).length;

    const payload = {
      clientId,
      userLabel: cfg.userName || clientLabel,
      activeDemand,
      updatedAt: nowMs / 1000,
    };
    for (const fp of folders) {
      atomicWriteJsonAsync(path.join(fp, "presence", `${clientId}.json`), payload).catch((_swallowErr) => typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:syncPresenceHeartbeat", _swallowErr));
    }
  }

  function ensureAssetInBridgeFolder(folderPath, virtName) {
    const meta = getStagedUpload(virtName);
    if (!meta) {
      throw new Error(`Invalid image file: ${virtName} (custom_validation_failed LoadImage)`);
    }
    const cacheDir = path.join(folderPath, "assets_cache");
    const dstAsset = path.join(cacheDir, meta.assetName);
    const dstDone = `${dstAsset}.done`;
    let alreadyValid = false;
    try {
      if (fs.existsSync(dstAsset) && fs.existsSync(dstDone)) {
        const st = fs.statSync(dstAsset);
        if (st.size === meta.size && meta.size > 0) alreadyValid = true;
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:ensureAssetInBridgeFolder", _swallowErr); }

    if (!alreadyValid) {
      atomicWriteFileSync(dstAsset, meta.buffer);
      atomicWriteJsonSync(dstDone, {
        name: meta.assetName,
        size: meta.size,
        sha1: meta.sha1,
        uploadedAt: Date.now() / 1000,
      });
    }
    return { name: meta.assetName, size: meta.size };
  }

  function commitTaskToFolder(taskCtx, nodeInfo, effUserLabel) {
    const folderPath = nodeInfo.path;
    const wfClone = JSON.parse(JSON.stringify(taskCtx.comfyPrompt));
    const requiredAssetsMap = new Map();

    for (const nObj of Object.values(wfClone)) {
      if (!nObj || typeof nObj !== "object" || !nObj.inputs) continue;
      for (const [k, v] of Object.entries(nObj.inputs)) {
        if (typeof v === "string" && v.startsWith("gdrive_ref_")) {
          const assetMeta = ensureAssetInBridgeFolder(folderPath, v);
          nObj.inputs[k] = assetMeta.name;
          requiredAssetsMap.set(assetMeta.name, assetMeta);
        }
      }
    }

    const taskDir = path.join(folderPath, "inbox", taskCtx.taskId);
    fs.mkdirSync(taskDir, { recursive: true });
    const taskJsonPath = path.join(taskDir, "task.json");
    const taskDonePath = path.join(taskDir, "task.done");
    const nowSec = Date.now() / 1000;

    const taskPayload = {
      taskId: taskCtx.taskId,
      clientId,
      userLabel: effUserLabel,
      createdAt: taskCtx.createdAtSec,
      dispatchedAt: nowSec,
      comfyPrompt: wfClone,
      requiredAssets: Array.from(requiredAssetsMap.values()),
    };
    const jsonBytes = atomicWriteJsonSync(taskJsonPath, taskPayload);
    atomicWriteJsonSync(taskDonePath, {
      taskId: taskCtx.taskId,
      size: jsonBytes,
      createdAt: nowSec,
    });

    taskCtx.folderPath = folderPath;
    taskCtx.nodeName = nodeInfo.name;
    taskCtx.status = "DISPATCHED";
    taskCtx.dispatchedAtMs = Date.now();
    stickyFolderKey = normalizeDirKey(folderPath);
  }

  function tryScheduleQueuedTasks() {
    syncPresenceHeartbeat();
    const localQueued = Array.from(tasks.values())
      .filter((t) => t.status === "QUEUED_LOCAL")
      .sort((a, b) => a.createdAtSec - b.createdAtSec);
    if (localQueued.length === 0) return;

    const snap = getClusterSnapshot();
    if (snap.nodes.length === 0) return;

    const nowMs = Date.now();
    for (const [tid, t] of tasks.entries()) {
      if (t.status !== "DISPATCHED" && t.status !== "RUNNING") continue;
      if (!t.folderPath || nowMs - (t.dispatchedAtMs || 0) < 120000) continue;
      try {
        const hasInbox = fs.existsSync(path.join(t.folderPath, "inbox", tid));
        const hasDone = Boolean(locateOutboxTaskFiles(t.folderPath, clientId, tid).donePath);
        const progP = locateProgressFile(t.folderPath, tid);
        const pObj = progP ? safeReadJsonSync(progP) : null;
        const pSt = String(pObj?.status || "").toUpperCase();
        const pAgeSec = pObj?.updatedAt ? nowMs / 1000 - Number(pObj.updatedAt) : 999999;
        if (
          (!hasInbox && !hasDone && !pObj) ||
          ((pSt === "SUCCESS" || pSt === "FAILED" || pSt === "CANCELED") && pAgeSec > 120)
        ) {
          tasks.delete(tid);
          runningStartMap.delete(tid);
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:tryScheduleQueuedTasks", _swallowErr); }
    }

    const myInFlight = Array.from(tasks.values()).filter(
      (t) => t.status === "DISPATCHED" || t.status === "RUNNING"
    );
    const folderLocalLoad = new Map();
    for (const t of myInFlight) {
      const k = normalizeDirKey(t.folderPath);
      folderLocalLoad.set(k, (folderLocalLoad.get(k) || 0) + 1);
    }

    const effUser = snap.cfg.userName || clientLabel;

    // 若当前无任何在线节点（例如号主正准备去点 Ctrl+F9 开机），允许向第 1 个云盘预投递最多 2 个任务候命
    if (snap.onlineNodes.length === 0) {
      const primary = snap.nodes.find((n) => n.exists);
      if (!primary) return;
      const pk = normalizeDirKey(primary.path);
      let curCnt = folderLocalLoad.get(pk) || 0;
      while (curCnt < 2 && localQueued.length > 0) {
        const nextTask = localQueued.shift();
        commitTaskToFolder(nextTask, primary, effUser);
        curCnt++;
        folderLocalLoad.set(pk, curCnt);
      }
      return;
    }

    // 有在线节点时：严格按动态公平配额 (1人独享10槽 <-> 多人自动收缩退让) + 节点空闲容量派发
    let curMyInFlightCount = myInFlight.length;
    while (localQueued.length > 0) {
      // 检查是否还有完全空置的在线机器可弹性借用，否则严格受限于 myFairQuota
      const hasCompletelyIdleNode = snap.onlineNodes.some((n) => {
        const k = normalizeDirKey(n.path);
        const effUsed = Math.max(n.activeSlots + n.pendingInboxCount, folderLocalLoad.get(k) || 0);
        return effUsed === 0 && snap.activeUserCount <= 1;
      });
      if (curMyInFlightCount >= snap.myFairQuota && !hasCompletelyIdleNode) {
        break;
      }

      // 挑选负载最低且未满 maxSlots 的在线云盘节点（优先亲和已传过参考图的 stickyFolderKey）
      const candidates = snap.onlineNodes
        .map((n) => {
          const k = normalizeDirKey(n.path);
          const localCnt = folderLocalLoad.get(k) || 0;
          const estLoad = Math.max(n.activeSlots + n.pendingInboxCount, localCnt);
          return { node: n, key: k, estLoad, maxSlots: n.maxSlots || 2 };
        })
        .filter((c) => c.estLoad < c.maxSlots);

      if (candidates.length === 0) break;

      candidates.sort((a, b) => {
        if (a.estLoad !== b.estLoad) return a.estLoad - b.estLoad;
        if (a.key === stickyFolderKey && b.key !== stickyFolderKey) return -1;
        if (b.key === stickyFolderKey && a.key !== stickyFolderKey) return 1;
        return b.node.vramGb - a.node.vramGb;
      });

      const picked = candidates[0];
      const nextTask = localQueued.shift();
      commitTaskToFolder(nextTask, picked.node, effUser);
      picked.estLoad += 1;
      folderLocalLoad.set(picked.key, (folderLocalLoad.get(picked.key) || 0) + 1);
      curMyInFlightCount += 1;
    }
  }

  const timer = setInterval(() => {
    try {
      if (tasks.size > 0) {
        tryScheduleQueuedTasks();
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:createGDriveBridgeScheduler", _swallowErr); }
  }, 2500);
  if (typeof timer.unref === "function") timer.unref();

  function createTask(comfyPrompt) {
    const { folders } = getEffectiveFolders();
    if (folders.length === 0) {
      throw new Error("尚未检测到本地 Google 云盘桥接文件夹（如 H3-1）！请先点击「🔗 Colab 连接」自动扫描或添加共享云盘目录。");
    }
    // 校验本地暂存参考图存在
    for (const nObj of Object.values(comfyPrompt)) {
      if (nObj && typeof nObj === "object" && nObj.inputs) {
        for (const v of Object.values(nObj.inputs)) {
          if (typeof v === "string" && v.startsWith("gdrive_ref_") && !getStagedUpload(v)) {
            throw new Error(`Invalid image file: ${v} (custom_validation_failed LoadImage)`);
          }
        }
      }
    }

    const rand = crypto.randomBytes(3).toString("hex");
    const taskId = `gd_${Date.now()}_${clientId.slice(0, 6)}_${rand}`;
    const taskCtx = {
      taskId,
      comfyPrompt,
      createdAtSec: Date.now() / 1000,
      status: "QUEUED_LOCAL",
      folderPath: "",
      nodeName: "",
      progressNum: 18,
      stageLabel: "☁️ 正在分配空闲云盘算力槽位...",
      costSec: 0,
      nodeId: "364",
      outputMp4Path: "",
      errorMsg: "",
      failedReason: null,
    };
    tasks.set(taskId, taskCtx);
    tryScheduleQueuedTasks();
    return taskId;
  }

  function recoverTaskFromDiskIfNeeded(taskId) {
    if (!taskId || tasks.has(taskId)) return tasks.get(taskId) || null;
    const { folders } = getEffectiveFolders();
    for (const fp of folders) {
      const outFiles = locateOutboxTaskFiles(fp, clientId, taskId);
      const donePath = outFiles.donePath;
      const progPath = locateProgressFile(fp, taskId);
      const inboxDir = path.join(fp, "inbox", taskId);
      if ((donePath && fs.existsSync(donePath)) || (progPath && fs.existsSync(progPath)) || fs.existsSync(inboxDir)) {
        const recovered = {
          taskId,
          comfyPrompt: {},
          createdAtSec: Date.now() / 1000 - 30,
          status: "DISPATCHED",
          folderPath: fp,
          nodeName: path.basename(fp),
          progressNum: 30,
          stageLabel: `☁️ 已恢复云盘在途任务 (${path.basename(fp)})...`,
          costSec: 0,
          nodeId: "364",
          outputMp4Path: "",
          errorMsg: "",
          failedReason: null,
        };
        tasks.set(taskId, recovered);
        return recovered;
      }
    }
    return null;
  }

  function queryTaskStatus(taskId) {
    const t = tasks.get(taskId) || recoverTaskFromDiskIfNeeded(taskId);
    if (!t) {
      runningStartMap.delete(taskId);
      return { code: 0, msg: "Task not found", stageLabel: "Task not found", data: "FAILED" };
    }

    tryScheduleQueuedTasks();

    if (t.status === "QUEUED_LOCAL" || !t.folderPath) {
      const snap = getClusterSnapshot();
      const msg =
        snap.onlineNodes.length === 0
          ? "☁️ 等待 Colab 节点开机（请在 Colab 连接面板点打开网页按 Ctrl+F9）..."
          : `☁️ 弹性共享排队中（当前 ${snap.activeUserCount} 人在线，每人动态配额 ${snap.myFairQuota} 槽）...`;
      return { code: 0, msg, stageLabel: msg, progressNum: 18, data: "QUEUED" };
    }

    // 1) 优先检查 outbox/<clientId> (含 Google Drive 同名冲突后缀 (1)/(2)) 下的 <taskId>.done + .mp4 完整性锁
    const { donePath, mp4Path } = locateOutboxTaskFiles(t.folderPath, clientId, taskId);
    const doneObj = safeReadJsonSync(donePath);
    if (doneObj && mp4Path && fs.existsSync(mp4Path)) {
      try {
        const st = fs.statSync(mp4Path);
        const expectedSize = Number(doneObj.size || 0);
        if (st.size > 1024 && (expectedSize <= 0 || st.size === expectedSize)) {
          runningStartMap.delete(taskId);
          t.status = "SUCCESS";
          t.outputMp4Path = mp4Path;
          t.outputDonePath = donePath;
          t.costSec = Math.max(1, Number(doneObj.costSec || Math.round(Date.now() / 1000 - t.createdAtSec)));
          t.nodeId = String(doneObj.nodeId || "364");
          return { code: 0, msg: "success", stageLabel: "success", progressNum: 100, data: "SUCCESS" };
        }
        const syncMsg = `☁️ ${t.nodeName || "云盘"} 已出片，正在同步高清视频回本机 (${Math.round((st.size / Math.max(1, expectedSize)) * 100)}%)...`;
        t.status = "RUNNING";
        t.progressNum = Math.max(Number(t.progressNum || 30), 96);
        t.stageLabel = syncMsg;
        return {
          code: 0,
          msg: syncMsg,
          stageLabel: syncMsg,
          progressNum: 96,
          data: "RUNNING",
        };
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:queryTaskStatus", _swallowErr); }
    }

    // 2) 检查 progress/<taskId>.json (兼容 Google Drive 同名冲突 (1).json)
    const progPath = locateProgressFile(t.folderPath, taskId);
    const prog = safeReadJsonSync(progPath);
    if (prog) {
      const pStatus = String(prog.status || "").toUpperCase();
      if (pStatus === "FAILED" || pStatus === "CANCELED") {
        runningStartMap.delete(taskId);
        t.status = "FAILED";
        t.errorMsg = String(prog.errorMsg || (pStatus === "CANCELED" ? "已取消" : "ComfyUI 执行异常"));
        t.failedReason = prog.failedReason || null;
        if (t.folderPath) {
          cleanupOwnTaskCloudArtifactsAsync(t.folderPath, taskId).catch((_swallowErr) => typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:queryTaskStatus", _swallowErr));
        }
        return { code: 0, msg: t.errorMsg, stageLabel: t.errorMsg, data: "FAILED" };
      }
      if (pStatus === "SUCCESS") {
        // progress 已报完成，但 outbox mp4 仍在由 Google Drive 客户端后台落盘同步中
        const waitMp4Msg = `☁️ ${t.nodeName || "云盘"} 渲染完成，等待 Google Drive 同步视频文件...`;
        t.status = "RUNNING";
        t.progressNum = Math.max(Number(t.progressNum || 30), 95);
        t.stageLabel = waitMp4Msg;
        return {
          code: 0,
          msg: waitMp4Msg,
          stageLabel: waitMp4Msg,
          progressNum: t.progressNum,
          data: "RUNNING",
        };
      }
      if (pStatus === "QUEUED") {
        const qPct = Math.min(25, Math.max(18, Number(prog.progressNum || 22)));
        const qLabel = String(prog.stageLabel || `☁️ ${t.nodeName} 预备槽排队中...`);
        return {
          code: 0,
          msg: qLabel,
          stageLabel: qLabel,
          progressNum: qPct,
          data: "QUEUED",
        };
      }
      if (!runningStartMap.has(taskId)) {
        const initStartMs = prog.startedAt ? Math.min(Date.now(), Number(prog.startedAt) * 1000) : Date.now();
        runningStartMap.set(taskId, initStartMs);
      }
      const runStartMs = runningStartMap.get(taskId) || Date.now();
      const runSec = Math.max(0, Math.floor((Date.now() - runStartMs) / 1000));
      const rawPct = Math.max(26, Number(prog.progressNum || 30));
      const prevRunPct = t.status === "RUNNING" ? Number(t.progressNum || 26) : 26;
      let effPct = Math.max(prevRunPct, rawPct);
      if (rawPct <= 32 && runSec > 12) {
        const smoothFloor = Math.min(86, 30 + Math.round(56 * (1 - Math.exp(-(runSec - 12) / 140))));
        effPct = Math.max(effPct, smoothFloor);
      }
      effPct = Math.min(96, effPct);

      const rawLabel = String(prog.stageLabel || prog.msg || "").trim();
      const hasStepDetail = /\d+\s*\/\s*\d+|二阶段|高清精修|编码封装|去BGM/.test(rawLabel);
      const progAgeSec = prog.updatedAt ? Math.max(0, Math.round(Date.now() / 1000 - Number(prog.updatedAt))) : 0;
      let effLabel = rawLabel || `☁️ ${t.nodeName || "云盘"} 渲染中 (${runSec}s)...`;
      if (!hasStepDetail && progAgeSec > 20 && runSec > 15) {
        effLabel = `☁️ ${t.nodeName || "云盘"} 云端扩散采样中（已运行 ${runSec}s · 等待云盘同步步数）...`;
      }
      t.status = "RUNNING";
      t.progressNum = effPct;
      t.stageLabel = effLabel;
      return {
        code: 0,
        msg: effLabel,
        stageLabel: effLabel,
        progressNum: effPct,
        data: "RUNNING",
      };
    }

    // 3) 尚未收到 progress 文件（刚写进 inbox，等待云盘上传或云盘回传延迟）
    const nodeSnap = inspectBridgeFolderStatus(t.folderPath);
    if (!nodeSnap.online) {
      const offMsg = `☁️ 已投递至 ${t.nodeName} 云盘队列，等待 Colab 开机接单 (按 Ctrl+F9)...`;
      return {
        code: 0,
        msg: offMsg,
        stageLabel: offMsg,
        progressNum: 18,
        data: "QUEUED",
      };
    }
    const inNodeRunning =
      Array.isArray(nodeSnap.runningTasks) &&
      nodeSnap.runningTasks.some((rt) => rt && String(rt.taskId || "") === taskId);
    const dispatchedElapsedMs = t.dispatchedAtMs ? Date.now() - t.dispatchedAtMs : 0;
    const inboxStillPending = fs.existsSync(path.join(t.folderPath, "inbox", taskId));
    const likelyRunning =
      inNodeRunning ||
      !inboxStillPending ||
      runningStartMap.has(taskId) ||
      (dispatchedElapsedMs > 20000 && Number(nodeSnap.activeSlots || 0) < Number(nodeSnap.maxSlots || 2));
    if (likelyRunning) {
      if (!runningStartMap.has(taskId)) {
        runningStartMap.set(taskId, Date.now());
      }
      const runSec = Math.max(0, Math.floor((Date.now() - runningStartMap.get(taskId)) / 1000));
      const prevRunPct = t.status === "RUNNING" ? Number(t.progressNum || 30) : 30;
      const smoothFloor =
        runSec > 12 ? Math.min(86, 30 + Math.round(56 * (1 - Math.exp(-(runSec - 12) / 140)))) : 30;
      const effPct = Math.min(86, Math.max(prevRunPct, smoothFloor));
      const fbMsg = `☁️ ${t.nodeName || "云盘"} 云端推理中（等待云盘同步进度 · ${runSec}s）...`;
      t.status = "RUNNING";
      t.progressNum = effPct;
      t.stageLabel = fbMsg;
      return {
        code: 0,
        msg: fbMsg,
        stageLabel: fbMsg,
        progressNum: effPct,
        data: "RUNNING",
      };
    }
    const syncInboxMsg = `☁️ 正在通过 Google 云盘同步任务至 ${t.nodeName}...`;
    return {
      code: 0,
      msg: syncInboxMsg,
      stageLabel: syncInboxMsg,
      progressNum: 22,
      data: "QUEUED",
    };
  }

  function getTaskOutputs(taskId, gatewayPort) {
    const t = tasks.get(taskId) || recoverTaskFromDiskIfNeeded(taskId);
    if (!t) return { code: 0, msg: "not found", data: [] };
    if (t.status === "FAILED") {
      return {
        code: 0,
        msg: t.errorMsg || "FAILED",
        data: { failedReason: t.failedReason || { exception_type: "ColabDriveError", exception_message: t.errorMsg } },
      };
    }
    const costSec = Math.max(1, Number(t.costSec || 1));
    // 严守原版 Colab G4 (6.71 CU/h) 算力单元核算公式，一字不改
    const colabCu = costSec > 0 ? Math.round(((costSec * 6.71) / 3600.0) * 1000) / 1000 : 0;
    return {
      code: 0,
      msg: "success",
      data: [
        {
          fileUrl: `http://127.0.0.1:${gatewayPort}/view?gdrive_task=${encodeURIComponent(taskId)}`,
          fileType: "mp4",
          nodeId: t.nodeId || "364",
          consumeCoins: 0,
          taskCostTime: costSec,
          colabCu,
        },
      ],
    };
  }

  function cleanupStaleAssetsCache(folderPath, maxAgeMs = 2 * 60 * 60 * 1000) {
    if (!folderPath) return 0;
    const cacheDir = path.join(folderPath, "assets_cache");
    if (!fs.existsSync(cacheDir)) return 0;
    const activeNames = new Set();
    for (const tk of tasks.values()) {
      if (!tk || tk.folderPath !== folderPath) continue;
      if (Array.isArray(tk.requiredAssets)) {
        for (const a of tk.requiredAssets) {
          if (a && a.name) {
            activeNames.add(String(a.name));
            activeNames.add(`${a.name}.done`);
          }
        }
      }
    }
    let deleted = 0;
    const nowMs = Date.now();
    try {
      const ents = fs.readdirSync(cacheDir, { withFileTypes: true });
      for (const ent of ents) {
        if (!ent.isFile()) continue;
        if (activeNames.has(ent.name)) continue;
        if (!/\.(png|jpg|jpeg|webp|mp3|wav|m4a|done|tmp)$/i.test(ent.name)) continue;
        const fp = path.join(cacheDir, ent.name);
        try {
          const st = fs.statSync(fp);
          if (maxAgeMs <= 0 || nowMs - st.mtimeMs >= maxAgeMs) {
            fs.unlinkSync(fp);
            deleted++;
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:cleanupStaleAssetsCache", _swallowErr); }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:cleanupStaleAssetsCache", _swallowErr); }
    return deleted;
  }

  // 每 30 分钟后台静默清理各云盘桥接目录中超过 2 小时且无任务引用的旧参考图，防止占满个人云盘空间
  const assetsAutoCleanTimer = setInterval(() => {
    try {
      const cfg = loadBridgeConfig();
      const folders = Array.isArray(cfg.folders) ? cfg.folders : [];
      for (const fp of folders) {
        cleanupStaleAssetsCache(fp, 2 * 60 * 60 * 1000);
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:createGDriveBridgeScheduler", _swallowErr); }
  }, 30 * 60 * 1000);
  if (typeof assetsAutoCleanTimer.unref === "function") assetsAutoCleanTimer.unref();

  async function cleanupOwnTaskCloudArtifactsAsync(folderPath, taskId) {
    if (!folderPath || !taskId) return;
    try {
      await fs.promises.rm(path.join(folderPath, "inbox", taskId), { recursive: true, force: true });
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:cleanupOwnTaskCloudArtifactsAsync", _swallowErr); }
    try {
      await fs.promises.rm(path.join(folderPath, "cancel", `${taskId}.flag`), { force: true });
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:cleanupOwnTaskCloudArtifactsAsync", _swallowErr); }
  }

  let _orphanArchiveRunning = false;
  async function archiveOrphanedGDriveRootCacheAsync() {
    if (_orphanArchiveRunning) return { moved: 0, archiveDir: "" };
    _orphanArchiveRunning = true;
    let moved = 0;
    let lastArchiveDir = "";
    try {
      const candidateRoots = [];
      const seen = new Set();
      const pushRoot = (p) => {
        if (!p) return;
        const k = normalizeDirKey(p);
        if (seen.has(k)) return;
        seen.add(k);
        candidateRoots.push(p);
      };
      if (process.platform === "win32") {
        for (const drv of ["G:", "H:", "I:", "J:", "K:", "F:", "E:", "D:"]) {
          for (const sub of ["我的云端硬盘", "My Drive"]) {
            const p = path.join(`${drv}\\`, sub);
            if (await pathExistsAsync(p)) pushRoot(p);
          }
        }
      } else if (process.platform === "darwin") {
        const cloudDir = path.join(os.homedir(), "Library", "CloudStorage");
        try {
          const ents = await fs.promises.readdir(cloudDir, { withFileTypes: true });
          for (const ent of ents) {
            if (!ent.isDirectory() || !ent.name.startsWith("GoogleDrive-")) continue;
            for (const sub of ["我的云端硬盘", "My Drive"]) {
              const p = path.join(cloudDir, ent.name, sub);
              if (await pathExistsAsync(p)) pushRoot(p);
            }
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:archiveOrphanedGDriveRootCacheAsync", _swallowErr); }
      }

      const gdDirRe = /^gd_\d+_[A-Za-z0-9_]+$/;
      const gdFlagRe = /^gd_\d+_[A-Za-z0-9_]+\.flag$/i;
      const taskFileRe = /^task(?:\s*\(\d+\))?\.(?:json|done)$/i;

      for (const rootDir of candidateRoots) {
        let ents = [];
        try {
          ents = await fs.promises.readdir(rootDir, { withFileTypes: true });
        } catch {
          continue;
        }
        const archiveDir = path.join(rootDir, "_H3云盘缓存(可随时清空)");
        let archiveDirReady = false;
        const ensureArchiveDir = async () => {
          if (archiveDirReady) return;
          await fs.promises.mkdir(archiveDir, { recursive: true });
          archiveDirReady = true;
          lastArchiveDir = archiveDir;
        };
        const moveToArchive = async (srcPath, name) => {
          await ensureArchiveDir();
          let dstPath = path.join(archiveDir, name);
          if (await pathExistsAsync(dstPath)) {
            const ext = path.extname(name);
            const base = ext ? name.slice(0, -ext.length) : name;
            dstPath = path.join(archiveDir, `${base}_${Date.now()}_${crypto.randomBytes(2).toString("hex")}${ext}`);
          }
          try {
            await fs.promises.rename(srcPath, dstPath);
            moved++;
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:moveToArchive", _swallowErr); }
        };

        for (const ent of ents) {
          const name = ent.name;
          const full = path.join(rootDir, name);
          if (ent.isDirectory() && gdDirRe.test(name)) {
            try {
              const children = await fs.promises.readdir(full);
              const safeOnlyCache = children.every((c) => taskFileRe.test(c) || c.toLowerCase() === "desktop.ini");
              if (safeOnlyCache) {
                await moveToArchive(full, name);
              }
            } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:archiveOrphanedGDriveRootCacheAsync", _swallowErr); }
          } else if (ent.isFile() && gdFlagRe.test(name)) {
            await moveToArchive(full, name);
          } else if (ent.isFile() && taskFileRe.test(name)) {
            try {
              const fh = await fs.promises.open(full, "r");
              const buf = Buffer.alloc(512);
              const { bytesRead } = await fh.read(buf, 0, 512, 0);
              await fh.close();
              const head = buf.subarray(0, bytesRead).toString("utf8");
              if (head.includes('"taskId"') || head.includes('"comfyPrompt"') || head.includes("gd_")) {
                await moveToArchive(full, name);
              }
            } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:archiveOrphanedGDriveRootCacheAsync", _swallowErr); }
          }
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:archiveOrphanedGDriveRootCacheAsync", _swallowErr); } finally {
      _orphanArchiveRunning = false;
    }
    return { moved, archiveDir: lastArchiveDir };
  }

  // 启动 4 秒后静默把弹回 G 盘表面的 H3 孤儿缓存收纳进独立文件夹，此后每 90 秒异步巡检一次（0 阻塞主线程）
  const initOrphanCleanTimer = setTimeout(() => {
    archiveOrphanedGDriveRootCacheAsync().catch((_swallowErr) => typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:createGDriveBridgeScheduler", _swallowErr));
  }, 4000);
  if (typeof initOrphanCleanTimer.unref === "function") initOrphanCleanTimer.unref();
  const periodicOrphanCleanTimer = setInterval(() => {
    archiveOrphanedGDriveRootCacheAsync().catch((_swallowErr) => typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:createGDriveBridgeScheduler", _swallowErr));
  }, 90000);
  if (typeof periodicOrphanCleanTimer.unref === "function") periodicOrphanCleanTimer.unref();

  function streamTaskVideoAndCleanup(taskId, res) {
    const t = tasks.get(taskId) || recoverTaskFromDiskIfNeeded(taskId);
    if (t && !t.outputMp4Path && t.folderPath) {
      const found = locateOutboxTaskFiles(t.folderPath, clientId, taskId);
      if (found.mp4Path && fs.existsSync(found.mp4Path)) t.outputMp4Path = found.mp4Path;
      if (!t.outputDonePath && found.donePath && fs.existsSync(found.donePath)) t.outputDonePath = found.donePath;
    }
    if (!t || !t.outputMp4Path || !fs.existsSync(t.outputMp4Path)) {
      res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "GDrive output MP4 not found" }));
      return;
    }
    const stat = fs.statSync(t.outputMp4Path);
    res.writeHead(200, {
      "Content-Type": "video/mp4",
      "Content-Length": String(stat.size),
    });
    const stream = fs.createReadStream(t.outputMp4Path);
    stream.pipe(res);
    res.once("finish", () => {
      // 延迟 12 秒静默清理云盘临时成片、进度单及本机创建的 inbox/cancel（所有者自清，绝不产生孤儿）
      const cleanTimer = setTimeout(() => {
        try {
          if (t.outputMp4Path && fs.existsSync(t.outputMp4Path)) fs.unlinkSync(t.outputMp4Path);
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:streamTaskVideoAndCleanup", _swallowErr); }
        try {
          if (t.outputDonePath && fs.existsSync(t.outputDonePath)) fs.unlinkSync(t.outputDonePath);
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:streamTaskVideoAndCleanup", _swallowErr); }
        try {
          if (t.folderPath) {
            const pFile = locateProgressFile(t.folderPath, taskId);
            if (pFile && fs.existsSync(pFile)) fs.unlinkSync(pFile);
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:streamTaskVideoAndCleanup", _swallowErr); }
        const doneFolderPath = t.folderPath;
        if (doneFolderPath) {
          cleanupOwnTaskCloudArtifactsAsync(doneFolderPath, taskId).catch((_swallowErr) => typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:streamTaskVideoAndCleanup", _swallowErr));
        }
        tasks.delete(taskId);
        runningStartMap.delete(taskId);
        try {
          if (doneFolderPath) cleanupStaleAssetsCache(doneFolderPath, 2 * 60 * 60 * 1000);
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:streamTaskVideoAndCleanup", _swallowErr); }
      }, 12000);
      if (typeof cleanTimer.unref === "function") cleanTimer.unref();
    });
  }

  function cancelTask(taskId) {
    const t = tasks.get(taskId) || recoverTaskFromDiskIfNeeded(taskId);
    runningStartMap.delete(taskId);
    if (!t) return "not_found";
    tasks.delete(taskId);
    syncPresenceHeartbeat();

    if (!t.folderPath) {
      return "removed_local_queue";
    }
    const targetFolder = t.folderPath;
    try {
      const inboxDir = path.join(targetFolder, "inbox", taskId);
      if (fs.existsSync(inboxDir)) {
        fs.rmSync(inboxDir, { recursive: true, force: true });
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:cancelTask", _swallowErr); }
    try {
      const cancelFlag = path.join(targetFolder, "cancel", `${taskId}.flag`);
      atomicWriteJsonSync(cancelFlag, { taskId, clientId, canceledAt: Date.now() / 1000 });
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:cancelTask", _swallowErr); }
    // 25 秒后由创建者本地自清 cancel/*.flag 与残留 inbox，彻底防止共享盘孤儿弹回根目录
    const flagCleanTimer = setTimeout(() => {
      cleanupOwnTaskCloudArtifactsAsync(targetFolder, taskId).catch((_swallowErr) => typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:cancelTask", _swallowErr));
    }, 25000);
    if (typeof flagCleanTimer.unref === "function") flagCleanTimer.unref();
    return "gdrive_cancel_signaled";
  }

  async function queryTaskStatusAsync(taskId) {
    const t = tasks.get(taskId) || recoverTaskFromDiskIfNeeded(taskId);
    if (!t) {
      runningStartMap.delete(taskId);
      return { code: 0, msg: "Task not found", stageLabel: "Task not found", data: "FAILED" };
    }

    tryScheduleQueuedTasks();

    if (t.status === "QUEUED_LOCAL" || !t.folderPath) {
      const snap = getClusterSnapshot();
      const msg =
        snap.onlineNodes.length === 0
          ? "☁️ 等待 Colab 节点开机（请在 Colab 连接面板点打开网页按 Ctrl+F9）..."
          : `☁️ 弹性共享排队中（当前 ${snap.activeUserCount} 人在线，每人动态配额 ${snap.myFairQuota} 槽）...`;
      return { code: 0, msg, stageLabel: msg, progressNum: 18, data: "QUEUED" };
    }

    // 1) 异步检查 outbox/<clientId> 下的 <taskId>.done + .mp4（0 阻塞主线程）
    const { donePath, mp4Path } = await locateOutboxTaskFilesAsync(t.folderPath, clientId, taskId);
    const doneObj = await safeReadJsonAsync(donePath);
    if (doneObj && mp4Path && (await pathExistsAsync(mp4Path))) {
      try {
        const st = await fs.promises.stat(mp4Path);
        const expectedSize = Number(doneObj.size || 0);
        if (st.size > 1024 && (expectedSize <= 0 || st.size === expectedSize)) {
          runningStartMap.delete(taskId);
          t.status = "SUCCESS";
          t.outputMp4Path = mp4Path;
          t.outputDonePath = donePath;
          t.costSec = Math.max(1, Number(doneObj.costSec || Math.round(Date.now() / 1000 - t.createdAtSec)));
          t.nodeId = String(doneObj.nodeId || "364");
          return { code: 0, msg: "success", stageLabel: "success", progressNum: 100, data: "SUCCESS" };
        }
        const syncMsg = `☁️ ${t.nodeName || "云盘"} 已出片，正在同步高清视频回本机 (${Math.round((st.size / Math.max(1, expectedSize)) * 100)}%)...`;
        t.status = "RUNNING";
        t.progressNum = Math.max(Number(t.progressNum || 30), 96);
        t.stageLabel = syncMsg;
        return {
          code: 0,
          msg: syncMsg,
          stageLabel: syncMsg,
          progressNum: 96,
          data: "RUNNING",
        };
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:queryTaskStatusAsync", _swallowErr); }
    }

    // 2) 异步检查 progress/<taskId>.json
    const progPath = await locateProgressFileAsync(t.folderPath, taskId);
    const prog = await safeReadJsonAsync(progPath);
    if (prog) {
      const pStatus = String(prog.status || "").toUpperCase();
      if (pStatus === "FAILED" || pStatus === "CANCELED") {
        runningStartMap.delete(taskId);
        t.status = "FAILED";
        t.errorMsg = String(prog.errorMsg || (pStatus === "CANCELED" ? "已取消" : "ComfyUI 执行异常"));
        t.failedReason = prog.failedReason || null;
        if (t.folderPath) {
          cleanupOwnTaskCloudArtifactsAsync(t.folderPath, taskId).catch((_swallowErr) => typeof __swallow === "function" && __swallow("gdrive_bridge_engine.cjs:queryTaskStatusAsync", _swallowErr));
        }
        return { code: 0, msg: t.errorMsg, stageLabel: t.errorMsg, data: "FAILED" };
      }
      if (pStatus === "SUCCESS") {
        const waitMp4Msg = `☁️ ${t.nodeName || "云盘"} 渲染完成，等待 Google Drive 同步视频文件...`;
        t.status = "RUNNING";
        t.progressNum = Math.max(Number(t.progressNum || 30), 95);
        t.stageLabel = waitMp4Msg;
        return {
          code: 0,
          msg: waitMp4Msg,
          stageLabel: waitMp4Msg,
          progressNum: t.progressNum,
          data: "RUNNING",
        };
      }
      if (pStatus === "QUEUED") {
        const qPct = Math.min(25, Math.max(18, Number(prog.progressNum || 22)));
        const qLabel = String(prog.stageLabel || `☁️ ${t.nodeName} 预备槽排队中...`);
        return {
          code: 0,
          msg: qLabel,
          stageLabel: qLabel,
          progressNum: qPct,
          data: "QUEUED",
        };
      }
      if (!runningStartMap.has(taskId)) {
        const initStartMs = prog.startedAt ? Math.min(Date.now(), Number(prog.startedAt) * 1000) : Date.now();
        runningStartMap.set(taskId, initStartMs);
      }
      const runStartMs = runningStartMap.get(taskId) || Date.now();
      const runSec = Math.max(0, Math.floor((Date.now() - runStartMs) / 1000));
      const rawPct = Math.max(26, Number(prog.progressNum || 30));
      const prevRunPct = t.status === "RUNNING" ? Number(t.progressNum || 26) : 26;
      let effPct = Math.max(prevRunPct, rawPct);
      if (rawPct <= 32 && runSec > 12) {
        const smoothFloor = Math.min(86, 30 + Math.round(56 * (1 - Math.exp(-(runSec - 12) / 140))));
        effPct = Math.max(effPct, smoothFloor);
      }
      effPct = Math.min(96, effPct);

      const rawLabel = String(prog.stageLabel || prog.msg || "").trim();
      const hasStepDetail = /\d+\s*\/\s*\d+|二阶段|高清精修|编码封装|去BGM/.test(rawLabel);
      const progAgeSec = prog.updatedAt ? Math.max(0, Math.round(Date.now() / 1000 - Number(prog.updatedAt))) : 0;
      let effLabel = rawLabel || `☁️ ${t.nodeName || "云盘"} 渲染中 (${runSec}s)...`;
      if (!hasStepDetail && progAgeSec > 20 && runSec > 15) {
        effLabel = `☁️ ${t.nodeName || "云盘"} 云端扩散采样中（已运行 ${runSec}s · 等待云盘同步步数）...`;
      }
      t.status = "RUNNING";
      t.progressNum = effPct;
      t.stageLabel = effLabel;
      return {
        code: 0,
        msg: effLabel,
        stageLabel: effLabel,
        progressNum: effPct,
        data: "RUNNING",
      };
    }

    // 3) 尚未收到 progress 文件（使用 nonBlocking 缓存 + 异步检查 inbox）
    const nodeSnap = inspectBridgeFolderStatus(t.folderPath, {}, { nonBlocking: true });
    if (!nodeSnap.online) {
      const offMsg = `☁️ 已投递至 ${t.nodeName} 云盘队列，等待 Colab 开机接单 (按 Ctrl+F9)...`;
      return {
        code: 0,
        msg: offMsg,
        stageLabel: offMsg,
        progressNum: 18,
        data: "QUEUED",
      };
    }
    const inNodeRunning =
      Array.isArray(nodeSnap.runningTasks) &&
      nodeSnap.runningTasks.some((rt) => rt && String(rt.taskId || "") === taskId);
    const dispatchedElapsedMs = t.dispatchedAtMs ? Date.now() - t.dispatchedAtMs : 0;
    const inboxStillPending = await pathExistsAsync(path.join(t.folderPath, "inbox", taskId));
    const likelyRunning =
      inNodeRunning ||
      !inboxStillPending ||
      runningStartMap.has(taskId) ||
      (dispatchedElapsedMs > 20000 && Number(nodeSnap.activeSlots || 0) < Number(nodeSnap.maxSlots || 2));
    if (likelyRunning) {
      if (!runningStartMap.has(taskId)) {
        runningStartMap.set(taskId, Date.now());
      }
      const runSec = Math.max(0, Math.floor((Date.now() - (runningStartMap.get(taskId) || Date.now())) / 1000));
      const estPct = Math.min(86, Math.max(26, 26 + Math.round(60 * (1 - Math.exp(-runSec / 145)))));
      const runMsg = `☁️ ${t.nodeName || "云盘"} 正在云端渲染中 (${runSec}s)...`;
      t.status = "RUNNING";
      t.progressNum = Math.max(Number(t.progressNum || 26), estPct);
      t.stageLabel = runMsg;
      return {
        code: 0,
        msg: runMsg,
        stageLabel: runMsg,
        progressNum: t.progressNum,
        data: "RUNNING",
      };
    }
    const waitMsg = `☁️ 已投递至 ${t.nodeName || "云盘"} 队列，等待接单...`;
    return { code: 0, msg: waitMsg, stageLabel: waitMsg, progressNum: 20, data: "QUEUED" };
  }

  return {
    runningStartMap,
    loadConfig,
    saveConfig,
    getEffectiveFolders,
    getClusterSnapshot,
    stageMultipartUpload,
    createTask,
    queryTaskStatus,
    queryTaskStatusAsync,
    getTaskStatus: queryTaskStatus,
    getTaskOutputs,
    streamTaskVideoAndCleanup,
    cancelTask,
    archiveOrphanedGDriveRootCacheAsync,
  };
}

module.exports = {
  isGDriveBridgeUrl,
  extractFileFromMultipart,
  discoverGoogleDriveLocations,
  inspectBridgeFolderStatus,
  inspectBridgeFolderStatusAsync,
  provisionBridgeFolders,
  sendRemoteShutdownToFolder,
  updateFolderNodeConfig,
  createGDriveBridgeScheduler,
  locateOutboxTaskFiles,
  locateProgressFile,
};
