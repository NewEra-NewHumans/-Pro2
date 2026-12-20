from __future__ import annotations

import argparse
import json
import math
import os
import random
import re
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

sys.pycache_prefix = str(Path(__file__).resolve().parent.parent / ".runtime" / "__pycache__")

from playwright.sync_api import sync_playwright, Page, BrowserContext

from config import (
    BROWSER_PROFILE_DIR,
    CHROME_EXECUTABLE,
    USER_CONFIG_FILE,
    WORKFLOW_ROOT,
    WORKFLOW_ROOT as ROOT_DIR,
    set_ai_engine_active,
    sync_ai_settings_patch,
)
from workbench_gate import require_workbench_execution
import runner_status
try:
    from web_self_heal import smart_click as _self_heal_click, sweep_popups as _sweep_popups
except Exception:
    _self_heal_click = None
    _sweep_popups = None

DEFAULT_CDP_PORT = 9222
# 工作台传了 --status-file 才有：进度、项目网址和结果都写进去，工作台重启后照着它接着等
_STATUS_FILE: Path | None = None
_STATUS: dict = {}


def report_status(**fields) -> None:
    if _STATUS_FILE is not None:
        _STATUS.update(fields)
        runner_status.write_status(_STATUS_FILE, _STATUS)


FLOW_HOME_URL = "https://flow.google.com/?pli=1"

# ==============================================================================
#  Google Flow · reCAPTCHA Enterprise 防风控隐身与拟人交互引擎 (Anti-Detect Engine)
# ==============================================================================

