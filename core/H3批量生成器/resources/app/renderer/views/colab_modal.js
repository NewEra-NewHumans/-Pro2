//  算力与显存一键工具箱：一键清理显存 + Colab 纯部署向导 + 独立 Colab 一键连接
// ============================================================================
async function refreshToolkitGpuStatus(showNotice = false) {
  const bridge = window.h3Studio || window.h3api;
  if (!bridge || typeof bridge.colabOneClickDeploy !== "function") return;
  const badgeEl = document.getElementById("tkGpuVramBadge");
  const cleanSub = document.getElementById("tkCleanVramSub");
  const deploySub = document.getElementById("tkColabDeploySub");
  const connSub = document.getElementById("tkColabConnectSub");
  try {
    const res = await bridge.colabOneClickDeploy({ action: "status" });
    if (res && res.ok) {
      if (badgeEl) {
        if (res.gpu && res.gpu.ok) {
          badgeEl.textContent = `显存 ${res.gpu.usedMiB}/${res.gpu.totalMiB}M`;
          badgeEl.style.color = res.gpu.pct > 82 ? "var(--amber)" : "var(--green)";
        } else {
          badgeEl.textContent = res.gatewayRunning ? "网关已开启" : "网关待开启";
          badgeEl.style.color = res.gatewayRunning ? "var(--green)" : "var(--muted)";
        }
      }
      if (cleanSub && res.gpu && res.gpu.ok) {
        cleanSub.textContent = `已用 ${res.gpu.usedMiB}M (${res.gpu.pct}%)`;
      }
      if (deploySub) {
        deploySub.textContent = "云盘防封部署 · 喂饭教程";
        deploySub.style.color = "var(--blue-bright)";
      }
      if (connSub) {
        const savedUser = localStorage.getItem("h3_colab_user_name") || res.colabUserName || "";
        const isGd = Boolean(res.upstreamUrl && /^gdrive:/i.test(res.upstreamUrl));
        if (res.gatewayRunning && isGd) {
          const gd = res.gdrive || {};
          const fTotal = (gd.folders && gd.folders.length) || 0;
          connSub.textContent =
            gd.onlineCount > 0
              ? `☁️ 云盘在线 ${gd.onlineCount}/${fTotal || gd.onlineCount} 节点`
              : `☁️ 云盘已就绪 (${fTotal}盘)`;
          connSub.style.color = "var(--green)";
        } else if (res.gatewayRunning && res.upstreamUrl && !res.upstreamUrl.includes("please-set")) {
          connSub.textContent = savedUser ? `● 已连接 · ${savedUser}` : "● 网关已连通";
          connSub.style.color = "var(--green)";
        } else if (res.gatewayRunning) {
          connSub.textContent = "● 网关已开启 · 点此连接";
          connSub.style.color = "var(--cyan, var(--blue-bright))";
        } else {
          connSub.textContent = "云盘安全直通 · 节点管理";
          connSub.style.color = "var(--green)";
        }
      }
      if (showNotice) {
        showToast(
          `显卡状态：${res.gpu && res.gpu.ok ? res.gpu.text : "无本地独显"} ｜ 本地网关(18188)：${res.gatewayRunning ? "已开启" : "未开启"}`,
          "info"
        );
      }
    }
  } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_modal.js:refreshToolkitGpuStatus", _swallowErr); }
}

