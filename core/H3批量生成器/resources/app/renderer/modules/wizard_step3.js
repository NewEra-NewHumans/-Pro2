// 创作向导 · 第 3 步定稿选图、按场次匹配与图片反馈灯箱模块（从 wizard.js 拆出）
(() => {
  const W = window.__H3_WIZ__;
  if (!W) return;
  const { canvasState, WIZARD_STATE, wizMediaSrc, escapeHtmlCanvas } = W;
  const loadCanvasData = (...a) => W.loadCanvasData(...a);
  const renderWizardShell = (...a) => W.renderWizardShell(...a);

  function _normFbPath(p) {
    return String(p || "").replace(/\\/g, "/").toLowerCase().trim();
  }

  function _parseFeedbackTsMs(tsStr) {
    const raw = String(tsStr || "").trim();
    if (!raw) return 0;
    const ms = Date.parse(raw.replace(" ", "T"));
    return Number.isFinite(ms) ? ms : 0;
  }

  function wizGetImageFeedbackEntry(imageName, scope = "draft", imagePath = "", allPaths = null) {
    const d = canvasState.activeDrama;
    if (!d) return null;
    const map = scope === "final"
      ? (d.finalFeedbackData && d.finalFeedbackData.imageNotes) || {}
      : d.draftImageFeedbacks || {};
    const candPaths = [];
    if (imagePath) candPaths.push(_normFbPath(imagePath));
    if (Array.isArray(allPaths)) {
      for (const ap of allPaths) {
        const np = _normFbPath(ap);
        if (np && !candPaths.includes(np)) candPaths.push(np);
      }
    }
    if (candPaths.length) {
      for (const info of Object.values(map)) {
        if (info && info.imagePath && candPaths.includes(_normFbPath(info.imagePath))) {
          return {
            note: info.note || "",
            updatedAt: info.updatedAt || "",
            updatedAtMs: _parseFeedbackTsMs(info.updatedAt),
          };
        }
      }
    }
    const direct = map[imageName];
    if (direct && (!candPaths.length || !direct.imagePath || candPaths.includes(_normFbPath(direct.imagePath)))) {
      return {
        note: direct.note || "",
        updatedAt: direct.updatedAt || "",
        updatedAtMs: _parseFeedbackTsMs(direct.updatedAt),
      };
    }
    return null;
  }

  function wizGetImageFeedbackNote(imageName, scope = "draft", imagePath = "", allPaths = null) {
    const entry = wizGetImageFeedbackEntry(imageName, scope, imagePath, allPaths);
    return (entry && entry.note) || "";
  }

  function wizSelectDraftAssetVersion(cardIdx, verIdx) {
    const d = canvasState.activeDrama;
    const imgs = (d && d.assets) || [];
    const im = imgs[Number(cardIdx)];
    if (!im) return;
    if (!WIZARD_STATE.selectedAssetVer) WIZARD_STATE.selectedAssetVer = {};
    const key = im.groupKey || im.path || im.name;
    WIZARD_STATE.selectedAssetVer[key] = Number(verIdx);
    renderWizardShell();
  }

  async function wizSaveLightboxFeedback() {
    if (!window.h3Studio || !window.h3Studio.saveImageFeedback) {
      if (typeof showToast === "function") showToast("⚠️ 请先重启《视频工作台 Pro》以加载反馈保存接口", "warning");
      return;
    }
    const curItem = typeof LIGHTBOX_IDX !== "undefined" && LIGHTBOX_IDX >= 0 ? LIGHTBOX_GALLERY[LIGHTBOX_IDX] : null;
    const ta = document.getElementById("lbFeedbackInput");
    if (!curItem || !ta) return;
    const title = curItem.dramaTitle || (canvasState.activeDrama && canvasState.activeDrama.title) || canvasState.selectedDramaName;
    const scope = curItem.feedbackScope || "draft";
    const note = ta.value.trim();
    const res = await window.h3Studio.saveImageFeedback({
      title,
      scope,
      imageName: curItem.imageName || curItem.caption,
      imagePath: curItem.imagePath || "",
      note,
    });
    if (res && res.ok) {
      if (canvasState.activeDrama) {
        if (scope === "final") {
          canvasState.activeDrama.finalFeedbackData = res.finalFeedbackData || canvasState.activeDrama.finalFeedbackData || {};
          canvasState.activeDrama.finalFeedbackMdPath = res.mdPath || "";
        } else {
          canvasState.activeDrama.draftImageFeedbacks = res.feedbacks || {};
          canvasState.activeDrama.draftFeedbackMdPath = res.mdPath || "";
        }
      }
      renderWizardShell();
      if (typeof showToast === "function") {
        const label = scope === "final" ? "定稿反馈" : "初稿图片反馈";
        showToast(note ? `✅ 已保存「${curItem.imageName}」到${label}` : `已清除「${curItem.imageName}」的${label}`, "success");
      }
    } else if (typeof showToast === "function") {
      showToast((res && res.error) || "保存反馈失败", "error");
    }
  }

  async function wizCopyAiFeedbackPrompt(scope = "draft") {
    const d = canvasState.activeDrama;
    const title = (d && d.title) || canvasState.selectedDramaName || "当前短剧";
    let msg = "";
    if (scope === "final") {
      const mdPath = (d && d.finalFeedbackMdPath) || `短剧项目/${title}/定稿反馈.md`;
      msg = `请读取《${title}》的定稿反馈文件（${mdPath}），按里面「确认使用的图片清单（含新增/移出）」和「定稿图片修改意见」同步更新定稿剧本与分镜。`;
    } else {
      const mdPath = (d && d.draftFeedbackMdPath) || `短剧项目/${title}/02_图片与分镜/初稿图片反馈.md`;
      msg = `请读取《${title}》的初稿图片反馈文件（${mdPath}），按里面每张图的修改意见重新生图/改图并覆盖到 02_图片与分镜。`;
    }
    try {
      await navigator.clipboard.writeText(msg);
      if (typeof showToast === "function") {
        showToast(scope === "final" ? "📋 已复制【定稿反馈】AI 指令，粘贴发送给 AI 即可" : "📋 已复制【初稿图片反馈】AI 指令，粘贴发送给 AI 即可", "success");
      }
    } catch {
      if (typeof showToast === "function") showToast(msg, "info");
    }
  }

  function wizOpenImageLightbox(idx, sourceKind = "draft") {
    const d = canvasState.activeDrama;
    const imgs = (d && (sourceKind === "final" ? d.finalAssets : d.assets)) || [];
    if (!imgs.length || typeof openLightbox !== "function") return;
    const safeIdx = Math.max(0, Math.min(imgs.length - 1, Number(idx) || 0));
    const dramaTitle = (d && d.title) || canvasState.selectedDramaName || "";
    const feedbackScope = sourceKind === "final" ? "final" : "draft";
    if (typeof LIGHTBOX_GALLERY !== "undefined") {
      const selMap = (WIZARD_STATE && WIZARD_STATE.selectedAssetVer) || {};
      LIGHTBOX_GALLERY = imgs.map((im) => {
        const vers = Array.isArray(im.versions) && im.versions.length ? im.versions : null;
        const gKey = im.groupKey || im.path || im.name;
        const vIdx = vers
          ? Math.max(0, Math.min(vers.length - 1, selMap[gKey] !== undefined ? Number(selMap[gKey]) : vers.length - 1))
          : 0;
        const activeVer = vers ? vers[vIdx] : im;
        const verTag = vers && vers.length >= 2 ? ` [${activeVer.label}]` : "";
        return {
          url: wizMediaSrc(activeVer),
          caption: `${im.name || ""}${verTag}`,
          enableFeedback: true,
          feedbackScope,
          dramaTitle,
          imageName: im.name || "",
          imagePath: activeVer.path || im.path || "",
        };
      });
    }
    const selMap = (WIZARD_STATE && WIZARD_STATE.selectedAssetVer) || {};
    const target = imgs[safeIdx];
    const tVers = Array.isArray(target.versions) && target.versions.length ? target.versions : null;
    const tKey = target.groupKey || target.path || target.name;
    const tIdx = tVers
      ? Math.max(0, Math.min(tVers.length - 1, selMap[tKey] !== undefined ? Number(selMap[tKey]) : tVers.length - 1))
      : 0;
    const tActive = tVers ? tVers[tIdx] : target;
    openLightbox(wizMediaSrc(tActive), `${target.name || ""}${tVers && tVers.length >= 2 ? ` [${tActive.label}]` : ""}`, safeIdx);
  }

  function wizCollectUsedImageSet(active, finalImgs) {
    const used = new Set();
    if (!active || !Array.isArray(finalImgs) || !finalImgs.length) return used;
    const rawCombined = `${active.storyFinalFullText || ""}\n${active.genFinalFullText || ""}`
      .split(/\r?\n/)
      .filter((ln) => !/不用的图/.test(ln))
      .join("\n");
    for (const im of finalImgs) {
      if (!im || !im.name) continue;
      if (rawCombined.includes(im.name)) {
        used.add(im.name);
        continue;
      }
      const stem = im.name.replace(/\.[^.]+$/, "");
      if (stem.length >= 2 && new RegExp(`(?<![A-Za-z0-9_])${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_])`).test(rawCombined)) {
        used.add(im.name);
      }
    }
    return used;
  }

  function wizGetEffectiveStep3Sets(active, finalImgs) {
    const aiUsedSet = wizCollectUsedImageSet(active, finalImgs);
    const fb = (active && active.finalFeedbackData) || {};
    const savedSelected = Array.isArray(fb.selectedImages) ? fb.selectedImages : [];
    const savedExcluded = Array.isArray(fb.excludedImages) ? fb.excludedImages : [];
    const hasSaved = savedSelected.length > 0 || savedExcluded.length > 0;
    const savedSelSet = new Set(savedSelected);
    const savedExcSet = new Set(savedExcluded);

    const effectiveUsedSet = new Set();
    const selectedList = [];
    const excludedList = [];
    for (const im of Array.isArray(finalImgs) ? finalImgs : []) {
      if (!im || !im.name) continue;
      const isUsed = hasSaved
        ? (savedSelSet.has(im.name) ? true : (savedExcSet.has(im.name) ? false : aiUsedSet.has(im.name)))
        : aiUsedSet.has(im.name);
      if (isUsed) {
        effectiveUsedSet.add(im.name);
        selectedList.push(im.name);
      } else {
        excludedList.push(im.name);
      }
    }
    const addedList = selectedList.filter((name) => !aiUsedSet.has(name));
    const removedList = [...aiUsedSet].filter((name) => !effectiveUsedSet.has(name));
    return { aiUsedSet, effectiveUsedSet, selectedList, excludedList, addedList, removedList };
  }

  async function wizSyncFinalSelection(silent = false) {
    const active = canvasState.activeDrama;
    if (!active) return;
    if (!window.h3Studio || !window.h3Studio.saveFinalFeedback) {
      if (!silent && typeof showToast === "function") showToast("⚠️ 请先重启《视频工作台 Pro》以加载定稿反馈同步接口", "warning");
      return;
    }
    const finalImgs = active.finalAssets || [];
    const sets = wizGetEffectiveStep3Sets(active, finalImgs);
    const res = await window.h3Studio.saveFinalFeedback({
      title: active.title || canvasState.selectedDramaName,
      selectedImages: sets.selectedList,
      excludedImages: sets.excludedList,
      addedImages: sets.addedList,
      removedImages: sets.removedList,
    });
    if (res && res.ok) {
      active.finalFeedbackData = res.finalFeedbackData || active.finalFeedbackData;
      active.finalFeedbackMdPath = res.mdPath || active.finalFeedbackMdPath;
      if (!silent && typeof showToast === "function") {
        showToast(`✅ 已同步 ${sets.selectedList.length} 张选用图 / ${sets.excludedList.length} 张移出图到 定稿反馈.md`, "success");
      }
      renderWizardShell();
    } else if (!silent && typeof showToast === "function") {
      showToast((res && res.error) || "同步定稿反馈失败", "error");
    }
  }

  function wizGetStep3SceneKey(sceneIdx) {
    return `第${Number(sceneIdx) + 1}场`;
  }

  function wizGetAiSceneMatchSet(active, sceneIdx, cardEl) {
    const matchedSet = new Set();
    if (!active || sceneIdx < 0) return matchedSet;
    const card = cardEl || document.querySelector(`.sr-scene-card[data-scene-idx="${sceneIdx}"]`);
    const cardText = card ? card.innerText || "" : "";
    let genSceneText = "";
    const genFull = active.genFinalFullText || "";
    if (genFull) {
      const cnNums = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
      const cn = cnNums[sceneIdx] || String(sceneIdx + 1);
      const m = genFull.match(new RegExp(`##[^\\n]*第${cn}场[\\s\\S]*?(?=\\n##\\s|$)`));
      if (m) genSceneText = m[0];
    }
    const searchSpace = `${cardText}\n${genSceneText}`;
    for (const im of active.finalAssets || []) {
      const name = (im && im.name) || "";
      if (!name) continue;
      const stem = name.replace(/\.[^.]+$/, "");
      const matched =
        searchSpace.includes(name) ||
        (stem.length >= 2 && new RegExp(`(?<![A-Za-z0-9_])${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_])`).test(searchSpace));
      if (matched) matchedSet.add(name);
    }
    return matchedSet;
  }

  function wizGetEffectiveSceneSet(active, sceneIdx, cardEl) {
    const sceneKey = wizGetStep3SceneKey(sceneIdx);
    const aiSceneSet = wizGetAiSceneMatchSet(active, sceneIdx, cardEl);
    const fb = (active && active.finalFeedbackData) || {};
    const ov = (fb.sceneOverrides && fb.sceneOverrides[sceneKey]) || {};
    const effectiveSceneSet = new Set(aiSceneSet);
    for (const n of Array.isArray(ov.added) ? ov.added : []) effectiveSceneSet.add(n);
    for (const n of Array.isArray(ov.removed) ? ov.removed : []) effectiveSceneSet.delete(n);
    return { sceneKey, aiSceneSet, effectiveSceneSet };
  }

  async function wizSetFinalImageUse(imgName, shouldUse) {
    const active = canvasState.activeDrama;
    if (!active || !imgName) return;
    const finalImgs = active.finalAssets || [];
    const sets = wizGetEffectiveStep3Sets(active, finalImgs);
    const nextUsed = new Set(sets.effectiveUsedSet);
    const sceneIdx = WIZARD_STATE.selectedStep3Scene;
    const prevFb = active.finalFeedbackData || { imageNotes: {}, sceneOverrides: {} };
    const nextSceneOverrides = { ...(prevFb.sceneOverrides || {}) };
    let toastMsg = "";

    if (sceneIdx >= 0) {
      const { sceneKey, aiSceneSet, effectiveSceneSet } = wizGetEffectiveSceneSet(active, sceneIdx);
      const wasInScene = effectiveSceneSet.has(imgName);
      const targetUse = typeof shouldUse === "boolean" ? shouldUse : !wasInScene;
      if (targetUse === wasInScene) {
        if (typeof showToast === "function") {
          showToast(targetUse ? `「${imgName}」已在${sceneKey}用图中` : `「${imgName}」当前不在${sceneKey}用图中`, "info");
        }
        return;
      }
      const nextSceneSet = new Set(effectiveSceneSet);
      if (targetUse) {
        nextSceneSet.add(imgName);
        nextUsed.add(imgName);
      } else {
        nextSceneSet.delete(imgName);
        nextUsed.delete(imgName);
      }
      const scSelected = finalImgs.map((im) => im.name).filter((n) => nextSceneSet.has(n));
      const scAdded = scSelected.filter((n) => !aiSceneSet.has(n));
      const scRemoved = [...aiSceneSet].filter((n) => !nextSceneSet.has(n));
      nextSceneOverrides[sceneKey] = { selected: scSelected, added: scAdded, removed: scRemoved };
      toastMsg = targetUse
        ? `＋ 已将「${imgName}」加入【${sceneKey}】，并同步写入 定稿反馈.md`
        : `－ 已将「${imgName}」从【${sceneKey}】删除，并同步写入 定稿反馈.md`;
    } else {
      const wasUsed = nextUsed.has(imgName);
      const targetUse = typeof shouldUse === "boolean" ? shouldUse : !wasUsed;
      if (targetUse === wasUsed) {
        if (typeof showToast === "function") {
          showToast(targetUse ? `「${imgName}」已在定稿选用中` : `「${imgName}」当前未在定稿选用中`, "info");
        }
        return;
      }
      if (targetUse) nextUsed.add(imgName);
      else nextUsed.delete(imgName);
      toastMsg = targetUse
        ? `＋ 已将「${imgName}」加入定稿，并同步写入 定稿反馈.md`
        : `－ 已将「${imgName}」从定稿删除，并同步写入 定稿反馈.md`;
    }

    const nextSelected = [];
    const nextExcluded = [];
    for (const im of finalImgs) {
      if (!im || !im.name) continue;
      if (nextUsed.has(im.name)) nextSelected.push(im.name);
      else nextExcluded.push(im.name);
    }
    const nextAdded = nextSelected.filter((n) => !sets.aiUsedSet.has(n));
    const nextRemoved = [...sets.aiUsedSet].filter((n) => !nextUsed.has(n));
    active.finalFeedbackData = {
      ...prevFb,
      selectedImages: nextSelected,
      excludedImages: nextExcluded,
      addedImages: nextAdded,
      removedImages: nextRemoved,
      sceneOverrides: nextSceneOverrides,
    };
    if (window.h3Studio && window.h3Studio.saveFinalFeedback) {
      const res = await window.h3Studio.saveFinalFeedback({
        title: active.title || canvasState.selectedDramaName,
        selectedImages: nextSelected,
        excludedImages: nextExcluded,
        addedImages: nextAdded,
        removedImages: nextRemoved,
        sceneOverrides: nextSceneOverrides,
      });
      if (res && res.ok) {
        active.finalFeedbackData = res.finalFeedbackData || active.finalFeedbackData;
        active.finalFeedbackMdPath = res.mdPath || active.finalFeedbackMdPath;
        if (typeof showToast === "function") showToast(toastMsg, "success");
      } else if (typeof showToast === "function") {
        showToast((res && res.error) || "同步定稿反馈失败", "error");
      }
    } else if (typeof showToast === "function") {
      showToast("⚠️ 界面已更新选图，请重启《视频工作台 Pro》后点击「同步选图到定稿反馈」落盘", "warning");
    }
    renderWizardShell();
  }

  // ===== 26.11.17 定稿「按场次看用图」：解析生成版定稿里每段的用图 =====
  const WIZ_CN_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  function wizCnToNum(t) {
    const s = String(t || "").trim();
    if (/^\d+$/.test(s)) return Number(s);
    if (s === "十") return 10;
    if (s.length === 2 && s[0] === "十") return 10 + (WIZ_CN_NUM[s[1]] || 0);
    if (s.length === 2 && s[1] === "十") return (WIZ_CN_NUM[s[0]] || 0) * 10;
    if (s.length === 3 && s[1] === "十") return (WIZ_CN_NUM[s[0]] || 0) * 10 + (WIZ_CN_NUM[s[2]] || 0);
    return WIZ_CN_NUM[s] || 0;
  }

  function wizNormImgKey(name) {
    return String(name || "").normalize("NFC").trim().toLowerCase();
  }

  function wizParseStep3SceneGroups(active) {
    const finalImgs = (active && active.finalAssets) || [];
    const idxByKey = new Map();
    finalImgs.forEach((im, idx) => {
      if (im && im.name && !idxByKey.has(wizNormImgKey(im.name))) idxByKey.set(wizNormImgKey(im.name), idx);
    });
    const txt = String((active && active.genFinalFullText) || "").replace(/\r\n/g, "\n");
    const groups = [];
    if (!txt.trim()) return groups;
    let curGroup = null;
    let curSeg = null;
    const getGroupForSeg = (segId) => {
      if (curGroup) return curGroup;
      const head = String(segId).split("-")[0];
      const no = /^\d+$/.test(head) ? Number(head) : 0;
      const key = no ? `scene-${no}` : "broll";
      let g = groups.find((x) => x.key === key);
      if (!g) {
        g = { key, sceneNo: no, title: no ? `第${no}场` : "B-roll 素材段", segs: [] };
        groups.push(g);
      }
      return g;
    };
    const addImgToSeg = (seg, rawName, line) => {
      const name = String(rawName || "").trim();
      if (!name || !/\.(png|jpe?g|webp)$/i.test(name)) return;
      const key = wizNormImgKey(name);
      if (seg.images.some((x) => wizNormImgKey(x.name) === key)) return;
      let desc = "";
      const pos = line.indexOf("`" + rawName + "`");
      if (pos >= 0) desc = line.slice(pos + rawName.length + 2).replace(/^[\s:：，,]+/, "").trim();
      const idx = idxByKey.has(key) ? idxByKey.get(key) : -1;
      seg.images.push({ name, idx, desc, missing: idx < 0 });
    };
    for (const ln of txt.split("\n")) {
      const h2 = ln.match(/^##\s+(?!#)(.+?)\s*$/);
      if (h2) {
        const t = h2[1].trim();
        const m = t.match(/第\s*([一二三四五六七八九十\d]+)\s*场/);
        curSeg = null;
        if (m) {
          curGroup = { key: `scene-${wizCnToNum(m[1])}`, sceneNo: wizCnToNum(m[1]), title: t, segs: [] };
          groups.push(curGroup);
        } else if (/b-?roll/i.test(t)) {
          curGroup = { key: "broll", sceneNo: 0, title: t, segs: [] };
          groups.push(curGroup);
        } else {
          curGroup = null;
        }
        continue;
      }
      const h3 = ln.match(/^#{3,4}\s+[*`_\s]*(?:生成段|段)?\s*[*`_\s]*([0-9A-Za-z]+(?:-[0-9A-Za-z]+)+)[*`_\s]*(.*)$/);
      if (h3) {
        const g = getGroupForSeg(h3[1]);
        const durM = (h3[2] || "").match(/(?:时长\s*[:：]?\s*|[｜|（(]\s*)(\d+(?:\.\d+)?)\s*秒/);
        curSeg = { id: h3[1], dur: durM ? Number(durM[1]) : 0, images: [], text: "" };
        g.segs.push(curSeg);
        continue;
      }
      if (!curSeg) continue;
      curSeg.text += ln + "\n";
      const re = /`([^`\n]+?\.(?:png|jpe?g|webp))`/gi;
      let mm;
      while ((mm = re.exec(ln))) addImgToSeg(curSeg, mm[1], ln);
    }
    // 没写反引号文件名的段：退而求其次，按图片原文件名在段落里出现来匹配
    for (const g of groups) {
      for (const seg of g.segs) {
        if (seg.images.length) continue;
        finalImgs.forEach((im, idx) => {
          if (im && im.name && seg.text.includes(im.name)) seg.images.push({ name: im.name, idx, desc: "", missing: false });
        });
      }
    }
    return groups.filter((g) => g.segs.length);
  }

  function wizRenderStep3SceneViewHtml(active, groups) {
    if (!groups.length) {
      return `<div class="wizard-guide-box" style="padding:18px;">
        <div style="font-size:13.5px;font-weight:800;">还没有可以按场次对照的生成版定稿</div>
        <div style="font-size:12.5px;color:var(--muted);line-height:1.6;">生成版定稿里每段写了「本段用图」和原文件名后，这里会按 第几场 → 第几段 列出要用的图。可以先切到「全部图片」查看文件夹里的图。</div>
      </div>`;
    }
    return groups
      .map((g) => {
        const uniq = new Set();
        let missingCnt = 0;
        g.segs.forEach((seg) =>
          seg.images.forEach((im) => {
            uniq.add(wizNormImgKey(im.name));
            if (im.missing) missingCnt++;
          })
        );
        const segHtml = g.segs
          .map((seg) => {
            const thumbs = seg.images.length
              ? seg.images
                  .map((im) => {
                    const tip = escapeHtmlCanvas(im.desc ? `${im.name}：${im.desc}` : im.name);
                    if (im.missing) {
                      return `<div class="wiz-s3-thumb is-missing" title="文件夹里找不到这张图：${tip}">
                        <div class="wiz-s3-missing">缺图</div>
                        <span>${escapeHtmlCanvas(im.name)}</span>
                      </div>`;
                    }
                    const asset = (active.finalAssets || [])[im.idx] || {};
                    return `<div class="wiz-s3-thumb" title="${tip}" onclick="wizOpenImageLightbox(${im.idx}, 'final')">
                      <img loading="lazy" decoding="async" src="${escapeHtmlCanvas(wizMediaSrc(asset, 360))}" alt="${escapeHtmlCanvas(im.name)}" />
                      <span>${escapeHtmlCanvas(im.name)}</span>
                    </div>`;
                  })
                  .join("")
              : `<div class="wiz-s3-noimg">这段没有写用图</div>`;
            return `<div class="wiz-s3-seg">
              <div class="wiz-s3-seg-head"><strong>${escapeHtmlCanvas(seg.id)}</strong>${seg.dur ? `<span>${seg.dur} 秒</span>` : ""}<span>${seg.images.length} 张图</span></div>
              <div class="wiz-s3-seg-imgs">${thumbs}</div>
            </div>`;
          })
          .join("");
        return `<div class="wiz-s3-scene" data-scene-no="${g.sceneNo}">
          <div class="wiz-s3-scene-head">
            <strong>${escapeHtmlCanvas(g.title)}</strong>
            <span class="wizard-stage-tag">${g.segs.length} 段 · ${uniq.size} 张图</span>
            ${missingCnt ? `<span class="wizard-stage-tag is-wait">缺 ${missingCnt} 张</span>` : ""}
          </div>
          ${segHtml}
        </div>`;
      })
      .join("");
  }

  function wizSetStep3View(view) {
    WIZARD_STATE.step3View = view === "all" ? "all" : "scene";
    try {
      localStorage.setItem("h3_wiz_step3_view", WIZARD_STATE.step3View);
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_step3.js:wizSetStep3View", _swallowErr); }
    renderWizardShell();
  }

  async function wizChangeImagesDir() {
    const active = canvasState.activeDrama;
    if (!active || !active.title) return;
    if (!window.h3Studio || !window.h3Studio.setDramaImagesDir) {
      if (typeof showToast === "function") showToast("⚠️ 请先重启《视频工作台 Pro》以加载选择图片文件夹的功能", "warning");
      return;
    }
    const res = await window.h3Studio.setDramaImagesDir({
      title: active.title,
      defaultPath: active.externalImagesDir || active.finalImagesDir || "",
    });
    if (res && res.ok) {
      if (typeof showToast === "function") showToast(`✅ 已把《${active.title}》的图片文件夹设为：${res.dir}`, "success");
      await loadCanvasData(false);
    } else if (res && !res.canceled && typeof showToast === "function") {
      showToast((res && res.error) || "设置图片文件夹失败", "error");
    }
  }

  function wizApplyStep3SceneHighlight(sceneIdx, shouldScroll = true) {
    if (WIZARD_STATE.step !== 3) return;
    const cards = [...document.querySelectorAll(".sr-scene-card[data-scene-idx]")];
    const grid = document.getElementById("wizStep3FinalGrid");
    const tiles = [...document.querySelectorAll("#wizStep3FinalGrid .wizard-img-tile[data-img-name]")];
    const sceneHeaderBadge = document.getElementById("wizStep3SceneBadge");
    const active = canvasState.activeDrama || {};

    cards.forEach((c) => c.classList.toggle("is-selected", sceneIdx >= 0 && Number(c.dataset.sceneIdx) === sceneIdx));
    const sceneBlocks = [...document.querySelectorAll(".wiz-s3-scene[data-scene-no]")];
    if (sceneBlocks.length) {
      let target = null;
      sceneBlocks.forEach((b) => {
        const on = sceneIdx >= 0 && Number(b.dataset.sceneNo) === sceneIdx + 1;
        b.classList.toggle("is-active", on);
        if (on) target = b;
      });
      if (shouldScroll && target) {
        const panel = target.closest(".wizard-card");
        if (panel) {
          const delta = target.getBoundingClientRect().top - panel.getBoundingClientRect().top;
          panel.scrollTo({ top: Math.max(0, panel.scrollTop + delta - 8), behavior: "smooth" });
        }
      }
      if (sceneHeaderBadge) {
        sceneHeaderBadge.style.display = "inline-flex";
        sceneHeaderBadge.textContent = sceneIdx >= 0 ? `🎯 正在看：第${sceneIdx + 1}场用图` : "👆 点左侧某场戏，右侧自动跳到这一场要用的图";
      }
      return;
    }
    if (grid) grid.classList.toggle("has-scene-selected", sceneIdx >= 0);

    if (sceneIdx < 0) {
      tiles.forEach((t) => {
        t.classList.remove("is-scene-match", "is-dimmed");
        const b = t.querySelector(".wiz-scene-badge");
        if (b) b.remove();
      });
      if (sceneHeaderBadge) {
        sceneHeaderBadge.style.display = "inline-flex";
        sceneHeaderBadge.textContent = "👆 请先点击左侧某场戏，再对本场 ＋加入 / －删除";
      }
      return;
    }

    const { sceneKey, effectiveSceneSet } = wizGetEffectiveSceneSet(active, sceneIdx);
    let firstMatched = null;
    tiles.forEach((t) => {
      const name = t.dataset.imgName || "";
      const matched = effectiveSceneSet.has(name);
      t.classList.toggle("is-scene-match", matched);
      t.classList.toggle("is-dimmed", !matched);
      const usedBadge = t.querySelector(".wiz-final-badge");
      if (usedBadge) usedBadge.style.display = matched ? "none" : "";
      const oldBadge = t.querySelector(".wiz-scene-badge");
      if (oldBadge) oldBadge.remove();
      if (matched) {
        if (!firstMatched) firstMatched = t;
        const badge = document.createElement("div");
        badge.className = "wiz-scene-badge";
        badge.style.cssText = "position:absolute;top:5px;left:5px;z-index:2;background:#f59e0b;color:#fff;font-size:10px;font-weight:800;padding:2px 7px;border-radius:999px;pointer-events:none;box-shadow:0 2px 6px rgba(0,0,0,0.22);";
        badge.textContent = "🎯 本场用图";
        t.appendChild(badge);
      }
      const addBtn = t.querySelector(".wiz-final-act-btn.is-add");
      const delBtn = t.querySelector(".wiz-final-act-btn.is-del");
      if (addBtn) addBtn.classList.toggle("is-dim", matched);
      if (delBtn) delBtn.classList.toggle("is-dim", !matched);
    });
    if (sceneHeaderBadge) {
      sceneHeaderBadge.style.display = "inline-flex";
      sceneHeaderBadge.textContent = `🎯 正在编辑：${sceneKey}（本场 ${effectiveSceneSet.size} 张）`;
    }
    if (shouldScroll && firstMatched) {
      firstMatched.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  function wizSelectStep3Scene(sceneIdx, cardEl) {
    if (WIZARD_STATE.step !== 3) return;
    const isAlready = WIZARD_STATE.selectedStep3Scene === sceneIdx;
    WIZARD_STATE.selectedStep3Scene = isAlready ? -1 : sceneIdx;
    wizApplyStep3SceneHighlight(WIZARD_STATE.selectedStep3Scene, !isAlready);
  }


  Object.assign(W, {
    wizGetImageFeedbackEntry,
    wizGetImageFeedbackNote,
    wizSelectDraftAssetVersion,
    wizSaveLightboxFeedback,
    wizCopyAiFeedbackPrompt,
    wizOpenImageLightbox,
    wizCollectUsedImageSet,
    wizGetEffectiveStep3Sets,
    wizSyncFinalSelection,
    wizGetStep3SceneKey,
    wizGetAiSceneMatchSet,
    wizGetEffectiveSceneSet,
    wizSetFinalImageUse,
    wizCnToNum,
    wizNormImgKey,
    wizParseStep3SceneGroups,
    wizRenderStep3SceneViewHtml,
    wizSetStep3View,
    wizChangeImagesDir,
    wizApplyStep3SceneHighlight,
    wizSelectStep3Scene,
  });

  window.wizOpenImageLightbox = wizOpenImageLightbox;
  window.wizSelectStep3Scene = wizSelectStep3Scene;
  window.wizSetFinalImageUse = wizSetFinalImageUse;
  window.wizSetStep3View = wizSetStep3View;
  window.wizChangeImagesDir = wizChangeImagesDir;
  window.wizSyncFinalSelection = wizSyncFinalSelection;
  window.wizGetImageFeedbackEntry = wizGetImageFeedbackEntry;
  window.wizGetImageFeedbackNote = wizGetImageFeedbackNote;
  window.wizSelectDraftAssetVersion = wizSelectDraftAssetVersion;
  window.wizSaveLightboxFeedback = wizSaveLightboxFeedback;
  window.wizCopyAiFeedbackPrompt = wizCopyAiFeedbackPrompt;
})();
