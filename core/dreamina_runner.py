# -*- coding: utf-8 -*-
"""
Dreamina 国际版 (dreamina.capcut.com) Seedance 网页自动跑引擎。
采用独立浏览器分身 Profile + Playwright 反检测隐身 + 双轨（网络 API 拦截 + 语义 DOM 兜底）机制。
支持 4 种生成模式自动路由：
  1. text2video       (无图 -> 纯文生视频)
  2. first_frame      (1 图 -> 首帧图生视频)
  3. first_last_frame (2 图且指定首尾帧 -> 首尾帧生视频)
  4. omni_ref         (多图 / 全能参考 -> 全能参考生视频)
"""
from __future__ import annotations

import argparse
import json
import os
import random
import re
import shutil
import sys
import tempfile
import time
import urllib.request
from pathlib import Path
from typing import Any

# E-03: Windows 终端 Python 标准输出强制 UTF-8
if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
if hasattr(sys.stderr, "reconfigure"):
    try:
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

WORKFLOW_ROOT = Path(__file__).resolve().parent.parent
sys.pycache_prefix = str(WORKFLOW_ROOT / ".runtime" / "__pycache__")
if str(Path(__file__).resolve().parent) not in sys.path:
    sys.path.insert(0, str(Path(__file__).resolve().parent))
import runner_status
from workbench_gate import require_workbench_execution
try:
    from web_self_heal import smart_click as _self_heal_click, sweep_popups as _sweep_popups
except Exception:
    _self_heal_click = None
    _sweep_popups = None

DREAMINA_HOME_URL = "https://dreamina.capcut.com/ai-tool/home"
DREAMINA_VIDEO_URL = "https://dreamina.capcut.com/ai-tool/generate?type=video"
DREAMINA_IMAGE_URL = "https://dreamina.capcut.com/ai-tool/generate?type=image"
DEFAULT_FREE_IMAGE_EXPIRE_DATE = "2026-12-11"  # 2026-11-28 起 13 天免费，到达 2026-12-11 00:00 自动硬熔断


def is_free_image_window_active(expire_date_str: str | None = DEFAULT_FREE_IMAGE_EXPIRE_DATE, today_str: str | None = None) -> tuple[bool, int]:
    """检查 13 天免费无限生图窗口是否仍有效。返回 (是否有效, 剩余天数)。到期日当天 00:00 起自动返回 False 熔断。"""
    from datetime import date

    exp_s = str(expire_date_str or DEFAULT_FREE_IMAGE_EXPIRE_DATE).strip()[:10]
    try:
        exp_d = date.fromisoformat(exp_s)
    except Exception:
        return (False, 0)
    try:
        cur_d = date.fromisoformat(str(today_str).strip()[:10]) if today_str else date.today()
    except Exception:
        cur_d = date.today()
    days_left = (exp_d - cur_d).days
    return (days_left > 0, max(0, days_left))


def is_zero_cost_toolbar_text(toolbar_text: str) -> bool:
    """校验底部工具栏费用区域是否明确显示 0 积分消耗（支持 0/影像、0/image、無限使用 0 14、✦ 0 等格式）。"""
    t = re.sub(r"\s+", " ", str(toolbar_text or "")).strip()
    if not t:
        return False
    # 典型显示：✦ 0/影像 16/影像 或 0/image 16/image 或 Unlimited 0 16 或 無限使用 ✦ 0 14
    if re.search(r"(?:^|[\s✦★])\s*0\s*(?:/\s*(?:影像|图像|圖片|图片|image|img))(?:\s|$|\d)", t, re.IGNORECASE):
        return True
    if re.search(r"(?:unlimited|無限使用|无限使用)\s*(?:[✦★•|·]\s*)?0(?:\s|$|\d)", t, re.IGNORECASE):
        return True
    if re.search(r"[✦★]\s*0(?:\s+\d+|\s*$)", t):
        return True
    return False


def extract_image_urls_from_payload(payload: Any) -> list[str]:
    """从 Dreamina/CapCut 接口响应中提取生成的高清大图 URL。"""
    if not isinstance(payload, (dict, list)):
        return []
    priority_urls: list[str] = []
    fallback_urls: list[str] = []

    def _add(url: Any, high: bool = False):
        if not isinstance(url, str):
            return
        u = url.strip()
        if not u.startswith(("http://", "https://")):
            return
        low = u.lower()
        if any(bad in low for bad in ("avatar", "icon", "seedance_25.png", "capcutstatic.com", "/static/", "banner")):
            return
        if any(ext in low for ext in (".png", ".jpg", ".jpeg", ".webp", "ibyteimg.com", "image")):
            target = priority_urls if high else fallback_urls
            if u not in target:
                target.append(u)

    for node in _walk_json(payload):
        if not isinstance(node, dict):
            continue
        for k in ("large_images", "item_list"):
            arr = node.get(k)
            if isinstance(arr, list):
                for it in arr:
                    if isinstance(it, dict):
                        _add(it.get("image_url"), high=True)
        for k in ("origin_image_url", "hd_image_url", "download_url"):
            _add(node.get(k), high=True)
        img_obj = node.get("image")
        if isinstance(img_obj, dict):
            _add(img_obj.get("image_url"), high=True)
            large = img_obj.get("large_images")
            if isinstance(large, list):
                for li in large:
                    if isinstance(li, dict):
                        _add(li.get("image_url"), high=True)
        if isinstance(node.get("image_url"), str):
            _add(node.get("image_url"), high=("2048" in node["image_url"] or "origin" in node["image_url"] or "resize:0:0" in node["image_url"]))

    out = list(priority_urls)
    for u in fallback_urls:
        if u not in out:
            out.append(u)
    return out

STEALTH_INIT_SCRIPT = """
(() => {
    try {
        Object.defineProperty(navigator, 'webdriver', { get: () => undefined, configurable: true });
    } catch (e) {}
    try {
        for (const k of Object.keys(window)) {
            if (/^cdc_|^__playwright|^__pw_/i.test(k)) {
                try { delete window[k]; } catch (e) {}
            }
        }
    } catch (e) {}
    try {
        Object.defineProperty(document, 'visibilityState', { get: () => 'visible', configurable: true });
        Object.defineProperty(document, 'hidden', { get: () => false, configurable: true });
    } catch (e) {}
    try {
        const muteMedia = (el) => {
            if (el && (el.tagName === 'VIDEO' || el.tagName === 'AUDIO')) {
                el.muted = true;
                el.volume = 0;
            }
        };
        document.addEventListener('play', (e) => muteMedia(e.target), true);
        document.addEventListener('loadedmetadata', (e) => muteMedia(e.target), true);
        setInterval(() => {
            document.querySelectorAll('video, audio').forEach(muteMedia);
        }, 500);
    } catch (e) {}
})();
"""


def resolve_generation_mode(mode_arg: str | None, images: list[str] | None) -> str:
    """根据用户指定模式与分镜参考图数量决定最终生成模式。"""
    imgs = [str(x).strip() for x in (images or []) if str(x).strip()]
    raw = str(mode_arg or "auto").strip().lower()
    if raw in ("text2video", "t2v", "text"):
        return "text2video"
    if raw in ("omni_ref", "omni", "reference", "all_in_one", "ingredients"):
        return "omni_ref" if len(imgs) > 0 else "text2video"
    if raw in ("first_last_frame", "first_last", "fl2v", "frames_fl"):
        if len(imgs) >= 2:
            return "first_last_frame"
        if len(imgs) == 1:
            return "first_frame"
        return "text2video"
    if raw in ("first_frame", "i2v", "frame"):
        return "first_frame" if len(imgs) > 0 else "text2video"

    # auto 自动路由
    if len(imgs) == 0:
        return "text2video"
    if len(imgs) == 1:
        return "first_frame"
    return "omni_ref"


def normalize_aspect_ratio(raw: str | None) -> str:
    s = str(raw or "9:16").strip()
    m = re.search(r"(\d+:\d+)", s)
    if m and m.group(1) in ("9:16", "16:9", "1:1", "3:4", "4:3", "21:9"):
        return m.group(1)
    return "9:16"


def normalize_duration(raw: Any, model: str | None = None) -> int:
    try:
        v = int(round(float(raw)))
    except Exception:
        v = 5
    # 26.12.12.14：HappyWan 模型单段最长 45 秒，Seedance 仍是 30 秒
    max_dur = 45 if re.search(r"happy\s*wan|万相", str(model or ""), re.IGNORECASE) else 30
    return max(4, min(max_dur, v))


def normalize_model_name(raw: str | None) -> str:
    s = str(raw or "Dreamina Seedance 2.5").strip()
    return s if s else "Dreamina Seedance 2.5"


def _walk_json(obj: Any):
    if isinstance(obj, dict):
        yield obj
        for v in obj.values():
            yield from _walk_json(v)
    elif isinstance(obj, list):
        for item in obj:
            yield from _walk_json(item)


def extract_credits_from_payload(payload: Any) -> int | None:
    """从 Dreamina/CapCut 接口响应中提取当前可用总积分。"""
    if not isinstance(payload, (dict, list)):
        return None
    for node in _walk_json(payload):
        if not isinstance(node, dict):
            continue
        # 典型结构: {"credit": {"gift_credit": 60, "purchase_credit": 140, "vip_credit": 0}}
        if any(k in node for k in ("gift_credit", "purchase_credit", "vip_credit")):
            total = 0
            found = False
            for k in ("gift_credit", "purchase_credit", "vip_credit", "free_credit", "reward_credit"):
                val = node.get(k)
                if isinstance(val, (int, float)):
                    total += int(val)
                    found = True
            if found:
                return total
        for k in ("total_credit", "total_credits", "credit_balance", "remain_credit", "remaining_credits", "credits"):
            val = node.get(k)
            if isinstance(val, (int, float)) and not isinstance(val, bool):
                return int(val)
    return None


def extract_video_urls_from_payload(payload: Any) -> list[str]:
    """从 Dreamina/CapCut 接口响应中提取视频下载链接（优先无水印 origin 源）。"""
    if not isinstance(payload, (dict, list)):
        return []
    priority_urls: list[str] = []
    fallback_urls: list[str] = []

    def _add(url: Any, high: bool = False):
        if not isinstance(url, str):
            return
        u = url.strip()
        if not u.startswith(("http://", "https://")):
            return
        if any(ext in u.lower() for ext in (".mp4", "video", "mime_type=video", "transcoded")):
            target = priority_urls if high else fallback_urls
            if u not in target:
                target.append(u)

    for node in _walk_json(payload):
        if not isinstance(node, dict):
            continue
        # 高优先级：origin / origin_video / hd / download_url / no_watermark
        for ok_key in ("origin", "origin_video"):
            origin = node.get(ok_key)
            if isinstance(origin, dict):
                _add(origin.get("video_url"), high=True)
                _add(origin.get("url"), high=True)
        for k in ("download_url", "no_watermark_url", "hd_video_url"):
            _add(node.get(k), high=True)
        for k in ("video_url", "play_url", "mp4_url", "url"):
            val = node.get(k)
            if isinstance(val, str) and (".mp4" in val.lower() or "video" in k):
                _add(val, high=("origin" in val.lower() or "no_watermark" in val.lower()))
        url_list = node.get("url_list")
        if isinstance(url_list, list):
            for u in url_list:
                _add(u, high=False)

    out = list(priority_urls)
    for u in fallback_urls:
        if u not in out:
            out.append(u)
    return out


