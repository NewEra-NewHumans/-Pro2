"use strict";

const { spawn } = require("node:child_process");
const { swallow: __swallow } = require("./swallow.cjs");

/**
 * 工业级自动关机调度引擎（支持「任务跑完后关机」与「定时/倒计时关机」）
 * - 全程带 60 秒可取消缓冲倒计时，绝不强制丢数据
 * - 「任务跑完后关机」若开启时当前无运行任务，自动进入等待态，不会立即关机
 * - 支持自定义 execShutdown / execAbort / nowFn 依赖注入，便于 100% 无头单测
 */
function createAutoShutdownManager({
  getActiveJobCount = () => 0,
  onStatusChange = null,
  onLog = null,
  onToast = null,
  execShutdown = null,
  execAbort = null,
  nowFn = () => Date.now(),
  countdownSec = 60,
  idleStableSec = 10,
  pollIntervalMs = 1000,
} = {}) {
  const state = {
    mode: "off", // off | after_jobs | timer
    phase: "idle", // idle | armed_waiting_jobs | armed_timer | countdown | triggered
    targetAt: 0,
    countdownEndsAt: 0,
    sawActiveJobs: false,
    idleSinceMs: 0,
    systemShutdownIssued: false,
    summary: "未开启",
  };

  let ticker = null;

  function log(msg) {
    if (typeof onLog === "function") {
      try { onLog(msg); } catch (_e) { __swallow("auto_shutdown.cjs:log", _e); }
    }
  }

  function toast(msg, type = "info") {
    if (typeof onToast === "function") {
      try { onToast(msg, type); } catch (_e) { __swallow("auto_shutdown.cjs:toast", _e); }
    }
  }

  function runSystemShutdown() {
    if (typeof execShutdown === "function") {
      execShutdown();
      return;
    }
    try {
      if (process.platform === "win32") {
        // 留 15 秒系统缓冲（非 /f 强杀），Windows 允许用户保存或撤回
        spawn("shutdown", ["/s", "/t", "15", "/c", "Video Workbench Pro Auto Shutdown"], {
          stdio: "ignore",
          windowsHide: true,
        }).unref();
      } else if (process.platform === "darwin") {
        spawn("osascript", ["-e", 'tell application "System Events" to shut down'], {
          stdio: "ignore",
        }).unref();
      } else {
        spawn("shutdown", ["-h", "+1"], { stdio: "ignore" }).unref();
      }
    } catch (_e) {
      __swallow("auto_shutdown.cjs:runSystemShutdown", _e);
    }
  }

  function runSystemAbort() {
    if (typeof execAbort === "function") {
      execAbort();
      return;
    }
    try {
      if (process.platform === "win32") {
        spawn("shutdown", ["/a"], { stdio: "ignore", windowsHide: true }).unref();
      } else if (process.platform === "linux") {
        spawn("shutdown", ["-c"], { stdio: "ignore" }).unref();
      }
    } catch (_e) {
      __swallow("auto_shutdown.cjs:runSystemAbort", _e);
    }
  }

  function getStatus() {
    const now = nowFn();
    const activeJobs = Math.max(0, Number(getActiveJobCount() || 0));
    let remainingSec = 0;
    if (state.phase === "countdown" && state.countdownEndsAt > 0) {
      remainingSec = Math.max(0, Math.ceil((state.countdownEndsAt - now) / 1000));
    } else if (state.phase === "armed_timer" && state.targetAt > 0) {
      remainingSec = Math.max(0, Math.ceil((state.targetAt - now) / 1000));
    }
    return {
      ok: true,
      enabled: state.mode !== "off",
      mode: state.mode,
      phase: state.phase,
      targetAt: state.targetAt,
      countdownEndsAt: state.countdownEndsAt,
      remainingSec,
      activeJobs,
      sawActiveJobs: state.sawActiveJobs,
      summary: state.summary,
    };
  }

  function notify() {
    if (typeof onStatusChange === "function") {
      try { onStatusChange(getStatus()); } catch (_e) { __swallow("auto_shutdown.cjs:notify", _e); }
    }
  }

  function stopTicker() {
    if (ticker) {
      clearInterval(ticker);
      ticker = null;
    }
  }

  function ensureTicker() {
    if (ticker) return;
    ticker = setInterval(() => tick(), Math.max(200, Number(pollIntervalMs) || 1000));
    if (typeof ticker.unref === "function") ticker.unref();
  }

  function enterCountdown(reasonText) {
    const now = nowFn();
    state.phase = "countdown";
    state.countdownEndsAt = now + Math.max(5, Number(countdownSec) || 60) * 1000;
    state.summary = reasonText || `即将在 ${countdownSec} 秒后自动关机`;
    log(`[自动关机] ${state.summary}，期间可随时一键取消`);
    toast(`${state.summary}，可在 60 秒内随时取消`, "warning");
    notify();
  }

  function tick() {
    if (state.mode === "off") {
      stopTicker();
      return;
    }
    const now = nowFn();

    if (state.phase === "countdown") {
      if (state.mode === "after_jobs" && Number(getActiveJobCount() || 0) > 0) {
        // 缓冲期间又来了新任务，自动中止倒计时回到监控态
        state.phase = "armed_waiting_jobs";
        state.countdownEndsAt = 0;
        state.idleSinceMs = 0;
        state.sawActiveJobs = true;
        state.summary = "检测到新任务，继续等待全部完成";
        log("[自动关机] 缓冲期间检测到新任务，已自动暂停关机倒计时");
        notify();
        return;
      }
      if (now >= state.countdownEndsAt) {
        state.phase = "triggered";
        state.systemShutdownIssued = true;
        state.summary = "已发送系统关机指令";
        stopTicker();
        log("[自动关机] 60 秒缓冲倒计时结束，正在执行系统关机指令");
        runSystemShutdown();
        notify();
        return;
      }
      const left = Math.max(0, Math.ceil((state.countdownEndsAt - now) / 1000));
      state.summary = `${left} 秒后自动关机`;
      notify();
      return;
    }

    if (state.mode === "timer" && state.phase === "armed_timer") {
      const leftMs = state.targetAt - now;
      if (leftMs <= Math.max(5, Number(countdownSec) || 60) * 1000) {
        state.phase = "countdown";
        state.countdownEndsAt = Math.max(now + 1000, state.targetAt);
        const left = Math.max(1, Math.ceil((state.countdownEndsAt - now) / 1000));
        state.summary = `${left} 秒后自动关机`;
        toast(`定时关机已进入最后 ${left} 秒缓冲倒计时，可随时取消`, "warning");
        notify();
      }
      return;
    }

    if (state.mode === "after_jobs" && state.phase === "armed_waiting_jobs") {
      const activeJobs = Math.max(0, Number(getActiveJobCount() || 0));
      if (activeJobs > 0) {
        state.sawActiveJobs = true;
        state.idleSinceMs = 0;
        state.summary = `等待 ${activeJobs} 个任务完成后自动关机`;
      } else if (state.sawActiveJobs) {
        if (!state.idleSinceMs) state.idleSinceMs = now;
        if (now - state.idleSinceMs >= Math.max(1, Number(idleStableSec) || 10) * 1000) {
          enterCountdown("全部任务已完成，60 秒后自动关机");
        } else {
          state.summary = "任务已清空，确认稳定后进入关机倒计时";
        }
      } else {
        state.summary = "已开启（等待任务开始，不会立即关机）";
      }
    }
  }

  function parseAtTimeToMs(atTimeStr, nowMs) {
    const m = String(atTimeStr || "").trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return 0;
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return 0;
    const d = new Date(nowMs);
    d.setHours(hh, mm, 0, 0);
    if (d.getTime() <= nowMs + 15 * 1000) {
      d.setDate(d.getDate() + 1);
    }
    return d.getTime();
  }

  function configure({ mode = "off", minutes = 0, atTime = "" } = {}) {
    const cleanMode = String(mode || "off").trim().toLowerCase();
    if (cleanMode === "off") {
      return cancel({ silent: false });
    }
    const now = nowFn();
    state.systemShutdownIssued = false;
    state.countdownEndsAt = 0;
    state.idleSinceMs = 0;

    if (cleanMode === "after_jobs") {
      const activeJobs = Math.max(0, Number(getActiveJobCount() || 0));
      state.mode = "after_jobs";
      state.phase = "armed_waiting_jobs";
      state.targetAt = 0;
      state.sawActiveJobs = activeJobs > 0;
      state.summary =
        activeJobs > 0
          ? `等待 ${activeJobs} 个任务完成后自动关机`
          : "已开启（等待任务开始，不会立即关机）";
      ensureTicker();
      log(`[自动关机] 已开启「任务跑完后自动关机」（当前活跃任务 ${activeJobs} 个）`);
      toast(
        activeJobs > 0
          ? `已开启：当前 ${activeJobs} 个任务全部完成后将进入 60 秒关机倒计时`
          : "已开启「任务跑完后关机」（当前无任务，不会立即关机）",
        "success"
      );
      notify();
      return getStatus();
    }

    if (cleanMode === "timer") {
      let targetMs = 0;
      if (atTime && String(atTime).trim()) {
        targetMs = parseAtTimeToMs(atTime, now);
        if (!targetMs) return { ok: false, error: "定时格式无效，请使用 HH:MM（如 03:30）" };
      } else {
        const mins = Number(minutes);
        if (!Number.isFinite(mins) || mins < 1 || mins > 1440) {
          return { ok: false, error: "定时时长需在 1 ~ 1440 分钟之间" };
        }
        targetMs = now + Math.round(mins * 60 * 1000);
      }
      state.mode = "timer";
      state.targetAt = targetMs;
      state.sawActiveJobs = false;
      const d = new Date(targetMs);
      const hhmm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
      if (targetMs - now <= Math.max(5, Number(countdownSec) || 60) * 1000) {
        state.phase = "countdown";
        state.countdownEndsAt = targetMs;
        state.summary = `${Math.max(1, Math.ceil((targetMs - now) / 1000))} 秒后自动关机`;
      } else {
        state.phase = "armed_timer";
        state.summary = `定时 ${hhmm} 自动关机`;
      }
      ensureTicker();
      log(`[自动关机] 已设定定时关机：${hhmm}`);
      toast(`已开启定时关机（预计 ${hhmm}，最后 60 秒可随时取消）`, "success");
      notify();
      return getStatus();
    }

    return { ok: false, error: `不支持的自动关机模式: ${cleanMode}` };
  }

  function cancel({ silent = false } = {}) {
    const wasActive = state.mode !== "off" || state.systemShutdownIssued;
    stopTicker();
    if (state.systemShutdownIssued) {
      runSystemAbort();
    }
    state.mode = "off";
    state.phase = "idle";
    state.targetAt = 0;
    state.countdownEndsAt = 0;
    state.sawActiveJobs = false;
    state.idleSinceMs = 0;
    state.systemShutdownIssued = false;
    state.summary = "未开启";
    if (wasActive && !silent) {
      log("[自动关机] 已取消自动关机计划");
      toast("已取消自动关机", "info");
    }
    notify();
    return getStatus();
  }

  function dispose() {
    stopTicker();
  }

  return {
    getStatus,
    configure,
    cancel,
    tick,
    dispose,
  };
}

module.exports = { createAutoShutdownManager };
