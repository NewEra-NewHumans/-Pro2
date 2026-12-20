"use strict";
// RH 增强通道：参考图缺失必须报错，不能静默跳过（否则图片整体前移、"第 N 张图"错位导致穿帮）。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { runRhEnhancedVideo } = require("../main/rh_enhanced_engine.cjs");

test("中间缺一张参考图时，在联网前就报错并指出第几张", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rhe-"));
  const a = path.join(dir, "a.png");
  const c = path.join(dir, "c.png");
  fs.writeFileSync(a, "x");
  fs.writeFileSync(c, "x");
  const origFetch = global.fetch;
  let fetched = false;
  global.fetch = async () => {
    fetched = true;
    throw new Error("should not fetch");
  };
  try {
    await assert.rejects(
      runRhEnhancedVideo({ rhToken: "t", prompt: "p", images: [a, path.join(dir, "missing.png"), c], duration: 8, outPath: path.join(dir, "out.mp4") }),
      /第 2 张/
    );
    assert.equal(fetched, false);
  } finally {
    global.fetch = origFetch;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
