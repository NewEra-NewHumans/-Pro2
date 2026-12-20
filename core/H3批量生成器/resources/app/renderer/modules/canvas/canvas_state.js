(function initCanvasStateModule() {
  "use strict";

  const NODE_META = {
    synopsis: { icon: '<svg class="cs-node-svg-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>', label: "故事梗概", beta: true, hasIn: false, hasOut: true },
    script: { icon: '<svg class="cs-node-svg-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>', label: "剧本与分镜", beta: true, hasIn: true, hasOut: true },
    image: { icon: '<svg class="cs-node-svg-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-5-5-6 6-2.5-2.5L3 18"/></svg>', label: "图片", beta: false, hasIn: true, hasOut: true },
    prompt: { icon: '<svg class="cs-node-svg-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 1.9 5.2L19 10l-5.1 1.8L12 17l-1.9-5.2L5 10l5.1-1.8L12 3z"/></svg>', label: "提示词", beta: false, hasIn: true, hasOut: true },
    video: { icon: '<svg class="cs-node-svg-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="5" width="14.5" height="14" rx="2.5"/><path d="m17 10 4.5-2.8v9.6L17 14"/></svg>', label: "视频", beta: false, hasIn: true, hasAudioIn: true, hasOut: false },
    audio: { icon: '<svg class="cs-node-svg-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>', label: "音频", beta: false, hasIn: false, hasOut: true },
  };

  // 全 7 大视频引擎（完整打通 Flow / Dreamina / Higgsfield / Colab / RH API / RH 网页 / RH-Enhanced）
  const VIDEO_ENGINES = [
    { value: "flow", label: "Google Flow" },
    { value: "dreamina", label: "Dreamina" },
    { value: "higgsfield", label: "Higgsfield 助手" },
    { value: "colab", label: "Colab 云端" },
    { value: "rh_api", label: "RH API" },
    { value: "rh_web", label: "RH 网页" },
    { value: "rh_enhanced", label: "RH-Enhanced 增强" },
  ];

  // 严格对齐 Google Flow 官网模型与参考模式
  const FLOW_VIDEO_MODELS = [
    "Omni 1.2 Flash",
    "Omni 1.1 Flash",
    "Veo 3.1 - Fast (Ultra 免费无限)",
    "Veo 3.1 - Lite (Ultra 免费无限)",
    "Veo 3.1 - Fast",
    "Veo 3.1 - Lite",
    "Veo 3.1 - Quality",
  ];

  const FLOW_REF_MODES = [
    { value: "ingredients", label: "素材参考 (Ingredients)" },
    { value: "frames", label: "首尾帧 (Frames)" },
  ];

  const FLOW_BATCH_COUNTS = [1, 2, 3, 4];

  // RunningHub 官网 RH-Enhanced (Minimax H3-RH Enhanced) 专属参数
  const RH_ENHANCED_CREATION_MODES = [
    { value: "multimodal", label: "多模态参考 (最多9图+1音)" },
    { value: "first_frame", label: "首帧生视频" },
    { value: "first_last_frame", label: "首尾帧生视频" },
  ];

  const RH_ENHANCED_AUDIO_MODES = [
    { value: "native", label: "原生音频 (Native Audio)" },
    { value: "mute", label: "静音 (无音频)" },
  ];

  // RunningHub 网页/API 工作流右上角三档机器算力 (instanceType)
  const RH_INSTANCE_TIERS = [
    { value: "default", label: "Lite/Standard", sub: "24G" },
    { value: "plus", label: "Lite/Plus", sub: "48G" },
    { value: "ultra", label: "Ultra-6000D", sub: "84G" },
  ];

  // 严格对齐 Dreamina 官网模型与参考模式
  const DREAMINA_VIDEO_MODELS = [
    "Dreamina Seedance 2.5",
    "Dreamina Seedance 2.5 Flash",
    "Dreamina Seedance 2.5 Draft",
    "Dreamina Seedance 2.0 Mini",
  ];

  const DREAMINA_REF_MODES = [
    { value: "auto", label: "自动（按参考图数量）" },
    { value: "omni_ref", label: "全能参考 (Omni reference)" },
    { value: "first_frame", label: "首帧 (First frame)" },
    { value: "first_last_frame", label: "首尾帧 (First & last frames)" },
    { value: "text2video", label: "纯文生视频 (Text to video)" },
  ];

  const DREAMINA_IMAGE_MODELS = ["Seedream 5.5", "Seedream 4.5", "Seedream 4.0"];

  const HIGGSFIELD_VIDEO_MODELS = [
    "跟随网页当前",
    "Seedance 2.5",
    "Seedance 2.0",
    "Kling 3.0",
    "Kling 2.6",
    "Veo 3.1",
    "Wan 2.5",
  ];
  const HIGGSFIELD_IMAGE_MODELS = ["跟随网页当前", "Soul", "Nano Banana Pro", "Flux Kontext"];

  const IMAGE_ENGINES = [
    { value: "flow", label: "Google Flow (Nano Banana)" },
    { value: "dreamina", label: "Dreamina (Seedream)" },
    { value: "higgsfield", label: "Higgsfield 助手" },
    { value: "grok", label: "Grok" },
    { value: "gpt", label: "ChatGPT" },
    { value: "gemini_api", label: "Gemini API (Beta)" },
  ];

  const FLOW_IMAGE_MODELS = ["Nano Banana 2", "Nano Banana Pro", "Imagen 4"];

  const CAMERA_PRESETS = [
    { id: "push_in", label: "推近 Push In", en: "smooth slow dolly push-in toward subject" },
    { id: "pull_out", label: "拉远 Pull Out", en: "gradual dolly pull-out revealing surroundings" },
    { id: "pan_left", label: "左摇 Pan Left", en: "steady pan left across the scene" },
    { id: "pan_right", label: "右摇 Pan Right", en: "steady pan right across the scene" },
    { id: "follow", label: "跟随 Follow", en: "smooth tracking follow shot keeping subject centered" },
    { id: "orbit", label: "环绕 Orbit", en: "gentle arc orbit around the subject" },
    { id: "handheld", label: "手持呼吸", en: "subtle handheld camera breathing" },
    { id: "static", label: "固定机位", en: "locked-off static tripod shot" },
  ];

  const IMAGE_STYLES = [
    "默认",
    "写实电影感 (Cinematic Realistic)",
    "自然生活流摄影 (Natural Documentary)",
    "棚拍纯灰底资产 (Studio Neutral Grey)",
    "复古胶片质感 (35mm Film Grain)",
    "3D 动画渲染 (3D Stylized)",
  ];

  const LAST_VIDEO_SETTINGS_KEY = "h3_canvas_last_video_settings";

  const state = {
    projectId: "default_canvas",
    projectTitle: "默认无限画布",
    projects: [],
    panX: 80,
    panY: 70,
    zoom: 1,
    nodes: [],
    edges: [],
    selectedNodeId: null,
    selectedIds: new Set(),
    inspectorOpen: false,
    spaceDown: false,
    toolMode: "select", // 'select' (左键框选/右键平移) | 'pan' (左键直接平移)
    isInteracting: false,
    lastMouse: { x: 420, y: 260 },
    skills: [],
    workflows: [],
    manualTasks: [],
    pendingManualState: null,
    activeVideoNodeIds: [], // 最多同时挂载 2 个原生 <video> 播放器
    manualPowerSaveOn: false,
    saveTimer: null,
    syncTimer: null,
    history: [],
    redoStack: [],
    lastVideoSettings: null,
    initialized: false,
  };

  function api() {
    return window.h3Studio || {};
  }

  function toast(msg, type = "info") {
    if (typeof window.showToast === "function") window.showToast(msg, type);
  }

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function toFileUrl(absPath) {
    if (!absPath) return "";
    const norm = String(absPath).replace(/\\/g, "/");
    const raw = norm.startsWith("/") ? `file://${norm}` : `file:///${norm}`;
    return encodeURI(raw).replace(/#/g, "%23").replace(/\?/g, "%3F");
  }

  function uid(prefix = "n") {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  }

  function getEngineLabel(engineKey) {
    const found = VIDEO_ENGINES.find((e) => e.value === engineKey) || IMAGE_ENGINES.find((e) => e.value === engineKey);
    return found ? found.label : String(engineKey || "flow");
  }

  function rememberVideoSettings(d) {
    if (!d || typeof d !== "object") return;
    const snap = {
      engine: d.engine || "flow",
      model: d.model || "Omni 1.2 Flash",
      duration: Number(d.duration) || 8,
      aspect: d.aspect || "9:16",
      resolution: d.resolution || "720p",
      refMode: d.refMode || "ingredients",
      batchCount: Math.max(1, Math.min(4, Number(d.batchCount || 1) || 1)),
      unlimitedMode: d.unlimitedMode === true,
      generateAudio: d.generateAudio !== false,
      creationMode: d.creationMode || "multimodal",
      audioMode: d.audioMode || "native",
      preferFreeOnly: Boolean(d.preferFreeOnly),
      // RH 算力档位默认永远为 Lite/Standard (最省积分)，不自动继承 Plus/Ultra，防止普通短片段误扣高额积分
      workflowName: d.workflowName || "",
      workflowId: d.workflowId || "",
    };
    state.lastVideoSettings = snap;
    try {
      localStorage.setItem(LAST_VIDEO_SETTINGS_KEY, JSON.stringify(snap));
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("canvas_state.js:rememberVideoSettings", _swallowErr); }
  }

  function getInheritedVideoSettings() {
    if (state.lastVideoSettings) return state.lastVideoSettings;
    const vids = state.nodes.filter((n) => n && n.type === "video" && n.data);
    if (vids.length > 0) return vids[vids.length - 1].data;
    try {
      const raw = localStorage.getItem(LAST_VIDEO_SETTINGS_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("canvas_state.js:getInheritedVideoSettings", _swallowErr); }
    return null;
  }

  function createDefaultNodeData(type) {
    if (type === "synopsis") {
      return { text: "", structured: "" };
    }
    if (type === "script") {
      const defPaths = state.skills
        .filter((s) => ["builtin:short-drama-script", "builtin:drama-faith-principles"].includes(s.id))
        .map((s) => s.path);
      return { text: "", skillPaths: defPaths };
    }
    if (type === "image") {
      return {
        filePath: "",
        prompt: "",
        engine: "flow",
        model: "Nano Banana 2",
        aspectRatio: "9:16",
        imageSize: "2K",
        batchCount: 1,
        unlimitedMode: false,
        style: "写实电影感 (Cinematic Realistic)",
        taskId: "",
        status: "idle",
        progress: 0,
        stageLabel: "",
        errorMsg: "",
      };
    }
    if (type === "prompt") {
      const defPaths = state.skills
        .filter((s) => ["builtin:minimax-h3-my-style", "builtin:seedance-2-5-prompt-writing"].includes(s.id))
        .map((s) => s.path);
      return { text: "", outputText: "", skillPaths: defPaths };
    }
    if (type === "video") {
      const inherited = getInheritedVideoSettings();
      const firstWf = (state.workflows && state.workflows[0]) || null;
      const wfName =
        inherited && inherited.workflowName !== undefined
          ? inherited.workflowName
          : firstWf
            ? firstWf.name || ""
            : "";
      const matchedWf = (state.workflows || []).find((w) => w.name === wfName) || firstWf;
      return {
        prompt: "",
        engine: (inherited && inherited.engine) || "flow",
        model: (inherited && inherited.model) || "Omni 1.2 Flash",
        duration: Number(inherited && inherited.duration) || 8,
        aspect: (inherited && inherited.aspect) || "9:16",
        resolution: (inherited && inherited.resolution) || "720p",
        refMode: (inherited && inherited.refMode) || "ingredients",
        batchCount: Math.max(1, Math.min(4, Number((inherited && inherited.batchCount) || 1) || 1)),
        unlimitedMode: Boolean(inherited && inherited.unlimitedMode),
        generateAudio: inherited ? inherited.generateAudio !== false : true,
        creationMode: (inherited && inherited.creationMode) || "multimodal",
        audioMode: (inherited && inherited.audioMode) || "native",
        preferFreeOnly: Boolean(inherited && inherited.preferFreeOnly),
        instanceType: "default", // 默认始终 Lite/Standard (24G 最省积分)，长片段或特殊片段由用户按需开启 Plus/Ultra
        workflowName: wfName,
        workflowId: (inherited && inherited.workflowId) || (matchedWf ? matchedWf.id || matchedWf.workflowId || "" : ""),
        seed: "",
        cameraPresets: [],
        taskId: "",
        status: "idle",
        progress: 0,
        stageLabel: "",
        videoPath: "",
        errorMsg: "",
      };
    }
    if (type === "audio") {
      return { filePath: "", label: "" };
    }
    return {};
  }

  function snapshotGraph() {
    return JSON.stringify({
      nodes: state.nodes,
      edges: state.edges,
    });
  }

  function updateUndoRedoButtons() {
    const u = document.getElementById("csUndoBtn");
    const r = document.getElementById("csRedoBtn");
    if (u) u.disabled = state.history.length === 0;
    if (r) r.disabled = state.redoStack.length === 0;
  }

  function pushHistory() {
    state.history.push(snapshotGraph());
    if (state.history.length > 40) state.history.shift();
    state.redoStack = [];
    updateUndoRedoButtons();
  }

  function undo() {
    if (!state.history.length) return;
    state.redoStack.push(snapshotGraph());
    const prev = JSON.parse(state.history.pop());
    state.nodes = prev.nodes || [];
    state.edges = prev.edges || [];
    updateUndoRedoButtons();
    scheduleSave();
    if (window.CanvasStudioNS.renderAll) window.CanvasStudioNS.renderAll();
  }

  function redo() {
    if (!state.redoStack.length) return;
    state.history.push(snapshotGraph());
    const next = JSON.parse(state.redoStack.pop());
    state.nodes = next.nodes || [];
    state.edges = next.edges || [];
    updateUndoRedoButtons();
    scheduleSave();
    if (window.CanvasStudioNS.renderAll) window.CanvasStudioNS.renderAll();
  }

  function addNode(type, x, y, extraData = {}, opts = {}) {
    if (!opts.skipHistory) pushHistory();
    const meta = NODE_META[type] || NODE_META.video;
    const count = state.nodes.filter((n) => n.type === type).length + 1;
    const node = {
      id: uid(type.slice(0, 3)),
      type,
      title: opts.title || `${meta.label} ${count}`,
      x: Math.round(x),
      y: Math.round(y),
      data: { ...createDefaultNodeData(type), ...extraData },
    };
    state.nodes.push(node);
    if (!opts.silent) {
      state.selectedNodeId = node.id;
      state.selectedIds = new Set([node.id]);
      state.inspectorOpen = true;
      scheduleSave();
      if (window.CanvasStudioNS.renderAll) window.CanvasStudioNS.renderAll();
    }
    return node;
  }

  function addEdge(fromId, toId, opts = {}) {
    if (!fromId || !toId || fromId === toId) return null;
    if (state.edges.some((e) => e.from === fromId && e.to === toId)) return null;
    if (!opts.skipHistory) pushHistory();
    const edge = { id: uid("e"), from: fromId, to: toId };
    state.edges.push(edge);
    if (!opts.silent) {
      scheduleSave();
      if (window.CanvasStudioNS.renderWires) window.CanvasStudioNS.renderWires();
    }
    return edge;
  }

  function removeEdge(edgeId) {
    pushHistory();
    state.edges = state.edges.filter((e) => e.id !== edgeId);
    scheduleSave();
    if (window.CanvasStudioNS.renderWires) window.CanvasStudioNS.renderWires();
  }

  function removeSelectedNodes() {
    const ids = state.selectedIds.size > 0 ? Array.from(state.selectedIds) : state.selectedNodeId ? [state.selectedNodeId] : [];
    if (!ids.length) return;
    pushHistory();
    const idSet = new Set(ids);
    state.nodes = state.nodes.filter((n) => !idSet.has(n.id));
    state.edges = state.edges.filter((e) => !idSet.has(e.from) && !idSet.has(e.to));
    state.selectedIds.clear();
    state.selectedNodeId = null;
    state.inspectorOpen = false;
    scheduleSave();
    if (window.CanvasStudioNS.renderAll) window.CanvasStudioNS.renderAll();
  }

  function measureNodeHeight(node) {
    const el = document.querySelector(`#csNodesLayer .cs-node[data-node-id="${node.id}"]`);
    if (el && el.offsetHeight > 60) return el.offsetHeight;
    if (node.type === "video" || node.type === "image") return 302;
    return 206;
  }

  function getNodeSortLabel(node) {
    const d = node.data || {};
    const f = d.filePath ? String(d.filePath).replace(/\\/g, "/").split("/").pop() : "";
    return (f || node.title || "").trim();
  }

  function parseScriptShotKey(name) {
    const m = String(name || "").match(/(?:^|[^0-9A-Za-z])(\d{1,2})\s*[-_]\s*(\d{1,2})([A-Za-z]?)(?=$|[^0-9A-Za-z])/);
    if (!m) return null;
    return [parseInt(m[1], 10), parseInt(m[2], 10), (m[3] || "").toUpperCase()];
  }

  function isAssetOrPropImage(node) {
    const label = getNodeSortLabel(node);
    if (/^(C|P|S|A)\d+/i.test(label)) return true;
    if (/定妆|道具|角色|人物|三视图|空镜|场景|资产|prop|char|asset/i.test(label)) return true;
    return !parseScriptShotKey(label);
  }

  function compareScriptNatural(a, b) {
    const la = getNodeSortLabel(a);
    const lb = getNodeSortLabel(b);
    const ka = parseScriptShotKey(la);
    const kb = parseScriptShotKey(lb);
    if (ka && kb) {
      if (ka[0] !== kb[0]) return ka[0] - kb[0];
      if (ka[1] !== kb[1]) return ka[1] - kb[1];
      if (ka[2] !== kb[2]) return ka[2].localeCompare(kb[2]);
    } else if (ka && !kb) {
      return -1;
    } else if (!ka && kb) {
      return 1;
    }
    return la.localeCompare(lb, "zh-CN", { numeric: true, sensitivity: "base" });
  }

  function autoArrangeNodes(mode = "script_zones") {
    if (!state.nodes.length) return;
    pushHistory();

    const COL_GAP = 312; // 节点宽 276 + 36px 呼吸间距
    const V_PAD = 28; // 上下卡片净呼吸间距（永不重叠）
    const ISOLATED_COLS = 4;

    // 方案 1：按业务分区 + 剧本顺序（资产道具 | 分镜按剧本序 | 剧本提示词 | 音频 | 视频）
    if (mode === "script_zones") {
      const assets = [];
      const storyboards = [];
      const texts = [];
      const audios = [];
      const videos = [];

      for (const n of state.nodes) {
        if (n.type === "image") {
          if (isAssetOrPropImage(n)) assets.push(n);
          else storyboards.push(n);
        } else if (n.type === "audio") {
          audios.push(n);
        } else if (n.type === "video") {
          videos.push(n);
        } else {
          texts.push(n);
        }
      }

      assets.sort(compareScriptNatural);
      storyboards.sort(compareScriptNatural);
      texts.sort(compareScriptNatural);
      audios.sort(compareScriptNatural);
      videos.sort(compareScriptNatural);

      const zones = [
        { list: assets, maxPerCol: 6 },
        { list: storyboards, maxPerCol: 6 },
        { list: texts, maxPerCol: 6 },
        { list: audios, maxPerCol: 6 },
        { list: videos, maxPerCol: 6 },
      ].filter((z) => z.list.length > 0);

      let cursorX = 60;
      const ZONE_EXTRA_GAP = 64;
      for (const z of zones) {
        const subCols = Math.max(1, Math.ceil(z.list.length / z.maxPerCol));
        for (let c = 0; c < subCols; c++) {
          let cursorY = 60;
          const slice = z.list.slice(c * z.maxPerCol, (c + 1) * z.maxPerCol);
          for (const node of slice) {
            node.x = cursorX;
            node.y = cursorY;
            cursorY += measureNodeHeight(node) + V_PAD;
          }
          cursorX += COL_GAP;
        }
        cursorX += ZONE_EXTRA_GAP;
      }

      scheduleSave();
      if (window.CanvasStudioNS.renderAll) window.CanvasStudioNS.renderAll();
      if (window.CanvasStudioNS.fitView) window.CanvasStudioNS.fitView();
      toast("已按【剧本顺序 · 业务分区】整理：资产道具 → 分镜 → 提示词 → 音频 → 视频", "success");
      return;
    }

    // 方案 3：按节点类型横向泳道
    if (mode === "type_rows") {
      const buckets = [
        state.nodes.filter((n) => n.type === "image" && isAssetOrPropImage(n)).sort(compareScriptNatural),
        state.nodes.filter((n) => n.type === "image" && !isAssetOrPropImage(n)).sort(compareScriptNatural),
        state.nodes.filter((n) => n.type === "synopsis" || n.type === "script" || n.type === "prompt").sort(compareScriptNatural),
        state.nodes.filter((n) => n.type === "audio").sort(compareScriptNatural),
        state.nodes.filter((n) => n.type === "video").sort(compareScriptNatural),
      ].filter((b) => b.length > 0);

      let cursorY = 60;
      for (const list of buckets) {
        let maxH = 0;
        list.forEach((node, idx) => {
          node.x = 60 + idx * COL_GAP;
          node.y = cursorY;
          maxH = Math.max(maxH, measureNodeHeight(node));
        });
        cursorY += maxH + V_PAD + 20;
      }
      scheduleSave();
      if (window.CanvasStudioNS.renderAll) window.CanvasStudioNS.renderAll();
      if (window.CanvasStudioNS.fitView) window.CanvasStudioNS.fitView();
      toast("已按【节点类型横向泳道】整理完成", "success");
      return;
    }

    // 方案 4：紧凑 4 列矩阵
    if (mode === "grid") {
      const sorted = [...state.nodes].sort(compareScriptNatural);
      let cursorY = 60;
      const totalRows = Math.ceil(sorted.length / ISOLATED_COLS);
      for (let r = 0; r < totalRows; r++) {
        const rowNodes = sorted.slice(r * ISOLATED_COLS, (r + 1) * ISOLATED_COLS);
        let rowMaxH = 0;
        rowNodes.forEach((node, c) => {
          node.x = 60 + c * COL_GAP;
          node.y = cursorY;
          rowMaxH = Math.max(rowMaxH, measureNodeHeight(node));
        });
        cursorY += rowMaxH + V_PAD;
      }
      scheduleSave();
      if (window.CanvasStudioNS.renderAll) window.CanvasStudioNS.renderAll();
      if (window.CanvasStudioNS.fitView) window.CanvasStudioNS.fitView();
      toast("已按【紧凑矩阵】整理完成", "success");
      return;
    }

    // 方案 2（topology）：按连线拓扑层级排布
    const nodeMap = new Map(state.nodes.map((n) => [n.id, n]));
    const adjUndirected = new Map();
    const children = new Map();
    for (const n of state.nodes) {
      adjUndirected.set(n.id, []);
      children.set(n.id, []);
    }
    for (const e of state.edges) {
      if (!nodeMap.has(e.from) || !nodeMap.has(e.to)) continue;
      adjUndirected.get(e.from).push(e.to);
      adjUndirected.get(e.to).push(e.from);
      children.get(e.from).push(e.to);
    }

    // 区分“有连线的流水线连通块”与“孤立无连线节点”
    const visited = new Set();
    const pipelines = [];
    const isolated = [];

    for (const n of state.nodes) {
      if (visited.has(n.id)) continue;
      const comp = [];
      const q = [n.id];
      visited.add(n.id);
      while (q.length) {
        const cur = q.shift();
        comp.push(cur);
        for (const nb of adjUndirected.get(cur) || []) {
          if (!visited.has(nb)) {
            visited.add(nb);
            q.push(nb);
          }
        }
      }
      if (comp.length === 1) isolated.push(nodeMap.get(comp[0]));
      else pipelines.push(comp);
    }

    let cursorY = 60;

    // 1. 先按真实高度动态排布有连线的流水线组（每列按实际卡片高度累加，绝不重叠）
    for (const comp of pipelines) {
      const compSet = new Set(comp);
      const localInDeg = new Map();
      for (const id of comp) localInDeg.set(id, 0);
      for (const e of state.edges) {
        if (compSet.has(e.from) && compSet.has(e.to)) {
          localInDeg.set(e.to, (localInDeg.get(e.to) || 0) + 1);
        }
      }
      const level = new Map();
      const q = [];
      for (const id of comp) {
        if (localInDeg.get(id) === 0) {
          level.set(id, 0);
          q.push(id);
        }
      }
      while (q.length) {
        const cur = q.shift();
        const lv = level.get(cur) || 0;
        for (const nxt of children.get(cur) || []) {
          if (!compSet.has(nxt)) continue;
          level.set(nxt, Math.max(level.get(nxt) || 0, lv + 1));
          localInDeg.set(nxt, localInDeg.get(nxt) - 1);
          if (localInDeg.get(nxt) <= 0) q.push(nxt);
        }
      }
      const cols = new Map();
      for (const id of comp) {
        const col = level.has(id) ? level.get(id) : 0;
        if (!cols.has(col)) cols.set(col, []);
        cols.get(col).push(nodeMap.get(id));
      }
      let compMaxBottom = cursorY;
      for (const [col, list] of cols.entries()) {
        let colY = cursorY;
        list.forEach((node) => {
          node.x = 60 + col * COL_GAP;
          node.y = colY;
          colY += measureNodeHeight(node) + V_PAD;
        });
        compMaxBottom = Math.max(compMaxBottom, colY);
      }
      cursorY = compMaxBottom + 24;
    }

    // 2. 无连线的孤立节点按 4 列紧凑矩阵排布（逐行实测最高卡片高度，绝不重叠）
    if (isolated.length > 0) {
      const totalRows = Math.ceil(isolated.length / ISOLATED_COLS);
      for (let r = 0; r < totalRows; r++) {
        const rowNodes = isolated.slice(r * ISOLATED_COLS, (r + 1) * ISOLATED_COLS);
        let rowMaxH = 0;
        rowNodes.forEach((node, c) => {
          node.x = 60 + c * COL_GAP;
          node.y = cursorY;
          rowMaxH = Math.max(rowMaxH, measureNodeHeight(node));
        });
        cursorY += rowMaxH + V_PAD;
      }
    }

    scheduleSave();
    if (window.CanvasStudioNS.renderAll) window.CanvasStudioNS.renderAll();
    if (window.CanvasStudioNS.fitView) window.CanvasStudioNS.fitView();
    toast("已按卡片实际尺寸紧凑整理完成", "success");
  }

  function getUpstreamNodes(nodeId, visited = new Set()) {
    const res = [];
    for (const e of state.edges) {
      if (e.to === nodeId && !visited.has(e.from)) {
        visited.add(e.from);
        const src = state.nodes.find((n) => n.id === e.from);
        if (src) {
          res.push(src);
          res.push(...getUpstreamNodes(src.id, visited));
        }
      }
    }
    return res;
  }

  function getUpstreamPromptText(nodeId) {
    const up = getUpstreamNodes(nodeId);
    const parts = [];
    for (const n of up) {
      if (n.type === "prompt") {
        const txt = String((n.data && (n.data.outputText || n.data.text)) || "").trim();
        if (txt) parts.push(txt);
      } else if (n.type === "script" || n.type === "synopsis") {
        const txt = String((n.data && n.data.text) || "").trim();
        if (txt) parts.push(txt);
      }
    }
    return parts.join("\n\n");
  }

  function getUpstreamImagePaths(nodeId) {
    const up = getUpstreamNodes(nodeId);
    const paths = [];
    for (const n of up) {
      if (n.type === "image" && n.data && n.data.filePath && !paths.includes(n.data.filePath)) {
        paths.push(n.data.filePath);
      }
    }
    return paths.slice(0, 4);
  }

  function getUpstreamAudioPath(nodeId) {
    const up = getUpstreamNodes(nodeId);
    const aud = up.find((n) => n.type === "audio" && n.data && n.data.filePath);
    return aud ? aud.data.filePath : "";
  }

  async function saveNow() {
    clearTimeout(state.saveTimer);
    if (!api().canvasSaveGraph) return;
    try {
      await api().canvasSaveGraph({
        id: state.projectId,
        title: state.projectTitle,
        panX: state.panX,
        panY: state.panY,
        zoom: state.zoom,
        nodes: state.nodes,
        edges: state.edges,
      });
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("canvas_state.js:saveNow", _swallowErr); }
  }

  function scheduleSave() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => {
      saveNow();
    }, 650);
  }

  function createStandardDramaTemplate() {
    pushHistory();
    state.nodes = [];
    state.edges = [];
    const imgNode = addNode("image", 80, 100, {}, { skipHistory: true, silent: true, title: "分镜参考图 1" });
    const promptNode = addNode(
      "prompt",
      80,
      390,
      { text: "中景镜头，人物情绪骤变，自然生活光影，9:16 竖屏电影感" },
      { skipHistory: true, silent: true, title: "视频提示词 1" }
    );
    const vidNode = addNode("video", 460, 210, {}, { skipHistory: true, silent: true, title: "成片视频 1" });
    addEdge(imgNode.id, vidNode.id, { skipHistory: true, silent: true });
    addEdge(promptNode.id, vidNode.id, { skipHistory: true, silent: true });
    state.selectedNodeId = vidNode.id;
    state.selectedIds = new Set([vidNode.id]);
    state.inspectorOpen = true;
    scheduleSave();
    if (window.CanvasStudioNS.renderAll) window.CanvasStudioNS.renderAll();
    if (window.CanvasStudioNS.fitView) window.CanvasStudioNS.fitView();
    toast("已创建标准「参考图 + 提示词 → 视频」流水线模板", "success");
  }

  window.CanvasStudioNS = {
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
    api,
    toast,
    esc,
    toFileUrl,
    uid,
    getEngineLabel,
    rememberVideoSettings,
    createDefaultNodeData,
    pushHistory,
    updateUndoRedoButtons,
    undo,
    redo,
    addNode,
    addEdge,
    removeEdge,
    removeSelectedNodes,
    autoArrangeNodes,
    getUpstreamNodes,
    getUpstreamPromptText,
    getUpstreamImagePaths,
    getUpstreamAudioPath,
    saveNow,
    scheduleSave,
    createStandardDramaTemplate,
  };
})();