def resolve_browser_executable(browser_type: str = "chrome", browser_exe: str | None = None) -> str:
    if browser_exe and Path(browser_exe).exists():
        return str(browser_exe)
    bt = str(browser_type or "chrome").strip().lower()
    local_app = os.environ.get("LOCALAPPDATA", "")
    prog_files = os.environ.get("PROGRAMFILES", r"C:\Program Files")
    prog_x86 = os.environ.get("PROGRAMFILES(X86)", r"C:\Program Files (x86)")
    candidates_map = {
        "chrome": [
            os.path.join(prog_files, r"Google\Chrome\Application\chrome.exe"),
            os.path.join(prog_x86, r"Google\Chrome\Application\chrome.exe"),
            os.path.join(local_app, r"Google\Chrome\Application\chrome.exe"),
        ],
        "edge": [
            os.path.join(prog_x86, r"Microsoft\Edge\Application\msedge.exe"),
            os.path.join(prog_files, r"Microsoft\Edge\Application\msedge.exe"),
            os.path.join(local_app, r"Microsoft\Edge\Application\msedge.exe"),
        ],
        "brave": [
            os.path.join(prog_files, r"BraveSoftware\Brave-Browser\Application\brave.exe"),
            os.path.join(prog_x86, r"BraveSoftware\Brave-Browser\Application\brave.exe"),
            os.path.join(local_app, r"BraveSoftware\Brave-Browser\Application\brave.exe"),
        ],
        "firefox": [
            os.path.join(prog_files, r"Mozilla Firefox\firefox.exe"),
            os.path.join(prog_x86, r"Mozilla Firefox\firefox.exe"),
            os.path.join(local_app, r"Mozilla Firefox\firefox.exe"),
        ],
    }
    for c in candidates_map.get(bt, candidates_map["chrome"]):
        if c and Path(c).exists():
            return c
    return ""


_STATUS_FILE: Path | None = None


def _write_status_file(obj: dict[str, Any]) -> None:
    """原子写入阶段心跳状态 JSON（C-02），供工作台重启后自动认领续显进度。"""
    if _STATUS_FILE is not None:
        runner_status.write_status(_STATUS_FILE, obj)


def emit_result(payload: dict[str, Any]) -> None:
    _write_status_file({
        "pid": os.getpid(),
        "done": True,
        "ok": bool(payload.get("ok")),
        "result": payload,
        "updatedAt": int(time.time() * 1000),
    })
    print("DREAMINA_RESULT_JSON:" + json.dumps(payload, ensure_ascii=False), flush=True)


def emit_stage(pct: int, status: str, label: str) -> None:
    _write_status_file({
        "pid": os.getpid(),
        "done": False,
        "pct": int(pct),
        "status": status,
        "label": label,
        "updatedAt": int(time.time() * 1000),
    })
    print(
        "DREAMINA_STAGE:" + json.dumps({"pct": int(pct), "status": status, "label": label}, ensure_ascii=False),
        flush=True,
    )


def _read_dom_credits(page: Any) -> int | None:
    """从 Dreamina 官网顶栏/侧栏账户区域读取剩余积分（严格排除生成按钮旁的 actual-credits 0 扣费标签）。"""
    try:
        dom_cred = page.evaluate("""() => {
            const isExcluded = (el) => {
                if (!el) return true;
                const cls = String(el.className || '').toLowerCase();
                if (/actual-credit|cost|price|submit|generate|toolbar|prompt|composer|unlimited/i.test(cls)) return true;
                if (el.closest('button[class*="submit"], [class*="actual-credit"], [class*="toolbar"], [class*="composer"], [class*="footer"]')) return true;
                return false;
            };
            const sels = [
                'header [class*="credit"]', 'nav [class*="credit"]', '[class*="sidebar"] [class*="credit"]',
                '[class*="header"] [class*="credit"]', '[class*="user"] [class*="credit"]',
                '[class*="balance"]', '[class*="credit-num"]', '[class*="creditNum"]'
            ];
            for (const sel of sels) {
                const els = document.querySelectorAll(sel);
                for (const el of els) {
                    if (isExcluded(el)) continue;
                    const t = (el.innerText || '').trim();
                    if (!t || t.length > 28) continue;
                    const m = t.match(/^(?:credits?|积分|積分)?\\s*([0-9][0-9,]{0,7})\\s*(?:credits?|积分|積分)?$/i);
                    if (m) {
                        const n = parseInt(m[1].replace(/,/g, ''), 10);
                        if (Number.isFinite(n) && n >= 0 && n <= 9999999) return n;
                    }
                }
            }
            return null;
        }""")
        if dom_cred is not None:
            return int(dom_cred)
    except Exception:
        pass
    return None


def _read_toolbar_credit_cost(page: Any) -> int | None:
    """读取生成按钮旁的预计消耗积分数（0 表示无限免费）。"""
    try:
        raw = page.evaluate("""() => {
            const el = document.querySelector('[class*="actual-credits-"]');
            if (!el) return '';
            return (el.innerText || '').trim();
        }""")
        if raw:
            m = re.search(r"(\d+)", str(raw))
            if m:
                return int(m.group(1))
    except Exception:
        pass
    return None


def _inspect_web_generation_state(page: Any) -> dict[str, Any]:
    """实时检测 Dreamina 网页上的生成卡片状态（排队中 / 渲染中 / 真实百分比），与官网状态保持同步。"""
    try:
        res = page.evaluate(r"""() => {
            const text = (document.body.innerText || '').slice(0, 6000);
            const low = text.toLowerCase();
            const isQueuing = /waiting in queue|in queue|high demand|排队中|排隊中|队列中/.test(low);
            const hasCancelBtn = /cancel generation|取消生成/.test(low);
            const hasLoadingAnim = !!document.querySelector('video[src*="record-loading-animation"], [class*="loading-animation"], [class*="generating"]');
            let pct = null;
            const mPct = text.match(/(?:generating|rendering|生成中|渲染中)[^0-9%]{0,12}(\d{1,2})\s*%/i);
            if (mPct) pct = parseInt(mPct[1], 10);
            return {
                isQueuing,
                hasCancelBtn,
                hasLoadingAnim,
                isActive: isQueuing || hasCancelBtn || hasLoadingAnim,
                pct,
            };
        }""")
        if isinstance(res, dict):
            return res
    except Exception:
        pass
    return {"isQueuing": False, "hasCancelBtn": False, "hasLoadingAnim": False, "isActive": False, "pct": None}


def _is_valid_generated_video_url(url: str) -> bool:
    """过滤静态加载动画 (capcutstatic.com / static) 与非法链接，只认真实生成的成片流。"""
    s = str(url or "").strip().lower()
    if not s.startswith(("http://", "https://")):
        return False
    if any(bad in s for bad in ("capcutstatic.com", "/static/", "web-login-static", "loading", "guide_video", "onboarding")):
        return False
    return True


def _video_url_fingerprint(url: str) -> str:
    """提取视频 URL 去掉动态签名/过期时间后的稳定指纹，防止首页演示视频换签名后被误当成新成片。"""
    s = str(url or "").strip()
    m = re.search(r"/tos-[^/?#]+/([^/?#]+)", s)
    if m:
        return m.group(1)
    return s.split("?", 1)[0]


class NetworkTracker:
    """双轨监听 Dreamina 网络接口：捕获积分、任务 ID、错误码与成片 URL。"""

    def __init__(self) -> None:
        self.credits: int | None = None
        self.email: str = ""
        self.plan_tier: str = ""
        self.logged_in: bool | None = None
        self.baseline_fps: set[str] = set()
        self.new_video_urls: list[str] = []
        self.baseline_img_fps: set[str] = set()
        self.new_image_urls: list[str] = []
        self.last_error_code: str = ""
        self.last_error_msg: str = ""
        self.task_id: str = ""
        self._submitted: bool = False

    def mark_submitted(self) -> None:
        self._submitted = True

    def on_response(self, response: Any) -> None:
        try:
            url = str(response.url or "")
            if not any(h in url.lower() for h in ("dreamina", "capcut", "byte", "jianying")):
                return
            ct = ""
            try:
                ct = str(response.headers.get("content-type", "") or "").lower()
            except Exception:
                pass
            if "json" not in ct and "text/plain" not in ct:
                return
            if response.status >= 400:
                if response.status == 401:
                    self.logged_in = False
                elif response.status == 429:
                    self.last_error_code = "RATE_LIMITED"
                    self.last_error_msg = "HTTP 429 Too Many Requests"
                return
            text = response.text()
            if not text or len(text) > 2_000_000:
                return
            data = json.loads(text)
        except Exception:
            return

        # 1) 提取积分与会员档位（优先信任 commerce/v1/benefits/user_credit，防止首页杂项接口的 0 覆盖真实余额）
        cred = extract_credits_from_payload(data)
        if cred is not None:
            is_credit_api = "user_credit" in url.lower() or "get_credit" in url.lower()
            if is_credit_api or self.credits is None or (cred > 0 and self.credits == 0):
                self.credits = cred
            self.logged_in = True
        if isinstance(data, dict) and not self.plan_tier:
            m_vip = re.search(r'"vip_level"\s*:\s*"([^"]+)"', text)
            if m_vip:
                self.plan_tier = m_vip.group(1)

        # 2) 提取登录邮箱/用户信息
        if isinstance(data, dict):
            raw_str = text.lower()
            if '"email"' in raw_str and not self.email:
                m = re.search(r'"email"\s*:\s*"([^"@]+@[^"]+)"', text)
                if m:
                    self.email = m.group(1)
                    self.logged_in = True
            # 错误码识别（含 aigc_draft/generate 立即报错，避免傻等超时）
            err_msg = str(data.get("errmsg") or data.get("message") or data.get("msg") or "")
            ret_val = str(data.get("ret") or "")
            low_msg = err_msg.lower()
            if any(k in low_msg for k in ("insufficient", "not enough credit", "credit is not enough", "积分不足")):
                self.last_error_code = "INSUFFICIENT_CREDITS"
                self.last_error_msg = err_msg
            elif any(k in low_msg for k in ("up to 1 generation at a time", "1 generation at a time", "at a time with unlimited")):
                self.last_error_code = "CLOUD_CONCURRENCY_BUSY"
                self.last_error_msg = err_msg
            elif any(k in low_msg for k in ("too many", "rate limit", "frequent", "频繁")):
                self.last_error_code = "RATE_LIMITED"
                self.last_error_msg = err_msg
            elif any(k in low_msg for k in ("captcha", "verify", "robot")):
                self.last_error_code = "CAPTCHA_REQUIRED"
                self.last_error_msg = err_msg
            elif "aigc_draft/generate" in url.lower() and ret_val and ret_val != "0":
                self.last_error_code = f"GENERATE_FAILED_{ret_val}"
                self.last_error_msg = err_msg or f"Dreamina 提交生成失败 (ret={ret_val})"

            # 任务 ID
            for node in _walk_json(data):
                if isinstance(node, dict):
                    for k in ("submit_id", "history_record_id", "task_id", "generation_id"):
                        v = node.get(k)
                        if isinstance(v, str) and len(v) >= 6 and self._submitted and not self.task_id:
                            self.task_id = v

        # 3) 提取视频 URL（严格排除推荐/模板/引导/营销接口，并按去签名指纹去重）
        low_url = url.lower()
        is_noise_api = any(
            k in low_url
            for k in (
                "feed_short_video",
                "home/templates",
                "creation_template",
                "onboarding",
                "showcase",
                "banner",
                "marketing",
                "experiment_params",
                "help_desk",
            )
        )
        if not is_noise_api:
            urls = extract_video_urls_from_payload(data)
            for u in urls:
                if not _is_valid_generated_video_url(u):
                    continue
                fp = _video_url_fingerprint(u)
                if not self._submitted:
                    self.baseline_fps.add(fp)
                else:
                    # 仅接受提交后来自真实生成/历史/视频查询接口的新成片
                    is_gen_api = any(k in low_url for k in ("history", "aigc", "generate", "get_video", "asset", "session", "record", "task"))
                    if is_gen_api and fp not in self.baseline_fps and all(_video_url_fingerprint(x) != fp for x in self.new_video_urls):
                        self.new_video_urls.append(u)
            img_urls = extract_image_urls_from_payload(data)
            for iu in img_urls:
                ifp = _video_url_fingerprint(iu)
                if not self._submitted:
                    self.baseline_img_fps.add(ifp)
                else:
                    is_gen_api = any(k in low_url for k in ("history", "aigc", "generate", "asset", "session", "record", "task", "mpack_image"))
                    if is_gen_api and ifp not in self.baseline_img_fps and all(_video_url_fingerprint(x) != ifp for x in self.new_image_urls):
                        self.new_image_urls.append(iu)


