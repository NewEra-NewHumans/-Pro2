let LAST_SETTINGS_CONFIG_SIG = "";
let LAST_RENDERED_PRESET_SIG = "";
let AUTO_FOLLOW_SEG_WORKFLOW = false;
let INSPECTED_WF_SEG = "";

function renderSettingsPage(st, forceSyncAll = false) {
  const c = st.currentConfig || {};

  const curPresetSig = `${c.name || ""}|${(st.configNames || []).join(",")}|${c.workflowId || ""}|${c.baseUrl || ""}|${c.comfyJsonName || ""}|${c.nodeImages || ""}|${c.nodePrompt || ""}|${c.nodeAudio || ""}|${c.nodeDuration || ""}|${c.emptySlot || ""}|${c.qualityPreset || ""}|${c.megapixels}|${c.steps}|${c.transitionStep}|${c.lowresScale}|${c.shift}|${c.frameRate}|${c.crf}|${st.projectsRootDir || ""}|${st.watchDir || ""}|${st.draftScriptsDir || ""}|${st.draftStoryboardDir || ""}|${st.finalStoryboardDir || ""}|${st.finalPanelsDir || ""}|${st.videoOutputDir || ""}`;
  const presetSwitchedOrUpdated = forceSyncAll || curPresetSig !== LAST_RENDERED_PRESET_SIG;
  LAST_RENDERED_PRESET_SIG = curPresetSig;

  const setIfIdle = (id, val) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (presetSwitchedOrUpdated || document.activeElement !== el) {
      el.value = val ?? "";
    }
  };
  const fallbackProjectsRoot =
    st.projectsRootDir ||
    (st.watchDir ? String(st.watchDir).replace(/[\\/]workspace_data[\\/]h3_prompts$/i, `${st.watchDir.includes("/") ? "/" : "\\"}短剧项目`) : "");
  setIfIdle("cfgProjectsRootDir", fallbackProjectsRoot);
  if (typeof renderNetworkProxySettings === "function") {
    renderNetworkProxySettings(st, forceSyncAll);
  }

  // 预设下拉列表始终无条件实时同步（修复之前因 focus 在 select 上导致改名/添加后不自动刷新的问题）
  const cfgSel = document.getElementById("cfgSelect");
  if (cfgSel) {
    cfgSel.innerHTML = (st.configNames || [])
      .map((nm) => `<option value="${escapeAttr(nm)}" ${c.name === nm ? "selected" : ""}>${escapeAttr(nm)}</option>`)
      .join("");
    if (c.name) cfgSel.value = c.name;
    const pop = document.getElementById("h3CustomSelectPopover");
    if (ACTIVE_CSELECT_EL === cfgSel && pop && pop.style.display === "flex") {
      ACTIVE_CSELECT_EL = null;
      openCustomSelectPopover(cfgSel);
    }
  }

  setIfIdle("cfgWorkflowId", c.workflowId);
  setIfIdle("cfgBaseUrl", c.baseUrl || "https://www.runninghub.ai");
  setIfIdle("cfgNodeAudio", c.nodeAudio || "");
  setIfIdle("cfgMaxParallel", c.maxParallel);
  setIfIdle("cfgPerKey", c.perKey);
  setIfIdle("cfgPollSec", c.pollSeconds);
  setIfIdle("cfgTimeoutMin", c.timeoutMin);

  const hasAudioSupport = Boolean(String(c.nodeAudio || "").trim() || String(c.workflowId) === "2112081804660781057" || String(c.workflowId) === "2100630790853222402");
  const chBadge = document.getElementById("cfgPresetChannelBadge");
  if (chBadge) {
    if (hasAudioSupport) {
      chBadge.textContent = "🎤 通用 · 支持唱歌/配音";
      chBadge.style.background = "color-mix(in srgb, var(--green) 18%, transparent)";
      chBadge.style.color = "var(--green)";
      chBadge.style.border = "1px solid color-mix(in srgb, var(--green) 42%, transparent)";
    } else {
      chBadge.textContent = "✨ RH / Colab 通用";
      chBadge.style.background = "color-mix(in srgb, var(--blue-bright) 16%, transparent)";
      chBadge.style.color = "var(--blue-bright)";
      chBadge.style.border = "1px solid color-mix(in srgb, var(--blue-bright) 40%, transparent)";
    }
  }
  const jsonStatusEl = document.getElementById("cfgComfyJsonStatusText");
  if (jsonStatusEl) {
    if (c.comfyJsonName || c.comfyJsonPath) {
      const fName = c.comfyJsonName || String(c.comfyJsonPath).split(/[\\/]/).pop();
      const singNote = String(c.workflowId) === "2112081804660781057" ? " · 对话自动去BGM / 唱歌自动保留伴奏" : "";
      jsonStatusEl.innerHTML = `<span style="color:var(--green);font-weight:700;">✅ 已绑定模板：${escapeHtmlText(fName)}</span> <span style="color:var(--muted);font-size:11px;">(图片: ${escapeHtmlText(c.nodeImages || "--")} · 音频: #${escapeHtmlText(c.nodeAudio || "--")} · 提示词: #${escapeHtmlText(c.nodePrompt || "--")}${singNote})</span>`;
    } else if (String(c.workflowId) === "2112081804660781057") {
      jsonStatusEl.innerHTML = `<span style="color:var(--green);">✅ 内置通用模板 (干爽去BGM终极版.json) · 对话去BGM & 唱歌音频驱动双支持</span>`;
    } else {
      jsonStatusEl.innerHTML = `<span style="color:var(--muted);">Workflow ID: ${escapeHtmlText(c.workflowId || "--")}（全通道通用 · 也可点击右侧绑定自定义 ComfyUI API JSON）</span>`;
    }
  }

  // 工作流高级参数与省币档位同步
  const preset = c.qualityPreset || "high";
  setIfIdle("cfgQualityPreset", preset);
  ["auto", "eco", "balanced", "high", "custom"].forEach((k) => {
    const card = document.getElementById("presetCard_" + k);
    if (card) card.classList.toggle("active", k === preset);
  });

  const mp = c.megapixels !== undefined && c.megapixels !== "" ? Number(c.megapixels) : 0.8;
  const stepsVal = c.steps !== undefined && c.steps !== "" ? Number(c.steps) : 8;
  const transVal = c.transitionStep !== undefined && c.transitionStep !== "" ? Number(c.transitionStep) : 3;
  const lowresVal = c.lowresScale !== undefined && c.lowresScale !== "" ? Number(c.lowresScale) : 0.6;
  const blendVal = c.upscaleBlend !== undefined && c.upscaleBlend !== "" ? Number(c.upscaleBlend) : 0.5;
  const shiftVal = c.shift !== undefined && c.shift !== "" ? Number(c.shift) : 5;
  const fpsVal = c.frameRate !== undefined && c.frameRate !== "" ? Number(c.frameRate) : 24;
  const crfVal = c.crf !== undefined && c.crf !== "" ? Number(c.crf) : 19;

  setIfIdle("cfgMegapixels", mp);
  setIfIdle("cfgMegapixelsRange", mp);
  setIfIdle("cfgSteps", stepsVal);
  setIfIdle("cfgStepsRange", stepsVal);
  setIfIdle("cfgTransitionStep", transVal);
  setIfIdle("cfgTransitionStepRange", transVal);
  setIfIdle("cfgLowresScale", lowresVal);
  setIfIdle("cfgUpscaleBlend", blendVal);
  setIfIdle("cfgShift", shiftVal);
  setIfIdle("cfgFrameRate", fpsVal);
  setIfIdle("cfgCrf", crfVal);
  setIfIdle("cfgAspectValue", c.aspectValue || "9:16 (Vertical)");

  setIfIdle("cfgNodeImages", Array.isArray(c.nodeImages) ? c.nodeImages.join(",") : c.nodeImages || "");
  setIfIdle("cfgNodePrompt", c.nodePrompt || "");
  setIfIdle("cfgNodeDuration", c.nodeDuration || "");
  setIfIdle("cfgNodeAspect", c.nodeAspect || "");
  setIfIdle("cfgNodeSeed", c.nodeSeed || "");
  setIfIdle("cfgNodeSteps", c.nodeSteps || "");
  setIfIdle("cfgNodeSampler", c.nodeSampler || "");
  setIfIdle("cfgNodeVideoCombine", c.nodeVideoCombine || "");

  const tagAspect = document.getElementById("tagNodeAspect");
  if (tagAspect) tagAspect.textContent = `节点 #${c.nodeAspect || "252"}`;
  const tagSteps = document.getElementById("tagNodeSteps");
  if (tagSteps) tagSteps.textContent = `节点 #${c.nodeSteps || "261"}`;
  const tagSampler = document.getElementById("tagNodeSampler");
  if (tagSampler) tagSampler.textContent = `节点 #${c.nodeSampler || "267"}`;
  const tagCombine = document.getElementById("tagNodeVideoCombine");
  if (tagCombine) tagCombine.textContent = `节点 #${c.nodeVideoCombine || "364"}`;

  const cfgSig = `${c.name || ""}|${JSON.stringify(c.customNodeFields || [])}`;
  if (cfgSig !== LAST_SETTINGS_CONFIG_SIG) {
    LAST_SETTINGS_CONFIG_SIG = cfgSig;
    CUSTOM_NODE_FIELDS_CACHE = Array.isArray(c.customNodeFields)
      ? c.customNodeFields.map((it) => ({ ...it }))
      : [];
    renderCustomNodeFieldsList();
  }

  updateWfParamHintsAndEstimate();
}

