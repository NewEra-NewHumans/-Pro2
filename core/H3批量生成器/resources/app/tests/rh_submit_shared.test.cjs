"use strict";
// 26.12.09.7：批量 API / 批量网页号 / 自由创作台 API / 自由创作台网页号四条提交路径共用 rh_workflow_driver 的参数拼装
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const drv = require("../main/providers/rh_workflow_driver.cjs");
const APP_DIR = path.join(__dirname, "..");

// ---- 旧版批量引擎内联写法（照搬 26.12.09.6 main.cjs startRealJob，种子固定以便比对）----
function legacyBatchBuild(c, seg, uploadedFiles, uploadedAudioFn) {
  const splitList = (s) => (!s ? [] : String(s).split(/[,，\s]+/).map((x) => x.trim()).filter(Boolean));
  const fNames = splitList(c.fields || "image,text,value,aspect_ratio,seed");
  while (fNames.length < 5) fNames.push("");
  const imgNodes = splitList(c.nodeImages || "");
  const nodeInfoList = [];
  for (let i = 0; i < imgNodes.length; i++) {
    if (i < uploadedFiles.length) nodeInfoList.push({ nodeId: imgNodes[i], fieldName: fNames[0], fieldValue: uploadedFiles[i] });
    else if (c.emptySlot) nodeInfoList.push({ nodeId: imgNodes[i], fieldName: fNames[0], fieldValue: String(c.emptySlot) });
  }
  if (uploadedAudioFn && c.nodeAudio) {
    nodeInfoList.push({ nodeId: String(c.nodeAudio).trim(), fieldName: String(c.audioField || "audio").trim(), fieldValue: uploadedAudioFn });
  }
  nodeInfoList.push({ nodeId: String(c.nodePrompt), fieldName: fNames[1], fieldValue: seg.prompt });
  nodeInfoList.push({ nodeId: String(c.nodeDuration), fieldName: fNames[2], fieldValue: c.durStr ? String(seg.duration) : Number(seg.duration) });
  if (c.nodeAspect) nodeInfoList.push({ nodeId: String(c.nodeAspect), fieldName: fNames[3], fieldValue: String(c.aspectValue || "") });
  return nodeInfoList;
}

const CFG_8STEP = {
  workflowId: "2107766883595665410",
  nodeImages: "37,38,39,40,41,43,44,45",
  nodePrompt: "36",
  nodeDuration: "9",
  fields: "image,prompt,value,aspect_ratio,noise_seed",
  emptySlot: "None",
};
const CFG_ULTIMATE = {
  workflowId: "2112081804660781057",
  nodeImages: "51, 49, 50, 43, 19, 23, 199, 200, 201",
  nodePrompt: "254",
  nodeDuration: "255",
  nodeAspect: "256",
  aspectValue: "9:16 (Portrait Widescreen)",
  durStr: true,
  nodeAudio: "48",
};

test("批量通道：新共用拼装与旧内联写法逐条一致（8步 / 终极篇 / 有无音频 / 空图槽）", () => {
  const cases = [
    [CFG_8STEP, ["a.png", "b.png", "c.png"], ""],
    [CFG_8STEP, [], ""],
    [CFG_ULTIMATE, ["a.png", "b.png"], "voice.wav"],
    [{ ...CFG_ULTIMATE, emptySlot: "" }, ["a.png"], ""],
  ];
  for (const [c, files, audio] of cases) {
    const seg = { prompt: "Shot 1 ...", duration: 10 };
    const { nodeInfoList } = drv.buildRhNodeInfoList({
      c,
      uploadedFiles: files,
      uploadedAudioFn: audio,
      prompt: seg.prompt,
      duration: seg.duration,
      aspectValue: String(c.aspectValue || ""),
      strict: true,
    });
    assert.deepEqual(nodeInfoList, legacyBatchBuild(c, seg, files, audio));
  }
});

