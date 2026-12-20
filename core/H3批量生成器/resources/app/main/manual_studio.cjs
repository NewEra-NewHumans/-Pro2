const { swallow: __swallow } = require("./core/swallow.cjs");
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const { spawn } = require("child_process");
const rhEnhancedEngine = require("./rh_enhanced_engine.cjs");
const dreaminaEngine = require("./dreamina_engine.cjs");
const rhWorkflowDriver = require("./providers/rh_workflow_driver.cjs");
const analyticsLedger = require("./analytics_ledger.cjs");

const ENGINE_FOLDERS = {
  flow: "flow",
  dreamina: "dreamina",
  higgsfield: "higgsfield",
  colab: "colab",
  rh_api: "rh_api",
  rh_web: "rh_web",
  rh_enhanced: "rh_enhanced",
  grok: "grok",
  gpt: "gpt",
};

const ENGINE_LABELS = {
  flow: "Flow",
  dreamina: "Dreamina",
  higgsfield: "Higgsfield",
  colab: "Colab",
  rh_api: "RH API",
  rh_web: "RH 网页",
  rh_enhanced: "RH-Enhanced",
  grok: "Grok",
  gpt: "GPT",
};

function getTodayDateStr() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function splitList(raw) {
  return String(raw || "")
    .split(/[,，\n|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function resolvePythonExecutable() {
  const candidates = [
    process.env.H3_PYTHON_PATH,
    process.platform === "win32" ? "python" : "python3",
    "python3",
    "python",
  ].filter(Boolean);
  return candidates[0];
}

function inferExtFromUrlOrType(fileUrl, mode) {
  const clean = String(fileUrl || "").split("?")[0].toLowerCase();
  const match = clean.match(/\.(mp4|mov|webm|png|jpg|jpeg|webp)$/);
  if (match) return `.${match[1]}`;
  return mode === "image" ? ".png" : ".mp4";
}

function clampEngineDuration(engineKey, modelName, rawDur) {
  const num = Math.round(Number(rawDur) || 8);
  if (engineKey === "colab") return Math.max(1, Math.min(30, num));
  if (engineKey === "rh_api" || engineKey === "rh_web") return Math.max(1, Math.min(18, num));
  if (engineKey === "rh_enhanced") return Math.max(5, Math.min(15, num));
  if (engineKey === "flow" && /veo/i.test(String(modelName || ""))) return Math.max(4, Math.min(8, num));
  return Math.max(1, Math.min(30, num));
}

const ASPECT_COMBO_MAP = {
  "9:16": "9:16 (Portrait Widescreen)",
  "16:9": "16:9 (Widescreen)",
  "1:1": "1:1 (Square)",
};

function resolveWorkflowAspectValue(shortAspect, configObj, existingInputVal = "") {
  const short = String(shortAspect || "9:16").trim();
  const cfgVal = String((configObj && configObj.aspectValue) || "").trim();
  if (cfgVal && cfgVal.startsWith(short)) return cfgVal;
  const tplVal = String(existingInputVal || "").trim();
  if (tplVal && tplVal.startsWith(short)) return tplVal;
  if ((cfgVal && /\(/.test(cfgVal)) || (tplVal && /\(/.test(tplVal)) || !tplVal) {
    return ASPECT_COMBO_MAP[short] || short;
  }
  return short;
}

// 这几条通道提交后云端会给任务编号：重启后可以凭编号接着取结果
const RESUMABLE_ENGINES = new Set(["rh_api", "rh_web", "rh_enhanced", "colab"]);
const RUNNER_POLL_MS = 3000;
// 执行器每 5 秒更新一次状态文件；连续这么多次都没动，就是真的没在跑了
const RUNNER_DEAD_POLLS = 15;

// task.remote.kind：没有 = 云端任务编号；"runner" = Flow / 即梦的后台执行器；"ext" = 即梦浏览器插件
function canResumeRemote(t) {
  const r = t && t.remote;
  if (!r) return false;
  if (r.kind === "ext") return Boolean(r.jobId);
  return r.kind === "runner" || (Boolean(r.taskId) && RESUMABLE_ENGINES.has(t.engine));
}

function killProcessTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).unref();
    } else {
      process.kill(pid);
    }
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.cjs:killProcessTree", _swallowErr); }
}
const RESUME_GIVE_UP_MS = 10 * 60 * 1000;
const RESUME_RETRY_MS = 20 * 1000;
const LOST_TASK_MAX_MISSES = 40;
const WEB_PAGE_SIZE = 15;
const WEB_MAX_PAGES = 4;
const UNSTOPPABLE_NOTE = "云端停不掉、会照常扣费，所以等片子出来照样收下；不想要就再点一次停止 · ";
// 记账时的剧名栏：手动生成不属于任何一部剧
const MANUAL_LEDGER_NAME = "手动生成";

function createManualStudioController({ engine, workflowRootDir, workbenchExecToken = "", calcFlowCreditCost, emitUpdated, shell, dialog, mainWindow }) {
  const outputRoot = path.join(workflowRootDir, "workspace_data", "manual_outputs");
  const historyPath = path.join(outputRoot, "history.json");
  const activeRunners = new Map();
  const resumeWaits = new Map(); // 还没接上的云端任务：taskId -> { since, nextAt }
  let tasks = [];
  let pumpTimer = null;

  function ensureOutputRoot() {
    fs.mkdirSync(outputRoot, { recursive: true });
  }

  function loadHistory() {
    try {
      ensureOutputRoot();
      if (!fs.existsSync(historyPath)) {
        tasks = [];
        return;
      }
      const raw = fs.readFileSync(historyPath, "utf8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        // 云端已经接单的保持「生成中」，由 resumeRemoteTasks 凭编号接着取结果；其余未完成的标记为已中断，避免死卡
        tasks = parsed.slice(0, 120).map((t) => {
          // 即梦插件会把已经提交的任务显示成「排队中」
          if (t && (t.status === "生成中" || (t.status === "排队中" && t.remote && t.remote.kind === "ext")) && canResumeRemote(t)) {
            return { ...t, status: "生成中", stageLabel: "软件重启过，正在接着取结果，不会重新提交..." };
          }
          if (t && (t.status === "排队中" || t.status === "生成中" || t.status === "等待前置图")) {
            return { ...t, status: "已中断", stageLabel: "软件重启前未完成，可一键重跑", progressNum: 0 };
          }
          return t;
        });
      }
    } catch {
      tasks = [];
    }
  }

  function saveHistoryAtomic() {
    try {
      ensureOutputRoot();
      const tmpPath = `${historyPath}.${process.pid}.${Date.now()}.tmp`;
      const trimmed = tasks.slice(0, 120);
      fs.writeFileSync(tmpPath, JSON.stringify(trimmed, null, 2), "utf8");
      fs.renameSync(tmpPath, historyPath);
    } catch (err) {
      console.error("[ManualStudio] saveHistoryAtomic error:", err);
    }
  }

  function getColabMaxSlots() {
    const cfg = engine.getCurrentConfig ? engine.getCurrentConfig() : null;
    const colabRefCfg = (engine.settings?.configs || []).find(
      (x) => x && x.colabUpstreamUrl && String(x.colabUpstreamUrl).trim()
    );
    const upstreamUrl =
      (engine.proMeta && engine.proMeta.colabUpstreamUrl) ||
      (cfg && cfg.colabUpstreamUrl) ||
      (colabRefCfg && colabRefCfg.colabUpstreamUrl) ||
      "";
    const isGDrivePool = /^gdrive:/i.test(String(upstreamUrl));
    const isClusterHub = /workers\.dev|cluster/i.test(String(upstreamUrl));
    const gdSt = isGDrivePool && engine.gdriveBridge ? engine.gdriveBridge.getStatus() : null;
    if (isGDrivePool) {
      return gdSt && gdSt.onlineCount > 0 ? Math.max(1, Number(gdSt.totalMaxSlots) || 2) : 2;
    }
    if (isClusterHub) return 4;
    return 1;
  }

  function getAccountAvailability() {
    const nowSec = Date.now() / 1000;
    const cfg = engine.getCurrentConfig ? engine.getCurrentConfig() : null;
    const perKey = Math.max(1, Number((cfg && cfg.perKey) || 3));

    const hubFlowEntries = listHubPoolAccounts("flow");
    const hubSeenIds = new Set();
    const hubSeenEmails = new Set();
    const hubSeenProfiles = new Set();
    for (const e of hubFlowEntries) {
      if (e.raw.legacyFlowId) hubSeenIds.add(String(e.raw.legacyFlowId));
      if (e.raw.googleEmail) hubSeenEmails.add(String(e.raw.googleEmail).trim().toLowerCase());
      if (e.raw.legacyProfileDir) hubSeenProfiles.add(String(e.raw.legacyProfileDir).trim().toLowerCase());
    }

    const flowPool = Array.isArray(engine.proMeta?.flowAccounts) ? engine.proMeta.flowAccounts : [];
    const isHubLegacyBusy = (rawAcc) =>
      flowPool.some((fa) => {
        if (!fa || (fa.running || 0) < 1) return false;
        if (rawAcc.legacyFlowId && fa.id === rawAcc.legacyFlowId) return true;
        if (rawAcc.googleEmail && fa.email && fa.email.toLowerCase() === rawAcc.googleEmail.toLowerCase()) return true;
        if (rawAcc.legacyProfileDir && fa.profileDir && fa.profileDir === rawAcc.legacyProfileDir) return true;
        return false;
      });
    const hubFlowIdle = hubFlowEntries.filter((e) => isHubSeatAvailable(e, "flow", nowSec) && !isHubLegacyBusy(e.raw)).length;
    const hubFlowTotal = hubFlowEntries.length;

    const dedupLegacyFlow = flowPool.filter((a) => {
      if (!a || a.disabled || !a.profileDir) return false;
      if (a.id && hubSeenIds.has(String(a.id))) return false;
      if (a.email && hubSeenEmails.has(String(a.email).trim().toLowerCase())) return false;
      if (a.profileDir && hubSeenProfiles.has(String(a.profileDir).trim().toLowerCase())) return false;
      return true;
    });
    const legacyFlowIdle = dedupLegacyFlow.filter(
      (a) =>
        a.status !== "expired" &&
        a.connStatus !== "expired" &&
        (a.coolUntil || 0) <= nowSec &&
        (a.running || 0) < 1 &&
        !(a.creditsDetected && a.credits !== null && a.credits !== undefined && Number(a.credits) <= 0)
    ).length;
    const legacyFlowTotal = dedupLegacyFlow.length;
    const flowIdle = hubFlowIdle + legacyFlowIdle;
    const flowTotal = hubFlowTotal + legacyFlowTotal;

    if (!engine._localGatewayAcc) {
      engine._localGatewayAcc = {
        no: 1,
        key: "colab_g4_pro_key",
        masked: "ColabG4",
        note: "Colab网关",
        disabled: false,
        noBalance: false,
        running: 0,
        coolUntil: 0,
        isWebSeat: false,
      };
    }
    const colabMax = getColabMaxSlots();
    const colabIdle = Math.max(0, colabMax - (engine._localGatewayAcc.running || 0));

    const apiPool = Array.isArray(engine.accounts)
      ? engine.accounts
      : Array.isArray(engine.settings?.apiKeys)
      ? engine.settings.apiKeys
      : [];
    let apiIdle = 0;
    let apiTotal = 0;
    for (const a of apiPool) {
      if (!a || a.disabled || a.noBalance || a.invalidKey || a.ok === false || !a.key || String(a.key).startsWith("demoKey")) continue;
      if ((a.coolUntil || 0) > nowSec) continue;
      apiTotal += perKey;
      apiIdle += Math.max(0, perKey - (a.running || 0));
    }

    const webPool = Array.isArray(engine.proMeta?.webSeats) ? engine.proMeta.webSeats : [];
    const webIdle = webPool.filter((s) => {
      if (!s || s.disabled || s.noBalance) return false;
      if ((s.coolUntil || 0) > nowSec || s.connStatus !== "connected" || (s.running || 0) >= 1) return false;
      const coinNum = parseFloat(s.coins);
      if (!isNaN(coinNum) && coinNum < 25) return false;
      return true;
    }).length;
    const webTotal = webPool.filter((s) => s && !s.disabled && s.connStatus === "connected").length;

    const drmPool = Array.isArray(engine.proMeta?.dreaminaAccounts) ? engine.proMeta.dreaminaAccounts : [];
    const drmUnlimitedOn = false;
    const drmExtWorkers =
      engine && engine.dreaminaExtBridge && typeof engine.dreaminaExtBridge.getPublicWorkers === "function"
        ? engine.dreaminaExtBridge.getPublicWorkers()
        : [];
    const drmExtIdle = drmExtWorkers.filter((w) => w && w.pageReady && !w.busy).length;
    const drmTotal = drmPool.filter((a) => a && !a.disabled).length + drmExtWorkers.length;
    const drmIdle =
      drmExtIdle +
      drmPool.filter((a) => {
        if (!a || a.disabled || (a.coolUntil || 0) > nowSec || (a.running || 0) >= 1) return false;
        if (a.connStatus === "need_login" || a.connStatus === "captcha") return false;
        const canUnlim = drmUnlimitedOn && Boolean(a.unlimitedAvailable);
        if (!canUnlim && a.creditsDetected && a.credits !== null && a.credits !== undefined && Number(a.credits) <= 0) return false;
        return true;
      }).length;

    const todayKey = getTodayDateStr();
    const enhIdle = webPool.filter((s) => {
      if (!s || s.disabled || (s.coolUntil || 0) > nowSec || s.connStatus !== "connected" || (s.running || 0) >= 1) return false;
      const freeLeft = s.freeVideoDate === todayKey ? Number(s.freeVideoRemaining ?? 1) : 1;
      return freeLeft > 0 || !s.noBalance;
    }).length;

    if (!engine._manualGrokAcc) engine._manualGrokAcc = { note: "Grok 浏览器", running: 0 };
    if (!engine._manualGptAcc) engine._manualGptAcc = { note: "ChatGPT 浏览器", running: 0 };

    const gptHubList = listHubPoolAccounts("gpt");
    const grokHubList = listHubPoolAccounts("grok");
    const gptHubIdle = gptHubList.filter((a) => isHubSeatAvailable(a, "gpt", nowSec)).length;
    const grokHubIdle = grokHubList.filter((a) => isHubSeatAvailable(a, "grok", nowSec)).length;

    const hfExtWorkers =
      engine && engine.higgsfieldExtBridge && typeof engine.higgsfieldExtBridge.getPublicWorkers === "function"
        ? engine.higgsfieldExtBridge.getPublicWorkers()
        : [];
    const hfTotal = hfExtWorkers.length;
    const hfIdle = hfExtWorkers.filter((w) => w && w.pageReady && !w.busy).length;

    return {
      flow: { idle: flowIdle, total: flowTotal },
      dreamina: { idle: drmIdle, total: drmTotal },
      higgsfield: { idle: hfIdle, total: hfTotal },
      colab: { idle: colabIdle, total: colabMax },
      rh_api: { idle: apiIdle, total: apiTotal },
      rh_web: { idle: webIdle, total: webTotal },
      rh_enhanced: { idle: enhIdle, total: webTotal },
      grok:
        grokHubList.length > 0
          ? { idle: grokHubIdle, total: grokHubList.length }
          : { idle: (engine._manualGrokAcc.running || 0) < 1 ? 1 : 0, total: 1 },
      gpt:
        gptHubList.length > 0
          ? { idle: gptHubIdle, total: gptHubList.length }
          : { idle: (engine._manualGptAcc.running || 0) < 1 ? 1 : 0, total: 1 },
    };
  }

  function getHubRuntimeSeat(hubAcc, engineKey) {
    if (!engine._manualHubSeats) engine._manualHubSeats = {};
    const key = `${engineKey}:${hubAcc.id}`;
    if (!engine._manualHubSeats[key]) {
      engine._manualHubSeats[key] = {
        id: hubAcc.id,
        engineKey,
        isIdentityHubSeat: true,
        running: 0,
        lastUsedMs: 0,
        coolUntil: 0,
      };
    }
    const seat = engine._manualHubSeats[key];
    seat.note = `${hubAcc.label || hubAcc.id}${hubAcc.googleEmail ? ` · ${hubAcc.googleEmail}` : ""}`;
    seat.email = hubAcc.googleEmail || "";
    seat.cdpPort = hubAcc.cdpPort || 0;
    return seat;
  }

  function listHubPoolAccounts(engineKey) {
    const hub = engine && engine.identityHubManager;
    const rawList = hub && hub.state && Array.isArray(hub.state.accounts) ? hub.state.accounts : [];
    const seats = [];
    for (const a of rawList) {
      if (!a || !a.enabled) continue;
      const p = a.platforms && a.platforms[engineKey];
      if (!p || !p.enabled || !p.bound) continue;
      seats.push({ raw: a, seat: getHubRuntimeSeat(a, engineKey) });
    }
    return seats;
  }

  function isHubSeatAvailable(entry, engineKey, nowSec) {
    if (!entry || !entry.raw || !entry.seat) return false;
    const p = entry.raw.platforms && entry.raw.platforms[engineKey];
    if (!p || !p.enabled || !p.bound) return false;
    if (entry.seat.status === "expired" || entry.seat.connStatus === "expired") return false;
    const nowMs = nowSec * 1000;
    if (Number(p.cooldownUntil || 0) > nowMs) return false;
    if (Number(entry.seat.coolUntil || 0) > nowSec) return false;
    if ((entry.seat.running || 0) >= 1) return false;
    return true;
  }

  function pickIdleAccount(engineKey, { dryRun = false, mode = "" } = {}) {
    const nowSec = Date.now() / 1000;
    if (engineKey === "higgsfield") {
      if (engine && engine.higgsfieldExtBridge && typeof engine.higgsfieldExtBridge.pickIdleWorkerAccount === "function") {
        return engine.higgsfieldExtBridge.pickIdleWorkerAccount({ mode: mode === "image" ? "image" : "video" });
      }
      return null;
    }
    if (engineKey === "dreamina") {
      if (mode !== "image" && engine && engine.dreaminaExtBridge && typeof engine.dreaminaExtBridge.pickIdleWorkerAccount === "function") {
        const extSeat = engine.dreaminaExtBridge.pickIdleWorkerAccount();
        if (extSeat) return extSeat;
      }
      const pool = Array.isArray(engine.proMeta?.dreaminaAccounts) ? engine.proMeta.dreaminaAccounts : [];
      const unlimitedMode = false;
      const picked = dreaminaEngine.pickAvailableDreaminaAccount(pool, nowSec, { unlimitedMode });
      return picked;
    }
    if (engineKey === "flow") {
      const flowPool = Array.isArray(engine.proMeta?.flowAccounts) ? engine.proMeta.flowAccounts : [];
      const hubEntries = listHubPoolAccounts("flow");
      const hubSeenIds = new Set();
      const hubSeenEmails = new Set();
      const hubSeenProfiles = new Set();
      for (const e of hubEntries) {
        if (e.raw.legacyFlowId) hubSeenIds.add(String(e.raw.legacyFlowId));
        if (e.raw.googleEmail) hubSeenEmails.add(String(e.raw.googleEmail).trim().toLowerCase());
        if (e.raw.legacyProfileDir) hubSeenProfiles.add(String(e.raw.legacyProfileDir).trim().toLowerCase());
      }
      const isLegacyRunningForHub = (rawAcc) =>
        flowPool.some((fa) => {
          if (!fa || (fa.running || 0) < 1) return false;
          if (rawAcc.legacyFlowId && fa.id === rawAcc.legacyFlowId) return true;
          if (rawAcc.googleEmail && fa.email && fa.email.toLowerCase() === rawAcc.googleEmail.toLowerCase()) return true;
          if (rawAcc.legacyProfileDir && fa.profileDir && fa.profileDir === rawAcc.legacyProfileDir) return true;
          return false;
        });

      // 优先调度新版「Google 全能号（Identity Hub）」中已启用并绑定 Flow 绿灯的空闲账号
      const hubFlowCandidates = hubEntries.filter((e) => isHubSeatAvailable(e, "flow", nowSec) && !isLegacyRunningForHub(e.raw));
      if (hubFlowCandidates.length > 0) {
        hubFlowCandidates.sort((a, b) => (a.seat.lastUsedMs || 0) - (b.seat.lastUsedMs || 0));
        const pickedSeat = hubFlowCandidates[0].seat;
        pickedSeat.isFlowSeat = true;
        if (!dryRun) pickedSeat.lastUsedMs = Date.now();
        return pickedSeat;
      }
      // 严格只调度未并入 Hub 的老 Flow 分身，绝不双调度同一物理 Chrome Profile
      const valid = flowPool.filter(
        (a) =>
          a &&
          !a.disabled &&
          a.profileDir &&
          !(a.id && hubSeenIds.has(String(a.id))) &&
          !(a.email && hubSeenEmails.has(String(a.email).trim().toLowerCase())) &&
          !(a.profileDir && hubSeenProfiles.has(String(a.profileDir).trim().toLowerCase())) &&
          a.status !== "expired" &&
          a.connStatus !== "expired" &&
          (a.coolUntil || 0) <= nowSec &&
          (a.running || 0) < 1 &&
          !(a.creditsDetected && a.credits !== null && a.credits !== undefined && Number(a.credits) <= 0)
      );
      if (valid.length > 0) {
        valid.sort((a, b) => (a.lastUsedMs || 0) - (b.lastUsedMs || 0));
        const picked = valid[0];
        picked.isFlowSeat = true;
        if (!dryRun) picked.lastUsedMs = Date.now();
        return picked;
      }
      return null;
    }

    if (engineKey === "colab") {
      getAccountAvailability();
      const maxSlots = getColabMaxSlots();
      const acc = engine._localGatewayAcc;
      if (!acc.disabled && (acc.coolUntil || 0) <= nowSec && (acc.running || 0) < maxSlots) {
        return acc;
      }
      return null;
    }

    if (engineKey === "rh_api") {
      const cfg = engine.getCurrentConfig ? engine.getCurrentConfig() : null;
      const perKey = Math.max(1, Number((cfg && cfg.perKey) || 3));
      const apiPool = Array.isArray(engine.accounts)
        ? engine.accounts
        : Array.isArray(engine.settings?.apiKeys)
        ? engine.settings.apiKeys
        : [];
      const valid = apiPool.filter(
        (a) =>
          a &&
          !a.disabled &&
          !a.noBalance &&
          !a.invalidKey &&
          a.ok !== false &&
          a.key &&
          !String(a.key).startsWith("demoKey") &&
          (a.coolUntil || 0) <= nowSec &&
          (a.running || 0) < perKey
      );
      if (valid.length === 0) return null;
      valid.sort((a, b) => (a.running || 0) - (b.running || 0));
      return valid[0];
    }

    if (engineKey === "rh_web") {
      const webPool = Array.isArray(engine.proMeta?.webSeats) ? engine.proMeta.webSeats : [];
      const valid = webPool.filter((s) => {
        if (!s || s.disabled || s.noBalance) return false;
        if ((s.coolUntil || 0) > nowSec || s.connStatus !== "connected" || (s.running || 0) >= 1) return false;
        const coinNum = parseFloat(s.coins);
        if (!isNaN(coinNum) && coinNum < 25) return false;
        return true;
      });
      if (valid.length === 0) return null;
      valid.sort((a, b) => (a.lastUsedMs || 0) - (b.lastUsedMs || 0));
      if (!dryRun) valid[0].lastUsedMs = Date.now();
      return valid[0];
    }

    if (engineKey === "rh_enhanced") {
      const todayKey = getTodayDateStr();
      const webPool = Array.isArray(engine.proMeta?.webSeats) ? engine.proMeta.webSeats : [];
      const valid = webPool.filter((s) => {
        if (!s || s.disabled || (s.coolUntil || 0) > nowSec || s.connStatus !== "connected" || (s.running || 0) >= 1) return false;
        const freeLeft = s.freeVideoDate === todayKey ? Number(s.freeVideoRemaining ?? 1) : 1;
        return freeLeft > 0 || !s.noBalance;
      });
      if (valid.length === 0) return null;
      valid.sort((a, b) => {
        const fa = a.freeVideoDate === todayKey ? Number(a.freeVideoRemaining ?? 1) : 1;
        const fb = b.freeVideoDate === todayKey ? Number(b.freeVideoRemaining ?? 1) : 1;
        if ((fb > 0) !== (fa > 0)) return fb > 0 ? 1 : -1;
        return (a.lastUsedMs || 0) - (b.lastUsedMs || 0);
      });
      if (!dryRun) valid[0].lastUsedMs = Date.now();
      return valid[0];
    }

    if (engineKey === "grok" || engineKey === "gpt") {
      const hubList = listHubPoolAccounts(engineKey);
      if (hubList.length > 0) {
        const valid = hubList.filter((entry) => isHubSeatAvailable(entry, engineKey, nowSec));
        if (valid.length === 0) return null;
        valid.sort((a, b) => (a.seat.lastUsedMs || 0) - (b.seat.lastUsedMs || 0));
        const picked = valid[0].seat;
        if (!dryRun) picked.lastUsedMs = Date.now();
        return picked;
      }
      if (engineKey === "grok") {
        if (!engine._manualGrokAcc) engine._manualGrokAcc = { note: "Grok 浏览器", running: 0 };
        return (engine._manualGrokAcc.running || 0) < 1 ? engine._manualGrokAcc : null;
      }
      if (!engine._manualGptAcc) engine._manualGptAcc = { note: "ChatGPT 浏览器", running: 0 };
      return (engine._manualGptAcc.running || 0) < 1 ? engine._manualGptAcc : null;
    }

    return null;
  }

  function formatLocalDateStr(ts) {
    const d = new Date(Number(ts) || Date.now());
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function listHistoryDates() {
    const map = new Map();
    const ensureEntry = (dateStr) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
      if (!map.has(dateStr)) {
        map.set(dateStr, { date: dateStr, count: 0, videoCount: 0, imageCount: 0, seenPaths: new Set() });
      }
      return map.get(dateStr);
    };

    for (const t of tasks) {
      if (!t || !t.outputPath || t.status !== "已完成") continue;
      const dateStr = formatLocalDateStr(t.createdAt);
      const entry = ensureEntry(dateStr);
      if (!entry) continue;
      const norm = path.normalize(String(t.outputPath)).toLowerCase();
      if (entry.seenPaths.has(norm)) continue;
      entry.seenPaths.add(norm);
      entry.count += 1;
      const isVid = t.mode !== "image" && !/\.(png|jpg|jpeg|webp)$/i.test(norm);
      if (isVid) entry.videoCount += 1;
      else entry.imageCount += 1;
    }

    try {
      ensureOutputRoot();
      const dayDirs = fs.readdirSync(outputRoot, { withFileTypes: true });
      for (const d of dayDirs) {
        if (!d.isDirectory() || !/^\d{4}-\d{2}-\d{2}$/.test(d.name)) continue;
        const entry = ensureEntry(d.name);
        if (!entry) continue;
        const dayPath = path.join(outputRoot, d.name);
        const engDirs = fs.readdirSync(dayPath, { withFileTypes: true });
        for (const ed of engDirs) {
          if (!ed.isDirectory()) continue;
          const engPath = path.join(dayPath, ed.name);
          const files = fs.readdirSync(engPath, { withFileTypes: true });
          for (const f of files) {
            if (!f.isFile() || !/\.(mp4|mov|webm|png|jpg|jpeg|webp)$/i.test(f.name)) continue;
            const fullNorm = path.normalize(path.join(engPath, f.name)).toLowerCase();
            if (entry.seenPaths.has(fullNorm)) continue;
            entry.seenPaths.add(fullNorm);
            entry.count += 1;
            if (/\.(mp4|mov|webm)$/i.test(f.name)) entry.videoCount += 1;
            else entry.imageCount += 1;
          }
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.cjs:listHistoryDates", _swallowErr); }

    return [...map.values()]
      .filter((x) => x.count > 0)
      .map(({ date, count, videoCount, imageCount }) => ({ date, count, videoCount, imageCount }))
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  function getHistoryByDate(dateStr) {
    const cleanDate = String(dateStr || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) return [];
    const results = [];
    const seenPaths = new Set();

    for (const t of tasks) {
      if (!t || t.status !== "已完成" || !t.outputPath) continue;
      if (formatLocalDateStr(t.createdAt) !== cleanDate) continue;
      if (!fs.existsSync(t.outputPath)) continue;
      const norm = path.normalize(String(t.outputPath)).toLowerCase();
      seenPaths.add(norm);
      results.push(t);
    }

    try {
      const dayPath = path.join(outputRoot, cleanDate);
      if (fs.existsSync(dayPath)) {
        const engDirs = fs.readdirSync(dayPath, { withFileTypes: true });
        for (const ed of engDirs) {
          if (!ed.isDirectory()) continue;
          const engKey = Object.keys(ENGINE_FOLDERS).find((k) => ENGINE_FOLDERS[k] === ed.name) || ed.name;
          const engPath = path.join(dayPath, ed.name);
          const files = fs.readdirSync(engPath, { withFileTypes: true });
          for (const f of files) {
            if (!f.isFile() || !/\.(mp4|mov|webm|png|jpg|jpeg|webp)$/i.test(f.name)) continue;
            const fullPath = path.join(engPath, f.name);
            const norm = path.normalize(fullPath).toLowerCase();
            if (seenPaths.has(norm)) continue;
            seenPaths.add(norm);
            const stat = fs.statSync(fullPath);
            const isImg = /\.(png|jpg|jpeg|webp)$/i.test(f.name);
            results.push({
              id: `disk_${cleanDate}_${Buffer.from(f.name).toString("hex").slice(0, 10)}`,
              engine: engKey,
              mode: isImg ? "image" : "video",
              status: "已完成",
              progressNum: 100,
              stageLabel: "历史归档",
              prompt: f.name,
              outputPath: fullPath,
              createdAt: stat.mtimeMs || Date.now(),
              params: {},
              images: [],
              audioPath: "",
            });
          }
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.cjs:getHistoryByDate", _swallowErr); }

    return results.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  function getPublicState() {
    const workflows = (engine.settings?.configs || []).map((c) => ({
      name: c.name || c.workflowId || "未命名工作流",
      workflowId: String(c.workflowId || ""),
      hasAudio: Boolean(c.nodeAudio),
    }));
    return {
      tasks: tasks.slice(0, 80),
      workflows,
      outputRoot,
      todayDir: path.join(outputRoot, getTodayDateStr()),
      accountStatus: getAccountAvailability(),
      historyDates: listHistoryDates(),
    };
  }

  function notifyChange(persist = false) {
    if (persist) saveHistoryAtomic();
    if (typeof emitUpdated === "function") {
      emitUpdated(getPublicState());
    }
  }

  function resolveConfigForTask(task) {
    const configs = Array.isArray(engine.settings?.configs) ? engine.settings.configs : [];
    const customName = String(task.params?.workflowName || "").trim();
    if (customName) {
      const byName = configs.find((c) => String(c.name || "").trim() === customName);
      if (byName) return { ...byName };
    }
    const customWfId = String(task.params?.workflowId || "").trim();
    if (customWfId) {
      const matched = configs.find((c) => String(c.workflowId || "").trim() === customWfId);
      if (matched) return { ...matched };
      const base = (engine.getCurrentConfig ? engine.getCurrentConfig() : configs[0]) || {};
      return { ...base, workflowId: customWfId, name: `自定义工作流 (${customWfId})` };
    }
    if (task.audioPath) {
      const singCfg = configs.find(
        (x) => String(x.workflowId) === "2100630790853222402" || String(x.name || "").includes("唱歌")
      );
      if (singCfg) return { ...singCfg };
      if (typeof engine.newDefaultConfig === "function") return engine.newDefaultConfig("8步唱歌");
    }
    return { ...((engine.getCurrentConfig ? engine.getCurrentConfig() : configs[0]) || {}) };
  }

  function buildTargetOutputPath(task, ext) {
    const folder = ENGINE_FOLDERS[task.engine] || "other";
    const dayDir = path.join(outputRoot, getTodayDateStr(), folder);
    fs.mkdirSync(dayDir, { recursive: true });
    const ts = new Date()
      .toTimeString()
      .slice(0, 8)
      .replace(/:/g, "");
    const prefix = task.mode === "image" ? "img" : "vid";
    const safeTag = `${prefix}_${folder}_${ts}_${task.id.slice(-4)}${ext}`;
    return path.join(dayDir, safeTag);
  }

  // ---------- 参考素材、云端任务、记账（各通道共用） ----------
  function findMissingAsset(task) {
    const images = Array.isArray(task.images) ? task.images : [];
    for (let i = 0; i < images.length; i++) {
      if (!images[i] || !fs.existsSync(images[i])) return `找不到参考图（第 ${i + 1} 张）：${images[i] || "(空路径)"}`;
    }
    if (task.audioPath && !fs.existsSync(task.audioPath)) return `找不到音频文件：${task.audioPath}`;
    return "";
  }

  // 提交请求不跟着「停止」一起掐断：掐断后云端可能已经建了任务，我们却拿不到编号，就没法取消了
  async function submitToCloud(ctrl, createFn) {
    if (ctrl.aborted) throw new Error("USER_STOPPED");
    try {
      return await createFn(AbortSignal.timeout(90000));
    } catch (err) {
      if (err && err.name === "TimeoutError") {
        throw new Error("提交后 90 秒没有回应，云端可能已经收到任务。请先到 RunningHub 的任务列表确认，再决定要不要重跑，避免重复扣费");
      }
      throw err;
    }
  }

  function usesWebSeat(task) {
    return task.engine === "rh_web" || task.engine === "rh_enhanced";
  }

  // 编号只存在内存里的 ctrl.remoteJob（用来取消）和 task.remote（落盘，用来重启续接）。落盘的不含 Key 和登录凭证
  function trackRemote(task, acc, ctrl, { taskId, baseUrl, authHeaders = null }) {
    ctrl.remoteJob = authHeaders ? { taskId, baseUrl, acc, authHeaders } : { taskId, baseUrl, acc };
    ctrl.attached = true;
    resumeWaits.delete(task.id);
    if (!ctrl.resumed) {
      task.remote = {
        taskId,
        baseUrl,
        createdAt: Date.now(),
        accountMasked: task.engine === "rh_api" ? acc.masked || "" : "",
        profileDir: usesWebSeat(task) ? acc.profileDir || "" : "",
        userDataDir: usesWebSeat(task) ? acc.userDataDir || "" : "",
      };
      notifyChange(true);
    }
  }

  function cancelRemote(task, remoteJob, reason) {
    if (!remoteJob || typeof engine._cancelCloudTask !== "function") return false;
    engine._cancelCloudTask(remoteJob, {
      isColab: task.engine === "colab",
      apiKey: (remoteJob.acc && remoteJob.acc.key) || "",
      reason,
    });
    return true;
  }

  function findRemoteAccount(task) {
    const remote = task.remote || {};
    if (task.engine === "colab") {
      getAccountAvailability(); // 确保本地网关账号对象已建立
      return engine._localGatewayAcc || null;
    }
    if (task.engine === "rh_api") {
      return (Array.isArray(engine.accounts) ? engine.accounts : []).find((a) => a && a.key && a.masked === remote.accountMasked) || null;
    }
    if (remote.kind === "ext") {
      return { id: `dreamina_ext_${remote.workerId}`, workerId: remote.workerId, label: task.accountLabel, note: task.accountLabel, isDreaminaExtSeat: true, running: 0 };
    }
    if (remote.kind === "runner") {
      const hubSeat = listHubPoolAccounts(task.engine).find((e) => remote.accountId && e.seat.id === remote.accountId);
      if (hubSeat) return hubSeat.seat;
      const pool = (task.engine === "flow" ? engine.proMeta?.flowAccounts : engine.proMeta?.dreaminaAccounts) || [];
      const hit = pool.find((a) => a && ((remote.accountId && a.id === remote.accountId) || (!remote.accountId && a.profileDir === remote.profileDir)));
      // 结果在本机文件里，账号已经被删掉也照样能取；先等一轮，免得账号只是还没加载完
      return hit || (resumeWaits.has(task.id) ? { note: task.accountLabel, running: 0 } : null);
    }
    const seats = Array.isArray(engine.proMeta?.webSeats) ? engine.proMeta.webSeats : [];
    return (
      seats.find((a) => a && a.profileDir === remote.profileDir && String(a.userDataDir || "") === String(remote.userDataDir || "")) || null
    );
  }

  function buildWebAuthHeaders(token, baseUrl) {
    return {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Origin: baseUrl,
      Referer: `${baseUrl}/zh-tw`,
    };
  }

  // 重启后登录凭证不在内存里，用同一个账号重新取一次
  async function rebuildRemoteAuth(task, acc) {
    if (!usesWebSeat(task)) return null;
    const userDataDir = acc.userDataDir || acc.customUserDataDir || engine.getChromeUserDataDir();
    const check = await engine.fetchLiveRhSeatUserInfo(userDataDir, acc.profileDir, { autoClaim: false });
    if (!check || check.connStatus !== "connected" || !check.token) {
      throw new Error(`网页账号 [${acc.note || acc.profileDir}] 登录已失效，请先重新登录`);
    }
    return task.engine === "rh_enhanced"
      ? rhEnhancedEngine.buildAuthHeaders(check.token, task.remote.baseUrl)
      : buildWebAuthHeaders(check.token, task.remote.baseUrl);
  }

  function getColabUpstreamUrl(c) {
    const ref = (engine.settings?.configs || []).find((x) => x && x.colabUpstreamUrl);
    return (engine.proMeta && engine.proMeta.colabUpstreamUrl) || (c && c.colabUpstreamUrl) || (ref && ref.colabUpstreamUrl) || "";
  }

  async function resumeRemoteTask(task, acc, ctrl) {
    if (task.remote.kind === "runner") return resumeRunnerTask(task, acc, ctrl);
    if (task.remote.kind === "ext") return runDreaminaExtJob(task, acc, ctrl, { adopt: true });
    const { taskId, baseUrl } = task.remote;
    if (task.engine === "colab") await engine.ensureLocalColabGatewayReady(getColabUpstreamUrl(resolveConfigForTask(task)));
    const authHeaders = await rebuildRemoteAuth(task, acc);
    trackRemote(task, acc, ctrl, { taskId, baseUrl, authHeaders });
    if (task.engine === "rh_enhanced") return waitRhEnhancedResult(task, acc, ctrl);
    return task.engine === "rh_web" ? waitRhWebResult(task, acc, ctrl) : waitOpenApiResult(task, acc, ctrl);
  }

  // 刚开机时账号没加载完、网没连上、Colab 没起来都很常见：隔一会儿再试，超时才放弃。返回 true 表示还会再试
  function scheduleResumeRetry(task, reason) {
    const now = Date.now();
    const wait = resumeWaits.get(task.id) || { since: now };
    resumeWaits.set(task.id, { ...wait, nextAt: now + RESUME_RETRY_MS });
    if (now - wait.since <= RESUME_GIVE_UP_MS) {
      task.status = "生成中";
      task.stageLabel = `云端任务暂时接不上，稍后自动再试：${reason}`.slice(0, 160);
      notifyChange(true);
      return true;
    }
    resumeWaits.delete(task.id);
    task.status = "已中断";
    task.progressNum = 0;
    task.stageLabel = `没能接着取结果：${reason}。${task.remote.taskId ? `云端任务编号：${task.remote.taskId}，可以到 RunningHub 网站查看` : "先到网站里看看有没有成片，再决定要不要重跑"}`;
    notifyChange(true);
    return false;
  }

  function resumeRemoteTasks() {
    for (const t of tasks) {
      if (t.status !== "生成中" || activeRunners.has(t.id) || !canResumeRemote(t)) continue;
      const wait = resumeWaits.get(t.id);
      if (wait && wait.nextAt > Date.now()) continue;
      const acc = findRemoteAccount(t);
      if (!acc) {
        scheduleResumeRetry(t, "还没找到当时用的账号");
        continue;
      }
      // 这个任务本来就占着该账号的云端名额，只查询、不重新提交，所以不再等空位
      acc.running = (acc.running || 0) + 1;
      executeTask(t, acc, { resume: true });
    }
  }

  // 停止一个还没接上的云端任务：先取回凭证，再去取消
  async function cancelDetachedRemote(task) {
    if (task.remote.kind === "runner") {
      stopRunner(task.remote);
      return;
    }
    if (task.remote.kind) return;
    const acc = findRemoteAccount(task);
    if (!acc) return;
    const authHeaders = await rebuildRemoteAuth(task, acc);
    if (task.engine === "rh_enhanced") {
      const { stopped } = await rhEnhancedEngine.stopRhEnhancedTask({ ...task.remote, authHeaders });
      task.stageLabel = stopped ? "已手动停止，云端也停了" : describeUnstoppable(task);
      notifyChange(true);
      return;
    }
    cancelRemote(task, { ...task.remote, acc, ...(authHeaders ? { authHeaders } : {}) }, "手动停止");
  }

  function describeUnstoppable(task) {
    return `已停止等待。RunningHub 没让这条中途停下，云端还会跑完并照常扣费，成片到 RunningHub 网站看（任务编号 ${task.remote.taskId}）`;
  }

  // ---------- Flow / 即梦的后台执行器：工作台关掉它也会跑完，进度和结果写在状态文件里 ----------
  const runnerLauncher = path.join(workflowRootDir, "core", "runner_status.py");

  function trackRunner(task, acc, { outPath, browserArgs = [] }) {
    const dir = path.join(outputRoot, ".runner_status");
    fs.mkdirSync(dir, { recursive: true });
    const statusFile = path.join(dir, `${task.id}_${Date.now()}.json`);
    task.remote = {
      kind: "runner",
      statusFile,
      outPath,
      createdAt: Date.now(),
      accountId: acc.id || "",
      profileDir: acc.profileDir || "",
      browserArgs,
    };
    notifyChange(true);
    return statusFile;
  }

  function readRunner(remote) {
    let mtime = 0;
    let st = null;
    try {
      mtime = fs.statSync(remote.statusFile).mtimeMs;
      st = JSON.parse(fs.readFileSync(remote.statusFile, "utf8"));
    } catch {
      st = null; // 还没写出来，或者正好在替换，下一轮再读
    }
    return { st, mtime, hasOutput: fs.existsSync(remote.outPath) };
  }

  // 只有状态文件还在更新，里面的进程号才一定是我们自己的执行器，才能结束它
  function stopRunner(remote) {
    const { st, mtime } = readRunner(remote);
    if (st && !st.done && Date.now() - mtime < 60000) killProcessTree(Number(st.pid));
  }

  function removeRunnerFile(task) {
    if (task.remote && task.remote.kind === "runner") fs.rmSync(task.remote.statusFile, { force: true });
  }

  async function resumeRunnerTask(task, acc, ctrl) {
    ctrl.attached = true;
    resumeWaits.delete(task.id);
    const remote = task.remote;
    const name = ENGINE_LABELS[task.engine];
    const releaseHub = task.engine === "flow" ? holdHubTab(acc) : () => {};
    let lastMtime = -1;
    let still = 0;
    try {
      for (;;) {
        if (ctrl.aborted) {
          stopRunner(remote);
          throw new Error("USER_STOPPED");
        }
        const { st, mtime, hasOutput } = readRunner(remote);
        still = mtime === lastMtime ? still + 1 : 0;
        lastMtime = mtime;
        const dead = still >= RUNNER_DEAD_POLLS && Date.now() - mtime > 60000;
        if (st && st.done) {
          const res = st.result || {};
          if (!st.ok || !hasOutput) {
            const raw = res.error || `${name} 没有返回成片`;
            throw task.engine === "flow" ? describeFlowFailure(raw, acc) : new Error(raw);
          }
          ctrl.spend = task.engine === "flow" ? flowSpend(task, acc) : dreaminaSpend(res);
          return remote.outPath;
        }
        if (dead && hasOutput) {
          ctrl.spend = task.engine === "flow" ? flowSpend(task, acc) : undefined;
          return remote.outPath;
        }
        if (dead) {
          if (collectFlowResult(task, acc, st)) {
            lastMtime = -1;
            still = 0;
            continue;
          }
          throw interruptedError(ctrl, task, st);
        }
        if (st && st.pct) task.progressNum = Math.min(96, st.pct);
        task.stageLabel = `${name} 工作台重启后接着等结果，没有重新提交${st && st.label ? ` · ${st.label}` : ""}`;
        notifyChange(false);
        await sleepOrStop(RUNNER_POLL_MS, ctrl);
      }
    } finally {
      releaseHub();
    }
  }

  function sleepOrStop(ms, ctrl) {
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        ctrl.signal.removeEventListener("abort", done);
        resolve();
      };
      const timer = setTimeout(done, ms);
      ctrl.signal.addEventListener("abort", done, { once: true });
    });
  }

  function interruptedError(ctrl, task, st) {
    ctrl.interrupted = true;
    // 42% 起开始点提交，断在那一下说不准有没有提交成功，一律按可能已提交提醒
    const maybeSubmitted = !st || st.submitted || Number(st.pct) >= 42;
    if (!maybeSubmitted) return new Error("还没提交就中断了（电脑关机或后台程序被关），可以直接重跑");
    const where = st && st.projectUrl ? `这个 Flow 项目：${st.projectUrl}` : `${ENGINE_LABELS[task.engine]} 网页的历史记录`;
    return new Error(`后台程序中途被关掉（例如电脑关机），没拿到成片。这条可能已经提交并扣费，先看${where}，确认没有再重跑`);
  }

  // 电脑关过机，执行器也没了：Flow 每条任务都有自己的项目，回那个项目取成片，不提交。
  // 图片带参考图时分不清哪张是参考、哪张是成品，不自动取
  function collectFlowResult(task, acc, st) {
    const remote = task.remote;
    if (task.engine !== "flow" || remote.collected || !st || !st.submitted || !st.projectUrl || !remote.browserArgs.length) return false;
    if (task.mode === "image" && (task.images || []).length > 0) return false;
    remote.collected = true;
    notifyChange(true);
    fs.utimesSync(remote.statusFile, new Date(), new Date());
    const child = spawn(
      resolvePythonExecutable(),
      [
        runnerLauncher,
        path.join(workflowRootDir, "core", "flow_runner.py"),
        "--collect-only",
        "--project-url", st.projectUrl,
        "--output", remote.outPath,
        "--type", task.mode === "image" ? "image" : "video",
        "--project-name", "__manual__",
        "--status-file", remote.statusFile,
        ...remote.browserArgs,
      ],
      { cwd: workflowRootDir, windowsHide: true, stdio: "ignore", env: pythonEnv(resolveFlowBrowser(acc).env) }
    );
    child.on("error", (_swallowErr) => typeof __swallow === "function" && __swallow("manual_studio.cjs:collectFlowResult", _swallowErr));
    return true;
  }

  function pythonEnv(extra = {}) {
    return { ...process.env, ...extra, H3_WORKBENCH_EXEC_TOKEN: workbenchExecToken, PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" };
  }

  function dreaminaSpend(result) {
    const spent = Math.max(0, Math.round(Number(result.credits_spent) || 0));
    return { dreaminaCredits: spent, dreaminaUnlimited: spent <= 0 };
  }

  function flowSpend(task, acc) {
    const params = task.params || {};
    if (task.mode !== "video" || typeof calcFlowCreditCost !== "function") return undefined;
    return {
      flowPoints: calcFlowCreditCost({
        modelLabel: params.model || "Omni 1.2 Flash",
        durationSec: Number(params.duration || 8),
        resolution: params.resolution || "720p",
        batchCount: Math.max(1, Math.min(4, Number(params.batchCount || 1) || 1)),
        accTier: acc.tier,
      }),
    };
  }

  // 生成已经扣费，下载偶尔断一次不能让整条作废
  async function downloadResult(task, ctrl, url) {
    const minBytes = task.mode === "image" ? 1 : 4096;
    let lastErr = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      if (ctrl.aborted) throw new Error("USER_STOPPED");
      if (attempt > 0) await new Promise((r) => setTimeout(r, 3000));
      try {
        const resp = await fetch(url, { signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(180000)]) });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const buf = Buffer.from(await resp.arrayBuffer());
        if (buf.length < minBytes) throw new Error(`文件异常过小 (${buf.length}B)`);
        const outPath = buildTargetOutputPath(task, inferExtFromUrlOrType(url, task.mode));
        await fsp.writeFile(`${outPath}.part`, buf);
        await fsp.rename(`${outPath}.part`, outPath);
        return outPath;
      } catch (err) {
        if (ctrl.aborted) throw new Error("USER_STOPPED");
        lastErr = (err && err.message) || String(err);
      }
    }
    throw new Error(`云端已经生成好，但下载失败：${lastErr}。云端任务编号：${task.remote.taskId}，可以到 RunningHub 网站下载，不用重跑`);
  }

  function elapsedRunSec(task, ctrl) {
    // 重启续接的任务中间关过机，这段时间不能算成生成耗时
    return ctrl.resumed ? 0 : Math.max(1, Math.round((Date.now() - (task.startedAt || Date.now())) / 1000));
  }

  // 优先用云端报的数；云端没报时，沿用批量引擎的按耗时估算口径
  function estimateRhCoins(reported, costSec) {
    return Number(reported) > 0 ? Number(reported) : Math.round((Number(costSec) || 0) * 0.7333);
  }

  // 网页号：跑完后查余额，用差额算这条花了多少，同时更新账号余额和今日花费
  async function settleWebSeatCoins(acc, coinsBefore, reported = 0) {
    const userDataDir = acc.userDataDir || acc.customUserDataDir || engine.getChromeUserDataDir();
    const after = await Promise.resolve(engine.fetchLiveRhSeatUserInfo(userDataDir, acc.profileDir)).catch(() => null);
    const coinsAfter = after && after.rhCoins !== "" ? parseFloat(after.rhCoins) : NaN;
    let consumed = Number(reported) || 0;
    if (!consumed && coinsBefore >= coinsAfter) consumed = Math.round(coinsBefore - coinsAfter);
    if (!isNaN(coinsAfter)) {
      acc.coins = String(coinsAfter);
      acc.noBalance = coinsAfter <= 0;
    }
    const todayKey = getTodayDateStr();
    if (acc.spentDate !== todayKey) {
      acc.spentDate = todayKey;
      acc.todaySpent = 0;
    }
    if (consumed > 0) acc.todaySpent = (acc.todaySpent || 0) + consumed;
    if (typeof engine.saveProMeta === "function") engine.saveProMeta();
    return consumed;
  }

  // 记进批量引擎同一本总账，花费看板会一起统计。记账出错绝不影响已经生成好的成品
  function recordSpend(task, acc, ctrl, outPath) {
    try {
      const spend = { consumeCoins: 0, ...(ctrl.spend || {}) };
      if (!spend.costSec) spend.costSec = elapsedRunSec(task, ctrl);
      task.spend = spend;
      analyticsLedger.appendLedgerEvent(workflowRootDir, {
        type: "run_done",
        source: "manual",
        drama: MANUAL_LEDGER_NAME,
        segment: "",
        mode: task.mode,
        fileName: path.basename(outPath || ""),
        versionCount: 1,
        isRerun: false,
        channel: { rh_api: "api", rh_web: "web" }[task.engine] || task.engine,
        workflow: task.params?.workflowName || task.params?.model || "",
        account: task.accountLabel || "",
        ...spend,
      });
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.cjs:recordSpend", _swallowErr); }
  }

  function describeSpend(spend) {
    if (!spend) return "";
    if (spend.consumeCoins > 0) return ` · 消耗 ${spend.consumeCoins} RH 币`;
    if (spend.flowPoints > 0) return ` · 消耗 ${spend.flowPoints} 点`;
    if (spend.dreaminaCredits > 0) return ` · 消耗 ${spend.dreaminaCredits} 积分`;
    if (spend.colabCu > 0) return ` · 消耗 ${spend.colabCu} CU`;
    return "";
  }

  // 前一张没成功，排在它后面等锁脸参考图的就永远等不到，一起停下
  function stopWaitingChain(task) {
    let cur = task;
    while (cur && cur.params && cur.params.chainNextTaskId) {
      const nextId = cur.params.chainNextTaskId;
      const next = tasks.find((x) => x && x.id === nextId);
      if (!next || next.status !== "等待前置图") return;
      next.status = "已取消";
      next.stageLabel = "前一张没有生成成功，这张没有开始";
      cur = next;
    }
  }

  // 优先解析「Google 全能号（Identity Hub）」执行参数；否则走老 Flow 独立隔离目录（.runtime/flow_profiles/<browser>_<profile>）
  function resolveFlowBrowser(acc) {
    const bt = String(acc.browserType || "chrome").toLowerCase();
    const spec =
      typeof engine.detectInstalledBrowserSpec === "function"
        ? engine.detectInstalledBrowserSpec(bt)
        : { browserName: "Chrome", exe: "", userDataDir: "" };
    let targetProfile = acc.profileDir || "Default";
    let isolatedUd =
      typeof engine.getFlowIsolatedUserDataDir === "function"
        ? engine.getFlowIsolatedUserDataDir(bt, targetProfile)
        : path.join(workflowRootDir, ".runtime", "flow_profiles", `${bt}_${targetProfile.replace(/[^a-zA-Z0-9_-]+/g, "_")}`);
    const browserArgs = [];
    let env = {};
    const hubMgr = engine && engine.identityHubManager;
    if (acc.isIdentityHubSeat && hubMgr && typeof hubMgr.resolveExecutionParams === "function") {
      const execParams = hubMgr.resolveExecutionParams("flow", { accountId: acc.id });
      if (execParams && execParams.ok) {
        if (execParams.userDataDir) isolatedUd = execParams.userDataDir;
        targetProfile = execParams.profileDir || "Default";
        if (execParams.cdpPort) browserArgs.push("--port", String(execParams.cdpPort));
        if (execParams.envOverrides && typeof execParams.envOverrides === "object") env = execParams.envOverrides;
      }
    }
    browserArgs.push("--browser", bt);
    const exePath = (acc.browserExe && fs.existsSync(acc.browserExe) ? acc.browserExe : spec.exe) || "";
    if (exePath) browserArgs.push("--browser-exe", exePath);
    browserArgs.push("--profile-dir", targetProfile, "--user-data-dir", isolatedUd);
    return { spec, browserArgs, env };
  }

  // 告诉全能号「这个浏览器正在用」，别让它空闲关闭。返回归还函数
  function holdHubTab(acc) {
    const hubMgr = engine && engine.identityHubManager;
    if (!acc.isIdentityHubSeat || !hubMgr || typeof hubMgr.acquirePlatformTab !== "function") return () => {};
    hubMgr.acquirePlatformTab(acc.id, "flow", { spawnBrowser: false });
    return () => {
      try {
        hubMgr.releasePlatformTab(acc.id, "flow");
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.cjs:holdHubTab", _swallowErr); }
    };
  }

  function describeFlowFailure(rawErr, acc) {
    const hubMgr = engine && engine.identityHubManager;
    const seatLabel = acc.note || acc.email || acc.profileDir || "当前账号";
    if (/FLOW_CDP_BUSY/i.test(rawErr)) {
      const busyMsg = `⚠️ 无法连接 Chrome 分身 [${acc.profileDir || seatLabel}]，请先关闭正在运行的普通 Chrome 窗口后重试`;
      if (typeof engine.emitToast === "function") engine.emitToast(busyMsg, "warning");
      return new Error(busyMsg);
    }
    if (/FLOW_UI_TIMEOUT|waiting for locator\("div\.ProseMirror"\)/i.test(rawErr) && !/FLOW_COOKIE_EXPIRED|accounts\.google\.com/i.test(rawErr)) {
      const detailMatch = rawErr.match(/FLOW_UI_TIMEOUT:\s*([^\r\n]+)/i);
      const detailPart = detailMatch && detailMatch[1] ? `（${detailMatch[1].trim().slice(0, 140)}）` : "";
      const timeoutMsg = `Flow 分身 [${seatLabel}] 创作页加载超时或被引导弹窗遮挡${detailPart}`;
      if (typeof engine.emitToast === "function") {
        engine.emitToast(timeoutMsg, "warning");
      }
      return new Error(timeoutMsg);
    }
    if (/FLOW_COOKIE_EXPIRED|accounts\.google\.com/i.test(rawErr)) {
      acc.status = "expired";
      acc.connStatus = "expired";
      if (acc.isIdentityHubSeat && hubMgr && typeof hubMgr.markPlatformCooldown === "function") {
        hubMgr.markPlatformCooldown(acc.id, "flow", "FLOW_COOKIE_EXPIRED", 3600 * 1000);
      }
      if (typeof engine.saveProMeta === "function") engine.saveProMeta();
      if (typeof engine.emitFlowAccountSynced === "function") {
        engine.emitFlowAccountSynced({
          accountId: acc.id || "",
          profileDir: acc.profileDir || "",
          email: acc.email || "",
          status: "expired",
          reason: "分身未登录或登录态已失效",
        });
      }
      const friendly = `🔑 Flow 分身 [${seatLabel}] 未登录或登录已失效，请在该 Chrome 分身中打开 flow.google.com 重新登录`;
      if (typeof engine.emitToast === "function") {
        engine.emitToast(friendly, "warning");
      }
      return new Error(friendly);
    }
    return new Error(String(rawErr).slice(-240));
  }

  async function runFlowTask(task, acc, ctrl) {
    const flowScript = path.join(workflowRootDir, "core", "flow_runner.py");
    if (!fs.existsSync(flowScript)) {
      throw new Error(`找不到 Flow 执行脚本：${flowScript}`);
    }
    const ext = task.mode === "image" ? ".png" : ".mp4";
    const outPath = buildTargetOutputPath(task, ext);
    const params = task.params || {};
    const batchNum = Math.max(1, Math.min(4, Number(params.batchCount || 1) || 1));
    const pyArgs = [
      flowScript,
      "--prompt",
      task.prompt || "",
      "--output",
      outPath,
      "--type",
      task.mode === "image" ? "image" : "video",
      "--aspect",
      params.aspect || "9:16",
      "--model",
      params.model || (task.mode === "image" ? "Nano Banana 2" : "Omni 1.2 Flash"),
      "--resolution",
      params.resolution || (task.mode === "image" ? "2K" : "720p"),
      "--batch",
      String(batchNum),
      "--project-name",
      "__manual__",
    ];
    if (task.mode === "video") {
      const flowRefMode = String(params.refMode || "").toLowerCase() === "frames" ? "frames" : "ingredients";
      pyArgs.push("--ref-mode", flowRefMode);
      pyArgs.push("--duration", String(Number(params.duration || 8)));
    }
    if (Array.isArray(task.images) && task.images.length > 0) pyArgs.push("--images", ...task.images);
    const { spec, browserArgs, env: hubEnvOverrides } = resolveFlowBrowser(acc);
    const statusFile = trackRunner(task, acc, { outPath, browserArgs });
    pyArgs.push(...browserArgs, "--status-file", statusFile);
    const releaseHub = holdHubTab(acc);

    task.stageLabel = `🌊 Flow [${spec.browserName} · ${acc.note || acc.profileDir || "默认"}] 正在生成...`;
    task.progressNum = 15;
    notifyChange(false);

    try {
      await new Promise((resolve, reject) => {
        const child = spawn(resolvePythonExecutable(), [runnerLauncher, ...pyArgs], {
          cwd: workflowRootDir,
          windowsHide: true,
          env: pythonEnv(hubEnvOverrides),
        });
        ctrl.child = child;
        let stderrBuf = "";
        let lastLines = "";

        child.stdout.on("data", (chunk) => {
          const text = chunk.toString("utf8");
          lastLines += text;
          const pctMatch = text.match(/(\d{1,3})%/);
          if (pctMatch) {
            const pct = Math.min(96, Math.max(15, parseInt(pctMatch[1], 10)));
            task.progressNum = pct;
            task.stageLabel = `🌊 Flow 生成中 (${pct}%)...`;
            notifyChange(false);
          }
        });

        child.stderr.on("data", (chunk) => {
          stderrBuf += chunk.toString("utf8");
        });

        ctrl.signal.addEventListener("abort", () => {
          killProcessTree(child.pid);
          reject(new Error("USER_STOPPED"));
        });

        child.on("error", (err) => reject(err));
        child.on("close", (code) => {
          if (ctrl.aborted) return reject(new Error("USER_STOPPED"));
          if (code === 0 && fs.existsSync(outPath)) {
            return resolve();
          }
          const rawErr = (stderrBuf || lastLines || `Flow 退出码 ${code}`).trim();
          reject(describeFlowFailure(rawErr, acc));
        });
      });
      ctrl.spend = flowSpend(task, acc);
      return outPath;
    } finally {
      releaseHub();
    }
  }

  async function runOpenApiTask(task, acc, ctrl) {
    const isColab = task.engine === "colab";
    const c = resolveConfigForTask(task);
    const baseUrl = isColab
      ? "http://127.0.0.1:18188"
      : String(c.baseUrl || "https://www.runninghub.ai").replace(/\/+$/, "");

    let colabUpstreamUrl = "";
    let comfyJsonPath = c.comfyJsonPath ? String(c.comfyJsonPath).trim() : "";
    if (isColab) {
      task.stageLabel = "☁️ 正在检查 Colab 本地网关...";
      task.progressNum = 8;
      notifyChange(false);
      colabUpstreamUrl = getColabUpstreamUrl(c);
      if (!comfyJsonPath || !fs.existsSync(comfyJsonPath)) {
        const bundled = path.join(workflowRootDir, "workspace_data", "config", "干爽去BGM终极版.json");
        const fallback = path.join(__dirname, "..", "干爽去BGM终极版.json");
        comfyJsonPath = fs.existsSync(bundled) ? bundled : fs.existsSync(fallback) ? fallback : "";
      }
      await engine.ensureLocalColabGatewayReady(colabUpstreamUrl);
    }

    if (ctrl.aborted) throw new Error("USER_STOPPED");
    if (!c.workflowId) throw new Error("未找到可用的工作流 ID，请在设置或参数栏指定工作流");

    if (!c.nodeImages || !c.nodePrompt || (task.audioPath && !c.nodeAudio)) {
      if (typeof engine.detectNodes === "function") {
        await engine.detectNodes(c, acc.key).catch((_swallowErr) => typeof __swallow === "function" && __swallow("manual_studio.cjs:runOpenApiTask", _swallowErr));
      }
    }

    const uploadedFiles = [];
    for (let i = 0; i < (task.images || []).length; i++) {
      if (ctrl.aborted) throw new Error("USER_STOPPED");
      const imgPath = task.images[i];
      if (!imgPath || !fs.existsSync(imgPath)) {
        throw new Error(`找不到参考图（第 ${i + 1} 张）：${imgPath || "(空路径)"}`);
      }
      task.stageLabel = `上传参考图 (${i + 1}/${task.images.length})...`;
      task.progressNum = 12 + i * 4;
      notifyChange(false);

      const fileBuf = await fsp.readFile(imgPath);
      const ext = (path.extname(imgPath) || ".png").toLowerCase();
      const imgMime = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : ext === ".webp" ? "image/webp" : "image/png";
      const form = new FormData();
      form.append("apiKey", acc.key);
      form.append("fileType", "image");
      form.append("file", new Blob([fileBuf], { type: imgMime }), `manual_${Date.now()}_${i}${ext}`);
      const upResp = await fetch(`${baseUrl}/task/openapi/upload`, {
        method: "POST",
        body: form,
        signal: ctrl.signal,
      });
      const upJson = await upResp.json();
      if (!upJson || upJson.code !== 0) {
        throw new Error(`上传图片失败：${upJson?.msg || upJson?.code}`);
      }
      uploadedFiles.push(String(upJson.data.fileName));
    }

    let uploadedAudioFn = "";
    if (task.audioPath) {
      if (ctrl.aborted) throw new Error("USER_STOPPED");
      task.stageLabel = "上传音频驱动文件...";
      task.progressNum = 22;
      notifyChange(false);
      const audioBuf = await fsp.readFile(task.audioPath);
      const aExt = path.extname(task.audioPath) || ".wav";
      const form = new FormData();
      form.append("apiKey", acc.key);
      form.append("fileType", "audio");
      form.append("file", new Blob([audioBuf]), `manual_audio_${Date.now()}${aExt}`);
      const upAudio = await fetch(`${baseUrl}/task/openapi/upload`, {
        method: "POST",
        body: form,
        signal: ctrl.signal,
      }).then((r) => r.json());
      if (!upAudio || upAudio.code !== 0) {
        throw new Error(`上传音频失败：${upAudio?.msg || upAudio?.code}`);
      }
      uploadedAudioFn = String(upAudio.data.fileName);
    }

    // 参数拼装与批量引擎共用 rh_workflow_driver.buildRhNodeInfoList（没配的节点不写）
    const { nodeInfoList } = rhWorkflowDriver.buildRhNodeInfoList({
      c,
      uploadedFiles,
      uploadedAudioFn,
      prompt: task.prompt || "",
      duration: task.mode !== "image" ? Number(task.params?.duration || 10) : undefined,
      aspectValue: c.nodeAspect ? resolveWorkflowAspectValue(task.params?.aspect || "9:16", c) : "",
      seed: task.params?.seed,
    });

    // 统一经由共享无状态驱动 rh_workflow_driver.cjs 注入干爽去BGM参数并提交 OpenAPI 任务（与批量视频引擎共用）
    rhWorkflowDriver.injectDryWorkflowNodeInfoList(nodeInfoList, {
      workflowId: c.workflowId,
      shift: c && c.shift,
    });

    task.stageLabel = `${ENGINE_LABELS[task.engine]} 提交云端任务...`;
    task.progressNum = 30;
    notifyChange(false);

    const createRes = await submitToCloud(ctrl, (signal) =>
      rhWorkflowDriver.createRhOpenApiTask({
        baseUrl,
        apiKey: acc.key,
        workflowId: String(c.workflowId || "2112081804660781057"),
        nodeInfoList,
        instanceType: isColab ? "default" : task.params?.instanceType || "default",
        isColab,
        comfyJsonPath,
        colabUpstreamUrl,
        signal,
      })
    );

    if (!createRes || createRes.code !== 0 || !createRes.data?.taskId) {
      throw new Error(`提交任务失败：${createRes?.msg || JSON.stringify(createRes).slice(0, 140)}`);
    }

    trackRemote(task, acc, ctrl, { taskId: String(createRes.data.taskId), baseUrl });
    return waitOpenApiResult(task, acc, ctrl);
  }

  // 等云端跑完并下载。新提交的和重启后续接的都走这里
  async function waitOpenApiResult(task, acc, ctrl) {
    const isColab = task.engine === "colab";
    const { taskId: remoteTaskId, baseUrl } = task.remote;
    let pollStart = Date.now();
    const maxWaitMs = 25 * 60 * 1000;
    let completedSuccess = false;
    let misses = 0;

    while (Date.now() - pollStart < maxWaitMs) {
      if (ctrl.aborted) throw new Error("USER_STOPPED");
      await new Promise((r) => setTimeout(r, 3500));
      if (ctrl.aborted) throw new Error("USER_STOPPED");

      const stRes = await fetch(`${baseUrl}/task/openapi/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey: acc.key, taskId: remoteTaskId }),
        signal: ctrl.signal,
      }).then((r) => r.json()).catch(() => null);

      const taskStatus = String(stRes?.data || "").toUpperCase();
      if (taskStatus === "SUCCESS") {
        ctrl.remoteJob = null; // 云端已经结束，没有可取消的了
        completedSuccess = true;
        break;
      }
      if (taskStatus === "QUEUED") pollStart = Date.now(); // 排队不算生成时间，与批量引擎一致
      // 重启后云端可能已经不认识这个编号（有回应但没有状态），别一直占着账号干等
      if (ctrl.resumed && stRes && !taskStatus && ++misses >= LOST_TASK_MAX_MISSES) {
        throw new Error(`云端查不到这个任务了（编号 ${remoteTaskId}），请到 RunningHub 网站确认后再决定是否重跑`);
      }
      if (taskStatus === "FAILED" || taskStatus === "ERROR") {
        ctrl.remoteJob = null;
        let detailReason = "";
        try {
          const failResp = await fetch(`${baseUrl}/task/openapi/outputs`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ apiKey: acc.key, taskId: remoteTaskId }),
            signal: ctrl.signal,
          });
          const failJson = await failResp.json().catch(() => null);
          const fr = failJson?.data?.failedReason;
          if (fr) {
            const exType = fr.exception_type || "";
            const nName = fr.node_name ? `@${fr.node_name}(#${fr.node_id || ""})` : "";
            const exMsg = String(fr.exception_message || "").replace(/\s+/g, " ").trim().slice(0, 180);
            detailReason = ` · ${exType}${nName}${exMsg ? `: ${exMsg}` : ""}`;
          } else if (failJson?.msg && failJson.msg !== "success") {
            detailReason = ` · ${String(failJson.msg).slice(0, 140)}`;
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.cjs:runOpenApiTask", _swallowErr); }
        throw new Error(`云端生成失败 (${taskStatus}${detailReason} · TaskID: ${remoteTaskId})`);
      }

      const elapsedSec = Math.round((Date.now() - pollStart) / 1000);
      const estPct = Math.min(92, 32 + Math.floor(elapsedSec * 0.5));
      task.progressNum = estPct;
      task.stageLabel =
        isColab && taskStatus === "QUEUED"
          ? `☁️ Colab 网关已接单排队中，等待云端节点开机 (${elapsedSec}s)...`
          : `${ENGINE_LABELS[task.engine]} 生成中 (${elapsedSec}s)...`;
      notifyChange(false);
    }

    if (!completedSuccess) {
      throw new Error("云端生成超时（超过 25 分钟）");
    }

    const outRes = await fetch(`${baseUrl}/task/openapi/outputs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apiKey: acc.key, taskId: remoteTaskId }),
      signal: ctrl.signal,
    }).then((r) => r.json()).catch(() => null);

    const items = outRes && outRes.code === 0 && Array.isArray(outRes.data) ? outRes.data : [];
    const isVideoItem = (x) => /\.(mp4|mov|webm)/i.test(String((x && (x.fileUrl || x.url)) || ""));
    const item = (task.mode === "video" && items.find(isVideoItem)) || items[0];
    const itemUrl = item && (item.fileUrl || item.url);
    if (itemUrl) {
      task.stageLabel = "正在下载成品到本地...";
      task.progressNum = 95;
      notifyChange(false);
      const outPath = await downloadResult(task, ctrl, itemUrl);
      const costSec = Number(item.taskCostTime) || elapsedRunSec(task, ctrl);
      ctrl.spend = isColab
        ? { costSec, colabCu: Math.max(0.01, Number(((costSec * 6.71) / 3600).toFixed(2))), taskId: remoteTaskId }
        : { costSec, consumeCoins: estimateRhCoins(item.consumeCoins, costSec), taskId: remoteTaskId };
      return outPath;
    }
    throw new Error(`未获取到云端生成结果：${outRes?.msg || JSON.stringify(outRes || {}).slice(0, 120)}`);
  }

  function loadLocalWorkflowJson(c) {
    if (typeof engine.getLocalOrBuiltinWorkflowPrompt === "function") {
      try {
        const raw = engine.getLocalOrBuiltinWorkflowPrompt(c);
        if (raw) return JSON.parse(raw);
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.cjs:loadLocalWorkflowJson", _swallowErr); }
    }
    const candidates = [
      c && c.comfyJsonPath ? String(c.comfyJsonPath).trim() : "",
      path.join(workflowRootDir, "workspace_data", "config", "干爽去BGM终极版.json"),
      path.join(__dirname, "..", "干爽去BGM终极版.json"),
    ].filter((p) => p && fs.existsSync(p));
    if (candidates.length > 0) {
      return JSON.parse(fs.readFileSync(candidates[0], "utf8"));
    }
    return null;
  }

  async function runRhEnhancedTask(task, acc, ctrl) {
    const seatLabel = acc.note || acc.name || acc.profileDir || "网页席位";
    const todayKey = getTodayDateStr();
    task.stageLabel = `✨ RH-Enhanced [${seatLabel}] 验证登录态与福利额度...`;
    task.progressNum = 8;
    notifyChange(false);

    const userDataDir = acc.userDataDir || engine.getChromeUserDataDir();
    const check = await engine.fetchLiveRhSeatUserInfo(userDataDir, acc.profileDir, { autoClaim: true, forceRefresh: true });
    if (ctrl.aborted) throw new Error("USER_STOPPED");
    if (check.connStatus !== "connected" || !check.token) {
      acc.connStatus = check.connStatus || "expired";
      if (typeof engine.saveProMeta === "function") engine.saveProMeta();
      throw new Error(`RH-Enhanced 席位 [${seatLabel}] 登录已失效，请先重新验证`);
    }
    if (check.freeVideoRemaining !== null && check.freeVideoRemaining !== undefined) {
      acc.freeVideoRemaining = Number(check.freeVideoRemaining);
      acc.freeVideoDate = todayKey;
    }
    const cNum = parseFloat(check.rhCoins || acc.coins || "0");
    if (!isNaN(cNum)) {
      acc.coins = String(cNum);
      acc.noBalance = cNum <= 0;
    }
    if (typeof engine.saveProMeta === "function") engine.saveProMeta();

    const freeLeft = acc.freeVideoDate === todayKey ? Number(acc.freeVideoRemaining ?? 0) : 0;
    if (freeLeft <= 0 && acc.noBalance) {
      acc.freeVideoRemaining = 0;
      acc.freeVideoDate = todayKey;
      throw new Error(`RH_ENHANCED_NO_QUOTA:席位 [${seatLabel}] 今日免费额度已用完且余额不足`);
    }

    const outPath = buildTargetOutputPath(task, ".mp4");
    await rhEnhancedEngine.runRhEnhancedVideo({
      rhToken: check.token,
      baseUrl: check.baseUrl || acc.baseUrl || "https://www.runninghub.ai",
      prompt: task.prompt || "",
      images: Array.isArray(task.images) ? task.images : [],
      audioPath: task.audioPath || "",
      duration: Number(task.params?.duration || 8),
      aspectRatio: task.params?.aspect || "9:16",
      creationMode: task.params?.creationMode || "multimodal",
      audioMode: task.params?.audioMode || "native",
      generateCount: Math.max(1, Math.min(4, Number(task.params?.batchCount || 1) || 1)),
      outPath,
      signal: ctrl.signal,
      preferFreeOnly: Boolean(acc.noBalance || task.params?.preferFreeOnly),
      onProgress: (pct, label) => reportRhEnhanced(task, acc, ctrl, pct, label),
      onTaskCreated: ({ taskId, baseUrl, authHeaders, isFree }) => {
        trackRemote(task, acc, ctrl, { taskId, baseUrl, authHeaders });
        Object.assign(task.remote, { isFree, outPath, coinsBefore: cNum });
        if (isFree) {
          acc.freeVideoRemaining = Math.max(0, Number(acc.freeVideoRemaining ?? 1) - 1);
          acc.freeVideoDate = todayKey;
          if (typeof engine.saveProMeta === "function") engine.saveProMeta();
        }
        notifyChange(true);
      },
    }).then((res) => settleRhEnhanced(task, acc, ctrl, res));
    return outPath;
  }

  function reportRhEnhanced(task, acc, ctrl, pct, label) {
    if (ctrl.aborted) return;
    task.progressNum = pct;
    const note = task.remote && task.remote.stopRequested ? UNSTOPPABLE_NOTE : "";
    task.stageLabel = `${note}[${acc.note || acc.name || acc.profileDir || "网页席位"}] ${label}`;
    notifyChange(false);
  }

  async function settleRhEnhanced(task, acc, ctrl, res) {
    ctrl.spend = {
      costSec: res.costSec,
      consumeCoins: task.remote.isFree ? 0 : await settleWebSeatCoins(acc, Number(task.remote.coinsBefore)),
      taskId: res.taskId,
    };
  }

  // 停止后补收、工作台重启后接着取：只凭编号查询和下载
  async function waitRhEnhancedResult(task, acc, ctrl) {
    const res = await rhEnhancedEngine.collectRhEnhancedVideo({
      ...ctrl.remoteJob,
      outPath: task.remote.outPath,
      signal: ctrl.signal,
      onProgress: (pct, label) => reportRhEnhanced(task, acc, ctrl, pct, label),
    });
    await settleRhEnhanced(task, acc, ctrl, res);
    return res.outPath;
  }

  async function runRhWebTask(task, acc, ctrl) {
    const c = resolveConfigForTask(task);
    if (!c.workflowId) throw new Error("未找到可用的工作流 ID");
    const rawBase = String(c.baseUrl || "https://www.runninghub.ai").replace(/\/+$/, "");
    const baseUrl = /runninghub\.(ai|cn)/i.test(rawBase) ? rawBase : "https://www.runninghub.ai";
    const seatLabel = acc.note || acc.name || acc.profileDir || "网页席位";

    task.stageLabel = `🌐 网页号 [${seatLabel}] 验证登录态...`;
    task.progressNum = 8;
    notifyChange(false);

    const userDataDir = acc.userDataDir || acc.customUserDataDir || engine.getChromeUserDataDir();
    const shouldAutoClaim = Boolean(engine.proMeta && engine.proMeta.autoClaimDailyBonus !== false);
    const check = await engine.fetchLiveRhSeatUserInfo(userDataDir, acc.profileDir, { autoClaim: shouldAutoClaim });
    if (ctrl.aborted) throw new Error("USER_STOPPED");
    if (check.rhCoins !== undefined && check.rhCoins !== "") {
      acc.coins = check.rhCoins;
      const cNum = parseFloat(check.rhCoins);
      if (!isNaN(cNum)) {
        acc.noBalance = cNum <= 0;
        if (typeof engine.saveProMeta === "function") engine.saveProMeta();
      }
    }
    if (check.connStatus !== "connected" || !check.token) {
      acc.connStatus = check.connStatus || "expired";
      if (typeof engine.saveProMeta === "function") engine.saveProMeta();
      throw new Error(`网页账号 [${seatLabel}] 登录已失效，请先重新验证`);
    }
    if (acc.noBalance) {
      throw new Error(`RH_NO_BALANCE:网页账号 [${seatLabel}] 余额/积分不足（当前 ${acc.coins}）`);
    }

    const rhToken = check.token;
    const rhId = check.rhId || (check.candidateTokens?.[0]?.sub) || "";
    const authHeaders = buildWebAuthHeaders(rhToken, baseUrl);
    ctrl.coinsBefore = parseFloat(acc.coins);

    const authRes = await fetch(`${baseUrl}/api/instance/access/auth`, {
      method: "POST",
      headers: authHeaders,
      body: "{}",
      signal: ctrl.signal,
    }).then((r) => r.json()).catch(() => null);
    if (ctrl.aborted) throw new Error("USER_STOPPED");
    const comfyAuth = authRes?.data?.accessKey || "";
    if (!comfyAuth) {
      throw new Error(`网页账号 [${seatLabel}] 获取 Comfy 上传授权失败`);
    }

    // 读取工作流 JSON 模板（优先本地内置，若有 API Key 也可回退云端模板）
    let wfObj = loadLocalWorkflowJson(c);
    if (!wfObj && typeof engine.getWorkflowPromptTemplate === "function") {
      const anyKey =
        check.seatApiKey ||
        (engine.settings?.apiKeys || []).find((a) => a.key && !String(a.key).startsWith("demoKey"))?.key ||
        "";
      if (anyKey) {
        try {
          const tplStr = await engine.getWorkflowPromptTemplate(c, anyKey);
          if (tplStr) wfObj = JSON.parse(tplStr);
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.cjs:runRhWebTask", _swallowErr); }
      }
    }
    if (!wfObj || typeof wfObj !== "object") {
      throw new Error("未找到本地工作流 JSON 模板，请在设置中确认工作流 JSON 路径");
    }

    const uploadViaWebComfy = async (fileBuf, fileName, mimeType = "image/png") => {
      if (ctrl.aborted) throw new Error("USER_STOPPED");
      const form = new FormData();
      form.append("image", new Blob([fileBuf], { type: mimeType }), fileName);
      const upUrl = `${baseUrl}/upload/image?Rh-Comfy-Auth=${encodeURIComponent(comfyAuth)}&Rh-Identify=${encodeURIComponent(rhId)}`;
      const upResp = await fetch(upUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${rhToken}`,
          "Rh-Comfy-Auth": comfyAuth,
          "Rh-Identify": rhId,
        },
        body: form,
        signal: ctrl.signal,
      });
      const upJson = await upResp.json();
      const rawName = String(upJson?.name || upJson?.data?.fileName || "");
      const subDir = String(upJson?.subfolder || upJson?.data?.subfolder || "").replace(/^\/+|\/+$/g, "");
      const remoteFn = rawName ? (subDir && !rawName.includes("/") ? `${subDir}/${rawName}` : rawName) : "";
      if (!remoteFn) {
        throw new Error(`网页账号上传素材失败：${JSON.stringify(upJson).slice(0, 120)}`);
      }
      return remoteFn;
    };

    const uploadedFiles = [];
    for (let i = 0; i < (task.images || []).length; i++) {
      const imgPath = task.images[i];
      if (!imgPath || !fs.existsSync(imgPath)) {
        throw new Error(`找不到参考图（第 ${i + 1} 张）：${imgPath || "(空路径)"}`);
      }
      task.stageLabel = `🌐 上传参考图 (${i + 1}/${task.images.length})...`;
      task.progressNum = 12 + i * 4;
      notifyChange(false);
      const fileBuf = await fsp.readFile(imgPath);
      const ext = (path.extname(imgPath) || ".png").toLowerCase();
      const imgMime = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : ext === ".webp" ? "image/webp" : "image/png";
      uploadedFiles.push(await uploadViaWebComfy(fileBuf, `manual_${Date.now()}_${i}${ext}`, imgMime));
    }

    let uploadedAudioFn = "";
    if (task.audioPath) {
      task.stageLabel = "🌐 上传音频文件...";
      task.progressNum = 22;
      notifyChange(false);
      const audioBuf = await fsp.readFile(task.audioPath);
      const aExt = path.extname(task.audioPath) || ".wav";
      uploadedAudioFn = await uploadViaWebComfy(audioBuf, `manual_audio_${Date.now()}${aExt}`, "audio/wav");
    }

    // 参数拼装与批量引擎共用 rh_workflow_driver.buildRhNodeInfoList（没配的节点不写）
    const aspectFieldName = splitList(c.fields || "image,text,value,aspect_ratio,seed")[3] || "";
    const tplAspect = c.nodeAspect ? wfObj?.[String(c.nodeAspect)]?.inputs?.[aspectFieldName] || "" : "";
    const { nodeInfoList: injectList } = rhWorkflowDriver.buildRhNodeInfoList({
      c,
      uploadedFiles,
      uploadedAudioFn,
      prompt: task.prompt || "",
      duration: task.mode !== "image" ? Number(task.params?.duration || 10) : undefined,
      aspectValue: c.nodeAspect ? resolveWorkflowAspectValue(task.params?.aspect || "9:16", c, tplAspect) : "",
      seed: task.params?.seed,
    });
    if (c.nodeAspect && c.megapixels !== "" && c.megapixels !== undefined && !isNaN(Number(c.megapixels))) {
      injectList.push({ nodeId: String(c.nodeAspect), fieldName: "megapixels", fieldValue: Number(c.megapixels) });
    }
    if (c.nodeSteps && c.steps !== "" && c.steps !== undefined && !isNaN(Number(c.steps))) {
      injectList.push({ nodeId: String(c.nodeSteps), fieldName: "steps", fieldValue: Math.max(1, Math.round(Number(c.steps))) });
    }
    if (c.nodeSampler) {
      if (c.transitionStep !== "" && c.transitionStep !== undefined && !isNaN(Number(c.transitionStep))) {
        injectList.push({ nodeId: String(c.nodeSampler), fieldName: "transition_step", fieldValue: Math.max(0, Math.round(Number(c.transitionStep))) });
      }
      if (c.lowresScale !== "" && c.lowresScale !== undefined && !isNaN(Number(c.lowresScale))) {
        injectList.push({ nodeId: String(c.nodeSampler), fieldName: "lowres_scale", fieldValue: Number(c.lowresScale) });
      }
    }

    rhWorkflowDriver.applyNodeInfoListToWorkflow(wfObj, injectList);

    // 兼容本地「干爽去BGM终极版」节点净化
    // 统一经由共享无状态驱动 rh_workflow_driver.cjs 清洗槽位、注入干爽去BGM参数并提交 RH 网页任务（与批量视频引擎共用）
    rhWorkflowDriver.sanitizeAndInjectRhWebWorkflow(wfObj, {
      workflowId: c.workflowId,
      shift: c && c.shift,
      uploadedAudioFn,
    });

    task.stageLabel = `🌐 网页号 [${seatLabel}] 提交云端任务...`;
    task.progressNum = 28;
    notifyChange(false);

    const createJson = await submitToCloud(ctrl, (signal) =>
      rhWorkflowDriver.createRhWebTask({
        baseUrl,
        authHeaders,
        workflowId: String(c.workflowId),
        wfObj,
        instanceType: task.params?.instanceType || "default",
        usePersonalQueue: false,
        signal,
      })
    );
    const remoteTaskId = String((createJson?.data || createJson)?.taskId || "");
    if (!createJson || createJson.code !== 0 || !remoteTaskId) {
      const errRaw = String(createJson?.msg || createJson?.code || "未知错误");
      if (rhWorkflowDriver.isRhBalanceError(errRaw)) {
        acc.noBalance = true;
        if (typeof engine.saveProMeta === "function") engine.saveProMeta();
        throw new Error(`RH_NO_BALANCE:网页账号 [${seatLabel}] 余额/算力不足（${errRaw}）`);
      }
      throw new Error(`网页账号 [${seatLabel}] 提交失败：${errRaw}`);
    }

    trackRemote(task, acc, ctrl, { taskId: remoteTaskId, baseUrl, authHeaders });
    return waitRhWebResult(task, acc, ctrl);
  }

  // 网页接口只能翻列表找任务：第一页没有就往后翻几页（重启续接时，任务可能已被新任务挤到后面）
  async function findWebRecord({ url, authHeaders, signal, size, pickList, match }) {
    let reached = false;
    for (let current = 1; current <= WEB_MAX_PAGES; current++) {
      const json = await fetch(url, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ current, size }),
        signal,
      }).then((r) => r.json()).catch(() => null);
      const list = pickList(json);
      if (!Array.isArray(list)) break;
      reached = true;
      const hit = list.find(match);
      if (hit) return { reached, hit };
      if (list.length < size) break;
    }
    return { reached, hit: null };
  }

  async function waitRhWebResult(task, acc, ctrl) {
    const { taskId: remoteTaskId, baseUrl } = task.remote;
    const { authHeaders } = ctrl.remoteJob;
    const seatLabel = acc.note || acc.name || acc.profileDir || "网页席位";
    const pollStart = Date.now();
    const maxWaitMs = 30 * 60 * 1000;
    let completed = false;
    let misses = 0;

    while (Date.now() - pollStart < maxWaitMs) {
      if (ctrl.aborted) throw new Error("USER_STOPPED");
      await new Promise((r) => setTimeout(r, 4500));
      if (ctrl.aborted) throw new Error("USER_STOPPED");

      const elapsedSec = Math.round((Date.now() - pollStart) / 1000);
      task.progressNum = Math.min(93, Math.max(30, Math.round(30 + 63 * (1 - Math.exp(-elapsedSec / 180)))));
      task.stageLabel = `🌐 网页号 [${seatLabel}] 生成中 (${elapsedSec}s)...`;
      notifyChange(false);

      const { reached, hit: matched } = await findWebRecord({
        url: `${baseUrl}/task/list`,
        authHeaders,
        signal: ctrl.signal,
        size: WEB_PAGE_SIZE,
        pickList: (j) => j?.data?.records,
        match: (r) => String(r.taskId) === remoteTaskId,
      });
      if (ctrl.resumed && reached && !matched && ++misses >= LOST_TASK_MAX_MISSES) {
        throw new Error(`云端查不到这个任务了（编号 ${remoteTaskId}），请到 RunningHub 网站确认后再决定是否重跑`);
      }
      const taskStatus = String(matched?.taskStatus || "").toUpperCase();
      if (taskStatus === "SUCCESS") {
        ctrl.remoteJob = null; // 云端已经结束，没有可取消的了
        completed = true;
        break;
      }
      if (taskStatus === "FAILED" || taskStatus === "ERROR") {
        ctrl.remoteJob = null;
        throw new Error(`网页云端生成失败 (${matched?.taskResultDesc || taskStatus})`);
      }
    }

    if (!completed) throw new Error("网页云端生成超时");

    task.stageLabel = "🌐 正在下载网页成品到本地...";
    task.progressNum = 96;
    notifyChange(false);

    let item = null;
    for (let attempt = 0; attempt < 4 && !item; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 2500));
      ({ hit: item } = await findWebRecord({
        url: `${baseUrl}/api/output/v2/history`,
        authHeaders,
        signal: ctrl.signal,
        size: 20,
        pickList: (j) => j?.data,
        match: (x) => String(x.taskId) === remoteTaskId && x.fileUrl,
      }));
      if (ctrl.aborted) throw new Error("USER_STOPPED");
    }
    if (!item) throw new Error(`云端已经生成好，但没找到下载地址。云端任务编号：${remoteTaskId}，可以到 RunningHub 网站下载，不用重跑`);

    const outPath = await downloadResult(task, ctrl, item.fileUrl);
    const costSec = Number(item.taskCostTime) || elapsedRunSec(task, ctrl);
    const consumed = await settleWebSeatCoins(acc, ctrl.resumed ? NaN : ctrl.coinsBefore, item.consumeCoins);
    ctrl.spend = { costSec, consumeCoins: estimateRhCoins(consumed, costSec), taskId: remoteTaskId };
    return outPath;
  }

  async function runWebImageRunnerTask(task, acc, ctrl) {
    const runnerScript = path.join(workflowRootDir, "core", "workflow_runner.py");
    if (!fs.existsSync(runnerScript)) {
      throw new Error(`找不到生图脚本：${runnerScript}`);
    }
    const outPath = buildTargetOutputPath(task, ".png");
    const params = task.params || {};
    const pyArgs = [
      runnerScript,
      "--manual-image",
      "--platform",
      task.engine,
      "--prompt",
      task.prompt || "",
      "--output",
      outPath,
      "--aspect",
      params.aspect || "9:16",
    ];
    if (task.engine === "grok") {
      pyArgs.push("--quality", params.quality || "quality");
    }
    if (Array.isArray(task.images) && task.images.length > 0) pyArgs.push("--images", ...task.images);

    // 优先走统一身份账号池（Identity Hub 多沙盒轮询：Flow 沙盒 #2~#7 等）；无统一沙盒时平滑回落旧版默认沙盒
    let hubExecEnv = {};
    let acquiredHubAccountId = "";
    const hubMgr = engine && engine.identityHubManager;
    if (acc && acc.isIdentityHubSeat && hubMgr && typeof hubMgr.resolveExecutionParams === "function") {
      const hubExec = hubMgr.resolveExecutionParams(task.engine, { accountId: acc.id });
      if (hubExec && hubExec.ok) {
        acquiredHubAccountId = hubExec.accountId;
        hubExecEnv = hubExec.envOverrides || {};
        if (typeof hubMgr.acquirePlatformTab === "function") {
          hubMgr.acquirePlatformTab(acquiredHubAccountId, task.engine, { spawnBrowser: false });
        }
        pyArgs.push("--browser", "chrome", "--port", String(hubExec.cdpPort), "--user-data-dir", hubExec.userDataDir);
        if (hubExec.profileDir) {
          pyArgs.push("--profile-dir", hubExec.profileDir);
        }
      }
    } else {
      // 切片 1：企业级端口频段与沙盒隔离（GPT=23000+ / Grok=24000+），未初始化沙盒或开启「应急备用浏览器」时自动平滑回落 9222 零中断
      const sandboxManager = require("./core/sandbox_manager.cjs");
      const useFallbackBrowser = Boolean(engine && engine.proMeta && engine.proMeta.useFallbackImageBrowser);
      if (!useFallbackBrowser && sandboxManager.hasInitializedSandbox(workflowRootDir, task.engine, "default", "chrome")) {
        const sbPort = sandboxManager.allocateAccountPort(task.engine, "default", "chrome");
        const sbDir = sandboxManager.getSandboxUserDataDir(workflowRootDir, task.engine, "default", "chrome");
        pyArgs.push("--browser", "chrome", "--port", String(sbPort), "--user-data-dir", sbDir);
      }
    }

    task.stageLabel = `${ENGINE_LABELS[task.engine]} [${acc.note || "默认浏览器"}] 正在连接沙盒生图...`;
    task.progressNum = 18;
    notifyChange(false);

    try {
      await new Promise((resolve, reject) => {
        const child = spawn(resolvePythonExecutable(), pyArgs, {
          cwd: workflowRootDir,
          windowsHide: true,
          env: {
            ...process.env,
            ...hubExecEnv,
            H3_WORKBENCH_EXEC_TOKEN: workbenchExecToken,
            PYTHONIOENCODING: "utf-8",
            PYTHONUNBUFFERED: "1",
          },
        });
        ctrl.child = child;
        let errText = "";
        let outText = "";

        child.stdout.on("data", (chunk) => {
          const txt = chunk.toString("utf8");
          outText += txt;
          if (/已发送|waiting|等待/i.test(txt)) {
            task.progressNum = 55;
            task.stageLabel = `${ENGINE_LABELS[task.engine]} [${acc.note || "默认"}] 云端生成中...`;
            notifyChange(false);
          }
        });
        child.stderr.on("data", (chunk) => {
          errText += chunk.toString("utf8");
        });
        const hardTimer = setTimeout(() => {
          try {
            if (process.platform === "win32" && child.pid) {
              spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).unref();
            } else {
              child.kill("SIGTERM");
            }
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.cjs:runWebImageRunnerTask", _swallowErr); }
          reject(new Error(`${ENGINE_LABELS[task.engine]} 生图超时 (240s)，已自动释放队列槽位`));
        }, 240000);
        ctrl.signal.addEventListener("abort", () => {
          clearTimeout(hardTimer);
          try {
            if (process.platform === "win32" && child.pid) {
              spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).unref();
            } else {
              child.kill("SIGTERM");
            }
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.cjs:runWebImageRunnerTask", _swallowErr); }
          reject(new Error("USER_STOPPED"));
        });
        child.on("error", (err) => {
          clearTimeout(hardTimer);
          reject(err);
        });
        child.on("close", (code) => {
          clearTimeout(hardTimer);
          if (ctrl.aborted) return reject(new Error("USER_STOPPED"));
          if (code === 0 && fs.existsSync(outPath)) return resolve();
          const msg = (errText || outText || `${ENGINE_LABELS[task.engine]} 退出码 ${code}`).trim().slice(-320);
          reject(new Error(msg));
        });
      });
    } finally {
      if (acquiredHubAccountId && hubMgr && typeof hubMgr.releasePlatformTab === "function") {
        try {
          hubMgr.releasePlatformTab(acquiredHubAccountId, task.engine);
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.cjs:runWebImageRunnerTask", _swallowErr); }
      }
    }
    if (params.saveToPath && fs.existsSync(outPath)) {
      try {
        fs.mkdirSync(path.dirname(params.saveToPath), { recursive: true });
        fs.copyFileSync(outPath, params.saveToPath);
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.cjs:runWebImageRunnerTask", _swallowErr); }
    }
    return outPath;
  }

  // adopt：工作台重启前派给插件的任务。插件在浏览器里，不受工作台关闭影响，照着编号接着等它回传
  async function runDreaminaExtJob(task, acc, ctrl, { adopt = false, ...job } = {}) {
    const { workerId, outPath, jobId = "" } = task.remote;
    if (adopt) {
      ctrl.attached = true;
      resumeWaits.delete(task.id);
    }
    const heard = { at: Date.now() };
    const lost = new AbortController();
    const lostTimer = setInterval(() => {
      // 接回来以后一直没听到插件的任何消息：浏览器可能关了，不能无限等下去
      if (adopt && Date.now() - heard.at > RESUME_GIVE_UP_MS) lost.abort();
    }, 30000);
    try {
      await engine.dreaminaExtBridge.runSegmentJob({
        ...job,
        workerId,
        adoptJobId: adopt ? jobId : "",
        segName: task.title || task.id || "canvas_video",
        outPath,
        signal: AbortSignal.any([ctrl.signal, lost.signal]),
        onAssigned: (id) => {
          task.remote.jobId = id;
          notifyChange(true);
        },
        onProgress: (pct, status, label) => {
          if (ctrl.aborted) return;
          heard.at = Date.now();
          if (Number.isFinite(Number(pct))) task.progressNum = Number(pct);
          if (status === "排队中") task.status = "排队中";
          else if (task.status !== "生成中") task.status = "生成中";
          if (label) task.stageLabel = `Dreamina 插件 · ${label}`;
          notifyChange(false);
        },
      });
      return outPath;
    } catch (err) {
      if (!ctrl.aborted && (lost.signal.aborted || /DREAMINA_EXT_LOST/.test(String(err && err.message)))) {
        ctrl.interrupted = true;
        throw new Error("工作台关着的时候，插件手上这条已经结束，没能接回来。先到即梦网页的历史记录里看有没有成片，确认没有再重跑");
      }
      throw err;
    } finally {
      clearInterval(lostTimer);
    }
  }

  async function runDreaminaTask(task, acc, ctrl) {
    const cfg = dreaminaEngine.normalizeDreaminaSettings(engine.proMeta?.dreaminaSettings || {});
    const isImage = task.mode === "image";
    // Dreamina 无限活动已结束，统一按正常点数模式运行，不再做 Unlimited 0积分拦截
    const taskUnlimited = false;
    const taskGenAudio =
      task.params && typeof task.params.generateAudio === "boolean"
        ? task.params.generateAudio
        : cfg.generateAudio !== false;

    const ext = isImage ? ".png" : ".mp4";
    const outPath = buildTargetOutputPath(task, ext);
    const runnerScript = path.join(workflowRootDir, "core", "dreamina_runner.py");
    const bt = String(acc.browserType || "chrome").toLowerCase();
    const spec = engine.detectInstalledBrowserSpec ? engine.detectInstalledBrowserSpec(bt) : {};
    const targetProfile = acc.profileDir || "Default";
    const isolatedUd =
      bt === "firefox"
        ? acc.userDataDir || spec.userDataDir || ""
        : engine.getDreaminaIsolatedUserDataDir
        ? engine.getDreaminaIsolatedUserDataDir(bt, targetProfile)
        : path.join(workflowRootDir, ".runtime", "dreamina_profiles", `${bt}_${targetProfile.replace(/[^a-zA-Z0-9_-]+/g, "_")}`);

    const modelName = isImage
      ? task.params?.model || cfg.imageModel || "Seedream 5.5"
      : task.params?.model || cfg.model || "Dreamina Seedance 2.5";

    if (!isImage && acc && acc.isDreaminaExtSeat && engine && engine.dreaminaExtBridge) {
      const extModeSuffix = taskUnlimited ? "（Unlimited 无限）" : "";
      task.stageLabel = `Dreamina 插件 [${acc.label || "浏览器插件"}] ${modelName}${extModeSuffix} 准备中...`;
      task.progressNum = 12;
      notifyChange(true);

      task.remote = { kind: "ext", workerId: acc.workerId, outPath, createdAt: Date.now() };
      return runDreaminaExtJob(task, acc, ctrl, {
        prompt: task.prompt || "",
        imgPaths: Array.isArray(task.images) ? task.images : [],
        model: String(modelName || "Seedance 2.5").replace(/^Dreamina\s+/i, ""),
        aspectRatio: task.params?.aspect || cfg.aspectRatio || "9:16",
        resolution: String(task.params?.resolution || cfg.resolution || "720P").toUpperCase(),
        duration: Number(task.params?.duration || cfg.durationSec || 15),
        strictUnlimited: taskUnlimited,
      });
    }
    const pyArgs = dreaminaEngine.buildDreaminaRunnerArgs({
      runnerScript,
      action: isImage ? "generate-image" : "run",
      prompt: task.prompt || "",
      outputPath: outPath,
      images: Array.isArray(task.images) ? task.images : [],
      settings: {
        ...cfg,
        model: modelName,
        imageModel: isImage ? modelName : cfg.imageModel,
        refMode: task.params?.dreaminaRefMode || task.params?.refMode || cfg.refMode || "auto",
        aspectRatio: task.params?.aspect || (isImage ? cfg.imageAspectRatio : cfg.aspectRatio) || "9:16",
        imageAspectRatio: task.params?.aspect || cfg.imageAspectRatio || "9:16",
        resolution: isImage ? (task.params?.resolution || cfg.imageResolution || "2K") : (task.params?.resolution || cfg.resolution || "720p"),
        imageResolution: task.params?.resolution || cfg.imageResolution || "2K",
        durationSec: Number(task.params?.duration || cfg.durationSec || 10),
        unlimitedMode: taskUnlimited,
        generateAudio: taskGenAudio,
        imageRequireZeroCost: Boolean(taskUnlimited && cfg.imageRequireZeroCost === true),
      },
      account: {
        browserType: bt,
        browserExe: (acc.browserExe && fs.existsSync(acc.browserExe) ? acc.browserExe : spec.exe) || "",
        userDataDir: isolatedUd,
        profileDir: targetProfile,
      },
      timeoutSec: isImage ? 360 : 480,
      statusFile: trackRunner(task, acc, { outPath }),
    });

    const modeSuffix = taskUnlimited ? "（Unlimited 无限）" : "";
    task.stageLabel = isImage
      ? `Dreamina ${modelName}${modeSuffix} 生图中...`
      : `Dreamina ${modelName}${modeSuffix} 生视频中...`;
    task.progressNum = 12;
    notifyChange(true);

    await new Promise((resolve, reject) => {
      let settled = false;
      const doneResolve = () => {
        if (settled) return;
        settled = true;
        clearTimeout(drmHardTimer);
        resolve();
      };
      const doneReject = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(drmHardTimer);
        reject(err);
      };
      const proc = spawn(resolvePythonExecutable(), [runnerLauncher, ...pyArgs], {
        cwd: workflowRootDir,
        windowsHide: true,
        env: pythonEnv(),
      });
      const killDrmProc = () => killProcessTree(proc.pid);
      const drmTimeoutMs = Math.max(120000, Number((engine.proMeta?.dreaminaSettings?.timeoutSec || 360) * 1000) + 30000);
      const drmHardTimer = setTimeout(() => {
        killDrmProc();
        doneReject(new Error(`Dreamina 任务超时 (${Math.round(drmTimeoutMs / 1000)}s)`));
      }, drmTimeoutMs);
      let outText = "";
      let errText = "";
      ctrl.signal.addEventListener("abort", () => {
        killDrmProc();
        doneReject(new Error("USER_STOPPED"));
      });
      proc.stdout.on("data", (d) => {
        const chunk = d.toString();
        outText += chunk;
        for (const ln of chunk.split(/\r?\n/)) {
          const m = ln.match(/DREAMINA_STAGE:(\{.*\})/);
          if (m) {
            try {
              const stObj = JSON.parse(m[1]);
              if (typeof stObj.pct === "number") task.progressNum = stObj.pct;
              if (stObj.label) task.stageLabel = `Dreamina · ${stObj.label}`;
              notifyChange(false);
            } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.cjs:runDreaminaTask", _swallowErr); }
          }
        }
      });
      proc.stderr.on("data", (d) => (errText += d.toString()));
      proc.on("error", (e) => doneReject(e));
      proc.on("close", (code) => {
        if (ctrl.aborted) return doneReject(new Error("任务已手动取消"));
        const parsed = dreaminaEngine.parseDreaminaRunnerOutput(outText, errText);
        if (code === 0 && parsed.ok && fs.existsSync(outPath)) {
          ctrl.spend = dreaminaSpend(parsed);
          return doneResolve();
        }
        const errMsg = parsed.error || errText.slice(-240) || `Dreamina 退出码 ${code}`;
        if (parsed.error_code === "ZERO_COST_GUARD_BLOCKED" || String(errMsg).includes("ZERO_COST_GUARD_BLOCKED")) {
          try {
            acc.coolUntil = Math.floor(Date.now() / 1000) + 600;
            acc.lastError = "当前账号无无限免费额度，已自动冷却跳过 10 分钟";
            if (engine && typeof engine.saveProMeta === "function") engine.saveProMeta();
            if (engine && typeof engine.emitState === "function") engine.emitState();
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.cjs:runDreaminaTask", _swallowErr); }
        }
        doneReject(new Error(errMsg));
      });
    });
    return outPath;
  }

  async function runHiggsfieldTask(task, acc, ctrl) {
    if (!engine || !engine.higgsfieldExtBridge) {
      throw new Error("Higgsfield 插件桥接服务未启动，请重启工作台后重试");
    }
    const isImage = task.mode === "image";
    const ext = isImage ? ".png" : ".mp4";
    const outPath = buildTargetOutputPath(task, ext);
    const taskUnlimited =
      task.params && typeof task.params.unlimitedMode === "boolean" ? task.params.unlimitedMode : true;
    const rawModel = String(task.params?.model || "").trim();
    const modelName = rawModel === "跟随网页当前" ? "" : rawModel;
    const modeSuffix = taskUnlimited ? "（Unlimited 无限）" : "";
    task.stageLabel = `Higgsfield 插件 [${acc.label || "浏览器插件"}] ${modelName || "网页当前模型"}${modeSuffix} 准备中...`;
    task.progressNum = 12;
    notifyChange(true);

    await engine.higgsfieldExtBridge.runJob({
      workerId: acc.workerId,
      mode: isImage ? "image" : "video",
      segName: task.title || task.id || (isImage ? "hf_image" : "hf_video"),
      prompt: task.prompt || "",
      imgPaths: Array.isArray(task.images) ? task.images : [],
      model: modelName,
      aspectRatio: task.params?.aspect || "9:16",
      resolution: String(task.params?.resolution || (isImage ? "2K" : "720P")).toUpperCase(),
      duration: Number(task.params?.duration || 10),
      strictUnlimited: taskUnlimited,
      outPath,
      signal: ctrl && ctrl.signal ? ctrl.signal : undefined,
      onProgress: (pct, status, label) => {
        if (ctrl && ctrl.aborted) return;
        if (Number.isFinite(Number(pct))) task.progressNum = Number(pct);
        if (status === "排队中") task.status = "排队中";
        else if (task.status !== "生成中") task.status = "生成中";
        if (label) task.stageLabel = `Higgsfield 插件 · ${label}`;
        notifyChange(false);
      },
    });
    return outPath;
  }

  async function executeTask(task, acc, { resume = false } = {}) {
    const ctrl = new AbortController();
    ctrl.aborted = false;
    ctrl.resumed = resume;
    activeRunners.set(task.id, ctrl);

    task.status = "生成中";
    task.accountLabel = acc.note || acc.email || acc.name || acc.masked || acc.profileDir || ENGINE_LABELS[task.engine];
    if (!resume) {
      task.progressNum = 5;
      task.startedAt = Date.now();
      delete task.remote;
    }
    task.error = "";
    notifyChange(true);

    try {
      let outPath = "";
      // 排队期间文件可能被移走：开跑前再查一次，缺一张都不提交
      const missing = resume ? "" : findMissingAsset(task);
      if (missing) throw new Error(`${missing}。没有提交，没有扣费`);
      if (resume) {
        outPath = await resumeRemoteTask(task, acc, ctrl);
      } else if (task.engine === "flow") {
        outPath = await runFlowTask(task, acc, ctrl);
      } else if (task.engine === "higgsfield") {
        outPath = await runHiggsfieldTask(task, acc, ctrl);
      } else if (task.engine === "dreamina") {
        outPath = await runDreaminaTask(task, acc, ctrl);
      } else if (task.engine === "grok" || task.engine === "gpt") {
        outPath = await runWebImageRunnerTask(task, acc, ctrl);
      } else if (task.engine === "rh_enhanced") {
        outPath = await runRhEnhancedTask(task, acc, ctrl);
      } else if (task.engine === "rh_web") {
        outPath = await runRhWebTask(task, acc, ctrl);
      } else {
        outPath = await runOpenApiTask(task, acc, ctrl);
      }
      task.status = "已完成";
      task.progressNum = 100;
      task.outputPath = outPath;
      task.finishedAt = Date.now();
      recordSpend(task, acc, ctrl, outPath);
      task.stageLabel = `生成完成${describeSpend(task.spend)}`;
      // 若为链式锁脸任务（如九宫格 1 -> 2 -> 3），自动把成品传给下一张任务作为参考图并唤醒排队
      if (task.params && task.params.chainNextTaskId && outPath && fs.existsSync(outPath)) {
        const nextTask = tasks.find((x) => x && x.id === task.params.chainNextTaskId);
        if (nextTask && nextTask.status === "等待前置图") {
          const refToPass = task.params.saveToPath && fs.existsSync(task.params.saveToPath) ? task.params.saveToPath : outPath;
          nextTask.images = Array.from(new Set([...(nextTask.images || []), refToPass]));
          nextTask.status = "排队中";
          nextTask.stageLabel = `已自动挂载前置参考图，等待 ${ENGINE_LABELS[nextTask.engine]} 空闲沙盒...`;
        }
      }
      notifyChange(true);
    } catch (err) {
      const errMsg = String(err?.message || err || "未知错误");
      // 重启后还没接上就出错（没网、网关没起来、登录没刷新）：任务留着，稍后再试
      if (resume && !ctrl.attached && !ctrl.aborted) {
        scheduleResumeRetry(task, errMsg);
        return;
      }
      if (ctrl.interrupted) {
        task.status = "已中断";
        task.progressNum = 0;
        task.error = errMsg;
        task.stageLabel = errMsg;
        task.finishedAt = Date.now();
        notifyChange(true);
        return;
      }
      if (task.engine === "rh_enhanced" && ctrl.aborted && task.remote && task.remote.taskId) {
        const job = ctrl.remoteJob; // 重启后还没重新登录上时没有它，先当作停不掉处理
        ctrl.remoteJob = null;
        const { stopped } = !job || task.remote.stopRequested ? { stopped: false } : await rhEnhancedEngine.stopRhEnhancedTask(job);
        if (!stopped && !task.remote.stopRequested) {
          // 钱已经花了：留着任务，由 resumeRemoteTasks 接着等片子出来。再点一次停止才是真的不要
          task.remote.stopRequested = true;
          task.status = "生成中";
          task.stageLabel = UNSTOPPABLE_NOTE;
        } else {
          task.status = "已取消";
          task.stageLabel = stopped ? "已手动停止，云端也停了" : describeUnstoppable(task);
          task.progressNum = 0;
          task.finishedAt = Date.now();
        }
        notifyChange(true);
        return;
      }
      // 停止、超时、查询失败：云端还在跑就去取消，免得人不等了、钱照扣
      const cloudCancelled = cancelRemote(task, ctrl.remoteJob, ctrl.aborted ? "手动停止" : errMsg);
      ctrl.remoteJob = null;
      // GPT / Grok 统一身份沙盒轮询自动切号容灾：遇到额度满、掉登录、端口连不上或超时，冷却当前沙盒并立刻切换下一个健康沙盒重试
      if (
        (task.engine === "gpt" || task.engine === "grok") &&
        acc &&
        acc.isIdentityHubSeat &&
        !ctrl.aborted &&
        errMsg !== "USER_STOPPED"
      ) {
        const isQuotaOrLogin =
          /GPT_QUOTA_EXHAUSTED|GPT_LOGIN_REQUIRED|image creation unavailable|额度已满|掉登录|真人验证/i.test(errMsg);
        const isRecoverable =
          isQuotaOrLogin || /超时|timeout|无法连接本地 Chrome|频控/i.test(errMsg);
        if (isRecoverable) {
          const coolMs = isQuotaOrLogin ? 30 * 60 * 1000 : 3 * 60 * 1000;
          acc.coolUntil = Date.now() / 1000 + coolMs / 1000;
          if (engine && engine.identityHubManager && typeof engine.identityHubManager.markPlatformCooldown === "function") {
            try {
              engine.identityHubManager.markPlatformCooldown(
                acc.id,
                task.engine,
                isQuotaOrLogin ? "quota_exhausted" : "timeout",
                coolMs
              );
            } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.cjs:executeTask", _swallowErr); }
          }
          const hubPoolSize = listHubPoolAccounts(task.engine).length;
          const maxRetries = Math.min(6, Math.max(1, hubPoolSize - 1));
          const retries = Number(task._hubRetries || 0);
          const nextAcc = retries < maxRetries ? pickIdleAccount(task.engine, { dryRun: true }) : null;
          if (nextAcc && nextAcc.id !== acc.id) {
            task._hubRetries = retries + 1;
            task.status = "排队中";
            task.stageLabel = `${acc.note || "当前沙盒"} 受限/超时，已自动轮询切换下一沙盒重试 (${task._hubRetries}/${maxRetries})...`;
            task.error = "";
            notifyChange(true);
            return;
          }
        }
      }
      if (/^RH_TOKEN_EXPIRED:/i.test(errMsg) && task.engine === "rh_enhanced") {
        acc.connStatus = "expired";
        acc.coolUntil = Date.now() / 1000 + 600;
        if (typeof engine.saveProMeta === "function") engine.saveProMeta();
        const retries = Number(task._enhTokenRetries || 0);
        const nextAcc = retries < 3 ? pickIdleAccount("rh_enhanced", { dryRun: true }) : null;
        if (nextAcc && nextAcc !== acc) {
          task._enhTokenRetries = retries + 1;
          task.status = "排队中";
          task.stageLabel = `当前席位上传凭证鉴权失效，自动切换下一健康席位重试 (${task._enhTokenRetries}/3)...`;
          task.error = "";
          notifyChange(true);
          return;
        }
        task.status = "失败";
        task.error = errMsg.replace(/^RH_TOKEN_EXPIRED:/i, "");
        task.stageLabel = task.error;
        task.progressNum = 0;
        task.finishedAt = Date.now();
        notifyChange(true);
        return;
      }
      const isEnhQuotaErr = /RH_ENHANCED_NO_QUOTA:/i.test(errMsg);
      if (isEnhQuotaErr && task.engine === "rh_enhanced") {
        acc.freeVideoRemaining = 0;
        acc.freeVideoDate = getTodayDateStr();
        acc.coolUntil = Math.floor(Date.now() / 1000) + 180;
        if (typeof engine.saveProMeta === "function") engine.saveProMeta();
        const retries = Number(task._enhRetries || 0);
        const nextAcc = retries < 5 ? pickIdleAccount("rh_enhanced", { dryRun: true }) : null;
        if (nextAcc && nextAcc !== acc) {
          task._enhRetries = retries + 1;
          task.status = "排队中";
          task.stageLabel = `当前席位今日免费额度已用完，自动切换下一席位重试 (${task._enhRetries}/5)...`;
          task.error = "";
          notifyChange(true);
          return;
        }
        task.status = "失败";
        task.error = "所有已连接席位今日 RH-Enhanced 免费额度均已用完且余额不足";
        task.stageLabel = task.error;
        task.progressNum = 0;
        task.finishedAt = Date.now();
        notifyChange(true);
        return;
      }
      const isInvalidApiKeyErr =
        task.engine === "rh_api" &&
        /TOKEN_INVALID|APIKEY_INVALID|API_KEY_INVALID|INVALID_API_KEY|INVALID_APIKEY|API\s*KEY.*INVALID|INVALID.*API\s*KEY|UNAUTHORIZED|无效.*KEY|KEY.*无效|密钥无效|未授权|鉴权失败|code[=:]\s*(401|403|412|4001|4002)\b/i.test(errMsg);
      if (isInvalidApiKeyErr) {
        acc.invalidKey = true;
        acc.ok = false;
        acc.coolUntil = Date.now() / 1000 + 3600;
        acc.msg = "API Key 无效（已自动跳过）";
        const retries = Number(task._invalidKeyRetries || 0);
        const nextAcc = retries < 3 ? pickIdleAccount(task.engine, { dryRun: true }) : null;
        if (nextAcc && nextAcc !== acc) {
          task._invalidKeyRetries = retries + 1;
          task.status = "排队中";
          task.stageLabel = `检测到无效 API Key，自动切换下一健康账号重试 (${task._invalidKeyRetries}/3)...`;
          task.error = "";
          notifyChange(true);
          return;
        }
        task.status = "失败";
        task.error = "当前 RH API Key 无效且池中已无其他可用 Key，请前往「账号算力池」移除无效 Key 并添加有效 Key";
        task.stageLabel = task.error;
        task.progressNum = 0;
        task.finishedAt = Date.now();
        notifyChange(true);
        return;
      }
      const isBalanceErr = rhWorkflowDriver.isRhBalanceError(errMsg);
      if (isBalanceErr && (task.engine === "rh_web" || task.engine === "rh_api")) {
        acc.noBalance = true;
        if (typeof engine.saveProMeta === "function") engine.saveProMeta();
        const retries = Number(task._balanceRetries || 0);
        const nextAcc = retries < 3 ? pickIdleAccount(task.engine, { dryRun: true }) : null;
        if (nextAcc && nextAcc !== acc) {
          task._balanceRetries = retries + 1;
          task.status = "排队中";
          task.stageLabel = `当前账号余额不足，自动切换下一有余额账号重试 (${task._balanceRetries}/3)...`;
          task.error = "";
          notifyChange(true);
          return;
        }
        task.status = "失败";
        task.error = "所有可用 RH 账号当前均余额不足或为负分，请前往「账号算力池」领福利/充值或更换账号";
        task.stageLabel = task.error;
        task.progressNum = 0;
        task.finishedAt = Date.now();
        notifyChange(true);
        return;
      }
      if (ctrl.aborted || errMsg === "USER_STOPPED") {
        task.status = "已取消";
        task.stageLabel = /云端可能已经收到/.test(errMsg)
          ? errMsg
          : cloudCancelled
          ? "已手动停止，已请求云端取消"
          : task.engine === "rh_enhanced"
          ? "已手动停止，还没提交到云端，没有扣费"
          : "已手动停止";
      } else {
        task.status = "失败";
        task.error = errMsg.replace(/^RH_NO_BALANCE:/, "");
        task.stageLabel = task.error;
      }
      task.progressNum = 0;
      task.finishedAt = Date.now();
      notifyChange(true);
    } finally {
      acc.running = Math.max(0, (acc.running || 1) - 1);
      activeRunners.delete(task.id);
      if (task.status !== "生成中") removeRunnerFile(task);
      if (task.status === "失败" || task.status === "已取消") {
        stopWaitingChain(task);
        notifyChange(true);
      }
      setTimeout(() => pumpQueue(), 200);
    }
  }

  function pumpQueue() {
    resumeRemoteTasks();
    // 即梦插件会把正在跑的任务显示成「排队中」，已经有执行器的不能再派一次，否则重复扣费
    const queued = tasks.filter((t) => t.status === "排队中" && !activeRunners.has(t.id));
    if (queued.length === 0) return;
    // 按提交顺序尝试为各引擎派发空闲账号（不同引擎互不阻塞）
    for (let i = queued.length - 1; i >= 0; i--) {
      const t = queued[i];
      const acc = pickIdleAccount(t.engine, { mode: t.mode });
      if (acc) {
        acc.running = (acc.running || 0) + 1;
        executeTask(t, acc);
      }
    }
  }

  function submitTask(payload = {}) {
    const engineKey = ENGINE_FOLDERS[payload.engine] ? payload.engine : "flow";
    const mode = payload.mode === "image" ? "image" : "video";
    const prompt = String(payload.prompt || "").trim();
    const images = Array.isArray(payload.images) ? payload.images.filter((p) => typeof p === "string" && p.trim()) : [];
    const audioPath = typeof payload.audioPath === "string" && payload.audioPath.trim() ? payload.audioPath.trim() : "";

    if (!prompt && images.length === 0) {
      return { ok: false, error: "请输入提示词或拖入至少一张参考图" };
    }
    const missing = findMissingAsset({ images, audioPath: engineKey === "flow" ? "" : audioPath });
    if (missing) return { ok: false, error: `${missing}。没有提交，没有扣费` };

    const params = { ...(payload.params || {}) };
    params.duration = clampEngineDuration(engineKey, params.model, params.duration);

    const task = {
      id: `m_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      createdAt: Date.now(),
      engine: engineKey,
      mode,
      prompt,
      images,
      audioPath: engineKey === "flow" ? "" : audioPath,
      params,
      status: "排队中",
      progressNum: 0,
      stageLabel: `等待 ${ENGINE_LABELS[engineKey]} 空闲账号...`,
      accountLabel: "",
      outputPath: "",
      error: "",
    };

    tasks.unshift(task);
    if (tasks.length > 120) tasks = tasks.slice(0, 120);
    notifyChange(true);
    pumpQueue();
    return { ok: true, task, state: getPublicState() };
  }

  // 取消没有执行器在跑的任务（排队、等前一张图、重启后还没接上的云端任务）
  function cancelIdleTask(task, label) {
    if (!["排队中", "等待前置图", "生成中"].includes(task.status)) return false;
    if (task.status === "生成中" && task.remote) {
      cancelDetachedRemote(task).catch((err) => {
        if (typeof engine.log === "function") engine.log(`手动任务云端取消失败（编号 ${task.remote.taskId}）：${(err && err.message) || err}`);
      });
    }
    if (task.status === "生成中") label = task.engine === "rh_enhanced" && task.remote ? describeUnstoppable(task) : "已手动停止";
    task.status = "已取消";
    task.stageLabel = label;
    stopWaitingChain(task);
    return true;
  }

  function cancelTask(taskId) {
    const task = tasks.find((t) => t.id === taskId);
    if (!task) return { ok: false, error: "任务不存在" };
    const ctrl = activeRunners.get(taskId);
    if (ctrl) {
      ctrl.aborted = true;
      task.stageLabel = "正在停止...";
      try {
        ctrl.abort();
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.cjs:cancelTask", _swallowErr); }
    } else if (cancelIdleTask(task, "已取消排队")) {
      notifyChange(true);
    }
    return { ok: true, state: getPublicState() };
  }

  function cancelAllTasks() {
    let cancelled = 0;
    for (const t of tasks) {
      const ctrl = activeRunners.get(t.id);
      if (ctrl) {
        ctrl.aborted = true;
        try {
          ctrl.abort();
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.cjs:cancelAllTasks", _swallowErr); }
        cancelled++;
      } else if (cancelIdleTask(t, "已批量取消")) {
        cancelled++;
      }
    }
    if (cancelled > 0) notifyChange(true);
    return { ok: true, cancelled, state: getPublicState() };
  }

  function deleteTask(taskId) {
    cancelTask(taskId);
    tasks = tasks.filter((t) => t.id !== taskId);
    notifyChange(true);
    return { ok: true, state: getPublicState() };
  }

  async function openDir(targetPath = "") {
    ensureOutputRoot();
    const todayDir = path.join(outputRoot, getTodayDateStr());
    const dirToOpen = targetPath && fs.existsSync(targetPath) ? targetPath : fs.existsSync(todayDir) ? todayDir : outputRoot;
    const stat = fs.statSync(dirToOpen);
    if (stat.isFile()) {
      shell.showItemInFolder(dirToOpen);
    } else {
      await shell.openPath(dirToOpen);
    }
    return { ok: true, path: dirToOpen };
  }

  async function browseFiles() {
    if (!dialog || !mainWindow) return { ok: false, files: [] };
    const res = await dialog.showOpenDialog(mainWindow, {
      title: "选择参考图片或音频文件",
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "图片与音频", extensions: ["png", "jpg", "jpeg", "webp", "mp3", "wav", "m4a", "aac", "ogg", "flac"] },
        { name: "图片文件", extensions: ["png", "jpg", "jpeg", "webp"] },
        { name: "音频文件", extensions: ["mp3", "wav", "m4a", "aac", "ogg", "flac"] },
      ],
    });
    if (res.canceled) return { ok: false, files: [] };
    return { ok: true, files: res.filePaths || [] };
  }

  async function browsePromptFile() {
    if (!dialog || !mainWindow) return { ok: false, filePath: "" };
    const projectsDir = path.join(workflowRootDir, "短剧项目");
    const defaultPath = fs.existsSync(projectsDir) ? projectsDir : workflowRootDir;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: "选择图片提示词文件 (*_图片提示词.md)",
      defaultPath,
      properties: ["openFile"],
      filters: [{ name: "Markdown 图片提示词", extensions: ["md", "txt"] }],
    });
    if (res.canceled || !res.filePaths || !res.filePaths.length) {
      return { ok: false, filePath: "" };
    }
    return { ok: true, filePath: res.filePaths[0] };
  }

  function parsePromptFile(filePath) {
    const parser = require("./core/image_prompt_parser.cjs");
    return parser.parseImagePromptFile(filePath);
  }

  function submitPromptFileBatch(payload = {}) {
    const filePath = String(payload.filePath || "").trim();
    const parsed = parsePromptFile(filePath);
    if (!parsed || !parsed.ok) {
      return { ok: false, error: (parsed && parsed.error) || "解析图片提示词文件失败" };
    }
    const engineKey = payload.engine === "grok" || payload.engine === "flow" || payload.engine === "dreamina" ? payload.engine : "gpt";
    const chainRef = payload.chainRef !== false;
    const outputDir = String(payload.outputDir || parsed.suggestedOutputDir || "").trim();
    const selectedSet = Array.isArray(payload.selectedIndices) && payload.selectedIndices.length > 0
      ? new Set(payload.selectedIndices.map((n) => Number(n)))
      : null;

    const targetItems = (parsed.items || []).filter((it) => !selectedSet || selectedSet.has(Number(it.index)));
    if (targetItems.length === 0) {
      return { ok: false, error: "该提示词文件中未识别到可生成的图片条目" };
    }

    const createdTasks = [];
    for (let i = 0; i < targetItems.length; i++) {
      const it = targetItems[i];
      const saveToPath = outputDir && it.suggestedFilename ? path.join(outputDir, it.suggestedFilename) : "";
      const waitPrev = chainRef && it.isGrid && i > 0 && targetItems[i - 1].isGrid;
      const task = {
        id: `m_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: Date.now() + i,
        engine: engineKey,
        mode: "image",
        prompt: it.prompt,
        images: [],
        audioPath: "",
        params: {
          aspect: it.aspect || "9:16",
          quality: "quality",
          saveToPath,
          batchTitle: it.title || it.code,
          sourcePromptFile: filePath,
        },
        status: waitPrev ? "等待前置图" : "排队中",
        progressNum: 0,
        stageLabel: waitPrev
          ? `等待前一张九宫格出图以自动锁脸 (${it.code})...`
          : `[${it.code}] 等待 ${ENGINE_LABELS[engineKey]} 空闲沙盒...`,
        accountLabel: "",
        outputPath: "",
        error: "",
      };
      createdTasks.push(task);
    }

    // 链式关联：上一张九宫格完成后自动将成品挂给下一张作为参考图并唤醒
    for (let i = 0; i < createdTasks.length - 1; i++) {
      if (createdTasks[i + 1].status === "等待前置图") {
        createdTasks[i].params.chainNextTaskId = createdTasks[i + 1].id;
      }
    }

    // 按逆序 unshift 进 tasks（pumpQueue 从后往前取，保证第 1 张最先执行）
    for (let i = createdTasks.length - 1; i >= 0; i--) {
      tasks.unshift(createdTasks[i]);
    }
    if (tasks.length > 160) tasks = tasks.slice(0, 160);
    notifyChange(true);
    pumpQueue();
    return {
      ok: true,
      count: createdTasks.length,
      outputDir,
      tasks: createdTasks,
      state: getPublicState(),
    };
  }

  loadHistory();
  pumpTimer = setInterval(() => {
    try {
      pumpQueue();
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.cjs:createManualStudioController", _swallowErr); }
  }, 2500);

  return {
    getPublicState,
    getHistoryByDate,
    submitTask,
    cancelTask,
    cancelAllTasks,
    deleteTask,
    openDir,
    browseFiles,
    browsePromptFile,
    parsePromptFile,
    submitPromptFileBatch,
    dispose: () => {
      if (pumpTimer) clearInterval(pumpTimer);
    },
  };
}

module.exports = { createManualStudioController };
