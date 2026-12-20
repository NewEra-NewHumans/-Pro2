(function () {
  const DEFAULT_RELEASE_URL = "https://github.com/NewEra-NewHumans/-Pro2/releases/latest";
  let LAST_UPDATE_INFO = null;

  const escHtml = (s) =>
    String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  function getLocalVer() {
    const stVer = typeof STATE !== "undefined" && STATE && (STATE.version || STATE.appVersion);
    if (stVer) return String(stVer).replace(/^[vV]/, "");
    const el = document.getElementById("settingsVersionText");
    return el ? el.textContent.trim().replace(/^[vV]/, "") : "26.11.12.7";
  }

  function applyUpdateBadges(info) {
    const topBtn = document.getElementById("btnTopUpdateNotice");
    const topTxt = document.getElementById("topUpdateNoticeTxt");
    const corner = document.getElementById("settingsVersionBadge");
    const hasNew = Boolean(info && info.ok === true && info.hasUpdate === true && info.latestVersion);
    if (topBtn) {
      topBtn.style.display = hasNew ? "inline-flex" : "none";
      if (hasNew && topTxt) {
        topTxt.textContent = `发现新版本 v${info.latestVersion}`;
      }
    }
    if (corner) {
      corner.classList.toggle("has-update", hasNew);
    }
  }

  function renderUpdateModal(info, loading) {
    const body = document.getElementById("updateModalBody");
    const dlBtn = document.getElementById("btnOpenUpdateDownload");
    if (!body) return;
    const localVer = (info && info.currentVersion) || getLocalVer();
    if (loading) {
      body.innerHTML = `<div class="update-ver-row"><span>正在连接 GitHub 检查最新版本...</span><span class="update-ver-chip">v${escHtml(localVer)}</span></div>`;
      return;
    }
    if (!info || info.ok !== true) {
      const errMsg = (info && info.error) || "未能连接 GitHub，请检查网络后点「重新检测」";
      body.innerHTML = `
        <div class="update-ver-row">
          <div>
            <div class="update-ver-meta">当前本地版本</div>
            <div class="update-ver-compare"><span class="update-ver-chip">v${escHtml(localVer)}</span></div>
          </div>
          <span class="update-status-pill is-new">⚠️ 暂时查不到更新</span>
        </div>
        <div class="update-notes-box" style="color:var(--muted);">${escHtml(errMsg)}</div>
      `;
      return;
    }

    const remoteVer = info.latestVersion || localVer;
    const hasNew = Boolean(info.hasUpdate);
    const dateBadge = info.updateDate ? `<span class="update-date-tag">${escHtml(info.updateDate)}</span>` : "";
    const statusHtml = hasNew
      ? `<span class="update-status-pill is-new">🔔 发现新版本</span>`
      : info.unconfiguredDoc
      ? `<span class="update-status-pill is-info">ℹ️ 暂无发布信息</span>`
      : `<span class="update-status-pill is-ok">✅ 已是最新版本</span>`;

    const notesList = Array.isArray(info.notes) && info.notes.length
      ? `<ul>${info.notes.map((n) => `<li>${escHtml(n)}</li>`).join("")}</ul>`
      : info.unconfiguredDoc
      ? `<div style="color:var(--muted);">GitHub 上暂时没有发布信息。</div>`
      : `<div style="color:var(--muted);">暂无额外更新说明。</div>`;

    body.innerHTML = `
      <div class="update-ver-row">
        <div style="min-width:0;">
          <div class="update-ver-meta">
            <span>当前版本 → GitHub 最新版本</span>
            ${dateBadge}
          </div>
          <div class="update-ver-compare">
            <span class="update-ver-chip">v${escHtml(localVer)}</span>
            <span style="color:var(--muted);font-weight:600;">→</span>
            <span class="update-ver-chip ${hasNew ? "is-new" : "is-latest"}">v${escHtml(remoteVer)}</span>
          </div>
        </div>
        ${statusHtml}
      </div>
      <div class="update-notes-box">
        <div class="update-notes-head">
          <span>📋 本次更新说明</span>
        </div>
        ${notesList}
      </div>
      <div style="font-size:11.5px;color:var(--muted);padding:8px 11px;border-radius:9px;background:color-mix(in srgb,var(--green) 8%,var(--panel-2));border:1px solid color-mix(in srgb,var(--green) 24%,var(--line-soft));line-height:1.55;">
        🛡️ <b>无损覆盖升级</b>：点下方「一键下载并升级」自动从 GitHub 下载升级包、校验后覆盖安装，<b>100% 保留</b>你的短剧项目、记忆库、知识库与账号登录态；也可手动下载后用「导入升级包」升级。
      </div>
      <div id="updateUpgradeProgressBox" style="display:none;font-size:12px;padding:10px 12px;border-radius:9px;background:var(--panel-2);border:1px solid var(--line-soft);line-height:1.6;"></div>
    `;
    if (dlBtn) {
      const label = dlBtn.querySelector("span");
      if (hasNew && info.canAutoUpdate) {
        dlBtn.style.display = "inline-flex";
        if (label) label.textContent = "⬇️ 一键下载并升级";
        dlBtn.onclick = () => window.oneClickGithubUpdate && window.oneClickGithubUpdate();
      } else if (hasNew) {
        dlBtn.style.display = "inline-flex";
        if (label) label.textContent = "打开 GitHub 下载";
        dlBtn.onclick = () => window.openCloudUpdateDownload && window.openCloudUpdateDownload();
      } else {
        dlBtn.style.display = "none";
      }
    }
  }

  async function checkCloudUpdateNow(manual = false, mockPayload = null) {
    if (manual) renderUpdateModal(LAST_UPDATE_INFO, true);
    try {
      let res = null;
      if (window.h3Studio && typeof window.h3Studio.checkAppUpdate === "function") {
        const reqPayload = Object.assign({ silent: !manual }, mockPayload || {});
        res = await window.h3Studio.checkAppUpdate(reqPayload);
      } else {
        res = { ok: false, currentVersion: getLocalVer(), error: "当前窗口版本较旧，请重启工作台后再检查更新（更新源已切换到 GitHub）" };
      }
      if (res && typeof res === "object" && "hasUpdate" in res) {
        LAST_UPDATE_INFO = res;
        applyUpdateBadges(res);
        if (manual) {
          renderUpdateModal(res, false);
        } else if (res.ok === true && res.hasUpdate === true && res.latestVersion) {
          // 检测到新版本时自动弹出居中升级窗口（同一版本当天只自动弹 1 次，避免打扰；右上角徽章随时可重开）
          try {
            const todayTag = new Date().toISOString().slice(0, 10);
            const popKey = `h3_update_popup_shown_${res.latestVersion}_${todayTag}`;
            if (!localStorage.getItem(popKey)) {
              localStorage.setItem(popKey, "1");
              const m = document.getElementById("updateModal");
              if (m) {
                renderUpdateModal(res, false);
                m.style.display = "flex";
              }
            }
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("update_and_plugins.js:checkCloudUpdateNow", _swallowErr); }
        }
        return res;
      }
      if (manual) renderUpdateModal({ ok: true, currentVersion: getLocalVer(), latestVersion: getLocalVer(), hasUpdate: false, notes: [] }, false);
      return res;
    } catch (err) {
      const fallback = { ok: false, currentVersion: getLocalVer(), error: String((err && err.message) || err) };
      if (manual) renderUpdateModal(fallback, false);
      return fallback;
    }
  }

  function openUpdateCheckModal(forceRefresh = false) {
    const m = document.getElementById("updateModal");
    if (!m) return;
    m.style.display = "flex";
    if (forceRefresh || !LAST_UPDATE_INFO) {
      checkCloudUpdateNow(true);
    } else {
      renderUpdateModal(LAST_UPDATE_INFO, false);
    }
  }

  function openCloudUpdateDoc() {
    const url = (LAST_UPDATE_INFO && LAST_UPDATE_INFO.docUrl) || DEFAULT_RELEASE_URL;
    if (window.h3Studio && typeof window.h3Studio.openBrowserLogin === "function") {
      window.h3Studio.openBrowserLogin(url);
    } else {
      window.open(url, "_blank");
    }
  }

  function openCloudUpdateDownload() {
    const url = (LAST_UPDATE_INFO && (LAST_UPDATE_INFO.downloadUrl || LAST_UPDATE_INFO.docUrl)) || DEFAULT_RELEASE_URL;
    if (window.h3Studio && typeof window.h3Studio.openBrowserLogin === "function") {
      window.h3Studio.openBrowserLogin(url);
    } else {
      window.open(url, "_blank");
    }
  }

  window.checkCloudUpdateNow = checkCloudUpdateNow;
  function showUpgradeResult(box, res) {
    if (!box) return;
    if (res && res.ok) {
      box.innerHTML = `<div style="color:var(--green);font-weight:700;margin-bottom:4px;">✅ 覆盖升级完成：v${escHtml(res.oldVersion || "")} → v${escHtml(res.newVersion || res.latestVersion || "")}</div>` +
        `<div style="color:var(--muted);">已更新 ${Number(res.updatedFiles || 0)} 个程序文件、新增 ${Number(res.addedFiles || 0)} 个文件；已 100% 保护跳过 ${Number(res.skippedProtected || 0)} 项个人资料。</div>` +
        `<div style="margin-top:8px;"><button class="btn btn-primary" onclick="window.h3Studio.relaunchApp && window.h3Studio.relaunchApp()" style="height:30px;padding:0 12px;font-size:12px;">🚀 立即重启进入新版</button></div>`;
      if (typeof showToast === "function") showToast(`✅ 已升级至 v${res.newVersion || res.latestVersion}，点击重启即可生效`, "success");
    } else {
      box.innerHTML = `<span style="color:var(--red);">❌ 升级失败：${escHtml((res && res.error) || "未知错误")}</span>`;
      if (typeof showToast === "function") showToast("升级失败：" + ((res && res.error) || "未知错误"), "error");
    }
  }

  async function importUpgradePackageZip() {
    if (!window.h3Studio || typeof window.h3Studio.importUpgradeZip !== "function") {
      if (typeof showToast === "function") showToast("当前窗口版本较旧，请重启工作台后再使用一键覆盖升级", "warning");
      return;
    }
    const btn = document.getElementById("btnImportUpgradeZip");
    const box = document.getElementById("updateUpgradeProgressBox");
    if (btn) btn.disabled = true;
    if (box) {
      box.style.display = "block";
      box.innerHTML = "⏳ 正在校验并安全覆盖升级（自动备份旧程序、100% 跳过个人资料）...";
    }
    try {
      const res = await window.h3Studio.importUpgradeZip();
      if (!res || res.canceled) {
        if (box) box.style.display = "none";
        return;
      }
      showUpgradeResult(box, res);
    } catch (err) {
      if (box) box.innerHTML = `<span style="color:var(--red);">❌ 升级异常：${escHtml(err.message || err)}</span>`;
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function oneClickGithubUpdate() {
    if (!window.h3Studio || typeof window.h3Studio.downloadAndApplyUpdate !== "function") {
      if (typeof showToast === "function") showToast("当前窗口版本较旧，请重启工作台后再使用一键升级", "warning");
      return;
    }
    const btn = document.getElementById("btnOpenUpdateDownload");
    const box = document.getElementById("updateUpgradeProgressBox");
    if (btn) btn.disabled = true;
    if (box) {
      box.style.display = "block";
      box.innerHTML = "⏳ 正在从 GitHub 下载升级包并校验 SHA256，随后自动覆盖升级（100% 保留个人资料）...";
    }
    try {
      const res = await window.h3Studio.downloadAndApplyUpdate();
      showUpgradeResult(box, res);
    } catch (err) {
      if (box) box.innerHTML = `<span style="color:var(--red);">❌ 升级异常：${escHtml(err.message || err)}</span>`;
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  window.oneClickGithubUpdate = oneClickGithubUpdate;

  window.openUpdateCheckModal = openUpdateCheckModal;
  window.importUpgradePackageZip = importUpgradePackageZip;
  window.openCloudUpdateDoc = openCloudUpdateDoc;
  window.openCloudUpdateDownload = openCloudUpdateDownload;

  const LOCAL_RELEASE_HIGHLIGHTS = {
    version: "26.12.03.4",
    date: "2026-12-03",
    notes: [
      "新增「设置 ➔ 独立代理」：支持自定义 SOCKS5 / HTTP / HTTPS 固定端口与一键连通测试，无需开启梯子 TUN 模式即可直连 RunningHub / Gemini / 软件更新",
      "加固 RH-Enhanced 上传凭证：优先请求有效 scene=qc、增加网络抖动重试、透出官网真实错误码，掉登录时自动切换下一健康席位",
      "修复 Dreamina / Flow 扫积分与跑片误报 No module named 'playwright'（Win/Mac 双端智能锁定已装 playwright 的 Python）",
      "修复 Mac 端 RH API 内置无效 Key 删不掉与并发退化：新机默认关闭假 Key、删除写墓碑永不复活、命中无效 Key 自动熔断换号",
      "新增 4 套全站界面设计语言（经典默认 / DaVinci / Linear / Figma，与 12 套配色解耦）及 Ctrl/Cmd+K 全局快捷命令面板",
    ],
  };

  function showWhatsNewIfJustUpgraded() {
    if (navigator.webdriver) return;
    try {
      const curVer = getLocalVer() || LOCAL_RELEASE_HIGHLIGHTS.version;
      const seenKey = "h3_whats_new_seen_ver_v1";
      const lastSeen = localStorage.getItem(seenKey) || "";
      if (lastSeen === curVer) return;
      localStorage.setItem(seenKey, curVer);
      const m = document.getElementById("updateModal");
      const titleEl = document.getElementById("updateModalTitle");
      const subEl = document.getElementById("updateModalSub");
      if (!m) return;
      if (titleEl) titleEl.textContent = `🎉 已更新至 v${curVer} · 本次更新内容`;
      if (subEl) subEl.textContent = "替换升级成功，你的短剧项目、记忆库、知识库与账号登录态已完整保留";
      renderUpdateModal(
        {
          ok: true,
          currentVersion: curVer,
          latestVersion: curVer,
          hasUpdate: false,
          updateDate: LOCAL_RELEASE_HIGHLIGHTS.date,
          downloadUrl: DEFAULT_RELEASE_URL,
          docUrl: DEFAULT_RELEASE_URL,
          notes: LOCAL_RELEASE_HIGHLIGHTS.notes,
        },
        false
      );
      m.style.display = "flex";
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("update_and_plugins.js:showWhatsNewIfJustUpgraded", _swallowErr); }
  }

  // 启动后后台静默检测一次（跳过自动化截图基线环境）
  const scheduleStartupCheck = () => {
    if (navigator.webdriver) return;
    setTimeout(() => {
      showWhatsNewIfJustUpgraded();
    }, 1100);
    setTimeout(() => {
      checkCloudUpdateNow(false);
    }, 2600);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", scheduleStartupCheck);
  else scheduleStartupCheck();
})();

(function () {
  const SHEET_URL = "https://docs.google.com/spreadsheets/d/19cgG6l1MXS6jNNhBvGKZDZhUA1wCes1GsTEYZ_kz1WM/edit?gid=0#gid=0";
  const APPS_SCRIPT_CODE = `function doPost(e) {
  var ss = SpreadsheetApp.openById("19cgG6l1MXS6jNNhBvGKZDZhUA1wCes1GsTEYZ_kz1WM");
  var sheet = ss.getSheets()[0];
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(["时间", "版本", "系统", "反馈人", "问题类型", "当前剧目", "问题描述", "最近运行日志"]);
  }
  var data = JSON.parse(e.postData.contents || "{}");
  sheet.appendRow([
    data.timestamp || new Date().toLocaleString(),
    data.version || "",
    data.platform || "",
    data.reporter || "",
    data.category || "",
    data.drama || "",
    data.description || "",
    data.recentLogs || ""
  ]);
  return ContentService.createTextOutput(JSON.stringify({ ok: true })).setMimeType(ContentService.MimeType.JSON);
}`;

  async function initSheetFeedbackPanel() {
    if (!window.h3Studio || !window.h3Studio.getFeedbackConfig) return;
    try {
      const res = await window.h3Studio.getFeedbackConfig();
      if (!res || !res.ok) return;
      const cfg = res.config || {};
      const rEl = document.getElementById("fbReporter");
      const wEl = document.getElementById("fbWebhookUrl");
      const qEl = document.getElementById("fbQueueBadge");
      if (rEl && cfg.reporter && !rEl.value) rEl.value = cfg.reporter;
      if (wEl && cfg.webhookUrl && !wEl.value) wEl.value = cfg.webhookUrl;
      if (qEl) qEl.textContent = `待补传: ${Number(res.queueCount || 0)} 条`;
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("update_and_plugins.js:initSheetFeedbackPanel", _swallowErr); }
  }

  window.openSheetTargetUrl = function () {
    if (window.h3Studio && window.h3Studio.openBrowserLogin) {
      window.h3Studio.openBrowserLogin(SHEET_URL);
    } else {
      window.open(SHEET_URL, "_blank");
    }
  };

  window.copyAppsScriptSnippet = async function () {
    try {
      await navigator.clipboard.writeText(APPS_SCRIPT_CODE);
      if (typeof showToast === "function") showToast("已复制 Google Apps Script 代码，请到表格「扩展程序 → Apps Script」粘贴部署", "success");
    } catch {
      if (typeof showToast === "function") showToast("复制失败，请检查剪贴板权限", "error");
    }
  };

  window.saveSheetFeedbackCfg = async function () {
    if (!window.h3Studio || !window.h3Studio.saveFeedbackConfig) return;
    const webhookUrl = (document.getElementById("fbWebhookUrl")?.value || "").trim();
    const reporter = (document.getElementById("fbReporter")?.value || "").trim();
    const res = await window.h3Studio.saveFeedbackConfig({ webhookUrl, reporter });
    if (res && res.ok && typeof showToast === "function") {
      showToast("问题反馈表格接口已保存", "success");
    }
  };

  window.submitSheetFeedbackForm = async function () {
    if (!window.h3Studio || !window.h3Studio.submitSheetFeedback) return;
    const reporter = (document.getElementById("fbReporter")?.value || "").trim();
    const category = document.getElementById("fbCategory")?.value || "Bug 报错";
    const description = (document.getElementById("fbDescription")?.value || "").trim();
    const includeLogs = Boolean(document.getElementById("fbIncludeLogs")?.checked);
    const activeDrama = (document.getElementById("wizActiveTitleBadge")?.textContent || "").trim();
    const btn = document.getElementById("btnSubmitSheetFb");
    if (btn) btn.disabled = true;
    try {
      const res = await window.h3Studio.submitSheetFeedback({
        reporter,
        category,
        drama: activeDrama === "加载中..." ? "" : activeDrama,
        description,
        includeLogs,
      });
      const qEl = document.getElementById("fbQueueBadge");
      if (qEl && res && typeof res.queueCount === "number") qEl.textContent = `待补传: ${res.queueCount} 条`;
      if (!res || !res.ok) {
        if (typeof showToast === "function") showToast((res && res.error) || "提交失败", "error");
        return;
      }
      const dEl = document.getElementById("fbDescription");
      if (dEl) dEl.value = "";
      if (typeof showToast === "function") {
        showToast(res.uploaded ? "✅ 已成功提交到 Google 表格" : `📦 ${res.reason || "已暂存本地队列"}`, res.uploaded ? "success" : "info");
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  };

  window.flushSheetFeedbackQueue = async function () {
    if (!window.h3Studio || !window.h3Studio.flushFeedbackQueue) return;
    const res = await window.h3Studio.flushFeedbackQueue();
    const qEl = document.getElementById("fbQueueBadge");
    if (qEl && res && typeof res.remaining === "number") qEl.textContent = `待补传: ${res.remaining} 条`;
    if (typeof showToast === "function") {
      if (!res || !res.ok) showToast((res && res.error) || "补传失败", "warning");
      else showToast(`已补传 ${res.sent} 条反馈，剩余 ${res.remaining} 条`, "success");
    }
  };

  // 自动收集渲染层未捕获异常（静默记录，不弹窗打断）
  window.addEventListener("error", (e) => {
    try {
      if (window.h3Studio && window.h3Studio.recordRuntimeError) {
        window.h3Studio.recordRuntimeError({
          level: "RENDERER_ERROR",
          message: `${e.message || "Error"} (${e.filename || ""}:${e.lineno || 0})`,
        });
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("update_and_plugins.js:top", _swallowErr); }
  });
  window.addEventListener("unhandledrejection", (e) => {
    try {
      if (window.h3Studio && window.h3Studio.recordRuntimeError) {
        const msg = e.reason && (e.reason.stack || e.reason.message || String(e.reason));
        window.h3Studio.recordRuntimeError({ level: "RENDERER_REJECTION", message: msg || "UnhandledRejection" });
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("update_and_plugins.js:top", _swallowErr); }
  });

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", initSheetFeedbackPanel);
  else initSheetFeedbackPanel();
})();
