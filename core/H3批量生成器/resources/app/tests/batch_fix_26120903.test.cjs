"use strict";
// 26.12.09.3：串剧、失败不取消云端任务、余额不足误判
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { isSameDramaFolderName } = require("../main/core/output_dir_match.cjs");
const { isRhBalanceError } = require("../main/providers/rh_workflow_driver.cjs");

const APP_DIR = path.join(__dirname, "..");

test("成片目录：只认同名或 剧名+分隔符 后缀，不再按'包含剧名'串剧", () => {
  assert.equal(isSameDramaFolderName("爱", "爱"), true);
  assert.equal(isSameDramaFolderName("爱_v2", "爱"), true);
  assert.equal(isSameDramaFolderName("爱（重跑）", "爱"), true);
  assert.equal(isSameDramaFolderName("爱的代价", "爱"), false);
  assert.equal(isSameDramaFolderName("错爱", "爱"), false);
  assert.equal(isSameDramaFolderName("", "爱"), false);
  assert.equal(isSameDramaFolderName("Mother", "mother"), true);
});

test("余额不足：明确缺钱的报错要认出来", () => {
  for (const m of [
    "RH_NO_BALANCE:网页账号 [A] 余额/积分不足（当前 3）",
    "NOT_ENOUGH_POWER_VALUE",
    "账户余额不足",
    "算力不足",
    "积分不足",
    "Insufficient balance",
    "not enough coins",
    "balance is not enough",
  ]) {
    assert.equal(isRhBalanceError(m), true, m);
  }
  assert.equal(isRhBalanceError("", 605), true);
  assert.equal(isRhBalanceError("", 433), true);
});

test("余额不足：和钱无关的报错不能误判（否则好账号被标缺币）", () => {
  for (const m of [
    "insufficient memory",
    "CUDA error: insufficient resources",
    "查询余额失败",
    "balance api timeout",
    "coins: 30",
    "NOT_ENOUGH_GPU",
    "fetch failed",
    "任务超时（45 分钟）",
  ]) {
    assert.equal(isRhBalanceError(m), false, m);
  }
  assert.equal(isRhBalanceError("x", 500), false);
});

test("主程序：余额判断统一走 isRhBalanceError，不再有宽泛正则", () => {
  const mainSrc = [path.join(APP_DIR, "main.cjs"), path.join(APP_DIR, "main/providers/rh_runner_provider.cjs")].map((f) => fs.readFileSync(f, "utf8")).join("\n");
  const manualSrc = fs.readFileSync(path.join(APP_DIR, "main", "manual_studio.cjs"), "utf8");
  assert.equal(/balance\|insufficient/.test(mainSrc), false);
  assert.equal(/balance\|insufficient/.test(manualSrc), false);
  assert.equal(/sub\.name\.includes\(ttl\)/.test(mainSrc), false);
});

test("主程序：失败/超时时 API、网页号、Colab 都会取消云端任务", () => {
  const mainSrc = [path.join(APP_DIR, "main.cjs"), path.join(APP_DIR, "main/providers/rh_runner_provider.cjs")].map((f) => fs.readFileSync(f, "utf8")).join("\n");
  assert.match(mainSrc, /_cancelCloudTask\(job, \{ isColab: isColabAcc, apiKey: acc && acc\.key, reason: errMsg \}\)/);
  assert.match(mainSrc, /if \(job\.taskId\) this\._cancelCloudTask\(job, \{ reason: webErrMsg \}\)/);
  assert.match(mainSrc, /if \(job\.taskId\) this\._cancelCloudTask\(job\);/);
});

test("_cancelCloudTask：按通道选对接口，且同一任务只取消一次", async () => {
  const mainSrc = [path.join(APP_DIR, "main.cjs"), path.join(APP_DIR, "main/providers/rh_runner_provider.cjs")].map((f) => fs.readFileSync(f, "utf8")).join("\n").replace(/\r\n/g, "\n");
  const start = mainSrc.indexOf("  _cancelCloudTask(job, {");
  const end = mainSrc.indexOf("\n  }\n", start) + 4;
  assert.ok(start > 0 && end > start);
  const Cls = eval(`(class { ${mainSrc.slice(start, end)} log() {} })`);
  const calls = [];
  const origFetch = global.fetch;
  global.fetch = async (url, opt) => {
    calls.push({ url, body: JSON.parse(opt.body), headers: opt.headers });
    return {};
  };
  try {
    const o = new Cls();
    const apiJob = { taskId: "1", baseUrl: "https://www.runninghub.ai/" };
    o._cancelCloudTask(apiJob, { apiKey: "k1", reason: "timeout" });
    o._cancelCloudTask(apiJob, { apiKey: "k1" });
    const webJob = { taskId: "2", baseUrl: "https://www.runninghub.ai", authHeaders: { Authorization: "x" } };
    o._cancelCloudTask(webJob);
    const colabJob = { taskId: "3", baseUrl: "http://127.0.0.1:18188" };
    o._cancelCloudTask(colabJob, { isColab: true, apiKey: "k1" });
    assert.equal(calls.length, 3);
    assert.equal(calls[0].url, "https://www.runninghub.ai/task/openapi/cancel");
    assert.deepEqual(calls[0].body, { apiKey: "k1", taskId: "1" });
    assert.equal(calls[1].url, "https://www.runninghub.ai/task/cancel");
    assert.equal(calls[1].headers.Authorization, "x");
    assert.deepEqual(calls[2].body, { taskId: "3" });
  } finally {
    global.fetch = origFetch;
  }
});
