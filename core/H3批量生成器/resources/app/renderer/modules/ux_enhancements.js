/* [UX 26.11.07 第一步] 只读 STATE 做界面防呆，不改任何后台逻辑 */
(function () {
  const RUN_ST = ["上传图片", "上传音频", "提交中", "生成中", "下载中"];
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { typeof __swallow === "function" && __swallow("ux_enhancements.js:lsSet", e); } };
  const esc = (x) => String(x == null ? "" : x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function goTab(t) {
    const b = document.querySelector('.nav-tab[data-tab="' + t + '"]');
    if (b && typeof switchTab === "function") switchTab(t, b);
  }
  window.uxGoTab = goTab;
  window.uxOpenPromptsFolder = function () {
    try { window.h3Studio && window.h3Studio.openPromptsFolder && window.h3Studio.openPromptsFolder(); } catch (e) { typeof __swallow === "function" && __swallow("ux_enhancements.js:uxOpenPromptsFolder", e); }
  };

  window.onRunPrimaryClick = function () {
    const b = document.getElementById("btnRunPrimary");
    if (!b) return;
    if (b.dataset.mode === "setup") {
      goTab("accounts");
      if (typeof showToast === "function") showToast("先在「账号算力池」登录网页坐席、添加 API Key，或点亮 Colab 通道并点击「Colab连接」", "info");
      return;
    }
    if (b.dataset.mode === "run" && typeof runUnfinished === "function") runUnfinished();
  };

  function applyWc(on) {
    document.body.classList.toggle("ux-hide-wc", !on);
    const sw = document.getElementById("uxWcSwitch");
    if (sw) sw.classList.toggle("checked", on);
  }
  window.uxToggleWorldClock = function () {
    const on = document.body.classList.contains("ux-hide-wc");
    applyWc(on);
    lsSet("h3ux_show_wc", on ? "1" : "0");
  };

  function applySegCardTint(on) {
    document.documentElement.setAttribute("data-seg-card-tint", on ? "on" : "off");
    document.body.classList.toggle("ux-clean-seg-cards", !on);
    const sw = document.getElementById("uxSegCardTintSwitch");
    if (sw) sw.classList.toggle("checked", on);
  }
  window.uxToggleSegCardTint = function () {
    const curOff = document.documentElement.getAttribute("data-seg-card-tint") === "off";
    const nextOn = curOff;
    applySegCardTint(nextOn);
    lsSet("h3ux_seg_card_tint", nextOn ? "1" : "0");
    if (typeof showToast === "function") {
      showToast(
        nextOn
          ? "已开启「片段整框变色」：卡片外框随过审/需修改状态变色"
          : "已关闭「片段整框变色」：卡片外框保持纯净原色，仅中间状态胶囊变色（保留选中高亮框）",
        "info"
      );
    }
  };

  window.uxScrollSettings = function (id, btn) {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    document.querySelectorAll(".ux-snav-btn").forEach((x) => x.classList.toggle("active", x === btn));
  };

  function isAccountReady(st) {
    const keys = (st.accounts || []).filter((a) => !a.disabled).length;
    const seats = (st.webSeats || []).length;
    const flows = (st.flowChromeAccounts || []).length;
    const ch = typeof parseDispatchChannels === "function" ? parseDispatchChannels(st.dispatchStrategy || "") : { colab: /colab/i.test(String(st.dispatchStrategy || "")) };
    const colabOn = Boolean(ch && ch.colab);
    return { ok: keys > 0 || seats > 0 || flows > 0 || colabOn || Boolean(st.demo), keys, seats, flows, colab: colabOn };
  }

  let lastGuideSig = "";
  function renderGuide(st, hasProj, acc) {
    const el = document.getElementById("h3EmptyGuide");
    if (!el) return;
    el.style.display = hasProj ? "none" : "flex";
    const fb = document.getElementById("h3FilterBar");
    if (fb) fb.style.display = hasProj ? "" : "none";
    const dock = document.getElementById("globalProgressDock");
    if (dock) dock.style.display = hasProj ? "" : "none";
    if (hasProj) return;
    const projCount = (st.projects || []).length;
    const s1 = acc.ok, s2 = projCount > 0;
    const sig = [s1, acc.keys, acc.seats, acc.flows, acc.colab, st.demo, projCount, st.promptFile || ""].join("|");
    if (sig === lastGuideSig) return;
    lastGuideSig = sig;
    const next = !s1 ? 1 : !s2 ? 2 : 3;
    const step = (n, done, title, desc, actions) => `
      <div class="ux-step ${done ? "is-done" : ""} ${next === n ? "is-next" : ""}">
        <div class="ux-step-title"><span class="ux-step-no">${done ? "✓" : n}</span><span>${title}</span></div>
        <div class="ux-step-desc">${desc}</div>
        <div class="ux-step-actions">${actions}</div>
      </div>`;
    const readyParts = [
      acc.seats ? `${acc.seats} 个网页坐席` : "",
      acc.keys ? `${acc.keys} 个 API Key` : "",
      acc.flows ? `${acc.flows} 个 Flow 账号` : "",
    ].filter(Boolean);
    const accDesc = s1
      ? (st.demo ? "当前是模拟测试模式（不扣费），可以直接试跑。" : acc.colab ? "已在账号算力池启用 Colab 算力通道。" : `已就绪：${readyParts.join("、")}。`)
      : "在「账号算力池」登录 RunningHub 网页坐席、粘贴 API Key，或点亮 Colab 通道并点击「Colab连接」一键开启网关连接。";
    const projDesc = s2
      ? `监听目录里已有 <strong>${projCount}</strong> 个剧本，都列在左侧「剧本库」。`
      : "AI 写好的 <code>_提示词.md</code> 会自动出现在左侧；同事发来的文件或文件夹，直接拖进窗口即可。";
    el.innerHTML = `
      <div class="ux-guide-head">
        <strong>开始使用：3 步跑出第一条视频</strong>
        <span>还没有选择剧目。按下面的顺序完成，已完成的步骤会显示绿色对勾。</span>
      </div>
      <div class="ux-guide-steps">
        ${step(1, s1, "配置生成账号", accDesc, `<button class="btn ${next === 1 ? "btn-primary" : ""}" onclick="uxGoTab('accounts')">去账号算力池</button>`)}
        ${step(2, s2, "准备提示词文件", projDesc, `<button class="btn ${next === 2 ? "btn-primary" : ""}" onclick="browseProjectFile()">选择文件</button><button class="btn" onclick="uxOpenPromptsFolder()">打开监听目录</button>`)}
        ${step(3, false, "选剧目并开跑", "在左侧「剧本库」点一个剧目，确认每段的参考图都显示出来，再点右上角「跑全部未完成」。", "")}
      </div>
      <div class="ux-guide-foot">想先熟悉操作？在 设置 → 外观与系统 打开「模拟测试（不扣费）」，全程本地模拟，不扣算力币。</div>`;
  }

  function setBtn(btn, { disabled, label, title, mode }) {
    if (!btn) return;
    btn.disabled = Boolean(disabled);
    if (title !== undefined) btn.title = title;
    if (mode !== undefined) btn.dataset.mode = mode;
    const txt = btn.querySelector("#btnRunPrimaryTxt") || btn.querySelector("span");
    if (txt && label !== undefined && txt.textContent !== label) txt.textContent = label;
  }

  function uxApply(st) {
    if (!st) return;
    const segs = st.segments || [];
    const hasProj = Boolean(st.promptFile) && segs.length > 0;
    const runCnt = segs.filter((s) => RUN_ST.includes(s.status)).length;
    const queuedCnt = segs.filter((s) => s.status === "排队中").length;
    const active = runCnt + queuedCnt > 0;
    const unfinished = segs.filter(isSegUnfinished).length;
    const acc = isAccountReady(st);

    renderGuide(st, hasProj, acc);

    // 主按钮状态
    const runBtn = document.getElementById("btnRunPrimary");
    if (!hasProj) setBtn(runBtn, { disabled: true, label: "跑全部未完成", title: "先在左侧「剧本库」选择剧目", mode: "none" });
    else if (!acc.ok) setBtn(runBtn, { disabled: false, label: "先配置生成账号", title: "还没有可用的生成账号，点击前往「账号算力池」", mode: "setup" });
    else if (unfinished === 0) setBtn(runBtn, { disabled: true, label: "全部完成 ✓", title: "本剧所有段都已生成", mode: "none" });
    else setBtn(runBtn, { disabled: false, label: `跑全部未完成（${unfinished}）`, title: `把 ${unfinished} 个未完成的段加入生成队列`, mode: "run" });
    const recBtn = document.getElementById("btnRecover");
    if (recBtn) recBtn.disabled = !hasProj;
    const stopBtn = document.getElementById("btnStopQueue");
    if (stopBtn) stopBtn.style.display = active ? "inline-flex" : "none";
    const stopNowBtn = document.getElementById("btnStopAllNow");
    if (stopNowBtn) stopNowBtn.style.display = active ? "inline-flex" : "none";

    // 顶栏状态胶囊
    const qTxt = document.getElementById("uxQueueTxt");
    const qDot = document.getElementById("uxQueueDot");
    if (qTxt) {
      qTxt.innerHTML = !hasProj ? "未选择剧目"
        : active ? `运行中 <strong>${runCnt}</strong> · 排队 <strong>${queuedCnt}</strong>`
        : unfinished > 0 && st.userPaused ? `⏸ 已手动暂停 · 未完成 <strong>${unfinished}</strong> 段`
        : unfinished > 0 ? `空闲 · 未完成 <strong>${unfinished}</strong> 段` : "空闲 · 全部完成";
    }
    if (qDot) qDot.className = "ux-dot " + (active ? "is-run" : hasProj ? "is-idle" : "");
    const keyCoins = (st.accounts || []).filter((a) => !a.disabled).map((a) => Number(a.coins)).filter((n) => isFinite(n) && n > 0);
    const seatCoins = (st.webSeats || []).map((s) => Number(s.coins)).filter((n) => isFinite(n) && n > 0);
    const coins = [...keyCoins, ...seatCoins];
    const balPill = document.getElementById("uxBalancePill");
    const balTxt = document.getElementById("uxBalanceTxt");
    if (balPill && balTxt) {
      if (coins.length) {
        balPill.style.display = "inline-flex";
        balTxt.innerHTML = `RH 余额 <strong>${Math.round(coins.reduce((a, b) => a + b, 0)).toLocaleString()}</strong> 币`;
      } else balPill.style.display = "none";
    }

    // 右侧监看台：选中段才可审片；没视频时只置灰“写反馈/过审”
    const seg = typeof SELECTED_SEG !== "undefined" && SELECTED_SEG ? segs.find((s) => s.name === SELECTED_SEG) : null;
    const hasVideo = Boolean(seg && (seg.versions || []).length > 0);
    const phTxt = document.getElementById("videoPlaceholderTxt");
    if (phTxt) {
      const html = !hasProj ? "请先在左侧选择剧目"
        : !seg ? "请在中间列表点选一段"
        : hasVideo ? "正在加载视频…"
        : `第 ${esc(seg.name)} 段还没有生成视频<br/><small style="opacity:0.75;">生成完成后可以在这里播放、过审和写反馈（快捷键 ↑↓ 切换段 / 空格播停 / P 过审）</small>`;
      if (phTxt.innerHTML !== html) phTxt.innerHTML = html;
    }
    const row = document.getElementById("uxFeedbackRow");
    const pass = document.getElementById("btnPassSeg");
    [row, pass].forEach((el) => {
      if (!el) return;
      el.classList.toggle("ux-disabled", !hasVideo);
      el.title = hasVideo ? (el === pass ? "标记当前段为【已过审】并自动跳到下一段 (快捷键 P)" : "") : "这段还没有视频，生成后才能过审和写反馈";
    });
    if (!seg) {
      const lbl = document.getElementById("inspReviewSegLabel");
      if (lbl) lbl.textContent = "当前段审片";
    }
  }
  window.uxApply = uxApply;

  if (typeof renderAll === "function") {
    const _origRenderAll = renderAll;
    renderAll = function () {
      const r = _origRenderAll.apply(this, arguments);
      try { uxApply(arguments[0]); } catch (e) { console.error("[ux]", e); }
      return r;
    };
  }

  function initUx() {
    applyWc(lsGet("h3ux_show_wc") !== "0");
    applySegCardTint(lsGet("h3ux_seg_card_tint") !== "0");
    const grid = document.getElementById("themeCardsGrid");
    if (grid && !document.getElementById("uxThemeMoreBtn")) {
      const total = grid.querySelectorAll(":scope > .theme-slot").length;
      const b = document.createElement("button");
      b.type = "button"; b.className = "btn ux-theme-more"; b.id = "uxThemeMoreBtn";
      const setLbl = () => { b.textContent = grid.classList.contains("ux-theme-collapsed") ? `展开更多配色（共 ${total} 套）` : "收起配色"; };
      b.onclick = () => { grid.classList.toggle("ux-theme-collapsed"); setLbl(); };
      setLbl();
      grid.insertAdjacentElement("afterend", b);
    }
    const pc = document.getElementById("settingsPageContainer");
    if (pc) {
      pc.addEventListener("scroll", () => {
        const ids = ["uxSecDirs", "uxSecRh", "flowSettingsSectionCard", "uxSecSound", "uxSecLook"];
        const top = pc.getBoundingClientRect().top + 90;
        let cur = ids[0];
        ids.forEach((id) => { const el = document.getElementById(id); if (el && el.offsetParent !== null && el.getBoundingClientRect().top <= top) cur = id; });
        if (pc.scrollTop + pc.clientHeight >= pc.scrollHeight - 4) {
          const vis = ids.filter((id) => { const el = document.getElementById(id); return el && el.offsetParent !== null; });
          if (vis.length) cur = vis[vis.length - 1];
        }
        document.querySelectorAll(".ux-snav-btn").forEach((x) => x.classList.toggle("active", x.dataset.target === cur));
      }, { passive: true });
    }
    try { if (typeof STATE !== "undefined" && STATE) uxApply(STATE); } catch (e) { typeof __swallow === "function" && __swallow("ux_enhancements.js:initUx", e); }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initUx);
  else initUx();
})();

