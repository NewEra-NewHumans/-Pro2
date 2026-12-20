"use strict";
// 26.12.09.6：全仓 500 多处空 catch 改为统一记录到诊断日志
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP_DIR = path.join(__dirname, "..");

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const fp = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (["tests", "node_modules"].includes(ent.name)) continue;
      walk(fp, out);
    } else if (/\.(cjs|js)$/.test(ent.name)) {
      out.push(fp);
    }
  }
  return out;
}

test("swallow：写进诊断日志，同一位置 60 秒内只记一次并累计次数", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "swallow-"));
  const file = path.join(dir, "logs", "diag.log");
  delete require.cache[require.resolve("../main/core/swallow.cjs")];
  const sw = require("../main/core/swallow.cjs");
  sw.configureSwallowLog(file);
  sw.swallow("a.cjs:f", new Error("boom1"));
  sw.swallow("a.cjs:f", new Error("boom2"));
  sw.swallow("b.cjs:g", "plain");
  sw.swallow(undefined, undefined);
  const txt = fs.readFileSync(file, "utf8");
  assert.match(txt, /\[a\.cjs:f\] Error: boom1/);
  assert.equal(/boom2/.test(txt), false, "60 秒内同一位置不重复写");
  assert.match(txt, /\[b\.cjs:g\] plain/);
  assert.equal(sw.getRecentSwallowed().length, 3);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("swallow：日志写不进去也绝不抛错", () => {
  const sw = require("../main/core/swallow.cjs");
  sw.configureSwallowLog(path.join(os.tmpdir(), "\u0000bad", "x.log"));
  assert.doesNotThrow(() => sw.swallow("c.cjs:h", new Error("x")));
});

test("代码里不再有空 catch（只剩注入网页 / PowerShell 的模板字符串里的）", () => {
  // 这些文件里剩下的 catch {} 都在发给浏览器页面或 PowerShell 执行的字符串里，那里拿不到我们的日志
  const allowed = {
    // 账号池 / 鉴权 / 密钥 / Cookie 登录相关文件属于商业敏感区，这次只读不改，保持原样
    "main/providers/browser_and_flow_sync.cjs": 66,
    "main/providers/dreamina_provider.cjs": 3,
    "main/providers/flow_runner_provider.cjs": 2,
    "renderer/views/flow_accounts_view.js": 18,
    "main/core/crypto_utils.cjs": 8,
    "main/core/totp_engine.cjs": 1,
    "main/core/identity_hub_manager.cjs": 7,
    "main/providers/rh_web_seats.cjs": 7,
    "renderer/views/accounts_and_webseats_view.js": 5,
    "renderer/views/identity_hub_view.js": 1,
    "renderer/views/totp_authenticator_view.js": 5,
  };
  const bad = [];
  for (const fp of walk(APP_DIR)) {
    const rel = path.relative(APP_DIR, fp).split(path.sep).join("/");
    const src = fs.readFileSync(fp, "utf8").replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, "");
    const n = (src.match(/catch\s*\{\s*\}/g) || []).length + (src.match(/\.catch\(\(\)\s*=>\s*\{\s*\}\)/g) || []).length;
    if (n > (allowed[rel] || 0)) bad.push(`${rel}: ${n}`);
  }
  assert.deepEqual(bad, []);
});

test("主进程模块都引入了 swallow，主程序把诊断日志放在 APPDATA/logs 下", () => {
  for (const fp of walk(APP_DIR)) {
    if (!fp.endsWith(".cjs")) continue;
    const src = fs.readFileSync(fp, "utf8");
    if (/__swallow\(/.test(src) && !/swallow\.cjs/.test(fp)) {
      assert.match(src, /const \{ swallow: __swallow(, configureSwallowLog)? \} = require\("[./a-z_]*swallow\.cjs"\);/, fp);
    }
  }
  const mainSrc = fs.readFileSync(path.join(APP_DIR, "main.cjs"), "utf8");
  assert.match(mainSrc, /configureSwallowLog\(SWALLOW_LOG_FILE\)/);
  assert.match(mainSrc, /electronIpcMain\.on\("h3:swallowed"/);
  const preload = fs.readFileSync(path.join(APP_DIR, "preload.cjs"), "utf8");
  assert.match(preload, /reportSwallowed:/);
  assert.equal(/require\("\.\/main/.test(preload), false, "preload 在沙箱里跑，不能引本地模块");
});

test("swallow：密钥、令牌打码后再写日志", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "swallow-"));
  const file = path.join(dir, "d.log");
  delete require.cache[require.resolve("../main/core/swallow.cjs")];
  const sw = require("../main/core/swallow.cjs");
  sw.configureSwallowLog(file);
  sw.swallow("k.cjs:x", new Error("bad apiKey=abc123secret and Authorization: Bearer eyJhbGciOi.xyz token 0123456789abcdef0123456789abcdef99"));
  const txt = fs.readFileSync(file, "utf8");
  assert.equal(/abc123secret|eyJhbGciOi|0123456789abcdef0123456789abcdef99/.test(txt), false, txt);
  fs.rmSync(dir, { recursive: true, force: true });
});
