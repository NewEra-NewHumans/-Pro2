// ==================== Tab 4 小工具模块：每日报数 & 月度剧本海报复盘库 (extracted from index.html) ====================
// ==================== 小工具 (Tab 4: 每日报数 & 剧本海报月度复盘库) ====================
let TOOLKIT_DATA = {
  dailyReports: {},
  defaultQuota: "2个难，2分钟~3分钟",
  quickMemo: "",
  dramas: [],
};
let TK_CURRENT_DATE_YMD = "";
let TK_VIEW_MODE = "card"; // 'card' | 'list'
let TK_STAT_MODE = "month"; // 'month' | 'week'
let TK_IS_COLLAPSED = false;
let TK_EDITING_LINK_ID = null;
let TK_SAVE_TIMER = null;

function formatTodayYMD(dateObj = new Date()) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, "0");
  const d = String(dateObj.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function ymdToCompact(ymd) {
  return String(ymd || "").replace(/-/g, "");
}

function scheduleSaveToolkitData() {
  if (TK_SAVE_TIMER) clearTimeout(TK_SAVE_TIMER);
  TK_SAVE_TIMER = setTimeout(async () => {
    try {
      await window.h3Studio.saveToolkitData(TOOLKIT_DATA);
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("tools.js:scheduleSaveToolkitData", _swallowErr); }
  }, 260);
}

async function loadToolkitData() {
  try {
    const res = await window.h3Studio.getToolkitData();
    if (res && typeof res === "object") {
      TOOLKIT_DATA = {
        dailyReports: res.dailyReports || {},
        defaultQuota: res.defaultQuota || "2个难，2分钟~3分钟",
        quickMemo: res.quickMemo || "",
        dramas: Array.isArray(res.dramas) ? res.dramas : [],
      };
    }
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("tools.js:loadToolkitData", _swallowErr); }

  if (!TK_CURRENT_DATE_YMD) {
    TK_CURRENT_DATE_YMD = formatTodayYMD();
  }
  const datePicker = document.getElementById("tkReportDatePicker");
  if (datePicker) datePicker.value = TK_CURRENT_DATE_YMD;

  const memoEl = document.getElementById("tkQuickMemo");
  if (memoEl) memoEl.value = TOOLKIT_DATA.quickMemo || "";

  loadDailyReportForDate(TK_CURRENT_DATE_YMD);
  populateToolkitMonthSelect();
  renderToolkitGallery();
  refreshToolkitGpuStatus(false);
  if (typeof refreshToolkitCacheStats === "function") refreshToolkitCacheStats();
  if (typeof refreshToolkitAnalytics === "function") refreshToolkitAnalytics();
}

function shiftReportDate(deltaDays) {
  if (deltaDays === 0) {
    TK_CURRENT_DATE_YMD = formatTodayYMD();
  } else {
    const parts = (TK_CURRENT_DATE_YMD || formatTodayYMD()).split("-").map(Number);
    const dt = new Date(parts[0] || 2026, (parts[1] || 1) - 1, parts[2] || 1);
    dt.setDate(dt.getDate() + deltaDays);
    TK_CURRENT_DATE_YMD = formatTodayYMD(dt);
  }
  const datePicker = document.getElementById("tkReportDatePicker");
  if (datePicker) datePicker.value = TK_CURRENT_DATE_YMD;
  loadDailyReportForDate(TK_CURRENT_DATE_YMD);
  updateToolkitStatsPanel();
}

function onChangeReportDate(ymdVal) {
  if (!ymdVal) return;
  TK_CURRENT_DATE_YMD = ymdVal;
  loadDailyReportForDate(TK_CURRENT_DATE_YMD);
  updateToolkitStatsPanel();
}

function cleanShortDurationText(rawDur) {
  const s = String(rawDur || "").trim();
  if (!s) return "";
  // 去掉括号内的秒数，例如 "2分30秒 (150s)" -> "2分30秒"
  const withoutParen = s.replace(/\s*\([^)]*\)/g, "").trim();
  return withoutParen || s;
}

function detectDateCompletedText(ymd) {
  const targetYmd = ymd || TK_CURRENT_DATE_YMD || formatTodayYMD();
  const allDramas = Array.isArray(TOOLKIT_DATA.dramas) ? TOOLKIT_DATA.dramas : [];
  const dayDramas = allDramas.filter((d) => String(d.date || "") === targetYmd);

  if (dayDramas.length > 0) {
    const durs = dayDramas
      .map((d) => cleanShortDurationText(d.duration))
      .filter(Boolean);
    if (durs.length > 0) {
      return `${dayDramas.length}个，${durs.join(" ")}。`;
    }
    return `${dayDramas.length}个。`;
  }

  // 若当天在列表暂无对应日期条目，且是今天，则尝试读取当前加载的剧目时长
  if (targetYmd === formatTodayYMD() && STATE && STATE.projectName && (STATE.segments || []).length > 0) {
    const totalSec = (STATE.segments || []).reduce((acc, s) => acc + (Number(s.duration) || 0), 0);
    if (totalSec > 0) {
      const m = Math.floor(totalSec / 60);
      const sec = totalSec % 60;
      const durTxt = m > 0 ? (sec > 0 ? `${m}分${sec}秒` : `${m}分钟`) : `${totalSec}秒`;
      return `1个，${durTxt}。`;
    }
  }
  return "";
}

function loadDailyReportForDate(ymd) {
  const key = ymdToCompact(ymd);
  const saved = (TOOLKIT_DATA.dailyReports && TOOLKIT_DATA.dailyReports[key]) || null;

  const fixedBadge = document.getElementById("tkFixedDateBadge");
  if (fixedBadge) fixedBadge.textContent = `时间：${key}`;

  const quotaInput = document.getElementById("tkRepQuota");
  const doneInput = document.getElementById("tkRepDone");
  const reasonInput = document.getElementById("tkRepReason");
  const planInput = document.getElementById("tkRepPlan");
  const learnInput = document.getElementById("tkRepLearn");

  if (quotaInput) quotaInput.value = saved?.quota !== undefined ? saved.quota : TOOLKIT_DATA.defaultQuota || "2个难，2分钟~3分钟";

  // 今日完成：优先用用户已存内容；若该日未手动存过，则自动识别当天制作剧目的数量与时长
  if (doneInput) {
    if (saved && saved.done !== undefined && String(saved.done).trim() !== "") {
      doneInput.value = saved.done;
    } else {
      const autoDetected = detectDateCompletedText(ymd);
      doneInput.value = autoDetected || "1个难，2分钟 3分钟。";
    }
  }
  if (reasonInput) reasonInput.value = saved?.reason !== undefined ? saved.reason : "/";
  if (planInput) planInput.value = saved?.plan !== undefined ? saved.plan : "待定没图";
  if (learnInput) learnInput.value = saved?.learn !== undefined ? saved.learn : "/";
}

function onEditDailyReport() {
  const key = ymdToCompact(TK_CURRENT_DATE_YMD || formatTodayYMD());
  const quota = document.getElementById("tkRepQuota")?.value || "";
  const done = document.getElementById("tkRepDone")?.value || "";
  const reason = document.getElementById("tkRepReason")?.value || "";
  const plan = document.getElementById("tkRepPlan")?.value || "";
  const learn = document.getElementById("tkRepLearn")?.value || "";

  if (!TOOLKIT_DATA.dailyReports) TOOLKIT_DATA.dailyReports = {};
  TOOLKIT_DATA.dailyReports[key] = {
    dateText: key,
    quota,
    done,
    reason,
    plan,
    learn,
  };
  if (quota.trim()) {
    TOOLKIT_DATA.defaultQuota = quota;
  }
  scheduleSaveToolkitData();
}

function buildDailyReportText() {
  const key = ymdToCompact(TK_CURRENT_DATE_YMD || formatTodayYMD());
  const quota = document.getElementById("tkRepQuota")?.value || "";
  const done = document.getElementById("tkRepDone")?.value || "";
  const reason = document.getElementById("tkRepReason")?.value || "";
  const plan = document.getElementById("tkRepPlan")?.value || "";
  const learn = document.getElementById("tkRepLearn")?.value || "";

  return [
    `时间：${key}`,
    `🍓每天定额：${quota}`,
    `🍓今日完成：${done}`,
    `未完成/超额完成的原因：${reason}`,
    `明日计划：${plan}`,
    `学习的业务：${learn}`,
  ].join("\n");
}

async function copyDailyReportText() {
  const txt = buildDailyReportText();
  try {
    await navigator.clipboard.writeText(txt);
    showToast("每日报数已复制到剪贴板！", "success");
  } catch {
    const ta = document.createElement("textarea");
    ta.value = txt;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
    showToast("每日报数已复制到剪贴板！", "success");
  }
}

function autoFillTodayCompleted(showNotice = true) {
  const ymd = TK_CURRENT_DATE_YMD || formatTodayYMD();
  const detected = detectDateCompletedText(ymd);
  const doneEl = document.getElementById("tkRepDone");
  if (doneEl && detected) {
    doneEl.value = detected;
    onEditDailyReport();
    if (showNotice) showToast(`已自动识别并填入 ${ymd} 剧目时长：${detected}`, "success");
    return;
  }
  if (showNotice) showToast("当日暂无匹配剧目记录，可直接手动输入", "info");
}

function saveQuickMemo(val) {
  TOOLKIT_DATA.quickMemo = val || "";
  scheduleSaveToolkitData();
}


function setToolkitStatMode(mode) {
  TK_STAT_MODE = mode === "week" ? "week" : "month";
  const btnMonth = document.getElementById("btnTkStatMonth");
  const btnWeek = document.getElementById("btnTkStatWeek");
  if (btnMonth) btnMonth.className = "sb-mode-btn" + (TK_STAT_MODE === "month" ? " active-draft" : "");
  if (btnWeek) btnWeek.className = "sb-mode-btn" + (TK_STAT_MODE === "week" ? " active-final" : "");
  syncAllPillSliders();
  updateToolkitStatsPanel();
}