def _human_pause(a: float = 0.25, b: float = 0.65) -> None:
    time.sleep(random.uniform(a, b))


def _check_page_blockers(page: Any) -> tuple[str, str] | None:
    """检测是否掉登录或触发人机验证（严禁绕过 CAPTCHA，遇阻直接上报）。"""
    try:
        cur_url = str(page.url or "").lower()
        if any(k in cur_url for k in ("/login", "/signin", "passport.", "auth.")):
            return ("AUTH_REQUIRED", "页面已跳转至登录页，请先在该分身中完成 Dreamina 登录")
        body_text = (page.inner_text("body") or "")[:3000].lower()
        if any(k in body_text for k in ("verify to continue", "drag the slider", "puzzle verify", "captcha", "are you human")):
            return ("CAPTCHA_REQUIRED", "Dreamina 触发人机验证，已自动暂停当前分身等待人工处理")
        if any(k in body_text for k in ("insufficient credits", "not enough credits", "out of credits")):
            return ("INSUFFICIENT_CREDITS", "当前 Dreamina 账号积分不足")
    except Exception:
        pass
    return None


def _try_click_by_texts(page: Any, texts: list[str], timeout_ms: int = 2500) -> bool:
    for txt in texts:
        try:
            loc = page.get_by_text(txt, exact=False).first
            if loc.is_visible(timeout=timeout_ms):
                loc.click(timeout=timeout_ms)
                _human_pause(0.2, 0.45)
                return True
        except Exception:
            continue
    return False


def _select_generation_mode_ui(page: Any, mode: str) -> None:
    """按 4 种模式精准切换 Dreamina 国际版底部工具栏的第 3 个参考模式下拉（兼容英/繁/简三语）。"""
    target_opts = (
        ["First and last frames", "首尾幀", "首尾帧"]
        if mode in ("first_frame", "first_last_frame")
        else ["全方位參考", "全方位参考", "Omni reference", "全能參考", "全能参考", "參考", "参考"]
    )
    try:
        combos = page.locator('[role="combobox"]')
        if combos.count() >= 3:
            cur_txt = (combos.nth(2).inner_text() or "").strip().lower()
            if not any(t.lower() in cur_txt for t in target_opts):
                combos.nth(2).click(timeout=3000)
                _human_pause(0.4, 0.7)
                for cand in target_opts:
                    opt = page.locator('li[role="option"]').filter(has_text=cand).first
                    if opt.count() > 0 and opt.is_visible(timeout=1200):
                        opt.click(timeout=2500)
                        _human_pause(0.4, 0.7)
                        return
                combos.nth(2).click(timeout=1500)
    except Exception:
        pass
    _try_click_by_texts(page, target_opts, timeout_ms=1200)


def _infer_mime_type(file_path: Path) -> str:
    ext = file_path.suffix.lower()
    return {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
    }.get(ext, "image/png")


def _dismiss_acknowledgment_modal(page: Any) -> bool:
    """自动处理 Dreamina 上传参考图或首次生成时弹出的 Acknowledgment (Agree) 免责确认框，并清理遮挡底栏的 cookie 横幅。"""
    try:
        page.evaluate("() => document.querySelectorAll('tiktok-cookie-banner').forEach(el => el.remove())")
    except Exception:
        pass
    try:
        agree_btn = page.locator("button:has-text('Agree'), button:has-text('I agree'), button:has-text('同意')").first
        if agree_btn.count() > 0 and agree_btn.is_visible(timeout=1800):
            agree_btn.click(timeout=2500)
            _human_pause(0.6, 1.0)
            return True
    except Exception:
        pass
    # 通用弹窗清道夫：静默清理突发的促销广告、活动弹窗、新手引导（严格避开付费/升级按钮）
    if _sweep_popups is not None:
        try:
            swept = _sweep_popups(page, engine="dreamina", max_passes=2)
            if swept:
                _human_pause(0.3, 0.5)
                return True
        except Exception:
            pass
    return False


def _read_image_bytes_for_upload(p: Path, min_side_threshold: int = 320, target_min_side: int = 360) -> tuple[bytes, str]:
    """读取待上传图片字节流；若短边低于 Dreamina 300px 门槛（<320px），在内存中无损等比放大至 >=360px（不改磁盘原图）。"""
    mime = _infer_mime_type(p)
    try:
        import io
        from PIL import Image

        with Image.open(p) as im:
            w, h = im.size
            short_side = min(w, h)
            if short_side > 0 and short_side < min_side_threshold:
                scale = float(target_min_side) / float(short_side)
                new_w = max(target_min_side, int(round(w * scale)))
                new_h = max(target_min_side, int(round(h * scale)))
                resampling = getattr(getattr(Image, "Resampling", Image), "LANCZOS", Image.BICUBIC)
                resized = im.resize((new_w, new_h), resampling)
                buf = io.BytesIO()
                if mime == "image/jpeg":
                    if resized.mode not in ("RGB", "L"):
                        resized = resized.convert("RGB")
                    resized.save(buf, format="JPEG", quality=95)
                elif mime == "image/webp":
                    resized.save(buf, format="WEBP", quality=95)
                else:
                    resized.save(buf, format="PNG")
                    mime = "image/png"
                return buf.getvalue(), mime
    except Exception:
        pass
    return p.read_bytes(), mime


def _drop_files_onto_element(page: Any, selector: str, file_paths: list[str]) -> int:
    """通过原生 DataTransfer DragEvent 将本地图片静默拖放到目标上传区，并等待上传缩略图渲染完成。"""
    import base64

    payload = []
    for fp in file_paths:
        p = Path(fp)
        if not p.exists():
            continue
        raw_bytes, mime = _read_image_bytes_for_upload(p)
        payload.append({
            "name": p.name,
            "mime": mime,
            "b64": base64.b64encode(raw_bytes).decode("ascii"),
        })
    if not payload:
        return 0

    before_cnt = page.locator('[data-content-generator-references="true"] img, [class*="reference-"] img').count()
    dispatched = page.evaluate(
        """([sel, files]) => {
            const target = document.querySelector(sel)
              || document.querySelector('[data-content-generator-references="true"]')
              || document.querySelector('[class*="reference-upload-"]')
              || document.querySelector('.tiptap.ProseMirror');
            if (!target) return 0;
            const dt = new DataTransfer();
            for (const f of files) {
                const bin = atob(f.b64);
                const arr = new Uint8Array(bin.length);
                for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
                dt.items.add(new File([arr], f.name, { type: f.mime }));
            }
            target.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
            target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
            target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
            return files.length;
        }""",
        [selector, payload],
    )
    if not dispatched:
        return 0

    # 等待图片出现且 loading 遮罩结束（最多 25 秒），若弹出 Acknowledgment 协议则自动点 Agree
    deadline = time.time() + 25.0
    while time.time() < deadline:
        _dismiss_acknowledgment_modal(page)
        cur_cnt = page.locator('[data-content-generator-references="true"] img, [class*="reference-"] img').count()
        loading_cnt = page.locator('[data-content-generator-references="true"] [class*="loading-"]').count()
        if cur_cnt > before_cnt and loading_cnt == 0:
            break
        time.sleep(0.8)
    _dismiss_acknowledgment_modal(page)
    _human_pause(0.6, 1.0)
    return page.locator('[data-content-generator-references="true"] img, [class*="reference-"] img').count() - before_cnt


def _wait_for_composer_ready(page: Any, timeout_sec: float = 35.0) -> bool:
    """等待 Dreamina React SPA 从 AI Agent 骨架屏完全渲染为可交互的 AI Video/Image 创作栏（上传槽解除 disabled）。"""
    deadline = time.time() + max(5.0, float(timeout_sec))
    while time.time() < deadline:
        try:
            _dismiss_acknowledgment_modal(page)
            ready = page.evaluate(
                """() => {
                    const enabledUpload = document.querySelectorAll('[class*="reference-upload-"]:not([class*="disabled"]), [class*="frame-upload-"]:not([class*="disabled"])').length;
                    if (enabledUpload > 0) return true;
                    const fileInputs = document.querySelectorAll('input[type="file"]').length;
                    if (fileInputs > 0) return true;
                    return false;
                }"""
            )
            if ready:
                _human_pause(0.8, 1.2)
                return True
        except Exception:
            pass
        time.sleep(0.8)
    return False


