// ==================== RunningHub (RH) × Google Flow 双平台切换与 Cookie 账号池引擎 ====================
let FLOW_ACCOUNTS_LIST = [];
const FLOW_MODELS_CATALOG = {
  veo_3_1_fast_ultra_free: {
    id: "veo_3_1_fast_ultra_free",
    flowInternalKey: "veo_3_1_t2v_fast_ultra_relaxed",
    label: "Veo 3.1 - Fast (Ultra 免费无限)",
    shortLabel: "♾️ Veo 3.1 Fast (0点)",
    hasAudio: true,
    isFreeUnlimited: true,
    supportsResolutions: ["720p"],
    supportsDurations: [8],
    defaultDuration: 8,
    costNormal: 20,
    costPro: 20,
    costUltra: 0,
    badge: "♾️ ULTRA 0点无限",
    badgeColor: "var(--green)",
  },
  veo_3_1_lite_ultra_free: {
    id: "veo_3_1_lite_ultra_free",
    flowInternalKey: "veo_3_1_t2v_lite_low_priority",
    label: "Veo 3.1 - Lite (Ultra 免费无限)",
    shortLabel: "♾️ Veo 3.1 Lite (0点)",
    hasAudio: true,
    isFreeUnlimited: true,
    supportsResolutions: ["720p"],
    supportsDurations: [8],
    defaultDuration: 8,
    costNormal: 10,
    costPro: 10,
    costUltra: 0,
    badge: "♾️ ULTRA 0点无限",
    badgeColor: "var(--green)",
  },
  veo_3_1_lite: {
    id: "veo_3_1_lite",
    flowInternalKey: "veo_3_1_t2v_lite",
    label: "Veo 3.1 - Lite",
    shortLabel: "🔊 Veo 3.1 - Lite",
    hasAudio: true,
    isFreeUnlimited: false,
    supportsResolutions: ["720p"],
    supportsDurations: [8],
    defaultDuration: 8,
    costNormal: 10,
    costPro: 10,
    costUltra: 5,
    badge: "10点 / Ultra 5点",
    badgeColor: "var(--blue-bright)",
  },
  veo_3_1_fast: {
    id: "veo_3_1_fast",
    flowInternalKey: "veo_3_1_t2v_fast",
    label: "Veo 3.1 - Fast",
    shortLabel: "🔊 Veo 3.1 - Fast",
    hasAudio: true,
    isFreeUnlimited: false,
    supportsResolutions: ["720p"],
    supportsDurations: [8],
    defaultDuration: 8,
    costNormal: 20,
    costPro: 20,
    costUltra: 0,
    badge: "20点 / Ultra 0点",
    badgeColor: "var(--cyan-accent)",
  },
  omni_1_2_flash: {
    id: "omni_1_2_flash",
    flowInternalKey: "macaron_cookie_t2v_8s",
    label: "Omni 1.2 Flash",
    shortLabel: "🔊 Omni 1.2 Flash",
    hasAudio: true,
    isFreeUnlimited: false,
    supportsResolutions: ["720p", "360p"],
    supportsDurations: [3, 4, 5, 6, 7, 8, 9, 10],
    defaultDuration: 8,
    costNormal: 24,
    costPro: 24,
    costUltra: 24,
    badge: "8秒 24点 · 3~10秒可选",
    badgeColor: "var(--cyan-accent)",
  },
  omni_1_1_flash: {
    id: "omni_1_1_flash",
    flowInternalKey: "abra_t2v_8s",
    label: "Omni 1.1 Flash",
    shortLabel: "🔊 Omni 1.1 Flash",
    hasAudio: true,
    isFreeUnlimited: false,
    supportsResolutions: ["720p", "360p"],
    supportsDurations: [4, 6, 8, 10],
    defaultDuration: 8,
    costNormal: 12,
    costPro: 12,
    costUltra: 12,
    badge: "8秒 12点 · 4~10秒可选",
    badgeColor: "var(--cyan-accent)",
  },
  veo_3_1_quality: {
    id: "veo_3_1_quality",
    flowInternalKey: "veo_3_1_t2v_portrait",
    label: "Veo 3.1 - Quality",
    shortLabel: "🔊 Veo 3.1 - Quality",
    hasAudio: true,
    isFreeUnlimited: false,
    supportsResolutions: ["720p"],
    supportsDurations: [8],
    defaultDuration: 8,
    costNormal: 100,
    costPro: 100,
    costUltra: 100,
    badge: "100点/条 · 精修",
    badgeColor: "var(--purple-bright)",
  },
};
let FLOW_RUN_TIER = "omni_1_2_flash";
let FLOW_REF_MODE = "ingredients"; // "ingredients" (素材/多图参考) | "frames" (首尾帧)
let FLOW_ASPECT_RATIO = "9:16"; // "9:16" | "16:9"
let FLOW_RESOLUTION = "720p"; // "720p" | "360p"
let FLOW_DURATION_SEC = 8; // 3~10 (默认 8秒)
let FLOW_BATCH_COUNT = 1; // 1 | 2 | 3 | 4 (网页默认 x2，工作台默认 x1 省一半点数)
let FLOW_SUB_POOL = "cookie"; // "cookie" | "profile"
let ENGINE_WHEEL_THROTTLE_TS = 0;

function normalizeFlowModelIdUi(modelId, modelLabel) {
  const id = String(modelId || "").trim();
  if (FLOW_MODELS_CATALOG[id]) return id;
  if (id === "fast") return "veo_3_1_fast";
  if (id === "quality") return "veo_3_1_quality";
  const t = `${id} ${modelLabel || ""}`;
  if (/omni[\s_-]*1[._]?2|1\.2/i.test(t)) return "omni_1_2_flash";
  if (/omni[\s_-]*1[._]?1|1\.1/i.test(t)) return "omni_1_1_flash";
  if (/quality/i.test(t)) return "veo_3_1_quality";
  if (/lite/i.test(t) && /ultra|free|无限|relaxed|low/i.test(t)) return "veo_3_1_lite_ultra_free";
  if (/fast/i.test(t) && /ultra|free|无限|relaxed|low/i.test(t)) return "veo_3_1_fast_ultra_free";
  if (/lite/i.test(t)) return "veo_3_1_lite";
  if (/fast/i.test(t)) return "veo_3_1_fast";
  return FLOW_RUN_TIER || "omni_1_2_flash";
}

function getFlowModelMeta(modelId) {
  if (modelId === "fast") modelId = "veo_3_1_fast";
  if (modelId === "quality") modelId = "veo_3_1_quality";
  return FLOW_MODELS_CATALOG[modelId] || FLOW_MODELS_CATALOG.veo_3_1_lite;
}

function getFlowSingleRunCreditCost(
  modelId = FLOW_RUN_TIER,
  batchCount = FLOW_BATCH_COUNT,
  resolution = FLOW_RESOLUTION,
  durationSec = FLOW_DURATION_SEC
) {
  const meta = getFlowModelMeta(modelId);
  const cnt = Math.max(1, Math.min(4, parseInt(batchCount, 10) || 1));
  if (meta.isFreeUnlimited) return 0;
  const res = resolution === "360p" && (meta.supportsResolutions || []).includes("360p") ? "360p" : "720p";
  const durs = meta.supportsDurations || [8];
  const reqDur = Math.round(Number(durationSec) || meta.defaultDuration || 8);
  const dur = durs.includes(reqDur)
    ? reqDur
    : reqDur >= durs[durs.length - 1]
    ? durs[durs.length - 1]
    : reqDur <= durs[0]
    ? durs[0]
    : durs.filter((x) => x <= reqDur).pop() || durs[0];

  if (meta.id === "omni_1_2_flash") {
    // 实测 flow.google.com：Omni 1.2 Flash 720p 为 3点/秒 (8秒=24点)，360p 为 1点/秒 (8秒=8点)
    const perSec = res === "360p" ? 1 : 3;
    return perSec * dur * cnt;
  }
  if (meta.id === "omni_1_1_flash") {
    // 实测 flow.google.com：Omni 1.1 Flash 720p (4s=7, 6s=10, 8s=12, 10s=15)，360p (4s=4, 6s=5, 8s=6, 10s=7)
    const map720 = { 4: 7, 6: 10, 8: 12, 10: 15 };
    const map360 = { 4: 4, 6: 5, 8: 6, 10: 7 };
    const unit = (res === "360p" ? map360[dur] : map720[dur]) || 12;
    return unit * cnt;
  }

  // Veo 3.1 系列固定 720p · 8秒
  const hasUltra = FLOW_ACCOUNTS_LIST.some((a) => a.tier === "ULTRA" && a.status === "connected");
  const unit = hasUltra && meta.costUltra !== undefined ? meta.costUltra : meta.costNormal ?? 10;
  return unit * cnt;
}

function computeTotalFlowPoolCredits() {
  const seenEmails = new Set();
  let total = 0;
  for (const x of FLOW_ACCOUNTS_LIST) {
    if (!x || (!x.creditsDetected && !x.customCredits) || x.credits === null || x.credits === undefined || x.credits === "") {
      continue;
    }
    const emKey = String(x.email || "").toLowerCase().trim();
    if (emKey && seenEmails.has(emKey)) continue;
    if (emKey) seenEmails.add(emKey);
    total += Math.max(0, parseInt(x.credits, 10) || 0);
  }
  return total;
}

function syncFlowTopBadges() {
  try { setTimeout(syncFlowParamBar, 0); } catch (_) {}
  const curCh =
    typeof parseDispatchChannels === "function"
      ? parseDispatchChannels((STATE && STATE.dispatchStrategy) || "web+api")
      : { web: true, api: true, colab: false, flow: false };
  const isFlowOnly = Boolean(curCh.flow && !curCh.web && !curCh.api && !curCh.colab);
  const runnerBadge = document.getElementById("runnerEngineBadge");
  const runnerTxt = document.getElementById("runnerEngineBadgeText");
  const stratQuickBadge = document.getElementById("topStrategyQuickBadge");
  const quickTxt = document.getElementById("topStrategyQuickText");
  const sel = document.getElementById("flowModelSelect");
  const refSel = document.getElementById("flowRefModeSelect");
  const aspSel = document.getElementById("flowAspectSelect");
  const resSel = document.getElementById("flowResolutionSelect");
  const durSel = document.getElementById("flowDurationSelect");
  const cntSel = document.getElementById("flowBatchCountSelect");
  const costBadge = document.getElementById("flowCostPreviewBadge");
  const sumStratEl = document.getElementById("flowSumStrategy");
  const meta = getFlowModelMeta(FLOW_RUN_TIER);

  const allowedRes = meta.supportsResolutions || ["720p"];
  if (!allowedRes.includes(FLOW_RESOLUTION)) {
    FLOW_RESOLUTION = "720p";
  }
  const allowedDurs = meta.supportsDurations || [8];
  if (!allowedDurs.includes(Number(FLOW_DURATION_SEC))) {
    FLOW_DURATION_SEC = meta.defaultDuration || 8;
  }

  if (sel && sel.value !== meta.id) sel.value = meta.id;
  if (refSel && refSel.value !== FLOW_REF_MODE) refSel.value = FLOW_REF_MODE;
  if (aspSel && aspSel.value !== FLOW_ASPECT_RATIO) aspSel.value = FLOW_ASPECT_RATIO;
  if (resSel) {
    resSel.innerHTML = allowedRes
      .map((r) => `<option value="${r}" ${r === FLOW_RESOLUTION ? "selected" : ""}>${r === "720p" ? "720p 高清" : "360p 省点"}</option>`)
      .join("");
    resSel.value = FLOW_RESOLUTION;
    resSel.disabled = allowedRes.length <= 1;
    resSel.style.opacity = allowedRes.length <= 1 ? "0.78" : "1";
  }
  if (durSel) {
    durSel.innerHTML = allowedDurs
      .map((d) => {
        const c = getFlowSingleRunCreditCost(meta.id, 1, FLOW_RESOLUTION, d);
        const tag = allowedDurs.length <= 1 ? `⏱️ ${d}秒 (固定)` : `⏱️ ${d}秒 (${c}点)`;
        return `<option value="${d}" ${d === Number(FLOW_DURATION_SEC) ? "selected" : ""}>${tag}</option>`;
      })
      .join("");
    durSel.value = String(FLOW_DURATION_SEC);
    durSel.disabled = allowedDurs.length <= 1;
    durSel.style.opacity = allowedDurs.length <= 1 ? "0.78" : "1";
  }
  if (cntSel && cntSel.value !== String(FLOW_BATCH_COUNT)) cntSel.value = String(FLOW_BATCH_COUNT);

  const singleCost = getFlowSingleRunCreditCost(meta.id, FLOW_BATCH_COUNT, FLOW_RESOLUTION, FLOW_DURATION_SEC);
  if (costBadge) {
    if (meta.isFreeUnlimited || singleCost === 0) {
      costBadge.style.color = "var(--green)";
      costBadge.style.borderColor = "rgba(52,211,153,0.45)";
      costBadge.style.background = "rgba(16,185,129,0.14)";
      costBadge.textContent = `♾️ 0点/次 (${FLOW_DURATION_SEC}秒·x${FLOW_BATCH_COUNT})`;
    } else {
      costBadge.style.color = "var(--purple-bright)";
      costBadge.style.borderColor = "rgba(167,139,250,0.38)";
      costBadge.style.background = "rgba(139,92,246,0.14)";
      costBadge.textContent = `⚡ ${singleCost}点/次 (${FLOW_RESOLUTION}·${FLOW_DURATION_SEC}秒·x${FLOW_BATCH_COUNT})`;
    }
  }
  if (sumStratEl) {
    const ultraCnt = FLOW_ACCOUNTS_LIST.filter((a) => a.tier === "ULTRA").length;
    const proCnt = FLOW_ACCOUNTS_LIST.filter((a) => a.tier === "PRO").length;
    const normCnt = Math.max(0, FLOW_ACCOUNTS_LIST.length - ultraCnt - proCnt);
    sumStratEl.innerHTML = `
      <span class="sum-stat-group">
        <span class="sum-stat-item">Ultra <strong style="color:var(--text);">${ultraCnt}</strong></span>
        <span class="sum-stat-sep">/</span>
        <span class="sum-stat-item">Pro <strong style="color:var(--text);">${proCnt}</strong></span>
        <span class="sum-stat-sep">/</span>
        <span class="sum-stat-item">普通 <strong style="color:var(--text);">${normCnt}</strong></span>
      </span>`;
  }

  if (sel) {
    sel.style.color = meta.isFreeUnlimited ? "var(--green)" : "var(--cyan-accent)";
    sel.style.borderColor = meta.isFreeUnlimited ? "rgba(52,211,153,0.5)" : "rgba(56,189,248,0.45)";
  }
  if (runnerBadge && runnerTxt) {
    if (isFlowOnly) {
      runnerBadge.style.borderColor = "rgba(56, 189, 248, 0.55)";
      runnerTxt.style.color = "var(--cyan-accent)";
      runnerTxt.innerHTML = `<span>FLOW</span>`;
      if (stratQuickBadge) {
        stratQuickBadge.style.display = "inline-flex";
        stratQuickBadge.title = `当前跑片通道：🌊 Google Flow（${meta.label} · ${FLOW_RESOLUTION} · ${FLOW_DURATION_SEC}秒 · 单次消耗 ${singleCost} 点）`;
      }
      if (quickTxt) {
        quickTxt.innerHTML = `<span style="color:${meta.isFreeUnlimited ? "var(--green)" : "var(--cyan-accent)"};font-weight:700;">🌊 ${escapeHtmlText(meta.shortLabel)} · ${FLOW_DURATION_SEC}s · ${singleCost}点</span>`;
      }
    } else {
      runnerBadge.style.borderColor = "rgba(74, 210, 149, 0.45)";
      runnerTxt.style.color = "var(--green)";
      runnerTxt.innerHTML = `<span>${curCh.flow ? "RH+FLOW" : "RH"}</span>`;
      if (stratQuickBadge) {
        stratQuickBadge.style.display = "inline-flex";
        stratQuickBadge.title = "点击循环切换跑片通道开关（同步更新算力额度）";
      }
    }
  }
}

