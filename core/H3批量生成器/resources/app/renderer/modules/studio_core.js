/* [26.11.08.2] 弹确认框/输入框时告诉主进程「我在等用户」，黑屏看门狗不会把这当成卡死 */
(function () {
  const wrap = (name) => {
    const orig = window[name];
    if (typeof orig !== "function") return;
    window[name] = function () {
      try { if (window.h3Studio && window.h3Studio.notifyUiModal) window.h3Studio.notifyUiModal(true); } catch (e) { typeof __swallow === "function" && __swallow("studio_core.js:name", e); }
      try { return orig.apply(window, arguments); }
      finally { try { if (window.h3Studio && window.h3Studio.notifyUiModal) window.h3Studio.notifyUiModal(false); } catch (e) { typeof __swallow === "function" && __swallow("studio_core.js:name", e); } }
    };
  };
  wrap("alert"); wrap("confirm"); wrap("prompt");
})();

  // MAC-PORT: 按目录本身的分隔符拼路径（Windows 用反斜杠，mac 用 /）
  function joinNativePath(dir, file) {
    const d = String(dir || "");
    const sep = d.includes("/") && !d.includes("\\") ? "/" : "\\";
    return d.replace(/[\\/]+$/, "") + sep + String(file || "").replace(/^[\\/]+/, "");
  }
// macOS / Web 免安装独立窗口模式自动桥接层（当非 Electron preload 注入时自动启用 HTTP RPC + SSE）
if (!window.h3Studio) {
  const stateListeners = new Set();
  const toastListeners = new Set();
  try {
    const apiTokenMeta = document.querySelector('meta[name="h3-api-token"]');
    window.__H3_API_TOKEN = apiTokenMeta ? apiTokenMeta.content : "";
    const es = new EventSource(`/api/events?token=${encodeURIComponent(window.__H3_API_TOKEN)}`);
    es.addEventListener("h3:stateUpdated", (e) => {
      try {
        const data = JSON.parse(e.data);
        stateListeners.forEach((fn) => fn(data));
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("studio_core.js:top", _swallowErr); }
    });
    es.addEventListener("h3:toast", (e) => {
      try {
        const data = JSON.parse(e.data);
        toastListeners.forEach((fn) => fn(data));
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("studio_core.js:top", _swallowErr); }
    });
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("studio_core.js:top", _swallowErr); }

  const invokeRpc = async (channel, ...args) => {
    const resp = await fetch("/api/ipc", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-H3-Token": window.__H3_API_TOKEN || "" },
      body: JSON.stringify({ channel, args }),
    });
    const json = await resp.json();
    if (!json.ok) throw new Error(json.error || "IPC 调用失败");
    return json.result;
  };

  window.h3Studio = {
    platform: navigator.platform.toLowerCase().includes("mac") ? "darwin" : "win32",
    getState: () => invokeRpc("h3:getState"),
    loadProject: (filePath) => invokeRpc("h3:loadProject", filePath),
    rescanProjects: (payload) => invokeRpc("h3:rescanProjects", payload),
    importMdFile: (payload) => invokeRpc("h3:importMdFile", payload),
    loadExternalDrop: (payload) => invokeRpc("h3:loadExternalDrop", payload),
    browseProjectFile: () => invokeRpc("h3:browseProjectFile"),
    browseWatchDir: () => invokeRpc("h3:browseWatchDir"),
    browseCustomDir: (kind) => invokeRpc("h3:browseCustomDir", kind),
    openPromptsFolder: () => invokeRpc("h3:openPromptsFolder"),
    runUnfinished: () => invokeRpc("h3:runUnfinished"),
    runSegments: (names) => invokeRpc("h3:runSegments", names),
    stopQueue: () => invokeRpc("h3:stopQueue"),
    stopAllNow: () => invokeRpc("h3:stopAllNow"),
    stopSegment: (segName) => invokeRpc("h3:stopSegment", segName),
    recoverFromLog: () => invokeRpc("h3:recoverFromLog"),
    resetDemoSegments: () => invokeRpc("h3:resetDemoSegments"),
    saveFeedback: (payload) => invokeRpc("h3:saveFeedback", payload),
    savePrompt: (payload) => invokeRpc("h3:savePrompt", payload),
    getProjectMediaFiles: () => invokeRpc("h3:getProjectMediaFiles"),
    uploadAudio: (payload) => invokeRpc("h3:uploadAudio", payload),
    browseAudioFiles: () => invokeRpc("h3:browseAudioFiles"),
    sliceAudio: (payload) => invokeRpc("h3:sliceAudio", payload),
    refreshBalances: () => invokeRpc("h3:refreshBalances"),
    updateAccountMeta: (payload) => invokeRpc("h3:updateAccountMeta", payload),
    addAccountKey: (payload) => invokeRpc("h3:addAccountKey", payload),
    removeAccountKey: (payload) => invokeRpc("h3:removeAccountKey", payload),
    updateSettings: (patch) => invokeRpc("h3:updateSettings", patch),
    saveNetworkProxy: (payload) => invokeRpc("h3:saveNetworkProxy", payload),
    testNetworkProxy: (payload) => invokeRpc("h3:testNetworkProxy", payload),
    setWindowTopmost: (topmost) => invokeRpc("h3:setWindowTopmost", topmost),
    openOutputFolder: () => invokeRpc("h3:openOutputFolder"),
    openPath: (targetPath) => invokeRpc("h3:openPath", targetPath),
    openBrowserLogin: (url) => invokeRpc("h3:openBrowserLogin", url),
    exportAccountKeys: () => invokeRpc("h3:exportAccountKeys"),
    scanChromeProfiles: (payload) => invokeRpc("h3:scanChromeProfiles", payload),
    saveWebSeatsSelection: (payload) => invokeRpc("h3:saveWebSeatsSelection", payload),
    createRhWebSandboxSeat: (payload) => invokeRpc("h3:createRhWebSandboxSeat", payload),
    updateWebSeatMeta: (payload) => invokeRpc("h3:updateWebSeatMeta", payload),
    openChromeProfileWindow: (payload) => invokeRpc("h3:openChromeProfileWindow", payload),
    verifyWebSeatsConnection: (payload) => invokeRpc("h3:verifyWebSeatsConnection", payload),
    verifyFlowAccounts: (payload) => invokeRpc("h3:verifyFlowAccounts", payload),
    syncFlowRuntimeOptions: (payload) => invokeRpc("h3:syncFlowRuntimeOptions", payload),
    openFlowLoginAndSyncWindow: (payload) => invokeRpc("h3:openFlowLoginAndSyncWindow", payload),
    installFlowSyncBookmarks: (payload) => invokeRpc("h3:installFlowSyncBookmarks", payload),
    syncSingleChromeProfileFlow: (payload) => invokeRpc("h3:syncSingleChromeProfileFlow", payload),
    openFlowChromeHelperDir: () => invokeRpc("h3:openFlowChromeHelperDir"),
    getFlowSyncBookmarkletCode: (payload) => invokeRpc("h3:getFlowSyncBookmarkletCode", payload),
    claimWebSeatDailyBonus: (payload) => invokeRpc("h3:claimWebSeatDailyBonus", payload),
    getBrowserAccounts: () => invokeRpc("h3:getBrowserAccounts"),
    manualGetState: () => invokeRpc("h3:manualGetState"),
    manualSubmit: (payload) => invokeRpc("h3:manualSubmit", payload),
    manualCancel: (taskId) => invokeRpc("h3:manualCancel", taskId),
    manualDelete: (taskId) => invokeRpc("h3:manualDelete", taskId),
    manualOpenDir: (targetPath) => invokeRpc("h3:manualOpenDir", targetPath),
    manualBrowseFiles: () => invokeRpc("h3:manualBrowseFiles"),
    onManualUpdated: () => () => {},
    getCanvasData: (payload) => invokeRpc("h3:getCanvasData", payload),
    createDramaProject: (payload) => invokeRpc("h3:createDramaProject", payload),
    saveWizardDraft: (payload) => invokeRpc("h3:saveWizardDraft", payload),
    importWizardFiles: (payload) => invokeRpc("h3:importWizardFiles", payload),
    saveImageFeedback: (payload) => invokeRpc("h3:saveImageFeedback", payload),
    saveFinalFeedback: (payload) => invokeRpc("h3:saveFinalFeedback", payload),
    setDramaImagesDir: (payload) => invokeRpc("h3:setDramaImagesDir", payload),
    hideWizardDrama: (payload) => invokeRpc("h3:hideWizardDrama", payload),
    restoreWizardDrama: (payload) => invokeRpc("h3:restoreWizardDrama", payload),
    readDramaScripts: (payload) => invokeRpc("h3:readDramaScripts", payload),
    getToolkitData: () => invokeRpc("h3:getToolkitData"),
    saveToolkitData: (payload) => invokeRpc("h3:saveToolkitData", payload),
    browsePosterImage: (payload) => invokeRpc("h3:browsePosterImage", payload),
    cleanVram: (payload) => invokeRpc("h3:cleanVram", payload),
    colabOneClickDeploy: (payload) => invokeRpc("h3:colabOneClickDeploy", payload),
    runDiagnostics: () => invokeRpc("h3:runDiagnostics"),
    checkAppUpdate: (payload) => invokeRpc("h3:checkAppUpdate", payload),
    importUpgradeZip: (payload) => invokeRpc("h3:importUpgradeZip", payload),
    downloadAndApplyUpdate: () => invokeRpc("h3:downloadAndApplyUpdate"),
    relaunchApp: () => invokeRpc("h3:relaunchApp"),
    inspectWorkflowNodes: () => invokeRpc("h3:inspectWorkflowNodes"),
    startDragVideo: () => {},
    notifyUiModal: () => {},
    getDroppedFilePath: (file) => (file && file.path ? file.path : ""),
    onStateUpdated: (listener) => {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    onToast: (listener) => {
      toastListeners.add(listener);
      return () => toastListeners.delete(listener);
    },
    onFlowAccountSynced: () => () => {},
  };
}

let STATE = null;
let SELECTED_SEG = null;
let SELECTED_VER_FILE = "";
let CURRENT_VIDEO_SRC = "";
let CURRENT_PLAYBACK_RATE = 1.0;
let USER_WANTS_VIDEO_PLAYING = false;
let CURRENT_FILTER = "all";
let IS_TOPMOST = false;
let STORYBOARDS = [];
let DEMO_CANVAS_ANIM = null;
let LAST_MEDIA_DIR = "";

// 初始化弹簧胶囊滑块位置
function updateNavPill(activeBtn) {
  const slider = document.getElementById("navPillSlider");
  const container = document.getElementById("navTabsContainer");
  if (!slider || !activeBtn || !container) return;
  const cRect = container.getBoundingClientRect();
  const bRect = activeBtn.getBoundingClientRect();
  const offsetLeft = bRect.left - cRect.left - 4;
  slider.style.width = `${bRect.width}px`;
  slider.style.transform = `translateX(${offsetLeft}px)`;
}

// 全局胶囊切换器（.filter-pills 与 .sb-mode-switch）弹簧滑动指示器同步
function syncAllPillSliders() {
  document.querySelectorAll(".filter-pills").forEach((wrap) => {
    let slider = wrap.querySelector(".filter-pill-slider");
    if (!slider) {
      slider = document.createElement("div");
      slider.className = "filter-pill-slider";
      wrap.prepend(slider);
    }
    const actBtn = wrap.querySelector(".filter-pill-btn.active");
    if (actBtn && actBtn.offsetWidth > 0) {
      slider.style.width = `${actBtn.offsetWidth}px`;
      slider.style.transform = `translateX(${actBtn.offsetLeft}px)`;
      wrap.classList.add("has-slider");
    }
  });

  document.querySelectorAll(".sb-mode-switch").forEach((wrap) => {
    let slider = wrap.querySelector(".sb-mode-slider");
    if (!slider) {
      slider = document.createElement("div");
      slider.className = "sb-mode-slider";
      wrap.prepend(slider);
    }
    const actBtn = wrap.querySelector(".sb-mode-btn.active-draft, .sb-mode-btn.active-final");
    if (actBtn && actBtn.offsetWidth > 0) {
      const isFinal = actBtn.classList.contains("active-final");
      slider.className = `sb-mode-slider ${isFinal ? "is-final" : "is-draft"}`;
      slider.style.width = `${actBtn.offsetWidth}px`;
      slider.style.transform = `translateX(${actBtn.offsetLeft}px)`;
      wrap.classList.add("has-slider");
    }
  });
}

window.addEventListener("resize", () => {
  const act = document.querySelector(".nav-tab.active");
  if (act) updateNavPill(act);
  if (typeof syncDispatchStratSlider === "function" && STATE) {
    syncDispatchStratSlider(STATE.dispatchStrategy || "hybrid");
  }
  syncAllPillSliders();
});

function pauseAllActiveMedia() {
  USER_WANTS_VIDEO_PLAYING = false;
  const vp = document.getElementById("videoPlayer");
  if (vp) {
    try {
      vp.pause();
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("studio_core.js:pauseAllActiveMedia", _swallowErr); }
  }
  const aud = document.getElementById("inspAudioPlayer");
  if (aud && !aud.paused) {
    aud.pause();
  }
  if (DEMO_CANVAS_ANIM) {
    cancelAnimationFrame(DEMO_CANVAS_ANIM);
    DEMO_CANVAS_ANIM = null;
  }
}

let ACTIVE_NAV_TAB_ID = "canvas";
let H3_PAGE_DIRTY = true;
let ACCOUNTS_PAGE_DIRTY = true;
let SETTINGS_PAGE_DIRTY = true;
let LOG_DRAWER_DIRTY = false;
let LAST_LOG_DRAWER_SIG = "";
let INITIAL_PILLS_SYNCED = false;

