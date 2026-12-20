"use strict";
const { swallow: __swallow } = require("./core/swallow.cjs");

const fs = require("fs");
const path = require("path");

const LEDGER_REL_PATH = path.join("workspace_data", "analytics", "run_ledger.jsonl");

function resolveLedgerPath(workspaceRoot) {
  return path.join(workspaceRoot, LEDGER_REL_PATH);
}

function appendLedgerEvent(workspaceRoot, eventObj) {
  if (!workspaceRoot || !eventObj || typeof eventObj !== "object") return false;
  try {
    const fp = resolveLedgerPath(workspaceRoot);
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    const record = {
      ts: Date.now(),
      iso: new Date().toISOString(),
      ...eventObj,
    };
    fs.appendFileSync(fp, JSON.stringify(record) + "\n", "utf8");
    return true;
  } catch {
    return false;
  }
}

function readLedgerEvents(workspaceRoot, { days = 30, drama = "" } = {}) {
  const fp = resolveLedgerPath(workspaceRoot);
  if (!fs.existsSync(fp)) return [];
  const cutoff = days > 0 ? Date.now() - days * 86400 * 1000 : 0;
  const dramaFilter = String(drama || "").trim().toLowerCase();
  const out = [];
  try {
    const raw = fs.readFileSync(fp, "utf8");
    const lines = raw.split(/\r?\n/);
    for (const line of lines) {
      const s = line.trim();
      if (!s) continue;
      try {
        const obj = JSON.parse(s);
        if (cutoff > 0 && Number(obj.ts || 0) < cutoff) continue;
        if (dramaFilter && String(obj.drama || "").toLowerCase() !== dramaFilter) continue;
        out.push(obj);
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("analytics_ledger.cjs:readLedgerEvents", _swallowErr); }
    }
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("analytics_ledger.cjs:readLedgerEvents", _swallowErr); }
  return out;
}

