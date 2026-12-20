"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");

const APP_DIR = path.resolve(__dirname, "..");
const { createAutoShutdownManager } = require(path.join(APP_DIR, "main", "core", "auto_shutdown.cjs"));

function run() {
  let fakeNow = 1_700_000_000_000;
  let activeJobs = 0;
  let shutdownCalled = 0;
  let abortCalled = 0;

  const mgr = createAutoShutdownManager({
    getActiveJobCount: () => activeJobs,
    nowFn: () => fakeNow,
    execShutdown: () => { shutdownCalled++; },
    execAbort: () => { abortCalled++; },
    countdownSec: 60,
    idleStableSec: 10,
    pollIntervalMs: 60000,
  });

  // 1. 「任务跑完后关机」在当前 0 任务时绝不立即关机
  let st = mgr.configure({ mode: "after_jobs" });
  assert.strictEqual(st.enabled, true);
  assert.strictEqual(st.phase, "armed_waiting_jobs");
  assert.strictEqual(st.sawActiveJobs, false);
  fakeNow += 120 * 1000;
  mgr.tick();
  assert.strictEqual(mgr.getStatus().phase, "armed_waiting_jobs", "0 任务开启后等待再久也不应误关机");
  assert.strictEqual(shutdownCalled, 0);

  // 2. 有任务启动 -> 全部清空 -> 稳定 10 秒 -> 进入 60 秒缓冲倒计时 -> 缓冲期内又来新任务自动退回监控
  activeJobs = 2;
  mgr.tick();
  assert.strictEqual(mgr.getStatus().sawActiveJobs, true);

  activeJobs = 0;
  mgr.tick(); // 开始计时 idleSinceMs
  assert.strictEqual(mgr.getStatus().phase, "armed_waiting_jobs");

  fakeNow += 10 * 1000;
  mgr.tick();
  assert.strictEqual(mgr.getStatus().phase, "countdown", "任务清空稳定 10 秒后应进入 60 秒倒计时");
  assert.strictEqual(mgr.getStatus().remainingSec, 60);

  // 缓冲期间新任务进来：自动暂停倒计时
  activeJobs = 1;
  mgr.tick();
  assert.strictEqual(mgr.getStatus().phase, "armed_waiting_jobs", "缓冲期间来新任务应中止倒计时");

  // 任务再次清空并走完 10s 稳定 + 60s 缓冲 -> 触发关机 -> 取消可撤回
  activeJobs = 0;
  mgr.tick();
  fakeNow += 10 * 1000;
  mgr.tick();
  assert.strictEqual(mgr.getStatus().phase, "countdown");
  fakeNow += 60 * 1000;
  mgr.tick();
  assert.strictEqual(shutdownCalled, 1, "60 秒缓冲结束后应执行系统关机");
  assert.strictEqual(mgr.getStatus().phase, "triggered");

  mgr.cancel();
  assert.strictEqual(abortCalled, 1, "已触发系统关机后点取消应调用 shutdown /a 撤回");
  assert.strictEqual(mgr.getStatus().enabled, false);

  // 3. 定时关机（分钟数）：进入最后 60 秒切入 countdown，中途取消不触发关机
  shutdownCalled = 0;
  st = mgr.configure({ mode: "timer", minutes: 30 });
  assert.strictEqual(st.phase, "armed_timer");
  assert.strictEqual(st.remainingSec, 1800);

  fakeNow += 29 * 60 * 1000 + 10 * 1000; // 剩余 50s
  mgr.tick();
  assert.strictEqual(mgr.getStatus().phase, "countdown");
  assert.strictEqual(mgr.getStatus().remainingSec, 50);

  mgr.cancel();
  fakeNow += 120 * 1000;
  mgr.tick();
  assert.strictEqual(shutdownCalled, 0, "取消后不应触发关机");

  // 4. 指定时间点 HH:MM（校验合法性）
  const bad = mgr.configure({ mode: "timer", atTime: "99:99" });
  assert.strictEqual(bad.ok, false);
  const okAt = mgr.configure({ mode: "timer", atTime: "03:30" });
  assert.strictEqual(okAt.ok, true);
  assert.ok(okAt.targetAt > fakeNow);

  mgr.dispose();
  console.log("PASS: auto_shutdown.test.cjs (4/4 suites passed, 0 Error)");
}

run();
