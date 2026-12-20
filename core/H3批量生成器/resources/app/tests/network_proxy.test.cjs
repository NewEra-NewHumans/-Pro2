"use strict";

/**
 * 独立代理引擎 (main/core/network_proxy.cjs) 无头单元测试 + UI/IPC 契约校验
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const APP_DIR = path.resolve(__dirname, "..");
const proxyMod = require(path.join(APP_DIR, "main", "core", "network_proxy.cjs"));

(async () => {
  // 1. 参数规范化与防呆清洗
  const n1 = proxyMod.normalizeProxyConfig({ enabled: true, type: "SOCKS5", host: "socks5://127.0.0.1:7890/", port: "7890" });
  assert.deepEqual(n1, { enabled: true, type: "socks5", host: "127.0.0.1", port: 7890 });
  assert.equal(proxyMod.buildProxyUrl(n1), "socks5://127.0.0.1:7890");

  const n2 = proxyMod.normalizeProxyConfig({ enabled: false, type: "invalid", host: "", port: 99999 });
  assert.deepEqual(n2, { enabled: false, type: "socks5", host: "127.0.0.1", port: 7890 });

  const n3 = proxyMod.normalizeProxyConfig({ enabled: true, type: "http", host: "192.168.1.10", port: 10809 });
  assert.equal(proxyMod.buildProxyUrl(n3), "http://192.168.1.10:10809");

  // 2. 本地回环地址必须绕过代理（保护 Colab 18188 / Flow 18923 / 本地媒体服务）
  assert.equal(proxyMod.shouldBypassProxy("http://127.0.0.1:18188/task/openapi/create"), true);
  assert.equal(proxyMod.shouldBypassProxy("http://localhost:18923/health"), true);
  assert.equal(proxyMod.shouldBypassProxy("file:///E:/test.png"), true);
  assert.equal(proxyMod.shouldBypassProxy("https://www.runninghub.ai/api/storage/getCredentials"), false);
  assert.equal(proxyMod.shouldBypassProxy("https://generativelanguage.googleapis.com/v1beta/models"), false);

  // 3. 应用代理与恢复直连（模拟 Electron session + net.fetch）
  const setProxyCalls = [];
  const netFetchCalls = [];
  const mockSession = {
    async setProxy(opts) {
      setProxyCalls.push(opts);
    },
  };
  const mockNet = {
    async fetch(url) {
      netFetchCalls.push(String(url));
      return { ok: true, status: 200 };
    },
  };

  await proxyMod.applyCustomProxyConfig(
    { enabled: true, type: "socks5", host: "127.0.0.1", port: 7890 },
    { electronSession: mockSession, electronNet: mockNet }
  );
  assert.equal(process.env.HTTP_PROXY, "socks5://127.0.0.1:7890");
  assert.equal(process.env.HTTPS_PROXY, "socks5://127.0.0.1:7890");
  assert.equal(process.env.ALL_PROXY, "socks5://127.0.0.1:7890");
  assert.equal(setProxyCalls[0].proxyRules, "socks5://127.0.0.1:7890");

  // 外部域名走 electronNet.fetch
  const r = await globalThis.fetch("https://www.runninghub.ai/api/storage/getCredentials");
  assert.equal(r.status, 200);
  assert.equal(netFetchCalls.length, 1);

  // 关闭代理恢复直连
  await proxyMod.applyCustomProxyConfig(
    { enabled: false, type: "socks5", host: "127.0.0.1", port: 7890 },
    { electronSession: mockSession, electronNet: mockNet }
  );
  assert.equal(process.env.HTTP_PROXY, undefined);
  assert.equal(process.env.HTTPS_PROXY, undefined);
  assert.equal(setProxyCalls[1].mode, "direct");

  // 4. UI 与 IPC 契约检查
  const htmlSrc = fs.readFileSync(path.join(APP_DIR, "index.html"), "utf8");
  assert.ok(htmlSrc.includes('id="uxSecProxy"'), "index.html 缺少独立代理设置卡片 #uxSecProxy");
  assert.ok(htmlSrc.includes('id="cfgProxyType"') && htmlSrc.includes('id="cfgProxyHost"') && htmlSrc.includes('id="cfgProxyPort"'), "缺少代理类型/主机/端口输入框");
  assert.ok(htmlSrc.includes('onclick="saveNetworkProxySettings()"') && htmlSrc.includes('onclick="testNetworkProxySettings()"'), "缺少保存或连通测试按钮");

  console.log("PASS: network_proxy.test.cjs (all checks passed)");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