/* [UX 26.11.07 第二轮] 弹窗退场动画 + 主题切换淡入淡出 */
(function () {
  const reduced = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } };
  // 1) 弹窗：原代码直接 style.display='none'。这里给每个弹窗的 style.display 加一层：
  //    读取时立刻返回新状态（不影响原有判断），实际隐藏推迟 0.22s 先播退场；关闭途中再次打开会立即取消退场。
  function enhance(el) {
    if (el.__uxModal) return;
    el.__uxModal = true;
    const st = el.style;
    let logical = st.getPropertyValue("display");
    let timer = null;
    try {
      Object.defineProperty(st, "display", {
        configurable: true,
        get() { return logical; },
        set(v) {
          v = String(v == null ? "" : v);
          logical = v;
          clearTimeout(timer);
          if (v === "none") {
            const real = st.getPropertyValue("display");
            if (!real || real === "none" || reduced()) { el.classList.remove("ux-closing"); st.setProperty("display", "none"); return; }
            el.classList.add("ux-closing");
            timer = setTimeout(() => { el.classList.remove("ux-closing"); st.setProperty("display", "none"); }, 220);
          } else {
            el.classList.remove("ux-closing");
            if (v) st.setProperty("display", v); else st.removeProperty("display");
          }
        },
      });
    } catch (e) { typeof __swallow === "function" && __swallow("ux_enhancements.js:enhance", e); }
  }
  const scan = (root) => { if (root && root.querySelectorAll) root.querySelectorAll(".modal-backdrop").forEach(enhance); if (root && root.classList && root.classList.contains("modal-backdrop")) enhance(root); };
  const boot = () => {
    scan(document);
    new MutationObserver((muts) => muts.forEach((m) => m.addedNodes.forEach(scan))).observe(document.body, { childList: true });
  };
  if (document.body) boot(); else document.addEventListener("DOMContentLoaded", boot);

  // 2) 切换主题时整屏柔和淡入淡出（浏览器支持 View Transitions 时）
  ["setAppTheme", "cycleAppTheme"].forEach((fn) => {
    const orig = window[fn];
    if (typeof orig !== "function") return;
    window[fn] = function () {
      const args = arguments, self = this;
      const ev = window.event;
      const userTriggered = Boolean(ev && /^(click|pointerup|mouseup|keydown|keyup|change|input)$/.test(ev.type));
      if (!document.startViewTransition || reduced() || !userTriggered) return orig.apply(self, args);
      let ret;
      const vt = document.startViewTransition(async () => { ret = await orig.apply(self, args); });
      [vt.ready, vt.finished, vt.updateCallbackDone].forEach((pr) => pr && pr.catch && pr.catch((_swallowErr) => typeof __swallow === "function" && __swallow("ux_enhancements.js:fn", _swallowErr)));
      return ret;
    };
  });

  // 3) 守门员徽章：main.cjs 在加载/改动提示词后后台跑 h3_compiler，结果放在 STATE.guard
  const escG = (x) => String(x == null ? "" : x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  function guardFor(st, name) {
    const g = st && st.guard && st.guard.bySeg;
    if (!g) return null;
    return g[name] || { errors: [], warnings: [] };
  }
  function paintGuard(st) {
    if (!st || !st.guard) { document.querySelectorAll(".ux-guard-badge").forEach((e) => e.remove()); return; }
    document.querySelectorAll(".seg-card[data-seg]").forEach((card) => {
      const name = card.getAttribute("data-seg");
      const host = card;
      if (!host) return;
      const r = guardFor(st, name);
      const e = r.errors.length, w = r.warnings.length;
      const cls = e ? "is-err" : w ? "is-warn" : "is-ok";
      const txt = e ? `✕ ${e}` : w ? `! ${w}` : "✓";
      const tip = e || w ? ["守门员检查：", ...r.errors.slice(0, 4), ...r.warnings.slice(0, 2)].join("\n") : "守门员检查通过";
      let b = host.querySelector(".ux-guard-badge");
      if (!b) { b = document.createElement("span"); b.className = "ux-guard-badge"; host.appendChild(b); }
      if (b.dataset.sig !== cls + txt + tip) { b.dataset.sig = cls + txt + tip; b.className = "ux-guard-badge " + cls; b.textContent = txt; b.title = tip; }
    });
  }
  if (typeof renderAll === "function") {
    const _r2 = renderAll;
    renderAll = function () { const r = _r2.apply(this, arguments); try { paintGuard(arguments[0]); } catch (e) { console.error("[ux guard]", e); } return r; };
  }
  // 开跑前：有阻断错误的段先确认一次（不改变原有跑片逻辑）
  if (typeof window.onRunPrimaryClick === "function") {
    const _run = window.onRunPrimaryClick;
    window.onRunPrimaryClick = function () {
      const btn = document.getElementById("btnRunPrimary");
      const st = typeof STATE !== "undefined" ? STATE : null;
      if (btn && btn.dataset.mode === "run" && st && st.guard) {
        const bad = (st.segments || []).filter((s) => s.status !== "已完成" && (guardFor(st, s.name).errors || []).length > 0);
        if (bad.length) {
          const names = bad.slice(0, 8).map((s) => s.name).join("、") + (bad.length > 8 ? " 等" : "");
          const self = this;
          const args = arguments;
          openNonBlockingDialog({
            title: "守门员检查发现阻断问题",
            subtitle: `共 ${bad.length} 段存在阻断级错误`,
            message: `${names}\n\n建议先让 AI 按提示修好再跑。仍要全部提交吗？`,
            confirmText: "仍要全部提交",
            danger: true,
            onConfirm: () => _run.apply(self, args),
          });
          return;
        }
      }
      return _run.apply(this, arguments);
    };
  }
})();

