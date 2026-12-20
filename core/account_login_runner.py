#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
账号后台登录检测 / 自动登录执行器 (account_login_runner.py)

目标：像火狐多账户管理那样，不用打开沙盒「一键打通」导航页，后台静默完成
  1) Google 会话检测（已登录 / 选号页 / 登录页），掉登录时自动填邮箱→密码→TOTP 重登；
  2) 逐平台（Flow / Google Vids / ChatGPT / RunningHub / Grok）检测登录态，
     未登录时尝试 Continue with Google（选号页选匹配邮箱）或平台邮箱密码表单。

每个 Google 账号 = 一个 Chrome 沙盒 profile（--user-data-dir + --profile-dir），
通过 CDP 附着（connect_over_cdp）；浏览器没在跑时以屏外窗口 + CDP 拉起，
写法参考 core/flow_runner.py 的 ensure_stealth_chrome_cdp 与 STEALTH_INIT_SCRIPT。
Google 登录状态机思路参考火狐多账户管理 flow-login.js（accountchooser 选号、
identifier 填邮箱、challenge/pwd 填密码、challenge/totp 填码、
challenge/selection 切身份验证器、consent 已知应用才自动同意、recaptcha 停下等人）。

CLI 契约：
  --user-data-dir <dir> --profile-dir <name> --port <int>
  --browser chrome|edge|brave [--browser-exe <path>]
  --platforms flow,vids,gpt,rh,grok（逗号分隔子集，可为空）
  --auto-login 1|0
凭据从 stdin 读一行 JSON：{"email": "...", "password": "...", "totpSecret": "..."}
  绝不进 argv、绝不打印/落盘/写日志；所有输出（阶段行、reason、异常）都经脱敏。
stdout 过程行以 LOGIN_STAGE: 开头（不含凭据）；
stdout 最终一行：ACCOUNT_LOGIN_RESULT_JSON:{...}
  {"ok": bool,
   "google": {"state": "ready|needs_login|manual|unknown", "reason": "..."},
   "platforms": {"<key>": {"state": ..., "reason": "..."}}}
ok=True 当且仅当 Google ready 且所请求平台全部 ready。
总超时约 240 秒；每平台独立 try，单平台失败不影响其它；自建标签用完关闭，
不关闭浏览器本体（profile 可能正被工作台复用，登录态靠 profile 持久化）。

状态语义：
  ready       已确认登录（URL + DOM 标记双证据，见各平台判定注释）
  needs_login 确认未登录，且没有撞上必须人工处理的东西（缺凭据也归这里）
  manual      撞上验证码/手机验证/异常活动/密码或验证码被拒/未知 OAuth 应用等，
              立刻停下不硬闯，需要人工处理一次
  unknown     超时/页面异常/证据不足，无法判定（不误报 ready，也不误报 needs_login）
