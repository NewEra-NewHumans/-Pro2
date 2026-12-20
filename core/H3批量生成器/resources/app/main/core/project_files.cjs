"use strict";

/**
 * 剧目与提示词文件模块（从 main.cjs 的 H3StudioRunnerEngine 拆出，行为不变）
 *
 * 负责：扫描剧目列表、打开剧目（前台/后台）、读图片与音频素材、把单段修改写回提示词文件、剧目完成度统计。
 * loadProject 始终作用在界面引擎上（见 main.cjs 的 CTX_GLOBAL_METHODS）；排队和选账号不在这里。
 */

const fs = require("node:fs");
const path = require("node:path");
const { swallow: __swallow } = require("./swallow.cjs");
const { isSameDramaFolderName } = require("./output_dir_match.cjs");
const { parseAudioSpec, resolveAssetFile, sliceWavFile, getAudioDurationSec, parsePromptFile, inspectSegmentPrompt, testSafeRel } = require("./prompt_and_audio.cjs");

function attachProjectFileMethods(proto, {
  AUDIO_EXTS,
  DEFAULT_WORKSPACE_PATHS,
  DRAMA_PROJECT_SUBDIRS,
  IMAGE_EXTS,
  SEG_CTX,
  WORKFLOW_ROOT_DIR,
  atomicWriteFileSync,
  ctxFileKey,
  detectDramaPackageFromPromptFile,
  newProjectCtx,
  smokeMode,
}) {
  class _Mixin {
  // [已独立拆分至 main/providers/browser_and_flow_sync.cjs 与 rh_web_seats.cjs]
  invalidateRootMdsCache() {
    this._rootMdsCache = null;
    this._extProjectsCache = null;
  }

  getRootMds(force = false) {
    const now = Date.now();
    const projRoot = (this.proMeta && this.proMeta.projectsRootDir) || DEFAULT_WORKSPACE_PATHS.projectsRootDir;
    const watchDir = this.settings.watchDir || "";
    const cacheKey = `${projRoot}|${watchDir}`;
    if (
      !force &&
      this._rootMdsCache &&
      this._rootMdsCache.key === cacheKey &&
      now - this._rootMdsCache.ts < 5000
    ) {
      return this._rootMdsCache.files;
    }

    const files = [];
    const seen = new Set();
    const collectFromDir = (dirPath) => {
      if (!dirPath || !fs.existsSync(dirPath)) return;
      try {
        const entries = fs.readdirSync(dirPath, { withFileTypes: true });
        for (const e of entries) {
          if (
            e.isFile() &&
            e.name.endsWith(".md") &&
            !["使用说明.md", "README.md"].includes(e.name) &&
            !e.name.includes("反馈")
          ) {
            const full = path.resolve(path.join(dirPath, e.name));
            const key = process.platform === "win32" ? full.toLowerCase() : full;
            if (seen.has(key)) continue;
            seen.add(key);
            const st = fs.statSync(full);
            files.push({ full, name: e.name, mtime: st.mtimeMs });
          }
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("project_files.cjs:collectFromDir", _swallowErr); }
    };

    // 1. 扫描商业级「一剧一工程」总空间下的每部剧/03_视频提示词
    if (projRoot && fs.existsSync(projRoot)) {
      try {
        for (const ent of fs.readdirSync(projRoot, { withFileTypes: true })) {
          if (!ent.isDirectory() || ent.name.startsWith("_") || ent.name.startsWith(".")) continue;
          const dramaDir = path.join(projRoot, ent.name);
          collectFromDir(path.join(dramaDir, DRAMA_PROJECT_SUBDIRS.prompts));
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("project_files.cjs:getRootMds", _swallowErr); }
    }

    // 2. 兼容扫描传统监听目录（watchDir / workspace_data/h3_prompts）
    collectFromDir(watchDir);
    files.sort((a, b) => a.mtime - b.mtime);
    this._rootMdsCache = { key: cacheKey, ts: now, files };
    return files;
  }

  initDefaultProject() {
    const mds = this.getRootMds();
    if (mds.length > 0) {
      this.loadProject(mds[mds.length - 1].full);
      return;
    }
    for (const r of this.settings.recent || []) {
      if (fs.existsSync(r)) {
        this.loadProject(r);
        return;
      }
    }
  }

  async resolveSegmentAudioPath(segName, audioSpec, customImageDir = null) {
    if (!audioSpec) return "";
    const parsed = parseAudioSpec(audioSpec);
    const audFile = parsed.file || parsed.fileName;
    const baseImgDir = customImageDir || this.imageDir;
    const fullPath = resolveAssetFile(baseImgDir, audFile);
    if (!fullPath || !fs.existsSync(fullPath)) {
      throw new Error(`找不到音频文件：${audFile}`);
    }
    if (parsed.startSec !== null && parsed.endSec !== null && parsed.endSec > parsed.startSec) {
      const ext = path.extname(fullPath).toLowerCase();
      if (ext === ".wav") {
        const sliceDir = path.join(this.imageDir || this.getRecDir(), "audio_slices");
        const safeSeg = String(segName).replace(/[^a-zA-Z0-9_-]/g, "_");
        const sliceName = `${safeSeg}_${parsed.startSec}s_${parsed.endSec}s.wav`;
        const slicePath = path.join(sliceDir, sliceName);
        if (!fs.existsSync(slicePath)) {
          sliceWavFile(fullPath, slicePath, parsed.startSec, parsed.endSec);
        }
        return slicePath;
      }
    }
    return fullPath;
  }

  getProjectMediaFiles() {
    const images = [];
    const audios = [];
    const scanDir = (dir, prefix = "") => {
      if (!dir || !fs.existsSync(dir)) return;
      try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const e of entries) {
          if (e.isDirectory()) {
            if (["zc", "audio_slices", "audio", "audios", "music"].includes(e.name.toLowerCase()) && !prefix) {
              scanDir(path.join(dir, e.name), `${e.name}/`);
            }
            continue;
          }
          if (!e.isFile()) continue;
          const ext = path.extname(e.name).toLowerCase();
          const relName = prefix ? `${prefix}${e.name}` : e.name;
          const full = path.join(dir, e.name);
          if (IMAGE_EXTS.has(ext)) {
            images.push({ name: relName, path: full });
          } else if (AUDIO_EXTS.has(ext)) {
            const dur = getAudioDurationSec(full);
            audios.push({ name: relName, path: full, durationSec: dur });
          }
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("project_files.cjs:scanDir", _swallowErr); }
    };
    scanDir(this.imageDir, "");
    return { imageDir: this.imageDir, images, audios };
  }

  invalidateProjectCompletionCache(filePath = "") {
    if (!this._projCompCache) return;
    if (!filePath) {
      this._projCompCache.clear();
      return;
    }
    this._projCompCache.delete(ctxFileKey(filePath));
  }

  saveSegmentPrompt(
    segName,
    newPrompt,
    newDuration,
    newImages = null,
    newAudio = null,
    newWorkflow = null,
    newChannel = null,
    onlyMeta = false,
    { dropSteps = false } = {}
  ) {
    if (!this.promptFile || !fs.existsSync(this.promptFile)) return false;
    const existingSegForDur = (this.segments || []).find((s) => s.name === segName);
    const effChForDur = String(
      (newChannel !== null && newChannel !== undefined ? newChannel : existingSegForDur && existingSegForDur.preferredChannel) || ""
    )
      .trim()
      .toLowerCase();
    const globalChForDur = this.parseDispatchChannels(this.proMeta.dispatchStrategy || "hybrid");
    const isDreaminaMaxDur = effChForDur === "dreamina" || (!effChForDur && Boolean(globalChForDur.dreamina));
    const isVidsDur = effChForDur === "vids" || (!effChForDur && Boolean(globalChForDur.vids) && !globalChForDur.web && !globalChForDur.api);
    // newDuration 传 null = 这次没改时长，原来几秒就还是几秒
    const keepDuration = newDuration === null || newDuration === undefined;
    const clampedDuration = keepDuration
      ? Number(existingSegForDur && existingSegForDur.duration) || 0
      : Math.min(isDreaminaMaxDur ? 30 : 15, Math.max(isDreaminaMaxDur ? 4 : isVidsDur ? 3 : 5, Math.round(Number(newDuration) || 10)));
    // 步数、像素、帧率、模型等其它参数行：保存时原样带回，不能因为改了提示词就悄悄丢掉
    const otherMetaRe = /^[\s>*\-•]*(?:画质档位|画质预设|档位|预设档位|Quality\s*Preset|Preset|Tier|步数|采样步数|总步数|Steps?|转换步数|精修步数|切换步数|Transition(?:\s*Step)?|低分比例|降采样|Lowres(?:\s*Scale)?|动态偏移|偏移|Shift|帧率|FPS|Frame\s*Rate|画质CRF|编码质量|CRF|分辨率|视频分辨率|Flow分辨率|像素|百万像素|Megapixels?|MP|Resolution|模型|Flow模型|视频模型|Model)\s*\*{0,2}\s*[:：]/i;
    const knownMetaRe = /^[\s>*\-•]*(?:时长|Duration|图片|参考图|Images?|Pictures?|音频|唱歌音频|参考音频|驱动音频|歌曲|Audio|工作流|配置|Workflow|跑片通道|指定通道|执行通道|算力通道|通道|Channel)\s*\*{0,2}\s*[:：]/i;
    const stepsMetaRe = /^[\s>*\-•]*(?:步数|采样步数|总步数|Steps?)\s*\*{0,2}\s*[:：]/i;
    const raw = fs.readFileSync(this.promptFile, "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    const lines = raw.split("\n");
    const out = [];
    let i = 0;
    let updated = false;
    const parseHeaderSegId = (ln) => {
      let m = String(ln || "").match(/^\s*#{2,3}\s+(?:段\s*|第\s*|Segment\s*)?([0-9A-Za-z_\-]+)/i);
      if (!m) m = String(ln || "").match(/^##\s+(.+)$/);
      return m ? m[1].replace(/\s*[（(].*?[)）]\s*$/, "").trim().replace(/[段:：]+$/, "") : "";
    };
    while (i < lines.length) {
      const rawSegHeader = parseHeaderSegId(lines[i]);
      if (rawSegHeader && rawSegHeader === segName) {
        out.push(lines[i]);
        i++;
        let picLine = "";
        let audioLine = "";
        let wfLine = "";
        let chLine = "";
        const otherMetaLines = [];
        let inMetaZone = true;
        while (i < lines.length && !parseHeaderSegId(lines[i])) {
          const mPics = lines[i].match(/^\s*[-*>]?\s*\*{0,2}\s*(?:图片|参考图|images?|pictures?)\s*\*{0,2}\s*[:：]\s*(.+)$/i);
          if (mPics && !picLine) picLine = `图片：${mPics[1].trim()}`;
          const mAud = lines[i].match(/^\s*[-*>]?\s*\*{0,2}\s*(?:音频|唱歌音频|参考音频|驱动音频|歌曲|audio)\s*\*{0,2}\s*[:：]\s*(.+)$/i);
          if (mAud && !audioLine) audioLine = `音频：${mAud[1].trim()}`;
          const mWf = lines[i].match(/^\s*[-*>]?\s*\*{0,2}\s*(?:工作流|配置|workflow)\s*\*{0,2}\s*[:：]\s*(.+)$/i);
          if (mWf && !wfLine) wfLine = `工作流：${mWf[1].trim()}`;
          const mCh = lines[i].match(/^\s*[-*>]?\s*\*{0,2}\s*(?:通道|执行通道|跑片通道|指定通道|算力通道|channel)\s*\*{0,2}\s*[:：]\s*(.+)$/i);
          if (mCh && !chLine) chLine = `通道：${mCh[1].trim()}`;
          if (inMetaZone) {
            if (otherMetaRe.test(lines[i])) {
              if (!(dropSteps && stepsMetaRe.test(lines[i]))) otherMetaLines.push(lines[i].trim());
            } else if (lines[i].trim() !== "" && !/^\s*---\s*$/.test(lines[i]) && !knownMetaRe.test(lines[i])) {
              inMetaZone = false; // 进入正文，正文里的同名字样不能当参数
            }
          }
          i++;
        }
        if (clampedDuration > 0) out.push(`时长：${clampedDuration}`);
        if (Array.isArray(newImages)) {
          const cleanImgs = newImages.map((x) => String(x || "").trim()).filter(Boolean);
          if (cleanImgs.length > 0) out.push(`图片：${cleanImgs.join(", ")}`);
        } else if (picLine) {
          out.push(picLine);
        }
        if (newAudio !== null && newAudio !== undefined) {
          const cleanAud = String(newAudio).trim();
          if (cleanAud) out.push(`音频：${cleanAud}`);
        } else if (audioLine) {
          out.push(audioLine);
        }
        if (newWorkflow !== null && newWorkflow !== undefined) {
          const cleanWf = String(newWorkflow).trim();
          if (cleanWf) out.push(`工作流：${cleanWf}`);
        } else if (wfLine) {
          out.push(wfLine);
        }
        if (newChannel !== null && newChannel !== undefined) {
          const cleanCh = String(newChannel).trim();
          if (cleanCh) out.push(`通道：${cleanCh}`);
        } else if (chLine) {
          out.push(chLine);
        }
        out.push(...otherMetaLines);
        out.push(newPrompt.trim());
        out.push("");
        updated = true;
        continue;
      }
      out.push(lines[i]);
      i++;
    }
    if (updated) {
      atomicWriteFileSync(this.promptFile, out.join("\r\n"), "utf8");
      this.loadProject(this.promptFile, onlyMeta, "ui-save", onlyMeta ? "" : segName);
      this.log(`已保存段 #${segName} 的配置与提示词 (${clampedDuration}s)`);
      if (!onlyMeta) {
        this.emitToast(`已保存段 #${segName} 的修改`, "success");
      }
    }
    return updated;
  }

  clearAllSegmentChannelOverrides() {
    if (!this.promptFile || !fs.existsSync(this.promptFile)) {
      return { cleared: 0 };
    }
    const raw = fs.readFileSync(this.promptFile, "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
    const lines = raw.split("\n");
    const out = [];
    const chLineRe = /^\s*[-*>]?\s*\*{0,2}\s*(?:跑片通道|指定通道|执行通道|算力通道|通道|Channel)\s*\*{0,2}\s*[:：]\s*(.+)$/i;
    const headerSegRe = /^\s*#{2,3}\s+(?:段\s*|第\s*|Segment\s*)?([0-9A-Za-z_\-]+)/i;
    let inMetaZone = true; // 文件头部或刚进入某段元数据区
    let cleared = 0;

    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      if (headerSegRe.test(ln) || /^##\s+.+$/.test(ln)) {
        inMetaZone = true;
        out.push(ln);
        continue;
      }
      if (inMetaZone && chLineRe.test(ln)) {
        cleared++;
        continue;
      }
      // 遇到非空且非元数据行（例如 subject_definitions: / summary: 等正文）即退出元数据区，绝不误删正文
      if (inMetaZone && ln.trim() !== "") {
        const isOtherMeta = /^\s*(?:#|[-*>]?\s*\*{0,2}\s*(?:图片文件夹|输出文件夹|自动跑|时长|图片|参考图|images?|音频|唱歌音频|参考音频|audio|工作流|配置|workflow|画质档位|画质预设|档位|预设档位|Quality\s*Preset|Preset|Tier|步数|采样步数|总步数|Steps?|转换步数|精修步数|切换步数|Transition|低分比例|降采样|Lowres|动态偏移|偏移|Shift|帧率|FPS|画质CRF|编码质量|CRF|像素|分辨率|Resolution|模型|Flow模型|视频模型|Model)\s*\*{0,2}\s*[:：])/i.test(ln);
        if (!isOtherMeta) {
          inMetaZone = false;
        }
      }
      out.push(ln);
    }

    if (cleared > 0) {
      atomicWriteFileSync(this.promptFile, out.join("\r\n"), "utf8");
      this.loadProject(this.promptFile, true, "ui-save");
      this.refreshQueuePredictedChannels();
      this.log(`🔓 已一键清除当前剧目 ${cleared} 处单段通道锁定，全部恢复跟随全局引擎`);
      this.emitToast(`已清除 ${cleared} 处单段通道锁定，全部恢复跟随全局引擎`, "success");
    } else {
      // 内存中若仍有残留 preferredChannel，也顺手同步清空
      let memCleared = 0;
      for (const s of this.segments || []) {
        if (s && s.preferredChannel) {
          s.preferredChannel = "";
          memCleared++;
        }
      }
      if (memCleared > 0) {
        this.refreshQueuePredictedChannels();
        this.emitState();
      }
      cleared = memCleared;
    }
    return { cleared };
  }

  _applyProjectHeader(p) {
    if (!p) return;
    // 分镜级参数已在 parsePromptFile 中赋给本剧各 seg；此处仅确保剧本引用的工作流配置项存在，严禁篡改全局默认工作流与参数
    if (p.workflow) {
      this._ensureWorkflowConfig(p.workflow);
    }
  }

  // [26.11.08.4] 在后台加载/重载一部剧，界面始终停在用户正在看的剧上（不切换、不闪）。
  // 自动模式下它的未跑段照常自动排队开跑，侧栏显示它的进度条。
  _loadProjectInBackground(filePath, triggerSource = "watch") {
    if (!this.promptFile) {
      // 还没打开任何剧：直接作为当前剧打开
      return this.loadProject(filePath, false, triggerSource);
    }
    const backCtx = this.view;
    const backFile = this.promptFile;
    const recentBefore = [...(this.settings.recent || [])];
    this._holdEmit = true;
    this._bgLoading = true;
    this._keepCtx = backCtx;
    let segs = [];
    try {
      segs = this.loadProject(filePath, ctxFileKey(filePath) === ctxFileKey(backFile) ? true : false, triggerSource);
    } finally {
      this.view = backCtx;
      this.ctxByFile.set(ctxFileKey(backFile), backCtx);
      this.settings.recent = recentBefore.includes(filePath) ? recentBefore : [backFile, filePath, ...recentBefore.filter((x) => x !== backFile && x !== filePath)].slice(0, 30);
      this._keepCtx = null;
      this._bgLoading = false;
      this._holdEmit = false;
    }
    try {
      this.saveSettings();
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("project_files.cjs:_loadProjectInBackground", _swallowErr); }
    this._emitHeldPending = false;
    this.emitState();
    return segs;
  }

  loadProject(targetPath, silent = false, triggerSource = "init", uiEditedSeg = "") {
    if (!targetPath || !fs.existsSync(targetPath)) {
      this.log(`找不到提示词文件：${targetPath}`);
      return [];
    }
    const fullPath = path.resolve(targetPath);
    let switching = Boolean(this.promptFile && ctxFileKey(fullPath) !== ctxFileKey(this.promptFile));

    let p;
    try {
      p = parsePromptFile(fullPath);
    } catch (err) {
      this.log(`解析提示词出错：${err.message}`);
      return [];
    }

    // [26.11.08] 切换剧目不再要求先停队列：正在跑的剧留在后台（它的任务带着自己的上下文继续跑），
    // 界面换成目标剧的上下文；如果目标剧本身就在后台跑，直接接回它那一份（进度实时可见）
    if (switching) {
      const oldCtx = this.view;
      if (!this._ctxBusy(oldCtx) && oldCtx !== this._keepCtx) this.ctxByFile.delete(ctxFileKey(oldCtx.promptFile));
      const existing = this.ctxByFile.get(ctxFileKey(fullPath));
      if (existing) {
        this.view = existing;
        switching = false; // 接回同一份上下文，按「重新加载」合并状态
      } else {
        this.view = newProjectCtx();
      }
    }
    this.ctxByFile.set(ctxFileKey(fullPath), this.view);

    this.promptFile = fullPath;
    this.projectAutoRun = Boolean(p.autoRun);
    this.fileMtime = fs.statSync(fullPath).mtimeMs;
    const parentDir = path.dirname(fullPath);
    const ttl = (p.title || path.basename(fullPath, path.extname(fullPath)))
      .replace(/_提示词$/i, "")
      .replace(/[\\/:*?"<>|]/g, "_")
      .trim();

    const finalPanelsBase = this.proMeta.finalPanelsDir || DEFAULT_WORKSPACE_PATHS.finalPanelsDir;
    const videoOutBase = this.proMeta.videoOutputDir || DEFAULT_WORKSPACE_PATHS.videoOutputDir;
    const dramaPkg = detectDramaPackageFromPromptFile(fullPath);

    if (p.imageDir && fs.existsSync(p.imageDir)) {
      this.imageDir = p.imageDir;
    } else if (dramaPkg && fs.existsSync(dramaPkg.imagesDir)) {
      this.imageDir = dramaPkg.imagesDir;
    } else {
      const panelCands = [
        path.join(finalPanelsBase, ttl),
        p.imageDir ? path.join(finalPanelsBase, path.basename(p.imageDir)) : "",
      ].filter(Boolean);
      const foundPanelDir = panelCands.find((d) => fs.existsSync(d));
      if (foundPanelDir) {
        this.imageDir = foundPanelDir;
      } else {
        this.imageDir = parentDir;
        if (p.imageDir && !silent) {
          this.log(`📂 外部提示词原图片目录 (${p.imageDir}) 不在本机，已自动匹配目录：${this.imageDir}`);
        }
      }
    }

    const defaultDramaVideoOut = dramaPkg ? dramaPkg.videosDir : path.join(videoOutBase, ttl);
    const normVideoBaseLower = path.resolve(videoOutBase).toLowerCase();
    const isCustomVideoOutSet =
      normVideoBaseLower !== path.resolve(DEFAULT_WORKSPACE_PATHS.videoOutputDir).toLowerCase();

    let normalizedPromptOutDir = "";
    if (p.outputDir) {
      let outDir = p.outputDir;
      if (p.imageDir) {
        const imgRoot = path.resolve(p.imageDir);
        const outRoot = path.resolve(outDir);
        if ((outRoot === imgRoot || outRoot.startsWith(imgRoot + path.sep)) && /[\\/]动画[\\/]/i.test(imgRoot)) {
          outDir = path.join(path.dirname(imgRoot), "完成", ttl);
        }
      }
      normalizedPromptOutDir = outDir;
    }

    if (
      normalizedPromptOutDir &&
      path.resolve(normalizedPromptOutDir).toLowerCase().startsWith(normVideoBaseLower + path.sep) &&
      (fs.existsSync(normalizedPromptOutDir) || fs.existsSync(path.dirname(path.dirname(normalizedPromptOutDir))))
    ) {
      // 提示词内的输出目录本就位于用户设定的总输出目录（如 D:\动画\<M>月份\<MMDD>\完成\<剧名>）下，直接精准采用
      this.outputDir = normalizedPromptOutDir;
    } else if (
      p.imageDir &&
      fs.existsSync(p.imageDir) &&
      path.resolve(p.imageDir).toLowerCase().startsWith(normVideoBaseLower + path.sep)
    ) {
      // 图片文件夹位于用户设定的总目录（如 D:\动画\<M>月份\<MMDD>\<生图文件夹>）下，按日期文件夹规范输出到同级 完成\<剧名>
      this.outputDir = path.join(path.dirname(path.resolve(p.imageDir)), "完成", ttl);
    } else if (isCustomVideoOutSet) {
      // 用户在设置或通过 AI 明确指定了自定义视频输出目录，写入该自定义目录下的剧名子文件夹
      this.outputDir = defaultDramaVideoOut;
    } else if (normalizedPromptOutDir) {
      const outParent = path.dirname(path.dirname(normalizedPromptOutDir));
      if (!fs.existsSync(normalizedPromptOutDir) && !fs.existsSync(outParent)) {
        this.outputDir = defaultDramaVideoOut;
      } else {
        this.outputDir = normalizedPromptOutDir;
      }
    } else if (p.imageDir && fs.existsSync(p.imageDir) && !path.resolve(p.imageDir).startsWith(path.resolve(WORKFLOW_ROOT_DIR))) {
      this.outputDir = path.join(path.dirname(p.imageDir), "完成", ttl);
    } else {
      this.outputDir = defaultDramaVideoOut;
    }

    // 构建多候选成片检索目录（同时兼容 workspace_data\视频片段\<剧名> 与 D:\动画\...\完成\<剧名>）
    const cands = [this.outputDir, defaultDramaVideoOut];
    if (p.outputDir && !cands.includes(p.outputDir)) cands.push(p.outputDir);
    if (p.imageDir) {
      cands.push(path.join(p.imageDir, "完成", ttl));
      cands.push(path.join(path.dirname(p.imageDir), "完成", ttl));
      cands.push(path.join(p.imageDir, "完成"));
      const dateDoneDir = path.join(path.dirname(p.imageDir), "完成");
      if (fs.existsSync(dateDoneDir)) {
        try {
          for (const sub of fs.readdirSync(dateDoneDir, { withFileTypes: true })) {
            if (sub.isDirectory() && isSameDramaFolderName(sub.name, ttl)) {
              cands.push(path.join(dateDoneDir, sub.name));
            }
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("project_files.cjs:loadProject", _swallowErr); }
      }
    }
    this.candidateOutputDirs = cands;

    // 若主输出目录尚无成片，而候选历史完成目录中已有成片 MP4，自动将主输出目录对齐到已有成片目录
    const hasMp4InDir = (d) => {
      try {
        return Boolean(d && fs.existsSync(d) && fs.readdirSync(d).some((f) => f.toLowerCase().endsWith(".mp4")));
      } catch {
        return false;
      }
    };
    if (!hasMp4InDir(this.outputDir)) {
      const existingMp4Dir = cands.find((d) => hasMp4InDir(d));
      if (existingMp4Dir) {
        this.outputDir = existingMp4Dir;
      }
    }

    this.projectTitle = p.title || path.basename(fullPath, path.extname(fullPath));

    // 确保剧本文件头或分镜段引用的所有工作流名称在 settings.configs 中存在，并同步头部级 AI 工作流设定
    // [26.11.08] 另一部剧还在跑时，头部参数先记在本剧上下文里，等本剧开跑（enqueue）时再套用
    const headerSpec = {
      workflow: p.workflow,
      qualityPreset: p.qualityPreset,
      megapixels: p.megapixels,
      steps: p.steps,
      transitionStep: p.transitionStep,
      lowresScale: p.lowresScale,
      shift: p.shift,
      frameRate: p.frameRate,
      crf: p.crf,
    };
    if (p.workflow) this._ensureWorkflowConfig(p.workflow);
    // [26.11.08.4] 每部剧记住自己的头部参数；后台加载 / 另一部剧在跑时先不套用，等这部剧真正开跑（enqueue）时再套用
    this.view.headerSpec = headerSpec;
    if (!this._bgLoading && !this._otherBusyCtx(this.view)) {
      this._applyProjectHeader(headerSpec);
      this._appliedHeaderCtx = this.view;
    }
    for (const s of p.segments) {
      if (s.workflow) this._ensureWorkflowConfig(s.workflow);
    }

    const oldMap = new Map(this.segments.map((s) => [s.name, s]));
    const reviewState = this.readReviewState();
    this.userPaused = Boolean(reviewState.userPaused);
    this.invalidateProjectCompletionCache(fullPath);
    const notes = {};
    for (const [k, v] of Object.entries(reviewState.notes || {})) {
      if (v && v.text) notes[k] = String(v.text).trim();
    }
    const prevNotesMap = reviewState.prevNotes || {};
    const stoppedSegsMap = reviewState.stoppedSegs || {};
    const approvedMap = reviewState.approved || {};
    let reviewStateMigrated = false;
    const fp = this.readFp();
    const fpAll = this.readFpAll();
    const inflight = this.readInflight();
    const coinLedger = this.readCoinLedger();
    const toResume = [];
    const autoChangedToQueue = [];

    const versionsMap = new Map();
    for (const s of p.segments) {
      const vers = this.getVersions(s.name);
      versionsMap.set(s.name, vers);
    }

    const newList = [];
    for (const s of p.segments) {
      const prev = oldMap.get(s.name);
      if (prev && this.isActive(prev)) {
        prev.duration = s.duration;
        prev.images = s.images;
        prev.audio = s.audio || "";
        prev.workflow = s.workflow || "";
        prev.qualityPreset = s.qualityPreset || "";
        prev.megapixels = s.megapixels !== undefined ? s.megapixels : "";
        prev.steps = s.steps !== undefined ? s.steps : "";
        prev.transitionStep = s.transitionStep !== undefined ? s.transitionStep : "";
        prev.lowresScale = s.lowresScale !== undefined ? s.lowresScale : "";
        prev.shift = s.shift !== undefined ? s.shift : "";
        prev.frameRate = s.frameRate !== undefined ? s.frameRate : "";
        prev.crf = s.crf !== undefined ? s.crf : "";
        prev.preferredChannel = s.preferredChannel || "";
        prev.flowModel = s.flowModel || "";
        prev.flowResolution = s.flowResolution || "";
        prev.prompt = s.prompt;
        prev.hash = s.hash;
        if (prev.status === "排队中") {
          prev._runningHash = s.hash;
        }
        prev.resolvedConfig = this.buildSegmentResolvedConfig(prev);
        prev.warnings = inspectSegmentPrompt(prev, this.imageDir);
        newList.push(prev);
        continue;
      }

      const versions = versionsMap.get(s.name) || [];
      const latestVer = versions.length > 0 ? versions[versions.length - 1] : null;
      const missingImg = s.images.filter(
        (img) => !testSafeRel(img) || (this.imageDir && !resolveAssetFile(this.imageDir, img))
      );

      // 如果该段存在旧版「有问题」备注，但硬盘上已经跑出了比备注记录更新的成片版本，自动褪去红色问题态并转入 prevNotes 待审
      const rawNoteObj = reviewState.notes && reviewState.notes[s.name];
      if (
        rawNoteObj &&
        rawNoteObj.text &&
        rawNoteObj.version &&
        latestVer &&
        latestVer.file !== rawNoteObj.version &&
        versions.some((v) => v.file === rawNoteObj.version)
      ) {
        prevNotesMap[s.name] = {
          text: String(rawNoteObj.text).trim(),
          version: rawNoteObj.version,
          time: rawNoteObj.time || "",
          rerunFile: latestVer.file,
        };
        delete reviewState.notes[s.name];
        delete approvedMap[s.name];
        delete notes[s.name];
        reviewStateMigrated = true;
      }

      let status = "未跑";
      let note = notes[s.name] || "";
      if (missingImg.length > 0 && !this.settings.demo) {
        status = "缺图";
        note = `缺图：${missingImg.join("、")}`;
      } else if (versions.length > 0) {
        status = "已完成";
        const histSet = fpAll && fpAll[s.name] instanceof Set ? fpAll[s.name] : null;
        const isPureMatch =
          !fp[s.name] ||
          fp[s.name] === s.hash ||
          fp[s.name] === s.hashCrlf ||
          Boolean(histSet && (histSet.has(s.hash) || histSet.has(s.hashCrlf)));
        const isLegacyMatch =
          (Boolean(fp[s.name]) &&
            (fp[s.name] === s.legacyHash || fp[s.name] === s.legacyHashCrlf)) ||
          Boolean(histSet && (histSet.has(s.legacyHash) || histSet.has(s.legacyHashCrlf)));
        const hashMatched = isPureMatch || isLegacyMatch;

        // 完片铁锁：若命中历史含参指纹（legacyHash），自动升级为纯内容指纹（s.hash），确保后续切换全局工作流/步数/通道时绝不误判为「有改动」
        if (isLegacyMatch && !isPureMatch && !this.settings.demo) {
          this.addFp(s.name, s.hash);
          fp[s.name] = s.hash;
        }

        if (uiEditedSeg && uiEditedSeg === s.name) {
          status = "有改动";
          autoChangedToQueue.push(s.name);
        } else if (!switching && prev && prev.hash !== s.hash) {
          // 当前会话中修改了提示词、时长、图片或音频
          status = "有改动";
          autoChangedToQueue.push(s.name);
        } else if (!hashMatched) {
          // 提示词纯内容哈希与已跑指纹不一致，准确识别为「有改动」
          status = "有改动";
          autoChangedToQueue.push(s.name);
        } else if (!this.settings.demo && !fp[s.name]) {
          // 仅当已有历史成片但从未记录过基线指纹时，才补写初始基线指纹
          this.addFp(s.name, s.hash);
          fp[s.name] = s.hash;
        }
      } else if (stoppedSegsMap[s.name] || (!switching && prev && prev.status === "已停止")) {
        status = "已停止";
      }

      const prevNoteItem = prevNotesMap[s.name];
      const prevNote = prevNoteItem && prevNoteItem.text ? String(prevNoteItem.text).trim() : "";
      const prevNoteVer = prevNoteItem && prevNoteItem.version ? String(prevNoteItem.version).trim() : "";
      const coinRec =
        (latestVer && latestVer.channel
          ? {
              consumeCoins: latestVer.consumeCoins || 0,
              taskCostTime: latestVer.taskCostTime || 0,
              channel: latestVer.channel,
              account: latestVer.account || "",
            }
          : null) ||
        coinLedger[s.name] ||
        (prev && prev.consumeCoins
          ? {
              consumeCoins: prev.consumeCoins,
              taskCostTime: prev.taskCostTime,
              channel: prev.channel || "api",
              account: prev.account || "",
            }
          : null);

      const seg = {
        name: s.name,
        duration: s.duration,
        images: s.images,
        audio: s.audio || "",
        workflow: s.workflow || "",
        qualityPreset: s.qualityPreset || "",
        megapixels: s.megapixels !== undefined ? s.megapixels : "",
        steps: s.steps !== undefined ? s.steps : "",
        transitionStep: s.transitionStep !== undefined ? s.transitionStep : "",
        lowresScale: s.lowresScale !== undefined ? s.lowresScale : "",
        shift: s.shift !== undefined ? s.shift : "",
        frameRate: s.frameRate !== undefined ? s.frameRate : "",
        crf: s.crf !== undefined ? s.crf : "",
        preferredChannel: s.preferredChannel || "",
        flowModel: s.flowModel || "",
        flowResolution: s.flowResolution || "",
        prompt: s.prompt,
        hash: s.hash,
        status,
        progress: status === "已完成" ? "100%" : "",
        progressNum: status === "已完成" ? 100 : 0,
        stageLabel: status === "已完成" ? "已完成" : status === "已停止" ? "已停止" : "待生成",
        elapsedSec: 0,
        consumeCoins: coinRec ? Number(coinRec.consumeCoins || 0) : 0,
        taskCostTime: coinRec ? Number(coinRec.taskCostTime || 0) : 0,
        channel: coinRec && coinRec.channel ? String(coinRec.channel) : coinRec && coinRec.consumeCoins ? "api" : "",
        account: coinRec && coinRec.account ? String(coinRec.account) : "",
        note,
        prevNote,
        prevNoteVer,
        approved: Boolean(approvedMap[s.name] && !note && status === "已完成"),
        versions,
        warnings: [],
      };
      seg.resolvedConfig = this.buildSegmentResolvedConfig(seg);
      seg.warnings = inspectSegmentPrompt(seg, this.imageDir);
      newList.push(seg);

      const inf = inflight[s.name];
      const isDreaminaInf = Boolean(inf && inf.channel === "dreamina" && Number(inf.pid) > 0);
      if (isDreaminaInf && !this.settings.demo) {
        toResume.push({ seg, inf });
      } else if (inf && inf.taskId && status !== "已完成" && !this.settings.demo) {
        toResume.push({ seg, inf });
      } else if (inf && status === "已完成") {
        this.removeInflightTask(s.name);
      }
    }

    this.segments = newList;
    if (reviewStateMigrated && !this.settings.demo) {
      reviewState.prevNotes = prevNotesMap;
      reviewState.approved = approvedMap;
      this.saveReviewState(reviewState);
    }
    for (const sg of newList) SEG_CTX.set(sg, this.view);
    // 只清理本剧被删掉的排队段；后台其他剧的排队段原样保留
    this.queue = this.queue.filter((q) => this._segCtx(q) !== this.view || this.segments.includes(q));
    this.settings.recent = [
      fullPath,
      ...(this.settings.recent || []).filter((x) => x !== fullPath),
    ].slice(0, 10);
    this.saveSettings();

    const doneCnt = this.segments.filter((x) => x.status === "已完成").length;
    if (!silent) {
      this.log(`已加载《${this.projectTitle}》：共 ${this.segments.length} 段，已完成 ${doneCnt} 段`);
    }
    this.emitState();

    // [26.11.07.2] 守门员：后台跑 core/h3_compiler.py check-h3，结果以徽章显示在每段上（不拦截提交）
    this.runGuardrailCheckAsync(fullPath);

    // 异步从运行日志补齐历史已完成分镜的 RH 币消耗与耗时账单（绑定本剧上下文，切剧也不会写错剧）
    const viewEng = this._ctxEngine(this.view);
    viewEng.syncCoinLedgerFromLogAsync().catch((_swallowErr) => typeof __swallow === "function" && __swallow("project_files.cjs:loadProject", _swallowErr));

    for (const item of toResume) {
      viewEng._startResumeInflight(item.seg, item.inf);
    }

    // 自动模式下：新追加的「未跑」分镜（以及热重载时专门修改的 1~2 个单段）自动加入并发制作队列开跑
    // [防自启锁] 若用户对本剧点过「停止排队/立即停止」(userPaused=true) 或当前只是界面手改保存单段(ui-save)，绝不私自自动入队！
    if (
      !smokeMode &&
      !this.settings.demo &&
      this.settings.mode === "自动" &&
      this.projectAutoRun &&
      !this.view.userPaused &&
      triggerSource !== "ui-save"
    ) {
      const resumedNames = new Set(toResume.map((x) => x.seg.name));
      for (const seg of this.segments) {
        if (resumedNames.has(seg.name)) continue;
        if (seg.status === "未跑" && !stoppedSegsMap[seg.name]) {
          this.enqueue(seg.name, "（自动监听入队）", { quiet: true });
        }
      }
    }

    return this.segments;
  }

  _getProjectCompletionSummary(mdFullPath) {
    if (!mdFullPath) return { totalSegs: 0, doneSegs: 0, isCompleted: false };
    const k = ctxFileKey(mdFullPath);

    // 1) 当前打开的剧目或后台仍在内存中的剧目：直接用内存实时状态，0 磁盘开销且兼容沙盒演示模式
    let liveCtx = null;
    if (this.view && this.view.promptFile && ctxFileKey(this.view.promptFile) === k) {
      liveCtx = this.view;
    } else if (this.ctxByFile && this.ctxByFile.has(k)) {
      liveCtx = this.ctxByFile.get(k);
    }
    if (liveCtx && Array.isArray(liveCtx.segments) && liveCtx.segments.length > 0) {
      const totalSegs = liveCtx.segments.length;
      const doneSegs = liveCtx.segments.filter(
        (s) => s.status === "已完成" || (!this.settings.demo && Array.isArray(s.versions) && s.versions.length > 0)
      ).length;
      return { totalSegs, doneSegs, isCompleted: totalSegs > 0 && doneSegs >= totalSegs };
    }
    if (this.settings.demo && this._demoCompMemory && this._demoCompMemory.has(k)) {
      return this._demoCompMemory.get(k);
    }

    // 2) 未打开剧目：带 mtime + 30s 节流缓存扫描提示词段数与成片 MP4（避免跑片时每 4 秒同步扫全盘）
    if (!this._projCompCache) this._projCompCache = new Map();
    const now = Date.now();
    const cached = this._projCompCache.get(k);
    if (cached && now - cached.checkedAt < 30000) {
      return { totalSegs: cached.totalSegs, doneSegs: cached.doneSegs, isCompleted: cached.isCompleted };
    }

    try {
      if (!fs.existsSync(mdFullPath)) {
        return { totalSegs: 0, doneSegs: 0, isCompleted: false };
      }
      const mdStat = fs.statSync(mdFullPath);
      if (cached && cached.mdMtime === mdStat.mtimeMs && Array.isArray(cached.candDirs)) {
        let dirChanged = false;
        for (const item of cached.candDirs) {
          let curMtime = 0;
          try {
            if (fs.existsSync(item.dir)) curMtime = fs.statSync(item.dir).mtimeMs;
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("project_files.cjs:_getProjectCompletionSummary", _swallowErr); }
          if (curMtime !== item.mtime) {
            dirChanged = true;
            break;
          }
        }
        if (!dirChanged) {
          cached.checkedAt = now;
          return { totalSegs: cached.totalSegs, doneSegs: cached.doneSegs, isCompleted: cached.isCompleted };
        }
      }

      const p = parsePromptFile(mdFullPath);
      const segNames = [];
      const seenNames = new Set();
      for (const s of p.segments || []) {
        if (s && s.name && !seenNames.has(s.name)) {
          seenNames.add(s.name);
          segNames.push(s.name);
        }
      }
      const totalSegs = segNames.length;
      if (totalSegs === 0) {
        const emptyRes = { mdMtime: mdStat.mtimeMs, candDirs: [], checkedAt: now, totalSegs: 0, doneSegs: 0, isCompleted: false };
        this._projCompCache.set(k, emptyRes);
        return { totalSegs: 0, doneSegs: 0, isCompleted: false };
      }

      const ttl = p.title || path.basename(mdFullPath, path.extname(mdFullPath)).replace(/_提示词$/i, "");
      const videoOutBase = this.proMeta.videoOutputDir || DEFAULT_WORKSPACE_PATHS.videoOutputDir;
      const defaultDramaVideoOut = path.join(videoOutBase, ttl);
      const rawCands = [defaultDramaVideoOut];
      if (p.outputDir) rawCands.unshift(p.outputDir);
      if (p.imageDir) {
        rawCands.push(path.join(path.dirname(p.imageDir), "完成", ttl));
        rawCands.push(path.join(p.imageDir, "完成", ttl));
        rawCands.push(path.join(p.imageDir, "完成"));
      }
      const uniqDirs = [...new Set(rawCands.filter(Boolean).map((d) => path.resolve(d)))];
      const candDirs = [];
      const mp4LowerSet = new Set();
      const mp4List = [];

      for (const d of uniqDirs) {
        let dirMtime = 0;
        try {
          if (fs.existsSync(d)) {
            const st = fs.statSync(d);
            if (st.isDirectory()) {
              dirMtime = st.mtimeMs;
              for (const fn of fs.readdirSync(d)) {
                if (fn.toLowerCase().endsWith(".mp4")) {
                  const low = fn.toLowerCase();
                  if (!mp4LowerSet.has(low)) {
                    mp4LowerSet.add(low);
                    mp4List.push(low);
                  }
                }
              }
            }
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("project_files.cjs:_getProjectCompletionSummary", _swallowErr); }
        candDirs.push({ dir: d, mtime: dirMtime });
      }

      let doneSegs = 0;
      if (mp4List.length > 0) {
        for (const name of segNames) {
          const lowBase = `${name.toLowerCase()}.mp4`;
          if (mp4LowerSet.has(lowBase)) {
            doneSegs++;
            continue;
          }
          const esc = name.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const re = new RegExp(`^${esc}-\\d+\\.mp4$`);
          if (mp4List.some((fn) => re.test(fn))) {
            doneSegs++;
          }
        }
      }

      const isCompleted = totalSegs > 0 && doneSegs >= totalSegs;
      this._projCompCache.set(k, {
        mdMtime: mdStat.mtimeMs,
        candDirs,
        checkedAt: now,
        totalSegs,
        doneSegs,
        isCompleted,
      });
      return { totalSegs, doneSegs, isCompleted };
    } catch {
      return { totalSegs: 0, doneSegs: 0, isCompleted: false };
    }
  }
  }
  for (const key of Object.getOwnPropertyNames(_Mixin.prototype)) {
    if (key !== "constructor") proto[key] = _Mixin.prototype[key];
  }
}

module.exports = { attachProjectFileMethods };