function analyzeSegmentSmartQualityClient(seg) {
  const dur = Number((seg && seg.duration) || 10);
  const rawPrompt = String((seg && seg.prompt) || "");
  const bodyText = rawPrompt
    .replace(/subject_definitions:[\s\S]*?(?=\n(?:summary|retention_analysis|detailed_description):)/i, "")
    .replace(/^Avoid:.*$/gim, "")
    .replace(/no dialogue and no vocal words[^.\n]*/gi, "");

  const reasons = [];
  let highScore = 0;

  if (/\b(slow[\s-]?motion|slow[\s-]?mo|time slows|in slow motion)\b|慢镜头|慢动作|升格/i.test(bodyText)) {
    highScore += 4;
    reasons.push("慢镜头");
  }
  if (
    /\b(slap|slaps|slapped|slapping|punch|punches|punched|kick|kicks|kicked|shove|shoves|shoved|push|pushes|pushed|strike|strikes|struck|fight|fighting|struggle|struggles|tackle|choke|yank|yanks|smash|smashes|shatter|shatters|crash|crashes|faint|faints|collapse|collapses|drop to (?:his|her|their) knees|falls? to (?:his|her|their) knees)\b|扇耳光|巴掌|打斗|推搡|殴打|砸碎|摔倒|晕倒|跪下/i.test(
      bodyText
    )
  ) {
    highScore += 3.5;
    reasons.push("打斗/冲突");
  }
  if (
    /\b(tears? streaming|bursts? into tears|sob|sobbing|sobs|weep|weeping|scream|screams|screaming|shout|shouts|shouting|roar|roars|bellow|bellows|furious|fury|rage|raging|tremble|trembling|shudder|shudders|choked with (?:tears|emotion|grief|rage)|breakdown|despair|thunderstruck|bloodshot|veins bulge)\b|情绪爆发|怒吼|痛哭|泪流满面|崩溃|咆哮|嘶吼|震惊/i.test(
      bodyText
    )
  ) {
    highScore += 3.5;
    reasons.push("情绪爆发");
  }
  if (
    /\b(cinema hook|climax|reveal|reveals|uncover|expose|exposes|24k gold|gold bars|bundles of 1000-peso|diamond|million|billion|divine|miracle|golden glow|crucifix glows|arrest|handcuff|ceo|chairman|true identity)\b|高潮|爆点|反转|亮明身份|金砖|神迹|显灵/i.test(
      bodyText
    )
  ) {
    highScore += 3;
    reasons.push("高潮/爆点");
  }

  const dlgMatches = bodyText.match(/<d>[\s\S]*?<\/d>/gi) || [];
  const hasChineseDlg = /台词\s*[：:]|对白\s*[：:]/.test(bodyText);
  const dlgCount = dlgMatches.length + (hasChineseDlg ? 1 : 0);
  if (dlgCount > 0) {
    if (dlgCount >= 2 || dur <= 12) {
      highScore += 3;
      reasons.push(dlgCount >= 2 ? `密集对话(${dlgCount}句)` : "核心对话");
    } else {
      highScore += 1.5;
      reasons.push("长段对话");
    }
  }

  if (highScore >= 3) {
    return { tier: "high", tag: "💎高档", reason: reasons.join("+") || "核心重戏", coins12s: 215 };
  }
  if (dur >= 12) {
    return { tier: "eco", tag: "⚡省币", reason: `长镜(${dur}s)非高潮`, coins12s: 105 };
  }
  if (dur <= 6) {
    return { tier: "eco", tag: "⚡省币", reason: `短镜(${dur}s)快切`, coins12s: 105 };
  }
  if (dlgCount === 0 && highScore < 2) {
    return { tier: "eco", tag: "⚡省币", reason: `过场/无对白(${dur}s)`, coins12s: 105 };
  }
  return { tier: "balanced", tag: "⚖️均衡", reason: reasons.join("+") || `常规叙事(${dur}s)`, coins12s: 145 };
}

