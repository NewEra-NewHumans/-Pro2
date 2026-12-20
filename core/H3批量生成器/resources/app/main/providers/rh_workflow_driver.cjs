"use strict";

const crypto = require("node:crypto");

/**
 * RunningHub 工作流（RH 网页 / RH API / Colab 本地网关）无状态共享执行驱动
 * 设计原则：
 * - 单一事实来源（Single Source of Truth）：批量视频引擎与自由创作台共用本驱动，修一处两边同步生效。
 * - 纯无状态（Stateless）：不持有任何队列、账号或全局配置状态，运行态由调用方双通道完全隔离。
 */

const DRY_BGM_WORKFLOW_ID = "2112081804660781057";
// 只认"明确说钱/算力不够"的报错。旧版把任何带 balance / insufficient / coins / 余额 的报错
// （如 insufficient memory、查询余额失败）都当成没钱，会把好账号误标成缺币并换号重跑。
const RH_BALANCE_ERROR_RE = new RegExp(
  [
    "RH_NO_BALANCE:",
    "NOT_ENOUGH_POWER_VALUE",
    "POWER_VALUE_NOT_ENOUGH",
    "INSUFFICIENT_(?:BALANCE|POWER|COINS?|CREDITS?)",
    "余额(?:\\s*[/／]\\s*(?:积分|算力))?不足",
    "余额(?:已)?(?:用完|耗尽|为负)",
    "算力值?不足",
    "积分不足",
    "(?:币|金币|点数)不足",
    "insufficient\\s+(?:balance|coins?|credits?|power|funds)",
    "not\\s+enough\\s+(?:balance|coins?|credits?|power)",
    "balance\\s+(?:is\\s+)?(?:insufficient|not\\s+enough|too\\s+low)",
    "(?:coins?|credits?)\\s+(?:is\\s+|are\\s+)?(?:insufficient|not\\s+enough)",
  ].join("|"),
  "i"
);
// RunningHub OpenAPI 明确表示余额/算力不足的业务码
const RH_BALANCE_ERROR_CODES = new Set([433, 434, 605]);

function normalizeRhInstanceType(raw) {
  const s = String(raw || "default").trim().toLowerCase();
  if (s === "plus" || s === "ultra") return s;
  return "default";
}

function isRhBalanceError(msg, code) {
  if (code !== undefined && code !== null && RH_BALANCE_ERROR_CODES.has(Number(code))) return true;
  return RH_BALANCE_ERROR_RE.test(String(msg || ""));
}

/**
 * OpenAPI（RH API / Colab）统一干爽去BGM工作流参数注入
 */
function injectDryWorkflowNodeInfoList(nodeInfoList, { workflowId, shift } = {}) {
  if (!Array.isArray(nodeInfoList)) return nodeInfoList;
  if (String(workflowId || "") !== DRY_BGM_WORKFLOW_ID) return nodeInfoList;

  const upsert = (nid, fname, fval) => {
    const hit = nodeInfoList.find(
      (x) => String(x.nodeId) === String(nid) && String(x.fieldName) === String(fname)
    );
    if (hit) hit.fieldValue = fval;
    else nodeInfoList.push({ nodeId: String(nid), fieldName: String(fname), fieldValue: fval });
  };

  const numShift = shift !== "" && shift !== undefined && shift !== null && !isNaN(Number(shift)) ? Number(shift) : 10;
  const effShift = numShift > 0 ? numShift : 10;

  upsert("400", "strength_model", 0);
  upsert("53", "strength_model", 0.78);
  upsert("333", "shift_video", effShift);
  upsert("332", "start_percent", 0.5);
  upsert("332", "end_percent", 1.0);
  return nodeInfoList;
}

/**
 * RH 网页版工作流 JSON 统一清洗（去空图/音频槽位 + 干爽去BGM参数注入）
 */