function getWeekBoundsForDate(ymdStr) {
  const parts = String(ymdStr || formatTodayYMD()).split("-").map(Number);
  const base = new Date(parts[0] || 2026, (parts[1] || 1) - 1, parts[2] || 1);
  const dayOfWeek = base.getDay(); // 0(Sun) .. 6(Sat)
  const diffToMon = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const mon = new Date(base);
  mon.setDate(base.getDate() + diffToMon);
  const sun = new Date(mon);
  sun.setDate(mon.getDate() + 6);
  return {
    startYmd: formatTodayYMD(mon),
    endYmd: formatTodayYMD(sun),
    label: `${String(mon.getMonth() + 1).padStart(2, "0")}/${String(mon.getDate()).padStart(2, "0")} ~ ${String(sun.getMonth() + 1).padStart(2, "0")}/${String(sun.getDate()).padStart(2, "0")}`,
  };
}

function isDramaFinishedOut(d) {
  // 已出活判定：填了成片链接、或填了果效、或填了上限推进(>0)、或写了复盘总结
  if (String(d.link || "").trim()) return true;
  if (String(d.effect || "").trim()) return true;
  if ((Number(d.limitPush) || 0) > 0) return true;
  if (String(d.summary || "").trim()) return true;
  return false;
}

function updateToolkitStatsPanel() {
  const allDramas = Array.isArray(TOOLKIT_DATA.dramas) ? TOOLKIT_DATA.dramas : [];
  const monthSelVal = document.getElementById("tkMonthSelect")?.value || "all";
  const activeYmd = TK_CURRENT_DATE_YMD || formatTodayYMD();

  let periodDramas = [];
  let periodSubText = "";
  let pushHint = "";
  let outHint = "";
  let totalHint = "";

  if (TK_STAT_MODE === "week") {
    const wk = getWeekBoundsForDate(activeYmd);
    periodDramas = allDramas.filter((d) => {
      const dt = String(d.date || "");
      return dt >= wk.startYmd && dt <= wk.endYmd;
    });
    periodSubText = `周统计 · ${wk.label}`;
    pushHint = "本周累计推进";
    outHint = "本周已出活视频";
    totalHint = `全库累计 ${allDramas.length} 部`;
  } else {
    const targetMonth = monthSelVal !== "all" ? monthSelVal : activeYmd.slice(0, 7);
    periodDramas = allDramas.filter((d) => String(d.date || "").startsWith(targetMonth));
    periodSubText = `月统计 · ${targetMonth} 月份`;
    pushHint = "本月累计推进";
    outHint = "本月已出活视频";
    totalHint = `全库累计 ${allDramas.length} 部`;
  }

  const totalPush = periodDramas.reduce((acc, d) => acc + (Number(d.limitPush) || 0), 0);
  const outCount = periodDramas.filter((d) => isDramaFinishedOut(d)).length;
  const totalCount = periodDramas.length;

  const elSub = document.getElementById("tkStatPeriodSub");
  const elPush = document.getElementById("tkStatTotalPush");
  const elOut = document.getElementById("tkStatOutCount");
  const elTotal = document.getElementById("tkStatTotalDramas");
  const elPushHint = document.getElementById("tkStatPushHint");
  const elOutHint = document.getElementById("tkStatOutHint");
  const elTotalHint = document.getElementById("tkStatTotalHint");

  if (elSub) elSub.textContent = periodSubText;
  if (elPush) elPush.textContent = String(totalPush);
  if (elOut) elOut.textContent = String(outCount);
  if (elTotal) elTotal.textContent = String(totalCount);
  if (elPushHint) elPushHint.textContent = pushHint;
  if (elOutHint) elOutHint.textContent = outHint;
  if (elTotalHint) elTotalHint.textContent = totalHint;
}

function populateToolkitMonthSelect() {
  const sel = document.getElementById("tkMonthSelect");
  if (!sel) return;
  const currentVal = sel.value || "all";
  const months = new Set();
  const curMonth = formatTodayYMD().slice(0, 7);
  months.add(curMonth);

  for (const d of TOOLKIT_DATA.dramas || []) {
    const m = String(d.date || "").slice(0, 7);
    if (/^\d{4}-\d{2}$/.test(m)) months.add(m);
  }
  const sortedMonths = [...months].sort((a, b) => b.localeCompare(a));
  sel.innerHTML =
    `<option value="all">全部月份 (${(TOOLKIT_DATA.dramas || []).length}部)</option>` +
    sortedMonths
      .map((m) => {
        const count = (TOOLKIT_DATA.dramas || []).filter((d) => String(d.date || "").startsWith(m)).length;
        return `<option value="${m}">${m} 月份 (${count}部)</option>`;
      })
      .join("");
  if ([...sel.options].some((o) => o.value === currentVal)) {
    sel.value = currentVal;
  }
}

function setToolkitViewMode(mode) {
  TK_VIEW_MODE = mode === "list" ? "list" : "card";
  const btnCard = document.getElementById("btnTkViewCard");
  const btnList = document.getElementById("btnTkViewList");
  if (btnCard) btnCard.className = "sb-mode-btn" + (TK_VIEW_MODE === "card" ? " active-draft" : "");
  if (btnList) btnList.className = "sb-mode-btn" + (TK_VIEW_MODE === "list" ? " active-final" : "");
  syncAllPillSliders();
  renderToolkitGallery();
}

function syncToolkitDeckGeometry() {
  const wrap = document.getElementById("tkGalleryBodyWrap");
  if (!wrap) return;
  const grid = wrap.querySelector(".tk-cards-grid");
  if (grid) {
    const cards = Array.from(grid.querySelectorAll(".tk-drama-card"));
    if (cards.length > 0) {
      const firstH = cards[0].offsetHeight;
      if (firstH > 60) wrap.style.setProperty("--tk-card-h", `${firstH}px`);
      // 计算当前网格实际每行几列
      const gridW = grid.clientWidth || 1600;
      const colCnt = Math.max(1, Math.floor((gridW + 12) / (380 + 12)));
      cards.forEach((c, idx) => {
        const rIdx = Math.floor(idx / colCnt);
        c.setAttribute("data-row-idx", String(rIdx));
        c.style.setProperty("--row-i", String(Math.min(rIdx, 6)));
      });
    }
  }
  const listWrap = wrap.querySelector(".tk-list-wrap");
  if (listWrap) {
    const rows = Array.from(listWrap.querySelectorAll(".tk-list-row"));
    if (rows.length > 0 && rows[0].offsetHeight > 30) {
      wrap.style.setProperty("--tk-row-h", `${rows[0].offsetHeight}px`);
    }
  }
}

function toggleToolkitGalleryCollapse() {
  syncToolkitDeckGeometry();
  TK_IS_COLLAPSED = !TK_IS_COLLAPSED;
  const wrap = document.getElementById("tkGalleryBodyWrap");
  const txt = document.getElementById("tkCollapseText");
  const ic = document.getElementById("tkCollapseIcon");
  if (wrap) wrap.classList.toggle("collapsed", TK_IS_COLLAPSED);
  if (txt) {
    txt.textContent = TK_IS_COLLAPSED ? "展开" : "收起";
  }
  if (ic) {
    ic.innerHTML = `<use href="${TK_IS_COLLAPSED ? "#ic-chevron-down" : "#ic-chevron-up"}"></use>`;
  }
}

function parseDurationWeight(durStr) {
  const s = String(durStr || "");
  const mMatch = s.match(/(\d+)\s*分/);
  const sMatch = s.match(/(\d+)\s*秒/);
  if (mMatch || sMatch) {
    return (mMatch ? parseInt(mMatch[1], 10) * 60 : 0) + (sMatch ? parseInt(sMatch[1], 10) : 0);
  }
  const num = parseFloat(s);
  return Number.isFinite(num) ? num : 0;
}

function renderToolkitGallery() {
  const container = document.getElementById("tkGalleryContent");
  if (!container) return;

  const monthVal = document.getElementById("tkMonthSelect")?.value || "all";
  const searchQ = (document.getElementById("tkSearchInput")?.value || "").trim().toLowerCase();
  const effectVal = document.getElementById("tkEffectFilter")?.value || "all";
  const sortVal = document.getElementById("tkSortSelect")?.value || "date_desc";

  const allDramas = Array.isArray(TOOLKIT_DATA.dramas) ? TOOLKIT_DATA.dramas : [];

  // 同步更新顶部「月统计 / 周统计」面板
  updateToolkitStatsPanel();

  const monthFiltered = allDramas.filter((d) => monthVal === "all" || String(d.date || "").startsWith(monthVal));

  // 筛选
  let list = monthFiltered.filter((d) => {
    const pushNum = Number(d.limitPush) || 0;
    if (effectVal !== "all") {
      if (effectVal === "推进") {
        if (pushNum <= 0) return false;
      } else {
        const ef = String(d.effect || "").trim();
        if (ef !== effectVal) return false;
      }
    }
    if (searchQ) {
      const pushTag = pushNum > 0 ? `推进 ${pushNum} 推进${pushNum}` : "";
      const hay = `${d.title || ""} ${d.date || ""} ${d.effect || ""} ${pushTag} ${d.summary || ""} ${d.link || ""}`.toLowerCase();
      if (!hay.includes(searchQ)) return false;
    }
    return true;
  });

  // 排序
  list.sort((a, b) => {
    if (sortVal === "date_asc") return String(a.date || "").localeCompare(String(b.date || ""));
    if (sortVal === "push_desc") return (Number(b.limitPush) || 0) - (Number(a.limitPush) || 0);
    if (sortVal === "push_asc") return (Number(a.limitPush) || 0) - (Number(b.limitPush) || 0);
    if (sortVal === "dur_desc") return parseDurationWeight(b.duration) - parseDurationWeight(a.duration);
    if (sortVal === "title_asc") return String(a.title || "").localeCompare(String(b.title || ""), "zh-CN");
    return String(b.date || "").localeCompare(String(a.date || ""));
  });

  const countBadge = document.getElementById("tkDramaCountBadge");
  if (countBadge) countBadge.textContent = `${list.length} 部`;

  if (list.length === 0) {
    container.innerHTML = `
      <div style="text-align:center;padding:38px 20px;color:var(--muted);font-size:13px;border:1px dashed var(--line-soft);border-radius:12px;">
        当前筛选条件下没有剧目记录 · 可点左上角「新增剧目」，或清空筛选条件
      </div>
    `;
    return;
  }

  if (TK_VIEW_MODE === "list") {
    container.innerHTML = `
      <div class="tk-list-wrap">
        ${list.map((d, idx) => renderDramaListItemHTML(d, idx)).join("")}
      </div>
    `;
  } else {
    container.innerHTML = `
      <div class="tk-cards-grid">
        ${list.map((d, idx) => renderDramaCardHTML(d, idx)).join("")}
      </div>
    `;
  }
  requestAnimationFrame(() => syncToolkitDeckGeometry());
}

