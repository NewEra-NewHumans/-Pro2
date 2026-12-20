(function () {
  "use strict";

  const BROWSER_BADGE = {
    chrome: { name: "Chrome", color: "#3b82f6" },
    edge: { name: "Edge", color: "#0ea5e9" },
    brave: { name: "Brave", color: "#f97316" },
  };

  const MODE_LABEL = {
    auto: "自动路由（0图文生 / 1图首帧 / 多图全能）",
    text2video: "纯文生视频",
    first_frame: "首帧图生视频",
    first_last_frame: "首尾帧生视频",
    omni_ref: "多图全能参考",
  };

  let _lastAccounts = [];
  let _lastSettings = {};
  let _busyVerify = false;
  let _lastOnlineHtml = "";
  let _lastExtDetail = "";
  let _fallbackImgEnabled = false;

  function syncFallbackImageToggleUi(enabled) {
    _fallbackImgEnabled = Boolean(enabled);
    const btn = document.getElementById("csFallbackImgBtn");
    if (!btn) return;
    btn.title = _fallbackImgEnabled ? "备用生图浏览器 (9222)：已开启（点击关闭）" : "备用生图浏览器 (9222)：已关闭（点击开启）";
    btn.classList.toggle("is-active", _fallbackImgEnabled);
    btn.style.background = _fallbackImgEnabled ? "rgba(245,158,11,0.22)" : "";
    btn.style.borderColor = _fallbackImgEnabled ? "rgba(245,158,11,0.65)" : "";
    btn.style.color = _fallbackImgEnabled ? "#fbbf24" : "";
  }

  window.toggleFallbackImageBrowser = async function () {
    if (!window.h3Studio || !window.h3Studio.setFallbackImageBrowser) {
      toast("⚠️ 请先重启工作台以加载备用通道切换接口", "warning");
      return;
    }
    const next = !_fallbackImgEnabled;
    const res = await window.h3Studio.setFallbackImageBrowser(next);
    if (res && res.ok) {
      syncFallbackImageToggleUi(res.useFallbackImageBrowser);
    }
  };

  function esc(str) {
    return String(str == null ? "" : str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function toast(msg, type) {
    if (typeof window.showToast === "function") {
      window.showToast(msg, type || "info");
    }
  }

  function statusBadgeHtml(acc) {
    const nowSec = Math.floor(Date.now() / 1000);
    if (acc.disabled) {
      return '<span style="font-size:11px;padding:2px 8px;border-radius:99px;background:rgba(148,163,184,0.18);color:var(--muted);">已停用</span>';
    }
    if ((acc.running || 0) > 0) {
      return '<span style="font-size:11px;padding:2px 8px;border-radius:99px;background:rgba(16,185,129,0.2);color:#10b981;font-weight:700;">● 跑片中</span>';
    }
    if ((acc.coolUntil || 0) > nowSec) {
      const left = Math.max(1, Math.round(acc.coolUntil - nowSec));
      return `<span style="font-size:11px;padding:2px 8px;border-radius:99px;background:rgba(245,158,11,0.18);color:#f59e0b;">冷却中 ${left}s</span>`;
    }
    if (acc.connStatus === "connected") {
      return '<span style="font-size:11px;padding:2px 8px;border-radius:99px;background:rgba(16,185,129,0.16);color:#10b981;">● 已连接</span>';
    }
    if (acc.connStatus === "need_login") {
      return '<span style="font-size:11px;padding:2px 8px;border-radius:99px;background:rgba(244,63,94,0.18);color:#f43f5e;">需重新登录</span>';
    }
    if (acc.connStatus === "captcha") {
      return '<span style="font-size:11px;padding:2px 8px;border-radius:99px;background:rgba(245,158,11,0.2);color:#f59e0b;">待过人机验证</span>';
    }
    return '<span style="font-size:11px;padding:2px 8px;border-radius:99px;background:rgba(148,163,184,0.16);color:var(--muted);">待巡检</span>';
  }

  // 浏览器插件连接状态 → 登录状态卡里的一枚小标识（详情放悬停提示 / 点击查看）
  function describeExtBridge(bridge) {
    const workers = bridge && Array.isArray(bridge.workers) ? bridge.workers : [];
    if (!workers.length) {
      return { tone: "off", label: "插件未连接", detail: "在 Chrome / Brave 打开 Dreamina 网页，点插件顶部的「工作台: 关」即可连接" };
    }
    const lines = workers.map((w) => {
      const st = !w.pageReady ? "未在影片页" : w.busy ? "排队/生成中" : "空闲可接单";
      return `${w.label || w.browser || "插件分身"}：${st}${w.model ? ` · ${w.model}` : ""}`;
    });
    const cnt = workers.length > 1 ? ` ${workers.length}` : "";
    const ready = workers.filter((w) => w.pageReady);
    const detail = [...lines, "插件在线时优先派单，每个号一次只跑 1 条", `本机端口 127.0.0.1:${bridge.port || 18192}`].join("\n");
    if (!ready.length) return { tone: "warn", label: "插件未在影片页", detail };
    if (ready.every((w) => w.busy)) return { tone: "busy", label: `插件生成中${cnt}`, detail };
    return { tone: "ok", label: `插件已连接${cnt}`, detail };
  }

  function describeHiggsExtBridge(bridge) {
    const workers = bridge && Array.isArray(bridge.workers) ? bridge.workers : [];
    if (!workers.length) {
      return { tone: "off", label: "Higgs 未连接", detail: "在 Chrome / Brave 打开 higgsfield.ai 生成页，点右侧「工作台助手」里的「工作台: 关」即可连接" };
    }
    const lines = workers.map((w) => {
      const st = !w.pageReady ? "未在生成页" : w.busy ? `跑片中 (${w.runningCount}/${w.maxConcurrent})` : "空闲可接单";
      return `${w.label || w.browser || "Higgs分身"}：${st}`;
    });
    const cnt = workers.length > 1 ? ` ${workers.length}` : "";
    const ready = workers.filter((w) => w.pageReady);
    const detail = [...lines, `本机端口 127.0.0.1:${bridge.port || 18193}`].join("\n");
    if (!ready.length) return { tone: "warn", label: "Higgs 未在生成页", detail };
    if (ready.every((w) => w.busy)) return { tone: "busy", label: `Higgs 跑片中${cnt}`, detail };
    return { tone: "ok", label: `Higgs 已连接${cnt}`, detail };
  }

  let _lastHfExtDetail = "";
  function showHfExtBridgeInfo() {
    if (_lastHfExtDetail) toast(_lastHfExtDetail.replace(/\n/g, "；"), "info");
  }

  function showExtBridgeInfo() {
    if (_lastExtDetail) toast(_lastExtDetail.replace(/\n/g, "；"), "info");
  }

  function renderHiggsfield(state) {
    if (!state) return;
    const bridge = state.higgsfieldExtBridge || {};
    const workers = Array.isArray(bridge.workers) ? bridge.workers : [];
    const port = bridge.port || 18193;

    const elOnline = document.getElementById("hfSumOnline");
    const elIdle = document.getElementById("hfSumIdle");
    const elConc = document.getElementById("hfSumConc");
    const elPort = document.getElementById("hfSumPort");
    const grid = document.getElementById("higgsfieldWorkersGrid");

    const readyWorkers = workers.filter((w) => w && w.pageReady);
    const idleCnt = readyWorkers.filter((w) => !w.busy).length;
    const busyCnt = readyWorkers.filter((w) => w.busy).length;
    const totalConc = workers.reduce((s, w) => s + Math.max(1, Number(w.maxConcurrent || 1)), 0);

    if (elOnline) elOnline.textContent = String(workers.length);
    if (elConc) elConc.textContent = String(totalConc);
    if (elPort) elPort.textContent = `127.0.0.1:${port}`;
    if (elIdle) {
      if (!workers.length) {
        elIdle.innerHTML = `<span style="color:var(--muted);">未检测到在线插件</span>`;
      } else {
        elIdle.innerHTML = `<span class="sum-stat-group">
          <span class="sum-stat-item"><span class="sum-stat-dot" style="background:var(--green);box-shadow:0 0 6px var(--green);"></span>空闲 <strong style="color:var(--green);font-variant-numeric:tabular-nums;">${idleCnt}</strong></span>
          <span class="sum-stat-sep">/</span>
          <span class="sum-stat-item"><span class="sum-stat-dot" style="background:#38bdf8;"></span>跑片中 <strong style="color:#38bdf8;font-variant-numeric:tabular-nums;">${busyCnt}</strong></span>
        </span>`;
      }
    }

    if (!grid) return;
    if (!workers.length) {
      grid.innerHTML = `
        <div style="padding:36px 20px;text-align:center;border:1px dashed var(--line);border-radius:14px;color:var(--muted);background:color-mix(in srgb, var(--panel-solid) 60%, transparent);">
          <div style="font-size:15px;font-weight:700;color:var(--text);margin-bottom:8px;">还没有在线的 Higgsfield 助手分身</div>
          <div style="font-size:12.5px;line-height:1.7;max-width:520px;margin:0 auto;">
            1. 在 Chrome / Brave 打开 <strong>higgsfield.ai</strong> 视频或图片生成页<br/>
            2. 点击右侧竖条 <strong>Higgsfield 助手</strong> → 点亮顶栏 <strong>工作台: 已连接</strong><br/>
            3. 在线后本页将实时显示每个分身的模式、并发配额、Unlimited 状态与心跳；主批量工作台和自由创作台均可直接派单
          </div>
        </div>
      `;
      return;
    }

    grid.innerHTML = workers
      .map((w) => {
        const bKey = String(w.browser || "chrome").toLowerCase();
        const bInfo = BROWSER_BADGE[bKey] || BROWSER_BADGE.chrome;
        const stBadge = !w.pageReady
          ? '<span style="font-size:11px;padding:2px 8px;border-radius:99px;background:rgba(245,158,11,0.18);color:#f59e0b;">未进入生成页</span>'
          : w.busy
          ? `<span style="font-size:11px;padding:2px 8px;border-radius:99px;background:rgba(56,189,248,0.18);color:#38bdf8;font-weight:700;">● 跑片中 (${w.runningCount || 1}/${w.maxConcurrent || 1})</span>`
          : '<span style="font-size:11px;padding:2px 8px;border-radius:99px;background:rgba(16,185,129,0.16);color:#10b981;font-weight:700;">● 空闲可接单</span>';
        const modeTxt = w.mode === "image" ? "生图模式" : "视频模式";
        const unlBadge = w.unlimited
          ? '<span style="padding:1px 7px;border-radius:99px;background:rgba(16,185,129,0.16);color:#34d399;font-weight:600;">Unlimited 已开</span>'
          : '<span style="padding:1px 7px;border-radius:99px;background:rgba(148,163,184,0.16);color:var(--muted);">积分模式</span>';
        return `
          <div class="acc-card" style="padding:13px 16px;border-radius:12px;border:1px solid var(--line);background:var(--panel-solid);display:flex;align-items:center;justify-content:space-between;gap:12px;">
            <div style="min-width:0;flex:1;">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span style="font-size:11px;font-weight:700;padding:2px 7px;border-radius:6px;background:color-mix(in srgb, ${bInfo.color} 18%, transparent);color:${bInfo.color};">${esc(bInfo.name)}</span>
                <strong style="font-size:13.5px;color:var(--text);">${esc(w.label || "Higgsfield 分身")}</strong>
                ${stBadge}
              </div>
              <div style="display:flex;align-items:center;gap:12px;margin-top:6px;font-size:12px;color:var(--muted);flex-wrap:wrap;">
                <span>当前页：${esc(modeTxt)}</span>
                <span>并发配额：${esc(String(w.runningCount || 0))} / ${esc(String(w.maxConcurrent || 1))}</span>
                ${unlBadge}
                <span>心跳：${esc(String(w.lastSeenSecAgo || 0))}s 前</span>
              </div>
            </div>
          </div>
        `;
      })
      .join("");
  }

  function render(state) {
    if (!state) return;
    renderHiggsfield(state);
    if (typeof state.useFallbackImageBrowser === "boolean") {
      syncFallbackImageToggleUi(state.useFallbackImageBrowser);
    }
    const accs = Array.isArray(state.dreaminaAccounts) ? state.dreaminaAccounts : [];
    const settings = state.dreaminaSettings || {};
    _lastAccounts = accs;
    _lastSettings = settings;

    const elTotal = document.getElementById("dreaminaSumTotal");
    const elOnline = document.getElementById("dreaminaSumOnline");
    const elCredits = document.getElementById("dreaminaSumCredits");
    const elMode = document.getElementById("dreaminaSumMode");

    const connCnt = accs.filter((a) => !a.disabled && a.connStatus === "connected").length;
    const needCnt = accs.length - connCnt;
    const totalCredits = accs.reduce((sum, a) => sum + (Number.isFinite(Number(a.credits)) ? Number(a.credits) : 0), 0);

    if (elTotal) elTotal.textContent = String(accs.length);
    if (elOnline) {
      const ext = describeExtBridge(state.dreaminaExtBridge);
      const html = `<span class="sum-stat-group">
        <span class="sum-stat-item"><span class="sum-stat-dot" style="background:var(--green);box-shadow:0 0 6px var(--green);"></span>已连接 <strong style="color:var(--green);font-variant-numeric:tabular-nums;">${connCnt}</strong></span>
        <span class="sum-stat-sep">/</span>
        <span class="sum-stat-item"><span class="sum-stat-dot" style="background:var(--muted);"></span>待登录 <strong style="font-variant-numeric:tabular-nums;">${needCnt}</strong></span>
      </span>
      <button type="button" class="dm-ext-chip is-${ext.tone}" title="${esc(ext.detail)}" onclick="window.DreaminaPool.showExtBridgeInfo()"><i></i>${esc(ext.label)}</button>`;
      // 内容没变就不重绘，避免每次状态刷新打断悬停提示和点击
      if (_lastOnlineHtml !== html) {
        elOnline.innerHTML = html;
        _lastOnlineHtml = html;
      }
      _lastExtDetail = ext.detail;
    }
    if (elCredits) elCredits.textContent = String(totalCredits);
    if (elMode) {
      const resTag = String(settings.resolution || "480p").toUpperCase();
      const modelShort = String(settings.model || "Dreamina Seedance 2.5").replace(/^Dreamina\s+/i, "");
      const tags = [`<span class="dm-tag is-free" title="正常消耗账号点数生成视频与图片">点数直跑</span>`];
      elMode.innerHTML = `<div class="dm-sum-main" title="${esc(settings.model || "")}">${esc(modelShort)}<i>·</i>${esc(settings.aspectRatio || "9:16")}<i>·</i>${esc(resTag)}<i>·</i>${esc(settings.durationSec || 15)}s</div><div class="dm-sum-tags">${tags.join("")}</div>`;
    }

    // 同步默认生成参数控件
    const setVal = (id, v) => {
      const el = document.getElementById(id);
      if (el && v !== undefined && el.value !== String(v)) el.value = String(v);
    };
    setVal("dreaminaSelModel", settings.model || "Dreamina Seedance 2.5");
    setVal("dreaminaSelAspect", settings.aspectRatio || "9:16");
    paintDuration(Number(settings.durationSec) || 15);
    setVal("dreaminaSelResolution", settings.resolution || "480p");
    setVal("dreaminaSelRefMode", settings.refMode || "omni_ref");

    const grid = document.getElementById("dreaminaAccountsGrid");
    if (!grid) return;

    if (accs.length === 0) {
      grid.innerHTML = `
        <div style="padding:36px 20px;text-align:center;border:1px dashed var(--line);border-radius:14px;color:var(--muted);background:color-mix(in srgb, var(--panel-solid) 60%, transparent);">
          <div style="font-size:15px;font-weight:700;color:var(--text);margin-bottom:6px;">还没有添加 Dreamina (Seedance) 沙盒账号</div>
          <div style="font-size:12.5px;line-height:1.6;margin-bottom:14px;">
            可以直接在 Chrome / Brave 中打开即梦插件顶部的「连接工作台」直接接单，或点击下方添加独立沙盒账号。
          </div>
          <button type="button" class="btn btn-primary" onclick="window.DreaminaPool.addSandboxAccount()">
            <span>添加 Dreamina 沙盒账号</span>
          </button>
        </div>
      `;
      return;
    }

    grid.innerHTML = accs
      .map((acc) => {
        const bInfo = BROWSER_BADGE[acc.browserType] || BROWSER_BADGE.chrome;
        const credTxt =
          acc.credits !== null && acc.credits !== undefined
            ? `<strong style="color:#c084fc;font-variant-numeric:tabular-nums;">${esc(acc.credits)}</strong> Credits`
            : `<span style="color:var(--muted);">未读取积分</span>`;
        const errHint = acc.lastError
          ? `<div style="font-size:11.5px;color:#f59e0b;margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(acc.lastError)}">⚠ ${esc(acc.lastError)}</div>`
          : "";
        return `
          <div class="acc-card" style="padding:12px 16px;border-radius:12px;border:1px solid var(--line);background:var(--panel-solid);display:flex;align-items:center;justify-content:space-between;gap:12px;opacity:${acc.disabled ? "0.58" : "1"};">
            <div style="min-width:0;flex:1;">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
                <span style="font-size:11px;font-weight:700;padding:2px 7px;border-radius:6px;background:color-mix(in srgb, ${bInfo.color} 18%, transparent);color:${bInfo.color};">${esc(bInfo.name)}</span>
                <strong style="font-size:13.5px;color:var(--text);">${esc(acc.label || acc.profileDir)}</strong>
                <span style="font-size:11.5px;color:var(--muted);font-family:'JetBrains Mono',monospace;">${esc(acc.profileDir)}</span>
                ${statusBadgeHtml(acc)}
              </div>
              <div style="display:flex;align-items:center;gap:14px;margin-top:6px;font-size:12px;color:var(--muted);flex-wrap:wrap;">
                <span>余额：${credTxt}</span>
                ${acc.planTier && acc.planTier !== "unknown" ? `<span style="padding:1px 7px;border-radius:99px;background:rgba(168,85,247,0.18);color:#d8b4fe;font-weight:700;">👑 ${esc(acc.planTier)}</span>` : ""}
                <span style="padding:1px 7px;border-radius:99px;background:rgba(148,163,184,0.14);color:var(--muted);">点数模式</span>
                ${acc.email ? `<span>账号：${esc(acc.email)}</span>` : ""}
              </div>
              ${errHint}
            </div>
            <div style="display:flex;align-items:center;gap:6px;flex-shrink:0;">
              <button type="button" class="btn ${acc.connStatus === "need_login" || acc.connStatus === "captcha" ? "btn-primary" : ""}" style="padding:5px 10px;font-size:12px;" onclick="window.DreaminaPool.openLogin('${esc(acc.id)}')" title="弹出此独立沙盒窗口登录或处理人机验证">${acc.connStatus === "need_login" || acc.connStatus === "captcha" ? "👁️ 唤出登录" : "👁️ 唤出处理"}</button>
              <button type="button" class="btn" style="padding:5px 10px;font-size:12px;" onclick="window.DreaminaPool.verifyAll('${esc(acc.id)}')" title="后台静默扫描此沙盒登录态与积分">扫积分</button>
              <button type="button" class="btn" style="padding:5px 10px;font-size:12px;" onclick="window.DreaminaPool.toggleDisabled('${esc(acc.id)}')">${acc.disabled ? "启用" : "停用"}</button>
              <button type="button" class="btn" style="padding:5px 10px;font-size:12px;color:#f43f5e;" onclick="window.DreaminaPool.removeAccount('${esc(acc.id)}')">移除</button>
            </div>
          </div>
        `;
      })
      .join("");
  }

  // 时长：按钮只显示秒数，点开后上方弹出滑块（4–30 秒）
  let _durSaveTimer = null;
  let _durDirtyUntil = 0;
  function paintDuration(v, force) {
    if (!force && Date.now() < _durDirtyUntil) return;
    const t = document.getElementById("dreaminaDurVal");
    if (t) t.textContent = String(v);
    const sel = document.getElementById("dreaminaSelDuration");
    if (sel) {
      if (![...sel.options].some((o) => o.value === String(v))) {
        const o = document.createElement("option");
        o.value = String(v);
        o.textContent = `${v} 秒`;
        sel.appendChild(o);
      }
      sel.value = String(v);
    }
    const b = document.getElementById("dreaminaDurBtn");
    if (b && window.ParamPop) window.ParamPop.update(b, v);
  }
  function openDuration(btn) {
    if (!window.ParamPop) return;
    const cur = Number(_lastSettings.durationSec) || Number(document.getElementById("dreaminaDurVal")?.textContent) || 15;
    window.ParamPop.open(btn, {
      title: "总时长",
      min: 0,
      max: 30,
      step: 1,
      floor: 4,
      ceil: 30,
      ticks: [0, 5, 10, 15, 20, 25, 30],
      unit: "s",
      value: cur,
      onInput: (v) => {
        _durDirtyUntil = Date.now() + 2500;
        paintDuration(v, true);
        clearTimeout(_durSaveTimer);
        _durSaveTimer = setTimeout(async () => {
          try {
            await updateSetting("durationSec", v);
            _lastSettings = { ..._lastSettings, durationSec: v };
            toast(`Dreamina 时长已设为 ${v} 秒`, "success");
          } catch (e) {
            toast("保存时长失败: " + (e && e.message ? e.message : e), "error");
          } finally {
            _durDirtyUntil = 0;
          }
        }, 500);
      },
    });
  }

  async function updateSetting(key, val) {
    if (!window.h3Studio || !window.h3Studio.updateDreaminaSettings) return;
    const patch = {};
    patch[key] = key === "durationSec" ? Number(val) : val;
    await window.h3Studio.updateDreaminaSettings(patch);
    if (key === "refMode") {
      toast(`Dreamina 模式已切换为：${MODE_LABEL[val] || val}`, "info");
    }
  }

  async function toggleDisabled(id) {
    const next = _lastAccounts.map((a) => (a.id === id ? { ...a, disabled: !a.disabled } : a));
    await window.h3Studio.saveDreaminaAccounts({ accounts: next });
  }

  async function removeAccount(id) {
    const next = _lastAccounts.filter((a) => a.id !== id);
    await window.h3Studio.saveDreaminaAccounts({ accounts: next });
    toast("已从 Dreamina 账号池移除该分身", "info");
  }

  async function openLogin(id) {
    const acc = _lastAccounts.find((a) => a.id === id);
    if (!acc) return;
    await window.h3Studio.openDreaminaLoginWindow({
      profileDir: acc.profileDir,
      browserType: acc.browserType,
      userDataDir: acc.userDataDir,
      browserExe: acc.browserExe,
    });
    toast(`已打开分身 [${acc.label}]，请在浏览器中完成 Dreamina 登录`, "info");
  }

  async function verifyAll(targetId) {
    if (_busyVerify) {
      toast("正在扫描 Dreamina 分身积分，请稍候...", "warning");
      return;
    }
    _busyVerify = true;
    try {
      toast(targetId ? "正在后台静默扫描该分身积分..." : "正在后台静默巡检全部 Dreamina 分身...", "info");
      await window.h3Studio.verifyDreaminaAccounts({ targetId: targetId || "" });
      toast("Dreamina 分身积分巡检完成", "success");
    } catch (e) {
      toast(`巡检失败：${e && e.message ? e.message : e}`, "error");
    } finally {
      _busyVerify = false;
    }
  }

  async function openBrowserScannerModal() {
    if (!window.h3Studio || !window.h3Studio.scanChromeProfiles) return;
    toast("正在扫描本机浏览器分身...", "info");
    const res = await window.h3Studio.scanChromeProfiles({ includeAllBrowsers: true });
    const profiles = (res && Array.isArray(res.profiles) ? res.profiles : []).filter((p) => p && p.profileDir);
    if (profiles.length === 0) {
      toast("未扫描到可用的本机浏览器分身", "warning");
      return;
    }

    const existingKeys = new Set(
      _lastAccounts.map((a) => `${String(a.browserType || "chrome").toLowerCase()}::${String(a.profileDir || "")}`)
    );

    const oldModal = document.getElementById("dreaminaScannerModal");
    if (oldModal) oldModal.remove();

    const modal = document.createElement("div");
    modal.id = "dreaminaScannerModal";
    modal.style.cssText =
      "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.58);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:20px;";
    modal.innerHTML = `
      <div style="width:min(640px,94vw);max-height:80vh;display:flex;flex-direction:column;background:var(--panel-solid);border:1px solid var(--line);border-radius:16px;box-shadow:0 24px 60px rgba(0,0,0,0.45);overflow:hidden;">
        <div style="padding:14px 18px;border-bottom:1px solid var(--line-soft);display:flex;justify-content:space-between;align-items:center;">
          <div>
            <div style="font-size:15px;font-weight:800;color:var(--text);">🎬 导入浏览器分身到 Dreamina 账号池</div>
            <div style="font-size:12px;color:var(--muted);margin-top:2px;">勾选已登录或准备登录 dreamina.capcut.com 的独立分身（共扫描到 ${profiles.length} 个）</div>
          </div>
          <button type="button" class="btn" id="btnCloseDreaminaScan">关闭</button>
        </div>
        <div id="dreaminaScanList" style="padding:12px 18px;overflow-y:auto;display:flex;flex-direction:column;gap:8px;">
          ${profiles
            .map((p, idx) => {
              const bt = String(p.browserType || "chrome").toLowerCase();
              const k = `${bt}::${p.profileDir}`;
              const checked = existingKeys.has(k) ? "checked" : "";
              const bInfo = BROWSER_BADGE[bt] || BROWSER_BADGE.chrome;
              return `
                <label style="display:flex;align-items:center;gap:10px;padding:10px 12px;border-radius:10px;border:1px solid var(--line-soft);cursor:pointer;background:color-mix(in srgb, var(--bg) 55%, var(--panel-solid));">
                  <input type="checkbox" class="drm-scan-chk" data-idx="${idx}" ${checked} />
                  <span style="font-size:11px;font-weight:700;padding:2px 7px;border-radius:6px;background:color-mix(in srgb, ${bInfo.color} 18%, transparent);color:${bInfo.color};">${esc(bInfo.name)}</span>
                  <span style="font-size:13px;font-weight:600;color:var(--text);">${esc(p.name || p.profileDir)}</span>
                  <span style="font-size:11.5px;color:var(--muted);font-family:'JetBrains Mono',monospace;">${esc(p.profileDir)}</span>
                </label>
              `;
            })
            .join("")}
        </div>
        <div style="padding:12px 18px;border-top:1px solid var(--line-soft);display:flex;justify-content:flex-end;gap:8px;">
          <button type="button" class="btn" id="btnCancelDreaminaScan">取消</button>
          <button type="button" class="btn btn-primary" id="btnConfirmDreaminaScan">导入勾选分身</button>
        </div>
      </div>
    `;
    document.body.appendChild(modal);

    const closeModal = () => modal.remove();
    modal.querySelector("#btnCloseDreaminaScan").onclick = closeModal;
    modal.querySelector("#btnCancelDreaminaScan").onclick = closeModal;
    modal.onclick = (e) => {
      if (e.target === modal) closeModal();
    };
    modal.querySelector("#btnConfirmDreaminaScan").onclick = async () => {
      const chks = [...modal.querySelectorAll(".drm-scan-chk:checked")];
      const selectedProfiles = chks.map((c) => {
        const p = profiles[Number(c.getAttribute("data-idx"))];
        return {
          label: p.name || p.profileDir,
          browserType: p.browserType || "chrome",
          browserExe: p.browserExe || "",
          userDataDir: p.userDataDir || "",
          profileDir: p.profileDir,
        };
      });
      await window.h3Studio.saveDreaminaAccounts({ selectedProfiles });
      closeModal();
      toast(`已导入 ${selectedProfiles.length} 个分身到 Dreamina 账号池`, "success");
    };
  }

  async function addSandboxAccount() {
    if (!window.h3Studio || !window.h3Studio.createDreaminaSandboxAccount) {
      toast("⚠️ 请先重启工作台以加载独立沙盒添加接口", "warning");
      return;
    }
    const res = await window.h3Studio.createDreaminaSandboxAccount({});
    if (res && res.ok) {
      toast(`✅ 已新建独立沙盒 [${res.account && res.account.label}] 并弹出登录窗`, "success");
    } else {
      toast((res && res.error) || "创建 Dreamina 沙盒账号失败", "error");
    }
  }

  window.DreaminaPool = {
    render,
    renderHiggsfield,
    updateSetting,
    openDuration,
    toggleDisabled,
    removeAccount,
    openLogin,
    addSandboxAccount,
    verifyAll,
    openBrowserScannerModal,
    showExtBridgeInfo,
    showHfExtBridgeInfo,
  };
})();