test("拼装：图序对账摘要、种子格式、自由创作台不写没配的节点", () => {
  const { nodeInfoList, imgBindSummary } = drv.buildRhNodeInfoList({
    c: { ...CFG_8STEP, nodeSeed: "9", seedStr: true },
    uploadedFiles: ["up1.png", "up2.png"],
    imageLabels: ["主角.png", "反派.png"],
    prompt: "p",
    duration: 10,
    strict: true,
  });
  assert.deepEqual(imgBindSummary, ["<Picture 1>→#37(主角.png)", "<Picture 2>→#38(反派.png)"]);
  const seed = nodeInfoList.find((x) => x.nodeId === "9" && x.fieldName === "noise_seed");
  assert.equal(typeof seed.fieldValue, "string");
  assert.ok(Number(seed.fieldValue) > 0);
  // 6 个空图槽送 "None"
  assert.equal(nodeInfoList.filter((x) => x.fieldValue === "None").length, 6);

  const fixed = drv.buildRhNodeInfoList({ c: { nodeSeed: "9" }, seed: 1234 }).nodeInfoList;
  assert.deepEqual(fixed, [{ nodeId: "9", fieldName: "seed", fieldValue: 1234 }]);

  const loose = drv.buildRhNodeInfoList({ c: { nodeImages: "1|2" }, uploadedFiles: ["x"], prompt: "p", duration: 10 }).nodeInfoList;
  assert.deepEqual(loose, [{ nodeId: "1", fieldName: "image", fieldValue: "x" }], "没配提示词 / 时长节点时自由创作台不写");
  const imgMode = drv.buildRhNodeInfoList({ c: { nodeDuration: "5" }, duration: undefined }).nodeInfoList;
  assert.deepEqual(imgMode, [], "图片模式不写时长");
});

test("画质覆盖：同节点同字段只留一条，自定义字段按类型转换，SelfLift397 不写 shift", () => {
  const c = {
    nodeAspect: "256",
    nodeSteps: "300",
    nodeSampler: "397",
    shift: 12,
    upscaleBlend: 0.6,
    nodeVideoCombine: "12",
    frameRate: 24,
    customNodeFields: [
      { nodeId: "500", fieldName: "n", fieldValue: "3.5" },
      { nodeId: "500", fieldName: "b", fieldValue: "TRUE", valueType: "boolean" },
      { nodeId: "500", fieldName: "s", fieldValue: 7, valueType: "string" },
    ],
  };
  const list = [{ nodeId: "256", fieldName: "megapixels", fieldValue: 0.5 }];
  drv.applyRhQualityOverrides(list, {
    c,
    q: { megapixels: 1.0, steps: 12, transitionStep: 6, lowresScale: 0.6 },
    seg: { crf: 18.4 },
    isSelfLift397: true,
    samplerSupportsUpscaleBlend: false,
  });
  const get = (n, f) => list.filter((x) => x.nodeId === n && x.fieldName === f).map((x) => x.fieldValue);
  assert.deepEqual(get("256", "megapixels"), [1]);
  assert.deepEqual(get("300", "steps"), [12]);
  assert.deepEqual(get("397", "transition_step"), [6]);
  assert.deepEqual(get("397", "lowres_scale"), [0.6]);
  assert.deepEqual(get("397", "upscale_blend"), []);
  assert.deepEqual(get("397", "shift"), []);
  assert.deepEqual(get("12", "frame_rate"), [24]);
  assert.deepEqual(get("12", "crf"), [18]);
  assert.deepEqual(get("500", "n"), [3.5]);
  assert.deepEqual(get("500", "b"), [true]);
  assert.deepEqual(get("500", "s"), ["7"]);
});

test("网页号清洗：终极篇固定参数按节点类型写，不再往别的工作流 #53 LoadImage 塞 LoRA 强度", () => {
  const tpl = JSON.parse(fs.readFileSync(path.join(APP_DIR, "workflow_templates.json"), "utf8").replace(/^\uFEFF/, ""));
  const parse = (v) => (typeof v === "string" ? JSON.parse(v) : JSON.parse(JSON.stringify(v)));

  const other = parse(tpl["2100630790853222402"]);
  assert.equal(other["53"].class_type, "LoadImage");
  const before53 = JSON.stringify(other["53"]);
  drv.sanitizeAndInjectRhWebWorkflow(other, { workflowId: "2100630790853222402", shift: 10 });
  assert.equal(JSON.stringify(other["53"]), before53);

  // 终极篇结构即使换了工作流 ID（如本地另存的副本）也照样写
  const ult = parse(tpl["2112081804660781057"]);
  ult["400"].inputs.strength_model = 0.35;
  ult["333"].inputs.shift_video = 12;
  drv.sanitizeAndInjectRhWebWorkflow(ult, { workflowId: "9999", shift: 8 });
  assert.equal(ult["400"].inputs.strength_model, 0);
  assert.equal(ult["53"].inputs.strength_model, 0.78);
  assert.equal(ult["333"].inputs.shift_video, 8);
  assert.equal(ult["332"].inputs.start_percent, 0.5);
});