function updateWfParamHintsAndEstimate() {
  const presetVal = document.getElementById("cfgQualityPreset")?.value || "high";
  const mp = parseFloat(document.getElementById("cfgMegapixels")?.value || "0.8") || 0.8;
  const steps = parseInt(document.getElementById("cfgSteps")?.value || "8", 10) || 8;
  const trans = parseInt(document.getElementById("cfgTransitionStep")?.value || "3", 10);
  const safeTrans = isNaN(trans) ? 3 : Math.min(steps, Math.max(0, trans));
  const lowScale = parseFloat(document.getElementById("cfgLowresScale")?.value || "0.6") || 0.6;
  const fps = parseInt(document.getElementById("cfgFrameRate")?.value || "24", 10) || 24;

  // 计算 9:16 近似宽高（对齐 64 倍数）
  const h = Math.round(Math.sqrt((mp * 1000000 * 16) / 9) / 64) * 64;
  const w = Math.round(((h * 9) / 16) / 64) * 64;
  const resHint = document.getElementById("hintMegapixelsRes");
  if (resHint) {
    resHint.textContent = `9:16 约 ${w}×${h} (${mp.toFixed(2)}MP)`;
  }

  const highSteps = Math.max(0, steps - safeTrans);
  const transHint = document.getElementById("hintTransitionStep");
  if (transHint) {
    transHint.textContent = `前 ${safeTrans} 步低分快跑 + 后 ${highSteps} 步全分精修`;
  }

  // 估算 12s 视频的云端耗时与 RH 币（基准：0.8MP, 8步, trans=3, lowScale=0.6, 24fps => 约 285s / 208 币）
  const baseWork = 3 * Math.pow(0.8 * 0.6 * 0.6, 1.35) + 5 * Math.pow(0.8, 1.35);
  const curWork =
    (safeTrans * Math.pow(mp * lowScale * lowScale, 1.35) + highSteps * Math.pow(mp, 1.35)) *
    (fps / 24);
  const ratio = baseWork > 0 ? curWork / baseWork : 1;
  const estSec = Math.max(55, Math.round(42 + 245 * ratio));
  const estCoins = Math.max(40, Math.round(estSec * 0.727));

  const badge = document.getElementById("wfEstCoinBadge");
  const autoBar = document.getElementById("autoPresetSummaryBar");
  if (presetVal === "auto") {
    const segs = (STATE && Array.isArray(STATE.segments)) ? STATE.segments : [];
    if (segs.length > 0) {
      let highCnt = 0, balCnt = 0, ecoCnt = 0, totalCoins = 0;
      const chips = segs.map((s) => {
        const info = analyzeSegmentSmartQualityClient(s);
        if (info.tier === "high") highCnt++;
        else if (info.tier === "balanced") balCnt++;
        else ecoCnt++;
        const durScale = (Number(s.duration || 10) / 12);
        totalCoins += Math.round(info.coins12s * durScale);
        const color = info.tier === "high" ? "var(--blue-bright)" : info.tier === "balanced" ? "var(--amber)" : "var(--green)";
        return `<span style="display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:6px;background:var(--panel-2);border:1px solid var(--line-soft);font-size:11px;">
          <strong style="font-family:'JetBrains Mono',monospace;">#${escapeHtmlText(s.name)}</strong>
          <span style="color:var(--muted);">(${s.duration || 10}s)</span>
          <span style="color:${color};font-weight:700;">${info.tag}</span>
          <span style="color:var(--muted);font-size:10.5px;">[${escapeHtmlText(info.reason)}]</span>
        </span>`;
      });
      const avgCoins = Math.round(totalCoins / segs.length);
      if (badge) {
        badge.textContent = `🤖 自动档已就绪：高档 ${highCnt} 段 / 省币 ${ecoCnt} 段${balCnt ? ` / 均衡 ${balCnt} 段` : ""} · 预计均摊 ~${avgCoins} RH币/段`;
      }
      if (autoBar) {
        autoBar.style.display = "block";
        autoBar.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;gap:8px;flex-wrap:wrap;">
            <strong style="color:var(--cyan);">🤖 智能自动档 · 脚本实时分档预览（共 ${segs.length} 段：💎高档 ${highCnt} 段 · ⚡省币 ${ecoCnt} 段${balCnt ? ` · ⚖️均衡 ${balCnt} 段` : ""}）</strong>
            <span style="color:var(--muted);font-size:11px;">规则：高潮/情绪爆发/对话/打斗/爆点/慢镜 → 高档(0.8MP) ｜ 过场/短镜(≤6s)/超长平缓镜(≥12s) → 省币档(0.6MP)</span>
          </div>
          <div style="display:flex;flex-wrap:wrap;gap:5px;max-height:110px;overflow-y:auto;">${chips.join("")}</div>
        `;
      }
    } else {
      if (badge) {
        badge.textContent = `🤖 智能自动档：过场/长短镜自动切 ~105币 · 高潮/爆发/对话/打斗/慢镜切 ~215币`;
      }
      if (autoBar) {
        autoBar.style.display = "block";
        autoBar.innerHTML = `<strong style="color:var(--cyan);">🤖 智能自动档已开启：</strong>跑片时脚本将自动分析每段提示词与时长——凡含<strong>高潮、情绪爆发、核心对话、打斗冲突、爆点反转、慢镜头</strong>自动选用<strong>💎原版高清(0.8MP/第3步切高分)</strong>；凡属<strong>无对白过场、短镜头(≤6s)、非高潮超长镜头(≥12s)</strong>自动选用<strong>⚡省币极速(0.6MP/第5步切高分)</strong>。`;
      }
    }
  } else {
    if (badge) {
      badge.textContent = `预计 12s 视频耗时 ~${estSec}s · 约 ${estCoins} RH币`;
    }
    if (autoBar) {
      autoBar.style.display = "none";
    }
  }
}

const WF_HELP_KEYS = ["overview", "mp", "steps", "trans", "lowres", "blend", "video"];

function toggleWfCardHelp(key, ev) {
  if (ev) {
    ev.stopPropagation();
    ev.preventDefault();
  }
  WF_HELP_KEYS.forEach((k) => {
    const el = document.getElementById("wfHelpMorph_" + k);
    if (!el) return;
    if (k === key) {
      el.classList.remove("closing");
      el.classList.toggle("open");
    } else {
      el.classList.remove("open");
    }
  });
}

function closeWfMorphCard(key, ev) {
  if (ev) {
    ev.stopPropagation();
    ev.preventDefault();
  }
  const el = document.getElementById("wfHelpMorph_" + key);
  if (!el) return;
  el.classList.remove("open");
  el.classList.add("closing");
  setTimeout(() => el.classList.remove("closing"), 280);
}

document.addEventListener("click", () => {
  WF_HELP_KEYS.forEach((k) => {
    const el = document.getElementById("wfHelpMorph_" + k);
    if (el) el.classList.remove("open");
  });
  const flowMorph = document.getElementById("flowExportMorphPill");
  if (flowMorph) flowMorph.classList.remove("open");
});

function syncWfParamInput(targetId, val) {
  const el = document.getElementById(targetId);
  if (el) el.value = val;
  onManualWfDetailEdit();
}

function setQuickWfParam(baseId, val) {
  const el = document.getElementById(baseId);
  const rangeEl = document.getElementById(baseId + "Range");
  if (el) el.value = val;
  if (rangeEl) rangeEl.value = val;
  onManualWfDetailEdit();
}

function onManualWfDetailEdit() {
  const presetEl = document.getElementById("cfgQualityPreset");
  if (presetEl) presetEl.value = "custom";
  ["auto", "eco", "balanced", "high", "custom"].forEach((k) => {
    const card = document.getElementById("presetCard_" + k);
    if (card) card.classList.toggle("active", k === "custom");
  });
  updateWfParamHintsAndEstimate();
}

async function selectQualityPreset(preset) {
  const presetEl = document.getElementById("cfgQualityPreset");
  if (presetEl) presetEl.value = preset;
  ["auto", "eco", "balanced", "high", "custom"].forEach((k) => {
    const card = document.getElementById("presetCard_" + k);
    if (card) card.classList.toggle("active", k === preset);
  });

  const setVal = (id, v) => {
    const el = document.getElementById(id);
    if (el) el.value = v;
    const rEl = document.getElementById(id + "Range");
    if (rEl) rEl.value = v;
  };

  if (preset === "auto") {
    setVal("cfgMegapixels", 0.7);
    setVal("cfgSteps", 8);
    setVal("cfgTransitionStep", 4);
    setVal("cfgLowresScale", 0.6);
  } else if (preset === "eco") {
    setVal("cfgMegapixels", 0.6);
    setVal("cfgSteps", 8);
    setVal("cfgTransitionStep", 5);
    setVal("cfgLowresScale", 0.6);
  } else if (preset === "balanced") {
    setVal("cfgMegapixels", 0.7);
    setVal("cfgSteps", 8);
    setVal("cfgTransitionStep", 4);
    setVal("cfgLowresScale", 0.6);
  } else if (preset === "high") {
    setVal("cfgMegapixels", 0.8);
    setVal("cfgSteps", 8);
    setVal("cfgTransitionStep", 3);
    setVal("cfgLowresScale", 0.6);
  }
  updateWfParamHintsAndEstimate();
  await saveEngineSettings(true);
}

function toggleAdvancedNodeMapping() {
  const box = document.getElementById("advNodeMappingBox");
  const btn = document.getElementById("btnToggleAdvNodes");
  const txt = document.getElementById("advNodeToggleText");
  if (!box) return;
  const isOpening = box.style.display === "none";
  box.style.display = isOpening ? "flex" : "none";
  if (btn) btn.classList.toggle("open", isOpening);
  if (txt) txt.textContent = isOpening ? "收起高级映射" : "展开高级映射";
}

function renderCustomNodeFieldsList() {
  const listEl = document.getElementById("customNodeFieldsList");
  if (!listEl) return;
  if (!CUSTOM_NODE_FIELDS_CACHE.length) {
    listEl.innerHTML = `<div style="font-size:11.5px;color:var(--muted);padding:6px 10px;background:var(--panel);border-radius:8px;border:1px dashed var(--line-soft);">暂无额外自定义节点参数（如需覆盖工作流内其他任意节点的参数，点击右上角「＋ 新增自定义参数项」）</div>`;
    return;
  }
  listEl.innerHTML = CUSTOM_NODE_FIELDS_CACHE.map(
    (item, idx) => `
    <div style="display:grid;grid-template-columns:110px 160px 1fr 180px auto;gap:8px;align-items:center;background:var(--panel);padding:6px 8px;border-radius:8px;border:1px solid var(--line-soft);">
      <input type="text" class="input-box" style="padding:4px 7px;font-size:11.5px;" placeholder="节点ID (如 267)" value="${escapeAttr(item.nodeId || "")}" oninput="updateCustomNodeFieldItem(${idx}, 'nodeId', this.value)" />
      <input type="text" class="input-box" style="padding:4px 7px;font-size:11.5px;" placeholder="字段名 (如 cfg)" value="${escapeAttr(item.fieldName || "")}" oninput="updateCustomNodeFieldItem(${idx}, 'fieldName', this.value)" />
      <input type="text" class="input-box" style="padding:4px 7px;font-size:11.5px;" placeholder="参数值 (fieldValue)" value="${escapeAttr(item.fieldValue ?? "")}" oninput="updateCustomNodeFieldItem(${idx}, 'fieldValue', this.value)" />
      <input type="text" class="input-box" style="padding:4px 7px;font-size:11.5px;" placeholder="备注说明 (选填)" value="${escapeAttr(item.label || "")}" oninput="updateCustomNodeFieldItem(${idx}, 'label', this.value)" />
      <button type="button" class="btn" style="padding:4px 8px;font-size:11px;color:var(--red);" onclick="removeCustomNodeFieldRow(${idx})">删除</button>
    </div>
  `
  ).join("");
}

function updateCustomNodeFieldItem(idx, key, val) {
  if (!CUSTOM_NODE_FIELDS_CACHE[idx]) return;
  CUSTOM_NODE_FIELDS_CACHE[idx][key] = val;
}

function addCustomNodeFieldRow(prefill = null) {
  CUSTOM_NODE_FIELDS_CACHE.push(
    prefill || {
      nodeId: "",
      fieldName: "",
      fieldValue: "",
      label: "",
    }
  );
  renderCustomNodeFieldsList();
}

function removeCustomNodeFieldRow(idx) {
  CUSTOM_NODE_FIELDS_CACHE.splice(idx, 1);
  renderCustomNodeFieldsList();
}

function pickCloudNodeField(val) {
  const picker = document.getElementById("cloudNodesQuickPicker");
  if (picker) picker.value = "";
  if (!val) return;
  try {
    const parsed = JSON.parse(val);
    addCustomNodeFieldRow({
      nodeId: parsed.nodeId,
      fieldName: parsed.fieldName,
      fieldValue: String(parsed.fieldValue ?? ""),
      label: `${parsed.classType || ""}`,
    });
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("settings_and_presets_view.js:pickCloudNodeField", _swallowErr); }
}

async function syncWorkflowNodesFromCloud() {
  try {
    showToast("正在从 RunningHub 云端读取工作流节点结构...", "info");
    const res = await window.h3Studio.inspectWorkflowNodes();
    if (!res || !res.ok) {
      showToast((res && res.error) || "云端读取失败", "error");
      return;
    }
    if (res.state) {
      STATE = res.state;
      renderAll(STATE);
    }
    CLOUD_NODES_INSPECTED = res.cloudNodes || [];
    const picker = document.getElementById("cloudNodesQuickPicker");
    if (picker && CLOUD_NODES_INSPECTED.length > 0) {
      const opts = [`<option value="">-- 从云端 ${CLOUD_NODES_INSPECTED.length} 个节点字段快速添加 --</option>`];
      CLOUD_NODES_INSPECTED.forEach((n) => {
        (n.fields || []).forEach((f) => {
          const payload = JSON.stringify({
            nodeId: n.nodeId,
            classType: n.classType,
            fieldName: f.fieldName,
            fieldValue: f.fieldValue,
          });
          const shortVal = String(f.fieldValue ?? "").slice(0, 24);
          opts.push(
            `<option value="${escapeAttr(payload)}">#${escapeAttr(n.nodeId)} [${escapeAttr(n.classType)}] · ${escapeAttr(f.fieldName)} = ${escapeAttr(shortVal)}</option>`
          );
        });
      });
      picker.innerHTML = opts.join("");
      picker.style.display = "inline-block";
    }
    const advBox = document.getElementById("advNodeMappingBox");
    if (advBox && advBox.style.display === "none") {
      advBox.style.display = "flex";
    }
    showToast(`已成功同步云端工作流（共识别 ${CLOUD_NODES_INSPECTED.length} 个可调节点）`, "success");
  } catch (err) {
    showToast("读取工作流节点失败: " + (err.message || err), "error");
  }
}

