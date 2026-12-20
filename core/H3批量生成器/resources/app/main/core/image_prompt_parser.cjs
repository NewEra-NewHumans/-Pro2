"use strict";

/**
 * 图片提示词 Markdown 解析器（支持九宫格分镜提示词 + 4 表资产提示词）
 * 自动从 `<剧名>_图片提示词.md` 中提取每条待生图任务（标题、编号、画幅、提示词、默认归档文件名）。
 */

const fs = require("node:fs");
const path = require("node:path");

function sanitizeFileName(raw, fallback = "img") {
  const s = String(raw || "")
    .trim()
    .replace(/[\\/:*?"<>|\r\n]+/g, "_")
    .replace(/\s+/g, "_")
    .slice(0, 48);
  return s || fallback;
}

function inferAspectFromText(title, prompt, sectionTitle = "") {
  const joined = `${sectionTitle} ${title} ${prompt}`.toLowerCase();
  if (/16:9|16\s*:\s*9|1792x1024/.test(joined)) return "16:9";
  if (/9:16|9\s*:\s*16|1024x1792|3x3|3×3|九宫格|分镜|空镜/.test(joined)) return "9:16";
  if (/1:1|1024x1024/.test(joined)) return "1:1";
  if (/道具|定妆|三视图|prop|character sheet/i.test(joined)) return "16:9";
  return "9:16";
}

function extractCharacterBlock(mdText) {
  const m = mdText.match(/^##\s*[^\n]*(?:固定人物|人物设定|角色设定|CHARACTERS)[^\n]*\n([\s\S]*?)(?=\n##\s|$)/im);
  if (!m) return "";
  return m[1].trim();
}

function parseMarkdownTableRows(sectionBody) {
  const lines = String(sectionBody || "").split(/\r?\n/);
  const tables = [];
  let curHeaders = null;
  let curRows = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith("|") || !line.endsWith("|")) {
      if (curHeaders && curRows.length > 0) {
        tables.push({ headers: curHeaders, rows: curRows });
      }
      curHeaders = null;
      curRows = [];
      continue;
    }
    const cells = line
      .slice(1, -1)
      .split("|")
      .map((c) => c.trim());
    if (cells.every((c) => /^:?-+:?$/.test(c))) continue;
    if (!curHeaders) {
      curHeaders = cells;
    } else {
      curRows.push(cells);
    }
  }
  if (curHeaders && curRows.length > 0) {
    tables.push({ headers: curHeaders, rows: curRows });
  }
  return tables;
}

function buildGridPromptFromTable(gridIndex, sectionTitle, charBlock, rows, isContinuation = false) {
  const posLabels = [
    "Panel 1 (top-left)",
    "Panel 2 (top-center)",
    "Panel 3 (top-right)",
    "Panel 4 (middle-left)",
    "Panel 5 (middle-center)",
    "Panel 6 (middle-right)",
    "Panel 7 (bottom-left)",
    "Panel 8 (bottom-center)",
    "Panel 9 (bottom-right)",
  ];
  const panelLines = rows.slice(0, 9).map((cells, idx) => {
    const shotCode = cells[1] || `${gridIndex}-${idx + 1}`;
    const desc = cells[2] || cells[cells.length - 1] || "";
    const pos = posLabels[idx] || `Panel ${idx + 1}`;
    return `${pos} [${shotCode}]: ${desc}`;
  });

  const consistencyHint = isContinuation
    ? "100% identical character faces, hairstyles, and outfits matching the reference storyboard grid, "
    : "";

  const parts = [
    `A 3x3 storyboard grid, nine equal 9:16 vertical panels separated by thin white gutters, read left-to-right, top-to-bottom. Photoreal cinematic live-action film stills, ${consistencyHint}high contrast, natural cinematic lighting with motivated light sources, shallow depth of field, fine 35mm film grain, Philippine setting. Clean cinematic frames without subtitles, watermarks, or logos.`,
  ];
  if (charBlock) {
    parts.push(`CHARACTERS (identical in every panel):\n${charBlock}`);
  }
  parts.push(panelLines.join("\n"));
  return parts.join("\n\n");
}

function parseImagePromptMarkdown(mdText, filePath = "") {
  const text = String(mdText || "");
  const titleMatch = text.match(/^#\s+(.+)$/m);
  const docTitle = titleMatch ? titleMatch[1].trim() : path.basename(filePath || "图片提示词.md", ".md");
  const charBlock = extractCharacterBlock(text);

  // 按二级标题分段
  const sections = [];
  const headingRe = /^##\s+(.+)$/gm;
  const matches = [];
  let hm;
  while ((hm = headingRe.exec(text)) !== null) {
    matches.push({ title: hm[1].trim(), start: hm.index, contentStart: hm.index + hm[0].length });
  }
  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const nextStart = i + 1 < matches.length ? matches[i + 1].start : text.length;
    sections.push({
      title: cur.title,
      body: text.slice(cur.contentStart, nextStart).trim(),
    });
  }

  const items = [];
  let gridCounter = 0;

  for (const sec of sections) {
    const isGridSection = /九宫格|grid\s*\d+|宫格\s*\d+/i.test(sec.title);

    // 1) 优先匹配该章节下直接写好的英文 prompt 代码块（```...```）
    if (isGridSection) {
      gridCounter++;
      const codeMatch = sec.body.match(/```(?:text|prompt|markdown|)?\s*\n([\s\S]*?)```/i);
      const tables = parseMarkdownTableRows(sec.body);
      let promptStr = "";
      if (codeMatch && codeMatch[1].trim().length >= 40) {
        promptStr = codeMatch[1].trim();
      } else if (tables.length > 0 && tables[0].rows.length > 0) {
        promptStr = buildGridPromptFromTable(gridCounter, sec.title, charBlock, tables[0].rows, gridCounter > 1);
      }
      if (promptStr) {
        const gridFile = `grid_${String(gridCounter).padStart(2, "0")}.png`;
        items.push({
          index: items.length + 1,
          code: `GRID-${gridCounter}`,
          title: sec.title,
          isGrid: true,
          aspect: inferAspectFromText(sec.title, promptStr, sec.title),
          prompt: promptStr,
          suggestedFilename: gridFile,
        });
      }
      continue;
    }

    // 2) 匹配标准 4 表资产表格（编号 | 图名 | 用在哪几场/段 | 提示词）
    const tables = parseMarkdownTableRows(sec.body);
    for (const tbl of tables) {
      const promptCol = tbl.headers.findIndex((h) => /提示词|prompt/i.test(h));
      if (promptCol < 0) continue;
      const codeCol = tbl.headers.findIndex((h) => /编号|id|镜号|code/i.test(h));
      const nameCol = tbl.headers.findIndex((h) => /图名|名称|内容|title|name/i.test(h));

      for (const row of tbl.rows) {
        const rawPrompt = (row[promptCol] || "").replace(/^`|`$/g, "").trim();
        if (rawPrompt.length < 15) continue;
        const code = codeCol >= 0 && row[codeCol] ? row[codeCol].replace(/[*`]/g, "").trim() : `IMG-${items.length + 1}`;
        const name = nameCol >= 0 && row[nameCol] ? row[nameCol].replace(/[*`]/g, "").trim() : code;
        const isGridItem = /3x3|3×3|storyboard grid|九宫格/i.test(`${name} ${rawPrompt}`);
        items.push({
          index: items.length + 1,
          code,
          title: name !== code ? `${code} · ${name}` : code,
          isGrid: isGridItem,
          aspect: inferAspectFromText(name, rawPrompt, sec.title),
          prompt: rawPrompt,
          suggestedFilename: `${sanitizeFileName(code, `img_${items.length + 1}`)}.png`,
        });
      }
    }
  }

  // 推导推荐归档目录：短剧项目/<剧名>/01_剧本/<xxx>_图片提示词.md -> ../02_图片与分镜/初稿分镜/
  let suggestedOutputDir = "";
  if (filePath) {
    const abs = path.resolve(filePath);
    const parent = path.dirname(abs);
    if (path.basename(parent) === "01_剧本") {
      suggestedOutputDir = path.join(path.dirname(parent), "02_图片与分镜", "初稿分镜");
    } else {
      suggestedOutputDir = path.join(parent, "初稿分镜");
    }
  }

  return {
    ok: true,
    filePath: filePath ? path.resolve(filePath) : "",
    docTitle,
    suggestedOutputDir,
    hasGridSequence: items.some((x) => x.isGrid),
    items,
  };
}

function parseImagePromptFile(filePath) {
  const abs = path.resolve(String(filePath || ""));
  if (!abs || !fs.existsSync(abs)) {
    return { ok: false, error: `找不到图片提示词文件：${filePath}` };
  }
  const text = fs.readFileSync(abs, "utf8");
  return parseImagePromptMarkdown(text, abs);
}

module.exports = {
  parseImagePromptMarkdown,
  parseImagePromptFile,
};
