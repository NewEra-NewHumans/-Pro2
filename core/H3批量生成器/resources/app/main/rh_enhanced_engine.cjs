"use strict";
const { swallow: __swallow } = require("./core/swallow.cjs");

const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const crypto = require("crypto");

const DEFAULT_BASE_URL = "https://www.runninghub.ai";
const DEFAULT_BINDING_ID = "2103076210080342018";
const DEFAULT_SKU_ID = "2102602670923161601";
const TARGET_MODEL_KEY = "grp_5947bf0b6892";
const DEFAULT_COMMIT_RETRY_DELAYS_MS = [5000, 12000, 25000];
const NO_QUOTA_RE = /NOT_ENOUGH|POWER_VALUE|余额|积分不足|免费.*用完|quota/i;

function isRetryableCommitError(errMsg, httpStatus = 200) {
  const msg = String(errMsg || "");
  if (NO_QUOTA_RE.test(msg)) return false;
  if (/unauthorized|forbidden|token|登录|鉴权|invalid\s*param|参数错误/i.test(msg)) return false;
  const st = Number(httpStatus || 0);
  if (st === 429 || st >= 500) return true;
  return /未入队|入队失败|队列|繁忙|busy|rate\s*limit|too\s*many|限流|超时|timeout|temporar|overloaded|502|503|504/i.test(msg);
}

function sleepWithAbort(ms, signal) {
  if (signal && signal.aborted) return Promise.reject(new Error("USER_STOPPED"));
  const wait = Math.max(0, Number(ms) || 0);
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error("USER_STOPPED"));
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, wait);
    if (signal) signal.addEventListener("abort", onAbort, { once: true });
  });
}

function extractEnhancedModelMetaFromResponse(data) {
  if (!data || typeof data !== "object") return null;
  const candidates = [];
  const pushItem = (item, parentGroupKey = "") => {
    if (!item || typeof item !== "object") return;
    const mk = String(item.modelKey || item.groupKey || item.modelEntryKey || parentGroupKey || "");
    const name = String(item.name || item.displayName || item.modelName || item.skuNameEn || item.skuNameCn || "");
    if (
      item.bindingId &&
      (mk === TARGET_MODEL_KEY || /minimax\s*h3.*enhanced/i.test(name))
    ) {
      candidates.push({ item, name });
    }
  };

  if (data.categories && Array.isArray(data.categories.VIDEO)) {
    for (const grp of data.categories.VIDEO) {
      if (!grp || typeof grp !== "object") continue;
      const gKey = String(grp.groupKey || grp.modelEntryKey || grp.modelKey || "");
      if (Array.isArray(grp.children)) {
        for (const ch of grp.children) pushItem(ch, gKey);
      }
      if (Array.isArray(grp.models)) {
        for (const m of grp.models) pushItem(m, gKey);
      }
      pushItem(grp, gKey);
    }
  } else if (Array.isArray(data.models)) {
    for (const m of data.models) pushItem(m, "");
  }

  if (!candidates.length) return null;
  const preferred =
    candidates.find((c) => /multi[-_\s]*ref/i.test(c.name)) ||
    candidates[0];
  const hit = preferred.item;
  const sku =
    hit.skuId ||
    hit.defaultSkuId ||
    (Array.isArray(hit.skus) && hit.skus[0] && (hit.skus[0].skuId || hit.skus[0].id)) ||
    DEFAULT_SKU_ID;
  return {
    bindingId: String(hit.bindingId),
    skuId: String(sku),
  };
}

let _cachedModelMeta = null;
let _cachedModelMetaAt = 0;

function hmacSha256(key, data, encoding) {
  return crypto.createHmac("sha256", key).update(data, "utf8").digest(encoding);
}

function sha256Hex(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function encodeS3Path(p) {
  return String(p || "")
    .split("/")
    .map((seg) => encodeURIComponent(seg).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase()))
    .join("/");
}

function inferMimeType(filePath) {
  const ext = path.extname(String(filePath || "")).toLowerCase();
  const map = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".mp4": "video/mp4",
  };
  return map[ext] || "application/octet-stream";
}

function buildAuthHeaders(rhToken, baseUrl = DEFAULT_BASE_URL) {
  const cleanBase = String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
  return {
    Authorization: `Bearer ${rhToken}`,
    "Content-Type": "application/json",
    Accept: "application/json, text/plain, */*",
    Origin: cleanBase,
    Referer: `${cleanBase}/runow/home?mode=video&model=${TARGET_MODEL_KEY}`,
    "x-rh-lang": "zh-TW",
  };
}

