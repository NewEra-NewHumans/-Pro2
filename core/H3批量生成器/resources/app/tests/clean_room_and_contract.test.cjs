"use strict";

/**
 * 企业级质量门禁测试：洁净室（新机冷启动）+ 零个人硬编码 + 零火狐残留 + IPC 契约对齐
 * 运行方式：node tests/clean_room_and_contract.test.cjs
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const APP_DIR = path.resolve(__dirname, "..");
const mainTxt = ["main.cjs", "main/core/settings_store.cjs", "main/core/project_files.cjs", "main/core/run_records.cjs"]
  .map((f) => fs.readFileSync(path.join(APP_DIR, f), "utf8"))
  .join("\n");
const htmlTxt = fs.readFileSync(path.join(APP_DIR, "index.html"), "utf8");
const preloadTxt = fs.readFileSync(path.join(APP_DIR, "preload.cjs"), "utf8");
const envPreflight = require(path.join(APP_DIR, "main", "env_preflight.cjs"));

let passed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  ✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${err && err.stack ? err.stack : err}`);
    process.exitCode = 1;
  }
}

console.log("=== 《视频工作台 Pro》企业级洁净室与契约质量门禁 ===");

test("1. 全部 .cjs / .js 源码（含 main/core 与 renderer/modules）通过 Node 语法静态检查", () => {
  const walk = (dir, exts) => {
    const out = [];
    if (!fs.existsSync(dir)) return out;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) out.push(...walk(full, exts));
      else if (exts.some((e) => ent.name.endsWith(e))) out.push(full);
    }
    return out;
  };
  const files = [
    path.join(APP_DIR, "main.cjs"),
    path.join(APP_DIR, "preload.cjs"),
    path.join(APP_DIR, "colab_gateway_builtin.cjs"),
    path.join(APP_DIR, "gdrive_bridge_engine.cjs"),
    ...walk(path.join(APP_DIR, "main"), [".cjs"]),
    ...walk(path.join(APP_DIR, "renderer"), [".js"]),
  ];
  assert.ok(files.length >= 20, `待检源码文件数异常偏少: ${files.length}`);
  for (const f of files) {
    execFileSync(process.execPath, ["--check", f], { stdio: "pipe", windowsHide: true });
  }
});

test("1b. 新拆核心底座模块（cloud_updater / prompt_and_audio / crypto_utils）独立单元自检", () => {
  const { compareAppVersions } = require(path.join(APP_DIR, "main", "core", "cloud_updater.cjs"));
  const { testSafeRel, parseAudioSpec, inspectSegmentPrompt } = require(path.join(APP_DIR, "main", "core", "prompt_and_audio.cjs"));
  const { createCryptoUtils } = require(path.join(APP_DIR, "main", "core", "crypto_utils.cjs"));
  assert.equal(compareAppVersions("26.11.28.1", "26.11.26.3"), 1);
  assert.equal(testSafeRel("../secret.png"), false);
  assert.equal(testSafeRel("1-1.png"), true);
  assert.equal(parseAudioSpec("bgm.wav[0:05-0:15]").startSec, 5);
  assert.equal(inspectSegmentPrompt({ duration: 20, images: [], prompt: "<Picture 2>" }, "").length, 2);
  const cu = createCryptoUtils({ safeStorage: null });
  assert.equal(cu.maskKey("1234567890abcd"), "1234****abcd");
});

test("2. 零个人盘符硬编码（禁止残留 D:\\动画 / E:\\全套工作流 / E:\\ColabG4）", () => {
  const forbidden = [/D:\\\\动画/, /E:\\\\全套工作流/, /D:\\\\全套工作流/, /E:\\\\ColabG4_AI/];
  for (const rx of forbidden) {
    assert.equal(rx.test(mainTxt), false, `main.cjs 仍残留个人硬编码: ${rx}`);
    assert.equal(rx.test(htmlTxt), false, `index.html 仍残留个人硬编码: ${rx}`);
  }
});

test("3. 零火狐 (Firefox) 浏览器分身残留", () => {
  assert.equal(/browserType\s*===\s*["']firefox["']|bt\s*===\s*["']firefox["']|showFirefoxFlowNoticeModal/i.test(mainTxt), false, "main.cjs 仍残留 Firefox 分支");
  assert.equal(/showFirefoxFlowNoticeModal|data-bt=["']firefox["']/i.test(htmlTxt), false, "index.html 仍残留 Firefox UI");
});

test("4. 已废除远古 LEGACY_SETTINGS_FILE 双写且 loadSettings 不得因无 Key 覆盖已保存配置（防幽灵回弹）", () => {
  assert.equal(/atomicWriteFileSync\s*\(\s*LEGACY_SETTINGS_FILE/.test(mainTxt), false, "main.cjs 仍在双写 LEGACY_SETTINGS_FILE");
  assert.equal(/!\(raw\.configs\s*&&\s*raw\.configs\[0\]\s*&&\s*raw\.configs\[0\]\.keys/.test(mainTxt), false, "loadSettings 仍会因 configs[0].keys 为空而整份丢弃 h3_runner_settings.json");
});

test("5. 零已废弃死文件残留（control_center 已清理）", () => {
  assert.equal(fs.existsSync(path.join(APP_DIR, "renderer", "modules", "control_center.js")), false);
  assert.equal(fs.existsSync(path.join(APP_DIR, "renderer", "modules", "control_center.css")), false);
});

test("6. 洁净室（Clean-Room）新机冷启动环境自检通过", () => {
  const tmpAppData = fs.mkdtempSync(path.join(os.tmpdir(), "h3-cleanroom-appdata-"));
  const tmpWorkflow = fs.mkdtempSync(path.join(os.tmpdir(), "h3-cleanroom-wf-"));
  try {
    const res = envPreflight.runEnvPreflight({
      appDir: APP_DIR,
      workflowRoot: tmpWorkflow,
      appDataDir: tmpAppData,
    });
    assert.equal(res.ok, true, `洁净室关键内置件或写权限自检失败: ${JSON.stringify(res.checks)}`);
    assert.equal(res.criticalCount, 0);
    assert.ok(Array.isArray(res.checks) && res.checks.length >= 5);
  } finally {
    fs.rmSync(tmpAppData, { recursive: true, force: true });
    fs.rmSync(tmpWorkflow, { recursive: true, force: true });
  }
});

test("7. IPC 双向契约校验：preload.cjs 所有 invoke 通道在 main 侧均有注册", () => {
  const walkCjs = (dir) => {
    const out = [];
    if (!fs.existsSync(dir)) return out;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) out.push(...walkCjs(full));
      else if (ent.name.endsWith(".cjs")) out.push(full);
    }
    return out;
  };
  const allMainCode = [
    mainTxt,
    ...walkCjs(path.join(APP_DIR, "main")).map((f) => fs.readFileSync(f, "utf8")),
  ].join("\n");
  const invokeChannels = [...preloadTxt.matchAll(/ipcRenderer\.invoke\(\s*["']([^"']+)["']/g)].map((m) => m[1]);
  assert.ok(invokeChannels.length >= 80, `preload invoke 通道数异常偏少: ${invokeChannels.length}`);
  const missing = invokeChannels.filter((ch) => !allMainCode.includes(`"${ch}"`) && !allMainCode.includes(`'${ch}'`));
  assert.deepEqual(missing, [], `以下 preload IPC 通道在 main 侧找不到注册: ${missing.join(", ")}`);
});

test("8. 全目录相对 require() 路径存在性静态校验（防拆分漏改相对路径）", () => {
  const walkCjs = (dir) => {
    const out = [];
    if (!fs.existsSync(dir)) return out;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) out.push(...walkCjs(full));
      else if (ent.name.endsWith(".cjs")) out.push(full);
    }
    return out;
  };
  const files = [path.join(APP_DIR, "main.cjs"), ...walkCjs(path.join(APP_DIR, "main"))];
  const broken = [];
  for (const f of files) {
    const txt = fs.readFileSync(f, "utf8");
    for (const m of txt.matchAll(/require\s*\(\s*["'](\.[^"']+)["']\s*\)/g)) {
      const req = m[1];
      const base = path.resolve(path.dirname(f), req);
      const ok = fs.existsSync(base) || fs.existsSync(base + ".cjs") || fs.existsSync(base + ".js") || fs.existsSync(path.join(base, "index.js"));
      if (!ok) broken.push(`${path.relative(APP_DIR, f)} -> require("${req}")`);
    }
  }
  assert.deepEqual(broken, [], `发现断裂的相对 require 路径: ${broken.join("; ")}`);
});

if (!process.exitCode) {
  console.log(`\n✅ 全部 ${passed} 项企业级洁净室与契约门禁测试通过 (0 Error)`);
}
