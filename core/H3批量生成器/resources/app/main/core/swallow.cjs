"use strict";
/**
 * swallow.cjs —— "被忽略的错误"统一记录点
 *
 * 以前全仓有 500 多处 `catch {}`：出了错既不提示也不留痕，表现就是"莫名其妙不动了 / 结果不对"。
 * 现在每一处都改成调用 swallow(位置, 错误)，统一写进诊断日志：
 *   %APPDATA%\H3批量生成器\logs\诊断日志_已忽略错误.log
 * 这些地方原本就设计成"出错也继续"（比如探测文件、清理临时文件），所以这里只记录、不改变流程。
 * 和出片直接相关的错误仍然会写进界面上的运行日志。
 *
 * 防刷屏：同一个位置 60 秒内只记一次，并累计被忽略的次数；内存里最多保留最近 300 条。
 */

const fs = require("node:fs");
const path = require("node:path");

const SAME_SCOPE_INTERVAL_MS = 60 * 1000;
const MAX_FILE_BYTES = 1024 * 1024;
const RECENT_LIMIT = 300;

let logFile = "";
const lastWrite = new Map();
const pendingCount = new Map();
const recent = [];

function configureSwallowLog(filePath) {
  logFile = String(filePath || "");
  if (!logFile) return;
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    if (recent.length) appendLines(recent.map((r) => r.line));
  } catch (_ignored) {
    logFile = "";
  }
}

function appendLines(lines) {
  if (!logFile || !lines.length) return;
  try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > MAX_FILE_BYTES) {
      const old = fs.readFileSync(logFile, "utf8");
      fs.writeFileSync(logFile, old.slice(-Math.floor(MAX_FILE_BYTES / 2)), "utf8");
    }
    fs.appendFileSync(logFile, lines.join(""), "utf8");
  } catch (_ignored) {
    // 写诊断日志本身失败时只能放弃，不能再抛出影响主流程
  }
}

// 诊断日志可能被发给别人看，写之前把看起来像密钥/令牌的内容打码
function redact(text) {
  return String(text)
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/-]+=*/gi, "$1***")
    .replace(/((?:api[_-]?key|token|auth(?:orization)?|rh-comfy-auth|cookie|password|secret)["']?\s*[:=]\s*["']?)(?!Bearer\b)[^\s&"',;]+/gi, "$1***")
    .replace(/\b[A-Za-z0-9+_-]{32,}={0,2}/g, "***");
}

function describe(err) {
  if (err === undefined) return "(无错误对象)";
  let text;
  if (err && err.stack) text = String(err.stack).split("\n").slice(0, 3).join(" | ");
  else if (err && err.message) text = String(err.message);
  else text = String(err);
  return redact(text);
}

/**
 * @param {string} scope 位置，例如 "main.cjs:startRealJob"
 * @param {unknown} err  被忽略的错误
 */
function swallow(scope, err) {
  try {
    const key = String(scope || "unknown");
    const now = Date.now();
    const prev = lastWrite.get(key) || 0;
    if (now - prev < SAME_SCOPE_INTERVAL_MS) {
      pendingCount.set(key, (pendingCount.get(key) || 0) + 1);
      return;
    }
    const skipped = pendingCount.get(key) || 0;
    pendingCount.delete(key);
    lastWrite.set(key, now);
    if (lastWrite.size > 5000) lastWrite.clear();
    const line = `[${new Date(now).toISOString()}] [${key}]${skipped ? ` (此前 60 秒内又忽略了 ${skipped} 次)` : ""} ${describe(err).slice(0, 600)}\n`;
    recent.push({ time: now, scope: key, line });
    if (recent.length > RECENT_LIMIT) recent.shift();
    appendLines([line]);
  } catch (_ignored) {
    // 记录器自身绝不能抛错
  }
}

function getRecentSwallowed() {
  return recent.slice();
}

module.exports = { swallow, configureSwallowLog, getRecentSwallowed };