function normalizeAspectRatio(raw) {
  const s = String(raw || "9:16").trim();
  if (/^16:9/i.test(s)) return "16:9 (Widescreen)";
  if (/^1:1/i.test(s)) return "1:1 (Square)";
  if (/^9:16/i.test(s)) return "9:16 (Portrait Widescreen)";
  return s || "9:16 (Portrait Widescreen)";
}

async function resolveEnhancedModelMeta(rhToken, baseUrl = DEFAULT_BASE_URL, signal) {
  const now = Date.now();
  if (_cachedModelMeta && now - _cachedModelMetaAt < 10 * 60 * 1000) {
    return _cachedModelMeta;
  }
  const cleanBase = String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
  try {
    const resp = await fetch(`${cleanBase}/qc-service/api/qc/v2/models`, {
      method: "POST",
      headers: buildAuthHeaders(rhToken, cleanBase),
      body: JSON.stringify({ categoryIds: ["VIDEO"] }),
      signal,
    });
    const j = await resp.json().catch(() => null);
    const data = j && j.code === 0 ? j.data : null;
    const parsed = extractEnhancedModelMetaFromResponse(data);
    if (parsed && parsed.bindingId) {
      _cachedModelMeta = parsed;
      _cachedModelMetaAt = now;
      return _cachedModelMeta;
    }
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("rh_enhanced_engine.cjs:resolveEnhancedModelMeta", _swallowErr); }
  return { bindingId: DEFAULT_BINDING_ID, skuId: DEFAULT_SKU_ID };
}

async function getStorageCredentials(rhToken, baseUrl = DEFAULT_BASE_URL, signal) {
  const cleanBase = String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const headers = buildAuthHeaders(rhToken, cleanBase);
  const attempts = [
    { scene: "qc", delayMs: 0 },
    { scene: "qc", delayMs: 1200 },
    { scene: "quick_creation", delayMs: 0 },
  ];
  let lastDetail = "无响应";
  for (const att of attempts) {
    if (att.delayMs > 0) {
      await sleepWithAbort(att.delayMs, signal);
    }
    try {
      const resp = await fetch(`${cleanBase}/api/storage/getCredentials`, {
        method: "POST",
        headers,
        body: JSON.stringify(att.scene ? { scene: att.scene } : {}),
        signal,
      });
      const j = await resp.json().catch(() => null);
      if (j && j.code === 0 && j.data && j.data.accessKey && j.data.bucket) {
        return j.data;
      }
      const code = j && j.code !== undefined ? j.code : resp.status;
      const msg = (j && (j.msg || j.message)) || `HTTP ${resp.status}`;
      lastDetail = `scene=${att.scene} code=${code} msg=${msg}`;
      if (
        resp.status === 401 ||
        resp.status === 403 ||
        Number(code) === 401 ||
        Number(code) === 403 ||
        Number(code) === 412 ||
        /TOKEN_INVALID|TOKEN_MISSION|UNAUTHORIZED|登录|鉴权/i.test(String(msg))
      ) {
        throw new Error(`RH_TOKEN_EXPIRED:获取 RunningHub 上传凭证鉴权失败（${lastDetail}），请重新登录该 RH 网页席位`);
      }
    } catch (err) {
      if (err && /USER_STOPPED|RH_TOKEN_EXPIRED:/.test(String(err.message || err))) {
        throw err;
      }
      lastDetail = `scene=${att.scene} 网络异常: ${err && err.message ? err.message : String(err)}`;
    }
  }
  throw new Error(`获取 RunningHub 对象存储上传凭证失败（${lastDetail}）`);
}

