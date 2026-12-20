"use strict";
// 回归测试：① Flow / 即梦手动任务，工作台关掉再打开后接着取结果，绝不重新提交；② RH-Enhanced 停止要说实话、不白花钱。
// 用真的后台进程（假执行器脚本）和假接口，不联网、不打开浏览器、不提交真实任务。
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { spawn, spawnSync } = require("node:child_process");

const APP_DIR = path.resolve(__dirname, "..");
const CORE_DIR = path.resolve(APP_DIR, "..", "..", "..");
const { createManualStudioController } = require(path.join(APP_DIR, "main", "manual_studio.cjs"));
const { DreaminaExtBridgeServer } = require(path.join(APP_DIR, "main", "core", "dreamina_ext_bridge.cjs"));
const { attachRhRunnerMethods } = require(path.join(APP_DIR, "main", "providers", "rh_runner_provider.cjs"));
const rhEnhancedEngine = require(path.join(APP_DIR, "main", "rh_enhanced_engine.cjs"));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, label, ms = 20000, dump = () => "") {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await sleep(25);
  }
  throw new Error(`等不到：${label} ${dump()}`);
}

// 假执行器：记一笔「提交」，边打印边等，跑完写成片。和真的一样用 runner_status.py
const FAKE_RUNNER = `
import sys, time, json, os
from pathlib import Path
import runner_status
a = sys.argv
def opt(k): return a[a.index(k) + 1] if k in a else ""
sf = Path(opt("--status-file")); root = Path(__file__).parent
collect = "--collect-only" in a
base = {"submitted": True, "projectUrl": "https://flow.test/project/abc", "pct": 52, "status": "生成中"}
runner_status.write_status(sf, {"done": False, **base})
runner_status.start(sf)
with (root / "log.txt").open("a", encoding="utf-8") as f: f.write(("collect " + opt("--project-url") if collect else "submit") + "\\n")
for i in range(int(os.environ.get("FAKE_TICKS", "12"))):
    print(f"tick ({55 + i}%)", flush=True); time.sleep(0.25)
Path(opt("--output")).write_bytes(b"x" * 9000)
runner_status.write_status(sf, {"done": True, "ok": True, "result": {"ok": True, "credits_spent": 7}})
print('DREAMINA_RESULT_JSON:{"ok": true, "credits_spent": 7}', flush=True)
`;

function makeRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "h3-restart-"));
  const core = path.join(root, "core");
  fs.mkdirSync(core, { recursive: true });
  fs.copyFileSync(path.join(CORE_DIR, "runner_status.py"), path.join(core, "runner_status.py"));
  for (const n of ["flow_runner.py", "dreamina_runner.py"]) fs.writeFileSync(path.join(core, n), FAKE_RUNNER);
  return root;
}
function makeEngine(extra = {}) {
  const engine = {
    proMeta: {
      webSeats: [{ profileDir: "P1", note: "网页1", connStatus: "connected", coins: "500", running: 0 }],
      flowAccounts: [{ id: "f1", profileDir: "F1", note: "F号", running: 0 }],
      dreaminaAccounts: [{ id: "d1", profileDir: "D1", note: "D号", browserType: "chrome", enabled: true, connStatus: "connected", running: 0 }],
      dreaminaSettings: { unlimitedMode: false },
    },
    settings: { configs: [] },
    accounts: [],
    getCurrentConfig: () => ({}),
    getChromeUserDataDir: () => "",
    fetchLiveRhSeatUserInfo: async () => ({ connStatus: "connected", token: "tok", rhCoins: "450", freeVideoRemaining: 0 }),
    cloudCancels: [],
    _cancelCloudTask: (j) => engine.cloudCancels.push(j.taskId),
    saveProMeta() {},
    log() {},
    ...extra,
  };
  return engine;
}
const open = (root, engine) =>
  createManualStudioController({ engine, workflowRootDir: root, workbenchExecToken: "t", calcFlowCreditCost: () => 24, shell: {}, dialog: null, mainWindow: null });
const taskOf = (ctrl, id) => ctrl.getPublicState().tasks.find((t) => t.id === id);
const readLog = (root) => fs.readFileSync(path.join(root, "core", "log.txt"), "utf8").trim().split("\n");
const historyOf = (root) => path.join(root, "workspace_data", "manual_outputs", "history.json");
const cleanup = (root) => fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });

