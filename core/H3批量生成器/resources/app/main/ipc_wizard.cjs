"use strict";
const { swallow: __swallow } = require("./core/swallow.cjs");

const createWizardScanner = require("./wizard_scanner.cjs");

module.exports = function registerWizardIpc(deps) {
  const {
    handle,
    engine,
    fs,
    path,
    dialog,
    getMainWindow,
    WORKFLOW_ROOT_DIR,
    DEFAULT_WORKSPACE_PATHS,
    sanitizeDramaFolderName,
    ensureDramaProjectDirs,
    resolveDramaProjectDirs,
  } = deps;

  const scanner = createWizardScanner(deps);
  const invalidateCanvasCache = () => scanner.invalidateCache();

  handle("h3:getCanvasData", async (payload = {}) => scanner.getCanvasData(payload));

  handle("h3:createDramaProject", async (payload = {}) => {
    const rawTitle = String((payload && payload.title) || "").trim();
    const cleanTitle = sanitizeDramaFolderName(rawTitle);
    if (!cleanTitle) return { ok: false, error: "请输入有效的短剧名称" };
    const projectsRoot =
      (engine.proMeta && engine.proMeta.projectsRootDir) || DEFAULT_WORKSPACE_PATHS.projectsRootDir;
    const dirs = ensureDramaProjectDirs(projectsRoot, cleanTitle);
    invalidateCanvasCache();
    return { ok: true, title: cleanTitle, dirs };
  });

  handle("h3:saveWizardDraft", async (payload = {}) => {
    const cleanTitle = sanitizeDramaFolderName(String((payload && payload.title) || "").trim());
    const content = String((payload && payload.content) ?? "");
    if (!cleanTitle) return { ok: false, error: "未指定剧名" };
    const projectsRoot =
      (engine.proMeta && engine.proMeta.projectsRootDir) || DEFAULT_WORKSPACE_PATHS.projectsRootDir;
    const dirs = ensureDramaProjectDirs(projectsRoot, cleanTitle);
    let targetPath = String((payload && payload.filePath) || "").trim();
    if (!targetPath || !fs.existsSync(targetPath)) {
      targetPath = path.join(dirs.scripts, `${cleanTitle}_剧情版初稿.md`);
    }
    atomicWriteText(targetPath, content);
    invalidateCanvasCache();
    return { ok: true, filePath: targetPath };
  });

  handle("h3:importWizardFiles", async (payload = {}) => {
    const cleanTitle = sanitizeDramaFolderName(String((payload && payload.title) || "").trim());
    const rawKind = String((payload && payload.kind) || "script");
    const kind = rawKind === "images" || rawKind === "cropped" || rawKind === "finalImages" ? rawKind : "script";
    if (!cleanTitle) return { ok: false, error: "请先新建或选择一部短剧" };
    const projectsRoot =
      (engine.proMeta && engine.proMeta.projectsRootDir) || DEFAULT_WORKSPACE_PATHS.projectsRootDir;
    const dirs = ensureDramaProjectDirs(projectsRoot, cleanTitle);
    const finalSubDir = path.join(dirs.images, "定稿分镜");
    if (kind === "finalImages") {
      try { fs.mkdirSync(finalSubDir, { recursive: true }); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_wizard.cjs:registerWizardIpc", _swallowErr); }
    }
    const destDir = kind === "finalImages" ? finalSubDir : (kind === "images" || kind === "cropped") ? dirs.images : dirs.scripts;

    if (Array.isArray(payload && payload.croppedImages) && payload.croppedImages.length) {
      const saved = [];
      for (const item of payload.croppedImages) {
        const safeName = sanitizeDramaFolderName(path.basename(String((item && item.name) || "panel.png")));
        const dataUrl = String((item && item.dataUrl) || "");
        const b64M = dataUrl.match(/^data:image\/[a-zA-Z0-9+.-]+;base64,(.+)$/);
        if (!b64M) continue;
        const dest = path.join(dirs.images, safeName);
        atomicWriteBuffer(dest, Buffer.from(b64M[1], "base64"));
        saved.push(dest);
      }
      if (saved.length) invalidateCanvasCache();
      return { ok: saved.length > 0, copied: saved, destDir: dirs.images };
    }

    let filePaths = Array.isArray(payload && payload.filePaths)
      ? payload.filePaths.map((p) => String(p || "").trim()).filter(Boolean)
      : [];
    if (!filePaths.length && dialog) {
      const isImgPick = kind === "images" || kind === "finalImages";
      const dlgOpts = {
        title: kind === "finalImages" ? "选择定稿成品分镜图" : isImgPick ? "选择分镜图或角色参考图" : "选择已有剧本文件 (.md / .txt)",
        properties: isImgPick ? ["openFile", "multiSelections"] : ["openFile"],
        filters: isImgPick
          ? [{ name: "图片文件", extensions: ["png", "jpg", "jpeg", "webp"] }]
          : [{ name: "剧本文档", extensions: ["md", "txt"] }],
      };
      const win = typeof getMainWindow === "function" ? getMainWindow() : null;
      const res = win ? await dialog.showOpenDialog(win, dlgOpts) : await dialog.showOpenDialog(dlgOpts);
      if (res.canceled || !res.filePaths || !res.filePaths.length) return { ok: false, canceled: true };
      filePaths = res.filePaths;
    }
    const copied = [];
    for (const src of filePaths) {
      if (!fs.existsSync(src)) continue;
      let baseName = path.basename(src);
      if (kind === "script" && !/初稿|定稿/.test(baseName)) {
        baseName = `${cleanTitle}_剧情版初稿${path.extname(baseName) || ".md"}`;
      }
      const dest = path.join(destDir, baseName);
      fs.copyFileSync(src, dest);
      copied.push(dest);
    }
    if (copied.length) invalidateCanvasCache();
    return { ok: copied.length > 0, copied, destDir };
  });

  function formatFeedbackTs() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  }

  function atomicWriteText(filePath, content) {
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, content, "utf8");
    fs.renameSync(tmp, filePath);
  }

  function atomicWriteBuffer(filePath, buf) {
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, filePath);
  }

  function readFinalFeedbackState(dirs) {
    const jsonPath = path.join(dirs.root, ".final_feedback.json");
    const state = { selectedImages: [], excludedImages: [], addedImages: [], removedImages: [], sceneOverrides: {}, imageNotes: {}, updatedAt: "" };
    try {
      if (fs.existsSync(jsonPath)) {
        const parsed = JSON.parse(fs.readFileSync(jsonPath, "utf8").replace(/^\uFEFF/, ""));
        if (parsed && typeof parsed === "object") {
          state.selectedImages = Array.isArray(parsed.selectedImages) ? parsed.selectedImages : [];
          state.excludedImages = Array.isArray(parsed.excludedImages) ? parsed.excludedImages : [];
          state.addedImages = Array.isArray(parsed.addedImages) ? parsed.addedImages : [];
          state.removedImages = Array.isArray(parsed.removedImages) ? parsed.removedImages : [];
          state.sceneOverrides = (parsed.sceneOverrides && typeof parsed.sceneOverrides === "object") ? parsed.sceneOverrides : {};
          state.imageNotes = (parsed.imageNotes && typeof parsed.imageNotes === "object") ? parsed.imageNotes : {};
          state.updatedAt = String(parsed.updatedAt || "");
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_wizard.cjs:readFinalFeedbackState", _swallowErr); }
    return state;
  }

  function writeFinalFeedbackFiles(dirs, cleanTitle, state) {
    const jsonPath = path.join(dirs.root, ".final_feedback.json");
    const mdPath = path.join(dirs.root, "定稿反馈.md");
    const ts = formatFeedbackTs();
    state.updatedAt = ts;
    atomicWriteText(jsonPath, JSON.stringify(state, null, 2));

    const selected = Array.isArray(state.selectedImages) ? state.selectedImages : [];
    const excluded = Array.isArray(state.excludedImages) ? state.excludedImages : [];
    const added = Array.isArray(state.addedImages) ? state.addedImages : [];
    const removed = Array.isArray(state.removedImages) ? state.removedImages : [];
    const sceneEntries = Object.entries(state.sceneOverrides || {}).filter(
      ([, v]) => v && ((Array.isArray(v.selected) && v.selected.length) || (Array.isArray(v.added) && v.added.length) || (Array.isArray(v.removed) && v.removed.length))
    );
    const noteEntries = Object.entries(state.imageNotes || {});

    const lines = [
      `# 《${cleanTitle}》定稿反馈`,
      `> 项目目录：\`${dirs.root}\``,
      `> 更新时间：${ts}`,
      `> 隔离说明：本文件专用于【第③步 敲定定稿】（分镜选图增删 + 定稿图修改意见），与第②步「初稿图片反馈.md」、第④步「反馈.md」完全独立。`,
      "",
      "## 一、整部剧定稿分镜图选用清单（脚本同步）",
      "",
      `### ✅ 确认使用的图片（共 ${selected.length} 张，按顺序排列）`,
    ];
    if (selected.length) {
      selected.forEach((name, idx) => lines.push(`${idx + 1}. \`${name}\``));
    } else {
      lines.push("（暂无选用图片，或尚未同步定稿选图清单）");
    }
    lines.push("");
    lines.push(`### ❌ 移出/不用的图片（共 ${excluded.length} 张）`);
    if (excluded.length) {
      excluded.forEach((name) => lines.push(`- \`${name}\``));
    } else {
      lines.push("（无移出图片）");
    }
    if (added.length || removed.length) {
      lines.push("");
      lines.push("### 🔄 相对 AI 原选定的整剧变动");
      if (added.length) lines.push(`- **新增选用（${added.length} 张）**：${added.map((n) => `\`${n}\``).join("、")}`);
      if (removed.length) lines.push(`- **取消选用（${removed.length} 张）**：${removed.map((n) => `\`${n}\``).join("、")}`);
    }
    lines.push("");
    lines.push(`## 二、按场次微调分镜（共 ${sceneEntries.length} 场有调整）`);
    lines.push("");
    if (!sceneEntries.length) {
      lines.push("（暂无按场次单独增删记录；可在定稿界面点击左侧某一场次后，在右侧对图片点「＋加入 / －删除」）");
    } else {
      for (const [sceneKey, info] of sceneEntries) {
        const scSel = Array.isArray(info.selected) ? info.selected : [];
        const scAdd = Array.isArray(info.added) ? info.added : [];
        const scDel = Array.isArray(info.removed) ? info.removed : [];
        lines.push(`### ${sceneKey}`);
        if (scAdd.length) lines.push(`- **＋ 本场新增图片**：${scAdd.map((n) => `\`${n}\``).join("、")}`);
        if (scDel.length) lines.push(`- **－ 本场移出图片**：${scDel.map((n) => `\`${n}\``).join("、")}`);
        if (scSel.length) lines.push(`- **🎯 本场最终用图（${scSel.length} 张，按顺序）**：${scSel.map((n) => `\`${n}\``).join("、")}`);
        lines.push("");
      }
    }
    lines.push(`## 三、定稿图片修改意见（共 ${noteEntries.length} 张）`);
    lines.push("");
    if (!noteEntries.length) {
      lines.push("（当前无定稿图片修改意见）");
    } else {
      for (const [name, info] of noteEntries) {
        lines.push(`### ${name}`);
        lines.push("- **状态**：待修改");
        if (info.imagePath) lines.push(`- **文件位置**：\`${info.imagePath}\``);
        lines.push(`- **修改意见**：${info.note}`);
        lines.push(`- **更新时间**：${info.updatedAt || ts}`);
        lines.push("");
      }
    }
    atomicWriteText(mdPath, lines.join("\r\n"));
    return { jsonPath, mdPath, ts, noteCount: noteEntries.length };
  }

  handle("h3:saveImageFeedback", async (payload = {}) => {
    const cleanTitle = sanitizeDramaFolderName(String((payload && payload.title) || "").trim());
    const imageName = path.basename(String((payload && payload.imageName) || "").trim());
    const imagePath = String((payload && payload.imagePath) || "").trim();
    const note = String((payload && payload.note) || "").trim();
    const scope = String((payload && payload.scope) || "draft").trim();
    if (!cleanTitle || !imageName) return { ok: false, error: "缺少剧名或图片文件名" };

    const projectsRoot =
      (engine.proMeta && engine.proMeta.projectsRootDir) || DEFAULT_WORKSPACE_PATHS.projectsRootDir;
    const dirs = ensureDramaProjectDirs(projectsRoot, cleanTitle);
    const ts = formatFeedbackTs();

    const buildFeedbackKey = (baseDir, imgName, imgPath) => {
      if (imgPath && baseDir) {
        try {
          const rel = path.relative(baseDir, imgPath).replace(/\\/g, "/");
          if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) return rel;
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_wizard.cjs:buildFeedbackKey", _swallowErr); }
      }
      return imgName;
    };
    const normCmpPath = (p) => String(p || "").replace(/\\/g, "/").toLowerCase();

    if (scope === "final") {
      const state = readFinalFeedbackState(dirs);
      const fbKey = buildFeedbackKey(dirs.images, imageName, imagePath);
      if (note) {
        state.imageNotes[fbKey] = { note, imageName, imagePath, updatedAt: ts };
        if (fbKey !== imageName && state.imageNotes[imageName] && normCmpPath(state.imageNotes[imageName].imagePath) === normCmpPath(imagePath)) {
          delete state.imageNotes[imageName];
        }
      } else {
        delete state.imageNotes[fbKey];
        if (fbKey !== imageName && state.imageNotes[imageName] && (!state.imageNotes[imageName].imagePath || normCmpPath(state.imageNotes[imageName].imagePath) === normCmpPath(imagePath))) {
          delete state.imageNotes[imageName];
        }
      }
      const res = writeFinalFeedbackFiles(dirs, cleanTitle, state);
      invalidateCanvasCache();
      return { ok: true, scope: "final", feedbacks: state.imageNotes, finalFeedbackData: state, mdPath: res.mdPath, count: res.noteCount };
    }

    const jsonPath = path.join(dirs.images, ".draft_image_feedback.json");
    const legacyJsonPath = path.join(dirs.images, ".image_feedback.json");
    const mdPath = path.join(dirs.images, "初稿图片反馈.md");

    let map = {};
    try {
      const readPath = fs.existsSync(jsonPath) ? jsonPath : (fs.existsSync(legacyJsonPath) ? legacyJsonPath : "");
      if (readPath) {
        const parsed = JSON.parse(fs.readFileSync(readPath, "utf8").replace(/^\uFEFF/, ""));
        if (parsed && typeof parsed === "object") map = parsed;
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_wizard.cjs:registerWizardIpc", _swallowErr); }

    const fbKey = buildFeedbackKey(dirs.images, imageName, imagePath);
    if (note) {
      map[fbKey] = { note, imageName, imagePath, updatedAt: ts };
      if (fbKey !== imageName && map[imageName] && normCmpPath(map[imageName].imagePath) === normCmpPath(imagePath)) {
        delete map[imageName];
      }
    } else {
      delete map[fbKey];
      if (fbKey !== imageName && map[imageName] && (!map[imageName].imagePath || normCmpPath(map[imageName].imagePath) === normCmpPath(imagePath))) {
        delete map[imageName];
      }
    }

    atomicWriteText(jsonPath, JSON.stringify(map, null, 2));

    const entries = Object.entries(map);
    const lines = [
      `# 《${cleanTitle}》初稿图片反馈`,
      `> 图片目录：\`${dirs.images}\``,
      `> 待修改图片数：${entries.length} 张`,
      `> 隔离说明：本文件专用于【第②步 配图片】初稿修改意见，与第③步「定稿反馈.md」、第④步「反馈.md」完全独立。`,
      "",
    ];
    if (!entries.length) {
      lines.push("（当前无待修改初稿图片反馈）");
    } else {
      for (const [name, info] of entries) {
        lines.push(`## ${name}`);
        lines.push(`- **状态**：待修改`);
        if (info.imagePath) lines.push(`- **文件位置**：\`${info.imagePath}\``);
        lines.push(`- **修改意见**：${info.note}`);
        lines.push(`- **更新时间**：${info.updatedAt || ts}`);
        lines.push("");
      }
    }
    atomicWriteText(mdPath, lines.join("\r\n"));
    invalidateCanvasCache();

    return { ok: true, scope: "draft", feedbacks: map, mdPath, count: entries.length };
  });

  handle("h3:saveFinalFeedback", async (payload = {}) => {
    const cleanTitle = sanitizeDramaFolderName(String((payload && payload.title) || "").trim());
    if (!cleanTitle) return { ok: false, error: "缺少剧名" };

    const projectsRoot =
      (engine.proMeta && engine.proMeta.projectsRootDir) || DEFAULT_WORKSPACE_PATHS.projectsRootDir;
    const dirs = ensureDramaProjectDirs(projectsRoot, cleanTitle);
    const state = readFinalFeedbackState(dirs);

    const normalizeList = (arr) => {
      const seen = new Set();
      const out = [];
      for (const item of Array.isArray(arr) ? arr : []) {
        const name = path.basename(String(item || "").trim());
        if (name && !seen.has(name)) {
          seen.add(name);
          out.push(name);
        }
      }
      return out;
    };

    if (Array.isArray(payload.selectedImages)) state.selectedImages = normalizeList(payload.selectedImages);
    if (Array.isArray(payload.excludedImages)) state.excludedImages = normalizeList(payload.excludedImages);
    if (Array.isArray(payload.addedImages)) state.addedImages = normalizeList(payload.addedImages);
    if (Array.isArray(payload.removedImages)) state.removedImages = normalizeList(payload.removedImages);
    if (payload.sceneOverrides && typeof payload.sceneOverrides === "object") {
      const cleanScenes = {};
      for (const [k, v] of Object.entries(payload.sceneOverrides)) {
        const key = String(k || "").trim();
        if (!key || !v || typeof v !== "object") continue;
        cleanScenes[key] = {
          selected: normalizeList(v.selected),
          added: normalizeList(v.added),
          removed: normalizeList(v.removed),
        };
      }
      state.sceneOverrides = cleanScenes;
    }

    const res = writeFinalFeedbackFiles(dirs, cleanTitle, state);
    invalidateCanvasCache();
    return {
      ok: true,
      finalFeedbackData: state,
      mdPath: res.mdPath,
      selectedCount: state.selectedImages.length,
      excludedCount: state.excludedImages.length,
    };
  });

  handle("h3:readDramaScripts", async (payload = {}) => {
    const projectsRoot =
      (engine.proMeta && engine.proMeta.projectsRootDir) || DEFAULT_WORKSPACE_PATHS.projectsRootDir;
    const draftDir = (engine.proMeta && engine.proMeta.draftScriptsDir) || DEFAULT_WORKSPACE_PATHS.draftScriptsDir;
    const finalDir = (engine.proMeta && engine.proMeta.finalStoryboardDir) || DEFAULT_WORKSPACE_PATHS.finalStoryboardDir;
    const promptDir = (engine.settings && engine.settings.watchDir) || DEFAULT_WORKSPACE_PATHS.watchDir;
    const rawTitle = String((payload && payload.drama) || "").trim();
    const pubState = engine.getPublicState();
    const stripSuffix = (s) =>
      String(s || "")
        .replace(/\.md$/i, "")
        .replace(/(_完整定稿_剧情版与生成版|_剧情版初稿|_剧情版定稿|_生成版定稿|_定稿剧本|_初稿|_定稿|_提示词|_分镜图|_分镜)$/g, "")
        .trim();
    const targetTitle = stripSuffix(rawTitle || (pubState.projectPath ? path.basename(pubState.projectPath) : ""));
    if (!targetTitle) return { ok: false, error: "未指定剧名" };

    const findMatching = (dir, filterFn, allowAnyTitleInPkg = false) => {
      try {
        if (!dir || !fs.existsSync(dir)) return "";
        const files = fs.readdirSync(dir)
          .filter((f) => /\.md$/i.test(f) && !f.startsWith(".") && (allowAnyTitleInPkg || stripSuffix(f) === targetTitle) && (!filterFn || filterFn(f)))
          .map((f) => {
            const full = path.join(dir, f);
            return { full, mtimeMs: fs.statSync(full).mtimeMs || 0 };
          })
          .sort((a, b) => b.mtimeMs - a.mtimeMs);
        return files.length ? files[0].full : "";
      } catch {
        return "";
      }
    };

    const readFull = (fp) => {
      try {
        return fp && fs.existsSync(fp) ? fs.readFileSync(fp, "utf8").replace(/^\uFEFF/, "") : "";
      } catch {
        return "";
      }
    };

    const pkgDirs = resolveDramaProjectDirs ? resolveDramaProjectDirs(projectsRoot, targetTitle) : null;
    const pkgScriptsDir = pkgDirs && pkgDirs.scripts && fs.existsSync(pkgDirs.scripts) ? pkgDirs.scripts : "";
    const pkgPromptsDir = pkgDirs && pkgDirs.prompts && fs.existsSync(pkgDirs.prompts) ? pkgDirs.prompts : "";

    const draftPath =
      (pkgScriptsDir && findMatching(pkgScriptsDir, (f) => /初稿/i.test(f), true)) ||
      findMatching(draftDir);
    const storyFinalPath =
      (pkgScriptsDir && (findMatching(pkgScriptsDir, (f) => f.includes("剧情版") && !f.includes("初稿"), true) || findMatching(pkgScriptsDir, (f) => /定稿/i.test(f) && !f.includes("生成版"), true))) ||
      findMatching(finalDir, (f) => f.includes("剧情版")) ||
      findMatching(finalDir, (f) => !f.includes("生成版"));
    const genFinalPath =
      (pkgScriptsDir && findMatching(pkgScriptsDir, (f) => f.includes("生成版"), true)) ||
      findMatching(finalDir, (f) => f.includes("生成版"));
    const promptPath =
      (pkgPromptsDir && findMatching(pkgPromptsDir, (f) => !/反馈/i.test(f), true)) ||
      findMatching(promptDir);

    return {
      ok: true,
      title: targetTitle,
      draftPath,
      storyFinalPath,
      genFinalPath,
      promptPath,
      storyFinalText: readFull(storyFinalPath),
      genFinalText: readFull(genFinalPath),
      draftText: readFull(draftPath),
    };
  });

  // 从创作向导列表隐藏/恢复剧目（仅界面隐藏，绝不物理删除本地文件）
  const hiddenCfgPath = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", "wizard_hidden_dramas.json");
  const readHiddenList = () => {
    try {
      if (!fs.existsSync(hiddenCfgPath)) return [];
      const arr = JSON.parse(fs.readFileSync(hiddenCfgPath, "utf8").replace(/^\uFEFF/, ""));
      return Array.isArray(arr) ? arr.map((s) => String(s || "").trim()).filter(Boolean) : [];
    } catch {
      return [];
    }
  };
  const writeHiddenList = (list) => {
    fs.mkdirSync(path.dirname(hiddenCfgPath), { recursive: true });
    const tmp = `${hiddenCfgPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify([...new Set(list)], null, 2), "utf8");
    fs.renameSync(tmp, hiddenCfgPath);
  };

  // 26.11.17：给某部剧指定「成品分镜图片文件夹」，写回 workspace_data/剧目索引.json 的「图片文件夹」（手填字段，pipeline.py 会保留）
  handle("h3:setDramaImagesDir", async (payload = {}) => {
    const title = String((payload && payload.title) || "").trim();
    if (!title) return { ok: false, error: "缺少剧名" };
    let dir = String((payload && payload.dir) || "").trim();
    if (!dir) {
      const opts = {
        title: `选择《${title}》的成品分镜图片文件夹`,
        properties: ["openDirectory"],
      };
      const def = String((payload && payload.defaultPath) || "").trim();
      if (def && fs.existsSync(def)) opts.defaultPath = def;
      const picked = await dialog.showOpenDialog(opts);
      if (!picked || picked.canceled || !picked.filePaths || !picked.filePaths[0]) return { ok: false, canceled: true };
      dir = picked.filePaths[0];
    }
    try {
      if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return { ok: false, error: `文件夹不存在：${dir}` };
    } catch (e) {
      return { ok: false, error: `文件夹无法访问：${dir}` };
    }
    const idxPath = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "剧目索引.json");
    let raw = {};
    try {
      if (fs.existsSync(idxPath)) raw = JSON.parse(fs.readFileSync(idxPath, "utf8").replace(/^\uFEFF/, ""));
    } catch (e) {
      return { ok: false, error: `剧目索引.json 读取失败，未写入：${e.message}` };
    }
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "剧目索引.json 不是新版字典格式，未写入" };
    if (!raw["剧目"] || typeof raw["剧目"] !== "object" || Array.isArray(raw["剧目"])) raw["剧目"] = {};
    if (!raw["剧目"][title] || typeof raw["剧目"][title] !== "object") {
      raw["剧目"][title] = { "阶段": "定稿", "状态": "进行中", "图片文件夹": "", "备注": "" };
    }
    raw["剧目"][title]["图片文件夹"] = dir;
    try {
      atomicWriteText(idxPath, JSON.stringify(raw, null, 2).replace(/\n/g, "\r\n"));
    } catch (e) {
      return { ok: false, error: `剧目索引.json 写入失败：${e.message}` };
    }
    invalidateCanvasCache();
    return { ok: true, dir };
  });

  handle("h3:hideWizardDrama", async (payload = {}) => {
    const title = String(payload.title || "").trim();
    if (!title) return { ok: false, error: "缺少剧名" };
    const list = readHiddenList();
    if (!list.includes(title)) list.push(title);
    writeHiddenList(list);
    invalidateCanvasCache();
    return { ok: true, hiddenDramas: list };
  });

  handle("h3:restoreWizardDrama", async (payload = {}) => {
    const title = String(payload.title || "").trim();
    let list = readHiddenList();
    if (title === "__ALL__") {
      list = [];
    } else if (title) {
      list = list.filter((t) => t !== title);
    }
    writeHiddenList(list);
    invalidateCanvasCache();
    return { ok: true, hiddenDramas: list };
  });

};