async function uploadFileToRhStorage(filePath, rhToken, userScope = "", baseUrl = DEFAULT_BASE_URL, signal) {
  const creds = await getStorageCredentials(rhToken, baseUrl, signal);
  const fileBuf = await fsp.readFile(filePath);
  if (!fileBuf || fileBuf.length === 0) throw new Error(`参考文件为空: ${path.basename(filePath)}`);

  const ext = (path.extname(filePath) || ".png").toLowerCase();
  const md5 = crypto.createHash("md5").update(fileBuf).digest("hex");
  const prefix = userScope ? `${userScope}/uploads` : "uploads";
  const objectKey = `${prefix}/${md5}${ext}`;
  const contentType = inferMimeType(filePath);

  const rawEndpoint = String(creds.endpoint || "").trim();
  const epUrl = new URL(rawEndpoint.startsWith("http") ? rawEndpoint : `https://${rawEndpoint}`);
  const isPathStyle = String(creds.type || "").toLowerCase() === "minio";
  const host = isPathStyle ? epUrl.host : `${creds.bucket}.${epUrl.host}`;
  const canonicalUri = isPathStyle ? `/${encodeS3Path(creds.bucket)}/${encodeS3Path(objectKey)}` : `/${encodeS3Path(objectKey)}`;
  const putUrl = `${epUrl.protocol}//${host}${canonicalUri}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const region = String(creds.region || "ap-hongkong").trim() || "us-east-1";
  const service = "s3";
  const payloadHash = sha256Hex(fileBuf);

  const hdrObj = {
    "content-type": contentType,
    host,
    "x-amz-acl": "public-read",
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  if (creds.sessionToken) {
    hdrObj["x-amz-security-token"] = String(creds.sessionToken);
  }
  const signedHeaderKeys = Object.keys(hdrObj).sort();
  const canonicalHeaders = signedHeaderKeys.map((k) => `${k}:${hdrObj[k]}\n`).join("");
  const signedHeaders = signedHeaderKeys.join(";");

  const canonicalRequest = [
    "PUT",
    canonicalUri,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(Buffer.from(canonicalRequest, "utf8")),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${creds.secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, service);
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = hmacSha256(kSigning, stringToSign, "hex");

  const authHeader = `AWS4-HMAC-SHA256 Credential=${creds.accessKey}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const reqHeaders = {
    "Content-Type": contentType,
    "x-amz-acl": "public-read",
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    Authorization: authHeader,
  };
  if (creds.sessionToken) {
    reqHeaders["x-amz-security-token"] = String(creds.sessionToken);
  }

  const putResp = await fetch(putUrl, {
    method: "PUT",
    headers: reqHeaders,
    body: fileBuf,
    signal,
  });
  if (!putResp.ok) {
    const errTxt = (await putResp.text().catch(() => "")).slice(0, 160);
    throw new Error(`上传参考文件失败 (HTTP ${putResp.status}): ${errTxt}`);
  }

  if (creds.cdnDomain) {
    const cleanCdn = String(creds.cdnDomain).replace(/^https?:\/\//i, "").replace(/\/+$/, "");
    return `https://${cleanCdn}/${objectKey}`;
  }
  return putUrl;
}

function extractUserScopeFromJwt(rhToken) {
  try {
    const parts = String(rhToken || "").split(".");
    if (parts.length < 2) return "";
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return String(payload.username || payload.sub || "");
  } catch {
    return "";
  }
}

async function runRhEnhancedVideo({
  rhToken,
  baseUrl = DEFAULT_BASE_URL,
  prompt = "",
  images = [],
  audioPath = "",
  duration = 8,
  aspectRatio = "9:16",
  creationMode = "multimodal",
  audioMode = "native",
  generateCount = 1,
  outPath,
  signal,
  onProgress,
  preferFreeOnly = false,
  commitRetryDelaysMs = DEFAULT_COMMIT_RETRY_DELAYS_MS,
  pollIntervalMs = 4000,
  onTaskCreated,
}) {
  if (!rhToken) throw new Error("缺少 RH 网页登录凭证");
  if (!outPath) throw new Error("缺少输出文件路径");

  const cleanBase = String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const headers = buildAuthHeaders(rhToken, cleanBase);
  const userScope = extractUserScopeFromJwt(rhToken);
  const report = (pct, label) => {
    if (typeof onProgress === "function") {
      try {
        onProgress(pct, label);
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("rh_enhanced_engine.cjs:report", _swallowErr); }
    }
  };

  // 参考图缺一张就必须报错：静默跳过会让后面的图整体前移，提示词里的"第 N 张图"对不上，直接穿帮。
  const inputImages = (Array.isArray(images) ? images : []).filter((p) => p);
  const missingIdx = inputImages.findIndex((p) => !fs.existsSync(p));
  if (missingIdx >= 0) {
    throw new Error(`RH-Enhanced 找不到参考图（第 ${missingIdx + 1} 张）：${inputImages[missingIdx]}`);
  }

  report(8, "✨ RH-Enhanced 解析模型配置...");
  const meta = await resolveEnhancedModelMeta(rhToken, cleanBase, signal);

  const params = {
    prompt: String(prompt || "").trim(),
    aspectRatio: normalizeAspectRatio(aspectRatio),
    resolution: "0.346020761246",
    duration: Math.max(5, Math.min(15, Math.round(Number(duration) || 8))),
    audioMode: String(audioMode || "native").trim() || "native",
    creationMode: String(creationMode || "multimodal").trim() || "multimodal",
  };

  const validImages = inputImages.slice(0, 9);
  for (let i = 0; i < validImages.length; i++) {
    report(10 + Math.round(((i + 1) / Math.max(1, validImages.length)) * 12), `✨ RH-Enhanced 上传参考图 (${i + 1}/${validImages.length})...`);
    const url = await uploadFileToRhStorage(validImages[i], rhToken, userScope, cleanBase, signal);
    params[`refImage${i + 1}`] = url;
  }

  if (audioPath && fs.existsSync(audioPath)) {
    report(23, "✨ RH-Enhanced 上传参考音频...");
    params.refAudio1 = await uploadFileToRhStorage(audioPath, rhToken, userScope, cleanBase, signal);
  }

  const retryDelays = Array.isArray(commitRetryDelaysMs) ? commitRetryDelaysMs : DEFAULT_COMMIT_RETRY_DELAYS_MS;
  const maxRetries = retryDelays.length;
  let isFree = false;
  let taskId = "";

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (signal && signal.aborted) throw new Error("USER_STOPPED");

    const clientRequestId = crypto.randomUUID ? crypto.randomUUID() : crypto.randomBytes(16).toString("hex");
    const createRequest = {
      categoryId: "VIDEO",
      params,
      bindingId: meta.bindingId,
      skuId: meta.skuId,
      generateCount: Math.max(1, Math.min(4, Number(generateCount) || 1)),
      clientRequestId,
    };

    const retrySuffix = attempt > 0 ? `（第 ${attempt}/${maxRetries} 次重试）` : "";
    report(26, `✨ RH-Enhanced 预下单校验福利额度${retrySuffix}...`);
    const prepResp = await fetch(`${cleanBase}/qc-service/task/quick-creation/prepare`, {
      method: "POST",
      headers,
      body: JSON.stringify(createRequest),
      signal,
    });
    const prepJson = await prepResp.json().catch(() => null);
    if (!prepJson || prepJson.code !== 0 || !prepJson.data) {
      const errMsg = String((prepJson && (prepJson.msg || prepJson.message)) || `HTTP ${prepResp.status}`);
      if (NO_QUOTA_RE.test(errMsg)) {
        throw new Error(`RH_ENHANCED_NO_QUOTA:${errMsg}`);
      }
      if (attempt < maxRetries && isRetryableCommitError(errMsg, prepResp.status)) {
        const waitMs = Math.max(0, Number(retryDelays[attempt]) || 5000);
        const waitSec = Math.max(1, Math.round(waitMs / 1000));
        report(28, `✨ RH-Enhanced 上游队列繁忙，${waitSec}s 后自动重试 (${attempt + 1}/${maxRetries})...`);
        await sleepWithAbort(waitMs, signal);
        continue;
      }
      throw new Error(
        attempt > 0
          ? `RH-Enhanced 预下单失败（已重试 ${attempt} 次）：${errMsg}`
          : `RH-Enhanced 预下单失败：${errMsg}`
      );
    }

    const prepData = prepJson.data;
    isFree = Boolean(prepData.feePreview && prepData.feePreview.free);
    if (preferFreeOnly && !isFree) {
      throw new Error("RH_ENHANCED_NO_QUOTA:该账号今日免费视频额度已用完");
    }

    const prepareToken = String(prepData.prepareToken || prepData.token || "");
    const quoteId = String(prepData.quoteId || prepareToken || "");
    if (!prepareToken) {
      throw new Error("RH-Enhanced 预下单未返回 prepareToken");
    }

    report(
      30,
      isFree
        ? `🎁 RH-Enhanced 提交每日免费生成任务${retrySuffix}...`
        : `✨ RH-Enhanced 提交云端生成任务${retrySuffix}...`
    );
    const commitBody = {
      prepareToken,
      createRequest,
      ...(quoteId ? { quoteId } : {}),
    };
    if (signal && signal.aborted) throw new Error("USER_STOPPED");
    // 正式提交不跟着「停止」掐断：掐断后云端照样扣费，我们却拿不到任务编号，既停不掉也收不回成片
    let commitResp;
    let commitJson = null;
    try {
      commitResp = await fetch(`${cleanBase}/qc-service/task/quick-creation/commit`, {
        method: "POST",
        headers,
        body: JSON.stringify(commitBody),
        signal: AbortSignal.timeout(90000),
      });
      commitJson = await commitResp.json();
    } catch (err) {
      if (err && err.name === "TimeoutError") {
        throw new Error("提交后 90 秒没有回应，云端可能已经收到任务。请先到 RunningHub 的任务列表确认，再决定要不要重跑，避免重复扣费");
      }
      if (!commitResp) throw err;
    }
    const commitData = commitJson && commitJson.code === 0 ? commitJson.data : null;
    taskId = String((commitData && (commitData.taskId || commitData.id)) || "");
    if (taskId) break;

    const errMsg = String((commitJson && (commitJson.msg || commitJson.message)) || `HTTP ${commitResp.status}`);
    if (NO_QUOTA_RE.test(errMsg)) {
      throw new Error(`RH_ENHANCED_NO_QUOTA:${errMsg}`);
    }
    if (attempt < maxRetries && isRetryableCommitError(errMsg, commitResp.status)) {
      const waitMs = Math.max(0, Number(retryDelays[attempt]) || 5000);
      const waitSec = Math.max(1, Math.round(waitMs / 1000));
      report(30, `✨ RH-Enhanced 上游队列繁忙，${waitSec}s 后自动重试 (${attempt + 1}/${maxRetries})...`);
      await sleepWithAbort(waitMs, signal);
      continue;
    }
    throw new Error(
      attempt > 0
        ? `RH-Enhanced 提交失败（已重试 ${attempt} 次）：${errMsg}`
        : `RH-Enhanced 提交失败：${errMsg}`
    );
  }

  if (typeof onTaskCreated === "function") onTaskCreated({ taskId, baseUrl: cleanBase, authHeaders: headers, isFree });
  const collected = await collectRhEnhancedVideo({ taskId, baseUrl: cleanBase, authHeaders: headers, outPath, signal, onProgress, pollIntervalMs });
  return { ...collected, isFree };
}