function jumpToFlowSettingsSection() {
  const settingsBtn = document.querySelector('.nav-tab[data-tab="settings"]');
  if (typeof switchTab === "function") {
    switchTab("settings", settingsBtn);
  }
  setTimeout(() => {
    const card = document.getElementById("flowSettingsSectionCard");
    if (card && typeof card.scrollIntoView === "function") {
      card.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, 60);
}

function setFlowRefMode(mode) {
  FLOW_REF_MODE = mode === "frames" ? "frames" : "ingredients";
  try {
    localStorage.setItem("h3_flow_ref_mode", FLOW_REF_MODE);
  } catch {}
  syncFlowTopBadges();
  pushFlowRuntimeOptionsToBackend();
  showToast(
    FLOW_REF_MODE === "frames"
      ? "已切换 Flow 视频模式为【🖼️ 帧 (首尾帧 Start/End Frames)】"
      : "已切换 Flow 视频模式为【🧩 素材 (Ingredients 多图/角色参考)】",
    "info"
  );
}

function setFlowAspectRatio(ratio) {
  FLOW_ASPECT_RATIO = ratio === "16:9" ? "16:9" : "9:16";
  try {
    localStorage.setItem("h3_flow_aspect_ratio", FLOW_ASPECT_RATIO);
  } catch {}
  syncFlowTopBadges();
  pushFlowRuntimeOptionsToBackend();
  showToast(`已切换 Flow 视频画面比例为【${FLOW_ASPECT_RATIO}】`, "info");
}

function setFlowResolution(res) {
  FLOW_RESOLUTION = res === "360p" ? "360p" : "720p";
  try {
    localStorage.setItem("h3_flow_resolution", FLOW_RESOLUTION);
  } catch {}
  syncFlowTopBadges();
  pushFlowRuntimeOptionsToBackend();
  if (STATE) updateTopComputeQuotaPill(STATE);
  const cost = getFlowSingleRunCreditCost(FLOW_RUN_TIER, FLOW_BATCH_COUNT, FLOW_RESOLUTION, FLOW_DURATION_SEC);
  showToast(`已切换 Flow 视频分辨率为【${FLOW_RESOLUTION}】（${FLOW_DURATION_SEC}秒 · 单次消耗 ${cost} 点）`, "info");
}

function setFlowDurationSec(sec) {
  const num = parseInt(sec, 10) || 8;
  FLOW_DURATION_SEC = Math.max(3, Math.min(10, num));
  try {
    localStorage.setItem("h3_flow_duration_sec", String(FLOW_DURATION_SEC));
  } catch {}
  syncFlowTopBadges();
  pushFlowRuntimeOptionsToBackend();
  if (STATE) updateTopComputeQuotaPill(STATE);
  const cost = getFlowSingleRunCreditCost(FLOW_RUN_TIER, FLOW_BATCH_COUNT, FLOW_RESOLUTION, FLOW_DURATION_SEC);
  showToast(`已切换 Flow 视频时长为【${FLOW_DURATION_SEC} 秒】（${FLOW_RESOLUTION} · 单次消耗 ${cost} 点）`, "info");
}

function setFlowBatchCount(cnt) {
  FLOW_BATCH_COUNT = Math.max(1, Math.min(4, parseInt(cnt, 10) || 1));
  try {
    localStorage.setItem("h3_flow_batch_count", String(FLOW_BATCH_COUNT));
  } catch {}
  syncFlowTopBadges();
  pushFlowRuntimeOptionsToBackend();
  if (STATE) updateTopComputeQuotaPill(STATE);
  const cost = getFlowSingleRunCreditCost(FLOW_RUN_TIER, FLOW_BATCH_COUNT, FLOW_RESOLUTION, FLOW_DURATION_SEC);
  showToast(`已切换 Flow 单次生成数量为【x${FLOW_BATCH_COUNT}】（每次消耗 ${cost} 点）`, "info");
}

function getDefaultCreditsForFlowTier(tier) {
  // ULTRA / PRO / 普通用户 均不自带预设虚标点数，统一通过扫描识别真实点数（或手动微调）
  return null;
}

function loadFlowAccountsFromStorage() {
  try {
    const savedEngine = localStorage.getItem("h3_active_platform_engine");
    if (savedEngine === "flow" || savedEngine === "rh") {
      ACTIVE_PLATFORM_ENGINE = savedEngine;
    }
    const savedFlowSub = localStorage.getItem("h3_flow_sub_pool");
    if (savedFlowSub === "cookie" || savedFlowSub === "profile") {
      FLOW_SUB_POOL = savedFlowSub;
    }
    const savedRhSub = localStorage.getItem("h3_rh_sub_pool");
    if (savedRhSub === "api" || savedRhSub === "web") {
      CURRENT_ACC_POOL_VIEW = savedRhSub;
      USER_MANUAL_POOL_TAB = true;
    }
    const savedModel = localStorage.getItem("h3_flow_model_id");
    if (savedModel && FLOW_MODELS_CATALOG[savedModel]) {
      FLOW_RUN_TIER = savedModel;
    }
    const savedRef = localStorage.getItem("h3_flow_ref_mode");
    if (savedRef === "frames" || savedRef === "ingredients") {
      FLOW_REF_MODE = savedRef;
    }
    const savedAsp = localStorage.getItem("h3_flow_aspect_ratio");
    if (savedAsp === "16:9" || savedAsp === "9:16") {
      FLOW_ASPECT_RATIO = savedAsp;
    }
    const savedRes = localStorage.getItem("h3_flow_resolution");
    if (savedRes === "720p" || savedRes === "360p") {
      FLOW_RESOLUTION = savedRes;
    }
    const savedDur = parseInt(localStorage.getItem("h3_flow_duration_sec") || "8", 10);
    if (savedDur >= 3 && savedDur <= 10) {
      FLOW_DURATION_SEC = savedDur;
    }
    const savedCnt = parseInt(localStorage.getItem("h3_flow_batch_count") || "1", 10);
    if ([1, 2, 3, 4].includes(savedCnt)) {
      FLOW_BATCH_COUNT = savedCnt;
    }
    const sel = document.getElementById("flowModelSelect");
    if (sel) sel.value = FLOW_RUN_TIER;
  } catch {}
  try {
    const raw = localStorage.getItem("h3_flow_accounts_v1");
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const migratedNoPreset = localStorage.getItem("h3_flow_no_preset_credits_v4") === "1";
        let changed = false;
        const cleaned = parsed.filter(
          (a) => a && a.id !== "flow_demo_1" && a.id !== "flow_demo_2" && !/@workspace\.google\.com$/i.test(String(a.email || ""))
        );
        if (cleaned.length !== parsed.length) changed = true;
        for (let i = 0; i < cleaned.length; i++) {
          const acc = cleaned[i];
          if (!acc.id || typeof acc.id !== "string" || !acc.id.trim()) {
            const bt = String(acc.browserType || "chrome").toLowerCase();
            const pSlug = String(acc.profileDir || acc.email || i).replace(/[^\w]+/g, "_");
            acc.id = `flow_${bt}_${pSlug}_${Date.now()}_${i}`;
            changed = true;
          }
          if (!migratedNoPreset && !acc.creditsDetected) {
            acc.credits = null;
            acc.customCredits = false;
            acc.creditsDetected = false;
            changed = true;
          } else if (!acc.creditsDetected && !acc.customCredits && acc.credits !== null) {
            acc.credits = null;
            changed = true;
          }
        }
        FLOW_ACCOUNTS_LIST = cleaned;
        if (!migratedNoPreset) {
          localStorage.setItem("h3_flow_no_preset_credits_v4", "1");
        }
        if (changed) {
          try {
            localStorage.setItem("h3_flow_accounts_v1", JSON.stringify(FLOW_ACCOUNTS_LIST));
          } catch {}
        }
        // 启动时不再自动同步扫全部浏览器分身，避免开屏阻塞；直接展示上次保存的列表，需要时手动点「扫描点数」
        return;
      }
    }
  } catch {}
  FLOW_ACCOUNTS_LIST = [];
}

let _mergedBackendFlowSandboxOnce = false;
const _sessionDeletedFlowKeys = new Set();

function syncFlowAccountsFromBackendState(st) {
  if (!st || !Array.isArray(st.flowAccounts)) return;
  _mergedBackendFlowSandboxOnce = true;
  let added = false;
  for (const acc of st.flowAccounts) {
    if (!acc || !acc.profileDir) continue;
    const key = String(acc.profileDir).trim().toLowerCase();
    if (_sessionDeletedFlowKeys.has(key) || (acc.id && _sessionDeletedFlowKeys.has(String(acc.id)))) continue;
    const exists = FLOW_ACCOUNTS_LIST.some(
      (x) => x && ((x.id && x.id === acc.id) || (x.profileDir && String(x.profileDir).trim().toLowerCase() === key))
    );
    if (!exists) {
      FLOW_ACCOUNTS_LIST.push({
        id: acc.id || `flow_${acc.profileDir}`,
        email: acc.email || acc.profileDir,
        note: acc.note || acc.email || acc.profileDir,
        profileName: acc.note || acc.email || acc.profileDir,
        tier: String(acc.tier || "PRO").toUpperCase(),
        profileDir: acc.profileDir,
        browserType: acc.browserType || "chrome",
        browserExe: acc.browserExe || "",
        credits: Number(acc.credits || 0),
        status: acc.connStatus || acc.status || "connected",
        connStatus: acc.connStatus || acc.status || "connected",
        disabled: Boolean(acc.disabled),
        createdAt: acc.createdAt || Date.now(),
      });
      added = true;
    }
  }
  if (added) {
    try {
      localStorage.setItem("h3_flow_accounts_v1", JSON.stringify(FLOW_ACCOUNTS_LIST));
    } catch {}
    renderFlowAccountsPool();
  }
}

async function pushFlowRuntimeOptionsToBackend(explicitAccountsWrite = false) {
  if (!window.h3Studio || typeof window.h3Studio.syncFlowRuntimeOptions !== "function") return;
  try {
    const meta = getFlowModelMeta(FLOW_RUN_TIER);
    const curStrat = (STATE && STATE.dispatchStrategy) || "hybrid";
    const curCh = parseDispatchChannels(curStrat);
    const isFlowOnly = Boolean(curCh.flow && !curCh.web && !curCh.api && !curCh.colab);
    const payload = {
      activePlatformEngine: isFlowOnly ? "flow" : "rh",
      flowModelId: meta.id,
      flowModelLabel: meta.label,
      flowRefMode: FLOW_REF_MODE,
      flowAspectRatio: FLOW_ASPECT_RATIO,
      flowResolution: FLOW_RESOLUTION,
      flowDurationSec: FLOW_DURATION_SEC,
      flowBatchCount: FLOW_BATCH_COUNT,
    };
    if (explicitAccountsWrite) {
      payload.flowAccounts = FLOW_ACCOUNTS_LIST;
      payload.explicitAccountsWrite = true;
    }
    await window.h3Studio.syncFlowRuntimeOptions(payload);
  } catch {}
}

function saveFlowAccountsToStorage() {
  _mergedBackendFlowSandboxOnce = true;
  try {
    localStorage.setItem("h3_flow_accounts_v1", JSON.stringify(FLOW_ACCOUNTS_LIST));
  } catch {}
  pushFlowRuntimeOptionsToBackend(true);
}

function togglePlatformEngine() {
  switchPlatformEngine(ACTIVE_PLATFORM_ENGINE === "rh" ? "flow" : "rh");
}

function handleEngineSwitchWheel(e) {
  // 禁用滚轮误触切换（防止页面上下滚动惯性经过顶栏或铭牌时把 Flow 自动切回 RH），仅保留点击切换
}

function syncPlatformEngineDOM() {
  const isHub = ACTIVE_PLATFORM_ENGINE === "hub";
  const isFlow = ACTIVE_PLATFORM_ENGINE === "flow";
  const isDreamina = ACTIVE_PLATFORM_ENGINE === "dreamina";
  const isHiggsfield = ACTIVE_PLATFORM_ENGINE === "higgsfield";

  // 1. 顶栏双核拨杆同步
  const topSw = document.getElementById("topEngineCoreSwitch");
  const btnRh = document.getElementById("btnTopEngineRh");
  const btnFlow = document.getElementById("btnTopEngineFlow");
  if (topSw) topSw.classList.toggle("is-flow", isFlow);
  if (btnRh) btnRh.className = `engine-core-opt ${!isFlow && !isDreamina && !isHub ? "active-rh" : ""}`;
  if (btnFlow) btnFlow.className = `engine-core-opt ${isFlow ? "active-flow" : ""}`;

  // 2. 跑片主页胶囊同步
  syncFlowTopBadges();

  // 3. 账号算力池切换铭牌与子面板同步
  const flipScene = document.getElementById("accEngineFlipScene");
  const stickyHead = document.getElementById("accStickyFrostHeader");
  const subRh = document.getElementById("accSubSwitchRh");
  const subFlow = document.getElementById("accSubSwitchFlow");
  const rightRh = document.getElementById("rhStrategyRightWrap");
  const rightFlow = document.getElementById("flowStrategyRightWrap");

  if (flipScene) {
    flipScene.classList.toggle("is-hub", isHub);
    flipScene.classList.toggle("is-rh", !isHub && !isFlow && !isDreamina && !isHiggsfield);
    flipScene.classList.toggle("is-flow", isFlow);
    flipScene.classList.toggle("is-dreamina", isDreamina);
    flipScene.classList.toggle("is-higgsfield", isHiggsfield);
    if (window.IdentityHubUI && typeof window.IdentityHubUI.syncLedgerTabs === "function") {
      const key = isHub
        ? `hub:${window.IdentityHubUI.getActiveFilter ? window.IdentityHubUI.getActiveFilter() : "all"}`
        : isHiggsfield
        ? "higgsfield"
        : isDreamina
        ? "dreamina"
        : "rh";
      requestAnimationFrame(() => window.IdentityHubUI.syncLedgerTabs(key));
    }
  }
  if (stickyHead) stickyHead.classList.toggle("is-flow-mode", isFlow);
  if (subRh) subRh.style.display = !isHub && !isFlow && !isDreamina && !isHiggsfield ? "inline-flex" : "none";
  if (subFlow) subFlow.style.display = "none";
  if (isFlow) FLOW_SUB_POOL = "cookie";
  if (rightRh) rightRh.style.display = "flex";
  if (rightFlow) rightFlow.style.display = isFlow ? "inline-flex" : "none";

  const bCookie = document.getElementById("btnFlowPoolCookie");
  const bProf = document.getElementById("btnFlowPoolProfile");
  if (bCookie) bCookie.classList.toggle("active-final", FLOW_SUB_POOL === "cookie");
  if (bProf) bProf.classList.toggle("active-draft", FLOW_SUB_POOL === "profile");

  switchAccountPoolView(CURRENT_ACC_POOL_VIEW, false);
}

function switchPlatformEngine(engine, silentInit = false) {
  const wantFlowFilter = engine === "flow";
  ACTIVE_PLATFORM_ENGINE =
    engine === "hub" || wantFlowFilter
      ? "hub"
      : engine === "higgsfield"
      ? "higgsfield"
      : engine === "dreamina"
      ? "dreamina"
      : "rh";
  const isHub = ACTIVE_PLATFORM_ENGINE === "hub";
  const isFlow = false;
  const isDreamina = ACTIVE_PLATFORM_ENGINE === "dreamina";
  const isHiggsfield = ACTIVE_PLATFORM_ENGINE === "higgsfield";
  try {
    localStorage.setItem("h3_active_platform_engine", ACTIVE_PLATFORM_ENGINE);
  } catch {}

  if (!silentInit) {
    try {
      playEdcSliderSnap(isHub ? 0 : isDreamina ? 2 : 1);
    } catch {}
  }

  syncPlatformEngineDOM();
  if (isHub && window.IdentityHubUI) {
    if (wantFlowFilter) {
      window.IdentityHubUI.setFilter("flow");
    } else {
      window.IdentityHubUI.refresh();
    }
  }
  if (!isHub && !isFlow && !isDreamina && STATE) {
    renderWebSeatsSubPage(STATE);
  }
  if (isDreamina && window.DreaminaPool && STATE) {
    window.DreaminaPool.render(STATE);
  }
  renderFlowAccountsPool();
  setTimeout(syncAllPillSliders, 30);
}

function switchFlowSubPool(mode, silentInit = false) {
  FLOW_SUB_POOL = mode === "profile" ? "profile" : "cookie";
  try {
    localStorage.setItem("h3_flow_sub_pool", FLOW_SUB_POOL);
  } catch {}
  const bCookie = document.getElementById("btnFlowPoolCookie");
  const bProf = document.getElementById("btnFlowPoolProfile");
  if (bCookie) bCookie.classList.toggle("active-final", FLOW_SUB_POOL === "cookie");
  if (bProf) bProf.classList.toggle("active-draft", FLOW_SUB_POOL === "profile");
  if (!silentInit) syncAllPillSliders();
  renderFlowAccountsPool();
}

function setFlowRunTier(tier) {
  const meta = getFlowModelMeta(tier);
  FLOW_RUN_TIER = meta.id;
  try {
    localStorage.setItem("h3_flow_model_id", FLOW_RUN_TIER);
  } catch {}
  syncFlowTopBadges();
  pushFlowRuntimeOptionsToBackend();
  if (STATE) {
    updateTopComputeQuotaPill(STATE);
  }
  showToast(
    meta.isFreeUnlimited
      ? `已切换 Flow 模型为【${meta.label}】（Google AI Ultra 会员 0 点消耗 · 免费无限跑视频）`
      : `已切换 Flow 模型为【${meta.label}】`,
    "info"
  );
}

