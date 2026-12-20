from __future__ import annotations

import argparse
import base64
import html as html_lib
import json
import os
import re
import sys
import time
from contextlib import contextmanager
from pathlib import Path

sys.pycache_prefix = str(Path(__file__).resolve().parent.parent / ".runtime" / "__pycache__")
try:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

from playwright.sync_api import sync_playwright, Page

from config import (
    BRAVE_CDP_PORT,
    BRAVE_EXECUTABLE,
    BRAVE_PROFILE_DIR,
    BROWSER_ENGINE,
    BROWSER_PROFILE_DIR,
    CHATGPT_URL,
    CHROME_EXECUTABLE,
    FIREFOX_PROFILE_DIR,
    GOOGLE_DOC_URL,
    GROK_URL,
    OUTPUT_DIR,
    list_brave_profiles,
    load_user_config,
    notify_workbench_control,
    resolve_brave_profile_binding,
    set_ai_engine_active,
    sync_ai_settings_patch,
)
from crop_grid import crop_3x3_grid


import subprocess
import urllib.parse
import urllib.request

CDP_URL = "http://127.0.0.1:9222"
BRAVE_CDP_URL = f"http://127.0.0.1:{BRAVE_CDP_PORT}"
_ACTIVE_BRAVE_PROFILE_OVERRIDE: str | None = None
_ACTIVE_CHROME_PORT_OVERRIDE: int = 0
_ACTIVE_CHROME_USER_DATA_OVERRIDE: str = ""
_ACTIVE_CHROME_PROFILE_OVERRIDE: str = ""


def ensure_brave_cdp_running(profile_name: str | None = None) -> dict:
    """确保指定分身名对应的专属 Brave 独立沙盒已经常驻启动（按分身名隔离目录与端口，绝不与小店/日常 Brave 混淆或抢锁）"""
    binding = resolve_brave_profile_binding(profile_name or _ACTIVE_BRAVE_PROFILE_OVERRIDE)
    cdp_url = binding["cdp_url"]
    port = binding["port"]
    profile_dir = binding["user_data_dir"]
    display_name = binding["name"]

    try:
        urllib.request.urlopen(f"{cdp_url}/json/version", timeout=2)
        return binding
    except Exception:
        pass

    if not Path(BRAVE_EXECUTABLE).exists():
        raise RuntimeError(f"未找到 Brave 浏览器程序：{BRAVE_EXECUTABLE}，请先安装 Brave 或检查路径。")

    profile_dir.mkdir(parents=True, exist_ok=True)
    cmd = [
        BRAVE_EXECUTABLE,
        "--remote-debugging-address=127.0.0.1",
        f"--remote-debugging-port={port}",
        "--remote-debugging-address=127.0.0.1",
        f"--user-data-dir={profile_dir}",
        "--disable-blink-features=AutomationControlled",
        "--mute-audio",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        GROK_URL,
        CHATGPT_URL,
        GOOGLE_DOC_URL,
    ]
    subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(15):
        time.sleep(1)
        try:
            urllib.request.urlopen(f"{cdp_url}/json/version", timeout=1)
            return binding
        except Exception:
            pass
    raise RuntimeError(f"无法连接本地 Brave 分身 [{display_name}] ({cdp_url}) 调试端口，请检查是否有异常残留进程。")


def ensure_chrome_cdp_running():
    """确保带指定调试端口的独立 Chrome 已经启动（支持企业级沙盒端口 23000+/24000+ 与 9222 备用浏览器）"""
    eff_port = _ACTIVE_CHROME_PORT_OVERRIDE if _ACTIVE_CHROME_PORT_OVERRIDE > 0 else 9222
    eff_url = f"http://127.0.0.1:{eff_port}"
    eff_ud = _ACTIVE_CHROME_USER_DATA_OVERRIDE or str(BROWSER_PROFILE_DIR)
    try:
        urllib.request.urlopen(f"{eff_url}/json/version", timeout=2)
        return eff_url
    except Exception:
        pass

    cmd = [
        CHROME_EXECUTABLE,
        f"--remote-debugging-port={eff_port}",
        "--remote-debugging-address=127.0.0.1",
        f"--user-data-dir={eff_ud}",
        "--disable-blink-features=AutomationControlled",
        "--mute-audio",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
    ]
    if _ACTIVE_CHROME_PROFILE_OVERRIDE:
        cmd.append(f"--profile-directory={_ACTIVE_CHROME_PROFILE_OVERRIDE}")
    if eff_port != 9222:
        cmd.extend(["--window-position=-32000,-32000", "--window-size=1280,860"])
    else:
        cmd.extend([GROK_URL, CHATGPT_URL, GOOGLE_DOC_URL])

    popen_kwargs = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    if os.name == "nt" and eff_port != 9222:
        si = subprocess.STARTUPINFO()
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si.wShowWindow = 7
        popen_kwargs["startupinfo"] = si
    subprocess.Popen(cmd, **popen_kwargs)
    for _ in range(15):
        time.sleep(1)
        try:
            urllib.request.urlopen(f"{eff_url}/json/version", timeout=1)
            return eff_url
        except Exception:
            pass
    raise RuntimeError(f"无法连接本地 Chrome {eff_port} 调试端口，请检查沙盒登录态或切换应急备用浏览器。")


def resolve_browser_engine(browser_override: str | None = None) -> str:
    if browser_override and str(browser_override).strip().lower() in ("brave", "firefox", "chrome"):
        return str(browser_override).strip().lower()
    live_cfg = load_user_config()
    eng = str(live_cfg.get("browser_engine") or BROWSER_ENGINE or "brave").strip().lower()
    return eng if eng in ("brave", "firefox", "chrome") else "brave"


@contextmanager
def open_browser_context(p, browser_engine: str | None = None, brave_profile: str | None = None):
    """统一浏览器会话：brave 按分身名走专属防锁常驻 CDP（与小店 Agent 和日常浏览器彻底隔离）；firefox 走独立持久化直连；chrome 走原 9222 CDP"""
    engine = resolve_browser_engine(browser_engine)
    if engine == "brave":
        binding = ensure_brave_cdp_running(brave_profile)
        browser = p.chromium.connect_over_cdp(binding["cdp_url"])
        ctx = browser.contexts[0] if browser.contexts else browser.new_context()
        yield ctx
    elif engine == "firefox":
        FIREFOX_PROFILE_DIR.mkdir(parents=True, exist_ok=True)
        ctx = p.firefox.launch_persistent_context(
            user_data_dir=str(FIREFOX_PROFILE_DIR),
            headless=False,
            viewport={"width": 1440, "height": 900},
        )
        try:
            yield ctx
        finally:
            try:
                ctx.close()
            except Exception:
                pass
    else:
        live_cdp_url = ensure_chrome_cdp_running()
        browser = p.chromium.connect_over_cdp(live_cdp_url or CDP_URL)
        ctx = browser.contexts[0] if browser.contexts else browser.new_context()
        yield ctx