// 在另一个进程里开「工作台」提交任务，等执行器跑起来后整个进程退出，和真的关掉软件一样。
// 用真正的 python.exe：Windows 会把直接启动的程序跟着一起关掉，只有这样才测得出来
const PYTHON = spawnSync("python", ["-c", "import sys;print(sys.executable)"], { encoding: "utf8", windowsHide: true }).stdout.trim();
process.env.H3_PYTHON_PATH = PYTHON;
if (process.argv[2] === "--child") {
  const [, , , root, engineKey] = process.argv;
  const ctrl = open(root, makeEngine());
  ctrl.submitTask({ engine: engineKey, mode: "video", prompt: "p", images: [], params: { duration: 8 } });
  until(() => fs.existsSync(path.join(root, "core", "log.txt")), "执行器启动").then(() => process.exit(0), () => process.exit(1));
  return;
}
function submitThenQuit(root, engineKey) {
  const r = spawnSync(process.execPath, [__filename, "--child", root, engineKey], { windowsHide: true, encoding: "utf8", timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(fs.readFileSync(historyOf(root), "utf8"))[0];
}

for (const [engineKey, spendKey, spend] of [["flow", "flowPoints", 24], ["dreamina", "dreaminaCredits", 7]]) {
  test(`${engineKey}：工作台关掉再打开，接着取到成片，没有第二次提交`, { timeout: 60000 }, async () => {
    const root = makeRoot();
    const saved = submitThenQuit(root, engineKey);
    assert.equal(saved.status, "生成中");
    const engine = makeEngine();
    const ctrl = open(root, engine);
    try {
      assert.equal(taskOf(ctrl, saved.id).status, "生成中");
      const acc = engineKey === "flow" ? engine.proMeta.flowAccounts[0] : engine.proMeta.dreaminaAccounts[0];
      await until(() => acc.running === 1, "接着占用原账号，不让新任务挤进来");
      await until(() => taskOf(ctrl, saved.id).status !== "生成中", "续接结束", 25000);
      const t = taskOf(ctrl, saved.id);
      assert.equal(t.status, "已完成", t.stageLabel);
      assert.ok(fs.statSync(t.outputPath).size > 4096);
      assert.deepEqual(readLog(root), ["submit"]);
      assert.equal(t.spend[spendKey], spend);
      await until(() => acc.running === 0, "释放账号");
      assert.deepEqual(fs.readdirSync(path.join(path.dirname(historyOf(root)), ".runner_status")), [], "用完的状态文件要清掉");
    } finally {
      ctrl.dispose();
      cleanup(root);
    }
  });
}

test("不重启的正常流程：进度、花费、报错和停止都照旧", { timeout: 60000 }, async () => {
  const root = makeRoot();
  const ctrl = open(root, makeEngine());
  const sub = (engine) => ctrl.submitTask({ engine, mode: "video", prompt: "p", images: [], params: { duration: 8 } }).task.id;
  try {
    const d = sub("dreamina");
    const f = sub("flow");
    await until(() => /Flow 生成中 \(\d+%\)/.test(taskOf(ctrl, f).stageLabel), "看得到进度");
    await until(() => [d, f].every((id) => taskOf(ctrl, id).status === "已完成"), "完成");
    assert.equal(taskOf(ctrl, d).spend.dreaminaCredits, 7);

    const stopped = sub("flow");
    await until(() => /Flow 生成中/.test(taskOf(ctrl, stopped).stageLabel), "在跑");
    const pid = JSON.parse(fs.readFileSync(taskOf(ctrl, stopped).remote.statusFile, "utf8")).pid;
    ctrl.cancelTask(stopped);
    await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, "真正的执行器也要退出");
    assert.equal(taskOf(ctrl, stopped).status, "已取消");

    fs.writeFileSync(path.join(root, "core", "flow_runner.py"), "import sys\nprint('FLOW_CDP_BUSY: x', file=sys.stderr)\nsys.exit(2)\n");
    const bad = sub("flow");
    await until(() => taskOf(ctrl, bad).status === "失败", "失败");
    assert.match(taskOf(ctrl, bad).error, /请先关闭正在运行的普通 Chrome/);
  } finally {
    ctrl.dispose();
    cleanup(root);
  }
});

test("重启后点停止：真的结束后台执行器", { timeout: 60000 }, async () => {
  const root = makeRoot();
  process.env.FAKE_TICKS = "200";
  const saved = submitThenQuit(root, "flow");
  delete process.env.FAKE_TICKS;
  const ctrl = open(root, makeEngine());
  try {
    await until(() => /接着等结果/.test(taskOf(ctrl, saved.id).stageLabel), "接上");
    const pid = JSON.parse(fs.readFileSync(saved.remote.statusFile, "utf8")).pid;
    process.kill(pid, 0);
    ctrl.cancelTask(saved.id);
    await until(() => taskOf(ctrl, saved.id).status === "已取消", "停止");
    await until(() => { try { process.kill(pid, 0); return false; } catch { return true; } }, "执行器退出");
  } finally {
    ctrl.dispose();
    cleanup(root);
  }
});

// 电脑关机：状态文件停在很久以前，进程号可能已经是别人的
function deadHistory(root, engineKey, st) {
  const dir = path.dirname(historyOf(root));
  fs.mkdirSync(dir, { recursive: true });
  const statusFile = path.join(dir, "st.json");
  fs.writeFileSync(statusFile, JSON.stringify({ pid: process.pid, done: false, ...st }));
  fs.utimesSync(statusFile, new Date(1e12), new Date(1e12));
  const remote = { kind: "runner", statusFile, outPath: path.join(dir, "o.mp4"), accountId: engineKey === "flow" ? "f1" : "d1", browserArgs: ["--profile-dir", "F1"] };
  fs.writeFileSync(historyOf(root), JSON.stringify([{ id: "t1", engine: engineKey, mode: "video", prompt: "p", images: [], params: {}, status: "生成中", createdAt: 1, remote }]));
}
async function withFastTimers(fn) {
  const real = global.setTimeout;
  global.setTimeout = (f, ms, ...a) => real(f, (Number(ms) || 0) / 50, ...a);
  try { return await fn(); } finally { global.setTimeout = real; }
}

test("电脑关过机：Flow 回原项目取成片；没提交过的说清楚没扣费；即梦提醒先去网页看", { timeout: 90000 }, async () => {
  for (const [engineKey, st, status, re] of [
    ["flow", { submitted: true, projectUrl: "https://flow.test/project/abc", pct: 60 }, "已完成", /生成完成/],
    ["flow", { pct: 25 }, "已中断", /还没提交.*可以直接重跑/],
    ["dreamina", { status: "生成中", pct: 60 }, "已中断", /可能已经提交并扣费.*确认没有再重跑/],
  ]) {
    const root = makeRoot();
    deadHistory(root, engineKey, st);
    const ctrl = open(root, makeEngine());
    try {
      await withFastTimers(() => until(() => taskOf(ctrl, "t1").status !== "生成中", "结束", 1500000, () => taskOf(ctrl, "t1").stageLabel));
      assert.equal(taskOf(ctrl, "t1").status, status, taskOf(ctrl, "t1").stageLabel);
      assert.match(taskOf(ctrl, "t1").stageLabel, re);
      const log = path.join(root, "core", "log.txt");
      assert.deepEqual(fs.existsSync(log) ? readLog(root) : [], status === "已完成" ? ["collect https://flow.test/project/abc"] : []);
    } finally {
      ctrl.dispose();
      cleanup(root);
    }
  }
});

// ---------- 即梦浏览器插件 ----------
function post(port, p, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: p, method: "POST", headers: { "Content-Type": "application/json" } }, (res) => {
      let s = "";
      res.on("data", (d) => (s += d));
      res.on("end", () => resolve(JSON.parse(s)));
    });
    req.on("error", reject);
    req.end(JSON.stringify(body));
  });
}
const extHistory = (root) => {
  fs.mkdirSync(path.dirname(historyOf(root)), { recursive: true });
  fs.writeFileSync(historyOf(root), JSON.stringify([{ id: "e1", engine: "dreamina", mode: "video", prompt: "p", images: [], params: {}, status: "排队中", createdAt: 1,
    remote: { kind: "ext", workerId: "w1", jobId: "dmj_old", outPath: path.join(root, "e.mp4") } }]));
};

