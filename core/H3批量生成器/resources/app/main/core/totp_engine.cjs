"use strict";

/**
 * 标准 RFC 6238 TOTP（基于时间的一次性密码 / 2FA 身份验证器）纯本地离线引擎
 * - 零外网请求、零第三方依赖，仅使用 Node.js 原生 crypto (HMAC-SHA1)
 * - 支持带空格/大小写的 Base32 密钥，也支持直接粘贴 otpauth://totp/... 二维码链接
 */

const crypto = require("node:crypto");

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function extractSecretFromInput(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^otpauth:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      const sec = u.searchParams.get("secret") || "";
      if (sec) return cleanBase32Secret(sec);
    } catch {}
  }
  return cleanBase32Secret(s);
}

function cleanBase32Secret(raw) {
  return String(raw || "")
    .toUpperCase()
    .replace(/[\s\-_]+/g, "")
    .replace(/=+$/g, "");
}

function decodeBase32(rawSecret) {
  const clean = extractSecretFromInput(rawSecret);
  if (!clean) throw new Error("密钥不能为空");

  let bits = 0;
  let value = 0;
  const out = [];

  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) {
      throw new Error(`包含非法的 Base32 字符: ${clean[i]}`);
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  if (out.length === 0) throw new Error("密钥长度不足");
  return Buffer.from(out);
}

function generateTotp(rawSecret, { step = 30, digits = 6, nowMs = Date.now(), algorithm = "sha1" } = {}) {
  const secretClean = extractSecretFromInput(rawSecret);
  if (!secretClean) {
    return { ok: false, error: "请输入安全密钥 (Secret Key)" };
  }
  let keyBuf;
  try {
    keyBuf = decodeBase32(secretClean);
  } catch (e) {
    return { ok: false, error: e.message || "密钥格式不正确" };
  }

  const period = Math.max(1, Number(step) || 30);
  const digitCount = Math.min(8, Math.max(6, Number(digits) || 6));
  const epochSec = Math.floor((Number(nowMs) || Date.now()) / 1000);
  const counter = Math.floor(epochSec / period);
  const elapsed = epochSec % period;
  const remainingSec = period - elapsed;
  const progressPct = Math.max(0, Math.min(100, (remainingSec / period) * 100));

  const counterBuf = Buffer.alloc(8);
  const hi = Math.floor(counter / 0x100000000);
  const lo = counter >>> 0;
  counterBuf.writeUInt32BE(hi, 0);
  counterBuf.writeUInt32BE(lo, 4);

  const hmac = crypto.createHmac(algorithm, keyBuf).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const mod = Math.pow(10, digitCount);
  const code = String(binary % mod).padStart(digitCount, "0");
  const formatted = digitCount === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;

  return {
    ok: true,
    code,
    formatted,
    remainingSec,
    step: period,
    progressPct,
  };
}

module.exports = {
  extractSecretFromInput,
  cleanBase32Secret,
  decodeBase32,
  generateTotp,
};