async function runToolkitCleanVram(btnEl) {
  const bridge = window.h3Studio || window.h3api;
  if (!bridge || typeof bridge.cleanVram !== "function") {
    showToast("当前环境暂不支持显存清理接口", "warn");
    return;
  }
  const cleanSub = document.getElementById("tkCleanVramSub");
  if (btnEl) btnEl.disabled = true;
  if (cleanSub) cleanSub.textContent = "正在清理显存...";
  try {
    const res = await bridge.cleanVram({});
    if (res && res.ok) {
      if (cleanSub) {
        if (res.gpuAfter && res.gpuAfter.ok) {
          cleanSub.textContent =
            res.freedMiB > 0
              ? `已省 ${res.freedMiB}M · 现 ${res.gpuAfter.usedMiB}M`
              : `当前 ${res.gpuAfter.usedMiB}/${res.gpuAfter.totalMiB}M`;
          cleanSub.style.color = "var(--green)";
        } else {
          cleanSub.textContent = "清理完成";
          cleanSub.style.color = "var(--green)";
        }
      }
      await refreshToolkitGpuStatus(false);
    }
  } catch (err) {
    showToast("清理显存失败: " + (err.message || err), "error");
    if (cleanSub) cleanSub.textContent = "释放 Ollama/显存";
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

// 1) 「Colab 一键部署」弹窗（升级为 Google 云盘 0 封号安全初始化向导）
let TK_COLAB_MODAL_POLL_TIMER = null;
let TK_COLAB_CONNECT_TAB = "gdrive";
let TK_COLAB_LAST_STATUS = null;
let TK_GDRIVE_EDITING_URL_PATH = "";
let TK_LAST_ADDED_GDRIVE_PATH = "";
let TK_LAST_ADDED_GDRIVE_TIMER = null;

function closeColabConnectModal() {
  const modal = document.getElementById("tkColabConnectModal");
  if (modal) modal.style.display = "none";
  if (TK_COLAB_MODAL_POLL_TIMER) {
    clearInterval(TK_COLAB_MODAL_POLL_TIMER);
    TK_COLAB_MODAL_POLL_TIMER = null;
  }
  TK_GDRIVE_EDITING_URL_PATH = "";
  TK_LAST_ADDED_GDRIVE_PATH = "";
}

async function openColabPureDeployModal() {
  const bridge = window.h3Studio || window.h3api;
  let statusRes = null;
  if (bridge && typeof bridge.colabOneClickDeploy === "function") {
    try {
      statusRes = await bridge.colabOneClickDeploy({ action: "status" });
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_modal.js:openColabPureDeployModal", _swallowErr); }
  }
  let modal = document.getElementById("tkColabDeployModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "tkColabDeployModal";
    modal.className = "modal-backdrop";
    modal.onclick = (e) => {
      if (e.target === modal) modal.style.display = "none";
    };
    document.body.appendChild(modal);
  }

  const gd = (statusRes && statusRes.gdrive) || {};
  const roots = Array.isArray(gd.driveRoots) ? gd.driveRoots : [];
  const defaultRoot = roots[0] ? roots[0].path : "";

  modal.innerHTML = `
    <div class="modal-card" style="width:560px;" onclick="event.stopPropagation()">
      <div class="modal-header">
        <div class="modal-title-group">
          <div class="modal-icon-badge" style="background:linear-gradient(135deg, color-mix(in srgb, var(--green) 26%, transparent), color-mix(in srgb, var(--blue-bright) 22%, transparent));">
            <svg class="svg-ic" style="color:var(--green);"><use href="#ic-rocket"></use></svg>
          </div>
          <div>
            <h3 class="modal-title-text">🛡️ Google 云盘安全防封部署向导</h3>
            <div class="modal-sub-text">0 外部穿透隧道 · 0 脚本代点 · 100% 官方 Google Drive 本地文件同步</div>
          </div>
        </div>
        <button class="modal-close-btn" onclick="document.getElementById('tkColabDeployModal').style.display='none'" title="关闭">
          <svg class="svg-ic" style="width:15px;height:15px;"><use href="#ic-close"></use></svg>
        </button>
      </div>

      <div class="modal-body" style="gap:12px;">
        <div style="background:var(--panel-2);border:1px solid var(--line-soft);border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:10px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
            <span style="font-size:12.5px;font-weight:700;color:var(--text);">第一步（仅主号号主操作一次）：一键生成云盘桥接文件夹 + 启动器</span>
            <span style="font-size:11px;padding:2px 8px;border-radius:99px;background:color-mix(in srgb, var(--green) 15%, transparent);color:var(--green);font-weight:700;">0% 封号风险</span>
          </div>
          <div style="font-size:11.5px;color:var(--muted);line-height:1.6;">
            安装并登录官方 <strong>Google 云端硬盘桌面版</strong> 后，选择本地映射的 <code>My Drive</code>（或 <code>我的云端硬盘</code>），软件会自动在里面建好 <code>H3-1</code> 目录并放入预填好编号的 <code>YZ金鱼_H3_云盘安全启动器_H3-1.ipynb</code>。共享文件夹给同组搭档的个人 Gmail 后，搭档无需执行此步，直接去 <strong>「🔗 Colab 连接」</strong> 即可自动识别！
          </div>

          <div style="display:flex;flex-direction:column;gap:5px;">
            <label style="font-size:11.5px;font-weight:700;color:var(--text);">📂 本机 Google 云盘根目录（My Drive / 我的云端硬盘）</label>
            <div style="display:flex;gap:8px;">
              <input type="text" id="tkDeployDriveRootInput" class="input-box" style="flex:1;font-family:'JetBrains Mono',monospace;font-size:12px;" placeholder="例如：G:\\My Drive 或 G:\\我的云端硬盘" value="${escapeHtmlText(defaultRoot)}" />
              <button type="button" class="btn" style="height:34px;padding:0 12px;font-size:12px;white-space:nowrap;" onclick="browseDeployDriveRoot()">📂 选择目录</button>
            </div>
          </div>

          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
            <div style="display:flex;flex-direction:column;gap:5px;">
              <label style="font-size:11.5px;font-weight:700;color:var(--text);">🏷️ 要创建的桥接文件夹名</label>
              <select id="tkDeployFolderPresetSelect" class="input-box" style="font-size:12px;height:34px;" onchange="const c=document.getElementById('tkDeployCustomNameInput');if(c)c.style.display=this.value==='custom'?'block':'none';">
                <option value="H3-1">单账号第 1 组：H3-1（推荐本机 1 个 Ultra 号）</option>
                <option value="H3-2">单账号第 2 组：H3-2</option>
                <option value="H3-3">单账号第 3 组：H3-3</option>
                <option value="H3-4">单账号第 4 组：H3-4</option>
                <option value="H3-5">单账号第 5 组：H3-5</option>
                <option value="ALL5">一次性建齐 5 组：H3-1 ~ H3-5</option>
                <option value="custom">自定义名称...</option>
              </select>
              <input type="text" id="tkDeployCustomNameInput" class="input-box" style="display:none;font-size:12px;margin-top:4px;" placeholder="输入文件夹名，如 H3-6" value="H3-6" />
            </div>
            <div style="display:flex;flex-direction:column;gap:5px;">
              <label style="font-size:11.5px;font-weight:700;color:var(--text);">⏱️ 闲置自动断电省算力（分钟）</label>
              <input type="number" id="tkDeployIdleMinInput" class="input-box" style="font-size:12px;height:34px;font-variant-numeric:tabular-nums;" min="5" max="240" value="${Number(gd.idleShutdownMin || 30)}" />
            </div>
          </div>

          <button type="button" class="btn btn-success" style="height:40px;font-size:13px;font-weight:700;justify-content:center;margin-top:2px;" onclick="provisionGDriveFoldersFromModal(this)">
            <span>✨ 一键在云盘生成桥接文件夹 + 专属安全启动器 (.ipynb)</span>
          </button>
        </div>

        <div style="background:var(--panel-2);border:1px solid var(--line-soft);border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:8px;">
          <div style="font-size:12px;font-weight:700;color:var(--text);">第二步：网页双击启动 & 喂饭级团队部署手册</div>
          <div style="font-size:11.5px;color:var(--muted);line-height:1.55;">
            生成后前往 <code>drive.google.com</code> 进入对应 <code>H3-1</code> 文件夹 → 右键共享给同组搭档（编辑者权限）→ 双击里面的 <code>.ipynb</code> 在 Colab 打开 → 选 GPU 并人手按一次 <code>Ctrl + F9</code> 即可开机接单！
          </div>
          <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;">
            <button type="button" class="btn btn-primary" style="height:35px;font-size:12px;justify-content:center;" onclick="openColabTutorialFromModal()">
              <span>📖 喂饭级部署教程</span>
            </button>
            <button type="button" class="btn" style="height:35px;font-size:12px;justify-content:center;" onclick="openColabFolderFromModal()">
              <span>📂 定位安全版 .ipynb</span>
            </button>
            <button type="button" class="btn" style="height:35px;font-size:12px;justify-content:center;" onclick="triggerColabWebDeployOnly(this)">
              <span>🌐 打开 Colab 官网</span>
            </button>
          </div>
        </div>
      </div>

      <div class="modal-footer" style="justify-content:space-between;">
        <button type="button" class="btn" style="font-size:12px;" onclick="document.getElementById('tkColabDeployModal').style.display='none';openColabConnectModal();">去「🔗 Colab 连接」管理节点 →</button>
        <button type="button" class="btn" onclick="document.getElementById('tkColabDeployModal').style.display='none'">关闭</button>
      </div>
    </div>
  `;
  modal.style.display = "flex";
}

async function browseDeployDriveRoot() {
  const bridge = window.h3Studio || window.h3api;
  if (!bridge || typeof bridge.colabOneClickDeploy !== "function") return;
  const input = document.getElementById("tkDeployDriveRootInput");
  const res = await bridge.colabOneClickDeploy({
    action: "browseGDriveFolder",
    defaultPath: input ? input.value.trim() : "",
    title: "选择本机 Google 云盘根目录（My Drive / 我的云端硬盘）",
  });
  if (res && res.ok && res.folderPath && input) {
    input.value = res.folderPath;
  }
}

async function provisionGDriveFoldersFromModal(btnEl) {
  const bridge = window.h3Studio || window.h3api;
  if (!bridge || typeof bridge.colabOneClickDeploy !== "function") return;
  const rootInput = document.getElementById("tkDeployDriveRootInput");
  const presetSel = document.getElementById("tkDeployFolderPresetSelect");
  const customInput = document.getElementById("tkDeployCustomNameInput");
  const idleInput = document.getElementById("tkDeployIdleMinInput");

  const targetRootDir = rootInput ? rootInput.value.trim() : "";
  if (!targetRootDir) {
    showToast("请先选择或填写本机 Google 云盘根目录（如 G:\\My Drive）", "warn");
    if (rootInput) rootInput.focus();
    return;
  }
  const presetVal = presetSel ? presetSel.value : "H3-1";
  let folderNames = ["H3-1"];
  if (presetVal === "ALL5") {
    folderNames = ["H3-1", "H3-2", "H3-3", "H3-4", "H3-5"];
  } else if (presetVal === "custom") {
    const cname = customInput ? customInput.value.trim() : "";
    if (!cname) {
      showToast("请输入自定义桥接文件夹名称", "warn");
      return;
    }
    folderNames = [cname];
  } else {
    folderNames = [presetVal];
  }
  const idleShutdownMin = Math.max(5, Number((idleInput && idleInput.value) || 30));

  if (btnEl) btnEl.disabled = true;
  try {
    const res = await bridge.colabOneClickDeploy({
      action: "provisionGDrive",
      targetRootDir,
      folderNames,
      idleShutdownMin,
      openFolderAfter: true,
    });
    if (res && res.ok) {
      await refreshToolkitGpuStatus(false);
    }
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

async function triggerColabWebDeployOnly(btnEl) {
  const bridge = window.h3Studio || window.h3api;
  if (!bridge || typeof bridge.colabOneClickDeploy !== "function") return;
  if (btnEl) btnEl.disabled = true;
  try {
    await bridge.colabOneClickDeploy({ action: "openColabNotebookUrl", url: "https://colab.research.google.com/" });
    showToast("🌐 已在默认浏览器打开 Google Colab（请人手按 Ctrl+F9 运行，0 封号风险）", "success");
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

// 2) 独立「Colab 连接」弹窗（支持 Tab1: Google 云盘安全直通 + Tab2: 外部服务器备用）
async function openColabConnectModal() {
  const bridge = window.h3Studio || window.h3api;
  let statusRes = null;
  if (bridge && typeof bridge.colabOneClickDeploy === "function") {
    try {
      statusRes = await bridge.colabOneClickDeploy({ action: "status" });
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_modal.js:openColabConnectModal", _swallowErr); }
  }
  TK_COLAB_LAST_STATUS = statusRes;
  if (statusRes && statusRes.upstreamUrl && /^https?:\/\//i.test(statusRes.upstreamUrl) && !statusRes.upstreamUrl.includes("workers.dev")) {
    // 若用户当前明确配了外部独立自建地址才默认切外部 Tab，否则一律默认云盘安全直通
    TK_COLAB_CONNECT_TAB = "external";
  } else {
    TK_COLAB_CONNECT_TAB = "gdrive";
  }
  renderColabConnectModal(statusRes);
  startColabModalStatusPolling();
}

function startColabModalStatusPolling() {
  if (TK_COLAB_MODAL_POLL_TIMER) {
    clearInterval(TK_COLAB_MODAL_POLL_TIMER);
    TK_COLAB_MODAL_POLL_TIMER = null;
  }
  TK_COLAB_MODAL_POLL_TIMER = setInterval(async () => {
    const modal = document.getElementById("tkColabConnectModal");
    if (!modal || modal.style.display !== "flex") {
      clearInterval(TK_COLAB_MODAL_POLL_TIMER);
      TK_COLAB_MODAL_POLL_TIMER = null;
      return;
    }
    if (TK_COLAB_CONNECT_TAB !== "gdrive" || TK_GDRIVE_EDITING_URL_PATH) return;
    const bridge = window.h3Studio || window.h3api;
    if (!bridge || typeof bridge.colabOneClickDeploy !== "function") return;
    try {
      const res = await bridge.colabOneClickDeploy({ action: "status" });
      if (res && res.ok) {
        TK_COLAB_LAST_STATUS = res;
        updateGDriveLiveSubsections(res);
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_modal.js:startColabModalStatusPolling", _swallowErr); }
  }, 4000);
}

function switchColabConnectTab(tab) {
  TK_COLAB_CONNECT_TAB = tab === "external" ? "external" : "gdrive";
  renderColabConnectModal(TK_COLAB_LAST_STATUS);
}

function normUiGDrivePath(p) {
  return String(p || "")
    .trim()
    .replace(/\//g, "\\")
    .replace(/\\+$/, "")
    .toLowerCase();
}

// 人性化格式化本地 Google 云盘路径（隐藏 .shortcut-targets-by-id 乱码哈希，保留盘符与文件夹层级）
function formatFriendlyGDrivePath(rawPath, isSharedShortcut) {
  const raw = String(rawPath || "").trim();
  if (!raw) return "";
  const shortcutMatch = raw.match(/^(.*[\\/])\.shortcut-targets-by-id[\\/][^\\/]+[\\/](.+)$/i);
  if (shortcutMatch) {
    const rawPrefix = shortcutMatch[1].replace(/\//g, "\\");
    const shortPrefix = /^[A-Za-z]:\\$/.test(rawPrefix)
      ? rawPrefix
      : `${rawPrefix.slice(0, 3)}…\\`;
    const subRel = shortcutMatch[2].replace(/[\\/]+/g, " ▸ ");
    return `${shortPrefix}[Google 云盘共享快捷目录] ▸ ${subRel}`;
  }
  const myDriveMatch = raw.match(/^([A-Za-z]:[\\/])(My Drive|我的云端硬盘)[\\/](.+)$/i);
  if (myDriveMatch) {
    return `${myDriveMatch[1]}${myDriveMatch[2]} ▸ ${myDriveMatch[3].replace(/[\\/]+/g, " ▸ ")}`;
  }
  if (isSharedShortcut && raw.length > 54) {
    const parts = raw.split(/[\\/]/).filter(Boolean);
    if (parts.length >= 3) {
      return `${parts[0]}\\ [云盘快捷目录] ▸ ${parts[parts.length - 1]}`;
    }
  }
  return raw;
}

// 统一计算云盘通道顶栏状态与 4 格真实指标（消除「0 在线但显示 2 槽」的歧义）
function computeGDriveSummaryModel(statusRes) {
  const gd = (statusRes && statusRes.gdrive) || {};
  const nodes = Array.isArray(gd.nodes) ? gd.nodes : [];
  const fCount = Array.isArray(gd.folders) ? gd.folders.length : nodes.length;
  const onlineCount = Number(gd.onlineCount || 0);
  const onlineSlots = nodes
    .filter((n) => n && n.online)
    .reduce((sum, n) => sum + (Number(n.maxSlots) || 2), 0);
  const maxConfiguredSlots = Number(gd.totalSlots != null ? gd.totalSlots : fCount * 2);
  const activeUsers = Math.max(1, Number(gd.activeUserCount || 1));
  const fairQuota = Number(gd.myFairQuota != null ? gd.myFairQuota : fCount > 0 ? 2 : 0);

  const gwAlive = Boolean(statusRes && statusRes.gatewayRunning);
  const rawUpstream =
    statusRes && statusRes.upstreamUrl && !statusRes.upstreamUrl.includes("please-set")
      ? statusRes.upstreamUrl
      : "";
  const isGdActive = Boolean(gwAlive && /^gdrive:/i.test(rawUpstream));

  let badgeText = "⚪ 待添加文件夹";
  let badgeTone = "muted";
  let headlineText = "尚未添加 Google 云盘算力文件夹";
  let subHintText = "请点击下方列表右上角「🔍 自动扫描云盘」或「➕ 添加文件夹」绑定 H3 目录";

  if (isGdActive && onlineCount > 0) {
    badgeText = "🟢 通道已接通 · 正在接单";
    badgeTone = "green";
    headlineText = `Google 云盘安全通道运行中（${onlineCount} 台算力机在线）`;
    subHintText = "跑片任务正通过本地 Google 云盘同步收发，全程 0 穿透隧道、0 封号风险";
  } else if (isGdActive && onlineCount === 0) {
    badgeText = "🟡 通道已开启 · 待网页开机";
    badgeTone = "amber";
    headlineText = "云盘安全通道已就绪，等待 Colab 算力机开机";
    subHintText = "请在下方文件夹列表中点「🌐 去网页开机 (Ctrl+F9)」，Colab 运行后自动变绿接单";
  } else if (fCount > 0) {
    badgeText = gwAlive ? "⚡ 待启用云盘通道" : "⚪ 尚未启用通道";
    badgeTone = "amber";
    headlineText = `已添加 ${fCount} 个云盘文件夹，请点底部绿色按钮启用通道`;
    subHintText = "启用后本机工作台将自动接管下方列表中的云盘目录进行收发排片";
  }

  const slotHtml =
    onlineCount > 0
      ? `<span style="color:var(--green);">${onlineSlots} 槽</span><small>/ 共 ${maxConfiguredSlots} 槽</small>`
      : maxConfiguredSlots > 0
      ? `<span style="color:var(--muted);">0 槽</span><small>开机后 ${maxConfiguredSlots} 槽</small>`
      : `<span style="color:var(--muted);">0 槽</span>`;

  const quotaHtml =
    onlineCount > 0
      ? `<span style="color:var(--green);">${fairQuota} 槽</span>`
      : fCount > 0
      ? `<span style="color:var(--text-soft, var(--text));">${fairQuota} 槽</span><small>开机生效</small>`
      : `<span style="color:var(--muted);">0 槽</span>`;

  const metricsHtml = `
    <div class="gd-metric-cell">
      <span class="gd-metric-label">🖥️ 已开机节点</span>
      <div class="gd-metric-val">
        <span style="color:${onlineCount > 0 ? "var(--green)" : "var(--text)"};">${onlineCount}</span>
        <small>/ ${fCount} 台</small>
      </div>
    </div>
    <div class="gd-metric-cell">
      <span class="gd-metric-label">⚡ 当前可用并发</span>
      <div class="gd-metric-val">${slotHtml}</div>
    </div>
    <div class="gd-metric-cell">
      <span class="gd-metric-label">👥 同组在线同伴</span>
      <div class="gd-metric-val">
        <span>${activeUsers} 人</span>
        <small>公平轮跑</small>
      </div>
    </div>
    <div class="gd-metric-cell">
      <span class="gd-metric-label">🎯 我的公平配额</span>
      <div class="gd-metric-val">${quotaHtml}</div>
    </div>
  `;

  return {
    gwAlive,
    isGdActive,
    fCount,
    onlineCount,
    badgeText,
    badgeTone,
    headlineText,
    subHintText,
    metricsHtml,
  };
}

function applyBadgeToneStyle(el, tone) {
  if (!el) return;
  const colorVar = tone === "green" ? "var(--green)" : tone === "amber" ? "var(--amber)" : "var(--muted)";
  el.style.color = colorVar;
  el.style.background = `color-mix(in srgb, ${colorVar} 15%, transparent)`;
  el.style.borderColor = `color-mix(in srgb, ${colorVar} 38%, transparent)`;
}

function buildGDriveNodesHtml(gd) {
  const nodes = Array.isArray(gd && gd.nodes) ? gd.nodes : [];
  if (nodes.length === 0) {
    return `
      <div style="border:1px dashed var(--line);border-radius:10px;padding:20px 16px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:8px;background:var(--panel);">
        <div style="font-size:13px;font-weight:800;color:var(--text);">📂 文件夹列表为空（添加后的 H3 云盘目录会显示在这里）</div>
        <div style="font-size:11.5px;color:var(--muted);line-height:1.6;max-width:470px;text-align:left;">
          • <strong>主号号主</strong>：可先在「Google Colab 一键部署」生成 <code>H3-1</code> 目录，再点右上角 <strong>「🔍 自动扫描云盘」</strong>。<br/>
          • <strong>同组搭档</strong>：在网页云盘「与我共享」右键 <code>H3-1</code> →「添加快捷方式到云端硬盘」，同步后点右上角 <strong>「➕ 添加文件夹」</strong> 即可看到！
        </div>
        <div style="display:flex;gap:8px;margin-top:4px;">
          <button type="button" class="btn" style="height:32px;padding:0 12px;font-size:12px;" onclick="rescanGDriveFolders(this)">🔍 自动扫描本机云盘</button>
          <button type="button" class="btn btn-primary" style="height:32px;padding:0 12px;font-size:12px;font-weight:700;" onclick="manualAddGDriveFolder()">➕ 手动选择文件夹</button>
        </div>
      </div>
    `;
  }

  return nodes
    .map((nd, idx) => {
      const rawPath = String(nd.path || "");
      const safePathAttr = encodeURIComponent(rawPath);
      const isEditingUrl =
        Boolean(TK_GDRIVE_EDITING_URL_PATH) &&
        normUiGDrivePath(TK_GDRIVE_EDITING_URL_PATH) === normUiGDrivePath(rawPath);
      const isJustAdded =
        Boolean(TK_LAST_ADDED_GDRIVE_PATH) &&
        normUiGDrivePath(rawPath) === normUiGDrivePath(TK_LAST_ADDED_GDRIVE_PATH);

      const statusTone = nd.online ? "var(--green)" : nd.exists ? "var(--muted)" : "var(--amber)";
      const statusText = nd.online ? "🟢 在线接单中" : nd.exists ? "⚪ 未开机" : "⚠️ 本地目录未同步";
      const sourceTag = nd.isSharedShortcut ? "云盘共享快捷方式" : "本机云盘目录";
      const friendlyPath = formatFriendlyGDrivePath(rawPath, nd.isSharedShortcut);

      const idleRemainMin =
        nd.online && nd.idleShutdownMin > 0
          ? Math.max(1, Math.ceil((nd.idleShutdownMin * 60 - (nd.idleSec || 0)) / 60))
          : nd.idleShutdownMin || 30;

      const cardStateCls = [
        "gd-node-card",
        nd.online ? "is-online" : "",
        !nd.online && !nd.exists ? "is-missing" : "",
        isJustAdded ? "is-just-added" : "",
      ]
        .filter(Boolean)
        .join(" ");

      const rightTelemetryHtml = nd.online
        ? `<span style="color:var(--green);font-weight:700;white-space:nowrap;">⚡ 并发 ${nd.activeSlots || 0}/${nd.maxSlots || 2} · 队列 ${nd.pendingInboxCount || 0} · 已出 ${nd.completedCount || 0} · ${Number(nd.estimatedCuUsed || 0).toFixed(2)} CU · ${idleRemainMin}m 闲置断电</span>`
        : nd.pendingInboxCount > 0
        ? `<span style="color:var(--amber);font-weight:600;white-space:nowrap;">📥 排队 ${nd.pendingInboxCount} 条（开机自动接单）</span>`
        : `<span style="white-space:nowrap;opacity:0.85;">点击路径可直接打开文件夹</span>`;

      return `
        <div class="${cardStateCls}" data-gdrive-path="${escapeHtmlText(rawPath)}">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <div style="display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap;">
              <span style="font-size:13px;font-weight:800;color:var(--text);">📁 ${escapeHtmlText(nd.folderName || nd.name || `节点${idx + 1}`)}</span>
              <span style="font-size:11px;padding:1.5px 8px;border-radius:99px;font-weight:700;color:${statusTone};background:color-mix(in srgb, ${statusTone} 14%, transparent);border:1px solid color-mix(in srgb, ${statusTone} 34%, transparent);">${statusText}</span>
              ${
                nd.online && nd.gpuName
                  ? `<span style="font-size:10.5px;padding:1px 7px;border-radius:6px;font-weight:700;color:var(--green);background:color-mix(in srgb, var(--green) 12%, transparent);">${escapeHtmlText(nd.gpuName)}</span>`
                  : ""
              }
              <span style="font-size:10.5px;padding:1px 6px;border-radius:6px;color:var(--muted);background:var(--panel-2);">${sourceTag}</span>
              ${
                isJustAdded
                  ? `<span style="font-size:10.5px;padding:1px 7px;border-radius:99px;font-weight:700;color:var(--blue-bright);background:color-mix(in srgb, var(--blue-bright) 16%, transparent);">✨ 刚添加</span>`
                  : ""
              }
            </div>
            <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
              ${
                nd.online
                  ? `
                <button type="button" class="btn" style="height:26px;padding:0 8px;font-size:11px;" title="在浏览器打开该节点的 Colab 页面" onclick="openNodeColabWeb('${safePathAttr}', '${encodeURIComponent(nd.colabWebUrl || "")}')">🌐 网页</button>
                <button type="button" class="btn" style="height:26px;padding:0 8px;font-size:11px;" title="在 Windows 资源管理器中打开该本地云盘文件夹，查看里面的文件" onclick="openNodeLocalDir('${safePathAttr}')">📂 查看文件夹</button>
                <button type="button" class="btn" style="height:26px;padding:0 7px;font-size:11px;" title="绑定或修改该文件夹对应的 Colab 笔记本链接" onclick="toggleNodeUrlBindInput('${safePathAttr}')">🔗 ${nd.colabWebUrl ? "已绑链接" : "绑链接"}</button>
                <button type="button" class="btn" style="height:26px;padding:0 8px;font-size:11px;color:var(--amber);" title="向在线 Colab 发送安全关机指令释放 GPU" data-confirm="0" onclick="triggerNodeRemoteShutdown(this, '${safePathAttr}')">🛑 远程关机</button>
              `
                  : `
                <button type="button" class="btn" style="height:26px;padding:0 9px;font-size:11px;font-weight:700;color:var(--blue-bright);border-color:color-mix(in srgb, var(--blue-bright) 42%, var(--line-soft));background:color-mix(in srgb, var(--blue-bright) 10%, transparent);" title="在普通浏览器打开该节点的 Colab 网页，人工按一次 Ctrl+F9 安全开机" onclick="openNodeColabWeb('${safePathAttr}', '${encodeURIComponent(nd.colabWebUrl || "")}')">🌐 去网页开机 (Ctrl+F9)</button>
                <button type="button" class="btn" style="height:26px;padding:0 8px;font-size:11px;" title="在资源管理器中直接打开查看这个云盘文件夹" onclick="openNodeLocalDir('${safePathAttr}')">📂 查看文件夹</button>
                <button type="button" class="btn" style="height:26px;padding:0 7px;font-size:11px;" title="绑定该文件夹对应的 Colab 笔记本固定网址，下次点开机直接直达" onclick="toggleNodeUrlBindInput('${safePathAttr}')">🔗 ${nd.colabWebUrl ? "已绑链接" : "绑开机链接"}</button>
              `
              }
              <button type="button" class="btn" style="height:26px;padding:0 6px;font-size:11px;color:var(--muted);" title="从本机列表中移除（不会删除云盘里的任何文件）" onclick="removeGDriveFolderFromList('${safePathAttr}')">✖</button>
            </div>
          </div>

          <div class="gd-node-loc-row">
            <button type="button" class="gd-node-path-btn" title="本地真实路径：${escapeHtmlText(rawPath)}&#10;（点击直接在资源管理器中打开此文件夹）" onclick="openNodeLocalDir('${safePathAttr}')">
              <span style="flex-shrink:0;">📍 位置：</span>
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:'JetBrains Mono',monospace;font-size:11px;">${escapeHtmlText(friendlyPath)}</span>
            </button>
            ${rightTelemetryHtml}
          </div>

          ${
            isEditingUrl
              ? `
            <div style="display:flex;gap:6px;align-items:center;padding-top:4px;border-top:1px dashed var(--line-soft);">
              <input type="text" id="tkNodeUrlBindField" class="input-box" style="flex:1;height:28px;font-size:11.5px;font-family:'JetBrains Mono',monospace;" placeholder="粘贴浏览器打开启动器后的 https://colab.research.google.com/drive/... 网址" value="${escapeHtmlText(nd.colabWebUrl || "")}" />
              <button type="button" class="btn btn-primary" style="height:28px;padding:0 10px;font-size:11px;" onclick="saveNodeUrlBind('${safePathAttr}')">保存链接</button>
              <button type="button" class="btn" style="height:28px;padding:0 8px;font-size:11px;" onclick="toggleNodeUrlBindInput('')">取消</button>
            </div>
          `
              : ""
          }
        </div>
      `;
    })
    .join("");
}

function updateGDriveLiveSubsections(statusRes) {
  const gd = (statusRes && statusRes.gdrive) || {};
  const model = computeGDriveSummaryModel(statusRes);

  const bannerEl = document.getElementById("tkGDriveTopBanner");
  if (bannerEl) {
    bannerEl.classList.toggle("is-active", model.isGdActive && model.onlineCount > 0);
  }
  const headTitleEl = document.getElementById("tkGDriveBannerHeadline");
  if (headTitleEl) headTitleEl.textContent = model.headlineText;
  const subHintEl = document.getElementById("tkGDriveBannerSubHint");
  if (subHintEl) subHintEl.textContent = model.subHintText;

  const gwBadge = document.getElementById("tkColabModalGwBadge");
  if (gwBadge) {
    gwBadge.textContent = model.badgeText;
    applyBadgeToneStyle(gwBadge, model.badgeTone);
  }
  const summaryEl = document.getElementById("tkGDrivePoolSummaryBar");
  if (summaryEl) {
    summaryEl.innerHTML = model.metricsHtml;
  }
  const folderCntBadge = document.getElementById("tkGDriveFolderCountBadge");
  if (folderCntBadge) {
    folderCntBadge.textContent = `共 ${model.fCount} 个`;
  }
  const listEl = document.getElementById("tkGDriveNodesContainer");
  if (listEl && !TK_GDRIVE_EDITING_URL_PATH) {
    listEl.innerHTML = buildGDriveNodesHtml(gd);
  }
}

function captureGDriveDraftInputs() {
  const userEl = document.getElementById("tkGDriveUserInput");
  const idleEl = document.getElementById("tkGDriveIdleMinInput");
  return {
    hasUserDom: Boolean(userEl),
    userVal: userEl ? userEl.value : "",
    hasIdleDom: Boolean(idleEl),
    idleVal: idleEl ? idleEl.value : "",
  };
}

function renderColabConnectModal(statusRes = null) {
  const draft = captureGDriveDraftInputs();
  let modal = document.getElementById("tkColabConnectModal");
  if (!modal) {
    modal = document.createElement("div");
    modal.id = "tkColabConnectModal";
    modal.className = "modal-backdrop";
    modal.onclick = (e) => {
      if (e.target === modal) closeColabConnectModal();
    };
    document.body.appendChild(modal);
  }

  const gwAlive = Boolean(statusRes && statusRes.gatewayRunning);
  const rawUpstream =
    statusRes && statusRes.upstreamUrl && !statusRes.upstreamUrl.includes("please-set")
      ? statusRes.upstreamUrl
      : "";
  const gd = (statusRes && statusRes.gdrive) || { folders: [], nodes: [], onlineCount: 0, totalSlots: 0, activeUserCount: 1, myFairQuota: 2, idleShutdownMin: 30 };
  const summaryModel = computeGDriveSummaryModel(statusRes);
  const cleanExternalUrl = (!/^gdrive:/i.test(rawUpstream) && rawUpstream ? rawUpstream : "").replace(/\/@[^/]+$/, "");
  const savedUser = draft.hasUserDom
    ? draft.userVal
    : localStorage.getItem("h3_colab_user_name") || (statusRes && statusRes.colabUserName) || gd.userName || "";
  const effectiveIdleMin = draft.hasIdleDom && draft.idleVal !== ""
    ? Number(draft.idleVal)
    : Number(gd.idleShutdownMin || 30);
  const savedKey = localStorage.getItem("h3_colab_access_key") || "";
  const isTabGd = TK_COLAB_CONNECT_TAB !== "external";

  const badgeToneColor =
    summaryModel.badgeTone === "green"
      ? "var(--green)"
      : summaryModel.badgeTone === "amber"
      ? "var(--amber)"
      : "var(--muted)";

  modal.innerHTML = `
    <div class="modal-card" style="width:640px;max-width:95vw;" onclick="event.stopPropagation()">
      <div class="modal-header">
        <div class="modal-title-group">
          <div class="modal-icon-badge" style="background:linear-gradient(135deg, color-mix(in srgb, var(--green) 26%, transparent), color-mix(in srgb, var(--blue-bright) 22%, transparent));">
            <svg class="svg-ic" style="color:var(--green);"><use href="#ic-link"></use></svg>
          </div>
          <div>
            <h3 class="modal-title-text">🔗 Colab 算力连接与云盘节点中枢</h3>
            <div class="modal-sub-text">支持 2 人固定编组公平轮跑 · 多云盘闲置算力自动借用与平滑退让</div>
          </div>
        </div>
        <button class="modal-close-btn" onclick="closeColabConnectModal()" title="关闭">
          <svg class="svg-ic" style="width:15px;height:15px;"><use href="#ic-close"></use></svg>
        </button>
      </div>

      <div class="modal-body" style="gap:11px;">
        <!-- 顶部双模式切换胶囊 -->
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;background:var(--panel-2);padding:4px;border-radius:10px;border:1px solid var(--line-soft);">
          <button type="button" class="btn ${isTabGd ? "btn-primary" : ""}" style="height:32px;font-size:12px;font-weight:700;justify-content:center;border-radius:7px;" onclick="switchColabConnectTab('gdrive')">
            <span>☁️ Google 云盘安全直通（0封号推荐）</span>
          </button>
          <button type="button" class="btn ${!isTabGd ? "btn-primary" : ""}" style="height:32px;font-size:12px;font-weight:600;justify-content:center;border-radius:7px;" onclick="switchColabConnectTab('external')">
            <span>🌐 外部服务器网址（RunPod / 备用）</span>
          </button>
        </div>

        ${
          isTabGd
            ? `
          <!-- 第 1 段：顶部总状态横幅 + 4 格无歧义实时指标 -->
          <div id="tkGDriveTopBanner" class="gd-hub-banner ${summaryModel.isGdActive && summaryModel.onlineCount > 0 ? "is-active" : ""}">
            <div class="gd-hub-banner-head">
              <div style="display:flex;flex-direction:column;gap:2px;min-width:0;">
                <div id="tkGDriveBannerHeadline" style="font-size:13px;font-weight:800;color:var(--text);">${escapeHtmlText(summaryModel.headlineText)}</div>
                <div id="tkGDriveBannerSubHint" style="font-size:11px;color:var(--muted);line-height:1.4;">${escapeHtmlText(summaryModel.subHintText)}</div>
              </div>
              <span id="tkColabModalGwBadge" style="font-size:11px;padding:3px 10px;border-radius:99px;font-weight:700;white-space:nowrap;color:${badgeToneColor};background:color-mix(in srgb, ${badgeToneColor} 15%, transparent);border:1px solid color-mix(in srgb, ${badgeToneColor} 38%, transparent);">
                ${summaryModel.badgeText}
              </span>
            </div>
            <div id="tkGDrivePoolSummaryBar" class="gd-hub-metrics">
              ${summaryModel.metricsHtml}
            </div>
          </div>

          <!-- 第 2 段：核心主视区 —— 已添加的 Google 云盘算力文件夹（按钮与列表紧挨「所点即所得」） -->
          <div class="gd-folder-section">
            <div class="gd-folder-sec-head">
              <div style="display:flex;align-items:center;gap:7px;">
                <span style="font-size:12.5px;font-weight:800;color:var(--text);">📁 已添加的 Google 云盘算力文件夹</span>
                <span id="tkGDriveFolderCountBadge" style="font-size:11px;padding:1.5px 8px;border-radius:99px;font-weight:700;color:var(--blue-bright);background:color-mix(in srgb, var(--blue-bright) 14%, transparent);font-variant-numeric:tabular-nums;">共 ${summaryModel.fCount} 个</span>
              </div>
              <div style="display:flex;align-items:center;gap:6px;">
                <button type="button" class="btn" style="height:28px;padding:0 10px;font-size:11.5px;" title="自动扫描本机 Google 云盘中的 H3-* 文件夹" onclick="rescanGDriveFolders(this)">🔍 自动扫描云盘</button>
                <button type="button" class="btn btn-primary" style="height:28px;padding:0 11px;font-size:11.5px;font-weight:700;" title="手动选择云盘里的 H3 文件夹（添加后立即显示在正下方列表中）" onclick="manualAddGDriveFolder()">➕ 添加文件夹</button>
              </div>
            </div>
            <div id="tkGDriveNodesContainer" class="gd-folder-list">
              ${buildGDriveNodesHtml(gd)}
            </div>
          </div>

          <!-- 第 3 段：底部低频参数条 + 主操作按钮 -->
          <div class="gd-settings-strip">
            <div class="gd-inline-field">
              <label for="tkGDriveUserInput" title="用于同组双人 1:1 公平交替排片">👤 我的署名</label>
              <input type="text" id="tkGDriveUserInput" class="input-box" style="flex:1;height:30px;font-size:12px;" placeholder="必填，如：成员A（区分同组搭档）" value="${escapeHtmlText(savedUser)}" />
            </div>
            <div class="gd-inline-field">
              <label for="tkGDriveIdleMinInput" title="Colab 算力机无任务闲置超过该时长后自动断电省算力">⏱️ 闲置断电</label>
              <input type="number" id="tkGDriveIdleMinInput" class="input-box" style="width:74px;height:30px;font-size:12px;font-variant-numeric:tabular-nums;text-align:center;" min="5" max="240" value="${effectiveIdleMin}" />
              <span style="font-size:11.5px;color:var(--muted);white-space:nowrap;">分钟</span>
            </div>
          </div>

          <button type="button" class="btn btn-success" style="height:40px;font-size:13px;font-weight:700;justify-content:center;" onclick="connectGDriveFromModal(this)">
            <span>${
              summaryModel.isGdActive
                ? "✅ 云盘安全通道运行中（点击保存参数并刷新连接）"
                : "🚀 一键启用 Google 云盘安全通道（自动开启网关并接管出片）"
            }</span>
          </button>
        `
            : `
          <!-- 备用外部服务器模式（完整保留原有连接逻辑，供 RunPod / Vast.ai 自建算力使用） -->
          <div style="background:var(--panel-2);border:1px solid var(--line-soft);border-radius:12px;padding:11px 14px;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
            <div style="display:flex;flex-direction:column;gap:3px;">
              <div style="display:flex;align-items:center;gap:8px;">
                <span style="font-size:12.5px;font-weight:700;color:var(--text);">本地转换网关 (18188)</span>
                <span id="tkColabModalGwBadge" style="font-size:11px;padding:2px 8px;border-radius:99px;font-weight:700;background:${gwAlive ? "color-mix(in srgb, var(--green) 16%, transparent)" : "var(--panel)"};color:${gwAlive ? "var(--green)" : "var(--amber)"};border:1px solid ${gwAlive ? "color-mix(in srgb, var(--green) 42%, transparent)" : "color-mix(in srgb, var(--amber) 38%, transparent)"};">
                  ${gwAlive ? "● 网关已开启" : "○ 网关未开启"}
                </span>
              </div>
              <span style="font-size:11px;color:var(--muted);">提示：Google Colab 官方已严查外部穿透隧道，Colab 账号请优先使用左侧「☁️ Google 云盘安全直通」</span>
            </div>
            <button type="button" class="btn ${gwAlive ? "" : "btn-primary"}" id="btnOneClickStartGateway" style="height:32px;padding:0 12px;font-size:12px;font-weight:700;" onclick="oneClickStartColabGateway(this)">
              <span>${gwAlive ? "⚡ 重新检测网关" : "⚡ 一键开启网关"}</span>
            </button>
          </div>

          <div style="background:var(--panel-2);border:1px solid var(--line-soft);border-radius:12px;padding:13px 14px;display:flex;flex-direction:column;gap:10px;">
            <div style="display:flex;flex-direction:column;gap:4px;">
              <label style="font-size:11.5px;color:var(--text);font-weight:700;">🌐 外部 ComfyUI / 算力服务器网址（如 RunPod / Vast.ai 直连地址）</label>
              <input type="text" id="tkColabTunnelInput" class="input-box" style="font-family:'JetBrains Mono',monospace;font-size:12px;" placeholder="https://xxxx-8188.proxy.runpod.net" value="${escapeHtmlText(cleanExternalUrl)}" />
            </div>

            <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
              <div style="display:flex;flex-direction:column;gap:4px;">
                <label style="font-size:11.5px;color:var(--text);font-weight:700;">👤 用户名 / 署名</label>
                <input type="text" id="tkColabUserNameInput" class="input-box" style="font-size:12px;" placeholder="可选填" value="${escapeHtmlText(savedUser)}" />
              </div>
              <div style="display:flex;flex-direction:column;gap:4px;">
                <label style="font-size:11.5px;color:var(--amber);font-weight:700;display:flex;align-items:center;justify-content:space-between;">
                  <span>🔑 连接密码</span>
                  <span style="font-size:10.5px;color:var(--blue-bright);cursor:pointer;font-weight:600;" onclick="const p=document.getElementById('tkColabAccessKeyInput');if(p)p.type=p.type==='password'?'text':'password';">显示/隐藏</span>
                </label>
                <input type="password" id="tkColabAccessKeyInput" class="input-box" style="font-size:12px;font-family:'JetBrains Mono',monospace;" placeholder="可选填" value="${escapeHtmlText(savedKey)}" />
              </div>
            </div>

            <button type="button" class="btn btn-success" style="height:40px;font-size:13px;font-weight:700;justify-content:center;margin-top:2px;" onclick="syncColabTunnelFromModal(this)">
              <span>🚀 开启网关并连接外部服务器</span>
            </button>

            <div id="tkColabTunnelStatusText" style="font-size:11.5px;line-height:1.5;color:${gwAlive && cleanExternalUrl ? "var(--green)" : "var(--muted)"};">
              ${
                gwAlive && cleanExternalUrl
                  ? `✅ 当前已连通外部地址：${escapeHtmlText(cleanExternalUrl)}`
                  : "提示：若使用 Google Colab Pro+ / Flow Ultra 账号，请切回左侧「☁️ Google 云盘安全直通」以保障 0 封号。"
              }
            </div>
          </div>
        `
        }
      </div>

      <div class="modal-footer" style="justify-content:space-between;">
        <button type="button" class="btn" style="font-size:12px;" onclick="openColabTutorialFromModal()">📖 查看团队云盘部署教程</button>
        <button type="button" class="btn" onclick="closeColabConnectModal()">关闭</button>
      </div>
    </div>
  `;
  modal.style.display = "flex";
}

function highlightRecentlyAddedGDriveCard(targetPath) {
  TK_LAST_ADDED_GDRIVE_PATH = String(targetPath || "");
  if (TK_LAST_ADDED_GDRIVE_TIMER) clearTimeout(TK_LAST_ADDED_GDRIVE_TIMER);
  if (!TK_LAST_ADDED_GDRIVE_PATH) return;
  setTimeout(() => {
    const card = document.querySelector("#tkGDriveNodesContainer .gd-node-card.is-just-added");
    if (card && typeof card.scrollIntoView === "function") {
      card.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, 40);
  TK_LAST_ADDED_GDRIVE_TIMER = setTimeout(() => {
    TK_LAST_ADDED_GDRIVE_PATH = "";
    const card = document.querySelector("#tkGDriveNodesContainer .gd-node-card.is-just-added");
    if (card) card.classList.remove("is-just-added");
  }, 5000);
}

async function rescanGDriveFolders(btnEl) {
  const bridge = window.h3Studio || window.h3api;
  if (!bridge || typeof bridge.colabOneClickDeploy !== "function") return;
  if (btnEl) btnEl.disabled = true;
  try {
    const prevFolders = new Set(
      ((TK_COLAB_LAST_STATUS && TK_COLAB_LAST_STATUS.gdrive && TK_COLAB_LAST_STATUS.gdrive.folders) || []).map((p) =>
        normUiGDrivePath(p)
      )
    );
    const res = await bridge.colabOneClickDeploy({ action: "scanGDrive", mergeDiscovered: true });
    if (res && res.ok) {
      const st = await bridge.colabOneClickDeploy({ action: "status" });
      TK_COLAB_LAST_STATUS = st;
      const newFolders = (st && st.gdrive && st.gdrive.folders) || [];
      const firstNew = newFolders.find((p) => !prevFolders.has(normUiGDrivePath(p)));
      if (firstNew) TK_LAST_ADDED_GDRIVE_PATH = firstNew;
      renderColabConnectModal(st);
      if (firstNew) highlightRecentlyAddedGDriveCard(firstNew);
      const cnt = newFolders.length;
      showToast(
        cnt > 0
          ? `🔍 已在下方列表载入 ${cnt} 个云盘文件夹`
          : "未自动扫到 H3-* 目录，请点列表右上角「➕ 添加文件夹」手动选择",
        cnt > 0 ? "success" : "info"
      );
    }
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

async function manualAddGDriveFolder() {
  const bridge = window.h3Studio || window.h3api;
  if (!bridge || typeof bridge.colabOneClickDeploy !== "function") return;
  const pick = await bridge.colabOneClickDeploy({
    action: "browseGDriveFolder",
    title: "选择云盘中的桥接文件夹（如 H3-1 ~ H3-5，支持共享快捷方式目录）",
  });
  if (!pick || !pick.ok || !pick.folderPath) return;
  const pickedPath = String(pick.folderPath).trim();
  const curFolders = Array.from(
    (TK_COLAB_LAST_STATUS && TK_COLAB_LAST_STATUS.gdrive && TK_COLAB_LAST_STATUS.gdrive.folders) || []
  );
  const alreadyExists = curFolders.some((p) => normUiGDrivePath(p) === normUiGDrivePath(pickedPath));
  if (!alreadyExists) {
    curFolders.push(pickedPath);
    await bridge.colabOneClickDeploy({ action: "saveGDriveFolders", folders: curFolders });
  }
  const st = await bridge.colabOneClickDeploy({ action: "status" });
  TK_COLAB_LAST_STATUS = st;
  TK_LAST_ADDED_GDRIVE_PATH = pickedPath;
  renderColabConnectModal(st);
  highlightRecentlyAddedGDriveCard(pickedPath);
  const folderShortName = pickedPath.split(/[\\/]/).filter(Boolean).pop() || pickedPath;
  showToast(
    alreadyExists
      ? `📍 「${folderShortName}」已在下方文件夹列表中（已为你高亮定位）`
      : `➕ 已添加「${folderShortName}」，已在下方文件夹列表中高亮显示！`,
    alreadyExists ? "info" : "success"
  );
}

async function removeGDriveFolderFromList(encodedPath) {
  const target = decodeURIComponent(encodedPath || "");
  const bridge = window.h3Studio || window.h3api;
  if (!target || !bridge || typeof bridge.colabOneClickDeploy !== "function") return;
  const curFolders = Array.from((TK_COLAB_LAST_STATUS && TK_COLAB_LAST_STATUS.gdrive && TK_COLAB_LAST_STATUS.gdrive.folders) || []);
  const next = curFolders.filter((p) => normUiGDrivePath(p) !== normUiGDrivePath(target));
  await bridge.colabOneClickDeploy({ action: "saveGDriveFolders", folders: next });
  if (TK_LAST_ADDED_GDRIVE_PATH && normUiGDrivePath(TK_LAST_ADDED_GDRIVE_PATH) === normUiGDrivePath(target)) {
    TK_LAST_ADDED_GDRIVE_PATH = "";
  }
  const st = await bridge.colabOneClickDeploy({ action: "status" });
  TK_COLAB_LAST_STATUS = st;
  renderColabConnectModal(st);
  showToast("已从本机列表中移除该云盘目录（云盘内文件完好保留）", "info");
}

function toggleNodeUrlBindInput(encodedPath) {
  TK_GDRIVE_EDITING_URL_PATH = encodedPath ? decodeURIComponent(encodedPath) : "";
  renderColabConnectModal(TK_COLAB_LAST_STATUS);
  if (TK_GDRIVE_EDITING_URL_PATH) {
    setTimeout(() => {
      const el = document.getElementById("tkNodeUrlBindField");
      if (el) el.focus();
    }, 40);
  }
}

async function saveNodeUrlBind(encodedPath) {
  const fp = decodeURIComponent(encodedPath || "");
  const el = document.getElementById("tkNodeUrlBindField");
  const url = el ? el.value.trim() : "";
  const bridge = window.h3Studio || window.h3api;
  if (!bridge || typeof bridge.colabOneClickDeploy !== "function") return;
  if (url && !/^https:\/\/colab\.research\.google\.com\//i.test(url)) {
    showToast("请粘贴以 https://colab.research.google.com/ 开头的笔记本链接", "warn");
    return;
  }
  await bridge.colabOneClickDeploy({ action: "saveNodeNotebookUrl", folderPath: fp, url });
  TK_GDRIVE_EDITING_URL_PATH = "";
  const st = await bridge.colabOneClickDeploy({ action: "status" });
  TK_COLAB_LAST_STATUS = st;
  renderColabConnectModal(st);
  showToast(url ? "✅ 已保存该节点的 Colab 专属开机网页链接" : "已清空节点网页链接", "success");
}

async function openNodeColabWeb(encodedPath, encodedUrl) {
  const url = decodeURIComponent(encodedUrl || "").trim();
  const bridge = window.h3Studio || window.h3api;
  if (!bridge || typeof bridge.colabOneClickDeploy !== "function") return;
  const targetUrl = url || "https://colab.research.google.com/";
  await bridge.colabOneClickDeploy({ action: "openColabNotebookUrl", url: targetUrl });
  showToast(
    url
      ? "🌐 已在浏览器打开该节点笔记本，人手按一次 Ctrl+F9 即可 0 风险开机！"
      : "🌐 已打开 Colab 首页（首次可在云盘双击启动器后点「🔗绑开机链接」保存固定网址）",
    "info"
  );
}

async function openNodeLocalDir(encodedPath) {
  const fp = decodeURIComponent(encodedPath || "");
  const bridge = window.h3Studio || window.h3api;
  if (!fp || !bridge || typeof bridge.colabOneClickDeploy !== "function") return;
  await bridge.colabOneClickDeploy({ action: "openLocalFolder", folderPath: fp });
}

async function triggerNodeRemoteShutdown(btnEl, encodedPath) {
  const fp = decodeURIComponent(encodedPath || "");
  const bridge = window.h3Studio || window.h3api;
  if (!btnEl || !fp || !bridge || typeof bridge.colabOneClickDeploy !== "function") return;
  if (btnEl.dataset.confirm !== "1") {
    btnEl.dataset.confirm = "1";
    btnEl.textContent = "⚠️ 确认断电?";
    btnEl.style.color = "var(--red)";
    setTimeout(() => {
      if (btnEl && btnEl.isConnected && btnEl.dataset.confirm === "1") {
        btnEl.dataset.confirm = "0";
        btnEl.textContent = "🛑 远程关机";
        btnEl.style.color = "var(--amber)";
      }
    }, 3500);
    return;
  }
  btnEl.dataset.confirm = "0";
  btnEl.disabled = true;
  btnEl.textContent = "断电中...";
  try {
    await bridge.colabOneClickDeploy({ action: "shutdownGDriveNode", folderPath: fp });
    const st = await bridge.colabOneClickDeploy({ action: "status" });
    TK_COLAB_LAST_STATUS = st;
    updateGDriveLiveSubsections(st);
  } finally {
    if (btnEl && btnEl.isConnected) {
      btnEl.disabled = false;
      btnEl.textContent = "🛑 远程关机";
      btnEl.style.color = "var(--amber)";
    }
  }
}

async function connectGDriveFromModal(btnEl) {
  const bridge = window.h3Studio || window.h3api;
  if (!bridge || typeof bridge.colabOneClickDeploy !== "function") return;
  const userEl = document.getElementById("tkGDriveUserInput");
  const idleEl = document.getElementById("tkGDriveIdleMinInput");
  const userName = userEl ? userEl.value.trim() : "";
  const idleShutdownMin = Math.max(5, Number((idleEl && idleEl.value) || 30));
  const curFolders = Array.from((TK_COLAB_LAST_STATUS && TK_COLAB_LAST_STATUS.gdrive && TK_COLAB_LAST_STATUS.gdrive.folders) || []);

  if (!userName) {
    showToast("请先在底部填写【👤 我的署名】（如：成员A），方便同组双人公平轮流排片", "warn");
    if (userEl) userEl.focus();
    return;
  }
  if (curFolders.length === 0) {
    showToast("请先点列表右上角「🔍 自动扫描云盘」或「➕ 添加文件夹」绑定至少 1 个云盘目录", "warn");
    return;
  }

  localStorage.setItem("h3_colab_user_name", userName);
  if (btnEl) btnEl.disabled = true;
  try {
    const res = await bridge.colabOneClickDeploy({
      action: "connectGDrive",
      folders: curFolders,
      userName,
      idleShutdownMin,
      enableColabChannel: true,
    });
    if (res && res.ok) {
      const st = await bridge.colabOneClickDeploy({ action: "status" });
      TK_COLAB_LAST_STATUS = st;
      renderColabConnectModal(st);
      await refreshToolkitGpuStatus(false);
    }
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

async function oneClickStartColabGateway(btnEl) {
  const bridge = window.h3Studio || window.h3api;
  if (!bridge || typeof bridge.colabOneClickDeploy !== "function") return;
  const gwBadge = document.getElementById("tkColabModalGwBadge");
  const statusEl = document.getElementById("tkColabTunnelStatusText");
  if (btnEl) btnEl.disabled = true;
  if (gwBadge) {
    gwBadge.textContent = "⏳ 正在开启网关...";
    gwBadge.style.color = "var(--blue-bright)";
  }
  try {
    const res = await bridge.colabOneClickDeploy({ action: "startGateway" });
    const alive = Boolean(res && res.gatewayRunning);
    if (gwBadge) {
      gwBadge.textContent = alive ? "● 网关已开启" : "○ 网关开启失败";
      gwBadge.style.color = alive ? "var(--green)" : "var(--red)";
      gwBadge.style.background = alive ? "color-mix(in srgb, var(--green) 16%, transparent)" : "color-mix(in srgb, var(--red) 14%, transparent)";
      gwBadge.style.borderColor = alive ? "color-mix(in srgb, var(--green) 42%, transparent)" : "color-mix(in srgb, var(--red) 42%, transparent)";
    }
    if (btnEl && alive) {
      btnEl.className = "btn";
      btnEl.innerHTML = "<span>⚡ 重新检测网关</span>";
    }
    if (statusEl && alive) {
      statusEl.textContent = "✅ 本地 18188 网关已成功开启！";
      statusEl.style.color = "var(--green)";
    }
    await refreshToolkitGpuStatus(false);
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

async function syncColabTunnelFromModal(btnEl) {
  const bridge = window.h3Studio || window.h3api;
  if (!bridge || typeof bridge.colabOneClickDeploy !== "function") return;
  const inputEl = document.getElementById("tkColabTunnelInput");
  const userEl = document.getElementById("tkColabUserNameInput");
  const keyEl = document.getElementById("tkColabAccessKeyInput");
  const statusEl = document.getElementById("tkColabTunnelStatusText");
  let rawBaseUrl = inputEl ? inputEl.value.trim().replace(/\/+$/, "").replace(/\/@[^/]+$/, "") : "";
  const userName = userEl ? userEl.value.trim() : "";
  const accessKey = keyEl ? keyEl.value.trim() : "";
  const isClusterUrl = /workers\.dev|cluster/i.test(rawBaseUrl);

  if (!rawBaseUrl) {
    showToast("请先填写外部服务器连接网址", "warn");
    if (inputEl) inputEl.focus();
    return;
  }
  if (!/^https?:\/\//i.test(rawBaseUrl)) {
    rawBaseUrl = `https://${rawBaseUrl}`;
  }
  if (isClusterUrl && !userName) {
    showToast("⚠️ 请填写【👤 用户名 / 署名】", "warn");
    if (userEl) userEl.focus();
    return;
  }
  if (rawBaseUrl.includes(".colab.dev")) {
    showToast("⚠️ 请勿填写 .colab.dev 浏览器链接！Colab 请切回左侧「Google 云盘安全直通」", "warn");
    return;
  }

  if (btnEl) btnEl.disabled = true;
  if (statusEl) {
    statusEl.textContent = "⚡ 正在自动开启本地 18188 网关并验证连接...";
    statusEl.style.color = "var(--blue-bright)";
  }

  try {
    let colabUrl = rawBaseUrl;
    if (isClusterUrl) {
      try {
        const authResp = await fetch(`${rawBaseUrl}/cluster/verify_auth`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userName, accessKey }),
        });
        const authData = await authResp.json().catch(() => ({}));
        if (authResp.status === 403 || authData.ok === false) {
          const errMsg = authData.error || "用户名或连接密码不正确，请核对后重试！";
          showToast(`❌ ${errMsg}`, "error");
          if (statusEl) {
            statusEl.textContent = `❌ 连接失败：${errMsg}`;
            statusEl.style.color = "var(--red)";
          }
          if (keyEl) keyEl.focus();
          return;
        }
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("colab_modal.js:syncColabTunnelFromModal", _swallowErr); }

      if (userName && accessKey) {
        colabUrl = `${rawBaseUrl}/@${encodeURIComponent(userName)}:${encodeURIComponent(accessKey)}`;
      } else if (userName) {
        colabUrl = `${rawBaseUrl}/@${encodeURIComponent(userName)}`;
      }
    }

    if (userName) localStorage.setItem("h3_colab_user_name", userName);
    localStorage.setItem("h3_colab_access_key", accessKey);

    const res = await bridge.colabOneClickDeploy({
      action: "connect",
      colabUrl,
      userName,
      openBrowser: false,
      enableColabChannel: true,
    });
    const gwBadge = document.getElementById("tkColabModalGwBadge");
    if (gwBadge && res && res.gatewayRunning) {
      gwBadge.textContent = "● 网关已开启";
      gwBadge.style.color = "var(--green)";
      gwBadge.style.background = "color-mix(in srgb, var(--green) 16%, transparent)";
      gwBadge.style.borderColor = "color-mix(in srgb, var(--green) 42%, transparent)";
    }
    if (statusEl && res && res.gatewayRunning) {
      statusEl.textContent = `✅ 网关已开启并成功连接 (${rawBaseUrl})${userName ? ` · 👤 ${userName}` : ""} · 已自动启用算力通道！`;
      statusEl.style.color = "var(--green)";
    }
    await refreshToolkitGpuStatus(false);
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

async function openColabTutorialFromModal() {
  const bridge = window.h3Studio || window.h3api;
  if (bridge && typeof bridge.colabOneClickDeploy === "function") {
    await bridge.colabOneClickDeploy({ action: "openSafeTutorial" });
  }
}

async function openColabFolderFromModal() {
  const bridge = window.h3Studio || window.h3api;
  if (bridge && typeof bridge.colabOneClickDeploy === "function") {
    await bridge.colabOneClickDeploy({ action: "openLauncherFolder" });
  }
}