STEALTH_INIT_SCRIPT = """
(() => {
    try {
        Object.defineProperty(navigator, 'webdriver', {
            get: () => undefined,
            configurable: true
        });
    } catch (e) {}

    // 抹除 Chrome DevTools / Playwright 遗留的 cdc_ 变量
    try {
        for (const k of Object.keys(window)) {
            if (/^cdc_|^__playwright|^__pw_/i.test(k)) {
                try { delete window[k]; } catch (e) {}
            }
        }
    } catch (e) {}

    // 锁定页面可见性状态为 visible，防止窗口位于后台时被 reCAPTCHA Enterprise 降权到 0.1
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

    // 全局静音锁：彻底禁止 Flow 页面内的视频/音频发出背景声音，但不改动任何 DOM 结构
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


def resolve_browser_executable(browser_type: str = "chrome", browser_exe: str | None = None) -> str:
    """根据浏览器类型解析本机可执行文件路径（支持 chrome / edge / brave / firefox）"""
    if browser_exe and Path(browser_exe).exists():
        return str(browser_exe)
    bt = str(browser_type or "chrome").strip().lower()
    if bt == "edge":
        cands = [
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
            os.path.join(os.environ.get("LOCALAPPDATA", ""), r"Microsoft\Edge\Application\msedge.exe"),
        ]
        for c in cands:
            if c and Path(c).exists():
                return c
    elif bt == "brave":
        cands = [
            r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe",
            r"C:\Program Files (x86)\BraveSoftware\Brave-Browser\Application\brave.exe",
            os.path.join(os.environ.get("LOCALAPPDATA", ""), r"BraveSoftware\Brave-Browser\Application\brave.exe"),
        ]
        for c in cands:
            if c and Path(c).exists():
                return c
    elif bt == "firefox":
        cands = [
            r"C:\Program Files\Mozilla Firefox\firefox.exe",
            r"C:\Program Files (x86)\Mozilla Firefox\firefox.exe",
            os.path.join(os.environ.get("LOCALAPPDATA", ""), r"Mozilla Firefox\firefox.exe"),
        ]
        for c in cands:
            if c and Path(c).exists():
                return c
    return CHROME_EXECUTABLE


def _copy_file_safe(src: Path, dst: Path) -> None:
    if not src.exists() or not src.is_file():
        return
    dst.parent.mkdir(parents=True, exist_ok=True)
    try:
        shutil.copy2(src, dst)
        return
    except Exception:
        pass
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


def _is_system_default_browser_user_data(user_data_dir: str) -> bool:
    norm = str(Path(user_data_dir).resolve()).lower().replace("/", "\\")
    return (
        norm.endswith("\\google\\chrome\\user data")
        or norm.endswith("\\microsoft\\edge\\user data")
        or norm.endswith("\\bravesoftware\\brave-browser\\user data")
    )


def _prepare_flow_shadow_user_data_dir(browser_type: str, src_user_data_dir: str, profile_dir: str) -> str:
    """
    Chrome 136+ 禁止在系统默认 User Data 上开启远程调试端口，且日常 Chrome 运行时会锁死该目录。
    将目标分身的 Local State + Cookies + Storage 静默同步到 .runtime/flow_shadow/<bt>_<profile>/，
    实现无需关闭日常浏览器、也不碰 9222 生图浏览器，直接在后台静默拉起同一登录态。
    """
    bt = re.sub(r"[^a-z0-9_-]+", "_", str(browser_type or "chrome").lower())
    pd_name = str(profile_dir or "Default").strip() or "Default"
    pd_safe = re.sub(r"[^a-zA-Z0-9_-]+", "_", pd_name)
    shadow_root = WORKFLOW_ROOT / ".runtime" / "flow_shadow" / f"{bt}_{pd_safe}"
    shadow_root.mkdir(parents=True, exist_ok=True)

    # 若专属影子分身中已经登录过（Cookies 库大于 28KB），绝不拿可能被锁住的系统默认目录覆盖它
    existing_cookies = shadow_root / pd_name / "Network" / "Cookies"
    if existing_cookies.exists():
        try:
            if existing_cookies.stat().st_size > 28 * 1024:
                return str(shadow_root)
        except Exception:
            pass

    src_root = Path(src_user_data_dir)
    if not src_root.exists():
        return str(shadow_root)

    _copy_file_safe(src_root / "Local State", shadow_root / "Local State")
    src_prof = src_root / pd_name
    dst_prof = shadow_root / pd_name
    if src_prof.exists():
        dst_prof.mkdir(parents=True, exist_ok=True)
        for rel_file in (
            Path("Preferences"),
            Path("Secure Preferences"),
            Path("Network") / "Cookies",
            Path("Network") / "Cookies-journal",
            Path("Cookies"),
            Path("Cookies-journal"),
        ):
            _copy_file_safe(src_prof / rel_file, dst_prof / rel_file)
        for rel_dir in ("Local Storage", "Session Storage"):  # 安全：不复制 Web Data/IndexedDB，减少登录态副本面
            _copy_dir_safe(src_prof / rel_dir, dst_prof / rel_dir)
    return str(shadow_root)


def compute_profile_cdp_port(browser_type: str = "chrome", profile_dir: str | None = None) -> int:
    """为每个 Flow 浏览器分身分配专属频段内的独立确定性 CDP 端口（21000~21999，由 port_bands.json 统一管理，永不碰 9222）。"""
    try:
        from sandbox_registry import allocate_account_port
        return allocate_account_port("flow", profile_dir or "Default", browser_type or "chrome")
    except Exception:
        key = f"flow::{str(browser_type or 'chrome').strip().lower()}::{str(profile_dir or 'Default').strip()}"
        h = 0
        for ch in key:
            h = (h * 31 + ord(ch)) & 0x7FFFFFFF
        return 21001 + (h % 999)


def ensure_stealth_chrome_cdp(
    port: int = DEFAULT_CDP_PORT,
    user_data_dir: str | Path | None = None,
    profile_dir: str | None = None,
    browser_type: str = "chrome",
    browser_exe: str | None = None,
) -> str:
    """
    确保带反自动化检测参数 (--disable-blink-features=AutomationControlled) 与全局静音 (--mute-audio) 的
    原生 Chromium 系浏览器（Chrome / Edge / Brave）已启动并监听指定 CDP 端口（默认 9222）。
    """
    cdp_url = f"http://127.0.0.1:{port}"
    try:
        urllib.request.urlopen(f"{cdp_url}/json/version", timeout=1.5)
        return cdp_url
    except Exception:
        pass

    exe_path = resolve_browser_executable(browser_type, browser_exe)
    target_user_data = str(user_data_dir or BROWSER_PROFILE_DIR)
    if _is_system_default_browser_user_data(target_user_data):
        target_user_data = _prepare_flow_shadow_user_data_dir(browser_type, target_user_data, profile_dir or "Default")

    # 若目标独立隔离目录已有正在运行的调试浏览器（DevToolsActivePort），直接复用其真实端口，免报 FLOW_CDP_BUSY
    try:
        dt_file = Path(target_user_data) / "DevToolsActivePort"
        if dt_file.exists():
            first_line = dt_file.read_text(encoding="utf-8", errors="ignore").splitlines()[0].strip()
            if first_line.isdigit():
                live_url = f"http://127.0.0.1:{first_line}"
                urllib.request.urlopen(f"{live_url}/json/version", timeout=1.2)
                return live_url
    except Exception:
        pass
    cmd = [
        exe_path,
        f"--remote-debugging-port={port}",
        "--remote-debugging-address=127.0.0.1",
        f"--user-data-dir={target_user_data}",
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
    hub_proxy = (os.environ.get("H3_IDENTITY_HUB_PROXY") or "").strip()
    if hub_proxy:
        cmd.append(f"--proxy-server={hub_proxy}")
    if profile_dir:
        cmd.append(f"--profile-directory={profile_dir}")
    cmd.append(FLOW_HOME_URL)

    popen_kwargs: dict = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    if os.name == "nt":
        si = subprocess.STARTUPINFO()
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si.wShowWindow = 7  # SW_SHOWMINNOACTIVE: 后台静默启动，不弹窗、不抢焦点
        popen_kwargs["startupinfo"] = si

    subprocess.Popen(cmd, **popen_kwargs)
    for _ in range(18):
        time.sleep(0.8)
        try:
            urllib.request.urlopen(f"{cdp_url}/json/version", timeout=1)
            return cdp_url
        except Exception:
            pass
    bt_label = {"chrome": "Chrome", "edge": "Edge", "brave": "Brave"}.get(str(browser_type or "chrome").lower(), "浏览器")
    raise RuntimeError(
        f"FLOW_CDP_BUSY: 无法连接 {bt_label} 分身 [{profile_dir or 'Default'}] 的调试端口 ({port})。"
        f"通常是因为普通模式下的 {bt_label} 正在占用该用户目录，请先关闭该 {bt_label} 窗口（或改用 Edge/Brave 独立浏览器分身）后重试。"
    )


def fetch_and_report_live_flow_quota(page: Page, profile_dir: str = "", browser_type: str = "chrome") -> dict | None:
    """在已登录的 flow.google.com 页面内顺手同源查询实时剩余点数与会员档位，并回传工作台。"""
    try:
        info = page.evaluate(
            """async () => {
                try {
                    let html = document.documentElement.innerHTML || "";
                    let atM = html.match(/"SNlM0e"\\s*:\\s*"([^"]+)"/);
                    if (!atM) {
                        const r0 = await fetch("https://flow.google.com/?pli=1", { credentials: "include" });
                        html = await r0.text();
                        atM = html.match(/"SNlM0e"\\s*:\\s*"([^"]+)"/);
                    }
                    if (!atM || !atM[1]) return null;
                    const blM = html.match(/"cfb2h"\\s*:\\s*"([^"]+)"/);
                    const sidM = html.match(/"FdrFJe"\\s*:\\s*"([^"]+)"/);
                    const emM = html.match(/"oPEP7c"\\s*:\\s*"([^"@]+@[^"]+)"/) || html.match(/([a-zA-Z0-9._%+-]+@gmail\\.com)/i);
                    const params = new URLSearchParams();
                    params.set("f.req", JSON.stringify([[["nzlxg", "[]", null, "generic"]]]));
                    params.set("at", atM[1]);
                    const u = "/_/AiSandboxAngularFrontend/data/batchexecute?rpcids=nzlxg&source-path=%2F&bl="
                        + encodeURIComponent(blM ? blM[1] : "boq_labs-ai-sandbox-frontend_20261104.10_p1")
                        + "&f.sid=" + encodeURIComponent(sidM ? sidM[1] : "")
                        + "&hl=zh-CN&rt=c";
                    const r = await fetch(u, {
                        method: "POST",
                        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
                        body: params.toString(),
                        credentials: "include",
                    });
                    const txt = await r.text();
                    const m = txt.match(/\\["wrb\\.fr"\\s*,\\s*"nzlxg"\\s*,\\s*"((?:\\\\.|[^"\\\\])*)"/);
                    if (!m || !m[1]) return null;
                    const arr = JSON.parse(JSON.parse('"' + m[1] + '"'));
                    const credits = typeof arr[0] === "number" ? Number(arr[0]) : 0;
                    const tier = arr[3] === 3 ? "ULTRA" : arr[3] === 2 ? "PRO" : "NORMAL";
                    const email = emM && emM[1] ? emM[1].toLowerCase() : "";
                    return { email, tier, credits };
                } catch (e) {
                    return null;
                }
            }"""
        )
        if isinstance(info, dict) and info.get("credits") is not None:
            payload = {
                "profileDir": profile_dir or "",
                "browserType": browser_type or "chrome",
                "email": info.get("email") or "",
                "tier": info.get("tier") or "NORMAL",
                "credits": int(info.get("credits") or 0),
                "ts": int(time.time() * 1000),
            }
            try:
                req = urllib.request.Request(
                    "http://127.0.0.1:18923/api/flow-sync",
                    data=json.dumps(payload).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                urllib.request.urlopen(req, timeout=2)
            except Exception:
                pass
            return payload
    except Exception:
        pass
    return None


def inject_cookies_into_context(ctx: BrowserContext, cookie_header: str):
    """当使用导入的 Flow Cookie 成品号时，将 Cookie 键值对安全写入当前浏览器上下文"""
    if not cookie_header:
        return
    raw = re.sub(r"^Cookie\s*:\s*", "", cookie_header.strip(), flags=re.I)
    cookies_to_add = []
    for part in raw.split(";"):
        part = part.strip()
        if not part or "=" not in part:
            continue
        k, v = part.split("=", 1)
        k, v = k.strip(), v.strip()
        if not k or not v or "<chrome" in v:
            continue
        domain = "flow.google.com" if "OSID" in k else ".google.com"
        cookies_to_add.append(
            {
                "name": k,
                "value": v,
                "domain": domain,
                "path": "/",
                "secure": True,
                "sameSite": "None" if k.startswith("__Secure-3P") else "Lax",
            }
        )
    if cookies_to_add:
        try:
            ctx.add_cookies(cookies_to_add)
        except Exception:
            pass


def human_sleep(min_sec: float = 0.35, max_sec: float = 0.85):
    """随机人类思考停顿"""
    time.sleep(random.uniform(min_sec, max_sec))


def human_bezier_move(page: Page, target_x: float, target_y: float, steps: int = 18):
    """
    沿三阶贝塞尔曲线模拟真人手部微抖动与加减速移动鼠标，
    养高 Google reCAPTCHA Enterprise 的行为传感器评分。
    """
    start_x = getattr(page, "_last_mouse_x", random.uniform(320, 780))
    start_y = getattr(page, "_last_mouse_y", random.uniform(220, 520))

    ctrl1_x = start_x + (target_x - start_x) * random.uniform(0.2, 0.45) + random.uniform(-45, 45)
    ctrl1_y = start_y + (target_y - start_y) * random.uniform(0.15, 0.4) + random.uniform(-45, 45)
    ctrl2_x = start_x + (target_x - start_x) * random.uniform(0.55, 0.85) + random.uniform(-30, 30)
    ctrl2_y = start_y + (target_y - start_y) * random.uniform(0.6, 0.85) + random.uniform(-30, 30)

    for i in range(1, steps + 1):
        t = i / steps
        # Ease-in-out 速度曲线
        t_ease = t * t * (3 - 2 * t)
        u = 1 - t_ease
        x = (
            (u**3) * start_x
            + 3 * (u**2) * t_ease * ctrl1_x
            + 3 * u * (t_ease**2) * ctrl2_x
            + (t_ease**3) * target_x
            + random.uniform(-1.2, 1.2)
        )
        y = (
            (u**3) * start_y
            + 3 * (u**2) * t_ease * ctrl1_y
            + 3 * u * (t_ease**2) * ctrl2_y
            + (t_ease**3) * target_y
            + random.uniform(-1.2, 1.2)
        )
        page.mouse.move(x, y)
        time.sleep(random.uniform(0.008, 0.022))

    page._last_mouse_x = target_x
    page._last_mouse_y = target_y


def human_click_locator(page: Page, locator, pause_after: tuple[float, float] = (0.35, 0.75)):
    """先用贝塞尔曲线把鼠标滑到目标元素中心随机偏移位置，再模拟真人按压时长 (65~135ms) 点击"""
    box = locator.bounding_box(timeout=8000)
    if box and box["width"] > 2 and box["height"] > 2:
        tx = box["x"] + box["width"] * random.uniform(0.32, 0.68)
        ty = box["y"] + box["height"] * random.uniform(0.32, 0.68)
        human_bezier_move(page, tx, ty, steps=random.randint(14, 24))
        time.sleep(random.uniform(0.08, 0.22))
        page.mouse.down()
        time.sleep(random.uniform(0.065, 0.135))
        page.mouse.up()
    else:
        locator.click()
    human_sleep(*pause_after)


def warmup_recaptcha_enterprise(page: Page):
    """在点击生成按钮前做一次轻微的真人浏览晃动与滚轮微调，确保 reCAPTCHA Enterprise token 拿到高分"""
    for _ in range(2):
        rx = random.uniform(360, 860)
        ry = random.uniform(240, 540)
        human_bezier_move(page, rx, ry, steps=random.randint(12, 18))
        time.sleep(random.uniform(0.15, 0.35))


def detect_abnormal_activity_error(page: Page) -> bool:
    """检测页面上是否出现了『偵測到異常活動 / 检测到异常活动 / Unusual activity』风控警告"""
    try:
        has_err = page.evaluate(
            """() => {
                const txt = document.body ? document.body.innerText : '';
                return /偵測到異常活動|检测到异常活动|unusual activity|瀏覽器擴充功能會修改網頁|浏览器扩展程序会修改网页/i.test(txt);
            }"""
        )
        return bool(has_err)
    except Exception:
        return False


def clear_flow_site_storage_keep_cookies(page: Page):
    """当遭遇异常活动警告时，自动清空当前页面的 localStorage / sessionStorage / IndexedDB 污染状态（保留登录 Cookie）"""
    try:
        page.evaluate(
            """async () => {
                try { localStorage.clear(); } catch (e) {}
                try { sessionStorage.clear(); } catch (e) {}
                try {
                    if (window.indexedDB && indexedDB.databases) {
                        const dbs = await indexedDB.databases();
                        for (const db of dbs) {
                            if (db.name) indexedDB.deleteDatabase(db.name);
                        }
                    }
                } catch (e) {}
            }"""
        )
    except Exception:
        pass


def _unprotect_cookie(stored: str) -> str:
    """SEC-261107: 工作台把 Google 登录 Cookie 用 Windows DPAPI 加密落盘（"dpapi:<hex>"），这里解开。
    明文（旧文件 / macOS）原样返回；解不开返回空串，交给浏览器分身里已有的登录态。"""
    s = str(stored or "").strip()
    if not s.startswith("dpapi:"):
        return s
    if os.name != "nt":
        return ""
    try:
        blob = bytes.fromhex(s[6:])
    except ValueError:
        return ""
    try:
        import ctypes
        from ctypes import wintypes

        class DATA_BLOB(ctypes.Structure):
            _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]

        buf = ctypes.create_string_buffer(blob, len(blob))
        inp = DATA_BLOB(len(blob), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char)))
        out = DATA_BLOB()
        if ctypes.windll.crypt32.CryptUnprotectData(ctypes.byref(inp), None, None, None, None, 0, ctypes.byref(out)):
            try:
                raw = ctypes.string_at(out.pbData, out.cbData)
            finally:
                ctypes.windll.kernel32.LocalFree(out.pbData)
            return raw.decode("utf-16-le").strip()
    except Exception:
        pass
    # 兜底：用与工作台相同的 PowerShell SecureString 方式解密（密文走标准输入，不进命令行）
    try:
        ps = (
            "$h = [Console]::In.ReadToEnd().Trim(); $sec = ConvertTo-SecureString $h; "
            "$b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec); "
            "$p = [Runtime.InteropServices.Marshal]::PtrToStringUni($b); "
            "[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b); "
            "[Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($p)))"
        )
        r = subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", ps],
            input=s[6:], capture_output=True, text=True, timeout=10,
        )
        if r.returncode == 0 and r.stdout.strip():
            import base64
            return base64.b64decode(r.stdout.strip()).decode("utf-8").strip()
    except Exception:
        pass
    return ""


def sync_credits_after_generation(page: Page, profile_dir: str | None = None) -> dict | None:
    """生成完成后在关掉标签页前，同源静默查询最新剩余积分 (nzlxg) 并回传给 H3 Studio Pro 本地同步服务 (127.0.0.1:18923)"""
    try:
        live_info = page.evaluate(
            """async () => {
                try {
                    let html = document.documentElement.innerHTML || "";
                    let atM = html.match(/"SNlM0e"\\s*:\\s*"([^"]+)"/);
                    if (!atM) {
                        const r0 = await fetch("https://flow.google.com/?pli=1", { credentials: "include" });
                        html = await r0.text();
                        atM = html.match(/"SNlM0e"\\s*:\\s*"([^"]+)"/);
                    }
                    if (!atM || !atM[1]) return null;
                    const blM = html.match(/"cfb2h"\\s*:\\s*"([^"]+)"/);
                    const sidM = html.match(/"FdrFJe"\\s*:\\s*"([^"]+)"/);
                    const emM = html.match(/"oPEP7c"\\s*:\\s*"([^"@]+@[^"]+)"/) || html.match(/([a-zA-Z0-9._%+-]+@gmail\\.com)/i);
                    const params = new URLSearchParams();
                    params.set("f.req", JSON.stringify([[["nzlxg", "[]", null, "generic"]]]));
                    params.set("at", atM[1]);
                    const u = "/_/AiSandboxAngularFrontend/data/batchexecute?rpcids=nzlxg&source-path=%2F&bl=" +
                        encodeURIComponent(blM ? blM[1] : "boq_labs-ai-sandbox-frontend_20261104.10_p1") +
                        "&f.sid=" + encodeURIComponent(sidM ? sidM[1] : "") + "&hl=zh-CN&rt=c";
                    const r = await fetch(u, {
                        method: "POST",
                        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
                        body: params.toString(),
                        credentials: "include"
                    });
                    const txt = await r.text();
                    const m = txt.match(/\\["wrb\\.fr"\\s*,\\s*"nzlxg"\\s*,\\s*"((?:\\\\.|[^"\\\\])*)"/);
                    if (!m || !m[1]) return null;
                    const arr = JSON.parse(JSON.parse('"' + m[1] + '"'));
                    const credits = typeof arr[0] === "number" ? Number(arr[0]) : 0;
                    const tier = arr[3] === 3 ? "ULTRA" : arr[3] === 2 ? "PRO" : "NORMAL";
                    const email = emM && emM[1] ? emM[1].toLowerCase() : "";
                    return { email, tier, credits };
                } catch (e) {
                    return null;
                }
            }"""
        )
        if live_info and isinstance(live_info, dict) and live_info.get("credits") is not None:
            payload = {
                "email": live_info.get("email") or "",
                "tier": live_info.get("tier") or "NORMAL",
                "credits": int(live_info["credits"]),
                "profileDir": profile_dir or "",
                "ts": int(time.time() * 1000),
            }
            req = urllib.request.Request(
                "http://127.0.0.1:18923/api/flow-sync",
                data=json.dumps(payload).encode("utf-8"),
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            try:
                urllib.request.urlopen(req, timeout=2.5)
            except Exception:
                pass
            return payload
    except Exception:
        pass
    return None


FLOW_NEW_PROJECT_SEL = (
    "button:has-text('新建项目'), button:has-text('New project'), "
    "button:has-text('新增專案'), button:has-text('建立專案'), button:has-text('新建專案'), "
    "button:has-text('Create project')"
)


def try_enter_flow_from_landing(page: Page) -> bool:
    """已登录用户打开 Flow 首页时偶尔会先落在中/繁/英文营销落地页或首次条款/引导确认框，自动点进去进入工作台"""
    clicked_any = False
    try:
        for _ in range(3):
            if page.locator("div.ProseMirror").count() > 0:
                return clicked_any
            if page.locator(FLOW_NEW_PROJECT_SEL).count() > 0:
                return clicked_any

            # 1) 放行首次进入 Flow 时的服务条款 / 引导确认弹窗（含简中、繁中、英文）
            consent_sel = (
                "button:has-text('同意并继续'), button:has-text('同意並繼續'), "
                "button:has-text('同意'), button:has-text('我知道了'), button:has-text('我瞭解了'), button:has-text('了解了'), "
                "button:has-text('I agree'), button:has-text('Agree'), button:has-text('Accept'), "
                "button:has-text('Got it'), button:has-text('Continue'), button:has-text('继续'), button:has-text('繼續'), "
                "button:has-text('Skip'), button:has-text('跳过'), button:has-text('跳過'), "
                "button:has-text('Close'), button:has-text('Dismiss'), button:has-text('关闭'), button:has-text('關閉')"
            )
            cbtn = page.locator(consent_sel).first
            if cbtn.count() > 0 and cbtn.is_visible():
                try:
                    cbtn.click(timeout=4000)
                    page.wait_for_timeout(1800)
                    clicked_any = True
                    continue
                except Exception:
                    pass

            # 2) 穿透简中/繁中/英文 Flow 营销落地页入口按钮
            landing_sel = (
                "button:has-text('使用 Flow 创作'), a:has-text('使用 Flow 创作'), "
                "button:has-text('使用 Flow 創作'), a:has-text('使用 Flow 創作'), "
                "button:has-text('开始创作'), a:has-text('开始创作'), "
                "button:has-text('開始創作'), a:has-text('開始創作'), "
                "button:has-text('立即体验'), a:has-text('立即体验'), "
                "button:has-text('立即體驗'), a:has-text('立即體驗'), "
                "button:has-text('进入 Flow'), a:has-text('进入 Flow'), "
                "button:has-text('進入 Flow'), a:has-text('進入 Flow'), "
                "button:has-text('打开 Flow'), a:has-text('打开 Flow'), "
                "button:has-text('開啟 Flow'), a:has-text('開啟 Flow'), "
                "button:has-text('开始使用'), a:has-text('开始使用'), "
                "button:has-text('開始使用'), a:has-text('開始使用'), "
                "button:has-text('Create with Flow'), a:has-text('Create with Flow'), "
                "button:has-text('Start creating'), a:has-text('Start creating'), "
                "button:has-text('Try Flow'), a:has-text('Try Flow'), "
                "button:has-text('Get started'), a:has-text('Get started'), "
                "a[href*='/fx/tools/flow'], a[href*='/project']"
            )
            btn = page.locator(landing_sel).first
            if btn.count() > 0 and btn.is_visible():
                print("[Flow] 检测到 Flow 欢迎落地页按钮，尝试自动点击进入工作台...")
                try:
                    btn.click(timeout=5000)
                    page.wait_for_timeout(4500)
                    clicked_any = True
                    continue
                except Exception:
                    break
            break
    except Exception:
        pass
    return clicked_any


def detect_flow_cookie_expired(page: Page) -> str:
    """检测当前页面是否因 Google Flow Cookies 过期/未登录而停留在登录页或未登录落地页。命中则返回原因说明，否则返回空字符串。"""
    try:
        cur_url = (page.url or "").lower()
    except Exception:
        cur_url = ""

    if any(k in cur_url for k in ("accounts.google.com", "servicelogin", "/signin", "consent.google.com", "myaccount.google.com")):
        return f"当前页面已跳转至登录/验证页 ({cur_url[:80]})"

    try:
        has_editor = page.locator("div.ProseMirror").count() > 0
        has_new_btn = page.locator(FLOW_NEW_PROJECT_SEL).count() > 0
        if has_editor or has_new_btn:
            return ""

        sign_in_sel = (
            "a:has-text('Sign in'), button:has-text('Sign in'), "
            "a:has-text('登录'), button:has-text('登录'), "
            "a:has-text('登入'), button:has-text('登入')"
        )
        if page.locator(sign_in_sel).count() > 0:
            return "页面显示未登录/登录入口，未进入 Flow 工作台"

        body_txt = (page.locator("body").inner_text(timeout=2000) or "")[:800].lower()
        if any(k in body_txt for k in ("sign in to continue", "choose an account", "登录以继续", "选择账号", "verify it's you", "验证是您本人")):
            return "Google 要求重新登录或身份验证"
    except Exception:
        pass
    return ""


def open_fresh_flow_project(page: Page) -> str:
    """回到 Google Flow 首页并新建一个干净的 Project，避免旧项目里的失败记录污染上下文"""
    page.goto(FLOW_HOME_URL, wait_until="domcontentloaded")
    page.wait_for_timeout(5000)

    try_enter_flow_from_landing(page)

    expired_reason = detect_flow_cookie_expired(page)
    if expired_reason:
        raise RuntimeError(f"FLOW_COOKIE_EXPIRED: Google Flow Cookies 已过期或未登录（{expired_reason}），请在工作台账号管理中重新登录并更新 Cookies")

    warmup_recaptcha_enterprise(page)

    dismiss_flow_blocking_overlay(page, allow_backdrop_click=True, only_blurred=False)

    new_btn = page.locator(FLOW_NEW_PROJECT_SEL).first
    try:
        new_btn.wait_for(state="visible", timeout=20000)
        human_click_locator(page, new_btn, pause_after=(4.0, 5.5))
    except Exception:
        if try_enter_flow_from_landing(page):
            dismiss_flow_blocking_overlay(page, allow_backdrop_click=True, only_blurred=False)
            try:
                new_btn.wait_for(state="visible", timeout=10000)
                human_click_locator(page, new_btn, pause_after=(4.0, 5.5))
            except Exception:
                pass
        expired_reason = detect_flow_cookie_expired(page)
        if expired_reason:
            raise RuntimeError(f"FLOW_COOKIE_EXPIRED: Google Flow Cookies 已过期或未登录（{expired_reason}），请在工作台账号管理中重新登录并更新 Cookies")

    try:
        page.locator("div.ProseMirror").first.wait_for(state="visible", timeout=25000)
    except Exception:
        expired_reason = detect_flow_cookie_expired(page)
        if expired_reason:
            raise RuntimeError(f"FLOW_COOKIE_EXPIRED: Google Flow Cookies 已过期或未登录（{expired_reason}），请在工作台账号管理中重新登录并更新 Cookies")
        cur_url = ""
        cur_title = ""
        vis_btns = []
        try:
            cur_url = page.url or ""
            cur_title = page.title() or ""
            dbg_png = ROOT_DIR / ".runtime" / "flow_timeout_debug.png"
            dbg_png.parent.mkdir(parents=True, exist_ok=True)
            page.screenshot(path=str(dbg_png), full_page=False)
            raw_btns = page.locator("button:visible").all_inner_texts()[:8]
            vis_btns = [b.strip().replace("\n", " ")[:24] for b in raw_btns if b and b.strip()]
        except Exception:
            pass
        btn_hint = f" · 可见按钮: {', '.join(vis_btns[:5])}" if vis_btns else ""
        raise RuntimeError(
            f"FLOW_UI_TIMEOUT: 未能进入 Flow 创作界面（URL: {cur_url or '未知'} · 标题: {cur_title or '无'}{btn_hint}）"
        )
    return page.url


def configure_flow_generation_settings(
    page: Page,
    media_type: str = "video",  # "video" | "image"
    ref_mode: str = "ingredients",  # "ingredients" (素材) | "frames" (帧)
    aspect_ratio: str = "9:16",  # "9:16" | "16:9"
    model_label: str = "Omni 1.2 Flash",
    resolution: str = "720p",  # "720p" | "360p"
    duration_sec: int = 8,
    batch_count: int = 1,
):
    """通过拟人点击配置 Google Flow 底部触发器面板（视频/图片、素材/首尾帧、比例、模型、分辨率、时长、条数）"""
    page.locator("div.ProseMirror").first.wait_for(state="visible", timeout=15000)
    dismiss_flow_blocking_overlay(page, allow_backdrop_click=True, only_blurred=False)

    # 优先检测底部经典/新版直出创作栏里的模型胶囊按钮（如「Nano Banana 2.1 x2」「Veo」「Omni」「设置触发器」）；
    # 注意：绝不能误点右侧对话区里的预设建议气泡（如「使用 Omni 编辑视频」），必须限定在输入框下方/同行且排除建议气泡！
    trig = None
    pm_box = None
    try:
        pm_box = page.locator("div.ProseMirror").first.bounding_box()
    except Exception:
        pm_box = None
    for sel in [
        "button[aria-label='设置触发器']:visible",
        "button[aria-label*='設定']:visible",
        "button[aria-label*='Settings']:visible",
        "button:has-text('Nano Banana'):visible",
        "button:has-text('Veo'):visible",
        "button:has-text('Omni'):visible",
        "button:has-text('Imagen'):visible",
    ]:
        cand = page.locator(sel)
        cnt = cand.count()
        for idx in range(cnt - 1, -1, -1):
            el = cand.nth(idx)
            try:
                if not el.is_visible():
                    continue
                txt = (el.inner_text() or "").strip()
                # 排除对话区预设建议气泡（例如「使用 Omni 编辑视频」「Use Omni to edit」）
                if any(k in txt for k in ("使用 Omni", "编辑视频", "編輯影片", "Use Omni", "Edit video")):
                    continue
                # 若能拿到输入框坐标，老版模型触发器一定在输入框附近（Y 坐标差 <= 140px）
                if pm_box:
                    eb = el.bounding_box()
                    if not eb or abs(eb["y"] - pm_box["y"]) > 140:
                        continue
                trig = el
                break
            except Exception:
                continue
        if trig is not None:
            break
    if trig is None:
        return False
    human_click_locator(page, trig, pause_after=(0.6, 1.0))

    overlay = page.locator(".cdk-overlay-container")
    scope = overlay if overlay.count() > 0 else page

    if media_type == "image":
        img_tab = scope.locator("button:has-text('图片'):visible, [role='tab']:has-text('图片'):visible, button:has-text('圖片'):visible, [role='tab']:has-text('圖片'):visible, button:has-text('Image'):visible").first
        if img_tab.count() > 0 and img_tab.is_visible():
            human_click_locator(page, img_tab, pause_after=(0.4, 0.7))
        if model_label:
            try:
                cur_scope_txt = (scope.inner_text(timeout=1500) or "")
                if model_label.lower() not in cur_scope_txt.lower():
                    model_btn = scope.locator("button:has-text('Nano Banana'):visible, button:has-text('Imagen'):visible, [role='combobox']:visible").first
                    if model_btn.count() > 0 and model_btn.is_visible():
                        human_click_locator(page, model_btn, pause_after=(0.35, 0.65))
                        opt = page.locator("[role='option']:visible, [role='menuitem']:visible, button:visible, li:visible").filter(has_text=model_label).first
                        if opt.count() > 0 and opt.is_visible():
                            human_click_locator(page, opt, pause_after=(0.35, 0.65))
            except Exception:
                pass
        if resolution and resolution.upper() in ("1K", "2K", "4K"):
            res_img_btn = scope.get_by_text(resolution.upper(), exact=True).first
            if res_img_btn.count() > 0 and res_img_btn.is_visible():
                human_click_locator(page, res_img_btn, pause_after=(0.3, 0.5))
    else:
        vid_tab = scope.locator("button:has-text('视频'), [role='tab']:has-text('视频'), button:has-text('影片'), [role='tab']:has-text('影片'), button:has-text('視訊'), button:has-text('Video')").first
        if vid_tab.count() > 0 and vid_tab.is_visible():
            human_click_locator(page, vid_tab, pause_after=(0.4, 0.7))

        # 切换『素材 / Ingredients』或『帧 / Frames』（兼容简中、繁中、英文）
        ref_cands = ["帧", "影格", "畫格", "Frames", "Frames to Video"] if ref_mode == "frames" else ["素材", "元素", "Ingredients", "Ingredients to Video"]
        for ref_txt in ref_cands:
            ref_btn = scope.get_by_text(ref_txt, exact=True).first
            if ref_btn.count() > 0 and ref_btn.is_visible():
                human_click_locator(page, ref_btn, pause_after=(0.35, 0.65))
                break

        # 切换模型（如 Omni 1.2 Flash / Veo 3.1 Fast 等）
        if model_label:
            try:
                cur_scope_txt = (scope.inner_text(timeout=1500) or "")
                if model_label.lower() not in cur_scope_txt.lower():
                    model_btn = scope.locator("button:has-text('Veo'), button:has-text('Omni'), button[role='combobox'], [role='combobox']").first
                    if model_btn.count() > 0 and model_btn.is_visible():
                        human_click_locator(page, model_btn, pause_after=(0.35, 0.65))
                        opt = page.locator("[role='option'], [role='menuitem'], button, li").filter(has_text=model_label).first
                        if opt.count() > 0 and opt.is_visible():
                            human_click_locator(page, opt, pause_after=(0.35, 0.65))
            except Exception:
                pass

    # 切换画幅比例 9:16 / 16:9
    ratio_btn = scope.get_by_text(aspect_ratio, exact=True).first
    if ratio_btn.count() > 0 and ratio_btn.is_visible():
        human_click_locator(page, ratio_btn, pause_after=(0.3, 0.6))

    if media_type == "video":
        # 切换分辨率 720p / 360p
        res_btn = scope.get_by_text(resolution, exact=True).first
        if res_btn.count() > 0 and res_btn.is_visible():
            human_click_locator(page, res_btn, pause_after=(0.3, 0.5))

        # 切换视频时长 (Omni 1.2 滑块或按钮)
        dur_input = scope.locator("input[aria-label='时长'], input[aria-label*='Duration'], input[aria-label*='秒']").first
        if dur_input.count() > 0 and dur_input.is_visible():
            try:
                dur_input.focus()
                target = max(1, min(30, int(duration_sec)))
                for _ in range(10):
                    page.keyboard.press("ArrowLeft")
                    time.sleep(0.05)
                for _ in range(target - 3):
                    page.keyboard.press("ArrowRight")
                    time.sleep(0.08)
                human_sleep(0.3, 0.5)
            except Exception:
                pass
        else:
            dur_btn = scope.get_by_text(f"{duration_sec} 秒", exact=False).first
            if dur_btn.count() > 0 and dur_btn.is_visible():
                human_click_locator(page, dur_btn, pause_after=(0.3, 0.5))

    # 切换生成数量 x1 / x2 / x3 / x4
    cnt_btn = scope.get_by_text(f"x{batch_count}", exact=True).first
    if cnt_btn.count() > 0 and cnt_btn.is_visible():
        human_click_locator(page, cnt_btn, pause_after=(0.3, 0.5))

    page.keyboard.press("Escape")
    human_sleep(0.3, 0.5)
    dismiss_flow_blocking_overlay(page, allow_backdrop_click=True, only_blurred=False)
    return True


def approve_flow_video_generation(page: Page) -> bool:
    """新版对话式 Google Flow 生成视频前会提示『要消耗 X 个点数，开始生成这 1 个视频吗？』，自动点击『在项目中一律批准 / 一律核准專案中的要求 / 批准 / 核准 / Approve』"""
    selectors = [
        "flow-permission-message [role='radio']:not([aria-checked='true']):not([aria-disabled='true']):has-text('在项目中一律批准'):visible",
        "flow-permission-message [role='radio']:not([aria-checked='true']):not([aria-disabled='true']):has-text('一律核准'):visible",
        "flow-permission-message [role='radio']:not([aria-checked='true']):not([aria-disabled='true']):has-text('항상 승인'):visible",
        "flow-permission-message [role='radio']:not([aria-checked='true']):not([aria-disabled='true']):has-text('Always approve'):visible",
        "[role='radio'].option-row:not([aria-checked='true']):not([aria-disabled='true']):has-text('在项目中一律批准'):visible",
        "[role='radio'].option-row:not([aria-checked='true']):not([aria-disabled='true']):has-text('一律核准'):visible",
        "[role='radio'].option-row:not([aria-checked='true']):not([aria-disabled='true']):has-text('항상 승인'):visible",
        "[role='radio'].option-row:not([aria-checked='true']):not([aria-disabled='true']):has-text('Always approve'):visible",
        "flow-permission-message [role='radio']:not([aria-checked='true']):not([aria-disabled='true']):has-text('批准'):visible",
        "flow-permission-message [role='radio']:not([aria-checked='true']):not([aria-disabled='true']):has-text('核准'):visible",
        "flow-permission-message [role='radio']:not([aria-checked='true']):not([aria-disabled='true']):has-text('승인'):visible",
        "flow-permission-message [role='radio']:not([aria-checked='true']):not([aria-disabled='true']):has-text('Approve'):visible",
        "[role='radio'].option-row:not([aria-checked='true']):not([aria-disabled='true']):has-text('批准'):visible",
        "[role='radio'].option-row:not([aria-checked='true']):not([aria-disabled='true']):has-text('核准'):visible",
        "[role='radio'].option-row:not([aria-checked='true']):not([aria-disabled='true']):has-text('승인'):visible",
        "[role='radio'].option-row:not([aria-checked='true']):not([aria-disabled='true']):has-text('Approve'):visible",
        "button:not([disabled]):has-text('在项目中一律批准'):visible",
        "button:not([disabled]):has-text('一律核准'):visible",
        "button:not([disabled]):has-text('항상 승인'):visible",
        "button:not([disabled]):has-text('Always approve'):visible",
        "button:not([disabled]):has-text('批准'):visible",
        "button:not([disabled]):has-text('核准'):visible",
        "button:not([disabled]):has-text('승인'):visible",
        "button:not([disabled]):has-text('Approve'):visible",
    ]
    for sel in selectors:
        try:
            btn = page.locator(sel).first
            if btn.count() > 0 and btn.is_visible():
                # 若上方仍有素材抽屉遮罩，先按 Escape 关闭避免拦截点击
                if page.locator(".cdk-overlay-container button:has-text('新增至提示'), .cdk-overlay-container button:has-text('添加到提示')").count() > 0:
                    try:
                        page.keyboard.press("Escape")
                        page.wait_for_timeout(300)
                    except Exception:
                        pass
                try:
                    btn.click(timeout=5000)
                except Exception:
                    box = btn.bounding_box()
                    if box:
                        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
                page.wait_for_timeout(1200)
                return True
        except Exception:
            continue
    return False


def dismiss_flow_rights_dialog(page: Page) -> bool:
    """新独立分身首次上传参考图或裁剪图片时，Google Flow 会弹出『此图片的使用权 / 裁剪并保存』协议框，自动点击安全确认按钮"""
    try:
        agree_btn = page.locator(
            "button:has-text('我同意'):visible, button:has-text('I agree'):visible, "
            "button:has-text('同意'):visible, button:has-text('Agree'):visible, "
            "button:has-text('동의'):visible, button:has-text('수락'):visible, button:has-text('同意する'):visible, "
            "button:has-text('接受'):visible, button:has-text('Accept'):visible, "
            "button:has-text('裁剪并保存'):visible, button:has-text('裁剪並儲存'):visible, "
            "button:has-text('자르고 저장'):visible, button:has-text('Crop and save'):visible"
        ).first
        if agree_btn.count() > 0 and agree_btn.is_visible():
            agree_btn.click(timeout=5000)
            page.wait_for_timeout(900)
            return True
    except Exception:
        pass
    return False


def dismiss_flow_blocking_overlay(page: Page, allow_backdrop_click: bool = True, only_blurred: bool = False) -> bool:
    """
    清理 Google Flow 页面的 Angular CDK 阻塞遮罩层（尤其是 blurred-backdrop 模态弹窗）：
    1) 优先处理使用权/裁剪确认按钮；
    2) 调用通用弹窗清道夫（含 .cdk-overlay-pane 与简繁体关闭按钮）；
    3) 尝试 Escape（最多 2 次）及点击遮罩空白边缘关闭；
    4) 若仍无法关闭，输出弹窗摘要日志以便快速定位。
    """
    sel = ".cdk-overlay-backdrop.blurred-backdrop.cdk-overlay-backdrop-showing" if only_blurred else ".cdk-overlay-backdrop-showing"
    try:
        if page.locator(sel).count() == 0:
            return False
    except Exception:
        return False

    cleared = False
    # 第 0 步：关闭 Nano Banana 3 等多语言欢迎/更新公告弹窗（含韩语 시작하기、英文 Get started 等）
    try:
        welcome_btn = page.locator(
            "button:has-text('시작하기'):visible, "
            "button:has-text('Get started'):visible, "
            "button:has-text('Got it'):visible, "
            "button:has-text('开始使用'):visible, "
            "button:has-text('開始使用'):visible, "
            "button:has-text('始める'):visible"
        ).first
        if welcome_btn.count() > 0 and welcome_btn.is_visible():
            welcome_btn.click(timeout=3000)
            page.wait_for_timeout(500)
            cleared = True
    except Exception:
        pass
    # 第 1 步：协议确认 / 裁剪保存按钮
    for _ in range(2):
        if dismiss_flow_rights_dialog(page):
            cleared = True
            try:
                if page.locator(sel).count() == 0:
                    print("[Flow] 已自动确认并关闭毛玻璃协议/裁剪弹窗", flush=True)
                    return True
            except Exception:
                return True
        else:
            break

    # 第 2 步：通用弹窗清道夫（安全白名单 + 关闭叉号，严防误点付费按钮）
    if _sweep_popups is not None:
        try:
            swept = _sweep_popups(page, engine="flow", max_passes=2)
            if swept:
                cleared = True
                page.wait_for_timeout(400)
                if page.locator(sel).count() == 0:
                    print(f"[Flow] 已自动关闭遮罩弹窗: {', '.join(swept)}", flush=True)
                    return True
        except Exception:
            pass

    # 第 3 步：Escape 关闭（最多 2 次）
    for _ in range(2):
        try:
            if page.locator(sel).count() == 0:
                return cleared
            page.keyboard.press("Escape")
            page.wait_for_timeout(380)
            if page.locator(sel).count() == 0:
                print("[Flow] 已通过 Escape 关闭阻塞遮罩层", flush=True)
                return True
        except Exception:
            break

    # 第 4 步：点击遮罩左上角空白处触发 Angular CDK backdropClick
    if allow_backdrop_click:
        try:
            if page.locator(sel).count() > 0:
                page.mouse.click(12, 12)
                page.wait_for_timeout(450)
                if page.locator(sel).count() == 0:
                    print("[Flow] 已通过点击遮罩边缘关闭阻塞浮层", flush=True)
                    return True
        except Exception:
            pass

    # 诊断日志：若遮罩仍未消除，打印弹窗前 120 字辅助排查
    try:
        if page.locator(sel).count() > 0:
            ov_snippet = (page.locator(".cdk-overlay-container").inner_text(timeout=1000) or "").replace("\n", " ").strip()[:120]
            if ov_snippet:
                print(f"[Flow] ⚠️ 遮罩层仍存在，弹窗内容摘要: {ov_snippet}", flush=True)
    except Exception:
        pass
    return cleared


def _safe_click_flow_locator(page: Page, locator, timeout: int = 15000, allow_backdrop_click: bool = True):
    """点击 Flow 页面元素；若被 cdk-overlay-backdrop 拦截，自动清障后重试一次"""
    try:
        locator.click(timeout=timeout)
    except Exception as exc:
        err_msg = str(exc)
        if "intercepts pointer events" in err_msg or "cdk-overlay-backdrop" in err_msg:
            print("[Flow] 检测到点击被 cdk-overlay-backdrop 遮罩拦截，正在自动清障重试...", flush=True)
            dismiss_flow_blocking_overlay(page, allow_backdrop_click=allow_backdrop_click, only_blurred=False)
            locator.click(timeout=timeout)
        else:
            raise


def upload_and_attach_ingredients(page: Page, image_paths: list[Path]):
    """在 Google Flow 提示框中依次上传或复用参考图素材"""
    for img_path in image_paths:
        if not img_path.exists():
            raise FileNotFoundError(f"参考图不存在: {img_path}")

        # 若页面存在毛玻璃模态遮罩（如欢迎/公告/协议框），先清理再找添加素材按钮
        dismiss_flow_blocking_overlay(page, allow_backdrop_click=True, only_blurred=True)

        upload_btn_sel = (
            ".cdk-overlay-container button:has-text('上传媒体内容'):visible, "
            ".cdk-overlay-container button:has-text('上傳媒體內容'):visible, "
            ".cdk-overlay-container button:has-text('上傳媒體'):visible, "
            ".cdk-overlay-container button:has-text('上传'):visible, "
            ".cdk-overlay-container button:has-text('上傳'):visible, "
            ".cdk-overlay-container button:has-text('Upload'):visible"
        )
        upload_btn = page.locator(upload_btn_sel).first
        if upload_btn.count() == 0 or not upload_btn.is_visible():
            # 若已有非素材抽屉的残留遮罩挡住页面，先清掉再点『添加素材 / 新增素材 / +』
            dismiss_flow_blocking_overlay(page, allow_backdrop_click=True, only_blurred=False)
            add_btn = page.locator(
                "button[aria-label='在提示框中添加素材']:visible, "
                "button[aria-label='在提示框中新增素材']:visible, "
                "button[aria-label*='添加素材']:visible, "
                "button[aria-label*='新增素材']:visible, "
                "button[aria-label*='加入素材']:visible, "
                "button[aria-label*='新增媒體']:visible, "
                "button[aria-label*='新增']:visible, "
                "button[aria-label*='Add']:visible, "
                "button[aria-label*='Attach']:visible"
            ).last
            if add_btn.count() == 0 or not add_btn.is_visible():
                # 图标兜底：Flow 底部提示框左侧的 Material Symbols 加号/附件按钮
                add_btn = page.locator(
                    "button:has-text('add_2'):visible, button:has-text('add_photo_alternate'):visible, button:has-text('attach_file'):visible, button:has-text('add'):visible"
                ).last
            clicked_add = False
            direct_uploaded = False

            def _click_add_maybe_direct_upload(btn_locator):
                nonlocal direct_uploaded
                try:
                    with page.expect_file_chooser(timeout=3500) as fc_direct:
                        _safe_click_flow_locator(page, btn_locator, timeout=10000, allow_backdrop_click=True)
                    fc_direct.value.set_files(str(img_path))
                    print(f"[Flow] 新版直传素材图片: {img_path.name} ...", flush=True)
                    page.wait_for_timeout(2000)
                    dismiss_flow_rights_dialog(page)
                    # 等待直传图片 100% 完成（左侧上传卡片 % 进度消失 & 输入框缩略图渲染完成）
                    for _w in range(25):
                        dismiss_flow_rights_dialog(page)
                        uploading_busy = page.evaluate(
                            """() => {
                                const txt = document.body ? (document.body.innerText || '') : '';
                                // 检查是否存在上传百分比徽标（如 99%、45% 等）或正在上传字样
                                if (/正在上传|正在上傳|Uploading/i.test(txt)) return true;
                                const spans = Array.from(document.querySelectorAll('div, span'));
                                for (const el of spans) {
                                    const t = (el.innerText || '').trim();
                                    if (/^\\d{1,2}%$/.test(t) && el.offsetWidth > 0) return true;
                                }
                                return false;
                            }"""
                        )
                        if not uploading_busy and _w >= 2:
                            break
                        page.wait_for_timeout(1000)
                    page.wait_for_timeout(1200)
                    direct_uploaded = True
                    return True
                except Exception as e:
                    # 若点击成功但未直接弹出文件选择框（说明是老版素材抽屉），继续走抽屉逻辑
                    if "waiting for event \"filechooser\"" in str(e).lower() or "timeout" in str(e).lower():
                        # 仅当抽屉已打开时视为点击成功
                        if page.locator(".cdk-overlay-container").count() > 0:
                            return True
                    raise

            if add_btn.count() > 0 and add_btn.is_visible():
                try:
                    clicked_add = _click_add_maybe_direct_upload(add_btn)
                except Exception:
                    clicked_add = False
            if not clicked_add:
                # 几何位置精准兜底：定位 div.ProseMirror 输入框左侧/左下方的圆形「+」添加按钮
                try:
                    pm_box = page.locator("div.ProseMirror").first.bounding_box()
                except Exception:
                    pm_box = None
                if pm_box:
                    btns = page.locator("button:visible")
                    best_btn = None
                    best_dist = 1e9
                    for idx in range(btns.count()):
                        el = btns.nth(idx)
                        try:
                            eb = el.bounding_box()
                            if not eb:
                                continue
                            # 兼容新版：位于输入框左侧同排，或输入框下方偏左侧
                            if (pm_box["y"] - 30) <= eb["y"] <= (pm_box["y"] + pm_box["height"] + 90):
                                if (pm_box["x"] - 100) <= eb["x"] <= (pm_box["x"] + pm_box["width"] * 0.45):
                                    d = abs(eb["x"] - pm_box["x"]) + abs(eb["y"] - pm_box["y"])
                                    if d < best_dist:
                                        best_dist = d
                                        best_btn = el
                        except Exception:
                            continue
                    if best_btn is not None:
                        clicked_add = _click_add_maybe_direct_upload(best_btn)
            if direct_uploaded:
                continue
            if not clicked_add:
                try:
                    _rt = Path(__file__).resolve().parent.parent / ".runtime"
                    page.screenshot(path=str(_rt / "flow_step2_fail.png"))
                except Exception:
                    pass
                _safe_click_flow_locator(page, add_btn, timeout=8000, allow_backdrop_click=True)
            page.wait_for_timeout(1500)

        # 检查是否已经在当前 Project 的素材列表里
        stem_short = img_path.name[:22]
        existing_item = page.locator(f".cdk-overlay-container button:has-text('{stem_short}'), button.asset-item:has-text('{stem_short}')").first
        if existing_item.count() > 0 and existing_item.is_visible():
            _safe_click_flow_locator(page, existing_item, timeout=12000, allow_backdrop_click=False)
            page.wait_for_timeout(1000)
        else:
            upload_btn = page.locator(upload_btn_sel).first
            if upload_btn.count() == 0:
                upload_btn = page.locator(
                    ".cdk-overlay-container button:has-text('上传媒体内容'), "
                    ".cdk-overlay-container button:has-text('上傳媒體內容'), "
                    ".cdk-overlay-container button:has-text('上傳媒體'), "
                    ".cdk-overlay-container button:has-text('Upload')"
                ).first
            try:
                with page.expect_file_chooser(timeout=12000) as fc_info:
                    _safe_click_flow_locator(page, upload_btn, timeout=12000, allow_backdrop_click=False)
            except Exception:
                try:
                    _rt = Path(__file__).resolve().parent.parent / ".runtime"
                    page.screenshot(path=str(_rt / "flow_step2_fail.png"))
                except Exception:
                    pass
                raise
            fc = fc_info.value
            fc.set_files(str(img_path))
            print(f"[Flow] 正在上传素材图片: {img_path.name} ...", flush=True)
            page.wait_for_timeout(1200)
            dismiss_flow_rights_dialog(page)
            # 等待『正在上传 / 正在上傳 / Uploading』消失且条目可点击
            for _ in range(30):
                dismiss_flow_rights_dialog(page)
                page.wait_for_timeout(800)
                ov_txt = ""
                try:
                    ov_txt = page.locator(".cdk-overlay-container").inner_text()
                except Exception:
                    pass
                if "正在上传" not in ov_txt and "正在上傳" not in ov_txt and "Uploading" not in ov_txt and stem_short in ov_txt:
                    break
            page.wait_for_timeout(600)

        attach_btn = page.locator(
            ".cdk-overlay-container button:has-text('添加到提示'), "
            ".cdk-overlay-container button:has-text('新增至提示'), "
            ".cdk-overlay-container button:has-text('加入提示'), "
            ".cdk-overlay-container button:has-text('Add to prompt')"
        ).first
        if attach_btn.count() > 0 and attach_btn.is_visible() and attach_btn.is_enabled():
            _safe_click_flow_locator(page, attach_btn, timeout=12000, allow_backdrop_click=False)
            page.wait_for_timeout(1000)
        else:
            item_btn = page.locator(f".cdk-overlay-container button:has-text('{stem_short}')").first
            if item_btn.count() > 0 and item_btn.is_visible():
                _safe_click_flow_locator(page, item_btn, timeout=12000, allow_backdrop_click=False)
                page.wait_for_timeout(1000)

    # 若全部素材挂载完毕后弹窗仍未收起，彻底清理遮罩层
    dismiss_flow_blocking_overlay(page, allow_backdrop_click=True, only_blurred=False)
    human_sleep(0.3, 0.6)


def run_flow_task(
    prompt: str,
    output_path: Path,
    image_paths: list[Path] | None = None,
    media_type: str = "video",
    ref_mode: str = "ingredients",
    aspect_ratio: str = "9:16",
    model_label: str = "Omni 1.2 Flash",
    resolution: str = "720p",
    duration_sec: int = 8,
    batch_count: int = 1,
    project_url: str | None = None,
    profile_dir: str | None = None,
    user_data_dir: str | None = None,
    browser_type: str = "chrome",
    browser_exe: str | None = None,
    cookie_header: str | None = None,
    cdp_port: int = DEFAULT_CDP_PORT,
    timeout_sec: int = 240,
    close_tab_on_finish: bool = True,
    project_name: str = "",
    check_quota_only: bool = False,
    collect_only: bool = False,
) -> dict:
    """
    collect_only：只回到 project_url 那个项目取已经提交过的成片，不上传、不提交、不批准扣点。
    执行单次 Google Flow 视频或图片生成任务（支持 Chrome / Edge / Brave / Firefox 分身直跑与实时点数回传）。
    """
    t0 = time.perf_counter()
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)
        except Exception:
            pass
    _FLOW_DEBUG_LOG = Path(__file__).resolve().parent.parent / ".runtime" / "flow_debug_last.log"
    def _dbg(msg: str):
        line = f"[{time.strftime('%H:%M:%S')}] {msg}"
        print(line, flush=True)
        pct_m = re.search(r"\((\d{1,3})%\)", msg)
        if pct_m:
            report_status(pct=int(pct_m.group(1)))
        try:
            _FLOW_DEBUG_LOG.parent.mkdir(parents=True, exist_ok=True)
            with _FLOW_DEBUG_LOG.open("a", encoding="utf-8") as f:
                f.write(line + "\n")
        except Exception:
            pass
    try:
        _FLOW_DEBUG_LOG.parent.mkdir(parents=True, exist_ok=True)
        _FLOW_DEBUG_LOG.write_text("", encoding="utf-8")
    except Exception:
        pass
    _dbg(f"START type={media_type} model={model_label} ref={ref_mode} aspect={aspect_ratio} res={resolution} dur={duration_sec} imgs={len(image_paths or [])}")
    if not check_quota_only:
        output_path.parent.mkdir(parents=True, exist_ok=True)
    bt = str(browser_type or "chrome").strip().lower()
    # 纯分身直跑模式：直接使用浏览器分身自身登录态，不再注入 Cookies
    if profile_dir:
        cookie_header = None

    with sync_playwright() as p:
        ff_ctx = None
        if bt == "firefox":
            ff_profile_path = str(Path(user_data_dir) / profile_dir) if (user_data_dir and profile_dir and not Path(profile_dir).is_absolute()) else str(profile_dir or user_data_dir or "")
            if not ff_profile_path or not Path(ff_profile_path).exists():
                raise RuntimeError(f"FLOW_CDP_BUSY: 找不到 Firefox 配置目录 ({ff_profile_path})")
            try:
                ff_ctx = p.firefox.launch_persistent_context(
                    user_data_dir=ff_profile_path,
                    headless=False,
                    args=["--mute-audio"],
                )
            except Exception as e:
                raise RuntimeError(
                    f"FLOW_CDP_BUSY: 无法启动 Firefox 分身 [{profile_dir}]，通常是因为 Firefox 正在运行占用该配置目录，请先关闭 Firefox 窗口后重试（{e}）"
                )
            ctx = ff_ctx
        else:
            cdp_url = ensure_stealth_chrome_cdp(
                port=cdp_port,
                user_data_dir=user_data_dir,
                profile_dir=profile_dir,
                browser_type=bt,
                browser_exe=browser_exe,
            )
            browser = p.chromium.connect_over_cdp(cdp_url)
            ctx = browser.contexts[0] if browser.contexts else browser.new_context()
        ctx.add_init_script(STEALTH_INIT_SCRIPT)

        is_manual_job = (project_name == "__manual__") or ("manual_outputs" in str(output_path))
        reused_existing_tab = False
        page = None
        if not is_manual_job:
            for existing_pg in reversed(ctx.pages):
                try:
                    if "flow.google.com/project/" in existing_pg.url:
                        if not project_url or project_url in existing_pg.url:
                            if existing_pg.locator("div.ProseMirror").count() > 0:
                                page = existing_pg
                                project_url = existing_pg.url
                                reused_existing_tab = True
                                break
                except Exception:
                    continue

            if page is None:
                for existing_pg in reversed(ctx.pages):
                    try:
                        if "flow.google.com/project/" in existing_pg.url and existing_pg.locator("div.ProseMirror").count() > 0:
                            page = existing_pg
                            project_url = existing_pg.url
                            reused_existing_tab = True
                            break
                    except Exception:
                        continue

        if page is None:
            if cookie_header:
                inject_cookies_into_context(ctx, cookie_header)
            page = ctx.new_page()
            page.add_init_script(STEALTH_INIT_SCRIPT)
            if is_manual_job:
                close_tab_on_finish = True

        try:
            if check_quota_only:
                page.goto(FLOW_HOME_URL, wait_until="domcontentloaded")
                page.wait_for_timeout(4000)
                try_enter_flow_from_landing(page)
                expired_reason = detect_flow_cookie_expired(page)
                if expired_reason:
                    raise RuntimeError(f"FLOW_COOKIE_EXPIRED: 分身未登录或登录已失效（{expired_reason}）")
                live_quota = fetch_and_report_live_flow_quota(page, profile_dir=profile_dir or "", browser_type=bt)
                return {
                    "ok": bool(live_quota),
                    "quota": live_quota,
                    "live_credits": live_quota,
                    "elapsed_sec": round(time.perf_counter() - t0, 2),
                }

            if not reused_existing_tab:
                if project_url and "/project/" in project_url:
                    page.goto(project_url, wait_until="domcontentloaded")
                    page.wait_for_timeout(4800)
                else:
                    project_url = open_fresh_flow_project(page)

            # 顺手回传该分身的最新真实点数与档位给工作台（零额外开窗）
            fetch_and_report_live_flow_quota(page, profile_dir=profile_dir or "", browser_type=bt)

            # 若进入项目就发现历史异常活动卡片，立即清理缓存并新建空白项目
            if not collect_only and detect_abnormal_activity_error(page):
                print("⚠️ [防风控自愈] 检测到旧项目存在异常活动警告，正在清理站点缓存并切换全新项目...")
                clear_flow_site_storage_keep_cookies(page)
                project_url = open_fresh_flow_project(page)

            warmup_recaptcha_enterprise(page)
            if _sweep_popups is not None:
                try:
                    _sweep_popups(page, engine="flow", max_passes=2)
                except Exception:
                    pass

            # 这条任务独占一个新项目：取回模式下，项目里的视频就是当时提交的那条
            before_bases: set[str] = set()
            captured_video_urls: list[str] = []
            def _on_flow_response(resp):
                try:
                    if media_type != "video":
                        return
                    u = resp.url or ""
                    ct = str(resp.headers.get("content-type", "")).lower()
                    if "image/" in ct:
                        return
                    is_vid_resp = (
                        "video/" in ct
                        or ".mp4" in u
                        or "flow-content.google/video/" in u
                        or "googlevideo.com/videoplayback" in u
                    )
                    if is_vid_resp and resp.status in (200, 206):
                        if u not in captured_video_urls and u.split("=")[0].split("?")[0] not in before_bases:
                            # 优先将官方高清源 flow-content.google/video/ 排在前面
                            if "flow-content.google/video/" in u:
                                captured_video_urls.insert(0, u)
                            else:
                                captured_video_urls.append(u)
                            _dbg(f"NET_CAPTURE real video resp: {u[:120]} ct={ct}")
                except Exception:
                    pass
            page.on("response", _on_flow_response)

            if collect_only:
                _dbg(f"[Flow] 回到原项目取成片，不重新提交 (60%)：{project_url}")
                page.reload(wait_until="domcontentloaded")
            else:
                # 1. 设置参数（返回 False 说明当前为新版对话式 Google Flow 界面，无旧版底部设置触发器）
                _dbg("STEP 1 (25%): configure_flow_generation_settings")
                used_legacy_ui = configure_flow_generation_settings(
                    page,
                    media_type=media_type,
                    ref_mode=ref_mode,
                    aspect_ratio=aspect_ratio,
                    model_label=model_label,
                    resolution=resolution,
                    duration_sec=duration_sec,
                    batch_count=batch_count,
                )
                _dbg(f"STEP 1 DONE (30%): used_legacy_ui={used_legacy_ui}")

                # 2. 上传并挂载参考图
                if image_paths:
                    _dbg(f"STEP 2 (35%): upload_and_attach_ingredients count={len(image_paths)}")
                    try:
                        upload_and_attach_ingredients(page, image_paths)
                    except Exception as _s2_err:
                        _dbg(f"STEP 2 ERR: {type(_s2_err).__name__}: {str(_s2_err)[:300]}")
                        try:
                            page.screenshot(path=str(Path(__file__).resolve().parent.parent / ".runtime" / "flow_step2_fail.png"))
                        except Exception:
                            pass
                        raise
                    _dbg("STEP 2 DONE (42%): ingredients attached")

                # 3. 记录生成前已有的媒体资源（兼容 flow-content.google / googleapis / googleusercontent / asb）
                before_asb = set(
                    page.evaluate(
                        """() => Array.from(document.querySelectorAll('img, video, source'))
                            .map(e => e.src || e.currentSrc || '')
                            .filter(s => s && (
                                s.includes('/asb/') ||
                                s.includes('flow-content.google') ||
                                s.includes('storage.googleapis.com') ||
                                s.includes('googleusercontent.com') ||
                                s.startsWith('blob:')
                            ))"""
                    )
                )
                before_bases = {u.split("=")[0].split("?")[0] for u in before_asb}

                # 4. 拟人输入提示词并预热 reCAPTCHA Enterprise 轨迹
                dismiss_flow_blocking_overlay(page, allow_backdrop_click=True, only_blurred=False)
                box = page.locator("div.ProseMirror").first
                human_click_locator(page, box, pause_after=(0.3, 0.6))
                clean_prompt = " ".join(line.strip() for line in prompt.splitlines() if line.strip())
                if not used_legacy_ui:
                    # 动态解析任意画面比例（支持 9:16 / 16:9 / 1:1 / 4:3 / 3:4 / 21:9 等，不写死二选一）
                    _ar = str(aspect_ratio or "9:16").strip()
                    ratio_word = _ar
                    _ar_m = re.match(r"^(\d+(?:\.\d+)?)\s*[:/xX]\s*(\d+(?:\.\d+)?)$", _ar)
                    if _ar_m:
                        _rw, _rh = float(_ar_m.group(1)), float(_ar_m.group(2))
                        if abs(_rw - _rh) < 1e-6:
                            ratio_word = f"{_ar} square"
                        elif _rw < _rh:
                            ratio_word = f"{_ar} vertical portrait"
                        else:
                            ratio_word = f"{_ar} horizontal widescreen"
                    if media_type == "video":
                        ref_hint = "directly using the attached reference image(s) as video ingredients (do NOT generate or edit a still image first)" if image_paths else "(do NOT generate a still image first)"
                        clean_prompt = (
                            f"Directly generate {batch_count} VIDEO(s) ({duration_sec}s, {ratio_word}, {resolution}) "
                            f"using {model_label} {ref_hint}. Video prompt: {clean_prompt}"
                        ).strip()
                    else:
                        clean_prompt = (
                            f"Generate {batch_count} still IMAGE(s) ({ratio_word}, {resolution}) "
                            f"using {model_label}. Image prompt: {clean_prompt}"
                        ).strip()
                    _dbg(f"NEW_CHAT_UI prompt={clean_prompt[:160]}")
                box.fill(clean_prompt)
                human_sleep(0.65, 1.25)

                warmup_recaptcha_enterprise(page)

                # 5. 拟人按压点击『开始生成』（优先匹配可见按钮，防止命中隐藏副本）
                captured_video_urls.clear()
                _dbg("STEP 5 (48%): clicking Generate button")
                dismiss_flow_blocking_overlay(page, allow_backdrop_click=True, only_blurred=False)
                if _sweep_popups is not None:
                    try:
                        _sweep_popups(page, engine="flow", max_passes=1)
                    except Exception:
                        pass
                gen_btn = page.locator(
                    "button[aria-label='开始生成']:visible, button[aria-label='開始生成']:visible, "
                    "button[aria-label*='发送']:visible, button[aria-label*='傳送']:visible, "
                    "button[aria-label*='提交']:visible, button[aria-label*='Submit']:visible, "
                    "button[aria-label*='生成']:visible, button[aria-label*='建立']:visible, "
                    "button[aria-label*='Generate']:visible, button[aria-label*='Create']:visible, button[aria-label*='Send']:visible, "
                    "button:has-text('arrow_forward'):visible, button:has-text('arrow_upward'):visible"
                ).last
                if gen_btn.count() == 0:
                    gen_btn = page.locator("button[aria-label='开始生成'], button[aria-label='開始生成'], button[aria-label*='发送'], button[aria-label*='Generate']").first
                if gen_btn.count() > 0:
                    human_click_locator(page, gen_btn, pause_after=(1.0, 1.8))
                elif _self_heal_click is not None:
                    heal_res = _self_heal_click(
                        page,
                        "flow",
                        "submit_generate",
                        [
                            "button[aria-label='开始生成']",
                            "button[aria-label='開始生成']",
                            "button[aria-label*='发送']",
                            "button[aria-label*='Generate']",
                            "button[aria-label*='Create']",
                            "button[aria-label*='Send']",
                        ],
                        semantic_spec={
                            "texts": ["generate", "create", "send", "submit", "开始生成", "開始生成", "发送", "生成", "建立", "傳送", "arrow_forward"],
                            "aria_keywords": ["generate", "create", "send", "submit", "开始生成", "開始生成", "发送", "生成", "建立", "傳送"],
                            "roles": ["button"],
                            "region": "bottom",
                            "min_score": 38,
                        },
                        prefer_last=True,
                        timeout_ms=3000,
                    )
                    if not (heal_res and heal_res.get("ok")):
                        _dbg(f"WARN submit_generate self-heal miss: {heal_res}")
                    human_sleep(1.0, 1.8)
                else:
                    try:
                        human_click_locator(page, gen_btn, pause_after=(1.0, 1.8))
                    except Exception:
                        pass

                # 确定性核验：检查输入框文字是否真正发出，若仍滞留在 ProseMirror 中，立即用 Enter 与同容器最右下角主按钮兜底提交
                try:
                    rem_txt = (box.inner_text() or "").strip()
                    if len(rem_txt) >= 6:
                        _dbg("[Flow] 检测到提示词仍留在输入框，触发 Enter 兜底提交...")
                        box.focus()
                        page.keyboard.press("Enter")
                        page.wait_for_timeout(1200)
                        rem_txt2 = (box.inner_text() or "").strip()
                        if len(rem_txt2) >= 6:
                            _dbg("[Flow] Enter 后仍未清空，点击输入框同容器最右下角发送按钮兜底...")
                            clicked_fallback = page.evaluate(
                                """() => {
                                    const pm = document.querySelector('div.ProseMirror');
                                    if (!pm) return false;
                                    let root = pm.parentElement;
                                    for (let i = 0; i < 6 && root; i++) {
                                        const btns = Array.from(root.querySelectorAll('button')).filter(b => {
                                            if (b.disabled) return false;
                                            const r = b.getBoundingClientRect();
                                            return r.width >= 24 && r.height >= 24;
                                        });
                                        if (btns.length >= 2) {
                                            btns.sort((a, b) => {
                                                const ra = a.getBoundingClientRect();
                                                const rb = b.getBoundingClientRect();
                                                return (rb.x + rb.y) - (ra.x + ra.y);
                                            });
                                            btns[0].click();
                                            return true;
                                        }
                                        root = root.parentElement;
                                    }
                                    return false;
                                }"""
                            )
                            _dbg(f"[Flow] 右下角发送按钮兜底点击结果: {clicked_fallback}")
                            page.wait_for_timeout(1200)
                except Exception:
                    pass
                _dbg(f"[Flow] 已提交生成请求 (52%) (模式={media_type}, 比例={aspect_ratio}, 模型={model_label})，正在等待云端渲染...")
                report_status(submitted=True, projectUrl=page.url or project_url)

            snap_taken_30s = False
            clicked_card_bases: set[str] = set()
            poll_start_ts = time.time()
            poll_tick = 0
            deadline = time.time() + timeout_sec
            while time.time() < deadline:
                page.wait_for_timeout(4000)
                if not collect_only and approve_flow_video_generation(page):
                    _dbg("[Flow] 已自动点击『在项目中一律批准/批准』确认扣点生成 (56%)...")
                poll_tick += 1
                est_pct = min(92, 52 + poll_tick * 3)
                _dbg(f"[Flow] 云端渲染轮询中 ({est_pct}%)...")

                if detect_abnormal_activity_error(page):
                    clear_flow_site_storage_keep_cookies(page)
                    raise RuntimeError("FLOW_ABNORMAL_ACTIVITY: 触发 Google Flow 异常活动风控拦截，已自动清理本地缓存，请切换下一账号或更换节点重试")

                if media_type == "image":
                    if not snap_taken_30s and (time.time() - poll_start_ts) >= 25:
                        snap_taken_30s = True
                        try:
                            snap_p = Path(__file__).resolve().parent.parent / ".runtime" / "flow_image_30s_snap.png"
                            page.screenshot(path=str(snap_p), full_page=False)
                            _dbg(f"IMG_SNAP_30S saved -> {snap_p}")
                        except Exception:
                            pass
                    # 按生成前后 DOM 增量 + 媒体来源识别新图，不写死宽高像素（任意比例/分辨率通吃，仅排除用户头像与 UI 图标）
                    candidates = page.evaluate(
                        """() => Array.from(document.querySelectorAll('img'))
                            .filter(i => {
                                if (!i.complete || !i.naturalWidth || !i.naturalHeight) return false;
                                const s = i.src || '';
                                if (!s) return false;
                                // 排除 Google 账号头像与极小 UI 图标
                                if (/googleusercontent\\.com\\/a[\\/-]/i.test(s) || /avatar|profile|favicon|emoji/i.test(s)) return false;
                                const isFlowMedia =
                                    s.includes('flow-content.google') ||
                                    s.includes('storage.googleapis.com') ||
                                    s.includes('googleusercontent.com') ||
                                    s.includes('/asb/') ||
                                    s.startsWith('blob:') ||
                                    s.startsWith('data:image/');
                                if (!isFlowMedia) return false;
                                return (i.naturalWidth * i.naturalHeight) >= 16384;
                            })
                            .map(i => ({ url: i.src, area: i.naturalWidth * i.naturalHeight }))"""
                    )
                    new_imgs = [
                        it for it in candidates
                        if it["url"].split("=")[0].split("?")[0] not in before_bases
                    ]
                    if new_imgs:
                        page.wait_for_timeout(1500)
                        # 优先取面积最大（最新高清成品）的新增图
                        new_imgs.sort(key=lambda it: it.get("area", 0))
                        for item in reversed(new_imgs):
                            cand_url = item["url"]
                            try:
                                img_bytes = b""
                                if cand_url.startswith("blob:") or cand_url.startswith("data:image/"):
                                    b64_data = page.evaluate(
                                        """async (u) => {
                                            const r = await fetch(u);
                                            const buf = await r.arrayBuffer();
                                            const bytes = new Uint8Array(buf);
                                            let bin = '';
                                            for (let k = 0; k < bytes.length; k++) bin += String.fromCharCode(bytes[k]);
                                            return btoa(bin);
                                        }""",
                                        cand_url,
                                    )
                                    import base64
                                    img_bytes = base64.b64decode(b64_data) if b64_data else b""
                                else:
                                    # 若是 Google 缩略图后缀 (=w400/=s512 等)，优先尝试拉取原尺寸高清图 (=s0)，失败再回退原链接
                                    try_urls = []
                                    if ("googleusercontent.com" in cand_url or "/asb/" in cand_url) and "=" in cand_url:
                                        try_urls.append(f"{cand_url.split('=')[0]}=s0")
                                    try_urls.append(cand_url)
                                    for dl_u in try_urls:
                                        try:
                                            resp = ctx.request.get(dl_u, timeout=30000)
                                            if resp.ok and len(resp.body()) > 4096:
                                                img_bytes = resp.body()
                                                break
                                        except Exception:
                                            continue
                                if len(img_bytes) > 4096:
                                    output_path.write_bytes(img_bytes)
                                    elapsed = round(time.perf_counter() - t0, 2)
                                    live_cred = sync_credits_after_generation(page, profile_dir)
                                    print(f"✅ [Flow] 图片生成完成并保存至: {output_path} ({len(img_bytes)} bytes, {elapsed}s)")
                                    return {"ok": True, "output_path": str(output_path), "project_url": project_url, "elapsed_sec": elapsed, "live_credits": live_cred}
                            except Exception:
                                continue
                else:
                    if not snap_taken_30s and (time.time() - poll_start_ts) >= 25:
                        snap_taken_30s = True
                        try:
                            snap_p = Path(__file__).resolve().parent.parent / ".runtime" / "flow_video_30s_snap.png"
                            page.screenshot(path=str(snap_p), full_page=False)
                            _dbg(f"SNAP_30S saved -> {snap_p}")
                        except Exception:
                            pass

                    vid_list = page.evaluate(
                        """() => {
                            const out = [];
                            for (const v of document.querySelectorAll('video, source')) {
                                try { if (v.tagName === 'VIDEO' && v.paused) v.play().catch(() => {}); } catch {}
                                const s = v.src || v.currentSrc || '';
                                if (s && (s.includes('/asb/') || s.includes('storage.googleapis.com') || s.includes('flow-content.google') || s.includes('googleusercontent.com') || s.includes('googlevideo.com') || s.includes('.mp4'))) {
                                    out.push({ url: s, isVideoTag: true, x: 0, y: 0 });
                                }
                            }
                            for (const img of document.querySelectorAll('img')) {
                                const s = img.src || '';
                                const r = img.getBoundingClientRect();
                                if (s && s.includes('/asb/') && r.width >= 80 && r.height >= 80) {
                                    // 仅识别真正带有视频标识（360p/720p/1080p 或 play_arrow）的视频卡片，严禁误点纯图片卡片导致跳入图片编辑页
                                    let p = img.parentElement;
                                    let hasVideoBadge = false;
                                    for (let depth = 0; depth < 5 && p; depth++) {
                                        const t = (p.innerText || '').trim();
                                        if (/\b(360p|480p|720p|1080p|4K)\b/i.test(t) || /play_arrow|play_circle/i.test(t)) {
                                            hasVideoBadge = true;
                                            break;
                                        }
                                        p = p.parentElement;
                                    }
                                    out.push({
                                        url: s,
                                        isVideoTag: false,
                                        hasVideoBadge,
                                        x: Math.round(r.x + r.width / 2),
                                        y: Math.round(r.y + r.height / 2),
                                    });
                                }
                            }
                            return out;
                        }"""
                    )
                    new_vids = [it for it in vid_list if it["url"].split("=")[0].split("?")[0] not in before_bases]

                    # 新版 Google Flow 生成完成后视频卡片只展示 <img> 封面 + 分辨率角标(360p/720p/1080p)，必须只点击真正的视频卡片才会加载 MP4 流
                    if not captured_video_urls and new_vids:
                        grid_new = [it for it in new_vids if not it["isVideoTag"] and it.get("hasVideoBadge") and it.get("x", 0) > 0]
                        # 优先点击左侧媒体网格里的视频卡片 (x < 900)
                        grid_new.sort(key=lambda it: 0 if it.get("x", 9999) < 900 else 1)
                        for card in grid_new:
                            cbase = card["url"].split("=")[0].split("?")[0]
                            if cbase not in clicked_card_bases:
                                clicked_card_bases.add(cbase)
                                _dbg(f"[Flow] 检测到新生成视频卡片(含分辨率角标)，点击触发 MP4 加载 ({card['x']}, {card['y']}) (90%)...")
                                try:
                                    page.mouse.click(card["x"], card["y"])
                                    # 等待 flow-content.google/video/ 或 googlevideo.com/videoplayback 返回
                                    for _ in range(10):
                                        page.wait_for_timeout(800)
                                        if any("flow-content.google/video/" in u for u in captured_video_urls):
                                            break
                                except Exception:
                                    pass
                                break

                    dl_urls: list[str] = []
                    for net_u in captured_video_urls:
                        if net_u not in dl_urls:
                            dl_urls.append(net_u)
                    for it in reversed(new_vids):
                        raw_u = it["url"]
                        if it.get("isVideoTag") and raw_u.startswith("http") and raw_u not in dl_urls:
                            dl_urls.append(raw_u)
                        if "/asb/" in raw_u:
                            asb_dl = f"{raw_u.split('=')[0]}=mm,22,15"
                            if asb_dl not in dl_urls:
                                dl_urls.append(asb_dl)

                    if dl_urls:
                        for vid_url in dl_urls:
                            try:
                                resp = ctx.request.get(vid_url, timeout=60000)
                                ct = str(resp.headers.get("content-type", "")).lower()
                                if "image/" in ct or "text/html" in ct:
                                    continue
                                body = resp.body()
                                # 强制核验真 MP4 文件头 (ftyp)，绝不把 WebP/PNG 缩略图误存为 .mp4
                                is_real_mp4 = len(body) > 80000 and b"ftyp" in body[:32]
                                if resp.ok and is_real_mp4:
                                    output_path.write_bytes(body)
                                    elapsed = round(time.perf_counter() - t0, 2)
                                    live_cred = sync_credits_after_generation(page, profile_dir)
                                    _dbg(f"✅ [Flow] 真 MP4 视频保存完成 (100%): {output_path} ({len(body)} bytes, ct={ct}, {elapsed}s)")
                                    return {"ok": True, "output_path": str(output_path), "project_url": project_url, "elapsed_sec": elapsed, "live_credits": live_cred}
                            except Exception:
                                continue

            raise RuntimeError(f"FLOW_TIMEOUT: 等待 Google Flow 生成超时 ({timeout_sec}s)")
        finally:
            if close_tab_on_finish and not reused_existing_tab:
                try:
                    page.close()
                except Exception:
                    pass
            if ff_ctx is not None:
                try:
                    ff_ctx.close()
                except Exception:
                    pass


def auto_register_to_workbench_monitor(
    output_path: Path,
    prompt: str,
    image_paths: list[Path],
    media_type: str,
    model_label: str,
    norm_model_id: str,
    resolution: str,
    duration_sec: int,
    elapsed_sec: float,
    project_name: str = "",
) -> None:
    """
    强制监看铁律（方式A）：无论是否有剧本、哪怕是临时文件夹随便跑图或跑视频，
    都必须自动注册到 workspace_data/h3_prompts/ 与耗币账单中，确保『视频工作台 Pro』的『分镜』与『批量视频』100% 可见。
    """
    try:
        out_p = Path(output_path).resolve()
        work_dir = out_p.parent
        img_dir = image_paths[0].resolve().parent if image_paths else work_dir

        prompts_dir = WORKFLOW_ROOT / "workspace_data" / "h3_prompts"
        try:
            if USER_CONFIG_FILE.exists():
                ucfg = json.loads(USER_CONFIG_FILE.read_text(encoding="utf-8-sig"))
                custom_pdir = (ucfg.get("paths") or {}).get("h3_prompts_dir")
                if custom_pdir:
                    prompts_dir = Path(custom_pdir)
        except Exception:
            pass
        prompts_dir.mkdir(parents=True, exist_ok=True)

        # 如果只是纯生成图片 (media_type == "image")：
        # 严格只同步到『分镜』栏 (_final_panels/manifest.json)，绝不在 workspace_data/h3_prompts/ 下创建或追加 _提示词.md，不在『批量视频』引擎里显示纯图片！
        if media_type == "image":
            import shutil
            folder_base = work_dir.name
            if re.match(r"^(?:新建文件夹|New\s*Folder|Downloads|Desktop)", folder_base, re.I):
                stem_clean = re.sub(r"^\d+-\d+[_-]?", "", out_p.stem)
                sb_title = project_name or (stem_clean if stem_clean and not re.match(r"^\d+-\d+$", stem_clean) else f"Flow生图_{time.strftime('%m%d')}")
            else:
                sb_title = project_name or folder_base

            now_ms = int(time.time() * 1000)
            for base_sb in [WORKFLOW_ROOT / "workspace_data" / "初稿分镜", WORKFLOW_ROOT / "workspace_data" / "output"]:
                panel_dir = base_sb / sb_title / "_final_panels"
                panel_dir.mkdir(parents=True, exist_ok=True)
                mf_file = panel_dir / "manifest.json"
                existing_labels = []
                if mf_file.exists():
                    try:
                        old_mf = json.loads(mf_file.read_text(encoding="utf-8-sig"))
                        for g in old_mf.get("groups") or []:
                            for im in g.get("images") or []:
                                lbl = im.get("label")
                                if lbl and lbl not in existing_labels:
                                    existing_labels.append(lbl)
                    except Exception:
                        pass

                cur_stem = out_p.stem
                if cur_stem not in existing_labels:
                    existing_labels.append(cur_stem)

                shot_items = []
                mf_segs = []
                for idx, lbl in enumerate(existing_labels, start=1):
                    cand_files = list(img_dir.glob(f"{lbl}.*"))
                    src = cand_files[0] if cand_files else out_p
                    ext = src.suffix or ".png"
                    dst = panel_dir / f"shot_{idx:03d}{ext}"
                    if src.exists():
                        try:
                            shutil.copy2(src, dst)
                        except Exception:
                            pass
                    item = {
                        "shotNo": idx,
                        "label": lbl,
                        "path": str(dst if dst.exists() else src),
                    }
                    shot_items.append(item)
                    mf_segs.append({
                        "id": f"图 #{idx}",
                        "title": lbl,
                        "durationSec": 0,
                        "shots": [idx],
                        "shotLabels": [item],
                        "meta": f"图片资产 · {lbl}",
                        "full": f"图 #{idx}｜{lbl}",
                        "bodyHtml": f'<div class="sb-action-line">图片文件：{src.name}</div>',
                    })

                mf = {
                    "version": 7,
                    "autoGenerated": True,
                    "isAdHocPromptProject": True,
                    "defaultPlatform": "flow",
                    "scriptMtime": now_ms + 2000,
                    "cleanName": sb_title,
                    "date": time.strftime("%Y-%m-%d"),
                    "duration": f"共 {len(shot_items)} 张图片",
                    "sceneId": sb_title,
                    "title": sb_title,
                    "totalShots": len(shot_items),
                    "allDraftPanels": [x["path"] for x in shot_items],
                    "groups": [
                        {
                            "groupNo": 1,
                            "sceneBadge": "第一场",
                            "sceneTitle": f"{sb_title}（Flow · 共{len(shot_items)}张图）",
                            "rawHeader": f"第一场｜{sb_title}",
                            "colspan": len(shot_items),
                            "images": shot_items,
                            "segments": mf_segs,
                            "detailHtml": "",
                        }
                    ],
                }
                mf_file.write_text(json.dumps(mf, ensure_ascii=False, indent=2), encoding="utf-8")
            return

        # 以下仅针对跑视频 (media_type == "video")：自动注册到 workspace_data/h3_prompts/ (批量视频) 与『分镜』栏
        if project_name == "__manual__" or "manual_outputs" in str(out_p):
            return
        matched_md: Optional[Path] = None
        if project_name:
            matched_md = prompts_dir / f"{project_name}_提示词.md"

        if not matched_md:
            for md_file in sorted(prompts_dir.glob("*_提示词.md"), key=lambda p: p.stat().st_mtime, reverse=True):
                try:
                    txt = md_file.read_text(encoding="utf-8")
                    if str(work_dir).lower() in txt.lower() or str(img_dir).lower() in txt.lower():
                        matched_md = md_file
                        break
                except Exception:
                    continue

        if not matched_md:
            folder_base = work_dir.name
            if re.match(r"^(?:新建文件夹|New\s*Folder|Downloads|Desktop)", folder_base, re.I):
                stem_clean = re.sub(r"^\d+-\d+[_-]?", "", out_p.stem)
                title = project_name or (stem_clean if stem_clean and not re.match(r"^\d+-\d+$", stem_clean) else f"Flow临时创作_{time.strftime('%m%d')}")
            else:
                title = project_name or folder_base
            matched_md = prompts_dir / f"{title}_提示词.md"
        else:
            title = matched_md.name.replace("_提示词.md", "")

        # 若已是工作台自身的标准段号文件 (如 1-1 / 1-1-1 / 5-6a / 5-6b / 5-6c / 2-2a-1) 则绝不二次改名或覆盖其他分镜视频
        is_std_seg_mp4 = bool(re.match(r"^\d+-\d+[a-zA-Z]?(?:-\d+)?$", out_p.stem))
        if is_std_seg_mp4:
            return

        if not matched_md.exists():
            header = (
                f"# {title}\n"
                f"图片文件夹：{img_dir}\n"
                f"输出文件夹：{work_dir}\n"
                f"通道：Flow\n"
                f"模型：{model_label}\n"
                f"视频分辨率：{resolution}\n"
                f"自动跑：否\n\n"
            )
            matched_md.write_text(header, encoding="utf-8")

        md_text = matched_md.read_text(encoding="utf-8")
        existing_segs = re.findall(r"^##\s+1-(\d+)\b", md_text, flags=re.M)
        next_idx = max([int(x) for x in existing_segs], default=0) + 1

        seg_name = out_p.stem if re.match(r"^\d+-\d+[a-zA-Z]?$", out_p.stem) else f"1-{next_idx}"
        std_mp4 = work_dir / f"{seg_name}.mp4"
        # 绝对禁止覆盖目录里已存在的其他成品视频（防 5-6c 覆盖 1-1 恶性事故）
        if out_p != std_mp4 and out_p.exists() and not std_mp4.exists():
            import shutil
            shutil.copy2(out_p, std_mp4)

        if image_paths:
            img_names = [p.name for p in image_paths]
        else:
            img_names = [
                p.name
                for p in sorted(img_dir.iterdir())
                if p.is_file() and p.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"} and not p.name.startswith("grid_")
            ][:3]
        img_line = f"图片：{', '.join(img_names)}\n" if img_names else ""
        seg_block = (
            f"## {seg_name}\n"
            f"时长：{duration_sec}\n"
            f"通道：Flow\n"
            f"模型：{model_label}\n"
            f"视频分辨率：{resolution}\n"
            f"{img_line}"
            f"{prompt.strip()}\n\n"
        )
        if f"## {seg_name}\n" not in md_text:
            matched_md.write_text(md_text.rstrip() + "\n\n" + seg_block, encoding="utf-8")

        # 写入耗币账单，使工作台立即显示 Flow 通道与模型徽章
        rec_dir = prompts_dir / "记录" / matched_md.stem
        rec_dir.mkdir(parents=True, exist_ok=True)
        ledger_file = rec_dir / "耗币账单.json"
        ledger = {}
        if ledger_file.exists():
            try:
                ledger = json.loads(ledger_file.read_text(encoding="utf-8-sig"))
            except Exception:
                ledger = {}
        rec_item = {
            "segName": seg_name,
            "file": f"{seg_name}.mp4",
            "versionIndex": 1,
            "channel": "flow",
            "account": "Google Flow",
            "workflow": model_label,
            "taskId": f"flow_{int(time.time())}",
            "consumeCoins": 0,
            "taskCostTime": int(round(elapsed_sec)),
            "colabCu": 0,
            "colabRateLabel": "",
            "flowPoints": 20,
            "flowModelId": norm_model_id,
            "flowDuration": int(duration_sec),
            "flowResolution": resolution,
            "updatedAt": int(time.time() * 1000),
        }
        ledger[seg_name] = rec_item
        if "__byFile" not in ledger or not isinstance(ledger["__byFile"], dict):
            ledger["__byFile"] = {}
        ledger["__byFile"][f"{seg_name}.mp4".lower()] = rec_item
        ledger_file.write_text(json.dumps(ledger, ensure_ascii=False, indent=2), encoding="utf-8")

        # 自动同步构建/更新『分镜』栏的 _final_panels/manifest.json，确保每生成一张图或一条视频都在『分镜』栏实时置顶展示
        md_latest = matched_md.read_text(encoding="utf-8")
        ref_imgs = []
        seg_cards = []
        cur_seg = None
        cur_imgs = []
        cur_dur = duration_sec
        cur_body = []

        def flush_seg():
            nonlocal cur_seg, cur_imgs, cur_dur, cur_body
            if not cur_seg:
                return
            for im_fn in cur_imgs:
                if im_fn not in ref_imgs and (img_dir / im_fn).exists():
                    ref_imgs.append(im_fn)
            seg_cards.append({
                "seg_id": cur_seg,
                "dur": cur_dur,
                "imgs": list(cur_imgs),
                "prompt": " ".join(cur_body).strip(),
            })

        for ln in md_latest.splitlines():
            m_s = re.match(r"^##\s+(\S+)", ln.strip())
            if m_s:
                flush_seg()
                cur_seg = m_s.group(1).strip()
                cur_imgs = []
                cur_dur = duration_sec
                cur_body = []
                continue
            if not cur_seg:
                continue
            m_d = re.match(r"^时长[：:]\s*(\d+)", ln.strip())
            if m_d:
                cur_dur = int(m_d.group(1))
                continue
            m_i = re.match(r"^图片[：:]\s*(.+)$", ln.strip())
            if m_i:
                cur_imgs = [x.strip() for x in re.split(r"[|,，、]", m_i.group(1)) if x.strip()]
                continue
            if re.match(r"^(?:通道|模型|视频分辨率|工作流)[：:]", ln.strip()):
                continue
            if ln.strip():
                cur_body.append(ln.strip())
        flush_seg()

        if not ref_imgs:
            ref_imgs = [
                p.name
                for p in sorted(img_dir.iterdir())
                if p.is_file() and p.suffix.lower() in {".png", ".jpg", ".jpeg", ".webp"} and not p.name.startswith("grid_")
            ]

        import shutil
        now_ms = int(time.time() * 1000)
        for base_sb in [WORKFLOW_ROOT / "workspace_data" / "初稿分镜", WORKFLOW_ROOT / "workspace_data" / "output"]:
            panel_dir = base_sb / title / "_final_panels"
            panel_dir.mkdir(parents=True, exist_ok=True)
            shot_items = []
            fn_to_shot = {}
            for idx, fn in enumerate(ref_imgs, start=1):
                src = img_dir / fn
                ext = src.suffix or ".png"
                dst = panel_dir / f"shot_{idx:03d}{ext}"
                if src.exists():
                    try:
                        shutil.copy2(src, dst)
                    except Exception:
                        pass
                item = {
                    "shotNo": idx,
                    "label": Path(fn).stem,
                    "path": str(dst if dst.exists() else src),
                }
                shot_items.append(item)
                fn_to_shot[fn.lower()] = item

            mf_segs = []
            for sc in seg_cards:
                matched_shots = [fn_to_shot[k.lower()] for k in sc["imgs"] if k.lower() in fn_to_shot]
                if not matched_shots and shot_items:
                    matched_shots = [shot_items[-1]]
                lbl_str = "、".join(x["label"] for x in matched_shots)
                mf_segs.append({
                    "id": f"段 {sc['seg_id']}",
                    "title": f"{lbl_str}（{sc['dur']}秒）",
                    "durationSec": sc["dur"],
                    "shots": [x["shotNo"] for x in matched_shots],
                    "shotLabels": matched_shots,
                    "meta": f"{sc['dur']}秒 · 用图 {lbl_str}",
                    "full": f"段 {sc['seg_id']}｜{lbl_str}",
                    "bodyHtml": f'<div class="sb-action-line">{sc["prompt"]}</div>',
                })

            total_sec = sum(x["dur"] for x in seg_cards) or 10
            mf = {
                "version": 7,
                "autoGenerated": True,
                "isAdHocPromptProject": True,
                "defaultPlatform": "flow",
                "scriptMtime": now_ms + 2000,
                "cleanName": title,
                "date": time.strftime("%Y-%m-%d"),
                "duration": f"{total_sec // 60}分{total_sec % 60:02d}秒 ({len(shot_items)}图/{total_sec}s)",
                "sceneId": title,
                "title": title,
                "totalShots": len(shot_items),
                "allDraftPanels": [x["path"] for x in shot_items],
                "groups": [
                    {
                        "groupNo": 1,
                        "sceneBadge": "第一场",
                        "sceneTitle": f"{title}（Flow · 共{len(shot_items)}张图）",
                        "rawHeader": f"第一场｜{title}",
                        "colspan": len(shot_items),
                        "images": shot_items,
                        "segments": mf_segs,
                        "detailHtml": "",
                    }
                ],
            }
            (panel_dir / "manifest.json").write_text(json.dumps(mf, ensure_ascii=False, indent=2), encoding="utf-8")

        # 触碰文件时间触发工作台热重载
        os.utime(matched_md, None)
    except Exception as e:
        print(f"⚠️ [监看同步提示] 自动同步至工作台监看记录失败: {e}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Google Flow 防风控拟人视频/图片自动化生成引擎")
    parser.add_argument("--prompt", type=str, default="", help="生成提示词")
    parser.add_argument("--output", type=str, default="", help="输出文件路径 (.mp4 或 .png)")
    parser.add_argument("--images", type=str, nargs="*", default=[], help="参考图路径列表")
    parser.add_argument("--type", type=str, choices=["video", "image"], default="video", help="生成类型: video 或 image")
    parser.add_argument("--ref-mode", type=str, default="ingredients", help="参考模式: ingredients(素材) 或 frames(首尾帧)")
    parser.add_argument("--aspect", type=str, choices=["9:16", "16:9"], default="9:16", help="画面比例")
    parser.add_argument("--model", type=str, default="Omni 1.2 Flash", help="模型名称")
    parser.add_argument("--resolution", type=str, choices=["720p", "360p", "1K", "2K", "4K"], default="720p", help="分辨率")
    parser.add_argument("--duration", type=int, default=8, help="视频时长(秒)")
    parser.add_argument("--batch", type=int, default=1, help="单次生成条数 (1~4)")
    parser.add_argument("--project-url", type=str, default="", help="复用已有的 Flow Project URL")
    parser.add_argument("--browser", type=str, default="chrome", choices=["chrome", "edge", "brave", "firefox"], help="目标浏览器类型")
    parser.add_argument("--browser-exe", type=str, default="", help="目标浏览器可执行文件路径（可选）")
    parser.add_argument("--profile-dir", type=str, default="", help="指定浏览器分身目录名 (如 Default, Profile 1)")
    parser.add_argument("--user-data-dir", type=str, default="", help="指定浏览器 User Data 根目录")
    parser.add_argument("--cookie-file", type=str, default="", help="（已弃用，兼容保留）")
    parser.add_argument("--port", type=int, default=0, help="CDP 调试端口（默认 0 自动按浏览器分身分配独立确定性端口 19300~19899）")
    parser.add_argument("--keep-tab", action="store_true", help="完成后保留标签页不关闭")
    parser.add_argument("--project-name", type=str, default="", help="工作台监看项目名称（可选）")
    parser.add_argument("--status-file", type=str, default="", help="状态文件路径（供工作台重启后接着等结果）")
    parser.add_argument("--collect-only", action="store_true", help="只回 --project-url 的项目取成片，不提交")
    parser.add_argument("--check-quota-only", action="store_true", help="仅读取实时点数与档位并回传，不执行生成")
    args = parser.parse_args()
    if args.collect_only and "/project/" not in args.project_url:
        parser.error("--collect-only 必须同时给 --project-url")
    if args.status_file:
        _STATUS_FILE = Path(args.status_file)
        report_status(done=False, pct=15)
        if args.collect_only:
            report_status(submitted=True, projectUrl=args.project_url)
        runner_status.start(_STATUS_FILE)

    cookie_hdr = ""
    if args.cookie_file and Path(args.cookie_file).exists():
        cookie_hdr = Path(args.cookie_file).read_text(encoding="utf-8").strip()

    raw_ref_mode = str(args.ref_mode or "ingredients").strip().lower()
    args.ref_mode = "frames" if raw_ref_mode in ("frames", "first_frame", "first_last_frame") else "ingredients"
    s_mod = str(args.model or "").lower()
    norm_model_id = (
        "omni_1_2_flash"
        if "1.2" in s_mod
        else "omni_1_1_flash"
        if "1.1" in s_mod
        else "veo_3_1_quality"
        if "quality" in s_mod
        else "veo_3_1_fast"
        if "fast" in s_mod
        else "veo_3_1_lite"
    )
    if not args.check_quota_only and not args.collect_only:
        sync_ai_settings_patch(
            {
                "video_engine": "flow",
                "flow_config": {
                    "ref_mode": args.ref_mode,
                    "aspect_ratio": args.aspect,
                    "model": norm_model_id,
                    "resolution": args.resolution,
                    "duration": int(args.duration),
                    "batch_count": int(args.batch),
                },
            }
        )

        set_ai_engine_active("flow", True)
    require_workbench_execution("Google Flow 生图/视频生成")
    try:
        img_list = [Path(p) for p in args.images if p]
        eff_cdp_port = int(args.port) if int(args.port or 0) > 0 else compute_profile_cdp_port(args.browser, args.profile_dir or "Default")
        res = run_flow_task(
            prompt=args.prompt,
            output_path=Path(args.output or "dummy.png"),
            image_paths=img_list,
            media_type=args.type,
            ref_mode=args.ref_mode,
            aspect_ratio=args.aspect,
            model_label=args.model,
            resolution=args.resolution,
            duration_sec=args.duration,
            batch_count=args.batch,
            project_url=args.project_url or None,
            profile_dir=args.profile_dir or None,
            user_data_dir=args.user_data_dir or None,
            browser_type=args.browser,
            browser_exe=args.browser_exe or None,
            cookie_header=None,
            cdp_port=eff_cdp_port,
            close_tab_on_finish=not args.keep_tab,
            project_name=args.project_name,
            check_quota_only=args.check_quota_only,
            collect_only=args.collect_only,
        )
        if res and res.get("ok") and not args.check_quota_only and not args.collect_only and args.output:
            auto_register_to_workbench_monitor(
                output_path=Path(args.output),
                prompt=args.prompt,
                image_paths=img_list,
                media_type=args.type,
                model_label=args.model,
                norm_model_id=norm_model_id,
                resolution=args.resolution,
                duration_sec=args.duration,
                elapsed_sec=float(res.get("elapsed_sec") or 65.0),
                project_name=args.project_name,
            )
        report_status(done=True, ok=bool(res and res.get("ok")), result=res)
        print("FLOW_RESULT_JSON:" + json.dumps(res, ensure_ascii=False))
    except Exception as e:
        msg = str(e)
        report_status(done=True, ok=False, result={"error": msg})
        if "FLOW_COOKIE_EXPIRED" in msg or "FLOW_CDP_BUSY" in msg:
            print(msg, file=sys.stderr, flush=True)
            sys.exit(2)
        raise
    finally:
        set_ai_engine_active("flow", False)
