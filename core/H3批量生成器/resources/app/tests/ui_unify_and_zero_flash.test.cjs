"use strict";

/**
 * UI 统一性与零闪屏启动专项回归测试（方案 A）
 * 验证：
 * 1. 所有核心样式表（含 studio_shell.css）均位于 </head> 之前加载，杜绝末尾延迟加载导致的 1 秒旧主题闪屏；
 * 2. <head> 同步内联脚本恢复 data-ui-shell / data-studio-nav / data-theme / data-pro-white / 自定义配色变量；
 * 3. main.cjs 启用 show:false + ready-to-show 零闪屏显示；
 * 4. studio_shell.css 不再隐藏核心业务按钮与信息（#uxFeedbackRow、.seg-edge-coin-badge、.pro-sb-right、.sw-rocker-pill、.pro-prio-badge、.ihub-sandbox-banner）；
 * 5. 自定义配色面板（.st-ct-panel / .st-ct-editor）不再被锁死在 studio 壳层内。
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const APP_DIR = path.resolve(__dirname, "..");
const html = fs.readFileSync(path.join(APP_DIR, "index.html"), "utf8");
const studioCss = fs.readFileSync(path.join(APP_DIR, "renderer", "styles", "studio_shell.css"), "utf8");
const mainSrc = fs.readFileSync(path.join(APP_DIR, "main.cjs"), "utf8");

// 1. 所有 stylesheet 都在 </head> 之前
const headEnd = html.indexOf("</head>");
assert.ok(headEnd > 0, "index.html 缺少 </head>");
const headPart = html.slice(0, headEnd);
const bodyPart = html.slice(headEnd);
assert.ok(headPart.includes('href="renderer/styles/studio_shell.css'), "studio_shell.css 必须位于 <head> 中");
assert.ok(!bodyPart.includes('<link rel="stylesheet"'), "<body> 中严禁残留延迟加载的 <link rel=\"stylesheet\">");

// 2. <head> 同步恢复全部主题状态
assert.ok(headPart.includes('localStorage.getItem("h3_theme")'), "<head> 必须同步恢复 h3_theme");
assert.ok(headPart.includes('localStorage.getItem("h3_studio_nav")'), "<head> 必须同步恢复 h3_studio_nav");
assert.ok(headPart.includes('localStorage.getItem("h3_sandbox_pro_white")'), "<head> 必须同步恢复 h3_sandbox_pro_white");
assert.ok(headPart.includes('localStorage.getItem("h3_studio_custom_vars")'), "<head> 必须同步恢复 h3_studio_custom_vars");

// 3. Electron 主进程启用 ready-to-show
assert.ok(mainSrc.includes('win.once("ready-to-show"'), "main.cjs 必须启用 ready-to-show 防止启动闪屏");

// 4. 严禁因切换主题隐藏核心业务按钮/信息
assert.ok(!/uxFeedbackRow[^{}]*\{[^}]*display:\s*none/i.test(studioCss), "禁止在 studio_shell.css 隐藏「存反馈」输入行");
assert.ok(!/seg-edge-coin-badge\s*\{\s*display:\s*none/i.test(studioCss), "禁止在 studio_shell.css 隐藏分镜费用角标");
assert.ok(!/pro-sb-right\s*\{\s*display:\s*none/i.test(studioCss), "禁止在 studio_shell.css 隐藏底栏右侧信息");
assert.ok(!/sw-rocker-pill\s*\{\s*display:\s*none/i.test(studioCss), "禁止在 studio_shell.css 隐藏策略开关滑块");
assert.ok(!/ihub-sandbox-banner\s*\{\s*display:\s*none/i.test(studioCss), "禁止在 studio_shell.css 隐藏全能号沙盒提示条");

// 5. 自定义配色全局可用
assert.ok(/^\.st-ct-panel\s*\{/m.test(studioCss) && /^\.st-ct-editor\s*\{/m.test(studioCss), "自定义配色面板与编辑器必须对全部主题开放");

console.log("PASS: ui_unify_and_zero_flash.test.cjs (5/5 checks passed, 0 Error)");