def _upload_images_ui(page: Any, mode: str, images: list[str]) -> None:
    """根据模式静默上传 1 张首帧 / 2 张首尾帧 / 多张全能参考图（优先 DataTransfer Drop，兜底 input[type=file]）。"""
    if mode == "text2video" or not images:
        return
    valid_imgs = [str(Path(p).resolve()) for p in images if Path(p).exists()]
    if not valid_imgs:
        return

    # 拖图前确保上传槽已解除骨架屏 disabled 状态
    _wait_for_composer_ready(page, timeout_sec=30.0)

    # 1) 优先使用已真机验证的 DataTransfer 拖放上传（仅对单个最内层槽位派发一次，防冒泡重复）
    if mode == "first_frame":
        added = _drop_files_onto_element(page, '[class*="reference-upload-"]', [valid_imgs[0]])
        if added > 0:
            return
    elif mode == "first_last_frame":
        slots = page.locator('[class*="reference-upload-"], [class*="frame-upload-"]')
        if slots.count() >= 2:
            # 分别拖放到首帧槽和尾帧槽
            a1 = _drop_files_onto_element(page, '[data-index="0"] [class*="reference-upload-"]', [valid_imgs[0]])
            a2 = _drop_files_onto_element(page, '[data-index="1"] [class*="reference-upload-"]', [valid_imgs[1]])
            if a1 > 0 or a2 > 0:
                return
        added = _drop_files_onto_element(page, '[class*="reference-upload-"]', valid_imgs[:2])
        if added > 0:
            return
    else:  # omni_ref：一次批量拖入全部参考图
        added = _drop_files_onto_element(page, '[class*="reference-upload-"]', valid_imgs)
        if added > 0:
            return

    # 2) 兜底查找页面中的 input[type='file']
    file_inputs = page.locator("input[type='file']")
    count = file_inputs.count()
    if count == 0:
        raise RuntimeError("DOM_CHANGED: Dreamina 图片上传未生效（DataTransfer 与 input[type='file'] 均未命中）")

    if mode == "first_frame":
        file_inputs.first.set_input_files(valid_imgs[0])
        _human_pause(1.5, 2.5)
    elif mode == "first_last_frame" and count >= 2:
        file_inputs.nth(0).set_input_files(valid_imgs[0])
        _human_pause(1.0, 1.5)
        file_inputs.nth(1).set_input_files(valid_imgs[1])
        _human_pause(1.5, 2.5)
    else:
        file_inputs.first.set_input_files(valid_imgs)
        _human_pause(2.0, 3.0)


def _read_actual_cost_text(page: Any) -> str:
    """读取 Dreamina 底部工具栏实际扣费文本（如 '0/image'、'0/影像'、'7/image'）。"""
    try:
        ac_el = page.locator('[class*="actual-credits-"]').first
        if ac_el.count() > 0:
            txt = (ac_el.inner_text() or "").strip()
            if txt:
                return txt
    except Exception:
        pass
    try:
        return (
            page.evaluate(
                """() => {
                    const els = Array.from(document.querySelectorAll('div, span, button')).filter(el => {
                        const r = el.getBoundingClientRect();
                        return r.y >= 540 && r.width > 0 && r.height > 0 && r.height <= 120;
                    });
                    return els.map(e => (e.innerText || '').trim()).filter(Boolean).join(' ');
                }"""
            )
            or ""
        )
    except Exception:
        return ""


def _is_actual_cost_zero(cost_txt: str) -> bool:
    t = str(cost_txt or "").strip()
    if not t:
        return False
    return bool(re.match(r"^0(?:\s|/|$)", t)) or is_zero_cost_toolbar_text(t)


def _set_unlimited_switch_ui(page: Any, want_on: bool) -> bool | None:
    """检测并设置 Dreamina 页面上的 Unlimited / 無限使用 无限生成开关，返回当前是否已开启。"""
    try:
        # 先按 Escape 关闭可能遮挡底部工具栏的残留浮层弹窗
        try:
            page.keyboard.press("Escape")
            _human_pause(0.2, 0.35)
        except Exception:
            pass

        # 若有右滚箭头先尝试右滚露出 無限使用 开关
        for _ in range(2):
            scroll_r = page.locator('button:has-text("Scroll right"), button[aria-label*="Scroll right" i]').first
            if scroll_r.count() > 0 and scroll_r.is_visible(timeout=500):
                try:
                    scroll_r.click(timeout=1200, force=True)
                    _human_pause(0.25, 0.4)
                except Exception:
                    break
            else:
                break

        def _probe_unlimited_switch():
            return page.evaluate(
                """() => {
                    const labels = ['無限使用', '无限使用', 'unlimited'];
                    // 优先严格匹配真正的 ARIA switch / lv-switch 按钮，绝不先匹配外层 div[class*="switch"] 导致误判 aria-checked=false
                    const primary = Array.from(document.querySelectorAll('button[role="switch"], [role="switch"], .lv-switch, button[class*="lv-switch"]'));
                    const fallback = primary.length ? [] : Array.from(document.querySelectorAll('button[class*="switch"]'));
                    const allSwitches = primary.length ? primary : fallback;
                    const candidates = allSwitches.filter(el => {
                        const r = el.getBoundingClientRect();
                        return r.width >= 16 && r.width <= 120 && r.height >= 10 && r.height <= 60;
                    });
                    let target = null;
                    for (const sw of candidates) {
                        const aria = ((sw.getAttribute('aria-label') || '') + ' ' + (sw.getAttribute('title') || '')).toLowerCase();
                        if (labels.some(k => aria.includes(k.toLowerCase()))) {
                            target = sw;
                            break;
                        }
                        let p = sw.parentElement;
                        for (let depth = 0; depth < 3 && p; depth++, p = p.parentElement) {
                            const txt = (p.innerText || '').trim().toLowerCase();
                            if (txt && txt.length <= 60 && labels.some(k => txt.includes(k.toLowerCase()))) {
                                target = sw;
                                break;
                            }
                        }
                        if (target) break;
                    }
                    if (!target && candidates.length > 0) {
                        target = candidates[candidates.length - 1];
                    }
                    if (!target) return null;
                    // 若命中的是外层容器，下钻取内部真正的 role="switch" 或 checkbox
                    const innerSw = target.matches('[role="switch"]') ? target : (target.querySelector('[role="switch"], input[type="checkbox"]') || target);
                    innerSw.scrollIntoView({ block: 'nearest', inline: 'center' });
                    const r = innerSw.getBoundingClientRect();
                    const ariaChecked = String(innerSw.getAttribute('aria-checked') || '').toLowerCase() === 'true';
                    const cls = (String(innerSw.className || '') + ' ' + String(target.className || '')).toLowerCase();
                    const inputChecked = innerSw.tagName === 'INPUT' ? Boolean(innerSw.checked) : false;
                    const checked = ariaChecked || inputChecked || cls.includes('checked') || cls.includes('active');
                    return { checked, x: r.x + r.width / 2, y: r.y + r.height / 2 };
                }"""
            )

        # 等待底部工具栏与开关渲染完成（最多等 8 秒，避免页面刚加载完就判 sw=None）
        for _w in range(8):
            if _probe_unlimited_switch() is not None:
                break
            _human_pause(0.8, 1.1)

        # 如果目标是要开启无限模式，且费用栏已经明确是 0（0/image 或 0/影像）且开关未明确为 False，严禁盲点开关把它点关！
        if want_on:
            pre_info = _probe_unlimited_switch()
            pre_cost = _read_actual_cost_text(page)
            if _is_actual_cost_zero(pre_cost) and (pre_info is None or bool(pre_info.get("checked"))):
                return True

        # 单步点击后耐心轮询最多 4.0s（每 0.4s 核验开关状态与费用栏），杜绝网页慢半拍时误补第 2 下把刚开的开关点关！
        for _attempt in range(2):
            info = _probe_unlimited_switch()
            if not info:
                _human_pause(0.5, 0.7)
                continue
            cur_checked = bool(info.get("checked"))
            if cur_checked == bool(want_on):
                return cur_checked
            if want_on and _is_actual_cost_zero(_read_actual_cost_text(page)):
                return True
            try:
                page.mouse.click(float(info["x"]), float(info["y"]))
            except Exception:
                pass
            poll_end = time.time() + 4.0
            while time.time() < poll_end:
                time.sleep(0.4)
                if want_on and _is_actual_cost_zero(_read_actual_cost_text(page)):
                    return True
                after_info = _probe_unlimited_switch()
                if after_info is not None and bool(after_info.get("checked")) == bool(want_on):
                    return bool(after_info.get("checked"))

        final_info = _probe_unlimited_switch()
        if want_on and _is_actual_cost_zero(_read_actual_cost_text(page)):
            return True
        if final_info is not None:
            return bool(final_info.get("checked"))
    except Exception:
        pass
    return None


def _select_model_ui(page: Any, model: str) -> None:
    """优先切换模型（例如 Dreamina Seedance 2.5），必须在上传参考图之前执行，否则部分默认模型会禁用上传槽位或无法命中 2.5 无限权益。"""
    if not model:
        return
    try:
        m_box = page.locator('[role="combobox"][aria-label="Model"]').first
        if m_box.count() == 0:
            combos = page.locator('[role="combobox"]')
            if combos.count() >= 2:
                m_box = combos.nth(1)
            else:
                return
        cur_m = (m_box.inner_text() or "").strip()
        want_low = model.strip().lower()
        if cur_m.lower() == want_low:
            return
        m_box.click(timeout=3000)
        _human_pause(0.6, 1.0)
        clicked = page.evaluate(
            """(wantLow) => {
                const items = Array.from(document.querySelectorAll('[role="option"], .lv-select-option, .lv-select-popup li'));
                for (const el of items) {
                    const raw = (el.innerText || '').trim();
                    if (!raw) continue;
                    const firstLine = raw.split('\\n')[0].trim().toLowerCase();
                    if (firstLine === wantLow) {
                        el.click();
                        return firstLine;
                    }
                }
                for (const el of items) {
                    const raw = (el.innerText || '').trim();
                    if (!raw) continue;
                    const firstLine = raw.split('\\n')[0].trim().toLowerCase();
                    if (firstLine.includes(wantLow)) {
                        if (firstLine.includes('flash') && !wantLow.includes('flash')) continue;
                        if (firstLine.includes('draft') && !wantLow.includes('draft')) continue;
                        if (firstLine.includes('mini') && !wantLow.includes('mini')) continue;
                        el.click();
                        return firstLine;
                    }
                }
                return null;
            }""",
            want_low,
        )
        if clicked:
            _human_pause(0.8, 1.3)
        else:
            page.keyboard.press("Escape")
    except Exception:
        pass


def _apply_video_params_ui(
    page: Any,
    model: str,
    aspect: str,
    duration: int,
    resolution: str,
    unlimited: bool = True,
) -> None:
    """精准设置 Dreamina 底部工具栏：比例/分辨率、时长(4s-30s)与 Unlimited 无限开关。"""
    # 1) 比例 & 分辨率（合并在同一个 "16:9 720P" 按钮弹窗里）
    if aspect or resolution:
        try:
            _dismiss_acknowledgment_modal(page)
            ar_btn = page.locator("button:has-text('720P'), button:has-text('1080P'), button:has-text('480P'), button:has-text('16:9'), button:has-text('9:16')").first
            if ar_btn.is_visible(timeout=2000):
                cur_ar = (ar_btn.inner_text() or "").upper()
                want_res = str(resolution or "720p").upper()
                if (aspect and aspect not in cur_ar) or (want_res and want_res not in cur_ar):
                    ar_btn.click(timeout=2500)
                    _human_pause(0.4, 0.7)
                    pop = page.locator(".lv-popover-content").last
                    if aspect:
                        try:
                            opt_ar = pop.get_by_text(aspect, exact=True).first
                            if opt_ar.count() > 0 and opt_ar.is_visible(timeout=1200):
                                opt_ar.click(timeout=2000)
                                _human_pause(0.25, 0.45)
                            else:
                                _try_click_by_texts(page, [aspect], timeout_ms=1500)
                        except Exception:
                            _try_click_by_texts(page, [aspect], timeout_ms=1500)
                    if want_res:
                        try:
                            opt_res = pop.get_by_text(want_res, exact=False).first
                            if opt_res.count() > 0 and opt_res.is_visible(timeout=1200):
                                opt_res.click(timeout=2000)
                                _human_pause(0.25, 0.45)
                            else:
                                _try_click_by_texts(page, [want_res, want_res.lower()], timeout_ms=1500)
                        except Exception:
                            _try_click_by_texts(page, [want_res, want_res.lower()], timeout_ms=1500)
                    # 再点一次按钮本身收起弹窗，严禁按 Escape（Escape 会把整个输入栏折叠）
                    ar_btn.click(timeout=1500)
                    _human_pause(0.3, 0.5)
        except Exception:
            pass

    # 2) 时长（4s ~ 30s，点 "5s" 按钮后弹窗支持点击刻度或输入秒数）
    if duration:
        try:
            dur_btn = page.locator("button").filter(has_text=re.compile(r"^\d{1,2}s$")).first
            if dur_btn.is_visible(timeout=2000):
                if (dur_btn.inner_text() or "").strip().lower() != f"{duration}s":
                    dur_btn.click(timeout=2500)
                    _human_pause(0.4, 0.7)
                    pop = page.locator(".lv-popover-content").last
                    num_input = pop.locator("input").first
                    if num_input.is_visible(timeout=1200):
                        num_input.fill(str(duration))
                        page.keyboard.press("Enter")
                    else:
                        _try_click_by_texts(page, [f"{duration}s", str(duration)], timeout_ms=1500)
                    dur_btn.click(timeout=1500)
                    _human_pause(0.3, 0.5)
        except Exception:
            pass

    # 4) Unlimited 无限使用开关
    _set_unlimited_switch_ui(page, want_on=bool(unlimited))


