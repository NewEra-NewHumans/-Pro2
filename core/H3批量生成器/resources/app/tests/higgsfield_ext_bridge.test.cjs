"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const { HiggsfieldExtBridgeServer } = require("../main/core/higgsfield_ext_bridge.cjs");

async function main() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hf-bridge-test-"));
  const imgPath = path.join(tmpDir, "ref_01.png");
  const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...Buffer.alloc(200, 0x42)]);
  fs.writeFileSync(imgPath, fakePng);
  const outMp4 = path.join(tmpDir, "out_hf_01.mp4");

  // Mock CDN：第一次 503，第二次返回完整 MP4，验证 5 次断网重连原子下载
  let cdnHits = 0;
  const fakeMp4 = Buffer.concat([Buffer.from("ftypmp42"), Buffer.alloc(4096, 0x55)]);
  const cdnServer = http.createServer((req, res) => {
    cdnHits += 1;
    if (cdnHits === 1) {
      res.writeHead(503);
      res.end("temporary unavailable");
      return;
    }
    res.writeHead(200, { "Content-Type": "video/mp4", "Content-Length": fakeMp4.length });
    res.end(fakeMp4);
  });
  await new Promise((r) => cdnServer.listen(0, "127.0.0.1", r));
  const cdnPort = cdnServer.address().port;

  const bridge = new HiggsfieldExtBridgeServer({ port: 0, fetchImpl: (url, opts) => fetch(String(url).replace("https://cdn.example.test", `http://127.0.0.1:${cdnPort}`), opts) }); // 安全规则只收公网 https，测试用假域名映射到本地 mock CDN
  const port = await bridge.start();
  assert.ok(port > 0, "bridge port should be allocated");

  try {
    // 1. Ping
    const pingRes = await fetch(`http://127.0.0.1:${port}/bridge/ping`).then((r) => r.json());
    assert.equal(pingRes.ok, true);
    assert.equal(pingRes.service, "video-workbench-higgsfield-bridge");

    // 2. Chrome (video, 2并发) + Brave (image, 1并发) 注册心跳
    await fetch(`http://127.0.0.1:${port}/bridge/heartbeat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        workerId: "hf_chrome_1",
        label: "Chrome-Higgsfield",
        browser: "Chrome",
        pageReady: true,
        mode: "video",
        unlimited: true,
        maxConcurrent: 2,
        runningCount: 0,
      }),
    });
    await fetch(`http://127.0.0.1:${port}/bridge/heartbeat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        workerId: "hf_brave_img",
        label: "Brave-生图",
        browser: "Brave",
        pageReady: true,
        mode: "image",
        unlimited: true,
        maxConcurrent: 1,
        runningCount: 0,
      }),
    });

    const vidSeat = bridge.pickIdleWorkerAccount({ mode: "video" });
    assert.ok(vidSeat && vidSeat.workerId === "hf_chrome_1", "video job should pick video worker");
    const imgSeat = bridge.pickIdleWorkerAccount({ mode: "image" });
    assert.ok(imgSeat && imgSeat.workerId === "hf_brave_img", "image job should pick image worker");

    // 3. 派发视频任务并由模拟插件领取 + 拉图 + 回报进度 + 回传成片
    const progressEvents = [];
    const jobPromise = bridge.runJob({
      workerId: vidSeat.workerId,
      mode: "video",
      segName: "HF-1",
      prompt: "cinematic dolly push-in",
      imgPaths: [imgPath],
      model: "Seedance 2.5",
      aspectRatio: "9:16",
      resolution: "720P",
      duration: 10,
      strictUnlimited: true,
      outPath: outMp4,
      onProgress: (pct, status, label) => progressEvents.push({ pct, status, label }),
    });

    const hb2 = await fetch(`http://127.0.0.1:${port}/bridge/heartbeat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        workerId: "hf_chrome_1",
        pageReady: true,
        mode: "video",
        unlimited: true,
        maxConcurrent: 2,
        runningCount: 0,
      }),
    }).then((r) => r.json());
    assert.ok(hb2.job && hb2.job.jobId, "worker should receive dispatched job");
    assert.equal(hb2.job.assets.length, 1);

    // 拉取参考图并校验二进制一致 + 越界 404
    const assetBuf = Buffer.from(await fetch(hb2.job.assets[0].url).then((r) => r.arrayBuffer()));
    assert.ok(assetBuf.equals(fakePng), "asset bytes should match");
    const badRes = await fetch(`http://127.0.0.1:${port}/bridge/asset/${hb2.job.jobId}/9`);
    assert.equal(badRes.status, 404);

    // 上报进度 + 回传成片（触发 503 重试下载）
    await fetch(`http://127.0.0.1:${port}/bridge/progress`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId: hb2.job.jobId, pct: 60, status: "生成中", stageLabel: "云端排队中" }),
    });
    await fetch(`http://127.0.0.1:${port}/bridge/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jobId: hb2.job.jobId, ok: true, mediaUrl: `https://cdn.example.test/final.mp4` }),
    });

    const finalRes = await jobPromise;
    assert.equal(finalRes.ok, true);
    assert.equal(cdnHits, 2, "CDN should retry after initial 503");
    assert.ok(fs.existsSync(outMp4), "downloaded mp4 should exist");
    assert.ok(fs.readFileSync(outMp4).equals(fakeMp4), "downloaded mp4 bytes should match");
    assert.ok(progressEvents.length >= 2, "progress events should be recorded");

    console.log("✅ higgsfield_ext_bridge.test.cjs 端到端全链路测试通过！");
  } finally {
    await bridge.stop();
    await new Promise((r) => cdnServer.close(r));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
