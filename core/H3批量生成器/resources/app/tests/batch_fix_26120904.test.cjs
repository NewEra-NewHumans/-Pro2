"use strict";
// 26.12.09.4：工作流名解析、"高清"档参数、失败自动重试、带音频换工作流可见
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { resolveWorkflowConfigByName } = require("../main/core/workflow_resolver.cjs");

const APP_DIR = path.join(__dirname, "..");
const mainSrc = [path.join(APP_DIR, "main.cjs"), path.join(APP_DIR, "main/providers/rh_runner_provider.cjs")].map((f) => fs.readFileSync(f, "utf8")).join("\n").replace(/\r\n/g, "\n");
const seedCfgs = JSON.parse(fs.readFileSync(path.join(APP_DIR, "portable_seed.json"), "utf8").replace(/^﻿/, "")).settings.configs;

function extractMethod(name) {
  const start = mainSrc.indexOf(`  ${name}(`);
  assert.ok(start > 0, `找不到方法 ${name}`);
  const end = mainSrc.indexOf("\n  }\n", start) + 4;
  return mainSrc.slice(start, end);
}

test("工作流名：「8步唱歌」不能被「8步」抢先匹配", () => {
  assert.equal(resolveWorkflowConfigByName(seedCfgs, "8步唱歌").name, "8步唱歌");
  assert.equal(resolveWorkflowConfigByName(seedCfgs, "8步").name, "8步");
  assert.equal(resolveWorkflowConfigByName(seedCfgs, "8步 唱歌").name, "8步唱歌");
  assert.equal(resolveWorkflowConfigByName(seedCfgs, "干爽").name, "干爽去BGM终极版");
  assert.equal(resolveWorkflowConfigByName(seedCfgs, "2107766883595665410").name, "8步");
});

test("工作流名：写错字找不到时返回 null，不再复制当前配置顶替", () => {
  assert.equal(resolveWorkflowConfigByName(seedCfgs, "干爽去BGM终级版"), null);
  assert.equal(resolveWorkflowConfigByName(seedCfgs, ""), null);
  assert.equal(/\.\.\.JSON\.parse\(JSON\.stringify\(baseCfg\)\)/.test(mainSrc), false);
  assert.match(mainSrc, /this\._assertSegmentWorkflowExists\(seg\);\n      if \(baseUrl === COLAB_GW_ORIGIN/);
  assert.match(mainSrc, /this\._assertSegmentWorkflowExists\(seg\);\n      seg\.channel = "web";/);
});

test("「原版高清」档 = RH 网页原版 1.0MP / 12 步 / 第 6 步 / 0.6", () => {
  assert.match(mainSrc, /const WEB_ORIGINAL_HIGH = Object\.freeze\(\{ megapixels: 1\.0, steps: 12, transitionStep: 6, lowresScale: 0\.6 \}\)/);
  const fn = mainSrc.slice(mainSrc.indexOf("  resolveSegmentQualityParams("), mainSrc.indexOf("  buildSegmentResolvedConfig("));
  assert.equal(/megapixels: 0\.8,\n\s*steps: 8,/.test(fn), false, "自动高档不能再是 0.8MP/8 步");
  assert.match(fn, /segPreset === "high"[\s\S]*?WEB_ORIGINAL_HIGH\.megapixels/);
});

test("带音频改用唱歌工作流时必须写日志、在进度上标出来", () => {
  assert.match(mainSrc, /seg\._workflowSwitchNote = `带音频/);
  assert.match(mainSrc, /this\.log\(`⚠️ 段 #\$\{seg\.name\} \$\{seg\._workflowSwitchNote\}/);
});

test("失败自动重试：按设置的次数重排，重试也没用的错误直接失败", () => {
  const Cls = eval(`(class { ${extractMethod("_maybeAutoRetry")} log() {} })`);
  const o = new Cls();
  o.queue = [];
  const seg = { name: "1-1" };
  const c = { retries: 2 };
  assert.equal(o._maybeAutoRetry(seg, c, "任务超时", "h"), true);
  assert.equal(o._maybeAutoRetry(seg, c, "fetch failed", "h"), true);
  assert.equal(o._maybeAutoRetry(seg, c, "fetch failed", "h"), false, "超过 2 次不再重试");
  assert.equal(o.queue.length, 2);
  assert.equal(seg._autoRetries, 0, "放弃后计数清零，下次手动重跑从头算");
  for (const m of ["找不到参考图（第 2 张）", "工作流「x」在设置里找不到", "节点号无法自动对齐", "API Key 无效", "内容审核未通过"]) {
    assert.equal(o._maybeAutoRetry({ name: "x" }, c, m, "h"), false, m);
  }
  assert.equal(o._maybeAutoRetry({ name: "y" }, { retries: 0 }, "fetch failed", "h"), false);
  assert.match(mainSrc, /if \(!requeued && this\._maybeAutoRetry\(seg, c, errMsg, runningHash\)\)/);
  assert.match(mainSrc, /if \(!requeued && this\._maybeAutoRetry\(seg, c, webErrMsg, runningHash\)\)/);
});
