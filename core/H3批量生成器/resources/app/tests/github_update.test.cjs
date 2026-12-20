"use strict";

// [26.12.21.1] GitHub 更新源：parseGithubRelease 选资产、版本比较、digest 提取
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  parseGithubRelease,
  pickUpgradeAsset,
  compareAppVersions,
  GITHUB_RELEASES_LATEST_API,
} = require("../main/core/cloud_updater.cjs");

assert.strictEqual(
  GITHUB_RELEASES_LATEST_API,
  "https://api.github.com/repos/NewEra-NewHumans/-Pro2/releases/latest"
);
assert.strictEqual(compareAppVersions("26.12.21.1", "26.12.20.2"), 1);
assert.strictEqual(compareAppVersions("26.12.20.2", "26.12.20.2"), 0);
assert.strictEqual(compareAppVersions("26.12.20.1", "26.12.20.2"), -1);

const sha = "a".repeat(64);
const release = {
  tag_name: "v26.12.21.1",
  name: "视频工作台 Pro 26.12.21.1",
  html_url: "https://github.com/NewEra-NewHumans/-Pro2/releases/tag/v26.12.21.1",
  published_at: "2026-12-21T01:00:00Z",
  body: "## 更新说明\n- 一键升级上线\n- **保留个人资料**\n\n普通行说明",
  assets: [
    { name: "AI._26.12.21.1_Win.exe", size: 116386830, browser_download_url: "https://github.com/x/win.exe" },
    { name: "VideoWorkbenchPro-macOS-Portable-26.12.21.1.zip", size: 267618401, browser_download_url: "https://github.com/x/mac.zip" },
    { name: "AI._26.12.21.1_Win.zip", size: 160329179, browser_download_url: "https://github.com/x/win.zip" },
    {
      name: "AI._26.12.21.1_.zip",
      size: 2225055,
      browser_download_url: "https://github.com/NewEra-NewHumans/-Pro2/releases/download/v26.12.21.1/AI._26.12.21.1_.zip",
      digest: `sha256:${sha.toUpperCase()}`,
    },
  ],
};
const info = parseGithubRelease(release, "26.12.20.2");
assert.strictEqual(info.ok, true);
assert.strictEqual(info.latestVersion, "26.12.21.1");
assert.strictEqual(info.hasUpdate, true);
assert.strictEqual(info.canAutoUpdate, true);
assert.strictEqual(info.assetName, "AI._26.12.21.1_.zip");
assert.strictEqual(info.assetSize, 2225055);
assert.strictEqual(info.sha256, sha);
assert.strictEqual(info.downloadUrl, release.html_url);
assert.strictEqual(info.docUrl, release.html_url);
assert.strictEqual(info.updateDate, "2026-12-21");
assert.ok(info.notes.includes("一键升级上线"));
assert.ok(info.notes.includes("保留个人资料"));

// 同版本不提示更新；无小 zip 时不能自动升级
assert.strictEqual(parseGithubRelease(release, "26.12.21.1").hasUpdate, false);
const noAsset = parseGithubRelease({ ...release, assets: release.assets.slice(0, 3) }, "26.12.20.2");
assert.strictEqual(noAsset.canAutoUpdate, false);
assert.strictEqual(noAsset.assetName, "");
assert.strictEqual(noAsset.sha256, "");

// 选资产规则：排除完整包标记、超 30MB、非 zip
assert.strictEqual(pickUpgradeAsset([{ name: "x-Setup.zip", size: 1000, browser_download_url: "https://github.com/a" }]), null);
assert.strictEqual(pickUpgradeAsset([{ name: "x.zip", size: 31 * 1024 * 1024, browser_download_url: "https://github.com/a" }]), null);
assert.strictEqual(pickUpgradeAsset([{ name: "x.exe", size: 1000, browser_download_url: "https://github.com/a" }]), null);
assert.ok(pickUpgradeAsset([{ name: "upgrade.zip", size: 1000, browser_download_url: "https://github.com/a" }]));

// 无效 digest 不提取；非 github html_url 回退官方页
const badDigest = parseGithubRelease(
  { ...release, html_url: "https://evil.example/x", assets: [{ ...release.assets[3], digest: "sha256:nothex" }] },
  "26.12.20.2"
);
assert.strictEqual(badDigest.sha256, "");
assert.ok(badDigest.downloadUrl.startsWith("https://github.com/NewEra-NewHumans/-Pro2/"));

// 源码守卫：默认更新路径不再读原作者 Google 文档，一键升级 IPC 存在且校验域名/哈希
const ipcSrc = fs.readFileSync(path.join(__dirname, "..", "main", "ipc", "ipc_system_and_updater.cjs"), "utf8");
assert.ok(ipcSrc.includes('handle("h3:downloadAndApplyUpdate"'), "应有一键升级 IPC");
assert.ok(ipcSrc.includes("GITHUB_RELEASES_LATEST_API"), "更新源应为 GitHub API");
assert.ok(!ipcSrc.includes("docs.google.com/document"), "IPC 不应再拉 Google 文档");
assert.ok(ipcSrc.includes('assetHost !== "github.com"'), "下载域名应校验");
assert.ok(ipcSrc.includes("createHash(\"sha256\")"), "应校验 SHA256");
const rendererSrc = fs.readFileSync(path.join(__dirname, "..", "renderer", "modules", "update_and_plugins.js"), "utf8");
assert.ok(!rendererSrc.includes("1yB-h5v5c6UfDMmNhNfG-Hh6bsmPaBpDvfIneUEYKNDU"), "渲染层不应再含原作者文档 ID");
assert.ok(rendererSrc.includes("oneClickGithubUpdate"), "渲染层应有一键升级入口");

console.log("github_update.test.cjs OK");