function getActiveNavTabId() {
  const act = document.querySelector(".nav-tab.active");
  return (act && act.getAttribute("data-tab")) || ACTIVE_NAV_TAB_ID || "h3";
}

function switchTab(tabId, btn, skipSave = false) {
  ACTIVE_NAV_TAB_ID = tabId;
  // 只要切换标签页，立即停止视频播放；切回时也保持暂停不自动播放
  pauseAllActiveMedia();
  const pane = document.getElementById("tab-" + tabId);
  const targetBtn = btn || document.querySelector(`.nav-tab[data-tab="${tabId}"]`);
  if (!pane || !targetBtn) return;
  document.querySelectorAll(".tab-pane").forEach((el) => el.classList.remove("active"));
  document.querySelectorAll(".nav-tab").forEach((el) => el.classList.remove("active"));
  pane.classList.add("active");
  targetBtn.classList.add("active");
  if (!skipSave) {
    try {
      localStorage.setItem("h3_active_nav_tab", tabId);
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("studio_core.js:switchTab", _swallowErr); }
  }
  if (tabId === "h3" && STATE && H3_PAGE_DIRTY) {
    H3_PAGE_DIRTY = false;
    renderAll(STATE);
  }
  if (tabId === "accounts" && STATE && ACCOUNTS_PAGE_DIRTY) {
    ACCOUNTS_PAGE_DIRTY = false;
    renderAccountsPage(STATE);
  }
  if (tabId === "settings" && STATE && SETTINGS_PAGE_DIRTY) {
    SETTINGS_PAGE_DIRTY = false;
    renderSettingsPage(STATE);
  }
  requestAnimationFrame(() => {
    if (tabId === "accounts") {
      if (typeof syncPlatformEngineDOM === "function") {
        syncPlatformEngineDOM();
      }
      if (typeof syncDispatchStratSlider === "function" && STATE) {
        syncDispatchStratSlider(STATE.dispatchStrategy || "hybrid");
      }
    }
    syncAllPillSliders();
  });
  updateNavPill(targetBtn);
  if (tabId === "storyboard" && window.ManualStudio) {
    window.ManualStudio.init();
  }
  if (tabId === "tools") {
    loadToolkitData();
  }
  if (tabId === "canvas" && typeof loadCanvasData === "function") {
    loadCanvasData();
  }
}

function showToast(message, type = "info") {
  const stack = document.getElementById("toastStack");
  if (!stack) return;
  const item = document.createElement("div");
  item.className = "toast-item";
  const colorMap = {
    success: "var(--green)",
    warning: "var(--amber)",
    error: "var(--red)",
    info: "var(--blue)",
  };
  const iconMap = {
    success: "#ic-check",
    warning: "#ic-alert",
    error: "#ic-alert",
    info: "#ic-sparkles",
  };
  const rawMsg = String(message == null ? "" : message);
  const isErrLike = type === "error" || (type === "warning" && /[A-Za-z]{4,}|失败|异常|错误/.test(rawMsg));
  let displayText = rawMsg;
  let badgeHtml = "";
  if (isErrLike && window.H3ErrorHelper && typeof window.H3ErrorHelper.renderBadgeHtml === "function") {
    const wrapped = window.H3ErrorHelper.renderBadgeHtml(rawMsg, type === "error" ? "错误提示" : "警告提示");
    displayText = wrapped.rec.title;
    badgeHtml = wrapped.badgeHtml;
  }
  item.style.borderLeft = `3px solid ${colorMap[type] || "var(--blue)"}`;
  item.style.pointerEvents = "auto";
  item.innerHTML = `
    <svg class="svg-ic" style="color:${colorMap[type] || "var(--blue)"}"><use href="${iconMap[type] || "#ic-sparkles"}"></use></svg>
    <span style="flex:1;min-width:0;">${escapeAttr(displayText)}</span>
    ${badgeHtml}
  `;
  while (stack.children.length >= 2) {
    stack.firstElementChild.remove();
  }
  stack.appendChild(item);
  const ttl = isErrLike ? 5600 : 2800;
  let timer = null;
  const scheduleDismiss = (ms) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      item.style.opacity = "0";
      item.style.transform = "translateY(16px) scale(0.96)";
      item.style.transition = "all 0.24s ease";
      setTimeout(() => item.remove(), 250);
    }, ms);
  };
  item.addEventListener("mouseenter", () => clearTimeout(timer));
  item.addEventListener("mouseleave", () => scheduleDismiss(1800));
  scheduleDismiss(ttl);
}

function setSegFilter(filter, btn) {
  CURRENT_FILTER = filter;
  document.querySelectorAll(".filter-pill-btn").forEach((b) => b.classList.remove("active"));
  if (btn) btn.classList.add("active");
  syncAllPillSliders();
  if (STATE) renderAll(STATE);
}

function mediaUrl(localPath, thumbWidth = 0) {
  if (!STATE || !STATE.mediaPort || !localPath) return "";
  // encodeURIComponent 不转义 ' ( ) ，这里补齐，避免文件名逃出 onclick 里的 JS 字符串
  const enc = encodeURIComponent(localPath).replace(/['()]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
  const tk = STATE.mediaToken ? `&token=${encodeURIComponent(STATE.mediaToken)}` : "";
  const wq = Number.isFinite(Number(thumbWidth)) && Number(thumbWidth) >= 64 ? `&w=${Math.round(Number(thumbWidth))}` : "";
  return `http://127.0.0.1:${STATE.mediaPort}/media?path=${enc}${tk}${wq}`;
}

// 把任意字符串放进 onclick="fn('...')" 这类「HTML 属性里的 JS 字符串」时使用：先转 JS，再转 HTML
function jsAttr(str) {
  const js = String(str == null ? "" : str)
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/\r?\n/g, " ");
  return escapeAttr(js);
}

function computeSegProgress(s) {
  const st = s.status;
  if (st === "已完成") return { pct: 100, cls: "done", stage: "✓ 生成完成 · 100%" };
  if (st === "下载中") return { pct: s.progressNum || 97, cls: "running", stage: s.stageLabel || "拉取高清成片 · 97%" };
  if (st === "生成中") return { pct: s.progressNum || 55, cls: "running", stage: s.stageLabel || `云端渲染中 · ${s.progress || "55%"}` };
  if (st === "提交中") return { pct: s.progressNum || 24, cls: "running", stage: s.stageLabel || "提交云端工作流 · 24%" };
  if (st === "上传音频") return { pct: s.progressNum || 18, cls: "running", stage: s.stageLabel || "上传配音音频 · 18%" };
  if (st === "上传图片") return { pct: s.progressNum || 12, cls: "running", stage: s.stageLabel || "上传参考图 · 12%" };
  if (st === "排队中") return { pct: s.progressNum || 10, cls: "queue", stage: s.stageLabel || "排队等待槽位..." };
  if (st === "有改动") return { pct: 100, cls: "changed", stage: "提示词已改动 · 待重新生成" };
  if (st === "失败" || st === "缺图") return { pct: 100, cls: "fail", stage: s.note || st };
  return { pct: 0, cls: "", stage: "待生成" };
}

function statusBadgeClass(st, isSinging = false) {
  if (st === "已完成") return "st-done";
  if (["上传图片", "上传音频", "提交中", "生成中", "下载中"].includes(st)) return "st-running";
  if (st === "排队中") return "st-queue";
  if (["失败", "缺图"].includes(st)) return "st-fail";
  if (st === "有改动") return "st-changed";
  if (isSinging) return "st-singing";
  return "st-idle";
}

function getHiddenProjectsSet() {
  try {
    return new Set(JSON.parse(localStorage.getItem("h3_runner_hidden_projs") || "[]"));
  } catch {
    return new Set();
  }
}

function saveHiddenProjectsSet(setObj) {
  localStorage.setItem("h3_runner_hidden_projs", JSON.stringify([...setObj]));
}

function hideProjectItem(fileName, fullPath) {
  const s = getHiddenProjectsSet();
  s.add(fileName);
  saveHiddenProjectsSet(s);
  if (STATE) renderAll(STATE);
}

let LAST_PROJ_HTML = "";
let LAST_ACC_HTML = "";
const EXPANDED_ACC_GROUPS = new Set();
const EXPANDED_WEB_GROUPS = new Set();

// 「重跑」两步点击确认锁（告别悬停自动解锁误触：点第1下变橙色「确认重跑?」，3秒内点第2下才真正重跑）
function onRerunGuardClick(ev, btn, segName) {
  if (ev) ev.stopPropagation();
  if (!btn) return;
  if (btn.dataset.unlocked === "1") {
    if (btn._unlockTimer) {
      clearTimeout(btn._unlockTimer);
      btn._unlockTimer = null;
    }
    btn.dataset.unlocked = "0";
    btn.classList.remove("is-unlocked");
    const txtEl = btn.querySelector(".rerun-btn-txt");
    if (txtEl) txtEl.textContent = "重跑";
    runSingleSeg(segName);
    return;
  }
  btn.dataset.unlocked = "1";
  btn.classList.add("is-unlocked");
  const txtEl = btn.querySelector(".rerun-btn-txt");
  if (txtEl) txtEl.textContent = "确认重跑?";
  if (btn._unlockTimer) clearTimeout(btn._unlockTimer);
  btn._unlockTimer = setTimeout(() => {
    btn._unlockTimer = null;
    btn.dataset.unlocked = "0";
    btn.classList.remove("is-unlocked");
    const t = btn.querySelector(".rerun-btn-txt");
    if (t) t.textContent = "重跑";
  }, 3000);
}

function selectSegmentVersion(segName, verFile, ev) {
  if (ev) ev.stopPropagation();
  SELECTED_SEG = segName;
  SELECTED_VER_FILE = verFile;
  USER_WANTS_VIDEO_PLAYING = true;
  CURRENT_VIDEO_SRC = "";
  if (STATE) {
    const seg = (STATE.segments || []).find((s) => s.name === segName);
    if (seg) {
      syncSelectedSegInputs(seg, verFile);
    }
    renderAll(STATE);
  }
}

function toggleAllAccDeckGroups() {
  const groups = document.querySelectorAll("#accountsGrid .acc-deck-group");
  const totalGroups = groups.length;
  if (totalGroups === 0) return;
  let expandedCount = 0;
  groups.forEach((_, idx) => {
    if (EXPANDED_ACC_GROUPS.has(idx)) expandedCount += 1;
  });
  const shouldExpand = expandedCount < totalGroups;
  groups.forEach((grpEl, idx) => {
    if (shouldExpand) {
      EXPANDED_ACC_GROUPS.add(idx);
    } else {
      EXPANDED_ACC_GROUPS.delete(idx);
    }
    const firstAcc = grpEl.querySelector(".acc-card");
    if (firstAcc && firstAcc.offsetHeight > 30) {
      grpEl.style.setProperty("--acc-card-h", `${firstAcc.offsetHeight}px`);
    }
    grpEl.classList.toggle("is-deck-expanded", shouldExpand);
    grpEl.classList.toggle("is-deck-collapsed", !shouldExpand);
  });
  syncAccBottomToggleBtn();
}

function syncAccBottomToggleBtn() {
  const bar = document.getElementById("accBottomToggleBar");
  const txtEl = document.getElementById("txtToggleAllAccDecks");
  const useEl = document.getElementById("useToggleAllAccDecks");
  if (!bar || !txtEl || !useEl) return;
  const groups = document.querySelectorAll("#accountsGrid .acc-deck-group");
  const totalGroups = groups.length;
  const accCount = (STATE && Array.isArray(STATE.accounts)) ? STATE.accounts.length : 0;
  if (totalGroups === 0 || accCount <= 1) {
    bar.style.display = "none";
    return;
  }
  bar.style.display = "flex";
  let expandedCount = 0;
  groups.forEach((_, idx) => {
    if (EXPANDED_ACC_GROUPS.has(idx)) expandedCount += 1;
  });
  const allExpanded = expandedCount >= totalGroups;
  txtEl.textContent = allExpanded ? "收起全部" : "展开全部";
  useEl.setAttribute("href", allExpanded ? "#ic-chevron-up" : "#ic-chevron-down");
}

function toggleAccDeckGroup(gIdx, ev) {
  if (ev) ev.stopPropagation();
  const grpEl = document.getElementById(`accDeckGroup_${gIdx}`);
  const isExp = EXPANDED_ACC_GROUPS.has(gIdx);
  if (isExp) {
    EXPANDED_ACC_GROUPS.delete(gIdx);
  } else {
    EXPANDED_ACC_GROUPS.add(gIdx);
  }
  if (grpEl) {
    const firstAcc = grpEl.querySelector(".acc-card");
    if (firstAcc && firstAcc.offsetHeight > 30) {
      grpEl.style.setProperty("--acc-card-h", `${firstAcc.offsetHeight}px`);
    }
    grpEl.classList.toggle("is-deck-expanded", !isExp);
    grpEl.classList.toggle("is-deck-collapsed", isExp);
  }
  syncAccBottomToggleBtn();
}

function onAccDeckCardClick(ev, gIdx, cardIdx) {
  if (!EXPANDED_ACC_GROUPS.has(gIdx) && cardIdx > 0) {
    toggleAllAccDeckGroups();
  }
}

function syncWebBottomToggleBtn() {
  const bar = document.getElementById("webBottomToggleBar");
  const txtEl = document.getElementById("txtToggleAllWebDecks");
  const useEl = document.getElementById("useToggleAllWebDecks");
  if (!bar || !txtEl || !useEl) return;
  const groups = document.querySelectorAll("#webSeatsGrid .acc-deck-group");
  const totalGroups = groups.length;
  const webCount = (STATE && Array.isArray(STATE.webSeats)) ? STATE.webSeats.length : 0;
  if (totalGroups === 0 || webCount <= 1) {
    bar.style.display = "none";
    return;
  }
  bar.style.display = "flex";
  let expandedCount = 0;
  groups.forEach((_, idx) => {
    if (EXPANDED_WEB_GROUPS.has(idx)) expandedCount += 1;
  });
  const allExpanded = expandedCount >= totalGroups;
  txtEl.textContent = allExpanded ? "收起全部" : "展开全部";
  useEl.setAttribute("href", allExpanded ? "#ic-chevron-up" : "#ic-chevron-down");
}

function toggleAllWebDeckGroups() {
  const groups = document.querySelectorAll("#webSeatsGrid .acc-deck-group");
  const totalGroups = groups.length;
  if (totalGroups === 0) return;
  let expandedCount = 0;
  groups.forEach((_, idx) => {
    if (EXPANDED_WEB_GROUPS.has(idx)) expandedCount += 1;
  });
  const shouldExpand = expandedCount < totalGroups;
  groups.forEach((grpEl, idx) => {
    if (shouldExpand) {
      EXPANDED_WEB_GROUPS.add(idx);
    } else {
      EXPANDED_WEB_GROUPS.delete(idx);
    }
    const firstAcc = grpEl.querySelector(".acc-card");
    if (firstAcc && firstAcc.offsetHeight > 30) {
      grpEl.style.setProperty("--acc-card-h", `${firstAcc.offsetHeight}px`);
    }
    grpEl.classList.toggle("is-deck-expanded", shouldExpand);
    grpEl.classList.toggle("is-deck-collapsed", !shouldExpand);
  });
  syncWebBottomToggleBtn();
}

function toggleWebDeckGroup(gIdx, ev) {
  if (ev) ev.stopPropagation();
  const grpEl = document.getElementById(`webDeckGroup_${gIdx}`);
  const isExp = EXPANDED_WEB_GROUPS.has(gIdx);
  if (isExp) {
    EXPANDED_WEB_GROUPS.delete(gIdx);
  } else {
    EXPANDED_WEB_GROUPS.add(gIdx);
  }
  if (grpEl) {
    const firstAcc = grpEl.querySelector(".acc-card");
    if (firstAcc && firstAcc.offsetHeight > 30) {
      grpEl.style.setProperty("--acc-card-h", `${firstAcc.offsetHeight}px`);
    }
    grpEl.classList.toggle("is-deck-expanded", !isExp);
    grpEl.classList.toggle("is-deck-collapsed", isExp);
  }
  syncWebBottomToggleBtn();
}

function onWebDeckCardClick(ev, gIdx, cardIdx) {
  if (!EXPANDED_WEB_GROUPS.has(gIdx) && cardIdx > 0) {
    toggleAllWebDeckGroups();
  }
}

const THEME_META = {
  slate: "高级钛灰",
  "morandi-purple": "莫兰迪雾紫",
  "morandi-stone": "莫兰迪暖灰",
  "morandi-celadon": "莫兰迪青瓷",
  eye: "森林松石",
  dark: "暮光深海",
  "obsidian-gold": "黑曜鎏金",
  "sakura-dusk": "晚樱暮粉",
  "cyber-indigo": "极夜星蓝",
  "espresso-mocha": "醇香摩卡",
  "jade-bamboo": "翠竹幽谷",
  "bordeaux-velvet": "勃艮第丝绒",
};
const THEME_ORDER = [
  "slate",
  "morandi-purple",
  "morandi-stone",
  "morandi-celadon",
  "eye",
  "dark",
  "obsidian-gold",
  "sakura-dusk",
  "cyber-indigo",
  "espresso-mocha",
  "jade-bamboo",
  "bordeaux-velvet",
];

function getFavoriteThemes() {
  try {
    const raw = localStorage.getItem("h3_fav_themes_v1");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return THEME_ORDER.filter((t) => parsed.includes(t));
      }
    }
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("studio_core.js:getFavoriteThemes", _swallowErr); }
  return ["slate", "morandi-purple", "obsidian-gold"];
}

