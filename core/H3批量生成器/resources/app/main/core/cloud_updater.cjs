"use strict";

/**
 * 云端版本比对与升级解析器（GitHub Release 为主，旧 Google 文档解析保留兼容）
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

const GITHUB_UPDATE_REPO = "NewEra-NewHumans/-Pro2";
const GITHUB_RELEASES_LATEST_API = `https://api.github.com/repos/${GITHUB_UPDATE_REPO}/releases/latest`;
const GITHUB_RELEASES_PAGE = `https://github.com/${GITHUB_UPDATE_REPO}/releases/latest`;

// 从 GitHub Release 资产里挑「老客户覆盖升级包」：小 zip，且名字不带完整包平台标记
function pickUpgradeAsset(assets) {
  const list = Array.isArray(assets) ? assets : [];
  const bad = /(win|mac|portable|setup|macos|windows)/i;
  const candidates = list.filter((a) => {
    const name = String((a && a.name) || "");
    const size = Number((a && a.size) || 0);
    return /\.zip$/i.test(name) && size > 0 && size < 30 * 1024 * 1024 && !bad.test(name) && a.browser_download_url;
  });
  candidates.sort((a, b) => Number(a.size) - Number(b.size));
  return candidates[0] || null;
}

function parseGithubRelease(releaseJson, localVersion) {
  const rel = releaseJson && typeof releaseJson === "object" ? releaseJson : {};
  const latestVersion = String(rel.tag_name || "").trim().replace(/^[vV]/, "");
  const htmlUrl = /^https:\/\/github\.com\//.test(String(rel.html_url || "")) ? String(rel.html_url) : GITHUB_RELEASES_PAGE;
  const asset = pickUpgradeAsset(rel.assets);
  let sha256 = "";
  if (asset && typeof asset.digest === "string") {
    const m = asset.digest.trim().match(/^sha256:([0-9a-fA-F]{64})$/);
    if (m) sha256 = m[1].toLowerCase();
  }
  const body = String(rel.body || "").replace(/\r\n/g, "\n");
  const notes = [];
  for (const rawLine of body.split("\n")) {
    let line = rawLine.trim();
    if (!line) continue;
    if (/^#{1,6}\s/.test(line)) continue;
    if (/^[-=_*]{3,}$/.test(line)) continue;
    line = line.replace(/^[-•*]\s*/, "").replace(/^\d+[.、)]\s*/, "").replace(/\*\*/g, "").trim();
    if (!line) continue;
    if (line.length > 160) line = line.slice(0, 160) + "…";
    notes.push(line);
    if (notes.length >= 12) break;
  }
  const cmp = latestVersion ? compareAppVersions(latestVersion, localVersion) : 0;
  return {
    ok: true,
    source: "github",
    currentVersion: localVersion,
    latestVersion: latestVersion || localVersion,
    hasUpdate: cmp > 0,
    unconfiguredDoc: false,
    updateDate: rel.published_at ? String(rel.published_at).slice(0, 10) : "",
    downloadUrl: htmlUrl,
    docUrl: htmlUrl,
    releaseName: String(rel.name || ""),
    notes,
    canAutoUpdate: Boolean(asset),
    assetName: asset ? String(asset.name || "") : "",
    assetSize: asset ? Number(asset.size || 0) : 0,
    assetUrl: asset ? String(asset.browser_download_url || "") : "",
    sha256,
  };
}

module.exports = {
  compareAppVersions,
  parseCloudUpdateDoc,
  parseGithubRelease,
  pickUpgradeAsset,
  GITHUB_UPDATE_REPO,
  GITHUB_RELEASES_LATEST_API,
  GITHUB_RELEASES_PAGE,
};
