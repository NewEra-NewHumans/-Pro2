function renderAccountsPage(st) {
  const accs = st.accounts || [];
  document.getElementById("accSumTotal").textContent = `${accs.length}`;
  let totalCoins = 0;
  let hasNum = false;
  let localRun = 0;
  let remoteRun = 0;
  accs.forEach((a) => {
    localRun += a.running || 0;
    remoteRun += a.remoteRunning || 0;
    const n = parseFloat(a.coins);
    if (!isNaN(n)) {
      totalCoins += n;
      hasNum = true;
    }
  });
  const coinText = hasNum ? Math.round(totalCoins).toLocaleString() : "--";
  document.getElementById("accSumCoins").textContent = coinText;
  document.getElementById("accSumRunning").textContent = `${localRun} / ${remoteRun}`;
  updateTopComputeQuotaPill(st);

  const grid = document.getElementById("accountsGrid");
  // 只在正在编辑备注（输入框聚焦）时跳过重绘；点完删除/开关按钮后按钮会保留焦点，不能因此不刷新
  const ae = document.activeElement;
  if (ae && grid.contains(ae) && (ae.tagName === "INPUT" || ae.tagName === "TEXTAREA" || ae.isContentEditable)) return;

  // 每 10 个账号为一组进行 deck 卡片堆叠（露出高度=9px | 缩放阶梯=2.6% | 展开间距=12px | 弹簧时长=0.62s）
  const groupSize = 10;
  const groups = [];
  for (let i = 0; i < accs.length; i += groupSize) {
    groups.push(accs.slice(i, i + groupSize));
  }

  const expandedSig = [...EXPANDED_ACC_GROUPS].sort((a, b) => a - b).join(",");
  const dataSig =
    expandedSig +
    "::" +
    accs
      .map(
        (a) =>
          `${a.no}|${a.masked}|${a.note}|${a.coins}|${a.running}|${a.remoteRunning}|${a.perKey || 3}|${a.disabled}|${a.noBalance}|${Boolean(a.invalidKey)}|${a.ok !== false}|${a.coolSeconds || 0}|${a.msg || ""}`
      )
      .join(";;");

  if (dataSig !== LAST_ACC_HTML) {
    LAST_ACC_HTML = dataSig;
    grid.innerHTML = groups
      .map((grp, gIdx) => {
        const isExpanded = EXPANDED_ACC_GROUPS.has(gIdx);
        const firstNo = grp[0]?.no ?? gIdx * groupSize + 1;
        const lastNo = grp[grp.length - 1]?.no ?? gIdx * groupSize + grp.length;
        let grpCoins = 0;
        let grpOnline = 0;
        let grpBusy = 0;
        let grpSlots = 0;
        grp.forEach((a) => {
          const cNum = parseFloat(a.coins);
          if (!isNaN(cNum) && cNum > 0) grpCoins += cNum;
          const isZero = Boolean(a.noBalance) || (!isNaN(cNum) && cNum <= 0);
          const isBad = Boolean(a.invalidKey) || a.ok === false;
          if (!a.disabled && !isZero && !isBad) grpOnline += 1;
          grpBusy += Math.max(a.running || 0, a.remoteRunning || 0);
          grpSlots += a.perKey || 3;
        });

        const cardsHtml = grp
          .map((a, cardIdx) => {
            const busyCount = Math.max(a.running || 0, a.remoteRunning || 0);
            const isRunning = busyCount > 0;
            const coinNum = parseFloat(a.coins);
            const hasCoinNum = !isNaN(coinNum);
            const isZero = Boolean(a.noBalance) || (hasCoinNum && coinNum <= 0);
            const isLow = !isZero && hasCoinNum && coinNum < 20;

            const slots = [];
            for (let i = 0; i < (a.perKey || 3); i++) {
              const busy = i < busyCount;
              slots.push(`<span class="slot-dot ${busy ? "active" : ""}"></span>`);
            }
            const isInvalid = Boolean(a.invalidKey);
            const isUnhealthy = !isInvalid && a.ok === false;
            const isCooling = !isInvalid && !isUnhealthy && Number(a.coolSeconds || 0) > 0;
            const badge = isInvalid
              ? `<span class="err-chip" title="${escapeAttr(a.msg || "API Key 无效，已自动跳过")}">Key失效</span>`
              : isUnhealthy
              ? `<span class="err-chip" title="${escapeAttr(a.msg || "连接异常")}">连接异常</span>`
              : isZero
              ? `<span class="err-chip">余额耗尽</span>`
              : a.disabled
              ? `<span class="status-badge st-idle">已停用</span>`
              : isCooling
              ? `<span class="warn-chip" title="${escapeAttr(a.msg || "冷却中")}">冷却 ${Math.ceil(Number(a.coolSeconds || 0))}s</span>`
              : isRunning
              ? `<span class="status-badge st-run"><span class="pulse-dot"></span>运行中</span>`
              : isLow
              ? `<span class="warn-chip">额度偏低</span>`
              : `<span class="status-badge st-done">在线</span>`;

            const rowCoinCls = isZero ? "coins-zero" : isLow ? "coins-low" : "";
            const valCoinCls = isZero ? "is-zero" : isLow ? "is-low" : "is-normal";

            return `<div class="acc-card ${a.disabled ? "disabled" : ""} ${isRunning ? "is-running" : ""} ${rowCoinCls}"
                         style="--deck-i:${cardIdx};"
                         onclick="onAccDeckCardClick(event, ${gIdx}, ${cardIdx})">
              <div style="display:flex;align-items:center;gap:6px;overflow:hidden;min-width:0;" onclick="event.stopPropagation()">
                <strong style="font-size:13px;white-space:nowrap;flex-shrink:0;">#${a.no}</strong>
                <span style="color:var(--muted);font-size:11px;flex-shrink:0;">·</span>
                <div class="acc-note-wrap" id="accNoteWrap_${a.no}">
                  <span class="acc-note-text" title="${escapeAttr(a.note)}（点击铅笔修改备注）" onclick="startInlineEditAccNote(${a.no}, '${jsAttr(a.masked)}', '${jsAttr(a.note)}', event)">${escapeAttr(a.note)}</span>
                  <button class="acc-note-edit-btn" title="修改账号名称" onclick="startInlineEditAccNote(${a.no}, '${jsAttr(a.masked)}', '${jsAttr(a.note)}', event)">
                    <svg class="svg-ic" style="width:12px;height:12px;"><use href="#ic-edit"></use></svg>
                  </button>
                </div>
              </div>
              <div>${badge}</div>
              <div style="font-family:'JetBrains Mono',Consolas,monospace;font-size:11.5px;color:var(--muted);">Key: ${escapeAttr(a.masked)}</div>
              <div style="display:flex;align-items:center;gap:6px;">
                <span style="font-size:11px;color:var(--muted);">${hasCoinNum && coinNum <= 500 ? "积分" : "RH币"}</span>
                <span class="coin-val ${valCoinCls}">${a.coins || "--"}</span>
              </div>
              <div style="display:flex;align-items:center;gap:8px;">
                <span style="font-size:11.5px;color:var(--muted);white-space:nowrap;">并发槽 (${busyCount}/${a.perKey || 3})</span>
                <div class="slot-dots">${slots.join("")}</div>
              </div>
              <div style="display:flex;align-items:center;gap:6px;justify-self:end;" onclick="event.stopPropagation()">
                <button class="btn" style="padding:5px 10px;font-size:11.5px;" onclick="updateAccountMeta('${jsAttr(a.masked)}', null, ${!a.disabled})">${a.disabled ? "启用" : "停用"}</button>
                <button class="acc-del-btn" title="删除此账号 (${escapeAttr(a.masked)})" onclick="removeAccountKeyItem('${jsAttr(a.masked)}', '${jsAttr(a.note)}', ${a.no})">
                  <svg class="svg-ic" style="width:13.5px;height:13.5px;"><use href="#ic-trash"></use></svg>
                </button>
              </div>
            </div>`;
          })
          .join("");

        return `
          <div class="acc-deck-group ${isExpanded ? "is-deck-expanded" : "is-deck-collapsed"}"
               id="accDeckGroup_${gIdx}"
               data-acc-cnt="${grp.length}"
               style="--acc-card-h:54px;">
            <div class="acc-deck-stack">
              ${cardsHtml}
            </div>
          </div>
        `;
      })
      .join("");
  }
  syncAccBottomToggleBtn();
  renderWebSeatsSubPage(st);
  if (typeof syncPlatformEngineDOM === "function") {
    syncPlatformEngineDOM();
  }
}

let CURRENT_ACC_POOL_VIEW = (function () {
  try {
    const v = localStorage.getItem("h3_rh_sub_pool");
    return v === "web" || v === "api" ? v : "api";
  } catch {
    return "api";
  }
})(); // "api" | "web"
let USER_MANUAL_POOL_TAB = (function () {
  try {
    const v = localStorage.getItem("h3_rh_sub_pool");
    return v === "web" || v === "api";
  } catch {
    return false;
  }
})();
let CHROME_SCAN_CACHE = [];
let CHROME_SCAN_SELECTED = new Set();
let CHROME_SCAN_PROTECTED = new Set();
let CHROME_SCAN_SORT_NUMERIC = false;

let ACTIVE_PLATFORM_ENGINE = (function () {
  try {
    const v = localStorage.getItem("h3_active_platform_engine");
    if (v === "rh" || v === "dreamina" || v === "higgsfield" || v === "hub") return v;
    return "hub";
  } catch {
    return "hub";
  }
})(); // "hub" | "rh" | "dreamina" | "higgsfield"