function buildLinkWidgetHTML(d) {
  const id = jsAttr(d.id);
  const link = String(d.link || "").trim();
  const isEditing = TK_EDITING_LINK_ID === d.id;

  if (isEditing) {
    return `
      <div style="display:flex;align-items:center;gap:4px;flex:1;min-width:0;">
        <input type="text" class="tk-inline-input" style="background:var(--panel-2);padding:3px 8px;border-radius:6px;border:1px solid var(--blue);" id="tkLinkInput_${id}" value="${escapeAttr(link)}" placeholder="粘贴链接回车自动收起成按钮..."
          onkeydown="if(event.key==='Enter'){event.preventDefault();saveDramaLink('${id}', this.value);} else if(event.key==='Escape'){cancelEditDramaLink('${id}');}"
          onblur="saveDramaLink('${id}', this.value)" />
      </div>
    `;
  }

  if (link) {
    return `
      <div style="display:flex;align-items:center;gap:5px;justify-content:flex-end;">
        <button class="tk-link-pill" onclick="openDramaExternalLink('${escapeAttr(link)}')" title="点击打开链接：${escapeAttr(link)}">
          <svg class="svg-ic" style="width:11.5px;height:11.5px;"><use href="#ic-link"></use></svg>
          <span>打开链接</span>
        </button>
        <button class="tk-link-edit-btn" onclick="startEditDramaLink('${id}')" title="修改链接">
          <svg class="svg-ic" style="width:11px;height:11px;"><use href="#ic-edit"></use></svg>
        </button>
      </div>
    `;
  }

  return `
    <div style="display:flex;align-items:center;justify-content:flex-end;">
      <button class="tk-link-pill empty" onclick="startEditDramaLink('${id}')" title="点击填写成片链接">
        <svg class="svg-ic" style="width:11.5px;height:11.5px;"><use href="#ic-plus"></use></svg>
        <span>填写链接</span>
      </button>
    </div>
  `;
}

function getEffectColorClass(ef) {
  if (ef === "大爆贴") return "ef-hot";
  if (ef === "小爆贴") return "ef-warm";
  if (ef === "一般偏上") return "ef-good";
  if (ef === "一般") return "ef-norm";
  if (ef === "不好") return "ef-bad";
  return "";
}

function buildEffectSelectHTML(d) {
  const id = jsAttr(d.id);
  const cur = String(d.effect || "").trim();
  const cls = getEffectColorClass(cur);
  const opts = [
    { val: "", label: "未评定" },
    { val: "大爆贴", label: "大爆贴" },
    { val: "小爆贴", label: "小爆贴" },
    { val: "一般偏上", label: "一般偏上" },
    { val: "一般", label: "一般" },
    { val: "不好", label: "不好" },
  ];
  return `
    <select id="tkEffectSel_${id}" class="tk-effect-select ${cls}" onchange="updateDramaField('${id}', 'effect', this.value, this)">
      ${opts.map((o) => `<option value="${o.val}" ${cur === o.val ? "selected" : ""}>${o.label}</option>`).join("")}
    </select>
  `;
}

function buildPushStepperHTML(d) {
  const id = jsAttr(d.id);
  const val = Math.max(0, parseInt(d.limitPush, 10) || 0);
  return `
    <div class="tk-num-stepper" onwheel="event.preventDefault();stepDramaPush('${id}', event.deltaY < 0 ? 1 : -1)" title="只允许数字 · 支持滚轮滑动或点击加减">
      <button class="tk-step-btn" type="button" onclick="stepDramaPush('${id}', -1)">－</button>
      <input type="text" id="tkPushInput_${id}" inputmode="numeric" pattern="[0-9]*" class="tk-num-input" value="${val}"
        oninput="this.value=this.value.replace(/[^0-9]/g,'')"
        onchange="updateDramaField('${id}', 'limitPush', Math.max(0, parseInt(this.value,10)||0), this)" />
      <button class="tk-step-btn" type="button" onclick="stepDramaPush('${id}', 1)">＋</button>
    </div>
  `;
}

function stepDramaPush(id, delta) {
  const item = (TOOLKIT_DATA.dramas || []).find((d) => d.id === id);
  if (!item) return;
  const nextVal = Math.max(0, (parseInt(item.limitPush, 10) || 0) + delta);
  item.limitPush = nextVal;
  const inp = document.getElementById(`tkPushInput_${id}`);
  if (inp) inp.value = String(nextVal);
  updateToolkitStatsPanel();
  scheduleSaveToolkitData();
  const sortVal = document.getElementById("tkSortSelect")?.value || "date_desc";
  if (sortVal === "push_desc" || sortVal === "push_asc") {
    renderToolkitGallery();
  }
}

