const WC_PRESETS = [
  { id: "ph", name: "菲律宾 (马尼拉)", tz: "Asia/Manila", code: "PH" },
  { id: "cn", name: "中国 (北京)", tz: "Asia/Shanghai", code: "CN" },
  { id: "us_ny", name: "美国 (纽约)", tz: "America/New_York", code: "US" },
  { id: "us_la", name: "美国 (洛杉矶)", tz: "America/Los_Angeles", code: "US" },
  { id: "gb", name: "英国 (伦敦)", tz: "Europe/London", code: "GB" },
  { id: "jp", name: "日本 (东京)", tz: "Asia/Tokyo", code: "JP" },
  { id: "kr", name: "韩国 (首尔)", tz: "Asia/Seoul", code: "KR" },
  { id: "sg", name: "新加坡", tz: "Asia/Singapore", code: "SG" },
  { id: "id", name: "印尼 (雅加达)", tz: "Asia/Jakarta", code: "ID" },
  { id: "vn", name: "越南 (河内)", tz: "Asia/Ho_Chi_Minh", code: "VN" },
  { id: "th", name: "泰国 (曼谷)", tz: "Asia/Bangkok", code: "TH" },
  { id: "my", name: "马来西亚 (吉隆坡)", tz: "Asia/Kuala_Lumpur", code: "MY" },
  { id: "ae", name: "阿联酋 (迪拜)", tz: "Asia/Dubai", code: "AE" },
  { id: "de", name: "德国 (柏林)", tz: "Europe/Berlin", code: "DE" },
  { id: "fr", name: "法国 (巴黎)", tz: "Europe/Paris", code: "FR" },
  { id: "es", name: "西班牙 (马德里)", tz: "Europe/Madrid", code: "ES" },
  { id: "au", name: "澳大利亚 (悉尼)", tz: "Australia/Sydney", code: "AU" },
  { id: "br", name: "巴西 (圣保罗)", tz: "America/Sao_Paulo", code: "BR" },
  { id: "mx", name: "墨西哥 (墨西哥城)", tz: "America/Mexico_City", code: "MX" },
  { id: "ca", name: "加拿大 (多伦多)", tz: "America/Toronto", code: "CA" },
  { id: "in", name: "印度 (新德里)", tz: "Asia/Kolkata", code: "IN" },
  { id: "sa", name: "沙特 (利雅得)", tz: "Asia/Riyadh", code: "SA" },
];

let ACTIVE_WC_LIST = [];

