"use strict";
const { swallow: __swallow } = require("./main/core/swallow.cjs");
/**
 * 内置零依赖 Colab MiniMax H3 双协议本地网关 (colab_gateway_builtin.cjs)
 * --------------------------------------------------------------------------
 * 专为解决外部用户电脑未安装 Python / 未安装 requests 库 / 独立分发文件夹时
 * 无法启动本机 127.0.0.1:18188 网关的问题。直接基于 Electron 内置 Node.js 运行时提供：
 * 1) RunningHub OpenAPI 兼容协议 (/uc/..., /api/..., /task/openapi/...)
 * 2) ComfyUI 原生 API 协议 (/prompt, /upload/image, /history, /queue, /view, /gateway/config)
 * 3) 单机隧道直连 (trycloudflare.com) 与 Cloudflare 弹性集群总控 (workers.dev) 双模式
 * 4) 干爽去BGM终极版自动唱歌适配（有外部音频时自动旁路 #450 去伴奏节点，保留完整音乐伴奏）
 */

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const os = require("node:os");
const { Readable } = require("node:stream");
const { isGDriveBridgeUrl, createGDriveBridgeScheduler } = require("./gdrive_bridge_engine.cjs");

const IMAGE_NODE_MAP = [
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

function isClusterHubUrl(url) {
  const u = String(url || "").trim().toLowerCase();
  if (!u) return false;
  return u.includes("workers.dev") || u.includes("cluster");
}

function parseClusterAuthFromUrl(rawUrl) {
  const u = String(rawUrl || "").trim().replace(/\/+$/, "");
  let userName = "";
  let accessKey = "";
  try {
    const parsed = new URL(u);
    if (parsed.searchParams.get("user")) userName = parsed.searchParams.get("user").trim();
    if (parsed.searchParams.get("key")) accessKey = parsed.searchParams.get("key").trim();
    let p = parsed.pathname.replace(/\/+$/, "");
    const m = p.match(/^\/@([^/]+)(\/.*)?$/);
    if (m) {
      const tokenPart = decodeURIComponent(m[1] || "");
      p = m[2] || "";
      const colonIdx = tokenPart.indexOf(":");
      if (colonIdx >= 0) {
        userName = tokenPart.slice(0, colonIdx).trim() || userName;
        accessKey = tokenPart.slice(colonIdx + 1).trim() || accessKey;
      } else {
        userName = tokenPart.trim() || userName;
      }
    }
    const cleanU = `${parsed.protocol}//${parsed.host}${p}`.replace(/\/+$/, "");
    return { cleanHubUrl: cleanU, userName, accessKey };
  } catch {
    return { cleanHubUrl: u, userName: "", accessKey: "" };
  }
}

function stripCleanBgmNode(wf) {
  if (wf && typeof wf === "object" && "450" in wf) {
    delete wf["450"];
    if (wf["364"] && wf["364"].inputs) {
      wf["364"].inputs.audio = ["254", 0];
    }
  }
  return wf;
}

function sanitizeComfyPrompt(wf, disableLowvramNodes = true) {
  if (!wf || typeof wf !== "object") return wf;
  for (const kId of Object.keys(wf)) {
    const ct = String(wf[kId]?.class_type || "");
    if (ct.includes("忽略多组") || ct === "Fast Groups Bypasser (rgthree)" || ct === "Fast Groups Muter (rgthree)" || ct === "Note") {
      delete wf[kId];
    }
  }
  // 旁路 MiniMaxH3MemoryEfficientSageAttentionPatch：Colab G4 (RTX PRO 6000 / 95GB) 无需省显存补丁且 sageattention 版本/架构校验会报错
  for (const kId of Object.keys(wf)) {
    const nd = wf[kId];
    if (nd && typeof nd === "object" && String(nd.class_type || "") === "MiniMaxH3MemoryEfficientSageAttentionPatch") {
      const upstreamModel = nd.inputs?.model;
      if (Array.isArray(upstreamModel) && upstreamModel.length >= 2) {
        for (const otherNd of Object.values(wf)) {
          if (!otherNd || typeof otherNd !== "object" || !otherNd.inputs) continue;
          for (const [inpK, inpV] of Object.entries(otherNd.inputs)) {
            if (Array.isArray(inpV) && inpV.length >= 1 && String(inpV[0]) === kId) {
              otherNd.inputs[inpK] = [...upstreamModel];
            }
          }
        }
        delete wf[kId];
      }
    }
  }
  if (disableLowvramNodes) {
    const modelRef = "403" in wf ? ["403", 0] : "401" in wf ? ["401", 0] : "333" in wf ? ["333", 0] : null;
    if (modelRef) {
      for (const targetId of ["261", "397"]) {
        if (wf[targetId] && wf[targetId].inputs) {
          wf[targetId].inputs.model = [...modelRef];
        }
      }
      delete wf["329"];
    }
    if (wf["53"] && wf["53"].inputs) {
      wf["53"].inputs.strength_model = 0.75;
    }
    if (wf["261"] && wf["261"].inputs && wf["261"].class_type === "BasicScheduler") {
      const curSteps = parseInt(wf["261"].inputs.steps, 10);
      if (isNaN(curSteps) || curSteps <= 0) {
        wf["261"].inputs.steps = 10;
      }
    }
    if (wf["333"] && wf["333"].inputs && "shift_video" in wf["333"].inputs) {
      const curShift = parseFloat(wf["333"].inputs.shift_video);
      if (isNaN(curShift) || curShift <= 0) {
        wf["333"].inputs.shift_video = 12.0;
      }
    }
    if (wf["332"] && wf["332"].inputs) {
      wf["332"].inputs.verbose = false;
      wf["332"].inputs.start_percent = 0.25;
      wf["332"].inputs.end_percent = 0.70;
      if ("tau" in wf["332"].inputs && !("selection.tau" in wf["332"].inputs)) {
        wf["332"].inputs["selection.tau"] = wf["332"].inputs.tau;
        delete wf["332"].inputs.tau;
      }
    }
  }

  let h3RefNodeId = "265" in wf ? "265" : null;
  if (!h3RefNodeId) {
    for (const [kId, kNd] of Object.entries(wf)) {
      const kCt = String(kNd?.class_type || "");
      if (
        kNd &&
        typeof kNd === "object" &&
        (kCt.includes("MiniMaxH3ReferenceToVideo") || kCt.includes("MiniMaxH3AudioConditioning"))
      ) {
        h3RefNodeId = kId;
        break;
      }
    }
  }

  let dynamicImgMap = [...IMAGE_NODE_MAP];
  if (h3RefNodeId && wf[h3RefNodeId] && wf[h3RefNodeId].inputs) {
    const refInps = wf[h3RefNodeId].inputs;
    const foundPairs = [];
    for (let idx = 0; idx < 9; idx++) {
      const rk = `ref_images.ref_image_${idx}`;
      const val = refInps[rk];
      if (Array.isArray(val) && val.length >= 1) {
        foundPairs.push([String(val[0]), rk]);
      }
    }
    if (foundPairs.length > 0) dynamicImgMap = foundPairs;
  }

  for (const [nid, refKey] of dynamicImgMap) {
    const imgVal = String(wf[nid]?.inputs?.image ?? "None").trim();
    if (!imgVal || imgVal === "None") {
      delete wf[nid];
      if (h3RefNodeId && wf[h3RefNodeId]?.inputs) {
        delete wf[h3RefNodeId].inputs[refKey];
      }
    } else if (h3RefNodeId && wf[h3RefNodeId]?.inputs) {
      wf[h3RefNodeId].inputs[refKey] = [nid, 0];
    }
  }

  if (h3RefNodeId && wf[h3RefNodeId]?.inputs) {
    const refInps = wf[h3RefNodeId].inputs;
    for (const rk of Object.keys(refInps).filter((k) => k.startsWith("ref_videos."))) {
      const val = refInps[rk];
      const vnid = Array.isArray(val) && val.length >= 1 ? String(val[0]) : "";
      const vidVal = vnid ? String(wf[vnid]?.inputs?.video ?? "").trim() : "";
      if (!vidVal || vidVal === "None") {
        delete refInps[rk];
        if (vnid) delete wf[vnid];
      }
    }
  }

  let hasActiveExternalAudio = false;
  if (h3RefNodeId && wf[h3RefNodeId]?.inputs) {
    const refInps = wf[h3RefNodeId].inputs;
    let audKeys = Object.keys(refInps).filter((k) => k.startsWith("ref_audios."));
    if (audKeys.length === 0 && "48" in wf) {
      audKeys = ["ref_audios.ref_audio_0"];
      refInps["ref_audios.ref_audio_0"] = ["48", 0];
    }
    for (const rk of audKeys) {
      const val = refInps[rk];
      const anid = Array.isArray(val) && val.length >= 1 ? String(val[0]) : "";
      const audVal = anid ? String(wf[anid]?.inputs?.audio ?? "None").trim() : "None";
      if (!audVal || audVal === "None") {
        delete refInps[rk];
        if (anid) delete wf[anid];
      } else {
        refInps[rk] = [anid, 0];
        hasActiveExternalAudio = true;
      }
    }
    if (Array.isArray(refInps.drive_audio) && refInps.drive_audio.length >= 1) {
      const anid = String(refInps.drive_audio[0]);
      const audVal = anid ? String(wf[anid]?.inputs?.audio ?? "None").trim() : "None";
      if (!audVal || audVal === "None") {
        delete refInps.drive_audio;
        if (anid) delete wf[anid];
      } else {
        hasActiveExternalAudio = true;
      }
    }
  } else if ("48" in wf) {
    const audVal = String(wf["48"]?.inputs?.audio ?? "None").trim();
    if (!audVal || audVal === "None") {
      delete wf["48"];
    } else {
      hasActiveExternalAudio = true;
    }
  }

  if (hasActiveExternalAudio) {
    stripCleanBgmNode(wf);
  }

  const deletedEmptyIds = new Set();
  for (const kId of Object.keys(wf)) {
    const nd = wf[kId];
    if (!nd || typeof nd !== "object") continue;
    const ct = String(nd.class_type || "");
    const inps = nd.inputs || {};
    if (ct === "LoadAudio" && ["", "None"].includes(String(inps.audio ?? "None").trim())) {
      delete wf[kId];
      deletedEmptyIds.add(kId);
    } else if ((ct === "VHS_LoadVideo" || ct === "LoadVideo") && ["", "None"].includes(String(inps.video ?? "").trim())) {
      delete wf[kId];
      deletedEmptyIds.add(kId);
    } else if (ct === "LoadImage" && ["", "None"].includes(String(inps.image ?? "None").trim())) {
      delete wf[kId];
      deletedEmptyIds.add(kId);
    }
  }

  if (deletedEmptyIds.size > 0) {
    for (const nd of Object.values(wf)) {
      if (!nd || typeof nd !== "object" || !nd.inputs) continue;
      for (const [inpKey, inpVal] of Object.entries(nd.inputs)) {
        if (Array.isArray(inpVal) && inpVal.length >= 1 && deletedEmptyIds.has(String(inpVal[0]))) {
          delete nd.inputs[inpKey];
        }
      }
    }
  }

  return wf;
}

function createBuiltinColabGateway({ workflowRootDir, appDir, localApiToken = "" }) {
  const configDir = path.join(workflowRootDir, "workspace_data", "config");
  const cacheUploadDir = path.join(workflowRootDir, "workspace_data", "cache", "cluster_uploads");
  const clientIdPath = path.join(configDir, ".colab_client_identity.json");

  function getOrCreateClientIdentity() {
    try {
      if (fs.existsSync(clientIdPath)) {
        const data = JSON.parse(fs.readFileSync(clientIdPath, "utf8"));
        const cid = String(data.client_id || "").trim();
        const lbl = String(data.client_label || "").trim();
        if (cid && cid.length >= 8) {
          return { clientId: cid, clientLabel: lbl || cid.slice(0, 8) };
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:getOrCreateClientIdentity", _swallowErr); }
    const hostStr = os.hostname() || "PC";
    const userStr = process.env.USERNAME || process.env.USER || "Member";
    const rawUid = crypto.randomBytes(5).toString("hex");
    const safePrefix = `${userStr}_${hostStr}`.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12) || "User";
    const cid = `${safePrefix}_${rawUid}`;
    const lbl = `${userStr}@${hostStr} (${rawUid.slice(0, 6)})`;
    try {
      fs.mkdirSync(path.dirname(clientIdPath), { recursive: true });
      fs.writeFileSync(clientIdPath, JSON.stringify({ client_id: cid, client_label: lbl }, null, 2), "utf8");
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:getOrCreateClientIdentity", _swallowErr); }
    return { clientId: cid, clientLabel: lbl };
  }

  const { clientId: CLIENT_ID, clientLabel: CLIENT_LABEL } = getOrCreateClientIdentity();
  const gdriveBridge = createGDriveBridgeScheduler({
    workflowRootDir,
    clientId: CLIENT_ID,
    clientLabel: CLIENT_LABEL,
  });

  const initGdCfg = gdriveBridge.loadConfig();
  const state = {
    server: null,
    port: 18188,
    colabUrl: initGdCfg.mode === "gdrive" && initGdCfg.folders.length > 0 ? "gdrive://pool" : "",
    fastUrl: "",
    proxyToken: "",
    hasCleanBgmCache: new Map(),
    localFiles: new Map(),
    nodeUploadedMap: new Map(),
    clusterTasks: new Map(),
    myOwnedTasks: new Set(),
  };

  function resolveWorkflowJsonPath(customPath = "") {
    const candidates = [];
    if (customPath && String(customPath).trim()) {
      candidates.push(String(customPath).trim());
    }
    candidates.push(
      path.join(workflowRootDir, "workspace_data", "config", "干爽去BGM终极版.json"),
      path.join(workflowRootDir, "core", "workflows", "干爽去BGM终极版.json"),
      path.join(appDir, "干爽去BGM终极版.json"),
      path.join(__dirname, "干爽去BGM终极版.json")
    );
    for (const p of candidates) {
      try {
        if (p && fs.existsSync(p) && fs.statSync(p).isFile()) return p;
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:resolveWorkflowJsonPath", _swallowErr); }
    }
    return candidates[0];
  }

  function buildComfyPrompt(nodeInfoList = [], customJsonPath = "", workflowId = "") {
    const wfIdStr = String(workflowId || "").trim();
    let effCustomPath = String(customJsonPath || "").trim();
    if (effCustomPath && wfIdStr && wfIdStr !== "2112081804660781057" && /干爽去BGM终极版\.json$/i.test(effCustomPath)) {
      effCustomPath = "";
    }
    let wf = null;
    if (!effCustomPath && wfIdStr && wfIdStr !== "2112081804660781057") {
      for (const tplPath of [
        path.join(appDir, "workflow_templates.json"),
        path.join(__dirname, "workflow_templates.json"),
      ]) {
        try {
          if (fs.existsSync(tplPath)) {
            const tplMap = JSON.parse(fs.readFileSync(tplPath, "utf8").replace(/^\uFEFF/, ""));
            if (tplMap && tplMap[wfIdStr]) {
              wf =
                typeof tplMap[wfIdStr] === "string"
                  ? JSON.parse(tplMap[wfIdStr])
                  : JSON.parse(JSON.stringify(tplMap[wfIdStr]));
              break;
            }
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:buildComfyPrompt", _swallowErr); }
      }
    }
    if (!wf) {
      const targetPath = resolveWorkflowJsonPath(effCustomPath);
      wf = JSON.parse(fs.readFileSync(targetPath, "utf8").replace(/^\uFEFF/, ""));
    }
    if (wf && typeof wf === "object" && wf.prompt && typeof wf.prompt === "object") {
      wf = wf.prompt;
    }
    for (const item of nodeInfoList || []) {
      let nid = String(item.nodeId || "").trim();
      const fname = String(item.fieldName || "").trim();
      const fval = item.fieldValue;
      if (nid && fname) {
        if (!wf[nid] && fname === "audio" && wf["48"]) {
          nid = "48";
        }
        if (wf[nid] && wf[nid].inputs) {
          wf[nid].inputs[fname] = fval;
        }
      }
    }
    for (const kNd of Object.values(wf)) {
      if (kNd && typeof kNd === "object" && kNd.class_type === "VHS_VideoCombine" && kNd.inputs) {
        kNd.inputs.filename_prefix = `H3_${CLIENT_ID.slice(0, 10)}_`;
      }
    }
    const isCleanBgmArch = Boolean("397" in wf && "333" in wf);
    return sanitizeComfyPrompt(wf, isCleanBgmArch);
  }

  function getAuthHeadersAndBase() {
    let rawUrl = String(state.colabUrl || "").trim();
    const headers = {};
    if (rawUrl.includes("?")) {
      try {
        const u = new URL(rawUrl);
        const k = u.searchParams.get("key");
        if (k) headers["X-Cluster-Key"] = k.trim();
        rawUrl = `${u.protocol}//${u.host}${u.pathname}`;
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:getAuthHeadersAndBase", _swallowErr); }
    }
    if (state.proxyToken && !isClusterHubUrl(rawUrl)) {
      headers["Cookie"] = `colab-runtime-proxy-token=${state.proxyToken}`;
    }
    return { headers, base: rawUrl.replace(/\/+$/, "") };
  }

  async function fetchWithTimeout(url, opts = {}, timeoutMs = 15000) {
    const { headers: baseHeaders } = getAuthHeadersAndBase();
    const mergedHeaders = { ...baseHeaders, ...(opts.headers || {}) };
    return fetch(url, {
      ...opts,
      headers: mergedHeaders,
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  async function upstreamHasCleanBgm(nodeBase) {
    if (state.hasCleanBgmCache.has(nodeBase)) return state.hasCleanBgmCache.get(nodeBase);
    try {
      const r = await fetchWithTimeout(`${nodeBase}/object_info/H3CleanBGMKeepSFX`, { method: "GET" }, 5000);
      if (r.ok) {
        const data = await r.json();
        const hasNode = Boolean(data && typeof data === "object" && "H3CleanBGMKeepSFX" in data);
        state.hasCleanBgmCache.set(nodeBase, hasNode);
        return hasNode;
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:upstreamHasCleanBgm", _swallowErr); }
    return false;
  }

  async function getNodeVramGb(nodeBase) {
    try {
      const r = await fetchWithTimeout(`${nodeBase}/system_stats`, { method: "GET" }, 5000);
      if (r.ok) {
        const j = await r.json();
        const devs = j.devices || [];
        if (devs.length > 0 && devs[0].vram_total) {
          return Number(devs[0].vram_total) / (1024 ** 3);
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:getNodeVramGb", _swallowErr); }
    return 96.0;
  }

  async function adaptWorkflowForNodeVram(nodeBase, wf) {
    const vramGb = await getNodeVramGb(nodeBase);
    const modelTail = "403" in wf ? ["403", 0] : "401" in wf ? ["401", 0] : "333" in wf ? ["333", 0] : ["329", 0];
    if (vramGb >= 45.0) {
      if ("333" in wf) {
        for (const targetId of ["261", "397"]) {
          if (wf[targetId] && wf[targetId].inputs && "model" in wf[targetId].inputs) {
            wf[targetId].inputs.model = ["333", 0];
          }
        }
        delete wf["401"];
        delete wf["403"];
        delete wf["329"];
      } else if (wf["397"] && wf["397"].inputs) {
        wf["397"].inputs.model = modelTail;
      }
      if (wf["397"] && wf["397"].inputs) {
        wf["397"].inputs.upscaler_unload = false;
        if (wf["397"].inputs.upscaler_model === "minimax_h3_latent_upscaler_3d_fp16_V2.safetensors") {
          wf["397"].inputs.upscaler_model = "h3_upscaler_lms_v0.1.safetensors";
        }
      }
    } else {
      if (wf["401"]?.inputs) {
        wf["401"].inputs.chunks = 4;
        wf["401"].inputs.seq_threshold = 2048;
      }
      if (wf["403"]?.inputs) {
        wf["403"].inputs.head_chunks = 8;
      }
      if (wf["397"]?.inputs) {
        wf["397"].inputs.model = modelTail;
        wf["397"].inputs.highres_tiling = true;
        wf["397"].inputs.upscaler_unload = true;
        if (wf["397"].inputs.upscaler_model === "minimax_h3_latent_upscaler_3d_fp16_V2.safetensors") {
          wf["397"].inputs.upscaler_model = "h3_upscaler_lms_v0.1.safetensors";
        }
      }
    }
    return wf;
  }

  function replaceMultipartFieldAndFilename(rawBuf, uniquePrefix) {
    let buf = rawBuf;
    const fileField = Buffer.from('name="file"');
    const imgField = Buffer.from('name="image"');
    const fIdx = buf.indexOf(fileField);
    if (fIdx >= 0) {
      buf = Buffer.concat([buf.subarray(0, fIdx), imgField, buf.subarray(fIdx + fileField.length)]);
    }
    const fnMarker = Buffer.from('filename="');
    const fnIdx = buf.indexOf(fnMarker);
    if (fnIdx >= 0) {
      const insertPos = fnIdx + fnMarker.length;
      const prefixBuf = Buffer.from(uniquePrefix, "utf8");
      buf = Buffer.concat([buf.subarray(0, insertPos), prefixBuf, buf.subarray(insertPos)]);
    }
    return buf;
  }

  async function uploadRawMultipartToNode(nodeBase, rawBody, ctype) {
    const bodyHash = crypto.createHash("sha1").update(rawBody).digest("hex").slice(0, 8);
    const uniqueTag = `${CLIENT_ID.slice(0, 10)}_${bodyHash}_`;
    const modifiedBody = replaceMultipartFieldAndFilename(rawBody, uniqueTag);
    let lastErr = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await fetchWithTimeout(
          `${nodeBase}/upload/image`,
          {
            method: "POST",
            headers: { "Content-Type": ctype },
            body: modifiedBody,
          },
          120000
        );
        if (r.ok) {
          const upData = await r.json();
          const fname = upData.name || "";
          const sub = upData.subfolder || "";
          return sub ? `${sub}/${fname}` : fname;
        }
        lastErr = (await r.text().catch(() => "")).slice(0, 200);
      } catch (e) {
        lastErr = String(e?.message || e);
      }
      await new Promise((res) => setTimeout(res, 800 * (attempt + 1)));
    }
    throw new Error(`Upload to ${nodeBase} failed: ${lastErr}`);
  }

  function saveClusterUpload(virtName, rawBody, ctype) {
    state.localFiles.set(virtName, { rawBody, ctype });
    try {
      fs.mkdirSync(cacheUploadDir, { recursive: true });
      fs.writeFileSync(path.join(cacheUploadDir, `${virtName}.bin`), rawBody);
      fs.writeFileSync(path.join(cacheUploadDir, `${virtName}.ctype`), ctype, "utf8");
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:saveClusterUpload", _swallowErr); }
  }

  function getClusterUpload(virtName) {
    if (state.localFiles.has(virtName)) return state.localFiles.get(virtName);
    try {
      const binP = path.join(cacheUploadDir, `${virtName}.bin`);
      const ctP = path.join(cacheUploadDir, `${virtName}.ctype`);
      if (fs.existsSync(binP) && fs.existsSync(ctP)) {
        const meta = {
          rawBody: fs.readFileSync(binP),
          ctype: fs.readFileSync(ctP, "utf8").trim(),
        };
        state.localFiles.set(virtName, meta);
        return meta;
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:getClusterUpload", _swallowErr); }
    return null;
  }

  async function releaseClusterTicket(taskCtx, completed = false) {
    if (!taskCtx || taskCtx.released) return;
    taskCtx.released = true;
    try {
      await fetchWithTimeout(
        `${taskCtx.hub_url}/cluster/release`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ticketId: taskCtx.ticket_id, completed }),
        },
        5000
      );
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:releaseClusterTicket", _swallowErr); }
  }

  async function dispatchPromptToAssignedNode(taskCtx) {
    const nodeBase = String(taskCtx.tunnel_url || "").trim().replace(/\/+$/, "");
    if (!nodeBase) return false;

    let r = null;
    let errText = "";
    for (let uploadAttempt = 0; uploadAttempt < 2; uploadAttempt++) {
      let wf = JSON.parse(JSON.stringify(taskCtx.comfy_prompt));
      for (const nObj of Object.values(wf)) {
        if (!nObj || typeof nObj !== "object" || !nObj.inputs) continue;
        for (const [k, v] of Object.entries(nObj.inputs)) {
          if (typeof v === "string" && v.startsWith("cluster_ref_")) {
            const fMeta = getClusterUpload(v);
            if (!fMeta) {
              taskCtx.status = "FAILED";
              taskCtx.error_msg = `Invalid image file: ${v} (custom_validation_failed LoadImage)`;
              return false;
            }
            const cacheKey = `${nodeBase}||${v}`;
            if (state.nodeUploadedMap.has(cacheKey) && uploadAttempt === 0) {
              nObj.inputs[k] = state.nodeUploadedMap.get(cacheKey);
            } else {
              const realFn = await uploadRawMultipartToNode(nodeBase, fMeta.rawBody, fMeta.ctype);
              state.nodeUploadedMap.set(cacheKey, realFn);
              nObj.inputs[k] = realFn;
            }
          }
        }
      }

      if (!(await upstreamHasCleanBgm(nodeBase))) {
        wf = stripCleanBgmNode(wf);
      }
      wf = await adaptWorkflowForNodeVram(nodeBase, wf);

      r = await fetchWithTimeout(
        `${nodeBase}/prompt`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt: wf }),
        },
        60000
      );
      if (!r.ok) {
        errText = await r.text().catch(() => "");
        if (errText.includes("H3CleanBGMKeepSFX")) {
          state.hasCleanBgmCache.set(nodeBase, false);
          wf = stripCleanBgmNode(wf);
          r = await fetchWithTimeout(
            `${nodeBase}/prompt`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ prompt: wf }),
            },
            60000
          );
          if (!r.ok) errText = await r.text().catch(() => "");
        }
      }
      if (!r.ok && (errText.includes("Invalid image file") || errText.includes("LoadImage")) && uploadAttempt === 0) {
        for (const ck of Array.from(state.nodeUploadedMap.keys())) {
          if (ck.startsWith(`${nodeBase}||`)) state.nodeUploadedMap.delete(ck);
        }
        continue;
      }
      break;
    }

    if (!r || !r.ok) {
      taskCtx.status = "FAILED";
      taskCtx.error_msg = `Node ${taskCtx.node_id || ""} prompt error: ${errText.slice(0, 250)}`;
      return false;
    }

    const respData = await r.json();
    const promptId = respData.prompt_id || "";
    taskCtx.prompt_id = promptId;
    taskCtx.status = "RUNNING";
    try {
      await fetchWithTimeout(
        `${taskCtx.hub_url}/cluster/touch`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ticketId: taskCtx.ticket_id, promptId }),
        },
        5000
      );
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:dispatchPromptToAssignedNode", _swallowErr); }
    return true;
  }

  function sendJson(res, payload, status = 200) {
    const body = Buffer.from(JSON.stringify(payload), "utf8");
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": String(body.length),
    });
    res.end(body);
  }

  function readRawBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => resolve(Buffer.concat(chunks)));
      req.on("error", reject);
    });
  }

  async function handleRequest(req, res) {
    // SEC-261107: 仅允许本机无 Origin 调用
    const host = String(req.headers.host || "");
    if (host !== `127.0.0.1:${state.port}` && host !== `localhost:${state.port}`) {
      res.writeHead(403);
      res.end("Forbidden host");
      return;
    }
    if (req.headers.origin || req.method === "OPTIONS") {
      res.writeHead(403);
      res.end("Forbidden origin");
      return;
    }

    const { base } = getAuthHeadersAndBase();
    const reqUrl = String(req.url || "/");
    const pathname = reqUrl.split("?")[0];

    if (req.method === "GET") {
      if (reqUrl.startsWith("/view")) {
        const u = new URL(reqUrl, `http://127.0.0.1:${state.port}`);
        if (u.searchParams.get("gdrive_task")) {
          return gdriveBridge.streamTaskVideoAndCleanup(u.searchParams.get("gdrive_task"), res);
        }
        let targetBase = base;
        if (u.searchParams.get("cluster_node")) {
          // 安全：cluster_node 只允许公网 https，拒绝私网/回环（防 SSRF）
          try {
            const cn = new URL(u.searchParams.get("cluster_node"));
            const h = cn.hostname.toLowerCase();
            if (cn.protocol !== "https:" || h === "localhost" || /^127\./.test(h) || /^10\./.test(h) ||
                /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^169\.254\./.test(h)) {
              res.writeHead(403); res.end("Forbidden cluster_node"); return;
            }
            targetBase = cn.toString().replace(/\/+$/, "");
          } catch (_swallowErr) {
            typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:clusterNode", _swallowErr);
            res.writeHead(400); res.end("Bad cluster_node"); return;
          }
          u.searchParams.delete("cluster_node");
        }
        const upstreamResp = await fetchWithTimeout(`${targetBase}/view?${u.searchParams.toString()}`, { method: "GET" }, 300000);
        const hdrs = { "Content-Type": upstreamResp.headers.get("content-type") || "application/octet-stream" };
        if (upstreamResp.headers.get("content-length")) {
          hdrs["Content-Length"] = upstreamResp.headers.get("content-length");
        }
        res.writeHead(upstreamResp.status, hdrs);
        if (upstreamResp.body) {
          Readable.fromWeb(upstreamResp.body).pipe(res);
        } else {
          res.end();
        }
        return;
      }

      if (pathname === "/gdrive/status") {
        return sendJson(res, { code: 0, ok: true, ...gdriveBridge.getClusterSnapshot() });
      }

      if (isGDriveBridgeUrl(base) && pathname.startsWith("/system_stats")) {
        const snap = gdriveBridge.getClusterSnapshot();
        return sendJson(res, {
          system: { os: "linux", comfyui_version: "GDriveSafeBridge-v1" },
          devices: [
            {
              name: `Google 云盘安全池 (${snap.onlineNodes.length}/${snap.nodes.length}台在线 · 容量${snap.totalSlots})`,
              type: "cuda",
              vram_total: 96 * 1024 * 1024 * 1024 * Math.max(1, snap.onlineNodes.length),
              vram_free: 80 * 1024 * 1024 * 1024 * Math.max(1, snap.onlineNodes.length),
            },
          ],
          gdrive: snap,
        });
      }

      if (isClusterHubUrl(base) && pathname.startsWith("/system_stats")) {
        try {
          const { cleanHubUrl, accessKey } = parseClusterAuthFromUrl(base);
          const stUrl = accessKey ? `${cleanHubUrl}/cluster/status?key=${encodeURIComponent(accessKey)}` : `${cleanHubUrl}/cluster/status`;
          const cr = await fetchWithTimeout(stUrl, { method: "GET" }, 8000);
          if (cr.ok) {
            const cd = await cr.json();
            const nodes = cd.nodes || [];
            const onlineCnt = nodes.filter((n) => n.status === "ONLINE").length;
            const maxP = cd.config?.maxPerNode || 3;
            return sendJson(res, {
              system: { os: "linux", comfyui_version: "ClusterHub-v1" },
              devices: [
                {
                  name: `Colab 集群合体 (${onlineCnt}/${nodes.length}台在线 · 容量${maxP * nodes.length})`,
                  type: "cuda",
                  vram_total: 96 * 1024 * 1024 * 1024 * Math.max(1, onlineCnt),
                  vram_free: 80 * 1024 * 1024 * 1024 * Math.max(1, onlineCnt),
                },
              ],
              cluster: cd,
            });
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:handleRequest", _swallowErr); }
      }

      if (["/history", "/queue", "/system_stats", "/object_info", "/prompt"].some((p) => pathname.startsWith(p))) {
        if (!base) return sendJson(res, { error: "Upstream not configured" }, 502);
        const r = await fetchWithTimeout(`${base}${reqUrl}`, { method: "GET" }, 60000);
        const buf = Buffer.from(await r.arrayBuffer());
        res.writeHead(r.status, {
          "Content-Type": r.headers.get("content-type") || "application/json",
          "Content-Length": String(buf.length),
        });
        res.end(buf);
        return;
      }

      return sendJson(res, {
        code: 0,
        msg: "Dual Protocol Gateway Active (Builtin Zero-Dependency Engine)",
        base_url: `http://127.0.0.1:${state.port}`,
        workflow_id: "2112081804660781057",
        upstream: base,
        cluster_mode: isClusterHubUrl(base),
        gdrive_mode: isGDriveBridgeUrl(base),
        builtin: true,
      });
    }

    if (req.method !== "POST") {
      return sendJson(res, { code: 405, msg: "Method not allowed" }, 405);
    }

    const rawBody = await readRawBody(req);

    if (pathname === "/gateway/config") {
      // 安全：改上游/代理 token 必须带本地令牌，防本机其它进程劫持生成流量
      if (localApiToken && String(req.headers["x-h3-token"] || "") !== localApiToken) {
        return sendJson(res, { code: 403, msg: "Forbidden token" }, 403);
      }
      const bodyJson = rawBody.length ? JSON.parse(rawBody.toString("utf8")) : {};
      if (bodyJson.gdrive_config && typeof bodyJson.gdrive_config === "object") {
        gdriveBridge.saveConfig(bodyJson.gdrive_config);
      }
      if (bodyJson.colab_url !== undefined && String(bodyJson.colab_url).trim()) {
        state.colabUrl = String(bodyJson.colab_url).trim().replace(/\/+$/, "");
      }
      if ("fast_url" in bodyJson) state.fastUrl = String(bodyJson.fast_url || "").trim().replace(/\/+$/, "");
      if ("proxy_token" in bodyJson) state.proxyToken = String(bodyJson.proxy_token || "").trim();

      const { base: nextBase } = getAuthHeadersAndBase();
      let stats = {};
      let ok = false;
      if (nextBase) {
        if (isGDriveBridgeUrl(nextBase)) {
          const snap = gdriveBridge.getClusterSnapshot();
          ok = snap.nodes.length > 0;
          stats = snap;
        } else if (isClusterHubUrl(nextBase)) {
          try {
            const { cleanHubUrl, accessKey } = parseClusterAuthFromUrl(nextBase);
            const stUrl = accessKey ? `${cleanHubUrl}/cluster/status?key=${encodeURIComponent(accessKey)}` : `${cleanHubUrl}/cluster/status`;
            const cr = await fetchWithTimeout(stUrl, { method: "GET" }, 8000);
            if (cr.ok) {
              ok = true;
              stats = await cr.json();
            }
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:handleRequest", _swallowErr); }
        } else {
          try {
            const sr = await fetchWithTimeout(`${nextBase}/system_stats`, { method: "GET" }, 8000);
            if (sr.ok) {
              ok = true;
              stats = await sr.json();
            }
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:handleRequest", _swallowErr); }
        }
      }
      return sendJson(res, {
        code: 0,
        ok,
        upstream_ok: ok,
        upstream: nextBase,
        cluster_mode: isClusterHubUrl(nextBase),
        gdrive_mode: isGDriveBridgeUrl(nextBase),
        system_stats: stats,
      });
    }

    if (pathname === "/free") {
      const bodyStr = rawBody.length ? rawBody.toString("utf8") : JSON.stringify({ unload_models: true, free_memory: true });
      try {
        if (base && !isClusterHubUrl(base) && !isGDriveBridgeUrl(base)) {
          await fetchWithTimeout(`${base}/free`, { method: "POST", headers: { "Content-Type": "application/json" }, body: bodyStr }, 15000);
        }
      } catch (e) {
        return sendJson(res, { code: 500, msg: String(e?.message || e) });
      }
      return sendJson(res, { code: 0, msg: "freed", upstream: base });
    }

    if (pathname === "/upload/image" || pathname === "/upload/mask") {
      const ctype = req.headers["content-type"] || "";
      const r = await fetchWithTimeout(`${base}${reqUrl}`, { method: "POST", headers: { "Content-Type": ctype }, body: rawBody }, 120000);
      const data = r.ok ? await r.json() : { error: await r.text() };
      return sendJson(res, data, r.status);
    }

    if (pathname === "/prompt") {
      const bodyJson = rawBody.length ? JSON.parse(rawBody.toString("utf8")) : {};
      if (bodyJson.prompt && typeof bodyJson.prompt === "object") {
        bodyJson.prompt = sanitizeComfyPrompt(bodyJson.prompt);
        if (!(await upstreamHasCleanBgm(base))) {
          bodyJson.prompt = stripCleanBgmNode(bodyJson.prompt);
        }
      }
      let r = await fetchWithTimeout(`${base}/prompt`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(bodyJson) }, 60000);
      if (!r.ok) {
        const errTxt = await r.text().catch(() => "");
        if (errTxt.includes("H3CleanBGMKeepSFX") && bodyJson.prompt) {
          state.hasCleanBgmCache.set(base, false);
          bodyJson.prompt = stripCleanBgmNode(bodyJson.prompt);
          r = await fetchWithTimeout(`${base}/prompt`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(bodyJson) }, 60000);
          const data2 = r.ok ? await r.json() : { error: await r.text() };
          return sendJson(res, data2, r.status);
        }
        return sendJson(res, { error: errTxt }, r.status);
      }
      return sendJson(res, await r.json(), r.status);
    }

    if (pathname === "/uc/openapi/accountStatus") {
      let running = 0;
      if (base) {
        if (isGDriveBridgeUrl(base)) {
          const snap = gdriveBridge.getClusterSnapshot();
          running = Number(snap.myActiveCount || 0);
        } else if (isClusterHubUrl(base)) {
          try {
            const { cleanHubUrl, accessKey } = parseClusterAuthFromUrl(base);
            const stUrl = accessKey ? `${cleanHubUrl}/cluster/status?key=${encodeURIComponent(accessKey)}` : `${cleanHubUrl}/cluster/status`;
            const st = await (await fetchWithTimeout(stUrl, { method: "GET" }, 8000)).json();
            running = Number(st.activeSlots || 0);
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:handleRequest", _swallowErr); }
        } else {
          try {
            const q = await (await fetchWithTimeout(`${base}/queue`, { method: "GET" }, 8000)).json();
            running = (q.queue_running || []).length + (q.queue_pending || []).length;
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:handleRequest", _swallowErr); }
        }
      }
      return sendJson(res, { code: 0, msg: "success", data: { remainCoins: 999999, currentTaskCounts: running } });
    }

    if (pathname === "/api/openapi/getJsonApiFormat") {
      let reqJson = {};
      try {
        reqJson = rawBody.length ? JSON.parse(rawBody.toString("utf8")) : {};
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:handleRequest", _swallowErr); }
      if (reqJson.colabUpstreamUrl) {
        state.colabUrl = String(reqJson.colabUpstreamUrl).trim();
      }
      const targetP = resolveWorkflowJsonPath(String(reqJson.comfyJsonPath || ""));
      const promptStr = fs.readFileSync(targetP, "utf8");
      return sendJson(res, { code: 0, msg: "success", data: { prompt: promptStr } });
    }

    if (pathname === "/task/openapi/upload") {
      const ctype = req.headers["content-type"] || "";
      if (isGDriveBridgeUrl(base)) {
        try {
          const virtName = gdriveBridge.stageMultipartUpload(rawBody, ctype);
          return sendJson(res, { code: 0, msg: "success", data: { fileName: virtName, fileType: "image" } });
        } catch (ex) {
          return sendJson(res, { code: 500, msg: String(ex?.message || ex) });
        }
      }
      if (isClusterHubUrl(base)) {
        const digest = crypto.createHash("sha1").update(rawBody).digest("hex").slice(0, 16);
        const headSlice = rawBody.subarray(0, Math.min(rawBody.length, 1024)).toString("utf8");
        const mFn = headSlice.match(/filename="([^"]+)"/);
        const ext = mFn ? path.extname(mFn[1]) || ".png" : ".png";
        const virtName = `cluster_ref_${digest}${ext}`;
        saveClusterUpload(virtName, rawBody, ctype);
        return sendJson(res, { code: 0, msg: "success", data: { fileName: virtName, fileType: "image" } });
      }
      if (base.includes(".colab.dev") && !state.proxyToken) {
        return sendJson(res, {
          code: 500,
          msg: "当前绑定的是浏览器专用 colab.dev 链接，外部软件上传图片会被断开！请填写团队集群网址或 https://xxxx.trycloudflare.com 链接",
        });
      }
      try {
        const fullName = await uploadRawMultipartToNode(base, rawBody, ctype);
        return sendJson(res, { code: 0, msg: "success", data: { fileName: fullName, fileType: "image" } });
      } catch (ex) {
        return sendJson(res, { code: 500, msg: String(ex?.message || ex) });
      }
    }

    let bodyJson = {};
    try {
      bodyJson = rawBody.length ? JSON.parse(rawBody.toString("utf8")) : {};
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:handleRequest", _swallowErr); }

    if (pathname === "/task/openapi/create") {
      if (bodyJson.colabUpstreamUrl) {
        state.colabUrl = String(bodyJson.colabUpstreamUrl).trim();
      }
      const { base: curBase } = getAuthHeadersAndBase();
      if (!curBase) {
        return sendJson(res, { code: 500, msg: "尚未配置 Colab 连接网址，请先点击「Colab 连接」填写网址与密码并连接！" });
      }
      const comfyPrompt = buildComfyPrompt(
        bodyJson.nodeInfoList || [],
        String(bodyJson.comfyJsonPath || ""),
        String(bodyJson.workflowId || "")
      );

      if (isGDriveBridgeUrl(curBase)) {
        try {
          const taskId = gdriveBridge.createTask(comfyPrompt);
          state.myOwnedTasks.add(taskId);
          return sendJson(res, { code: 0, msg: "success", data: { taskId, taskStatus: "QUEUED", clientId: CLIENT_ID } });
        } catch (ex) {
          return sendJson(res, { code: 500, msg: String(ex?.message || ex) });
        }
      }

      if (isClusterHubUrl(curBase)) {
        for (const nObj of Object.values(comfyPrompt)) {
          if (nObj && typeof nObj === "object" && nObj.inputs) {
            for (const v of Object.values(nObj.inputs)) {
              if (typeof v === "string" && v.startsWith("cluster_ref_") && !getClusterUpload(v)) {
                return sendJson(res, { code: 500, msg: `Invalid image file: ${v} (custom_validation_failed LoadImage)` });
              }
            }
          }
        }
        const { cleanHubUrl, userName, accessKey } = parseClusterAuthFromUrl(curBase);
        const effUser = userName || CLIENT_LABEL;
        const acqResp = await fetchWithTimeout(
          `${cleanHubUrl}/cluster/acquire`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userLabel: effUser, clientId: CLIENT_ID, accessKey }),
          },
          15000
        );
        const acq = await acqResp.json().catch(() => ({}));
        if (acq.ok === false || acqResp.status === 403) {
          return sendJson(res, { code: 500, msg: acq.error || "集群总控密码校验未通过，拒绝访问" });
        }
        const ticketId = acq.ticketId || `tk_${Date.now()}`;
        const taskCtx = {
          ticket_id: ticketId,
          client_id: CLIENT_ID,
          hub_url: cleanHubUrl,
          access_key: accessKey,
          user_label: effUser,
          comfy_prompt: comfyPrompt,
          prompt_id: "",
          node_id: acq.nodeId || "",
          tunnel_url: acq.tunnelUrl || "",
          status: acq.status || "QUEUED",
          error_msg: "",
          released: false,
          net_err_count: 0,
          miss_count: 0,
        };
        state.clusterTasks.set(ticketId, taskCtx);
        state.myOwnedTasks.add(ticketId);

        if (taskCtx.status === "ASSIGNED" && taskCtx.tunnel_url) {
          try {
            const okDisp = await dispatchPromptToAssignedNode(taskCtx);
            if (!okDisp) {
              await releaseClusterTicket(taskCtx);
              return sendJson(res, { code: 500, msg: taskCtx.error_msg || "Cluster node dispatch failed" });
            }
          } catch (ex) {
            await releaseClusterTicket(taskCtx);
            return sendJson(res, { code: 500, msg: `Cluster node dispatch error: ${ex?.message || ex}` });
          }
        }
        return sendJson(res, { code: 0, msg: "success", data: { taskId: ticketId, taskStatus: "QUEUED", clientId: CLIENT_ID } });
      }

      // 单机直连模式
      let finalPrompt = comfyPrompt;
      if (!(await upstreamHasCleanBgm(curBase))) {
        finalPrompt = stripCleanBgmNode(finalPrompt);
      }
      finalPrompt = await adaptWorkflowForNodeVram(curBase, finalPrompt);
      let r = await fetchWithTimeout(
        `${curBase}/prompt`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ prompt: finalPrompt, client_id: CLIENT_ID }),
        },
        60000
      );
      if (!r.ok) {
        const errTxt = await r.text().catch(() => "");
        if (errTxt.includes("H3CleanBGMKeepSFX")) {
          state.hasCleanBgmCache.set(curBase, false);
          finalPrompt = stripCleanBgmNode(finalPrompt);
          r = await fetchWithTimeout(
            `${curBase}/prompt`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ prompt: finalPrompt, client_id: CLIENT_ID }),
            },
            60000
          );
        } else {
          return sendJson(res, { code: 500, msg: `ComfyUI prompt error: ${errTxt}` });
        }
      }
      if (!r.ok) {
        return sendJson(res, { code: 500, msg: `ComfyUI prompt error: ${await r.text().catch(() => "")}` });
      }
      const respData = await r.json();
      const taskId = respData.prompt_id || "";
      if (taskId) state.myOwnedTasks.add(taskId);
      return sendJson(res, { code: 0, msg: "success", data: { taskId, taskStatus: "QUEUED", clientId: CLIENT_ID } });
    }

    if (pathname === "/task/openapi/cancel") {
      const taskId = String(bodyJson.taskId || "").trim();
      if (!taskId) return sendJson(res, { code: 400, msg: "missing taskId" }, 400);

      if (taskId.startsWith("gd_") || isGDriveBridgeUrl(base)) {
        const gdAct = gdriveBridge.cancelTask(taskId);
        if (gdAct !== "not_found" || isGDriveBridgeUrl(base)) {
          return sendJson(res, { code: 0, msg: "canceled", data: gdAct });
        }
      }

      const cancelOnComfyNode = async (nodeUrl, pid) => {
        const nb = String(nodeUrl || "").replace(/\/+$/, "");
        if (!nb) return "none";
        let act = "none";
        try {
          const qr = await fetchWithTimeout(`${nb}/queue`, { method: "GET" }, 8000);
          const q = qr.ok ? await qr.json() : {};
          const pendingIds = (q.queue_pending || []).map((x) => x[1]).filter(Boolean);
          const runningIds = (q.queue_running || []).map((x) => x[1]).filter(Boolean);
          if (pendingIds.includes(pid)) {
            await fetchWithTimeout(`${nb}/queue`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ delete: [pid] }) }, 8000);
            act = "deleted_from_queue";
          }
          if (runningIds.includes(pid)) {
            await fetchWithTimeout(`${nb}/interrupt`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) }, 8000);
            act = "interrupted_running";
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:cancelOnComfyNode", _swallowErr); }
        return act;
      };

      if (state.clusterTasks.has(taskId)) {
        const tCtx = state.clusterTasks.get(taskId);
        state.clusterTasks.delete(taskId);
        let act = "released_ticket";
        if (tCtx.tunnel_url && tCtx.prompt_id) {
          act = await cancelOnComfyNode(tCtx.tunnel_url, tCtx.prompt_id);
        }
        await releaseClusterTicket(tCtx);
        return sendJson(res, { code: 0, msg: "canceled", data: act });
      }
      const act = await cancelOnComfyNode(base, taskId);
      return sendJson(res, { code: 0, msg: "canceled", data: act });
    }

    if (pathname === "/task/openapi/status") {
      const taskId = String(bodyJson.taskId || "").trim();
      if (taskId.startsWith("gd_")) {
        return sendJson(res, await gdriveBridge.queryTaskStatusAsync(taskId));
      }
      if (state.clusterTasks.has(taskId)) {
        const tCtx = state.clusterTasks.get(taskId);
        if (!tCtx.prompt_id) {
          const acqResp = await fetchWithTimeout(
            `${tCtx.hub_url}/cluster/acquire`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                ticketId: taskId,
                accessKey: tCtx.access_key || "",
                userLabel: tCtx.user_label || "",
                clientId: CLIENT_ID,
              }),
            },
            15000
          );
          const acq = await acqResp.json().catch(() => ({}));
          if (acqResp.status === 403 || acq.ok === false) {
            tCtx.status = "FAILED";
            tCtx.error_msg = acq.error || "集群总控密码校验未通过，拒绝访问";
            await releaseClusterTicket(tCtx);
            return sendJson(res, { code: 0, msg: tCtx.error_msg, data: "FAILED" });
          }
          if (acq.status === "ASSIGNED" && acq.tunnelUrl) {
            tCtx.node_id = acq.nodeId || "";
            tCtx.tunnel_url = acq.tunnelUrl || "";
            try {
              await dispatchPromptToAssignedNode(tCtx);
            } catch (ex) {
              tCtx.status = "FAILED";
              tCtx.error_msg = String(ex?.message || ex);
              await releaseClusterTicket(tCtx);
              return sendJson(res, { code: 0, msg: "success", data: "FAILED" });
            }
          } else {
            return sendJson(res, { code: 0, msg: acq.message || "集群排队中...", data: "QUEUED" });
          }
        }

        if (tCtx.status === "FAILED") {
          await releaseClusterTicket(tCtx);
          return sendJson(res, { code: 0, msg: tCtx.error_msg || "FAILED", data: "FAILED" });
        }

        const nodeBase = String(tCtx.tunnel_url || "").replace(/\/+$/, "");
        const realPid = tCtx.prompt_id;
        fetchWithTimeout(
          `${tCtx.hub_url}/cluster/touch`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ticketId: taskId, promptId: realPid }),
          },
          5000
        ).catch((_swallowErr) => typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:handleRequest", _swallowErr));

        let h = null;
        try {
          const hr = await fetchWithTimeout(`${nodeBase}/history/${realPid}`, { method: "GET" }, 20000);
          if (!hr.ok) {
            tCtx.net_err_count = (tCtx.net_err_count || 0) + 1;
            if (hr.status === 530 || tCtx.net_err_count >= 4) {
              try {
                const stUrl = tCtx.access_key
                  ? `${tCtx.hub_url}/cluster/status?key=${encodeURIComponent(tCtx.access_key)}`
                  : `${tCtx.hub_url}/cluster/status`;
                const cst = await (await fetchWithTimeout(stUrl, { method: "GET" }, 8000)).json();
                const onlineN = (cst.nodes || []).filter((n) => n.status === "ONLINE" && n.tunnelUrl && n.tunnelUrl.replace(/\/+$/, "") !== nodeBase);
                if (onlineN.length > 0) {
                  const pickedN = onlineN.find((n) => n.id === tCtx.node_id) || onlineN[0];
                  tCtx.node_id = pickedN.id;
                  tCtx.tunnel_url = pickedN.tunnelUrl;
                  tCtx.net_err_count = 0;
                  if (await dispatchPromptToAssignedNode(tCtx)) {
                    return sendJson(res, { code: 0, msg: "tunnel switched, re-dispatched", data: "RUNNING" });
                  }
                }
              } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:handleRequest", _swallowErr); }
            }
            if (tCtx.net_err_count >= 12) {
              await releaseClusterTicket(tCtx);
              return sendJson(res, { code: 0, msg: "Tunnel permanently unreachable", data: "FAILED" });
            }
            return sendJson(res, { code: 0, msg: "tunnel busy, retrying", data: "RUNNING" });
          }
          tCtx.net_err_count = 0;
          h = await hr.json();
        } catch {
          tCtx.net_err_count = (tCtx.net_err_count || 0) + 1;
          if (tCtx.net_err_count >= 12) {
            await releaseClusterTicket(tCtx);
            return sendJson(res, { code: 0, msg: "Tunnel timeout exceeded", data: "FAILED" });
          }
          return sendJson(res, { code: 0, msg: "tunnel transient glitch, retrying", data: "RUNNING" });
        }

        if (h && realPid in h) {
          tCtx.miss_count = 0;
          const st = h[realPid].status || {};
          if (st.status_str === "error") {
            await releaseClusterTicket(tCtx);
            return sendJson(res, { code: 0, msg: "success", data: "FAILED" });
          }
          if (st.completed || h[realPid].outputs) {
            await releaseClusterTicket(tCtx, true);
            return sendJson(res, { code: 0, msg: "success", data: "SUCCESS" });
          }
        }

        try {
          const qr = await fetchWithTimeout(`${nodeBase}/queue`, { method: "GET" }, 20000);
          if (!qr.ok) return sendJson(res, { code: 0, msg: "tunnel busy, retrying", data: "RUNNING" });
          const q = await qr.json();
          const runningIds = (q.queue_running || []).map((x) => x[1]).filter(Boolean);
          if (runningIds.includes(realPid)) {
            tCtx.miss_count = 0;
            return sendJson(res, { code: 0, msg: "success", data: "RUNNING" });
          }
          const pendingIds = (q.queue_pending || []).map((x) => x[1]).filter(Boolean);
          if (pendingIds.includes(realPid)) {
            tCtx.miss_count = 0;
            return sendJson(res, { code: 0, msg: "success", data: "QUEUED" });
          }
        } catch {
          return sendJson(res, { code: 0, msg: "tunnel transient glitch, retrying", data: "RUNNING" });
        }

        tCtx.miss_count = (tCtx.miss_count || 0) + 1;
        if (tCtx.miss_count < 6) {
          return sendJson(res, { code: 0, msg: "checking queue...", data: "RUNNING" });
        }
        await releaseClusterTicket(tCtx);
        return sendJson(res, { code: 0, msg: "Task not found in queue or history", data: "FAILED" });
      }

      // 单机直连模式
      try {
        const h = await (await fetchWithTimeout(`${base}/history/${taskId}`, { method: "GET" }, 20000)).json();
        if (h && taskId in h) {
          const st = h[taskId].status || {};
          if (st.status_str === "error") return sendJson(res, { code: 0, msg: "success", data: "FAILED" });
          if (st.completed || h[taskId].outputs) return sendJson(res, { code: 0, msg: "success", data: "SUCCESS" });
        }
      } catch {
        return sendJson(res, { code: 0, msg: "retrying history...", data: "RUNNING" });
      }
      try {
        const q = await (await fetchWithTimeout(`${base}/queue`, { method: "GET" }, 20000)).json();
        const runningIds = (q.queue_running || []).map((x) => x[1]).filter(Boolean);
        if (runningIds.includes(taskId)) return sendJson(res, { code: 0, msg: "success", data: "RUNNING" });
        const pendingIds = (q.queue_pending || []).map((x) => x[1]).filter(Boolean);
        if (pendingIds.includes(taskId)) return sendJson(res, { code: 0, msg: "success", data: "QUEUED" });
      } catch {
        return sendJson(res, { code: 0, msg: "retrying queue...", data: "RUNNING" });
      }
      return sendJson(res, { code: 0, msg: "Task not found in queue or history", data: "FAILED" });
    }

    if (pathname === "/task/openapi/outputs") {
      const taskId = String(bodyJson.taskId || "").trim();
      if (taskId.startsWith("gd_")) {
        return sendJson(res, gdriveBridge.getTaskOutputs(taskId, state.port));
      }
      let targetBase = base;
      let realPid = taskId;
      let clusterNodeParam = "";

      if (state.clusterTasks.has(taskId)) {
        const tCtx = state.clusterTasks.get(taskId);
        await releaseClusterTicket(tCtx);
        targetBase = String(tCtx.tunnel_url || base).replace(/\/+$/, "");
        realPid = tCtx.prompt_id || taskId;
        clusterNodeParam = targetBase;
      }

      if (!targetBase.startsWith("http")) {
        return sendJson(res, { code: 0, msg: "empty tunnel", data: [] });
      }

      const h = await (await fetchWithTimeout(`${targetBase}/history/${realPid}`, { method: "GET" }, 20000)).json();
      const taskObj = h[realPid] || {};
      const outputs = taskObj.outputs || {};
      let costSec = 0;
      try {
        const msgs = taskObj.status?.messages || [];
        let tsStart = null;
        let tsEnd = null;
        for (const mItem of msgs) {
          if (Array.isArray(mItem) && mItem.length >= 2 && mItem[1] && typeof mItem[1] === "object") {
            const evName = String(mItem[0]);
            const tsVal = Number(mItem[1].timestamp);
            if (tsVal) {
              if (evName === "execution_start") tsStart = tsVal;
              else if (evName === "execution_success" || evName === "execution_cached") tsEnd = tsVal;
            }
          }
        }
        if (tsStart && tsEnd && tsEnd >= tsStart) {
          costSec = Math.max(1, Math.round((tsEnd - tsStart) / 1000.0));
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:handleRequest", _swallowErr); }
      // 严守原版 Colab G4 (6.71 CU/h) 算力单元核算公式，一字不改
      const colabCu = costSec > 0 ? Math.round(((costSec * 6.71) / 3600.0) * 1000) / 1000 : 0;
      const results = [];
      for (const [nid, outObj] of Object.entries(outputs)) {
        for (const key of ["gifs", "videos", "images"]) {
          for (const item of outObj[key] || []) {
            const fn = item.filename || "";
            const sub = item.subfolder || "";
            const tp = item.type || "output";
            if (fn) {
              const params = new URLSearchParams({ filename: fn, subfolder: sub, type: tp });
              if (clusterNodeParam) params.set("cluster_node", clusterNodeParam);
              results.push({
                fileUrl: `http://127.0.0.1:${state.port}/view?${params.toString()}`,
                fileType: fn.split(".").pop().toLowerCase(),
                nodeId: nid,
                consumeCoins: 0,
                taskCostTime: costSec,
                colabCu,
              });
            }
          }
        }
      }
      return sendJson(res, { code: 0, msg: "success", data: results });
    }

    return sendJson(res, { code: 404, msg: `Unknown endpoint: ${pathname}` }, 404);
  }

  function start(port = 18188, initialUpstreamUrl = "") {
    return new Promise((resolve) => {
      if (initialUpstreamUrl && !/^https?:\/\/(127\.0\.0\.1|localhost):18188/i.test(initialUpstreamUrl)) {
        state.colabUrl = String(initialUpstreamUrl).trim().replace(/\/+$/, "");
      }
      if (state.server && state.server.listening) {
        return resolve({ ok: true, port: state.port, builtin: true });
      }
      state.port = port;
      const srv = http.createServer((req, res) => {
        handleRequest(req, res).catch((err) => {
          try {
            sendJson(res, { code: 500, msg: String(err?.message || err) }, 500);
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_gateway_builtin.cjs:start", _swallowErr); }
        });
      });
      srv.once("error", (err) => {
        resolve({ ok: false, error: String(err?.message || err), code: err?.code || "" });
      });
      srv.listen(port, "127.0.0.1", () => {
        state.server = srv;
        resolve({ ok: true, port, builtin: true });
      });
    });
  }

  function stop() {
    return new Promise((resolve) => {
      if (!state.server) return resolve(true);
      const srv = state.server;
      state.server = null;
      try {
        srv.close(() => resolve(true));
      } catch {
        resolve(true);
      }
    });
  }

  return {
    start,
    stop,
    getState: () => ({
      listening: Boolean(state.server && state.server.listening),
      port: state.port,
      upstream: state.colabUrl,
    }),
  };
}

module.exports = {
  createBuiltinColabGateway,
  sanitizeComfyPrompt,
  stripCleanBgmNode,
};
