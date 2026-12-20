(function initCanvasActionsModule() {
  "use strict";

  const NS = window.CanvasStudioNS;
  if (!NS) return;
  const {
    CAMERA_PRESETS,
    state,
    api,
    toast,
    toFileUrl,
    getUpstreamPromptText,
    getUpstreamImagePaths,
    getUpstreamAudioPath,
    addNode,
    autoArrangeNodes,
    undo,
    redo,
    updateUndoRedoButtons,
    saveNow,
    scheduleSave,
    createStandardDramaTemplate,
  } = NS;

  let deleteConfirmArmed = false;
  let deleteConfirmTimer = null;

  function isActiveStatus(s) {
    return ["queued", "running", "排队中", "生成中", "提交中", "下载中", "云端生成中"].includes(String(s || ""));
  }

  function openAssetLightbox(filePath, isVideo = false) {
    if (!filePath) return;
    if (window.ManualStudio && typeof window.ManualStudio.previewImage === "function") {
      window.ManualStudio.previewImage(toFileUrl(filePath));
      return;
    }
    if (api().manualOpenDir) api().manualOpenDir(filePath);
  }

  // ==================== 任务状态节流同步 ====================
  function updateQueueHud() {
    const hud = document.getElementById("csQueueHud");
    const cancelAllBtn = document.getElementById("csCancelAllBtn");
    const activeCount = state.nodes.filter(
      (n) => n.data && (n.data.status === "running" || n.data.status === "queued")
    ).length;
    if (hud) {
      hud.textContent = activeCount > 0 ? `运行中 ${activeCount}` : "空闲";
      hud.classList.toggle("is-busy", activeCount > 0);
    }
    if (cancelAllBtn) {
      cancelAllBtn.style.display = activeCount > 0 ? "inline-flex" : "none";
    }
  }

  function applyManualTasksSync(manualState) {
    if (!manualState) return;
    if (Array.isArray(manualState.workflows) && manualState.workflows.length) {
      state.workflows = manualState.workflows;
    }
    const tasks = Array.isArray(manualState.tasks) ? manualState.tasks : [];
    state.manualTasks = tasks;
    const taskMap = new Map(tasks.map((t) => [t.id, t]));
    let changed = false;

    for (const node of state.nodes) {
      if (!node.data || !node.data.taskId) continue;
      const t = taskMap.get(node.data.taskId);
      if (!t) continue;

      let nextStatus = "idle";
      if (isActiveStatus(t.status)) nextStatus = t.status === "排队中" ? "queued" : "running";
      else if (t.status === "已完成") nextStatus = "done";
      else if (t.status === "失败" || t.status === "已取消") nextStatus = "error";

      const nextProg = Number(t.progressNum || 0);
      const nextStage = String(t.stageLabel || "");
      const nextErr = String(t.error || "");
      const outPath = String(t.outputPath || "");

      if (
        node.data.status !== nextStatus ||
        node.data.progress !== nextProg ||
        node.data.stageLabel !== nextStage ||
        node.data.errorMsg !== nextErr ||
        (node.type === "video" && outPath && node.data.videoPath !== outPath) ||
        (node.type === "image" && outPath && node.data.filePath !== outPath)
      ) {
        node.data.status = nextStatus;
        node.data.progress = nextProg;
        node.data.stageLabel = nextStage;
        node.data.errorMsg = nextErr;
        if (outPath) {
          if (node.type === "video") node.data.videoPath = outPath;
          if (node.type === "image") node.data.filePath = outPath;
        }
        changed = true;
      }
    }

    if (changed) {
      scheduleSave();
      const canvasPane = document.getElementById("fsCanvasView");
      const tabCanvas = document.getElementById("tab-canvas");
      const isCanvasVisible =
        (canvasPane && !canvasPane.classList.contains("is-hidden")) ||
        (tabCanvas && tabCanvas.classList.contains("active"));
      if (isCanvasVisible) {
        if (NS.renderNodes) NS.renderNodes();
      }
    }
    updateQueueHud();
  }

  function scheduleSyncManualTasks(manualState) {
    state.pendingManualState = manualState;
    if (state.isInteracting) return;
    if (state.syncTimer) return;
    state.syncTimer = setTimeout(() => {
      state.syncTimer = null;
      const latest = state.pendingManualState;
      state.pendingManualState = null;
      if (latest) applyManualTasksSync(latest);
    }, 320);
  }

  function flushPendingManualSync() {
    if (state.pendingManualState && !state.isInteracting) {
      const latest = state.pendingManualState;
      state.pendingManualState = null;
      applyManualTasksSync(latest);
    }
  }

  // ==================== 节点核心动作（全 6 引擎打通 + Beta AI） ====================
  async function runVideoNode(node) {
    if (!node || !api().manualSubmit) return;
    const d = node.data || {};
    const upPrompt = getUpstreamPromptText(node.id);
    const camEn = (Array.isArray(d.cameraPresets) ? d.cameraPresets : [])
      .map((id) => {
        const c = CAMERA_PRESETS.find((x) => x.id === id);
        return c ? c.en : "";
      })
      .filter(Boolean)
      .join(", ");
    const prompt = [upPrompt, String(d.prompt || "").trim(), camEn ? `Camera motion: ${camEn}` : ""]
      .filter(Boolean)
      .join("\n\n");
    const images = getUpstreamImagePaths(node.id);
    const audioPath = getUpstreamAudioPath(node.id);

    if (!prompt && images.length === 0) {
      toast("请先填写视频提示词或连线参考图/提示词节点", "warning");
      return;
    }

    d.status = "queued";
    d.progress = 5;
    d.errorMsg = "";
    d.stageLabel = "正在提交任务队列...";
    if (NS.renderNodes) NS.renderNodes();
    updateQueueHud();

    try {
      const res = await api().manualSubmit({
        mode: "video",
        engine: d.engine || "flow",
        prompt,
        images,
        audioPath,
        params: {
          model:
            d.model ||
            (d.engine === "dreamina"
              ? "Dreamina Seedance 2.5"
              : d.engine === "higgsfield"
              ? "跟随网页当前"
              : "Omni 1.2 Flash"),
          duration: Number(d.duration) || (d.engine === "dreamina" || d.engine === "higgsfield" ? 10 : 8),
          aspect: d.aspect || "9:16",
          resolution: d.resolution || (d.engine === "dreamina" ? "480p" : "720p"),
          refMode:
            (d.engine || "flow") === "flow"
              ? d.refMode === "frames"
                ? "frames"
                : "ingredients"
              : d.refMode || "auto",
          batchCount: Math.max(1, Math.min(4, Number(d.batchCount || 1) || 1)),
          unlimitedMode: d.engine === "higgsfield" ? d.unlimitedMode !== false : Boolean(d.unlimitedMode),
          generateAudio: d.generateAudio !== false,
          creationMode: d.creationMode || "multimodal",
          audioMode: d.audioMode || "native",
          preferFreeOnly: Boolean(d.preferFreeOnly),
          instanceType: d.instanceType || "default",
          workflowName: d.workflowName || "",
          workflowId: d.workflowId || "",
          seed: d.seed || "",
        },
      });
      if (res && res.ok && res.task) {
        d.taskId = res.task.id;
        d.stageLabel = res.task.stageLabel || "已入队";
        scheduleSave();
        if (res.state) applyManualTasksSync(res.state);
        toast(`「${node.title}」已提交至 ${NS.getEngineLabel(d.engine || "flow")}`, "success");
      } else {
        d.status = "error";
        d.errorMsg = (res && res.error) || "提交失败";
        toast(d.errorMsg, "error");
      }
    } catch (e) {
      d.status = "error";
      d.errorMsg = e.message || String(e);
      toast(d.errorMsg, "error");
    }
    if (NS.renderNodes) NS.renderNodes();
    updateQueueHud();
  }

  async function runImageNode(node) {
    if (!node) return;
    const d = node.data || {};
    const prompt = [getUpstreamPromptText(node.id), String(d.prompt || "").trim()].filter(Boolean).join("\n");
    if (!prompt) {
      toast("请先在右侧检查器输入生图提示词或连线提示词节点", "warning");
      return;
    }
    const inputImages = getUpstreamImagePaths(node.id);
    d.status = "running";
    d.errorMsg = "";
    d.stageLabel = "正在生成图片...";
    if (NS.renderNodes) NS.renderNodes();

    try {
      if (d.engine === "gemini_api") {
        const res = await api().geminiImage({
          prompt,
          inputImages,
          aspectRatio: d.aspectRatio || "9:16",
          imageSize: d.imageSize || "1K",
          style: d.style || "",
        });
        if (res && res.ok && res.filePath) {
          d.filePath = res.filePath;
          d.status = "done";
          d.stageLabel = "Gemini API 生图完成";
          scheduleSave();
          toast("Gemini API (Beta) 生图完成", "success");
        } else {
          d.status = "error";
          d.errorMsg = (res && res.error) || "生图失败";
          toast(d.errorMsg, "error");
        }
      } else if (api().manualSubmit) {
        const res = await api().manualSubmit({
          mode: "image",
          engine: d.engine || "flow",
          prompt,
          images: inputImages,
          params: {
            model: d.model || (d.engine === "dreamina" ? "Seedream 5.5" : "Nano Banana 2"),
            aspect: d.aspectRatio || "9:16",
            resolution: d.imageSize || "2K",
            batchCount: Math.max(1, Math.min(4, Number(d.batchCount || 1) || 1)),
            unlimitedMode: Boolean(d.unlimitedMode),
          },
        });
        if (res && res.ok && res.task) {
          d.taskId = res.task.id;
          d.status = "queued";
          d.stageLabel = res.task.stageLabel || "已入队生图";
          scheduleSave();
          if (res.state) applyManualTasksSync(res.state);
          toast(`图片节点已提交至 ${NS.getEngineLabel(d.engine || "flow")}`, "success");
        } else {
          d.status = "error";
          d.errorMsg = (res && res.error) || "生图提交失败";
          toast(d.errorMsg, "error");
        }
      }
    } catch (e) {
      d.status = "error";
      d.errorMsg = e.message || String(e);
      toast(d.errorMsg, "error");
    }
    if (NS.renderNodes) NS.renderNodes();
    updateQueueHud();
  }

  async function runGeminiTextNode(node, isPromptRefine = false) {
    if (!node || !api().geminiText) return;
    const d = node.data || {};
    const upText = getUpstreamPromptText(node.id);
    const baseText = String(d.text || "").trim();
    const combined = [upText, baseText].filter(Boolean).join("\n\n");
    if (!combined) {
      toast("请先输入内容或连线上游文本节点", "warning");
      return;
    }

    d.status = "running";
    if (NS.renderNodes) NS.renderNodes();
    try {
      const sysPrompt = isPromptRefine
        ? "You are a senior short-drama AI video prompt engineer. Convert the input into a clean, vivid, cinematic English video generation prompt with concrete camera movement, lighting, and subject action. Output only the final prompt."
        : "你是一位资深短剧编剧与分镜导演，请根据输入生成紧凑、有画面感与情绪张力的短剧内容。";
      const res = await api().geminiText({
        prompt: combined,
        systemInstruction: sysPrompt,
        images: getUpstreamImagePaths(node.id),
      });
      if (res && res.ok && res.text) {
        if (isPromptRefine) d.outputText = res.text;
        else d.text = res.text;
        d.status = "done";
        scheduleSave();
        if (NS.renderAll) NS.renderAll();
        toast("Gemini AI (Beta) 生成完成", "success");
      } else {
        d.status = "error";
        toast((res && res.error) || "API 调用失败", "error");
      }
    } catch (e) {
      d.status = "error";
      toast(e.message || String(e), "error");
    }
    if (NS.renderNodes) NS.renderNodes();
  }

  async function handleNodeAction(act, nodeId) {
    const node = state.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    const d = node.data || {};

    if (act === "inspect") {
      state.selectedNodeId = node.id;
      state.selectedIds = new Set([node.id]);
      state.inspectorOpen = true;
      if (NS.renderAll) NS.renderAll();
      return;
    }
    if (act === "run-video") {
      await runVideoNode(node);
      return;
    }
    if (act === "run-image") {
      await runImageNode(node);
      return;
    }
    if (act === "run-prompt-ai") {
      await runGeminiTextNode(node, true);
      return;
    }
    if (act === "run-text-ai") {
      await runGeminiTextNode(node, false);
      return;
    }
    if (act === "cancel") {
      if (d.taskId && api().manualCancel) {
        const res = await api().manualCancel(d.taskId);
        d.status = "idle";
        d.stageLabel = "已取消";
        if (res && res.state) applyManualTasksSync(res.state);
        if (NS.renderNodes) NS.renderNodes();
        toast("已取消该节点任务", "info");
      }
      return;
    }
    if (act === "import-img" || act === "import-audio") {
      if (!api().canvasImportMedia) return;
      const kind = act === "import-audio" ? "audio" : "image";
      const res = await api().canvasImportMedia({ kind, multi: false });
      if (res && res.ok && res.filePaths && res.filePaths[0]) {
        d.filePath = res.filePaths[0];
        d.status = "done";
        scheduleSave();
        if (NS.renderAll) NS.renderAll();
      }
      return;
    }
    if (act === "open-dir") {
      const target = d.videoPath || d.filePath || "";
      if (target && api().manualOpenDir) await api().manualOpenDir(target);
      return;
    }
    if (act === "preview-video") {
      if (d.videoPath) openAssetLightbox(d.videoPath, true);
    }
  }

  // ==================== 工程管理（零原生弹窗） ====================
  async function refreshProjectList() {
    const sel = document.getElementById("csProjectSelect");
    if (!sel || !api().canvasListGraphs) return;
    try {
      const res = await api().canvasListGraphs();
      state.projects = (res && res.projects) || [];
      if (!state.projects.some((p) => p.id === state.projectId)) {
        state.projects.unshift({ id: state.projectId, title: state.projectTitle, nodeCount: state.nodes.length });
      }
      sel.innerHTML = state.projects
        .map((p) => `<option value="${NS.esc(p.id)}" ${p.id === state.projectId ? "selected" : ""}>${NS.esc(p.title || p.id)}</option>`)
        .join("");
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("canvas_actions.js:refreshProjectList", _swallowErr); }
  }

  async function loadProject(id) {
    if (!api().canvasLoadGraph) return;
    const res = await api().canvasLoadGraph(id);
    if (res && res.ok && res.graph) {
      const g = res.graph;
      state.projectId = g.id || id;
      state.projectTitle = g.title || id;
      state.panX = Number.isFinite(g.panX) ? g.panX : 80;
      state.panY = Number.isFinite(g.panY) ? g.panY : 70;
      state.zoom = Number.isFinite(g.zoom) ? g.zoom : 1;
      state.nodes = Array.isArray(g.nodes) ? g.nodes : [];
      state.edges = Array.isArray(g.edges) ? g.edges : [];
      state.selectedIds.clear();
      state.selectedNodeId = null;
      state.inspectorOpen = false;
      state.history = [];
      state.redoStack = [];
      updateUndoRedoButtons();
      if (NS.applyTransformImmediate) NS.applyTransformImmediate();
      if (NS.renderAll) NS.renderAll();
      await refreshProjectList();
    }
  }

  // ==================== Beta Gemini API 弹窗逻辑 ====================
  async function openApiBetaModal() {
    const modal = document.getElementById("csApiModal");
    if (!modal) return;
    modal.style.display = "flex";
    const msgEl = document.getElementById("csGeminiTestMsg");
    if (msgEl) {
      msgEl.textContent = "";
      msgEl.className = "cs-test-msg";
    }
    if (api().geminiGetConfig) {
      try {
        const res = await api().geminiGetConfig();
        const cfg = (res && res.config) || {};
        const keyInp = document.getElementById("csGeminiApiKey");
        const baseInp = document.getElementById("csGeminiBaseUrl");
        const txtInp = document.getElementById("csGeminiTextModel");
        const imgInp = document.getElementById("csGeminiImageModel");
        const stEl = document.getElementById("csGeminiKeyStatus");
        if (keyInp) keyInp.value = "";
        if (baseInp) baseInp.value = cfg.baseUrl || "https://generativelanguage.googleapis.com";
        if (txtInp) txtInp.value = cfg.textModel || "gemini-2.5-flash";
        if (imgInp) imgInp.value = cfg.imageModel || "gemini-2.5-flash-image";
        if (stEl) stEl.textContent = cfg.hasApiKey ? `（已加密保存: ${cfg.maskedApiKey || "****"}）` : "（未配置）";
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("canvas_actions.js:openApiBetaModal", _swallowErr); }
    }
  }

  function bindTopbarAndModalEvents() {
    const sel = document.getElementById("csProjectSelect");
    if (sel) {
      sel.addEventListener("change", async () => {
        await saveNow();
        await loadProject(sel.value);
      });
    }

    const newBtn = document.getElementById("csNewProjectBtn");
    if (newBtn) {
      newBtn.addEventListener("click", async () => {
        await saveNow();
        const ts = new Date();
        const name = `画布_${ts.getMonth() + 1}${String(ts.getDate()).padStart(2, "0")}_${String(ts.getHours()).padStart(2, "0")}${String(ts.getMinutes()).padStart(2, "0")}`;
        state.projectId = `canvas_${Date.now().toString(36)}`;
        state.projectTitle = name;
        state.nodes = [];
        state.edges = [];
        state.panX = 80;
        state.panY = 70;
        state.zoom = 1;
        state.selectedIds.clear();
        state.selectedNodeId = null;
        state.inspectorOpen = false;
        await saveNow();
        await refreshProjectList();
        if (NS.applyTransformImmediate) NS.applyTransformImmediate();
        if (NS.renderAll) NS.renderAll();
        toast(`已新建画布「${name}」`, "success");
      });
    }

    const renameBtn = document.getElementById("csRenameProjectBtn");
    if (renameBtn) {
      renameBtn.addEventListener("click", async () => {
        const nextTitle = `${state.projectTitle.replace(/\s*\(\d+\)$/, "")} (${new Date().getHours()}:${String(new Date().getMinutes()).padStart(2, "0")})`;
        state.projectTitle = nextTitle;
        await saveNow();
        await refreshProjectList();
        toast(`已更新工程名：${nextTitle}`, "info");
      });
    }

    const delBtn = document.getElementById("csDeleteProjectBtn");
    if (delBtn) {
      delBtn.addEventListener("click", async () => {
        if (!deleteConfirmArmed) {
          deleteConfirmArmed = true;
          delBtn.textContent = "确认删除?";
          clearTimeout(deleteConfirmTimer);
          deleteConfirmTimer = setTimeout(() => {
            deleteConfirmArmed = false;
            delBtn.textContent = "删除";
          }, 3000);
          return;
        }
        deleteConfirmArmed = false;
        clearTimeout(deleteConfirmTimer);
        delBtn.textContent = "删除";
        if (api().canvasDeleteGraph) await api().canvasDeleteGraph(state.projectId);
        state.nodes = [];
        state.edges = [];
        state.projectId = "default_canvas";
        state.projectTitle = "默认无限画布";
        await saveNow();
        await refreshProjectList();
        if (NS.renderAll) NS.renderAll();
        toast("已删除画布工程并重置默认画布", "info");
      });
    }

    const undoBtn = document.getElementById("csUndoBtn");
    if (undoBtn) undoBtn.addEventListener("click", () => undo());
    const redoBtn = document.getElementById("csRedoBtn");
    if (redoBtn) redoBtn.addEventListener("click", () => redo());
    const arrBtn = document.getElementById("csAutoArrangeBtn");
    const arrMenu = document.getElementById("csArrangeMenu");
    if (arrBtn && arrMenu) {
      arrBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        arrMenu.classList.toggle("is-open");
      });
      arrMenu.querySelectorAll("[data-arrange-mode]").forEach((item) => {
        item.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const mode = item.getAttribute("data-arrange-mode") || "script_zones";
          arrMenu.classList.remove("is-open");
          autoArrangeNodes(mode);
        });
      });
      document.addEventListener("click", () => arrMenu.classList.remove("is-open"));
    } else if (arrBtn) {
      arrBtn.addEventListener("click", () => autoArrangeNodes("script_zones"));
    }
    const fitBtn = document.getElementById("csFitViewBtn");
    if (fitBtn) fitBtn.addEventListener("click", () => NS.fitView && NS.fitView());

    // 批量运行选中/全部待跑视频节点
    const batchBtn = document.getElementById("csBatchRunBtn");
    if (batchBtn) {
      batchBtn.addEventListener("click", async () => {
        const selectedVids = state.nodes.filter((n) => n.type === "video" && state.selectedIds.has(n.id));
        const targets = selectedVids.length
          ? selectedVids
          : state.nodes.filter((n) => n.type === "video" && (!n.data || n.data.status !== "done"));
        if (!targets.length) {
          toast("没有可运行的视频节点，请先添加或选中视频节点", "warning");
          return;
        }
        for (const v of targets) {
          await runVideoNode(v);
        }
      });
    }

    // 一键取消全部任务
    const cancelAllBtn = document.getElementById("csCancelAllBtn");
    if (cancelAllBtn) {
      cancelAllBtn.addEventListener("click", async () => {
        if (!api().manualCancelAll) return;
        const res = await api().manualCancelAll();
        if (res && res.state) applyManualTasksSync(res.state);
        toast(`已取消 ${Number((res && res.cancelled) || 0)} 个队列任务`, "info");
      });
    }

    // 防休眠手动开关（跑片时后端自动开启，此处允许用户常驻锁防休眠）
    const psBtn = document.getElementById("csPowerSaveBtn");
    if (psBtn) {
      psBtn.addEventListener("click", async () => {
        state.manualPowerSaveOn = !state.manualPowerSaveOn;
        if (api().setPowerSaveBlock) {
          await api().setPowerSaveBlock(state.manualPowerSaveOn, "canvas_manual");
        }
        psBtn.classList.toggle("is-active", state.manualPowerSaveOn);
        psBtn.title = state.manualPowerSaveOn ? "防休眠：常开（点击恢复自动）" : "防休眠：自动（点击切换常开）";
        toast(state.manualPowerSaveOn ? "已开启画布常驻防休眠保护" : "已恢复跑片自动防休眠模式", "info");
      });
    }

    // 抓手平移 / 框选模式切换按钮
    const toolModeBtn = document.getElementById("csToolModeBtn");
    if (toolModeBtn) {
      const SVG_SELECT = '<svg class="fs-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3a2 2 0 0 0-2 2m16-2a2 2 0 0 1 2 2m0 14a2 2 0 0 1-2 2M5 21a2 2 0 0 1-2-2M9 3h1m4 0h1m-6 18h1m4 0h1M3 9v1m0 4v1m18-6v1m0 4v1"/></svg>';
      const SVG_PAN = '<svg class="fs-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M18 11V6a2 2 0 0 0-4 0v4M14 10V4a2 2 0 0 0-4 0v6M10 10V5a2 2 0 0 0-4 0v9"/><path d="M18 11a2 2 0 0 1 4 0v3a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-6-2.8L3.4 16a2 2 0 0 1 2.8-2.8L8 15"/></svg>';
      toolModeBtn.addEventListener("click", () => {
        state.toolMode = state.toolMode === "pan" ? "select" : "pan";
        const isPan = state.toolMode === "pan";
        toolModeBtn.innerHTML = isPan ? SVG_PAN : SVG_SELECT;
        toolModeBtn.title = isPan ? "当前：抓手平移模式（点击切回框选）" : "当前：框选模式（点击切换抓手平移）";
        toolModeBtn.classList.toggle("is-primary", isPan);
        const vp = document.getElementById("csViewport");
        if (vp) vp.classList.toggle("is-space", isPan);
        toast(isPan ? "抓手模式：左键直接拖动画布（随时无限平移）" : "框选模式：左键框选多选，右键拖拽平移画布", "info");
      });
    }

    // 底部快捷添加节点悬浮栏
    document.querySelectorAll("#csFloatDock [data-add-node]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const type = btn.getAttribute("data-add-node");
        const vp = document.getElementById("csViewport");
        const rect = vp ? vp.getBoundingClientRect() : { left: 0, top: 0, width: 800, height: 500 };
        const center = NS.screenToWorld(rect.left + rect.width * 0.45, rect.top + rect.height * 0.42);
        const offset = (state.nodes.length % 5) * 28;
        addNode(type, center.x + offset, center.y + offset);
      });
    });

    // 空状态 3 步起步引导按钮
    const tplBtn = document.getElementById("csGuideTemplateBtn");
    if (tplBtn) tplBtn.addEventListener("click", () => createStandardDramaTemplate());
    const addVidBtn = document.getElementById("csGuideAddVideoBtn");
    if (addVidBtn) addVidBtn.addEventListener("click", () => addNode("video", 220, 140));
    const impImgBtn = document.getElementById("csGuideImportImgBtn");
    if (impImgBtn) {
      impImgBtn.addEventListener("click", async () => {
        if (!api().canvasImportMedia) return;
        const res = await api().canvasImportMedia({ kind: "image", multi: true });
        if (res && res.ok && Array.isArray(res.filePaths) && res.filePaths.length) {
          res.filePaths.forEach((fp, i) => {
            addNode("image", 120 + i * 310, 140, { filePath: fp, status: "done" });
          });
        }
      });
    }

    // Beta API 配置弹层
    const apiBtn = document.getElementById("csApiBetaBtn");
    const apiModal = document.getElementById("csApiModal");
    const apiClose = document.getElementById("csApiModalClose");
    if (apiBtn) apiBtn.addEventListener("click", () => openApiBetaModal());
    if (apiClose && apiModal) apiClose.addEventListener("click", () => (apiModal.style.display = "none"));
    if (apiModal) {
      apiModal.addEventListener("click", (e) => {
        if (e.target === apiModal) apiModal.style.display = "none";
      });
    }

    const saveApiBtn = document.getElementById("csGeminiSaveBtn");
    if (saveApiBtn) {
      saveApiBtn.addEventListener("click", async () => {
        if (!api().geminiSaveConfig) return;
        const keyVal = (document.getElementById("csGeminiApiKey") || {}).value || "";
        const patch = {
          baseUrl: (document.getElementById("csGeminiBaseUrl") || {}).value || "",
          textModel: (document.getElementById("csGeminiTextModel") || {}).value || "",
          imageModel: (document.getElementById("csGeminiImageModel") || {}).value || "",
        };
        if (keyVal.trim()) patch.apiKey = keyVal.trim();
        const res = await api().geminiSaveConfig(patch);
        if (res && res.ok) {
          toast("Gemini API (Beta) 配置已加密保存", "success");
          if (apiModal) apiModal.style.display = "none";
        }
      });
    }

    const testApiBtn = document.getElementById("csGeminiTestBtn");
    if (testApiBtn) {
      testApiBtn.addEventListener("click", async () => {
        const msgEl = document.getElementById("csGeminiTestMsg");
        if (msgEl) {
          msgEl.textContent = "正在测试连通性...";
          msgEl.className = "cs-test-msg";
        }
        if (!api().geminiTestConnection) return;
        const res = await api().geminiTestConnection({
          apiKey: ((document.getElementById("csGeminiApiKey") || {}).value || "").trim(),
          baseUrl: ((document.getElementById("csGeminiBaseUrl") || {}).value || "").trim(),
          textModel: ((document.getElementById("csGeminiTextModel") || {}).value || "").trim(),
        });
        if (msgEl) {
          if (res && res.ok) {
            msgEl.textContent = `✅ 连接成功 · 模型: ${res.model}`;
            msgEl.className = "cs-test-msg is-ok";
          } else {
            msgEl.textContent = `❌ 连接失败: ${(res && res.error) || "未知错误"}`;
            msgEl.className = "cs-test-msg is-err";
          }
        }
      });
    }
  }

  async function init() {
    if (state.initialized) return;
    state.initialized = true;

    if (NS.bindViewSwitcher) NS.bindViewSwitcher();
    if (NS.bindViewportInteractions) NS.bindViewportInteractions();
    if (NS.bindNodeAndWireEvents) NS.bindNodeAndWireEvents();
    bindTopbarAndModalEvents();

    if (api().canvasListSkills) {
      try {
        const s = await api().canvasListSkills();
        if (s && s.ok && Array.isArray(s.skills)) state.skills = s.skills;
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("canvas_actions.js:init", _swallowErr); }
    }

    if (api().manualGetState) {
      try {
        const ms = await api().manualGetState();
        if (ms) applyManualTasksSync(ms);
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("canvas_actions.js:init", _swallowErr); }
    }
    if (api().onManualUpdated) {
      api().onManualUpdated((nextState) => {
        scheduleSyncManualTasks(nextState);
      });
    }

    await refreshProjectList();
    if (state.projects.length > 0 && api().canvasLoadGraph) {
      const loaded = await api().canvasLoadGraph(state.projects[0].id);
      if (loaded && loaded.ok && loaded.graph) {
        const g = loaded.graph;
        state.projectId = g.id || state.projects[0].id;
        state.projectTitle = g.title || state.projectId;
        state.panX = Number.isFinite(g.panX) ? g.panX : 80;
        state.panY = Number.isFinite(g.panY) ? g.panY : 70;
        state.zoom = Number.isFinite(g.zoom) ? g.zoom : 1;
        state.nodes = Array.isArray(g.nodes) ? g.nodes : [];
        state.edges = Array.isArray(g.edges) ? g.edges : [];
      }
    }

    if (NS.applyTransformImmediate) NS.applyTransformImmediate();
    if (NS.renderAll) NS.renderAll();
  }

  Object.assign(NS, {
    handleNodeAction,
    updateQueueHud,
    flushPendingManualSync,
    openAssetLightbox,
    init,
  });

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => {
      init().catch((_swallowErr) => typeof __swallow === "function" && __swallow("canvas_actions.js:initCanvasActionsModule", _swallowErr));
    });
  } else {
    setTimeout(() => init().catch((_swallowErr) => typeof __swallow === "function" && __swallow("canvas_actions.js:initCanvasActionsModule", _swallowErr)), 90);
  }
})();
