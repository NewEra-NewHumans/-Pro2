"use strict";

/**
 * 审片反馈模块（从 main.cjs 的 H3StudioRunnerEngine 拆出，行为不变）
 *
 * 负责：过审标记、修改意见、重跑后的上一版意见、暂停/停止标记的读写。
 * 唯一事实来源是该剧记录文件夹里的「审片状态.json」；「反馈.md」由它自动生成，给人看，也给不支持 MCP 的 AI 读。
 * AI 通过 MCP 接口 workbench_read_feedback 读取（core/workbench_feedback.py）。本模块只存不通知，不绑定任何 AI 软件。
 */

const fs = require("node:fs");
const path = require("node:path");
const { swallow: __swallow } = require("./swallow.cjs");
const projectStateMod = require("../project_state.cjs");
const analyticsLedgerMod = require("../analytics_ledger.cjs");

function attachReviewFeedbackMethods(proto, { WORKFLOW_ROOT_DIR, defaultProjectsRootDir }) {
  class _Mixin {
  readReviewState() {
    const state = { approved: {}, notes: {}, prevNotes: {}, userPaused: false, stoppedSegs: {} };
    if (!this.promptFile) return state;
    const recDir = this.getRecDir();
    const stateFile = path.join(recDir, "审片状态.json");
    if (fs.existsSync(stateFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(stateFile, "utf8"));
        if (parsed && typeof parsed === "object") {
          if (parsed.approved && typeof parsed.approved === "object") state.approved = parsed.approved;
          if (parsed.notes && typeof parsed.notes === "object") state.notes = parsed.notes;
          if (parsed.prevNotes && typeof parsed.prevNotes === "object") state.prevNotes = parsed.prevNotes;
          if (parsed.userPaused !== undefined) state.userPaused = Boolean(parsed.userPaused);
          if (parsed.stoppedSegs && typeof parsed.stoppedSegs === "object") state.stoppedSegs = parsed.stoppedSegs;
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("review_feedback.cjs:readReviewState", _swallowErr); }
    }
    const fb = path.join(recDir, "反馈.md");
    if (fs.existsSync(fb)) {
      try {
        let cur = null;
        let curVer = "";
        let curTime = "";
        for (const ln of fs.readFileSync(fb, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/)) {
          const m = ln.match(/^##\s+(\S+)/);
          if (m) {
            cur = m[1].trim();
            curVer = "";
            curTime = "";
            continue;
          }
          const mMeta = ln.trim().match(/^（(.*?)·\s*看的是\s*(.*?)）$/);
          if (cur && mMeta) {
            curTime = mMeta[1].trim();
            curVer = mMeta[2].trim();
            continue;
          }
          if (cur && ln.trim() && !ln.trim().startsWith("（") && !ln.trim().startsWith(">") && !ln.trim().startsWith("#")) {
            if (!state.notes[cur]) {
              state.notes[cur] = { text: ln.trim(), version: curVer || `${cur}.mp4`, time: curTime };
            } else {
              state.notes[cur].text = ln.trim();
            }
          }
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("review_feedback.cjs:readReviewState", _swallowErr); }
    }
    return state;
  }

  saveReviewState(state) {
    if (!this.promptFile) return;
    const recDir = this.getRecDir();
    const stateFile = path.join(recDir, "审片状态.json");
    const safeObj = {
      approved: (state && state.approved) || {},
      notes: (state && state.notes) || {},
      prevNotes: (state && state.prevNotes) || {},
      userPaused: Boolean(state && state.userPaused),
      stoppedSegs: (state && state.stoppedSegs) || {},
    };
    try {
      fs.mkdirSync(recDir, { recursive: true });
      const tmpFile = `${stateFile}.${process.pid}.tmp`;
      fs.writeFileSync(tmpFile, JSON.stringify(safeObj, null, 2), "utf8");
      fs.renameSync(tmpFile, stateFile);
    } catch {
      try {
        fs.writeFileSync(stateFile, JSON.stringify(safeObj, null, 2), "utf8");
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("review_feedback.cjs:saveReviewState", _swallowErr); }
    }
    this.syncFeedbackMdFile(safeObj);
  }

  onSegmentRegenerated(seg, nextName = "") {
    if (!seg) return;
    const ctx = this._segCtx(seg) || this.view;
    const eng = this._ctxEngine(ctx);
    this.invalidateProjectCompletionCache(ctx && ctx.promptFile);
    if (!eng.promptFile) return;
    const state = eng.readReviewState();
    let dirty = false;
    const existingNoteObj = state.notes && state.notes[seg.name];
    const oldText = String((existingNoteObj && existingNoteObj.text) || seg.note || "").trim();
    if (oldText && seg.status !== "缺图") {
      const oldVer = String((existingNoteObj && existingNoteObj.version) || "").trim();
      const oldTime = String((existingNoteObj && existingNoteObj.time) || "").trim();
      state.prevNotes = state.prevNotes || {};
      state.prevNotes[seg.name] = {
        text: oldText,
        version: oldVer,
        time: oldTime,
        rerunFile: nextName || "",
      };
      delete state.notes[seg.name];
      delete state.approved[seg.name];
      seg.prevNote = oldText;
      seg.prevNoteVer = oldVer;
      seg.note = "";
      seg.approved = false;
      dirty = true;
    } else if (seg.approved || (state.approved && state.approved[seg.name])) {
      delete state.approved[seg.name];
      seg.approved = false;
      dirty = true;
    }
    if (state.stoppedSegs && state.stoppedSegs[seg.name]) {
      delete state.stoppedSegs[seg.name];
      dirty = true;
    }
    if (dirty) {
      eng.saveReviewState(state);
    }
    try {
      const projectsRoot = (this.settings && this.settings.projectsRootDir) || defaultProjectsRootDir;
      projectStateMod.syncFromEngine({
        projectTitle: eng.projectTitle,
        promptFile: eng.promptFile,
        segments: eng.segments,
        reviewState: state,
        coinLedger: eng.readCoinLedger(),
        projectsRoot,
      });
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("review_feedback.cjs:onSegmentRegenerated", _swallowErr); }
  }

  markDramaPauseState(ctx, paused, stoppedNames = [], clearAllStopped = false) {
    const targetCtx = ctx || this.view;
    if (!targetCtx || !targetCtx.promptFile) return;
    targetCtx.userPaused = Boolean(paused);
    const eng = this._ctxEngine(targetCtx);
    const state = eng.readReviewState();
    state.userPaused = Boolean(paused);
    state.stoppedSegs = clearAllStopped ? {} : state.stoppedSegs || {};
    for (const nm of stoppedNames || []) {
      if (nm) state.stoppedSegs[nm] = true;
    }
    eng.saveReviewState(state);
  }

  clearStoppedSegInDrama(ctx, segName) {
    const targetCtx = ctx || this.view;
    if (!targetCtx || !targetCtx.promptFile || !segName) return;
    const eng = this._ctxEngine(targetCtx);
    const state = eng.readReviewState();
    if (state.stoppedSegs && state.stoppedSegs[segName]) {
      delete state.stoppedSegs[segName];
      eng.saveReviewState(state);
    }
  }

  syncFeedbackMdFile(state) {
    if (!this.promptFile) return "";
    const recDir = this.getRecDir();
    const fbPath = path.join(recDir, "反馈.md");
    const notesObj = (state && state.notes) || {};
    const entries = [];
    const segOrder = Array.isArray(this.segments) && this.segments.length > 0
      ? this.segments.map((s) => s.name)
      : Object.keys(notesObj);
    const seen = new Set();
    for (const segName of segOrder) {
      seen.add(segName);
      const item = notesObj[segName];
      if (!item || !item.text || !String(item.text).trim()) continue;
      const verLabel = item.version || `${segName}.mp4`;
      const ts = item.time || "";
      entries.push(`## ${segName}\r\n（${ts ? `${ts} · ` : ""}看的是 ${verLabel}）\r\n${String(item.text).trim()}\r\n`);
    }
    for (const [segName, item] of Object.entries(notesObj)) {
      if (seen.has(segName)) continue;
      if (!item || !item.text || !String(item.text).trim()) continue;
      const verLabel = item.version || `${segName}.mp4`;
      const ts = item.time || "";
      entries.push(`## ${segName}\r\n（${ts ? `${ts} · ` : ""}看的是 ${verLabel}）\r\n${String(item.text).trim()}\r\n`);
    }

    const header = `# 《${this.projectTitle || path.basename(this.promptFile)}》审片修改反馈\r\n> 提示词文件：\`${this.promptFile}\`\r\n> 待修改镜头数：${entries.length} 镜\r\n\r\n`;
    const fullContent = entries.length > 0 ? header + entries.join("\r\n") : "";
    try {
      if (entries.length > 0) {
        fs.writeFileSync(fbPath, fullContent, "utf8");
      } else {
        if (fs.existsSync(fbPath)) fs.unlinkSync(fbPath);
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("review_feedback.cjs:syncFeedbackMdFile", _swallowErr); }
    return fbPath;
  }

  readNotes() {
    const notes = {};
    const state = this.readReviewState();
    for (const [k, v] of Object.entries(state.notes || {})) {
      if (v && v.text) notes[k] = String(v.text).trim();
    }
    return notes;
  }

  writeFeedbackNote(segName, noteText, versionFile = "", options = {}) {
    if (!this.promptFile) return;
    const state = this.readReviewState();
    const now = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    const ts = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;

    if (!segName) return;
    const seg = this.segments.find((s) => s.name === segName);
    const cleanText = String(noteText || "").trim();

    if (options.clearNote) {
      delete state.notes[segName];
      if (state.prevNotes) delete state.prevNotes[segName];
      if (options.approved !== undefined) {
        if (options.approved) state.approved[segName] = true;
        else delete state.approved[segName];
      }
      if (seg) {
        seg.note = "";
        seg.prevNote = "";
        seg.prevNoteVer = "";
        if (options.approved !== undefined) seg.approved = Boolean(options.approved);
      }
      this.saveReviewState(state);
      try {
        const projectsRoot = (this.settings && this.settings.projectsRootDir) || defaultProjectsRootDir;
        projectStateMod.recordReviewAction({
          projectTitle: this.projectTitle,
          promptFile: this.promptFile,
          projectsRoot,
          segName,
          clearNote: true,
          approved: options.approved,
        });
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("review_feedback.cjs:writeFeedbackNote", _swallowErr); }
      this.log(`已清除《${this.projectTitle}》段 ${segName} 的审片反馈`);
      this.emitToast(`已清除段 #${segName} 的反馈备注`, "info");
      return;
    }

    if (options.approved !== undefined && !cleanText) {
      const nextApp = Boolean(options.approved);
      if (nextApp) {
        state.approved[segName] = true;
        delete state.notes[segName];
        if (state.prevNotes) delete state.prevNotes[segName];
      } else {
        delete state.approved[segName];
      }
      if (seg) {
        seg.approved = nextApp;
        if (nextApp) {
          seg.note = "";
          seg.prevNote = "";
          seg.prevNoteVer = "";
        }
      }
      this.saveReviewState(state);
      try {
        const projectsRoot = (this.settings && this.settings.projectsRootDir) || defaultProjectsRootDir;
        const stRes = projectStateMod.recordReviewAction({
          projectTitle: this.projectTitle,
          promptFile: this.promptFile,
          projectsRoot,
          segName,
          approved: nextApp,
          versionFile: versionFile || "",
        });
        if (nextApp) {
          const vCnt = seg && Array.isArray(seg.versions) ? seg.versions.length : 1;
          const segSt = stRes && stRes.state && stRes.state.segments && stRes.state.segments[segName];
          const firstPass = vCnt <= 1 && (!segSt || Number(segSt.reworkCount || 0) === 0);
          analyticsLedgerMod.appendLedgerEvent(WORKFLOW_ROOT_DIR, {
            type: "review_approved",
            drama: (stRes && stRes.state && stRes.state.drama) || this.projectTitle || "",
            segment: segName,
            versionCount: vCnt,
            firstPass,
          });
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("review_feedback.cjs:writeFeedbackNote", _swallowErr); }
      this.log(`段 #${segName} 审片状态标记为：${nextApp ? "✅ 已过审" : "待审"}`);
      this.emitToast(nextApp ? `✅ 段 #${segName} 已标记过审` : `段 #${segName} 已取消过审标记`, "success");
      return;
    }

    if (cleanText) {
      const verLabel = versionFile || `${segName}.mp4`;
      state.notes[segName] = { text: cleanText, version: verLabel, time: ts };
      if (state.prevNotes) delete state.prevNotes[segName];
      delete state.approved[segName];
      if (seg) {
        seg.note = cleanText;
        seg._isErrorNote = false;
        seg.prevNote = "";
        seg.prevNoteVer = "";
        seg.approved = false;
      }
      this.saveReviewState(state);
      try {
        const projectsRoot = (this.settings && this.settings.projectsRootDir) || defaultProjectsRootDir;
        const stRes = projectStateMod.recordReviewAction({
          projectTitle: this.projectTitle,
          promptFile: this.promptFile,
          projectsRoot,
          segName,
          note: cleanText,
          versionFile: verLabel,
        });
        analyticsLedgerMod.appendLedgerEvent(WORKFLOW_ROOT_DIR, {
          type: "review_rework",
          drama: (stRes && stRes.state && stRes.state.drama) || this.projectTitle || "",
          segment: segName,
          note: cleanText,
          version: verLabel,
        });
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("review_feedback.cjs:writeFeedbackNote", _swallowErr); }
      this.log(`已记录《${this.projectTitle}》段 ${segName} 的反馈：${cleanText}`);
      this.emitToast(`已保存段 #${segName} 的修改反馈`, "success");
    }
  }
  }
  for (const key of Object.getOwnPropertyNames(_Mixin.prototype)) {
    if (key !== "constructor") proto[key] = _Mixin.prototype[key];
  }
}

module.exports = { attachReviewFeedbackMethods };