def open_in_firefox_container(ctx, target_url: str, container_name: str = "Google-2", wait_ms: int = 4500) -> Page:
    """
    通过开源扩展 'Open external links in a container' 在指定火狐容器（如 Google-2）中自动打开页面。
    若未安装扩展或容器跳转未触发，则优雅降级为普通标签页，绝不中断流程。
    """
    existing = set(ctx.pages)
    encoded = urllib.parse.quote(target_url, safe="")
    container_url = f"ext+container:name={urllib.parse.quote(container_name)}&url={encoded}"
    launcher = ctx.new_page()
    try:
        launcher.goto(container_url, wait_until="domcontentloaded", timeout=15000)
    except Exception:
        # 协议重定向被扩展拦截时会立即关闭/中止原导航，属于正常现象
        pass

    deadline = time.time() + (wait_ms / 1000.0)
    target_host = urllib.parse.urlparse(target_url).netloc.lower()
    while time.time() < deadline:
        for pg in ctx.pages:
            if pg not in existing and pg != launcher:
                try:
                    u = (pg.url or "").lower()
                    if target_host and target_host in u:
                        try:
                            if not launcher.is_closed():
                                launcher.close()
                        except Exception:
                            pass
                        print(f"[Firefox 容器] 已在 [{container_name}] 容器中打开: {pg.url}")
                        return pg
                except Exception:
                    pass
        time.sleep(0.3)

    # 若 launcher 本身被直接导航到了目标站点，直接复用
    try:
        if not launcher.is_closed() and target_host and target_host in (launcher.url or "").lower():
            print(f"[Firefox 容器] 已在当前页打开 [{container_name}]: {launcher.url}")
            return launcher
    except Exception:
        pass

    # 兜底降级：直接普通打开
    fallback = launcher if not launcher.is_closed() else ctx.new_page()
    fallback.goto(target_url, wait_until="domcontentloaded")
    return fallback


def generate_grid_on_gpt_with_failover(
    ctx,
    prompt: str,
    save_path: Path,
    browser_engine: str,
    aspect_ratio: str = "9:16",
    secondary_container: str = "Google-2",
    ref_images: Optional[List[str]] = None,
) -> float:
    """
    双 GPT 账号自动容灾生图：
    - 优先使用默认容器（GPT 账号 1）
    - 在火狐模式下，若账号 1 遇到限流/超时/异常，自动切到 Google-2 容器（GPT 账号 2）重试！
    """
    gpt_page = None
    for pg in ctx.pages:
        if "chatgpt.com" in (pg.url or ""):
            gpt_page = pg
            break
    if not gpt_page:
        gpt_page = ctx.new_page()

    try:
        return generate_grid_on_gpt(gpt_page, prompt, save_path, aspect_ratio=aspect_ratio, ref_images=ref_images)
    except Exception as first_err:
        if browser_engine != "firefox" or not secondary_container:
            raise
        print(f"⚠️ [GPT 账号 1 受限/超时] {first_err}")
        print(f"🔄 正在自动切换至火狐容器 [{secondary_container}] 使用 GPT 账号 2 重试生图...")
        gpt2_page = open_in_firefox_container(ctx, CHATGPT_URL, container_name=secondary_container)
        return generate_grid_on_gpt(gpt2_page, prompt, save_path, aspect_ratio=aspect_ratio, ref_images=ref_images)


def init_login_mode(browser_override: str | None = None):
    """首次准备模式：弹出独立安全浏览器窗口，让用户登录 Grok、ChatGPT 和 Google Docs"""
    engine = resolve_browser_engine(browser_override)
    if engine == "brave":
        ensure_brave_cdp_running()
        print("=" * 60)
        print(f"🦁 已为您弹出专属安全 Brave 浏览器窗口（端口 127.0.0.1:{BRAVE_CDP_PORT}，与公司 Chrome 彻底隔离）！")
        print(f"   独立沙盒目录: {BRAVE_PROFILE_DIR}")
        print("请在该窗口中完成登录（建议点击地址栏右上角狮子头关闭这 3 个站的 Shields 拦截）：")
        print("  1. 标签页 1 (Grok Imagine) 已登录账号")
        print("  2. 标签页 2 (ChatGPT) 已登录账号")
        print("  3. 标签页 3 (Google《生图文档》) 已登录且拥有『编辑』权限")
        print("💡 登录完成后，请将该 Brave 窗口【最小化】常驻后台即可，无需关闭！")
        print("=" * 60)
        return
    if engine == "firefox":
        print("=" * 60)
        print("🦊 正在弹出独立安全火狐浏览器窗口（与您日常火狐彻底隔离）...")
        print(f"   独立资料夹: {FIREFOX_PROFILE_DIR}")
        print("请在该窗口中完成登录：")
        print("  1. 标签页 1 (Grok Imagine)")
        print("  2. 标签页 2 (ChatGPT)")
        print("  3. 标签页 3 (Google《生图文档》，确认拥有编辑权限)")
        print("💡 全部登录完成后，直接关闭该火狐窗口即可自动保存登录态！")
        print("=" * 60)
        with sync_playwright() as p:
            with open_browser_context(p, "firefox") as ctx:
                p1 = ctx.pages[0] if ctx.pages else ctx.new_page()
                p1.goto(GROK_URL, wait_until="domcontentloaded")
                p2 = ctx.new_page()
                p2.goto(CHATGPT_URL, wait_until="domcontentloaded")
                p3 = ctx.new_page()
                p3.goto(GOOGLE_DOC_URL, wait_until="domcontentloaded")
                while ctx.pages:
                    try:
                        ctx.pages[0].wait_for_timeout(1000)
                    except Exception:
                        break
        print("✅ 火狐独立登录态已保存！")
        return

    ensure_chrome_cdp_running()
    print("=" * 60)
    print("✅ 已为您弹出独立 Chrome 浏览器窗口（包含 Grok、ChatGPT 与 Google 文档三个标签页）！")
    print("请在该窗口中确认：")
    print("  1. 标签页 1 (Grok Imagine) 已登录账号")
    print("  2. 标签页 2 (ChatGPT) 已登录账号（如使用 GPT 生图）")
    print("  3. 标签页 3 (Google 文档) 已登录且拥有『编辑』权限")
    print("💡 登录完成后，请将该窗口【最小化】留在后台即可，不要关闭它！")
    print("=" * 60)