function formatMaskedFlowEmail(rawEmail) {
  const s = String(rawEmail || "").trim();
  if (!s) return "(---****.com)";
  const atIdx = s.indexOf("@");
  const localPart = atIdx > 0 ? s.slice(0, atIdx) : s;
  const domainPart = atIdx > 0 ? s.slice(atIdx + 1) : "gmail.com";
  const prefix = (localPart.slice(0, 3) || "usr").padEnd(3, "_");
  const dotIdx = domainPart.lastIndexOf(".");
  const tld = dotIdx >= 0 ? domainPart.slice(dotIdx) : ".com";
  return `(${prefix}****${tld})`;
}

function formatFlowAccountNoteParts(rawNote, fallbackEmail) {
  const s = String(rawNote || fallbackEmail || "").trim();
  const m = s.match(/^(.*?)\s*(\([^()]+\)|（[^（）]+）)\s*$/);
  if (m) {
    return {
      mainName: m[1].trim() || s,
      subTag: m[2].trim(),
    };
  }
  return {
    mainName: s,
    subTag: "",
  };
}

function renderFlowAccountsPool() {
  const badgeCnt = document.getElementById("badgeFlowCookieCnt");
  if (badgeCnt) badgeCnt.textContent = String(FLOW_ACCOUNTS_LIST.length);

  const elTotal = document.getElementById("flowSumTotal");
  const elOnline = document.getElementById("flowSumOnline");
  const elCredits = document.getElementById("flowSumCredits");
  if (elTotal) elTotal.textContent = String(FLOW_ACCOUNTS_LIST.length);

  const connCnt = FLOW_ACCOUNTS_LIST.filter((a) => a.status === "connected").length;
  const expCnt = FLOW_ACCOUNTS_LIST.length - connCnt;
  if (elOnline) {
    elOnline.innerHTML = `
      <span class="sum-stat-group">
        <span class="sum-stat-item"><span class="sum-stat-dot" style="background:var(--green);box-shadow:0 0 6px var(--green);"></span>已连接 <strong style="color:var(--green);">${connCnt}</strong></span>
        <span class="sum-stat-sep">/</span>
        <span class="sum-stat-item"><span class="sum-stat-dot" style="background:${expCnt > 0 ? "var(--red)" : "var(--muted)"};"></span>待更新 <strong>${expCnt}</strong></span>
      </span>`;
  }

  const totalCreds =
    typeof computeTotalFlowPoolCredits === "function"
      ? computeTotalFlowPoolCredits()
      : FLOW_ACCOUNTS_LIST.reduce((acc, x) => acc + (parseInt(x.credits, 10) || 0), 0);
  if (elCredits) elCredits.textContent = totalCreds.toLocaleString();

    const sumStratEl = document.getElementById("flowSumStrategy");
  if (sumStratEl) {
    const ultraCnt = FLOW_ACCOUNTS_LIST.filter((a) => a.tier === "ULTRA").length;
    const proCnt = FLOW_ACCOUNTS_LIST.filter((a) => a.tier === "PRO").length;
    const normCnt = Math.max(0, FLOW_ACCOUNTS_LIST.length - ultraCnt - proCnt);
    sumStratEl.innerHTML = `
      <span class="sum-stat-group">
        <span class="sum-stat-item">Ultra <strong style="color:var(--text);">${ultraCnt}</strong></span>
        <span class="sum-stat-sep">/</span>
        <span class="sum-stat-item">Pro <strong style="color:var(--text);">${proCnt}</strong></span>
        <span class="sum-stat-sep">/</span>
        <span class="sum-stat-item">Free <strong style="color:var(--text);">${normCnt}</strong></span>
      </span>`;
  }

  if (STATE) {
    updateTopComputeQuotaPill(STATE);
  }

  const grid = document.getElementById("flowAccountsGrid");
  if (!grid) return;
  ensureFlowAccountsGridDelegation();

  const webSeatsForSig = (STATE && STATE.webSeats) || [];
  const flowGridSig =
    FLOW_SUB_POOL +
    "::" +
    ACTIVE_FLOW_TIER_MENU_ID +
    "::" +
    FLOW_ACCOUNTS_LIST.map((a) => `${a.id}|${a.status}|${a.tier}|${a.credits}|${a.creditsDetected}|${a.note}|${a.email}|${a.profileDir}|${a.browserType}`).join(";") +
    "::" +
    (FLOW_SUB_POOL === "profile" ? webSeatsForSig.map((s) => `${s.profileDir}|${s.email}|${s.flowTier}|${s.flowCredits}|${s.credits}`).join(";") : "");
  if (window.__LAST_FLOW_POOL_SIG === flowGridSig && grid.children.length > 0) {
    return;
  }
  window.__LAST_FLOW_POOL_SIG = flowGridSig;

  if (FLOW_SUB_POOL === "profile") {
    const webSeats = (STATE && STATE.webSeats) || [];
    if (webSeats.length === 0 && FLOW_ACCOUNTS_LIST.length > 0) {
      // 统一沙盒架构下，所有 Flow 账号均存于 FLOW_ACCOUNTS_LIST，自动切回展示避免误显空状态
      FLOW_SUB_POOL = "cookie";
    } else if (webSeats.length === 0) {
      grid.innerHTML = `
        <div style="padding:36px 20px;text-align:center;color:var(--muted);border:1px dashed var(--line);border-radius:14px;">
          <div style="font-size:14px;font-weight:700;color:var(--text);margin-bottom:6px;">🌐 暂未添加 Flow 独立沙盒账号</div>
          <div style="font-size:12px;margin-bottom:12px;">点击下方按钮自动创建隔离沙盒（端口 21000~21999）并弹出登录窗口，登录一次后全程后台静默运行</div>
          <button class="btn btn-primary" onclick="addFlowSandboxAccount()">添加 Flow 账号</button>
        </div>`;
      return;
    }
  }
  if (FLOW_SUB_POOL === "profile") {
    const webSeats = (STATE && STATE.webSeats) || [];
    grid.innerHTML = webSeats.map((s, idx) => {
      const maskedEm = s.email ? formatMaskedFlowEmail(s.email) : `(${s.profileDir || "独立分身"})`;
      const matchedFlow = FLOW_ACCOUNTS_LIST.find((a) =>
        (s.profileDir && a.profileDir && String(a.profileDir).trim() === String(s.profileDir).trim()) ||
        (s.email && a.email && String(a.email).trim().toLowerCase() === String(s.email).trim().toLowerCase())
      ) || null;
      const rawTier = (matchedFlow && matchedFlow.tier) || s.flowTier || s.tier || "";
      const isNormal = rawTier === "NORMAL" || rawTier === "普通用户" || rawTier === "FREE";
      const tierCls = rawTier === "ULTRA" ? "tier-ultra" : isNormal ? "tier-normal" : rawTier === "PRO" ? "tier-pro" : "";
      const tierLabel = rawTier ? (isNormal ? "FREE" : rawTier) : "待测点";
      const isMenuOpen = matchedFlow && ACTIVE_FLOW_TIER_MENU_ID === matchedFlow.id;
      const rawCredits = matchedFlow ? matchedFlow.credits : (s.flowCredits ?? s.credits);
      const hasCredits = matchedFlow
        ? (rawCredits !== null && rawCredits !== undefined && rawCredits !== "" && (matchedFlow.creditsDetected || matchedFlow.customCredits))
        : (rawCredits !== null && rawCredits !== undefined && rawCredits !== "");
      const creditNum = hasCredits ? Math.max(0, parseInt(rawCredits, 10) || 0) : null;
      const tierPillHtml = matchedFlow
        ? `<div style="position:relative;display:inline-flex;align-items:center;flex-shrink:0;z-index:${isMenuOpen ? 600 : 2};">
            <span class="flow-tier-pill ${tierCls}" onclick="toggleFlowAccountTierMenu('${escapeAttr(matchedFlow.id)}', event)" title="点击切换账号版本 (ULTRA / PRO / FREE)">
              <span>${escapeAttr(tierLabel)}</span>
              <span style="font-size:9px;opacity:0.8;">▾</span>
            </span>
            ${
              isMenuOpen
                ? `<div class="flow-tier-pop" onclick="event.stopPropagation()">
                    <div class="flow-tier-pop-opt" style="color:var(--purple-bright);" onclick="setFlowAccountTier('${escapeAttr(matchedFlow.id)}', 'ULTRA', event)">
                      <span>ULTRA 会员</span><span style="font-size:10px;opacity:0.65;">扫描测点</span>
                    </div>
                    <div class="flow-tier-pop-opt" style="color:var(--cyan-accent);" onclick="setFlowAccountTier('${escapeAttr(matchedFlow.id)}', 'PRO', event)">
                      <span>PRO 会员</span><span style="font-size:10px;opacity:0.65;">扫描测点</span>
                    </div>
                    <div class="flow-tier-pop-opt" style="color:var(--amber);" onclick="setFlowAccountTier('${escapeAttr(matchedFlow.id)}', 'NORMAL', event)">
                      <span>FREE (普通用户)</span><span style="font-size:10px;opacity:0.65;">扫描测点</span>
                    </div>
                  </div>`
                : ""
            }
          </div>`
        : `<span class="flow-tier-pill ${tierCls || "tier-normal"}" style="${rawTier ? "" : "opacity:0.7;border-color:rgba(148,163,184,0.3);background:rgba(148,163,184,0.08);color:var(--muted);"}" title="该分身尚未同步 Flow 账号等级，点击右侧「在此分身打开 Flow」并点书签同步即可自动识别 FREE / PRO / ULTRA">${escapeAttr(tierLabel)}</span>`;
      const creditPillHtml = matchedFlow && ACTIVE_FLOW_CREDIT_EDIT_ID === matchedFlow.id
        ? `<span style="display:inline-flex;align-items:center;gap:4px;" onclick="event.stopPropagation()">
            <input type="number" id="flowCreditInlineInput_${escapeAttr(matchedFlow.id)}" class="input-box" value="${creditNum !== null ? creditNum : 0}" min="0" step="10"
              style="width:78px;padding:2px 6px;font-family:'JetBrains Mono',monospace;font-size:12.5px;font-weight:800;color:var(--purple-bright);text-align:right;"
              onkeydown="if(event.key==='Enter'){commitFlowAccountCredits('${escapeAttr(matchedFlow.id)}', this.value);}else if(event.key==='Escape'){cancelFlowAccountCreditsEdit();}"
              onblur="commitFlowAccountCredits('${escapeAttr(matchedFlow.id)}', this.value)" />
            <span style="font-size:11px;font-weight:600;color:var(--muted);">点</span>
          </span>`
        : creditNum !== null
        ? `<span class="flow-credit-pill" ${matchedFlow ? `onclick="startEditFlowAccountCredits('${escapeAttr(matchedFlow.id)}', event)"` : ""} title="${matchedFlow && matchedFlow.creditsDetected ? "线上扫描识别的真实剩余 Flow 点数" : "当前剩余 Flow 点数"}">
            <span style="color:${matchedFlow && matchedFlow.creditsDetected ? "var(--green)" : "var(--purple-bright)"};">⚡ ${creditNum.toLocaleString()}</span>
            <span style="font-size:11px;font-weight:600;color:var(--muted);">点${matchedFlow ? " ✎" : ""}</span>
          </span>`
        : `<span class="flow-credit-pill" ${matchedFlow ? `onclick="startEditFlowAccountCredits('${escapeAttr(matchedFlow.id)}', event)"` : ""} style="border-color:rgba(148,163,184,0.3);background:rgba(148,163,184,0.08);" title="尚未同步该分身的 Flow 点数，打开 Flow 页面点书签「⚡同步Flow点数」即可回传">
            <span style="color:var(--muted);font-size:11.5px;">⚡ ${matchedFlow ? "待扫描" : "未测点"}</span>
            ${matchedFlow ? `<span style="font-size:11px;font-weight:600;color:var(--muted);">✎</span>` : ""}
          </span>`;
      return `
        <div class="flow-acc-row ${isMenuOpen ? "menu-open" : ""}">
          <div style="display:flex;align-items:center;gap:12px;min-width:0;">
            <span style="font-family:'JetBrains Mono',monospace;font-size:12.5px;font-weight:800;color:var(--cyan-accent);width:28px;display:inline-block;flex-shrink:0;">P${String(idx + 1).padStart(2, "0")}</span>
            ${tierPillHtml}
            ${renderChromeAvatarHtml(s, 22)}
            <strong style="font-size:13px;color:var(--text);min-width:64px;display:inline-block;">${escapeAttr(s.name || s.profileDir)}</strong>
            <span style="font-size:11.5px;color:var(--muted);font-family:'JetBrains Mono',monospace;width:112px;display:inline-block;" title="${escapeAttr(s.email || s.profileDir || "")}">${escapeAttr(maskedEm)}</span>
          </div>
          <div style="display:flex;align-items:center;gap:10px;flex-shrink:0;">
            ${creditPillHtml}
            <span class="flow-tier-pill tier-pro">PROFILE</span>
            <button type="button" class="btn btn-primary" style="padding:4px 10px;font-size:11.5px;" onclick="window.h3Studio.openFlowLoginAndSyncWindow({ accountId: '${jsAttr(matchedFlow ? matchedFlow.id : "")}', profileDir: '${jsAttr(s.profileDir || "Default")}', email: '${jsAttr(s.email || "")}', browserType: '${jsAttr((matchedFlow && matchedFlow.browserType) || "chrome")}', browserExe: '${jsAttr((matchedFlow && matchedFlow.browserExe) || "")}' })" title="打开该分身专属的独立隔离 Chrome 窗口登录一次 Google Flow（登录完关闭即可后台静默直跑）">🔑 去登录</button>
            <button type="button" class="btn" style="padding:4px 10px;font-size:11.5px;" onclick="window.h3Studio.openChromeProfileWindow({ profileDir: '${jsAttr(s.profileDir || "")}', email: '${jsAttr(s.email || "")}', url: 'https://flow.google.com/' })">🌐 打开 Flow</button>
            <button type="button" class="acc-del-btn" data-flow-profile-del="${escapeAttr(s.profileDir || "")}" data-flow-matched-id="${escapeAttr(matchedFlow ? matchedFlow.id : "")}" title="移除此独立分身" onclick="removeFlowProfileSeat('${jsAttr(s.profileDir || "")}', '${jsAttr(matchedFlow ? matchedFlow.id : "")}', event)">
              <svg class="svg-ic" style="width:13.5px;height:13.5px;"><use href="#ic-trash"></use></svg>
            </button>
          </div>
        </div>
      `;
    }).join("");
    return;
  }

  if (FLOW_ACCOUNTS_LIST.length === 0) {
    grid.innerHTML = `
      <div style="padding:36px 20px;text-align:center;color:var(--muted);border:1px dashed var(--line);border-radius:14px;">
        <div style="font-size:14px;font-weight:700;color:var(--text);margin-bottom:6px;">🌊 暂未导入浏览器 Flow 分身</div>
        <div style="font-size:12px;">点击上方「🌐 浏览器分身导入」扫描本机 Chrome / Edge / Brave 分身，勾选几个就只调用几个</div>
      </div>`;
    return;
  }

  const expiredFlowAccs = FLOW_ACCOUNTS_LIST.filter((a) => a.status !== "connected");
  const expiredBannerHtml = expiredFlowAccs.length > 0
    ? `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 14px;margin-bottom:4px;border-radius:10px;background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.45);color:#fca5a5;font-size:12.5px;font-weight:600;">
        <span>🔑 以下 ${expiredFlowAccs.length} 个浏览器分身需重新登录 Flow：${expiredFlowAccs.map((a) => escapeAttr(a.note || formatMaskedFlowEmail(a.email) || a.profileDir || "未命名")).join("、")}</span>
        <span style="font-size:11.5px;opacity:0.88;white-space:nowrap;">请点击对应分身右侧的「打开 Flow」登录后即可直接跑</span>
      </div>`
    : "";

  const formatBrowserBadge = (btRaw) => {
    const bt = String(btRaw || "chrome").toLowerCase();
    if (bt === "edge") return { icon: "🌀", label: "Edge", color: "#38bdf8", bg: "rgba(56,189,248,0.14)", bd: "rgba(56,189,248,0.35)" };
    if (bt === "brave") return { icon: "🦁", label: "Brave", color: "#fb923c", bg: "rgba(251,146,60,0.14)", bd: "rgba(251,146,60,0.35)" };
    if (bt === "firefox") return { icon: "🦊", label: "Firefox", color: "#f97316", bg: "rgba(249,115,22,0.14)", bd: "rgba(249,115,22,0.38)" };
    return { icon: "🌐", label: "Chrome", color: "var(--green)", bg: "rgba(45,212,191,0.12)", bd: "rgba(45,212,191,0.3)" };
  };

  grid.innerHTML = expiredBannerHtml + FLOW_ACCOUNTS_LIST.map((item, idx) => {
    const isOk = item.status === "connected";
    const isNormal = item.tier === "NORMAL" || item.tier === "普通用户" || item.tier === "FREE";
    const tierCls = item.tier === "ULTRA" ? "tier-ultra" : isNormal ? "tier-normal" : "tier-pro";
    const tierLabel = isNormal ? "FREE" : (item.tier || "FREE");
    const isMenuOpen = ACTIVE_FLOW_TIER_MENU_ID === item.id;
    const hasScannedCredits =
      item.credits !== null && item.credits !== undefined && item.credits !== "" && item.creditsDetected;
    const creditNum = hasScannedCredits ? Math.max(0, parseInt(item.credits, 10) || 0) : null;
    const noteParts = formatFlowAccountNoteParts(item.note, item.email);
    const maskedEmail = formatMaskedFlowEmail(item.email);
    const bMeta = formatBrowserBadge(item.browserType);
    const profShort = item.profileDir ? String(item.profileDir).split(/[\\/]/).pop() : "";
    return `
      <div class="flow-acc-row ${isMenuOpen ? "menu-open" : ""}" style="${isOk ? "" : "border-color:rgba(239,68,68,0.45);background:rgba(239,68,68,0.05);"}">
        <div style="display:flex;align-items:center;gap:12px;min-width:0;">
          <span style="font-family:'JetBrains Mono',monospace;font-size:12.5px;font-weight:800;color:var(--cyan-accent);width:28px;display:inline-block;flex-shrink:0;">F${String(idx + 1).padStart(2, "0")}</span>
          <div style="position:relative;display:inline-flex;align-items:center;flex-shrink:0;z-index:${isMenuOpen ? 600 : 2};">
            <span class="flow-tier-pill ${tierCls}" onclick="toggleFlowAccountTierMenu('${escapeAttr(item.id)}', event)" title="点击切换账号版本 (ULTRA / PRO / FREE)">
              <span>${escapeAttr(tierLabel)}</span>
              <span style="font-size:9px;opacity:0.8;">▾</span>
            </span>
            ${
              isMenuOpen
                ? `<div class="flow-tier-pop" onclick="event.stopPropagation()">
                    <div class="flow-tier-pop-opt" style="color:var(--purple-bright);" onclick="setFlowAccountTier('${escapeAttr(item.id)}', 'ULTRA', event)">
                      <span>ULTRA 会员</span><span style="font-size:10px;opacity:0.65;">自动测点</span>
                    </div>
                    <div class="flow-tier-pop-opt" style="color:var(--cyan-accent);" onclick="setFlowAccountTier('${escapeAttr(item.id)}', 'PRO', event)">
                      <span>PRO 会员</span><span style="font-size:10px;opacity:0.65;">自动测点</span>
                    </div>
                    <div class="flow-tier-pop-opt" style="color:var(--amber);" onclick="setFlowAccountTier('${escapeAttr(item.id)}', 'NORMAL', event)">
                      <span>FREE (普通用户)</span><span style="font-size:10px;opacity:0.65;">自动测点</span>
                    </div>
                  </div>`
                : ""
            }
          </div>
          <div style="display:inline-flex;align-items:center;min-width:140px;flex-shrink:0;">
            <strong style="font-size:13px;color:var(--text);min-width:56px;display:inline-block;white-space:nowrap;">${escapeAttr(noteParts.mainName)}</strong>
            ${noteParts.subTag ? `<span style="margin-left:8px;font-size:11.5px;font-weight:600;color:color-mix(in srgb, var(--text) 68%, var(--muted));white-space:nowrap;">${escapeAttr(noteParts.subTag)}</span>` : ""}
          </div>
          <span style="font-size:12px;color:var(--muted);font-family:'JetBrains Mono',monospace;width:110px;display:inline-block;flex-shrink:0;white-space:nowrap;" title="${escapeAttr(item.email)}">${escapeAttr(maskedEmail)}</span>
          ${item.profileDir ? `<span style="font-family:'JetBrains Mono',monospace;font-size:11px;color:${bMeta.color};padding:2px 8px;min-width:116px;box-sizing:border-box;border-radius:6px;background:${bMeta.bg};border:1px solid ${bMeta.bd};display:inline-flex;align-items:center;justify-content:center;gap:5px;flex-shrink:0;white-space:nowrap;" title="${escapeAttr(bMeta.label)} 分身 [${escapeAttr(item.profileDir)}]"><span>${bMeta.icon}</span><span>${escapeAttr(bMeta.label)} · ${escapeAttr(profShort)}</span></span>` : ""}
        </div>

        <div style="display:flex;align-items:center;gap:14px;flex-shrink:0;">
          <span style="display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:${isOk ? "var(--green)" : "var(--red)"};">
            <span class="sum-stat-dot" style="background:${isOk ? "var(--green)" : "var(--red)"};box-shadow:0 0 6px ${isOk ? "var(--green)" : "var(--red)"};"></span>
            <span>${isOk ? (item.creditsDetected ? "分身就绪 · 实时点数" : "分身已就绪") : "🔑 需重新登录"}</span>
          </span>

          ${
            creditNum !== null
              ? `<span class="flow-credit-pill" style="cursor:default;" title="最近一次自动扫描/跑图识别的真实剩余点数">
                  <span style="color:var(--green);">⚡ ${creditNum.toLocaleString()}</span>
                  <span style="font-size:11px;font-weight:600;color:var(--muted);">点</span>
                </span>`
              : `<span class="flow-credit-pill" style="cursor:default;border-color:rgba(148,163,184,0.3);background:rgba(148,163,184,0.08);" title="首次跑图或点击顶部「扫描点数」后自动显示真实余额">
                  <span style="color:var(--muted);font-size:11.5px;">⚡ 待扫描</span>
                </span>`
          }

          <div style="display:flex;align-items:center;gap:6px;">
            <button type="button" class="btn btn-primary" style="padding:4px 9px;font-size:11.5px;" onclick="LAST_ACTIVE_FLOW_SYNC_ACC_ID='${escapeAttr(item.id)}';window.h3Studio.openFlowLoginAndSyncWindow({ accountId: '${jsAttr(item.id)}', profileDir: '${jsAttr(item.profileDir || "Default")}', email: '${jsAttr(item.email || "")}', browserType: '${jsAttr(item.browserType || "chrome")}', browserExe: '${jsAttr(item.browserExe || "")}' })" title="用独立隔离 Chrome 目录打开 Google Flow 登录一次（登录完关闭窗口，以后全程后台静默直跑）">
              <span>🔑 去登录</span>
            </button>
            <button type="button" class="btn" style="padding:4px 9px;font-size:11.5px;" onclick="LAST_ACTIVE_FLOW_SYNC_ACC_ID='${escapeAttr(item.id)}';window.h3Studio.openFlowLoginAndSyncWindow({ accountId: '${jsAttr(item.id)}', profileDir: '${jsAttr(item.profileDir || "Default")}', email: '${jsAttr(item.email || "")}', browserType: '${jsAttr(item.browserType || "chrome")}', browserExe: '${jsAttr(item.browserExe || "")}' })" title="打开此账号专属的独立隔离沙盒浏览器（保留您的登录态）">
              <svg class="svg-ic" style="width:12px;height:12px;"><use href="#ic-globe"></use></svg>
              <span>打开 Flow</span>
            </button>
            <button type="button" class="acc-del-btn" data-flow-del-id="${escapeAttr(item.id || "")}" data-flow-del-idx="${idx}" title="移除此 Flow 分身" onclick="removeFlowAccount('${jsAttr(item.id || "")}', ${idx}, event)">
              <svg class="svg-ic" style="width:13.5px;height:13.5px;"><use href="#ic-trash"></use></svg>
            </button>
          </div>
        </div>
      </div>
    `;
  }).join("");
}

