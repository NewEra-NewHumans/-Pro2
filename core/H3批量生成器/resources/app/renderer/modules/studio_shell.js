/* ==========================================================================
   Studio 精工 · 界面主题辅助脚本（仅在 data-ui-shell="studio" 时工作）
   - 侧栏 / 顶栏两种布局切换（localStorage: h3_studio_nav）
   - 侧栏弹簧选中指示、导航短标签、自动开跑开关状态
   - 创作向导：步骤条数字圆点、Emoji 包裹隐藏（不改原文，切回其它布局原样显示）
   ========================================================================== */
(function () {
  "use strict";

  const SHELL_ID = "studio";
  const NAV_KEY = "h3_studio_nav";
  const NAV_LABELS = {
    canvas: "创作向导",
    h3: "批量视频",
    storyboard: "自由创作",
    accounts: "算力池",
    tools: "小工具",
    settings: "设置",
  };
  const EMOJI_RE = /(?:\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*️?\s?)+/gu;
  const root = document.documentElement;

  let active = false;
  let canvasObserver = null;
  let navObserver = null;
  let modeObserver = null;
  let rafId = 0;
  let clickHooked = false;

  const isStudio = () => root.getAttribute("data-ui-shell") === SHELL_ID;

  function getNav() {
    try {
      const v = localStorage.getItem(NAV_KEY);
      if (v === "side" || v === "top") return v;
    } catch (_) { typeof __swallow === "function" && __swallow("studio_shell.js:getNav", _); }
    return "side";
  }

  /* ---------- 导航 ---------- */
  function labelNavTabs() {
    document.querySelectorAll(".nav-tab[data-tab]").forEach((btn) => {
      const lb = NAV_LABELS[btn.dataset.tab];
      if (lb && btn.getAttribute("data-st-label") !== lb) btn.setAttribute("data-st-label", lb);
    });
  }

  function ensureRailIndicator() {
    const wrap = document.getElementById("navTabsContainer");
    if (!wrap) return null;
    let ind = wrap.querySelector(".st-rail-ind");
    if (!ind) {
      ind = document.createElement("div");
      ind.className = "st-rail-ind";
      wrap.prepend(ind);
    }
    return ind;
  }

  function syncRailIndicator(instant) {
    const ind = ensureRailIndicator();
    const btn = document.querySelector(".nav-tab.active");
    if (!ind || !btn) return;
    if (root.getAttribute("data-studio-nav") !== "side") return;
    const y = btn.offsetTop;
    if (instant) {
      ind.style.transition = "none";
      ind.style.setProperty("--st-ind-y", y + "px");
      void ind.offsetHeight;
      ind.style.transition = "";
    } else {
      ind.style.setProperty("--st-ind-y", y + "px");
    }
    if (!ind.classList.contains("is-ready")) ind.classList.add("is-ready");
  }

  function refreshTopPill() {
    const btn = document.querySelector(".nav-tab.active");
    if (btn && typeof window.updateNavPill === "function") {
      try { window.updateNavPill(btn); } catch (_) { typeof __swallow === "function" && __swallow("studio_shell.js:refreshTopPill", _); }
    }
  }

  function ensureLayoutButton() {
    const actions = document.querySelector(".topbar .top-actions");
    if (!actions || actions.querySelector(".st-layout-btn")) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "st-layout-btn";
    b.addEventListener("click", () => window.setStudioNav(getNav() === "side" ? "top" : "side"));
    const anchor = document.getElementById("btnProWhiteToggle");
    actions.insertBefore(b, anchor || null);
    updateLayoutButtonTitle();
  }

  function updateLayoutButtonTitle() {
    const b = document.querySelector(".st-layout-btn");
    if (b) b.title = getNav() === "side" ? "切换为顶部导航" : "切换为左侧导航";
  }

  function syncModeToggle() {
    const btn = document.getElementById("btnModeToggle");
    if (!btn) return;
    const txt = (btn.textContent || "").trim();
    const v = /开$/.test(txt) ? "1" : "0";
    if (btn.getAttribute("data-st-on") !== v) btn.setAttribute("data-st-on", v);
  }

  function applyNav(nav, animate) {
    root.setAttribute("data-studio-nav", nav);
    updateLayoutButtonTitle();
    requestAnimationFrame(() => {
      if (nav === "side") syncRailIndicator(!animate);
      else refreshTopPill();
      window.dispatchEvent(new Event("resize"));
    });
  }

  window.setStudioNav = function (nav) {
    const next = nav === "top" ? "top" : "side";
    try { localStorage.setItem(NAV_KEY, next); } catch (_) { typeof __swallow === "function" && __swallow("studio_shell.js:setStudioNav", _); }
    if (isStudio()) applyNav(next, false);
    document.querySelectorAll(".st-nav-seg [data-nav]").forEach((el) => {
      el.classList.toggle("st-on", el.getAttribute("data-nav") === next);
    });
  };
  window.getStudioNav = getNav;

  /* ---------- 创作向导：步骤条 ---------- */
  function decorateStepper() {
    document.querySelectorAll("#wizStepper .wiz-step-pill").forEach((pill) => {
      if (pill.querySelector(".st-step-num")) return;
      const orig = pill.textContent;
      const label = orig.replace(/^[\s①-⑳\d.、]+/, "").trim();
      pill.setAttribute("data-st-orig", orig);
      pill.textContent = "";
      const num = document.createElement("span");
      num.className = "st-step-num";
      num.textContent = pill.dataset.step || "";
      const txt = document.createElement("span");
      txt.textContent = label;
      pill.append(num, txt);
    });
  }

  function restoreStepper() {
    document.querySelectorAll("#wizStepper .wiz-step-pill[data-st-orig]").forEach((pill) => {
      pill.textContent = pill.getAttribute("data-st-orig");
      pill.removeAttribute("data-st-orig");
    });
  }

  /* ---------- 创作向导：Emoji 包裹（只加 span，不删字） ---------- */
  const EMO_SCOPE = [
    ".btn", ".wizard-stage-tag", ".wiz2-fb-pill", ".wiz2-btn", ".sr-tab-btn", ".wiz-s3-viewtab",
    "#wizFooterHint", ".wiz-final-fb-badge", ".wiz-final-act-btn", ".fs-scene-pill", ".fs-seg-status",
    ".fs-col-head", ".fs-video-empty", ".wizard-guide-box", ".wizard-dropzone", ".wizard-img-tile > div",
    "#wizStep3RightCard > div",
  ].join(",");

  // 商业级无 Emoji 护栏：覆盖全应用所有可见 UI 区域（跳过用户输入控件）
  const EXTRA_SCOPES = [".topbar", ".toast-stack", "#tab-h3 .right-inspector", "#tab-h3 .h3-sticky-header", "#tab-h3 .sidebar-sticky-header", "#tab-h3 #segmentsList", "#tab-h3 #globalProgressDock", "#csEmptyGuide", "#tab-tools", "#tab-accounts", "#tab-settings", "#tab-storyboard .fs-topbar", "#tab-storyboard .cs-topbar", "#tab-storyboard .cs-inspector", "#tab-storyboard .cs-viewport", "#tab-storyboard .ms-composer", "body > .modal-backdrop", "body > [class*='modal']:not(script)", "body > [class*='overlay']"];

  // 下拉选项 / 输入框占位里的 Emoji（老版残留）：Studio 下去掉，切回其它主题时还原
  function stripEmojiAttrs(scope) {
    scope.querySelectorAll("option").forEach((o) => {
      const t = o.textContent;
      EMOJI_RE.lastIndex = 0;
      if (!t || !EMOJI_RE.test(t)) return;
      EMOJI_RE.lastIndex = 0;
      const clean = t.replace(EMOJI_RE, "").trim();
      if (!clean) return;
      if (!o.hasAttribute("data-st-orig")) o.setAttribute("data-st-orig", t);
      o.textContent = clean;
    });
    scope.querySelectorAll("input[placeholder], textarea[placeholder]").forEach((el) => {
      const t = el.getAttribute("placeholder");
      EMOJI_RE.lastIndex = 0;
      if (!t || !EMOJI_RE.test(t)) return;
      EMOJI_RE.lastIndex = 0;
      const clean = t.replace(EMOJI_RE, "").trim();
      if (!clean) return;
      if (!el.hasAttribute("data-st-ph")) el.setAttribute("data-st-ph", t);
      el.setAttribute("placeholder", clean);
    });
  }
  function restoreEmojiAttrs() {
    document.querySelectorAll("option[data-st-orig]").forEach((o) => {
      o.textContent = o.getAttribute("data-st-orig");
      o.removeAttribute("data-st-orig");
    });
    document.querySelectorAll("[data-st-ph]").forEach((el) => {
      el.setAttribute("placeholder", el.getAttribute("data-st-ph"));
      el.removeAttribute("data-st-ph");
    });
  }

  function wrapEmojiIn(el) {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        if (!n.nodeValue || !EMOJI_RE.test(n.nodeValue)) return NodeFilter.FILTER_REJECT;
        EMOJI_RE.lastIndex = 0;
        const p = n.parentElement;
        // 纯 Emoji 按钮（没有别的文字和图标）保留，不然按钮会变空
        const host = p && (p.closest("button, a, [role='button'], label") || p);
        if (host && !host.querySelector("svg, img") && (host.textContent || "").replace(EMOJI_RE, "").trim() === "" && !p.closest(".wizard-guide-box, .wizard-dropzone")) { EMOJI_RE.lastIndex = 0; return NodeFilter.FILTER_REJECT; }
        EMOJI_RE.lastIndex = 0;
        if (!p || p.classList.contains("st-emo") || p.id === "btnVpMute" || p.id === "vpCenterPlayOverlay" || p.closest("textarea, input, code, pre, [contenteditable='true'], .sr-wrap, #btnVpMute, #vpCenterPlayOverlay")) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    for (const node of nodes) {
      const s = node.nodeValue;
      const parent = node.parentElement;
      // 整个元素只有一个大 Emoji（空状态插画）→ 换成主题图标
      if (parent && parent.childNodes.length === 1 && s.replace(EMOJI_RE, "").trim() === "" &&
          parent.parentElement && parent.parentElement.matches(".wizard-guide-box, .wizard-dropzone")) {
        parent.classList.add("st-emo-solo");
        EMOJI_RE.lastIndex = 0;
        continue;
      }
      const frag = document.createDocumentFragment();
      let last = 0;
      EMOJI_RE.lastIndex = 0;
      let m;
      while ((m = EMOJI_RE.exec(s))) {
        if (m.index > last) frag.append(s.slice(last, m.index));
        const sp = document.createElement("span");
        sp.className = "st-emo";
        sp.textContent = m[0];
        frag.append(sp);
        last = m.index + m[0].length;
      }
      if (last < s.length) frag.append(s.slice(last));
      node.replaceWith(frag);
    }
  }

  let canvasDebounceTimer = 0;
  let canvasFullPending = false;
  const pendingEmojiRoots = new Set();
  let isProcessingCanvas = false;

  function processCanvas() {
    rafId = 0;
    canvasDebounceTimer = 0;
    if (isProcessingCanvas) return;
    isProcessingCanvas = true;
    try {
      const activePane = document.querySelector(".tab-pane.active");
      if (canvasFullPending || pendingEmojiRoots.size === 0) {
        canvasFullPending = false;
        pendingEmojiRoots.clear();
        const pane = document.getElementById("tab-canvas");
        if (pane && pane === activePane) {
          if (active) decorateStepper();
          pane.querySelectorAll(EMO_SCOPE).forEach(wrapEmojiIn);
          stripEmojiAttrs(pane);
        }
        // 处理顶栏、弹窗及当前激活页签（无论 classic 还是 studio 均统一去 Emoji）
        EXTRA_SCOPES.forEach((sel) => document.querySelectorAll(sel).forEach((el) => {
          const p = el.closest(".tab-pane");
          if (p && p !== activePane) return;
          wrapEmojiIn(el);
          stripEmojiAttrs(el);
        }));
      } else {
        const roots = [...pendingEmojiRoots];
        pendingEmojiRoots.clear();
        for (const el of roots) {
          if (!el || !el.isConnected) continue;
          const p = el.closest && el.closest(".tab-pane");
          if (p && p !== activePane) continue;
          wrapEmojiIn(el);
          stripEmojiAttrs(el);
        }
        if (active && activePane && activePane.id === "tab-canvas") decorateStepper();
      }
    } finally {
      isProcessingCanvas = false;
    }
  }

  function scheduleCanvas(muts) {
    if (isProcessingCanvas) return;
    if (Array.isArray(muts)) {
      let hasUseful = false;
      for (const m of muts) {
        if (m.type === "childList" && m.addedNodes && m.addedNodes.length) {
          for (const n of m.addedNodes) {
            if (n.nodeType === 1 && !n.classList.contains("st-emo")) {
              pendingEmojiRoots.add(n);
              hasUseful = true;
            }
          }
        }
      }
      if (!hasUseful) return;
      if (pendingEmojiRoots.size > 40) {
        pendingEmojiRoots.clear();
        canvasFullPending = true;
      }
    } else {
      canvasFullPending = true;
    }
    if (canvasDebounceTimer) return;
    canvasDebounceTimer = setTimeout(() => {
      canvasDebounceTimer = 0;
      if (!rafId) rafId = requestAnimationFrame(processCanvas);
    }, 120);
  }

  /* ======================================================================
     自定义配色（最多 2 个存档位）
     - 存档：localStorage h3_studio_custom_themes = [slot0|null, slot1|null]
     - 当前：localStorage h3_studio_custom_active = "0" | "1" | ""
     - 计算好的变量另存 h3_studio_custom_vars，启动时 index.html 头部直接套用，避免闪一下默认色
     ====================================================================== */
  const CT_KEY = "h3_studio_custom_themes";
  const CT_ACTIVE = "h3_studio_custom_active";
  const CT_VARS = "h3_studio_custom_vars";
  const CT_VAR_NAMES = ["--st-bg", "--st-rail", "--st-side", "--st-surface", "--st-surface-2", "--st-elev", "--st-deck-2", "--st-deck-3", "--st-thumb-bg",
    "--st-accent", "--st-accent-raw", "--st-on-accent", "--st-r-xs", "--st-r-sm", "--st-r-md", "--st-r-lg", "--st-r-xl"];
  const ACCENT_PRESETS = ["#0A84FF", "#5E5CE6", "#BF5AF2", "#FF375F", "#FF9F0A", "#E2AD13", "#30D158", "#64D2FF"];
  const BG_PRESETS = {
    dark: [["石墨", "#101113"], ["冷灰", "#0E1116"], ["暖褐", "#14110E"], ["墨绿", "#0D1210"], ["深蓝", "#0B0F1A"], ["酒红", "#140D10"]],
    light: [["纯白", "#F6F6F7"], ["冷白", "#F2F5F9"], ["暖白", "#F7F4EE"], ["薄荷", "#F1F6F3"], ["雾蓝", "#EEF2F8"], ["樱粉", "#F8F1F3"]],
  };
  const RADIUS_SCALE = { s: 0.6, m: 1, l: 1.45 };

  const hexToRgb = (h) => {
    const m = String(h || "").replace("#", "").match(/^([0-9a-f]{6})$/i);
    if (!m) return [16, 17, 19];
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const rgbToHex = (r) => "#" + r.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("").toUpperCase();
  const mix = (a, b, t) => rgbToHex(hexToRgb(a).map((v, i) => v + (hexToRgb(b)[i] - v) * t));
  const lum = (h) => {
    const c = hexToRgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };

  function readThemes() {
    try {
      const a = JSON.parse(localStorage.getItem(CT_KEY) || "[]");
      return [a[0] || null, a[1] || null];
    } catch (_) { return [null, null]; }
  }
  function writeThemes(list) {
    try { localStorage.setItem(CT_KEY, JSON.stringify(list)); } catch (_) { typeof __swallow === "function" && __swallow("studio_shell.js:writeThemes", _); }
  }
  function activeSlot() {
    try { const v = localStorage.getItem(CT_ACTIVE); return v === "0" || v === "1" ? Number(v) : -1; } catch (_) { return -1; }
  }

  /* 由「明暗 + 背景 + 卡片 + 主色 + 圆角」推导出整套变量 */
  function deriveVars(t) {
    const dark = t.base !== "light";
    const bg = t.bg || (dark ? "#101113" : "#F6F6F7");
    const v = {};
    v["--st-bg"] = bg;
    if (dark) {
      const card = t.card || mix(bg, "#FFFFFF", 0.045);
      v["--st-rail"] = mix(bg, "#000000", 0.32);
      v["--st-side"] = mix(bg, "#FFFFFF", 0.018);
      v["--st-surface"] = card;
      v["--st-surface-2"] = mix(card, "#FFFFFF", 0.03);
      v["--st-elev"] = mix(card, "#FFFFFF", 0.06);
      v["--st-deck-2"] = mix(card, "#FFFFFF", 0.05);
      v["--st-deck-3"] = mix(card, "#FFFFFF", 0.015);
      v["--st-thumb-bg"] = mix(bg, "#000000", 0.4);
    } else {
      const card = t.card || mix(bg, "#FFFFFF", 0.9);
      v["--st-rail"] = mix(bg, "#000000", 0.045);
      v["--st-side"] = mix(bg, "#000000", 0.022);
      v["--st-surface"] = card;
      v["--st-surface-2"] = mix(card, bg, 0.45);
      v["--st-elev"] = card;
      v["--st-deck-2"] = mix(card, bg, 0.5);
      v["--st-deck-3"] = mix(card, bg, 0.85);
      v["--st-thumb-bg"] = mix(bg, "#000000", 0.06);
    }
    const acc = t.accent || "#0A84FF";
    v["--st-accent-raw"] = acc;
    v["--st-accent"] = acc;
    v["--st-on-accent"] = lum(acc) > 0.45 ? "#111111" : "#FFFFFF";
    const k = RADIUS_SCALE[t.radius] || 1;
    [["--st-r-xs", 5], ["--st-r-sm", 7], ["--st-r-md", 9], ["--st-r-lg", 12], ["--st-r-xl", 16]].forEach(([n, px]) => { v[n] = Math.round(px * k) + "px"; });
    return v;
  }

  let ctInternalThemeChange = false;
  function setBase(base) {
    const wantWhite = base === "light";
    const isWhite = root.getAttribute("data-pro-white") === "1";
    if (wantWhite === isWhite) return;
    ctInternalThemeChange = true;
    if (wantWhite) root.setAttribute("data-pro-white", "1");
    else root.removeAttribute("data-pro-white");
    try { localStorage.setItem("h3_sandbox_pro_white", wantWhite ? "1" : "0"); } catch (_) { typeof __swallow === "function" && __swallow("studio_shell.js:setBase", _); }
    const txt = document.getElementById("proWhiteToggleTxt");
    if (txt) txt.textContent = wantWhite ? "🌙 钛黑" : "☀ 纯白";
    setTimeout(() => { ctInternalThemeChange = false; }, 0);
  }

  function applyVars(vars) {
    CT_VAR_NAMES.forEach((n) => root.style.removeProperty(n));
    if (!vars) return;
    Object.keys(vars).forEach((n) => root.style.setProperty(n, vars[n]));
  }

  function applyTheme(t, persistSlot) {
    if (!t) {
      applyVars(null);
      root.removeAttribute("data-st-custom");
      try { localStorage.setItem(CT_ACTIVE, ""); localStorage.removeItem(CT_VARS); } catch (_) { typeof __swallow === "function" && __swallow("studio_shell.js:applyTheme", _); }
      renderCustomPanel();
      return;
    }
    setBase(t.base);
    const vars = deriveVars(t);
    applyVars(vars);
    root.setAttribute("data-st-custom", "1");
    if (persistSlot !== undefined) {
      try {
        localStorage.setItem(CT_ACTIVE, String(persistSlot));
        localStorage.setItem(CT_VARS, JSON.stringify({ base: t.base, vars }));
      } catch (_) { typeof __swallow === "function" && __swallow("studio_shell.js:applyTheme", _); }
    }
    renderCustomPanel();
  }

  window.applyStudioCustomSlot = function (slot) {
    if (slot < 0) { applyTheme(null); toast("已恢复：跟随收藏配色"); return; }
    const t = readThemes()[slot];
    if (!t) { openCustomEditor(slot); return; }
    applyTheme(t, slot);
    toast("已切换到自定义配色：" + t.name);
  };

  function toast(msg) {
    if (typeof window.showToast === "function") window.showToast(msg, "success");
  }

  /* 用户点了别的配色 / 纯白钛黑开关 → 退出自定义配色 */
  function exitCustomByUser() {
    if (ctInternalThemeChange || activeSlot() < 0 || editorState) return;
    applyVars(null);
    root.removeAttribute("data-st-custom");
    try { localStorage.setItem(CT_ACTIVE, ""); localStorage.removeItem(CT_VARS); } catch (_) { typeof __swallow === "function" && __swallow("studio_shell.js:exitCustomByUser", _); }
    renderCustomPanel();
  }
  document.addEventListener("click", (e) => {
    if (!isStudio()) return;
    if (e.target.closest("#btnProWhiteToggle, #btnQuickTheme, [id^='themeCard-']")) setTimeout(exitCustomByUser, 0);
  }, true);

  /* ---------- 设置页面板 ---------- */
  function swatchHtml(t) {
    const v = deriveVars(t);
    return `<span class="st-ct-swatch" style="background:${v["--st-bg"]};border-radius:${v["--st-r-md"]}">
      <i style="background:${v["--st-rail"]}"></i>
      <b style="background:${v["--st-surface"]};border-radius:${v["--st-r-xs"]}"><em style="background:${v["--st-accent"]}"></em></b>
    </span>`;
  }

  function renderCustomPanel() {
    const host = document.getElementById("uiShellSelectorWrap");
    if (!host) return;
    let panel = document.getElementById("stCustomPanel");
    if (!panel) {
      panel = document.createElement("div");
      panel.id = "stCustomPanel";
      panel.className = "st-ct-panel";
      host.insertAdjacentElement("afterend", panel);
    }
    const list = readThemes();
    const act = activeSlot();
    const cards = [
      `<button type="button" class="st-ct-card ${act < 0 ? "is-active" : ""}" data-slot="-1">
        <span class="st-ct-swatch is-follow"><i></i><b><em></em></b></span>
        <span class="st-ct-name">跟随收藏配色</span>
        <span class="st-ct-sub">配色按钮在收藏主题之间轮换</span>
      </button>`,
    ];
    list.forEach((t, i) => {
      if (!t) {
        cards.push(`<button type="button" class="st-ct-card is-empty" data-slot="${i}">
          <span class="st-ct-plus">＋</span>
          <span class="st-ct-name">新建配色</span>
          <span class="st-ct-sub">存档 ${i + 1} · 空</span>
        </button>`);
      } else {
        cards.push(`<div class="st-ct-card ${act === i ? "is-active" : ""}" data-slot="${i}" role="button" tabindex="0">
          ${swatchHtml(t)}
          <span class="st-ct-name">${escapeText(t.name)}</span>
          <span class="st-ct-sub">存档 ${i + 1} · ${t.base === "light" ? "浅色" : "深色"}</span>
          <span class="st-ct-acts">
            <button type="button" class="st-ct-mini" data-edit="${i}" title="编辑">编辑</button>
            <button type="button" class="st-ct-mini is-del" data-del="${i}" title="删除这个存档">删除</button>
          </span>
        </div>`);
      }
    });
    panel.innerHTML = `
      <div class="st-ct-head">
        <span class="st-ct-title">自定义配色</span>
        <span class="st-ct-hint">自己调底色、卡片色和主色，最多存 2 套</span>
      </div>
      <div class="st-ct-grid">${cards.join("")}</div>`;
  }

  function escapeText(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  document.addEventListener("click", (e) => {
    const panel = e.target.closest("#stCustomPanel");
    if (!panel) return;
    const ed = e.target.closest("[data-edit]");
    const del = e.target.closest("[data-del]");
    if (ed) { e.stopPropagation(); openCustomEditor(Number(ed.dataset.edit)); return; }
    if (del) {
      e.stopPropagation();
      const i = Number(del.dataset.del);
      if (del.dataset.armed !== "1") {
        del.dataset.armed = "1";
        del.textContent = "确认删除";
        setTimeout(() => { if (del.isConnected) { del.dataset.armed = ""; del.textContent = "删除"; } }, 2600);
        return;
      }
      const list = readThemes();
      list[i] = null;
      writeThemes(list);
      if (activeSlot() === i) applyTheme(null);
      else renderCustomPanel();
      toast("已删除存档 " + (i + 1));
      return;
    }
    const card = e.target.closest(".st-ct-card");
    if (card) window.applyStudioCustomSlot(Number(card.dataset.slot));
  });

  /* ---------- 编辑面板（浮动，不遮挡，边调边看整个界面） ---------- */
  let editorState = null;

  function openCustomEditor(slot) {
    closeCustomEditor(false);
    const list = readThemes();
    const curDark = root.getAttribute("data-pro-white") !== "1";
    const existing = list[slot];
    const t = existing ? { ...existing } : {
      name: "我的配色 " + (slot + 1),
      base: curDark ? "dark" : "light",
      accent: "#0A84FF",
      bg: curDark ? BG_PRESETS.dark[0][1] : BG_PRESETS.light[0][1],
      card: "",
      radius: "m",
    };
    editorState = {
      slot,
      t,
      prev: {
        vars: CT_VAR_NAMES.reduce((o, n) => { const v = root.style.getPropertyValue(n); if (v) o[n] = v; return o; }, {}),
        white: root.getAttribute("data-pro-white") === "1",
        custom: root.getAttribute("data-st-custom"),
      },
    };
    const el = document.createElement("div");
    el.id = "stCtEditor";
    el.className = "st-ct-editor";
    document.body.appendChild(el);
    renderEditor();
    preview();
    requestAnimationFrame(() => el.classList.add("is-open"));
  }

  function closeCustomEditor(restore) {
    const el = document.getElementById("stCtEditor");
    if (restore && editorState) {
      const p = editorState.prev;
      setBase(p.white ? "light" : "dark");
      applyVars(Object.keys(p.vars).length ? p.vars : null);
      if (p.custom) root.setAttribute("data-st-custom", p.custom);
      else root.removeAttribute("data-st-custom");
    }
    editorState = null;
    if (el) {
      el.classList.remove("is-open");
      setTimeout(() => el.remove(), 260);
    }
  }

  function preview() {
    if (!editorState) return;
    setBase(editorState.t.base);
    applyVars(deriveVars(editorState.t));
    root.setAttribute("data-st-custom", "1");
  }

  function colorRow(label, key, presets, allowAuto) {
    const t = editorState.t;
    const val = t[key] || "";
    const sw = presets.map(([nm, c]) => `<button type="button" class="st-ct-dot ${val.toUpperCase() === c.toUpperCase() ? "is-on" : ""}" data-set="${key}" data-val="${c}" title="${nm}" style="background:${c}"></button>`).join("");
    const auto = allowAuto ? `<button type="button" class="st-ct-auto ${!val ? "is-on" : ""}" data-set="${key}" data-val="">自动</button>` : "";
    const shown = val || (key === "card" ? deriveVars(t)["--st-surface"] : "#000000");
    return `<div class="st-ct-row">
      <div class="st-ct-label">${label}</div>
      <div class="st-ct-dots">${auto}${sw}
        <label class="st-ct-pick" title="自选颜色"><input type="color" data-pick="${key}" value="${shown.length === 7 ? shown : "#000000"}" /><span>自选</span></label>
      </div>
    </div>`;
  }

  function renderEditor() {
    const el = document.getElementById("stCtEditor");
    if (!el || !editorState) return;
    const t = editorState.t;
    const bgList = BG_PRESETS[t.base === "light" ? "light" : "dark"];
    const cardList = t.base === "light"
      ? [["白", "#FFFFFF"], ["象牙", "#FFFDF8"], ["浅灰", "#FAFAFB"]]
      : [["石墨", "#18191B"], ["深灰", "#1E1F22"], ["炭黑", "#141416"]];
    el.innerHTML = `
      <div class="st-ct-ed-head">
        <div>
          <div class="st-ct-ed-title">${readThemes()[editorState.slot] ? "编辑配色" : "新建配色"}</div>
          <div class="st-ct-ed-sub">存档 ${editorState.slot + 1} · 改动实时预览</div>
        </div>
        <button type="button" class="st-ct-x" data-close="1" title="取消">✕</button>
      </div>
      <div class="st-ct-ed-body">
        <div class="st-ct-row">
          <div class="st-ct-label">名称</div>
          <input type="text" class="input-box st-ct-name-in" maxlength="12" value="${escapeText(t.name)}" />
        </div>
        <div class="st-ct-row">
          <div class="st-ct-label">明暗</div>
          <div class="st-ct-seg">
            <button type="button" data-base="dark" class="${t.base !== "light" ? "is-on" : ""}">深色</button>
            <button type="button" data-base="light" class="${t.base === "light" ? "is-on" : ""}">浅色</button>
          </div>
        </div>
        ${colorRow("主色", "accent", ACCENT_PRESETS.map((c) => ["", c]), false)}
        ${colorRow("背景", "bg", bgList, false)}
        ${colorRow("卡片", "card", cardList, true)}
        <div class="st-ct-row">
          <div class="st-ct-label">圆角</div>
          <div class="st-ct-seg">
            <button type="button" data-radius="s" class="${t.radius === "s" ? "is-on" : ""}">小</button>
            <button type="button" data-radius="m" class="${!t.radius || t.radius === "m" ? "is-on" : ""}">中</button>
            <button type="button" data-radius="l" class="${t.radius === "l" ? "is-on" : ""}">大</button>
          </div>
        </div>
      </div>
      <div class="st-ct-ed-foot">
        <button type="button" class="btn" data-close="1">取消</button>
        <button type="button" class="btn btn-primary" data-save="1">保存到存档 ${editorState.slot + 1}</button>
      </div>`;
  }

  document.addEventListener("click", (e) => {
    const el = e.target.closest("#stCtEditor");
    if (!el || !editorState) return;
    const t = editorState.t;
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.close) { closeCustomEditor(true); return; }
    if (b.dataset.save) {
      const nameIn = el.querySelector(".st-ct-name-in");
      t.name = (nameIn && nameIn.value.trim()) || "我的配色 " + (editorState.slot + 1);
      const list = readThemes();
      const slot = editorState.slot;
      list[slot] = { ...t };
      writeThemes(list);
      editorState = null;
      applyTheme(list[slot], slot);
      const ed = document.getElementById("stCtEditor");
      if (ed) { ed.classList.remove("is-open"); setTimeout(() => ed.remove(), 260); }
      toast("已保存并启用：" + list[slot].name);
      return;
    }
    if (b.dataset.base) {
      if (t.base !== b.dataset.base) {
        t.base = b.dataset.base;
        t.bg = BG_PRESETS[t.base][0][1];
        t.card = "";
      }
    } else if (b.dataset.radius) {
      t.radius = b.dataset.radius;
    } else if (b.dataset.set) {
      t[b.dataset.set] = b.dataset.val;
    } else return;
    const nameIn = el.querySelector(".st-ct-name-in");
    if (nameIn) t.name = nameIn.value;
    renderEditor();
    preview();
  });

  document.addEventListener("input", (e) => {
    const inp = e.target.closest("#stCtEditor input[type=color]");
    if (!inp || !editorState) return;
    editorState.t[inp.dataset.pick] = inp.value.toUpperCase();
    preview();
  });
  document.addEventListener("change", (e) => {
    if (e.target.closest("#stCtEditor input[type=color]") && editorState) {
      const nameIn = document.querySelector("#stCtEditor .st-ct-name-in");
      if (nameIn) editorState.t.name = nameIn.value;
      renderEditor();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && editorState) closeCustomEditor(true);
  });

  /* 启动时：恢复上次启用的自定义配色 */
  function restoreCustomOnBoot() {
    const slot = activeSlot();
    if (slot < 0) return;
    const t = readThemes()[slot];
    if (!t) { try { localStorage.setItem(CT_ACTIVE, ""); } catch (_) { typeof __swallow === "function" && __swallow("studio_shell.js:restoreCustomOnBoot", _); } return; }
    ctInternalThemeChange = true;
    applyTheme(t, slot);
    setTimeout(() => { ctInternalThemeChange = false; }, 0);
  }

  /* ---------- 小工具：旧版 tools.js 布局会把面板抢回旧的 #tkWidgetBoard，导致新桌面空出一大块 ----------
     本主题下以「自由小组件桌面」为准：把面板放回它在新桌面里的格子，旧工具条与旧桌面由 CSS 隐藏 */
  const TK_PANEL_MAP = { memo: "w_memo", cleanup: "w_cleanup", analytics: "w_analytics" };
  let tkObserver = null;
  function rehomeToolkitPanels() {
    if (!active) return;
    const board = document.getElementById("proFreeGridBoard");
    if (!board) return;
    Object.keys(TK_PANEL_MAP).forEach((wid) => {
      const panel = document.querySelector(`#tab-tools [data-tk-widget="${wid}"]`);
      const slot = board.querySelector(`.pro-fg-item[data-wid="${TK_PANEL_MAP[wid]}"] .pro-fg-panel-slot`);
      if (panel && slot && panel.parentElement !== slot) slot.appendChild(panel);
    });
  }
  function watchToolkit() {
    const old = document.getElementById("tkWidgetBoard");
    if (!old || tkObserver) return;
    tkObserver = new MutationObserver(() => requestAnimationFrame(rehomeToolkitPanels));
    tkObserver.observe(old, { childList: true });
    rehomeToolkitPanels();
  }

  /* ---------- 启停 ---------- */
  /* ---------- 浅色系收藏配色（暖灰 / 青瓷 / 浅色）走浅色细节样式 ---------- */
  const LIGHT_PALETTES = ["light", "morandi-stone", "morandi-celadon"];
  function syncLightPalette() {
    const want =
      isStudio() &&
      root.getAttribute("data-pro-white") !== "1" &&
      !root.hasAttribute("data-st-custom") &&
      LIGHT_PALETTES.includes(root.getAttribute("data-theme") || "");
    if (want) {
      if (root.getAttribute("data-st-light") !== "1") root.setAttribute("data-st-light", "1");
    } else if (root.hasAttribute("data-st-light")) {
      root.removeAttribute("data-st-light");
    }
  }
  new MutationObserver(syncLightPalette).observe(root, {
    attributes: true,
    attributeFilter: ["data-theme", "data-pro-white", "data-st-custom", "data-ui-shell"],
  });

  function activate() {
    if (active) return;
    active = true;
    applyNav(getNav(), false);
    labelNavTabs();
    ensureRailIndicator();
    ensureLayoutButton();
    syncModeToggle();
    processCanvas();
    restoreCustomOnBoot();
    syncLightPalette();
    renderCustomPanel();
    watchToolkit();
    setTimeout(rehomeToolkitPanels, 400);

    const pane = document.getElementById("tab-canvas");
    canvasObserver = new MutationObserver(scheduleCanvas);
    if (pane) canvasObserver.observe(pane, { childList: true, subtree: true });
    ensureGlobalEmojiHooks();
    const nav = document.getElementById("navTabsContainer");
    if (nav) {
      navObserver = new MutationObserver((recs) => {
        if (recs.some((r) => r.target.classList && r.target.classList.contains("nav-tab"))) { syncRailIndicator(false); scheduleCanvas(); }
      });
      navObserver.observe(nav, { attributes: true, attributeFilter: ["class"], subtree: true });
    }
    const mode = document.getElementById("btnModeToggle");
    if (mode) {
      modeObserver = new MutationObserver(syncModeToggle);
      modeObserver.observe(mode, { childList: true, subtree: true, characterData: true });
    }
    window.addEventListener("resize", onResize);
    setTimeout(() => syncRailIndicator(true), 60);
  }

  function deactivate() {
    if (!active) return;
    active = false;
    root.removeAttribute("data-studio-nav");
    [canvasObserver, navObserver, modeObserver, tkObserver].forEach((o) => o && o.disconnect());
    canvasObserver = navObserver = modeObserver = tkObserver = null;
    window.removeEventListener("resize", onResize);
    restoreStepper();
    closeCustomEditor(true);
    requestAnimationFrame(refreshTopPill);
  }

  function onResize() {
    if (root.getAttribute("data-studio-nav") === "side") syncRailIndicator(true);
  }

  function ensureGlobalEmojiHooks() {
    if (clickHooked) return;
    clickHooked = true;
    new MutationObserver(scheduleCanvas).observe(document.body, { childList: true });
    const sbPane = document.getElementById("tab-storyboard");
    if (sbPane) new MutationObserver(scheduleCanvas).observe(sbPane, { childList: true, subtree: true });
    const h3Pane = document.getElementById("tab-h3");
    if (h3Pane) new MutationObserver(scheduleCanvas).observe(h3Pane, { childList: true, subtree: true });
    const accPane = document.getElementById("tab-accounts");
    if (accPane) new MutationObserver(scheduleCanvas).observe(accPane, { childList: true, subtree: true });
  }

  function sync() {
    ensureGlobalEmojiHooks();
    renderCustomPanel();
    if (isStudio()) activate();
    else {
      deactivate();
      restoreCustomOnBoot();
      scheduleCanvas();
    }
  }

  new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ["data-ui-shell"] });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", sync, { once: true });
  else sync();
  window.setStudioNav && document.querySelectorAll(".st-nav-seg [data-nav]").forEach((el) => {
    el.classList.toggle("st-on", el.getAttribute("data-nav") === getNav());
  });
})();