function switchAccountPoolView(view, isManual = true) {
  CURRENT_ACC_POOL_VIEW = view === "web" ? "web" : "api";
  if (isManual) {
    USER_MANUAL_POOL_TAB = true;
    try {
      localStorage.setItem("h3_rh_sub_pool", CURRENT_ACC_POOL_VIEW);
    } catch {}
  }
  const btnApi = document.getElementById("btnAccPoolApi");
  const btnWeb = document.getElementById("btnAccPoolWeb");
  const headHub = document.getElementById("accHeaderIdentityHub");
  const headApi = document.getElementById("accHeaderApi");
  const headWeb = document.getElementById("accHeaderWeb");
  const headFlow = document.getElementById("accHeaderFlow");
  const headDreamina = document.getElementById("accHeaderDreamina");
  const bodyHub = document.getElementById("accBodyIdentityHub");
  const bodyApi = document.getElementById("accBodyApi");
  const bodyWeb = document.getElementById("accBodyWeb");
  const bodyFlow = document.getElementById("accBodyFlow");
  const bodyDreamina = document.getElementById("accBodyDreamina");
  const bodyHiggsfield = document.getElementById("accBodyHiggsfield");

  if (btnApi) {
    btnApi.classList.toggle("active-draft", CURRENT_ACC_POOL_VIEW === "api");
  }
  if (btnWeb) {
    btnWeb.classList.toggle("active-final", CURRENT_ACC_POOL_VIEW === "web");
  }
  if (ACTIVE_PLATFORM_ENGINE === "hub") {
    if (headHub) headHub.style.display = "flex";
    if (bodyHub) bodyHub.style.display = "block";
    if (headApi) headApi.style.display = "none";
    if (headWeb) headWeb.style.display = "none";
    if (headFlow) headFlow.style.display = "none";
    if (headDreamina) headDreamina.style.display = "none";
    if (bodyApi) bodyApi.style.display = "none";
    if (bodyWeb) bodyWeb.style.display = "none";
    if (bodyFlow) bodyFlow.style.display = "none";
    if (bodyDreamina) bodyDreamina.style.display = "none";
    if (bodyHiggsfield) bodyHiggsfield.style.display = "none";
    if (window.IdentityHubUI) {
      if (isManual) window.IdentityHubUI.refresh();
      else window.IdentityHubUI.refreshAuto();
    }
  } else if (ACTIVE_PLATFORM_ENGINE === "higgsfield") {
    if (headHub) headHub.style.display = "none";
    if (bodyHub) bodyHub.style.display = "none";
    if (headApi) headApi.style.display = "none";
    if (headWeb) headWeb.style.display = "none";
    if (headFlow) headFlow.style.display = "none";
    if (headDreamina) headDreamina.style.display = "none";
    if (bodyApi) bodyApi.style.display = "none";
    if (bodyWeb) bodyWeb.style.display = "none";
    if (bodyFlow) bodyFlow.style.display = "none";
    if (bodyDreamina) bodyDreamina.style.display = "none";
    if (bodyHiggsfield) bodyHiggsfield.style.display = "block";
    if (window.DreaminaPool && typeof window.DreaminaPool.renderHiggsfield === "function" && STATE) {
      window.DreaminaPool.renderHiggsfield(STATE);
    }
  } else if (ACTIVE_PLATFORM_ENGINE === "dreamina") {
    if (headHub) headHub.style.display = "none";
    if (bodyHub) bodyHub.style.display = "none";
    if (headApi) headApi.style.display = "none";
    if (headWeb) headWeb.style.display = "none";
    if (headFlow) headFlow.style.display = "none";
    if (headDreamina) headDreamina.style.display = "flex";
    if (bodyApi) bodyApi.style.display = "none";
    if (bodyWeb) bodyWeb.style.display = "none";
    if (bodyFlow) bodyFlow.style.display = "none";
    if (bodyDreamina) bodyDreamina.style.display = "block";
    if (bodyHiggsfield) bodyHiggsfield.style.display = "none";
    if (window.DreaminaPool && STATE) window.DreaminaPool.render(STATE);
  } else if (ACTIVE_PLATFORM_ENGINE === "flow") {
    if (headHub) headHub.style.display = "none";
    if (bodyHub) bodyHub.style.display = "none";
    if (headApi) headApi.style.display = "none";
    if (headWeb) headWeb.style.display = "none";
    if (headFlow) headFlow.style.display = "flex";
    if (headDreamina) headDreamina.style.display = "none";
    if (bodyApi) bodyApi.style.display = "none";
    if (bodyWeb) bodyWeb.style.display = "none";
    if (bodyFlow) bodyFlow.style.display = "block";
    if (bodyDreamina) bodyDreamina.style.display = "none";
    if (bodyHiggsfield) bodyHiggsfield.style.display = "none";
  } else {
    if (headHub) headHub.style.display = "none";
    if (bodyHub) bodyHub.style.display = "none";
    if (headFlow) headFlow.style.display = "none";
    if (bodyFlow) bodyFlow.style.display = "none";
    if (headDreamina) headDreamina.style.display = "none";
    if (bodyDreamina) bodyDreamina.style.display = "none";
    if (bodyHiggsfield) bodyHiggsfield.style.display = "none";
    if (headApi) headApi.style.display = CURRENT_ACC_POOL_VIEW === "api" ? "flex" : "none";
    if (headWeb) headWeb.style.display = CURRENT_ACC_POOL_VIEW === "web" ? "flex" : "none";
    if (bodyApi) bodyApi.style.display = CURRENT_ACC_POOL_VIEW === "api" ? "block" : "none";
    if (bodyWeb) bodyWeb.style.display = CURRENT_ACC_POOL_VIEW === "web" ? "block" : "none";
  }
  syncAllPillSliders();
}

function renderChromeAvatarHtml(p, size = 24) {
  if (p.picturePath) {
    const picUrl = mediaUrl(p.picturePath);
    return `<span style="width:${size}px;height:${size}px;border-radius:50%;overflow:hidden;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;border:1.5px solid rgba(255,255,255,0.2);">
      <img src="${picUrl}" style="width:100%;height:100%;object-fit:cover;" onerror="this.parentElement.innerHTML='👤'" />
    </span>`;
  }
  if (p.avatarStyle === "watermelon" || p.name === "动画") {
    // 1:1 还原截图顶部「动画」红瓤绿皮圆环头像
    return `<span style="width:${size}px;height:${size}px;border-radius:50%;background:#fb4f68;border:3px solid #16a374;box-shadow:inset 0 0 0 1px rgba(255,255,255,0.35);display:inline-block;flex-shrink:0;"></span>`;
  }
  const strokeColor = p.avatarStyle === "green-user" || p.name === "鸿图" ? "#86efac" : p.avatarColor || "#8ab4f8";
  // 1:1 还原 Chrome 深色菜单的圆环小人线性图标
  return `<span style="width:${size}px;height:${size}px;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;color:${strokeColor};">
    <svg viewBox="0 0 24 24" style="width:${size}px;height:${size}px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round;">
      <circle cx="12" cy="12" r="9.5"></circle>
      <circle cx="12" cy="9.5" r="3"></circle>
      <path d="M6.8 18.2c1.2-2.2 3-3.4 5.2-3.4s4 1.2 5.2 3.4"></path>
    </svg>
  </span>`;
}

function parseDispatchChannels(strat) {
  const raw = String(strat || "web+api").trim().toLowerCase();
  if (raw === "web_only" || raw === "web") return { web: true, api: false, colab: false, flow: false, vids: false, rh_enhanced: false, dreamina: false, higgsfield: false };
  if (raw === "api_only" || raw === "api") return { web: false, api: true, colab: false, flow: false, vids: false, rh_enhanced: false, dreamina: false, higgsfield: false };
  if (raw === "colab_only" || raw === "colab") return { web: false, api: false, colab: true, flow: false, vids: false, rh_enhanced: false, dreamina: false, higgsfield: false };
  if (raw === "flow_only" || raw === "flow") return { web: false, api: false, colab: false, flow: true, vids: false, rh_enhanced: false, dreamina: false, higgsfield: false };
  if (raw === "vids_only" || raw === "vids") return { web: false, api: false, colab: false, flow: false, vids: true, rh_enhanced: false, dreamina: false, higgsfield: false };
  if (raw === "rh_enhanced_only" || raw === "rh_enhanced") return { web: false, api: false, colab: false, flow: false, vids: false, rh_enhanced: true, dreamina: false, higgsfield: false };
  if (raw === "dreamina_only" || raw === "dreamina") return { web: false, api: false, colab: false, flow: false, vids: false, rh_enhanced: false, dreamina: true, higgsfield: false };
  if (raw === "higgsfield_only" || raw === "higgsfield") return { web: false, api: false, colab: false, flow: false, vids: false, rh_enhanced: false, dreamina: false, higgsfield: true };
  if (raw === "all" || raw === "web+api+flow") {
    return { web: true, api: true, colab: false, flow: true, vids: false, rh_enhanced: false, dreamina: false, higgsfield: false };
  }
  if (raw === "web+api+colab+flow") {
    return { web: true, api: true, colab: true, flow: true, vids: false, rh_enhanced: false, dreamina: false, higgsfield: false };
  }
  if (raw === "hybrid" || raw === "web+api") {
    return { web: true, api: true, colab: false, flow: false, vids: false, rh_enhanced: false, dreamina: false, higgsfield: false };
  }
  if (raw === "web+api+colab") {
    return { web: true, api: true, colab: true, flow: false, vids: false, rh_enhanced: false, dreamina: false, higgsfield: false };
  }
  const parts = raw.split("+").map((s) => s.trim());
  const ch = {
    web: parts.includes("web"),
    api: parts.includes("api"),
    colab: parts.includes("colab"),
    flow: parts.includes("flow"),
    vids: parts.includes("vids"),
    rh_enhanced: parts.includes("rh_enhanced"),
    dreamina: parts.includes("dreamina"),
    higgsfield: parts.includes("higgsfield"),
  };
  if (!ch.web && !ch.api && !ch.colab && !ch.flow && !ch.vids && !ch.rh_enhanced && !ch.dreamina && !ch.higgsfield) {
    return { web: true, api: true, colab: false, flow: false, vids: false, rh_enhanced: false, dreamina: false, higgsfield: false };
  }
  return ch;
}

