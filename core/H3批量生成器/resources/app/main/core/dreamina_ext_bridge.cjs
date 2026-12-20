"use strict";

/**
 * Dreamina 浏览器插件本地桥接服务（127.0.0.1:18192）
 * - 反向主动心跳注册：任意 Chrome / Brave / Edge 分身装插件后主动报到上线，零浏览器路径配置
 * - 单号严格 1 并发串行 + 多分身自动并行调度
 * - 过夜长排队保护：最长 6 小时动态云端存活监测（无 30 分钟硬超时），工作台端 5 次断网重连原子下载成片
 */

const http = require("node:http");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { swallow: __swallow } = require("./swallow.cjs");

const DEFAULT_BRIDGE_PORT = 18192;
const WORKER_OFFLINE_MS = 20_000;
const DEFAULT_MAX_JOB_WAIT_MS = 6 * 3600 * 1000; // 6 小时过夜兜底

function inferImageMime(filePath) {
  const ext = path.extname(String(filePath || "")).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return "image/png";
}

function readJsonBody(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error("BODY_TOO_LARGE"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (e) {
        reject(new Error("INVALID_JSON"));
      }
    });
    req.on("error", reject);
  });
}


// 安全：桥接只接受浏览器扩展或无 Origin 的本机调用，拒绝任意网页跨源访问（防冒充插件/窃任务）。
// 完整配对 token 属插件协议变更，待开发者决定；此处先挡网页与无关站点。
function bridgeOriginAllowed(req) {
  const origin = String((req.headers && req.headers.origin) || "");
  if (!origin) return true;
  return /^(chrome-extension|moz-extension|safari-web-extension):\/\//i.test(origin);
}
function bridgeHostAllowed(req, port) {
  const host = String((req.headers && req.headers.host) || "");
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}
// 安全：成片下载地址必须是公网 https，拒绝私网/回环（防 SSRF 打本机其它服务）
function assertPublicHttpsUrl(raw) {
  const u = new URL(String(raw || ""));
  if (u.protocol !== "https:") throw new Error("成片下载地址不是 https，已拒绝");
  const h = u.hostname.toLowerCase();
  if (
    h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") ||
    /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^169\.254\./.test(h) ||
    h === "::1" || h.startsWith("fe80:") || h.startsWith("fc") || h.startsWith("fd")
  ) throw new Error("成片下载地址指向内网，已拒绝");
  return u.toString();
}
const MAX_DOWNLOAD_BYTES = 500 * 1024 * 1024;
async function fetchPublicHttps(fetchImpl, rawUrl, signal) {
  let url = assertPublicHttpsUrl(rawUrl);
  for (let hop = 0; hop <= 5; hop++) {
    const resp = await fetchImpl(url, { signal, redirect: "manual" });
    if (resp.status >= 300 && resp.status < 400) {
      const loc = resp.headers && resp.headers.get ? resp.headers.get("location") : "";
      if (!loc) return resp;
      url = assertPublicHttpsUrl(new URL(loc, url).toString());
      continue;
    }
    return resp;
  }
  throw new Error("成片下载重定向次数过多");
}