async function fetchTaskRecord(taskId, baseUrl, authHeaders, signal) {
  const resp = await fetch(`${baseUrl}/qc-service/task/quick-creation/batchStatus`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ taskIds: [taskId] }),
    signal,
  }).catch(() => null);
  const json = resp ? await resp.json().catch(() => null) : null;
  const data = json && json.code === 0 ? json.data : null;
  const list = Array.isArray(data) ? data : Array.isArray(data && data.records) ? data.records : [];
  return list.find((it) => String((it && (it.taskId || it.id)) || "") === taskId) || list[0] || null;
}

const STOPPED_STATUS_RE = /^(FAILED|ERROR|CANCELLED|CANCELED)$/;

/**
 * 请云端停掉任务，并核对是不是真的停了。
 * RunningHub 网站自己的快捷创作视频没有「取消」按钮，也没有专门接口，这里用网站通用的任务取消接口试一次；
 * 只有查到状态真的变成取消/失败才算停了，绝不因为请求发出去了就说停了。
 */
async function stopRhEnhancedTask({ taskId, baseUrl = DEFAULT_BASE_URL, authHeaders, checks = 4, checkIntervalMs = 2000 }) {
  const cleanBase = String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const resp = await fetch(`${cleanBase}/task/cancel`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ taskId }),
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  const json = resp && resp.ok ? await resp.json().catch(() => null) : null;
  const accepted = Boolean(json && json.code === 0);
  for (let i = 0; i < (accepted ? checks : 1); i++) {
    if (i > 0) await sleepWithAbort(checkIntervalMs);
    const rec = await fetchTaskRecord(taskId, cleanBase, authHeaders, AbortSignal.timeout(8000));
    if (rec && STOPPED_STATUS_RE.test(String(rec.taskStatus || rec.status || "").toUpperCase())) return { stopped: true };
  }
  return { stopped: false };
}

