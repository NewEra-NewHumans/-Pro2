"use strict";
const { swallow: __swallow } = require("../core/swallow.cjs");

/**
 * 系统诊断、在线升级、环境自检、缓存清理与数据统计 IPC 路由模块（从 main.cjs 独立拆分）
 */

const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");
const https = require("node:https");
const { execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const os = require("node:os");
const {
  parseGithubRelease,
  GITHUB_RELEASES_LATEST_API,
  GITHUB_RELEASES_PAGE,
} = require("../core/cloud_updater.cjs");

function registerSystemAndUpdaterIpc({
  handle,
  engine,
  app,
  dialog,
  shell,
  getMainWindow,
  appDir,
  APPDATA_DIR,
  APP_VERSION,
  CLOUD_UPDATE_DOC_ID,
  DEFAULT_WORKSPACE_PATHS,
  WORKFLOW_ROOT_DIR,
  PYTHON_CMD,
  smokeMode,
  envPreflightMod,
  parseCloudUpdateDoc,
  electronNet,
  projectStateMod,
  analyticsLedgerMod,
}) {
  const __dirname = appDir;
  handle("h3:runDiagnostics", async () => {
    return await engine.runDiagnostics();
  });

  const githubFetch = (url, timeoutMs) => {
    const fetchFn =
      electronNet && typeof electronNet.fetch === "function" ? electronNet.fetch.bind(electronNet) : fetch;
    return fetchFn(url, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": `VideoWorkbenchPro/${APP_VERSION}`,
        Accept: "application/vnd.github+json",
        "Cache-Control": "no-cache",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
  };

  // 拉 GitHub latest release 并解析；失败抛带中文提示的 Error
  const fetchLatestReleaseInfo = async (localVer) => {
    let resp;
    try {
      resp = await githubFetch(GITHUB_RELEASES_LATEST_API, 10000);
    } catch (err) {
      throw new Error(`连不上 GitHub，请检查网络后重试（${String((err && err.message) || err).slice(0, 120)}）`);
    }
    if (resp.status === 403 || resp.status === 429) {
      throw new Error("GitHub 接口限流（请求太频繁），请过一会儿再点「重新检测」");
    }
    if (!resp.ok) {
      throw new Error(`GitHub 返回 HTTP ${resp.status}，暂时查不到新版本，请稍后再试`);
    }
    const json = await resp.json();
    return parseGithubRelease(json, localVer);
  };

  handle("h3:checkAppUpdate", async (payload) => {
    const opts = payload && typeof payload === "object" ? payload : {};
    const localVer = String(opts.localVersion || APP_VERSION).trim() || APP_VERSION;
    // 旧测试路径保留：mockText 仍走旧 Google 文档解析器
    if (typeof opts.mockText === "string") {
      return parseCloudUpdateDoc(opts.mockText, localVer, CLOUD_UPDATE_DOC_ID);
    }
    if (smokeMode && !opts.forceNetwork) {
      return {
        ok: true,
        source: "github",
        currentVersion: localVer,
        latestVersion: localVer,
        hasUpdate: false,
        unconfiguredDoc: false,
        updateDate: "",
        downloadUrl: GITHUB_RELEASES_PAGE,
        docUrl: GITHUB_RELEASES_PAGE,
        notes: [],
        canAutoUpdate: false,
      };
    }
    try {
      return await fetchLatestReleaseInfo(localVer);
    } catch (err) {
      return {
        ok: false,
        source: "github",
        currentVersion: localVer,
        latestVersion: localVer,
        hasUpdate: false,
        downloadUrl: GITHUB_RELEASES_PAGE,
        docUrl: GITHUB_RELEASES_PAGE,
        notes: [],
        canAutoUpdate: false,
        error: String((err && err.message) || err || "检查更新失败"),
      };
    }
  });

  // 覆盖升级执行（手动导入与一键升级共用）：保留个人资料，逻辑同 upgrade_workflow.py
  const applyUpgradeZip = (zipPath) => {
    const upgScript = path.join(WORKFLOW_ROOT_DIR, "core", "upgrade_workflow.py");
    if (!fs.existsSync(upgScript)) {
      return { ok: false, error: `缺少升级脚本: ${upgScript}` };
    }
    try {
      const out = execFileSync(
        PYTHON_CMD,
        [upgScript, "--zip", zipPath, "--target", WORKFLOW_ROOT_DIR, "--json"],
        {
          encoding: "utf8",
          timeout: 120000,
          windowsHide: true,
          cwd: WORKFLOW_ROOT_DIR,
        }
      ).trim();
      const lastLine = out.split(/\r?\n/).filter(Boolean).pop() || "{}";
      return JSON.parse(lastLine);
    } catch (err) {
      const raw = String((err && err.stdout) || (err && err.stderr) || (err && err.message) || err);
      try {
        const lastLine = raw.trim().split(/\r?\n/).filter(Boolean).pop() || "";
        if (lastLine.startsWith("{")) return JSON.parse(lastLine);
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_system_and_updater.cjs:applyUpgradeZip", _swallowErr); }
      return { ok: false, error: raw.slice(0, 260) };
    }
  };

  // 一键升级：不信任渲染层传的 URL，内部重新查 latest、重新选资产、校验哈希后覆盖升级
  handle("h3:downloadAndApplyUpdate", async () => {
    let tmpZip = "";
    try {
      const info = await fetchLatestReleaseInfo(APP_VERSION);
      if (!info.hasUpdate) {
        return { ok: false, error: `当前已是最新版本 v${APP_VERSION}，无需升级` };
      }
      if (!info.canAutoUpdate || !info.assetUrl) {
        return { ok: false, error: "最新 Release 里没有可自动安装的覆盖升级包，请打开 GitHub Release 页手动下载" };
      }
      let assetHost = "";
      try { assetHost = new URL(info.assetUrl).hostname; } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_system_and_updater.cjs:downloadAndApplyUpdate", _swallowErr); }
      if (assetHost !== "github.com") {
        return { ok: false, error: "升级包下载地址不是 github.com，已拒绝下载" };
      }
      const resp = await githubFetch(info.assetUrl, 120000);
      if (!resp.ok) {
        return { ok: false, error: `下载升级包失败（HTTP ${resp.status}），请稍后重试或到 GitHub 手动下载` };
      }
      const MAX_BYTES = 50 * 1024 * 1024;
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length === 0 || buf.length > MAX_BYTES) {
        return { ok: false, error: `升级包大小异常（${buf.length} 字节），已取消升级` };
      }
      if (info.sha256) {
        const actual = crypto.createHash("sha256").update(buf).digest("hex");
        if (actual !== info.sha256) {
          return { ok: false, error: "升级包 SHA256 校验不通过（文件可能损坏或被篡改），已取消升级，请重试" };
        }
      }
      tmpZip = path.join(os.tmpdir(), `h3-update-${info.latestVersion}-${Date.now()}.zip`);
      fs.writeFileSync(tmpZip, buf);
      const result = applyUpgradeZip(tmpZip);
      return { ...result, latestVersion: info.latestVersion, assetName: info.assetName };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err || "一键升级失败") };
    } finally {
      if (tmpZip) {
        try { fs.unlinkSync(tmpZip); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_system_and_updater.cjs:downloadAndApplyUpdate", _swallowErr); }
      }
    }
  });

  // 商业级安全覆盖升级：选择新版完整包或轻量覆盖升级包 (.zip)，100% 跳过保留用户短剧项目/记忆库/知识库/账号配置
  handle("h3:importUpgradeZip", async (payload = {}) => {
    let zipPath = String((payload && payload.zipPath) || "").trim();
    if (!zipPath) {
      if (!dialog) {
        return { ok: false, canceled: true, error: "当前窗口不可用" };
      }
      const pick = await dialog.showOpenDialog(typeof getMainWindow === "function" ? getMainWindow() : null, {
        title: "选择新版完整包或老客户覆盖升级包 (.zip)",
        properties: ["openFile"],
        filters: [{ name: "工作流升级包 (*.zip)", extensions: ["zip"] }],
      });
      if (pick.canceled || !pick.filePaths || !pick.filePaths.length) {
        return { ok: false, canceled: true };
      }
      zipPath = pick.filePaths[0];
    }
    return applyUpgradeZip(zipPath);
  });

  handle("h3:relaunchApp", () => {
    if (app && typeof app.relaunch === "function") {
      app.relaunch();
      app.exit(0);
      return { ok: true };
    }
    return { ok: false, error: "当前环境不支持自动重启" };
  });

  handle("h3:getEnvPreflight", () => {
    const pf = envPreflightMod.runEnvPreflight({
      appDir: __dirname,
      workflowRoot: WORKFLOW_ROOT_DIR,
      appDataDir: APPDATA_DIR,
      pythonCmd: PYTHON_CMD,
      detectBrowserSpec: (bt) => engine.detectInstalledBrowserSpec(bt),
    });
    engine._lastEnvPreflight = pf;
    return pf;
  });

  // 辅助：查询本机 NVIDIA 显存使用情况
  const queryLocalGpuVram = () => {
    try {
      const out = execFileSync("nvidia-smi", ["--query-gpu=memory.used,memory.total,name", "--format=csv,noheader,nounits"], {
        encoding: "utf8",
        timeout: 3500,
        windowsHide: true,
      }).trim();
      const firstLine = out.split(/\r?\n/)[0] || "";
      const parts = firstLine.split(",").map((s) => s.trim());
      if (parts.length >= 2) {
        const usedMiB = Number(parts[0]) || 0;
        const totalMiB = Number(parts[1]) || 0;
        const gpuName = parts[2] || "NVIDIA GPU";
        return {
          ok: true,
          usedMiB,
          totalMiB,
          gpuName,
          text: `${usedMiB} MiB / ${totalMiB} MiB`,
          pct: totalMiB > 0 ? Math.round((usedMiB / totalMiB) * 100) : 0,
        };
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_system_and_updater.cjs:queryLocalGpuVram", _swallowErr); }
    return { ok: false, usedMiB: 0, totalMiB: 0, gpuName: "", text: "未检测到本地独显", pct: 0 };
  };

  // 辅助：HTTP JSON 请求（用于本机 18188 Colab 网关与 8188 ComfyUI）
  const localHttpJson = (urlStr, method = "GET", bodyObj = null, timeoutMs = 4000) => {
    return new Promise((resolve) => {
      try {
        const u = new URL(urlStr);
        const bodyBuf = bodyObj ? Buffer.from(JSON.stringify(bodyObj), "utf8") : null;
        const req = http.request(
          {
            hostname: u.hostname,
            port: u.port || 80,
            path: u.pathname + u.search,
            method,
            timeout: timeoutMs,
            headers: bodyBuf
              ? { "Content-Type": "application/json", "Content-Length": bodyBuf.length }
              : {},
          },
          (res) => {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () => {
              const raw = Buffer.concat(chunks).toString("utf8");
              try {
                resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data: JSON.parse(raw) });
              } catch {
                resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, data: raw });
              }
            });
          }
        );
        req.on("error", (err) => resolve({ ok: false, error: String(err.message || err) }));
        req.on("timeout", () => {
          try { req.destroy(); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_system_and_updater.cjs:localHttpJson", _swallowErr); }
          resolve({ ok: false, error: "timeout" });
        });
        if (bodyBuf) req.write(bodyBuf);
        req.end();
      } catch (err) {
        resolve({ ok: false, error: String(err.message || err) });
      }
    });
  };

  // 缓存与空间一键清理（支持按保留天数：3天 / 30天 / 90天 / 全部清理）
  const collectCacheTargets = (keepDaysRaw) => {
    const keepDays = Math.max(0, Number(keepDaysRaw) || 0);
    const cutoffMs = keepDays > 0 ? Date.now() - keepDays * 24 * 3600 * 1000 : Infinity;
    const quickDirs = [
      path.join(WORKFLOW_ROOT_DIR, "workspace_data", "cache", "cluster_uploads"),
      path.join(WORKFLOW_ROOT_DIR, "workspace_data", "cache", "gdrive_uploads"),
      path.join(WORKFLOW_ROOT_DIR, "知识库", "片库", "原始报告", "frames_cache"),
      path.join(WORKFLOW_ROOT_DIR, "_sandbox", "参考截图"),
    ];
    // 自动纳入已配置的 Google Drive Colab 桥接目录中的 assets_cache（释放个人云盘里堆积的参考图与 .done 文件）
    try {
      const bridgeCfgPath = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", "gdrive_bridge_config.json");
      if (fs.existsSync(bridgeCfgPath)) {
        const bCfg = JSON.parse(fs.readFileSync(bridgeCfgPath, "utf8").replace(/^\uFEFF/, ""));
        const bFolders = Array.isArray(bCfg && bCfg.folders) ? bCfg.folders : [];
        for (const bf of bFolders) {
          if (typeof bf === "string" && bf.trim()) {
            const ac = path.join(bf.trim(), "assets_cache");
            if (fs.existsSync(ac) && !quickDirs.includes(ac)) quickDirs.push(ac);
          }
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_system_and_updater.cjs:collectCacheTargets", _swallowErr); }
    const largeOutputDir = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "output");
    const backupRootDir = path.join(WORKFLOW_ROOT_DIR, "_sandbox", "_版本备份");

    const walkFilesOlderThan = (dir, outList) => {
      if (!dir || !fs.existsSync(dir)) return;
      let ents = [];
      try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const ent of ents) {
        const full = path.join(dir, ent.name);
        if (ent.isDirectory()) {
          walkFilesOlderThan(full, outList);
        } else if (ent.isFile()) {
          try {
            const st = fs.statSync(full);
            if (keepDays === 0 || st.mtimeMs < cutoffMs) {
              outList.push({ path: full, size: st.size || 0 });
            }
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_system_and_updater.cjs:walkFilesOlderThan", _swallowErr); }
        }
      }
    };

    const quickFiles = [];
    for (const qd of quickDirs) walkFilesOlderThan(qd, quickFiles);

    const largeFiles = [];
    const largeBackupDirs = [];
    walkFilesOlderThan(largeOutputDir, largeFiles);
    if (fs.existsSync(backupRootDir)) {
      try {
        const snaps = fs
          .readdirSync(backupRootDir, { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => {
            const fp = path.join(backupRootDir, e.name);
            let mtimeMs = 0;
            try { mtimeMs = fs.statSync(fp).mtimeMs || 0; } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_system_and_updater.cjs:collectCacheTargets", _swallowErr); }
            return { path: fp, mtimeMs };
          })
          .sort((a, b) => b.mtimeMs - a.mtimeMs);
        // 永远安全保留最新 1 份版本备份，防误删兜底
        for (const s of snaps.slice(1)) {
          if (keepDays === 0 || s.mtimeMs < cutoffMs) {
            largeBackupDirs.push(s.path);
            walkFilesOlderThan(s.path, largeFiles);
          }
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_system_and_updater.cjs:collectCacheTargets", _swallowErr); }
    }

    const sumBytes = (arr) => arr.reduce((acc, x) => acc + (x.size || 0), 0);
    return {
      keepDays,
      quickDirs,
      largeOutputDir,
      largeBackupDirs,
      quickFiles,
      largeFiles,
      summary: {
        quick: { files: quickFiles.length, bytes: sumBytes(quickFiles), mb: +(sumBytes(quickFiles) / (1024 * 1024)).toFixed(2) },
        large: { files: largeFiles.length, bytes: sumBytes(largeFiles), mb: +(sumBytes(largeFiles) / (1024 * 1024)).toFixed(2) },
      },
    };
  };

  const pruneEmptySubdirs = (rootDir) => {
    if (!rootDir || !fs.existsSync(rootDir)) return;
    try {
      for (const ent of fs.readdirSync(rootDir, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        const sub = path.join(rootDir, ent.name);
        pruneEmptySubdirs(sub);
        try {
          if (fs.readdirSync(sub).length === 0) fs.rmdirSync(sub);
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_system_and_updater.cjs:pruneEmptySubdirs", _swallowErr); }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_system_and_updater.cjs:pruneEmptySubdirs", _swallowErr); }
  };

  handle("h3:scanCacheStats", (payload = {}) => {
    const keepDays = payload.keepDays !== undefined ? Number(payload.keepDays) : 3;
    const info = collectCacheTargets(keepDays);
    return { ok: true, keepDays: info.keepDays, ...info.summary };
  });

  handle("h3:cleanCache", (payload = {}) => {
    const scope = String(payload.scope || "quick");
    const keepDays = payload.keepDays !== undefined ? Number(payload.keepDays) : 3;
    const info = collectCacheTargets(keepDays);
    let freedFiles = 0;
    let freedBytes = 0;

    if (scope === "quick" || scope === "all") {
      for (const f of info.quickFiles) {
        try {
          fs.unlinkSync(f.path);
          freedFiles++;
          freedBytes += f.size || 0;
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_system_and_updater.cjs:registerSystemAndUpdaterIpc", _swallowErr); }
      }
      for (const qd of info.quickDirs) pruneEmptySubdirs(qd);
    }

    if (scope === "large" || scope === "all") {
      for (const f of info.largeFiles) {
        try {
          if (fs.existsSync(f.path)) {
            fs.unlinkSync(f.path);
            freedFiles++;
            freedBytes += f.size || 0;
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_system_and_updater.cjs:registerSystemAndUpdaterIpc", _swallowErr); }
      }
      for (const bd of info.largeBackupDirs) {
        try {
          fs.rmSync(bd, { recursive: true, force: true });
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_system_and_updater.cjs:registerSystemAndUpdaterIpc", _swallowErr); }
      }
      pruneEmptySubdirs(info.largeOutputDir);
    }

    const after = collectCacheTargets(keepDays);
    return {
      ok: true,
      freedFiles,
      freedMb: +(freedBytes / (1024 * 1024)).toFixed(2),
      ...after.summary,
    };
  });

  // 成本与返工归因账本 + 显式剧目状态机 IPC
  handle("h3:getAnalyticsSummary", (payload = {}) => {
    const days = payload.days !== undefined ? Number(payload.days) : 30;
    const drama = String(payload.drama || "").trim();
    const projectsRoot = (engine.settings && engine.settings.projectsRootDir) || DEFAULT_WORKSPACE_PATHS.projectsRootDir;
    return analyticsLedgerMod.summarizeLedger(WORKFLOW_ROOT_DIR, { days, drama, projectsRoot });
  });

  handle("h3:openAnalyticsDir", async () => {
    const dir = path.dirname(analyticsLedgerMod.resolveLedgerPath(WORKFLOW_ROOT_DIR));
    fs.mkdirSync(dir, { recursive: true });
    await shell.openPath(dir);
    return { ok: true, dir };
  });

  handle("h3:getProjectState", (payload = {}) => {
    const projectsRoot = (engine.settings && engine.settings.projectsRootDir) || DEFAULT_WORKSPACE_PATHS.projectsRootDir;
    const projectDir = projectStateMod.resolveProjectDir({
      projectTitle: payload.drama || engine.projectTitle || "",
      promptFile: payload.promptFile || engine.promptFile || "",
      projectsRoot,
    });
    if (!projectDir) return { ok: false, error: "未定位到剧目目录" };
    const st = projectStateMod.readProjectState(projectDir);
    return { ok: true, projectDir, state: st };
  });

  handle("h3:syncAllProjectStates", () => {
    const projectsRoot = (engine.settings && engine.settings.projectsRootDir) || DEFAULT_WORKSPACE_PATHS.projectsRootDir;
    const list = projectStateMod.syncAllProjectStates(projectsRoot);
    return { ok: true, count: list.length, items: list };
  });

  // 一键清理显存（集成 E:\清理显存.bat 全部能力：卸载 Ollama 驻留模型 + 释放 ComfyUI/Colab 显存 + 清理缓存 + 显存对比）
}

module.exports = { registerSystemAndUpdaterIpc };