test("网页号清洗：空图槽删节点、参考图按 0→8 顺序重挂、音频挂到 ref_audio_0", () => {
  const wf = { "265": { class_type: "MiniMaxH3ReferenceToVideo", inputs: { "ref_images.ref_image_1": ["49", 0], "ref_images.ref_image_0": ["51", 0] } } };
  const ids = ["51", "49", "50", "43", "19", "23", "199", "200", "201"];
  ids.forEach((id, i) => (wf[id] = { class_type: "LoadImage", inputs: { image: i < 3 ? `img${i}.png` : "None" } }));
  drv.applyNodeInfoListToWorkflow(wf, [{ nodeId: "50", fieldName: "image", fieldValue: "new.png" }, { nodeId: "nope", fieldName: "x", fieldValue: 1 }]);
  drv.sanitizeAndInjectRhWebWorkflow(wf, { workflowId: "x", uploadedAudioFn: "a.wav" });
  assert.equal(wf["50"].inputs.image, "new.png");
  assert.equal(wf["43"], undefined);
  assert.deepEqual(
    Object.keys(wf["265"].inputs).filter((k) => k.startsWith("ref_images")),
    ["ref_images.ref_image_0", "ref_images.ref_image_1", "ref_images.ref_image_2"]
  );
  assert.deepEqual(wf["265"].inputs["ref_audios.ref_audio_0"], ["48", 0]);
  assert.equal(wf["nope"], undefined);
});

test("小工具：shift 取值顺序、云端图片失效判断、文件指纹", () => {
  assert.equal(drv.resolveEffectiveShift({ shift: 7 }, { shift: 9 }), 7);
  assert.equal(drv.resolveEffectiveShift({ shift: "" }, { shift: 9 }), 9);
  assert.equal(drv.resolveEffectiveShift(null, {}), 10);
  assert.equal(drv.resolveEffectiveShift({ shift: -1 }, {}), 10);
  assert.equal(drv.isRhStaleUploadError("Invalid image file: ref_1.png"), true);
  assert.equal(drv.isRhStaleUploadError("custom_validation_failed ... LoadImage"), true);
  assert.equal(drv.isRhStaleUploadError("timeout"), false);
  assert.equal(drv.fileFingerprint("E:\\a.png", { size: 10, mtimeMs: 5.6 }), "E:\\a.png|10_6");
});

test("代码里不再各写一份：四条路径都调用共用拼装，网页号不再内联清洗", () => {
  const main = [path.join(APP_DIR, "main.cjs"), path.join(APP_DIR, "main/providers/rh_runner_provider.cjs")].map((f) => fs.readFileSync(f, "utf8")).join("\n");
  const ms = fs.readFileSync(path.join(APP_DIR, "main/manual_studio.cjs"), "utf8");
  assert.equal((main.match(/rhWorkflowDriver\.buildRhNodeInfoList\(/g) || []).length, 2);
  assert.equal((main.match(/rhWorkflowDriver\.applyRhQualityOverrides\(/g) || []).length, 2);
  assert.equal((ms.match(/rhWorkflowDriver\.buildRhNodeInfoList\(/g) || []).length, 2);
  assert.equal(/const fNames = splitList\(c\.fields/.test(main), false);
  assert.equal(/const fNames = splitList\(c\.fields/.test(ms), false);
  assert.equal(/wfObj\["53"\]\.inputs\.strength_model/.test(main), false);
  assert.equal(/Invalid image file\|custom_validation_failed/.test(main), false);
  assert.match(main, /rhWorkflowDriver\.sanitizeAndInjectRhWebWorkflow\(wfObj/);
});
