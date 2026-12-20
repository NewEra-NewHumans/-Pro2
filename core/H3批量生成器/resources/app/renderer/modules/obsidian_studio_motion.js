/* ==========================================================================
   Obsidian Studio 3.0 · 共享元素物理弹簧滑块 + 可拖拽通道优先级轨道（防重入零卡顿版）
   ========================================================================== */
(function () {
  function syncSlider(container, slider, activeSelector) {
    if (!container || !slider) return;
    const active = container.querySelector(activeSelector);
    if (!active) {
      slider.style.opacity = "0";
      return;
    }
    const cRect = container.getBoundingClientRect();
    const aRect = active.getBoundingClientRect();
    if (aRect.width <= 0 || cRect.width <= 0) return;
    slider.style.opacity = "1";
    slider.style.width = aRect.width + "px";
    slider.style.transform = `translateX(${Math.round(aRect.left - cRect.left)}px)`;
  }

  function setupFilterSlider() {
    const pills = document.getElementById("proFilterPills");
    const slider = document.getElementById("proFilterSlider");
    if (!pills || !slider) return null;
    let rafId = 0;
    const update = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => syncSlider(pills, slider, ".filter-pill-btn.active"));
    };
    pills.addEventListener("click", update);
    window.addEventListener("resize", update);
    setTimeout(update, 150);
    setTimeout(update, 600);
    return update;
  }

  function setupWizardStepperSlider() {
    const stepper = document.getElementById("wizStepper");
    if (!stepper) return null;
    let slider = document.getElementById("proWizSlider");
    if (!slider) {
      slider = document.createElement("div");
      slider.id = "proWizSlider";
      slider.className = "pro-wiz-slider";
      stepper.style.position = "relative";
      stepper.insertBefore(slider, stepper.firstChild);
    }
    let rafId = 0;
    const update = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => syncSlider(stepper, slider, ".wiz-step-pill.active"));
    };
    stepper.addEventListener("click", update);
    window.addEventListener("resize", update);
    setTimeout(update, 180);
    setTimeout(update, 700);
    return update;
  }

  const ORDER_KEY = "h3_sandbox_channel_priority_order";
  const PRESETS = {
    cost: {
      order: ["btnStratRhEnhanced", "btnStratFlowOnly", "btnStratVids", "btnStratColabOnly", "btnStratWebOnly", "btnStratDreamina", "btnStratApiOnly"]
    },
    default: {
      order: ["btnStratRhEnhanced", "btnStratColabOnly", "btnStratApiOnly", "btnStratWebOnly", "btnStratFlowOnly", "btnStratVids", "btnStratDreamina"]
    }
  };

  function isBtnOn(btn) {
    return btn.classList.contains("active") || btn.classList.contains("is-on") || btn.getAttribute("aria-pressed") === "true";
  }

  function getChannelButtons(bar) {
    return Array.from(bar.querySelectorAll(".dispatch-strat-btn"));
  }

  function saveOrder(bar) {
    try {
      const ids = getChannelButtons(bar).map(b => b.id).filter(Boolean);
      localStorage.setItem(ORDER_KEY, JSON.stringify(ids));
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("obsidian_studio_motion.js:saveOrder", _swallowErr); }
  }

  function restoreOrder(bar) {
    try {
      const raw = localStorage.getItem(ORDER_KEY);
      if (!raw) return;
      const ids = JSON.parse(raw);
      if (!Array.isArray(ids)) return;
      const addBtn = bar.querySelector(".ch-add-btn");
      // 先记下当前 DOM 序：旧存档里没有的新通道（如 Google Vids）之后按这个顺序追加到加回按钮前，
      // 否则它们会留在通道栏头部、和预期位置对不上
      const domOrder = getChannelButtons(bar);
      const savedIds = new Set(ids);
      ids.forEach(id => {
        const el = document.getElementById(id);
        if (el && el.parentElement === bar) bar.insertBefore(el, addBtn || null);
      });
      domOrder.forEach(el => {
        if (el && el.parentElement === bar && !savedIds.has(el.id)) {
          bar.insertBefore(el, addBtn || null);
        }
      });
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("obsidian_studio_motion.js:restoreOrder", _swallowErr); }
  }

  function setupChannelPriorityBar() {
    const bar = document.getElementById("dispatchStrategyBar");
    if (!bar || bar.dataset.proPrioInit === "1") return;
    bar.dataset.proPrioInit = "1";

    // 移除旧的预设下拉框，保持极致干净，完全由用户自由挪动排序
    const oldSel = document.getElementById("proPrioPresetSel");
    if (oldSel) oldSel.remove();

    let mo = null;
    const refreshBadges = (notify) => {
      if (mo) mo.disconnect();
      try {
        const btns = getChannelButtons(bar);
        let rank = 1;
        const activeNames = [];
        btns.forEach(btn => {
          // 注入极简 6 点拖拽手柄
          if (!btn.querySelector(".pro-drag-grip")) {
            const grip = document.createElement("span");
            grip.className = "pro-drag-grip";
            grip.innerHTML = '<svg viewBox="0 0 10 14" width="8" height="11" fill="currentColor"><circle cx="2.5" cy="2.5" r="1.15"/><circle cx="7.5" cy="2.5" r="1.15"/><circle cx="2.5" cy="7" r="1.15"/><circle cx="7.5" cy="7" r="1.15"/><circle cx="2.5" cy="11.5" r="1.15"/><circle cx="7.5" cy="11.5" r="1.15"/></svg>';
            btn.prepend(grip);
          }
          let badge = btn.querySelector(".pro-prio-badge");
          if (!badge) {
            badge = document.createElement("span");
            badge.className = "pro-prio-badge";
            const txt = btn.querySelector(".strat-txt");
            if (txt) btn.insertBefore(badge, txt);
            else btn.appendChild(badge);
          }
          if (isBtnOn(btn)) {
            const rStr = String(rank);
            if (badge.textContent !== rStr) badge.textContent = rStr;
            if (!badge.classList.contains("is-visible")) badge.classList.add("is-visible");
            const nameEl = btn.querySelector(".strat-txt span:last-child");
            activeNames.push(`${rank} ${nameEl ? nameEl.textContent.trim() : btn.id}`);
            rank++;
          } else {
            if (badge.textContent !== "") badge.textContent = "";
            if (badge.classList.contains("is-visible")) badge.classList.remove("is-visible");
          }
        });
        if (notify && typeof window.showToast === "function") {
          const msg = activeNames.length ? `当前顺位（靠左优先）：${activeNames.join(" → ")}` : "已保存自定义排列顺序";
          window.showToast(msg, "info");
        }
      } finally {
        if (mo) mo.observe(bar, { subtree: true, attributes: true, attributeFilter: ["class", "aria-pressed"] });
      }
    };

    restoreOrder(bar);

    // 跟手拖动排序：拖动期间只改 CSS order、不搬 DOM 节点（搬节点会触发 lostpointercapture，
    // 这正是以前「一次只能挪一格」的原因），松手后再一次性落到 DOM。
    // 行内样式统一用 important，否则会被主题里 :active / transition 的 !important 盖掉而不跟手。
    const DRAG_START_PX = 5;
    const SLIDE = "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)";
    let drag = null;
    let suppressClickUntil = 0;

    const setImp = (el, prop, val) => el.style.setProperty(prop, val, "important");
    const clearMotion = (el) => ["transform", "transition", "z-index"].forEach(k => el.style.removeProperty(k));
    const visualLeft = (el) => el.getBoundingClientRect().left - bar.getBoundingClientRect().left - bar.clientLeft;

    // 从 fromLeft（视觉位置）平滑滑到当前布局位置
    function slideFrom(el, fromLeft) {
      const dx = fromLeft - el.offsetLeft;
      setImp(el, "transition", "none");
      setImp(el, "transform", `translateX(${dx}px)`);
      void el.offsetWidth;
      setImp(el, "transition", SLIDE);
      setImp(el, "transform", "translateX(0px)");
    }

    function applyVisualOrder(list) {
      list.forEach((b, k) => { b.style.order = String(k); });
      const addBtn = bar.querySelector(".ch-add-btn");
      if (addBtn) addBtn.style.order = "99";
    }

    function beginDrag() {
      const d = drag;
      d.active = true;
      d.order = getChannelButtons(bar).filter(b => b.offsetWidth > 0);
      d.original = d.order.slice();
      d.order.forEach(clearMotion);
      d.startLeft = d.btn.offsetLeft;
      const last = d.order[d.order.length - 1];
      d.minLeft = d.order[0].offsetLeft;
      d.maxLeft = last.offsetLeft + last.offsetWidth - d.btn.offsetWidth;
      applyVisualOrder(d.order);
      d.btn.classList.add("is-live-dragging");
      bar.classList.add("is-sorting");
      setImp(d.btn, "transition", "none");
      setImp(d.btn, "z-index", "20");
      try { d.btn.setPointerCapture(d.pointerId); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("obsidian_studio_motion.js:beginDrag", _swallowErr); }
    }

    function paintDrag() {
      const d = drag;
      if (!d || !d.active) return;
      d.raf = 0;
      const left = Math.min(d.maxLeft, Math.max(d.minLeft, d.startLeft + d.x - d.startX));
      const right = left + d.btn.offsetWidth;
      const cur = d.order.indexOf(d.btn);
      // 卡片边缘越过邻居中线就让位；一次可跨任意多格
      let target = cur;
      d.order.forEach((b, k) => {
        const mid = b.offsetLeft + b.offsetWidth / 2;
        if (k > cur && right > mid) target = Math.max(target, k);
        if (k < cur && left < mid) target = Math.min(target, k);
      });
      if (target !== cur) {
        const others = d.order.filter(b => b !== d.btn);
        const from = new Map(others.map(b => [b, visualLeft(b)]));
        others.splice(target, 0, d.btn);
        d.order = others;
        applyVisualOrder(d.order);
        from.forEach((x, b) => { if (Math.abs(x - b.offsetLeft) > 0.5) slideFrom(b, x); });
      }
      setImp(d.btn, "transform", `translateX(${left - d.btn.offsetLeft}px)`);
    }

    function endDrag(cancelled) {
      const d = drag;
      if (!d) return;
      if (d.active) {
        if (d.raf) cancelAnimationFrame(d.raf);
        paintDrag();
      }
      drag = null;
      if (!d.active) return;
      const finalOrder = cancelled ? d.original : d.order;
      const changed = finalOrder.some((b, k) => b !== d.original[k]);
      const from = new Map(finalOrder.map(b => [b, visualLeft(b)]));
      try { d.btn.releasePointerCapture(d.pointerId); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("obsidian_studio_motion.js:endDrag", _swallowErr); }
      const addBtn = bar.querySelector(".ch-add-btn");
      if (changed) finalOrder.forEach(b => bar.insertBefore(b, addBtn || null));
      finalOrder.forEach(b => b.style.removeProperty("order"));
      if (addBtn) addBtn.style.removeProperty("order");
      d.btn.classList.remove("is-live-dragging");
      bar.classList.remove("is-sorting");
      from.forEach((x, b) => { if (Math.abs(x - b.offsetLeft) > 0.5) slideFrom(b, x); else clearMotion(b); });
      setTimeout(() => { if (!drag || !drag.active) finalOrder.forEach(clearMotion); }, 240);
      suppressClickUntil = Date.now() + 260;
      if (changed) {
        saveOrder(bar);
        refreshBadges(true);
      }
    }

    bar.addEventListener("click", (e) => {
      if (Date.now() < suppressClickUntil) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }, true);
    bar.addEventListener("pointerdown", (e) => {
      const btn = e.target.closest && e.target.closest(".dispatch-strat-btn");
      if (!btn || e.button !== 0 || !e.isPrimary || drag) return;
      if (e.target.closest(".ch-remove-x")) return;
      drag = { btn, pointerId: e.pointerId, startX: e.clientX, x: e.clientX, active: false, raf: 0 };
    });
    window.addEventListener("pointermove", (e) => {
      if (!drag || e.pointerId !== drag.pointerId) return;
      if (!(e.buttons & 1)) { endDrag(false); return; }
      drag.x = e.clientX;
      if (!drag.active) {
        if (Math.abs(drag.x - drag.startX) < DRAG_START_PX) return;
        beginDrag();
      }
      if (!drag.raf) drag.raf = requestAnimationFrame(paintDrag);
    });
    window.addEventListener("pointerup", (e) => { if (drag && e.pointerId === drag.pointerId) { drag.x = e.clientX; endDrag(false); } });
    window.addEventListener("pointercancel", (e) => { if (drag && e.pointerId === drag.pointerId) endDrag(true); });
    window.addEventListener("blur", () => endDrag(true));
    window.addEventListener("keydown", (e) => { if (e.key === "Escape" && drag && drag.active) { e.stopPropagation(); endDrag(true); } }, true);
    getChannelButtons(bar).forEach(btn => btn.removeAttribute("draggable"));

    let moTimer = 0;
    mo = new MutationObserver(() => {
      if (moTimer) return;
      moTimer = setTimeout(() => {
        moTimer = 0;
        refreshBadges(false);
      }, 60);
    });
    mo.observe(bar, { subtree: true, attributes: true, attributeFilter: ["class", "aria-pressed"] });

    setTimeout(() => refreshBadges(false), 180);
    setTimeout(() => refreshBadges(false), 800);
  }

  document.addEventListener("DOMContentLoaded", () => {
    const u1 = setupFilterSlider();
    const u2 = setupWizardStepperSlider();
    setupChannelPriorityBar();
    document.addEventListener("click", (e) => {
      if (e.target && e.target.closest && e.target.closest(".nav-tab")) {
        setTimeout(() => { if (u1) u1(); if (u2) u2(); }, 80);
      }
    });
  });
})();