// ============================================================================
//  🎤 唱歌工作流 · 音频上传、WAV 母带切片与参考图可视化绑定
// ============================================================================
// ============================================================================
//  操作事件处理
// ============================================================================
async function loadProject(filePath) {
  SELECTED_SEG = null;
  STATE = await window.h3Studio.loadProject(filePath);
  renderAll(STATE);
}

async function rescanProjects() {
  STATE = await window.h3Studio.rescanProjects();
  renderAll(STATE);
}

async function toggleRunMode() {
  if (!STATE) return;
  const next = STATE.mode === "自动" ? "手动" : "自动";
  STATE = await window.h3Studio.updateSettings({ mode: next });
  showToast(next === "自动" ? "自动开跑：已开启（新剧本或改动的段会自动入队）" : "自动开跑：已关闭（需手动点开跑）", "info");
  renderAll(STATE);
}

async function browseProjectFile() {
  STATE = await window.h3Studio.browseProjectFile();
  renderAll(STATE);
}

async function browseWatchDir() {
  STATE = await window.h3Studio.browseWatchDir();
  renderAll(STATE);
}

async function browseCustomDir(kind) {
  if (!window.h3Studio.browseCustomDir) return;
  STATE = await window.h3Studio.browseCustomDir(kind);
  renderSettingsPage(STATE, true);
  renderAll(STATE);
}

async function saveCustomDirsFromInputs() {
  const patch = {
    projectsRootDir: document.getElementById("cfgProjectsRootDir")?.value.trim(),
  };
  STATE = await window.h3Studio.updateSettings(patch);
  renderSettingsPage(STATE, true);
  renderAll(STATE);
  showToast("✅ 已保存目录路径并实时同步给 AI 配置", "success");
}

async function openCustomDir(inputId) {
  const el = document.getElementById(inputId);
  const fallbackMap = {
    cfgProjectsRootDir:
      STATE?.projectsRootDir ||
      (STATE?.watchDir
        ? String(STATE.watchDir).replace(/[\\/]workspace_data[\\/]h3_prompts$/i, `${STATE.watchDir.includes("/") ? "/" : "\\"}短剧项目`)
        : ""),
  };
  const dirPath = (el ? el.value.trim() : "") || String(fallbackMap[inputId] || "").trim();
  if (!dirPath) {
    showToast("目录路径为空，请先选择或填写目录", "warning");
    return;
  }
  if (el && !el.value.trim()) el.value = dirPath;
  const res = window.h3Studio.openPath
    ? await window.h3Studio.openPath(dirPath)
    : { ok: false, error: "当前环境不支持打开本地目录" };
  if (res && res.ok === false) {
    showToast(res.error || "打开目录失败", "error");
  }
}

// [26.11.08] 另一部剧正在跑时，这部剧的所有开跑入口都拦下（按钮已置灰，这里再兜一层）
function isRunLockedNow() {
  if (STATE && STATE.runLock) {
    showToast(STATE.runLock.message || "另一部剧正在跑，跑完后才能开跑这部剧", "warning");
    return true;
  }
  return false;
}

async function runUnfinished() {
  if (isRunLockedNow()) return;
  if (typeof pushFlowRuntimeOptionsToBackend === "function") {
    await pushFlowRuntimeOptionsToBackend();
  }
  STATE = await window.h3Studio.runUnfinished();
  renderAll(STATE);
}

async function runSingleSeg(name) {
  if (isRunLockedNow()) return;
  if (typeof pushFlowRuntimeOptionsToBackend === "function") {
    await pushFlowRuntimeOptionsToBackend();
  }
  STATE = await window.h3Studio.runSegments([name]);
  renderAll(STATE);
}

async function stopQueue() {
  STATE = await window.h3Studio.stopQueue();
  renderAll(STATE);
}

async function stopAllNow() {
  STATE = await window.h3Studio.stopAllNow();
  renderAll(STATE);
}

async function stopSingleSeg(segName, ev) {
  if (ev) ev.stopPropagation();
  if (!segName) return;
  STATE = await window.h3Studio.stopSegment(segName);
  renderAll(STATE);
}

async function recoverFromLog() {
  STATE = await window.h3Studio.recoverFromLog();
  renderAll(STATE);
}

async function resetDemoSegments() {
  if (isRunLockedNow()) return;
  STATE = await window.h3Studio.resetDemoSegments();
  renderAll(STATE);
}

async function toggleDemoMode() {
  if (!STATE) return;
  STATE = await window.h3Studio.updateSettings({ demo: !STATE.demo });
  renderAll(STATE);
}

async function toggleDemoSpeed() {
  if (!STATE) return;
  const next = STATE.demoSpeed === "normal" ? "fast" : "normal";
  STATE = await window.h3Studio.updateSettings({ demoSpeed: next });
  renderAll(STATE);
}

async function setAppTheme(theme, customToastMsg = "") {
  try {
    if (theme) localStorage.setItem("h3_theme", String(theme));
  } catch (_thErr) {
    // ignore storage error
  }
  STATE = await window.h3Studio.updateSettings({ theme });
  renderAll(STATE);
  showToast(customToastMsg || `已切换配色主题：${THEME_META[theme] || theme}`, "info");
}

async function cycleAppTheme() {
  const cur = STATE && THEME_META[STATE.theme] ? STATE.theme : "slate";
  const favList = getFavoriteThemes();
  if (favList.length > 0) {
    if (favList.length === 1 && favList[0] === cur) {
      showToast(`★ 当前仅收藏了「${THEME_META[cur]}」，可在设置页点亮更多小星星加入快捷切换`, "info");
      return;
    }
    const curFavIdx = favList.indexOf(cur);
    const nextFavIdx = curFavIdx >= 0 ? (curFavIdx + 1) % favList.length : 0;
    const next = favList[nextFavIdx];
    await setAppTheme(next, `★ 已切换收藏主题：${THEME_META[next] || next} (${nextFavIdx + 1}/${favList.length})`);
    return;
  }
  const idx = THEME_ORDER.indexOf(cur);
  const next = THEME_ORDER[(idx + 1) % THEME_ORDER.length];
  await setAppTheme(next);
}

function onFeedbackInputFocus() {
  // [26.11.08] 原来取的是不存在的 #previewVideo，顺播时一边打字一边自动切到下一段，问题会记到别的段上
  const v = document.getElementById("videoPlayer");
  if (v && !v.paused && VIDEO_PLAY_MODE === "sequence" && !REVIEW_STOP_MODE) {
    USER_WANTS_VIDEO_PLAYING = false;
    v.pause();
  }
}

function onFeedbackInputKeydown(ev) {
  if (!ev) return;
  ev.stopPropagation();
  if (ev.key === "Enter") {
    ev.preventDefault();
    saveFeedback();
  }
}

async function saveFeedback() {
  if (!SELECTED_SEG) return;
  const inp = document.getElementById("feedbackInput");
  const note = inp ? inp.value.trim() : "";
  if (!note) {
    showToast("请先输入该镜的修改问题，再点击存反馈", "warning");
    return;
  }
  STATE = await window.h3Studio.saveFeedback({
    name: SELECTED_SEG,
    note,
    version: SELECTED_VER_FILE,
    approved: false,
  });
  showToast(`已保存 ${SELECTED_SEG} 反馈问题`, "success");
  renderAll(STATE);
  // 让 P / 空格 / ↑↓ 快捷键在下一段继续可用，并自动跳到下一段审片
  if (inp) inp.blur();
  reviewAdvanceToNext();
}

async function toggleApproveCurrentSeg(autoNext = true) {
  if (!SELECTED_SEG || !STATE) return;
  const seg = (STATE.segments || []).find((s) => s.name === SELECTED_SEG);
  if (!seg) return;
  const nextApproved = !seg.approved;
  STATE = await window.h3Studio.saveFeedback({
    name: SELECTED_SEG,
    approved: nextApproved,
    clearNote: nextApproved,
  });
  showToast(
    nextApproved ? `✅ ${SELECTED_SEG} 已标记过审` : `已取消 ${SELECTED_SEG} 过审标记`,
    nextApproved ? "success" : "info"
  );
  renderAll(STATE);
  if (nextApproved && (autoNext || REVIEW_STOP_MODE)) {
    reviewAdvanceToNext();
  }
}

async function clearCurrentSegFeedback() {
  if (!SELECTED_SEG) return;
  STATE = await window.h3Studio.saveFeedback({
    name: SELECTED_SEG,
    clearNote: true,
    approved: false,
  });
  const inp = document.getElementById("feedbackInput");
  if (inp) inp.value = "";
  showToast(`已清除 ${SELECTED_SEG} 的反馈记录`, "info");
  renderAll(STATE);
}

async function removeSegFeedbackByName(segName) {
  if (!segName) return;
  STATE = await window.h3Studio.saveFeedback({
    name: segName,
    clearNote: true,
    approved: false,
  });
  showToast(`已移除 ${segName} 的反馈问题`, "info");
  renderAll(STATE);
}

async function refreshAllBalances() {
  const ic = document.getElementById("icRefreshAcc");
  if (ic) ic.classList.add("spin-anim");
  STATE = await window.h3Studio.refreshBalances();
  if (ic) ic.classList.remove("spin-anim");
  renderAll(STATE);
}

