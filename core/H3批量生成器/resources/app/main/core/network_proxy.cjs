"use strict";
const { swallow: __swallow } = require("./swallow.cjs");

/**
 * 独立网络代理引擎 (main/core/network_proxy.cjs)
 * - 支持 HTTP / HTTPS / SOCKS5 无密码代理，不跟随系统代理
 * - 基于 Electron 原生 session.setProxy + net.fetch 实现，零第三方依赖
 * - 自动绕过 127.0.0.1 / localhost 本地网关（Colab 18188 / Flow 18923 / 本地媒体服务）
 * - 同步设置 HTTP_PROXY / HTTPS_PROXY / ALL_PROXY / NO_PROXY 供 Python 执行器继承
 */

const VALID_TYPES = ["http", "https", "socks5"];
const DEFAULT_PROXY_CONFIG = Object.freeze({
  enabled: false,
  type: "socks5",
  host: "127.0.0.1",
  port: 7890,
});

const _nativeFetch = typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : null;
let _activeConfig = { ...DEFAULT_PROXY_CONFIG };
let _activeElectronNet = null;
let _fetchWrapped = false;

function normalizeProxyConfig(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const rawType = String(src.type || DEFAULT_PROXY_CONFIG.type).trim().toLowerCase();
  const type = VALID_TYPES.includes(rawType) ? rawType : DEFAULT_PROXY_CONFIG.type;
  let host = String(src.host || DEFAULT_PROXY_CONFIG.host).trim();
  host = host.replace(/^(https?|socks5h?):\/\//i, "").replace(/\/.*$/, "").replace(/:\d+$/, "").trim();
  if (!host) host = DEFAULT_PROXY_CONFIG.host;
  const portNum = Math.round(Number(src.port));
  const port = Number.isFinite(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : DEFAULT_PROXY_CONFIG.port;
  return {
    enabled: Boolean(src.enabled),
    type,
    host,
    port,
  };
}

function buildProxyUrl(cfg) {
  const norm = normalizeProxyConfig(cfg);
  return `${norm.type}://${norm.host}:${norm.port}`;
}

function shouldBypassProxy(input) {
  let urlStr = "";
  if (typeof input === "string") urlStr = input;
  else if (input && typeof input.url === "string") urlStr = input.url;
  else if (input && typeof input.href === "string") urlStr = input.href;
  if (!urlStr) return true;
  if (/^(file|data|blob|about|chrome|devtools):/i.test(urlStr)) return true;
  try {
    const u = new URL(urlStr);
    const h = String(u.hostname || "").toLowerCase();
    if (h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]" || h === "0.0.0.0") {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

function ensureGlobalFetchWrapped() {
  if (_fetchWrapped || !_nativeFetch) return;
  _fetchWrapped = true;
  globalThis.fetch = function h3ProxyAwareFetch(input, init) {
    if (
      _activeConfig.enabled &&
      _activeElectronNet &&
      typeof _activeElectronNet.fetch === "function" &&
      !shouldBypassProxy(input)
    ) {
      return _activeElectronNet.fetch(input, init);
    }
    return _nativeFetch(input, init);
  };
}

async function applyCustomProxyConfig(rawCfg, { electronSession = null, electronNet = null } = {}) {
  const cfg = normalizeProxyConfig(rawCfg);
  _activeConfig = cfg;
  if (electronNet) _activeElectronNet = electronNet;
  ensureGlobalFetchWrapped();

  const proxyUrl = buildProxyUrl(cfg);
  if (cfg.enabled) {
    process.env.HTTP_PROXY = proxyUrl;
    process.env.HTTPS_PROXY = proxyUrl;
    process.env.ALL_PROXY = proxyUrl;
    process.env.NO_PROXY = "127.0.0.1,localhost,::1";
    if (electronSession && typeof electronSession.setProxy === "function") {
      await electronSession.setProxy({
        proxyRules: proxyUrl,
        proxyBypassRules: "localhost,127.0.0.1,::1,<local>",
      });
    }
  } else {
    delete process.env.HTTP_PROXY;
    delete process.env.HTTPS_PROXY;
    delete process.env.ALL_PROXY;
    delete process.env.NO_PROXY;
    if (electronSession && typeof electronSession.setProxy === "function") {
      await electronSession.setProxy({ mode: "direct" });
    }
  }
  return { ...cfg, proxyUrl };
}

async function testCustomProxyConfig(rawCfg, { electronSession = null, electronNet = null, restoreCfg = null } = {}) {
  const testCfg = normalizeProxyConfig({ ...rawCfg, enabled: true });
  const prevCfg = restoreCfg ? normalizeProxyConfig(restoreCfg) : { ..._activeConfig };
  const proxyUrl = buildProxyUrl(testCfg);
  const startMs = Date.now();
  try {
    await applyCustomProxyConfig(testCfg, { electronSession, electronNet });
    const resp = await globalThis.fetch("https://www.runninghub.ai/api/storage/getCredentials", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(10000),
    });
    const latencyMs = Math.max(1, Date.now() - startMs);
    const ok = resp.status >= 200 && resp.status < 500;
    return {
      ok,
      latencyMs,
      status: resp.status,
      proxyUrl,
      detail: ok
        ? `代理连通正常 (${proxyUrl} · 延迟 ${latencyMs}ms)`
        : `代理返回异常 HTTP ${resp.status} (${proxyUrl})`,
    };
  } catch (err) {
    const latencyMs = Math.max(1, Date.now() - startMs);
    return {
      ok: false,
      latencyMs,
      proxyUrl,
      error: `无法通过 ${proxyUrl} 连接 RunningHub：${err && err.message ? err.message : String(err)}`,
    };
  } finally {
    try {
      await applyCustomProxyConfig(prevCfg, { electronSession, electronNet });
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("network_proxy.cjs:testCustomProxyConfig", _swallowErr); }
  }
}

function getActiveProxyConfig() {
  return { ..._activeConfig };
}

module.exports = {
  DEFAULT_PROXY_CONFIG,
  VALID_TYPES,
  normalizeProxyConfig,
  buildProxyUrl,
  shouldBypassProxy,
  applyCustomProxyConfig,
  testCustomProxyConfig,
  getActiveProxyConfig,
};
