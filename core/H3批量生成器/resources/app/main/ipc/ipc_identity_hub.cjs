"use strict";

/**
 * 统一身份账号池（Identity Hub）IPC 桥接模块（沙盒独立版）
 */

const path = require("node:path");
const { IdentityHubManager } = require("../core/identity_hub_manager.cjs");

function registerIdentityHubIpc({
  handle = null,
  ipcMain = null,
  app,
  safeStorage = null,
  sandboxRootDir,
  workflowRootDir = "",
  legacyProMetaFile = "",
  chromeExeResolver = null,
  pythonCmd = "",
  execToken = "",
} = {}) {
  const userDataDir =
    app && typeof app.getPath === "function"
      ? app.getPath("userData")
      : path.join(String(sandboxRootDir || process.cwd()), ".sandbox_runtime");

  const storeFilePath = path.join(userDataDir, "unified_accounts_sandbox.json");
  const manager = new IdentityHubManager({
    sandboxRootDir,
    workflowRootDir,
    storeFilePath,
    legacyProMetaFile,
    chromeExeResolver,
    safeStorage,
    pythonCmd,
    execToken,
  });

  const reg = (channel, fn) => {
    // main.cjs 的 handle() 已剥离 Electron event，直接传入 (payload)
    if (typeof handle === "function") return handle(channel, (payload) => fn(payload));
    if (ipcMain && typeof ipcMain.handle === "function") {
      return ipcMain.handle(channel, (_evt, payload) => fn(payload));
    }
  };

  reg("h3:identityHubList", async (payload = {}) => {
    await manager.warmLoginState({ force: Boolean(payload && payload.forceProbe) });
    return manager.listAccounts(payload || {});
  });

  reg("h3:identityHubCreate", async (payload = {}) => {
    return manager.createAccount(payload || {});
  });

  reg("h3:identityHubUpdate", async (payload = {}) => {
    const { id, patch } = payload || {};
    return manager.updateAccount(id, patch || {});
  });

  reg("h3:identityHubDelete", async (payload = {}) => {
    const id = typeof payload === "string" ? payload : payload && payload.id;
    return manager.deleteAccount(id);
  });

  reg("h3:identityHubTogglePlatform", async (payload = {}) => {
    const { id, platform, enabled, bound, tier, quota } = payload || {};
    return manager.togglePlatform(id, platform, { enabled, bound, tier, quota });
  });

  reg("h3:identityHubOpenOnboarding", async (payload = {}) => {
    const { id, targetPlatform } = payload || {};
    return manager.openOnboardingWindow(id, { targetPlatform });
  });

  reg("h3:identityHubProbe", async (payload = {}) => {
    const id = typeof payload === "string" ? payload : payload && payload.id;
    return manager.probeAccountPlatforms(id);
  });

  reg("h3:identityHubImportLegacy", async () => {
    return manager.importFromLegacyReadOnly();
  });

  reg("h3:identityHubSetCooldown", async (payload = {}) => {
    const { id, platform, reason, durationMs } = payload || {};
    return manager.markPlatformCooldown(id, platform, reason, durationMs);
  });

  reg("h3:identityHubCloseBrowser", async (payload = {}) => {
    const id = typeof payload === "string" ? payload : payload && payload.id;
    return manager.closeBrowser(id);
  });

  reg("h3:identityHubResolveExecParams", async (payload = {}) => {
    const { platform, accountId, profileDir, googleEmail } = payload || {};
    return manager.resolveExecutionParams(platform || "gpt", { accountId, profileDir, googleEmail });
  });

  reg("h3:identityHubSetTotp", async (payload = {}) => {
    const { id, secret } = payload || {};
    return manager.setAccountTotp(id, secret || "");
  });

  reg("h3:identityHubGetTotp", async (payload = {}) => {
    const id = typeof payload === "string" ? payload : payload && payload.id;
    return manager.getAccountTotp(id);
  });

  reg("h3:identityHubCheckLogin", async (payload = {}) => {
    const { id, autoLogin, platforms } = payload || {};
    if (!id) return manager.checkAllLoginStates({ autoLogin: autoLogin !== false });
    return manager.checkLoginState(id, { autoLogin: autoLogin !== false, platforms });
  });

  reg("h3:identityHubSetPassword", async (payload = {}) => {
    const { id, password } = payload || {};
    return manager.setAccountPassword(id, password || "");
  });

  reg("h3:identityHubVidsQuota", async (payload = {}) => {
    const { id, action, limitMode, limit } = payload || {};
    return manager.vidsQuotaAction(id, { action, limitMode, limit });
  });

  return manager;
}

module.exports = { registerIdentityHubIpc };