function serializeDispatchChannels(ch) {
  const w = Boolean(ch && ch.web);
  const a = Boolean(ch && ch.api);
  const f = Boolean(ch && ch.flow);
  const v = Boolean(ch && ch.vids);
  const c = Boolean(ch && ch.colab);
  const e = Boolean(ch && ch.rh_enhanced);
  const d = Boolean(ch && ch.dreamina);
  const h = Boolean(ch && ch.higgsfield);
  if (w && !a && !f && !v && !c && !e && !d && !h) return "web_only";
  if (!w && a && !f && !v && !c && !e && !d && !h) return "api_only";
  if (!w && !a && f && !v && !c && !e && !d && !h) return "flow_only";
  if (!w && !a && !f && v && !c && !e && !d && !h) return "vids_only";
  if (!w && !a && !f && !v && c && !e && !d && !h) return "colab_only";
  if (!w && !a && !f && !v && !c && e && !d && !h) return "rh_enhanced_only";
  if (!w && !a && !f && !v && !c && !e && d && !h) return "dreamina_only";
  if (!w && !a && !f && !v && !c && !e && !d && h) return "higgsfield_only";
  if (w && a && !f && !v && !c && !e && !d && !h) return "web+api";
  if (w && a && f && !v && !c && !e && !d && !h) return "web+api+flow";
  const active = [];
  if (w) active.push("web");
  if (e) active.push("rh_enhanced");
  if (a) active.push("api");
  if (f) active.push("flow");
  if (v) active.push("vids");
  if (d) active.push("dreamina");
  if (h) active.push("higgsfield");
  if (c) active.push("colab");
  return active.length > 0 ? active.join("+") : "web_only";
}

function formatDispatchChannelsLabel(strat) {
  const ch = parseDispatchChannels(strat);
  const names = [];
  if (ch.web) names.push("🌐 RH网页");
  if (ch.rh_enhanced) names.push("✨ RH-Enhanced");
  if (ch.api) names.push("🔑 RH·API");
  if (ch.flow) names.push("🌊 Flow");
  if (ch.vids) names.push("🎞️ Google Vids");
  if (ch.dreamina) names.push("🎬 Dreamina");
  if (ch.higgsfield) names.push("Higgsfield");
  if (ch.colab) names.push("🚀 Colab");
  return names.join(" + ") || "🌐 RH网页";
}

function maskEmailInLabelUniform(rawStr) {
  const s = String(rawStr || "").replace(/^[⚪🟡🔴🟢🔗\s]+/, "").trim();
  if (!s) return "";
  return s.replace(/([a-zA-Z0-9._%+-]+)@([a-zA-Z0-9.-]+\.([a-zA-Z]{2,}))/g, (_m, local, _dom, tld) => {
    const pre = String(local || "usr").slice(0, 3).padEnd(3, "_");
    const suf = String(tld || "com").slice(-3).padStart(3, "m");
    return `${pre}****.${suf}`;
  });
}

function renderMaskedRhLabelHtml(rawStr, fallbackText = "RH 已登录账号") {
  const clean = String(rawStr || "").replace(/^[⚪🟡🔴🟢🔗\s]+/, "").trim();
  if (!clean) return `<span>${escapeAttr(fallbackText)}</span>`;
  const m = clean.match(/^([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})\s*(.*)$/);
  if (m) {
    const maskedEmail = maskEmailInLabelUniform(m[1]);
    const rest = (m[2] || "").trim();
    return `<span style="font-family:'JetBrains Mono',monospace;display:inline-block;width:86px;flex-shrink:0;">${escapeAttr(maskedEmail)}</span>${
      rest ? `<span style="margin-left:6px;overflow:hidden;text-overflow:ellipsis;">${escapeAttr(rest)}</span>` : ""
    }`;
  }
  return `<span style="overflow:hidden;text-overflow:ellipsis;">${escapeAttr(maskEmailInLabelUniform(clean))}</span>`;
}