function sanitizeAndInjectRhWebWorkflow(wfObj, { workflowId, shift, uploadedAudioFn = "" } = {}) {
  if (!wfObj || typeof wfObj !== "object") return wfObj;

  if (wfObj["450"]) {
    delete wfObj["450"];
    if (wfObj["364"] && wfObj["364"].inputs) wfObj["364"].inputs.audio = ["254", 0];
  }
  if (wfObj["403"]) {
    delete wfObj["403"];
    if (wfObj["329"] && wfObj["329"].inputs) wfObj["329"].inputs.model = ["401", 0];
  }
  if (wfObj["329"] && wfObj["329"].inputs) {
    wfObj["329"].inputs.tiny_vae = "taeh3.safetensors";
    delete wfObj["329"].inputs.preview_override;
    delete wfObj["329"].inputs.audio_vae;
  }
  if (wfObj["397"] && wfObj["397"].inputs) {
    wfObj["397"].inputs.upscaler_model = "minimax_h3_latent_upscaler_3d_fp16_V2.safetensors";
    delete wfObj["397"].inputs.control_after_generate;
  }

  // 「终极篇」系列的 LoRA / 注意力 / Shift 固定参数：只在节点类型对得上时才写。
  // 旧版批量网页号通道不看类型，对任何工作流都往 #53 写 strength_model（有的工作流 #53 是 LoadImage），
  // 自由创作台则只认干爽去BGM的工作流 ID；现在两边统一按「节点类型」判断。
  const isNodeOfClass = (nid, cls) => Boolean(wfObj[nid] && wfObj[nid].inputs && wfObj[nid].class_type === cls);
  if (isNodeOfClass("400", "LoraLoaderModelOnly")) wfObj["400"].inputs.strength_model = 0;
  if (isNodeOfClass("53", "LoraLoaderModelOnly")) wfObj["53"].inputs.strength_model = 0.78;
  if (isNodeOfClass("333", "MiniMaxH3SigmaShift")) {
    const numShift = shift !== "" && shift !== undefined && shift !== null && !isNaN(Number(shift)) ? Number(shift) : 10;
    wfObj["333"].inputs.shift_video = numShift > 0 ? numShift : 10;
  }
  if (isNodeOfClass("332", "BlockSparseAttention")) {
    wfObj["332"].inputs.start_percent = 0.5;
    wfObj["332"].inputs.end_percent = 1.0;
  }

  if (wfObj["265"] && wfObj["265"].inputs) {
    const refPairs = [
      ["51", "ref_images.ref_image_0"],
      ["49", "ref_images.ref_image_1"],
      ["50", "ref_images.ref_image_2"],
      ["43", "ref_images.ref_image_3"],
      ["19", "ref_images.ref_image_4"],
      ["23", "ref_images.ref_image_5"],
      ["199", "ref_images.ref_image_6"],
      ["200", "ref_images.ref_image_7"],
      ["201", "ref_images.ref_image_8"],
    ];
    // 先记录有效槽位并统一删除全部 ref_images 键，再严格按 0→8 顺序重写，防止原模板键序乱序导致 7~9 图错位
    const activeRefPairs = [];
    for (const [imgNid, refKey] of refPairs) {
      const imgVal = String(wfObj[imgNid]?.inputs?.image ?? "None").trim();
      delete wfObj["265"].inputs[refKey];
      if (!imgVal || imgVal === "None") {
        delete wfObj[imgNid];
      } else {
        activeRefPairs.push([imgNid, refKey]);
      }
    }
    for (const [imgNid, refKey] of activeRefPairs) {
      wfObj["265"].inputs[refKey] = [imgNid, 0];
    }
    if (uploadedAudioFn) {
      wfObj["48"] = {
        class_type: "LoadAudio",
        inputs: { audio: uploadedAudioFn },
        _meta: { title: "参考音频1" },
      };
      wfObj["265"].inputs["ref_audios.ref_audio_0"] = ["48", 0];
    } else {
      delete wfObj["48"];
      delete wfObj["265"].inputs["ref_audios.ref_audio_0"];
    }
  }

  return wfObj;
}

// ==================== 四条提交路径共用的参数拼装（批量 API / 批量网页号 / 自由创作台 API / 自由创作台网页号） ====================

