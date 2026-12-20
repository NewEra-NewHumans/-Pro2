// ==================== 被忽略错误的统一记录点（26.12.09） ====================
// 界面代码里原本 100 多处 `catch {}` 出错不留痕；现在统一调用 __swallow(位置, 错误)：
// 同一位置 60 秒内只上报一次，转给主进程写进 %APPDATA%\H3批量生成器\logs\诊断日志_已忽略错误.log，
// 同时在开发者工具控制台留一条 debug。只记录，不改变原来"出错也继续"的流程。
(function installSwallow() {
  var last = Object.create(null);
  window.__swallow = function (scope, err) {
    try {
      var key = String(scope || "unknown");
      var now = Date.now();
      if (last[key] && now - last[key] < 60000) return;
      last[key] = now;
      var msg = err && (err.stack || err.message) ? String(err.stack || err.message) : String(err);
      if (window.console && console.debug) console.debug("[已忽略的错误]", key, msg);
      if (window.h3Studio && typeof window.h3Studio.reportSwallowed === "function") {
        window.h3Studio.reportSwallowed(key, msg.slice(0, 600));
      }
    } catch (_ignored) {
      // 记录器自身绝不能抛错
    }
  };
})();

// ==================== 共享基础工具函数 (extracted from index.html) ====================
function escapeAttr(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlText(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function openNonBlockingDialog({ title, subtitle = "", message = "", inputValue = null, confirmText = "确认", danger = false, onConfirm }) {
  let modal = document.getElementById("h3SharedDialogModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "h3SharedDialogModal";
    modal.className = "modal-backdrop";
    modal.onclick = (e) => {
      if (e.target === modal) modal.style.display = "none";
    };
    document.body.appendChild(modal);
  }
  const hasInput = inputValue !== null && inputValue !== undefined;
  const confirmStyle = danger
    ? "background:var(--red);color:#fff;border-color:var(--red);font-weight:700;"
    : "font-weight:700;";
  modal.innerHTML = `
    <div class="modal-card" style="width:440px;max-width:92vw;" onclick="event.stopPropagation()">
      <div class="modal-header">
        <div class="modal-title-group">
          <div>
            <h3 class="modal-title-text">${escapeHtmlText(title || "操作确认")}</h3>
            ${subtitle ? `<div class="modal-sub-text">${escapeHtmlText(subtitle)}</div>` : ""}
          </div>
        </div>
        <button type="button" class="modal-close-btn" id="h3SharedDialogCloseBtn">✕</button>
      </div>
      <div class="modal-body" style="padding:16px 20px;font-size:13px;line-height:1.6;color:var(--text);white-space:pre-line;">
        ${escapeHtmlText(message)}
        ${hasInput ? `<input id="h3SharedDialogInput" class="input" style="width:100%;margin-top:10px;box-sizing:border-box;" value="${escapeAttr(inputValue)}" />` : ""}
      </div>
      <div class="modal-footer" style="justify-content:flex-end;gap:10px;">
        <button type="button" class="btn" id="h3SharedDialogCancelBtn">取消</button>
        <button type="button" class="btn ${danger ? "btn-danger" : "btn-primary"}" style="${confirmStyle}" id="h3SharedDialogOkBtn">${escapeHtmlText(confirmText)}</button>
      </div>
    </div>
  `;
  const close = () => { modal.style.display = "none"; };
  modal.querySelector("#h3SharedDialogCloseBtn").onclick = close;
  modal.querySelector("#h3SharedDialogCancelBtn").onclick = close;
  modal.querySelector("#h3SharedDialogOkBtn").onclick = async () => {
    const val = hasInput ? modal.querySelector("#h3SharedDialogInput").value : true;
    close();
    if (typeof onConfirm === "function") await onConfirm(val);
  };
  modal.style.display = "flex";
  if (hasInput) {
    const inp = modal.querySelector("#h3SharedDialogInput");
    setTimeout(() => { try { inp.focus(); inp.select(); } catch (_swallowErr) { typeof __swallow === "function" && __swallow("utils.js:openNonBlockingDialog", _swallowErr); } }, 30);
  }
}