let ACTIVE_FLOW_TIER_MENU_ID = "";
let ACTIVE_FLOW_CREDIT_EDIT_ID = "";
let LAST_ACTIVE_FLOW_SYNC_ACC_ID = "";
let LAST_FLOW_FOCUS_VERIFY_TS = 0;

window.addEventListener("focus", () => {
  const inFlowView =
    ACTIVE_PLATFORM_ENGINE === "flow" ||
    (ACTIVE_PLATFORM_ENGINE === "hub" &&
      window.IdentityHubUI &&
      typeof window.IdentityHubUI.getActiveFilter === "function" &&
      (window.IdentityHubUI.getActiveFilter() === "flow" || window.IdentityHubUI.getActiveFilter() === "all"));
  if (inFlowView && FLOW_ACCOUNTS_LIST.length > 0) {
    const now = Date.now();
    const minInterval = LAST_ACTIVE_FLOW_SYNC_ACC_ID ? 2500 : 30000;
    if (now - LAST_FLOW_FOCUS_VERIFY_TS > minInterval) {
      LAST_FLOW_FOCUS_VERIFY_TS = now;
      verifyAllFlowAccounts(true, LAST_ACTIVE_FLOW_SYNC_ACC_ID);
    }
  }
});

document.addEventListener("click", () => {
  if (ACTIVE_FLOW_TIER_MENU_ID) {
    ACTIVE_FLOW_TIER_MENU_ID = "";
    renderFlowAccountsPool();
  }
});

function toggleFlowAccountTierMenu(id, ev) {
  if (ev) {
    ev.stopPropagation();
    ev.preventDefault();
  }
  ACTIVE_FLOW_TIER_MENU_ID = ACTIVE_FLOW_TIER_MENU_ID === id ? "" : id;
  renderFlowAccountsPool();
}

function setFlowAccountTier(id, newTier, ev) {
  if (ev) {
    ev.stopPropagation();
    ev.preventDefault();
  }
  ACTIVE_FLOW_TIER_MENU_ID = "";
  const target = FLOW_ACCOUNTS_LIST.find((x) => x.id === id);
  if (!target) return;
  target.tier = newTier;
  // 切换 ULTRA / PRO / 普通用户 仅修改会员版本标识，绝不附带任何虚标默认点数
  if (!target.creditsDetected && !target.customCredits) {
    target.credits = null;
  }
  saveFlowAccountsToStorage();
  renderFlowAccountsPool();
  const label = newTier === "NORMAL" ? "普通用户" : `${newTier} 会员`;
  showToast(`已将「${target.note || target.email}」版本标识设为【${label}】（点数以扫描识别为准）`, "success");
}

async function loginAndSyncSingleFlowAccount(id) {
  const target = FLOW_ACCOUNTS_LIST.find((x) => x.id === id);
  if (!target) return;
  LAST_ACTIVE_FLOW_SYNC_ACC_ID = target.id;
  if (!window.h3Studio || typeof window.h3Studio.openFlowLoginAndSyncWindow !== "function") {
    window.h3Studio.openBrowserLogin("https://flow.google.com/");
    return;
  }
  showToast(`正在为「${target.note || target.email}」检测或打开测点窗口（若已在 Chrome 用插件复制 Cookie 将立即秒级识别）...`, "info");
  try {
    const res = await window.h3Studio.openFlowLoginAndSyncWindow({
      accountId: target.id,
      profileDir: target.profileDir || "",
      email: target.email || "",
      cookieSnippet: target.cookieSnippet || "",
    });
    if (res && res.ok) {
      target.status = "connected";
      if (res.email) target.email = res.email;
      if (res.tier) target.tier = res.tier;
      if (res.credits !== null && res.credits !== undefined) {
        target.credits = Number(res.credits);
        target.creditsDetected = true;
        target.customCredits = false;
      }
      if (res.cookieSnippet) target.cookieSnippet = res.cookieSnippet;
      target.updatedAt = "刚刚";
      saveFlowAccountsToStorage();
      renderFlowAccountsPool();
    }
  } catch (e) {
    showToast("打开测点窗口失败: " + (e.message || e), "error");
  }
}

function startEditFlowAccountCredits(id, ev) {
  if (ev) {
    ev.stopPropagation();
    ev.preventDefault();
  }
  ACTIVE_FLOW_TIER_MENU_ID = "";
  ACTIVE_FLOW_CREDIT_EDIT_ID = id;
  renderFlowAccountsPool();
  setTimeout(() => {
    const inp = document.getElementById(`flowCreditInlineInput_${id}`);
    if (inp) {
      inp.focus();
      inp.select();
    }
  }, 20);
}

function commitFlowAccountCredits(id, rawVal) {
  if (ACTIVE_FLOW_CREDIT_EDIT_ID !== id) return;
  ACTIVE_FLOW_CREDIT_EDIT_ID = "";
  const target = FLOW_ACCOUNTS_LIST.find((x) => x.id === id);
  if (target) {
    const num = Math.max(0, parseInt(String(rawVal).replace(/[^\d]/g, ""), 10) || 0);
    target.credits = num;
    target.customCredits = true;
    saveFlowAccountsToStorage();
  }
  renderFlowAccountsPool();
}

function cancelFlowAccountCreditsEdit() {
  ACTIVE_FLOW_CREDIT_EDIT_ID = "";
  renderFlowAccountsPool();
}

function openFlowCookieImportModal(editId = "") {
  if (editId) LAST_ACTIVE_FLOW_SYNC_ACC_ID = editId;
  let modal = document.getElementById("flowCookieImportModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "flowCookieImportModal";
    modal.className = "modal-backdrop";
    modal.onclick = (e) => {
      if (e.target === modal) modal.style.display = "none";
    };
    document.body.appendChild(modal);
  }
  const existing = editId ? FLOW_ACCOUNTS_LIST.find((x) => x.id === editId) : null;

  modal.innerHTML = `
    <div class="modal-card" style="width:560px;" onclick="event.stopPropagation()">
      <div class="modal-header">
        <div class="modal-title-group">
          <div class="modal-icon-badge" style="color:var(--cyan-accent);border-color:rgba(56,189,248,0.4);background:rgba(56,189,248,0.12);">
            <svg class="svg-ic"><use href="#ic-globe"></use></svg>
          </div>
          <div>
            <h3 class="modal-title-text">${existing ? "更新 Google Flow 账号 Cookie" : "粘贴导入购买的 Google Flow 账号"}</h3>
            <div class="modal-sub-text">支持 Share Your Cookies (Base64)、Cookie-Editor (JSON/Netscape) 或 Request Header 字符串</div>
          </div>
        </div>
        <button class="modal-close-btn" onclick="document.getElementById('flowCookieImportModal').style.display='none'">✕</button>
      </div>
      <div class="modal-body" style="display:flex;flex-direction:column;gap:10px;">
        <div style="display:grid;grid-template-columns:1fr 1fr 124px;gap:8px;">
          <input type="text" id="flowImpNote" class="input-box" placeholder="备注名称 (如: 成品号 #03)" value="${existing ? escapeAttr(existing.note) : ""}" />
          <input type="text" id="flowImpEmail" class="input-box" placeholder="账号邮箱 (选填)" value="${existing ? escapeAttr(existing.email) : ""}" />
          <select id="flowImpTier" class="input-box">
            <option value="ULTRA" ${existing && existing.tier === "ULTRA" ? "selected" : ""}>ULTRA 会员</option>
            <option value="PRO" ${existing && existing.tier === "PRO" ? "selected" : ""}>PRO 会员</option>
            <option value="NORMAL" ${existing && (existing.tier === "NORMAL" || existing.tier === "普通用户") ? "selected" : ""}>普通用户</option>
          </select>
        </div>
        <textarea id="flowImpCookieRaw" class="input-box" style="height:140px;font-family:'JetBrains Mono',monospace;font-size:11.5px;resize:vertical;" placeholder="在此粘贴 Flow 账号 Cookies（Share Your Cookies 导出的 Base64 密文、Cookie-Editor JSON 或 SID=... 皆可）">${existing && !/<chrome_profile:|<chrome:/i.test(existing.cookieSnippet || "") ? escapeAttr(existing.cookieSnippet || "") : ""}</textarea>
      </div>
      <div class="modal-footer" style="justify-content:space-between;align-items:center;gap:8px;">
        <div class="flow-morph-slot">
          <div class="flow-morph-pill" id="flowExportMorphPill" onclick="toggleFlowExportHelp(event)">
            <div class="morph-pill-label">
              <span style="display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:50%;background:rgba(56,189,248,0.22);font-size:11px;font-weight:800;">?</span>
              <span>如何导出？</span>
            </div>
            <div class="morph-pill-body" onclick="event.stopPropagation()">
              <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:5px;">
                <strong style="color:var(--cyan-accent);font-size:12.5px;">💡 3步快速导出 / 获取 Google Flow Cookies</strong>
                <button type="button" class="morph-close-btn" onclick="closeFlowExportHelp(event)" title="收起">✕</button>
              </div>
              <div><b>① Share Your Cookies 插件：</b>打开已登录的 <code>flow.google.com</code> → 点插件 <b>Export Cookies</b> → 复制文本框里的 Base64 字符串直接粘贴（或切回工作台自动识别）。</div>
              <div><b>② Cookie-Editor 插件：</b>打开已登录的 Flow 网页 → 点插件右下角 <b>Export (导出)</b> 自动复制，粘贴到上方。</div>
              <div><b>③ 免插件 F12 获取：</b>Flow 网页按 <b>F12</b> → 点顶部 <b>Network(网络)</b> → 刷新网页任点一条请求 → 右侧找到 <b>Cookie:</b> 整行复制粘贴。</div>
            </div>
          </div>
        </div>
        <div style="display:flex;align-items:center;gap:8px;">
          <button class="btn" onclick="document.getElementById('flowCookieImportModal').style.display='none'">取消</button>
          <button class="btn btn-primary" style="background:linear-gradient(135deg,#0284c7,#7c3aed);border-color:#38bdf8;" onclick="saveImportedFlowCookie('${escapeAttr(editId)}')">保存并连接 Flow</button>
        </div>
      </div>
    </div>
  `;
  modal.style.display = "flex";
}

