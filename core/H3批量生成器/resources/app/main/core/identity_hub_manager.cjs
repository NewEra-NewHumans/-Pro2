"use strict";

/**
 * 统一身份账号池与沙盒管家（IdentityHubManager · 沙盒独立实验版）
 *
 * 设计铁律：
 * 1. 四层物理隔离：元数据存独立 JSON，浏览器 Profile 存 .sandbox_runtime/accounts/，
 *    CDP 端口使用 26000–26999 沙盒专属频段，绝不写入正式版 pro_accounts_meta.json。
 * 2. 身份合一 × 能力分立：1 个账号 = 1 个 Chrome 沙盒 + 1 个固定端口，支持 google_hub（全能号）
 *    与 single_platform（单平台独立小号）双轨并存。
 * 3. 同号多 Tab 并行 + 按需冷启 + 空闲自动休眠 + 平台级独立熔断（Flow 冷却不影响同号 GPT/RH）。
 * 4. 所有 JSON 持久化采用 .tmp + rename 原子写入（防断电/并发损坏，遵循错题 C-02）。
 */

const fs = require("node:fs");
const { isAllowedBrowserExe } = require("./browser_exe_guard.cjs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const crypto = require("node:crypto");
const { spawn, execFile } = require("node:child_process");
const { generateTotp, extractSecretFromInput } = require("./totp_engine.cjs");
const { swallow: __swallow } = require("./swallow.cjs");

let DatabaseSync = null;
try {
  ({ DatabaseSync } = require("node:sqlite"));
} catch {}

const SANDBOX_PORT_START = 26000;
const SANDBOX_PORT_END = 26999;
const COOKIE_PROBE_TTL_MS = 30000;
const DEFAULT_IDLE_TIMEOUT_MS = 5 * 60 * 1000;

const SUPPORTED_PLATFORMS = Object.freeze({
  flow: {
    id: "flow",
    name: "Google Flow",
    shortName: "Flow",
    url: "https://flow.google.com/?pli=1",
    color: "#38bdf8",
    needsBrowserTab: true,
    quotaUnit: "点",
  },
  gpt: {
    id: "gpt",
    name: "ChatGPT",
    shortName: "GPT",
    url: "https://chatgpt.com/",
    color: "#10b981",
    needsBrowserTab: true,
    quotaUnit: "次",
  },
  rh: {
    id: "rh",
    name: "RunningHub",
    shortName: "RH",
    url: "https://www.runninghub.ai/",
    color: "#a855f7",
    needsBrowserTab: false, // 抓一次 Token 后优先走纯 HTTP 接口，无需常占浏览器
    quotaUnit: "币",
  },
  vids: {
    id: "vids",
    name: "Google Vids",
    shortName: "Vids",
    url: "https://docs.google.com/videos/",
    color: "#f472b6",
    needsBrowserTab: true,
    quotaUnit: "条",
  },
  grok: {
    id: "grok",
    name: "Grok",
    shortName: "Grok",
    url: "https://grok.com/",
    color: "#f59e0b",
    needsBrowserTab: true,
    quotaUnit: "次",
  },
});

const PLATFORM_KEYS = Object.keys(SUPPORTED_PLATFORMS);

// ---- Google Vids 月度额度账本（口径同火狐多账户管理：促销期 25 条/月至 2027-01-31，之后 60 秒/月；AI Pro 500 秒/月靠手动改上限）----
const VIDS_PROMO_END_MS = Date.UTC(2027, 1, 1);
function vidsMonthKey(nowMs = Date.now()) {
  const d = new Date(nowMs);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
function defaultVidsLimit(nowMs = Date.now()) {
  return nowMs < VIDS_PROMO_END_MS
    ? { limitMode: "clips", limitClips: 25, limitSeconds: 0 }
    : { limitMode: "seconds", limitClips: 0, limitSeconds: 60 };
}
function ensureVidsLedger(p, nowMs = Date.now()) {
  if (!p || typeof p !== "object") return p;
  const mk = vidsMonthKey(nowMs);
  if (p.monthKey !== mk) {
    p.monthKey = mk;
    p.usedClips = 0;
    p.usedSeconds = 0;
    if (!p.limitCustom) Object.assign(p, defaultVidsLimit(nowMs));
    if (p.status === "quota") p.status = p.bound ? "ready" : "needs_login";
  }
  if (!p.limitMode) Object.assign(p, defaultVidsLimit(nowMs));
  p.usedClips = Math.max(0, Number(p.usedClips) || 0);
  p.usedSeconds = Math.max(0, Number(p.usedSeconds) || 0);
  return p;
}
function vidsQuotaState(p, nowMs = Date.now()) {
  ensureVidsLedger(p, nowMs);
  const mode = p.limitMode === "seconds" ? "seconds" : "clips";
  const limit = mode === "seconds" ? Math.max(0, Number(p.limitSeconds) || 0) : Math.max(0, Number(p.limitClips) || 0);
  const used = mode === "seconds" ? p.usedSeconds : p.usedClips;
  const remaining = Math.max(0, limit - used);
  return {
    limitMode: mode,
    limit,
    used,
    remaining,
    usedClips: p.usedClips,
    usedSeconds: p.usedSeconds,
    limitClips: Math.max(0, Number(p.limitClips) || 0),
    limitSeconds: Math.max(0, Number(p.limitSeconds) || 0),
    limitCustom: Boolean(p.limitCustom),
    monthKey: p.monthKey,
    remainingText: mode === "seconds" ? `剩${remaining}秒` : `剩${remaining}条`,
  };
}
function vidsCanAfford(p, durationSec = 8, nowMs = Date.now()) {
  const q = vidsQuotaState(p, nowMs);
  return q.limitMode === "seconds" ? q.remaining >= Math.max(1, Number(durationSec) || 8) : q.remaining >= 1;
}

function stableHash31(str) {
  let h = 0;
  const s = String(str || "");
  for (let i = 0; i < s.length; i++) {
    h = (Math.imul(h, 31) + s.charCodeAt(i)) & 0x7fffffff;
  }
  return h;
}

function sanitizeSlug(raw, fallback = "acc") {
  const cleaned = String(raw || "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || fallback;
}

function parseOptionalNumber(val) {
  if (val === null || val === undefined) return null;
  if (typeof val === "string" && val.trim() === "") return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function atomicWriteJson(filePath, dataObj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const rand = crypto.randomBytes(4).toString("hex");
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${rand}.tmp`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(dataObj, null, 2), "utf8");
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (_cleanErr) {
      // ignore cleanup error
    }
    throw err;
  }
}

function createEmptyPlatformState(platformKey, { active = false } = {}) {
  const base = {
    bound: false,
    enabled: Boolean(active),
    status: active ? "needs_login" : "unbound", // unbound | needs_login | ready | cooldown
    tier: "",
    quota: null,
    dailyGiftClaimed: false,
    cooldownUntil: 0,
    cooldownReason: "",
    lastCheckedAt: 0,
  };
  if (platformKey === "vids") {
    Object.assign(base, { usedClips: 0, usedSeconds: 0, limitCustom: false, monthKey: "" }, defaultVidsLimit());
    ensureVidsLedger(base);
  }
  return base;
}
function ensureAccountPlatforms(acc) {
  if (!acc.platforms || typeof acc.platforms !== "object") {
    acc.platforms = buildDefaultPlatforms(acc.type, acc.singlePlatform);
    return acc.platforms;
  }
  for (const key of PLATFORM_KEYS) {
    if (!acc.platforms[key]) {
      const active = acc.type === "single_platform" ? key === acc.singlePlatform : key !== "grok";
      acc.platforms[key] = createEmptyPlatformState(key, { active });
      // 老账号升级：Google 已登录（Flow 已打通）则 Vids 直接可用，不用重新登录
      if (key === "vids" && acc.platforms.flow && acc.platforms.flow.bound) {
        acc.platforms[key].bound = true;
        acc.platforms[key].status = "ready";
      }
    }
  }
  if (acc.platforms.vids) ensureVidsLedger(acc.platforms.vids);
  return acc.platforms;
}

function buildDefaultPlatforms(type, singlePlatform = "rh") {
  const platforms = {};
  for (const key of PLATFORM_KEYS) {
    if (type === "single_platform") {
      platforms[key] = createEmptyPlatformState(key, { active: key === singlePlatform });
    } else {
      // Google 全能号默认开启 Flow / GPT / RH 三个高频通道，Grok 按需点开
      platforms[key] = createEmptyPlatformState(key, { active: key !== "grok" });
    }
  }
  return platforms;
}

function generateOnboardingHtml(account) {
  const safeLabel = String(account.label || account.id)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const safeEmail = String(account.googleEmail || "尚未填写邮箱")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  const isHub = account.type === "google_hub";

  const cards = PLATFORM_KEYS.map((key) => {
    const meta = SUPPORTED_PLATFORMS[key];
    const pState = (account.platforms && account.platforms[key]) || {};
    const statusText = pState.bound ? "已打通" : "点击授权";
    const statusCls = pState.bound ? "badge-ok" : "badge-todo";
    return `
      <a class="card" href="${meta.url}" target="_blank" rel="noopener">
        <div class="card-top">
          <span class="dot" style="background:${meta.color}"></span>
          <span class="name">${meta.name}</span>
          <span class="badge ${statusCls}">${statusText}</span>
        </div>
        <div class="card-sub">点击后直接选 <strong>Continue with Google</strong> 即可完成注册或登录</div>
      </a>`;
  }).join("\n");

  const googleAlreadyLoggedIn = Boolean(
    account.importedFromLegacy ||
      (account.platforms && account.platforms.flow && account.platforms.flow.bound) ||
      (account.platforms && account.platforms.gpt && account.platforms.gpt.bound)
  );

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<title>工作台沙盒 · 一键打通导航 · ${safeLabel}</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; font-family: -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
    background: radial-gradient(circle at 20% 0%, #162238 0%, #0b0f17 55%, #070a10 100%);
    color: #e6edf7; display: flex; align-items: center; justify-content: center; padding: 32px;
  }
  .shell {
    width: 100%; max-width: 780px; background: rgba(18, 24, 36, 0.88);
    border: 1px solid rgba(255,255,255,0.09); border-radius: 20px; padding: 32px;
    box-shadow: 0 24px 64px rgba(0,0,0,0.55), inset 0 1px 0 rgba(255,255,255,0.08);
  }
  .pill {
    display: inline-flex; align-items: center; gap: 8px; padding: 5px 12px; border-radius: 999px;
    background: rgba(56,189,248,0.14); color: #7dd3fc; font-size: 12px; font-weight: 600;
  }
  h1 { margin: 14px 0 6px; font-size: 24px; font-weight: 700; }
  .meta { color: #94a3b8; font-size: 13px; margin-bottom: 24px; }
  .step {
    background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.07);
    border-radius: 14px; padding: 18px; margin-bottom: 18px;
  }
  .step-title { font-size: 14px; font-weight: 600; margin-bottom: 10px; color: #f8fafc; }
  .btn-google {
    display: inline-flex; align-items: center; gap: 10px; padding: 10px 18px; border-radius: 10px;
    background: #2563eb; color: #fff; text-decoration: none; font-weight: 600; font-size: 14px;
    transition: transform .18s cubic-bezier(0.22, 1, 0.36, 1), background .18s;
  }
  .btn-google:hover { background: #3b82f6; transform: translateY(-1px); }
  .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  .card {
    display: block; text-decoration: none; color: inherit; padding: 14px 16px; border-radius: 12px;
    background: rgba(255,255,255,0.035); border: 1px solid rgba(255,255,255,0.08);
    transition: transform .18s cubic-bezier(0.22, 1, 0.36, 1), border-color .18s;
  }
  .card:hover { transform: translateY(-2px); border-color: rgba(56,189,248,0.5); }
  .card-top { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
  .dot { width: 9px; height: 9px; border-radius: 50%; flex-shrink: 0; }
  .name { font-weight: 600; font-size: 14px; }
  .badge { margin-left: auto; font-size: 11px; padding: 2px 8px; border-radius: 999px; }
  .badge-ok { background: rgba(16,185,129,0.18); color: #6ee7b7; }
  .badge-todo { background: rgba(148,163,184,0.16); color: #cbd5e1; }
  .card-sub { font-size: 12px; color: #94a3b8; line-height: 1.5; }
  .foot { font-size: 12px; color: #64748b; margin-top: 14px; }
</style>
</head>
<body>
  <div class="shell">
    <div class="pill">${isHub ? "🌐 Google 全能号 · 一次登录多平台复用" : "🎯 单平台独立小号 · 专属沙盒"} · 端口 ${account.cdpPort}</div>
    <h1>${safeLabel}</h1>
    <div class="meta">绑定邮箱：${safeEmail} ｜ 沙盒物理隔离中，完全不影响正式工作台</div>
    ${
      isHub
        ? googleAlreadyLoggedIn
          ? `<div class="step" style="border-color:rgba(16,185,129,0.35);background:rgba(16,185,129,0.08);">
              <div class="step-title" style="margin-bottom:0;color:#6ee7b7;">✅ 检测到该分身已登录 Google 账号 — 无需重登，直接点下方未开通的平台用 Google 授权即可</div>
            </div>`
          : `<div class="step">
              <div class="step-title">第 1 步：先在这个沙盒里登录 1 次 Google 账号</div>
              <a class="btn-google" href="https://accounts.google.com/" target="_blank" rel="noopener">🔐 打开 Google 登录页</a>
            </div>`
        : ""
    }
    <div class="step">
      <div class="step-title">${isHub ? (googleAlreadyLoggedIn ? "点击需要打通的平台（选 Continue with Google 即可 3 秒完成）" : "第 2 步：依次点开要用的平台（选 Continue with Google 即自动打通）") : "登录目标平台"}</div>
      <div class="grid">${cards}</div>
    </div>
    <div class="foot">全部登录完成后，直接关闭浏览器或回到工作台点击「巡检状态」，系统将自动点亮对应平台绿灯。</div>
  </div>
</body>
</html>`;
}

class IdentityHubManager {
  constructor({
    sandboxRootDir,
    workflowRootDir = "",
    storeFilePath,
    legacyProMetaFile = "",
    chromeExeResolver = null,
    safeStorage = null,
    pythonCmd = "",
    execToken = "",
    idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  } = {}) {
    this.sandboxRootDir = path.resolve(String(sandboxRootDir || process.cwd()));
    this.workflowRootDir = workflowRootDir
      ? path.resolve(String(workflowRootDir))
      : path.resolve(this.sandboxRootDir, "..", "..");
    this.storeFilePath = path.resolve(
      String(storeFilePath || path.join(this.sandboxRootDir, ".sandbox_runtime", "unified_accounts_sandbox.json"))
    );
    this.accountsRuntimeDir = path.join(this.sandboxRootDir, ".sandbox_runtime", "accounts");
    this.legacyProMetaFile = legacyProMetaFile ? path.resolve(String(legacyProMetaFile)) : "";
    this.chromeExeResolver = typeof chromeExeResolver === "function" ? chromeExeResolver : null;
    this.safeStorage = safeStorage || null;
    this.pythonCmd = String(pythonCmd || process.env.H3_PYTHON_PATH || "python");
    this.execToken = String(execToken || "");
    this._loginCheckQueue = Promise.resolve();
    this._loginChecking = new Set();
    this.idleTimeoutMs = Math.max(1000, Number(idleTimeoutMs) || DEFAULT_IDLE_TIMEOUT_MS);

    // 运行时进程与多 Tab 并发调度表（纯内存，不污染磁盘）
    this._cookieProbeCache = new Map(); // 分身目录 -> { sig, at, result }，只记「登没登录」，不含 Cookie 内容
    this._loginWarmup = null;
    this.runtimeProcs = new Map(); // accountId -> { proc, port, manualSession, activeTabs: Set<string>, idleTimer }
    this.state = this._loadStore();
    // 存量迁移：旧版 plain: 明文 2FA 种子在系统加密可用时立即转加密落盘
    try {
      let migrated = false;
      for (const acc of this.state.accounts) {
        if (acc && typeof acc.totpSecretEnc === "string" && acc.totpSecretEnc.startsWith("plain:")) {
          const enc = this._encryptSecret(acc.totpSecretEnc.slice(6));
          if (enc) { acc.totpSecretEnc = enc; migrated = true; }
        }
      }
      if (migrated) this._saveStore();
    } catch (_swallowErr) { __swallow("identity_hub_manager.cjs:migratePlainTotp", _swallowErr); }
    // 启动时自动只读并入正式版 Flow 谷歌账号（Flow 账号即 Google 账号，直接归入全部账号）
    this.syncLegacyFlowAccounts([]);
  }

  _loadStore() {
    try {
      if (fs.existsSync(this.storeFilePath)) {
        const raw = fs.readFileSync(this.storeFilePath, "utf8").replace(/^\uFEFF/, "");
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.accounts)) {
          return {
            schemaVersion: 1,
            updatedAt: parsed.updatedAt || Date.now(),
            accounts: parsed.accounts,
          };
        }
      }
    } catch {}
    return {
      schemaVersion: 1,
      updatedAt: Date.now(),
      accounts: [],
    };
  }

  _saveStore() {
    this.state.updatedAt = Date.now();
    atomicWriteJson(this.storeFilePath, this.state);
  }

  allocateSandboxPort(accountId) {
    const used = new Set(this.state.accounts.map((a) => Number(a.cdpPort)).filter((n) => Number.isFinite(n)));
    const span = SANDBOX_PORT_END - SANDBOX_PORT_START + 1;
    let offset = stableHash31(`identity_hub::${accountId}`) % span;
    for (let i = 0; i < span; i++) {
      const candidate = SANDBOX_PORT_START + ((offset + i) % span);
      if (!used.has(candidate)) return candidate;
    }
    return SANDBOX_PORT_START;
  }

  getAccountSandboxDir(accountId, { ensureDir = true } = {}) {
    const slug = sanitizeSlug(accountId, "acc");
    const dir = path.join(this.accountsRuntimeDir, slug);
    if (ensureDir) {
      fs.mkdirSync(dir, { recursive: true });
    }
    return dir;
  }

  _encryptSecret(plain) {
    const clean = extractSecretFromInput(plain);
    if (!clean) return "";
    try {
      if (this.safeStorage && typeof this.safeStorage.isEncryptionAvailable === "function" && this.safeStorage.isEncryptionAvailable()) {
        return `dpapi:${this.safeStorage.encryptString(clean).toString("base64")}`;
      }
    } catch {}
    return null; // 安全：2FA 种子与密码同策略，加密不可用时拒绝保存，绝不明文落盘
  }

  _encryptPassword(plain) {
    const clean = String(plain || "");
    if (!clean) return "";
    try {
      if (this.safeStorage && typeof this.safeStorage.isEncryptionAvailable === "function" && this.safeStorage.isEncryptionAvailable()) {
        return `dpapi:${this.safeStorage.encryptString(clean).toString("base64")}`;
      }
    } catch {}
    return null; // 密码绝不明文落盘：系统加密不可用时拒绝保存
  }

  _decryptPassword(stored) {
    const s = String(stored || "").trim();
    if (!s.startsWith("dpapi:")) return "";
    try {
      if (this.safeStorage && typeof this.safeStorage.decryptString === "function") {
        return this.safeStorage.decryptString(Buffer.from(s.slice(6), "base64"));
      }
    } catch {}
    return "";
  }

  _decryptSecret(stored) {
    const s = String(stored || "").trim();
    if (!s) return "";
    if (s.startsWith("dpapi:")) {
      try {
        if (this.safeStorage && typeof this.safeStorage.decryptString === "function") {
          return this.safeStorage.decryptString(Buffer.from(s.slice(6), "base64"));
        }
      } catch {
        return "";
      }
    }
    if (s.startsWith("plain:")) return s.slice(6);
    return extractSecretFromInput(s);
  }

  _decorateAccount(acc) {
    ensureAccountPlatforms(acc);
    const rt = this.runtimeProcs.get(acc.id);
    const now = Date.now();
    const platforms = {};
    for (const key of PLATFORM_KEYS) {
      const p = (acc.platforms && acc.platforms[key]) || createEmptyPlatformState(key);
      const inCooldown = Number(p.cooldownUntil || 0) > now;
      platforms[key] = {
        ...p,
        ...(key === "vids" ? { vidsQuota: vidsQuotaState(p, now) } : {}),
        inCooldown,
        cooldownRemainingSec: inCooldown ? Math.ceil((p.cooldownUntil - now) / 1000) : 0,
      };
    }
    const sandboxDir = this.getAccountSandboxDir(acc.id, { ensureDir: false });
    const sandboxInitialized = fs.existsSync(path.join(sandboxDir, "Local State"));
    const plainTotp = this._decryptSecret(acc.totpSecretEnc || "");
    const totpObj = plainTotp ? generateTotp(plainTotp, { nowMs: now }) : null;
    const { totpSecretEnc, passwordEnc, ...safeAcc } = acc;
    return {
      ...safeAcc,
      hasPassword: Boolean(passwordEnc),
      hasTotp: Boolean(plainTotp && totpObj && totpObj.ok),
      totp: totpObj && totpObj.ok
        ? {
            code: totpObj.code,
            formatted: totpObj.formatted,
            remainingSec: totpObj.remainingSec,
            step: totpObj.step,
          }
        : null,
      sandboxDir,
      sandboxInitialized,
      platforms,
      runtime: {
        browserRunning: Boolean(rt && rt.proc && !rt.proc.killed),
        manualSession: Boolean(rt && rt.manualSession),
        activeTabs: rt ? Array.from(rt.activeTabs.keys()) : [],
      },
    };
  }

  /**
   * 自动只读并入所有 Flow 谷歌账号（来自正式版 pro_accounts_meta.json 及前端 FLOW_ACCOUNTS_LIST），
   * 按 legacyFlowId / email / profileDir 去重并实时刷新点数与会员等级，绝不反向改写正式版。
   */
  syncLegacyFlowAccounts(extraFlowAccounts = []) {
    const mergedSource = [];
    const seenSourceKey = new Set();

    const pushSource = (fa) => {
      if (!fa || typeof fa !== "object") return;
      const email = String(fa.email || fa.googleEmail || "").trim();
      const prof = String(fa.profileDir || fa.sandboxProfile || "").trim();
      const rawId = String(fa.id || "").trim();
      const label = String(fa.note || fa.name || email || prof || "").trim();
      const dedupKey = (email || rawId || prof || label).toLowerCase();
      if (!dedupKey || seenSourceKey.has(dedupKey)) return;
      seenSourceKey.add(dedupKey);
      mergedSource.push({ fa, email, prof, rawId, label });
    };

    if (this.legacyProMetaFile && fs.existsSync(this.legacyProMetaFile)) {
      try {
        const raw = JSON.parse(fs.readFileSync(this.legacyProMetaFile, "utf8").replace(/^\uFEFF/, ""));
        if (raw && Array.isArray(raw.flowAccounts)) {
          for (const fa of raw.flowAccounts) pushSource(fa);
        }
      } catch {}
    }

    if (Array.isArray(extraFlowAccounts)) {
      for (const fa of extraFlowAccounts) pushSource(fa);
    }

    if (mergedSource.length === 0) return 0;

    let changed = false;
    let addedCount = 0;

    const dismissedSet = new Set(Array.isArray(this.state.dismissedLegacyKeys) ? this.state.dismissedLegacyKeys : []);
    for (const item of mergedSource) {
      const { fa, email, prof, rawId, label } = item;
      const legacyKeys = [
        rawId ? `id:${rawId}` : "",
        email ? `email:${email.toLowerCase()}` : "",
        prof ? `prof:${prof.toLowerCase()}` : "",
      ].filter(Boolean);
      if (legacyKeys.some((k) => dismissedSet.has(k))) continue;

      const existing = this.state.accounts.find((a) => {
        if (rawId && a.legacyFlowId && a.legacyFlowId === rawId) return true;
        if (email && a.googleEmail && a.googleEmail.toLowerCase() === email.toLowerCase()) return true;
        if (prof && a.legacyProfileDir && a.legacyProfileDir === prof) return true;
        return false;
      });

      const tier = String(fa.tier || fa.accTier || "").trim().toUpperCase();
      const credits = parseOptionalNumber(fa.credits);
      const isConnected = fa.status === "connected" || Boolean(fa.hasCookie) || credits !== null || Boolean(email);

      if (existing) {
        if (!existing.platforms) existing.platforms = buildDefaultPlatforms(existing.type, existing.singlePlatform);
        const fp = existing.platforms.flow || createEmptyPlatformState("flow", { active: true });
        if (prof && existing.legacyProfileDir !== prof) {
          existing.legacyProfileDir = prof;
          changed = true;
        }
        if (fa.browserType && existing.browserType !== fa.browserType) {
          existing.browserType = String(fa.browserType).trim().toLowerCase();
          changed = true;
        }
        if (fa.browserExe && existing.browserExe !== fa.browserExe) {
          existing.browserExe = String(fa.browserExe).trim();
          changed = true;
        }
        if (tier && fp.tier !== tier) {
          fp.tier = tier;
          changed = true;
        }
        if (credits !== null && fp.quota !== credits) {
          fp.quota = credits;
          changed = true;
        }
        if (isConnected && !fp.bound) {
          fp.bound = true;
          fp.status = fp.cooldownUntil > Date.now() ? "cooldown" : "ready";
          changed = true;
        }
        if (email && !existing.googleEmail) {
          existing.googleEmail = email;
          changed = true;
        }
        existing.platforms.flow = fp;
        // 自动只读探测该 Flow 谷歌分身是否已登录 GPT / RH / Grok，登录过即自动点亮绿灯
        const loc = this.resolveAccountProfileLocation(existing);
        const ck = this._probeProfileCookiesCached(loc.userDataDir, loc.profileDir);
        if (ck.ok) {
          for (const k of ["gpt", "rh", "grok", "vids"]) {
            if (ck[k] && existing.platforms[k] && !existing.platforms[k].bound) {
              existing.platforms[k].bound = true;
              existing.platforms[k].enabled = true;
              existing.platforms[k].status = "ready";
              changed = true;
            }
          }
        }
      } else {
        const id = `hub_flow_${sanitizeSlug(rawId || email || prof || `acc_${this.state.accounts.length + 1}`)}`;
        const uniqueId = this.state.accounts.some((a) => a.id === id)
          ? `${id}_${crypto.randomBytes(2).toString("hex")}`
          : id;
        const cdpPort = this.allocateSandboxPort(uniqueId);
        const platforms = buildDefaultPlatforms("google_hub");
        platforms.flow.bound = isConnected;
        platforms.flow.enabled = fa.disabled ? false : true;
        platforms.flow.status = isConnected ? "ready" : "needs_login";
        platforms.flow.tier = tier;
        platforms.flow.quota = credits;
        platforms.vids.bound = isConnected;
        platforms.vids.enabled = fa.disabled ? false : true;
        platforms.vids.status = isConnected ? "ready" : "needs_login";

        const account = {
          id: uniqueId,
          type: "google_hub",
          singlePlatform: "",
          label: label || email || `Google 账号 #${this.state.accounts.length + 1}`,
          googleEmail: email,
          note: "原 Flow 谷歌账号自动并入（沙盒隔离副本）",
          cdpPort,
          proxy: { mode: "direct", url: "" },
          enabled: fa.disabled ? false : true,
          importedFromLegacy: true,
          legacyFlowId: rawId,
          legacyProfileDir: prof,
          browserType: String(fa.browserType || "chrome").trim().toLowerCase(),
          browserExe: String(fa.browserExe || "").trim(),
          createdAt: Date.now(),
          platforms,
        };
        // 自动只读检测该 Flow 谷歌账号是否已登录 GPT / RH / Grok
        const loc = this.resolveAccountProfileLocation(account);
        const ck = this._probeProfileCookiesCached(loc.userDataDir, loc.profileDir);
        if (ck.ok) {
          for (const k of ["gpt", "rh", "grok", "vids"]) {
            if (ck[k]) {
              account.platforms[k].bound = true;
              account.platforms[k].enabled = true;
              account.platforms[k].status = "ready";
            }
          }
        }
        this.getAccountSandboxDir(uniqueId, { ensureDir: true });
        this.state.accounts.push(account);
        changed = true;
        addedCount++;
      }
    }

    if (changed) this._saveStore();
    return addedCount;
  }

  listAccounts({ filterPlatform = "all", extraFlowAccounts = [] } = {}) {
    this.syncLegacyFlowAccounts(extraFlowAccounts);
    // 刷新列表时自动对所有沙盒账号做一次毫秒级只读 Cookie 登录态同步，登录完点刷新立即亮绿灯
    let anySynced = false;
    for (const acc of this.state.accounts) {
      const loc = this.resolveAccountProfileLocation(acc);
      const ck = this._probeProfileCookiesCached(loc.userDataDir, loc.profileDir);
      ensureAccountPlatforms(acc);
      if (ck.ok) {
        for (const k of PLATFORM_KEYS) {
          if (ck[k] && acc.platforms[k] && !acc.platforms[k].bound) {
            acc.platforms[k].bound = true;
            acc.platforms[k].enabled = true;
            acc.platforms[k].status = Number(acc.platforms[k].cooldownUntil || 0) > Date.now() ? "cooldown" : "ready";
            anySynced = true;
          }
        }
      }
    }
    if (anySynced) this._saveStore();
    const fp = String(filterPlatform || "all").trim().toLowerCase();
    const all = this.state.accounts.map((a) => this._decorateAccount(a));
    const filtered =
      fp === "all" || !PLATFORM_KEYS.includes(fp)
        ? all
        : all.filter((a) => {
            const p = a.platforms && a.platforms[fp];
            return p && (p.bound || p.enabled);
          });

    const summary = {
      total: all.length,
      hubCount: all.filter((a) => a.type === "google_hub").length,
      singleCount: all.filter((a) => a.type === "single_platform").length,
      byPlatform: {},
    };
    for (const key of PLATFORM_KEYS) {
      summary.byPlatform[key] = {
        available: all.filter((a) => a.enabled && a.platforms[key] && a.platforms[key].enabled && a.platforms[key].bound && !a.platforms[key].inCooldown).length,
        bound: all.filter((a) => a.platforms[key] && a.platforms[key].bound).length,
        enabled: all.filter((a) => a.platforms[key] && a.platforms[key].enabled).length,
      };
    }

    return {
      ok: true,
      sandboxIsolated: true,
      storeFilePath: this.storeFilePath,
      portBand: { start: SANDBOX_PORT_START, end: SANDBOX_PORT_END },
      supportedPlatforms: SUPPORTED_PLATFORMS,
      summary,
      accounts: filtered,
    };
  }

  createAccount({
    type = "google_hub",
    label = "",
    googleEmail = "",
    singlePlatform = "rh",
    proxyUrl = "",
    totpSecret = "",
    password = "",
    note = "",
  } = {}) {
    const normType = type === "single_platform" ? "single_platform" : "google_hub";
    const normSingle = PLATFORM_KEYS.includes(singlePlatform) ? singlePlatform : "rh";
    const seq = this.state.accounts.length + 1;
    const id = `${normType === "google_hub" ? "hub" : "sp"}_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`;
    const cdpPort = this.allocateSandboxPort(id);
    const defaultLabel =
      normType === "google_hub"
        ? `Google 全能号 #${seq}`
        : `${SUPPORTED_PLATFORMS[normSingle].shortName} 独立小号 #${seq}`;

    let totpSecretEnc = "";
    if (String(totpSecret || "").trim()) {
      const check = generateTotp(totpSecret);
      if (!check.ok) return { ok: false, error: `2FA 密钥无效：${check.error}` };
      totpSecretEnc = this._encryptSecret(totpSecret);
      if (totpSecretEnc === null) return { ok: false, error: "系统加密不可用，2FA 密钥不能明文保存；请先不填，登录时手动输入验证码" };
    }
    let passwordEnc = "";
    if (String(password || "")) {
      passwordEnc = this._encryptPassword(password);
      if (passwordEnc === null) return { ok: false, error: "系统加密不可用，密码不能明文保存；请先不填密码，登录时手动输入" };
    }

    const account = {
      id,
      type: normType,
      singlePlatform: normType === "single_platform" ? normSingle : "",
      label: String(label || "").trim() || defaultLabel,
      googleEmail: String(googleEmail || "").trim(),
      note: String(note || "").trim(),
      totpSecretEnc,
      passwordEnc,
      autoLogin: true,
      cdpPort,
      proxy: {
        mode: proxyUrl ? "custom" : "direct",
        url: String(proxyUrl || "").trim(),
      },
      enabled: true,
      importedFromLegacy: false,
      createdAt: Date.now(),
      platforms: buildDefaultPlatforms(normType, normSingle),
    };

    this.getAccountSandboxDir(id, { ensureDir: true });
    this.state.accounts.push(account);
    this._saveStore();
    return { ok: true, account: this._decorateAccount(account) };
  }

  updateAccount(id, patch = {}) {
    const acc = this.state.accounts.find((a) => a.id === id);
    if (!acc) return { ok: false, error: "账号不存在" };
    if (typeof patch.label === "string" && patch.label.trim()) acc.label = patch.label.trim();
    if (typeof patch.googleEmail === "string") acc.googleEmail = patch.googleEmail.trim();
    if (typeof patch.note === "string") acc.note = patch.note.trim();
    if (typeof patch.enabled === "boolean") acc.enabled = patch.enabled;
    if (typeof patch.autoLogin === "boolean") acc.autoLogin = patch.autoLogin;
    if (typeof patch.password === "string" && patch.password) {
      const enc = this._encryptPassword(patch.password);
      if (enc === null) return { ok: false, error: "系统加密不可用，密码不能明文保存" };
      acc.passwordEnc = enc;
    }
    if (patch.proxy && typeof patch.proxy === "object") {
      const url = String(patch.proxy.url || "").trim();
      acc.proxy = { mode: url ? "custom" : "direct", url };
    }
    this._saveStore();
    return { ok: true, account: this._decorateAccount(acc) };
  }

  togglePlatform(id, platformKey, { enabled, bound, tier, quota } = {}) {
    const acc = this.state.accounts.find((a) => a.id === id);
    if (!acc) return { ok: false, error: "账号不存在" };
    if (!PLATFORM_KEYS.includes(platformKey)) return { ok: false, error: "不支持的平台" };

    if (!acc.platforms) acc.platforms = buildDefaultPlatforms(acc.type, acc.singlePlatform);
    const p = acc.platforms[platformKey] || createEmptyPlatformState(platformKey);
    if (typeof enabled === "boolean") p.enabled = enabled;
    if (typeof bound === "boolean") {
      p.bound = bound;
      p.status = bound ? "ready" : p.enabled ? "needs_login" : "unbound";
    }
    if (typeof tier === "string") p.tier = tier;
    if (quota !== undefined) p.quota = quota;
    p.lastCheckedAt = Date.now();
    acc.platforms[platformKey] = p;
    this._saveStore();
    return { ok: true, account: this._decorateAccount(acc) };
  }

  setAccountPassword(id, rawPassword = "") {
    const acc = this.state.accounts.find((a) => a.id === id);
    if (!acc) return { ok: false, error: "账号不存在" };
    if (!String(rawPassword || "")) {
      acc.passwordEnc = "";
      this._saveStore();
      return { ok: true, cleared: true, account: this._decorateAccount(acc) };
    }
    const enc = this._encryptPassword(rawPassword);
    if (enc === null) return { ok: false, error: "系统加密不可用，密码不能明文保存" };
    acc.passwordEnc = enc;
    this._saveStore();
    return { ok: true, account: this._decorateAccount(acc) };
  }

  // ---- Vids 额度：点下 Generate 才扣，确认失败退回（口径同火狐版）----
  chargeVids(id, durationSec = 8) {
    const acc = this.state.accounts.find((a) => a.id === id);
    if (!acc) return { ok: false, error: "账号不存在" };
    ensureAccountPlatforms(acc);
    const p = acc.platforms.vids;
    ensureVidsLedger(p);
    p.usedClips += 1;
    p.usedSeconds += Math.min(60, Math.max(0, Number(durationSec) || 0));
    p.quota = vidsQuotaState(p).remaining;
    this._saveStore();
    return { ok: true, vidsQuota: vidsQuotaState(p) };
  }

  refundVids(id, durationSec = 8) {
    const acc = this.state.accounts.find((a) => a.id === id);
    if (!acc) return { ok: false, error: "账号不存在" };
    ensureAccountPlatforms(acc);
    const p = acc.platforms.vids;
    ensureVidsLedger(p);
    p.usedClips = Math.max(0, p.usedClips - 1);
    p.usedSeconds = Math.max(0, p.usedSeconds - Math.min(60, Math.max(0, Number(durationSec) || 0)));
    if (p.status === "quota") p.status = p.bound ? "ready" : "needs_login";
    p.quota = vidsQuotaState(p).remaining;
    this._saveStore();
    return { ok: true, vidsQuota: vidsQuotaState(p) };
  }

  vidsQuotaAction(id, { action = "", limitMode = "", limit = null } = {}) {
    const acc = this.state.accounts.find((a) => a.id === id);
    if (!acc) return { ok: false, error: "账号不存在" };
    ensureAccountPlatforms(acc);
    const p = acc.platforms.vids;
    ensureVidsLedger(p);
    if (action === "reset") {
      p.usedClips = 0;
      p.usedSeconds = 0;
      if (p.status === "quota") p.status = p.bound ? "ready" : "needs_login";
    } else if (action === "setLimit") {
      const n = Math.max(0, Math.min(100000, Number(limit) || 0));
      if (limitMode === "seconds") { p.limitMode = "seconds"; p.limitSeconds = n; }
      else { p.limitMode = "clips"; p.limitClips = n; }
      p.limitCustom = true;
      if (p.status === "quota" && vidsCanAfford(p, 8)) p.status = p.bound ? "ready" : "needs_login";
    } else {
      return { ok: false, error: "不支持的额度操作" };
    }
    p.quota = vidsQuotaState(p).remaining;
    this._saveStore();
    return { ok: true, vidsQuota: vidsQuotaState(p), account: this._decorateAccount(acc) };
  }

  markVidsQuotaExhausted(id) {
    const acc = this.state.accounts.find((a) => a.id === id);
    if (!acc) return { ok: false };
    ensureAccountPlatforms(acc);
    acc.platforms.vids.status = "quota";
    this._saveStore();
    return { ok: true };
  }

  setAccountTotp(id, rawSecret = "") {
    const acc = this.state.accounts.find((a) => a.id === id);
    if (!acc) return { ok: false, error: "账号不存在" };
    const clean = extractSecretFromInput(rawSecret);
    if (!clean) {
      acc.totpSecretEnc = "";
      this._saveStore();
      return { ok: true, cleared: true, account: this._decorateAccount(acc) };
    }
    const check = generateTotp(clean);
    if (!check.ok) return { ok: false, error: `2FA 密钥无效：${check.error}` };
    const enc = this._encryptSecret(clean);
    if (enc === null) return { ok: false, error: "系统加密不可用，2FA 密钥不能明文保存" };
    acc.totpSecretEnc = enc;
    this._saveStore();
    return { ok: true, totp: check, account: this._decorateAccount(acc) };
  }

  getAccountTotp(id) {
    const acc = this.state.accounts.find((a) => a.id === id);
    if (!acc) return { ok: false, error: "账号不存在" };
    const plain = this._decryptSecret(acc.totpSecretEnc || "");
    if (!plain) return { ok: false, error: "该账号尚未绑定 2FA 密钥" };
    return generateTotp(plain);
  }

  deleteAccount(id) {
    const idx = this.state.accounts.findIndex((a) => a.id === id);
    if (idx < 0) return { ok: false, error: "账号不存在" };
    const removed = this.state.accounts[idx];
    this.closeBrowser(id);
    if (!Array.isArray(this.state.dismissedLegacyKeys)) this.state.dismissedLegacyKeys = [];
    const disSet = new Set(this.state.dismissedLegacyKeys);
    if (removed.legacyFlowId) disSet.add(`id:${removed.legacyFlowId}`);
    if (removed.googleEmail) disSet.add(`email:${String(removed.googleEmail).trim().toLowerCase()}`);
    if (removed.legacyProfileDir) disSet.add(`prof:${String(removed.legacyProfileDir).trim().toLowerCase()}`);
    this.state.dismissedLegacyKeys = Array.from(disSet);
    this.state.accounts.splice(idx, 1);
    this._saveStore();
    return { ok: true, deletedId: id };
  }

  /**
   * 平台级独立熔断：只冷却指定平台，绝不影响同账号下其他平台的并发调度。
   */
  markPlatformCooldown(id, platformKey, reason = "rate_limit", durationMs = 60 * 1000) {
    const acc = this.state.accounts.find((a) => a.id === id);
    if (!acc || !acc.platforms || !acc.platforms[platformKey]) {
      return { ok: false, error: "账号或平台不存在" };
    }
    const p = acc.platforms[platformKey];
    const ms = Math.max(0, Number(durationMs) || 0);
    p.cooldownUntil = ms > 0 ? Date.now() + ms : 0;
    p.cooldownReason = ms > 0 ? String(reason || "cooldown") : "";
    p.status = ms > 0 ? "cooldown" : p.bound ? "ready" : "needs_login";
    this._saveStore();
    return { ok: true, account: this._decorateAccount(acc) };
  }

  /**
   * 平台级负载均衡选择：优先选健康、已绑定、已启用、未冷却且当前并发 Tab 最少的账号。
   */
  selectBestAccountForPlatform(platformKey) {
    if (!PLATFORM_KEYS.includes(platformKey)) return null;
    const now = Date.now();
    const candidates = this.state.accounts.filter((a) => {
      if (!a.enabled) return false;
      ensureAccountPlatforms(a);
      const p = a.platforms && a.platforms[platformKey];
      if (!p || !p.enabled || !p.bound) return false;
      if (Number(p.cooldownUntil || 0) > now) return false;
      return true;
    });
    if (!candidates.length) return null;
    candidates.sort((a, b) => {
      const rtA = this.runtimeProcs.get(a.id);
      const rtB = this.runtimeProcs.get(b.id);
      const sumTabs = (rt) => {
        if (!rt || !rt.activeTabs) return 0;
        let total = 0;
        for (const c of rt.activeTabs.values()) total += Number(c) || 0;
        return total;
      };
      const loadA = sumTabs(rtA);
      const loadB = sumTabs(rtB);
      if (loadA !== loadB) return loadA - loadB;
      const qA = Number(a.platforms[platformKey].quota || 0);
      const qB = Number(b.platforms[platformKey].quota || 0);
      return qB - qA;
    });
    return this._decorateAccount(candidates[0]);
  }

  /**
   * 同账号多 Tab 并行调度器（按需冷启 + 空闲自动休眠）。
   * RH 走纯 Token 接口时无需占用浏览器 Tab；Flow / GPT / Grok 可在同一账号下并行占不同 Tab。
   */
  acquirePlatformTab(id, platformKey, { spawnBrowser = false } = {}) {
    const acc = this.state.accounts.find((a) => a.id === id);
    if (!acc) return { ok: false, error: "账号不存在" };
    if (!PLATFORM_KEYS.includes(platformKey)) return { ok: false, error: "不支持的平台" };

    const meta = SUPPORTED_PLATFORMS[platformKey];
    if (!meta.needsBrowserTab) {
      return {
        ok: true,
        accountId: id,
        platform: platformKey,
        mode: "token_http_only",
        cdpPort: acc.cdpPort,
      };
    }

    let rt = this.runtimeProcs.get(id);
    if (!rt) {
      rt = { proc: null, port: acc.cdpPort, manualSession: false, activeTabs: new Map(), idleTimer: null };
      this.runtimeProcs.set(id, rt);
    }
    if (rt.idleTimer) {
      clearTimeout(rt.idleTimer);
      rt.idleTimer = null;
    }
    const prevRef = Number(rt.activeTabs.get(platformKey) || 0);
    rt.activeTabs.set(platformKey, prevRef + 1);

    if (spawnBrowser && (!rt.proc || rt.proc.killed)) {
      this._spawnChromeForAccount(acc, { manualSession: false, startUrl: meta.url });
    }

    return {
      ok: true,
      accountId: id,
      platform: platformKey,
      mode: "shared_browser_multi_tab",
      cdpPort: acc.cdpPort,
      activeTabs: Array.from(rt.activeTabs.keys()),
    };
  }

  releasePlatformTab(id, platformKey) {
    const rt = this.runtimeProcs.get(id);
    if (!rt) return { ok: true, activeTabs: [] };
    const curRef = Number(rt.activeTabs.get(platformKey) || 0);
    if (curRef <= 1) {
      rt.activeTabs.delete(platformKey);
    } else {
      rt.activeTabs.set(platformKey, curRef - 1);
    }
    if (rt.activeTabs.size === 0 && !rt.manualSession) {
      if (rt.idleTimer) clearTimeout(rt.idleTimer);
      rt.idleTimer = setTimeout(() => {
        const cur = this.runtimeProcs.get(id);
        if (cur && cur.activeTabs.size === 0 && !cur.manualSession) {
          this.closeBrowser(id);
        }
      }, this.idleTimeoutMs);
      if (typeof rt.idleTimer.unref === "function") rt.idleTimer.unref();
    }
    return { ok: true, activeTabs: Array.from(rt.activeTabs.keys()) };
  }

  _resolveChromeExe() {
    if (this.chromeExeResolver) {
      const resolved = this.chromeExeResolver();
      if (resolved) return resolved;
    }
    if (process.platform === "win32") {
      const candidates = [
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
        path.join(process.env.LOCALAPPDATA || "", "Google", "Chrome", "Application", "chrome.exe"),
      ];
      for (const c of candidates) {
        if (c && fs.existsSync(c)) return c;
      }
      return "chrome.exe";
    }
    return "google-chrome";
  }

  _spawnChromeForAccount(acc, { manualSession = true, startUrl = "" } = {}) {
    const loc = this.resolveAccountProfileLocation(acc);
    const sandboxDir = loc.userDataDir || this.getAccountSandboxDir(acc.id, { ensureDir: true });
    fs.mkdirSync(sandboxDir, { recursive: true });
    const profileDir = loc.profileDir || "Default";
    const chromeExe =
      (loc.browserExe && isAllowedBrowserExe(loc.browserExe) && fs.existsSync(loc.browserExe) ? loc.browserExe : "") || this._resolveChromeExe();
    const args = [
      `--user-data-dir=${sandboxDir}`,
      `--profile-directory=${profileDir}`,
      "--disable-blink-features=AutomationControlled",
      "--window-position=120,80",
      "--window-size=1280,860",
      "--no-first-run",
      "--no-default-browser-check",
    ];
    // 人工登录 Google 时不附加 --remote-debugging-port，避免 Google OAuth 触发“此浏览器或应用可能不安全”拦截
    if (!manualSession) {
      args.push(`--remote-debugging-port=${acc.cdpPort}`, "--remote-debugging-address=127.0.0.1");
    }
    if (acc.proxy && acc.proxy.mode === "custom" && acc.proxy.url) {
      args.push(`--proxy-server=${acc.proxy.url}`);
    }
    if (startUrl) args.push(startUrl);

    const proc = spawn(chromeExe, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: !manualSession,
    });
    proc.unref();

    const existing = this.runtimeProcs.get(acc.id);
    if (existing && existing.idleTimer) {
      clearTimeout(existing.idleTimer);
      existing.idleTimer = null;
    }
    const rt = {
      proc,
      port: acc.cdpPort,
      manualSession: Boolean(manualSession),
      activeTabs: existing && existing.activeTabs instanceof Map ? existing.activeTabs : new Map(),
      idleTimer: null,
    };
    this.runtimeProcs.set(acc.id, rt);
    proc.on("error", () => {
      const cur = this.runtimeProcs.get(acc.id);
      if (cur && cur.proc === proc) {
        if (cur.idleTimer) clearTimeout(cur.idleTimer);
        this.runtimeProcs.delete(acc.id);
      }
    });
    proc.on("exit", () => {
      const cur = this.runtimeProcs.get(acc.id);
      if (cur && cur.proc === proc) {
        if (cur.idleTimer) clearTimeout(cur.idleTimer);
        this.runtimeProcs.delete(acc.id);
      }
    });
    return rt;
  }

  /**
   * 精准清理占用同一隔离沙盒目录的后台静默 Chrome（如 -32000,-32000 屏外残留），
   * 防止手动点「打开」时 Chrome 把新页面偷偷塞给后台不可见实例而导致屏幕上看不到窗口。
   * 仅作用于受管沙盒目录（flow_profiles / .sandbox_runtime / .runtime / identity_hub），绝不误伤用户日常 Chrome。
   */
  async _terminateIsolatedBrowserProcesses(userDataDir) {
    const cleanUd = String(userDataDir || "").trim().replace(/[\\/]+$/, "");
    const lowerUd = cleanUd.toLowerCase();
    if (
      !cleanUd ||
      (!lowerUd.includes("flow_profiles") &&
        !lowerUd.includes(".sandbox_runtime") &&
        !lowerUd.includes(".runtime") &&
        !lowerUd.includes("identity_hub"))
    ) {
      return false;
    }
    if (process.platform !== "win32") {
      const regexSafe = cleanUd.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      await new Promise((resolve) => {
        try {
          execFile("pkill", ["-f", `--user-data-dir=${regexSafe}(["'\\s]|$)`], { timeout: 5000 }, () => resolve());
        } catch (_err) {
          resolve();
        }
      });
      await new Promise((r) => setTimeout(r, 400));
      return true;
    }
    const escapedRegex = cleanUd.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "''");
    const psCmd =
      `$pat = '(?i)--user-data-dir=("|' + "'" + ')?${escapedRegex}(?:[\\\\/])?(?="|' + "'" + '|\\s|$)'; ` +
      `$procs = Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(chrome|msedge|brave)\\.exe$' -and $_.CommandLine -and ($_.CommandLine -match $pat) }; ` +
      `foreach ($p in $procs) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue } catch { $null } }`;
    await new Promise((resolve) => {
      try {
        execFile(
          "powershell.exe",
          ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psCmd],
          { windowsHide: true, timeout: 6000 },
          () => resolve()
        );
      } catch (_err) {
        resolve();
      }
    });
    await new Promise((r) => setTimeout(r, 450));
    return true;
  }

  /**
   * 弹出该账号专属 Chrome 沙盒 + 内置「一次登录、全平台打通导航页」。
   */
  async openOnboardingWindow(id, { targetPlatform = "" } = {}) {
    const acc = this.state.accounts.find((a) => a.id === id);
    if (!acc) return { ok: false, error: "账号不存在" };
    const loc = this.resolveAccountProfileLocation(acc);
    const htmlDir = this.getAccountSandboxDir(acc.id, { ensureDir: true });
    const targetSandboxDir = loc.userDataDir || htmlDir;
    const onboardingPath = path.join(htmlDir, "_hub_onboarding.html");
    fs.writeFileSync(onboardingPath, generateOnboardingHtml(acc), "utf8");

    const startUrl =
      targetPlatform && SUPPORTED_PLATFORMS[targetPlatform]
        ? SUPPORTED_PLATFORMS[targetPlatform].url
        : `file:///${onboardingPath.replace(/\\/g, "/")}`;

    // 用户手动点击「打开」去补登时，清除历史 FLOW_COOKIE_EXPIRED 冷却锁，避免登完回来还卡 1 小时橙灯
    if (acc.platforms) {
      let cleared = false;
      for (const key of PLATFORM_KEYS) {
        const p = acc.platforms[key];
        if (p && Number(p.cooldownUntil || 0) > Date.now()) {
          p.cooldownUntil = 0;
          p.cooldownReason = "";
          if (p.bound && p.enabled) p.status = "ready";
          cleared = true;
        }
      }
      if (cleared) this._saveStore();
    }

    // 先释放占着同一沙盒目录的后台静默/屏外残留进程，确保此次人工「打开」一定弹出前台可见窗口
    this.closeBrowser(acc.id);
    await this._terminateIsolatedBrowserProcesses(targetSandboxDir);

    this._spawnChromeForAccount(acc, { manualSession: true, startUrl });
    return {
      ok: true,
      cdpPort: acc.cdpPort,
      sandboxDir: targetSandboxDir,
      profileDir: loc.profileDir || "Default",
      onboardingPath,
      account: this._decorateAccount(acc),
    };
  }

  closeBrowser(id) {
    const rt = this.runtimeProcs.get(id);
    if (!rt) return { ok: true, closed: false };
    if (rt.idleTimer) clearTimeout(rt.idleTimer);
    try {
      if (rt.proc && !rt.proc.killed) rt.proc.kill();
    } catch {}
    this.runtimeProcs.delete(id);
    return { ok: true, closed: true };
  }

  _fetchCdpTargets(port, timeoutMs = 1500) {
    return new Promise((resolve) => {
      const req = http.get(
        { hostname: "127.0.0.1", port, path: "/json/list", timeout: timeoutMs },
        (res) => {
          let body = "";
          res.on("data", (c) => (body += c));
          res.on("end", () => {
            try {
              const parsed = JSON.parse(body);
              resolve(Array.isArray(parsed) ? parsed : []);
            } catch {
              resolve([]);
            }
          });
        }
      );
      req.on("error", () => resolve([]));
      req.on("timeout", () => {
        req.destroy();
        resolve([]);
      });
    });
  }

  /**
   * 定位账号对应的真实 Chrome Profile 目录（原 Flow 谷歌账号只读映射 .runtime/flow_profiles/，新建号用沙盒目录）。
   */
  resolveAccountProfileLocation(acc) {
    if (!acc) return { userDataDir: "", profileDir: "Default", browserType: "chrome", browserExe: "", isLegacyFlowProfile: false };
    const legacyProf = String(acc.legacyProfileDir || "").trim();
    const bt = String(acc.browserType || "chrome").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_") || "chrome";
    if (legacyProf && this.workflowRootDir) {
      const slug = sanitizeSlug(legacyProf, "Default");
      const legacyUd = path.join(this.workflowRootDir, ".runtime", "flow_profiles", `${bt}_${slug}`);
      if (fs.existsSync(legacyUd)) {
        return {
          userDataDir: legacyUd,
          profileDir: legacyProf,
          browserType: bt,
          browserExe: String(acc.browserExe || "").trim(),
          isLegacyFlowProfile: true,
        };
      }
    }
    return {
      userDataDir: this.getAccountSandboxDir(acc.id, { ensureDir: false }),
      profileDir: "Default",
      browserType: bt,
      browserExe: String(acc.browserExe || "").trim(),
      isLegacyFlowProfile: false,
    };
  }

  /**
   * 带缓存的登录态检测。单次检测要同步读浏览器文件（约 35 毫秒），账号一多会让整个窗口停住，
   * 所以 Cookie 文件没变就用上次结果；文件在变（浏览器正开着）时每个分身最多 30 秒查一次。
   */
  _probeProfileCookiesCached(userDataDir, profileDir = "Default", { force = false } = {}) {
    const key = `${userDataDir}|${profileDir}`;
    const now = Date.now();
    const hit = this._cookieProbeCache.get(key);
    if (hit && !force && now - hit.at < COOKIE_PROBE_TTL_MS) return hit.result;
    let sig = "";
    for (const dir of [profileDir, "Default"]) {
      try {
        const st = fs.statSync(path.join(userDataDir, dir, "Network", "Cookies"));
        sig = `${dir}:${st.mtimeMs}:${st.size}`;
        break;
      } catch {
        continue; // 这个位置没有 Cookie 文件，看下一个
      }
    }
    if (hit && !force && hit.sig === sig) {
      hit.at = now;
      return hit.result;
    }
    const result = this._probeProfileCookiesReadOnly(userDataDir, profileDir);
    this._cookieProbeCache.set(key, { sig, at: Date.now(), result });
    return result;
  }

  /**
   * 列账号之前先把登录态逐个查好：每查完一个就让出主线程，窗口不会停住。同时只跑一轮。
   */
  async warmLoginState({ force = false } = {}) {
    while (this._loginWarmup) {
      const running = this._loginWarmup;
      await running.promise;
      if (!force || running.force) return;
    }
    const run = { force, promise: null };
    this._loginWarmup = run;
    run.promise = (async () => {
      try {
        for (const acc of [...this.state.accounts]) {
          const loc = this.resolveAccountProfileLocation(acc);
          this._probeProfileCookiesCached(loc.userDataDir, loc.profileDir, { force });
          await new Promise((resolve) => setImmediate(resolve));
        }
      } finally {
        this._loginWarmup = null;
      }
    })();
    return run.promise;
  }

  /**
   * 离线只读扫描 Chrome Network/Cookies（零解密、零写盘、占锁时走临时副本只读检测，绝不抢正式版锁）。
   * 优先使用 node:sqlite；若 Electron 内置 Node 不支持 node:sqlite，自动无缝回退到纯 JS 零依赖 SQLite 明文字节扫描。
   */
  _probeProfileCookiesReadOnly(userDataDir, profileDir = "Default", { forceRawScan = false } = {}) {
    const result = { ok: false, google: false, gpt: false, rh: false, grok: false, flow: false, vids: false, lockedFallback: false };
    if (!userDataDir || !fs.existsSync(userDataDir)) return result;

    const candidates = [
      path.join(userDataDir, profileDir, "Network", "Cookies"),
      path.join(userDataDir, "Default", "Network", "Cookies"),
    ];
    const cookieFile = candidates.find((p) => fs.existsSync(p));
    if (!cookieFile) return result;

    const scanRawBuffer = (targetFile) => {
      const buf = fs.readFileSync(targetFile);
      const text = buf.toString("latin1");
      result.ok = true;
      result.google =
        text.includes(".google.com") &&
        (text.includes("__Secure-1PSID") || text.includes("SIDCC") || text.includes("SAPISID"));
      result.flow =
        (text.includes("flow.google.com") && (text.includes("__Secure-OSID") || text.includes("OSID"))) ||
        (text.includes("labs.google") && result.google);
      result.gpt =
        text.includes("chatgpt.com") &&
        (text.includes("__Secure-next-auth.session-token") || text.includes("oai-client-auth-info"));
      result.rh =
        (text.includes("runninghub.ai") || text.includes("runninghub.cn")) &&
        (text.includes("token") || text.includes("session") || text.includes("uid") || text.includes("auth"));
      result.grok =
        text.includes("grok.com") && (text.includes("sso") || text.includes("auth") || text.includes("session"));
      result.vids = result.google; // Vids 是 Google 自家服务，Google 会话在即可用（额度另记账）
    };

    const queryFile = (targetFile) => {
      if (!forceRawScan && DatabaseSync) {
        const db = new DatabaseSync(targetFile, { readOnly: true });
        try {
          const rows = db
            .prepare(
              "SELECT DISTINCT host_key, name FROM cookies WHERE host_key LIKE '%google.com%' OR host_key LIKE '%labs.google%' OR host_key LIKE '%chatgpt.com%' OR host_key LIKE '%openai.com%' OR host_key LIKE '%runninghub%' OR host_key LIKE '%grok.com%'"
            )
            .all();
          result.ok = true;
          result.google = rows.some(
            (r) => /google\.com$/i.test(r.host_key) && /^(__Secure-1PSID|SIDCC|SAPISID|SID)$/i.test(r.name)
          );
          result.flow =
            rows.some((r) => /flow\.google\.com/i.test(r.host_key) && /OSID/i.test(r.name)) ||
            (rows.some((r) => /labs\.google/i.test(r.host_key)) && result.google);
          result.gpt = rows.some(
            (r) => /chatgpt|openai/i.test(r.host_key) && /session-token|oai-client-auth-info/i.test(r.name)
          );
          result.rh = rows.some((r) => /runninghub/i.test(r.host_key) && /token|session|auth|uid/i.test(r.name));
          result.grok = rows.some((r) => /grok\.com/i.test(r.host_key) && /sso|auth|session/i.test(r.name));
          result.vids = result.google;
          return;
        } finally {
          db.close();
        }
      }
      scanRawBuffer(targetFile);
    };

    try {
      queryFile(cookieFile);
      return result;
    } catch {
      // 若文件正被运行中的 Chrome 占锁，拷贝一份只读临时副本检测后立即清理
      const tmpCopy = path.join(os.tmpdir(), `h3_ihub_ck_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.db`);
      try {
        fs.copyFileSync(cookieFile, tmpCopy);
        result.lockedFallback = true;
        queryFile(tmpCopy);
      } catch {
        try {
          if (fs.existsSync(tmpCopy)) scanRawBuffer(tmpCopy);
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main/core/identity_hub_manager.cjs:vids-auto-login", _swallowErr); }
      } finally {
        try { if (fs.existsSync(tmpCopy)) fs.unlinkSync(tmpCopy); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main/core/identity_hub_manager.cjs:vids-auto-login", _swallowErr); }
      }
      return result;
    }
  }

  /**
   * 为 Electron 主进程执行引擎（Flow 跑片 / GPT 生图 / Grok 生图）解析统一账号执行参数包。
   */
  resolveExecutionParams(platformKey, { accountId = "", profileDir = "", googleEmail = "" } = {}) {
    const pk = String(platformKey || "flow").trim().toLowerCase();
    if (!PLATFORM_KEYS.includes(pk)) {
      return { ok: false, error: `不支持的执行平台: ${pk}` };
    }

    const explicitFilter = Boolean(accountId || profileDir || googleEmail);
    let acc = null;
    if (accountId) {
      acc = this.state.accounts.find((a) => a.id === accountId || a.legacyFlowId === accountId);
    }
    if (!acc && profileDir) {
      acc = this.state.accounts.find((a) => a.legacyProfileDir && a.legacyProfileDir === profileDir);
    }
    if (!acc && googleEmail) {
      acc = this.state.accounts.find(
        (a) => a.googleEmail && a.googleEmail.toLowerCase() === String(googleEmail).trim().toLowerCase()
      );
    }
    if (!acc && explicitFilter) {
      // P0-6 修复：调用方已显式指定目标账号却未命中时，严禁静默偷换成其他账号，防止撞锁与串号扣费
      return { ok: false, error: `未匹配到指定统一账号 (${accountId || profileDir || googleEmail})` };
    }
    if (!acc) {
      const picked = this.selectBestAccountForPlatform(pk);
      if (picked) acc = this.state.accounts.find((a) => a.id === picked.id);
    }
    if (!acc) {
      return { ok: false, error: `统一账号池中暂无可用的 [${pk.toUpperCase()}] 已登录账号` };
    }
    if (acc.enabled === false) {
      return { ok: false, error: `统一账号【${acc.label || acc.id}】已停用` };
    }
    ensureAccountPlatforms(acc);
    const platState = acc.platforms && acc.platforms[pk];
    if (platState && platState.enabled === false) {
      return { ok: false, error: `统一账号【${acc.label || acc.id}】未开启 [${pk.toUpperCase()}] 通道` };
    }
    if (platState && Number(platState.cooldownUntil || 0) > Date.now()) {
      return { ok: false, error: `统一账号【${acc.label || acc.id}】的 [${pk.toUpperCase()}] 通道冷却中` };
    }

    const loc = this.resolveAccountProfileLocation(acc);
    const proxyUrl = acc.proxy && acc.proxy.mode === "custom" ? acc.proxy.url : "";

    return {
      ok: true,
      accountId: acc.id,
      label: acc.label,
      googleEmail: acc.googleEmail || "",
      platform: pk,
      userDataDir: loc.userDataDir,
      profileDir: loc.profileDir,
      isLegacyFlowProfile: loc.isLegacyFlowProfile,
      cdpPort: acc.cdpPort,
      proxyUrl,
      envOverrides: {
        H3_IDENTITY_HUB_ACCOUNT_ID: acc.id,
        H3_IDENTITY_HUB_ACCOUNT_LABEL: acc.label,
        H3_IDENTITY_HUB_PLATFORM: pk,
        H3_IDENTITY_HUB_USER_DATA_DIR: loc.userDataDir,
        H3_IDENTITY_HUB_PROFILE_DIR: loc.profileDir,
        H3_IDENTITY_HUB_CDP_PORT: String(acc.cdpPort),
        ...(proxyUrl ? { H3_IDENTITY_HUB_PROXY_URL: proxyUrl } : {}),
      },
    };
  }


  /**
   * 后台检测登录态 + 自动登录（像火狐多账户管理：不用打开沙盒一键打通）。
   * 真导航各平台判定 ready/needs_login/manual；掉登录且存了邮箱+密码(+TOTP)时后台自动填表重登，
   * 撞人机验证标 manual 等人工。凭据只经 stdin 传给本机执行器，不进 argv/日志/渲染层。
   * 串行队列：同一时间只检测一个账号，避免多开 Chrome 抢资源/触发风控。
   */
  async checkLoginState(id, { autoLogin = true, platforms = null } = {}) {
    const run = () => this._checkLoginStateOnce(id, { autoLogin, platforms });
    const task = this._loginCheckQueue.then(run, run);
    this._loginCheckQueue = task.catch((_swallowErr) => { __swallow("identity_hub_manager.cjs:loginCheckQueue", _swallowErr); });
    return task;
  }

  async checkAllLoginStates({ autoLogin = true } = {}) {
    const results = [];
    for (const acc of [...this.state.accounts]) {
      if (!acc.enabled) continue;
      results.push(await this.checkLoginState(acc.id, { autoLogin }));
    }
    return { ok: true, results };
  }

  _checkLoginStateOnce(id, { autoLogin = true, platforms = null } = {}) {
    const acc = this.state.accounts.find((a) => a.id === id);
    if (!acc) return Promise.resolve({ ok: false, error: "账号不存在" });
    if (this._loginChecking.has(id)) return Promise.resolve({ ok: false, error: "该账号正在检测登录，请稍等" });
    const rt = this.runtimeProcs.get(id);
    if (rt && rt.manualSession && rt.proc && !rt.proc.killed) {
      return Promise.resolve({ ok: false, error: "该账号沙盒窗口正开着，请先关掉窗口再后台检测" });
    }
    ensureAccountPlatforms(acc);
    const loc = this.resolveAccountProfileLocation(acc);
    const script = path.join(this.workflowRootDir, "core", "account_login_runner.py");
    if (!fs.existsSync(script)) {
      return Promise.resolve({ ok: false, error: "缺少 core/account_login_runner.py，请用完整升级包覆盖" });
    }
    const wanted = (Array.isArray(platforms) && platforms.length ? platforms : PLATFORM_KEYS)
      .filter((k) => PLATFORM_KEYS.includes(k) && acc.platforms[k] && acc.platforms[k].enabled);
    const chromeExe = (loc.browserExe && isAllowedBrowserExe(loc.browserExe) && fs.existsSync(loc.browserExe) ? loc.browserExe : "") || this._resolveChromeExe();
    const args = [
      script,
      "--user-data-dir", loc.userDataDir,
      "--profile-dir", loc.profileDir || "Default",
      "--port", String(acc.cdpPort),
      "--browser", loc.browserType || "chrome",
      "--platforms", wanted.join(","),
      "--auto-login", autoLogin && acc.autoLogin !== false ? "1" : "0",
    ];
    if (chromeExe) args.push("--browser-exe", chromeExe);
    const creds = {
      email: acc.googleEmail || "",
      password: this._decryptPassword(acc.passwordEnc || ""),
      totpSecret: this._decryptSecret(acc.totpSecretEnc || ""),
    };
    this._loginChecking.add(id);
    return new Promise((resolve) => {
      let out = "";
      let err = "";
      let settled = false;
      const finish = (val) => {
        if (settled) return;
        settled = true;
        this._loginChecking.delete(id);
        resolve(val);
      };
      let child;
      try {
        child = spawn(this.pythonCmd, args, {
          cwd: this.workflowRootDir,
          windowsHide: true,
          env: {
            ...process.env,
            ...(this.execToken ? { H3_WORKBENCH_EXEC_TOKEN: this.execToken } : {}),
            ...(acc.proxy && acc.proxy.mode === "custom" && acc.proxy.url ? { H3_IDENTITY_HUB_PROXY: acc.proxy.url } : {}),
            PYTHONIOENCODING: "utf-8",
            PYTHONUNBUFFERED: "1",
          },
        });
      } catch (e) {
        return finish({ ok: false, error: `启动登录检测失败：${e.message}` });
      }
      const timer = setTimeout(() => {
        try { child.kill(); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main/core/identity_hub_manager.cjs:vids-auto-login", _swallowErr); }
        finish({ ok: false, error: "登录检测超时（240 秒），请稍后重试或打开沙盒手动确认" });
      }, 240000);
      child.stdout.on("data", (c) => { out += c.toString("utf8"); });
      child.stderr.on("data", (c) => { err += c.toString("utf8"); });
      child.on("error", (e) => { clearTimeout(timer); finish({ ok: false, error: `登录检测启动失败：${e.message}` }); });
      child.on("close", () => {
        clearTimeout(timer);
        const m = out.match(/ACCOUNT_LOGIN_RESULT_JSON:(\{.*\})/);
        if (!m) {
          const tail = `${err}\n${out}`.split(/\r?\n/).filter(Boolean).slice(-3).join(" | ").slice(-260);
          return finish({ ok: false, error: tail || "登录检测没有返回结果" });
        }
        let res;
        try { res = JSON.parse(m[1]); } catch { return finish({ ok: false, error: "登录检测结果解析失败" }); }
        const now = Date.now();
        const plat = (res && res.platforms) || {};
        for (const key of Object.keys(plat)) {
          if (!PLATFORM_KEYS.includes(key)) continue;
          const st = plat[key] && plat[key].state;
          const p = acc.platforms[key] || createEmptyPlatformState(key);
          p.lastCheckedAt = now;
          p.loginReason = String((plat[key] && plat[key].reason) || "").slice(0, 160);
          if (st === "ready") {
            p.bound = true;
            p.enabled = true;
            p.cooldownUntil = 0;
            p.cooldownReason = "";
            if (p.status !== "quota") p.status = "ready";
          } else if (st === "needs_login" || st === "manual") {
            // 真导航确诊未登录：绿灯熄灭（修旧巡检只置 true 不置 false）
            p.bound = false;
            p.status = "needs_login";
          }
          acc.platforms[key] = p;
        }
        acc.lastLoginCheckAt = now;
        acc.lastLoginResult = {
          google: res.google || null,
          platforms: plat,
        };
        this._saveStore();
        finish({ ok: true, result: res, account: this._decorateAccount(acc) });
      });
      try {
        child.stdin.write(JSON.stringify(creds) + "\n");
        child.stdin.end();
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main/core/identity_hub_manager.cjs:vids-auto-login", _swallowErr); }
    });
  }

  /**
   * 巡检沙盒内各平台开通状态（离线只读 Cookies 检测 + 在线 CDP 标签页域名检测）。
   */
  async probeAccountPlatforms(id) {
    const acc = this.state.accounts.find((a) => a.id === id);
    if (!acc) return { ok: false, error: "账号不存在" };

    const loc = this.resolveAccountProfileLocation(acc);
    const cookieProbe = this._probeProfileCookiesReadOnly(loc.userDataDir, loc.profileDir);
    const targets = await this._fetchCdpTargets(acc.cdpPort);
    const urls = targets.map((t) => String(t.url || "").toLowerCase());
    const now = Date.now();
    const detected = [];

    ensureAccountPlatforms(acc);
    const matchRules = {
      flow: /labs\.google|aisandbox|flow/,
      vids: /docs\.google\.com\/videos/,
      gpt: /chatgpt\.com|chat\.openai\.com/,
      rh: /runninghub\.ai|runninghub\.cn/,
      grok: /grok\.com|x\.com\/i\/grok/,
    };

    for (const key of PLATFORM_KEYS) {
      const p = acc.platforms[key] || createEmptyPlatformState(key);
      const hitOnline = urls.some((u) => matchRules[key].test(u));
      const hitCookie = Boolean(cookieProbe.ok && cookieProbe[key]);
      if (hitOnline || hitCookie) {
        p.bound = true;
        p.enabled = true;
        // 用户手动点「巡检」且已检测到有效登录态时，解除旧的登录过期/超时冷却锁，立刻恢复绿灯
        p.cooldownUntil = 0;
        p.cooldownReason = "";
        p.status = "ready";
        detected.push(key);
      }
      p.lastCheckedAt = now;
      acc.platforms[key] = p;
    }

    this._saveStore();
    return {
      ok: true,
      cdpOnline: targets.length > 0,
      cookieProbeOk: cookieProbe.ok,
      profileLocation: loc,
      detectedPlatforms: detected,
      account: this._decorateAccount(acc),
    };
  }

  /**
   * 只读镜像导入正式版老账号清单（绝不写入正式版 pro_accounts_meta.json，也不抢正式版 Chrome 锁）。
   */
  importFromLegacyReadOnly(customLegacyPath = "") {
    const targetFile = customLegacyPath || this.legacyProMetaFile;
    if (!targetFile || !fs.existsSync(targetFile)) {
      return { ok: false, error: "未找到正式版账号配置文件，可直接新建沙盒账号测试" };
    }

    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(targetFile, "utf8").replace(/^\uFEFF/, ""));
    } catch (e) {
      return { ok: false, error: `读取正式版配置失败: ${e.message}` };
    }

    const existingEmails = new Set(
      this.state.accounts.map((a) => String(a.googleEmail || "").trim().toLowerCase()).filter(Boolean)
    );
    const existingLabels = new Set(this.state.accounts.map((a) => String(a.label || "").trim()));
    let importedCount = 0;

    // 1. 导入老 Flow 账号 -> 升级为 🌐 Google 全能号（Flow 默认已开通，GPT/RH 一键补登）
    const flowAccounts = Array.isArray(raw.flowAccounts) ? raw.flowAccounts : [];
    for (const fa of flowAccounts) {
      const email = String(fa.email || fa.googleEmail || "").trim();
      const label = String(fa.note || fa.name || email || "老 Flow 账号").trim();
      if ((email && existingEmails.has(email.toLowerCase())) || existingLabels.has(label)) continue;

      const created = this.createAccount({
        type: "google_hub",
        label,
        googleEmail: email,
        note: "从正式版只读镜像导入（沙盒独立副本）",
      });
      if (created.ok) {
        const acc = this.state.accounts.find((x) => x.id === created.account.id);
        acc.importedFromLegacy = true;
        acc.platforms.flow.bound = true;
        acc.platforms.flow.enabled = true;
        acc.platforms.flow.status = "ready";
        acc.platforms.flow.tier = String(fa.tier || fa.accTier || "");
        const parsedFlowCredits = parseOptionalNumber(fa.credits);
        if (parsedFlowCredits !== null) acc.platforms.flow.quota = parsedFlowCredits;
        if (email) existingEmails.add(email.toLowerCase());
        existingLabels.add(label);
        importedCount++;
      }
    }

    // 2. 导入老 RH 独立席位 -> 归类为 🎯 RH 独立小号
    const webSeats = Array.isArray(raw.webSeats) ? raw.webSeats : [];
    for (const ws of webSeats) {
      const label = String(ws.note || ws.name || ws.profileDir || "老 RH 席位").trim();
      if (existingLabels.has(label)) continue;

      const created = this.createAccount({
        type: "single_platform",
        singlePlatform: "rh",
        label,
        note: "从正式版 RH 席位只读镜像导入（沙盒独立副本）",
      });
      if (created.ok) {
        const acc = this.state.accounts.find((x) => x.id === created.account.id);
        acc.importedFromLegacy = true;
        if (ws.profileDir) acc.legacyProfileDir = String(ws.profileDir).trim();
        acc.platforms.rh.bound = true;
        acc.platforms.rh.enabled = true;
        acc.platforms.rh.status = "ready";
        const parsedWsCoins = parseOptionalNumber(ws.coins);
        if (parsedWsCoins !== null) acc.platforms.rh.quota = parsedWsCoins;
        existingLabels.add(label);
        importedCount++;
      }
    }

    this._saveStore();
    return {
      ok: true,
      importedCount,
      total: this.state.accounts.length,
    };
  }
}

module.exports = {
  IdentityHubManager,
  SUPPORTED_PLATFORMS,
  PLATFORM_KEYS,
  ensureAccountPlatforms,
  vidsQuotaState,
  vidsCanAfford,
  defaultVidsLimit,
  SANDBOX_PORT_START,
  SANDBOX_PORT_END,
};
