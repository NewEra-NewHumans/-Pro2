"use strict";
// 26.12.09.8：RH 跑片执行器从 main.cjs 拆到 main/providers/rh_runner_provider.cjs
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const APP_DIR = path.join(__dirname, "..");
const MOVED = ["ensureLocalColabGatewayReady", "startRealJob", "startRhEnhancedRealJob", "startWebSeatRealJob", "_settleStoppedRhEnhanced"];

test("跑片方法都挂在引擎原型，main.cjs 里不再重复定义", () => {
  const { attachRhRunnerMethods } = require("../main/providers/rh_runner_provider.cjs");
  const proto = {};
  attachRhRunnerMethods(proto, {});
  for (const m of MOVED) assert.equal(typeof proto[m], "function", m);
  assert.deepEqual(Object.keys(proto).sort(), [...MOVED].sort());

  const main = fs.readFileSync(path.join(APP_DIR, "main.cjs"), "utf8");
  for (const m of MOVED) {
    assert.equal(new RegExp(`\\n  async ${m}\\(`).test(main), false, `${m} 不应再留在 main.cjs`);
  }
  assert.match(main, /attachRhRunnerMethods\(H3StudioRunnerEngine\.prototype, \{[\s\S]*?APP_DIR: __dirname,/);
});

test("拆出的文件不再用 __dirname 找主程序目录（会指到 main/providers）", () => {
  const src = fs.readFileSync(path.join(APP_DIR, "main/providers/rh_runner_provider.cjs"), "utf8");
  assert.equal(/__dirname/.test(src), false);
  assert.match(src, /path\.join\(APP_DIR, "干爽去BGM终极版\.json"\)/);
});

test("main.cjs 定义了 sleep（即梦重启续跑在用）", () => {
  const main = fs.readFileSync(path.join(APP_DIR, "main.cjs"), "utf8");
  assert.match(main, /\nconst sleep = \(ms\) => new Promise\(\(r\) => setTimeout\(r, ms\)\);/);
});