function toggleFlowExportHelp(ev) {
  if (ev) {
    ev.stopPropagation();
    ev.preventDefault();
  }
  const el = document.getElementById("flowExportMorphPill");
  if (!el) return;
  el.classList.remove("closing");
  el.classList.toggle("open");
}

function closeFlowExportHelp(ev) {
  if (ev) {
    ev.stopPropagation();
    ev.preventDefault();
  }
  const el = document.getElementById("flowExportMorphPill");
  if (!el) return;
  el.classList.remove("open");
  el.classList.add("closing");
  setTimeout(() => el.classList.remove("closing"), 280);
}

function saveImportedFlowCookie(editId = "") {
  const note = (document.getElementById("flowImpNote")?.value || "").trim() || `Flow 成品号 #${FLOW_ACCOUNTS_LIST.length + 1}`;
  const email = (document.getElementById("flowImpEmail")?.value || "").trim() || `flow_user_${FLOW_ACCOUNTS_LIST.length + 1}@google.com`;
  const tier = document.getElementById("flowImpTier")?.value || "ULTRA";
  const rawCookie = (document.getElementById("flowImpCookieRaw")?.value || "").trim();

  if (!rawCookie) {
    showToast("请先粘贴购买的 Google Flow Cookies 内容", "warn");
    return;
  }

  let targetId = editId;
  if (editId) {
    const target = FLOW_ACCOUNTS_LIST.find((x) => x.id === editId);
    if (target) {
      target.note = note;
      target.email = email;
      target.tier = tier;
      target.cookieSnippet = rawCookie;
      target.status = "connected";
      target.updatedAt = "刚刚";
    }
  } else {
    targetId = "flow_" + Date.now();
    FLOW_ACCOUNTS_LIST.push({
      id: targetId,
      note,
      email,
      tier,
      credits: null,
      creditsDetected: false,
      customCredits: false,
      status: "connected",
      cookieSnippet: rawCookie,
      updatedAt: "刚刚",
    });
  }
  LAST_ACTIVE_FLOW_SYNC_ACC_ID = targetId;

  saveFlowAccountsToStorage();
  renderFlowAccountsPool();
  const modal = document.getElementById("flowCookieImportModal");
  if (modal) modal.style.display = "none";
  showToast(`已成功导入 Google Flow 账号：${note}，正在自动扫描识别真实点数...`, "success");
  setTimeout(() => verifyAllFlowAccounts(false, targetId), 120);
}

function ensureFlowAccountsGridDelegation() {
  const grid = document.getElementById("flowAccountsGrid");
  if (!grid || grid.dataset.flowDelWired === "1") return;
  grid.dataset.flowDelWired = "1";
  grid.addEventListener("click", (e) => {
    const delBtn = e.target && e.target.closest ? e.target.closest("button.acc-del-btn") : null;
    if (!delBtn || !grid.contains(delBtn)) return;
    if (e.__flowDelHandled) return;
    if (delBtn.hasAttribute("data-flow-profile-del")) {
      removeFlowProfileSeat(
        delBtn.getAttribute("data-flow-profile-del") || "",
        delBtn.getAttribute("data-flow-matched-id") || "",
        e
      );
      return;
    }
    if (delBtn.hasAttribute("data-flow-del-id") || delBtn.hasAttribute("data-flow-del-idx")) {
      const idxRaw = parseInt(delBtn.getAttribute("data-flow-del-idx") || "-1", 10);
      removeFlowAccount(delBtn.getAttribute("data-flow-del-id") || "", Number.isFinite(idxRaw) ? idxRaw : -1, e);
    }
  });
}

function removeFlowAccount(id, fallbackIdx = -1, ev = null) {
  if (ev) {
    if (ev.__flowDelHandled) return;
    ev.__flowDelHandled = true;
    if (typeof ev.stopPropagation === "function") ev.stopPropagation();
    if (typeof ev.preventDefault === "function") ev.preventDefault();
  }
  try {
    const targetId = String(id || "");
    let targetIdx = targetId ? FLOW_ACCOUNTS_LIST.findIndex((x) => String(x && x.id !== undefined && x.id !== null ? x.id : "") === targetId) : -1;
    if (targetIdx < 0 && Number.isInteger(fallbackIdx) && fallbackIdx >= 0 && fallbackIdx < FLOW_ACCOUNTS_LIST.length) {
      targetIdx = fallbackIdx;
    }
    if (targetIdx < 0) {
      if (typeof showToast === "function") showToast("未找到对应的 Flow 分身记录，已刷新列表", "warn");
      renderFlowAccountsPool();
      return;
    }
    const [removed] = FLOW_ACCOUNTS_LIST.splice(targetIdx, 1);
    const removedId = removed && removed.id ? String(removed.id) : targetId;
    if (removedId) _sessionDeletedFlowKeys.add(removedId);
    if (removed && removed.profileDir) _sessionDeletedFlowKeys.add(String(removed.profileDir).trim().toLowerCase());
    if (removedId && LAST_ACTIVE_FLOW_SYNC_ACC_ID === removedId) LAST_ACTIVE_FLOW_SYNC_ACC_ID = "";
    if (removedId && ACTIVE_FLOW_TIER_MENU_ID === removedId) ACTIVE_FLOW_TIER_MENU_ID = "";
    if (removedId && ACTIVE_FLOW_CREDIT_EDIT_ID === removedId) ACTIVE_FLOW_CREDIT_EDIT_ID = "";
    saveFlowAccountsToStorage();
    renderFlowAccountsPool();
    const label = (removed && (removed.note || removed.profileDir || removed.email)) || "该分身";
    if (typeof showToast === "function") {
      showToast(`已移除 Flow 分身：${label}`, "info");
    }
  } catch (e) {
    if (typeof showToast === "function") showToast(`移除 Flow 分身失败：${e && e.message ? e.message : e}`, "error");
  }
}

async function removeFlowProfileSeat(profileDir, matchedFlowId = "", ev = null) {
  if (ev) {
    if (ev.__flowDelHandled) return;
    ev.__flowDelHandled = true;
    if (typeof ev.stopPropagation === "function") ev.stopPropagation();
    if (typeof ev.preventDefault === "function") ev.preventDefault();
  }
  const pDir = String(profileDir || "").trim();
  const fId = String(matchedFlowId || "").trim();
  try {
    if (pDir && window.h3Studio && typeof window.h3Studio.updateWebSeatMeta === "function") {
      const st = await window.h3Studio.updateWebSeatMeta({ profileDir: pDir, remove: true });
      if (st) STATE = st;
    }
    const beforeLen = FLOW_ACCOUNTS_LIST.length;
    FLOW_ACCOUNTS_LIST = FLOW_ACCOUNTS_LIST.filter((x) => {
      if (!x) return false;
      if (fId && String(x.id || "") === fId) return false;
      if (pDir && String(x.profileDir || "").trim() === pDir) return false;
      return true;
    });
    if (FLOW_ACCOUNTS_LIST.length !== beforeLen) {
      saveFlowAccountsToStorage();
    }
    if (typeof renderAll === "function" && STATE) renderAll(STATE);
    renderFlowAccountsPool();
    if (typeof showToast === "function") {
      showToast(`已移除独立分身：${pDir || "该分身"}`, "info");
    }
  } catch (e) {
    if (typeof showToast === "function") showToast(e.message || "移除分身失败", "error");
  }
}

window.removeFlowAccount = removeFlowAccount;
window.removeFlowProfileSeat = removeFlowProfileSeat;

async function verifyAllFlowAccounts(silent = false, targetAccountId = "") {
  if (FLOW_ACCOUNTS_LIST.length === 0) {
    if (!silent) showToast("请先导入 Google Flow 账号或扫描浏览器分身", "warn");
    return;
  }
  if (!silent) {
    showToast(`正在扫描识别 ${FLOW_ACCOUNTS_LIST.length} 个 Google Flow 账号的会话与实时点数...`, "info");
  }
  const prevDetectedCount = FLOW_ACCOUNTS_LIST.filter((a) => a.creditsDetected).length;
  try {
    if (window.h3Studio && typeof window.h3Studio.verifyFlowAccounts === "function") {
      const res = await window.h3Studio.verifyFlowAccounts({
        accounts: FLOW_ACCOUNTS_LIST,
        targetAccountId: targetAccountId || LAST_ACTIVE_FLOW_SYNC_ACC_ID || "",
        forceLive: !silent,
      });
      const resMap = new Map(((res && res.results) || []).map((r) => [r.id, r]));
      let onlineCnt = 0;
      let liveCredCnt = 0;
      let pendingScanCnt = 0;
      let newlyDetectedAcc = null;
      for (const acc of FLOW_ACCOUNTS_LIST) {
        const wasDetected = Boolean(acc.creditsDetected);
        const hit = resMap.get(acc.id);
        if (hit) {
          acc.status = hit.status || "connected";
          if (hit.email && !/@chrome\.local$/i.test(hit.email)) acc.email = hit.email;
          if (hit.authToken) acc.authToken = hit.authToken;
          if (hit.cookieSnippet) acc.cookieSnippet = hit.cookieSnippet;
          if (hit.creditsDetected && hit.credits !== null && hit.credits !== undefined) {
            acc.credits = Number(hit.credits);
            acc.creditsDetected = true;
            acc.customCredits = false;
            if (hit.tier) acc.tier = hit.tier;
            liveCredCnt++;
            if (!wasDetected) newlyDetectedAcc = acc;
          } else if (!acc.customCredits) {
            acc.creditsDetected = false;
            acc.credits = null;
            pendingScanCnt++;
          }
          acc.updatedAt = "刚刚";
        }
        if (acc.status === "connected") onlineCnt++;
      }
      // 将已实测连通常驻并识别出真实点数的账号排在第一位 (#F01)，方便直观查看与优先调度
      FLOW_ACCOUNTS_LIST.sort((a, b) => {
        const aLive = a.creditsDetected ? 1 : 0;
        const bLive = b.creditsDetected ? 1 : 0;
        if (aLive !== bLive) return bLive - aLive;
        const aNum = parseInt(String(a.note || "").replace(/[^\d]/g, ""), 10) || 999;
        const bNum = parseInt(String(b.note || "").replace(/[^\d]/g, ""), 10) || 999;
        return aNum - bNum;
      });
      saveFlowAccountsToStorage();
      renderFlowAccountsPool();
      if (!silent) {
        const expAccs = FLOW_ACCOUNTS_LIST.filter((a) => a.status !== "connected");
        if (expAccs.length > 0) {
          const expNames = expAccs.slice(0, 4).map((a) => a.note || formatMaskedFlowEmail(a.email) || a.profileDir || "未命名").join("、");
          showToast(
            `🔑 发现 ${expAccs.length} 个 Flow 账号 Cookies 已过期（${expNames}${expAccs.length > 4 ? " 等" : ""}），请点击「更新凭证」或「登录测点」更新！`,
            "warning"
          );
        } else {
          showToast(
            `扫描完成：${onlineCnt}/${FLOW_ACCOUNTS_LIST.length} 个会话有效 · 已识别 ${liveCredCnt} 个实时点数${
              pendingScanCnt > 0 ? `（其余 ${pendingScanCnt} 个 Chrome 加密分身可复制 Cookie 或点「🔑 登录测点」自动识别）` : ""
            }`,
            liveCredCnt > 0 ? "success" : "info"
          );
        }
      } else if (newlyDetectedAcc && liveCredCnt > prevDetectedCount) {
        const tLabel = newlyDetectedAcc.tier === "NORMAL" ? "普通用户" : newlyDetectedAcc.tier || "普通用户";
        showToast(
          `✅ 已自动识别「${newlyDetectedAcc.note || newlyDetectedAcc.email}」真实点数：${tLabel} · 剩余 ${newlyDetectedAcc.credits} 点`,
          "success"
        );
      }
      return;
    }
  } catch (verifyErr) {
    if (!silent) {
      showToast(`扫描 Flow 账号点数异常：${(verifyErr && verifyErr.message) || verifyErr}`, "warning");
    }
    return;
  }

  FLOW_ACCOUNTS_LIST.forEach((x) => {
    x.status = "connected";
    if (!x.creditsDetected && !x.customCredits) {
      x.credits = null;
    }
    x.updatedAt = "刚刚";
  });
  saveFlowAccountsToStorage();
  renderFlowAccountsPool();
  if (!silent) {
    showToast(`已完成 ${FLOW_ACCOUNTS_LIST.length} 个 Google Flow 账号状态刷新`, "success");
  }
}

let FLOW_BROWSER_SCAN_CACHE = [];
let FLOW_BROWSER_SCAN_SELECTED = new Set();
let FLOW_BROWSER_SCAN_SORT_NUMERIC = true;
let FLOW_BROWSER_SCAN_TIERS = {};
let FLOW_BROWSER_SCAN_FILTER = "all";
let FLOW_BROWSER_SCAN_COUNTS = { chrome: 0, edge: 0, brave: 0 };

function getFlowScanKey(p) {
  return p.profileKey || `${p.browserType || "chrome"}::${p.profileDir}`;
}

async function addFlowSandboxAccount() {
  try {
    if (!window.h3Studio || !window.h3Studio.createFlowSandboxAccount) {
      if (typeof showToast === "function") showToast("⚠️ 请先重启工作台以加载独立沙盒添加接口", "warning");
      return;
    }
    const res = await window.h3Studio.createFlowSandboxAccount({});
    if (res && res.ok && res.account) {
      const acc = res.account;
      const exists = FLOW_ACCOUNTS_LIST.some(
        (x) => x && ((x.id && x.id === acc.id) || (x.profileDir && x.profileDir === acc.profileDir))
      );
      if (!exists) {
        FLOW_ACCOUNTS_LIST.push({
          id: acc.id,
          email: acc.email || acc.profileDir,
          note: acc.note || acc.email || acc.profileDir,
          profileName: acc.note || acc.email || acc.profileDir,
          tier: String(acc.tier || "PRO").toUpperCase(),
          profileDir: acc.profileDir,
          browserType: acc.browserType || "chrome",
          browserExe: acc.browserExe || "",
          credits: 0,
          status: "need_login",
          connStatus: "need_login",
          disabled: false,
          createdAt: acc.createdAt || Date.now(),
        });
      }
      FLOW_SUB_POOL = "cookie";
      saveFlowAccountsToStorage();
      renderFlowAccountsPool();
      if (typeof showToast === "function") {
        showToast(`✅ 已新建 Flow 独立沙盒 [${acc.email || acc.profileDir}] 并弹出登录窗`, "success");
      }
    } else if (typeof showToast === "function") {
      showToast((res && res.error) || "创建 Flow 沙盒账号失败", "error");
    }
  } catch (e) {
    if (typeof showToast === "function") showToast(`创建 Flow 沙盒失败: ${e && e.message ? e.message : e}`, "error");
  }
}
window.addFlowSandboxAccount = addFlowSandboxAccount;

