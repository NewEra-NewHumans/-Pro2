"use strict";

/**
 * 统一身份账号池（Identity Hub）渲染视图（沙盒独立实验版）
 * - 单一「账号中心」+ 顶部平台筛选胶囊（全部 / Flow / Vids / GPT / RH / Grok）
 * - 支持 Google 全能号（Flow / Vids / GPT / RH 共用同一 Google 账号，后台自动检测登录态、
 *   填了邮箱+密码+两步密钥时掉登录自动重登，不用打开沙盒一键打通）与 单平台独立小号 双轨并存
 * - 零 alert/confirm，删除采用原位两步确认
 */

(function () {
  const PLATFORM_META = {
    flow: { label: "Flow", name: "Google Flow", unit: "点" },
    vids: { label: "Vids", name: "Google Vids", unit: "条" },
    gpt: { label: "GPT", name: "ChatGPT", unit: "次" },
    rh: { label: "RH", name: "RunningHub", unit: "币" },
    grok: { label: "Grok", name: "Grok", unit: "次" },
  };
  const PLATFORM_ORDER = ["flow", "vids", "gpt", "rh", "grok"];

  const VIEW_MODE_STORAGE_KEY = "h3_ihub_view_mode_v1";
  const state = {
    filter: "all",
    viewMode: (function () {
      try {
        return localStorage.getItem(VIEW_MODE_STORAGE_KEY) === "card" ? "card" : "list";
      } catch {
        return "list";
      }
    })(),
    data: null,
    scanningCredits: false,
    checkingLoginIds: {},
    armedDeleteId: "",
    armedDeleteTimer: null,
    armedVidsResetId: "",
    armedVidsResetTimer: null,
  };

  function setViewMode(mode) {
    state.viewMode = mode === "card" ? "card" : "list";
    try {
      localStorage.setItem(VIEW_MODE_STORAGE_KEY, state.viewMode);
    } catch {}
    render();
  }

  function escHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function escJsAttr(s) {
    return escHtml(
      String(s || "")
        .replace(/\\/g, "\\\\")
        .replace(/'/g, "\\'")
        .replace(/\r/g, "")
        .replace(/\n/g, " ")
    );
  }

  function toast(msg, type = "info") {
    if (typeof window.showToast === "function") {
      window.showToast(msg, type);
    }
  }

  const AUTO_REFRESH_GAP_MS = 10000;
  let _refreshInFlight = null;
  let _refreshAgain = false;
  let _forceNext = false;
  let _lastRefreshAt = 0;

  // 状态推送触发的自动刷新：跑片时每秒好几次，最多 10 秒真正查一次；用户自己点的走 refresh()，不受限制
  function refreshAuto() {
    if (state.data && Date.now() - _lastRefreshAt < AUTO_REFRESH_GAP_MS) return _refreshInFlight;
    return refresh();
  }

  async function refresh(opts = {}) {
    if (!window.h3Studio || typeof window.h3Studio.identityHubList !== "function") return;
    if (opts.force) _forceNext = true;
    if (_refreshInFlight) {
      // 上一次还没回来时又点了别的分类：排一次补查，避免显示成旧分类、像没点到
      _refreshAgain = true;
      return _refreshInFlight;
    }
    _refreshInFlight = (async () => {
      do {
        _refreshAgain = false;
        const forceProbe = _forceNext;
        _forceNext = false;
        _lastRefreshAt = Date.now();
        try {
          const extraFlowAccounts = Array.isArray(window.FLOW_ACCOUNTS_LIST)
            ? window.FLOW_ACCOUNTS_LIST
            : typeof FLOW_ACCOUNTS_LIST !== "undefined" && Array.isArray(FLOW_ACCOUNTS_LIST)
            ? FLOW_ACCOUNTS_LIST
            : [];
          const res = await window.h3Studio.identityHubList({
            filterPlatform: state.filter,
            extraFlowAccounts,
            forceProbe,
          });
          if (res && res.ok) {
            state.data = res;
            render();
          }
        } catch (e) {
          toast(`加载统一账号中心失败: ${e.message || e}`, "error");
        }
      } while (_refreshAgain);
    })().finally(() => {
      _refreshInFlight = null;
    });
    return _refreshInFlight;
  }

  function syncLedgerTabs(activeKey) {
    const scene = document.getElementById("accEngineFlipScene");
    if (!scene) return;
    const btns = Array.from(scene.querySelectorAll(".acc-engine-tab-btn[data-ledger-key]"));
    let activeBtn = btns.find((b) => b.getAttribute("data-ledger-key") === activeKey) || btns[0];
    btns.forEach((b) => b.classList.toggle("is-ledger-active", b === activeBtn));
    if (activeBtn) {
      scene.style.setProperty("--ihub-slider-x", `${activeBtn.offsetLeft}px`);
      scene.style.setProperty("--ihub-slider-w", `${activeBtn.offsetWidth}px`);
    }
  }

  function selectLedgerTab(platform) {
    state.filter = platform || "all";
    if (typeof window.switchPlatformEngine === "function") {
      window.switchPlatformEngine("hub");
    }
    syncLedgerTabs(`hub:${state.filter}`);
    refresh();
  }

  function setFilter(platform) {
    selectLedgerTab(platform);
  }

  // 内容没变就不重画：否则按钮会在鼠标按下和松开之间被换掉，点了没反应
  const _lastHtml = new WeakMap();
  function setHtml(el, html) {
    if (_lastHtml.get(el) === html && el.childElementCount > 0) return;
    _lastHtml.set(el, html);
    el.innerHTML = html;
  }

  function render() {
    const headerEl = document.getElementById("accHeaderIdentityHub");
    const bodyEl = document.getElementById("accBodyIdentityHub");
    if (!headerEl || !bodyEl || !state.data) return;

    const { summary, accounts } = state.data;
    const byP = (summary && summary.byPlatform) || {};

    const setTxt = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val ?? 0);
    };
    setTxt("badgeHubAll", summary ? summary.total : 0);
    setTxt("badgeHubFlow", byP.flow ? byP.flow.enabled : 0);
    setTxt("badgeHubVids", byP.vids ? byP.vids.enabled : 0);
    setTxt("badgeHubGpt", byP.gpt ? byP.gpt.enabled : 0);
    setTxt("badgeHubGrok", byP.grok ? byP.grok.enabled : 0);

    if (typeof ACTIVE_PLATFORM_ENGINE === "undefined" || ACTIVE_PLATFORM_ENGINE === "hub") {
      requestAnimationFrame(() => syncLedgerTabs(`hub:${state.filter}`));
    }

    setHtml(headerEl, `
      <div class="ihub-toolbar" style="justify-content:space-between;">
        <div class="ihub-view-switch" role="tablist" aria-label="视图排版切换">
          <button type="button" class="ihub-view-btn ${state.viewMode === "list" ? "is-active" : ""}" onclick="window.IdentityHubUI.setViewMode('list')">☰ 列表</button>
          <button type="button" class="ihub-view-btn ${state.viewMode === "card" ? "is-active" : ""}" onclick="window.IdentityHubUI.setViewMode('card')">▦ 卡片</button>
        </div>
        ${state.filter === "flow" && typeof buildFlowParamBarHtml === "function" ? buildFlowParamBarHtml() : ""}
        <div class="ihub-actions">
          <button type="button" class="ihub-btn" onclick="window.IdentityHubUI.testDispatchParams()">
            ⚡ 实测调度参数
          </button>
          <button type="button" class="ihub-btn" onclick="window.IdentityHubUI.importLegacy()">
            📥 同步 RH 老席位
          </button>
          ${
            state.filter === "flow" || state.filter === "all"
              ? `<button type="button" class="ihub-btn" id="ihubScanFlowCreditsBtn" onclick="window.IdentityHubUI.scanFlowCredits()" ${
                  state.scanningCredits ? "disabled" : ""
                }>
            ${state.scanningCredits ? "扫描中..." : "扫描点数"}
          </button>`
              : ""
          }
          <button type="button" class="ihub-btn" onclick="window.IdentityHubUI.refresh({ force: true })">
            🔄 刷新
          </button>
          <button type="button" class="ihub-btn ihub-btn-primary" onclick="window.IdentityHubUI.openCreateModal()">
            ＋ 新建账号
          </button>
        </div>
      </div>
    `);

    if (!accounts || accounts.length === 0) {
      setHtml(bodyEl, `
        <div class="ihub-grid">
          <div class="ihub-empty">
            <div style="font-size:15px;font-weight:700;color:#e2e8f0;margin-bottom:8px;">
              还没有沙盒统一账号
            </div>
            <div style="font-size:12.5px;margin-bottom:16px;">
              点「＋ 新建账号」创建一个 Google 全能号：填邮箱、密码和两步密钥后，系统会在后台自动检测 Flow / Vids / GPT / RH 的登录态，掉登录时自动重登，不用打开沙盒逐个打通。也可以点「从正式版只读导入」先镜像老账号。
            </div>
            <div style="display:inline-flex;gap:10px;">
              <button type="button" class="ihub-btn ihub-btn-primary" onclick="window.IdentityHubUI.openCreateModal()">＋ 新建 Google 全能号</button>
              <button type="button" class="ihub-btn" onclick="window.IdentityHubUI.importLegacy()">📥 从正式版只读导入</button>
            </div>
          </div>
        </div>
      `);
      return;
    }

    if (state.viewMode === "list") {
      const rowsHtml = accounts
        .map((acc) => {
          const isArmed = state.armedDeleteId === acc.id;
          const capsHtml = PLATFORM_ORDER.map((pk) => {
            const p = (acc.platforms && acc.platforms[pk]) || {};
            const meta = PLATFORM_META[pk];
            const isReady = p.bound && p.enabled && !p.inCooldown;
            const cls = p.inCooldown ? "is-cooldown" : isReady ? "is-ready" : "";
            const dotCls = p.inCooldown ? "cooldown" : p.bound ? "ready" : "unbound";
            const vidsRemaining =
              pk === "vids" && p.vidsQuota && p.vidsQuota.remainingText ? String(p.vidsQuota.remainingText) : "";
            const quotaTxt = vidsRemaining
              ? ` ${vidsRemaining}`
              : isReady && p.quota !== null && p.quota !== undefined
              ? ` ${p.quota}${meta.unit}`
              : "";
            const resetAttr =
              pk === "vids"
                ? ` oncontextmenu="event.preventDefault(); window.IdentityHubUI.resetVidsQuota('${escJsAttr(acc.id)}')"`
                : "";
            const capTitle =
              pk === "vids"
                ? `点击切换【${meta.name}】启用状态（右键重置本月 Vids 用量）`
                : `点击切换【${meta.name}】启用状态`;
            return `
              <button type="button" class="ihub-mini-cap ${cls}"
                title="${escHtml(capTitle)}"
                onclick="window.IdentityHubUI.togglePlatform('${escHtml(acc.id)}', '${pk}', ${!p.enabled}, ${Boolean(p.bound)})"${resetAttr}>
                <span class="ihub-dot ${dotCls}"></span>
                <span>${meta.label}${escHtml(quotaTxt)}</span>
              </button>`;
          }).join("");

          const totpHtml =
            acc.hasTotp && acc.totp
              ? `<button type="button" class="ihub-row-totp-pill" title="点击复制两步验证码（右键修改）"
                  onclick="window.IdentityHubUI.copyAccountTotp('${escJsAttr(acc.id)}')"
                  oncontextmenu="event.preventDefault(); window.IdentityHubUI.openBindTotpModal('${escJsAttr(acc.id)}', '${escJsAttr(acc.label)}')">
                  <span>🔐 ${escHtml(acc.totp.formatted)}</span>
                </button>`
              : `<button type="button" class="ihub-row-btn-ghost" title="绑定两步验证密钥"
                  onclick="window.IdentityHubUI.openBindTotpModal('${escJsAttr(acc.id)}', '${escJsAttr(acc.label)}')">
                  🔐 两步验证
                </button>`;

          return `
            <div class="ihub-list-row">
              <div class="ihub-row-id">
                <div class="ihub-row-name">${escHtml(acc.label)}</div>
                <div class="ihub-row-email">${escHtml(acc.googleEmail || "未填邮箱")}</div>
              </div>
              <div class="ihub-row-caps">${capsHtml}</div>
              <div class="ihub-row-totp">${totpHtml}</div>
              <div class="ihub-row-actions">
                <button type="button" class="ihub-btn ihub-btn-primary" style="padding:5px 11px;font-size:12px;"
                  ${state.checkingLoginIds[acc.id] ? "disabled" : ""}
                  title="后台自动检测各平台登录态，掉登录时用已保存的邮箱/密码/两步密钥自动重登"
                  onclick="window.IdentityHubUI.checkLogin('${escHtml(acc.id)}')">
                  ${state.checkingLoginIds[acc.id] ? "检测中..." : "检测/自动登录"}
                </button>
                <button type="button" class="ihub-row-btn-ghost" title="打开该账号的浏览器窗口（手动处理验证时用）"
                  onclick="window.IdentityHubUI.openOnboarding('${escHtml(acc.id)}')">
                  打开
                </button>
                <button type="button" class="ihub-row-btn-ghost" title="巡检登录状态"
                  onclick="window.IdentityHubUI.probeAccount('${escHtml(acc.id)}')">
                  巡检
                </button>
                <button type="button" class="ihub-row-btn-ghost is-del ${isArmed ? "is-armed" : ""}"
                  onclick="window.IdentityHubUI.deleteAccount('${escHtml(acc.id)}')">
                  ${isArmed ? "确认" : "删除"}
                </button>
              </div>
            </div>`;
        })
        .join("");
      setHtml(bodyEl, `<div class="ihub-list">${rowsHtml}</div>`);
      return;
    }

    const cardsHtml = accounts
      .map((acc) => {
        const isHub = acc.type === "google_hub";
        const typeBadge = isHub
          ? `<span class="ihub-type-tag is-hub">🌐 Google 全能号</span>`
          : `<span class="ihub-type-tag is-single">🎯 ${(PLATFORM_META[acc.singlePlatform] || {}).label || "单平台"} 独立小号</span>`;

        const runBadge =
          acc.runtime && acc.runtime.browserRunning
            ? `<span class="ihub-num" style="background:rgba(16,185,129,0.2);color:#6ee7b7;">● 沙盒运行中</span>`
            : `<span class="ihub-num">休眠 · 0 内存</span>`;

        const capsHtml = PLATFORM_ORDER.map((pk) => {
          const p = (acc.platforms && acc.platforms[pk]) || {};
          const meta = PLATFORM_META[pk];
          const isReady = p.bound && p.enabled && !p.inCooldown;
          const statusCls = p.inCooldown
            ? "is-cooldown"
            : isReady
            ? "is-ready"
            : !p.enabled
            ? "is-disabled"
            : "";
          const dotCls = p.inCooldown ? "cooldown" : p.bound ? "ready" : p.enabled ? "needs_login" : "unbound";
          const vidsRemaining =
            pk === "vids" && p.vidsQuota && p.vidsQuota.remainingText ? String(p.vidsQuota.remainingText) : "";
          const statText = p.inCooldown
            ? `冷却 ${p.cooldownRemainingSec}s`
            : vidsRemaining
            ? vidsRemaining
            : p.bound
            ? p.quota !== null && p.quota !== undefined
              ? `${p.quota}${meta.unit}`
              : p.tier || "已登录"
            : p.enabled
            ? "待登录"
            : "未启用";
          const resetAttr =
            pk === "vids"
              ? ` oncontextmenu="event.preventDefault(); window.IdentityHubUI.resetVidsQuota('${escJsAttr(acc.id)}')"`
              : "";
          const capTitle =
            pk === "vids"
              ? `点击切换【${meta.name}】启用状态（右键重置本月 Vids 用量）`
              : `点击切换【${meta.name}】启用状态`;

          return `
            <button type="button" class="ihub-cap-chip ${statusCls}"
              title="${escHtml(capTitle)}"
              onclick="window.IdentityHubUI.togglePlatform('${escHtml(acc.id)}', '${pk}', ${!p.enabled}, ${Boolean(p.bound)})"${resetAttr}>
              <span class="ihub-cap-left">
                <span class="ihub-dot ${dotCls}"></span>
                <strong>${meta.label}</strong>
              </span>
              <span class="ihub-cap-stat">${escHtml(statText)}</span>
            </button>`;
        }).join("");

        const isArmed = state.armedDeleteId === acc.id;
        return `
          <div class="ihub-card">
            <div class="ihub-card-head">
              <div>
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  ${typeBadge}
                  <span class="ihub-num">:${acc.cdpPort}</span>
                  ${acc.importedFromLegacy ? `<span class="ihub-num">只读镜像</span>` : ""}
                </div>
                <div class="ihub-card-title">${escHtml(acc.label)}</div>
                <div class="ihub-card-meta">
                  ${escHtml(acc.googleEmail || "未填邮箱")} ${acc.proxy && acc.proxy.mode === "custom" ? `· 代理 ${escHtml(acc.proxy.url)}` : "· 直连"}
                </div>
              </div>
              ${runBadge}
            </div>

            <div class="ihub-caps">${capsHtml}</div>

            ${
              acc.hasTotp && acc.totp
                ? `<div class="ihub-totp-bar">
                    <button type="button" class="ihub-totp-copy-btn" title="点击一键复制 2FA 验证码"
                      onclick="window.IdentityHubUI.copyAccountTotp('${escJsAttr(acc.id)}')">
                      <span>🔐 ${escHtml(acc.totp.formatted)}</span>
                      <span class="ihub-num">${acc.totp.remainingSec}s</span>
                    </button>
                    <button type="button" class="ihub-btn" style="padding:3px 8px;font-size:11px;"
                      onclick="window.IdentityHubUI.openBindTotpModal('${escJsAttr(acc.id)}', '${escJsAttr(acc.label)}')">
                      修改两步验证
                    </button>
                  </div>`
                : ""
            }

            <div class="ihub-card-foot">
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button type="button" class="ihub-btn ihub-btn-primary" style="padding:6px 11px;font-size:12px;"
                  ${state.checkingLoginIds[acc.id] ? "disabled" : ""}
                  title="后台自动检测各平台登录态，掉登录时用已保存的邮箱/密码/两步密钥自动重登"
                  onclick="window.IdentityHubUI.checkLogin('${escHtml(acc.id)}')">
                  ${state.checkingLoginIds[acc.id] ? "⏳ 检测中..." : "🔑 检测/自动登录"}
                </button>
                <button type="button" class="ihub-btn" style="padding:6px 10px;font-size:12px;"
                  title="打开该账号的浏览器窗口（手动处理验证时用）"
                  onclick="window.IdentityHubUI.openOnboarding('${escHtml(acc.id)}')">
                  打开
                </button>
                <button type="button" class="ihub-btn" style="padding:6px 10px;font-size:12px;"
                  onclick="window.IdentityHubUI.probeAccount('${escHtml(acc.id)}')">
                  🔍 巡检
                </button>
                ${
                  acc.platforms && acc.platforms.vids
                    ? `<button type="button" class="ihub-btn" style="padding:6px 10px;font-size:12px;"
                        title="把这个账号本月已用的 Vids 额度清零（本地账本）"
                        onclick="window.IdentityHubUI.resetVidsQuota('${escJsAttr(acc.id)}')">
                        ${state.armedVidsResetId === acc.id ? "确认重置用量?" : "重置Vids用量"}
                      </button>`
                    : ""
                }
                ${
                  acc.hasTotp
                    ? ""
                    : `<button type="button" class="ihub-btn" style="padding:6px 10px;font-size:12px;"
                        onclick="window.IdentityHubUI.openBindTotpModal('${escJsAttr(acc.id)}', '${escJsAttr(acc.label)}')">
                        🔐 两步验证
                      </button>`
                }
              </div>
              <button type="button" class="ihub-btn ihub-btn-danger ${isArmed ? "is-armed" : ""}"
                style="padding:6px 10px;font-size:12px;"
                onclick="window.IdentityHubUI.deleteAccount('${escHtml(acc.id)}')">
                ${isArmed ? "确认删除" : "删除"}
              </button>
            </div>
          </div>`;
      })
      .join("");

    setHtml(bodyEl, `<div class="ihub-grid">${cardsHtml}</div>`);
  }

  function openCreateModal() {
    closeCreateModal();
    const wrap = document.createElement("div");
    wrap.id = "ihubCreateModal";
    wrap.className = "ihub-modal-backdrop";
    wrap.innerHTML = `
      <div class="ihub-modal" onclick="event.stopPropagation()">
        <h3>新建统一身份账号（沙盒独立）</h3>
        <div class="ihub-field">
          <label>账号类型</label>
          <div class="ihub-type-choices">
            <button type="button" id="ihubOptHub" class="ihub-type-choice is-selected" onclick="window.IdentityHubUI._selectModalType('google_hub')">
              <div style="font-weight:700;font-size:13px;">🌐 Google 全能号</div>
              <div style="font-size:11px;color:#94a3b8;margin-top:3px;">Flow / Vids / GPT / RH 共用，自动检测/自动登录</div>
            </button>
            <button type="button" id="ihubOptSingle" class="ihub-type-choice" onclick="window.IdentityHubUI._selectModalType('single_platform')">
              <div style="font-weight:700;font-size:13px;">🎯 单平台独立小号</div>
              <div style="font-size:11px;color:#94a3b8;margin-top:3px;">非 Google 或纯 RH 积分号</div>
            </button>
          </div>
        </div>
        <div class="ihub-field" id="ihubSinglePlatformField" style="display:none;">
          <label>绑定单一平台</label>
          <select id="ihubSinglePlatformSelect">
            <option value="rh">RunningHub (RH)</option>
            <option value="flow">Google Flow</option>
            <option value="vids">Google Vids</option>
            <option value="gpt">ChatGPT (GPT)</option>
            <option value="grok">Grok</option>
          </select>
        </div>
        <div class="ihub-field">
          <label>备注名称</label>
          <input id="ihubInputLabel" type="text" placeholder="例如：主力 01 / 备用号 A" />
        </div>
        <div class="ihub-field">
          <label>Google 邮箱（自动登录用）</label>
          <input id="ihubInputEmail" type="email" placeholder="alice@gmail.com" autocomplete="off" />
        </div>
        <div class="ihub-field">
          <label>Google 密码（可选，自动登录用，本机加密存）</label>
          <input id="ihubCreatePassword" type="password" placeholder="掉登录时自动重登用，留空则只检测不自动登录" autocomplete="new-password" />
        </div>
        <div class="ihub-field">
          <label>专属代理出口（可选，留空走直连）</label>
          <input id="ihubInputProxy" type="text" placeholder="http://127.0.0.1:7890 或 socks5://..." />
        </div>
        <div class="ihub-field">
          <label>两步验证密钥（可选，本机加密存盘）</label>
          <input id="ihubInputTotp" type="text" placeholder="例如：JUW6 O55D P6I3 3QU4..." autocomplete="off" />
        </div>
        <div style="font-size:12px;color:#94a3b8;margin-top:10px;line-height:1.6;">
          创建后点账号旁的「检测/自动登录」：系统在后台逐个平台检测登录态，掉登录时用这里的邮箱、密码和两步密钥自动重登，不用打开沙盒逐个打通。密码和两步密钥只在本机加密保存。Google 弹出人机验证时，才需要点「打开」手动处理一次。
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:16px;">
          <button type="button" class="ihub-btn" onclick="window.IdentityHubUI.closeCreateModal()">取消</button>
          <button type="button" class="ihub-btn ihub-btn-primary" onclick="window.IdentityHubUI.submitCreateModal()">创建账号</button>
        </div>
      </div>
    `;
    wrap.dataset.selectedType = "google_hub";
    wrap.addEventListener("click", closeCreateModal);
    document.body.appendChild(wrap);
    const input = document.getElementById("ihubInputLabel");
    if (input) input.focus();
  }

  function _selectModalType(t) {
    const wrap = document.getElementById("ihubCreateModal");
    if (!wrap) return;
    wrap.dataset.selectedType = t;
    const optHub = document.getElementById("ihubOptHub");
    const optSingle = document.getElementById("ihubOptSingle");
    const singleField = document.getElementById("ihubSinglePlatformField");
    if (optHub) optHub.classList.toggle("is-selected", t === "google_hub");
    if (optSingle) optSingle.classList.toggle("is-selected", t === "single_platform");
    if (singleField) singleField.style.display = t === "single_platform" ? "flex" : "none";
  }

  function closeCreateModal() {
    const el = document.getElementById("ihubCreateModal");
    if (el) el.remove();
  }

  async function submitCreateModal() {
    const wrap = document.getElementById("ihubCreateModal");
    if (!wrap) return;
    const type = wrap.dataset.selectedType || "google_hub";
    const singlePlatform = (document.getElementById("ihubSinglePlatformSelect") || {}).value || "rh";
    const label = (document.getElementById("ihubInputLabel") || {}).value || "";
    const googleEmail = (document.getElementById("ihubInputEmail") || {}).value || "";
    const password = (document.getElementById("ihubCreatePassword") || {}).value || "";
    const proxyUrl = (document.getElementById("ihubInputProxy") || {}).value || "";
    const totpSecret = (document.getElementById("ihubInputTotp") || {}).value || "";

    const res = await window.h3Studio.identityHubCreate({
      type,
      singlePlatform,
      label,
      googleEmail,
      password,
      proxyUrl,
      totpSecret,
    });
    if (res && res.ok) {
      closeCreateModal();
      toast(`已创建账号【${res.account.label}】，点「检测/自动登录」即可在后台检测并自动登录各平台`, "success");
      refresh();
    } else {
      toast((res && res.error) || "创建失败", "error");
    }
  }

  async function togglePlatform(id, platform, nextEnabled, currentlyBound) {
    const res = await window.h3Studio.identityHubTogglePlatform({
      id,
      platform,
      enabled: nextEnabled,
      bound: currentlyBound,
    });
    if (res && res.ok) {
      toast(`${(PLATFORM_META[platform] || {}).label || platform} 已${nextEnabled ? "启用" : "停用"}`, "info");
      refresh();
    }
  }

  async function openOnboarding(id) {
    const res = await window.h3Studio.identityHubOpenOnboarding({ id });
    if (res && res.ok) {
      toast(`已打开该账号的浏览器窗口（端口 ${res.cdpPort}），手动处理完验证后回到这里点「检测/自动登录」确认状态`, "success");
      refresh();
    } else {
      toast((res && res.error) || "打开沙盒失败", "error");
    }
  }

  async function scanFlowCredits(targetLegacyFlowId = "") {
    if (state.scanningCredits) return;
    if (typeof verifyAllFlowAccounts !== "function") {
      toast("当前环境未加载 Flow 点数扫描模块", "error");
      return;
    }
    state.scanningCredits = true;
    render();
    try {
      await verifyAllFlowAccounts(false, targetLegacyFlowId || "");
    } catch (err) {
      toast(`扫描 Flow 点数失败：${(err && err.message) || String(err)}`, "error");
    } finally {
      state.scanningCredits = false;
      await refresh();
    }
  }


  // 后台检测各平台登录态并在掉登录时自动重登（主进程 identityHubCheckLogin 执行，不打开沙盒窗口）
  async function checkLogin(id) {
    if (!id || state.checkingLoginIds[id]) return;
    if (!window.h3Studio || typeof window.h3Studio.identityHubCheckLogin !== "function") {
      toast("当前版本还没有自动登录接口，请先升级工作台后再试", "warning");
      return;
    }
    state.checkingLoginIds[id] = true;
    render();
    try {
      const res = await window.h3Studio.identityHubCheckLogin({ id, autoLogin: true });
      const plats =
        (res && res.platforms) ||
        (res && res.results) ||
        (res && res.account && res.account.platforms) ||
        {};
      const statusText = (p) => {
        if (!p) return "未检测";
        if (typeof p === "string") return p;
        const st = String(p.status || "").toLowerCase();
        if (p.bound || st === "ready" || st === "logged_in" || st === "ok") return "已登录";
        if (st === "needs_login" || st === "signed_out" || st === "signedout") return "待登录";
        if (st === "manual" || st === "needs_manual" || p.needsManual) return "需手动验证";
        if (st === "cooldown") return "冷却中";
        if (st === "unbound" || st === "disabled") return "未启用";
        return st || "未知";
      };
      const parts = PLATFORM_ORDER.filter((pk) => plats[pk]).map(
        (pk) => `${PLATFORM_META[pk].label} ${statusText(plats[pk])}`
      );
      const detected =
        res && Array.isArray(res.detectedPlatforms) && res.detectedPlatforms.length
          ? res.detectedPlatforms.map((k) => (PLATFORM_META[k] || {}).label || k).join(" / ")
          : "";
      const summary =
        (res && (res.summary || res.message)) ||
        (parts.length ? parts.join(" · ") : detected ? `已登录：${detected}` : "");
      if (res && res.ok) {
        toast(summary ? `检测完成：${summary}` : "检测完成，各平台登录态已刷新", "success");
      } else if (res && (res.needsManual || res.manualRequired)) {
        toast(
          `自动登录被 Google 验证拦下${summary ? `（${summary}）` : ""}，请点「打开」手动处理一次，再点「检测/自动登录」`,
          "warning"
        );
      } else {
        toast((res && res.error) || (summary ? `检测完成：${summary}` : "检测未完成，请稍后再试"), res && res.error ? "error" : "info");
      }
    } catch (e) {
      toast(`检测/自动登录失败：${(e && e.message) || e}`, "error");
    } finally {
      delete state.checkingLoginIds[id];
      await refresh();
      render();
    }
  }

  // 重置该账号本月 Vids 本地用量账本（两步确认，防右键误触）
  async function resetVidsQuota(id) {
    if (!id) return;
    if (!window.h3Studio || typeof window.h3Studio.identityHubVidsQuota !== "function") {
      toast("当前版本还没有 Vids 用量重置接口，请先升级工作台后再试", "warning");
      return;
    }
    if (state.armedVidsResetId !== id) {
      state.armedVidsResetId = id;
      if (state.armedVidsResetTimer) clearTimeout(state.armedVidsResetTimer);
      state.armedVidsResetTimer = setTimeout(() => {
        state.armedVidsResetId = "";
        render();
      }, 3500);
      render();
      toast("再点一次「确认重置用量?」（或再右键 Vids 一次）即可清零本月 Vids 用量", "info");
      return;
    }
    state.armedVidsResetId = "";
    if (state.armedVidsResetTimer) clearTimeout(state.armedVidsResetTimer);
    try {
      const res = await window.h3Studio.identityHubVidsQuota({ id, action: "reset" });
      if (res && res.ok) {
        toast("已重置该账号本月 Vids 用量", "success");
      } else {
        toast((res && res.error) || "重置 Vids 用量失败", "error");
      }
    } catch (e) {
      toast(`重置 Vids 用量失败：${(e && e.message) || e}`, "error");
    }
    await refresh();
    render();
  }

  async function probeAccount(id) {
    const res = await window.h3Studio.identityHubProbe(id);
    if (res && res.ok) {
      if (res.detectedPlatforms && res.detectedPlatforms.length > 0) {
        toast(`巡检完成：已检测到 ${res.detectedPlatforms.join(" / ").toUpperCase()} 登录态并点亮绿灯`, "success");
      } else if (res.cookieProbeOk) {
        toast("已完成沙盒 Cookie 扫描：暂未发现新登录平台，请先在沙盒内完成登录", "info");
      } else if (res.cdpOnline) {
        toast("沙盒浏览器在线，请在窗口内打开 Flow / GPT / RH 后再次巡检", "info");
      } else {
        toast("暂未检测到该沙盒的登录记录，请先点「打开」完成登录", "info");
      }
      await refresh();
      const acc = ((state.data && state.data.accounts) || []).find((a) => a.id === id);
      const hasFlow = Boolean(acc && acc.platforms && acc.platforms.flow && acc.platforms.flow.bound);
      if (hasFlow && typeof verifyAllFlowAccounts === "function" && !state.scanningCredits) {
        let targetFlowId = (acc && acc.legacyFlowId) || "";
        if (!targetFlowId && typeof FLOW_ACCOUNTS_LIST !== "undefined" && Array.isArray(FLOW_ACCOUNTS_LIST)) {
          const emailLow = String((acc && acc.googleEmail) || "").trim().toLowerCase();
          const profLow = String((acc && (acc.legacyProfileDir || acc.profileDir)) || "").trim().toLowerCase();
          const matched = FLOW_ACCOUNTS_LIST.find(
            (fa) =>
              (emailLow && String(fa.email || "").trim().toLowerCase() === emailLow) ||
              (profLow && String(fa.profileDir || "").trim().toLowerCase() === profLow)
          );
          if (matched && matched.id) targetFlowId = matched.id;
        }
        if (targetFlowId) {
          await scanFlowCredits(targetFlowId);
        }
      }
    }
  }

  async function importLegacy() {
    const res = await window.h3Studio.identityHubImportLegacy();
    if (res && res.ok) {
      toast(`已从正式版只读镜像导入 ${res.importedCount} 个账号（绝不影响正式工作台）`, "success");
      refresh();
    } else {
      toast((res && res.error) || "未发现可导入的正式版账号", "info");
    }
  }

  async function deleteAccount(id) {
    if (state.armedDeleteId !== id) {
      state.armedDeleteId = id;
      if (state.armedDeleteTimer) clearTimeout(state.armedDeleteTimer);
      state.armedDeleteTimer = setTimeout(() => {
        state.armedDeleteId = "";
        render();
      }, 3500);
      render();
      return;
    }
    state.armedDeleteId = "";
    if (state.armedDeleteTimer) clearTimeout(state.armedDeleteTimer);
    const res = await window.h3Studio.identityHubDelete(id);
    if (res && res.ok) {
      toast("已从沙盒账号池移除该账号", "info");
      refresh();
    }
  }

  async function testDispatchParams() {
    if (!window.h3Studio || typeof window.h3Studio.identityHubResolveExecParams !== "function") return;
    const [gptRes, flowRes] = await Promise.all([
      window.h3Studio.identityHubResolveExecParams({ platform: "gpt" }),
      window.h3Studio.identityHubResolveExecParams({ platform: "flow" }),
    ]);
    const fmt = (title, r) =>
      r && r.ok
        ? `<div class="ihub-field"><label>${title} · 已就绪 ✅</label><div style="font-size:12px;background:rgba(255,255,255,0.04);padding:10px;border-radius:8px;line-height:1.6;word-break:break-all;font-family:monospace;">账号：${escHtml(r.label)} (${escHtml(r.googleEmail || r.accountId)})<br/>分身：${escHtml(r.profileDir)} ｜ 端口：${r.cdpPort}<br/>目录：${escHtml(r.userDataDir)}</div></div>`
        : `<div class="ihub-field"><label>${title} · 暂无可用 ⚠️</label><div style="font-size:12px;color:#fca5a5;">${escHtml((r && r.error) || "未找到已登录账号")}</div></div>`;

    closeCreateModal();
    const wrap = document.createElement("div");
    wrap.id = "ihubCreateModal";
    wrap.className = "ihub-modal-backdrop";
    wrap.innerHTML = `
      <div class="ihub-modal" onclick="event.stopPropagation()">
        <h3>⚡ Electron 主进程实时调度参数</h3>
        ${fmt("GPT 生图引擎 (workflow_runner)", gptRes)}
        ${fmt("Google Flow 跑片引擎 (flow_runner)", flowRes)}
        <div style="font-size:12px;color:#94a3b8;margin-top:6px;">
          以上参数已实时接入沙盒 Electron 主进程的跑片与分镜生图环境变量（H3_IDENTITY_HUB_*），可直接去分镜/跑片页测试运行。
        </div>
        <div style="display:flex;justify-content:flex-end;margin-top:14px;">
          <button type="button" class="ihub-btn ihub-btn-primary" onclick="window.IdentityHubUI.closeCreateModal()">知道了</button>
        </div>
      </div>`;
    wrap.addEventListener("click", closeCreateModal);
    document.body.appendChild(wrap);
  }

  async function copyAccountTotp(id) {
    if (!window.h3Studio || typeof window.h3Studio.identityHubGetTotp !== "function") return;
    const res = await window.h3Studio.identityHubGetTotp(id);
    if (res && res.ok) {
      try {
        await navigator.clipboard.writeText(res.code);
        toast(`已复制 2FA 验证码：${res.formatted}（剩余 ${res.remainingSec}s）`, "success");
      } catch {
        toast(`2FA 验证码：${res.formatted}`, "info");
      }
      refresh();
    } else {
      toast((res && res.error) || "获取验证码失败", "error");
    }
  }

  function openBindTotpModal(id, label) {
    closeCreateModal();
    const wrap = document.createElement("div");
    wrap.id = "ihubCreateModal";
    wrap.className = "ihub-modal-backdrop";
    wrap.innerHTML = `
      <div class="ihub-modal" onclick="event.stopPropagation()">
        <h3>🔐 两步验证密钥 · ${escHtml(label || "")}</h3>
        <div class="ihub-field">
          <label>安全密钥 (Secret Key) · 留空保存即解绑</label>
          <input id="ihubBindTotpInput" type="text" placeholder="粘贴 Base32 密钥（如 JUW6 O55D...）或 otpauth:// 链接" autocomplete="off" />
        </div>
        <div style="font-size:12px;color:#94a3b8;margin-bottom:14px;">
          密钥仅在本地硬件级加密保存，绝不联网上传；绑定后账号卡上将直接显示实时 6 位验证码，点击即可复制。
        </div>
        <div style="display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="ihub-btn" onclick="window.IdentityHubUI.closeCreateModal()">取消</button>
          <button type="button" class="ihub-btn ihub-btn-primary" onclick="window.IdentityHubUI.submitBindTotp('${escHtml(id)}')">保存两步验证</button>
        </div>
      </div>`;
    wrap.addEventListener("click", closeCreateModal);
    document.body.appendChild(wrap);
    const inp = document.getElementById("ihubBindTotpInput");
    if (inp) inp.focus();
  }

  async function submitBindTotp(id) {
    const secret = (document.getElementById("ihubBindTotpInput") || {}).value || "";
    const res = await window.h3Studio.identityHubSetTotp({ id, secret });
    if (res && res.ok) {
      closeCreateModal();
      toast(res.cleared ? "已解绑该账号的 2FA 密钥" : `已绑定 2FA，当前验证码：${res.totp.formatted}`, "success");
      refresh();
    } else {
      toast((res && res.error) || "保存 2FA 密钥失败", "error");
    }
  }

  window.IdentityHubUI = {
    refreshAuto,
    refresh,
    setFilter,
    setViewMode,
    selectLedgerTab,
    syncLedgerTabs,
    getActiveFilter: () => state.filter,
    openCreateModal,
    closeCreateModal,
    submitCreateModal,
    _selectModalType,
    togglePlatform,
    openOnboarding,
    checkLogin,
    resetVidsQuota,
    probeAccount,
    scanFlowCredits,
    importLegacy,
    deleteAccount,
    testDispatchParams,
    copyAccountTotp,
    openBindTotpModal,
    submitBindTotp,
  };
})();