async function updateAccountMeta(masked, note, disabled) {
  LAST_ACC_HTML = "";
  STATE = await window.h3Studio.updateAccountMeta({ masked, note, disabled });
  renderAll(STATE);
}

function startInlineEditAccNote(no, masked, currentNote, ev) {
  if (ev) ev.stopPropagation();
  const wrap = document.getElementById(`accNoteWrap_${no}`);
  if (!wrap || wrap.querySelector("input")) return;
  const inp = document.createElement("input");
  inp.type = "text";
  inp.className = "acc-note-inline-input";
  inp.value = currentNote || "";
  let committed = false;
  const commit = async (save) => {
    if (committed) return;
    committed = true;
    const nextVal = inp.value.trim();
    if (save && nextVal && nextVal !== currentNote) {
      await updateAccountMeta(masked, nextVal, null);
    } else {
      LAST_ACC_HTML = "";
      if (STATE) renderAccountsPage(STATE);
    }
  };
  inp.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      e.preventDefault();
      commit(true);
    } else if (e.key === "Escape") {
      e.preventDefault();
      commit(false);
    }
  });
  inp.addEventListener("blur", () => commit(true));
  inp.addEventListener("click", (e) => e.stopPropagation());
  wrap.innerHTML = "";
  wrap.appendChild(inp);
  inp.focus();
  inp.select();
}

async function removeAccountKeyItem(masked, note, no) {
  if (!masked) return;
  openNonBlockingDialog({
    title: "移除账号 Key",
    subtitle: "移除后将不再参与并发调度",
    message: `确定要移除账号 #${no}（${note || masked}）吗？`,
    confirmText: "确认移除",
    danger: true,
    onConfirm: async () => {
      LAST_ACC_HTML = "";
      try { if (document.activeElement) document.activeElement.blur(); } catch (_) { typeof __swallow === "function" && __swallow("settings_and_presets_view.js:onConfirm", _); }
      STATE = await window.h3Studio.removeAccountKey({ masked });
      renderAll(STATE);
    },
  });
}

async function addNewKey() {
  const key = document.getElementById("newKeyInput").value.trim();
  const note = document.getElementById("newKeyNote").value.trim();
  if (!key) return;
  STATE = await window.h3Studio.addAccountKey({ key, note });
  document.getElementById("newKeyInput").value = "";
  document.getElementById("newKeyNote").value = "";
  renderAll(STATE);
}

async function exportApiKeys() {
  await window.h3Studio.exportAccountKeys();
}

let PRESET_EDIT_MODE = null; // null | "add" | "rename"
let PRESET_EDIT_TARGET_OLD_NAME = "";

async function changeConfigPreset() {
  INSPECTED_WF_SEG = "";
  AUTO_FOLLOW_SEG_WORKFLOW = false;
  const val = document.getElementById("cfgSelect").value;
  STATE = await window.h3Studio.updateSettings({ currentConfig: val });
  renderAll(STATE);
  renderSettingsPage(STATE, true);
}

async function openPresetEditor(mode = "rename", targetName = null, ev = null) {
  if (ev) {
    ev.preventDefault();
    ev.stopPropagation();
  }
  closeCustomSelectPopover();
  const selWrap = document.getElementById("cfgPresetSelectWrap");
  const editWrap = document.getElementById("cfgPresetEditWrap");
  const inp = document.getElementById("cfgPresetNameInput");
  if (!selWrap || !editWrap || !inp) return;

  const curName = targetName || document.getElementById("cfgSelect")?.value || STATE?.currentConfig?.name || "";
  if (mode === "rename" && targetName && targetName !== (STATE?.currentConfig?.name || "")) {
    STATE = await window.h3Studio.updateSettings({ currentConfig: targetName });
    renderAll(STATE);
  }

  PRESET_EDIT_MODE = mode;
  PRESET_EDIT_TARGET_OLD_NAME = curName;
  selWrap.style.display = "none";
  editWrap.style.display = "flex";

  if (mode === "add") {
    const existing = new Set((STATE && STATE.configNames) || []);
    let idx = existing.size + 1;
    let suggested = `自定义工作流 ${idx}`;
    while (existing.has(suggested)) {
      idx++;
      suggested = `自定义工作流 ${idx}`;
    }
    inp.placeholder = "输入新工作流预设名称...";
    inp.value = suggested;
  } else {
    inp.placeholder = "输入修改后的预设名称...";
    inp.value = curName;
  }

  setTimeout(() => {
    inp.focus();
    inp.select();
  }, 10);
}

function cancelPresetEditor() {
  PRESET_EDIT_MODE = null;
  PRESET_EDIT_TARGET_OLD_NAME = "";
  const selWrap = document.getElementById("cfgPresetSelectWrap");
  const editWrap = document.getElementById("cfgPresetEditWrap");
  if (selWrap) selWrap.style.display = "flex";
  if (editWrap) editWrap.style.display = "none";
}

function onPresetNameInputKeydown(ev) {
  if (ev.key === "Enter") {
    ev.preventDefault();
    commitPresetEditor();
  } else if (ev.key === "Escape") {
    ev.preventDefault();
    cancelPresetEditor();
  }
}

async function commitPresetEditor() {
  const inp = document.getElementById("cfgPresetNameInput");
  const newName = (inp ? inp.value : "").trim();
  const mode = PRESET_EDIT_MODE || "rename";
  const oldName = PRESET_EDIT_TARGET_OLD_NAME || document.getElementById("cfgSelect")?.value || "";
  if (!newName) {
    showToast("请输入工作流预设名称", "warning");
    if (inp) inp.focus();
    return;
  }
  cancelPresetEditor();
  await saveEngineSettings(false, {
    presetAction: mode,
    presetName: newName,
    oldPresetName: oldName,
  });
}

function deleteConfigPreset(targetName = null, ev = null) {
  if (ev) {
    ev.preventDefault();
    ev.stopPropagation();
  }
  closeCustomSelectPopover();
  const delName = targetName || document.getElementById("cfgSelect")?.value || STATE?.currentConfig?.name || "";
  if (!delName) return;
  const total = (STATE && Array.isArray(STATE.configNames)) ? STATE.configNames.length : 1;
  if (total <= 1) {
    showToast("至少需要保留 1 个工作流预设，无法删除", "warning");
    return;
  }
  openDeletePresetConfirmModal(delName);
}

function openDeletePresetConfirmModal(delName) {
  let modal = document.getElementById("deletePresetConfirmModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "deletePresetConfirmModal";
    modal.className = "modal-backdrop";
    modal.onclick = (e) => {
      if (e.target === modal) modal.style.display = "none";
    };
    document.body.appendChild(modal);
  }
  modal.innerHTML = `
    <div class="modal-card" style="width:440px;" onclick="event.stopPropagation()">
      <div class="modal-header">
        <div class="modal-title-group">
          <div class="modal-icon-badge" style="color:var(--red);border-color:rgba(248,113,113,0.45);background:rgba(248,113,113,0.14);">
            <svg class="svg-ic"><use href="#ic-trash"></use></svg>
          </div>
          <div>
            <h3 class="modal-title-text">确认删除工作流预设</h3>
            <div class="modal-sub-text">删除后该预设将从工作流配置列表中移除</div>
          </div>
        </div>
        <button type="button" class="modal-close-btn" onclick="document.getElementById('deletePresetConfirmModal').style.display='none'">✕</button>
      </div>
      <div class="modal-body" style="padding:16px 20px;font-size:13px;line-height:1.6;color:var(--text);">
        确定要删除工作流预设 <strong style="color:var(--red);font-size:14px;">「${escapeHtmlText(delName)}」</strong> 吗？
        <div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:rgba(248,113,113,0.08);border:1px solid rgba(248,113,113,0.25);font-size:11.5px;color:var(--muted);">
          ⚠️ 注意：删除预设不会影响您已生成的视频或 API 账号池，但该预设下的自定义节点参数将被移除。
        </div>
      </div>
      <div class="modal-footer" style="justify-content:flex-end;gap:10px;">
        <button type="button" class="btn" onclick="document.getElementById('deletePresetConfirmModal').style.display='none'">取消</button>
        <button type="button" class="btn btn-danger" style="background:var(--red);color:#fff;border-color:var(--red);font-weight:700;" onclick="confirmDeleteConfigPresetNow('${jsAttr(delName)}')">
          <svg class="svg-ic" style="width:13px;height:13px;"><use href="#ic-trash"></use></svg>
          <span>确认删除</span>
        </button>
      </div>
    </div>
  `;
  modal.style.display = "flex";
}

async function confirmDeleteConfigPresetNow(delName) {
  const modal = document.getElementById("deletePresetConfirmModal");
  if (modal) modal.style.display = "none";
  cancelPresetEditor();
  STATE = await window.h3Studio.updateSettings({
    presetAction: "delete",
    presetName: delName,
  });
  renderSettingsPage(STATE, true);
  renderAll(STATE);
}

let ADD_WF_MODAL_MODE = "rh"; // "rh" | "comfy"
let PENDING_COMFY_JSON_CONTENT = "";
let PENDING_COMFY_JSON_FILENAME = "";