function saveFavoriteThemes(list) {
  try {
    const valid = THEME_ORDER.filter((t) => list.includes(t));
    localStorage.setItem("h3_fav_themes_v1", JSON.stringify(valid));
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("studio_core.js:saveFavoriteThemes", _swallowErr); }
}

function syncFavoriteThemeStarsUI(curTheme) {
  const favSet = new Set(getFavoriteThemes());
  THEME_ORDER.forEach((t) => {
    const btn = document.getElementById("themeFavBtn-" + t);
    if (btn) {
      const isFav = favSet.has(t);
      btn.classList.toggle("is-fav", isFav);
      btn.title = isFav
        ? `★ 已收藏「${THEME_META[t]}」（点击取消收藏）`
        : `☆ 点击收藏「${THEME_META[t]}」（加入右上角快捷切换列表）`;
    }
  });
  const badge = document.getElementById("favThemesCountBadge");
  if (badge) {
    const brief = document.documentElement.getAttribute("data-ui-shell") === "studio";
    badge.textContent = brief
      ? `★ 收藏 ${favSet.size} 套`
      : favSet.size > 0
        ? `★ 已收藏 ${favSet.size} 套（配色按钮只在收藏主题间轮换）`
        : `☆ 暂未收藏主题（点击卡片右下角小星星收藏）`;
  }
  const btnTheme = document.getElementById("btnQuickTheme");
  if (btnTheme) {
    const favNames = [...favSet].map((k) => THEME_META[k]).join(" / ");
    btnTheme.title =
      favSet.size > 0
        ? `点击在收藏主题间切换（当前：${THEME_META[curTheme] || "高级钛灰"} ｜ 收藏池：${favNames}）`
        : `点击切换配色主题（当前：${THEME_META[curTheme] || "高级钛灰"}）`;
  }
}

function toggleFavoriteTheme(themeKey, ev) {
  if (ev) {
    ev.stopPropagation();
    ev.preventDefault();
  }
  if (!THEME_META[themeKey]) return;
  const favSet = new Set(getFavoriteThemes());
  const nowFav = !favSet.has(themeKey);
  if (nowFav) {
    favSet.add(themeKey);
  } else {
    favSet.delete(themeKey);
  }
  saveFavoriteThemes([...favSet]);
  const curTheme = STATE && THEME_META[STATE.theme] ? STATE.theme : "slate";
  syncFavoriteThemeStarsUI(curTheme);
  showToast(
    nowFav
      ? `★ 已收藏「${THEME_META[themeKey]}」（共收藏 ${favSet.size} 套，右上角一键轮换）`
      : `已取消收藏「${THEME_META[themeKey]}」`,
    nowFav ? "success" : "info"
  );
}


function onSegVideoDragStart(ev, segName, verFile = "") {
  if (ev) ev.stopPropagation();
  const seg = (STATE && STATE.segments || []).find((x) => x.name === segName);
  const vers = (seg && Array.isArray(seg.versions)) ? seg.versions : [];
  if (!vers.length) {
    if (ev) ev.preventDefault();
    return;
  }
  const picked =
    (verFile && vers.find((v) => v.file === verFile)) ||
    (SELECTED_SEG === segName && SELECTED_VER_FILE && vers.find((v) => v.file === SELECTED_VER_FILE)) ||
    vers[vers.length - 1];
  if (!picked || !picked.path || String(picked.path).startsWith("__DEMO_VIDEO__")) {
    if (ev) ev.preventDefault();
    return;
  }
  // [26.11.09.8] 交给主进程 startDrag 之前必须取消浏览器自带的拖拽，否则两个拖拽同时进行会让主进程直接闪退
  if (ev) ev.preventDefault();
  window.__IS_INTERNAL_VIDEO_DRAGGING = true;
  clearTimeout(window.__INTERNAL_DRAG_RESET_TIMER);
  window.__INTERNAL_DRAG_RESET_TIMER = setTimeout(() => {
    window.__IS_INTERNAL_VIDEO_DRAGGING = false;
  }, 2000);
  if (window.h3Studio && typeof window.h3Studio.startDragVideo === "function") {
    window.h3Studio.startDragVideo({
      segName,
      verFile: picked.file || verFile,
      filePath: picked.path,
    });
  }
}

function onSegVideoDragEnd() {
  clearTimeout(window.__INTERNAL_DRAG_RESET_TIMER);
  setTimeout(() => {
    window.__IS_INTERNAL_VIDEO_DRAGGING = false;
  }, 150);
}

// 「未完成」筛选与「跑全部未完成（N）」按钮共用这一处口径，避免两个数字对不上
function isSegUnfinished(s) {
  return s.status !== "已完成";
}

function isSegGenerating(s) {
  return ["排队中", "上传图片", "上传音频", "提交中", "生成中", "下载中"].includes(s.status);
}

function isSegPendingReview(s) {
  return s.status === "已完成" && !s.approved && !s.note;
}

function isSegNeedModify(s) {
  return Boolean(s.note) || s.status === "有改动" || s.status === "失败" || s.status === "缺图";
}

function isSegApproved(s) {
  return s.status === "已完成" && Boolean(s.approved) && !s.note;
}

function getFilteredSegments(segs) {
  return (segs || []).filter((s) => {
    if (CURRENT_FILTER === "unfinished") return isSegUnfinished(s);
    if (CURRENT_FILTER === "generating") return isSegGenerating(s);
    if (CURRENT_FILTER === "pending") return isSegPendingReview(s);
    if (CURRENT_FILTER === "modified") return isSegNeedModify(s);
    if (CURRENT_FILTER === "approved") return isSegApproved(s);
    return true;
  });
}

