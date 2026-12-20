"use strict";

/**
 * 四套界面布局壳层 (DaVinci默认 / Linear / Figma / Classic) + Ctrl+K 命令面板与全局快捷键无头测试
 */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const APP_DIR = path.resolve(__dirname, "..");
const cssPath = path.join(APP_DIR, "renderer", "styles", "ui_shells.css");
const jsPath = path.join(APP_DIR, "renderer", "modules", "ui_shells_and_palette.js");
const htmlPath = path.join(APP_DIR, "index.html");

const cssSrc = fs.readFileSync(cssPath, "utf8");
const jsSrc = fs.readFileSync(jsPath, "utf8");
const htmlSrc = fs.readFileSync(htmlPath, "utf8");

// 1. 轻量化体积门禁：纯 CSS 壳层应 < 25KB
const cssBytes = Buffer.byteLength(cssSrc, "utf8");
const jsBytes = Buffer.byteLength(jsSrc, "utf8");
assert.ok(cssBytes < 25 * 1024, `ui_shells.css 体积过大 (${cssBytes}B)，应控制在 25KB 以内`);
assert.ok(jsBytes < 25 * 1024, `ui_shells_and_palette.js 体积过大 (${jsBytes}B)`);

// 2. 四套布局壳层 + 零 transition: all 门禁
assert.ok(cssSrc.includes(':root[data-ui-shell="davinci"]'), "缺少 DaVinci 影视暗房壳层样式");
assert.ok(cssSrc.includes(':root[data-ui-shell="linear"]'), "缺少 Linear 极简工业壳层样式");
assert.ok(cssSrc.includes(':root[data-ui-shell="figma"]'), "缺少 Figma 悬浮岛屿壳层样式");
assert.ok(cssSrc.includes(".cmd-palette-overlay"), "缺少 Ctrl+K 命令面板样式");
assert.ok(!/transition\s*:\s*all\b/i.test(cssSrc), "ui_shells.css 严禁使用 transition: all");

// 3. index.html 正确挂载样式、设置页布局选择器与脚本（已精简为 classic + studio）
assert.ok(htmlSrc.includes('href="renderer/styles/ui_shells.css'), "index.html 未引入 ui_shells.css");
assert.ok(htmlSrc.includes('src="renderer/modules/ui_shells_and_palette.js'), "index.html 未引入 ui_shells_and_palette.js");
assert.ok(htmlSrc.includes('id="uiShellSelectorWrap"'), "设置页缺少布局选择器容器 #uiShellSelectorWrap");
for (const id of ["classic", "studio"]) {
  assert.ok(htmlSrc.includes(`data-ui-shell-option="${id}"`), `设置页缺少 ${id} 布局卡片`);
}
for (const removedId of ["davinci", "linear", "figma"]) {
  assert.ok(!htmlSrc.includes(`data-ui-shell-option="${removedId}"`), `设置页不应再保留已移除的 ${removedId} 布局卡片`);
}

// 4. 默认布局必须为 classic，且不篡改 data-theme（布局与配色完全解耦）
assert.ok(jsSrc.includes('const DEFAULT_SHELL = "classic";'), "默认布局必须为 classic");
assert.ok(!jsSrc.includes('setAttribute("data-theme"'), "布局切换严禁强制修改 data-theme（必须与配色解耦）");

// 5. 核心高频快捷键与安全防冲突守卫
assert.ok(jsSrc.includes('keyLower === "k"'), "缺少 Ctrl/Cmd+K 命令面板快捷键");
assert.ok(jsSrc.includes("/^[1-6]$/"), "缺少 Ctrl/Cmd+1~6 主工作台切换快捷键");
assert.ok(jsSrc.includes('e.key === ","'), "缺少 Ctrl/Cmd+, 直达设置快捷键");
assert.ok(jsSrc.includes('keyLower === "r"') && jsSrc.includes("onRunPrimaryClick"), "缺少 Alt+R 跑全部未完成快捷键");
assert.ok(jsSrc.includes('keyLower === "s"') && jsSrc.includes("stopQueue") && jsSrc.includes("stopAllNow"), "缺少 Alt+S / Alt+Shift+S 停止快捷键");
assert.ok(jsSrc.includes("isEditableTarget(e.target)"), "全局快捷键必须避让输入框打字");
assert.ok(jsSrc.includes("isCanvasTabActive()"), "Alt 快捷键在自由画布激活时必须避让画布内部热键");

console.log(`PASS: ui_shells_and_palette.test.cjs (CSS ${(cssBytes / 1024).toFixed(1)}KB + JS ${(jsBytes / 1024).toFixed(1)}KB · all checks passed)`);
