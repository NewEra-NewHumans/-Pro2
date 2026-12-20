"use strict";

/**
 * Higgsfield 浏览器插件本地桥接服务（127.0.0.1:18193）
 * - 反向主动心跳注册：任意 Chrome / Brave / Edge 分身装插件后主动报到上线，零浏览器路径配置
 * - 支持视频（.mp4）与图片（.png/.jpg/.webp）双模式，支持单号 1~4 并发与多浏览器分身自动并行
 * - 过夜长排队保护：最长 6 小时云端存活监测，工作台端 5 次断网重连原子下载成片
 * - 统一底层算力引擎：主批量工作台与自由创作台共用本桥接服务，一套逻辑全局同步
 */

const http = require("node:http");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { swallow: __swallow } = require("./swallow.cjs");

const DEFAULT_HIGGSFIELD_BRIDGE_PORT = 18193;
const WORKER_OFFLINE_MS = 20_000;
const DEFAULT_MAX_JOB_WAIT_MS = 6 * 3600 * 1000; // 6 小时过夜兜底

function inferMediaMime(filePath) {
  const ext = path.extname(String(filePath || "")).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  if (ext === ".mp4") return "video/mp4";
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
      } catch (_e) {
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

async function downloadMediaWithRetry(mediaUrl, outPath, { retries = 5, signal, fetchImpl = fetch, onAttempt, minBytes = 1024 } = {}) {
  let lastErr = null;
  const delays = [2000, 4000, 8000, 12000, 18000];
  for (let i = 0; i <= retries; i++) {
    if (signal && signal.aborted) throw new Error("USER_STOPPED");
    if (typeof onAttempt === "function") {
      try {
        onAttempt(i + 1, retries + 1);
      } catch (err) {
        __swallow("higgsfield_ext_bridge:onAttempt", err);
      }
    }
    try {
      const resp = await fetchPublicHttps(fetchImpl, mediaUrl, signal);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const declaredLen = Number(resp.headers && resp.headers.get ? resp.headers.get("content-length") : 0);
      if (declaredLen > MAX_DOWNLOAD_BYTES) throw new Error("下载文件超过 500MB 上限，已拒绝");
      const arrBuf = await resp.arrayBuffer();
      if (arrBuf && arrBuf.byteLength > MAX_DOWNLOAD_BYTES) throw new Error("下载文件超过 500MB 上限，已拒绝");
      if (!arrBuf || arrBuf.byteLength < minBytes) {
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
  throw new Error(`工作台下载 Higgsfield 成品失败（已重试 ${retries + 1} 次）：${lastErr ? lastErr.message : "未知网络错误"}`);
}

class HiggsfieldExtBridgeServer {
  constructor({ port = DEFAULT_HIGGSFIELD_BRIDGE_PORT, onWorkersChanged = null, onLog = null, fetchImpl = fetch } = {}) {
    this.requestedPort = Number.isInteger(port) ? port : DEFAULT_HIGGSFIELD_BRIDGE_PORT;
    this.port = 0;
    this.server = null;
    this.onWorkersChanged = typeof onWorkersChanged === "function" ? onWorkersChanged : () => {};
    this.onLog = typeof onLog === "function" ? onLog : () => {};
    this.fetchImpl = fetchImpl;

    // workerId -> { workerId, label, browser, pageReady, mode, model, unlimited, maxConcurrent, activeJobs: Set<string>, lastSeenMs, lastDispatchedAt }
    this.workers = new Map();
    // jobId -> { jobId, workerId, mode, segName, prompt, model, aspectRatio, resolution, duration, strictUnlimited, imgPaths, outPath, state, aborted, createdAt, resolve, reject, onProgress, signal, timer }
    this.jobs = new Map();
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
            __swallow("higgsfield_ext_bridge:send500", sendErr);
          }
        });
      });
      srv.on("error", (err) => {
        if (err && err.code === "EADDRINUSE" && this.requestedPort !== 0) {
          this.onLog(`Higgsfield 插件桥接端口 ${this.requestedPort} 已被占用，桥接服务未重复启动`);
          resolve(0);
          return;
        }
        reject(err);
      });
      srv.listen(this.requestedPort, "127.0.0.1", () => {
        this.server = srv;
        this.port = srv.address().port;
        this.onLog(`Higgsfield 浏览器插件桥接已就绪：http://127.0.0.1:${this.port}`);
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
      try {
        this.onWorkersChanged(this.getPublicWorkers());
      } catch (err) {
        __swallow("higgsfield_ext_bridge:pruneNotify", err);
      }
    }
  }

  getPublicWorkers() {
    const now = Date.now();
    const list = [];
    for (const w of this.workers.values()) {
      if (now - w.lastSeenMs > WORKER_OFFLINE_MS) continue;
      const activeCount = w.activeJobs ? w.activeJobs.size : 0;
      const maxConc = Math.max(1, Math.min(4, Number(w.maxConcurrent) || 1));
      list.push({
        workerId: w.workerId,
        label: w.label || w.browser || "Higgsfield 插件",
        browser: w.browser || "Chrome",
        pageReady: Boolean(w.pageReady),
        mode: w.mode || "video",
        model: w.model || "",
        unlimited: Boolean(w.unlimited),
        maxConcurrent: maxConc,
        runningCount: Math.max(activeCount, Number(w.reportedRunningCount || 0)),
        busy: Math.max(activeCount, Number(w.reportedRunningCount || 0)) >= maxConc,
        lastSeenSecAgo: Math.max(0, Math.round((now - w.lastSeenMs) / 1000)),
      });
    }
    return list;
  }

  pickIdleWorkerAccount({ mode = "" } = {}) {
    const now = Date.now();
    const idle = [];
    for (const w of this.workers.values()) {
      if (now - w.lastSeenMs > WORKER_OFFLINE_MS) continue;
      if (!w.pageReady) continue;
      const maxConc = Math.max(1, Math.min(4, Number(w.maxConcurrent) || 1));
      const inFlight = Math.max(w.activeJobs ? w.activeJobs.size : 0, Number(w.reportedRunningCount || 0));
      if (inFlight >= maxConc) continue;
      if (mode && w.mode && w.mode !== "any" && w.mode !== mode) continue;
      idle.push(w);
    }
    if (!idle.length) return null;
    idle.sort((a, b) => (a.lastDispatchedAt || 0) - (b.lastDispatchedAt || 0));
    const chosen = idle[0];
    chosen.lastDispatchedAt = now;
    return {
      id: `higgsfield_ext_${chosen.workerId}`,
      workerId: chosen.workerId,
      label: chosen.label || `${chosen.browser || "Chrome"} Higgsfield`,
      note: chosen.label || `${chosen.browser || "Chrome"} Higgsfield`,
      browserType: String(chosen.browser || "chrome").toLowerCase(),
      isHiggsfieldSeat: true,
      isHiggsfieldExtSeat: true,
      running: 0,
    };
  }

  runJob({
    workerId,
    mode = "video",
    segName = "",
    prompt = "",
    imgPaths = [],
    model = "",
    aspectRatio = "9:16",
    resolution = "720P",
    duration = 10,
    strictUnlimited = true,
    outPath,
    signal,
    onProgress,
    maxWaitMs = DEFAULT_MAX_JOB_WAIT_MS,
  }) {
    const worker = this.workers.get(workerId);
    if (!worker) {
      return Promise.reject(new Error("HIGGSFIELD_EXT_OFFLINE: 目标 Higgsfield 浏览器插件已离线"));
    }
    const maxConc = Math.max(1, Math.min(4, Number(worker.maxConcurrent) || 1));
    if (!worker.activeJobs) worker.activeJobs = new Set();
    if (worker.activeJobs.size >= maxConc) {
      return Promise.reject(new Error("HIGGSFIELD_EXT_BUSY: 该 Higgsfield 分身并发席位已满"));
    }
    const jobId = `hfj_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
    worker.activeJobs.add(jobId);
    try {
      this.onWorkersChanged(this.getPublicWorkers());
    } catch (err) {
      __swallow("higgsfield_ext_bridge:assignNotify", err);
    }

    return new Promise((resolve, reject) => {
      const cleanup = () => {
        const j = this.jobs.get(jobId);
        if (j && j.timer) clearTimeout(j.timer);
        if (signal && onAbort) {
          try {
            signal.removeEventListener("abort", onAbort);
          } catch (err) {
            __swallow("higgsfield_ext_bridge:removeAbort", err);
          }
        }
        this.jobs.delete(jobId);
        const w = this.workers.get(workerId);
        if (w && w.activeJobs) {
          w.activeJobs.delete(jobId);
          w.reportedRunningCount = Math.min(Number(w.reportedRunningCount || 0), w.activeJobs.size);
        }
        try {
          this.onWorkersChanged(this.getPublicWorkers());
        } catch (err) {
          __swallow("higgsfield_ext_bridge:cleanupNotify", err);
        }
      };

      const onAbort = () => {
        const j = this.jobs.get(jobId);
        if (j) j.aborted = true;
        cleanup();
        reject(new Error("USER_STOPPED"));
      };
      if (signal) {
        if (signal.aborted) return onAbort();
        signal.addEventListener("abort", onAbort, { once: true });
      }

      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`Higgsfield 插件任务超时（超过 ${Math.round(maxWaitMs / 3600000)} 小时未返回成品）`));
      }, maxWaitMs);

      const jobRec = {
        jobId,
        workerId,
        mode: mode === "image" ? "image" : "video",
        segName: String(segName || ""),
        prompt: String(prompt || ""),
        model: String(model || ""),
        aspectRatio: String(aspectRatio || "9:16"),
        resolution: String(resolution || "720P"),
        duration: Number(duration || 10),
        strictUnlimited: Boolean(strictUnlimited),
        imgPaths: Array.isArray(imgPaths) ? imgPaths.slice() : [],
        outPath,
        state: "queued",
        aborted: false,
        createdAt: Date.now(),
        resolve: (val) => {
          cleanup();
          resolve(val);
        },
        reject: (err) => {
          cleanup();
          reject(err);
        },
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

    const u = new URL(req.url, `http://127.0.0.1:${this.port || DEFAULT_HIGGSFIELD_BRIDGE_PORT}`);
    const p = u.pathname;

    if (req.method === "GET" && p === "/bridge/ping") {
      return sendJson(res, 200, {
        ok: true,
        service: "video-workbench-higgsfield-bridge",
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
      const prevReady = Boolean(prev && prev.pageReady);
      const prevRunning = Number((prev && prev.reportedRunningCount) || 0);

      const activeJobs = prev && prev.activeJobs ? prev.activeJobs : new Set();
      for (const jid of [...activeJobs]) {
        if (!this.jobs.has(jid)) activeJobs.delete(jid);
      }

      const maxConcurrent = Math.max(1, Math.min(4, Number(body.maxConcurrent) || 1));
      const reportedRunningCount = Math.max(0, Number(body.runningCount ?? (body.busy ? 1 : 0)) || 0);

      const rec = {
        workerId,
        label: String(body.label || (prev && prev.label) || `${body.browser || "Chrome"} Higgsfield`).trim(),
        browser: String(body.browser || (prev && prev.browser) || "Chrome").trim(),
        pageReady: Boolean(body.pageReady),
        mode: String(body.mode || "video"),
        model: String(body.model || ""),
        unlimited: Boolean(body.unlimited),
        maxConcurrent,
        reportedRunningCount,
        activeJobs,
        lastSeenMs: Date.now(),
        lastDispatchedAt: prev ? prev.lastDispatchedAt : 0,
      };
      this.workers.set(workerId, rec);

      if (!wasOnline || prevReady !== rec.pageReady || prevRunning !== rec.reportedRunningCount) {
        try {
          this.onWorkersChanged(this.getPublicWorkers());
        } catch (err) {
          __swallow("higgsfield_ext_bridge:hbNotify", err);
        }
      }

      let dispatchJob = null;
      if (rec.reportedRunningCount < rec.maxConcurrent) {
        for (const jid of rec.activeJobs) {
          const j = this.jobs.get(jid);
          if (j && j.state === "queued" && !j.aborted) {
            j.state = "dispatched";
            dispatchJob = {
              jobId: j.jobId,
              mode: j.mode,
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
                mime: inferMediaMime(fp),
                url: `http://127.0.0.1:${this.port}/bridge/asset/${encodeURIComponent(j.jobId)}/${idx}`,
              })),
            };
            break;
          }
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
        "Content-Type": inferMediaMime(fp),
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
      if (!j) return sendJson(res, 404, { ok: false, error: "JOB_NOT_FOUND" });
      j.state = "running";
      const w = this.workers.get(j.workerId);
      if (w) w.lastSeenMs = Date.now();
      const pct = Number(body.pct);
      const status = String(body.status || "生成中");
      const stageLabel = String(body.stageLabel || "");
      try {
        j.onProgress(Number.isFinite(pct) ? pct : 50, status, stageLabel);
      } catch (err) {
        __swallow("higgsfield_ext_bridge:progressCb", err);
      }
      return sendJson(res, 200, { ok: true, aborted: Boolean(j.aborted) });
    }

    if (req.method === "POST" && p === "/bridge/complete") {
      const body = await readJsonBody(req);
      const j = this.jobs.get(String(body.jobId || ""));
      if (!j) return sendJson(res, 404, { ok: false, error: "JOB_NOT_FOUND" });

      if (!body.ok) {
        const errMsg = String(body.error || "Higgsfield 插件执行失败");
        j.reject(new Error(errMsg));
        return sendJson(res, 200, { ok: true });
      }

      const mediaUrl = String(body.mediaUrl || body.videoUrl || "").trim();
      if (!mediaUrl) {
        j.reject(new Error("Higgsfield 插件回报完成但缺少成品下载地址"));
        return sendJson(res, 200, { ok: true });
      }

      j.state = "downloading";
      try {
        j.onProgress(94, "下载中", "成品已就绪，工作台正在高速下载归档...");
      } catch (err) {
        __swallow("higgsfield_ext_bridge:downloadStartCb", err);
      }
      sendJson(res, 200, { ok: true, downloading: true });

      downloadMediaWithRetry(mediaUrl, j.outPath, {
        retries: 5,
        signal: j.signal,
        fetchImpl: this.fetchImpl,
        minBytes: j.mode === "image" ? 512 : 1024,
        onAttempt: (cur, total) => {
          if (cur > 1) {
            try {
              j.onProgress(95, "下载中", `网络抖动，工作台自动重连下载 (${cur}/${total})...`);
            } catch (err) {
              __swallow("higgsfield_ext_bridge:downloadRetryCb", err);
            }
          }
        },
      })
        .then((savedPath) => {
          j.resolve({
            ok: true,
            outputPath: savedPath,
            mediaUrl,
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
  DEFAULT_HIGGSFIELD_BRIDGE_PORT,
  WORKER_OFFLINE_MS,
  DEFAULT_MAX_JOB_WAIT_MS,
  HiggsfieldExtBridgeServer,
  downloadMediaWithRetry,
};