function summarizeLedger(workspaceRoot, { days = 30, drama = "", projectsRoot = "" } = {}) {
  const events = readLedgerEvents(workspaceRoot, { days, drama });
  const fp = resolveLedgerPath(workspaceRoot);

  let totalRuns = 0;
  let successRuns = 0;
  let failedRuns = 0;
  let rerunCount = 0;
  let totalCoins = 0;
  let totalCostSec = 0;
  let costSecSamples = 0;
  let approvedCount = 0;
  let firstPassApproved = 0;
  let reworkEvents = 0;

  const byChannel = {};
  const byDrama = {};
  const bySegment = {};

  const ensureChannel = (ch) => {
    const key = String(ch || "unknown").toLowerCase();
    if (!byChannel[key]) {
      byChannel[key] = { channel: key, runs: 0, success: 0, failed: 0, coins: 0, costSec: 0, secSamples: 0 };
    }
    return byChannel[key];
  };

  const ensureDrama = (d) => {
    const key = String(d || "未命名剧目");
    if (!byDrama[key]) {
      byDrama[key] = { drama: key, runs: 0, failed: 0, reworks: 0, approved: 0, coins: 0, costSec: 0 };
    }
    return byDrama[key];
  };

  const ensureSeg = (d, s) => {
    const key = `${d || "未命名"}::${s || "?"}`;
    if (!bySegment[key]) {
      bySegment[key] = { drama: d || "未命名", segment: s || "?", runs: 0, failed: 0, reworks: 0, coins: 0, lastNote: "", lastChannel: "" };
    }
    return bySegment[key];
  };

  for (const ev of events) {
    const type = String(ev.type || "");
    const dName = String(ev.drama || "未命名剧目");
    const segName = String(ev.segment || "");
    const ch = String(ev.channel || "unknown").toLowerCase();
    const coins = Number(ev.consumeCoins || 0) || 0;
    const sec = Number(ev.costSec || 0) || 0;

    if (type === "run_done") {
      totalRuns++;
      successRuns++;
      if (ev.isRerun) rerunCount++;
      totalCoins += coins;
      if (sec > 0) {
        totalCostSec += sec;
        costSecSamples++;
      }
      const cObj = ensureChannel(ch);
      cObj.runs++;
      cObj.success++;
      cObj.coins += coins;
      if (sec > 0) {
        cObj.costSec += sec;
        cObj.secSamples++;
      }

      const dObj = ensureDrama(dName);
      dObj.runs++;
      dObj.coins += coins;
      dObj.costSec += sec;
      if (ev.isRerun) dObj.reworks++;

      if (segName) {
        const sObj = ensureSeg(dName, segName);
        sObj.runs++;
        sObj.coins += coins;
        sObj.lastChannel = ch;
        if (ev.isRerun) sObj.reworks++;
      }
    } else if (type === "run_failed") {
      totalRuns++;
      failedRuns++;
      const cObj = ensureChannel(ch);
      cObj.runs++;
      cObj.failed++;
      const dObj = ensureDrama(dName);
      dObj.runs++;
      dObj.failed++;
      if (segName) {
        const sObj = ensureSeg(dName, segName);
        sObj.runs++;
        sObj.failed++;
        sObj.lastChannel = ch;
      }
    } else if (type === "review_approved") {
      approvedCount++;
      if (ev.firstPass) firstPassApproved++;
      const dObj = ensureDrama(dName);
      dObj.approved++;
    } else if (type === "review_rework") {
      reworkEvents++;
      const dObj = ensureDrama(dName);
      dObj.reworks++;
      if (segName) {
        const sObj = ensureSeg(dName, segName);
        sObj.reworks++;
        if (ev.note) sObj.lastNote = String(ev.note).slice(0, 80);
      }
    }
  }

  // 同时统计现有短剧项目的 project_state.json 快照概览（便于刚启用时也能看到全局进度）
  let stateProjects = 0;
  let stateSegments = 0;
  let stateApproved = 0;
  let stateReworks = 0;
  if (projectsRoot && fs.existsSync(projectsRoot)) {
    try {
      const dirs = fs.readdirSync(projectsRoot, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".") && !e.name.startsWith("_"));
      for (const d of dirs) {
        const sf = path.join(projectsRoot, d.name, "project_state.json");
        if (!fs.existsSync(sf)) continue;
        try {
          const st = JSON.parse(fs.readFileSync(sf, "utf8"));
          stateProjects++;
          const sm = st.summary || {};
          stateSegments += Number(sm.totalSegments || 0);
          stateApproved += Number(sm.approvedCount || 0);
          stateReworks += Number(sm.totalReworkEvents || 0);
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("analytics_ledger.cjs:summarizeLedger", _swallowErr); }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("analytics_ledger.cjs:summarizeLedger", _swallowErr); }
  }

  const channels = Object.values(byChannel)
    .map((c) => ({
      ...c,
      coins: Math.round(c.coins * 100) / 100,
      avgSec: c.secSamples > 0 ? Math.round(c.costSec / c.secSamples) : 0,
      successRate: c.runs > 0 ? Math.round((c.success / c.runs) * 100) : 0,
    }))
    .sort((a, b) => b.runs - a.runs);

  const dramas = Object.values(byDrama)
    .map((d) => ({
      ...d,
      coins: Math.round(d.coins * 100) / 100,
      costSec: Math.round(d.costSec),
    }))
    .sort((a, b) => (b.reworks - a.reworks) || (b.coins - a.coins) || (b.runs - a.runs))
    .slice(0, 12);

  const hotReworkSegments = Object.values(bySegment)
    .filter((s) => s.reworks > 0 || s.failed > 0 || s.runs > 1)
    .map((s) => ({
      ...s,
      coins: Math.round(s.coins * 100) / 100,
    }))
    .sort((a, b) => (b.reworks + b.failed) - (a.reworks + a.failed) || b.runs - a.runs)
    .slice(0, 10);

  const firstPassRate = approvedCount > 0 ? Math.round((firstPassApproved / approvedCount) * 100) : null;
  const avgSec = costSecSamples > 0 ? Math.round(totalCostSec / costSecSamples) : 0;

  return {
    ok: true,
    days,
    ledgerPath: fp,
    eventCount: events.length,
    kpis: {
      totalRuns,
      successRuns,
      failedRuns,
      rerunCount,
      approvedCount,
      firstPassRate,
      reworkEvents,
      totalCoins: Math.round(totalCoins * 100) / 100,
      avgSec,
    },
    channels,
    dramas,
    hotReworkSegments,
    stateSnapshot: {
      projects: stateProjects,
      segments: stateSegments,
      approved: stateApproved,
      reworks: stateReworks,
    },
  };
}

module.exports = {
  LEDGER_REL_PATH,
  resolveLedgerPath,
  appendLedgerEvent,
  readLedgerEvents,
  summarizeLedger,
};
