"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const APP_DIR = path.resolve(__dirname, "..");
const { DreaminaExtBridgeServer } = require(path.join(APP_DIR, "main", "core", "dreamina_ext_bridge.cjs"));

async function postJson(url, body) {
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: resp.status, json: await resp.json() };
}

async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dm-bridge-test-"));
  const fakeImgPath = path.join(tmpDir, "ref1.png");
  const fakeImgBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4, 5, 6, 7, 8]);
  fs.writeFileSync(fakeImgPath, fakeImgBytes);

  // 模拟一个云端 MP4 文件服务器（第 1 次故意 503，第 2 次返回完整 MP4，测试 5 次自动重连下载）
  const fakeMp4Buf = Buffer.alloc(4096, 0x42);
  let dlHits = 0;
  const mockCdn = http.createServer((req, res) => {
    dlHits++;
    if (dlHits === 1) {
      res.writeHead(503);
      res.end("temporary error");
      return;
    }
    res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": fakeMp4Buf.length });
    res.end(fakeMp4Buf);
  });
  await new Promise((r) => mockCdn.listen(0, "127.0.0.1", r));
  const cdnPort = mockCdn.address().port;

  const bridge = new DreaminaExtBridgeServer({ port: 0, fetchImpl: (url, opts) => fetch(String(url).replace("https://cdn.example.test", `http://127.0.0.1:${cdnPort}`), opts) }); // 安全规则只收公网 https，测试用假域名映射到本地 mock CDN
  const port = await bridge.start();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. 两个浏览器分身主动心跳报到（Chrome + Brave）
    const hb1 = await postJson(`${baseUrl}/bridge/heartbeat`, {
      workerId: "w_chrome_1",
      label: "Chrome-主号",
      browser: "Chrome",
      pageReady: true,
      mode: "video",
      model: "Seedance 2.5",
      unlimited: true,
      busy: false,
    });
    assert.equal(hb1.status, 200);
    assert.equal(hb1.json.ok, true);
    assert.equal(hb1.json.job, null);

    await postJson(`${baseUrl}/bridge/heartbeat`, {
      workerId: "w_brave_2",
      label: "Brave-2号",
      browser: "Brave",
      pageReady: true,
      mode: "video",
      model: "Seedance 2.5",
      unlimited: true,
      busy: false,
    });
    assert.equal(bridge.getPublicWorkers().length, 2);

    // 2. 工作台挑选空闲分身并下发任务
    const seat1 = bridge.pickIdleWorkerAccount();
    assert.ok(seat1 && seat1.isDreaminaExtSeat === true);
    const outPath = path.join(tmpDir, "1-1.mp4");
    const progressLogs = [];
    const jobPromise = bridge.runSegmentJob({
      workerId: seat1.workerId,
      segName: "1-1",
      prompt: "[References]\n@ref1.png test prompt",
      imgPaths: [fakeImgPath],
      model: "Seedance 2.5",
      aspectRatio: "9:16",
      resolution: "720P",
      duration: 22,
      strictUnlimited: true,
      outPath,
      onProgress: (pct, status, label) => progressLogs.push({ pct, status, label }),
    });

    // 同一分身在忙时不得被重复挑选，另一空闲分身可被并行挑选
    const seat2 = bridge.pickIdleWorkerAccount();
    assert.ok(seat2 && seat2.workerId !== seat1.workerId, "多号并行时必须挑中另一个空闲分身");

    // 3. 分身 1 下次心跳领到任务
    const hbJob = await postJson(`${baseUrl}/bridge/heartbeat`, {
      workerId: seat1.workerId,
      label: seat1.label,
      browser: "Chrome",
      pageReady: true,
      mode: "video",
      model: "Seedance 2.5",
      unlimited: true,
      busy: false,
    });
    assert.ok(hbJob.json.job && hbJob.json.job.segName === "1-1");
    assert.equal(hbJob.json.job.duration, 22);
    assert.equal(hbJob.json.job.assets.length, 1);

    // 4. 插件拉取本地参考图二进制流 + 越界索引被拒绝
    const assetResp = await fetch(hbJob.json.job.assets[0].url);
    assert.equal(assetResp.status, 200);
    const gotBytes = Buffer.from(await assetResp.arrayBuffer());
    assert.deepEqual(gotBytes, fakeImgBytes, "参考图二进制流必须 100% 字节一致");
    const badAsset = await fetch(`${baseUrl}/bridge/asset/${hbJob.json.job.jobId}/99`);
    assert.equal(badAsset.status, 404, "越界资产索引必须返回 404");

    // 5. 插件回报实时进度
    const progRes = await postJson(`${baseUrl}/bridge/progress`, {
      jobId: hbJob.json.job.jobId,
      workerId: seat1.workerId,
      pct: 68,
      status: "生成中",
      stageLabel: "云端排队/渲染中（已等待 45 分钟）",
    });
    assert.equal(progRes.json.ok, true);
    assert.ok(progressLogs.some((p) => p.pct === 68 && p.status === "生成中"));

    // 6. 插件回报成片 URL，工作台触发重连下载并原子落盘
    const compRes = await postJson(`${baseUrl}/bridge/complete`, {
      jobId: hbJob.json.job.jobId,
      workerId: seat1.workerId,
      ok: true,
      videoUrl: `https://cdn.example.test/final.mp4`,
    });
    assert.equal(compRes.json.ok, true);

    const finalRes = await jobPromise;
    assert.equal(finalRes.ok, true);
    assert.equal(fs.existsSync(outPath), true);
    assert.equal(fs.statSync(outPath).size, fakeMp4Buf.length);
    assert.equal(dlHits, 2, "下载器必须在第 1 次 503 后自动重连并在第 2 次成功");

    console.log("✅ dreamina_ext_bridge.test.cjs 端到端全链路测试通过！");
  } finally {
    await bridge.stop();
    await new Promise((r) => mockCdn.close(() => r()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error("❌ 测试失败:", err);
  process.exit(1);
});
