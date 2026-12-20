"use strict";
// 回归测试：手动生成的「不花冤枉钱」四件事（缺图停下、云端取消、重启续接、记账）+ 改单段与单格重画。
// 全部用假账号、假接口，不联网、不提交真实任务。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const APP_DIR = path.resolve(__dirname, "..");
const { createManualStudioController } = require(path.join(APP_DIR, "main", "manual_studio.cjs"));
const { registerStoryboardsIpc } = require(path.join(APP_DIR, "main", "ipc", "ipc_storyboards.cjs"));
const promptMod = require(path.join(APP_DIR, "main", "core", "prompt_and_audio.cjs"));

// 轮询间隔按 1/100 走，测试几百毫秒跑完
const realSetTimeout = global.setTimeout;
const realFetch = global.fetch;
test.before(() => {
  global.setTimeout = (fn, ms, ...a) => realSetTimeout(fn, Math.min(Number(ms) || 0, 100000) / 100, ...a);
});
test.after(() => {
  global.setTimeout = realSetTimeout;
  global.fetch = realFetch;
});

const sleep = (ms) => new Promise((r) => realSetTimeout(r, ms));
async function until(fn, label, ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return;
    await sleep(10);
  }
  throw new Error(`等不到：${label}${until.dump ? " " + until.dump() : ""}`);
}

