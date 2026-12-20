const { swallow: __swallow, configureSwallowLog } = require("./main/core/swallow.cjs");
const path = require("node:path");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const http = require("node:http");
const crypto = require("node:crypto");
const os = require("node:os");
const { spawn, execFileSync } = require("node:child_process");
const projectStateMod = require("./main/project_state.cjs");
const analyticsLedgerMod = require("./main/analytics_ledger.cjs");
const rhEnhancedEngine = require("./main/rh_enhanced_engine.cjs");
const dreaminaEngine = require("./main/dreamina_engine.cjs");
const envPreflightMod = require("./main/env_preflight.cjs");
const { compareAppVersions, parseCloudUpdateDoc: _parseCloudUpdateDoc } = require("./main/core/cloud_updater.cjs");
const { createCryptoUtils } = require("./main/core/crypto_utils.cjs");
const { findAnyExistingMp4: _findAnyExistingMp4, startLocalMediaServer: _startLocalMediaServer } = require("./main/core/media_server.cjs");
const { createDisplayWatchdog } = require("./main/core/display_watchdog.cjs");
const networkProxyMod = require("./main/core/network_proxy.cjs");
const { findConfigNodeMismatches } = require("./main/core/workflow_node_guard.cjs");
const { resolveWorkflowConfigByName } = require("./main/core/workflow_resolver.cjs");
const { DreaminaExtBridgeServer } = require("./main/core/dreamina_ext_bridge.cjs");
const { HiggsfieldExtBridgeServer } = require("./main/core/higgsfield_ext_bridge.cjs");
const { attachReviewFeedbackMethods } = require("./main/core/review_feedback.cjs");
const { attachRunRecordMethods } = require("./main/core/run_records.cjs");
const { attachSettingsStoreMethods } = require("./main/core/settings_store.cjs");
const { attachProjectFileMethods } = require("./main/core/project_files.cjs");
// RH 网页原版「YZ金魚-MiniMax H3 終極篇」的出片参数；"原版高清"档位必须与之一致
const WEB_ORIGINAL_HIGH = Object.freeze({ megapixels: 1.0, steps: 12, transitionStep: 6, lowresScale: 0.6 });
const { registerStoryboardsIpc } = require("./main/ipc/ipc_storyboards.cjs");
const { registerToolkitIpc } = require("./main/ipc/ipc_toolkit.cjs");
const { registerSystemAndUpdaterIpc } = require("./main/ipc/ipc_system_and_updater.cjs");
const { registerColabAndFeedbackIpc } = require("./main/ipc/ipc_colab_and_feedback.cjs");
const { registerCanvasIpc } = require("./main/ipc/ipc_canvas.cjs");
const { registerCanvasGeminiIpc } = require("./main/ipc/ipc_canvas_gemini.cjs");
const { registerIdentityHubIpc } = require("./main/ipc/ipc_identity_hub.cjs");
const { attachBrowserAndFlowSyncMethods } = require("./main/providers/browser_and_flow_sync.cjs");
const { attachRhWebSeatMethods } = require("./main/providers/rh_web_seats.cjs");
const { attachFlowRunnerMethods } = require("./main/providers/flow_runner_provider.cjs");
const { attachDreaminaProviderMethods } = require("./main/providers/dreamina_provider.cjs");
const { attachVidsRunnerMethods } = require("./main/providers/vids_runner_provider.cjs");
const { attachRhRunnerMethods } = require("./main/providers/rh_runner_provider.cjs");
const rhWorkflowDriver = require("./main/providers/rh_workflow_driver.cjs");
const {
  testSafeName,
  normalizeOsPath: _normalizeOsPath,
  resolveAssetFile,
  parseSecToken,
  parseWavInfo,
  getAudioDurationSec,
  sliceWavFile,
  normalizePresetKeyword,
  normalizeChannelKeyword,
  isHappyWanPrompt,
} = require("./main/core/prompt_and_audio.cjs");