test("即梦插件：重启后照原编号接回，不重新派发；插件说手上没有了就如实中断", { timeout: 60000 }, async () => {
  for (const alive of [true, false]) {
    const root = makeRoot();
    extHistory(root);
    const bridge = new DreaminaExtBridgeServer({ port: 0, fetchImpl: async () => ({ ok: true, status: 200, headers: new Map(), arrayBuffer: async () => new ArrayBuffer(200000) }) });
    const port = await bridge.start();
    const engine = makeEngine({ dreaminaExtBridge: bridge });
    const ctrl = open(root, engine);
    const beat = () => post(port, "/bridge/heartbeat", { workerId: "w1", pageReady: true, busy: alive, currentJobId: alive ? "dmj_old" : "" });
    try {
      await until(() => bridge.jobs.has("dmj_old"), "接回");
      for (let i = 0; i < 4; i++) assert.equal((await beat()).job, null, "绝不能再派一次");
      if (alive) {
        assert.equal((await post(port, "/bridge/progress", { jobId: "dmj_old", pct: 70, status: "生成中", stageLabel: "x" })).ok, true);
        await post(port, "/bridge/complete", { jobId: "dmj_old", ok: true, videoUrl: "https://cdn.test/v.mp4" });
      }
      await until(() => ["已完成", "已中断", "失败"].includes(taskOf(ctrl, "e1").status), "结束");
      assert.equal(taskOf(ctrl, "e1").status, alive ? "已完成" : "已中断", taskOf(ctrl, "e1").stageLabel);
      if (!alive) assert.match(taskOf(ctrl, "e1").stageLabel, /历史记录.*确认没有再重跑/);
    } finally {
      ctrl.dispose();
      await bridge.stop();
      cleanup(root);
    }
  }
});

