"use strict";

const assert = require("assert");
const path = require("path");

const dreaminaEngine = require(path.join(__dirname, "..", "main", "dreamina_engine.cjs"));

console.log("=== Running Dreamina Full Release QA Suite ===");

// 1. 浏览器分身导入：多浏览器混合、重复去重、含空格/中文/特殊字符
const imported1 = dreaminaEngine.mergeScannedProfilesToDreaminaAccounts([], [
  { browserType: "chrome", profileDir: "Profile 17", name: "dreamina主号", userDataDir: "C:\\Chrome\\User Data" },
  { browserType: "edge", profileDir: "Profile 2", name: "Edge备用", userDataDir: "C:\\Edge\\User Data" },
  { browserType: "firefox", profileDir: "hLL6sF9c.配置文件 1", name: "火狐分身", userDataDir: "C:\\FF\\Profiles" },
  { browserType: "chrome", profileDir: "Profile 17", name: "重复导入应去重" },
  { browserType: "chrome", profileDir: "" }, // 空 profileDir 应被忽略
]);
assert.strictEqual(imported1.length, 3, "should dedupe same browser+profileDir and ignore empty profileDir");
assert.strictEqual(imported1[0].label, "dreamina主号");
assert.strictEqual(imported1[2].browserType, "firefox");

// 再次增量导入新分身，保留原有积分与状态
imported1[0].credits = 8645;
imported1[0].connStatus = "connected";
const imported2 = dreaminaEngine.mergeScannedProfilesToDreaminaAccounts(imported1, [
  { browserType: "chrome", profileDir: "Profile 17", name: "改名尝试" },
  { browserType: "brave", profileDir: "Default", name: "Brave分身" },
]);
assert.strictEqual(imported2.length, 4);
assert.strictEqual(imported2[0].credits, 8645, "existing credits must be preserved on re-import");
assert.strictEqual(imported2[0].connStatus, "connected");

// 2. 并发选号与单分身防撞锁（running >= 1 绝不可重复派发）
const nowSec = Math.floor(Date.now() / 1000);
const accA = dreaminaEngine.normalizeDreaminaAccount({ id: "a", profileDir: "P1", connStatus: "connected", credits: 100 });
const accB = dreaminaEngine.normalizeDreaminaAccount({ id: "b", profileDir: "P2", connStatus: "need_login", credits: 100 });
const accC = dreaminaEngine.normalizeDreaminaAccount({ id: "c", profileDir: "P3", connStatus: "captcha", credits: 100 });
const accD = dreaminaEngine.normalizeDreaminaAccount({ id: "d", profileDir: "P4", connStatus: "connected", running: 1, credits: 100 });
const picked1 = dreaminaEngine.pickAvailableDreaminaAccount([accA, accB, accC, accD], nowSec);
assert.strictEqual(picked1.id, "a", "must skip need_login, captcha, and already running seats");
picked1.running = 1;
const picked2 = dreaminaEngine.pickAvailableDreaminaAccount([accA, accB, accC, accD], nowSec);
assert.strictEqual(picked2, null, "must return null when all valid seats are busy");

// 3. 4 模式路由边界与时长截断保护
assert.strictEqual(dreaminaEngine.resolveDreaminaMode({ refMode: "auto", images: [] }), "text2video");
assert.strictEqual(dreaminaEngine.resolveDreaminaMode({ refMode: "auto", images: ["1.jpg"] }), "first_frame");
assert.strictEqual(dreaminaEngine.resolveDreaminaMode({ refMode: "auto", images: ["1.jpg", "2.png"] }), "omni_ref");
assert.strictEqual(dreaminaEngine.resolveDreaminaMode({ refMode: "first_last_frame", images: ["1.jpg", "2.png"] }), "first_last_frame");
assert.strictEqual(dreaminaEngine.resolveDreaminaMode({ refMode: "first_last_frame", images: ["1.jpg"] }), "first_frame");
assert.strictEqual(dreaminaEngine.resolveDreaminaMode({ refMode: "omni_ref", images: [] }), "text2video");

const normCfg = dreaminaEngine.normalizeDreaminaSettings({ durationSec: 99, imageCount: 99, refMode: "invalid_mode" });
assert.strictEqual(normCfg.durationSec, 30, "duration must clamp to 30");
assert.strictEqual(normCfg.imageCount, 4, "imageCount must clamp to 4");
assert.strictEqual(normCfg.refMode, "auto", "invalid refMode must fallback to auto");

// 4. 13 天免费生图硬熔断 + CLI 参数完整校验
assert.strictEqual(dreaminaEngine.isDreaminaFreeImageActive("2026-12-11", new Date("2026-11-28T08:00:00")).active, true);
assert.strictEqual(dreaminaEngine.isDreaminaFreeImageActive("2026-12-11", new Date("2026-12-10T23:59:59")).active, true);
assert.strictEqual(dreaminaEngine.isDreaminaFreeImageActive("2026-12-11", new Date("2026-12-11T00:00:00")).active, false);
assert.strictEqual(dreaminaEngine.isDreaminaFreeImageActive("invalid-date").active, false);

const imgArgs = dreaminaEngine.buildDreaminaRunnerArgs({
  runnerScript: "core/dreamina_runner.py",
  action: "generate-image",
  prompt: "test prompt",
  outputPath: "E:\\out\\grid_01.png",
  images: ["E:\\ref\\a (1).png"],
  settings: { imageModel: "Seedream 5.5", imageAspectRatio: "9:16", imageResolution: "2K", imageCount: 1, freeImageExpireDate: "2026-12-11", imageRequireZeroCost: true },
  account: { browserType: "chrome", profileDir: "Profile 17", userDataDir: "E:\\iso" },
});
assert.ok(imgArgs.includes("--action") && imgArgs.includes("generate-image"));
assert.ok(imgArgs.includes("--free-expire-date") && imgArgs.includes("2026-12-11"));
assert.ok(imgArgs.includes("--require-zero-cost"));

// 5. 异常输出兜底解析
const parsedGarbage = dreaminaEngine.parseDreaminaRunnerOutput("random crash output", "Traceback...");
assert.strictEqual(parsedGarbage.ok, false);
assert.strictEqual(parsedGarbage.error_code, "RUNTIME_ERROR");

const parsedLocked = dreaminaEngine.parseDreaminaRunnerOutput(
  'DREAMINA_RESULT_JSON:{"ok":false,"error_code":"PROFILE_LOCKED","error":"窗口占用"}'
);
assert.strictEqual(parsedLocked.error_code, "PROFILE_LOCKED");

console.log("✅ Dreamina Full Release QA Suite PASSED (100%)!");