function setup(cloud = {}, history = null) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "h3-manual-safety-"));
  const outRoot = path.join(root, "workspace_data", "manual_outputs");
  fs.mkdirSync(outRoot, { recursive: true });
  if (history) fs.writeFileSync(path.join(outRoot, "history.json"), JSON.stringify(history));
  const img = path.join(root, "a.png");
  fs.writeFileSync(img, "x");

  const calls = [];
  const st = { api: "RUNNING", web: "RUNNING", downloadFails: 0, createDelay: 0, token: "tok-secret", ...cloud };
  global.fetch = async (url, opt = {}) => {
    const u = String(url);
    const body = typeof opt.body === "string" ? JSON.parse(opt.body || "{}") : {};
    calls.push({ url: u, body, headers: opt.headers });
    const json = (o) => ({ ok: true, status: 200, json: async () => o });
    if (u.endsWith("/task/openapi/upload")) return json({ code: 0, data: { fileName: "up.png" } });
    if (u.endsWith("/task/openapi/create")) {
      if (st.createDelay) await sleep(st.createDelay);
      return json({ code: 0, data: { taskId: "9001" } });
    }
    if (u.endsWith("/task/openapi/status")) return json({ code: 0, data: st.api });
    if (u.endsWith("/task/openapi/outputs"))
      return json({ code: 0, data: [{ fileUrl: "https://cdn.test/o.mp4", consumeCoins: st.coins, taskCostTime: "100" }] });
    if (u.endsWith("/task/list")) {
      // 目标任务在第 2 页：已经被更新的任务挤下去了
      const fill = Array.from({ length: 15 }, (_, i) => ({ taskId: `x${i}`, taskStatus: "SUCCESS" }));
      return json({ data: { records: body.current === 1 ? fill : [{ taskId: "7001", taskStatus: st.web }] } });
    }
    if (u.endsWith("/api/output/v2/history")) return json({ data: [{ taskId: "7001", fileUrl: "https://cdn.test/w.mp4", taskCostTime: "100" }] });
    if (u.startsWith("https://cdn.test/")) {
      if (st.downloadFails-- > 0) throw new Error("ECONNRESET");
      return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(8192) };
    }
    throw new Error(`没有预料到的请求：${u}`);
  };

  const cancels = [];
  const engine = {
    proMeta: { webSeats: [{ profileDir: "P1", note: "网页1", connStatus: "connected", coins: "500", running: 0 }], flowAccounts: [], dreaminaAccounts: [] },
    settings: { configs: [{ name: "wf", workflowId: "1", baseUrl: "https://www.runninghub.ai", nodeImages: "1", nodePrompt: "2" }] },
    accounts: [{ key: "SECRET-KEY-1", masked: "SEC****1", note: "号1", running: 0 }],
    getCurrentConfig: () => ({ perKey: 3, ...engine.settings.configs[0] }),
    getChromeUserDataDir: () => "",
    fetchLiveRhSeatUserInfo: async () => ({ connStatus: st.token ? "connected" : "expired", token: st.token, rhCoins: "450" }),
    _cancelCloudTask: (job, opt) => cancels.push({ ...job, opt }),
    saveProMeta() {},
    log() {},
  };
  const open = () =>
    createManualStudioController({ engine, workflowRootDir: root, calcFlowCreditCost: () => 24, shell: {}, dialog: null, mainWindow: null });
  const ctx = {
    root, img, calls, cancels, engine, st, open, ctrl: open(),
    task: (id) => ctx.ctrl.getPublicState().tasks.find((t) => t.id === id),
    history: () => fs.readFileSync(path.join(outRoot, "history.json"), "utf8"),
    ledger: () => {
      const f = path.join(root, "workspace_data", "analytics", "run_ledger.jsonl");
      return fs.existsSync(f) ? fs.readFileSync(f, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
    },
    count: (suffix) => calls.filter((c) => c.url.endsWith(suffix)).length,
    close: () => {
      ctx.ctrl.dispose();
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
  until.dump = () => JSON.stringify(ctx.ctrl.getPublicState().tasks.map((t) => [t.status, t.stageLabel]));
  return ctx;
}
const API = { engine: "rh_api", mode: "video", prompt: "p", params: { duration: 5 } };

test("缺参考图或音频：提交前就报错，一个请求都不发", async () => {
  const c = setup();
  try {
    for (const engine of ["flow", "dreamina", "gpt", "grok", "rh_api", "rh_web", "rh_enhanced", "colab"]) {
      const r = c.ctrl.submitTask({ ...API, engine, images: [c.img, path.join(c.root, "no.png")] });
      assert.equal(r.ok, false, engine);
      assert.match(r.error, /找不到参考图（第 2 张）/);
    }
    assert.match(c.ctrl.submitTask({ ...API, audioPath: path.join(c.root, "no.mp3") }).error, /找不到音频/);
    assert.equal(c.ctrl.getPublicState().tasks.length, 0);

    // 排队期间图被移走：轮到它时也不提交
    c.engine.accounts[0].coolUntil = Date.now() / 1000 + 999;
    const r = c.ctrl.submitTask({ ...API, images: [c.img] });
    fs.unlinkSync(c.img);
    c.engine.accounts[0].coolUntil = 0;
    await until(() => c.task(r.task.id).status === "失败", "缺图失败");
    assert.match(c.task(r.task.id).error, /找不到参考图.*没有扣费/);
    assert.equal(c.calls.length, 0);
  } finally {
    c.close();
  }
});

test("完成后记进总账；编号落盘但 Key 不落盘", async () => {
  const c = setup({ coins: "88" });
  try {
    const r = c.ctrl.submitTask({ ...API, images: [c.img] });
    await until(() => c.task(r.task.id).remote, "编号落盘");
    assert.match(c.history(), /"taskId": "9001"/);
    c.st.api = "SUCCESS";
    await until(() => c.task(r.task.id).status === "已完成", "完成");
    const [ev] = c.ledger();
    assert.equal(ev.type, "run_done");
    assert.equal(ev.channel, "api");
    assert.equal(ev.consumeCoins, 88);
    assert.equal(ev.costSec, 100);
    assert.equal(c.cancels.length, 0, "跑完的不能再去取消");
    assert.doesNotMatch(c.history(), /SECRET-KEY/);
    await until(() => c.engine.accounts[0].running === 0, "账号释放");
  } finally {
    c.close();
  }
});

test("用户停止：云端任务同步取消（包括正在提交、编号还没回来的那一刻）", async () => {
  const c = setup({ createDelay: 150 });
  try {
    const a = c.ctrl.submitTask(API);
    await until(() => c.count("/task/openapi/create") === 1, "提交中");
    c.ctrl.cancelTask(a.task.id);
    await until(() => c.task(a.task.id).status === "已取消", "取消");
    assert.equal(c.cancels.length, 1);
    assert.equal(c.cancels[0].taskId, "9001");
    assert.equal(c.cancels[0].opt.apiKey, "SECRET-KEY-1");

    c.st.createDelay = 0;
    const b = c.ctrl.submitTask(API);
    await until(() => c.task(b.task.id).remote, "生成中");
    c.ctrl.cancelAllTasks();
    await until(() => c.task(b.task.id).status === "已取消", "取消");
    assert.equal(c.cancels.length, 2);
    assert.equal(c.ledger().length, 0);
  } finally {
    c.close();
  }
});

test("超时：报失败并取消云端任务；云端自己失败的不再取消", async () => {
  const c = setup();
  const realNow = Date.now;
  try {
    const a = c.ctrl.submitTask(API);
    await until(() => c.task(a.task.id).remote, "生成中");
    Date.now = () => realNow() + 26 * 60 * 1000;
    await sleep(200);
    Date.now = realNow;
    await until(() => c.task(a.task.id).status === "失败", "超时");
    assert.match(c.task(a.task.id).error, /超时/);
    assert.equal(c.cancels.length, 1);

    c.st.api = "FAILED";
    const b = c.ctrl.submitTask(API);
    await until(() => c.task(b.task.id).status === "失败", "云端失败");
    assert.equal(c.cancels.length, 1);
  } finally {
    Date.now = realNow;
    c.close();
  }
});

test("重启后凭编号接着取，绝不重新提交", async () => {
  const c = setup({ coins: "66" });
  try {
    const a = c.ctrl.submitTask(API);
    await until(() => c.task(a.task.id).remote, "生成中");
    const saved = c.history();
    c.ctrl.dispose(); // 模拟软件关掉
    const outDir = path.join(c.root, "workspace_data", "manual_outputs", "history.json");
    c.ctrl.cancelAllTasks();
    await sleep(100);
    fs.writeFileSync(outDir, saved);
    c.cancels.length = 0;
    c.calls.length = 0;
    c.st.api = "SUCCESS";
    c.ctrl = c.open();
    assert.equal(c.task(a.task.id).status, "生成中");
    await until(() => c.task(a.task.id).status === "已完成", "续接完成");
    assert.equal(c.count("/task/openapi/create"), 0);
    assert.ok(fs.existsSync(c.task(a.task.id).outputPath));
    assert.equal(c.ledger().length, 1);
    assert.equal(c.ledger()[0].consumeCoins, 66);
  } finally {
    c.close();
  }
});

const webHistory = (extra = {}) => [
  { id: "w1", engine: "rh_web", mode: "video", prompt: "p", images: [], audioPath: "", params: {}, status: "生成中", startedAt: 1, createdAt: 1,
    remote: { taskId: "7001", baseUrl: "https://www.runninghub.ai", profileDir: "P1", userDataDir: "", ...extra } },
  { id: "q1", engine: "flow", mode: "video", prompt: "p", images: [], params: {}, status: "生成中", createdAt: 1 },
];

test("网页号重启续接：重新取登录凭证，任务被挤到第 2 页也能找到；没编号的照旧标已中断", async () => {
  const c = setup({ web: "SUCCESS", downloadFails: 2 }, webHistory());
  try {
    assert.equal(c.task("q1").status, "已中断");
    await until(() => c.task("w1").status === "已完成", "网页续接");
    assert.equal(c.count("/task/create"), 0);
    assert.equal(c.ledger()[0].channel, "web");
    assert.equal(c.ledger()[0].consumeCoins, 73, "重启续接不能用余额差额，按云端耗时 100 秒估算");
    assert.doesNotMatch(c.history(), /tok-secret/);
  } finally {
    c.close();
  }
});

test("重启后暂时接不上：保留任务等着再试；此时点停止也会去云端取消", async () => {
  const c = setup({ token: "" }, webHistory());
  try {
    await until(() => /稍后自动再试/.test(c.task("w1").stageLabel), "等待重试");
    assert.equal(c.task("w1").status, "生成中");
    assert.equal(c.engine.proMeta.webSeats[0].running, 0, "等待期间不占账号");
    c.st.token = "tok2";
    c.ctrl.cancelTask("w1");
    assert.equal(c.task("w1").status, "已取消");
    await until(() => c.cancels.length === 1, "云端取消");
    assert.equal(c.cancels[0].taskId, "7001");
    assert.equal(c.cancels[0].authHeaders.Authorization, "Bearer tok2");
  } finally {
    c.close();
  }
});

test("前一张图没成功：等它锁脸的后面几张一起停下，不会永远等", () => {
  const mk = (id, status, next) => ({ id, engine: "gpt", mode: "image", prompt: "p", images: [], params: next ? { chainNextTaskId: next } : {}, status });
  const c = setup();
  try {
    c.engine._manualGptAcc = { note: "x", running: 1 };
    const md = path.join(c.root, "剧_图片提示词.md");
    fs.writeFileSync(md, "x");
    const parser = require(path.join(APP_DIR, "main", "core", "image_prompt_parser.cjs"));
    const orig = parser.parseImagePromptFile;
    parser.parseImagePromptFile = () => ({ ok: true, items: [1, 2, 3].map((index) => ({ index, code: `G${index}`, prompt: mk(index).prompt, isGrid: true })) });
    const r = c.ctrl.submitPromptFileBatch({ filePath: md, engine: "gpt" });
    parser.parseImagePromptFile = orig;
    assert.deepEqual(r.tasks.map((t) => t.status), ["排队中", "等待前置图", "等待前置图"]);
    c.ctrl.cancelTask(r.tasks[0].id);
    assert.deepEqual(r.tasks.map((t) => c.task(t.id).status), ["已取消", "已取消", "已取消"]);
  } finally {
    c.close();
  }
});

// ---------- 改单段 ----------
function loadSaver() {
  const src = fs.readFileSync(path.join(APP_DIR, "main/core/project_files.cjs"), "utf8").replace(/\r\n/g, "\n");
  const a = src.indexOf("  saveSegmentPrompt(\n");
  const b = src.indexOf("\n  }\n", a) + 4;
  assert.ok(a > 0 && b > a);
  const atomicWriteFileSync = (f, d, e) => fs.writeFileSync(f, d, e);
  void atomicWriteFileSync;
  return eval(`(class { ${src.slice(a, b)} log() {} emitToast() {} parseDispatchChannels() { return {}; } loadProject(f) { this.segments = promptMod.parsePromptFile(f).segments; } })`);
}

test("改单段：没改的时长、步数、模型、通道都原样保留", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "h3-saveseg-"));
  try {
    const f = path.join(dir, "剧_提示词.md");
    fs.writeFileSync(f, "# 剧\n\n## 1-1\n时长：7\n图片：a.png\n跑片通道：api\n步数：12\n帧率：24\n\nold text\nModel: she is a model\n\n## 1-2\n时长：9\n\nkeep me\n");
    const o = new (loadSaver())();
    o.promptFile = f;
    o.proMeta = {};
    o.loadProject(f);
    assert.equal(o.saveSegmentPrompt("1-1", "new text", null), true);
    const s1 = o.segments.find((s) => s.name === "1-1");
    assert.equal(Number(s1.duration), 7);
    assert.equal(Number(s1.steps), 12);
    assert.equal(s1.preferredChannel, "api");
    assert.equal(s1.prompt.trim(), "new text");
    const txt = fs.readFileSync(f, "utf8");
    assert.match(txt, /帧率：24/);
    assert.doesNotMatch(txt, /she is a model/, "旧正文不能被当成参数留下");
    assert.match(txt, /keep me/);
    o.saveSegmentPrompt("1-1", "new text", null, null, null, null, null, true, { dropSteps: true });
    assert.doesNotMatch(fs.readFileSync(f, "utf8"), /步数/);
    assert.equal(o.saveSegmentPrompt("9-9", "x", null), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("savePrompt 接口：null 当作没传，段不存在要报错", () => {
  const src = fs.readFileSync(path.join(APP_DIR, "main.cjs"), "utf8").replace(/\r\n/g, "\n");
  const a = src.indexOf('  handle("h3:savePrompt"');
  const b = src.indexOf("\n  });\n", a) + 6;
  let fn;
  const handle = (_n, f) => (fn = f);
  const saved = [];
  const engine = {
    segments: [{ name: "1-1", prompt: "old", duration: 7 }],
    saveSegmentPrompt: (...args) => (saved.push(args), true),
    emitState() {},
    getPublicState: () => ({}),
  };
  void handle;
  void engine;
  eval(src.slice(a, b));
  fn({ name: "1-1", prompt: null, duration: null, images: null, audio: null, workflow: null, preferredChannel: "" });
  assert.deepEqual(saved[0].slice(0, 7), ["1-1", "old", null, null, null, null, ""]);
  assert.throws(() => fn({ name: "9-9", prompt: "x" }), /没有段 #9-9/);
});

test("单格重画：没有场景配置时如实报失败，不改默认生图平台", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "h3-regen-"));
  try {
    const handlers = new Map();
    const toasts = [];
    const engine = { proMeta: { defaultImagePlatform: "grok" }, saveProMeta() {}, syncToUserConfigJson() {}, emitState() {}, emitToast: (m) => toasts.push(m) };
    registerStoryboardsIpc({ handle: (n, f) => handlers.set(n, f), engine, DEFAULT_WORKSPACE_PATHS: {}, WORKFLOW_ROOT_DIR: root, PYTHON_CMD: "h3-no-such-python", LOCAL_API_TOKEN: "t" });
    const regen = handlers.get("h3:regenStoryboardPanel");
    const r = await regen({ sceneId: "scene_02_abc", panelIndex: 3, platform: "gpt" });
    assert.equal(r.ok, false);
    assert.match(r.error, /没有重画/);
    assert.equal(engine.proMeta.defaultImagePlatform, "grok");
    assert.equal(toasts.length, 1);

    const dir = path.join(root, "workspace_data", "scenes_json");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "scene_02_abc.json"), "{}");
    assert.equal((await regen({ sceneId: "scene_02_abc", panelIndex: 3, platform: "gpt" })).ok, true, "第 2 场要用第 2 场自己的配置");
    await until(() => toasts.some((m) => /失败/.test(m)), "子进程起不来要提示");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
