"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const APP_DIR = path.resolve(__dirname, "..");
const { registerCanvasIpc } = require(path.join(APP_DIR, "main", "ipc", "ipc_canvas.cjs"));
const { registerCanvasGeminiIpc } = require(path.join(APP_DIR, "main", "ipc", "ipc_canvas_gemini.cjs"));
const rhWorkflowDriver = require(path.join(APP_DIR, "main", "providers", "rh_workflow_driver.cjs"));

async function run() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "h3-canvas-test-"));
  try {
    // 1. 测试 ipc_canvas.cjs 原子存储与防休眠引用计数
    const handlers = new Map();
    const handle = (ch, fn) => handlers.set(ch, fn);
    let psStarted = false;
    const mockPsb = {
      start: () => {
        psStarted = true;
        return 101;
      },
      stop: () => {
        psStarted = false;
      },
      isStarted: () => psStarted,
    };

    const ctrl = registerCanvasIpc({
      handle,
      dialog: {},
      shell: { openPath: () => {} },
      WORKFLOW_ROOT_DIR: tmpRoot,
      getMainWindow: () => null,
      powerSaveBlocker: mockPsb,
      isElectronRuntime: true,
    });

    const saved = await handlers.get("h3:canvasSaveGraph")({
      id: "smoke_graph",
      title: "测试画布",
      nodes: [{ id: "n1", type: "video", x: 10, y: 20, data: { engine: "dreamina" } }],
      edges: [],
    });
    assert.equal(saved.ok, true);
    const loaded = await handlers.get("h3:canvasLoadGraph")("smoke_graph");
    assert.equal(loaded.ok, true);
    assert.equal(loaded.graph.nodes[0].data.engine, "dreamina");

    const listed = await handlers.get("h3:canvasListGraphs")();
    assert.equal(listed.ok, true);
    assert.equal(listed.storage, "atomic_json");
    assert.equal(listed.projects.length, 1);

    const psOn = await handlers.get("h3:setPowerSaveBlock")(true, "canvas");
    assert.equal(psOn.blocking, true);
    const psOff = await handlers.get("h3:setPowerSaveBlock")(false, "canvas");
    assert.equal(psOff.blocking, false);
    ctrl.dispose();

    const del = await handlers.get("h3:canvasDeleteGraph")("smoke_graph");
    assert.equal(del.ok, true);

    // 2. 测试 ipc_canvas_gemini.cjs 加密存储与脱敏回显（禁止明文存盘）
    registerCanvasGeminiIpc({
      handle,
      WORKFLOW_ROOT_DIR: tmpRoot,
      electronNet: null,
      encryptKeyForStorage: (s) => `enc_${Buffer.from(s).toString("base64")}`,
      decryptStoredKey: (s) => (s.startsWith("enc_") ? Buffer.from(s.slice(4), "base64").toString("utf8") : s),
      maskKey: (s) => `${s.slice(0, 4)}****${s.slice(-2)}`,
    });

    const gSave = await handlers.get("h3:geminiSaveConfig")({
      apiKey: "AIzaSyTestSecretKey99",
      textModel: "gemini-2.5-flash",
    });
    assert.equal(gSave.ok, true);
    assert.equal(gSave.config.hasApiKey, true);
    assert.equal(gSave.config.maskedApiKey, "AIza****99");
    const rawDisk = fs.readFileSync(path.join(tmpRoot, "workspace_data", "config", "gemini_config.json"), "utf8");
    assert.equal(rawDisk.includes("AIzaSyTestSecretKey99"), false, "Gemini API Key must not be stored in plaintext");

    // 3. 验证前端 4 大模块、全 6 引擎与工匠级 CSS 零违禁项
    const canvasDir = path.join(APP_DIR, "renderer", "modules", "canvas");
    const stateJs = fs.readFileSync(path.join(canvasDir, "canvas_state.js"), "utf8");
    for (const eng of ['"flow"', '"dreamina"', '"colab"', '"rh_api"', '"rh_web"', '"rh_enhanced"']) {
      assert.equal(stateJs.includes(eng), true, `Missing engine ${eng} in canvas_state.js`);
    }

    for (const f of ["canvas_state.js", "canvas_viewport.js", "canvas_nodes_ui.js", "canvas_actions.js"]) {
      const code = fs.readFileSync(path.join(canvasDir, f), "utf8");
      assert.equal(/\b(alert|confirm|prompt)\s*\(/.test(code), false, `Blocking dialog found in ${f}`);
    }

    const css = fs.readFileSync(path.join(canvasDir, "canvas_studio.css"), "utf8");
    assert.equal(/transition\s*:\s*all\b/i.test(css), false, "transition: all is forbidden in canvas_studio.css");
    assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(css), false, "Hardcoded hex colors are forbidden in canvas_studio.css");
    assert.equal(css.includes("tabular-nums"), true, "tabular-nums is required for zoom/HUD counters");

    // 4. 验证无状态共享驱动 rh_workflow_driver.cjs（RH 三档算力 + Colab 隔离 + 干爽参数注入）
    const openApiDefault = rhWorkflowDriver.buildRhOpenApiCreateBody({
      apiKey: "k1",
      workflowId: "2112081804660781057",
      nodeInfoList: [],
      instanceType: "default",
      isColab: false,
    });
    assert.equal("instanceType" in openApiDefault, false, "default Standard tier should omit instanceType");

    const openApiPlus = rhWorkflowDriver.buildRhOpenApiCreateBody({
      apiKey: "k1",
      workflowId: "2112081804660781057",
      nodeInfoList: [],
      instanceType: "plus",
      isColab: false,
    });
    assert.equal(openApiPlus.instanceType, "plus");

    const colabBody = rhWorkflowDriver.buildRhOpenApiCreateBody({
      apiKey: "colab_local_gateway",
      workflowId: "2112081804660781057",
      nodeInfoList: [],
      instanceType: "ultra",
      isColab: true,
      comfyJsonPath: "demo.json",
    });
    assert.equal("instanceType" in colabBody, false, "Colab must never send RH instanceType");
    assert.equal(colabBody.comfyJsonPath, "demo.json");

    const injectedList = rhWorkflowDriver.injectDryWorkflowNodeInfoList([], {
      workflowId: "2112081804660781057",
      shift: 14,
    });
    assert.equal(injectedList.find((x) => x.nodeId === "400").fieldValue, 0);
    assert.equal(injectedList.find((x) => x.nodeId === "333").fieldValue, 14);

    const webBodyUltra = rhWorkflowDriver.buildRhWebCreateBody({
      workflowId: "2112081804660781057",
      wfObj: { "400": { inputs: { strength_model: 1 } } },
      instanceType: "ultra",
    });
    assert.equal(webBodyUltra.body.instanceType, "ultra");

    console.log("PASS canvas_studio.test.cjs (atomic JSON, powerSaveBlocker, encrypted Beta API, 6 engines, shared RH driver, artisan CSS)");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error("FAIL canvas_studio.test.cjs:", err);
  process.exit(1);
});
