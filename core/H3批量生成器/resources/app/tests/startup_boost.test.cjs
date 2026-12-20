"use strict";
// 启动提速：窗口先出来、准备好之前的请求排队、Python 检测结果缓存。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const APP = path.resolve(__dirname, "..");
const boost = require(path.join(APP, "main/core/startup_boost.cjs"));
const main = fs.readFileSync(path.join(APP, "main.cjs"), "utf8").replace(/\r\n/g, "\n");

test("Python 缓存：能读回，环境变了或文件没了就作废，复查不过会删掉", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "h3_boost_"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = path.join(dir, "py.json");
  assert.equal(boost.readCachedPython(f), "");
  boost.writeCachedPython(f, "python");
  assert.equal(boost.readCachedPython(f), "python");
  const old = process.env.H3_PYTHON_PATH;
  process.env.H3_PYTHON_PATH = "another";
  assert.equal(boost.readCachedPython(f), "");
  if (old === undefined) delete process.env.H3_PYTHON_PATH; else process.env.H3_PYTHON_PATH = old;
  boost.writeCachedPython(f, path.join(dir, "gone", "python.exe"));
  assert.equal(boost.readCachedPython(f), "");
  boost.writeCachedPython(f, "h3_no_such_python");
  assert.equal(await boost.recheckCachedPython(f, "h3_no_such_python"), false);
  assert.equal(fs.existsSync(f), false);
});

test("窗口先于引擎打开；主窗口登记好之后才放行界面请求；杂活最后做", () => {
  const boot = main.slice(main.indexOf("app.whenReady().then(async () => {\n    startupTimer"));
  const at = (s) => { const i = boot.indexOf(s); assert.ok(i >= 0, s); return i; };
  assert.ok(at("await openBootWindow()") < at("engine = new H3StudioRunnerEngine()"));
  assert.ok(at("registerIpcHandlers();") < at("await createWindow();"));
  assert.ok(at("await createWindow();") < at("engine.startBootJobs();"));
  assert.match(main, /mainWindow = win;\n  releaseBoot\(true\);/);
});

test("preload：准备好之前的请求排队，准备好后按原样发出；拖文件用的 webUtils 还在", async () => {
  const sent = [];
  let ready;
  const ipcRenderer = {
    invoke: (ch, ...a) => { sent.push([ch, ...a]); return ch === "h3:bootReady" ? new Promise((r) => { ready = r; }) : Promise.resolve("ok"); },
    on() {}, send() {}, removeListener() {},
  };
  let api;
  const electron = { ipcRenderer, webUtils: { getPathForFile: () => "X:/a.md" }, contextBridge: { exposeInMainWorld: (_n, v) => { api = v; } } };
  const src = fs.readFileSync(path.join(APP, "preload.cjs"), "utf8");
  vm.runInNewContext(src, { require: () => electron, process: { platform: "win32" }, console });
  const p = api.loadProject("a.md");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(sent.map((x) => x[0]), ["h3:bootReady"]);
  ready(true);
  assert.equal(await p, "ok");
  assert.deepEqual(sent[1], ["h3:loadProject", "a.md"]);
  assert.match(src, /require\("electron"\)/);
  if (/webUtils\./.test(src)) assert.match(src, /webUtils \} = require/);
});

test("启动记录：记各阶段、主进程被占住和慢请求，只有名字和时间", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "h3_boost_"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const f = path.join(dir, "logs", "启动耗时.log");
  const timer = boost.createStartupTimer(f);
  timer.mark("窗口出现");
  timer.watchStalls();
  await new Promise((r) => setTimeout(r, 80));
  const end = Date.now() + 500;
  while (Date.now() < end);
  await new Promise((r) => setTimeout(r, 80));
  timer.noteRequest("h3:slow", 900);
  timer.noteRequest("h3:fast", 10);
  timer.stopWatch();
  timer.flush("v");
  const out = fs.readFileSync(f, "utf8");
  assert.match(out, /窗口出现 \d+ms \| 慢：卡住\d+ms@\d+，h3:slow 900ms@\d+/);
  assert.ok(!out.includes("h3:fast"));
});

test("窗口没焦点时不能用样式一刀切暂停动画，否则页面淡入会卡在全透明", () => {
  const css = fs.readFileSync(path.join(APP, "renderer/styles/app_ux_patches.css"), "utf8");
  assert.ok(!/ux-window-inactive[^{]*\{[^}]*animation-play-state/.test(css));
  const js = fs.readFileSync(path.join(APP, "renderer/views/flow_accounts_view.js"), "utf8");
  assert.match(js, /iterations !== Infinity\) return;/);
});
