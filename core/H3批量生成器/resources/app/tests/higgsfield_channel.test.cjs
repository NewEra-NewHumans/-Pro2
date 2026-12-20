// [26.12.12.15] 提示词里 `通道：higgsfield` 能被认出；Higgsfield 任务按段里的模型、分辨率传给插件
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { normalizeChannelKeyword } = require("../main/core/prompt_and_audio.cjs");
assert.strictEqual(normalizeChannelKeyword("higgsfield"), "higgsfield");
assert.strictEqual(normalizeChannelKeyword("Higgsfield"), "higgsfield");
assert.strictEqual(normalizeChannelKeyword("dreamina"), "dreamina");
assert.strictEqual(normalizeChannelKeyword("rh_enhanced"), "rh_enhanced");
const mainSrc = fs.readFileSync(path.join(__dirname, "..", "main.cjs"), "utf8");
assert.ok(/resolution: String\(\(seg && seg\.flowResolution\) \|\| "720p"\)\.toUpperCase\(\)/.test(mainSrc));
assert.ok(/model: String\(\(seg && seg\.flowModel\) \|\| ""\)/.test(mainSrc));
console.log("higgsfield_channel.test ok");