function renderWebSeatsSubPage(st) {
  const apiAccs = st.accounts || [];
  const webSeats = st.webSeats || [];
  const protectedList = st.protectedProfiles || [];

  const badgeApi = document.getElementById("badgePoolApiCnt");
  const badgeWeb = document.getElementById("badgePoolWebCnt");
  if (badgeApi) badgeApi.textContent = `${apiAccs.length}`;
  if (badgeWeb) badgeWeb.textContent = `${webSeats.length}`;

  const navAcc = document.getElementById("navAccCount");
  if (navAcc) navAcc.textContent = `${apiAccs.length + webSeats.length}`;

  const curStrat = st.dispatchStrategy || "web+api";
  const prevStrat = window.__LAST_DISPATCH_STRAT;
  const stratChanged = prevStrat !== undefined && prevStrat !== curStrat;
  window.__LAST_DISPATCH_STRAT = curStrat;

  const ch = parseDispatchChannels(curStrat);
  const isFlowOnly = Boolean(ch.flow && !ch.vids && !ch.web && !ch.api && !ch.colab && !ch.rh_enhanced && !ch.dreamina && !ch.higgsfield);
  const workingSet = collectWorkingDispatchEngines(st);

  const syncStratBtn = (el, isOn, isWorking) => {
    if (!el) return;
    el.classList.toggle("is-on", Boolean(isOn));
    el.classList.toggle("is-working", Boolean(isWorking));
    el.setAttribute("aria-pressed", isOn ? "true" : "false");
  };
  syncStratBtn(document.getElementById("btnStratWebOnly"), ch.web, workingSet.has("web"));
  syncStratBtn(document.getElementById("btnStratApiOnly"), ch.api, workingSet.has("api"));
  syncStratBtn(document.getElementById("btnStratFlowOnly"), ch.flow, workingSet.has("flow"));
  syncStratBtn(document.getElementById("btnStratVids"), ch.vids, workingSet.has("vids"));
  syncStratBtn(document.getElementById("btnStratColabOnly"), ch.colab, workingSet.has("colab"));
  syncStratBtn(document.getElementById("btnStratRhEnhanced"), ch.rh_enhanced, workingSet.has("rh_enhanced"));
  syncStratBtn(document.getElementById("btnStratDreamina"), ch.dreamina, workingSet.has("dreamina"));
  syncStratBtn(document.getElementById("btnStratHiggsfield"), ch.higgsfield, workingSet.has("higgsfield"));
  if (window.DreaminaPool && st) window.DreaminaPool.render(st);
  if (!ch.colab) rememberNonColabStrategy(curStrat);
  applyHiddenChannels(ch);

  const quickTxt = document.getElementById("topStrategyQuickText");

  if (typeof syncFlowTopBadges === "function") {
    syncFlowTopBadges();
  }
  if (!isFlowOnly && quickTxt) {
    if (ch.web && !ch.api && !ch.flow && !ch.vids && !ch.colab && !ch.rh_enhanced && !ch.dreamina && !ch.higgsfield) {
      quickTxt.innerHTML = `<svg class="svg-ic" style="width:13px;height:13px;color:var(--green);"><use href="#ic-globe"></use></svg><span>网页</span>`;
    } else if (!ch.web && ch.api && !ch.flow && !ch.vids && !ch.colab && !ch.rh_enhanced && !ch.dreamina && !ch.higgsfield) {
      quickTxt.innerHTML = `<svg class="svg-ic" style="width:13px;height:13px;color:var(--amber);"><use href="#ic-key"></use></svg><span>API</span>`;
    } else {
      const shortLabels = [];
      if (ch.web) shortLabels.push("网页");
      if (ch.rh_enhanced) shortLabels.push("RH-Enhanced");
      if (ch.api) shortLabels.push("API");
      if (ch.flow) shortLabels.push("Flow");
      if (ch.vids) shortLabels.push("Vids");
      if (ch.dreamina) shortLabels.push("Dreamina");
      if (ch.higgsfield) shortLabels.push("Higgsfield");
      if (ch.colab) shortLabels.push("Colab");
      quickTxt.innerHTML = `<svg class="svg-ic" style="width:13px;height:13px;color:var(--blue-bright);"><use href="#ic-zap"></use></svg><span>${shortLabels.join("+")}</span>`;
    }
  }
  if (stratChanged && quickTxt) {
    quickTxt.style.animation = "none";
    void quickTxt.offsetWidth;
    quickTxt.style.animation = "stratLabelRoll 0.34s cubic-bezier(0.22, 1, 0.36, 1)";
  }

  const chkAuto = document.getElementById("chkAutoClaimBonus");
  if (chkAuto && st.autoClaimDailyBonus !== undefined) {
    chkAuto.checked = Boolean(st.autoClaimDailyBonus);
  }

  const connCnt = webSeats.filter((s) => s.connStatus === "connected").length;
  const cachedCnt = webSeats.filter((s) => s.connStatus === "cached").length;
  const unlinkedCnt = webSeats.filter((s) => s.connStatus !== "connected" && s.connStatus !== "cached").length;
  const claimedCnt = webSeats.filter((s) => s.bonusClaimedToday).length;
  const eligibleCnt = webSeats.filter((s) => s.bonusEligible).length;

  let webTotalCoins = 0;
  let hasWebCoinNum = false;
  let webLocalRun = 0;
  webSeats.forEach((s) => {
    webLocalRun += s.running || 0;
    const n = parseFloat(s.coins);
    if (!isNaN(n)) {
      webTotalCoins += n;
      hasWebCoinNum = true;
    }
  });

  if (!USER_MANUAL_POOL_TAB && curStrat === "web_only" && CURRENT_ACC_POOL_VIEW !== "web") {
    switchAccountPoolView("web", false);
  }

  // 顶部算力与并发胶囊随当前跑片通道策略联动显示
  updateTopComputeQuotaPill(st);

  const elTotal = document.getElementById("webSumTotal");
  const elOnline = document.getElementById("webSumOnline");
  const elWebCoins = document.getElementById("webSumCoins");
  const elBonus = document.getElementById("webSumBonus");
  if (elTotal) elTotal.textContent = `${webSeats.length}`;
  if (elOnline) {
    const unlinkedTotal = unlinkedCnt + cachedCnt;
    const unlinkedColor = unlinkedTotal > 0 ? "var(--red)" : "var(--muted)";
    elOnline.innerHTML = `
      <span class="sum-stat-group">
        <span class="sum-stat-item"><span class="sum-stat-dot" style="background:var(--green);box-shadow:0 0 6px var(--green);"></span>已连接 <strong style="color:var(--green);">${connCnt}</strong></span>
        <span class="sum-stat-sep">/</span>
        <span class="sum-stat-item"><span class="sum-stat-dot" style="background:${unlinkedColor};"></span>未登录 <strong style="color:${unlinkedColor};">${unlinkedTotal}</strong></span>
      </span>`;
  }
  if (elWebCoins) {
    elWebCoins.textContent = hasWebCoinNum ? Math.round(webTotalCoins).toLocaleString() : "--";
  }
  if (elBonus) {
    elBonus.innerHTML = `
      <span class="sum-stat-group">
        <span class="sum-stat-item">今日已领 <strong style="color:var(--amber);">${claimedCnt}</strong></span>
        <span class="sum-stat-sep">·</span>
        <span class="sum-stat-item">保护排除 <strong style="color:var(--text);">${protectedList.length}</strong> 个</span>
      </span>`;
  }

  const grid = document.getElementById("webSeatsGrid");
  if (!grid) return;

  const webSeatsSig =
    webSeats
      .map(
        (s) =>
          `${s.profileDir}:${s.note || s.name}:${s.connStatus}:${s.rhAccountLabel}:${s.tokenExpireText}:${s.lastVerifiedAt}:${s.coins}:${s.todaySpent}:${s.bonusClaimedToday}:${s.disabled}:${s.running}`
      )
      .join("|") +
    "||exp:" +
    [...EXPANDED_WEB_GROUPS].sort().join(",");
  if (window.__LAST_WEB_SEATS_SIG === webSeatsSig && grid.children.length > 0) {
    syncWebBottomToggleBtn();
    return;
  }
  window.__LAST_WEB_SEATS_SIG = webSeatsSig;

  if (webSeats.length === 0) {
    grid.innerHTML = `
      <div style="padding:36px 24px;border-radius:16px;border:1.5px dashed var(--line);background:color-mix(in srgb, var(--panel-2) 65%, transparent);display:flex;flex-direction:column;align-items:center;gap:12px;text-align:center;">
        <div style="width:46px;height:46px;border-radius:14px;background:color-mix(in srgb, var(--blue) 16%, transparent);color:var(--blue-bright);display:flex;align-items:center;justify-content:center;">
          <svg class="svg-ic" style="width:24px;height:24px;"><use href="#ic-cpu"></use></svg>
        </div>
        <div style="font-size:15px;font-weight:700;color:var(--text);">尚未添加 RunningHub 网页账号</div>
        <div style="font-size:12.5px;color:var(--muted);max-width:560px;line-height:1.6;">
          支持两种方式自由组合：① 直接在工作台内置独立沙盒目录里逐个新增并登录（不碰日常 Chrome）；② 扫描导入您本机 Chrome 已有的多开分身。
        </div>
        <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;margin-top:4px;">
          <button class="btn btn-primary" style="padding:8px 18px;font-size:13px;" onclick="addRhWebSandboxSeat()">
            <svg class="svg-ic"><use href="#ic-plus"></use></svg>
            <span>添加账号</span>
          </button>
          <button class="btn" style="padding:8px 18px;font-size:13px;" onclick="openChromeProfileScannerModal()">
            <svg class="svg-ic"><use href="#ic-globe"></use></svg>
            <span>浏览器导入</span>
          </button>
        </div>
      </div>
    `;
    syncWebBottomToggleBtn();
    return;
  }

  const groupSize = 10;
  const groups = [];
  for (let i = 0; i < webSeats.length; i += groupSize) {
    groups.push(webSeats.slice(i, i + groupSize));
  }

  const linkSvgIcon = `<svg class="svg-ic" style="width:13px;height:13px;flex-shrink:0;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>`;
  const unlinkSvgIcon = `<svg class="svg-ic" style="width:13px;height:13px;flex-shrink:0;opacity:0.78;" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m18.84 12.25 1.72-1.71h-.02a5.004 5.004 0 0 0-.12-7.07 5.006 5.006 0 0 0-6.95 0l-1.72 1.71"/><path d="m5.17 11.75-1.71 1.71a5.004 5.004 0 0 0 .12 7.07 5.006 5.006 0 0 0 6.95 0l1.71-1.71"/><line x1="8" y1="2" x2="8" y2="5"/><line x1="2" y1="8" x2="5" y2="8"/><line x1="16" y1="19" x2="16" y2="22"/><line x1="19" y1="16" x2="22" y2="16"/></svg>`;

  grid.innerHTML = groups
    .map((grp, gIdx) => {
      const isExpanded = EXPANDED_WEB_GROUPS.has(gIdx);
      const cardsHtml = grp
        .map((s, cardIdx) => {
          const avatarHtml = renderChromeAvatarHtml(s, 24);
          const coinNum = parseFloat(s.coins);
          const hasCoin = !isNaN(coinNum);
          const isZeroCoin = hasCoin && coinNum <= 0;
          const isLowCoin = hasCoin && coinNum > 0 && coinNum < 20;
          const valCoinCls = isZeroCoin ? "is-zero" : isLowCoin ? "is-low" : "is-normal";
          const fmtCoinText = hasCoin ? (Number.isInteger(coinNum) ? coinNum.toLocaleString() : String(Math.round(coinNum * 100) / 100)) : "--";
          const unitLabel = hasCoin && coinNum > 500 ? "币" : "积分";

          let connBadge = "";
          if (s.disabled) {
            connBadge = `<span class="status-badge st-idle" style="white-space:nowrap;padding:3px 10px;"><span class="state-dot dot-muted"></span><span>已停用</span></span>`;
          } else if (s.running > 0) {
            connBadge = `<span class="status-badge st-running" style="white-space:nowrap;padding:3px 10px;"><span class="pulse-dot"></span><span>运行中</span></span>`;
          } else if (s.connStatus === "connected") {
            connBadge = `<span class="status-badge st-done" style="white-space:nowrap;padding:3px 10px;" title="已检测到有效 RunningHub 登录凭证 (${escapeAttr(s.tokenExpireText || "在线")})"><span class="state-dot dot-green"></span><span>已连接 RH</span></span>`;
          } else if (s.connStatus === "cached") {
            connBadge = `<span class="status-badge st-warn" style="white-space:nowrap;padding:3px 10px;" title="检测到该浏览器访问过 RunningHub，建议点右侧【刷新余额】或【打开登录】确认"><span class="state-dot dot-amber-static"></span><span>待核验 RH</span></span>`;
          } else if (s.connStatus === "expired") {
            connBadge = `<span class="status-badge st-unlinked" style="white-space:nowrap;padding:3px 10px;" title="RunningHub 登录凭证已过期，请点击【打开登录】重新扫码/登录"><span class="state-dot dot-red-static"></span><span>登录过期</span></span>`;
          } else {
            connBadge = `<span class="status-badge st-unlinked" style="white-space:nowrap;padding:3px 10px;" title="该浏览器分身尚未发现 RunningHub (runninghub.ai) 登录记录，请点【打开登录】"><span class="state-dot dot-red-static"></span><span>未登录 RH</span></span>`;
          }

          const cleanRhLabel = String(s.rhAccountLabel || "").replace(/^[⚪🟡🔴🟢🔗\s]+/, "");
          const maskedRhHtml = renderMaskedRhLabelHtml(cleanRhLabel, "RH 已登录账号");

          const rhIdentityHtml =
            s.connStatus === "connected"
              ? `<div style="display:flex;flex-direction:column;gap:2px;min-width:0;">
                   <span style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;color:var(--green);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escapeAttr(cleanRhLabel)}">${linkSvgIcon}${maskedRhHtml}</span>
                   <span style="font-size:11px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeAttr(s.tokenExpireText || "凭证有效")}${s.lastVerifiedAt ? ` · 刷新于 ${escapeAttr(s.lastVerifiedAt)}` : ""}</span>
                 </div>`
              : s.connStatus === "cached"
              ? `<div style="display:flex;flex-direction:column;gap:2px;min-width:0;">
                   <span style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;color:var(--amber);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escapeAttr(cleanRhLabel)}">${linkSvgIcon}${renderMaskedRhLabelHtml(cleanRhLabel, "发现站点缓存")}</span>
                   <span style="font-size:11px;color:var(--muted);white-space:nowrap;">点右侧「打开登录」确认登录状态</span>
                 </div>`
              : `<div style="display:flex;flex-direction:column;gap:2px;min-width:0;">
                   <span style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${unlinkSvgIcon}${renderMaskedRhLabelHtml(cleanRhLabel, "尚未登录 RunningHub 账号")}</span>
                   <span style="font-size:11px;color:var(--muted);white-space:nowrap;">点右侧「打开登录」登入 runninghub.ai</span>
                 </div>`;

          const coinColHtml =
            s.connStatus === "connected"
              ? `<div style="display:flex;align-items:center;gap:6px;white-space:nowrap;">
                   <span style="font-size:11px;color:var(--muted);">剩余额度</span>
                   <span class="coin-val ${valCoinCls}" style="font-size:14px;">🪙 ${fmtCoinText}</span>
                   <span style="font-size:11px;color:var(--muted);">${unitLabel}</span>
                 </div>`
              : `<div style="font-size:11.5px;color:var(--muted);white-space:nowrap;">--</div>`;

          const bonusBadge = `<span style="font-size:11.5px;color:var(--muted);white-space:nowrap;">今日耗分: <strong style="font-family:'JetBrains Mono',monospace;font-weight:600;color:${(s.todaySpent || 0) >= 20 ? "var(--amber)" : "var(--text-soft)"};">${s.todaySpent || 0}/30</strong>${s.bonusClaimedToday ? ` <span style="color:var(--green);font-size:11px;">(已领+30)</span>` : ""}</span>`;

          return `<div class="acc-card ${s.disabled ? "disabled" : ""} ${s.running > 0 ? "is-running" : ""} ${isZeroCoin ? "coins-zero" : isLowCoin ? "coins-low" : ""}"
                       style="--deck-i:${cardIdx};grid-template-columns:minmax(160px, 1.05fr) 105px minmax(220px, 1.5fr) 145px minmax(120px, 0.9fr) auto auto;"
                       onclick="onWebDeckCardClick(event, ${gIdx}, ${cardIdx})">
            <div style="display:flex;align-items:center;gap:8px;overflow:hidden;min-width:0;" onclick="event.stopPropagation()">
              ${avatarHtml}
              <strong style="font-size:13.5px;white-space:nowrap;">${escapeAttr(s.note || s.name)}</strong>
              ${
                s.isSandbox
                  ? `<span style="font-size:10.5px;color:var(--cyan-accent,#38bdf8);padding:1px 6px;border-radius:6px;background:color-mix(in srgb, var(--cyan-accent,#38bdf8) 14%, transparent);border:1px solid color-mix(in srgb, var(--cyan-accent,#38bdf8) 38%, transparent);white-space:nowrap;" title="工作台内置独立浏览器目录 (${escapeAttr(s.profileDir)})">内置沙盒</span>`
                  : `<span style="font-family:'JetBrains Mono',monospace;font-size:11px;color:var(--muted);padding:1px 6px;border-radius:6px;background:color-mix(in srgb, var(--bg) 65%, var(--panel-solid));border:1px solid var(--line-soft);">${escapeAttr(s.profileDir)}</span>`
              }
            </div>
            <div>${connBadge}</div>
            <div style="min-width:0;">
              ${rhIdentityHtml}
            </div>
            <div>
              ${coinColHtml}
            </div>
            <div style="display:flex;align-items:center;gap:6px;">
              ${bonusBadge}
            </div>
            <div style="display:flex;align-items:center;gap:6px;" onclick="event.stopPropagation()">
              <button class="btn" style="padding:4px 9px;font-size:11.5px;" onclick="claimSingleSeatBonus('${jsAttr(s.profileDir)}')" title="立即在后台直连 RH 福利中心为该账号领取每日 30 积分并刷新余额">
                <svg class="svg-ic" style="width:12px;height:12px;"><use href="#ic-sparkles"></use></svg>
                <span>${s.bonusClaimedToday ? "已领福利" : "领30积分"}</span>
              </button>
              <button class="btn" style="padding:4px 9px;font-size:11.5px;" onclick="verifySingleWebSeat('${jsAttr(s.profileDir)}')" title="直连云端刷新该分身的最新剩余 RH 币余额与登录状态">
                <svg class="svg-ic" style="width:12px;height:12px;"><use href="#ic-refresh"></use></svg>
                <span>刷新余额</span>
              </button>
              <button class="btn" style="padding:4px 9px;font-size:11.5px;" onclick="openChromeProfileByDir('${jsAttr(s.profileDir)}')" title="弹出该 Chrome 分身窗口查看或登录 RunningHub">
                <svg class="svg-ic" style="width:12px;height:12px;"><use href="#ic-eye"></use></svg>
                <span>${s.connStatus === "connected" ? "唤醒窗口" : "打开登录"}</span>
              </button>
            </div>
            <div style="display:flex;align-items:center;gap:6px;justify-self:end;" onclick="event.stopPropagation()">
              <button class="btn" style="padding:5px 10px;font-size:11.5px;" onclick="toggleWebSeatDisable('${jsAttr(s.profileDir)}', ${!s.disabled})">${s.disabled ? "启用" : "停用"}</button>
              <button class="acc-del-btn" title="移出坐席池" onclick="removeWebSeatItem('${jsAttr(s.profileDir)}')">
                <svg class="svg-ic" style="width:13.5px;height:13.5px;"><use href="#ic-trash"></use></svg>
              </button>
            </div>
          </div>`;
        })
        .join("");

      return `
        <div class="acc-deck-group ${isExpanded ? "is-deck-expanded" : "is-deck-collapsed"}"
             id="webDeckGroup_${gIdx}"
             data-acc-cnt="${grp.length}"
             style="--acc-card-h:56px;">
          <div class="acc-deck-stack">
            ${cardsHtml}
          </div>
        </div>
      `;
    })
    .join("");
  syncWebBottomToggleBtn();
}