async function openFlowBrowserScannerModal() {
  try {
    const res = await window.h3Studio.scanChromeProfiles({ includeAllBrowsers: true });
    FLOW_BROWSER_SCAN_CACHE = (res && res.profiles) || [];
    FLOW_BROWSER_SCAN_COUNTS = (res && res.browserCounts) || { chrome: FLOW_BROWSER_SCAN_CACHE.length, edge: 0, brave: 0 };
    FLOW_BROWSER_SCAN_SELECTED = new Set();
    FLOW_BROWSER_SCAN_TIERS = {};
    FLOW_BROWSER_SCAN_FILTER = "all";

    const existingMap = new Map(
      FLOW_ACCOUNTS_LIST.filter((a) => a.profileDir).map((a) => [`${a.browserType || "chrome"}::${a.profileDir}`, a])
    );
    for (const p of FLOW_BROWSER_SCAN_CACHE) {
      const k = getFlowScanKey(p);
      const ex = existingMap.get(k);
      if (ex && ex.tier) {
        FLOW_BROWSER_SCAN_TIERS[k] = ex.tier;
      }
      if (p.isProtected) continue;
      if (existingMap.has(k)) {
        FLOW_BROWSER_SCAN_SELECTED.add(k);
      } else if ((p.flowStatus === "connected" || p.flowStatus === "google_logged") && !p.isPersonalHint) {
        FLOW_BROWSER_SCAN_SELECTED.add(k);
      }
    }

    let modal = document.getElementById("flowBrowserScannerModal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "flowBrowserScannerModal";
      modal.className = "modal-backdrop";
      modal.onclick = (e) => {
        if (e.target === modal) modal.style.display = "none";
      };
      document.body.appendChild(modal);
    }

    const bc = FLOW_BROWSER_SCAN_COUNTS;
    modal.innerHTML = `
      <div class="modal-card" style="width:820px;max-width:95vw;" onclick="event.stopPropagation()">
        <div class="modal-header" style="padding:14px 18px;">
          <div class="modal-title-group">
            <div class="modal-icon-badge" style="color:var(--green);border-color:rgba(45,212,191,0.45);background:rgba(45,212,191,0.14);">
              <svg class="svg-ic"><use href="#ic-globe"></use></svg>
            </div>
            <div>
              <h3 class="modal-title-text" style="font-size:15px;">扫描导入多浏览器 Flow 分身</h3>
              <div class="modal-sub-text" id="flowScanSubTitle">自动识别本机 Chrome / Edge / Brave 分身，勾选几个就只调用几个</div>
            </div>
          </div>
          <button class="modal-close-btn" onclick="document.getElementById('flowBrowserScannerModal').style.display='none'">✕</button>
        </div>

        <div class="modal-body" style="display:flex;flex-direction:column;gap:10px;padding:12px 18px;">
          <div id="flowBrowserFilterTabs" style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
            <button type="button" class="btn btn-primary" data-bt="all" style="padding:3px 10px;font-size:11.5px;" onclick="setFlowBrowserScanFilter('all')">全部 (${FLOW_BROWSER_SCAN_CACHE.length})</button>
            <button type="button" class="btn" data-bt="chrome" style="padding:3px 10px;font-size:11.5px;" onclick="setFlowBrowserScanFilter('chrome')">🌐 Chrome (${bc.chrome || 0})</button>
            <button type="button" class="btn" data-bt="edge" style="padding:3px 10px;font-size:11.5px;" onclick="setFlowBrowserScanFilter('edge')">🌀 Edge (${bc.edge || 0})</button>
            <button type="button" class="btn" data-bt="brave" style="padding:3px 10px;font-size:11.5px;" onclick="setFlowBrowserScanFilter('brave')">🦁 Brave (${bc.brave || 0})</button>
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:nowrap;">
            <div style="display:flex;gap:5px;align-items:center;flex-shrink:0;">
              <button type="button" class="btn" style="padding:4px 9px;font-size:11.5px;" onclick="batchSelectFlowProfiles('logged')" title="仅勾选已检出登录态的推荐浏览器分身">仅选就绪</button>
              <button type="button" class="btn" style="padding:4px 9px;font-size:11.5px;" onclick="batchSelectFlowProfiles('workers')" title="一键勾选所有「用户1~N」系列跑片分身">选「用户1~N」</button>
              <button type="button" class="btn" style="padding:4px 9px;font-size:11.5px;" onclick="batchSelectFlowProfiles('all')">全选当前</button>
              <button type="button" class="btn" style="padding:4px 9px;font-size:11.5px;" onclick="batchSelectFlowProfiles('none')">清空</button>
              <button type="button" class="btn" id="btnFlowSortMode" style="padding:4px 9px;font-size:11.5px;" onclick="toggleFlowScanSortMode()" title="切换分身列表排序方式">
                <span>${FLOW_BROWSER_SCAN_SORT_NUMERIC ? "排序: 1→9" : "排序: 默认"}</span>
              </button>
            </div>
            <div style="display:flex;gap:6px;align-items:center;flex-shrink:0;">
              <span style="font-size:11.5px;color:var(--muted);white-space:nowrap;">批量档位:</span>
              <select id="flowBatchImpTier" class="input-box" style="width:86px;padding:3px 6px;font-size:11.5px;height:27px;font-weight:700;" onchange="onChangeFlowBatchDefaultTier(this.value)">
                <option value="NORMAL" selected>FREE</option>
                <option value="PRO">PRO</option>
                <option value="ULTRA">ULTRA</option>
              </select>
              <input type="text" id="flowScanSearchInput" class="input-box" style="width:148px;padding:3px 9px;font-size:11.5px;height:27px;" placeholder="搜索分身 / 邮箱..." oninput="renderFlowBrowserScannerList()" />
            </div>
          </div>

          <div id="flowBrowserScannerListBody" style="display:flex;flex-direction:column;gap:6px;max-height:380px;overflow-y:auto;padding-right:4px;"></div>
        </div>

        <div class="modal-footer" style="justify-content:space-between;align-items:center;padding:12px 18px;">
          <span id="flowScannerStatText" style="font-size:12px;color:var(--muted);">正在统计...</span>
          <div style="display:flex;gap:8px;">
            <button type="button" class="btn" onclick="document.getElementById('flowBrowserScannerModal').style.display='none'">取消</button>
            <button type="button" class="btn btn-primary" style="background:linear-gradient(135deg,#0d9488,#0284c7);border-color:#2dd4bf;padding:6px 16px;font-weight:700;" onclick="confirmImportFlowFromBrowsers()">
              <svg class="svg-ic"><use href="#ic-check"></use></svg>
              <span>导入选中分身</span>
            </button>
          </div>
        </div>
      </div>
    `;
    renderFlowBrowserScannerList();
    modal.style.display = "flex";
  } catch (e) {
    showToast("扫描浏览器分身失败: " + (e.message || e), "error");
  }
}

function setFlowBrowserScanFilter(bt) {
  FLOW_BROWSER_SCAN_FILTER = bt || "all";
  document.querySelectorAll("#flowBrowserFilterTabs button").forEach((b) => {
    b.classList.toggle("btn-primary", b.dataset.bt === FLOW_BROWSER_SCAN_FILTER);
  });
  renderFlowBrowserScannerList();
}

function onChangeFlowBatchDefaultTier(tier) {
  for (const key of FLOW_BROWSER_SCAN_SELECTED) {
    FLOW_BROWSER_SCAN_TIERS[key] = tier;
  }
  renderFlowBrowserScannerList();
}

function setSingleScanProfileTier(profileKey, tier, ev) {
  if (ev) ev.stopPropagation();
  FLOW_BROWSER_SCAN_TIERS[profileKey] = tier;
  renderFlowBrowserScannerList();
}

function toggleFlowScanSortMode() {
  FLOW_BROWSER_SCAN_SORT_NUMERIC = !FLOW_BROWSER_SCAN_SORT_NUMERIC;
  const btn = document.getElementById("btnFlowSortMode");
  if (btn) {
    btn.innerHTML = `<span>${FLOW_BROWSER_SCAN_SORT_NUMERIC ? "排序: 1→9" : "排序: 默认"}</span>`;
  }
  renderFlowBrowserScannerList();
}

function batchSelectFlowProfiles(mode) {
  if (mode === "none") {
    FLOW_BROWSER_SCAN_SELECTED.clear();
    renderFlowBrowserScannerList();
    return;
  }
  FLOW_BROWSER_SCAN_SELECTED.clear();
  for (const p of FLOW_BROWSER_SCAN_CACHE) {
    if (p.isProtected) continue;
    if (FLOW_BROWSER_SCAN_FILTER !== "all" && (p.browserType || "chrome") !== FLOW_BROWSER_SCAN_FILTER) continue;
    const k = getFlowScanKey(p);
    if (mode === "all") {
      FLOW_BROWSER_SCAN_SELECTED.add(k);
    } else if (mode === "workers" && p.isWorkerSeries && !p.isPersonalHint) {
      FLOW_BROWSER_SCAN_SELECTED.add(k);
    } else if (mode === "logged" && (p.flowStatus === "connected" || p.flowStatus === "google_logged") && !p.isPersonalHint) {
      FLOW_BROWSER_SCAN_SELECTED.add(k);
    }
  }
  renderFlowBrowserScannerList();
}

function onToggleFlowScanItem(profileKey) {
  if (FLOW_BROWSER_SCAN_SELECTED.has(profileKey)) {
    FLOW_BROWSER_SCAN_SELECTED.delete(profileKey);
  } else {
    FLOW_BROWSER_SCAN_SELECTED.add(profileKey);
  }
  renderFlowBrowserScannerList();
}

function renderFlowBrowserScannerList() {
  const bodyEl = document.getElementById("flowBrowserScannerListBody");
  if (!bodyEl) return;
  const kw = String(document.getElementById("flowScanSearchInput")?.value || "").trim().toLowerCase();
  const batchDefaultTier = document.getElementById("flowBatchImpTier")?.value || "NORMAL";

  const items = [...FLOW_BROWSER_SCAN_CACHE];
  if (FLOW_BROWSER_SCAN_SORT_NUMERIC) {
    items.sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }));
  } else {
    items.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  }

  const filtered = items.filter((p) => {
    if (FLOW_BROWSER_SCAN_FILTER !== "all" && (p.browserType || "chrome") !== FLOW_BROWSER_SCAN_FILTER) return false;
    if (!kw) return true;
    return (
      p.name.toLowerCase().includes(kw) ||
      p.profileDir.toLowerCase().includes(kw) ||
      (p.browserName || "").toLowerCase().includes(kw) ||
      (p.flowEmail || "").toLowerCase().includes(kw) ||
      (p.userName || "").toLowerCase().includes(kw)
    );
  });

  if (filtered.length === 0) {
    bodyEl.innerHTML = `<div style="padding:28px 16px;text-align:center;color:var(--muted);font-size:12.5px;">未检测到该浏览器的可用分身</div>`;
  } else {
    bodyEl.innerHTML = filtered
      .map((p) => {
        const k = getFlowScanKey(p);
        const isSel = FLOW_BROWSER_SCAN_SELECTED.has(k);
        const bt = String(p.browserType || "chrome").toLowerCase();
        const bIcon = bt === "edge" ? "🌀" : bt === "brave" ? "🦁" : "🌐";
        const bColor = bt === "edge" ? "#38bdf8" : bt === "brave" ? "#fb923c" : "var(--green)";
        const avatarHtml = renderChromeAvatarHtml(p, 22);
        const emailTxt = p.flowEmail || p.userName || "";
        const maskedEm = emailTxt ? formatMaskedFlowEmail(emailTxt) : "—";
        const rowTier = FLOW_BROWSER_SCAN_TIERS[k] || batchDefaultTier;
        const tierColor =
          rowTier === "ULTRA" ? "var(--purple-bright)" : rowTier === "PRO" ? "var(--cyan-accent)" : "var(--amber)";
        const profShort = String(p.profileDir || "").split(/[\\/]/).pop();

        const flowChip =
          p.flowStatus === "connected"
            ? `<span class="status-badge st-done" style="font-size:11px;padding:2px 8px;width:74px;justify-content:center;box-sizing:border-box;white-space:nowrap;" title="${escapeAttr(p.flowSummaryText || "已检出登录态")}"><span class="state-dot dot-green"></span><span>已就绪</span></span>`
            : p.flowStatus === "google_logged"
            ? `<span class="status-badge st-warn" style="font-size:11px;padding:2px 8px;width:74px;justify-content:center;box-sizing:border-box;white-space:nowrap;" title="${escapeAttr(p.flowSummaryText || "含本地登录态")}"><span class="state-dot dot-amber-static"></span><span>有会话</span></span>`
            : `<span class="status-badge st-unlinked" style="font-size:11px;padding:2px 8px;width:74px;justify-content:center;box-sizing:border-box;white-space:nowrap;opacity:0.75;" title="尚未登录 Google / Flow"><span class="state-dot dot-red-static"></span><span>未登录</span></span>`;

        return `<div onclick="onToggleFlowScanItem('${jsAttr(k)}')"
                     style="display:grid;grid-template-columns:46px 74px 92px 108px 86px 1fr auto;align-items:center;gap:8px;padding:8px 12px;border-radius:10px;cursor:pointer;transition:border-color 0.14s ease, background-color 0.14s ease;border:1px solid ${
                       isSel ? "rgba(45,212,191,0.58)" : "var(--line-soft)"
                     };background:${
                       isSel ? "color-mix(in srgb, #0d9488 13%, var(--panel-2))" : "var(--panel-2)"
                     };">
          <div style="display:flex;align-items:center;gap:8px;">
            <input type="checkbox" ${isSel ? "checked" : ""} onclick="event.stopPropagation(); onToggleFlowScanItem('${jsAttr(k)}')" style="width:15px;height:15px;accent-color:#0d9488;cursor:pointer;flex-shrink:0;" />
            ${avatarHtml}
          </div>
          <span style="font-size:11px;font-weight:700;color:${bColor};white-space:nowrap;">${bIcon} ${escapeAttr(p.browserName || "Chrome")}</span>
          <strong style="font-size:12.5px;font-weight:700;color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeAttr(p.name)}">${escapeAttr(p.name)}</strong>
          <span style="font-family:'JetBrains Mono',monospace;font-size:11px;color:${emailTxt ? "var(--cyan-accent)" : "var(--muted)"};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escapeAttr(emailTxt || "未检测到邮箱")}">${escapeAttr(maskedEm)}</span>
          <span style="font-family:'JetBrains Mono',monospace;font-size:10.5px;color:var(--muted);padding:2px 6px;border-radius:5px;background:color-mix(in srgb, var(--bg) 65%, var(--panel-solid));border:1px solid var(--line-soft);text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escapeAttr(p.profileDir)}">${escapeAttr(profShort)}</span>
          <div style="display:flex;align-items:center;">
            ${flowChip}
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;" onclick="event.stopPropagation()">
            <select class="input-box" style="width:76px;padding:2px 6px;font-size:11px;height:26px;font-weight:800;font-family:'JetBrains Mono',monospace;color:${tierColor};" onchange="setSingleScanProfileTier('${jsAttr(k)}', this.value, event)" title="指定该分身的会员档位">
              <option value="NORMAL" ${rowTier === "NORMAL" ? "selected" : ""}>FREE</option>
              <option value="PRO" ${rowTier === "PRO" ? "selected" : ""}>PRO</option>
              <option value="ULTRA" ${rowTier === "ULTRA" ? "selected" : ""}>ULTRA</option>
            </select>
            <button type="button" class="btn" style="padding:3px 9px;font-size:11px;height:26px;white-space:nowrap;" onclick="window.h3Studio.openChromeProfileWindow({ profileDir: '${jsAttr(p.profileDir)}', browserType: '${jsAttr(bt)}', browserExe: '${jsAttr(p.browserExe || "")}', userDataDir: '${jsAttr(p.userDataDir || "")}', url: 'https://flow.google.com/' })" title="打开此浏览器分身窗口">
              <span>打开</span>
            </button>
          </div>
        </div>`;
      })
      .join("");
  }

  const statEl = document.getElementById("flowScannerStatText");
  if (statEl) {
    statEl.textContent = `共扫描到 ${FLOW_BROWSER_SCAN_CACHE.length} 个浏览器分身 · 已勾选导入 ${FLOW_BROWSER_SCAN_SELECTED.size} 个`;
  }
}

function executeImportFlowFromBrowsers() {
  const defaultTier = document.getElementById("flowBatchImpTier")?.value || "NORMAL";
  let addedCnt = 0;
  let updatedCnt = 0;
  let removedCnt = 0;

  // 取消勾选的已扫描分身同步移出账号池，严格兑现「勾选几个只调用几个」
  const scannedKeys = new Set(FLOW_BROWSER_SCAN_CACHE.map((p) => `${String(p.browserType || "chrome").toLowerCase()}::${p.profileDir}`));
  const selectedKeys = new Set();
  for (const p of FLOW_BROWSER_SCAN_CACHE) {
    if (FLOW_BROWSER_SCAN_SELECTED.has(getFlowScanKey(p))) {
      selectedKeys.add(`${String(p.browserType || "chrome").toLowerCase()}::${p.profileDir}`);
    }
  }
  const beforeLen = FLOW_ACCOUNTS_LIST.length;
  FLOW_ACCOUNTS_LIST = FLOW_ACCOUNTS_LIST.filter((a) => {
    if (!a || !a.profileDir) return true;
    const ak = `${String(a.browserType || "chrome").toLowerCase()}::${a.profileDir}`;
    if (scannedKeys.has(ak) && !selectedKeys.has(ak)) return false;
    return true;
  });
  removedCnt = Math.max(0, beforeLen - FLOW_ACCOUNTS_LIST.length);

  for (const p of FLOW_BROWSER_SCAN_CACHE) {
    const k = getFlowScanKey(p);
    if (!FLOW_BROWSER_SCAN_SELECTED.has(k)) continue;
    const bt = String(p.browserType || "chrome").toLowerCase();
    const rowTier = FLOW_BROWSER_SCAN_TIERS[k] || defaultTier;
    const email = p.flowEmail || p.userName || `${String(p.profileDir).replace(/[^\w]+/g, "_").toLowerCase()}@${bt}.local`;
    const note = p.name || p.profileDir;
    const existing = FLOW_ACCOUNTS_LIST.find(
      (a) => (a.browserType || "chrome") === bt && a.profileDir === p.profileDir
    );
    if (existing) {
      existing.note = note;
      existing.email = email;
      existing.browserType = bt;
      existing.browserName = p.browserName || "Chrome";
      existing.browserExe = p.browserExe || "";
      existing.userDataDir = p.userDataDir || "";
      if (FLOW_BROWSER_SCAN_TIERS[k]) existing.tier = rowTier;
      existing.status = "connected";
      existing.updatedAt = "刚刚";
      updatedCnt++;
    } else {
      FLOW_ACCOUNTS_LIST.push({
        id: `flow_${bt}_${String(p.profileDir).replace(/[^\w]+/g, "_")}_${Date.now()}_${addedCnt}`,
        browserType: bt,
        browserName: p.browserName || "Chrome",
        browserExe: p.browserExe || "",
        userDataDir: p.userDataDir || "",
        profileDir: p.profileDir,
        note,
        email,
        tier: rowTier,
        credits: null,
        creditsDetected: false,
        customCredits: false,
        status: "connected",
        updatedAt: "刚刚",
      });
      addedCnt++;
    }
  }

  saveFlowAccountsToStorage();
  renderFlowAccountsPool();
  const modal = document.getElementById("flowBrowserScannerModal");
  if (modal) modal.style.display = "none";
  showToast(`已导入 ${addedCnt} 个新浏览器分身${updatedCnt ? `、更新 ${updatedCnt} 个` : ""}${removedCnt ? `、移出 ${removedCnt} 个未勾选分身` : ""}（纯分身直跑，勾选几个只调用几个）`, "success");
}

