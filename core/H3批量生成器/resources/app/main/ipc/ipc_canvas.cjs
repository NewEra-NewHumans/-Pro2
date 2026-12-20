"use strict";
const { swallow: __swallow } = require("../core/swallow.cjs");

const fs = require("node:fs");
const path = require("node:path");

/**
 * 原子写入 JSON，防止断电或高频保存导致画布工程文件损坏（C-02 铁律）
 */
function writeJsonAtomic(filePath, obj) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  const payload = JSON.stringify(obj, null, 2);
  fs.writeFileSync(tmpPath, payload, "utf8");
  fs.renameSync(tmpPath, filePath);
}

function sanitizeGraphId(rawId) {
  const cleaned = String(rawId || "default_canvas")
    .trim()
    .replace(/[^\w\u4e00-\u9fa5-]/g, "_")
    .slice(0, 80);
  return cleaned || "default_canvas";
}

/**
 * 自由创作台 · 无限画布基础 IPC 与防休眠模块
 */
function registerCanvasIpc(deps) {
  const {
    handle,
    dialog,
    shell,
    WORKFLOW_ROOT_DIR,
    getMainWindow,
    powerSaveBlocker,
    isElectronRuntime,
  } = deps;

  const WS_ROOT = path.join(WORKFLOW_ROOT_DIR, "workspace_data");
  const CANVAS_PROJECTS_DIR = path.join(WS_ROOT, "canvas_projects");
  const CANVAS_SKILLS_DIR = path.join(WS_ROOT, "canvas_skills");

  for (const dir of [CANVAS_PROJECTS_DIR, CANVAS_SKILLS_DIR]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // ==================== 防休眠引用计数管理 (powerSaveBlocker) ====================
  const powerSaveReasons = new Set();
  let activePowerSaveId = null;

  function syncPowerSaveBlocker() {
    if (!isElectronRuntime || !powerSaveBlocker) return false;
    try {
      if (powerSaveReasons.size > 0) {
        if (activePowerSaveId === null || !powerSaveBlocker.isStarted(activePowerSaveId)) {
          activePowerSaveId = powerSaveBlocker.start("prevent-app-suspension");
        }
        return true;
      }
      if (activePowerSaveId !== null) {
        if (powerSaveBlocker.isStarted(activePowerSaveId)) {
          powerSaveBlocker.stop(activePowerSaveId);
        }
        activePowerSaveId = null;
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_canvas.cjs:syncPowerSaveBlocker", _swallowErr); }
    return false;
  }

  function setPowerSaveReason(reason, active) {
    const key = String(reason || "canvas").trim() || "canvas";
    if (active) powerSaveReasons.add(key);
    else powerSaveReasons.delete(key);
    return syncPowerSaveBlocker();
  }

  handle("h3:setPowerSaveBlock", (active, reason = "canvas") => {
    const blocking = setPowerSaveReason(reason, Boolean(active));
    return {
      ok: true,
      blocking,
      reasons: Array.from(powerSaveReasons),
    };
  });

  // ==================== 画布工程原子 JSON 持久化 ====================
  handle("h3:canvasListGraphs", () => {
    fs.mkdirSync(CANVAS_PROJECTS_DIR, { recursive: true });
    const files = fs
      .readdirSync(CANVAS_PROJECTS_DIR)
      .filter((f) => f.endsWith(".json") && !f.endsWith(".tmp"))
      .map((f) => {
        const full = path.join(CANVAS_PROJECTS_DIR, f);
        let st;
        try {
          st = fs.statSync(full);
        } catch {
          return null;
        }
        const id = f.replace(/\.json$/i, "");
        let title = id;
        let nodeCount = 0;
        try {
          const parsed = JSON.parse(fs.readFileSync(full, "utf8").replace(/^\uFEFF/, ""));
          if (parsed && parsed.title) title = String(parsed.title);
          if (parsed && Array.isArray(parsed.nodes)) nodeCount = parsed.nodes.length;
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_canvas.cjs:registerCanvasIpc", _swallowErr); }
        return { id, title, nodeCount, path: full, mtimeMs: st.mtimeMs };
      })
      .filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    return { ok: true, projects: files, storage: "atomic_json" };
  });

  handle("h3:canvasLoadGraph", (id) => {
    const safeId = sanitizeGraphId(id);
    const fp = path.join(CANVAS_PROJECTS_DIR, `${safeId}.json`);
    if (!fs.existsSync(fp)) return { ok: false, error: "画布工程不存在" };
    try {
      const data = JSON.parse(fs.readFileSync(fp, "utf8").replace(/^\uFEFF/, ""));
      return { ok: true, graph: { ...data, id: safeId } };
    } catch (e) {
      return { ok: false, error: `读取画布工程失败: ${e.message}` };
    }
  });

  handle("h3:canvasSaveGraph", (graph = {}) => {
    const safeId = sanitizeGraphId(graph && graph.id);
    const fp = path.join(CANVAS_PROJECTS_DIR, `${safeId}.json`);
    const payload = {
      ...graph,
      id: safeId,
      title: String((graph && graph.title) || safeId).trim() || safeId,
      updatedAt: Date.now(),
    };
    writeJsonAtomic(fp, payload);
    return { ok: true, id: safeId, path: fp, updatedAt: payload.updatedAt };
  });

  handle("h3:canvasDeleteGraph", (id) => {
    const safeId = sanitizeGraphId(id);
    if (!safeId) return { ok: false, error: "无效工程 ID" };
    const fp = path.join(CANVAS_PROJECTS_DIR, `${safeId}.json`);
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
    return { ok: true, id: safeId };
  });

  // ==================== 技能文档管理（供画布剧本/提示词节点挂接） ====================
  handle("h3:canvasListSkills", () => {
    const skills = [];
    if (fs.existsSync(CANVAS_SKILLS_DIR)) {
      for (const f of fs.readdirSync(CANVAS_SKILLS_DIR)) {
        if (/\.(md|txt)$/i.test(f)) {
          skills.push({
            id: `custom:${f}`,
            name: f.replace(/\.(md|txt)$/i, ""),
            source: "我的技能文件夹",
            path: path.join(CANVAS_SKILLS_DIR, f),
          });
        }
      }
    }
    const builtinSkillsDir = path.join(WORKFLOW_ROOT_DIR, ".agents", "skills");
    if (fs.existsSync(builtinSkillsDir)) {
      for (const dirName of fs.readdirSync(builtinSkillsDir)) {
        const sub = path.join(builtinSkillsDir, dirName);
        try {
          if (!fs.statSync(sub).isDirectory()) continue;
        } catch {
          continue;
        }
        const skillMd = path.join(sub, "SKILL.md");
        if (fs.existsSync(skillMd)) {
          skills.push({
            id: `builtin:${dirName}`,
            name: `${dirName} (内置)`,
            source: "内置技能",
            path: skillMd,
          });
        }
      }
    }
    return { ok: true, skills, customDir: CANVAS_SKILLS_DIR };
  });

  handle("h3:canvasReadSkill", (skillPath) => {
    if (!skillPath || !fs.existsSync(skillPath)) {
      return { ok: false, error: "技能文件不存在" };
    }
    return {
      ok: true,
      path: skillPath,
      name: path.basename(skillPath),
      content: fs.readFileSync(skillPath, "utf8").replace(/^\uFEFF/, ""),
    };
  });

  handle("h3:canvasReadSkillsBatch", (skillPaths = []) => {
    const items = [];
    for (const sp of Array.isArray(skillPaths) ? skillPaths : []) {
      try {
        if (sp && fs.existsSync(sp)) {
          items.push({
            path: sp,
            name: `${path.basename(path.dirname(sp))}/${path.basename(sp)}`,
            content: fs.readFileSync(sp, "utf8").replace(/^\uFEFF/, ""),
          });
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_canvas.cjs:registerCanvasIpc", _swallowErr); }
    }
    return { ok: true, items };
  });

  handle("h3:canvasImportSkillFile", async (payload = {}) => {
    const win = typeof getMainWindow === "function" ? getMainWindow() : null;
    const res = await dialog.showOpenDialog(win, {
      title: "导入提示词 Skill 技能文件 (.md / .txt)",
      defaultPath: CANVAS_SKILLS_DIR,
      filters: [{ name: "Skill 文档", extensions: ["md", "txt"] }],
      properties: ["openFile", "multiSelections"],
    });
    if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
    const saveToFolder = payload.saveToFolder !== false;
    const imported = [];
    for (const fp of res.filePaths) {
      const content = fs.readFileSync(fp, "utf8").replace(/^\uFEFF/, "");
      let finalPath = fp;
      if (saveToFolder) {
        const dest = path.join(CANVAS_SKILLS_DIR, path.basename(fp));
        if (path.resolve(fp) !== path.resolve(dest)) {
          fs.copyFileSync(fp, dest);
        }
        finalPath = dest;
      }
      imported.push({
        name: path.basename(finalPath, path.extname(finalPath)),
        path: finalPath,
        content,
      });
    }
    return { ok: true, imported };
  });

  handle("h3:canvasOpenSkillsDir", () => {
    shell.openPath(CANVAS_SKILLS_DIR);
    return { ok: true, dir: CANVAS_SKILLS_DIR };
  });

  // ==================== 媒体导入与节点产物导出 ====================
  handle("h3:canvasImportMedia", async (payload = {}) => {
    const kind = payload.kind === "audio" ? "audio" : "image";
    const win = typeof getMainWindow === "function" ? getMainWindow() : null;
    const filters =
      kind === "audio"
        ? [{ name: "音频文件", extensions: ["mp3", "wav", "m4a", "aac", "ogg", "flac"] }]
        : [{ name: "图片文件", extensions: ["png", "jpg", "jpeg", "webp", "bmp"] }];
    const res = await dialog.showOpenDialog(win, {
      title: kind === "audio" ? "选择本地音频文件" : "选择本地图片文件",
      filters,
      properties: ["openFile", ...(payload.multi ? ["multiSelections"] : [])],
    });
    if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
    return { ok: true, filePaths: res.filePaths };
  });

  handle("h3:canvasDownloadAsset", async (payload = {}) => {
    const win = typeof getMainWindow === "function" ? getMainWindow() : null;
    const defaultName = String(payload.defaultName || "asset.txt");
    const res = await dialog.showSaveDialog(win, {
      title: "导出 / 下载节点产物",
      defaultPath: defaultName,
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    if (payload.filePath && fs.existsSync(payload.filePath)) {
      fs.copyFileSync(payload.filePath, res.filePath);
      return { ok: true, savedPath: res.filePath };
    }
    if (typeof payload.content === "string") {
      fs.writeFileSync(res.filePath, payload.content, "utf8");
      return { ok: true, savedPath: res.filePath };
    }
    return { ok: false, error: "没有可导出的文件或内容" };
  });

  return {
    setPowerSaveReason,
    getPowerSaveStatus: () => ({
      blocking: activePowerSaveId !== null,
      reasons: Array.from(powerSaveReasons),
    }),
    dispose: () => {
      powerSaveReasons.clear();
      syncPowerSaveBlocker();
    },
  };
}

module.exports = { registerCanvasIpc, writeJsonAtomic, sanitizeGraphId };
