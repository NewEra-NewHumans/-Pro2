"use strict";
const { swallow: __swallow } = require("../core/swallow.cjs");

/**
 * RunningHub 跑片执行器（从 main.cjs 的 H3StudioRunnerEngine 原样拆出，26.12.09.8）
 * - startRealJob：RH API / Colab 本地网关通道
 * - startWebSeatRealJob：RH 网页号通道
 * - startRhEnhancedRealJob：RH-Enhanced 通道
 * - ensureLocalColabGatewayReady：Colab 本地网关就绪检查
 * 方法体与拆分前逐字一致，只把「主程序目录」改成由 main.cjs 传进来的 APP_DIR；
 * 参数拼装等共用逻辑在 rh_workflow_driver.cjs。
 */

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { spawn } = require("node:child_process");

function attachRhRunnerMethods(proto, {
  H3StudioRunnerEngine,
  APP_DIR,
  WORKFLOW_ROOT_DIR,
  PYTHON_CMD,
  COLAB_GW_ORIGIN,
  COLAB_GW_PORT,
  resolveAssetFile,
  rhWorkflowDriver,
  rhEnhancedEngine,
  ensureBuiltinColabGatewayStarted,
}) {
  class _Mixin {
  async ensureLocalColabGatewayReady(upstreamUrl = "") {
    const selfGwRe = new RegExp(`^https?:\\/\\/(127\\.0\\.0\\.1|localhost):(18188|${COLAB_GW_PORT})`, "i");
    if (selfGwRe.test(String(upstreamUrl || ""))) {
      upstreamUrl = "";
    }
    if (!upstreamUrl) {
      const savedUp =
        (this.proMeta && this.proMeta.colabUpstreamUrl) ||
        ((this.settings.configs || []).find((x) => x && x.colabUpstreamUrl && String(x.colabUpstreamUrl).trim()) || {}).colabUpstreamUrl ||
        "";
      if (savedUp && !selfGwRe.test(String(savedUp))) {
        upstreamUrl = String(savedUp).trim();
      }
    }
    try {
      const res = await fetch(`${COLAB_GW_ORIGIN}/`, { signal: AbortSignal.timeout(1200) });
      if (res.ok) {
        if (upstreamUrl) {
          await fetch(`${COLAB_GW_ORIGIN}/gateway/config`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(process.env.H3_LOCAL_API_TOKEN ? { "X-H3-Token": process.env.H3_LOCAL_API_TOKEN } : {}) },
            body: JSON.stringify({ colab_url: upstreamUrl }),
            signal: AbortSignal.timeout(4000),
          }).catch((_swallowErr) => typeof __swallow === "function" && __swallow("main.cjs:ensureLocalColabGatewayReady", _swallowErr));
        }
        return true;
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:ensureLocalColabGatewayReady", _swallowErr); }

    // 优先启动 Electron 内置零依赖网关（无需用户电脑安装 Python 或 requests 库，0.1 秒原地就绪）
    try {
      const builtinRes = await ensureBuiltinColabGatewayStarted(COLAB_GW_PORT, upstreamUrl);
      if (builtinRes && builtinRes.ok) {
        if (upstreamUrl) {
          await fetch(`${COLAB_GW_ORIGIN}/gateway/config`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(process.env.H3_LOCAL_API_TOKEN ? { "X-H3-Token": process.env.H3_LOCAL_API_TOKEN } : {}) },
            body: JSON.stringify({ colab_url: upstreamUrl }),
            signal: AbortSignal.timeout(4000),
          }).catch((_swallowErr) => typeof __swallow === "function" && __swallow("main.cjs:ensureLocalColabGatewayReady", _swallowErr));
        }
        return true;
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:ensureLocalColabGatewayReady", _swallowErr); }

    const gatewayScriptPath = path.join(WORKFLOW_ROOT_DIR, "core", "colab_rh_api_gateway.py");
    if (!fs.existsSync(gatewayScriptPath)) return false;
    const args = [gatewayScriptPath, "--port", String(COLAB_GW_PORT)];
    if (upstreamUrl) args.push("--colab-url", upstreamUrl);
    try {
      const child = spawn(PYTHON_CMD, args, {
        cwd: WORKFLOW_ROOT_DIR,
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      });
      child.on("error", () => {});
      child.unref();
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:ensureLocalColabGatewayReady", _swallowErr); }
    for (let i = 0; i < 8; i++) {
      await new Promise((r) => setTimeout(r, 400));
      try {
        const ping = await fetch(`${COLAB_GW_ORIGIN}/`, { signal: AbortSignal.timeout(1000) });
        if (ping.ok) return true;
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("main.cjs:ensureLocalColabGatewayReady", _swallowErr); }
    }
    return false;
  }

  async startRealJob(job) {
    const { seg, acc } = job;
    const runningHash = seg.hash || seg._runningHash;
    seg._runningHash = runningHash;
    const isColabAcc = Boolean(acc && acc.key === "colab_g4_pro_key");
    let c = this.getConfigForSegment(seg) || this.getCurrentConfig();
    // 若走 RunningHub 官方 OpenAPI 且该段带外部音频，自动映射至 8步唱歌 (2100630790853222402) 避免云端 2112081804660781057 无 #48 节点报错（保留当前预设的并发/轮询/档位/baseUrl 等运行参数）
    if (!isColabAcc && seg && seg.audio && String(c && c.workflowId) === "2112081804660781057") {
      const singCfg = (this.settings.configs || []).find(
        (x) => String(x.workflowId) === "2100630790853222402" || String(x.name || "").includes("唱歌")
      );
      const singDef = singCfg || this.newDefaultConfig("8步唱歌");
      c = {
        ...c,
        name: singDef.name || "8步唱歌",
        workflowId: singDef.workflowId,
        nodeImages: singDef.nodeImages,
        nodePrompt: singDef.nodePrompt,
        nodeDuration: singDef.nodeDuration,
        nodeAspect: singDef.nodeAspect,
        nodeAudio: singDef.nodeAudio,
        nodeSeed: singDef.nodeSeed,
        nodeSteps: singDef.nodeSteps || "7",
        nodeSampler: singDef.nodeSampler !== undefined ? singDef.nodeSampler : "",
        nodeVideoCombine: singDef.nodeVideoCombine || "12",
        megapixels: singDef.megapixels !== undefined && singDef.megapixels !== "" ? singDef.megapixels : 0.7,
        steps: singDef.steps !== undefined && singDef.steps !== "" ? singDef.steps : 10,
        transitionStep: "",
        lowresScale: "",
        fields: singDef.fields,
      };
      // 不再静默切换：这一段实际用的工作流和画质参数都变了，必须让用户看得到
      seg._workflowSwitchNote = `带音频，RH API 的「干爽去BGM终极版」没有音频输入，本段已改用「${c.name}」工作流（${c.megapixels}MP / ${c.steps} 步）`;
      this.log(`⚠️ 段 #${seg.name} ${seg._workflowSwitchNote}。如需保持原工作流画质，请去掉本段音频或改用 RH 网页号 / Colab 通道`);
    } else if (seg) {
      seg._workflowSwitchNote = "";
    }
    const colabRefCfg = (this.settings.configs || []).find(
      (x) => x && x.colabUpstreamUrl && String(x.colabUpstreamUrl).trim()
    );
    const rawCfgBase = String((c && c.baseUrl) || "https://www.runninghub.ai").trim();
    const isDirectColabOrClusterInBase = /^gdrive:|trycloudflare\.com|colab\.dev|workers\.dev|cluster/i.test(rawCfgBase);
    const effectiveColabUpstreamUrl =
      (this.proMeta && this.proMeta.colabUpstreamUrl && String(this.proMeta.colabUpstreamUrl).trim()) ||
      (c && c.colabUpstreamUrl && String(c.colabUpstreamUrl).trim()) ||
      (colabRefCfg && colabRefCfg.colabUpstreamUrl) ||
      (isDirectColabOrClusterInBase ? rawCfgBase : "") ||
      "";
    const defaultBundledJson = fs.existsSync(path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", "干爽去BGM终极版.json"))
      ? path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", "干爽去BGM终极版.json")
      : path.join(APP_DIR, "干爽去BGM终极版.json");
    const rawSelfComfyPath = c && c.comfyJsonPath ? String(c.comfyJsonPath).trim() : "";
    const ignoreSelfMismatchedDry =
      Boolean(rawSelfComfyPath) &&
      String(c && c.workflowId) !== "2112081804660781057" &&
      /干爽去BGM终极版\.json$/i.test(rawSelfComfyPath);
    const rawColabRefPath =
      colabRefCfg &&
      colabRefCfg.comfyJsonPath &&
      String(c && c.workflowId) === String(colabRefCfg.workflowId || "2112081804660781057")
        ? String(colabRefCfg.comfyJsonPath).trim()
        : "";
    const effectiveComfyJsonPath =
      (rawSelfComfyPath && !ignoreSelfMismatchedDry && fs.existsSync(rawSelfComfyPath) ? rawSelfComfyPath : "") ||
      (rawColabRefPath && fs.existsSync(rawColabRefPath) ? rawColabRefPath : "") ||
      (String(c && c.workflowId) === "2112081804660781057" && fs.existsSync(defaultBundledJson) ? defaultBundledJson : "");
    // 严格由「账号与算力池」选择的通道决定走 Colab 本地网关还是 RunningHub 云端（同时保留非网关端口供本地 Mock 单元测试）
    const isLegacy18188InCfg = new RegExp(`^https?:\\/\\/(127\\.0\\.0\\.1|localhost):(18188|${COLAB_GW_PORT})\\b`, "i").test(rawCfgBase);
    const rawBaseUrl = isColabAcc
      ? COLAB_GW_ORIGIN
      : isLegacy18188InCfg || isDirectColabOrClusterInBase
      ? "https://www.runninghub.ai"
      : /^https?:\/\/(127\.0\.0\.1|localhost):\d+/i.test(rawCfgBase) || /runninghub\.(ai|cn)/i.test(rawCfgBase)
      ? rawCfgBase
      : "https://www.runninghub.ai";
    const baseUrl = rawBaseUrl.replace(/\/+$/, "");
    job.baseUrl = baseUrl;
    let requeued = false;
    try {
      if (job.aborted) throw new Error("USER_STOPPED");
      this._assertSegmentWorkflowExists(seg);
      if (baseUrl === COLAB_GW_ORIGIN || baseUrl.includes("127.0.0.1:18188")) {
        await this.ensureLocalColabGatewayReady(effectiveColabUpstreamUrl);
      }
      if (job.aborted) throw new Error("USER_STOPPED");
      seg.status = "上传图片";
      seg.progressNum = 12;
      seg.progress = "12%";
      seg.stageLabel = seg._workflowSwitchNote ? `上传参考图...（带音频，已改用「${c.name}」）` : "上传参考图...";
      this.emitState();

      if (!c.workflowId) {
        throw new Error(`未配置工作流 [${c.name}] 的 RunningHub Workflow ID`);
      }

      if (!c.nodeImages || !c.nodePrompt || !c.nodeDuration || (seg.audio && !c.nodeAudio)) {
        await this.detectNodes(c, acc.key);
      } else if (c.qualityPreset && c.qualityPreset !== "high" && !c.nodeSteps) {
        try {
          await this.detectNodes(c, acc.key);
        } catch (detectErr) {
          this.log(`⚠️ 工作流 [${c.name}] 读取步数节点失败，本段按已有配置继续：${(detectErr && detectErr.message) || detectErr}`);
        }
      }
      this.ensureConfigNodesMatchTemplate(c);

      const uploadedFiles = [];
      for (let i = 0; i < seg.images.length; i++) {
        if (job.aborted) throw new Error("USER_STOPPED");
        const relImg = seg.images[i];
        const imgPath = resolveAssetFile(this.imageDir, relImg);
        if (!imgPath || !fs.existsSync(imgPath)) {
          throw new Error(`找不到参考图：${relImg}`);
        }
        const imgStat = fs.statSync(imgPath);
        const ck = `${baseUrl}|${effectiveColabUpstreamUrl}|${acc.key}|${imgPath}|${imgStat.size}_${Math.round(imgStat.mtimeMs)}`;
        if (this.upCache.has(ck)) {
          uploadedFiles.push(this.upCache.get(ck));
          continue;
        }
        const fileBuf = await fsp.readFile(imgPath);
        const ext = (path.extname(imgPath) || ".png").toLowerCase();
        const imgMime = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : ext === ".webp" ? "image/webp" : "image/png";
        const form = new FormData();
        form.append("apiKey", acc.key);
        form.append("fileType", "image");
        form.append("file", new Blob([fileBuf], { type: imgMime }), `ref_${Date.now()}_${i}${ext}`);

        const upResp = await fetch(`${baseUrl}/task/openapi/upload`, {
          method: "POST",
          body: form,
          signal: this._jobSignal(job, 60000),
        });
        const upJson = await upResp.json();
        if (!upJson || upJson.code !== 0) {
          if (!isColabAcc && H3StudioRunnerEngine.isInvalidRhApiKeyError(upJson?.code, upJson?.msg)) {
            acc.invalidKey = true;
            acc.ok = false;
            acc.coolUntil = Date.now() / 1000 + 3600;
            acc.msg = `API Key 无效（已自动跳过 · code=${upJson?.code ?? "?"}）`;
            const hasOtherApi = (this.accounts || []).some(
              (a) => a && a !== acc && a.key && !String(a.key).startsWith("demoKey") && !a.disabled && !a.noBalance && !a.invalidKey && a.ok !== false
            );
            if (hasOtherApi && (seg._invalidKeyRetries || 0) < 5) {
              seg._invalidKeyRetries = (seg._invalidKeyRetries || 0) + 1;
              seg._runningHash = runningHash;
              seg.status = "排队中";
              seg.stageLabel = "检测到无效 API Key，自动切换下一账号...";
              this.queue.unshift(seg);
              requeued = true;
              this.log(`⚠️ 账号 ${acc.note} API Key 无效 (上传阶段 code=${upJson?.code})，已熔断跳过并自动换号重试段 #${seg.name}`);
              return;
            }
            throw new Error(`账号 ${acc.note} 的 API Key 无效（code=${upJson?.code}），且账号池中已无其他可用 Key`);
          }
          throw new Error(`上传图片失败：${upJson?.msg || upJson?.code}`);
        }
        const remoteFn = String(upJson.data.fileName);
        this.upCache.set(ck, remoteFn);
        uploadedFiles.push(remoteFn);
      }

      let uploadedAudioFn = "";
      if (seg.audio) {
        if (job.aborted) throw new Error("USER_STOPPED");
        seg.status = "上传音频";
        seg.progressNum = 18;
        seg.progress = "18%";
        seg.stageLabel = `上传唱歌音频 (${path.basename(seg.audio)})...`;
        this.emitState();

        const audioPath = await this.resolveSegmentAudioPath(seg.name, seg.audio);
        const audioStat = await fsp.stat(audioPath);
        const ack = `${baseUrl}|${c.colabUpstreamUrl || ""}|${acc.key}|AUDIO|${audioPath}|${audioStat.size}_${Math.round(audioStat.mtimeMs)}`;
        if (this.upCache.has(ack)) {
          uploadedAudioFn = this.upCache.get(ack);
        } else {
          const audioBuf = await fsp.readFile(audioPath);
          const aExt = path.extname(audioPath) || ".wav";
          const uploadOnce = async (ft) => {
            const form = new FormData();
            form.append("apiKey", acc.key);
            form.append("fileType", ft);
            form.append("file", new Blob([audioBuf]), `audio_${Date.now()}${aExt}`);
            const r = await fetch(`${baseUrl}/task/openapi/upload`, {
              method: "POST",
              body: form,
              signal: this._jobSignal(job, 90000),
            });
            return await r.json();
          };
          let upAudJson = await uploadOnce("audio");
          if (!upAudJson || upAudJson.code !== 0 || !upAudJson.data?.fileName) {
            upAudJson = await uploadOnce("input");
          }
          if (!upAudJson || upAudJson.code !== 0 || !upAudJson.data?.fileName) {
            if (!isColabAcc && H3StudioRunnerEngine.isInvalidRhApiKeyError(upAudJson?.code, upAudJson?.msg)) {
              acc.invalidKey = true;
              acc.ok = false;
              acc.coolUntil = Date.now() / 1000 + 3600;
              acc.msg = `API Key 无效（已自动跳过 · code=${upAudJson?.code ?? "?"}）`;
              const hasOtherApi = (this.accounts || []).some(
                (a) => a && a !== acc && a.key && !String(a.key).startsWith("demoKey") && !a.disabled && !a.noBalance && !a.invalidKey && a.ok !== false
              );
              if (hasOtherApi && (seg._invalidKeyRetries || 0) < 5) {
                seg._invalidKeyRetries = (seg._invalidKeyRetries || 0) + 1;
                seg._runningHash = runningHash;
                seg.status = "排队中";
                seg.stageLabel = "检测到无效 API Key，自动切换下一账号...";
                this.queue.unshift(seg);
                requeued = true;
                this.log(`⚠️ 账号 ${acc.note} API Key 无效 (上传音频阶段 code=${upAudJson?.code})，已熔断跳过并自动换号重试段 #${seg.name}`);
                return;
              }
              throw new Error(`账号 ${acc.note} 的 API Key 无效（code=${upAudJson?.code}），且账号池中已无其他可用 Key`);
            }
            throw new Error(`上传唱歌音频失败：${upAudJson?.msg || upAudJson?.code}`);
          }
          uploadedAudioFn = String(upAudJson.data.fileName);
          this.upCache.set(ack, uploadedAudioFn);
        }
      }

      if (job.aborted) throw new Error("USER_STOPPED");
      seg.status = "提交中";
      seg.progressNum = 24;
      seg.progress = "24%";
      seg.stageLabel = `提交云端工作流 [${c.name}]...`;
      this.emitState();

      // 参数拼装与画质覆盖统一走 rh_workflow_driver（批量 API / 批量网页号 / 自由创作台共用一份）
      const { nodeInfoList, imgBindSummary } = rhWorkflowDriver.buildRhNodeInfoList({
        c,
        uploadedFiles,
        imageLabels: uploadedFiles.map((fn, i) => path.basename(seg.images[i] || fn)),
        uploadedAudioFn,
        prompt: seg.prompt,
        duration: seg.duration,
        aspectValue: String(c.aspectValue || ""),
        strict: true,
      });
      if (imgBindSummary.length > 0) {
        this.log(`🖼️ [图序对账] 段 #${seg.name} (API): ${imgBindSummary.join(" | ")}`);
      }

      const qParams = this.resolveSegmentQualityParams(seg, c);
      const usedSteps = Math.max(1, Math.round(Number(qParams.steps || seg.steps || c.steps || 8)));
      if (qParams.isAuto) {
        seg.autoTier = qParams.tier;
        seg.autoTierLabel = qParams.label;
        seg.autoTierReason = qParams.reason;
        this.log(
          `🤖 [智能自动档] 段 #${seg.name} (${seg.duration || 10}s) 选用【${qParams.label} · ${qParams.megapixels}MP/${qParams.steps}步${qParams.transitionStep !== "" ? `/第${qParams.transitionStep}步切高分` : ""}】— 判据：${qParams.reason}`
        );
      }
      if (c.nodeSampler && String(c.workflowId) === "2112081804660781057" && String(c.nodeSampler) === "267") {
        c.nodeSampler = "397";
      }
      const isSelfLift397 = String(c.workflowId) === "2112081804660781057" && String(c.nodeSampler) === "397";
      rhWorkflowDriver.applyRhQualityOverrides(nodeInfoList, {
        c,
        q: qParams,
        seg,
        isSelfLift397,
        samplerSupportsUpscaleBlend: !isSelfLift397 || /"upscale_blend"\s*:/.test(this.getLocalOrBuiltinWorkflowPrompt(c)),
      });

      // 统一经由共享无状态驱动 rh_workflow_driver.cjs 注入干爽去BGM参数并提交 OpenAPI 任务（与自由创作台共用同一协议实现）
      rhWorkflowDriver.injectDryWorkflowNodeInfoList(nodeInfoList, {
        workflowId: c.workflowId,
        shift: rhWorkflowDriver.resolveEffectiveShift(seg, c),
      });

      const isColabCreateReq = baseUrl.includes("127.0.0.1:18188") || (acc && acc.key === "colab_local_gateway");
      const createJson = await rhWorkflowDriver.createRhOpenApiTask({
        baseUrl,
        apiKey: acc.key,
        workflowId: String(c.workflowId || "2112081804660781057"),
        nodeInfoList,
        instanceType: isColabCreateReq ? "default" : (seg && seg.instanceType) || "default",
        isColab: isColabCreateReq,
        comfyJsonPath: effectiveComfyJsonPath,
        colabUpstreamUrl: effectiveColabUpstreamUrl,
        signal: this._jobSignal(job, 45000),
      });
      if (job.aborted) throw new Error("USER_STOPPED");
      if (!createJson || createJson.code !== 0 || !createJson.data?.taskId) {
        const code = createJson?.code;
        const msg = String(createJson?.msg || code || "");
        if (rhWorkflowDriver.isRhStaleUploadError(msg) && !seg._retriedUpload) {
          seg._retriedUpload = true;
          this.upCache.clear();
          seg._runningHash = runningHash;
          seg.status = "排队中";
          seg.stageLabel = "云端环境已更新，重新上传参考图...";
          this.queue.unshift(seg);
          requeued = true;
          this.log(`🔄 检测到云端图片缓存失效，已自动清空缓存并重新上传段 #${seg.name}`);
          return;
        }
        if (rhWorkflowDriver.isRhBalanceError(msg, code)) {
          acc.noBalance = true;
          acc.ok = false;
          acc.msg = "余额不足";
          seg._runningHash = runningHash;
          seg.status = "排队中";
          seg.stageLabel = "切换有余额账号...";
          this.queue.unshift(seg);
          requeued = true;
          this.log(`⚠️ 账号 ${acc.note} 算力/余额不足 (code=${code})，自动换号重试段 #${seg.name}`);
          return;
        }
        if (!isColabAcc && H3StudioRunnerEngine.isInvalidRhApiKeyError(code, msg)) {
          acc.invalidKey = true;
          acc.ok = false;
          acc.coolUntil = Date.now() / 1000 + 3600;
          acc.msg = `API Key 无效（已自动跳过 · code=${code ?? "?"}）`;
          const hasOtherApi = (this.accounts || []).some(
            (a) => a && a !== acc && a.key && !String(a.key).startsWith("demoKey") && !a.disabled && !a.noBalance && !a.invalidKey && a.ok !== false
          );
          if (hasOtherApi && (seg._invalidKeyRetries || 0) < 5) {
            seg._invalidKeyRetries = (seg._invalidKeyRetries || 0) + 1;
            seg._runningHash = runningHash;
            seg.status = "排队中";
            seg.stageLabel = "检测到无效 API Key，自动切换下一账号...";
            this.queue.unshift(seg);
            requeued = true;
            this.log(`⚠️ 账号 ${acc.note} API Key 无效 (code=${code})，已熔断跳过并自动换号重试段 #${seg.name}`);
            return;
          }
          throw new Error(`账号 ${acc.note} 的 API Key 无效（code=${code}），且账号池中已无其他可用 Key`);
        }
        if (code === 421 || code === 415 || /queue|concurrent|忙|排队/i.test(msg)) {
          acc.coolUntil = Date.now() / 1000 + 60;
          seg._runningHash = runningHash;
          seg.status = "排队中";
          seg.stageLabel = "账号队列满，切换账号...";
          this.queue.unshift(seg);
          requeued = true;
          this.log(`⚠️ 账号 ${acc.note} 并发已满 (code=${code})，冷却 60s 并换号重试段 #${seg.name}`);
          return;
        }
        throw new Error(`创建任务失败：${msg}`);
      }
      const taskId = String(createJson.data.taskId);
      job.taskId = taskId;
      seg._activeTaskId = taskId;
      this.saveInflightTask(seg.name, {
        taskId,
        accountMasked: acc.masked,
        workflowId: String(c.workflowId),
        baseUrl,
        runningHash,
        createdAt: Date.now(),
      });
      this.log(`段 #${seg.name} 已提交云端 [${c.name}] (TaskID: ${taskId} · 账号: ${acc.note})`);

      const pollSec = isColabAcc ? 4 : Math.max(5, Number(c.pollSeconds || 20));
      const timeoutMs = Math.max(10, Number(c.timeoutMin || 45)) * 60 * 1000;
      let startPoll = Date.now();
      const isGDriveJob = Boolean(isColabAcc && /gdrive:/i.test(String(effectiveColabUpstreamUrl || "")));
      let runningStartAt = 0;
      let netErrCount = 0;
      let completedSuccess = false;

      while (Date.now() - startPoll < timeoutMs) {
        await this._abortableSleep(pollSec * 1000, job);
        if (job.aborted) throw new Error("USER_STOPPED");
        if (seg._activeTaskId && seg._activeTaskId !== taskId) {
          return;
        }
        const elapsedSec = Math.max(1, Math.round((Date.now() - startPoll) / 1000));
        seg.elapsedSec = elapsedSec;

        try {
          const stResp = await fetch(`${baseUrl}/task/openapi/status`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(process.env.H3_LOCAL_API_TOKEN ? { "X-H3-Token": process.env.H3_LOCAL_API_TOKEN } : {}) },
            body: JSON.stringify({ apiKey: acc.key, taskId }),
            signal: this._jobSignal(job, 20000),
          });
          if (!stResp.ok) {
            if (stResp.status === 401 || stResp.status === 403) {
              throw new Error(`云端生成失败 (鉴权失效 HTTP ${stResp.status})`);
            }
            throw new Error(`状态轮询 HTTP ${stResp.status}`);
          }
          const stData = await stResp.json();
          if (stData && stData.code !== undefined && stData.code !== 0) {
            if (stData.code === 401 || stData.code === 403 || stData.code === 412 || H3StudioRunnerEngine.isInvalidRhApiKeyError(stData.code, stData.msg)) {
              throw new Error(`云端生成失败 (API Key 鉴权失效 code=${stData.code})`);
            }
            throw new Error(`状态轮询异常 code=${stData.code} ${stData.msg || ""}`);
          }
          netErrCount = 0;
          const st = String(stData?.data || "").toUpperCase();
          if (st === "SUCCESS") {
            completedSuccess = true;
            break;
          }
          if (st === "FAILED" || st === "ERROR") {
            let detailReason = "";
            try {
              const failResp = await fetch(`${baseUrl}/task/openapi/outputs`, {
                method: "POST",
                headers: { "Content-Type": "application/json", ...(process.env.H3_LOCAL_API_TOKEN ? { "X-H3-Token": process.env.H3_LOCAL_API_TOKEN } : {}) },
                body: JSON.stringify({ apiKey: acc.key, taskId }),
                signal: this._jobSignal(job, 10000),
              });
              const failJson = await failResp.json();
              const fr = failJson?.data?.failedReason;
              if (fr) {
                const exType = fr.exception_type || "";
                const nName = fr.node_name ? `@${fr.node_name}(#${fr.node_id || ""})` : "";
                const exMsg = String(fr.exception_message || "").replace(/\s+/g, " ").trim().slice(0, 140);
                detailReason = ` · ${exType}${nName}${exMsg ? `: ${exMsg}` : ""}`;
              }
            } catch (detailErr) {
              detailReason = " · 读取云端失败原因也失败了";
              this.log(`⚠️ 段 #${seg.name} 读取云端失败详情出错：${(detailErr && detailErr.message) || detailErr}`);
            }
            throw new Error(`云端生成失败 (${st}${detailReason})`);
          }
          if (st === "QUEUED") {
            // 排队等待槽位或等待 Colab 开机期间不计入单条渲染超时
            startPoll = Date.now();
            seg.status = "排队中";
            const prevQ = seg.progressNum && seg.progressNum <= 25 ? seg.progressNum : 15;
            seg.progressNum = Math.max(prevQ, Math.min(25, Math.round(Number(stData?.progressNum) || 18)));
            seg.progress = `${seg.progressNum}%`;
            seg.stageLabel =
              stData?.stageLabel ||
              (stData?.msg && stData.msg !== "success" ? String(stData.msg) : "☁️ 云端队列等待空闲槽位...");
          } else {
            seg.status = "生成中";
            if (!runningStartAt) runningStartAt = Date.now();
            const runSec = Math.max(0, Math.round((Date.now() - runningStartAt) / 1000));
            const remotePct = Number(stData?.progressNum || 0);
            let nextPct = Math.max(26, Number(seg.progressNum || 26));
            if (remotePct > 0) {
              if (isGDriveJob && remotePct <= 32 && runSec > 12) {
                const smoothFloor = Math.min(86, 30 + Math.round(56 * (1 - Math.exp(-(runSec - 12) / 140))));
                nextPct = Math.min(96, Math.max(nextPct, Math.round(remotePct), smoothFloor));
              } else {
                nextPct = Math.min(96, Math.max(nextPct, Math.round(remotePct)));
              }
            } else {
              const estPct = Math.min(94, Math.max(28, Math.round(28 + 66 * (1 - Math.exp(-elapsedSec / 185)))));
              nextPct = Math.max(nextPct, estPct);
            }
            seg.progressNum = nextPct;
            seg.progress = `${nextPct}%`;
            seg.stageLabel =
              stData?.stageLabel ||
              (stData?.msg && stData.msg !== "success"
                ? String(stData.msg)
                : `云端渲染中 (${Math.floor(elapsedSec / 60)}分${String(elapsedSec % 60).padStart(2, "0")}秒)`);
          }
          this.emitState();
        } catch (pollErr) {
          if (job.aborted || /USER_STOPPED/.test(String(pollErr && pollErr.message))) throw new Error("USER_STOPPED");
          if (/云端生成失败/.test(pollErr.message)) throw pollErr;
          netErrCount++;
          if (netErrCount > 6) throw pollErr;
        }
      }

      if (job.aborted) throw new Error("USER_STOPPED");
      if (!completedSuccess) {
        throw new Error(`云端渲染超时 (${Math.round(timeoutMs / 60000)}分钟)`);
      }
      seg.status = "下载中";
      seg.progressNum = 97;
      seg.progress = "97%";
      seg.stageLabel = "拉取高清视频...";
      this.emitState();

      const outResp = await fetch(`${baseUrl}/task/openapi/outputs`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(process.env.H3_LOCAL_API_TOKEN ? { "X-H3-Token": process.env.H3_LOCAL_API_TOKEN } : {}) },
        body: JSON.stringify({ apiKey: acc.key, taskId }),
        signal: this._jobSignal(job, 30000),
      });
      const outJson = await outResp.json();
      const items = Array.isArray(outJson?.data) ? outJson.data : [];
      const videoItem = items.find((x) => /\.(mp4|mov|webm)/i.test(x.fileUrl || "")) || items[0];
      if (!videoItem || !videoItem.fileUrl) {
        throw new Error("未找到云端输出视频 URL");
      }

      fs.mkdirSync(this.outputDir, { recursive: true });
      const existingVers = this.getVersions(seg.name);
      const nextName =
        existingVers.length === 0
          ? `${seg.name}.mp4`
          : `${seg.name}-${Math.max(...existingVers.map((v) => v.n)) + 1}.mp4`;
      const outPath = path.join(this.outputDir, nextName);
      const partPath = `${outPath}.part`;

      const dlResp = await fetch(videoItem.fileUrl, { signal: this._jobSignal(job, 180000) });
      if (!dlResp.ok) {
        throw new Error(`下载输出视频失败 (HTTP ${dlResp.status})`);
      }
      const arrayBuf = await dlResp.arrayBuffer();
      if (job.aborted) throw new Error("USER_STOPPED");
      if (!arrayBuf || arrayBuf.byteLength < 4096) {
        throw new Error(`下载的视频文件异常过小 (${arrayBuf ? arrayBuf.byteLength : 0}B)，已拦截损坏文件落盘`);
      }
      await fsp.writeFile(partPath, Buffer.from(arrayBuf));
      await fsp.rename(partPath, outPath);

      this.removeInflightTask(seg.name);
      this.addFp(seg.name, runningHash);
      seg._retriedUpload = false;
      seg._invalidKeyRetries = 0;
      seg.status = "已完成";
      seg.progressNum = 100;
      seg.progress = "100%";
      seg.stageLabel = "已完成";
      this.onSegmentRegenerated(seg, nextName);
      if (acc) acc.successCount = (acc.successCount || 0) + 1;
      const isColabRun = isColabAcc;
      seg.channel = isColabRun ? "colab" : "api";
      seg.account = (acc && (acc.note || acc.masked)) || (isColabRun ? "Colab网关" : "");
      seg.consumeCoins = videoItem.consumeCoins !== undefined ? Number(videoItem.consumeCoins || 0) : 0;
      seg.taskCostTime =
        videoItem.taskCostTime !== undefined && Number(videoItem.taskCostTime) > 0
          ? Number(videoItem.taskCostTime)
          : Math.max(1, Math.round((Date.now() - (job.startMs || Date.now())) / 1000));
      if (!isColabRun && seg.consumeCoins <= 0 && seg.taskCostTime > 0) {
        seg.consumeCoins = Math.round(seg.taskCostTime * 0.7333);
      }
      const colabCuVal = isColabRun
        ? Math.max(0.01, Number(((seg.taskCostTime * 6.71) / 3600).toFixed(2)))
        : 0;
      seg.colabCu = colabCuVal;
      this.saveCoinRecord(
        seg.name,
        {
          consumeCoins: seg.consumeCoins,
          taskCostTime: seg.taskCostTime,
          colabCu: colabCuVal,
          taskId,
          channel: seg.channel,
          account: seg.account,
          workflow: c.name || "",
          steps: usedSteps,
        },
        nextName
      );
      const coinNote = isColabRun
        ? ` (🚀Colab [${seg.account}] · 耗时 ${seg.taskCostTime || "--"}s · 消耗 ${colabCuVal} CU算力)`
        : seg.consumeCoins
        ? ` (🔑API [${seg.account}] · 耗时 ${seg.taskCostTime || "--"}s · 消耗 ${seg.consumeCoins} RH币)`
        : ` (🔑API [${seg.account}])`;
      seg._autoRetries = 0;
      this.log(`✓ 段 #${seg.name} 下载完成 -> ${nextName}${coinNote}`);
      seg.versions = this.getVersions(seg.name);
      this.emitToast(`段 #${seg.name} 生成并下载完成！${coinNote}`, "success");
    } catch (err) {
      if (job.aborted || /USER_STOPPED/.test(String(err && err.message))) {
        this.removeInflightTask(seg.name);
        seg.status = "已停止";
        seg.progress = "";
        seg.progressNum = 0;
        seg.stageLabel = "已手动停止";
        return;
      }
      if (job.taskId && seg._activeTaskId && seg._activeTaskId !== job.taskId) {
        return;
      }
      const errMsg = err.message || String(err);
      const ch = this.parseDispatchChannels(this.proMeta.dispatchStrategy || "hybrid");
      if (
        !requeued &&
        !isColabAcc &&
        rhWorkflowDriver.isRhBalanceError(errMsg)
      ) {
        this.removeInflightTask(seg.name);
        if (acc) {
          acc.noBalance = true;
          acc.ok = false;
          acc.msg = "余额不足";
        }
        seg._runningHash = runningHash;
        seg.status = "排队中";
        seg.stageLabel = "账号算力不足，切换可用账号或通道...";
        this.queue.unshift(seg);
        requeued = true;
        this.log(`⚠️ 账号 ${acc ? acc.note : ""} 算力/余额不足 (${errMsg})，自动换号或回退其它通道重试段 #${seg.name}`);
      } else if (
        !requeued &&
        isColabAcc &&
        (ch.web || ch.api || ch.flow) &&
        /fetch failed|ECONNREFUSED|timeout|无法连接|network/i.test(errMsg)
      ) {
        acc.coolUntil = Date.now() / 1000 + 60;
        seg._runningHash = runningHash;
        seg.status = "排队中";
        seg.stageLabel = "Colab网关未就绪，切回其它通道...";
        this.queue.unshift(seg);
        requeued = true;
        this.log(`⚠️ Colab 网关 (${baseUrl}) 暂未响应，已自动冷却 60s 并将段 #${seg.name} 无缝转交已开启的其它通道`);
      }
      if (job.taskId) {
        this._cancelCloudTask(job, { isColab: isColabAcc, apiKey: acc && acc.key, reason: errMsg });
      }
      if (!requeued && this._maybeAutoRetry(seg, c, errMsg, runningHash)) {
        this.removeInflightTask(seg.name);
        requeued = true;
      }
      if (!requeued) {
        this.removeInflightTask(seg.name);
        seg.status = "失败";
        seg.progressNum = 100;
        seg.stageLabel = "生成失败";
        seg.note = errMsg;
        seg._isErrorNote = true;
        this.log(`✕ 段 #${seg.name} 失败：${seg.note}`);
        this.emitToast(`段 #${seg.name} 失败：${seg.note}`, "error");
      }
    } finally {
      this._releaseJobSlot(job);
      this.emitState();
    }
  }

  // [已独立拆分至 main/providers/flow_runner_provider.cjs 与 dreamina_provider.cjs]
  async startRhEnhancedRealJob(job) {
    const { seg, acc } = job;
    const runningHash = seg.hash || seg._runningHash;
    seg._runningHash = runningHash;
    const c = this.getConfigForSegment(seg) || this.getCurrentConfig();
    const rawBase = String(c.baseUrl || "https://www.runninghub.ai").replace(/\/+$/, "");
    const baseUrl = /runninghub\.(ai|cn)/i.test(rawBase) ? rawBase : "https://www.runninghub.ai";
    const seatLabel = acc.note || acc.name || acc.profileDir || "网页席位";
    const todayKey = this.getTodayDateKey();
    let requeued = false;
    try {
      if (job.aborted) throw new Error("USER_STOPPED");
      seg.channel = "rh_enhanced";
      seg.account = seatLabel;
      seg.status = "上传图片";
      seg.progressNum = 10;
      seg.progress = "10%";
      seg.stageLabel = `✨ RH-Enhanced [${seatLabel}] 验证登录态与福利额度...`;
      this.emitState();

      const userDataDir = this.getChromeUserDataDir();
      const check = await this.fetchLiveRhSeatUserInfo(userDataDir, acc.profileDir, { autoClaim: true, forceRefresh: true });
      if (job.aborted) throw new Error("USER_STOPPED");
      if (check.connStatus !== "connected" || !check.token) {
        const missingTokenOnly = check.connStatus === "connected" && !check.token;
        acc.connStatus = check.connStatus && check.connStatus !== "connected" ? check.connStatus : missingTokenOnly ? "cached" : "expired";
        acc.coolUntil = Math.floor(Date.now() / 1000) + 120;
        this.saveProMeta();
        seg._runningHash = runningHash;
        seg.status = "排队中";
        seg.stageLabel = "RH-Enhanced 席位登录失效，切换下一席位...";
        this.queue.unshift(seg);
        requeued = true;
        return;
      }

      if (check.freeVideoRemaining !== null && check.freeVideoRemaining !== undefined) {
        acc.freeVideoRemaining = Number(check.freeVideoRemaining);
        acc.freeVideoDate = todayKey;
        this.saveProMeta();
      }
      const freeLeft = acc.freeVideoDate === todayKey ? Number(acc.freeVideoRemaining ?? 0) : 0;
      const cVal = parseFloat(check.rhCoins || acc.coins || "0");
      if (!isNaN(cVal)) {
        acc.coins = String(cVal);
        acc.noBalance = cVal <= 0;
      }
      if (freeLeft <= 0 && acc.noBalance) {
        acc.freeVideoRemaining = 0;
        acc.freeVideoDate = todayKey;
        acc.coolUntil = Math.floor(Date.now() / 1000) + 180;
        this.saveProMeta();
        seg._runningHash = runningHash;
        seg.status = "排队中";
        seg.stageLabel = `席位 [${seatLabel}] 今日免费额度已用完，切换下一席位...`;
        this.queue.unshift(seg);
        requeued = true;
        return;
      }

      const imgFiles = [];
      for (let i = 0; i < (seg.images || []).length; i++) {
        const relImg = seg.images[i];
        const imgPath = path.isAbsolute(relImg) && fs.existsSync(relImg)
          ? relImg
          : resolveAssetFile(this.imageDir, relImg);
        if (!imgPath || !fs.existsSync(imgPath)) {
          throw new Error(`找不到参考图（第 ${i + 1} 张）：${relImg}`);
        }
        imgFiles.push(imgPath);
      }
      if (imgFiles.length > 0) {
        this.log(
          `🖼️ [图序对账] 段 #${seg.name} (RH-Enhanced): ${imgFiles
            .map((fp, idx) => `<Picture ${idx + 1}>→refImage${idx + 1}(${path.basename(fp)})`)
            .join(" | ")}`
        );
      }
      const audioFull = seg.audio
        ? (path.isAbsolute(seg.audio) && fs.existsSync(seg.audio) ? seg.audio : resolveAssetFile(this.imageDir, seg.audio) || "")
        : "";
      if (this.outputDir) fs.mkdirSync(this.outputDir, { recursive: true });
      const nextName = this.nextOutputFileName(seg.name);
      const outPath = path.join(this.outputDir, nextName);

      const res = await rhEnhancedEngine.runRhEnhancedVideo({
        rhToken: check.token,
        baseUrl,
        prompt: seg.prompt || "",
        images: imgFiles,
        audioPath: audioFull && fs.existsSync(audioFull) ? audioFull : "",
        duration: Number(seg.duration || 8),
        aspectRatio: c.aspectValue || "9:16 (Portrait Widescreen)",
        outPath,
        signal: job.abortCtrl.signal,
        preferFreeOnly: Boolean(acc.noBalance),
        onTaskCreated: (info) => Object.assign(job, info, { coinsBefore: cVal, enhancedOutputDir: this.outputDir }),
        onProgress: (pct, label) => {
          if (job.aborted) return;
          seg.status = pct < 26 ? "上传图片" : pct >= 95 ? "下载中" : "生成中";
          seg.progressNum = pct;
          seg.progress = `${pct}%`;
          seg.stageLabel = `[${seatLabel}] ${label}`;
          this.emitState();
        },
      });

      if (res.isFree) {
        acc.freeVideoRemaining = Math.max(0, Number(acc.freeVideoRemaining ?? 1) - 1);
        acc.freeVideoDate = todayKey;
        this.saveProMeta();
      }

      this.addFp(seg.name, runningHash);
      seg.status = "已完成";
      seg.progressNum = 100;
      seg.progress = "100%";
      seg.stageLabel = "已完成";
      seg.channel = "rh_enhanced";
      seg.account = seatLabel;
      seg.taskCostTime = res.costSec || Math.max(1, Math.round((Date.now() - (job.startMs || Date.now())) / 1000));
      seg.consumeCoins = res.isFree ? 0 : Number(seg.consumeCoins || 0);
      this.onSegmentRegenerated(seg, nextName);
      this.saveCoinRecord(
        seg.name,
        {
          consumeCoins: seg.consumeCoins,
          taskCostTime: seg.taskCostTime,
          taskId: res.taskId || "",
          channel: "rh_enhanced",
          account: seatLabel,
          workflow: "RH-Enhanced",
          steps: 0,
        },
        nextName
      );
      seg.versions = this.getVersions(seg.name);
      const tag = res.isFree ? "🎁每日免费福利 0消耗" : `耗时 ${seg.taskCostTime}s`;
      this.log(`✓ [RH-Enhanced] 段 #${seg.name} 完成 -> ${nextName} ([${seatLabel}] · ${tag})`);
      this.emitToast(`✨ RH-Enhanced 段 #${seg.name} 已完成！(${tag})`, "success");
    } catch (err) {
      const msg = String((err && err.message) || err || "未知错误");
      if (job.aborted || /USER_STOPPED|AbortError/i.test(msg)) {
        seg.status = "已停止";
        seg.progress = "";
        seg.progressNum = 0;
        seg.stageLabel = "已手动停止";
        if (job.taskId) {
          this._settleStoppedRhEnhanced(job, seatLabel).catch((err) =>
            this.log(`⚠️ [RH-Enhanced] 段 #${seg.name} 停止后没能补收成片：${(err && err.message) || err}`)
          );
        }
        return;
      }
      if (/RH_ENHANCED_NO_QUOTA:/i.test(msg)) {
        acc.freeVideoRemaining = 0;
        acc.freeVideoDate = todayKey;
        acc.coolUntil = Math.floor(Date.now() / 1000) + 180;
        this.saveProMeta();
        const retries = Number(seg._enhRetries || 0);
        if (retries < 6) {
          seg._enhRetries = retries + 1;
          seg._runningHash = runningHash;
          seg.status = "排队中";
          seg.stageLabel = `席位 [${seatLabel}] 额度不足，切换下一席位 (${seg._enhRetries}/6)...`;
          this.queue.unshift(seg);
          requeued = true;
          return;
        }
      }
      seg.status = "失败";
      seg.progress = "";
      seg.progressNum = 0;
      seg.stageLabel = msg.replace(/^RH_ENHANCED_NO_QUOTA:/, "");
      seg.note = seg.stageLabel;
      seg._isErrorNote = true;
      this.log(`✕ [RH-Enhanced] 段 #${seg.name} 失败：${seg.stageLabel}`);
    } finally {
      if (!requeued) {
        seg._enhRetries = 0;
      }
      this._releaseJobSlot(job);
      this.emitState();
    }
  }

  // 停止时云端已经接单：先请云端停；停不掉就说明钱照扣，把成片在后台收回来，不占用这段的状态
  async _settleStoppedRhEnhanced(job, seatLabel) {
    const { seg, taskId } = job;
    const { stopped } = await rhEnhancedEngine.stopRhEnhancedTask(job);
    if (stopped) {
      this.log(`🛑 [RH-Enhanced] 段 #${seg.name} 云端也停了（任务编号 ${taskId}）`);
      return;
    }
    const tip = `RH-Enhanced 段 #${seg.name} 云端停不掉，会照常扣费；片子出来后自动收下，不用重跑`;
    if (seg.status === "已停止") seg.stageLabel = "已手动停止（云端停不掉，成片出来会自动收下）";
    this.log(`⚠️ ${tip}（任务编号 ${taskId}）`);
    this.emitToast(tip, "warning");
    this.emitState();

    const tmpPath = path.join(job.enhancedOutputDir, `.stopped_${taskId}.part`);
    const res = await rhEnhancedEngine.collectRhEnhancedVideo({ ...job, signal: undefined, onProgress: undefined, outPath: tmpPath });
    // 这段可能已经重跑出新的一版，或者正在重跑：等它结束再排版本号，免得互相覆盖
    while (this.jobs.some((j) => j !== job && j.seg && j.seg.name === seg.name)) await new Promise((r) => setTimeout(r, 3000));
    const ctx = this._segCtx(seg);
    const eng = ctx ? this._ctxEngine(ctx) : this;
    const sameDrama = path.resolve(eng.outputDir || "") === path.resolve(job.enhancedOutputDir);
    const name = sameDrama ? eng.nextOutputFileName(seg.name) : `${seg.name}-${Date.now()}.mp4`;
    await fsp.rename(tmpPath, path.join(job.enhancedOutputDir, name));
    if (sameDrama) {
      let coins = 0;
      if (!job.isFree) {
        const after = await this.fetchLiveRhSeatUserInfo(this.getChromeUserDataDir(), job.acc.profileDir).catch(() => null);
        const left = after ? parseFloat(after.rhCoins) : NaN;
        if (job.coinsBefore >= left) coins = Math.round(job.coinsBefore - left);
      }
      eng.saveCoinRecord(
        seg.name,
        { consumeCoins: coins, taskCostTime: res.costSec, taskId, channel: "rh_enhanced", account: seatLabel, workflow: "RH-Enhanced", steps: 0 },
        name
      );
      seg.versions = eng.getVersions(seg.name);
      if (seg.status === "已停止") {
        seg.status = "已完成";
        seg.progressNum = 100;
        seg.progress = "100%";
        seg.stageLabel = "已停止，但云端跑完了，成片已收下";
      }
    }
    this.log(`✓ [RH-Enhanced] 段 #${seg.name} 停止后补收成片 -> ${name}`);
    this.emitToast(`段 #${seg.name} 停止后的成片已收下：${name}`, "success");
    this.emitState();
  }

  async startWebSeatRealJob(job) {
    const { seg, acc } = job;
    const runningHash = seg.hash || seg._runningHash;
    seg._runningHash = runningHash;
    let c = this.getConfigForSegment(seg) || this.getCurrentConfig();
    // 网页号通道直接提交完整 wfObj，下方已原生动态挂载 #48 LoadAudio -> #265 ref_audios.ref_audio_0，
    // 严禁再将 2112081804660781057 强切为 2100630790853222402（后者在 RH 网页端对 30 币账号会报 code=414 余额不足）
    const rawBase = String(c.baseUrl || "https://www.runninghub.ai").replace(/\/+$/, "");
    const baseUrl = /runninghub\.(ai|cn)/i.test(rawBase) ? rawBase : "https://www.runninghub.ai";
    job.baseUrl = baseUrl;
    const seatLabel = acc.note || acc.name || acc.profileDir;
    let requeued = false;
    try {
      if (job.aborted) throw new Error("USER_STOPPED");
      this._assertSegmentWorkflowExists(seg);
      seg.channel = "web";
      seg.account = seatLabel;
      seg.status = "上传图片";
      seg.progressNum = 12;
      seg.progress = "12%";
      seg.stageLabel = `🌐 网页号 [${seatLabel}] 上传参考图...`;
      this.emitState();

      if (!c.workflowId) {
        throw new Error(`未配置工作流 [${c.name}] 的 RunningHub Workflow ID`);
      }

      const userDataDir = this.getChromeUserDataDir();
      const check = await this.fetchLiveRhSeatUserInfo(userDataDir, acc.profileDir, { forceRefresh: true });
      if (job.aborted) throw new Error("USER_STOPPED");
      if (check.connStatus !== "connected" || !check.token) {
        const missingTokenOnly = check.connStatus === "connected" && !check.token;
        acc.connStatus = check.connStatus && check.connStatus !== "connected" ? check.connStatus : missingTokenOnly ? "cached" : "expired";
        acc.coolUntil = Math.floor(Date.now() / 1000) + 120;
        if (missingTokenOnly) {
          acc.tokenExpireText = "未提取到登录令牌，请关闭 Chrome 后刷新或重登";
        }
        this.saveProMeta();
        seg._runningHash = runningHash;
        seg.status = "排队中";
        seg.stageLabel = missingTokenOnly ? "网页号未提取到令牌，切换下一网页号..." : "网页号登录失效，切换下一网页号...";
        this.queue.unshift(seg);
        requeued = true;
        this.log(
          missingTokenOnly
            ? `⚠️ 网页账号 [${seatLabel}] 未提取到有效登录令牌（已冷却 120s 并标记待核验），自动换号重试段 #${seg.name}`
            : `⚠️ 网页账号 [${seatLabel}] 登录凭证已失效 (${acc.connStatus}，已冷却 120s)，自动换号重试段 #${seg.name}`
        );
        return;
      }

      const rhToken = check.token;
      const rhId = check.rhId || (check.candidateTokens[0] && check.candidateTokens[0].sub) || "";
      const coinsBefore = parseFloat(check.rhCoins || acc.coins || "0");
      if (!isNaN(coinsBefore)) {
        acc.coins = String(coinsBefore);
        if (coinsBefore < 25) {
          acc.noBalance = true;
          seg._runningHash = runningHash;
          seg.status = "排队中";
          seg.stageLabel = "网页号算力不足(<25币)，切换可用账号...";
          this.queue.unshift(seg);
          requeued = true;
          this.log(`⚠️ 网页账号 [${seatLabel}] 余额仅 ${coinsBefore} 币 (<25)，自动切换下一账号或通道重试段 #${seg.name}`);
          return;
        }
      }

      const authHeaders = {
        Authorization: `Bearer ${rhToken}`,
        "Content-Type": "application/json",
        Origin: "https://www.runninghub.ai",
        Referer: "https://www.runninghub.ai/zh-tw",
      };
      job.authHeaders = authHeaders;

      const authRes = await fetch(`${baseUrl}/api/instance/access/auth`, {
        method: "POST",
        headers: authHeaders,
        body: "{}",
        signal: this._jobSignal(job, 15000),
      }).then((r) => r.json()).catch(() => null);
      if (job.aborted) throw new Error("USER_STOPPED");
      const comfyAuth = authRes?.data?.accessKey || "";
      if (!comfyAuth) {
        throw new Error(`网页账号 [${seatLabel}] 获取 Comfy 上传授权失败`);
      }

      const anyKey =
        check.seatApiKey ||
        (this.accounts.find((a) => a.key && !a.key.startsWith("demoKey")) || this.accounts[0])?.key ||
        "";
      if (!c.nodeImages || !c.nodePrompt || !c.nodeDuration || (seg.audio && !c.nodeAudio)) {
        await this.detectNodes(c, anyKey);
      }

      const wfTemplateStr = await this.getWorkflowPromptTemplate(c, anyKey);
      this.ensureConfigNodesMatchTemplate(c, wfTemplateStr);
      const wfObj = JSON.parse(wfTemplateStr);

      const uploadViaWebComfy = async (fileBuf, fileName, mimeType = "image/png") => {
        if (job.aborted) throw new Error("USER_STOPPED");
        const form = new FormData();
        form.append("image", new Blob([fileBuf], { type: mimeType }), fileName);
        const upUrl = `${baseUrl}/upload/image?Rh-Comfy-Auth=${encodeURIComponent(comfyAuth)}&Rh-Identify=${encodeURIComponent(rhId)}`;
        const upResp = await fetch(upUrl, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${rhToken}`,
            "Rh-Comfy-Auth": comfyAuth,
            "Rh-Identify": rhId,
          },
          body: form,
          signal: this._jobSignal(job, 60000),
        });
        const upJson = await upResp.json();
        const rawName = String(upJson?.name || upJson?.data?.fileName || "");
        const subDir = String(upJson?.subfolder || upJson?.data?.subfolder || "").replace(/^\/+|\/+$/g, "");
        const remoteFn = rawName ? (subDir && !rawName.includes("/") ? `${subDir}/${rawName}` : rawName) : "";
        if (!remoteFn) {
          throw new Error(`网页账号上传素材失败：${JSON.stringify(upJson).slice(0, 120)}`);
        }
        return remoteFn;
      };

      const uploadedFiles = [];
      for (let i = 0; i < seg.images.length; i++) {
        const relImg = seg.images[i];
        const imgPath = resolveAssetFile(this.imageDir, relImg);
        if (!imgPath || !fs.existsSync(imgPath)) {
          throw new Error(`找不到参考图：${relImg}`);
        }
        const imgStat = fs.statSync(imgPath);
        const ck = `WEB|${baseUrl}|${rhId}|${acc.profileDir}|${imgPath}|${imgStat.size}_${Math.round(imgStat.mtimeMs)}`;
        if (this.upCache.has(ck)) {
          uploadedFiles.push(this.upCache.get(ck));
          continue;
        }
        const fileBuf = await fsp.readFile(imgPath);
        const ext = (path.extname(imgPath) || ".png").toLowerCase();
        const imgMime = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : ext === ".webp" ? "image/webp" : "image/png";
        const remoteFn = await uploadViaWebComfy(fileBuf, `ref_${Date.now()}_${i}${ext}`, imgMime);
        this.upCache.set(ck, remoteFn);
        uploadedFiles.push(remoteFn);
      }

      let uploadedAudioFn = "";
      if (seg.audio) {
        seg.status = "上传音频";
        seg.progressNum = 18;
        seg.progress = "18%";
        seg.stageLabel = `🌐 网页号 [${seatLabel}] 上传音频...`;
        this.emitState();

        const audioPath = await this.resolveSegmentAudioPath(seg.name, seg.audio);
        const audioStat = await fsp.stat(audioPath);
        const ack = `WEB|${acc.profileDir}|AUDIO|${audioPath}|${audioStat.size}_${Math.round(audioStat.mtimeMs)}`;
        if (this.upCache.has(ack)) {
          uploadedAudioFn = this.upCache.get(ack);
        } else {
          const audioBuf = await fsp.readFile(audioPath);
          const aExt = path.extname(audioPath) || ".wav";
          uploadedAudioFn = await uploadViaWebComfy(audioBuf, `audio_${Date.now()}${aExt}`, "audio/wav");
          this.upCache.set(ack, uploadedAudioFn);
        }
      }

      seg.status = "提交中";
      seg.progressNum = 24;
      seg.progress = "24%";
      seg.stageLabel = `🌐 网页号 [${seatLabel}] 提交云端任务...`;
      this.emitState();

      // 参数拼装与画质覆盖统一走 rh_workflow_driver（批量 API / 批量网页号 / 自由创作台共用一份）
      const { nodeInfoList, imgBindSummary: webImgBindSummary } = rhWorkflowDriver.buildRhNodeInfoList({
        c,
        uploadedFiles,
        imageLabels: uploadedFiles.map((fn, i) => path.basename(seg.images[i] || fn)),
        uploadedAudioFn,
        prompt: seg.prompt,
        duration: seg.duration,
        aspectValue: String(c.aspectValue || ""),
        strict: true,
      });
      if (webImgBindSummary.length > 0) {
        this.log(`🖼️ [图序对账] 段 #${seg.name} (RH网页号): ${webImgBindSummary.join(" | ")}`);
      }

      const qParams = this.resolveSegmentQualityParams(seg, c);
      const usedSteps = Math.max(1, Math.round(Number(qParams.steps || seg.steps || c.steps || 8)));
      if (qParams.isAuto) {
        seg.autoTier = qParams.tier;
        seg.autoTierLabel = qParams.label;
        seg.autoTierReason = qParams.reason;
        this.log(
          `🤖 [智能自动档] 段 #${seg.name} (${seg.duration || 10}s) 选用【${qParams.label} · ${qParams.megapixels}MP/${qParams.steps}步${qParams.transitionStep !== "" ? `/第${qParams.transitionStep}步切高分` : ""}】— 判据：${qParams.reason}`
        );
      }
      if (c.nodeSampler && String(c.workflowId) === "2112081804660781057" && String(c.nodeSampler) === "267") {
        c.nodeSampler = "397";
      }
      const isSelfLift397 = String(c.workflowId) === "2112081804660781057" && String(c.nodeSampler) === "397";
      rhWorkflowDriver.applyRhQualityOverrides(nodeInfoList, {
        c,
        q: qParams,
        seg,
        isSelfLift397,
        samplerSupportsUpscaleBlend: Boolean(
          !isSelfLift397 || (wfObj && wfObj[c.nodeSampler] && wfObj[c.nodeSampler].inputs && "upscale_blend" in wfObj[c.nodeSampler].inputs)
        ),
      });
      rhWorkflowDriver.applyNodeInfoListToWorkflow(wfObj, nodeInfoList);

      // 网页号工作流 JSON 清洗（去空图槽、挂音频、终极篇固定参数）与自由创作台共用 rh_workflow_driver 同一份实现
      rhWorkflowDriver.sanitizeAndInjectRhWebWorkflow(wfObj, {
        workflowId: c.workflowId,
        shift: rhWorkflowDriver.resolveEffectiveShift(seg, c),
        uploadedAudioFn,
      });

      if (job.aborted) throw new Error("USER_STOPPED");
      const createJson = await rhWorkflowDriver.createRhWebTask({
        baseUrl,
        authHeaders,
        workflowId: String(c.workflowId),
        wfObj,
        instanceType: (seg && seg.instanceType) || "default",
        usePersonalQueue: false,
        signal: this._jobSignal(job, 45000),
      });
      if (job.aborted) throw new Error("USER_STOPPED");
      const taskData = createJson?.data || createJson;
      const taskId = String(taskData?.taskId || "");
      if (!createJson || createJson.code !== 0 || !taskId) {
        const code = createJson?.code;
        const msg = String(createJson?.msg || code || "");
        if (rhWorkflowDriver.isRhStaleUploadError(msg) && !seg._retriedUpload) {
          seg._retriedUpload = true;
          this.upCache.clear();
          seg._runningHash = runningHash;
          seg.status = "排队中";
          seg.stageLabel = "云端图片缓存失效，重新上传参考图...";
          this.queue.unshift(seg);
          requeued = true;
          this.log(`♻️ 网页账号 [${seatLabel}] 检测到图片缓存失效，已清空上传缓存并重试段 #${seg.name}`);
          return;
        }
        if (rhWorkflowDriver.isRhBalanceError(msg, code)) {
          acc.noBalance = true;
          seg._runningHash = runningHash;
          seg.status = "排队中";
          seg.stageLabel = "网页号算力不足，切换可用账号或通道...";
          this.queue.unshift(seg);
          requeued = true;
          this.log(`⚠️ 网页账号 [${seatLabel}] 算力/余额不足 (${acc.coins}币, code=${code}, msg=${msg})，自动切换下一个可用账号或通道重试段 #${seg.name}`);
          return;
        }
        if (code === 423 || code === 424 || code === 421 || code === 415 || /queue|concurrent|忙|排队/i.test(msg)) {
          acc.coolUntil = Date.now() / 1000 + 45;
          seg._runningHash = runningHash;
          seg.status = "排队中";
          seg.stageLabel = "网页号队列满，切换下一网页号...";
          this.queue.unshift(seg);
          requeued = true;
          this.log(`⚠️ 网页账号 [${seatLabel}] 并发已满 (code=${code})，冷却 45s 并换号重试段 #${seg.name}`);
          return;
        }
        throw new Error(`网页账号 [${seatLabel}] 创建任务失败：${msg}`);
      }

      job.taskId = taskId;
      this.log(`🌐 段 #${seg.name} 已通过【网页账号: ${seatLabel}】提交云端 (TaskID: ${taskId})`);

      const pollSec = Math.max(5, Number(c.pollSeconds || 20));
      const timeoutMs = Math.max(10, Number(c.timeoutMin || 45)) * 60 * 1000;
      const startPoll = Date.now();
      let netErrCount = 0;
      let completedSuccess = false;

      while (Date.now() - startPoll < timeoutMs) {
        await this._abortableSleep(pollSec * 1000, job);
        if (job.aborted) throw new Error("USER_STOPPED");
        const elapsedSec = Math.round((Date.now() - startPoll) / 1000);
        const pct = Math.min(94, Math.max(28, Math.round(28 + 66 * (1 - Math.exp(-elapsedSec / 185)))));
        seg.status = "生成中";
        seg.progressNum = pct;
        seg.progress = `${pct}%`;
        seg.elapsedSec = elapsedSec;
        seg.stageLabel = `🌐 网页号 [${seatLabel}] 渲染中 (${Math.floor(elapsedSec / 60)}分${String(elapsedSec % 60).padStart(2, "0")}秒)`;
        this.emitState();

        try {
          const stResp = await fetch(`${baseUrl}/task/list`, {
            method: "POST",
            headers: authHeaders,
            body: JSON.stringify({ current: 1, size: 15 }),
            signal: this._jobSignal(job, 20000),
          });
          if (!stResp.ok) {
            if (stResp.status === 401 || stResp.status === 403) {
              acc.connStatus = "expired";
              this.saveProMeta();
              throw new Error(`云端生成失败 (网页号登录已失效 HTTP ${stResp.status})`);
            }
            throw new Error(`网页状态轮询 HTTP ${stResp.status}`);
          }
          const stJson = await stResp.json();
          if (stJson && stJson.code !== undefined && stJson.code !== 0) {
            if (stJson.code === 401 || stJson.code === 403 || stJson.code === 412 || /token|登录|auth|expired/i.test(String(stJson.msg || ""))) {
              acc.connStatus = "expired";
              this.saveProMeta();
              throw new Error(`云端生成失败 (网页号 Token 已失效 code=${stJson.code})`);
            }
            throw new Error(`网页状态轮询异常 code=${stJson.code} ${stJson.msg || ""}`);
          }
          netErrCount = 0;
          const records = Array.isArray(stJson?.data?.records) ? stJson.data.records : [];
          const matched = records.find((r) => String(r.taskId) === taskId);
          const taskStatus = String(matched?.taskStatus || "").toUpperCase();
          if (taskStatus === "SUCCESS") {
            completedSuccess = true;
            break;
          }
          if (taskStatus === "FAILED" || taskStatus === "ERROR") {
            throw new Error(`云端生成失败 (${matched?.taskResultDesc || taskStatus})`);
          }
        } catch (pollErr) {
          if (job.aborted || /USER_STOPPED/.test(String(pollErr && pollErr.message))) throw new Error("USER_STOPPED");
          if (/云端生成失败/.test(pollErr.message)) throw pollErr;
          netErrCount++;
          if (netErrCount > 6) throw pollErr;
        }
      }

      if (job.aborted) throw new Error("USER_STOPPED");
      if (!completedSuccess) {
        throw new Error(`云端渲染超时 (${Math.round(timeoutMs / 60000)}分钟)`);
      }
      seg.status = "下载中";
      seg.progressNum = 97;
      seg.progress = "97%";
      seg.stageLabel = `🌐 网页号 [${seatLabel}] 拉取高清视频...`;
      this.emitState();

      let videoItem = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        if (job.aborted) throw new Error("USER_STOPPED");
        const outResp = await fetch(`${baseUrl}/api/output/v2/history`, {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ current: 1, size: 20 }),
          signal: this._jobSignal(job, 30000),
        });
        const outJson = await outResp.json();
        const items = Array.isArray(outJson?.data) ? outJson.data : [];
        videoItem =
          items.find((x) => String(x.taskId) === taskId && /\.(mp4|mov|webm)/i.test(x.fileUrl || "")) ||
          items.find((x) => String(x.taskId) === taskId);
        if (videoItem && videoItem.fileUrl) break;
        await this._abortableSleep(2500, job);
      }
      if (!videoItem || !videoItem.fileUrl) {
        throw new Error("未找到网页账号云端输出视频 URL");
      }

      fs.mkdirSync(this.outputDir, { recursive: true });
      const existingVers = this.getVersions(seg.name);
      const nextName =
        existingVers.length === 0
          ? `${seg.name}.mp4`
          : `${seg.name}-${Math.max(...existingVers.map((v) => v.n)) + 1}.mp4`;
      const outPath = path.join(this.outputDir, nextName);
      const partPath = `${outPath}.part`;

      const dlResp = await fetch(videoItem.fileUrl, { signal: this._jobSignal(job, 180000) });
      if (!dlResp.ok) {
        throw new Error(`下载输出视频失败 (HTTP ${dlResp.status})`);
      }
      const arrayBuf = await dlResp.arrayBuffer();
      if (job.aborted) throw new Error("USER_STOPPED");
      if (!arrayBuf || arrayBuf.byteLength < 4096) {
        throw new Error(`下载的视频文件异常过小 (${arrayBuf ? arrayBuf.byteLength : 0}B)，已拦截损坏文件落盘`);
      }
      await fsp.writeFile(partPath, Buffer.from(arrayBuf));
      await fsp.rename(partPath, outPath);

      // 查询跑完后的网页号最新余额，精准计算本条消耗 RH 币数
      const afterCheck = await this.fetchLiveRhSeatUserInfo(userDataDir, acc.profileDir).catch(() => null);
      const coinsAfter = afterCheck && afterCheck.rhCoins !== "" ? parseFloat(afterCheck.rhCoins) : NaN;
      let consumed = Number(videoItem.consumeCoins || 0);
      if (!consumed && !isNaN(coinsBefore) && !isNaN(coinsAfter) && coinsBefore >= coinsAfter) {
        consumed = Math.round(coinsBefore - coinsAfter);
      }
      if (!isNaN(coinsAfter)) {
        acc.coins = String(coinsAfter);
        acc.noBalance = coinsAfter <= 0;
      }
      const todayKey = this.getTodayDateKey();
      if (acc.spentDate !== todayKey) {
        acc.spentDate = todayKey;
        acc.todaySpent = 0;
      }
      if (consumed > 0) {
        acc.todaySpent = (acc.todaySpent || 0) + consumed;
      }
      this.saveProMeta();

      this.removeInflightTask(seg.name);
      this.addFp(seg.name, runningHash);
      seg._retriedUpload = false;
      seg._invalidKeyRetries = 0;
      seg.status = "已完成";
      seg.progressNum = 100;
      seg.progress = "100%";
      seg.stageLabel = "已完成";
      this.onSegmentRegenerated(seg, nextName);
      seg.channel = "web";
      seg.account = seatLabel;
      const webCostSec =
        Number(videoItem.taskCostTime || 0) ||
        Math.max(1, Math.round((Date.now() - (job.startMs || Date.now())) / 1000));
      seg.taskCostTime = webCostSec;
      seg.consumeCoins = consumed > 0 ? consumed : Math.round(webCostSec * 0.7333);
      this.saveCoinRecord(
        seg.name,
        {
          consumeCoins: seg.consumeCoins,
          taskCostTime: seg.taskCostTime,
          taskId,
          channel: "web",
          account: seatLabel,
          workflow: c.name || "",
          steps: usedSteps,
        },
        nextName
      );

      const coinNote = ` (🌐网页 [${seatLabel}] · 耗时 ${seg.taskCostTime || "--"}s · 消耗 ${seg.consumeCoins || "--"} RH币)`;
      seg._autoRetries = 0;
      this.log(`✓ 段 #${seg.name} 下载完成 -> ${nextName}${coinNote}`);
      seg.versions = this.getVersions(seg.name);
      this.emitToast(`段 #${seg.name} 网页号生成完成！${coinNote}`, "success");

      // 如果开启了每日自动领福利，且该坐席今日（含跨零点后）尚未领取 30 积分，自动后台直连福利中心领取
      if (this.proMeta.autoClaimDailyBonus !== false && acc.bonusClaimedDate !== todayKey) {
        this.claimWebSeatDailyBonus({ profileDir: acc.profileDir }).catch((_swallowErr) => typeof __swallow === "function" && __swallow("main.cjs:startWebSeatRealJob", _swallowErr));
      }
    } catch (err) {
      if (job.aborted || /USER_STOPPED/.test(String(err && err.message))) {
        this.removeInflightTask(seg.name);
        seg.status = "已停止";
        seg.progress = "";
        seg.progressNum = 0;
        seg.stageLabel = "已手动停止";
        return;
      }
      const webErrMsg = String((err && err.message) || err);
      if (job.taskId) this._cancelCloudTask(job, { reason: webErrMsg });
      if (
        !requeued &&
        rhWorkflowDriver.isRhBalanceError(webErrMsg)
      ) {
        this.removeInflightTask(seg.name);
        acc.noBalance = true;
        seg._runningHash = runningHash;
        seg.status = "排队中";
        seg.stageLabel = "网页号算力不足，切换可用账号或通道...";
        this.queue.unshift(seg);
        requeued = true;
        this.log(`⚠️ 网页账号 [${seatLabel}] 运行返回算力/余额不足 (${webErrMsg})，自动标记缺币并换号/回退其它通道重试段 #${seg.name}`);
        return;
      }
      if (!requeued && this._maybeAutoRetry(seg, c, webErrMsg, runningHash)) {
        this.removeInflightTask(seg.name);
        requeued = true;
      }
      if (!requeued) {
        this.removeInflightTask(seg.name);
        seg.status = "失败";
        seg.progressNum = 100;
        seg.stageLabel = "生成失败";
        seg.note = webErrMsg;
        seg._isErrorNote = true;
        this.log(`✕ 段 #${seg.name} (网页号 ${seatLabel}) 失败：${seg.note}`);
        this.emitToast(`段 #${seg.name} 失败：${seg.note}`, "error");
      }
    } finally {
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

module.exports = { attachRhRunnerMethods };