function openAddWorkflowPresetModal(defaultMode = "rh") {
  closeCustomSelectPopover();
  cancelPresetEditor();
  ADD_WF_MODAL_MODE = defaultMode === "comfy" ? "comfy" : "rh";
  PENDING_COMFY_JSON_CONTENT = "";
  PENDING_COMFY_JSON_FILENAME = "";

  let modal = document.getElementById("addWorkflowPresetModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "addWorkflowPresetModal";
    modal.className = "modal-backdrop";
    modal.onclick = (e) => {
      if (e.target === modal) modal.style.display = "none";
    };
    document.body.appendChild(modal);
  }
  renderAddWorkflowPresetModalContent();
  modal.style.display = "flex";
  setTimeout(() => {
    const inp = document.getElementById("newWfPresetName");
    if (inp) {
      inp.focus();
      inp.select();
    }
  }, 20);
}

function switchAddWfModalMode(mode) {
  ADD_WF_MODAL_MODE = mode === "comfy" ? "comfy" : "rh";
  renderAddWorkflowPresetModalContent();
}

function renderAddWorkflowPresetModalContent() {
  const modal = document.getElementById("addWorkflowPresetModal");
  if (!modal) return;
  const existing = new Set((STATE && STATE.configNames) || []);
  let idx = existing.size + 1;
  const prefix = "工作流预设_";
  let suggested = `${prefix}${idx}`;
  while (existing.has(suggested)) {
    idx++;
    suggested = `${prefix}${idx}`;
  }
  const isComfy = ADD_WF_MODAL_MODE === "comfy";

  modal.innerHTML = `
    <div class="modal-card" style="width:560px;" onclick="event.stopPropagation()">
      <div class="modal-header">
        <div class="modal-title-group">
          <div class="modal-icon-badge" style="color:${isComfy ? "var(--purple-bright)" : "var(--green)"};border-color:${isComfy ? "rgba(167,139,250,0.45)" : "rgba(74,210,149,0.45)"};background:${isComfy ? "rgba(167,139,250,0.14)" : "rgba(74,210,149,0.14)"};">
            <svg class="svg-ic"><use href="#ic-plus"></use></svg>
          </div>
          <div>
            <h3 class="modal-title-text">新建 / 导入通用工作流预设</h3>
            <div class="modal-sub-text">工作流预设 RH 与 Colab 通用 · 跑片通道统一在「账号与算力池」切换</div>
          </div>
        </div>
        <button type="button" class="modal-close-btn" onclick="document.getElementById('addWorkflowPresetModal').style.display='none'">✕</button>
      </div>
      <div class="modal-body" style="display:flex;flex-direction:column;gap:12px;">
        <!-- 顶部模式切换 -->
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <button type="button" class="btn ${!isComfy ? "btn-primary" : ""}" style="justify-content:center;padding:8px 12px;font-weight:700;" onclick="switchAddWfModalMode('rh')">
            <span>🔢 按 Workflow ID 创建</span>
          </button>
          <button type="button" class="btn ${isComfy ? "btn-primary" : ""}" style="justify-content:center;padding:8px 12px;font-weight:700;${isComfy ? "background:linear-gradient(135deg,#6d28d9,#2563eb);border-color:#a78bfa;" : ""}" onclick="switchAddWfModalMode('comfy')">
            <span>📂 导入 ComfyUI API JSON</span>
          </button>
        </div>

        ${
          !isComfy
            ? `
          <div style="padding:10px 12px;border-radius:9px;background:color-mix(in srgb, var(--amber) 8%, var(--panel-2));border:1px solid color-mix(in srgb, var(--amber) 30%, var(--line-soft));font-size:12px;line-height:1.55;color:var(--text-soft);">
            💡 <strong>通过 ID 添加工作流</strong>：输入一个好辨认的<strong>工作流名称</strong>与 19 位 <strong>Workflow ID</strong>，创建后自动同步全部参考图、音频、提示词与采样节点（RH 与 Colab 均可使用）。
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            <div>
              <label style="font-size:12px;color:var(--muted);display:block;margin-bottom:4px;">工作流预设名称</label>
              <input type="text" id="newWfPresetName" class="input-box" value="${escapeAttr(suggested)}" placeholder="如: 干爽高清工作流" />
            </div>
            <div>
              <label style="font-size:12px;color:var(--muted);display:block;margin-bottom:4px;">Workflow ID</label>
              <input type="text" id="newWfWorkflowId" class="input-box" value="2112081804660781057" placeholder="粘贴 19 位数字 Workflow ID" />
            </div>
          </div>
        `
            : `
          <div style="padding:10px 12px;border-radius:9px;background:color-mix(in srgb, var(--violet) 10%, var(--panel-2));border:1px solid color-mix(in srgb, var(--violet) 35%, var(--line-soft));font-size:12px;line-height:1.55;color:var(--text-soft);">
            💡 <strong>导入 ComfyUI API 格式 JSON</strong>：<br/>
            1. 在 ComfyUI 设置中开启 <strong>「Enable Dev mode Options」</strong>；<br/>
            2. 点击 <strong>「Save (API Format)」</strong> 导出 <code>.json</code> 文件并在下方选入，系统会自动识别全部节点！
          </div>
          <div>
            <input type="file" id="modalComfyJsonFile" accept=".json,application/json" style="display:none;" onchange="onModalSelectComfyJsonFile(this)" />
            <div onclick="document.getElementById('modalComfyJsonFile').click()"
                 style="padding:14px;border-radius:10px;border:1.5px dashed var(--violet);background:color-mix(in srgb, var(--violet) 8%, var(--panel));cursor:pointer;text-align:center;transition:border-color 0.16s ease, background-color 0.16s ease, transform 0.16s ease;">
              <div style="font-size:13px;font-weight:700;color:var(--purple-bright);margin-bottom:4px;" id="modalComfyJsonFileLabel">
                📂 点击此处选择 ComfyUI 导出的 API 格式 (.json) 文件
              </div>
              <div style="font-size:11.5px;color:var(--muted);">选择后将自动提取文件名作为工作流名称，并自动解析全部节点 ID</div>
            </div>
          </div>
          <div>
            <label style="font-size:12px;color:var(--muted);display:block;margin-bottom:4px;">工作流预设名称</label>
            <input type="text" id="newWfPresetName" class="input-box" value="${escapeAttr(suggested)}" placeholder="如: 干爽去BGM终极版" />
          </div>
        `
        }
      </div>
      <div class="modal-footer" style="justify-content:flex-end;gap:10px;">
        <button type="button" class="btn" onclick="document.getElementById('addWorkflowPresetModal').style.display='none'">取消</button>
        <button type="button" class="btn btn-primary" style="font-weight:700;" onclick="submitAddWorkflowPresetModal()">
          <svg class="svg-ic" style="width:13px;height:13px;"><use href="#ic-check"></use></svg>
          <span>${isComfy ? "导入 JSON 并创建工作流" : "创建工作流并同步节点"}</span>
        </button>
      </div>
    </div>
  `;
}

async function onModalSelectComfyJsonFile(inputEl) {
  const file = inputEl.files && inputEl.files[0];
  if (!file) return;
  try {
    const txt = await file.text();
    const parsed = JSON.parse(txt.replace(/^\uFEFF/, ""));
    if (Array.isArray(parsed.nodes) && Array.isArray(parsed.links)) {
      showToast("这是 ComfyUI 普通画布格式！请在 ComfyUI 开启 Dev Mode 后点击「Save (API Format)」导出 API 格式 JSON", "error");
      inputEl.value = "";
      return;
    }
    PENDING_COMFY_JSON_CONTENT = txt;
    PENDING_COMFY_JSON_FILENAME = file.name;
    const lbl = document.getElementById("modalComfyJsonFileLabel");
    if (lbl) {
      lbl.textContent = `✅ 已载入：${file.name} (${Math.round(txt.length / 1024)} KB)`;
      lbl.style.color = "var(--green)";
    }
    const nameInp = document.getElementById("newWfPresetName");
    if (nameInp) {
      const stem = file.name.replace(/\.json$/i, "").slice(0, 28);
      if (stem) nameInp.value = stem;
    }
  } catch (err) {
    showToast("读取 JSON 文件失败，请确认文件是合法的 JSON: " + (err.message || err), "error");
  }
}

async function submitAddWorkflowPresetModal() {
  const nameInp = document.getElementById("newWfPresetName");
  const newName = (nameInp ? nameInp.value : "").trim();
  if (!newName) {
    showToast("请输入新工作流预设名称", "warning");
    if (nameInp) nameInp.focus();
    return;
  }

  if (ADD_WF_MODAL_MODE === "comfy") {
    if (!PENDING_COMFY_JSON_CONTENT) {
      showToast("请先点击选择 ComfyUI 导出的 API 格式 (.json) 文件", "warning");
      return;
    }
    const modal = document.getElementById("addWorkflowPresetModal");
    if (modal) modal.style.display = "none";
    try {
      STATE = await window.h3Studio.updateSettings({
        presetAction: "add",
        presetName: newName,
        baseUrl: "https://www.runninghub.ai",
        maxParallel: 5,
        perKey: 3,
        pollSeconds: 5,
        comfyJsonFileName: PENDING_COMFY_JSON_FILENAME || `${newName}.json`,
        comfyJsonContent: PENDING_COMFY_JSON_CONTENT,
      });
      renderSettingsPage(STATE, true);
      renderAll(STATE);
    } catch (err) {
      showToast("导入 ComfyUI 工作流失败: " + (err.message || err), "error");
    }
  } else {
    const wfId = (document.getElementById("newWfWorkflowId")?.value || "").trim();
    if (!wfId) {
      showToast("请填写 RunningHub Workflow ID", "warning");
      return;
    }
    const modal = document.getElementById("addWorkflowPresetModal");
    if (modal) modal.style.display = "none";
    try {
      STATE = await window.h3Studio.updateSettings({
        presetAction: "add",
        presetName: newName,
        baseUrl: "https://www.runninghub.ai",
        workflowId: wfId,
        autoSyncCloudNodes: true,
      });
      renderSettingsPage(STATE, true);
      renderAll(STATE);
    } catch (err) {
      showToast("创建工作流预设失败: " + (err.message || err), "error");
    }
  }
}

