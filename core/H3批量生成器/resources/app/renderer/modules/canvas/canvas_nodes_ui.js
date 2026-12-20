(function initCanvasNodesUiModule() {
  "use strict";

  const NS = window.CanvasStudioNS;
  if (!NS) return;
  const CAM_DRAWER_KEY = "h3_cs_cam_presets_open";
  function getCamDrawerOpen() {
    try {
      return localStorage.getItem(CAM_DRAWER_KEY) === "1";
    } catch (_err) {
      return false;
    }
  }
  function setCamDrawerOpen(open) {
    try {
      localStorage.setItem(CAM_DRAWER_KEY, open ? "1" : "0");
    } catch (_err) {
      // ignore storage error
    }
  }
  const {
    NODE_META,
    VIDEO_ENGINES,
    FLOW_VIDEO_MODELS,
    FLOW_REF_MODES,
    FLOW_BATCH_COUNTS,
    RH_ENHANCED_CREATION_MODES,
    RH_ENHANCED_AUDIO_MODES,
    RH_INSTANCE_TIERS,
    DREAMINA_VIDEO_MODELS,
    DREAMINA_REF_MODES,
    DREAMINA_IMAGE_MODELS,
    HIGGSFIELD_VIDEO_MODELS,
    HIGGSFIELD_IMAGE_MODELS,
    IMAGE_ENGINES,
    FLOW_IMAGE_MODELS,
    CAMERA_PRESETS,
    IMAGE_STYLES,
    state,
    esc,
    toFileUrl,
    getEngineLabel,
    rememberVideoSettings,
    addNode,
    addEdge,
    removeEdge,
    pushHistory,
    scheduleSave,
  } = NS;

  let wireDrag = null;

  function baseName(fp) {
    const parts = String(fp || "").split(/[\\/]/);
    return parts[parts.length - 1] || fp;
  }

  const VIDEO_PARAMS_MODE_KEY = "h3_canvas_video_params_mode";
  function getVideoParamsMode() {
    try {
      return localStorage.getItem(VIDEO_PARAMS_MODE_KEY) === "inline" ? "inline" : "sidebar";
    } catch {
      return "sidebar";
    }
  }

  function syncVideoParamsModeBtn() {
    const btn = document.getElementById("csVideoParamsModeBtn");
    if (!btn) return;
    const isInline = getVideoParamsMode() === "inline";
    btn.classList.toggle("is-inline-on", isInline);
    btn.innerHTML = `<span>${isInline ? "参数: 节点内" : "参数: 侧栏"}</span>`;
    btn.title = isInline
      ? "当前：参数直接显示在视频节点下方（点击切回右侧检查器）"
      : "当前：参数显示在右侧检查器（点击切换为视频节点下方内嵌展开）";
  }

  function setVideoParamsMode(mode) {
    const next = mode === "inline" ? "inline" : "sidebar";
    try {
      localStorage.setItem(VIDEO_PARAMS_MODE_KEY, next);
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("canvas_nodes_ui.js:setVideoParamsMode", _swallowErr); }
    syncVideoParamsModeBtn();
    renderAll();
    if (typeof window.showToast === "function") {
      window.showToast(
        next === "inline" ? "已切换为「节点内嵌参数」模式（参数直接展开在视频节点下方）" : "已切换为「右侧检查器」极简模式",
        "info"
      );
    }
  }

  function renderSidebarLinkedThumbsHtml(node) {
    const incoming = state.edges.filter((e) => e.to === node.id);
    const linkedPairs = incoming
      .map((e) => ({ edge: e, imgNode: state.nodes.find((n) => n.id === e.from && n.type === "image") }))
      .filter((p) => p.imgNode && p.imgNode.data && p.imgNode.data.filePath);
    if (!linkedPairs.length) return "";
    const thumbsHtml = linkedPairs
      .slice(0, 6)
      .map(
        ({ edge, imgNode }, idx) =>
          `<img class="cs-inline-thumb" src="${esc(toFileUrl(imgNode.data.filePath))}" data-preview-img="${esc(imgNode.data.filePath)}" data-thumb-edge-id="${esc(edge.id)}" data-thumb-to-id="${esc(node.id)}" title="图${idx + 1}：${esc(baseName(imgNode.data.filePath) || imgNode.title || "")}（左右拖拽调顺序 · 双击放大）" alt="" draggable="true" />`
      )
      .join("");
    return `<div class="cs-sidebar-thumbs-strip" data-thumb-strip="${esc(node.id)}">${thumbsHtml}</div>`;
  }

  function renderInlineVideoParamsHtml(node) {
    const d = node.data || {};
    const eng = d.engine || "flow";
    const incoming = state.edges.filter((e) => e.to === node.id);
    const linkedImgs = incoming
      .map((e) => state.nodes.find((n) => n.id === e.from && n.type === "image"))
      .filter(Boolean);
    const linkedPrompts = incoming
      .map((e) => state.nodes.find((n) => n.id === e.from && n.type === "prompt"))
      .filter(Boolean);
    const linkedAudios = incoming
      .map((e) => state.nodes.find((n) => n.id === e.from && n.type === "audio"))
      .filter(Boolean);

    const thumbsHtml = linkedImgs
      .filter((n) => n.data && n.data.filePath)
      .slice(0, 5)
      .map((n) => `<img class="cs-inline-thumb" src="${esc(toFileUrl(n.data.filePath))}" alt="" draggable="false" />`)
      .join("");

    const engineOpts = VIDEO_ENGINES.map(
      (e) => `<option value="${e.value}" ${e.value === eng ? "selected" : ""}>${esc(e.label)}</option>`
    ).join("");

    let modelOrWfHtml = "";
    if (eng === "flow") {
      const curModel = FLOW_VIDEO_MODELS.includes(d.model) ? d.model : FLOW_VIDEO_MODELS[0];
      modelOrWfHtml = `
        <label class="cs-inline-field">
          <span>Flow 模型</span>
          <select class="cs-input" data-inline-field="model" data-node-id="${esc(node.id)}">
            ${FLOW_VIDEO_MODELS.map((m) => `<option value="${esc(m)}" ${m === curModel ? "selected" : ""}>${esc(m)}</option>`).join("")}
          </select>
        </label>`;
    } else if (eng === "higgsfield") {
      const curModel = HIGGSFIELD_VIDEO_MODELS.includes(d.model) ? d.model : HIGGSFIELD_VIDEO_MODELS[0];
      modelOrWfHtml = `
        <label class="cs-inline-field">
          <span>Higgsfield 模型</span>
          <select class="cs-input" data-inline-field="model" data-node-id="${esc(node.id)}">
            ${HIGGSFIELD_VIDEO_MODELS.map((m) => `<option value="${esc(m)}" ${m === curModel ? "selected" : ""}>${esc(m)}</option>`).join("")}
          </select>
        </label>`;
    } else if (eng === "dreamina") {
      const curModel = DREAMINA_VIDEO_MODELS.includes(d.model) ? d.model : DREAMINA_VIDEO_MODELS[0];
      modelOrWfHtml = `
        <label class="cs-inline-field">
          <span>Dreamina 模型</span>
          <select class="cs-input" data-inline-field="model" data-node-id="${esc(node.id)}">
            ${DREAMINA_VIDEO_MODELS.map((m) => `<option value="${esc(m)}" ${m === curModel ? "selected" : ""}>${esc(m)}</option>`).join("")}
          </select>
        </label>`;
    } else if (eng === "colab" || eng === "rh_api" || eng === "rh_web") {
      const wfList = Array.isArray(state.workflows) && state.workflows.length ? state.workflows : ["干爽去BGM终极版"];
      const curWf = d.workflowName || wfList[0];
      modelOrWfHtml = `
        <label class="cs-inline-field">
          <span>工作流预设</span>
          <select class="cs-input" data-inline-field="workflowName" data-node-id="${esc(node.id)}">
            ${wfList.map((w) => `<option value="${esc(w)}" ${w === curWf ? "selected" : ""}>${esc(w)}</option>`).join("")}
          </select>
        </label>`;
    }

    const curAspect = d.aspect || "9:16";
    const curRes = d.resolution || "720p";
    const curDur = d.duration || 8;
    const camSelectedCount = Array.isArray(d.cameraPresets) ? d.cameraPresets.length : 0;
    const camOpen = getCamDrawerOpen();
    const camHtml = CAMERA_PRESETS.map((c) => {
      const on = Array.isArray(d.cameraPresets) && d.cameraPresets.includes(c.id);
      return `<button type="button" class="cs-cam-pill ${on ? "is-on" : ""}" data-inline-cam="${c.id}" data-node-id="${esc(node.id)}">${esc(c.label)}</button>`;
    }).join("");

    return `
      <div class="cs-inline-params" data-inline-stop="1">
        ${thumbsHtml ? `<div class="cs-inline-thumbs">${thumbsHtml}</div>` : ""}
        <div class="cs-inline-links">
          <span>已连入：${linkedImgs.length} 张参考图 · ${linkedPrompts.length ? `${linkedPrompts.length} 提示词` : "未接提示词"} · ${linkedAudios.length} 音频</span>
        </div>
        <div class="cs-inline-row">
          <label class="cs-inline-field">
            <span>视频引擎</span>
            <select class="cs-input" data-inline-field="engine" data-node-id="${esc(node.id)}">${engineOpts}</select>
          </label>
          <label class="cs-inline-field">
            <span>时长 (秒)</span>
            <input type="number" min="3" max="30" class="cs-input" data-inline-field="duration" data-node-id="${esc(node.id)}" value="${esc(String(curDur))}" />
          </label>
        </div>
        ${modelOrWfHtml}
        <div class="cs-inline-row">
          <label class="cs-inline-field">
            <span>画幅比例</span>
            <select class="cs-input" data-inline-field="aspect" data-node-id="${esc(node.id)}">
              ${["9:16", "16:9", "1:1", "3:4", "4:3"].map((r) => `<option value="${r}" ${r === curAspect ? "selected" : ""}>${r}</option>`).join("")}
            </select>
          </label>
          <label class="cs-inline-field">
            <span>清晰度</span>
            <select class="cs-input" data-inline-field="resolution" data-node-id="${esc(node.id)}">
              ${["480p", "720p", "1080p"].map((r) => `<option value="${r}" ${r === curRes ? "selected" : ""}>${r}</option>`).join("")}
            </select>
          </label>
        </div>
        <div class="cs-inline-field">
          <div class="cs-cam-head">
            <span>运镜快捷胶囊${camSelectedCount > 0 ? `（已选 ${camSelectedCount}）` : ""}</span>
            <button type="button" class="cs-cam-toggle-btn" data-toggle-inline-cam="1">${camOpen ? "收起" : "展开"}</button>
          </div>
          <div class="cs-cam-grid${camOpen ? "" : " is-collapsed"}">${camHtml}</div>
        </div>
        <label class="cs-inline-field">
          <span>视频提示词</span>
          <textarea class="cs-input" data-inline-field="prompt" data-node-id="${esc(node.id)}" placeholder="填写或补充视频生成提示词...">${esc(d.prompt || "")}</textarea>
        </label>
      </div>
    `;
  }

  function getStatusBadge(node) {
    const d = node.data || {};
    const st = d.status || "idle";
    if (st === "running" || st === "queued") {
      const pct = Number(d.progress) > 0 ? ` ${Math.round(d.progress)}%` : "";
      return { text: `${st === "queued" ? "排队" : "生成中"}${pct}`, cls: "is-running" };
    }
    if (st === "done") return { text: "已完成", cls: "is-done" };
    if (st === "error") return { text: "失败", cls: "is-error" };
    if (NODE_META[node.type] && NODE_META[node.type].beta) return { text: "BETA", cls: "" };
    return { text: "就绪", cls: "" };
  }

  function renderNodeBodyHtml(node) {
    const d = node.data || {};
    if (node.type === "video") {
      const rawAspect = String(d.aspect || "9:16").trim();
      const aspectCls =
        rawAspect === "1:1"
          ? "is-square"
          : rawAspect === "16:9" || rawAspect === "3:2" || rawAspect === "4:3"
            ? "is-landscape"
            : "is-portrait";
      let mediaHtml = "";
      if (d.videoPath) {
        const isActivePlayer = state.activeVideoNodeIds.includes(node.id);
        if (isActivePlayer) {
          mediaHtml = `<div class="cs-media-frame ${aspectCls}"><video src="${esc(toFileUrl(d.videoPath))}" controls playsinline preload="metadata" draggable="true" data-drag-video="${esc(d.videoPath)}"></video></div>`;
        } else {
          mediaHtml = `<div class="cs-media-frame ${aspectCls}" data-activate-video="${esc(node.id)}" style="cursor:grab;" title="单击播放视频 · 按住可拖动节点"><div class="cs-media-placeholder"><div style="font-size:24px;margin-bottom:2px;">▶</div><div style="font-size:11px;">${esc(baseName(d.videoPath))}</div></div></div>`;
        }
      } else {
        const statusTxt = d.status === "running" || d.status === "queued" ? (d.stageLabel || "生成中...") : "";
        mediaHtml = `<div class="cs-media-frame is-empty cs-media-minimal cs-video-clean"><div class="cs-media-placeholder"><svg class="cs-video-clean-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5" width="14.5" height="14" rx="2.6"/><path d="m17 9.8 4.5-2.8v10L17 14.2"/><polygon points="8.4 9.5 12.6 12 8.4 14.5" fill="currentColor" stroke="none" opacity="0.72"/></svg>${statusTxt ? `<div style="font-size:11px;margin-top:6px;">${esc(statusTxt)}</div>` : ""}</div></div>`;
      }
      const isBusy = d.status === "running" || d.status === "queued";
      const rerunStageHtml =
        d.videoPath && isBusy
          ? `<div style="font-size:11px;color:var(--muted);padding:4px 2px 0;text-align:center;">${esc(d.stageLabel || "生成中...")}</div>`
          : "";
      const progressHtml = isBusy
        ? `<div class="cs-progress-bar"><div class="cs-progress-fill" style="transform:scaleX(${Math.max(0.05, Math.min(1, (Number(d.progress) || 5) / 100))})"></div></div>`
        : "";
      const errHtml = d.errorMsg ? `<div style="color:var(--red);font-size:11px;line-height:1.35;">${esc(d.errorMsg)}</div>` : "";
      const inlineParamsHtml =
        getVideoParamsMode() === "inline" ? renderInlineVideoParamsHtml(node) : renderSidebarLinkedThumbsHtml(node);
      return `
        ${mediaHtml}
        ${rerunStageHtml}
        ${progressHtml}
        ${inlineParamsHtml}
        ${errHtml}
      `;
    }

    if (node.type === "image") {
      const isBusy = d.status === "running" || d.status === "queued";
      const statusTxt = isBusy ? (d.stageLabel || "生成中...") : "";
      const progressHtml = isBusy
        ? `<div class="cs-progress-bar"><div class="cs-progress-fill" style="transform:scaleX(${Math.max(0.05, Math.min(1, (Number(d.progress) || 5) / 100))})"></div></div>`
        : "";
      if (d.filePath) {
        const fname = baseName(d.filePath) || node.title || "";
        return `
          <div class="cs-media-frame is-auto-img is-pure-img" data-preview-img="${esc(d.filePath)}" title="${esc(fname)}（双击放大 · Alt+左键秒连视频）">
            <img src="${esc(toFileUrl(d.filePath))}" alt="" draggable="false" />
            ${fname ? `<span class="cs-pure-img-caption">${esc(fname)}</span>` : ""}
          </div>
          ${statusTxt ? `<div style="font-size:11px;color:var(--muted);padding:4px 8px 0;">${esc(statusTxt)}</div>` : ""}
          ${progressHtml}
          ${d.errorMsg ? `<div style="color:var(--red);font-size:11px;padding:4px 8px;">${esc(d.errorMsg)}</div>` : ""}
        `;
      }
      return `
        <div class="cs-media-frame is-empty cs-media-minimal">
          <div class="cs-media-placeholder">
            <span class="cs-minimal-ico">🖼️</span>
            ${statusTxt ? `<div style="font-size:11px;margin-top:6px;">${esc(statusTxt)}</div>` : ""}
          </div>
        </div>
        ${progressHtml}
        ${d.errorMsg ? `<div style="color:var(--red);font-size:11px;padding:4px 8px;">${esc(d.errorMsg)}</div>` : ""}
      `;
    }

    if (node.type === "audio") {
      return `
        <div class="cs-node-preview-text ${d.filePath ? "" : "is-empty"}">
          ${d.filePath ? esc(baseName(d.filePath)) : "未导入音频"}
        </div>
        ${d.filePath ? `<audio src="${esc(toFileUrl(d.filePath))}" controls preload="metadata" style="width:100%;height:28px;"></audio>` : ""}
      `;
    }

    const preview = String(d.outputText || d.text || "").trim();
    return `<div class="cs-node-preview-text cs-preview-compact ${preview ? "" : "is-empty"}">${esc(preview ? preview.slice(0, 72) : "点击选中在右侧编辑")}</div>`;
  }

  function renderNodeFootHtml(node) {
    const d = node.data || {};
    const busy = d.status === "running" || d.status === "queued";
    if (node.type === "video") {
      const isInline = getVideoParamsMode() === "inline";
      const leftBtn = busy
        ? `<button type="button" class="cs-mini-btn is-danger" data-act="cancel" data-id="${esc(node.id)}" title="取消生成">${isInline ? "■ 停止生成" : "■"}</button>`
        : `<button type="button" class="cs-mini-btn is-primary" data-act="run-video" data-id="${esc(node.id)}" title="运行此视频节点">${isInline ? "🚀 提交生成视频" : "▶"}</button>`;
      const rightBtns = d.videoPath
        ? `<button type="button" class="cs-mini-btn" data-act="open-dir" data-id="${esc(node.id)}" title="在文件夹中定位">${isInline ? "📂 输出目录" : "📂"}</button>
           <button type="button" class="cs-mini-btn" data-act="preview-video" data-id="${esc(node.id)}" title="全屏预览">🔍</button>`
        : "";
      return `${leftBtn}${rightBtns ? `<div style="display:flex;gap:4px;">${rightBtns}</div>` : ""}`;
    }
    return "";
  }

  function renderNodes() {
    const layer = document.getElementById("csNodesLayer");
    const emptyGuide = document.getElementById("csEmptyGuide");
    if (!layer) return;
    if (emptyGuide) emptyGuide.style.display = state.nodes.length === 0 ? "block" : "none";

    const frag = document.createDocumentFragment();
    for (const node of state.nodes) {
      const meta = NODE_META[node.type] || NODE_META.video;
      const badge = getStatusBadge(node);
      const isPureImg = node.type === "image" && Boolean(node.data && node.data.filePath);
      const showBadge =
        !isPureImg &&
        node.data &&
        (node.data.status === "running" || node.data.status === "queued" || node.data.status === "error" || (node.type === "video" && node.data.status === "done"));
      const footHtml = renderNodeFootHtml(node);
      const el = document.createElement("div");
      const isInlineVideo = node.type === "video" && getVideoParamsMode() === "inline";
      el.className = `cs-node${isPureImg ? " is-pure-image-node" : ""}${isInlineVideo ? " is-inline-params" : ""}${state.selectedIds.has(node.id) ? " is-selected" : ""}${node.data && (node.data.status === "running" || node.data.status === "queued") ? " is-running" : ""}${node.data && node.data.status === "error" ? " is-error" : ""}`;
      el.setAttribute("data-node-id", node.id);
      el.style.transform = `translate3d(${node.x}px, ${node.y}px, 0)`;

      el.innerHTML = `
        ${meta.hasIn ? `<span class="cs-port cs-port-in" data-port="in" data-node-id="${esc(node.id)}" title="画面/提示词输入端口（松开连线到此）"></span>` : ""}
        ${meta.hasAudioIn ? `<span class="cs-port cs-port-in cs-port-audio-in" data-port="in" data-port-kind="audio" data-node-id="${esc(node.id)}" title="音频输入端口（接入音频节点跑对口型 / 唱歌 / 配音）"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg></span>` : ""}
        ${meta.hasOut ? `<span class="cs-port cs-port-out" data-port="out" data-node-id="${esc(node.id)}" title="输出端口（按住拖到下一节点）"></span>` : ""}
        ${
          isPureImg
            ? ""
            : `<div class="cs-node-head" data-drag-head="${esc(node.id)}">
                <div class="cs-node-title-wrap">
                  <span class="cs-node-icon">${meta.icon}</span>
                  <span class="cs-node-title">${esc(node.title || meta.label)}</span>
                </div>
                ${showBadge ? `<span class="cs-node-badge ${badge.cls}">${esc(badge.text)}</span>` : ""}
              </div>`
        }
        <div class="cs-node-body${isPureImg ? " is-pure-img-body" : ""}">${renderNodeBodyHtml(node)}</div>
        ${footHtml ? `<div class="cs-node-foot">${footHtml}</div>` : ""}
      `;
      frag.appendChild(el);
    }
    layer.innerHTML = "";
    layer.appendChild(frag);
    // 纯图节点图片加载完会收缩到真实宽度，同步刷新一次连线端点确保严丝合缝贴齐
    layer.querySelectorAll(".is-pure-image-node img").forEach((im) => {
      if (im.complete) return;
      im.addEventListener("load", () => requestAnimationFrame(() => renderWires()), { once: true });
    });
  }

  const WIRE_STYLE_KEY = "h3_canvas_wire_style";

  function getWireStyle() {
    try {
      const v = localStorage.getItem(WIRE_STYLE_KEY);
      return v === "bus" ? "bus" : "bezier";
    } catch {
      return "bezier";
    }
  }

  function setWireStyle(style) {
    const val = style === "bus" ? "bus" : "bezier";
    try {
      localStorage.setItem(WIRE_STYLE_KEY, val);
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("canvas_nodes_ui.js:setWireStyle", _swallowErr); }
    const sel = document.getElementById("cfgCanvasWireStyle");
    if (sel && sel.value !== val) sel.value = val;
    renderWires();
    if (NS.toast) {
      NS.toast(val === "bus" ? "自由画布连线已切换为：电路板总线 (90° 圆角)" : "自由画布连线已切换为：柔和弧线", "success");
    }
  }

  function bezierPath(x1, y1, x2, y2) {
    const dx = Math.max(60, Math.abs(x2 - x1) * 0.5);
    return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
  }

  function roundedOrthoPath(x1, y1, x2, y2, r = 12) {
    if (x2 <= x1 + 36) return bezierPath(x1, y1, x2, y2);
    if (Math.abs(y2 - y1) < 2) return `M ${x1} ${y1} L ${x2} ${y2}`;
    const midX = Math.max(x1 + 24, x2 - 58);
    const dir = y2 > y1 ? 1 : -1;
    const rr = Math.min(r, Math.abs(y2 - y1) / 2, Math.abs(midX - x1) / 2, Math.abs(x2 - midX) / 2);
    return `M ${x1} ${y1} L ${midX - rr} ${y1} Q ${midX} ${y1} ${midX} ${y1 + dir * rr} L ${midX} ${y2 - dir * rr} Q ${midX} ${y2} ${midX + rr} ${y2} L ${x2} ${y2}`;
  }

  function computeWirePath(x1, y1, x2, y2) {
    return getWireStyle() === "bus" ? roundedOrthoPath(x1, y1, x2, y2) : bezierPath(x1, y1, x2, y2);
  }

  function getNodeWidth(node) {
    if (!node) return 276;
    try {
      const el = document.querySelector(`#csNodesLayer .cs-node[data-node-id="${node.id}"]`);
      if (el && el.offsetWidth > 40) return el.offsetWidth;
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("canvas_nodes_ui.js:getNodeWidth", _swallowErr); }
    return Number(node._w) || 276;
  }

  function renderWires(previewLine = null) {
    const svg = document.getElementById("csWiresSvg");
    if (!svg) return;
    const baseParts = [];
    const flowParts = [];
    let flowIdx = 0;

    for (const e of state.edges) {
      const from = state.nodes.find((n) => n.id === e.from);
      const to = state.nodes.find((n) => n.id === e.to);
      if (!from || !to) continue;
      const x1 = from.x + getNodeWidth(from);
      const y1 = from.y + 29;
      const x2 = to.x;
      const isAudioWire = from.type === "audio" && to.type === "video";
      const y2 = isAudioWire ? to.y + 76.5 : to.y + 29;
      const d = computeWirePath(x1, y1, x2, y2);
      const isFlowing = Boolean(
        to.data && (to.data.status === "running" || to.data.status === "queued")
      );
      if (!isFlowing) {
        baseParts.push(`<path class="cs-wire-path${isAudioWire ? " is-audio-wire" : ""}" data-edge-id="${esc(e.id)}" d="${d}"><title>${isAudioWire ? "音频对口型连线（点击断开）" : "点击断开连线"}</title></path>`);
      } else {
        const safeId = String(e.id || flowIdx).replace(/[^a-zA-Z0-9_-]/g, "_");
        const pathId = `cswp_${safeId}`;
        const beginSec = -(flowIdx * 0.65).toFixed(2);
        flowIdx++;
        baseParts.push(`<path id="${pathId}" class="cs-wire-path is-flowing-base${isAudioWire ? " is-audio-wire" : ""}" data-edge-id="${esc(e.id)}" d="${d}"><title>${isAudioWire ? "音频对口型连线（点击断开）" : "点击断开连线"}</title></path>`);
        flowParts.push(
          `<rect class="cs-wire-comet-needle" x="-48" y="-1.4" width="48" height="2.8" rx="1.4" fill="url(#${isAudioWire ? "csWireCometGradAudio" : "csWireCometGrad"})">` +
            `<animateMotion dur="3.8s" begin="${beginSec}s" repeatCount="indefinite" rotate="auto"><mpath href="#${pathId}" /></animateMotion>` +
          `</rect>`
        );
      }
    }

    if (previewLine) {
      flowParts.push(`<path class="cs-wire-preview" d="${bezierPath(previewLine.x1, previewLine.y1, previewLine.x2, previewLine.y2)}"></path>`);
    }

    const defsHtml = flowIdx > 0
      ? `<defs>` +
        `<linearGradient id="csWireCometGrad" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="var(--blue-bright)" stop-opacity="0" /><stop offset="48%" stop-color="var(--blue-bright)" stop-opacity="0.28" /><stop offset="86%" stop-color="var(--blue-bright)" stop-opacity="0.85" /><stop offset="100%" stop-color="var(--text)" stop-opacity="1" /></linearGradient>` +
        `<linearGradient id="csWireCometGradAudio" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="#A855F7" stop-opacity="0" /><stop offset="48%" stop-color="#A855F7" stop-opacity="0.32" /><stop offset="86%" stop-color="#C084FC" stop-opacity="0.9" /><stop offset="100%" stop-color="#FAF5FF" stop-opacity="1" /></linearGradient>` +
        `</defs>`
      : "";

    svg.innerHTML = defsHtml + baseParts.join("") + flowParts.join("");
  }

  function ensureImgPickerDrawer() {
    let el = document.getElementById("csImgPickerDrawer");
    if (!el) {
      const host = document.getElementById("canvasStudioRoot") || document.body;
      if (!host) return null;
      el = document.createElement("div");
      el.id = "csImgPickerDrawer";
      el.className = "cs-img-picker-drawer";
      el.setAttribute("role", "dialog");
      el.setAttribute("aria-label", "选择画布图片");
      el.hidden = true;
      el.style.display = "none";
      host.appendChild(el);
    }
    return el;
  }

  function hideImgPickerDrawer(el) {
    const target = el || document.getElementById("csImgPickerDrawer");
    if (!target) return;
    target.hidden = true;
    target.style.display = "none";
  }

  // ==================== 右侧悬浮属性检查器（全 6 引擎配置） ====================
  function renderInspector() {
    const panel = document.getElementById("csInspector");
    const titleEl = document.getElementById("csInspectorTitle");
    const bodyEl = document.getElementById("csInspectorBody");
    if (!panel || !bodyEl) return;

    const node = state.nodes.find((n) => n.id === state.selectedNodeId);
    const pickerDrawer = ensureImgPickerDrawer();
    if (!node || !state.inspectorOpen || (node.type === "video" && getVideoParamsMode() === "inline")) {
      panel.classList.add("is-closed");
      hideImgPickerDrawer(pickerDrawer);
      return;
    }
    if (node.type !== "video") {
      hideImgPickerDrawer(pickerDrawer);
    }
    panel.classList.remove("is-closed");
    const meta = NODE_META[node.type] || NODE_META.video;
    if (titleEl) {
      titleEl.innerHTML = `${meta.icon} ${esc(node.title || meta.label)}${meta.beta ? ' <span class="cs-beta-tag">BETA</span>' : ""}`;
    }

    const d = node.data || {};
    let html = `
      <label class="cs-field">
        <span>节点名称</span>
        <input type="text" class="cs-input" id="csInspTitle" value="${esc(node.title || "")}" />
      </label>
    `;

    if (node.type === "video") {
      const eng = d.engine || "flow";
      const engineOpts = VIDEO_ENGINES.map((e) => `<option value="${e.value}" ${e.value === eng ? "selected" : ""}>${esc(e.label)}</option>`).join("");
      html += `
        <label class="cs-field">
          <span>视频算力引擎（全 7 通道打通）</span>
          <select class="cs-input" id="csInspEngine">${engineOpts}</select>
        </label>
      `;

      if (eng === "higgsfield") {
        const curModel = HIGGSFIELD_VIDEO_MODELS.includes(d.model) ? d.model : HIGGSFIELD_VIDEO_MODELS[0];
        const curRes = ["480p", "720p", "1080p"].includes(d.resolution) ? d.resolution : "720p";
        const hfPool = state.pool && state.pool.higgsfield ? state.pool.higgsfield : { idle: 0, total: 0 };
        const hfOnline = Number(hfPool.total || 0) > 0;
        const hfStatusColor = hfOnline ? (hfPool.idle > 0 ? "#16a34a" : "#2563eb") : "#64748b";
        const hfStatusText = hfOnline
          ? hfPool.idle > 0
            ? `Higgsfield 助手已连接（空闲 ${hfPool.idle} / 在线 ${hfPool.total}）`
            : `Higgsfield 助手跑片中（在线 ${hfPool.total}）`
          : "未检测到 Higgsfield 助手（请在 higgsfield.ai 打开右侧助手点连接）";
        html += `
          <div style="display:flex;align-items:center;gap:6px;padding:6px 10px;border-radius:8px;background:rgba(15,23,42,0.05);border:1px solid rgba(15,23,42,0.1);font-size:11.5px;color:${hfStatusColor};font-weight:600;">
            <span style="width:7px;height:7px;border-radius:50%;background:${hfStatusColor};flex-shrink:0;"></span>
            <span>${esc(hfStatusText)}</span>
          </div>
          <label class="cs-field">
            <span>Higgsfield 模型（默认跟随网页）</span>
            <select class="cs-input" id="csInspModel">
              ${HIGGSFIELD_VIDEO_MODELS.map((m) => `<option value="${esc(m)}" ${m === curModel ? "selected" : ""}>${esc(m)}</option>`).join("")}
            </select>
          </label>
          <div class="cs-field-row">
            <label class="cs-field">
              <span>清晰度</span>
              <select class="cs-input" id="csInspResolution">
                ${["480p", "720p", "1080p"].map((r) => `<option value="${r}" ${r === curRes ? "selected" : ""}>${r.toUpperCase()}</option>`).join("")}
              </select>
            </label>
            <label class="cs-field">
              <span>时长 (5~15秒)</span>
              <input type="number" min="4" max="30" class="cs-input" id="csInspDuration" value="${esc(String(d.duration || 10))}" />
            </label>
          </div>
          <label class="cs-field">
            <span>画幅比例</span>
            <select class="cs-input" id="csInspAspect">
              ${["9:16", "16:9", "1:1", "3:4", "4:3"].map((r) => `<option value="${r}" ${r === (d.aspect || "9:16") ? "selected" : ""}>${r}</option>`).join("")}
            </select>
          </label>
          <label class="cs-toggle-row" title="开启后提交前强制核对 Higgsfield 网页 Unlimited 无限模式，防止误扣积分">
            <span>Unlimited 无限防扣费保护</span>
            <input type="checkbox" id="csInspUnlimited" ${d.unlimitedMode !== false ? "checked" : ""} />
          </label>
        `;
      } else if (eng === "dreamina") {
        const curModel = DREAMINA_VIDEO_MODELS.includes(d.model) ? d.model : DREAMINA_VIDEO_MODELS[0];
        const curRef = DREAMINA_REF_MODES.some((r) => r.value === d.refMode) ? d.refMode : "auto";
        const curRes = ["480p", "720p", "1080p"].includes(d.resolution) ? d.resolution : "480p";
        html += `
          <label class="cs-field">
            <span>Dreamina 官网模型</span>
            <select class="cs-input" id="csInspModel">
              ${DREAMINA_VIDEO_MODELS.map((m) => `<option value="${esc(m)}" ${m === curModel ? "selected" : ""}>${esc(m)}</option>`).join("")}
            </select>
          </label>
          <label class="cs-field">
            <span>参考生成模式</span>
            <select class="cs-input" id="csInspRefMode">
              ${DREAMINA_REF_MODES.map((r) => `<option value="${r.value}" ${r.value === curRef ? "selected" : ""}>${esc(r.label)}</option>`).join("")}
            </select>
          </label>
          <div class="cs-field-row">
            <label class="cs-field">
              <span>清晰度</span>
              <select class="cs-input" id="csInspResolution">
                ${["480p", "720p", "1080p"].map((r) => `<option value="${r}" ${r === curRes ? "selected" : ""}>${r.toUpperCase()}</option>`).join("")}
              </select>
            </label>
            <label class="cs-field">
              <span>时长 (4~30秒)</span>
              <input type="number" min="4" max="30" class="cs-input" id="csInspDuration" value="${esc(String(d.duration || 10))}" />
            </label>
          </div>
          <label class="cs-field">
            <span>画幅比例</span>
            <select class="cs-input" id="csInspAspect">
              ${["9:16", "16:9", "1:1", "3:4", "4:3"].map((r) => `<option value="${r}" ${r === (d.aspect || "9:16") ? "selected" : ""}>${r}</option>`).join("")}
            </select>
          </label>
          <label class="cs-toggle-row" title="活动期内开启 0 积分无限生成；活动结束后关闭即可按正常积分生成">
            <span>♾️ Unlimited 无限模式（活动开关）</span>
            <input type="checkbox" id="csInspUnlimited" ${d.unlimitedMode ? "checked" : ""} />
          </label>
          <label class="cs-toggle-row" title="开启后由 Dreamina 同步生成匹配视频的原声音频">
            <span>同步生成原声音频</span>
            <input type="checkbox" id="csInspGenAudio" ${d.generateAudio !== false ? "checked" : ""} />
          </label>
        `;
      } else if (eng === "flow") {
        const curModel = FLOW_VIDEO_MODELS.includes(d.model) ? d.model : FLOW_VIDEO_MODELS[0];
        const isOmni = /^Omni/i.test(curModel);
        const curRef = FLOW_REF_MODES.some((r) => r.value === d.refMode) ? d.refMode : "ingredients";
        const curRes = isOmni && d.resolution === "360p" ? "360p" : "720p";
        const curDur = isOmni ? Math.max(3, Math.min(10, Number(d.duration) || 8)) : 8;
        const curBatch = Math.max(1, Math.min(4, Number(d.batchCount || 1) || 1));
        html += `
          <label class="cs-field">
            <span>Google Flow 官网模型</span>
            <select class="cs-input" id="csInspModel">
              ${FLOW_VIDEO_MODELS.map((m) => `<option value="${esc(m)}" ${m === curModel ? "selected" : ""}>${esc(m)}</option>`).join("")}
            </select>
          </label>
          <div class="cs-field-row">
            <label class="cs-field">
              <span>生成模式</span>
              <select class="cs-input" id="csInspRefMode">
                ${FLOW_REF_MODES.map((r) => `<option value="${r.value}" ${r.value === curRef ? "selected" : ""}>${esc(r.label)}</option>`).join("")}
              </select>
            </label>
            <label class="cs-field">
              <span>视频分辨率</span>
              <select class="cs-input" id="csInspResolution">
                <option value="720p" ${curRes === "720p" ? "selected" : ""}>720p</option>
                ${isOmni ? `<option value="360p" ${curRes === "360p" ? "selected" : ""}>360p（省点）</option>` : ""}
              </select>
            </label>
          </div>
          <div class="cs-field-row">
            <label class="cs-field">
              <span>${isOmni ? "时长 (3~10秒)" : "时长 (Veo 固定 8s)"}</span>
              <input type="number" min="${isOmni ? 3 : 8}" max="${isOmni ? 10 : 8}" class="cs-input" id="csInspDuration" value="${esc(String(curDur))}" ${isOmni ? "" : "readonly"} />
            </label>
            <label class="cs-field">
              <span>画幅比例</span>
              <select class="cs-input" id="csInspAspect">
                ${["9:16", "16:9"].map((r) => `<option value="${r}" ${r === (d.aspect || "9:16") ? "selected" : ""}>${r}</option>`).join("")}
              </select>
            </label>
          </div>
          <label class="cs-field">
            <span>单次并发条数 (Outputs)</span>
            <select class="cs-input" id="csInspBatchCount">
              ${FLOW_BATCH_COUNTS.map((c) => `<option value="${c}" ${c === curBatch ? "selected" : ""}>x${c} 条</option>`).join("")}
            </select>
          </label>
        `;
      } else if (eng === "rh_enhanced") {
        const curCreate = RH_ENHANCED_CREATION_MODES.some((m) => m.value === d.creationMode) ? d.creationMode : "multimodal";
        const curAudio = RH_ENHANCED_AUDIO_MODES.some((m) => m.value === d.audioMode) ? d.audioMode : "native";
        const curDur = Math.max(5, Math.min(15, Number(d.duration) || 8));
        const curBatch = Math.max(1, Math.min(4, Number(d.batchCount || 1) || 1));
        html += `
          <div class="cs-field">
            <span>官网直连模型</span>
            <div class="cs-input" style="opacity:0.86;">Minimax H3-RH Enhanced（非 ComfyUI 工作流）</div>
          </div>
          <label class="cs-field">
            <span>创作模式 (Creation Mode)</span>
            <select class="cs-input" id="csInspCreationMode">
              ${RH_ENHANCED_CREATION_MODES.map((m) => `<option value="${m.value}" ${m.value === curCreate ? "selected" : ""}>${esc(m.label)}</option>`).join("")}
            </select>
          </label>
          <div class="cs-field-row" style="grid-template-columns: minmax(0, 1.55fr) minmax(0, 0.85fr);">
            <label class="cs-field">
              <span>音频模式</span>
              <select class="cs-input" id="csInspAudioMode">
                ${RH_ENHANCED_AUDIO_MODES.map((m) => `<option value="${m.value}" ${m.value === curAudio ? "selected" : ""}>${esc(m.label)}</option>`).join("")}
              </select>
            </label>
            <label class="cs-field">
              <span>时长 (5~15秒)</span>
              <input type="number" min="5" max="15" class="cs-input" id="csInspDuration" value="${esc(String(curDur))}" />
            </label>
          </div>
          <div class="cs-field-row">
            <label class="cs-field">
              <span>画幅比例</span>
              <select class="cs-input" id="csInspAspect">
                ${["9:16", "16:9", "1:1"].map((r) => `<option value="${r}" ${r === (d.aspect || "9:16") ? "selected" : ""}>${r}</option>`).join("")}
              </select>
            </label>
            <label class="cs-field">
              <span>单次生成数</span>
              <select class="cs-input" id="csInspBatchCount">
                ${FLOW_BATCH_COUNTS.map((c) => `<option value="${c}" ${c === curBatch ? "selected" : ""}>x${c} 条</option>`).join("")}
              </select>
            </label>
          </div>
          <label class="cs-toggle-row" title="仅消耗各席位每日免费视频额度，用完即停，绝不扣 RH 币余额">
            <span>仅用每日免费福利（不扣余额）</span>
            <input type="checkbox" id="csInspPreferFree" ${d.preferFreeOnly ? "checked" : ""} />
          </label>
        `;
      } else {
        const wfList = Array.isArray(state.workflows) && state.workflows.length ? state.workflows : [{ name: d.workflowName || "默认工作流" }];
        const isRhWorkflow = eng === "rh_web" || eng === "rh_api";
        const curTier = d.instanceType || "default";
        html += `
          <label class="cs-field">
            <span>工作流模板</span>
            <select class="cs-input" id="csInspWorkflow">
              ${wfList.map((w) => `<option value="${esc(w.name)}" ${w.name === d.workflowName ? "selected" : ""}>${esc(w.name)}</option>`).join("")}
            </select>
          </label>
          ${
            isRhWorkflow
              ? `<div class="cs-field">
                  <span>RH 算力档位（官网右上角执行按钮）</span>
                  <div class="cs-tier-grid">
                    ${RH_INSTANCE_TIERS.map(
                      (t) => `<button type="button" class="cs-tier-btn is-${t.value} ${curTier === t.value ? "is-on" : ""}" data-rh-tier="${t.value}">
                        <span class="cs-tier-name">${esc(t.label)}</span>
                        <span class="cs-tier-sub">${esc(t.sub)}</span>
                      </button>`
                    ).join("")}
                  </div>
                </div>`
              : ""
          }
          <div class="cs-field-row">
            <label class="cs-field">
              <span>时长 (秒)</span>
              <input type="number" min="4" max="15" class="cs-input" id="csInspDuration" value="${esc(String(d.duration || 8))}" />
            </label>
            <label class="cs-field">
              <span>画幅比例</span>
              <select class="cs-input" id="csInspAspect">
                ${["9:16", "16:9", "1:1"].map((r) => `<option value="${r}" ${r === (d.aspect || "9:16") ? "selected" : ""}>${r}</option>`).join("")}
              </select>
            </label>
          </div>
        `;
      }

      const linkedImgEdges = state.edges.filter((e) => {
        if (e.to !== node.id) return false;
        const src = state.nodes.find((n) => n.id === e.from);
        return Boolean(src && src.type === "image");
      });
      const pickerOpen = Boolean(state.inspImgPickerOpen);

      html += `
        <label class="cs-field">
          <span>补充提示词（自动拼接上游提示词节点）</span>
          <textarea class="cs-textarea" id="csInspPrompt" placeholder="可直接填写英文/中文视频提示词，或连线左侧提示词节点...">${esc(d.prompt || "")}</textarea>
        </label>
        <div class="cs-field cs-img-picker-field">
          <div class="cs-img-picker-bar">
            <button type="button" class="cs-tbtn cs-img-picker-toggle ${pickerOpen ? "is-active" : ""}" id="csInspToggleImgPicker">
              选择画布图片 (${linkedImgEdges.length})
            </button>
            <span class="cs-img-picker-hint" title="选中视频节点时，按住 Alt + 鼠标左键点击画布上的图片也可秒连或断开">Alt+左键</span>
          </div>
        </div>
        <div class="cs-field">
          <div class="cs-cam-head">
            <span>运镜快捷胶囊${Array.isArray(d.cameraPresets) && d.cameraPresets.length > 0 ? `（已选 ${d.cameraPresets.length}）` : ""}</span>
            <button type="button" class="cs-cam-toggle-btn" id="csInspCamToggleBtn">${getCamDrawerOpen() ? "收起" : "展开"}</button>
          </div>
          <div class="cs-cam-grid${getCamDrawerOpen() ? "" : " is-collapsed"}" id="csInspCamGrid">
            ${CAMERA_PRESETS.map((c) => {
              const on = Array.isArray(d.cameraPresets) && d.cameraPresets.includes(c.id);
              return `<button type="button" class="cs-cam-pill ${on ? "is-on" : ""}" data-cam-id="${c.id}">${esc(c.label)}</button>`;
            }).join("")}
          </div>
        </div>
      `;
    } else if (node.type === "image") {
      const eng = d.engine || "flow";
      const curImgModel =
        eng === "dreamina"
          ? DREAMINA_IMAGE_MODELS.includes(d.model)
            ? d.model
            : DREAMINA_IMAGE_MODELS[0]
          : FLOW_IMAGE_MODELS.includes(d.model)
            ? d.model
            : FLOW_IMAGE_MODELS[0];
      html += `
        <label class="cs-field">
          <span>生图引擎</span>
          <select class="cs-input" id="csInspImgEngine">
            ${IMAGE_ENGINES.map((e) => `<option value="${e.value}" ${e.value === eng ? "selected" : ""}>${esc(e.label)}</option>`).join("")}
          </select>
        </label>
        ${
          eng === "flow"
            ? `<div class="cs-field-row">
                <label class="cs-field">
                  <span>Flow 生图模型</span>
                  <select class="cs-input" id="csInspImgModel">
                    ${FLOW_IMAGE_MODELS.map((m) => `<option value="${esc(m)}" ${m === curImgModel ? "selected" : ""}>${esc(m)}</option>`).join("")}
                  </select>
                </label>
                <label class="cs-field">
                  <span>图片分辨率</span>
                  <select class="cs-input" id="csInspImgSize">
                    ${["1K", "2K", "4K"].map((sz) => `<option value="${sz}" ${sz === (d.imageSize || "2K") ? "selected" : ""}>${sz}</option>`).join("")}
                  </select>
                </label>
              </div>
              <div class="cs-field-row">
                <label class="cs-field">
                  <span>画幅比例</span>
                  <select class="cs-input" id="csInspImgAspect">
                    ${["9:16", "16:9"].map((r) => `<option value="${r}" ${r === (d.aspectRatio || "9:16") ? "selected" : ""}>${r}</option>`).join("")}
                  </select>
                </label>
                <label class="cs-field">
                  <span>单次出图数</span>
                  <select class="cs-input" id="csInspBatchCount">
                    ${FLOW_BATCH_COUNTS.map((c) => `<option value="${c}" ${c === Math.max(1, Math.min(4, Number(d.batchCount || 1) || 1)) ? "selected" : ""}>x${c} 张</option>`).join("")}
                  </select>
                </label>
              </div>`
            : eng === "dreamina"
              ? `<div class="cs-field-row">
                  <label class="cs-field">
                    <span>Seedream 模型</span>
                    <select class="cs-input" id="csInspImgModel">
                      ${DREAMINA_IMAGE_MODELS.map((m) => `<option value="${esc(m)}" ${m === curImgModel ? "selected" : ""}>${esc(m)}</option>`).join("")}
                    </select>
                  </label>
                  <label class="cs-field">
                    <span>分辨率</span>
                    <select class="cs-input" id="csInspImgSize">
                      ${["1K", "2K", "4K"].map((sz) => `<option value="${sz}" ${sz === (d.imageSize || "2K") ? "selected" : ""}>${sz}</option>`).join("")}
                    </select>
                  </label>
                </div>
                <label class="cs-toggle-row" title="活动期内开启 0 积分无限生图；活动结束后关闭即可使用正常积分">
                  <span>♾️ Unlimited 无限模式（活动开关）</span>
                  <input type="checkbox" id="csInspUnlimited" ${d.unlimitedMode ? "checked" : ""} />
                </label>`
              : ""
        }
        ${
          eng === "flow"
            ? `<label class="cs-field">
                <span>风格预设</span>
                <select class="cs-input" id="csInspImgStyle">
                  ${IMAGE_STYLES.map((s) => `<option value="${esc(s)}" ${s === d.style ? "selected" : ""}>${esc(s)}</option>`).join("")}
                </select>
              </label>`
            : `<div class="cs-field-row">
                <label class="cs-field">
                  <span>画幅比例</span>
                  <select class="cs-input" id="csInspImgAspect">
                    ${["9:16", "16:9", "1:1", "3:4", "4:3"].map((r) => `<option value="${r}" ${r === (d.aspectRatio || "9:16") ? "selected" : ""}>${r}</option>`).join("")}
                  </select>
                </label>
                <label class="cs-field">
                  <span>风格预设</span>
                  <select class="cs-input" id="csInspImgStyle">
                    ${IMAGE_STYLES.map((s) => `<option value="${esc(s)}" ${s === d.style ? "selected" : ""}>${esc(s)}</option>`).join("")}
                  </select>
                </label>
              </div>`
        }
        <label class="cs-field">
          <span>生图提示词</span>
          <textarea class="cs-textarea" id="csInspPrompt" placeholder="描述画面构图、人物与光影...">${esc(d.prompt || "")}</textarea>
        </label>
        <div class="cs-field" style="display:flex;flex-direction:row;gap:6px;">
          <button type="button" class="cs-tbtn" style="flex:1;justify-content:center;" id="csInspImportImgBtn">📂 导入图片</button>
          <button type="button" class="cs-tbtn cs-tbtn-accent" style="flex:1;justify-content:center;" id="csInspRunImgBtn">✨ AI 生图</button>
          ${d.filePath ? `<button type="button" class="cs-tbtn cs-tbtn-icon" id="csInspOpenImgDirBtn" title="在文件夹中定位">↗</button>` : ""}
        </div>
      `;
    } else if (node.type === "audio") {
      html += `
        <div class="cs-field">
          <span>当前音频文件</span>
          <div class="cs-input" style="word-break:break-all;">${esc(d.filePath || "尚未导入音频")}</div>
        </div>
        <div class="cs-field">
          <button type="button" class="cs-tbtn cs-tbtn-accent" style="justify-content:center;" id="csInspImportAudioBtn">📂 导入本地音频</button>
        </div>
      `;
    } else {
      html += `
        <label class="cs-field">
          <span>${node.type === "prompt" ? "原始提示词 / 想法" : "内容文本"}</span>
          <textarea class="cs-textarea" id="csInspText" style="min-height:150px;" placeholder="输入内容...">${esc(d.text || "")}</textarea>
        </label>
      `;
      if (node.type === "prompt") {
        html += `
          <label class="cs-field">
            <span>AI 润色输出（自动传给下游视频节点）</span>
            <textarea class="cs-textarea" id="csInspOutputText" style="min-height:130px;" placeholder="点击「AI 润色 (Beta)」自动生成或手动修改...">${esc(d.outputText || "")}</textarea>
          </label>
        `;
      }
    }

    html += `
      <div style="display:flex;gap:8px;margin-top:6px;">
        <button type="button" class="cs-tbtn cs-tbtn-danger" id="csInspDeleteNodeBtn" style="flex:1;justify-content:center;">删除此节点</button>
      </div>
    `;
    bodyEl.innerHTML = html;
    bindInspectorInputs(node);
  }

  function bindInspectorInputs(node) {
    const bindVal = (id, fn) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener("input", () => {
        fn(el.value);
        scheduleSave();
      });
      el.addEventListener("change", () => {
        fn(el.value);
        scheduleSave();
        renderNodes();
      });
    };

    bindVal("csInspTitle", (v) => {
      node.title = v;
    });
    bindVal("csInspPrompt", (v) => {
      node.data.prompt = v;
    });
    bindVal("csInspText", (v) => {
      node.data.text = v;
    });
    bindVal("csInspOutputText", (v) => {
      node.data.outputText = v;
    });
    bindVal("csInspDuration", (v) => {
      const isOmni = node.data.engine === "flow" && /^Omni/i.test(String(node.data.model || ""));
      const minDur = isOmni ? 3 : 4;
      const maxDur = node.data.engine === "dreamina" ? 30 : node.data.engine === "flow" ? (isOmni ? 10 : 8) : 15;
      node.data.duration = Math.max(minDur, Math.min(maxDur, Number(v) || 8));
      rememberVideoSettings(node.data);
    });
    bindVal("csInspAspect", (v) => {
      node.data.aspect = v;
      rememberVideoSettings(node.data);
    });
    const modelSel = document.getElementById("csInspModel");
    if (modelSel) {
      modelSel.addEventListener("change", () => {
        node.data.model = modelSel.value;
        if (node.data.engine === "flow") {
          const isOmni = /^Omni/i.test(node.data.model);
          if (!isOmni) {
            node.data.duration = 8;
            node.data.resolution = "720p";
          }
        }
        rememberVideoSettings(node.data);
        scheduleSave();
        renderAll();
      });
    }
    bindVal("csInspBatchCount", (v) => {
      node.data.batchCount = Math.max(1, Math.min(4, Number(v) || 1));
      if (node.type === "video") rememberVideoSettings(node.data);
    });
    bindVal("csInspCreationMode", (v) => {
      node.data.creationMode = v;
      rememberVideoSettings(node.data);
    });
    bindVal("csInspAudioMode", (v) => {
      node.data.audioMode = v;
      rememberVideoSettings(node.data);
    });
    const freeChk = document.getElementById("csInspPreferFree");
    if (freeChk) {
      freeChk.addEventListener("change", () => {
        node.data.preferFreeOnly = Boolean(freeChk.checked);
        rememberVideoSettings(node.data);
        scheduleSave();
        renderNodes();
      });
    }
    bindVal("csInspRefMode", (v) => {
      node.data.refMode = v;
      rememberVideoSettings(node.data);
    });
    bindVal("csInspResolution", (v) => {
      node.data.resolution = v;
      rememberVideoSettings(node.data);
    });
    bindVal("csInspImgModel", (v) => {
      node.data.model = v;
    });
    bindVal("csInspImgSize", (v) => {
      node.data.imageSize = v;
    });
    const unlChk = document.getElementById("csInspUnlimited");
    if (unlChk) {
      unlChk.addEventListener("change", () => {
        node.data.unlimitedMode = Boolean(unlChk.checked);
        if (node.type === "video") rememberVideoSettings(node.data);
        scheduleSave();
        renderNodes();
      });
    }
    const audChk = document.getElementById("csInspGenAudio");
    if (audChk) {
      audChk.addEventListener("change", () => {
        node.data.generateAudio = Boolean(audChk.checked);
        rememberVideoSettings(node.data);
        scheduleSave();
      });
    }
    const imgEngSel = document.getElementById("csInspImgEngine");
    if (imgEngSel) {
      imgEngSel.addEventListener("change", () => {
        node.data.engine = imgEngSel.value;
        if (imgEngSel.value === "dreamina" && !DREAMINA_IMAGE_MODELS.includes(node.data.model)) {
          node.data.model = DREAMINA_IMAGE_MODELS[0];
          node.data.imageSize = node.data.imageSize || "2K";
        } else if (imgEngSel.value === "flow" && !FLOW_IMAGE_MODELS.includes(node.data.model)) {
          node.data.model = FLOW_IMAGE_MODELS[0];
          node.data.imageSize = node.data.imageSize || "2K";
          if (!["9:16", "16:9"].includes(node.data.aspectRatio)) node.data.aspectRatio = "9:16";
        }
        scheduleSave();
        renderAll();
      });
    }
    bindVal("csInspWorkflow", (v) => {
      node.data.workflowName = v;
      const found = (state.workflows || []).find((w) => w.name === v);
      node.data.workflowId = found ? found.id || found.workflowId || "" : "";
      rememberVideoSettings(node.data);
    });
    bindVal("csInspImgAspect", (v) => {
      node.data.aspectRatio = v;
    });
    bindVal("csInspImgStyle", (v) => {
      node.data.style = v;
    });

    const engSel = document.getElementById("csInspEngine");
    if (engSel) {
      engSel.addEventListener("change", () => {
        node.data.engine = engSel.value;
        if (engSel.value === "dreamina") {
          if (!DREAMINA_VIDEO_MODELS.includes(node.data.model)) node.data.model = DREAMINA_VIDEO_MODELS[0];
          if (!DREAMINA_REF_MODES.some((r) => r.value === node.data.refMode)) node.data.refMode = "auto";
        } else if (engSel.value === "flow") {
          if (!FLOW_VIDEO_MODELS.includes(node.data.model)) node.data.model = FLOW_VIDEO_MODELS[0];
          if (!FLOW_REF_MODES.some((r) => r.value === node.data.refMode)) node.data.refMode = "ingredients";
        }
        rememberVideoSettings(node.data);
        scheduleSave();
        renderAll();
      });
    }

    document.querySelectorAll("#csInspectorBody [data-rh-tier]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tier = btn.getAttribute("data-rh-tier") || "default";
        node.data.instanceType = tier;
        rememberVideoSettings(node.data);
        scheduleSave();
        document.querySelectorAll("#csInspectorBody [data-rh-tier]").forEach((b) => {
          b.classList.toggle("is-on", b.getAttribute("data-rh-tier") === tier);
        });
        renderNodes();
      });
    });

    const camToggleBtn = document.getElementById("csInspCamToggleBtn");
    const camGridEl = document.getElementById("csInspCamGrid");
    if (camToggleBtn && camGridEl) {
      camToggleBtn.addEventListener("click", () => {
        const nextOpen = camGridEl.classList.contains("is-collapsed");
        setCamDrawerOpen(nextOpen);
        camGridEl.classList.toggle("is-collapsed", !nextOpen);
        camToggleBtn.textContent = nextOpen ? "收起" : "展开";
      });
    }

    document.querySelectorAll("#csInspectorBody [data-cam-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cid = btn.getAttribute("data-cam-id");
        const arr = Array.isArray(node.data.cameraPresets) ? [...node.data.cameraPresets] : [];
        const idx = arr.indexOf(cid);
        if (idx >= 0) arr.splice(idx, 1);
        else arr.push(cid);
        node.data.cameraPresets = arr;
        btn.classList.toggle("is-on", idx < 0);
        scheduleSave();
      });
    });

    const renderImgPickerDrawer = () => {
      const pickerDrawer = ensureImgPickerDrawer();
      if (!pickerDrawer) return;
      if (node.type !== "video" || !state.inspImgPickerOpen) {
        hideImgPickerDrawer(pickerDrawer);
        return;
      }
      const linkedEdges = state.edges.filter((e) => {
        if (e.to !== node.id) return false;
        const src = state.nodes.find((n) => n.id === e.from);
        return Boolean(src && src.type === "image");
      });
      const orderMap = new Map();
      linkedEdges.forEach((e, idx) => orderMap.set(e.from, idx + 1));
      const allImgs = state.nodes.filter((n) => n.type === "image");
      const q = String(state.inspImgPickerQuery || "").trim().toLowerCase();
      const filtered = q
        ? allImgs.filter((im) => `${im.title || ""} ${baseName(im.data && im.data.filePath)}`.toLowerCase().includes(q))
        : allImgs;
      pickerDrawer.innerHTML = `
        <div class="cs-img-drawer-head">
          <div class="cs-img-drawer-title">🖼️ 选择画布图片 <span>已连 ${linkedEdges.length} / 共 ${allImgs.length} 张</span></div>
          <button type="button" class="cs-shortcuts-close" id="csImgDrawerCloseBtn" title="收起">✕</button>
        </div>
        <div class="cs-img-drawer-search-row">
          <input type="text" class="cs-input cs-img-picker-search" id="csInspImgPickerSearch" value="${esc(state.inspImgPickerQuery || "")}" placeholder="搜分镜号/文件名..." />
        </div>
        ${
          filtered.length === 0
            ? `<div class="cs-img-picker-empty">${allImgs.length === 0 ? "画布上还没有导入图片节点" : "没有匹配的图片"}</div>`
            : `<div class="cs-img-drawer-grid">
                ${filtered
                  .map((im) => {
                    const orderNo = orderMap.get(im.id) || 0;
                    const fp = (im.data && im.data.filePath) || "";
                    const nameTxt = baseName(fp) || im.title || "图片";
                    const thumb = fp
                      ? `<img src="${esc(toFileUrl(fp))}" alt="" loading="lazy" />`
                      : `<span class="cs-img-picker-noimg">🖼️</span>`;
                    return `<button type="button" class="cs-img-pick-card ${orderNo ? "is-linked" : ""}" data-pick-img-id="${esc(im.id)}" title="${esc(nameTxt)}${orderNo ? `（已连接 #${orderNo}，点击断开）` : "（点击自动连线）"}">
                      <div class="cs-img-pick-thumb is-large">${thumb}${orderNo ? `<span class="cs-img-pick-badge">${orderNo}</span>` : ""}</div>
                      <div class="cs-img-pick-name">${esc(nameTxt)}</div>
                    </button>`;
                  })
                  .join("")}
              </div>`
        }
      `;
      pickerDrawer.hidden = false;
      pickerDrawer.style.display = "flex";

      const closeDrawerBtn = document.getElementById("csImgDrawerCloseBtn");
      if (closeDrawerBtn) {
        closeDrawerBtn.addEventListener("click", () => {
          state.inspImgPickerOpen = false;
          renderInspector();
        });
      }
      const searchInp = document.getElementById("csInspImgPickerSearch");
      if (searchInp) {
        searchInp.addEventListener("input", () => {
          state.inspImgPickerQuery = searchInp.value;
          const pos = searchInp.selectionStart;
          renderImgPickerDrawer();
          const nextInp = document.getElementById("csInspImgPickerSearch");
          if (nextInp) {
            nextInp.focus();
            if (typeof pos === "number") nextInp.setSelectionRange(pos, pos);
          }
        });
      }
      pickerDrawer.querySelectorAll("[data-pick-img-id]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const imgId = btn.getAttribute("data-pick-img-id");
          if (!imgId) return;
          const existing = state.edges.find((e) => e.from === imgId && e.to === node.id);
          if (existing) removeEdge(existing.id);
          else addEdge(imgId, node.id);
          renderNodes();
          renderWires();
          renderInspector();
        });
      });
    };

    const toggleImgPickerBtn = document.getElementById("csInspToggleImgPicker");
    if (toggleImgPickerBtn) {
      toggleImgPickerBtn.addEventListener("click", () => {
        state.inspImgPickerOpen = !state.inspImgPickerOpen;
        renderInspector();
      });
    }
    renderImgPickerDrawer();

    const inspImpImgBtn = document.getElementById("csInspImportImgBtn");
    if (inspImpImgBtn) {
      inspImpImgBtn.addEventListener("click", () => NS.handleNodeAction && NS.handleNodeAction("import-img", node.id));
    }
    const inspRunImgBtn = document.getElementById("csInspRunImgBtn");
    if (inspRunImgBtn) {
      inspRunImgBtn.addEventListener("click", () => NS.handleNodeAction && NS.handleNodeAction("run-image", node.id));
    }
    const inspOpenImgDirBtn = document.getElementById("csInspOpenImgDirBtn");
    if (inspOpenImgDirBtn) {
      inspOpenImgDirBtn.addEventListener("click", () => NS.handleNodeAction && NS.handleNodeAction("open-dir", node.id));
    }
    const inspImpAudioBtn = document.getElementById("csInspImportAudioBtn");
    if (inspImpAudioBtn) {
      inspImpAudioBtn.addEventListener("click", () => NS.handleNodeAction && NS.handleNodeAction("import-audio", node.id));
    }

    const delBtn = document.getElementById("csInspDeleteNodeBtn");
    if (delBtn) {
      delBtn.addEventListener("click", () => {
        state.selectedIds = new Set([node.id]);
        state.selectedNodeId = node.id;
        NS.removeSelectedNodes();
      });
    }
  }

  // ==================== 右键建节点菜单 ====================
  function hideContextMenu() {
    const m = document.getElementById("csContextMenu");
    if (m) m.style.display = "none";
  }

  function showContextMenu(clientX, clientY) {
    const m = document.getElementById("csContextMenu");
    if (!m) return;
    const pt = NS.screenToWorld(clientX, clientY);
    const CTX_SVGS = {
      video: '<svg class="fs-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5" width="14" height="14" rx="2.2"/><path d="m16.5 10 5-3v10l-5-3"/></svg>',
      image: '<svg class="fs-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 16-5-5-6 6-2.5-2.5L3 19"/></svg>',
      prompt: '<svg class="fs-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3-1.9 5.2L5 10l5.1 1.8L12 17l1.9-5.2L19 10l-5.1-1.8L12 3Z"/><path d="M5 19l1-2.5L8.5 15 6 14l-1-2.5L4 14l-2.5 1L4 16.5 5 19Z"/></svg>',
      audio: '<svg class="fs-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
      synopsis: '<svg class="fs-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H12v17H4.5A2.5 2.5 0 0 0 2 22V5.5Z"/><path d="M22 5.5A2.5 2.5 0 0 0 19.5 3H12v17h7.5a2.5 2.5 0 0 1 2.5 2V5.5Z"/></svg>',
      script: '<svg class="fs-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9Z"/><path d="M14 3v6h6M8 13h8M8 17h5"/></svg>',
    };
    const items = [
      { type: "video", label: "新建视频节点", kbd: "V" },
      { type: "image", label: "新建图片节点", kbd: "I" },
      { type: "prompt", label: "新建提示词节点", kbd: "P" },
      { type: "audio", label: "新建音频节点", kbd: "M" },
      { sep: true },
      { type: "synopsis", label: "故事梗概节点", kbd: "Beta" },
      { type: "script", label: "剧本分镜节点", kbd: "Beta" },
    ];
    m.innerHTML = items
      .map((it) =>
        it.sep
          ? `<div class="cs-ctx-sep"></div>`
          : `<button type="button" class="cs-ctx-item" data-ctx-add="${it.type}">${CTX_SVGS[it.type] || ""}<span style="flex:1;">${esc(it.label)}</span><span style="font-size:11px;color:var(--muted);">${esc(it.kbd)}</span></button>`
      )
      .join("");
    m.style.left = `${Math.min(window.innerWidth - 200, clientX)}px`;
    m.style.top = `${Math.min(window.innerHeight - 260, clientY)}px`;
    m.style.display = "flex";
    m.querySelectorAll("[data-ctx-add]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const type = btn.getAttribute("data-ctx-add");
        hideContextMenu();
        addNode(type, pt.x, pt.y);
      });
    });
  }

  // ==================== 节点拖拽、端口连线与点击事件代理 ====================
  function bindNodeAndWireEvents() {
    const layer = document.getElementById("csNodesLayer");
    const svg = document.getElementById("csWiresSvg");
    let nodeDrag = null;
    let suppressActivateUntil = 0;
    let draggingThumbEdgeId = "";
    let draggingThumbToId = "";

    if (svg) {
      svg.addEventListener("click", (e) => {
        const pathEl = e.target.closest ? e.target.closest(".cs-wire-path") : null;
        if (!pathEl) return;
        const edgeId = pathEl.getAttribute("data-edge-id");
        if (edgeId) removeEdge(edgeId);
      });
    }

    if (layer) {
      layer.addEventListener("mousedown", (e) => {
        const portEl = e.target.closest ? e.target.closest(".cs-port") : null;
        if (portEl) {
          e.stopPropagation();
          e.preventDefault();
          const portKind = portEl.getAttribute("data-port");
          const portSubKind = portEl.getAttribute("data-port-kind") || "";
          const nodeId = portEl.getAttribute("data-node-id");
          const node = state.nodes.find((n) => n.id === nodeId);
          if (portKind === "out" && node) {
            state.isInteracting = true;
            wireDrag = { mode: "out", fromId: nodeId, x1: node.x + getNodeWidth(node), y1: node.y + 29 };
          } else if (portKind === "in" && node) {
            const isAudioPort = portSubKind === "audio";
            // 查找连入该端口的最新一条线：拔出来可换插其他视频节点，拖到空白处松手即解除连接
            let hitIdx = -1;
            for (let i = state.edges.length - 1; i >= 0; i--) {
              const ed = state.edges[i];
              if (ed.to !== nodeId) continue;
              const src = state.nodes.find((n) => n.id === ed.from);
              if (!src) continue;
              const srcIsAudio = src.type === "audio";
              if (isAudioPort ? srcIsAudio : !srcIsAudio) {
                hitIdx = i;
                break;
              }
            }
            if (hitIdx >= 0) {
              const [detached] = state.edges.splice(hitIdx, 1);
              const fromNode = state.nodes.find((n) => n.id === detached.from);
              if (fromNode) {
                state.isInteracting = true;
                wireDrag = {
                  mode: "rewire",
                  fromId: fromNode.id,
                  x1: fromNode.x + getNodeWidth(fromNode),
                  y1: fromNode.y + 29,
                };
                const pt = NS.screenToWorld(e.clientX, e.clientY);
                renderNodes();
                renderWires({ x1: wireDrag.x1, y1: wireDrag.y1, x2: pt.x, y2: pt.y });
              }
            } else {
              // 空输入口也支持反向拖拽到上游图片/音频/提示词节点直接连线
              state.isInteracting = true;
              wireDrag = {
                mode: "reverse",
                toId: nodeId,
                x1: node.x,
                y1: isAudioPort ? node.y + 76.5 : node.y + 29,
              };
            }
          }
          return;
        }

        const nodeEl = e.target.closest ? e.target.closest(".cs-node") : null;
        if (!nodeEl) return;
        const nodeId = nodeEl.getAttribute("data-node-id");

        // Alt + 左键双向秒连（同时支持 图➔视频 和 图➔图 图生图）：
        // 1) 选中视频节点或目标图片节点 -> Alt+左键点另一张图片节点：秒连/断开该参考图到当前目标节点（保持目标节点选中不切走）
        // 2) 选中图片节点 -> Alt+左键点视频节点：将选中图片批量连到该视频节点
        if (e.button === 0 && e.altKey && !e.ctrlKey && !e.metaKey) {
          const clickedNode = state.nodes.find((n) => n.id === nodeId);
          if (clickedNode && clickedNode.type === "image") {
            e.stopPropagation();
            e.preventDefault();
            const isValidTarget = (n) => n && n.id !== clickedNode.id && (n.type === "video" || n.type === "image");
            const targetNode =
              state.nodes.find((n) => n.id === state.selectedNodeId && isValidTarget(n)) ||
              state.nodes.find((n) => state.selectedIds.has(n.id) && isValidTarget(n));
            if (!targetNode) {
              if (NS.toast) NS.toast("请先选中目标视频节点或图片节点（图生图），再按住 Alt + 左键点击参考图连线", "warning");
              return;
            }
            const imgName = baseName((clickedNode.data && clickedNode.data.filePath) || "") || clickedNode.title || "图片";
            const targetName = targetNode.title || (targetNode.type === "video" ? "视频" : "图片");
            const existing = state.edges.find((ed) => ed.from === clickedNode.id && ed.to === targetNode.id);
            if (existing) {
              removeEdge(existing.id);
              if (NS.toast) NS.toast(`已断开「${imgName}」与「${targetName}」的连线`, "info");
            } else {
              addEdge(clickedNode.id, targetNode.id);
              const totalLinked = state.edges.filter((ed) => {
                if (ed.to !== targetNode.id) return false;
                const s = state.nodes.find((n) => n.id === ed.from);
                return Boolean(s && s.type === "image");
              }).length;
              if (NS.toast) NS.toast(`🔗 已将「${imgName}」连到「${targetName}」（共 ${totalLinked} 张）`, "success");
            }
            renderNodes();
            renderWires();
            renderInspector();
            return;
          }
          if (clickedNode && clickedNode.type === "video") {
            const selectedImgs = state.nodes.filter((n) => state.selectedIds.has(n.id) && n.type === "image");
            if (selectedImgs.length > 0) {
              e.stopPropagation();
              e.preventDefault();
              let added = 0;
              for (const im of selectedImgs) {
                if (!state.edges.some((ed) => ed.from === im.id && ed.to === clickedNode.id)) {
                  addEdge(im.id, clickedNode.id, { silent: true });
                  added++;
                }
              }
              scheduleSave();
              renderNodes();
              renderWires();
              renderInspector();
              if (NS.toast) {
                NS.toast(
                  added > 0
                    ? `🔗 已将 ${added} 张选中图片连到「${clickedNode.title || "视频"}」`
                    : `选中的图片均已连接到「${clickedNode.title || "视频"}」`,
                  added > 0 ? "success" : "info"
                );
              }
              return;
            }
          }
        }

        // 多选保留：若该节点已在多选集合中且未按 Shift，保持整组选中以便直接拖走整组
        if (e.shiftKey) {
          if (state.selectedIds.has(nodeId)) state.selectedIds.delete(nodeId);
          else state.selectedIds.add(nodeId);
        } else if (!state.selectedIds.has(nodeId)) {
          state.selectedIds = new Set([nodeId]);
        }
        state.selectedNodeId = nodeId;
        state.inspectorOpen = state.selectedIds.size === 1;

        // 只要点的不是按钮/输入框/音频视频控件/参考图拖拽缩略图，卡片任意位置左键均可直接拖拽（含已生成视频卡片）
        const interactiveTarget =
          e.target.closest &&
          e.target.closest("button, input, textarea, select, audio, video, [data-act], [data-thumb-edge-id]");

        if (e.button === 0 && !interactiveTarget && !state.spaceDown && !e.altKey) {
          e.stopPropagation();
          e.preventDefault();
          const origins = new Map();
          for (const id of state.selectedIds) {
            const n = state.nodes.find((x) => x.id === id);
            if (n) origins.set(id, { x: n.x, y: n.y });
          }
          if (origins.size > 0) {
            state.isInteracting = true;
            nodeDrag = { startX: e.clientX, startY: e.clientY, origins, moved: false };
          }
        }
        renderInspector();
        document.querySelectorAll("#csNodesLayer .cs-node").forEach((el) => {
          el.classList.toggle("is-selected", state.selectedIds.has(el.getAttribute("data-node-id")));
        });
      });

      layer.addEventListener("click", (e) => {
        if (e.altKey) return;
        const actBtn = e.target.closest ? e.target.closest("[data-act]") : null;
        if (actBtn && NS.handleNodeAction) {
          e.stopPropagation();
          NS.handleNodeAction(actBtn.getAttribute("data-act"), actBtn.getAttribute("data-id"));
          return;
        }
        const vidActivate = e.target.closest ? e.target.closest("[data-activate-video]") : null;
        if (vidActivate && NS.activateVideoPlayer) {
          if (Date.now() < suppressActivateUntil) return;
          e.stopPropagation();
          NS.activateVideoPlayer(vidActivate.getAttribute("data-activate-video"));
          return;
        }
      });

      // 视频节点下方参考图缩略图左右拖拽调序（直接重排 state.edges 顺序）
      layer.addEventListener("dragstart", (e) => {
        const thumb = e.target && e.target.closest ? e.target.closest("[data-thumb-edge-id]") : null;
        if (!thumb) return;
        e.stopPropagation();
        draggingThumbEdgeId = thumb.getAttribute("data-thumb-edge-id") || "";
        draggingThumbToId = thumb.getAttribute("data-thumb-to-id") || "";
        thumb.style.opacity = "0.45";
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          try { e.dataTransfer.setData("text/plain", draggingThumbEdgeId); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("canvas_nodes_ui.js:bindNodeAndWireEvents", _swallowErr); }
        }
      });
      layer.addEventListener("dragover", (e) => {
        if (!draggingThumbEdgeId) return;
        const target = e.target && e.target.closest ? e.target.closest("[data-thumb-edge-id]") : null;
        if (!target || target.getAttribute("data-thumb-to-id") !== draggingThumbToId) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      });
      layer.addEventListener("drop", (e) => {
        if (!draggingThumbEdgeId) return;
        const target = e.target && e.target.closest ? e.target.closest("[data-thumb-edge-id]") : null;
        const targetEdgeId = target ? target.getAttribute("data-thumb-edge-id") : "";
        if (target && targetEdgeId && targetEdgeId !== draggingThumbEdgeId && target.getAttribute("data-thumb-to-id") === draggingThumbToId) {
          e.preventDefault();
          e.stopPropagation();
          const fromIdx = state.edges.findIndex((ed) => ed.id === draggingThumbEdgeId);
          const toIdx = state.edges.findIndex((ed) => ed.id === targetEdgeId);
          if (fromIdx >= 0 && toIdx >= 0) {
            const [moved] = state.edges.splice(fromIdx, 1);
            state.edges.splice(toIdx, 0, moved);
            scheduleSave();
            renderNodes();
            renderWires();
            renderInspector();
          }
        }
        draggingThumbEdgeId = "";
        draggingThumbToId = "";
      });
      layer.addEventListener("dragend", (e) => {
        const thumb = e.target && e.target.closest ? e.target.closest("[data-thumb-edge-id]") : null;
        if (thumb) thumb.style.opacity = "";
        draggingThumbEdgeId = "";
        draggingThumbToId = "";
      });

      // 双击图片节点打开灯箱查看大图（单击留给选中/拖拽，彻底不与 Alt+左键连线打架）
      layer.addEventListener("dblclick", (e) => {
        const imgPreview = e.target.closest ? e.target.closest("[data-preview-img]") : null;
        if (imgPreview && NS.openAssetLightbox) {
          e.stopPropagation();
          NS.openAssetLightbox(imgPreview.getAttribute("data-preview-img"), false);
        }
      });

      // 支持从视频节点直接拖出成片到剪映
      layer.addEventListener("dragstart", (e) => {
        const dragEl = e.target.closest ? e.target.closest("[data-drag-video]") : null;
        if (!dragEl) return;
        const fp = dragEl.getAttribute("data-drag-video");
        if (fp && NS.api().startDragVideo) {
          e.preventDefault();
          NS.api().startDragVideo({ filePath: fp });
        }
      });
    }

    window.addEventListener("mousemove", (e) => {
      if (nodeDrag) {
        const rawDx = e.clientX - nodeDrag.startX;
        const rawDy = e.clientY - nodeDrag.startY;
        if (!nodeDrag.moved && (Math.abs(rawDx) > 3 || Math.abs(rawDy) > 3)) {
          nodeDrag.moved = true;
          pushHistory();
        }
        if (!nodeDrag.moved) return;
        const dx = rawDx / state.zoom;
        const dy = rawDy / state.zoom;
        for (const [id, orig] of nodeDrag.origins.entries()) {
          const n = state.nodes.find((x) => x.id === id);
          if (!n) continue;
          n.x = Math.round(orig.x + dx);
          n.y = Math.round(orig.y + dy);
          const el = document.querySelector(`#csNodesLayer .cs-node[data-node-id="${id}"]`);
          if (el) el.style.transform = `translate3d(${n.x}px, ${n.y}px, 0)`;
        }
        renderWires();
      } else if (wireDrag) {
        const pt = NS.screenToWorld(e.clientX, e.clientY);
        renderWires({ x1: wireDrag.x1, y1: wireDrag.y1, x2: pt.x, y2: pt.y });
      }
    });

    window.addEventListener("mouseup", (e) => {
      if (nodeDrag) {
        if (nodeDrag.moved) suppressActivateUntil = Date.now() + 240;
        nodeDrag = null;
        state.isInteracting = false;
        scheduleSave();
        if (NS.flushPendingManualSync) NS.flushPendingManualSync();
      }
      if (wireDrag) {
        const portEl = e.target.closest ? e.target.closest(".cs-port") : null;
        const nodeCard = e.target.closest ? e.target.closest(".cs-node") : null;
        const hitId = portEl
          ? portEl.getAttribute("data-node-id")
          : nodeCard
            ? nodeCard.getAttribute("data-node-id")
            : "";
        if (wireDrag.mode === "reverse") {
          if (hitId && hitId !== wireDrag.toId) {
            addEdge(hitId, wireDrag.toId);
          }
        } else {
          if (hitId && hitId !== wireDrag.fromId) {
            addEdge(wireDrag.fromId, hitId);
          } else if (wireDrag.mode === "rewire") {
            // 拖到空白处松手：彻底解除原连接
            scheduleSave();
          }
        }
        wireDrag = null;
        state.isInteracting = false;
        renderNodes();
        renderWires();
        renderInspector();
        if (NS.flushPendingManualSync) NS.flushPendingManualSync();
      }
    });

    const closeInsp = document.getElementById("csInspectorCloseBtn");
    if (closeInsp) {
      closeInsp.addEventListener("click", () => {
        state.inspectorOpen = false;
        renderInspector();
      });
    }

    // 视频节点参数位置切换按钮（右侧检查器 ⇄ 节点下方内嵌）
    const modeBtn = document.getElementById("csVideoParamsModeBtn");
    if (modeBtn) {
      syncVideoParamsModeBtn();
      modeBtn.addEventListener("click", () => {
        setVideoParamsMode(getVideoParamsMode() === "inline" ? "sidebar" : "inline");
      });
    }

    // 节点内嵌参数区事件委托（阻止拖拽冒泡，实时同步 node.data）
    const inlineLayer = document.getElementById("csNodesLayer");
    if (inlineLayer) {
      inlineLayer.addEventListener("mousedown", (e) => {
        if (e.target && e.target.closest && e.target.closest("[data-inline-stop]")) {
          e.stopPropagation();
        }
      });
      inlineLayer.addEventListener("input", (e) => {
        const el = e.target;
        if (!el || !el.getAttribute) return;
        const field = el.getAttribute("data-inline-field");
        const nodeId = el.getAttribute("data-node-id");
        if (!field || !nodeId) return;
        const n = state.nodes.find((x) => x.id === nodeId);
        if (!n) return;
        if (!n.data) n.data = {};
        n.data[field] = field === "duration" ? Number(el.value) || 8 : el.value;
        scheduleSave();
      });
      inlineLayer.addEventListener("change", (e) => {
        const el = e.target;
        if (!el || !el.getAttribute) return;
        const field = el.getAttribute("data-inline-field");
        const nodeId = el.getAttribute("data-node-id");
        if (!field || !nodeId) return;
        const n = state.nodes.find((x) => x.id === nodeId);
        if (!n) return;
        if (!n.data) n.data = {};
        n.data[field] = field === "duration" ? Number(el.value) || 8 : el.value;
        scheduleSave();
        if (field === "engine") {
          renderNodes();
          renderWires();
        }
      });
      inlineLayer.addEventListener("click", (e) => {
        const toggleBtn = e.target && e.target.closest ? e.target.closest("[data-toggle-inline-cam]") : null;
        if (toggleBtn) {
          e.stopPropagation();
          const grid = toggleBtn.closest(".cs-inline-field")?.querySelector(".cs-cam-grid");
          if (grid) {
            const nextOpen = grid.classList.contains("is-collapsed");
            setCamDrawerOpen(nextOpen);
            grid.classList.toggle("is-collapsed", !nextOpen);
            toggleBtn.textContent = nextOpen ? "收起" : "展开";
          }
          return;
        }
        const camBtn = e.target && e.target.closest ? e.target.closest("[data-inline-cam]") : null;
        if (!camBtn) return;
        e.stopPropagation();
        const camId = camBtn.getAttribute("data-inline-cam");
        const nodeId = camBtn.getAttribute("data-node-id");
        const n = state.nodes.find((x) => x.id === nodeId);
        if (!n) return;
        if (!n.data) n.data = {};
        const list = Array.isArray(n.data.cameraPresets) ? [...n.data.cameraPresets] : [];
        const idx = list.indexOf(camId);
        if (idx >= 0) list.splice(idx, 1);
        else list.push(camId);
        n.data.cameraPresets = list;
        camBtn.classList.toggle("is-on", idx < 0);
        scheduleSave();
      });
    }
  }

  function renderAll() {
    renderNodes();
    renderWires();
    renderInspector();
    if (NS.updateQueueHud) NS.updateQueueHud();
  }

  Object.assign(NS, {
    renderNodes,
    renderWires,
    renderInspector,
    renderAll,
    showContextMenu,
    hideContextMenu,
    bindNodeAndWireEvents,
    getWireStyle,
    setWireStyle,
    getVideoParamsMode,
    setVideoParamsMode,
  });

  // 启动时同步设置页的连线样式下拉框与视频参数模式按钮回显
  syncVideoParamsModeBtn();
  try {
    const sel = document.getElementById("cfgCanvasWireStyle");
    if (sel) sel.value = getWireStyle();
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("canvas_nodes_ui.js:initCanvasNodesUiModule", _swallowErr); }
})();