def _sanitize_prompt_for_dreamina(prompt: str, max_chars: int = 3000) -> str:
    """Dreamina 输入框对超长提示词存在字数限制，超过 max_chars 时优先保留核心分镜与声音描述并安全截断。"""
    s = str(prompt or "").strip()
    if len(s) <= max_chars:
        return s
    # 若为 H3 六段式结构，优先保留 summary + detailed_description + overall_soundscape + non_diegetic_music
    parts = []
    for sec in ("summary:", "detailed_description:", "overall_soundscape:", "non_diegetic_music:"):
        m = re.search(rf"(?ms)^{re.escape(sec)}.*?(?=^[a-z_]+:\s*$|\Z)", s)
        if m:
            parts.append(m.group(0).strip())
    compact = "\n\n".join(parts).strip() if parts else s
    if len(compact) <= max_chars:
        return compact
    return compact[: max_chars - 3].rstrip() + "..."


def _fill_prompt_and_submit(page: Any, prompt: str, tracker: NetworkTracker) -> None:
    prompt = _sanitize_prompt_for_dreamina(prompt, max_chars=3000)
    selectors = [
        "div.tiptap.ProseMirror[contenteditable='true']",
        "div.ProseMirror[contenteditable='true']",
        "[role='textbox'][contenteditable='true']",
        "textarea[placeholder*='Describe' i]",
        "textarea",
    ]
    probe_head = re.sub(r"\s+", " ", prompt).strip()[:18].lower()
    filled = False
    for sel in selectors:
        try:
            locs = page.locator(sel)
            cnt = locs.count()
            for idx in range(cnt):
                loc = locs.nth(idx)
                if loc.is_visible(timeout=1500):
                    box = loc.bounding_box()
                    if box:
                        page.mouse.click(box["x"] + min(60, box["width"] / 2), box["y"] + min(20, box["height"] / 2))
                    else:
                        loc.click(timeout=2500, force=True)
                    _human_pause(0.25, 0.45)
                    page.keyboard.press("Control+A")
                    page.keyboard.press("Backspace")
                    _human_pause(0.15, 0.25)
                    if sel.startswith("textarea"):
                        loc.fill(prompt)
                    else:
                        page.keyboard.insert_text(prompt)
                    _human_pause(0.35, 0.55)
                    cur_txt = (loc.inner_text() if not sel.startswith("textarea") else loc.input_value()) or ""
                    cur_norm = re.sub(r"\s+", " ", cur_txt).strip().lower()
                    if probe_head and probe_head in cur_norm:
                        filled = True
                        break
                    # 兜底：若 keyboard.insert_text 未触发 Tiptap 更新，直接通过 focus + execCommand 写入
                    if not sel.startswith("textarea"):
                        loc.evaluate(
                            """(el, txt) => {
                                el.focus();
                                document.execCommand('selectAll', false, null);
                                document.execCommand('insertText', false, txt);
                            }""",
                            prompt,
                        )
                        _human_pause(0.35, 0.55)
                        cur_norm2 = re.sub(r"\s+", " ", (loc.inner_text() or "")).strip().lower()
                        if probe_head and probe_head in cur_norm2:
                            filled = True
                            break
            if filled:
                break
        except Exception:
            continue
    if not filled:
        raise RuntimeError("DOM_CHANGED: 未在 Dreamina 页面成功写入提示词 (ProseMirror / textarea)")

    _human_pause(0.8, 1.2)
    tracker.mark_submitted()

    submit_selectors = [
        "button[class*='submit-button-']:not([class*='collapsed-'])",
        "button[class*='submit-button-']",
        "button.lv-btn-primary.lv-btn-shape-circle",
        "button.lv-btn-primary[aria-label*='Generate' i]",
    ]
    clicked = False
    if _self_heal_click is not None:
        heal_res = _self_heal_click(
            page,
            "dreamina",
            "submit_generate",
            submit_selectors,
            semantic_spec={
                "texts": ["generate", "生成", "create", "submit"],
                "aria_keywords": ["generate", "submit", "send", "生成"],
                "roles": ["button"],
                "region": "bottom",
                "min_score": 38,
            },
            prefer_last=True,
            timeout_ms=3000,
        )
        clicked = bool(heal_res and heal_res.get("ok"))
    else:
        for sel in submit_selectors:
            try:
                btn = page.locator(sel).last
                if btn.count() > 0 and btn.is_visible(timeout=2500) and btn.is_enabled(timeout=2500):
                    btn.click(timeout=3000)
                    clicked = True
                    break
            except Exception:
                continue
    if not clicked:
        raise RuntimeError("DOM_CHANGED: 未找到可点击的 Generate 生成按钮")
    _human_pause(1.2, 1.8)
    if _dismiss_acknowledgment_modal(page):
        # 若点完 Generate 后才弹出 Agree，点掉 Agree 后补点一次提交确保任务真正发出
        for sel in submit_selectors:
            try:
                btn = page.locator(sel).last
                if btn.count() > 0 and btn.is_visible(timeout=1500) and btn.is_enabled(timeout=1500):
                    btn.click(timeout=2500)
                    break
            except Exception:
                continue

    def _wait_submit_ack(max_sec: float = 5.5) -> None:
        """等待提交接口回包（最多 max_sec 秒），捕捉延迟返回的 CLOUD_CONCURRENCY_BUSY 或 DOM 提示。"""
        end_t = time.time() + max_sec
        while time.time() < end_t:
            if tracker.last_error_code or tracker.task_id:
                break
            try:
                body_snip = (page.inner_text("body") or "")[:2500].lower()
                if any(k in body_snip for k in ("up to 1 generation at a time", "1 generation at a time")):
                    tracker.last_error_code = "CLOUD_CONCURRENCY_BUSY"
                    tracker.last_error_msg = "You can run up to 1 generation at a time with unlimited generations"
                    break
            except Exception:
                pass
            time.sleep(0.5)

    # 若 Dreamina 云端 Unlimited 单并发槽位仍被上一单占用，原地自动礼貌等待并重试提交（无需重连浏览器/重传参考图，最多等 4 分钟）
    _wait_submit_ack(5.5)
    for retry_idx in range(1, 17):
        if tracker.last_error_code != "CLOUD_CONCURRENCY_BUSY":
            break
        emit_stage(46, "排队中", f"即梦云端上一单仍在渲染，原地等待空位自动重试 ({retry_idx}/16)...")
        time.sleep(15.0)
        tracker.last_error_code = ""
        tracker.last_error_msg = ""
        for sel in submit_selectors:
            try:
                btn = page.locator(sel).last
                if btn.count() > 0 and btn.is_visible(timeout=2000) and btn.is_enabled(timeout=2000):
                    btn.click(timeout=3000)
                    break
            except Exception:
                continue
        _wait_submit_ack(5.5)
    if tracker.last_error_code == "CLOUD_CONCURRENCY_BUSY":
        tracker.last_error_code = "RATE_LIMITED"
        tracker.last_error_msg = "即梦云端无限模式单并发槽位持续占用（上一单仍在渲染），已转冷却稍后重试"


