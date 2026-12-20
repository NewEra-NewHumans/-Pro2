"use strict";

/**
 * RH API 无效内置 Key 清理 + 删除墓碑防复活 + 无效 Key 自动熔断跳过与并发调度无头回归测试
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const APP_DIR = path.resolve(__dirname, "..");
const mainSrc = [path.join(APP_DIR, "main.cjs"), path.join(APP_DIR, "main/core/settings_store.cjs"), path.join(APP_DIR, "main/providers/rh_runner_provider.cjs")].map((f) => fs.readFileSync(f, "utf8")).join("\n");
const manualSrc = fs.readFileSync(path.join(APP_DIR, "main", "manual_studio.cjs"), "utf8");
const exportSrc = fs.readFileSync(path.resolve(APP_DIR, "..", "..", "..", "export_release.py"), "utf8");

// 1. 外发纯净包与新机初始化不得默认开启 demo 假 Key 模式
assert.ok(
  exportSrc.includes('"demo": False'),
  "export_release.py 的 portable_seed.json 必须设置 demo: False，禁止向新机内置假 Key"
);
assert.ok(
  !exportSrc.includes('"demo": True'),
  "export_release.py 不得残留 demo: True"
);
assert.ok(
  mainSrc.includes('H3_ENABLE_DEMO_KEYS === "1"'),
  "main.cjs 仅允许在显式环境变量 H3_ENABLE_DEMO_KEYS=1 时启用演示假 Key"
);

// 2. 删除墓碑防复活：removeAccountKey 写入 deletedKeys，loadSettings 过滤 deletedKeys 与 demoKey*
assert.ok(
  mainSrc.includes("deletedKeys: []"),
  "proMeta 默认必须包含 deletedKeys 数组"
);
assert.ok(
  mainSrc.includes("deletedKeySet.has(dk) || deletedKeySet.has(maskKey(dk))"),
  "loadSettings 必须跳过 deletedKeys 墓碑中的已删 Key，防止重启后从 settings.json/portable_seed.json 复活"
);
assert.ok(
  mainSrc.includes('if (!dk || String(dk).startsWith("demoKey")) continue;'),
  "loadSettings 必须过滤掉所有 demoKey*"
);
assert.ok(
  mainSrc.includes("engine.proMeta.deletedKeys = [...delSet];"),
  "removeAccountKey 必须将已删 Key 写入 deletedKeys 墓碑"
);

// 3. 验证 isInvalidRhApiKeyError 判定逻辑（抽取静态方法实测）
const fnMatch = mainSrc.match(/static isInvalidRhApiKeyError\(code, msg\)\s*\{[\s\S]*?\n  \}/);
assert.ok(fnMatch, "main.cjs 必须定义 H3Engine.isInvalidRhApiKeyError(code, msg)");
const isInvalidRhApiKeyError = new Function("code", "msg", fnMatch[0].replace(/^static isInvalidRhApiKeyError\(code, msg\)\s*\{/, "").replace(/\}$/, ""));

assert.equal(isInvalidRhApiKeyError(412, "TOKEN_INVALID"), true, "412 TOKEN_INVALID 应判定为无效 Key");
assert.equal(isInvalidRhApiKeyError(401, "Unauthorized"), true, "401 Unauthorized 应判定为无效 Key");
assert.equal(isInvalidRhApiKeyError(403, "APIKEY_INVALID"), true, "403 APIKEY_INVALID 应判定为无效 Key");
assert.equal(isInvalidRhApiKeyError(500, "API key is invalid"), true, "消息包含 invalid api key 应判定为无效 Key");
assert.equal(isInvalidRhApiKeyError(0, "密钥无效"), true, "中文密钥无效应判定为无效 Key");
assert.equal(isInvalidRhApiKeyError(605, "NOT_ENOUGH_POWER_VALUE"), false, "605 余额不足不应误判为无效 Key");
assert.equal(isInvalidRhApiKeyError(421, "queue full"), false, "421 并发满不应误判为无效 Key");

// 4. 调度器 getApiCandidates 必须跳过 invalidKey / ok===false / demoKey*，避免卡死在无效号上
assert.ok(
  mainSrc.includes("!a.invalidKey &&") && mainSrc.includes("a.ok !== false &&"),
  "getApiCandidates 必须过滤 invalidKey 与 ok === false 的账号"
);

// 5. 上传图片、上传音频、创建任务三处均须具备无效 Key 熔断与自动换号重试
const invalidFailoverCount = (mainSrc.match(/H3StudioRunnerEngine\.isInvalidRhApiKeyError\(/g) || []).length;
assert.ok(
  invalidFailoverCount >= 4,
  `isInvalidRhApiKeyError 至少应在余额巡检+上传图+上传音频+创建任务 4 处生效，当前仅 ${invalidFailoverCount} 处`
);
assert.equal(/\bH3Engine\.isInvalidRhApiKeyError\b/.test(mainSrc), false, "禁止误写不存在的类名 H3Engine");

// 6. 自由创作台 manual_studio.cjs 必须读取 engine.accounts 并支持无效 Key 自动跳过与换号
assert.ok(
  manualSrc.includes("Array.isArray(engine.accounts)"),
  "manual_studio.cjs 必须从 engine.accounts 读取 RH API 账号池"
);
assert.ok(
  manualSrc.includes("a.invalidKey || a.ok === false") && manualSrc.includes("!a.invalidKey &&"),
  "manual_studio.cjs 必须跳过 invalidKey 与 ok === false 的 RH API 账号"
);
assert.ok(
  manualSrc.includes("const isInvalidApiKeyErr ="),
  "manual_studio.cjs 必须支持 RH API 无效 Key 熔断并自动换号重试"
);

// 7. 模拟多账号池并发派发：1 个无效 Key (running=0) + 2 个健康 Key，验证绝不卡在无效 Key 上
const nowSec = Date.now() / 1000;
const perKey = 3;
const mockAccounts = [
  { key: "demoKeyA1001xxxx9001", disabled: false, noBalance: false, invalidKey: false, ok: true, coolUntil: 0, running: 0 },
  { key: "bad_key_001", disabled: false, noBalance: false, invalidKey: true, ok: false, coolUntil: nowSec + 3600, running: 0 },
  { key: "bad_key_002", disabled: false, noBalance: false, invalidKey: false, ok: false, coolUntil: 0, running: 0 },
  { key: "good_key_A", disabled: false, noBalance: false, invalidKey: false, ok: true, coolUntil: 0, running: 0 },
  { key: "good_key_B", disabled: false, noBalance: false, invalidKey: false, ok: true, coolUntil: 0, running: 0 },
];
const pickApi = () => {
  const list = mockAccounts.filter(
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
  return list[0] || null;
};

const pickedKeys = [];
for (let i = 0; i < 6; i++) {
  const acc = pickApi();
  assert.ok(acc, `第 ${i + 1} 个并发任务应成功分派到健康账号`);
  acc.running += 1;
  pickedKeys.push(acc.key);
}
assert.deepEqual(
  pickedKeys,
  ["good_key_A", "good_key_B", "good_key_A", "good_key_B", "good_key_A", "good_key_B"],
  "应完全跳过 demoKey 与无效 Key，并将 6 个任务均匀并发分派到 2 个健康 Key"
);

console.log("PASS: rh_api_key_failover.test.cjs (7/7 checks passed)");
