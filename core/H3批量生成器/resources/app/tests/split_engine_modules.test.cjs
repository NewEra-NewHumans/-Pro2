"use strict";
// main.cjs 拆分守卫：方法只定义一份，注入的依赖一个不漏（漏传会变成 undefined，到用的时候才报错）
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const APP = path.join(__dirname, "..");
const main = fs.readFileSync(path.join(APP, "main.cjs"), "utf8").replace(/\r\n/g, "\n");

const MODULES = {
  run_records: ["attachRunRecordMethods", ["nextOutputFileName", "getVersions", "parseVersionMetaFromLogs", "readFp", "readFpAll", "addFp", "getCoinLedgerFile", "readCoinLedger", "saveCoinRecord", "syncCoinLedgerFromLogAsync"]],
  settings_store: ["attachSettingsStoreMethods", ["newDefaultConfig", "loadSettings", "syncFromUserConfigJson", "syncToUserConfigJson", "saveSettings"]],
  project_files: ["attachProjectFileMethods", ["invalidateRootMdsCache", "getRootMds", "initDefaultProject", "resolveSegmentAudioPath", "getProjectMediaFiles", "invalidateProjectCompletionCache", "saveSegmentPrompt", "clearAllSegmentChannelOverrides", "_applyProjectHeader", "_loadProjectInBackground", "loadProject", "_getProjectCompletionSummary"]],
};

const names = (block) => [...block.matchAll(/^\s*([A-Za-z_]\w*)\s*(?::[^,\n]+)?,?\s*$/gm)].map((m) => m[1]).sort();

for (const [file, [fn, methods]] of Object.entries(MODULES)) {
  test(`${file}：方法齐全，main.cjs 不重复定义，依赖全部传入`, () => {
    const src = fs.readFileSync(path.join(APP, "main/core", `${file}.cjs`), "utf8");
    const proto = {};
    require(`../main/core/${file}.cjs`)[fn](proto, {});
    assert.deepEqual(Object.keys(proto).sort(), [...methods].sort());
    for (const m of methods) assert.equal(new RegExp(`\\n  (?:async )?${m}\\([^\\n]*\\{\\n`).test(main), false, `${m} 不应再留在 main.cjs`);

    const want = names(src.match(new RegExp(`function ${fn}\\(proto, \\{\\n([\\s\\S]*?)\\n\\}\\)`))[1]);
    const given = names(main.match(new RegExp(`\\n${fn}\\(H3StudioRunnerEngine\\.prototype, \\{\\n([\\s\\S]*?)\\n\\}\\);`))[1]);
    assert.ok(want.length > 0);
    assert.deepEqual(given, want);
    assert.equal(/__dirname/.test(src), false, "拆出的文件里 __dirname 会指到 main/core");
  });
}

test("工具箱拿到分镜同步函数（以前漏传，打开工具箱读不到数据）", () => {
  assert.match(main, /registerToolkitIpc\(\{[^}]*\n    syncFinalScriptsToStoryboards,/);
  assert.match(fs.readFileSync(path.join(APP, "main/ipc/ipc_toolkit.cjs"), "utf8"), /function registerToolkitIpc\(\{[^}]*syncFinalScriptsToStoryboards,/);
});

test("保存设置时 API Key 必须加密后落盘", () => {
  const { attachSettingsStoreMethods } = require("../main/core/settings_store.cjs");
  let written = "";
  const eng = {};
  attachSettingsStoreMethods(eng, {
    SETTINGS_FILE: "x.json",
    atomicWriteFileSync: (_p, text) => { written += text; },
    encryptKeyForStorage: (k) => `enc(${k.length})`,
  });
  Object.assign(eng, { settings: { configs: [{ name: "a", keys: ["plain-key-123"] }] }, log() {}, syncToUserConfigJson() {} });
  eng.saveSettings();
  assert.match(written, /enc\(13\)/);
  assert.doesNotMatch(written, /plain-key-123/);
});
