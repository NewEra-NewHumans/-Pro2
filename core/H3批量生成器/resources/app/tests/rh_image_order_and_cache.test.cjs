"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const APP_DIR = path.resolve(__dirname, "..");
const rhWorkflowDriver = require(path.join(APP_DIR, "main", "providers", "rh_workflow_driver.cjs"));

function run() {
  // 1. 验证 sanitizeAndInjectRhWebWorkflow 面对乱序 ref_image_0,1,6,7,8,2,3,4,5 时，能强制重建为严格 0→8 正序
  const tplMap = JSON.parse(fs.readFileSync(path.join(APP_DIR, "workflow_templates.json"), "utf8").replace(/^\uFEFF/, ""));
  const wfObj = JSON.parse(tplMap[rhWorkflowDriver.DRY_BGM_WORKFLOW_ID]);
  const goldNodes = ["51", "49", "50", "43", "19", "23", "199", "200", "201"];
  goldNodes.forEach((nid, idx) => {
    wfObj[nid].inputs.image = `img_${idx + 1}.png`;
  });
  // 同时模拟本地干爽版需要净化的 329 与 397 字段
  wfObj["329"].inputs.tiny_vae = "taeh3_full.safetensors";
  wfObj["329"].inputs.preview_override = "";
  wfObj["329"].inputs.audio_vae = ["37", 0];
  wfObj["397"].inputs.upscaler_model = "h3_upscaler_lms_v0.1.safetensors";
  wfObj["397"].inputs.control_after_generate = "randomize";

  rhWorkflowDriver.sanitizeAndInjectRhWebWorkflow(wfObj, {
    workflowId: rhWorkflowDriver.DRY_BGM_WORKFLOW_ID,
    shift: 10,
  });

  const refKeysInOrder = Object.keys(wfObj["265"].inputs).filter((k) => k.startsWith("ref_images.ref_image_"));
  assert.deepEqual(
    refKeysInOrder,
    [
      "ref_images.ref_image_0",
      "ref_images.ref_image_1",
      "ref_images.ref_image_2",
      "ref_images.ref_image_3",
      "ref_images.ref_image_4",
      "ref_images.ref_image_5",
      "ref_images.ref_image_6",
      "ref_images.ref_image_7",
      "ref_images.ref_image_8",
    ],
    "节点 265 的 ref_images 键序必须严格重建为 0→8，防止 7~9 图错位"
  );
  assert.equal(wfObj["329"].inputs.tiny_vae, "taeh3.safetensors");
  assert.equal("preview_override" in wfObj["329"].inputs, false);
  assert.equal("audio_vae" in wfObj["329"].inputs, false);
  assert.equal(wfObj["397"].inputs.upscaler_model, "minimax_h3_latent_upscaler_3d_fp16_V2.safetensors");
  assert.equal("control_after_generate" in wfObj["397"].inputs, false);

  // 2. 验证 main.cjs 中的缓存键指纹、T8 节点识别、2112081804660781057 纠偏、RH-Enhanced 禁静默丢图、图序对账日志
  const mainSrc = [path.join(APP_DIR, "main.cjs"), path.join(APP_DIR, "main/core/settings_store.cjs"), path.join(APP_DIR, "main/providers/rh_runner_provider.cjs")].map((f) => fs.readFileSync(f, "utf8")).join("\n");
  assert.match(mainSrc, /imgStat\.size.*Math\.round\(imgStat\.mtimeMs\)/, "OpenAPI/Web upCache 必须包含 size + mtimeMs");
  assert.match(mainSrc, /WEB\|\$\{baseUrl\}\|\$\{rhId\}\|\$\{acc\.profileDir\}\|\$\{imgPath\}\|\$\{imgStat\.size\}/, "Web 坐席 upCache 必须包含 baseUrl+rhId+size+mtimeMs");
  assert.match(mainSrc, /MiniMaxH3ReferenceToVideo\|MiniMaxH3AudioConditioningT8/, "parseAndApplyComfyApiJson 必须识别 T8 节点防图3/图4对调");
  assert.match(mainSrc, /expectedGoldImages\s*=\s*\["51",\s*"49",\s*"50",\s*"43",\s*"19",\s*"23",\s*"199",\s*"200",\s*"201"\]/, "loadSettings 必须自动纠偏 2112081804660781057 错序 nodeImages");
  assert.match(mainSrc, /找不到参考图（第 \$\{i \+ 1\} 张）/, "RH-Enhanced 缺图必须抛错阻断而非静默过滤");
  assert.match(mainSrc, /\[图序对账\] 段 #\$\{seg\.name\} \(API\)/, "API 通道必须输出图序对账日志");
  assert.match(mainSrc, /\[图序对账\] 段 #\$\{seg\.name\} \(RH网页号\)/, "RH 网页号通道必须输出图序对账日志");
  assert.match(mainSrc, /\[图序对账\] 段 #\$\{seg\.name\} \(RH-Enhanced\)/, "RH-Enhanced 通道必须输出图序对账日志");

  // 3. 验证 manual_studio.cjs 缺图阻断、subfolder 保留与参数同步
  const manualSrc = fs.readFileSync(path.join(APP_DIR, "main", "manual_studio.cjs"), "utf8");
  assert.equal(/if \(!imgPath \|\| !fs\.existsSync\(imgPath\)\) continue;/.test(manualSrc), false, "manual_studio.cjs 严禁静默 continue 跳过缺图");
  assert.match(manualSrc, /upJson\?\.subfolder/, "manual_studio.cjs 上传结果必须保留 subfolder");
  assert.match(manualSrc, /fieldName:\s*"transition_step"/, "manual_studio.cjs 必须同步注入 transition_step");

  // 4. 验证 settings_and_presets_view.js 的 curPresetSig 包含 nodeImages
  const settingsViewSrc = fs.readFileSync(path.join(APP_DIR, "renderer", "views", "settings_and_presets_view.js"), "utf8");
  assert.match(settingsViewSrc, /curPresetSig\s*=\s*`[^`]*\$\{c\.nodeImages/, "curPresetSig 必须包含 c.nodeImages 防云端同步被旧输入框覆盖");

  console.log("✅ rh_image_order_and_cache.test.cjs 全部断言通过！");
}

run();