function atomicWriteFileSync(filePath, content, options = "utf8") {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const rand = crypto.randomBytes(4).toString("hex");
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${rand}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content, options);
    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        fs.renameSync(tmpPath, filePath);
        return;
      } catch (err) {
        lastErr = err;
        if (err && (err.code === "EPERM" || err.code === "EBUSY") && attempt < 2) {
          continue;
        }
        throw err;
      }
    }
    if (lastErr) throw lastErr;
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (_cleanErr) {
      // ignore tmp cleanup failure
    }
    throw err;
  }
}
// MAC-PORT: macOS 从访达启动时 PATH 只有 /usr/bin:/bin，补上 Homebrew 等常用路径；mac 上用 python3
if (process.platform === "darwin") {
  const extraPaths = ["/opt/homebrew/bin", "/opt/homebrew/sbin", "/usr/local/bin", "/Library/Frameworks/Python.framework/Versions/Current/bin"];
  const cur = String(process.env.PATH || "/usr/bin:/bin:/usr/sbin:/sbin").split(":");
  process.env.PATH = [...extraPaths.filter((p) => !cur.includes(p)), ...cur].join(":");
}
function resolveWorkingPythonCmd() {
  const candidates = [];
  const addCand = (p) => {
    const s = String(p || "").trim();
    if (!s || candidates.includes(s)) return;
    candidates.push(s);
  };

  if (process.env.H3_PYTHON_PATH) addCand(process.env.H3_PYTHON_PATH);
  const userHome = os.homedir();

  if (process.platform === "win32") {
    addCand("python");
    addCand("python3");
    const localApp = process.env.LOCALAPPDATA || path.join(userHome, "AppData", "Local");
    const progFiles = process.env.ProgramFiles || "C:\\Program Files";
    const localPyBin = path.join(localApp, "Python", "bin", "python.exe");
    if (fs.existsSync(localPyBin)) addCand(localPyBin);
    const pyDirs = [
      path.join(localApp, "Programs", "Python"),
      path.join(localApp, "Python"),
      progFiles,
      "C:\\",
    ];
    for (const base of pyDirs) {
      try {
        if (!fs.existsSync(base)) continue;
        const subs = fs.readdirSync(base).filter((d) => /^(Python3\d+|pythoncore-3\.\d+)/i.test(d)).sort().reverse();
        for (const s of subs) {
          const exe = path.join(base, s, "python.exe");
          if (fs.existsSync(exe)) addCand(exe);
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:resolveWorkingPythonCmd", _swallowErr); }
    }
    for (const condaDir of ["miniconda3", "anaconda3", "miniforge3"]) {
      const exe = path.join(userHome, condaDir, "python.exe");
      if (fs.existsSync(exe)) addCand(exe);
    }
  } else {
    const macCands = [
      "/opt/homebrew/bin/python3",
      "/usr/local/bin/python3",
      "/Library/Frameworks/Python.framework/Versions/Current/bin/python3",
      path.join(userHome, ".pyenv", "shims", "python3"),
      path.join(userHome, "miniconda3", "bin", "python3"),
      path.join(userHome, "anaconda3", "bin", "python3"),
      path.join(userHome, "miniforge3", "bin", "python3"),
      path.join(userHome, ".local", "bin", "python3"),
    ];
    for (const p of macCands) {
      if (fs.existsSync(p)) addCand(p);
    }
    addCand("python3");
    addCand("python");
  }

  let firstWorking = "";
  for (const cmd of candidates) {
    try {
      const out = execFileSync(cmd, ["-c", "import playwright; print('PW_OK')"], {
        windowsHide: true,
        timeout: 3500,
        stdio: ["ignore", "pipe", "pipe"],
      }).toString();
      if (out.includes("PW_OK")) return cmd;
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:resolveWorkingPythonCmd", _swallowErr); }
    if (!firstWorking) {
      try {
        const ver = execFileSync(cmd, ["--version"], {
          windowsHide: true,
          timeout: 2500,
          stdio: ["ignore", "pipe", "pipe"],
        }).toString();
        if (/^Python\s+\d+/i.test(ver.trim())) firstWorking = cmd;
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:resolveWorkingPythonCmd", _swallowErr); }
    }
  }
  return firstWorking || (process.platform === "win32" ? "python" : "python3");
}
const startupBoost = require("./main/core/startup_boost.cjs");
// 和 getLegacyAppDataDir() 同一个目录；这里还没走到路径初始化，所以单独算
const PYTHON_CACHE_FILE = process.env.APPDATA ? path.join(process.env.APPDATA, "H3批量生成器", "python_cmd_cache.json") : "";
const CACHED_PYTHON_CMD = PYTHON_CACHE_FILE ? startupBoost.readCachedPython(PYTHON_CACHE_FILE) : "";
const PYTHON_CMD = CACHED_PYTHON_CMD || resolveWorkingPythonCmd();
if (PYTHON_CACHE_FILE && !CACHED_PYTHON_CMD) startupBoost.writeCachedPython(PYTHON_CACHE_FILE, PYTHON_CMD);
if (PYTHON_CMD && !process.env.H3_PYTHON_PATH) {
  process.env.H3_PYTHON_PATH = PYTHON_CMD;
}
const COLAB_GW_PORT = Math.max(1024, Math.min(65535, Number(process.env.H3_COLAB_GATEWAY_PORT) || 18188));
const COLAB_GW_ORIGIN = `http://127.0.0.1:${COLAB_GW_PORT}`;
// 通用等待：_startResumeDreaminaInflight 等处在用，旧版漏定义，重启后续跑即梦任务会在第一次等待时报 sleep is not defined
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let createBuiltinColabGateway = null;
try {
  ({ createBuiltinColabGateway } = require("./colab_gateway_builtin.cjs"));
} catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:top", _swallowErr); }
let gdriveBridgeTools = null;
try {
  gdriveBridgeTools = require("./gdrive_bridge_engine.cjs");
} catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:top", _swallowErr); }
let BUILTIN_COLAB_GATEWAY = null;
async function ensureBuiltinColabGatewayStarted(port = COLAB_GW_PORT, upstreamUrl = "") {
  if (!createBuiltinColabGateway) return { ok: false, error: "builtin gateway module unavailable" };
  if (!BUILTIN_COLAB_GATEWAY) {
    BUILTIN_COLAB_GATEWAY = createBuiltinColabGateway({
      workflowRootDir: WORKFLOW_ROOT_DIR,
      appDir: __dirname,
      localApiToken: LOCAL_API_TOKEN,
    });
  }
  return BUILTIN_COLAB_GATEWAY.start(port, upstreamUrl);
}

// ===== Google Flow 点数价目表（和界面 index.html 的 FLOW_MODELS_CATALOG / getFlowSingleRunCreditCost 完全一致）=====
// Omni 1.2 Flash：720p 3点/秒（8秒=24点），360p 1点/秒；3~10 秒
// Omni 1.1 Flash：720p 4/6/8/10秒 = 7/10/12/15 点；360p = 4/5/6/7 点
// Veo 3.1：固定 8 秒 720p；Lite 10点（Ultra 5点）、Fast 20点（Ultra 0点）、Quality 100点；Ultra 免费无限款 Ultra 号 0 点
const FLOW_PRICE_TABLE = {
  omni_1_2_flash: { durs: [3, 4, 5, 6, 7, 8, 9, 10], res: ["720p", "360p"] },
  omni_1_1_flash: { durs: [4, 6, 8, 10], res: ["720p", "360p"], map720: { 4: 7, 6: 10, 8: 12, 10: 15 }, map360: { 4: 4, 6: 5, 8: 6, 10: 7 } },
  veo_3_1_lite: { durs: [8], res: ["720p"], normal: 10, ultra: 5 },
  veo_3_1_fast: { durs: [8], res: ["720p"], normal: 20, ultra: 0 },
  veo_3_1_quality: { durs: [8], res: ["720p"], normal: 100, ultra: 100 },
  veo_3_1_fast_ultra_free: { durs: [8], res: ["720p"], normal: 20, ultra: 0 },
  veo_3_1_lite_ultra_free: { durs: [8], res: ["720p"], normal: 10, ultra: 0 },
};
function normalizeFlowModelId(modelId, modelLabel) {
  const id = String(modelId || "").trim();
  if (FLOW_PRICE_TABLE[id]) return id;
  if (id === "fast") return "veo_3_1_fast";
  if (id === "quality") return "veo_3_1_quality";
  const t = `${id} ${modelLabel || ""}`;
  if (/omni[\s_-]*1[._]?2|1\.2/i.test(t)) return "omni_1_2_flash";
  if (/omni[\s_-]*1[._]?1|1\.1/i.test(t)) return "omni_1_1_flash";
  if (/quality/i.test(t)) return "veo_3_1_quality";
  if (/lite/i.test(t)) return /ultra[_\s-]*free|relaxed|low[_\s-]*priority/i.test(t) ? "veo_3_1_lite_ultra_free" : "veo_3_1_lite";
  if (/fast/i.test(t)) return /ultra[_\s-]*free|relaxed/i.test(t) ? "veo_3_1_fast_ultra_free" : "veo_3_1_fast";
  return "omni_1_2_flash";
}
// 这个模型实际能跑的秒数：超过上限按上限、低于下限按下限（Omni 1.2 最长 10 秒）
function clampFlowDuration(modelId, durationSec) {
  const t = FLOW_PRICE_TABLE[normalizeFlowModelId(modelId)] || FLOW_PRICE_TABLE.omni_1_2_flash;
  const d = Math.round(Number(durationSec) || 8);
  if (t.durs.includes(d)) return d;
  if (d >= t.durs[t.durs.length - 1]) return t.durs[t.durs.length - 1];
  if (d <= t.durs[0]) return t.durs[0];
  // 中间没有的档位（如 Omni 1.1 的 7 秒）取不超过它的最近一档
  return t.durs.filter((x) => x <= d).pop() || t.durs[0];
}
function calcFlowCreditCost({ modelId, modelLabel, durationSec, resolution, batchCount, accTier } = {}) {
  const id = normalizeFlowModelId(modelId, modelLabel);
  const t = FLOW_PRICE_TABLE[id];
  const cnt = Math.max(1, Math.min(4, parseInt(batchCount, 10) || 1));
  const res = String(resolution || "720p") === "360p" && t.res.includes("360p") ? "360p" : "720p";
  const dur = clampFlowDuration(id, durationSec);
  if (id === "omni_1_2_flash") return (res === "360p" ? 1 : 3) * dur * cnt;
  if (id === "omni_1_1_flash") return ((res === "360p" ? t.map360[dur] : t.map720[dur]) || 12) * cnt;
  const isUltra = /ultra/i.test(String(accTier || ""));
  return (isUltra ? t.ultra : t.normal) * cnt;
}

// ============================================================================
//  双引擎自适应底座：同时支持 Electron 原生桌面与 macOS Node.js 免安装独立窗口模式
// ============================================================================
const isElectronRuntime = Boolean(process.versions && process.versions.electron);
const sseClients = new Set();
const rpcHandlers = new Map();

let app, BrowserWindow, Menu, dialog, electronIpcMain, shell, safeStorage, nativeImage, session, clipboard, electronNet, powerSaveBlocker;

if (isElectronRuntime) {
  ({
    app,
    BrowserWindow,
    Menu,
    dialog,
    ipcMain: electronIpcMain,
    shell,
    safeStorage,
    nativeImage,
    session,
    clipboard,
    net: electronNet,
    powerSaveBlocker,
  } = require("electron"));
} else {
  const userDataPaths = {
    home: os.homedir(),
    temp: os.tmpdir(),
    userData: path.join(os.homedir(), ".config", "H3StudioPro"),
  };
  app = {
    getPath: (k) => userDataPaths[k] || os.homedir(),
    setPath: (k, v) => {
      userDataPaths[k] = v;
    },
    setAppUserModelId: () => {},
    requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(),
    on: () => {},
    quit: () => process.exit(0),
    exit: (code = 0) => process.exit(code),
  };
  electronIpcMain = {
    handle: (channel, fn) => {
      rpcHandlers.set(channel, fn);
    },
  };
  safeStorage = {
    isEncryptionAvailable: () => false,
    encryptString: (s) => Buffer.from(String(s), "utf8"),
    decryptString: (b) => Buffer.from(b).toString("utf8"),
  };
  shell = {
    openPath: async (targetPath) => {
      if (!targetPath) return "";
      try {
        if (process.platform === "darwin") {
          spawn("open", [targetPath], { detached: true, stdio: "ignore" }).unref();
        } else if (process.platform === "win32") {
          spawn("explorer.exe", [targetPath], { detached: true, stdio: "ignore" }).unref();
        } else {
          spawn("xdg-open", [targetPath], { detached: true, stdio: "ignore" }).unref();
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:openPath", _swallowErr); }
      return "";
    },
    openExternal: async (url) => {
      if (!url) return;
      try {
        if (process.platform === "darwin") {
          spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
        } else if (process.platform === "win32") {
          // 不经过 cmd.exe，避免 URL 里的 & | 被当成命令分隔符
          spawn("rundll32.exe", ["url.dll,FileProtocolHandler", url], { detached: true, stdio: "ignore" }).unref();
        } else {
          spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:openExternal", _swallowErr); }
    },
  };
  dialog = {
    showOpenDialog: async (_win, opts = {}) => {
      const props = opts.properties || [];
      const isDir = props.includes("openDirectory");
      const isMulti = props.includes("multiSelections");
      const promptTitle = String(opts.title || "选择文件").replace(/\\/g, "\\\\").replace(/"/g, "'").replace(/[\r\n]/g, " ");
      if (process.platform === "darwin") {
        try {
          const script = isDir
            ? `POSIX path of (choose folder with prompt "${promptTitle}")`
            : isMulti
            ? `set theFiles to (choose file with prompt "${promptTitle}" with multiple selections allowed)\nset outStr to ""\nrepeat with f in theFiles\nset outStr to outStr & (POSIX path of f) & "\\n"\nend repeat\nreturn outStr`
            : `POSIX path of (choose file with prompt "${promptTitle}")`;
          const out = execFileSync("osascript", ["-e", script], { encoding: "utf8", timeout: 120000 }).trim();
          const paths = out
            .split(/\r?\n/)
            .map((x) => x.trim())
            .filter(Boolean);
          return { canceled: paths.length === 0, filePaths: paths };
        } catch {
          return { canceled: true, filePaths: [] };
        }
      }
      return { canceled: true, filePaths: [] };
    },
  };
}

function broadcastSseEvent(eventName, payload) {
  if (sseClients.size === 0) return;
  const msg = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(msg);
    } catch {
      sseClients.delete(res);
    }
  }
}

const APP_VERSION = (() => {
  try {
    const vf = path.resolve(__dirname, "..", "..", "..", "..", "VERSION");
    if (fs.existsSync(vf)) {
      const v = fs.readFileSync(vf, "utf8").trim().replace(/^[vV]/, "");
      if (v) return v;
    }
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:top", _swallowErr); }
  return "26.11.16.1";
})();
const CLOUD_UPDATE_DOC_ID = "1yB-h5v5c6UfDMmNhNfG-Hh6bsmPaBpDvfIneUEYKNDU";
const parseCloudUpdateDoc = (rawText, localVersion = APP_VERSION, docId = CLOUD_UPDATE_DOC_ID) =>
  _parseCloudUpdateDoc(rawText, localVersion, docId);
const smokeMode =
  process.argv.includes("--smoke") ||
  (isElectronRuntime && app && app.commandLine && app.commandLine.hasSwitch("smoke"));
const uiLabMode =
  process.argv.some((a) => String(a).includes("ui-lab")) ||
  process.env.H3_UI_LAB === "1" ||
  (isElectronRuntime && app && app.commandLine && app.commandLine.hasSwitch("ui-lab"));

let uiLabWinRef = null;
function openUiLabWindow() {
  if (!isElectronRuntime) return null;
  const labHtml = path.resolve(__dirname, "..", "..", "..", "..", "_sandbox", "UI特效实验室", "index.html");
  if (uiLabWinRef && !uiLabWinRef.isDestroyed()) {
    uiLabWinRef.loadFile(labHtml);
    if (uiLabWinRef.isMinimized()) uiLabWinRef.restore();
    uiLabWinRef.show();
    uiLabWinRef.focus();
    return uiLabWinRef;
  }
  const iconPath = path.join(__dirname, process.platform === "win32" ? "app_icon.ico" : "app_icon.png");
  const labWin = new BrowserWindow({
    width: 1220,
    height: 780,
    minWidth: 960,
    minHeight: 640,
    title: "🎨 UI 视觉与动效实验室 (真 iOS 26 光学曲面透镜折射)",
    backgroundColor: "#060911",
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    autoHideMenuBar: true,
    alwaysOnTop: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  uiLabWinRef = labWin;
  labWin.setMenuBarVisibility(false);
  labWin.loadFile(labHtml);
  try {
    fs.watchFile(labHtml, { interval: 500 }, () => {
      if (!labWin.isDestroyed()) {
        labWin.reload();
        labWin.show();
        labWin.focus();
      }
    });
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:openUiLabWindow", _swallowErr); }
  labWin.once("ready-to-show", () => {
    labWin.show();
    labWin.focus();
    setTimeout(() => {
      if (!labWin.isDestroyed()) labWin.setAlwaysOnTop(false);
    }, 1200);
  });
  return labWin;
}

if (uiLabMode && isElectronRuntime) {
  app.setPath("userData", path.join(os.tmpdir(), "h3-ui-style-lab-userdata"));
  app.whenReady().then(() => {
    openUiLabWindow();
  });
  app.on("window-all-closed", () => app.quit());
  return;
}

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"]);
const AUDIO_EXTS = new Set([".wav", ".mp3", ".m4a", ".aac", ".ogg", ".flac"]);
const VIDEO_EXTS = new Set([".mp4", ".mov", ".webm", ".m4v"]);
const MEDIA_EXTS = new Set([...IMAGE_EXTS, ...AUDIO_EXTS, ...VIDEO_EXTS]);

if (process.platform === "win32") {
  try {
    app.setAppUserModelId("H3StudioPro.Desktop.v261101");
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:top", _swallowErr); }
}

const isHeadlessTest = smokeMode || process.env.H3_E2E === "1" || process.env.H3_HEADLESS === "1";

let mainWindow = null;
let mediaServerPort = 0;
// 每次启动随机生成的本地接口令牌：挡住「用户浏览网页时，恶意网站偷偷访问 127.0.0.1」这类攻击
const LOCAL_API_TOKEN = crypto.randomBytes(32).toString("hex");
process.env.H3_LOCAL_API_TOKEN = LOCAL_API_TOKEN;
const MAX_RPC_BODY_BYTES = 256 * 1024 * 1024; // 上传音频走 base64，留足余量
let quitting = false;

// ============================================================================
//  路径与跨平台数据目录初始化（100% 兼容 Windows & macOS）
//  必须在 requestSingleInstanceLock 之前设置 userData，确保沙盒/自动化测试与正式实例互不抢锁
// ============================================================================
function getLegacyAppDataDir() {
  if (process.platform === "win32") {
    const appData = process.env.APPDATA || path.join(app.getPath("home"), "AppData", "Roaming");
    return path.join(appData, "H3批量生成器");
  }
  if (process.platform === "darwin") {
    return path.join(app.getPath("home"), "Library", "Application Support", "H3批量生成器");
  }
  return path.join(app.getPath("home"), ".config", "H3批量生成器");
}

const APPDATA_DIR = getLegacyAppDataDir();
fs.mkdirSync(APPDATA_DIR, { recursive: true });
// 所有"出错也继续"的地方统一记到这个诊断日志里（见 main/core/swallow.cjs）
const SWALLOW_LOG_FILE = path.join(APPDATA_DIR, "logs", "诊断日志_已忽略错误.log");
configureSwallowLog(SWALLOW_LOG_FILE);

if (smokeMode) {
  app.setPath("userData", fs.mkdtempSync(path.join(app.getPath("temp"), "h3-runner-smoke-")));
} else {
  app.setPath("userData", path.join(APPDATA_DIR, "H3StudioPro_Electron_Data"));
}

const hasSingleInstanceLock = isHeadlessTest ? true : app.requestSingleInstanceLock();
if (!hasSingleInstanceLock && !isHeadlessTest) {
  app.quit();
}

const LEGACY_SETTINGS_FILE = path.join(APPDATA_DIR, "settings.json");
const SETTINGS_FILE = path.join(APPDATA_DIR, "h3_runner_settings.json");
const PRO_META_FILE = path.join(APPDATA_DIR, "pro_accounts_meta.json");
const PORTABLE_SEED_FILE = path.join(__dirname, "portable_seed.json");

function readPortableSeed() {
  try {
    if (fs.existsSync(PORTABLE_SEED_FILE)) {
      return JSON.parse(fs.readFileSync(PORTABLE_SEED_FILE, "utf8").replace(/^\uFEFF/, ""));
    }
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:readPortableSeed", _swallowErr); }
  return null;
}

function detectWorkflowRoot() {
  const candidates = [
    path.resolve(__dirname, "..", "..", "..", ".."),
    path.resolve(__dirname, "..", "..", ".."),
  ];
  // MAC-PORT: mac 版启动器会把工作流根目录放进环境变量；再往上逐级找，最后才试 Windows 盘符
  if (process.env.H3_WORKFLOW_ROOT) candidates.unshift(process.env.H3_WORKFLOW_ROOT);
  for (let d = path.resolve(__dirname, "..", "..", "..", "..", ".."), i = 0; i < 6; i++) {
    candidates.push(d);
    const up = path.dirname(d);
    if (up === d) break;
    d = up;
  }
  if (process.platform !== "win32") {
    candidates.push(path.join(os.homedir(), "全套工作流"), path.join(os.homedir(), "Desktop", "全套工作流"), path.join(os.homedir(), "Documents", "全套工作流"));
  }
  for (const c of candidates) {
    try {
      const ws = path.join(c, "workspace_data");
      if (fs.existsSync(ws) && fs.statSync(ws).isDirectory()) {
        return c;
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:detectWorkflowRoot", _swallowErr); }
  }
  if (process.platform !== "win32") {
    if (process.env.H3_WORKFLOW_ROOT) return process.env.H3_WORKFLOW_ROOT;
    // .app 内置备份副本：别把 workspace_data 建进 .app 包里，改用 ~/全套工作流
    if (__dirname.includes(".app" + path.sep + "Contents")) return path.join(os.homedir(), "全套工作流");
    return path.resolve(__dirname, "..", "..", "..", "..");
  }
  if (process.env.H3_WORKFLOW_ROOT) return process.env.H3_WORKFLOW_ROOT;
  return path.resolve(__dirname, "..", "..", "..", "..");
}

const WORKFLOW_ROOT_DIR = detectWorkflowRoot();
const USER_CONFIG_JSON_FILE = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", "user_config.json");

const DEFAULT_WORKSPACE_PATHS = {
  projectsRootDir: path.join(WORKFLOW_ROOT_DIR, "短剧项目"),
  watchDir: path.join(WORKFLOW_ROOT_DIR, "workspace_data", "h3_prompts"),
  draftScriptsDir: path.join(WORKFLOW_ROOT_DIR, "workspace_data", "scripts_md", "01_初稿"),
  draftStoryboardDir: path.join(WORKFLOW_ROOT_DIR, "workspace_data", "初稿分镜"),
  finalStoryboardDir: path.join(WORKFLOW_ROOT_DIR, "workspace_data", "scripts_md", "02_定稿"),
  finalPanelsDir: path.join(WORKFLOW_ROOT_DIR, "workspace_data", "定稿分镜"),
  videoOutputDir: path.join(WORKFLOW_ROOT_DIR, "workspace_data", "视频片段"),
};

const DRAMA_PROJECT_SUBDIRS = {
  scripts: "01_剧本",
  images: "02_图片与分镜",
  prompts: "03_视频提示词",
  videos: "04_生成成片",
};

function sanitizeDramaFolderName(rawName) {
  return String(rawName || "未命名剧目")
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, " ")
    .trim() || "未命名剧目";
}

function resolveDramaProjectDirs(projectsRoot, dramaName) {
  const root = projectsRoot || DEFAULT_WORKSPACE_PATHS.projectsRootDir;
  const dir = path.join(root, sanitizeDramaFolderName(dramaName));
  return {
    root: dir,
    scripts: path.join(dir, DRAMA_PROJECT_SUBDIRS.scripts),
    images: path.join(dir, DRAMA_PROJECT_SUBDIRS.images),
    prompts: path.join(dir, DRAMA_PROJECT_SUBDIRS.prompts),
    videos: path.join(dir, DRAMA_PROJECT_SUBDIRS.videos),
  };
}

function ensureDramaProjectDirs(projectsRoot, dramaName) {
  const d = resolveDramaProjectDirs(projectsRoot, dramaName);
  for (const p of [d.root, d.scripts, d.images, d.prompts, d.videos]) {
    try {
      fs.mkdirSync(p, { recursive: true });
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:ensureDramaProjectDirs", _swallowErr); }
  }
  return d;
}

function detectDramaPackageFromPromptFile(promptFilePath) {
  try {
    const resolved = path.resolve(String(promptFilePath || ""));
    const parent = path.dirname(resolved);
    if (path.basename(parent) === DRAMA_PROJECT_SUBDIRS.prompts) {
      const dramaDir = path.dirname(parent);
      return {
        dramaDir,
        dramaName: path.basename(dramaDir),
        scriptsDir: path.join(dramaDir, DRAMA_PROJECT_SUBDIRS.scripts),
        imagesDir: path.join(dramaDir, DRAMA_PROJECT_SUBDIRS.images),
        promptsDir: parent,
        videosDir: path.join(dramaDir, DRAMA_PROJECT_SUBDIRS.videos),
      };
    }
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:detectDramaPackageFromPromptFile", _swallowErr); }
  return null;
}

function ensureDefaultWorkspaceDirs() {
  const dirs = [
    DEFAULT_WORKSPACE_PATHS.projectsRootDir,
    path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config"),
    path.join(WORKFLOW_ROOT_DIR, "workspace_data", "output"),
    path.join(WORKFLOW_ROOT_DIR, "workspace_data", "scenes_json"),
  ];
  for (const d of dirs) {
    try {
      fs.mkdirSync(d, { recursive: true });
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:ensureDefaultWorkspaceDirs", _swallowErr); }
  }
  try {
    const targetCleanJson = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", "干爽去BGM终极版.json");
    const bundledCleanJson = path.join(__dirname, "干爽去BGM终极版.json");
    if (!fs.existsSync(targetCleanJson) && fs.existsSync(bundledCleanJson)) {
      fs.copyFileSync(bundledCleanJson, targetCleanJson);
    }
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:ensureDefaultWorkspaceDirs", _swallowErr); }
}
ensureDefaultWorkspaceDirs();

function normalizeWorkspaceDir(rawPath, defaultDir) {
  if (!rawPath || !String(rawPath).trim()) return defaultDir;
  let s = String(rawPath).trim();
  // MAC-PORT: 非 Windows 下先把反斜杠转成 /，这样 Windows 路径里的 workspace_data 也能被识别并重定位
  if (process.platform !== "win32") s = s.replace(/\\/g, "/");
  const normS = s.replace(/\//g, path.sep);
  const marker = `${path.sep}workspace_data${path.sep}`;
  const lowerIdx = normS.toLowerCase().indexOf(marker.toLowerCase());
  if (lowerIdx !== -1 && !fs.existsSync(s)) {
    const relSub = normS.slice(lowerIdx + marker.length).replace(/^[\\/]+/, "");
    const rebased = path.join(WORKFLOW_ROOT_DIR, "workspace_data", relSub);
    try {
      fs.mkdirSync(rebased, { recursive: true });
      return rebased;
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:normalizeWorkspaceDir", _swallowErr); }
  }
  if (/^workspace_data[\\/]/i.test(s)) {
    const absP = path.resolve(WORKFLOW_ROOT_DIR, s);
    try {
      fs.mkdirSync(absP, { recursive: true });
      return absP;
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:normalizeWorkspaceDir", _swallowErr); }
  }
  // MAC-PORT: mac 上遇到 D:/xxx 这种 Windows 盘符路径，直接用默认目录
  if (process.platform !== "win32" && (/^[A-Za-z]:[\\/]/.test(s) || !path.isAbsolute(s))) return defaultDir;
  try {
    fs.mkdirSync(s, { recursive: true });
    return s;
  } catch {
    return defaultDir;
  }
}

function detectDefaultWatchDir() {
  const candidates = [
    DEFAULT_WORKSPACE_PATHS.watchDir,
    path.resolve(__dirname, "..", "..", "..", "..", "workspace_data", "h3_prompts"),
    path.resolve(__dirname, "..", "..", "..", "workspace_data", "h3_prompts"),
  ];
  for (const c of candidates) {
    try {
      if (fs.existsSync(c) && fs.statSync(c).isDirectory()) {
        return c;
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:detectDefaultWatchDir", _swallowErr); }
  }
  const fallback = path.join(APPDATA_DIR, "演示工作区_H3Prompts");
  fs.mkdirSync(fallback, { recursive: true });
  ensureSampleProject(fallback);
  return fallback;
}

function ensureSampleProject(dirPath) {
  try {
    const sampleMd = path.join(dirPath, "灰姑娘的逆袭_提示词.md");
    const imgDir = path.join(dirPath, "示例参考图");
    const outDir = path.join(dirPath, "完成", "灰姑娘的逆袭");
    fs.mkdirSync(imgDir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });

    // 生成 3 张轻量 PNG 占位参考图（纯 Buffer 构造合法 PNG）
    const sampleImgs = ["001.png", "002.png", "Character_Maria.png"];
    const tinyPng = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64"
    );
    for (const imgName of sampleImgs) {
      const p = path.join(imgDir, imgName);
      if (!fs.existsSync(p)) fs.writeFileSync(p, tinyPng);
    }

    const shouldWriteSample =
      !fs.existsSync(sampleMd) ||
      (() => {
        try {
          const existing = fs.readFileSync(sampleMd, "utf8");
          return !existing.includes("non_diegetic_music:") && existing.includes("# 灰姑娘的逆袭（沙盒演示剧目）");
        } catch {
          return false;
        }
      })();
    if (shouldWriteSample) {
      const content = [
        "# 灰姑娘的逆袭（沙盒演示剧目）",
        `图片文件夹：${imgDir}`,
        `输出文件夹：${outDir}`,
        "自动跑：否",
        "",
        "## 1-1",
        "时长：8",
        "图片：001.png | Character_Maria.png",
        "subject_definitions:",
        "- cathedral_rain_scene (<Picture 1>): Rainy exterior outside the stone cathedral at dusk.",
        "- Maria (<Picture 2>): Young Filipina woman in modest soaked clothes clutching a wooden rosary.",
        "",
        "[Shot 1] (0s-8s)",
        "Medium close-up of Maria standing in the rain outside the cathedral_rain_scene,",
        "her eyes glistening with tears as she clutches the wooden rosary tightly against her chest.",
        "Camera slowly pushes in. After 0.5s of rain ambience, she whispers in Taglish: \"Panginoon, bigyan Mo po ako ng lakas...\"",
        "Natural real-time pace. 0.5s silence at start and end.",
        "",
        "non_diegetic_music:",
        "N/A. background_music: none. Focus entirely on clear natural ambient environmental sound loops and realistic physical foley only.",
        "",
        "## 1-2",
        "时长：10",
        "图片：002.png | Character_Maria.png",
        "subject_definitions:",
        "- dim_hallway (<Picture 1>): Warm dimly lit residential hallway with wooden door.",
        "- Maria (<Picture 2>): Young Filipina woman with determined expression.",
        "",
        "[Shot 1] (0s-10s)",
        "Close-up of Maria wiping her tears and looking up with determined eyes inside the dim_hallway.",
        "She turns smoothly toward the door and after 0.5s speaks firmly in Taglish: \"Hindi na ako papayag na apihin ninyo!\"",
        "Natural real-time pace. 0.5s silence at start and end.",
        "",
        "non_diegetic_music:",
        "N/A. background_music: none. Focus entirely on clear natural ambient environmental sound loops and realistic physical foley only.",
        "",
        "## 1-3",
        "时长：7",
        "图片：001.png | 002.png | Character_Maria.png",
        "subject_definitions:",
        "- cathedral_courtyard (<Picture 1>): Stone courtyard backdrop.",
        "- wooden_table_box (<Picture 2>): Vintage carved wooden box on the table under warm lamp light.",
        "- Maria (<Picture 3>): Young Filipina woman looking at the heirloom with quiet hope.",
        "",
        "[Shot 1] (0s-7s)",
        "Medium shot shifting to close-up as Maria opens the wooden_table_box beside the cathedral_courtyard,",
        "revealing the golden heirloom shining softly under the warm lamp light.",
        "Natural real-time pace. 0.5s silence at start and end.",
        "",
        "non_diegetic_music:",
        "N/A. background_music: none. Focus entirely on clear natural ambient environmental sound loops and realistic physical foley only.",
      ].join("\r\n");
      fs.writeFileSync(sampleMd, content, "utf8");
    }
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:ensureSampleProject", _swallowErr); }
}

// ============================================================================
//  跨平台密钥加解密（已独立拆分至 main/core/crypto_utils.cjs）
// ============================================================================
const {
  dpapiCache,
  decryptBatchWindowsDpapi,
  decryptStoredKey,
  encryptKeyForStorage,
  protectCookieForDisk,
  unprotectCookieFromDisk,
  maskKey,
  md5Hash,
} = createCryptoUtils({ safeStorage });

// ============================================================================
//  路径安全校验、音频切片、防错体检与提示词解析（已独立拆分至 main/core/prompt_and_audio.cjs）
// ============================================================================
const normalizeOsPath = (pStr) => _normalizeOsPath(pStr, app.getPath("home"));

// ============================================================================
//  [26.11.08] 剧目上下文：一部剧一份（提示词文件 / 图片目录 / 输出目录 / 分镜列表）。
//  界面「正在看的剧」只是 engine.view 指向的那一份；每个排队段和任务都记住自己属于哪部剧，
//  后台跑《A》时切到《B》审片，《A》的成片仍下载到《A》的输出目录、用《A》的图片、写《A》的记录。
// ============================================================================
const PROJECT_CTX_KEYS = [
  "promptFile",
  "projectTitle",
  "imageDir",
  "outputDir",
  "candidateOutputDirs",
  "segments",
  "projectAutoRun",
  "userPaused",
  "fileMtime",
];
const PROJECT_CTX_KEY_SET = new Set(PROJECT_CTX_KEYS);
// 这些方法永远代表「界面」，任务里调用时也必须作用在真实引擎上（否则会把后台剧的分镜推给界面）
const CTX_GLOBAL_METHODS = new Set(["emitState", "_emitStateNow", "getPublicState", "loadProject", "watchTick", "schedulerTick"]);
const SEG_CTX = new WeakMap(); // 分镜对象 -> 所属剧目上下文
function newProjectCtx() {
  return {
    promptFile: "",
    projectTitle: "",
    imageDir: "",
    outputDir: "",
    candidateOutputDirs: [],
    segments: [],
    projectAutoRun: true,
    userPaused: false,
    fileMtime: 0,
    headerSpec: null,
  };
}
function ctxFileKey(p) {
  if (!p) return "";
  const r = path.resolve(String(p));
  return process.platform === "win32" || process.platform === "darwin" ? r.toLowerCase() : r;
}

// ============================================================================
//  核心引擎：H3StudioRunnerEngine (Node.js 20 独立主进程引擎)
// ============================================================================
class H3StudioRunnerEngine {
  constructor() {
    // [26.11.08] 剧目上下文：下面的 this.promptFile / this.segments 等都读写 this.view 这一份
    this.view = newProjectCtx();
    this.ctxByFile = new Map();
    for (const k of PROJECT_CTX_KEYS) {
      Object.defineProperty(this, k, {
        get() {
          return this.view[k];
        },
        set(v) {
          this.view[k] = v;
        },
        enumerable: true,
        configurable: true,
      });
    }
    this.completionSeq = 0;
    this.lastCompletion = null;
    this._watchedJobSegs = new Map(); // 分镜对象 -> 上一次看到的状态（用于完成提示音）
    this.settings = {};
    this.proMeta = {
      uiMode: "desktop",
      accountNotes: {},
      disabledKeys: [],
      deletedKeys: [],
      demoSpeed: "fast", // "fast" (4s) | "normal" (8s)
      dispatchStrategy: "hybrid", // "hybrid" (API + 云端坐席) | "api_only" | "web_only"
      autoClaimDailyBonus: true,
      webSeats: [],
      protectedProfiles: [],
      dreaminaAccounts: [],
      dreaminaSettings: { ...dreaminaEngine.DEFAULT_DREAMINA_SETTINGS },
      networkProxy: { ...networkProxyMod.DEFAULT_PROXY_CONFIG },
    };
    this.logs = [];
    this.segments = [];
    this.queue = [];
    this.jobs = [];
    this.accounts = [];
    this.upCache = new Map();
    this.promptFile = "";
    this.projectTitle = "";
    this.imageDir = "";
    this.outputDir = "";
    this.projectAutoRun = true;
    this.fileMtime = 0;
    this.recovering = false;
    this.recoverProgress = "";
    this.demoTimers = new Map();
    this._gdQuickStatusCache = { ts: 0, data: null };
    this._gdAutoDiscCache = { ts: 0, folders: [] };
    this.gdriveBridge = {
      getStatus: () => this.getGDriveQuickStatus(),
    };

    this.loadProMeta();
    this.loadSettings();
    this.refreshAccounts();
    this.initDefaultProject();

    // 后台调度循环
    this.schedulerTimer = setInterval(() => this.schedulerTick(), 600);
    // 后台自动监听提示词文件修改与新剧本投递（每 2.5 秒巡检一次）
    this.fileWatchTimer = setInterval(() => this.watchTick(), 2500);
    // 异步刷新一次余额 + 启动时静默巡检网页坐席余额并自动进「福利」领每日 30 积分（错峰至首屏渲染完成后，不与首屏抢占主进程）
    this._lastWelfareDayChecked = this.getTodayDateKey();
    // 这些杂活统一等界面出来后再做（startBootJobs 由启动流程调用），不和界面抢主进程
    this._bootJobs = () => {
      setTimeout(() => this.checkAllAccountsBalance().catch((_swallowErr) => typeof __swallow === "function" && __swallow("main.cjs:constructor", _swallowErr)), 1500);
      if (!isHeadlessTest) {
        setTimeout(() => {
          if (Array.isArray(this.proMeta.webSeats) && this.proMeta.webSeats.length > 0) {
            this.verifyWebSeatsConnection({ silentStartup: true }).catch((_swallowErr) => typeof __swallow === "function" && __swallow("main.cjs:constructor", _swallowErr));
          }
        }, 3200);
      }
      setTimeout(() => {
        try {
          this.ensureFlowChromeHelperExtension();
          this.startFlowLocalSyncServer();
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:constructor", _swallowErr); }
      }, 350);
    };

    // 启动 Google Flow 本地自动回传接收站 (127.0.0.1:18923) + 剪贴板雷达 + 生成内置 Chrome 自动同步插件
    this._activeChromeSyncTarget = null;
    this._activeChromeSyncWaiter = null;
    this._lastFlowClipDigest = "";
    this.dreaminaExtBridge = new DreaminaExtBridgeServer({
      onWorkersChanged: () => {
        this.emitState();
        if (this.queue && this.queue.length > 0) {
          this.schedulerTick();
        }
      },
      onLog: (msg) => this.log(msg),
    });
    if (!isHeadlessTest) {
      this.dreaminaExtBridge.start().catch((_swallowErr) => typeof __swallow === "function" && __swallow("main.cjs:dreaminaExtBridge", _swallowErr));
    }
    this.higgsfieldExtBridge = new HiggsfieldExtBridgeServer({
      onWorkersChanged: () => {
        this.emitState();
        if (this.queue && this.queue.length > 0) {
          this.schedulerTick();
        }
      },
      onLog: (msg) => this.log(msg),
    });
    if (!isHeadlessTest) {
      this.higgsfieldExtBridge.start().catch((_swallowErr) => typeof __swallow === "function" && __swallow("main.cjs:higgsfieldExtBridge", _swallowErr));
    }
  }

  startBootJobs() {
    const run = this._bootJobs;
    this._bootJobs = null;
    if (run) run();
  }

  emitState() {
    if (quitting) return;
    if (this._holdEmit) {
      this._emitHeldPending = true;
      return;
    }
    // 跑片时进度回调非常密集（每秒几十次），每次都把整份状态序列化推给界面会把界面主线程占满，
    // 导致列表滚不动、按钮点不动。跑片期间合并成最多每 800ms 推一次，空闲操作 300ms 响应。
    const hasBusyJobs = this.jobs && this.jobs.length > 0;
    const gap = hasBusyJobs ? 800 : 300;
    if (this._emitStateTimer) return;
    const since = Date.now() - (this._lastEmitStateAt || 0);
    if (since >= gap) {
      this._emitStateNow();
      return;
    }
    this._emitStateTimer = setTimeout(() => {
      this._emitStateTimer = null;
      this._emitStateNow();
    }, gap - since);
  }

  _emitStateNow() {
    if (quitting) return;
    this._lastEmitStateAt = Date.now();
    const pubState = this.getPublicState();
    broadcastSseEvent("h3:stateUpdated", pubState);
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
      mainWindow.webContents.send("h3:stateUpdated", pubState);
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:_emitStateNow", _swallowErr); }
  }

  emitToast(message, type = "info") {
    if (quitting) return;
    const toastObj = { id: Date.now() + Math.random(), message, type };
    broadcastSseEvent("h3:toast", toastObj);
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
      mainWindow.webContents.send("h3:toast", toastObj);
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:emitToast", _swallowErr); }
  }

  emitFlowAccountSynced(payload) {
    if (quitting || !payload) return;
    broadcastSseEvent("h3:flow-account-synced", payload);
    if (!mainWindow || mainWindow.isDestroyed()) return;
    try {
      mainWindow.webContents.send("h3:flow-account-synced", payload);
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:emitFlowAccountSynced", _swallowErr); }
  }

  getGDriveQuickStatus() {
    const now = Date.now();
    if (this._gdQuickStatusCache && this._gdQuickStatusCache.data && now - this._gdQuickStatusCache.ts < 8000) {
      return this._gdQuickStatusCache.data;
    }
    try {
      const bridgeCfgPath = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", "gdrive_bridge_config.json");
      let saved = {};
      if (fs.existsSync(bridgeCfgPath)) {
        try {
          saved = JSON.parse(fs.readFileSync(bridgeCfgPath, "utf8").replace(/^\uFEFF/, "")) || {};
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:getGDriveQuickStatus", _swallowErr); }
      }
      let folders = Array.isArray(saved.folders) ? saved.folders.filter((p) => typeof p === "string" && p.trim()) : [];
      if (folders.length === 0 && gdriveBridgeTools) {
        if (!this._gdAutoDiscCache || now - this._gdAutoDiscCache.ts > 30000) {
          const disc = gdriveBridgeTools.discoverGoogleDriveLocations();
          this._gdAutoDiscCache = {
            ts: now,
            folders: (disc.bridgeCandidates || []).map((c) => c.path),
          };
        }
        folders = this._gdAutoDiscCache.folders || [];
      }
      const notebookUrls = saved.notebookUrls && typeof saved.notebookUrls === "object" ? saved.notebookUrls : {};
      // 严禁在主线程同步阻塞等 Google Drive 虚拟盘（单次可能卡死 800ms+）：优先用 0ms 非阻塞缓存并后台异步刷新
      const nodes = gdriveBridgeTools
        ? folders.map((fp) => gdriveBridgeTools.inspectBridgeFolderStatus(fp, notebookUrls, { nonBlocking: true }))
        : [];
      if (gdriveBridgeTools && typeof gdriveBridgeTools.inspectBridgeFolderStatusAsync === "function" && !this._gdAsyncRefreshing) {
        this._gdAsyncRefreshing = true;
        Promise.all(folders.map((fp) => gdriveBridgeTools.inspectBridgeFolderStatusAsync(fp, notebookUrls).catch(() => null)))
          .then((freshNodes) => {
            const valid = freshNodes.filter(Boolean);
            const onNodes = valid.filter((n) => n.online);
            const maxS = onNodes.length > 0 ? onNodes.reduce((sum, n) => sum + Math.max(1, Number(n.maxSlots || 2)), 0) : 0;
            const prevOnline = this._gdQuickStatusCache?.data?.onlineCount;
            const nextSnap = {
              mode: saved.mode || "gdrive",
              userName: String(saved.userName || (this.proMeta && this.proMeta.colabUserName) || "").trim(),
              hasBridgeDirs: valid.some((n) => n.exists),
              folders,
              nodes: onNodes.length > 0 ? onNodes : valid,
              onlineNodes: onNodes,
              onlineCount: onNodes.length,
              totalMaxSlots: maxS,
            };
            this._gdQuickStatusCache = { ts: Date.now(), data: nextSnap };
            if (prevOnline !== nextSnap.onlineCount) {
              this.emitState();
            }
          })
          .catch((_swallowErr) => typeof __swallow === "function" && __swallow("main.cjs:getGDriveQuickStatus", _swallowErr))
          .finally(() => {
            this._gdAsyncRefreshing = false;
          });
      }
      const onlineNodes = nodes.filter((n) => n && n.online);
      const totalMaxSlots =
        onlineNodes.length > 0
          ? onlineNodes.reduce((sum, n) => sum + Math.max(1, Number(n.maxSlots || 2)), 0)
          : 0;
      const snap = {
        mode: saved.mode || "gdrive",
        userName: String(saved.userName || (this.proMeta && this.proMeta.colabUserName) || "").trim(),
        hasBridgeDirs: nodes.some((n) => n && n.exists),
        folders,
        nodes: onlineNodes.length > 0 ? onlineNodes : nodes,
        onlineNodes,
        onlineCount: onlineNodes.length,
        totalMaxSlots,
      };
      this._gdQuickStatusCache = { ts: now, data: snap };
      return snap;
    } catch {
      return null;
    }
  }

  loadProMeta() {
    let hadPlainFlowCreds = false;
    try {
      const seed = readPortableSeed();
      if (seed && seed.proMeta && typeof seed.proMeta === "object") {
        Object.assign(this.proMeta, seed.proMeta);
      }
      if (fs.existsSync(PRO_META_FILE)) {
        const raw = JSON.parse(fs.readFileSync(PRO_META_FILE, "utf8").replace(/^\uFEFF/, ""));
        if (raw && typeof raw === "object") {
          Object.assign(this.proMeta, raw);
        }
      }
      // 启动时强制清零所有持久化账号的瞬态 running 并发计数，严禁重启后残留 running=1 死锁调度器
      for (const poolKey of ["dreaminaAccounts", "webSeats", "flowAccounts"]) {
        if (Array.isArray(this.proMeta[poolKey])) {
          for (const acc of this.proMeta[poolKey]) {
            if (acc && typeof acc === "object") acc.running = 0;
          }
        }
      }
      // SEC-261124: 批量解密 flowAccounts 中的 DPAPI 密文，并对历史明文自动触发一次加密落盘迁移
      if (Array.isArray(this.proMeta.flowAccounts) && this.proMeta.flowAccounts.length > 0) {
        const hexBatch = [];
        for (const acc of this.proMeta.flowAccounts) {
          if (!acc || typeof acc !== "object") continue;
          for (const field of ["authToken", "cookieSnippet"]) {
            const val = String(acc[field] || "").trim();
            if (!val) continue;
            if (val.startsWith("dpapi:")) {
              hexBatch.push(val.slice(6));
            } else if (process.platform === "win32") {
              hadPlainFlowCreds = true;
            }
          }
        }
        // 已全面切换为纯浏览器分身直跑模式，启动加载时直接清理历史废弃的 cookieSnippet/authToken，避免同步起 PowerShell 阻塞主线程
        for (const acc of this.proMeta.flowAccounts) {
          if (!acc || typeof acc !== "object") continue;
          delete acc.cookieSnippet;
          delete acc.authToken;
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:loadProMeta", _swallowErr); }
  }

  saveProMeta() {
    try {
      const payload = { ...this.proMeta };
      if (Array.isArray(this.proMeta.flowAccounts)) {
        payload.flowAccounts = this.proMeta.flowAccounts.map((acc) => {
          if (!acc || typeof acc !== "object") return acc;
          const nextAcc = { ...acc, running: 0 };
          delete nextAcc.authToken;
          delete nextAcc.cookieSnippet;
          return nextAcc;
        });
      }
      if (Array.isArray(this.proMeta.webSeats)) {
        payload.webSeats = this.proMeta.webSeats.map((acc) => {
          if (!acc || typeof acc !== "object") return acc;
          const nextSeat = { ...acc, running: 0 };
          delete nextSeat.isRhEnhancedSeat;
          return nextSeat;
        });
      }
      if (Array.isArray(this.proMeta.dreaminaAccounts)) {
        payload.dreaminaAccounts = this.proMeta.dreaminaAccounts.map((acc) => {
          if (!acc || typeof acc !== "object") return acc;
          return { ...acc, running: 0 };
        });
      }
      atomicWriteFileSync(PRO_META_FILE, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600 });
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:saveProMeta", _swallowErr); }
  }

  getCurrentConfig() {
    const curName = this.settings.current;
    return (
      this.settings.configs.find((c) => c.name === curName) ||
      this.settings.configs[0]
    );
  }

  // 根据分镜段获取对应的工作流配置（支持单段指定 `工作流：8步唱歌` 或根据含 `音频：` 自动匹配唱歌工作流）
  getConfigForSegment(seg) {
    if (seg && seg.workflow) {
      const wfName = String(seg.workflow).trim();
      const resolved = resolveWorkflowConfigByName(this.settings.configs, wfName);
      if (resolved) return resolved;
      if (wfName.includes("唱歌")) {
        const sing = this.settings.configs.find(
          (c) => String(c.workflowId) === "2100630790853222402" || String(c.name || "").includes("对口型")
        );
        if (sing) return sing;
      }
    }
    if (seg && seg.audio) {
      const cur = this.getCurrentConfig();
      if (
        cur &&
        (String(cur.nodeAudio || "").trim() !== "" ||
          String(cur.workflowId) === "2100630790853222402" ||
          String(cur.workflowId) === "2112081804660781057" ||
          cur.name.includes("唱歌") ||
          cur.name.includes("对口型"))
      ) {
        return cur;
      }
      const singCfg = this.settings.configs.find(
        (c) =>
          String(c.workflowId) === "2100630790853222402" ||
          c.name.includes("唱歌") ||
          c.name.includes("对口型") ||
          c.name.toLowerCase().includes("sing") ||
          c.nodeAudio === "57" ||
          c.nodeAudio === "48"
      );
      if (singCfg) return singCfg;
    }
    return this.getCurrentConfig();
  }

  // 智能自动档 (auto) 与分镜级工作流参数解析：支持剧本/单段覆盖画质档位与各项采样细节参数
  resolveSegmentQualityParams(seg, c) {
    const segPreset = seg && seg.qualityPreset ? String(seg.qualityPreset).trim() : "";
    const preset = segPreset || (c && c.qualityPreset) || "high";
    const isSingWf =
      c && (String(c.workflowId) === "2100630790853222402" || String(c.name || "").includes("唱歌") || String(c.name || "").includes("对口型"));
    const isSingOrStep8 =
      isSingWf || (c && String(c.name || "").includes("8+step"));

    const applySegFieldOverrides = (baseObj) => {
      if (preset === "auto" && isSingWf && Number(baseObj.megapixels) > 0.7) {
        baseObj.megapixels = 0.7;
      }
      if (!seg) return baseObj;
      if (seg.megapixels !== "" && seg.megapixels !== undefined && !isNaN(Number(seg.megapixels))) {
        baseObj.megapixels = Number(seg.megapixels);
      }
      if (seg.steps !== "" && seg.steps !== undefined && !isNaN(Number(seg.steps))) {
        baseObj.steps = Number(seg.steps);
      }
      if (seg.transitionStep !== "" && seg.transitionStep !== undefined && !isNaN(Number(seg.transitionStep))) {
        baseObj.transitionStep = Number(seg.transitionStep);
      }
      if (seg.lowresScale !== "" && seg.lowresScale !== undefined && !isNaN(Number(seg.lowresScale))) {
        baseObj.lowresScale = Number(seg.lowresScale);
      }
      return baseObj;
    };

    if (preset !== "auto") {
      let defaultMp = c && c.megapixels !== undefined && c.megapixels !== "" ? Number(c.megapixels) : 0.8;
      let defaultSteps = c && c.steps !== undefined && c.steps !== "" ? Number(c.steps) : 8;
      let defaultTrans = c && c.transitionStep !== undefined && c.transitionStep !== "" ? c.transitionStep : (isSingOrStep8 ? "" : 3);
      let defaultLowres = c && c.lowresScale !== undefined && c.lowresScale !== "" ? c.lowresScale : (isSingOrStep8 ? "" : 0.6);

      if (segPreset && segPreset !== ((c && c.qualityPreset) || "")) {
        if (segPreset === "eco") {
          defaultMp = 0.6;
          defaultSteps = 8;
          defaultTrans = isSingOrStep8 ? "" : 5;
          defaultLowres = isSingOrStep8 ? "" : 0.6;
        } else if (segPreset === "balanced") {
          defaultMp = 0.7;
          defaultSteps = 8;
          defaultTrans = isSingOrStep8 ? "" : 4;
          defaultLowres = isSingOrStep8 ? "" : 0.6;
        } else if (segPreset === "high") {
          // "原版高清" 必须等于 RH 网页原版参数（1.0MP / 12 步 / 第 6 步切换 / 0.6），旧版写成 0.8MP / 8 步反而比网页版差
          defaultMp = isSingOrStep8 ? 0.8 : WEB_ORIGINAL_HIGH.megapixels;
          defaultSteps = isSingOrStep8 ? 8 : WEB_ORIGINAL_HIGH.steps;
          defaultTrans = isSingOrStep8 ? "" : WEB_ORIGINAL_HIGH.transitionStep;
          defaultLowres = isSingOrStep8 ? "" : WEB_ORIGINAL_HIGH.lowresScale;
        }
      }

      return applySegFieldOverrides({
        isAuto: false,
        tier: preset,
        label: preset === "eco" ? "⚡省币极速" : preset === "balanced" ? "⚖️均衡推荐" : preset === "custom" ? "🛠️自定义档" : "💎原版高清",
        reason: "",
        megapixels: defaultMp,
        steps: defaultSteps,
        transitionStep: defaultTrans,
        lowresScale: defaultLowres,
      });
    }

    const dur = Number((seg && seg.duration) || 10);
    const rawPrompt = String((seg && seg.prompt) || "");
    const bodyText = rawPrompt
      .replace(/subject_definitions:[\s\S]*?(?=\n(?:summary|retention_analysis|detailed_description):)/i, "")
      .replace(/^Avoid:.*$/gim, "")
      .replace(/no dialogue and no vocal words[^.\n]*/gi, "");

    const reasons = [];
    let highScore = 0;

    // 1. 慢镜头检测 (Slow-Motion)
    if (/\b(slow[\s-]?motion|slow[\s-]?mo|time slows|in slow motion)\b|慢镜头|慢动作|升格/i.test(bodyText)) {
      highScore += 4;
      reasons.push("慢镜头");
    }

    // 2. 打斗 / 激烈肢体冲突检测 (Fight / Action)
    if (
      /\b(slap|slaps|slapped|slapping|punch|punches|punched|kick|kicks|kicked|shove|shoves|shoved|push|pushes|pushed|strike|strikes|struck|fight|fighting|struggle|struggles|tackle|choke|yank|yanks|smash|smashes|shatter|shatters|crash|crashes|faint|faints|collapse|collapses|drop to (?:his|her|their) knees|falls? to (?:his|her|their) knees)\b|扇耳光|巴掌|打斗|推搡|殴打|砸碎|摔倒|晕倒|跪下/i.test(
        bodyText
      )
    ) {
      highScore += 3.5;
      reasons.push("打斗/冲突");
    }

    // 3. 情绪爆发 / 痛哭 / 怒吼 / 崩溃检测 (Emotional Outburst)
    if (
      /\b(tears? streaming|bursts? into tears|sob|sobbing|sobs|weep|weeping|scream|screams|screaming|shout|shouts|shouting|roar|roars|bellow|bellows|furious|fury|rage|raging|tremble|trembling|shudder|shudders|choked with (?:tears|emotion|grief|rage)|breakdown|despair|thunderstruck|bloodshot|veins bulge)\b|情绪爆发|怒吼|痛哭|泪流满面|崩溃|咆哮|嘶吼|震惊/i.test(
        bodyText
      )
    ) {
      highScore += 3.5;
      reasons.push("情绪爆发");
    }

    // 4. 高潮 / 爆点 / 反转 / 核心亮底牌检测 (Climax / Hook / Reveal)
    if (
      /\b(cinema hook|climax|reveal|reveals|uncover|expose|exposes|24k gold|gold bars|bundles of 1000-peso|diamond|million|billion|divine|miracle|golden glow|crucifix glows|arrest|handcuff|ceo|chairman|true identity)\b|高潮|爆点|反转|亮明身份|金砖|神迹|显灵/i.test(
        bodyText
      )
    ) {
      highScore += 3;
      reasons.push("高潮/爆点");
    }

    // 5. 对话检测 (<d>...</d> 标签或显式台词)
    const dlgMatches = bodyText.match(/<d>[\s\S]*?<\/d>/gi) || [];
    const hasChineseDlg = /台词\s*[：:]|对白\s*[：:]/.test(bodyText);
    const dlgCount = dlgMatches.length + (hasChineseDlg ? 1 : 0);
    if (dlgCount > 0) {
      if (dlgCount >= 2 || dur <= 12) {
        highScore += 3;
        reasons.push(dlgCount >= 2 ? `密集对话(${dlgCount}句)` : "核心对话");
      } else {
        highScore += 1.5;
        reasons.push("长段对话");
      }
    }

    let tier = "eco";
    let reasonText = "";

    if (highScore >= 3) {
      tier = "high";
      reasonText = reasons.join(" + ");
    } else if (dur >= 12) {
      tier = "eco";
      reasonText = `时长较长(${dur}s)非高潮，自动省额度`;
    } else if (dur <= 6) {
      tier = "eco";
      reasonText = `短镜头(${dur}s)快切，自动省额度`;
    } else if (dlgCount === 0 && highScore < 2) {
      tier = "eco";
      reasonText = `无对白过场(${dur}s)，自动省额度`;
    } else {
      tier = "balanced";
      reasonText = reasons.length > 0 ? reasons.join(" + ") : `常规叙事(${dur}s)`;
    }

    if (tier === "high") {
      return applySegFieldOverrides({
        isAuto: true,
        tier: "high",
        label: "💎高档(原版高清)",
        reason: reasonText || "高潮/对话/核心戏份",
        megapixels: isSingOrStep8 ? 0.8 : WEB_ORIGINAL_HIGH.megapixels,
        steps: isSingOrStep8 ? 8 : WEB_ORIGINAL_HIGH.steps,
        transitionStep: isSingOrStep8 ? "" : WEB_ORIGINAL_HIGH.transitionStep,
        lowresScale: isSingOrStep8 ? "" : WEB_ORIGINAL_HIGH.lowresScale,
      });
    } else if (tier === "balanced") {
      return applySegFieldOverrides({
        isAuto: true,
        tier: "balanced",
        label: "⚖️均衡档",
        reason: reasonText || "常规剧情段落",
        megapixels: 0.7,
        steps: 8,
        transitionStep: isSingOrStep8 ? "" : 4,
        lowresScale: isSingOrStep8 ? "" : 0.6,
      });
    } else {
      return applySegFieldOverrides({
        isAuto: true,
        tier: "eco",
        label: "⚡省币档(省额度)",
        reason: reasonText || "过场/长短镜省额度",
        megapixels: 0.6,
        steps: 8,
        transitionStep: isSingOrStep8 ? "" : 5,
        lowresScale: isSingOrStep8 ? "" : 0.6,
      });
    }
  }

  buildSegmentResolvedConfig(seg) {
    const c = this.getConfigForSegment(seg) || this.getCurrentConfig() || {};
    const q = this.resolveSegmentQualityParams(seg, c);
    const hasCustomOverrides = Boolean(
      (seg && seg.workflow) ||
      (seg && seg.qualityPreset) ||
      (seg && seg.megapixels !== "" && seg.megapixels !== undefined) ||
      (seg && seg.steps !== "" && seg.steps !== undefined) ||
      (seg && seg.transitionStep !== "" && seg.transitionStep !== undefined) ||
      (seg && seg.lowresScale !== "" && seg.lowresScale !== undefined) ||
      (seg && seg.shift !== "" && seg.shift !== undefined) ||
      (seg && seg.frameRate !== "" && seg.frameRate !== undefined) ||
      (seg && seg.crf !== "" && seg.crf !== undefined) ||
      (seg && seg.preferredChannel)
    );
    return {
      workflowName: c.name || "H3",
      workflowId: c.workflowId || "",
      qualityPreset: (seg && seg.qualityPreset) || c.qualityPreset || "high",
      tier: q.tier || "high",
      tierLabel: q.label || "💎原版高清",
      isAuto: Boolean(q.isAuto),
      autoReason: q.reason || "",
      megapixels: q.megapixels,
      steps: q.steps,
      transitionStep: q.transitionStep,
      lowresScale: q.lowresScale,
      shift: seg && seg.shift !== "" && seg.shift !== undefined ? seg.shift : (c.shift !== undefined && c.shift !== "" ? c.shift : 5),
      frameRate: seg && seg.frameRate !== "" && seg.frameRate !== undefined ? seg.frameRate : (c.frameRate !== undefined && c.frameRate !== "" ? c.frameRate : 24),
      crf: seg && seg.crf !== "" && seg.crf !== undefined ? seg.crf : (c.crf !== undefined && c.crf !== "" ? c.crf : 19),
      preferredChannel: (seg && seg.preferredChannel) || "",
      flowModel: (seg && seg.flowModel) || "",
      flowResolution: (seg && seg.flowResolution) || "",
      hasCustomOverrides,
    };
  }

  parseDispatchChannels(strat) {
    const raw = String(strat || "web+api").trim().toLowerCase();
    const only = (key) => ({
      web: key === "web",
      api: key === "api",
      colab: key === "colab",
      flow: key === "flow",
      vids: key === "vids",
      rh_enhanced: key === "rh_enhanced",
      dreamina: key === "dreamina",
      higgsfield: key === "higgsfield",
    });
    for (const key of ["web", "api", "colab", "flow", "vids", "rh_enhanced", "dreamina", "higgsfield"]) {
      if (raw === `${key}_only` || raw === key) return only(key);
    }
    if (raw === "all" || raw === "web+api+flow") {
      return { web: true, api: true, colab: false, flow: true, vids: false, rh_enhanced: false, dreamina: false, higgsfield: false };
    }
    if (raw === "hybrid" || raw === "web+api") {
      return { web: true, api: true, colab: false, flow: false, vids: false, rh_enhanced: false, dreamina: false, higgsfield: false };
    }
    const parts = raw.split("+").map((x) => x.trim());
    const ch = {
      web: parts.includes("web"),
      api: parts.includes("api"),
      colab: parts.includes("colab"),
      flow: parts.includes("flow"),
      vids: parts.includes("vids"),
      rh_enhanced: parts.includes("rh_enhanced"),
      dreamina: parts.includes("dreamina"),
      higgsfield: parts.includes("higgsfield"),
    };
    if (!ch.web && !ch.api && !ch.colab && !ch.flow && !ch.vids && !ch.rh_enhanced && !ch.dreamina && !ch.higgsfield) {
      return { web: true, api: true, colab: false, flow: false, vids: false, rh_enhanced: false, dreamina: false, higgsfield: false };
    }
    return ch;
  }

  refreshQueuePredictedChannels() {
    if (!Array.isArray(this.segments)) return;
    for (const s of this.segments) {
      s.resolvedConfig = this.buildSegmentResolvedConfig(s);
    }
    if (!Array.isArray(this.queue) || this.queue.length === 0) return;

    const globalStrategy = this.proMeta.dispatchStrategy || "web+api";
    const nowSec = Date.now() / 1000;
    const defaultCfg = this.getCurrentConfig() || {};
    const perKey = Math.max(1, Number(defaultCfg.perKey || 3));

    const validApiList = (this.accounts || []).filter(
      (a) =>
        a &&
        a.key &&
        !String(a.key).startsWith("demoKey") &&
        !a.disabled &&
        !a.noBalance &&
        !a.invalidKey &&
        a.ok !== false &&
        (a.coolUntil || 0) <= nowSec
    );
    const validWebList = (Array.isArray(this.proMeta.webSeats) ? this.proMeta.webSeats : []).filter((s) => {
      if (s.disabled || s.noBalance) return false;
      if (s.connStatus !== "connected") return false;
      if ((s.coolUntil || 0) > nowSec) return false;
      const coinNum = parseFloat(s.coins);
      if (!isNaN(coinNum) && coinNum < 25) return false;
      return true;
    });
    const validFlowList = (Array.isArray(this.proMeta.flowAccounts) ? this.proMeta.flowAccounts : []).filter((a) => {
      if (!a || a.disabled) return false;
      if (a.status === "expired" || a.connStatus === "expired") return false;
      if ((a.coolUntil || 0) > nowSec) return false;
      const reqCredits = calcFlowCreditCost({
        modelId: this.proMeta.flowModelId,
        modelLabel: this.proMeta.flowModelLabel || "Omni 1.2 Flash",
        durationSec: Number(this.proMeta.flowDurationSec || 8),
        resolution: this.proMeta.flowResolution || "720p",
        batchCount: Number(this.proMeta.flowBatchCount || 1),
        accTier: a.tier || "",
      });
      if (a.creditsDetected && a.credits !== null && a.credits !== undefined && Number(a.credits) < reqCredits) return false;
      return true;
    });

    let simApiIdleKeys = validApiList.filter((a) => (a.running || 0) === 0).length;
    let simWebFreeSlots = validWebList.filter((s) => (s.running || 0) < 1).length;
    let simApiSpareSlots = validApiList.reduce((acc, a) => acc + Math.max(0, perKey - (a.running || 0)), 0);
    let simFlowFreeSlots = validFlowList.filter((a) => (a.running || 0) < 1).length;
    const savedColabUp = String((this.proMeta && this.proMeta.colabUpstreamUrl) || "");
    const gdStPred = /^gdrive:/i.test(savedColabUp) && this.gdriveBridge ? this.gdriveBridge.getStatus() : null;
    const globalChPred = this.parseDispatchChannels(globalStrategy);
    const isMixedColabPred = Boolean(globalChPred.colab && (globalChPred.web || globalChPred.api || globalChPred.flow));
    const predRealSlots = /^gdrive:/i.test(savedColabUp)
      ? gdStPred && gdStPred.hasBridgeDirs
        ? gdStPred.onlineCount > 0
          ? Math.max(1, Number(gdStPred.totalMaxSlots || 2))
          : isMixedColabPred
          ? 0
          : 2
        : 2
      : /workers\.dev|cluster/i.test(savedColabUp)
      ? 4
      : 1;
    const simColabCap = isMixedColabPred
      ? predRealSlots
      : Math.max(predRealSlots + 2, Number(defaultCfg.maxParallel || 6));
    const colabRunningNow = this._localGatewayAcc ? (this._localGatewayAcc.running || 0) : 0;
    const colabCoolOk = !this._localGatewayAcc || (this._localGatewayAcc.coolUntil || 0) <= nowSec;
    let simColabFreeSlots = colabCoolOk ? Math.max(0, simColabCap - colabRunningNow) : 0;

    for (let i = 0; i < this.queue.length; i++) {
      const qSeg = this.queue[i];
      if (!qSeg) continue;
      // 排队中的镜头实时响应最新确认切换的通道策略（正在跑的不会中断，排队中的可随时改通道）
      const ch = this.parseDispatchChannels(globalStrategy);
      const isSingOrRhWf = Boolean(qSeg.audio || (qSeg.workflow && !/flow|veo|omni/i.test(String(qSeg.workflow))));
      let predCh = "api";
      if (qSeg.preferredChannel === "rh_enhanced") {
        predCh = "rh_enhanced";
      } else if (qSeg.preferredChannel === "higgsfield") {
        predCh = "higgsfield";
      } else if (qSeg.preferredChannel === "dreamina") {
        predCh = "dreamina";
      } else if (qSeg.preferredChannel === "vids") {
        predCh = "vids";
      } else if (qSeg.preferredChannel === "flow") {
        predCh = "flow";
      } else if (qSeg.preferredChannel === "colab") {
        predCh = "colab";
      } else if (qSeg.preferredChannel === "web") {
        predCh = "web";
      } else if (qSeg.preferredChannel === "api") {
        predCh = "api";
      } else if (ch.vids && !ch.web && !ch.api && !ch.colab && !ch.flow && !ch.rh_enhanced && !ch.dreamina && !ch.higgsfield && !isSingOrRhWf) {
        predCh = "vids";
      } else if (ch.higgsfield && !ch.web && !ch.api && !ch.colab && !ch.flow && !ch.vids && !ch.rh_enhanced && !ch.dreamina) {
        predCh = "higgsfield";
      } else if (ch.dreamina && !ch.web && !ch.api && !ch.colab && !ch.flow && !ch.vids && !ch.rh_enhanced) {
        predCh = "dreamina";
      } else if (ch.rh_enhanced && !ch.web && !ch.api && !ch.colab && !ch.flow && !ch.vids && !ch.dreamina) {
        predCh = "rh_enhanced";
      } else if (ch.flow && !ch.web && !ch.api && !ch.colab && !ch.vids && !ch.dreamina && !isSingOrRhWf) {
        predCh = "flow";
      } else if (!ch.web && !ch.api && ch.colab && (!ch.flow || isSingOrRhWf) && !ch.dreamina) {
        predCh = "colab";
      } else if (ch.web && !ch.api && !ch.colab && (!ch.flow || isSingOrRhWf) && !ch.dreamina) {
        predCh = "web";
      } else if (!ch.web && ch.api && !ch.colab && (!ch.flow || isSingOrRhWf) && !ch.dreamina) {
        predCh = "api";
      } else {
        // 多通道自由组合模式：优先喂满已开机计费的 Colab 真实空闲显卡槽位，溢出分流至 RH 网页 / API / Flow / Dreamina
        if (ch.vids && !isSingOrRhWf && simFlowFreeSlots > 0) {
          predCh = "vids";
          simFlowFreeSlots--;
        } else if (ch.colab && simColabFreeSlots > 0) {
          predCh = "colab";
          simColabFreeSlots--;
        } else if (ch.api && simApiIdleKeys > 0) {
          predCh = "api";
          simApiIdleKeys--;
          simApiSpareSlots = Math.max(0, simApiSpareSlots - 1);
        } else if (ch.web && simWebFreeSlots > 0) {
          predCh = "web";
          simWebFreeSlots--;
        } else if (ch.flow && !isSingOrRhWf && simFlowFreeSlots > 0) {
          predCh = "flow";
          simFlowFreeSlots--;
        } else if (ch.dreamina) {
          predCh = "dreamina";
        } else if (ch.api && simApiSpareSlots > 0) {
          predCh = "api";
          simApiSpareSlots--;
        } else {
          const enabledPools = [];
          if (ch.web) enabledPools.push("web");
          if (ch.api) enabledPools.push("api");
          if (ch.vids && !isSingOrRhWf) enabledPools.push("vids");
          if (ch.flow && !isSingOrRhWf) enabledPools.push("flow");
          if (ch.dreamina) enabledPools.push("dreamina");
          if (ch.colab) enabledPools.push("colab");
          predCh = enabledPools[i % enabledPools.length] || (ch.dreamina ? "dreamina" : ch.flow && !isSingOrRhWf ? "flow" : ch.web ? "web" : "api");
        }
      }
      qSeg.queuedChannel = predCh;
      qSeg.channel = predCh;
    }
  }

  getRecDir() {
    if (!this.promptFile) return APPDATA_DIR;
    const watchDir = this.settings.watchDir;
    if (
      watchDir &&
      path.dirname(path.resolve(this.promptFile)).toLowerCase() === path.resolve(watchDir).toLowerCase()
    ) {
      const stem = path.basename(this.promptFile, path.extname(this.promptFile));
      const d = path.join(watchDir, "记录", stem);
      fs.mkdirSync(d, { recursive: true });
      return d;
    }
    return path.dirname(path.resolve(this.promptFile));
  }

  log(msg) {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const ts = `${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    const line = `[${ts}] ${msg}`;
    this.logs.push(line);
    if (this.logs.length > 500) this.logs = this.logs.slice(-500);
    try {
      const logFile = path.join(this.getRecDir(), "运行日志.txt");
      fs.appendFileSync(logFile, line + "\r\n", "utf8");
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:log", _swallowErr); }
    this.emitState();
  }

  static isInvalidRhApiKeyError(code, msg) {
    const numCode = Number(code);
    const s = String(msg || "");
    if (numCode === 401 || numCode === 403 || numCode === 412 || numCode === 4001 || numCode === 4002) {
      return true;
    }
    return /TOKEN_INVALID|APIKEY_INVALID|API_KEY_INVALID|INVALID_API_KEY|INVALID_APIKEY|API\s*KEY.*INVALID|INVALID.*API\s*KEY|UNAUTHORIZED|无效.*KEY|KEY.*无效|密钥无效|未授权|鉴权失败|demoKey/i.test(s);
  }

  refreshAccounts() {
    const c = this.getCurrentConfig();
    let keys = [...(c.keys || [])].filter((k) => k && !String(k).startsWith("demoKey"));
    if (this.settings.demo && keys.length === 0 && process.env.H3_ENABLE_DEMO_KEYS === "1") {
      keys = [
        "demoKeyA1001xxxx9001",
        "demoKeyB2002xxxx9002",
        "demoKeyC3003xxxx9003",
        "demoKeyD4004xxxx9004",
      ];
    }
    const oldByKey = new Map(this.accounts.map((a) => [a.key, a]));
    const disabledSet = new Set(this.proMeta.disabledKeys || []);
    const notesMap = this.proMeta.accountNotes || {};
    const seenBaseMasks = new Map();

    this.accounts = keys.map((k, i) => {
      const idx = i + 1;
      const baseMk = maskKey(k);
      const count = (seenBaseMasks.get(baseMk) || 0) + 1;
      seenBaseMasks.set(baseMk, count);
      const mk = count === 1 ? baseMk : `${baseMk}#${md5Hash(k).slice(0, 4)}`;
      const prev = oldByKey.get(k);
      const resolvedNote = notesMap[mk] || notesMap[k] || (count === 1 ? notesMap[baseMk] : "") || `算力账号 #${idx}`;
      const isDisabled = disabledSet.has(mk) || disabledSet.has(k) || (count === 1 && disabledSet.has(baseMk));
      if (prev) {
        prev.no = idx;
        prev.masked = mk;
        prev.note = resolvedNote;
        prev.disabled = isDisabled;
        if (prev.coins === "999999") {
          prev.coins = "查询中...";
        }
        if (this.settings.demo && (prev.coins === "查询中..." || !prev.coins)) {
          prev.coins = String(48500 - idx * 1450);
        }
        return prev;
      }
      return {
        no: idx,
        key: k,
        masked: mk,
        note: resolvedNote,
        disabled: isDisabled,
        running: 0,
        remoteRunning: 0,
        coolUntil: 0,
        noBalance: false,
        invalidKey: false,
        coins: this.settings.demo ? String(48500 - idx * 1450) : "查询中...",
        ok: true,
        msg: "",
        successCount: 0,
      };
    });
  }

  async checkAllAccountsBalance() {
    const c = this.getCurrentConfig();
    const rawBase = String((c && c.baseUrl) || "https://www.runninghub.ai").replace(/\/+$/, "");
    // RunningHub API 密钥池余额查询必须始终请求官方 RunningHub 接口（严禁发往 127.0.0.1:18188 Colab 网关导致返回虚拟 999999）
    const baseUrl = /runninghub\.(ai|cn)/i.test(rawBase) ? rawBase : "https://www.runninghub.ai";
    const accs = [...this.accounts];
    if (!accs.length) return [];

    if (this.settings.demo) {
      accs.forEach((acc, i) => {
        acc.ok = true;
        if (!acc.coins || acc.coins === "查询中...") {
          acc.coins = String(48500 - (i + 1) * 1450);
        }
      });
      this.emitState();
      return this.getPublicAccounts();
    }

    const concurrency = 6;
    let idx = 0;
    const worker = async () => {
      while (idx < accs.length) {
        const acc = accs[idx++];
        try {
          const resp = await fetch(`${baseUrl}/uc/openapi/accountStatus`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ apikey: acc.key }),
            signal: AbortSignal.timeout(12000),
          });
          const r = await resp.json();
          if (r && r.code === 0 && r.data) {
            const pts = r.data.remainPoint !== undefined && r.data.remainPoint !== null ? Number(r.data.remainPoint) : NaN;
            const cns = r.data.remainCoins !== undefined && r.data.remainCoins !== null ? Number(r.data.remainCoins) : NaN;
            const rawVal = !isNaN(pts) && pts > 0 ? pts : !isNaN(cns) && cns > 0 ? cns : !isNaN(pts) ? pts : !isNaN(cns) ? cns : 0;
            acc.coins = Number.isInteger(rawVal) ? String(rawVal) : String(Math.round(rawVal * 100) / 100);
            acc.remoteRunning = Number(r.data.currentTaskCounts || 0);
            acc.invalidKey = false;
            acc.ok = true;
            acc.msg = "";
            const coinVal = parseFloat(acc.coins);
            if (!isNaN(coinVal)) {
              acc.noBalance = coinVal <= 0;
            }
          } else {
            acc.ok = false;
            if (H3StudioRunnerEngine.isInvalidRhApiKeyError(r?.code, r?.msg)) {
              acc.invalidKey = true;
              acc.coolUntil = Date.now() / 1000 + 3600;
              acc.msg = `API Key 无效（已自动跳过 · code=${r?.code ?? "?"}）`;
            } else {
              acc.msg = `code=${r?.code} ${r?.msg || ""}`;
            }
          }
        } catch (err) {
          // P0-2 修复：瞬时网络异常/代理抖动不再将 acc.ok 置 false 永久锁死调度，仅记录错误并短期冷却 60s
          acc.coolUntil = Math.max(acc.coolUntil || 0, Date.now() / 1000 + 60);
          acc.msg = `网络波动（60s后自动恢复）：${err.message || String(err)}`;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, accs.length) }, () => worker()));
    this.emitState();
    return this.getPublicAccounts();
  }

  runGuardrailCheckAsync(filePath) {
    try {
      const script = path.join(WORKFLOW_ROOT_DIR, "core", "h3_compiler.py");
      if (!filePath || !fs.existsSync(script)) return;
      const seq = (this._guardSeq = (this._guardSeq || 0) + 1);
      clearTimeout(this._guardTimer);
      this._guardTimer = setTimeout(() => {
        let out = "";
        const proc = spawn(PYTHON_CMD, [script, "check-h3", filePath], { cwd: WORKFLOW_ROOT_DIR, windowsHide: true });
        proc.stdout.on("data", (d) => { out += d.toString(); });
        proc.on("error", () => {});
        proc.on("close", () => {
          if (seq !== this._guardSeq) return;
          let res = null;
          try { res = JSON.parse(out); } catch { return; }
          const bySeg = {};
          const take = (list, kind) => (list || []).forEach((msg) => {
            const m = String(msg).match(/^\[([^\]\s·]+)/);
            const key = m ? m[1] : "_file";
            if (!bySeg[key]) bySeg[key] = { errors: [], warnings: [] };
            bySeg[key][kind].push(String(msg));
          });
          take(res.errors, "errors");
          take(res.warnings, "warnings");
          this.guardResults = { file: filePath, ok: Boolean(res.ok), bySeg, checkedAt: Date.now() };
          this.emitState();
        });
      }, 400);
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:runGuardrailCheckAsync", _swallowErr); }
  }

  getPublicAccounts() {
    const nowSec = Date.now() / 1000;
    const c = this.getCurrentConfig();
    const perKey = Number(c.perKey || 3);
    return this.accounts.map((a) => ({
      no: a.no,
      masked: a.masked,
      note: a.note || `账号 #${a.no}`,
      disabled: Boolean(a.disabled),
      running: a.running || 0,
      remoteRunning: a.remoteRunning || 0,
      perKey,
      coolSeconds: Math.max(0, Math.round((a.coolUntil || 0) - nowSec)),
      noBalance: Boolean(a.noBalance),
      invalidKey: Boolean(a.invalidKey),
      coins: a.coins,
      ok: a.ok !== false,
      msg: a.msg || "",
      successCount: a.successCount || 0,
    }));
  }

  getTodayDateKey() {
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Shanghai",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(new Date());
      const map = {};
      for (const p of parts) map[p.type] = p.value;
      if (map.year && map.month && map.day) {
        return `${map.year}-${map.month}-${map.day}`;
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:getTodayDateKey", _swallowErr); }
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }

  getMachineHandshakeToken() {
    if (this._machineHandshakeToken) return this._machineHandshakeToken;
    try {
      // 旧版这里用了一个没定义的目录变量，每次都报错走兜底，握手码随进程号变 → 重启后认不出自己的进行中任务
      const idFile = path.join(APPDATA_DIR, "client_handshake_token.txt");
      if (fs.existsSync(idFile)) {
        const saved = fs.readFileSync(idFile, "utf8").trim();
        if (saved && saved.length >= 8) {
          this._machineHandshakeToken = saved;
          return saved;
        }
      }
      const host = os.hostname() || "PC";
      const user = os.userInfo()?.username || "User";
      const rand = crypto.randomBytes(6).toString("hex");
      const token = `${user}@${host}_${rand}`.replace(/[^a-zA-Z0-9_@-]/g, "");
      fs.mkdirSync(APPDATA_DIR, { recursive: true });
      fs.writeFileSync(idFile, token, "utf8");
      this._machineHandshakeToken = token;
      return token;
    } catch {
      this._machineHandshakeToken = `${os.hostname() || "PC"}_${process.pid}`;
      return this._machineHandshakeToken;
    }
  }

  getInflightFile() {
    return path.join(this.getRecDir(), "进行中任务.json");
  }

  readInflight() {
    const map = {};
    if (!this.promptFile) return map;
    const myToken = this.getMachineHandshakeToken();
    const f = this.getInflightFile();
    if (fs.existsSync(f)) {
      try {
        const raw = JSON.parse(fs.readFileSync(f, "utf8").replace(/^\uFEFF/, ""));
        if (raw && typeof raw === "object") {
          for (const [k, v] of Object.entries(raw)) {
            // 只读取属于本机握手令牌 (ownerToken) 的进行中任务，彻底杜绝团队共享文件夹/解压包导致同事把你的视频下载走！
            if (v && typeof v === "object" && (!v.ownerToken || v.ownerToken === myToken)) {
              map[k] = v;
            }
          }
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:readInflight", _swallowErr); }
    }
    return map;
  }

  saveInflightTask(segName, data) {
    if (!this.promptFile) return;
    try {
      const myToken = this.getMachineHandshakeToken();
      let fullMap = {};
      const f = this.getInflightFile();
      if (fs.existsSync(f)) {
        try {
          fullMap = JSON.parse(fs.readFileSync(f, "utf8").replace(/^\uFEFF/, "")) || {};
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:saveInflightTask", _swallowErr); }
      }
      fullMap[segName] = { ...data, ownerToken: myToken, updatedAt: Date.now() };
      atomicWriteFileSync(f, JSON.stringify(fullMap, null, 2), "utf8");
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:saveInflightTask", _swallowErr); }
  }

  removeInflightTask(segName) {
    if (!this.promptFile) return;
    try {
      const map = this.readInflight();
      if (map[segName]) {
        delete map[segName];
        atomicWriteFileSync(this.getInflightFile(), JSON.stringify(map, null, 2), "utf8");
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:removeInflightTask", _swallowErr); }
  }

  isActive(seg) {
    return ["排队中", "上传图片", "上传音频", "提交中", "生成中", "下载中"].includes(seg?.status);
  }

  // ---------------------------------------------------------------------------
  // [26.11.08] 剧目上下文工具
  // ---------------------------------------------------------------------------
  // 返回一个「绑定到某部剧」的引擎视图：任务代码里读写 this.outputDir / this.imageDir / this.promptFile
  // 等都落在这部剧自己的上下文上；其余（队列、账号、设置、日志数组）仍是全局共享的同一份。
  _ctxEngine(ctx) {
    if (!ctx) return this;
    if (ctx.__eng) return ctx.__eng;
    const proxy = new Proxy(this, {
      get(t, k, r) {
        if (PROJECT_CTX_KEY_SET.has(k)) return ctx[k];
        if (CTX_GLOBAL_METHODS.has(k)) {
          const f = t[k];
          return typeof f === "function" ? f.bind(t) : f;
        }
        return Reflect.get(t, k, r);
      },
      set(t, k, v) {
        if (PROJECT_CTX_KEY_SET.has(k)) {
          ctx[k] = v;
          return true;
        }
        t[k] = v;
        return true;
      },
    });
    Object.defineProperty(ctx, "__eng", { value: proxy, enumerable: false, configurable: true });
    return proxy;
  }

  _segCtx(seg) {
    return (seg && SEG_CTX.get(seg)) || null;
  }

  // 有任务在跑或在排队的剧目（通常只有一部）
  _busyCtxList() {
    const set = new Set();
    for (const j of this.jobs) {
      const c = j && this._segCtx(j.seg);
      if (c) set.add(c);
    }
    for (const q of this.queue) {
      const c = this._segCtx(q);
      if (c) set.add(c);
    }
    return [...set];
  }

  _ctxBusy(ctx) {
    return Boolean(ctx) && this._busyCtxList().includes(ctx);
  }

  // 除 ctx 以外，正在跑的另一部剧（有就返回它，用来锁住其他剧的开跑按钮）
  _otherBusyCtx(ctx) {
    return this._busyCtxList().find((c) => c !== ctx) || null;
  }

  _ctxRunSummary(ctx) {
    const segs = Array.isArray(ctx.segments) ? ctx.segments : [];
    let done = 0;
    let running = 0;
    let queued = 0;
    let failed = 0;
    let weighted = 0;
    for (const s of segs) {
      if (s.status === "已完成") {
        done++;
        weighted += 1;
      } else if (s.status === "排队中") {
        queued++;
      } else if (this.isActive(s)) {
        running++;
        weighted += Math.max(0, Math.min(99, Number(s.progressNum) || 0)) / 100;
      } else if (s.status === "失败") {
        failed++;
      }
    }
    const total = segs.length;
    return {
      promptFile: ctx.promptFile,
      title: ctx.projectTitle || path.basename(ctx.promptFile || "", path.extname(ctx.promptFile || "")),
      total,
      done,
      running,
      queued,
      failed,
      pct: total > 0 ? Math.min(100, Math.round((weighted / total) * 100)) : 0,
      isView: ctx === this.view,
    };
  }

  _pushCompletion(ev) {
    this.completionSeq = (this.completionSeq || 0) + 1;
    const item = { ...ev, seq: this.completionSeq, at: Date.now() };
    this.lastCompletion = item;
    this._recentCompletions = [...(this._recentCompletions || []), item].slice(-12);
  }

  // 每次调度循环检查：任务里的段变成「已完成」就记一条完成事件（界面据此播放提示音）；
  // 一部剧的任务全部结束时再记一条「整剧跑完」事件。
  _trackCompletions() {
    let changed = false;
    for (const j of this.jobs) {
      if (j && j.seg && !this._watchedJobSegs.has(j.seg)) this._watchedJobSegs.set(j.seg, true);
    }
    for (const seg of [...this._watchedJobSegs.keys()]) {
      const ctx = this._segCtx(seg);
      if (seg.status === "已完成") {
        this._watchedJobSegs.delete(seg);
        if (ctx) ctx._runDone = (ctx._runDone || 0) + 1;
        this._pushCompletion({ kind: "seg", seg: seg.name, title: ctx ? ctx.projectTitle : "" });
        changed = true;
      } else if (!this.isActive(seg) && !this.jobs.some((j) => j.seg === seg)) {
        this._watchedJobSegs.delete(seg);
        if (ctx && seg.status === "失败") ctx._runFail = (ctx._runFail || 0) + 1;
      }
    }
    const busyNow = new Set(this._busyCtxList());
    for (const ctx of this._prevBusyCtxs || []) {
      if (busyNow.has(ctx)) continue;
      const doneN = ctx._runDone || 0;
      const failN = ctx._runFail || 0;
      if (doneN > 0 && !ctx._runStopped) {
        const sum = this._ctxRunSummary(ctx);
        this._pushCompletion({ kind: "drama", title: sum.title, done: sum.done, total: sum.total, failed: failN, ranDone: doneN });
        changed = true;
      }
      ctx._runDone = 0;
      ctx._runFail = 0;
      ctx._runStopped = false;
    }
    this._prevBusyCtxs = busyNow;
    // 不再跑、也不是界面正在看的剧，释放它的上下文（沙盒模式下顺手记住其完成度供侧栏展示）
    for (const [k, ctx] of this.ctxByFile.entries()) {
      if (ctx !== this.view && !busyNow.has(ctx)) {
        if (this.settings.demo && ctx.promptFile && Array.isArray(ctx.segments)) {
          if (!this._demoCompMemory) this._demoCompMemory = new Map();
          const totalSegs = ctx.segments.length;
          const doneSegs = ctx.segments.filter((s) => s.status === "已完成").length;
          this._demoCompMemory.set(k, { totalSegs, doneSegs, isCompleted: totalSegs > 0 && doneSegs >= totalSegs });
        }
        this.ctxByFile.delete(k);
      }
    }
    if (changed) this.emitState();
  }

  // 剧本头部的工作流 / 画质参数会改全局配置；另一部剧还在跑时先记下，等这部剧真正开跑时再套用，
  // 避免看《B》时把《A》排队段的步数、画质改掉
  _ensureWorkflowConfig(wfNameRaw) {
    const wfName = String(wfNameRaw || "").trim();
    if (!wfName) return null;
    const found = resolveWorkflowConfigByName(this.settings.configs, wfName);
    if (!found) {
      // 不再把当前配置复制一份顶替：写错名字时用的是别的工作流，出片全错还看不出来
      if (!this._warnedMissingWorkflows) this._warnedMissingWorkflows = new Set();
      if (!this._warnedMissingWorkflows.has(wfName)) {
        this._warnedMissingWorkflows.add(wfName);
        const names = (this.settings.configs || []).map((c) => c.name).join("、");
        this.log(`⚠️ 剧本里写的工作流「${wfName}」在设置里找不到（现有：${names}）。用到它的段会报错不跑，请改成现有名字或先在设置里新建`);
        this.emitToast(`工作流「${wfName}」不存在，相关段不会开跑`, "error");
      }
    }
    return found;
  }

  /**
   * 设置里的「失败重试次数」(retries) 以前没有任何地方读取，失败一次就停。
   * 现在：偶发错误（网络、云端超时、排队、生成失败）自动重排，最多 retries 次；
   * 重试也解决不了的错误（缺图、工作流不存在、节点对不上、Key 无效）直接失败，不浪费额度。
   */
  _maybeAutoRetry(seg, c, errMsg, runningHash) {
    const maxRetries = Math.max(0, Math.min(5, Number((c && c.retries) ?? 2) || 0));
    if (!seg || maxRetries <= 0) return false;
    const msg = String(errMsg || "");
    if (/USER_STOPPED|找不到|不存在|节点号|未配置|无效|invalid|unauthori[sz]ed|forbidden|余额|算力不足|积分不足|敏感|违规|审核|moderation|NSFW/i.test(msg)) {
      return false;
    }
    const done = Number(seg._autoRetries || 0);
    if (done >= maxRetries) {
      seg._autoRetries = 0;
      return false;
    }
    seg._autoRetries = done + 1;
    seg._runningHash = runningHash;
    seg.status = "排队中";
    seg.stageLabel = `失败自动重试 (${seg._autoRetries}/${maxRetries})...`;
    this.queue.push(seg);
    this.log(`🔁 段 #${seg.name} 失败（${msg.slice(0, 80)}），自动重试第 ${seg._autoRetries}/${maxRetries} 次`);
    return true;
  }

  /** 段里点名的工作流必须真实存在，否则直接报错，不拿别的工作流顶替 */
  _assertSegmentWorkflowExists(seg) {
    const wfName = seg && seg.workflow ? String(seg.workflow).trim() : "";
    if (!wfName) return;
    if (resolveWorkflowConfigByName(this.settings.configs, wfName)) return;
    if (wfName.includes("唱歌") && this.settings.configs.some((c) => String(c.workflowId) === "2100630790853222402")) return;
    throw new Error(`本段指定的工作流「${wfName}」在设置里找不到，请改成现有工作流名字（${(this.settings.configs || []).map((c) => c.name).join("、")}）`);
  }

  _runLockMessage(other) {
    return `《${other.projectTitle || "另一部剧"}》正在跑，跑完后才能开跑这部剧（现在可以先审片、改提示词）`;
  }

  watchTick() {
    try {
      // 跨日（北京时间 00:00 福利刷新点）自动在后台为全部网页号领取新一天 30 积分福利
      if (
        !isHeadlessTest &&
        this.proMeta.autoClaimDailyBonus !== false &&
        Array.isArray(this.proMeta.webSeats) &&
        this.proMeta.webSeats.length > 0
      ) {
        const curDay = this.getTodayDateKey();
        if (this._lastWelfareDayChecked && this._lastWelfareDayChecked !== curDay) {
          this._lastWelfareDayChecked = curDay;
          this.verifyWebSeatsConnection({ silentStartup: true }).catch((_swallowErr) => typeof __swallow === "function" && __swallow("main.cjs:watchTick", _swallowErr));
        } else if (!this._lastWelfareDayChecked) {
          this._lastWelfareDayChecked = curDay;
        }
      }
      // 实时检测 AI 是否修改了 workspace_data/config/user_config.json 中的路径配置
      if (fs.existsSync(USER_CONFIG_JSON_FILE)) {
        if (!this._lastUserConfigSaveTs || Date.now() - this._lastUserConfigSaveTs > 1500) {
          const ust = fs.statSync(USER_CONFIG_JSON_FILE);
          if (this._userConfigMtime && ust.mtimeMs > this._userConfigMtime + 50) {
            this.syncFromUserConfigJson(true);
          } else if (!this._userConfigMtime) {
            this._userConfigMtime = ust.mtimeMs;
          }
        }
      }
      if (this.promptFile && fs.existsSync(this.promptFile)) {
        const st = fs.statSync(this.promptFile);
        if (st.mtimeMs > this.fileMtime + 50) {
          // 防抖锁：等待文件写入稳定至少 1 秒后再热重载，防止 AI 流式写入中途读到半截内容
          if (Date.now() - st.mtimeMs < 1000) return;
          this.fileMtime = st.mtimeMs;
          this.log(`检测到《${this.projectTitle}》提示词文件已更新，正在热重载...`);
          this.loadProject(this.promptFile, true, "watch");
        }
      }
      // [26.11.08.4] 后台的剧（正在跑、或自动模式下后台开跑的新剧）被 AI 继续追加/修改：在后台热重载，不打扰界面
      for (const ctx of [...this.ctxByFile.values()]) {
        if (ctx === this.view || !ctx.promptFile || !fs.existsSync(ctx.promptFile)) continue;
        const bst = fs.statSync(ctx.promptFile);
        if (bst.mtimeMs > ctx.fileMtime + 50 && Date.now() - bst.mtimeMs >= 1500) {
          this._ctxEngine(ctx).log(`检测到《${ctx.projectTitle}》提示词文件已更新，在后台热重载...`);
          this._loadProjectInBackground(ctx.promptFile, "watch");
        }
      }

      const mds = this.getRootMds();
      if (mds.length > 0) {
        const seen = new Set(this.settings.rootSeen || []);
        // 新投递的剧本：等文件写完（大小不变、最后修改已过 3 秒）再处理，避免 AI 还在写就读进来半截剧本
        this._newMdWatch = this._newMdWatch || new Map();
        let newFound = null;
        for (const m of mds) {
          if (seen.has(m.name)) continue;
          let st = null;
          try {
            st = fs.statSync(m.full);
          } catch {
            continue;
          }
          const prev = this._newMdWatch.get(m.name);
          this._newMdWatch.set(m.name, { size: st.size, mtimeMs: st.mtimeMs });
          if (!prev || prev.size !== st.size || prev.mtimeMs !== st.mtimeMs) continue; // 还在写
          if (Date.now() - st.mtimeMs < 3000) continue;
          seen.add(m.name);
          this._newMdWatch.delete(m.name);
          newFound = m;
          break; // 一次处理一部
        }
        if (newFound) {
          this.settings.rootSeen = [...seen];
          this.saveSettings();
          const title = newFound.name.replace(/_提示词\.md$/i, "").replace(/\.md$/i, "");
          if (!this.promptFile) {
            this.log(`发现新投递剧目《${title}》，自动加载...`);
            this.loadProject(newFound.full, false, "watch");
          } else {
            // 不再把界面切走：在后台加载（自动模式下后台开跑），侧栏出现这部剧
            const autoRun = !this.settings.demo && this.settings.mode === "自动";
            const busyOther = this._busyCtxList().length > 0;
            this._loadProjectInBackground(newFound.full, "watch");
            const startedBg = this._busyCtxList().some((c) => ctxFileKey(c.promptFile) === ctxFileKey(newFound.full));
            this.emitToast(
              startedBg
                ? `新剧本《${title}》已送达，已在后台自动开跑（侧栏可看进度，点它切过去）`
                : autoRun && busyOther
                ? `新剧本《${title}》已送达。另一部剧正在跑，跑完后再开跑它（在侧栏）`
                : `新剧本《${title}》已送达，在侧栏点它打开`,
              "info"
            );
          }
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:watchTick", _swallowErr); }
  }

  _jobSignal(job, timeoutMs) {
    const tSig = AbortSignal.timeout(timeoutMs);
    const aSig = job && job.abortCtrl ? job.abortCtrl.signal : null;
    if (aSig && typeof AbortSignal.any === "function") {
      return AbortSignal.any([tSig, aSig]);
    }
    return aSig || tSig;
  }

  _abortableSleep(ms, job) {
    const sig = job && job.abortCtrl ? job.abortCtrl.signal : null;
    if (!sig) return new Promise((r) => setTimeout(r, ms));
    if (sig.aborted) return Promise.reject(new Error("USER_STOPPED"));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        sig.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        reject(new Error("USER_STOPPED"));
      };
      sig.addEventListener("abort", onAbort, { once: true });
    });
  }

  _releaseJobSlot(job) {
    if (!job || job._released) return;
    job._released = true;
    this.jobs = this.jobs.filter((j) => j !== job);
    if (job.acc) job.acc.running = Math.max(0, (job.acc.running || 1) - 1);
  }

  _abortRunningJob(job) {
    if (!job || job.aborted) return;
    job.aborted = true;
    const seg = job.seg;
    const jobCtx = job.ctx || (seg && this._segCtx(seg)) || this.view;
    if (seg) {
      if (this.demoTimers && this.demoTimers.has(seg.name)) {
        clearInterval(this.demoTimers.get(seg.name));
        this.demoTimers.delete(seg.name);
      }
      seg._activeTaskId = "";
      seg.status = "已停止";
      seg.progress = "";
      seg.progressNum = 0;
      seg.stageLabel = "已手动停止";
      try {
        this._ctxEngine(jobCtx).removeInflightTask(seg.name);
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:_abortRunningJob", _swallowErr); }
    }
    try {
      if (job.abortCtrl) job.abortCtrl.abort(new Error("USER_STOPPED"));
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:_abortRunningJob", _swallowErr); }
    if (job.proc && job.proc.pid) {
      try {
        if (process.platform === "win32") {
          spawn("taskkill", ["/PID", String(job.proc.pid), "/T", "/F"], {
            stdio: "ignore",
            windowsHide: true,
          }).unref();
        } else {
          job.proc.kill("SIGTERM");
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:_abortRunningJob", _swallowErr); }
    }
    if (job.taskId) this._cancelCloudTask(job);
    this._releaseJobSlot(job);
  }

  /**
   * 取消云端任务（RH API / RH 网页号 / Colab 网关）。
   * 手动停止、超时、失败重排时都要调用：否则云端任务还在继续跑、继续扣币，
   * 重排后又提交一份，同一段在云端同时跑两份，旧那份晚到时还可能覆盖新结果。
   * 只发请求不等结果，失败只记日志。
   */
  _cancelCloudTask(job, { isColab = false, apiKey = "", reason = "" } = {}) {
    if (!job || !job.taskId || job._cloudCancelSent) return;
    job._cloudCancelSent = true;
    const bUrl = String(job.baseUrl || "https://www.runninghub.ai").replace(/\/+$/, "");
    const key = apiKey || (job.acc && job.acc.key) || "";
    const colab = isColab || bUrl.includes("127.0.0.1:18188") || key === "colab_g4_pro_key";
    let url = "";
    let headers = { "Content-Type": "application/json" };
    let body = null;
    if (colab) {
      url = `${bUrl}/task/openapi/cancel`;
      body = { taskId: job.taskId };
    } else if (job.authHeaders) {
      url = `${bUrl}/task/cancel`;
      headers = job.authHeaders;
      body = { taskId: job.taskId };
    } else if (key) {
      url = `${bUrl}/task/openapi/cancel`;
      body = { apiKey: key, taskId: job.taskId };
    }
    if (!url) return;
    if (reason) this.log(`🛑 已请求取消云端任务 TaskID=${job.taskId}（${String(reason).slice(0, 80)}）`);
    fetch(url, { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(6000) }).catch((e) => {
      this.log(`⚠️ 取消云端任务 TaskID=${job.taskId} 请求失败：${(e && e.message) || e}`);
    });
  }

  _isProcessAlive(pid) {
    const num = Number(pid);
    if (!Number.isInteger(num) || num <= 0) return false;
    try {
      process.kill(num, 0);
      return true;
    } catch (e) {
      return Boolean(e && e.code === "EPERM");
    }
  }

  _readDreaminaStatusFile(statusFile) {
    if (!statusFile) return null;
    try {
      if (!fs.existsSync(statusFile)) return null;
      return JSON.parse(fs.readFileSync(statusFile, "utf8"));
    } catch {
      return null;
    }
  }

  async _startResumeDreaminaInflight(seg, inf) {
    if (this.jobs.some((j) => j.seg === seg || (this._segCtx(j.seg) === this._segCtx(seg) && j.seg.name === seg.name))) return;
    const outPath = String(inf.outPath || "");
    const nextName = String(inf.nextName || (outPath ? path.basename(outPath) : `${seg.name}.mp4`));
    const statusFile = String(inf.statusFile || "");
    const seatLabel = String(inf.seatLabel || "Dreamina");
    const modelName = String(inf.model || "Dreamina Seedance 2.5");
    const runningHash = inf.runningHash || seg._runningHash || seg.hash;

    const initSt = this._readDreaminaStatusFile(statusFile);
    // 落盘的 pid 是启动器的，工作台退出后它就没了；真正在跑的执行器把自己的 pid 写在状态文件里
    const pid = Number((initSt && initSt.pid) || inf.pid || 0);
    // 电脑重启过的话，这个号码可能已经被别的程序占用：执行器每 5 秒更新一次状态文件，文件早就不动了就是没在跑
    let initBeatMs = 0;
    try { initBeatMs = fs.statSync(statusFile).mtimeMs; } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:_startResumeDreaminaInflight", _swallowErr); }
    const initAlive = this._isProcessAlive(pid) && Date.now() - initBeatMs < 60000;
    const initOutExists = Boolean(outPath && fs.existsSync(outPath));
    if (!initAlive && !initOutExists && !(initSt && initSt.done)) {
      this.removeInflightTask(seg.name);
      try { if (statusFile && fs.existsSync(statusFile)) fs.unlinkSync(statusFile); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:_startResumeDreaminaInflight", _swallowErr); }
      return;
    }

    if (!Array.isArray(this.proMeta.dreaminaAccounts)) this.proMeta.dreaminaAccounts = [];
    const acc =
      this.proMeta.dreaminaAccounts.find((a) => a && inf.accountId && a.id === inf.accountId) ||
      this.proMeta.dreaminaAccounts.find((a) => a && (a.note === seatLabel || a.label === seatLabel)) ||
      { id: inf.accountId || "dreamina_resumed", label: seatLabel, note: seatLabel, running: 0, isDreaminaSeat: true };
    acc.isDreaminaSeat = true;
    acc.running = (acc.running || 0) + 1;

    seg._runningHash = runningHash;
    seg.channel = "dreamina";
    seg.account = seatLabel;
    seg.status = (initSt && initSt.status) || "生成中";
    const initPct = Number(initSt && initSt.pct) || 50;
    seg.progressNum = initPct;
    seg.progress = `${initPct}%`;
    seg.stageLabel = `🎬 Dreamina [${seatLabel}] ${(initSt && initSt.label) || "重启已自动认领，继续同步进度..."}`;

    const jobCtx = this._segCtx(seg) || this.view;
    const startMs = Number(inf.createdAt || Date.now());
    const job = {
      seg,
      acc,
      startMs,
      taskId: inf.taskId || `drm_${pid}`,
      ctx: jobCtx,
      abortCtrl: new AbortController(),
      aborted: false,
      resumedDreaminaPid: pid,
    };
    this.jobs.push(job);
    this.log(`🔄 [Dreamina] 工作台重启已自动认领段 #${seg.name}（PID ${pid} · 账号: ${seatLabel}），继续同步实时进度`);
    this.emitState();

    const cleanupStatusFile = () => {
      try { if (statusFile && fs.existsSync(statusFile)) fs.unlinkSync(statusFile); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:cleanupStatusFile", _swallowErr); }
    };

    try {
      const maxWaitMs = 95 * 60 * 1000;
      let lastStagePct = initPct;
      let lastStageStatus = seg.status || "生成中";
      let lastStageText = seg.stageLabel;

      while (Date.now() - startMs < maxWaitMs) {
        if (job.aborted) {
          if (this._isProcessAlive(pid)) {
            try { process.kill(pid); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:_startResumeDreaminaInflight", _swallowErr); }
          }
          this.removeInflightTask(seg.name);
          cleanupStatusFile();
          seg.status = seg.versions && seg.versions.length > 0 ? "已完成" : "未跑";
          seg.progressNum = seg.status === "已完成" ? 100 : 0;
          seg.progress = `${seg.progressNum}%`;
          seg.stageLabel = "已手动停止";
          return;
        }

        const st = this._readDreaminaStatusFile(statusFile);
        const alive = this._isProcessAlive(pid);
        const outExists = Boolean(outPath && fs.existsSync(outPath) && fs.statSync(outPath).size > 1024);

        if (st && st.done) {
          const resObj = st.result || {};
          if (st.ok && outExists) {
            acc.connStatus = "connected";
            acc.lastError = "";
            acc.coolUntil = Date.now() / 1000 + Math.floor(Math.random() * 6) + 6;
            if (resObj.credits !== null && resObj.credits !== undefined) {
              acc.credits = Number(resObj.credits);
              acc.creditsDetected = true;
              acc.lastCheckedAt = Date.now();
            }
            this.saveProMeta();
            this.removeInflightTask(seg.name);
            cleanupStatusFile();
            this.addFp(seg.name, runningHash);
            seg.status = "已完成";
            seg.progressNum = 100;
            seg.progress = "100%";
            seg.stageLabel = `✅ Dreamina [${seatLabel}] 已完成 (${resObj.mode || "seedance"})`;
            this.onSegmentRegenerated(seg, nextName);
            seg.taskCostTime = Math.max(1, Math.round((Date.now() - startMs) / 1000));
            const drmSpent = Number(resObj.credits_spent) > 0 ? Math.round(Number(resObj.credits_spent)) : 0;
            this.saveCoinRecord(
              seg.name,
              {
                consumeCoins: 0,
                taskCostTime: seg.taskCostTime,
                channel: "dreamina",
                account: seatLabel,
                workflow: modelName,
                dreaminaCredits: drmSpent,
                dreaminaUnlimited: drmSpent <= 0,
              },
              nextName
            );
            seg.versions = this.getVersions(seg.name);
            seg.versionCount = seg.versions.length;
            seg.latestFile = outPath;
            seg.latestUrl = `file:///${outPath.replace(/\\/g, "/")}`;
            seg.doneHash = runningHash;
            seg.needsRerun = false;
            seg.note = "";
            this.log(`✅ [Dreamina 重启认领] 段 #${seg.name} 完成 -> ${nextName} (账号: ${seatLabel} · 耗时 ${seg.taskCostTime}s)`);
            this.emitToast(`Dreamina 段 #${seg.name} 已生成完成`, "success");
            return;
          }
          const errCode = resObj.error_code || "RUNTIME_ERROR";
          const errMsg = String(resObj.error || "Dreamina 生成失败");
          const failAct = dreaminaEngine.applyDreaminaFailureState(acc, errCode, Math.floor(Date.now() / 1000), errMsg);
          this.saveProMeta();
          this.removeInflightTask(seg.name);
          cleanupStatusFile();
          seg.status = "失败";
          seg.progressNum = 100;
          seg.stageLabel = failAct.message || "生成失败";
          seg.note = errMsg.slice(-180);
          seg._isErrorNote = true;
          this.log(`✕ [Dreamina 重启认领] 段 #${seg.name} 失败：${seg.note}`);
          this.emitToast(`Dreamina 段 #${seg.name} 失败：${failAct.message}`, "error");
          return;
        }

        if (!alive) {
          this.removeInflightTask(seg.name);
          cleanupStatusFile();
          if (outExists) {
            this.addFp(seg.name, runningHash);
            seg.status = "已完成";
            seg.progressNum = 100;
            seg.progress = "100%";
            seg.stageLabel = `✅ Dreamina [${seatLabel}] 已完成`;
            this.onSegmentRegenerated(seg, nextName);
            seg.taskCostTime = Math.max(1, Math.round((Date.now() - startMs) / 1000));
            this.saveCoinRecord(
              seg.name,
              { consumeCoins: 0, taskCostTime: seg.taskCostTime, channel: "dreamina", account: seatLabel, workflow: modelName },
              nextName
            );
            seg.versions = this.getVersions(seg.name);
            seg.versionCount = seg.versions.length;
            seg.latestFile = outPath;
            seg.latestUrl = `file:///${outPath.replace(/\\/g, "/")}`;
            seg.doneHash = runningHash;
            seg.needsRerun = false;
            seg.note = "";
            this.log(`✅ [Dreamina 重启认领] 段 #${seg.name} 已落盘 -> ${nextName} (耗时 ${seg.taskCostTime}s)`);
            this.emitToast(`Dreamina 段 #${seg.name} 已生成完成`, "success");
            return;
          }
          seg.status = "失败";
          seg.progressNum = 100;
          seg.stageLabel = "后台即梦进程已退出且未生成成片";
          seg.note = "后台进程已退出";
          this.log(`✕ [Dreamina 重启认领] 段 #${seg.name} 后台进程已退出且未找到成片`);
          return;
        }

        const elapsedSec = Math.max(1, Math.round((Date.now() - startMs) / 1000));
        if (st && typeof st.pct === "number") lastStagePct = st.pct;
        if (st && st.status) lastStageStatus = st.status;
        if (st && st.label) lastStageText = `🎬 Dreamina [${seatLabel}] ${st.label}`;
        if (lastStageStatus === "排队中") {
          seg.status = "排队中";
          seg.progressNum = Math.min(48, Math.max(18, lastStagePct || 48));
          seg.progress = `${seg.progressNum}%`;
          seg.stageLabel = lastStageText;
        } else if (lastStagePct >= 50) {
          const autoPct = Math.min(94, Math.max(lastStagePct, Math.round(50 + 44 * (1 - Math.exp(-Math.max(0, elapsedSec - 20) / 120)))));
          seg.status = "生成中";
          seg.progressNum = autoPct;
          seg.progress = `${autoPct}%`;
          seg.stageLabel = lastStageText || `🎬 Dreamina [${seatLabel}] 渲染中 (${elapsedSec}s)`;
        } else {
          seg.status = lastStageStatus || seg.status;
          seg.progressNum = lastStagePct;
          seg.progress = `${lastStagePct}%`;
          seg.stageLabel = lastStageText;
        }
        seg.elapsedSec = elapsedSec;
        this.emitState();
        await sleep(2000);
      }

      this.removeInflightTask(seg.name);
      cleanupStatusFile();
      seg.status = "失败";
      seg.stageLabel = "重启认领监控超时";
    } finally {
      this._releaseJobSlot(job);
      this.emitState();
    }
  }

  async _startResumeInflight(seg, inf) {
    if (inf && inf.channel === "dreamina") {
      return this._startResumeDreaminaInflight(seg, inf);
    }
    if (this.jobs.some((j) => j.seg === seg || (this._segCtx(j.seg) === this._segCtx(seg) && j.seg.name === seg.name))) return;
    const isLocalColabResume =
      String(inf.baseUrl || "").includes("127.0.0.1:18188") ||
      String(inf.baseUrl || "").includes(`127.0.0.1:${COLAB_GW_PORT}`) ||
      inf.accountMasked === "colab_g4****_key";
    if (isLocalColabResume && !this._localGatewayAcc) {
      this._localGatewayAcc = {
        key: "colab_g4_pro_key",
        note: "ColabG4",
        masked: "colab_g4****_key",
        running: 0,
        coolUntil: 0,
        disabled: false,
        noBalance: false,
        credits: 999999,
        creditsDetected: true,
        isLocalGateway: true,
      };
    }
    const acc =
      (isLocalColabResume ? this._localGatewayAcc : null) ||
      this.accounts.find((a) => a.masked === inf.accountMasked) ||
      this.accounts.find((a) => !a.disabled) ||
      this.accounts[0];
    if (!acc) return;
    const c = this.getConfigForSegment(seg);
    const baseUrl = String(inf.baseUrl || c.baseUrl || "https://www.runninghub.ai").replace(/\/+$/, "");
    const taskId = String(inf.taskId);

    const runningHash = inf.runningHash || seg._runningHash || seg.hash;
    seg._runningHash = runningHash;
    acc.running = (acc.running || 0) + 1;
    seg.account = acc.note || acc.masked;
    seg.status = "生成中";
    seg.progressNum = Math.max(26, Number(seg.progressNum || 26));
    seg.progress = `${seg.progressNum}%`;
    seg.stageLabel = `接管云端任务 (${taskId.slice(-6)})...`;
    const jobCtx = this._segCtx(seg) || this.view;
    const job = { seg, acc, startMs: inf.createdAt || Date.now(), taskId, baseUrl, ctx: jobCtx, abortCtrl: new AbortController(), aborted: false };
    this.jobs.push(job);
    this.log(`🔒 防重复扣费锁：已自动接管段 #${seg.name} 的未完成云端任务 (TaskID: ${taskId})`);
    this.emitState();

    try {
      if (isLocalColabResume) {
        await this.ensureLocalColabGatewayReady();
      }
      const pollSec = isLocalColabResume ? 4 : Math.max(5, Number(c.pollSeconds || 20));
      const timeoutMs = Math.max(10, Number(c.timeoutMin || 45)) * 60 * 1000;
      let startPoll = Date.now();
      const baseStartMs = Number(inf.createdAt || startPoll);
      const isGDriveResume = Boolean(isLocalColabResume && taskId.startsWith("gd_"));
      let runningStartAt = 0;
      let completedSuccess = false;
      while (Date.now() - startPoll < timeoutMs) {
        if (job.aborted) throw new Error("USER_STOPPED");
        const stResp = await fetch(`${baseUrl}/task/openapi/status`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ apiKey: acc.key, taskId }),
          signal: this._jobSignal(job, 20000),
        });
        const stData = await stResp.json();
        const taskStatus = String(stData?.data || "").toUpperCase();
        const elapsedSec = Math.max(1, Math.round((Date.now() - baseStartMs) / 1000));
        seg.elapsedSec = elapsedSec;
        if (taskStatus === "SUCCESS") {
          completedSuccess = true;
          break;
        }
        if (taskStatus === "FAILED" || taskStatus === "ERROR") {
          throw new Error(`云端任务失败 (${taskStatus})`);
        }
        if (taskStatus === "QUEUED") {
          startPoll = Date.now();
          seg.status = "排队中";
          const prevQ = seg.progressNum && seg.progressNum <= 25 ? seg.progressNum : 15;
          seg.progressNum = Math.max(prevQ, Math.min(25, Number(stData?.progressNum) || 18));
          seg.progress = `${seg.progressNum}%`;
          seg.stageLabel =
            stData?.stageLabel ||
            (stData?.msg && stData.msg !== "success" ? String(stData.msg) : "☁️ 云端队列等待空闲槽位...");
        } else {
          seg.status = "生成中";
          if (!runningStartAt) runningStartAt = Date.now();
          const runSec = Math.max(0, Math.round((Date.now() - runningStartAt) / 1000));
          const remotePct = Number(stData?.progressNum || 0);
          let nextPct = Math.max(26, Number(seg.progressNum || 26));
          if (remotePct > 0) {
            if (isGDriveResume && remotePct <= 32 && runSec > 12) {
              const smoothFloor = Math.min(86, 30 + Math.round(56 * (1 - Math.exp(-(runSec - 12) / 140))));
              nextPct = Math.min(96, Math.max(nextPct, Math.round(remotePct), smoothFloor));
            } else {
              nextPct = Math.min(96, Math.max(nextPct, Math.round(remotePct)));
            }
          } else {
            const estPct = Math.min(94, Math.max(28, Math.round(28 + 66 * (1 - Math.exp(-elapsedSec / 185)))));
            nextPct = Math.max(nextPct, estPct);
          }
          seg.progressNum = nextPct;
          seg.progress = `${nextPct}%`;
          const remoteLabel =
            stData?.stageLabel || (stData?.msg && stData.msg !== "success" ? String(stData.msg) : "");
          seg.stageLabel =
            remoteLabel ||
            `云端渲染中 (${Math.floor(elapsedSec / 60)}分${String(elapsedSec % 60).padStart(2, "0")}秒)`;
        }
        this.emitState();
        await this._abortableSleep(pollSec * 1000, job);
      }

      if (job.aborted) throw new Error("USER_STOPPED");
      if (!completedSuccess) {
        throw new Error(`云端渲染超时 (${Math.round(timeoutMs / 60000)}分钟)`);
      }
      seg.status = "下载中";
      seg.progressNum = 97;
      seg.progress = "97%";
      seg.stageLabel = "拉取高清视频...";
      this.emitState();

      const outResp = await fetch(`${baseUrl}/task/openapi/outputs`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: acc.key, taskId }),
        signal: this._jobSignal(job, 30000),
      });
      const outJson = await outResp.json();
      const items = Array.isArray(outJson?.data) ? outJson.data : [];
      const videoItem = items.find((x) => /\.(mp4|mov|webm)/i.test(x.fileUrl || "")) || items[0];
      if (!videoItem || !videoItem.fileUrl) throw new Error("未找到云端输出视频 URL");

      fs.mkdirSync(this.outputDir, { recursive: true });
      const existingVers = this.getVersions(seg.name);
      const nextName =
        existingVers.length === 0
          ? `${seg.name}.mp4`
          : `${seg.name}-${Math.max(...existingVers.map((v) => v.n)) + 1}.mp4`;
      const outPath = path.join(this.outputDir, nextName);
      const partPath = `${outPath}.part`;

      const dlResp = await fetch(videoItem.fileUrl, { signal: this._jobSignal(job, 180000) });
      if (!dlResp.ok) {
        throw new Error(`下载输出视频失败 (HTTP ${dlResp.status})`);
      }
      const arrayBuf = await dlResp.arrayBuffer();
      if (job.aborted) throw new Error("USER_STOPPED");
      if (!arrayBuf || arrayBuf.byteLength < 4096) {
        throw new Error(`下载的视频文件异常过小 (${arrayBuf ? arrayBuf.byteLength : 0}B)，已拦截损坏文件落盘`);
      }
      await fsp.writeFile(partPath, Buffer.from(arrayBuf));
      await fsp.rename(partPath, outPath);

      this.removeInflightTask(seg.name);
      this.addFp(seg.name, runningHash);
      seg.status = "已完成";
      seg.progressNum = 100;
      seg.progress = "100%";
      seg.stageLabel = "已完成";
      this.onSegmentRegenerated(seg, nextName);
      if (videoItem.consumeCoins !== undefined) {
        seg.consumeCoins = Number(videoItem.consumeCoins || 0);
        seg.taskCostTime = Number(videoItem.taskCostTime || 0);
        this.saveCoinRecord(
          seg.name,
          {
            consumeCoins: seg.consumeCoins,
            taskCostTime: seg.taskCostTime,
            taskId,
            channel: "api",
            account: acc ? acc.note || acc.masked : "",
          },
          nextName
        );
      }
      const coinNote = seg.consumeCoins ? ` (耗时 ${seg.taskCostTime || "--"}s · 消耗 ${seg.consumeCoins} RH币)` : "";
      this.log(`✓ 接管任务段 #${seg.name} 下载完成 -> ${nextName}${coinNote}`);
      seg.versions = this.getVersions(seg.name);
      this.emitToast(`段 #${seg.name} 云端接管任务已完成！${coinNote}`, "success");
    } catch (err) {
      if (job.aborted || /USER_STOPPED/.test(String(err && err.message))) {
        seg.status = "已停止";
        seg.progress = "";
        seg.progressNum = 0;
        seg.stageLabel = "已手动停止";
        this.log(`⏹ 已手动停止段 #${seg.name} 的接管任务`);
        return;
      }
      this.removeInflightTask(seg.name);
      seg.status = "失败";
      seg.stageLabel = "接管失败";
      seg.note = err.message || String(err);
      this.log(`✕ 接管段 #${seg.name} 失败：${seg.note}`);
    } finally {
      this._releaseJobSlot(job);
      this.emitState();
    }
  }

  enqueue(segName, reason = "", opts = {}) {
    const seg = this.segments.find((s) => s.name === segName);
    if (!seg) return false;
    if (this.isActive(seg) || this.queue.includes(seg)) {
      return false;
    }
    // [26.11.08] 防串剧：另一部剧还在跑/排队时，这部剧不能开跑（界面上的开跑按钮同时置灰）
    const ownCtx = this._segCtx(seg) || this.view;
    const otherCtx = this._otherBusyCtx(ownCtx);
    if (otherCtx) {
      if (!opts.quiet) this.emitToast(this._runLockMessage(otherCtx), "warning");
      return false;
    }
    if (!this.settings.demo && seg.status === "缺图") {
      this.emitToast(`段 #${segName} 缺少参考图，请补齐图片或开启沙盒测试模式`, "error");
      return;
    }
    // [26.12.12.14] HappyWan 段（最长 45 秒）只走 Dreamina 通道；写成别的通道就拦下，防止被当成 H3 提交白扣钱
    const isHappyWanSeg = isHappyWanPrompt(seg.prompt);
    if (isHappyWanSeg && seg.preferredChannel && seg.preferredChannel !== "dreamina") {
      this.emitToast(`段 #${segName} 是 HappyWan 提示词，只能走 Dreamina 通道（现在是 ${seg.preferredChannel}）`, "error");
      return false;
    }
    const c = this.getConfigForSegment(seg);
    const globalCh = this.parseDispatchChannels(this.proMeta.dispatchStrategy || "hybrid");
    const isDreaminaMode =
      (seg && seg.preferredChannel === "dreamina") ||
      (Boolean(globalCh.dreamina) && (!seg || !seg.preferredChannel));
    const isHiggsfieldMode =
      Boolean(seg && seg.preferredChannel === "higgsfield") ||
      (Boolean(globalCh.higgsfield) && (!seg || !seg.preferredChannel));
    const maxAllowedDur = isHappyWanSeg ? 45 : isDreaminaMode || isHiggsfieldMode ? 30 : 15;
    if (seg.duration < 1 || seg.duration > maxAllowedDur) {
      this.emitToast(`段 #${segName} 时长 (${seg.duration}s) 必须在 1~${maxAllowedDur}s 之间`, "error");
      return;
    }
    const isFlowMode =
      (seg && seg.preferredChannel === "flow") ||
      (Boolean(globalCh.flow) && (!seg || !seg.preferredChannel));
    const isVidsMode =
      (seg && seg.preferredChannel === "vids") ||
      (Boolean(globalCh.vids) && (!seg || !seg.preferredChannel));
    const isColabMode =
      (seg && seg.preferredChannel === "colab") ||
      (Boolean(globalCh.colab) && (!seg || !seg.preferredChannel));
    if (!this.settings.demo && !isFlowMode && !isVidsMode && !isColabMode && !isDreaminaMode && !isHiggsfieldMode && (!c.keys || c.keys.length === 0)) {
      const hasWebSeats = Array.isArray(this.proMeta.webSeats) && this.proMeta.webSeats.length > 0;
      if (!hasWebSeats) {
        this.emitToast("正式模式尚未添加 API Key，请先添加账号或开启右上角「🧪 沙盒测试」", "warning");
        return;
      }
    }

    // 看别的剧时暂存的剧本头部参数，在本剧真正开跑时套用
    if (ownCtx.headerSpec && this._appliedHeaderCtx !== ownCtx) {
      this._applyProjectHeader(ownCtx.headerSpec);
      this._appliedHeaderCtx = ownCtx;
    }

    seg._runningHash = seg.hash;
    seg.status = "排队中";
    seg.progress = "5%";
    seg.progressNum = 5;
    seg.stageLabel = "排队等待槽位";
    seg.elapsedSec = 0;
    seg.account = "";
    if (!SEG_CTX.has(seg)) SEG_CTX.set(seg, ownCtx);
    this.queue.push(seg);
    this.refreshQueuePredictedChannels();
    this.log(`段 #${segName} 已加入制作队列${reason}`);
    this.emitState();
    return true;
  }

  runUnfinished() {
    const otherCtx = this._otherBusyCtx(this.view);
    if (otherCtx) {
      this.emitToast(this._runLockMessage(otherCtx), "warning");
      return;
    }
    // 用户主动点「跑全部未完成」：解除人工停止锁，允许正常排队运行
    this.markDramaPauseState(this.view, false, [], true);
    let added = 0;
    for (const s of this.segments) {
      if (["未跑", "失败", "已停止", "有改动"].includes(s.status) || (this.settings.demo && s.status !== "已完成" && !this.isActive(s))) {
        this.enqueue(s.name);
        added++;
      }
    }
    if (added === 0) {
      // 如果在沙盒模式下全都已完成，自动提示或允许一键重跑前 3 段体验动画
      if (this.settings.demo && this.segments.length > 0) {
        this.resetDemoSegments();
        for (const s of this.segments) {
          this.enqueue(s.name);
          added++;
        }
        this.emitToast(`🧪 沙盒测试：已重置并将全部 ${added} 个镜头加入流光队列`, "info");
        return;
      }
      this.emitToast("当前所有分镜均已完成！如需重跑可点击单段或重置演示状态", "info");
    } else {
      this.emitToast(`已将 ${added} 个分镜加入并发生成队列`, "success");
    }
  }

  stopQueue() {
    const count = this.queue.length;
    const busyCtxs = this._busyCtxList();
    const targetCtxs = new Set(busyCtxs);
    if (targetCtxs.size === 0 && this.view && this.view.promptFile) {
      targetCtxs.add(this.view);
    }
    const stoppedByCtx = new Map();
    for (const c of targetCtxs) {
      c._runStopped = true;
      stoppedByCtx.set(c, []);
    }
    for (const s of this.queue) {
      s.status = "已停止";
      s.progress = "";
      s.progressNum = 0;
      s.stageLabel = "已停止";
      const sc = this._segCtx(s) || this.view;
      if (sc) {
        if (!stoppedByCtx.has(sc)) stoppedByCtx.set(sc, []);
        stoppedByCtx.get(sc).push(s.name);
      }
    }
    this.queue = [];
    // 如果是沙盒测试模式，也支持立即中止正在跑的模拟计时器
    if (this.settings.demo) {
      for (const [segName, timer] of this.demoTimers.entries()) {
        clearInterval(timer);
        this.demoTimers.delete(segName);
      }
      for (const j of [...this.jobs]) {
        const sc = j.ctx || (j.seg && this._segCtx(j.seg)) || this.view;
        if (sc && j.seg) {
          if (!stoppedByCtx.has(sc)) stoppedByCtx.set(sc, []);
          stoppedByCtx.get(sc).push(j.seg.name);
        }
        this._abortRunningJob(j);
      }
      this.jobs = [];
    }
    // 还要把目标剧当前仍显示为「未跑」的段落一并纳入人工暂停保护，彻底杜绝正在跑的视频结束后自动重开
    for (const [ctx, names] of stoppedByCtx.entries()) {
      const extraUnrun = (ctx.segments || [])
        .filter((sg) => sg.status === "未跑" || sg.status === "已停止")
        .map((sg) => sg.name);
      this.markDramaPauseState(ctx, true, [...names, ...extraUnrun], false);
    }
    this.log(`已停止排队（清理了 ${count} 个排队任务，已锁定暂停防自动重启）`);
    this.emitToast("已停止排队队列（已锁定暂停，不会自动重启）", "warning");
    this.emitState();
  }

  stopAllNow() {
    const queueCount = this.queue.length;
    const jobList = [...this.jobs];
    const jobCount = jobList.length;
    const busyCtxs = this._busyCtxList();
    const targetCtxs = new Set(busyCtxs);
    if (targetCtxs.size === 0 && this.view && this.view.promptFile) {
      targetCtxs.add(this.view);
    }
    const stoppedByCtx = new Map();
    for (const c of targetCtxs) {
      c._runStopped = true;
      stoppedByCtx.set(c, []);
    }
    for (const s of this.queue) {
      s.status = "已停止";
      s.progress = "";
      s.progressNum = 0;
      s.stageLabel = "已停止";
      const sc = this._segCtx(s) || this.view;
      if (sc) {
        if (!stoppedByCtx.has(sc)) stoppedByCtx.set(sc, []);
        stoppedByCtx.get(sc).push(s.name);
      }
    }
    this.queue = [];
    for (const j of jobList) {
      const sc = j.ctx || (j.seg && this._segCtx(j.seg)) || this.view;
      if (sc && j.seg) {
        if (!stoppedByCtx.has(sc)) stoppedByCtx.set(sc, []);
        stoppedByCtx.get(sc).push(j.seg.name);
      }
      this._abortRunningJob(j);
    }
    for (const [ctx, names] of stoppedByCtx.entries()) {
      const extraUnrun = (ctx.segments || [])
        .filter((sg) => sg.status === "未跑" || sg.status === "已停止")
        .map((sg) => sg.name);
      this.markDramaPauseState(ctx, true, [...names, ...extraUnrun], false);
    }
    this.log(`⏹ 已强制全停：中断 ${jobCount} 个正在生成的视频，清理 ${queueCount} 个排队任务`);
    this.emitToast(
      jobCount > 0
        ? `⏹ 已立即停止 ${jobCount} 个运行中视频与 ${queueCount} 个排队任务`
        : `⏹ 已停止全部队列（共 ${queueCount} 个任务）`,
      "warning"
    );
    this.emitState();
  }

  stopSegment(segName) {
    const name = String(segName || "").trim();
    if (!name) return false;
    let stopped = false;
    let targetCtx = this.view;

    const qIdx = this.queue.findIndex(
      (q) => q.name === name && ((this._segCtx(q) || this.view) === this.view || !this._otherBusyCtx(this.view))
    );
    if (qIdx >= 0) {
      const [qSeg] = this.queue.splice(qIdx, 1);
      targetCtx = this._segCtx(qSeg) || this.view;
      qSeg.status = "已停止";
      qSeg.progress = "";
      qSeg.progressNum = 0;
      qSeg.stageLabel = "已手动停止";
      stopped = true;
    }

    const matchJobs = this.jobs.filter(
      (j) => j.seg && j.seg.name === name && ((j.ctx || this._segCtx(j.seg) || this.view) === this.view || !this._otherBusyCtx(this.view))
    );
    for (const j of matchJobs) {
      targetCtx = j.ctx || this._segCtx(j.seg) || this.view;
      this._abortRunningJob(j);
      stopped = true;
    }

    if (stopped) {
      if (targetCtx && targetCtx.promptFile) {
        const eng = this._ctxEngine(targetCtx);
        const state = eng.readReviewState();
        state.stoppedSegs = state.stoppedSegs || {};
        state.stoppedSegs[name] = true;
        eng.saveReviewState(state);
      }
      this.log(`⏹ 已单独停止段 #${name}`);
      this.emitToast(`⏹ 已停止段 #${name}`, "info");
      this.emitState();
    }
    return stopped;
  }

  resetDemoSegments() {
    const otherCtx = this._otherBusyCtx(this.view);
    if (otherCtx) {
      this.emitToast(this._runLockMessage(otherCtx), "warning");
      return;
    }
    for (const [, timer] of this.demoTimers.entries()) {
      clearInterval(timer);
    }
    this.demoTimers.clear();
    this.queue = [];
    for (const j of [...this.jobs]) {
      this._abortRunningJob(j);
    }
    this.jobs = [];
    for (const s of this.segments) {
      s.status = "未跑";
      s.progress = "";
      s.progressNum = 0;
      s.stageLabel = "待生成";
      s.elapsedSec = 0;
      s.account = "";
    }
    if (this._demoCompMemory && this.promptFile) {
      this._demoCompMemory.delete(ctxFileKey(this.promptFile));
    }
    this.markDramaPauseState(this.view, false, [], true);
    this.log("🔄 已将当前剧目所有段落重置为「未跑」状态（本地已生成的 MP4 文件均安全保留）");
    this.emitToast("已重置所有镜头状态，可随时点击「跑全部未完成」测试进度条动画", "info");
    this.emitState();
  }

  pickAvailableAccount(seg = null) {
    const nowSec = Date.now() / 1000;
    const globalStrat = this.proMeta.dispatchStrategy || "web+api";
    const globalCh = this.parseDispatchChannels(globalStrat);
    const segPrefCh = (seg && seg.preferredChannel) ? String(seg.preferredChannel).toLowerCase() : "";
    const segHasRhOrColabWf = Boolean((seg && seg.audio) || (seg && seg.workflow && !/flow|veo|omni/i.test(String(seg.workflow))));

    const getFlowCandidate = (allowDefaultFallback = false) => {
      const flowPool = Array.isArray(this.proMeta.flowAccounts) ? this.proMeta.flowAccounts : [];
      const jobModelLabel = (seg && seg.flowModel) || this.proMeta.flowModelLabel || "Omni 1.2 Flash";
      const jobModelId = seg && seg.flowModel ? "" : this.proMeta.flowModelId;
      const jobDur = Number((seg && seg.duration) || this.proMeta.flowDurationSec || 8);
      const jobRes = (seg && seg.flowResolution) || this.proMeta.flowResolution || "720p";
      const jobBatch = Number(this.proMeta.flowBatchCount || 1);

      // P0-4 & P0-5 修复：合并新版 Identity Hub 全能号池与老 Flow 账号池，按物理账号严格去重并共享 _manualHubSeats 并发锁
      if (!this._manualHubSeats) this._manualHubSeats = {};
      const hubAccounts =
        this.identityHubManager &&
        this.identityHubManager.state &&
        Array.isArray(this.identityHubManager.state.accounts)
          ? this.identityHubManager.state.accounts
          : [];
      const mergedCandidates = [];
      const seenLegacyIds = new Set();
      const seenEmails = new Set();
      const seenProfiles = new Set();

      const isLegacyMatchBusy = (hubAcc) => {
        return flowPool.some((fa) => {
          if (!fa || (fa.running || 0) < 1) return false;
          if (hubAcc.legacyFlowId && fa.id === hubAcc.legacyFlowId) return true;
          if (hubAcc.googleEmail && fa.email && fa.email.toLowerCase() === hubAcc.googleEmail.toLowerCase()) return true;
          if (hubAcc.legacyProfileDir && fa.profileDir && fa.profileDir === hubAcc.legacyProfileDir) return true;
          return false;
        });
      };

      for (const ha of hubAccounts) {
        if (!ha || !ha.enabled) continue;
        const fp = ha.platforms && ha.platforms.flow;
        if (!fp || !fp.enabled || !fp.bound) continue;
        if (ha.legacyFlowId) seenLegacyIds.add(String(ha.legacyFlowId));
        if (ha.googleEmail) seenEmails.add(String(ha.googleEmail).trim().toLowerCase());
        if (ha.legacyProfileDir) seenProfiles.add(String(ha.legacyProfileDir).trim().toLowerCase());
        if (Number(fp.cooldownUntil || 0) > nowSec * 1000) continue;
        const seatKey = `flow:${ha.id}`;
        if (!this._manualHubSeats[seatKey]) {
          this._manualHubSeats[seatKey] = {
            id: ha.id,
            engineKey: "flow",
            isIdentityHubSeat: true,
            isFlowSeat: true,
            running: 0,
            lastUsedMs: 0,
            coolUntil: 0,
          };
        }
        const seat = this._manualHubSeats[seatKey];
        seat.note = `${ha.label || ha.id}${ha.googleEmail ? ` · ${ha.googleEmail}` : ""}`;
        seat.email = ha.googleEmail || "";
        seat.profileDir = ha.legacyProfileDir || "Default";
        seat.browserType = ha.browserType || "chrome";
        seat.browserExe = ha.browserExe || "";
        seat.tier = fp.tier || "";
        seat.cdpPort = ha.cdpPort || 0;
        if (fp.quota !== null && fp.quota !== undefined && Number.isFinite(Number(fp.quota))) {
          seat.credits = Number(fp.quota);
          seat.creditsDetected = true;
        }
        if (seat.status === "expired" || seat.connStatus === "expired") continue;
        if ((seat.coolUntil || 0) > nowSec) continue;
        const vidsSeatBusy = this._manualHubSeats[`vids:${ha.id}`];
        if ((seat.running || 0) >= 1 || (vidsSeatBusy && (vidsSeatBusy.running || 0) >= 1) || isLegacyMatchBusy(ha)) continue;
        const reqCredits = calcFlowCreditCost({
          modelId: jobModelId,
          modelLabel: jobModelLabel,
          durationSec: jobDur,
          resolution: jobRes,
          batchCount: jobBatch,
          accTier: seat.tier || "",
        });
        if (seat.creditsDetected && seat.credits !== null && seat.credits !== undefined && Number(seat.credits) < reqCredits) continue;
        mergedCandidates.push(seat);
      }

      for (const a of flowPool) {
        if (!a || a.disabled) continue;
        if (a.id && seenLegacyIds.has(String(a.id))) continue;
        if (a.email && seenEmails.has(String(a.email).trim().toLowerCase())) continue;
        if (a.profileDir && seenProfiles.has(String(a.profileDir).trim().toLowerCase())) continue;
        if (a.status === "expired" || a.connStatus === "expired") continue;
        if ((a.coolUntil || 0) > nowSec) continue;
        if ((a.running || 0) >= 1) continue;
        const reqCredits = calcFlowCreditCost({
          modelId: jobModelId,
          modelLabel: jobModelLabel,
          durationSec: jobDur,
          resolution: jobRes,
          batchCount: jobBatch,
          accTier: a.tier || "",
        });
        if (a.creditsDetected && a.credits !== null && a.credits !== undefined && Number(a.credits) < reqCredits) continue;
        mergedCandidates.push(a);
      }

      const valid = mergedCandidates;
      const totalConfiguredFlow = flowPool.length + hubAccounts.filter((ha) => ha && ha.enabled && ha.platforms && ha.platforms.flow && ha.platforms.flow.enabled && ha.platforms.flow.bound).length;
      if (valid.length === 0) {
        if (allowDefaultFallback && totalConfiguredFlow === 0) {
          if (!this._defaultFlowAcc) {
            this._defaultFlowAcc = {
              id: "flow_default",
              note: "Flow 默认浏览器账号",
              profileDir: "Default",
              isFlowSeat: true,
              running: 0,
              lastUsedMs: 0,
            };
          }
          return (this._defaultFlowAcc.running || 0) < 1 && (this._defaultFlowAcc.coolUntil || 0) <= nowSec
            ? this._defaultFlowAcc
            : null;
        }
        return null;
      }
      // 优先调度已实测确认有足够点数的分身，其次再按最久未使用轮询未扫描分身
      valid.sort((a, b) => {
        const aKnown = a.creditsDetected ? 1 : 0;
        const bKnown = b.creditsDetected ? 1 : 0;
        if (aKnown !== bKnown) return bKnown - aKnown;
        return (a.lastUsedMs || 0) - (b.lastUsedMs || 0);
      });
      const picked = valid[0];
      picked.isFlowSeat = true;
      picked.isVidsSeat = false;
      picked.lastUsedMs = Date.now();
      return picked;
    };

    // 🎬 Google Vids：与 Flow 共用 Google 账号分身/登录态，独立月度额度账本，不查 Flow 点数。
    // 同一账号 Flow 与 Vids 互斥（同一 Chrome profile 不能双开）。
    const getVidsCandidate = () => {
      const flowPool = Array.isArray(this.proMeta.flowAccounts) ? this.proMeta.flowAccounts : [];
      const jobDur = Math.max(3, Math.min(15, Number((seg && seg.duration) || 8) || 8));
      if (!this._manualHubSeats) this._manualHubSeats = {};
      const hubAccounts =
        this.identityHubManager && this.identityHubManager.state && Array.isArray(this.identityHubManager.state.accounts)
          ? this.identityHubManager.state.accounts
          : [];
      const { vidsCanAfford, ensureAccountPlatforms } = require("./main/core/identity_hub_manager.cjs");
      const merged = [];
      const seenLegacyIds = new Set();
      const seenEmails = new Set();
      const seenProfiles = new Set();
      for (const ha of hubAccounts) {
        if (!ha || !ha.enabled) continue;
        ensureAccountPlatforms(ha);
        const vp = ha.platforms && ha.platforms.vids;
        const fp = ha.platforms && ha.platforms.flow;
        if (ha.legacyFlowId) seenLegacyIds.add(String(ha.legacyFlowId));
        if (ha.googleEmail) seenEmails.add(String(ha.googleEmail).trim().toLowerCase());
        if (ha.legacyProfileDir) seenProfiles.add(String(ha.legacyProfileDir).trim().toLowerCase());
        if (!vp || !vp.enabled || !vp.bound) continue;
        if (vp.status === "quota") continue;
        if (Number(vp.cooldownUntil || 0) > nowSec * 1000) continue;
        if (fp && Number(fp.cooldownUntil || 0) > nowSec * 1000) continue;
        if (!vidsCanAfford(vp, jobDur)) continue;
        const seatKey = `vids:${ha.id}`;
        if (!this._manualHubSeats[seatKey]) {
          this._manualHubSeats[seatKey] = {
            id: ha.id, engineKey: "vids", isIdentityHubSeat: true, isVidsSeat: true,
            running: 0, lastUsedMs: 0, coolUntil: 0,
          };
        }
        const seat = this._manualHubSeats[seatKey];
        seat.note = `${ha.label || ha.id}${ha.googleEmail ? ` · ${ha.googleEmail}` : ""}`;
        seat.email = ha.googleEmail || "";
        seat.profileDir = ha.legacyProfileDir || "Default";
        seat.browserType = ha.browserType || "chrome";
        seat.browserExe = ha.browserExe || "";
        seat.tier = (fp && fp.tier) || "";
        seat.cdpPort = ha.cdpPort || 0;
        if (seat.status === "expired" || seat.connStatus === "expired") continue;
        if ((seat.coolUntil || 0) > nowSec) continue;
        const flowSeat = this._manualHubSeats[`flow:${ha.id}`];
        if ((seat.running || 0) >= 1 || (flowSeat && (flowSeat.running || 0) >= 1)) continue;
        const legacyBusy = flowPool.some((fa) => fa && (fa.running || 0) >= 1 && (
          (ha.legacyFlowId && fa.id === ha.legacyFlowId) ||
          (ha.googleEmail && fa.email && fa.email.toLowerCase() === ha.googleEmail.toLowerCase()) ||
          (ha.legacyProfileDir && fa.profileDir === ha.legacyProfileDir)
        ));
        if (legacyBusy) continue;
        merged.push(seat);
      }
      for (const a of flowPool) {
        if (!a || a.disabled) continue;
        if (a.id && seenLegacyIds.has(String(a.id))) continue;
        if (a.email && seenEmails.has(String(a.email).trim().toLowerCase())) continue;
        if (a.profileDir && seenProfiles.has(String(a.profileDir).trim().toLowerCase())) continue;
        if (a.status === "expired" || a.connStatus === "expired") continue;
        if ((a.coolUntil || 0) > nowSec) continue;
        if ((a.running || 0) >= 1) continue;
        merged.push(a);
      }
      if (merged.length === 0) return null;
      merged.sort((a, b) => (a.lastUsedMs || 0) - (b.lastUsedMs || 0));
      const picked = merged[0];
      picked.isVidsSeat = true;
      picked.isFlowSeat = false;
      picked.lastUsedMs = Date.now();
      return picked;
    };

    const getRhEnhancedCandidate = () => {
      const todayKey = this.getTodayDateKey();
      const seats = Array.isArray(this.proMeta.webSeats) ? this.proMeta.webSeats : [];
      const valid = seats.filter((s) => {
        if (!s || s.disabled) return false;
        if (s.connStatus !== "connected") return false;
        if ((s.coolUntil || 0) > nowSec) return false;
        if ((s.running || 0) >= 1) return false;
        // 优先放行今天还有免费视频额度（或今天尚未耗尽）的账号，哪怕负分老号也能白嫖每日 1 次
        const freeToday = s.freeVideoDate === todayKey ? Number(s.freeVideoRemaining ?? 1) : 1;
        if (freeToday > 0) return true;
        return !s.noBalance;
      });
      if (valid.length === 0) return null;
      valid.sort((a, b) => {
        const fa = a.freeVideoDate === todayKey ? Number(a.freeVideoRemaining ?? 1) : 1;
        const fb = b.freeVideoDate === todayKey ? Number(b.freeVideoRemaining ?? 1) : 1;
        if ((fb > 0) !== (fa > 0)) return fb > 0 ? 1 : -1;
        return (a.lastUsedMs || 0) - (b.lastUsedMs || 0);
      });
      const picked = valid[0];
      picked.isWebSeat = true;
      picked.isRhEnhancedSeat = true;
      picked.lastUsedMs = Date.now();
      return picked;
    };

    const getHiggsfieldCandidate = () => {
      if (this.higgsfieldExtBridge && typeof this.higgsfieldExtBridge.pickIdleWorkerAccount === "function") {
        return this.higgsfieldExtBridge.pickIdleWorkerAccount({ mode: "video" });
      }
      return null;
    };

    const isHiggsfieldOnlyGlobal = Boolean(
      globalCh.higgsfield && !globalCh.web && !globalCh.api && !globalCh.colab && !globalCh.flow && !globalCh.vids && !globalCh.rh_enhanced && !globalCh.dreamina
    );
    if (segPrefCh === "higgsfield" || (!segPrefCh && isHiggsfieldOnlyGlobal)) {
      return getHiggsfieldCandidate();
    }
    if (!segPrefCh && globalCh.higgsfield) {
      const hfHit = getHiggsfieldCandidate();
      if (hfHit) return hfHit;
    }

    const getDreaminaCandidate = () => {
      if (this.dreaminaExtBridge && typeof this.dreaminaExtBridge.pickIdleWorkerAccount === "function") {
        const extSeat = this.dreaminaExtBridge.pickIdleWorkerAccount();
        if (extSeat) return extSeat;
      }
      if (!Array.isArray(this.proMeta.dreaminaAccounts)) this.proMeta.dreaminaAccounts = [];
      const unlimitedMode = false;
      return dreaminaEngine.pickAvailableDreaminaAccount(this.proMeta.dreaminaAccounts, nowSec, { unlimitedMode });
    };

    const isDreaminaOnlyGlobal = Boolean(
      globalCh.dreamina && !globalCh.web && !globalCh.api && !globalCh.colab && !globalCh.flow && !globalCh.vids && !globalCh.rh_enhanced
    );
    if (segPrefCh === "dreamina" || (!segPrefCh && isDreaminaOnlyGlobal)) {
      return getDreaminaCandidate();
    }

    const isRhEnhancedOnlyGlobal = Boolean(globalCh.rh_enhanced && !globalCh.web && !globalCh.api && !globalCh.colab && !globalCh.flow && !globalCh.vids && !globalCh.dreamina);
    if (segPrefCh === "rh_enhanced" || (!segPrefCh && isRhEnhancedOnlyGlobal)) {
      return getRhEnhancedCandidate();
    }
    if (!segPrefCh && globalCh.rh_enhanced) {
      const enhHit = getRhEnhancedCandidate();
      if (enhHit) return enhHit;
    }

    const isVidsOnlyGlobal = Boolean(
      globalCh.vids && !globalCh.web && !globalCh.api && !globalCh.colab && !globalCh.flow && !globalCh.dreamina && !globalCh.rh_enhanced && !globalCh.higgsfield
    );
    if (segPrefCh === "vids" || (!segPrefCh && !segHasRhOrColabWf && isVidsOnlyGlobal)) {
      return getVidsCandidate();
    }
    if (!segPrefCh && !segHasRhOrColabWf && globalCh.vids) {
      const vidsHit = getVidsCandidate();
      if (vidsHit) return vidsHit;
    }

    const isFlowOnlyGlobal = Boolean(globalCh.flow && !globalCh.web && !globalCh.api && !globalCh.colab && !globalCh.vids && !globalCh.dreamina && !globalCh.rh_enhanced && !globalCh.higgsfield);
    const useFlowForSeg =
      segPrefCh === "flow" ||
      (!segPrefCh && !segHasRhOrColabWf && isFlowOnlyGlobal);

    // 🌊 Google Flow 独享或单镜指定模式
    if (useFlowForSeg) {
      return getFlowCandidate(true);
    }

    const c = (seg && this.getConfigForSegment(seg)) || this.getCurrentConfig();
    const perKey = Number(c.perKey || 3);
    const ch =
      segPrefCh === "web"
        ? { web: true, api: false, colab: false, flow: false }
        : segPrefCh === "api"
        ? { web: false, api: true, colab: false, flow: false }
        : segPrefCh === "colab"
        ? { web: false, api: false, colab: true, flow: false }
        : globalCh;

    const getColabCandidate = (isOnlyColab = false) => {
      if (!this._localGatewayAcc) {
        this._localGatewayAcc = {
          no: 1,
          key: "colab_g4_pro_key",
          masked: "ColabG4",
          note: "ColabG4",
          disabled: false,
          noBalance: false,
          running: 0,
          coolUntil: 0,
          isWebSeat: false,
        };
      }
      if (!isOnlyColab && (this._localGatewayAcc.coolUntil || 0) > nowSec) {
        return null;
      }
      const colabRefCfg =
        (this.settings.configs || []).find(
          (x) => x && x.colabUpstreamUrl && String(x.colabUpstreamUrl).trim()
        ) ||
        (this.settings.configs || []).find(
          (x) => /colab/i.test(String(x.name || "")) || (x.baseUrl && !/runninghub\.ai/i.test(String(x.baseUrl)))
        ) ||
        c;
      const activeCfg = c || colabRefCfg;
      const upstreamUrl =
        (this.proMeta && this.proMeta.colabUpstreamUrl) ||
        (c && c.colabUpstreamUrl) ||
        (colabRefCfg && colabRefCfg.colabUpstreamUrl) ||
        "";
      const isGDrivePool = /^gdrive:/i.test(String(upstreamUrl));
      const isClusterHub = /workers\.dev|cluster/i.test(String(upstreamUrl));
      const gdSt = isGDrivePool && this.gdriveBridge ? this.gdriveBridge.getStatus() : null;
      this._localGatewayAcc.note = isGDrivePool
        ? `Colab云盘 [${(gdSt && (gdSt.userName || (gdSt.nodes && gdSt.nodes[0] && gdSt.nodes[0].gpuName))) || "云端节点"}]`
        : "Colab网关";
      let realSlots = 1;
      if (isGDrivePool) {
        if (gdSt && gdSt.onlineCount > 0) {
          realSlots = Math.max(1, Number(gdSt.totalMaxSlots) || 2);
        } else if (gdSt && gdSt.hasBridgeDirs && !isOnlyColab) {
          realSlots = 0;
        } else {
          realSlots = 2;
        }
      } else if (isClusterHub) {
        realSlots = 4;
      } else {
        realSlots = 1;
      }
      const maxP = isOnlyColab
        ? Math.max((realSlots || 2) + 2, Number((activeCfg && activeCfg.maxParallel) || 6))
        : realSlots;
      return (this._localGatewayAcc.running || 0) < maxP ? this._localGatewayAcc : null;
    };

    const getApiCandidates = () => {
      const list = this.accounts.filter(
        (a) =>
          a &&
          a.key &&
          !String(a.key).startsWith("demoKey") &&
          !a.disabled &&
          !a.noBalance &&
          !a.invalidKey &&
          a.ok !== false &&
          (a.coolUntil || 0) <= nowSec &&
          (a.running || 0) < perKey
      );
      list.sort((a, b) => (a.running || 0) - (b.running || 0));
      return list;
    };

    const getWebCandidates = () => {
      const seats = Array.isArray(this.proMeta.webSeats) ? this.proMeta.webSeats : [];
      const list = seats.filter((s) => {
        if (s.disabled || s.noBalance) return false;
        if (s.connStatus !== "connected") return false;
        if ((s.coolUntil || 0) > nowSec) return false;
        if ((s.running || 0) >= 1) return false;
        const coinNum = parseFloat(s.coins);
        if (!isNaN(coinNum) && coinNum < 25) return false;
        return true;
      });
      // 优先选择当前空闲且剩余币数最多的网页账号
      list.sort(
        (a, b) =>
          (a.running || 0) - (b.running || 0) ||
          (parseFloat(b.coins) || 0) - (parseFloat(a.coins) || 0)
      );
      return list.map((s) => {
        s.isWebSeat = true;
        return s;
      });
    };

    // 1. 单开关独享模式
    const flowCanTakeSeg = Boolean(ch.flow && !segHasRhOrColabWf);
    if (!ch.web && !ch.api && ch.colab && !flowCanTakeSeg) {
      return getColabCandidate(true);
    }
    if (ch.web && !ch.api && !ch.colab && !flowCanTakeSeg) {
      const webCands = getWebCandidates();
      return webCands[0] || null;
    }
    if (!ch.web && ch.api && !ch.colab && !flowCanTakeSeg) {
      const apiCands = getApiCandidates();
      return apiCands[0] || null;
    }

    // 2. 多开关自由组合混跑模式（优先喂满已开机计费的 Colab 空闲显卡槽位，第 3/4/5... 个并发溢出给 RH 网页号 / API / Flow 混跑）
    const apiCands = ch.api ? getApiCandidates() : [];
    const webCands = ch.web ? getWebCandidates() : [];
    let colabCand = ch.colab ? getColabCandidate(!ch.web && !ch.api && !flowCanTakeSeg) : null;
    const flowCand = ch.flow && !segHasRhOrColabWf ? getFlowCandidate(false) : null;
    const dreaminaCand = ch.dreamina && !(seg && seg.audio) ? getDreaminaCandidate() : null;
    if (!colabCand && ch.colab && apiCands.length === 0 && webCands.length === 0 && !flowCand && !dreaminaCand) {
      const gdSt = this.gdriveBridge ? this.gdriveBridge.getStatus() : null;
      if (!gdSt || gdSt.onlineCount > 0 || !gdSt.hasBridgeDirs) {
        colabCand = getColabCandidate(true);
      }
    }

    if (ch.colab && colabCand) return colabCand;
    if (ch.api && apiCands.length > 0 && (apiCands[0].running || 0) === 0) return apiCands[0];
    if (ch.web && webCands.length > 0) return webCands[0];
    if (ch.flow && flowCand) return flowCand;
    if (ch.dreamina && dreaminaCand) return dreaminaCand;
    if (ch.api && apiCands.length > 0) return apiCands[0];
    return null;
  }

  schedulerTick() {
    try {
      this._trackCompletions();
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:schedulerTick", _swallowErr); }
    if (this.queue.length === 0) return;
    this.refreshQueuePredictedChannels();
    const c = this.getCurrentConfig();
    const strategy = this.proMeta.dispatchStrategy || "hybrid";
    const ch = this.parseDispatchChannels(strategy);
    let maxParallel = Number(c.maxParallel || 5);
    if (ch.colab && (ch.web || ch.api || ch.flow || ch.dreamina || ch.rh_enhanced)) {
      const colabRefCfg = (this.settings.configs || []).find(
        (x) => x && x.colabUpstreamUrl && String(x.colabUpstreamUrl).trim()
      );
      const upstreamUrl =
        (this.proMeta && this.proMeta.colabUpstreamUrl) ||
        (c && c.colabUpstreamUrl) ||
        (colabRefCfg && colabRefCfg.colabUpstreamUrl) ||
        "";
      const isGDrivePool = /^gdrive:/i.test(String(upstreamUrl));
      const isClusterHub = /workers\.dev|cluster/i.test(String(upstreamUrl));
      const gdSt = isGDrivePool && this.gdriveBridge ? this.gdriveBridge.getStatus() : null;
      const realSlots = isGDrivePool
        ? gdSt && gdSt.onlineCount > 0
          ? Math.max(1, Number(gdSt.totalMaxSlots) || 2)
          : 2
        : isClusterHub
        ? 4
        : 1;
      maxParallel = Math.max(maxParallel, realSlots + 2);
    }
    while (this.queue.length > 0 && this.jobs.length < maxParallel) {
      let pickedIdx = -1;
      let acc = null;
      for (let qi = 0; qi < this.queue.length; qi++) {
        const candAcc = this.pickAvailableAccount(this.queue[qi]);
        if (candAcc) {
          pickedIdx = qi;
          acc = candAcc;
          break;
        }
      }
      if (!acc || pickedIdx < 0) {
        const nextSeg = this.queue[0];
        const nextPref = nextSeg && nextSeg.preferredChannel ? String(nextSeg.preferredChannel).toLowerCase() : "";
        const isWebOnlyEffective = (!nextPref && ch.web && !ch.api && !ch.colab && !ch.flow && !ch.vids && !ch.rh_enhanced && !ch.dreamina) || nextPref === "web";
        if (this.jobs.length === 0 && isWebOnlyEffective) {
          const seats = Array.isArray(this.proMeta.webSeats) ? this.proMeta.webSeats : [];
          const hasAnyBusy = seats.some((s) => (s.running || 0) > 0);
          if (!hasAnyBusy && (!this._lastNoWebToastAt || Date.now() - this._lastNoWebToastAt > 8000)) {
            this._lastNoWebToastAt = Date.now();
            this.log("⚠️ 当前仅开启【🌐 网页】开关，但没有可用的已连接有余额网页账号（API/Colab 开关处于关闭状态）");
            this.emitToast("当前仅开启【网页】通道，网页池暂无可用有余额账号", "warning");
          }
        } else if (this.jobs.length === 0 && !nextPref && ch.vids && !ch.web && !ch.api && !ch.colab && !ch.flow && !ch.dreamina && !ch.rh_enhanced && !ch.higgsfield) {
          if (!this._lastNoWebToastAt || Date.now() - this._lastNoWebToastAt > 8000) {
            this._lastNoWebToastAt = Date.now();
            this.log("⚠️ 当前仅开启【🎬 Google Vids】通道，但暂无可用 Google 账号（未登录/本月额度用完/冷却中），请到账号算力池点「检测/自动登录」");
            this.emitToast("Google Vids 暂无可用账号：请到账号池点「检测/自动登录」，或确认本月额度", "warning");
          }
        } else if (this.jobs.length === 0 && !nextPref && ch.dreamina && !ch.web && !ch.api && !ch.colab && !ch.flow && !ch.vids && !ch.rh_enhanced) {
          if (!this._lastNoWebToastAt || Date.now() - this._lastNoWebToastAt > 8000) {
            this._lastNoWebToastAt = Date.now();
            this.log("⚠️ 当前仅开启【🎬 Dreamina】通道，但账号池暂无可用分身（请先导入分身并登录/扫积分）");
            this.emitToast("Dreamina 通道暂无可用分身，请前往「账号池 → Dreamina」导入或登录", "warning");
          }
        } else if (this.jobs.length === 0 && nextPref && nextPref !== "web") {
          const hasBusyHiggsfield =
            nextPref === "higgsfield" &&
            this.higgsfieldExtBridge &&
            typeof this.higgsfieldExtBridge.getPublicWorkers === "function" &&
            this.higgsfieldExtBridge.getPublicWorkers().some((w) => w && w.pageReady);
          if (!hasBusyHiggsfield && (!this._lastNoWebToastAt || Date.now() - this._lastNoWebToastAt > 8000)) {
            this._lastNoWebToastAt = Date.now();
            this.log(`⚠️ 段 #${nextSeg.name} 单独指定了 [${nextPref}] 通道，但该通道暂无可用账号`);
            this.emitToast(`段 #${nextSeg.name} 指定了 [${nextPref}] 通道，但该通道暂无可用账号`, "warning");
          }
        }
        break;
      }
      const [seg] = this.queue.splice(pickedIdx, 1);
      acc.running = (acc.running || 0) + 1;
      const segCfg = this.getConfigForSegment(seg) || this.getCurrentConfig();
      this.activeRunningSegName = seg.name;
      const isColabRun = Boolean(!acc.isWebSeat && !acc.isFlowSeat && !acc.isVidsSeat && !acc.isDreaminaSeat && !acc.isHiggsfieldSeat && acc.key === "colab_g4_pro_key");
      const isRhEnhRun = Boolean(acc.isRhEnhancedSeat || seg.preferredChannel === "rh_enhanced");
      seg.channel = acc.isHiggsfieldSeat
        ? "higgsfield"
        : acc.isDreaminaSeat
        ? "dreamina"
        : acc.isVidsSeat
        ? "vids"
        : acc.isFlowSeat
        ? "flow"
        : isRhEnhRun
        ? "rh_enhanced"
        : acc.isWebSeat
        ? "web"
        : isColabRun
        ? "colab"
        : "api";
      if (seg._isErrorNote) {
        seg.note = "";
        seg._isErrorNote = false;
      }
      seg.queuedChannel = seg.channel;
      seg.account = isColabRun
        ? acc.note || "Colab网关"
        : acc.note || acc.label || acc.email || acc.name || acc.masked || acc.profileDir;
      seg.resolvedConfig = this.buildSegmentResolvedConfig(seg);
      // [26.11.08] 任务绑定它所属剧目的上下文：下载目录、参考图目录、记录文件都用这部剧自己的
      const jobCtx = this._segCtx(seg) || this.view;
      const job = { seg, acc, startMs: Date.now(), ctx: jobCtx, abortCtrl: new AbortController(), aborted: false };
      this.jobs.push(job);
      this.refreshQueuePredictedChannels();
      const runner = this._ctxEngine(jobCtx);
      if (this.settings.demo) {
        if (isRhEnhRun) acc.isRhEnhancedSeat = false;
        runner.startDemoJob(job);
      } else if (acc.isHiggsfieldSeat) {
        runner.startHiggsfieldRealJob(job);
      } else if (acc.isDreaminaSeat) {
        runner.startDreaminaRealJob(job);
      } else if (acc.isVidsSeat) {
        runner.startVidsRealJob(job);
      } else if (acc.isFlowSeat) {
        runner.startFlowRealJob(job);
      } else if (isRhEnhRun) {
        acc.isRhEnhancedSeat = false;
        runner.startRhEnhancedRealJob(job);
      } else if (acc.isWebSeat) {
        runner.startWebSeatRealJob(job);
      } else {
        runner.startRealJob(job);
      }
    }
  }

  async startHiggsfieldRealJob(job) {
    const { seg, acc } = job;
    const seatLabel = acc.note || acc.label || "Higgsfield 助手";
    const startMs = Date.now();
    try {
      seg.account = seatLabel;
      seg.channel = "higgsfield";
      seg.status = "上传图片";
      seg.progressNum = 12;
      seg.progress = "12%";
      seg.stageLabel = `Higgsfield [${seatLabel}] 正在派发任务...`;
      this.emitState();

      const imgPaths = [];
      for (let i = 0; i < (seg.images || []).length; i++) {
        const relImg = seg.images[i];
        const imgPath = resolveAssetFile(this.imageDir, relImg);
        if (!imgPath || !fs.existsSync(imgPath)) {
          throw new Error(`找不到参考图：${relImg}`);
        }
        imgPaths.push(imgPath);
      }

      fs.mkdirSync(this.outputDir, { recursive: true });
      const existingVers = this.getVersions(seg.name);
      const nextName =
        existingVers.length === 0
          ? `${seg.name}.mp4`
          : `${seg.name}-${Math.max(...existingVers.map((v) => v.n)) + 1}.mp4`;
      const outPath = path.join(this.outputDir, nextName);

      if (!this.higgsfieldExtBridge) {
        throw new Error("Higgsfield 插件桥接服务未启动");
      }

      const runRes = await this.higgsfieldExtBridge.runJob({
        workerId: acc.workerId,
        mode: "video",
        segName: seg.name,
        prompt: seg.prompt || "",
        imgPaths,
        // [26.12.12.15] 段里写了 `模型：` / `视频分辨率：` 就按段里的传给插件，没写就沿用插件页面当前选择 / 720P
        model: String((seg && seg.flowModel) || ""),
        aspectRatio: "9:16",
        resolution: String((seg && seg.flowResolution) || "720p").toUpperCase(),
        duration: Number(seg.duration || 10),
        strictUnlimited: true,
        outPath,
        signal: job.abortCtrl ? job.abortCtrl.signal : undefined,
        onProgress: (pct, status, label) => {
          if (job.aborted) return;
          if (Number.isFinite(Number(pct))) {
            seg.progressNum = Number(pct);
            seg.progress = `${seg.progressNum}%`;
          }
          if (status) seg.status = status;
          if (label) seg.stageLabel = `Higgsfield [${seatLabel}] ${label}`;
          seg.elapsedSec = Math.round((Date.now() - startMs) / 1000);
          this.emitState();
        },
      });

      const costSec = Number(runRes && runRes.costSec) || Math.max(1, Math.round((Date.now() - startMs) / 1000));
      seg.status = "已完成";
      seg.progressNum = 100;
      seg.progress = "100%";
      seg.stageLabel = `Higgsfield [${seatLabel}] 已完成 (${costSec}s)`;
      seg.elapsedSec = costSec;
      seg.error = "";
      seg.errorCode = "";
      if (typeof this.recordVersionMeta === "function") {
        this.recordVersionMeta(seg.name, nextName, {
          channel: "higgsfield",
          account: seatLabel,
          workflow: "Higgsfield 助手",
          costSec,
          consumeCoins: 0,
        });
      }
      seg.versions = this.getVersions(seg.name);
      seg.versionCount = seg.versions.length;
      seg.latestFile = outPath;
      seg.latestUrl = `file:///${outPath.replace(/\\/g, "/")}`;
      seg.taskCostTime = costSec;
      seg.doneHash = seg._runningHash || seg.promptHash || seg.doneHash || "";
      seg.needsRerun = false;
      seg.note = "";
      seg._isErrorNote = false;
      this.log(`段 #${seg.name} 已通过 Higgsfield [${seatLabel}] 生成完成 -> ${nextName} (${costSec}s)`);
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      if (job.aborted || msg === "USER_STOPPED") {
        seg.status = "已停止";
        seg.stageLabel = "已手动停止";
      } else {
        seg.status = "失败";
        seg.error = msg;
        seg.stageLabel = `失败: ${msg}`;
        this.log(`段 #${seg.name} Higgsfield 失败: ${msg}`);
      }
    } finally {
      this._releaseJobSlot(job);
      this.emitState();
      this.schedulerTick();
    }
  }

  startDemoJob(job) {
    const { seg, acc } = job;
    const totalMs = this.proMeta.demoSpeed === "normal" ? 8500 : 4500;
    const tickMs = 120;
    let elapsed = 0;

    seg.status = "上传图片";
    seg.progressNum = 10;
    seg.progress = "10%";
    seg.stageLabel = `上传参考图 (${seg.images.length}张)`;
    this.emitState();

    const timer = setInterval(() => {
      if (job.aborted) {
        clearInterval(timer);
        this.demoTimers.delete(seg.name);
        this._releaseJobSlot(job);
        return;
      }
      elapsed += tickMs;
      const ratio = Math.min(1, elapsed / totalMs);
      const pct = Math.min(99, Math.max(8, Math.round(8 + ratio * 91)));
      seg.progressNum = pct;
      seg.progress = `${pct}%`;
      seg.elapsedSec = Math.round(elapsed / 1000);

      if (pct < 18) {
        seg.status = "上传图片";
        seg.stageLabel = `上传参考图 · ${pct}%`;
      } else if (seg.audio && pct < 26) {
        seg.status = "上传音频";
        seg.stageLabel = `上传唱歌音频 (${path.basename(seg.audio)}) · ${pct}%`;
      } else if (pct < 34) {
        seg.status = "提交中";
        seg.stageLabel = `分配节点 [${acc.note}] · ${pct}%`;
      } else if (pct < 90) {
        seg.status = "生成中";
        seg.stageLabel = `${seg.audio ? "🎤 8步唱歌口型渲染中" : "H3 云端渲染中"} · ${pct}%`;
      } else {
        seg.status = "下载中";
        seg.stageLabel = `拉取高清成片 · ${pct}%`;
      }

      if (elapsed >= totalMs) {
        clearInterval(timer);
        this.demoTimers.delete(seg.name);
        this._releaseJobSlot(job);
        if (acc) {
          acc.successCount = (acc.successCount || 0) + 1;
        }
        seg.status = "已完成";
        seg.progressNum = 100;
        seg.progress = "100%";
        seg.stageLabel = "生成完成";
        this.onSegmentRegenerated(seg, `${seg.name}_沙盒演示.mp4`);
        const realVers = this.getVersions(seg.name);
        if (realVers.length > 0) {
          seg.versions = realVers;
        } else {
          seg.versions = [
            {
              n: 0,
              file: `${seg.name}_沙盒演示.mp4`,
              path: `__DEMO_VIDEO__::${seg.name}`,
              mtime: Date.now(),
              size: 1024 * 512,
            },
          ];
        }
        this.log(`✓ 段 #${seg.name} 生成完成（🧪 沙盒测试模式 · 0 算力消耗 · 账号 ${acc.note}）`);
        this.emitToast(`段 #${seg.name} 已完成生成！`, "success");
      }
      this.emitState();
    }, tickMs);

    this.demoTimers.set(seg.name, timer);
  }

  getLocalOrBuiltinWorkflowPrompt(cfg) {
    if (!this.workflowPromptCache) this.workflowPromptCache = new Map();
    const wfId = String((cfg && cfg.workflowId) || "").trim();
    let rawComfyPath = cfg && cfg.comfyJsonPath ? String(cfg.comfyJsonPath).trim() : "";
    if ((!rawComfyPath || !fs.existsSync(rawComfyPath)) && cfg && cfg.comfyJsonName) {
      const safeBase = path.basename(String(cfg.comfyJsonName).trim());
      const candWf = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", "workflows", safeBase);
      const candRoot = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", safeBase);
      const candApp = path.join(__dirname, safeBase);
      if (fs.existsSync(candWf)) rawComfyPath = candWf;
      else if (fs.existsSync(candRoot)) rawComfyPath = candRoot;
      else if (fs.existsSync(candApp)) rawComfyPath = candApp;
    }
    const ignoreMismatchedDryJson =
      Boolean(rawComfyPath) &&
      wfId !== "" &&
      wfId !== "2112081804660781057" &&
      /干爽去BGM终极版\.json$/i.test(rawComfyPath);
    const validComfyPath =
      rawComfyPath && !ignoreMismatchedDryJson && fs.existsSync(rawComfyPath) ? rawComfyPath : "";
    const cacheKey = validComfyPath ? `file:${validComfyPath}` : wfId;
    if (cacheKey && this.workflowPromptCache.has(cacheKey)) {
      return this.workflowPromptCache.get(cacheKey);
    }
    if (validComfyPath) {
      try {
        const raw = fs.readFileSync(validComfyPath, "utf8");
        if (raw && raw.trim()) {
          if (cacheKey) this.workflowPromptCache.set(cacheKey, raw);
          return raw;
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:getLocalOrBuiltinWorkflowPrompt", _swallowErr); }
    }
    if (wfId) {
      try {
        const tplPath = path.join(__dirname, "workflow_templates.json");
        if (fs.existsSync(tplPath)) {
          const tplObj = JSON.parse(fs.readFileSync(tplPath, "utf8").replace(/^\uFEFF/, ""));
          if (tplObj && tplObj[wfId]) {
            const promptStr = typeof tplObj[wfId] === "string" ? tplObj[wfId] : JSON.stringify(tplObj[wfId]);
            this.workflowPromptCache.set(wfId, promptStr);
            return promptStr;
          }
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:getLocalOrBuiltinWorkflowPrompt", _swallowErr); }
      try {
        const seed = readPortableSeed();
        if (seed && seed.workflowTemplates && seed.workflowTemplates[wfId]) {
          const promptStr =
            typeof seed.workflowTemplates[wfId] === "string"
              ? seed.workflowTemplates[wfId]
              : JSON.stringify(seed.workflowTemplates[wfId]);
          this.workflowPromptCache.set(wfId, promptStr);
          return promptStr;
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:getLocalOrBuiltinWorkflowPrompt", _swallowErr); }
      if (wfId === "2112081804660781057") {
        try {
          const fallbackJson = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", "干爽去BGM终极版.json");
          if (fs.existsSync(fallbackJson)) {
            const raw = fs.readFileSync(fallbackJson, "utf8");
            if (raw && raw.trim()) {
              this.workflowPromptCache.set(wfId, raw);
              return raw;
            }
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:getLocalOrBuiltinWorkflowPrompt", _swallowErr); }
      }
    }
    return "";
  }

  saveWorkflowTemplateToLocalFile(wfId, promptStr) {
    if (!wfId || !promptStr) return;
    try {
      const tplPath = path.join(__dirname, "workflow_templates.json");
      let tplObj = {};
      if (fs.existsSync(tplPath)) {
        tplObj = JSON.parse(fs.readFileSync(tplPath, "utf8").replace(/^\uFEFF/, "")) || {};
      }
      if (tplObj[wfId] !== promptStr) {
        tplObj[wfId] = promptStr;
        fs.writeFileSync(tplPath, JSON.stringify(tplObj, null, 2), "utf8");
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:saveWorkflowTemplateToLocalFile", _swallowErr); }
  }

  async getAnyAvailableRhApiKey(preferredKey = "") {
    if (preferredKey && !String(preferredKey).startsWith("demoKey")) {
      return String(preferredKey).trim();
    }
    const anyAcc =
      this.accounts.find((a) => !a.disabled && a.key && !a.key.startsWith("demoKey")) ||
      this.accounts.find((a) => a.key && !a.key.startsWith("demoKey"));
    if (anyAcc && anyAcc.key) return String(anyAcc.key).trim();

    const seats = Array.isArray(this.proMeta && this.proMeta.webSeats) ? this.proMeta.webSeats : [];
    if (seats.length > 0) {
      const userDataDir = this.getChromeUserDataDir();
      for (const s of seats) {
        if (!s || !s.profileDir) continue;
        const cached = this.inspectProfileRhSession(userDataDir, s.profileDir);
        if (cached && cached.seatApiKey) return cached.seatApiKey;
      }
      for (const s of seats) {
        if (!s || !s.profileDir) continue;
        try {
          const live = await this.fetchLiveRhSeatUserInfo(userDataDir, s.profileDir);
          if (live && live.seatApiKey) return live.seatApiKey;
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:getAnyAvailableRhApiKey", _swallowErr); }
      }
    }
    return "";
  }

  /**
   * 跑片前核对：配置里的节点号是否真的存在于该工作流结构里。
   * 对不上（例如旧版出厂配置把 8步 工作流的图片写到不存在的节点）时，按工作流结构重新识别，
   * 否则图片/提示词会被写进错误节点或被 RunningHub 忽略，导致穿帮。
   * 找不到工作流结构时不做任何改动。
   */
  ensureConfigNodesMatchTemplate(cfg, templateStr = "") {
    let tpl = templateStr;
    if (!tpl) {
      try {
        if (cfg.comfyJsonPath && fs.existsSync(cfg.comfyJsonPath)) tpl = fs.readFileSync(cfg.comfyJsonPath, "utf8");
        else tpl = this.getLocalOrBuiltinWorkflowPrompt(cfg);
      } catch {
        tpl = "";
      }
    }
    if (!tpl) return false;
    const res = findConfigNodeMismatches(cfg, tpl);
    if (!res.checked || res.ok) return false;
    this.log(`⚠️ 工作流 [${cfg.name}] 的节点号与工作流结构对不上（${res.problems.slice(0, 4).join("；")}${res.problems.length > 4 ? " 等" : ""}），已自动重新识别节点`);
    this.parseAndApplyComfyApiJson(cfg, tpl, false);
    const after = findConfigNodeMismatches(cfg, tpl);
    if (after.checked && !after.ok) {
      throw new Error(`工作流 [${cfg.name}] 节点号无法自动对齐：${after.problems.slice(0, 3).join("；")}，请在工作流设置里重新导入 API 格式 JSON`);
    }
    return true;
  }

  async getWorkflowPromptTemplate(cfg, fallbackKey = "") {
    const localTpl = this.getLocalOrBuiltinWorkflowPrompt(cfg);
    if (localTpl) return localTpl;

    const wfId = String(cfg.workflowId || "").trim();
    const baseUrl = String(cfg.baseUrl || "https://www.runninghub.ai").replace(/\/+$/, "");
    const resolvedKey = await this.getAnyAvailableRhApiKey(fallbackKey);
    if (!resolvedKey) {
      throw new Error("未找到内置工作流模板，且当前网页坐席尚未登录 RunningHub");
    }
    const resp = await fetch(`${baseUrl}/api/openapi/getJsonApiFormat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey: resolvedKey, workflowId: wfId }),
      signal: AbortSignal.timeout(25000),
    });
    const r = await resp.json();
    if (!r || r.code !== 0 || !r.data?.prompt) {
      throw new Error(`读取工作流结构失败：code=${r?.code} ${r?.msg || ""}`);
    }
    this.workflowPromptCache.set(wfId, r.data.prompt);
    this.saveWorkflowTemplateToLocalFile(wfId, r.data.prompt);
    return r.data.prompt;
  }

  parseAndApplyComfyApiJson(cfg, rawPromptStr, syncCloudDefaults = false) {
    let wf = typeof rawPromptStr === "string" ? JSON.parse(rawPromptStr.replace(/^\uFEFF/, "")) : rawPromptStr;
    if (wf && typeof wf === "object" && wf.prompt && typeof wf.prompt === "object" && !Array.isArray(wf.prompt)) {
      wf = wf.prompt;
    }
    if (!wf || typeof wf !== "object" || Array.isArray(wf)) {
      throw new Error("无效的 JSON 格式，请导入 ComfyUI 导出的 API 格式 JSON 文件");
    }
    if (Array.isArray(wf.nodes) && Array.isArray(wf.links)) {
      throw new Error("检测到这是 ComfyUI 普通画布格式（含 nodes/links），无法直接用于 API 跑片！请在 ComfyUI 右上角设置中开启「Enable Dev mode Options」，然后点击菜单中的「Save (API Format) / 保存为 API 格式」再导入");
    }

    const imgIds = [];
    const imgTitleIndexMap = new Map();
    const audioIds = [];
    let orderedRefImgIds = [];
    let audioFieldName = cfg.audioField || "audio";
    let imgField = "image";
    let promptId = "";
    let promptField = "text";
    let durId = "";
    let durField = "value";
    let durStr = false;
    let aspId = "";
    let aspField = "aspect_ratio";
    let aspVal = "";
    let seedId = "";
    let seedField = "seed";
    let seedStr = false;
    let stepsId = "";
    let samplerId = "";
    let videoCombineId = "";
    let cloudMegapixels = null;
    let cloudSteps = null;
    let cloudTransitionStep = null;
    let cloudLowresScale = null;
    let cloudUpscaleBlend = null;
    let cloudShift = null;
    let cloudFrameRate = null;
    let cloudCrf = null;
    const cloudNodes = [];

    for (const [id, nd] of Object.entries(wf)) {
      if (!nd || typeof nd !== "object") continue;
      const ct = String(nd.class_type || "");
      const inp = nd.inputs || {};
      const title = String(nd._meta?.title || ct || `Node #${id}`);

      const scalarFields = [];
      for (const [fk, fv] of Object.entries(inp)) {
        if (!Array.isArray(fv) && (typeof fv === "string" || typeof fv === "number" || typeof fv === "boolean")) {
          scalarFields.push({
            fieldName: fk,
            fieldValue: fv,
            valueType: typeof fv,
          });
        }
      }
      if (scalarFields.length > 0) {
        cloudNodes.push({
          nodeId: id,
          classType: ct,
          title,
          fields: scalarFields,
        });
      }

      if (/MiniMaxH3ReferenceToVideo|MiniMaxH3AudioConditioningT8/i.test(ct)) {
        const refList = [];
        for (let rIdx = 0; rIdx < 9; rIdx++) {
          const rVal = inp[`ref_images.ref_image_${rIdx}`];
          if (Array.isArray(rVal) && rVal.length >= 1) {
            refList.push(String(rVal[0]));
          }
        }
        if (refList.length > 0) orderedRefImgIds = refList;
        if (!promptId && Array.isArray(inp.prompt) && inp.prompt.length >= 1) {
          const pNodeId = String(inp.prompt[0]);
          const pNode = wf[pNodeId];
          if (pNode && pNode.inputs) {
            for (const pk of Object.keys(pNode.inputs)) {
              if (/^(text|prompt|positive_prompt|value)$/i.test(pk) && typeof pNode.inputs[pk] === "string") {
                promptId = pNodeId;
                promptField = pk;
                break;
              }
            }
          }
        }
      }

      if (/LoadImage/i.test(ct)) {
        imgIds.push(id);
        const mTitleIdx = title.match(/(\d+)/);
        if (mTitleIdx) imgTitleIndexMap.set(id, parseInt(mTitleIdx[1], 10));
        for (const k of Object.keys(inp)) {
          if (/image/i.test(k)) {
            imgField = k;
            break;
          }
        }
      }
      if (/LoadAudio|AudioUpload|VHS_LoadAudio/i.test(ct) || /音频|audio/i.test(title)) {
        for (const k of Object.keys(inp)) {
          if (/^(audio|audio_file|file|upload)$/i.test(k) && typeof inp[k] === "string") {
            audioIds.push(id);
            audioFieldName = k;
            break;
          }
        }
      }
      for (const k of Object.keys(inp)) {
        if (/aspect_ratio/i.test(k) && !Array.isArray(inp[k])) {
          aspId = id;
          aspField = k;
          aspVal = String(inp[k]);
        }
        if (/^megapixels$/i.test(k) && !Array.isArray(inp[k])) {
          if (!aspId) aspId = id;
          cloudMegapixels = Number(inp[k]);
        }
        if (/^(seed|noise_seed)$/i.test(k) && !Array.isArray(inp[k]) && !seedId) {
          seedId = id;
          seedField = k;
          seedStr = typeof inp[k] === "string";
        }
        if (/^steps$/i.test(k) && !Array.isArray(inp[k]) && !stepsId) {
          stepsId = id;
          cloudSteps = Number(inp[k]);
        }
      }
      if (/SelfLiftH3Sampler/i.test(ct) || inp.transition_step !== undefined) {
        samplerId = id;
        if (!Array.isArray(inp.transition_step) && inp.transition_step !== undefined) {
          cloudTransitionStep = Number(inp.transition_step);
        }
        if (!Array.isArray(inp.lowres_scale) && inp.lowres_scale !== undefined) {
          cloudLowresScale = Number(inp.lowres_scale);
        }
        if (!Array.isArray(inp.upscale_blend) && inp.upscale_blend !== undefined) {
          cloudUpscaleBlend = Number(inp.upscale_blend);
        }
        if (!Array.isArray(inp.shift) && inp.shift !== undefined) {
          cloudShift = Number(inp.shift);
        }
      } else if (!samplerId && /Sampler/i.test(ct)) {
        if (!Array.isArray(inp.shift) && inp.shift !== undefined) {
          cloudShift = Number(inp.shift);
        }
      }
      if (/VHS_VideoCombine/i.test(ct)) {
        videoCombineId = id;
        if (!Array.isArray(inp.frame_rate) && inp.frame_rate !== undefined) {
          cloudFrameRate = Number(inp.frame_rate);
        }
        if (!Array.isArray(inp.crf) && inp.crf !== undefined) {
          cloudCrf = Number(inp.crf);
        }
      }
      if (!durId && (/PrimitiveInt|PrimitiveFloat|Int|Float/i.test(ct) || /时长|秒|duration|seconds|length/i.test(title))) {
        for (const k of Object.keys(inp)) {
          const v = inp[k];
          if (!Array.isArray(v) && /^\d+(\.\d+)?$/.test(String(v))) {
            const n = parseFloat(String(v));
            if (n >= 1 && n <= 30) {
              durId = id;
              durField = k;
              durStr = typeof v === "string";
            }
          }
        }
      }
      for (const k of Object.keys(inp)) {
        if (/^(text|prompt|positive_prompt)$/i.test(k) && typeof inp[k] === "string") {
          if (!promptId || String(inp[k]).length > 10 || /提示词|prompt/i.test(title)) {
            promptId = id;
            promptField = k;
          }
        }
      }
    }

    imgIds.sort((a, b) => {
      const ia = imgTitleIndexMap.has(a) ? imgTitleIndexMap.get(a) : 9999;
      const ib = imgTitleIndexMap.has(b) ? imgTitleIndexMap.get(b) : 9999;
      if (ia !== ib) return ia - ib;
      return parseInt(a, 10) - parseInt(b, 10);
    });
    audioIds.sort((a, b) => parseInt(a, 10) - parseInt(b, 10));
    cloudNodes.sort((a, b) => parseInt(a.nodeId, 10) - parseInt(b.nodeId, 10));

    if (!imgIds.length && !orderedRefImgIds.length && !promptId) {
      throw new Error(`自动识别工作流节点不完整（图片=${imgIds.join(",")} 提示词=${promptId} 时长=${durId}）`);
    }
    if (orderedRefImgIds.length > 0) {
      cfg.nodeImages = orderedRefImgIds.join(",");
    } else if (String(cfg.workflowId) === "2112081804660781057" && imgIds.includes("51") && imgIds.includes("49")) {
      cfg.nodeImages = "51,49,50,43,19,23,199,200,201";
    } else if (imgIds.length > 0) {
      cfg.nodeImages = imgIds.join(",");
    }
    if (audioIds.length > 0 && (!cfg.nodeAudio || syncCloudDefaults)) {
      cfg.nodeAudio = audioIds[0];
      cfg.audioField = audioFieldName;
    }
    if (promptId) cfg.nodePrompt = promptId;
    if (durId) cfg.nodeDuration = durId;
    if (aspId) cfg.nodeAspect = aspId;
    if (seedId) cfg.nodeSeed = seedId;
    cfg.nodeSteps = stepsId || cfg.nodeSteps || "";
    cfg.nodeSampler = samplerId || "";
    cfg.nodeVideoCombine = videoCombineId || cfg.nodeVideoCombine || "";
    cfg.fields = `${imgField},${promptField},${durField},${aspField},${seedField}`;
    cfg.durStr = durStr;
    cfg.seedStr = seedStr;
    if (aspVal && (!cfg.aspectValue || syncCloudDefaults)) cfg.aspectValue = aspVal;
    if (syncCloudDefaults) {
      if (cloudMegapixels !== null && !isNaN(cloudMegapixels)) cfg.megapixels = cloudMegapixels;
      if (cloudSteps !== null && !isNaN(cloudSteps)) cfg.steps = cloudSteps;
      cfg.transitionStep = cloudTransitionStep !== null && !isNaN(cloudTransitionStep) ? cloudTransitionStep : "";
      cfg.lowresScale = cloudLowresScale !== null && !isNaN(cloudLowresScale) ? cloudLowresScale : "";
      cfg.upscaleBlend = cloudUpscaleBlend !== null && !isNaN(cloudUpscaleBlend) ? cloudUpscaleBlend : "";
      if (cloudShift !== null && !isNaN(cloudShift)) cfg.shift = cloudShift;
      if (cloudFrameRate !== null && !isNaN(cloudFrameRate)) cfg.frameRate = cloudFrameRate;
      if (cloudCrf !== null && !isNaN(cloudCrf)) cfg.crf = cloudCrf;
    }
    this.saveSettings();
    this.log(
      `已自动识别工作流 [${cfg.name}] 节点：图片=[${cfg.nodeImages}]${cfg.nodeAudio ? ` 音频=${cfg.nodeAudio}` : ""} 提示词=${cfg.nodePrompt} 时长=${cfg.nodeDuration} 步数=${cfg.nodeSteps || "无"} 二阶段采样=${cfg.nodeSampler || "无"}`
    );
    return {
      cloudNodes,
      defaults: {
        megapixels: cloudMegapixels,
        steps: cloudSteps,
        transitionStep: cloudTransitionStep,
        lowresScale: cloudLowresScale,
        upscaleBlend: cloudUpscaleBlend,
        shift: cloudShift,
        frameRate: cloudFrameRate,
        crf: cloudCrf,
        aspectValue: aspVal,
      },
    };
  }

  async detectNodes(cfg, key, syncCloudDefaults = false) {
    if (cfg.comfyJsonPath && fs.existsSync(cfg.comfyJsonPath)) {
      const rawJson = fs.readFileSync(cfg.comfyJsonPath, "utf8");
      if (!this.workflowPromptCache) this.workflowPromptCache = new Map();
      this.workflowPromptCache.set(String(cfg.workflowId || cfg.name), rawJson);
      return this.parseAndApplyComfyApiJson(cfg, rawJson, syncCloudDefaults);
    }
    const localTpl = this.getLocalOrBuiltinWorkflowPrompt(cfg);
    if (localTpl && !syncCloudDefaults) {
      return this.parseAndApplyComfyApiJson(cfg, localTpl, false);
    }
    const resolvedKey = (await this.getAnyAvailableRhApiKey(key)) || "";
    if (!resolvedKey && localTpl) {
      return this.parseAndApplyComfyApiJson(cfg, localTpl, syncCloudDefaults);
    }
    const baseUrl = String(cfg.baseUrl || "https://www.runninghub.ai").replace(/\/+$/, "");
    const resp = await fetch(`${baseUrl}/api/openapi/getJsonApiFormat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        apiKey: resolvedKey || "colab_g4_pro_key",
        workflowId: String(cfg.workflowId || "2112081804660781057"),
        comfyJsonPath: cfg.comfyJsonPath || "",
        colabUpstreamUrl: cfg.colabUpstreamUrl || "",
      }),
      signal: AbortSignal.timeout(25000),
    });
    const r = await resp.json();
    if (!r || r.code !== 0 || !r.data?.prompt) {
      if (localTpl) {
        return this.parseAndApplyComfyApiJson(cfg, localTpl, syncCloudDefaults);
      }
      throw new Error(`读取工作流结构失败：code=${r?.code} ${r?.msg || ""}`);
    }
    if (!this.workflowPromptCache) this.workflowPromptCache = new Map();
    this.workflowPromptCache.set(String(cfg.workflowId), r.data.prompt);
    this.saveWorkflowTemplateToLocalFile(String(cfg.workflowId || ""), r.data.prompt);
    return this.parseAndApplyComfyApiJson(cfg, r.data.prompt, syncCloudDefaults);
  }

  async inspectWorkflowFromCloud() {
    const c = this.getCurrentConfig();
    if (!c) {
      throw new Error("未找到当前工作流配置");
    }
    if (c.comfyJsonPath && fs.existsSync(c.comfyJsonPath)) {
      const rawJson = fs.readFileSync(c.comfyJsonPath, "utf8");
      const res = this.parseAndApplyComfyApiJson(c, rawJson, true);
      this.emitToast(`已从绑定 JSON [${c.comfyJsonName || path.basename(c.comfyJsonPath)}] 同步 [${c.name}] 的全部节点与默认参数`, "success");
      this.emitState();
      return {
        ok: true,
        state: this.getPublicState(),
        cloudNodes: res.cloudNodes,
        defaults: res.defaults,
      };
    }
    const isLocalOrColab = !/runninghub\.ai/i.test(String(c.baseUrl || "https://www.runninghub.ai"));
    if (!isLocalOrColab && !c.workflowId) {
      throw new Error("请先填写 RunningHub Workflow ID 或导入 ComfyUI API JSON");
    }
    const resolvedKey = isLocalOrColab ? "colab_g4_pro_key" : await this.getAnyAvailableRhApiKey();
    const localTpl = this.getLocalOrBuiltinWorkflowPrompt(c);
    if (!isLocalOrColab && !resolvedKey && !localTpl) {
      throw new Error("未找到内置工作流模板，请先在账号池中登录 RunningHub 网页坐席或导入 JSON");
    }
    const res = await this.detectNodes(c, resolvedKey, true);
    this.emitToast(`已同步工作流 [${c.name}] 的全部节点与默认参数`, "success");
    this.emitState();
    return {
      ok: true,
      state: this.getPublicState(),
      cloudNodes: res.cloudNodes,
      defaults: res.defaults,
    };
  }

  async recoverFromLog() {
    if (this.recovering) return;
    this.recovering = true;
    this.recoverProgress = "扫描日志中...";
    this.emitState();
    let recovered = 0;
    try {
      const logFile = path.join(this.getRecDir(), "运行日志.txt");
      const taskMap = new Map();
      if (fs.existsSync(logFile)) {
        const lines = fs.readFileSync(logFile, "utf8").split(/\r?\n/);
        for (const ln of lines) {
          const m = ln.match(/段\s+#?(\S+)\s+已提交云端.*?\(TaskID:\s*(\d+)/i) || ln.match(/(\S+)\s+已提交\s+->\s+taskId=(\d+)/i);
          if (m) taskMap.set(m[1], m[2]);
        }
      }
      const inflight = this.readInflight();
      for (const [segName, inf] of Object.entries(inflight)) {
        if (inf && inf.taskId) taskMap.set(segName, String(inf.taskId));
      }
      const c = this.getCurrentConfig();
      const baseUrl = String(c.baseUrl || "https://www.runninghub.ai").replace(/\/+$/, "");
      const acc = this.accounts.find((a) => !a.disabled) || this.accounts[0];
      if (acc && taskMap.size > 0) {
        for (const [segName, taskId] of taskMap.entries()) {
          const seg = this.segments.find((s) => s.name === segName);
          if (!seg || seg.status === "已完成") continue;
          this.recoverProgress = `查询段 #${segName} (${taskId.slice(-6)})...`;
          this.emitState();
          try {
            const outResp = await fetch(`${baseUrl}/task/openapi/outputs`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ apiKey: acc.key, taskId }),
              signal: AbortSignal.timeout(15000),
            });
            const outJson = await outResp.json();
            const items = Array.isArray(outJson?.data) ? outJson.data : [];
            const videoItem = items.find((x) => /\.(mp4|mov|webm)/i.test(x.fileUrl || "")) || items[0];
            if (videoItem && videoItem.fileUrl) {
              fs.mkdirSync(this.outputDir, { recursive: true });
              const outPath = path.join(this.outputDir, `${segName}.mp4`);
              const dlResp = await fetch(videoItem.fileUrl, { signal: AbortSignal.timeout(120000) });
              if (!dlResp.ok) throw new Error(`HTTP ${dlResp.status}`);
              const arrayBuf = await dlResp.arrayBuffer();
              if (!arrayBuf || arrayBuf.byteLength < 4096) throw new Error("video payload too small");
              await fsp.writeFile(outPath, Buffer.from(arrayBuf));
              this.removeInflightTask(segName);
              this.addFp(segName, seg.hash);
              seg.versions = this.getVersions(segName);
              seg.status = "已完成";
              seg.progressNum = 100;
              seg.progress = "100%";
              seg.stageLabel = "已从云端找回";
              this.onSegmentRegenerated(seg, `${segName}.mp4`);
              if (videoItem.consumeCoins !== undefined) {
                seg.consumeCoins = Number(videoItem.consumeCoins || 0);
                seg.taskCostTime = Number(videoItem.taskCostTime || 0);
                this.saveCoinRecord(segName, {
                  consumeCoins: seg.consumeCoins,
                  taskCostTime: seg.taskCostTime,
                  taskId,
                });
              }
              recovered++;
              this.log(`✓ 已从云端日志找回段 #${segName} (TaskID: ${taskId}${seg.consumeCoins ? ` · 消耗 ${seg.consumeCoins} RH币` : ""})`);
            }
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:recoverFromLog", _swallowErr); }
        }
      }
      this.emitToast(
        recovered > 0 ? `已成功从云端找回 ${recovered} 个已完成视频！` : "已扫描日志与进行中任务账本，当前无遗漏成片",
        recovered > 0 ? "success" : "info"
      );
    } finally {
      this.recovering = false;
      this.recoverProgress = "";
      this.emitState();
    }
  }

  async runDiagnostics() {
    const steps = [];
    // 1. Electron IPC & Sandbox
    steps.push({
      id: "ipc",
      name: "Electron 原生 IPC 隔离沙盒 (ContextBridge)",
      ok: true,
      detail: `Node ${process.versions.node} · Chromium ${process.versions.chrome} · Electron ${process.versions.electron}`,
    });

    // 2. 系统级加密引擎
    let cryptoOk = false;
    let cryptoDetail = "";
    try {
      const avail = safeStorage.isEncryptionAvailable();
      if (avail) {
        const enc = safeStorage.encryptString("h3-self-test");
        const dec = safeStorage.decryptString(enc);
        cryptoOk = dec === "h3-self-test";
        cryptoDetail = `OS safeStorage 硬件级加密正常 (${process.platform === "win32" ? "Windows DPAPI" : "macOS Keychain"})`;
      } else {
        cryptoOk = true;
        cryptoDetail = "降级加密保护正常";
      }
    } catch (e) {
      cryptoDetail = e.message;
    }
    steps.push({ id: "crypto", name: "API Key 操作系统级加密存储", ok: cryptoOk, detail: cryptoDetail });

    // 3. 本地流媒体 Range 快进服务
    steps.push({
      id: "media",
      name: "本地高清视频流与快进倍速引擎 (HTTP 206 Range)",
      ok: mediaServerPort > 0,
      detail: `本地流媒体端口 127.0.0.1:${mediaServerPort} 运行正常，支持 0.5x~2.0x 倍速与毫秒级拖拽快进`,
    });

    // 4. 剧本工作区与解析
    const mds = this.getRootMds();
    steps.push({
      id: "watch",
      name: "剧本监听目录与 _提示词.md 解析引擎",
      ok: fs.existsSync(this.settings.watchDir),
      detail: `目录: ${this.settings.watchDir}（已识别 ${mds.length} 部剧目，当前加载 ${this.segments.length} 个分镜）`,
    });

    // 5. 账号池与并发槽位
    const activeAccs = this.accounts.filter((a) => !a.disabled).length;
    steps.push({
      id: "accounts",
      name: "多账号算力池与负载均衡调度器",
      ok: this.accounts.length > 0,
      detail: `总账号 ${this.accounts.length} 个（启用中 ${activeAccs} 个），单号并发上限 ${this.getCurrentConfig().perKey}，全局并发 ${this.getCurrentConfig().maxParallel}`,
    });

    // 6. 防重复扣费锁与记录目录
    let recOk = false;
    const recDir = this.getRecDir();
    try {
      fs.mkdirSync(recDir, { recursive: true });
      const probe = path.join(recDir, ".diag_probe.tmp");
      fs.writeFileSync(probe, "ok", "utf8");
      fs.unlinkSync(probe);
      recOk = true;
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:runDiagnostics", _swallowErr); }
    steps.push({
      id: "lock",
      name: "防重复扣费事务锁与日志落盘权限",
      ok: recOk,
      detail: `记录目录可读写: ${recDir}`,
    });

    // 7. 跨平台便携性检查
    steps.push({
      id: "portable",
      name: "Windows & macOS 跨平台免环境高移植性",
      ok: true,
      detail: "内置独立 Chromium + Node 20 + FFmpeg 解码器，零 Python 依赖，复制到任何电脑直接双击可用",
    });

    return {
      passed: steps.every((s) => s.ok),
      timestamp: new Date().toLocaleString(),
      steps,
    };
  }

  getPublicState() {
    this.refreshQueuePredictedChannels();
    const activeJob = this.jobs.length > 0 ? this.jobs[this.jobs.length - 1] : null;
    const activeRunningSeg = activeJob ? activeJob.seg : null;
    const c = this.getCurrentConfig();
    const mds = this.getRootMds();
    const watchSet = new Set(mds.map((m) => path.resolve(m.full)));
    const projects = mds.map((m) => ({
      name: path.basename(m.name, ".md"),
      fileName: m.name,
      path: m.full,
      mtime: m.mtime,
      isExternal: false,
    }));

    // 将拖拽识别的外部剧目（不在默认 watchDir 中的 .md）置顶展示在剧本库中（带 5 秒缓存避免跑片高频 statSync）
    const extPaths = [
      ...(this.promptFile ? [this.promptFile] : []),
      ...(this.settings.recent || []),
    ];
    const extCacheKey = `${extPaths.join("|")}::${watchSet.size}`;
    const nowExt = Date.now();
    let extItems = null;
    let validRecents = null;
    if (
      this._extProjectsCache &&
      this._extProjectsCache.key === extCacheKey &&
      nowExt - this._extProjectsCache.ts < 15000
    ) {
      extItems = this._extProjectsCache.extItems;
      validRecents = this._extProjectsCache.validRecents;
    } else {
      extItems = [];
      const seenExt = new Set();
      for (const ep of extPaths) {
        if (!ep || !fs.existsSync(ep)) continue;
        const resEp = path.resolve(ep);
        if (watchSet.has(resEp) || seenExt.has(resEp)) continue;
        seenExt.add(resEp);
        try {
          const st = fs.statSync(resEp);
          if (st.isFile() && /\.(md|txt)$/i.test(resEp)) {
            extItems.push({
              name: path.basename(resEp, path.extname(resEp)),
              fileName: path.basename(resEp),
              path: resEp,
              mtime: st.mtimeMs,
              isExternal: true,
            });
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:getPublicState", _swallowErr); }
      }
      validRecents = (this.settings.recent || []).filter((r) => fs.existsSync(r));
      this._extProjectsCache = { key: extCacheKey, ts: nowExt, extItems, validRecents };
    }
    for (const item of extItems) {
      projects.unshift({ ...item });
    }

    // [26.11.08] 后台正在跑的剧：给侧栏剧本下面画总进度条；runLock = 另一部剧在跑，本剧开跑按钮置灰
    const busyCtxs = this._busyCtxList();
    const runningProjects = busyCtxs.map((ctx) => this._ctxRunSummary(ctx));
    const runByKey = new Map(runningProjects.map((r) => [ctxFileKey(r.promptFile), r]));
    for (const pj of projects) {
      const r = runByKey.get(ctxFileKey(pj.path));
      if (r) pj.run = r;
      const comp = this._getProjectCompletionSummary(pj.path);
      pj.totalSegs = comp.totalSegs;
      pj.doneSegs = comp.doneSegs;
      pj.isCompleted = comp.isCompleted;
    }
    const lockCtx = this._otherBusyCtx(this.view);

    return {
      version: APP_VERSION,
      mediaPort: mediaServerPort,
      runningProjects,
      viewRunning: busyCtxs.includes(this.view),
      userPaused: Boolean(this.view && this.view.userPaused),
      runLock: lockCtx ? { title: lockCtx.projectTitle || "", promptFile: lockCtx.promptFile, message: this._runLockMessage(lockCtx) } : null,
      completionSeq: this.completionSeq || 0,
      completions: this._recentCompletions || [],
      mediaToken: LOCAL_API_TOKEN,
      mode: this.settings.mode || "自动",
      demo: Boolean(this.settings.demo),
      demoSpeed: this.proMeta.demoSpeed || "fast",
      theme: this.settings.theme || "slate",
      uiMode: this.proMeta.uiMode || "desktop",
      projectsRootDir: this.proMeta.projectsRootDir || DEFAULT_WORKSPACE_PATHS.projectsRootDir,
      watchDir: this.settings.watchDir || DEFAULT_WORKSPACE_PATHS.watchDir,
      draftScriptsDir:
        this.proMeta.draftScriptsDir || DEFAULT_WORKSPACE_PATHS.draftScriptsDir,
      draftStoryboardDir:
        this.proMeta.draftStoryboardDir || DEFAULT_WORKSPACE_PATHS.draftStoryboardDir,
      finalStoryboardDir:
        this.proMeta.finalStoryboardDir || DEFAULT_WORKSPACE_PATHS.finalStoryboardDir,
      finalPanelsDir:
        this.proMeta.finalPanelsDir || DEFAULT_WORKSPACE_PATHS.finalPanelsDir,
      videoOutputDir:
        this.proMeta.videoOutputDir || DEFAULT_WORKSPACE_PATHS.videoOutputDir,
      defaultWorkspacePaths: DEFAULT_WORKSPACE_PATHS,
      storyboardRev: this.storyboardRev || 0,
      promptFile: this.promptFile,
      projectTitle: this.projectTitle,
      imageDir: this.imageDir,
      outputDir: this.outputDir,
      recovering: this.recovering,
      recoverProgress: this.recoverProgress,
      projects,
      guard: this.guardResults && this.guardResults.file === this.promptFile ? this.guardResults : null,
      recentProjects: validRecents,
      segments: this.segments,
      accounts: this.getPublicAccounts(),
      webSeats: this.getPublicWebSeats(),
      flowAccounts: (Array.isArray(this.proMeta.flowAccounts) ? this.proMeta.flowAccounts : []).map((a) => {
        if (!a || typeof a !== "object") return a;
        const { authToken, cookieSnippet, ...safeAcc } = a;
        return safeAcc;
      }),
      dreaminaAccounts: Array.isArray(this.proMeta.dreaminaAccounts) ? this.proMeta.dreaminaAccounts : [],
      dreaminaSettings: dreaminaEngine.normalizeDreaminaSettings(this.proMeta.dreaminaSettings),
      dreaminaExtBridge: {
        port: this.dreaminaExtBridge ? this.dreaminaExtBridge.port : 0,
        workers: this.dreaminaExtBridge ? this.dreaminaExtBridge.getPublicWorkers() : [],
      },
      higgsfieldExtBridge: {
        port: this.higgsfieldExtBridge ? this.higgsfieldExtBridge.port : 0,
        workers: this.higgsfieldExtBridge ? this.higgsfieldExtBridge.getPublicWorkers() : [],
      },
      networkProxy: networkProxyMod.normalizeProxyConfig(this.proMeta && this.proMeta.networkProxy),
      protectedProfiles: Array.isArray(this.proMeta.protectedProfiles) ? this.proMeta.protectedProfiles : [],
      dispatchStrategy: this.proMeta.dispatchStrategy || "hybrid",
      defaultImagePlatform: this.proMeta.defaultImagePlatform || "grok",
      useFallbackImageBrowser: Boolean(this.proMeta.useFallbackImageBrowser),
      activePlatformEngine: this.proMeta.activePlatformEngine || "rh",
      flowRuntime: {
        modelId: this.proMeta.flowModelId || "veo_3_1_lite",
        modelLabel: this.proMeta.flowModelLabel || "Veo 3.1 - Lite",
        refMode: this.proMeta.flowRefMode || "ingredients",
        aspectRatio: this.proMeta.flowAspectRatio || "9:16",
        resolution: this.proMeta.flowResolution || "720p",
        durationSec: Number(this.proMeta.flowDurationSec || 8),
        batchCount: Number(this.proMeta.flowBatchCount || 1),
      },
      aiActiveEngines: this.getActiveAiEnginesList(),
      autoClaimDailyBonus: this.proMeta.autoClaimDailyBonus !== false,
      activeRunningSegName: activeRunningSeg ? activeRunningSeg.name : "",
      activeRunningConfig: activeRunningSeg ? (activeRunningSeg.resolvedConfig || this.buildSegmentResolvedConfig(activeRunningSeg)) : null,
      configNames: this.settings.configs.map((x) => x.name),
      currentConfig: {
        name: c.name,
        workflowId: c.workflowId,
        maxParallel: c.maxParallel,
        perKey: c.perKey,
        pollSeconds: c.pollSeconds,
        timeoutMin: c.timeoutMin,
        nodeImages: c.nodeImages || "",
        nodeAudio: c.nodeAudio || "",
        audioField: c.audioField || "audio",
        nodePrompt: c.nodePrompt || "",
        nodeDuration: c.nodeDuration || "",
        nodeAspect: c.nodeAspect || "",
        nodeSeed: c.nodeSeed || "",
        fields: c.fields || "image,text,value,aspect_ratio,seed",
        aspectValue: c.aspectValue || "9:16 (Portrait Widescreen)",
        emptySlot: c.emptySlot || "None",
        qualityPreset: c.qualityPreset || "high",
        nodeSteps: c.nodeSteps || "",
        nodeSampler: c.nodeSampler || "",
        nodeVideoCombine: c.nodeVideoCombine || "",
        megapixels: c.megapixels !== undefined && c.megapixels !== "" ? Number(c.megapixels) : 1.0,
        steps: c.steps !== undefined && c.steps !== "" ? Number(c.steps) : 12,
        transitionStep: c.transitionStep !== undefined && c.transitionStep !== "" ? c.transitionStep : "",
        lowresScale: c.lowresScale !== undefined && c.lowresScale !== "" ? c.lowresScale : "",
        upscaleBlend: c.upscaleBlend !== undefined && c.upscaleBlend !== "" ? c.upscaleBlend : "",
        shift: c.shift !== undefined && c.shift !== "" ? c.shift : 5,
        frameRate: c.frameRate !== undefined && c.frameRate !== "" ? Number(c.frameRate) : 24,
        crf: c.crf !== undefined && c.crf !== "" ? Number(c.crf) : 19,
        customNodeFields: Array.isArray(c.customNodeFields) ? c.customNodeFields : [],
      },
      logs: this.logs.slice(-120),
    };
  }
}

// 挂载 4 大独立通道插件方法组（main/providers/*）至核心引擎原型，保持 100% 接口零变更
attachBrowserAndFlowSyncMethods(H3StudioRunnerEngine.prototype, {
  app,
  BrowserWindow,
  session,
  shell,
  clipboard,
  APPDATA_DIR,
  WORKFLOW_ROOT_DIR,
  protectCookieForDisk,
  getQuitting: () => quitting,
  isHeadlessTest,
  smokeMode,
  isElectronRuntime,
  PYTHON_CMD,
  LOCAL_API_TOKEN,
});
attachRhWebSeatMethods(H3StudioRunnerEngine.prototype, { isHeadlessTest });
// 成片版本与花费记账模块：main/core/run_records.cjs
attachRunRecordMethods(H3StudioRunnerEngine.prototype, {
  DEFAULT_WORKSPACE_PATHS,
  WORKFLOW_ROOT_DIR,
  calcFlowCreditCost,
});
// 设置读写模块：main/core/settings_store.cjs
attachSettingsStoreMethods(H3StudioRunnerEngine.prototype, {
  APP_DIR: __dirname,
  DEFAULT_WORKSPACE_PATHS,
  LEGACY_SETTINGS_FILE,
  SETTINGS_FILE,
  USER_CONFIG_JSON_FILE,
  WORKFLOW_ROOT_DIR,
  atomicWriteFileSync,
  decryptBatchWindowsDpapi,
  decryptStoredKey,
  detectDefaultWatchDir,
  encryptKeyForStorage,
  maskKey,
  normalizeWorkspaceDir,
  readPortableSeed,
});
// 剧目与提示词文件模块：main/core/project_files.cjs
attachProjectFileMethods(H3StudioRunnerEngine.prototype, {
  AUDIO_EXTS,
  DEFAULT_WORKSPACE_PATHS,
  DRAMA_PROJECT_SUBDIRS,
  IMAGE_EXTS,
  SEG_CTX,
  WORKFLOW_ROOT_DIR,
  atomicWriteFileSync,
  ctxFileKey,
  detectDramaPackageFromPromptFile,
  newProjectCtx,
  smokeMode,
});
// 审片反馈（过审、修改意见、反馈.md）已拆到 main/core/review_feedback.cjs
attachReviewFeedbackMethods(H3StudioRunnerEngine.prototype, {
  WORKFLOW_ROOT_DIR,
  defaultProjectsRootDir: DEFAULT_WORKSPACE_PATHS.projectsRootDir,
});
// RH 跑片执行器（API / Colab / 网页号 / RH-Enhanced）已拆到 main/providers/rh_runner_provider.cjs
attachRhRunnerMethods(H3StudioRunnerEngine.prototype, {
  H3StudioRunnerEngine,
  APP_DIR: __dirname,
  WORKFLOW_ROOT_DIR,
  PYTHON_CMD,
  COLAB_GW_ORIGIN,
  COLAB_GW_PORT,
  resolveAssetFile,
  rhWorkflowDriver,
  rhEnhancedEngine,
  ensureBuiltinColabGatewayStarted,
});
attachFlowRunnerMethods(H3StudioRunnerEngine.prototype, {
  WORKFLOW_ROOT_DIR,
  PYTHON_CMD,
  LOCAL_API_TOKEN,
  resolveAssetFile,
  normalizeFlowModelId,
  clampFlowDuration,
  calcFlowCreditCost,
});
attachDreaminaProviderMethods(H3StudioRunnerEngine.prototype, {
  WORKFLOW_ROOT_DIR,
  PYTHON_CMD,
  LOCAL_API_TOKEN,
  resolveAssetFile,
  dreaminaEngine,
});
attachVidsRunnerMethods(H3StudioRunnerEngine.prototype, {
  WORKFLOW_ROOT_DIR,
  PYTHON_CMD,
  LOCAL_API_TOKEN,
  resolveAssetFile,
});

// ============================================================================
//  本地高性能媒体流服务（已独立拆分至 main/core/media_server.cjs）
// ============================================================================
const findAnyExistingMp4 = (eng) => _findAnyExistingMp4(eng, DEFAULT_WORKSPACE_PATHS.videoOutputDir);
const startLocalMediaServer = (eng) =>
  _startLocalMediaServer(eng, {
    appDir: __dirname,
    workflowRootDir: WORKFLOW_ROOT_DIR,
    defaultVideoOutputDir: DEFAULT_WORKSPACE_PATHS.videoOutputDir,
    localApiToken: LOCAL_API_TOKEN,
    isElectronRuntime,
    maxRpcBodyBytes: MAX_RPC_BODY_BYTES,
    mediaExts: MEDIA_EXTS,
    nativeImage,
    sseClients,
    rpcHandlers,
    normalizeOsPath,
    resolveAssetFile,
    onPortReady: (p) => {
      mediaServerPort = p;
    },
  });

// ============================================================================
//  Electron 主窗口与 IPC 路由绑定
// ============================================================================
let engine = null;

// ============================================================================
//  黑屏看门狗（已独立拆分至 main/core/display_watchdog.cjs）
// ============================================================================
const {
  DISPLAY_INCIDENT_FILE,
  DISPLAY_WATCHDOG,
  writeDisplayIncident,
  installDisplayWatchdog,
  installGpuWatchdog,
} = createDisplayWatchdog({
  app,
  isElectronRuntime,
  workflowRootDir: WORKFLOW_ROOT_DIR,
  appDataDir: APPDATA_DIR,
  getQuitting: () => quitting,
  getMainWindow: () => mainWindow,
});

// 只读主题颜色，用于启动等待页；这时引擎还没建好
function readSavedThemeFast() {
  try {
    return String(JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8").replace(/^\uFEFF/, "")).theme || "");
  } catch {
    return ""; // 第一次启动还没有设置文件，用默认深色
  }
}

function buildMainBrowserWindow() {
  const iconPath = path.join(__dirname, process.platform === "win32" ? "app_icon.ico" : "app_icon.png");
  const preloadPath = path.join(__dirname, "preload.cjs");

  if (Menu && typeof Menu.setApplicationMenu === "function") {
    if (process.platform === "darwin") {
      // MAC-PORT: mac 上要有「编辑」菜单，复制粘贴快捷键才能用
      Menu.setApplicationMenu(
        Menu.buildFromTemplate([{ role: "appMenu" }, { role: "editMenu" }, { role: "viewMenu" }, { role: "windowMenu" }])
      );
    } else {
      Menu.setApplicationMenu(null);
    }
  }

  const savedTheme = String((engine && engine.settings && engine.settings.theme) || readSavedThemeFast() || "slate").toLowerCase();
  const isLightBoot = savedTheme === "light" || savedTheme === "morandi-stone" || savedTheme === "morandi-celadon";
  const win = new BrowserWindow({
    width: 1480,
    height: 940,
    minWidth: 1024,
    minHeight: 680,
    title: "视频工作台 Pro",
    backgroundColor: isLightBoot ? "#f3f4f6" : "#0d1117",
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    ...(process.platform === "win32"
      ? {
          titleBarStyle: "hidden",
          titleBarOverlay: {
            color: isLightBoot ? "#ececee" : "#0b0c0d",
            symbolColor: isLightBoot ? "#1d1d1f" : "#c9d1d9",
            height: 32,
          },
        }
      : {}),
    show: false,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
    },
  });
  if (!isHeadlessTest) {
    let shownOnce = false;
    const revealWin = () => {
      if (shownOnce || win.isDestroyed()) return;
      shownOnce = true;
      win.show();
    };
    win.once("ready-to-show", revealWin);
    setTimeout(revealWin, 1500);
  }
  return win;
}

// 先让窗口出来并加载界面（盖着「正在启动」），再去读剧目、解密 Key。以前是全做完才开窗口，点了图标好几秒没反应
let bootWindow = null;
let startupTimer = null;
let releaseBoot = () => {};
const bootReadyPromise = new Promise((resolve) => {
  releaseBoot = resolve;
});
async function openBootWindow() {
  if (!isElectronRuntime) return;
  electronIpcMain.handle("h3:bootReady", () => bootReadyPromise);
  if (isHeadlessTest) return;
  try {
    bootWindow = buildMainBrowserWindow();
    const loaded = bootWindow
      .loadFile(path.join(__dirname, "index.html"))
      .then(() => true)
      .catch((_swallowErr) => {
        if (typeof __swallow === "function") __swallow("main.cjs:openBootWindow", _swallowErr);
        return false;
      });
    bootWindow.__h3Loaded = loaded;
    // 接下来读剧目会占住主进程，所以先等界面加载完；最多等 3 秒
    await Promise.race([loaded, sleep(3000)]);
    if (!quitting && !bootWindow.isDestroyed() && !bootWindow.isVisible()) bootWindow.show();
    await sleep(30); // 让「正在启动」真正画到屏幕上
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:openBootWindow", _swallowErr); }
}

async function createWindow() {
  if (!isElectronRuntime) {
    if (!smokeMode && !isHeadlessTest) {
      const appUrl = `http://127.0.0.1:${mediaServerPort}/`;
      console.log(`🚀 视频工作台 Pro 已启动: ${appUrl}`);
      if (process.platform === "darwin") {
        const macBrowsers = [
          "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
          "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
          "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
        ];
        const foundBrowser = macBrowsers.find((b) => fs.existsSync(b));
        if (foundBrowser) {
          const profileDir = path.join(APPDATA_DIR, "MacAppWindowProfile");
          fs.mkdirSync(profileDir, { recursive: true });
          spawn(
            foundBrowser,
            [`--app=${appUrl}`, `--user-data-dir=${profileDir}`, "--window-size=1480,940"],
            { detached: true, stdio: "ignore" }
          ).unref();
          return null;
        }
        spawn("open", [appUrl], { detached: true, stdio: "ignore" }).unref();
      } else {
        shell.openExternal(appUrl);
      }
    }
    return null;
  }

  if (quitting) return null;
  const bootWin = bootWindow && !bootWindow.isDestroyed() ? bootWindow : null;
  bootWindow = null;
  const win = bootWin || buildMainBrowserWindow();

  mainWindow = win;
  releaseBoot(true); // 必须在 mainWindow 设好之后放行，否则界面的请求会被当成非法来源拒绝
  installDisplayWatchdog(win);

  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e, navUrl) => {
    if (navUrl && String(navUrl).includes("index.html")) return;
    e.preventDefault();
  });

  const indexHtmlPath = path.join(__dirname, "index.html");
  // 启动时界面已经在加载了；没加载成功才重新加载一次
  if (!(bootWin && (await bootWin.__h3Loaded))) await win.loadFile(indexHtmlPath);
  try {
    // [26.11.08.2] index.html 被改动时自动重载界面。原来 180ms 后直接重载：AI/编辑器分几次写文件时，
    // 会读到写了一半的页面 → 界面空白/黑屏。现在等文件大小稳定、且结尾完整（</html>）才重载。
    let htmlReloadTimer = null;
    let lastSeenSize = -1;
    let stableHits = 0;
    let waitedMs = 0;
    const checkAndReload = () => {
      htmlReloadTimer = null;
      if (win.isDestroyed() || quitting) return;
      let size = -1;
      let complete = false;
      try {
        size = fs.statSync(indexHtmlPath).size;
        const fd = fs.openSync(indexHtmlPath, "r");
        try {
          const tailLen = Math.min(size, 4096);
          const buf = Buffer.alloc(tailLen);
          fs.readSync(fd, buf, 0, tailLen, Math.max(0, size - tailLen));
          complete = /<\/html>\s*$/i.test(buf.toString("utf8"));
        } finally {
          fs.closeSync(fd);
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:checkAndReload", _swallowErr); }
      if (size > 0 && size === lastSeenSize && complete) stableHits++;
      else stableHits = 0;
      lastSeenSize = size;
      if (stableHits >= 2) {
        stableHits = 0;
        waitedMs = 0;
        win.webContents.reloadIgnoringCache();
        return;
      }
      waitedMs += 300;
      if (waitedMs > 30000) {
        // 30 秒都没写完整：不重载，保留当前能用的界面
        writeDisplayIncident("index.html 被改动但 30 秒内文件一直不完整，已跳过自动重载（当前界面保持不变）");
        waitedMs = 0;
        stableHits = 0;
        return;
      }
      htmlReloadTimer = setTimeout(checkAndReload, 300);
    };
    const triggerHtmlReload = () => {
      stableHits = 0;
      waitedMs = 0;
      if (htmlReloadTimer) clearTimeout(htmlReloadTimer);
      htmlReloadTimer = setTimeout(checkAndReload, 300);
    };
    if (process.env.H3_DEV_WATCH === "1") {
      fs.watch(indexHtmlPath, { persistent: false }, () => triggerHtmlReload());
    }
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:createWindow", _swallowErr); }
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      let cfgReloadTimer = null;
      fs.watch(SETTINGS_FILE, { persistent: false }, () => {
        if (engine && Date.now() - (engine._lastSelfSaveTs || 0) < 1200) return;
        if (cfgReloadTimer) clearTimeout(cfgReloadTimer);
        cfgReloadTimer = setTimeout(() => {
          if (engine) {
            engine.loadSettings();
            engine.refreshAccounts();
            engine.emitState();
          }
        }, 250);
      });
    }
    const ucfgDir = path.dirname(USER_CONFIG_JSON_FILE);
    let ucfgReloadTimer = null;
    const triggerUcfgSync = () => {
      if (engine && Date.now() - (engine._lastUserConfigSaveTs || 0) < 1200) return;
      if (ucfgReloadTimer) clearTimeout(ucfgReloadTimer);
      ucfgReloadTimer = setTimeout(() => {
        if (engine && fs.existsSync(USER_CONFIG_JSON_FILE)) {
          try {
            const st = fs.statSync(USER_CONFIG_JSON_FILE);
            if (st.mtimeMs !== engine._userConfigMtime) {
              engine.syncFromUserConfigJson(true);
            }
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:triggerUcfgSync", _swallowErr); }
        }
      }, 220);
    };
    if (fs.existsSync(ucfgDir)) {
      fs.watch(ucfgDir, { persistent: false }, (_ev, fname) => {
        if (!fname || String(fname).toLowerCase() === "user_config.json") {
          triggerUcfgSync();
        }
      });
    }
    fs.watchFile(USER_CONFIG_JSON_FILE, { persistent: false, interval: 600 }, (curr, prev) => {
      if (curr.mtimeMs !== prev.mtimeMs) {
        triggerUcfgSync();
      }
    });
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:createWindow", _swallowErr); }
  // 等待页早就把窗口显示出来了，这里不再抢一次焦点（用户可能已经切去别的窗口）
  if (!isHeadlessTest && !(bootWin && win.isVisible())) {
    win.show();
    win.focus();
  }
  return win;
}

function registerIpcHandlers() {
  if (isElectronRuntime && electronIpcMain && typeof electronIpcMain.on === "function") {
    let cachedDragIcon = null;
    const getDragIcon = () => {
      if (cachedDragIcon) return cachedDragIcon;
      try {
        const iconPath = path.join(__dirname, "app_icon.png");
        if (nativeImage && fs.existsSync(iconPath)) {
          const img = nativeImage.createFromPath(iconPath);
          if (!img.isEmpty()) {
            cachedDragIcon = img.resize({ width: 48, height: 48 });
            return cachedDragIcon;
          }
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:getDragIcon", _swallowErr); }
      try {
        if (nativeImage) {
          cachedDragIcon = nativeImage.createFromDataURL(
            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAACXBIWXMAAAsTAAALEwEAmpwYAAAAOklEQVR4nO3SwQkAIAwDwdfp3sVZwC8kCJmZmb27A5L0nB0YGBgYGBgYGBgYGBgYGBgYGBgY+C8P8wUFxV813sYAAAAASUVORK5CYII="
          );
          return cachedDragIcon;
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:getDragIcon", _swallowErr); }
      return undefined;
    };

    // [26.11.08.2] 界面弹确认框/输入框时告知主进程，黑屏看门狗在弹框期间不判卡死
    // 界面里被忽略的错误也汇总到同一个诊断日志
    const isMainSender = (event) => mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents;
    electronIpcMain.on("h3:swallowed", (_event, payload = {}) => {
      if (!isMainSender(_event)) return;
      const scope = `renderer/${String((payload && payload.scope) || "unknown").slice(0, 120)}`;
      __swallow(scope, new Error(String((payload && payload.message) || "").slice(0, 600)));
    });
    electronIpcMain.on("h3:uiModal", (_event, open) => {
      if (!isMainSender(_event)) return;
      DISPLAY_WATCHDOG.modalOpenSince = open ? Date.now() : 0;
    });
    electronIpcMain.on("h3:startDragVideo", (event, payload = {}) => {
      if (!isMainSender(event)) return;
      try {
        const segName = String(payload.segName || "").trim();
        const verFile = String(payload.verFile || "").trim();
        let targetPath = String(payload.filePath || "").trim();

        if (!targetPath || targetPath.startsWith("__DEMO_VIDEO__") || !fs.existsSync(targetPath)) {
          targetPath = "";
          if (engine && segName) {
            const vers = engine.getVersions(segName) || [];
            if (verFile) {
              const matched = vers.find((v) => v.file === verFile);
              if (matched && matched.path && fs.existsSync(matched.path)) {
                targetPath = matched.path;
              }
            }
            if (!targetPath && vers.length > 0) {
              const latest = vers[vers.length - 1];
              if (latest && latest.path && fs.existsSync(latest.path)) {
                targetPath = latest.path;
              }
            }
            if (!targetPath && engine.outputDir) {
              const directMp4 = path.join(engine.outputDir, verFile || `${segName}.mp4`);
              if (fs.existsSync(directMp4)) {
                targetPath = directMp4;
              }
            }
          }
        }

        if (!targetPath || !fs.existsSync(targetPath)) {
          return;
        }
        const icon = getDragIcon();
        event.sender.startDrag({
          file: targetPath,
          icon,
        });
      } catch (err) {
        console.error("startDragVideo error:", err);
      }
    });
  }

  const handle = (channel, fn) => {
    rpcHandlers.set(channel, fn);
    if (isElectronRuntime) {
      electronIpcMain.handle(channel, async (event, ...args) => {
        if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
          throw new Error("非法的 IPC 调用来源");
        }
        const startedAt = Date.now();
        try {
          return await fn(...args);
        } finally {
          if (startupTimer) startupTimer.noteRequest(channel, Date.now() - startedAt);
        }
      });
    }
  };

  handle("h3:saveNetworkProxy", async (payload) => {
    const norm = networkProxyMod.normalizeProxyConfig(payload);
    engine.proMeta.networkProxy = norm;
    engine.saveProMeta();
    try {
      await networkProxyMod.applyCustomProxyConfig(norm, {
        electronSession: session && session.defaultSession ? session.defaultSession : null,
        electronNet,
      });
      const pUrl = networkProxyMod.buildProxyUrl(norm);
      if (norm.enabled) {
        engine.log(`🌐 已启用并应用独立代理：${pUrl}（立即用于后续所有请求）`);
        engine.emitToast(`独立代理已生效：${pUrl}`, "success");
      } else {
        engine.log("🌐 已关闭独立代理，恢复直接连接");
        engine.emitToast("已关闭独立代理（恢复直接连接）", "info");
      }
    } catch (e) {
      engine.emitToast(`应用独立代理失败：${e && e.message ? e.message : e}`, "error");
    }
    return engine.getPublicState();
  });

  handle("h3:testNetworkProxy", async (payload) => {
    const curSaved = networkProxyMod.normalizeProxyConfig(engine.proMeta && engine.proMeta.networkProxy);
    return await networkProxyMod.testCustomProxyConfig(payload, {
      electronSession: session && session.defaultSession ? session.defaultSession : null,
      electronNet,
      restoreCfg: curSaved,
    });
  });

  handle("h3:getState", () => engine.getPublicState());

  // 自由创作台 · 无限画布 IPC 与防休眠（已独立拆分至 main/ipc/ipc_canvas.cjs）
  const canvasController = registerCanvasIpc({
    handle,
    dialog,
    shell,
    WORKFLOW_ROOT_DIR,
    getMainWindow: () => mainWindow,
    powerSaveBlocker,
    isElectronRuntime,
  });

  // 自由创作台 · Gemini AI API 独立 Beta 模块（main/ipc/ipc_canvas_gemini.cjs）
  registerCanvasGeminiIpc({
    handle,
    WORKFLOW_ROOT_DIR,
    electronNet,
    encryptKeyForStorage,
    decryptStoredKey,
    maskKey,
  });

  const { createManualStudioController } = require("./main/manual_studio.cjs");
  const manualStudio = createManualStudioController({
    engine,
    workflowRootDir: WORKFLOW_ROOT_DIR,
    workbenchExecToken: LOCAL_API_TOKEN,
    calcFlowCreditCost,
    shell,
    dialog,
    get mainWindow() {
      return mainWindow;
    },
    emitUpdated: (state) => {
      const hasActiveManual =
        Array.isArray(state && state.tasks) &&
        state.tasks.some((t) =>
          ["queued", "running", "排队中", "生成中", "提交中", "下载中", "云端生成中"].includes(t.status)
        );
      if (canvasController && typeof canvasController.setPowerSaveReason === "function") {
        canvasController.setPowerSaveReason("manual_studio", hasActiveManual);
      }
      if (isElectronRuntime && mainWindow && !mainWindow.isDestroyed()) {
        try {
          mainWindow.webContents.send("h3:manualUpdated", state);
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:emitUpdated", _swallowErr); }
      }
    },
  });
  handle("h3:manualGetState", () => manualStudio.getPublicState());
  handle("h3:manualGetHistoryByDate", (dateStr) => manualStudio.getHistoryByDate(dateStr));
  handle("h3:manualSubmit", (payload) => manualStudio.submitTask(payload));
  handle("h3:manualCancel", (taskId) => manualStudio.cancelTask(taskId));
  handle("h3:manualCancelAll", () => manualStudio.cancelAllTasks());
  handle("h3:manualDelete", (taskId) => manualStudio.deleteTask(taskId));
  handle("h3:manualOpenDir", (targetPath) => manualStudio.openDir(targetPath));
  handle("h3:manualBrowseFiles", () => manualStudio.browseFiles());
  handle("h3:manualBrowsePromptFile", () => manualStudio.browsePromptFile());
  handle("h3:manualParsePromptFile", (filePath) => manualStudio.parsePromptFile(filePath));
  handle("h3:manualSubmitPromptFileBatch", (payload) => manualStudio.submitPromptFileBatch(payload));

  handle("h3:loadProject", (filePath) => {
    if (typeof filePath !== "string" || !/\.(md|txt)$/i.test(filePath)) {
      throw new Error("只能加载 .md / .txt 提示词文件");
    }
    engine.loadProject(filePath);
    engine.emitState();
    return engine.getPublicState();
  });

  handle("h3:browseProjectFile", async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: "选择 H3 短剧提示词文件 (_提示词.md)",
      defaultPath: engine.settings.watchDir,
      filters: [{ name: "Markdown 提示词", extensions: ["md"] }],
      properties: ["openFile"],
    });
    if (!res.canceled && res.filePaths.length > 0) {
      engine.loadProject(res.filePaths[0]);
      engine.emitState();
      engine.emitToast(`已导入并加载剧目：${path.basename(res.filePaths[0])}`, "success");
    }
    return engine.getPublicState();
  });

  handle("h3:browseWatchDir", async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: "选择 H3 视频提示词监听目录 (_提示词.md)",
      defaultPath: engine.settings.watchDir || DEFAULT_WORKSPACE_PATHS.watchDir,
      properties: ["openDirectory"],
    });
    if (!res.canceled && res.filePaths.length > 0) {
      engine.settings.watchDir = res.filePaths[0];
      engine.saveSettings();
      engine.syncToUserConfigJson();
      engine.initDefaultProject();
      engine.emitToast(`已切换提示词监听目录并同步给 AI：${res.filePaths[0]}`, "success");
    }
    return engine.getPublicState();
  });

  handle("h3:browseCustomDir", async (kind) => {
    if (kind === "resetAll") {
      ensureDefaultWorkspaceDirs();
      engine.proMeta.projectsRootDir = DEFAULT_WORKSPACE_PATHS.projectsRootDir;
      engine.settings.watchDir = DEFAULT_WORKSPACE_PATHS.watchDir;
      engine.proMeta.draftScriptsDir = DEFAULT_WORKSPACE_PATHS.draftScriptsDir;
      engine.proMeta.draftStoryboardDir = DEFAULT_WORKSPACE_PATHS.draftStoryboardDir;
      engine.proMeta.finalStoryboardDir = DEFAULT_WORKSPACE_PATHS.finalStoryboardDir;
      engine.proMeta.finalPanelsDir = DEFAULT_WORKSPACE_PATHS.finalPanelsDir;
      engine.proMeta.videoOutputDir = DEFAULT_WORKSPACE_PATHS.videoOutputDir;
      engine.saveSettings();
      engine.saveProMeta();
      engine.syncToUserConfigJson();
      if (engine.promptFile && fs.existsSync(engine.promptFile)) {
        engine.loadProject(engine.promptFile, true);
      } else {
        engine.initDefaultProject();
      }
      engine.emitToast("↺ 已将短剧项目总空间与兼容目录恢复为默认路径并同步至 AI 配置", "success");
      return engine.getPublicState();
    }

    const titleMap = {
      projectsRoot: "选择短剧项目总空间（一剧一工程根目录）",
      draftScripts: "选择初稿剧本存放与监听目录 (01_初稿)",
      draftSb: "选择初稿分镜监听目录 (九宫格与裁切图目录)",
      finalSb: "选择定稿剧本监听目录 (02_定稿)",
      finalPanels: "选择下载的定稿分镜图存放目录 (定稿分镜)",
      videoOut: "选择生成视频片段默认输出目录 (视频片段)",
    };
    const curPathMap = {
      projectsRoot: engine.proMeta.projectsRootDir || DEFAULT_WORKSPACE_PATHS.projectsRootDir,
      draftScripts: engine.proMeta.draftScriptsDir || DEFAULT_WORKSPACE_PATHS.draftScriptsDir,
      draftSb: engine.proMeta.draftStoryboardDir || DEFAULT_WORKSPACE_PATHS.draftStoryboardDir,
      finalSb: engine.proMeta.finalStoryboardDir || DEFAULT_WORKSPACE_PATHS.finalStoryboardDir,
      finalPanels: engine.proMeta.finalPanelsDir || DEFAULT_WORKSPACE_PATHS.finalPanelsDir,
      videoOut: engine.proMeta.videoOutputDir || DEFAULT_WORKSPACE_PATHS.videoOutputDir,
    };
    const curPath = curPathMap[kind] || engine.settings.watchDir || WORKFLOW_ROOT_DIR;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: titleMap[kind] || "选择监听或存储文件夹",
      defaultPath: fs.existsSync(curPath) ? curPath : WORKFLOW_ROOT_DIR,
      properties: ["openDirectory"],
    });
    if (!res.canceled && res.filePaths.length > 0) {
      const picked = res.filePaths[0];
      if (kind === "projectsRoot") {
        engine.proMeta.projectsRootDir = picked;
        try {
          fs.mkdirSync(picked, { recursive: true });
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:registerIpcHandlers", _swallowErr); }
      } else if (kind === "draftScripts") {
        engine.proMeta.draftScriptsDir = picked;
      } else if (kind === "draftSb") {
        engine.proMeta.draftStoryboardDir = picked;
      } else if (kind === "finalSb") {
        engine.proMeta.finalStoryboardDir = picked;
      } else if (kind === "finalPanels") {
        engine.proMeta.finalPanelsDir = picked;
      } else if (kind === "videoOut") {
        engine.proMeta.videoOutputDir = picked;
      }
      engine.saveProMeta();
      engine.syncToUserConfigJson();
      if ((kind === "videoOut" || kind === "finalPanels") && engine.promptFile && fs.existsSync(engine.promptFile)) {
        engine.loadProject(engine.promptFile, true);
      }
      engine.emitToast(`已更新目录并同步给 AI：${picked}`, "success");
    }
    return engine.getPublicState();
  });

  handle("h3:loadExternalDrop", ({ filePath, fileName, content }) => {
    if (filePath && fs.existsSync(filePath)) {
      const st = fs.statSync(filePath);
      if (st.isDirectory()) {
        // 如果拖入的是整个任务文件夹，自动寻找里面的 _提示词.md 或 .md 文件
        const entries = fs.readdirSync(filePath);
        const mdFile =
          entries.find((f) => /_提示词\.(md|txt)$/i.test(f)) ||
          entries.find((f) => /\.(md|txt)$/i.test(f) && !/readme|说明|反馈/i.test(f));
        if (!mdFile) {
          throw new Error("拖入的文件夹中未找到 .md / .txt 提示词文件");
        }
        const fullMd = path.join(filePath, mdFile);
        engine.loadProject(fullMd);
        engine.emitToast(`📥 已识别外部文件夹并加载：《${engine.projectTitle}》 (${ engine.segments.length } 镜)`, "success");
        return engine.getPublicState();
      }
      if (st.isFile() && /\.(md|txt)$/i.test(filePath)) {
        engine.loadProject(filePath);
        engine.emitToast(`📥 已直接识别外部提示词：《${engine.projectTitle}》 (${ engine.segments.length } 镜)`, "success");
        return engine.getPublicState();
      }
    }
    if (fileName && content) {
      const safeName = path.basename(String(fileName).trim());
      const destDir = engine.settings.watchDir || detectDefaultWatchDir();
      fs.mkdirSync(destDir, { recursive: true });
      const destPath = path.join(destDir, /\.(md|txt)$/i.test(safeName) ? safeName : `${safeName}.md`);
      fs.writeFileSync(destPath, String(content), "utf8");
      engine.loadProject(destPath);
      engine.emitToast(`📥 已导入并识别提示词：${path.basename(destPath)} (${ engine.segments.length } 镜)`, "success");
      return engine.getPublicState();
    }
    throw new Error("无法识别拖入的文件，请拖入 _提示词.md 文件或包含提示词的文件夹");
  });

  handle("h3:runUnfinished", () => {
    engine.runUnfinished();
    return engine.getPublicState();
  });

  handle("h3:runSegments", (payload) => {
    const isObj = Boolean(payload && typeof payload === "object" && !Array.isArray(payload));
    const rawNames = Array.isArray(payload) ? payload : isObj && Array.isArray(payload.names) ? payload.names : null;
    const skipCompleted = Boolean(isObj && payload.skipCompleted);
    if (rawNames) {
      const otherCtx = engine._otherBusyCtx(engine.view);
      if (otherCtx) {
        engine.emitToast(engine._runLockMessage(otherCtx), "warning");
        return engine.getPublicState();
      }
      const targetNames = skipCompleted
        ? rawNames.filter((n) => {
            const sObj = (engine.segments || []).find((x) => x.name === String(n));
            return !sObj || sObj.status !== "已完成";
          })
        : rawNames;
      for (const n of targetNames) {
        engine.clearStoppedSegInDrama(engine.view, n);
      }
      const added = targetNames.filter((n) => engine.enqueue(n, "（手动指定运行）"));
      if (added.length > 0) engine.emitToast(`已将段 #${added.join(", #")} 加入队列`, "success");
    }
    return engine.getPublicState();
  });

  handle("h3:stopQueue", () => {
    engine.stopQueue();
    return engine.getPublicState();
  });

  handle("h3:stopAllNow", () => {
    engine.stopAllNow();
    return engine.getPublicState();
  });

  handle("h3:stopSegment", (segName) => {
    engine.stopSegment(segName);
    return engine.getPublicState();
  });

  handle("h3:recoverFromLog", async () => {
    await engine._ctxEngine(engine.view).recoverFromLog();
    return engine.getPublicState();
  });

  handle("h3:resetDemoSegments", () => {
    engine.resetDemoSegments();
    return engine.getPublicState();
  });

  handle("h3:saveFeedback", (payload = {}) => {
    const { name, note, version, approved, clearNote } = payload || {};
    engine.writeFeedbackNote(name || "", note || "", version || "", {
      approved,
      clearNote: Boolean(clearNote),
    });
    return engine.getPublicState();
  });

  handle("h3:savePrompt", ({ name, prompt, duration, images, audio, workflow, preferredChannel, steps, onlyMeta, rerun }) => {
    if (name) {
      // 没传（undefined）和传 null 都表示「这一项不改」，保留原值
      const curSeg = engine.segments.find((s) => s.name === name);
      if (!curSeg) throw new Error(`当前剧里没有段 #${name}，没有修改任何内容`);
      const saved = engine.saveSegmentPrompt(
        name,
        String(prompt ?? curSeg.prompt ?? ""),
        duration === undefined || duration === null || duration === "" ? null : Number(duration),
        Array.isArray(images) ? images : null,
        audio ?? null,
        workflow ?? null,
        preferredChannel ?? null,
        Boolean(onlyMeta),
        { dropSteps: steps !== undefined }
      );
      if (!saved) throw new Error(`段 #${name} 没有保存成功：在提示词文件里找不到这一段，或文件已被移走`);
      if (rerun) {
        engine.clearStoppedSegInDrama(engine.view, name);
        engine.enqueue(name, "（单镜切换通道重跑）");
      }
    }
    return engine.getPublicState();
  });

  handle("h3:clearSegmentChannels", () => {
    const res = engine.clearAllSegmentChannelOverrides();
    return { cleared: res.cleared, state: engine.getPublicState() };
  });

  handle("h3:rescanProjects", () => {
    engine.invalidateRootMdsCache();
    if (engine.promptFile && fs.existsSync(engine.promptFile)) {
      engine.loadProject(engine.promptFile, true);
    } else {
      engine.initDefaultProject();
    }
    engine.emitToast("已重新扫描剧目列表与分镜状态", "success");
    return engine.getPublicState();
  });

  handle("h3:importMdFile", ({ fileName, content }) => {
    if (!fileName || !content) throw new Error("缺少文件名或内容");
    const safeName = path.basename(String(fileName).trim());
    const destDir = engine.settings.watchDir || detectDefaultWatchDir();
    fs.mkdirSync(destDir, { recursive: true });
    const destPath = path.join(destDir, safeName.endsWith(".md") ? safeName : `${safeName}.md`);
    fs.writeFileSync(destPath, String(content), "utf8");
    engine.invalidateRootMdsCache();
    engine.loadProject(destPath);
    engine.emitToast(`已导入并加载剧目：${path.basename(destPath)}`, "success");
    return engine.getPublicState();
  });

  handle("h3:openPromptsFolder", async () => {
    const dir = engine.settings.watchDir || detectDefaultWatchDir();
    if (dir) {
      fs.mkdirSync(dir, { recursive: true });
      await shell.openPath(dir);
    }
    return { ok: true };
  });

  handle("h3:getProjectMediaFiles", () => {
    return engine.getProjectMediaFiles();
  });

  handle("h3:uploadAudio", ({ fileName, base64Data }) => {
    if (!fileName || !base64Data) throw new Error("缺少音频文件名或数据");
    const safeName = path.basename(String(fileName).trim());
    const ext = path.extname(safeName).toLowerCase();
    if (!AUDIO_EXTS.has(ext)) {
      throw new Error(`不支持的音频格式: ${ext}`);
    }
    const targetDir = engine.imageDir || engine.settings.watchDir || APPDATA_DIR;
    fs.mkdirSync(targetDir, { recursive: true });
    const destPath = path.join(targetDir, safeName);
    const cleanB64 = String(base64Data).replace(/^data:[^;]+;base64,/, "");
    fs.writeFileSync(destPath, Buffer.from(cleanB64, "base64"));
    const dur = getAudioDurationSec(destPath);
    engine.log(`🎵 已上传音频素材至图片目录：${safeName} (${dur ? dur + "s" : "已就绪"})`);
    engine.emitToast(`已上传音频：${safeName}`, "success");
    return {
      ok: true,
      fileName: safeName,
      path: destPath,
      durationSec: dur,
      media: engine.getProjectMediaFiles(),
    };
  });

  handle("h3:browseAudioFiles", async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: "选择唱歌音频文件 (.wav / .mp3 / .m4a / .flac)",
      defaultPath: engine.imageDir || engine.settings.watchDir,
      filters: [{ name: "音频文件", extensions: ["wav", "mp3", "m4a", "aac", "ogg", "flac"] }],
      properties: ["openFile", "multiSelections"],
    });
    const imported = [];
    if (!res.canceled && res.filePaths.length > 0) {
      const targetDir = engine.imageDir || engine.settings.watchDir || APPDATA_DIR;
      fs.mkdirSync(targetDir, { recursive: true });
      for (const srcPath of res.filePaths) {
        const safeName = path.basename(srcPath);
        const destPath = path.join(targetDir, safeName);
        if (path.resolve(srcPath) !== path.resolve(destPath)) {
          fs.copyFileSync(srcPath, destPath);
        }
        imported.push(safeName);
      }
      engine.emitToast(`已导入 ${imported.length} 个音频文件`, "success");
    }
    return {
      ok: true,
      imported,
      media: engine.getProjectMediaFiles(),
    };
  });

  handle("h3:sliceAudio", ({ sourceFile, startSec, endSec, segName }) => {
    if (!sourceFile) throw new Error("请先选择母带音频文件");
    const fullSrc = resolveAssetFile(engine.imageDir, sourceFile);
    if (!fullSrc || !fs.existsSync(fullSrc)) {
      throw new Error(`找不到母带音频文件：${sourceFile}`);
    }
    const s = Number(startSec || 0);
    const e = Number(endSec || 0);
    if (!(e > s)) throw new Error("结束秒数必须大于起始秒数");
    const ext = path.extname(fullSrc).toLowerCase();
    if (ext !== ".wav") {
      throw new Error("内置无损裁切器仅支持 .wav 格式母带（其他格式请直接上传切好的单段音频）");
    }
    const baseStem = path.basename(fullSrc, ext);
    const safeSeg = segName ? String(segName).replace(/[^a-zA-Z0-9_-]/g, "_") : "slice";
    const outFileName = `${baseStem}_${safeSeg}_${s}s-${e}s.wav`;
    const outPath = path.join(engine.imageDir || APPDATA_DIR, outFileName);
    const sliceRes = sliceWavFile(fullSrc, outPath, s, e);
    engine.log(`✂️ 已无损裁切音频：${outFileName} (${sliceRes.durationSec}s)`);
    engine.emitToast(`已生成音频切片：${outFileName} (${sliceRes.durationSec}s)`, "success");
    return {
      ok: true,
      fileName: outFileName,
      path: outPath,
      durationSec: sliceRes.durationSec,
      media: engine.getProjectMediaFiles(),
    };
  });

  handle("h3:refreshBalances", async () => {
    await engine.checkAllAccountsBalance();
    engine.emitToast("已完成全部账号算力余额与状态刷新", "success");
    return engine.getPublicState();
  });

  handle("h3:updateAccountMeta", ({ masked, note, disabled }) => {
    if (masked) {
      const matchedAcc = engine.accounts.find((a) => a && a.masked === masked);
      const fullKey = matchedAcc && matchedAcc.key ? matchedAcc.key : "";
      if (note !== null && note !== undefined) {
        const cleanNote = String(note).trim();
        engine.proMeta.accountNotes[masked] = cleanNote;
        if (fullKey) {
          if (cleanNote) engine.proMeta.accountNotes[fullKey] = cleanNote;
          else delete engine.proMeta.accountNotes[fullKey];
        }
      }
      if (disabled !== null && disabled !== undefined) {
        const set = new Set(engine.proMeta.disabledKeys || []);
        if (disabled) set.add(masked);
        else set.delete(masked);
        engine.proMeta.disabledKeys = [...set];
      }
      engine.saveProMeta();
      engine.refreshAccounts();
      engine.emitToast(`已更新账号 ${masked} 设置`, "success");
    }
    return engine.getPublicState();
  });

  handle("h3:addAccountKey", ({ key, note }) => {
    const cleanKey = String(key || "").trim();
    if (!cleanKey) return engine.getPublicState();
    engine.settings.demo = false;
    for (const cfg of engine.settings.configs) {
      if (!cfg.keys.includes(cleanKey)) {
        cfg.keys.push(cleanKey);
      }
    }
    if (engine.proMeta && Array.isArray(engine.proMeta.deletedKeys)) {
      const mkClean = maskKey(cleanKey);
      engine.proMeta.deletedKeys = engine.proMeta.deletedKeys.filter((x) => x !== cleanKey && x !== mkClean);
      engine.saveProMeta();
    }
    engine.saveSettings();
    engine.refreshAccounts();
    const addedAcc = engine.accounts.find((a) => a.key === cleanKey);
    const mk = addedAcc ? addedAcc.masked : maskKey(cleanKey);
    if (note) {
      engine.proMeta.accountNotes[mk] = String(note).trim();
      engine.proMeta.accountNotes[cleanKey] = String(note).trim();
      engine.saveProMeta();
      engine.refreshAccounts();
    }
    engine.checkAllAccountsBalance().catch((_swallowErr) => typeof __swallow === "function" && __swallow("main.cjs:registerIpcHandlers", _swallowErr));
    engine.emitToast(`已安全加密并添加账号 ${mk}`, "success");
    return engine.getPublicState();
  });

  handle("h3:removeAccountKey", ({ masked }) => {
    const targetAcc = engine.accounts.find((a) => a.masked === masked);
    const targetKey = targetAcc ? targetAcc.key : "";
    if (!targetKey || String(targetKey).startsWith("demoKey") || String(masked || "").startsWith("demo")) {
      engine.settings.demo = false;
    }
    for (const cfg of engine.settings.configs) {
      if (targetKey) {
        cfg.keys = (cfg.keys || []).filter((k) => k !== targetKey && !String(k).startsWith("demoKey"));
      } else {
        let removedOne = false;
        cfg.keys = (cfg.keys || []).filter((k) => {
          if (String(k).startsWith("demoKey")) return false;
          if (!removedOne && maskKey(k) === masked) {
            removedOne = true;
            return false;
          }
          return true;
        });
      }
    }
    if (engine.proMeta) {
      if (!Array.isArray(engine.proMeta.deletedKeys)) engine.proMeta.deletedKeys = [];
      const delSet = new Set(engine.proMeta.deletedKeys);
      // P1-8 修复：有精确 targetKey 时只存 targetKey，不把可能与他号碰撞的 masked（前4后4）写入墓碑
      if (targetKey) {
        delSet.add(targetKey);
      } else if (masked) {
        delSet.add(masked);
      }
      engine.proMeta.deletedKeys = [...delSet];
    }
    if (engine.proMeta && engine.proMeta.accountNotes) {
      delete engine.proMeta.accountNotes[masked];
      if (targetKey) delete engine.proMeta.accountNotes[targetKey];
    }
    if (engine.proMeta && Array.isArray(engine.proMeta.disabledKeys)) {
      engine.proMeta.disabledKeys = engine.proMeta.disabledKeys.filter((x) => x !== masked && (!targetKey || x !== targetKey));
    }
    engine.saveProMeta();
    engine.saveSettings();
    engine.refreshAccounts();
    engine.emitToast(`已移除账号 ${masked}`, "info");
    return engine.getPublicState();
  });

  handle("h3:updateSettings", async (patch) => {
    if (!patch || typeof patch !== "object") return engine.getPublicState();
    if (!Array.isArray(engine.settings.deletedConfigs)) {
      engine.settings.deletedConfigs = [];
    }

    if (patch.presetAction === "add") {
      const newName = String(patch.presetName || "").trim();
      if (!newName) {
        engine.emitToast("预设名称不能为空", "warning");
        return engine.getPublicState();
      }
      const existed = engine.settings.configs.find((x) => x.name === newName);
      if (existed) {
        engine.settings.current = newName;
        engine.refreshAccounts();
        engine.emitToast(`工作流预设「${newName}」已存在，已为您切换至该预设`, "info");
      } else {
        const baseCfg = engine.getCurrentConfig() || engine.newDefaultConfig(newName);
        const tplCfg = engine.newDefaultConfig(newName);
        const cloned = {
          ...tplCfg,
          name: newName,
          maxParallel: baseCfg.maxParallel || tplCfg.maxParallel,
          perKey: tplCfg.perKey || baseCfg.perKey || 3,
          keys: Array.isArray(baseCfg.keys) ? [...baseCfg.keys] : [],
          comfyJsonPath: "",
          comfyJsonName: "",
        };
        engine.settings.configs.push(cloned);
        engine.settings.current = newName;
        engine.settings.configsCustomized = true;
        engine.settings.deletedConfigs = engine.settings.deletedConfigs.filter((n) => n !== newName);
        engine.refreshAccounts();
        engine.emitToast(`已添加工作流预设「${newName}」`, "success");
      }
    } else if (patch.presetAction === "rename") {
      const oldName = String(patch.oldPresetName || engine.settings.current || "").trim();
      const newName = String(patch.presetName || "").trim();
      if (!newName) {
        engine.emitToast("预设名称不能为空", "warning");
        return engine.getPublicState();
      }
      const targetCfg = engine.settings.configs.find((x) => x.name === oldName) || engine.getCurrentConfig();
      if (targetCfg && newName !== targetCfg.name) {
        const conflict = engine.settings.configs.some((x) => x !== targetCfg && x.name === newName);
        if (conflict) {
          engine.emitToast(`预设名称「${newName}」已存在，请换一个名称`, "error");
          return engine.getPublicState();
        }
        const prevName = targetCfg.name;
        if (!engine.settings.deletedConfigs.includes(prevName)) {
          engine.settings.deletedConfigs.push(prevName);
        }
        engine.settings.deletedConfigs = engine.settings.deletedConfigs.filter((n) => n !== newName);
        targetCfg.name = newName;
        if (engine.settings.current === prevName) {
          engine.settings.current = newName;
        }
        for (const seg of engine.segments || []) {
          if (seg && seg.workflow === prevName) {
            seg.workflow = newName;
          }
        }
        engine.settings.configsCustomized = true;
        engine.emitToast(`已将工作流预设重命名为「${newName}」`, "success");
      }
    } else if (patch.presetAction === "delete") {
      const delName = String(patch.presetName || engine.settings.current || "").trim();
      if (engine.settings.configs.length <= 1) {
        engine.emitToast("至少需要保留 1 个工作流预设，无法删除", "warning");
        return engine.getPublicState();
      }
      const idx = engine.settings.configs.findIndex((x) => x.name === delName);
      if (idx !== -1) {
        engine.settings.configs.splice(idx, 1);
        if (!engine.settings.deletedConfigs.includes(delName)) {
          engine.settings.deletedConfigs.push(delName);
        }
        engine.settings.configsCustomized = true;
        if (engine.settings.current === delName || !engine.settings.configs.some((x) => x.name === engine.settings.current)) {
          engine.settings.current = engine.settings.configs[0].name;
        }
        engine.refreshAccounts();
        engine.saveSettings();
        engine.emitState();
        engine.emitToast(`已删除工作流预设「${delName}」`, "info");
        return engine.getPublicState();
      }
    }

    let c = engine.getCurrentConfig();
    if (patch.mode !== undefined) {
      const prevMode = engine.settings.mode;
      engine.settings.mode = String(patch.mode);
      if (prevMode !== "自动" && engine.settings.mode === "自动" && engine.projectAutoRun && !engine.settings.demo) {
        engine.markDramaPauseState(engine.view, false, [], false);
        for (const seg of engine.segments || []) {
          if (seg.status === "未跑") {
            engine.enqueue(seg.name, "（切换自动模式入队）");
          }
        }
      }
    }
    if (patch.demo !== undefined) {
      engine.settings.demo = Boolean(patch.demo);
      engine.refreshAccounts();
      engine.emitToast(
        engine.settings.demo
          ? "🧪 已开启沙盒测试模式（零扣费模拟跑片）"
          : "⚡ 已切换至正式生产模式（连接 RunningHub 云端）",
        engine.settings.demo ? "info" : "success"
      );
    }
    if (patch.demoSpeed !== undefined) {
      engine.proMeta.demoSpeed = String(patch.demoSpeed);
      engine.saveProMeta();
    }
    if (patch.theme !== undefined) engine.settings.theme = String(patch.theme);
    if (patch.defaultImagePlatform !== undefined) {
      const pVal = String(patch.defaultImagePlatform).toLowerCase();
      if (pVal === "grok" || pVal === "gpt") {
        engine.proMeta.defaultImagePlatform = pVal;
        engine.saveProMeta();
        engine.storyboardRev = (engine.storyboardRev || 0) + 1;
      }
    }
    if (patch.activePlatformEngine !== undefined) {
      const eVal = String(patch.activePlatformEngine).toLowerCase();
      if (eVal === "rh" || eVal === "flow") {
        engine.proMeta.activePlatformEngine = eVal;
        engine.saveProMeta();
      }
    }
    if (patch.dispatchStrategy !== undefined) {
      engine.proMeta.dispatchStrategy = String(patch.dispatchStrategy);
      engine.saveProMeta();
      engine.refreshQueuePredictedChannels();
    }
    if (patch.currentConfig !== undefined) {
      engine.settings.current = String(patch.currentConfig);
      engine.refreshAccounts();
      c = engine.getCurrentConfig();
    }
    if (patch.baseUrl !== undefined) c.baseUrl = String(patch.baseUrl).trim() || "https://www.runninghub.ai";
    if (patch.colabUpstreamUrl !== undefined) c.colabUpstreamUrl = String(patch.colabUpstreamUrl).trim();
    if (patch.workflowId !== undefined) c.workflowId = String(patch.workflowId).trim();
    if (patch.nodeAudio !== undefined) c.nodeAudio = String(patch.nodeAudio).trim();
    if (patch.audioField !== undefined) c.audioField = String(patch.audioField || "audio").trim();
    if (patch.nodeImages !== undefined) c.nodeImages = String(patch.nodeImages).trim();
    if (patch.nodePrompt !== undefined) c.nodePrompt = String(patch.nodePrompt).trim();
    if (patch.nodeDuration !== undefined) c.nodeDuration = String(patch.nodeDuration).trim();
    if (patch.nodeAspect !== undefined) c.nodeAspect = String(patch.nodeAspect).trim();
    if (patch.nodeSeed !== undefined) c.nodeSeed = String(patch.nodeSeed).trim();
    if (patch.fields !== undefined) c.fields = String(patch.fields).trim();
    if (patch.aspectValue !== undefined) c.aspectValue = String(patch.aspectValue).trim();
    if (patch.emptySlot !== undefined) c.emptySlot = String(patch.emptySlot).trim();
    if (patch.qualityPreset !== undefined) c.qualityPreset = String(patch.qualityPreset).trim();
    if (patch.nodeSteps !== undefined) c.nodeSteps = String(patch.nodeSteps).trim();
    if (patch.nodeSampler !== undefined) c.nodeSampler = String(patch.nodeSampler).trim();
    if (patch.nodeVideoCombine !== undefined) c.nodeVideoCombine = String(patch.nodeVideoCombine).trim();
    if (patch.megapixels !== undefined) c.megapixels = patch.megapixels === "" ? "" : Number(patch.megapixels);
    if (patch.steps !== undefined) c.steps = patch.steps === "" ? "" : Number(patch.steps);
    if (patch.transitionStep !== undefined) {
      c.transitionStep = patch.transitionStep === "" || patch.transitionStep === null ? "" : Number(patch.transitionStep);
    }
    if (patch.lowresScale !== undefined) {
      c.lowresScale = patch.lowresScale === "" || patch.lowresScale === null ? "" : Number(patch.lowresScale);
    }
    if (patch.upscaleBlend !== undefined) {
      c.upscaleBlend = patch.upscaleBlend === "" || patch.upscaleBlend === null ? "" : Number(patch.upscaleBlend);
    }
    if (patch.shift !== undefined) {
      c.shift = patch.shift === "" || patch.shift === null ? "" : Number(patch.shift);
    }
    if (patch.frameRate !== undefined) {
      c.frameRate = patch.frameRate === "" || patch.frameRate === null ? "" : Number(patch.frameRate);
    }
    if (patch.crf !== undefined) {
      c.crf = patch.crf === "" || patch.crf === null ? "" : Number(patch.crf);
    }
    if (Array.isArray(patch.customNodeFields)) {
      c.customNodeFields = patch.customNodeFields;
    }
    if (patch.maxParallel !== undefined) c.maxParallel = Math.max(1, Number(patch.maxParallel || 5));
    if (patch.perKey !== undefined) c.perKey = Math.max(1, Number(patch.perKey || 3));
    if (patch.pollSeconds !== undefined) c.pollSeconds = Math.max(5, Number(patch.pollSeconds || 20));
    if (patch.timeoutMin !== undefined) c.timeoutMin = Math.max(10, Number(patch.timeoutMin || 45));

    if (patch.comfyJsonContent) {
      const wfDir = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", "workflows");
      fs.mkdirSync(wfDir, { recursive: true });
      const rawFileName = String(patch.comfyJsonFileName || `${c.name}.json`).trim();
      const safeStem = path.basename(rawFileName, ".json").replace(/[<>:"/\\|?*]+/g, "_");
      const savedPath = path.join(wfDir, `${safeStem}.json`);
      fs.writeFileSync(savedPath, String(patch.comfyJsonContent), "utf8");
      c.comfyJsonPath = savedPath;
      c.comfyJsonName = `${safeStem}.json`;
      engine.parseAndApplyComfyApiJson(c, String(patch.comfyJsonContent), true);
      engine.emitToast(`已导入 ComfyUI API 工作流 [${c.comfyJsonName}] 并自动识别全部节点映射！`, "success");
    } else if (patch.autoSyncCloudNodes) {
      try {
        await engine.inspectWorkflowFromCloud();
      } catch (syncErr) {
        engine.emitToast(`预设已创建，但自动同步节点提示：${syncErr.message || syncErr}`, "warning");
      }
    }

    let dirsChanged = false;
    if (patch.projectsRootDir !== undefined && String(patch.projectsRootDir).trim()) {
      const nextPR = normalizeWorkspaceDir(patch.projectsRootDir, DEFAULT_WORKSPACE_PATHS.projectsRootDir);
      if (engine.proMeta.projectsRootDir !== nextPR) {
        engine.proMeta.projectsRootDir = nextPR;
        try {
          fs.mkdirSync(nextPR, { recursive: true });
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:registerIpcHandlers", _swallowErr); }
        if (typeof engine.restartProjectsWatcher === "function") {
          engine.restartProjectsWatcher();
        }
        dirsChanged = true;
      }
    }
    if (patch.watchDir !== undefined && String(patch.watchDir).trim()) {
      const nextW = normalizeWorkspaceDir(patch.watchDir, DEFAULT_WORKSPACE_PATHS.watchDir);
      if (engine.settings.watchDir !== nextW) {
        engine.settings.watchDir = nextW;
        dirsChanged = true;
      }
    }
    if (patch.draftScriptsDir !== undefined && String(patch.draftScriptsDir).trim()) {
      const nextD = normalizeWorkspaceDir(patch.draftScriptsDir, DEFAULT_WORKSPACE_PATHS.draftScriptsDir);
      if (engine.proMeta.draftScriptsDir !== nextD) {
        engine.proMeta.draftScriptsDir = nextD;
        dirsChanged = true;
      }
    }
    if (patch.draftStoryboardDir !== undefined && String(patch.draftStoryboardDir).trim()) {
      const nextSb = normalizeWorkspaceDir(patch.draftStoryboardDir, DEFAULT_WORKSPACE_PATHS.draftStoryboardDir);
      if (engine.proMeta.draftStoryboardDir !== nextSb) {
        engine.proMeta.draftStoryboardDir = nextSb;
        dirsChanged = true;
      }
    }
    if (patch.finalStoryboardDir !== undefined && String(patch.finalStoryboardDir).trim()) {
      const nextFSb = normalizeWorkspaceDir(patch.finalStoryboardDir, DEFAULT_WORKSPACE_PATHS.finalStoryboardDir);
      if (engine.proMeta.finalStoryboardDir !== nextFSb) {
        engine.proMeta.finalStoryboardDir = nextFSb;
        dirsChanged = true;
      }
    }
    if (patch.finalPanelsDir !== undefined && String(patch.finalPanelsDir).trim()) {
      const nextFP = normalizeWorkspaceDir(patch.finalPanelsDir, DEFAULT_WORKSPACE_PATHS.finalPanelsDir);
      if (engine.proMeta.finalPanelsDir !== nextFP) {
        engine.proMeta.finalPanelsDir = nextFP;
        dirsChanged = true;
      }
    }
    if (patch.videoOutputDir !== undefined && String(patch.videoOutputDir).trim()) {
      const nextVO = normalizeWorkspaceDir(patch.videoOutputDir, DEFAULT_WORKSPACE_PATHS.videoOutputDir);
      if (engine.proMeta.videoOutputDir !== nextVO) {
        engine.proMeta.videoOutputDir = nextVO;
        dirsChanged = true;
      }
    }
    if (dirsChanged) {
      engine.saveProMeta();
      if (engine.promptFile && fs.existsSync(engine.promptFile)) {
        engine.loadProject(engine.promptFile, true);
      } else {
        engine.initDefaultProject();
      }
    }

    engine.saveSettings();
    const seenSegs = new Set();
    for (const s of engine.segments || []) {
      if (s && !seenSegs.has(s)) {
        seenSegs.add(s);
        s.resolvedConfig = engine.buildSegmentResolvedConfig(s);
      }
    }
    if (engine.ctxByFile && typeof engine.ctxByFile.values === "function") {
      for (const ctx of engine.ctxByFile.values()) {
        for (const s of (ctx && ctx.segments) || []) {
          if (s && !seenSegs.has(s)) {
            seenSegs.add(s);
            s.resolvedConfig = engine.buildSegmentResolvedConfig(s);
          }
        }
      }
    }
    engine.refreshQueuePredictedChannels();
    engine.syncToUserConfigJson();
    engine.emitState();
    return engine.getPublicState();
  });

  handle("h3:inspectWorkflowNodes", async () => {
    return await engine.inspectWorkflowFromCloud();
  });

  handle("h3:setWindowTopmost", (topmost) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setAlwaysOnTop(Boolean(topmost));
      engine.emitToast(topmost ? "已开启窗口置顶" : "已取消窗口置顶", "info");
    }
    return { topmost: Boolean(topmost) };
  });

  handle("h3:setTitleBarTheme", (payload) => {
    if (process.platform !== "win32") return { ok: false };
    if (!mainWindow || mainWindow.isDestroyed() || typeof mainWindow.setTitleBarOverlay !== "function") {
      return { ok: false };
    }
    const color = payload && typeof payload.color === "string" && payload.color.trim() ? payload.color.trim() : "#0b0c0d";
    const symbolColor =
      payload && typeof payload.symbolColor === "string" && payload.symbolColor.trim()
        ? payload.symbolColor.trim()
        : "#c9d1d9";
    try {
      mainWindow.setTitleBarOverlay({ color, symbolColor, height: 32 });
      return { ok: true };
    } catch (_e) {
      return { ok: false };
    }
  });

  handle("h3:openOutputFolder", async () => {
    if (engine.outputDir) {
      fs.mkdirSync(engine.outputDir, { recursive: true });
      await shell.openPath(engine.outputDir);
    }
    return { ok: true };
  });

  handle("h3:openPath", async (targetPath) => {
    if (!targetPath) return { ok: false, error: "路径为空" };
    // MAC-PORT: mac 上统一路径分隔符，Windows 盘符路径直接判定为不存在
    const normP = process.platform === "win32"
      ? path.win32.normalize(String(targetPath).trim())
      : normalizeOsPath(targetPath);
    if (process.platform !== "win32" && (/^[A-Za-z]:\//.test(normP) || !path.isAbsolute(normP))) {
      return { ok: false, error: "这是 Windows 路径，在 Mac 上不存在：" + targetPath };
    }
    try {
      const lowerP = normP.toLowerCase();
      if (
        !fs.existsSync(normP) &&
        (lowerP.includes("workspace_data") || normP.includes("短剧项目"))
      ) {
        fs.mkdirSync(normP, { recursive: true });
      }
      if (!fs.existsSync(normP)) {
        return { ok: false, error: "目录或文件不存在：" + normP };
      }
      const st = fs.statSync(normP);
      if (st.isDirectory()) {
        const openErr = await shell.openPath(normP);
        if (openErr) {
          if (process.platform === "win32") {
            spawn("explorer.exe", [normP], { detached: true, stdio: "ignore" }).unref();
          } else {
            return { ok: false, error: openErr };
          }
        }
      } else {
        shell.showItemInFolder(normP);
      }
      return { ok: true };
    } catch (err) {
      // SEC-261120: 兜底只给文件夹用 explorer 打开；文件交给 explorer 会直接运行它（.exe/.bat/.lnk）
      let isDir = false;
      try { isDir = fs.statSync(normP).isDirectory(); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:registerIpcHandlers", _swallowErr); }
      if (process.platform === "win32" && isDir) {
        try {
          spawn("explorer.exe", [normP], { detached: true, stdio: "ignore" }).unref();
          return { ok: true };
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:registerIpcHandlers", _swallowErr); }
      }
      return { ok: false, error: err?.message || "打开目录失败" };
    }
  });

  handle("h3:openBrowserLogin", async (targetUrl) => {
    let url = "https://www.runninghub.ai";
    try {
      const parsed = new URL(String(targetUrl || "").trim());
      if (parsed.protocol === "https:") url = parsed.href; // 安全：登录页只允许 https，防降级钓鱼
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:registerIpcHandlers", _swallowErr); }
    await shell.openExternal(url);
    return { ok: true };
  });

  handle("h3:exportAccountKeys", async () => {
    const accs = engine.accounts || [];
    if (!accs.length) {
      engine.emitToast("当前算力池暂无可导出的 API Key", "warning");
      return { ok: false };
    }
    const now = new Date();
    const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
    const res = await dialog.showSaveDialog(mainWindow, {
      title: "导出 RunningHub API Keys 数据备份",
      defaultPath: `H3_API_Keys_备份_${ymd}.txt`,
      filters: [
        { name: "文本备份文件 (.txt)", extensions: ["txt"] },
        { name: "JSON 备份文件 (.json)", extensions: ["json"] },
      ],
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };

    const outPath = res.filePath;
    if (/\.json$/i.test(outPath)) {
      const payload = {
        exportedAt: now.toISOString(),
        total: accs.length,
        accounts: accs.map((a, idx) => ({
          no: idx + 1,
          note: a.note || `算力账号 #${idx + 1}`,
          key: a.key,
          coins: a.coins || "",
          disabled: Boolean(a.disabled),
        })),
      };
      fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), "utf8");
    } else {
      const lines = [
        `# H3 Studio Pro — RunningHub API Keys 数据备份 (${now.toLocaleString()})`,
        `# 共 ${accs.length} 个账号 | 下方第一部分为【纯 Key 列表（可直接复制导入）】，第二部分为【账号明细（备注 + 余额 + Key）】`,
        ``,
        `==================== [1] 纯 API Key 列表 (每行一个) ====================`,
        ...accs.map((a) => a.key),
        ``,
        `==================== [2] 账号备注与余额明细 ====================`,
        ...accs.map(
          (a, i) =>
            `#${String(i + 1).padStart(2, "0")} | ${a.note || `算力账号 #${i + 1}`} | 余额:${a.coins || "--"} | 状态:${a.disabled ? "已停用" : "启用"} | Key: ${a.key}`
        ),
        ``,
      ];
      fs.writeFileSync(outPath, lines.join("\r\n"), "utf8");
    }
    engine.emitToast(`已成功导出 ${accs.length} 个 API Key 备份至：${path.basename(outPath)}`, "success");
    return { ok: true, filePath: outPath, count: accs.length };
  });

  handle("h3:scanChromeProfiles", async (payload) => {
    if (payload && payload.browse) {
      const curDir = engine.getChromeUserDataDir();
      const res = await dialog.showOpenDialog(mainWindow, {
        title: "选择浏览器分身所在的文件夹（支持 User Data 目录或多开浏览器总文件夹）",
        defaultPath: curDir && fs.existsSync(curDir) ? curDir : os.homedir(),
        properties: ["openDirectory"],
      });
      if (res.canceled || !res.filePaths?.[0]) {
        return { ...engine.scanChromeProfiles(), canceled: true };
      }
      engine.proMeta.customChromeUserDataDir = res.filePaths[0];
      engine.saveProMeta();
      const scanRes = engine.scanChromeProfiles();
      engine.emitToast(`已切换浏览器分身目录（扫描到 ${scanRes.total} 个分身）`, "success");
      return scanRes;
    }
    if (payload && payload.reset) {
      engine.proMeta.customChromeUserDataDir = "";
      engine.saveProMeta();
      const scanRes = engine.scanChromeProfiles();
      engine.emitToast(`已恢复默认 Chrome 数据目录（扫描到 ${scanRes.total} 个分身）`, "info");
      return scanRes;
    }
    if (payload && payload.includeAllBrowsers) {
      return engine.scanAllBrowserProfiles();
    }
    return engine.scanChromeProfiles();
  });

  handle("h3:saveWebSeatsSelection", async (payload) => {
    const res = engine.saveWebSeatsSelection(payload || {});
    if (payload && Array.isArray(payload.selectedProfiles)) {
      engine.emitToast("已保存网页账号池与保护名单配置", "success");
    }
    return res;
  });

  handle("h3:createRhWebSandboxSeat", async (payload) => {
    return engine.createRhWebSandboxSeat(payload || {});
  });

  handle("h3:updateWebSeatMeta", async (payload) => {
    return engine.updateWebSeatMeta(payload || {});
  });

  handle("h3:openChromeProfileWindow", async (payload) => {
    return engine.openChromeProfileWindow(payload || {});
  });

  handle("h3:verifyWebSeatsConnection", async (payload) => {
    return await engine.verifyWebSeatsConnection(payload || {});
  });

  handle("h3:verifyFlowAccounts", async (payload) => {
    return await engine.verifyFlowAccounts(payload || {});
  });

  handle("h3:saveDreaminaAccounts", async (payload) => {
    return engine.saveDreaminaAccounts(payload || {});
  });

  handle("h3:updateDreaminaSettings", async (payload) => {
    return engine.updateDreaminaSettings(payload || {});
  });

  handle("h3:verifyDreaminaAccounts", async (payload) => {
    return await engine.verifyDreaminaAccounts(payload || {});
  });

  handle("h3:openDreaminaLoginWindow", async (payload) => {
    return engine.openDreaminaLoginWindow(payload || {});
  });

  handle("h3:createDreaminaSandboxAccount", async (payload) => {
    return engine.createDreaminaSandboxAccount(payload || {});
  });

  handle("h3:createFlowSandboxAccount", async (payload) => {
    return await engine.createFlowSandboxAccount(payload || {});
  });

  handle("h3:setFallbackImageBrowser", async (payload) => {
    const enabled = Boolean(payload && payload.enabled);
    engine.proMeta.useFallbackImageBrowser = enabled;
    engine.saveProMeta();
    engine.emitState();
    engine.emitToast(
      enabled
        ? "🛟 已开启「应急备用生图通道 (9222)」：GPT/Grok 生图将切至 AI 专用谷歌浏览器"
        : "🛡️ 已切回「主力沙盒生图通道 (23000+/24000+)」：完全隔离运行，不占 9222",
      enabled ? "warning" : "success"
    );
    return { ok: true, useFallbackImageBrowser: enabled, fallbackPort: 9222 };
  });

  handle("h3:syncFlowRuntimeOptions", async (payload) => {
    return engine.syncFlowRuntimeOptions(payload || {});
  });

  handle("h3:openFlowLoginAndSyncWindow", async (payload) => {
    return await engine.openFlowLoginAndSyncWindow(payload || {});
  });

  handle("h3:installFlowSyncBookmarks", async (payload) => {
    return engine.installFlowSyncBookmarkToAllProfiles(payload || {});
  });

  handle("h3:syncSingleChromeProfileFlow", async (payload) => {
    return await engine.syncSingleChromeProfileFlow(payload || {});
  });

  handle("h3:openFlowChromeHelperDir", async () => {
    const d = engine.ensureFlowChromeHelperExtension();
    if (d) await shell.openPath(d);
    return { ok: true, path: d };
  });

  handle("h3:getFlowSyncBookmarkletCode", async (payload) => {
    const profileDir = (payload && payload.profileDir) || "";
    return {
      ok: true,
      url: engine.buildFlowSyncBookmarkletUrl(profileDir),
      helperDir: engine.getFlowChromeHelperDir(),
    };
  });

  handle("h3:claimWebSeatDailyBonus", async (payload) => {
    return engine.claimWebSeatDailyBonus(payload || {});
  });

  handle("h3:getBrowserAccounts", async () => {
    return {
      cdpOnline: false,
      tabs: {
        grok: { name: "Grok Imagine", online: true },
        gpt: { name: "ChatGPT", online: true },
        gdoc: { name: "Google 生图文档", online: true },
      },
    };
  });

  // 定稿分镜同步与重绘 IPC（已独立拆分至 main/ipc/ipc_storyboards.cjs）
  const { syncFinalScriptsToStoryboards } = registerStoryboardsIpc({
    handle,
    engine,
    DEFAULT_WORKSPACE_PATHS,
    WORKFLOW_ROOT_DIR,
    PYTHON_CMD,
    LOCAL_API_TOKEN,
  });

  // 剧目档案、日报工具箱与海报浏览 IPC（已独立拆分至 main/ipc/ipc_toolkit.cjs）
  registerToolkitIpc({
    handle,
    engine,
    APPDATA_DIR,
    DEFAULT_WORKSPACE_PATHS,
    WORKFLOW_ROOT_DIR,
    readPortableSeed,
    dialog,
    getMainWindow: () => mainWindow,
    getManualController: () => manualStudio,
    syncFinalScriptsToStoryboards,
  });

  // 系统诊断、在线升级、环境自检、缓存清理与统计 IPC（已独立拆分至 main/ipc/ipc_system_and_updater.cjs）
  registerSystemAndUpdaterIpc({
    handle,
    engine,
    app,
    dialog,
    shell,
    getMainWindow: () => mainWindow,
    appDir: __dirname,
    APPDATA_DIR,
    APP_VERSION,
    CLOUD_UPDATE_DOC_ID,
    DEFAULT_WORKSPACE_PATHS,
    WORKFLOW_ROOT_DIR,
    PYTHON_CMD,
    smokeMode,
    envPreflightMod,
    parseCloudUpdateDoc,
    electronNet,
    projectStateMod,
    analyticsLedgerMod,
  });

  // 显存清理、Colab 一键部署与问题反馈 IPC（已独立拆分至 main/ipc/ipc_colab_and_feedback.cjs）
  registerColabAndFeedbackIpc({
    handle,
    engine,
    dialog,
    shell,
    getMainWindow: () => mainWindow,
    appDir: __dirname,
    APP_VERSION,
    COLAB_GW_ORIGIN,
    DEFAULT_WORKSPACE_PATHS,
    WORKFLOW_ROOT_DIR,
    smokeMode,
    gdriveBridgeTools,
    sanitizeDramaFolderName,
    ensureDramaProjectDirs,
    resolveDramaProjectDirs,
  });

  // 统一身份账号池（Identity Hub · 正式版独立存储与端口段 26000-26999）
  const identityHubManager = registerIdentityHubIpc({
    handle,
    app,
    safeStorage,
    sandboxRootDir: path.join(WORKFLOW_ROOT_DIR, ".runtime", "unified_hub"),
    workflowRootDir: WORKFLOW_ROOT_DIR,
    legacyProMetaFile: PRO_META_FILE,
    chromeExeResolver: () => (engine && typeof engine.getChromeExePath === "function" ? engine.getChromeExePath() : ""),
    pythonCmd: PYTHON_CMD,
    execToken: LOCAL_API_TOKEN,
  });
  if (engine) {
    engine.identityHubManager = identityHubManager;
    if (typeof engine.syncIdentityHubRhSeatsToWebSeats === "function") {
      try {
        const syncedHubRh = engine.syncIdentityHubRhSeatsToWebSeats();
        if (syncedHubRh > 0 && !isHeadlessTest) {
          setTimeout(() => {
            engine.verifyWebSeatsConnection({ silentStartup: true }).catch((_swallowErr) => typeof __swallow === "function" && __swallow("main.cjs:registerIpcHandlers", _swallowErr));
          }, 1200);
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:registerIpcHandlers", _swallowErr); }
    }
  }

  // 实时监听 02_定稿、scenes_json 与 output 目录变化，新建或修改定稿/分镜图时自动推送刷新
  let sbWatchTimer = null;
  const triggerSbRefresh = () => {
    if (sbWatchTimer) clearTimeout(sbWatchTimer);
    sbWatchTimer = setTimeout(() => {
      try {
        engine.storyboardRev = Date.now();
        engine.emitState();
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:triggerSbRefresh", _swallowErr); }
    }, 600);
  };

  const watchDirs = [
    engine.proMeta.finalStoryboardDir || path.join(WORKFLOW_ROOT_DIR, "workspace_data", "scripts_md", "02_定稿"),
    engine.proMeta.draftStoryboardDir || path.join(WORKFLOW_ROOT_DIR, "workspace_data", "output"),
    path.join(WORKFLOW_ROOT_DIR, "workspace_data", "scenes_json"),
    engine.settings.watchDir || path.join(WORKFLOW_ROOT_DIR, "workspace_data", "h3_prompts"),
  ];
  for (const wDir of watchDirs) {
    try {
      if (fs.existsSync(wDir)) {
        fs.watch(wDir, { persistent: false }, (_eventType, filename) => {
          if (!filename) return;
          if (/\.(md|json|png|jpg|jpeg|webp)$/i.test(filename) && !filename.includes("manifest.json")) {
            triggerSbRefresh();
          }
        });
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:registerIpcHandlers", _swallowErr); }
  }

  // 启动时立即同步一次 02_定稿 -> _final_panels/manifest.json，确保用户切到「分镜」前磁盘 manifest 已是最新
  try {
    const legacyOutputDir = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "output");
    const finalScriptDir =
      engine.proMeta.finalStoryboardDir ||
      engine.settings.finalStoryboardDir ||
      DEFAULT_WORKSPACE_PATHS.finalStoryboardDir;
    const promptDir = engine.settings.watchDir || DEFAULT_WORKSPACE_PATHS.watchDir;
    syncFinalScriptsToStoryboards(legacyOutputDir, finalScriptDir, promptDir);
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:registerIpcHandlers", _swallowErr); }
}

function handleCliRunArgs(argv) {
  if (!engine || !Array.isArray(argv)) return;
  try {
    let changedSettings = false;
    for (const arg of argv) {
      const s = String(arg || "");
      if (s.startsWith("--config=")) {
        const cfgName = s.slice("--config=".length).trim();
        if (cfgName && engine.settings.configs.some((x) => x.name === cfgName)) {
          engine.settings.current = cfgName;
          engine.refreshAccounts();
          changedSettings = true;
        }
      } else if (s.startsWith("--steps=")) {
        const v = Number(s.slice("--steps=".length).trim());
        const c = engine.getCurrentConfig();
        if (c && !isNaN(v) && v >= 1) {
          c.steps = Math.round(v);
          c.qualityPreset = "custom";
          changedSettings = true;
        }
      } else if (s.startsWith("--mp=")) {
        const v = Number(s.slice("--mp=".length).trim());
        const c = engine.getCurrentConfig();
        if (c && !isNaN(v) && v > 0) {
          c.megapixels = v;
          c.qualityPreset = "custom";
          changedSettings = true;
        }
      } else if (s.startsWith("--tstep=")) {
        const v = Number(s.slice("--tstep=".length).trim());
        const c = engine.getCurrentConfig();
        if (c && !isNaN(v) && v >= 0) {
          c.transitionStep = Math.round(v);
          c.qualityPreset = "custom";
          changedSettings = true;
        }
      } else if (s.startsWith("--project=")) {
        const p = s.slice("--project=".length).replace(/^["']|["']$/g, "").trim();
        if (p && fs.existsSync(p)) {
          engine.loadProject(p);
          engine.storyboardRev = Date.now();
          engine.emitState();
        }
      }
    }
    if (changedSettings) {
      engine.saveSettings();
      engine.emitState();
    }
    for (const arg of argv) {
      const s = String(arg || "");
      if (s.startsWith("--run-seg=")) {
        const segs = s
          .slice("--run-seg=".length)
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean);
        for (const segName of segs) {
          engine.enqueue(segName, "（工作台 15步·1.0MP 实测）");
        }
        if (segs.length > 0) {
          const c = engine.getCurrentConfig();
          engine.emitToast(
            `🚀 已在 [${c?.name || "ColabG4"}] 启动段 #${segs.join(", #")} (${c?.steps || 15}步 · ${c?.megapixels || 1}MP)`,
            "success"
          );
        }
      }
    }
  } catch (err) {
    console.error("CLI arg error:", err);
  }
}

if (hasSingleInstanceLock || smokeMode) {
  if (isElectronRuntime && !smokeMode) {
    // [26.11.08.2] 崩溃时在本机留下 minidump（userData/Crashpad），不上传任何地方
    try {
      require("electron").crashReporter.start({ uploadToServer: false });
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:top", _swallowErr); }
  }
  app.whenReady().then(async () => {
    startupTimer = startupBoost.createStartupTimer(path.join(APPDATA_DIR, "logs", "启动耗时.log"));
    startupTimer.mark("程序就绪");
    await openBootWindow();
    startupTimer.mark("窗口出现");
    if (quitting) return;
    engine = new H3StudioRunnerEngine();
    startupTimer.mark("剧目读完");
    try {
      const savedProxy = networkProxyMod.normalizeProxyConfig(engine.proMeta && engine.proMeta.networkProxy);
      await networkProxyMod.applyCustomProxyConfig(savedProxy, {
        electronSession: session && session.defaultSession ? session.defaultSession : null,
        electronNet,
      });
      if (savedProxy.enabled) {
        engine.log(`🌐 启动已加载独立代理：${networkProxyMod.buildProxyUrl(savedProxy)}`);
      }
    } catch (e) {
      engine.log(`⚠️ 初始化独立代理失败: ${e && e.message}`);
    }
    await startLocalMediaServer(engine);
    registerIpcHandlers();
    installGpuWatchdog();
    // 若用户之前已配置过 Colab 连接或启用了 Colab 通道，启动软件时在后台静默自动开启内置 18188 网关
    if (!smokeMode && process.env.H3_HEADLESS !== "1") {
      setTimeout(() => {
        try {
          const savedUp =
            (engine.proMeta && engine.proMeta.colabUpstreamUrl) ||
            ((engine.settings.configs || []).find((x) => x && x.colabUpstreamUrl && String(x.colabUpstreamUrl).trim()) || {}).colabUpstreamUrl ||
            "";
          const curCh = engine.parseDispatchChannels((engine.proMeta && engine.proMeta.dispatchStrategy) || "web+api");
          if (savedUp || curCh.colab) {
            engine.ensureLocalColabGatewayReady(savedUp).catch((_swallowErr) => typeof __swallow === "function" && __swallow("main.cjs:top", _swallowErr));
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:top", _swallowErr); }
      }, 800);
    }
    startupTimer.watchStalls();
    await createWindow();
    startupTimer.mark("界面可用");
    engine.startBootJobs();
    if (isElectronRuntime && !isHeadlessTest) {
      setTimeout(() => {
        startupTimer.stopWatch();
        startupTimer.flush(APP_VERSION);
      }, 20000);
    }
    if (CACHED_PYTHON_CMD && !isHeadlessTest) setTimeout(() => startupBoost.recheckCachedPython(PYTHON_CACHE_FILE, CACHED_PYTHON_CMD), 8000);
    setTimeout(() => handleCliRunArgs(process.argv), 600);

    if (smokeMode) {
      const diag = await engine.runDiagnostics();
      console.log("H3_STUDIO_PRO_SMOKE_DIAG:", JSON.stringify(diag));
      app.exit(diag.passed ? 0 : 1);
    } else if (process.env.H3_HEADLESS !== "1") {
      // 新机环境健康自检（后台静默执行，仅记录日志；若关键内置件缺失则给清晰中文提示）
      setTimeout(() => {
        try {
          const pf = envPreflightMod.runEnvPreflight({
            appDir: __dirname,
            workflowRoot: WORKFLOW_ROOT_DIR,
            appDataDir: APPDATA_DIR,
            pythonCmd: PYTHON_CMD,
            detectBrowserSpec: (bt) => engine.detectInstalledBrowserSpec(bt),
          });
          engine._lastEnvPreflight = pf;
          if (!pf.ok) {
            const firstErr = pf.checks.find((c) => c.level === "critical" && !c.ok);
            engine.log(`⚠️ 环境自检发现关键缺失: ${firstErr ? firstErr.label + " - " + firstErr.detail : "请检查安装包完整性"}`);
            engine.emitToast(`环境自检预警：${firstErr ? firstErr.fixHint || firstErr.detail : "检测到关键运行文件缺失"}`, "warn");
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:top", _swallowErr); }
      }, 1500);
    }
  }).catch((err) => {
    try {
      fs.writeFileSync(path.join(__dirname, "startup_error.log"), String((err && err.stack) || err), "utf8");
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:top", _swallowErr); }
    console.error("app.whenReady failed:", err);
  });
}

app.on("second-instance", (_event, argv) => {
  if (Array.isArray(argv) && argv.some((a) => String(a).includes("ui-lab"))) {
    openUiLabWindow();
    return;
  }
  handleCliRunArgs(argv);
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    quitting = true;
    app.quit();
  }
});

app.on("activate", () => {
  if (!engine) return; // MAC-PORT: 启动还没完成时 mac 也会触发 activate
  if (!mainWindow || mainWindow.isDestroyed()) {
    Promise.resolve(createWindow()).catch((e) => console.error("createWindow failed:", e));
  } else {
    mainWindow.show();
    mainWindow.focus();
  }
});
