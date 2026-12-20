# -*- coding: utf-8 -*-
"""
企业级网页弹窗清道夫 + 三层自愈定位器（core/web_self_heal.py · 0 Token · 纯本地脚本）

设计原则：
1. 通用弹窗清道夫 (sweep_popups)：
   - 自动识别并关闭网页突发的促销广告、活动引导、协议确认框（Got it / 知道了 / Agree / 跳过 / ×）。
   - 严守商业安全黑名单：绝不误点任何付费/升级/订阅/充值/删除/退出登录按钮！
2. 三层自愈定位器 + 热记忆缓存 (.runtime/selector_overrides.json)：
   - 第 1 层（极速命中 · ~0.05s）：优先命中热记忆缓存或主选择器，平时零额外耗时。
   - 第 2 层（语义打分自愈 · ~0.5s）：官网改版导致主选择器失效时，按文案/ARIA/控件类型/区域打分重搜，
     找到新位置后立即点击并将新选择器原子写回 selector_overrides.json，后续任务秒级恢复。
   - 第 3 层（10s 熔断留证）：彻底大改版找不到时，10 秒内快速截屏留证至 .runtime/self_heal_evidence/，
     不死等卡死队列。
"""

from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path
from typing import Any

WORKFLOW_ROOT = Path(__file__).resolve().parent.parent
OVERRIDES_PATH = WORKFLOW_ROOT / ".runtime" / "selector_overrides.json"
EVIDENCE_DIR = WORKFLOW_ROOT / ".runtime" / "self_heal_evidence"

# 严禁自动点击的高危/付费/破坏性关键词黑名单（中英文全覆盖）
FORBIDDEN_CLICK_KEYWORDS: tuple[str, ...] = (
    "upgrade",
    "subscribe",
    "subscription",
    "buy now",
    "purchase",
    "checkout",
    "pay now",
    "payment",
    "billing",
    "pricing",
    "top up",
    "recharge",
    "get pro",
    "get ultra",
    "go pro",
    "start trial",
    "free trial",
    "credit card",
    "sign out",
    "log out",
    "logout",
    "delete account",
    "remove all",
    "升级",
    "开通会员",
    "立即开通",
    "订阅",
    "购买",
    "充值",
    "续费",
    "去支付",
    "立即付费",
    "立即购买",
    "支付",
    "退出登录",
    "注销",
    "清空全部",
    "永久删除",
)

# 安全弹窗关闭/确认白名单（仅在弹窗/浮层容器内匹配）
SAFE_DISMISS_EXACT: frozenset[str] = frozenset(
    {
        "got it",
        "ok",
        "okay",
        "agree",
        "i agree",
        "accept",
        "accept all",
        "i understand",
        "understood",
        "skip",
        "skip for now",
        "not now",
        "maybe later",
        "no thanks",
        "no, thanks",
        "dismiss",
        "close",
        "later",
        "done",
        "continue",
        "crop and save",
        "裁剪并保存",
        "裁剪並儲存",
        "繼續",
        "確定",
        "確認",
        "略過",
        "關閉",
        "接受",
        "我知道了",
        "知道了",
        "我同意",
        "同意",
        "接受",
        "好的",
        "跳过",
        "暂不",
        "稍后再说",
        "以后再说",
        "不再提示",
        "关闭",
        "知道了，不再提示",
        "×",
        "✕",
        "✖",
        "x",
    }
)


def is_forbidden_button_text(text: str) -> bool:
    """判断按钮文案/ARIA 是否命中付费/升级/破坏性黑名单（命中一律禁止自动点击）。"""
    low = re.sub(r"\s+", " ", str(text or "")).strip().lower()
    if not low:
        return False
    for kw in FORBIDDEN_CLICK_KEYWORDS:
        if kw in low:
            return True
    # 含金额符号或价格模式（如 $9.99 / ¥99 / 19.99/mo）一律禁止自动点击
    if re.search(r"[\$¥€£]\s*\d+|\d+\s*/\s*(?:mo|month|yr|year|月|年)", low):
        return True
    return False


