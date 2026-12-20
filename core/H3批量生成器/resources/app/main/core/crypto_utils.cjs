"use strict";

/**
 * 跨平台密钥与 Cookie 加解密安全底座
 * 兼容 Windows PowerShell DPAPI + Electron safeStorage + macOS
 */

const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

function createCryptoUtils({ safeStorage }) {
  const dpapiCache = new Map();
  const _dpapiFailedSet = new Set();

  function decryptBatchWindowsDpapi(hexList) {
    const uncached = [
      ...new Set(
        hexList.filter(
          (h) => h && typeof h === "string" && h.length >= 64 && /^[0-9a-fA-F]+$/.test(h) && !dpapiCache.has(h) && !_dpapiFailedSet.has(h)
        )
      ),
    ];
    if (!uncached.length || process.platform !== "win32") return;
    try {
      const psScript = `
        $raw = [Console]::In.ReadToEnd()
        $items = $raw.Split('|')
        foreach ($h in $items) {
          $t = $h.Trim()
          if (-not $t) { continue }
          try {
            $sec = ConvertTo-SecureString $t
            $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
            $plain = [Runtime.InteropServices.Marshal]::PtrToStringUni($bstr)
            [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
            $b64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($plain))
            Write-Output "$t=$b64"
          } catch {}
        }
      `;
      const out = execFileSync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", psScript],
        { input: uncached.join("|"), encoding: "utf8", windowsHide: true, timeout: 15000, maxBuffer: 32 * 1024 * 1024 }
      );
      for (const line of out.split(/\r?\n/)) {
        const eq = line.indexOf("=");
        if (eq > 0) {
          const k = line.slice(0, eq).trim();
          const b64 = line.slice(eq + 1).trim();
          if (k && b64) {
            try {
              const plain = Buffer.from(b64, "base64").toString("utf8");
              if (plain) dpapiCache.set(k, plain);
            } catch {}
          }
        }
      }
    } catch {}
    for (const h of uncached) {
      if (!dpapiCache.has(h)) _dpapiFailedSet.add(h);
    }
  }

  function decryptStoredKey(stored) {
    if (!stored) return "";
    const s = String(stored).trim();
    if (!s) return "";
    if (s.startsWith("safe:")) {
      try {
        if (safeStorage && safeStorage.isEncryptionAvailable()) {
          return safeStorage.decryptString(Buffer.from(s.slice(5), "base64"));
        }
      } catch {}
    }
    if (s.startsWith("mac_b64:")) {
      try {
        return Buffer.from(s.slice(8), "base64").toString("utf8");
      } catch {
        return "";
      }
    }
    if (s.length >= 64 && /^[0-9a-fA-F]+$/.test(s)) {
      return dpapiCache.get(s) || "";
    }
    return s;
  }

  function encryptKeyForStorage(plain) {
    if (!plain) return "";
    const s = String(plain).trim();
    for (const [hex, val] of dpapiCache.entries()) {
      if (val === s) return hex;
    }
    if (process.platform === "win32") {
      try {
        const b64 = Buffer.from(s, "utf8").toString("base64");
        const ps = `
          $b64 = [Console]::In.ReadToEnd().Trim()
          $p = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64))
          $sec = ConvertTo-SecureString $p -AsPlainText -Force
          $hex = ConvertFrom-SecureString $sec
          Write-Output $hex
        `;
        const hex = execFileSync(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", ps],
          { input: b64, encoding: "utf8", windowsHide: true, timeout: 4000 }
        ).trim();
        if (hex && hex.length >= 64) {
          dpapiCache.set(hex, s);
          return hex;
        }
      } catch {}
    }
    try {
      if (safeStorage && safeStorage.isEncryptionAvailable()) {
        return "safe:" + safeStorage.encryptString(s).toString("base64");
      }
    } catch {}
    return "mac_b64:" + Buffer.from(s, "utf8").toString("base64");
  }

  function protectCookieForDisk(plain) {
    const s = String(plain || "").trim();
    if (!s || process.platform !== "win32" || s.startsWith("dpapi:")) return s;
    for (const [hex, val] of dpapiCache.entries()) {
      if (val === s) return "dpapi:" + hex;
    }
    try {
      const b64 = Buffer.from(s, "utf8").toString("base64");
      const ps = `
          $b64 = [Console]::In.ReadToEnd().Trim()
          $p = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($b64))
          $sec = ConvertTo-SecureString $p -AsPlainText -Force
          $hex = ConvertFrom-SecureString $sec
          Write-Output $hex
        `;
      const hex = execFileSync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", ps],
        { input: b64, encoding: "utf8", windowsHide: true, timeout: 6000 }
      ).trim();
      if (hex && hex.length >= 64 && /^[0-9a-fA-F]+$/.test(hex)) {
        dpapiCache.set(hex, s);
        return "dpapi:" + hex;
      }
    } catch {}
    return s;
  }

  function unprotectCookieFromDisk(stored) {
    const s = String(stored || "").trim();
    if (!s.startsWith("dpapi:")) return s;
    const hex = s.slice(6);
    if (!dpapiCache.has(hex)) decryptBatchWindowsDpapi([hex]);
    return dpapiCache.get(hex) || "";
  }

  function maskKey(k) {
    if (!k || k.length <= 8) return "****";
    return `${k.slice(0, 4)}****${k.slice(-4)}`;
  }

  function md5Hash(text) {
    return crypto.createHash("md5").update(String(text), "utf8").digest("hex").toUpperCase();
  }

  return {
    dpapiCache,
    decryptBatchWindowsDpapi,
    decryptStoredKey,
    encryptKeyForStorage,
    protectCookieForDisk,
    unprotectCookieFromDisk,
    maskKey,
    md5Hash,
  };
}

module.exports = { createCryptoUtils };
