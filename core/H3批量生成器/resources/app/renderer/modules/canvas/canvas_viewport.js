(function initCanvasViewportModule() {
  "use strict";

  const NS = window.CanvasStudioNS;
  if (!NS) return;
  const { state, api, toast, addNode, addEdge, removeSelectedNodes, undo, redo, scheduleSave } = NS;

  const VIEW_STORAGE_KEY = "h3_free_studio_view";
  const IMAGE_EXT_RE = /\.(png|jpg|jpeg|webp|bmp)$/i;
  const AUDIO_EXT_RE = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;

  let transformRaf = 0;

  // ==================== 自由创作台双视图切换（无限画布 ⇄ 极速表单） ====================
  function setFreeStudioView(view, persist = true) {
    const mode = view === "form" ? "form" : "canvas";
    const shell = document.getElementById("fsShell");
    const canvasPane = document.getElementById("fsCanvasView");
    const formPane = document.getElementById("fsFormView");
    const btnCanvas = document.getElementById("fsBtnCanvasView");
    const btnForm = document.getElementById("fsBtnFormView");

    if (shell) shell.setAttribute("data-studio-view", mode);
    if (canvasPane) canvasPane.classList.toggle("is-hidden", mode !== "canvas");
    if (formPane) formPane.classList.toggle("is-hidden", mode !== "form");
    if (btnCanvas) {
      btnCanvas.classList.toggle("is-active", mode === "canvas");
      btnCanvas.setAttribute("aria-selected", String(mode === "canvas"));
    }
    if (btnForm) {
      btnForm.classList.toggle("is-active", mode === "form");
      btnForm.setAttribute("aria-selected", String(mode === "form"));
    }
    if (persist) {
      try {
        localStorage.setItem(VIEW_STORAGE_KEY, mode);
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("canvas_viewport.js:setFreeStudioView", _swallowErr); }
    }
    if (mode === "form") {
      if (window.ManualStudio && typeof window.ManualStudio.flushIfDirty === "function") {
        window.ManualStudio.flushIfDirty();
      }
    } else if (NS.flushPendingManualSync) {
      NS.flushPendingManualSync();
      applyTransformImmediate();
    }
  }

  function bindViewSwitcher() {
    const btnCanvas = document.getElementById("fsBtnCanvasView");
    const btnForm = document.getElementById("fsBtnFormView");
    if (btnCanvas) btnCanvas.addEventListener("click", () => setFreeStudioView("canvas", true));
    if (btnForm) btnForm.addEventListener("click", () => setFreeStudioView("form", true));

    let saved = "canvas";
    try {
      const v = localStorage.getItem(VIEW_STORAGE_KEY);
      if (v === "form" || v === "canvas") saved = v;
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("canvas_viewport.js:bindViewSwitcher", _swallowErr); }
    setFreeStudioView(saved, false);
  }

  // ==================== 60fps 硬件加速坐标与变换 ====================
  function screenToWorld(clientX, clientY) {
    const vp = document.getElementById("csViewport");
    if (!vp) return { x: 120, y: 120 };
    const rect = vp.getBoundingClientRect();
    return {
      x: (clientX - rect.left - state.panX) / state.zoom,
      y: (clientY - rect.top - state.panY) / state.zoom,
    };
  }

  function applyTransformImmediate() {
    transformRaf = 0;
    const world = document.getElementById("csWorld");
    const vp = document.getElementById("csViewport");
    const readout = document.getElementById("csZoomReadout");
    if (world) {
      world.style.transform = `translate3d(${state.panX}px, ${state.panY}px, 0) scale(${state.zoom})`;
    }
    if (vp) {
      const gridStep = Math.max(10, Math.round(24 * state.zoom));
      const bgX = ((Math.round(state.panX) % gridStep) + gridStep) % gridStep;
      const bgY = ((Math.round(state.panY) % gridStep) + gridStep) % gridStep;
      vp.style.backgroundSize = `${gridStep}px ${gridStep}px`;
      vp.style.backgroundPosition = `${bgX}px ${bgY}px`;
    }
    if (readout) {
      readout.textContent = `${Math.round(state.zoom * 100)}%`;
    }
  }

  function applyTransform() {
    if (transformRaf) return;
    transformRaf = requestAnimationFrame(applyTransformImmediate);
  }

  function setZoom(nextZoom, pivotClientX, pivotClientY) {
    const clamped = Math.max(0.15, Math.min(3.0, Number(nextZoom) || 1));
    const vp = document.getElementById("csViewport");
    if (vp && typeof pivotClientX === "number" && typeof pivotClientY === "number") {
      const rect = vp.getBoundingClientRect();
      const px = pivotClientX - rect.left;
      const py = pivotClientY - rect.top;
      const wx = (px - state.panX) / state.zoom;
      const wy = (py - state.panY) / state.zoom;
      state.zoom = clamped;
      state.panX = px - wx * clamped;
      state.panY = py - wy * clamped;
    } else {
      state.zoom = clamped;
    }
    applyTransform();
  }

  function fitView() {
    const vp = document.getElementById("csViewport");
    if (!vp) return;
    if (!state.nodes.length) {
      state.panX = 80;
      state.panY = 70;
      state.zoom = 1;
      applyTransformImmediate();
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of state.nodes) {
      minX = Math.min(minX, n.x);
      minY = Math.min(minY, n.y);
      maxX = Math.max(maxX, n.x + 280);
      maxY = Math.max(maxY, n.y + 240);
    }
    const rect = vp.getBoundingClientRect();
    const w = Math.max(300, rect.width - 120);
    const h = Math.max(240, rect.height - 140);
    const spanX = Math.max(200, maxX - minX);
    const spanY = Math.max(180, maxY - minY);
    const zoom = Math.max(0.35, Math.min(1.15, Math.min(w / spanX, h / spanY)));
    state.zoom = zoom;
    state.panX = Math.round((rect.width - spanX * zoom) / 2 - minX * zoom);
    state.panY = Math.round((rect.height - spanY * zoom) / 2 - minY * zoom);
    applyTransformImmediate();
    scheduleSave();
  }

  // ==================== 活跃视频解码器 LRU 池（上限 2 路防显存爆炸） ====================
  function activateVideoPlayer(nodeId) {
    if (!nodeId) return;
    state.activeVideoNodeIds = state.activeVideoNodeIds.filter((id) => id !== nodeId);
    state.activeVideoNodeIds.push(nodeId);
    while (state.activeVideoNodeIds.length > 2) {
      state.activeVideoNodeIds.shift();
    }
    if (NS.renderNodes) NS.renderNodes();
  }

  // ==================== 画布交互：平移、缩放、框选、快捷键、拖放直建 ====================
  function bindViewportInteractions() {
    const vp = document.getElementById("csViewport");
    if (!vp) return;

    let panDrag = null;
    let marqueeDrag = null;
    let suppressNextContextMenu = false;

    vp.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        // Ctrl/Meta+滚轮 或普通鼠标滚轮缩放；Shift+滚轮横向/触控板平移
        if (e.shiftKey && !e.ctrlKey) {
          state.panX -= e.deltaY || e.deltaX;
          applyTransform();
          return;
        }
        const factor = e.deltaY < 0 ? 1.1 : 0.91;
        setZoom(state.zoom * factor, e.clientX, e.clientY);
      },
      { passive: false }
    );

    vp.addEventListener("mousemove", (e) => {
      state.lastMouse = { x: e.clientX, y: e.clientY };
    });

    vp.addEventListener("mousedown", (e) => {
      if (NS.hideContextMenu) NS.hideContextMenu();
      const target = e.target;
      const isBlank =
        target === vp ||
        target.id === "csWorld" ||
        target.id === "csNodesLayer" ||
        target.id === "csWiresSvg";

      // 支持：中键拖动 / 右键在空白处拖动 / 空格+左键 / Alt+左键 / 抓手模式下左键拖动 -> 全部无缝无限平移画布
      const shouldPan =
        e.button === 1 ||
        (e.button === 2 && isBlank) ||
        (e.button === 0 && (state.spaceDown || (e.altKey && isBlank) || (state.toolMode === "pan" && isBlank)));

      if (shouldPan) {
        e.preventDefault();
        state.isInteracting = true;
        vp.classList.add("is-panning");
        panDrag = {
          button: e.button,
          moved: false,
          startX: e.clientX,
          startY: e.clientY,
          origPanX: state.panX,
          origPanY: state.panY,
        };
        return;
      }

      if (e.button === 0 && isBlank) {
        if (!e.shiftKey) {
          state.selectedIds.clear();
          state.selectedNodeId = null;
          state.inspectorOpen = false;
          if (NS.renderAll) NS.renderAll();
        }
        const rect = vp.getBoundingClientRect();
        state.isInteracting = true;
        marqueeDrag = {
          startX: e.clientX - rect.left,
          startY: e.clientY - rect.top,
          rect,
        };
      }
    });

    window.addEventListener("mousemove", (e) => {
      if (panDrag) {
        const dx = e.clientX - panDrag.startX;
        const dy = e.clientY - panDrag.startY;
        if (Math.abs(dx) > 4 || Math.abs(dy) > 4) panDrag.moved = true;
        state.panX = panDrag.origPanX + dx;
        state.panY = panDrag.origPanY + dy;
        applyTransform();
        return;
      }
      if (marqueeDrag) {
        const curX = e.clientX - marqueeDrag.rect.left;
        const curY = e.clientY - marqueeDrag.rect.top;
        const left = Math.min(marqueeDrag.startX, curX);
        const top = Math.min(marqueeDrag.startY, curY);
        const width = Math.abs(curX - marqueeDrag.startX);
        const height = Math.abs(curY - marqueeDrag.startY);
        const box = document.getElementById("csMarquee");
        if (box) {
          box.style.display = width > 6 || height > 6 ? "block" : "none";
          box.style.left = `${left}px`;
          box.style.top = `${top}px`;
          box.style.width = `${width}px`;
          box.style.height = `${height}px`;
        }
      }
    });

    window.addEventListener("mouseup", (e) => {
      if (panDrag) {
        if (panDrag.button === 2 && panDrag.moved) {
          suppressNextContextMenu = true;
        }
        panDrag = null;
        state.isInteracting = false;
        vp.classList.remove("is-panning");
        scheduleSave();
        if (NS.flushPendingManualSync) NS.flushPendingManualSync();
      }
      if (marqueeDrag) {
        const curX = e.clientX - marqueeDrag.rect.left;
        const curY = e.clientY - marqueeDrag.rect.top;
        const left = Math.min(marqueeDrag.startX, curX);
        const top = Math.min(marqueeDrag.startY, curY);
        const right = Math.max(marqueeDrag.startX, curX);
        const bottom = Math.max(marqueeDrag.startY, curY);
        const box = document.getElementById("csMarquee");
        if (box) box.style.display = "none";

        if (right - left > 8 && bottom - top > 8) {
          const wMinX = (left - state.panX) / state.zoom;
          const wMinY = (top - state.panY) / state.zoom;
          const wMaxX = (right - state.panX) / state.zoom;
          const wMaxY = (bottom - state.panY) / state.zoom;
          for (const n of state.nodes) {
            if (n.x + 276 >= wMinX && n.x <= wMaxX && n.y + 220 >= wMinY && n.y <= wMaxY) {
              state.selectedIds.add(n.id);
              state.selectedNodeId = n.id;
            }
          }
          if (NS.renderAll) NS.renderAll();
        }
        marqueeDrag = null;
        state.isInteracting = false;
        if (NS.flushPendingManualSync) NS.flushPendingManualSync();
      }
    });

    // 右键轻点呼出建节点菜单；右键拖动平移后自动抑制菜单
    vp.addEventListener("contextmenu", (e) => {
      if (suppressNextContextMenu) {
        suppressNextContextMenu = false;
        e.preventDefault();
        return;
      }
      const isBlank =
        e.target === vp ||
        e.target.id === "csWorld" ||
        e.target.id === "csNodesLayer" ||
        e.target.id === "csWiresSvg";
      if (!isBlank) return;
      e.preventDefault();
      if (NS.showContextMenu) NS.showContextMenu(e.clientX, e.clientY);
    });

    vp.addEventListener("dblclick", (e) => {
      const isBlank = e.target === vp || e.target.id === "csWorld" || e.target.id === "csNodesLayer";
      if (!isBlank) return;
      if (NS.showContextMenu) NS.showContextMenu(e.clientX, e.clientY);
    });

    // Windows 外部文件拖放直建图片/音频节点（拖到视频节点上则自动连线）
    vp.addEventListener("dragover", (e) => {
      e.preventDefault();
      vp.classList.add("is-drag-over");
    });
    vp.addEventListener("dragleave", () => vp.classList.remove("is-drag-over"));
    vp.addEventListener("drop", (e) => {
      e.preventDefault();
      vp.classList.remove("is-drag-over");
      const files = e.dataTransfer && e.dataTransfer.files;
      if (!files || !files.length || !api().getDroppedFilePath) return;

      const dropNodeEl = e.target && e.target.closest ? e.target.closest(".cs-node") : null;
      const targetNodeId = dropNodeEl ? dropNodeEl.getAttribute("data-node-id") : "";
      const targetNode = targetNodeId ? state.nodes.find((n) => n.id === targetNodeId) : null;
      const pos = screenToWorld(e.clientX, e.clientY);

      let created = 0;
      for (let i = 0; i < files.length; i++) {
        const fp = api().getDroppedFilePath(files[i]);
        if (!fp) continue;
        if (IMAGE_EXT_RE.test(fp)) {
          if (targetNode && targetNode.type === "image") {
            targetNode.data.filePath = fp;
            targetNode.data.status = "done";
          } else {
            const x = targetNode ? targetNode.x - 330 : pos.x + created * 36;
            const y = targetNode ? targetNode.y + created * 220 : pos.y + created * 36;
            const imgNode = addNode("image", x, y, { filePath: fp, status: "done" });
            if (targetNode && targetNode.type === "video") addEdge(imgNode.id, targetNode.id);
          }
          created++;
        } else if (AUDIO_EXT_RE.test(fp)) {
          const x = targetNode ? targetNode.x - 330 : pos.x + created * 36;
          const y = targetNode ? targetNode.y + 240 + created * 140 : pos.y + created * 36;
          const audNode = addNode("audio", x, y, { filePath: fp });
          if (targetNode && targetNode.type === "video") addEdge(audNode.id, targetNode.id);
          created++;
        }
      }
      if (created > 0) {
        scheduleSave();
        if (NS.renderAll) NS.renderAll();
        toast(`已导入 ${created} 个素材节点到画布`, "success");
      }
    });

    // 快捷键说明面板开关（点击按钮展开/收起，点外部或按 Esc 自动收起）
    const shortcutsBtn = document.getElementById("csShortcutsBtn");
    const shortcutsPop = document.getElementById("csShortcutsPopover");
    const shortcutsClose = document.getElementById("csShortcutsCloseBtn");
    const setShortcutsOpen = (open) => {
      if (!shortcutsPop || !shortcutsBtn) return;
      const show = Boolean(open);
      shortcutsPop.hidden = !show;
      shortcutsBtn.classList.toggle("is-active", show);
      shortcutsBtn.setAttribute("aria-expanded", String(show));
    };
    if (shortcutsBtn && shortcutsPop) {
      shortcutsBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        setShortcutsOpen(shortcutsPop.hidden);
      });
      if (shortcutsClose) {
        shortcutsClose.addEventListener("click", (e) => {
          e.stopPropagation();
          setShortcutsOpen(false);
        });
      }
      document.addEventListener("pointerdown", (e) => {
        if (shortcutsPop.hidden) return;
        if (shortcutsPop.contains(e.target) || shortcutsBtn.contains(e.target)) return;
        setShortcutsOpen(false);
      });
    }

    // 键盘快捷键（仅在画布激活且非输入框聚焦时触发）
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (shortcutsPop && !shortcutsPop.hidden) {
          e.preventDefault();
          setShortcutsOpen(false);
          return;
        }
        if (state.inspImgPickerOpen) {
          e.preventDefault();
          state.inspImgPickerOpen = false;
          if (NS.renderInspector) NS.renderInspector();
          return;
        }
      }
      const tab = document.getElementById("tab-storyboard");
      const canvasPane = document.getElementById("fsCanvasView");
      if (!tab || !tab.classList.contains("active") || !canvasPane || canvasPane.classList.contains("is-hidden")) {
        return;
      }
      const tag = (document.activeElement && document.activeElement.tagName) || "";
      if (["INPUT", "TEXTAREA", "SELECT"].includes(tag)) return;

      if (e.code === "Space") {
        e.preventDefault();
        state.spaceDown = true;
        vp.classList.add("is-space");
        return;
      }
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && key === "s") {
        e.preventDefault();
        if (NS.saveNow) NS.saveNow();
        toast("已保存画布工程", "success");
        return;
      }
      if ((e.ctrlKey || e.metaKey) && key === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && key === "y") {
        e.preventDefault();
        redo();
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        removeSelectedNodes();
        return;
      }
      if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && key === "a") {
        e.preventDefault();
        if (NS.showContextMenu) NS.showContextMenu(state.lastMouse.x, state.lastMouse.y);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && key === "a") {
        e.preventDefault();
        state.selectedIds.clear();
        state.selectedNodeId = null;
        state.inspectorOpen = false;
        if (NS.renderNodes) NS.renderNodes();
        if (NS.renderWires) requestAnimationFrame(NS.renderWires);
        if (NS.renderInspector) NS.renderInspector();
        return;
      }
      if (!e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && key === "a") {
        e.preventDefault();
        if (window.getSelection) {
          try { window.getSelection().removeAllRanges(); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("canvas_viewport.js:bindViewportInteractions", _swallowErr); }
        }
        state.selectedIds = new Set(state.nodes.map((n) => n.id));
        state.selectedNodeId = state.selectedIds.size === 1 ? Array.from(state.selectedIds)[0] : null;
        state.inspectorOpen = state.selectedIds.size === 1;
        if (NS.renderNodes) NS.renderNodes();
        if (NS.renderWires) requestAnimationFrame(NS.renderWires);
        if (NS.renderInspector) NS.renderInspector();
        return;
      }
      if (key === "f" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        fitView();
        return;
      }
      if (key === "r" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (e.shiftKey) {
          const cancelBtn = document.getElementById("csCancelAllBtn");
          if (cancelBtn) cancelBtn.click();
        } else {
          const selectedVids = state.nodes.filter((n) => n.type === "video" && state.selectedIds.has(n.id));
          if (selectedVids.length === 0) {
            toast("请先选中 1 个或多个视频节点，再按 R 提交选中", "warning");
          } else {
            const runBtn = document.getElementById("csBatchRunBtn");
            if (runBtn) runBtn.click();
          }
        }
        return;
      }
      if (key === "v" && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const selectedImages = Array.from(state.selectedIds)
          .map((id) => state.nodes.find((n) => n.id === id))
          .filter((n) => n && n.type === "image");
        if (selectedImages.length === 0) {
          toast("请先选中 1 个或多个「图片」节点，再按 Shift+V 统一连接到 1 个新建视频节点", "warning");
          return;
        }
        if (NS.pushHistory) NS.pushHistory();
        const maxRight = Math.max(...selectedImages.map((n) => (Number(n.x) || 0) + (n._w || 290)));
        const ys = selectedImages.map((n) => Number(n.y) || 0);
        const vx = Math.round(maxRight + 130);
        const vy = Math.round((Math.min(...ys) + Math.max(...ys)) / 2);
        const vidNode = addNode("video", vx, vy, {}, { silent: true, skipHistory: true });
        for (const imgNode of selectedImages) {
          addEdge(imgNode.id, vidNode.id, { silent: true, skipHistory: true });
        }
        state.selectedIds = new Set([vidNode.id]);
        state.selectedNodeId = vidNode.id;
        state.inspectorOpen = true;
        if (NS.renderAll) NS.renderAll();
        scheduleSave();
        toast(`已将 ${selectedImages.length} 个图片节点按顺序统一连接到 1 个新建视频节点`, "success");
        return;
      }
      if (key === "v" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (state.selectedIds.size === 0) {
          const pt = screenToWorld(state.lastMouse.x, state.lastMouse.y);
          addNode("video", pt.x, pt.y);
          toast("已在鼠标位置新建独立视频节点", "success");
          return;
        }
        const selectedImages = state.nodes.filter((n) => state.selectedIds.has(n.id) && n.type === "image");
        if (selectedImages.length === 0) {
          toast("请先选中 1 个或多个「图片」节点（或不选中任何节点按 V 新建独立视频节点）", "warning");
          return;
        }
        if (NS.pushHistory) NS.pushHistory();
        const newVideoIds = [];
        for (const imgNode of selectedImages) {
          const nw = imgNode._w || 290;
          const vx = Math.round((Number(imgNode.x) || 0) + nw + 110);
          const vy = Math.round(Number(imgNode.y) || 0);
          const vidNode = addNode("video", vx, vy, {}, { silent: true, skipHistory: true });
          addEdge(imgNode.id, vidNode.id, { silent: true, skipHistory: true });
          newVideoIds.push(vidNode.id);
        }
        state.selectedIds = new Set(newVideoIds);
        state.selectedNodeId = newVideoIds.length === 1 ? newVideoIds[0] : null;
        state.inspectorOpen = newVideoIds.length === 1;
        if (NS.renderAll) NS.renderAll();
        scheduleSave();
        toast(`已为 ${selectedImages.length} 个图片节点自动添加并连接视频节点`, "success");
        return;
      }
      if (!e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (key === "i") {
          e.preventDefault();
          const pt = screenToWorld(state.lastMouse.x, state.lastMouse.y);
          addNode("image", pt.x, pt.y);
        } else if (key === "p") {
          e.preventDefault();
          const pt = screenToWorld(state.lastMouse.x, state.lastMouse.y);
          addNode("prompt", pt.x, pt.y);
        } else if (key === "m") {
          e.preventDefault();
          const pt = screenToWorld(state.lastMouse.x, state.lastMouse.y);
          addNode("audio", pt.x, pt.y);
        }
      }
    });

    document.addEventListener("keyup", (e) => {
      if (e.code === "Space") {
        state.spaceDown = false;
        vp.classList.remove("is-space");
      }
    });
  }

  Object.assign(NS, {
    setFreeStudioView,
    bindViewSwitcher,
    screenToWorld,
    applyTransform,
    applyTransformImmediate,
    setZoom,
    fitView,
    activateVideoPlayer,
    bindViewportInteractions,
  });

  window.FreeStudioSwitcher = {
    setView: setFreeStudioView,
  };
})();