// ---------- RH-Enhanced 停止 ----------
function fakeRh(st) {
  const calls = [];
  const real = global.fetch;
  global.fetch = async (url, opt = {}) => {
    const u = String(url);
    calls.push(u);
    const json = (o) => ({ ok: true, status: 200, json: async () => o });
    if (u.endsWith("/v2/models")) return json({ code: 1 });
    if (u.endsWith("/prepare")) return json({ code: 0, data: { prepareToken: "pt", feePreview: { free: false } } });
    if (u.endsWith("/commit")) {
      await sleep(st.commitDelay || 0);
      if (opt.signal && opt.signal.aborted) throw new Error("aborted");
      return json({ code: 0, data: { taskId: "5001" } });
    }
    if (u.endsWith("/task/cancel")) {
      if (st.canCancel) st.status = "CANCELLED";
      return json({ code: st.canCancel ? 0 : 500 });
    }
    if (u.endsWith("/batchStatus")) {
      return json({ code: 0, data: [{ taskId: "5001", taskStatus: st.status, outputList: st.status === "SUCCESS" ? [{ fileUrl: "https://cdn.test/o.mp4" }] : [] }] });
    }
    if (u.startsWith("https://cdn.test/")) return { ok: true, status: 200, arrayBuffer: async () => new ArrayBuffer(9000) };
    throw new Error(`没有预料到的请求：${u}`);
  };
  return { calls, count: (s) => calls.filter((c) => c.endsWith(s)).length, restore: () => (global.fetch = real) };
}
const ENH = { engine: "rh_enhanced", mode: "video", prompt: "p", images: [], params: { duration: 8 } };