// 凭任务编号等结果并下载。刚提交完、停止后补收、工作台重启后接着取，都走这里；只查询，不提交
async function collectRhEnhancedVideo({ taskId, baseUrl = DEFAULT_BASE_URL, authHeaders: headers, outPath, signal, onProgress, pollIntervalMs = 4000 }) {
  const cleanBase = String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const report = (pct, label) => {
    if (typeof onProgress !== "function") return;
    try {
      onProgress(pct, label);
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("rh_enhanced_engine.cjs:collectReport", _swallowErr); }
  };
  const pollStart = Date.now();
  const maxWaitMs = 25 * 60 * 1000;
  const pollStepMs = Math.max(10, Number(pollIntervalMs) || 4000);
  let videoUrl = "";

  while (Date.now() - pollStart < maxWaitMs) {
    if (signal && signal.aborted) throw new Error("USER_STOPPED");
    await sleepWithAbort(pollStepMs, signal);
    if (signal && signal.aborted) throw new Error("USER_STOPPED");

    const rec = await fetchTaskRecord(taskId, cleanBase, headers, signal);

    const elapsedSec = Math.round((Date.now() - pollStart) / 1000);
    if (rec) {
      let outputs = Array.isArray(rec.outputList) ? rec.outputList : [];
      if (!outputs.length && rec.taskResult) {
        try {
          const parsed = typeof rec.taskResult === "string" ? JSON.parse(rec.taskResult) : rec.taskResult;
          if (Array.isArray(parsed)) outputs = parsed;
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("rh_enhanced_engine.cjs:collectRhEnhancedVideo", _swallowErr); }
      }
      const stStr = String(rec.taskStatus || rec.status || (outputs.length ? "SUCCESS" : "RUNNING")).toUpperCase();
      if (outputs.length > 0) {
        const first = outputs[0];
        const url = String((first && (first.fileUrl || first.url || first.filePreviewUrl)) || "");
        if (url) {
          videoUrl = url;
          break;
        }
      }
      if (STOPPED_STATUS_RE.test(stStr)) {
        throw new Error(`RH-Enhanced 生成失败：${rec.errorMessage || rec.failMsg || rec.errorMsg || stStr}`);
      }
      const rawProg = Number(rec.progress ?? rec.taskProgress ?? rec.percent);
      const pct = Number.isFinite(rawProg) && rawProg > 0 && rawProg < 100
        ? Math.max(32, Math.min(93, Math.round(rawProg)))
        : Math.min(92, Math.max(32, Math.round(32 + 60 * (1 - Math.exp(-elapsedSec / 140)))));
      report(pct, `✨ RH-Enhanced 生成中 (${elapsedSec}s)...`);
    } else {
      const pct = Math.min(90, Math.max(32, Math.round(32 + 58 * (1 - Math.exp(-elapsedSec / 150)))));
      report(pct, `✨ RH-Enhanced 排队/生成中 (${elapsedSec}s)...`);
    }
  }

  if (!videoUrl) {
    throw new Error("RH-Enhanced 生成超时（超过 25 分钟未返回成片）");
  }

  report(95, "✨ RH-Enhanced 正在下载成片...");
  // 生成已经扣费，下载偶尔断一次不能让整条作废
  let arrBuf = null;
  let dlErr = "";
  for (let attempt = 0; attempt < 3 && !arrBuf; attempt++) {
    if (attempt > 0) await sleepWithAbort(Math.min(3000, pollStepMs), signal);
    try {
      const dlResp = await fetch(videoUrl, { signal });
      if (!dlResp.ok) throw new Error(`HTTP ${dlResp.status}`);
      const buf = await dlResp.arrayBuffer();
      if (!buf || buf.byteLength < 4096) throw new Error(`文件异常过小 (${buf ? buf.byteLength : 0}B)`);
      arrBuf = buf;
    } catch (err) {
      if (signal && signal.aborted) throw new Error("USER_STOPPED");
      dlErr = (err && err.message) || String(err);
    }
  }
  if (!arrBuf) throw new Error(`云端已经生成好，但下载失败：${dlErr}。任务编号 ${taskId}，可以到 RunningHub 网站下载，不用重跑`);

  await fsp.mkdir(path.dirname(outPath), { recursive: true });
  const tmpPath = `${outPath}.part_${process.pid}_${Date.now()}`;
  await fsp.writeFile(tmpPath, Buffer.from(arrBuf));
  await fsp.rename(tmpPath, outPath);

  return {
    outPath,
    taskId,
    costSec: Math.max(1, Math.round((Date.now() - pollStart) / 1000)),
  };
}

module.exports = {
  TARGET_MODEL_KEY,
  DEFAULT_BINDING_ID,
  DEFAULT_SKU_ID,
  DEFAULT_COMMIT_RETRY_DELAYS_MS,
  extractEnhancedModelMetaFromResponse,
  isRetryableCommitError,
  buildAuthHeaders,
  runRhEnhancedVideo,
  collectRhEnhancedVideo,
  stopRhEnhancedTask,
  normalizeAspectRatio,
};
