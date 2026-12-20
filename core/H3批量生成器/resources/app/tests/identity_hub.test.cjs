"use strict";

/**
 * 统一身份账号池（IdentityHubManager）无头自动化测试（零弹窗 · 零正式版污染）
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const {
  IdentityHubManager,
  SANDBOX_PORT_START,
  SANDBOX_PORT_END,
} = require("../main/core/identity_hub_manager.cjs");
const { registerIdentityHubIpc } = require("../main/ipc/ipc_identity_hub.cjs");

async function run() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "h3-identity-hub-test-"));
  const storeFile = path.join(tmpRoot, "unified_accounts_sandbox.json");
  const fakeLegacyFile = path.join(tmpRoot, "fake_pro_accounts_meta.json");

  const fakeLegacyContent = JSON.stringify(
    {
      flowAccounts: [
        { email: "alpha@gmail.com", note: "老Flow主力", tier: "ultra", credits: 3600 },
      ],
      webSeats: [
        { profileDir: "rh_sandbox_1", note: "老RH积分号", coins: 150 },
      ],
    },
    null,
    2
  );
  fs.writeFileSync(fakeLegacyFile, fakeLegacyContent, "utf8");

  try {
    const mgr = new IdentityHubManager({
      sandboxRootDir: tmpRoot,
      storeFilePath: storeFile,
      legacyProMetaFile: fakeLegacyFile,
      idleTimeoutMs: 2000,
    });

    // 0. 启动时自动只读并入正式版 Flow 谷歌账号（Flow 账号即 Google 账号，直接出现在全部账号）
    const initList = mgr.listAccounts({ filterPlatform: "all" });
    assert.equal(initList.summary.total, 1, "启动时应自动并入正式版 Flow 谷歌账号");
    assert.equal(initList.accounts[0].type, "google_hub");
    assert.equal(initList.accounts[0].googleEmail, "alpha@gmail.com");
    assert.equal(initList.accounts[0].platforms.flow.bound, true);
    assert.equal(initList.accounts[0].platforms.flow.quota, 3600);

    // 1. 双轨账号创建 + 端口频段强隔离验证
    const rHub = mgr.createAccount({
      type: "google_hub",
      label: "全能主力 01",
      googleEmail: "main01@gmail.com",
    });
    assert.equal(rHub.ok, true);
    assert.equal(rHub.account.type, "google_hub");
    assert.ok(
      rHub.account.cdpPort >= SANDBOX_PORT_START && rHub.account.cdpPort <= SANDBOX_PORT_END,
      `端口必须在 ${SANDBOX_PORT_START}-${SANDBOX_PORT_END} 之间`
    );
    assert.ok(fs.existsSync(storeFile), "元数据必须原子落盘到沙盒专属文件");

    const rSingle = mgr.createAccount({
      type: "single_platform",
      singlePlatform: "rh",
      label: "RH 白嫖小号",
    });
    assert.equal(rSingle.ok, true);
    assert.equal(rSingle.account.platforms.rh.enabled, true);
    assert.equal(rSingle.account.platforms.flow.enabled, false);
    assert.notEqual(rSingle.account.cdpPort, rHub.account.cdpPort, "不同账号端口不可冲突");

    // 2. 平台级能力开通 + 平台级独立熔断验证
    mgr.togglePlatform(rHub.account.id, "flow", { enabled: true, bound: true, quota: 4200 });
    mgr.togglePlatform(rHub.account.id, "gpt", { enabled: true, bound: true });
    mgr.togglePlatform(rHub.account.id, "rh", { enabled: true, bound: true, quota: 200 });

    // 把全能号的 Flow 置为冷却，验证自动故障转移到其他可用 Flow 账号，且绝不影响同号 GPT / RH
    mgr.markPlatformCooldown(rHub.account.id, "flow", "rate_limit", 60000);
    const bestFlowAfterCooldown = mgr.selectBestAccountForPlatform("flow");
    assert.ok(bestFlowAfterCooldown && bestFlowAfterCooldown.id !== rHub.account.id, "Flow 冷却后应自动跳过该号并切到备用号");
    assert.equal(bestFlowAfterCooldown.googleEmail, "alpha@gmail.com", "应自动切到自动并入的 Flow 谷歌账号");
    const bestGpt = mgr.selectBestAccountForPlatform("gpt");
    const bestRh = mgr.selectBestAccountForPlatform("rh");
    assert.equal(bestGpt.id, rHub.account.id, "Flow 冷却绝不能影响同号 GPT");
    assert.equal(bestRh.id, rHub.account.id, "Flow 冷却绝不能影响同号 RH");

    // 3. 同账号多 Tab 并行调度 + RH 纯 Token 模式验证
    const tabFlow = mgr.acquirePlatformTab(rHub.account.id, "flow", { spawnBrowser: false });
    const tabGpt = mgr.acquirePlatformTab(rHub.account.id, "gpt", { spawnBrowser: false });
    const tabRh = mgr.acquirePlatformTab(rHub.account.id, "rh", { spawnBrowser: false });
    assert.equal(tabFlow.mode, "shared_browser_multi_tab");
    assert.equal(tabGpt.mode, "shared_browser_multi_tab");
    assert.deepEqual(tabGpt.activeTabs.sort(), ["flow", "gpt"]);
    assert.equal(tabRh.mode, "token_http_only", "RH 应走纯 Token 接口不占浏览器 Tab");
    mgr.releasePlatformTab(rHub.account.id, "flow");
    mgr.releasePlatformTab(rHub.account.id, "gpt");

    // 4. 正式版老 RH 席位只读镜像导入验证（原文件 0 字节改动；Flow 账号已在启动时自动并入去重）
    const imp = mgr.importFromLegacyReadOnly();
    assert.equal(imp.ok, true);
    assert.equal(imp.importedCount, 1);
    assert.equal(
      fs.readFileSync(fakeLegacyFile, "utf8"),
      fakeLegacyContent,
      "正式版 pro_accounts_meta.json 必须保持 100% 只读零修改"
    );

    // 5. 筛选统计与删除验证
    const listAll = mgr.listAccounts({ filterPlatform: "all" });
    assert.equal(listAll.summary.total, 4);
    assert.equal(listAll.summary.hubCount, 2);
    assert.equal(listAll.summary.singleCount, 2);

    const delRes = mgr.deleteAccount(rSingle.account.id);
    assert.equal(delRes.ok, true);
    assert.equal(mgr.listAccounts().summary.total, 3);

    // 6. IPC handle 风格参数解包契约测试（防 _evt/payload 错位导致“账号不存在”）
    const ipcMap = new Map();
    const fakeHandle = (ch, fn) => ipcMap.set(ch, fn);
    registerIdentityHubIpc({
      handle: fakeHandle,
      safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (t) => Buffer.from("enc:" + t, "utf8"),
        decryptString: (b) => Buffer.from(b).toString("utf8").replace(/^enc:/, ""),
      },
      app: { getPath: () => tmpRoot },
      sandboxRootDir: tmpRoot,
      legacyProMetaFile: fakeLegacyFile,
    });
    const ipcCreated = await ipcMap.get("h3:identityHubCreate")({
      type: "google_hub",
      label: "IPC实测号",
      googleEmail: "ipc@gmail.com",
    });
    assert.equal(ipcCreated.ok, true);
    assert.equal(ipcCreated.account.label, "IPC实测号");
    const ipcToggled = await ipcMap.get("h3:identityHubTogglePlatform")({
      id: ipcCreated.account.id,
      platform: "gpt",
      enabled: false,
      bound: false,
    });
    assert.equal(ipcToggled.ok, true, "IPC togglePlatform 不应报账号不存在");
    const ipcProbed = await ipcMap.get("h3:identityHubProbe")(ipcCreated.account.id);
    assert.equal(ipcProbed.ok, true, "IPC probe 不应报账号不存在");
    const ipcExecFlow = await ipcMap.get("h3:identityHubResolveExecParams")({ platform: "flow" });
    assert.equal(ipcExecFlow.ok, true, "IPC resolveExecutionParams(flow) 必须返回可执行参数包");
    assert.ok(ipcExecFlow.envOverrides && ipcExecFlow.envOverrides.H3_IDENTITY_HUB_USER_DATA_DIR);

    // 7. 账号卡 2FA TOTP 绑定、实时算码与绝不暴露明文密钥测试
    // 安全策略：加密不可用时拒绝保存 2FA 种子；测试注入假 safeStorage 模拟系统加密可用
    mgr.safeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (t) => Buffer.from("enc:" + t, "utf8"),
      decryptString: (b) => Buffer.from(b).toString("utf8").replace(/^enc:/, ""),
    };
    const bindTotp = await ipcMap.get("h3:identityHubSetTotp")({
      id: ipcCreated.account.id,
      secret: "GEZD GNBV GY3T QOJQ GEZD GNBV GY3T QOJQ",
    });
    assert.equal(bindTotp.ok, true);
    assert.equal(bindTotp.account.hasTotp, true);
    assert.equal(bindTotp.account.totpSecretEnc, undefined, "返回给渲染层的账号对象严禁暴露密钥原文");
    const liveTotp = await ipcMap.get("h3:identityHubGetTotp")(ipcCreated.account.id);
    assert.equal(liveTotp.ok, true);
    assert.match(liveTotp.code, /^\d{6}$/);

    const ipcDeleted = await ipcMap.get("h3:identityHubDelete")(ipcCreated.account.id);
    assert.equal(ipcDeleted.ok, true, "IPC delete 不应报账号不存在");

    console.log("PASS: identity_hub.test.cjs (8/8 suites passed, 0 Error)");
  } finally {
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    } catch {}
  }
}

run().catch((err) => {
  console.error("FAIL: identity_hub.test.cjs", err);
  process.exit(1);
});
