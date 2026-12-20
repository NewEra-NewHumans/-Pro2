"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const createWizardScanner = require("../main/wizard_scanner.cjs");

async function main() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "wiz_shot_naming_"));
  const projectsRoot = path.join(tmpRoot, "workspace_data", "00_剧目总库");
  const pngBytes = Buffer.from("89504e470d0a1a0a", "hex");

  function writePng(fullPath) {
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, pngBytes);
  }

  function makeScanner() {
    return createWizardScanner({
      engine: {
        proMeta: { projectsRootDir: projectsRoot },
        settings: { watchDir: path.join(tmpRoot, "prompts") },
        getPublicState: () => ({ projectPath: "", segments: [] }),
      },
      fs,
      path,
      WORKFLOW_ROOT_DIR: tmpRoot,
      DEFAULT_WORKSPACE_PATHS: {
        projectsRootDir: projectsRoot,
        draftScriptsDir: path.join(tmpRoot, "draft"),
        finalStoryboardDir: path.join(tmpRoot, "final"),
        watchDir: path.join(tmpRoot, "prompts"),
        draftStoryboardDir: path.join(tmpRoot, "draft_sb"),
        finalPanelsDir: path.join(tmpRoot, "final_panels"),
      },
      sanitizeDramaFolderName: (s) => String(s || "").trim(),
      resolveDramaProjectDirs: (baseDir, title) => {
        const root = path.join(baseDir, title);
        return {
          root,
          scripts: path.join(root, "01_剧本"),
          images: path.join(root, "02_图片与分镜"),
          prompts: path.join(root, "03_视频提示词"),
          videos: path.join(root, "04_生成成片"),
        };
      },
    });
  }

  try {
    // 1. 测试新标准命名：C01 -> P01 -> S01 -> 1-1/1-2/2-1/10-1 -> grid_01，以及 _修改前备份/1-1.png 配对为 V1/V2
    const drama1 = "测试新命名剧";
    const d1Img = path.join(projectsRoot, drama1, "02_图片与分镜", "初稿分镜");
    fs.mkdirSync(path.join(projectsRoot, drama1, "01_剧本"), { recursive: true });
    fs.writeFileSync(path.join(projectsRoot, drama1, "01_剧本", `${drama1}_初稿.md`), "# 初稿", "utf8");

    writePng(path.join(d1Img, "C01_奶奶.png"));
    writePng(path.join(d1Img, "P01_麻袋.png"));
    writePng(path.join(d1Img, "S01_垃圾场.png"));
    writePng(path.join(d1Img, "grid_01.png"));
    writePng(path.join(d1Img, "cropped", "10-1.png"));
    writePng(path.join(d1Img, "cropped", "2-1.png"));
    writePng(path.join(d1Img, "cropped", "1-2.png"));
    writePng(path.join(d1Img, "cropped", "1-1.png"));
    writePng(path.join(d1Img, "cropped", "_修改前备份", "1-1.png"));

    const scanner1 = makeScanner();
    const res1 = await scanner1.getCanvasData({ drama: drama1 });
    const assets1 = res1.activeDrama.assets;
    const names1 = assets1.map((a) => a.name);

    assert.deepStrictEqual(
      names1,
      ["C01_奶奶.png", "P01_麻袋.png", "S01_垃圾场.png", "1-1.png", "1-2.png", "2-1.png", "10-1.png", "grid_01.png"],
      `排序不符合预期: ${JSON.stringify(names1)}`
    );

    const shot11 = assets1.find((a) => a.name === "1-1.png");
    assert.strictEqual(shot11.versions.length, 2, "1-1.png 应合并为 V1/V2 两个版本");
    assert.strictEqual(shot11.versions[0].label, "V1", "备份文件应为 V1");
    assert.strictEqual(shot11.versions[1].label, "V2", "当前图应为 V2");

    // 2. 测试旧版 g1/panel_09.png 与临时拼盘 g1_v2/panel_09.png 不再误合并成假 V3
    const drama2 = "测试旧版防乱序剧";
    const d2Img = path.join(projectsRoot, drama2, "02_图片与分镜", "初稿分镜");
    fs.mkdirSync(path.join(projectsRoot, drama2, "01_剧本"), { recursive: true });
    fs.writeFileSync(path.join(projectsRoot, drama2, "01_剧本", `${drama2}_初稿.md`), "# 初稿", "utf8");

    writePng(path.join(d2Img, "cropped", "g1", "panel_09.png"));
    writePng(path.join(d2Img, "cropped", "_修改前备份", "g1", "panel_09.png"));
    writePng(path.join(d2Img, "cropped", "g1_v2", "panel_09.png"));

    const scanner2 = makeScanner();
    const res2 = await scanner2.getCanvasData({ drama: drama2 });
    const assets2 = res2.activeDrama.assets;
    assert.strictEqual(assets2.length, 1, `旧版 g1_v2 临时拼盘应跳过，不应拆出多余卡片: ${JSON.stringify(assets2.map((a) => a.relPath))}`);
    assert.strictEqual(assets2[0].versions.length, 2, "g1/panel_09.png 应只有 V1 + V2，不应出现假 V3");

    console.log("PASS wizard_scanner_naming.test.cjs (shot 1-1..10-1 ordering, V1/V2 backup pairing, legacy g1_v2 isolation)");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("FAIL wizard_scanner_naming.test.cjs:", err);
  process.exit(1);
});