def generate_grid_on_grok(
    page: Page,
    prompt: str,
    save_path: Path,
    timeout_sec: int = 180,
    aspect_ratio: str = "9:16",
    quality_mode: str = "quality",
    ref_images: Optional[List[str]] = None,
) -> float:
    """在 Grok Imagine 页面切换画幅比例、上传参考图(可选)、发送提示词并下载高清原图，返回耗时（秒）"""
    t0 = time.perf_counter()
    target_ratio = aspect_ratio or "9:16"
    print(f"[Step 1] 正在定位 Grok Imagine 页面并设置 {target_ratio} 画幅...")
    if "grok.com/imagine" not in page.url:
        page.goto(GROK_URL, wait_until="domcontentloaded")
        page.wait_for_timeout(5500)
    else:
        page.bring_to_front()
        page.wait_for_timeout(2000)

    # 关闭可能打开的弹窗菜单
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)

    # 自动检查并切换画幅比例
    all_ratios = ["9:16", "2:3", "3:2", "1:1", "16:9"]
    for ratio_label in all_ratios:
        if ratio_label == target_ratio:
            continue
        btn = page.locator(f"button:has-text('{ratio_label}')").first
        if btn.count() > 0 and btn.is_visible():
            try:
                btn.click(force=True, timeout=5000)
                page.wait_for_timeout(400)
                opt_target = page.get_by_text(target_ratio, exact=False).first
                if opt_target.count() > 0 and opt_target.is_visible():
                    opt_target.click(force=True, timeout=5000)
                    page.wait_for_timeout(400)
            except Exception as e:
                print(f"[Step 1] 切换画幅比例跳过: {e}")
            break

    # 画质模式切换（质量 2.0 / 速度）
    q_candidates = (
        ["速度", "Speed"]
        if str(quality_mode).lower() == "speed"
        else ["质量 2.0", "质量", "Quality 2.0", "Quality"]
    )
    for q_label in q_candidates:
        q_btn = page.get_by_text(q_label, exact=False).first
        if q_btn.count() > 0 and q_btn.is_visible():
            try:
                q_btn.click(force=True, timeout=5000)
                print(f"[Step 1] 已切换 Grok 画质模式: {q_label}")
                page.wait_for_timeout(500)
            except Exception as e:
                print(f"[Step 1] 切换 Grok 画质跳过: {e}")
            break
    try:
        page.keyboard.press("Escape")
        page.wait_for_timeout(200)
    except Exception:
        pass

    # 若携带参考图，自动通过页面 file input 挂载
    if ref_images:
        valid_refs = [str(p) for p in ref_images if p and Path(p).exists()]
        if valid_refs:
            file_inp = page.locator("input[type='file']").first
            if file_inp.count() > 0:
                file_inp.set_input_files(valid_refs)
                print(f"[Step 1] 已向 Grok 挂载 {len(valid_refs)} 张参考图")
                page.wait_for_timeout(1500)

    before_imgs = set(
        page.evaluate(
            """() => Array.from(document.querySelectorAll('img'))
                .map(img => img.src)
                .filter(Boolean)"""
        )
    )

    # 定位 Grok Imagine 的输入框（前置登录态与验证快检，防止未登录时盲等 180 秒）
    input_locator = page.locator("div.ProseMirror[contenteditable='true'], div.query-bar-editor, textarea:visible").first
    try:
        input_locator.wait_for(state="visible", timeout=15000)
    except Exception:
        page.bring_to_front()
        raise RuntimeError("⚠️ [登录态预警] Grok 页面未检测到输入框，可能已掉登录或触发真人验证！已为您切出浏览器窗口，请检查登录后重试。")
    clean_prompt = " ".join(line.strip() for line in prompt.splitlines() if line.strip())
    try:
        input_locator.evaluate("(el) => { el.focus(); }")
        page.wait_for_timeout(300)
        page.keyboard.press("Control+a")
        page.keyboard.press("Backspace")
        page.keyboard.insert_text(clean_prompt)
    except Exception:
        input_locator.fill(clean_prompt, force=True, timeout=8000)
    page.wait_for_timeout(800)

    # 【防刷图锁】一旦首波图片开始生成完成，立即跳转离开 /imagine 瀑布流页面，避免阻断『质量 2.0』分步 POST 握手请求
    has_first_result = {"done": False}

    def limit_imagine_requests(route):
        url = route.request.url.lower()
        if has_first_result["done"] and route.request.method == "POST" and any(k in url for k in ["imagine", "generate", "responses"]):
            print("[防刷图拦截] 首图已生成，阻止后续瀑布流请求")
            route.abort()
            return
        route.continue_()

    page.route("**/*", limit_imagine_requests)

    try:
        page.keyboard.press("Enter")
        print("[Step 1] 9:16 竖屏九宫格提示词已发送（已开启单次请求锁，严禁后台多生图），正在等待生成...")
        page.wait_for_timeout(8000)

        deadline = time.time() + timeout_sec
        new_img_srcs = []
        while time.time() < deadline:
            page.wait_for_timeout(2000)
            current_imgs = page.evaluate(
                """() => Array.from(document.querySelectorAll('img'))
                    .filter(img => {
                        const r = img.getBoundingClientRect();
                        return img.complete && img.naturalWidth >= 400 && img.naturalHeight >= 400 && r.top >= 40 && r.top <= 700;
                    })
                    .map(img => ({src: img.src, w: img.naturalWidth, h: img.naturalHeight}))"""
            )
            found = []
            for item in current_imgs:
                src = item["src"]
                if src and src not in before_imgs and not src.endswith(".svg") and "avatar" not in src.lower():
                    found.append(src)
            if found:
                # 等待高清大图完全渲染完毕再开启拦截锁，防止拦截掉渐进式高清图加载请求
                page.wait_for_timeout(6000)
                has_first_result["done"] = True
                current_imgs2 = page.evaluate(
                    """() => Array.from(document.querySelectorAll('img'))
                        .filter(img => {
                            const r = img.getBoundingClientRect();
                            return img.complete && img.naturalWidth >= 400 && img.naturalHeight >= 400 && r.top >= 40 && r.top <= 700;
                        })
                        .map(img => ({src: img.src, w: img.naturalWidth, h: img.naturalHeight}))"""
                )
                for item in current_imgs2:
                    src = item["src"]
                    if src and src not in before_imgs and not src.endswith(".svg") and "avatar" not in src.lower() and src not in new_img_srcs:
                        new_img_srcs.append(src)
                if not new_img_srcs:
                    new_img_srcs = found
                break

        save_path.parent.mkdir(parents=True, exist_ok=True)

        if not new_img_srcs:
            try:
                page.screenshot(path=str(save_path.parent / "grok_step_screenshot.png"), timeout=5000)
            except Exception:
                pass
            raise RuntimeError("等待 Grok 生图超时，请检查 Grok 页面状态。")

        def download_img_bytes(src_url: str) -> bytes:
            try:
                resp = page.context.request.get(src_url, timeout=20000)
                if resp.ok:
                    return resp.body()
            except Exception:
                pass
            b64_img = page.evaluate(
                """async (src) => {
                    const r = await fetch(src);
                    const b = await r.blob();
                    return await new Promise(res => {
                        const fr = new FileReader();
                        fr.onloadend = () => res(fr.result.split(',')[1]);
                        fr.readAsDataURL(b);
                    });
                }""",
                src_url,
            )
            return base64.b64decode(b64_img)

        def score_3x3_layout(img_bytes: bytes) -> float:
            """评估候选图是否为标准 3行x3列 九宫格（过滤未加载完的模糊缩略图，检查 1/3 和 2/3 处的分割线对比度）"""
            if len(img_bytes) < 75000:
                return -1e9
            import io
            from PIL import Image, ImageFilter
            im = Image.open(io.BytesIO(img_bytes)).convert("L")
            w, h = im.size
            edges = im.filter(ImageFilter.FIND_EDGES)
            px = list(edges.getdata())
            avg_edge = sum(px) / max(1, len(px))
            if avg_edge < 8.0:
                return -1e9

            def row_seam_strength(y_center: int) -> float:
                best_row = 0.0
                for y in range(max(0, y_center - int(h * 0.03)), min(h, y_center + int(h * 0.03))):
                    s = sum(px[y * w : (y + 1) * w]) / w
                    if s > best_row:
                        best_row = s
                return best_row

            def col_seam_strength_in_band(x_center: int, y0: int, y1: int) -> float:
                band_h = max(1, y1 - y0)
                best_col = 0.0
                for x in range(max(0, x_center - int(w * 0.03)), min(w, x_center + int(w * 0.03))):
                    s = sum(px[y * w + x] for y in range(y0, y1)) / band_h
                    if s > best_col:
                        best_col = s
                return best_col

            # 3行分割线（1/3, 2/3）强度减去 4行分割线（1/4, 1/2, 3/4）强度，并检查上、中、下三行的 1/3 与 2/3 垂直分割线
            s_3rows = row_seam_strength(int(h / 3)) + row_seam_strength(int(2 * h / 3))
            s_4rows = row_seam_strength(int(h / 4)) + row_seam_strength(int(h / 2)) + row_seam_strength(int(3 * h / 4))
            s_top_cols = col_seam_strength_in_band(int(w / 3), 0, int(h * 0.32)) + col_seam_strength_in_band(int(2 * w / 3), 0, int(h * 0.32))
            s_bot_cols = col_seam_strength_in_band(int(w / 3), int(h * 0.68), h) + col_seam_strength_in_band(int(2 * w / 3), int(h * 0.68), h)
            s_2cols = col_seam_strength_in_band(int(w / 2), 0, h)
            return s_3rows * 2.0 + (s_top_cols + s_bot_cols) * 1.8 - s_4rows * 2.2 - s_2cols * 3.0

        best_bytes = None
        best_score = -1e9
        for idx_c, c_src in enumerate(new_img_srcs):
            try:
                b_data = download_img_bytes(c_src)
                sc = score_3x3_layout(b_data)
                print(f"  [候选图 {idx_c + 1}/{len(new_img_srcs)}] 3x3 标准宫格评分: {sc:.1f}")
                if sc > best_score:
                    best_score = sc
                    best_bytes = b_data
            except Exception:
                continue

        if not best_bytes:
            best_bytes = download_img_bytes(new_img_srcs[0])
        save_path.write_bytes(best_bytes)
    finally:
        page.unroute("**/*", limit_imagine_requests)
        # 【防刷图锁 2】拿到第 1 张九宫格图后，立即跳出 /imagine 瀑布流页面，彻底掐断前端继续刷图！
        try:
            page.goto("about:blank")
        except Exception:
            pass

    elapsed = time.perf_counter() - t0
    print(f"[Step 1 完成] 九宫格大图已保存至 {save_path}，耗时: {elapsed:.2f} 秒")
    return elapsed