def _apply_image_params_and_verify_zero_cost(
    page: Any,
    model: str = "Seedream 5.5",
    aspect: str = "9:16",
    resolution: str = "2K",
    count: int = 1,
    opaque: bool = True,
    require_zero_cost: bool = False,
    unlimited: bool = False,
) -> None:
    """设置 AI 影像页参数（Seedream 5.5 · 9:16 · 2K · 1张影像 · 不透明），仅在显式要求时校验无限/0积分。"""
    # 1) 模型：Seedream 5.5
    if model:
        _select_model_ui(page, model)

    # 2) 比例与分辨率：9:16 · 2K（兼容默认 "Auto ratio 1.5K"）
    if aspect or resolution:
        try:
            ar_btn = page.locator(
                "button:has-text('Auto ratio'), button:has-text('1.5K'), button:has-text('2K'), button:has-text('4K'), button:has-text('1K'), button:has-text('9:16'), button:has-text('16:9')"
            ).first
            if ar_btn.count() > 0 and ar_btn.is_visible(timeout=2000):
                cur_ar = (ar_btn.inner_text() or "").upper()
                want_res = str(resolution or "2K").upper()
                if (aspect and aspect not in cur_ar) or (want_res and want_res not in cur_ar):
                    ar_btn.click(timeout=2500)
                    _human_pause(0.4, 0.7)
                    if aspect:
                        _try_click_by_texts(page, [aspect], timeout_ms=1500)
                    if want_res:
                        _try_click_by_texts(page, [want_res, want_res.lower()], timeout_ms=1500)
                    ar_btn.click(timeout=1500)
                    _human_pause(0.3, 0.5)
        except Exception:
            pass

    # 3) 生成张数：1 張影像 / 1 image（正则精准匹配 "4 images" / "1 張影像"，绝不误匹配 "AI Image"）
    if count:
        try:
            cnt_btn = page.locator("button").filter(has_text=re.compile(r"^\d+\s*(images?|張影像|张图像|张图片)$", re.IGNORECASE)).first
            if cnt_btn.count() > 0 and cnt_btn.is_visible(timeout=1500):
                cur_c = (cnt_btn.inner_text() or "").strip()
                if not re.match(rf"^{int(count)}\b", cur_c):
                    btn_box = cnt_btn.bounding_box()
                    cnt_btn.click(timeout=2000)
                    _human_pause(0.5, 0.8)
                    if btn_box:
                        pt = page.evaluate(
                            """([want, bx, by]) => {
                                const els = Array.from(document.querySelectorAll('button, div, span, li'));
                                for (const el of els) {
                                    if (el.children.length > 1) continue;
                                    const t = (el.innerText || '').trim();
                                    if (t !== want) continue;
                                    const r = el.getBoundingClientRect();
                                    if (r.width > 8 && r.height > 8 && r.y >= by - 260 && r.y <= by && Math.abs(r.x - bx) <= 280) {
                                        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
                                    }
                                }
                                return null;
                            }""",
                            [str(int(count)), btn_box["x"], btn_box["y"]],
                        )
                        if pt:
                            page.mouse.click(pt["x"], pt["y"])
                            _human_pause(0.5, 0.8)
        except Exception:
            pass

    # 4) 先右滚露出背景按钮，在 bg_btn 正上方弹窗内精准点击 Opaque / 不透明
    if opaque:
        try:
            scroll_r = page.locator('button:has-text("Scroll right"), button[aria-label*="Scroll right" i]').first
            if scroll_r.count() > 0 and scroll_r.is_visible(timeout=800):
                scroll_r.click(timeout=1200)
                _human_pause(0.3, 0.5)
            bg_btn = page.locator("button").filter(has_text=re.compile(r"^(Auto|Opaque|Transparent|不透明|透明|自動|自动)$", re.IGNORECASE)).first
            if bg_btn.count() > 0 and bg_btn.is_visible(timeout=1500):
                txt_bg = (bg_btn.inner_text() or "").strip()
                if "不透明" not in txt_bg and "opaque" not in txt_bg.lower():
                    b_box = bg_btn.bounding_box()
                    bg_btn.click(timeout=1500)
                    _human_pause(0.5, 0.8)
                    if b_box:
                        pt2 = page.evaluate(
                            """([bx, by]) => {
                                const els = Array.from(document.querySelectorAll('button, div, span, li'));
                                for (const el of els) {
                                    const t = (el.innerText || '').trim().toLowerCase();
                                    if (!t || t.length > 30) continue;
                                    if (t === 'opaque' || t === '不透明' || t === 'solid') {
                                        const r = el.getBoundingClientRect();
                                        if (r.width > 8 && r.height > 8 && r.y >= by - 280 && r.y <= by && Math.abs(r.x - bx) <= 300) {
                                            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
                                        }
                                    }
                                }
                                return null;
                            }""",
                            [b_box["x"], b_box["y"]],
                        )
                        if pt2:
                            page.mouse.click(pt2["x"], pt2["y"])
                            _human_pause(0.5, 0.8)
        except Exception:
            pass

    # 5) 按配置同步 無限使用 / Unlimited 开关（活动结束后默认关闭，按正常点数消耗）
    want_unlim = bool(unlimited or require_zero_cost)
    sw_state = _set_unlimited_switch_ui(page, want_on=want_unlim)
    _human_pause(0.6, 1.0)

    # 6) 硬性 0 扣费红线校验：优先直读 span[class*="actual-credits-"]，必须以 "0" 开头且 Unlimited=true！
    if require_zero_cost:
        actual_cost_txt = ""
        try:
            ac_el = page.locator('[class*="actual-credits-"]').first
            if ac_el.count() > 0:
                actual_cost_txt = (ac_el.inner_text() or "").strip()
        except Exception:
            pass
        toolbar_txt = actual_cost_txt
        if not toolbar_txt:
            try:
                toolbar_txt = page.evaluate("""() => {
                    const els = Array.from(document.querySelectorAll('div, span, button')).filter(el => {
                        const r = el.getBoundingClientRect();
                        return r.y >= 540 && r.width > 0 && r.height > 0 && r.height <= 120;
                    });
                    return els.map(e => (e.innerText || '').trim()).filter(Boolean).join(' ');
                }""") or ""
            except Exception:
                toolbar_txt = ""

        zero_ok = bool(re.match(r"^0(?:\s|/|$)", actual_cost_txt)) or is_zero_cost_toolbar_text(toolbar_txt)
        # 若底部费用已明确显示 0（0/image 或 0/影像 或 ✦ 0），即使 DOM 开关控件未返回 True 也确认免费；只要非 0 一律硬熔断！
        if not zero_ok or sw_state is False:
            raise RuntimeError(
                f"ZERO_COST_GUARD_BLOCKED: 未确认「无限使用=开启」且「0/影像 免费状态」（sw={sw_state}, cost={actual_cost_txt or toolbar_txt[:40]}），已硬熔断停止生成以防扣除积分！"
            )


def _download_binary_with_context(context: Any, media_url: str, output_path: Path, min_bytes: int = 15_000) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = output_path.with_suffix(output_path.suffix + ".part")
    try:
        resp = context.request.get(media_url, timeout=120_000)
        if resp.ok:
            body = resp.body()
            if body and len(body) > 500 * 1024 * 1024:
                raise RuntimeError("下载文件超过 500MB 上限，已拒绝")
            if body and len(body) >= min_bytes:
                tmp_path.write_bytes(body)
                os.replace(tmp_path, output_path)
                return
    except Exception:
        pass
    req = urllib.request.Request(
        media_url,
        headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"},
    )
    with urllib.request.urlopen(req, timeout=120) as r:
        data = r.read(500 * 1024 * 1024 + 1)
    if data and len(data) > 500 * 1024 * 1024:
        raise RuntimeError("下载文件超过 500MB 上限，已拒绝")
    if not data or len(data) < min_bytes:
        raise RuntimeError("下载到的图片文件过小或为空")
    tmp_path.write_bytes(data)
    os.replace(tmp_path, output_path)


def _download_video_with_context(context: Any, video_url: str, output_path: Path) -> None:
    output_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = output_path.with_suffix(output_path.suffix + ".part")
    try:
        resp = context.request.get(video_url, timeout=120_000)
        if resp.ok:
            body = resp.body()
            if body and len(body) > 500 * 1024 * 1024:
                raise RuntimeError("下载文件超过 500MB 上限，已拒绝")
            if body and len(body) > 50_000 and body[4:8] == b"ftyp":
                tmp_path.write_bytes(body)
                os.replace(tmp_path, output_path)
                return
    except Exception:
        pass

    # 兜底用 urllib 直下
    req = urllib.request.Request(
        video_url,
        headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"},
    )
    with urllib.request.urlopen(req, timeout=120) as r:
        data = r.read(500 * 1024 * 1024 + 1)
    if data and len(data) > 500 * 1024 * 1024:
        raise RuntimeError("下载文件超过 500MB 上限，已拒绝")
    if not data or len(data) < 50_000 or data[4:8] != b"ftyp":
        raise RuntimeError("下载到的视频文件过小或为空")
    tmp_path.write_bytes(data)
    os.replace(tmp_path, output_path)


def _copy_file_safe(src: Path, dst: Path) -> None:
    if not src.exists() or not src.is_file():
        return
    dst.parent.mkdir(parents=True, exist_ok=True)
    try:
        shutil.copy2(src, dst)
        return
    except Exception:
        pass
    # Windows 下某些 SQLite 文件可能被 Chrome 以共享读打开，降级二进制流拷贝
    try:
        with open(src, "rb") as rf, open(dst, "wb") as wf:
            shutil.copyfileobj(rf, wf, length=1024 * 1024)
    except Exception:
        pass


def _copy_dir_safe(src: Path, dst: Path) -> None:
    if not src.exists() or not src.is_dir():
        return
    for root, _dirs, files in os.walk(src):
        rel = Path(root).relative_to(src)
        for fn in files:
            if fn.upper() in ("LOCK", "LOCKFILE"):
                continue
            _copy_file_safe(Path(root) / fn, dst / rel / fn)


def _prepare_shadow_user_data_dir(browser_type: str, src_user_data_dir: str, profile_dir: str) -> str:
    """
    当主浏览器正在运行锁住原 User Data 时，将目标分身的核心登录态（Local State + Cookies + Storage）
    安全同步到独立影子目录，实现无需关闭用户 Chrome 即可后台静默启动同一登录态。
    """
    bt = re.sub(r"[^a-z0-9_-]+", "_", str(browser_type or "chrome").lower())
    pd_safe = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(profile_dir or "Default"))
    shadow_root = WORKFLOW_ROOT / ".runtime" / "dreamina_shadow" / f"{bt}_{pd_safe}"
    shadow_root.mkdir(parents=True, exist_ok=True)

    src_root = Path(src_user_data_dir)
    if not src_root.exists():
        return str(shadow_root)

    # 1) 复制 Local State（含 Chrome os_crypt 密钥，确保原生解密 Cookies）
    _copy_file_safe(src_root / "Local State", shadow_root / "Local State")

    # 2) 复制目标分身目录的核心登录态文件
    src_prof = src_root / profile_dir
    dst_prof = shadow_root / profile_dir
    if src_prof.exists():
        dst_prof.mkdir(parents=True, exist_ok=True)
        for rel_file in (
            Path("Preferences"),
            Path("Secure Preferences"),
            Path("Network") / "Cookies",
            Path("Network") / "Cookies-journal",
            Path("Cookies"),
            Path("Cookies-journal"),
            Path("Web Data"),
        ):
            _copy_file_safe(src_prof / rel_file, dst_prof / rel_file)
        for rel_dir in ("Local Storage", "Session Storage", "IndexedDB"):
            _copy_dir_safe(src_prof / rel_dir, dst_prof / rel_dir)

    return str(shadow_root)


def _launch_persistent_context(
    p: Any,
    browser_type: str,
    browser_exe: str,
    user_data_dir: str,
    profile_dir: str,
    headless: bool = False,
):
    bt = str(browser_type or "chrome").strip().lower()
    exe = resolve_browser_executable(bt, browser_exe)
    ud = str(user_data_dir or "").strip()
    pd = str(profile_dir or "Default").strip()

    if bt == "firefox":
        ff_profile = ud
        if pd and Path(ud, pd).exists():
            ff_profile = str(Path(ud, pd))
        elif pd and Path(pd).exists():
            ff_profile = pd
        kwargs: dict[str, Any] = {"headless": headless, "viewport": {"width": 1360, "height": 900}}
        if exe:
            kwargs["executable_path"] = exe
        return p.firefox.launch_persistent_context(ff_profile or tempfile.mkdtemp(prefix="drm_ff_"), **kwargs)

    args = [
        "--disable-blink-features=AutomationControlled",
        "--no-first-run",
        "--no-default-browser-check",
        "--mute-audio",
    ]
    if pd:
        args.append(f"--profile-directory={pd}")
    if not headless:
        # 临时调试可视化：弹出到主屏可见区域便于观察页面操作与报错
        args.append("--window-position=80,60")
        args.append("--window-size=1440,920")

    kwargs = {
        "headless": headless,
        "args": args,
        "viewport": {"width": 1680, "height": 960},
        "ignore_default_args": ["--enable-automation"],
    }
    if exe:
        kwargs["executable_path"] = exe

    target_ud = ud or str(WORKFLOW_ROOT / ".runtime" / "dreamina_profiles" / re.sub(r"[^a-zA-Z0-9_-]+", "_", pd))
    Path(target_ud).mkdir(parents=True, exist_ok=True)
    try:
        return p.chromium.launch_persistent_context(target_ud, **kwargs)
    except Exception as first_err:
        # 若原 User Data 正被用户主浏览器占用（在现有会话中打开 / lock），自动切换影子分身启动
        if ud and Path(ud).exists():
            shadow_ud = _prepare_shadow_user_data_dir(bt, ud, pd)
            return p.chromium.launch_persistent_context(shadow_ud, **kwargs)
        raise first_err


