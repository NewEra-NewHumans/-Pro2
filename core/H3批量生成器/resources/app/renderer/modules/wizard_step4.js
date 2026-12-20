// 创作向导 · 第 4 步视频审片工作台与分段反馈重跑模块（从 wizard.js 拆出）
(() => {
  const W = window.__H3_WIZ__;
  if (!W) return;
  const { canvasState, WIZARD_STATE, wizMediaSrc, escapeHtmlCanvas } = W;
  const loadCanvasData = (...a) => W.loadCanvasData(...a);
  const renderWizardShell = (...a) => W.renderWizardShell(...a);
  const renderDramaScriptReaderParts = (...a) => W.renderDramaScriptReaderParts(...a);
  const renderScriptFontControlHtml = (...a) => W.renderScriptFontControlHtml(...a);
  const wizCnToNum = (...a) => W.wizCnToNum(...a);
  const wizNormImgKey = (...a) => W.wizNormImgKey(...a);
  const wizOpenImageLightbox = (...a) => W.wizOpenImageLightbox(...a);

  function wizIsLoadedEngineForDrama(active) {
    if (!active) return false;
    const loadedPath = String((typeof canvasState !== "undefined" && canvasState && canvasState.loadedProjectPath) || "").trim();
    if (!loadedPath) return false;
    const activePrompt = String(active.promptFile || "").trim();
    if (activePrompt) {
      return loadedPath.replace(/[\\/]+/g, "\\").toLowerCase() === activePrompt.replace(/[\\/]+/g, "\\").toLowerCase();
    }
    const base = loadedPath.split(/[\\/]/).pop().replace(/\.md$/i, "");
    return Boolean(active.title && base.includes(active.title));
  }

  function wizFindStep4VideoUrl(active, segId) {
    if (!active || !segId) return "";
    const cleanId = String(segId).replace(/^段\s*/, "").trim();
    const esc = cleanId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(^|[^0-9a-zA-Z\\-])${esc}([^0-9a-zA-Z]|$)`);
    const segs = Array.isArray(active.segments) ? active.segments : [];
    const hitSeg = segs.find((s) => s && s.videoUrl && (String(s.name || "").trim() === cleanId || re.test(String(s.name || ""))));
    if (hitSeg && hitSeg.videoUrl) return hitSeg.videoUrl;
    const files = Array.isArray(active.videoFiles) ? active.videoFiles : [];
    const hitFile = files.find((f) => f && f.url && re.test(String(f.name || "")));
    if (hitFile && hitFile.url) return hitFile.url;
    if (wizIsLoadedEngineForDrama(active) && typeof findFinalSegVideoUrl === "function") {
      const u = findFinalSegVideoUrl(cleanId);
      if (u) return u;
    }
    return "";
  }

  function wizGetMergedStep4Assets(active) {
    const out = [];
    const seen = new Set();
    for (const im of (active && active.finalAssets) || []) {
      if (im && im.name && !seen.has(im.name)) {
        seen.add(im.name);
        out.push({ ...im, _srcKind: "final" });
      }
    }
    for (const im of (active && active.assets) || []) {
      if (im && im.name && !seen.has(im.name)) {
        seen.add(im.name);
        out.push({ ...im, _srcKind: "draft" });
      }
    }
    return out;
  }

  let _step4GroupsCache = { sig: "", groups: [] };

  function computeStep4GroupsSig(active) {
    if (!active) return "";
    const segs = Array.isArray(active.segments) ? active.segments : [];
    const vids = Array.isArray(active.videoFiles) ? active.videoFiles : [];
    const loadedSegs = wizIsLoadedEngineForDrama(active) && window.STATE && Array.isArray(window.STATE.segments)
      ? window.STATE.segments.map((s) => `${s.name}:${s.outputPath || ""}`).join(",")
      : "";
    return [
      active.title || "",
      (active.storyFinalFullText || "").length,
      (active.genFinalFullText || "").length,
      (active.promptFullText || "").length,
      (active.draftFullText || "").length,
      (active.finalAssets || []).map((a) => a.name).join(","),
      (active.assets || []).map((a) => a.name).join(","),
      segs.map((s) => `${s.name}:${s.videoUrl || ""}`).join(","),
      vids.map((v) => `${v.name}:${v.mtimeMs || 0}`).join(","),
      loadedSegs,
    ].join("|");
  }

  function wizBuildStep4Groups(active) {
    if (!active) return [];
    const sig = computeStep4GroupsSig(active);
    if (sig && _step4GroupsCache.sig === sig) {
      return _step4GroupsCache.groups;
    }
    const groups = _wizBuildStep4GroupsUncached(active);
    _step4GroupsCache = { sig, groups };
    return groups;
  }

  function _wizBuildStep4GroupsUncached(active) {
    if (!active) return [];
    const allImgs = wizGetMergedStep4Assets(active);
    const imgByName = new Map();
    const imgByLower = new Map();
    for (const im of allImgs) {
      imgByName.set(im.name, im);
      imgByLower.set(im.name.toLowerCase(), im);
    }

    const storyRaw = String(active.storyFinalFullText || "").replace(/\r\n/g, "\n");
    const genRaw = String(active.genFinalFullText || "").replace(/\r\n/g, "\n");
    const promptRaw = String(active.promptFullText || "").replace(/\r\n/g, "\n");
    const sourceRaw = storyRaw || genRaw || String(active.draftFullText || "");

    // 优先解析 03_视频提示词 里的精准「图片：a.png | b.png」映射与段列表（用于兜底防漏场/漏段）
    const promptSegImgsMap = new Map();
    const promptSceneMap = new Map();
    if (promptRaw) {
      const pBlocks = promptRaw.split(/(?=^#{2,3}\s+[^\n]*\d+-\d+)/m);
      for (const blk of pBlocks) {
        const hm = blk.match(/^#{2,3}\s+[^\n]*?(\d+-\d+[a-z]?)/i);
        if (!hm) continue;
        const segId = hm[1];
        const sceneNo = parseInt(segId.split("-")[0], 10) || 1;
        const durM = blk.match(/^时长[：:]\s*(\d+)\s*(?:秒|s)/m);
        const durationSec = durM ? durM[1] : "";
        const bodyText = blk.replace(/^#{2,3}\s+[^\n]*\n?/, "").trim();
        const imgLineM = blk.match(/^图片[：:]\s*([^\r\n]+)/m);
        let names = [];
        if (imgLineM) {
          names = imgLineM[1]
            .split(/[|,，、]/)
            .map((s) => s.trim())
            .filter(Boolean);
          if (names.length) promptSegImgsMap.set(segId, names);
        }
        if (!promptSceneMap.has(sceneNo)) promptSceneMap.set(sceneNo, []);
        promptSceneMap.get(sceneNo).push({ id: segId, durationSec, bodyText, names });
      }
    }

    const matchPromptImgs = (promptNames) => {
      const matched = [];
      const seen = new Set();
      for (const rawName of promptNames || []) {
        const base = rawName.split(/[\\/]/).pop();
        const hit =
          imgByName.get(base) ||
          imgByLower.get(base.toLowerCase()) ||
          allImgs.find((im) => im.name.replace(/\.[^.]+$/, "") === base.replace(/\.[^.]+$/, ""));
        if (hit && !seen.has(hit.name)) { seen.add(hit.name); matched.push(hit); }
      }
      return matched;
    };

    const buildGroupsFromPromptOnly = () => {
      if (!promptSceneMap.size) return [];
      const out = [];
      for (const [sceneNo, pSegs] of [...promptSceneMap.entries()].sort((a, b) => a[0] - b[0])) {
        out.push({
          sceneIdx: out.length,
          sceneBadge: `第${sceneNo}场`,
          fullHeader: `第${sceneNo}场`,
          segments: pSegs.map((ps) => ({
            id: ps.id,
            durationSec: ps.durationSec,
            title: "",
            storyMd: ps.bodyText,
            images: matchPromptImgs(ps.names),
            videoUrl: wizFindStep4VideoUrl(active, ps.id),
          })),
        });
      }
      return out;
    };

    // 若只有 _提示词.md（无剧情版/生成版/初稿），直接从 _提示词.md 按场次与段号拆出预览结构
    if (!sourceRaw.trim()) {
      return buildGroupsFromPromptOnly();
    }

    // 从剧情版按场拆分，再按段号（如 1-1、3-2a）拆分，兼容多种剧本标题格式
    const lines = sourceRaw.split("\n");
    const scenes = [];
    let curScene = null;
    const sceneHeaderRe = /^(第\s*[一二三四五六七八九十百0-9]+\s*[场幕]|场\s*[一二三四五六七八九十百0-9]+|场景\s*[一二三四五六七八九十百0-9]+|Scene\s*\d+)/i;
    for (const line of lines) {
      const t = line.trim();
      if (!t || t.startsWith(">") || t.startsWith("|") || /^(\*\*?)?快速导航/.test(t)) {
        if (curScene) curScene.rawLines.push(line);
        continue;
      }
      const cleanT = t
        .replace(/^#{1,4}\s+/, "")
        .replace(/^\*\*|\*\*$/g, "")
        .replace(/^[一二三四五六七八九十]+、\s*/, "")
        .trim();
      const scM = cleanT.match(sceneHeaderRe);
      if (scM && (t.startsWith("#") || t.startsWith("**") || cleanT.includes("｜") || cleanT.includes("·") || cleanT.includes("：") || cleanT.includes(":"))) {
        const titleNo = scM[1].replace(/\s+/g, "");
        curScene = { sceneIdx: scenes.length, sceneBadge: titleNo, fullHeader: cleanT, rawLines: [] };
        scenes.push(curScene);
        continue;
      }
      if (curScene) curScene.rawLines.push(line);
    }
    if (!scenes.length) {
      if (promptSceneMap.size > 1) return buildGroupsFromPromptOnly();
      scenes.push({ sceneIdx: 0, sceneBadge: "第1场", fullHeader: "全剧", rawLines: lines });
    }

    const cnNums = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];
    const parseSegHeaderLine = (rawLine) => {
      const rawTrim = String(rawLine || "").trim();
      if (!rawTrim || rawTrim.startsWith(">") || rawTrim.startsWith("|")) return null;

      // 格式1：`[主｜1-1｜10 秒]`、`[过+次｜5-1｜9 秒]` 钩子
      const bracketPipeM = rawTrim.match(/^[-*]?\s*(?:#{1,4}\s+)?`?\[(?:主|次|过|钩子|口播)(?:\s*[+＋/／、]\s*(?:主|次|过|钩子|口播))*\s*[｜|]\s*(\d+-\d+[a-z]?)\s*[｜|]\s*(?:约\s*)?(\d+)\s*(?:秒|s)\]`?\s*(.*)$/i);
      if (bracketPipeM) {
        return {
          id: bracketPipeM[1],
          durationSec: bracketPipeM[2].trim(),
          title: (bracketPipeM[3] || "").replace(/^\*\*|\*\*$/g, "").trim(),
        };
      }
      // 格式1b：子列表分镜项 `- 6-2：..."`
      const bulletSegM = rawTrim.match(/^[-*]\s+(\d+-\d+[a-z]?)\s*[：:]\s*(.+)$/i);
      if (bulletSegM) {
        return {
          id: bulletSegM[1],
          durationSec: "",
          title: "",
        };
      }

      const isHeadingOrBold = /^#{1,4}\s+/.test(rawTrim) || /^[-*]?\s*\*\*/.test(rawTrim) || /\[(?:主|次|过)\]/.test(rawTrim);
      let s = rawTrim
        .replace(/^[-*]\s+/, "")
        .replace(/^#{1,4}\s+/, "")
        .replace(/`?\[(主|次|过)\]`?\s*/g, "")
        .replace(/^\*\*|\*\*$/g, "")
        .trim();

      // 格式2/3/4/5：#### `[主]` 段 1-1：标题（10 秒...）、- **【1-2】（11秒 · 标题）**：...、## 1-1（11秒）
      const m = s.match(/^(?:[（(【\[]\s*)?(?:生成段|段)?\s*[`【\[]?(\d+-\d+[a-z]?)[`】\]]?\s*(.*)$/i);
      if (!m) return null;
      const rest = (m[2] || "").trim();
      const durM = rest.match(/(\d+)\s*(?:秒|s)(?![A-Za-z0-9_])/i);
      const hasExplicitSegPrefix = /^(?:[（(【\[]\s*)?(?:生成段|段)\s*|`?【\d+-\d+/.test(s);
      if (!isHeadingOrBold && !durM && !hasExplicitSegPrefix) return null;
      if (rest && !/^[：:·｜|（(\s—\-]/.test(rest) && !durM) return null;

      let title = rest
        .replace(/^[：:·｜|\s—\-]+/, "")
        .replace(/^[（(]\s*(?:时长[：:])?\s*\d+\s*(?:秒|s)\s*(?:[·｜|,，]\s*)?/i, "")
        .replace(/[）)]\s*[：:]?\s*$/, "")
        .replace(/^\*\*|\*\*$/g, "")
        .trim();
      return {
        id: m[1],
        durationSec: durM ? durM[1].trim() : "",
        title,
      };
    };

    const genSegMap = new Map();
    if (genRaw) {
      const gChunks = genRaw.split(/\n(?=###?\s+[^\n]*\d+-\d+|\*\*(?:段|生成段)?\s*\d+-\d+)/);
      for (const ch of gChunks) {
        const m = ch.match(/(\d+-\d+[a-z]?)/i);
        if (m) {
          const prev = genSegMap.get(m[1]) || "";
          genSegMap.set(m[1], prev ? `${prev}\n${ch}` : ch);
        }
      }
    }

    const builtGroups = scenes.map((sc, sIdx) => {
      const bodyLines = sc.rawLines;
      const segs = [];
      let curSeg = null;
      for (const ln of bodyLines) {
        const t = ln.trim();
        const sm = parseSegHeaderLine(t);
        if (sm) {
          curSeg = {
            id: sm.id,
            durationSec: sm.durationSec,
            title: sm.title,
            rawLines: [ln],
          };
          segs.push(curSeg);
          continue;
        }
        if (curSeg) {
          if (/^-{3,}$/.test(t) || /^\*\*本场/.test(t) || /^##\s/.test(t)) continue;
          curSeg.rawLines.push(ln);
        }
      }
      // 兜底与对齐：若 03_视频提示词 中该场段数更多（含拆段如 3-3a/3-3b 或初稿无 1-1 段号），以提示词段清单为准并优先匹配中文剧本/生成段
      const pSceneSegs = promptSceneMap.get(sIdx + 1) || [];
      if (pSceneSegs.length > segs.length) {
        const storySegById = new Map(segs.map((x) => [x.id, x]));
        // 将本场中文正文按编号条目（如 1. / 3. / -）拆成镜头块，便于按参考图精准匹配中文段
        const cnBlocks = [];
        let curCnBlk = null;
        for (const bl of bodyLines) {
          const bt = String(bl || "").trim();
          if (!bt) {
            if (curCnBlk) curCnBlk.push(bl);
            continue;
          }
          if (/^(?:\d+\.\s+|[-*]\s+\*\*|\*\*\[|\[(?:主|次|过|B)\])/.test(bt)) {
            if (curCnBlk && curCnBlk.some((x) => x.trim())) cnBlocks.push(curCnBlk);
            curCnBlk = [bl];
          } else {
            if (!curCnBlk) curCnBlk = [];
            curCnBlk.push(bl);
          }
        }
        if (curCnBlk && curCnBlk.some((x) => x.trim())) cnBlocks.push(curCnBlk);
        const hasSceneCnText = bodyLines.some((x) => /[\u4e00-\u9fff]/.test(x));

        segs.length = 0;
        for (const ps of pSceneSegs) {
          const baseId = ps.id.replace(/[a-z]+$/i, "");
          const matchedStory = storySegById.get(ps.id) || storySegById.get(baseId);
          const matchedGen = genSegMap.get(ps.id) || genSegMap.get(baseId) || "";
          let chosenLines = null;
          if (matchedStory && matchedStory.rawLines && matchedStory.rawLines.length) {
            chosenLines = matchedStory.rawLines;
          } else if (matchedGen && /[\u4e00-\u9fff]/.test(matchedGen)) {
            chosenLines = matchedGen.split("\n");
          } else if (cnBlocks.length && Array.isArray(ps.names) && ps.names.length) {
            const imgStems = ps.names
              .map((n) => String(n || "").split(/[\\/]/).pop())
              .filter(Boolean);
            const hitBlks = cnBlocks.filter((blk) => {
              const txt = blk.join("\n");
              return imgStems.some((fn) => txt.includes(fn) || (fn.replace(/\.[^.]+$/, "").length >= 2 && txt.includes(fn.replace(/\.[^.]+$/, ""))));
            });
            if (hitBlks.length) {
              chosenLines = hitBlks.flatMap((b, i) => (i > 0 ? [""] : []).concat(b));
            }
          }
          if (!chosenLines) {
            chosenLines = hasSceneCnText ? bodyLines : [ps.bodyText];
          }
          segs.push({
            id: ps.id,
            durationSec: ps.durationSec || (matchedStory && matchedStory.durationSec) || "",
            title: (matchedStory && matchedStory.title) || "",
            rawLines: chosenLines,
          });
        }
      } else if (!segs.length) {
        segs.push({ id: `${sIdx + 1}-1`, durationSec: "", title: sc.fullHeader, rawLines: bodyLines });
      }
      const cn = cnNums[sIdx] || String(sIdx + 1);
      const sceneKey = `第${sIdx + 1}场`;
      const ov = (active.finalFeedbackData && active.finalFeedbackData.sceneOverrides && active.finalFeedbackData.sceneOverrides[sceneKey]) || null;
      const sceneAllowedSet = ov && Array.isArray(ov.selected) && ov.selected.length ? new Set(ov.selected) : null;

      const enrichedSegs = segs.map((seg) => {
        const segText = seg.rawLines.join("\n").trim();
        const promptNames = promptSegImgsMap.get(seg.id);
        let matchedImgs = [];
        if (promptNames && promptNames.length) {
          matchedImgs = matchPromptImgs(promptNames);
        } else {
          const genText = genSegMap.get(seg.id) || "";
          const searchSpace = `${segText}\n${genText}`;
          matchedImgs = allImgs.filter((im) => {
            const name = (im && im.name) || "";
            if (!name) return false;
            if (sceneAllowedSet && !sceneAllowedSet.has(name)) return false;
            const stem = name.replace(/\.[^.]+$/, "");
            return (
              searchSpace.includes(name) ||
              (stem.length >= 2 && new RegExp(`(?<![A-Za-z0-9_])${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_])`).test(searchSpace))
            );
          });
          if (!matchedImgs.length && sceneAllowedSet) {
            matchedImgs = allImgs.filter((im) => im && sceneAllowedSet.has(im.name));
          }
          if (!matchedImgs.length) {
            const scSpace = `${bodyLines.join("\n")}\n${genText}`;
            matchedImgs = allImgs.filter((im) => {
              const name = (im && im.name) || "";
              const stem = name.replace(/\.[^.]+$/, "");
              return name && (scSpace.includes(name) || (stem.length >= 2 && new RegExp(`(?<![A-Za-z0-9_])${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_])`).test(scSpace)));
            });
          }
        }
        return {
          ...seg,
          storyMd: segText,
          images: matchedImgs,
          videoUrl: wizFindStep4VideoUrl(active, seg.id),
        };
      });

      return {
        sceneIdx: sIdx,
        sceneBadge: sc.sceneBadge || `第${cn}场`,
        fullHeader: sc.fullHeader,
        segments: enrichedSegs,
      };
    });

    // 若剧本中还有提示词里多出来的后续场次（如剧本只写了前几场），自动补齐
    if (promptSceneMap.size > builtGroups.length) {
      for (const [sceneNo, pSegs] of [...promptSceneMap.entries()].sort((a, b) => a[0] - b[0])) {
        if (sceneNo <= builtGroups.length) continue;
        builtGroups.push({
          sceneIdx: builtGroups.length,
          sceneBadge: `第${sceneNo}场`,
          fullHeader: `第${sceneNo}场`,
          segments: pSegs.map((ps) => ({
            id: ps.id,
            durationSec: ps.durationSec,
            title: "",
            storyMd: ps.bodyText,
            images: matchPromptImgs(ps.names),
            videoUrl: wizFindStep4VideoUrl(active, ps.id),
          })),
        });
      }
    }
    return builtGroups;
  }

  function wizRerenderStep4BodyOnly() {
    const bodyEl = document.getElementById("wizBody");
    const active = canvasState.activeDrama;
    if (bodyEl && active && WIZARD_STATE.step === 4) {
      bodyEl.innerHTML = wizRenderStep4StudioHtml(active);
    } else {
      renderWizardShell();
    }
  }

  function wizSelectStep4Scene(idx) {
    WIZARD_STATE.step4SceneIdx = Math.max(0, Number(idx) || 0);
    WIZARD_STATE.step4SegIdx = 0;
    wizRerenderStep4BodyOnly();
  }

  function wizSelectStep4Segment(idx) {
    WIZARD_STATE.step4SegIdx = Math.max(0, Number(idx) || 0);
    wizRerenderStep4BodyOnly();
  }

  function wizOpenStep4Img(imgName) {
    const active = canvasState.activeDrama;
    if (!active) return;
    const finalIdx = (active.finalAssets || []).findIndex((im) => im && im.name === imgName);
    if (finalIdx >= 0) {
      wizOpenImageLightbox(finalIdx, "final");
      return;
    }
    const draftIdx = (active.assets || []).findIndex((im) => im && im.name === imgName);
    if (draftIdx >= 0) {
      wizOpenImageLightbox(draftIdx, "draft");
    }
  }

  function wizGetStep4SegmentVersions(active, segId) {
    if (!active || !segId) return [];
    const cleanId = String(segId).replace(/^段\s*/, "").trim();
    const esc = cleanId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(^|[^0-9a-zA-Z\\-])${esc}([^0-9a-zA-Z]|$)`);
    const out = [];
    const seen = new Set();

    const engineSegs =
      wizIsLoadedEngineForDrama(active) && window.STATE && Array.isArray(window.STATE.segments)
        ? window.STATE.segments
        : Array.isArray(active.segments)
          ? active.segments
          : [];
    const hitSeg = engineSegs.find((s) => s && (String(s.name || "").trim() === cleanId || re.test(String(s.name || ""))));
    const outDir = (wizIsLoadedEngineForDrama(active) && window.STATE && window.STATE.outputDir) || active.videoOutDir || "";
    if (hitSeg && Array.isArray(hitSeg.versions) && hitSeg.versions.length) {
      for (const v of hitSeg.versions) {
        if (!v || !v.file) continue;
        const url = v.url || (outDir && typeof mediaUrl === "function" && typeof joinNativePath === "function" ? mediaUrl(joinNativePath(outDir, v.file)) : "");
        if (url && !seen.has(v.file)) {
          seen.add(v.file);
          out.push({ file: v.file, url });
        }
      }
    }

    const files = Array.isArray(active.videoFiles) ? [...active.videoFiles] : [];
    files.sort((a, b) => (a.mtimeMs || 0) - (b.mtimeMs || 0));
    for (const f of files) {
      if (f && f.url && re.test(String(f.name || "")) && !seen.has(f.name)) {
        seen.add(f.name);
        out.push({ file: f.name, url: f.url });
      }
    }

    if (!out.length) {
      const fallbackUrl = wizFindStep4VideoUrl(active, cleanId);
      if (fallbackUrl) out.push({ file: "v1", url: fallbackUrl });
    }
    return out.map((item, idx) => ({ ...item, label: `V${idx + 1}` }));
  }

  function wizSelectStep4Version(segId, url) {
    if (!segId || !url) return;
    WIZARD_STATE.step4VerBySeg[String(segId)] = url;
    wizRerenderStep4BodyOnly();
  }

  function wizGetStep4SegReviewMeta(active, segId) {
    const cleanId = String(segId || "").trim();
    const list =
      wizIsLoadedEngineForDrama(active) && window.STATE && Array.isArray(window.STATE.segments)
        ? window.STATE.segments
        : Array.isArray(active && active.segments)
          ? active.segments
          : [];
    const hit = list.find((s) => s && String(s.name || "").trim() === cleanId);
    return {
      approved: Boolean(hit && hit.approved),
      note: String((hit && hit.note) || "").trim(),
      status: String((hit && hit.status) || ""),
    };
  }

  function wizRenderStep4StudioHtml(active) {
    const groups = wizBuildStep4Groups(active);
    if (!groups.length) {
      return `<div class="wizard-dropzone" style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;">
        <div style="font-size:15px;font-weight:800;">暂无分段剧本或提示词内容</div>
        <div style="font-size:12.5px;color:var(--muted);">请先完成前 3 步定稿后点刷新</div>
      </div>`;
    }
    const gIdx = Math.min(Math.max(0, Number(WIZARD_STATE.step4SceneIdx) || 0), groups.length - 1);
    const g = groups[gIdx];
    const segs = g.segments || [];
    const sIdx = segs.length ? Math.min(Math.max(0, Number(WIZARD_STATE.step4SegIdx) || 0), segs.length - 1) : 0;
    const activeSeg = segs[sIdx] || null;
    const segImgs = (activeSeg && activeSeg.images) || [];
    const segVersions = activeSeg ? wizGetStep4SegmentVersions(active, activeSeg.id) : [];
    const selectedVerUrl = activeSeg && WIZARD_STATE.step4VerBySeg[String(activeSeg.id)];
    const activeVerObj = segVersions.find((v) => v.url === selectedVerUrl) || segVersions[segVersions.length - 1] || null;
    const segVideoUrl = (activeVerObj && activeVerObj.url) || (activeSeg && activeSeg.videoUrl) || "";
    const curReview = activeSeg ? wizGetStep4SegReviewMeta(active, activeSeg.id) : { approved: false, note: "", status: "" };
    const allEngineSegs =
      wizIsLoadedEngineForDrama(active) && window.STATE && Array.isArray(window.STATE.segments)
        ? window.STATE.segments
        : (active && active.segments) || [];
    const pendingFbCount = allEngineSegs.filter((s) => s && String(s.note || "").trim().length > 0 && s.status !== "缺图").length;

    let savedLeftW = 240;
    let savedRightW = 330;
    try {
      const lw = parseInt(localStorage.getItem("h3_fs_left_w") || "240", 10);
      const rw = parseInt(localStorage.getItem("h3_fs_right_w") || "330", 10);
      if (lw >= 160 && lw <= 640) savedLeftW = lw;
      if (rw >= 240 && rw <= 720) savedRightW = rw;
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_step4.js:wizRenderStep4StudioHtml", _swallowErr); }

    const leftImgsHtml = segImgs.length
      ? segImgs.map((im) => {
          const safeNameJs = escapeHtmlCanvas(im.name).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
          return `<div class="fs-asset-card" onclick="wizOpenStep4Img('${safeNameJs}')" title="点击放大查看 ${escapeHtmlCanvas(im.name)}">
            <div class="fs-asset-thumb">
              <img src="${escapeHtmlCanvas(wizMediaSrc(im, 360))}" loading="lazy" decoding="async" />
            </div>
            <div class="fs-asset-label">${escapeHtmlCanvas(im.name)}</div>
          </div>`;
        }).join("")
      : `<div class="fs-empty-box">本段暂无匹配参考图</div>`;

    const segStoryInput = activeSeg ? `### ${g.fullHeader || g.sceneBadge}\n${activeSeg.storyMd || ""}` : "";
    const midReader = renderDramaScriptReaderParts(segStoryInput);
    const segTitleText = activeSeg
      ? `片段 ${activeSeg.id}${activeSeg.durationSec ? ` · ${activeSeg.durationSec}秒` : ""}`
      : g.sceneBadge;
    const segSubTitle = activeSeg && activeSeg.title ? activeSeg.title : "";

    const rightVideoHtml = segVideoUrl
      ? `<video class="fs-video-player" src="${escapeHtmlCanvas(segVideoUrl)}" controls playsinline preload="metadata"></video>`
      : `<div class="fs-video-empty">
          <svg class="svg-ic" style="width:32px;height:32px;opacity:0.45;"><use href="#ic-film"></use></svg>
          <div style="font-size:13px;font-weight:600;margin-top:8px;">尚未生成视频</div>
          <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap;justify-content:center;">
            ${activeSeg && active.promptFile ? `<button type="button" class="btn btn-primary" style="padding:5px 11px;font-size:12px;" onclick="wizStep4RerunSegment('${escapeHtmlCanvas(activeSeg.id).replace(/'/g, "\\'")}')">▶ 生成本段</button>` : ""}
            <button type="button" class="btn" style="padding:5px 11px;font-size:12px;" onclick="jumpCanvasToBatch()">⚙️ 批量引擎</button>
          </div>
        </div>`;

    const sceneTabsHtml = groups.map((grp, idx) => {
      const act = idx === gIdx ? "active" : "";
      return `<button type="button" class="fs-scene-pill ${act}" onclick="wizSelectStep4Scene(${idx})">
        <span>${escapeHtmlCanvas(grp.sceneBadge)}</span>
        <span class="fs-scene-cnt">${(grp.segments || []).length}段</span>
      </button>`;
    }).join("");

    const bottomSegsHtml = segs.map((s, idx) => {
      const act = idx === sIdx ? "active" : "";
      const hasV = Boolean(s.videoUrl);
      const rev = wizGetStep4SegReviewMeta(active, s.id);
      const revCls = rev.note ? "has-note" : rev.approved ? "is-approved" : "";
      const statusText = rev.note
        ? `<span class="fs-seg-status" style="color:var(--amber);">📝 待改</span>`
        : rev.approved
          ? `<span class="fs-seg-status done">✅ 已过审</span>`
          : hasV
            ? `<span class="fs-seg-status done">● 已生成</span>`
            : `<span class="fs-seg-status">○ 未生成</span>`;
      return `<div class="fs-seg-chip ${act} ${revCls}" onclick="wizSelectStep4Segment(${idx})">
        <div class="fs-seg-chip-top">
          <span class="fs-seg-num">${escapeHtmlCanvas(s.id)}</span>
          ${s.durationSec ? `<span class="fs-seg-dur">${escapeHtmlCanvas(s.durationSec)}s</span>` : ""}
        </div>
        <div class="fs-seg-chip-mid">${statusText}</div>
      </div>`;
    }).join("");

    const safeSegIdJs = activeSeg ? escapeHtmlCanvas(activeSeg.id).replace(/'/g, "\\'") : "";
    const verStripHtml = segVersions.length
      ? `<div class="fs-ver-strip">${segVersions
          .map((v) => {
            const isAct = activeVerObj && activeVerObj.url === v.url;
            const safeUrlJs = escapeHtmlCanvas(v.url).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
            return `<button type="button" class="fs-ver-pill ${isAct ? "active" : ""}" onclick="wizSelectStep4Version('${safeSegIdJs}', '${safeUrlJs}')" title="${escapeHtmlCanvas(v.file)}">${v.label}</button>`;
          })
          .join("")}</div>`
      : "";
    const reviewDockHtml = activeSeg
      ? `<div class="fs-review-dock">
          ${verStripHtml ? `<div class="fs-review-row">${verStripHtml}<span style="font-size:11px;color:var(--muted);">共 ${segVersions.length} 版</span></div>` : ""}
          <div class="fs-review-row">
            <div style="display:flex;align-items:center;gap:6px;min-width:0;">
              <span class="wizard-stage-tag ${curReview.note ? "is-wait" : curReview.approved ? "is-ready" : ""}">${curReview.note ? "📝 待改" : curReview.approved ? "✅ 已过审" : "👀 待审"}</span>
            </div>
            <div style="display:flex;align-items:center;gap:5px;">
              ${curReview.note ? `<button type="button" class="btn" style="padding:3px 8px;font-size:11px;" onclick="wizStep4ClearFeedback('${safeSegIdJs}')" title="清除本段反馈">🧹</button>` : ""}
              ${active.promptFile ? `<button type="button" class="btn" style="padding:3px 8px;font-size:11px;" onclick="wizStep4RerunSegment('${safeSegIdJs}')" title="重跑本段视频">🔄 重跑</button>` : ""}
              <button type="button" class="btn ${curReview.approved ? "btn-success" : ""}" style="padding:3px 9px;font-size:11.5px;border-color:color-mix(in srgb,var(--green) 45%,transparent);color:${curReview.approved ? "#fff" : "var(--green)"};" onclick="wizStep4ToggleApprove('${safeSegIdJs}')">${curReview.approved ? "✅ 已过审" : "✅ 过审"}</button>
            </div>
          </div>
          <div class="fs-review-row">
            <input type="text" id="wizStep4FbInput" class="input-box" value="${escapeHtmlCanvas(curReview.note)}" placeholder="写修改意见，Enter 保存..." style="flex:1;padding:5px 8px;font-size:12px;" onkeydown="if(event.key==='Enter'){event.preventDefault();wizStep4SaveFeedback('${safeSegIdJs}');}" />
            <button type="button" class="btn btn-primary" style="padding:5px 9px;font-size:11.5px;flex-shrink:0;" onclick="wizStep4SaveFeedback('${safeSegIdJs}')">存反馈</button>
          </div>
          <div class="fs-review-row" style="padding-top:2px;border-top:1px solid var(--line-soft);">
            <span style="font-size:11px;color:var(--muted);">待改反馈 <strong style="color:var(--amber);">${pendingFbCount}</strong> 段</span>
            <span style="font-size:11px;color:var(--muted);" title="意见保存后，在任意已接入工作台的 AI 里说「读反馈」，它就能读到">存好后对 AI 说「读反馈」</span>
          </div>
        </div>`
      : "";

    return `<div class="fs-unified-shell" id="wizStep4UnifiedShell">
      <div class="fs-col fs-col-left" id="wizStep4ColLeft" style="width:${savedLeftW}px;">
        <div class="fs-col-head">
          <strong>本段图片</strong>
          <span class="fs-head-sub">${segImgs.length} 张</span>
        </div>
        <div class="fs-left-grid">${leftImgsHtml}</div>
      </div>
      <div class="fs-resizer" onmousedown="startFsColResize(event, 'left')" title="拖动调整左侧图片列宽度"></div>
      <div class="fs-center-workspace">
        <div class="fs-col fs-col-mid">
          <div class="fs-col-head">
            <div style="display:flex;align-items:center;gap:8px;min-width:0;">
              <strong>${escapeHtmlCanvas(segTitleText)}</strong>
              ${segSubTitle ? `<span class="fs-head-sub" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtmlCanvas(segSubTitle)}</span>` : ""}
            </div>
            ${renderScriptFontControlHtml()}
          </div>
          <div class="fs-mid-body" style="padding:10px;display:flex;flex-direction:column;">${midReader.html}</div>
        </div>
        <div class="fs-bottom-dock">
          <div class="fs-scene-selector-bar">
            <div class="fs-scene-pills-scroll" onwheel="if(event.deltaY){this.scrollLeft+=event.deltaY;event.preventDefault();}">${sceneTabsHtml}</div>
            <span style="font-size:11px;color:var(--muted);flex-shrink:0;">${segs.length} 段</span>
          </div>
          <div class="fs-seg-strip" onwheel="if(event.deltaY){this.scrollLeft+=event.deltaY;event.preventDefault();}">${bottomSegsHtml}</div>
        </div>
      </div>
      <div class="fs-resizer" onmousedown="startFsColResize(event, 'right')" title="拖动调整右侧视频宽度"></div>
      <div class="fs-col fs-col-right" id="wizStep4ColRight" style="width:${savedRightW}px;">
        <div class="fs-col-head">
          <strong>片段成片</strong>
          <div style="display:flex;align-items:center;gap:6px;">
            ${active.videoOutDir ? `<button type="button" class="btn wiz-icon-btn" onclick="wizOpenDir('${escapeHtmlCanvas(active.videoOutDir).replace(/\\/g, "\\\\").replace(/'/g, "\\'")}')" title="打开成片目录"><svg class="svg-ic" style="width:13px;height:13px;"><use href="#ic-folder"></use></svg></button>` : ""}
            <button type="button" class="btn" style="height:26px;padding:0 8px;font-size:11px;" onclick="jumpCanvasToBatch()">⚙️ 批量引擎</button>
          </div>
        </div>
        <div class="fs-right-body">${rightVideoHtml}</div>
        ${reviewDockHtml}
      </div>
    </div>`;
  }

  async function wizRunVideo() {
    const d = canvasState.activeDrama;
    if (!d || !d.promptFile) {
      if (typeof showToast === "function") showToast("尚未检测到 03_视频提示词，请先完成第 3 步定稿", "warning");
      return;
    }
    if (typeof loadProject === "function") {
      await loadProject(d.promptFile);
    } else if (window.h3Studio && window.h3Studio.loadProject) {
      const nextSt = await window.h3Studio.loadProject(d.promptFile);
      if (nextSt && typeof renderAll === "function") renderAll(nextSt);
    }
    if (typeof switchTab === "function") switchTab("h3");
    if (typeof isRunLockedNow === "function" && isRunLockedNow()) return;
    if (typeof runUnfinished === "function") {
      await runUnfinished();
    }
  }

  let _lastWizardBodySig = "";


  async function wizStep4EnsureEngineProject() {
    const d = canvasState.activeDrama;
    if (!d || !d.promptFile) {
      if (typeof showToast === "function") showToast("当前剧目尚未生成 03_视频提示词", "warning");
      return false;
    }
    if (!wizIsLoadedEngineForDrama(d)) {
      if (typeof loadProject === "function") {
        await loadProject(d.promptFile);
      } else if (window.h3Studio && window.h3Studio.loadProject) {
        const st = await window.h3Studio.loadProject(d.promptFile);
        if (st && typeof renderAll === "function") renderAll(st);
      }
    }
    return true;
  }
  function wizStep4AdvanceNextSegment() {
    const active = canvasState.activeDrama;
    if (!active) return false;
    const groups = wizBuildStep4Groups(active);
    if (!groups.length) return false;
    let gIdx = Math.min(Math.max(0, Number(WIZARD_STATE.step4SceneIdx) || 0), groups.length - 1);
    let sIdx = Math.max(0, Number(WIZARD_STATE.step4SegIdx) || 0);
    const curSegs = groups[gIdx].segments || [];
    if (sIdx + 1 < curSegs.length) {
      WIZARD_STATE.step4SegIdx = sIdx + 1;
    } else if (gIdx + 1 < groups.length) {
      WIZARD_STATE.step4SceneIdx = gIdx + 1;
      WIZARD_STATE.step4SegIdx = 0;
    } else {
      return false;
    }
    wizRerenderStep4BodyOnly();
    requestAnimationFrame(() => {
      const vp = document.querySelector("#wizStep4UnifiedShell .fs-video-player");
      if (vp && typeof vp.play === "function") vp.play().catch((_swallowErr) => typeof __swallow === "function" && __swallow("wizard_step4.js:wizStep4AdvanceNextSegment", _swallowErr));
    });
    return true;
  }
  async function wizStep4ToggleApprove(segId) {
    if (!(await wizStep4EnsureEngineProject())) return;
    const rev = wizGetStep4SegReviewMeta(canvasState.activeDrama, segId);
    const nextApproved = !rev.approved;
    const st = await window.h3Studio.saveFeedback({ name: segId, approved: nextApproved, clearNote: nextApproved });
    if (st && typeof renderAll === "function") renderAll(st);
    await loadCanvasData(false);
    if (typeof showToast === "function") showToast(nextApproved ? `✅ ${segId} 已过审` : `已取消 ${segId} 过审`, nextApproved ? "success" : "info");
    if (nextApproved) wizStep4AdvanceNextSegment();
  }
  async function wizStep4SaveFeedback(segId) {
    const inp = document.getElementById("wizStep4FbInput");
    const note = inp ? inp.value.trim() : "";
    if (!note) {
      if (typeof showToast === "function") showToast("请先输入修改意见", "warning");
      return;
    }
    if (!(await wizStep4EnsureEngineProject())) return;
    const st = await window.h3Studio.saveFeedback({ name: segId, note, approved: false });
    if (st && typeof renderAll === "function") renderAll(st);
    await loadCanvasData(false);
    if (typeof showToast === "function") showToast(`已保存 ${segId} 修改意见`, "success");
    wizStep4AdvanceNextSegment();
  }
  async function wizStep4ClearFeedback(segId) {
    if (!(await wizStep4EnsureEngineProject())) return;
    const st = await window.h3Studio.saveFeedback({ name: segId, clearNote: true, approved: false });
    if (st && typeof renderAll === "function") renderAll(st);
    await loadCanvasData(false);
    if (typeof showToast === "function") showToast(`已清除 ${segId} 反馈`, "info");
  }
  async function wizStep4RerunSegment(segId) {
    if (!(await wizStep4EnsureEngineProject())) return;
    if (typeof isRunLockedNow === "function" && isRunLockedNow()) return;
    const st = await window.h3Studio.runSegments([segId]);
    if (st && typeof renderAll === "function") renderAll(st);
    if (typeof showToast === "function") showToast(`已将 ${segId} 加入生成队列`, "success");
  }

  function findFinalSegVideoUrl(segId) {
    const cleanId = String(segId || "").replace(/^段\s*/, "").trim();
    if (!cleanId || typeof STATE === "undefined" || !STATE || !Array.isArray(STATE.segments)) return "";
    const match = STATE.segments.find((x) => String(x.name || "").replace(/^段\s*/, "").trim() === cleanId);
    if (!match) return "";
    const vers = Array.isArray(match.versions) ? match.versions : [];
    const latest = vers.length ? vers[vers.length - 1] : null;
    if (latest && latest.path && typeof mediaUrl === "function") return mediaUrl(latest.path);
    if (match.outputPath && typeof mediaUrl === "function") return mediaUrl(match.outputPath);
    return "";
  }

  function startFsColResize(e, which) {
    e.preventDefault();
    const shell = (e.currentTarget && e.currentTarget.closest(".fs-unified-shell")) || document.getElementById("wizStep4UnifiedShell");
    const leftCol = shell ? shell.querySelector(".fs-col-left") : document.getElementById("wizStep4ColLeft");
    const rightCol = shell ? shell.querySelector(".fs-col-right") : document.getElementById("wizStep4ColRight");
    if (!shell) return;
    const startX = e.clientX;
    const startLeftW = leftCol ? leftCol.offsetWidth : 280;
    const startRightW = rightCol ? rightCol.offsetWidth : 340;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    const onMove = (ev) => {
      const dx = ev.clientX - startX;
      if (which === "left" && leftCol) {
        const nw = Math.max(160, Math.min(640, startLeftW + dx));
        leftCol.style.width = nw + "px";
        try { localStorage.setItem("h3_fs_left_w", String(nw)); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_step4.js:onMove", _swallowErr); }
      } else if (which === "right" && rightCol) {
        const nw = Math.max(200, Math.min(720, startRightW - dx));
        rightCol.style.width = nw + "px";
        try { localStorage.setItem("h3_fs_right_w", String(nw)); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_step4.js:onMove", _swallowErr); }
      }
    };
    const onUp = () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  Object.assign(W, {
    findFinalSegVideoUrl,
    startFsColResize,
    wizIsLoadedEngineForDrama,
    wizFindStep4VideoUrl,
    wizGetMergedStep4Assets,
    wizBuildStep4Groups,
    wizSelectStep4Scene,
    wizSelectStep4Segment,
    wizOpenStep4Img,
    wizGetStep4SegmentVersions,
    wizSelectStep4Version,
    wizGetStep4SegReviewMeta,
    wizRenderStep4StudioHtml,
    wizRunVideo,
    wizStep4EnsureEngineProject,
    wizStep4ToggleApprove,
    wizStep4SaveFeedback,
    wizStep4ClearFeedback,
    wizStep4RerunSegment,
  });

  window.findFinalSegVideoUrl = findFinalSegVideoUrl;
  window.startFsColResize = startFsColResize;
  window.wizStep4ToggleApprove = wizStep4ToggleApprove;
  window.wizStep4SaveFeedback = wizStep4SaveFeedback;
  window.wizStep4ClearFeedback = wizStep4ClearFeedback;
  window.wizStep4RerunSegment = wizStep4RerunSegment;
  window.wizSelectStep4Version = wizSelectStep4Version;
  window.wizSelectStep4Scene = wizSelectStep4Scene;
  window.wizSelectStep4Segment = wizSelectStep4Segment;
  window.wizOpenStep4Img = wizOpenStep4Img;
  window.wizRunVideo = wizRunVideo;
})();
