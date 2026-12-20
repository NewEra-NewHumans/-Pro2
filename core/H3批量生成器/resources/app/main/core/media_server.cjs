"use strict";
const { swallow: __swallow } = require("./swallow.cjs");

/**
 * 本地高性能媒体流与本地受保护 RPC 服务模块
 * 支持图片 LRU 缩略图、视频/音频 HTTP 206 Range 拖拽快进、macOS 独立窗口静态资源、SSE 推送与本地 MCP 桥接
 */

const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const crypto = require("node:crypto");

function findAnyExistingMp4(engine, defaultVideoOutputDir) {
  if (engine && engine.outputDir && fs.existsSync(engine.outputDir)) {
    try {
      const files = fs.readdirSync(engine.outputDir).filter((f) => f.toLowerCase().endsWith(".mp4"));
      if (files.length > 0) return path.join(engine.outputDir, files[0]);
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("media_server.cjs:findAnyExistingMp4", _swallowErr); }
  }
  const searchDirs = [defaultVideoOutputDir].filter(Boolean);
  for (const d of searchDirs) {
    try {
      if (!fs.existsSync(d)) continue;
      for (const sub of fs.readdirSync(d)) {
        const subFull = path.join(d, sub);
        if (fs.statSync(subFull).isDirectory()) {
          const mp4s = fs.readdirSync(subFull).filter((f) => f.toLowerCase().endsWith(".mp4"));
          if (mp4s.length > 0) return path.join(subFull, mp4s[0]);
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("media_server.cjs:findAnyExistingMp4", _swallowErr); }
  }
  return "";
}

function startLocalMediaServer(engine, deps) {
  const {
    appDir,
    workflowRootDir,
    defaultVideoOutputDir,
    localApiToken,
    isElectronRuntime,
    maxRpcBodyBytes,
    mediaExts,
    nativeImage,
    sseClients,
    rpcHandlers,
    normalizeOsPath,
    resolveAssetFile,
    onPortReady,
  } = deps;

  let mediaServerPort = 0;

  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      try {
        const u = new URL(req.url, "http://127.0.0.1");

        // 0. 本地接口访问控制
        const allowedHosts = new Set([`127.0.0.1:${mediaServerPort}`, `localhost:${mediaServerPort}`]);
        if (!allowedHosts.has(String(req.headers.host || ""))) {
          res.writeHead(403);
          res.end();
          return;
        }
        const reqOrigin = req.headers.origin;
        const originOk =
          !reqOrigin ||
          reqOrigin === "null" ||
          reqOrigin === `http://127.0.0.1:${mediaServerPort}` ||
          reqOrigin === `http://localhost:${mediaServerPort}`;
        const presented = String(req.headers["x-h3-token"] || u.searchParams.get("token") || "");
        const tokenOk =
          presented.length === localApiToken.length &&
          crypto.timingSafeEqual(Buffer.from(presented), Buffer.from(localApiToken));
        const isApi = u.pathname === "/api/ipc" || u.pathname === "/api/events";
        const isLocalMcpClient = tokenOk && req.headers["x-h3-mcp"] === "1" && !reqOrigin;
        if (isApi && isElectronRuntime && !isLocalMcpClient) {
          res.writeHead(404);
          res.end();
          return;
        }
        if ((isApi || u.pathname === "/media") && (!originOk || !tokenOk)) {
          res.writeHead(403);
          res.end();
          return;
        }
        res.setHeader("X-Content-Type-Options", "nosniff");

        // 1. 支持 macOS 免安装独立窗口模式直接加载主界面与静态资源
        if (u.pathname === "/" || u.pathname === "/index.html") {
          const htmlPath = path.join(appDir, "index.html");
          const pageHtml = fs
            .readFileSync(htmlPath, "utf8")
            .replace("<head>", `<head>\n<meta name="h3-api-token" content="${isElectronRuntime ? "" : localApiToken}">`);
          const buf = Buffer.from(pageHtml, "utf8");
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Length": buf.length,
            "Cache-Control": "no-store",
          });
          res.end(buf);
          return;
        }
        if (u.pathname === "/app_icon.png" || u.pathname === "/favicon.ico") {
          const icPath = path.join(appDir, "app_icon.png");
          if (fs.existsSync(icPath)) {
            const buf = fs.readFileSync(icPath);
            res.writeHead(200, { "Content-Type": "image/png", "Content-Length": buf.length });
            res.end(buf);
            return;
          }
        }
        if (u.pathname.startsWith("/renderer/")) {
          const rendererRoot = path.resolve(appDir, "renderer");
          const relPath = decodeURIComponent(u.pathname.slice("/renderer/".length)).replace(/^\/+/, "");
          const targetPath = path.resolve(rendererRoot, relPath);
          if (
            (targetPath === rendererRoot || targetPath.startsWith(rendererRoot + path.sep)) &&
            fs.existsSync(targetPath) &&
            fs.statSync(targetPath).isFile()
          ) {
            const ext = path.extname(targetPath).toLowerCase();
            const mimeMap = {
              ".js": "application/javascript; charset=utf-8",
              ".css": "text/css; charset=utf-8",
              ".json": "application/json; charset=utf-8",
              ".svg": "image/svg+xml",
              ".png": "image/png",
            };
            const buf = fs.readFileSync(targetPath);
            res.writeHead(200, {
              "Content-Type": mimeMap[ext] || "application/octet-stream",
              "Content-Length": buf.length,
              "Cache-Control": "no-store",
            });
            res.end(buf);
            return;
          }
          res.writeHead(404);
          res.end();
          return;
        }

        // 2. SSE 实时状态推送通道
        if (u.pathname === "/api/events") {
          res.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
          });
          res.write(`event: h3:stateUpdated\ndata: ${JSON.stringify(engine.getPublicState())}\n\n`);
          sseClients.add(res);
          req.on("close", () => sseClients.delete(res));
          return;
        }

        // 3. JSON-RPC 桥接通道
        if (u.pathname === "/api/ipc" && req.method === "POST") {
          if (!/^application\/json\b/i.test(String(req.headers["content-type"] || ""))) {
            res.writeHead(415);
            res.end();
            return;
          }
          const chunks = [];
          let bodyBytes = 0;
          let tooLarge = false;
          req.on("data", (c) => {
            bodyBytes += c.length;
            if (bodyBytes > maxRpcBodyBytes) {
              tooLarge = true;
              chunks.length = 0;
              req.destroy();
              return;
            }
            chunks.push(c);
          });
          req.on("end", async () => {
            if (tooLarge) return;
            try {
              const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
              const fn = rpcHandlers.get(body.channel);
              if (!fn) {
                res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
                res.end(JSON.stringify({ ok: false, error: `Unknown IPC channel: ${body.channel}` }));
                return;
              }
              const args = Array.isArray(body.args) ? body.args : [];
              const result = await fn(...args);
              res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
              res.end(JSON.stringify({ ok: true, result }));
            } catch (err) {
              res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
              res.end(JSON.stringify({ ok: false, error: err.message || String(err) }));
            }
          });
          return;
        }

        if (u.pathname === "/media") {
          let targetPath = normalizeOsPath(u.searchParams.get("path") || "");
          if (targetPath.startsWith("__DEMO_VIDEO__")) {
            const fallbackMp4 = findAnyExistingMp4(engine, defaultVideoOutputDir);
            if (fallbackMp4) {
              targetPath = fallbackMp4;
            } else {
              res.writeHead(404);
              res.end("No demo mp4 on disk");
              return;
            }
          }
          if (targetPath && !fs.existsSync(targetPath) && engine && engine.imageDir) {
            const resolved = resolveAssetFile(engine.imageDir, path.basename(targetPath));
            if (resolved) targetPath = resolved;
          }
          if (!targetPath || !fs.existsSync(targetPath)) {
            res.writeHead(404);
            res.end("Not Found");
            return;
          }
          const stat = fs.statSync(targetPath);
          const ext = path.extname(targetPath).toLowerCase();
          if (!mediaExts.has(ext)) {
            res.writeHead(403);
            res.end("Forbidden file type");
            return;
          }
          const mimeMap = {
            ".mp4": "video/mp4",
            ".webm": "video/webm",
            ".mov": "video/quicktime",
            ".png": "image/png",
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".webp": "image/webp",
            ".gif": "image/gif",
            ".wav": "audio/wav",
            ".mp3": "audio/mpeg",
            ".m4a": "audio/mp4",
            ".aac": "audio/aac",
            ".ogg": "audio/ogg",
            ".flac": "audio/flac",
          };
          const contentType = mimeMap[ext] || "application/octet-stream";
          const range = req.headers.range;
          const mtimeTag = Math.floor(stat.mtimeMs || 0);
          const reqThumbW = parseInt(u.searchParams.get("w") || "0", 10);
          const isResizableImg = ext === ".png" || ext === ".jpg" || ext === ".jpeg" || ext === ".webp";

          if (!range && isResizableImg && Number.isFinite(reqThumbW) && reqThumbW >= 64 && reqThumbW <= 1200 && nativeImage) {
            const thumbEtag = `"t-${reqThumbW}-${stat.size}-${mtimeTag}"`;
            if (req.headers["if-none-match"] === thumbEtag) {
              res.writeHead(304, { ETag: thumbEtag, "Cache-Control": "public, max-age=3600" });
              res.end();
              return;
            }
            if (!server._thumbCache) server._thumbCache = new Map();
            const thumbKey = `${targetPath}|${reqThumbW}|${mtimeTag}`;
            let thumbBuf = server._thumbCache.get(thumbKey);
            if (!thumbBuf) {
              try {
                const nImg = nativeImage.createFromPath(targetPath);
                if (nImg && !nImg.isEmpty()) {
                  const sz = nImg.getSize();
                  const resized = sz && sz.width > reqThumbW ? nImg.resize({ width: reqThumbW, quality: "good" }) : nImg;
                  thumbBuf = resized.toJPEG(78);
                  if (server._thumbCache.size >= 240) {
                    const oldest = server._thumbCache.keys().next().value;
                    if (oldest) server._thumbCache.delete(oldest);
                  }
                  server._thumbCache.set(thumbKey, thumbBuf);
                }
              } catch (_swallowErr) { typeof __swallow === "function" && __swallow("media_server.cjs:startLocalMediaServer", _swallowErr); }
            } else {
              server._thumbCache.delete(thumbKey);
              server._thumbCache.set(thumbKey, thumbBuf);
            }
            if (thumbBuf && thumbBuf.length > 0) {
              res.writeHead(200, {
                "Content-Length": thumbBuf.length,
                "Content-Type": "image/jpeg",
                "Cache-Control": "public, max-age=3600",
                ETag: thumbEtag,
              });
              res.end(thumbBuf);
              return;
            }
          }

          if (range && (contentType.startsWith("video/") || contentType.startsWith("audio/"))) {
            const parts = range.replace(/bytes=/, "").split("-");
            const start = parseInt(parts[0], 10);
            const end = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
            if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end >= stat.size) {
              res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
              res.end();
              return;
            }
            const chunkSize = end - start + 1;
            res.writeHead(206, {
              "Content-Range": `bytes ${start}-${end}/${stat.size}`,
              "Accept-Ranges": "bytes",
              "Content-Length": chunkSize,
              "Content-Type": contentType,
            });
            const stream = fs.createReadStream(targetPath, { start, end });
            stream.on("error", () => { try { res.end(); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("media_server.cjs:startLocalMediaServer", _swallowErr); } });
            stream.pipe(res);
          } else {
            const fileEtag = `"f-${stat.size}-${mtimeTag}"`;
            if (req.headers["if-none-match"] === fileEtag) {
              res.writeHead(304, { ETag: fileEtag, "Cache-Control": "public, max-age=3600" });
              res.end();
              return;
            }
            res.writeHead(200, {
              "Content-Length": stat.size,
              "Content-Type": contentType,
              "Accept-Ranges": "bytes",
              "Cache-Control": "public, max-age=3600",
              ETag: fileEtag,
            });
            const stream = fs.createReadStream(targetPath);
            stream.on("error", () => { try { res.end(); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("media_server.cjs:startLocalMediaServer", _swallowErr); } });
            stream.pipe(res);
          }
          return;
        }
        res.writeHead(404);
        res.end();
      } catch {
        try {
          if (!res.headersSent) res.writeHead(500);
          res.end();
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("media_server.cjs:startLocalMediaServer", _swallowErr); }
      }
    });
    server.listen(0, "127.0.0.1", () => {
      mediaServerPort = server.address().port;
      if (typeof onPortReady === "function") onPortReady(mediaServerPort);
      try {
        const rtDir = path.join(workflowRootDir, ".runtime");
        fs.mkdirSync(rtDir, { recursive: true });
        const bridgePath = path.join(rtDir, "workbench_mcp_bridge.json");
        fs.writeFileSync(
          bridgePath,
          JSON.stringify({ port: mediaServerPort, token: localApiToken, pid: process.pid, updatedAt: Date.now() }, null, 2),
          { encoding: "utf8", mode: 0o600 }
        );
        try { fs.chmodSync(bridgePath, 0o600); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("media_server.cjs:bridgeChmod", _swallowErr); }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("media_server.cjs:startLocalMediaServer", _swallowErr); }
      resolve(mediaServerPort);
    });
  });
}

module.exports = {
  findAnyExistingMp4,
  startLocalMediaServer,
};