// 节点号 / 字段名列表：逗号、中文逗号、空白、换行、竖线都算分隔（批量引擎与自由创作台原来各认一半，这里取并集）
function splitNodeList(raw) {
  return String(raw || "")
    .split(/[,，\s|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function hasNumber(v) {
  return v !== "" && v !== undefined && v !== null && !isNaN(Number(v));
}

/** 段落优先、其次工作流配置、都没有用 10；非正数也回落到 10 */
function resolveEffectiveShift(seg, c) {
  const raw = seg && hasNumber(seg.shift) ? Number(seg.shift) : c && hasNumber(c.shift) ? Number(c.shift) : 10;
  return raw > 0 ? raw : 10;
}

/** 同一节点同一字段只保留一条：已有则覆盖，没有则追加；空值不写 */
function upsertNodeField(nodeInfoList, nodeId, fieldName, fieldValue) {
  const nid = String(nodeId || "").trim();
  const fn = String(fieldName || "").trim();
  if (!nid || !fn || fieldValue === "" || fieldValue === null || fieldValue === undefined) return nodeInfoList;
  const hit = nodeInfoList.find((x) => String(x.nodeId) === nid && String(x.fieldName) === fn);
  if (hit) hit.fieldValue = fieldValue;
  else nodeInfoList.push({ nodeId: nid, fieldName: fn, fieldValue });
  return nodeInfoList;
}

/**
 * 拼装基础 nodeInfoList：参考图 → 音频 → 提示词 → 时长 → 画幅 → 种子。
 * strict=true（批量引擎）：提示词和时长即使没配节点号也照样写，让云端直接报错，避免"没带提示词也照跑"白花钱；
 * strict=false（自由创作台）：没配的节点就不写。
 * duration 传 undefined 表示这次不写时长（如图片模式）；seed 传正数则用它，否则随机。
 */
function buildRhNodeInfoList({
  c,
  uploadedFiles = [],
  imageLabels = [],
  uploadedAudioFn = "",
  prompt = "",
  duration,
  aspectValue = "",
  seed,
  strict = false,
} = {}) {
  const cfg = c || {};
  const fNames = splitNodeList(cfg.fields || "image,text,value,aspect_ratio,seed");
  while (fNames.length < 5) fNames.push("");
  const imgNodes = splitNodeList(cfg.nodeImages || "");
  const nodeInfoList = [];
  const imgBindSummary = [];
  for (let i = 0; i < imgNodes.length; i++) {
    if (i < uploadedFiles.length) {
      nodeInfoList.push({ nodeId: imgNodes[i], fieldName: fNames[0], fieldValue: uploadedFiles[i] });
      imgBindSummary.push(`<Picture ${i + 1}>→#${imgNodes[i]}(${imageLabels[i] || uploadedFiles[i]})`);
    } else if (cfg.emptySlot) {
      nodeInfoList.push({ nodeId: imgNodes[i], fieldName: fNames[0], fieldValue: String(cfg.emptySlot) });
    }
  }
  if (uploadedAudioFn && cfg.nodeAudio) {
    nodeInfoList.push({
      nodeId: String(cfg.nodeAudio).trim(),
      fieldName: String(cfg.audioField || "audio").trim(),
      fieldValue: uploadedAudioFn,
    });
  }
  if (strict || cfg.nodePrompt) {
    nodeInfoList.push({ nodeId: String(cfg.nodePrompt), fieldName: fNames[1], fieldValue: prompt || "" });
  }
  if (duration !== undefined && (strict || cfg.nodeDuration)) {
    nodeInfoList.push({
      nodeId: String(cfg.nodeDuration),
      fieldName: fNames[2],
      fieldValue: cfg.durStr ? String(duration) : Number(duration),
    });
  }
  if (cfg.nodeAspect) {
    nodeInfoList.push({ nodeId: String(cfg.nodeAspect), fieldName: fNames[3], fieldValue: aspectValue });
  }
  if (cfg.nodeSeed) {
    const userSeed = Number(seed);
    const sd = Number.isFinite(userSeed) && userSeed > 0 ? userSeed : Math.floor(Math.random() * 2147483640) + 1;
    nodeInfoList.push({ nodeId: String(cfg.nodeSeed), fieldName: fNames[4], fieldValue: cfg.seedStr ? String(sd) : sd });
  }
  return { nodeInfoList, fNames, imgBindSummary };
}

/**
 * 画质档位与高级参数覆盖（批量引擎 API 与网页号两条通道共用）：
 * 分辨率 / 步数 / 采样器切换步与低分比例 / upscale_blend / shift / 帧率与 CRF / 自定义节点字段。
 * samplerSupportsUpscaleBlend 由调用方按各自模板判断后传入。
 */
function applyRhQualityOverrides(nodeInfoList, { c, q = {}, seg = null, isSelfLift397 = false, samplerSupportsUpscaleBlend = true } = {}) {
  const cfg = c || {};
  const up = (nid, fn, val) => upsertNodeField(nodeInfoList, nid, fn, val);
  if (cfg.nodeAspect && hasNumber(q.megapixels)) up(cfg.nodeAspect, "megapixels", Number(q.megapixels));
  if (cfg.nodeSteps && hasNumber(q.steps)) up(cfg.nodeSteps, "steps", Math.max(1, Math.round(Number(q.steps))));
  if (cfg.nodeSampler) {
    if (hasNumber(q.transitionStep)) up(cfg.nodeSampler, "transition_step", Math.max(0, Math.round(Number(q.transitionStep))));
    if (hasNumber(q.lowresScale)) up(cfg.nodeSampler, "lowres_scale", Number(q.lowresScale));
    if (samplerSupportsUpscaleBlend && hasNumber(cfg.upscaleBlend)) up(cfg.nodeSampler, "upscale_blend", Number(cfg.upscaleBlend));
    if (!isSelfLift397 && hasNumber(cfg.shift)) up(cfg.nodeSampler, "shift", Number(cfg.shift));
  }
  if (cfg.nodeVideoCombine) {
    const effFps = seg && hasNumber(seg.frameRate) ? Number(seg.frameRate) : hasNumber(cfg.frameRate) ? Number(cfg.frameRate) : "";
    const effCrf = seg && hasNumber(seg.crf) ? Math.round(Number(seg.crf)) : hasNumber(cfg.crf) ? Math.round(Number(cfg.crf)) : "";
    if (effFps !== "") up(cfg.nodeVideoCombine, "frame_rate", effFps);
    if (effCrf !== "") up(cfg.nodeVideoCombine, "crf", effCrf);
  }
  if (Array.isArray(cfg.customNodeFields)) {
    for (const cf of cfg.customNodeFields) {
      if (!cf || !cf.nodeId || !cf.fieldName) continue;
      let val = cf.fieldValue;
      if (cf.valueType === "number" || (!cf.valueType && /^-?\d+(\.\d+)?$/.test(String(val).trim()))) {
        val = Number(val);
      } else if (cf.valueType === "boolean") {
        val = String(val).toLowerCase() === "true" || val === true;
      } else {
        val = String(val ?? "");
      }
      up(cf.nodeId, cf.fieldName, val);
    }
  }
  return nodeInfoList;
}

/** 网页号通道：把 nodeInfoList 逐条写进工作流 JSON（模板里没有的节点跳过） */
function applyNodeInfoListToWorkflow(wfObj, nodeInfoList) {
  if (!wfObj || typeof wfObj !== "object") return wfObj;
  for (const item of nodeInfoList || []) {
    const nid = String(item.nodeId);
    if (wfObj[nid] && wfObj[nid].inputs) wfObj[nid].inputs[item.fieldName] = item.fieldValue;
  }
  return wfObj;
}

/** 云端说参考图无效 = 云端已清掉我们之前上传的文件，需要清上传缓存重传 */
function isRhStaleUploadError(msg) {
  return /Invalid image file|custom_validation_failed.*LoadImage/i.test(String(msg || ""));
}

/** 上传缓存用的文件指纹：路径 + 大小 + 修改时间，同名换图也能识别出来 */
function fileFingerprint(filePath, stat) {
  return `${filePath}|${stat ? stat.size : "?"}_${stat ? Math.round(stat.mtimeMs) : "?"}`;
}

/**
 * 统一构造并提交 OpenAPI 任务（支持 RH API 与 Colab 本地网关；instanceType 仅在非 Colab 时透传）
 */
function buildRhOpenApiCreateBody({
  apiKey,
  workflowId,
  nodeInfoList,
  instanceType = "default",
  isColab = false,
  comfyJsonPath = "",
  colabUpstreamUrl = "",
}) {
  const body = {
    apiKey,
    workflowId: String(workflowId || DRY_BGM_WORKFLOW_ID),
    nodeInfoList: Array.isArray(nodeInfoList) ? nodeInfoList : [],
  };
  const tier = normalizeRhInstanceType(instanceType);
  if (!isColab && (tier === "plus" || tier === "ultra")) {
    body.instanceType = tier;
  }
  if (isColab) {
    if (comfyJsonPath) body.comfyJsonPath = comfyJsonPath;
    if (colabUpstreamUrl) body.colabUpstreamUrl = colabUpstreamUrl;
  }
  return body;
}

async function createRhOpenApiTask({
  baseUrl,
  apiKey,
  workflowId,
  nodeInfoList,
  instanceType = "default",
  isColab = false,
  comfyJsonPath = "",
  colabUpstreamUrl = "",
  signal,
  fetchImpl = fetch,
}) {
  const cleanBase = String(baseUrl || "https://www.runninghub.ai").replace(/\/+$/, "");
  const body = buildRhOpenApiCreateBody({
    apiKey,
    workflowId,
    nodeInfoList,
    instanceType,
    isColab,
    comfyJsonPath,
    colabUpstreamUrl,
  });
  const resp = await fetchImpl(`${cleanBase}/task/openapi/create`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  return await resp.json();
}

/**
 * 统一构造并提交 RH 网页任务（/task/connect + /task/create，自动透传 Plus/Ultra 算力档位）
 */
function buildRhWebCreateBody({
  workflowId,
  wfObj,
  clientId,
  instanceType = "default",
  usePersonalQueue = false,
}) {
  const cid = clientId || crypto.randomBytes(16).toString("hex");
  const promptPayload =
    wfObj && wfObj.prompt && typeof wfObj.prompt === "object"
      ? { ...wfObj, client_id: cid }
      : {
          client_id: cid,
          prompt: wfObj,
          extra_data: { extra_pnginfo: { workflow: {} } },
        };
  const tier = normalizeRhInstanceType(instanceType);
  const body = {
    workflowId: String(workflowId || ""),
    promptContent: JSON.stringify(promptPayload),
    clientId: cid,
    instanceType: tier === "plus" || tier === "ultra" ? tier : "",
    usePersonalQueue: Boolean(usePersonalQueue),
  };
  return { clientId: cid, body };
}

async function createRhWebTask({
  baseUrl,
  authHeaders,
  workflowId,
  wfObj,
  clientId = "",
  instanceType = "default",
  usePersonalQueue = false,
  signal,
  fetchImpl = fetch,
}) {
  const cleanBase = String(baseUrl || "https://www.runninghub.ai").replace(/\/+$/, "");
  const cid = clientId || crypto.randomBytes(16).toString("hex");
  await fetchImpl(`${cleanBase}/task/connect`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ workflowId: String(workflowId || ""), clientId: cid }),
  }).catch(() => null);

  const { body } = buildRhWebCreateBody({
    workflowId,
    wfObj,
    clientId: cid,
    instanceType,
    usePersonalQueue,
  });

  const resp = await fetchImpl(`${cleanBase}/task/create`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify(body),
    signal,
  });
  return await resp.json();
}

module.exports = {
  DRY_BGM_WORKFLOW_ID,
  normalizeRhInstanceType,
  isRhBalanceError,
  injectDryWorkflowNodeInfoList,
  sanitizeAndInjectRhWebWorkflow,
  buildRhOpenApiCreateBody,
  createRhOpenApiTask,
  buildRhWebCreateBody,
  createRhWebTask,
  resolveEffectiveShift,
  upsertNodeField,
  buildRhNodeInfoList,
  applyRhQualityOverrides,
  applyNodeInfoListToWorkflow,
  isRhStaleUploadError,
  fileFingerprint,
};