function renderAll(st) {
  if (!st) return;
  const curTheme = THEME_META[st.theme] ? st.theme : "slate";
  try {
    if (localStorage.getItem("h3_theme") !== curTheme) localStorage.setItem("h3_theme", curTheme);
  } catch (_thErr) {
    // ignore storage error
  }
  if (document.documentElement.getAttribute("data-theme") !== curTheme) {
    document.documentElement.setAttribute("data-theme", curTheme);
    THEME_ORDER.forEach((t) => {
      const el = document.getElementById("themeCard-" + t);
      if (el) el.classList.toggle("active", curTheme === t);
    });
    syncFavoriteThemeStarsUI(curTheme);
  }

  if (st.imageDir && st.imageDir !== LAST_MEDIA_DIR) {
    LAST_MEDIA_DIR = st.imageDir;
  }

  // 顶部模式与沙盒测试状态
  const modeBtn = document.getElementById("btnModeToggle");
  if (modeBtn) {
    modeBtn.querySelector("span").textContent = `自动开跑：${(st.mode || "自动") === "自动" ? "开" : "关"}`;
  }
  const isDemo = Boolean(st.demo);
  document.getElementById("demoBanner").style.display = isDemo ? "flex" : "none";
  const topDemoSw = document.getElementById("topDemoSwitch");
  if (topDemoSw) topDemoSw.classList.toggle("checked", isDemo);
  const topStatusDotEl = document.getElementById("topStatusDot");
  if (topStatusDotEl) topStatusDotEl.classList.toggle("demo", isDemo);
  document.getElementById("btnDemoReset").style.display = isDemo ? "inline-flex" : "none";
  const speedBtn = document.getElementById("btnDemoSpeed");
  if (speedBtn) {
    speedBtn.textContent = st.demoSpeed === "normal" ? "速度: 标准 8.5s/段" : "速度: 极速 4.5s/段";
  }

  // 同步 Flow 模型参数与默认生图平台（注意：绝不让查看账号池标签篡改跑片开关）
  if (st.flowRuntime && typeof st.flowRuntime === "object") {
    const fr = st.flowRuntime;
    let flowChanged = false;
    if (fr.modelId && fr.modelId !== FLOW_RUN_TIER) {
      FLOW_RUN_TIER = fr.modelId;
      try { localStorage.setItem("h3_flow_model_id", FLOW_RUN_TIER); } catch (_) { typeof __swallow === "function" && __swallow("studio_core.js:renderAll", _); }
      flowChanged = true;
    }
    if (fr.duration && Number(fr.duration) !== Number(FLOW_DURATION_SEC)) {
      FLOW_DURATION_SEC = Number(fr.duration);
      try { localStorage.setItem("h3_flow_duration_sec", String(FLOW_DURATION_SEC)); } catch (_) { typeof __swallow === "function" && __swallow("studio_core.js:renderAll", _); }
      flowChanged = true;
    }
    if (fr.resolution && fr.resolution !== FLOW_RESOLUTION) {
      FLOW_RESOLUTION = fr.resolution;
      try { localStorage.setItem("h3_flow_resolution", FLOW_RESOLUTION); } catch (_) { typeof __swallow === "function" && __swallow("studio_core.js:renderAll", _); }
      flowChanged = true;
    }
    if (fr.aspectRatio && fr.aspectRatio !== FLOW_ASPECT_RATIO) {
      FLOW_ASPECT_RATIO = fr.aspectRatio;
      try { localStorage.setItem("h3_flow_aspect_ratio", FLOW_ASPECT_RATIO); } catch (_) { typeof __swallow === "function" && __swallow("studio_core.js:renderAll", _); }
      flowChanged = true;
    }
    if (fr.refMode && fr.refMode !== FLOW_REF_MODE) {
      FLOW_REF_MODE = fr.refMode;
      try { localStorage.setItem("h3_flow_ref_mode", FLOW_REF_MODE); } catch (_) { typeof __swallow === "function" && __swallow("studio_core.js:renderAll", _); }
      flowChanged = true;
    }
    if (fr.batchCount && Number(fr.batchCount) !== Number(FLOW_BATCH_COUNT)) {
      FLOW_BATCH_COUNT = Number(fr.batchCount);
      try { localStorage.setItem("h3_flow_batch_count", String(FLOW_BATCH_COUNT)); } catch (_) { typeof __swallow === "function" && __swallow("studio_core.js:renderAll", _); }
      flowChanged = true;
    }
    if (flowChanged) {
      syncFlowTopBadges();
      renderFlowAccountsPool();
    }
  }
  if (typeof syncFlowAccountsFromBackendState === "function") {
    syncFlowAccountsFromBackendState(st);
  }
  if (st.defaultImagePlatform) {
    const sbSel = document.getElementById("sbPlatformSelect");
    if (sbSel && sbSel.value !== st.defaultImagePlatform) {
      sbSel.value = st.defaultImagePlatform;
    }
  }

  document.getElementById("navAccCount").textContent = (st.accounts || []).length;

  const activeTab = getActiveNavTabId();
  if (activeTab !== "h3") {
    H3_PAGE_DIRTY = true;
  } else {
    H3_PAGE_DIRTY = false;
  // 1. 左侧剧目栏
  const hiddenSet = getHiddenProjectsSet();
  const allProjs = st.projects || [];
  const visibleProjs = allProjs.filter((p) => !hiddenSet.has(p.fileName));
  document.getElementById("projCount").textContent = `${visibleProjs.length}`;

  const projHtml = visibleProjs
    .map((p) => {
      const isAct = p.path === st.promptFile;
      const escPath = jsAttr(p.path);
      const escFile = jsAttr(p.fileName);
      const extBadge = p.isExternal ? `<span class="ext-badge">外来代跑</span>` : "";
      const compBadge = !p.run && p.isCompleted
        ? `<span class="proj-done-badge" title="本剧共 ${Number(p.totalSegs || 0)} 段视频已全部生成完成">✓ 完成</span>`
        : !p.run && Number(p.doneSegs || 0) > 0 && Number(p.totalSegs || 0) > 0
        ? `<span class="proj-part-badge" title="已完成 ${Number(p.doneSegs)} / ${Number(p.totalSegs)} 段">${Number(p.doneSegs)}/${Number(p.totalSegs)}</span>`
        : "";
      return `<div class="project-item ${isAct ? "active" : ""}" onclick="loadProject('${escPath}')">
        <div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;">
          <div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:${isAct ? "600" : "500"};display:flex;align-items:center;gap:4px;">
            <span style="overflow:hidden;text-overflow:ellipsis;">${escapeAttr(p.name.replace(/_提示词$/, ""))}</span>
            ${extBadge}
            ${compBadge}
          </div>
          <div class="project-sub">${escapeAttr(p.fileName)}</div>
          ${p.run ? `<div class="proj-run-meter" data-run-path="${escapeAttr(p.path)}"><div class="proj-run-track"><i class="proj-run-fill"></i></div><div class="proj-run-txt"></div></div>` : ""}
        </div>
        <button class="proj-remove-btn" onclick="event.stopPropagation(); hideProjectItem('${escFile}', '${escPath}')" title="隐藏剧目">✕</button>
      </div>`;
    })
    .join("");

  if (projHtml !== LAST_PROJ_HTML) {
    document.getElementById("projectList").innerHTML = projHtml;
    LAST_PROJ_HTML = projHtml;
  }

  // 2. 分镜统计与全局底部进度条
  const segs = st.segments || [];
  const doneCnt = segs.filter((s) => s.status === "已完成").length;
  const runCnt = segs.filter(isSegGenerating).length;

  const pendingCnt = segs.filter(isSegPendingReview).length;
  const modCnt = segs.filter(isSegNeedModify).length;
  const passCnt = segs.filter(isSegApproved).length;

  document.getElementById("curProjTitle").textContent = `《${st.projectTitle || "未选择剧目"}》`;
  document.getElementById("fCntAll").textContent = segs.length;
  const fCntUnfinishedEl = document.getElementById("fCntUnfinished");
  if (fCntUnfinishedEl) fCntUnfinishedEl.textContent = segs.filter(isSegUnfinished).length;
  const fCntGenEl = document.getElementById("fCntGen");
  if (fCntGenEl) fCntGenEl.textContent = runCnt;
  const fCntPendingEl = document.getElementById("fCntPending");
  if (fCntPendingEl) fCntPendingEl.textContent = pendingCnt;
  const fCntModEl = document.getElementById("fCntMod");
  if (fCntModEl) fCntModEl.textContent = modCnt;
  const fCntPassEl = document.getElementById("fCntPass");
  if (fCntPassEl) fCntPassEl.textContent = passCnt;

  let weightedDone = 0;
  let totalRhCoins = 0;
  let totalFlowPts = 0;
  let totalColabCu = 0;

  for (const s of segs) {
    if (s.status === "已完成") weightedDone += 1;
    else if (["上传图片", "上传音频", "提交中", "生成中", "下载中"].includes(s.status)) {
      weightedDone += (s.progressNum || 20) / 100;
    }

    const vers = Array.isArray(s.versions) && s.versions.length > 0 ? s.versions : [];
    if (vers.length > 0) {
      vers.forEach((v) => {
        if (v.path && String(v.path).startsWith("__DEMO_VIDEO__")) return;
        const ch = v.channel || (Number(v.consumeCoins) > 0 ? "api" : "api");
        const vCoins = Math.round(Number(v.consumeCoins || 0));
        const vSec = Math.round(Number(v.taskCostTime || 0));
        if (ch === "colab") {
          const vCu = Number(v.colabCu || Math.max(0.01, Number((((vSec || 125) * 6.71) / 3600).toFixed(2))));
          totalColabCu += vCu;
        } else if (ch === "flow") {
          const hasExplicitFlowPts =
            v.flowPoints !== undefined &&
            v.flowPoints !== null &&
            v.flowPoints !== "" &&
            !isNaN(Number(v.flowPoints)) &&
            Number(v.flowPoints) >= 0;
          const vPts = hasExplicitFlowPts
            ? Number(v.flowPoints)
            : getFlowSingleRunCreditCost(
                normalizeFlowModelIdUi(v.flowModelId, v.workflow),
                1,
                v.flowResolution || FLOW_RESOLUTION,
                v.flowDuration || s.duration || FLOW_DURATION_SEC
              );
          totalFlowPts += Math.round(vPts);
        } else {
          totalRhCoins += vCoins;
        }
      });
    } else if (s.consumeCoins && Number(s.consumeCoins) > 0) {
      if (s.channel === "flow") {
        totalFlowPts += Math.round(Number(s.consumeCoins || 20));
      } else {
        totalRhCoins += Math.round(Number(s.consumeCoins || 0));
      }
    }
  }

  const globalPct = segs.length > 0 ? Math.min(100, Math.round((weightedDone / segs.length) * 100)) : 0;
  const costSummaryParts = [];
  if (totalRhCoins > 0) costSummaryParts.push(`RH：<strong style="color:var(--amber);font-family:'JetBrains Mono',monospace;">${Math.round(totalRhCoins).toLocaleString()}</strong> 币`);
  if (totalFlowPts > 0) costSummaryParts.push(`Flow：<strong style="color:var(--amber);font-family:'JetBrains Mono',monospace;">${Math.round(totalFlowPts).toLocaleString()}</strong> 点`);
  if (totalColabCu > 0) costSummaryParts.push(`Colab：<strong style="color:var(--amber);font-family:'JetBrains Mono',monospace;">${totalColabCu.toFixed(2)}</strong> CU`);
  const summaryHtml = costSummaryParts.length > 0 ? ` <span style="color:var(--line);margin:0 4px;">｜</span> ${costSummaryParts.join(` <span style="color:var(--line);margin:0 4px;">｜</span> `)}` : "";

  const nextGlobalProgHtml = `
    <svg class="svg-ic" style="color:var(--blue);flex-shrink:0;"><use href="#ic-sparkles"></use></svg>
    <span style="display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap;">整剧总进度：已完成 <strong style="color:var(--text);">${doneCnt}</strong> / ${segs.length} 段${runCnt > 0 ? ` <span style="color:var(--blue-bright);">（并发生成 ${runCnt} 段）</span>` : ""}${summaryHtml}</span>
  `;
  const gpTextEl = document.getElementById("globalProgressText");
  if (gpTextEl && gpTextEl.dataset.lastHtml !== nextGlobalProgHtml) {
    gpTextEl.dataset.lastHtml = nextGlobalProgHtml;
    gpTextEl.innerHTML = nextGlobalProgHtml;
  }
  document.getElementById("globalProgressPct").textContent = `${globalPct}%`;
  document.getElementById("globalProgressBar").style.width = `${globalPct}%`;

  if (!SELECTED_SEG && segs.length > 0) {
    SELECTED_SEG = segs[0].name;
    syncSelectedSegInputs(segs[0]);
  }

  // 3. 过滤并按节点增量更新分镜卡片（防高频刷新吞掉点击事件，且统一一镜一行极简结构）
  const filteredSegs = getFilteredSegments(segs);
  const globalSwitchCh = parseDispatchChannels(st.dispatchStrategy || "web+api");
  const isGlobalFlowSwitchOnly = Boolean(globalSwitchCh.flow && !globalSwitchCh.vids && !globalSwitchCh.web && !globalSwitchCh.api && !globalSwitchCh.colab && !globalSwitchCh.rh_enhanced && !globalSwitchCh.dreamina && !globalSwitchCh.higgsfield);
  const isGlobalVidsSwitchOnly = Boolean(globalSwitchCh.vids && !globalSwitchCh.flow && !globalSwitchCh.web && !globalSwitchCh.api && !globalSwitchCh.colab && !globalSwitchCh.rh_enhanced && !globalSwitchCh.dreamina && !globalSwitchCh.higgsfield);

  const segListEl = document.getElementById("segmentsList");
  const existingMap = new Map();
  Array.from(segListEl.children).forEach((el) => {
    const nm = el.getAttribute("data-seg");
    if (nm) existingMap.set(nm, el);
  });
  const targetNames = new Set(filteredSegs.map((s) => s.name));
  for (const [nm, el] of existingMap.entries()) {
    if (!targetNames.has(nm)) {
      el.remove();
      existingMap.delete(nm);
    }
  }

  filteredSegs.forEach((s, idx) => {
    const isSel = s.name === SELECTED_SEG;
    const prog = computeSegProgress(s);
    const isRunning = ["上传图片", "上传音频", "提交中", "生成中", "下载中"].includes(s.status);
    const isFail = s.status === "失败" || s.status === "缺图";
    const isChanged = s.status === "有改动";
    const isDone = s.status === "已完成";
    const isSinging = Boolean(s.audio || (s.workflow && /8步|唱歌|配音/i.test(String(s.workflow))));
    const hasProblemNote = Boolean(s.note && !isFail);
    const isPass = Boolean(isDone && s.approved && !s.note);
    const isReranPending = Boolean(isDone && !s.approved && !s.note && s.prevNote);
    const stCls = hasProblemNote
      ? "st-changed"
      : isReranPending
      ? "st-reran"
      : isPass
      ? "st-done"
      : statusBadgeClass(s.status, isSinging);
    const stateCardCls = hasProblemNote
      ? "card-changed"
      : isDone
      ? "card-done"
      : isRunning
      ? "card-running"
      : isFail
      ? "card-fail"
      : isChanged
      ? "card-changed"
      : "";
    const vers = s.versions || [];
    const verCnt = vers.length;
    const isMultiVer = verCnt > 1;
    const activeVerFile =
      isSel && SELECTED_VER_FILE && vers.some((v) => v.file === SELECTED_VER_FILE)
        ? SELECTED_VER_FILE
        : vers[vers.length - 1]?.file || "";
    const activeVerObj = vers.find((v) => v.file === activeVerFile) || vers[vers.length - 1] || s;

    const isQueuedOrRunning = s.status === "排队中" || isRunning;
    const rawStageLabel = isQueuedOrRunning && s.stageLabel ? String(s.stageLabel).trim() : "";
    const cleanStageLabel =
      rawStageLabel && !["待生成", "已完成", "已停止", s.status].includes(rawStageLabel)
        ? rawStageLabel.replace(/\s*[·•|｜]\s*\d+(?:\.\d+)?\s*%\s*$/, "").trim()
        : "";
    const coinVal = s.consumeCoins && Number(s.consumeCoins) > 0 ? Math.round(Number(s.consumeCoins)) : 0;
    const costSecVal = s.taskCostTime && Number(s.taskCostTime) > 0 ? Math.round(Number(s.taskCostTime)) : 0;

    // 严格按单镜指定 -> 当前账号算力池开启的跑片通道开关推导（工作流预设全通道通用）
    const fallbackPredCh =
      globalSwitchCh.colab && !globalSwitchCh.web && !globalSwitchCh.api
        ? "colab"
        : !isSinging && isGlobalFlowSwitchOnly
        ? "flow"
        : !isSinging && isGlobalVidsSwitchOnly
        ? "vids"
        : globalSwitchCh.web && !globalSwitchCh.api && !globalSwitchCh.colab && !globalSwitchCh.vids
        ? "web"
        : globalSwitchCh.api
        ? "api"
        : globalSwitchCh.vids
        ? "vids"
        : globalSwitchCh.higgsfield
        ? "higgsfield"
        : globalSwitchCh.dreamina
        ? "dreamina"
        : globalSwitchCh.colab
        ? "colab"
        : "api";
    const segChannel = s.queuedChannel || s.preferredChannel || (isQueuedOrRunning ? fallbackPredCh : s.channel || (coinVal > 0 ? "api" : fallbackPredCh));
    const rc = s.resolvedConfig || null;
    const rcSig = rc
      ? `${rc.workflowName}|${rc.qualityPreset}|${rc.tier}|${rc.megapixels}|${rc.steps}|${rc.transitionStep}|${rc.lowresScale}|${rc.shift}|${rc.frameRate}|${rc.crf}|${rc.preferredChannel}`
      : "";
    const verFilesKey = vers
      .map(
        (v) =>
          `${v.file}:${v.channel || ""}:${v.consumeCoins || 0}:${v.flowPoints ?? ""}:${v.flowModelId || ""}:${v.colabCu || 0}:${v.workflow || ""}:${v.steps || 0}:${v.account || ""}`
      )
      .join(",");
    const sig = `${st.imageDir || ""}|${s.status}|${Boolean(s.approved)}|${s.duration}|${verCnt}|${activeVerFile}|${verFilesKey}|${(s.images || []).join(",")}|${s.audio || ""}|${s.workflow || ""}|${rcSig}|${(s.warnings || []).map((w) => w.tag).join(",")}|${s.note || ""}|${s.prevNote || ""}|${s.prevNoteVer || ""}|${s.account || ""}|${segChannel}|${coinVal}|${costSecVal}|${st.dispatchStrategy || ""}|${FLOW_RUN_TIER}`;

    let cardEl = existingMap.get(s.name);
    if (!cardEl) {
      cardEl = document.createElement("div");
      cardEl.setAttribute("data-seg", s.name);
      segListEl.appendChild(cardEl);
      existingMap.set(s.name, cardEl);
    }

    cardEl.style.setProperty("--prog", `${prog.pct}%`);
    cardEl.onclick = () => {
      if (verCnt > 0) {
        if (SELECTED_SEG === s.name) {
          const vp = document.getElementById("videoPlayer");
          if (vp && vp.src && vp.paused) {
            toggleVideoPlay();
            return;
          }
        }
        selectSegment(s.name, true);
      } else {
        selectSegment(s.name, false);
      }
    };
    if (cardEl.draggable !== verCnt > 0) cardEl.draggable = verCnt > 0;
    cardEl.ondragstart = verCnt > 0 ? (ev) => onSegVideoDragStart(ev, s.name, activeVerFile) : null;
    cardEl.ondragend = verCnt > 0 ? (ev) => onSegVideoDragEnd(ev) : null;
    const cardCls = `seg-card ${isSinging ? "card-singing" : ""} ${stateCardCls} ${isSel ? "selected" : ""}`.replace(/\s+/g, " ").trim();
    if (cardEl.className !== cardCls) cardEl.className = cardCls;

    if (cardEl.getAttribute("data-sig") !== sig) {
      cardEl.setAttribute("data-sig", sig);
      const imgCount = (s.images || []).length;
      const imgCntBadgeHtml = `<span style="font-size:11px;color:var(--muted);font-weight:600;padding:1px 6px;border-radius:5px;background:color-mix(in srgb, var(--panel-2) 85%, transparent);border:1px solid var(--line-soft);white-space:nowrap;" title="本镜共使用 ${imgCount} 张参考图">${imgCount}图</span>`;
      const thumbsHtml = (s.images || [])
        .slice(0, 5)
        .map((img) => {
          const fullImg = st.imageDir ? joinNativePath(st.imageDir, img) : img;
          const src = mediaUrl(fullImg);
          const thumbSrc = mediaUrl(fullImg, 128);
          const safeCap = jsAttr(img);
          return `<img class="thumb-mini" loading="lazy" decoding="async" draggable="false" src="${thumbSrc}" title="${escapeAttr(img)}" onclick="event.stopPropagation(); openLightbox('${src}', '${safeCap}')" onerror="this.style.display='none'" />`;
        })
        .join("");

      const warnHtml = (s.warnings || [])
        .map((w) => {
          const cls = w.level === "error" ? "err-chip" : "warn-chip";
          return `<span class="${cls}" title="${escapeAttr(w.msg)}">${escapeAttr(w.tag)}</span>`;
        })
        .join("");

      const buildVerEdgeBadgeHtml = (vObj, isPendingState = false) => {
        const vCoins = !isPendingState && vObj && vObj.consumeCoins && Number(vObj.consumeCoins) > 0 ? Math.round(Number(vObj.consumeCoins)) : 0;
        const vCostSec = !isPendingState && vObj && vObj.taskCostTime && Number(vObj.taskCostTime) > 0 ? Math.round(Number(vObj.taskCostTime)) : 0;
        const rawCh = isPendingState
          ? (s.queuedChannel || s.preferredChannel || fallbackPredCh)
          : ((vObj && vObj.channel) || (vObj === s ? (s.preferredChannel || fallbackPredCh) : ""));
        const vCh = rawCh || (isDone ? "api" : (s.preferredChannel || fallbackPredCh));
        const isHistoricalVer = Boolean(!isPendingState && vObj && vObj !== s);
        // [26.11.24] 严格隔离已出片历史版本与待跑预测态：历史版本只认自身落盘的 vObj.workflow 与 vObj.steps，绝不拿当前全局设置冒充！
        const vWf = isHistoricalVer
          ? String(vObj.workflow || "").trim()
          : String((vObj && vObj.workflow) || s.workflow || (rc && rc.workflowName) || "").trim();
        const vSteps = isHistoricalVer
          ? Number(vObj.steps || 0)
          : isPendingState || !isDone
          ? Number(s.steps || (vObj && vObj.steps) || (rc && rc.steps) || 0)
          : Number((vObj && vObj.steps) || s.steps || 0);
        const isFlowVer = isPendingState || (!isDone && vObj === s)
          ? (!isSinging && (vCh === "flow" || s.preferredChannel === "flow" || (!s.preferredChannel && !s.workflow && isGlobalFlowSwitchOnly)))
          : (vCh === "flow" || Boolean(vObj && vObj.flowModelId));
        // [26.11.07.2] 真实派发通道优先；只有通道未知时才按工作流名推断（防止用 RH API 跑片却显示 Colab）
        const explicitCh = isPendingState
          ? (s.queuedChannel || s.preferredChannel || "")
          : ((vObj && vObj.channel) || (vObj === s ? (s.queuedChannel || s.preferredChannel || "") : ""));
        const ownWf = vObj && vObj !== s && !isPendingState ? String(vObj.workflow || "") : vWf;
        const isColabVer = explicitCh ? explicitCh === "colab" : (vCh === "colab" || /colab/i.test(ownWf));
        const isDreaminaVer = explicitCh ? explicitCh === "dreamina" : (vCh === "dreamina" || /dreamina|seedance/i.test(ownWf));
        const isHiggsfieldVer = explicitCh ? explicitCh === "higgsfield" : (vCh === "higgsfield" || /higgsfield/i.test(ownWf));
        const isVidsVer = explicitCh ? explicitCh === "vids" : (vCh === "vids" || /google\s*vids|\bvids\b/i.test(ownWf));
        const pendingCls = isPendingState ? " is-pending-ch" : "";

        // 统一单色渠道小框（纯渠道名，工作流名称单独放后面的 2 字胶囊）
        let wfBoxText = "RH";
        if (isVidsVer) {
          wfBoxText = "Google Vids";
        } else if (isHiggsfieldVer) {
          wfBoxText = "Higgsfield";
        } else if (isDreaminaVer) {
          wfBoxText = "Dreamina";
        } else if (vCh === "rh_enhanced" || /rh-enhanced/i.test(vWf)) {
          wfBoxText = "RH-Enhanced";
        } else if (isColabVer) {
          wfBoxText = "Colab";
        } else if (isFlowVer) {
          const fm = String((vObj && vObj.flowModelId) || s.flowModel || FLOW_RUN_TIER || "");
          if (/1_2|1\.2/i.test(fm)) wfBoxText = "Flow·1.2";
          else if (/1_1|1\.1/i.test(fm)) wfBoxText = "Flow·1.1";
          else if (/lite/i.test(fm)) wfBoxText = "Flow·Lite";
          else if (/quality/i.test(fm)) wfBoxText = "Flow·Pro";
          else wfBoxText = "Flow·Fast";
        } else if (vCh === "api") {
          wfBoxText = "RH API";
        } else if (vCh === "web") {
          wfBoxText = "RH 网页";
        } else {
          wfBoxText = "RH";
        }

        const chTagHtml = `<span class="seg-ch-tag${pendingCls}" style="cursor:pointer;" onclick="cycleSingleSegChannel('${jsAttr(s.name)}', event)" title="当前通道：${escapeAttr(wfBoxText)}（点击可单镜切换）"><span>${escapeAttr(wfBoxText)}</span></span>`;

        // 紧跟在通道框后的「2字工作流短名胶囊」：8步 / 金鱼 / 干爽，鼠标悬停显示完整工作流名与步数
        const effectiveWfName = isHistoricalVer
          ? vWf
          : String(
              (isSinging && vCh === "api" && (!vWf || /干爽|文武[双雙]全|金[鱼魚]/i.test(vWf)) ? "8步唱歌" : vWf) ||
              (isSinging ? "8步唱歌" : "") ||
              (STATE && STATE.currentConfig && STATE.currentConfig.name) ||
              "干爽去BGM终极版"
            ).trim();
        const shortenWorkflowName2 = (rawName, singFlag, enhFlag, skipFlag, histFlag) => {
          if (enhFlag || skipFlag) return "";
          const nm = String(rawName || "").trim();
          if (!nm) return histFlag ? "" : (singFlag ? "8步" : "默认");
          if (/8步|8step/i.test(nm)) return "8步";
          if (/唱歌|配音/i.test(nm)) return "唱歌";
          if (/金[鱼魚]|文武[双雙]全/i.test(nm)) return "金鱼";
          if (/干爽/i.test(nm)) return "干爽";
          const cleaned = nm.replace(/^[A-Za-z0-9_\-\s]+/, "").replace(/[\s_\-·]+/g, "") || nm.replace(/[\s_\-]+/g, "");
          return cleaned.slice(0, 2) || nm.slice(0, 2);
        };
        const isEnhVer = vCh === "rh_enhanced" || /rh-enhanced/i.test(vWf);
        const isSingWfTag = isHistoricalVer
          ? /唱歌|配音/i.test(effectiveWfName)
          : Boolean(isSinging || /唱歌|配音/i.test(effectiveWfName));
        const wfShort3 = shortenWorkflowName2(effectiveWfName, isSingWfTag, isEnhVer, isFlowVer || isDreaminaVer || isVidsVer, isHistoricalVer);
        const fullWfTip = isEnhVer
          ? "工作流：Minimax H3-RH Enhanced（每日免费福利通道）"
          : isHistoricalVer && !effectiveWfName
          ? "早期成片未记录当时使用的工作流（不按当前全局设置猜测，避免串台）"
          : `${isSingWfTag ? "🎤 对口型/唱歌工作流" : "🎬 常规工作流"}：${effectiveWfName}${vSteps > 0 ? ` · ${vSteps}步` : ""}`;
        const unrecordedStyle = isHistoricalVer && !effectiveWfName && !isEnhVer ? ' style="opacity:0.62;"' : "";
        const wfPillHtml = wfShort3
          ? `<span class="seg-wf-tag${isSingWfTag ? " is-singing" : ""}${pendingCls}"${unrecordedStyle} data-full-wf="${escapeAttr(fullWfTip)}" title="${escapeAttr(fullWfTip)}"><span>${escapeAttr(wfShort3)}</span></span>`
          : "";

        // 统一单色额度消耗小框（文字简短干净：XX币 / XX点 / X.XXCU）
        // 点数以后台按价目表算好的 flowPoints 为准（含 Ultra 无限通道 0 点）；没有记录时按这一版的模型/分辨率/时长现算（绝不写死 20 点）
        const hasExplicitVerFlowPts =
          vObj &&
          vObj.flowPoints !== undefined &&
          vObj.flowPoints !== null &&
          vObj.flowPoints !== "" &&
          !isNaN(Number(vObj.flowPoints)) &&
          Number(vObj.flowPoints) >= 0;
        const flowPts = Math.round(
          hasExplicitVerFlowPts
            ? Number(vObj.flowPoints)
            : getFlowSingleRunCreditCost(
                normalizeFlowModelIdUi((vObj && vObj.flowModelId) || "", (vObj && vObj.workflow) || s.flowModel || ""),
                FLOW_BATCH_COUNT,
                (vObj && vObj.flowResolution) || FLOW_RESOLUTION,
                (vObj && vObj.flowDuration) || s.duration || FLOW_DURATION_SEC
              )
        );
        const vColabCu = !isPendingState && vObj && vObj.colabCu
          ? Number(vObj.colabCu)
          : (!isPendingState && isColabVer && isDone ? Math.max(0.01, Number((((vCostSec || 125) * 6.71) / 3600).toFixed(2))) : 0);
        const vDreaminaCredits = !isPendingState && vObj && Number(vObj.dreaminaCredits || 0) > 0
          ? Math.round(Number(vObj.dreaminaCredits))
          : 0;

        const coinPillHtml = isPendingState
          ? ""
          : isDreaminaVer && isDone
          ? (vDreaminaCredits > 0
            ? `<span class="seg-edge-coin-badge" title="即梦消耗 ${vDreaminaCredits} 积分${vCostSec > 0 ? ` (${vCostSec}s)` : ""}"><span>${vDreaminaCredits}分</span></span>`
            : `<span class="seg-edge-coin-badge" title="即梦无限模式 · 0 积分消耗${vCostSec > 0 ? ` (${vCostSec}s)` : ""}" style="font-size:13px;line-height:1;"><span>∞</span></span>`)
          : isVidsVer && isDone
          ? `<span class="seg-edge-coin-badge" title="Google Vids 生成（按本月 Vids 额度计${vCostSec > 0 ? ` · ${vCostSec}s` : ""}）"><span>1条</span></span>`
          : isFlowVer && (vCoins > 0 || isDone)
          ? `<span class="seg-edge-coin-badge" title="Google Flow 消耗 ${flowPts} 点"><span>${flowPts}点</span></span>`
          : isColabVer && vColabCu > 0
          ? `<span class="seg-edge-coin-badge" title="Colab 算力消耗 ${vColabCu.toFixed(2)} CU${vCostSec > 0 ? ` (${vCostSec}s)` : ""}"><span>${vColabCu.toFixed(2)}CU</span></span>`
          : vCoins > 0
          ? `<span class="seg-edge-coin-badge" title="RH 消耗 ${vCoins} 币${vCostSec > 0 ? ` (${vCostSec}s)` : ""}"><span>${vCoins}币</span></span>`
          : "";

        return `<div class="seg-edge-badges-row">${chTagHtml}${wfPillHtml}${coinPillHtml}</div>`;
      };

      const coinBadge = isQueuedOrRunning
        ? buildVerEdgeBadgeHtml(s, true)
        : buildVerEdgeBadgeHtml(verCnt > 0 ? activeVerObj : s, false);

      const singBadge = isSinging
        ? `<span class="warn-chip is-sing-chip" style="background:color-mix(in srgb, var(--violet) 20%, transparent);color:var(--violet);border-color:color-mix(in srgb, var(--violet) 48%, transparent);font-weight:600;" title="配音对口型工作流: ${escapeAttr(s.workflow || "8步唱歌")} | 音频: ${escapeAttr(s.audio || "已绑定")}">🎤 配音对口型${s.audio ? ` · 🎵 ${escapeAttr(s.audio)}` : ""}</span>`
        : "";

      const statusIconHtml = isRunning
        ? `<svg class="svg-ic spin-anim" style="width:12px;height:12px;"><use href="#ic-refresh"></use></svg>`
        : hasProblemNote
        ? `<span class="state-dot dot-amber"></span>`
        : isReranPending
        ? `<span class="state-dot dot-cyan"></span>`
        : isPass
        ? `<span class="state-dot dot-green"></span>`
        : isDone
        ? `<span class="state-dot dot-green"></span>`
        : isChanged
        ? `<span class="state-dot dot-amber"></span>`
        : isFail
        ? `<span class="state-dot dot-red"></span>`
        : isSinging
        ? `<span class="state-dot dot-violet"></span>`
        : "";

      const displayStatusText = isRunning
        ? `${s.status} ${prog.pct}%`
        : hasProblemNote
        ? "❌ 需修改"
        : isReranPending
        ? "🔄 已重跑·待审"
        : isPass
        ? "✅ 已过审"
        : isSinging && s.status === "待生成"
        ? "配音待生成"
        : s.status;

      const btnVariantCls = isRunning
        ? ""
        : isChanged
        ? "btn-amber-action"
        : isFail
        ? "btn-red-action"
        : "btn-primary";

      const btnLabel = isDone
        ? "重跑"
        : isChanged
        ? "重跑改动"
        : isFail || s.status === "已停止"
        ? "重试"
        : "生成";

      const btnIconHref = isRunning
        ? "#ic-refresh"
        : isDone
        ? "#ic-rotate-ccw"
        : isChanged
        ? "#ic-refresh"
        : isFail || s.status === "已停止"
        ? "#ic-rotate-ccw"
        : "#ic-sparkles";

      const btnIconCls = isRunning ? "svg-ic spin-anim" : "svg-ic";

      const btnTitle = isDone
        ? "防误触两步锁：点第 1 下变为「确认重跑?」，3 秒内点第 2 下才真正执行重跑"
        : isChanged
        ? "提示词已改动，点击重新生成"
        : isFail || s.status === "已停止"
        ? "重新尝试生成此镜头"
        : "提交云端生成此镜头视频";

      const actionBtnHtml = isQueuedOrRunning
        ? `<button type="button" class="btn btn-danger" style="padding:5px 10px;font-size:11.5px;"
                   title="立即停止此段视频生成或排队"
                   onclick="event.stopPropagation(); stopSingleSeg('${jsAttr(s.name)}', event)">
             <svg class="svg-ic" style="width:12px;height:12px;"><use href="#ic-square"></use></svg>
             <span>停止</span>
           </button>`
        : isDone
        ? `<button type="button" class="btn" data-unlocked="0" data-run-btn="1"
                   style="padding:5px 10px;font-size:11.5px;"
                   title="${btnTitle}"
                   onclick="onRerunGuardClick(event, this, '${jsAttr(s.name)}')">
             <svg class="svg-ic" style="width:12.5px;height:12.5px;"><use href="#ic-rotate-ccw"></use></svg>
             <span class="rerun-btn-txt">重跑</span>
           </button>`
        : `<button class="btn ${btnVariantCls}" data-run-btn="1" style="padding:5px 11px;font-size:11.5px;" title="${btnTitle}" onclick="runSingleSeg('${jsAttr(s.name)}')">
             <svg class="${btnIconCls}" style="width:13px;height:13px;"><use href="${btnIconHref}"></use></svg>
             <span>${btnLabel}</span>
           </button>`;

      const railStateCls = !prog.cls ? "is-idle" : prog.cls === "done" ? "is-done" : "";
      const verBadge = verCnt > 0 ? `<span style="font-size:11px;color:var(--green);font-weight:600;white-space:nowrap;">${verCnt}版</span>` : "";

      const miniBtnsHtml = isMultiVer
        ? `<span class="ver-mini-switcher" onclick="event.stopPropagation()">` +
          vers
            .map((v, vIdx) => {
              const verNum = vIdx + 1;
              const safeFile = jsAttr(v.file);
              const isActV = v.file === activeVerFile ? "active" : "";
              return `<button type="button" class="ver-mini-btn ${isActV}" draggable="true" ondragstart="onSegVideoDragStart(event, '${jsAttr(s.name)}', '${safeFile}')" ondragend="onSegVideoDragEnd(event)" data-ver-btn="${escapeAttr(v.file)}" onclick="selectSegmentVersion('${jsAttr(s.name)}', '${safeFile}', event)" title="点击播放第 ${verNum} 版 (${v.file}) · 按住可直接拖拽到达芬奇/剪映">V${verNum}</button>`;
            })
            .join("") +
          `</span>`
        : "";

      cardEl.innerHTML = `
        ${coinBadge}
        <div class="seg-card-main">
          <div class="seg-name">
            <span>${isSinging ? "🎤 " : ""}${escapeAttr(s.name)}</span>
            ${verBadge}
          </div>
          <div class="seg-dur">${s.duration}s</div>
          <div>
            <span class="status-badge ${stCls}" style="width:100%;">
              ${statusIconHtml}
              <span class="seg-status-txt">${displayStatusText}</span>
            </span>
          </div>
          <div style="min-width:0;">
            <div class="thumbs-row">${imgCntBadgeHtml} ${thumbsHtml} ${miniBtnsHtml} ${singBadge} ${warnHtml}</div>
            <div class="seg-stage-sub" style="display:${cleanStageLabel ? "block" : "none"};font-size:11.5px;color:var(--cyan, var(--blue-bright));font-weight:600;margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeAttr(cleanStageLabel)}">${escapeAttr(cleanStageLabel)}</div>
            ${
              s.note
                ? isFail && window.H3ErrorHelper
                  ? (() => {
                      const wrapped = window.H3ErrorHelper.renderBadgeHtml(s.note, `视频分段 ${s.name}`);
                      return `<div class="h3-err-inline-wrap" style="font-size:11.5px;color:var(--red);margin-top:4px;" title="${escapeAttr(wrapped.rec.title)}"><span class="h3-err-inline-text">失败原因: ${escapeAttr(wrapped.rec.title)}</span>${wrapped.badgeHtml}</div>`;
                    })()
                  : `<div style="font-size:11.5px;color:${isFail ? "var(--red)" : "var(--orange-bright)"};margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">备注: ${escapeAttr(s.note)}</div>`
                : isReranPending
                ? `<div style="font-size:11.5px;color:var(--cyan, var(--blue-bright));margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">🔄 已出新版待审（上版问题：${escapeAttr(s.prevNote)}）</div>`
                : ""
            }
          </div>
          <div class="seg-action-group" onclick="event.stopPropagation()">
            ${actionBtnHtml}
          </div>
        </div>
        <div class="seg-progress-rail ${railStateCls}">
          <div class="seg-progress-fill ${prog.cls}"></div>
        </div>
      `;
    }

    // 实时无损同步进度百分比、阶段文字与平滑进度条（保持 DOM 不销毁，使 width 0.35s 平滑过渡生效）
    cardEl.querySelectorAll(".seg-status-txt").forEach((txtEl) => {
      const nextTxt = isRunning
        ? `${s.status} ${prog.pct}%`
        : hasProblemNote
        ? "❌ 需修改"
        : isReranPending
        ? "🔄 已重跑·待审"
        : isPass
        ? "✅ 已过审"
        : isSinging && s.status === "待生成"
        ? "配音待生成"
        : s.status;
      if (txtEl.textContent !== nextTxt) txtEl.textContent = nextTxt;
    });
    const stageSubEl = cardEl.querySelector(".seg-stage-sub");
    if (stageSubEl) {
      const wantDisp = cleanStageLabel ? "block" : "none";
      if (stageSubEl.style.display !== wantDisp) stageSubEl.style.display = wantDisp;
      if (stageSubEl.textContent !== cleanStageLabel) stageSubEl.textContent = cleanStageLabel;
      if (stageSubEl.title !== cleanStageLabel) stageSubEl.title = cleanStageLabel;
    }
    const railEl = cardEl.querySelector(".seg-progress-rail");
    if (railEl) {
      const nextRailCls = `seg-progress-rail ${!prog.cls ? "is-idle" : prog.cls === "done" ? "is-done" : ""}`.trim();
      if (railEl.className !== nextRailCls) railEl.className = nextRailCls;
    }
    const fillEl = cardEl.querySelector(".seg-progress-fill");
    if (fillEl) {
      const nextFillCls = `seg-progress-fill ${prog.cls || ""}`.trim();
      if (fillEl.className !== nextFillCls) fillEl.className = nextFillCls;
    }

    const curAtIdx = segListEl.children[idx];
    if (curAtIdx !== cardEl) {
      segListEl.insertBefore(cardEl, curAtIdx || null);
    }
  });

  // 5. 更新右侧审片播放器与待改清单
  updateInspector(st);
  } // end if (activeTab === "h3")

  // 6. 按当前激活 Tab 懒渲染账号池与设置页（隐藏页只标脏，切过去时立即补刷，杜绝后台空转重绘）
  if (activeTab === "accounts") {
    ACCOUNTS_PAGE_DIRTY = false;
    renderAccountsPage(st);
  } else {
    ACCOUNTS_PAGE_DIRTY = true;
  }
  if (activeTab === "settings") {
    SETTINGS_PAGE_DIRTY = false;
    renderSettingsPage(st);
  } else {
    SETTINGS_PAGE_DIRTY = true;
  }
  if (!INITIAL_PILLS_SYNCED) {
    INITIAL_PILLS_SYNCED = true;
    syncAllPillSliders();
  }
}