function triggerQuickImportComfyJson() {
  const inp = document.getElementById("comfyJsonQuickInput");
  if (inp) {
    inp.value = "";
    inp.click();
  }
}

async function onQuickImportComfyJsonFile(inputEl) {
  const file = inputEl.files && inputEl.files[0];
  inputEl.value = "";
  if (!file) return;
  try {
    const txt = await file.text();
    const parsed = JSON.parse(txt.replace(/^\uFEFF/, ""));
    if (Array.isArray(parsed.nodes) && Array.isArray(parsed.links)) {
      showToast("这是 ComfyUI 普通画布格式！请在 ComfyUI 设置开启 Dev Mode 后点击「Save (API Format)」导出 API 格式 JSON", "error");
      return;
    }
    STATE = await window.h3Studio.updateSettings({
      comfyJsonFileName: file.name,
      comfyJsonContent: txt,
    });
    renderSettingsPage(STATE, true);
    renderAll(STATE);
  } catch (err) {
    showToast("导入 ComfyUI API JSON 失败: " + (err.message || err), "error");
  }
}

async function saveEngineSettings(isQuickPreset = false, presetActionPatch = null) {
  const nodeAudEl = document.getElementById("cfgNodeAudio");
  const baseUrlEl = document.getElementById("cfgBaseUrl");
  const presetVal = document.getElementById("cfgQualityPreset")?.value || "high";
  let activePresetPatch = presetActionPatch;
  if (!activePresetPatch && PRESET_EDIT_MODE) {
    const inp = document.getElementById("cfgPresetNameInput");
    const pendingName = (inp ? inp.value : "").trim();
    if (pendingName) {
      activePresetPatch = {
        presetAction: PRESET_EDIT_MODE,
        presetName: pendingName,
        oldPresetName: PRESET_EDIT_TARGET_OLD_NAME,
      };
    }
    cancelPresetEditor();
  }
  const blendRaw = document.getElementById("cfgUpscaleBlend")?.value;
  const patch = {
    ...(activePresetPatch || {}),
    baseUrl: baseUrlEl ? baseUrlEl.value.trim() : undefined,
    workflowId: document.getElementById("cfgWorkflowId").value,
    nodeAudio: nodeAudEl ? nodeAudEl.value : undefined,
    maxParallel: parseInt(document.getElementById("cfgMaxParallel").value || "5", 10),
    perKey: parseInt(document.getElementById("cfgPerKey").value || "3", 10),
    pollSeconds: parseInt(document.getElementById("cfgPollSec").value || "20", 10),
    timeoutMin: parseInt(document.getElementById("cfgTimeoutMin").value || "45", 10),
    qualityPreset: presetVal,
    megapixels: parseFloat(document.getElementById("cfgMegapixels")?.value || "0.8"),
    steps: parseInt(document.getElementById("cfgSteps")?.value || "8", 10),
    transitionStep: parseInt(document.getElementById("cfgTransitionStep")?.value || "3", 10),
    lowresScale: parseFloat(document.getElementById("cfgLowresScale")?.value || "0.6"),
    upscaleBlend: blendRaw !== undefined && String(blendRaw).trim() !== "" ? parseFloat(blendRaw) : "",
    shift: parseFloat(document.getElementById("cfgShift")?.value || "5"),
    frameRate: parseInt(document.getElementById("cfgFrameRate")?.value || "24", 10),
    crf: parseInt(document.getElementById("cfgCrf")?.value || "19", 10),
    aspectValue: document.getElementById("cfgAspectValue")?.value || "9:16 (Vertical)",
    nodeImages: document.getElementById("cfgNodeImages")?.value || "",
    nodePrompt: document.getElementById("cfgNodePrompt")?.value || "",
    nodeDuration: document.getElementById("cfgNodeDuration")?.value || "",
    nodeAspect: document.getElementById("cfgNodeAspect")?.value || "",
    nodeSeed: document.getElementById("cfgNodeSeed")?.value || "",
    nodeSteps: document.getElementById("cfgNodeSteps")?.value || "",
    nodeSampler: (document.getElementById("cfgWorkflowId")?.value === "2112081804660781057" && document.getElementById("cfgNodeSampler")?.value === "267") ? "397" : (document.getElementById("cfgNodeSampler")?.value || ""),
    nodeVideoCombine: document.getElementById("cfgNodeVideoCombine")?.value || "",
    customNodeFields: CUSTOM_NODE_FIELDS_CACHE.filter((it) => it && String(it.nodeId || "").trim() && String(it.fieldName || "").trim()),
  };
  STATE = await window.h3Studio.updateSettings(patch);
  if (!activePresetPatch) {
    const presetNameMap = {
      auto: "🤖 智能自动档 (按时长+剧情智能切档)",
      eco: "⚡ 省币极速档 (~95-115币/12s)",
      balanced: "⚖️ 均衡推荐档 (~135-155币/12s)",
      high: "💎 原版高画质档 (~195-240币/12s)",
      custom: "🛠️ 自定义工作流细节档",
    };
    showToast(
      isQuickPreset
        ? `已切换并保存为「${presetNameMap[presetVal] || presetVal}」`
        : "已保存全部工作流参数与并发配置",
      "success"
    );
  }
  renderSettingsPage(STATE, true);
  renderAll(STATE);
}

async function toggleWindowTopmost() {
  IS_TOPMOST = !IS_TOPMOST;
  await window.h3Studio.setWindowTopmost(IS_TOPMOST);
  const btn = document.getElementById("btnTopmost");
  if (btn) {
    btn.classList.toggle("btn-primary", IS_TOPMOST);
    btn.querySelector("span").textContent = IS_TOPMOST ? "窗口置顶: 已开启" : "窗口置顶: 关闭";
  }
}

async function openOutputFolder() {
  await window.h3Studio.openOutputFolder();
}

function toggleSidebar() {
  const grid = document.getElementById("h3LayoutGrid");
  const btnExpand = document.getElementById("btnExpandSidebar");
  const collapsed = grid.classList.toggle("sidebar-collapsed");
  if (btnExpand) btnExpand.style.display = collapsed ? "inline-flex" : "none";
}

function restoreHiddenProject(fileName) {
  const s = getHiddenProjectsSet();
  s.delete(fileName);
  saveHiddenProjectsSet(s);
  openRestoreProjectsModal();
  if (STATE) renderAll(STATE);
  showToast(`已恢复显示剧目：${fileName.replace(/_提示词\.md$/, "")}`, "success");
}

function restoreAllHiddenProjects() {
  saveHiddenProjectsSet(new Set());
  document.getElementById("restoreProjModal").style.display = "none";
  if (STATE) renderAll(STATE);
  showToast("已恢复显示全部隐藏剧目", "success");
}