async function verifySingleWebSeat(profileDir) {
  try {
    const st = await window.h3Studio.verifyWebSeatsConnection({ profileDir });
    STATE = st;
    renderAll(STATE);
  } catch (e) {
    showToast("检测连接失败: " + e.message, "error");
  }
}

async function verifyAllWebSeats() {
  try {
    const st = await window.h3Studio.verifyWebSeatsConnection({});
    STATE = st;
    renderAll(STATE);
  } catch (e) {
    showToast("批量检测连接失败: " + e.message, "error");
  }
}

let __DISPATCH_SWITCH_CONFIRM_TARGET = "";
let __DISPATCH_SWITCH_CONFIRM_TIMER = null;

function resetDispatchSwitchConfirmState() {
  if (__DISPATCH_SWITCH_CONFIRM_TIMER) {
    clearTimeout(__DISPATCH_SWITCH_CONFIRM_TIMER);
    __DISPATCH_SWITCH_CONFIRM_TIMER = null;
  }
  __DISPATCH_SWITCH_CONFIRM_TARGET = "";
  const map = [
    ["btnStratWebOnly", "rh_web", "RH网页"],
    ["btnStratApiOnly", "rh_api", "RH·API"],
    ["btnStratFlowOnly", "flow", "Flow"],
    ["btnStratVids", "vids", "Google Vids"],
    ["btnStratHiggsfield", "higgsfield", "Higgsfield"],
    ["btnStratColabOnly", "colab", "Colab"],
    ["btnStratRhEnhanced", "rh_enhanced", "RH-Enhanced"],
    ["btnStratDreamina", "dreamina", "Dreamina"],
  ];
  for (const [id, iconKey, label] of map) {
    const b = document.getElementById(id);
    if (!b) continue;
    b.style.outline = "";
    b.style.boxShadow = "";
    const sp = b.querySelector(".strat-txt") || b.querySelector("span:not(.sw-led-bar)");
    if (sp) {
      const icHtml = window.EngineIcons
        ? `<span class="strat-engine-ic" style="display:inline-flex;align-items:center;">${window.EngineIcons.getSvg(iconKey, { size: 15 })}</span>`
        : "";
      sp.innerHTML = `${icHtml}<span>${label}</span>`;
    }
  }
}

async function toggleDispatchChannelSwitch(target) {
  const curStrat = (STATE && STATE.dispatchStrategy) || "web+api";
  const ch = parseDispatchChannels(curStrat);

  // 八个通道都可以自由组合：想用哪个点亮哪个（含 RH-Enhanced 每日免费福利通道、Google Vids 与 Dreamina Seedance 通道）
  const nextCh = {
    web: Boolean(ch.web),
    api: Boolean(ch.api),
    flow: Boolean(ch.flow),
    vids: Boolean(ch.vids),
    colab: Boolean(ch.colab),
    rh_enhanced: Boolean(ch.rh_enhanced),
    dreamina: Boolean(ch.dreamina),
    higgsfield: Boolean(ch.higgsfield),
  };
  if (target === "web") nextCh.web = !nextCh.web;
  else if (target === "rh_enhanced") nextCh.rh_enhanced = !nextCh.rh_enhanced;
  else if (target === "api") nextCh.api = !nextCh.api;
  else if (target === "flow") nextCh.flow = !nextCh.flow;
  else if (target === "vids") nextCh.vids = !nextCh.vids;
  else if (target === "dreamina") nextCh.dreamina = !nextCh.dreamina;
  else if (target === "higgsfield") nextCh.higgsfield = !nextCh.higgsfield;
  else if (target === "colab") nextCh.colab = !nextCh.colab;

  if (!nextCh.web && !nextCh.api && !nextCh.flow && !nextCh.vids && !nextCh.colab && !nextCh.rh_enhanced && !nextCh.dreamina && !nextCh.higgsfield) {
    showToast("至少需要保持开启 1 个跑片通道开关", "warning");
    return;
  }

  const btnId =
    target === "web"
      ? "btnStratWebOnly"
      : target === "rh_enhanced"
      ? "btnStratRhEnhanced"
      : target === "api"
      ? "btnStratApiOnly"
      : target === "colab"
      ? "btnStratColabOnly"
      : target === "dreamina"
      ? "btnStratDreamina"
      : target === "higgsfield"
      ? "btnStratHiggsfield"
      : target === "vids"
      ? "btnStratVids"
      : "btnStratFlowOnly";
  const nextStrat = serializeDispatchChannels(nextCh);
  const nextLabel = formatDispatchChannelsLabel(nextStrat);
  const busySegs = ((STATE && STATE.segments) || []).filter((s) =>
    ["排队中", "上传图片", "上传音频", "提交中", "生成中", "下载中"].includes(s.status)
  );
  const queuedCnt = ((STATE && STATE.segments) || []).filter((s) => s.status === "排队中").length;

  // 跑片/排队过程中防误触：二段点击两次确认（点第 1 下提示确认，3 秒内点第 2 下才真正切换并同步排队分镜）
  if (busySegs.length > 0 && __DISPATCH_SWITCH_CONFIRM_TARGET !== target) {
    resetDispatchSwitchConfirmState();
    __DISPATCH_SWITCH_CONFIRM_TARGET = target;
    const btn = document.getElementById(btnId);
    if (btn) {
      btn.style.outline = "2px solid var(--amber)";
      btn.style.boxShadow = "0 0 12px rgba(245, 158, 11, 0.55)";
      const sp = btn.querySelector(".strat-txt > span:last-child") || btn.querySelector("span:not(.sw-led-bar)");
      if (sp) sp.textContent = "确认切换?";
    }
    showToast(
      `⚠️ 防误触锁：请再点一次确认切换为【${nextLabel}】（${queuedCnt} 个排队中镜头将同步换引擎）`,
      "warning"
    );
    __DISPATCH_SWITCH_CONFIRM_TIMER = setTimeout(() => {
      resetDispatchSwitchConfirmState();
    }, 3200);
    return;
  }

  resetDispatchSwitchConfirmState();
  await onChangeDispatchStrategy(nextStrat, btnId);
  if (nextCh.web && !nextCh.colab && !nextCh.api) {
    const connSeats = ((STATE && STATE.webSeats) || []).filter((s) => !s.disabled && s.connStatus === "connected");
    if (
      connSeats.length > 0 &&
      connSeats.every((s) => {
        const raw = s.coins;
        if (raw === undefined || raw === null || String(raw).trim() === "") return false;
        const c = parseFloat(raw);
        return !isNaN(c) && c < 25;
      })
    ) {
      showToast(
        "提示：当前已连接的 RH 网页号单号余额均不足 25 币，可能无法单独创建任务，建议点亮「Colab」混合跑或使用有币账号",
        "warning"
      );
    }
  }
}