function confirmImportFlowFromBrowsers() {
  if (FLOW_BROWSER_SCAN_SELECTED.size === 0) {
    showToast("请至少勾选 1 个需要导入的浏览器分身", "warn");
    return;
  }
  executeImportFlowFromBrowsers();
}

let FLOW_PATROL_RUNNING = false;
let FLOW_PATROL_MODE = "";
let FLOW_PATROL_CURRENT_ACC_ID = "";
let FLOW_PATROL_WAIT_RESOLVER = null;

function handleLiveFlowAccountSynced(data) {
  if (!data) return;
  const pDir = String(data.profileDir || "").trim();
  const accId = String(data.accountId || "").trim();
  const em = String(data.email || "").trim().toLowerCase();

  // 实时收到后端上报某个 Flow 账号 Cookies 过期时，立即在列表点亮红灯并弹窗点名提示
  if (data.status === "expired") {
    const expTargets = FLOW_ACCOUNTS_LIST.filter(
      (a) =>
        (accId && a.id === accId) ||
        (pDir && String(a.profileDir || "").trim() === pDir) ||
        (em && !/@chrome\.local$/i.test(em) && String(a.email || "").trim().toLowerCase() === em)
    );
    if (expTargets.length > 0) {
      for (const t of expTargets) {
        t.status = "expired";
        t.connStatus = "expired";
        t.updatedAt = "已过期";
      }
      saveFlowAccountsToStorage();
      renderFlowAccountsPool();
      const names = expTargets.map((t) => t.note || formatMaskedFlowEmail(t.email) || t.profileDir || "Flow 账号").join("、");
      showToast(`🔑 Flow 账号「${names}」Cookies 已过期，请点击「更新凭证」或「登录测点」更新！`, "warning");
    }
    return;
  }

  const creditsNum = Number(data.credits);
  if (!Number.isFinite(creditsNum) || creditsNum < 0) return;

  const matchedTargets = [];
  if (accId) {
    for (const a of FLOW_ACCOUNTS_LIST) {
      if (a.id === accId && !matchedTargets.includes(a)) matchedTargets.push(a);
    }
  }
  if (em && !/@chrome\.local$/i.test(em)) {
    for (const a of FLOW_ACCOUNTS_LIST) {
      if (String(a.email || "").trim().toLowerCase() === em && !matchedTargets.includes(a)) {
        matchedTargets.push(a);
      }
    }
  }
  if (pDir) {
    for (const a of FLOW_ACCOUNTS_LIST) {
      if (String(a.profileDir || "").trim() === pDir && !matchedTargets.includes(a)) {
        matchedTargets.push(a);
      }
    }
  }
  if (matchedTargets.length === 0 && FLOW_PATROL_CURRENT_ACC_ID) {
    const t = FLOW_ACCOUNTS_LIST.find((a) => a.id === FLOW_PATROL_CURRENT_ACC_ID);
    if (t) matchedTargets.push(t);
  }
  if (matchedTargets.length === 0 && LAST_ACTIVE_FLOW_SYNC_ACC_ID) {
    const t = FLOW_ACCOUNTS_LIST.find((a) => a.id === LAST_ACTIVE_FLOW_SYNC_ACC_ID);
    if (t) matchedTargets.push(t);
  }
  if (matchedTargets.length === 0 && FLOW_ACCOUNTS_LIST.length > 0) {
    const t = FLOW_ACCOUNTS_LIST.find((a) => !a.creditsDetected) || FLOW_ACCOUNTS_LIST[0];
    if (t) matchedTargets.push(t);
  }

  if (matchedTargets.length > 0) {
    for (const target of matchedTargets) {
      target.credits = creditsNum;
      target.creditsDetected = true;
      target.customCredits = false;
      if (data.tier) target.tier = data.tier;
      if (em && !/@chrome\.local$/i.test(em)) target.email = em;
      target.status = "connected";
      target.updatedAt = "刚刚";
    }
    saveFlowAccountsToStorage();
    renderFlowAccountsPool();
    renderFlowBatchPatrolModalBody();
  }

  if (typeof FLOW_PATROL_WAIT_RESOLVER === "function") {
    const r = FLOW_PATROL_WAIT_RESOLVER;
    FLOW_PATROL_WAIT_RESOLVER = null;
    r({ ok: true, data, target: matchedTargets[0] || null });
  }
}

async function oneClickInstallFlowBookmarks(silent = false) {
  if (!window.h3Studio || typeof window.h3Studio.installFlowSyncBookmarks !== "function") return;
  const profileDirs = FLOW_ACCOUNTS_LIST.map((a) => a.profileDir).filter(Boolean);
  const res = await window.h3Studio.installFlowSyncBookmarks({ profileDirs });
  if (!silent && res && res.ok) {
    const cnt = res.updatedCount ?? res.totalCount ?? res.totalProfiles ?? res.installedCount ?? 0;
    showToast(`🔖 已向本机 ${cnt} 个 Chrome 分身书签栏左上角装入「⚡同步Flow点数」按钮！`, "success");
  }
  renderFlowBatchPatrolModalBody();
  return res;
}

async function copyFlowSyncScript() {
  if (!window.h3Studio || typeof window.h3Studio.getFlowSyncBookmarkletCode !== "function") return;
  const res = await window.h3Studio.getFlowSyncBookmarkletCode({});
  if (res && res.url) {
    try {
      await navigator.clipboard.writeText(res.url);
      showToast("✅ 已复制「⚡同步Flow点数」书签脚本代码！", "success");
    } catch {}
  }
}

async function openFlowBatchPatrolModal() {
  let modal = document.getElementById("flowBatchPatrolModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "flowBatchPatrolModal";
    modal.style.cssText =
      "position:fixed;inset:0;z-index:10050;background:rgba(6,8,15,0.78);backdrop-filter:blur(10px);display:flex;align-items:center;justify-content:center;padding:20px;";
    modal.innerHTML = `
      <div style="width:760px;max-width:96vw;max-height:88vh;display:flex;flex-direction:column;background:var(--panel-solid);color:var(--text);border:1px solid rgba(245,158,11,0.42);border-radius:16px;box-shadow:var(--shadow);overflow:hidden;">
        <div style="padding:16px 20px;border-bottom:1px solid var(--line-soft);display:flex;align-items:center;justify-content:space-between;background:rgba(245,158,11,0.1);">
          <div style="display:flex;align-items:center;gap:10px;">
            <span style="font-size:20px;">🚀</span>
            <div>
              <div style="font-size:15px;font-weight:800;color:var(--text);">Google Flow 浏览器分身批量点数回传中心（免装 60 次插件）</div>
              <div style="font-size:11.5px;color:var(--muted);margin-top:2px;">本地接收端口 <code style="color:var(--green);">http://127.0.0.1:18923</code> 已启动 · 支持书签栏一键秒传 / 自动轮巡打开待扫描分身</div>
            </div>
          </div>
          <button class="btn" style="padding:4px 10px;" onclick="closeFlowBatchPatrolModal()">✕ 关闭</button>
        </div>
        <div id="flowBatchPatrolBody" style="padding:18px 20px;overflow-y:auto;display:flex;flex-direction:column;gap:14px;"></div>
      </div>
    `;
    document.body.appendChild(modal);
  }
  modal.style.display = "flex";
  await oneClickInstallFlowBookmarks(true);
  renderFlowBatchPatrolModalBody();
}

function closeFlowBatchPatrolModal() {
  const modal = document.getElementById("flowBatchPatrolModal");
  if (modal) modal.style.display = "none";
}