// 矢量国旗 SVG 渲染器（解决 Windows 系统 Emoji 国旗只显示字母的问题）
function getFlagSVG(code) {
  const c = String(code || "").toUpperCase();
  switch (c) {
    case "PH":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="24" height="7" fill="#0038a8"/><rect y="7" width="24" height="7" fill="#ce1126"/><polygon points="0,0 11,7 0,14" fill="#ffffff"/><circle cx="3.8" cy="7" r="1.7" fill="#fcd116"/></svg>`;
    case "CN":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="24" height="14" fill="#de2910"/><circle cx="5" cy="4.5" r="2" fill="#ffde00"/><circle cx="9" cy="2" r="0.7" fill="#ffde00"/><circle cx="10.5" cy="3.8" r="0.7" fill="#ffde00"/><circle cx="10" cy="6" r="0.7" fill="#ffde00"/><circle cx="8.5" cy="7.5" r="0.7" fill="#ffde00"/></svg>`;
    case "US":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="24" height="14" fill="#b22234"/><path d="M0,2h24M0,6h24M0,10h24M0,13h24" stroke="#fff" stroke-width="1.5"/><rect width="10" height="7.5" fill="#3c3b6e"/><circle cx="3" cy="2.5" r="0.7" fill="#fff"/><circle cx="7" cy="2.5" r="0.7" fill="#fff"/><circle cx="5" cy="4" r="0.7" fill="#fff"/><circle cx="3" cy="5.5" r="0.7" fill="#fff"/><circle cx="7" cy="5.5" r="0.7" fill="#fff"/></svg>`;
    case "GB":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="24" height="14" fill="#012169"/><path d="M0,0 L24,14 M24,0 L0,14" stroke="#fff" stroke-width="2.6"/><path d="M0,0 L24,14 M24,0 L0,14" stroke="#c8102e" stroke-width="1.2"/><path d="M12,0 V14 M0,7 H24" stroke="#fff" stroke-width="4.2"/><path d="M12,0 V14 M0,7 H24" stroke="#c8102e" stroke-width="2.4"/></svg>`;
    case "JP":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="24" height="14" fill="#ffffff"/><circle cx="12" cy="7" r="4.1" fill="#bc002d"/></svg>`;
    case "KR":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="24" height="14" fill="#ffffff"/><circle cx="12" cy="7" r="3.6" fill="#cd2e3a"/><path d="M8.4,7a3.6,3.6 0 0,0 7.2,0a1.8,1.8 0 0,0 -3.6,0a1.8,1.8 0 0,1 -3.6,0Z" fill="#0047a0"/></svg>`;
    case "SG":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="24" height="7" fill="#ef3340"/><rect y="7" width="24" height="7" fill="#ffffff"/><circle cx="5.5" cy="3.6" r="2.2" fill="#fff"/><circle cx="6.3" cy="3.6" r="1.9" fill="#ef3340"/></svg>`;
    case "ID":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="24" height="7" fill="#ff0000"/><rect y="7" width="24" height="7" fill="#ffffff"/></svg>`;
    case "VN":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="24" height="14" fill="#da251d"/><polygon points="12,2.8 13.1,6.2 16.6,6.2 13.8,8.2 14.8,11.5 12,9.5 9.2,11.5 10.2,8.2 7.4,6.2 10.9,6.2" fill="#ffff00"/></svg>`;
    case "TH":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="24" height="14" fill="#a51931"/><rect y="2.3" width="24" height="9.4" fill="#f4f5f8"/><rect y="4.6" width="24" height="4.8" fill="#2d2a4a"/></svg>`;
    case "MY":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="24" height="14" fill="#cc0001"/><path d="M0,2h24M0,5h24M0,8h24M0,11h24" stroke="#fff" stroke-width="1.4"/><rect width="12" height="7.5" fill="#010066"/><circle cx="5.5" cy="3.8" r="2.2" fill="#ffcc00"/></svg>`;
    case "AE":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="24" height="4.7" fill="#00732f"/><rect y="4.7" width="24" height="4.7" fill="#ffffff"/><rect y="9.4" width="24" height="4.6" fill="#000000"/><rect width="6" height="14" fill="#ff0000"/></svg>`;
    case "DE":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="24" height="4.7" fill="#000000"/><rect y="4.7" width="24" height="4.7" fill="#dd0000"/><rect y="9.4" width="24" height="4.6" fill="#ffce00"/></svg>`;
    case "FR":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="8" height="14" fill="#002395"/><rect x="8" width="8" height="14" fill="#ffffff"/><rect x="16" width="8" height="14" fill="#ed2939"/></svg>`;
    case "ES":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="24" height="14" fill="#aa151b"/><rect y="3.5" width="24" height="7" fill="#f1bf00"/></svg>`;
    case "AU":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="24" height="14" fill="#00008b"/><rect width="10" height="7" fill="#012169"/><path d="M5,0V7M0,3.5H10" stroke="#fff" stroke-width="1.8"/><path d="M5,0V7M0,3.5H10" stroke="#c8102e" stroke-width="1"/><circle cx="17" cy="4" r="0.9" fill="#fff"/><circle cx="19" cy="8" r="0.9" fill="#fff"/><circle cx="15" cy="10" r="0.9" fill="#fff"/><circle cx="5" cy="10.5" r="1.2" fill="#fff"/></svg>`;
    case "BR":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="24" height="14" fill="#009c3b"/><polygon points="12,1.8 21.5,7 12,12.2 2.5,7" fill="#ffdf00"/><circle cx="12" cy="7" r="2.7" fill="#002776"/></svg>`;
    case "MX":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="8" height="14" fill="#006847"/><rect x="8" width="8" height="14" fill="#ffffff"/><rect x="16" width="8" height="14" fill="#ce1126"/><circle cx="12" cy="7" r="1.5" fill="#6b4423"/></svg>`;
    case "CA":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="6" height="14" fill="#ff0000"/><rect x="6" width="12" height="14" fill="#ffffff"/><rect x="18" width="6" height="14" fill="#ff0000"/><polygon points="12,3 14.5,8 12,7.2 12,11 11.5,11 11.5,7.2 9.5,8" fill="#ff0000"/></svg>`;
    case "IN":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="24" height="4.7" fill="#ff9933"/><rect y="4.7" width="24" height="4.7" fill="#ffffff"/><rect y="9.4" width="24" height="4.6" fill="#138808"/><circle cx="12" cy="7" r="1.8" fill="none" stroke="#000080" stroke-width="0.9"/></svg>`;
    case "SA":
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="24" height="14" fill="#006c35"/><rect x="5" y="9" width="14" height="1.3" fill="#fff"/><rect x="6" y="4.5" width="12" height="2.2" rx="1" fill="#fff"/></svg>`;
    default:
      return `<svg viewBox="0 0 24 14" preserveAspectRatio="none"><rect width="24" height="14" fill="#334155"/><text x="12" y="10" font-size="8" font-weight="bold" fill="#f8fafc" text-anchor="middle" font-family="monospace">${c.slice(0, 2)}</text></svg>`;
  }
}

// 参照手绘图设计的顶部太阳（带放射光芒弧顶）与月亮 SVG
function getSkyIndicatorSVG(isDay) {
  if (isDay) {
    // 升起在国旗上方的暖阳 + 放射光芒（完全还原手绘图）
    return `<svg viewBox="0 0 22 11">
      <line x1="11" y1="0.6" x2="11" y2="2.6" stroke="#fbbf24" stroke-width="1.5" stroke-linecap="round"/>
      <line x1="5.2" y1="2.0" x2="6.6" y2="3.6" stroke="#fbbf24" stroke-width="1.5" stroke-linecap="round"/>
      <line x1="16.8" y1="2.0" x2="15.4" y2="3.6" stroke="#fbbf24" stroke-width="1.5" stroke-linecap="round"/>
      <line x1="1.8" y1="5.8" x2="3.8" y2="6.6" stroke="#fbbf24" stroke-width="1.4" stroke-linecap="round"/>
      <line x1="20.2" y1="5.8" x2="18.2" y2="6.6" stroke="#fbbf24" stroke-width="1.4" stroke-linecap="round"/>
      <path d="M5.2,10.8 A5.8,5.8 0 0,1 16.8,10.8 Z" fill="#fbbf24" stroke="#f59e0b" stroke-width="0.9"/>
    </svg>`;
  }
  // 夜晚弯月 + 星点
  return `<svg viewBox="0 0 22 11">
    <path d="M12.6,1.4 A4.6,4.6 0 1,0 16.5,8.2 A3.6,3.6 0 1,1 12.6,1.4 Z" fill="#93c5fd" stroke="#60a5fa" stroke-width="0.7"/>
    <circle cx="5.5" cy="3.8" r="0.85" fill="#bfdbfe"/>
    <circle cx="18.2" cy="3.2" r="0.65" fill="#bfdbfe"/>
  </svg>`;
}

function getZoneTimeInfo(tz) {
  try {
    const now = new Date();
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(now);
    const hh = parts.find((p) => p.type === "hour")?.value || "00";
    const mm = parts.find((p) => p.type === "minute")?.value || "00";
    const hNum = parseInt(hh, 10) || 0;
    const isDay = hNum >= 6 && hNum < 18;
    return { timeStr: `${hh}:${mm}`, isDay, hour: hNum };
  } catch {
    return { timeStr: "--:--", isDay: true, hour: 12 };
  }
}

function loadWorldClockConfig() {
  try {
    const raw = localStorage.getItem("h3_world_clocks_v1");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        ACTIVE_WC_LIST = parsed;
        return;
      }
    }
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("world_clock_and_ui_widgets.js:loadWorldClockConfig", _swallowErr); }
  // 默认展示：菲律宾、中国、美国、英国（可自由增删任意数量）
  ACTIVE_WC_LIST = [
    { id: "ph", name: "菲律宾 (马尼拉)", tz: "Asia/Manila", code: "PH" },
    { id: "cn", name: "中国 (北京)", tz: "Asia/Shanghai", code: "CN" },
    { id: "us_ny", name: "美国 (纽约)", tz: "America/New_York", code: "US" },
  ];
}

function saveWorldClockConfig() {
  try {
    localStorage.setItem("h3_world_clocks_v1", JSON.stringify(ACTIVE_WC_LIST));
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("world_clock_and_ui_widgets.js:saveWorldClockConfig", _swallowErr); }
}

function renderWorldClockStrip() {
  const strip = document.getElementById("worldClockStrip");
  if (!strip) return;

  strip.innerHTML = ACTIVE_WC_LIST.map((item) => {
    const info = getZoneTimeInfo(item.tz);
    const dayLabel = info.isDay ? "白天 (06:00-18:00)" : "夜晚 (18:00-06:00)";
    return `
      <div class="wc-item ${info.isDay ? "is-day" : "is-night"}"
           onclick="openWorldClockModal()"
           oncontextmenu="event.preventDefault();removeWorldClockItem('${escapeAttr(item.id)}')"
           title="${escapeAttr(item.name)} · ${dayLabel} · 当地时间 ${info.timeStr}（左键添加/管理国家，右键移除）">
        <div class="wc-sky">${getSkyIndicatorSVG(info.isDay)}</div>
        <div class="wc-flag-box">${getFlagSVG(item.code)}</div>
        <div class="wc-time" data-wc-tz="${escapeAttr(item.tz)}">${info.timeStr}</div>
      </div>
    `;
  }).join("");
}

function updateWorldClocksTime() {
  const strip = document.getElementById("worldClockStrip");
  if (!strip) return;
  const items = strip.querySelectorAll(".wc-item");
  items.forEach((el, idx) => {
    const cfg = ACTIVE_WC_LIST[idx];
    if (!cfg) return;
    const info = getZoneTimeInfo(cfg.tz);
    const timeEl = el.querySelector(".wc-time");
    if (timeEl && timeEl.textContent !== info.timeStr) {
      timeEl.textContent = info.timeStr;
    }
    const wasDay = el.classList.contains("is-day");
    if (wasDay !== info.isDay) {
      el.classList.toggle("is-day", info.isDay);
      el.classList.toggle("is-night", !info.isDay);
      const skyEl = el.querySelector(".wc-sky");
      if (skyEl) skyEl.innerHTML = getSkyIndicatorSVG(info.isDay);
    }
  });
}

function removeWorldClockItem(id) {
  if (ACTIVE_WC_LIST.length <= 1) {
    showToast("至少保留 1 个国家时钟", "warning");
    return;
  }
  ACTIVE_WC_LIST = ACTIVE_WC_LIST.filter((x) => x.id !== id);
  saveWorldClockConfig();
  renderWorldClockStrip();
  const modal = document.getElementById("worldClockModal");
  if (modal && modal.style.display === "flex") {
    openWorldClockModal();
  }
}

function toggleWorldClockCountry(presetId) {
  const idx = ACTIVE_WC_LIST.findIndex((x) => x.id === presetId);
  if (idx >= 0) {
    if (ACTIVE_WC_LIST.length <= 1) {
      showToast("至少保留 1 个国家时钟", "warning");
      return;
    }
    ACTIVE_WC_LIST.splice(idx, 1);
  } else {
    const found = WC_PRESETS.find((p) => p.id === presetId);
    if (found) ACTIVE_WC_LIST.push({ ...found });
  }
  saveWorldClockConfig();
  renderWorldClockStrip();
  openWorldClockModal();
}

function addCustomWorldClock() {
  const name = (document.getElementById("wcCustomName")?.value || "").trim();
  const code = (document.getElementById("wcCustomCode")?.value || "GL").trim().toUpperCase().slice(0, 2);
  const tz = (document.getElementById("wcCustomTz")?.value || "").trim();
  if (!name || !tz) {
    showToast("请填写国家名称与时区", "warning");
    return;
  }
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: tz }).format(new Date());
  } catch {
    showToast("时区格式无效（示例：Europe/Rome 或 Asia/Manila）", "error");
    return;
  }
  ACTIVE_WC_LIST.push({
    id: "custom_" + Date.now(),
    name,
    code: code || "GL",
    tz,
  });
  saveWorldClockConfig();
  renderWorldClockStrip();
  openWorldClockModal();
  showToast(`已添加 ${name} 世界时钟！`, "success");
}

function openWorldClockModal() {
  let modal = document.getElementById("worldClockModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "worldClockModal";
    modal.className = "modal-backdrop";
    modal.onclick = (e) => {
      if (e.target === modal) modal.style.display = "none";
    };
    document.body.appendChild(modal);
  }

  const activeIds = new Set(ACTIVE_WC_LIST.map((x) => x.id));

  modal.innerHTML = `
    <div class="modal-card" style="width:650px;" onclick="event.stopPropagation()">
      <div class="modal-header">
        <div class="modal-title-group">
          <div class="modal-icon-badge">
            <svg class="svg-ic"><use href="#ic-clock"></use></svg>
          </div>
          <div>
            <h3 class="modal-title-text">顶部世界时钟管理</h3>
            <div class="modal-sub-text">点击国家即可自由增删（数量不限）· 在顶部栏右键点击国旗也可快速移除</div>
          </div>
        </div>
        <button class="modal-close-btn" onclick="document.getElementById('worldClockModal').style.display='none'" title="关闭">
          <svg class="svg-ic" style="width:15px;height:15px;"><use href="#ic-close"></use></svg>
        </button>
      </div>

      <div class="modal-body" style="gap:12px;">
        <div style="display:flex;align-items:center;gap:8px;padding:8px 12px;border-radius:10px;background:color-mix(in srgb, var(--panel-2-solid) 65%, transparent);border:1px solid var(--line-soft);font-size:11.5px;color:var(--muted);">
          <svg class="svg-ic" style="width:14px;height:14px;color:var(--amber);flex-shrink:0;"><use href="#ic-sparkles"></use></svg>
          <span style="display:inline-flex;align-items:center;gap:5px;flex-wrap:wrap;">
            <span>顶部时钟上方自动显示</span>
            <span style="display:inline-flex;align-items:center;gap:3px;color:var(--text);font-weight:600;"><span style="display:inline-flex;width:16px;height:9px;">${getSkyIndicatorSVG(true)}</span>太阳 (06:00~18:00 白天)</span>
            <span>或</span>
            <span style="display:inline-flex;align-items:center;gap:3px;color:var(--text);font-weight:600;"><span style="display:inline-flex;width:16px;height:9px;">${getSkyIndicatorSVG(false)}</span>月亮 (18:00~06:00 夜晚)</span>
          </span>
        </div>

        <div class="wc-preset-grid">
          ${WC_PRESETS.map((p) => {
            const isAct = activeIds.has(p.id);
            const info = getZoneTimeInfo(p.tz);
            return `
              <button type="button" class="wc-preset-btn ${isAct ? "active" : ""}" onclick="toggleWorldClockCountry('${p.id}')">
                <div style="display:flex;align-items:center;gap:7px;min-width:0;">
                  <div class="wc-flag-box" style="width:22px;height:13px;flex-shrink:0;">${getFlagSVG(p.code)}</div>
                  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${p.name}</span>
                </div>
                <span style="font-family:'JetBrains Mono',monospace;font-size:11px;opacity:0.85;">${info.timeStr}</span>
              </button>
            `;
          }).join("")}
        </div>
      </div>

      <div class="modal-footer" style="justify-content:space-between;gap:8px;">
        <input type="text" id="wcCustomName" class="input-box" style="flex:1.1;padding:6px 10px;font-size:12px;" placeholder="自定义国家/城市 (如: 意大利)" />
        <input type="text" id="wcCustomCode" class="input-box" style="width:78px;padding:6px 8px;font-size:12px;text-align:center;" placeholder="代码(IT)" maxlength="2" />
        <input type="text" id="wcCustomTz" class="input-box" style="flex:1.3;padding:6px 10px;font-size:12px;" placeholder="IANA 时区 (如: Europe/Rome)" />
        <button class="btn btn-primary" style="padding:6px 14px;font-size:12px;flex-shrink:0;" onclick="addCustomWorldClock()">
          <svg class="svg-ic" style="width:13px;height:13px;"><use href="#ic-plus"></use></svg>
          <span>添加</span>
        </button>
      </div>
    </div>
  `;
  modal.style.display = "flex";
}

function initWorldClockBar() {
  loadWorldClockConfig();
  renderWorldClockStrip();
  setInterval(updateWorldClocksTime, 10000);
}

// 生成 1% 物理细喷砂颗粒纹理 DataURL
function initFrostGrainTexture() {
  try {
    const c = document.createElement("canvas");
    c.width = 96;
    c.height = 96;
    const ctx = c.getContext("2d");
    const img = ctx.createImageData(96, 96);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const v = Math.random() > 0.5 ? 255 : 0;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
      d[i + 3] = Math.floor(Math.random() * 190);
    }
    ctx.putImageData(img, 0, 0);
    document.documentElement.style.setProperty("--noise-url", `url(${c.toDataURL("image/png")})`);
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("world_clock_and_ui_widgets.js:initFrostGrainTexture", _swallowErr); }
}

// ==================== 全局统一下拉菜单引擎 (拦截原生 OS 下拉，渲染主题磨砂弹窗) ====================
let ACTIVE_CSELECT_EL = null;

function getSelectOptionDotColor(selectEl, val) {
  if (!selectEl || (!selectEl.classList.contains("tk-effect-select") && selectEl.id !== "tkEffectFilter")) return "";
  switch (val) {
    case "推进":
    case "大爆贴":
      return "#ff6b4a";
    case "小爆贴":
      return "var(--amber)";
    case "一般偏上":
      return "var(--blue-bright)";
    case "一般":
      return "var(--green)";
    case "不好":
      return "var(--muted)";
    default:
      return "";
  }
}

function closeCustomSelectPopover() {
  const pop = document.getElementById("h3CustomSelectPopover");
  if (pop) pop.style.display = "none";
  if (ACTIVE_CSELECT_EL) {
    ACTIVE_CSELECT_EL.classList.remove("h3-select-open");
    ACTIVE_CSELECT_EL = null;
  }
}

function openCustomSelectPopover(selectEl, customAnchorEl = null) {
  if (!selectEl || selectEl.disabled) return;
  let pop = document.getElementById("h3CustomSelectPopover");
  if (!pop) {
    pop = document.createElement("div");
    pop.id = "h3CustomSelectPopover";
    pop.className = "h3-cselect-popover";
    document.body.appendChild(pop);
  }

  if (ACTIVE_CSELECT_EL === selectEl && pop.style.display === "flex") {
    closeCustomSelectPopover();
    return;
  }

  if (ACTIVE_CSELECT_EL) {
    ACTIVE_CSELECT_EL.classList.remove("h3-select-open");
  }
  ACTIVE_CSELECT_EL = selectEl;
  selectEl.classList.add("h3-select-open");

  const opts = Array.from(selectEl.options || []);
  const curVal = selectEl.value;
  const isPresetSelect = selectEl.id === "cfgSelect";
  const isFlowModelSelect = selectEl.id === "flowModelSelect";

  pop.innerHTML =
    opts
      .map((opt, idx) => {
        const isAct = opt.value === curVal;
        if (isFlowModelSelect && typeof getFlowModelMeta === "function") {
          const m = getFlowModelMeta(opt.value);
          const spkSvg = `<svg viewBox="0 0 24 24" style="width:15px;height:15px;fill:none;stroke:${m.isFreeUnlimited ? "var(--green)" : "currentColor"};stroke-width:2.1;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0;"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>`;
          const filmSvg = `<svg viewBox="0 0 24 24" style="width:15px;height:15px;fill:none;stroke:${m.isFreeUnlimited ? "var(--green)" : "currentColor"};stroke-width:2;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0;"><rect x="2" y="2" width="20" height="20" rx="2.18" ry="2.18"></rect><line x1="7" y1="2" x2="7" y2="22"></line><line x1="17" y1="2" x2="17" y2="22"></line><line x1="2" y1="12" x2="22" y2="12"></line></svg>`;
          const badgeHtml = m.badge
            ? `<span style="font-size:10.5px;padding:1px 6px;border-radius:999px;font-weight:700;background:${m.isFreeUnlimited ? "rgba(16,185,129,0.18)" : "rgba(56,189,248,0.13)"};color:${m.badgeColor || "var(--cyan-accent)"};border:1px solid ${m.isFreeUnlimited ? "rgba(52,211,153,0.45)" : "rgba(56,189,248,0.28)"};white-space:nowrap;">${escapeHtmlText(m.badge)}</span>`
            : "";
          return `
            <div class="h3-cselect-opt ${isAct ? "active" : ""}" data-opt-idx="${idx}" style="padding:7px 11px;">
              <span class="h3-cselect-opt-label" style="gap:9px;">
                ${m.hasAudio ? spkSvg : filmSvg}
                <span style="font-weight:${m.isFreeUnlimited ? "700" : "600"};color:${m.isFreeUnlimited ? "var(--green)" : "inherit"};">${escapeHtmlText(m.label)}</span>
              </span>
              <span class="h3-cselect-opt-right" style="gap:6px;">
                ${badgeHtml}
                <svg class="svg-ic h3-cselect-check"><use href="#ic-check"></use></svg>
              </span>
            </div>
          `;
        }
        const dotColor = getSelectOptionDotColor(selectEl, opt.value);
        const dotHtml = dotColor ? `<span class="h3-cselect-dot" style="background:${dotColor};"></span>` : "";
        const editPenHtml = isPresetSelect
          ? `<button type="button" class="h3-cselect-edit-btn" data-rename-preset="${escapeAttr(opt.value)}" title="点击修改此预设名称">
               <svg class="svg-ic" style="width:12.5px;height:12.5px;"><use href="#ic-edit"></use></svg>
             </button>
             ${
               opts.length > 1
                 ? `<button type="button" class="h3-cselect-edit-btn" style="color:var(--red);" data-delete-preset="${escapeAttr(opt.value)}" title="删除此工作流预设（需确认）">
                      <svg class="svg-ic" style="width:12px;height:12px;"><use href="#ic-trash"></use></svg>
                    </button>`
                 : ""
             }`
          : "";
        return `
          <div class="h3-cselect-opt ${isAct ? "active" : ""}" data-opt-idx="${idx}">
            <span class="h3-cselect-opt-label">
              ${dotHtml}
              <span>${escapeHtmlText(opt.textContent || opt.label || "")}</span>
            </span>
            <span class="h3-cselect-opt-right">
              ${editPenHtml}
              <svg class="svg-ic h3-cselect-check"><use href="#ic-check"></use></svg>
            </span>
          </div>
        `;
      })
      .join("") +
    (isPresetSelect
      ? `<div style="border-top:1px solid var(--line-soft);margin-top:4px;padding-top:4px;display:flex;flex-direction:column;gap:2px;">
           <div class="h3-cselect-opt" data-preset-add="rh" style="color:var(--green);font-weight:600;">
             <span class="h3-cselect-opt-label">
               <svg class="svg-ic" style="width:13px;height:13px;color:var(--green);"><use href="#ic-plus"></use></svg>
               <span>+ 新建 RunningHub 工作流预设...</span>
             </span>
           </div>
           <div class="h3-cselect-opt" data-preset-add="comfy" style="color:var(--purple-bright);font-weight:600;">
             <span class="h3-cselect-opt-label">
               <svg class="svg-ic" style="width:13px;height:13px;color:var(--purple-bright);"><use href="#ic-folder"></use></svg>
               <span>📂 导入 Colab / ComfyUI API JSON...</span>
             </span>
           </div>
         </div>`
      : "");

  pop.querySelectorAll("[data-rename-preset]").forEach((btn) => {
    btn.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const targetPreset = btn.getAttribute("data-rename-preset") || "";
      closeCustomSelectPopover();
      openPresetEditor("rename", targetPreset);
    });
  });

  pop.querySelectorAll("[data-delete-preset]").forEach((btn) => {
    btn.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const targetPreset = btn.getAttribute("data-delete-preset") || "";
      closeCustomSelectPopover();
      deleteConfigPreset(targetPreset);
    });
  });

  pop.querySelectorAll("[data-preset-add]").forEach((addRow) => {
    addRow.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const mode = addRow.getAttribute("data-preset-add") || "rh";
      closeCustomSelectPopover();
      openAddWorkflowPresetModal(mode);
    });
  });

  pop.querySelectorAll(".h3-cselect-opt[data-opt-idx]").forEach((el) => {
    el.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const idx = parseInt(el.getAttribute("data-opt-idx") || "0", 10);
      const chosenOpt = opts[idx];
      const targetSel = ACTIVE_CSELECT_EL;
      closeCustomSelectPopover();
      if (targetSel && chosenOpt) {
        if (targetSel.value !== chosenOpt.value) {
          targetSel.value = chosenOpt.value;
          targetSel.dispatchEvent(new Event("input", { bubbles: true }));
          targetSel.dispatchEvent(new Event("change", { bubbles: true }));
        }
      }
    });
  });

  pop.style.display = "flex";
  const anchorNode = customAnchorEl && customAnchorEl.getBoundingClientRect ? customAnchorEl : selectEl;
  const rect = anchorNode.getBoundingClientRect();
  const minW = Math.max(rect.width, isFlowModelSelect ? 310 : 136);
  pop.style.minWidth = `${minW}px`;
  pop.style.maxWidth = `${Math.max(minW, 420)}px`;

  const popRect = pop.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let left = rect.left;
  if (left + popRect.width > vw - 12) {
    left = Math.max(12, vw - popRect.width - 12);
  }
  let top = rect.bottom + 6;
  if (top + popRect.height > vh - 12 && rect.top > popRect.height + 16) {
    top = rect.top - popRect.height - 6;
  }

  pop.style.left = `${Math.round(left)}px`;
  pop.style.top = `${Math.round(top)}px`;

  const activeItem = pop.querySelector(".h3-cselect-opt.active");
  if (activeItem) {
    activeItem.scrollIntoView({ block: "nearest" });
  }
}

function initCustomSelectEngine() {
  document.addEventListener(
    "mousedown",
    (e) => {
      const pop = document.getElementById("h3CustomSelectPopover");
      if (pop && pop.contains(e.target)) {
        return;
      }
      const sel = e.target.closest ? e.target.closest("select") : null;
      if (sel) {
        e.preventDefault();
        openCustomSelectPopover(sel);
        return;
      }
      const quickBadge = e.target.closest ? e.target.closest("#topStrategyQuickBadge") : null;
      if (quickBadge && ACTIVE_PLATFORM_ENGINE === "flow") {
        const flowSel = document.getElementById("flowModelSelect");
        if (flowSel) {
          e.preventDefault();
          openCustomSelectPopover(flowSel, quickBadge);
          return;
        }
      }
      if (ACTIVE_CSELECT_EL) {
        closeCustomSelectPopover();
      }
    },
    true
  );

  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && ACTIVE_CSELECT_EL) {
        closeCustomSelectPopover();
        return;
      }
      const active = document.activeElement;
      if (active && active.tagName === "SELECT" && (e.key === " " || e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        openCustomSelectPopover(active);
      }
    },
    true
  );

  window.addEventListener("resize", () => {
    if (ACTIVE_CSELECT_EL) closeCustomSelectPopover();
  });

  document.addEventListener(
    "scroll",
    (e) => {
      const pop = document.getElementById("h3CustomSelectPopover");
      if (pop && e.target === pop) return;
      if (ACTIVE_CSELECT_EL) closeCustomSelectPopover();
    },
    true
  );
}

// ==================== 隐秘 EDC 钛合金机械解压把玩引擎 ====================
let EDC_AUDIO_CTX = null;
let EDC_SOUND_ON = true;
let EDC_WHEEL_DEG = 0;
let EDC_WHEEL_VEL = 0; // deg per frame
let EDC_LAST_NOTCH = 0;
let EDC_RAF_ID = null;
let EDC_SLIDER_STAGE = 0; // 0, 1, 2
let EDC_SLIDER_DIR = 1;
let EDC_TOTAL_COUNT = 0;
let EDC_BADGE_REVERT_TIMER = null;

function getEdcAudioCtx() {
  if (!EDC_SOUND_ON) return null;
  try {
    if (!EDC_AUDIO_CTX) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) EDC_AUDIO_CTX = new Ctx();
    }
    if (EDC_AUDIO_CTX && EDC_AUDIO_CTX.state === "suspended") {
      EDC_AUDIO_CTX.resume();
    }
    return EDC_AUDIO_CTX;
  } catch {
    return null;
  }
}

// 1. 24齿黄铜定位珠棘轮咔哒声（随转速动态变频 + 金属谐波）
function playEdcRatchetTick(speedRatio = 0.3) {
  const ctx = getEdcAudioCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const baseFreq = 950 + Math.min(1, speedRatio) * 1450;
  osc.type = "triangle";
  osc.frequency.setValueAtTime(baseFreq, now);
  osc.frequency.exponentialRampToValueAtTime(190, now + 0.018);

  gain.gain.setValueAtTime(0.16, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.02);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.022);
}

// 2. 强磁吸推牌啪啪撞击 + 锆合金音叉清脆余音 ("咔-叮~")
function playEdcSliderSnap(stageIdx = 0) {
  const ctx = getEdcAudioCtx();
  if (!ctx) return;
  const now = ctx.currentTime;

  // 磁铁撞击低频脆响
  const impactOsc = ctx.createOscillator();
  const impactGain = ctx.createGain();
  impactOsc.type = "square";
  impactOsc.frequency.setValueAtTime(520 + stageIdx * 90, now);
  impactOsc.frequency.exponentialRampToValueAtTime(110, now + 0.025);
  impactGain.gain.setValueAtTime(0.18, now);
  impactGain.gain.exponentialRampToValueAtTime(0.001, now + 0.028);
  impactOsc.connect(impactGain);
  impactGain.connect(ctx.destination);
  impactOsc.start(now);
  impactOsc.stop(now + 0.03);

  // 音叉高频金属泛音 ("叮~")
  const forkOsc = ctx.createOscillator();
  const forkGain = ctx.createGain();
  const forkFreqs = [3480, 3920, 4380];
  forkOsc.type = "sine";
  forkOsc.frequency.setValueAtTime(forkFreqs[stageIdx % 3], now + 0.006);
  forkGain.gain.setValueAtTime(0.085, now + 0.006);
  forkGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.24);
  forkOsc.connect(forkGain);
  forkGain.connect(ctx.destination);
  forkOsc.start(now + 0.006);
  forkOsc.stop(now + 0.25);
}

// 3. 机械微动开关清脆段落声
function playEdcKeyClick(idx = 0, isReset = false) {
  const ctx = getEdcAudioCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = isReset ? "sine" : "triangle";
  const startF = isReset ? 1800 + idx * 240 : 1200 + idx * 130;
  osc.frequency.setValueAtTime(startF, now);
  osc.frequency.exponentialRampToValueAtTime(isReset ? 680 : 260, now + 0.032);
  gain.gain.setValueAtTime(0.15, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.038);
}

function addEdcCount(delta = 1, statusMsg = "") {
  EDC_TOTAL_COUNT += delta;
  try {
    localStorage.setItem("h3_edc_fidget_count", String(EDC_TOTAL_COUNT));
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("world_clock_and_ui_widgets.js:addEdcCount", _swallowErr); }
  const el = document.getElementById("edcTotalCount");
  if (el) el.textContent = EDC_TOTAL_COUNT.toLocaleString();
  if (statusMsg) {
    const st = document.getElementById("edcStatusText");
    if (st) st.textContent = statusMsg;
  }
}

function renderEdcWheelSVG() {
  const svg = document.getElementById("edcWheelSvg");
  if (!svg) return;
  let teeth = "";
  for (let i = 0; i < 24; i++) {
    const ang = i * 15;
    teeth += `<rect x="48.2" y="2" width="3.6" height="7.5" rx="1.2" fill="currentColor" opacity="0.78" transform="rotate(${ang} 50 50)" />`;
  }
  let slots = "";
  for (let i = 0; i < 6; i++) {
    const ang = i * 60;
    slots += `<rect class="edc-tritium-slot" x="47.5" y="16" width="5" height="12" rx="2.5" fill="var(--green)" opacity="0.88" transform="rotate(${ang} 50 50)" />`;
  }
  svg.innerHTML = `
    <circle cx="50" cy="50" r="44" fill="var(--panel-solid)" stroke="var(--line)" stroke-width="2.5"/>
    <g style="color:var(--muted);">${teeth}</g>
    <circle cx="50" cy="50" r="38" fill="none" stroke="var(--amber)" stroke-width="1" stroke-opacity="0.45" stroke-dasharray="4 3"/>
    ${slots}
    <circle cx="50" cy="50" r="22" fill="var(--bg)" stroke="var(--line)" stroke-width="1.5"/>
  `;
}

function stepEdcWheelPhysics() {
  if (Math.abs(EDC_WHEEL_VEL) < 0.08) {
    // 磁吸定位珠自动归槽微弹
    const nearest = Math.round(EDC_WHEEL_DEG / 15) * 15;
    const diff = nearest - EDC_WHEEL_DEG;
    if (Math.abs(diff) > 0.15) {
      EDC_WHEEL_DEG += diff * 0.28;
    } else {
      EDC_WHEEL_DEG = nearest;
      EDC_WHEEL_VEL = 0;
      EDC_RAF_ID = null;
      const rpmEl = document.getElementById("edcRpmVal");
      if (rpmEl) rpmEl.textContent = "0";
      return;
    }
  } else {
    EDC_WHEEL_DEG += EDC_WHEEL_VEL;
    EDC_WHEEL_VEL *= 0.972; // 陶瓷轴承阻尼衰减
  }

  const wheelSvg = document.getElementById("edcWheelSvg");
  if (wheelSvg) {
    wheelSvg.style.transform = `rotate(${EDC_WHEEL_DEG.toFixed(1)}deg)`;
  }
  const miniGear = document.getElementById("edcMiniGearSvg");
  if (miniGear) {
    miniGear.style.transform = `rotate(${(EDC_WHEEL_DEG * 1.5).toFixed(1)}deg)`;
  }

  // 每跨过 15° 棘轮齿位触发一次黄铜定位珠弹跳 + 机械声
  const curNotch = Math.floor(EDC_WHEEL_DEG / 15);
  if (curNotch !== EDC_LAST_NOTCH) {
    const steps = Math.min(3, Math.abs(curNotch - EDC_LAST_NOTCH));
    EDC_LAST_NOTCH = curNotch;
    const speedRatio = Math.min(1, Math.abs(EDC_WHEEL_VEL) / 28);
    playEdcRatchetTick(speedRatio);
    addEdcCount(steps);

    const plunger = document.getElementById("edcDetentPlunger");
    if (plunger) {
      plunger.style.transform = "translateY(-2.8px) scale(1.12)";
      setTimeout(() => {
        plunger.style.transform = "translateY(0) scale(1)";
      }, 38);
    }
  }

  // 实时更新 RPM 与氚气管光效
  const rpm = Math.round(Math.abs(EDC_WHEEL_VEL) * 10);
  const rpmEl = document.getElementById("edcRpmVal");
  if (rpmEl) rpmEl.textContent = String(rpm);

  const tritBar = document.getElementById("edcTritiumBar");
  if (tritBar) {
    const glowColor = rpm > 180 ? "var(--amber)" : rpm > 80 ? "var(--blue-bright)" : "var(--green)";
    tritBar.style.background = glowColor;
    tritBar.style.boxShadow = `0 0 ${Math.min(16, 6 + rpm / 18)}px ${glowColor}`;
  }

  EDC_RAF_ID = requestAnimationFrame(stepEdcWheelPhysics);
}

function kickEdcWheel(deltaVel) {
  EDC_WHEEL_VEL = Math.max(-42, Math.min(42, EDC_WHEEL_VEL + deltaVel));
  if (!EDC_RAF_ID) {
    EDC_RAF_ID = requestAnimationFrame(stepEdcWheelPhysics);
  }
}

function handleEdcWheel(e) {
  e.preventDefault();
  e.stopPropagation();
  const dir = e.deltaY > 0 ? 1 : -1;
  const boost = Math.min(14, Math.max(3.5, Math.abs(e.deltaY) * 0.065));
  kickEdcWheel(dir * boost);
  const st = document.getElementById("edcStatusText");
  if (st) st.textContent = dir > 0 ? "↻ 顺时针棘轮拨动中..." : "↺ 逆时针棘轮拨动中...";
}

function boostEdcWheel(e) {
  if (e) e.stopPropagation();
  kickEdcWheel(EDC_WHEEL_VEL >= 0 ? 16 : -16);
  const st = document.getElementById("edcStatusText");
  if (st) st.textContent = "🚀 陶瓷轴承弹射高速旋转！";
}

function brakeEdcWheel(e) {
  if (e) {
    e.preventDefault();
    e.stopPropagation();
  }
  EDC_WHEEL_VEL = 0;
  playEdcSliderSnap(0);
  const st = document.getElementById("edcStatusText");
  if (st) st.textContent = "🛑 强磁急刹归位";
}

let EDC_SLIDER_WHEEL_TS = 0;
function stepEdcSlider(e) {
  if (e) e.stopPropagation();
  if (EDC_SLIDER_STAGE === 2) EDC_SLIDER_DIR = -1;
  else if (EDC_SLIDER_STAGE === 0) EDC_SLIDER_DIR = 1;
  EDC_SLIDER_STAGE += EDC_SLIDER_DIR;
  applyEdcSliderStage();
}

function handleEdcSliderWheel(e) {
  e.preventDefault();
  e.stopPropagation();
  const now = performance.now();
  if (now - EDC_SLIDER_WHEEL_TS < 75) return;
  EDC_SLIDER_WHEEL_TS = now;
  if (e.deltaY > 0) {
    EDC_SLIDER_STAGE = (EDC_SLIDER_STAGE + 1) % 3;
  } else {
    EDC_SLIDER_STAGE = (EDC_SLIDER_STAGE + 2) % 3;
  }
  applyEdcSliderStage();
}

function applyEdcSliderStage() {
  const plate = document.getElementById("edcSliderPlate");
  const tag = document.getElementById("edcPlateTag");
  const stageTxt = document.getElementById("edcSliderStageText");
  const offsets = [0, 32, 64];
  if (plate) {
    plate.style.transform = `translateX(${offsets[EDC_SLIDER_STAGE]}px)`;
  }
  if (tag) tag.textContent = `SNAP·${EDC_SLIDER_STAGE + 1}`;
  if (stageTxt) stageTxt.textContent = `STAGE 0${EDC_SLIDER_STAGE + 1}`;

  playEdcSliderSnap(EDC_SLIDER_STAGE);
  addEdcCount(1, `🧲 磁吸音叉推牌 → 第 ${EDC_SLIDER_STAGE + 1} 段 (叮~)`);
}

let EDC_KEY_WHEEL_TS = 0;
function handleEdcKeyWheel(e, idx, btn) {
  e.preventDefault();
  e.stopPropagation();
  const now = performance.now();
  if (now - EDC_KEY_WHEEL_TS < 70) return;
  EDC_KEY_WHEEL_TS = now;
  pressEdcKey(idx, btn);
}

function pressEdcKey(idx, btn) {
  if (!btn) return;
  const isPressed = btn.classList.toggle("is-pressed");
  playEdcKeyClick(idx, false);
  addEdcCount(1, isPressed ? `⌨️ 微动轴 #0${idx + 1} 触发` : `⌨️ 微动轴 #0${idx + 1} 回弹`);

  const allBtns = Array.from(document.querySelectorAll("#edcSwitchRow .edc-key-switch"));
  if (allBtns.length > 0 && allBtns.every((b) => b.classList.contains("is-pressed"))) {
    const st = document.getElementById("edcStatusText");
    if (st) st.textContent = "✨ 六键满载！磁力连环齐弹复位！";
    allBtns.forEach((b, i) => {
      setTimeout(() => {
        b.classList.remove("is-pressed");
        playEdcKeyClick(i, true);
      }, 95 + i * 55);
    });
  }
}

// 版本号胶囊隐秘解锁逻辑：
// 1) 鼠标放上等满 2 秒：不点击直接在上面滚动滚轮，仅前面的小齿轮转动并发声；
// 2) 鼠标放上等满 4 秒：再点两下（双击），才弹出 EDC 小窗口。
let EDC_HOVER_2S_TIMER = null;
let EDC_HOVER_4S_TIMER = null;
let EDC_BADGE_GEAR_READY = false;
let EDC_BADGE_POD_READY = false;
let EDC_LAST_BADGE_CLICK_TS = 0;

function onEdcBadgeMouseEnter() {
  if (EDC_HOVER_2S_TIMER) clearTimeout(EDC_HOVER_2S_TIMER);
  if (EDC_HOVER_4S_TIMER) clearTimeout(EDC_HOVER_4S_TIMER);
  EDC_BADGE_GEAR_READY = false;
  EDC_BADGE_POD_READY = false;
  EDC_LAST_BADGE_CLICK_TS = 0;

  EDC_HOVER_2S_TIMER = setTimeout(() => {
    EDC_BADGE_GEAR_READY = true;
  }, 2000);

  EDC_HOVER_4S_TIMER = setTimeout(() => {
    EDC_BADGE_POD_READY = true;
  }, 4000);
}

function onEdcBadgeMouseLeave() {
  if (EDC_HOVER_2S_TIMER) clearTimeout(EDC_HOVER_2S_TIMER);
  if (EDC_HOVER_4S_TIMER) clearTimeout(EDC_HOVER_4S_TIMER);
  EDC_HOVER_2S_TIMER = null;
  EDC_HOVER_4S_TIMER = null;
  EDC_BADGE_GEAR_READY = false;
  EDC_BADGE_POD_READY = false;
  EDC_LAST_BADGE_CLICK_TS = 0;
}

function handleEdcQuickWheel(e) {
  if (!EDC_BADGE_GEAR_READY) return;
  e.preventDefault();
  e.stopPropagation();
  const dir = e.deltaY > 0 ? 1 : -1;
  kickEdcWheel(dir * 5.2);
}

function onEdcBadgeClick(e) {
  if (e) e.stopPropagation();
  if (!EDC_BADGE_POD_READY) {
    if (typeof window.openUpdateCheckModal === "function") {
      window.openUpdateCheckModal(true);
    }
    return;
  }
  const now = performance.now();
  if (now - EDC_LAST_BADGE_CLICK_TS < 480) {
    EDC_LAST_BADGE_CLICK_TS = 0;
    openEdcFidgetPod();
  } else {
    EDC_LAST_BADGE_CLICK_TS = now;
  }
}

function onEdcBadgeDblClick(e) {
  if (e) e.stopPropagation();
  if (!EDC_BADGE_POD_READY) return;
  EDC_LAST_BADGE_CLICK_TS = 0;
  openEdcFidgetPod();
}

function openEdcFidgetPod() {
  const pod = document.getElementById("edcFidgetPod");
  if (!pod || pod.classList.contains("is-open")) return;
  pod.classList.add("is-open");
  playEdcSliderSnap(1);
  kickEdcWheel(6.5);
}

function closeEdcFidgetPod(e) {
  if (e) e.stopPropagation();
  const pod = document.getElementById("edcFidgetPod");
  if (pod) pod.classList.remove("is-open");
}

function toggleEdcAudio() {
  EDC_SOUND_ON = !EDC_SOUND_ON;
  const btn = document.getElementById("edcMuteBtn");
  const ic = document.getElementById("edcMuteIcon");
  const txt = document.getElementById("edcMuteText");
  if (btn) btn.classList.toggle("is-active", EDC_SOUND_ON);
  if (ic) ic.textContent = EDC_SOUND_ON ? "🔊" : "🔇";
  if (txt) txt.textContent = EDC_SOUND_ON ? "机械声" : "静音";
}

function initEdcFidgetEngine() {
  try {
    const saved = parseInt(localStorage.getItem("h3_edc_fidget_count") || "0", 10);
    if (Number.isFinite(saved) && saved > 0) EDC_TOTAL_COUNT = saved;
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("world_clock_and_ui_widgets.js:initEdcFidgetEngine", _swallowErr); }
  const el = document.getElementById("edcTotalCount");
  if (el) el.textContent = EDC_TOTAL_COUNT.toLocaleString();
  renderEdcWheelSVG();

  document.addEventListener("click", (e) => {
    const pod = document.getElementById("edcFidgetPod");
    if (!pod || !pod.classList.contains("is-open")) return;
    if (pod.contains(e.target) || e.target.closest("#settingsVersionBadge")) {
      return;
    }
    pod.classList.remove("is-open");
  });
}

