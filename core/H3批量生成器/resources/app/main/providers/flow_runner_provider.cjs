"use strict";

/**
 * Google Flow (Veo) 视频生成执行器插件模块（从 H3StudioRunnerEngine 无损拆离的独立插件模块）
 */

const fs = require("node:fs");
const { isAllowedBrowserExe } = require("../core/browser_exe_guard.cjs");
const path = require("node:path");
const { spawn } = require("node:child_process");

function attachFlowRunnerMethods(proto, {
  WORKFLOW_ROOT_DIR,
  PYTHON_CMD,
  LOCAL_API_TOKEN,
  resolveAssetFile,
  normalizeFlowModelId,
  clampFlowDuration,
  calcFlowCreditCost
}) {
  class _Mixin {
  syncFlowRuntimeOptions(payload = {}) {
    if (!payload || typeof payload !== "object") return { ok: false };
    let changed = false;
    if (payload.activePlatformEngine !== undefined) {
      const nextEng = payload.activePlatformEngine === "flow" ? "flow" : "rh";
      if (this.proMeta.activePlatformEngine !== nextEng) {
        this.proMeta.activePlatformEngine = nextEng;
        changed = true;
      }
    }
    if (payload.defaultImagePlatform !== undefined) {
      const dp = String(payload.defaultImagePlatform).toLowerCase();
      if ((dp === "grok" || dp === "gpt") && this.proMeta.defaultImagePlatform !== dp) {
        this.proMeta.defaultImagePlatform = dp;
        changed = true;
      }
    }
    if (Array.isArray(payload.flowAccounts)) {
      const curList = Array.isArray(this.proMeta.flowAccounts) ? this.proMeta.flowAccounts : [];
      // 防止前端启动竞态用旧列表意外删减后端已创建的沙盒账号：仅当显式写入或数量不减少时才覆盖
      if (payload.explicitAccountsWrite === true || payload.flowAccounts.length >= curList.length) {
        const curById = new Map();
        const curByProf = new Map();
        for (const old of curList) {
          if (!old) continue;
          if (old.id) curById.set(String(old.id), old);
          if (old.profileDir) curByProf.set(`${String(old.browserType || "chrome").toLowerCase()}::${String(old.profileDir).toLowerCase()}`, old);
        }
        const mergedList = payload.flowAccounts.map((incoming) => {
          if (!incoming || typeof incoming !== "object") return incoming;
          const pk = incoming.profileDir
            ? `${String(incoming.browserType || "chrome").toLowerCase()}::${String(incoming.profileDir).toLowerCase()}`
            : "";
          const existing = (incoming.id && curById.get(String(incoming.id))) || (pk && curByProf.get(pk));
          if (existing) {
            // P0-7 修复：原地更新已有对象属性，保留运行中对象的 running/coolUntil/_lastProjectUrl/lastUsedMs/isFlowSeat
            const keepRunning = Math.max(0, Number(existing.running || 0) || 0);
            const keepCoolUntil = Number(existing.coolUntil || 0) || 0;
            const keepLastProjectUrl = existing._lastProjectUrl || "";
            const keepLastUsedMs = Number(existing.lastUsedMs || 0) || 0;
            Object.assign(existing, incoming, {
              running: keepRunning,
              coolUntil: Math.max(keepCoolUntil, Number(incoming.coolUntil || 0) || 0),
              _lastProjectUrl: keepLastProjectUrl || incoming._lastProjectUrl || "",
              lastUsedMs: Math.max(keepLastUsedMs, Number(incoming.lastUsedMs || 0) || 0),
              isFlowSeat: true,
            });
            return existing;
          }
          return { ...incoming, running: 0 };
        });
        this.proMeta.flowAccounts = mergedList;
        changed = true;
      }
    }
    if (payload.flowModelId !== undefined && this.proMeta.flowModelId !== String(payload.flowModelId)) {
      this.proMeta.flowModelId = String(payload.flowModelId);
      changed = true;
    }
    if (payload.flowModelLabel !== undefined && this.proMeta.flowModelLabel !== String(payload.flowModelLabel)) {
      this.proMeta.flowModelLabel = String(payload.flowModelLabel);
      changed = true;
    }
    if (payload.flowRefMode !== undefined && this.proMeta.flowRefMode !== String(payload.flowRefMode)) {
      this.proMeta.flowRefMode = String(payload.flowRefMode);
      changed = true;
    }
    if (payload.flowAspectRatio !== undefined && this.proMeta.flowAspectRatio !== String(payload.flowAspectRatio)) {
      this.proMeta.flowAspectRatio = String(payload.flowAspectRatio);
      changed = true;
    }
    if (payload.flowResolution !== undefined && this.proMeta.flowResolution !== String(payload.flowResolution)) {
      this.proMeta.flowResolution = String(payload.flowResolution);
      changed = true;
    }
    if (payload.flowDurationSec !== undefined && Number(this.proMeta.flowDurationSec || 8) !== Number(payload.flowDurationSec || 8)) {
      this.proMeta.flowDurationSec = Number(payload.flowDurationSec || 8);
      changed = true;
    }
    if (payload.flowBatchCount !== undefined && Number(this.proMeta.flowBatchCount || 1) !== Number(payload.flowBatchCount || 1)) {
      this.proMeta.flowBatchCount = Number(payload.flowBatchCount || 1);
      changed = true;
    }
    if (changed) {
      this.saveProMeta();
      this.syncToUserConfigJson();
      this.emitState();
    }
    return { ok: true, changed };
  }

  getActiveAiEnginesList() {
    const active = new Set((this._aiExternalActiveEngines || []).map((x) => String(x).toLowerCase()));
    for (const j of this.jobs || []) {
      const s = j && j.seg;
      const ch = String((s && s.channel) || "").toLowerCase();
      if (ch === "dreamina" || (j.acc && j.acc.isDreaminaSeat)) {
        active.add("dreamina");
      } else if (ch === "vids" || (j.acc && j.acc.isVidsSeat)) {
        active.add("vids");
      } else if (ch === "higgsfield" || (j.acc && j.acc.isHiggsfieldSeat)) {
        active.add("higgsfield");
      } else if (ch === "flow" || (j.acc && j.acc.isFlowSeat)) {
        active.add("flow");
      } else if (ch === "colab" || (j.acc && j.acc.key === "colab_g4_pro_key")) {
        active.add("colab");
      } else if (ch === "web" || ch === "api") {
        active.add("rh");
      }
    }
    if (this._sbRegenRunningPlatform) {
      active.add(String(this._sbRegenRunningPlatform).toLowerCase());
    }
    return [...active];
  }

  async startFlowRealJob(job) {
    const { seg, acc } = job;
    const runningHash = seg.hash || seg._runningHash;
    seg._runningHash = runningHash;
    const seatLabel = acc.note || acc.email || acc.profileDir || "Flow";
    let requeued = false;
    let progressTimer = null;
    try {
      seg.channel = "flow";
      seg.account = seatLabel;
      seg.status = "上传图片";
      seg.progressNum = 14;
      seg.progress = "14%";
      seg.stageLabel = `🌊 Flow [${seatLabel}] 拟人防风控预热与挂载素材...`;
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

      const flowScript = path.join(WORKFLOW_ROOT_DIR, "core", "flow_runner.py");
      const refMode = this.proMeta.flowRefMode || "ingredients";
      const aspect = this.proMeta.flowAspectRatio || "9:16";
      const modelLabel = seg.flowModel || this.proMeta.flowModelLabel || "Omni 1.2 Flash";
      const resolution = seg.flowResolution || this.proMeta.flowResolution || "720p";
      const flowModelIdForJob = normalizeFlowModelId(seg.flowModel ? "" : this.proMeta.flowModelId, modelLabel);
      const durSec = clampFlowDuration(flowModelIdForJob, Number(seg.duration || this.proMeta.flowDurationSec || 8));
      const batchCnt = Number(this.proMeta.flowBatchCount || 1);

      // 纯 Chrome 分身直跑模式：不再生成或注入 Cookies 文件，直接使用该分身自带登录态
      let tmpCookieFile = "";

      const pyArgs = [
        flowScript,
        "--prompt",
        seg.prompt || "",
        "--output",
        outPath,
        "--type",
        "video",
        "--ref-mode",
        refMode,
        "--aspect",
        aspect,
        "--model",
        modelLabel,
        "--resolution",
        resolution,
        "--duration",
        String(durSec),
        "--batch",
        String(batchCnt),
      ];
      // 统一走 Flow 独立隔离目录（.runtime/flow_profiles/<browser>_<profile>）+ core/flow_runner.py 后台静默直跑（与自由创作台 100% 共享）
      const bt = String(acc.browserType || "chrome").toLowerCase();
      const spec = this.detectInstalledBrowserSpec(bt);
      let targetProfile = acc.profileDir || "Default";
      let isolatedUd =
        typeof this.getFlowIsolatedUserDataDir === "function"
          ? this.getFlowIsolatedUserDataDir(bt, targetProfile)
          : path.join(WORKFLOW_ROOT_DIR, ".runtime", "flow_profiles", `${bt}_${targetProfile.replace(/[^a-zA-Z0-9_-]+/g, "_")}`);

      // 接入统一身份账号池（Identity Hub）执行参数：解析账号沙盒目录、代理、CDP 端口与并发 Tab 追踪
      let hubExecEnv = {};
      let hubAccountId = "";
      let hubCdpPort = 0;
      let hubTabReleased = false;
      const releaseHubTabOnce = () => {
        if (hubTabReleased || !hubAccountId || !this.identityHubManager) return;
        hubTabReleased = true;
        try {
          this.identityHubManager.releasePlatformTab(hubAccountId, "flow");
        } catch (_relErr) {
          // ignore release error
        }
      };
      job._releaseHubTabOnce = releaseHubTabOnce;
      if (this.identityHubManager && typeof this.identityHubManager.resolveExecutionParams === "function") {
        const hubExec = this.identityHubManager.resolveExecutionParams("flow", {
          accountId: acc.id,
          profileDir: targetProfile,
          googleEmail: acc.email || acc.googleEmail || "",
        });
        if (hubExec && hubExec.ok) {
          hubAccountId = hubExec.accountId;
          hubExecEnv = hubExec.envOverrides || {};
          if (Number.isFinite(Number(hubExec.cdpPort)) && Number(hubExec.cdpPort) > 0) {
            hubCdpPort = Number(hubExec.cdpPort);
          }
          if (hubExec.userDataDir && (acc.isIdentityHubSeat || fs.existsSync(hubExec.userDataDir))) {
            isolatedUd = hubExec.userDataDir;
            targetProfile = hubExec.profileDir || targetProfile;
          }
          this.identityHubManager.acquirePlatformTab(hubAccountId, "flow", { spawnBrowser: false });
        }
      }

      const chromeExe = (acc.browserExe && isAllowedBrowserExe(acc.browserExe) && fs.existsSync(acc.browserExe) ? acc.browserExe : spec.exe) || this.getChromeExePath();

      if (imgPaths.length > 0) {
        pyArgs.push("--images", ...imgPaths);
      }
      if (acc._lastProjectUrl) {
        pyArgs.push("--project-url", acc._lastProjectUrl);
      }
      pyArgs.push("--browser", bt);
      if (chromeExe) pyArgs.push("--browser-exe", chromeExe);
      if (hubCdpPort > 0) pyArgs.push("--port", String(hubCdpPort));
      pyArgs.push("--profile-dir", targetProfile);
      pyArgs.push("--user-data-dir", isolatedUd);
      pyArgs.push("--project-name", String(this.projectTitle || "drama"));

      const startPoll = Date.now();
      seg.status = "提交中";
      seg.progressNum = 12;
      seg.progress = "12%";
      seg.stageLabel = `🌊 Flow 后台静默启动 [${seatLabel}]...`;
      this.emitState();
      this.log(`🌊 [Google Flow 统一账号池] 后台静默启动 [${seatLabel} · ${targetProfile}] 执行段 #${seg.name}`);

      const killChildTree = (proc) => {
        if (!proc) return;
        try {
          if (process.platform === "win32" && proc.pid) {
            spawn("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).unref();
          } else {
            proc.kill("SIGTERM");
          }
        } catch (_kErr) {
          // ignore kill error
        }
      };

      const runRes = await new Promise((resolve, reject) => {
        if (job.aborted) return reject(new Error("USER_STOPPED"));
        let settled = false;
        const doneResolve = (v) => {
          if (settled) return;
          settled = true;
          clearInterval(abortWatcher);
          clearTimeout(hardTimer);
          resolve(v);
        };
        const doneReject = (e) => {
          if (settled) return;
          settled = true;
          clearInterval(abortWatcher);
          clearTimeout(hardTimer);
          reject(e);
        };
        const child = spawn(PYTHON_CMD, pyArgs, {
          cwd: WORKFLOW_ROOT_DIR,
          windowsHide: true,
          env: {
            ...process.env,
            ...hubExecEnv,
            H3_WORKBENCH_EXEC_TOKEN: LOCAL_API_TOKEN,
            PYTHONIOENCODING: "utf-8",
            PYTHONUNBUFFERED: "1",
          },
        });
        job.proc = child;
        let outText = "";
        let errText = "";
        let lastProjectUrl = "";

        const abortWatcher = setInterval(() => {
          if (job.aborted) {
            killChildTree(child);
            doneReject(new Error("USER_STOPPED"));
          }
        }, 600);

        const hardTimer = setTimeout(() => {
          killChildTree(child);
          doneReject(new Error("FLOW_TIMEOUT: Google Flow 后台生成超时 (300s)"));
        }, 300000);

        child.stdout.on("data", (chunk) => {
          const s = chunk.toString("utf8");
          outText += s;
          for (const line of s.split(/\r?\n/)) {
            const t = line.trim();
            if (!t) continue;
            const urlMatch = t.match(/https:\/\/(?:labs\.google\/fx\/[^ \r\n]+|flow\.google\.com\/[^ \r\n]+)/i);
            if (urlMatch) lastProjectUrl = urlMatch[0];
            seg.elapsedSec = Math.round((Date.now() - startPoll) / 1000);
            if (t.includes("已提交") || t.includes("等待云端渲染")) {
              seg.status = "生成中";
              seg.progressNum = Math.max(seg.progressNum || 15, 40);
              seg.progress = `${seg.progressNum}%`;
              seg.stageLabel = `🌊 Flow [${seatLabel}] 云端渲染中... (${seg.elapsedSec}s)`;
              this.emitState();
            } else if (t.includes("下载") || t.includes("保存")) {
              seg.progressNum = Math.max(seg.progressNum || 40, 85);
              seg.progress = `${seg.progressNum}%`;
              seg.stageLabel = `🌊 Flow [${seatLabel}] 下载成片中... (${seg.elapsedSec}s)`;
              this.emitState();
            }
          }
        });
        child.stderr.on("data", (chunk) => {
          errText += chunk.toString("utf8");
        });
        child.on("error", (e) => {
          releaseHubTabOnce();
          doneReject(e);
        });
        child.on("close", (code) => {
          releaseHubTabOnce();
          if (job.aborted) return doneReject(new Error("USER_STOPPED"));
          if (code === 0 && fs.existsSync(outPath) && fs.statSync(outPath).size > 1024) {
            return doneResolve({ ok: true, outputPath: outPath, project_url: lastProjectUrl });
          }
          const combined = `${errText}\n${outText}`.trim();
          const tail = combined.split(/\r?\n/).filter(Boolean).slice(-6).join(" | ").slice(-320);
          doneReject(new Error(tail || `Flow 进程退出码 ${code}（请先在 Flow 账号池点击「去登录」登录一次独立浏览器）`));
        });
      });

      if (job.aborted) throw new Error("USER_STOPPED");
      if (runRes && runRes.project_url) {
        acc._lastProjectUrl = runRes.project_url;
      }

      // 跑完一条后自动给该账号加 8~15 秒随机人类冷却，防止连续 0 秒间隔狂点触发风控
      acc.coolUntil = Date.now() / 1000 + Math.floor(Math.random() * 8) + 8;

      this.addFp(seg.name, runningHash);
      seg.status = "已完成";
      seg.progressNum = 100;
      seg.progress = "100%";
      seg.stageLabel = "已完成";
      this.onSegmentRegenerated(seg, nextName);
      seg.taskCostTime = Math.max(1, Math.round((Date.now() - (job.startMs || Date.now())) / 1000));
      const flowPoints = calcFlowCreditCost({
        modelId: flowModelIdForJob,
        modelLabel,
        durationSec: durSec,
        resolution,
        batchCount: batchCnt,
        accTier: acc.tier,
      });
      seg.flowPoints = flowPoints;
      this.saveCoinRecord(
        seg.name,
        {
          consumeCoins: 0,
          flowPoints,
          flowModelId: flowModelIdForJob,
          flowDuration: durSec,
          flowResolution: resolution,
          flowBatchCount: Math.max(1, batchCnt),
          flowAccTier: acc.tier || "",
          taskCostTime: seg.taskCostTime,
          channel: "flow",
          account: seatLabel,
          workflow: modelLabel,
        },
        nextName
      );
      seg.versions = this.getVersions(seg.name);
      this.log(`✓ [Google Flow] 段 #${seg.name} 下载完成 -> ${nextName} (账号: ${seatLabel} · 模型: ${modelLabel} · 耗时 ${seg.taskCostTime}s · 消耗 ${flowPoints} 点)`);
      this.emitToast(`🌊 Flow 段 #${seg.name} 生成并下载完成！(消耗 ${flowPoints} 点)`, "success");
    } catch (err) {
      if (job.aborted || /USER_STOPPED/.test(String(err && err.message))) {
        seg.status = "已停止";
        seg.progress = "";
        seg.progressNum = 0;
        seg.stageLabel = "已手动停止";
        return;
      }
      let msg = String(err.message || err);
      if (/Python was not found|Microsoft Store|App execution aliases|ENOENT.*python/i.test(msg)) {
        msg = "当前误开了【🌊 Flow】通道而本机未装 Python。若跑 RunningHub 请关闭顶部「🌊 Flow」按钮，只开「🌐 网页」或「🔑 API」（RH 免 Python 直接可用）";
      }
      if (/FLOW_COOKIE_EXPIRED|accounts\.google\.com|waiting for locator\("div\.ProseMirror"\)/i.test(msg)) {
        acc.status = "expired";
        acc.connStatus = "expired";
        this.saveProMeta();
        this.emitFlowAccountSynced({
          accountId: acc.id || "",
          profileDir: acc.profileDir || "",
          email: acc.email || "",
          status: "expired",
          reason: "Cookies 已过期",
        });
        const friendly = `🔑 Flow 账号 [${seatLabel}] Cookies 已过期，请在账号管理中重新登录并更新 Cookies`;
        seg.status = "失败";
        seg.progressNum = 0;
        seg.stageLabel = "Cookies 已过期，请更新";
        seg.note = friendly;
        this.log(`⚠️ [Google Flow] 段 #${seg.name}：${friendly}`);
        this.emitToast(friendly, "warning");
        return;
      }
      if (/FLOW_OUT_OF_CREDITS|FLOW_INSUFFICIENT_CREDITS|out of credits|insufficient credits|not enough credits|点数不足|积分不足|余额不足|credits?\s*(?:is|are)?\s*(?:too low|depleted|exhausted|0\b)/i.test(msg)) {
        const nowSec = Math.floor(Date.now() / 1000);
        acc.credits = 0;
        acc.creditsDetected = true;
        acc.coolUntil = nowSec + 3600;
        this.saveProMeta();
        this.emitFlowAccountSynced({
          accountId: acc.id || "",
          profileDir: acc.profileDir || "",
          email: acc.email || "",
          credits: 0,
          tier: acc.tier || "",
        });
        const flowPool = Array.isArray(this.proMeta.flowAccounts) ? this.proMeta.flowAccounts : [];
        const hasBackup = flowPool.some((other) => {
          if (!other || other === acc || other.disabled) return false;
          if (other.status === "expired" || other.connStatus === "expired") return false;
          if ((other.coolUntil || 0) > nowSec) return false;
          const otherReq = calcFlowCreditCost({
            modelId: seg.flowModel ? "" : this.proMeta.flowModelId,
            modelLabel: seg.flowModel || this.proMeta.flowModelLabel || "Omni 1.2 Flash",
            durationSec: Number(seg.duration || this.proMeta.flowDurationSec || 8),
            resolution: seg.flowResolution || this.proMeta.flowResolution || "720p",
            batchCount: Number(this.proMeta.flowBatchCount || 1),
            accTier: other.tier || "",
          });
          if (other.creditsDetected && other.credits !== null && other.credits !== undefined && Number(other.credits) < otherReq) {
            return false;
          }
          return true;
        });
        if (hasBackup) {
          seg._runningHash = runningHash;
          seg.status = "排队中";
          seg.stageLabel = `账号 [${seatLabel}] 点数不足，自动换号重试...`;
          this.queue.unshift(seg);
          requeued = true;
          this.log(`⚠️ Flow 账号 [${seatLabel}] 点数不足，已自动标 0 并冷却 1 小时，切换下一可用分身重试段 #${seg.name}`);
          this.emitToast(`Flow 账号 [${seatLabel}] 点数不足已标 0，自动切换下一分身重试 #${seg.name}`, "warning");
          return;
        }
        const noBalMsg = `Flow 账号 [${seatLabel}] 点数不足（已标 0），当前账号池暂无其他足够余额的可用分身`;
        seg.status = "失败";
        seg.progressNum = 0;
        seg.stageLabel = "所有 Flow 分身点数不足";
        seg.note = noBalMsg;
        seg._isErrorNote = true;
        this.log(`✕ [Google Flow] 段 #${seg.name}：${noBalMsg}`);
        this.emitToast(noBalMsg, "warning");
        return;
      }
      if (/FLOW_ABNORMAL_ACTIVITY|異常活動|异常活动/i.test(msg)) {
        // 触发异常活动风控：自动清空该账号缓存的项目 URL，冷却该账号 10 分钟
        const nowSecAbn = Date.now() / 1000;
        acc._lastProjectUrl = "";
        acc.coolUntil = nowSecAbn + 600;
        const flowPoolAbn = Array.isArray(this.proMeta.flowAccounts) ? this.proMeta.flowAccounts : [];
        const hasHealthyBackup = flowPoolAbn.some(
          (other) => other && other !== acc && !other.disabled && other.status !== "expired" && other.connStatus !== "expired" && (other.coolUntil || 0) <= nowSecAbn
        );
        seg._flowAbnRetries = (seg._flowAbnRetries || 0) + 1;
        if (hasHealthyBackup && seg._flowAbnRetries <= 3) {
          seg._runningHash = runningHash;
          seg.status = "排队中";
          seg.stageLabel = "检测到异常活动风控，自动换号重试...";
          this.queue.unshift(seg);
          requeued = true;
          this.log(`⚠️ Flow 账号 [${seatLabel}] 触发异常活动警告，已自动清理站点缓存并冷却 10 分钟，换下一账号重试段 #${seg.name}`);
          this.emitToast(`账号 [${seatLabel}] 触发风控冷却，已自动切换下一账号重试 #${seg.name}`, "warning");
          return;
        }
        const abnMsg = `Flow 账号 [${seatLabel}] 触发异常活动风控（已冷却 10 分钟），当前无其他可用备用分身`;
        seg.status = "失败";
        seg.progressNum = 100;
        seg.stageLabel = "触发风控冷却";
        seg.note = abnMsg;
        seg._isErrorNote = true;
        this.log(`✕ [Google Flow] 段 #${seg.name}：${abnMsg}`);
        this.emitToast(abnMsg, "warning");
        return;
      }
      if (!requeued) {
        seg.status = "失败";
        seg.progressNum = 100;
        seg.stageLabel = "生成失败";
        seg.note = msg.slice(-180);
        seg._isErrorNote = true;
        this.log(`✕ [Google Flow] 段 #${seg.name} 失败：${seg.note}`);
        this.emitToast(`段 #${seg.name} 失败：${seg.note}`, "error");
      }
    } finally {
      if (typeof job._releaseHubTabOnce === "function") job._releaseHubTabOnce();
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

module.exports = { attachFlowRunnerMethods };
