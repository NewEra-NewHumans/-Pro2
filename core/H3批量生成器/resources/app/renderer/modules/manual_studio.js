(function initManualStudioModule() {
  const AUDIO_EXT_RE = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;
  const IMAGE_EXT_RE = /\.(png|jpg|jpeg|webp|bmp)$/i;

  const ENGINE_OPTIONS = [
    { value: "flow", label: "Flow", desc: "视频 / 生图", modes: ["video", "image"] },
    { value: "dreamina", label: "Dreamina", desc: "Seedance 2.5 视频 / Seedream 5.5 生图", modes: ["image", "video"] },
    { value: "higgsfield", label: "Higgsfield", desc: "Higgsfield 助手（视频 / 生图）", modes: ["video", "image"] },
    { value: "colab", label: "Colab", desc: "云端 GPU 节点", modes: ["video"] },
    { value: "rh_api", label: "RH API", desc: "API 密钥直连", modes: ["video"] },
    { value: "rh_web", label: "RH 网页", desc: "网页账号池", modes: ["video"] },
    { value: "rh_enhanced", label: "RH-Enhanced", desc: "每日福利加速", modes: ["video"] },
    { value: "grok", label: "Grok", desc: "Grok 生图", modes: ["image"] },
    { value: "gpt", label: "GPT", desc: "GPT 生图", modes: ["image"] },
  ];

  function getEngineIconSvg(engine, size = 16) {
    if (window.EngineIcons && typeof window.EngineIcons.getSvg === "function") {
      return window.EngineIcons.getSvg(engine, { size, className: "ms-icon ms-brand-logo" });
    }
    return `<svg class="ms-icon ms-brand-logo" style="width:${size}px;height:${size}px;" viewBox="0 0 24 24" fill="none"><rect x="2" y="2" width="20" height="20" rx="6" stroke="currentColor" stroke-width="2"/></svg>`;
  }

  const FLOW_VIDEO_MODELS = [
    "Omni 1.2 Flash",
    "Omni 1.1 Flash",
    "Veo 3.1 - Fast (Ultra 免费无限)",
    "Veo 3.1 - Lite (Ultra 免费无限)",
    "Veo 3.1 - Fast",
    "Veo 3.1 - Lite",
    "Veo 3.1 - Quality",
  ];

  const FLOW_IMAGE_MODELS = ["Nano Banana 2", "Nano Banana Pro", "Imagen 4"];
  const DREAMINA_VIDEO_MODELS = [
    "Dreamina Seedance 2.5",
    "Dreamina Seedance 2.5 Flash",
    "Dreamina Seedance 2.5 Draft",
    "Dreamina Seedance 2.0 Mini",
  ];
  const DREAMINA_IMAGE_MODELS = ["Seedream 5.5", "Seedream 4.5", "Seedream 4.0"];

  const state = {
    mode: "video", // 'video' | 'image'
    engine: "flow", // 'flow' | 'colab' | 'rh_api' | 'rh_web'
    prompt: "",
    images: [], // string[] (absolute file paths)
    audioPath: "",
    params: {
      model: "Omni 1.2 Flash",
      aspect: "9:16",
      duration: 8,
      resolution: "720p",
      quality: "quality",
      refMode: "ingredients",
      unlimitedMode: false,
      generateAudio: true,
      workflowName: "",
      workflowId: "",
      seed: "",
    },
    serverState: {
      tasks: [],
      workflows: [],
      outputRoot: "",
      todayDir: "",
      accountStatus: {},
      historyDates: [],
    },
    historyCollapsed: false,
    selectedHistoryDate: "",
    dateHistoryTasks: [],
    initialized: false,
    submitting: false,
    dirtyWhileHidden: false,
  };

  function isFormViewVisible() {
    const tab = document.getElementById("tab-storyboard");
    if (!tab || !tab.classList.contains("active")) return false;
    const formWrap = document.getElementById("fsFormView");
    if (formWrap && formWrap.classList.contains("is-hidden")) return false;
    return true;
  }

  function flushIfDirty() {
    if (!state.dirtyWhileHidden) return;
    state.dirtyWhileHidden = false;
    renderStageHeader();
    renderHistorySidebar();
    renderResultStream();
  }

  function findTaskById(id) {
    return (
      (state.dateHistoryTasks || []).find((x) => x.id === id) ||
      (state.serverState.tasks || []).find((x) => x.id === id) ||
      null
    );
  }

  function escHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function toFileUrl(absPath) {
    if (!absPath) return "";
    const normalized = String(absPath).replace(/\\/g, "/");
    const rawUrl = normalized.startsWith("/") ? `file://${normalized}` : `file:///${normalized}`;
    return encodeURI(rawUrl).replace(/#/g, "%23").replace(/\?/g, "%3F");
  }

  function baseName(absPath) {
    const parts = String(absPath || "").split(/[\\/]/);
    return parts[parts.length - 1] || absPath;
  }

  function formatTime(ts) {
    if (!ts) return "";
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(
      d.getSeconds()
    ).padStart(2, "0")}`;
  }

  function toast(msg, type = "info") {
    if (typeof window.showToast === "function") {
      window.showToast(msg, type);
    }
  }

  function getMaxRefImages() {
    if (state.engine === "gpt") return 4;
    if (state.engine === "grok") return 4;
    if (state.engine === "flow") {
      if (state.mode === "video" && state.params.refMode === "frames") return 2;
      if (state.mode === "video" && /veo/i.test(state.params.model || "")) return 3;
      return 10;
    }
    if (state.engine === "dreamina") {
      if (state.mode === "video") {
        const drmRef = state.params.dreaminaRefMode || "omni_ref";
        if (drmRef === "first_frame") return 1;
        if (drmRef === "first_last_frame") return 2;
        return 60;
      }
      return 14;
    }
    // MiniMax H3 (RH-Enhanced / RH 网页 / RH API / Colab ComfyUI ref_image_0~8)
    return 9;
  }

  function addMediaPaths(paths) {
    if (!Array.isArray(paths) || paths.length === 0) return;
    const maxImgs = getMaxRefImages();
    let addedImg = 0;
    let addedAudio = 0;
    for (const raw of paths) {
      const p = String(raw || "").trim();
      if (!p) continue;
      if (AUDIO_EXT_RE.test(p)) {
        state.audioPath = p;
        addedAudio++;
      } else if (IMAGE_EXT_RE.test(p)) {
        if (!state.images.includes(p)) {
          if (maxImgs <= 0) {
            toast("当前引擎为纯文字生图，不支持挂载参考图", "warning");
            break;
          }
          if (state.images.length >= maxImgs) {
            toast(`当前引擎/模式最多支持同时挂载 ${maxImgs} 张参考图`, "warning");
            break;
          }
          state.images.push(p);
          addedImg++;
        }
      } else {
        toast(`暂不支持的文件类型：${baseName(p)}`, "warning");
      }
    }
    if (addedImg > 0 || addedAudio > 0) {
      renderComposerMedia();
      renderDynamicParams();
    }
  }

  function setMode(nextMode) {
    state.mode = nextMode === "image" ? "image" : "video";
    const engineMeta = ENGINE_OPTIONS.find((e) => e.value === state.engine);
    if (!engineMeta || !engineMeta.modes.includes(state.mode)) {
      state.engine = "flow";
    }
    if (state.engine === "flow") {
      state.params.model = state.mode === "image" ? FLOW_IMAGE_MODELS[0] : FLOW_VIDEO_MODELS[0];
    }
    renderStageHeader();
    renderComposerMedia();
    renderDynamicParams();
  }

  function setEngine(nextEngine) {
    state.engine = nextEngine;
    if (nextEngine === "flow") {
      const list = state.mode === "image" ? FLOW_IMAGE_MODELS : FLOW_VIDEO_MODELS;
      if (!list.includes(state.params.model)) state.params.model = list[0];
    }
    renderComposerMedia();
    renderDynamicParams();
  }

  function getDurationRange() {
    if (state.engine === "colab") return { min: 1, max: 30 };
    if (state.engine === "rh_api" || state.engine === "rh_web") return { min: 1, max: 18 };
    if (state.engine === "rh_enhanced") return { min: 5, max: 15 };
    if (state.engine === "flow" && /veo/i.test(state.params.model || "")) return { min: 4, max: 8 };
    return { min: 1, max: 30 };
  }

  function clampDuration(val) {
    const { min, max } = getDurationRange();
    const num = Math.round(Number(val));
    if (!Number.isFinite(num) || num <= 0) return Math.min(max, Math.max(min, 8));
    return Math.min(max, Math.max(min, num));
  }

  function renderStageHeader() {
    const btnVid = document.getElementById("msModeVideoBtn");
    const btnImg = document.getElementById("msModeImageBtn");
    if (btnVid && btnImg) {
      btnVid.classList.toggle("active", state.mode === "video");
      btnImg.classList.toggle("active", state.mode === "image");
    }
    const mini = document.getElementById("msEngineIdleMini");
    if (mini) {
      const acc = state.serverState.accountStatus || {};
      const info = acc[state.engine] || { idle: 0, total: 0 };
      const isIdle = (info.idle || 0) > 0;
      mini.innerHTML = `<span class="ms-idle-dot ${isIdle ? "is-idle" : "is-busy"}"></span><span>${
        isIdle ? `${info.idle} 空闲` : "繁忙将排队"
      }</span>`;
    }
  }

  function renderComposerMedia() {
    const listEl = document.getElementById("msAttachedMedia");
    const warnEl = document.getElementById("msAudioHint");
    const countEl = document.getElementById("msMediaCountBadge");
    const maxImgs = getMaxRefImages();
    if (countEl) {
      countEl.textContent =
        maxImgs > 0
          ? `${state.images.length}/${maxImgs}${state.audioPath ? " +音" : ""}`
          : state.audioPath
          ? "+音"
          : "纯文字";
    }
    if (!listEl) return;

    const chips = [];
    const showFirstLastLabels =
      state.mode === "video" &&
      (state.params.refMode === "frames" ||
        (state.engine === "dreamina" &&
          (state.params.dreaminaRefMode === "first_last_frame" || state.params.dreaminaRefMode === "first_frame")));
    state.images.forEach((imgPath, idx) => {
      const roleLabel = showFirstLastLabels
        ? idx === 0
          ? "首帧"
          : idx === 1
          ? "尾帧"
          : `参考${idx + 1}`
        : "";
      chips.push(`
        <div class="ms-media-chip" title="${escHtml(imgPath)}">
          <img src="${toFileUrl(imgPath)}" alt="${escHtml(roleLabel || "参考图")}" />
          ${roleLabel ? `<span class="ms-media-role">${roleLabel}</span>` : ""}
          <button type="button" class="ms-media-remove" onclick="window.ManualStudio.removeImage(${idx})" title="移除">×</button>
        </div>
      `);
    });

    if (state.audioPath) {
      const ignored = state.engine === "flow";
      chips.push(`
        <div class="ms-audio-chip ${ignored ? "is-dimmed" : ""}" title="${escHtml(state.audioPath)}">
          <span>🎵 ${escHtml(baseName(state.audioPath))}</span>
          <button type="button" class="ms-media-remove" onclick="window.ManualStudio.removeAudio()" title="移除音频">×</button>
        </div>
      `);
    }

    listEl.innerHTML = chips.join("");
    listEl.style.display = chips.length > 0 ? "flex" : "none";

    if (warnEl) {
      if (maxImgs > 0 && state.images.length > maxImgs) {
        warnEl.textContent = `当前模式最多支持 ${maxImgs} 张参考图，提交时将自动使用前 ${maxImgs} 张`;
        warnEl.style.display = "inline-flex";
      } else if (state.audioPath && (state.engine === "flow" || state.mode === "image")) {
        warnEl.textContent = "当前模式/引擎不使用外部音频，本次生成将忽略已挂载的音频";
        warnEl.style.display = "inline-flex";
      } else {
        warnEl.style.display = "none";
      }
    }
  }

  function renderDynamicParams() {
    const bar = document.getElementById("msDynamicParamsBar");
    if (!bar) return;

    state.params.duration = clampDuration(state.params.duration);
    const { min: durMin, max: durMax } = getDurationRange();

    const visibleEngines = ENGINE_OPTIONS.filter((o) => o.modes.includes(state.mode));
    const currentEngineMeta = visibleEngines.find((o) => o.value === state.engine) || visibleEngines[0] || ENGINE_OPTIONS[0];
    const engineSel = `
      <div class="ms-engine-picker" id="msEnginePicker">
        <button type="button" class="ms-engine-trigger" id="msEngineTrigger" aria-haspopup="listbox" aria-expanded="false"
                onclick="window.ManualStudio.toggleEngineMenu(event)" title="切换 AI 创作引擎">
          ${getEngineIconSvg(currentEngineMeta.value, 16)}
          <span class="ms-engine-trigger-label">${escHtml(currentEngineMeta.label)}</span>
          <svg class="ms-engine-caret" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4.5 6.2 8 9.8l3.5-3.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
        </button>
        <div class="ms-engine-menu" id="msEngineMenu" role="listbox" style="display:none;">
          ${visibleEngines
            .map((o) => {
              const isAct = state.engine === o.value;
              return `
                <button type="button" role="option" aria-selected="${isAct ? "true" : "false"}"
                        class="ms-engine-option ${isAct ? "active" : ""}"
                        onclick="window.ManualStudio.pickEngine('${o.value}')">
                  ${getEngineIconSvg(o.value, 18)}
                  <span class="ms-engine-option-info">
                    <span class="ms-engine-option-name">${escHtml(o.label)}</span>
                    ${o.desc ? `<span class="ms-engine-option-desc">${escHtml(o.desc)}</span>` : ""}
                  </span>
                  ${isAct ? `<svg class="ms-engine-check" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 8.3 6.6 11.4 12.6 4.8" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>` : ""}
                </button>`;
            })
            .join("")}
        </div>
      </div>
    `;

    const durHtml =
      state.mode === "video"
        ? `<span class="ms-param-divider"></span>
           <label class="ms-dur-wrap" title="自由输入视频秒数（当前引擎范围 ${durMin}~${durMax} 秒）">
             <svg class="ms-icon ms-dur-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 1.5"/><path d="M9 2h6"/></svg>
             <input type="number" class="ms-dur-input" min="${durMin}" max="${durMax}" value="${state.params.duration}"
                    onchange="window.ManualStudio.updateDuration(this)" />
             <span class="ms-dur-unit">s</span>
           </label>`
        : "";

    const refModeSel =
      state.mode === "video"
        ? `<select class="ms-param-select" onchange="window.ManualStudio.updateParam('refMode', this.value); window.ManualStudio.renderComposerMedia();">
            <option value="ingredients" ${state.params.refMode === "ingredients" ? "selected" : ""}>参考生视频</option>
            <option value="frames" ${state.params.refMode === "frames" ? "selected" : ""}>首尾帧生视频</option>
          </select>`
        : "";

    let extraHtml = "";
    if (state.engine === "flow") {
      const models = state.mode === "image" ? FLOW_IMAGE_MODELS : FLOW_VIDEO_MODELS;
      const curBatch = Math.max(1, Math.min(4, Number(state.params.batchCount || 1) || 1));
      extraHtml = `
        <select class="ms-param-select" onchange="window.ManualStudio.updateParam('model', this.value); window.ManualStudio.renderDynamicParams();">
          ${models
            .map((m) => `<option value="${escHtml(m)}" ${state.params.model === m ? "selected" : ""}>${escHtml(m)}</option>`)
            .join("")}
        </select>
        ${refModeSel}
        <div class="ms-param-chip-group">
          ${
            state.mode === "video"
              ? `<select class="ms-param-select is-bare" onchange="window.ManualStudio.updateParam('resolution', this.value)">
                  <option value="720p" ${state.params.resolution === "720p" ? "selected" : ""}>720p</option>
                  <option value="360p" ${state.params.resolution === "360p" ? "selected" : ""}>360p</option>
                </select>
                ${durHtml}
                <span class="ms-param-divider"></span>`
              : `<select class="ms-param-select is-bare" onchange="window.ManualStudio.updateParam('resolution', this.value)">
                  <option value="1K" ${state.params.resolution === "1K" ? "selected" : ""}>1K</option>
                  <option value="2K" ${state.params.resolution !== "1K" && state.params.resolution !== "4K" ? "selected" : ""}>2K</option>
                  <option value="4K" ${state.params.resolution === "4K" ? "selected" : ""}>4K</option>
                </select>
                <span class="ms-param-divider"></span>`
          }
          <select class="ms-param-select is-bare" onchange="window.ManualStudio.updateParam('aspect', this.value)">
            <option value="9:16" ${state.params.aspect === "9:16" ? "selected" : ""}>9:16</option>
            <option value="16:9" ${state.params.aspect === "16:9" ? "selected" : ""}>16:9</option>
          </select>
          <span class="ms-param-divider"></span>
          <select class="ms-param-select is-bare" onchange="window.ManualStudio.updateParam('batchCount', Number(this.value))" title="单次生成条数">
            <option value="1" ${curBatch === 1 ? "selected" : ""}>x1</option>
            <option value="2" ${curBatch === 2 ? "selected" : ""}>x2</option>
            <option value="3" ${curBatch === 3 ? "selected" : ""}>x3</option>
            <option value="4" ${curBatch === 4 ? "selected" : ""}>x4</option>
          </select>
        </div>
      `;
    } else if (state.engine === "dreamina") {
      const models = state.mode === "image" ? DREAMINA_IMAGE_MODELS : DREAMINA_VIDEO_MODELS;
      const curModel = models.includes(state.params.model) ? state.params.model : models[0];
      if (state.params.model !== curModel) state.params.model = curModel;
      const curRef = ["auto", "omni_ref", "first_frame", "first_last_frame", "text2video"].includes(state.params.refMode)
        ? state.params.refMode
        : "auto";
      extraHtml = `
        <select class="ms-param-select" onchange="window.ManualStudio.updateParam('model', this.value)">
          ${models.map((m) => `<option value="${escHtml(m)}" ${curModel === m ? "selected" : ""}>${escHtml(m)}</option>`).join("")}
        </select>
        ${
          state.mode === "video"
            ? `<select class="ms-param-select" onchange="window.ManualStudio.updateParam('refMode', this.value)">
                <option value="auto" ${curRef === "auto" ? "selected" : ""}>模式：自动</option>
                <option value="omni_ref" ${curRef === "omni_ref" ? "selected" : ""}>全能参考</option>
                <option value="first_frame" ${curRef === "first_frame" ? "selected" : ""}>首帧</option>
                <option value="first_last_frame" ${curRef === "first_last_frame" ? "selected" : ""}>首尾帧</option>
                <option value="text2video" ${curRef === "text2video" ? "selected" : ""}>纯文生</option>
              </select>`
            : ""
        }
        <div class="ms-param-chip-group">
          ${
            state.mode === "video"
              ? `<select class="ms-param-select is-bare" onchange="window.ManualStudio.updateParam('resolution', this.value)">
                  <option value="480p" ${state.params.resolution === "480p" ? "selected" : ""}>480P</option>
                  <option value="720p" ${state.params.resolution !== "480p" && state.params.resolution !== "1080p" ? "selected" : ""}>720P</option>
                  <option value="1080p" ${state.params.resolution === "1080p" ? "selected" : ""}>1080P</option>
                </select>
                ${durHtml}
                <span class="ms-param-divider"></span>`
              : `<select class="ms-param-select is-bare" onchange="window.ManualStudio.updateParam('resolution', this.value)">
                  <option value="1K" ${state.params.resolution === "1K" ? "selected" : ""}>1K</option>
                  <option value="2K" ${state.params.resolution !== "1K" && state.params.resolution !== "4K" ? "selected" : ""}>2K</option>
                  <option value="4K" ${state.params.resolution === "4K" ? "selected" : ""}>4K</option>
                </select>
                <span class="ms-param-divider"></span>`
          }
          <select class="ms-param-select is-bare" onchange="window.ManualStudio.updateParam('aspect', this.value)">
            <option value="9:16" ${state.params.aspect === "9:16" ? "selected" : ""}>9:16</option>
            <option value="16:9" ${state.params.aspect === "16:9" ? "selected" : ""}>16:9</option>
            <option value="1:1" ${state.params.aspect === "1:1" ? "selected" : ""}>1:1</option>
            <option value="3:4" ${state.params.aspect === "3:4" ? "selected" : ""}>3:4</option>
            <option value="4:3" ${state.params.aspect === "4:3" ? "selected" : ""}>4:3</option>
          </select>
        </div>
      `;
    } else if (state.engine === "rh_enhanced") {
      const curCreate = state.params.creationMode || "multimodal";
      const curAudio = state.params.audioMode || "native";
      const curBatch = Math.max(1, Math.min(4, Number(state.params.batchCount || 1) || 1));
      extraHtml = `
        <select class="ms-param-select" onchange="window.ManualStudio.updateParam('creationMode', this.value)" title="RH-Enhanced 官网创作模式">
          <option value="multimodal" ${curCreate === "multimodal" ? "selected" : ""}>多模态参考 (9图+1音)</option>
          <option value="first_frame" ${curCreate === "first_frame" ? "selected" : ""}>首帧生视频</option>
          <option value="first_last_frame" ${curCreate === "first_last_frame" ? "selected" : ""}>首尾帧生视频</option>
        </select>
        <select class="ms-param-select" onchange="window.ManualStudio.updateParam('audioMode', this.value)" title="音频模式">
          <option value="native" ${curAudio !== "mute" ? "selected" : ""}>🔊 原生音频</option>
          <option value="mute" ${curAudio === "mute" ? "selected" : ""}>🔇 静音</option>
        </select>
        <div class="ms-param-chip-group">
          <select class="ms-param-select is-bare" onchange="window.ManualStudio.updateParam('aspect', this.value)">
            <option value="9:16" ${state.params.aspect === "9:16" ? "selected" : ""}>9:16</option>
            <option value="16:9" ${state.params.aspect === "16:9" ? "selected" : ""}>16:9</option>
            <option value="1:1" ${state.params.aspect === "1:1" ? "selected" : ""}>1:1</option>
          </select>
          ${durHtml}
          <span class="ms-param-divider"></span>
          <select class="ms-param-select is-bare" onchange="window.ManualStudio.updateParam('batchCount', Number(this.value))" title="单次生成条数">
            <option value="1" ${curBatch === 1 ? "selected" : ""}>x1</option>
            <option value="2" ${curBatch === 2 ? "selected" : ""}>x2</option>
            <option value="3" ${curBatch === 3 ? "selected" : ""}>x3</option>
            <option value="4" ${curBatch === 4 ? "selected" : ""}>x4</option>
          </select>
        </div>
        <label class="ms-param-select" style="display:inline-flex;align-items:center;gap:5px;cursor:pointer;user-select:none;" title="仅使用各网页席位每日免费视频福利，绝不扣余额">
          <input type="checkbox" ${state.params.preferFreeOnly ? "checked" : ""} onchange="window.ManualStudio.updateParam('preferFreeOnly', this.checked)" />
          <span>🎁 仅免费</span>
        </label>
      `;
    } else if (state.engine === "grok") {
      extraHtml = `
        <select class="ms-param-select" onchange="window.ManualStudio.updateParam('quality', this.value)">
          <option value="quality" ${state.params.quality !== "speed" ? "selected" : ""}>质量 2.0</option>
          <option value="speed" ${state.params.quality === "speed" ? "selected" : ""}>速度优先</option>
        </select>
        <select class="ms-param-select" onchange="window.ManualStudio.updateParam('aspect', this.value)">
          <option value="9:16" ${state.params.aspect === "9:16" ? "selected" : ""}>9:16 竖屏</option>
          <option value="16:9" ${state.params.aspect === "16:9" ? "selected" : ""}>16:9 横屏</option>
          <option value="1:1" ${state.params.aspect === "1:1" ? "selected" : ""}>1:1 方形</option>
          <option value="2:3" ${state.params.aspect === "2:3" ? "selected" : ""}>2:3 竖版</option>
          <option value="3:2" ${state.params.aspect === "3:2" ? "selected" : ""}>3:2 横版</option>
        </select>
      `;
    } else if (state.engine === "gpt") {
      extraHtml = `
        <select class="ms-param-select" onchange="window.ManualStudio.updateParam('aspect', this.value)">
          <option value="9:16" ${state.params.aspect === "9:16" ? "selected" : ""}>9:16 竖屏 (1024×1792)</option>
          <option value="16:9" ${state.params.aspect === "16:9" ? "selected" : ""}>16:9 横屏 (1792×1024)</option>
          <option value="1:1" ${state.params.aspect === "1:1" ? "selected" : ""}>1:1 方形 (1024×1024)</option>
        </select>
      `;
    } else {
      const workflows = Array.isArray(state.serverState.workflows) ? state.serverState.workflows : [];
      const isRhWf = state.engine === "rh_web" || state.engine === "rh_api";
      const curTier = state.params.instanceType || "default";
      extraHtml = `
        <select class="ms-param-select" style="max-width:165px;" onchange="window.ManualStudio.updateParam('workflowName', this.value)">
          <option value="">自动匹配工作流</option>
          ${workflows
            .map(
              (w) =>
                `<option value="${escHtml(w.name)}" ${
                  String(state.params.workflowName) === String(w.name) ? "selected" : ""
                }>${escHtml(w.name)}</option>`
            )
            .join("")}
        </select>
        ${
          isRhWf
            ? `<select class="ms-param-select" onchange="window.ManualStudio.updateParam('instanceType', this.value)" title="RH 官网工作流算力档位">
                <option value="default" ${curTier === "default" ? "selected" : ""}>🟢 Lite/Standard (24G)</option>
                <option value="plus" ${curTier === "plus" ? "selected" : ""}>🟡 Lite/Plus (48G)</option>
                <option value="ultra" ${curTier === "ultra" ? "selected" : ""}>🔥 Ultra-6000D (84G)</option>
              </select>`
            : ""
        }
        ${refModeSel}
        <div class="ms-param-chip-group">
          <select class="ms-param-select is-bare" onchange="window.ManualStudio.updateParam('aspect', this.value)">
            <option value="9:16" ${state.params.aspect === "9:16" ? "selected" : ""}>9:16</option>
            <option value="16:9" ${state.params.aspect === "16:9" ? "selected" : ""}>16:9</option>
            <option value="1:1" ${state.params.aspect === "1:1" ? "selected" : ""}>1:1</option>
          </select>
          ${durHtml}
        </div>
        <input type="text" class="ms-param-input" placeholder="种子(随机)" value="${escHtml(state.params.seed)}"
               oninput="window.ManualStudio.updateParam('seed', this.value)" style="width:88px;" />
      `;
    }

    bar.innerHTML = engineSel + extraHtml;
    renderStageHeader();
  }

  function formatHistoryDateLabel(dateStr) {
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const yestDate = new Date(now.getTime() - 86400000);
    const yesterday = `${yestDate.getFullYear()}-${pad(yestDate.getMonth() + 1)}-${pad(yestDate.getDate())}`;
    if (dateStr === today) return `今天 · ${dateStr.slice(5)}`;
    if (dateStr === yesterday) return `昨天 · ${dateStr.slice(5)}`;
    return dateStr;
  }

  function renderHistorySidebar() {
    const allBtn = document.getElementById("msHistoryAllBtn");
    const allCountEl = document.getElementById("msHistoryAllCount");
    const listEl = document.getElementById("msHistoryDateList");
    const banner = document.getElementById("msHistoryBanner");
    const liveTasks = Array.isArray(state.serverState.tasks) ? state.serverState.tasks : [];

    if (allCountEl) allCountEl.textContent = String(liveTasks.length);
    if (allBtn) allBtn.classList.toggle("active", !state.selectedHistoryDate);

    if (listEl) {
      const dates = Array.isArray(state.serverState.historyDates) ? state.serverState.historyDates : [];
      if (dates.length === 0) {
        listEl.innerHTML = `<div class="ms-history-empty">暂无按日归档记录</div>`;
      } else {
        listEl.innerHTML = dates
          .map((d) => {
            const isAct = state.selectedHistoryDate === d.date;
            const subParts = [];
            if (d.videoCount > 0) subParts.push(`${d.videoCount}视频`);
            if (d.imageCount > 0) subParts.push(`${d.imageCount}图`);
            return `
              <button type="button" class="ms-history-item ${isAct ? "active" : ""}" onclick="window.ManualStudio.selectHistoryDate('${escHtml(
              d.date
            )}')">
                <div class="ms-history-item-left">
                  <span class="ms-history-item-label">${escHtml(formatHistoryDateLabel(d.date))}</span>
                  <span class="ms-history-item-sub">${escHtml(subParts.join(" · ") || "0 项")}</span>
                </div>
                <span class="ms-history-item-count">${d.count}</span>
              </button>
            `;
          })
          .join("");
      }
    }

    if (banner) {
      if (state.selectedHistoryDate) {
        const cnt = (state.dateHistoryTasks || []).length;
        banner.style.display = "flex";
        banner.innerHTML = `
          <span class="ms-history-banner-left">
            <svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>
            <span>${escHtml(state.selectedHistoryDate)} 当日生成记录（共 ${cnt} 项）</span>
          </span>
          <button type="button" class="ms-history-banner-btn" onclick="window.ManualStudio.selectHistoryDate('')">返回全部最近</button>
        `;
      } else {
        banner.style.display = "none";
        banner.innerHTML = "";
      }
    }
  }

  function renderResultStream() {
    const grid = document.getElementById("msResultsGrid");
    const empty = document.getElementById("msResultsEmpty");
    const hero = document.getElementById("msHeroStage");
    if (!grid) return;

    const list = state.selectedHistoryDate
      ? Array.isArray(state.dateHistoryTasks)
        ? state.dateHistoryTasks
        : []
      : Array.isArray(state.serverState.tasks)
      ? state.serverState.tasks
      : [];
    if (hero) {
      hero.style.display = !state.selectedHistoryDate && list.length === 0 ? "flex" : "none";
    }
    if (list.length === 0) {
      grid.innerHTML = "";
      if (empty) {
        if (state.selectedHistoryDate) {
          empty.style.display = "flex";
          empty.textContent = `${state.selectedHistoryDate} 当天暂无已生成的图片或视频`;
        } else {
          empty.style.display = "none";
        }
      }
      return;
    }
    if (empty) empty.style.display = "none";

    const existingById = new Map();
    Array.from(grid.children).forEach((el) => {
      const tid = el.getAttribute("data-task-id");
      if (tid) existingById.set(tid, el);
    });

    const desiredNodes = list.map((t) => {
      const sig = `${t.status || ""}|${t.progressNum || 0}|${t.stageLabel || ""}|${t.outputPath || ""}`;
      const oldEl = existingById.get(t.id);
      if (oldEl && oldEl.getAttribute("data-sig") === sig) {
        return oldEl;
      }

      const engObj = ENGINE_OPTIONS.find((o) => o.value === t.engine) || { label: t.engine };
      const engIconSvg = getEngineIconSvg(t.engine);
      const isDone = t.status === "已完成" && t.outputPath;
      const isRunning = t.status === "生成中" || t.status === "排队中";
      const isErr = t.status === "失败";
      const isVideo = t.mode !== "image" && !/\.(png|jpg|jpeg|webp)$/i.test(t.outputPath || "");
      const fileUrl = toFileUrl(t.outputPath);

      const svgZoom = `<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35M11 8v6M8 11h6"/></svg>`;
      const svgDrag = `<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/></svg>`;
      const svgFolder = `<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4.2l2 2.4H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z"/></svg>`;
      const svgRef = `<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M12 8v8M8 12h8"/></svg>`;
      const svgReuse = `<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>`;
      const svgStop = `<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>`;
      const svgClose = `<svg class="ms-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>`;

      let previewHtml = "";
      if (isDone) {
        const zoomBadge = `<div class="ms-media-zoom-pill" onclick="event.stopPropagation(); window.ManualStudio.openLightboxById('${escHtml(
          t.id
        )}')" title="点击查看大图 / 播放">${svgZoom}<span>放大</span></div>`;
        previewHtml = isVideo
          ? `${zoomBadge}<video src="${fileUrl}" controls preload="metadata" draggable="true" ondragstart="window.ManualStudio.onDragOutById(event, '${escHtml(
              t.id
            )}')" onclick="window.ManualStudio.onVideoCardClick(event, '${escHtml(t.id)}')" title="可按住直接拖到桌面；点击画面放大播放"></video>`
          : `${zoomBadge}<img src="${fileUrl}" alt="生成结果" draggable="true" ondragstart="window.ManualStudio.onDragOutById(event, '${escHtml(
              t.id
            )}')" onclick="window.ManualStudio.openLightboxById('${escHtml(t.id)}')" title="点击查看大图；按住可直接拖到桌面或下方输入框" />`;
      } else {
        let stageInnerHtml = escHtml(t.stageLabel || t.status);
        if (isErr && window.H3ErrorHelper && typeof window.H3ErrorHelper.renderBadgeHtml === "function") {
          const wrapped = window.H3ErrorHelper.renderBadgeHtml(t.stageLabel || t.error || "生成失败", `手动工坊 · ${engObj.label}`);
          stageInnerHtml = `<span class="h3-err-inline-wrap" style="justify-content:center;"><span class="h3-err-inline-text" title="${escHtml(wrapped.rec.title)}">${escHtml(wrapped.rec.title)}</span>${wrapped.badgeHtml}</span>`;
        }
        previewHtml = `
          <div class="ms-card-placeholder ${isRunning ? "is-running" : isErr ? "is-error" : ""}">
            <div class="ms-card-status-big">${isRunning ? `${t.progressNum || 0}%` : isErr ? "失败" : "已停止"}</div>
            <div class="ms-card-stage">${stageInnerHtml}</div>
            ${
              isRunning
                ? `<div class="ms-progress-track"><div class="ms-progress-fill" style="width:${Math.max(
                    4,
                    t.progressNum || 0
                  )}%"></div></div>`
                : ""
            }
          </div>
        `;
      }

      const wrap = document.createElement("div");
      wrap.className = `ms-result-card ${isDone ? "is-done" : ""}`;
      wrap.setAttribute("data-task-id", t.id);
      wrap.setAttribute("data-sig", sig);
      wrap.innerHTML = `
        <div class="ms-card-top">
          <span class="ms-badge-eng">${engIconSvg}<span>${engObj.label} · ${t.mode === "image" ? "图片" : "视频"}</span></span>
          <span class="ms-badge-time">${formatTime(t.createdAt)}</span>
        </div>
        <div class="ms-card-media" title="${escHtml(t.prompt || "")}">${previewHtml}</div>
        <div class="ms-card-actions">
          ${
            isDone
              ? `<button type="button" class="ms-act-btn" onclick="window.ManualStudio.openDirById('${escHtml(
                  t.id
                )}')" title="在文件夹中定位">${svgFolder}<span>定位</span></button>`
              : ""
          }
          ${
            isDone && !isVideo
              ? `<button type="button" class="ms-act-btn" onclick="window.ManualStudio.useAsRefById('${escHtml(
                  t.id
                )}')" title="作为参考图填入下方创作框">${svgRef}<span>做参考</span></button>`
              : ""
          }
          <button type="button" class="ms-act-btn" onclick="window.ManualStudio.reuseTask('${escHtml(
            t.id
          )}')" title="把提示词、素材与参数填回输入框">${svgReuse}<span>重用</span></button>
          ${
            isRunning
              ? `<button type="button" class="ms-act-btn is-danger" onclick="window.ManualStudio.cancelTask('${escHtml(
                  t.id
                )}')">${svgStop}<span>停止</span></button>`
              : `<button type="button" class="ms-act-btn is-danger is-icon-only" onclick="window.ManualStudio.deleteTask('${escHtml(
                  t.id
                )}')" title="删除记录">${svgClose}</button>`
          }
        </div>
      `;
      return wrap;
    });

    grid.replaceChildren(...desiredNodes);
  }

  async function submit() {
    if (state.submitting) return;
    const promptInput = document.getElementById("msPromptInput");
    const promptVal = promptInput ? promptInput.value.trim() : state.prompt;
    state.prompt = promptVal;

    if (!promptVal && state.images.length === 0) {
      toast("请先输入提示词或拖入至少一张参考图", "warning");
      return;
    }

    if (!window.h3Studio || !window.h3Studio.manualSubmit) {
      toast("当前环境未连接主进程服务", "error");
      return;
    }

    state.submitting = true;
    try {
      const maxImgs = getMaxRefImages();
      const res = await window.h3Studio.manualSubmit({
        mode: state.mode,
        engine: state.engine,
        prompt: promptVal,
        images: maxImgs > 0 ? state.images.slice(0, maxImgs) : [],
        audioPath: state.audioPath,
        params: { ...state.params },
      });
      if (!res || !res.ok) {
        toast((res && res.error) || "提交失败", "error");
        return;
      }
      if (res.state) {
        state.serverState = res.state;
        renderStageHeader();
        renderResultStream();
      }
      toast("已提交至自由创作台", "success");
    } catch (err) {
      toast(`提交失败：${err && err.message ? err.message : err}`, "error");
    } finally {
      state.submitting = false;
    }
  }

  async function browseMedia() {
    if (!window.h3Studio || !window.h3Studio.manualBrowseFiles) return;
    const res = await window.h3Studio.manualBrowseFiles();
    if (res && res.ok && Array.isArray(res.files)) {
      addMediaPaths(res.files);
    }
  }

  let draggingFilePath = "";

  function bindDropZone() {
    const capsule = document.getElementById("msComposerCapsule");
    if (!capsule || capsule.dataset.dropBound === "1") return;
    capsule.dataset.dropBound = "1";

    capsule.addEventListener("dragover", (e) => {
      e.preventDefault();
      e.stopPropagation();
      capsule.classList.add("is-dragover");
    });

    capsule.addEventListener("dragleave", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!capsule.contains(e.relatedTarget)) {
        capsule.classList.remove("is-dragover");
      }
    });

    capsule.addEventListener("drop", (e) => {
      e.preventDefault();
      e.stopPropagation();
      capsule.classList.remove("is-dragover");

      const internalRef = (e.dataTransfer && e.dataTransfer.getData("text/manual-ref-path")) || draggingFilePath;
      draggingFilePath = "";
      if (internalRef) {
        addMediaPaths([internalRef]);
        return;
      }

      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length > 0 && window.h3Studio && window.h3Studio.getDroppedFilePath) {
        const paths = [];
        for (let i = 0; i < files.length; i++) {
          const p = window.h3Studio.getDroppedFilePath(files[i]);
          if (p) paths.push(p);
        }
        addMediaPaths(paths);
      }
    });

    document.addEventListener("dragend", () => {
      setTimeout(() => {
        draggingFilePath = "";
      }, 150);
    });
  }

  async function init() {
    bindDropZone();
    renderStageHeader();
    renderComposerMedia();
    renderDynamicParams();
    renderHistorySidebar();

    if (!state.initialized && window.h3Studio) {
      state.initialized = true;
      if (window.h3Studio.onManualUpdated) {
        window.h3Studio.onManualUpdated((nextState) => {
          if (nextState) {
            state.serverState = nextState;
            if (!isFormViewVisible()) {
              state.dirtyWhileHidden = true;
              return;
            }
            renderStageHeader();
            renderHistorySidebar();
            if (state.selectedHistoryDate && window.h3Studio.manualGetHistoryByDate) {
              window.h3Studio
                .manualGetHistoryByDate(state.selectedHistoryDate)
                .then((items) => {
                  state.dateHistoryTasks = Array.isArray(items) ? items : [];
                  renderHistorySidebar();
                  renderResultStream();
                })
                .catch((_swallowErr) => typeof __swallow === "function" && __swallow("manual_studio.js:init", _swallowErr));
            } else {
              renderResultStream();
            }
          }
        });
      }
    }
    if (window.h3Studio && window.h3Studio.manualGetState) {
      try {
        const s = await window.h3Studio.manualGetState();
        if (s) {
          state.serverState = s;
          renderStageHeader();
          renderDynamicParams();
          renderHistorySidebar();
          renderResultStream();
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.js:init", _swallowErr); }
    }
  }

  let lightboxEl = null;
  let lightboxCloseTimer = null;

  function ensureLightbox() {
    if (lightboxEl && document.body.contains(lightboxEl)) return lightboxEl;
    const el = document.createElement("div");
    el.id = "msLightbox";
    el.className = "ms-lightbox";
    el.innerHTML = `<div class="ms-lightbox-stage"></div>`;
    el.addEventListener("click", (e) => {
      if (e.target === el || e.target.classList.contains("ms-lightbox-stage")) {
        closeLightbox();
      }
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && lightboxEl && lightboxEl.classList.contains("is-open")) {
        closeLightbox();
      }
    });
    document.body.appendChild(el);
    lightboxEl = el;
    return el;
  }

  function closeLightbox() {
    if (!lightboxEl || !lightboxEl.classList.contains("is-open")) return;
    const v = lightboxEl.querySelector("video");
    if (v) {
      try {
        v.pause();
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.js:closeLightbox", _swallowErr); }
    }
    lightboxEl.classList.add("is-closing");
    lightboxEl.classList.remove("is-open");
    clearTimeout(lightboxCloseTimer);
    lightboxCloseTimer = setTimeout(() => {
      if (!lightboxEl) return;
      lightboxEl.style.display = "none";
      lightboxEl.classList.remove("is-closing");
      const stage = lightboxEl.querySelector(".ms-lightbox-stage");
      if (stage) stage.innerHTML = "";
    }, 200);
  }

  function openLightbox(url, isVideo = false) {
    if (!url) return;
    const el = ensureLightbox();
    clearTimeout(lightboxCloseTimer);
    const stage = el.querySelector(".ms-lightbox-stage");
    if (stage) {
      const mediaHtml = isVideo
        ? `<video class="ms-lightbox-media" src="${escHtml(url)}" controls autoplay playsinline></video>`
        : `<img class="ms-lightbox-media" src="${escHtml(url)}" alt="大图预览" />`;
      stage.innerHTML = `${mediaHtml}<div class="ms-lightbox-hint">点击空白处缩放返回 · Esc 退出</div>`;
      const mediaNode = stage.querySelector(".ms-lightbox-media");
      if (mediaNode) {
        mediaNode.addEventListener("click", (e) => e.stopPropagation());
      }
    }
    el.classList.remove("is-closing");
    el.style.display = "flex";
    requestAnimationFrame(() => {
      el.classList.add("is-open");
    });
  }

  function openLightboxById(id) {
    const t = findTaskById(id);
    if (!t || !t.outputPath) return;
    const isVideo = t.mode !== "image" && !/\.(png|jpg|jpeg|webp)$/i.test(t.outputPath || "");
    openLightbox(toFileUrl(t.outputPath), isVideo);
  }

  function onVideoCardClick(e, id) {
    const vid = e && e.currentTarget;
    if (vid) {
      const rect = vid.getBoundingClientRect();
      // 保留底部 40px 给原生播放/进度/音量控制条，点击画面区域则暂停小窗并放大播放
      if (e.clientY - rect.top >= rect.height - 40) return;
      try {
        vid.pause();
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.js:onVideoCardClick", _swallowErr); }
    }
    openLightboxById(id);
  }

  window.ManualStudio = {
    init,
    flushIfDirty,
    setMode,
    setEngine,
    toggleHistorySidebar: () => {
      state.historyCollapsed = !state.historyCollapsed;
      const sb = document.getElementById("msHistorySidebar");
      if (sb) sb.classList.toggle("is-collapsed", state.historyCollapsed);
    },
    selectHistoryDate: async (dateStr) => {
      state.selectedHistoryDate = String(dateStr || "").trim();
      if (state.selectedHistoryDate && window.h3Studio && window.h3Studio.manualGetHistoryByDate) {
        try {
          const items = await window.h3Studio.manualGetHistoryByDate(state.selectedHistoryDate);
          state.dateHistoryTasks = Array.isArray(items) ? items : [];
        } catch {
          state.dateHistoryTasks = [];
        }
      } else {
        state.dateHistoryTasks = [];
      }
      renderHistorySidebar();
      renderResultStream();
    },
    quickStart: (mode, engine) => {
      if (mode) setMode(mode);
      if (engine) setEngine(engine);
      const inp = document.getElementById("msPromptInput");
      if (inp) inp.focus();
    },
    updateParam: (k, v) => {
      state.params[k] = v;
      if (k === "refMode" || k === "dreaminaRefMode" || k === "model") {
        renderComposerMedia();
      }
    },
    updateDuration: (inputEl) => {
      const clamped = clampDuration(inputEl ? inputEl.value : 8);
      state.params.duration = clamped;
      if (inputEl && Number(inputEl.value) !== clamped) {
        inputEl.value = clamped;
        const { min, max } = getDurationRange();
        toast(`当前引擎时长范围为 ${min}~${max} 秒`, "info");
      }
    },
    renderDynamicParams,
    renderComposerMedia,
    toggleEngineMenu: (e) => {
      if (e) e.stopPropagation();
      const menu = document.getElementById("msEngineMenu");
      const trig = document.getElementById("msEngineTrigger");
      if (!menu) return;
      const opening = menu.style.display === "none";
      menu.style.display = opening ? "flex" : "none";
      if (trig) trig.setAttribute("aria-expanded", opening ? "true" : "false");
    },
    pickEngine: (val) => {
      const menu = document.getElementById("msEngineMenu");
      const trig = document.getElementById("msEngineTrigger");
      if (menu) menu.style.display = "none";
      if (trig) trig.setAttribute("aria-expanded", "false");
      setEngine(val);
    },
    removeImage: (idx) => {
      state.images.splice(idx, 1);
      renderComposerMedia();
    },
    removeAudio: () => {
      state.audioPath = "";
      renderComposerMedia();
    },
    browseMedia,
    submit,
    onPromptKeyDown: (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        submit();
      }
    },
    cancelTask: async (id) => {
      if (window.h3Studio && window.h3Studio.manualCancel) {
        const res = await window.h3Studio.manualCancel(id);
        if (res && res.state) {
          state.serverState = res.state;
          renderResultStream();
        }
      }
    },
    deleteTask: async (id) => {
      if (window.h3Studio && window.h3Studio.manualDelete) {
        const res = await window.h3Studio.manualDelete(id);
        if (res && res.state) {
          state.serverState = res.state;
          renderResultStream();
        }
      }
    },
    openDir: async (targetPath = "") => {
      if (window.h3Studio && window.h3Studio.manualOpenDir) {
        await window.h3Studio.manualOpenDir(targetPath);
      }
    },
    openDirById: async (id) => {
      const t = findTaskById(id);
      if (t && t.outputPath && window.h3Studio && window.h3Studio.manualOpenDir) {
        await window.h3Studio.manualOpenDir(t.outputPath);
      }
    },
    onDragOutById: (e, id) => {
      const t = findTaskById(id);
      if (!t || !t.outputPath) return;
      const filePath = t.outputPath;
      draggingFilePath = filePath;
      if (e.dataTransfer) {
        try {
          e.dataTransfer.setData("text/manual-ref-path", filePath);
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("manual_studio.js:onDragOutById", _swallowErr); }
      }
      if (window.h3Studio && window.h3Studio.startDragVideo) {
        e.preventDefault();
        window.h3Studio.startDragVideo({ filePath });
      }
    },
    useAsRefById: (id) => {
      const t = findTaskById(id);
      if (!t || !t.outputPath) return;
      addMediaPaths([t.outputPath]);
      toast("已填入参考图槽位", "success");
    },
    openLightboxById,
    onVideoCardClick,
    closeLightbox,
    previewImageById: (id) => {
      openLightboxById(id);
    },
    reuseTask: (id) => {
      const t = findTaskById(id);
      if (!t) return;
      state.mode = t.mode === "image" ? "image" : "video";
      state.engine = t.engine || "flow";
      state.prompt = t.prompt || "";
      state.images = Array.isArray(t.images) ? [...t.images] : [];
      state.audioPath = t.audioPath || "";
      state.params = { ...state.params, ...(t.params || {}) };
      const inp = document.getElementById("msPromptInput");
      if (inp) inp.value = state.prompt;
      renderStageHeader();
      renderComposerMedia();
      renderDynamicParams();
      toast("已将参数与素材填回创作框", "info");
    },
    previewImage: (url) => {
      if (!url) return;
      openLightbox(url, /\.(mp4|webm|mov)(\?|$)/i.test(url));
    },
    importPromptFileBatch: async () => {
      if (!window.h3Studio || !window.h3Studio.manualBrowsePromptFile) {
        toast("当前版本未暴露提示词批量生图接口，请重启工作台", "error");
        return;
      }
      try {
        const pick = await window.h3Studio.manualBrowsePromptFile();
        if (!pick || !pick.ok || !pick.filePath) return;
        const parsed = await window.h3Studio.manualParsePromptFile(pick.filePath);
        if (!parsed || !parsed.ok || !Array.isArray(parsed.items) || parsed.items.length === 0) {
          toast((parsed && parsed.error) || "未在该 Markdown 文件中识别到图片提示词", "error");
          return;
        }
        const existingModal = document.getElementById("msPromptBatchModal");
        if (existingModal) existingModal.remove();

        const gptStatus = (state.serverState.accountStatus && state.serverState.accountStatus.gpt) || { idle: 0, total: 1 };
        const rowsHtml = parsed.items
          .map(
            (it) => `
          <label style="display:flex;align-items:flex-start;gap:8px;padding:8px 10px;border:1px solid rgba(255,255,255,0.08);border-radius:8px;background:rgba(255,255,255,0.02);cursor:pointer;">
            <input type="checkbox" class="ms-batch-chk" value="${it.index}" checked style="margin-top:3px;" />
            <div style="flex:1;min-width:0;">
              <div style="font-size:13px;font-weight:600;color:#e6edf7;">${escHtml(it.title)} <span style="font-weight:400;font-size:11px;color:#38bdf8;margin-left:6px;">${escHtml(it.aspect)} · ${escHtml(it.suggestedFilename)}</span></div>
              <div style="font-size:11px;color:#94a3b8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px;">${escHtml(it.prompt.slice(0, 130))}</div>
            </div>
          </label>`
          )
          .join("");

        const modal = document.createElement("div");
        modal.id = "msPromptBatchModal";
        modal.style.cssText =
          "position:fixed;inset:0;z-index:9999;background:rgba(4,8,16,0.72);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:20px;";
        modal.innerHTML = `
          <div style="width:min(680px,94vw);max-height:86vh;display:flex;flex-direction:column;background:#111722;border:1px solid rgba(255,255,255,0.12);border-radius:16px;box-shadow:0 24px 64px rgba(0,0,0,0.6);overflow:hidden;">
            <div style="padding:16px 20px;border-bottom:1px solid rgba(255,255,255,0.08);display:flex;align-items:center;justify-content:space-between;">
              <div>
                <div style="font-size:15px;font-weight:700;color:#f1f5f9;">📄 识别图片提示词 · 自动轮询批量生图</div>
                <div style="font-size:12px;color:#94a3b8;margin-top:3px;">${escHtml(parsed.docTitle)}（共识别 ${parsed.items.length} 张 · 当前 GPT 沙盒池 ${gptStatus.idle}/${gptStatus.total} 空闲）</div>
              </div>
              <button type="button" id="msBatchCloseBtn" style="background:none;border:none;color:#94a3b8;font-size:20px;cursor:pointer;">×</button>
            </div>
            <div style="padding:14px 20px;overflow:auto;display:flex;flex-direction:column;gap:8px;flex:1;">
              ${rowsHtml}
            </div>
            <div style="padding:14px 20px;border-top:1px solid rgba(255,255,255,0.08);display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;background:rgba(255,255,255,0.02);">
              <div style="display:flex;align-items:center;gap:14px;font-size:12px;color:#cbd5e1;">
                <label style="display:flex;align-items:center;gap:6px;">
                  <span>引擎:</span>
                  <select id="msBatchEngineSel" style="background:#0b1019;color:#e2e8f0;border:1px solid rgba(255,255,255,0.14);border-radius:6px;padding:4px 8px;font-size:12px;">
                    <option value="gpt" selected>GPT 多沙盒轮询</option>
                    <option value="grok">Grok 沙盒轮询</option>
                    <option value="flow">Google Flow</option>
                  </select>
                </label>
                <label style="display:flex;align-items:center;gap:5px;cursor:pointer;">
                  <input type="checkbox" id="msBatchChainChk" ${parsed.hasGridSequence ? "checked" : ""} />
                  <span>九宫格自动链式锁脸</span>
                </label>
              </div>
              <div style="display:flex;align-items:center;gap:8px;">
                <button type="button" id="msBatchCancelBtn" style="padding:7px 14px;border-radius:8px;border:1px solid rgba(255,255,255,0.14);background:transparent;color:#cbd5e1;font-size:12px;cursor:pointer;">取消</button>
                <button type="button" id="msBatchRunBtn" style="padding:7px 16px;border-radius:8px;border:none;background:linear-gradient(135deg,#10b981,#059669);color:#fff;font-size:12px;font-weight:600;cursor:pointer;">🚀 开始轮询批量生图</button>
              </div>
            </div>
          </div>`;
        document.body.appendChild(modal);

        const close = () => modal.remove();
        modal.querySelector("#msBatchCloseBtn").onclick = close;
        modal.querySelector("#msBatchCancelBtn").onclick = close;
        modal.querySelector("#msBatchRunBtn").onclick = async () => {
          const selectedIndices = Array.from(modal.querySelectorAll(".ms-batch-chk:checked")).map((el) => Number(el.value));
          if (selectedIndices.length === 0) {
            toast("请至少勾选 1 张要生成的图片", "error");
            return;
          }
          const eng = modal.querySelector("#msBatchEngineSel").value || "gpt";
          const chainRef = Boolean(modal.querySelector("#msBatchChainChk").checked);
          close();
          state.mode = "image";
          state.engine = eng;
          renderStageHeader();
          renderDynamicParams();
          const res = await window.h3Studio.manualSubmitPromptFileBatch({
            filePath: parsed.filePath,
            engine: eng,
            chainRef,
            selectedIndices,
            outputDir: parsed.suggestedOutputDir,
          });
          if (res && res.ok) {
            if (res.state) applyServerState(res.state);
            toast(`已提交 ${res.count} 张图片进入 ${eng.toUpperCase()} 多沙盒轮询生图队列`, "success");
          } else {
            toast((res && res.error) || "批量提交失败", "error");
          }
        };
      } catch (e) {
        toast(`读取图片提示词失败：${e && e.message ? e.message : e}`, "error");
      }
    },
  };

  document.addEventListener("click", (e) => {
    const picker = document.getElementById("msEnginePicker");
    const menu = document.getElementById("msEngineMenu");
    const trig = document.getElementById("msEngineTrigger");
    if (menu && menu.style.display !== "none" && picker && !picker.contains(e.target)) {
      menu.style.display = "none";
      if (trig) trig.setAttribute("aria-expanded", "false");
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      const menu = document.getElementById("msEngineMenu");
      const trig = document.getElementById("msEngineTrigger");
      if (menu && menu.style.display !== "none") {
        menu.style.display = "none";
        if (trig) trig.setAttribute("aria-expanded", "false");
      }
    }
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      init().catch((_swallowErr) => typeof __swallow === "function" && __swallow("manual_studio.js:initManualStudioModule", _swallowErr));
    });
  } else {
    setTimeout(() => init().catch((_swallowErr) => typeof __swallow === "function" && __swallow("manual_studio.js:initManualStudioModule", _swallowErr)), 80);
  }
})();
