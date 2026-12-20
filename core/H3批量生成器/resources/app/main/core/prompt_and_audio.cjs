"use strict";
const { swallow: __swallow } = require("./swallow.cjs");

/**
 * 提示词 Markdown 解析器、安全路径校验、WAV 音频切片与防错体检器（纯核心模块）
 */

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const crypto = require("node:crypto");

function md5Hash(text) {
  return crypto.createHash("md5").update(String(text), "utf8").digest("hex").toUpperCase();
}

function testSafeName(n) {
  if (!n) return false;
  if (/[\\/:*?"<>|]/.test(n) || n.includes("..")) return false;
  return Boolean(n.replace(/^[. ]+|[. ]+$/g, ""));
}

function testSafeRel(r) {
  if (!r || r.includes(":") || r.startsWith("\\") || r.startsWith("/")) return false;
  return !r.split(/[\\/]/).includes("..");
}

function normalizeOsPath(pStr, homeDir = os.homedir()) {
  let s = String(pStr || "").trim().replace(/^["'`]+|["'`]+$/g, "").trim();
  if (!s) return "";
  if (process.platform !== "win32") {
    s = s.replace(/\\/g, "/");
  }
  if (s.startsWith("~")) {
    s = path.join(homeDir, s.slice(1));
  }
  return s;
}

function resolveAssetFile(baseDir, relName) {
  if (!baseDir || !relName) return null;
  let relClean = String(relName || "").trim().replace(/^["']+|["']+$/g, "");
  if (process.platform !== "win32") {
    relClean = relClean.replace(/\\/g, "/");
  }
  const baseP = normalizeOsPath(String(baseDir));
  if (!baseP || !fs.existsSync(baseP)) return null;
  if (!testSafeRel(relClean)) return null;

  const directP = path.join(baseP, relClean);
  try {
    if (fs.existsSync(directP) && fs.statSync(directP).isFile()) return directP;
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("prompt_and_audio.cjs:resolveAssetFile", _swallowErr); }

  const zcP = path.join(baseP, "zc", path.basename(relClean));
  try {
    if (fs.existsSync(zcP) && fs.statSync(zcP).isFile()) return zcP;
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("prompt_and_audio.cjs:resolveAssetFile", _swallowErr); }

  const targetNfc = path.basename(relClean).normalize("NFC").toLowerCase();
  for (const searchDir of [baseP, path.join(baseP, "zc")]) {
    try {
      if (!fs.existsSync(searchDir) || !fs.statSync(searchDir).isDirectory()) continue;
      for (const item of fs.readdirSync(searchDir, { withFileTypes: true })) {
        if (item.isFile() && item.name.normalize("NFC").toLowerCase() === targetNfc) {
          return path.join(searchDir, item.name);
        }
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("prompt_and_audio.cjs:resolveAssetFile", _swallowErr); }
  }
  return null;
}

function parseSecToken(tok) {
  const s = String(tok || "").trim();
  if (s.includes(":")) {
    const parts = s.split(":").map(Number);
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return parseFloat(s);
}

function parseAudioSpec(audioStr) {
  const s = String(audioStr || "").trim().replace(/^"|"$/g, "");
  if (!s) return { fileName: "", startSec: null, endSec: null };
  const m = s.match(
    /^(.+?)\s*(?:\[\s*([0-9:.]+)\s*[-~～]\s*([0-9:.]+)\s*\]|#\s*([0-9:.]+)\s*[-~～]\s*([0-9:.]+))\s*$/
  );
  if (m) {
    const fname = m[1].trim().replace(/^"|"$/g, "");
    const t1 = m[2] !== undefined ? m[2] : m[4];
    const t2 = m[3] !== undefined ? m[3] : m[5];
    const startSec = parseSecToken(t1);
    const endSec = parseSecToken(t2);
    if (!isNaN(startSec) && !isNaN(endSec) && endSec > startSec && startSec >= 0) {
      return { fileName: fname, file: fname, startSec, endSec };
    }
  }
  return { fileName: s, file: s, startSec: null, endSec: null };
}

function parseWavInfo(buf) {
  if (!buf || buf.length < 44) return null;
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    return null;
  }
  let offset = 12;
  let fmtChunk = null;
  let sampleRate = 0;
  let blockAlign = 0;
  let dataOffset = -1;
  let dataSize = 0;

  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString("ascii", offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const payloadOffset = offset + 8;
    if (chunkId === "fmt " && chunkSize >= 16 && payloadOffset + chunkSize <= buf.length) {
      fmtChunk = buf.subarray(payloadOffset, payloadOffset + chunkSize);
      sampleRate = buf.readUInt32LE(payloadOffset + 4);
      blockAlign = buf.readUInt16LE(payloadOffset + 12);
    } else if (chunkId === "data") {
      dataOffset = payloadOffset;
      dataSize = Math.min(chunkSize, buf.length - payloadOffset);
      break;
    }
    offset = payloadOffset + chunkSize + (chunkSize % 2);
  }
  if (!fmtChunk || sampleRate <= 0 || blockAlign <= 0 || dataOffset < 0) return null;
  const totalFrames = Math.floor(dataSize / blockAlign);
  return { fmtChunk, sampleRate, blockAlign, dataOffset, dataSize, totalFrames };
}

function getAudioDurationSec(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return 0;
    if (path.extname(filePath).toLowerCase() === ".wav") {
      const buf = fs.readFileSync(filePath);
      const info = parseWavInfo(buf);
      if (info && info.sampleRate > 0) {
        return Math.round((info.totalFrames / info.sampleRate) * 100) / 100;
      }
    }
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("prompt_and_audio.cjs:getAudioDurationSec", _swallowErr); }
  return 0;
}

function sliceWavFile(srcPath, outPath, startSec, endSec) {
  const buf = fs.readFileSync(srcPath);
  const info = parseWavInfo(buf);
  if (!info) {
    throw new Error("无法解析 WAV 音频头，请确认为标准 RIFF WAV 格式");
  }
  const startFrame = Math.max(0, Math.min(info.totalFrames, Math.round(startSec * info.sampleRate)));
  const endFrame = Math.max(startFrame, Math.min(info.totalFrames, Math.round(endSec * info.sampleRate)));
  const byteStart = info.dataOffset + startFrame * info.blockAlign;
  const byteEnd = info.dataOffset + endFrame * info.blockAlign;
  const rawFrames = buf.subarray(byteStart, byteEnd);

  const fmtLen = info.fmtChunk.length;
  const totalHeaderLen = 12 + 8 + fmtLen + 8;
  const outBuf = Buffer.allocUnsafe(totalHeaderLen + rawFrames.length);
  outBuf.write("RIFF", 0, 4, "ascii");
  outBuf.writeUInt32LE(totalHeaderLen - 8 + rawFrames.length, 4);
  outBuf.write("WAVE", 8, 4, "ascii");
  outBuf.write("fmt ", 12, 4, "ascii");
  outBuf.writeUInt32LE(fmtLen, 16);
  info.fmtChunk.copy(outBuf, 20);
  const dataHeaderPos = 20 + fmtLen;
  outBuf.write("data", dataHeaderPos, 4, "ascii");
  outBuf.writeUInt32LE(rawFrames.length, dataHeaderPos + 4);
  rawFrames.copy(outBuf, dataHeaderPos + 8);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, outBuf);
  return outPath;
}

function splitList(s) {
  if (!s) return [];
  return String(s)
    .split(/[,，\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

// [26.12.12.12] HappyWan 提示词格式：References + Overall setup + `Shot N (a-bs):`（单段最长 45 秒）
function isHappyWanPrompt(prompt) {
  const p = String(prompt || "");
  return /^References\s*$/m.test(p) && /^Overall setup\s*$/m.test(p) && /^Shot\s+\d+\s*\(/m.test(p);
}

function inspectSegmentPrompt(seg, imageDir) {
  const warnings = [];
  const prompt = seg.prompt || "";
  const dur = Number(seg.duration || 0);
  const images = seg.images || [];
  const ch = String(seg.preferredChannel || "").toLowerCase();
  const isHappyWan = isHappyWanPrompt(prompt);
  const isDreaminaOrSeedance =
    !isHappyWan &&
    (ch === "dreamina" ||
      /dreamina|seedance|即梦/i.test(ch) ||
      (/\[References\]/i.test(prompt) && /\[Timeline\]/i.test(prompt)));
  const minDur = isHappyWan ? 2 : isDreaminaOrSeedance ? 4 : 1;
  const maxDur = isHappyWan ? 45 : isDreaminaOrSeedance ? 30 : 15;

  if (dur < minDur || dur > maxDur) {
    warnings.push({
      level: "error",
      tag: "时长越界",
      msg: isHappyWan
        ? `时长为 ${dur} 秒（HappyWan 单段必须在 2~45 秒之间）`
        : isDreaminaOrSeedance
        ? `时长为 ${dur} 秒（Seedance 2.5 / Dreamina 单段必须在 4~30 秒之间）`
        : `时长为 ${dur} 秒（必须在 1~15 秒之间）`,
    });
  }
  if (isHappyWan && ch && ch !== "dreamina") {
    warnings.push({
      level: "error",
      tag: "HappyWan 通道",
      msg: `HappyWan 段要走 Dreamina 通道，现在写的是「${ch}」`,
    });
  }

  const missing = [];
  for (const img of images) {
    if (!testSafeRel(img)) {
      missing.push(img);
    } else if (imageDir && !resolveAssetFile(imageDir, img)) {
      missing.push(img);
    }
  }
  if (missing.length) {
    warnings.push({
      level: "error",
      tag: "缺参考图",
      msg: `找不到图片：${missing.join(", ")}`,
    });
  }

  const audioRaw = String(seg.audio || "").trim();
  if (audioRaw) {
    const { fileName: relAud } = parseAudioSpec(audioRaw);
    if (!testSafeRel(relAud)) {
      warnings.push({
        level: "error",
        tag: "音频路径非法",
        msg: `非法的音频文件名：${relAud}`,
      });
    } else if (imageDir && !resolveAssetFile(imageDir, relAud)) {
      warnings.push({
        level: "error",
        tag: "缺音频",
        msg: `找不到驱动音频文件：${relAud}`,
      });
    }
  }

  const picNums = [...prompt.matchAll(/<Picture\s+(\d+)>/gi)].map((m) => Number(m[1]));
  const maxPic = picNums.length ? Math.max(...picNums) : 0;
  if (maxPic > images.length) {
    warnings.push({
      level: "error",
      tag: "图号越界",
      msg: `正文引用了 <Picture ${maxPic}>，但只绑定了 ${images.length} 张图片`,
    });
  }

  return warnings;
}

function normalizePresetKeyword(rawVal) {
  const s = String(rawVal || "").trim().toLowerCase();
  if (!s) return "";
  if (/^(auto|智能|自动|智能自动)/.test(s)) return "auto";
  if (/^(eco|fast|省币|极速|省额度|低档)/.test(s)) return "eco";
  if (/^(balanced|bal|均衡|推荐|标准|中档)/.test(s)) return "balanced";
  if (/^(high|hd|quality|高清|原版|高档|高画质)/.test(s)) return "high";
  if (/^(custom|自定义)/.test(s)) return "custom";
  return "";
}

function normalizeChannelKeyword(rawVal) {
  const s = String(rawVal || "").trim().toLowerCase();
  if (!s) return "";
  if (/^(dreamina|即梦|seedance|happy\s*wan|万相)/.test(s)) return "dreamina";
  if (/^(higgs\s*field|higgs)/.test(s)) return "higgsfield";
  if (/^(rh_enhanced|增强|旗舰)/.test(s)) return "rh_enhanced";
  if (/^(vids|google\s*vids)/.test(s)) return "vids";
  if (/^(flow|google\s*flow|veo|omni)/.test(s)) return "flow";
  if (/^(web|rh_web|网页|网页号|网页池)/.test(s)) return "web";
  if (/^(colab|g4|本地|网关)/.test(s)) return "colab";
  if (/^(api|key|密钥)/.test(s)) return "api";
  return "";
}

function parsePromptFile(filePath) {
  const rawText = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const proj = {
    title: "",
    imageDir: "",
    outputDir: "",
    workflow: "",
    qualityPreset: "",
    megapixels: "",
    steps: "",
    transitionStep: "",
    lowresScale: "",
    shift: "",
    frameRate: "",
    crf: "",
    preferredChannel: "",
    flowModel: "",
    flowResolution: "",
    autoRun: true,
    segments: [],
    badNames: [],
  };
  let cur = null;
  let inHead = false;
  let bodyLines = [];

  const applyParamMetaLine = (targetObj, cleanLn) => {
    const mPreset = cleanLn.match(/^(?:画质档位|画质预设|档位|预设档位|Quality\s*Preset|Preset|Tier)\s*[:：]\s*(.+)$/i);
    if (mPreset) {
      const p = normalizePresetKeyword(mPreset[1]);
      if (p) targetObj.qualityPreset = p;
      return true;
    }
    const mFlowRes = cleanLn.match(/^(?:视频分辨率|Flow分辨率|分辨率|Resolution)\s*[:：]\s*(1080p|720p|480p|360p)/i);
    if (mFlowRes) {
      targetObj.flowResolution = mFlowRes[1].toLowerCase();
      return true;
    }
    const mMp = cleanLn.match(/^(?:分辨率|像素|百万像素|Megapixels?|MP)\s*[:：]\s*([0-9.]+)(?!p)/i);
    if (mMp) {
      targetObj.megapixels = parseFloat(mMp[1]);
      return true;
    }
    const mFlowMod = cleanLn.match(/^(?:模型|Flow模型|视频模型|Model)\s*[:：]\s*(.+)$/i);
    if (mFlowMod) {
      targetObj.flowModel = mFlowMod[1].trim();
      if (!targetObj.preferredChannel && /omni|veo|flow/i.test(targetObj.flowModel)) {
        targetObj.preferredChannel = "flow";
      }
      return true;
    }
    const mSteps = cleanLn.match(/^(?:步数|采样步数|总步数|Steps?)\s*[:：]\s*(\d+)/i);
    if (mSteps) {
      targetObj.steps = parseInt(mSteps[1], 10);
      return true;
    }
    const mTrans = cleanLn.match(/^(?:转换步数|精修步数|切换步数|Transition\s*Step|Transition)\s*[:：]\s*(\d+)/i);
    if (mTrans) {
      targetObj.transitionStep = parseInt(mTrans[1], 10);
      return true;
    }
    const mLow = cleanLn.match(/^(?:低分比例|降采样|Lowres\s*Scale|Lowres)\s*[:：]\s*([0-9.]+)/i);
    if (mLow) {
      targetObj.lowresScale = parseFloat(mLow[1]);
      return true;
    }
    const mShift = cleanLn.match(/^(?:动态偏移|偏移|Shift)\s*[:：]\s*([0-9.]+)/i);
    if (mShift) {
      targetObj.shift = parseFloat(mShift[1]);
      return true;
    }
    const mFps = cleanLn.match(/^(?:帧率|FPS|Frame\s*Rate)\s*[:：]\s*(\d+)/i);
    if (mFps) {
      targetObj.frameRate = parseInt(mFps[1], 10);
      return true;
    }
    const mCrf = cleanLn.match(/^(?:画质CRF|编码质量|CRF)\s*[:：]\s*(\d+)/i);
    if (mCrf) {
      targetObj.crf = parseInt(mCrf[1], 10);
      return true;
    }
    const mCh = cleanLn.match(/^(?:跑片通道|指定通道|通道|算力通道|Channel)\s*[:：]\s*(.+)$/i);
    if (mCh) {
      const ch = normalizeChannelKeyword(mCh[1]);
      if (ch) targetObj.preferredChannel = ch;
      return true;
    }
    return false;
  };

  const finishCur = () => {
    if (cur) {
      if (!testSafeName(cur.name)) {
        proj.badNames.push(cur.name);
      } else {
        if (!cur.workflow && proj.workflow) cur.workflow = proj.workflow;
        if (!cur.qualityPreset && proj.qualityPreset) cur.qualityPreset = proj.qualityPreset;
        if (cur.megapixels === "" && proj.megapixels !== "") cur.megapixels = proj.megapixels;
        if (cur.steps === "" && proj.steps !== "") cur.steps = proj.steps;
        if (cur.transitionStep === "" && proj.transitionStep !== "") cur.transitionStep = proj.transitionStep;
        if (cur.lowresScale === "" && proj.lowresScale !== "") cur.lowresScale = proj.lowresScale;
        if (cur.shift === "" && proj.shift !== "") cur.shift = proj.shift;
        if (cur.frameRate === "" && proj.frameRate !== "") cur.frameRate = proj.frameRate;
        if (cur.crf === "" && proj.crf !== "") cur.crf = proj.crf;
        if (!cur.flowModel && proj.flowModel) cur.flowModel = proj.flowModel;
        if (!cur.flowResolution && proj.flowResolution) cur.flowResolution = proj.flowResolution;
        if (!cur.preferredChannel && proj.preferredChannel) cur.preferredChannel = proj.preferredChannel;

        cur.prompt = bodyLines.join("\n").trim();
        // [26.12.12.14] HappyWan 提示词默认走 Dreamina 通道，模型 HappyWan、480p（段里写了就按段里的）
        if (isHappyWanPrompt(cur.prompt)) {
          if (!cur.preferredChannel) cur.preferredChannel = "dreamina";
          if (!cur.flowModel) cur.flowModel = "HappyWan";
          if (!cur.flowResolution) cur.flowResolution = "480p";
        }
        const baseRaw = `${cur.duration}|${cur.images.join("|")}|${cur.prompt}${cur.audio ? `|audio=${cur.audio}` : ""}`;
        const baseRawCrlf = `${cur.duration}|${cur.images.join("|")}|${cur.prompt.replace(/\n/g, "\r\n")}${cur.audio ? `|audio=${cur.audio}` : ""}`;
        cur.hash = md5Hash(baseRaw);
        cur.hashCrlf = md5Hash(baseRawCrlf);

        let legStr = `${cur.duration}|${cur.images.join("|")}|${cur.prompt}`;
        let legStrCrlf = `${cur.duration}|${cur.images.join("|")}|${cur.prompt.replace(/\n/g, "\r\n")}`;
        const paramSig = [
          cur.qualityPreset,
          cur.megapixels,
          cur.steps,
          cur.transitionStep,
          cur.lowresScale,
          cur.shift,
          cur.frameRate,
          cur.crf,
          cur.preferredChannel,
        ].some((v) => v !== "" && v !== undefined)
          ? `|qp=${cur.qualityPreset}|mp=${cur.megapixels}|st=${cur.steps}|tr=${cur.transitionStep}|lw=${cur.lowresScale}|sh=${cur.shift}|fps=${cur.frameRate}|crf=${cur.crf}|ch=${cur.preferredChannel}`
          : "";
        if (cur.audio || cur.workflow || paramSig) {
          const sfx = `|audio=${cur.audio || ""}|wf=${cur.workflow || ""}${paramSig}`;
          legStr += sfx;
          legStrCrlf += sfx;
        }
        cur.legacyHash = md5Hash(legStr);
        cur.legacyHashCrlf = md5Hash(legStrCrlf);
        proj.segments.push(cur);
      }
    }
  };

  const cleanMetaLine = (rawLn) =>
    String(rawLn || "")
      .replace(/^[\s>*\-•]+/, "")
      .replace(/[*`]+/g, "")
      .trim();

  for (const ln of rawText.split("\n")) {
    let mSeg = ln.match(/^\s*#{2,3}\s+(?:段\s*|第\s*|Segment\s*)?([0-9A-Za-z_\-]+)/i);
    if (!mSeg) mSeg = ln.match(/^##\s+(\S+)/);
    if (mSeg) {
      finishCur();
      const segId = mSeg[1].trim().replace(/[段:：]+$/, "");
      cur = {
        name: segId,
        duration: 0,
        images: [],
        audio: "",
        workflow: "",
        qualityPreset: "",
        megapixels: "",
        steps: "",
        transitionStep: "",
        lowresScale: "",
        shift: "",
        frameRate: "",
        crf: "",
        preferredChannel: "",
        flowModel: "",
        flowResolution: "",
        prompt: "",
        hash: "",
      };
      bodyLines = [];
      inHead = true;
      continue;
    }
    if (!cur) {
      const mTitle = ln.match(/^\s*#\s+(.+)$/);
      const cleanLn = cleanMetaLine(ln);
      const mImg = cleanLn.match(/^(?:图片文件夹|图片目录|素材文件夹|Image\s*Folder|Image\s*Dir)\s*[:：]\s*(.+)$/i);
      const mOut = cleanLn.match(/^(?:输出文件夹|输出目录|成片文件夹|Output\s*Folder|Output\s*Dir)\s*[:：]\s*(.+)$/i);
      const mWf = cleanLn.match(/^(?:工作流|Workflow)\s*[:：]\s*(.+)$/i);
      const mAuto = cleanLn.match(/^(?:自动跑|Auto\s*Run)\s*[:：]\s*(否|不|关|no|off|false)/i);
      if (mTitle && !proj.title) proj.title = mTitle[1].trim();
      else if (mImg) proj.imageDir = normalizeOsPath(mImg[1]);
      else if (mOut) proj.outputDir = normalizeOsPath(mOut[1]);
      else if (mWf) proj.workflow = mWf[1].trim();
      else if (mAuto) proj.autoRun = false;
      else applyParamMetaLine(proj, cleanLn);
      continue;
    }
    if (inHead) {
      const cleanLn = cleanMetaLine(ln);
      const mDur = cleanLn.match(/^(?:时长|Duration)\s*[:：]\s*(\d+)/i);
      const mPics = cleanLn.match(/^(?:图片|参考图|Images?|Pictures?)\s*[:：]\s*(.+)$/i);
      const mAud = cleanLn.match(/^(?:音频|驱动音频|歌曲|Audio)\s*[:：]\s*(.+)$/i);
      const mSwf = cleanLn.match(/^(?:工作流|Workflow)\s*[:：]\s*(.+)$/i);
      if (mDur) {
        cur.duration = parseInt(mDur[1], 10);
        continue;
      }
      if (mPics) {
        cur.images = mPics[1]
          .split(/\s*[|｜,]\s*|(?<=\.(?:png|jpe?g|webp|bmp|gif|svg))\s*[，、;；]\s*/i)
          .map((x) => x.trim().replace(/^["']+|["']+$/g, ""))
          .filter(Boolean);
        continue;
      }
      if (mAud) {
        cur.audio = mAud[1].trim().replace(/^["']+|["']+$/g, "");
        continue;
      }
      if (mSwf) {
        cur.workflow = mSwf[1].trim();
        continue;
      }
      if (applyParamMetaLine(cur, cleanLn)) {
        continue;
      }
      if (ln.trim() === "" || /^\s*---\s*$/.test(ln)) continue;
      inHead = false;
    }
    bodyLines.push(ln);
  }
  finishCur();
  return proj;
}

module.exports = {
  testSafeName,
  testSafeRel,
  normalizeOsPath,
  resolveAssetFile,
  parseSecToken,
  parseAudioSpec,
  parseWavInfo,
  getAudioDurationSec,
  sliceWavFile,
  splitList,
  inspectSegmentPrompt,
  isHappyWanPrompt,
  normalizePresetKeyword,
  normalizeChannelKeyword,
  parsePromptFile,
};