// ===== 跑片通道：移除不用的通道 / 加回 / Colab 记忆 =====
const CHANNEL_DEFS = [
  { key: "web", id: "btnStratWebOnly", label: "RH网页" },
  { key: "rh_enhanced", id: "btnStratRhEnhanced", label: "RH-Enhanced" },
  { key: "api", id: "btnStratApiOnly", label: "RH·API" },
  { key: "flow", id: "btnStratFlowOnly", label: "Flow" },
  { key: "vids", id: "btnStratVids", label: "Google Vids" },
  { key: "dreamina", id: "btnStratDreamina", label: "Dreamina" },
  { key: "higgsfield", id: "btnStratHiggsfield", label: "Higgsfield" },
  { key: "colab", id: "btnStratColabOnly", label: "Colab" },
];
function getHiddenChannels() {
  try { return new Set(JSON.parse(localStorage.getItem("h3_hidden_channels_v1") || "[]")); } catch (_) { return new Set(); }
}
function saveHiddenChannels(setObj) {
  try { localStorage.setItem("h3_hidden_channels_v1", JSON.stringify([...setObj])); } catch (_) {}
}
function rememberNonColabStrategy(strat) {
  try { if (strat && !/colab/i.test(strat)) localStorage.setItem("h3_last_non_colab_strategy", strat); } catch (_) {}
}
function getLastNonColabStrategy() {
  let v = "";
  try { v = localStorage.getItem("h3_last_non_colab_strategy") || ""; } catch (_) {}
  const hidden = getHiddenChannels();
  const ch = parseDispatchChannels(v || "api_only");
  for (const d of CHANNEL_DEFS) if (hidden.has(d.key)) ch[d.key] = false;
  ch.colab = false;
  if (!ch.web && !ch.api && !ch.flow && !ch.vids) {
    const firstVisible = CHANNEL_DEFS.find((d) => d.key !== "colab" && !hidden.has(d.key));
    if (firstVisible) ch[firstVisible.key] = true; else ch.api = true;
  }
  return serializeDispatchChannels(ch);
}
function applyHiddenChannels(ch) {
  const hidden = getHiddenChannels();
  for (const d of CHANNEL_DEFS) {
    const b = document.getElementById(d.id);
    if (!b) continue;
    // 正在使用的通道永远显示，避免"看不见但还在跑"
    const show = !hidden.has(d.key) || (ch && ch[d.key]);
    b.style.display = show ? "" : "none";
    if (!b.querySelector(".ch-remove-x")) {
      const x = document.createElement("i");
      x.className = "ch-remove-x";
      x.title = `从这里移除「${d.label}」（以后需要可点右边的 ＋ 加回来）`;
      x.textContent = "×";
      x.addEventListener("click", (e) => { e.stopPropagation(); e.preventDefault(); removeDispatchChannel(d.key); });
      b.appendChild(x);
    }
  }
  const addBtn = document.getElementById("btnChannelAddBack");
  const anyHidden = CHANNEL_DEFS.some((d) => hidden.has(d.key) && !(ch && ch[d.key]));
  if (addBtn) addBtn.style.display = anyHidden ? "" : "none";
  const menu = document.getElementById("channelAddMenu");
  if (menu && !anyHidden) menu.style.display = "none";
}
function removeDispatchChannel(key) {
  const def = CHANNEL_DEFS.find((d) => d.key === key);
  const ch = parseDispatchChannels((STATE && STATE.dispatchStrategy) || "web+api");
  if (ch[key]) {
    showToast(`「${def.label}」正在启用，请先关掉它（切到其它通道）再移除`, "warning");
    return;
  }
  const hidden = getHiddenChannels();
  hidden.add(key);
  if (CHANNEL_DEFS.every((d) => hidden.has(d.key) || ch[d.key]) && CHANNEL_DEFS.filter((d) => !hidden.has(d.key)).length === 0) {
    hidden.delete(key);
    showToast("至少要保留 1 个通道", "warning");
    return;
  }
  saveHiddenChannels(hidden);
  applyHiddenChannels(ch);
  showToast(`已移除「${def.label}」通道，点右边 ＋ 可随时加回`, "info");
}
function restoreDispatchChannel(key) {
  const def = CHANNEL_DEFS.find((d) => d.key === key);
  const hidden = getHiddenChannels();
  hidden.delete(key);
  saveHiddenChannels(hidden);
  const menu = document.getElementById("channelAddMenu");
  if (menu) menu.style.display = "none";
  applyHiddenChannels(parseDispatchChannels((STATE && STATE.dispatchStrategy) || "web+api"));
  showToast(`已加回「${def.label}」通道（默认关闭，需要时点亮）`, "success");
}
function toggleChannelAddMenu(e) {
  if (e) e.stopPropagation();
  const menu = document.getElementById("channelAddMenu");
  if (!menu) return;
  if (menu.style.display !== "none") { menu.style.display = "none"; return; }
  const hidden = getHiddenChannels();
  const items = CHANNEL_DEFS.filter((d) => hidden.has(d.key));
  menu.innerHTML = items.map((d) => {
    const ic = window.EngineIcons ? window.EngineIcons.getSvg(d.key, { size: 15 }) : "";
    return `<button type="button" class="ch-add-item" style="display:inline-flex;align-items:center;gap:6px;" onclick="restoreDispatchChannel('${d.key}')">${ic}<span>加回「${d.label}」</span></button>`;
  }).join("");
  menu.style.display = "flex";
}
document.addEventListener("click", (e) => {
  const menu = document.getElementById("channelAddMenu");
  if (menu && menu.style.display !== "none" && !menu.contains(e.target) && e.target.id !== "btnChannelAddBack") menu.style.display = "none";
});

async function onChangeDispatchStrategy(val, clickedBtnId = "") {
  try {
    const ch = parseDispatchChannels(val);
    const isFlowOnly = Boolean(ch.flow && !ch.vids && !ch.web && !ch.api && !ch.colab && !ch.rh_enhanced && !ch.dreamina && !ch.higgsfield);
    await window.h3Studio.syncFlowRuntimeOptions({ activePlatformEngine: isFlowOnly ? "flow" : "rh" });
    const st = await window.h3Studio.saveWebSeatsSelection({ dispatchStrategy: val });
    STATE = st;
    const label = formatDispatchChannelsLabel(val);
    const queuedCnt = ((STATE && STATE.segments) || []).filter((s) => s.status === "排队中").length;
    const conflictLocked = ((STATE && STATE.segments) || []).filter((s) => {
      const pref = String((s && s.preferredChannel) || "").toLowerCase();
      return pref && !ch[pref];
    });
    if (conflictLocked.length > 0) {
      const lockedNames = [...new Set(conflictLocked.map((s) => s.preferredChannel))].join("/");
      showToast(
        `已切换全局通道为【${label}】；注意本剧有 ${conflictLocked.length} 段锁定了独立通道（${lockedNames}），可在剧目顶部点「一键跟随全局」清除`,
        "warning"
      );
    } else {
      showToast(
        queuedCnt > 0
          ? `已切换跑片通道为【${label}】（${queuedCnt} 个排队中片段已同步切换引擎）`
          : `已更新跑片通道开关：【${label}】`,
        "success"
      );
    }
    renderAll(STATE);
    if (clickedBtnId) {
      const btn = document.getElementById(clickedBtnId);
      if (btn) {
        btn.classList.remove("is-rolling");
        void btn.offsetWidth;
        btn.classList.add("is-rolling");
      }
    }
  } catch (e) {
    showToast(e.message, "error");
  }
}

async function cycleDispatchStrategyQuick() {
  const cur = (STATE && STATE.dispatchStrategy) || "web+api";
  const order = ["web_only", "api_only", "web+api", "flow_only", "web+flow"];
  const idx = order.indexOf(cur);
  const next = order[(idx >= 0 ? idx + 1 : 0) % order.length];
  const busySegs = ((STATE && STATE.segments) || []).filter((s) =>
    ["排队中", "上传图片", "上传音频", "提交中", "生成中", "下载中"].includes(s.status)
  );
  if (busySegs.length > 0 && __DISPATCH_SWITCH_CONFIRM_TARGET !== "quick_cycle") {
    __DISPATCH_SWITCH_CONFIRM_TARGET = "quick_cycle";
    if (__DISPATCH_SWITCH_CONFIRM_TIMER) clearTimeout(__DISPATCH_SWITCH_CONFIRM_TIMER);
    showToast(`⚠️ 跑片中防误触：3 秒内再次点击顶栏通道胶囊确认切换为【${formatDispatchChannelsLabel(next)}】`, "warning");
    __DISPATCH_SWITCH_CONFIRM_TIMER = setTimeout(() => {
      __DISPATCH_SWITCH_CONFIRM_TARGET = "";
    }, 3200);
    return;
  }
  __DISPATCH_SWITCH_CONFIRM_TARGET = "";
  await onChangeDispatchStrategy(next);
}

async function onToggleAutoClaimBonus(checked) {
  try {
    const st = await window.h3Studio.saveWebSeatsSelection({ autoClaimDailyBonus: Boolean(checked) });
    STATE = st;
    renderAll(STATE);
  } catch (e) {
    showToast(e.message, "error");
  }
}

async function openChromeProfileByDir(profileDir) {
  try {
    await window.h3Studio.openChromeProfileWindow({ profileDir, url: "https://www.runninghub.ai/zh-tw" });
  } catch (e) {
    showToast(e.message, "error");
  }
}

