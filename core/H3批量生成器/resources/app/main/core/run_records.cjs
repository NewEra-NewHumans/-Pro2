"use strict";

/**
 * 成片版本与花费记账模块（从 main.cjs 的 H3StudioRunnerEngine 拆出，行为不变）
 *
 * 负责：成片文件名与历史版本列表、已跑指纹、每段花费账本的读写与从运行日志补账。
 * 这里只记录平台返回的真实花费，不包含任何单价；Flow 点数由主程序注入的 calcFlowCreditCost 计算。
 */

const fs = require("node:fs");
const path = require("node:path");
const { swallow: __swallow } = require("./swallow.cjs");
const projectStateMod = require("../project_state.cjs");
const analyticsLedgerMod = require("../analytics_ledger.cjs");

function attachRunRecordMethods(proto, {
  DEFAULT_WORKSPACE_PATHS,
  WORKFLOW_ROOT_DIR,
  calcFlowCreditCost,
}) {
  class _Mixin {
  nextOutputFileName(segName) {
    const existingVers = this.getVersions(segName);
    return existingVers.length === 0
      ? `${segName}.mp4`
      : `${segName}-${Math.max(...existingVers.map((v) => v.n)) + 1}.mp4`;
  }

  getVersions(segName) {
    const outList = [];
    const seenFiles = new Set();
    const esc = segName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rExact = new RegExp(`^${esc}\\.mp4$`, "i");
    const rNum = new RegExp(`^${esc}-(\\d+)\\.mp4$`, "i");

    const rawDirs = [this.outputDir, ...(this.candidateOutputDirs || [])].filter(Boolean);
    const searchDirs = [];
    const seenDirs = new Set();
    for (const d of rawDirs) {
      try {
        const norm = path.resolve(d).toLowerCase();
        if (!seenDirs.has(norm)) {
          seenDirs.add(norm);
          searchDirs.push(d);
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("run_records.cjs:getVersions", _swallowErr); }
    }

    for (const dirPath of searchDirs) {
      if (!dirPath || !fs.existsSync(dirPath)) continue;
      try {
        const files = fs.readdirSync(dirPath);
        for (const f of files) {
          if (!f.toLowerCase().endsWith(".mp4")) continue;
          const fKey = f.toLowerCase();
          if (seenFiles.has(fKey)) continue;
          const full = path.join(dirPath, f);
          const st = fs.statSync(full);
          if (rExact.test(f)) {
            seenFiles.add(fKey);
            outList.push({ n: 0, file: f, path: full, mtime: st.mtimeMs, size: st.size });
          } else {
            const m = f.match(rNum);
            if (m) {
              seenFiles.add(fKey);
              outList.push({
                n: parseInt(m[1], 10),
                file: f,
                path: full,
                mtime: st.mtimeMs,
                size: st.size,
              });
            }
          }
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("run_records.cjs:getVersions", _swallowErr); }
    }
    outList.sort((a, b) => a.n - b.n);
    const verMeta = this.parseVersionMetaFromLogs();
    const coinLedger = this.readCoinLedger();
    const segRec = coinLedger[segName] || null;
    if (!coinLedger.__byFile || typeof coinLedger.__byFile !== "object") {
      coinLedger.__byFile = {};
    }
    let ledgerChanged = false;

    const calcColabMetrics = (accOrWf, costSec, fileBytes) => {
      const tag = String(accOrWf || "ColabG4");
      let ratePerHour = 6.71;
      let rateLabel = "G4 (6.71 CU/h)";
      if (/a100/i.test(tag)) {
        ratePerHour = 11.77;
        rateLabel = "A100 (11.77 CU/h)";
      } else if (/l4/i.test(tag)) {
        ratePerHour = 4.82;
        rateLabel = "L4 (4.82 CU/h)";
      } else if (/t4/i.test(tag)) {
        ratePerHour = 1.78;
        rateLabel = "T4 (1.78 CU/h)";
      }
      const effSec =
        costSec > 0
          ? costSec
          : Math.max(60, Math.min(360, Math.round((Number(fileBytes) || 10485760) / 84000)));
      const cu = Math.max(0.01, Number(((effSec * ratePerHour) / 3600).toFixed(2)));
      return { taskCostTime: effSec, colabCu: cu, colabRateLabel: rateLabel };
    };

    for (let i = 0; i < outList.length; i++) {
      const v = outList[i];
      const fk = v.file.toLowerCase();
      const logEntry = verMeta[fk] || null;
      const fileEntry = (coinLedger.__byFile && coinLedger.__byFile[fk]) || null;
      const fm = fileEntry || logEntry
        ? {
            ...(logEntry || {}),
            ...(fileEntry || {}),
            consumeCoins: Number((fileEntry && fileEntry.consumeCoins) || (logEntry && logEntry.consumeCoins) || 0),
            taskCostTime: Number((fileEntry && fileEntry.taskCostTime) || (logEntry && logEntry.taskCostTime) || 0),
            channel: (fileEntry && fileEntry.channel) || (logEntry && logEntry.channel) || "",
            account: (fileEntry && fileEntry.account) || (logEntry && logEntry.account) || "",
            workflow: (fileEntry && fileEntry.workflow) || (logEntry && logEntry.workflow) || "",
            taskId: (fileEntry && fileEntry.taskId) || (logEntry && logEntry.taskId) || "",
            steps: Number((fileEntry && fileEntry.steps) || (logEntry && logEntry.steps) || (outList.length === 1 && segRec && segRec.steps) || 0) || "",
          }
        : null;

      if (fm) {
        v.channel = fm.channel || "api";
        v.account = fm.account || "";
        v.workflow = fm.workflow || "";
        v.consumeCoins = Number(fm.consumeCoins || 0);
        v.taskCostTime = Number(fm.taskCostTime || 0);
        v.taskId = fm.taskId || "";
        v.flowPoints = Number(fm.flowPoints || 0);
        v.flowModelId = fm.flowModelId || "";
        v.flowDuration = Number(fm.flowDuration || 0);
        v.flowResolution = fm.flowResolution || "";
        v.steps = fm.steps || "";
      } else if (outList.length === 1 && segRec) {
        v.channel = segRec.channel || "api";
        v.account = segRec.account || "";
        v.workflow = segRec.workflow || "";
        v.consumeCoins = Number(segRec.consumeCoins || 0);
        v.taskCostTime = Number(segRec.taskCostTime || 0);
        v.taskId = segRec.taskId || "";
        v.flowPoints = Number(segRec.flowPoints || 0);
        v.flowModelId = segRec.flowModelId || "";
        v.flowDuration = Number(segRec.flowDuration || 0);
        v.flowResolution = segRec.flowResolution || "";
        v.steps = segRec.steps || "";
      } else {
        // [26.11.07.2] 日志和账本里都查不到这一版的记录时，不再按“第 3 版以后 + 11-06 之后”猜成 Colab
        //（用 RH API 跑出来的新版本会被误标成 Colab）；通道记为未知，界面按 RH 默认显示
        v.channel = "";
        v.account = "";
        v.workflow = "";
        v.consumeCoins = 0;
        v.taskCostTime = 0;
        v.taskId = "";
        v.flowPoints = 0;
        v.flowModelId = "";
        v.flowDuration = 0;
        v.flowResolution = "";
        v.steps = "";
      }

      if (v.channel === "colab") {
        const cm = calcColabMetrics(v.workflow || v.account, v.taskCostTime, v.size);
        v.taskCostTime = cm.taskCostTime;
        v.colabCu = cm.colabCu;
        v.colabRateLabel = cm.colabRateLabel;
        v.consumeCoins = 0;
        v.flowPoints = 0;
      } else if (v.channel === "flow") {
        v.colabCu = 0;
        v.colabRateLabel = "";
        v.consumeCoins = 0;
        const rec = fm || (outList.length === 1 ? segRec : null) || {};
        const segDur = ((this.segments || []).find((x) => x.name === segName) || {}).duration;
        if (v.flowModelId || v.flowDuration || v.flowResolution || /omni|veo/i.test(String(v.workflow || ""))) {
          v.flowPoints = calcFlowCreditCost({
            modelId: v.flowModelId,
            modelLabel: v.workflow,
            durationSec: v.flowDuration || segDur,
            resolution: v.flowResolution,
            batchCount: rec.flowBatchCount || 1,
            accTier: rec.flowAccTier || "",
          });
        } else if (!v.flowPoints || v.flowPoints <= 0) {
          v.flowPoints = calcFlowCreditCost({
            modelId: this.proMeta.flowModelId,
            modelLabel: v.workflow || this.proMeta.flowModelLabel,
            durationSec: segDur || this.proMeta.flowDurationSec,
            resolution: this.proMeta.flowResolution,
            batchCount: this.proMeta.flowBatchCount,
          });
          v.flowPointsEstimated = true;
        }
      } else {
        v.colabCu = 0;
        v.colabRateLabel = "";
        v.flowPoints = 0;
        if (v.consumeCoins <= 0 && v.taskCostTime > 0 && (v.channel === "api" || v.channel === "web")) {
          v.consumeCoins = Math.round(v.taskCostTime * 0.7333);
        }
      }

      const prevSaved = coinLedger.__byFile[fk];
      v.dreaminaCredits = Number((fm && fm.dreaminaCredits) || (prevSaved && prevSaved.dreaminaCredits) || 0) || 0;
      v.dreaminaUnlimited = v.channel === "dreamina" ? v.dreaminaCredits <= 0 : false;
      if (
        !prevSaved ||
        prevSaved.channel !== v.channel ||
        prevSaved.workflow !== v.workflow ||
        prevSaved.consumeCoins !== v.consumeCoins ||
        prevSaved.taskCostTime !== v.taskCostTime ||
        prevSaved.colabCu !== v.colabCu ||
        prevSaved.flowPoints !== v.flowPoints ||
        Number(prevSaved.dreaminaCredits || 0) !== v.dreaminaCredits ||
        prevSaved.account !== v.account ||
        prevSaved.steps !== (v.steps || "")
      ) {
        coinLedger.__byFile[fk] = {
          segName,
          file: v.file,
          versionIndex: i + 1,
          channel: v.channel,
          account: v.account,
          workflow: v.workflow,
          taskId: v.taskId || (prevSaved && prevSaved.taskId) || "",
          consumeCoins: v.consumeCoins,
          taskCostTime: v.taskCostTime,
          colabCu: v.colabCu || 0,
          colabRateLabel: v.colabRateLabel || "",
          flowPoints: v.flowPoints || 0,
          flowModelId: v.flowModelId || "",
          flowDuration: v.flowDuration || 0,
          flowResolution: v.flowResolution || "",
          dreaminaCredits: v.dreaminaCredits || 0,
          dreaminaUnlimited: Boolean(v.dreaminaUnlimited),
          steps: v.steps || "",
          updatedAt: Date.now(),
        };
        ledgerChanged = true;
      }
    }

    if (ledgerChanged && this.promptFile) {
      try {
        fs.writeFileSync(this.getCoinLedgerFile(), JSON.stringify(coinLedger, null, 2), "utf8");
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("run_records.cjs:getVersions", _swallowErr); }
    }
    return outList;
  }

  parseVersionMetaFromLogs() {
    const byFile = {};
    if (!this.promptFile) return byFile;
    try {
      const logFile = path.join(this.getRecDir(), "运行日志.txt");
      if (!fs.existsSync(logFile)) return byFile;
      const st = fs.statSync(logFile);
      if (this._verMetaCache && this._verMetaCacheFile === logFile && this._verMetaCacheMtime === st.mtimeMs) {
        return this._verMetaCache;
      }
      const parseLogTs = (line) => {
        const mTs = line.match(/^\[(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})\]/);
        if (!mTs) return 0;
        const yr = new Date().getFullYear();
        return new Date(
          yr,
          parseInt(mTs[1], 10) - 1,
          parseInt(mTs[2], 10),
          parseInt(mTs[3], 10),
          parseInt(mTs[4], 10),
          parseInt(mTs[5], 10)
        ).getTime();
      };
      const lines = fs.readFileSync(logFile, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/);
      const submitQueues = new Map();
      for (const ln of lines) {
        const lineTs = parseLogTs(ln);
        const mApiSub = ln.match(/段\s+#(\S+)\s+已提交云端\s+\[([^\]]+)\]\s+\(TaskID:\s*(\S+?)(?:\s*·\s*账号:\s*([^)]+))?\)/i);
        if (mApiSub) {
          const sName = mApiSub[1].trim();
          const wf = mApiSub[2].trim();
          const tid = mApiSub[3].trim();
          const acc = (mApiSub[4] || "").trim();
          const isColab = /colab/i.test(wf) || /colab/i.test(acc) || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(tid);
          if (!submitQueues.has(sName)) submitQueues.set(sName, []);
          submitQueues.get(sName).push({
            channel: isColab ? "colab" : "api",
            account: acc || (isColab ? wf : ""),
            workflow: wf,
            taskId: tid,
            subTs: lineTs,
          });
          continue;
        }
        const mWebSub = ln.match(/🌐\s*段\s+#(\S+)\s+已通过【网页账号:\s*([^\]]+)】提交云端\s*\(TaskID:\s*(\S+?)\)/i);
        if (mWebSub) {
          const sName = mWebSub[1].trim();
          const acc = mWebSub[2].trim();
          const tid = mWebSub[3].trim();
          if (!submitQueues.has(sName)) submitQueues.set(sName, []);
          submitQueues.get(sName).push({
            channel: "web",
            account: acc,
            workflow: "",
            taskId: tid,
            subTs: lineTs,
          });
          continue;
        }
        const mFail = ln.match(/✕\s*(?:接管任务)?段\s+#(\S+)\s+(?:失败|已停止|已取消|超时)/i);
        if (mFail) {
          const sName = mFail[1].trim();
          const q = submitQueues.get(sName);
          if (q && q.length > 0) q.shift();
          continue;
        }
        const mDone = ln.match(/✓\s*(?:接管任务)?段\s+#(\S+)\s+下载完成\s*->\s*(\S+\.mp4)(?:\s*\(([^)]+)\))?/i);
        if (mDone) {
          const sName = mDone[1].trim();
          const fName = mDone[2].trim().toLowerCase();
          const extra = mDone[3] || "";
          const q = submitQueues.get(sName);
          const sub = q && q.length > 0 ? q.pop() : null;
          let channel = (sub && sub.channel) || "api";
          let account = (sub && sub.account) || "";
          let workflow = (sub && sub.workflow) || "";
          let taskId = (sub && sub.taskId) || "";
          const mW = extra.match(/🌐网页\s*\[(.+?)\](?=\s*·|\s*\)|$)/);
          const mA = extra.match(/🔑API\s*\[(.+?)\](?=\s*·|\s*\)|$)/);
          const mC = extra.match(/🚀Colab(?:\s*\[(.+?)\](?=\s*·|\s*\)|$))?/i);
          if (mW) {
            channel = "web";
            account = mW[1].trim();
          } else if (mA) {
            channel = "api";
            account = mA[1].trim();
          } else if (mC) {
            channel = "colab";
            account = (mC[1] || account || "ColabG4").trim();
          }
          const mTime = extra.match(/耗时\s*(\d+)s/);
          const mCoins = extra.match(/消耗\s*(\d+)\s*RH币/);
          let costSec = mTime ? Number(mTime[1]) : 0;
          if (!costSec && lineTs > 0 && sub && sub.subTs > 0 && lineTs >= sub.subTs) {
            const diffSec = Math.round((lineTs - sub.subTs) / 1000);
            if (diffSec > 0 && diffSec < 7200) costSec = diffSec;
          }
          byFile[fName] = {
            channel,
            account,
            workflow,
            taskId,
            taskCostTime: costSec,
            consumeCoins: mCoins ? Number(mCoins[1]) : 0,
          };
        }
      }
      this._verMetaCache = byFile;
      this._verMetaCacheFile = logFile;
      this._verMetaCacheMtime = st.mtimeMs;
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("run_records.cjs:parseVersionMetaFromLogs", _swallowErr); }
    return byFile;
  }

  readFp() {
    const h = {};
    if (!this.promptFile) return h;
    const f = path.join(this.getRecDir(), "已跑指纹.txt");
    if (fs.existsSync(f)) {
      try {
        const lines = fs.readFileSync(f, "utf8").replace(/^\uFEFF/, "").split(/[\r\n]+/);
        for (const ln of lines) {
          const parts = ln.split("\t");
          const segKey = (parts[0] || "").trim();
          const hashVal = (parts[1] || "").trim().toUpperCase();
          if (segKey && hashVal) {
            h[segKey] = hashVal;
          }
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("run_records.cjs:readFp", _swallowErr); }
    }
    return h;
  }

  readFpAll() {
    const map = {};
    if (!this.promptFile) return map;
    const f = path.join(this.getRecDir(), "已跑指纹.txt");
    if (fs.existsSync(f)) {
      try {
        const lines = fs.readFileSync(f, "utf8").replace(/^\uFEFF/, "").split(/[\r\n]+/);
        for (const ln of lines) {
          const parts = ln.split("\t");
          const segKey = (parts[0] || "").trim();
          const hashVal = (parts[1] || "").trim().toUpperCase();
          if (segKey && hashVal) {
            if (!map[segKey]) map[segKey] = new Set();
            map[segKey].add(hashVal);
          }
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("run_records.cjs:readFpAll", _swallowErr); }
    }
    return map;
  }

  addFp(segName, hash) {
    if (!this.promptFile) return;
    try {
      const f = path.join(this.getRecDir(), "已跑指纹.txt");
      fs.appendFileSync(f, `${segName}\t${hash}\r\n`, "utf8");
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("run_records.cjs:addFp", _swallowErr); }
  }

  getCoinLedgerFile() {
    return path.join(this.getRecDir(), "耗币账单.json");
  }

  readCoinLedger() {
    const map = {};
    if (!this.promptFile) return map;
    const f = this.getCoinLedgerFile();
    if (fs.existsSync(f)) {
      try {
        const raw = JSON.parse(fs.readFileSync(f, "utf8").replace(/^\uFEFF/, ""));
        if (raw && typeof raw === "object") Object.assign(map, raw);
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("run_records.cjs:readCoinLedger", _swallowErr); }
    }
    return map;
  }

  saveCoinRecord(segName, data, fileName = "") {
    if (!this.promptFile || !segName) return;
    try {
      const map = this.readCoinLedger();
      map[segName] = { ...map[segName], ...data, updatedAt: Date.now() };
      if (fileName) {
        if (!map.__byFile || typeof map.__byFile !== "object") map.__byFile = {};
        map.__byFile[String(fileName).toLowerCase()] = {
          ...(map.__byFile[String(fileName).toLowerCase()] || {}),
          ...data,
          updatedAt: Date.now(),
        };
      }
      fs.writeFileSync(this.getCoinLedgerFile(), JSON.stringify(map, null, 2), "utf8");
      try {
        const segObj = (this.segments || []).find((s) => s.name === segName);
        const vers = segObj && Array.isArray(segObj.versions) ? segObj.versions : this.getVersions(segName);
        const projectsRoot = (this.settings && this.settings.projectsRootDir) || DEFAULT_WORKSPACE_PATHS.projectsRootDir;
        const stRes = projectStateMod.recordRunResult({
          projectTitle: this.projectTitle,
          promptFile: this.promptFile,
          projectsRoot,
          segName,
          fileName: fileName || "",
          status: "review",
          channel: data && data.channel ? String(data.channel) : "",
          workflow: data && data.workflow ? String(data.workflow) : "",
          consumeCoins: Number((data && data.consumeCoins) || 0),
          costSec: Number((data && data.taskCostTime) || 0),
          versions: vers,
        });
        const isRerun = (Array.isArray(vers) && vers.length > 1) || Boolean(stRes && stRes.state && stRes.state.segments && stRes.state.segments[segName] && stRes.state.segments[segName].isRerun);
        analyticsLedgerMod.appendLedgerEvent(WORKFLOW_ROOT_DIR, {
          type: "run_done",
          drama: (stRes && stRes.state && stRes.state.drama) || this.projectTitle || "",
          segment: segName,
          fileName: fileName || "",
          versionCount: Array.isArray(vers) ? vers.length : 1,
          isRerun,
          channel: data && data.channel ? String(data.channel) : "unknown",
          workflow: data && data.workflow ? String(data.workflow) : "",
          account: data && data.account ? String(data.account) : "",
          consumeCoins: Number((data && data.consumeCoins) || 0),
          costSec: Number((data && data.taskCostTime) || 0),
          steps: Number((data && data.steps) || 0),
        });
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("run_records.cjs:saveCoinRecord", _swallowErr); }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("run_records.cjs:saveCoinRecord", _swallowErr); }
  }

  async syncCoinLedgerFromLogAsync() {
    if (!this.promptFile || this.settings.demo) return;
    try {
      const logFile = path.join(this.getRecDir(), "运行日志.txt");
      if (!fs.existsSync(logFile)) return;
      const ledger = this.readCoinLedger();
      const lines = fs.readFileSync(logFile, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/);
      const taskMap = new Map();
      for (const ln of lines) {
        const m =
          ln.match(/段\s+#?(\S+)\s+已提交云端.*?\(TaskID:\s*(\d+)/i) ||
          ln.match(/(\S+)\s+已提交\s+->\s+taskId=(\d+)/i);
        if (m) taskMap.set(m[1], m[2]);
      }
      if (taskMap.size === 0) return;

      const c = this.getCurrentConfig();
      const baseUrl = String(c.baseUrl || "https://www.runninghub.ai").replace(/\/+$/, "");
      const acc = this.accounts.find((a) => !a.disabled && a.key) || this.accounts[0];
      if (!acc || !acc.key || acc.key.startsWith("demoKey")) return;

      let updated = false;
      for (const [segName, taskId] of taskMap.entries()) {
        const existing = ledger[segName];
        if (existing && existing.consumeCoins > 0 && existing.taskId === taskId) continue;
        const seg = (this.segments || []).find((s) => s.name === segName);
        if (!seg || seg.status !== "已完成") continue;
        try {
          const outResp = await fetch(`${baseUrl}/task/openapi/outputs`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ apiKey: acc.key, taskId }),
            signal: AbortSignal.timeout(10000),
          });
          const outJson = await outResp.json();
          const items = Array.isArray(outJson?.data) ? outJson.data : [];
          const videoItem = items.find((x) => /\.(mp4|mov|webm)/i.test(x.fileUrl || "")) || items[0];
          if (videoItem && videoItem.consumeCoins !== undefined) {
            const consumeCoins = Number(videoItem.consumeCoins || 0);
            const taskCostTime = Number(videoItem.taskCostTime || 0);
            if (consumeCoins > 0) {
              this.saveCoinRecord(segName, { consumeCoins, taskCostTime, taskId });
              seg.consumeCoins = consumeCoins;
              seg.taskCostTime = taskCostTime;
              updated = true;
            }
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("run_records.cjs:syncCoinLedgerFromLogAsync", _swallowErr); }
      }
      if (updated) this.emitState();
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("run_records.cjs:syncCoinLedgerFromLogAsync", _swallowErr); }
  }
  }
  for (const key of Object.getOwnPropertyNames(_Mixin.prototype)) {
    if (key !== "constructor") proto[key] = _Mixin.prototype[key];
  }
}

module.exports = { attachRunRecordMethods };