def generate_grid_on_gpt(
    page: Page,
    prompt: str,
    save_path: Path,
    timeout_sec: int = 240,
    aspect_ratio: str = "9:16",
    ref_images: Optional[List[str]] = None,
) -> float:
    """在 ChatGPT (chatgpt.com) 后台静默发送生图提示词（支持参考图上传与额度耗尽秒退），并通过 blob 提取无损高清原图，返回耗时（秒）"""
    t0 = time.perf_counter()
    print("[Step 1 - GPT] 正在通过后台连接 ChatGPT 页面准备生图...")
    # 始终开启干净的新对话，避免旧对话历史图片或限流记录干扰
    page.goto(CHATGPT_URL, wait_until="domcontentloaded", timeout=30000)
    page.wait_for_timeout(3000)

    # 自动处理可能遮挡输入框的『使用记忆』等模态弹窗 (role="dialog")
    for _ in range(3):
        dialog = page.locator('[role="dialog"]').first
        if dialog.count() > 0 and dialog.is_visible():
            print("[Step 1 - GPT] 检测到 ChatGPT 弹窗，正在自动点击确认关闭...")
            choice = dialog.locator('#memory-choice-true-title, [id*="memory-choice"]').first
            if choice.count() > 0 and choice.is_visible():
                choice.click(force=True)
                page.wait_for_timeout(400)
            btns = dialog.locator("button")
            if btns.count() > 0:
                btns.last.click(force=True)
                page.wait_for_timeout(800)
            else:
                page.keyboard.press("Escape")
                page.wait_for_timeout(500)
        else:
            break

    before_imgs = set(
        page.evaluate(
            """() => Array.from(document.querySelectorAll('article img, main img'))
                .filter(img => !img.closest('[data-message-author-role="user"]') && !img.closest('form') && img.naturalWidth >= 320 && img.naturalHeight >= 320 && !img.src.includes('avatar') && !img.src.includes('profile') && !img.src.includes('static-rsc'))
                .map(img => img.src)"""
        )
    )

    full_prompt = prompt
    ratio_hint_map = {
        "9:16": "aspect ratio 9:16, 1024x1792",
        "16:9": "aspect ratio 16:9, 1792x1024",
        "1:1": "aspect ratio 1:1, 1024x1024",
    }
    target_ratio = aspect_ratio or "9:16"
    if target_ratio not in full_prompt[:120]:
        hint = ratio_hint_map.get(target_ratio, f"aspect ratio {target_ratio}")
        full_prompt = f"Please generate ONE single image ({hint}):\n" + full_prompt

    box = page.locator('div.ProseMirror[role="textbox"], #prompt-textarea').first
    try:
        box.wait_for(state="visible", timeout=20000)
    except Exception:
        page.bring_to_front()
        raise RuntimeError("GPT_LOGIN_REQUIRED: ChatGPT 页面未检测到输入框，可能已掉登录或触发真人验证！已切出浏览器窗口，请检查登录后重试。")

    # 若传入参考图，自动通过文件输入上传到 ChatGPT 对话框
    valid_refs = [str(p) for p in (ref_images or []) if p and Path(str(p)).exists()]
    if valid_refs:
        try:
            file_input = page.locator('input[type="file"]').first
            if file_input.count() > 0:
                file_input.set_input_files(valid_refs[:4])
                print(f"[Step 1 - GPT] 已上传 {len(valid_refs[:4])} 张参考图，等待附件就绪...")
                page.wait_for_timeout(3500)
        except Exception as up_err:
            print(f"⚠️ [Step 1 - GPT] 参考图上传失败，将仅按提示词生图: {up_err}")

    box.click(force=True)
    box.fill(full_prompt)
    page.wait_for_timeout(1000)

    send_btn = page.locator('button[data-testid="send-button"], button[aria-label*="发送"], button[aria-label*="Send"]').first
    if send_btn.count() > 0 and send_btn.is_enabled():
        send_btn.click(force=True)
    else:
        page.keyboard.press("Enter")

    print("[Step 1 - GPT] 九宫格提示词已在后台发送，正在等待 GPT 绘制完成...")
    deadline = time.time() + timeout_sec
    target_src = None
    quota_hits = 0
    while time.time() < deadline:
        page.wait_for_timeout(3500)
        status = page.evaluate(
            """(beforeList) => {
                const beforeSet = new Set(beforeList);
                const imgs = Array.from(document.querySelectorAll('article img, main img'))
                    .filter(i => !i.closest('[data-message-author-role="user"]') && !i.closest('form') && i.complete && i.naturalWidth >= 320 && i.naturalHeight >= 320 && !i.src.includes('avatar') && !i.src.includes('profile') && !i.src.includes('static-rsc'))
                    .map(i => ({src: i.src, w: i.naturalWidth, h: i.naturalHeight}));
                const newImgs = imgs.filter(i => !beforeSet.has(i.src));
                const stopBtn = document.querySelector('button[data-testid="stop-button"], button[aria-label*="停止"], button[aria-label*="Stop"]');
                const articles = Array.from(document.querySelectorAll('article, [data-message-author-role="assistant"]'));
                const lastAssistant = articles.length > 0 ? (articles[articles.length - 1].innerText || '') : '';
                return { newImgs, generating: !!stopBtn, lastText: lastAssistant.slice(0, 600) };
            }""",
            list(before_imgs),
        )
        if status["newImgs"] and not status["generating"]:
            page.wait_for_timeout(3000)
            target_src = status["newImgs"][-1]["src"]
            break
        if not status["generating"] and not status["newImgs"]:
            last_txt = str(status.get("lastText") or "")
            if re.search(
                r"image creation unavailable|can['’]?t create|cannot generate|unable to generate|rate limit|limit for generating images|too many requests|upgrade to plus|已达到.*上限|无法生成图片|暂时无法生成|生成图片.*上限|免费.*额度",
                last_txt,
                re.I,
            ):
                quota_hits += 1
                if quota_hits >= 2:
                    raise RuntimeError(f"GPT_QUOTA_EXHAUSTED: 当前 ChatGPT 账号生图额度已满或暂不可用（{last_txt[:120].strip()}）")
            else:
                quota_hits = 0

    save_path.parent.mkdir(parents=True, exist_ok=True)
    if not target_src:
        try:
            page.screenshot(path=str(save_path.parent / "gpt_step_screenshot.png"), timeout=5000)
        except Exception:
            pass
        raise RuntimeError("等待 ChatGPT 生图超时（可能触发 ChatGPT 频控或页面卡住），请检查浏览器内 chatgpt.com 状态。")

    # 支持 blob:https://chatgpt.com/... 与普通 https 原图无损提取（自动绕过 oaiusercontent CORS 限制）
    img_bytes = None
    if not target_src.startswith("blob:"):
        try:
            resp = page.context.request.get(target_src, timeout=30000)
            if resp.ok:
                img_bytes = resp.body()
        except Exception:
            pass
    if not img_bytes:
        try:
            b64_data = page.evaluate(
                """async (src) => {
                    const res = await fetch(src);
                    const blob = await res.blob();
                    return await new Promise((resolve) => {
                        const reader = new FileReader();
                        reader.onloadend = () => resolve(reader.result.split(',')[1]);
                        reader.readAsDataURL(blob);
                    });
                }""",
                target_src,
            )
            img_bytes = base64.b64decode(b64_data)
        except Exception:
            # 兜底：直接对 DOM 中的 img 元素做高精度元素截图
            img_el = page.locator("article img, main img").last
            img_bytes = img_el.screenshot(type="png")
    save_path.write_bytes(img_bytes)
    elapsed = time.perf_counter() - t0
    print(f"[Step 1 - GPT 完成] 九宫格大图已保存至 {save_path}，耗时: {elapsed:.2f} 秒")
    return elapsed


