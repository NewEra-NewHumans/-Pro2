"use strict";

const assert = require("node:assert");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP_DIR = path.resolve(__dirname, "..");
const { IdentityHubManager } = require(path.join(APP_DIR, "main", "core", "identity_hub_manager.cjs"));
const dreaminaEngine = require(path.join(APP_DIR, "main", "dreamina_engine.cjs"));
const sandboxManager = require(path.join(APP_DIR, "main", "core", "sandbox_manager.cjs"));
const { attachRhWebSeatMethods } = require(path.join(APP_DIR, "main", "providers", "rh_web_seats.cjs"));
const { attachDreaminaProviderMethods } = require(path.join(APP_DIR, "main", "providers", "dreamina_provider.cjs"));
const { attachFlowRunnerMethods } = require(path.join(APP_DIR, "main", "providers", "flow_runner_provider.cjs"));
const { attachBrowserAndFlowSyncMethods } = require(path.join(APP_DIR, "main", "providers", "browser_and_flow_sync.cjs"));
const { createManualStudioController } = require(path.join(APP_DIR, "main", "manual_studio.cjs"));

function makeTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function runTests() {
  const tmpRoot = makeTmpDir("h3-accpool-fix-");
  const appDataDir = path.join(tmpRoot, "appdata");
  const wfRoot = path.join(tmpRoot, "wf");
  fs.mkdirSync(appDataDir, { recursive: true });
  fs.mkdirSync(wfRoot, { recursive: true });

  try {
    // 1. IdentityHubManager: P0-6 禁止静默换号 + P1-1 activeTabs 引用计数 + P1-2 删除老 Flow 不复活 + P1-7 Number(null)
    {
      const legacyProMeta = path.join(appDataDir, "pro_accounts_meta.json");
      fs.writeFileSync(
        legacyProMeta,
        JSON.stringify({
          flowAccounts: [
            { id: "leg_flow_unscanned", profileDir: "sandbox_1", email: "", status: "unknown", credits: null },
            { id: "leg_flow_ok", profileDir: "sandbox_2", email: "user2@example.com", status: "connected", credits: 100 },
          ],
          webSeats: [{ profileDir: "Profile 9", name: "OldRH9", coins: "80", connStatus: "connected" }],
        }),
        "utf8"
      );

      const hub = new IdentityHubManager({
        sandboxRootDir: path.join(tmpRoot, "hub_sandbox"),
        workflowRootDir: wfRoot,
        legacyProMetaFile: legacyProMeta,
      });

      // P1-7: credits: null + 未登录不应被误判为 bound=true, quota=0
      const unscanned = hub.state.accounts.find((a) => a.legacyFlowId === "leg_flow_unscanned");
      assert.ok(unscanned, "unscanned legacy flow should be imported");
      assert.strictEqual(unscanned.platforms.flow.quota, null, "P1-7: null credits must stay null, not 0");
      assert.strictEqual(unscanned.platforms.flow.bound, false, "P1-7: unscanned unlogged flow must not be bound=true");

      // P0-6: 显式传入不存在的 accountId 不得静默回退到其他账号
      const miss = hub.resolveExecutionParams("flow", { accountId: "non_existent_acc_id" });
      assert.strictEqual(miss.ok, false, "P0-6: explicit accountId miss must return ok=false, never hijack another account");

      // P1-1: activeTabs 引用计数
      const acc2 = hub.state.accounts.find((a) => a.legacyFlowId === "leg_flow_ok");
      hub.acquirePlatformTab(acc2.id, "flow", { spawnBrowser: false });
      hub.acquirePlatformTab(acc2.id, "flow", { spawnBrowser: false });
      const rel1 = hub.releasePlatformTab(acc2.id, "flow");
      assert.deepStrictEqual(rel1.activeTabs, ["flow"], "P1-1: first release must keep tab active while refcount > 0");
      const rel2 = hub.releasePlatformTab(acc2.id, "flow");
      assert.deepStrictEqual(rel2.activeTabs, [], "P1-1: second release must clear activeTabs");

      // P1-2: 删除老 Flow 同步来的账号后，再次 syncLegacyFlowAccounts 不可复活
      hub.deleteAccount(acc2.id);
      hub.syncLegacyFlowAccounts([{ id: "leg_flow_ok", profileDir: "sandbox_2", email: "user2@example.com", status: "connected", credits: 100 }]);
      const resurrected = hub.state.accounts.find((a) => a.legacyFlowId === "leg_flow_ok");
      assert.strictEqual(resurrected, undefined, "P1-2: deleted legacy flow account must not resurrect");

      // P0-3: importFromLegacyReadOnly 导入老 webSeats 保留 legacyProfileDir
      hub.importFromLegacyReadOnly();
      const importedRh = hub.state.accounts.find((a) => a.label === "OldRH9");
      assert.ok(importedRh, "OldRH9 should be imported");
      assert.strictEqual(importedRh.legacyProfileDir, "Profile 9", "P0-3: imported webSeat must retain legacyProfileDir");
    }

    // 2. P0-3 & P0-11: Identity Hub <-> RH Web Seats 同步 4 项修复与端口透传
    {
      const hub = new IdentityHubManager({
        sandboxRootDir: path.join(tmpRoot, "hub_sandbox_2"),
        workflowRootDir: wfRoot,
        legacyProMetaFile: path.join(appDataDir, "none.json"),
      });
      const c1 = hub.createAccount({ type: "google_hub", label: "EmptyShell", googleEmail: "empty@test.com" });
      const c2 = hub.createAccount({ type: "google_hub", label: "ReadyHub", googleEmail: "ready@test.com" });
      hub.togglePlatform(c2.account.id, "rh", { enabled: true, bound: true });
      const c3 = hub.createAccount({ type: "google_hub", label: "DisabledHub", googleEmail: "dis@test.com" });
      hub.togglePlatform(c3.account.id, "rh", { enabled: true, bound: true });
      hub.updateAccount(c3.account.id, { enabled: false });

      class MockEngine {
        constructor() {
          this.identityHubManager = hub;
          this.proMeta = { webSeats: [], protectedProfiles: [] };
          this.logs = [];
        }
        saveProMeta() {}
        syncToUserConfigJson() {}
        emitState() {}
        emitToast() {}
        getPublicState() {
          return { webSeats: this.proMeta.webSeats };
        }
      }
      attachRhWebSeatMethods(MockEngine.prototype, { isHeadlessTest: true });
      attachBrowserAndFlowSyncMethods(MockEngine.prototype, {
        app: null,
        BrowserWindow: null,
        session: null,
        shell: null,
        clipboard: null,
        APPDATA_DIR: appDataDir,
        WORKFLOW_ROOT_DIR: wfRoot,
        protectCookieForDisk: (v) => v,
        getQuitting: () => false,
        isHeadlessTest: true,
        smokeMode: false,
        isElectronRuntime: false,
      });

      const eng = new MockEngine();
      eng.syncIdentityHubRhSeatsToWebSeats();
      assert.strictEqual(eng.proMeta.webSeats.length, 1, "P0-3: only enabled+bound hub account may sync to webSeats");
      assert.strictEqual(eng.proMeta.webSeats[0].hubAccountId, c2.account.id);

      // P0-11: resolveRhSeatCustomStorage 透传 hub cdpPort
      const custom = eng.resolveRhSeatCustomStorage(c2.account.id);
      assert.ok(custom && custom.cdpPort >= 26000 && custom.cdpPort <= 26999, "P0-11: must return Identity Hub 26xxx cdpPort");

      // P0-3: 从 RH 坐席删除后联动关闭 rh.enabled，再同步不复活
      eng.updateWebSeatMeta({ profileDir: c2.account.id, remove: true });
      eng.syncIdentityHubRhSeatsToWebSeats();
      assert.strictEqual(eng.proMeta.webSeats.length, 0, "P0-3: removed identity_hub webSeat must not resurrect");
    }

    // 3. P0-7 & P1-4: Dreamina 无限模式 0 积分放行 + 原地保存防 running 死锁
    {
      const norm = dreaminaEngine.normalizeDreaminaAccount({ id: "d1", profileDir: "sandbox_1", credits: 0, creditsDetected: true, unlimitedAvailable: true, connStatus: "connected" });
      assert.strictEqual(norm.unlimitedAvailable, true, "P1-4: normalizeDreaminaAccount must keep unlimitedAvailable");

      const pickedUnlim = dreaminaEngine.pickAvailableDreaminaAccount([norm], Math.floor(Date.now() / 1000), { unlimitedMode: true });
      assert.ok(pickedUnlim && pickedUnlim.id === "d1", "P1-4: unlimitedMode=true must allow 0-credit unlimitedAvailable account");

      const blockedPaid = dreaminaEngine.pickAvailableDreaminaAccount([norm], Math.floor(Date.now() / 1000), { unlimitedMode: false });
      assert.strictEqual(blockedPaid, null, "P1-4: unlimitedMode=false must reject 0-credit account");

      class MockDrmEngine {
        constructor() {
          this.proMeta = { dreaminaAccounts: [norm] };
        }
        saveProMeta() {}
        syncToUserConfigJson() {}
        emitState() {}
      }
      attachDreaminaProviderMethods(MockDrmEngine.prototype, {
        WORKFLOW_ROOT_DIR: wfRoot,
        PYTHON_CMD: "python",
        resolveAssetFile: () => "",
        dreaminaEngine,
      });
      const dEng = new MockDrmEngine();
      const runningRef = dEng.proMeta.dreaminaAccounts[0];
      runningRef.running = 1;
      dEng.saveDreaminaAccounts({ accounts: [{ ...runningRef, note: "updated", running: 0 }] });
      assert.strictEqual(dEng.proMeta.dreaminaAccounts[0], runningRef, "P0-7: saveDreaminaAccounts must mutate in place");
      assert.strictEqual(dEng.proMeta.dreaminaAccounts[0].running, 1, "P0-7: running count must stay 1 while job active");
      runningRef.running = 0;
      assert.strictEqual(dEng.proMeta.dreaminaAccounts[0].running, 0, "P0-7: releasing job.acc must release pool slot");
    }

    // 4. P0-7 Flow syncFlowRuntimeOptions 原地更新防死锁
    {
      class MockFlowEngine {
        constructor() {
          this.proMeta = {
            flowAccounts: [{ id: "f1", profileDir: "sandbox_1", running: 1, coolUntil: 9999999999, _lastProjectUrl: "https://labs.google/fx/abc" }],
          };
        }
        saveProMeta() {}
        syncToUserConfigJson() {}
        emitState() {}
      }
      attachFlowRunnerMethods(MockFlowEngine.prototype, {
        WORKFLOW_ROOT_DIR: wfRoot,
        PYTHON_CMD: "python",
        LOCAL_API_TOKEN: "tok",
        calcFlowCreditCost: () => 20,
        resolveAssetFile: () => "",
      });
      const fEng = new MockFlowEngine();
      const origRef = fEng.proMeta.flowAccounts[0];
      fEng.syncFlowRuntimeOptions({
        explicitAccountsWrite: true,
        flowAccounts: [{ id: "f1", profileDir: "sandbox_1", credits: 880, running: 0 }],
      });
      assert.strictEqual(fEng.proMeta.flowAccounts[0], origRef, "P0-7: syncFlowRuntimeOptions must preserve object identity");
      assert.strictEqual(fEng.proMeta.flowAccounts[0].running, 1, "P0-7: must preserve active running=1");
      assert.strictEqual(fEng.proMeta.flowAccounts[0]._lastProjectUrl, "https://labs.google/fx/abc");
      assert.strictEqual(fEng.proMeta.flowAccounts[0].credits, 880);
    }

    // 5. P0-5 & P1-5 & P2-6: manual_studio 去重计数、互斥调度、expired 拦截、rh_web < 25 拦截、dreamina 统计
    {
      const hub = new IdentityHubManager({
        sandboxRootDir: path.join(tmpRoot, "hub_sandbox_3"),
        workflowRootDir: wfRoot,
        legacyProMetaFile: path.join(appDataDir, "none2.json"),
      });
      const hAcc = hub.createAccount({ type: "google_hub", label: "SharedFlow", googleEmail: "shared@test.com" });
      const rawAcc = hub.state.accounts.find((a) => a.id === hAcc.account.id);
      rawAcc.legacyFlowId = "leg_shared_1";
      rawAcc.legacyProfileDir = "sandbox_shared";
      hub.togglePlatform(rawAcc.id, "flow", { enabled: true, bound: true });

      const fakeEngine = {
        identityHubManager: hub,
        proMeta: {
          flowAccounts: [
            { id: "leg_shared_1", profileDir: "sandbox_shared", email: "shared@test.com", status: "connected", running: 0 },
            { id: "leg_expired_2", profileDir: "sandbox_exp", email: "exp@test.com", status: "expired", connStatus: "expired", running: 0 },
          ],
          webSeats: [
            { profileDir: "p_low", connStatus: "connected", coins: "10", running: 0, disabled: false, noBalance: false },
            { profileDir: "p_ok", connStatus: "connected", coins: "50", running: 0, disabled: false, noBalance: false },
          ],
          dreaminaAccounts: [
            { id: "drm_1", profileDir: "sandbox_1", connStatus: "connected", credits: 100, creditsDetected: true, unlimitedAvailable: false, running: 0, disabled: false },
          ],
          dreaminaSettings: { unlimitedMode: false },
        },
        accounts: [],
        getCurrentConfig: () => ({ perKey: 3 }),
      };

      const ctrl = createManualStudioController({
        engine: fakeEngine,
        appDataDir,
        workflowRootDir: wfRoot,
        resolveAssetFile: () => "",
        getMainWindow: () => null,
        workbenchExecToken: "tok",
        pythonCmd: "python",
      });
      const st = ctrl.getPublicState();
      ctrl.dispose();
      assert.strictEqual(st.accountStatus.flow.total, 2, "P0-5: Hub + non-mirrored expired legacy Flow total=2 (mirrored one deduplicated)");
      assert.strictEqual(st.accountStatus.flow.idle, 1, "P0-5 & P1-5: only non-expired hub account is idle (1)");
      assert.strictEqual(st.accountStatus.rh_web.idle, 1, "P1-5: rh_web must exclude seats with coins < 25");
      assert.deepStrictEqual(st.accountStatus.dreamina, { idle: 1, total: 1 }, "P1-5: accountStatus must include dreamina");
    }

    // 6. P2-4: 端口频段与避碰校验
    {
      const bands = sandboxManager.loadPortBands();
      assert.ok(bands.bands.rh_web && bands.bands.identity_hub, "P2-4: port_bands.json must register rh_web and identity_hub");
      const p1 = sandboxManager.allocateAccountPort("flow", "acc_a", "chrome");
      const p2 = sandboxManager.allocateAccountPort("flow", "acc_a", "chrome", new Set([p1]));
      assert.notStrictEqual(p1, p2, "P2-4: allocateAccountPort must probe next free port when collision occurs");
    }

    // 7. 静态源码契约验证（P0-8, P0-9, P0-10, P1-12）
    {
      const sbSrc = fs.readFileSync(path.join(APP_DIR, "main", "ipc", "ipc_storyboards.cjs"), "utf8");
      assert.ok(sbSrc.includes('regenArgs.push("--port"') && sbSrc.includes('regenArgs.push("--user-data-dir"'), "P0-8: storyboard regen must pass --port and --user-data-dir");

      const bfSrc = fs.readFileSync(path.join(APP_DIR, "main", "providers", "browser_and_flow_sync.cjs"), "utf8");
      assert.ok(bfSrc.includes("--user-data-dir=") && !bfSrc.includes("IndexOf($target"), "P0-9: process cleanup must use boundary regex");

      const hubSrc = fs.readFileSync(path.join(APP_DIR, "main", "core", "identity_hub_manager.cjs"), "utf8");
      assert.ok(hubSrc.includes('proc.on("error"'), "P0-10: _spawnChromeForAccount must handle proc error event");

      const hubViewSrc = fs.readFileSync(path.join(APP_DIR, "renderer", "views", "identity_hub_view.js"), "utf8");
      assert.ok(hubViewSrc.includes("function escJsAttr") && hubViewSrc.includes("oncontextmenu="), "P1-12 & P2-5: identity_hub_view must use escJsAttr and bind oncontextmenu");
    }

    console.log("PASS: account_pool_full_fix_261211.test.cjs (7/7 suites passed, 0 Error)");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