/* ==========================================================================
   Obsidian Studio 3.0 · 苹果 iOS 18 控制中心式「二维自由网格小组件桌面」+「设置页分类」
   - 12 列精密定位小格子（编辑态浮现网格线 + 蓝色磁吸落点虚影）
   - 小按钮全部独立，笔记/清理/账本同台编排，任意拖到想放的任意空位
   - 所有组件（含小按钮与笔记）右下角均可直接按住弧形手柄自由拉伸调整宽高
   ========================================================================== */
(function () {
  const GRID_KEY = "h3_sandbox_freegrid_widgets_v2";
  const COLS = 12;
  const ROW_H = 74;
  const GAP = 10;

  const BTN_DEFS = [
    { id: "w_vram", kind: "btn", title: "清理显存", sub: "释放 Ollama / GPU", color: "green", def: { c: 0, r: 0, w: 2, h: 2 }, icon: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>', act: () => window.runToolkitCleanVram && window.runToolkitCleanVram(document.getElementById("btnTkCleanVram")) },
    { id: "w_cache_quick", kind: "btn", title: "电脑临时清理", sub: "缓存 / 抽帧 / 截图", color: "blue", def: { c: 2, r: 0, w: 2, h: 1 }, icon: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>', act: () => window.runToolkitCacheClean && window.runToolkitCacheClean("quick") },
    { id: "w_auto_shutdown", kind: "btn", title: "自动关机", sub: "未开启 · 任务完或定时", color: "slate", def: { c: 2, r: 1, w: 2, h: 1 }, icon: '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>', act: () => window.openAutoShutdownModal && window.openAutoShutdownModal() },
    { id: "w_cache_large", kind: "btn", title: "清理历史归档", sub: "释放大体积旧产出", color: "amber", def: { c: 4, r: 0, w: 2, h: 1 }, icon: '<path d="M21 8v13H3V8"/><path d="M1 3h22v5H1z"/><path d="M10 12h4"/>', act: () => window.runToolkitCacheClean && window.runToolkitCacheClean("large") },
    { id: "w_scan_disk", kind: "btn", title: "扫描空间", sub: "检测可清理垃圾", color: "slate", def: { c: 4, r: 1, w: 2, h: 1 }, icon: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>', act: () => { if (window.refreshToolkitCacheStats) window.refreshToolkitCacheStats(); if (window.showToast) window.showToast("正在扫描本地缓存与空间...", "info"); } },
    { id: "w_colab_deploy", kind: "btn", title: "Colab 部署", sub: "云端启动器向导", color: "violet", def: { c: 6, r: 0, w: 2, h: 1 }, icon: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/>', act: () => window.openColabPureDeployModal && window.openColabPureDeployModal() },
    { id: "w_colab_conn", kind: "btn", title: "Colab 连接", sub: "一键连云端算力", color: "green", def: { c: 8, r: 0, w: 2, h: 1 }, icon: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>', act: () => window.openColabConnectModal && window.openColabConnectModal() },
    { id: "w_gpu", kind: "btn", title: "检测 GPU", sub: "刷新显卡状态", color: "blue", def: { c: 10, r: 0, w: 2, h: 1 }, icon: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 1v3M15 1v3M9 20v3M15 20v3M1 9h3M1 15h3M20 9h3M20 15h3"/>', act: () => window.refreshToolkitGpuStatus && window.refreshToolkitGpuStatus(true) },
    { id: "w_outdir", kind: "btn", title: "成片目录", sub: "打开本地输出夹", color: "slate", def: { c: 6, r: 1, w: 2, h: 1 }, icon: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>', act: () => window.openOutputFolder && window.openOutputFolder() },
    { id: "w_theme", kind: "btn", title: "纯白 / 钛黑", sub: "一键切换主题", color: "violet", def: { c: 8, r: 1, w: 2, h: 1 }, icon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>', act: () => window.toggleProWhiteTheme && window.toggleProWhiteTheme() },
    { id: "w_reload", kind: "btn", title: "刷新工作台", sub: "重载前端状态", color: "amber", def: { c: 10, r: 1, w: 2, h: 1 }, icon: '<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>', act: () => location.reload() }
  ];

  const PANEL_DEFS = [
    { id: "w_totp", kind: "panel", selector: '[data-tk-widget="totp"]', title: "身份验证器", def: { c: 0, r: 2, w: 4, h: 4 }, minW: 3, minH: 3 },
    { id: "w_memo", kind: "panel", selector: '[data-tk-widget="memo"]', title: "制片随手记", def: { c: 4, r: 2, w: 4, h: 4 }, minW: 3, minH: 2 },
    { id: "w_cleanup", kind: "panel", selector: '[data-tk-widget="cleanup"]', title: "缓存与空间清理", def: { c: 8, r: 2, w: 4, h: 4 }, minW: 4, minH: 2 },
    { id: "w_analytics", kind: "panel", selector: '[data-tk-widget="analytics"]', title: "成本与返工归因账本", def: { c: 0, r: 6, w: 12, h: 5 }, minW: 4, minH: 3 }
  ];

  const ALL_DEFS = [...BTN_DEFS, ...PANEL_DEFS];

  function loadLayout() {
    try {
      const raw = localStorage.getItem(GRID_KEY);
      if (raw) {
        const map = JSON.parse(raw);
        if (map && typeof map === "object") return map;
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("obsidian_studio_motion.js:loadLayout", _swallowErr); }
    return {};
  }

  function saveLayout(map) {
    try { localStorage.setItem(GRID_KEY, JSON.stringify(map)); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("obsidian_studio_motion.js:saveLayout", _swallowErr); }
  }

  function overlaps(a, b) {
    return !(a.c + a.w <= b.c || b.c + b.w <= a.c || a.r + a.h <= b.r || b.r + b.h <= a.r);
  }

  function setupPhoneToolkitBoard() {
    const tabTools = document.getElementById("tab-tools");
    if (!tabTools || document.getElementById("proFreeGridBoard")) return;
    const container = tabTools.querySelector(".page-container");
    if (!container) return;

    // 隐藏旧的重复快捷工具箱和旧版单调编辑条，统一收编进二维自由网格桌面
    const oldQuick = container.querySelector('[data-tk-widget="quickbox"]');
    if (oldQuick) oldQuick.style.display = "none";
    const oldEditBar = container.querySelector(".tk-layout-bar, #tkLayoutEditBar");
    if (oldEditBar) oldEditBar.style.display = "none";

    // 捕获原有真实业务面板节点（制片随手记、缓存清理、成本账本）
    const panelNodes = {};
    PANEL_DEFS.forEach(p => {
      const el = container.querySelector(p.selector);
      if (el) panelNodes[p.id] = el;
    });

    let editMode = false;
    let layoutMap = loadLayout();
    const hadAutoShutdown = Boolean(layoutMap.w_auto_shutdown);
    if (!hadAutoShutdown && layoutMap.w_cache_quick && layoutMap.w_cache_quick.c === 2 && layoutMap.w_cache_quick.r === 0 && layoutMap.w_cache_quick.w === 2 && layoutMap.w_cache_quick.h === 2) {
      layoutMap.w_cache_quick.h = 1;
    }
    ALL_DEFS.forEach(d => {
      if (!layoutMap[d.id]) {
        const cand = { ...d.def, hidden: false };
        const busy = Object.keys(layoutMap).some((k) => {
          const b = layoutMap[k];
          return b && !b.hidden && overlaps(cand, b);
        });
        if (busy) {
          let placed = false;
          for (let r = 0; r < 24 && !placed; r++) {
            for (let c = 0; c <= COLS - cand.w && !placed; c++) {
              const probe = { ...cand, c, r };
              const hit = Object.keys(layoutMap).some((k) => {
                const b = layoutMap[k];
                return b && !b.hidden && overlaps(probe, b);
              });
              if (!hit) {
                cand.c = c;
                cand.r = r;
                placed = true;
              }
            }
          }
        }
        layoutMap[d.id] = cand;
      }
    });
    if (!hadAutoShutdown && Object.keys(layoutMap).length > 0) saveLayout(layoutMap);

    const board = document.createElement("div");
    board.id = "proFreeGridBoard";
    board.className = "pro-fg-board";
    board.innerHTML = `
      <div class="pro-fg-head">
        <div class="pro-fg-head-left">
          <strong class="pro-fg-title">自由小组件桌面</strong>
          <span class="pro-fg-sub">12 列二维定位网格 · 点击「编辑布局」即可任意拖到空位，拉动右下角手柄自由缩放大小</span>
        </div>
        <div class="pro-fg-head-right">
          <button type="button" class="btn" id="proFgResetBtn" style="display:none;">恢复默认</button>
          <button type="button" class="btn" id="proFgEditBtn">编辑布局</button>
        </div>
      </div>
      <div class="pro-fg-stage" id="proFgStage">
        <div class="pro-fg-gridlines" id="proFgGridlines"></div>
        <div class="pro-fg-ghost" id="proFgGhost"></div>
      </div>
    `;
    container.insertBefore(board, container.firstChild);

    const stage = board.querySelector("#proFgStage");
    const gridlines = board.querySelector("#proFgGridlines");
    const ghost = board.querySelector("#proFgGhost");
    const editBtn = board.querySelector("#proFgEditBtn");
    const resetBtn = board.querySelector("#proFgResetBtn");

    function getCellMetrics() {
      const sw = stage.clientWidth || 1080;
      const cellW = (sw - GAP * (COLS - 1)) / COLS;
      return { sw, cellW, stepX: cellW + GAP, stepY: ROW_H + GAP };
    }

    function applyBoxStyle(el, box, metrics) {
      const left = box.c * metrics.stepX;
      const top = box.r * metrics.stepY;
      const width = box.w * metrics.cellW + (box.w - 1) * GAP;
      const height = box.h * ROW_H + (box.h - 1) * GAP;
      el.style.left = `${left}px`;
      el.style.top = `${top}px`;
      el.style.width = `${width}px`;
      el.style.height = `${height}px`;
    }

    function updateStageHeight(extraRows = 2) {
      let maxRow = 8;
      ALL_DEFS.forEach(d => {
        const b = layoutMap[d.id];
        if (b && !b.hidden) maxRow = Math.max(maxRow, b.r + b.h);
      });
      const totalRows = maxRow + (editMode ? extraRows : 1);
      const h = totalRows * ROW_H + (totalRows - 1) * GAP + 12;
      stage.style.minHeight = `${h}px`;

      // 渲染精准定位小格子背景
      const metrics = getCellMetrics();
      gridlines.style.backgroundSize = `${metrics.stepX}px ${metrics.stepY}px`;
      gridlines.innerHTML = "";
      if (editMode) {
        const frag = document.createDocumentFragment();
        for (let r = 0; r < totalRows; r++) {
          for (let c = 0; c < COLS; c++) {
            const cell = document.createElement("div");
            cell.className = "pro-fg-cell";
            cell.style.left = `${c * metrics.stepX}px`;
            cell.style.top = `${r * metrics.stepY}px`;
            cell.style.width = `${metrics.cellW}px`;
            cell.style.height = `${ROW_H}px`;
            frag.appendChild(cell);
          }
        }
        gridlines.appendChild(frag);
      }
    }

    function hasCollision(ignoreId, cand) {
      for (const d of ALL_DEFS) {
        if (d.id === ignoreId) continue;
        const b = layoutMap[d.id];
        if (!b || b.hidden) continue;
        if (overlaps(cand, b)) return true;
      }
      return false;
    }

    const itemEls = new Map();

    function renderAllWidgets() {
      board.classList.toggle("is-editing", editMode);
      editBtn.textContent = editMode ? "完成布局" : "编辑布局";
      editBtn.classList.toggle("btn-primary", editMode);
      resetBtn.style.display = editMode ? "inline-flex" : "none";

      const metrics = getCellMetrics();

      ALL_DEFS.forEach(def => {
        const box = layoutMap[def.id];
        let el = itemEls.get(def.id);
        if (!el) {
          el = document.createElement("div");
          el.className = `pro-fg-item is-${def.kind}${def.color ? " is-color-" + def.color : ""}`;
          el.dataset.wid = def.id;

          if (def.kind === "btn") {
            el.innerHTML = `
              <div class="pro-fg-btn-inner">
                <span class="pro-tile-ic"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">${def.icon}</svg></span>
                <div class="pro-tile-meta">
                  <strong class="pro-tile-name">${def.title}</strong>
                  <span class="pro-tile-sub">${def.sub}</span>
                </div>
              </div>
              <button type="button" class="pro-fg-hide-btn" title="隐藏/显示">×</button>
              <span class="pro-fg-resize-handle" title="按住拖动自由调整大小"></span>
            `;
            el.addEventListener("click", (e) => {
              if (editMode || e.target.closest(".pro-fg-hide-btn, .pro-fg-resize-handle")) return;
              try { def.act(); } catch (err) { console.error(err); }
            });
          } else {
            const innerPanel = panelNodes[def.id];
            if (!innerPanel) return;
            el.innerHTML = `
              <div class="pro-fg-panel-dragbar" title="编辑模式下按住可拖到任意空位">
                <span>⋮⋮ ${def.title}</span>
              </div>
              <div class="pro-fg-panel-slot"></div>
              <button type="button" class="pro-fg-hide-btn" title="隐藏/显示">×</button>
              <span class="pro-fg-resize-handle" title="按住拖动自由调整大小"></span>
            `;
            el.querySelector(".pro-fg-panel-slot").appendChild(innerPanel);
          }

          // 隐藏 / 恢复按钮
          const hideBtn = el.querySelector(".pro-fg-hide-btn");
          hideBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            box.hidden = !box.hidden;
            saveLayout(layoutMap);
            renderAllWidgets();
          });

          // 自由拖拽移动位置（整个方块在编辑态可拖，面板顶部拖条也可拖）
          el.addEventListener("pointerdown", (e) => {
            if (!editMode || e.button !== 0) return;
            if (e.target.closest(".pro-fg-resize-handle, .pro-fg-hide-btn")) return;
            e.preventDefault();
            const m = getCellMetrics();
            const startX = e.clientX;
            const startY = e.clientY;
            const orig = { ...box };
            const origLeft = orig.c * m.stepX;
            const origTop = orig.r * m.stepY;
            let best = { ...orig };

            el.classList.add("is-moving");
            ghost.classList.add("is-active");
            applyBoxStyle(ghost, best, m);
            el.setPointerCapture(e.pointerId);

            const onMove = (ev) => {
              const dx = ev.clientX - startX;
              const dy = ev.clientY - startY;
              el.style.left = `${origLeft + dx}px`;
              el.style.top = `${origTop + dy}px`;

              const candC = Math.max(0, Math.min(COLS - orig.w, Math.round((origLeft + dx) / m.stepX)));
              const candR = Math.max(0, Math.round((origTop + dy) / m.stepY));
              const cand = { ...orig, c: candC, r: candR };
              const blocked = hasCollision(def.id, cand);
              ghost.classList.toggle("is-blocked", blocked);
              applyBoxStyle(ghost, cand, m);
              if (!blocked) best = cand;
            };

            const onUp = (ev) => {
              try { el.releasePointerCapture(ev.pointerId); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("obsidian_studio_motion.js:onUp", _swallowErr); }
              el.removeEventListener("pointermove", onMove);
              el.removeEventListener("pointerup", onUp);
              el.removeEventListener("pointercancel", onUp);
              el.classList.remove("is-moving");
              ghost.classList.remove("is-active", "is-blocked");
              layoutMap[def.id] = { ...box, c: best.c, r: best.r };
              saveLayout(layoutMap);
              renderAllWidgets();
            };

            el.addEventListener("pointermove", onMove);
            el.addEventListener("pointerup", onUp);
            el.addEventListener("pointercancel", onUp);
          });

          // 右下角苹果弧形手柄：自由拉伸宽高（小按钮和笔记全都支持！）
          const handle = el.querySelector(".pro-fg-resize-handle");
          handle.addEventListener("pointerdown", (e) => {
            if (!editMode || e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            const m = getCellMetrics();
            const startX = e.clientX;
            const startY = e.clientY;
            const orig = { ...box };
            const origWpx = orig.w * m.cellW + (orig.w - 1) * GAP;
            const origHpx = orig.h * ROW_H + (orig.h - 1) * GAP;
            const minW = def.minW || 1;
            const minH = def.minH || 1;
            let best = { ...orig };

            el.classList.add("is-resizing");
            ghost.classList.add("is-active");
            applyBoxStyle(ghost, best, m);
            handle.setPointerCapture(e.pointerId);

            const onMove = (ev) => {
              const newWpx = Math.max(m.cellW, origWpx + (ev.clientX - startX));
              const newHpx = Math.max(ROW_H, origHpx + (ev.clientY - startY));
              el.style.width = `${newWpx}px`;
              el.style.height = `${newHpx}px`;

              const candW = Math.max(minW, Math.min(COLS - orig.c, Math.round((newWpx + GAP) / m.stepX)));
              const candH = Math.max(minH, Math.min(10, Math.round((newHpx + GAP) / m.stepY)));
              const cand = { ...orig, w: candW, h: candH };
              const blocked = hasCollision(def.id, cand);
              ghost.classList.toggle("is-blocked", blocked);
              applyBoxStyle(ghost, cand, m);
              if (!blocked) best = cand;
            };

            const onUp = (ev) => {
              try { handle.releasePointerCapture(ev.pointerId); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("obsidian_studio_motion.js:onUp", _swallowErr); }
              handle.removeEventListener("pointermove", onMove);
              handle.removeEventListener("pointerup", onUp);
              handle.removeEventListener("pointercancel", onUp);
              el.classList.remove("is-resizing");
              ghost.classList.remove("is-active", "is-blocked");
              layoutMap[def.id] = { ...box, w: best.w, h: best.h };
              saveLayout(layoutMap);
              renderAllWidgets();
            };

            handle.addEventListener("pointermove", onMove);
            handle.addEventListener("pointerup", onUp);
            handle.addEventListener("pointercancel", onUp);
          });

          stage.appendChild(el);
          itemEls.set(def.id, el);
        }

        el.style.display = box.hidden && !editMode ? "none" : "";
        el.classList.toggle("is-hidden-tile", Boolean(box.hidden));
        el.classList.toggle("is-compact-1x1", def.kind === "btn" && box.w === 1 && box.h === 1);
        el.classList.toggle("is-wide-row", def.kind === "btn" && box.h === 1 && box.w >= 2);
        const hb = el.querySelector(".pro-fg-hide-btn");
        if (hb) hb.textContent = box.hidden ? "+" : "×";
        applyBoxStyle(el, box, metrics);
      });

      updateStageHeight();
    }

    editBtn.addEventListener("click", () => {
      editMode = !editMode;
      renderAllWidgets();
    });
    resetBtn.addEventListener("click", () => {
      layoutMap = {};
      ALL_DEFS.forEach(d => { layoutMap[d.id] = { ...d.def, hidden: false }; });
      saveLayout(layoutMap);
      renderAllWidgets();
      if (window.showToast) window.showToast("已恢复自由桌面默认排版", "info");
    });

    window.addEventListener("resize", () => requestAnimationFrame(renderAllWidgets));
    document.addEventListener("click", (e) => {
      if (e.target && e.target.closest && e.target.closest('.nav-tab[data-tab="tools"]')) {
        setTimeout(renderAllWidgets, 80);
      }
    });
    setTimeout(renderAllWidgets, 120);
  }

  /* ==================== 设置页：左侧分类导航 + 右侧精准聚焦 ==================== */
  function setupSettingsCategories() {
    const tabSettings = document.getElementById("tab-settings");
    if (!tabSettings || tabSettings.dataset.proSetInit === "1") return;
    const pageWrap = tabSettings.querySelector(".page-container");
    if (!pageWrap) return;
    tabSettings.dataset.proSetInit = "1";

    const CATS = [
      { id: "uxSecLook", label: "外观与主题", icon: '<circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/>' },
      { id: "uxSecDirs", label: "目录与路径", icon: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>' },
      { id: "uxSecRh", label: "RH 视频引擎", icon: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>' },
      { id: "flowSettingsSectionCard", label: "Google Flow", icon: '<rect x="2" y="5" width="14" height="14" rx="2"/><path d="m16 10 5-3v10l-5-3z"/>' },
      { id: "uxSecProxy", label: "网络与代理", icon: '<circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/>' },
      { id: "uxSecSound", label: "提示音与通知", icon: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>' },
      { id: "uxSecFeedback", label: "反馈与关于", icon: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>' }
    ];

    const shell = document.createElement("div");
    shell.className = "pro-settings-shell";

    const nav = document.createElement("aside");
    nav.className = "pro-settings-nav";
    nav.innerHTML = `<div class="pro-settings-nav-title">系统设置分类</div>`;

    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "pro-set-nav-item";
    allBtn.dataset.catId = "__all__";
    allBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg><span>全部设置</span>`;
    nav.appendChild(allBtn);

    const validCats = CATS.filter(c => document.getElementById(c.id));
    validCats.forEach(c => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pro-set-nav-item";
      b.dataset.catId = c.id;
      b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${c.icon}</svg><span>${c.label}</span>`;
      nav.appendChild(b);
    });

    const content = document.createElement("div");
    content.className = "pro-settings-content";
    pageWrap.parentElement.insertBefore(shell, pageWrap);
    shell.appendChild(nav);
    content.appendChild(pageWrap);
    shell.appendChild(content);

    function selectCategory(catId) {
      nav.querySelectorAll(".pro-set-nav-item").forEach(b => {
        b.classList.toggle("active", b.dataset.catId === catId);
      });
      const cards = pageWrap.querySelectorAll(".settings-section-card");
      cards.forEach(card => {
        if (catId === "__all__") {
          card.style.display = "";
        } else {
          card.style.display = card.id === catId ? "" : "none";
        }
      });
      content.scrollTop = 0;
    }

    nav.addEventListener("click", (e) => {
      const btn = e.target.closest(".pro-set-nav-item");
      if (!btn) return;
      selectCategory(btn.dataset.catId);
    });

    // 默认选中第一类“外观与主题”，清爽不冗长
    selectCategory(validCats.length ? validCats[0].id : "__all__");
  }

  document.addEventListener("DOMContentLoaded", () => {
    setupPhoneToolkitBoard();
    setupSettingsCategories();
  });
})();