def is_safe_dismiss_text(text: str) -> bool:
    """判断弹窗内按钮文案是否属于安全关闭/确认类（且不命中黑名单）。"""
    if is_forbidden_button_text(text):
        return False
    norm = re.sub(r"\s+", " ", str(text or "")).strip().lower()
    if not norm or len(norm) > 36:
        return False
    return norm in SAFE_DISMISS_EXACT


def load_selector_overrides(path: Path = OVERRIDES_PATH) -> dict[str, Any]:
    try:
        if path.exists():
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
    except Exception:
        pass
    return {}


def save_selector_override(
    engine: str,
    action_key: str,
    selector: str,
    meta: dict[str, Any] | None = None,
    path: Path = OVERRIDES_PATH,
) -> None:
    """将语义自愈找到的新选择器原子写回 .runtime/selector_overrides.json。"""
    eng = str(engine or "generic").strip().lower()
    key = str(action_key or "").strip()
    sel = str(selector or "").strip()
    if not key or not sel:
        return
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        data = load_selector_overrides(path)
        eng_map = data.get(eng)
        if not isinstance(eng_map, dict):
            eng_map = {}
        eng_map[key] = {
            "selector": sel,
            "healedAt": int(time.time()),
            "meta": meta or {},
        }
        data[eng] = eng_map
        tmp = path.with_suffix(f".{os.getpid()}.tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, path)
    except Exception:
        pass


def get_cached_selector(engine: str, action_key: str, path: Path = OVERRIDES_PATH) -> str:
    data = load_selector_overrides(path)
    eng_map = data.get(str(engine or "generic").strip().lower())
    if isinstance(eng_map, dict):
        entry = eng_map.get(str(action_key or "").strip())
        if isinstance(entry, dict) and entry.get("selector"):
            return str(entry["selector"]).strip()
    return ""


def clear_selector_override(engine: str, action_key: str, path: Path = OVERRIDES_PATH) -> None:
    try:
        data = load_selector_overrides(path)
        eng = str(engine or "generic").strip().lower()
        eng_map = data.get(eng)
        if isinstance(eng_map, dict) and action_key in eng_map:
            del eng_map[action_key]
            data[eng] = eng_map
            tmp = path.with_suffix(f".{os.getpid()}.tmp")
            tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
            os.replace(tmp, path)
    except Exception:
        pass


def sweep_popups(page: Any, engine: str = "generic", max_passes: int = 2) -> list[str]:
    """
    通用弹窗清道夫：静默扫描并关闭网页中的促销广告、活动引导、协议确认浮层。
    严格遵守黑名单，绝不误点任何升级/付费/订阅/充值按钮。
    返回本次成功关闭的弹窗描述列表。
    """
    dismissed: list[str] = []
    if page is None:
        return dismissed

    forbidden_js = list(FORBIDDEN_CLICK_KEYWORDS)
    safe_exact_js = list(SAFE_DISMISS_EXACT)

    for _ in range(max(1, int(max_passes))):
        try:
            cand = page.evaluate(
                """([forbiddenList, safeExactList]) => {
                    const safeSet = new Set(safeExactList);
                    const isForbidden = (txt) => {
                        const low = String(txt || '').replace(/\\s+/g, ' ').trim().toLowerCase();
                        if (!low) return false;
                        if (forbiddenList.some(k => low.includes(k))) return true;
                        if (/[\\$¥€£]\\s*\\d+|\\d+\\s*\\/\\s*(?:mo|month|yr|year|月|年)/i.test(low)) return true;
                        return false;
                    };
                    const modalSels = [
                        '[role="dialog"]',
                        '[aria-modal="true"]',
                        '.cdk-overlay-pane',
                        '.lv-modal',
                        '.lv-modal-wrapper',
                        '.ant-modal',
                        '[class*="modal-container"]',
                        '[class*="modal-content"]',
                        '[class*="promo-modal"]',
                        '[class*="announcement"]',
                        '[class*="onboarding-modal"]',
                        '[class*="guide-modal"]'
                    ];
                    const modals = Array.from(document.querySelectorAll(modalSels.join(','))).filter(m => {
                        const r = m.getBoundingClientRect();
                        if (r.width < 120 || r.height < 60) return false;
                        const st = window.getComputedStyle(m);
                        if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
                        // 排除正常的参数下拉浮层（如模型选择/分辨率弹窗）以及 Flow 素材上传抽屉
                        if (m.querySelector('[role="option"], [role="listbox"]')) return false;
                        const paneTxt = (m.innerText || '');
                        if (/上传媒体内容|添加到提示|Upload media|Add to prompt/i.test(paneTxt)) return false;
                        return true;
                    });
                    if (!modals.length) return null;

                    // 优先处理最顶层弹窗（DOM 靠后的通常是 z-index 最高的）
                    for (let i = modals.length - 1; i >= 0; i--) {
                        const m = modals[i];
                        const btns = Array.from(m.querySelectorAll('button, [role="button"], a[role="button"]')).filter(b => {
                            const r = b.getBoundingClientRect();
                            if (r.width < 12 || r.height < 12) return false;
                            const st = window.getComputedStyle(b);
                            return st.display !== 'none' && st.visibility !== 'hidden' && !b.disabled;
                        });
                        // 1) 优先点安全白名单文案按钮（Got it / Agree / 知道了 / 跳过）
                        for (const b of btns) {
                            const txt = (b.innerText || '').replace(/\\s+/g, ' ').trim();
                            const aria = (b.getAttribute('aria-label') || b.getAttribute('title') || '').trim();
                            const combined = `${txt} ${aria}`.trim();
                            if (isForbidden(combined)) continue;
                            if (safeSet.has(txt.toLowerCase()) || safeSet.has(aria.toLowerCase())) {
                                const r = b.getBoundingClientRect();
                                return {
                                    x: r.x + r.width / 2,
                                    y: r.y + r.height / 2,
                                    label: txt || aria || 'safe_btn'
                                };
                            }
                        }
                        // 2) 其次点弹窗右上角关闭叉号按钮（aria-label 含 close/dismiss/关闭 或 class 含 close）
                        for (const b of btns) {
                            const txt = (b.innerText || '').replace(/\\s+/g, ' ').trim();
                            const aria = (b.getAttribute('aria-label') || b.getAttribute('title') || '').toLowerCase();
                            const cls = String(b.className || '').toLowerCase();
                            if (isForbidden(`${txt} ${aria}`)) continue;
                            const isCloseIcon =
                                aria.includes('close') ||
                                aria.includes('dismiss') ||
                                aria.includes('关闭') ||
                                aria.includes('關閉') ||
                                cls.includes('modal-close') ||
                                cls.includes('close-btn') ||
                                cls.includes('close-icon');
                            if (isCloseIcon) {
                                const r = b.getBoundingClientRect();
                                if (r.width <= 64 && r.height <= 64) {
                                    return {
                                        x: r.x + r.width / 2,
                                        y: r.y + r.height / 2,
                                        label: aria || txt || 'close_icon'
                                    };
                                }
                            }
                        }
                    }
                    return null;
                }""",
                [forbidden_js, safe_exact_js],
            )
            if not cand:
                break
            page.mouse.click(float(cand["x"]), float(cand["y"]))
            dismissed.append(f"{engine}:{cand.get('label', 'popup')}")
            time.sleep(0.35)
        except Exception:
            break

    return dismissed


def _capture_circuit_evidence(page: Any, engine: str, action_key: str) -> str:
    try:
        EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)
        safe_eng = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(engine or "web"))
        safe_key = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(action_key or "action"))
        out = EVIDENCE_DIR / f"{safe_eng}_{safe_key}_{int(time.time())}.png"
        page.screenshot(path=str(out), timeout=4000)
        return str(out)
    except Exception:
        return ""