test("RH-Enhanced 停止：云端能停就停；停不掉就照实说，并把片子收回来；再点一次才真放弃", { timeout: 90000 }, async () => {
  const root = makeRoot();
  const st = { status: "RUNNING", canCancel: true, commitDelay: 0 };
  const rh = fakeRh(st);
  const ctrl = open(root, makeEngine());
  try {
    await withFastTimers(async () => {
      const a = ctrl.submitTask(ENH).task.id;
      await until(() => taskOf(ctrl, a).remote, "接单");
      ctrl.cancelTask(a);
      await until(() => taskOf(ctrl, a).status === "已取消", "停下");
      assert.match(taskOf(ctrl, a).stageLabel, /云端也停了/);

      // 正在提交的那一刻点停止：提交不能掐断，否则钱花了编号却丢了
      Object.assign(st, { status: "RUNNING", canCancel: false, commitDelay: 300 });
      const b = ctrl.submitTask(ENH).task.id;
      await until(() => rh.count("/commit") === 2, "提交中");
      ctrl.cancelTask(b);
      await until(() => /云端停不掉/.test(taskOf(ctrl, b).stageLabel), "如实说明");
      assert.equal(taskOf(ctrl, b).status, "生成中");
      st.status = "SUCCESS";
      await until(() => taskOf(ctrl, b).status === "已完成", "补收成片");
      assert.equal(taskOf(ctrl, b).spend.taskId, "5001");
      assert.equal(rh.count("/commit"), 2, "补收不能重新提交");

      Object.assign(st, { status: "RUNNING", commitDelay: 0 });
      const c = ctrl.submitTask(ENH).task.id;
      await until(() => taskOf(ctrl, c).remote, "接单");
      ctrl.cancelTask(c);
      await until(() => /^云端停不掉.*RH-Enhanced/.test(taskOf(ctrl, c).stageLabel), "接着等");
      ctrl.cancelTask(c);
      await until(() => taskOf(ctrl, c).status === "已取消", "放弃");
      assert.match(taskOf(ctrl, c).stageLabel, /照常扣费.*5001/);
      assert.doesNotMatch(fs.readFileSync(historyOf(root), "utf8"), /Bearer|"tok"/, "登录凭证不能落盘");
    });
  } finally {
    ctrl.dispose();
    rh.restore();
    cleanup(root);
  }
});

test("RH-Enhanced：工作台重启后凭编号接着取，不重新提交", { timeout: 60000 }, async () => {
  const root = makeRoot();
  fs.mkdirSync(path.dirname(historyOf(root)), { recursive: true });
  fs.writeFileSync(historyOf(root), JSON.stringify([{ ...ENH, id: "r1", status: "生成中", createdAt: 1,
    remote: { taskId: "5001", baseUrl: "https://www.runninghub.ai", profileDir: "P1", userDataDir: "", outPath: path.join(root, "r.mp4"), coinsBefore: 500 } }]));
  const rh = fakeRh({ status: "SUCCESS" });
  const ctrl = open(root, makeEngine());
  try {
    await withFastTimers(() => until(() => taskOf(ctrl, "r1").status === "已完成", "续接"));
    assert.equal(rh.count("/commit"), 0);
    assert.equal(taskOf(ctrl, "r1").spend.consumeCoins, 50);
  } finally {
    ctrl.dispose();
    rh.restore();
    cleanup(root);
  }
});

test("批量里停止 RH-Enhanced：停不掉的成片在后台收回，不覆盖重跑的新版本", { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "h3-enh-batch-"));
  const st = { status: "SUCCESS", canCancel: false };
  const rh = fakeRh(st);
  class Eng {}
  attachRhRunnerMethods(Eng.prototype, { H3StudioRunnerEngine: Eng, rhEnhancedEngine, resolveAssetFile: () => "" });
  const e = new Eng();
  const records = [];
  Object.assign(e, {
    outputDir: dir, jobs: [], log() {}, emitToast() {}, emitState() {}, _segCtx: () => null,
    getChromeUserDataDir: () => "", fetchLiveRhSeatUserInfo: async () => ({ rhCoins: "440" }),
    nextOutputFileName: (n) => (fs.existsSync(path.join(dir, `${n}.mp4`)) ? `${n}-2.mp4` : `${n}.mp4`),
    getVersions: () => fs.readdirSync(dir), saveCoinRecord: (...a) => records.push(a),
  });
  try {
    fs.writeFileSync(path.join(dir, "1-1.mp4"), "new version");
    const seg = { name: "1-1", status: "已停止" };
    const job = { seg, acc: { profileDir: "P1" }, taskId: "5001", baseUrl: "https://www.runninghub.ai", authHeaders: {}, isFree: false, coinsBefore: 500, enhancedOutputDir: dir };
    await withFastTimers(() => e._settleStoppedRhEnhanced(job, "网页1"));
    assert.equal(fs.readFileSync(path.join(dir, "1-1.mp4"), "utf8"), "new version");
    assert.equal(fs.statSync(path.join(dir, "1-1-2.mp4")).size, 9000);
    assert.equal(records[0][1].consumeCoins, 60);
    assert.equal(seg.status, "已完成");
    assert.equal(rh.count("/commit"), 0);
  } finally {
    rh.restore();
    cleanup(dir);
  }
});
