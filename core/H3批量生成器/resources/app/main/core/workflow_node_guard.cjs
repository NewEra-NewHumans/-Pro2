"use strict";
/**
 * workflow_node_guard.cjs
 * 纯函数：检查一套工作流配置里填写的节点号，是否真的存在于该工作流的 API 结构中，
 * 且对应节点有我们要写入的字段。节点号对不上时，RunningHub 会把图片/提示词写进
 * 错误的节点或直接忽略，结果就是"网页版正常、工作台跑出来穿帮"。
 *
 * 只做检查，不改配置；由调用方决定是否重新识别节点。
 */

function splitIds(v) {
  return String(v == null ? "" : v)
    .split(/[,，\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

function parseTemplate(tpl) {
  let wf = tpl;
  if (typeof wf === "string") {
    try {
      wf = JSON.parse(wf.replace(/^﻿/, ""));
    } catch {
      return null;
    }
  }
  if (wf && typeof wf === "object" && wf.prompt && typeof wf.prompt === "object" && !Array.isArray(wf.prompt)) {
    wf = wf.prompt;
  }
  if (!wf || typeof wf !== "object" || Array.isArray(wf)) return null;
  return wf;
}

/**
 * @param {object} cfg  工作流配置（nodeImages / nodePrompt / nodeDuration / nodeAspect / nodeSeed / fields ...）
 * @param {string|object} tpl  ComfyUI API 格式工作流（字符串或对象，可带 {prompt:...} 外壳）
 * @returns {{ok:boolean, checked:boolean, problems:string[]}}
 *   checked=false 表示模板无法解析，调用方应跳过（不能据此判定配置有错）。
 */
function findConfigNodeMismatches(cfg, tpl) {
  const wf = parseTemplate(tpl);
  if (!wf) return { ok: true, checked: false, problems: [] };
  const c = cfg || {};
  const fNames = splitIds(c.fields || "image,text,value,aspect_ratio,seed");
  while (fNames.length < 5) fNames.push("");
  const problems = [];

  const hasNode = (id) => Object.prototype.hasOwnProperty.call(wf, id) && wf[id] && typeof wf[id] === "object";
  const hasField = (id, field) => {
    if (!field) return true;
    const inp = (wf[id] && wf[id].inputs) || {};
    return Object.prototype.hasOwnProperty.call(inp, field);
  };
  const check = (label, id, field) => {
    if (!id) return;
    if (!hasNode(id)) {
      problems.push(`${label} 节点 #${id} 在工作流里不存在`);
    } else if (field && !hasField(id, field)) {
      problems.push(`${label} 节点 #${id} 没有字段 "${field}"`);
    }
  };

  const imgIds = splitIds(c.nodeImages);
  imgIds.forEach((id, i) => check(`第 ${i + 1} 张图`, id, fNames[0]));
  check("提示词", String(c.nodePrompt || "").trim(), fNames[1]);
  check("时长", String(c.nodeDuration || "").trim(), fNames[2]);
  check("画面比例", String(c.nodeAspect || "").trim(), fNames[3]);
  check("随机种子", String(c.nodeSeed || "").trim(), fNames[4]);
  check("步数", String(c.nodeSteps || "").trim(), "");
  check("二阶段采样", String(c.nodeSampler || "").trim(), "");
  check("视频合成", String(c.nodeVideoCombine || "").trim(), "");

  return { ok: problems.length === 0, checked: true, problems };
}

module.exports = { findConfigNodeMismatches, splitIds, parseTemplate };
