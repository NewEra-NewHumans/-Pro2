// [26.12.12.14] HappyWan 段：时长 2~45 秒，默认走 Dreamina 通道、模型 HappyWan、480p
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { inspectSegmentPrompt, isHappyWanPrompt, parsePromptFile, normalizeChannelKeyword } = require("../main/core/prompt_and_audio.cjs");
const dreaminaEngine = require("../main/dreamina_engine.cjs");

const hw = "A 44-second sequence.\n\nReferences\n@Image1: face only.\n\nOverall setup\nScene: garage.\n\nShot 1 (0-4s): close-up.\nShot 2 (4-44s): wide.";
assert.strictEqual(isHappyWanPrompt(hw), true);
assert.strictEqual(isHappyWanPrompt("subject_definitions:\n[Shot 1] close-up"), false);

const tags = (seg) => inspectSegmentPrompt(seg, "").map((w) => w.tag);
assert.deepStrictEqual(tags({ prompt: hw, duration: 44, images: [], preferredChannel: "dreamina" }), []);
assert.ok(tags({ prompt: hw, duration: 50, images: [], preferredChannel: "dreamina" }).includes("时长越界"));
assert.ok(tags({ prompt: hw, duration: 44, images: [], preferredChannel: "colab" }).includes("HappyWan 通道"));
// H3 / Seedance 规则不变
assert.ok(tags({ prompt: "[Shot 1] x", duration: 16, images: [] }).includes("时长越界"));
assert.ok(!tags({ prompt: "[Shot 1] x", duration: 15, images: [] }).includes("时长越界"));
assert.ok(tags({ prompt: "x", duration: 31, images: [], preferredChannel: "dreamina" }).includes("时长越界"));
assert.ok(!tags({ prompt: "x", duration: 30, images: [], preferredChannel: "dreamina" }).includes("时长越界"));

// 解析：HappyWan 段自动补 dreamina / HappyWan / 480p；`通道：happywan` 也认成 dreamina
assert.strictEqual(normalizeChannelKeyword("happywan"), "dreamina");
const tmp = path.join(os.tmpdir(), `hw_${Date.now()}.md`);
fs.writeFileSync(tmp, `# 测试\n图片文件夹：C:\\x\n输出文件夹：C:\\y\n\n## 1-A\n时长：44\n图片：a.png\n\n${hw}\n\n## 2-1\n时长：10\n图片：a.png\n视频分辨率：480p\n\n[Shot 1] x\n`);
const proj = parsePromptFile(tmp);
const a = proj.segments.find((s) => s.name === "1-A");
assert.strictEqual(a.preferredChannel, "dreamina");
assert.strictEqual(a.flowModel, "HappyWan");
assert.strictEqual(a.flowResolution, "480p");
const b = proj.segments.find((s) => s.name === "2-1");
assert.strictEqual(b.flowResolution, "480p");
assert.ok(b.megapixels === "" || b.megapixels === undefined, "480p 不能被读成 48 百万像素");
assert.strictEqual(b.preferredChannel, "");
fs.unlinkSync(tmp);

// Dreamina 设置：HappyWan 放到 45 秒，Seedance 仍封顶 30 秒
assert.strictEqual(dreaminaEngine.normalizeDreaminaSettings({ model: "HappyWan", durationSec: 44 }).durationSec, 44);
assert.strictEqual(dreaminaEngine.normalizeDreaminaSettings({ model: "HappyWan", durationSec: 60 }).durationSec, 45);
assert.strictEqual(dreaminaEngine.normalizeDreaminaSettings({ model: "Seedance 2.5", durationSec: 44 }).durationSec, 30);

// 主进程：HappyWan 段入队时长上限 45，写成别的通道就拦下
const mainSrc = fs.readFileSync(path.join(__dirname, "..", "main.cjs"), "utf8");
assert.ok(/isHappyWanSeg \? 45/.test(mainSrc));
const provSrc = fs.readFileSync(path.join(__dirname, "..", "main", "providers", "dreamina_provider.cjs"), "utf8");
assert.ok(/segModelOverride/.test(provSrc), "Dreamina 执行器要按段里的模型跑");
console.log("happywan_duration.test ok");
