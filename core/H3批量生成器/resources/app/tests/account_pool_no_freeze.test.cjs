"use strict";
// 账号算力池不许卡住窗口：登录态检测要有缓存、要让出主线程；状态推送不许每次都重扫账号。全部用编造数据。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const APP = path.resolve(__dirname, "..");
const { IdentityHubManager } = require(path.join(APP, "main/core/identity_hub_manager.cjs"));

function makeManager(t, count = 5) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "h3_hub_freeze_"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const m = new IdentityHubManager({ sandboxRootDir: path.join(root, "sb"), workflowRootDir: root, storeFilePath: path.join(root, "store.json") });
  for (let i = 0; i < count; i++) m.createAccount({ label: `测试 ${i}` });
  const files = m.state.accounts.map((a) => {
    const loc = m.resolveAccountProfileLocation(a);
    const dir = path.join(loc.userDataDir, loc.profileDir, "Network");
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, "Cookies");
    fs.writeFileSync(f, "nothing here");
    return f;
  });
  let probes = 0;
  const orig = m._probeProfileCookiesReadOnly.bind(m);
  m._probeProfileCookiesReadOnly = (...a) => { probes++; return orig(...a); };
  return { m, files, probes: () => probes };
}

test("连续列账号只检测一次，点刷新才强制重查", async (t) => {
  const { m, probes } = makeManager(t);
  await m.warmLoginState();
  m.listAccounts();
  for (let i = 0; i < 10; i++) { await m.warmLoginState(); m.listAccounts(); }
  assert.equal(probes(), 5);
  await m.warmLoginState({ force: true });
  assert.equal(probes(), 10);
});

test("刚登录完点刷新，绿灯立刻亮", async (t) => {
  const { m, files } = makeManager(t, 1);
  await m.warmLoginState();
  m.listAccounts();
  fs.writeFileSync(files[0], "chatgpt.com __Secure-next-auth.session-token");
  await m.warmLoginState({ force: true });
  assert.equal(m.listAccounts().accounts[0].platforms.gpt.bound, true);
});

test("检测多个账号时主线程能腾出来处理点击", async (t) => {
  const { m } = makeManager(t, 5);
  let turns = 0;
  let stop = false;
  const tick = () => { turns++; if (!stop) setImmediate(tick); };
  setImmediate(tick);
  await m.warmLoginState({ force: true });
  stop = true;
  assert.ok(turns >= 4, `只腾出 ${turns} 次`);
});

function loadView() {
  const els = {};
  const mk = () => ({ writes: 0, childElementCount: 1, style: { setProperty() {} }, querySelectorAll: () => [], set innerHTML(v) { this.writes++; this.html = v; }, get innerHTML() { return this.html; } });
  for (const id of ["accHeaderIdentityHub", "accBodyIdentityHub"]) els[id] = mk();
  const calls = [];
  const waits = [];
  const window = { h3Studio: { identityHubList: (p) => { calls.push({ ...p }); return new Promise((r) => waits.push(() => r({ ok: true, summary: { total: 0, byPlatform: {} }, accounts: [] }))); } } };
  const ctx = vm.createContext({ window, document: { getElementById: (id) => els[id] || null }, localStorage: { getItem: () => null, setItem() {} }, requestAnimationFrame() {}, setTimeout, console });
  vm.runInContext(fs.readFileSync(path.join(APP, "renderer/views/identity_hub_view.js"), "utf8"), ctx);
  const settle = async () => { while (waits.length) { waits.shift()(); await new Promise((r) => setImmediate(r)); } };
  return { ui: window.IdentityHubUI, calls, els, settle };
}

test("状态推送 20 次只查一次账号，内容没变不重画按钮", async () => {
  const { ui, calls, els, settle } = loadView();
  for (let i = 0; i < 20; i++) ui.refreshAuto();
  await settle();
  for (let i = 0; i < 20; i++) ui.refreshAuto();
  await settle();
  assert.ok(calls.length <= 2, `查了 ${calls.length} 次`);
  const writes = els.accBodyIdentityHub.writes;
  ui.refresh();
  await settle();
  assert.equal(els.accBodyIdentityHub.writes, writes);
});

test("上一次没回来时切分类，会补查新分类", async () => {
  const { ui, calls, settle } = loadView();
  ui.refresh();
  ui.setFilter("gpt");
  await settle();
  assert.equal(calls.at(-1).filterPlatform, "gpt");
});