let VIDEO_PLAY_MODE = (function () {
  try {
    return localStorage.getItem("h3_video_play_mode") === "sequence" ? "sequence" : "loop";
  } catch {
    return "loop";
  }
})(); // "loop" | "sequence"

// [26.11.08] 审片「播完停住」：开启后每段播完停在最后一帧、不循环；按 P / 点过审，或写问题回车保存后，自动播下一段。
// 关闭则按原来的单段循环 / 全剧顺播走。
let REVIEW_STOP_MODE = (function () {
  try {
    return localStorage.getItem("h3_review_stop_mode") === "1";
  } catch {
    return false;
  }
})();

function vpShouldLoop() {
  return !REVIEW_STOP_MODE && VIDEO_PLAY_MODE !== "sequence";
}

function setReviewEndHint(show) {
  const el = document.getElementById("vpReviewEndHint");
  if (el) el.style.display = show ? "flex" : "none";
}

function syncReviewStopModeUI() {
  const btn = document.getElementById("btnReviewStopMode");
  if (btn) {
    btn.classList.toggle("is-on", REVIEW_STOP_MODE);
    btn.setAttribute("aria-pressed", REVIEW_STOP_MODE ? "true" : "false");
    btn.title = REVIEW_STOP_MODE
      ? "播完停住：已开启。每段播完停住不循环；按 P / 点过审，或写问题回车保存后，自动播下一段。点此关闭（关闭后按单段循环/顺播走）"
      : "播完停住：已关闭。点此开启：每段播完停住，审完（过审或写问题）才自动播下一段";
  }
  const vp = document.getElementById("videoPlayer");
  if (vp) vp.loop = vpShouldLoop();
  if (!REVIEW_STOP_MODE) setReviewEndHint(false);
}

