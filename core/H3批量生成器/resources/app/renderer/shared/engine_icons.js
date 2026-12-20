/**
 * EngineIcons - 高辨识度原创重绘 AI 引擎矢量图标库（单一事实来源）
 * 严格按各平台真实视觉语言（配色、底色、几何构图）进行原创矢量重绘；
 * 统一 24x24 光学网格，深浅主题自适应，14px~32px 全尺寸锐利清晰。
 */
(function initEngineIconsModule(global) {
  "use strict";

  let _uid = 0;
  function nextId(prefix) {
    _uid += 1;
    return `ei_${prefix}_${_uid}`;
  }

  const ENGINE_META = {
    flow: { key: "flow", label: "Flow", desc: "Google Flow 视频 / 生图", color: "#60A5FA" },
    vids: { key: "vids", label: "Google Vids", desc: "Google Vids 视频生成（与 Flow 共用 Google 账号）", color: "#F43F5E" },
    colab: { key: "colab", label: "Colab", desc: "云端 GPU 算力节点", color: "#F9AB00" },
    rh: { key: "rh", label: "RH", desc: "RunningHub 账号池", color: "#D9FF24" },
    rh_web: { key: "rh_web", label: "RH 网页", desc: "RunningHub 网页通道", color: "#D9FF24" },
    rh_api: { key: "rh_api", label: "RH API", desc: "RunningHub API 直连", color: "#38BDF8" },
    rh_enhanced: { key: "rh_enhanced", label: "RH-Enhanced", desc: "每日福利加速通道", color: "#FBBF24" },
    dreamina: { key: "dreamina", label: "Dreamina", desc: "即梦 / Seedance 视频引擎", color: "#22D3EE" },
    higgsfield: { key: "higgsfield", label: "Higgsfield", desc: "Higgsfield 无限插件通道", color: "#A3E635" },
    grok: { key: "grok", label: "Grok", desc: "Grok 生图引擎", color: "#F8FAFC" },
    gpt: { key: "gpt", label: "GPT", desc: "GPT 生图引擎", color: "#10A37F" },
  };

  function normalizeKey(raw) {
    const k = String(raw || "").trim().toLowerCase();
    if (k === "web" || k === "web_only" || k === "rh_web") return "rh_web";
    if (k === "api" || k === "api_only" || k === "rh_api") return "rh_api";
    if (k === "rh_enhanced" || k === "rh-enhanced" || k === "enhanced") return "rh_enhanced";
    if (k === "rh" || k === "runninghub") return "rh";
    if (k === "flow" || k === "google_flow" || k === "veo") return "flow";
    if (k === "vids" || k === "google_vids" || k === "google-vids") return "vids";
    if (k === "colab" || k === "google_colab") return "colab";
    if (k === "dreamina" || k === "seedance" || k === "jimeng") return "dreamina";
    if (k === "higgsfield" || k === "hf") return "higgsfield";
    if (k === "grok" || k === "xai") return "grok";
    if (k === "gpt" || k === "openai" || k === "chatgpt") return "gpt";
    return "flow";
  }

  function buildSvg(engineKey, opts = {}) {
    const key = normalizeKey(engineKey);
    const size = Number(opts.size) > 0 ? Number(opts.size) : 16;
    const extraClass = opts.className ? ` ${String(opts.className).trim()}` : "";
    const cls = `ei-svg ei-${key}${extraClass}`;
    const style = `width:${size}px;height:${size}px;flex-shrink:0;display:inline-block;vertical-align:middle;`;

    // 1. RunningHub 网页 / 主标识：荧光黄绿圆角底 + 粗体纯黑 R
    if (key === "rh" || key === "rh_web") {
      const gBg = nextId("rhw_bg");
      return (
        `<svg class="${cls}" style="${style}" viewBox="0 0 24 24" fill="none" aria-hidden="true">` +
        `<defs>` +
        `<linearGradient id="${gBg}" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#D4FF1A"/><stop offset="55%" stop-color="#E4FF5A"/><stop offset="100%" stop-color="#F2FFB8"/></linearGradient>` +
        `</defs>` +
        `<rect x="1" y="1" width="22" height="22" rx="5.5" fill="url(#${gBg})"/>` +
        `<path d="M6.4 5.1h6.7c3.05 0 4.9 1.55 4.9 4.3 0 2.05-1.08 3.45-2.82 4.02l3.18 5.48h-3.6l-2.8-5H9.65v5H6.4V5.1Zm3.25 2.65v3.5h3.2c1.28 0 2.02-.64 2.02-1.75s-.74-1.75-2.02-1.75h-3.2Z" fill="#0A0C0F"/>` +
        `</svg>`
      );
    }

    // 2. RunningHub API：青蓝渐变圆角底 + 粗体纯黑 R（RH 家族 API 通道）
    if (key === "rh_api") {
      const gBg = nextId("rha_bg");
      return (
        `<svg class="${cls}" style="${style}" viewBox="0 0 24 24" fill="none" aria-hidden="true">` +
        `<defs>` +
        `<linearGradient id="${gBg}" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#38BDF8"/><stop offset="100%" stop-color="#BAE6FD"/></linearGradient>` +
        `</defs>` +
        `<rect x="1" y="1" width="22" height="22" rx="5.5" fill="url(#${gBg})"/>` +
        `<path d="M6.4 5.1h6.7c3.05 0 4.9 1.55 4.9 4.3 0 2.05-1.08 3.45-2.82 4.02l3.18 5.48h-3.6l-2.8-5H9.65v5H6.4V5.1Zm3.25 2.65v3.5h3.2c1.28 0 2.02-.64 2.02-1.75s-.74-1.75-2.02-1.75h-3.2Z" fill="#0A0C0F"/>` +
        `</svg>`
      );
    }

    // 3. RunningHub Enhanced：暖金渐变圆角底 + 粗体纯黑 R（RH 家族福利加速通道）
    if (key === "rh_enhanced") {
      const gBg = nextId("rhe_bg");
      return (
        `<svg class="${cls}" style="${style}" viewBox="0 0 24 24" fill="none" aria-hidden="true">` +
        `<defs>` +
        `<linearGradient id="${gBg}" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#F59E0B"/><stop offset="55%" stop-color="#FBBF24"/><stop offset="100%" stop-color="#FEF08A"/></linearGradient>` +
        `</defs>` +
        `<rect x="1" y="1" width="22" height="22" rx="5.5" fill="url(#${gBg})"/>` +
        `<path d="M6.4 5.1h6.7c3.05 0 4.9 1.55 4.9 4.3 0 2.05-1.08 3.45-2.82 4.02l3.18 5.48h-3.6l-2.8-5H9.65v5H6.4V5.1Zm3.25 2.65v3.5h3.2c1.28 0 2.02-.64 2.02-1.75s-.74-1.75-2.02-1.75h-3.2Z" fill="#0A0C0F"/>` +
        `</svg>`
      );
    }

    // 4. Google Flow：纯黑圆角底 + 蓝/绿/黄/橙红极光弥散光晕 + 左侧纯白圆角透视投影屏
    if (key === "flow") {
      const gAura = nextId("fl_aura");
      const fBlur = nextId("fl_blur");
      return (
        `<svg class="${cls}" style="${style}" viewBox="0 0 24 24" fill="none" aria-hidden="true">` +
        `<defs>` +
        `<linearGradient id="${gAura}" x1="16" y1="4.5" x2="16" y2="19.5" gradientUnits="userSpaceOnUse">` +
        `<stop offset="0%" stop-color="#3B82F6"/>` +
        `<stop offset="48%" stop-color="#34D399"/>` +
        `<stop offset="78%" stop-color="#FBBF24"/>` +
        `<stop offset="100%" stop-color="#EA580C"/>` +
        `</linearGradient>` +
        `<filter id="${fBlur}" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.35"/></filter>` +
        `</defs>` +
        `<rect x="1" y="1" width="22" height="22" rx="5.5" fill="#060709" stroke="rgba(255,255,255,0.14)" stroke-width="0.9"/>` +
        `<path d="M6.2 7.2 18.8 5.6c1-.1 1.7.7 1.7 1.7v9.4c0 1-.7 1.8-1.7 1.7L6.2 16.8V7.2Z" fill="url(#${gAura})" filter="url(#${fBlur})" opacity="0.95"/>` +
        `<path d="M4.2 8.2c0-1.35 1.15-2.3 2.45-2l10.1 2.35c.75.18 1.25.85 1.25 1.62v3.66c0 .77-.5 1.44-1.25 1.62L6.65 17.8c-1.3.3-2.45-.65-2.45-2V8.2Z" fill="#FFFFFF"/>` +
        `</svg>`
      );
    }

    // 4.5 Google Vids：原创玫红-紫渐变圆角底 + 白色播放三角 + 胶片孔（不使用任何商标图形）
    if (key === "vids") {
      const gBg = nextId("vd_bg");
      return (
        `<svg class="${cls}" style="${style}" viewBox="0 0 24 24" fill="none" aria-hidden="true">` +
        `<defs>` +
        `<linearGradient id="${gBg}" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#E11D48"/><stop offset="100%" stop-color="#9333EA"/></linearGradient>` +
        `</defs>` +
        `<rect x="1" y="1" width="22" height="22" rx="5.5" fill="url(#${gBg})"/>` +
        `<rect x="4" y="5" width="2.2" height="2.2" rx="0.6" fill="rgba(255,255,255,0.85)"/>` +
        `<rect x="4" y="10.9" width="2.2" height="2.2" rx="0.6" fill="rgba(255,255,255,0.85)"/>` +
        `<rect x="4" y="16.8" width="2.2" height="2.2" rx="0.6" fill="rgba(255,255,255,0.85)"/>` +
        `<rect x="17.8" y="5" width="2.2" height="2.2" rx="0.6" fill="rgba(255,255,255,0.85)"/>` +
        `<rect x="17.8" y="10.9" width="2.2" height="2.2" rx="0.6" fill="rgba(255,255,255,0.85)"/>` +
        `<rect x="17.8" y="16.8" width="2.2" height="2.2" rx="0.6" fill="rgba(255,255,255,0.85)"/>` +
        `<path d="M10 8.2v7.6c0 .8.9 1.3 1.6.9l6-3.8c.6-.4.6-1.4 0-1.8l-6-3.8c-.7-.4-1.6.1-1.6.9Z" fill="#FFFFFF"/>` +
        `</svg>`
      );
    }

    // 5. Dreamina (即梦)：纯黑圆角底 + 青蓝高光流光星帆 + 左上暖橙金尖角 + 右下斜切蔚蓝副翼
    if (key === "higgsfield") {
      return `<svg class="${cls}" style="width:${size}px;height:${size}px;" viewBox="0 0 128 128" fill="none" aria-hidden="true">
        <rect width="128" height="128" rx="28" fill="#D2FF00"/>
        <path d="M18 40C27 42 32 39 38 33C45 26 54 25 58 31C62 37 54 45 45 52C34 61 28 70 32 78C36 86 47 85 55 75C63 65 71 49 82 47C93 45 100 55 99 69C98 83 89 96 79 97C70 98 67 89 72 80C78 70 92 67 110 69" stroke="#0E1116" stroke-width="12" stroke-linecap="butt" stroke-linejoin="round"/>
      </svg>`;
    }
    if (key === "dreamina") {
      const gMain = nextId("dr_m");
      const gTip = nextId("dr_t");
      const gSub = nextId("dr_s");
      return (
        `<svg class="${cls}" style="${style}" viewBox="0 0 24 24" fill="none" aria-hidden="true">` +
        `<defs>` +
        `<linearGradient id="${gMain}" x1="7.5" y1="4.5" x2="18.5" y2="16.5" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#FEF9C3"/><stop offset="22%" stop-color="#67E8F9"/><stop offset="68%" stop-color="#06B6D4"/><stop offset="100%" stop-color="#2563EB"/></linearGradient>` +
        `<linearGradient id="${gTip}" x1="7.4" y1="3.4" x2="10.4" y2="9.2" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#FF7A00"/><stop offset="55%" stop-color="#FACC15"/><stop offset="100%" stop-color="#FEF08A" stop-opacity="0"/></linearGradient>` +
        `<linearGradient id="${gSub}" x1="10" y1="15.2" x2="16.8" y2="20.6" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#38BDF8"/><stop offset="100%" stop-color="#1D4ED8"/></linearGradient>` +
        `</defs>` +
        `<rect x="1" y="1" width="22" height="22" rx="5.5" fill="#060709" stroke="rgba(34,211,238,0.28)" stroke-width="0.9"/>` +
        `<path d="M7.5 3.8c1.9 3.8 5.9 5.9 11.9 5.8-2.9 3.4-7.9 6.7-14.3 8.8 2.5-3.9 3.3-8.6 2.4-14.6Z" fill="url(#${gMain})"/>` +
        `<path d="M7.5 3.8c.65 2.2 1.7 3.9 3.3 5.0l-2.7 1.2c.2-2.0 0-4.1-.6-6.2Z" fill="url(#${gTip})"/>` +
        `<path d="M16.9 13.8c-1.9 1.6-4.2 3.0-7.0 4.1 2.2.45 3.9 1.35 5.2 2.8.55-2.5 1.15-4.8 1.8-6.9Z" fill="url(#${gSub})"/>` +
        `</svg>`
      );
    }

    // 6. Google Colab：深黑圆角底 + 经典暖橙金双环交扣 CO 标志
    if (key === "colab") {
      const g1 = nextId("co_1");
      const g2 = nextId("co_2");
      return (
        `<svg class="${cls}" style="${style}" viewBox="0 0 24 24" fill="none" aria-hidden="true">` +
        `<defs>` +
        `<linearGradient id="${g1}" x1="4" y1="7" x2="13" y2="17" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#F9AB00"/><stop offset="100%" stop-color="#E8710A"/></linearGradient>` +
        `<linearGradient id="${g2}" x1="11" y1="7" x2="20" y2="17" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#FDE047"/><stop offset="100%" stop-color="#F59E0B"/></linearGradient>` +
        `</defs>` +
        `<rect x="1" y="1" width="22" height="22" rx="5.5" fill="#14161B" stroke="rgba(249,171,0,0.42)" stroke-width="0.9"/>` +
        `<path d="M10.9 15.3a4.3 4.3 0 1 1 0-6.6" stroke="url(#${g1})" stroke-width="2.6" stroke-linecap="round"/>` +
        `<path d="M13.1 8.7a4.3 4.3 0 1 1 0 6.6" stroke="url(#${g2})" stroke-width="2.6" stroke-linecap="round"/>` +
        `<path d="M10.9 8.7c.7-.6 1.5-.6 2.2 0" stroke="#FDE047" stroke-width="2.4" stroke-linecap="round"/>` +
        `</svg>`
      );
    }

    // 7. Grok：纯黑圆角底 + 锋利白色彗星斜切环
    if (key === "grok") {
      return (
        `<svg class="${cls}" style="${style}" viewBox="0 0 24 24" fill="none" aria-hidden="true">` +
        `<rect x="1" y="1" width="22" height="22" rx="5.5" fill="#09090B" stroke="rgba(255,255,255,0.22)" stroke-width="0.9"/>` +
        `<path d="M14.7 6.8A5.7 5.7 0 0 0 7.1 15.1" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round"/>` +
        `<path d="M9.3 17.2a5.7 5.7 0 0 0 7.6-8.3" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round"/>` +
        `<path d="M5.4 18.6 18.8 5.2" stroke="#FFFFFF" stroke-width="2.2" stroke-linecap="round"/>` +
        `</svg>`
      );
    }

    // 8. GPT：翡翠绿圆角底 + 白色六瓣交织几何花环
    return (
      `<svg class="${cls}" style="${style}" viewBox="0 0 24 24" fill="none" aria-hidden="true">` +
      `<rect x="1" y="1" width="22" height="22" rx="5.5" fill="#10A37F"/>` +
      `<g stroke="#FFFFFF" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round">` +
      `<path d="M12 5.4a2.7 2.7 0 0 1 2.7 2.7v3.9l-2.7-1.6-2.7 1.6V8.1A2.7 2.7 0 0 1 12 5.4Z"/>` +
      `<path d="M17.7 8.7a2.7 2.7 0 0 1-1 3.7l-3.4 2v-3.1l-2.7-1.6 3.4-2a2.7 2.7 0 0 1 3.7 1Z"/>` +
      `<path d="M17.7 15.3a2.7 2.7 0 0 1-3.7 1l-3.4-2 2.7-1.5V9.7l3.4 2a2.7 2.7 0 0 1 1 3.6Z"/>` +
      `<path d="M12 18.6a2.7 2.7 0 0 1-2.7-2.7V12l2.7 1.6 2.7-1.6v3.9a2.7 2.7 0 0 1-2.7 2.7Z"/>` +
      `<path d="M6.3 15.3a2.7 2.7 0 0 1 1-3.7l3.4-2v3.1l2.7 1.6-3.4 2a2.7 2.7 0 0 1-3.7-1Z"/>` +
      `<path d="M6.3 8.7a2.7 2.7 0 0 1 3.7-1l3.4 2-2.7 1.5v3.1l-3.4-2a2.7 2.7 0 0 1-1-3.6Z"/>` +
      `</g>` +
      `</svg>`
    );
  }

  function hydrateAll(root) {
    const scope = root && typeof root.querySelectorAll === "function" ? root : document;
    if (!scope || !scope.querySelectorAll) return;
    scope.querySelectorAll("[data-engine-icon]").forEach((el) => {
      const key = el.getAttribute("data-engine-icon");
      const size = Number(el.getAttribute("data-engine-size")) || 16;
      const cls = el.getAttribute("data-engine-class") || "";
      el.innerHTML = buildSvg(key, { size, className: cls });
    });
  }

  const api = {
    META: ENGINE_META,
    normalizeKey,
    getSvg: buildSvg,
    hydrateAll,
  };

  global.EngineIcons = api;

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", () => hydrateAll(document));
    } else {
      hydrateAll(document);
    }
  }
})(typeof window !== "undefined" ? window : globalThis);
