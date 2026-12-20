"use strict";
const { swallow: __swallow } = require("./swallow.cjs");

/**
 * Electron 渲染进程与 GPU 崩溃黑屏看门狗模块 (Display Watchdog · 遵循 U-02)
 * 职责：监听界面崩溃、卡死、GPU 崩溃，后台无感自愈重载并记录「黑屏崩溃记录.txt」。
 */

const fs = require("node:fs");
const path = require("node:path");

function createDisplayWatchdog({ app, isElectronRuntime, workflowRootDir, appDataDir, getQuitting, getMainWindow }) {
  const DISPLAY_INCIDENT_FILE = (() => {
    try {
      const d = path.join(workflowRootDir, "workspace_data");
      if (fs.existsSync(d)) return path.join(d, "黑屏崩溃记录.txt");
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("display_watchdog.cjs:createDisplayWatchdog", _swallowErr); }
    return path.join(appDataDir, "黑屏崩溃记录.txt");
  })();

  function describeProcessMemory() {
    try {
      return app
        .getAppMetrics()
        .map((p) => `${p.type}${p.name ? "(" + p.name + ")" : ""}:${Math.round(((p.memory && p.memory.workingSetSize) || 0) / 1024)}MB`)
        .join(" ");
    } catch {
      return "";
    }
  }

  function writeDisplayIncident(message) {
    const ts = new Date().toLocaleString("zh-CN", { hour12: false });
    const line = `[${ts}] ${message}\n    内存：${describeProcessMemory()}\n`;
    try {
      if (fs.existsSync(DISPLAY_INCIDENT_FILE) && fs.statSync(DISPLAY_INCIDENT_FILE).size > 512 * 1024) {
        const old = fs.readFileSync(DISPLAY_INCIDENT_FILE, "utf8");
        fs.writeFileSync(DISPLAY_INCIDENT_FILE, old.slice(-256 * 1024), "utf8");
      }
      fs.appendFileSync(DISPLAY_INCIDENT_FILE, line, "utf8");
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("display_watchdog.cjs:writeDisplayIncident", _swallowErr); }
    try {
      console.warn("[黑屏看门狗]", message);
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("display_watchdog.cjs:writeDisplayIncident", _swallowErr); }
  }

  const DISPLAY_WATCHDOG = {
    hangReloadMs: 20000,
    pingEveryMs: 3000,
    recentCrashes: [],
    modalOpenSince: 0,
  };

  function installDisplayWatchdog(win) {
    if (!win || !win.webContents) return;
    const wc = win.webContents;
    let hangTimer = null;
    let reloadTimer = null;

    const scheduleReload = (why) => {
      if (getQuitting() || win.isDestroyed()) return;
      const now = Date.now();
      DISPLAY_WATCHDOG.recentCrashes = DISPLAY_WATCHDOG.recentCrashes.filter((t) => now - t < 60000);
      DISPLAY_WATCHDOG.recentCrashes.push(now);
      const n = DISPLAY_WATCHDOG.recentCrashes.length;
      const delay = n <= 1 ? 600 : n <= 3 ? 3000 : 15000;
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        reloadTimer = null;
        if (getQuitting() || win.isDestroyed()) return;
        writeDisplayIncident(`→ 自动重新加载界面（原因：${why}，1 分钟内第 ${n} 次）`);
        try {
          wc.reload();
        } catch (e) {
          writeDisplayIncident(`自动重新加载失败：${e && e.message}`);
        }
      }, delay);
    };

    wc.on("render-process-gone", (_e, details) => {
      if (getQuitting()) return;
      const reason = (details && details.reason) || "unknown";
      const reasonCn =
        {
          crashed: "界面进程崩溃",
          oom: "界面进程内存耗尽(OOM)",
          killed: "界面进程被系统/杀毒结束",
          "launch-failed": "界面进程启动失败",
          "integrity-failure": "界面进程完整性校验失败",
          "abnormal-exit": "界面进程异常退出",
          "clean-exit": "界面进程正常退出",
        }[reason] || reason;
      writeDisplayIncident(`界面黑屏：${reasonCn}（reason=${reason}, exitCode=${details && details.exitCode}）`);
      pingPendingSince = 0;
      hangLogged = false;
      DISPLAY_WATCHDOG.modalOpenSince = 0;
      if (reason !== "clean-exit") scheduleReload(reasonCn);
    });

    let pingPendingSince = 0;
    let hangLogged = false;
    let lastTickAt = Date.now();
    const pingTimer = setInterval(() => {
      if (getQuitting() || win.isDestroyed()) return clearInterval(pingTimer);
      const tickNow = Date.now();
      const gap = tickNow - lastTickAt;
      lastTickAt = tickNow;
      if (gap > DISPLAY_WATCHDOG.pingEveryMs * 3) {
        pingPendingSince = 0;
        hangLogged = false;
        return;
      }
      if (wc.isLoading() || (wc.isCrashed && wc.isCrashed())) {
        pingPendingSince = 0;
        hangLogged = false;
        return;
      }
      const now = Date.now();
      if (pingPendingSince) {
        if (DISPLAY_WATCHDOG.modalOpenSince) return;
        const stuck = now - pingPendingSince;
        if (!hangLogged && stuck >= 6000) {
          hangLogged = true;
          writeDisplayIncident("界面无响应（卡住）开始");
        }
        if (stuck >= DISPLAY_WATCHDOG.hangReloadMs && !hangTimer) {
          hangTimer = true;
          writeDisplayIncident(`界面卡死超过 ${Math.round(DISPLAY_WATCHDOG.hangReloadMs / 1000)} 秒，强制结束界面进程并重新加载`);
          pingPendingSince = 0;
          hangLogged = false;
          try {
            wc.forcefullyCrashRenderer();
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("display_watchdog.cjs:installDisplayWatchdog", _swallowErr); }
          setTimeout(() => {
            hangTimer = null;
            if (!win.isDestroyed() && !wc.isLoading()) scheduleReload("卡死后强制重载");
          }, 2500);
        }
        return;
      }
      pingPendingSince = now;
      const sentAt = now;
      wc.executeJavaScript("1", true)
        .then(() => {
          if (pingPendingSince !== sentAt) return;
          const took = Date.now() - sentAt;
          pingPendingSince = 0;
          if (hangLogged) {
            writeDisplayIncident(`界面恢复响应（卡了 ${(took / 1000).toFixed(1)} 秒）`);
            hangLogged = false;
          }
        })
        .catch(() => {
          if (pingPendingSince === sentAt) pingPendingSince = 0;
        });
    }, DISPLAY_WATCHDOG.pingEveryMs);

    win.on("unresponsive", () => {
      if (!getQuitting()) writeDisplayIncident("系统提示：窗口未响应（用户操作没有被处理）");
    });

    wc.on("did-start-loading", () => {
      DISPLAY_WATCHDOG.modalOpenSince = 0;
      pingPendingSince = 0;
      hangLogged = false;
    });

    wc.on("did-fail-load", (_e, code, desc, url, isMainFrame) => {
      if (!isMainFrame || getQuitting()) return;
      writeDisplayIncident(`界面加载失败：${desc}（code=${code}）${url ? " " + url : ""}`);
      scheduleReload("界面加载失败");
    });

    wc.on("console-message", (...args) => {
      try {
        const ev = args[0] && typeof args[0] === "object" && "level" in args[0] ? args[0] : null;
        const level = ev ? ev.level : args[1];
        const msg = ev ? ev.message : args[2];
        if ((level === 3 || level === "error") && /Uncaught|RangeError|out of memory/i.test(String(msg || ""))) {
          writeDisplayIncident(`界面脚本错误：${String(msg).slice(0, 300)}`);
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("display_watchdog.cjs:installDisplayWatchdog", _swallowErr); }
    });
  }

  function installGpuWatchdog() {
    if (!isElectronRuntime || !app || typeof app.on !== "function") return;
    app.on("child-process-gone", (_e, details) => {
      if (getQuitting() || !details) return;
      const type = details.type || "";
      const reason = details.reason || "";
      if (reason === "clean-exit") return;
      if (type === "GPU") {
        writeDisplayIncident(`显卡进程(GPU)崩溃：reason=${reason}, exitCode=${details.exitCode}（显卡驱动/硬件加速问题，系统会自动重启显卡进程）`);
        const w = getMainWindow();
        if (w && !w.isDestroyed()) {
          try {
            w.webContents.invalidate();
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("display_watchdog.cjs:installGpuWatchdog", _swallowErr); }
          setTimeout(() => {
            if (getQuitting() || w.isDestroyed()) return;
            writeDisplayIncident("→ 显卡进程崩溃后重新加载界面，避免停在黑屏");
            try {
              w.webContents.reload();
            } catch (_swallowErr) { typeof __swallow === "function" && __swallow("display_watchdog.cjs:installGpuWatchdog", _swallowErr); }
          }, 1500);
        }
      } else {
        writeDisplayIncident(`子进程退出：type=${type}${details.name ? " name=" + details.name : ""}, reason=${reason}, exitCode=${details.exitCode}`);
      }
    });
  }

  return {
    DISPLAY_INCIDENT_FILE,
    DISPLAY_WATCHDOG,
    writeDisplayIncident,
    installDisplayWatchdog,
    installGpuWatchdog,
  };
}

module.exports = { createDisplayWatchdog };
