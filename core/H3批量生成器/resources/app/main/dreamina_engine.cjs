"use strict";
const { swallow: __swallow } = require("./core/swallow.cjs");

const path = require("path");

const DREAMINA_HOME_URL = "https://dreamina.capcut.com/ai-tool/generate?type=video";

const DEFAULT_FREE_IMAGE_EXPIRE_DATE = "2026-12-11"; // 2026-11-28 起 13 天免费，12-11 00:00 自动硬熔断

const DEFAULT_DREAMINA_SETTINGS = Object.freeze({
  model: "Dreamina Seedance 2.5",
  aspectRatio: "9:16",
  durationSec: 15,
  resolution: "480p",
  refMode: "omni_ref", // auto | text2video | first_frame | first_last_frame | omni_ref
  unlimitedMode: false,
  generateAudio: true,
  imageModel: "Seedream 5.5",
  imageAspectRatio: "9:16",
  imageResolution: "2K",
  imageCount: 1,
  imageOpaque: true,
  freeImageExpireDate: DEFAULT_FREE_IMAGE_EXPIRE_DATE,
  imageRequireZeroCost: false,
});

function isDreaminaFreeImageActive(expireDateStr = DEFAULT_FREE_IMAGE_EXPIRE_DATE, nowDate = new Date()) {
  const raw = String(expireDateStr || DEFAULT_FREE_IMAGE_EXPIRE_DATE).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return { active: false, daysLeft: 0, expireDate: raw };
  const expMs = new Date(`${raw}T00:00:00`).getTime();
  const todayStr = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, "0")}-${String(nowDate.getDate()).padStart(2, "0")}`;
  const curMs = new Date(`${todayStr}T00:00:00`).getTime();
  const daysLeft = Math.floor((expMs - curMs) / 86400000);
  return { active: daysLeft > 0, daysLeft: Math.max(0, daysLeft), expireDate: raw };
}

function normalizeDreaminaSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const validModes = ["auto", "text2video", "first_frame", "first_last_frame", "omni_ref"];
  const rawMode = String(src.refMode || DEFAULT_DREAMINA_SETTINGS.refMode).trim().toLowerCase();
  const durNum = Number(src.durationSec);
  // [26.12.12.14] HappyWan 模型单段最长 45 秒，Seedance 仍是 30 秒
  const maxDur = /happy\s*wan|万相/i.test(String(src.model || "")) ? 45 : 30;
  const durationSec = Number.isFinite(durNum) ? Math.max(4, Math.min(maxDur, Math.round(durNum))) : DEFAULT_DREAMINA_SETTINGS.durationSec;
  const imgCnt = Number(src.imageCount);
  return {
    model: String(src.model || DEFAULT_DREAMINA_SETTINGS.model).trim() || DEFAULT_DREAMINA_SETTINGS.model,
    aspectRatio: String(src.aspectRatio || DEFAULT_DREAMINA_SETTINGS.aspectRatio).trim() || "9:16",
    durationSec,
    resolution: String(src.resolution || DEFAULT_DREAMINA_SETTINGS.resolution).trim() || DEFAULT_DREAMINA_SETTINGS.resolution,
    refMode: validModes.includes(rawMode) ? rawMode : "auto",
    unlimitedMode: src.unlimitedMode === true,
    generateAudio: src.generateAudio !== false,
    imageModel: String(src.imageModel || DEFAULT_DREAMINA_SETTINGS.imageModel).trim() || "Seedream 5.5",
    imageAspectRatio: String(src.imageAspectRatio || DEFAULT_DREAMINA_SETTINGS.imageAspectRatio).trim() || "9:16",
    imageResolution: String(src.imageResolution || DEFAULT_DREAMINA_SETTINGS.imageResolution).trim() || "2K",
    imageCount: Number.isFinite(imgCnt) ? Math.max(1, Math.min(4, Math.round(imgCnt))) : 1,
    imageOpaque: src.imageOpaque !== false,
    freeImageExpireDate: String(src.freeImageExpireDate || DEFAULT_FREE_IMAGE_EXPIRE_DATE).trim() || DEFAULT_FREE_IMAGE_EXPIRE_DATE,
    imageRequireZeroCost: src.imageRequireZeroCost === true,
  };
}

function normalizeDreaminaAccount(raw, idx = 0) {
  const src = raw && typeof raw === "object" ? raw : {};
  const profileDir = String(src.profileDir || "Default").trim() || "Default";
  const browserType = String(src.browserType || "chrome").trim().toLowerCase() || "chrome";
  const id =
    String(src.id || "").trim() ||
    `drm_${browserType}_${profileDir.replace(/[^a-zA-Z0-9_-]+/g, "_")}_${idx + 1}`;
  const creditsNum =
    src.credits !== null && src.credits !== undefined && src.credits !== "" && Number.isFinite(Number(src.credits))
      ? Number(src.credits)
      : null;
  return {
    id,
    label: String(src.label || src.note || `${browserType.toUpperCase()} · ${profileDir}`).trim(),
    note: String(src.note || src.label || "").trim(),
    browserType,
    browserExe: String(src.browserExe || "").trim(),
    userDataDir: String(src.userDataDir || "").trim(),
    profileDir,
    email: String(src.email || "").trim(),
    credits: creditsNum,
    creditsDetected: Boolean(src.creditsDetected || creditsNum !== null),
    planTier: String(src.planTier || "unknown").trim(),
    unlimitedAvailable: Boolean(src.unlimitedAvailable),
    connStatus: String(src.connStatus || "unknown").trim(), // unknown | connected | need_login | captcha | error
    disabled: Boolean(src.disabled),
    running: Math.max(0, Number(src.running || 0) || 0),
    coolUntil: Number(src.coolUntil || 0) || 0,
    lastUsedMs: Number(src.lastUsedMs || 0) || 0,
    lastError: String(src.lastError || "").trim(),
    lastCheckedAt: Number(src.lastCheckedAt || 0) || 0,
  };
}

function resolveDreaminaMode({ refMode = "auto", images = [], segRefMode = "" } = {}) {
  const imgs = Array.isArray(images) ? images.filter((x) => Boolean(String(x || "").trim())) : [];
  const effective = String(segRefMode || refMode || "auto").trim().toLowerCase();

  if (effective === "text2video" || effective === "t2v") return "text2video";
  if (effective === "omni_ref" || effective === "omni") return imgs.length > 0 ? "omni_ref" : "text2video";
  if (effective === "first_last_frame" || effective === "first_last") {
    if (imgs.length >= 2) return "first_last_frame";
    if (imgs.length === 1) return "first_frame";
    return "text2video";
  }
  if (effective === "first_frame" || effective === "i2v") {
    return imgs.length > 0 ? "first_frame" : "text2video";
  }

  // auto 自动路由
  if (imgs.length === 0) return "text2video";
  if (imgs.length === 1) return "first_frame";
  return "omni_ref";
}

function pickAvailableDreaminaAccount(accounts, nowSec = Math.floor(Date.now() / 1000), opts = {}) {
  const pool = Array.isArray(accounts) ? accounts : [];
  const unlimitedMode = opts && opts.unlimitedMode !== undefined ? Boolean(opts.unlimitedMode) : false;
  const valid = pool.filter((a) => {
    if (!a || a.disabled) return false;
    if ((a.coolUntil || 0) > nowSec) return false;
    if ((a.running || 0) >= 1) return false;
    if (a.connStatus === "need_login" || a.connStatus === "captcha") return false;
    const canUnlimitedZero = unlimitedMode && Boolean(a.unlimitedAvailable);
    if (!canUnlimitedZero && a.creditsDetected && a.credits !== null && a.credits !== undefined && Number(a.credits) <= 0) return false;
    return true;
  });
  if (valid.length === 0) return null;
  valid.sort((a, b) => (a.lastUsedMs || 0) - (b.lastUsedMs || 0));
  const picked = valid[0];
  picked.isDreaminaSeat = true;
  picked.lastUsedMs = Date.now();
  return picked;
}

function applyDreaminaFailureState(acc, errorCode, nowSec = Math.floor(Date.now() / 1000), errorMsg = "") {
  const code = String(errorCode || "").trim().toUpperCase();
  if (!acc || typeof acc !== "object") {
    return { shouldRequeue: false, coolSeconds: 0, message: errorMsg || code };
  }
  acc.lastError = String(errorMsg || code);
  if (code === "INSUFFICIENT_CREDITS") {
    acc.credits = 0;
    acc.creditsDetected = true;
    acc.coolUntil = nowSec + 1800;
    return { shouldRequeue: true, coolSeconds: 1800, message: "Dreamina 积分不足，已切换下一分身" };
  }
  if (code === "AUTH_REQUIRED") {
    acc.connStatus = "need_login";
    acc.coolUntil = nowSec + 300;
    return { shouldRequeue: true, coolSeconds: 300, message: "Dreamina 登录态已失效，请在账号池点击「去登录」" };
  }
  if (code === "CAPTCHA_REQUIRED") {
    acc.connStatus = "captcha";
    acc.coolUntil = nowSec + 600;
    return { shouldRequeue: true, coolSeconds: 600, message: "Dreamina 触发人机验证，已暂停当前分身等待人工处理" };
  }
  if (code === "RATE_LIMITED") {
    acc.coolUntil = nowSec + 120;
    return { shouldRequeue: true, coolSeconds: 120, message: "Dreamina 触发频率限制，冷却 120 秒并重试" };
  }
  acc.coolUntil = nowSec + 30;
  return { shouldRequeue: false, coolSeconds: 30, message: errorMsg || code || "Dreamina 生成失败" };
}

function buildDreaminaRunnerArgs({
  runnerScript,
  action = "run",
  prompt = "",
  outputPath = "",
  images = [],
  settings = {},
  account = {},
  segRefMode = "",
  timeoutSec = 1200,
  statusFile = "",
} = {}) {
  const cfg = normalizeDreaminaSettings(settings);
  const mode = resolveDreaminaMode({ refMode: cfg.refMode, images, segRefMode });
  const pyArgs = [
    String(runnerScript || path.join("core", "dreamina_runner.py")),
    "--action",
    String(action || "run"),
    "--mode",
    mode,
    "--model",
    cfg.model,
    "--aspect",
    cfg.aspectRatio,
    "--duration",
    String(cfg.durationSec),
    "--resolution",
    cfg.resolution,
    cfg.unlimitedMode ? "--unlimited" : "--no-unlimited",
    "--timeout",
    String(Math.max(60, Number(timeoutSec || 1200))),
  ];
  if (action === "run" || action === "generate-image") {
    pyArgs.push("--prompt", String(prompt || ""));
    if (outputPath) pyArgs.push("--output", String(outputPath));
    const validImgs = (Array.isArray(images) ? images : []).filter((x) => Boolean(String(x || "").trim()));
    if (validImgs.length > 0 && (action === "generate-image" || mode !== "text2video")) {
      pyArgs.push("--images", ...validImgs);
    }
  }
  if (action === "generate-image") {
    pyArgs.push("--image-count", String(cfg.imageCount || 1));
    pyArgs.push("--free-expire-date", String(cfg.freeImageExpireDate || DEFAULT_FREE_IMAGE_EXPIRE_DATE));
    pyArgs.push(cfg.imageRequireZeroCost === true ? "--require-zero-cost" : "--no-require-zero-cost");
  }
  const bt = String(account.browserType || "chrome").toLowerCase();
  pyArgs.push("--browser", bt);
  if (account.browserExe) pyArgs.push("--browser-exe", String(account.browserExe));
  if (account.userDataDir) pyArgs.push("--user-data-dir", String(account.userDataDir));
  pyArgs.push("--profile-dir", String(account.profileDir || "Default"));
  if (statusFile) pyArgs.push("--status-file", String(statusFile));
  return pyArgs;
}

function parseDreaminaRunnerOutput(stdoutStr = "", stderrStr = "") {
  const raw = String(stdoutStr || "");
  const matches = [...raw.matchAll(/DREAMINA_RESULT_JSON:(\{[^\r\n]*\})/g)];
  if (matches.length > 0) {
    const lastJson = matches[matches.length - 1][1];
    try {
      return JSON.parse(lastJson);
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("dreamina_engine.cjs:parseDreaminaRunnerOutput", _swallowErr); }
  }
  return {
    ok: false,
    error_code: "RUNTIME_ERROR",
    error: String(stderrStr || raw || "Dreamina 执行器未返回有效结果").trim().slice(-400),
  };
}

function mergeScannedProfilesToDreaminaAccounts(existingList = [], selectedProfiles = []) {
  const base = Array.isArray(existingList) ? existingList.map((a, i) => normalizeDreaminaAccount(a, i)) : [];
  const keyOf = (a) => `${String(a.browserType || "chrome").toLowerCase()}::${String(a.profileDir || "Default")}`;
  const byKey = new Map(base.map((a) => [keyOf(a), a]));

  for (let i = 0; i < (selectedProfiles || []).length; i++) {
    const p = selectedProfiles[i];
    if (!p || !p.profileDir) continue;
    const bt = String(p.browserType || "chrome").toLowerCase();
    const k = `${bt}::${p.profileDir}`;
    if (byKey.has(k)) {
      const old = byKey.get(k);
      if (p.userDataDir) old.userDataDir = p.userDataDir;
      if (p.browserExe) old.browserExe = p.browserExe;
      if (p.label && !old.note) old.label = p.label;
      continue;
    }
    const created = normalizeDreaminaAccount(
      {
        label: p.label || p.name || `${bt.toUpperCase()} · ${p.profileDir}`,
        note: p.label || p.name || "",
        browserType: bt,
        browserExe: p.browserExe || "",
        userDataDir: p.userDataDir || "",
        profileDir: p.profileDir,
        connStatus: "unknown",
      },
      base.length + i
    );
    base.push(created);
    byKey.set(k, created);
  }
  return base;
}

module.exports = {
  DREAMINA_HOME_URL,
  DEFAULT_FREE_IMAGE_EXPIRE_DATE,
  DEFAULT_DREAMINA_SETTINGS,
  isDreaminaFreeImageActive,
  normalizeDreaminaSettings,
  normalizeDreaminaAccount,
  resolveDreaminaMode,
  pickAvailableDreaminaAccount,
  applyDreaminaFailureState,
  buildDreaminaRunnerArgs,
  parseDreaminaRunnerOutput,
  mergeScannedProfilesToDreaminaAccounts,
};