function openRestoreProjectsModal() {
  const modal = document.getElementById("restoreProjModal");
  const body = document.getElementById("restoreProjBody");
  if (!modal || !body) return;
  const hidden = [...getHiddenProjectsSet()];
  modal.style.display = "flex";
  if (hidden.length === 0) {
    body.innerHTML = `<div style="padding:18px;text-align:center;color:var(--muted);font-size:12.5px;">当前没有已隐藏的剧目</div>`;
    return;
  }
  body.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
      <span style="font-size:12px;color:var(--muted);">共隐藏了 ${hidden.length} 部剧目</span>
      <button class="btn btn-primary" style="padding:4px 10px;font-size:11.5px;" onclick="restoreAllHiddenProjects()">全部恢复显示</button>
    </div>
    ${hidden
      .map((fn) => {
        const safeFn = fn.replace(/'/g, "\\'");
        return `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 11px;border-radius:8px;background:var(--panel-2);border:1px solid var(--line-soft);">
          <span style="font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeAttr(fn.replace(/_提示词\.md$/, ""))}</span>
          <button class="btn" style="padding:3px 9px;font-size:11px;" onclick="restoreHiddenProject('${safeFn}')">恢复</button>
        </div>`;
      })
      .join("")}
  `;
}

async function openDiagnosticsModal() {
  const modal = document.getElementById("diagModal");
  const body = document.getElementById("diagBody");
  modal.style.display = "flex";
  body.innerHTML = `<div style="padding:20px;text-align:center;color:var(--muted);">正在执行 7 项底层安全与功能自检...</div>`;
  const res = (await window.h3Studio.runDiagnostics()) || {};
  if (!Array.isArray(res.steps)) res.steps = [];
  const diagPass = res.steps.filter((x) => x && x.ok).length;
  const diagAll = res.steps.length;
  const diagOk = diagAll > 0 && diagPass === diagAll;
  const diagColor = diagOk ? "var(--green)" : "var(--red)";
  body.innerHTML = `
    <div style="padding:12px 14px;border-radius:10px;background:color-mix(in srgb, ${diagColor} 14%, transparent);border:1px solid color-mix(in srgb, ${diagColor} 38%, transparent);display:flex;justify-content:space-between;align-items:center;">
      <strong style="color:${diagColor};font-size:13.5px;">${diagAll === 0 ? "自检没有返回结果" : diagOk ? `✓ 全部 ${diagAll} 项检测通过` : `✕ ${diagAll - diagPass} 项异常（${diagPass}/${diagAll} 通过）`}</strong>
      <span style="font-size:11.5px;color:var(--muted);font-family:'JetBrains Mono',monospace;">${res.timestamp}</span>
    </div>
    ${res.steps
      .map(
        (s) => `
      <div style="padding:11px 14px;border-radius:9px;background:var(--panel-2);border:1px solid var(--line-soft);display:flex;flex-direction:column;gap:4px;">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <strong style="font-size:13px;">${escapeAttr(s.name)}</strong>
          <span class="status-badge ${s.ok ? "st-done" : "st-fail"}">${s.ok ? "正常通过" : "异常"}</span>
        </div>
        <div style="font-size:11.5px;color:var(--muted);font-family:'JetBrains Mono',monospace;">${escapeAttr(s.detail)}</div>
      </div>
    `
      )
      .join("")}
  `;
}

let LIGHTBOX_GALLERY = [];
let LIGHTBOX_IDX = 0;

function setupExternalDropZone() {
  let dragDepth = 0;
  const overlay = document.getElementById("globalDropOverlay");
  const sideZone = document.getElementById("sidebarDropZone");

  const clearDropOverlay = () => {
    dragDepth = 0;
    window.__IS_INTERNAL_VIDEO_DRAGGING = false;
    if (overlay) overlay.classList.remove("active");
    if (sideZone) sideZone.classList.remove("drag-over");
  };

  if (overlay) {
    overlay.addEventListener("click", clearDropOverlay);
  }
  window.addEventListener("blur", clearDropOverlay);
  window.addEventListener("mouseup", clearDropOverlay);
  window.addEventListener("dragend", clearDropOverlay);

  const hasFiles = (e) => {
    if (window.__IS_INTERNAL_VIDEO_DRAGGING) return false;
    const dt = e.dataTransfer;
    return dt && dt.types && Array.from(dt.types).includes("Files");
  };

  window.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    if (overlay) overlay.classList.add("active");
    if (sideZone) sideZone.classList.add("drag-over");
  });

  window.addEventListener("dragover", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  });

  window.addEventListener("dragleave", (e) => {
    if (!hasFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      if (overlay) overlay.classList.remove("active");
      if (sideZone) sideZone.classList.remove("drag-over");
    }
  });

  window.addEventListener("drop", async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    if (overlay) overlay.classList.remove("active");
    if (sideZone) sideZone.classList.remove("drag-over");

    const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    if (!files.length) return;

    // 优先选取 .md / .txt 文件，或者整个文件夹
    let targetFile =
      files.find((f) => /\.(md|txt)$/i.test(f.name || "")) || files[0];
    let filePath = "";
    try {
      if (window.h3Studio.getDroppedFilePath) {
        filePath = window.h3Studio.getDroppedFilePath(targetFile) || "";
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("settings_and_presets_view.js:setupExternalDropZone", _swallowErr); }
    if (!filePath && targetFile.path) {
      filePath = targetFile.path;
    }

    let content = "";
    if (/\.(md|txt)$/i.test(targetFile.name || "")) {
      try {
        content = await targetFile.text();
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("settings_and_presets_view.js:setupExternalDropZone", _swallowErr); }
    }

    const res = await window.h3Studio.loadExternalDrop({
      filePath,
      fileName: targetFile.name || "",
      content,
    });
    if (res && res.state) {
      SELECTED_SEG = null;
      STATE = res.state;
      renderAll(STATE);
      if (res.ok) {
        const h3Btn = document.querySelector('.nav-tab[data-tab="h3"]');
        if (h3Btn && !h3Btn.classList.contains("active")) {
          switchTab("h3", h3Btn);
        }
      }
    }
  });
}

// ============================================================================
// 独立代理设置（HTTP / HTTPS / SOCKS5 固定端口，不跟随系统代理）
// ============================================================================
let LAST_PROXY_RENDER_SIG = "";

function readNetworkProxyForm() {
  const sw = document.getElementById("cfgProxyEnabledSwitch");
  const typeEl = document.getElementById("cfgProxyType");
  const hostEl = document.getElementById("cfgProxyHost");
  const portEl = document.getElementById("cfgProxyPort");
  return {
    enabled: Boolean(sw && sw.classList.contains("on")),
    type: (typeEl && typeEl.value) || "socks5",
    host: ((hostEl && hostEl.value) || "127.0.0.1").trim() || "127.0.0.1",
    port: Math.max(1, Math.min(65535, Math.round(Number(portEl && portEl.value) || 7890))),
  };
}

function updateProxyBadgeUI(cfg) {
  const badge = document.getElementById("cfgProxyActiveBadge");
  if (!badge) return;
  if (cfg && cfg.enabled) {
    badge.textContent = `已启用 · ${String(cfg.type || "socks5").toUpperCase()} ${cfg.host || "127.0.0.1"}:${cfg.port || 7890}`;
    badge.style.color = "var(--green)";
    badge.style.borderColor = "color-mix(in srgb, var(--green) 42%, transparent)";
    badge.style.background = "color-mix(in srgb, var(--green) 14%, var(--panel-2))";
  } else {
    badge.textContent = "直连模式";
    badge.style.color = "var(--muted)";
    badge.style.borderColor = "var(--line-soft)";
    badge.style.background = "var(--panel-2)";
  }
}

function renderNetworkProxySettings(st, forceSync = false) {
  const np = (st && st.networkProxy) || { enabled: false, type: "socks5", host: "127.0.0.1", port: 7890 };
  const sig = `${np.enabled ? 1 : 0}|${np.type}|${np.host}|${np.port}`;
  updateProxyBadgeUI(np);
  if (!forceSync && sig === LAST_PROXY_RENDER_SIG) return;
  LAST_PROXY_RENDER_SIG = sig;

  const sw = document.getElementById("cfgProxyEnabledSwitch");
  if (sw) {
    sw.classList.toggle("on", Boolean(np.enabled));
    sw.setAttribute("aria-checked", np.enabled ? "true" : "false");
  }
  const typeEl = document.getElementById("cfgProxyType");
  if (typeEl && (forceSync || document.activeElement !== typeEl)) {
    typeEl.value = np.type || "socks5";
  }
  const hostEl = document.getElementById("cfgProxyHost");
  if (hostEl && (forceSync || document.activeElement !== hostEl)) {
    hostEl.value = np.host || "127.0.0.1";
  }
  const portEl = document.getElementById("cfgProxyPort");
  if (portEl && (forceSync || document.activeElement !== portEl)) {
    portEl.value = String(np.port || 7890);
  }
}

function toggleCustomProxySwitch() {
  const sw = document.getElementById("cfgProxyEnabledSwitch");
  if (!sw) return;
  const next = !sw.classList.contains("on");
  sw.classList.toggle("on", next);
  sw.setAttribute("aria-checked", next ? "true" : "false");
  updateProxyBadgeUI(readNetworkProxyForm());
}

async function saveNetworkProxySettings() {
  const payload = readNetworkProxyForm();
  const btn = document.getElementById("btnSaveNetworkProxy");
  const statusEl = document.getElementById("cfgProxyTestStatus");
  if (btn) btn.disabled = true;
  try {
    STATE = await window.h3Studio.saveNetworkProxy(payload);
    LAST_PROXY_RENDER_SIG = "";
    renderNetworkProxySettings(STATE, true);
    if (statusEl) {
      statusEl.style.color = payload.enabled ? "var(--green)" : "var(--muted)";
      statusEl.textContent = payload.enabled
        ? `✅ 已保存并生效（${payload.type.toUpperCase()}://${payload.host}:${payload.port}）`
        : "已保存（已关闭代理，恢复直连）";
    }
  } catch (err) {
    if (typeof showToast === "function") {
      showToast(`保存代理配置失败：${err && err.message ? err.message : err}`, "error");
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function testNetworkProxySettings() {
  const payload = readNetworkProxyForm();
  const btn = document.getElementById("btnTestNetworkProxy");
  const statusEl = document.getElementById("cfgProxyTestStatus");
  if (btn) btn.disabled = true;
  if (statusEl) {
    statusEl.style.color = "var(--blue)";
    statusEl.textContent = `⏳ 正在通过 ${payload.type.toUpperCase()}://${payload.host}:${payload.port} 测试连接 RunningHub...`;
  }
  try {
    const res = await window.h3Studio.testNetworkProxy(payload);
    if (res && res.ok) {
      if (statusEl) {
        statusEl.style.color = "var(--green)";
        statusEl.textContent = `✅ ${res.detail || "代理连通正常"}`;
      }
      if (typeof showToast === "function") showToast(res.detail || "代理连通正常", "success");
    } else {
      const msg = (res && (res.error || res.detail)) || "代理连接失败，请核对类型与端口";
      if (statusEl) {
        statusEl.style.color = "var(--red)";
        statusEl.textContent = `❌ ${msg}`;
      }
      if (typeof showToast === "function") showToast(msg, "error");
    }
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    if (statusEl) {
      statusEl.style.color = "var(--red)";
      statusEl.textContent = `❌ 测试失败：${msg}`;
    }
  } finally {
    if (btn) btn.disabled = false;
  }
}


