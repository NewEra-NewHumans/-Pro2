const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const APP_DIR = path.resolve(__dirname, "..");

test("hot-reload of queued segment syncs prev._runningHash to s.hash", () => {
  const src = fs.readFileSync(path.join(APP_DIR, "main", "core", "project_files.cjs"), "utf8");
  assert.match(
    src,
    /prev\.hash\s*=\s*s\.hash;\s*if\s*\(prev\.status\s*===\s*"排队中"\)\s*\{\s*prev\._runningHash\s*=\s*s\.hash;\s*\}/,
    "project_files.cjs must refresh prev._runningHash when hot-reloading a queued segment"
  );
});

test("providers snapshot current seg.hash (not stale queued _runningHash) on actual submit", () => {
  const files = [
    ["main/providers/rh_runner_provider.cjs", 3],
    ["main/providers/dreamina_provider.cjs", 1],
    ["main/providers/flow_runner_provider.cjs", 1],
  ];
  for (const [rel, expectedCount] of files) {
    const src = fs.readFileSync(path.join(APP_DIR, rel), "utf8");
    const matches = src.match(/const runningHash = seg\.hash \|\| seg\._runningHash;/g) || [];
    assert.equal(
      matches.length,
      expectedCount,
      `${rel} should snapshot seg.hash before falling back to seg._runningHash (${expectedCount} sites)`
    );
  }
});
