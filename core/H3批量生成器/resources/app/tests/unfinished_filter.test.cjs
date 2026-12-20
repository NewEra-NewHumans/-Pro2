// 「未完成」筛选：口径、数量与「跑全部未完成（N）」按钮保持一致
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8").replace(/\r\n/g, "\n");
const core = read("renderer/modules/studio_core.js");
const html = read("index.html");

const start = core.indexOf("function isSegUnfinished(s)");
const end = core.indexOf("function renderAll(st)");
assert.ok(start > 0 && end > start, "缺少 isSegUnfinished");
const filterWith = new Function("segs", "filter", `const CURRENT_FILTER = filter;\n${core.slice(start, end)}\nreturn getFilteredSegments(segs).map((s) => s.status);`);

const todo = ["未跑", "排队中", "上传图片", "生成中", "下载中", "有改动", "失败", "缺图", "已停止"];
const segs = [...todo, "已完成"].map((status) => ({ status }));
assert.deepStrictEqual(filterWith(segs, "unfinished"), todo);
assert.strictEqual(filterWith(segs, "all").length, segs.length);
assert.deepStrictEqual(filterWith([{ status: "已完成", note: "要改" }], "unfinished"), [], "已出片但有反馈的段归「需修改」，不算未完成");

assert.ok(html.includes('data-filter="unfinished"') && html.includes('id="fCntUnfinished"'), "筛选栏缺少「未完成」");
assert.ok(core.includes("segs.filter(isSegUnfinished).length"), "「未完成」数量未更新");
assert.ok(read("renderer/modules/ux_enhancements.js").includes("segs.filter(isSegUnfinished).length"), "跑全部按钮未共用同一口径");
console.log("PASS unfinished_filter");
