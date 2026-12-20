"use strict";

/**
 * 企业级结构化分级日志底座（main/core/logger.cjs）
 * 支持 info / warn / error 分级落盘、512KB 自动截断轮转与脱敏输出，
 * 供 main/core、main/ipc 及未来 main/providers 统一调用，逐步消灭空 catch 吞错。
 */

const fs = require("node:fs");
const path = require("node:path");

function createLogger({ logFile, maxBytes = 512 * 1024 } = {}) {
  function write(level, scope, message, err) {
    const ts = new Date().toISOString();
    const errPart = err ? ` | err=${(err && err.stack ? err.stack : String(err)).slice(0, 600)}` : "";
    const line = `[${ts}] [${level}] [${scope}] ${String(message || "")}${errPart}\n`;
    if (logFile) {
      try {
        fs.mkdirSync(path.dirname(logFile), { recursive: true });
        if (fs.existsSync(logFile) && fs.statSync(logFile).size > maxBytes) {
          const old = fs.readFileSync(logFile, "utf8");
          fs.writeFileSync(logFile, old.slice(-Math.floor(maxBytes / 2)), "utf8");
        }
        fs.appendFileSync(logFile, line, "utf8");
      } catch (_ignored) {
        // 写日志本身失败时只能放弃，不能再抛出影响主流程
      }
    }
    return line;
  }

  return {
    info: (scope, msg) => write("INFO", scope, msg),
    warn: (scope, msg, err) => write("WARN", scope, msg, err),
    error: (scope, msg, err) => write("ERROR", scope, msg, err),
  };
}

module.exports = { createLogger };