/* [UX 26.11.07.3] 展开 / 收起统一做成连续动画：先让要消失的卡片淡出，再让容器高度平滑过渡；展开时容器长高、卡片依次浮现 */
(function () {
  const EASE = "cubic-bezier(0.32, 0.72, 0, 1)";
  const reduced = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } };
  const visible = (el) => el && el.offsetParent !== null && el.getClientRects().length > 0;

  function smoothResize(containers, mutate, opts) {
    opts = opts || {};
    containers = (containers || []).filter(Boolean);
    if (reduced() || !containers.length || !Element.prototype.animate) { mutate(); return; }
    const main = () => {
      const h0 = containers.map((el) => el.getBoundingClientRect().height);
      // 容器自身的 padding / gap 过渡会和高度动画叠加出“回弹”，动画期间先关掉
      const prevTr = containers.map((el) => el.style.transition);
      containers.forEach((el) => { el.style.transition = "none"; });
      mutate();
      setTimeout(() => containers.forEach((el, i) => { el.style.transition = prevTr[i]; }), 600);
      containers.forEach((el, i) => {
        const h1 = el.getBoundingClientRect().height;
        const d = Math.abs(h1 - h0[i]);
        if (d < 1) return;
        const prevClip = el.style.clipPath;
        el.style.clipPath = "inset(-40px -40px 0 -40px)";
        const a = el.animate([{ height: h0[i] + "px" }, { height: h1 + "px" }], { duration: Math.round(Math.min(560, 320 + d * 0.18)), easing: EASE });
        const done = () => { el.style.clipPath = prevClip; };
        a.onfinish = done; a.oncancel = done;
      });
      const ents = opts.enter ? opts.enter().filter(visible) : [];
      ents.forEach((c, i) => {
        c.animate([{ opacity: 0, transform: "translateY(-10px) scale(0.985)" }, { opacity: 1, transform: "none" }],
          { duration: 420, delay: Math.min(i * 26, 200), easing: EASE, fill: "backwards" });
      });
    };
    const exits = opts.exit ? opts.exit().filter(visible) : [];
    if (!exits.length) { main(); return; }
    const anims = exits.map((c, i) => c.animate([{ opacity: 1, transform: "none" }, { opacity: 0, transform: "translateY(-8px) scale(0.985)" }],
      { duration: 170, delay: Math.min((exits.length - 1 - i) * 12, 90), easing: "cubic-bezier(0.4, 0, 1, 1)", fill: "forwards" }));
    Promise.all(anims.map((a) => a.finished.catch((_swallowErr) => typeof __swallow === "function" && __swallow("ux_enhancements.js:smoothResize", _swallowErr)))).then(() => { main(); anims.forEach((a) => a.cancel()); });
  }
  window.uxSmoothResize = smoothResize;

  const restCards = (grp) => (grp ? [...grp.querySelectorAll(".acc-card")].slice(1) : []);
  function wrapDeck(singleName, allName, getSet, gridSel, idPrefix) {
    const single = window[singleName];
    if (typeof single === "function") {
      window[singleName] = function (gIdx, ev) {
        if (ev) ev.stopPropagation();
        let set = null; try { set = getSet(); } catch (e) { typeof __swallow === "function" && __swallow("ux_enhancements.js:singleName", e); }
        const grp = document.getElementById(idPrefix + gIdx);
        const expanding = set ? !set.has(gIdx) : true;
        smoothResize([grp], () => single.call(this, gIdx), expanding ? { enter: () => restCards(grp) } : { exit: () => restCards(grp) });
      };
    }
    const all = window[allName];
    if (typeof all === "function") {
      window[allName] = function () {
        let set = null; try { set = getSet(); } catch (e) { typeof __swallow === "function" && __swallow("ux_enhancements.js:allName", e); }
        if (!set) return all.apply(this, arguments);
        const groups = [...document.querySelectorAll(gridSel + " .acc-deck-group")];
        let expandedCount = 0;
        groups.forEach((_, idx) => { if (set.has(idx)) expandedCount += 1; });
        const expanding = expandedCount < groups.length;
        const affected = groups.filter((_, idx) => set.has(idx) !== expanding);
        smoothResize(affected, () => all.apply(this, arguments),
          expanding ? { enter: () => affected.flatMap(restCards) } : { exit: () => affected.flatMap(restCards) });
      };
    }
  }
  wrapDeck("toggleAccDeckGroup", "toggleAllAccDeckGroups", () => EXPANDED_ACC_GROUPS, "#accountsGrid", "accDeckGroup_");
  wrapDeck("toggleWebDeckGroup", "toggleAllWebDeckGroups", () => EXPANDED_WEB_GROUPS, "#webSeatsGrid", "webDeckGroup_");

  // 成片库 展开 / 收起
  if (typeof window.toggleToolkitGalleryCollapse === "function") {
    const orig = window.toggleToolkitGalleryCollapse;
    window.toggleToolkitGalleryCollapse = function () {
      const wrap = document.getElementById("tkGalleryBodyWrap");
      const collapsing = typeof TK_IS_COLLAPSED !== "undefined" ? !TK_IS_COLLAPSED : false;
      const rest = () => wrap ? [...wrap.querySelectorAll('.tk-drama-card:not([data-row-idx="0"]), .tk-list-row:not(:first-child)')] : [];
      smoothResize([wrap], () => orig.apply(this, arguments), collapsing ? { exit: rest } : { enter: rest });
    };
  }

  // 视图切换（卡片/列表、API/网页账号池、RH/FLOW 账本、初稿/定稿分镜）：整块内容柔和交叉淡化
  function vtWrap(name) {
    const o = window[name];
    if (typeof o !== "function") return;
    window[name] = function () {
      const args = arguments, self = this;
      // 只有用户亲手点击/按键切换时才做交叉淡化；程序内部每次重画也会调用这些函数（跑片时每秒好几次），
      // 若每次都开 View Transition，整页会一直被过渡层盖住 → 列表滚不动、按钮点不动
      const ev = window.event;
      const userTriggered = Boolean(ev && /^(click|pointerup|mouseup|keydown|keyup|change|input)$/.test(ev.type));
      if (!document.startViewTransition || reduced() || document.visibilityState !== "visible" || !userTriggered) return o.apply(self, args);
      let r;
      const vt = document.startViewTransition(() => { r = o.apply(self, args); return r && typeof r.then === "function" ? r.catch((_swallowErr) => typeof __swallow === "function" && __swallow("ux_enhancements.js:name", _swallowErr)) : undefined; });
      [vt.ready, vt.finished, vt.updateCallbackDone].forEach((pr) => pr && pr.catch && pr.catch((_swallowErr) => typeof __swallow === "function" && __swallow("ux_enhancements.js:name", _swallowErr)));
      return r;
    };
  }
  // [26.12.03] 账号平台切换(RH/FLOW/Dreamina)与子池切换本身已有丝滑滑块动效，不再套全屏 startViewTransition 快照层（避免半秒内吞掉快速连点）
  ["setToolkitViewMode"].forEach(vtWrap);
})();

