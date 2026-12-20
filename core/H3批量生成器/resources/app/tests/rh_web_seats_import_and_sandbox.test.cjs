"use strict";

/**
 * RunningHub 网页账号池：首次导入防 isHeadlessTest 报错 + 内置独立沙盒共存无头回归测试
 */

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { attachRhWebSeatMethods } = require("../main/providers/rh_web_seats.cjs");
const { attachBrowserAndFlowSyncMethods } = require("../main/providers/browser_and_flow_sync.cjs");

function makeDummyRhJwt(sub = "1987654321012345678", exp = Math.floor(Date.now() / 1000) + 86400 * 7) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ sub, userRegion: "CN", exp })).toString("base64url");
  return `${header}.${payload}.dummy_signature_for_unit_test_123456`;
}

function createMockEngine(tmpRoot) {
  const chromeRoot = path.join(tmpRoot, "chrome_user_data");
  fs.mkdirSync(path.join(chromeRoot, "Profile 1", "Local Storage", "leveldb"), { recursive: true });
  fs.writeFileSync(
    path.join(chromeRoot, "Local State"),
    JSON.stringify({
      profile: {
        info_cache: {
          "Profile 1": { name: "用户1", user_name: "u1@example.com" },
        },
      },
    }),
    "utf8"
  );

  class MockEngine {
    constructor() {
      this.proMeta = {
        customChromeUserDataDir: chromeRoot,
        webSeats: [],
        protectedProfiles: [],
        autoClaimDailyBonus: false,
      };
      this._savedCount = 0;
      this._emittedCount = 0;
      this._logs = [];
      this._toasts = [];
    }
    getDefaultChromeUserDataDir() {
      return chromeRoot;
    }
    getChromeUserDataDir() {
      return chromeRoot;
    }
    getTodayDateKey() {
      return "2026-12-02";
    }
    refreshQueuePredictedChannels() {}
    saveProMeta() {
      this._savedCount += 1;
    }
    syncToUserConfigJson() {}
    emitState() {
      this._emittedCount += 1;
      // 模拟真实 main.cjs 行为：emitState 内部会触发 getPublicState -> getPublicWebSeats
      return this.getPublicState();
    }
    getPublicState() {
      return {
        webSeats: this.getPublicWebSeats(),
      };
    }
    log(msg) {
      this._logs.push(String(msg || ""));
    }
    emitToast(msg, type) {
      this._toasts.push({ msg, type });
    }
  }

  attachBrowserAndFlowSyncMethods(MockEngine.prototype, {
    app: null,
    BrowserWindow: null,
    session: null,
    shell: null,
    APPDATA_DIR: tmpRoot,
    WORKFLOW_ROOT_DIR: tmpRoot,
    protectCookieForDisk: (v) => v,
    getQuitting: () => false,
    isHeadlessTest: true,
    smokeMode: true,
    isElectronRuntime: false,
    PYTHON_CMD: "python",
    LOCAL_API_TOKEN: "test-token",
  });
  attachRhWebSeatMethods(MockEngine.prototype, { isHeadlessTest: true });

  return { engine: new MockEngine(), chromeRoot };
}

