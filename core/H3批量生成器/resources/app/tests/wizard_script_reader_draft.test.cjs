"use strict";
// 26.12.10：创作向导「写剧本」初稿阅读视图——镜头行、时间码、字幕、无加粗对白结构化显示
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function render(md) {
  const win = {
    __H3_WIZ__: {
      WIZARD_STATE: { scriptFontScale: 1.15, scriptTab: "story" },
      escapeHtmlCanvas: (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    },
  };
  const src = fs.readFileSync(path.join(__dirname, "..", "renderer/modules/wizard_script_reader.js"), "utf8");
  vm.runInNewContext(src, { window: win, document: { querySelectorAll: () => [] }, console });
  const r = win.__H3_WIZ__.renderDramaScriptReaderParts(md);
  return r.tabsHtml + r.html;
}

const SAMPLE = [
  "# 《测试》· 剧情版初稿",
  "",
  "## 开头 3 秒钩子",
  "",
  "0–1 秒：【中景·高速侧拍跟镜】豪车冲入画。",
  "1–2 秒：【远景·高机位俯拍固定】撞飞；紧接着切【极低贴地特写·剧烈手持晃动】碎壳。",
  "字幕：*Niligtas niya ang buhay ng iba…*（他救了陌生人的命……）",
  "",
  "---",
  "",
  "## 第一场｜郊区公路｜傍晚｜约 25 秒（[主] 车祸）",
  "",
  "【中景·高速侧拍跟镜】Don Ernesto 骑着旧摩托车前行。",
  "",
  "【B-Roll 动作插入特写】钞票从包口滑落。",
  "",
  "Ramon（喘着粗气、焦急喊话）：911 吗？快派救护车来！",
  "（*Hello, 911 po? Bilisan n'yo po!*）",
  "",
  "说明：这一行不是对白。",
  "",
  "**剪辑备注**：前 4 镜卡在 5 秒内。",
].join("\n");

test("初稿：开头钩子时间码、字幕框、镜头编号与彩色景别标签", () => {
  const html = render(SAMPLE);
  assert.match(html, /<span class="sr-time-chip">0–1秒<\/span>/);
  assert.match(html, /sr-cam-pill is-mid">中景·高速侧拍跟镜/);
  assert.match(html, /sr-cam-pill is-wide">远景·高机位俯拍固定/);
  assert.match(html, /sr-cam-pill is-close">极低贴地特写·剧烈手持晃动/, "句中夹的【】也变成标签");
  assert.match(html, /<div class="sr-subtitle-tl">Niligtas niya ang buhay ng iba…<\/div>/);
  assert.match(html, /<div class="sr-subtitle-zh">他救了陌生人的命……<\/div>/);
  assert.match(html, /sr-shot-line is-mid">\s*<span class="sr-shot-line-no">1<\/span>/);
  assert.match(html, /sr-shot-line is-insert">\s*<span class="sr-shot-line-no">2<\/span>/);
  assert.equal(/【中景/.test(html), false, "源码方括号不再原样露出");
});

test("初稿：无加粗的「角色（语气）：台词」+ 下一行 Taglish 变成对白卡，普通「说明：」不误判", () => {
  const html = render(SAMPLE);
  assert.match(html, /💬 Ramon<span class="sr-dlg-tone">（喘着粗气、焦急喊话）<\/span>/);
  assert.match(html, /<div class="sr-dlg-tl">Hello, 911 po\? Bilisan n&#39;yo po!<\/div>|<div class="sr-dlg-tl">Hello, 911 po\? Bilisan n'yo po!<\/div>/);
  assert.equal(/💬 说明/.test(html), false);
  assert.match(html, /sr-note-label">✂️ 转场与剪辑备注/);
});

test("旧格式（**角色**：台词、[主] 段落）照旧走原来的样式", () => {
  const html = render("## 第一场｜家｜夜｜约 10 秒\n\n**Lia**（哽咽）：奶奶……\n（*Lola…*）\n\n[主] 【特写】她握住手。");
  assert.match(html, /sr-dlg-speaker">Lia<span class="sr-dlg-tone">/);
  assert.match(html, /sr-beat-tag is-main">主戏/);
  assert.match(html, /sr-cue-pill">特写/);
});
