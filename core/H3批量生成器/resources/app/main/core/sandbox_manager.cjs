"use strict";
const { swallow: __swallow } = require("./swallow.cjs");

/**
 * 企业级浏览器沙盒与端口频段管家（main/core/sandbox_manager.cjs）
 * - 单一真相配置：与 Python `core/sandbox_registry.py` 共读 `port_bands.json`，
 *   保证所有引擎端口频段 100% 物理隔离、永不侵占 9222 备用浏览器端口。
 * - 无损向下兼容：自动识别旧版 `.runtime/flow_profiles/` 与 `.runtime/dreamina_profiles/` 已有登录态。
 */

const fs = require("node:fs");
const path = require("node:path");

const PORT_BANDS_PATH = path.join(__dirname, "port_bands.json");

const DEFAULT_PORT_BANDS = {
  fallback_browser_port: 9222,
  bands: {
    flow: { start: 21000, end: 21999, label: "Google Flow" },
    dreamina: { start: 22000, end: 22999, label: "Dreamina" },
    gpt: { start: 23000, end: 23999, label: "ChatGPT" },
    grok: { start: 24000, end: 24999, label: "Grok" },
  },
};

function loadPortBands() {
  try {
    if (fs.existsSync(PORT_BANDS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(PORT_BANDS_PATH, "utf8"));
      if (parsed && parsed.bands) return parsed;
    }
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("sandbox_manager.cjs:loadPortBands", _swallowErr); }
  return DEFAULT_PORT_BANDS;
}

function stableHash31(str) {
  const s = String(str || "");
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (Math.imul(h, 31) + s.charCodeAt(i)) & 0x7fffffff;
  }
  return h;
}

function sanitizeAccountSlug(raw) {
  return String(raw || "default")
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "") || "default";
}

/**
 * 为指定引擎与账号分配该引擎专属频段内的确定性 CDP 端口（永不返回 9222）。
 */
function allocateAccountPort(engine, accountId = "default", browserType = "chrome", usedPorts = null) {
  const cfg = loadPortBands();
  const eng = String(engine || "").trim().toLowerCase();
  const band = (cfg.bands && cfg.bands[eng]) || { start: 25000, end: 25999 };
  const start = Number(band.start);
  const span = Math.max(1, Number(band.end) - start);
  const fallbackPort = Number(cfg.fallback_browser_port || 9222);
  const key = `${eng}::${String(browserType || "chrome").trim().toLowerCase()}::${String(accountId || "default").trim()}`;
  const h = stableHash31(key);
  let offset = h % span;
  const usedSet = usedPorts instanceof Set ? usedPorts : Array.isArray(usedPorts) ? new Set(usedPorts) : null;
  for (let probe = 0; probe < span; probe++) {
    const port = start + 1 + ((offset + probe) % span);
    if (port === fallbackPort) continue;
    if (!usedSet || !usedSet.has(port)) return port;
  }
  let port = start + 1 + offset;
  if (port === fallbackPort) port += 1;
  return port;
}

function getFallbackBrowserPort() {
  const cfg = loadPortBands();
  return Number(cfg.fallback_browser_port || 9222);
}

/**
 * 获取统一沙盒目录 `.runtime/browser_sandboxes/<engine>/<browser>_<account>/`。
 * 对 flow / dreamina 自动检测旧版目录 `.runtime/flow_profiles/` / `.runtime/dreamina_profiles/`，
 * 若旧目录已存在登录态则无损复用，绝不强迫用户重新扫码登录。
 */
function getSandboxUserDataDir(workflowRootDir, engine, accountId = "default", browserType = "chrome", { ensureDir = true } = {}) {
  const root = String(workflowRootDir || process.cwd());
  const eng = String(engine || "misc").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_");
  const bt = String(browserType || "chrome").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "_");
  const slug = sanitizeAccountSlug(accountId);

  if (eng === "flow") {
    const legacy = path.join(root, ".runtime", "flow_profiles", `${bt}_${slug}`);
    if (fs.existsSync(legacy)) return legacy;
  } else if (eng === "dreamina") {
    const legacy = path.join(root, ".runtime", "dreamina_profiles", `${bt}_${slug}`);
    if (fs.existsSync(legacy)) return legacy;
  }

  const sandboxDir = path.join(root, ".runtime", "browser_sandboxes", eng, `${bt}_${slug}`);
  if (ensureDir) {
    try {
      fs.mkdirSync(sandboxDir, { recursive: true });
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("sandbox_manager.cjs:getSandboxUserDataDir", _swallowErr); }
  }
  return sandboxDir;
}

function hasInitializedSandbox(workflowRootDir, engine, accountId = "default", browserType = "chrome") {
  const dir = getSandboxUserDataDir(workflowRootDir, engine, accountId, browserType, { ensureDir: false });
  try {
    return fs.existsSync(dir) && fs.existsSync(path.join(dir, "Local State"));
  } catch {
    return false;
  }
}

function _getRegistryFile(workflowRootDir) {
  return path.join(String(workflowRootDir || process.cwd()), ".runtime", "browser_sandboxes", "active_procs.json");
}

function registerSandboxProc(workflowRootDir, entry = {}) {
  const regFile = _getRegistryFile(workflowRootDir);
  try {
    fs.mkdirSync(path.dirname(regFile), { recursive: true });
    let data = {};
    if (fs.existsSync(regFile)) {
      try {
        data = JSON.parse(fs.readFileSync(regFile, "utf8")) || {};
      } catch {
        data = {};
      }
    }
    const key = `${entry.engine || "misc"}::${entry.accountId || "default"}`;
    data[key] = {
      ...entry,
      updatedAt: Date.now(),
    };
    const tmp = `${regFile}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2, 8)}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmp, regFile);
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("sandbox_manager.cjs:registerSandboxProc", _swallowErr); }
}

function unregisterSandboxProc(workflowRootDir, engine, accountId = "default") {
  const regFile = _getRegistryFile(workflowRootDir);
  try {
    if (!fs.existsSync(regFile)) return;
    const data = JSON.parse(fs.readFileSync(regFile, "utf8")) || {};
    const key = `${engine || "misc"}::${accountId || "default"}`;
    if (key in data) {
      delete data[key];
      const tmp = `${regFile}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
      fs.renameSync(tmp, regFile);
    }
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("sandbox_manager.cjs:unregisterSandboxProc", _swallowErr); }
}

module.exports = {
  PORT_BANDS_PATH,
  loadPortBands,
  stableHash31,
  sanitizeAccountSlug,
  allocateAccountPort,
  getFallbackBrowserPort,
  getSandboxUserDataDir,
  hasInitializedSandbox,
  registerSandboxProc,
  unregisterSandboxProc,
};
