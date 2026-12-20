"use strict";

/**
 * 标准 RFC 6238 TOTP 引擎单元测试（含 RFC 官方测试向量校验）
 */

const assert = require("node:assert/strict");
const { generateTotp, extractSecretFromInput } = require("../main/core/totp_engine.cjs");

// RFC 6238 Appendix B 官方 SHA-1 测试密钥："12345678901234567890" -> Base32: GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ
const RFC_SHA1_SECRET = "GEZD GNBV GY3T QOJQ GEZD GNBV GY3T QOJQ";

// t = 59s -> 8位官方值 94287082 -> 6位应为 287082
const r59 = generateTotp(RFC_SHA1_SECRET, { nowMs: 59 * 1000, digits: 6 });
assert.equal(r59.ok, true);
assert.equal(r59.code, "287082");
assert.equal(r59.formatted, "287 082");
assert.equal(r59.remainingSec, 1);

// t = 1111111109s -> 8位官方值 07081804 -> 6位应为 081804
const r2 = generateTotp(RFC_SHA1_SECRET, { nowMs: 1111111109 * 1000, digits: 6 });
assert.equal(r2.ok, true);
assert.equal(r2.code, "081804");

// 支持 otpauth://totp/ 链接自动提取密钥
const extracted = extractSecretFromInput("otpauth://totp/Google:alice@gmail.com?secret=juw6o55dp6i33qu4&issuer=Google");
assert.equal(extracted, "JUW6O55DP6I33QU4");

// 非法字符应返回可读错误而不抛异常
const bad = generateTotp("INVALID!@#$");
assert.equal(bad.ok, false);

console.log("PASS: totp_engine.test.cjs (RFC 6238 vectors & otpauth parsing 0 Error)");
