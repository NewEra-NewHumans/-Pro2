"use strict";

/**
 * 云端版本比对与升级文档解析器（纯无状态核心模块）
 */

function compareAppVersions(remoteVer, localVer) {
  const clean = (v) => String(v || "").trim().replace(/^[vV]/, "");
  const r = clean(remoteVer);
  const l = clean(localVer);
  if (!r || r === l) return 0;
  const rParts = r.split(/[.-]/).filter(Boolean);
  const lParts = l.split(/[.-]/).filter(Boolean);
  const maxLen = Math.max(rParts.length, lParts.length);
  for (let i = 0; i < maxLen; i++) {
    const rp = rParts[i] ?? "0";
    const lp = lParts[i] ?? "0";
    const rn = Number(rp);
    const ln = Number(lp);
    if (!Number.isNaN(rn) && !Number.isNaN(ln)) {
      if (rn !== ln) return rn > ln ? 1 : -1;
    } else if (rp !== lp) {
      return rp > lp ? 1 : -1;
    }
  }
  return 0;
}

function parseCloudUpdateDoc(rawText, localVersion, docId) {
  const docEditUrl = `https://docs.google.com/document/d/${docId}/edit?tab=t.0`;
  const text = String(rawText || "").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").trim();
  const lines = text.split("\n").map((s) => s.trim()).filter(Boolean);

  let latestVersion = "";
  let updateDate = "";
  let downloadUrl = "";
  const notes = [];
  let inNotesSection = false;

  for (const line of lines) {
    const mVer = line.match(/^(?:最新版本|版本号?|version)\s*[:：]\s*[vV]?([0-9]{2}\.[0-9]{2}(?:\.[0-9A-Za-z_-]+)*)/i);
    if (mVer) {
      if (!latestVersion) latestVersion = mVer[1].trim();
      inNotesSection = false;
      continue;
    }
    const mDate = line.match(/^(?:更新日期|发布日期|日期|date)\s*[:：]\s*(.+)$/i);
    if (mDate) {
      if (!updateDate) updateDate = mDate[1].trim();
      inNotesSection = false;
      continue;
    }
    const mUrl = line.match(/^(?:下载链接|云盘链接|下载地址|更新链接|url|link)\s*[:：]\s*(.*)$/i);
    if (mUrl) {
      const u = mUrl[1].trim();
      if (/^https?:\/\//i.test(u) && !downloadUrl) downloadUrl = u;
      inNotesSection = false;
      continue;
    }
    if (/^(?:更新内容|更新说明|本次更新|changelog|notes)\s*[:：]?$/i.test(line)) {
      inNotesSection = true;
      continue;
    }
    const mInlineNotes = line.match(/^(?:更新内容|更新说明|本次更新)\s*[:：]\s*(.+)$/i);
    if (mInlineNotes) {
      inNotesSection = true;
      notes.push(mInlineNotes[1].trim());
      continue;
    }
    if (inNotesSection || /^[-•*]|^\d+[.、)]/.test(line)) {
      notes.push(line.replace(/^[-•*]\s*/, "").trim());
    }
  }

  if (!latestVersion) {
    const mAnyVer = text.match(/\b[vV]?(\d{2}\.\d{2}\.\d{2}(?:\.[\dA-Za-z_-]+)*)\b/);
    if (mAnyVer) latestVersion = mAnyVer[1];
  }
  if (!updateDate) {
    const mAnyDate = text.match(/\b(20\d{2}[-/.]\d{1,2}[-/.]\d{1,2})\b/);
    if (mAnyDate) updateDate = mAnyDate[1];
  }
  if (!downloadUrl) {
    const mDrive = text.match(/https?:\/\/drive\.google\.com\/[^\s"')\]]+/i);
    if (mDrive) downloadUrl = mDrive[0];
  }
  if (!notes.length) {
    for (const line of lines) {
      if (line === "软件升级文档") continue;
      if (/^(?:最新版本|版本号?|更新日期|下载链接|更新内容)/i.test(line)) continue;
      notes.push(line);
    }
  }

  const cmp = latestVersion ? compareAppVersions(latestVersion, localVersion) : 0;
  return {
    ok: true,
    currentVersion: localVersion,
    latestVersion: latestVersion || localVersion,
    hasUpdate: cmp > 0,
    unconfiguredDoc: !latestVersion,
    updateDate: updateDate || "",
    downloadUrl: downloadUrl || docEditUrl,
    docUrl: docEditUrl,
    notes,
    rawText: text.slice(0, 2000),
  };
}

module.exports = {
  compareAppVersions,
  parseCloudUpdateDoc,
};