function renderDramaCardHTML(d, idx = 0) {
  const id = jsAttr(d.id);
  const posterUrl = d.posterPath ? mediaUrl(d.posterPath) : "";
  const safeTitle = escapeAttr(d.title || "未命名剧目");
  const sumText = String(d.summary || "").trim();
  const estRowIdx = Math.floor(idx / 4);

  return `
    <div class="tk-drama-card" data-drama-id="${id}" data-row-idx="${estRowIdx}" style="--row-i:${Math.min(estRowIdx, 6)};">
      <!-- 左侧 9:16 竖版海报/分镜缩略图 -->
      <div class="tk-poster-wrap" onclick="${posterUrl ? `openLightbox('${posterUrl}', '${safeTitle} · 海报预览')` : `changeDramaPoster('${id}')`}">
        ${
          posterUrl
            ? `<img src="${posterUrl}" loading="lazy" alt="${safeTitle}" />`
            : `<div class="tk-poster-empty"><span>暂无海报<br/>点击上传</span></div>`
        }
        <button class="tk-poster-change" onclick="event.stopPropagation();changeDramaPoster('${id}')" title="更换自定义海报或分镜图">更换海报</button>
      </div>

      <!-- 右侧结构化精致控件与总结预览 -->
      <div class="tk-meta-col">
        <div class="tk-drama-title-row">
          <input type="text" class="tk-drama-title-input" value="${safeTitle}" onchange="updateDramaField('${id}', 'title', this.value, this)" title="点击可直接修改中文剧名" />
          ${
            d.isCustom
              ? `<button class="tk-link-edit-btn" onclick="deleteCustomDrama('${id}')" title="删除此手动条目" style="color:var(--red);">✕</button>`
              : ""
          }
        </div>

        <div class="tk-meta-grid">
          <div class="tk-meta-item">
            <span class="tk-meta-lbl">
              <svg class="svg-ic" style="color:var(--blue);"><use href="#ic-calendar"></use></svg>
              <span>制作日期</span>
            </span>
            <input type="date" class="tk-inline-input" style="font-family:'JetBrains Mono',monospace;font-size:11.5px;" value="${escapeAttr(d.date || "")}" onchange="updateDramaField('${id}', 'date', this.value, this)" />
          </div>
          <div class="tk-meta-item">
            <span class="tk-meta-lbl">
              <svg class="svg-ic" style="color:var(--violet);"><use href="#ic-clock"></use></svg>
              <span>视频时长</span>
            </span>
            <input type="text" class="tk-inline-input" style="font-size:11.5px;" value="${escapeAttr(d.duration || "")}" placeholder="如: 2分30秒" onchange="updateDramaField('${id}', 'duration', this.value, this)" />
          </div>
        </div>

        <!-- 成片链接与操作按钮紧挨在同一行 -->
        <div class="tk-meta-row-full">
          <span class="tk-meta-lbl">
            <svg class="svg-ic" style="color:var(--blue-bright);"><use href="#ic-link"></use></svg>
            <span>成片链接</span>
          </span>
          <div id="tkLinkWrap_${id}" style="display:flex;align-items:center;justify-content:flex-end;flex:1;min-width:0;">
            ${buildLinkWidgetHTML(d)}
          </div>
        </div>

        <div class="tk-meta-grid">
          <div class="tk-meta-item">
            <span class="tk-meta-lbl">
              <svg class="svg-ic" style="color:var(--amber);"><use href="#ic-sparkles"></use></svg>
              <span>果效评定</span>
            </span>
            ${buildEffectSelectHTML(d)}
          </div>
          <div class="tk-meta-item">
            <span class="tk-meta-lbl">
              <svg class="svg-ic" style="color:var(--green);"><use href="#ic-zap"></use></svg>
              <span>推进数字</span>
            </span>
            ${buildPushStepperHTML(d)}
          </div>
        </div>

        <div class="tk-summary-pill" onclick="openDramaSummaryModal('${id}')" title="点击打开小窗口查看完整总结与手写编辑">
          <span class="tk-summary-tag">
            <svg class="svg-ic" style="width:10.5px;height:10.5px;"><use href="#ic-edit"></use></svg>
            <span>总结</span>
          </span>
          <div id="tkSumText_${id}" class="tk-summary-text ${sumText ? "" : "empty"}">
            ${sumText ? escapeHtmlText(sumText) : "点击手写本剧复盘总结..."}
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderDramaListItemHTML(d, idx = 0) {
  const id = jsAttr(d.id);
  const posterUrl = d.posterPath ? mediaUrl(d.posterPath) : "";
  const safeTitle = escapeAttr(d.title || "未命名剧目");
  const sumText = String(d.summary || "").trim();

  return `
    <div class="tk-list-row" data-drama-id="${id}" style="--deck-i:${Math.min(idx, 8)};">
      <div class="tk-list-poster" onclick="${posterUrl ? `openLightbox('${posterUrl}', '${safeTitle} · 海报预览')` : `changeDramaPoster('${id}')`}" title="点击放大海报（右键更换）" oncontextmenu="event.preventDefault();changeDramaPoster('${id}')">
        ${
          posterUrl
            ? `<img src="${posterUrl}" loading="lazy" alt="${safeTitle}" />`
            : `<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;font-size:9px;color:var(--muted);">无图</div>`
        }
      </div>

      <input type="text" class="tk-drama-title-input" value="${safeTitle}" onchange="updateDramaField('${id}', 'title', this.value, this)" />

      <div class="tk-meta-item" style="padding:3px 7px;">
        <input type="date" class="tk-inline-input" style="font-size:11.5px;font-family:'JetBrains Mono',monospace;" value="${escapeAttr(d.date || "")}" onchange="updateDramaField('${id}', 'date', this.value, this)" title="制作日期" />
      </div>

      <div class="tk-meta-item" style="padding:3px 7px;">
        <input type="text" class="tk-inline-input" style="font-size:11.5px;" value="${escapeAttr(d.duration || "")}" placeholder="时长" onchange="updateDramaField('${id}', 'duration', this.value, this)" title="视频时长" />
      </div>

      <div id="tkLinkWrap_${id}" style="display:flex;align-items:center;min-width:0;">
        ${buildLinkWidgetHTML(d)}
      </div>

      <div class="tk-meta-item" style="padding:3px 7px;">
        ${buildEffectSelectHTML(d)}
      </div>

      <div class="tk-meta-item" style="padding:3px 6px;">
        ${buildPushStepperHTML(d)}
      </div>

      <div class="tk-summary-pill" style="margin-top:0;padding:5px 8px;" onclick="openDramaSummaryModal('${id}')" title="点击打开小窗口查看与手写完整总结">
        <span class="tk-summary-tag">
          <svg class="svg-ic" style="width:10.5px;height:10.5px;"><use href="#ic-edit"></use></svg>
          <span>总结</span>
        </span>
        <div id="tkSumText_${id}" class="tk-summary-text ${sumText ? "" : "empty"}">
          ${sumText ? escapeHtmlText(sumText) : "点击手写复盘总结..."}
        </div>
      </div>
    </div>
  `;
}

function startEditDramaLink(id) {
  TK_EDITING_LINK_ID = id;
  const item = (TOOLKIT_DATA.dramas || []).find((d) => d.id === id);
  const wrap = document.getElementById(`tkLinkWrap_${id}`);
  if (item && wrap) {
    wrap.innerHTML = buildLinkWidgetHTML(item);
    setTimeout(() => {
      const inp = document.getElementById(`tkLinkInput_${id}`);
      if (inp) {
        inp.focus();
        inp.select();
      }
    }, 20);
  }
}

function cancelEditDramaLink(id) {
  TK_EDITING_LINK_ID = null;
  const item = (TOOLKIT_DATA.dramas || []).find((d) => d.id === id);
  const wrap = document.getElementById(`tkLinkWrap_${id}`);
  if (item && wrap) {
    wrap.innerHTML = buildLinkWidgetHTML(item);
  }
}

function saveDramaLink(id, val) {
  if (TK_EDITING_LINK_ID !== id) return;
  TK_EDITING_LINK_ID = null;
  const item = (TOOLKIT_DATA.dramas || []).find((d) => d.id === id);
  if (item) {
    item.link = String(val || "").trim();
    scheduleSaveToolkitData();
  }
  const wrap = document.getElementById(`tkLinkWrap_${id}`);
  if (item && wrap) {
    wrap.innerHTML = buildLinkWidgetHTML(item);
  }
  updateToolkitStatsPanel();
}

function openDramaExternalLink(rawUrl) {
  let u = String(rawUrl || "").trim();
  if (!u) return;
  if (!/^https?:\/\//i.test(u) && !/^file:\/\//i.test(u)) {
    u = "https://" + u;
  }
  // [26.11.07.3] 契约测试发现：preload 里没有 openExternalUrl，点击成片链接会报错没反应；改走已有接口
  if (/^file:\/\//i.test(u)) {
    let fp = decodeURIComponent(u.replace(/^file:\/\/\/?/i, ""));
    window.h3Studio.openPath(fp);
  } else {
    window.h3Studio.openBrowserLogin(u);
  }
}

function updateDramaField(id, field, val, domEl = null) {
  const item = (TOOLKIT_DATA.dramas || []).find((d) => d.id === id);
  if (!item) return;
  item[field] = val;

  // 原地局部更新样式（不重绘整页，彻底消除闪烁）
  if (field === "effect") {
    const sel = domEl || document.getElementById(`tkEffectSel_${id}`);
    if (sel) {
      sel.className = `tk-effect-select ${getEffectColorClass(val)}`;
    }
  } else if (field === "limitPush") {
    const inp = domEl || document.getElementById(`tkPushInput_${id}`);
    if (inp) inp.value = String(val);
  }

  if (field === "date") {
    populateToolkitMonthSelect();
  }
  if (field === "date" || field === "duration") {
    const key = ymdToCompact(TK_CURRENT_DATE_YMD || formatTodayYMD());
    const saved = TOOLKIT_DATA.dailyReports && TOOLKIT_DATA.dailyReports[key];
    if (!saved || !saved.done) {
      const autoTxt = detectDateCompletedText(TK_CURRENT_DATE_YMD);
      const doneEl = document.getElementById("tkRepDone");
      if (doneEl && autoTxt) doneEl.value = autoTxt;
    }
  }

  updateToolkitStatsPanel();
  scheduleSaveToolkitData();

  // 仅当当前筛选或排序依赖该字段变动时才重排列表
  const effectFilter = document.getElementById("tkEffectFilter")?.value || "all";
  const monthFilter = document.getElementById("tkMonthSelect")?.value || "all";
  const sortVal = document.getElementById("tkSortSelect")?.value || "date_desc";

  const needsRefilter =
    (field === "effect" && effectFilter !== "all") ||
    (field === "date" && (monthFilter !== "all" || sortVal.startsWith("date_"))) ||
    (field === "limitPush" && sortVal.startsWith("push_")) ||
    (field === "duration" && sortVal === "dur_desc") ||
    (field === "title" && sortVal === "title_asc");

  if (needsRefilter) {
    renderToolkitGallery();
  }
}

async function changeDramaPoster(id) {
  const item = (TOOLKIT_DATA.dramas || []).find((d) => d.id === id);
  const chosen = await window.h3Studio.browsePosterImage({
    id: item ? item.id : id,
    title: item ? item.title : id,
    imageDir: item ? item.imageDir || "" : "",
    posterPath: item ? item.posterPath || "" : "",
  });
  const filePath = typeof chosen === "string" ? chosen.trim() : (chosen && !chosen.canceled && chosen.filePath ? String(chosen.filePath).trim() : "");
  if (!filePath) return;
  if (!item) return;
  item.posterPath = filePath;
  scheduleSaveToolkitData();
  renderToolkitGallery();
  showToast("已更新剧目海报封面！", "success");
}

function deleteCustomDrama(id) {
  TOOLKIT_DATA.dramas = (TOOLKIT_DATA.dramas || []).filter((d) => d.id !== id);
  populateToolkitMonthSelect();
  scheduleSaveToolkitData();
  renderToolkitGallery();
  showToast("已移除该剧目卡片", "info");
}

function openDramaSummaryModal(id) {
  const item = (TOOLKIT_DATA.dramas || []).find((d) => d.id === id);
  if (!item) return;

  let modal = document.getElementById("tkSummaryModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "tkSummaryModal";
    modal.className = "modal-backdrop";
    modal.onclick = (e) => {
      if (e.target === modal) modal.style.display = "none";
    };
    document.body.appendChild(modal);
  }

  modal.innerHTML = `
    <div class="modal-card" style="width:600px;" onclick="event.stopPropagation()">
      <div class="modal-header">
        <div class="modal-title-group">
          <div class="modal-icon-badge" style="background:color-mix(in srgb, var(--violet) 18%, transparent);border-color:color-mix(in srgb, var(--violet) 40%, transparent);color:var(--violet);">
            <svg class="svg-ic"><use href="#ic-edit"></use></svg>
          </div>
          <div>
            <h3 class="modal-title-text">《${escapeHtmlText(item.title || "未命名剧目")}》 · 复盘总结</h3>
            <div class="modal-sub-text">记录本剧爆点分析、钩子得失或审核修改复盘</div>
          </div>
        </div>
        <button class="modal-close-btn" onclick="document.getElementById('tkSummaryModal').style.display='none'" title="关闭">
          <svg class="svg-ic" style="width:15px;height:15px;"><use href="#ic-close"></use></svg>
        </button>
      </div>

      <div class="modal-body">
        <div style="display:grid;grid-template-columns:repeat(4, 1fr);gap:8px;">
          <div style="background:var(--panel-2);border:1px solid var(--line-soft);border-radius:9px;padding:7px 10px;display:flex;flex-direction:column;gap:2px;">
            <span style="font-size:10.5px;color:var(--muted);">制作日期</span>
            <strong style="font-size:12px;font-family:'JetBrains Mono',monospace;">${escapeHtmlText(item.date || "-")}</strong>
          </div>
          <div style="background:var(--panel-2);border:1px solid var(--line-soft);border-radius:9px;padding:7px 10px;display:flex;flex-direction:column;gap:2px;">
            <span style="font-size:10.5px;color:var(--muted);">视频时长</span>
            <strong style="font-size:12px;">${escapeHtmlText(item.duration || "-")}</strong>
          </div>
          <div style="background:var(--panel-2);border:1px solid var(--line-soft);border-radius:9px;padding:7px 10px;display:flex;flex-direction:column;gap:2px;">
            <span style="font-size:10.5px;color:var(--muted);">果效评定</span>
            <strong style="font-size:12px;color:var(--blue-bright);">${escapeHtmlText(item.effect || "未评定")}</strong>
          </div>
          <div style="background:var(--panel-2);border:1px solid var(--line-soft);border-radius:9px;padding:7px 10px;display:flex;flex-direction:column;gap:2px;">
            <span style="font-size:10.5px;color:var(--muted);">推进数字</span>
            <strong style="font-size:12.5px;color:var(--green);font-family:'JetBrains Mono',monospace;">${Number(item.limitPush) || 0}</strong>
          </div>
        </div>

        <textarea id="tkModalSummaryTextarea" class="input-area" style="min-height:200px;font-size:13px;line-height:1.65;resize:vertical;" placeholder="在此手写本剧的完整复盘总结、爆点分析、钩子得失或审核修改记录...">${escapeHtmlText(item.summary || "")}</textarea>
      </div>

      <div class="modal-footer">
        <button class="btn" onclick="document.getElementById('tkSummaryModal').style.display='none'">取消</button>
        <button class="btn btn-primary" onclick="saveDramaSummaryFromModal('${escapeAttr(item.id)}')">
          <svg class="svg-ic" style="width:13.5px;height:13.5px;"><use href="#ic-save"></use></svg>
          <span>保存总结</span>
        </button>
      </div>
    </div>
  `;
  modal.style.display = "flex";
  setTimeout(() => {
    const ta = document.getElementById("tkModalSummaryTextarea");
    if (ta) ta.focus();
  }, 40);
}

function saveDramaSummaryFromModal(id) {
  const item = (TOOLKIT_DATA.dramas || []).find((d) => d.id === id);
  const ta = document.getElementById("tkModalSummaryTextarea");
  if (item && ta) {
    item.summary = ta.value;
    const sumEl = document.getElementById(`tkSumText_${id}`);
    const sumText = String(item.summary || "").trim();
    if (sumEl) {
      sumEl.className = `tk-summary-text ${sumText ? "" : "empty"}`;
      sumEl.textContent = sumText || "点击手写本剧复盘总结...";
    }
    updateToolkitStatsPanel();
    scheduleSaveToolkitData();
    showToast("剧目复盘总结已保存！", "success");
  }
  const modal = document.getElementById("tkSummaryModal");
  if (modal) modal.style.display = "none";
}

function openAddDramaModal() {
  let modal = document.getElementById("tkAddDramaModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "tkAddDramaModal";
    modal.className = "modal-backdrop";
    modal.onclick = (e) => {
      if (e.target === modal) modal.style.display = "none";
    };
    document.body.appendChild(modal);
  }

  const today = formatTodayYMD();
  modal.innerHTML = `
    <div class="modal-card" style="width:490px;" onclick="event.stopPropagation()">
      <div class="modal-header">
        <div class="modal-title-group">
          <div class="modal-icon-badge">
            <svg class="svg-ic"><use href="#ic-plus"></use></svg>
          </div>
          <div>
            <h3 class="modal-title-text">手动新增剧目卡片</h3>
            <div class="modal-sub-text">添加自定义剧目至成片库进行果效与推进追踪</div>
          </div>
        </div>
        <button class="modal-close-btn" onclick="document.getElementById('tkAddDramaModal').style.display='none'" title="关闭">
          <svg class="svg-ic" style="width:15px;height:15px;"><use href="#ic-close"></use></svg>
        </button>
      </div>

      <div class="modal-body" style="gap:12px;">
        <div>
          <label style="font-size:12px;color:var(--muted);display:block;margin-bottom:5px;font-weight:600;">剧本名称</label>
          <input type="text" id="tkNewDramaTitle" class="input-box" placeholder="例如：藏在面包里的十字架" />
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
          <div>
            <label style="font-size:12px;color:var(--muted);display:block;margin-bottom:5px;font-weight:600;">制作日期</label>
            <input type="date" id="tkNewDramaDate" class="input-box" value="${today}" />
          </div>
          <div>
            <label style="font-size:12px;color:var(--muted);display:block;margin-bottom:5px;font-weight:600;">视频时长</label>
            <input type="text" id="tkNewDramaDur" class="input-box" placeholder="如：2分30秒 (150s)" value="2分30秒" />
          </div>
        </div>
        <div>
          <label style="font-size:12px;color:var(--muted);display:block;margin-bottom:5px;font-weight:600;">成片链接 (选填)</label>
          <input type="text" id="tkNewDramaLink" class="input-box" placeholder="粘贴视频或云盘链接..." />
        </div>
      </div>

      <div class="modal-footer">
        <button class="btn" onclick="document.getElementById('tkAddDramaModal').style.display='none'">取消</button>
        <button class="btn btn-primary" onclick="confirmAddCustomDrama()">
          <svg class="svg-ic" style="width:13.5px;height:13.5px;"><use href="#ic-check"></use></svg>
          <span>确认添加</span>
        </button>
      </div>
    </div>
  `;
  modal.style.display = "flex";
  setTimeout(() => document.getElementById("tkNewDramaTitle")?.focus(), 40);
}

function confirmAddCustomDrama() {
  const title = (document.getElementById("tkNewDramaTitle")?.value || "").trim() || "未命名新剧目";
  const date = document.getElementById("tkNewDramaDate")?.value || formatTodayYMD();
  const duration = (document.getElementById("tkNewDramaDur")?.value || "").trim() || "2分30秒";
  const link = (document.getElementById("tkNewDramaLink")?.value || "").trim();

  if (!Array.isArray(TOOLKIT_DATA.dramas)) TOOLKIT_DATA.dramas = [];
  TOOLKIT_DATA.dramas.unshift({
    id: "custom_" + Date.now(),
    title,
    date,
    duration,
    posterPath: "",
    link,
    effect: "",
    limitPush: 0,
    summary: "",
    isCustom: true,
  });

  populateToolkitMonthSelect();
  scheduleSaveToolkitData();
  renderToolkitGallery();

  const modal = document.getElementById("tkAddDramaModal");
  if (modal) modal.style.display = "none";
  showToast(`已添加剧目《${title}》`, "success");
}

async function refreshToolkitCacheStats() {
  if (!window.h3Studio || !window.h3Studio.scanCacheStats) return;
  const sel = document.getElementById("tkCacheKeepSelect");
  const keepDays = sel ? Number(sel.value) : 3;
  const qEl = document.getElementById("tkQuickCacheMeta");
  const lEl = document.getElementById("tkLargeCacheMeta");
  try {
    const res = await window.h3Studio.scanCacheStats({ keepDays });
    if (res && res.ok) {
      if (qEl) qEl.textContent = res.quick.files ? `可清理 ${res.quick.files} 个文件 · ${res.quick.mb} MB` : "当前已干净（0 MB）";
      if (lEl) lEl.textContent = res.large.files ? `可清理 ${res.large.files} 个文件 · ${res.large.mb} MB（自动保留最新 1 份备份）` : "当前已干净（0 MB）";
    }
  } catch (err) {
    if (qEl) qEl.textContent = "扫描失败：" + (err.message || err);
  }
}

async function runToolkitCacheClean(scope) {
  if (!window.h3Studio || !window.h3Studio.cleanCache) return;
  const sel = document.getElementById("tkCacheKeepSelect");
  const keepDays = sel ? Number(sel.value) : 3;
  try {
    const res = await window.h3Studio.cleanCache({ scope, keepDays });
    if (res && res.ok) {
      const qEl = document.getElementById("tkQuickCacheMeta");
      const lEl = document.getElementById("tkLargeCacheMeta");
      if (qEl) qEl.textContent = res.quick.files ? `可清理 ${res.quick.files} 个文件 · ${res.quick.mb} MB` : "当前已干净（0 MB）";
      if (lEl) lEl.textContent = res.large.files ? `可清理 ${res.large.files} 个文件 · ${res.large.mb} MB（自动保留最新 1 份备份）` : "当前已干净（0 MB）";
      if (typeof showToast === "function") {
        showToast(
          res.freedFiles > 0 ? `🧹 已清理 ${res.freedFiles} 个文件，释放 ${res.freedMb} MB 空间` : "当前范围内没有需要清理的缓存",
          res.freedFiles > 0 ? "success" : "info"
        );
      }
    }
  } catch (err) {
    if (typeof showToast === "function") showToast("清理失败：" + (err.message || err), "error");
  }
}

async function refreshToolkitAnalytics() {
  if (!window.h3Studio || !window.h3Studio.getAnalyticsSummary) return;
  const sel = document.getElementById("tkAnalyticsDaysSelect");
  const days = sel ? Number(sel.value) : 30;
  try {
    const res = await window.h3Studio.getAnalyticsSummary({ days });
    if (!res || !res.ok) return;
    const k = res.kpis || {};
    const st = res.stateSnapshot || {};
    const metaEl = document.getElementById("tkAnalyticsStateMeta");
    if (metaEl) {
      metaEl.textContent = `状态机已覆盖 ${st.projects || 0} 部剧 / ${st.segments || 0} 段（已过审 ${st.approved || 0} · 历史返工 ${st.reworks || 0}）`;
    }
    const runsEl = document.getElementById("tkAnKpiRuns");
    if (runsEl) {
      const rate = k.totalRuns > 0 ? Math.round((k.successRuns / k.totalRuns) * 100) + "%" : "--";
      runsEl.textContent = `${k.totalRuns || 0} 次 · ${rate}`;
    }
    const fpEl = document.getElementById("tkAnKpiFirstPass");
    if (fpEl) {
      fpEl.textContent = k.firstPassRate !== null && k.firstPassRate !== undefined ? `${k.firstPassRate}%` : "--";
    }
    const rwEl = document.getElementById("tkAnKpiReworks");
    if (rwEl) {
      rwEl.textContent = `${k.reworkEvents || 0} 反馈 / ${k.rerunCount || 0} 重跑`;
    }
    const costEl = document.getElementById("tkAnKpiCost");
    if (costEl) {
      costEl.textContent = `${k.totalCoins || 0} 币 · ${k.avgSec || 0}s/段`;
    }

    const chEl = document.getElementById("tkAnChannelList");
    if (chEl) {
      const list = Array.isArray(res.channels) ? res.channels : [];
      if (!list.length) {
        chEl.textContent = "统计期内暂无新跑片记录，后续跑片与审片会自动记入 run_ledger.jsonl";
      } else {
        chEl.innerHTML = list
          .map((c) => {
            const name = escapeHtmlText(String(c.channel || "unknown").toUpperCase());
            return `<div style="display:flex;justify-content:space-between;gap:8px;font-variant-numeric:tabular-nums;"><span><strong>${name}</strong> · ${c.runs} 次 (${c.successRate}%)</span><span>均 ${c.avgSec}s · ${c.coins} 币</span></div>`;
          })
          .join("");
      }
    }

    const hotEl = document.getElementById("tkAnHotList");
    if (hotEl) {
      const hots = Array.isArray(res.hotReworkSegments) ? res.hotReworkSegments : [];
      if (!hots.length) {
        hotEl.textContent = "统计期内暂无高返工片段";
      } else {
        hotEl.innerHTML = hots
          .slice(0, 5)
          .map((s) => {
            const label = escapeHtmlText(`${s.drama} #${s.segment}`);
            const note = s.lastNote ? ` · ${escapeHtmlText(s.lastNote.slice(0, 22))}` : "";
            return `<div style="display:flex;justify-content:space-between;gap:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"><span style="overflow:hidden;text-overflow:ellipsis;">${label}${note}</span><span style="color:var(--amber);flex-shrink:0;font-variant-numeric:tabular-nums;">返工 ${s.reworks} / 跑 ${s.runs}</span></div>`;
          })
          .join("");
      }
    }
  } catch (err) {
    const chEl = document.getElementById("tkAnChannelList");
    if (chEl) chEl.textContent = "加载账本失败：" + (err.message || err);
  }
}