IS_MAC = sys.platform == "darwin"
KEY_PASTE = "Meta+v" if IS_MAC else "Control+v"
KEY_DOC_TOP = "Meta+ArrowUp" if IS_MAC else "Control+Home"
KEY_LINE_HOME = "Meta+ArrowLeft" if IS_MAC else "Home"
KEY_NORMAL_TEXT = "Meta+Alt+0" if IS_MAC else "Control+Alt+0"


def upload_image_to_gdoc_at_cursor(page: Page, image_path: Path):
    """在当前 Google Docs 光标所在单元格中，静默写入/上传裁切好的分镜图"""
    b64_str = base64.b64encode(image_path.read_bytes()).decode("ascii")
    pasted = page.evaluate(
        """async (b64) => {
            try {
                const res = await fetch('data:image/png;base64,' + b64);
                const blob = await res.blob();
                await navigator.clipboard.write([new ClipboardItem({'image/png': blob})]);
                return true;
            } catch (e) {
                return false;
            }
        }""",
        b64_str,
    )
    if pasted:
        page.wait_for_timeout(300)
        page.keyboard.press(KEY_PASTE)
        page.wait_for_timeout(1600)
        return

    with page.expect_file_chooser(timeout=10000) as fc_info:
        page.locator("#docs-insert-menu").click()
        page.wait_for_timeout(300)
        page.get_by_text("图片", exact=False).first.hover()
        page.wait_for_timeout(300)
        page.get_by_text("从电脑上传", exact=False).first.click()
    fc_info.value.set_files(str(image_path))
    page.wait_for_timeout(1500)