(async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "h3-rh-webseat-test-"));
  try {
    const { engine } = createMockEngine(tmpRoot);

    // 1. 首次导入新 Chrome 分身（不含 _v4Checked），验证绝不抛出 ReferenceError: isHeadlessTest is not defined
    const st1 = engine.saveWebSeatsSelection({
      selectedProfiles: ["Profile 1"],
      protectedProfiles: [],
    });
    assert.strictEqual(st1.webSeats.length, 1, "首次导入应成功写入 1 个 Chrome 分身");
    assert.strictEqual(st1.webSeats[0].profileDir, "Profile 1");
    assert.strictEqual(st1.webSeats[0].isSandbox, false);

    // 2. 切换 autoClaimDailyBonus 从 false -> true，验证不抛 ReferenceError
    const stToggle = engine.saveWebSeatsSelection({ autoClaimDailyBonus: true });
    assert.strictEqual(stToggle.webSeats.length, 1);

    // 3. 连续新建 2 个工作台内置独立沙盒账号
    const sb1 = engine.createRhWebSandboxSeat({});
    const sb2 = engine.createRhWebSandboxSeat({ label: "测试独立号B" });
    assert.strictEqual(sb1.ok, true);
    assert.strictEqual(sb1.seat.profileDir, "rh_sandbox_1");
    assert.strictEqual(sb1.seat.isSandbox, true);
    assert.strictEqual(fs.existsSync(sb1.seat.userDataDir), true, "内置沙盒 1 目录应已自动创建");
    assert.strictEqual(sb2.seat.profileDir, "rh_sandbox_2");
    assert.strictEqual(sb2.seat.name, "测试独立号B");
    assert.strictEqual(fs.existsSync(sb2.seat.userDataDir), true, "内置沙盒 2 目录应已自动创建");
    assert.notStrictEqual(sb1.seat.userDataDir, sb2.seat.userDataDir, "两个内置沙盒必须物理目录隔离");

    // 4. 验证 resolveChromeProfileLaunchTarget 正确指向独立沙盒目录 + Default
    const target1 = engine.resolveChromeProfileLaunchTarget("rh_sandbox_1");
    assert.strictEqual(target1.isSandbox, true);
    assert.strictEqual(target1.isCustomUserDataDir, true);
    assert.strictEqual(target1.profileDirName, "Default");
    assert.strictEqual(path.resolve(target1.userDataDir), path.resolve(sb1.seat.userDataDir));

    // 5. 再次执行 Chrome 扫描导入保存，验证已建的 2 个内置独立沙盒完整保留、绝不被覆盖删除
    const st2 = engine.saveWebSeatsSelection({
      selectedProfiles: ["Profile 1"],
      protectedProfiles: [],
    });
    const dirs = st2.webSeats.map((s) => s.profileDir).sort();
    assert.deepStrictEqual(dirs, ["Profile 1", "rh_sandbox_1", "rh_sandbox_2"], "扫描 Chrome 导入必须保留内置独立沙盒账号");

    // 6. 在 rh_sandbox_1 的 Default/Local Storage/leveldb 写入模拟 RH JWT，验证 inspectProfileRhSession 透明读取
    const sb1LsDir = path.join(sb1.seat.userDataDir, "Default", "Local Storage", "leveldb");
    fs.mkdirSync(sb1LsDir, { recursive: true });
    const jwt = makeDummyRhJwt();
    fs.writeFileSync(
      path.join(sb1LsDir, "000003.log"),
      `https://www.runninghub.ai {"id":"1987654321012345678","email":"sandbox1@test.com","nickName":"SB1","pointBalance":120} ${jwt}`,
      "utf8"
    );
    const inspected = engine.inspectProfileRhSession(engine.getChromeUserDataDir(), "rh_sandbox_1", true);
    assert.strictEqual(inspected.connStatus, "connected", "应从独立沙盒目录自动识别 RH 登录状态");
    assert.strictEqual(inspected.rhCoins, "120");
    assert.ok(inspected.rhAccountLabel.includes("sandbox1@test.com"));

    // 6b. 验证 watchRhWebSeatLogin 在检测到登录落盘后自动触发 verifyWebSeatsConnection 并自动停止监听
    let autoVerifiedProfile = "";
    const origVerify = engine.verifyWebSeatsConnection.bind(engine);
    engine.verifyWebSeatsConnection = async ({ profileDir }) => {
      autoVerifiedProfile = profileDir;
      return engine.getPublicState();
    };
    engine.watchRhWebSeatLogin("rh_sandbox_1", null, { intervalMs: 800, maxDurationMs: 5000 });
    await new Promise((r) => setTimeout(r, 1050));
    engine.verifyWebSeatsConnection = origVerify;
    assert.strictEqual(autoVerifiedProfile, "rh_sandbox_1", "watchRhWebSeatLogin 应自动检测登录落盘并触发同步");
    assert.strictEqual(engine._rhLoginWatchers.has("rh_sandbox_1"), false, "触发同步后应自动清理轮询器防泄漏");

    // 7. 源码静态契约校验（防 main.cjs 再次漏传 isHeadlessTest）
    const appDir = path.resolve(__dirname, "..");
    const mainSrc = fs.readFileSync(path.join(appDir, "main.cjs"), "utf8");
    const preloadSrc = fs.readFileSync(path.join(appDir, "preload.cjs"), "utf8");
    const htmlSrc = fs.readFileSync(path.join(appDir, "index.html"), "utf8");
    const studioCoreSrc = fs.readFileSync(path.join(appDir, "renderer", "modules", "studio_core.js"), "utf8");
    assert.ok(/attachRhWebSeatMethods\(H3StudioRunnerEngine\.prototype,\s*\{\s*isHeadlessTest\s*\}\)/.test(mainSrc), "main.cjs 必须向 attachRhWebSeatMethods 注入 isHeadlessTest");
    assert.ok(mainSrc.includes('handle("h3:createRhWebSandboxSeat"'), "main.cjs 必须注册 h3:createRhWebSandboxSeat");
    assert.ok(preloadSrc.includes("createRhWebSandboxSeat:"), "preload.cjs 必须暴露 createRhWebSandboxSeat");
    assert.ok(htmlSrc.includes('onclick="addRhWebSandboxSeat()"'), "index.html 必须包含内置独立账号入口按钮");
    assert.ok(/scanChromeProfiles:\s*\(payload\)\s*=>\s*invokeRpc\("h3:scanChromeProfiles",\s*payload\)/.test(studioCoreSrc), "studio_core.js 必须透传 scanChromeProfiles payload");

    console.log("✅ All RH web seat import & built-in sandbox tests passed!");
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  }
})().catch((err) => {
  console.error("❌ rh_web_seats_import_and_sandbox.test.cjs failed:", err);
  process.exit(1);
});