def smart_click(
    page: Any,
    engine: str,
    action_key: str,
    primary_selectors: list[str] | tuple[str, ...],
    semantic_spec: dict[str, Any] | None = None,
    *,
    prefer_last: bool = False,
    timeout_ms: int = 2200,
    max_heal_sec: float = 10.0,
    overrides_path: Path = OVERRIDES_PATH,
) -> dict[str, Any]:
    """
    三层自愈点击：
    - Layer 1: 优先尝试 selector_overrides.json 热缓存，再尝试 primary_selectors（~0.05s）
    - Layer 2: 若全部失效，按 semantic_spec（texts / aria_keywords / roles / region）语义打分重搜，
               命中后点击并写回 selector_overrides.json 热缓存（~0.5s）
    - Layer 3: 若仍失败，10s 熔断并截屏留证，返回 { ok: False, ... }
    """
    start_ts = time.time()
    cached_sel = get_cached_selector(engine, action_key, overrides_path)

    # Layer 1: 热缓存 + 主选择器
    candidates: list[tuple[str, str]] = []
    if cached_sel:
        candidates.append(("cache", cached_sel))
    for sel in primary_selectors or []:
        s = str(sel or "").strip()
        if s and s != cached_sel:
            candidates.append(("primary", s))

    for source, sel in candidates:
        try:
            loc = page.locator(sel)
            cnt = loc.count()
            if cnt <= 0:
                continue
            target = loc.last if prefer_last else loc.first
            if target.is_visible(timeout=min(timeout_ms, 1500)) and target.is_enabled(timeout=min(timeout_ms, 1500)):
                # 安全校验：绝不点中黑名单按钮
                try:
                    btn_txt = (target.inner_text(timeout=500) or "") + " " + (target.get_attribute("aria-label") or "")
                    if is_forbidden_button_text(btn_txt):
                        continue
                except Exception:
                    pass
                target.click(timeout=timeout_ms)
                return {"ok": True, "layer": 1, "source": source, "selector": sel}
        except Exception:
            if source == "cache":
                clear_selector_override(engine, action_key, overrides_path)
            continue

    # Layer 2: 语义打分自愈重搜（先清一次遮挡弹窗再搜）
    if semantic_spec and (time.time() - start_ts) < max_heal_sec:
        sweep_popups(page, engine=engine, max_passes=1)
        texts = [str(t).strip().lower() for t in (semantic_spec.get("texts") or []) if str(t).strip()]
        aria_kws = [str(k).strip().lower() for k in (semantic_spec.get("aria_keywords") or []) if str(k).strip()]
        roles = [str(r).strip().lower() for r in (semantic_spec.get("roles") or ["button"]) if str(r).strip()]
        region = str(semantic_spec.get("region") or "any").strip().lower()
        min_score = int(semantic_spec.get("min_score") or 40)

        try:
            best = page.evaluate(
                """([texts, ariaKws, roles, region, forbiddenList, minScore]) => {
                    const isForbidden = (txt) => {
                        const low = String(txt || '').replace(/\\s+/g, ' ').trim().toLowerCase();
                        if (!low) return false;
                        if (forbiddenList.some(k => low.includes(k))) return true;
                        if (/[\\$¥€£]\\s*\\d+|\\d+\\s*\\/\\s*(?:mo|month|yr|year|月|年)/i.test(low)) return true;
                        return false;
                    };
                    const vh = window.innerHeight || 900;
                    const vw = window.innerWidth || 1400;
                    const query = 'button, [role="button"], [role="combobox"], [role="switch"], a[role="button"], textarea, [contenteditable="true"]';
                    const els = Array.from(document.querySelectorAll(query));
                    let winner = null;

                    for (const el of els) {
                        const r = el.getBoundingClientRect();
                        if (r.width < 14 || r.height < 14 || r.bottom < 0 || r.top > vh + 100) continue;
                        const st = window.getComputedStyle(el);
                        if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) continue;
                        if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;

                        const rawText = (el.innerText || '').replace(/\\s+/g, ' ').trim();
                        const aria = (el.getAttribute('aria-label') || el.getAttribute('title') || el.getAttribute('placeholder') || '').trim();
                        const lowText = rawText.toLowerCase();
                        const lowAria = aria.toLowerCase();
                        if (isForbidden(`${lowText} ${lowAria}`)) continue;

                        let score = 0;
                        const tag = el.tagName.toLowerCase();
                        const role = (el.getAttribute('role') || (tag === 'button' ? 'button' : tag)).toLowerCase();
                        if (roles.includes(role) || roles.includes(tag)) score += 15;

                        for (const t of texts) {
                            if (lowText === t) { score += 55; break; }
                            if (lowText && lowText.includes(t) && lowText.length <= 48) { score += 35; break; }
                        }
                        for (const k of ariaKws) {
                            if (lowAria === k) { score += 55; break; }
                            if (lowAria && lowAria.includes(k)) { score += 38; break; }
                        }

                        if (region === 'bottom' && r.y >= vh * 0.45) score += 15;
                        else if (region === 'top' && r.y <= vh * 0.35) score += 15;
                        else if (region === 'right' && r.x >= vw * 0.5) score += 10;

                        if (score < minScore) continue;
                        if (!winner || score > winner.score) {
                            // 构造最稳定的自愈选择器写回热缓存
                            let healedSel = '';
                            const testId = el.getAttribute('data-testid');
                            const ariaExact = el.getAttribute('aria-label');
                            if (testId) {
                                healedSel = `[data-testid="${testId.replace(/"/g, '\\\\"')}"]`;
                            } else if (ariaExact && ariaExact.length <= 60) {
                                healedSel = `${tag}[aria-label="${ariaExact.replace(/"/g, '\\\\"')}"]`;
                            } else if (el.id && /^[a-zA-Z][a-zA-Z0-9_-]{1,40}$/.test(el.id)) {
                                healedSel = `#${el.id}`;
                            } else if (rawText && rawText.length <= 28 && !rawText.includes('"') && !rawText.includes("'")) {
                                healedSel = `${tag}:has-text("${rawText}")`;
                            }
                            winner = {
                                score,
                                x: r.x + r.width / 2,
                                y: r.y + r.height / 2,
                                selector: healedSel,
                                text: rawText.slice(0, 40),
                                aria: aria.slice(0, 40),
                            };
                        }
                    }
                    return winner;
                }""",
                [texts, aria_kws, roles, region, list(FORBIDDEN_CLICK_KEYWORDS), min_score],
            )
            if best:
                page.mouse.click(float(best["x"]), float(best["y"]))
                healed_sel = str(best.get("selector") or "").strip()
                if healed_sel:
                    save_selector_override(
                        engine,
                        action_key,
                        healed_sel,
                        meta={"score": best.get("score"), "text": best.get("text"), "aria": best.get("aria")},
                        path=overrides_path,
                    )
                return {
                    "ok": True,
                    "layer": 2,
                    "source": "semantic_heal",
                    "selector": healed_sel,
                    "score": best.get("score"),
                }
        except Exception:
            pass

    # Layer 3: 10s 熔断并截屏留证
    evidence_path = _capture_circuit_evidence(page, engine, action_key)
    return {
        "ok": False,
        "layer": 3,
        "reason": "SELF_HEAL_CIRCUIT_OPEN",
        "evidence": evidence_path,
        "elapsed_sec": round(time.time() - start_ts, 2),
    }
