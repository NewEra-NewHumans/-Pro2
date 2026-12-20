"use strict";
/**
 * workflow_resolver.cjs
 * 按剧本头/分镜里写的工作流名，找到设置里对应的那套工作流配置。
 *
 * 旧逻辑的两个坑：
 * 1. "名字互相包含就算匹配"，按列表顺序取第一个：写「8步唱歌」会先命中「8步」，跑错工作流。
 * 2. 找不到就把"当前配置"复制一份改个名字，写错字也照样开跑，用的却是别的工作流。
 *
 * 现在：完全同名/同 ID → 去空格忽略大小写后同名 → 包含匹配但必须唯一（多个候选时取名字最长且唯一的那个）。
 * 都找不到就返回 null，由调用方报错，不再偷偷复制。
 */

function norm(s) {
  return String(s == null ? "" : s)
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .toLowerCase();
}

function resolveWorkflowConfigByName(configs, nameRaw) {
  const list = Array.isArray(configs) ? configs.filter((c) => c && typeof c === "object") : [];
  const name = String(nameRaw == null ? "" : nameRaw).trim();
  if (!name || list.length === 0) return null;

  const exact = list.find((c) => String(c.name || "") === name || String(c.workflowId || "") === name);
  if (exact) return exact;

  const n = norm(name);
  const normExact = list.filter((c) => norm(c.name) === n);
  if (normExact.length === 1) return normExact[0];

  // 包含匹配：只考虑"配置名包含所写名字"或"所写名字包含配置名"，并优先最长的配置名（「8步唱歌」优先于「8步」）
  const cands = list.filter((c) => {
    const cn = norm(c.name);
    return cn && (cn.includes(n) || n.includes(cn));
  });
  if (cands.length === 0) return null;
  if (cands.length === 1) return cands[0];
  // 所写名字包含配置名的，取最长配置名；若最长的不唯一则视为有歧义
  const contained = cands.filter((c) => n.includes(norm(c.name)));
  if (contained.length > 0) {
    const maxLen = Math.max(...contained.map((c) => norm(c.name).length));
    const best = contained.filter((c) => norm(c.name).length === maxLen);
    if (best.length === 1) return best[0];
  }
  return null;
}

module.exports = { resolveWorkflowConfigByName };