function sendJson(res, statusCode, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "null",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, X-Bridge-Worker",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

async function downloadVideoWithRetry(videoUrl, outPath, { retries = 5, signal, fetchImpl = fetch, onAttempt } = {}) {
  let lastErr = null;
  const delays = [2000, 4000, 8000, 12000, 18000];
  for (let i = 0; i <= retries; i++) {
    if (signal && signal.aborted) throw new Error("USER_STOPPED");
    if (typeof onAttempt === "function") {
      try { onAttempt(i + 1, retries + 1); } catch (err) { __swallow("dreamina_ext_bridge:onAttempt", err); }
    }
    try {
      const resp = await fetchPublicHttps(fetchImpl, videoUrl, signal);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const declaredLen = Number(resp.headers && resp.headers.get ? resp.headers.get("content-length") : 0);
      if (declaredLen > MAX_DOWNLOAD_BYTES) throw new Error("下载文件超过 500MB 上限，已拒绝");
      const arrBuf = await resp.arrayBuffer();
      if (arrBuf && arrBuf.byteLength > MAX_DOWNLOAD_BYTES) throw new Error("下载文件超过 500MB 上限，已拒绝");
      if (!arrBuf || arrBuf.byteLength < 1024) {
        throw new Error(`下载文件过小 (${arrBuf ? arrBuf.byteLength : 0}B)`);
      }
      await fsp.mkdir(path.dirname(outPath), { recursive: true });
      const tmpPath = `${outPath}.part_${process.pid}_${Date.now()}`;
      await fsp.writeFile(tmpPath, Buffer.from(arrBuf));
      await fsp.rename(tmpPath, outPath);
      return outPath;
    } catch (err) {
      if (signal && signal.aborted) throw new Error("USER_STOPPED");
      lastErr = err;
      if (i < retries) {
        const waitMs = delays[Math.min(i, delays.length - 1)];
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }
  }
  throw new Error(`工作台下载 Dreamina 成片失败（已重试 ${retries + 1} 次）：${lastErr ? lastErr.message : "未知网络错误"}`);
}

class DreaminaExtBridgeServer {
  constructor({ port = DEFAULT_BRIDGE_PORT, onWorkersChanged = null, onLog = null, fetchImpl = fetch } = {}) {
    this.requestedPort = Number.isInteger(port) ? port : DEFAULT_BRIDGE_PORT;
    this.port = 0;
    this.server = null;
    this.onWorkersChanged = typeof onWorkersChanged === "function" ? onWorkersChanged : () => {};
    this.onLog = typeof onLog === "function" ? onLog : () => {};
    this.fetchImpl = fetchImpl;

    // workerId -> { workerId, label, browser, pageReady, mode, model, unlimited, busy, currentJobId, lastSeenMs, assignedJobId }
    this.workers = new Map();
    // jobId -> { jobId, workerId, segName, prompt, model, aspectRatio, resolution, duration, strictUnlimited, imgPaths, outPath, status, state, createdAt, resolve, reject, onProgress, signal, timer }
    this.jobs = new Map();
    // 已手动停止的任务：插件还在排队没提交时，下次回报进度就告诉它别提交了
    this.stoppedJobIds = new Set();
    this._pruneTimer = null;
  }

  start() {
    if (this.server) return Promise.resolve(this.port);
    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        this._handleRequest(req, res).catch((err) => {
          try {
            sendJson(res, 500, { ok: false, error: err && err.message ? err.message : String(err) });
          } catch (sendErr) {
            __swallow("dreamina_ext_bridge:send500", sendErr);
          }
        });
      });
      srv.on("error", (err) => {
        if (err && err.code === "EADDRINUSE" && this.requestedPort !== 0) {
          this.onLog(`⚠️ Dreamina 插件桥接端口 ${this.requestedPort} 已被占用，桥接服务未重复启动`);
          resolve(0);
          return;
        }
        reject(err);
      });
      srv.listen(this.requestedPort, "127.0.0.1", () => {
        this.server = srv;
        this.port = srv.address().port;
        this.onLog(`🔌 Dreamina 浏览器插件桥接已就绪：http://127.0.0.1:${this.port}`);
        this._pruneTimer = setInterval(() => this._pruneOfflineWorkers(), 5000);
        if (this._pruneTimer.unref) this._pruneTimer.unref();
        resolve(this.port);
      });
    });
  }

  stop() {
    if (this._pruneTimer) {
      clearInterval(this._pruneTimer);
      this._pruneTimer = null;
    }
    for (const j of this.jobs.values()) {
      if (j.timer) clearTimeout(j.timer);
    }
    this.jobs.clear();
    if (this.server) {
      const s = this.server;
      this.server = null;
      return new Promise((resolve) => s.close(() => resolve()));
    }
    return Promise.resolve();
  }

  _pruneOfflineWorkers() {
    const now = Date.now();
    let changed = false;
    for (const [wid, w] of this.workers.entries()) {
      if (now - w.lastSeenMs > WORKER_OFFLINE_MS) {
        this.workers.delete(wid);
        changed = true;
      }
    }
    if (changed) {
      try { this.onWorkersChanged(this.getPublicWorkers()); } catch (err) { __swallow("dreamina_ext_bridge:pruneNotify", err); }
    }
  }

  getPublicWorkers() {
    const now = Date.now();
    const list = [];
    for (const w of this.workers.values()) {
      if (now - w.lastSeenMs > WORKER_OFFLINE_MS) continue;
      list.push({
        workerId: w.workerId,
        label: w.label || w.browser || "浏览器插件",
        browser: w.browser || "Chrome",
        pageReady: Boolean(w.pageReady),
        mode: w.mode || "unknown",
        model: w.model || "",
        unlimited: Boolean(w.unlimited),
        busy: Boolean(w.busy || w.assignedJobId),
        currentJobId: w.currentJobId || w.assignedJobId || "",
        lastSeenSecAgo: Math.max(0, Math.round((now - w.lastSeenMs) / 1000)),
      });
    }
    return list;
  }

  pickIdleWorkerAccount() {
    const now = Date.now();
    const idle = [];
    for (const w of this.workers.values()) {
      if (now - w.lastSeenMs > WORKER_OFFLINE_MS) continue;
      if (!w.pageReady) continue;
      if (w.busy || w.assignedJobId) continue;
      idle.push(w);
    }
    if (!idle.length) return null;
    idle.sort((a, b) => (a.lastDispatchedAt || 0) - (b.lastDispatchedAt || 0));
    const chosen = idle[0];
    chosen.lastDispatchedAt = now;
    return {
      id: `dreamina_ext_${chosen.workerId}`,
      workerId: chosen.workerId,
      label: chosen.label || `${chosen.browser || "Chrome"} 插件`,
      note: chosen.label || `${chosen.browser || "Chrome"} 插件`,
      browserType: String(chosen.browser || "chrome").toLowerCase(),
      isDreaminaSeat: true,
      isDreaminaExtSeat: true,
      running: 0,
    };
  }

  runSegmentJob({
    workerId,
    segName,
    prompt,
    imgPaths = [],
    model = "Seedance 2.5",
    aspectRatio = "9:16",
    resolution = "720P",
    duration = 15,
    strictUnlimited = false,
    outPath,
    signal,
    onProgress,
    maxWaitMs = DEFAULT_MAX_JOB_WAIT_MS,
    onAssigned = null,
    adoptJobId = "", // 工作台重启前已经派出去的任务：只接着等插件回传，绝不重新派发
  }) {
    const worker = this.workers.get(workerId);
    if (!worker && !adoptJobId) {
      return Promise.reject(new Error("DREAMINA_EXT_OFFLINE: 目标浏览器插件已离线"));
    }
    if (worker && worker.assignedJobId) {
      return Promise.reject(new Error("DREAMINA_EXT_BUSY: 该插件分身已有在途任务"));
    }
    const jobId = adoptJobId || `dmj_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
    if (worker) {
      worker.assignedJobId = jobId;
      worker.busy = true;
    }
    if (typeof onAssigned === "function") onAssigned(jobId);
    try { this.onWorkersChanged(this.getPublicWorkers()); } catch (err) { __swallow("dreamina_ext_bridge:assignNotify", err); }

    return new Promise((resolve, reject) => {
      const cleanup = () => {
        const j = this.jobs.get(jobId);
        if (j && j.timer) clearTimeout(j.timer);
        if (signal && onAbort) {
          try { signal.removeEventListener("abort", onAbort); } catch (err) { __swallow("dreamina_ext_bridge:removeAbort", err); }
        }
        this.jobs.delete(jobId);
        const w = this.workers.get(workerId);
        if (w && w.assignedJobId === jobId) {
          w.assignedJobId = "";
          w.busy = false;
        }
        try { this.onWorkersChanged(this.getPublicWorkers()); } catch (err) { __swallow("dreamina_ext_bridge:cleanupNotify", err); }
      };

      const onAbort = () => {
        const j = this.jobs.get(jobId);
        if (j) j.aborted = true;
        this.stoppedJobIds.add(jobId);
        cleanup();
        reject(new Error("USER_STOPPED"));
      };
      if (signal) {
        if (signal.aborted) return onAbort();
        signal.addEventListener("abort", onAbort, { once: true });
      }

      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`Dreamina 插件任务超时（超过 ${Math.round(maxWaitMs / 3600000)} 小时未返回成片）`));
      }, maxWaitMs);

      const jobRec = {
        jobId,
        workerId,
        segName: String(segName || ""),
        prompt: String(prompt || ""),
        model: String(model || "Seedance 2.5"),
        aspectRatio: String(aspectRatio || "9:16"),
        resolution: String(resolution || "720P"),
        duration: Number(duration || 15),
        strictUnlimited: Boolean(strictUnlimited),
        imgPaths: Array.isArray(imgPaths) ? imgPaths.slice() : [],
        outPath,
        adopted: Boolean(adoptJobId),
        missCount: 0,
        state: adoptJobId ? "running" : "queued", // queued -> dispatched -> running -> downloading -> done
        aborted: false,
        createdAt: Date.now(),
        resolve: (val) => { cleanup(); resolve(val); },
        reject: (err) => { cleanup(); reject(err); },
        onProgress: typeof onProgress === "function" ? onProgress : () => {},
        signal,
        timer,
      };
      this.jobs.set(jobId, jobRec);
    });
  }

  async _handleRequest(req, res) {
    if (!bridgeHostAllowed(req, this.port || this.requestedPort) || !bridgeOriginAllowed(req)) {
      return sendJson(res, 403, { ok: false, error: "FORBIDDEN_ORIGIN" });
    }
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "null",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, X-Bridge-Worker",
      });
      res.end();
      return;
    }

    const u = new URL(req.url, `http://127.0.0.1:${this.port || DEFAULT_BRIDGE_PORT}`);
    const p = u.pathname;

    if (req.method === "GET" && p === "/bridge/ping") {
      return sendJson(res, 200, {
        ok: true,
        service: "video-workbench-dreamina-bridge",
        port: this.port,
        workers: this.getPublicWorkers(),
      });
    }

    if (req.method === "POST" && p === "/bridge/heartbeat") {
      const body = await readJsonBody(req);
      const workerId = String(body.workerId || "").trim();
      if (!workerId) return sendJson(res, 400, { ok: false, error: "MISSING_WORKER_ID" });

      const prev = this.workers.get(workerId);
      const wasOnline = Boolean(prev);
      const prevBusy = Boolean(prev && prev.busy);
      const prevReady = Boolean(prev && prev.pageReady);

      const rec = {
        workerId,
        label: String(body.label || (prev && prev.label) || `${body.browser || "Chrome"} 插件`).trim(),
        browser: String(body.browser || (prev && prev.browser) || "Chrome").trim(),
        pageReady: Boolean(body.pageReady),
        mode: String(body.mode || "unknown"),
        model: String(body.model || ""),
        unlimited: Boolean(body.unlimited),
        busy: Boolean(body.busy),
        currentJobId: String(body.currentJobId || ""),
        lastSeenMs: Date.now(),
        assignedJobId: prev ? prev.assignedJobId : "",
        lastDispatchedAt: prev ? prev.lastDispatchedAt : 0,
      };

      // 若插件明确回报不忙且没有 currentJobId，但桥接端标记的 assignedJobId 已经不在 jobs 中，自动清掉悬挂锁
      if (rec.assignedJobId && !this.jobs.has(rec.assignedJobId)) {
        rec.assignedJobId = "";
      }
      this.workers.set(workerId, rec);

      // 重启后接着等的任务：插件在线却连续几次说手上没有这条，说明它在工作台关着的时候已经结束，不会再回传了
      for (const j of this.jobs.values()) {
        if (!j.adopted || j.workerId !== workerId || j.state !== "running") continue;
        j.missCount = rec.currentJobId === j.jobId ? 0 : j.missCount + 1;
        if (j.missCount >= 3) j.reject(new Error("DREAMINA_EXT_LOST: 插件手上已经没有这条任务"));
      }

      if (!wasOnline || prevBusy !== rec.busy || prevReady !== rec.pageReady) {
        try { this.onWorkersChanged(this.getPublicWorkers()); } catch (err) { __swallow("dreamina_ext_bridge:hbNotify", err); }
      }

      // 检查是否有分配给本分身且待领取的任务
      let dispatchJob = null;
      if (rec.assignedJobId && !rec.busy) {
        const j = this.jobs.get(rec.assignedJobId);
        if (j && j.state === "queued" && !j.aborted) {
          j.state = "dispatched";
          dispatchJob = {
            jobId: j.jobId,
            segName: j.segName,
            prompt: j.prompt,
            model: j.model,
            aspectRatio: j.aspectRatio,
            resolution: j.resolution,
            duration: j.duration,
            strictUnlimited: j.strictUnlimited,
            assets: j.imgPaths.map((fp, idx) => ({
              index: idx,
              name: path.basename(fp),
              mime: inferImageMime(fp),
              url: `http://127.0.0.1:${this.port}/bridge/asset/${encodeURIComponent(j.jobId)}/${idx}`,
            })),
          };
        }
      }

      return sendJson(res, 200, {
        ok: true,
        workerId,
        job: dispatchJob,
      });
    }

    if (req.method === "GET" && p.startsWith("/bridge/asset/")) {
      const parts = p.slice("/bridge/asset/".length).split("/");
      const jobId = decodeURIComponent(parts[0] || "");
      const idx = parseInt(parts[1] || "-1", 10);
      const j = this.jobs.get(jobId);
      if (!j || !Number.isInteger(idx) || idx < 0 || idx >= j.imgPaths.length) {
        return sendJson(res, 404, { ok: false, error: "ASSET_NOT_FOUND" });
      }
      const fp = j.imgPaths[idx];
      if (!fp || !fs.existsSync(fp)) {
        return sendJson(res, 404, { ok: false, error: "FILE_MISSING" });
      }
      const buf = await fsp.readFile(fp);
      res.writeHead(200, {
        "Content-Type": inferImageMime(fp),
        "Content-Length": buf.length,
        "Access-Control-Allow-Origin": "null",
        "Cache-Control": "no-store",
      });
      res.end(buf);
      return;
    }

    if (req.method === "POST" && p === "/bridge/progress") {
      const body = await readJsonBody(req);
      const j = this.jobs.get(String(body.jobId || ""));
      if (!j && this.stoppedJobIds.has(String(body.jobId || ""))) return sendJson(res, 200, { ok: true, aborted: true });
      if (!j) return sendJson(res, 404, { ok: false, error: "JOB_NOT_FOUND" });
      j.state = "running";
      const w = this.workers.get(j.workerId);
      if (w) w.lastSeenMs = Date.now();
      const pct = Number(body.pct);
      const status = String(body.status || "生成中");
      const stageLabel = String(body.stageLabel || "");
      try { j.onProgress(Number.isFinite(pct) ? pct : 50, status, stageLabel); } catch (err) { __swallow("dreamina_ext_bridge:progressCb", err); }
      return sendJson(res, 200, { ok: true, aborted: Boolean(j.aborted) });
    }

    if (req.method === "POST" && p === "/bridge/complete") {
      const body = await readJsonBody(req);
      const j = this.jobs.get(String(body.jobId || ""));
      if (!j) return sendJson(res, 404, { ok: false, error: "JOB_NOT_FOUND" });

      if (!body.ok) {
        const errMsg = String(body.error || "插件执行失败");
        j.reject(new Error(errMsg));
        return sendJson(res, 200, { ok: true });
      }

      const videoUrl = String(body.videoUrl || "").trim();
      if (!videoUrl) {
        j.reject(new Error("插件回报完成但缺少成片视频地址"));
        return sendJson(res, 200, { ok: true });
      }

      j.state = "downloading";
      try { j.onProgress(94, "下载中", "成片已就绪，工作台正在高速下载归档..."); } catch (err) { __swallow("dreamina_ext_bridge:downloadStartCb", err); }
      // 立即返回 HTTP 200 给插件释放其请求，同时工作台异步完成 5 次重连下载并 resolve
      sendJson(res, 200, { ok: true, downloading: true });

      downloadVideoWithRetry(videoUrl, j.outPath, {
        retries: 5,
        signal: j.signal,
        fetchImpl: this.fetchImpl,
        onAttempt: (cur, total) => {
          if (cur > 1) {
            try { j.onProgress(95, "下载中", `网络抖动，工作台自动重连下载 (${cur}/${total})...`); } catch (err) { __swallow("dreamina_ext_bridge:downloadRetryCb", err); }
          }
        },
      })
        .then((savedPath) => {
          j.resolve({
            ok: true,
            outputPath: savedPath,
            videoUrl,
            costSec: Math.max(1, Math.round((Date.now() - j.createdAt) / 1000)),
          });
        })
        .catch((err) => {
          j.reject(err);
        });
      return;
    }

    sendJson(res, 404, { ok: false, error: "NOT_FOUND" });
  }
}

module.exports = {
  DEFAULT_BRIDGE_PORT,
  WORKER_OFFLINE_MS,
  DEFAULT_MAX_JOB_WAIT_MS,
  DreaminaExtBridgeServer,
  downloadVideoWithRetry,
};
