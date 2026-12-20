// 防复发：①通道拖动期间不许搬 DOM 节点（会触发 lostpointercapture，变成一次只能挪一格）；②插件状态只在登录状态卡里显示小标识
const fs = require("fs"), path = require("path"), assert = require("assert");
const read = (p) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");

const motion = read("renderer/modules/obsidian_studio_motion.js");
const paint = motion.slice(motion.indexOf("function paintDrag()"), motion.indexOf("function endDrag("));
assert(paint.length > 100, "找不到 paintDrag");
assert(!/insertBefore|appendChild|\.before\(|\.after\(/.test(paint), "拖动过程中不许搬 DOM 节点");
assert(/setProperty\(prop, val, "important"\)/.test(motion), "拖动行内样式必须用 important，否则会被主题 :active 盖掉");

const pool = read("renderer/modules/dreamina_pool.js");
assert(!pool.includes("浏览器插件桥接"), "插件长条应已移除");
assert(pool.includes("dm-ext-chip") && /^\s+showExtBridgeInfo,$/m.test(pool), "登录状态卡应有插件小标识");
console.log("PASS: channel_drag_and_ext_chip.test.cjs");
