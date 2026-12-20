"use strict";

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const rhEnhancedEngine = require(path.join(__dirname, "..", "main", "rh_enhanced_engine.cjs"));

async function main() {
  console.log("=== Running RH-Enhanced Engine Unit Tests ===");

  // 1. 测试官方 grp.children 结构动态解析（优先匹配 Multi-Reference）
  assert.strictEqual(
    typeof rhEnhancedEngine.extractEnhancedModelMetaFromResponse,
    "function",
    "extractEnhancedModelMetaFromResponse should be exported"
  );
  const officialPayload = {
    categories: {
      VIDEO: [
        {
          type: "group",
          groupKey: "grp_other",
          groupName: "Other Model",
          children: [{ bindingId: "111", skuId: "222", name: "Other Video" }],
        },
        {
          type: "group",
          groupKey: "grp_5947bf0b6892",
          groupName: "Minimax H3-RH Enhanced",
          children: [
            { bindingId: "999002", skuId: "888002", name: "Minimax H3 RH Enhanced Text-to-Video" },
            { bindingId: "999001", skuId: "888001", name: "Minimax H3 RH Enhanced Multi-Reference" },
            { bindingId: "999003", skuId: "888003", name: "Minimax H3 RH Enhanced Image-to-Video" },
          ],
        },
      ],
    },
  };
  const parsedOfficial = rhEnhancedEngine.extractEnhancedModelMetaFromResponse(officialPayload);
  assert.deepStrictEqual(
    parsedOfficial,
    { bindingId: "999001", skuId: "888001" },
    "should parse grp.children and prefer Multi-Reference child"
  );

  // 兼容旧版 grp.models 结构
  const legacyPayload = {
    categories: {
      VIDEO: [
        {
          models: [
            {
              modelKey: "grp_5947bf0b6892",
              name: "Minimax H3 RH Enhanced Multi-Reference",
              bindingId: "777001",
              skus: [{ skuId: "666001" }],
            },
          ],
        },
      ],
    },
  };
  assert.deepStrictEqual(
    rhEnhancedEngine.extractEnhancedModelMetaFromResponse(legacyPayload),
    { bindingId: "777001", skuId: "666001" },
    "should remain compatible with legacy grp.models"
  );

  // 2. 测试可重试入队错误判定
  assert.strictEqual(
    typeof rhEnhancedEngine.isRetryableCommitError,
    "function",
    "isRetryableCommitError should be exported"
  );
  assert.strictEqual(rhEnhancedEngine.isRetryableCommitError("任务提交失败: 多次生成均未入队成功", 200), true);
  assert.strictEqual(rhEnhancedEngine.isRetryableCommitError("系统繁忙，请稍后再试", 200), true);
  assert.strictEqual(rhEnhancedEngine.isRetryableCommitError("HTTP 503", 503), true);
  assert.strictEqual(rhEnhancedEngine.isRetryableCommitError("HTTP 429 Too Many Requests", 429), true);
  assert.strictEqual(rhEnhancedEngine.isRetryableCommitError("NOT_ENOUGH_POWER_VALUE", 200), false);
  assert.strictEqual(rhEnhancedEngine.isRetryableCommitError("余额不足", 200), false);
  assert.strictEqual(rhEnhancedEngine.isRetryableCommitError("免费次数已用完", 200), false);
  assert.strictEqual(rhEnhancedEngine.isRetryableCommitError("token expired", 401), false);

  // 准备临时测试图与输出目录
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rh-enh-test-"));
  const fakeImg = path.join(tmpDir, "ref1.png");
  fs.writeFileSync(fakeImg, Buffer.from("fake-png-bytes-123456"));
  const fakeVideoBytes = Buffer.alloc(8192, 0x41);

  const origFetch = global.fetch;
  try {
    // Helper to build a mock fetch
    const makeMockFetch = ({ commitResponses }) => {
      const stats = { uploads: 0, prepares: 0, commits: 0, requestIds: [] };
      const fn = async (url, opts = {}) => {
        const u = String(url);
        if (u.includes("/qc-service/api/qc/v2/models")) {
          return { ok: true, status: 200, json: async () => ({ code: 0, data: officialPayload }) };
        }
        if (u.includes("/api/storage/getCredentials")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              code: 0,
              data: {
                accessKey: "ak",
                secretKey: "sk",
                bucket: "bkt",
                endpoint: "s3.example.com",
                region: "ap-hongkong",
                cdnDomain: "cdn.example.com",
              },
            }),
          };
        }
        if (u.includes("s3.example.com") && opts.method === "PUT") {
          stats.uploads++;
          return { ok: true, status: 200, text: async () => "" };
        }
        if (u.includes("/qc-service/task/quick-creation/prepare")) {
          stats.prepares++;
          const body = JSON.parse(opts.body);
          stats.requestIds.push(body.clientRequestId);
          return {
            ok: true,
            status: 200,
            json: async () => ({
              code: 0,
              data: {
                prepareToken: `pt_${stats.prepares}`,
                quoteId: `q_${stats.prepares}`,
                feePreview: { free: true },
              },
            }),
          };
        }
        if (u.includes("/qc-service/task/quick-creation/commit")) {
          const idx = stats.commits++;
          const spec = commitResponses[Math.min(idx, commitResponses.length - 1)];
          return { ok: spec.httpStatus < 400, status: spec.httpStatus || 200, json: async () => spec.json };
        }
        if (u.includes("/qc-service/task/quick-creation/batchStatus")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              code: 0,
              data: [{ taskId: "task_ok_1", taskStatus: "SUCCESS", outputList: [{ fileUrl: "https://cdn.example.com/out.mp4" }] }],
            }),
          };
        }
        if (u === "https://cdn.example.com/out.mp4") {
          return { ok: true, status: 200, arrayBuffer: async () => fakeVideoBytes };
        }
        throw new Error(`Unexpected fetch URL in test: ${u}`);
      };
      return { fn, stats };
    };

    // 3. Case A: 前两次入队失败，第 3 次成功 -> 只上传 1 次图，prepare/commit 各 3 次，clientRequestId 每次不同
    {
      const { fn, stats } = makeMockFetch({
        commitResponses: [
          { httpStatus: 200, json: { code: 500, msg: "任务提交失败: 多次生成均未入队成功" } },
          { httpStatus: 200, json: { code: 500, msg: "任务提交失败: 多次生成均未入队成功" } },
          { httpStatus: 200, json: { code: 0, data: { taskId: "task_ok_1" } } },
        ],
      });
      global.fetch = fn;
      const outPath = path.join(tmpDir, "case_a.mp4");
      const progressLabels = [];
      const res = await rhEnhancedEngine.runRhEnhancedVideo({
        rhToken: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1MSJ9.sig",
        prompt: "test prompt",
        images: [fakeImg],
        duration: 8,
        outPath,
        commitRetryDelaysMs: [10, 15, 20],
        pollIntervalMs: 10,
        onProgress: (_pct, label) => progressLabels.push(label),
      });
      assert.strictEqual(res.taskId, "task_ok_1");
      assert.strictEqual(stats.uploads, 1, "should NOT re-upload reference image on commit retry");
      assert.strictEqual(stats.prepares, 3, "should re-prepare before each retry commit");
      assert.strictEqual(stats.commits, 3, "should retry commit until success");
      assert.strictEqual(new Set(stats.requestIds).size, 3, "each retry should use a fresh clientRequestId");
      assert.ok(progressLabels.some((s) => /重试/.test(s)), "should emit retry progress label");
      assert.ok(fs.existsSync(outPath), "output mp4 should be saved");
    }

    // 4. Case B: 全部重试都失败 -> 抛出含重试次数的明确报错
    {
      const { fn, stats } = makeMockFetch({
        commitResponses: [
          { httpStatus: 200, json: { code: 500, msg: "任务提交失败: 多次生成均未入队成功" } },
        ],
      });
      global.fetch = fn;
      let caught = "";
      try {
        await rhEnhancedEngine.runRhEnhancedVideo({
          rhToken: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1MSJ9.sig",
          prompt: "test prompt",
          images: [fakeImg],
          duration: 8,
          outPath: path.join(tmpDir, "case_b.mp4"),
          commitRetryDelaysMs: [10, 10, 10],
          pollIntervalMs: 10,
        });
      } catch (e) {
        caught = String(e.message || e);
      }
      assert.strictEqual(stats.commits, 4, "1 initial + 3 retries = 4 commits");
      assert.ok(caught.includes("多次生成均未入队成功"), `unexpected error: ${caught}`);
      assert.ok(caught.includes("重试 3 次"), `error should report retry count: ${caught}`);
    }

    // 5. Case C: 额度不足 -> 不重试，直接抛出 RH_ENHANCED_NO_QUOTA
    {
      const { fn, stats } = makeMockFetch({
        commitResponses: [
          { httpStatus: 200, json: { code: 400, msg: "NOT_ENOUGH_POWER_VALUE" } },
        ],
      });
      global.fetch = fn;
      let caught = "";
      try {
        await rhEnhancedEngine.runRhEnhancedVideo({
          rhToken: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1MSJ9.sig",
          prompt: "test prompt",
          images: [fakeImg],
          duration: 8,
          outPath: path.join(tmpDir, "case_c.mp4"),
          commitRetryDelaysMs: [10, 10, 10],
          pollIntervalMs: 10,
        });
      } catch (e) {
        caught = String(e.message || e);
      }
      assert.strictEqual(stats.commits, 1, "quota error must NOT be retried");
      assert.ok(caught.startsWith("RH_ENHANCED_NO_QUOTA:"), `unexpected error: ${caught}`);
    }

    // 6. Case D: 等待重试期间用户点停止 -> 立刻中断抛 USER_STOPPED
    {
      const { fn, stats } = makeMockFetch({
        commitResponses: [
          { httpStatus: 200, json: { code: 500, msg: "任务提交失败: 多次生成均未入队成功" } },
        ],
      });
      global.fetch = fn;
      const ac = new AbortController();
      const t0 = Date.now();
      setTimeout(() => ac.abort(), 30);
      let caught = "";
      try {
        await rhEnhancedEngine.runRhEnhancedVideo({
          rhToken: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1MSJ9.sig",
          prompt: "test prompt",
          images: [fakeImg],
          duration: 8,
          outPath: path.join(tmpDir, "case_d.mp4"),
          signal: ac.signal,
          commitRetryDelaysMs: [5000, 10000],
          pollIntervalMs: 10,
        });
      } catch (e) {
        caught = String(e.message || e);
      }
      const elapsed = Date.now() - t0;
      assert.strictEqual(caught, "USER_STOPPED", `expected USER_STOPPED, got ${caught}`);
      assert.strictEqual(stats.commits, 1, "aborted during sleep should not fire second commit");
      assert.ok(elapsed < 1000, `abort should wake up immediately, took ${elapsed}ms`);
    }
  } finally {
    global.fetch = origFetch;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  console.log("✅ All RH-Enhanced Engine Unit Tests Passed!");
}

main().catch((err) => {
  console.error("❌ RH-Enhanced Engine Unit Tests Failed:", err);
  process.exit(1);
});
