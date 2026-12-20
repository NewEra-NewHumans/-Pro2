"use strict";
// 节点号守卫：配置里的节点号必须真实存在于工作流结构里，否则 RH 会把图/提示词写错位置导致穿帮。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { findConfigNodeMismatches } = require("../main/core/workflow_node_guard.cjs");

const APP_DIR = path.join(__dirname, "..");
const templates = JSON.parse(fs.readFileSync(path.join(APP_DIR, "workflow_templates.json"), "utf8"));
const seed = JSON.parse(fs.readFileSync(path.join(APP_DIR, "portable_seed.json"), "utf8").replace(/^﻿/, ""));

const tinyTpl = {
  "36": { class_type: "CR Prompt Text", inputs: { prompt: "" } },
  "37": { class_type: "LoadImage", inputs: { image: "a.png" } },
  "38": { class_type: "LoadImage", inputs: { image: "b.png" } },
  "14": { class_type: "PrimitiveInt", inputs: { value: 5 } },
};

test("正确的节点号通过检查", () => {
  const r = findConfigNodeMismatches({ nodeImages: "37,38", nodePrompt: "36", nodeDuration: "14", fields: "image,prompt,value,aspect_ratio,noise_seed" }, tinyTpl);
  assert.equal(r.checked, true);
  assert.equal(r.ok, true);
  assert.deepEqual(r.problems, []);
});

test("图片节点不存在时报错并指出第几张图", () => {
  const r = findConfigNodeMismatches({ nodeImages: "37,99", nodePrompt: "36", nodeDuration: "14", fields: "image,prompt,value" }, tinyTpl);
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => p.includes("第 2 张图") && p.includes("#99")));
});

test("节点存在但字段名不对（text vs prompt）时报错", () => {
  const r = findConfigNodeMismatches({ nodeImages: "37", nodePrompt: "36", nodeDuration: "14", fields: "image,text,value" }, tinyTpl);
  assert.equal(r.ok, false);
  assert.ok(r.problems.some((p) => p.includes("提示词") && p.includes('"text"')));
});

test("支持 {prompt:{...}} 外壳和字符串输入", () => {
  const cfg = { nodeImages: "37", nodePrompt: "36", nodeDuration: "14", fields: "image,prompt,value" };
  assert.equal(findConfigNodeMismatches(cfg, JSON.stringify({ prompt: tinyTpl })).ok, true);
  assert.equal(findConfigNodeMismatches(cfg, "﻿" + JSON.stringify(tinyTpl)).ok, true);
});

test("模板无法解析时不下结论（checked=false）", () => {
  const r = findConfigNodeMismatches({ nodeImages: "1" }, "not json");
  assert.equal(r.checked, false);
  assert.equal(r.ok, true);
});

test("旧版出厂 8步 配置（图片 21,25,...）会被识别为对不上", () => {
  const oldCfg = {
    workflowId: "2107766883595665410",
    nodeImages: "21,25,22,23,24,26",
    nodePrompt: "10",
    nodeDuration: "14",
    nodeAspect: "16",
    nodeSeed: "7",
    fields: "image,text,value,aspect_ratio,seed",
    nodeSampler: "397",
  };
  const r = findConfigNodeMismatches(oldCfg, templates["2107766883595665410"]);
  assert.equal(r.checked, true);
  assert.equal(r.ok, false);
});

test("出厂种子里每一套工作流配置的节点号都和自带的工作流结构一致", () => {
  const cfgs = seed.settings.configs;
  assert.ok(cfgs.length > 0);
  for (const c of cfgs) {
    const tpl = templates[String(c.workflowId)];
    if (!tpl) continue;
    const r = findConfigNodeMismatches(c, tpl);
    assert.equal(r.ok, true, `[${c.name}] ${r.problems.join("；")}`);
  }
});

test("8步 出厂配置：提示词写 #36，8 张图依次写 #37-#45", () => {
  const c = seed.settings.configs.find((x) => String(x.workflowId) === "2107766883595665410");
  assert.ok(c);
  assert.equal(c.nodePrompt, "36");
  assert.equal(c.nodeImages, "37,38,39,40,41,43,44,45");
  assert.equal(c.nodeSampler, "");
});
