"use strict";

/**
 * Dreamina (即梦 Seedance) 账号池管理与视频生成执行器插件模块（从 H3StudioRunnerEngine 无损拆离的独立插件模块）
 */

const fs = require("node:fs");
const { isAllowedBrowserExe } = require("../core/browser_exe_guard.cjs");
const path = require("node:path");
const { spawn } = require("node:child_process");

function attachDreaminaProviderMethods(proto, {
  WORKFLOW_ROOT_DIR,
  PYTHON_CMD,
  LOCAL_API_TOKEN,
  resolveAssetFile,
  dreaminaEngine
}) {
  class _Mixin {
  saveDreaminaAccounts(payload = {}) {
    const existingList = Array.isArray(this.proMeta.dreaminaAccounts) ? this.proMeta.dreaminaAccounts : [];
    const byId = new Map();
    const byKey = new Map();
    for (const oldAcc of existingList) {
      if (!oldAcc) continue;
      if (oldAcc.id) byId.set(String(oldAcc.id), oldAcc);
      byKey.set(`${String(oldAcc.browserType || "chrome").toLowerCase()}::${String(oldAcc.profileDir || "Default").toLowerCase()}`, oldAcc);
    }
    const mergeInPlace = (nextNormalized) => {
      const k = `${String(nextNormalized.browserType || "chrome").toLowerCase()}::${String(nextNormalized.profileDir || "Default").toLowerCase()}`;
      const existing = (nextNormalized.id && byId.get(String(nextNormalized.id))) || byKey.get(k);
      if (existing) {
        // P0-7 修复：原地更新已有对象属性，保留运行中任务的 running/coolUntil/lastUsedMs/unlimitedAvailable 引用，严禁断开 job.acc 导致永久死锁
        const keepRunning = Math.max(0, Number(existing.running || 0) || 0);
        const keepCoolUntil = Number(existing.coolUntil || 0) || 0;
        const keepLastUsedMs = Number(existing.lastUsedMs || 0) || 0;
        const keepUnlimited = Boolean(existing.unlimitedAvailable || nextNormalized.unlimitedAvailable);
        Object.assign(existing, nextNormalized, {
          running: keepRunning,
          coolUntil: Math.max(keepCoolUntil, Number(nextNormalized.coolUntil || 0) || 0),
          lastUsedMs: Math.max(keepLastUsedMs, Number(nextNormalized.lastUsedMs || 0) || 0),
          unlimitedAvailable: keepUnlimited,
        });
        return existing;
      }
      nextNormalized.running = 0;
      return nextNormalized;
    };

    if (Array.isArray(payload.accounts)) {
      this.proMeta.dreaminaAccounts = payload.accounts.map((a, i) => mergeInPlace(dreaminaEngine.normalizeDreaminaAccount(a, i)));
    } else if (Array.isArray(payload.selectedProfiles)) {
      const merged = dreaminaEngine.mergeScannedProfilesToDreaminaAccounts(existingList, payload.selectedProfiles);
      this.proMeta.dreaminaAccounts = merged.map((a) => mergeInPlace(a));
    }
    this.saveProMeta();
    this.emitState();
    return { ok: true, dreaminaAccounts: this.proMeta.dreaminaAccounts };
  }

  updateDreaminaSettings(patch = {}) {
    const merged = { ...(this.proMeta.dreaminaSettings || dreaminaEngine.DEFAULT_DREAMINA_SETTINGS), ...(patch || {}) };
    this.proMeta.dreaminaSettings = dreaminaEngine.normalizeDreaminaSettings(merged);
    this.saveProMeta();
    this.emitState();
    return { ok: true, dreaminaSettings: this.proMeta.dreaminaSettings };
  }

  getDreaminaIsolatedUserDataDir(browserType = "chrome", profileDir = "Default") {
    const bt = String(browserType || "chrome").toLowerCase().replace(/[^a-z0-9_-]+/g, "_");
    const pd = String(profileDir || "Default").replace(/[^a-zA-Z0-9_-]+/g, "_");
    const dir = path.join(WORKFLOW_ROOT_DIR, ".runtime", "dreamina_profiles", `${bt}_${pd}`);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  async verifyDreaminaAccounts({ targetId = "" } = {}) {
    const pool = Array.isArray(this.proMeta.dreaminaAccounts) ? this.proMeta.dreaminaAccounts : [];
    const targets = targetId ? pool.filter((a) => a.id === targetId) : pool.filter((a) => !a.disabled);
    const runnerScript = path.join(WORKFLOW_ROOT_DIR, "core", "dreamina_runner.py");
    for (const acc of targets) {
      const bt = String(acc.browserType || "chrome").toLowerCase();
      const spec = this.detectInstalledBrowserSpec(bt);
      const targetProfile = acc.profileDir || "Default";
      const isolatedUd = this.getDreaminaIsolatedUserDataDir(bt, targetProfile);
      const pyArgs = dreaminaEngine.buildDreaminaRunnerArgs({
        runnerScript,
        action: "check-credits",
        settings: this.proMeta.dreaminaSettings,
        account: {
          browserType: bt,
          browserExe: (acc.browserExe && isAllowedBrowserExe(acc.browserExe) && fs.existsSync(acc.browserExe) ? acc.browserExe : spec.exe) || "",
          userDataDir: isolatedUd,
          profileDir: targetProfile,
        },
      });
      const res = await new Promise((resolve) => {
        let settled = false;
        const done = (val) => {
          if (settled) return;
          settled = true;
          clearTimeout(verifyTimer);
          resolve(val);
        };
        const proc = spawn(PYTHON_CMD, pyArgs, {
          cwd: WORKFLOW_ROOT_DIR,
          windowsHide: true,
          env: { ...process.env, H3_WORKBENCH_EXEC_TOKEN: LOCAL_API_TOKEN, PYTHONIOENCODING: "utf-8" },
        });
        let out = "";
        let err = "";
        const verifyTimer = setTimeout(() => {
          try {
            if (process.platform === "win32" && proc.pid) {
              spawn("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).unref();
            } else {
              proc.kill("SIGTERM");
            }
          } catch (_killErr) {
            // ignore kill error on timeout
          }
          done({ ok: false, error_code: "VERIFY_TIMEOUT", error: "巡检积分超时 (75s)，请检查网络或手动关闭占用该分身的浏览器后重试" });
        }, 75000);
        proc.stdout.on("data", (d) => (out += d.toString()));
        proc.stderr.on("data", (d) => (err += d.toString()));
        proc.on("error", (e) => done({ ok: false, error: String(e) }));
        proc.on("close", () => done(dreaminaEngine.parseDreaminaRunnerOutput(out, err)));
      });
      acc.lastCheckedAt = Date.now();
      if (res.ok) {
        acc.connStatus = "connected";
        acc.lastError = "";
        if (res.email) acc.email = res.email;
        if (res.plan_tier) acc.planTier = String(res.plan_tier);
        if (res.unlimited_available !== undefined) acc.unlimitedAvailable = Boolean(res.unlimited_available);
        if (res.credits !== null && res.credits !== undefined) {
          acc.credits = Number(res.credits);
          acc.creditsDetected = true;
        }
      } else {
        acc.connStatus = res.error_code === "AUTH_REQUIRED" ? "need_login" : res.error_code === "CAPTCHA_REQUIRED" ? "captcha" : "error";
        const rawErr = String(res.error || res.error_code || "巡检失败");
        if (/No module named ['"]playwright['"]/i.test(rawErr)) {
          const pipCmd = process.platform === "win32" ? "pip install \"playwright>=1.55.1\"" : "python3 -m pip install \"playwright>=1.55.1\"";
          acc.lastError = `缺少 Playwright 依赖（当前 Python: ${PYTHON_CMD}），请在终端运行「${pipCmd}」后重试`;
        } else {
          acc.lastError =
            res.error_code === "AUTH_REQUIRED"
              ? "请先点本卡片右侧「去登录」，在专用独立窗口登录一次 Dreamina（登录完关闭窗口后再扫积分）"
              : rawErr;
        }
      }
      this.saveProMeta();
      this.emitState();
    }
    return { ok: true, dreaminaAccounts: this.proMeta.dreaminaAccounts };
  }

  createDreaminaSandboxAccount(payload = {}) {
    const cur = Array.isArray(this.proMeta.dreaminaAccounts) ? [...this.proMeta.dreaminaAccounts] : [];
    let idx = cur.length + 1;
    const usedProfiles = new Set(cur.map((a) => String(a && a.profileDir ? a.profileDir : "").toLowerCase()));
    while (usedProfiles.has(`sandbox_${idx}`)) idx += 1;
    const profileDir = `sandbox_${idx}`;
    const label = String((payload && payload.label) || `Dreamina 沙盒 #${idx}`).trim();
    const bt = String((payload && payload.browserType) || "chrome").toLowerCase();
    const spec = this.detectInstalledBrowserSpec ? this.detectInstalledBrowserSpec(bt) : {};
    const isolatedUd = this.getDreaminaIsolatedUserDataDir(bt, profileDir);
    const newAcc = {
      id: `dreamina_${bt}_${profileDir}_${Date.now().toString(36)}`,
      browserType: bt,
      profileDir,
      label,
      userDataDir: isolatedUd,
      browserExe: spec.exe || "",
      email: "",
      credits: null,
      planTier: "unknown",
      unlimitedAvailable: false,
      connStatus: "need_login",
      disabled: false,
      running: 0,
      coolUntil: 0,
      lastError: "",
      note: "",
    };
    cur.push(newAcc);
    this.proMeta.dreaminaAccounts = cur;
    this.saveProMeta();
    this.emitState();
    const loginRes = this.openDreaminaLoginWindow({
      profileDir: newAcc.profileDir,
      browserType: newAcc.browserType,
      userDataDir: newAcc.userDataDir,
      browserExe: newAcc.browserExe,
    });
    return { ok: true, account: newAcc, loginRes };
  }

  openDreaminaLoginWindow(payload = {}) {
    const bt = String(payload.browserType || "chrome").toLowerCase();
    const spec = this.detectInstalledBrowserSpec(bt);
    const exePath = (payload.browserExe && isAllowedBrowserExe(payload.browserExe) && fs.existsSync(payload.browserExe) ? payload.browserExe : spec.exe) || this.getChromeExePath();
    const profileDir = String(payload.profileDir || "Default").trim() || "Default";
    const targetUrl = dreaminaEngine.DREAMINA_HOME_URL;

    // 使用工作台专属独立目录与专属端口频段（22000~22999）启动，彻底与日常 Chrome 和 9222 备用浏览器隔离
    const sandboxManager = require("../core/sandbox_manager.cjs");
    const isolatedUd = this.getDreaminaIsolatedUserDataDir(bt, profileDir);
    const cdpPort = sandboxManager.allocateAccountPort("dreamina", profileDir, bt);
    // P1-11 修复：启动可见登录窗前精准清理同一 dreamina_profiles 沙盒的屏外残留进程，防止窗口弹不出或 PROFILE_LOCKED
    try {
      const cleanUd = String(isolatedUd || "").trim().replace(/[\\/]+$/, "");
      if (cleanUd && cleanUd.toLowerCase().includes("dreamina_profiles") && process.platform === "win32") {
        const { execFileSync } = require("node:child_process");
        const escapedRegex = cleanUd.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "''");
        const psCmd =
          `$pat = '(?i)--user-data-dir=("|' + "'" + ')?${escapedRegex}(?:[\\\\/])?(?="|' + "'" + '|\\s|$)'; ` +
          `$procs = Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(chrome|msedge|brave)\\.exe$' -and $_.CommandLine -and ($_.CommandLine -match $pat) }; ` +
          `foreach ($p in $procs) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue } catch { $null } }`;
        execFileSync("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psCmd], {
          windowsHide: true,
          timeout: 4500,
          stdio: "ignore",
        });
      }
    } catch (_cleanErr) {
      // 清理失败不阻断正常拉起
    }
    const chromeArgs = [
      `--remote-debugging-port=${cdpPort}`,
      "--remote-debugging-address=127.0.0.1",
      `--user-data-dir=${isolatedUd}`,
      `--profile-directory=${profileDir}`,
      "--window-position=120,80",
      "--window-size=1280,860",
      "--disable-blink-features=AutomationControlled",
      "--no-first-run",
      "--no-default-browser-check",
      targetUrl,
    ];
    spawn(exePath, chromeArgs, {
      detached: true,
      stdio: "ignore",
    })
      .on("error", (e) => {
        try {
          console.error("Dreamina 专用登录窗口启动失败:", e && e.message);
        } catch {}
      })
      .unref();
    this.log(`🎬 已打开 Dreamina 专属独立沙盒登录窗口 [${profileDir} · 端口 ${cdpPort}] -> ${targetUrl}`);
    this.emitToast(`已打开 Dreamina 专属沙盒窗口（端口 ${cdpPort}），登录或处理完成后关闭窗口即可后台静默运行`, "info");
    return { ok: true, userDataDir: isolatedUd, port: cdpPort };
  }

  async startDreaminaRealJob(job) {
    const { seg, acc } = job;
    const runningHash = seg.hash || seg._runningHash;
    seg._runningHash = runningHash;
    const seatLabel = acc.note || acc.label || acc.email || acc.profileDir || "Dreamina";
    let requeued = false;
    let progressTimer = null;
    try {
      seg.account = seatLabel;
      seg.status = "上传图片";
      seg.progressNum = 12;
      seg.progress = "12%";
      seg.stageLabel = `🎬 Dreamina [${seatLabel}] 正在后台启动分身与挂载素材...`;
      this.emitState();

      const imgPaths = [];
      for (let i = 0; i < (seg.images || []).length; i++) {
        const relImg = seg.images[i];
        const imgPath = resolveAssetFile(this.imageDir, relImg);
        if (!imgPath || !fs.existsSync(imgPath)) {
          throw new Error(`找不到参考图：${relImg}`);
        }
        imgPaths.push(imgPath);
      }

      fs.mkdirSync(this.outputDir, { recursive: true });
      const existingVers = this.getVersions(seg.name);
      const nextName =
        existingVers.length === 0
          ? `${seg.name}.mp4`
          : `${seg.name}-${Math.max(...existingVers.map((v) => v.n)) + 1}.mp4`;
      const outPath = path.join(this.outputDir, nextName);

      const runnerScript = path.join(WORKFLOW_ROOT_DIR, "core", "dreamina_runner.py");
      const bt = String(acc.browserType || "chrome").toLowerCase();
      const spec = this.detectInstalledBrowserSpec(bt);
      const targetProfile = acc.profileDir || "Default";
      const isolatedUd = this.getDreaminaIsolatedUserDataDir(bt, targetProfile);

      // [26.12.12.14] 段里写了 `模型：` / `视频分辨率：`（HappyWan 段解析时自动补成 HappyWan、480p）就按段里的跑
      const segModelOverride = seg.flowModel && /happy\s*wan|万相|seedance/i.test(seg.flowModel) ? seg.flowModel : "";
      const settings = dreaminaEngine.normalizeDreaminaSettings({
        ...(this.proMeta.dreaminaSettings || {}),
        ...(segModelOverride ? { model: segModelOverride } : {}),
        ...(segModelOverride && seg.flowResolution ? { resolution: seg.flowResolution } : {}),
        durationSec: seg.duration ? Number(seg.duration) : (this.proMeta.dreaminaSettings && this.proMeta.dreaminaSettings.durationSec) || 15,
      });
      const safeSegTag = String(seg.name || "seg").replace(/[^a-zA-Z0-9_-]+/g, "_");
      const statusFile = path.join(this.getRecDir(), `.dreamina_status_${safeSegTag}_${Date.now()}.json`);
      const pyArgs = dreaminaEngine.buildDreaminaRunnerArgs({
        runnerScript,
        action: "run",
        prompt: seg.prompt || "",
        outputPath: outPath,
        images: imgPaths,
        settings,
        segRefMode: seg.dreaminaRefMode || "",
        statusFile,
        account: {
          browserType: bt,
          browserExe: (acc.browserExe && isAllowedBrowserExe(acc.browserExe) && fs.existsSync(acc.browserExe) ? acc.browserExe : spec.exe) || "",
          userDataDir: isolatedUd,
          profileDir: targetProfile,
        },
      });

      const startPoll = Date.now();
      let lastStagePct = 12;
      let lastStageStatus = "上传图片";
      let lastStageText = `🎬 Dreamina [${seatLabel}] 正在后台启动分身...`;
      progressTimer = setInterval(() => {
        if (job.aborted) return;
        const elapsedSec = Math.round((Date.now() - startPoll) / 1000);
        if (lastStageStatus === "排队中") {
          seg.status = "排队中";
          seg.progressNum = Math.min(48, Math.max(18, lastStagePct || 48));
          seg.progress = `${seg.progressNum}%`;
          seg.stageLabel = lastStageText;
        } else if (lastStagePct >= 50) {
          const autoPct = Math.min(94, Math.max(lastStagePct, Math.round(50 + 44 * (1 - Math.exp(-Math.max(0, elapsedSec - 20) / 120)))));
          seg.status = "生成中";
          seg.progressNum = autoPct;
          seg.progress = `${autoPct}%`;
          seg.stageLabel = lastStageText || `🎬 Dreamina [${seatLabel}] 渲染中 (${elapsedSec}s)`;
        } else {
          seg.progressNum = lastStagePct;
          seg.progress = `${lastStagePct}%`;
          seg.stageLabel = lastStageText;
        }
        seg.elapsedSec = elapsedSec;
        this.emitState();
      }, 2000);

      const runRes = acc && acc.isDreaminaExtSeat && this.dreaminaExtBridge
        ? await this.dreaminaExtBridge.runSegmentJob({
            workerId: acc.workerId,
            segName: seg.name,
            prompt: seg.prompt || "",
            imgPaths,
            model: settings.model || "Seedance 2.5",
            aspectRatio: settings.aspectRatio || "9:16",
            resolution: String(settings.resolution || "720p").toUpperCase(),
            duration: Number(settings.durationSec || seg.duration || 15),
            strictUnlimited: false,
            outPath,
            signal: job.abortCtrl ? job.abortCtrl.signal : undefined,
            onProgress: (pct, status, label) => {
              if (job.aborted) return;
              lastStagePct = Number.isFinite(Number(pct)) ? Number(pct) : lastStagePct;
              if (status) {
                lastStageStatus = status;
                seg.status = status;
              }
              if (label) lastStageText = `Dreamina 插件 [${seatLabel}] ${label}`;
              seg.progressNum = lastStagePct;
              seg.progress = `${lastStagePct}%`;
              seg.stageLabel = lastStageText;
              this.emitState();
            },
          })
        : await new Promise((resolve, reject) => {
        if (job.aborted) return reject(new Error("USER_STOPPED"));
        // 隔一层 runner_status.py 启动：否则工作台一退出，Windows 会把执行器一起关掉，重启后没有东西可以认领
        const proc = spawn(PYTHON_CMD, [path.join(path.dirname(runnerScript), "runner_status.py"), ...pyArgs], {
          cwd: WORKFLOW_ROOT_DIR,
          windowsHide: true,
          env: { ...process.env, H3_WORKBENCH_EXEC_TOKEN: LOCAL_API_TOKEN, PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" },
        });
        job.proc = proc;
        if (proc && proc.pid) {
          this.saveInflightTask(seg.name, {
            channel: "dreamina",
            taskId: `drm_${proc.pid}_${Date.now()}`,
            pid: proc.pid,
            outPath,
            nextName,
            statusFile,
            accountId: acc.id || "",
            seatLabel,
            model: settings.model || "Dreamina Seedance 2.5",
            runningHash,
          });
        }
        let stdoutStr = "";
        let stderrStr = "";
        proc.stdout.on("data", (d) => {
          const chunk = d.toString();
          stdoutStr += chunk;
          for (const line of chunk.split(/\r?\n/)) {
            const m = line.match(/DREAMINA_STAGE:(\{.*\})/);
            if (m) {
              try {
                const stObj = JSON.parse(m[1]);
                if (typeof stObj.pct === "number") lastStagePct = stObj.pct;
                if (stObj.status) {
                  lastStageStatus = stObj.status;
                  seg.status = stObj.status;
                }
                if (stObj.label) lastStageText = `🎬 Dreamina [${seatLabel}] ${stObj.label}`;
                seg.progressNum = lastStagePct;
                seg.progress = `${lastStagePct}%`;
                seg.stageLabel = lastStageText;
                this.emitState();
              } catch {}
            }
          }
        });
        proc.stderr.on("data", (d) => (stderrStr += d.toString()));
        proc.on("error", (err) => reject(err));
        proc.on("close", (code) => {
          this.removeInflightTask(seg.name);
          try { if (statusFile && fs.existsSync(statusFile)) fs.unlinkSync(statusFile); } catch {}
          if (job.aborted) return reject(new Error("USER_STOPPED"));
          const parsed = dreaminaEngine.parseDreaminaRunnerOutput(stdoutStr, stderrStr);
          if (code === 0 && parsed.ok && fs.existsSync(outPath)) {
            resolve(parsed);
          } else {
            const err = new Error(parsed.error || stderrStr.slice(-300) || `Dreamina 进程退出 (${code})`);
            err.errorCode = parsed.error_code || "RUNTIME_ERROR";
            reject(err);
          }
        });
      });

      if (progressTimer) clearInterval(progressTimer);
      acc.connStatus = "connected";
      acc.lastError = "";
      acc.coolUntil = Date.now() / 1000 + Math.floor(Math.random() * 6) + 6;
      if (runRes && runRes.credits !== null && runRes.credits !== undefined) {
        acc.credits = Number(runRes.credits);
        acc.creditsDetected = true;
        acc.lastCheckedAt = Date.now();
      }
      this.saveProMeta();

      this.addFp(seg.name, runningHash);
      seg.status = "已完成";
      seg.progressNum = 100;
      seg.progress = "100%";
      seg.stageLabel = `✅ Dreamina [${seatLabel}] 已完成 (${runRes.mode || "seedance"})`;
      this.onSegmentRegenerated(seg, nextName);
      seg.taskCostTime = Math.max(1, Math.round((Date.now() - (job.startMs || Date.now())) / 1000));
      const drmSpent = Number(runRes && runRes.credits_spent) > 0 ? Math.round(Number(runRes.credits_spent)) : 0;
      this.saveCoinRecord(
        seg.name,
        {
          consumeCoins: 0,
          taskCostTime: seg.taskCostTime,
          channel: "dreamina",
          account: seatLabel,
          workflow: settings.model || "Dreamina Seedance 2.5",
          dreaminaCredits: drmSpent,
          dreaminaUnlimited: drmSpent <= 0,
        },
        nextName
      );
      seg.versions = this.getVersions(seg.name);
      seg.versionCount = seg.versions.length;
      seg.latestFile = outPath;
      seg.latestUrl = `file:///${outPath.replace(/\\/g, "/")}`;
      seg.doneHash = runningHash;
      seg.needsRerun = false;
      seg.note = "";
      this.log(`✅ [Dreamina Seedance] 段 #${seg.name} 完成 -> ${nextName} (账号: ${seatLabel} · 模型: ${settings.model} · 耗时 ${seg.taskCostTime}s)`);
    } catch (err) {
      if (progressTimer) clearInterval(progressTimer);
      if (job.aborted || String(err && err.message) === "USER_STOPPED") {
        seg.status = "未跑";
        seg.progressNum = 0;
        seg.progress = "0%";
        seg.stageLabel = "已手动停止";
        return;
      }
      const errCode = (err && err.errorCode) || "RUNTIME_ERROR";
      let errMsg = String((err && err.message) || err);
      if (/Python was not found|Microsoft Store|App execution aliases|ENOENT.*python/i.test(errMsg)) {
        errMsg = "本机未检测到 Python 环境，请先安装 Python 3.10+ 与 Playwright 后再使用 Dreamina 网页自动跑";
      } else if (/No module named ['"]playwright['"]/i.test(errMsg)) {
        errMsg = "缺少 Playwright 依赖，请在终端运行 pip install playwright>=1.55.1 后重试";
      } else if (/PROFILE_LOCKED|ProcessSingleton|Lock file can not be created/i.test(errMsg)) {
        errMsg = "该 Dreamina 专用登录窗口正被打开占用，请先关闭该专用 Chrome 窗口再点重跑";
      }
      const failAct = dreaminaEngine.applyDreaminaFailureState(acc, errCode, Math.floor(Date.now() / 1000), errMsg);
      this.saveProMeta();
      const nowSecFail = Math.floor(Date.now() / 1000);
      const unlimitedOn = Boolean(this.proMeta && this.proMeta.dreaminaSettings && this.proMeta.dreaminaSettings.unlimitedMode === true);
      const otherAvail = (this.proMeta.dreaminaAccounts || []).some((a) => {
        if (!a || a.id === acc.id || a.disabled) return false;
        if ((a.coolUntil || 0) > nowSecFail) return false;
        if (a.connStatus === "need_login" || a.connStatus === "captcha") return false;
        const canUnlim = unlimitedOn && Boolean(a.unlimitedAvailable);
        if (!canUnlim && a.creditsDetected && a.credits !== null && a.credits !== undefined && Number(a.credits) <= 0) return false;
        return true;
      });
      if (failAct.shouldRequeue && otherAvail) {
        seg._runningHash = runningHash;
        seg.status = "排队中";
        seg.stageLabel = `${failAct.message}，自动换号重试...`;
        this.queue.unshift(seg);
        requeued = true;
        this.log(`⚠️ [Dreamina] 分身 [${seatLabel}] ${failAct.message}，换下一分身重试段 #${seg.name}`);
        this.emitToast(`Dreamina [${seatLabel}] ${failAct.message}`, "warning");
        return;
      }
      if (!requeued) {
        seg.status = "失败";
        seg.progressNum = 100;
        seg.stageLabel = failAct.message || "生成失败";
        seg.note = errMsg.slice(-180);
        seg._isErrorNote = true;
        this.log(`✕ [Dreamina] 段 #${seg.name} 失败：${seg.note}`);
        this.emitToast(`Dreamina 段 #${seg.name} 失败：${failAct.message}`, "error");
      }
    } finally {
      if (progressTimer) clearInterval(progressTimer);
      this._releaseJobSlot(job);
      this.emitState();
    }
  }

  }
  for (const key of Object.getOwnPropertyNames(_Mixin.prototype)) {
    if (key !== "constructor") {
      proto[key] = _Mixin.prototype[key];
    }
  }
}

module.exports = { attachDreaminaProviderMethods };