def insert_storyboard_to_gdoc(
    page: Page,
    scene_title: str,
    panel_paths: list[Path],
    shot_texts: list[str],
    cols_per_row: int = 7,
) -> float:
    """
    严格按照文档下方《✅Analyn》的原版格式：
    1. 绝不破坏顶部的《生图文档》标题与《生图问题总结》说明；
    2. 在《生图问题总结》下方、`✅Analyn` 上方，创建一个统一的 7 列合一大表格（所有镜头放同一个表格里，不拆成多个碎表格）；
    3. 奇数行放分镜图片，偶数行放对应镜头文案。
    """
    t0 = time.perf_counter()
    print(f"[Step 3] 正在定位到《生图问题总结》下方，按原版 7 列单表格式写入《{scene_title}》...")
    gdoc_id_m = re.search(r"/document/d/([^/]+)", GOOGLE_DOC_URL)
    gdoc_doc_id = gdoc_id_m.group(1) if gdoc_id_m else "docs.google.com/document"
    if gdoc_doc_id not in page.url:
        page.goto(GOOGLE_DOC_URL, wait_until="domcontentloaded")
        page.wait_for_timeout(5000)
    else:
        page.bring_to_front()
        page.wait_for_timeout(1000)

    # 点击顶部纸张纯文字区域以确保进入文本光标模式
    page.locator(".kix-page-paginated").first.click(position={"x": 100, "y": 150})
    page.wait_for_timeout(400)

    # 精准定位到《生图文档》标题正下方（严禁插入到标题上方！）
    page.keyboard.press("Meta+f" if IS_MAC else "Control+f")
    page.wait_for_timeout(350)
    page.keyboard.type("生图文档", delay=25)
    page.wait_for_timeout(450)
    page.keyboard.press("Escape")
    page.wait_for_timeout(250)
    page.keyboard.press("End")
    page.wait_for_timeout(150)
    page.keyboard.press("Enter")
    page.wait_for_timeout(200)
    # 关键修复：新空行会继承标题样式，必须先按 Ctrl+Alt+0 (Mac: Cmd+Opt+0) 恢复为「普通文本」
    page.keyboard.press(KEY_NORMAL_TEXT)
    page.wait_for_timeout(200)

    live_cfg = load_user_config()
    tbl_cfg = live_cfg.get("table_layout") or {}
    table_width_pt = int(tbl_cfg.get("table_width_pt") or 994)
    try:
        measured_px = page.evaluate(
            """() => {
                const p = document.querySelector('.kix-page-paginated');
                return p ? Math.round(p.getBoundingClientRect().width) : 0;
            }"""
        )
        if measured_px and measured_px > 600:
            # 96dpi 下 1px = 0.75pt，减去左右默认各 1 英寸 (72pt * 2 = 144pt) 页边距
            usable_pt = max(450, int(measured_px * 0.75) - 144)
            table_width_pt = usable_pt
    except Exception:
        pass
    col_width_pt = max(60, table_width_pt // cols_per_row)
    table_width_pt = col_width_pt * cols_per_row

    total = min(len(panel_paths), len(shot_texts))
    # 构造同一个大表格的所有行（每 cols_per_row=7 列为一组：上一行图片格，下一行文字格，全部合在同一个 <table> 里！）
    all_tr_html = []
    batches = []
    for start in range(0, total, cols_per_row):
        b_imgs = panel_paths[start : start + cols_per_row]
        b_txts = shot_texts[start : start + cols_per_row]
        batches.append((start, b_imgs, b_txts))

        img_cells = []
        txt_cells = []
        for i in range(cols_per_row):
            img_cells.append(f'<td style="width:{col_width_pt}pt;border:1px solid #000;padding:4px;">&nbsp;</td>')
            if i < len(b_txts):
                txt_formatted = html_lib.escape(str(b_txts[i])).replace("\n", "<br>")
                txt_cells.append(
                    f'<td style="width:{col_width_pt}pt;border:1px solid #000;padding:6px;font-size:10pt;vertical-align:top;"><p style="margin:0;font-size:10pt;font-weight:normal;">{txt_formatted}</p></td>'
                )
            else:
                txt_cells.append(f'<td style="width:{col_width_pt}pt;border:1px solid #000;padding:6px;font-size:10pt;">&nbsp;</td>')

        all_tr_html.append(f"<tr>{''.join(img_cells)}</tr>")
        all_tr_html.append(f"<tr>{''.join(txt_cells)}</tr>")

    clean_title = str(scene_title).strip().lstrip("✅").strip()
    if clean_title.startswith("《") and clean_title.endswith("》"):
        clean_title = clean_title[1:-1].strip()
    clean_title = f"《{clean_title}》"
    full_html = (
        f'<h1 style="font-size:20pt;margin:8px 0;font-weight:normal;">✅ {html_lib.escape(clean_title)}</h1>'
        f'<table border="1" style="border-collapse:collapse;width:{table_width_pt}pt;">'
        f"{''.join(all_tr_html)}"
        f"</table><p>&nbsp;</p>"
    )

    page.evaluate(
        """async (html) => {
            const blobHtml = new Blob([html], {type: 'text/html'});
            const blobText = new Blob([''], {type: 'text/plain'});
            await navigator.clipboard.write([
                new ClipboardItem({'text/html': blobHtml, 'text/plain': blobText})
            ]);
        }""",
        full_html,
    )
    page.keyboard.press(KEY_PASTE)
    page.wait_for_timeout(2500)

    # 用 Ctrl+F 精准定位到刚刚插入的 ✅ 《剧名》 标题行，再按 Home + 1 次 ArrowDown 100% 落入大表格【第 1 行第 1 列】
    search_key = f"✅ {clean_title}"
    page.keyboard.press("Meta+f" if IS_MAC else "Control+f")
    page.wait_for_timeout(350)
    page.keyboard.type(search_key, delay=20)
    page.wait_for_timeout(450)
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    page.keyboard.press(KEY_LINE_HOME)
    page.wait_for_timeout(150)
    page.keyboard.press("ArrowDown")
    page.wait_for_timeout(400)

    # 在同一个大表格内部依次填入所有图片：
    # 填完第 1 行（1~7 列）后，只需连续按 Tab 越过第 2 行（7 个文字格），就会自动进入第 3 行第 1 列继续填第 8~9 张图！
    for b_idx, (start, b_imgs, _) in enumerate(batches):
        print(f"[Step 3] 正在向同一大表格填入第 {start + 1} ~ {start + len(b_imgs)} 号分镜图...")
        for c_idx in range(cols_per_row):
            if c_idx < len(b_imgs):
                page.keyboard.press("Backspace")
                upload_image_to_gdoc_at_cursor(page, b_imgs[c_idx])
            # 如果还有下一格，按 Tab 前进
            if not (b_idx == len(batches) - 1 and c_idx == len(b_imgs) - 1):
                page.keyboard.press("Tab")
                page.wait_for_timeout(300)

        # 如果还有下一组图片行，按 cols_per_row 次 Tab 跳过当前这组的文字行，直接落入下一组图片行的第 1 列！
        if b_idx < len(batches) - 1:
            for _ in range(cols_per_row):
                page.keyboard.press("Tab")
                page.wait_for_timeout(120)
            page.wait_for_timeout(300)

    page.keyboard.press(KEY_DOC_TOP)
    page.wait_for_timeout(1500)
    elapsed = time.perf_counter() - t0
    print(f"[Step 3 完成] 已按原版单一大表格格式写入全部 9 张分镜图与镜头描述，耗时: {elapsed:.2f} 秒")
    return elapsed


def save_local_html_backup(
    out_dir: Path, scene_title: str, panel_paths: list[Path], shot_texts: list[str]
) -> Path:
    """同时在本地生成一份带内嵌图片的图文表格 HTML 备份"""
    rows_html = []
    cols_per_row = 3
    safe_title = html_lib.escape(str(scene_title))
    for start in range(0, len(panel_paths), cols_per_row):
        b_imgs = panel_paths[start : start + cols_per_row]
        b_txts = shot_texts[start : start + cols_per_row]
        img_tds = []
        txt_tds = []
        for img_p, txt in zip(b_imgs, b_txts):
            b64 = base64.b64encode(img_p.read_bytes()).decode("ascii")
            img_tds.append(
                f'<td style="border:1px solid #999;padding:8px;text-align:center;width:33%;">'
                f'<img src="data:image/png;base64,{b64}" style="max-width:100%;height:auto;" /></td>'
            )
            txt_tds.append(
                f'<td style="border:1px solid #999;padding:8px;vertical-align:top;font-size:14px;">{html_lib.escape(str(txt))}</td>'
            )
        rows_html.append(f"<tr>{''.join(img_tds)}</tr><tr>{''.join(txt_tds)}</tr>")

    html = f"""<!DOCTYPE html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>{safe_title} - 分镜表</title></head>
<body style="font-family:sans-serif;max-width:1100px;margin:20px auto;">
<h2>✅ {safe_title}</h2>
<table style="border-collapse:collapse;width:100%;">
{''.join(rows_html)}
</table>
</body></html>"""
    backup_file = out_dir / "storyboard_preview.html"
    backup_file.write_text(html, encoding="utf-8")
    return backup_file


def _save_scene_panel_meta(scene_out_dir: Path, platform: str, single_panel_idx: int | None = None):
    """记录每张分镜单图是由哪个平台 (Grok / GPT) 生成的，供工作台分镜页展示微标签"""
    meta_file = scene_out_dir / "panel_meta.json"
    meta = {"platform": platform, "panels": {}}
    if meta_file.exists():
        try:
            loaded = json.loads(meta_file.read_text(encoding="utf-8-sig"))
            if isinstance(loaded, dict):
                meta.update(loaded)
                if not isinstance(meta.get("panels"), dict):
                    meta["panels"] = {}
        except Exception:
            pass
    if single_panel_idx is not None:
        meta["panels"][f"panel_{single_panel_idx:02d}.png"] = platform
    else:
        meta["platform"] = platform
        for i in range(1, 31):
            meta["panels"][f"panel_{i:02d}.png"] = platform
    scene_out_dir.mkdir(parents=True, exist_ok=True)
    meta_file.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")


def regen_single_panel(
    scene_json_path: Path,
    panel_index: int,
    custom_prompt: str | None = None,
    platform_override: str | None = None,
    browser_override: str | None = None,
):
    """单格 9:16 独立重画并自动等比缩放替换 cropped/panel_XX.png（不再需要单独写临时脚本）"""
    from PIL import Image
    import shutil

    if not (1 <= panel_index <= 30):
        raise ValueError(f"panel_index 必须在 1~30 之间，当前为: {panel_index}")

    data = json.loads(scene_json_path.read_text(encoding="utf-8"))
    scene_id = str(data.get("scene_id", "scene_01"))
    scene_title = data["title"]
    shots = data["shots"]
    live_cfg = load_user_config()
    if platform_override:
        platform = platform_override.lower()
        sync_ai_settings_patch({"default_platform": platform})
    else:
        platform = str(live_cfg.get("default_platform") or data.get("platform") or "grok").lower()

    custom_out_dir = str(data.get("output_dir") or "").strip()
    scene_out_dir = Path(custom_out_dir) if custom_out_dir else (OUTPUT_DIR / scene_id)
    cropped_dir = scene_out_dir / "cropped"
    target_panel_path = cropped_dir / f"panel_{panel_index:02d}.png"
    raw_regen_path = scene_out_dir / f"regen_panel_{panel_index:02d}_raw.png"

    if not custom_prompt:
        grid_prompt = data.get("grid_prompt", "")
        # 自动提取 CHARACTERS / LOCATION 固定头与对应 Panel N 描述组装为单幅 9:16 提示词
        header_part = grid_prompt.split("Panel 1")[0].strip() if "Panel 1" in grid_prompt else ""
        header_part = re.sub(r"A (?:strict )?3[×x]3 storyboard grid.*?corner of each panel\.", "", header_part, flags=re.S).strip()
        panel_match = re.search(
            rf"Panel\s+{panel_index}\b.*?(?=(?:Panel\s+{panel_index + 1}\b|$))",
            grid_prompt,
            flags=re.S,
        )
        panel_desc = panel_match.group(0).strip() if panel_match else shots[panel_index - 1]
        custom_prompt = (
            "Single 9:16 vertical photoreal cinematic film still, looks like real live-action footage, "
            "high saturation, high contrast, cinematic lighting with motivated light sources, shallow depth of field, "
            "fine 35mm film grain. No subtitles, no watermark, no logo. "
            f"Small shot-code label '{panel_index}' in the top-left corner.\n\n"
            f"{header_part}\n\n{panel_desc}"
        ).strip()

    set_ai_engine_active(platform, True)
    try:
        engine_used = resolve_browser_engine(browser_override)
        with sync_playwright() as p:
            with open_browser_context(p, browser_override) as ctx:
                if platform == "gpt":
                    generate_grid_on_gpt_with_failover(
                        ctx, custom_prompt, raw_regen_path, browser_engine=engine_used
                    )
                else:
                    if engine_used == "firefox":
                        target_page = open_in_firefox_container(ctx, GROK_URL, container_name="Google-2")
                    else:
                        target_page = None
                        for pg in ctx.pages:
                            if "grok.com" in pg.url or "x.com" in pg.url:
                                target_page = pg
                                break
                        if not target_page:
                            target_page = ctx.new_page()
                    generate_grid_on_grok(target_page, custom_prompt, raw_regen_path)

        cropped_dir.mkdir(parents=True, exist_ok=True)
        if target_panel_path.exists():
            backup_old = scene_out_dir / f"panel_{panel_index:02d}_old_backup.png"
            shutil.copy2(target_panel_path, backup_old)
            with Image.open(target_panel_path) as ref_im:
                target_size = ref_im.size
        else:
            other_panels = sorted(cropped_dir.glob("panel_*.png"))
            if other_panels:
                with Image.open(other_panels[0]) as ref_im:
                    target_size = ref_im.size
            else:
                target_size = (236, 419)

        with Image.open(raw_regen_path) as raw_im:
            resized_im = raw_im.convert("RGB").resize(target_size, Image.Resampling.LANCZOS)
            resized_im.save(target_panel_path, format="PNG", optimize=True)

        _save_scene_panel_meta(scene_out_dir, platform, single_panel_idx=panel_index)
        panel_paths = sorted(cropped_dir.glob("panel_[0-9][0-9].png"))
        backup_html = save_local_html_backup(scene_out_dir, scene_title, panel_paths, shots)
        notify_workbench_control({"action": "storyboard_updated"})
        print(f"✅ 单格重画完成：已更新 {target_panel_path}（尺寸 {target_size}, 平台: {platform.upper()}），预览已同步至 {backup_html}")
    finally:
        set_ai_engine_active(platform, False)


def run_full_pipeline(
    scene_json_path: Path,
    platform_override: str | None = None,
    step_mode: str = "all",
    browser_override: str | None = None,
):
    total_t0 = time.perf_counter()
    data = json.loads(scene_json_path.read_text(encoding="utf-8"))
    scene_id = str(data.get("scene_id", "scene_01"))
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", scene_id):
        raise ValueError(f"scene_id 只能用字母、数字、下划线和短横线：{scene_id}")
    scene_title = data["title"]
    # full_*.json 是整部剧合并后只用来传文档的配置，没有 grid_prompt；只有生图时才必须有
    grid_prompt = data.get("grid_prompt", "")
    shots = data["shots"]
    live_cfg = load_user_config()
    if platform_override:
        platform = platform_override.lower()
        sync_ai_settings_patch({"default_platform": platform})
    else:
        platform = str(live_cfg.get("default_platform") or data.get("platform") or "grok").lower()
    if step_mode in ("all", "gen") and not grid_prompt:
        raise ValueError(f"{scene_json_path.name} 里没有 grid_prompt（九宫格提示词），不能生图；只传文档请加 --step gdoc")

    custom_out_dir = str(data.get("output_dir") or "").strip()
    scene_out_dir = Path(custom_out_dir) if custom_out_dir else (OUTPUT_DIR / scene_id)
    grid_img_path = scene_out_dir / "grid_3x3.png"
    cropped_dir = scene_out_dir / "cropped"

    if step_mode in ("all", "gen"):
        set_ai_engine_active(platform, True)
    try:
        with sync_playwright() as p:
            with open_browser_context(p, browser_override) as ctx:
                grok_page = None
                gpt_page = None
                gdoc_page = None
                gdoc_id_m = re.search(r"/document/d/([^/]+)", GOOGLE_DOC_URL)
                gdoc_doc_id = gdoc_id_m.group(1) if gdoc_id_m else "docs.google.com/document"
                for pg in ctx.pages:
                    if "grok.com" in pg.url or "x.com" in pg.url:
                        grok_page = pg
                    elif "chatgpt.com" in pg.url:
                        gpt_page = pg
                    elif gdoc_doc_id in pg.url:
                        gdoc_page = pg

                t_gen = 0.0
                t_crop = 0.0
                t_gdoc = 0.0

                engine_used = resolve_browser_engine(browser_override)
                if step_mode in ("all", "gen"):
                    # 1. 根据指定平台（GPT 或 Grok）生成九宫格大图
                    if platform == "gpt":
                        t_gen = generate_grid_on_gpt_with_failover(
                            ctx, grid_prompt, grid_img_path, browser_engine=engine_used
                        )
                    else:
                        if engine_used == "firefox":
                            grok_page = open_in_firefox_container(ctx, GROK_URL, container_name="Google-2")
                        elif not grok_page:
                            grok_page = ctx.pages[0] if ctx.pages else ctx.new_page()
                        t_gen = generate_grid_on_grok(grok_page, grid_prompt, grid_img_path)

                    # 2. 自动裁切为 9 张独立分镜单图
                    t_crop0 = time.perf_counter()
                    panel_paths = crop_3x3_grid(grid_img_path, cropped_dir, rows=3, cols=3)
                    t_crop = time.perf_counter() - t_crop0
                    _save_scene_panel_meta(scene_out_dir, platform, single_panel_idx=None)
                    backup_html = save_local_html_backup(scene_out_dir, scene_title, panel_paths, shots)
                    notify_workbench_control({"action": "storyboard_updated"})
                else:
                    panel_paths = sorted(cropped_dir.glob("panel_[0-9][0-9].png"))
                    backup_html = scene_out_dir / "storyboard_preview.html"

                if step_mode in ("all", "gdoc"):
                    if not gdoc_page:
                        gdoc_page = ctx.new_page()
                    # 3. 上传并写入 Google 文档表格
                    t_gdoc = insert_storyboard_to_gdoc(
                        gdoc_page, scene_title, panel_paths, shots, cols_per_row=data.get("cols_per_row", 7)
                    )
    finally:
        if step_mode in ("all", "gen"):
            set_ai_engine_active(platform, False)

    total_elapsed = time.perf_counter() - total_t0
    print("\n" + "=" * 60)
    print(f"🎉 执行完毕（模式: {step_mode}, 平台: {platform.upper()}）！总耗时: {total_elapsed:.2f} 秒")
    print(f"  ├─ 1. {platform.upper()} 生九宫格大图耗时 : {t_gen:.2f} 秒")
    print(f"  ├─ 2. 九宫格精准裁切 9 图耗时: {t_crop:.2f} 秒")
    print(f"  ├─ 3. Google 文档建表上传耗时: {t_gdoc:.2f} 秒")
    print(f"  └─ 本地预览备份文件          : {backup_html}")
    print("=" * 60)


def run_manual_image(
    platform: str,
    prompt: str,
    output_path: Path,
    aspect: str = "9:16",
    quality: str = "quality",
    images: Optional[List[str]] = None,
    browser_override: str | None = None,
):
    output_path.parent.mkdir(parents=True, exist_ok=True)
    engine_used = resolve_browser_engine(browser_override)
    with sync_playwright() as p:
        with open_browser_context(p, browser_override) as ctx:
            if platform == "gpt":
                generate_grid_on_gpt_with_failover(
                    ctx, prompt, output_path, browser_engine=engine_used, aspect_ratio=aspect, ref_images=images
                )
            else:
                page = (
                    open_in_firefox_container(ctx, GROK_URL, container_name="Google-2")
                    if engine_used == "firefox"
                    else ctx.new_page()
                )
                try:
                    generate_grid_on_grok(
                        page,
                        prompt,
                        output_path,
                        aspect_ratio=aspect,
                        quality_mode=quality,
                        ref_images=images,
                    )
                finally:
                    try:
                        page.close()
                    except Exception:
                        pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="GPT / Grok 九宫格生图 + 自动裁切 + 单格重画 + Google 文档建表 Agent")
    parser.add_argument("--init-login", action="store_true", help="首次打开专属浏览器登录 GPT / Grok 和 Google 文档")
    parser.add_argument("--run", type=str, help="根据指定的分镜 JSON 配置文件执行全流程")
    parser.add_argument("--manual-image", action="store_true", help="自由创作台单张生图模式")
    parser.add_argument("--prompt", type=str, default="", help="自由创作台生图提示词")
    parser.add_argument("--output", type=str, default="", help="自由创作台输出图片路径")
    parser.add_argument("--aspect", type=str, default="9:16", help="画面比例")
    parser.add_argument("--quality", type=str, default="quality", help="Grok 画质模式 (quality/speed)")
    parser.add_argument("--images", type=str, nargs="*", default=[], help="Grok 参考图路径列表")
    parser.add_argument("--regen-panel", type=int, choices=range(1, 31), metavar="1-30", default=None, help="单格重画指定格号 (1~30) 并自动替换 cropped/panel_XX.png")
    parser.add_argument("--panel-prompt", type=str, default=None, help="单格重画时的自定义英文提示词（不填则自动从 JSON 提取）")
    parser.add_argument("--platform", type=str, choices=["gpt", "grok"], default=None, help="指定生图平台: gpt 或 grok")
    parser.add_argument("--browser", type=str, choices=["brave", "firefox", "chrome"], default=None, help="指定底层浏览器引擎: brave（按分身名隔离沙盒，默认）或 firefox / chrome")
    parser.add_argument("--port", type=int, default=0, help="指定沙盒 CDP 调试端口（0 表示沿用默认/9222 备用浏览器）")
    parser.add_argument("--user-data-dir", type=str, default="", help="指定独立浏览器沙盒目录")
    parser.add_argument("--profile-dir", type=str, default="", help="指定 Chrome 沙盒分身 Profile 目录名（如 Profile 2 / Default）")
    parser.add_argument("--brave-profile", type=str, default=None, help="指定 Brave 分身名称（默认读取 user_config.json 中的 brave_profile_name，如 'agent for video'）")
    parser.add_argument("--list-brave-profiles", action="store_true", help="列出本机所有 Brave 分身及当前工作流绑定的独立沙盒")
    parser.add_argument("--step", type=str, choices=["all", "gen", "gdoc"], default="all", help="分步执行: gen(仅生图裁切待核查) / gdoc(仅上传已核查图) / all")
    args = parser.parse_args()

    if args.brave_profile:
        _ACTIVE_BRAVE_PROFILE_OVERRIDE = args.brave_profile.strip()
    if int(args.port or 0) > 0:
        _ACTIVE_CHROME_PORT_OVERRIDE = int(args.port)
    if str(args.user_data_dir or "").strip():
        _ACTIVE_CHROME_USER_DATA_OVERRIDE = str(args.user_data_dir).strip()
    if str(args.profile_dir or "").strip():
        _ACTIVE_CHROME_PROFILE_OVERRIDE = str(args.profile_dir).strip()

    if args.list_brave_profiles:
        info = list_brave_profiles()
        act = info["active"]
        print(f"🦁 当前短剧工作流绑定的 Brave 专属分身: [{act['name']}]")
        print(f"   • 独立沙盒目录: {act['user_data_dir']}")
        print(f"   • 专属调试端口: {act['cdp_url']}")
        print("\n📋 本机系统 Brave 已识别的分身名称:")
        for sp in info["system_brave_profiles"]:
            print(f"   - {sp['name']}  (目录: {sp['profile_dir']})")
        raise SystemExit(0)

    if args.init_login:
        init_login_mode(browser_override=args.browser)
    elif args.manual_image:
        from workbench_gate import require_workbench_execution
        require_workbench_execution("自由创作台生图")
        if not args.output:
            raise SystemExit("缺少 --output 参数")
        run_manual_image(
            platform=args.platform or "grok",
            prompt=args.prompt,
            output_path=Path(args.output),
            aspect=args.aspect,
            quality=args.quality,
            images=args.images,
            browser_override=args.browser,
        )
    elif args.run and args.regen_panel:
        regen_single_panel(
            Path(args.run),
            panel_index=args.regen_panel,
            custom_prompt=args.panel_prompt,
            platform_override=args.platform,
            browser_override=args.browser,
        )
    elif args.run:
        from workbench_gate import require_workbench_execution
        require_workbench_execution("分镜批量生图/单格重画")
        run_full_pipeline(
            Path(args.run),
            platform_override=args.platform,
            step_mode=args.step,
            browser_override=args.browser,
        )
    else:
        parser.print_help()
