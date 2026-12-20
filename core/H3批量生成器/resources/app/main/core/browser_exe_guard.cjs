"use strict";

// 安全：账号/IPC 传入的 browserExe 只允许已知浏览器可执行文件，
// 防渲染层被攻陷或导入数据污染后借「打开浏览器」启动任意程序。
const path = require("node:path");

const ALLOWED_BROWSER_BASENAMES = new Set([
  "chrome", "chrome.exe",
  "chromium", "chromium.exe",
  "msedge", "msedge.exe",
  "brave", "brave.exe",
  "firefox", "firefox.exe",
  "google chrome", "microsoft edge", "brave browser",
]);

function isAllowedBrowserExe(exePath) {
  const base = path.basename(String(exePath || "").trim()).toLowerCase();
  return ALLOWED_BROWSER_BASENAMES.has(base);
}

module.exports = { isAllowedBrowserExe };
