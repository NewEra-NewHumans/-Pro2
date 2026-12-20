"use strict";
const { swallow: __swallow } = require("./core/swallow.cjs");

const fs = require("fs");
const path = require("path");

const STATE_FILENAME = "project_state.json";
const SCHEMA_VERSION = 1;

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
  try {
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
    } finally {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("project_state.cjs:atomicWriteJson", _swallowErr); }
    }
  }
}

function nowIso() {
  return new Date().toISOString();
}

function cleanDramaTitle(raw) {
  return String(raw || "")
    .replace(/^\d{4}(?=\D)/, "")
    .replace(/_(提示词|生成版定稿|剧情版定稿|定稿|初稿)$/i, "")
    .trim();
}

function resolveProjectDir({ projectTitle = "", promptFile = "", projectsRoot = "" } = {}) {
  const pFile = String(promptFile || "").trim();
  if (pFile) {
    const parent = path.dirname(pFile);
    const parentBase = path.basename(parent);
    if (parentBase === "03_视频提示词" || parentBase === "01_剧本") {
      const projDir = path.dirname(parent);
      if (fs.existsSync(projDir)) return projDir;
    }
  }
  const root = String(projectsRoot || "").trim();
  if (!root || !fs.existsSync(root)) return "";

  const candidates = [];
  if (projectTitle) {
    candidates.push(String(projectTitle).trim());
    const cleaned = cleanDramaTitle(projectTitle);
    if (cleaned && cleaned !== projectTitle) candidates.push(cleaned);
  }
  if (pFile) {
    const stem = path.basename(pFile, path.extname(pFile));
    const cleanedStem = cleanDramaTitle(stem);
    if (cleanedStem) candidates.push(cleanedStem);
  }
  for (const name of candidates) {
    if (!name) continue;
    const direct = path.join(root, name);
    if (fs.existsSync(direct) && fs.statSync(direct).isDirectory()) return direct;
  }
  // 模糊匹配现有目录（去掉日期前缀）
  try {
    const entries = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".") && !e.name.startsWith("_"));
    for (const name of candidates) {
      const norm = cleanDramaTitle(name).toLowerCase();
      if (!norm) continue;
      const hit = entries.find((e) => cleanDramaTitle(e.name).toLowerCase() === norm);
      if (hit) return path.join(root, hit.name);
    }
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("project_state.cjs:resolveProjectDir", _swallowErr); }
  return "";
}

function readProjectState(projectDir) {
  if (!projectDir) return null;
  const fp = path.join(projectDir, STATE_FILENAME);
  if (!fs.existsSync(fp)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(fp, "utf8"));
    return raw && typeof raw === "object" ? raw : null;
  } catch {
    return null;
  }
}

function createEmptyState(dramaName, projectDir) {
  const ts = nowIso();
  return {
    schemaVersion: SCHEMA_VERSION,
    drama: dramaName || path.basename(projectDir || "") || "未命名剧目",
    stage: "draft",
    stageLabel: "初稿",
    createdAt: ts,
    updatedAt: ts,
    promptFile: "",
    summary: {
      totalSegments: 0,
      doneCount: 0,
      approvedCount: 0,
      reworkCount: 0,
      failedCount: 0,
      pendingCount: 0,
      totalVersions: 0,
      totalReworkEvents: 0,
      totalConsumeCoins: 0,
      totalCostSec: 0,
    },
    segments: {},
  };
}

function normalizeSegmentStatus(seg, isApproved, hasNote, verCount) {
  const raw = String((seg && seg.status) || "").trim();
  if (raw === "生成中" || raw === "上传图片" || raw === "上传音频" || raw === "提交中" || raw === "下载中" || raw === "running") {
    return "running";
  }
  if (raw === "排队中" || raw === "queued") return "queued";
  if (raw === "失败" || raw === "缺图" || raw === "error" || raw === "failed") return "failed";
  if (isApproved) return "approved";
  if (hasNote) return "rework";
  if (verCount > 0 || raw === "已完成" || raw === "done") return "review";
  return "pending";
}