function toggleReviewStopMode() {
  REVIEW_STOP_MODE = !REVIEW_STOP_MODE;
  try {
    localStorage.setItem("h3_review_stop_mode", REVIEW_STOP_MODE ? "1" : "0");
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("studio_core.js:toggleReviewStopMode", _swallowErr); }
  syncReviewStopModeUI();
  showToast(
    REVIEW_STOP_MODE
      ? "⏸ 播完停住：每段播完停住，按 P 过审或写问题回车后自动播下一段"
      : VIDEO_PLAY_MODE === "sequence"
      ? "已关闭播完停住：恢复全剧顺播"
      : "已关闭播完停住：恢复单段循环",
    "info"
  );
}

// 审完一段（过审 / 存了问题）后：自动跳到下一段有视频的镜头并播放
function reviewAdvanceToNext() {
  setReviewEndHint(false);
  let moved = stepSelectNeighborSegment(1, true, true);
  if (!moved) {
    moved = stepSelectNeighborSegment(1, false, true);
  }
  if (!moved) {
    USER_WANTS_VIDEO_PLAYING = false;
    showToast("已经审到最后一段镜头了", "info");
  }
  return moved;
}

function syncVideoPlayModeUI() {
  const txtEl = document.getElementById("vpPlayModeTxt");
  const btnEl = document.getElementById("btnVpPlayMode");
  const vp = document.getElementById("videoPlayer");
  const isSeq = VIDEO_PLAY_MODE === "sequence";
  if (txtEl) txtEl.textContent = isSeq ? "▶️ 顺播" : "🔁 单段";
  if (btnEl) {
    btnEl.style.color = isSeq ? "var(--green)" : "";
  }
  if (vp) {
    vp.loop = vpShouldLoop();
  }
}