async function addRhWebSandboxSeat() {
  const btn = document.getElementById("btnAddRhWebSandbox");
  try {
    if (btn) btn.disabled = true;
    const res = await window.h3Studio.createRhWebSandboxSeat({});
    if (res && res.state) {
      STATE = res.state;
      switchAccountPoolView("web");
      renderAll(STATE);
    }
  } catch (e) {
    showToast("新建内置独立账号失败: " + e.message, "error");
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function claimSingleSeatBonus(profileDir) {
  try {
    showToast(`正在后台进入福利中心为 [${profileDir}] 领取 30 积分...`, "info");
    const st = await window.h3Studio.claimWebSeatDailyBonus({ profileDir });
    STATE = st;
    renderAll(STATE);
  } catch (e) {
    showToast(e.message, "error");
  }
}

async function claimAllWebSeatBonuses() {
  const btn = document.getElementById("btnClaimAllWebCoins");
  const txt = document.getElementById("txtClaimAllWebCoins");
  try {
    if (btn) btn.disabled = true;
    if (txt) txt.textContent = "后台领福利中...";
    showToast("正在后台 8 路并发进入 RH 福利中心领取每日 30 积分，请稍候...", "info");
    const st = await window.h3Studio.claimWebSeatDailyBonus({ claimAll: true });
    STATE = st;
    renderAll(STATE);
  } catch (e) {
    showToast(e.message, "error");
  } finally {
    if (btn) btn.disabled = false;
    if (txt) txt.textContent = "领福利";
  }
}

async function toggleWebSeatDisable(profileDir, disabled) {
  try {
    const st = await window.h3Studio.updateWebSeatMeta({ profileDir, disabled });
    STATE = st;
    renderAll(STATE);
  } catch (e) {
    showToast(e.message, "error");
  }
}

async function removeWebSeatItem(profileDir) {
  try {
    const st = await window.h3Studio.updateWebSeatMeta({ profileDir, remove: true });
    STATE = st;
    renderAll(STATE);
  } catch (e) {
    showToast(e.message, "error");
  }
}

function applyChromeScanResult(res) {
  CHROME_SCAN_CACHE = (res && res.profiles) || [];
  CHROME_SCAN_SELECTED = new Set();
  CHROME_SCAN_PROTECTED = new Set();

  const hasAnyExistingImported = CHROME_SCAN_CACHE.some((p) => p.isImported);
  for (const p of CHROME_SCAN_CACHE) {
    if (p.isProtected) {
      CHROME_SCAN_PROTECTED.add(p.profileDir);
    } else if (hasAnyExistingImported) {
      if (p.isImported) CHROME_SCAN_SELECTED.add(p.profileDir);
    } else {
      // 首次扫描智能预勾选：默认勾上「用户1~N」跑片分身，自动不勾「动画 / 鸿图 / 您的 Chrome」等个人与管理号
      if (p.isWorkerSeries && !p.isPersonalHint) {
        CHROME_SCAN_SELECTED.add(p.profileDir);
      }
    }
  }

  const subEl = document.getElementById("chromeScanSubTitle");
  if (subEl) {
    const dirNote = res && res.userDataDir ? ` · 目录: ${res.userDataDir}` : "";
    subEl.textContent = `已扫描到本机 ${CHROME_SCAN_CACHE.length} 个 Chrome 分身 · 请勾选需要导入的账号${dirNote}`;
  }
  const resetBtn = document.getElementById("btnResetChromeDir");
  if (resetBtn) {
    resetBtn.style.display = res && res.isCustomDir ? "inline-flex" : "none";
  }
  renderChromeScannerList();
}

async function openChromeProfileScannerModal() {
  try {
    const res = await window.h3Studio.scanChromeProfiles();
    applyChromeScanResult(res);
    document.getElementById("chromeScannerModal").style.display = "flex";
  } catch (e) {
    showToast("扫描 Chrome 分身失败: " + e.message, "error");
  }
}

async function browseCustomChromeProfileDir() {
  try {
    const res = await window.h3Studio.scanChromeProfiles({ browse: true });
    if (res && res.canceled) return;
    applyChromeScanResult(res);
    showToast(`已从所选目录扫描到 ${(res && res.profiles ? res.profiles.length : 0)} 个浏览器分身`, "success");
  } catch (e) {
    showToast("选择浏览器目录失败: " + e.message, "error");
  }
}

async function resetCustomChromeProfileDir() {
  try {
    const res = await window.h3Studio.scanChromeProfiles({ reset: true });
    applyChromeScanResult(res);
    showToast("已恢复默认 Chrome 用户数据目录", "info");
  } catch (e) {
    showToast("恢复默认目录失败: " + e.message, "error");
  }
}

function toggleChromeScanSortMode() {
  CHROME_SCAN_SORT_NUMERIC = !CHROME_SCAN_SORT_NUMERIC;
  const btn = document.getElementById("btnChromeSortMode");
  if (btn) {
    btn.innerHTML = `<span>排序: ${CHROME_SCAN_SORT_NUMERIC ? "数字顺序 (1,2,3...)" : "Chrome 原序"}</span>`;
  }
  renderChromeScannerList();
}

function batchSelectChromeProfiles(mode) {
  if (mode === "none") {
    CHROME_SCAN_SELECTED.clear();
  } else if (mode === "all") {
    for (const p of CHROME_SCAN_CACHE) {
      if (!CHROME_SCAN_PROTECTED.has(p.profileDir)) {
        CHROME_SCAN_SELECTED.add(p.profileDir);
      }
    }
  } else if (mode === "workers") {
    CHROME_SCAN_SELECTED.clear();
    for (const p of CHROME_SCAN_CACHE) {
      if (!CHROME_SCAN_PROTECTED.has(p.profileDir) && p.isWorkerSeries && !p.isPersonalHint) {
        CHROME_SCAN_SELECTED.add(p.profileDir);
      }
    }
  } else if (mode === "rh") {
    CHROME_SCAN_SELECTED.clear();
    for (const p of CHROME_SCAN_CACHE) {
      if (!CHROME_SCAN_PROTECTED.has(p.profileDir) && p.connStatus === "connected" && !p.isPersonalHint) {
        CHROME_SCAN_SELECTED.add(p.profileDir);
      }
    }
  }
  renderChromeScannerList();
}

function onToggleChromeScanItem(profileDir) {
  if (CHROME_SCAN_PROTECTED.has(profileDir)) return;
  if (CHROME_SCAN_SELECTED.has(profileDir)) {
    CHROME_SCAN_SELECTED.delete(profileDir);
  } else {
    CHROME_SCAN_SELECTED.add(profileDir);
  }
  renderChromeScannerList();
}

function onToggleChromeProtectItem(profileDir, ev) {
  if (ev) ev.stopPropagation();
  if (CHROME_SCAN_PROTECTED.has(profileDir)) {
    CHROME_SCAN_PROTECTED.delete(profileDir);
  } else {
    CHROME_SCAN_PROTECTED.add(profileDir);
    CHROME_SCAN_SELECTED.delete(profileDir);
  }
  renderChromeScannerList();
}

function renderChromeScannerList() {
  const bodyEl = document.getElementById("chromeScannerListBody");
  if (!bodyEl) return;
  const kw = String(document.getElementById("chromeScanSearchInput")?.value || "").trim().toLowerCase();

  const items = [...CHROME_SCAN_CACHE];
  if (CHROME_SCAN_SORT_NUMERIC) {
    items.sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }));
  } else {
    items.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  }

  const filtered = items.filter((p) => {
    if (!kw) return true;
    return p.name.toLowerCase().includes(kw) || p.profileDir.toLowerCase().includes(kw) || (p.userName || "").toLowerCase().includes(kw);
  });

  // [26.11.08.3] 商业软件式的列表：固定列（勾选 / 头像 / 名称 / RH 登录 / 操作），长内容不撑开行，
  // 超出部分渐隐，鼠标移上去自动滚动显示全文，同时有完整信息的悬停提示
  const colHead = `<div class="csx-head"><span></span><span></span><span>浏览器分身</span><span>RunningHub 登录 · 余额 · 有效期</span><span style="text-align:right;">操作</span></div>`;
  const rows = filtered
    .map((p) => {
      const isProt = CHROME_SCAN_PROTECTED.has(p.profileDir);
      const isSel = !isProt && CHROME_SCAN_SELECTED.has(p.profileDir);
      const avatarHtml = renderChromeAvatarHtml(p, 26);
      const rawName = String(p.name || "").trim();
      const hasName = rawName && rawName.toLowerCase() !== String(p.profileDir || "").toLowerCase();
      const nameHtml = hasName ? escapeAttr(rawName) : `<span class="csx-noname">${escapeAttr(p.profileDir)}</span>`;

      const tags = [];
      if (hasName) tags.push(`<span class="csx-dir">${escapeAttr(p.profileDir)}</span>`);
      if (isProt) tags.push(`<span class="csx-tag is-lock">🔒 不导入</span>`);
      else if (p.isPersonalHint) tags.push(`<span class="csx-tag is-personal">个人/管理号</span>`);
      if (p.isImported) tags.push(`<span class="csx-tag is-imported">已导入</span>`);

      // RH 登录列：第一行邮箱（+昵称），第二行余额与有效期
      const masked = maskEmailInLabelUniform(p.rhAccountLabel || "");
      const mNick = masked.match(/^(.*?)\s*\((.+)\)\s*$/);
      const mail = mNick ? mNick[1] : masked;
      const nick = mNick ? mNick[2] : "";
      const coinsRaw = p.rhCoins !== undefined && p.rhCoins !== null ? String(p.rhCoins).trim() : "";
      const coinsNum = Number(coinsRaw);
      const daysM = String(p.tokenExpireText || "").match(/剩\s*(\d+)\s*天/);
      const days = daysM ? Number(daysM[1]) : null;
      let rhHtml = "";
      let rhTitle = "";
      if (p.connStatus === "connected") {
        const meta = [];
        if (coinsRaw !== "") meta.push(`<span class="csx-coin${coinsNum === 0 ? " is-zero" : ""}">🪙 ${escapeAttr(coinsRaw)} 币</span>`);
        if (days !== null) meta.push(`<span class="csx-days${days <= 3 ? " is-low" : ""}">剩 ${days} 天</span>`);
        else if (p.tokenExpireText) meta.push(`<span class="csx-days">${escapeAttr(p.tokenExpireText)}</span>`);
        rhHtml = `<div class="csx-line"><span class="state-dot dot-green"></span><span class="csx-scroll"><span class="csx-scroll-in">${escapeAttr(mail || "RH 账号")}${nick ? `<span class="csx-nick"> · ${escapeAttr(nick)}</span>` : ""}</span></span></div>
                  <div class="csx-meta">${meta.join("") || '<span class="csx-days">已登录</span>'}</div>`;
        rhTitle = `已连接：${masked || "RH 账号"}${coinsRaw !== "" ? `\n余额：${coinsRaw} 币` : ""}${p.tokenExpireText ? `\n登录：${p.tokenExpireText}` : ""}`;
      } else if (p.connStatus === "cached") {
        rhHtml = `<div class="csx-line"><span class="state-dot dot-amber-static"></span><span class="csx-scroll"><span class="csx-scroll-in">${escapeAttr(mail || "有 RH 缓存")}</span></span></div><div class="csx-meta"><span class="csx-days">有登录缓存，未确认</span></div>`;
        rhTitle = masked || "含 RH 缓存";
      } else if (p.connStatus === "expired") {
        rhHtml = `<div class="csx-line is-bad"><span class="state-dot dot-red-static"></span><span class="csx-scroll"><span class="csx-scroll-in">登录已过期</span></span></div><div class="csx-meta"><span class="csx-days">${escapeAttr(mail || "需重新登录")}</span></div>`;
        rhTitle = `${masked}\n${p.tokenExpireText || "登录已过期"}`;
      } else {
        rhHtml = `<div class="csx-line is-off"><span class="state-dot dot-red-static"></span><span>未登录 RH</span></div>`;
        rhTitle = p.rhAccountLabel || "未检测到 RunningHub 登录记录";
      }

      const cls = ["csx-row", isSel ? "is-sel" : "", isProt ? "is-prot" : ""].filter(Boolean).join(" ");
      return `<div class="${cls}" onclick="onToggleChromeScanItem('${jsAttr(p.profileDir)}')">
        <input type="checkbox" ${isSel ? "checked" : ""} ${isProt ? "disabled" : ""} onclick="event.stopPropagation(); onToggleChromeScanItem('${jsAttr(p.profileDir)}')" />
        <span class="csx-av">${avatarHtml}</span>
        <div class="csx-namecell">
          <div class="csx-name">${nameHtml}</div>
          <div class="csx-tags">${tags.join("")}</div>
        </div>
        <div class="csx-rh" title="${escapeAttr(rhTitle)}">${rhHtml}</div>
        <div class="csx-actions" onclick="event.stopPropagation()">
          <button type="button" class="csx-ibtn" onclick="openChromeProfileByDir('${jsAttr(p.profileDir)}')" title="打开看一眼：弹出这个浏览器窗口，确认是不是跑片号">
            <svg class="svg-ic"><use href="#ic-eye"></use></svg>
          </button>
          <button type="button" class="csx-ibtn${isProt ? " is-on" : ""}" onclick="onToggleChromeProtectItem('${jsAttr(p.profileDir)}', event)" title="${isProt ? "解除保护（之后可以勾选导入）" : "设为不导：私人号 / 公司管理号加保护锁，防止被误选导入"}">${isProt ? "🔓" : "🔒"}</button>
        </div>
      </div>`;
    })
    .join("");
  if (!CHROME_SCAN_CACHE.length) {
    bodyEl.innerHTML = `<div class="csx-empty" style="padding:28px 16px;display:flex;flex-direction:column;align-items:center;gap:10px;">
      <div style="font-size:13px;color:var(--text);">当前目录未扫描到 Chrome 浏览器分身</div>
      <div style="font-size:11.5px;color:var(--muted);max-width:520px;line-height:1.6;">如果您是自己单独建的浏览器多开文件夹（如放在 D 盘 / E 盘、独立 <code style="color:var(--blue-bright);">--user-data-dir</code> 目录或便携版 Chrome），请点击下方按钮手动选择您的浏览器分身总目录：</div>
      <button type="button" class="btn btn-primary" style="margin-top:4px;padding:6px 14px;font-size:12px;" onclick="browseCustomChromeProfileDir()">
        <svg class="svg-ic" style="width:13.5px;height:13.5px;"><use href="#ic-folder"></use></svg>
        <span>📂 手动选择浏览器分身文件夹</span>
      </button>
    </div>`;
  } else {
    bodyEl.innerHTML = filtered.length ? colHead + rows : `<div class="csx-empty">没有匹配「${escapeAttr(kw)}」的分身</div>`;
  }
  // 只有真的放不下的文字才在鼠标移上去时滚动（弹窗显示出来以后再量宽度，隐藏时量出来都是 0）
  const measureScroll = () =>
    bodyEl.querySelectorAll(".csx-scroll").forEach((box) => {
      const inner = box.firstElementChild;
      if (!inner || !box.clientWidth) return;
      const over = inner.scrollWidth - box.clientWidth;
      box.classList.toggle("can-scroll", over > 4);
      if (over > 4) {
        box.style.setProperty("--csx-shift", `-${over + 6}px`);
        box.style.setProperty("--csx-dur", `${Math.min(6, Math.max(1.6, over / 40)).toFixed(1)}s`);
      }
    });
  requestAnimationFrame(() => requestAnimationFrame(measureScroll));

  const statEl = document.getElementById("chromeScannerStatText");
  if (statEl) {
    const unselCnt = CHROME_SCAN_CACHE.length - CHROME_SCAN_SELECTED.size;
    statEl.textContent = `共 ${CHROME_SCAN_CACHE.length} 个分身：已勾选导入 ${CHROME_SCAN_SELECTED.size} 个 · 不导入 ${unselCnt} 个（含保护锁 ${CHROME_SCAN_PROTECTED.size} 个）`;
  }
}

