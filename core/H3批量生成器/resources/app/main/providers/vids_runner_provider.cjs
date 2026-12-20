"use strict";

/**
 * Google Vids 视频生成执行器（与 Flow 共用 Google 账号分身与登录态）。
 * 额度：点下 Generate（执行器打印 VIDS_CLICKED）才扣 1 条/时长秒；确认失败（额度/审核/生成失败）退回，
 * 结果不明（VIDS_UNCERTAIN/超时/导出失败）不退——生成已经发生，防重复扣额度误判。
 */

const fs = require("node:fs");
const { isAllowedBrowserExe } = require("../core/browser_exe_guard.cjs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { swallow: __swallow } = require("../core/swallow.cjs");

function attachVidsRunnerMethods(proto, { WORKFLOW_ROOT_DIR, PYTHON_CMD, LOCAL_API_TOKEN, resolveAssetFile }) {
  class _Mixin {
    async startVidsRealJob(job) {
      const { seg, acc } = job;
      const runningHash = seg.hash || seg._runningHash;
      seg._runningHash = runningHash;
      const seatLabel = acc.note || acc.email || acc.profileDir || "Google Vids";
      const hubAccountId = acc.isIdentityHubSeat ? acc.id : "";
      // 有图走图生（3-10 秒），无图走文生（3-15 秒）
      const hasImg = Array.isArray(seg.images) && seg.images.length > 0;
      const durSec = Math.max(3, Math.min(hasImg ? 10 : 15, Math.round(Number(seg.duration || 8)) || 8));
      let charged = false;
      const chargeOnce = () => {
        if (charged || !hubAccountId || !this.identityHubManager) return;
        charged = true;
        try {
          this.identityHubManager.chargeVids(hubAccountId, durSec);
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main/providers/vids_runner_provider.cjs:vids-auto-login", _swallowErr); }
      };
      const refundIfCharged = () => {
        if (!charged || !hubAccountId || !this.identityHubManager) return;
        charged = false;
        try {
          this.identityHubManager.refundVids(hubAccountId, durSec);
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main/providers/vids_runner_provider.cjs:vids-auto-login", _swallowErr); }
      };
      try {
        seg.channel = "vids";
        seg.account = seatLabel;
        seg.status = "上传图片";
        seg.progressNum = 14;
        seg.progress = "14%";
        seg.stageLabel = `🎬 Google Vids [${seatLabel}] 后台打开文档...`;
        this.emitState();

        const imgPaths = [];
        for (const relImg of seg.images || []) {
          const imgPath = resolveAssetFile(this.imageDir, relImg);
          if (!imgPath || !fs.existsSync(imgPath)) throw new Error(`找不到参考图：${relImg}`);
          imgPaths.push(imgPath);
        }

        fs.mkdirSync(this.outputDir, { recursive: true });
        const existingVers = this.getVersions(seg.name);
        const nextName =
          existingVers.length === 0
            ? `${seg.name}.mp4`
            : `${seg.name}-${Math.max(...existingVers.map((v) => v.n)) + 1}.mp4`;
        const outPath = path.join(this.outputDir, nextName);

        const aspect = this.proMeta.flowAspectRatio === "16:9" ? "16:9" : "9:16";
        const resolution = String(seg.flowResolution || this.proMeta.flowResolution || "720p").toLowerCase() === "1080p" ? "1080p" : "720p";
        const bt = String(acc.browserType || "chrome").toLowerCase();
        const spec = typeof this.detectInstalledBrowserSpec === "function" ? this.detectInstalledBrowserSpec(bt) : {};
        let targetProfile = acc.profileDir || "Default";
        let isolatedUd =
          typeof this.getFlowIsolatedUserDataDir === "function"
            ? this.getFlowIsolatedUserDataDir(bt, targetProfile)
            : path.join(WORKFLOW_ROOT_DIR, ".runtime", "flow_profiles", `${bt}_${targetProfile.replace(/[^a-zA-Z0-9_-]+/g, "_")}`);

        let hubExecEnv = {};
        let hubCdpPort = 0;
        let hubTabReleased = false;
        const releaseHubTabOnce = () => {
          if (hubTabReleased || !hubAccountId || !this.identityHubManager) return;
          hubTabReleased = true;
          try {
            this.identityHubManager.releasePlatformTab(hubAccountId, "vids");
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main/providers/vids_runner_provider.cjs:vids-auto-login", _swallowErr); }
        };
        job._releaseHubTabOnce = releaseHubTabOnce;
        if (this.identityHubManager && typeof this.identityHubManager.resolveExecutionParams === "function") {
          const hubExec = this.identityHubManager.resolveExecutionParams("vids", {
            accountId: acc.id,
            profileDir: targetProfile,
            googleEmail: acc.email || acc.googleEmail || "",
          });
          if (hubExec && hubExec.ok) {
            hubExecEnv = hubExec.envOverrides || {};
            if (Number(hubExec.cdpPort) > 0) hubCdpPort = Number(hubExec.cdpPort);
            if (hubExec.userDataDir && (acc.isIdentityHubSeat || fs.existsSync(hubExec.userDataDir))) {
              isolatedUd = hubExec.userDataDir;
              targetProfile = hubExec.profileDir || targetProfile;
            }
            this.identityHubManager.acquirePlatformTab(hubExec.accountId, "vids", { spawnBrowser: false });
          }
        }
        const chromeExe = (acc.browserExe && isAllowedBrowserExe(acc.browserExe) && fs.existsSync(acc.browserExe) ? acc.browserExe : spec.exe) || this.getChromeExePath();
        const script = path.join(WORKFLOW_ROOT_DIR, "core", "vids_runner.py");
        if (!fs.existsSync(script)) throw new Error("缺少 core/vids_runner.py，请用完整升级包覆盖后再跑 Vids");

        const pyArgs = [
          script,
          "--prompt", seg.prompt || "",
          "--output", outPath,
          "--aspect", aspect,
          "--resolution", resolution,
          "--duration", String(durSec),
          "--browser", bt,
          "--profile-dir", targetProfile,
          "--user-data-dir", isolatedUd,
          "--project-name", String(this.projectTitle || "drama"),
        ];
        if (imgPaths.length) pyArgs.push("--images", ...imgPaths);
        if (chromeExe) pyArgs.push("--browser-exe", chromeExe);
        if (hubCdpPort > 0) pyArgs.push("--port", String(hubCdpPort));

        const startPoll = Date.now();
        seg.status = "提交中";
        seg.progressNum = 18;
        seg.progress = "18%";
        seg.stageLabel = `🎬 Google Vids [${seatLabel}] 后台静默启动...`;
        this.emitState();
        this.log(`🎬 [Google Vids] 后台静默启动 [${seatLabel} · ${targetProfile}] 执行段 #${seg.name}（${hasImg ? "图生" : "文生"} ${durSec}s ${aspect} ${resolution}）`);

        const killChildTree = (proc) => {
          if (!proc) return;
          try {
            if (process.platform === "win32" && proc.pid) {
              spawn("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).unref();
            } else {
              proc.kill("SIGTERM");
            }
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main/providers/vids_runner_provider.cjs:vids-auto-login", _swallowErr); }
        };

        await new Promise((resolve, reject) => {
          if (job.aborted) return reject(new Error("USER_STOPPED"));
          let settled = false;
          const done = (fn, v) => {
            if (settled) return;
            settled = true;
            clearInterval(abortWatcher);
            clearTimeout(hardTimer);
            fn(v);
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
          const abortWatcher = setInterval(() => {
            if (job.aborted) {
              killChildTree(child);
              done(reject, new Error("USER_STOPPED"));
            }
          }, 600);
          // 生成最长 15 分钟 + 导出余量
          const hardTimer = setTimeout(() => {
            killChildTree(child);
            done(reject, new Error(charged ? "VIDS_UNCERTAIN: Google Vids 生成超时，结果不明（额度已扣，不自动重跑）" : "VIDS_FAILED: Google Vids 启动超时"));
          }, 17 * 60 * 1000);
          child.stdout.on("data", (chunk) => {
            const s = chunk.toString("utf8");
            outText += s;
            for (const line of s.split(/\r?\n/)) {
              const t = line.trim();
              if (!t) continue;
              seg.elapsedSec = Math.round((Date.now() - startPoll) / 1000);
              if (t === "VIDS_CLICKED") {
                chargeOnce();
                seg.status = "生成中";
                seg.progressNum = Math.max(seg.progressNum || 20, 40);
                seg.progress = `${seg.progressNum}%`;
                seg.stageLabel = `🎬 Google Vids [${seatLabel}] 生成中... (${seg.elapsedSec}s)`;
                this.emitState();
              } else if (t.startsWith("VIDS_STAGE:")) {
                const label = t.slice("VIDS_STAGE:".length).trim();
                if (/导出|下载/.test(label)) {
                  seg.status = "下载中";
                  seg.progressNum = Math.max(seg.progressNum || 40, 85);
                } else if (/生成|等待/.test(label)) {
                  seg.status = "生成中";
                  seg.progressNum = Math.max(seg.progressNum || 20, 55);
                }
                seg.progress = `${seg.progressNum}%`;
                seg.stageLabel = `🎬 Google Vids [${seatLabel}] ${label} (${seg.elapsedSec}s)`;
                this.emitState();
              }
            }
          });
          child.stderr.on("data", (chunk) => {
            errText += chunk.toString("utf8");
          });
          child.on("error", (e) => done(reject, e));
          child.on("close", (code) => {
            if (job.aborted) return done(reject, new Error("USER_STOPPED"));
            if (code === 0 && fs.existsSync(outPath) && fs.statSync(outPath).size > 1024) {
              return done(resolve, { ok: true, outputPath: outPath });
            }
            const combined = `${errText}\n${outText}`.trim();
            const coded = combined.match(/VIDS_(LOGIN_REQUIRED|QUOTA|BLOCKED|FAILED|UNCERTAIN|CDP_BUSY)[^\n]*/);
            const tail = combined.split(/\r?\n/).filter(Boolean).slice(-6).join(" | ").slice(-420);
            done(reject, new Error(coded ? `${coded[0]} | ${tail}` : tail || `Vids 进程退出码 ${code}`));
          });
        });

        if (job.aborted) throw new Error("USER_STOPPED");
        acc.coolUntil = Date.now() / 1000 + Math.floor(Math.random() * 8) + 8;
        this.addFp(seg.name, runningHash);
        seg.status = "已完成";
        seg.progressNum = 100;
        seg.progress = "100%";
        seg.stageLabel = "已完成";
        this.onSegmentRegenerated(seg, nextName);
        seg.taskCostTime = Math.max(1, Math.round((Date.now() - (job.startMs || Date.now())) / 1000));
        this.saveCoinRecord(
          seg.name,
          {
            consumeCoins: 0,
            flowPoints: 0,
            flowDuration: durSec,
            flowResolution: resolution,
            taskCostTime: seg.taskCostTime,
            channel: "vids",
            account: seatLabel,
            workflow: "Google Vids",
          },
          nextName
        );
        seg.versions = this.getVersions(seg.name);
        this.log(`✓ [Google Vids] 段 #${seg.name} 生成并导出完成 -> ${nextName} (账号: ${seatLabel} · ${durSec}s)`);
        this.emitToast(`🎬 Google Vids 段 #${seg.name} 生成完成！`, "success");
      } catch (err) {
        const msg = String((err && err.message) || err);
        if (job.aborted || /USER_STOPPED/.test(msg)) {
          // 已点生成后手动停止：结果不明，额度不退
          seg.status = "已停止";
          seg.progress = "";
          seg.progressNum = 0;
          seg.stageLabel = charged ? "已手动停止（已提交生成，额度已扣）" : "已手动停止";
          return;
        }
        if (/VIDS_LOGIN_REQUIRED/.test(msg)) {
          refundIfCharged();
          if (hubAccountId && this.identityHubManager) {
            try {
              this.identityHubManager.togglePlatform(hubAccountId, "vids", { bound: false });
            } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main/providers/vids_runner_provider.cjs:vids-auto-login", _swallowErr); }
          }
          seg.status = "失败";
          seg.progressNum = 0;
          seg.stageLabel = "Vids 未登录，请在账号池点「检测/自动登录」";
          seg.note = `🎬 Vids 账号 [${seatLabel}] 未登录或登录已失效，请在账号算力池对该账号点「检测/自动登录」`;
          seg._isErrorNote = true;
          this.log(`⚠️ [Google Vids] 段 #${seg.name}：${seg.note}`);
          this.emitToast(seg.note, "warning");
          return;
        }
        if (/VIDS_QUOTA/.test(msg)) {
          refundIfCharged();
          if (hubAccountId && this.identityHubManager) {
            try {
              this.identityHubManager.markVidsQuotaExhausted(hubAccountId);
            } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main/providers/vids_runner_provider.cjs:vids-auto-login", _swallowErr); }
          }
          seg.status = "失败";
          seg.progressNum = 0;
          seg.stageLabel = "Vids 本月额度已用完";
          seg.note = `🎬 Vids 账号 [${seatLabel}] 本月额度已用完（页面提示），已标记本月不再选该号`;
          seg._isErrorNote = true;
          this.log(`⚠️ [Google Vids] 段 #${seg.name}：${seg.note}`);
          this.emitToast(seg.note, "warning");
          return;
        }
        if (/VIDS_BLOCKED|VIDS_FAILED/.test(msg)) refundIfCharged();
        seg.status = "失败";
        seg.progressNum = 100;
        seg.stageLabel = "生成失败";
        seg.note = msg.slice(-320);
        seg._isErrorNote = true;
        this.log(`✕ [Google Vids] 段 #${seg.name} 失败：${seg.note}`);
        this.emitToast(`段 #${seg.name} 失败：${seg.note.slice(-160)}`, "error");
      } finally {
        if (typeof job._releaseHubTabOnce === "function") job._releaseHubTabOnce();
        this._releaseJobSlot(job);
        this.emitState();
      }
    }
  }
  for (const key of Object.getOwnPropertyNames(_Mixin.prototype)) {
    if (key !== "constructor") proto[key] = _Mixin.prototype[key];
  }
}

module.exports = { attachVidsRunnerMethods };
