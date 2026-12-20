"use strict";

const assert = require("assert");
const path = require("path");

const engineModPath = path.join(__dirname, "..", "main", "dreamina_engine.cjs");
const dreaminaEngine = require(engineModPath);

console.log("=== Running Dreamina Engine Unit Tests ===");

// 1. 4 模式自动路由判定
assert.strictEqual(
  dreaminaEngine.resolveDreaminaMode({ refMode: "auto", images: [] }),
  "text2video",
  "0 images should route to text2video"
);
assert.strictEqual(
  dreaminaEngine.resolveDreaminaMode({ refMode: "auto", images: ["a.png"] }),
  "first_frame",
  "1 image should route to first_frame"
);
assert.strictEqual(
  dreaminaEngine.resolveDreaminaMode({ refMode: "auto", images: ["a.png", "b.png"], segRefMode: "first_last_frame" }),
  "first_last_frame",
  "2 images with first_last_frame hint should route to first_last_frame"
);
assert.strictEqual(
  dreaminaEngine.resolveDreaminaMode({ refMode: "first_last_frame", images: ["a.png", "b.png"] }),
  "first_last_frame",
  "global first_last_frame with 2 images should route to first_last_frame"
);
assert.strictEqual(
  dreaminaEngine.resolveDreaminaMode({ refMode: "auto", images: ["a.png", "b.png"] }),
  "omni_ref",
  "2 images in auto mode without first_last hint should route to omni_ref"
);
assert.strictEqual(
  dreaminaEngine.resolveDreaminaMode({ refMode: "auto", images: ["a.png", "b.png", "c.png"] }),
  "omni_ref",
  "3+ images should route to omni_ref"
);

// 2. 账号规范化与选号逻辑
const nowSec = Math.floor(Date.now() / 1000);
const pool = [
  dreaminaEngine.normalizeDreaminaAccount({ id: "d1", label: "号1", profileDir: "Profile 1", disabled: true, credits: 100 }),
  dreaminaEngine.normalizeDreaminaAccount({ id: "d2", label: "号2", profileDir: "Profile 2", credits: 0, creditsDetected: true }),
  dreaminaEngine.normalizeDreaminaAccount({ id: "d3", label: "号3", profileDir: "Profile 3", coolUntil: nowSec + 120, credits: 80 }),
  dreaminaEngine.normalizeDreaminaAccount({ id: "d4", label: "号4", profileDir: "Profile 4", credits: 50, lastUsedMs: 200 }),
  dreaminaEngine.normalizeDreaminaAccount({ id: "d5", label: "号5", profileDir: "Profile 5", credits: 90, lastUsedMs: 100 }),
];
const picked = dreaminaEngine.pickAvailableDreaminaAccount(pool, nowSec);
assert.ok(picked, "should pick an available dreamina account");
assert.strictEqual(picked.id, "d5", "should pick least-recently-used valid account");
assert.strictEqual(picked.isDreaminaSeat, true, "picked account must be flagged isDreaminaSeat");

// 3. 错误码处理与冷却策略
const rateRes = dreaminaEngine.applyDreaminaFailureState(picked, "RATE_LIMITED", nowSec);
assert.strictEqual(rateRes.shouldRequeue, true, "RATE_LIMITED should requeue");
assert.ok(picked.coolUntil >= nowSec + 60, "RATE_LIMITED should apply cooldown");

const credAcc = dreaminaEngine.normalizeDreaminaAccount({ id: "d6", profileDir: "Profile 6", credits: 20 });
const credRes = dreaminaEngine.applyDreaminaFailureState(credAcc, "INSUFFICIENT_CREDITS", nowSec);
assert.strictEqual(credRes.shouldRequeue, true, "INSUFFICIENT_CREDITS should requeue to next seat");
assert.strictEqual(credAcc.credits, 0, "INSUFFICIENT_CREDITS should mark credits 0");
assert.strictEqual(credAcc.creditsDetected, true);

const authAcc = dreaminaEngine.normalizeDreaminaAccount({ id: "d7", profileDir: "Profile 7" });
const authRes = dreaminaEngine.applyDreaminaFailureState(authAcc, "AUTH_REQUIRED", nowSec);
assert.strictEqual(authAcc.connStatus, "need_login", "AUTH_REQUIRED should set connStatus need_login");
assert.strictEqual(authRes.shouldRequeue, true);

// 4. CLI 参数组装与输出 JSON 协议解析
const args = dreaminaEngine.buildDreaminaRunnerArgs({
  runnerScript: "E:\\全套工作流\\core\\dreamina_runner.py",
  prompt: "A cinematic vertical shot",
  outputPath: "E:\\out\\01.mp4",
  images: ["E:\\img\\01.png"],
  settings: { model: "Seedance 2.0", aspectRatio: "9:16", durationSec: 5, resolution: "720p", refMode: "auto", generateAudio: true },
  account: { browserType: "chrome", profileDir: "Profile 3", userDataDir: "C:\\ChromeData", browserExe: "" },
});
assert.ok(args.includes("--mode") && args.includes("first_frame"), "args should include resolved mode");
assert.ok(args.includes("--model") && args.includes("Seedance 2.0"), "args should include model");
assert.ok(args.includes("--images") && args.includes("E:\\img\\01.png"), "args should include image path");

const parsedOk = dreaminaEngine.parseDreaminaRunnerOutput(
  'some log\nDREAMINA_RESULT_JSON:{"ok":true,"credits":120,"mode":"first_frame","elapsed_sec":32}\n'
);
assert.strictEqual(parsedOk.ok, true);
assert.strictEqual(parsedOk.credits, 120);

const parsedErr = dreaminaEngine.parseDreaminaRunnerOutput(
  'DREAMINA_RESULT_JSON:{"ok":false,"error_code":"CAPTCHA_REQUIRED","error":"captcha detected"}'
);
assert.strictEqual(parsedErr.ok, false);
assert.strictEqual(parsedErr.error_code, "CAPTCHA_REQUIRED");

// 5. 13天免费无限生图到期熔断校验
const activeRes = dreaminaEngine.isDreaminaFreeImageActive("2026-12-11", new Date("2026-11-28T10:00:00"));
assert.strictEqual(activeRes.active, true);
assert.strictEqual(activeRes.daysLeft, 13);
const expiredRes = dreaminaEngine.isDreaminaFreeImageActive("2026-12-11", new Date("2026-12-11T00:01:00"));
assert.strictEqual(expiredRes.active, false);
assert.strictEqual(expiredRes.daysLeft, 0);

console.log("✅ All Dreamina Engine Unit Tests Passed!");
