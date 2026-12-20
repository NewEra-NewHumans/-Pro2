"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const APP = path.join(__dirname, "..");
const { attachReviewFeedbackMethods } = require("../main/core/review_feedback.cjs");
const read = (p) => fs.readFileSync(path.join(APP, p), "utf8");
const MOVED = ["readReviewState", "saveReviewState", "onSegmentRegenerated", "markDramaPauseState", "clearStoppedSegInDrama", "syncFeedbackMdFile", "readNotes", "writeFeedbackNote"];

function makeEngine() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "fb_"));
  const dir = path.join(root, "短剧项目", "甲", "03_视频提示词");
  fs.mkdirSync(dir, { recursive: true });
  class Eng {}
  attachReviewFeedbackMethods(Eng.prototype, { WORKFLOW_ROOT_DIR: root, defaultProjectsRootDir: path.join(root, "短剧项目") });
  const e = new Eng();
  Object.assign(e, {
    promptFile: path.join(dir, "甲_提示词.md"), projectTitle: "甲", settings: {}, toasts: [],
    segments: [{ name: "1-1", status: "已完成", versions: [] }, { name: "1-2", status: "失败", note: "HTTP 502", _isErrorNote: true, versions: [] }],
    getRecDir: () => dir, log() {}, emitToast(m) { this.toasts.push(m); }, readCoinLedger: () => ({}),
    _segCtx: () => null, _ctxEngine() { return this; }, invalidateProjectCompletionCache() {},
  });
  fs.writeFileSync(e.promptFile, "## 1-1\n");
  return { e, dir, root };
}

test("存意见 → 重跑后进待复审 → 过审，整条链路", () => {
  const { e, dir, root } = makeEngine();
  const st = () => JSON.parse(fs.readFileSync(path.join(dir, "审片状态.json"), "utf8"));
  e.writeFeedbackNote("1-1", "手不对", "1-1.mp4", {});
  assert.equal(st().notes["1-1"].text, "手不对");
  assert.deepEqual(Object.keys(st().notes), ["1-1"], "跑片报错不能混进反馈");
  assert.match(fs.readFileSync(path.join(dir, "反馈.md"), "utf8"), /手不对/);
  e.onSegmentRegenerated(e.segments[0], "1-1-1.mp4");
  assert.equal(st().prevNotes["1-1"].rerunFile, "1-1-1.mp4");
  assert.equal(fs.existsSync(path.join(dir, "反馈.md")), false);
  e.writeFeedbackNote("1-1", "", "", { approved: true });
  assert.equal(st().approved["1-1"], true);
  assert.deepEqual(st().prevNotes, {});
  fs.rmSync(root, { recursive: true, force: true });
});

test("暂停与停止标记照常读写", () => {
  const { e, root } = makeEngine();
  const ctx = { promptFile: e.promptFile };
  e.markDramaPauseState(ctx, true, ["1-1"]);
  assert.deepEqual([e.readReviewState().userPaused, e.readReviewState().stoppedSegs], [true, { "1-1": true }]);
  e.clearStoppedSegInDrama(ctx, "1-1");
  assert.deepEqual(e.readReviewState().stoppedSegs, {});
  fs.rmSync(root, { recursive: true, force: true });
});

test("方法只在新文件里定义，main.cjs 负责挂载", () => {
  const main = read("main.cjs");
  for (const m of MOVED) assert.equal(new RegExp(`\\r?\\n  ${m}\\([^)]*\\) \\{`).test(main), false, `${m} 不应再留在 main.cjs`);
  assert.match(main, /attachReviewFeedbackMethods\(H3StudioRunnerEngine\.prototype/);
});

test("「提交反馈」与窗口绑定已彻底移除", () => {
  const files = ["main.cjs", "index.html", "preload.cjs", "main/core/review_feedback.cjs", "renderer/modules/wizard_step4.js", "renderer/views/settings_and_presets_view.js"];
  for (const f of files) assert.doesNotMatch(read(f), /submitAll|SubmitAll|submitFeedbackToAi|ai_feedback_trigger|MainWindowTitle -match/, f);
  assert.match(read("index.html"), /onclick="saveFeedback\(\)"/, "存反馈按钮必须保留");
});
