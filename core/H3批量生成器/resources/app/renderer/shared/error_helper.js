// ==================== 统一中文友好报错 + 小叹号详情日志弹窗 + 一键复制模块 ====================
(() => {
  const MAX_RECORDS = 120;
  const ERROR_STORE = new Map();
  let _seq = 1;
  let _styleInjected = false;

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function injectStyles() {
    if (_styleInjected || typeof document === "undefined") return;
    _styleInjected = true;
    const style = document.createElement("style");
    style.id = "h3-err-helper-style";
    style.textContent = `
      .h3-err-inline-wrap {
        display: inline-flex; align-items: center; gap: 5px; max-width: 100%; min-width: 0;
      }
      .h3-err-inline-text {
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1;
      }
      .h3-err-info-btn {
        display: inline-flex; align-items: center; justify-content: center;
        width: 17px; height: 17px; min-width: 17px; border-radius: 999px;
        border: 1px solid currentColor; background: transparent; color: var(--red, #ef4444);
        font-size: 11px; font-weight: 800; line-height: 1; padding: 0; cursor: pointer;
        opacity: 0.85; flex-shrink: 0; transition: transform 120ms ease, opacity 120ms ease, background 120ms ease;
      }
      .h3-err-info-btn:hover {
        opacity: 1; transform: scale(1.08);
        background: color-mix(in srgb, var(--red, #ef4444) 16%, transparent);
      }
      .h3-err-modal-box {
        width: min(640px, 92vw); max-height: 82vh;
        display: flex; flex-direction: column;
      }
      .h3-err-summary-card {
        padding: 12px 14px; border-radius: 10px;
        background: color-mix(in srgb, var(--red, #ef4444) 9%, var(--panel-2, #222));
        border: 1px solid color-mix(in srgb, var(--red, #ef4444) 28%, var(--line, #333));
        display: flex; flex-direction: column; gap: 6px;
      }
      .h3-err-summary-title {
        font-size: 14px; font-weight: 800; color: var(--text, #eee); line-height: 1.5;
      }
      .h3-err-summary-tip {
        font-size: 12.5px; color: var(--muted, #9aa3b2); line-height: 1.6;
      }
      .h3-err-log-pre {
        margin: 0; padding: 12px; border-radius: 8px;
        background: var(--bg, #111); border: 1px solid var(--line-soft, #2c313c);
        color: var(--text, #e5e7eb); font-family: Consolas, Monaco, monospace;
        font-size: 12px; line-height: 1.58; white-space: pre-wrap; word-break: break-all;
        max-height: 36vh; overflow: auto; user-select: text;
      }
    `;
    document.head.appendChild(style);
  }

  // 常见英文/底层技术报错 -> 中文大白话 + 解决建议
  const RULES = [
    {
      re: /ECONNREFUSED|ERR_CONNECTION_REFUSED|connection refused/i,
      zh: "无法连接到本地或云端服务",
      tip: "请确认对应的服务（如代理、ComfyUI 或网关）已经启动，且地址和端口填写正确。",
    },
    {
      re: /ETIMEDOUT|ESOCKETTIMEDOUT|ERR_TIMED_OUT|timeout|timed out|AbortError/i,
      zh: "网络连接超时",
      tip: "当前网络或代理响应过慢，请检查网络/梯子是否畅通，或稍后重试。",
    },
    {
      re: /ENOTFOUND|ERR_NAME_NOT_RESOLVED|EAI_AGAIN|fetch failed|Failed to fetch|network error|ECONNRESET|socket hang up|ERR_PROXY|ERR_CONNECTION/i,
      zh: "网络连接中断或代理异常",
      tip: "请检查电脑网络和代理软件（VPN）是否正常开启，再重新试一次。",
    },
    {
      re: /\b401\b|\b403\b|unauthorized|forbidden|invalid.{0,12}(api.?key|token|auth)|token.{0,12}expired|session.{0,12}expired|cookie|not logged in|login required/i,
      zh: "账号登录已失效或密钥设置不正确",
      tip: "请检查 API Key 是否填对，或重新打开对应平台窗口登录账号并同步登录态。",
    },
    {
      re: /\b429\b|too many requests|rate.?limit|quota|insufficient|balance|credit|余额不足|点数不足|配额/i,
      zh: "账号额度不足或请求过于频繁",
      tip: "请检查该账号的点数/余额是否充足，或者等待几分钟后再继续跑。",
    },
    {
      re: /content.?policy|safety|nsfw|violat|moderation|sensitive|blocked by|敏感|违规|审核未通过/i,
      zh: "内容触发了平台安全审核",
      tip: "提示词或参考图里可能有平台敏感内容，建议调整描述词或更换图片后重试。",
    },
    {
      re: /ENOENT|no such file|file not found|cannot find|路径不存在|找不到文件|目录不存在/i,
      zh: "找不到指定的文件或文件夹",
      tip: "请检查路径设置是否正确，确认对应图片、提示词或项目文件没有被移动或删除。",
    },
    {
      re: /EACCES|EPERM|EBUSY|permission denied|access denied|resource busy/i,
      zh: "文件被占用或没有读写权限",
      tip: "请先关闭正在打开该文件/文件夹的其他软件，再重试一次。",
    },
    {
      re: /ENOSPC|no space left|disk full/i,
      zh: "硬盘剩余空间不足",
      tip: "请先清理磁盘空间或更换保存目录后再试。",
    },
    {
      re: /CUDA out of memory|out of memory|\bOOM\b|显存不足/i,
      zh: "显卡显存不足",
      tip: "请先点击「清理显存」，或降低分辨率/减少并发数量后再试。",
    },
    {
      re: /target closed|browser has been closed|page has been closed|protocol error|playwright|chromium|executable doesn't exist|chrome/i,
      zh: "浏览器窗口未就绪或已意外关闭",
      tip: "请不要在运行中途手动关闭浏览器窗口；在设置中核对 Chrome 路径后重新打开即可。",
    },
    {
      re: /\b500\b|\b502\b|\b503\b|\b504\b|bad gateway|service unavailable|internal server error|overloaded/i,
      zh: "云端服务器暂时繁忙",
      tip: "这是对方平台临时波动，不是你的设置问题，稍等一两分钟重试即可。",
    },
    {
      re: /Unexpected token|JSON\.parse|is not valid JSON|SyntaxError/i,
      zh: "服务器返回的数据格式异常",
      tip: "通常是网络波动、代理拦截或账号掉登录导致，请检查网络和登录状态后重试。",
    },
  ];

  function extractPrefixZh(rawStr) {
    const m = String(rawStr || "").match(/^([\u4e00-\u9fa5A-Za-z0-9\s/（）()·]{2,20}?失败|[\u4e00-\u9fa5A-Za-z0-9\s/（）()·]{2,20}?出错)[：:]\s*(.+)$/);
    if (m) return { prefix: m[1].trim(), detail: m[2].trim() };
    return { prefix: "", detail: String(rawStr || "").trim() };
  }

  function hasHeavyEnglishOrTech(text) {
    const s = String(text || "");
    const enWords = (s.match(/[A-Za-z]{3,}/g) || []).length;
    const zhChars = (s.match(/[\u4e00-\u9fa5]/g) || []).length;
    if (/Error:|Exception|TypeError|ReferenceError|http:\/\/|https:\/\/|at\s+\S+\s*\(|ENOENT|ECONN|ERR_/i.test(s)) return true;
    return enWords >= 4 && enWords * 2 > zhChars;
  }

  function humanizeError(rawInput, context = "") {
    const raw = String(rawInput == null ? "" : rawInput).trim() || "未知错误";
    const { prefix, detail } = extractPrefixZh(raw);

    for (const rule of RULES) {
      if (rule.re.test(raw)) {
        const title = prefix ? `${prefix}：${rule.zh}` : rule.zh;
        return { title, tip: rule.tip, raw, context: String(context || ""), matched: true };
      }
    }

    // 若后端已给出清晰中文说明但前面带了技术错误码前缀（如 DOM_CHANGED: / AUTH_REQUIRED:），直接去掉前缀展示中文原因
    const strippedCode = raw.replace(/^(?:DOM_CHANGED|AUTH_REQUIRED|NO_CREDITS|CAPTCHA_REQUIRED|RATE_LIMITED|RUNTIME_ERROR|FLOW_TIMEOUT|FLOW_CDP_BUSY|FLOW_COOKIE_EXPIRED)[：:]\s*/i, "").trim();
    if (strippedCode !== raw && /[\u4e00-\u9fa5]{4,}/.test(strippedCode)) {
      return {
        title: strippedCode.length > 72 ? `${strippedCode.slice(0, 70)}…` : strippedCode,
        tip: "如需查看完整技术细节，可点击展开或复制完整日志。",
        raw,
        context: String(context || ""),
        matched: true,
      };
    }

    if (hasHeavyEnglishOrTech(detail || raw)) {
      const title = prefix
        ? `${prefix}（可能是配置或网络异常）`
        : "操作未能完成（可能是设置或网络异常）";
      return {
        title,
        tip: "请先核对相关路径、账号登录与网络设置；如仍无法解决，可点下方「一键复制完整日志」发给 AI 或技术人员排查。",
        raw,
        context: String(context || ""),
        matched: false,
      };
    }

    // 本身已经是简洁中文，保留中文并去掉多余技术前缀
    const cleanZh = raw.replace(/^(?:Error|IPC\s*Error|Exception)[：:]\s*/i, "").trim();
    return {
      title: cleanZh.length > 56 ? cleanZh.slice(0, 56) + "…" : cleanZh,
      tip: "如需进一步排查，可复制下方完整错误日志发给 AI 或技术人员。",
      raw,
      context: String(context || ""),
      matched: false,
    };
  }

  function recordError(rawInput, context = "") {
    const info = humanizeError(rawInput, context);
    // 相同原始错误短时间内复用已有记录，避免刷屏重复写日志
    for (const [id, rec] of ERROR_STORE.entries()) {
      if (rec.raw === info.raw && rec.context === info.context) {
        rec.time = new Date().toLocaleString("zh-CN", { hour12: false });
        return { id, ...rec };
      }
    }
    const id = `err_${Date.now().toString(36)}_${_seq++}`;
    const time = new Date().toLocaleString("zh-CN", { hour12: false });
    const rec = {
      id,
      time,
      title: info.title,
      tip: info.tip,
      raw: info.raw,
      context: info.context,
    };
    ERROR_STORE.set(id, rec);
    if (ERROR_STORE.size > MAX_RECORDS) {
      const firstKey = ERROR_STORE.keys().next().value;
      ERROR_STORE.delete(firstKey);
    }
    // 静默同步写入主进程运行日志
    try {
      if (typeof window !== "undefined" && window.h3Studio && typeof window.h3Studio.recordRuntimeError === "function") {
        window.h3Studio.recordRuntimeError({
          level: "ERR_DETAIL",
          message: `[${info.context || "工作台"}] ${info.title} | 原始信息: ${info.raw}`,
        });
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("error_helper.js:recordError", _swallowErr); }
    return rec;
  }

  function buildCopyableLog(rec) {
    const ver = (typeof document !== "undefined" && document.getElementById("appVersionBadge")?.textContent) || "";
    const drama = (typeof document !== "undefined" && document.getElementById("curProjTitle")?.textContent) || "";
    return [
      "===== 视频工作台 Pro · 错误诊断日志 =====",
      `时间：${rec.time}`,
      ver ? `版本：${ver.trim()}` : "",
      drama ? `当前剧目：${drama.trim()}` : "",
      rec.context ? `发生位置：${rec.context}` : "",
      `中文原因：${rec.title}`,
      `排查建议：${rec.tip}`,
      "----- 详细原始错误 -----",
      rec.raw,
    ]
      .filter(Boolean)
      .join("\n");
  }

  function openModal(errId) {
    injectStyles();
    const rec = ERROR_STORE.get(errId);
    if (!rec || typeof document === "undefined") return;
    let modal = document.getElementById("h3FriendlyErrModal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "h3FriendlyErrModal";
      modal.className = "modal-backdrop";
      modal.onclick = (e) => {
        if (e.target === modal) modal.style.display = "none";
      };
      document.body.appendChild(modal);
    }
    const logText = buildCopyableLog(rec);
    modal.innerHTML = `
      <div class="modal-card h3-err-modal-box" onclick="event.stopPropagation()">
        <div class="modal-header">
          <div class="modal-title-group">
            <div>
              <h3 class="modal-title-text">错误原因与详细日志</h3>
              <div class="modal-sub-text">${esc(rec.context ? `${rec.context} · ${rec.time}` : rec.time)}</div>
            </div>
          </div>
          <button type="button" class="modal-close-btn" id="h3ErrModalCloseBtn" title="关闭">✕</button>
        </div>
        <div class="modal-body" style="padding:14px 18px;display:flex;flex-direction:column;gap:12px;overflow:auto;">
          <div class="h3-err-summary-card">
            <div class="h3-err-summary-title">${esc(rec.title)}</div>
            <div class="h3-err-summary-tip">💡 建议：${esc(rec.tip)}</div>
          </div>
          <div style="font-size:12px;color:var(--muted,#9aa3b2);font-weight:700;">详细错误日志（已自动记录到运行日志，可复制发给 AI 或技术人员）：</div>
          <pre class="h3-err-log-pre" id="h3ErrModalLogPre">${esc(logText)}</pre>
        </div>
        <div class="modal-footer" style="justify-content:space-between;gap:10px;">
          <span id="h3ErrCopyHint" style="font-size:12px;color:var(--green,#22c55e);"></span>
          <div style="display:flex;gap:8px;">
            <button type="button" class="btn btn-primary" id="h3ErrCopyBtn">📋 复制详细日志（发给 AI / 问人）</button>
            <button type="button" class="btn" id="h3ErrModalOkBtn">关闭</button>
          </div>
        </div>
      </div>
    `;
    const close = () => { modal.style.display = "none"; };
    modal.querySelector("#h3ErrModalCloseBtn").onclick = close;
    modal.querySelector("#h3ErrModalOkBtn").onclick = close;
    modal.querySelector("#h3ErrCopyBtn").onclick = async () => {
      const hintEl = modal.querySelector("#h3ErrCopyHint");
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(logText);
        } else {
          const ta = document.createElement("textarea");
          ta.value = logText;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
        }
        if (hintEl) hintEl.textContent = "✅ 已复制完整日志，直接粘贴即可";
      } catch {
        if (hintEl) hintEl.textContent = "请手动选中上方日志按 Ctrl+C 复制";
      }
    };
    modal.style.display = "flex";
  }

  function renderBadgeHtml(rawInput, context = "") {
    injectStyles();
    const rec = recordError(rawInput, context);
    return {
      rec,
      badgeHtml: `<button type="button" class="h3-err-info-btn" title="查看详细错误日志并复制" onclick="event.stopPropagation();window.H3ErrorHelper&&window.H3ErrorHelper.openModal('${esc(rec.id)}')">!</button>`,
    };
  }

  if (typeof window !== "undefined") {
    window.H3ErrorHelper = {
      humanizeError,
      recordError,
      openModal,
      renderBadgeHtml,
      getRecord: (id) => ERROR_STORE.get(id) || null,
    };
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { humanizeError, recordError, buildCopyableLog };
  }
})();