def run_dreamina_action(args: argparse.Namespace) -> dict[str, Any]:
    from playwright.sync_api import sync_playwright

    start_ts = time.time()
    # 第一道硬熔断：仅在显式开启 --require-zero-cost 防扣费时检查免费期，默认关闭以便正常花点数生成
    if args.action == "generate-image" and args.require_zero_cost:
        active_free, days_left = is_free_image_window_active(args.free_expire_date)
        if not active_free:
            return {
                "ok": False,
                "error_code": "FREE_WINDOW_EXPIRED",
                "error": f"Dreamina 13天免费无限生图权益已于 {args.free_expire_date} 到期，已自动熔断停止生成，绝不消耗积分",
                "days_left": 0,
            }

    mode = resolve_generation_mode(args.mode, args.images)
    aspect = normalize_aspect_ratio(args.aspect)
    duration = normalize_duration(args.duration, args.model)
    model = normalize_model_name(args.model)
    resolution = str(args.resolution or "720p").strip()

    tracker = NetworkTracker()
    with sync_playwright() as p:
        context = _launch_persistent_context(
            p,
            browser_type=args.browser,
            browser_exe=args.browser_exe or "",
            user_data_dir=args.user_data_dir or "",
            profile_dir=args.profile_dir or "Default",
            headless=bool(args.headless),
        )
        try:
            context.add_init_script(STEALTH_INIT_SCRIPT)
            page = context.pages[0] if context.pages else context.new_page()
            page.on("response", tracker.on_response)

            target_url = DREAMINA_IMAGE_URL if args.action == "generate-image" else DREAMINA_VIDEO_URL
            page.goto(target_url, wait_until="domcontentloaded", timeout=45_000)
            _human_pause(2.5, 3.5)
            if args.action in ("run", "generate-image"):
                emit_stage(10, "加载页面", "正在等待 Dreamina 创作面板加载就绪...")
                _wait_for_composer_ready(page, timeout_sec=35.0)

            blocker = _check_page_blockers(page)
            if blocker:
                code, msg = blocker
                return {
                    "ok": False,
                    "error_code": code,
                    "error": msg,
                    "credits": tracker.credits,
                    "email": tracker.email,
                }

            if args.action == "check-credits":
                # 若尚未捕获到积分，顺手访问视频页触发一次资产查询
                if tracker.credits is None:
                    try:
                        page.goto(DREAMINA_VIDEO_URL, wait_until="domcontentloaded", timeout=35_000)
                        _human_pause(2.5, 3.8)
                    except Exception:
                        pass
                # 页面 DOM 兜底抓积分数字（兼容缓存/SSR 场景）
                if tracker.credits is None:
                    try:
                        dom_cred = page.evaluate(
                            """() => {
                                const cands = Array.from(document.querySelectorAll('button, a, div, span'))
                                  .filter(el => el.children.length <= 2)
                                  .map(el => (el.innerText || '').trim())
                                  .filter(t => t && t.length <= 32);
                                for (const t of cands) {
                                  const m = t.match(/^(?:credits?|积分)?\\s*([0-9][0-9,]{0,6})\\s*(?:credits?|积分)?$/i);
                                  if (m && /credit|积分/i.test(t)) {
                                    return parseInt(m[1].replace(/,/g, ''), 10);
                                  }
                                }
                                return null;
                            }"""
                        )
                        if isinstance(dom_cred, (int, float)):
                            tracker.credits = int(dom_cred)
                            tracker.logged_in = True
                    except Exception:
                        pass
                logged_in = tracker.logged_in
                if logged_in is None:
                    try:
                        sign_in_btn = page.locator("button:has-text('Sign in'), button:has-text('Log in')").first
                        logged_in = not sign_in_btn.is_visible(timeout=1500)
                    except Exception:
                        logged_in = True
                unlimited_detected = False
                try:
                    sw = page.locator('button[role="switch"][aria-label*="Unlimited" i], button[role="switch"][title*="Unlimited" i], button[role="switch"].lv-switch').first
                    unlimited_detected = sw.count() > 0
                except Exception:
                    pass
                return {
                    "ok": bool(logged_in),
                    "logged_in": bool(logged_in),
                    "credits": tracker.credits,
                    "plan_tier": tracker.plan_tier or "unknown",
                    "unlimited_available": bool(unlimited_detected),
                    "email": tracker.email,
                    "error_code": "" if logged_in else "AUTH_REQUIRED",
                    "error": "" if logged_in else "当前专用分身尚未登录 Dreamina",
                }

            if args.action == "inspect-dom":
                buttons = page.eval_on_selector_all(
                    "button", "els => els.slice(0, 40).map(e => (e.innerText || '').trim()).filter(Boolean)"
                )
                inputs = page.eval_on_selector_all(
                    "textarea, input[type='file']",
                    "els => els.map(e => ({tag: e.tagName, type: e.type || '', placeholder: e.placeholder || ''}))",
                )
                return {
                    "ok": True,
                    "url": page.url,
                    "credits": tracker.credits,
                    "buttons": buttons,
                    "inputs": inputs,
                }

            if args.action == "generate-image":
                if not args.output:
                    return {"ok": False, "error_code": "INVALID_ARGS", "error": "缺少 --output 图片输出路径"}
                existing_dom_img_fps: set[str] = set()
                try:
                    for src in page.eval_on_selector_all("img", "els => els.map(i => i.currentSrc || i.src || '').filter(Boolean)"):
                        fp = _video_url_fingerprint(str(src))
                        existing_dom_img_fps.add(fp)
                        tracker.baseline_img_fps.add(fp)
                except Exception:
                    pass

                img_model = args.model if (args.model and "seedream" in args.model.lower()) else "Seedream 5.5"
                img_res = args.resolution if str(args.resolution or "").upper() in ("1K", "2K", "4K") else "2K"
                mode_tag = "无限使用" if (args.unlimited or args.require_zero_cost) else "点数直跑"
                emit_stage(16, "上传图片", f"正在配置 {img_model} · {aspect} · {img_res} · {max(1, int(args.image_count or 1))}张 · 不透明 · {mode_tag}...")
                _dismiss_acknowledgment_modal(page)
                if args.images:
                    _upload_images_ui(page, "omni_ref", args.images)
                _apply_image_params_and_verify_zero_cost(
                    page,
                    model=img_model,
                    aspect=aspect,
                    resolution=img_res,
                    count=max(1, int(args.image_count or 1)),
                    opaque=True,
                    require_zero_cost=bool(args.require_zero_cost),
                    unlimited=bool(args.unlimited),
                )
                submit_msg = "0 积分免费核验通过，正在提交生成..." if args.require_zero_cost else f"参数配置完成（点数直跑），正在提交 {img_model} 生成..."
                emit_stage(42, "提交中", submit_msg)
                # 提交前刷新 DOM 与网络图片基线，避免刚上传的参考图被误抓为生成成图
                try:
                    for src in page.eval_on_selector_all("img", "els => els.map(i => i.currentSrc || i.src || '').filter(Boolean)"):
                        fp = _video_url_fingerprint(str(src))
                        existing_dom_img_fps.add(fp)
                        tracker.baseline_img_fps.add(fp)
                except Exception:
                    pass
                tracker.new_image_urls.clear()
                _fill_prompt_and_submit(page, args.prompt or "", tracker)
                emit_stage(55, "生成中", "正在等待 Seedream 5.5 出图...")

                # 若本次带了参考图：提交后等待 6 秒让任务卡片的参考图回显渲染完毕，将其全部吸收进基线黑名单，防止误抓参考图
                if args.images:
                    time.sleep(6.0)
                    try:
                        for src in page.eval_on_selector_all("img", "els => els.map(i => i.currentSrc || i.src || '').filter(Boolean)"):
                            fp = _video_url_fingerprint(str(src))
                            existing_dom_img_fps.add(fp)
                            tracker.baseline_img_fps.add(fp)
                    except Exception:
                        pass
                    for u in list(tracker.new_image_urls):
                        fp = _video_url_fingerprint(str(u))
                        existing_dom_img_fps.add(fp)
                        tracker.baseline_img_fps.add(fp)
                    tracker.new_image_urls.clear()

                def _is_same_as_ref_image(cand_path: Path, ref_paths: list[str]) -> bool:
                    if not ref_paths:
                        return False
                    try:
                        from PIL import Image, ImageChops
                        with Image.open(cand_path) as cim:
                            c_small = cim.convert("L").resize((64, 64))
                        for rp in ref_paths:
                            if not Path(rp).exists():
                                continue
                            with Image.open(rp) as rim:
                                r_small = rim.convert("L").resize((64, 64))
                            diff = ImageChops.difference(c_small, r_small)
                            hist = diff.histogram()
                            sq = sum(i * h for i, h in enumerate(hist)) / float(64 * 64)
                            if sq < 6.0:
                                return True
                    except Exception:
                        pass
                    return False

                base_timeout = int(args.timeout or 360)
                timeout_sec = max(360 if args.unlimited else 60, base_timeout)
                deadline = time.time() + timeout_sec
                found_img_url = ""
                out_path = Path(args.output)
                while time.time() < deadline:
                    _dismiss_acknowledgment_modal(page)
                    if tracker.last_error_code:
                        return {
                            "ok": False,
                            "error_code": tracker.last_error_code,
                            "error": tracker.last_error_msg or tracker.last_error_code,
                            "credits": tracker.credits,
                        }
                    blocker = _check_page_blockers(page)
                    if blocker:
                        code, msg = blocker
                        return {"ok": False, "error_code": code, "error": msg, "credits": tracker.credits}

                    cand_url = ""
                    if tracker.new_image_urls:
                        cand_url = tracker.new_image_urls.pop(-1)
                    else:
                        try:
                            cur_imgs = page.eval_on_selector_all(
                                "img",
                                "els => els.filter(i => (i.naturalWidth||0) >= 512).map(i => i.currentSrc || i.src || '').filter(Boolean)",
                            )
                            for src in cur_imgs:
                                s = str(src)
                                if not s.startswith("http") or any(b in s.lower() for b in ("capcutstatic.com", "/static/", "avatar")):
                                    continue
                                fp = _video_url_fingerprint(s)
                                if fp not in existing_dom_img_fps and fp not in tracker.baseline_img_fps:
                                    cand_url = s
                                    break
                        except Exception:
                            pass

                    if cand_url:
                        cand_fp = _video_url_fingerprint(cand_url)
                        if args.images:
                            # 像素级校验：确认抓到的不是上传的参考图本身
                            try:
                                _download_binary_with_context(context, cand_url, out_path, min_bytes=15_000)
                                if _is_same_as_ref_image(out_path, args.images):
                                    existing_dom_img_fps.add(cand_fp)
                                    tracker.baseline_img_fps.add(cand_fp)
                                    time.sleep(2.5)
                                    continue
                                found_img_url = cand_url
                                break
                            except Exception:
                                existing_dom_img_fps.add(cand_fp)
                                tracker.baseline_img_fps.add(cand_fp)
                        else:
                            found_img_url = cand_url
                            break
                    time.sleep(2.5)

                if not found_img_url:
                    return {
                        "ok": False,
                        "error_code": "TIMEOUT",
                        "error": f"等待 Dreamina Seedream 5.5 出图超时 ({timeout_sec}s)",
                        "credits": tracker.credits,
                    }

                emit_stage(94, "下载中", "高清图片已生成，正在静默下载...")
                if not args.images or not out_path.exists():
                    _download_binary_with_context(context, found_img_url, out_path, min_bytes=15_000)
                return {
                    "ok": True,
                    "output": str(out_path),
                    "mode": "image",
                    "model": img_model,
                    "credits": tracker.credits,
                    "zero_cost_verified": True,
                    "elapsed_sec": int(round(time.time() - start_ts)),
                }

            # === action == "run" (视频生成) ===
            if not args.output:
                return {"ok": False, "error_code": "INVALID_ARGS", "error": "缺少 --output 输出路径"}

            # 记录页面已有 video src 的稳定指纹作为基线（防止演示视频换签名被误抓）
            existing_dom_fps: set[str] = set()
            try:
                for src in page.eval_on_selector_all("video", "els => els.map(v => v.currentSrc || v.src || '').filter(Boolean)"):
                    fp = _video_url_fingerprint(str(src))
                    existing_dom_fps.add(fp)
                    tracker.baseline_fps.add(fp)
            except Exception:
                pass

            emit_stage(14, "上传图片", "正在切换模型 Dreamina Seedance 2.5...")
            _dismiss_acknowledgment_modal(page)
            _select_model_ui(page, model)
            _select_generation_mode_ui(page, mode)
            emit_stage(26, "上传图片", f"正在上传 {len(args.images or [])} 张参考图...")
            _upload_images_ui(page, mode, args.images or [])
            emit_stage(36, "提交中", f"正在设置 {aspect} · {resolution.upper()} · {duration}s · Unlimited...")
            _apply_video_params_ui(page, model, aspect, duration, resolution, unlimited=bool(args.unlimited))
            credits_before = tracker.credits if tracker.credits is not None else _read_dom_credits(page)
            toolbar_cost_num = _read_toolbar_credit_cost(page)
            emit_stage(44, "提交中", "正在写入提示词并提交 Seedance 生成任务...")
            _fill_prompt_and_submit(page, args.prompt or "", tracker)
            emit_stage(50, "生成中", "任务已提交至 Dreamina 云端，等待渲染成片...")

            timeout_sec = max(60, int(args.timeout or 1200))
            # 无限模式高峰队列可能排队 20~60 分钟：只要官网明确显示「排队中/渲染中」，不断链死等（最高兜底 90 分钟）
            max_active_wait_sec = 5400 if args.unlimited else max(timeout_sec, 1800)
            deadline = time.time() + timeout_sec
            hard_deadline = time.time() + max_active_wait_sec
            found_url = ""
            last_sync_emit = 0.0
            last_web_state = ""

            while time.time() < hard_deadline:
                _dismiss_acknowledgment_modal(page)
                if tracker.last_error_code:
                    time.sleep(6.0)
                    return {
                        "ok": False,
                        "error_code": tracker.last_error_code,
                        "error": tracker.last_error_msg or tracker.last_error_code,
                        "credits": tracker.credits,
                    }
                blocker = _check_page_blockers(page)
                if blocker:
                    code, msg = blocker
                    return {"ok": False, "error_code": code, "error": msg, "credits": tracker.credits}

                if tracker.new_video_urls:
                    found_url = tracker.new_video_urls[-1]
                    break

                # DOM 兜底扫描新出现的 <video>
                try:
                    cur_vids = page.eval_on_selector_all(
                        "video", "els => els.map(v => v.currentSrc || v.src || '').filter(Boolean)"
                    )
                    for src in cur_vids:
                        s = str(src)
                        if not _is_valid_generated_video_url(s):
                            continue
                        fp = _video_url_fingerprint(s)
                        if fp not in existing_dom_fps and fp not in tracker.baseline_fps:
                            found_url = s
                            break
                    if found_url:
                        break
                except Exception:
                    pass

                # 实时同步官网排队/渲染状态到工作台，且只要官网明确在排队/渲染中就不断链
                now_ts = time.time()
                web_st = _inspect_web_generation_state(page)
                elapsed_s = max(1, int(now_ts - start_ts))
                em, es = divmod(elapsed_s, 60)
                time_txt = f"{em}分{es:02d}秒" if em > 0 else f"{es}秒"
                if web_st.get("isQueuing"):
                    if last_web_state != "queuing" or (now_ts - last_sync_emit) >= 6.0:
                        emit_stage(48, "排队中", f"Dreamina 官网排队中 ({time_txt} · 高峰队列不断链)")
                        last_web_state = "queuing"
                        last_sync_emit = now_ts
                    # 官网明确在排队，顺延软超时防止断链
                    deadline = max(deadline, now_ts + 300)
                elif web_st.get("isActive"):
                    web_pct = web_st.get("pct")
                    show_pct = max(52, min(94, int(web_pct))) if isinstance(web_pct, int) else min(94, 52 + min(40, elapsed_s // 12))
                    if last_web_state != "rendering" or (now_ts - last_sync_emit) >= 6.0:
                        pct_hint = f" · {web_pct}%" if isinstance(web_pct, int) else ""
                        emit_stage(show_pct, "生成中", f"Dreamina 云端渲染中 ({time_txt}{pct_hint})")
                        last_web_state = "rendering"
                        last_sync_emit = now_ts
                    deadline = max(deadline, now_ts + 300)
                elif now_ts >= deadline:
                    break

                time.sleep(3.0)

            if not found_url:
                waited_s = max(1, int(time.time() - start_ts))
                return {
                    "ok": False,
                    "error_code": "TIMEOUT",
                    "error": f"等待 Dreamina 生成成片超时 ({waited_s}s)",
                    "credits": tracker.credits,
                    "task_id": tracker.task_id,
                }

            emit_stage(96, "下载中", "成片已生成，正在静默下载高清无水印 MP4...")
            out_path = Path(args.output)
            _download_video_with_context(context, found_url, out_path)

            # 跑完后优先用官网接口实时捕获的 tracker.credits，其次读取顶栏/侧栏 DOM（绝不用 0 误覆盖正余额）
            dom_after = _read_dom_credits(page)
            if tracker.credits is not None and (tracker.credits > 0 or dom_after is None):
                credits_after = tracker.credits
                if dom_after is not None and dom_after > 0:
                    credits_after = dom_after
            else:
                credits_after = dom_after if dom_after is not None else tracker.credits
            if args.unlimited and credits_before and credits_before > 0 and credits_after == 0:
                credits_after = credits_before
            if credits_after is not None:
                tracker.credits = credits_after

            credits_spent = 0
            if (
                credits_before is not None
                and credits_after is not None
                and credits_before >= credits_after
            ):
                credits_spent = int(credits_before - credits_after)
            elif not args.unlimited and toolbar_cost_num is not None and toolbar_cost_num > 0:
                credits_spent = int(toolbar_cost_num)

            return {
                "ok": True,
                "output": str(out_path),
                "mode": mode,
                "model": model,
                "credits": credits_after,
                "credits_before": credits_before,
                "credits_spent": credits_spent,
                "unlimited_used": credits_spent == 0,
                "task_id": tracker.task_id,
                "elapsed_sec": int(round(time.time() - start_ts)),
            }
        finally:
            try:
                context.close()
            except Exception:
                pass


def build_arg_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(description="Dreamina (Seedance) 网页自动跑引擎")
    ap.add_argument("--action", default="run", choices=["run", "generate-image", "check-credits", "inspect-dom"])
    ap.add_argument("--prompt", default="", help="视频或图片生成提示词")
    ap.add_argument("--output", default="", help="输出文件绝对路径")
    ap.add_argument("--mode", default="auto", help="auto | text2video | first_frame | first_last_frame | omni_ref")
    ap.add_argument("--model", default="Dreamina Seedance 2.5", help="模型名称")
    ap.add_argument("--aspect", default="9:16", help="画面比例")
    ap.add_argument("--duration", type=int, default=15, help="视频时长（4~30秒）")
    ap.add_argument("--resolution", default="480p", help="分辨率（视频 480p/720p/1080p，图片 2K/4K）")
    ap.add_argument("--image-count", type=int, default=1, help="生图张数（默认 1）")
    ap.add_argument("--free-expire-date", default=DEFAULT_FREE_IMAGE_EXPIRE_DATE, help="免费无限生图到期熔断日 YYYY-MM-DD")
    ap.add_argument("--require-zero-cost", action="store_true", default=False, help="生图提交前硬校验 0 积分状态，否则熔断（默认关闭，允许正常花点数）")
    ap.add_argument("--no-require-zero-cost", dest="require_zero_cost", action="store_false", help="关闭 0 积分硬校验")
    ap.add_argument("--unlimited", action="store_true", default=False, help="开启 Unlimited 无限模式开关（默认关闭，正常花点数）")
    ap.add_argument("--no-unlimited", dest="unlimited", action="store_false", help="关闭 Unlimited 无限模式开关")
    ap.add_argument("--images", nargs="*", default=[], help="参考图绝对路径列表")
    ap.add_argument("--browser", default="chrome", help="chrome | edge | brave | firefox")
    ap.add_argument("--browser-exe", default="", help="浏览器可执行文件路径")
    ap.add_argument("--user-data-dir", default="", help="浏览器 User Data 目录")
    ap.add_argument("--profile-dir", default="Default", help="分身 Profile 目录名")
    ap.add_argument("--timeout", type=int, default=1200, help="单段最长等待秒数（无限模式默认 1200 秒 / 20 分钟）")
    ap.add_argument("--status-file", default="", help="原子心跳状态 JSON 路径（供工作台重启后自动认领进度）")
    ap.add_argument("--headless", action="store_true", help="强制无头模式")
    return ap


def main() -> int:
    global _STATUS_FILE
    ap = build_arg_parser()
    args = ap.parse_args()
    require_workbench_execution("Dreamina 生成")
    if getattr(args, "status_file", ""):
        _STATUS_FILE = Path(str(args.status_file).strip())
        _write_status_file({
            "pid": os.getpid(),
            "done": False,
            "pct": 12,
            "status": "上传图片",
            "label": "正在后台启动分身与挂载素材...",
            "updatedAt": int(time.time() * 1000),
        })
        runner_status.start(_STATUS_FILE)
    try:
        res = run_dreamina_action(args)
        emit_result(res)
        return 0 if res.get("ok") else 1
    except Exception as exc:
        msg = str(exc)
        if any(k in msg for k in ("ProcessSingleton", "Lock file can not be created", "already in use")):
            emit_result({
                "ok": False,
                "error_code": "PROFILE_LOCKED",
                "error": "该 Dreamina 专用登录窗口正在被打开占用，请先关闭该专用 Chrome 窗口后再重试",
            })
            return 1
        if "ZERO_COST_GUARD_BLOCKED" in msg:
            emit_result({"ok": False, "error_code": "ZERO_COST_GUARD_BLOCKED", "error": msg})
            return 1
        err_code = "DOM_CHANGED" if "DOM_CHANGED" in msg else "RUNTIME_ERROR"
        emit_result({"ok": False, "error_code": err_code, "error": msg})
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
