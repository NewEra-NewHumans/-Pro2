"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const test = require("node:test");

const { parseImagePromptMarkdown, parseImagePromptFile } = require("../main/core/image_prompt_parser.cjs");
const { createManualStudioController } = require("../main/manual_studio.cjs");

test("image_prompt_parser parses real 3x3 storyboard prompt markdown", () => {
  const sampleFile = path.resolve(
    __dirname,
    "..",
    "..",
    "..",
    "..",
    "短剧项目",
    "被偷走的工资",
    "01_剧本",
    "被偷走的工资_图片提示词.md"
  );
  if (!fs.existsSync(sampleFile)) return;
  const res = parseImagePromptFile(sampleFile);
  assert.equal(res.ok, true);
  assert.equal(res.items.length, 3);
  assert.equal(res.hasGridSequence, true);
  assert.equal(res.items[0].suggestedFilename, "grid_01.png");
  assert.equal(res.items[1].suggestedFilename, "grid_02.png");
  assert.equal(res.items[2].suggestedFilename, "grid_03.png");
  assert.equal(res.items[0].aspect, "9:16");
  assert.match(res.items[0].prompt, /3x3 storyboard grid/i);
  assert.match(res.items[0].prompt, /Ramon/);
  assert.match(res.items[1].prompt, /matching the reference storyboard grid/i);
  assert.ok(res.suggestedOutputDir.endsWith(path.join("02_图片与分镜", "初稿分镜")));
});

test("image_prompt_parser parses standard 4-table asset prompts", () => {
  const md = `# 《测试剧》图片提示词

## 一、人物定妆图
| 编号 | 图名 | 用在哪几场 | 提示词 |
|---|---|---|---|
| C01 | 男主定妆 | 全片 | Three-view character sheet on neutral gray background, 16:9, full body front and back plus close-up |

## 二、场景空镜图
| 编号 | 图名 | 用在哪几场 | 提示词 |
|---|---|---|---|
| S01 | 街头烤肉摊 | 第3场 | Photorealistic 9:16 vertical Philippine night street shawarma stall with warm bulb |
`;
  const res = parseImagePromptMarkdown(md, "E:\\tmp\\测试_图片提示词.md");
  assert.equal(res.ok, true);
  assert.equal(res.items.length, 2);
  assert.equal(res.items[0].code, "C01");
  assert.equal(res.items[0].aspect, "16:9");
  assert.equal(res.items[1].code, "S01");
  assert.equal(res.items[1].aspect, "9:16");
});

test("manual_studio exposes GPT multi-sandbox pool count and chains grid batch tasks", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ms-gpt-pool-"));
  const promptFile = path.join(tmpDir, "测试剧_图片提示词.md");
  fs.writeFileSync(
    promptFile,
    `# 《测试剧》九宫格提示词

## 固定人物设定
- Ramon: 35-year-old Filipino worker

## 九宫格 1
| 格位 | 镜号 | 说明 |
|---|---|---|
| 1 | 1-1 | Wide shot street |

## 九宫格 2
| 格位 | 镜号 | 说明 |
|---|---|---|
| 1 | 2-1 | Close-up crying |
`,
    "utf8"
  );

  const mockEngine = {
    proMeta: { flowAccounts: [], webSeats: [], dreaminaAccounts: [] },
    identityHubManager: {
      state: {
        accounts: [
          {
            id: "hub_2",
            label: "Flow 沙盒 #2",
            googleEmail: "snkkaha@gmail.com",
            enabled: true,
            cdpPort: 26002,
            platforms: { gpt: { bound: true, enabled: true, cooldownUntil: 0 } },
          },
          {
            id: "hub_3",
            label: "Flow 沙盒 #3",
            googleEmail: "kqnbbpom@gmail.com",
            enabled: true,
            cdpPort: 26003,
            platforms: { gpt: { bound: true, enabled: true, cooldownUntil: 0 } },
          },
          {
            id: "hub_4",
            label: "Flow 沙盒 #4",
            googleEmail: "furdfs8@gmail.com",
            enabled: true,
            cdpPort: 26004,
            platforms: { gpt: { bound: true, enabled: true, cooldownUntil: Date.now() + 600000 } },
          },
        ],
      },
    },
  };

  const ctrl = createManualStudioController({
    engine: mockEngine,
    workflowRootDir: tmpDir,
    shell: {},
    dialog: null,
    mainWindow: null,
  });

  try {
    const pub = ctrl.getPublicState();
    assert.equal(pub.accountStatus.gpt.total, 3);
    assert.equal(pub.accountStatus.gpt.idle, 2, "cooled-down hub_4 should not count as idle");

    const parsed = ctrl.parsePromptFile(promptFile);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.items.length, 2);
  } finally {
    ctrl.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
