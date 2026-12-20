"use strict";
// 26.12.09.9：机器握手码固定保存在 APPDATA 目录，重启后不再变化
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const mainSrc = fs.readFileSync(path.join(__dirname, "..", "main.cjs"), "utf8").replace(/\r\n/g, "\n");

function loadMethod() {
  const start = mainSrc.indexOf("  getMachineHandshakeToken() {");
  const end = mainSrc.indexOf("\n  }\n", start) + 4;
  return mainSrc.slice(start, end);
}

test("握手码：main.cjs 不再引用未定义的 USER_DATA_DIR", () => {
  assert.equal(/USER_DATA_DIR/.test(mainSrc), false);
  assert.match(loadMethod(), /path\.join\(APPDATA_DIR, "client_handshake_token\.txt"\)/);
});

test("握手码：第一次生成后写入文件，换个引擎实例（相当于重启）读到的是同一个", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "h3token-"));
  const APPDATA_DIR = path.join(dir, "H3批量生成器");
  const crypto = require("node:crypto");
  const Cls = new Function("fs", "path", "os", "crypto", "APPDATA_DIR", `return class { ${loadMethod()} }`)(fs, path, os, crypto, APPDATA_DIR);
  const t1 = new Cls().getMachineHandshakeToken();
  const t2 = new Cls().getMachineHandshakeToken();
  assert.equal(t1, t2);
  assert.ok(t1.length >= 8);
  assert.equal(fs.readFileSync(path.join(APPDATA_DIR, "client_handshake_token.txt"), "utf8"), t1);
  assert.equal(t1.endsWith(`_${process.pid}`), false, "不应走进程号兜底");
  fs.rmSync(dir, { recursive: true, force: true });
});
