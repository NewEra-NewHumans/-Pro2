"use strict";
const { swallow: __swallow } = require("./swallow.cjs");

/**
 * 启动提速模块
 * - Python 检测结果缓存：每次启动都跑一遍 `import playwright` 要 0.3 秒以上，结果几乎不变，
 *   所以先用上次的结果，界面出来后再在后台复查，复查不过就删掉缓存，下次启动重新检测。
 * - 启动耗时记录：每次启动各阶段花了多少毫秒，写进 logs/启动耗时.log，只有时间，没有账号信息。
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFile } = require("node:child_process");

const PY_PROBE_ARGS = ["-c", "import playwright; print('PW_OK')"];

function envKey() {
  const raw = `${process.env.H3_PYTHON_PATH || ""}|${process.env.PATH || process.env.Path || ""}`;
  return crypto.createHash("sha1").update(raw).digest("hex");
}

function readCachedPython(cacheFile) {
  try {
    const c = JSON.parse(fs.readFileSync(cacheFile, "utf8"));
    if (!c || typeof c.cmd !== "string" || !c.cmd || c.env !== envKey()) return "";
    if (path.isAbsolute(c.cmd) && !fs.existsSync(c.cmd)) return "";
    return c.cmd;
  } catch {
    return ""; // 第一次启动没有缓存，或文件坏了：照常重新检测
  }
}

function writeCachedPython(cacheFile, cmd) {
  if (!cmd) return;
  try {
    fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify({ cmd, env: envKey() }), "utf8");
  } catch (e) { __swallow("startup_boost.cjs:writeCachedPython", e); }
}

/** 后台复查（不阻塞）：Python 或 playwright 没了就删缓存 */
function recheckCachedPython(cacheFile, cmd) {
  return new Promise((resolve) => {
    execFile(cmd, PY_PROBE_ARGS, { windowsHide: true, timeout: 20000 }, (err, out) => {
      const ok = !err && String(out || "").includes("PW_OK");
      if (!ok) {
        try { fs.rmSync(cacheFile, { force: true }); } catch (e) { __swallow("startup_boost.cjs:recheckCachedPython", e); }
      }
      resolve(ok);
    });
  });
}

function createStartupTimer(logFile) {
  let born = Date.now();
  try {
    if (typeof process.getCreationTime === "function") born = process.getCreationTime() || born;
  } catch (e) { __swallow("startup_boost.cjs:createStartupTimer", e); }
  const marks = [];
  const slow = [];
  let watcher = null;
  return {
    /** 启动后一小段时间里，主进程被占住超过 300 毫秒就记一笔（那段时间点什么都没反应） */
    watchStalls() {
      let last = Date.now();
      watcher = setInterval(() => {
        const now = Date.now();
        if (now - last > 350) slow.push(`卡住${now - last - 50}ms@${Math.round(now - born)}`);
        last = now;
      }, 50);
      if (watcher.unref) watcher.unref();
    },
    /** 界面请求超过 300 毫秒才有结果的，记下请求名字和耗时，不记内容 */
    noteRequest(channel, ms) {
      if (watcher && ms > 300 && slow.length < 60) slow.push(`${channel} ${Math.round(ms)}ms@${Math.round(Date.now() - born)}`);
    },
    stopWatch() {
      clearInterval(watcher);
      watcher = null;
    },
    mark(name) {
      marks.push(`${name} ${Math.round(Date.now() - born)}ms`);
    },
    flush(version) {
      try {
        fs.mkdirSync(path.dirname(logFile), { recursive: true });
        let old = [];
        try { old = fs.readFileSync(logFile, "utf8").split("\n").filter(Boolean).slice(-99); } catch (e) { if (e.code !== "ENOENT") __swallow("startup_boost.cjs:flush", e); }
        old.push(`[${new Date(born).toLocaleString("zh-CN", { hour12: false })}] ${version} ${marks.join(" / ")}${slow.length ? ` | 慢：${slow.join("，")}` : ""}`);
        fs.writeFileSync(logFile, old.join("\n") + "\n", "utf8");
      } catch (e) { __swallow("startup_boost.cjs:flush", e); }
    },
  };
}

module.exports = { readCachedPython, writeCachedPython, recheckCachedPython, createStartupTimer };