/* [26.11.07.3] 液态动效：设置页配色展开像水柱、剧目侧栏融入边缘 */
(function () {
  const LIQ = "cubic-bezier(0.32, 0.72, 0, 1)";
  const css = getComputedStyle(document.documentElement);
  const SPRING = (css.getPropertyValue("--ease-liquid") || "").trim() || LIQ;
  const SPRING_SOFT = (css.getPropertyValue("--ease-liquid-soft") || "").trim() || LIQ;
  const reduced = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) { return false; } };
  const lsGet = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch (e) { typeof __swallow === "function" && __swallow("ux_enhancements.js:lsSet", e); } };

  // ---------- 5. 设置页「展开更多配色」：像水柱一样涌出 / 收回 ----------
  function themeSlots(grid) { return [...grid.querySelectorAll(":scope > .theme-slot")]; }
  function wireThemeMore() {
    const grid = document.getElementById("themeCardsGrid");
    const b = document.getElementById("uxThemeMoreBtn");
    if (!grid || !b || b.dataset.lgWired) return;
    b.dataset.lgWired = "1";
    const total = themeSlots(grid).length;
    const setLbl = () => { b.textContent = grid.classList.contains("ux-theme-collapsed") ? `展开更多配色（共 ${total} 套）` : "收起配色"; };
    setLbl();
    b.onclick = () => {
      const collapsing = !grid.classList.contains("ux-theme-collapsed");
      const before = new Set(themeSlots(grid).filter((s) => s.offsetParent !== null));
      if (reduced() || !Element.prototype.animate) { grid.classList.toggle("ux-theme-collapsed"); setLbl(); return; }
      if (collapsing) {
        grid.classList.add("ux-theme-collapsed");
        const stay = new Set(themeSlots(grid).filter((s) => s.offsetParent !== null));
        grid.classList.remove("ux-theme-collapsed");
        const leaving = [...before].filter((s) => !stay.has(s));
        const h0 = grid.getBoundingClientRect().height;
        const anims = leaving.map((s, i) => s.animate([
          { opacity: 1, transform: "none", filter: "blur(0)" },
          { opacity: 0.85, transform: "scale(0.92, 1.06)", filter: "blur(0)", offset: 0.35 },
          { opacity: 0, transform: "translateY(-14px) scale(0.35, 0.2)", filter: "blur(6px)" }
        ], { duration: 360, delay: (leaving.length - 1 - i) * 18, easing: "cubic-bezier(0.5, 0, 0.75, 0)", fill: "forwards" }));
        setTimeout(() => {
          grid.classList.add("ux-theme-collapsed"); setLbl();
          const h1 = grid.getBoundingClientRect().height;
          anims.forEach((a) => a.cancel());
          grid.animate([{ height: h0 + "px" }, { height: h1 + "px" }], { duration: 640, easing: SPRING_SOFT });
        }, Math.min(260, 120 + leaving.length * 12));
      } else {
        const h0 = grid.getBoundingClientRect().height;
        grid.classList.remove("ux-theme-collapsed"); setLbl();
        const h1 = grid.getBoundingClientRect().height;
        grid.style.overflow = "visible";
        grid.animate([{ height: h0 + "px" }, { height: h1 + "px" }], { duration: 680, easing: SPRING_SOFT });
        const entering = themeSlots(grid).filter((s) => !before.has(s));
        entering.forEach((s, i) => {
          const col = i % 4, row = Math.floor(i / 4);
          s.animate([
            { opacity: 0, transform: "translateY(-18px) scale(0.4, 0.18)", filter: "blur(6px)", transformOrigin: "50% 0%" },
            { opacity: 1, transform: "translateY(0) scale(0.94, 1.08)", filter: "blur(0)", transformOrigin: "50% 0%", offset: 0.45 },
            { opacity: 1, transform: "none", filter: "blur(0)", transformOrigin: "50% 0%" }
          ], { duration: 640, delay: row * 70 + col * 28, easing: SPRING, fill: "backwards" });
        });
      }
    };
  }

  // ---------- 6. 剧目侧栏：收起时融进左侧边缘，展开时从边缘流出 ----------
  let meniscus = null;
  function getMeniscus() {
    if (meniscus) return meniscus;
    meniscus = document.createElement("div"); meniscus.className = "lg-edge-meniscus";
    document.body.appendChild(meniscus);
    return meniscus;
  }
  if (typeof window.toggleSidebar === "function") {
    const origSide = window.toggleSidebar;
    let busy = false;
    window.toggleSidebar = function () {
      const grid = document.getElementById("h3LayoutGrid");
      const side = grid ? grid.querySelector(".sidebar-projects") : null;
      if (!grid || !side || reduced() || !Element.prototype.animate || busy) return origSide.apply(this, arguments);
      const collapsing = !grid.classList.contains("sidebar-collapsed");
      const r = side.getBoundingClientRect();
      const m = getMeniscus();
      m.style.top = (r.top + 10) + "px"; m.style.height = Math.max(80, r.height - 20) + "px";
      busy = true; setTimeout(() => { busy = false; }, 420);
      const absorbed = { transform: "translateX(-34px) scale(0.5, 0.94)", filter: "blur(10px)", opacity: 0, borderRadius: "0 48px 48px 0" };
      const normal = { transform: "none", filter: "blur(0)", opacity: 1, borderRadius: "0" };
      side.style.transformOrigin = "0% 50%";
      if (collapsing) {
        origSide.apply(this, arguments);
        side.animate([normal, { transform: "translateX(-6px) scale(0.86, 0.985)", filter: "blur(2px)", opacity: 0.9, borderRadius: "0 22px 22px 0", offset: 0.4 }, absorbed],
          { duration: 460, easing: "cubic-bezier(0.55, 0, 0.75, 0.25)" });
        m.animate([
          { transform: "scaleX(0)", opacity: 0 },
          { transform: "scaleX(0.35)", opacity: 0.55, offset: 0.4 },
          { transform: "scaleX(1)", opacity: 0.9, offset: 0.72 },
          { transform: "scaleX(0)", opacity: 0 }
        ], { duration: 720, easing: "cubic-bezier(0.32, 0.72, 0, 1)" });
      } else {
        m.animate([
          { transform: "scaleX(0)", opacity: 0 },
          { transform: "scaleX(1)", opacity: 0.9, offset: 0.3 },
          { transform: "scaleX(0)", opacity: 0 }
        ], { duration: 640, easing: "cubic-bezier(0.32, 0.72, 0, 1)" });
        origSide.apply(this, arguments);
        side.animate([absorbed, { transform: "translateX(-4px) scale(0.9, 0.99)", filter: "blur(3px)", opacity: 0.85, borderRadius: "0 26px 26px 0", offset: 0.45 }, normal],
          { duration: 680, delay: 70, easing: SPRING, fill: "backwards" });
      }
    };
  }


  // [26.11.07.3] 冒烟测试发现：设置页右下角版本号写死为 v26.11.02，改为读取主进程的真实版本
  if (typeof renderAll === "function") {
    const _ra = renderAll;
    renderAll = function (st) {
      const r = _ra.apply(this, arguments);
      try { const v = st && (st.version || st.appVersion); const el = document.getElementById("settingsVersionText"); if (v && el && el.textContent !== "v" + v) el.textContent = "v" + v; } catch (e) { typeof __swallow === "function" && __swallow("ux_enhancements.js:top", e); }
      return r;
    };
  }

  function initLiquid() {
    wireThemeMore();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initLiquid);
  else setTimeout(initLiquid, 0);
})();