function inferProjectStage(projectDir, state) {
  const s = state.summary || {};
  if (s.totalSegments > 0) {
    if (s.approvedCount >= s.totalSegments) return { stage: "done", stageLabel: "完成" };
    if (s.reworkCount > 0) return { stage: "rework", stageLabel: "改段" };
    if (s.doneCount >= s.totalSegments) return { stage: "review", stageLabel: "审片" };
    if (s.doneCount > 0 || s.failedCount > 0) return { stage: "rendering", stageLabel: "跑片" };
    return { stage: "prompts", stageLabel: "已出提示词" };
  }
  if (projectDir && fs.existsSync(projectDir)) {
    const pDir = path.join(projectDir, "03_视频提示词");
    if (fs.existsSync(pDir)) {
      try {
        if (fs.readdirSync(pDir).some((f) => f.endsWith("_提示词.md"))) {
          return { stage: "prompts", stageLabel: "已出提示词" };
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("project_state.cjs:inferProjectStage", _swallowErr); }
    }
    const sDir = path.join(projectDir, "01_剧本");
    if (fs.existsSync(sDir)) {
      try {
        const mds = fs.readdirSync(sDir).filter((f) => f.endsWith(".md") && !f.includes("反馈"));
        if (mds.some((f) => f.includes("生成版定稿") || f.includes("定稿"))) {
          return { stage: "final", stageLabel: "定稿" };
        }
        if (mds.length > 0) return { stage: "draft", stageLabel: "初稿" };
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("project_state.cjs:inferProjectStage", _swallowErr); }
    }
    const iDir = path.join(projectDir, "02_图片与分镜");
    if (fs.existsSync(iDir)) {
      try {
        if (fs.readdirSync(iDir).length > 0) return { stage: "storyboard", stageLabel: "分镜图" };
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("project_state.cjs:inferProjectStage", _swallowErr); }
    }
  }
  return { stage: "draft", stageLabel: "初稿" };
}

function recomputeSummary(state, projectDir) {
  const segs = state.segments || {};
  const names = Object.keys(segs);
  let doneCount = 0;
  let approvedCount = 0;
  let reworkCount = 0;
  let failedCount = 0;
  let pendingCount = 0;
  let totalVersions = 0;
  let totalReworkEvents = 0;
  let totalConsumeCoins = 0;
  let totalCostSec = 0;

  for (const name of names) {
    const it = segs[name] || {};
    const vCnt = Number(it.versionCount || (Array.isArray(it.versions) ? it.versions.length : 0) || 0);
    totalVersions += vCnt;
    totalReworkEvents += Number(it.reworkCount || 0);
    totalConsumeCoins += Number(it.totalConsumeCoins || it.lastConsumeCoins || 0);
    totalCostSec += Number(it.totalCostSec || it.lastCostSec || 0);

    if (it.status === "approved") {
      approvedCount++;
      doneCount++;
    } else if (it.status === "rework") {
      reworkCount++;
      if (vCnt > 0) doneCount++;
    } else if (it.status === "review") {
      doneCount++;
    } else if (it.status === "failed") {
      failedCount++;
    } else {
      pendingCount++;
    }
  }

  state.summary = {
    totalSegments: names.length,
    doneCount,
    approvedCount,
    reworkCount,
    failedCount,
    pendingCount,
    totalVersions,
    totalReworkEvents,
    totalConsumeCoins: Math.round(totalConsumeCoins * 100) / 100,
    totalCostSec: Math.round(totalCostSec),
  };

  const inferred = inferProjectStage(projectDir, state);
  state.stage = inferred.stage;
  state.stageLabel = inferred.stageLabel;
  state.updatedAt = nowIso();
  return state;
}

function syncFromEngine({ projectTitle = "", promptFile = "", segments = [], reviewState = null, coinLedger = null, projectsRoot = "" } = {}) {
  const projectDir = resolveProjectDir({ projectTitle, promptFile, projectsRoot });
  if (!projectDir) return null;

  const existing = readProjectState(projectDir) || createEmptyState(path.basename(projectDir), projectDir);
  existing.schemaVersion = SCHEMA_VERSION;
  existing.drama = path.basename(projectDir);
  if (promptFile) existing.promptFile = path.basename(promptFile);
  existing.segments = existing.segments && typeof existing.segments === "object" ? existing.segments : {};

  const rev = reviewState && typeof reviewState === "object" ? reviewState : { notes: {}, approved: {}, prevNotes: {} };
  const notesMap = rev.notes || {};
  const approvedMap = rev.approved || {};
  const ledger = coinLedger && typeof coinLedger === "object" ? coinLedger : {};

  const activeNames = new Set();
  for (const seg of Array.isArray(segments) ? segments : []) {
    if (!seg || !seg.name) continue;
    const name = String(seg.name);
    activeNames.add(name);
    const prev = existing.segments[name] || {};
    const versions = Array.isArray(seg.versions) ? seg.versions.map((v) => (typeof v === "string" ? v : v.file)).filter(Boolean) : Array.isArray(prev.versions) ? prev.versions : [];
    const verCount = versions.length;
    const isApproved = Boolean(seg.approved || approvedMap[name]);
    const noteObj = notesMap[name];
    const noteText = String((noteObj && noteObj.text) || seg.note || "").trim();
    const status = normalizeSegmentStatus(seg, isApproved, Boolean(noteText), verCount);
    const coinRec = ledger[name] || {};

    const inferredReworks = Math.max(
      Number(prev.reworkCount || 0),
      verCount > 1 ? verCount - 1 : 0
    );

    existing.segments[name] = {
      ...prev,
      status,
      duration: Number(seg.duration || prev.duration || 0),
      versions,
      versionCount: verCount,
      selectedVersion: prev.selectedVersion && versions.includes(prev.selectedVersion)
        ? prev.selectedVersion
        : (versions.length > 0 ? versions[versions.length - 1] : ""),
      reworkCount: inferredReworks,
      lastNote: noteText,
      lastChannel: String(seg.channel || coinRec.channel || prev.lastChannel || ""),
      lastWorkflow: String(coinRec.workflow || prev.lastWorkflow || ""),
      lastConsumeCoins: Number(seg.consumeCoins || coinRec.consumeCoins || prev.lastConsumeCoins || 0),
      lastCostSec: Number(seg.taskCostTime || coinRec.taskCostTime || prev.lastCostSec || 0),
      totalConsumeCoins: Number(prev.totalConsumeCoins || seg.consumeCoins || coinRec.consumeCoins || 0),
      totalCostSec: Number(prev.totalCostSec || seg.taskCostTime || coinRec.taskCostTime || 0),
      updatedAt: prev.updatedAt || nowIso(),
    };
  }

  // 如果引擎提供了完整分段清单，移除已删除的旧段
  if (activeNames.size > 0) {
    for (const k of Object.keys(existing.segments)) {
      if (!activeNames.has(k)) delete existing.segments[k];
    }
  }

  recomputeSummary(existing, projectDir);
  atomicWriteJson(path.join(projectDir, STATE_FILENAME), existing);
  return { projectDir, state: existing };
}

function recordRunResult({
  projectTitle = "",
  promptFile = "",
  projectsRoot = "",
  segName = "",
  fileName = "",
  status = "review",
  channel = "",
  workflow = "",
  consumeCoins = 0,
  costSec = 0,
  versions = null,
  error = "",
} = {}) {
  if (!segName) return null;
  const projectDir = resolveProjectDir({ projectTitle, promptFile, projectsRoot });
  if (!projectDir) return null;

  const state = readProjectState(projectDir) || createEmptyState(path.basename(projectDir), projectDir);
  state.segments = state.segments || {};
  const prev = state.segments[segName] || {};
  const verList = Array.isArray(versions)
    ? versions.map((v) => (typeof v === "string" ? v : v.file)).filter(Boolean)
    : Array.isArray(prev.versions)
      ? [...prev.versions]
      : [];
  if (fileName && !verList.includes(fileName)) verList.push(fileName);

  const isRerun = verList.length > 1 || Number(prev.runCount || 0) >= 1;
  const nextReworkCount = status === "failed"
    ? Number(prev.reworkCount || 0)
    : Math.max(Number(prev.reworkCount || 0), verList.length > 1 ? verList.length - 1 : 0);

  state.segments[segName] = {
    ...prev,
    status,
    versions: verList,
    versionCount: verList.length,
    selectedVersion: fileName || prev.selectedVersion || (verList[verList.length - 1] || ""),
    runCount: Number(prev.runCount || 0) + 1,
    reworkCount: nextReworkCount,
    lastChannel: channel || prev.lastChannel || "",
    lastWorkflow: workflow || prev.lastWorkflow || "",
    lastConsumeCoins: Number(consumeCoins || 0) || Number(prev.lastConsumeCoins || 0),
    lastCostSec: Number(costSec || 0) || Number(prev.lastCostSec || 0),
    totalConsumeCoins: Math.round((Number(prev.totalConsumeCoins || 0) + Number(consumeCoins || 0)) * 100) / 100,
    totalCostSec: Math.round(Number(prev.totalCostSec || 0) + Number(costSec || 0)),
    lastError: status === "failed" ? String(error || "") : "",
    isRerun,
    updatedAt: nowIso(),
  };

  recomputeSummary(state, projectDir);
  atomicWriteJson(path.join(projectDir, STATE_FILENAME), state);
  return { projectDir, state };
}

function recordReviewAction({
  projectTitle = "",
  promptFile = "",
  projectsRoot = "",
  segName = "",
  approved = undefined,
  note = "",
  versionFile = "",
  clearNote = false,
} = {}) {
  if (!segName) return null;
  const projectDir = resolveProjectDir({ projectTitle, promptFile, projectsRoot });
  if (!projectDir) return null;

  const state = readProjectState(projectDir) || createEmptyState(path.basename(projectDir), projectDir);
  state.segments = state.segments || {};
  const prev = state.segments[segName] || {};
  const cleanNote = String(note || "").trim();

  let nextStatus = prev.status || "review";
  let nextReworkCount = Number(prev.reworkCount || 0);
  let nextNote = prev.lastNote || "";

  if (clearNote) {
    nextNote = "";
    if (approved === true) nextStatus = "approved";
    else nextStatus = (prev.versionCount || 0) > 0 ? "review" : "pending";
  } else if (cleanNote) {
    nextStatus = "rework";
    nextNote = cleanNote;
    if (prev.status !== "rework") nextReworkCount += 1;
  } else if (approved === true) {
    nextStatus = "approved";
    nextNote = "";
  } else if (approved === false) {
    nextStatus = (prev.versionCount || 0) > 0 ? "review" : "pending";
  }

  state.segments[segName] = {
    ...prev,
    status: nextStatus,
    reworkCount: nextReworkCount,
    lastNote: nextNote,
    selectedVersion: versionFile || prev.selectedVersion || "",
    reviewedAt: nowIso(),
    updatedAt: nowIso(),
  };

  recomputeSummary(state, projectDir);
  atomicWriteJson(path.join(projectDir, STATE_FILENAME), state);
  return { projectDir, state };
}

function syncAllProjectStates(projectsRoot) {
  const results = [];
  if (!projectsRoot || !fs.existsSync(projectsRoot)) return results;
  let dirs = [];
  try {
    dirs = fs.readdirSync(projectsRoot, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith(".") && !d.name.startsWith("_"));
  } catch {
    return results;
  }

  const segHeadRe = /^##\s+(\S+)/gm;
  for (const d of dirs) {
    const projectDir = path.join(projectsRoot, d.name);
    const existing = readProjectState(projectDir) || createEmptyState(d.name, projectDir);
    existing.drama = d.name;
    existing.segments = existing.segments || {};

    // 扫描提示词段号
    const promptDir = path.join(projectDir, "03_视频提示词");
    let promptFile = "";
    const segNames = [];
    if (fs.existsSync(promptDir)) {
      try {
        const pFiles = fs.readdirSync(promptDir).filter((f) => f.endsWith("_提示词.md"));
        if (pFiles.length > 0) {
          promptFile = pFiles[0];
          existing.promptFile = promptFile;
          const content = fs.readFileSync(path.join(promptDir, promptFile), "utf8");
          let m;
          segHeadRe.lastIndex = 0;
          while ((m = segHeadRe.exec(content)) !== null) {
            const sn = m[1].trim();
            if (sn && !segNames.includes(sn)) segNames.push(sn);
          }
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("project_state.cjs:syncAllProjectStates", _swallowErr); }
    }

    // 扫描 04_生成成片 里的 mp4
    const videoDir = path.join(projectDir, "04_生成成片");
    let mp4Files = [];
    if (fs.existsSync(videoDir)) {
      try {
        mp4Files = fs.readdirSync(videoDir).filter((f) => f.toLowerCase().endsWith(".mp4"));
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("project_state.cjs:syncAllProjectStates", _swallowErr); }
    }

    for (const sn of segNames) {
      const esc = sn.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(^|[^0-9a-zA-Z\\-])${esc}([^0-9a-zA-Z]|$)`, "i");
      const matched = mp4Files.filter((f) => re.test(f)).sort();
      const prev = existing.segments[sn] || {};
      const status = prev.status === "approved" || prev.status === "rework"
        ? prev.status
        : (matched.length > 0 ? "review" : (prev.status || "pending"));
      existing.segments[sn] = {
        ...prev,
        status,
        versions: matched.length > 0 ? matched : (prev.versions || []),
        versionCount: matched.length > 0 ? matched.length : Number(prev.versionCount || 0),
        selectedVersion: prev.selectedVersion || (matched.length > 0 ? matched[matched.length - 1] : ""),
        reworkCount: Math.max(Number(prev.reworkCount || 0), matched.length > 1 ? matched.length - 1 : 0),
        updatedAt: prev.updatedAt || nowIso(),
      };
    }

    recomputeSummary(existing, projectDir);
    atomicWriteJson(path.join(projectDir, STATE_FILENAME), existing);
    results.push({ drama: d.name, stage: existing.stageLabel, summary: existing.summary });
  }
  return results;
}

module.exports = {
  STATE_FILENAME,
  resolveProjectDir,
  readProjectState,
  syncFromEngine,
  recordRunResult,
  recordReviewAction,
  syncAllProjectStates,
};
