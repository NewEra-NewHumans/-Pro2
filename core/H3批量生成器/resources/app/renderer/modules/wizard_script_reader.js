// 创作向导 · 剧本阅读器与双版对照弹窗模块（从 wizard.js 拆出）
(() => {
  const W = window.__H3_WIZ__;
  if (!W) return;
  const { WIZARD_STATE, escapeHtmlCanvas } = W;
  const renderWizardShell = (...a) => W.renderWizardShell(...a);
  const wizApplyStep3SceneHighlight = (...a) => W.wizApplyStep3SceneHighlight && W.wizApplyStep3SceneHighlight(...a);
  const wizSelectStep3Scene = (...a) => W.wizSelectStep3Scene && W.wizSelectStep3Scene(...a);

  let _dsModalData = null;
  let _dsModalMode = "both";

  function switchDramaScriptModalMode(mode) {
    _dsModalMode = mode || "both";
    const body = document.getElementById("dsModalBody");
    const storyCol = document.getElementById("dsStoryCol");
    const genCol = document.getElementById("dsGenCol");
    const bBoth = document.getElementById("dsModeBothBtn");
    const bGen = document.getElementById("dsModeGenBtn");
    const bStory = document.getElementById("dsModeStoryBtn");
    if (bBoth) bBoth.className = _dsModalMode === "both" ? "btn btn-primary" : "btn";
    if (bGen) bGen.className = _dsModalMode === "gen" ? "btn btn-primary" : "btn";
    if (bStory) bStory.className = _dsModalMode === "story" ? "btn btn-primary" : "btn";
    if (!body || !storyCol || !genCol) return;
    if (_dsModalMode === "gen") {
      body.style.gridTemplateColumns = "1fr";
      storyCol.style.display = "none";
      genCol.style.display = "flex";
    } else if (_dsModalMode === "story") {
      body.style.gridTemplateColumns = "1fr";
      storyCol.style.display = "flex";
      genCol.style.display = "none";
    } else {
      body.style.gridTemplateColumns = "1fr 1fr";
      storyCol.style.display = "flex";
      genCol.style.display = "flex";
    }
  }

  async function openDramaScriptModal(dramaTitle) {
    const modal = document.getElementById("dramaScriptModal");
    if (!modal || !window.h3Studio || !window.h3Studio.readDramaScripts) return;
    let target = String(dramaTitle || "").trim();
    if (!target) {
      const curEl = document.getElementById("curProjTitle");
      target = curEl ? String(curEl.textContent || "").trim() : "";
    }
    target = target.replace(/^《|》$/g, "").replace(/\s*·\s*.*$/, "").trim();
    const res = await window.h3Studio.readDramaScripts({ drama: target });
    if (!res || !res.ok) {
      if (typeof showToast === "function") showToast((res && res.error) || "未找到当前剧目的定稿文件", "info");
      return;
    }
    _dsModalData = res;
    const titleEl = document.getElementById("dsModalTitle");
    const subEl = document.getElementById("dsModalSub");
    const storyPre = document.getElementById("dsStoryPre");
    const genPre = document.getElementById("dsGenPre");
    const storyBadge = document.getElementById("dsStoryBadge");
    const genBadge = document.getElementById("dsGenBadge");
    const openStoryBtn = document.getElementById("dsOpenStoryBtn");
    const openGenBtn = document.getElementById("dsOpenGenBtn");

    if (titleEl) titleEl.textContent = `《${res.title}》 · 定稿与生成版`;
    if (subEl) {
      const hasS = Boolean(res.storyFinalText);
      const hasG = Boolean(res.genFinalText);
      subEl.textContent = `${hasS ? "✅ 剧情版定稿" : "⚪ 无剧情版"}  ·  ${hasG ? "✅ 生成版定稿" : "⚪ 无生成版"}`;
    }
    if (storyPre) storyPre.textContent = res.storyFinalText || "暂无 `_剧情版定稿.md` 文件。";
    if (genPre) genPre.textContent = res.genFinalText || "暂无 `_生成版定稿.md` 文件。";
    if (storyBadge) storyBadge.textContent = res.storyFinalPath ? `${res.storyFinalText.length} 字` : "未生成";
    if (genBadge) genBadge.textContent = res.genFinalPath ? `${res.genFinalText.length} 字` : "未生成";
    if (openStoryBtn) openStoryBtn.style.display = res.storyFinalPath ? "" : "none";
    if (openGenBtn) openGenBtn.style.display = res.genFinalPath ? "" : "none";

    switchDramaScriptModalMode(_dsModalMode || "both");
    modal.style.display = "flex";
    if (window.h3Studio.notifyUiModal) window.h3Studio.notifyUiModal(true);
  }

  function openDramaScriptFile(kind) {
    if (!_dsModalData) return;
    const fp = kind === "story" ? _dsModalData.storyFinalPath : _dsModalData.genFinalPath;
    if (fp && window.h3Studio && window.h3Studio.openPath) {
      window.h3Studio.openPath(fp);
    }
  }

  function closeDramaScriptModal() {
    const modal = document.getElementById("dramaScriptModal");
    if (modal) modal.style.display = "none";
    if (window.h3Studio && window.h3Studio.notifyUiModal) window.h3Studio.notifyUiModal(false);
  }


  function wizAdjustScriptFont(delta) {
    const next = delta === 0 ? 1.15 : Math.max(0.85, Math.min(1.6, Math.round((WIZARD_STATE.scriptFontScale + delta) * 100) / 100));
    WIZARD_STATE.scriptFontScale = next;
    try {
      localStorage.setItem("h3_wiz_script_font_scale", String(next));
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("wizard_script_reader.js:wizAdjustScriptFont", _swallowErr); }
    document.querySelectorAll(".sr-wrap").forEach((el) => {
      el.style.setProperty("--sr-scale", String(next));
    });
    document.querySelectorAll(".sr-font-val").forEach((el) => {
      el.textContent = `${Math.round(next * 100)}%`;
    });
    const editor = document.getElementById("wizDraftEditor");
    if (editor) editor.style.fontSize = `${Math.round(13 * next)}px`;
  }

  function renderScriptFontControlHtml() {
    const pct = Math.round((WIZARD_STATE.scriptFontScale || 1.15) * 100);
    return `<div class="sr-font-ctrl" title="调节剧本阅读字号（点击中间百分比恢复默认）">
      <button type="button" class="sr-font-btn" onclick="wizAdjustScriptFont(-0.1)">A-</button>
      <span class="sr-font-val" onclick="wizAdjustScriptFont(0)">${pct}%</span>
      <button type="button" class="sr-font-btn" onclick="wizAdjustScriptFont(0.1)">A+</button>
    </div>`;
  }

  function wizToggleDraftEdit(forceMode) {
    const nextMode = typeof forceMode === "boolean" ? forceMode : !WIZARD_STATE.draftEditMode;
    if (!nextMode) WIZARD_STATE.draftDirty = false;
    WIZARD_STATE.draftEditMode = nextMode;
    renderWizardShell();
  }

  function wizSwitchScriptTab(tab) {
    const target = tab === "meta" ? "meta" : "story";
    WIZARD_STATE.scriptTab = target;
    document.querySelectorAll(".sr-tab-btn[data-sr-tab]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.srTab === target);
    });
    document.querySelectorAll(".sr-tab-pane[data-sr-pane]").forEach((pane) => {
      pane.classList.toggle("is-hidden", pane.dataset.srPane !== target);
    });
    document.querySelectorAll(".sr-rail").forEach((rail) => {
      rail.style.display = target === "story" ? "flex" : "none";
    });
  }

  function wizSetActiveRailDots(stageEl, sceneIdx) {
    if (!stageEl) return;
    stageEl.querySelectorAll(".sr-rail-dot[data-rail-scene]").forEach((dot) => {
      dot.classList.toggle("is-active", Number(dot.dataset.railScene) === Number(sceneIdx));
    });
  }

  function wizJumpToScriptScene(sceneIdx, btnEl) {
    const stage = btnEl ? btnEl.closest(".sr-stage") : document.querySelector(".sr-stage");
    if (!stage) return;
    const wrap = stage.querySelector(".sr-wrap");
    const card = stage.querySelector(`.sr-scene-card[data-scene-idx="${sceneIdx}"]`);
    if (!wrap || !card) return;
    wrap.scrollTo({ top: Math.max(0, card.offsetTop - 16), behavior: "smooth" });
    wizSetActiveRailDots(stage, sceneIdx);
    if (WIZARD_STATE.step === 3 && WIZARD_STATE.selectedStep3Scene !== sceneIdx) {
      wizSelectStep3Scene(sceneIdx, card);
    }
  }

  let _srScrollRaf = 0;
  function wizSyncScriptRailOnScroll(wrapEl) {
    if (!wrapEl) return;
    if (_srScrollRaf) return;
    _srScrollRaf = requestAnimationFrame(() => {
      _srScrollRaf = 0;
      const stage = wrapEl.closest(".sr-stage");
      if (!stage) return;
      const cards = wrapEl.querySelectorAll(".sr-scene-card[data-scene-idx]");
      if (!cards.length) return;
      const pivot = wrapEl.scrollTop + 60;
      let activeIdx = Number(cards[0].dataset.sceneIdx) || 0;
      for (let i = 0; i < cards.length; i++) {
        if (cards[i].offsetTop <= pivot) {
          activeIdx = Number(cards[i].dataset.sceneIdx) || 0;
        } else {
          break;
        }
      }
      if (Number(stage.dataset.lastRailIdx) === activeIdx) return;
      stage.dataset.lastRailIdx = String(activeIdx);
      wizSetActiveRailDots(stage, activeIdx);
    });
  }

  function formatInlineDramaText(raw) {
    let s = escapeHtmlCanvas(String(raw || ""));
    s = s.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/\*([^*]+?)\*/g, "$1");
    s = s.replace(/`([^`]+?)`/g, "$1");
    s = s.replace(/\[主\]\s*/g, '<span class="sr-beat-tag is-main" style="margin-right:6px;">主戏</span>');
    s = s.replace(/\[次\]\s*/g, '<span class="sr-beat-tag is-sec" style="margin-right:6px;">次要</span>');
    s = s.replace(/\[过\]\s*/g, '<span class="sr-beat-tag is-cut" style="margin-right:6px;">过场</span>');
    return s;
  }

  // ==================== 26.12.10 初稿易读化：镜头标签 / 时间码 / 字幕 / 无加粗对白 ====================
  // 景别 → 颜色：插入镜紫、特写红、中景蓝、近景橙、全景远景绿，其余灰
  function classifyCamTag(tag) {
    const t = String(tag || "");
    if (/插入|B-?Roll/i.test(t)) return "is-insert";
    if (/特写|怼脸/.test(t)) return "is-close";
    if (/中近景|中景/.test(t)) return "is-mid";
    if (/近景/.test(t)) return "is-near";
    if (/全景|远景|大全|航拍/.test(t)) return "is-wide";
    return "is-other";
  }
  function renderCamPill(tag) {
    return `<span class="sr-cam-pill ${classifyCamTag(tag)}">${escapeHtmlCanvas(tag)}</span>`;
  }
  // 正文里夹着的【景别·运镜】也换成小标签（【完】这类非镜头标记不动）
  function formatCamText(raw) {
    const parts = String(raw || "").split(/(【[^】]{1,40}】)/);
    return parts
      .map((p) => {
        const m = p.match(/^【([^】]+)】$/);
        if (m && m[1] !== "完") return renderCamPill(m[1]);
        return formatInlineDramaText(p);
      })
      .join("");
  }
  const SHOT_LINE_RE = /^【([^】]{1,40})】\s*(.+)$/;
  const TIME_LINE_RE = /^(\d+(?:\.\d+)?\s*[–—\-~～至到]\s*\d+(?:\.\d+)?\s*秒|第?\s*\d+(?:\.\d+)?\s*秒)\s*[：:]\s*(.+)$/;
  const SUBTITLE_LINE_RE = /^(?:\*\*)?(字幕|画外字幕|片尾字幕|结尾字幕)(?:\*\*)?\s*[：:]\s*(.+)$/;
  // 无加粗的对白：Ramon（喘着粗气）：台词 / 小偷（冷笑）：台词 / Don Ernesto：台词
  const PLAIN_DLG_RE = /^([A-Za-z\u4e00-\u9fa5][A-Za-z\u4e00-\u9fa5 .'·-]{0,20}?)\s*(?:[（(]([^）)]{1,30})[）)])?\s*[：:]\s*(.+)$/;
  const NOT_SPEAKER_RE = /^(字幕|画外字幕|片尾字幕|结尾字幕|剪辑备注|转场与剪辑备注|核心道具|注意|备注|提示|说明|旁白提示|镜头|画面|场景|时间|地点|人物|道具)$/;

  function renderShotLineHtml(line, shotNo) {
    const m = line.match(SHOT_LINE_RE);
    if (!m || m[1] === "完") return "";
    return `<div class="sr-shot-line ${classifyCamTag(m[1])}">
      <span class="sr-shot-line-no">${shotNo}</span>
      <div class="sr-shot-line-body">${renderCamPill(m[1])}${formatCamText(m[2].trim())}</div>
    </div>`;
  }
  function renderTimeLineHtml(line) {
    const m = line.match(TIME_LINE_RE);
    if (!m) return "";
    return `<div class="sr-time-line"><span class="sr-time-chip">${escapeHtmlCanvas(m[1].replace(/\s+/g, ""))}</span><div class="sr-time-body">${formatCamText(m[2].trim())}</div></div>`;
  }
  function renderSubtitleHtml(line) {
    const m = line.match(SUBTITLE_LINE_RE);
    if (!m) return "";
    let body = m[2].trim();
    let zh = "";
    const tail = body.match(/^(.*?)\s*[（(]([^（()）]*[\u4e00-\u9fa5][^（()）]*)[）)]\s*$/);
    if (tail && /[A-Za-z]/.test(tail[1])) {
      body = tail[1].trim();
      zh = tail[2].trim();
    }
    body = body.replace(/^\*+|\*+$/g, "").trim();
    return `<div class="sr-subtitle-box">
      <span class="sr-subtitle-label">${escapeHtmlCanvas(m[1])}</span>
      <div class="sr-subtitle-tl">${formatInlineDramaText(body)}</div>
      ${zh ? `<div class="sr-subtitle-zh">${formatInlineDramaText(zh)}</div>` : ""}
    </div>`;
  }
  // 返回 { html, consumed }：consumed 为额外吃掉的行数（下一行的 Taglish 翻译）
  function renderPlainDialogueHtml(lines, i) {
    const line = lines[i].trim();
    if (/^[【*#>|\-]/.test(line) || TIME_LINE_RE.test(line)) return null;
    const m = line.match(PLAIN_DLG_RE);
    if (!m) return null;
    const speaker = m[1].trim();
    const tone = m[2] ? m[2].trim() : "";
    if (NOT_SPEAKER_RE.test(speaker)) return null;
    // 中文名必须带（语气）才认作对白，避免把「说明：xxx」之类误判；英文名（角色名）可不带
    const isLatinName = /^[A-Z][A-Za-z .'-]*$/.test(speaker);
    if (!isLatinName && !tone) return null;
    if (!isLatinName && speaker.length > 6) return null;
    let tlText = "";
    let consumed = 0;
    let lookIdx = i + 1;
    while (lookIdx < lines.length && !lines[lookIdx].trim() && lookIdx <= i + 2) lookIdx++;
    if (lookIdx < lines.length) {
      const tlM = lines[lookIdx].trim().match(/^[（(]\*?(.+?)\*?[)）]$/);
      if (tlM && /[A-Za-z]/.test(tlM[1])) {
        tlText = tlM[1].trim();
        consumed = lookIdx - i;
      }
    }
    const html = `<div class="sr-dialogue">
      <div class="sr-dlg-speaker">💬 ${escapeHtmlCanvas(speaker)}${tone ? `<span class="sr-dlg-tone">（${escapeHtmlCanvas(tone)}）</span>` : ""}</div>
      <div class="sr-dlg-zh">${formatInlineDramaText(m[3].trim())}</div>
      ${tlText ? `<div class="sr-dlg-tl">${escapeHtmlCanvas(tlText)}</div>` : ""}
    </div>`;
    return { html, consumed };
  }

  const _scriptReaderCache = new Map();
  function renderDramaScriptReaderParts(mdText) {
    const raw = String(mdText || "").replace(/\r\n/g, "\n").trim();
    if (!raw) {
      return {
        tabsHtml: "",
        sceneCount: 0,
        html: `<div class="sr-wrap"><div style="color:var(--muted);text-align:center;padding:30px;">暂无剧本内容</div></div>`,
      };
    }
    const cacheKey = `${WIZARD_STATE.scriptFontScale || 1.15}|${WIZARD_STATE.scriptTab || "story"}|${raw}`;
    if (_scriptReaderCache.has(cacheKey)) {
      return _scriptReaderCache.get(cacheKey);
    }
    const _res = _renderDramaScriptReaderPartsUncached(raw);
    if (_scriptReaderCache.size >= 6) {
      const firstKey = _scriptReaderCache.keys().next().value;
      _scriptReaderCache.delete(firstKey);
    }
    _scriptReaderCache.set(cacheKey, _res);
    return _res;
  }

  function _renderDramaScriptReaderPartsUncached(raw) {
    const rawBlocks = raw.split(/\n\s*---+\s*\n/);
    const headerParts = [];
    const metaParts = [];
    const storyParts = [];
    let sceneCount = 0;

    const isSceneHeaderLine = (ln) => {
      const t = String(ln || "").trim();
      return (/^\*\*第.+场/.test(t) && t.endsWith("**")) || /^#{1,3}\s+(?:[一二三四五六七八九十]+、\s*)?第.+场/.test(t);
    };

    // 若一个 --- 分隔块内包含多个场次标题（例如没有在每场之间写 ---），按场次标题拆分为独立块
    const blocks = [];
    for (const rb of rawBlocks) {
      const subLines = rb.split("\n");
      let cur = [];
      for (const ln of subLines) {
        if (isSceneHeaderLine(ln) && cur.some((x) => x.trim())) {
          blocks.push(cur.join("\n"));
          cur = [ln];
        } else {
          cur.push(ln);
        }
      }
      if (cur.some((x) => x.trim())) blocks.push(cur.join("\n"));
    }

    const renderNonSceneBlock = (blockText) => {
      const lines = blockText.split("\n");
      let i = 0;
      let out = [];
      let hookItems = [];
      const flushHooks = () => {
        if (!hookItems.length) return;
        out.push(`<div class="sr-hook-list">${hookItems.join("")}</div>`);
        hookItems = [];
      };

      while (i < lines.length) {
        const line = lines[i].trim();
        if (!line) {
          flushHooks();
          i++;
          continue;
        }
        if (line.startsWith("# ")) {
          flushHooks();
          out.push(`<h2 class="sr-title">${formatInlineDramaText(line.slice(2).trim())}</h2>`);
          i++;
          continue;
        }
        if (line.startsWith("## ")) {
          flushHooks();
          out.push(`<div class="sr-sec-title">${formatInlineDramaText(line.slice(3).trim())}</div>`);
          i++;
          continue;
        }
        if (line.startsWith("### ")) {
          flushHooks();
          out.push(`<div class="sr-sec-title">${formatInlineDramaText(line.slice(4).trim())}</div>`);
          i++;
          continue;
        }
        // 跳过纯分场容器标题（如 "## 3. 分场剧本" / "## 正文"）
        if (/^#{2,3}\s+(?:\d+\.\s*)?(?:分场剧本|正文分场|正文)\s*$/.test(line)) {
          flushHooks();
          i++;
          continue;
        }
        // 引用块（如 > 预算装得下... / > 快速导航...）
        if (line.startsWith(">")) {
          flushHooks();
          const qText = line.replace(/^>\s*/, "").trim();
          if (qText && !/^(\*\*)?快速导航/.test(qText)) {
            out.push(`<div class="sr-quote-bar">${formatInlineDramaText(qText)}</div>`);
          }
          i++;
          continue;
        }
        // 元信息整行带｜分割（兼容 "**A｜B**" 与 "**类型**：xxx ｜ **目标总时长**：xxx"）
        if (/^\*\*[^*]+｜[^*]+\*\*$/.test(line) || (line.includes("｜") && /^\*\*[^*]+\*\*[：:]/.test(line))) {
          flushHooks();
          const rawMeta = /^\*\*[^*]+｜[^*]+\*\*$/.test(line) ? line.slice(2, -2) : line;
          const pills = rawMeta.split("｜").map((p, idx) =>
            `<span class="sr-meta-pill ${idx >= 2 ? "is-muted" : ""}">${formatInlineDramaText(p.trim())}</span>`
          );
          out.push(`<div class="sr-meta-row">${pills.join("")}</div>`);
          i++;
          continue;
        }
        // Markdown 表格
        if (line.startsWith("|") && i + 1 < lines.length && /^\|[\s\-:|]+\|/.test(lines[i + 1].trim())) {
          flushHooks();
          const parseRow = (r) => r.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
          const headers = parseRow(line);
          i += 2;
          const rows = [];
          while (i < lines.length && lines[i].trim().startsWith("|")) {
            rows.push(parseRow(lines[i]));
            i++;
          }
          const th = headers.map((h) => `<th>${escapeHtmlCanvas(h)}</th>`).join("");
          const trs = rows
            .map((r) => `<tr>${r.map((c, idx) => `<td class="${idx >= 2 ? "is-sub" : ""}">${formatInlineDramaText(c)}</td>`).join("")}</tr>`)
            .join("");
          out.push(`<table class="sr-table"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table>`);
          continue;
        }
        // 贯穿物件 / 核心道具清单标题
        if (/^\*\*(?:贯穿全片的物件|核心道具清单|亮点与)/.test(line)) {
          flushHooks();
          out.push(`<div class="sr-prop-bar">${formatInlineDramaText(line)}</div>`);
          i++;
          continue;
        }
        // 有序列表项（如核心道具清单、亮点说明）
        const olM = line.match(/^(\d+)\.\s+(.*)$/);
        if (olM) {
          hookItems.push(`<div class="sr-hook-item"><span class="sr-hook-time">${escapeHtmlCanvas(olM[1])}</span><span>${formatInlineDramaText(olM[2].trim())}</span></div>`);
          i++;
          continue;
        }
        // 列表项（如开头 3 秒钩子）
        if (line.startsWith("- ")) {
          const item = line.slice(2).trim();
          const tm = item.match(/^\*\*(.+?)\*\*(?:（([^）]+)）)?[：:]\s*(.*)$/);
          if (tm) {
            const label = tm[1].trim();
            const sub = tm[2] ? `<span style="color:var(--muted);font-size:11.5px;">（${escapeHtmlCanvas(tm[2])}）</span>` : "";
            const content = tm[3].trim();
            if (/字幕/.test(label)) {
              const subM = content.match(/^\*([^*]+)\*(?:\s*[（(]\*([^*]+)\*[)）])?$/);
              if (subM) {
                hookItems.push(
                  `<div class="sr-dialogue" style="margin-top:4px;">
                    <div class="sr-dlg-speaker">💬 字幕${sub}</div>
                    <div class="sr-dlg-zh">${escapeHtmlCanvas(subM[1])}</div>
                    ${subM[2] ? `<div class="sr-dlg-tl">${escapeHtmlCanvas(subM[2])}</div>` : ""}
                  </div>`
                );
              } else {
                hookItems.push(`<div class="sr-hook-item"><span class="sr-hook-time">${escapeHtmlCanvas(label)}</span><span>${formatInlineDramaText(content)}</span></div>`);
              }
            } else {
              hookItems.push(`<div class="sr-hook-item"><span class="sr-hook-time">${escapeHtmlCanvas(label)}</span><span>${formatInlineDramaText(content)}</span></div>`);
            }
          } else {
            hookItems.push(`<div class="sr-hook-item"><span>•</span><span>${formatInlineDramaText(item)}</span></div>`);
          }
          i++;
          continue;
        }
        flushHooks();
        {
          const timeHtml = renderTimeLineHtml(line) || renderSubtitleHtml(line);
          if (timeHtml) {
            flushHooks();
            out.push(timeHtml);
            i++;
            continue;
          }
          const shotHtml = renderShotLineHtml(line, "•");
          if (shotHtml) {
            flushHooks();
            out.push(shotHtml);
            i++;
            continue;
          }
          const dlg = renderPlainDialogueHtml(lines, i);
          if (dlg) {
            flushHooks();
            out.push(dlg.html);
            i += 1 + dlg.consumed;
            continue;
          }
        }
        out.push(`<div>${formatInlineDramaText(line)}</div>`);
        i++;
      }
      flushHooks();
      return out.join("");
    };

    const renderSceneBlock = (blockText, sceneIdx = -1) => {
      const lines = blockText.split("\n");
      let i = 0;
      const body = [];
      let headHtml = "";
      let activeShotParts = null;
      let plainShotNo = 0;

      const pushToTarget = (htmlStr) => {
        if (activeShotParts) activeShotParts.push(htmlStr);
        else body.push(htmlStr);
      };
      const flushActiveShot = () => {
        if (!activeShotParts) return;
        body.push(`<div class="sr-shot-card">${activeShotParts.join("")}</div>`);
        activeShotParts = null;
      };

      const isCharFieldLine = (ln) => /^\s*[-*]?\s*(?:\*\*)?(?:表情|微动作|神态|语气)(?:\*\*)?\s*[：:]/.test(ln);
      const isShotHeaderLine = (ln) => /^#{3,4}\s*镜头\s*(\d+)\s*[｜|](.*)$/.test(ln);
      const isNoteLine = (ln) => /^\*\*(?:转场与)?剪辑备注\*\*[：:]?/.test(ln);
      const isStandaloneCharHead = (ln) => {
        const m = ln.match(/^\*\*([^*：:]+?)\*\*$/);
        if (!m) return null;
        const name = m[1].trim();
        if (name === "【完】" || name === "镜头" || name === "画面") return null;
        return name;
      };

      while (i < lines.length) {
        const line = lines[i].trim();
        if (!line) {
          i++;
          continue;
        }
        // 场次标题行：**第X场｜地点｜时间｜约 XX 秒** 或 ### 第X场｜...
        if (!headHtml && isSceneHeaderLine(line)) {
          const cleaned = line
            .replace(/^#{1,3}\s+/, "")
            .replace(/^\*\*|\*\*$/g, "")
            .replace(/^[一二三四五六七八九十]+、\s*/, "");
          const parts = cleaned.split("｜").map((s) => s.trim());
          const sceneNo = parts[0] || "";
          const loc = parts.slice(1, parts.length > 2 ? -1 : parts.length).join(" · ");
          const dur = parts.length > 2 ? parts[parts.length - 1] : "";
          headHtml = `<div class="sr-scene-head">
            <div><span class="sr-scene-title">${escapeHtmlCanvas(sceneNo)}</span>${loc ? `<span class="sr-scene-loc">${escapeHtmlCanvas(loc)}</span>` : ""}</div>
            ${dur ? `<span class="sr-scene-dur">⏱ ${escapeHtmlCanvas(dur)}</span>` : ""}
          </div>`;
          i++;
          continue;
        }
        // 场内 Markdown 表格（如定稿里的「情绪总线表」「本场图片清单」，对齐初稿表格样式）
        if (line.startsWith("|")) {
          let sepIdx = i + 1;
          while (sepIdx < lines.length && !lines[sepIdx].trim()) sepIdx++;
          if (sepIdx < lines.length && /^\|[\s\-:|]+\|/.test(lines[sepIdx].trim())) {
            const parseRow = (r) => r.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
            const headers = parseRow(line);
            i = sepIdx + 1;
            const rows = [];
            while (i < lines.length) {
              const curRow = lines[i].trim();
              if (!curRow) {
                let peek = i + 1;
                while (peek < lines.length && !lines[peek].trim()) peek++;
                if (peek < lines.length && lines[peek].trim().startsWith("|")) {
                  i = peek;
                  continue;
                }
                break;
              }
              if (!curRow.startsWith("|")) break;
              rows.push(parseRow(curRow));
              i++;
            }
            const th = headers.map((h) => `<th>${escapeHtmlCanvas(h)}</th>`).join("");
            const trs = rows
              .map((r) => `<tr>${r.map((c, idx) => `<td class="${idx >= 2 ? "is-sub" : ""}">${formatInlineDramaText(c)}</td>`).join("")}</tr>`)
              .join("");
            pushToTarget(`<table class="sr-table"><thead><tr>${th}</tr></thead><tbody>${trs}</tbody></table>`);
            continue;
          }
        }
        // 生成版定稿分段卡片标题：### 生成段 1-1（时长：7 秒｜开头钩子） / #### 段 1-1
        const genSegM = line.match(/^#{2,4}\s*(?:生成段|段)\s*(\d+-\d+[a-z]?)(.*)$/i);
        if (genSegM) {
          flushActiveShot();
          const segNo = genSegM[1];
          const restRaw = (genSegM[2] || "").replace(/^[：:｜|\s]+/, "").trim();
          const durM = restRaw.match(/(\d+\s*(?:秒|s))/i);
          const durBadge = durM ? `<span class="sr-beat-tag is-main">${escapeHtmlCanvas(durM[1].replace(/\s+/g, ""))}</span>` : "";
          const cleanRest = restRaw.replace(/^[（(]\s*|\s*[）)]$/g, "").trim();
          activeShotParts = [
            `<div class="sr-shot-head">
              <div class="sr-shot-head-left">
                <span class="sr-shot-num">段 ${escapeHtmlCanvas(segNo)}</span>
                ${cleanRest ? `<span class="sr-shot-title">${formatInlineDramaText(cleanRest)}</span>` : ""}
              </div>
              ${durBadge}
            </div>`
          ];
          i++;
          continue;
        }
        // 场内引用块（如 > **【蒙太奇】** ...）
        if (line.startsWith(">")) {
          flushActiveShot();
          const qText = line.replace(/^>\s*/, "").trim();
          if (qText) {
            body.push(`<div class="sr-montage-banner">${formatInlineDramaText(qText)}</div>`);
          }
          i++;
          continue;
        }
        // 剪辑备注 / 转场与剪辑备注（弱化展示，合并后续列表项）
        if (isNoteLine(line)) {
          flushActiveShot();
          const first = line.replace(/^\*\*(?:转场与)?剪辑备注\*\*[：:]?\s*/, "").trim();
          const noteLines = first ? [formatInlineDramaText(first)] : [];
          i++;
          while (i < lines.length && lines[i].trim().startsWith("- ")) {
            noteLines.push("• " + formatInlineDramaText(lines[i].trim().slice(2)));
            i++;
          }
          body.push(`<div class="sr-note-box"><span class="sr-note-label">✂️ 转场与剪辑备注</span>${noteLines.join("<br/>")}</div>`);
          continue;
        }
        // 结尾 **【完】** 标记
        if (line === "**【完】**") {
          flushActiveShot();
          body.push(`<div class="sr-end-mark">【完】</div>`);
          i++;
          continue;
        }
        // 新版 26.11.27 镜头卡片标题：#### 镜头 N｜短标题 `[主]`
        const shotM = line.match(/^#{3,4}\s*镜头\s*(\d+)\s*[｜|](.*)$/);
        if (shotM) {
          flushActiveShot();
          const shotNum = shotM[1];
          let restTitle = shotM[2].trim();
          let levelBadge = "";
          restTitle = restTitle.replace(/`?\[(主|次|过)\]`?/g, (_, kind) => {
            const cls = kind === "主" ? "is-main" : kind === "次" ? "is-sec" : "is-cut";
            const label = kind === "主" ? "主戏" : kind === "次" ? "次要" : "过场";
            levelBadge = `<span class="sr-beat-tag ${cls}">${label}</span>`;
            return "";
          }).trim();
          activeShotParts = [
            `<div class="sr-shot-head">
              <div class="sr-shot-head-left">
                <span class="sr-shot-num">镜头 ${escapeHtmlCanvas(shotNum)}</span>
                <span class="sr-shot-title">${formatInlineDramaText(restTitle)}</span>
              </div>
              ${levelBadge}
            </div>`
          ];
          i++;
          continue;
        }
        // 新版独立「镜头」构图行 / 「画面」动作行
        const camVisM = line.match(/^[-*]?\s*(?:\*\*)?(镜头|画面)(?:\*\*)?\s*[：:]\s*(.+)$/);
        if (camVisM) {
          const isCam = camVisM[1] === "镜头";
          const cls = isCam ? "is-cam" : "is-vis";
          const label = isCam ? "镜头" : "画面";
          pushToTarget(
            `<div class="sr-shot-meta ${cls}">
              <span class="sr-shot-meta-tag">${label}</span>
              <div class="sr-shot-meta-body">${formatInlineDramaText(camVisM[2].trim())}</div>
            </div>`
          );
          i++;
          continue;
        }
        // 新版按人物拆解块：**人物名** + 表情 / 微动作 / 神态 / 语气 + 可选中菲对照台词
        const charName = isStandaloneCharHead(line);
        if (charName) {
          let look = i + 1;
          while (look < lines.length && !lines[look].trim()) look++;
          if (look < lines.length && isCharFieldLine(lines[look].trim())) {
            const fields = [];
            let toneLabel = "";
            i = look;
            while (i < lines.length) {
              const cur = lines[i].trim();
              if (!cur) {
                i++;
                continue;
              }
              const fm = cur.match(/^[-*]?\s*(?:\*\*)?(表情|微动作|神态|语气)(?:\*\*)?\s*[：:]\s*(.+)$/);
              if (fm) {
                const fKey = fm[1];
                const fVal = fm[2].trim();
                if (fKey === "语气") toneLabel = fVal;
                const fCls = fKey === "表情" ? "is-expr" : fKey === "微动作" ? "is-micro" : fKey === "神态" ? "is-mood" : "is-tone";
                fields.push(
                  `<div class="sr-char-field">
                    <span class="sr-char-key ${fCls}">${fKey}</span>
                    <span class="sr-char-val">${formatInlineDramaText(fVal)}</span>
                  </div>`
                );
                i++;
                continue;
              }
              break;
            }
            // 检查人物表演字段后是否紧跟台词（中文 + 下一行菲语括号）
            const dlgBlocks = [];
            while (i < lines.length) {
              const cur = lines[i].trim();
              if (!cur) {
                i++;
                continue;
              }
              if (
                isShotHeaderLine(cur) ||
                isSceneHeaderLine(cur) ||
                isNoteLine(cur) ||
                isStandaloneCharHead(cur) ||
                cur === "**【完】**" ||
                cur.startsWith("#") ||
                cur.startsWith(">") ||
                cur.startsWith("- ") ||
                cur.startsWith("* ") ||
                /^[-*]?\s*(?:\*\*)?(镜头|画面)(?:\*\*)?\s*[：:]/.test(cur)
              ) {
                break;
              }
              const zhText = cur;
              let tlText = "";
              let nextIdx = i + 1;
              while (nextIdx < lines.length && !lines[nextIdx].trim() && nextIdx <= i + 2) nextIdx++;
              if (nextIdx < lines.length) {
                const nextL = lines[nextIdx].trim();
                const tlM = nextL.match(/^[（(]\*?(.+?)\*?[)）]$/);
                if (tlM && /[A-Za-z]/.test(tlM[1])) {
                  tlText = tlM[1].trim();
                  i = nextIdx;
                }
              }
              dlgBlocks.push(
                `<div class="sr-dialogue is-nested">
                  ${toneLabel ? `<div class="sr-dlg-speaker">💬 台词<span class="sr-dlg-tone">（${escapeHtmlCanvas(toneLabel)}）</span></div>` : ""}
                  <div class="sr-dlg-zh">${formatInlineDramaText(zhText)}</div>
                  ${tlText ? `<div class="sr-dlg-tl">${escapeHtmlCanvas(tlText)}</div>` : ""}
                </div>`
              );
              i++;
            }
            pushToTarget(
              `<div class="sr-char-card">
                <div class="sr-char-name">${escapeHtmlCanvas(charName)}</div>
                <div class="sr-char-fields">${fields.join("")}</div>
                ${dlgBlocks.join("")}
              </div>`
            );
            continue;
          }
        }
        // 蒙太奇块（旧格式兼容）
        if (/^【蒙太奇/.test(line)) {
          flushActiveShot();
          let tagHtml = `<span class="sr-beat-tag is-sec">次要</span>`;
          if (line.includes("[主]")) tagHtml = `<span class="sr-beat-tag is-main">主戏</span>`;
          else if (line.includes("[过]")) tagHtml = `<span class="sr-beat-tag is-cut">过场</span>`;
          const titleClean = line.replace(/`?\[(主|次|过)\]`?/g, "").trim();
          const items = [];
          i++;
          while (i < lines.length && lines[i].trim().startsWith("- ")) {
            items.push(`<div class="sr-montage-item">${formatInlineDramaText(lines[i].trim().slice(2))}</div>`);
            i++;
          }
          body.push(`<div class="sr-montage"><div class="sr-montage-head">${tagHtml}<span>${escapeHtmlCanvas(titleClean)}</span></div>${items.join("")}</div>`);
          continue;
        }
        // 带 [主]/[次]/[过] 标记的动作段落（旧格式兼容）
        const beatM = line.match(/^(?:[-*]\s+)?`?\[(主|次|过)\]`?\s*(.*)$/);
        if (beatM) {
          flushActiveShot();
          const kind = beatM[1];
          const cls = kind === "主" ? "is-main" : kind === "次" ? "is-sec" : "is-cut";
          const label = kind === "主" ? "主戏" : kind === "次" ? "次要" : "过场";
          let rest = beatM[2].trim();
          let cueHtml = "";
          rest = rest.replace(/(?:\*\*)?【([^】]+)】(?:\*\*)?\s*/g, (_, cue) => {
            cueHtml += `<span class="sr-cue-pill">${escapeHtmlCanvas(cue)}</span>`;
            return "";
          });
          body.push(`<div class="sr-beat ${cls === "is-cut" ? "is-cut" : ""}"><span class="sr-beat-tag ${cls}">${label}</span><div>${cueHtml}${formatInlineDramaText(rest)}</div></div>`);
          i++;
          continue;
        }
        // 生成版定稿 · 镜块行：- **镜 1（0.0s–2.0s｜...）**： 或 - **镜 1【长镜】（...）**：
        const genShotLineM = line.match(/^[-*]?\s*\*\*(镜\s*\d+(?:【[^】]+】)?)(?:[（(]([^）)]+)[）)])?\*\*[：:]?\s*(.*)$/);
        if (genShotLineM) {
          const shotTag = genShotLineM[1].trim();
          const shotMeta = (genShotLineM[2] || "").trim();
          const shotRest = (genShotLineM[3] || "").trim();
          pushToTarget(
            `<div class="sr-shot-meta is-cam">
              <span class="sr-shot-meta-tag">${escapeHtmlCanvas(shotTag)}</span>
              <div class="sr-shot-meta-body">${shotMeta ? `<strong>${formatInlineDramaText(shotMeta)}</strong>` : ""}${shotRest ? `${shotMeta ? "<br/>" : ""}${formatInlineDramaText(shotRest)}` : ""}</div>
            </div>`
          );
          i++;
          continue;
        }
        // 生成版定稿 · 剪辑切法行：- ✂ 切法：...
        const cutLineM = line.match(/^[-*]?\s*✂\s*切法[：:]\s*(.+)$/);
        if (cutLineM) {
          pushToTarget(`<div class="sr-note-box"><span class="sr-note-label">✂️ 切法</span>${formatInlineDramaText(cutLineM[1].trim())}</div>`);
          i++;
          continue;
        }
        // 生成版定稿 · 段内结构化字段：- **核心事件**：... / - **用图**：... / - **情绪曲线**：... 等（须在角色对白 dlgM 前拦截）
        const genFieldM = line.match(/^[-*]\s+\*\*(核心事件|用图|参考图与空间锁|起始状态|情绪曲线|声音|结尾状态|人声清单)\*\*[：:]\s*(.*)$/);
        if (genFieldM) {
          const fk = genFieldM[1].trim();
          const fv = genFieldM[2].trim();
          const isCamCls = fk === "用图" || fk === "参考图与空间锁" || fk === "情绪曲线" ? "is-cam" : "is-vis";
          pushToTarget(
            `<div class="sr-shot-meta ${isCamCls}">
              <span class="sr-shot-meta-tag">${escapeHtmlCanvas(fk)}</span>
              <div class="sr-shot-meta-body">${formatInlineDramaText(fv)}</div>
            </div>`
          );
          i++;
          continue;
        }
        // 角色对白行（旧格式兼容）：**角色名**（语气）：台词  + 下一行 （*Taglish*）
        const dlgM = line.match(/^(?:[-*]\s+)?\*\*([^*]+)\*\*(?:（([^）]+)）)?[：:]\s*(.+)$/);
        if (dlgM) {
          const speaker = dlgM[1].trim();
          const tone = dlgM[2] ? dlgM[2].trim() : "";
          const zhText = dlgM[3].trim();
          let tlText = "";
          let lookIdx = i + 1;
          while (lookIdx < lines.length && !lines[lookIdx].trim() && lookIdx <= i + 2) lookIdx++;
          if (lookIdx < lines.length) {
            const nextL = lines[lookIdx].trim();
            const tlM = nextL.match(/^[（(]\*?(.+?)\*?[)）]$/);
            if (tlM && /[A-Za-z]/.test(tlM[1])) {
              tlText = tlM[1].trim();
              i = lookIdx;
            }
          }
          pushToTarget(`<div class="sr-dialogue">
            <div class="sr-dlg-speaker">${escapeHtmlCanvas(speaker)}${tone ? `<span class="sr-dlg-tone">（${escapeHtmlCanvas(tone)}）</span>` : ""}</div>
            <div class="sr-dlg-zh">${formatInlineDramaText(zhText)}</div>
            ${tlText ? `<div class="sr-dlg-tl">${escapeHtmlCanvas(tlText)}</div>` : ""}
          </div>`);
          i++;
          continue;
        }
        // 场内有序设定项（如定稿里的 1. **场景设定**：... 5. **情绪总线表**：）
        const sceneOlM = line.match(/^(\d+)\.\s+(.*)$/);
        if (sceneOlM) {
          pushToTarget(
            `<div class="sr-hook-item" style="margin:4px 0;">
              <span class="sr-hook-time">${escapeHtmlCanvas(sceneOlM[1])}</span>
              <span>${formatInlineDramaText(sceneOlM[2].trim())}</span>
            </div>`
          );
          i++;
          continue;
        }
        // 场内通用 Markdown 子标题（剥离 ### 源码井号）
        const subHeadingM = line.match(/^#{2,4}\s+(.+)$/);
        if (subHeadingM) {
          pushToTarget(`<div class="sr-sec-title" style="margin-top:8px;">${formatInlineDramaText(subHeadingM[1].trim())}</div>`);
          i++;
          continue;
        }
        // 场内普通无序列表项（剥离 - / * 源码前缀）
        if (/^[-*]\s+/.test(line)) {
          const itemTxt = line.replace(/^[-*]\s+/, "").trim();
          pushToTarget(
            `<div class="sr-hook-item" style="margin:2px 0;">
              <span style="color:var(--muted);">•</span>
              <span>${formatInlineDramaText(itemTxt)}</span>
            </div>`
          );
          i++;
          continue;
        }
        // 26.12.10 初稿：【景别·运镜】开头的镜头行 → 编号 + 彩色景别标签的镜头块
        const plainShotHtml = renderShotLineHtml(line, ++plainShotNo);
        if (plainShotHtml) {
          pushToTarget(plainShotHtml);
          i++;
          continue;
        }
        plainShotNo -= 1;
        const timeOrSubHtml = renderTimeLineHtml(line) || renderSubtitleHtml(line);
        if (timeOrSubHtml) {
          pushToTarget(timeOrSubHtml);
          i++;
          continue;
        }
        const plainDlg = renderPlainDialogueHtml(lines, i);
        if (plainDlg) {
          pushToTarget(plainDlg.html);
          i += 1 + plainDlg.consumed;
          continue;
        }
        pushToTarget(`<div style="color:var(--text);font-size:calc(13.5px * var(--sr-scale));">${formatInlineDramaText(line)}</div>`);
        i++;
      }
      flushActiveShot();

      if (!headHtml) return renderNonSceneBlock(blockText);
      const clickAttr = sceneIdx >= 0 ? `data-scene-idx="${sceneIdx}" onclick="wizSelectStep3Scene(${sceneIdx}, this)"` : "";
      const clickCls = WIZARD_STATE.step === 3 && sceneIdx >= 0 ? "is-clickable" : "";
      return `<div class="sr-scene-card ${clickCls}" ${clickAttr}>${headHtml}${body.join("")}</div>`;
    };

    let seenScene = false;
    const hookParts = [];
    const pushMetaOrHook = (text) => {
      const txt = String(text || "").trim();
      if (!txt) return;
      const lines = txt.split("\n");
      const hookIdx = lines.findIndex((ln) => /^#{1,3}\s+.*(?:3\s*秒钩子|开头钩子|钩子)/.test(ln.trim()));
      if (hookIdx < 0) {
        metaParts.push(renderNonSceneBlock(txt));
        return;
      }
      const beforeHook = lines.slice(0, hookIdx).join("\n").trim();
      if (beforeHook) metaParts.push(renderNonSceneBlock(beforeHook));
      const afterLines = lines.slice(hookIdx);
      const nextSecRelIdx = afterLines.slice(1).findIndex((ln) => /^#{1,3}\s+/.test(ln.trim()));
      if (nextSecRelIdx >= 0) {
        const hookOnly = afterLines.slice(0, nextSecRelIdx + 1).join("\n").trim();
        const restAfterHook = afterLines.slice(nextSecRelIdx + 1).join("\n").trim();
        if (hookOnly) hookParts.push(renderNonSceneBlock(hookOnly));
        if (restAfterHook) metaParts.push(renderNonSceneBlock(restAfterHook));
      } else {
        hookParts.push(renderNonSceneBlock(afterLines.join("\n").trim()));
      }
    };

    for (const b of blocks) {
      const t = b.trim();
      if (!t) continue;
      const lines = t.split("\n");
      const firstLine = lines[0].trim();
      if (isSceneHeaderLine(firstLine)) {
        seenScene = true;
        storyParts.push(renderSceneBlock(t, sceneCount));
        sceneCount++;
      } else if (!seenScene) {
        // 如果同一 block 内混有剧名头和前置设定，把剧名+元信息拆到 headerParts，其余放 metaParts/hookParts
        const headLines = [];
        const restLines = [];
        let inHead = true;
        for (const ln of lines) {
          const lt = ln.trim();
          if (inHead && (!lt || lt.startsWith("# ") || /^\*\*[^*]+｜[^*]+\*\*$/.test(lt))) {
            if (lt) headLines.push(lt);
          } else {
            inHead = false;
            restLines.push(ln);
          }
        }
        if (headLines.length) headerParts.push(renderNonSceneBlock(headLines.join("\n")));
        const restText = restLines.join("\n").trim();
        if (restText) {
          // 检查 restText 里是否混入了没有 --- 分隔的场次
          const firstSceneIdx = restLines.findIndex((ln) => isSceneHeaderLine(ln));
          if (firstSceneIdx >= 0) {
            const before = restLines.slice(0, firstSceneIdx).join("\n").trim();
            const after = restLines.slice(firstSceneIdx).join("\n").trim();
            if (before) pushMetaOrHook(before);
            if (after) {
              seenScene = true;
              storyParts.push(renderSceneBlock(after, sceneCount));
              sceneCount++;
            }
          } else {
            pushMetaOrHook(restText);
          }
        }
      } else {
        storyParts.push(renderNonSceneBlock(t));
      }
    }
    if (hookParts.length) {
      storyParts.unshift(...hookParts);
    }

    const scaleAttr = `style="--sr-scale:${Number(WIZARD_STATE.scriptFontScale) || 1.15};"`;
    const activeTab = WIZARD_STATE.scriptTab === "meta" && metaParts.length ? "meta" : "story";
    const buildRailHtml = (sideCls) => {
      if (sceneCount < 2) return "";
      const dots = Array.from({ length: sceneCount }, (_, idx) => {
        const activeCls = idx === 0 ? "is-active" : "";
        return `<button type="button" class="sr-rail-dot ${activeCls}" data-rail-scene="${idx}" onclick="wizJumpToScriptScene(${idx}, this)" title="跳到第 ${idx + 1} 场"><i></i></button>`;
      }).join("");
      return `<div class="sr-rail ${sideCls}" style="display:${activeTab === "story" ? "flex" : "none"};">${dots}</div>`;
    };
    const railsHtml = `${buildRailHtml("is-left")}${buildRailHtml("is-right")}`;

    if (!storyParts.length) {
      return {
        tabsHtml: "",
        html: `<div class="sr-stage"><div class="sr-wrap" ${scaleAttr}>${metaParts.join("")}</div></div>`,
        sceneCount: 0,
      };
    }
    if (!metaParts.length) {
      return {
        tabsHtml: "",
        html: `<div class="sr-stage">${railsHtml}<div class="sr-wrap" ${scaleAttr} onscroll="wizSyncScriptRailOnScroll(this)">${storyParts.join("")}</div></div>`,
        sceneCount,
      };
    }
    const tabsHtml = `<div class="sr-tabs-inline">
      <button type="button" class="sr-tab-btn ${activeTab === "story" ? "active" : ""}" data-sr-tab="story" onclick="wizSwitchScriptTab('story')">📖 剧情正文（共 ${sceneCount} 场）</button>
      <button type="button" class="sr-tab-btn ${activeTab === "meta" ? "active" : ""}" data-sr-tab="meta" onclick="wizSwitchScriptTab('meta')">📋 人物与前置设定</button>
    </div>`;
    return {
      tabsHtml,
      sceneCount,
      html: `<div class="sr-stage">
        ${railsHtml}
        <div class="sr-wrap" ${scaleAttr} onscroll="wizSyncScriptRailOnScroll(this)">
          <div class="sr-tab-pane ${activeTab === "story" ? "" : "is-hidden"}" data-sr-pane="story">${storyParts.join("")}</div>
          <div class="sr-tab-pane ${activeTab === "meta" ? "" : "is-hidden"}" data-sr-pane="meta">${metaParts.join("")}</div>
        </div>
      </div>`,
    };
  }


  Object.assign(W, {
    renderDramaScriptReaderParts,
    renderScriptFontControlHtml,
    formatInlineDramaText,
    wizAdjustScriptFont,
    wizToggleDraftEdit,
    wizSwitchScriptTab,
    wizSetActiveRailDots,
    wizJumpToScriptScene,
    wizSyncScriptRailOnScroll,
    openDramaScriptModal,
    switchDramaScriptModalMode,
    openDramaScriptFile,
    closeDramaScriptModal,
  });

  window.wizAdjustScriptFont = wizAdjustScriptFont;
  window.wizToggleDraftEdit = wizToggleDraftEdit;
  window.wizSwitchScriptTab = wizSwitchScriptTab;
  window.wizJumpToScriptScene = wizJumpToScriptScene;
  window.wizSyncScriptRailOnScroll = wizSyncScriptRailOnScroll;
  window.openDramaScriptModal = openDramaScriptModal;
  window.switchDramaScriptModalMode = switchDramaScriptModalMode;
  window.openDramaScriptFile = openDramaScriptFile;
  window.closeDramaScriptModal = closeDramaScriptModal;
})();
