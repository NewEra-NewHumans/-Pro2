(function () {
  "use strict";

  const SHELL_STORAGE_KEY = "h3_ui_shell";
  const DEFAULT_SHELL = "classic";
  const VALID_SHELLS = ["classic", "studio"];
  const SHELL_LABELS = {
    classic: "经典默认",
    studio: "Studio 精工",
  };

  const TAB_SHORTCUTS = [
    { key: "1", tab: "canvas", title: "切换到 创作向导", desc: "分步剧本、分镜图与资产准备" },
    { key: "2", tab: "h3", title: "切换到 批量视频引擎", desc: "批量跑片、进度监控与审片" },
    { key: "3", tab: "storyboard", title: "切换到 自由创作台", desc: "无限画布节点编排与极速表单" },
    { key: "4", tab: "accounts", title: "切换到 账号算力池", desc: "管理 RH / Flow / Dreamina / Colab 算力" },
    { key: "5", tab: "tools", title: "切换到 小工具", desc: "iOS 模块化桌面、显存清理与成本账本" },
    { key: "6", tab: "settings", title: "切换到 设置", desc: "界面布局、配色主题、工作流与路径配置" },
  ];

  const IS_MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || "");
  const MOD_LABEL = IS_MAC ? "⌘" : "Ctrl";

  function getSavedShell() {
    try {
      const v = localStorage.getItem(SHELL_STORAGE_KEY);
      if (v && VALID_SHELLS.includes(v)) return v;
    } catch (_) { typeof __swallow === "function" && __swallow("ui_shells_and_palette.js:getSavedShell", _); }
    return DEFAULT_SHELL;
  }

  function syncShellCardsUI(shellId) {
    document.querySelectorAll("[data-ui-shell-option]").forEach((el) => {
      const id = el.getAttribute("data-ui-shell-option");
      el.classList.toggle("active", id === shellId);
      el.setAttribute("aria-pressed", id === shellId ? "true" : "false");
    });
  }

  function refreshNavPillAfterShellChange() {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        try {
          const activeBtn = document.querySelector(".nav-tab.active");
          if (activeBtn && typeof window.updateNavPill === "function") {
            window.updateNavPill(activeBtn);
          }
        } catch (_) { typeof __swallow === "function" && __swallow("ui_shells_and_palette.js:refreshNavPillAfterShellChange", _); }
      });
    });
  }

  function applyUiShell(shellId, persist = true, silent = false) {
    const next = VALID_SHELLS.includes(shellId) ? shellId : DEFAULT_SHELL;
    document.documentElement.setAttribute("data-ui-shell", next);
    if (persist) {
      try {
        localStorage.setItem(SHELL_STORAGE_KEY, next);
      } catch (_) { typeof __swallow === "function" && __swallow("ui_shells_and_palette.js:applyUiShell", _); }
    }
    syncShellCardsUI(next);
    refreshNavPillAfterShellChange();
    if (!silent && typeof window.showToast === "function") {
      window.showToast(`已切换界面布局：${SHELL_LABELS[next]}（配色保持不变）`, "success");
    }
    return next;
  }

  window.setUiShell = function (shellId) {
    return applyUiShell(shellId, true, false);
  };

  window.getUiShell = function () {
    return document.documentElement.getAttribute("data-ui-shell") || getSavedShell();
  };

  // =========================================================================
  // Ctrl/Cmd + K 全局快捷命令面板 (Spotlight Command Palette)
  // =========================================================================
  let paletteOverlay = null;
  let paletteInput = null;
  let paletteList = null;
  let paletteItems = [];
  let paletteActiveIdx = 0;

  function goToTab(tabId) {
    const btn = document.querySelector(`.nav-tab[data-tab="${tabId}"]`);
    if (typeof window.switchTab === "function") {
      window.switchTab(tabId, btn || undefined);
    } else if (btn) {
      btn.click();
    }
  }

  function buildCommandCatalog() {
    const cmds = [];

    // 1. 高频核心生产操作
    cmds.push(
      {
        group: "核心生产操作",
        title: "跑全部未完成",
        desc: "在批量视频引擎中立即启动所有未完成分镜",
        kbd: "Alt+R",
        keywords: "run all play start 跑全部未完成 生成 开跑",
        run: () => {
          goToTab("h3");
          if (typeof window.onRunPrimaryClick === "function") window.onRunPrimaryClick();
        },
      },
      {
        group: "核心生产操作",
        title: "停止排队（柔和暂停）",
        desc: "已提交云端的继续跑完，未开始的暂停入队",
        kbd: "Alt+S",
        keywords: "stop pause queue 停止排队 暂停",
        run: () => {
          if (typeof window.stopQueue === "function") window.stopQueue();
        },
      },
      {
        group: "核心生产操作",
        title: "立即全停（强制中断）",
        desc: "立刻中断全部正在运行的任务并清空队列",
        kbd: "Alt+Shift+S",
        keywords: "stop all abort kill 立即全停 强制停止",
        run: () => {
          if (typeof window.stopAllNow === "function") window.stopAllNow();
        },
      },
      {
        group: "核心生产操作",
        title: "刷新扫描剧本库与资产",
        desc: "重新扫描监听目录与当前剧目文件",
        kbd: "Alt+F",
        keywords: "refresh rescan scan 刷新 扫描 剧目",
        run: () => {
          if (typeof window.rescanProjects === "function") window.rescanProjects();
        },
      },
      {
        group: "核心生产操作",
        title: "切换自动 / 手动开跑模式",
        desc: "控制监听到新剧本或改动段时是否自动入队",
        kbd: "",
        keywords: "mode auto manual 自动开跑 手动",
        run: () => {
          if (typeof window.toggleRunMode === "function") window.toggleRunMode();
        },
      },
      {
        group: "核心生产操作",
        title: "导入外部 _提示词.md",
        desc: "打开文件选择框导入任意目录提示词",
        kbd: "",
        keywords: "import browse open file 导入 提示词",
        run: () => {
          if (typeof window.browseProjectFile === "function") window.browseProjectFile();
        },
      },
      {
        group: "核心生产操作",
        title: "从日志恢复进度",
        desc: "读取运行日志找回已生成/已提交但界面未显示的分镜",
        kbd: "",
        keywords: "recover log 恢复 日志",
        run: () => {
          if (typeof window.recoverFromLog === "function") window.recoverFromLog();
        },
      }
    );

    // 2. 6 大主工作台秒切
    for (const t of TAB_SHORTCUTS) {
      cmds.push({
        group: "工作台页面",
        title: t.title,
        desc: t.desc,
        kbd: `${MOD_LABEL}+${t.key}`,
        keywords: `${t.tab} ${t.title} ${t.desc}`,
        run: () => goToTab(t.tab),
      });
    }

    // 3. 4 套界面布局壳层 + 外观性能
    const curShell = window.getUiShell();
    for (const id of VALID_SHELLS) {
      cmds.push({
        group: "界面布局与性能",
        title: `切换布局：${SHELL_LABELS[id]}${curShell === id ? "（当前）" : ""}`,
        desc: "仅切换布局结构，与当前配色主题完全解耦",
        kbd: "",
        keywords: `layout shell 布局 皮肤 主题 ${id} ${SHELL_LABELS[id]}`,
        run: () => applyUiShell(id, true, false),
      });
    }
    const isLite = document.documentElement.getAttribute("data-perf-lite") === "1";
    cmds.push(
      {
        group: "界面布局与性能",
        title: isLite ? "关闭轻量渲染模式（恢复轻磨砂）" : "开启轻量渲染模式（⚡ 极速省显卡）",
        desc: "一键关闭/恢复全局磨砂半透明以降低 GPU 显存开销",
        kbd: "",
        keywords: "perf lite gpu 轻量渲染 省显卡 磨砂",
        run: () => {
          if (typeof window.setPerfLiteMode === "function") window.setPerfLiteMode(!isLite);
        },
      },
      {
        group: "界面布局与性能",
        title: "切换下一个配色主题",
        desc: "在已收藏的配色方案间快速切换",
        kbd: "",
        keywords: "theme color 配色 颜色 主题",
        run: () => {
          if (typeof window.cycleAppTheme === "function") window.cycleAppTheme();
        },
      },
      {
        group: "界面布局与性能",
        title: "打开系统自检",
        desc: "诊断工作区路径、权限与核心引擎状态",
        kbd: "",
        keywords: "diagnostics check 自检 体检",
        run: () => {
          if (typeof window.openDiagnosticsModal === "function") window.openDiagnosticsModal();
        },
      }
    );

    // 4. 动态剧目工程秒切
    try {
      const st = window.STATE;
      const projects = Array.isArray(st && st.projects) ? st.projects : [];
      for (const proj of projects.slice(0, 40)) {
        const name = String(proj.title || proj.name || "").trim();
        const filePath = String(proj.file || proj.path || "").trim();
        if (!name || !filePath) continue;
        cmds.push({
          group: "剧目工程秒切",
          title: `打开剧目：${name}`,
          desc: proj.doneCount !== undefined ? `已完成 ${proj.doneCount}/${proj.totalCount || 0} 段` : filePath,
          kbd: "",
          keywords: `drama project 剧目 剧本 ${name}`,
          run: () => {
            goToTab("h3");
            if (typeof window.openProjectFile === "function") {
              window.openProjectFile(filePath);
            } else if (window.h3Studio && typeof window.h3Studio.loadPromptFile === "function") {
              window.h3Studio.loadPromptFile(filePath);
            }
          },
        });
      }
    } catch (_) { typeof __swallow === "function" && __swallow("ui_shells_and_palette.js:buildCommandCatalog", _); }

    return cmds;
  }

  function ensureCommandPaletteDOM() {
    if (paletteOverlay) return;
    const overlay = document.createElement("div");
    overlay.id = "cmdPaletteOverlay";
    overlay.className = "cmd-palette-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "全局快捷命令面板");
    overlay.innerHTML = `
      <div class="cmd-palette-box" id="cmdPaletteBox">
        <div class="cmd-palette-head">
          <svg class="svg-ic" style="width:16px;height:16px;color:var(--blue);flex-shrink:0;"><use href="#ic-search"></use></svg>
          <input type="text" id="cmdPaletteInput" class="cmd-palette-input" autocomplete="off" spellcheck="false" placeholder="输入命令、页面、布局或剧目名…（↑↓ 选择，Enter 执行，Esc 关闭）" />
          <span class="cmd-palette-item-kbd">Esc</span>
        </div>
        <div class="cmd-palette-list" id="cmdPaletteList"></div>
        <div class="cmd-palette-foot">
          <span>快捷切页：${MOD_LABEL}+1~6 · 开跑：Alt+R · 暂停：Alt+S</span>
          <span>${MOD_LABEL}+K 随时呼出</span>
        </div>
      </div>
    `;
    overlay.addEventListener("mousedown", (e) => {
      if (e.target === overlay) closeCommandPalette();
    });
    document.body.appendChild(overlay);
    paletteOverlay = overlay;
    paletteInput = overlay.querySelector("#cmdPaletteInput");
    paletteList = overlay.querySelector("#cmdPaletteList");

    paletteInput.addEventListener("input", () => {
      paletteActiveIdx = 0;
      renderCommandPaletteList(paletteInput.value);
    });

    paletteInput.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        if (paletteItems.length > 0) {
          paletteActiveIdx = (paletteActiveIdx + 1) % paletteItems.length;
          updatePaletteActiveRow();
        }
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (paletteItems.length > 0) {
          paletteActiveIdx = (paletteActiveIdx - 1 + paletteItems.length) % paletteItems.length;
          updatePaletteActiveRow();
        }
      } else if (e.key === "Enter") {
        e.preventDefault();
        executePaletteIndex(paletteActiveIdx);
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeCommandPalette();
      }
    });
  }

  function updatePaletteActiveRow() {
    if (!paletteList) return;
    const rows = paletteList.querySelectorAll(".cmd-palette-item");
    rows.forEach((row, idx) => {
      const isAct = idx === paletteActiveIdx;
      row.classList.toggle("active", isAct);
      if (isAct && typeof row.scrollIntoView === "function") {
        row.scrollIntoView({ block: "nearest" });
      }
    });
  }

  function executePaletteIndex(idx) {
    const item = paletteItems[idx];
    if (!item) return;
    closeCommandPalette();
    try {
      item.run();
    } catch (err) {
      if (typeof window.showToast === "function") {
        window.showToast(`执行命令失败：${err && err.message ? err.message : err}`, "error");
      }
    }
  }

  function renderCommandPaletteList(query) {
    if (!paletteList) return;
    const q = String(query || "").trim().toLowerCase();
    const all = buildCommandCatalog();
    paletteItems = q
      ? all.filter((c) => {
          const hay = `${c.title} ${c.desc} ${c.group} ${c.keywords || ""}`.toLowerCase();
          return q.split(/\s+/).every((tok) => hay.includes(tok));
        })
      : all;

    if (paletteItems.length === 0) {
      paletteList.innerHTML = `<div class="cmd-palette-empty">未找到匹配「${String(query).replace(/[<>&"]/g, "")}」的命令或剧目</div>`;
      return;
    }

    if (paletteActiveIdx >= paletteItems.length) paletteActiveIdx = 0;
    const frag = document.createDocumentFragment();
    let lastGroup = "";
    paletteItems.forEach((item, idx) => {
      if (item.group !== lastGroup) {
        lastGroup = item.group;
        const gEl = document.createElement("div");
        gEl.className = "cmd-palette-group";
        gEl.textContent = item.group;
        frag.appendChild(gEl);
      }
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `cmd-palette-item${idx === paletteActiveIdx ? " active" : ""}`;
      btn.innerHTML = `
        <span class="cmd-palette-item-main">
          <span class="cmd-palette-item-title"></span>
          <span class="cmd-palette-item-desc"></span>
        </span>
        ${item.kbd ? `<span class="cmd-palette-item-kbd"></span>` : ""}
      `;
      btn.querySelector(".cmd-palette-item-title").textContent = item.title;
      btn.querySelector(".cmd-palette-item-desc").textContent = item.desc;
      if (item.kbd) btn.querySelector(".cmd-palette-item-kbd").textContent = item.kbd;
      btn.addEventListener("mouseenter", () => {
        paletteActiveIdx = idx;
        updatePaletteActiveRow();
      });
      btn.addEventListener("click", () => executePaletteIndex(idx));
      frag.appendChild(btn);
    });
    paletteList.innerHTML = "";
    paletteList.appendChild(frag);
  }

  function openCommandPalette() {
    ensureCommandPaletteDOM();
    paletteOverlay.classList.add("open");
    paletteInput.value = "";
    paletteActiveIdx = 0;
    renderCommandPaletteList("");
    requestAnimationFrame(() => {
      try {
        paletteInput.focus();
        paletteInput.select();
      } catch (_) { typeof __swallow === "function" && __swallow("ui_shells_and_palette.js:openCommandPalette", _); }
    });
  }

  function closeCommandPalette() {
    if (paletteOverlay) {
      paletteOverlay.classList.remove("open");
    }
  }

  function isPaletteOpen() {
    return Boolean(paletteOverlay && paletteOverlay.classList.contains("open"));
  }

  window.openCommandPalette = openCommandPalette;
  window.closeCommandPalette = closeCommandPalette;

  // =========================================================================
  // 全局高频快捷键（严格避让输入框焦点与自由画布内部热键）
  // =========================================================================
  function isEditableTarget(el) {
    if (!el) return false;
    const tag = (el.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
    if (el.isContentEditable) return true;
    return false;
  }

  function isCanvasTabActive() {
    const pane = document.getElementById("tab-storyboard");
    return Boolean(pane && pane.classList.contains("active"));
  }

  document.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const keyLower = String(e.key || "").toLowerCase();

    // 1. Ctrl/Cmd + K：全局任意位置呼出/关闭命令面板
    if (mod && !e.altKey && !e.shiftKey && keyLower === "k") {
      e.preventDefault();
      if (isPaletteOpen()) closeCommandPalette();
      else openCommandPalette();
      return;
    }

    // 命令面板打开时，除 Ctrl/Cmd+K 外其余按键交由输入框自己处理，绝不抢占打字
    if (isPaletteOpen()) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeCommandPalette();
      }
      return;
    }

    // 2. Ctrl/Cmd + 1~6：秒切 6 大主工作台
    if (mod && !e.altKey && !e.shiftKey && /^[1-6]$/.test(e.key)) {
      if (isEditableTarget(e.target)) return;
      const hit = TAB_SHORTCUTS.find((t) => t.key === e.key);
      if (hit) {
        e.preventDefault();
        goToTab(hit.tab);
      }
      return;
    }

    // 3. Ctrl/Cmd + , ：直达设置页
    if (mod && !e.altKey && !e.shiftKey && e.key === ",") {
      e.preventDefault();
      goToTab("settings");
      return;
    }

    // 以下 Alt 组合键在输入框打字或自由画布激活时避让
    if (isEditableTarget(e.target)) return;

    // 4. Alt + R ：跑全部未完成（自由画布激活时不抢占画布自身热键）
    if (e.altKey && !mod && !e.shiftKey && keyLower === "r") {
      if (isCanvasTabActive()) return;
      e.preventDefault();
      goToTab("h3");
      if (typeof window.onRunPrimaryClick === "function") window.onRunPrimaryClick();
      return;
    }

    // 5. Alt + S ：柔和停止排队；Alt + Shift + S ：立即全停
    if (e.altKey && !mod && keyLower === "s") {
      if (isCanvasTabActive()) return;
      e.preventDefault();
      if (e.shiftKey) {
        if (typeof window.stopAllNow === "function") window.stopAllNow();
      } else {
        if (typeof window.stopQueue === "function") window.stopQueue();
      }
      return;
    }

    // 6. Alt + F ：刷新扫描剧本库
    if (e.altKey && !mod && !e.shiftKey && keyLower === "f") {
      if (isCanvasTabActive()) return;
      e.preventDefault();
      if (typeof window.rescanProjects === "function") window.rescanProjects();
    }
  });

  // 初始化默认布局壳层（默认 DaVinci 影视暗房）
  function initShell() {
    applyUiShell(getSavedShell(), false, true);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initShell, { once: true });
  } else {
    initShell();
  }
})();
