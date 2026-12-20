"use strict";

/**
 * 离线 2FA 身份验证器小工具（RFC 6238 TOTP · 纯 WebCrypto 本地算码，零外网请求）
 * - 复刻极简高颜值卡片：锁图标 + 密钥框 + 大号等宽蓝紫 6 位码（点击复制）+ 动态刷新倒计时进度条
 * - 支持直接粘贴带空格 Base32 密钥或 otpauth://totp/... 链接
 * - 支持保存多条常用密钥快捷切换（本地 localStorage，原位两步删除，零 alert/confirm）
 */

(function () {
  const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const STORAGE_KEY_SAVED = "h3_sandbox_totp_saved_v1";
  const STORAGE_KEY_LAST = "h3_sandbox_totp_last_secret_v1";

  let tickTimer = null;
  let currentSecret = "";
  let currentCode = "";
  let armedDeleteIdx = -1;
  let armedDeleteTimer = null;

  function toast(msg, type = "info") {
    if (typeof window.showToast === "function") window.showToast(msg, type);
  }

  function escHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function extractSecret(raw) {
    const s = String(raw || "").trim();
    if (!s) return "";
    if (/^otpauth:\/\//i.test(s)) {
      try {
        const u = new URL(s);
        const sec = u.searchParams.get("secret") || "";
        if (sec) return sec.toUpperCase().replace(/[\s\-_]+/g, "").replace(/=+$/g, "");
      } catch {}
    }
    return s.toUpperCase().replace(/[\s\-_]+/g, "").replace(/=+$/g, "");
  }

  function decodeBase32Bytes(clean) {
    let bits = 0;
    let val = 0;
    const bytes = [];
    for (let i = 0; i < clean.length; i++) {
      const idx = BASE32.indexOf(clean[i]);
      if (idx === -1) throw new Error(`包含非法字符: ${clean[i]}`);
      val = (val << 5) | idx;
      bits += 5;
      if (bits >= 8) {
        bytes.push((val >>> (bits - 8)) & 0xff);
        bits -= 8;
      }
    }
    if (!bytes.length) throw new Error("密钥过短");
    return new Uint8Array(bytes);
  }

  async function computeTotpWeb(rawSecret, step = 30) {
    const clean = extractSecret(rawSecret);
    if (!clean) return { ok: false, empty: true };
    let keyBytes;
    try {
      keyBytes = decodeBase32Bytes(clean);
    } catch (e) {
      return { ok: false, error: e.message || "密钥格式有误" };
    }
    const nowMs = Date.now();
    const epochSec = Math.floor(nowMs / 1000);
    const counter = Math.floor(epochSec / step);
    const remainingExact = step - ((nowMs / 1000) % step);
    const remainingSec = Math.max(1, Math.ceil(remainingExact));
    const progressPct = Math.max(0, Math.min(100, (remainingExact / step) * 100));

    const counterBuf = new ArrayBuffer(8);
    const view = new DataView(counterBuf);
    view.setUint32(0, Math.floor(counter / 0x100000000), false);
    view.setUint32(4, counter >>> 0, false);

    const cryptoKey = await window.crypto.subtle.importKey(
      "raw",
      keyBytes,
      { name: "HMAC", hash: "SHA-1" },
      false,
      ["sign"]
    );
    const sig = new Uint8Array(await window.crypto.subtle.sign("HMAC", cryptoKey, counterBuf));
    const offset = sig[sig.length - 1] & 0x0f;
    const bin =
      ((sig[offset] & 0x7f) << 24) |
      ((sig[offset + 1] & 0xff) << 16) |
      ((sig[offset + 2] & 0xff) << 8) |
      (sig[offset + 3] & 0xff);
    const code = String(bin % 1000000).padStart(6, "0");
    return {
      ok: true,
      code,
      formatted: `${code.slice(0, 3)} ${code.slice(3)}`,
      remainingSec,
      progressPct,
    };
  }

  function loadSavedList() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY_SAVED) || "[]");
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  }

  function saveList(list) {
    try {
      localStorage.setItem(STORAGE_KEY_SAVED, JSON.stringify(list));
    } catch {}
  }

  function renderSavedChips() {
    const box = document.getElementById("totpSavedList");
    if (!box) return;
    const list = loadSavedList();
    if (!list.length) {
      box.innerHTML = `<span style="font-size:11.5px;color:#64748b;">可将常用 Google 账号 2FA 密钥保存在此一键切换</span>`;
      return;
    }
    box.innerHTML = list
      .map((item, idx) => {
        const active = extractSecret(currentSecret) === extractSecret(item.secret);
        const isArmed = armedDeleteIdx === idx;
        return `
          <span class="totp-saved-chip ${active ? "is-active" : ""}">
            <button type="button" class="totp-saved-pick" onclick="window.TotpToolUI.selectSaved(${idx})">${escHtml(item.label)}</button>
            <button type="button" class="totp-saved-del ${isArmed ? "is-armed" : ""}" title="${isArmed ? "再次点击确认删除" : "删除"}"
              onclick="window.TotpToolUI.removeSaved(${idx})">${isArmed ? "确认" : "×"}</button>
          </span>`;
      })
      .join("");
  }

  async function updateCodeView(force = false) {
    if (!force) {
      if (document.hidden) return;
      const toolsPane = document.getElementById("tab-tools");
      if (toolsPane && !toolsPane.classList.contains("active")) return;
    }
    const codeEl = document.getElementById("totpCodeText");
    const secEl = document.getElementById("totpRemainSec");
    const barEl = document.getElementById("totpProgressFill");
    const boxEl = document.getElementById("totpCodeBox");
    if (!codeEl || !secEl || !barEl) return;

    const res = await computeTotpWeb(currentSecret, 30);
    if (res.ok) {
      currentCode = res.code;
      if (codeEl.textContent !== res.formatted) codeEl.textContent = res.formatted;
      codeEl.classList.remove("is-placeholder", "is-err");
      const secTxt = `${res.remainingSec}s`;
      if (secEl.textContent !== secTxt) secEl.textContent = secTxt;
      const pctTxt = `${res.progressPct.toFixed(1)}%`;
      if (barEl.style.width !== pctTxt) barEl.style.width = pctTxt;
      barEl.classList.toggle("is-urgent", res.remainingSec <= 5);
      if (boxEl && boxEl.title !== "点击一键复制 6 位验证码") boxEl.title = "点击一键复制 6 位验证码";
    } else if (res.empty) {
      currentCode = "";
      if (codeEl.textContent !== "--- ---") codeEl.textContent = "--- ---";
      codeEl.classList.add("is-placeholder");
      codeEl.classList.remove("is-err");
      if (secEl.textContent !== "30s") secEl.textContent = "30s";
      if (barEl.style.width !== "0%") barEl.style.width = "0%";
      barEl.classList.remove("is-urgent");
    } else {
      currentCode = "";
      if (codeEl.textContent !== "密钥有误") codeEl.textContent = "密钥有误";
      codeEl.classList.remove("is-placeholder");
      codeEl.classList.add("is-err");
      if (secEl.textContent !== "--") secEl.textContent = "--";
      barEl.style.width = "0%";
    }
  }

  function mount() {
    const card = document.getElementById("tkTotpAuthenticatorCard");
    if (!card || card.dataset.totpMounted === "1") return;
    card.dataset.totpMounted = "1";

    try {
      currentSecret = localStorage.getItem(STORAGE_KEY_LAST) || "";
    } catch {}

    card.innerHTML = `
      <div class="totp-widget-shell">
        <div class="totp-head">
          <svg class="totp-lock-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="4" y="11" width="16" height="10" rx="2.5"></rect>
            <path d="M8 11V7a4 4 0 0 1 8 0v4"></path>
          </svg>
          <span>身份验证器</span>
          <span class="totp-offline-tag">离线安全</span>
        </div>

        <div class="totp-label-row">
          <label for="totpSecretInput">安全密钥 (Secret Key)</label>
          <button type="button" class="totp-mini-btn" onclick="window.TotpToolUI.saveCurrentSecret()">＋ 存为常用</button>
        </div>
        <input id="totpSecretInput" class="totp-secret-input" type="text"
          placeholder="粘贴 Base32 密钥（如 JUW6 O55D P6I3...）或 otpauth:// 链接"
          value="${escHtml(currentSecret)}"
          autocomplete="off" spellcheck="false" />

        <button type="button" class="totp-code-box" id="totpCodeBox" onclick="window.TotpToolUI.copyCode()">
          <span class="totp-code-text is-placeholder" id="totpCodeText">--- ---</span>
          <span class="totp-copy-hint">点击复制</span>
        </button>

        <div class="totp-timer-row">
          <span>动态刷新倒计时</span>
          <span class="totp-remain-sec" id="totpRemainSec">30s</span>
        </div>
        <div class="totp-progress-track">
          <div class="totp-progress-fill" id="totpProgressFill" style="width:0%"></div>
        </div>

        <div class="totp-saved-list" id="totpSavedList"></div>
      </div>
    `;

    const input = document.getElementById("totpSecretInput");
    if (input) {
      input.addEventListener("input", () => {
        currentSecret = input.value;
        try {
          localStorage.setItem(STORAGE_KEY_LAST, currentSecret);
        } catch {}
        updateCodeView();
        renderSavedChips();
      });
    }

    renderSavedChips();
    updateCodeView();
    if (!tickTimer) {
      tickTimer = setInterval(updateCodeView, 250);
    }
  }

  async function copyCode() {
    if (!currentCode) {
      toast("请先输入有效的安全密钥", "info");
      return;
    }
    try {
      await navigator.clipboard.writeText(currentCode);
      toast(`已复制 2FA 验证码：${currentCode.slice(0, 3)} ${currentCode.slice(3)}`, "success");
    } catch {
      toast(`验证码：${currentCode}`, "info");
    }
  }

  function saveCurrentSecret() {
    const clean = extractSecret(currentSecret);
    if (!clean) {
      toast("请先在上方输入框粘贴密钥再保存", "info");
      return;
    }
    const list = loadSavedList();
    if (list.some((x) => extractSecret(x.secret) === clean)) {
      toast("该密钥已在常用列表中", "info");
      return;
    }
    const label = `密钥 #${list.length + 1} (${clean.slice(0, 4)})`;
    list.push({ label, secret: currentSecret.trim() });
    saveList(list);
    renderSavedChips();
    toast(`已保存到常用列表：${label}`, "success");
  }

  function selectSaved(idx) {
    const list = loadSavedList();
    const item = list[idx];
    if (!item) return;
    currentSecret = item.secret;
    const input = document.getElementById("totpSecretInput");
    if (input) input.value = currentSecret;
    try {
      localStorage.setItem(STORAGE_KEY_LAST, currentSecret);
    } catch {}
    updateCodeView();
    renderSavedChips();
  }

  function removeSaved(idx) {
    if (armedDeleteIdx !== idx) {
      armedDeleteIdx = idx;
      if (armedDeleteTimer) clearTimeout(armedDeleteTimer);
      armedDeleteTimer = setTimeout(() => {
        armedDeleteIdx = -1;
        renderSavedChips();
      }, 3000);
      renderSavedChips();
      return;
    }
    armedDeleteIdx = -1;
    if (armedDeleteTimer) clearTimeout(armedDeleteTimer);
    const list = loadSavedList();
    list.splice(idx, 1);
    saveList(list);
    renderSavedChips();
    toast("已移除常用密钥", "info");
  }

  window.TotpToolUI = {
    mount,
    copyCode,
    saveCurrentSecret,
    selectSaved,
    removeSaved,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", mount);
  } else {
    mount();
  }
})();