function renderFlowBatchPatrolModalBody() {
  const box = document.getElementById("flowBatchPatrolBody");
  if (!box) return;
  const total = FLOW_ACCOUNTS_LIST.length;
  const doneList = FLOW_ACCOUNTS_LIST.filter((a) => a.creditsDetected);
  const pendingList = FLOW_ACCOUNTS_LIST.filter((a) => !a.creditsDetected);
  const curAcc = FLOW_ACCOUNTS_LIST.find((a) => a.id === FLOW_PATROL_CURRENT_ACC_ID);

  box.innerHTML = `
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;">
      <div style="padding:12px 14px;border-radius:12px;background:var(--panel-2);border:1px solid var(--line-soft);">
        <div style="font-size:11.5px;color:var(--muted);">已导入 Flow 分身总数</div>
        <div style="font-size:22px;font-weight:800;color:var(--text);margin-top:4px;font-family:'JetBrains Mono',monospace;">${total} <span style="font-size:12px;font-weight:500;color:var(--muted);">个</span></div>
      </div>
      <div style="padding:12px 14px;border-radius:12px;background:rgba(52,211,153,0.1);border:1px solid rgba(52,211,153,0.32);">
        <div style="font-size:11.5px;color:var(--green);">🟢 已识别真实点数</div>
        <div style="font-size:22px;font-weight:800;color:var(--green);margin-top:4px;font-family:'JetBrains Mono',monospace;">${doneList.length} <span style="font-size:12px;font-weight:500;">个</span></div>
      </div>
      <div style="padding:12px 14px;border-radius:12px;background:rgba(245,158,11,0.1);border:1px solid rgba(245,158,11,0.32);">
        <div style="font-size:11.5px;color:var(--amber);">⚡ 待扫描分身</div>
        <div style="font-size:22px;font-weight:800;color:var(--amber);margin-top:4px;font-family:'JetBrains Mono',monospace;">${pendingList.length} <span style="font-size:12px;font-weight:500;">个</span></div>
      </div>
    </div>

    <div style="padding:14px 16px;border-radius:12px;background:linear-gradient(135deg,rgba(14,165,233,0.1),rgba(124,58,237,0.1));border:1px solid rgba(56,189,248,0.32);">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
        <div>
          <div style="font-size:13.5px;font-weight:800;color:var(--cyan-accent);">🤖 真正 0 点击全自动无人值守（不用装插件 · 不用手动点 60 次）</div>
          <div style="font-size:12px;color:var(--text);margin-top:4px;line-height:1.55;">
            点击下方 <strong>「🤖 启动全自动无人值守轮巡（0手点）」</strong> 后，请<strong>双手离开鼠标键盘</strong>：<br/>
            工作台会自动依次唤醒您的 Chrome 分身 → 自动触发第 1 书签读取真实点数与邮箱回传 → <strong>自动关闭该窗口</strong> → 自动切下一个分身！
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn" style="border-color:rgba(56,189,248,0.4);color:var(--cyan-accent);" onclick="oneClickInstallFlowBookmarks(false)">🔖 重新注入全分身书签栏</button>
          <button class="btn" onclick="window.h3Studio.openFlowChromeHelperDir()">📂 扩展目录</button>
        </div>
      </div>
    </div>

    ${
      FLOW_PATROL_RUNNING
        ? `
      <div style="padding:14px 16px;border-radius:12px;background:rgba(16,185,129,0.12);border:1px solid rgba(52,211,153,0.45);display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <div>
          <div style="font-size:13.5px;font-weight:800;color:var(--green);">🤖 全自动无人值守扫描中：${escapeAttr(curAcc ? curAcc.note || curAcc.email : "")} ${curAcc && curAcc.profileDir ? `([${escapeAttr(curAcc.profileDir)}])` : ""}</div>
          <div style="font-size:12px;color:var(--text);margin-top:4px;">
            请保持双手离开鼠标键盘，系统正在自动触发书签回传并自动关窗切下一个分身...
          </div>
        </div>
        <div style="display:flex;gap:8px;">
          <button class="btn" onclick="skipCurrentFlowPatrolItem()">⏭️ 跳过此分身</button>
          <button class="btn" style="border-color:rgba(239,68,68,0.5);color:var(--red);" onclick="stopFlowBatchPatrol()">⏹️ 停止全自动轮巡</button>
        </div>
      </div>
    `
        : `
      <div style="display:flex;gap:10px;flex-wrap:wrap;">
        <button class="btn btn-primary" style="flex:1;min-width:260px;padding:12px 16px;font-size:14px;font-weight:800;background:linear-gradient(135deg,#f59e0b,#ef4444);border-color:#f59e0b;color:#fff;" onclick="startFlowChromeProfilePatrol()" ${pendingList.length === 0 ? "disabled" : ""}>
          🤖 启动全自动无人值守轮巡（0手点 · 自动触发并关窗 · 待扫 ${pendingList.length} 个）
        </button>
        <button class="btn btn-success" style="padding:11px 16px;font-size:13px;font-weight:700;" onclick="startFlowBuiltinWindowPatrol()" ${pendingList.length === 0 ? "disabled" : ""} title="使用工作台内置持久化窗口逐个登录一次，之后永久支持后台全自动静默刷点">
          🔑 内置窗口逐个登录
        </button>
      </div>
    `
    }

    <div style="max-height:290px;overflow-y:auto;border:1px solid var(--line-soft);border-radius:10px;padding:8px;display:flex;flex-direction:column;gap:6px;">
      ${FLOW_ACCOUNTS_LIST.map((acc, idx) => {
        const isCur = FLOW_PATROL_RUNNING && acc.id === FLOW_PATROL_CURRENT_ACC_ID;
        const noteParts = formatFlowAccountNoteParts(acc.note, acc.email);
        const maskedEm = formatMaskedFlowEmail(acc.email);
        const isNorm = acc.tier === "NORMAL" || acc.tier === "普通用户" || acc.tier === "FREE";
        const tDisp = isNorm ? "FREE" : (acc.tier || "PRO");
        return `
          <div style="display:flex;align-items:center;justify-content:space-between;padding:8px 12px;border-radius:8px;background:${isCur ? "rgba(245,158,11,0.16)" : "var(--panel-2)"};border:1px solid ${isCur ? "rgba(245,158,11,0.55)" : "var(--line-soft)"};">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              <span style="font-family:'JetBrains Mono',monospace;font-size:11.5px;font-weight:700;color:var(--cyan-accent);width:26px;display:inline-block;">F${String(idx + 1).padStart(2, "0")}</span>
              <div style="display:inline-flex;align-items:center;min-width:152px;">
                <strong style="font-size:12.5px;color:var(--text);min-width:52px;display:inline-block;">${escapeAttr(noteParts.mainName)}</strong>
                ${noteParts.subTag ? `<span style="margin-left:8px;font-size:11.5px;color:var(--muted);">${escapeAttr(noteParts.subTag)}</span>` : ""}
              </div>
              <span style="font-size:11.5px;color:var(--muted);font-family:'JetBrains Mono',monospace;width:106px;display:inline-block;" title="${escapeAttr(acc.email)}">${escapeAttr(maskedEm)}</span>
              ${acc.profileDir ? `<span style="font-family:'JetBrains Mono',monospace;font-size:10.5px;color:var(--green);padding:1.5px 7px;min-width:96px;box-sizing:border-box;border-radius:5px;background:rgba(45,212,191,0.12);border:1px solid rgba(45,212,191,0.28);display:inline-flex;align-items:center;justify-content:center;gap:4px;"><span>🌐</span><span>${escapeAttr(acc.profileDir)}</span></span>` : ""}
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              ${
                acc.creditsDetected
                  ? `<span style="font-family:'JetBrains Mono',monospace;font-size:12px;font-weight:800;color:var(--green);">🟢 ${escapeAttr(tDisp)} · ⚡ ${Number(acc.credits || 0).toLocaleString()} 点</span>`
                  : `<span style="font-size:11.5px;color:var(--amber);">${isCur ? "🤖 正在自动读取并关窗..." : "⚡ 待扫描"}</span>`
              }
              ${
                acc.profileDir
                  ? `<button class="btn" style="padding:3px 8px;font-size:11px;" onclick="window.h3Studio.syncSingleChromeProfileFlow({ profileDir: '${jsAttr(acc.profileDir)}', accountId: '${jsAttr(acc.id)}', email: '${jsAttr(acc.email)}', autoClick: true, autoClose: true, timeoutMs: 13500 })">🤖 自动测此项</button>`
                  : ""
              }
            </div>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

async function startFlowChromeProfilePatrol() {
  if (FLOW_PATROL_RUNNING) return;
  const pending = FLOW_ACCOUNTS_LIST.filter((a) => !a.creditsDetected && a.profileDir);
  if (pending.length === 0) {
    showToast("所有 Chrome 分身账号均已识别真实点数！", "success");
    return;
  }
  await oneClickInstallFlowBookmarks(true);
  FLOW_PATROL_RUNNING = true;
  FLOW_PATROL_MODE = "chrome";
  renderFlowBatchPatrolModalBody();

  for (const acc of pending) {
    if (!FLOW_PATROL_RUNNING) break;
    if (acc.creditsDetected) continue;
    FLOW_PATROL_CURRENT_ACC_ID = acc.id;
    LAST_ACTIVE_FLOW_SYNC_ACC_ID = acc.id;
    renderFlowBatchPatrolModalBody();

    await Promise.race([
      window.h3Studio.syncSingleChromeProfileFlow({
        profileDir: acc.profileDir,
        accountId: acc.id,
        email: acc.email,
        autoClick: true,
        autoClose: true,
        timeoutMs: 13500,
      }),
      new Promise((resolve) => {
        FLOW_PATROL_WAIT_RESOLVER = resolve;
      }),
    ]);
    FLOW_PATROL_WAIT_RESOLVER = null;
    await new Promise((r) => setTimeout(r, 450));
  }

  FLOW_PATROL_RUNNING = false;
  FLOW_PATROL_CURRENT_ACC_ID = "";
  FLOW_PATROL_WAIT_RESOLVER = null;
  renderFlowBatchPatrolModalBody();
  showToast("🎉 全自动无人值守 Chrome 分身轮巡已完成！", "success");
}

async function startFlowBuiltinWindowPatrol() {
  if (FLOW_PATROL_RUNNING) return;
  const pending = FLOW_ACCOUNTS_LIST.filter((a) => !a.creditsDetected);
  if (pending.length === 0) {
    showToast("所有账号均已识别真实点数！", "success");
    return;
  }
  FLOW_PATROL_RUNNING = true;
  FLOW_PATROL_MODE = "builtin";
  renderFlowBatchPatrolModalBody();

  for (const acc of pending) {
    if (!FLOW_PATROL_RUNNING) break;
    if (acc.creditsDetected) continue;
    FLOW_PATROL_CURRENT_ACC_ID = acc.id;
    LAST_ACTIVE_FLOW_SYNC_ACC_ID = acc.id;
    renderFlowBatchPatrolModalBody();
    await loginAndSyncSingleFlowAccount(acc.id);
    renderFlowBatchPatrolModalBody();
  }

  FLOW_PATROL_RUNNING = false;
  FLOW_PATROL_CURRENT_ACC_ID = "";
  renderFlowBatchPatrolModalBody();
}

function skipCurrentFlowPatrolItem() {
  if (typeof FLOW_PATROL_WAIT_RESOLVER === "function") {
    const r = FLOW_PATROL_WAIT_RESOLVER;
    FLOW_PATROL_WAIT_RESOLVER = null;
    r({ skipped: true });
  }
}

function stopFlowBatchPatrol() {
  FLOW_PATROL_RUNNING = false;
  FLOW_PATROL_CURRENT_ACC_ID = "";
  if (typeof FLOW_PATROL_WAIT_RESOLVER === "function") {
    const r = FLOW_PATROL_WAIT_RESOLVER;
    FLOW_PATROL_WAIT_RESOLVER = null;
    r({ stopped: true });
  }
  renderFlowBatchPatrolModalBody();
}

async function cycleSingleSegChannel(segName, ev) {
  if (ev) ev.stopPropagation();
  if (!STATE || !Array.isArray(STATE.segments)) return;
  const s = STATE.segments.find((x) => x.name === segName);
  if (!s) return;
  const curWf = String(s.workflow || "");
  const curCh = String(s.preferredChannel || "");
  const curSteps = Number(s.steps || 0);

  // 循环顺序：跟随全局 -> RH·默认 -> RH·8步 -> RH-Enhanced -> Flow -> Google Vids -> Dreamina -> Higgsfield -> Colab -> 跟随全局
  let nextPayload = { name: segName, onlyMeta: true };
  let label = "跟随全局";
  if (curCh === "colab" || curCh === "web") {
    nextPayload.preferredChannel = "";
    nextPayload.workflow = "";
    nextPayload.steps = "";
    label = "跟随全局";
  } else if (curCh === "higgsfield") {
    nextPayload.preferredChannel = "colab";
    nextPayload.workflow = "";
    nextPayload.steps = "";
    label = "Colab";
  } else if (curCh === "dreamina") {
    nextPayload.preferredChannel = "higgsfield";
    nextPayload.workflow = "";
    nextPayload.steps = "";
    label = "Higgsfield";
  } else if (curCh === "vids") {
    nextPayload.preferredChannel = "dreamina";
    nextPayload.workflow = "";
    nextPayload.steps = "";
    label = "Dreamina";
  } else if (curCh === "flow") {
    nextPayload.preferredChannel = "vids";
    nextPayload.workflow = "";
    nextPayload.steps = "";
    label = "Google Vids";
  } else if (curCh === "rh_enhanced") {
    nextPayload.preferredChannel = "flow";
    nextPayload.workflow = "";
    nextPayload.steps = "";
    label = "Flow";
  } else if (/8步|唱歌|配音/i.test(curWf) || curSteps === 8) {
    nextPayload.preferredChannel = "rh_enhanced";
    nextPayload.workflow = "";
    nextPayload.steps = "";
    label = "RH-Enhanced";
  } else if (curCh === "api") {
    nextPayload.preferredChannel = "api";
    const wf8 = ((STATE && STATE.configs) || []).find((c) => /8步|唱歌|配音/i.test(c.name || ""));
    nextPayload.workflow = wf8 ? wf8.name : "8步工作流";
    nextPayload.steps = 8;
    label = "RH·8步";
  } else {
    nextPayload.preferredChannel = "api";
    nextPayload.workflow = "";
    nextPayload.steps = "";
    label = "RH·默认";
  }
  await window.h3Studio.savePrompt(nextPayload);
  showToast(
    label === "跟随全局"
      ? `段 #${segName} 已恢复【跟随全局通道】`
      : `段 #${segName} 已切换为 [${label}]`,
    "info"
  );
}

async function clearAllSegmentChannels() {
  try {
    const res = await window.h3Studio.clearSegmentChannels();
    if (res && res.state) {
      STATE = res.state;
      renderAll(STATE);
    }
    if (!res || !res.cleared) {
      showToast("当前剧目没有单段通道锁定，已全部跟随全局", "info");
    }
  } catch (e) {
    showToast(`清除单段通道锁定失败：${e && e.message ? e.message : e}`, "error");
  }
}

// 启动初始化与 IPC 实时监听
(async function initApp() {
  initFrostGrainTexture();
  initCustomSelectEngine();
  initEdcFidgetEngine();
  loadFlowAccountsFromStorage();
  syncPlatformEngineDOM();
  renderFlowAccountsPool();
  try {
    const savedTab = localStorage.getItem("h3_active_nav_tab");
    if (savedTab && ["canvas", "h3", "accounts", "storyboard", "tools", "settings"].includes(savedTab)) {
      const savedBtn = document.querySelector(`.nav-tab[data-tab="${savedTab}"]`);
      if (savedBtn) switchTab(savedTab, savedBtn, true);
    } else if (typeof loadCanvasData === "function") {
      loadCanvasData(false);
    }
  } catch {}
  const firstTab = document.querySelector(".nav-tab.active");
  if (firstTab) setTimeout(() => updateNavPill(firstTab), 50);

  initWorldClockBar();
  setupExternalDropZone();
  setupCustomVideoControls();

  // 跑片时状态推送很密：合并到下一帧再画，并且鼠标按住时先不重画（否则点击的按钮/卡片会在按下和松开之间被替换，点不动）
  let pendingStateRender = false;
  let pointerIsDown = false;
  let pointerDownAt = 0;
  const flushStateRender = () => {
    if (!pendingStateRender) return;
    if (pointerIsDown && Date.now() - pointerDownAt < 800) {
      setTimeout(flushStateRender, 60);
      return;
    }
    pendingStateRender = false;
    renderAll(STATE);
  };
  document.addEventListener("pointerdown", () => { pointerIsDown = true; pointerDownAt = Date.now(); }, true);
  const scheduleFlushRender = () => {
    if (document.hidden) {
      setTimeout(flushStateRender, 150);
    } else {
      requestAnimationFrame(flushStateRender);
    }
  };
  const onPointerRelease = () => {
    if (!pointerIsDown) return;
    pointerIsDown = false;
    // 让 click 事件先触发，再补画
    if (pendingStateRender) setTimeout(scheduleFlushRender, 0);
  };
  document.addEventListener("pointerup", onPointerRelease, true);
  document.addEventListener("pointercancel", onPointerRelease, true);
  window.addEventListener("blur", onPointerRelease);
  // 窗口不在前台时，只停一直循环的装饰动画来省电。一次性的进场动画不能停，
  // 否则会卡在第 0 帧（全透明），页面看起来是空白的
  const pausedLoops = new Set();
  const pauseIfLoop = (anim) => {
    if (!(anim instanceof CSSAnimation) || anim.playState !== "running" || !anim.effect) return;
    if (anim.effect.getComputedTiming().iterations !== Infinity) return;
    anim.pause();
    pausedLoops.add(anim);
  };
  const syncWindowPerfState = () => {
    const inactive = document.hidden || !document.hasFocus();
    document.body.classList.toggle("ux-window-inactive", inactive);
    if (inactive) {
      document.getAnimations().forEach(pauseIfLoop);
    } else {
      pausedLoops.forEach((anim) => {
        // 元素已经删掉的动画不要再播
        if (anim.playState === "paused" && anim.effect && anim.effect.target && anim.effect.target.isConnected) anim.play();
      });
      pausedLoops.clear();
    }
  };
  document.addEventListener("animationstart", (e) => {
    if (!document.body.classList.contains("ux-window-inactive")) return;
    e.target.getAnimations({ subtree: Boolean(e.pseudoElement) }).forEach(pauseIfLoop);
  }, true);
  document.addEventListener("visibilitychange", syncWindowPerfState);
  window.addEventListener("blur", syncWindowPerfState);
  window.addEventListener("focus", syncWindowPerfState);
  syncWindowPerfState();
  window.h3Studio.onStateUpdated((newState) => {
    STATE = newState;
    if (pendingStateRender) return;
    pendingStateRender = true;
    scheduleFlushRender();
  });

  window.h3Studio.onToast((t) => {
    if (t && t.message) showToast(t.message, t.type);
  });

  if (typeof window.h3Studio.onFlowAccountSynced === "function") {
    window.h3Studio.onFlowAccountSynced((data) => {
      handleLiveFlowAccountSynced(data);
    });
  }

  STATE = await window.h3Studio.getState();
  renderAll(STATE);
})();


/* ===== 算力池 · Flow 账本页的参数条（和即梦同款胶囊；改动与「设置 → Google Flow」共用同一份） ===== */
const FLOW_QP_MODEL_NAMES = {
  veo_3_1_fast_ultra_free: "Veo 3.1 Fast · 无限",
  veo_3_1_lite_ultra_free: "Veo 3.1 Lite · 无限",
  veo_3_1_lite: "Veo 3.1 Lite",
  veo_3_1_fast: "Veo 3.1 Fast",
  omni_1_2_flash: "Omni 1.2 Flash",
  omni_1_1_flash: "Omni 1.1 Flash",
  veo_3_1_quality: "Veo 3.1 Quality",
};
let _flowQpDurTimer = null;

function buildFlowParamBarHtml() {
  const meta = getFlowModelMeta(FLOW_RUN_TIER);
  const ids = Object.keys(FLOW_MODELS_CATALOG);
  const opt = (v, t, cur) => `<option value="${v}" ${String(v) === String(cur) ? "selected" : ""}>${t}</option>`;
  const allowedRes = meta.supportsResolutions || ["720p"];
  const durs = meta.supportsDurations || [8];
  const durFixed = durs.length <= 1;
  const cost = getFlowSingleRunCreditCost(meta.id, FLOW_BATCH_COUNT, FLOW_RESOLUTION, FLOW_DURATION_SEC);
  const free = meta.isFreeUnlimited || cost === 0;
  return `
    <div class="flow-qp-bar" id="flowQpBar">
      <select class="dreamina-param-select" id="flowQpModel" title="Flow 视频模型" onchange="setFlowRunTier(this.value)">
        ${ids.map((id) => opt(id, FLOW_QP_MODEL_NAMES[id] || FLOW_MODELS_CATALOG[id].label, meta.id)).join("")}
      </select>
      <select class="dreamina-param-select" id="flowQpRef" title="参考图模式：素材（多图参考）/ 首尾帧" onchange="setFlowRefMode(this.value)">
        ${opt("ingredients", "素材", FLOW_REF_MODE)}${opt("frames", "首尾帧", FLOW_REF_MODE)}
      </select>
      <select class="dreamina-param-select" id="flowQpAspect" title="画面比例" onchange="setFlowAspectRatio(this.value)">
        ${opt("9:16", "9:16", FLOW_ASPECT_RATIO)}${opt("16:9", "16:9", FLOW_ASPECT_RATIO)}
      </select>
      <select class="dreamina-param-select" id="flowQpRes" title="${allowedRes.length <= 1 ? "该模型固定 720p" : "分辨率：360p 更省点"}" onchange="setFlowResolution(this.value)" ${allowedRes.length <= 1 ? "disabled" : ""}>
        ${allowedRes.map((r) => opt(r, r.toUpperCase(), FLOW_RESOLUTION)).join("")}
      </select>
      <button type="button" class="dreamina-param-select dm-dur-btn" id="flowQpDurBtn" aria-haspopup="dialog" aria-expanded="false"
        ${durFixed ? "disabled" : ""} title="${durFixed ? `该模型固定 ${durs[0]} 秒` : `视频时长（${durs[0]}–${durs[durs.length - 1]} 秒）· 点击调整`}"
        onclick="openFlowDurationPop(this)"><span id="flowQpDurVal">${FLOW_DURATION_SEC}</span> 秒</button>
      <select class="dreamina-param-select" id="flowQpCount" title="每次生成条数（x2 扣双倍点数）" onchange="setFlowBatchCount(this.value)">
        ${[1, 2, 3, 4].map((n) => opt(n, `x${n}`, FLOW_BATCH_COUNT)).join("")}
      </select>
      <span class="flow-qp-cost ${free ? "is-free" : ""}" id="flowQpCost" title="按当前模型、分辨率、时长和条数算出的单次消耗">${free ? "0 点 · 无限" : `${cost} 点/次`}</span>
    </div>`;
}

function syncFlowParamBar() {
  const bar = document.getElementById("flowQpBar");
  if (!bar) return;
  const ae = document.activeElement;
  if (ae && bar.contains(ae) && ae.tagName === "SELECT") return;
  const tmp = document.createElement("div");
  tmp.innerHTML = buildFlowParamBarHtml();
  const next = tmp.firstElementChild;
  const popOpen = window.ParamPop && window.ParamPop.isOpen(document.getElementById("flowQpDurBtn"));
  if (popOpen) {
    // 弹出框开着时只更新数字和点数，别把按钮换掉
    const v = document.getElementById("flowQpDurVal");
    if (v) v.textContent = String(FLOW_DURATION_SEC);
    const c = document.getElementById("flowQpCost");
    const nc = next.querySelector("#flowQpCost");
    if (c && nc) { c.className = nc.className; c.textContent = nc.textContent; }
    return;
  }
  bar.replaceWith(next);
}

function openFlowDurationPop(btn) {
  if (!window.ParamPop) return;
  const meta = getFlowModelMeta(FLOW_RUN_TIER);
  const durs = meta.supportsDurations || [8];
  if (durs.length <= 1) return;
  const lo = durs[0];
  const hi = durs[durs.length - 1];
  const step = durs.length > 1 ? durs[1] - durs[0] : 1;
  window.ParamPop.open(btn, {
    title: "视频时长",
    min: lo,
    max: hi,
    step,
    floor: lo,
    ceil: hi,
    ticks: durs.length <= 8 ? durs : [lo, Math.round((lo + hi) / 2), hi],
    unit: "s",
    value: Number(FLOW_DURATION_SEC) || meta.defaultDuration || 8,
    onInput: (v) => {
      const t = document.getElementById("flowQpDurVal");
      if (t) t.textContent = String(v);
      clearTimeout(_flowQpDurTimer);
      _flowQpDurTimer = setTimeout(() => setFlowDurationSec(v), 450);
    },
  });
}