"""
from __future__ import annotations

import argparse
import base64
import binascii
import hashlib
import hmac
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from typing import TYPE_CHECKING
from urllib.parse import urlparse

if TYPE_CHECKING:  # 仅类型标注；运行时在 main 里导入，缺失时也能输出结果 JSON
    from playwright.sync_api import BrowserContext, Page

WORKFLOW_ROOT = Path(__file__).resolve().parent.parent
sys.pycache_prefix = str(WORKFLOW_ROOT / ".runtime" / "__pycache__")
if str(Path(__file__).resolve().parent) not in sys.path:
    sys.path.insert(0, str(Path(__file__).resolve().parent))

from workbench_gate import require_workbench_execution  # noqa: E402

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace", line_buffering=True)
    except Exception:
        pass
if hasattr(sys.stderr, "reconfigure"):
    try:
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

TOTAL_TIMEOUT_SEC = 240.0
GOOGLE_PHASE_BUDGET_SEC = 110.0
PLATFORM_PHASE_BUDGET_SEC = 55.0

PLATFORM_URLS = {
    "flow": "https://flow.google.com/?pli=1",
    "vids": "https://docs.google.com/videos/",
    "gpt": "https://chatgpt.com/",
    "rh": "https://www.runninghub.ai/",
    "grok": "https://grok.com/",
}
PLATFORM_LABELS = {
    "flow": "Flow",
    "vids": "Google Vids",
    "gpt": "ChatGPT",
    "rh": "RunningHub",
    "grok": "Grok",
}
# 平台自动登录时允许填平台密码的域名（Google 密码只填 accounts.google.com，
# 在 Google 状态机里单独处理；这里是 RH/GPT/Grok 自有表单）
PLATFORM_FORM_HOSTS = {
    "gpt": {"auth.openai.com", "chatgpt.com"},
    "rh": {"www.runninghub.ai", "runninghub.ai"},
    "grok": {"grok.com", "accounts.x.ai"},
}
# OAuth consent 自动同意的已知回跳域名后缀（未知应用停下等人工，仿火狐版 C4）
KNOWN_OAUTH_BACK_SUFFIXES = (
    ".google.com", "google.com", ".google", "labs.google",
    ".youtube.com", "youtube.com",
    ".runninghub.ai", "runninghub.ai",
    ".openai.com", "openai.com", "chatgpt.com",
    ".grok.com", "grok.com", ".x.ai", "x.ai",
)

# 与 flow_runner.py 相同的隐身脚本：抹 webdriver/cdc_ 痕迹、锁定可见性、全局静音
STEALTH_INIT_SCRIPT = """
(() => {
    try {
        Object.defineProperty(navigator, 'webdriver', {
            get: () => undefined,
            configurable: true
        });
    } catch (e) {}
    try {
        for (const k of Object.keys(window)) {
            if (/^cdc_|^__playwright|^__pw_/i.test(k)) {
                try { delete window[k]; } catch (e) {}
            }
        }
    } catch (e) {}
    try {
        Object.defineProperty(document, 'visibilityState', {
            get: () => 'visible',
            configurable: true
        });
        Object.defineProperty(document, 'hidden', {
            get: () => false,
            configurable: true
        });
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
        }, 400);
    } catch (e) {}
})();
"""


# ---------------------------------------------------------------------------
# 脱敏与阶段日志（凭据绝不出现在任何输出里）
# ---------------------------------------------------------------------------

_SECRETS: list[str] = []
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})")


def _register_secret(value: str) -> None:
    v = str(value or "")
    if len(v) >= 4 and v not in _SECRETS:
        _SECRETS.append(v)


def sanitize(text: object, limit: int = 220) -> str:
    """输出前脱敏：已知秘密整串替换、邮箱遮罩、URL 去 query、限长。"""
    out = str(text or "")
    for sec in _SECRETS:
        if sec:
            out = out.replace(sec, "[REDACTED]")
    out = _EMAIL_RE.sub(lambda m: m.group(0)[0] + "***@" + m.group(1), out)
    out = re.sub(r"(https?://[^\s?#\"'<>)\]}]+)(?:\?[^\s#\"'<>)\]}]*)?", r"\1", out)
    out = re.sub(r"\s+", " ", out).strip()
    return out[:limit]


def stage(msg: str) -> None:
    print(f"LOGIN_STAGE: {sanitize(msg)}", flush=True)


def result_entry(state: str, reason: str) -> dict:
    if state not in ("ready", "needs_login", "manual", "unknown"):
        state = "unknown"
    return {"state": state, "reason": sanitize(reason)}


# ---------------------------------------------------------------------------
# TOTP（RFC 6238，Base32 密钥，6 位码，30 秒窗口）
# ---------------------------------------------------------------------------

def _extract_totp_secret(raw: str) -> str:
    s = str(raw or "").strip()
    m = re.search(r"[?&]secret=([A-Za-z2-7]+)", s, re.IGNORECASE)
    if m:
        s = m.group(1)
    return re.sub(r"[^A-Za-z2-7]", "", s).upper()


def totp_code(secret_raw: str, at_sec: float | None = None) -> str:
    """生成当前窗口的 6 位 TOTP 码；密钥无效抛 ValueError（信息不含密钥）。"""
    secret = _extract_totp_secret(secret_raw)
    if not secret:
        raise ValueError("2FA 密钥为空或格式无效")
    padded = secret + "=" * (-len(secret) % 8)
    try:
        key = base64.b32decode(padded)
    except (binascii.Error, ValueError):
        raise ValueError("2FA 密钥不是有效的 Base32")
    if len(key) < 10:
        raise ValueError("2FA 密钥长度不足")
    counter = int((time.time() if at_sec is None else at_sec) // 30)
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    binary = struct.unpack(">I", digest[offset:offset + 4])[0] & 0x7FFFFFFF
    return f"{binary % 1_000_000:06d}"


def fresh_totp_code(secret_raw: str, deadline: float) -> str:
    """临界窗口（剩余 <5 秒）先等到下一个窗口再生成，避免填完就过期。"""
    remaining = 30.0 - (time.time() % 30.0)
    if remaining < 5.0:
        wait = min(remaining + 0.4, max(0.0, deadline - time.time()))
        if wait > 0:
            stage("2FA 验证码临近窗口切换，等待新码")
            time.sleep(wait)
    code = totp_code(secret_raw)
    _register_secret(code)
    return code


# ---------------------------------------------------------------------------
# 浏览器拉起（参考 flow_runner.ensure_stealth_chrome_cdp，初始页用 about:blank）
# ---------------------------------------------------------------------------

def resolve_browser_executable(browser_type: str, browser_exe: str = "") -> str:
    if browser_exe and Path(browser_exe).exists():
        return str(browser_exe)
    bt = str(browser_type or "chrome").strip().lower()
    local = os.environ.get("LOCALAPPDATA", "")
    win = {
        "chrome": [
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
            os.path.join(local, r"Google\Chrome\Application\chrome.exe") if local else "",
        ],
        "edge": [
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
            os.path.join(local, r"Microsoft\Edge\Application\msedge.exe") if local else "",
        ],
        "brave": [
            r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe",
            r"C:\Program Files (x86)\BraveSoftware\Brave-Browser\Application\brave.exe",
            os.path.join(local, r"BraveSoftware\Brave-Browser\Application\brave.exe") if local else "",
        ],
    }
    mac = {
        "chrome": ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"],
        "edge": ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"],
        "brave": ["/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"],
    }
    linux_names = {
        "chrome": ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"],
        "edge": ["microsoft-edge", "microsoft-edge-stable"],
        "brave": ["brave-browser", "brave"],
    }
    candidates = list(win.get(bt, [])) + list(mac.get(bt, []))
    for c in candidates:
        if c and Path(c).exists():
            return c
    for name in linux_names.get(bt, []):
        found = shutil.which(name)
        if found:
            return found
    # 找不到也返回约定名，spawn 失败时由上层报 unknown（不猜其它浏览器顶替）
    return candidates[0] if candidates else "chrome"


def _cdp_alive(cdp_url: str, timeout: float = 1.2) -> bool:
    try:
        urllib.request.urlopen(f"{cdp_url}/json/version", timeout=timeout)
        return True
    except Exception:
        return False


def ensure_chrome_cdp(port: int, user_data_dir: str, profile_dir: str,
                      browser_type: str, browser_exe: str = "") -> str:
    """确保该沙盒 profile 的浏览器已带 CDP 在屏外运行，返回 CDP 地址。"""
    cdp_url = f"http://127.0.0.1:{port}"
    # 先认这个 profile 自己的调试浏览器（DevToolsActivePort），避免端口被
    # 别的账号的浏览器占用时附着到错的账号上
    try:
        dt_file = Path(user_data_dir) / "DevToolsActivePort"
        if dt_file.exists():
            first = dt_file.read_text(encoding="utf-8", errors="ignore").splitlines()[0].strip()
            if first.isdigit():
                live = f"http://127.0.0.1:{first}"
                if _cdp_alive(live):
                    return live
    except Exception:
        pass
    if _cdp_alive(cdp_url, 1.5):
        return cdp_url

    exe_path = resolve_browser_executable(browser_type, browser_exe)
    cmd = [
        exe_path,
        f"--remote-debugging-port={port}",
        "--remote-debugging-address=127.0.0.1",
        f"--user-data-dir={user_data_dir}",
        "--disable-blink-features=AutomationControlled",
        "--mute-audio",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "--window-position=-32000,-32000",
        "--window-size=1360,900",
    ]
    proxy = (os.environ.get("H3_IDENTITY_HUB_PROXY") or
             os.environ.get("H3_IDENTITY_HUB_PROXY_URL") or "").strip()
    if proxy:
        cmd.append(f"--proxy-server={proxy}")
    if profile_dir:
        cmd.append(f"--profile-directory={profile_dir}")
    cmd.append("about:blank")

    popen_kwargs: dict = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    if os.name == "nt":
        si = subprocess.STARTUPINFO()
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si.wShowWindow = 7  # SW_SHOWMINNOACTIVE：后台静默启动，不抢焦点
        popen_kwargs["startupinfo"] = si
    subprocess.Popen(cmd, **popen_kwargs)
    for _ in range(20):
        time.sleep(0.8)
        if _cdp_alive(cdp_url, 1.0):
            return cdp_url
    label = {"chrome": "Chrome", "edge": "Edge", "brave": "Brave"}.get(browser_type, "浏览器")
    raise RuntimeError(
        f"无法连接 {label} 沙盒分身的调试端口（{port}），"
        "通常是普通模式浏览器正占用该用户目录，请先关闭该窗口后重试"
    )


# ---------------------------------------------------------------------------
# 页面探查与基础动作（探查脚本不含凭据；填表走 Playwright locator，不拼 JS 字符串）
# ---------------------------------------------------------------------------

_SNAPSHOT_JS = r"""
() => {
  const vis = (el) => {
    if (!el) return false;
    try {
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') return false;
      const r = el.getBoundingClientRect();
      return r.width > 2 && r.height > 2;
    } catch (e) { return false; }
  };
  const txt = (el) => String(
    (el && (el.innerText || el.textContent || el.value ||
            (el.getAttribute && (el.getAttribute('aria-label') || '')))) || ''
  ).replace(/\s+/g, ' ').trim();
  const buttons = [];
  for (const el of document.querySelectorAll(
      'button, a, [role="button"], [role="link"], [role="menuitem"], input[type="submit"], input[type="button"]')) {
    if (buttons.length >= 60) break;
    if (!vis(el)) continue;
    const t = txt(el);
    if (t && t.length <= 80) buttons.push(t);
  }
  const inputs = [];
  for (const el of document.querySelectorAll('input, textarea')) {
    if (inputs.length >= 20) break;
    inputs.push({
      type: String(el.getAttribute('type') || el.tagName || '').toLowerCase(),
      name: String(el.getAttribute('name') || ''),
      id: String(el.id || ''),
      autocomplete: String(el.getAttribute('autocomplete') || ''),
      placeholder: String(el.getAttribute('placeholder') || '').slice(0, 60),
      aria: String(el.getAttribute('aria-label') || '').slice(0, 60),
      visible: vis(el),
      disabled: !!el.disabled,
      ariaInvalid: el.getAttribute('aria-invalid') === 'true',
      hasValue: String(el.value || '').length > 0,
    });
  }
  const has = (sel) => {
    try { return [...document.querySelectorAll(sel)].some(vis); } catch (e) { return false; }
  };
  const iframes = [...document.querySelectorAll('iframe')].map(f => {
    try { const u = new URL(f.src || ''); return u.origin + u.pathname; } catch (e) { return ''; }
  }).filter(Boolean).slice(0, 12);
  let u;
  try { u = new URL(location.href); } catch (e) { u = { hostname: '', pathname: '', href: location.href }; }
  return {
    url: u.origin + u.pathname,
    host: String(u.hostname || '').toLowerCase(),
    path: String(u.pathname || ''),
    title: String(document.title || '').slice(0, 120),
    body: String((document.body && document.body.innerText) || '').replace(/\s+/g, ' ').slice(0, 6000),
    buttons,
    inputs,
    iframes,
    markers: {
      avatar: has('img[src*="googleusercontent.com"], [aria-label*="Google 账号"], [aria-label*="Google 帳戶"], [aria-label*="Google Account"], flow-header-user-icon, div.header-user-button'),
      profileBtn: has('[data-testid="profile-button"], button[aria-label*="profile" i], button[aria-label*="account" i], button[aria-label*="个人" i], button[aria-label*="帳戶" i], button[aria-label*="账户" i]'),
      composer: has('#prompt-textarea, textarea[data-id], [data-testid="composer"] textarea, div[contenteditable="true"][data-testid], form textarea'),
      promptBox: has('flow-prompt-box, div.ProseMirror'),
      progress: has('[role="progressbar"], [aria-busy="true"]'),
      recaptcha: has('.g-recaptcha, iframe[src*="recaptcha"]'),
      cloudflare: has('iframe[src*="challenges.cloudflare.com"], #challenge-running, #cf-challenge-running'),
    },
  };
}
"""


def snapshot(page: "Page") -> dict:
    try:
        data = page.evaluate(_SNAPSHOT_JS)
        if isinstance(data, dict):
            return data
    except Exception:
        pass
    url = ""
    try:
        url = page.url or ""
    except Exception:
        pass
    parsed = urlparse(url)
    return {
        "url": f"{parsed.scheme}://{parsed.netloc}{parsed.path}" if parsed.netloc else url,
        "host": (parsed.hostname or "").lower(),
        "path": parsed.path or "",
        "title": "", "body": "", "buttons": [], "inputs": [], "iframes": [],
        "markers": {},
    }


def goto(page: "Page", url: str, deadline: float) -> None:
    timeout_ms = int(max(3_000, min(30_000, (deadline - time.time()) * 1000)))
    page.goto(url, wait_until="domcontentloaded", timeout=timeout_ms)
    page.wait_for_timeout(1200)


def _first_visible(page: "Page", selector: str):
    try:
        loc = page.locator(selector)
        for i in range(min(loc.count(), 12)):
            item = loc.nth(i)
            try:
                if item.is_visible() and item.is_enabled():
                    return item
            except Exception:
                continue
    except Exception:
        pass
    return None


def fill_input(page: "Page", selectors: list[str], value: str) -> bool:
    """按选择器优先级填第一个可见可用输入框。失败不抛带值的异常。"""
    for sel in selectors:
        item = _first_visible(page, sel)
        if item is None:
            continue
        try:
            item.click(timeout=2000)
        except Exception:
            pass
        try:
            item.fill(value, timeout=3000)
            return True
        except Exception:
            pass
        try:
            item.press("Control+A", timeout=1500)
            item.press_sequentially(value, delay=25, timeout=8000)
            return True
        except Exception:
            continue
    return False


def click_locator(item) -> bool:
    try:
        item.click(timeout=2500)
        return True
    except Exception:
        pass
    try:
        item.evaluate("e => e.click()")
        return True
    except Exception:
        return False


def click_by_text(page: "Page", pattern: re.Pattern, max_len: int = 60) -> bool:
    """点第一个可见、文案匹配的按钮/链接（文案取 innerText/aria-label/value）。"""
    try:
        loc = page.locator(
            "button, a, [role='button'], [role='link'], [role='menuitem'], "
            "input[type='submit'], input[type='button']"
        )
        count = min(loc.count(), 120)
    except Exception:
        return False
    for i in range(count):
        item = loc.nth(i)
        try:
            if not item.is_visible() or not item.is_enabled():
                continue
            text = ""
            for getter in (
                lambda: item.inner_text(timeout=600),
                lambda: item.get_attribute("aria-label", timeout=600) or "",
                lambda: item.get_attribute("value", timeout=600) or "",
            ):
                try:
                    text = re.sub(r"\s+", " ", str(getter() or "")).strip()
                except Exception:
                    text = ""
                if text:
                    break
            if text and len(text) <= max_len and pattern.search(text):
                if click_locator(item):
                    return True
        except Exception:
            continue
    return False


def click_selector(page: "Page", selectors: list[str]) -> bool:
    for sel in selectors:
        item = _first_visible(page, sel)
        if item is not None and click_locator(item):
            return True
    return False


_NEXT_RE = re.compile(r"^(next|continue|下一步|继续|繼續|次へ|続行)$", re.IGNORECASE)
_SKIP_RE = re.compile(
    r"^(skip|not now|maybe later|remind me later|no,? thanks|以后再说|以後再說|跳过|跳過|"
    r"略过|略過|暂不|暂时不要|暫時不要|不用了|稍后再说|稍後再說|不，谢谢|不，謝謝)$",
    re.IGNORECASE,
)
_GOOGLE_SSO_RE = re.compile(
    r"continue with google|sign in with google|log in with google|"
    r"使用\s*google|通过\s*google|透過\s*google|google\s*(账号|帳號|帐号)?\s*(登录|登入)|"
    r"使用 google flow 创建|create with (google )?flow|try google flow",
    re.IGNORECASE,
)
_LOGIN_BTN_RE = re.compile(r"^(log in|sign in|login|登录|登入|登陆)$", re.IGNORECASE)
_TRY_ANOTHER_RE = re.compile(
    r"try another way|more ways|其他登录方式|其他登入方式|尝试其他方式|試試其他方式|"
    r"试试其他方式|试试其他方法|試試其他方法|换一种方式|換一種方式",
    re.IGNORECASE,
)
_AUTHENTICATOR_RE = re.compile(
    r"google authenticator|authenticator|google\s*验证器|google\s*驗證器|"
    r"身份验证器|验证器应用|驗證器應用程式|認証システム",
    re.IGNORECASE,
)


# ---------------------------------------------------------------------------
# Google 会话检测 + 自动登录状态机
# ---------------------------------------------------------------------------

class Creds:
    def __init__(self, email: str = "", password: str = "", totp_secret: str = ""):
        self.email = str(email or "").strip()
        self.password = str(password or "")
        self.totp_secret = str(totp_secret or "").strip()

    @property
    def has_email_password(self) -> bool:
        return bool(self.email and self.password)

    @property
    def has_totp(self) -> bool:
        return bool(_extract_totp_secret(self.totp_secret))


_MANUAL_URL_MARKERS = (
    "challenge/recaptcha", "uplevelingstep/", "speedbump/idvreenable",
    "deniedsigninrejected", "signin/rejected",
)
_PHONE_CHALLENGE_MARKERS = (
    "challenge/iap", "challenge/ipe", "challenge/ipp", "challenge/kpe",
    "challenge/dp", "challenge/az", "challenge/sk", "challenge/pk",
)
_WRONG_PWD_RE = re.compile(
    r"密码错误|密碼錯誤|密码不正确|密碼不正確|密码已在|密碼已在|已更改密码|已變更密碼|"
    r"wrong password|incorrect password|password was changed",
    re.IGNORECASE,
)
_WRONG_TOTP_RE = re.compile(
    r"验证码错误|驗證碼錯誤|验证码不正确|驗證碼不正確|wrong code|incorrect code|code didn['’]?t work",
    re.IGNORECASE,
)
_DISABLED_RE = re.compile(r"账号已停用|帳號已停用|帐户已停用|account disabled", re.IGNORECASE)
_VERIFY_PHONE_RE = re.compile(
    r"必须验证信息才能继续|必須驗證資訊才能繼續|验证一些信息后才能继续|扫描\s*qr|掃描\s*qr|"
    r"verify some info before you continue|scan the qr code|验证您的电话号码|驗證您的電話號碼|"
    r"verify your phone number|异常活动|異常活動|unusual activity|suspicious activity|"
    r"this browser or app may not be secure|此浏览器或应用可能不安全|此瀏覽器或應用程式可能不安全",
    re.IGNORECASE,
)


def _google_page_kind(snap: dict) -> str:
    """把当前页归类：ready / chooser / identifier / pwd / totp / selection /
    consent / upsell / manual / wait / other。只看 URL+DOM，不含凭据。"""
    host, path, body = snap.get("host", ""), snap.get("path", ""), snap.get("body", "")
    url = snap.get("url", "")
    markers = snap.get("markers") or {}
    if host in ("myaccount.google.com", "gds.google.com"):
        return "ready"
    if host != "accounts.google.com":
        return "other"
    low = (path or "").lower()
    if any(m in low for m in _MANUAL_URL_MARKERS) or markers.get("recaptcha"):
        return "manual"
    if re.search(r"/disabled(?:/|$)", low) or _DISABLED_RE.search(body):
        return "manual"
    if "/checkcookie" in low or "/accounts/setsid" in low:
        return "wait"
    if "accountchooser" in low:
        return "chooser"
    if "challenge/totp" in low:
        return "totp"
    if "challenge/selection" in low:
        return "selection"
    if "challenge/pwd" in low:
        return "pwd"
    if any(m in low for m in _PHONE_CHALLENGE_MARKERS):
        return "phone_challenge"
    if "signin/identifier" in low or "servicelogin" in low or "signin/oauth/id" in low:
        return "identifier"
    if "confirmidentifier" in low:
        return "confirm"
    if ("passkeyenrollment" in low or "speedbump/passkey" in low
            or "web/recoveryoptions" in low or "web/homeaddress" in low
            or "interstitials" in low or "verification/selfie" in low):
        return "upsell"
    if "signin/oauth" in low or "consent" in low or "speedbump" in low:
        return "consent"
    if _VERIFY_PHONE_RE.search(body):
        return "phone_challenge"
    # 已登录时打开 accounts.google.com/ 一般会跳 myaccount；停在这里且有头像也算已登录
    if low in ("/", "") and markers.get("avatar"):
        return "ready"
    if any(i.get("type") == "password" and i.get("visible") for i in snap.get("inputs", [])):
        return "pwd"
    if any(i.get("name") in ("totpPin", "Pin") or i.get("autocomplete") == "one-time-code"
           for i in snap.get("inputs", [])):
        return "totp"
    _ = url
    return "other"


def _oauth_back_host(page: "Page") -> str:
    try:
        q = urlparse(page.url).query
        from urllib.parse import parse_qs
        params = parse_qs(q)
        for key in ("redirect_uri", "continue", "next"):
            for val in params.get(key, []):
                host = (urlparse(val).hostname or "").lower()
                if host:
                    return host
    except Exception:
        pass
    return ""


def run_google_machine(page: "Page", creds: Creds, *, auto_login: bool,
                       deadline: float, done_hosts: set[str] | None = None,
                       label: str = "Google") -> dict:
    """在当前标签上跑 Google 检测/登录状态机，直到 ready/manual/needs_login/超时。

    done_hosts：平台 OAuth 场景下，跳回这些域名即视为登录完成（返回 ready，
    reason 注明已跳回平台，最终以平台复检为准）。
    auto_login=False 时只判定、不点击不填表。
    """
    pwd_submits = 0
    pwd_rejects = 0
    pwd_reject_counted_for = 0  # 已为第几次提交计过「被拒」，防残留错误文案重复计数
    pwd_last_submit_at = 0.0
    totp_submits = 0
    totp_rejects = 0
    totp_reject_counted_for = 0
    totp_last_submit_at = 0.0
    switch_tries = 0
    last_action_at = 0.0
    last_action_key = ""
    last_kind = ""
    stuck_since = time.time()

    while time.time() < deadline:
        snap = snapshot(page)
        host = snap.get("host", "")
        if done_hosts and host in done_hosts:
            return result_entry("ready", f"{label} 登录后已跳回平台")
        kind = _google_page_kind(snap)
        if kind != last_kind:
            last_kind = kind
            stuck_since = time.time()
            stage(f"{label} 页面状态：{kind}")
        body = snap.get("body", "")

        if kind == "ready":
            return result_entry("ready", "Google 会话有效（已进入账号页）")
        if kind == "manual":
            if _DISABLED_RE.search(body) or "/disabled" in snap.get("path", ""):
                return result_entry("manual", "Google 账号已被停用，需人工处理")
            if "recaptcha" in snap.get("path", "") or (snap.get("markers") or {}).get("recaptcha"):
                return result_entry("manual", "Google 要求完成人机验证码，需人工处理一次")
            return result_entry("manual", "Google 拒绝或限制了此次登录，需人工查看")
        if kind == "wait":
            page.wait_for_timeout(1200)
            continue
        if kind == "other":
            if host and host != "accounts.google.com" and not done_hosts:
                # 从 accounts.google.com 跳去了别处（如 continue 目标），会话大概率已建立
                return result_entry("ready", "Google 登录跳转已完成")
            if time.time() - stuck_since > 18:
                return result_entry("unknown", "Google 页面长时间无明确状态，无法判定")
            page.wait_for_timeout(1200)
            continue

        # 以下都是「未登录」类页面
        if not auto_login:
            reasons = {
                "chooser": "停在 Google 选号页（未开启自动登录）",
                "identifier": "停在 Google 登录页（未开启自动登录）",
                "pwd": "Google 要求输入密码（未开启自动登录）",
                "totp": "Google 要求两步验证码（未开启自动登录）",
                "selection": "Google 要求选择验证方式（未开启自动登录）",
                "phone_challenge": "Google 要求手机验证（未开启自动登录）",
                "consent": "停在 Google 授权确认页（未开启自动登录）",
                "confirm": "Google 要求确认身份（未开启自动登录）",
                "upsell": "Google 可选提示页（未开启自动登录）",
            }
            return result_entry("needs_login", reasons.get(kind, "Google 未登录"))

        # 动作冷却：同一页面同类动作不要连点（密码页给 Google 更长响应时间）
        cooldown = 8.0 if kind == "pwd" else 6.0 if kind == "totp" else 3.0
        action_key = f"{kind}:{snap.get('path', '')}"
        if action_key == last_action_key and time.time() - last_action_at < cooldown:
            # 但密码/验证码被明确拒绝时要立刻走重试判定，不等冷却
            rejected = (
                (kind == "pwd" and pwd_submits > pwd_reject_counted_for
                 and time.time() - pwd_last_submit_at >= 4 and _WRONG_PWD_RE.search(body))
                or (kind == "totp" and totp_submits > totp_reject_counted_for
                    and time.time() - totp_last_submit_at >= 4 and _WRONG_TOTP_RE.search(body))
            )
            if not rejected:
                page.wait_for_timeout(1100)
                continue

        acted = False
        if kind == "chooser":
            acted = _chooser_step(page, creds)
            if acted is None:  # 无法唯一确定账号
                if not creds.email:
                    return result_entry("needs_login", "选号页无法确认账号（未提供邮箱）")
                return result_entry("manual", "选号页找不到匹配账号，需人工确认")
        elif kind == "identifier":
            if not creds.email:
                return result_entry("needs_login", "Google 未登录且未提供邮箱，无法自动登录")
            if re.search(r"找不到|无效|無法找到|無效|couldn['’]?t find|enter a valid", body, re.I):
                return result_entry("manual", "邮箱无效或找不到 Google 账号，需人工核对")
            acted = fill_input(page, [
                "input[type='email']", "input[name='identifier']", "#identifierId",
            ], creds.email)
            if acted:
                stage(f"{label} 已填邮箱，下一步")
                click_selector(page, ["#identifierNext button", "#identifierNext"]) \
                    or click_by_text(page, _NEXT_RE)
        elif kind == "pwd":
            if not creds.password:
                return result_entry("needs_login", "Google 要求密码但未提供密码，无法自动登录")
            if pwd_submits > pwd_reject_counted_for \
                    and time.time() - pwd_last_submit_at >= 4 and _WRONG_PWD_RE.search(body):
                pwd_reject_counted_for = pwd_submits
                pwd_rejects += 1
                if pwd_rejects >= 2:
                    return result_entry("manual", "Google 密码被拒绝（已重试 1 次），需人工核对")
                stage(f"{label} 密码未通过，核对后重试 1 次")
                page.wait_for_timeout(2000)
            acted = fill_input(page, [
                "input[type='password']", "input[name='Passwd']",
            ], creds.password)
            if acted:
                pwd_submits += 1
                pwd_last_submit_at = time.time()
                if pwd_submits > 4:
                    return result_entry("manual", "密码多次提交未跳转，需人工查看")
                stage(f"{label} 已填密码，下一步")
                click_selector(page, ["#passwordNext button", "#passwordNext"]) \
                    or click_by_text(page, _NEXT_RE)
        elif kind == "totp":
            if not creds.has_totp:
                return result_entry("manual", "Google 要求两步验证码但未提供 2FA 密钥，需人工处理")
            if totp_submits > totp_reject_counted_for \
                    and time.time() - totp_last_submit_at >= 4 and _WRONG_TOTP_RE.search(body):
                totp_reject_counted_for = totp_submits
                totp_rejects += 1
                if totp_rejects >= 2:
                    return result_entry("manual", "两步验证码被拒绝（已换新码重试 1 次），需人工核对 2FA 密钥")
                stage(f"{label} 验证码未通过，等待下一个窗口的新码重试")
                wait = min(30.5 - (time.time() % 30.0), max(0.0, deadline - time.time()))
                if wait > 0:
                    time.sleep(wait)
            try:
                code = fresh_totp_code(creds.totp_secret, deadline)
            except ValueError:
                return result_entry("manual", "2FA 密钥格式无效，需人工核对")
            acted = fill_input(page, [
                "input[name='totpPin']", "#totpPin", "input[autocomplete='one-time-code']",
                "input[name='Pin']", "input[type='tel']", "input[inputmode='numeric']",
            ], code)
            if acted:
                totp_submits += 1
                totp_last_submit_at = time.time()
                if totp_submits > 4:
                    return result_entry("manual", "两步验证码多次提交未跳转，需人工查看")
                stage(f"{label} 已填两步验证码，下一步")
                click_selector(page, ["#totpNext button", "#totpNext"]) \
                    or click_by_text(page, _NEXT_RE)
        elif kind == "selection":
            if not creds.has_totp:
                return result_entry("manual", "Google 要求二步验证但未提供 2FA 密钥，需人工处理")
            acted = click_selector(page, ["[data-challengetype='6']"]) \
                or click_by_text(page, _AUTHENTICATOR_RE, max_len=80)
            if acted:
                stage(f"{label} 已选择 Google 身份验证器")
            elif time.time() - stuck_since > 12:
                return result_entry("manual", "验证方式里没有身份验证器选项，需人工处理")
        elif kind == "phone_challenge":
            # 手机扫码/短信/安全密钥：有 2FA 密钥时先尝试切到身份验证器，最多 2 次；否则停下
            if creds.has_totp and switch_tries < 2:
                acted = click_selector(page, ["[data-challengetype='6']"]) \
                    or click_by_text(page, _AUTHENTICATOR_RE, max_len=80) \
                    or click_by_text(page, _TRY_ANOTHER_RE, max_len=60)
                if acted:
                    switch_tries += 1
                    stage(f"{label} 手机验证页尝试切换为身份验证器")
            if not acted:
                if _VERIFY_PHONE_RE.search(body):
                    return result_entry("manual", "Google 要求手机验证或检测到异常活动，需人工处理一次")
                return result_entry("manual", "Google 要求手机/安全密钥验证，需人工处理一次")
        elif kind == "confirm":
            acted = click_selector(page, ["#identifierNext button", "#identifierNext"]) \
                or click_by_text(page, _NEXT_RE)
            if acted:
                stage(f"{label} 确认身份，下一步")
        elif kind == "upsell":
            # 通行密钥/恢复选项等可选提示出现时会话已建立；点跳过后仍以 ready 返回
            click_by_text(page, _SKIP_RE, max_len=40)
            return result_entry("ready", "Google 会话有效（可选提示页）")
        elif kind == "consent":
            # 未知 OAuth 应用绝不盲点同意（仿火狐版）：回跳域名不在已知名单就停下
            back_host = _oauth_back_host(page)
            if back_host and not any(
                back_host == s.lstrip(".") or back_host.endswith(s)
                for s in KNOWN_OAUTH_BACK_SUFFIXES
            ):
                return result_entry("manual", "未知应用请求 Google 授权，需人工核对授权对象")
            try:
                page.evaluate("window.scrollTo(0, document.body.scrollHeight)")
            except Exception:
                pass
            acted = click_by_text(
                page,
                re.compile(r"^(continue|allow|confirm|i agree|next|继续|繼續|允许|允許|同意|"
                           r"确认|確認|確定|我同意|下一步)$", re.IGNORECASE),
                max_len=40,
            ) or click_selector(page, ["#submit_approve_access", "#confirm_yes"])
            if acted:
                stage(f"{label} 已确认授权继续")
            elif time.time() - stuck_since > 15:
                return result_entry("manual", "Google 授权页找不到继续按钮，需人工处理")

        if acted:
            last_action_key = action_key
            last_action_at = time.time()
            stuck_since = time.time()
            page.wait_for_timeout(2200)
        else:
            if time.time() - stuck_since > 25:
                return result_entry("unknown", f"Google {kind} 页面长时间无进展，无法判定")
            page.wait_for_timeout(1300)

    return result_entry("unknown", "Google 登录检测超时，无法判定")


def _chooser_step(page: "Page", creds: Creds) -> bool | None:
    """选号页：点匹配邮箱的账号；没有匹配项点「使用其他账号」。
    返回 True=已点，False=还没加载好，None=无法唯一确定。"""
    try:
        loc = page.locator("[data-identifier], [data-email]")
        count = min(loc.count(), 20)
    except Exception:
        return False
    want = creds.email.lower()
    visible_items = []
    for i in range(count):
        item = loc.nth(i)
        try:
            if not item.is_visible():
                continue
            ident = (item.get_attribute("data-identifier", timeout=600)
                     or item.get_attribute("data-email", timeout=600) or "")
            visible_items.append((item, ident.strip().lower()))
        except Exception:
            continue
    if want:
        for item, ident in visible_items:
            if ident == want:
                stage("选号页已选择匹配的 Google 账号")
                return click_locator(item)
        # 匹配账号不在列表：走「使用其他账号」到邮箱输入页
        if click_selector(page, ["div[data-button-type='multipleChoiceIdentifier']"]) \
                or click_by_text(page, re.compile(r"use another account|使用其他账号|使用其他帳戶|使用其他帳號", re.I), max_len=60):
            stage("选号页改用其他账号登录")
            return True
        return False if not visible_items else None
    return None


# ---------------------------------------------------------------------------
# 平台登录态判定（URL + DOM 双证据；证据不足一律 unknown，不误报）
# ---------------------------------------------------------------------------

def classify_platform(key: str, snap: dict) -> tuple[str, str]:
    """返回 (state, reason)；state 可为 ready/needs_login/manual/unknown，
    其中 unknown 表示「还没判定出来」，调用方会继续等/尝试自动登录。"""
    host, path, body = snap.get("host", ""), snap.get("path", ""), snap.get("body", "")
    buttons = snap.get("buttons", [])
    markers = snap.get("markers") or {}
    btn_text = " | ".join(buttons)
    has_login_btn = any(_LOGIN_BTN_RE.match(b.strip()) for b in buttons)
    has_google_sso = bool(_GOOGLE_SSO_RE.search(btn_text))

    if host == "accounts.google.com":
        return "needs_login", "已跳转 Google 登录页"
    if markers.get("cloudflare") or re.search(
        r"just a moment|verify you are human|checking your browser|确认您是真人|驗證您是真人",
        (snap.get("title", "") + " " + body), re.IGNORECASE,
    ):
        return "manual", "撞上 Cloudflare 人机验证，需人工处理一次"
    if markers.get("recaptcha"):
        return "manual", "撞上 reCAPTCHA 人机验证，需人工处理一次"

    if key == "flow":
        # ready：flow.google.com/labs.google 非 /about，且有新建项目/提示词框/头像；
        # 新手引导/隐私弹窗出现也说明已登录。needs_login：/about 宣传页或只有登录入口。
        if host in ("flow.google.com", "labs.google") or host.endswith(".labs.google"):
            if re.search(r"必须年满|必須年滿|must be (?:at least )?18|无权.{0,4}访问|"
                         r"don['’]?t have access|isn['’]?t available in your country", body, re.I):
                return "manual", "Flow 提示年龄/地区/权限受限，需人工确认账号可用性"
            if re.search(r"体验并参与塑造|體驗及打造|shape (the )?ai creative tools|"
                         r"review privacy policy|详阅.{0,6}隐私|詳閱.{0,6}隱私", body, re.I):
                return "ready", "已登录 Flow（待完成新手引导确认）"
            if "/project/" in path or markers.get("promptBox") or markers.get("avatar") \
                    or re.search(r"new project|新建项目|新增專案|新項目", btn_text, re.I):
                return "ready", "已登录 Flow（项目页/新建项目/头像）"
            if path.startswith("/about") or has_login_btn or has_google_sso:
                return "needs_login", "Flow 停在未登录宣传页/登录入口"
            return "unknown", "Flow 页面加载中或标记不足"
        return "unknown", "Flow 页面跳转中"

    if key == "vids":
        # ready：docs.google.com/videos 且有头像，或新建/模板/最近文档等应用 UI；
        # needs_login：只有登录入口且无头像。Docs 系未登录通常直接跳 accounts.google.com。
        if host == "docs.google.com" and path.startswith("/videos"):
            if markers.get("avatar"):
                return "ready", "已登录 Google Vids（账号头像）"
            if any(re.match(r"(create|new video|blank video|新建|创建|空白)", b.strip(), re.I)
                   for b in buttons) \
                    or re.search(r"recent|templates|最近|模板|範本", body, re.I):
                if not has_login_btn:
                    return "ready", "已登录 Google Vids（新建/模板/最近文档）"
            if has_login_btn or has_google_sso:
                return "needs_login", "Google Vids 停在登录入口"
            return "unknown", "Google Vids 页面加载中或标记不足"
        if host == "docs.google.com":
            return "unknown", "Google Docs 页面跳转中"
        return "unknown", "Google Vids 页面跳转中"

    if key == "gpt":
        # ChatGPT 允许访客聊天：只有输入框不算登录。ready 需头像/资料按钮且无登录按钮；
        # 有 Log in/登录按钮即 needs_login；auth.openai.com 即 needs_login。
        if host == "auth.openai.com":
            return "needs_login", "停在 ChatGPT 登录页"
        if host in ("chatgpt.com", "chat.openai.com"):
            if has_login_btn or any(
                re.match(r"(sign up|注册|註冊)$", b.strip(), re.I) for b in buttons):
                return "needs_login", "ChatGPT 显示登录/注册入口"
            if markers.get("profileBtn") or markers.get("avatar"):
                return "ready", "已登录 ChatGPT（头像/资料按钮）"
            if markers.get("composer"):
                return "unknown", "ChatGPT 有输入框但无账号标记（可能是访客模式）"
            return "unknown", "ChatGPT 页面加载中或标记不足"
        return "unknown", "ChatGPT 页面跳转中"

    if key == "rh":
        # ready：runninghub 域内有头像/个人中心/我的工作流等账号标记且无登录按钮；
        # needs_login：顶部登录按钮或登录弹窗（邮箱/密码表单+Google 登录）。
        if host in ("www.runninghub.ai", "runninghub.ai", "www.runninghub.cn", "runninghub.cn"):
            if markers.get("avatar") or markers.get("profileBtn") \
                    or re.search(r"my workflows|我的工作流|个人中心|個人中心|我的作品", body, re.I):
                if not has_login_btn:
                    return "ready", "已登录 RunningHub（头像/个人中心）"
            if has_login_btn or has_google_sso:
                return "needs_login", "RunningHub 显示登录入口"
            return "unknown", "RunningHub 页面加载中或标记不足"
        return "unknown", "RunningHub 页面跳转中"

    if key == "grok":
        # Grok 有访客模式：只有输入框不算登录。ready 需头像/资料按钮且无登录按钮；
        # accounts.x.ai 即 needs_login。
        if host == "accounts.x.ai":
            return "needs_login", "停在 Grok 登录页"
        if host in ("grok.com", "www.grok.com"):
            if has_login_btn or has_google_sso:
                return "needs_login", "Grok 显示登录入口"
            if markers.get("profileBtn") or markers.get("avatar"):
                return "ready", "已登录 Grok（头像/资料按钮）"
            if markers.get("composer"):
                return "unknown", "Grok 有输入框但无账号标记（可能是访客模式）"
            return "unknown", "Grok 页面加载中或标记不足"
        return "unknown", "Grok 页面跳转中"

    return "unknown", "未知平台"


def _platform_form_step(page: "Page", key: str, creds: Creds,
                        flags: dict) -> bool:
    """RH/GPT/Grok 自有邮箱密码表单：只在白名单域名填，密码只提交一次。
    返回 True 表示刚做了动作。flags 跨轮保存 filled_email/submitted_password。"""
    snap = snapshot(page)
    host = snap.get("host", "")
    if host not in PLATFORM_FORM_HOSTS.get(key, set()):
        return False
    inputs = snap.get("inputs", [])
    email_visible = any(
        i.get("visible") and not i.get("disabled") and (
            i.get("type") == "email" or i.get("name") in ("email", "username")
            or i.get("autocomplete") in ("username", "email")
        ) for i in inputs
    )
    pwd_visible = any(
        i.get("visible") and not i.get("disabled") and i.get("type") == "password"
        for i in inputs
    )
    if pwd_visible and creds.password and not flags.get("submitted_password"):
        # 邮箱框与密码框同屏时先补邮箱
        if email_visible and creds.email and not flags.get("filled_email"):
            if fill_input(page, [
                "input[type='email']", "input[name='email']",
                "input[autocomplete='username']", "input[name='username']",
            ], creds.email):
                flags["filled_email"] = True
        if fill_input(page, ["input[type='password']"], creds.password):
            flags["submitted_password"] = True
            stage(f"{PLATFORM_LABELS[key]} 已填平台密码，提交")
            click_by_text(page, re.compile(
                r"^(log in|sign in|continue|next|登录|登入|继续|繼續|下一步)$", re.I), max_len=40) \
                or click_selector(page, ["button[type='submit']", "input[type='submit']"])
            return True
        return False
    if email_visible and not pwd_visible and creds.email and not flags.get("filled_email"):
        if fill_input(page, [
            "input[type='email']", "input[name='email']",
            "input[autocomplete='username']", "input[name='username']",
        ], creds.email):
            flags["filled_email"] = True
            stage(f"{PLATFORM_LABELS[key]} 已填邮箱，继续")
            click_by_text(page, re.compile(
                r"^(continue|next|log in|sign in|继续|繼續|下一步|登录|登入)$", re.I), max_len=40) \
                or click_selector(page, ["button[type='submit']", "input[type='submit']"])
            return True
    return False


def check_platform(ctx: "BrowserContext", key: str, creds: Creds, *,
                   auto_login: bool, google_state: str, deadline: float) -> dict:
    """开新标签检测单个平台；needs_login 且允许自动登录时尝试 SSO/表单，最后复检。"""
    label = PLATFORM_LABELS[key]
    page = ctx.new_page()
    try:
        page.set_default_timeout(5000)
        try:
            page.add_init_script(STEALTH_INIT_SCRIPT)
        except Exception:
            pass
        stage(f"{label} 打开页面检测登录态")
        goto(page, PLATFORM_URLS[key], deadline)

        flags: dict = {}
        unknown_since: float | None = None
        google_clicks = 0
        login_clicks = 0
        # Google 已撞验证码/人工墙时不再走 SSO（避免反复触发），直填表单仍可尝试
        sso_allowed = auto_login and google_state != "manual"
        last_reason = "页面加载中"

        while time.time() < deadline:
            snap = snapshot(page)
            state, reason = classify_platform(key, snap)
            last_reason = reason
            if state == "unknown":
                if unknown_since is None:
                    unknown_since = time.time()
                elif time.time() - unknown_since > 25:
                    return result_entry("unknown", reason)
            else:
                unknown_since = None
            if state == "ready":
                return result_entry("ready", reason)
            if state == "manual":
                return result_entry("manual", reason)

            host = snap.get("host", "")
            if host == "accounts.google.com":
                if not auto_login:
                    return result_entry("needs_login", "已跳转 Google 登录页（未开启自动登录）")
                # 在当前标签上跑 Google 状态机，跳回平台域名即完成，再复检
                plat_hosts = {
                    "flow": {"flow.google.com", "labs.google"},
                    "vids": {"docs.google.com"},
                    "gpt": {"chatgpt.com", "chat.openai.com", "auth.openai.com"},
                    "rh": {"www.runninghub.ai", "runninghub.ai"},
                    "grok": {"grok.com", "www.grok.com", "accounts.x.ai"},
                }[key]
                g = run_google_machine(
                    page, creds, auto_login=True, deadline=deadline,
                    done_hosts=plat_hosts, label=f"{label}·Google",
                )
                if g["state"] == "manual":
                    return result_entry("manual", g["reason"])
                if g["state"] == "needs_login":
                    return result_entry("needs_login", g["reason"])
                page.wait_for_timeout(1800)
                continue

            if state == "needs_login" and not auto_login:
                return result_entry("needs_login", reason)
            if not auto_login:
                # unknown 且不开自动登录：等页面稳定一小段时间后如实报 unknown
                if time.time() + 6 > deadline:
                    return result_entry("unknown", reason)
                page.wait_for_timeout(1500)
                continue

            # ---- 自动登录尝试（每类动作限次，避免死循环） ----
            acted = False
            # 1) 平台自有表单（GPT/RH/Grok）——Google 会话不可用时这是主要路径；
            #    Google 会话可用时优先 SSO（见下），表单只在 SSO 点不到时用。
            # 2) Continue with Google / Google 登录按钮
            if sso_allowed and google_clicks < 2:
                if click_by_text(page, _GOOGLE_SSO_RE, max_len=80) \
                        or click_selector(page, [
                            "button[aria-label*='Google' i]", "a[aria-label*='Google' i]",
                            "[data-provider='google']", "button:has(img[alt*='Google' i])",
                        ]):
                    google_clicks += 1
                    acted = True
                    stage(f"{label} 已点击 Google 登录")
            if not acted and key in PLATFORM_FORM_HOSTS and creds.has_email_password:
                acted = _platform_form_step(page, key, creds, flags)
                if acted and flags.get("submitted_password"):
                    page.wait_for_timeout(3000)
                    snap2 = snapshot(page)
                    if _WRONG_PWD_RE.search(snap2.get("body", "")):
                        return result_entry("manual", f"{label} 平台密码被拒绝，需人工核对")
                    if re.search(r"verification code|验证码|驗證碼|check your email|查看邮箱",
                                 snap2.get("body", ""), re.I) \
                            and classify_platform(key, snap2)[0] != "ready":
                        return result_entry("manual", f"{label} 要求邮箱验证码，需人工处理一次")
            if not acted and login_clicks < 2 and state == "needs_login":
                # 先点「登录」打开登录页/弹窗，下一轮再找 Google 按钮或表单
                if click_by_text(page, _LOGIN_BTN_RE, max_len=30):
                    login_clicks += 1
                    acted = True
                    stage(f"{label} 已打开登录入口")
            if acted:
                page.wait_for_timeout(2400)
                continue

            # 没动作可做：unknown 再等一会，needs_login 且手段用尽就如实返回
            if state == "needs_login":
                if google_state == "manual" and key in ("flow", "vids"):
                    return result_entry("manual", "Google 登录需人工处理，平台登录随之暂停")
                return result_entry("needs_login", reason + "（自动登录未能完成）")
            page.wait_for_timeout(1500)

        # 超时：用最后一次判定收尾（ready/manual 已在循环内返回）
        snap = snapshot(page)
        state, reason = classify_platform(key, snap)
        if state in ("ready", "manual", "needs_login"):
            return result_entry(state, reason)
        return result_entry("unknown", f"{label} 检测超时：{last_reason}")
    finally:
        try:
            page.close()
        except Exception:
            pass


# ---------------------------------------------------------------------------
# 主流程
# ---------------------------------------------------------------------------

def read_credentials() -> Creds:
    """从 stdin 读一行 JSON 凭据。无管道/空行/坏 JSON 一律当无凭据，不报错不回显。"""
    try:
        if sys.stdin is None or sys.stdin.isatty():
            return Creds()
        line = sys.stdin.readline()
    except Exception:
        return Creds()
    if not line or not line.strip():
        return Creds()
    try:
        data = json.loads(line)
    except Exception:
        return Creds()
    if not isinstance(data, dict):
        return Creds()
    creds = Creds(
        email=str(data.get("email") or ""),
        password=str(data.get("password") or ""),
        totp_secret=str(data.get("totpSecret") or data.get("totp_secret")
                        or data.get("twoFactorCode") or ""),
    )
    _register_secret(creds.password)
    _register_secret(creds.totp_secret)
    _register_secret(_extract_totp_secret(creds.totp_secret))
    return creds


def run(args: argparse.Namespace, creds: Creds) -> dict:
    started = time.time()
    global_deadline = started + TOTAL_TIMEOUT_SEC
    platforms = [p for p in args.platform_list if p in PLATFORM_URLS]
    google = result_entry("unknown", "尚未检测")
    results: dict[str, dict] = {p: result_entry("unknown", "尚未检测") for p in platforms}
    auto_login = str(args.auto_login).strip() == "1"

    try:
        from playwright.sync_api import sync_playwright
    except Exception:
        google = result_entry("unknown", "Playwright 未安装，无法后台检测登录态")
        for p in platforms:
            results[p] = result_entry("unknown", "Playwright 未安装，无法后台检测登录态")
        return {"ok": False, "google": google, "platforms": results}

    port = int(args.port or 0)
    if port <= 0:
        # 未给端口时按 profile 路径确定性分配 26000 段（与 Identity Hub 同频段）
        h = hashlib.sha256(
            f"{args.user_data_dir}|{args.profile_dir}".encode("utf-8", "ignore")
        ).hexdigest()
        port = 26000 + (int(h[:6], 16) % 1000)

    stage("连接沙盒浏览器（CDP）")
    cdp_url = ensure_chrome_cdp(
        port, args.user_data_dir, args.profile_dir or "Default",
        args.browser, args.browser_exe or "",
    )

    with sync_playwright() as pw:
        browser = pw.chromium.connect_over_cdp(cdp_url)
        ctx = browser.contexts[0] if browser.contexts else browser.new_context()
        try:
            ctx.add_init_script(STEALTH_INIT_SCRIPT)
        except Exception:
            pass

        # ---- 1) Google 会话 ----
        g_deadline = min(global_deadline - 10, started + GOOGLE_PHASE_BUDGET_SEC)
        if platforms:
            # 给每个平台至少留一点时间
            g_deadline = min(g_deadline, global_deadline - 12 * len(platforms))
        g_deadline = max(g_deadline, time.time() + 15)
        page = ctx.new_page()
        try:
            page.set_default_timeout(5000)
            try:
                page.add_init_script(STEALTH_INIT_SCRIPT)
            except Exception:
                pass
            stage("Google 打开账号页检测会话")
            goto(page, "https://accounts.google.com/", g_deadline)
            # auto-login 但完全没凭据时仍可走选号页（会话可能可恢复）；状态机内部会
            # 在缺邮箱/密码处如实返回 needs_login，不会乱点。
            google = run_google_machine(
                page, creds, auto_login=auto_login, deadline=g_deadline, label="Google",
            )
        except Exception as exc:
            google = result_entry("unknown", f"Google 检测异常：{sanitize(exc, 120)}")
        finally:
            try:
                page.close()
            except Exception:
                pass
        stage(f"Google 结果：{google['state']}")

        # ---- 2) 逐平台检测（独立 try，互不影响） ----
        for key in platforms:
            remaining = global_deadline - time.time()
            if remaining < 8:
                results[key] = result_entry("unknown", "总超时预算不足，未检测")
                continue
            p_deadline = time.time() + min(PLATFORM_PHASE_BUDGET_SEC, remaining - 2)
            try:
                results[key] = check_platform(
                    ctx, key, creds, auto_login=auto_login,
                    google_state=google["state"], deadline=p_deadline,
                )
            except Exception as exc:
                results[key] = result_entry(
                    "unknown", f"{PLATFORM_LABELS[key]} 检测异常：{sanitize(exc, 120)}")
            stage(f"{PLATFORM_LABELS[key]} 结果：{results[key]['state']}")

    ok = google["state"] == "ready" and all(
        results[p]["state"] == "ready" for p in platforms
    )
    return {"ok": ok, "google": google, "platforms": results}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="账号后台登录检测/自动登录执行器")
    parser.add_argument("--user-data-dir", required=True, help="沙盒 Chrome User Data 目录")
    parser.add_argument("--profile-dir", default="Default", help="Profile 目录名")
    parser.add_argument("--port", type=int, default=0, help="CDP 调试端口")
    parser.add_argument("--browser", default="chrome",
                        choices=["chrome", "edge", "brave"], help="浏览器类型")
    parser.add_argument("--browser-exe", default="", help="浏览器可执行文件路径（可选）")
    parser.add_argument("--platforms", default="",
                        help="逗号分隔子集：flow,vids,gpt,rh,grok")
    parser.add_argument("--auto-login", default="0", choices=["0", "1"],
                        help="1=掉登录自动填表重登，0=只检测")
    args = parser.parse_args(argv)
    args.platform_list = [
        p.strip().lower() for p in str(args.platforms or "").split(",") if p.strip()
    ]

    # 守卫先行：非工作台调度直接拒绝（与其它 runner 一致），不读凭据
    require_workbench_execution("账号后台登录检测/自动登录")

    creds = read_credentials()
    try:
        payload = run(args, creds)
    except Exception as exc:
        reason = f"执行器异常：{sanitize(exc, 140)}"
        payload = {
            "ok": False,
            "google": result_entry("unknown", reason),
            "platforms": {
                p: result_entry("unknown", reason)
                for p in args.platform_list if p in PLATFORM_URLS
            },
        }
    print("ACCOUNT_LOGIN_RESULT_JSON:" + json.dumps(payload, ensure_ascii=False), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
