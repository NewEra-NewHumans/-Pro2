"use strict";

// [26.12.20.1] Google Vids 通道 + 后台检测/自动登录：通道解析、额度账本、密码加密、老账号迁移
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { normalizeChannelKeyword } = require("../main/core/prompt_and_audio.cjs");
assert.strictEqual(normalizeChannelKeyword("vids"), "vids");
assert.strictEqual(normalizeChannelKeyword("Google Vids"), "vids");
assert.strictEqual(normalizeChannelKeyword("google flow"), "flow");

// 主进程 parseDispatchChannels 源码守卫：vids_only 不能回退 web+api，混跑串不能丢 vids
const mainSrc = fs.readFileSync(path.join(__dirname, "..", "main.cjs"), "utf8");
assert.ok(mainSrc.includes('"vids"'), "main.cjs 应认识 vids 通道");
assert.ok(mainSrc.includes("getVidsCandidate"), "应有 Vids 选号");
assert.ok(mainSrc.includes("startVidsRealJob"), "应有 Vids 调度分发");
assert.ok(mainSrc.includes("isVidsOnlyGlobal"), "应有 vids 单开判断");

const {
  IdentityHubManager,
  PLATFORM_KEYS,
  vidsQuotaState,
  vidsCanAfford,
  defaultVidsLimit,
  ensureAccountPlatforms,
} = require("../main/core/identity_hub_manager.cjs");

assert.ok(PLATFORM_KEYS.includes("vids"), "Identity Hub 平台表应含 vids");

// 额度口径：促销期 25 条/月，2027-02 起 60 秒/月
assert.deepStrictEqual(defaultVidsLimit(Date.UTC(2026, 11, 20)), { limitMode: "clips", limitClips: 25, limitSeconds: 0 });
assert.deepStrictEqual(defaultVidsLimit(Date.UTC(2027, 2, 1)), { limitMode: "seconds", limitClips: 0, limitSeconds: 60 });
const _d = new Date(); const ledger = { monthKey: `${_d.getFullYear()}-${String(_d.getMonth() + 1).padStart(2, "0")}`, usedClips: 24, usedSeconds: 0, limitCustom: false };
assert.strictEqual(vidsQuotaState(ledger).remaining, 1);
assert.strictEqual(vidsCanAfford(ledger, 8), true);
ledger.usedClips = 25;
assert.strictEqual(vidsCanAfford(ledger, 8), false);

// 老账号迁移：没有 platforms.vids 时自动补齐，Flow 已打通则 Vids 直接可用
const oldAcc = {
  type: "google_hub",
  platforms: { flow: { enabled: true, bound: true, status: "ready" } },
};
ensureAccountPlatforms(oldAcc);
assert.ok(oldAcc.platforms.vids, "应补齐 vids 平台");
assert.strictEqual(oldAcc.platforms.vids.bound, true);
assert.strictEqual(oldAcc.platforms.vids.enabled, true);
assert.strictEqual(vidsQuotaState(oldAcc.platforms.vids).remaining, 25);

async function run() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "h3-vids-test-"));
  try {
    // 无 safeStorage：密码拒绝保存（绝不明文），不带密码建号正常
    const mgr = new IdentityHubManager({ sandboxRootDir: tmpRoot, workflowRootDir: tmpRoot });
    const bad = mgr.createAccount({ label: "无加密号", googleEmail: "a@example.com", password: "secret123" });
    assert.strictEqual(bad.ok, false, "无系统加密时应拒绝保存密码");
    const ok1 = mgr.createAccount({ label: "测试号", googleEmail: "b@example.com" });
    assert.strictEqual(ok1.ok, true);
    assert.strictEqual(ok1.account.hasPassword, false);
    assert.ok(ok1.account.platforms.vids, "新全能号应带 vids 平台");
    assert.strictEqual(ok1.account.platforms.vids.vidsQuota.remaining, 25);
    const id = ok1.account.id;

    // 扣额度/退回
    mgr.togglePlatform(id, "vids", { bound: true });
    let r = mgr.chargeVids(id, 8);
    assert.strictEqual(r.vidsQuota.remaining, 24);
    assert.strictEqual(r.vidsQuota.usedSeconds, 8);
    r = mgr.refundVids(id, 8);
    assert.strictEqual(r.vidsQuota.remaining, 25);
    assert.strictEqual(r.vidsQuota.usedSeconds, 0);
    // 手动改上限（AI Pro 500 秒）后跨月不被默认覆盖
    r = mgr.vidsQuotaAction(id, { action: "setLimit", limitMode: "seconds", limit: 500 });
    assert.strictEqual(r.vidsQuota.limitMode, "seconds");
    assert.strictEqual(r.vidsQuota.remaining, 500);
    r = mgr.vidsQuotaAction(id, { action: "reset" });
    assert.strictEqual(r.vidsQuota.usedClips, 0);

    // 有 safeStorage（假）：密码加密落盘、装饰层不回传密文、能解回
    const fakeSafe = {
      isEncryptionAvailable: () => true,
      encryptString: (s) => Buffer.from(`enc:${s}`, "utf8"),
      decryptString: (b) => b.toString("utf8").replace(/^enc:/, ""),
    };
    const mgr2 = new IdentityHubManager({ sandboxRootDir: tmpRoot, workflowRootDir: tmpRoot, safeStorage: fakeSafe });
    const ok2 = mgr2.createAccount({ label: "加密号", googleEmail: "c@example.com", password: "p@ss w0rd!" });
    assert.strictEqual(ok2.ok, true);
    assert.strictEqual(ok2.account.hasPassword, true);
    assert.strictEqual(ok2.account.passwordEnc, undefined, "渲染层不应拿到密码密文");
    const stored = mgr2.state.accounts.find((a) => a.id === ok2.account.id);
    assert.ok(String(stored.passwordEnc).startsWith("dpapi:"), "密码应以 dpapi: 加密落盘");
    assert.ok(!String(stored.passwordEnc).includes("p@ss"), "落盘不应含明文密码");
    assert.strictEqual(mgr2._decryptPassword(stored.passwordEnc), "p@ss w0rd!");

    // 登录检测：执行器缺失时如实报错，不假装成功
    const chk = await mgr2.checkLoginState(ok2.account.id, { autoLogin: true });
    assert.strictEqual(chk.ok, false);
    assert.ok(/account_login_runner/.test(chk.error));

    console.log("vids_channel_and_auto_login.test ok");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