async function syncAllProjectStatesFromTools() {
  if (!window.h3Studio || !window.h3Studio.syncAllProjectStates) return;
  try {
    const res = await window.h3Studio.syncAllProjectStates();
    if (res && res.ok) {
      if (typeof showToast === "function") {
        showToast(`🧭 已为 ${res.count} 部短剧刷新 project_state.json 状态机`, "success");
      }
      refreshToolkitAnalytics();
    }
  } catch (err) {
    if (typeof showToast === "function") showToast("同步状态机失败：" + (err.message || err), "error");
  }
}

async function openAnalyticsLedgerDir() {
  if (!window.h3Studio || !window.h3Studio.openAnalyticsDir) return;
  try {
    await window.h3Studio.openAnalyticsDir();
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("tools.js:openAnalyticsLedgerDir", _swallowErr); }
}

// ==================== iOS 模块化小组件桌面引擎（拖拽排序 + 半宽/全宽 + 按钮自排 + 隐藏恢复） ====================
(function initToolkitWidgetBoardModule() {
  const STORAGE_KEY = "h3_tools_widget_layout_v1";
  const DEFAULT_WIDGET_ORDER = ["totp", "memo", "quickbox", "cleanup", "analytics"];
  let _editing = false;
  let _dragWidgetId = "";
  let _dragBtnId = "";

  function loadLayout() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
      if (raw && typeof raw === "object") {
        return {
          order: Array.isArray(raw.order) ? raw.order : [...DEFAULT_WIDGET_ORDER],
          spans: raw.spans && typeof raw.spans === "object" ? raw.spans : {},
          hidden: Array.isArray(raw.hidden) ? raw.hidden : [],
          btnOrder: Array.isArray(raw.btnOrder) ? raw.btnOrder : [],
          btnHidden: Array.isArray(raw.btnHidden) ? raw.btnHidden : [],
        };
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("tools.js:loadLayout", _swallowErr); }
    return { order: [...DEFAULT_WIDGET_ORDER], spans: {}, hidden: [], btnOrder: [], btnHidden: [] };
  }

  function saveLayout(cfg) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("tools.js:saveLayout", _swallowErr); }
  }

  function renderHiddenBar(cfg) {
    const bar = document.getElementById("tkWidgetHiddenBar");
    if (!bar) return;
    const pills = [];
    for (const wid of cfg.hidden || []) {
      const el = document.querySelector(`#tkWidgetBoard > [data-tk-widget="${wid}"]`);
      const title = (el && el.getAttribute("data-tk-title")) || wid;
      pills.push(`<button type="button" class="tk-hidden-pill" data-restore-widget="${wid}" title="点击恢复显示此模块">＋ ${title}</button>`);
    }
    for (const bid of cfg.btnHidden || []) {
      const btn = document.getElementById(bid);
      const label = (btn && btn.querySelector("strong") && btn.querySelector("strong").textContent) || bid;
      pills.push(`<button type="button" class="tk-hidden-pill" data-restore-btn="${bid}" title="点击恢复此工具按钮">＋ 按钮: ${label}</button>`);
    }
    if (pills.length === 0) {
      bar.innerHTML = _editing
        ? `<span style="font-size:12px;color:var(--blue-bright);font-weight:600;">✨ 拖动模块或工具箱按键可自由排版，点击右上角可切半宽/全宽或隐藏</span>`
        : "";
      return;
    }
    bar.innerHTML = `<span style="font-size:11.5px;color:var(--muted);">已收纳：</span>` + pills.join("");
    bar.querySelectorAll("[data-restore-widget]").forEach((p) => {
      p.addEventListener("click", () => {
        const id = p.getAttribute("data-restore-widget");
        const cur = loadLayout();
        cur.hidden = cur.hidden.filter((x) => x !== id);
        saveLayout(cur);
        applyLayout(cur);
      });
    });
    bar.querySelectorAll("[data-restore-btn]").forEach((p) => {
      p.addEventListener("click", () => {
        const id = p.getAttribute("data-restore-btn");
        const cur = loadLayout();
        cur.btnHidden = cur.btnHidden.filter((x) => x !== id);
        saveLayout(cur);
        applyLayout(cur);
      });
    });
  }

  function ensureWidgetControls(card, wid, cfg) {
    let bar = card.querySelector(":scope > .tk-widget-ctrl-bar");
    if (!bar) {
      bar = document.createElement("div");
      bar.className = "tk-widget-ctrl-bar";
      bar.innerHTML = `
        <span style="font-size:11px;color:var(--muted);padding:0 4px;" title="按住模块拖动排序">⠿ 拖动</span>
        <button type="button" class="tk-wctrl-btn" data-tk-act="span" title="切换半宽 / 全宽">半宽</button>
        <button type="button" class="tk-wctrl-btn is-danger" data-tk-act="hide" title="隐藏此模块">✕</button>
      `;
      bar.addEventListener("click", (ev) => {
        ev.stopPropagation();
        const actBtn = ev.target.closest ? ev.target.closest("[data-tk-act]") : null;
        if (!actBtn) return;
        const act = actBtn.getAttribute("data-tk-act");
        const cur = loadLayout();
        if (act === "span") {
          cur.spans[wid] = cur.spans[wid] === "half" ? "full" : "half";
          saveLayout(cur);
          applyLayout(cur);
        } else if (act === "hide") {
          if (!cur.hidden.includes(wid)) cur.hidden.push(wid);
          saveLayout(cur);
          applyLayout(cur);
        }
      });
      card.appendChild(bar);
    }
    const spanBtn = bar.querySelector('[data-tk-act="span"]');
    if (spanBtn) {
      const isHalf = cfg.spans[wid] === "half";
      spanBtn.textContent = isHalf ? "◧ 切全宽" : "◨ 切半宽";
    }
  }

  function ensureDockBtnControls(btn) {
    if (!btn || !btn.id) return;
    if (!btn.querySelector(".tk-btn-hide-badge")) {
      const x = document.createElement("span");
      x.className = "tk-btn-hide-badge";
      x.textContent = "×";
      x.title = "收纳隐藏此按钮";
      x.addEventListener("click", (ev) => {
        ev.stopPropagation();
        ev.preventDefault();
        const cur = loadLayout();
        if (!cur.btnHidden.includes(btn.id)) cur.btnHidden.push(btn.id);
        saveLayout(cur);
        applyLayout(cur);
      });
      btn.appendChild(x);
    }
  }

  function applyLayout(cfg) {
    const board = document.getElementById("tkWidgetBoard");
    if (!board) return;
    const widgets = Array.from(document.querySelectorAll("#tab-tools [data-tk-widget]"));
    const byId = new Map();
    for (const w of widgets) byId.set(w.getAttribute("data-tk-widget"), w);

    const finalOrder = [...cfg.order.filter((id) => byId.has(id))];
    for (const id of byId.keys()) {
      if (!finalOrder.includes(id)) finalOrder.push(id);
    }
    for (const id of finalOrder) {
      const el = byId.get(id);
      if (!el) continue;
      board.appendChild(el);
      const span = cfg.spans[id] === "half" ? "half" : "full";
      el.setAttribute("data-tk-span", span);
      el.classList.toggle("is-tk-hidden", cfg.hidden.includes(id));
      el.draggable = _editing;
      ensureWidgetControls(el, id, cfg);
    }

    // 隐藏掉空的旧 .tk-top-grid 占位
    const oldTopGrid = document.querySelector("#tab-tools .tk-top-grid");
    if (oldTopGrid) {
      const hasVisibleChild = Array.from(oldTopGrid.children).some((c) => getComputedStyle(c).display !== "none");
      oldTopGrid.style.display = hasVisibleChild ? "" : "none";
    }

    // 快捷工具箱内部按钮排序与显隐
    const dock = document.getElementById("tkToolsDockGrid");
    if (dock) {
      const btns = Array.from(dock.querySelectorAll(":scope > button[id]"));
      const btnMap = new Map(btns.map((b) => [b.id, b]));
      const bOrder = [...cfg.btnOrder.filter((id) => btnMap.has(id))];
      for (const id of btnMap.keys()) {
        if (!bOrder.includes(id)) bOrder.push(id);
      }
      for (const id of bOrder) {
        const b = btnMap.get(id);
        if (!b) continue;
        dock.appendChild(b);
        b.classList.toggle("is-tk-hidden", cfg.btnHidden.includes(id));
        b.draggable = _editing;
        ensureDockBtnControls(b);
      }
    }

    board.classList.toggle("is-editing", _editing);
    const editBtn = document.getElementById("btnTkEditLayout");
    const resetBtn = document.getElementById("btnTkResetLayout");
    if (editBtn) {
      editBtn.textContent = _editing ? "✓ 完成布局" : "✎ 编辑布局";
      editBtn.classList.toggle("btn-primary", _editing);
    }
    if (resetBtn) {
      resetBtn.style.display = _editing ? "" : "none";
    }
    renderHiddenBar(cfg);
  }

  function bindDragEvents() {
    const board = document.getElementById("tkWidgetBoard");
    if (!board || board.dataset.tkWidgetBound) return;
    board.dataset.tkWidgetBound = "1";

    // 模块拖拽
    board.addEventListener("dragstart", (e) => {
      if (!_editing) return;
      const dockBtn = e.target.closest ? e.target.closest("#tkToolsDockGrid > button[id]") : null;
      if (dockBtn) {
        _dragBtnId = dockBtn.id;
        _dragWidgetId = "";
        e.stopPropagation();
        e.dataTransfer.effectAllowed = "move";
        return;
      }
      const card = e.target.closest ? e.target.closest("#tkWidgetBoard > [data-tk-widget]") : null;
      if (!card) return;
      _dragWidgetId = card.getAttribute("data-tk-widget") || "";
      _dragBtnId = "";
      card.classList.add("is-dragging");
      e.dataTransfer.effectAllowed = "move";
    });

    board.addEventListener("dragover", (e) => {
      if (!_editing) return;
      if (_dragBtnId) {
        const overBtn = e.target.closest ? e.target.closest("#tkToolsDockGrid > button[id]") : null;
        if (overBtn && overBtn.id !== _dragBtnId) {
          e.preventDefault();
          board.querySelectorAll(".is-btn-drag-over").forEach((x) => x.classList.remove("is-btn-drag-over"));
          overBtn.classList.add("is-btn-drag-over");
        }
        return;
      }
      if (_dragWidgetId) {
        const overCard = e.target.closest ? e.target.closest("#tkWidgetBoard > [data-tk-widget]") : null;
        if (overCard && overCard.getAttribute("data-tk-widget") !== _dragWidgetId) {
          e.preventDefault();
          board.querySelectorAll(".is-drag-over").forEach((x) => x.classList.remove("is-drag-over"));
          overCard.classList.add("is-drag-over");
        }
      }
    });

    board.addEventListener("drop", (e) => {
      if (!_editing) return;
      e.preventDefault();
      if (_dragBtnId) {
        const overBtn = e.target.closest ? e.target.closest("#tkToolsDockGrid > button[id]") : null;
        if (overBtn && overBtn.id !== _dragBtnId) {
          const cur = loadLayout();
          const dock = document.getElementById("tkToolsDockGrid");
          const ids = Array.from(dock.querySelectorAll(":scope > button[id]")).map((b) => b.id);
          const fromIdx = ids.indexOf(_dragBtnId);
          const toIdx = ids.indexOf(overBtn.id);
          if (fromIdx >= 0 && toIdx >= 0) {
            ids.splice(fromIdx, 1);
            ids.splice(toIdx, 0, _dragBtnId);
            cur.btnOrder = ids;
            saveLayout(cur);
            applyLayout(cur);
          }
        }
      } else if (_dragWidgetId) {
        const overCard = e.target.closest ? e.target.closest("#tkWidgetBoard > [data-tk-widget]") : null;
        const targetId = overCard ? overCard.getAttribute("data-tk-widget") : "";
        if (targetId && targetId !== _dragWidgetId) {
          const cur = loadLayout();
          const ids = Array.from(board.querySelectorAll(":scope > [data-tk-widget]")).map((c) => c.getAttribute("data-tk-widget"));
          const fromIdx = ids.indexOf(_dragWidgetId);
          const toIdx = ids.indexOf(targetId);
          if (fromIdx >= 0 && toIdx >= 0) {
            ids.splice(fromIdx, 1);
            ids.splice(toIdx, 0, _dragWidgetId);
            cur.order = ids;
            saveLayout(cur);
            applyLayout(cur);
          }
        }
      }
      _dragWidgetId = "";
      _dragBtnId = "";
      board.querySelectorAll(".is-dragging, .is-drag-over, .is-btn-drag-over").forEach((x) => {
        x.classList.remove("is-dragging", "is-drag-over", "is-btn-drag-over");
      });
    });

    board.addEventListener("dragend", () => {
      _dragWidgetId = "";
      _dragBtnId = "";
      board.querySelectorAll(".is-dragging, .is-drag-over, .is-btn-drag-over").forEach((x) => {
        x.classList.remove("is-dragging", "is-drag-over", "is-btn-drag-over");
      });
    });

    // 编辑模式下点击工具箱按钮不误触发实际清理/弹窗操作
    board.addEventListener("click", (e) => {
      if (!_editing) return;
      const dockBtn = e.target.closest ? e.target.closest("#tkToolsDockGrid > button[id]") : null;
      if (dockBtn && !(e.target.closest && e.target.closest(".tk-btn-hide-badge"))) {
        e.stopPropagation();
        e.preventDefault();
      }
    }, true);
  }

  window.toggleToolkitWidgetEdit = function () {
    _editing = !_editing;
    applyLayout(loadLayout());
  };

  window.resetToolkitWidgetLayout = function () {
    const def = { order: [...DEFAULT_WIDGET_ORDER], spans: {}, hidden: [], btnOrder: [], btnHidden: [] };
    saveLayout(def);
    applyLayout(def);
    if (typeof showToast === "function") showToast("已恢复小工具默认布局", "success");
  };

  function boot() {
    bindDragEvents();
    applyLayout(loadLayout());
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();

// =========================================================================
// 小工具：自动关机（任务跑完后关机 / 定时关机 + 60s 安全缓冲倒计时）
// =========================================================================
(function initAutoShutdownToolkitUI() {
  "use strict";

  let _status = {
    enabled: false,
    mode: "off",
    phase: "idle",
    remainingSec: 0,
    activeJobs: 0,
    summary: "未开启",
  };
  let _selectedTab = "after_jobs";
  let _uiTicker = null;

  function formatSec(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    const hh = Math.floor(s / 3600);
    const mm = Math.floor((s % 3600) / 60);
    const ss = s % 60;
    if (hh > 0) return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
    return `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;
  }

  function updateButtonBadge() {
    const text = !_status.enabled
      ? "未开启 · 任务完或定时"
      : _status.phase === "countdown"
      ? `${_status.remainingSec}s 后关机（点击取消）`
      : _status.mode === "timer" && _status.remainingSec > 0
      ? `${formatSec(_status.remainingSec)} 后自动关机`
      : _status.summary || "已开启";
    const color = !_status.enabled
      ? "var(--muted)"
      : _status.phase === "countdown"
      ? "var(--red, #e5484d)"
      : "var(--blue-bright, var(--blue))";

    const btn = document.getElementById("btnTkAutoShutdown");
    const sub = document.getElementById("tkAutoShutdownSub");
    if (btn && sub) {
      sub.textContent = text;
      sub.style.color = color;
      btn.style.borderColor = !_status.enabled ? "var(--line-soft)" : color;
    }

    const tile = document.querySelector('#proFreeGridBoard [data-wid="w_auto_shutdown"]');
    if (tile) {
      const tileSub = tile.querySelector(".pro-tile-sub");
      if (tileSub) {
        tileSub.textContent = text;
        tileSub.style.color = color;
        tileSub.style.fontVariantNumeric = "tabular-nums";
      }
    }
  }

  function renderCountdownBanner() {
    let banner = document.getElementById("tkAutoShutdownBanner");
    if (!_status.enabled || _status.phase !== "countdown") {
      if (banner) banner.remove();
      return;
    }
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "tkAutoShutdownBanner";
      banner.style.cssText =
        "position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:9900;display:flex;align-items:center;gap:14px;padding:10px 16px;border-radius:12px;background:var(--panel-solid,#1c2029);border:1px solid color-mix(in srgb,var(--red,#e5484d) 48%,var(--line));box-shadow:0 12px 32px rgba(0,0,0,0.42);color:var(--text);font-size:13px;";
      document.body.appendChild(banner);
    }
    banner.innerHTML = `
      <span style="font-variant-numeric:tabular-nums;font-weight:600;">系统将在 <strong style="color:var(--red,#e5484d);">${_status.remainingSec}</strong> 秒后自动关机</span>
      <button type="button" class="btn" id="tkCancelShutdownBannerBtn" style="height:28px;padding:0 12px;font-size:12px;">取消关机</button>
    `;
    const cancelBtn = document.getElementById("tkCancelShutdownBannerBtn");
    if (cancelBtn) {
      cancelBtn.onclick = () => window.cancelAutoShutdownPlan();
    }
  }

  function refreshModalState() {
    const modal = document.getElementById("tkAutoShutdownModal");
    if (!modal || modal.style.display === "none") return;
    const statusBox = document.getElementById("tkAsCurrentStatus");
    if (statusBox) {
      if (!_status.enabled) {
        statusBox.textContent = "当前状态：未开启";
      } else if (_status.phase === "countdown") {
        statusBox.textContent = `当前状态：缓冲倒计时 ${_status.remainingSec} 秒后关机`;
      } else if (_status.mode === "timer") {
        statusBox.textContent = `当前状态：${_status.summary}（剩余 ${formatSec(_status.remainingSec)}）`;
      } else {
        statusBox.textContent = `当前状态：${_status.summary}`;
      }
    }
    const cancelBtn = document.getElementById("tkAsCancelBtn");
    if (cancelBtn) cancelBtn.style.display = _status.enabled ? "inline-flex" : "none";
  }

  function applyStatus(next) {
    if (!next || typeof next !== "object") return;
    _status = { ..._status, ...next };
    updateButtonBadge();
    renderCountdownBanner();
    refreshModalState();
    if (_status.enabled && !_uiTicker) {
      _uiTicker = setInterval(async () => {
        if (!window.h3Studio || typeof window.h3Studio.getAutoShutdownStatus !== "function") return;
        try {
          const latest = await window.h3Studio.getAutoShutdownStatus();
          if (latest && latest.ok) {
            _status = { ..._status, ...latest };
            updateButtonBadge();
            renderCountdownBanner();
            refreshModalState();
            if (!_status.enabled && _uiTicker) {
              clearInterval(_uiTicker);
              _uiTicker = null;
            }
          }
        } catch (_err) {
          console.warn("autoShutdown poll:", _err && _err.message);
        }
      }, 1000);
    } else if (!_status.enabled && _uiTicker) {
      clearInterval(_uiTicker);
      _uiTicker = null;
    }
  }

  window.cancelAutoShutdownPlan = async function () {
    if (!window.h3Studio || typeof window.h3Studio.cancelAutoShutdown !== "function") return;
    const res = await window.h3Studio.cancelAutoShutdown();
    if (res && res.ok) applyStatus(res);
  };

  window.openAutoShutdownModal = async function () {
    if (window.h3Studio && typeof window.h3Studio.getAutoShutdownStatus === "function") {
      try {
        const res = await window.h3Studio.getAutoShutdownStatus();
        if (res && res.ok) applyStatus(res);
      } catch (_err) {
        console.warn("autoShutdown fetch:", _err && _err.message);
      }
    }
    if (_status.mode === "timer" || _status.mode === "after_jobs") {
      _selectedTab = _status.mode;
    }

    let modal = document.getElementById("tkAutoShutdownModal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "tkAutoShutdownModal";
      modal.className = "modal-backdrop";
      modal.onclick = (e) => {
        if (e.target === modal) modal.style.display = "none";
      };
      document.body.appendChild(modal);
    }

    const renderBody = () => {
      const isJobs = _selectedTab === "after_jobs";
      modal.innerHTML = `
        <div class="modal-card" style="width:440px;" onclick="event.stopPropagation()">
          <div class="modal-header">
            <div class="modal-title-group">
              <div>
                <h3 class="modal-title-text">自动关机</h3>
                <div class="modal-sub-text">挂机跑片完成后或到达设定时间自动关闭电脑</div>
              </div>
            </div>
            <button class="modal-close-btn" onclick="document.getElementById('tkAutoShutdownModal').style.display='none'" title="关闭">
              <svg class="svg-ic" style="width:15px;height:15px;"><use href="#ic-close"></use></svg>
            </button>
          </div>

          <div class="modal-body" style="gap:14px;">
            <div id="tkAsCurrentStatus" style="padding:9px 12px;border-radius:8px;background:var(--panel-2);border:1px solid var(--line-soft);font-size:12.5px;color:var(--text-soft);font-variant-numeric:tabular-nums;"></div>

            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <button type="button" class="btn" id="tkAsTabJobs" style="height:34px;justify-content:center;${isJobs ? "border-color:var(--blue);color:var(--text);font-weight:600;" : "color:var(--muted);"}">任务跑完后关机</button>
              <button type="button" class="btn" id="tkAsTabTimer" style="height:34px;justify-content:center;${!isJobs ? "border-color:var(--blue);color:var(--text);font-weight:600;" : "color:var(--muted);"}">定时关机</button>
            </div>

            ${
              isJobs
                ? `<div style="font-size:12.5px;line-height:1.65;color:var(--muted);padding:10px 12px;border-radius:8px;background:var(--panel-2);border:1px solid var(--line-soft);">
                    监控主批量队列与自由创作台队列，全部任务清空并稳定 10 秒后，进入 60 秒可取消缓冲倒计时。<br/>
                    若当前尚无运行中的任务，将先等待任务启动，不会立即关机。
                  </div>`
                : `<div style="display:flex;flex-direction:column;gap:10px;">
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      <button type="button" class="btn tk-as-preset" data-mins="30" style="height:28px;padding:0 10px;font-size:12px;">30 分钟</button>
                      <button type="button" class="btn tk-as-preset" data-mins="60" style="height:28px;padding:0 10px;font-size:12px;">1 小时</button>
                      <button type="button" class="btn tk-as-preset" data-mins="120" style="height:28px;padding:0 10px;font-size:12px;">2 小时</button>
                      <button type="button" class="btn tk-as-preset" data-mins="180" style="height:28px;padding:0 10px;font-size:12px;">3 小时</button>
                    </div>
                    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
                      <div>
                        <label style="font-size:12px;color:var(--muted);display:block;margin-bottom:5px;">倒计时（分钟）</label>
                        <input type="number" id="tkAsMinutesInput" class="input-box" min="1" max="1440" value="60" placeholder="例如 60" />
                      </div>
                      <div>
                        <label style="font-size:12px;color:var(--muted);display:block;margin-bottom:5px;">或指定时间点</label>
                        <input type="time" id="tkAsAtTimeInput" class="input-box" value="" />
                      </div>
                    </div>
                  </div>`
            }

            <div style="font-size:11.5px;color:var(--muted);">
              安全保护：关机前提供 60 秒可取消缓冲倒计时，不会强制丢弃未保存文件。
            </div>
          </div>

          <div class="modal-footer" style="justify-content:space-between;">
            <button type="button" class="btn" id="tkAsCancelBtn" style="display:none;color:var(--red,#e5484d);">取消自动关机</button>
            <div style="display:flex;gap:8px;margin-left:auto;">
              <button type="button" class="btn" onclick="document.getElementById('tkAutoShutdownModal').style.display='none'">关闭</button>
              <button type="button" class="btn btn-primary" id="tkAsConfirmBtn">${isJobs ? "开启任务后关机" : "开启定时关机"}</button>
            </div>
          </div>
        </div>
      `;

      refreshModalState();

      document.getElementById("tkAsTabJobs").onclick = () => {
        _selectedTab = "after_jobs";
        renderBody();
      };
      document.getElementById("tkAsTabTimer").onclick = () => {
        _selectedTab = "timer";
        renderBody();
      };
      modal.querySelectorAll(".tk-as-preset").forEach((b) => {
        b.onclick = () => {
          const minEl = document.getElementById("tkAsMinutesInput");
          const timeEl = document.getElementById("tkAsAtTimeInput");
          if (minEl) minEl.value = b.getAttribute("data-mins") || "60";
          if (timeEl) timeEl.value = "";
        };
      });
      const cancelBtn = document.getElementById("tkAsCancelBtn");
      if (cancelBtn) {
        cancelBtn.onclick = async () => {
          await window.cancelAutoShutdownPlan();
          modal.style.display = "none";
        };
      }
      document.getElementById("tkAsConfirmBtn").onclick = async () => {
        if (!window.h3Studio || typeof window.h3Studio.setAutoShutdown !== "function") {
          if (typeof showToast === "function") {
            showToast("自动关机后台接口尚未加载，请完全关闭并重新打开工作台后再试", "warning");
          }
          return;
        }
        const payload =
          _selectedTab === "after_jobs"
            ? { mode: "after_jobs" }
            : {
                mode: "timer",
                minutes: Number(document.getElementById("tkAsMinutesInput")?.value || 60),
                atTime: String(document.getElementById("tkAsAtTimeInput")?.value || "").trim(),
              };
        try {
          const res = await window.h3Studio.setAutoShutdown(payload);
          if (res && res.ok) {
            applyStatus(res);
            modal.style.display = "none";
          } else if (typeof showToast === "function") {
            showToast((res && res.error) || "设置自动关机失败", "warning");
          }
        } catch (err) {
          if (typeof showToast === "function") {
            showToast(`设置自动关机失败：${(err && err.message) || err}（如刚更新请完全重启工作台）`, "error");
          }
        }
      };
    };

    renderBody();
    modal.style.display = "flex";
  };

  function initListener() {
    if (window.h3Studio && typeof window.h3Studio.onAutoShutdownUpdated === "function") {
      window.h3Studio.onAutoShutdownUpdated((st) => applyStatus(st));
    }
    if (window.h3Studio && typeof window.h3Studio.getAutoShutdownStatus === "function") {
      window.h3Studio
        .getAutoShutdownStatus()
        .then((res) => {
          if (res && res.ok) applyStatus(res);
        })
        .catch((err) => {
          console.warn("autoShutdown init:", err && err.message);
        });
    }
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initListener, { once: true });
  } else {
    initListener();
  }
})();



