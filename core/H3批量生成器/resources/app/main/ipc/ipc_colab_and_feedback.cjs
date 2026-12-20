"use strict";
const { swallow: __swallow } = require("../core/swallow.cjs");

/**
 * 显存清理、Colab 一键部署/云盘中枢与问题反馈 IPC 路由模块（从 main.cjs 独立拆分）
 */

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const https = require("node:https");
const { execFileSync } = require("node:child_process");

function registerColabAndFeedbackIpc({
  handle,
  engine,
  dialog,
  shell,
  getMainWindow,
  appDir,
  APP_VERSION,
  COLAB_GW_ORIGIN,
  DEFAULT_WORKSPACE_PATHS,
  WORKFLOW_ROOT_DIR,
  smokeMode,
  gdriveBridgeTools,
  sanitizeDramaFolderName,
  ensureDramaProjectDirs,
  resolveDramaProjectDirs,
}) {
  const __dirname = appDir;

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
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_colab_and_feedback.cjs:queryLocalGpuVram", _swallowErr); }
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
            headers: {
              ...(bodyBuf ? { "Content-Type": "application/json", "Content-Length": bodyBuf.length } : {}),
              ...(process.env.H3_LOCAL_API_TOKEN ? { "X-H3-Token": process.env.H3_LOCAL_API_TOKEN } : {}),
            },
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
          try { req.destroy(); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_colab_and_feedback.cjs:localHttpJson", _swallowErr); }
          resolve({ ok: false, error: "timeout" });
        });
        if (bodyBuf) req.write(bodyBuf);
        req.end();
      } catch (err) {
        resolve({ ok: false, error: String(err.message || err) });
      }
    });
  };

  handle("h3:cleanVram", async (payload = {}) => {
    const gpuBefore = queryLocalGpuVram();
    const unloadedModels = [];
    let ollamaChecked = false;

    // 1. 卸载所有正在运行的 Ollama 模型（对应 E:\清理显存.bat 核心逻辑）
    try {
      const psOut = execFileSync("ollama", ["ps"], {
        encoding: "utf8",
        timeout: 4500,
        windowsHide: true,
      });
      ollamaChecked = true;
      const lines = psOut.split(/\r?\n/).slice(1);
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const modelName = trimmed.split(/\s+/)[0];
        if (modelName) {
          try {
            execFileSync("ollama", ["stop", modelName], {
              encoding: "utf8",
              timeout: 6000,
              windowsHide: true,
            });
            unloadedModels.push(modelName);
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_colab_and_feedback.cjs:registerColabAndFeedbackIpc", _swallowErr); }
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_colab_and_feedback.cjs:registerColabAndFeedbackIpc", _swallowErr); }

    // 2. 向本地 Colab 网关 (18188) 及本地 ComfyUI (8188) 发送 /free 释放显存与卸载空闲模型
    const [colabFreeRes, localComfyFreeRes] = await Promise.all([
      localHttpJson("http://127.0.0.1:18188/free", "POST", { unload_models: true, free_memory: true }, 4500),
      localHttpJson("http://127.0.0.1:8188/free", "POST", { unload_models: true, free_memory: true }, 2500),
    ]);

    // 3. 清理 Electron 渲染缓存
    try {
      if (session && session.defaultSession) {
        await session.defaultSession.clearCache();
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_colab_and_feedback.cjs:registerColabAndFeedbackIpc", _swallowErr); }

    // 4. 如果用户点名同时打开原版 bat 窗口
    if (payload && payload.openBatWindow) {
      const batCandidates = [
        // SEC-261107: 去掉盘符根目录的兜底 bat（U 盘/共享盘根目录放同名文件就会被执行）
        path.join(WORKFLOW_ROOT_DIR, "core", "scripts", "清理显存.bat"),
      ];
      for (const bp of batCandidates) {
        if (fs.existsSync(bp)) {
          try { shell.openPath(bp); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_colab_and_feedback.cjs:registerColabAndFeedbackIpc", _swallowErr); }
          break;
        }
      }
    }

    const gpuAfter = queryLocalGpuVram();
    const freedMiB = gpuBefore.ok && gpuAfter.ok ? Math.max(0, gpuBefore.usedMiB - gpuAfter.usedMiB) : 0;

    const parts = [];
    if (unloadedModels.length > 0) {
      parts.push(`已卸载 Ollama 模型: ${unloadedModels.join(", ")}`);
    } else if (ollamaChecked) {
      parts.push("Ollama 无驻留模型");
    }
    if (colabFreeRes.ok) {
      parts.push("Colab/网关缓存已释放");
    }
    if (localComfyFreeRes.ok) {
      parts.push("本地 ComfyUI 显存已释放");
    }
    if (gpuAfter.ok) {
      parts.push(`当前显存: ${gpuAfter.usedMiB} / ${gpuAfter.totalMiB} MiB${freedMiB > 0 ? ` (立省 ${freedMiB} MiB)` : ""}`);
    }

    const summaryMsg = parts.length > 0 ? `🧹 显存清理完成 · ${parts.join(" ｜ ")}` : "🧹 显存与缓存清理完成";
    engine.emitToast(summaryMsg, "success");

    return {
      ok: true,
      unloadedModels,
      gpuBefore,
      gpuAfter,
      freedMiB,
      colabFreed: Boolean(colabFreeRes.ok),
      localComfyFreed: Boolean(localComfyFreeRes.ok),
      message: summaryMsg,
    };
  });

  // Google Colab 部署与零依赖一键网关连接中枢（支持 Google 云盘安全直通桥接 + 外部服务器双模式）
  handle("h3:colabOneClickDeploy", async (payload = {}) => {
    const action = String(payload.action || "status").trim();
    const COLAB_HOME_URL = "https://colab.research.google.com/";
    const COLAB_DRIVE_URL = "https://colab.research.google.com/";
    const safeTutorialMdPath = path.join(WORKFLOW_ROOT_DIR, "knowledge", "Google云盘安全跑H3视频_喂饭级部署教程.md");
    const tutorialHtmlPath = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", "YZ金鱼H3_Colab云端部署全流程教程.html");
    const safeIpynbPath = fs.existsSync(path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", "YZ金鱼_MiniMax_H3_Colab_云盘安全版.ipynb"))
      ? path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", "YZ金鱼_MiniMax_H3_Colab_云盘安全版.ipynb")
      : path.join(__dirname, "YZ金鱼_MiniMax_H3_Colab_云盘安全版.ipynb");
    const ipynbPath = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", "YZ金鱼_MiniMax_H3_Colab一键启动器.ipynb");
    const bridgeCfgPath = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", "gdrive_bridge_config.json");

    const normDirKey = (p) => {
      const r = path.resolve(String(p || "").trim());
      return process.platform === "win32" ? r.toLowerCase() : r;
    };

    const readLocalGDriveCfg = () => {
      let saved = {};
      try {
        if (fs.existsSync(bridgeCfgPath)) {
          saved = JSON.parse(fs.readFileSync(bridgeCfgPath, "utf8").replace(/^\uFEFF/, "")) || {};
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_colab_and_feedback.cjs:readLocalGDriveCfg", _swallowErr); }
      const hasExplicitFolders = Array.isArray(saved.folders);
      const folders = hasExplicitFolders ? saved.folders.filter((p) => typeof p === "string" && p.trim()) : [];
      const notebookUrls = saved.notebookUrls && typeof saved.notebookUrls === "object" ? saved.notebookUrls : {};
      return {
        mode: saved.mode || "gdrive",
        hasExplicitFolders,
        folders,
        userName: String(saved.userName || (engine.proMeta && engine.proMeta.colabUserName) || "").trim(),
        idleShutdownMin: Math.max(5, Number(saved.idleShutdownMin || 30)),
        notebookUrls,
      };
    };

    const writeLocalGDriveCfg = (patch = {}) => {
      const cur = readLocalGDriveCfg();
      const next = {
        ...cur,
        ...patch,
        notebookUrls: { ...(cur.notebookUrls || {}), ...(patch.notebookUrls || {}) },
      };
      delete next.hasExplicitFolders;
      if (Array.isArray(next.folders)) {
        const seen = new Set();
        next.folders = next.folders.filter((p) => {
          if (!p || !String(p).trim()) return false;
          const k = normDirKey(p);
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
      }
      fs.mkdirSync(path.dirname(bridgeCfgPath), { recursive: true });
      const tmp = `${bridgeCfgPath}.tmp_${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2), "utf8");
      fs.renameSync(tmp, bridgeCfgPath);
      return next;
    };

    const buildGDriveSnapshot = async () => {
      const cfg = readLocalGDriveCfg();
      const disc = gdriveBridgeTools
        ? gdriveBridgeTools.discoverGoogleDriveLocations()
        : { driveRoots: [], bridgeCandidates: [] };
      const effectiveFolders = cfg.hasExplicitFolders
        ? cfg.folders
        : (disc.bridgeCandidates || []).map((c) => c.path);
      const nodes = gdriveBridgeTools
        ? effectiveFolders.map((fp) => gdriveBridgeTools.inspectBridgeFolderStatus(fp, cfg.notebookUrls))
        : [];
      const onlineNodes = nodes.filter((n) => n.online);
      let gwSnap = null;
      try {
        const gs = await localHttpJson(`${COLAB_GW_ORIGIN}/gdrive/status`, "GET", null, 800);
        if (gs && gs.ok && gs.data && gs.data.ok) gwSnap = gs.data;
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_colab_and_feedback.cjs:buildGDriveSnapshot", _swallowErr); }
      const totalSlots =
        (gwSnap && Number(gwSnap.totalSlots)) ||
        onlineNodes.reduce((acc, n) => acc + (n.maxSlots || 2), 0) ||
        nodes.length * 2;
      const activeUserCount = (gwSnap && Number(gwSnap.activeUserCount)) || 1;
      const myFairQuota =
        nodes.length === 0
          ? 0
          : (gwSnap && Number(gwSnap.myFairQuota)) || Math.max(1, Math.floor(Math.max(2, totalSlots) / activeUserCount));
      return {
        mode: cfg.mode,
        configuredFolders: cfg.folders,
        folders: effectiveFolders,
        userName: cfg.userName,
        idleShutdownMin: cfg.idleShutdownMin,
        notebookUrls: cfg.notebookUrls,
        driveRoots: disc.driveRoots || [],
        bridgeCandidates: disc.bridgeCandidates || [],
        nodes,
        onlineCount: onlineNodes.length,
        totalSlots,
        activeUserCount,
        myFairQuota,
        safeIpynbPath,
        safeTutorialMdPath,
      };
    };

    const getSavedUpstreamUrl = () => {
      if (engine.proMeta && engine.proMeta.colabUpstreamUrl && String(engine.proMeta.colabUpstreamUrl).trim()) {
        return String(engine.proMeta.colabUpstreamUrl).trim();
      }
      const refCfg = (engine.settings.configs || []).find((c) => c && c.colabUpstreamUrl && String(c.colabUpstreamUrl).trim());
      return refCfg ? String(refCfg.colabUpstreamUrl).trim() : "";
    };

    if (action === "openTutorial" || action === "openSafeTutorial") {
      const candidates =
        action === "openTutorial" && payload.legacy
          ? [tutorialHtmlPath, safeTutorialMdPath]
          : [safeTutorialMdPath, tutorialHtmlPath];
      for (const p of candidates) {
        if (fs.existsSync(p)) {
          await shell.openPath(p);
          return { ok: true, path: p };
        }
      }
      engine.emitToast("未找到本地部署教程文件", "warn");
      return { ok: false, error: "未找到教程文件" };
    }

    if (action === "openLauncherFolder") {
      const folderCandidates = [
        safeIpynbPath,
        ipynbPath,
      ];
      for (const p of folderCandidates) {
        if (fs.existsSync(p)) {
          if (fs.statSync(p).isDirectory()) {
            await shell.openPath(p);
          } else {
            shell.showItemInFolder(p);
          }
          return { ok: true, path: p };
        }
      }
      engine.emitToast("未找到本地部署包目录", "warn");
      return { ok: false, error: "未找到启动器目录" };
    }

    if (action === "openLocalFolder") {
      const fp = String(payload.folderPath || "").trim();
      if (fp && fs.existsSync(fp)) {
        await shell.openPath(fp);
        return { ok: true, path: fp };
      }
      engine.emitToast("该文件夹在本地尚不存在，请检查云盘是否已同步", "warn");
      return { ok: false, error: "目录不存在" };
    }

    if (action === "openColabNotebookUrl") {
      const targetUrl = String(payload.url || "").trim() || COLAB_HOME_URL;
      if (!/^https?:\/\//i.test(targetUrl)) {
        return { ok: false, error: "无效的网页链接" };
      }
      await shell.openExternal(targetUrl);
      return { ok: true, url: targetUrl };
    }

    if (action === "openColabWeb" || (action === "launch" && payload.deployOnly)) {
      const targetUrl = payload.legacy ? COLAB_DRIVE_URL : String(payload.url || "").trim() || COLAB_HOME_URL;
      // SEC-261120: 和 openColabNotebookUrl 一样只放行网页链接，防止 file:// 或自定义协议被交给系统去打开/执行
      if (!/^https?:\/\//i.test(targetUrl)) {
        return { ok: false, error: "无效的网页链接" };
      }
      await shell.openExternal(targetUrl);
      return { ok: true, url: targetUrl };
    }

    if (action === "browseGDriveFolder") {
      const disc = gdriveBridgeTools ? gdriveBridgeTools.discoverGoogleDriveLocations() : { driveRoots: [] };
      const defaultDir =
        (payload.defaultPath && fs.existsSync(payload.defaultPath) && payload.defaultPath) ||
        (disc.driveRoots && disc.driveRoots[0] && disc.driveRoots[0].path) ||
        os.homedir();
      const res = await dialog.showOpenDialog(typeof getMainWindow === "function" ? getMainWindow() : null, {
        title: String(payload.title || "选择 Google 云盘桥接文件夹（如 H3-1）或云盘根目录"),
        defaultPath: defaultDir,
        properties: ["openDirectory"],
      });
      if (res.canceled || !res.filePaths || !res.filePaths.length) {
        return { ok: false, canceled: true, folderPath: "" };
      }
      return { ok: true, canceled: false, folderPath: res.filePaths[0] };
    }

    if (action === "scanGDrive") {
      if (payload.mergeDiscovered && gdriveBridgeTools) {
        const disc = gdriveBridgeTools.discoverGoogleDriveLocations();
        const cur = readLocalGDriveCfg();
        const merged = [...cur.folders, ...(disc.bridgeCandidates || []).map((x) => x.path)];
        if (merged.length > 0) writeLocalGDriveCfg({ folders: merged });
      }
      const gdrive = await buildGDriveSnapshot();
      return { ok: true, gdrive };
    }

    if (action === "saveGDriveFolders") {
      const patch = {};
      if (Array.isArray(payload.folders)) patch.folders = payload.folders;
      if (payload.userName !== undefined) patch.userName = String(payload.userName || "").trim();
      if (payload.idleShutdownMin !== undefined) patch.idleShutdownMin = Math.max(5, Number(payload.idleShutdownMin || 30));
      if (payload.notebookUrls && typeof payload.notebookUrls === "object") patch.notebookUrls = payload.notebookUrls;
      const saved = writeLocalGDriveCfg(patch);
      await localHttpJson(`${COLAB_GW_ORIGIN}/gateway/config`, "POST", { gdrive_config: saved }, 1500).catch((_swallowErr) => typeof __swallow === "function" && __swallow("ipc_colab_and_feedback.cjs:registerColabAndFeedbackIpc", _swallowErr));
      const gdrive = await buildGDriveSnapshot();
      return { ok: true, gdrive };
    }

    if (action === "saveNodeNotebookUrl") {
      const fp = String(payload.folderPath || "").trim();
      const nbUrl = String(payload.url || "").trim();
      if (fp) {
        const k = normDirKey(fp);
        const base = path.basename(fp);
        const saved = writeLocalGDriveCfg({ notebookUrls: { [k]: nbUrl, [base]: nbUrl } });
        if (gdriveBridgeTools && fs.existsSync(fp)) {
          try {
            gdriveBridgeTools.updateFolderNodeConfig(fp, { colabWebUrl: nbUrl });
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_colab_and_feedback.cjs:registerColabAndFeedbackIpc", _swallowErr); }
        }
        await localHttpJson(`${COLAB_GW_ORIGIN}/gateway/config`, "POST", { gdrive_config: saved }, 1500).catch((_swallowErr) => typeof __swallow === "function" && __swallow("ipc_colab_and_feedback.cjs:registerColabAndFeedbackIpc", _swallowErr));
      }
      const gdrive = await buildGDriveSnapshot();
      return { ok: true, gdrive };
    }

    if (action === "provisionGDrive") {
      if (!gdriveBridgeTools) {
        return { ok: false, error: "云盘桥接引擎模块未加载" };
      }
      const targetRootDir = String(payload.targetRootDir || "").trim();
      if (!targetRootDir || !fs.existsSync(targetRootDir)) {
        engine.emitToast("请先选择有效的本地 Google 云盘目录（如 My Drive / 我的云端硬盘）", "warn");
        return { ok: false, error: "云盘根目录不存在" };
      }
      const folderNames =
        Array.isArray(payload.folderNames) && payload.folderNames.length > 0
          ? payload.folderNames
          : ["H3-1"];
      const idleMin = Math.max(5, Number(payload.idleShutdownMin || 30));
      try {
        const created = gdriveBridgeTools.provisionBridgeFolders({
          targetRootDir,
          folderNames,
          safeIpynbTemplatePath: safeIpynbPath,
          idleShutdownMin: idleMin,
        });
        const cur = readLocalGDriveCfg();
        const saved = writeLocalGDriveCfg({
          mode: "gdrive",
          folders: [...cur.folders, ...created.map((x) => x.path)],
          idleShutdownMin: idleMin,
        });
        await localHttpJson(`${COLAB_GW_ORIGIN}/gateway/config`, "POST", { gdrive_config: saved }, 1500).catch((_swallowErr) => typeof __swallow === "function" && __swallow("ipc_colab_and_feedback.cjs:registerColabAndFeedbackIpc", _swallowErr));
        if (payload.openFolderAfter !== false && created[0] && fs.existsSync(created[0].path)) {
          await shell.openPath(created[0].path);
        }
        engine.emitToast(`✅ 已在云盘创建 ${created.map((c) => c.name).join("、")} 及对应安全启动器 (.ipynb)`, "success");
        const gdrive = await buildGDriveSnapshot();
        return { ok: true, created, gdrive };
      } catch (err) {
        engine.emitToast(`创建云盘桥接目录失败：${err.message || err}`, "error");
        return { ok: false, error: String(err.message || err) };
      }
    }

    if (action === "shutdownGDriveNode") {
      if (!gdriveBridgeTools) return { ok: false, error: "云盘桥接引擎未加载" };
      const fp = String(payload.folderPath || "").trim();
      try {
        const flagPath = gdriveBridgeTools.sendRemoteShutdownToFolder(fp);
        engine.emitToast(`🛑 已向 ${path.basename(fp)} 下发云盘安全断电指令，Colab 将在数秒内自动释放 GPU`, "success");
        const gdrive = await buildGDriveSnapshot();
        return { ok: true, flagPath, gdrive };
      } catch (err) {
        engine.emitToast(`下发关机指令失败：${err.message || err}`, "error");
        return { ok: false, error: String(err.message || err) };
      }
    }

    if (action === "connectGDrive") {
      const curLocal = readLocalGDriveCfg();
      const inputFolders = Array.isArray(payload.folders) ? payload.folders : curLocal.folders;
      const userName = String(payload.userName !== undefined ? payload.userName : curLocal.userName).trim();
      const idleShutdownMin = Math.max(5, Number(payload.idleShutdownMin || curLocal.idleShutdownMin || 30));
      const savedCfg = writeLocalGDriveCfg({
        mode: "gdrive",
        folders: inputFolders,
        userName,
        idleShutdownMin,
        notebookUrls: payload.notebookUrls || curLocal.notebookUrls,
      });

      if (gdriveBridgeTools) {
        for (const fp of savedCfg.folders) {
          if (fp && fs.existsSync(fp)) {
            try {
              gdriveBridgeTools.updateFolderNodeConfig(fp, { idleShutdownMin });
            } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_colab_and_feedback.cjs:registerColabAndFeedbackIpc", _swallowErr); }
          }
        }
      }

      if (userName) engine.proMeta.colabUserName = userName;
      if (engine && engine.upCache) engine.upCache.clear();
      engine.proMeta.colabUpstreamUrl = "gdrive://pool";
      for (const cfg of engine.settings.configs || []) {
        if (cfg) cfg.colabUpstreamUrl = "gdrive://pool";
      }

      const okReady = await engine.ensureLocalColabGatewayReady("gdrive://pool");
      const cfgSyncRes = await localHttpJson(
        `${COLAB_GW_ORIGIN}/gateway/config`,
        "POST",
        { colab_url: "gdrive://pool", gdrive_config: savedCfg },
        4000
      );
      const ping = await localHttpJson(`${COLAB_GW_ORIGIN}/`, "GET", null, 1500);
      const gdrive = await buildGDriveSnapshot();

      const curCfg = engine.getCurrentConfig();
      const targetParallel = Math.min(10, Math.max(2, (gdrive.folders.length || 1) * 2));
      if (curCfg && (!curCfg.maxParallel || curCfg.maxParallel < targetParallel)) {
        curCfg.maxParallel = targetParallel;
      }

      if (payload.enableColabChannel !== false) {
        const curCh = engine.parseDispatchChannels(engine.proMeta.dispatchStrategy || "web+api");
        if (!curCh.colab) {
          engine.proMeta.dispatchStrategy = "colab_only";
        }
        engine.proMeta.activePlatformEngine = "rh";
      }
      engine.saveProMeta();
      engine.saveSettings();
      engine.refreshAccounts();
      if (typeof engine.syncToUserConfigJson === "function") {
        engine.syncToUserConfigJson();
      }
      engine.emitState();

      const gwAlive = Boolean(okReady || ping.ok || (cfgSyncRes && cfgSyncRes.ok));
      const msg =
        gdrive.onlineCount > 0
          ? `✅ 云盘安全通道已启用！当前在线 ${gdrive.onlineCount}/${gdrive.folders.length} 个节点（动态配额 ${gdrive.myFairQuota} 槽）`
          : `☁️ 云盘安全通道已就绪（共绑定 ${gdrive.folders.length} 个云盘目录，Colab 按 Ctrl+F9 开机后自动接单）`;
      engine.emitToast(msg, "success");
      return {
        ok: gwAlive,
        gatewayRunning: gwAlive,
        upstreamAlive: gdrive.onlineCount > 0,
        upstreamUrl: "gdrive://pool",
        isGDriveMode: true,
        gdrive,
        gpu: queryLocalGpuVram(),
        message: msg,
      };
    }

    if (action === "status") {
      const curCfg = engine.getCurrentConfig();
      const ping = await localHttpJson(`${COLAB_GW_ORIGIN}/`, "GET", null, 1500);
      const gpu = queryLocalGpuVram();
      const upstream = (ping.ok && ping.data && ping.data.upstream) || getSavedUpstreamUrl() || "";
      const gdrive = await buildGDriveSnapshot();
      return {
        ok: true,
        gatewayRunning: Boolean(ping.ok),
        builtinGateway: Boolean(ping.ok && ping.data && ping.data.builtin),
        upstreamUrl: upstream,
        isGDriveMode: /^gdrive:/i.test(upstream) || (!upstream && gdrive.folders.length > 0),
        colabUserName: (engine.proMeta && engine.proMeta.colabUserName) || gdrive.userName || "",
        currentConfig: engine.settings.current,
        steps: (curCfg && curCfg.steps) || 10,
        megapixels: (curCfg && curCfg.megapixels) || 1.0,
        colabDriveUrl: COLAB_DRIVE_URL,
        colabHomeUrl: COLAB_HOME_URL,
        gdrive,
        gpu,
      };
    }

    // 独立「一键开启网关」动作（不跳转网页、不改工作流预设，0 外部依赖原地拉起 127.0.0.1:18188）
    if (action === "startGateway") {
      const savedUrl = String(payload.colabUrl || payload.upstreamUrl || getSavedUpstreamUrl() || "gdrive://pool").trim().replace(/\/+$/, "");
      const okReady = await engine.ensureLocalColabGatewayReady(savedUrl);
      const ping = await localHttpJson(`${COLAB_GW_ORIGIN}/`, "GET", null, 1500);
      const gwAlive = Boolean(okReady || ping.ok);
      if (gwAlive) {
        engine.emitToast("⚡ 本地 18188 网关已一键开启就绪！", "success");
      } else {
        engine.emitToast("⚠️ 本地 18188 端口被其他程序占用或启动受阻，请检查端口占用", "error");
      }
      const gdrive = await buildGDriveSnapshot();
      return {
        ok: gwAlive,
        gatewayRunning: gwAlive,
        upstreamUrl: (ping.ok && ping.data && ping.data.upstream) || savedUrl,
        gdrive,
        gpu: queryLocalGpuVram(),
      };
    }

    // action === "connect" / "syncTunnel" / "launch" (保留外部服务器 URL 备用兼容)
    const inputUrl = String(payload.colabUrl || payload.upstreamUrl || getSavedUpstreamUrl() || "").trim().replace(/\/+$/, "");
    if (payload.userName !== undefined && String(payload.userName).trim()) {
      engine.proMeta.colabUserName = String(payload.userName).trim();
    }
    const okReady = await engine.ensureLocalColabGatewayReady(inputUrl);
    const ping = await localHttpJson(`${COLAB_GW_ORIGIN}/`, "GET", null, 1500);

    let cfgSyncRes = null;
    if (inputUrl) {
      if (engine && engine.upCache) engine.upCache.clear();
      engine.proMeta.colabUpstreamUrl = inputUrl;
      for (const cfg of engine.settings.configs || []) {
        if (cfg) cfg.colabUpstreamUrl = inputUrl;
      }
      const curCfg = engine.getCurrentConfig();
      if (/workers\.dev|cluster/i.test(inputUrl) && curCfg && (!curCfg.maxParallel || curCfg.maxParallel < 12)) {
        curCfg.maxParallel = 12;
      }
      cfgSyncRes = await localHttpJson(
        `${COLAB_GW_ORIGIN}/gateway/config`,
        "POST",
        { colab_url: inputUrl },
        5000
      );
    }

    if (payload.enableColabChannel !== false && (action === "connect" || action === "syncTunnel" || payload.switchPreset === true)) {
      const curCh = engine.parseDispatchChannels(engine.proMeta.dispatchStrategy || "web+api");
      if (!curCh.colab) {
        engine.proMeta.dispatchStrategy = "colab_only";
      }
      engine.proMeta.activePlatformEngine = "rh";
    }
    engine.saveProMeta();
    engine.saveSettings();
    engine.refreshAccounts();
    if (typeof engine.syncToUserConfigJson === "function") {
      engine.syncToUserConfigJson();
    }
    engine.emitState();

    if (action === "launch" && payload.openBrowser !== false) {
      try {
        await shell.openExternal(COLAB_HOME_URL);
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_colab_and_feedback.cjs:registerColabAndFeedbackIpc", _swallowErr); }
    }

    const gpu = queryLocalGpuVram();
    const gwAlive = Boolean(okReady || ping.ok || (cfgSyncRes && cfgSyncRes.ok));
    const upstreamAlive = Boolean(cfgSyncRes && cfgSyncRes.data && cfgSyncRes.data.upstream_ok);
    const displayUrl = inputUrl.replace(/\/@[^/]+$/, "");
    const gdrive = await buildGDriveSnapshot();

    let msg = `⚡ 本地 18188 网关已开启就绪`;
    if (inputUrl) {
      msg = upstreamAlive
        ? `✅ 网关已开启并成功连通 (${displayUrl})`
        : `⚡ 本地网关已开启并绑定地址 (${displayUrl})`;
    } else if (action === "launch") {
      msg = `🚀 已打开 Google Colab 网页`;
    }
    engine.emitToast(msg, "success");

    return {
      ok: gwAlive,
      gatewayRunning: gwAlive,
      upstreamAlive,
      upstreamUrl: inputUrl || (ping.data && ping.data.upstream) || "",
      colabDriveUrl: COLAB_DRIVE_URL,
      gdrive,
      gpu,
      message: msg,
    };
  });

  // 短剧创作向导 IPC 模块
  require("../ipc_wizard.cjs")({
    handle,
    engine,
    fs,
    path,
    dialog,
    getMainWindow,
    WORKFLOW_ROOT_DIR,
    DEFAULT_WORKSPACE_PATHS,
    sanitizeDramaFolderName,
    ensureDramaProjectDirs,
    resolveDramaProjectDirs,
  });

  // [26.11.16] 短剧项目总目录实时监听（U-01 防抖 1.2s，静默通知前端刷新，绝不抢焦点）
  if (!smokeMode && typeof engine.emitState === "function") {
    const startProjectsWatcher = () => {
      const targetRoot =
        (engine.proMeta && engine.proMeta.projectsRootDir) || DEFAULT_WORKSPACE_PATHS.projectsRootDir;
      if (!targetRoot || !fs.existsSync(targetRoot)) return;
      if (engine._wizardProjectsWatcher && engine._wizardProjectsWatchRoot === targetRoot) return;
      if (engine._wizardProjectsWatcher) {
        try {
          engine._wizardProjectsWatcher.close();
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_colab_and_feedback.cjs:startProjectsWatcher", _swallowErr); }
        engine._wizardProjectsWatcher = null;
      }
      let wizWatchTimer = null;
      try {
        engine._wizardProjectsWatchRoot = targetRoot;
        engine._wizardProjectsWatcher = fs.watch(targetRoot, { recursive: true }, (_evt, filename) => {
          if (!filename) return;
          const fn = String(filename);
          const low = fn.toLowerCase();
          if (
            fn.includes("_拼图预览") ||
            low.endsWith(".tmp") ||
            low.includes(".part") ||
            low.endsWith("project_state.json") ||
            low.endsWith(".log") ||
            fn.includes("运行日志") ||
            fn.includes("已跑指纹") ||
            fn.includes("审片状态") ||
            fn.includes("coin_ledger")
          ) {
            return;
          }
          clearTimeout(wizWatchTimer);
          wizWatchTimer = setTimeout(() => {
            try {
              engine.storyboardRev = (engine.storyboardRev || 0) + 1;
              engine.emitState();
            } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_colab_and_feedback.cjs:startProjectsWatcher", _swallowErr); }
          }, 1500);
        });
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_colab_and_feedback.cjs:startProjectsWatcher", _swallowErr); }
    };
    engine.restartProjectsWatcher = startProjectsWatcher;
    startProjectsWatcher();
  }

  // [26.11.16] 问题反馈与 Bug 自动收集（方案 A：Google Apps Script Webhook + 本地离线队列）
  const FEEDBACK_DEFAULT_SHEET_URL =
    "https://docs.google.com/spreadsheets/d/19cgG6l1MXS6jNNhBvGKZDZhUA1wCes1GsTEYZ_kz1WM/edit?gid=0#gid=0";
  const feedbackCfgPath = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", "feedback_config.json");
  const feedbackQueuePath = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "feedback_queue.json");
  const RECENT_RUNTIME_LOGS = [];
  const pushRuntimeLog = (level, msg) => {
    const line = `[${new Date().toISOString()}] [${level}] ${String(msg || "").slice(0, 800)}`;
    RECENT_RUNTIME_LOGS.push(line);
    if (RECENT_RUNTIME_LOGS.length > 60) RECENT_RUNTIME_LOGS.shift();
  };
  if (!global.__h3FeedbackHooked) {
    global.__h3FeedbackHooked = true;
    process.on("uncaughtException", (err) => pushRuntimeLog("MAIN_UNCAUGHT", (err && err.stack) || err));
    process.on("unhandledRejection", (reason) => pushRuntimeLog("MAIN_REJECTION", (reason && reason.stack) || reason));
  }
  const atomicWriteJsonFile = (filePath, data) => {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
    fs.renameSync(tmp, filePath);
  };
  const readFeedbackCfg = () => {
    let cfg = { webhookUrl: "", reporter: "", autoCollectErrors: true, sheetUrl: FEEDBACK_DEFAULT_SHEET_URL };
    try {
      if (fs.existsSync(feedbackCfgPath)) {
        const raw = JSON.parse(fs.readFileSync(feedbackCfgPath, "utf8").replace(/^\uFEFF/, ""));
        if (raw && typeof raw === "object") cfg = { ...cfg, ...raw };
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_colab_and_feedback.cjs:readFeedbackCfg", _swallowErr); }
    return cfg;
  };
  const readFeedbackQueue = () => {
    try {
      if (!fs.existsSync(feedbackQueuePath)) return [];
      const arr = JSON.parse(fs.readFileSync(feedbackQueuePath, "utf8").replace(/^\uFEFF/, ""));
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  };
  const postFeedbackWebhook = async (webhookUrl, item) => {
    const url = String(webhookUrl || "").trim();
    if (!/^https?:\/\//i.test(url)) return { ok: false, reason: "未配置 Webhook 地址" };
    const fetchFn =
      isElectronRuntime && electronNet && typeof electronNet.fetch === "function"
        ? electronNet.fetch.bind(electronNet)
        : fetch;
    const resp = await fetchFn(url, {
      method: "POST",
      redirect: "follow",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(item),
      signal: AbortSignal.timeout(9000),
    });
    if (!resp.ok) return { ok: false, reason: `HTTP ${resp.status}` };
    return { ok: true };
  };

  handle("h3:recordRuntimeError", async (payload = {}) => {
    pushRuntimeLog(payload.level || "RENDERER_ERR", payload.message || "");
    return { ok: true, count: RECENT_RUNTIME_LOGS.length };
  });

  handle("h3:getFeedbackConfig", async () => {
    const cfg = readFeedbackCfg();
    const queue = readFeedbackQueue();
    return { ok: true, config: cfg, queueCount: queue.length, recentLogCount: RECENT_RUNTIME_LOGS.length };
  });

  handle("h3:saveFeedbackConfig", async (payload = {}) => {
    const cur = readFeedbackCfg();
    const next = {
      ...cur,
      webhookUrl: payload.webhookUrl !== undefined ? String(payload.webhookUrl || "").trim() : cur.webhookUrl,
      reporter: payload.reporter !== undefined ? String(payload.reporter || "").trim() : cur.reporter,
      autoCollectErrors:
        payload.autoCollectErrors !== undefined ? Boolean(payload.autoCollectErrors) : cur.autoCollectErrors,
      sheetUrl: FEEDBACK_DEFAULT_SHEET_URL,
    };
    atomicWriteJsonFile(feedbackCfgPath, next);
    return { ok: true, config: next };
  });

  handle("h3:submitSheetFeedback", async (payload = {}) => {
    const cfg = readFeedbackCfg();
    const item = {
      id: `fb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toLocaleString("zh-CN", { hour12: false }),
      version: APP_VERSION,
      platform: `${process.platform}-${process.arch}`,
      reporter: String(payload.reporter || cfg.reporter || "未署名").trim(),
      category: String(payload.category || "Bug 报错").trim(),
      drama: String(payload.drama || "").trim(),
      description: String(payload.description || "").trim(),
      recentLogs: payload.includeLogs !== false ? RECENT_RUNTIME_LOGS.slice(-15).join("\n") : "",
      sheetUrl: cfg.sheetUrl,
    };
    if (!item.description && !item.recentLogs) {
      return { ok: false, error: "请先填写问题描述" };
    }
    if (payload.reporter && String(payload.reporter).trim() !== cfg.reporter) {
      cfg.reporter = String(payload.reporter).trim();
      atomicWriteJsonFile(feedbackCfgPath, cfg);
    }
    try {
      if (cfg.webhookUrl) {
        const sent = await postFeedbackWebhook(cfg.webhookUrl, item);
        if (sent.ok) {
          return { ok: true, uploaded: true, queueCount: readFeedbackQueue().length };
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_colab_and_feedback.cjs:registerColabAndFeedbackIpc", _swallowErr); }
    const q = readFeedbackQueue();
    q.push(item);
    atomicWriteJsonFile(feedbackQueuePath, q);
    return {
      ok: true,
      uploaded: false,
      queued: true,
      queueCount: q.length,
      reason: cfg.webhookUrl ? "网络未通，已暂存本地队列，有网时可一键补传" : "尚未配置表格 Webhook，已暂存本地队列",
    };
  });

  handle("h3:flushFeedbackQueue", async () => {
    const cfg = readFeedbackCfg();
    if (!cfg.webhookUrl) return { ok: false, error: "请先填写并保存 Apps Script Webhook 地址" };
    const q = readFeedbackQueue();
    if (!q.length) return { ok: true, sent: 0, remaining: 0 };
    const rest = [];
    let sent = 0;
    for (const item of q) {
      try {
        const r = await postFeedbackWebhook(cfg.webhookUrl, item);
        if (r.ok) sent++;
        else rest.push(item);
      } catch {
        rest.push(item);
      }
    }
    atomicWriteJsonFile(feedbackQueuePath, rest);
    return { ok: true, sent, remaining: rest.length };
  });
}

module.exports = { registerColabAndFeedbackIpc };
