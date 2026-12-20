(() => {
  let canvasState = {
    dramas: [],
    activeDrama: null,
    selectedDramaName: "",
  };

  function wizMediaSrc(im, thumbWidth = 0) {
    if (!im) return "";
    const p = typeof im === "string" ? im : im.path || "";
    const u = typeof im === "string" ? "" : im.url || "";
    if (p && typeof mediaUrl === "function") {
      const m = mediaUrl(p, thumbWidth);
      if (m) return m;
    }
    return u;
  }

  function escapeHtmlCanvas(s) {
    if (typeof window.escapeHtml === "function") return window.escapeHtml(s);
    return String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  let _lastCanvasSyncSig = "";
  let _canvasAutoSyncRunning = false;
  let _canvasLoadInFlight = null;

  function computeCanvasSyncSig(res) {
    const dramas = (res && res.dramas) || [];
    const hidden = (res && res.hiddenDramas) || [];
    const active = (res && res.activeDrama) || {};
    const dSig = dramas
      .map((d) => `${d.title}|${d.stage}|${d.doneSegs || 0}/${d.totalSegs || 0}|${d.allDone ? 1 : 0}|${d.mtimeMs || 0}`)
      .join(";");
    const aAssets = (active.assets || []).map((a) => a.name).join(",");
    const aFinals = (active.finalAssets || []).map((a) => a.name).join(",");
    const aSig = [
      active.title || "",
      active.stage || "",
      active.doneSegs || 0,
      active.totalSegs || 0,
      active.allDone ? 1 : 0,
      active.mtimeMs || 0,
      (active.draftFullText || "").length,
      (active.finalPreview || "").length,
      (active.storyFinalFullText || "").length,
      (active.genFinalFullText || "").length,
      (active.promptFullText || "").length,
      aAssets,
      aFinals,
      active.videoCount || 0,
    ].join("|");
    const legacyCnt = (res && res.legacyData && res.legacyData.count) || 0;
    return `${dSig}##${hidden.join(",")}##${aSig}##${legacyCnt}`;
  }

  async function loadCanvasData(showToastTip = false, isAutoSync = false) {
    if (!window.h3Studio || !window.h3Studio.getCanvasData) return;
    if (isAutoSync && (_canvasAutoSyncRunning || _canvasLoadInFlight)) return;
    if (!isAutoSync && !showToastTip && _canvasLoadInFlight) return _canvasLoadInFlight;
    if (isAutoSync) {
      const ae = document.activeElement;
      if (ae && (ae.closest("#wizBody textarea, #wizBody input, #wizNewDramaBar input") || ae.id === "wizDraftEditor")) {
        return;
      }
      const playingVid = document.querySelector("#wizBody video");
      if (playingVid && !playingVid.paused && !playingVid.ended) {
        return;
      }
      _canvasAutoSyncRunning = true;
    }
    const runTask = (async () => {
      try {
        const res = await window.h3Studio.getCanvasData({ drama: canvasState.selectedDramaName, autoSync: isAutoSync });
        const sig = computeCanvasSyncSig(res);
        if (isAutoSync && sig === _lastCanvasSyncSig) return;
        _lastCanvasSyncSig = sig;
        canvasState.dramas = res.dramas || [];
        canvasState.hiddenDramas = res.hiddenDramas || [];
        canvasState.legacyData = res.legacyData || { hasLegacy: false, count: 0, sampleItems: [] };
        canvasState.activeDrama = res.activeDrama || null;
        canvasState.loadedProjectPath = res.loadedProjectPath || "";
        if (canvasState.activeDrama && !canvasState.selectedDramaName) {
          canvasState.selectedDramaName = canvasState.activeDrama.title;
        }
        if (typeof renderWizardShell === "function") renderWizardShell(isAutoSync);
        if (canvasState.legacyData.hasLegacy && !window.__wizLegacyPromptShown) {
          window.__wizLegacyPromptShown = true;
          wizOpenLegacyMigrationModal();
        } else if (!canvasState.legacyData.hasLegacy) {
          wizCloseLegacyMigrationModal();
        }
        if (showToastTip && typeof showToast === "function") showToast("已同步最新剧本、图片与视频工程", "success");
      } catch (err) {
        if (!isAutoSync && typeof showToast === "function") showToast("加载画布失败：" + (err.message || err), "error");
      } finally {
        if (isAutoSync) _canvasAutoSyncRunning = false;
        if (_canvasLoadInFlight === runTask) _canvasLoadInFlight = null;
      }
    })();
    if (!isAutoSync) _canvasLoadInFlight = runTask;
    return runTask;
  }

  function startCanvasAutoRefresh() {
    if (window.__wizAutoRefreshStarted) return;
    window.__wizAutoRefreshStarted = true;
    const isCanvasActive = () => {
      const pane = document.getElementById("tab-canvas");
      return Boolean(pane && pane.classList.contains("active"));
    };
    setInterval(() => {
      if (document.visibilityState === "visible" && isCanvasActive()) {
        loadCanvasData(false, true);
      }
    }, 60000);
    let focusSyncTimer = null;
    const scheduleFocusSync = () => {
      if (!isCanvasActive()) return;
      clearTimeout(focusSyncTimer);
      focusSyncTimer = setTimeout(() => {
        if (document.visibilityState === "visible" && isCanvasActive()) {
          loadCanvasData(false, true);
        }
      }, 300);
    };
    window.addEventListener("focus", scheduleFocusSync);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") scheduleFocusSync();
    });
    if (window.h3Studio && typeof window.h3Studio.onStateUpdated === "function") {
      let timer = null;
      let lastSbRev = -1;
      let lastCompSeq = -1;
      window.h3Studio.onStateUpdated((st) => {
        if (!isCanvasActive()) return;
        const curSbRev = Number((st && st.storyboardRev) || 0);
        const curCompSeq = Number((st && st.completionSeq) || 0);
        if (lastSbRev === -1) {
          lastSbRev = curSbRev;
          lastCompSeq = curCompSeq;
          return;
        }
        // 仅当磁盘文件变动(storyboardRev)或真的有新成片完成(completionSeq)时才同步，彻底杜绝跑片进度推送狂扫55个目录导致卡顿
        if (curSbRev === lastSbRev && curCompSeq === lastCompSeq) return;
        lastSbRev = curSbRev;
        lastCompSeq = curCompSeq;
        clearTimeout(timer);
        timer = setTimeout(() => loadCanvasData(false, true), 2000);
      });
    }
  }
  startCanvasAutoRefresh();

  async function jumpCanvasToBatch() {
    const d = canvasState.activeDrama;
    if (d && d.promptFile && window.h3Studio.loadProject) {
      try {
        await window.h3Studio.loadProject(d.promptFile);
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard.js:jumpCanvasToBatch", _swallowErr); }
    }
    switchTab("h3");
  }


  const WIZARD_STATE = {
    step: 1,
    step3View: (() => {
      try {
        return localStorage.getItem("h3_wiz_step3_view") === "all" ? "all" : "scene";
      } catch {
        return "scene";
      }
    })(),
    manualStepDrama: "",
    draftEditMode: false,
    draftDirty: false,
    searchQuery: "",
    step4VerBySeg: {},
    scriptFontScale: (() => {
      try {
        const v = Number(localStorage.getItem("h3_wiz_script_font_scale"));
        return Number.isFinite(v) && v >= 0.85 && v <= 1.6 ? v : 1.15;
      } catch {
        return 1.15;
      }
    })(),
    sidebarCollapsed: (() => {
      try {
        return localStorage.getItem("h3_wiz_sidebar_collapsed") === "1";
      } catch {
        return false;
      }
    })(),
  };


  // 供子模块（wizard_script_reader / wizard_step3 / wizard_step4）共享的核心上下文
  const W = (window.__H3_WIZ__ = {
    canvasState,
    WIZARD_STATE,
    wizMediaSrc,
    escapeHtmlCanvas,
    loadCanvasData,
    jumpCanvasToBatch,
  });
  const renderDramaScriptReaderParts = (...a) => W.renderDramaScriptReaderParts(...a);
  const renderScriptFontControlHtml = (...a) => W.renderScriptFontControlHtml(...a);
  const wizGetImageFeedbackEntry = (...a) => W.wizGetImageFeedbackEntry && W.wizGetImageFeedbackEntry(...a);
  const wizGetImageFeedbackNote = (...a) => W.wizGetImageFeedbackNote(...a);
  const wizGetEffectiveStep3Sets = (...a) => W.wizGetEffectiveStep3Sets(...a);
  const wizParseStep3SceneGroups = (...a) => W.wizParseStep3SceneGroups(...a);
  const wizRenderStep3SceneViewHtml = (...a) => W.wizRenderStep3SceneViewHtml(...a);
  const wizApplyStep3SceneHighlight = (...a) => W.wizApplyStep3SceneHighlight && W.wizApplyStep3SceneHighlight(...a);
  const wizRenderStep4StudioHtml = (...a) => W.wizRenderStep4StudioHtml(...a);

  function wizApplySidebarState() {
    const shell = document.getElementById("wizardShell");
    const expandBtn = document.getElementById("wizBtnExpandSidebar");
    if (shell) shell.classList.toggle("is-sidebar-collapsed", Boolean(WIZARD_STATE.sidebarCollapsed));
    if (expandBtn) expandBtn.style.display = WIZARD_STATE.sidebarCollapsed ? "inline-flex" : "none";
  }

  function wizToggleSidebar(collapsed) {
    WIZARD_STATE.sidebarCollapsed =
      typeof collapsed === "boolean" ? collapsed : !WIZARD_STATE.sidebarCollapsed;
    try {
      localStorage.setItem("h3_wiz_sidebar_collapsed", WIZARD_STATE.sidebarCollapsed ? "1" : "0");
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard.js:wizToggleSidebar", _swallowErr); }
    wizApplySidebarState();
  }

  function inferWizardStepForDrama(d) {
    if (!d) return 1;
    if (d.promptFile) return 4;
    if (d.finalFile || d.storyFinalFile || d.genFinalFile) return 3;
    if (d.draftFile) return 2;
    return 1;
  }

  function getDramaStepBadge(d) {
    if (d && d.allDone) return { text: `✓ 完成 (${d.doneSegs}/${d.totalSegs})`, cls: "is-done" };
    if (d && d.promptFile && Number(d.doneSegs || 0) > 0 && Number(d.totalSegs || 0) > 0) {
      return { text: `跑片中 ${d.doneSegs}/${d.totalSegs}`, cls: "is-ready" };
    }
    if (d.promptFile) return { text: "第 4 步 · 可生成视频", cls: "is-ready" };
    if (d.finalFile || d.storyFinalFile || d.genFinalFile) return { text: "第 3 步 · 待确认提示词", cls: "is-prog" };
    if (d.draftFile) return { text: "第 2 步 · 已有初稿，待配图", cls: "is-prog" };
    return { text: "第 1 步 · 等待 AI 初稿", cls: "is-wait" };
  }

  function wizSetStep(step) {
    if (WIZARD_STATE.draftDirty && WIZARD_STATE.draftEditMode) {
      if (typeof showToast === "function") {
        showToast("当前剧本初稿有未保存的修改，请先点「💾 保存修改」或切回阅读模式", "warning");
      }
      return;
    }
    WIZARD_STATE.step = Math.max(1, Math.min(4, Number(step) || 1));
    WIZARD_STATE.manualStepDrama = (canvasState.activeDrama && canvasState.activeDrama.title) || canvasState.selectedDramaName || "";
    renderWizardShell();
  }

  function wizPrevStep() {
    wizSetStep(WIZARD_STATE.step - 1);
  }

  function wizNextStep() {
    const d = canvasState.activeDrama;
    if (WIZARD_STATE.step === 1 && (!d || !d.draftFile)) {
      if (typeof showToast === "function") showToast("请先让 AI 生成剧本初稿（或点导入已有剧本），再进入下一步", "warning");
      return;
    }
    if (WIZARD_STATE.step < 4) {
      wizSetStep(WIZARD_STATE.step + 1);
    } else {
      wizRunVideo();
    }
  }

  function wizSelectDrama(title) {
    if (!title) return;
    if (WIZARD_STATE.draftDirty && WIZARD_STATE.draftEditMode && title !== canvasState.selectedDramaName) {
      if (typeof showToast === "function") {
        showToast("当前剧本初稿有未保存的修改，请先点「💾 保存修改」后再切换短剧", "warning");
      }
      return;
    }
    canvasState.selectedDramaName = title;
    WIZARD_STATE.draftEditMode = false;
    WIZARD_STATE.draftDirty = false;
    WIZARD_STATE.manualStepDrama = "";
    WIZARD_STATE.step4SceneIdx = 0;
    WIZARD_STATE.step4SegIdx = 0;
    const matchedDrama = (canvasState.dramas || []).find((d) => d.title === title);
    if (matchedDrama && matchedDrama.promptFile && typeof loadProject === "function") {
      if (typeof isRunLockedNow !== "function" || !(window.STATE && window.STATE.runLock)) {
        loadProject(matchedDrama.promptFile).catch((_swallowErr) => typeof __swallow === "function" && __swallow("wizard.js:wizSelectDrama", _swallowErr));
      }
    }
    loadCanvasData(false);
  }

  function wizToggleNewDramaBar(show) {
    const bar = document.getElementById("wizNewDramaBar");
    const inp = document.getElementById("wizNewDramaInput");
    if (!bar) return;
    bar.style.display = show ? "flex" : "none";
    if (show && inp) {
      inp.value = "";
      inp.focus();
    }
  }

  async function wizConfirmCreateDrama() {
    const inp = document.getElementById("wizNewDramaInput");
    const raw = inp ? inp.value.trim() : "";
    if (!raw) {
      if (typeof showToast === "function") showToast("请输入新短剧名称", "warning");
      return;
    }
    if (!window.h3Studio || !window.h3Studio.createDramaProject) return;
    const res = await window.h3Studio.createDramaProject({ title: raw });
    if (res && res.ok) {
      wizToggleNewDramaBar(false);
      canvasState.selectedDramaName = res.title;
      WIZARD_STATE.step = 1;
      WIZARD_STATE.manualStepDrama = res.title;
      await loadCanvasData(false);
      if (typeof showToast === "function") showToast(`已创建《${res.title}》标准工程包，请前往 AI 生成剧本初稿`, "success");
    } else if (typeof showToast === "function") {
      showToast((res && res.error) || "创建工程包失败", "error");
    }
  }

  async function wizSaveDraft() {
    const d = canvasState.activeDrama;
    const ta = document.getElementById("wizDraftEditor");
    if (!d || !ta || !window.h3Studio || !window.h3Studio.saveWizardDraft) return;
    const res = await window.h3Studio.saveWizardDraft({
      title: d.title,
      filePath: d.draftFile || "",
      content: ta.value,
    });
    if (res && res.ok) {
      WIZARD_STATE.draftDirty = false;
      if (typeof showToast === "function") showToast("✅ 剧本初稿已保存", "success");
      await loadCanvasData(false);
    } else if (typeof showToast === "function") {
      showToast((res && res.error) || "保存失败", "error");
    }
  }

  async function wizImportFiles(kind, filePaths = null) {
    if (!window.h3Studio || !window.h3Studio.importWizardFiles) {
      if (typeof showToast === "function") {
        showToast("⚠️ 主进程接口尚未加载，请完全关闭并重启《视频工作台 Pro》后再试", "warning");
      }
      return;
    }
    const d = canvasState.activeDrama;
    const title = (d && d.title) || canvasState.selectedDramaName;
    if (!title) {
      if (typeof showToast === "function") {
        showToast("请先在左侧点击「➕ 新建一部短剧」或选择一部短剧", "warning");
      }
      return;
    }
    try {
      const res = await window.h3Studio.importWizardFiles({ title, kind, filePaths });
      if (res && res.ok) {
        if (typeof showToast === "function") {
          showToast(
            kind === "finalImages"
              ? `✅ 已导入 ${res.copied.length} 张定稿分镜图到 02_图片与分镜/定稿分镜`
              : kind === "images"
              ? `✅ 已导入 ${res.copied.length} 张图片到 02_图片与分镜`
              : "✅ 已导入剧本到 01_剧本",
            "success"
          );
        }
        await loadCanvasData(false);
      } else if (res && !res.canceled) {
        if (typeof showToast === "function") {
          showToast((res && res.error) || "未导入任何有效文件，请确认文件存在且格式正确", "warning");
        }
      }
    } catch (err) {
      if (typeof showToast === "function") {
        showToast(`导入失败：${(err && err.message) || err}`, "error");
      }
    }
  }

  async function wizHandleDrop(ev) {
    ev.preventDefault();
    const zone = document.getElementById("wizImgGalleryCard");
    if (zone) zone.classList.remove("drag-over");
    const files = [...((ev.dataTransfer && ev.dataTransfer.files) || [])];
    if (!files.length || !window.h3Studio || !window.h3Studio.getDroppedFilePath) return;
    const paths = files.map((f) => window.h3Studio.getDroppedFilePath(f)).filter(Boolean);
    if (paths.length) await wizImportFiles("images", paths);
  }

  function wizTriggerGridCrop() {
    const inp = document.getElementById("wizGridFileInput");
    if (inp) {
      inp.value = "";
      inp.click();
    }
  }

  async function wizCropAndImportGridFiles(fileList) {
    const files = [...(fileList || [])].filter((f) => /^image\//i.test(f.type) || /\.(png|jpg|jpeg|webp)$/i.test(f.name));
    if (!files.length) return;
    if (!window.h3Studio || !window.h3Studio.importWizardFiles) {
      if (typeof showToast === "function") showToast("⚠️ 主进程接口尚未加载，请重启工作台后再试", "warning");
      return;
    }
    const d = canvasState.activeDrama;
    const title = (d && d.title) || canvasState.selectedDramaName;
    if (!title) {
      if (typeof showToast === "function") showToast("请先新建或选择一部短剧", "warning");
      return;
    }
    const loadImg = (file) =>
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = String(reader.result || "");
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });

    try {
      const croppedImages = [];
      for (const file of files) {
        const img = await loadImg(file);
        const base = file.name.replace(/\.[^.]+$/, "");
        const cellW = Math.floor(img.naturalWidth / 3);
        const cellH = Math.floor(img.naturalHeight / 3);
        if (cellW < 10 || cellH < 10) continue;
        const canvas = document.createElement("canvas");
        canvas.width = cellW;
        canvas.height = cellH;
        const ctx = canvas.getContext("2d");
        let idx = 1;
        for (let r = 0; r < 3; r++) {
          for (let c = 0; c < 3; c++) {
            ctx.clearRect(0, 0, cellW, cellH);
            ctx.drawImage(img, c * cellW, r * cellH, cellW, cellH, 0, 0, cellW, cellH);
            croppedImages.push({
              name: `${base}_格${String(idx).padStart(2, "0")}.png`,
              dataUrl: canvas.toDataURL("image/png"),
            });
            idx++;
          }
        }
      }
      if (!croppedImages.length) {
        if (typeof showToast === "function") showToast("未能解析九宫格图片尺寸，请检查图片格式", "warning");
        return;
      }
      const res = await window.h3Studio.importWizardFiles({ title, kind: "cropped", croppedImages });
      if (res && res.ok) {
        if (typeof showToast === "function") {
          showToast(`✂️ 已自动裁切并导入 ${res.copied.length} 张单图到 02_图片与分镜`, "success");
        }
        await loadCanvasData(false);
      } else if (typeof showToast === "function") {
        showToast((res && res.error) || "裁切导入失败", "error");
      }
    } catch (err) {
      if (typeof showToast === "function") showToast(`九宫格裁切失败：${(err && err.message) || err}`, "error");
    }
  }


  function wizOpenDir(dirPath) {
    if (dirPath && window.h3Studio && window.h3Studio.openPath) {
      window.h3Studio.openPath(dirPath);
    }
  }


  function computeWizardStepBodySig(active, step) {
    if (!active) return `empty|${step}`;
    if (step === 1) {
      return [
        "s1",
        active.title || "",
        active.draftFile || "",
        active.finalFile || "",
        (active.draftFullText || "").length,
        (active.storyFinalFullText || "").length,
        WIZARD_STATE.draftEditMode ? 1 : 0,
        WIZARD_STATE.scriptFontSize || 14,
      ].join("|");
    }
    if (step === 2) {
      const imgs = (active.assets || []).map((a) => `${a.groupKey || a.name}:${a.versionCount || 1}:${a.mtimeMs || 0}`).join(",");
      const fbs = JSON.stringify(active.draftImageFeedbacks || {});
      const selVers = JSON.stringify((WIZARD_STATE && WIZARD_STATE.selectedAssetVer) || {});
      return ["s2", active.title || "", imgs, fbs, selVers].join("|");
    }
    if (step === 3) {
      const fImgs = (active.finalAssets || []).map((a) => `${a.name}:${a.mtimeMs || 0}`).join(",");
      const fb = JSON.stringify(active.finalFeedbackData || {});
      return [
        "s3",
        active.title || "",
        active.finalFile || "",
        active.promptFile || "",
        (active.storyFinalFullText || active.finalPreview || active.genFinalFullText || active.draftFullText || "").length,
        fImgs,
        fb,
        WIZARD_STATE.step3View || "scene",
        WIZARD_STATE.scriptFontSize || 14,
      ].join("|");
    }
    return [
      "s4",
      active.title || "",
      active.promptFile || "",
      active.videoCount || 0,
      active.doneSegs || 0,
      active.totalSegs || 0,
      (active.videos || []).map((v) => `${v.name}:${v.mtimeMs || 0}`).join(","),
    ].join("|");
  }

  function renderWizardDramaList() {
    const listEl = document.getElementById("wizDramaList");
    const countEl = document.getElementById("wizDramaCount");
    if (!listEl) return;
    const dramas = canvasState.dramas || [];
    const active = canvasState.activeDrama || { title: canvasState.selectedDramaName || "新短剧项目" };
    if (countEl) countEl.textContent = `${dramas.length} 部`;

    const hiddenList = canvasState.hiddenDramas || [];
    const q = String(WIZARD_STATE.searchQuery || "").trim().toLowerCase();
    const visibleDramas = q ? dramas.filter((d) => String(d.title || "").toLowerCase().includes(q)) : dramas;
    const cardsHtml = visibleDramas.length
      ? visibleDramas
          .map((d) => {
            const b = getDramaStepBadge(d);
            const isActive = d.title === active.title;
            const safeJsTitle = escapeHtmlCanvas(d.title).replace(/'/g, "\\'");
            return `<div class="wizard-drama-card ${isActive ? "active" : ""}" onclick="wizSelectDrama('${safeJsTitle}')">
              <div class="wizard-drama-info">
                <div class="wizard-drama-name">${escapeHtmlCanvas(d.title)}</div>
                <span class="wizard-stage-tag ${b.cls}">${b.text}</span>
              </div>
              <button type="button" class="wizard-drama-hide-btn" title="从列表移除（不删本地文件）" onclick="wizHideDrama('${safeJsTitle}', event)">×</button>
            </div>`;
          })
          .join("")
      : `<div style="font-size:12px;color:var(--muted);padding:14px 8px;text-align:center;">${q ? "未找到匹配的剧本" : "暂无剧本，点上方「＋ 加入剧本」"}</div>`;
    const hiddenFooter = hiddenList.length
      ? `<div class="wizard-hidden-bar">
          <span>已移除 ${hiddenList.length} 部</span>
          <button type="button" class="wizard-hidden-restore-btn" onclick="wizOpenRestoreModal()">选择加入</button>
        </div>`
      : "";
    const prevListScroll = listEl.scrollTop;
    listEl.innerHTML = cardsHtml + hiddenFooter;
    if (prevListScroll) listEl.scrollTop = prevListScroll;
  }

  function renderWizardShell(isAutoSync = false) {
    const listEl = document.getElementById("wizDramaList");
    const titleBadge = document.getElementById("wizActiveTitleBadge");
    const bodyEl = document.getElementById("wizBody");
    const hintEl = document.getElementById("wizFooterHint");
    const btnPrev = document.getElementById("wizBtnPrev");
    const btnNext = document.getElementById("wizBtnNext");
    if (!listEl || !bodyEl) return;
    wizApplySidebarState();

    const active = canvasState.activeDrama || { title: canvasState.selectedDramaName || "新短剧项目" };
    if (WIZARD_STATE.manualStepDrama !== active.title) {
      WIZARD_STATE.step = inferWizardStepForDrama(active);
      WIZARD_STATE.manualStepDrama = active.title;
    }

    if (titleBadge) titleBadge.textContent = active.title || "未命名剧目";
    renderWizardDramaList();

    document.querySelectorAll("#wizStepper .wiz-step-pill").forEach((el) => {
      const s = Number(el.dataset.step);
      el.classList.toggle("active", s === WIZARD_STATE.step);
      el.classList.toggle("done", s < WIZARD_STATE.step);
    });

    if (btnPrev) btnPrev.style.visibility = WIZARD_STATE.step === 1 ? "hidden" : "visible";
    const pkg = active.pkgDirs || {};
    const step = WIZARD_STATE.step;

    // 后台自动同步时：若当前正在看的步骤内容（剧本/初稿图/定稿图）完全没变，绝不销毁重建 #wizBody，彻底杜绝滚回第一行和图片重解码卡顿！
    const curBodySig = computeWizardStepBodySig(active, step);
    if (isAutoSync && curBodySig === _lastWizardBodySig && bodyEl.children.length > 0) {
      return;
    }
    _lastWizardBodySig = curBodySig;

    // 通用记录 #wizBody 内部所有滚动容器的 scrollTop（含剧本区、定稿图区、按场次列表等）
    const savedScrolls = [];
    bodyEl.querySelectorAll(".sr-wrap, #wizStep3RightCard, #wizImgGalleryCard, .wiz-s3-scene-list, .wiz-script-flat, .fs-script-scroll").forEach((el, idx) => {
      if (el.scrollTop > 0) {
        savedScrolls.push({
          id: el.id || "",
          cls: el.className || "",
          idx,
          top: el.scrollTop,
        });
      }
    });
    const prevStep1ScrollEl = step === 1 ? bodyEl.querySelector(".sr-wrap") : null;
    const prevStep1Scroll = prevStep1ScrollEl ? prevStep1ScrollEl.scrollTop : 0;
    const prevStep2ScrollEl = step === 2 ? document.getElementById("wizImgGalleryCard") : null;
    const prevStep2Scroll = prevStep2ScrollEl ? prevStep2ScrollEl.scrollTop : 0;

    if (step === 1) {
      if (!active.draftFile) {
        if (hintEl) hintEl.textContent = "";
        if (btnNext) {
          btnNext.className = "btn";
          btnNext.textContent = "等待初稿…";
        }
        bodyEl.innerHTML = `
          <div class="wizard-guide-box" style="align-items:center;text-align:center;gap:14px;">
            <div style="font-size:26px;">✍️</div>
            <div style="font-size:15px;font-weight:800;">暂无剧本初稿</div>
            <div style="font-size:12.5px;color:var(--muted);">让 AI 生成初稿写入 <code>01_剧本</code>，或手动导入本地剧本</div>
            <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap;margin-top:4px;">
              <button type="button" class="btn btn-primary" onclick="loadCanvasData(true)">🔄 刷新</button>
              <button type="button" class="btn" onclick="wizImportFiles('script')">📂 导入剧本</button>
              ${pkg.scripts ? `<button type="button" class="btn" onclick="wizOpenDir('${escapeHtmlCanvas(pkg.scripts).replace(/\\/g, "\\\\").replace(/'/g, "\\'")}')">📁 打开目录</button>` : ""}
            </div>
          </div>`;
      } else {
        if (hintEl) hintEl.textContent = "";
        if (btnNext) {
          btnNext.className = "btn btn-primary";
          btnNext.textContent = "下一步：配图片 →";
        }
        const draftRaw = active.draftFullText || "";
        const isEdit = Boolean(WIZARD_STATE.draftEditMode);
        const reader = isEdit ? { tabsHtml: "", html: "" } : renderDramaScriptReaderParts(draftRaw);
        bodyEl.innerHTML = `
          <div class="wiz-script-flat">
            <div class="wiz-script-toolbar">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                ${!isEdit && reader.tabsHtml ? reader.tabsHtml : `<span style="font-size:12.5px;font-weight:700;color:var(--muted);">源码编辑模式</span>`}
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
                ${!isEdit ? renderScriptFontControlHtml() : ""}
                <button type="button" class="btn wiz-icon-btn ${isEdit ? "btn-primary" : ""}" onclick="wizToggleDraftEdit(${!isEdit})" title="${isEdit ? "返回阅读模式" : "编辑剧本源码"}">
                  <svg class="svg-ic" style="width:14px;height:14px;"><use href="${isEdit ? "#ic-eye" : "#ic-edit"}"></use></svg>
                </button>
                ${isEdit ? `<button type="button" class="btn btn-primary wiz-icon-btn" onclick="wizSaveDraft()" title="保存修改"><svg class="svg-ic" style="width:14px;height:14px;"><use href="#ic-save"></use></svg></button>` : ""}
                <button type="button" class="btn wiz-icon-btn" onclick="wizImportFiles('script')" title="重新导入剧本">
                  <svg class="svg-ic" style="width:14px;height:14px;"><use href="#ic-layers"></use></svg>
                </button>
                ${pkg.scripts ? `<button type="button" class="btn wiz-icon-btn" onclick="wizOpenDir('${escapeHtmlCanvas(pkg.scripts).replace(/\\/g, "\\\\").replace(/'/g, "\\'")}')" title="打开 01_剧本 文件夹"><svg class="svg-ic" style="width:14px;height:14px;"><use href="#ic-folder"></use></svg></button>` : ""}
              </div>
            </div>
            ${
              isEdit
                ? `<textarea id="wizDraftEditor" spellcheck="false" class="input-box" oninput="window.wizMarkDraftDirty && window.wizMarkDraftDirty()" style="flex:1;min-height:340px;font-size:12.5px;line-height:1.65;resize:vertical;">${escapeHtmlCanvas(draftRaw)}</textarea>`
                : reader.html
            }
          </div>`;
      }
    } else if (step === 2) {
      const imgs = active.assets || [];
      if (hintEl) hintEl.textContent = "";
      if (btnNext) {
        btnNext.className = "btn btn-primary";
        btnNext.textContent = "下一步：敲定定稿 →";
      }
      bodyEl.innerHTML = `
        <div id="wizImgGalleryCard" class="wiz-script-flat" style="overflow-y:auto;"
             ondragover="event.preventDefault();this.style.outline='1.5px dashed var(--green)';"
             ondragleave="this.style.outline='';"
             ondrop="this.style.outline='';wizHandleDrop(event)">
          <div class="wiz-script-toolbar">
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="wizard-stage-tag ${imgs.length ? "is-ready" : "is-wait"}">${imgs.length ? `已就绪 ${imgs.length} 张` : "暂无图片"}</span>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
              <input id="wizGridFileInput" type="file" accept="image/png,image/jpeg,image/webp" multiple style="display:none;" onchange="wizCropAndImportGridFiles(this.files)" />
              <button type="button" class="btn btn-primary" style="padding:5px 11px;font-size:12px;" onclick="wizTriggerGridCrop()">✂️ 导入九宫格</button>
              <button type="button" class="btn" style="padding:5px 11px;font-size:12px;" onclick="wizImportFiles('images')">📥 导入单图</button>
              <button type="button" class="btn wiz-icon-btn" onclick="loadCanvasData(true)" title="刷新检查">
                <svg class="svg-ic" style="width:14px;height:14px;"><use href="#ic-refresh"></use></svg>
              </button>
              ${pkg.images ? `<button type="button" class="btn wiz-icon-btn" onclick="wizOpenDir('${escapeHtmlCanvas(pkg.images).replace(/\\/g, "\\\\").replace(/'/g, "\\'")}')" title="打开 02_图片与分镜"><svg class="svg-ic" style="width:14px;height:14px;"><use href="#ic-folder"></use></svg></button>` : ""}
            </div>
          </div>
          ${
            imgs.length
              ? `<div class="wiz2-grid">${imgs
                  .map((im, idx) => {
                    const versions = Array.isArray(im.versions) && im.versions.length ? im.versions : [{ label: "V1", name: im.name, path: im.path, url: im.url, mtimeMs: im.mtimeMs || 0 }];
                    const hasMultiVer = versions.length >= 2;
                    const gKey = im.groupKey || im.path || im.name;
                    const selMap = (WIZARD_STATE && WIZARD_STATE.selectedAssetVer) || {};
                    const activeVerIdx = Math.max(0, Math.min(versions.length - 1, selMap[gKey] !== undefined ? Number(selMap[gKey]) : versions.length - 1));
                    const activeVer = versions[activeVerIdx] || versions[versions.length - 1];
                    const fbEntry = wizGetImageFeedbackEntry(im.name, "draft", im.path || "", im.allPaths || null);
                    const hasFb = Boolean(fbEntry && fbEntry.note);
                    const isRevised =
                      hasMultiVer ||
                      Boolean(hasFb && fbEntry.updatedAtMs > 0 && (im.mtimeMs || 0) > fbEntry.updatedAtMs + 2000);
                    const showPendingFb = hasFb && !isRevised;
                    const cardCls = showPendingFb ? "has-fb" : isRevised ? "is-done" : "";
                    const btnCls = showPendingFb ? "has-fb" : isRevised ? "is-done" : "";
                    const shotCodeMatch = String(im.name || "").match(/^(\d+-\d+[a-z]?)(?:[_\-.]|$)/i);
                    const tagTitle = /^C\d+/i.test(im.name)
                      ? `角色 #${idx + 1}`
                      : /^P\d+/i.test(im.name)
                        ? `道具 #${idx + 1}`
                        : /^S\d+/i.test(im.name)
                          ? `空镜 #${idx + 1}`
                          : /^grid/i.test(im.name)
                            ? `九宫格 #${idx + 1}`
                            : shotCodeMatch
                              ? `镜头 ${shotCodeMatch[1]}`
                              : `镜头 #${idx + 1}`;
                    const verSwitcherHtml = hasMultiVer
                      ? `<div class="wiz2-ver-bar" onclick="event.stopPropagation()">${versions
                          .map(
                            (v, vi) =>
                              `<button type="button" class="wiz2-ver-pill ${vi === activeVerIdx ? "is-active" : ""}" onclick="wizSelectDraftAssetVersion(${idx}, ${vi})" title="切换到 ${v.label}">${v.label}</button>`
                          )
                          .join("")}</div>`
                      : "";
                    return `<div class="wiz2-card ${cardCls}" title="点击查看大图并填写初稿修改反馈" onclick="wizOpenImageLightbox(${idx})">
                      <div class="wiz2-thumb">
                        <img src="${escapeHtmlCanvas(wizMediaSrc(activeVer, 360))}" alt="${escapeHtmlCanvas(im.name)}" loading="lazy" decoding="async" />
                        <span class="sb-num-badge">#${idx + 1}</span>
                        ${hasMultiVer ? `<span class="wiz2-ver-badge">${escapeHtmlCanvas(activeVer.label)}</span>` : ""}
                        ${
                          showPendingFb
                            ? `<span class="wiz2-fb-pill">📝 有反馈</span>`
                            : isRevised
                              ? `<span class="wiz2-fb-pill is-done">✅ 修改完毕</span>`
                              : ""
                        }
                      </div>
                      ${verSwitcherHtml}
                      <div class="wiz2-foot">
                        <div class="wiz2-meta">
                          <div class="wiz2-title">${tagTitle}</div>
                          <div class="wiz2-sub" title="${escapeHtmlCanvas(im.groupKey || im.name)}">${escapeHtmlCanvas(im.displaySub || im.name)}</div>
                        </div>
                        <button type="button" class="wiz2-btn ${btnCls}" onclick="event.stopPropagation();wizOpenImageLightbox(${idx})">${showPendingFb ? "查看反馈" : isRevised ? "继续改图" : "改图反馈"}</button>
                      </div>
                    </div>`;
                  })
                  .join("")}</div>`
              : `<div class="wizard-dropzone" style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;" onclick="wizImportFiles('images')">
                  <div style="font-size:28px;">🖼️</div>
                  <div style="font-size:14.5px;font-weight:700;">拖入图片或九宫格自动裁切</div>
                  <div style="font-size:12px;color:var(--muted);">也可等待 AI 生图写入工程目录后自动同步</div>
                  <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin-top:4px;" onclick="event.stopPropagation()">
                    <button type="button" class="btn btn-primary" onclick="wizTriggerGridCrop()">✂️ 导入九宫格</button>
                    <button type="button" class="btn" onclick="wizImportFiles('images')">📥 导入单图</button>
                    <button type="button" class="btn" onclick="switchTab('storyboard')">🪟 自由创作台</button>
                  </div>
                </div>`
          }
        </div>`;
    } else if (step === 3) {
      const hasFinalScript = Boolean(
        active.finalFile || active.storyFinalFullText || active.genFinalFullText || active.finalPreview
      );
      const finalImgs = active.finalAssets || [];
      const count2k = finalImgs.filter((im) => im && im.is2kReady).length;
      const countPending2k = finalImgs.length - count2k;
      const sets = wizGetEffectiveStep3Sets(active, finalImgs);
      const usedSet = sets.effectiveUsedSet;
      const finalNotes = (active.finalFeedbackData && active.finalFeedbackData.imageNotes) || {};
      // 硬隔离：左栏只认真正的定稿剧本，绝不再回退拿初稿剧本充数
      const scriptTxt = hasFinalScript
        ? (active.storyFinalFullText || active.finalPreview || active.genFinalFullText || "")
        : "";
      const hasPrompt = Boolean(active.promptFile);
      const prevLeftEl = bodyEl.querySelector(".sr-wrap");
      const prevRightCard = document.getElementById("wizStep3RightCard");
      const prevLeftScroll = prevLeftEl ? prevLeftEl.scrollTop : 0;
      const prevRightScroll = prevRightCard ? prevRightCard.scrollTop : 0;
      if (WIZARD_STATE._lastStep3Drama !== active.title) {
        WIZARD_STATE.selectedStep3Scene = -1;
        WIZARD_STATE._lastStep3Drama = active.title;
      }
      if (hintEl) {
        hintEl.textContent = hasPrompt
          ? "✅ 已就绪视频提示词"
          : (!hasFinalScript
            ? (finalImgs.length ? `✨ 已检测到 ${count2k} 张 2K 成品图，核验完毕后即可出定稿剧本` : "请先在 ② 配图片 改好初稿分镜，再图生图精绘 2K 成品放入 定稿分镜/")
            : "");
      }
      if (btnNext) {
        btnNext.className = hasPrompt ? "btn btn-success" : "btn btn-primary";
        btnNext.textContent = "下一步：生成视频 →";
      }
      const reader3 = hasFinalScript ? renderDramaScriptReaderParts(scriptTxt) : { tabsHtml: "", html: "" };
      const step3View = WIZARD_STATE.step3View === "all" ? "all" : "scene";
      const sceneGroups = hasFinalScript ? wizParseStep3SceneGroups(active) : [];
      const imgDir = active.externalImagesDir || active.finalImagesDir || "";
      const imgDirJs = escapeHtmlCanvas(imgDir).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
      const diffBadge = (sets.addedList.length || sets.removedList.length)
        ? `<span class="wizard-stage-tag" style="background:rgba(59,130,246,0.14);color:#2563eb;border:1px solid rgba(59,130,246,0.28);">+${sets.addedList.length}/-${sets.removedList.length}</span>`
        : "";
      const leftEmptyHtml = `<div class="wizard-dropzone" style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;cursor:default;">
        <div style="font-size:26px;">🔒</div>
        <div style="font-size:14.5px;font-weight:700;">尚未生成定稿剧本</div>
        <div style="font-size:12px;color:var(--muted);max-width:360px;text-align:center;line-height:1.6;">左栏已与初稿剧本隔离，防止初稿内容混入定稿。<br>请先在 <strong>② 配图片</strong> 改好初稿九宫格，再通过图生图精绘 <strong>2K 成品分镜图</strong> 到右侧 <code>定稿分镜/</code>，最后让 AI 看成品图出定稿剧本。</div>
        <div style="display:flex;gap:8px;margin-top:4px;">
          <button type="button" class="btn btn-primary" onclick="wizSetStep(2)">← 返回 ② 配图片</button>
          <button type="button" class="btn" onclick="loadCanvasData(true)">🔄 刷新检测</button>
        </div>
      </div>`;
      bodyEl.innerHTML = `
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;flex:1;min-height:0;">
          <div class="wiz-script-flat">
            <div class="wiz-script-toolbar">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                ${reader3.tabsHtml || `<strong style="font-size:13px;">定稿剧本</strong>`}
              </div>
              <div style="display:flex;align-items:center;gap:6px;">
                ${hasFinalScript ? renderScriptFontControlHtml() : ""}
                <span class="wizard-stage-tag ${hasFinalScript ? "is-ready" : "is-wait"}">${hasFinalScript ? "已定稿" : "待定稿"}</span>
              </div>
            </div>
            ${hasFinalScript ? reader3.html : leftEmptyHtml}
          </div>
          <div class="wiz-script-flat" id="wizStep3RightCard" style="overflow-y:auto;">
            <div class="wiz-script-toolbar">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <div class="wiz-s3-viewtabs" style="margin:0;">
                  <button type="button" class="wiz-s3-viewtab ${step3View === "scene" ? "is-active" : ""}" onclick="wizSetStep3View('scene')">🎬 按场次</button>
                  <button type="button" class="wiz-s3-viewtab ${step3View === "all" ? "is-active" : ""}" onclick="wizSetStep3View('all')">🖼️ 全部 (${finalImgs.length})</button>
                </div>
                ${finalImgs.length ? `<span class="wizard-stage-tag is-ready" title="分辨率 ≥1500px 或高清 2K 成品">✨ 2K ${count2k}</span>` : ""}
                ${countPending2k > 0 ? `<span class="wizard-stage-tag is-wait" title="低于 2K 的低清九宫格裁切占位图，建议通过图生图精绘为 2K 成品">⚠️ 待2K精绘 ${countPending2k}</span>` : ""}
                ${hasFinalScript && finalImgs.length ? `<span class="wizard-stage-tag is-ready">选用 ${usedSet.size}</span>` : ""}
                ${diffBadge}
              </div>
              <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
                ${finalImgs.length ? `<button type="button" class="btn btn-primary" style="padding:0 11px;font-size:12px;" onclick="wizSyncFinalSelection(false)" title="同步选图到定稿反馈.md">💾 同步</button>` : ""}
                ${finalImgs.length ? `<button type="button" class="btn wiz-icon-btn" onclick="wizCopyAiFeedbackPrompt('final')" title="复制定稿反馈指令给 AI"><svg class="svg-ic" style="width:13.5px;height:13.5px;"><use href="#ic-copy"></use></svg></button>` : ""}
                <button type="button" class="btn wiz-icon-btn" onclick="wizImportFiles('finalImages')" title="导入 2K 定稿成品图到工程"><svg class="svg-ic" style="width:13.5px;height:13.5px;"><use href="#ic-plus"></use></svg></button>
                <button type="button" class="btn wiz-icon-btn" onclick="wizChangeImagesDir()" title="${imgDir ? `更换外部图片文件夹（当前：${escapeHtmlCanvas(imgDir)}）` : "指定外部图片文件夹"}"><svg class="svg-ic" style="width:13.5px;height:13.5px;"><use href="#ic-sliders"></use></svg></button>
                ${imgDir ? `<button type="button" class="btn wiz-icon-btn" onclick="wizOpenDir('${imgDirJs}')" title="打开当前图片目录"><svg class="svg-ic" style="width:13.5px;height:13.5px;"><use href="#ic-folder"></use></svg></button>` : ""}
                <button type="button" class="btn wiz-icon-btn" onclick="loadCanvasData(true)" title="刷新检测定稿与图片"><svg class="svg-ic" style="width:13.5px;height:13.5px;"><use href="#ic-refresh"></use></svg></button>
              </div>
            </div>
            ${
              step3View === "scene" && finalImgs.length && sceneGroups.length
                ? wizRenderStep3SceneViewHtml(active, sceneGroups)
                : finalImgs.length
                ? `${step3View === "scene" && !sceneGroups.length ? `<div style="font-size:12px;color:var(--muted);padding:6px 10px;margin-bottom:8px;border-radius:8px;background:rgba(59,130,246,0.08);border:1px solid rgba(59,130,246,0.2);">当前展示 <code>定稿分镜/</code> 中的 ${finalImgs.length} 张图（✨ 2K 成品 ${count2k} 张${countPending2k > 0 ? ` · ⚠️ 低清占位待 2K 精绘 ${countPending2k} 张` : ""}）</div>` : ""}<div id="wizStep3FinalGrid" class="wizard-img-grid" style="grid-template-columns:repeat(auto-fill, minmax(145px, 1fr));gap:10px;">${finalImgs
                    .map((im, idx) => {
                      const hasFb = Boolean(finalNotes[im.name]);
                      const isUsed = usedSet.has(im.name);
                      const is2k = Boolean(im.is2kReady);
                      const dimTip = im.width && im.height ? ` (${im.width}×${im.height})` : "";
                      const safeNameJs = escapeHtmlCanvas(im.name).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
                      const resBadge = is2k
                        ? `<div style="position:absolute;left:6px;bottom:32px;padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;background:rgba(16,185,129,0.88);color:#fff;pointer-events:none;">✨ 2K</div>`
                        : `<div style="position:absolute;left:6px;bottom:32px;padding:1px 6px;border-radius:999px;font-size:10px;font-weight:700;background:rgba(245,158,11,0.9);color:#111827;pointer-events:none;">⚠️ 待2K精绘</div>`;
                      return `<div class="wizard-img-tile ${isUsed ? "is-used" : ""}" data-img-name="${escapeHtmlCanvas(im.name)}" style="cursor:zoom-in;position:relative;${hasFb ? "border-color:#f59e0b;box-shadow:0 0 0 1px #f59e0b;" : ""}" title="点击查看大图并填写定稿修改反馈${dimTip}" onclick="wizOpenImageLightbox(${idx}, 'final')">
                        <div class="wiz-final-act-bar" onclick="event.stopPropagation()">
                          <button type="button" class="wiz-final-act-btn is-add ${isUsed ? "is-dim" : ""}" onclick="wizSetFinalImageUse('${safeNameJs}', true)" title="加入本场定稿选图">＋加入</button>
                          <button type="button" class="wiz-final-act-btn is-del ${!isUsed ? "is-dim" : ""}" onclick="wizSetFinalImageUse('${safeNameJs}', false)" title="从本场定稿选图删除">－删除</button>
                        </div>
                        ${hasFb ? `<div class="wiz-final-fb-badge">📝 有反馈</div>` : ""}
                        ${resBadge}
                        <img src="${escapeHtmlCanvas(wizMediaSrc(im, 360))}" alt="${escapeHtmlCanvas(im.name)}" loading="lazy" decoding="async" style="height:185px;" />
                        <span title="${escapeHtmlCanvas(im.name)}${dimTip}">${escapeHtmlCanvas(im.name)}</span>
                      </div>`;
                    })
                    .join("")}</div>`
                : `<div class="wizard-dropzone" style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;" onclick="wizImportFiles('finalImages')">
                    <div style="font-size:24px;">🖼️</div>
                    <div style="font-size:14px;font-weight:700;">暂无 2K 定稿成品图</div>
                    <div style="font-size:12px;color:var(--muted);">初稿九宫格确认后，通过图生图精绘 2K 成品放入 <code>02_图片与分镜/定稿分镜</code></div>
                    <div style="display:flex;gap:8px;margin-top:4px;" onclick="event.stopPropagation()">
                      <button type="button" class="btn btn-primary" onclick="wizImportFiles('finalImages')">📥 导入 2K 成品图</button>
                      <button type="button" class="btn" onclick="wizChangeImagesDir()">📂 指定外部目录</button>
                    </div>
                  </div>`
            }
          </div>
        </div>`;
      if (WIZARD_STATE.selectedStep3Scene >= 0) {
        wizApplyStep3SceneHighlight(WIZARD_STATE.selectedStep3Scene, false);
      }
      const nextLeftEl = bodyEl.querySelector(".sr-wrap");
      const nextRightCard = document.getElementById("wizStep3RightCard");
      if (nextLeftEl && prevLeftScroll) nextLeftEl.scrollTop = prevLeftScroll;
      if (nextRightCard && prevRightScroll) nextRightCard.scrollTop = prevRightScroll;
    } else {
      if (hintEl) hintEl.textContent = "";
      if (btnNext) {
        btnNext.className = "btn btn-success";
        btnNext.textContent = "🚀 开始生成视频";
      }
      bodyEl.innerHTML = wizRenderStep4StudioHtml(active);
    }
    if (step === 1 && prevStep1Scroll) {
      const nextS1 = bodyEl.querySelector(".sr-wrap");
      if (nextS1) nextS1.scrollTop = prevStep1Scroll;
    } else if (step === 2 && prevStep2Scroll) {
      const nextS2 = document.getElementById("wizImgGalleryCard");
      if (nextS2) nextS2.scrollTop = prevStep2Scroll;
    }
    if (savedScrolls.length > 0) {
      const restoreAll = () => {
        const nodes = bodyEl.querySelectorAll(".sr-wrap, #wizStep3RightCard, #wizImgGalleryCard, .wiz-s3-scene-list, .wiz-script-flat, .fs-script-scroll");
        for (const s of savedScrolls) {
          const target = (s.id && document.getElementById(s.id)) || nodes[s.idx];
          if (target && target.scrollTop !== s.top) target.scrollTop = s.top;
        }
      };
      restoreAll();
      requestAnimationFrame(restoreAll);
    }
  }

  window.wizHideDrama = async function (title, ev) {
    if (ev && ev.stopPropagation) ev.stopPropagation();
    if (!title || !window.h3Studio || !window.h3Studio.hideWizardDrama) return;
    await window.h3Studio.hideWizardDrama({ title });
    if (canvasState.selectedDramaName === title) canvasState.selectedDramaName = "";
    await loadCanvasData(false, false);
    if (typeof showToast === "function") showToast(`已从列表移除《${title}》（本地文件未删除）`, "info");
  };
  window.wizRestoreAllDramas = async function () {
    if (!window.h3Studio || !window.h3Studio.restoreWizardDrama) return;
    await window.h3Studio.restoreWizardDrama({ title: "__ALL__" });
    await loadCanvasData(false, false);
    if (typeof showToast === "function") showToast("已恢复全部移除的剧目", "success");
  };
  function wizFilterDramas(val) {
    WIZARD_STATE.searchQuery = String(val || "");
    renderWizardDramaList();
  }
  function wizCloseRestoreModal() {
    const el = document.getElementById("wizRestoreModal");
    if (el) el.remove();
  }
  async function wizRestoreSingleDrama(title) {
    if (!title || !window.h3Studio || !window.h3Studio.restoreWizardDrama) return;
    await window.h3Studio.restoreWizardDrama({ title });
    canvasState.selectedDramaName = title;
    await loadCanvasData(false, false);
    wizOpenRestoreModal();
    if (typeof showToast === "function") showToast(`已加入剧本《${title}》`, "success");
  }
  async function wizRestoreSelectedDramas() {
    const checks = Array.from(document.querySelectorAll("#wizRestoreModal input.wiz-restore-chk:checked"));
    if (!checks.length) {
      if (typeof showToast === "function") showToast("请先勾选要加入的剧本", "warning");
      return;
    }
    if (!window.h3Studio || !window.h3Studio.restoreWizardDrama) return;
    for (const c of checks) {
      await window.h3Studio.restoreWizardDrama({ title: c.value });
    }
    canvasState.selectedDramaName = checks[0].value;
    wizCloseRestoreModal();
    await loadCanvasData(false, false);
    if (typeof showToast === "function") showToast(`已加入 ${checks.length} 部剧本`, "success");
  }
  function wizOpenRestoreModal() {
    wizCloseRestoreModal();
    const hidden = canvasState.hiddenDramas || [];
    const overlay = document.createElement("div");
    overlay.id = "wizRestoreModal";
    overlay.className = "wiz-restore-overlay";
    overlay.onclick = (ev) => { if (ev.target === overlay) wizCloseRestoreModal(); };
    const rowsHtml = hidden.length
      ? hidden.map((t) => {
          const safeJs = escapeHtmlCanvas(t).replace(/'/g, "\\'");
          return `<div class="wiz-restore-row">
            <label style="display:flex;align-items:center;gap:8px;cursor:pointer;flex:1;min-width:0;">
              <input type="checkbox" class="wiz-restore-chk" value="${escapeHtmlCanvas(t)}" />
              <span style="font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtmlCanvas(t)}</span>
            </label>
            <button type="button" class="btn btn-primary" style="padding:4px 10px;font-size:11.5px;" onclick="wizRestoreSingleDrama('${safeJs}')">＋ 加入</button>
          </div>`;
        }).join("")
      : `<div style="padding:26px 12px;text-align:center;color:var(--muted);font-size:12.5px;">所有本地剧本都已在左侧列表中</div>`;
    overlay.innerHTML = `<div class="wiz-restore-dialog">
      <div class="wiz-restore-head">
        <strong style="font-size:14px;">加入 / 恢复剧本</strong>
        <button type="button" class="btn wiz-icon-btn" onclick="wizCloseRestoreModal()" title="关闭">✕</button>
      </div>
      <div class="wiz-restore-list">${rowsHtml}</div>
      <div class="wiz-restore-foot">
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button type="button" class="btn" style="padding:5px 10px;font-size:12px;" onclick="wizCloseRestoreModal();wizToggleNewDramaBar(true);">➕ 建空工程</button>
        </div>
        <div style="display:flex;gap:6px;">
          ${hidden.length ? `<button type="button" class="btn" style="padding:5px 10px;font-size:12px;" onclick="wizCloseRestoreModal();wizRestoreAllDramas();">全部恢复</button>` : ""}
          ${hidden.length ? `<button type="button" class="btn btn-primary" style="padding:5px 12px;font-size:12px;" onclick="wizRestoreSelectedDramas()">加入所选</button>` : `<button type="button" class="btn btn-primary" style="padding:5px 12px;font-size:12px;" onclick="wizCloseRestoreModal()">确定</button>`}
        </div>
      </div>
    </div>`;
    document.body.appendChild(overlay);
  }
  function wizCloseLegacyMigrationModal() {
    const el = document.getElementById("wizLegacyMigrationModal");
    if (el) el.remove();
  }
  async function wizCopyLegacyMigrationPrompt() {
    const promptText =
      "请帮我把旧版 workspace_data 里的短剧资料全部迁移到新版「短剧项目/<剧名>/」一剧一文件夹结构：请先做好安全备份，然后运行 python core/migrate_to_project_dirs.py --execute 执行无损迁移，完成后运行 python core/pipeline.py status 验证，并告诉我结果。";
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(promptText);
      } else {
        const ta = document.createElement("textarea");
        ta.value = promptText;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        ta.remove();
      }
      if (typeof showToast === "function") showToast("✅ 已复制迁移提示词，请直接粘贴发送给 AI 助手", "success");
    } catch {
      if (typeof showToast === "function") showToast("复制失败，请手动复制提示词", "error");
    }
  }
  function wizOpenLegacyMigrationModal() {
    wizCloseLegacyMigrationModal();
    const ld = canvasState.legacyData || { hasLegacy: false, count: 0, sampleItems: [] };
    if (!ld.hasLegacy) return;
    const overlay = document.createElement("div");
    overlay.id = "wizLegacyMigrationModal";
    overlay.className = "wiz-restore-overlay";
    overlay.onclick = (ev) => { if (ev.target === overlay) wizCloseLegacyMigrationModal(); };
    const samplesHtml = (ld.sampleItems || [])
      .map((s) => `<div style="font-size:12px;color:var(--muted);padding:3px 0;">• ${escapeHtmlCanvas(s)}</div>`)
      .join("");
    overlay.innerHTML = `<div class="wiz-restore-dialog" style="width:min(520px,94vw);">
      <div class="wiz-restore-head">
        <strong style="font-size:14.5px;color:var(--amber);">⚠️ 检测到旧版目录资料（${ld.count} 项）</strong>
        <button type="button" class="btn wiz-icon-btn" onclick="wizCloseLegacyMigrationModal()" title="稍后处理">✕</button>
      </div>
      <div class="wiz-restore-list" style="gap:10px;padding:14px 16px;">
        <div style="font-size:13px;line-height:1.6;color:var(--text);">
          新版工作台已升级为<strong>「一剧一文件夹」</strong>存储（<code>短剧项目/&lt;剧名&gt;/</code>），旧版分散目录已不再读取。请点击下方按钮复制提示词发给您的 AI 助手，AI 会自动帮您无损迁移全部历史剧本、分镜图与提示词。
        </div>
        ${samplesHtml ? `<div style="padding:8px 10px;border-radius:8px;background:var(--panel-2);border:1px solid var(--line-soft);">${samplesHtml}</div>` : ""}
      </div>
      <div class="wiz-restore-foot">
        <button type="button" class="btn" onclick="loadCanvasData(true)">🔄 我已迁移，重新扫描</button>
        <button type="button" class="btn btn-primary" onclick="wizCopyLegacyMigrationPrompt()">📋 复制迁移提示词给 AI</button>
      </div>
    </div>`;
    document.body.appendChild(overlay);
  }

  Object.assign(W, {
    renderWizardShell,
    renderWizardDramaList,
    wizOpenDir,
  });

  window.wizFilterDramas = wizFilterDramas;
  window.wizOpenLegacyMigrationModal = wizOpenLegacyMigrationModal;
  window.wizCloseLegacyMigrationModal = wizCloseLegacyMigrationModal;
  window.wizCopyLegacyMigrationPrompt = wizCopyLegacyMigrationPrompt;
  window.wizOpenRestoreModal = wizOpenRestoreModal;
  window.wizCloseRestoreModal = wizCloseRestoreModal;
  window.wizRestoreSingleDrama = wizRestoreSingleDrama;
  window.wizRestoreSelectedDramas = wizRestoreSelectedDramas;
  window.wizToggleSidebar = wizToggleSidebar;
  window.wizSetStep = wizSetStep;
  window.wizPrevStep = wizPrevStep;
  window.wizNextStep = wizNextStep;
  window.wizSelectDrama = wizSelectDrama;
  window.wizToggleNewDramaBar = wizToggleNewDramaBar;
  window.wizConfirmCreateDrama = wizConfirmCreateDrama;
  window.wizSaveDraft = wizSaveDraft;
  window.wizMarkDraftDirty = () => {
    WIZARD_STATE.draftDirty = true;
  };
  window.wizImportFiles = wizImportFiles;
  window.wizHandleDrop = wizHandleDrop;
  window.wizTriggerGridCrop = wizTriggerGridCrop;
  window.wizCropAndImportGridFiles = wizCropAndImportGridFiles;
  window.wizOpenDir = wizOpenDir;
  window.loadCanvasData = loadCanvasData;
  window.jumpCanvasToBatch = jumpCanvasToBatch;

  // [26.12.03] 首屏补偿加载：flow_accounts_view.js 的 initApp() 早于 wizard.js 执行，
  // 导致首屏默认停在「创作向导」时 typeof loadCanvasData === "undefined" 而跳过加载。
  // 此处等待同批子模块(wizard_step3/step4)解析完毕后立刻触发首屏加载，彻底消除空白干等。
  const triggerInitialWizardLoad = () => {
    try {
      const pane = document.getElementById("tab-canvas");
      if (pane && pane.classList.contains("active") && !_lastCanvasSyncSig && !_canvasLoadInFlight) {
        loadCanvasData(false);
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard.js:triggerInitialWizardLoad", _swallowErr); }
  };
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", triggerInitialWizardLoad, { once: true });
  } else {
    setTimeout(triggerInitialWizardLoad, 0);
  }
})();