function toggleVideoPlayMode() {
  VIDEO_PLAY_MODE = VIDEO_PLAY_MODE === "sequence" ? "loop" : "sequence";
  try {
    localStorage.setItem("h3_video_play_mode", VIDEO_PLAY_MODE);
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("studio_core.js:toggleVideoPlayMode", _swallowErr); }
  syncVideoPlayModeUI();
  showToast(
    VIDEO_PLAY_MODE === "sequence"
      ? "▶️ 已开启【全剧顺播】：当前镜播完后自动连播下一镜，直观检验镜头衔接"
      : "🔁 已切回【单段循环】：反复循环播放当前选中的段",
    "info"
  );
}

function syncSelectedSegInputs(seg, forceVerFile = "") {
  if (!seg) return;
  const vers = seg.versions || [];
  if (forceVerFile && vers.some((v) => v.file === forceVerFile)) {
    SELECTED_VER_FILE = forceVerFile;
  } else if (vers.length > 0 && (!SELECTED_VER_FILE || !vers.some((v) => v.file === SELECTED_VER_FILE))) {
    SELECTED_VER_FILE = vers[vers.length - 1].file;
  }
  const activeIdx = vers.findIndex((v) => v.file === SELECTED_VER_FILE);
  const verSuffix = vers.length > 0 ? ` · 第 ${activeIdx >= 0 ? activeIdx + 1 : vers.length} 版` : "";
  document.getElementById("inspTitle").textContent = `第 ${seg.name} 段${verSuffix}`;
  const lblEl = document.getElementById("inspReviewSegLabel");
  if (lblEl) {
    lblEl.innerHTML = `段 #${escapeAttr(seg.name)} ${
      seg.note
        ? `<span style="color:var(--orange-bright);font-weight:700;">(❌ 需修改)</span>`
        : seg.approved && seg.status === "已完成"
        ? `<span style="color:var(--green);font-weight:700;">(✅ 已过审)</span>`
        : !seg.approved && seg.status === "已完成" && seg.prevNote
        ? `<span style="color:var(--cyan, var(--blue-bright));font-weight:700;">(🔄 已重跑·待审)</span>`
        : ""
    }`;
  }
  const prevHintEl = document.getElementById("prevFeedbackHint");
  if (prevHintEl) {
    if (!seg.note && !seg.approved && seg.prevNote) {
      prevHintEl.style.display = "block";
      prevHintEl.innerHTML = `🔄 新版已生成待审 · 上版问题${seg.prevNoteVer ? ` <span style="color:var(--muted);">(${escapeAttr(seg.prevNoteVer)})</span>` : ""}：<strong style="color:var(--text);">${escapeAttr(seg.prevNote)}</strong>`;
    } else {
      prevHintEl.style.display = "none";
      prevHintEl.innerHTML = "";
    }
  }
  const fbInp = document.getElementById("feedbackInput");
  if (fbInp && document.activeElement !== fbInp) {
    fbInp.value = seg.note && seg.status !== "缺图" ? seg.note : "";
  }
}

function selectSegment(segName, autoStartPlay = false) {
  SELECTED_SEG = segName;
  SELECTED_VER_FILE = "";
  if (autoStartPlay) USER_WANTS_VIDEO_PLAYING = true;
  if (!STATE) return;
  const seg = (STATE.segments || []).find((s) => s.name === segName);
  if (seg) syncSelectedSegInputs(seg);
  renderAll(STATE);
  const cardEl = document.querySelector(`.seg-card[data-seg="${CSS.escape(segName)}"]`);
  if (cardEl) {
    cardEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

function stepSelectNeighborSegment(delta, onlyWithVideo = false, autoPlay = false) {
  if (!STATE || !Array.isArray(STATE.segments) || STATE.segments.length === 0) return false;
  const allSegs = STATE.segments;
  const list = getFilteredSegments(allSegs);
  const candidates = onlyWithVideo ? list.filter((s) => (s.versions || []).length > 0) : list;
  if (candidates.length === 0) return false;
  const curIdx = candidates.findIndex((s) => s.name === SELECTED_SEG);
  let nextIdx = -1;
  if (curIdx >= 0) {
    nextIdx = curIdx + delta;
  } else {
    // 当前段因刚标过审/存反馈已移出当前筛选分组（如「待审」）时，按全剧顺序找紧邻的下一段
    const curAllIdx = allSegs.findIndex((s) => s.name === SELECTED_SEG);
    if (curAllIdx < 0) {
      nextIdx = delta >= 0 ? 0 : candidates.length - 1;
    } else if (delta >= 0) {
      nextIdx = candidates.findIndex((c) => allSegs.findIndex((s) => s.name === c.name) > curAllIdx);
    } else {
      for (let i = candidates.length - 1; i >= 0; i--) {
        if (allSegs.findIndex((s) => s.name === candidates[i].name) < curAllIdx) {
          nextIdx = i;
          break;
        }
      }
    }
  }
  if (nextIdx < 0 || nextIdx >= candidates.length) return false;
  selectSegment(candidates[nextIdx].name, autoPlay);
  return true;
}

// 当沙盒模式下本地无任何 mp4 时，用 Canvas 实时绘制 9:16 电影级动态测试画面
function startDemoCanvasPreview(segName) {
  const vp = document.getElementById("videoPlayer");
  const cvs = document.getElementById("demoVideoCanvas");
  const ph = document.getElementById("videoPlaceholder");
  vp.style.display = "none";
  ph.style.display = "none";
  cvs.style.display = "block";
  if (DEMO_CANVAS_ANIM) cancelAnimationFrame(DEMO_CANVAS_ANIM);

  let t = 0;
  const ctx = cvs.getContext("2d");
  const draw = () => {
    t += 0.025;
    const g = ctx.createLinearGradient(0, 0, 360, 640);
    g.addColorStop(0, "#0b1325");
    g.addColorStop(0.5, "#132238");
    g.addColorStop(1, "#09101d");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 360, 640);

    const cx = 180 + Math.sin(t) * 60;
    const cy = 260 + Math.cos(t * 0.8) * 50;
    const rad = ctx.createRadialGradient(cx, cy, 10, cx, cy, 160);
    rad.addColorStop(0, "rgba(94, 140, 255, 0.45)");
    rad.addColorStop(1, "rgba(86, 215, 160, 0)");
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, 360, 640);

    ctx.fillStyle = "#edf2fa";
    ctx.font = "bold 20px 'Segoe UI', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(`第 ${segName} 段 · 模拟预览`, 180, 275);

    ctx.fillStyle = "#56d7a0";
    ctx.font = "600 14px Consolas, monospace";
    ctx.fillText(`时间码: ${(t % 10).toFixed(2)}s`, 180, 315);

    const pWidth = ((t % 10) / 10) * 280;
    ctx.fillStyle = "rgba(255,255,255,0.12)";
    ctx.fillRect(40, 560, 280, 6);
    ctx.fillStyle = "#5e8cff";
    ctx.fillRect(40, 560, pWidth, 6);

    DEMO_CANVAS_ANIM = requestAnimationFrame(draw);
  };
  draw();
}

function stopDemoCanvasPreview() {
  if (DEMO_CANVAS_ANIM) {
    cancelAnimationFrame(DEMO_CANVAS_ANIM);
    DEMO_CANVAS_ANIM = null;
  }
  const cvs = document.getElementById("demoVideoCanvas");
  const vp = document.getElementById("videoPlayer");
  if (cvs) cvs.style.display = "none";
  if (vp) vp.style.display = "block";
}

function updateInspector(st) {
  syncVideoPlayModeUI();
  syncReviewStopModeUI();
  const segs = st.segments || [];
  const seg = segs.find((s) => s.name === SELECTED_SEG);

  // 同步底部本剧待改反馈文档清单
  const fbListEl = document.getElementById("feedbackSummaryList");
  const fbCntEl = document.getElementById("fbSummaryCount");
  const activeNotesSegs = segs.filter((s) => s.note && !s._isErrorNote && s.status !== "缺图");
  if (fbCntEl) fbCntEl.textContent = String(activeNotesSegs.length);
  if (fbListEl) {
    const nextFbHtml =
      activeNotesSegs.length === 0
        ? `<div style="color:var(--muted);padding:4px 0;">暂无待改问题（看片时在上方手写问题按回车即可加入）</div>`
        : activeNotesSegs
            .map(
              (item) => `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 8px;border-radius:6px;background:color-mix(in srgb, var(--panel-2) 85%, transparent);border:1px solid var(--line-soft);cursor:pointer;"
               onclick="selectSegment('${jsAttr(item.name)}')">
            <div style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;">
              <strong style="color:var(--orange-bright);margin-right:4px;">#${escapeAttr(item.name)}</strong>
              <span style="color:var(--text);">${escapeAttr(item.note)}</span>
            </div>
            <button type="button" class="proj-remove-btn" style="opacity:0.8;" title="删除此条反馈" onclick="event.stopPropagation(); removeSegFeedbackByName('${jsAttr(item.name)}')">✕</button>
          </div>`
            )
            .join("");
    if (fbListEl.dataset.lastHtml !== nextFbHtml) {
      fbListEl.dataset.lastHtml = nextFbHtml;
      fbListEl.innerHTML = nextFbHtml;
    }
  }

  if (!seg) return;
  syncSelectedSegInputs(seg, SELECTED_VER_FILE);

  const btnPass = document.getElementById("btnPassSeg");
  const btnClear = document.getElementById("btnClearSegNote");
  if (btnClear) {
    const wantClearDisp = seg.note && seg.status !== "缺图" ? "inline-flex" : "none";
    if (btnClear.style.display !== wantClearDisp) btnClear.style.display = wantClearDisp;
  }
  if (btnPass) {
    const isPass = Boolean(seg.approved && seg.status === "已完成" && !seg.note);
    const nextPassHtml = `<span>${isPass ? "✅ 已过审 (P)" : "✅ 过审 (P)"}</span>`;
    if (btnPass.dataset.lastHtml !== nextPassHtml) {
      btnPass.dataset.lastHtml = nextPassHtml;
      btnPass.innerHTML = nextPassHtml;
      btnPass.style.background = isPass ? "color-mix(in srgb, var(--green) 22%, transparent)" : "";
    }
  }

  const vers = seg.versions || [];
  const vTabs = document.getElementById("versionTabs");
  const vp = document.getElementById("videoPlayer");
  const ph = document.getElementById("videoPlaceholder");

  if (vers.length === 0) {
    stopDemoCanvasPreview();
    if (vTabs) {
      vTabs.style.display = "none";
      vTabs.innerHTML = "";
    }
    ph.style.display = "flex";
    const centerPlay = document.getElementById("vpCenterPlayOverlay");
    if (centerPlay) centerPlay.style.display = "none";
    if (CURRENT_VIDEO_SRC !== "") {
      vp.pause();
      vp.removeAttribute("src");
      vp.load();
      CURRENT_VIDEO_SRC = "";
    }
  } else {
    if (!SELECTED_VER_FILE || !vers.some((v) => v.file === SELECTED_VER_FILE)) {
      SELECTED_VER_FILE = vers[vers.length - 1].file;
    }
    if (vTabs) {
      const wantVTabsDisp = vers.length > 1 ? "flex" : "none";
      if (vTabs.style.display !== wantVTabsDisp) vTabs.style.display = wantVTabsDisp;
      const nextVTabsHtml = vers
        .map((v, vIdx) => {
          const act = v.file === SELECTED_VER_FILE ? "active" : "";
          return `<span class="ver-pill ${act}" title="${escapeAttr(v.file)}" onclick="switchVideoVersion('${jsAttr(v.file)}')">
            <svg class="svg-ic" style="width:12px;height:12px;"><use href="#ic-film"></use></svg>
            <span>第 ${vIdx + 1} 版</span>
          </span>`;
        })
        .join("");
      if (vTabs.dataset.lastHtml !== nextVTabsHtml) {
        vTabs.dataset.lastHtml = nextVTabsHtml;
        vTabs.innerHTML = nextVTabsHtml;
      }
    }

    const pickVer = vers.find((v) => v.file === SELECTED_VER_FILE) || vers[vers.length - 1];
    const targetSrc = mediaUrl(pickVer.path);
    if (CURRENT_VIDEO_SRC !== targetSrc) {
      const shouldAutoPlay = USER_WANTS_VIDEO_PLAYING;
      CURRENT_VIDEO_SRC = targetSrc;
      stopDemoCanvasPreview();
      ph.style.display = "none";
      vp.pause();
      vp.loop = vpShouldLoop();
      setReviewEndHint(false);
      vp.src = targetSrc;
      const centerPlay = document.getElementById("vpCenterPlayOverlay");
      if (centerPlay) centerPlay.style.display = shouldAutoPlay ? "none" : "flex";
      vp.onloadeddata = () => {
        if (USER_WANTS_VIDEO_PLAYING) {
          vp.play().catch((_swallowErr) => typeof __swallow === "function" && __swallow("studio_core.js:onloadeddata", _swallowErr));
        } else if (vp.paused && vp.currentTime === 0) {
          try {
            vp.currentTime = 0.05;
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("studio_core.js:onloadeddata", _swallowErr); }
        }
      };
      if (shouldAutoPlay) {
        vp.play().catch((_swallowErr) => typeof __swallow === "function" && __swallow("studio_core.js:updateInspector", _swallowErr));
      }
      vp.onerror = () => {
        startDemoCanvasPreview(`${seg.name} · ${pickVer.file}`);
      };
    }
  }
}