async function confirmSaveChromeSeats() {
  try {
    const st = await window.h3Studio.saveWebSeatsSelection({
      selectedProfiles: [...CHROME_SCAN_SELECTED],
      protectedProfiles: [...CHROME_SCAN_PROTECTED],
    });
    STATE = st;
    document.getElementById("chromeScannerModal").style.display = "none";
    switchAccountPoolView("web");
    renderAll(STATE);
  } catch (e) {
    showToast("保存分身坐席失败: " + e.message, "error");
  }
}

let CUSTOM_NODE_FIELDS_CACHE = [];
let CLOUD_NODES_INSPECTED = [];
let LATEST_MANUAL_TASKS_FOR_DISPATCH = [];

function normalizeDispatchEngineKey(rawEngine, stageLabel = "") {
  const e = String(rawEngine || "").trim().toLowerCase();
  const s = String(stageLabel || "");
  if (e === "rh_enhanced" || /rh[-_ ]?enhanced|福利/i.test(s)) return "rh_enhanced";
  if (e === "rh_web" || e === "web" || /网页号|网页通道/i.test(s)) return "web";
  if (e === "rh_api" || e === "api" || /rh\s*api|密钥/i.test(s)) return "api";
  if (e === "vids" || /google\s*vids|\bvids\b/i.test(s)) return "vids";
  if (e === "higgsfield" || e === "hf" || /higgsfield/i.test(s)) return "higgsfield";
  if (e === "flow" || /flow/i.test(s)) return "flow";
  if (e === "dreamina" || /dreamina|即梦|seedance/i.test(s)) return "dreamina";
  if (e === "colab" || /colab/i.test(s)) return "colab";
  return "";
}

function collectWorkingDispatchEngines(st, manualTasksOverride = null) {
  const working = new Set();
  const activeStatuses = new Set(["running", "生成中", "提交中", "下载中", "云端生成中", "上传中"]);
  const segs = Array.isArray(st && st.segments) ? st.segments : [];
  for (const seg of segs) {
    if (!seg || !activeStatuses.has(String(seg.status || "").trim())) continue;
    const key = normalizeDispatchEngineKey(seg.engine || seg.channel || seg.usedChannel, seg.stageLabel);
    if (key) working.add(key);
  }
  const mTasks = Array.isArray(manualTasksOverride)
    ? manualTasksOverride
    : Array.isArray(LATEST_MANUAL_TASKS_FOR_DISPATCH) && LATEST_MANUAL_TASKS_FOR_DISPATCH.length
    ? LATEST_MANUAL_TASKS_FOR_DISPATCH
    : window.CanvasStudio && window.CanvasStudio.state && Array.isArray(window.CanvasStudio.state.manualTasks)
    ? window.CanvasStudio.state.manualTasks
    : [];
  for (const t of mTasks) {
    if (!t || !activeStatuses.has(String(t.status || "").trim())) continue;
    const key = normalizeDispatchEngineKey(t.engine, t.stageLabel);
    if (key) working.add(key);
  }
  return working;
}

function syncDispatchWorkingIndicators(manualTasksOverride = null) {
  const working = collectWorkingDispatchEngines(typeof STATE !== "undefined" ? STATE : null, manualTasksOverride);
  const map = [
    ["btnStratWebOnly", "web"],
    ["btnStratApiOnly", "api"],
    ["btnStratFlowOnly", "flow"],
    ["btnStratVids", "vids"],
    ["btnStratColabOnly", "colab"],
    ["btnStratRhEnhanced", "rh_enhanced"],
    ["btnStratDreamina", "dreamina"],
    ["btnStratHiggsfield", "higgsfield"],
  ];
  for (const [id, key] of map) {
    const el = document.getElementById(id);
    if (el) el.classList.toggle("is-working", working.has(key));
  }
}

(function bindDispatchWorkingManualListener() {
  try {
    if (window.h3Studio && typeof window.h3Studio.onManualUpdated === "function") {
      window.h3Studio.onManualUpdated((mState) => {
        LATEST_MANUAL_TASKS_FOR_DISPATCH = Array.isArray(mState && mState.tasks) ? mState.tasks : [];
        syncDispatchWorkingIndicators(LATEST_MANUAL_TASKS_FOR_DISPATCH);
      });
    }
  } catch {}
})();