function switchVideoVersion(file) {
  SELECTED_VER_FILE = file;
  CURRENT_VIDEO_SRC = "";
  if (STATE) {
    updateInspector(STATE);
    renderAll(STATE);
  }
}

function formatVidSec(sec) {
  if (!isFinite(sec) || sec < 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function toggleVideoPlay() {
  const vp = document.getElementById("videoPlayer");
  if (!vp || !vp.src) return;
  vp.loop = vpShouldLoop();
  if (vp.paused) {
    USER_WANTS_VIDEO_PLAYING = true;
    vp.play().catch((_swallowErr) => typeof __swallow === "function" && __swallow("studio_core.js:toggleVideoPlay", _swallowErr));
  } else {
    USER_WANTS_VIDEO_PLAYING = false;
    vp.pause();
  }
}

function toggleVideoMute() {
  const vp = document.getElementById("videoPlayer");
  const btn = document.getElementById("btnVpMute");
  if (!vp) return;
  vp.muted = !vp.muted;
  if (btn) btn.textContent = vp.muted ? "🔇" : "🔊";
}

function toggleVideoFullscreen() {
  const box = document.getElementById("videoBoxWrap") || document.getElementById("videoPlayer");
  if (!box) return;
  if (document.fullscreenElement) {
    document.exitFullscreen().catch((_swallowErr) => typeof __swallow === "function" && __swallow("studio_core.js:toggleVideoFullscreen", _swallowErr));
    box.classList.remove("is-inapp-fullscreen");
    return;
  }
  box.classList.toggle("is-inapp-fullscreen");
}

function onVideoBoxBackdropClick(ev) {
  if (ev.target && ev.target.id === "videoBoxWrap") {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch((_swallowErr) => typeof __swallow === "function" && __swallow("studio_core.js:onVideoBoxBackdropClick", _swallowErr));
    }
    ev.target.classList.remove("is-inapp-fullscreen");
  }
}

window.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") {
    const box = document.getElementById("videoBoxWrap");
    if (box && box.classList.contains("is-inapp-fullscreen")) {
      box.classList.remove("is-inapp-fullscreen");
    }
    if (document.activeElement && document.activeElement.id === "feedbackInput") {
      document.activeElement.blur();
    }
    return;
  }

  const tag = (ev.target && ev.target.tagName ? ev.target.tagName : "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (ev.target && ev.target.isContentEditable)) {
    return;
  }
  const h3Pane = document.getElementById("tab-h3");
  if (!h3Pane || !h3Pane.classList.contains("active")) return;

  if (ev.key === "ArrowUp") {
    ev.preventDefault();
    stepSelectNeighborSegment(-1, false, USER_WANTS_VIDEO_PLAYING);
  } else if (ev.key === "ArrowDown") {
    ev.preventDefault();
    stepSelectNeighborSegment(1, false, USER_WANTS_VIDEO_PLAYING);
  } else if (ev.key === " " || ev.code === "Space") {
    ev.preventDefault();
    toggleVideoPlay();
  } else if (ev.key === "p" || ev.key === "P" || ev.code === "KeyP") {
    ev.preventDefault();
    toggleApproveCurrentSeg(true);
  }
});

function setupCustomVideoControls() {
  const vp = document.getElementById("videoPlayer");
  const wrap = document.getElementById("vpScrubberWrap");
  const fill = document.getElementById("vpScrubberFill");
  const timeEl = document.getElementById("vpTimeCode");
  const playIcon = document.getElementById("vpPlayIcon");
  const centerPlay = document.getElementById("vpCenterPlayOverlay");
  if (!vp || !wrap || !fill || !timeEl) return;

  const syncUi = () => {
    const dur = vp.duration || 0;
    const cur = vp.currentTime || 0;
    const pct = dur > 0 ? Math.min(100, Math.max(0, (cur / dur) * 100)) : 0;
    fill.style.width = `${pct}%`;
    timeEl.textContent = `${formatVidSec(cur)} / ${formatVidSec(dur)}`;
    if (playIcon) playIcon.textContent = vp.paused ? "▶" : "❚❚";
    if (centerPlay) {
      centerPlay.style.display = vp.src && vp.paused ? "flex" : "none";
    }
  };

  vp.addEventListener("timeupdate", syncUi);
  vp.addEventListener("loadedmetadata", syncUi);
  vp.addEventListener("play", syncUi);
  vp.addEventListener("pause", syncUi);
  vp.addEventListener("play", () => setReviewEndHint(false));
  vp.addEventListener("ended", () => {
    if (REVIEW_STOP_MODE) {
      // 播完停住：停在最后一帧，等用户过审 / 写问题
      setReviewEndHint(true);
      syncUi();
      return;
    }
    if (VIDEO_PLAY_MODE === "sequence") {
      const moved = stepSelectNeighborSegment(1, true, true);
      if (!moved) {
        USER_WANTS_VIDEO_PLAYING = false;
        syncUi();
        showToast("🎉 全剧已生成镜头顺播完毕", "success");
      }
    }
  });
  vp.addEventListener("emptied", () => {
    fill.style.width = "0%";
    timeEl.textContent = "0:00 / 0:00";
    if (playIcon) playIcon.textContent = "▶";
    if (centerPlay) centerPlay.style.display = "none";
  });

  let isDragging = false;
  const scrubToEvent = (e) => {
    if (!vp.duration) return;
    const rect = wrap.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    vp.currentTime = ratio * vp.duration;
    syncUi();
  };

  wrap.addEventListener("mousedown", (e) => {
    isDragging = true;
    scrubToEvent(e);
  });
  window.addEventListener("mousemove", (e) => {
    if (isDragging) scrubToEvent(e);
  });
  window.addEventListener("mouseup", () => {
    isDragging = false;
  });
}

function promptCalibrateColabQuota(ev) {
  if (ev) ev.stopPropagation();
  const curBudget = parseFloat(localStorage.getItem("h3_colab_budget_cu") || "100") || 100;
  openNonBlockingDialog({
    title: "校准 Google Colab 算力额度",
    subtitle: "仅用于本地估算剩余 Compute Units",
    message: "请输入您的 Google Colab 账号初始/当前总算力额度 (Compute Units, 默认 100 CU)：",
    inputValue: String(curBudget),
    confirmText: "保存额度",
    onConfirm: (input) => {
      const val = parseFloat(String(input || "").trim());
      if (!isNaN(val) && val >= 0) {
        localStorage.setItem("h3_colab_budget_cu", String(val));
        if (STATE) updateTopComputeQuotaPill(STATE);
        showToast(`已更新 Colab 算力基准额度为 ${val} CU`, "success");
      }
    },
  });
}

function updateTopComputeQuotaPill(st) {
  if (!st) return null;
  const topCoinsEl = document.getElementById("topTotalCoins");
  const topRunEl = document.getElementById("topRunCount");

  const curStrat = st.dispatchStrategy || "web+api";
  const ch = typeof parseDispatchChannels === "function" ? parseDispatchChannels(curStrat) : { web: true, api: true, colab: false, flow: false };

  const totalFlowCreds =
    typeof computeTotalFlowPoolCredits === "function"
      ? computeTotalFlowPoolCredits()
      : (typeof FLOW_ACCOUNTS_LIST !== "undefined" ? FLOW_ACCOUNTS_LIST : []).reduce(
          (acc, x) => acc + (parseInt(x.credits, 10) || 0),
          0
        );
  const flowStr = totalFlowCreds.toLocaleString();

  if (ch.flow && !ch.web && !ch.api && !ch.colab) {
    const meta = typeof getFlowModelMeta === "function" ? getFlowModelMeta(FLOW_RUN_TIER) : null;
    if (topCoinsEl && topRunEl) {
      if (meta && meta.isFreeUnlimited) {
        topCoinsEl.innerHTML = `<span style="color:var(--green);" title="当前开启通道：🌊 Flow Ultra 免费无限模型 (${meta.label}) · 跑视频 0 点消耗（账号池余 ${flowStr} 点）">♾️免费 <span style="font-size:11px;color:var(--cyan-accent);font-weight:500;">(余${flowStr})</span></span>`;
      } else {
        topCoinsEl.innerHTML = `<span style="color:var(--cyan-accent);" title="当前开启通道：🌊 Google Flow 账号池 · 剩余 ${flowStr} 点">${flowStr} 点</span>`;
      }
      topRunEl.textContent = "0";
    }
    return { totalFlowCreds, flowStr };
  }

  let apiCoins = 0;
  let hasApiNum = false;
  let apiRun = 0;
  (st.accounts || []).forEach((a) => {
    apiRun += a.running || 0;
    const n = parseFloat(a.coins);
    if (!isNaN(n)) {
      apiCoins += n;
      hasApiNum = true;
    }
  });
  const apiStr = hasApiNum ? Math.round(apiCoins).toLocaleString() : "0";

  let webCoins = 0;
  let hasWebNum = false;
  let webRun = 0;
  (st.webSeats || []).forEach((s) => {
    webRun += s.running || 0;
    const n = parseFloat(s.coins);
    if (!isNaN(n)) {
      webCoins += n;
      hasWebNum = true;
    }
  });
  const webStr = hasWebNum ? Math.round(webCoins).toLocaleString() : "0";

  let usedColabCu = 0;
  let colabRun = 0;
  (st.segments || []).forEach((s) => {
    const isRunningNow = ["上传图片", "上传音频", "提交中", "生成中", "下载中"].includes(s.status);
    const rc = s.resolvedConfig || {};
    const isColabSeg =
      s.runChannel === "colab" ||
      rc.channelType === "colab" ||
      /colab/i.test(String(s.account || s.workflow || ""));
    if (isRunningNow && isColabSeg) {
      colabRun += 1;
    }
    const vers = s.versions || [];
    if (vers.length > 0) {
      vers.forEach((v) => {
        const vCh = v.channel || (/colab/i.test(String(v.account || "")) ? "colab" : "");
        if (vCh === "colab") {
          const vSec = Number(v.taskCostTime || v.elapsedSec || 125) || 125;
          const cu =
            Number(v.colabCu || 0) ||
            Math.max(0.01, Number(((vSec * 6.71) / 3600).toFixed(2)));
          usedColabCu += cu;
        }
      });
    } else if (s.status === "已完成" && isColabSeg) {
      const sSec = Number(s.taskCostTime || s.lastElapsedSec || 125) || 125;
      const cu =
        Number(s.colabCu || 0) ||
        Math.max(0.01, Number(((sSec * 6.71) / 3600).toFixed(2)));
      usedColabCu += cu;
    }
  });
  const baseBudgetCu = parseFloat(localStorage.getItem("h3_colab_budget_cu") || "100") || 100;
  const remCuNum = Math.max(0, Number((baseBudgetCu - usedColabCu).toFixed(1)));
  const colabStr = Number.isInteger(remCuNum) ? `${remCuNum}` : remCuNum.toFixed(1);
  if (!topCoinsEl || !topRunEl) {
    return { usedColabCu: Number(usedColabCu.toFixed(2)), remCuNum, colabStr: `${colabStr} CU` };
  }

  if (!ch.web && ch.api && !ch.colab && !ch.flow) {
    topCoinsEl.innerHTML = `<span style="color:var(--green);" title="当前开启通道：🔑 API 密钥池 · 剩余 ${apiStr} RH币">${hasApiNum ? apiStr : "--"}</span>`;
    topRunEl.textContent = `${apiRun}`;
  } else if (ch.web && !ch.api && !ch.colab && !ch.flow) {
    topCoinsEl.innerHTML = `<span style="color:var(--green);" title="当前开启通道：🌐 网页账号池 · 剩余 ${webStr} RH币">${hasWebNum ? webStr : "--"}</span>`;
    topRunEl.textContent = `${webRun}`;
  } else if (!ch.web && !ch.api && ch.colab && !ch.flow) {
    topCoinsEl.innerHTML = `<span style="color:var(--purple-bright);cursor:pointer;" onclick="promptCalibrateColabQuota(event)" title="当前开启通道：🚀 Colab 算力 · 剩余 ${colabStr} CU">${colabStr} CU</span>`;
    topRunEl.textContent = `${colabRun}`;
  } else {
    const pillParts = [];
    let totalRunCnt = 0;
    if (ch.web) {
      pillParts.push(`<span style="color:var(--green);" title="🌐 网页算力池剩余: ${webStr} RH币">🌐${webStr}</span>`);
      totalRunCnt += webRun;
    }
    if (ch.api) {
      pillParts.push(`<span style="color:var(--amber);" title="🔑 API 密钥池剩余: ${apiStr} RH币">🔑${apiStr}</span>`);
      totalRunCnt += apiRun;
    }
    if (ch.flow) {
      pillParts.push(`<span style="color:var(--cyan-accent);" title="🌊 Flow 账号池剩余: ${flowStr} 点">🌊${flowStr}</span>`);
    }
    if (ch.colab) {
      pillParts.push(`<span style="color:var(--purple-bright);cursor:pointer;" onclick="promptCalibrateColabQuota(event)" title="🚀 Colab 剩余算力: ${colabStr} CU">🚀${colabStr}</span>`);
      totalRunCnt += colabRun;
    }
    topCoinsEl.innerHTML = `<span style="display:inline-flex;align-items:center;gap:4px;font-size:11.5px;letter-spacing:-0.2px;">${pillParts.join('<span style="color:var(--line);font-weight:400;">/</span>')}</span>`;
    topRunEl.textContent = `${totalRunCnt}`;
  }
  return { usedColabCu: Number(usedColabCu.toFixed(2)), remCuNum, colabStr: `${colabStr} CU` };
}

