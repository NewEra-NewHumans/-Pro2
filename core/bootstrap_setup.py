#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
短剧 AI Agent 工作流 — 首次使用引导式部署向导 (Bootstrap / Onboarding Wizard)
支持 AI Agent 命令行调用与人类用户交互式调用：
  1. 状态自检: python core/bootstrap_setup.py --status
  2. 写入配置: python core/bootstrap_setup.py --configure --script-doc "<URL>" --gdoc "<URL>" --platform grok
  3. 账号登录: python core/bootstrap_setup.py --login-browsers
  4. 交互向导: python core/bootstrap_setup.py --interactive
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

CORE_DIR = Path(__file__).resolve().parent
WORKFLOW_ROOT = CORE_DIR.parent.resolve()
sys.pycache_prefix = str(WORKFLOW_ROOT / ".runtime" / "__pycache__")

from config import (
    BROWSER_PROFILE_DIR,
    CHATGPT_URL,
    CHROME_EXECUTABLE,
    DEFAULT_PATHS_MAP,
    GROK_URL,
    H3_PROMPTS_DIR,
    OUTPUT_DIR,
    SCENES_DIR,
    SCRIPTS_DIR,
    SKILLS_DIR,
    USER_CONFIG_FILE,
    load_user_config,
    notify_workbench_control,
)


def check_environment() -> dict:
    cfg = load_user_config()
    chrome_ok = os.path.exists(CHROME_EXECUTABLE)
    playwright_ok = False
    pillow_ok = False
    try:
        import playwright  # noqa: F401
        playwright_ok = True
    except ImportError:
        pass
    try:
        import PIL  # noqa: F401
        pillow_ok = True
    except ImportError:
        pass

    skills_found = []
    if SKILLS_DIR.exists():
        for d in sorted(SKILLS_DIR.iterdir()):
            if d.is_dir() and (d / "SKILL.md").exists():
                skills_found.append(d.name)

    cdp_online = False
    try:
        urllib.request.urlopen("http://127.0.0.1:9222/json/version", timeout=1.5)
        cdp_online = True
    except Exception:
        pass

    profile_has_data = (BROWSER_PROFILE_DIR / "Default").exists()

    return {
        "initialized": bool(cfg.get("initialized", False)),
        "python_version": sys.version.split()[0],
        "chrome_installed": chrome_ok,
        "chrome_path": CHROME_EXECUTABLE,
        "playwright_installed": playwright_ok,
        "pillow_installed": pillow_ok,
        "cdp_9222_online": cdp_online,
        "browser_profile_ready": profile_has_data,
        "local_skills_count": len(skills_found),
        "local_skills": skills_found,
        "config_file": str(USER_CONFIG_FILE),
        "current_config": cfg,
    }


def _normalize_flow_model_id(raw_model: str) -> str:
    s = str(raw_model or "").strip().lower()
    if "1.2" in s or "omni_1_2" in s:
        return "omni_1_2_flash"
    if "1.1" in s or "omni_1_1" in s:
        return "omni_1_1_flash"
    if "quality" in s or "100" in s:
        return "veo_3_1_quality"
    if "fast" in s and ("ultra" in s or "free" in s or "0" in s):
        return "veo_3_1_fast_ultra_free"
    if "lite" in s and ("ultra" in s or "free" in s or "0" in s):
        return "veo_3_1_lite_ultra_free"
    if "fast" in s:
        return "veo_3_1_fast"
    if "lite" in s:
        return "veo_3_1_lite"
    return s or "veo_3_1_lite"


def save_user_config(
    script_doc_url: str | None = None,
    google_doc_url: str | None = None,
    default_platform: str | None = None,
    video_engine: str | None = None,
    flow_patch: dict | None = None,
    h3_patch: dict | None = None,
    ai_active_engines: list[str] | None = None,
    cols_per_row: int | None = None,
    table_width_pt: int | None = None,
    deploy_scope: str | None = None,
    paths_patch: dict[str, str] | None = None,
    reset_dirs: bool = False,
    mark_initialized: bool = True,
) -> dict:
    cfg = load_user_config()
    if deploy_scope is not None:
        cfg["deploy_scope"] = deploy_scope.strip().lower()
    if script_doc_url is not None:
        cfg["script_doc_url"] = script_doc_url.strip()
    if google_doc_url is not None:
        cfg["google_doc_url"] = google_doc_url.strip()
    if default_platform is not None:
        cfg["default_platform"] = default_platform.strip().lower()
    if video_engine is not None:
        ve = video_engine.strip().lower()
        cfg["video_engine"] = ve
        if ve == "colab":
            hw = cfg.setdefault("h3_workflow", {})
            hw["current"] = "ColabG4"
            hw["dispatch_strategy"] = "colab_only"
    if flow_patch:
        fc = cfg.setdefault(
            "flow_config",
            {
                "ref_mode": "ingredients",
                "aspect_ratio": "9:16",
                "model": "veo_3_1_lite",
                "resolution": "720p",
                "duration": 8,
                "batch_count": 1,
            },
        )
        for fk, fv in flow_patch.items():
            if fv is not None and fv != "":
                if fk == "model":
                    fc["model"] = _normalize_flow_model_id(fv)
                elif fk in ("duration", "batch_count"):
                    fc[fk] = int(fv)
                else:
                    fc[fk] = str(fv).strip()
    if h3_patch:
        hw = cfg.setdefault("h3_workflow", {})
        for hk, hv in h3_patch.items():
            if hv is not None and hv != "":
                hw[hk] = hv
    if ai_active_engines is not None:
        cfg["ai_active_engines"] = [str(x).strip().lower() for x in ai_active_engines if str(x).strip()]
    if cols_per_row is not None:
        cfg.setdefault("table_layout", {})["cols_per_row"] = int(cols_per_row)
    if table_width_pt is not None:
        cfg.setdefault("table_layout", {})["table_width_pt"] = int(table_width_pt)
        cols = cfg["table_layout"].get("cols_per_row", 7) or 7
        cfg["table_layout"]["col_width_pt"] = round(int(table_width_pt) / cols)
    cur_paths = dict(DEFAULT_PATHS_MAP)
    if not reset_dirs and isinstance(cfg.get("paths"), dict):
        for k, v in cfg["paths"].items():
            if v and str(v).strip():
                cur_paths[k] = str(v).strip()
    if paths_patch:
        for k, v in paths_patch.items():
            if k in DEFAULT_PATHS_MAP and v and str(v).strip():
                target_dir = Path(str(v).strip()).resolve()
                os.makedirs(target_dir, exist_ok=True)
                cur_paths[k] = str(target_dir)
    cfg["paths"] = cur_paths
    if mark_initialized:
        cfg["initialized"] = True

    USER_CONFIG_FILE.parent.mkdir(parents=True, exist_ok=True)
    USER_CONFIG_FILE.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")

    # 同步写入视频工作台 Pro 的本地元数据文件 (pro_accounts_meta.json & h3_runner_settings.json)，确保即使软件未启动也 100% 统一
    try:
        if os.name == "nt":
            appdata_base = Path(os.environ.get("APPDATA") or (Path.home() / "AppData" / "Roaming"))
            h3_appdata = appdata_base / "H3批量生成器"
        elif sys.platform == "darwin":
            h3_appdata = Path.home() / "Library" / "Application Support" / "H3批量生成器"
        else:
            h3_appdata = Path.home() / ".config" / "H3批量生成器"

        if h3_appdata.exists():
            meta_file = h3_appdata / "pro_accounts_meta.json"
            if meta_file.exists():
                try:
                    meta_obj = json.loads(meta_file.read_text(encoding="utf-8-sig"))
                    if isinstance(meta_obj, dict):
                        meta_obj["draftScriptsDir"] = cur_paths.get("draft_scripts_dir", "")
                        meta_obj["draftStoryboardDir"] = cur_paths.get("draft_storyboard_dir", "")
                        meta_obj["finalStoryboardDir"] = cur_paths.get("final_scripts_dir", "")
                        meta_obj["finalPanelsDir"] = cur_paths.get("final_panels_dir", "")
                        meta_obj["videoOutputDir"] = cur_paths.get("video_output_dir", "")
                        meta_obj["defaultImagePlatform"] = cfg.get("default_platform", "grok")
                        ve = cfg.get("video_engine", "rh")
                        meta_obj["activePlatformEngine"] = "flow" if ve == "flow" else "rh"
                        fc = cfg.get("flow_config") or {}
                        if fc.get("model"):
                            meta_obj["flowModelId"] = fc["model"]
                        if fc.get("ref_mode"):
                            meta_obj["flowRefMode"] = fc["ref_mode"]
                        if fc.get("aspect_ratio"):
                            meta_obj["flowAspectRatio"] = fc["aspect_ratio"]
                        if fc.get("resolution"):
                            meta_obj["flowResolution"] = fc["resolution"]
                        if fc.get("duration"):
                            meta_obj["flowDurationSec"] = int(fc["duration"])
                        if fc.get("batch_count"):
                            meta_obj["flowBatchCount"] = int(fc["batch_count"])
                        meta_file.write_text(json.dumps(meta_obj, ensure_ascii=False, indent=2), encoding="utf-8")
                except Exception:
                    pass
            settings_file = h3_appdata / "h3_runner_settings.json"
            if settings_file.exists():
                try:
                    st_obj = json.loads(settings_file.read_text(encoding="utf-8-sig"))
                    if isinstance(st_obj, dict) and cur_paths.get("h3_prompts_dir"):
                        st_obj["watchDir"] = cur_paths["h3_prompts_dir"]
                        settings_file.write_text(json.dumps(st_obj, ensure_ascii=False, indent=2), encoding="utf-8")
                except Exception:
                    pass
    except Exception:
        pass

    notify_workbench_control({"action": "sync_config"})
    return cfg


def launch_login_browsers():
    cfg = load_user_config()
    gdoc_url = cfg.get("google_doc_url") or "https://docs.google.com/"
    script_url = cfg.get("script_doc_url") or ""
    grok_url = cfg.get("grok_url") or GROK_URL
    gpt_url = cfg.get("chatgpt_url") or CHATGPT_URL

    try:
        urllib.request.urlopen("http://127.0.0.1:9222/json/version", timeout=1.5)
        print("✅ 独立 Chrome (端口 9222) 已在运行中。")
        return
    except Exception:
        pass

    # 安全：配置里的 URL 只允许 http(s)，防以 -- 开头注入 Chrome 开关
    urls = [u for u in [grok_url, gpt_url, gdoc_url] if isinstance(u, str) and u.startswith(("https://", "http://"))]
    if script_url and script_url != gdoc_url and str(script_url).startswith(("https://", "http://")):
        urls.append(script_url)

    cmd = [
        CHROME_EXECUTABLE,
        "--remote-debugging-port=9222",
        "--remote-debugging-address=127.0.0.1",
        f"--user-data-dir={BROWSER_PROFILE_DIR}",
        "--no-first-run",
        "--no-default-browser-check",
        *urls,
    ]
    subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(15):
        time.sleep(1)
        try:
            urllib.request.urlopen("http://127.0.0.1:9222/json/version", timeout=1)
            break
        except Exception:
            pass

    print("=" * 65)
    print("🌐 已弹出工作流专属 Chrome 浏览器（登录状态保存在 .runtime/browser_profile）：")
    print(f"  1. Grok Imagine 生图页 : {grok_url}")
    print(f"  2. ChatGPT 生图页      : {gpt_url}")
    print(f"  3. Google《生图文档》  : {gdoc_url}")
    if script_url and script_url != gdoc_url:
        print(f"  4. Google《剧本源文档》: {script_url}")
    print("💡 请在弹出的浏览器中登录您的账号；登录完成后将其【最小化】留在后台即可！")
    print("=" * 65)


def create_desktop_shortcut() -> dict:
    """在系统桌面创建 视频工作台 Pro (H3 Studio Pro) 的快捷方式（支持 Windows .lnk 与 macOS .app/.command）"""
    if os.name == "nt":
        target_exe = WORKFLOW_ROOT / "core" / "H3批量生成器" / "H3 Studio Pro.exe"
        ico_path = WORKFLOW_ROOT / "core" / "H3批量生成器" / "resources" / "app" / "app_icon.ico"
        ps_code = f"""
$desk = [Environment]::GetFolderPath('Desktop')
$lnkPath = Join-Path $desk '视频工作台 Pro.lnk'
$wsh = New-Object -ComObject WScript.Shell
$sc = $wsh.CreateShortcut($lnkPath)
$sc.TargetPath = '{str(target_exe).replace(chr(39), chr(39)*2)}'
$sc.WorkingDirectory = '{str(target_exe.parent).replace(chr(39), chr(39)*2)}'
$sc.Description = '视频工作台 Pro — 跨平台全能短剧制片工作台'
if (Test-Path -LiteralPath '{str(ico_path).replace(chr(39), chr(39)*2)}') {{
    $sc.IconLocation = '{str(ico_path).replace(chr(39), chr(39)*2)},0'
}}
$sc.Save()
Write-Output $lnkPath
"""
        res = subprocess.run(
            ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps_code],
            capture_output=True,
            text=True,
        )
        lnk_out = (res.stdout or "").strip().splitlines()[-1] if (res.stdout or "").strip() else str(Path.home() / "Desktop" / "视频工作台 Pro.lnk")
        ok = res.returncode == 0
        if ok:
            print(f"✅ 已在桌面创建快捷方式: {lnk_out}")
            print("💡 提示：也可随时直接在工作流根目录双击「视频工作台 Pro.exe」启动。")
        return {"ok": ok, "platform": "windows", "shortcut_path": lnk_out}

    elif sys.platform == "darwin":
        desktop = Path.home() / "Desktop"
        desktop.mkdir(parents=True, exist_ok=True)
        sh_target = WORKFLOW_ROOT / "core" / "H3批量生成器" / "open_h3_window.sh"

        # 1. 创建 macOS 原生 .app 应用包到桌面
        app_bundle = desktop / "视频工作台 Pro.app"
        macos_dir = app_bundle / "Contents" / "MacOS"
        res_dir = app_bundle / "Contents" / "Resources"
        macos_dir.mkdir(parents=True, exist_ok=True)
        res_dir.mkdir(parents=True, exist_ok=True)

        info_plist = app_bundle / "Contents" / "Info.plist"
        info_plist.write_text(
            """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleExecutable</key>
    <string>视频工作台 Pro</string>
    <key>CFBundleIdentifier</key>
    <string>com.videoworkbench.pro.desktop</string>
    <key>CFBundleName</key>
    <string>视频工作台 Pro</string>
    <key>CFBundleDisplayName</key>
    <string>视频工作台 Pro</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleShortVersionString</key>
    <string>26.11.02</string>
    <key>LSUIElement</key>
    <true/>
</dict>
</plist>
""",
            encoding="utf-8",
        )
        exec_bin = macos_dir / "视频工作台 Pro"
        exec_bin.write_bytes(
            (
                "#!/usr/bin/env bash\n"
                'export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"\n'
                f'exec bash "{sh_target}"\n'
            ).encode("utf-8")
        )
        os.chmod(exec_bin, 0o755)

        # 2. 同时在桌面放一个 .command 快捷脚本备用
        cmd_shortcut = desktop / "视频工作台 Pro.command"
        cmd_shortcut.write_bytes(
            (
                "#!/usr/bin/env bash\n"
                'export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"\n'
                f'exec bash "{sh_target}"\n'
            ).encode("utf-8")
        )
        os.chmod(cmd_shortcut, 0o755)

        # 3. 自动解除 macOS Gatekeeper 隔离属性并进行本地 ad-hoc 签名，防止 Apple Silicon 拦截
        subprocess.run(["xattr", "-cr", str(WORKFLOW_ROOT)], capture_output=True, check=False)
        subprocess.run(["xattr", "-cr", str(app_bundle)], capture_output=True, check=False)
        subprocess.run(["xattr", "-cr", str(cmd_shortcut)], capture_output=True, check=False)
        subprocess.run(["codesign", "--force", "--deep", "--sign", "-", str(app_bundle)], capture_output=True, check=False)

        print(f"✅ 已在 Mac 桌面创建应用快捷方式: {app_bundle} 与 {cmd_shortcut}")
        print("💡 提示：也可随时双击工作流文件夹里「Mac启动/视频工作台 Pro.command」启动。")
        return {"ok": True, "platform": "macos", "shortcut_path": str(app_bundle)}

    else:
        desktop = Path.home() / "Desktop"
        desktop.mkdir(parents=True, exist_ok=True)
        sh_target = WORKFLOW_ROOT / "core" / "H3批量生成器" / "open_h3_window.sh"
        sh_link = desktop / "H3_Studio_Pro.sh"
        sh_link.write_bytes(f'#!/usr/bin/env bash\nexec bash "{sh_target}"\n'.encode("utf-8"))
        os.chmod(sh_link, 0o755)
        print(f"✅ 已在桌面创建启动脚本: {sh_link}")
        return {"ok": True, "platform": "linux", "shortcut_path": str(sh_link)}


def run_interactive_wizard():
    print("=" * 68)
    print("🚀 欢迎使用【菲律宾短剧 AI Agent 全套工作流】首次部署向导")
    print("=" * 68)
    status = check_environment()
    print(f"  • Python 版本       : {status['python_version']}")
    print(f"  • Chrome 浏览器     : {'✅ 已就绪' if status['chrome_installed'] else '❌ 未找到'}")
    print(f"  • Playwright 自动化 : {'✅ 已安装' if status['playwright_installed'] else '⚠️ 未安装 (仅全套自动生图模式需要，可跳过)'}")
    print(f"  • 本地内置技能库    : ✅ 已挂载 {status['local_skills_count']} 个核心技能 ({', '.join(status['local_skills'])})")
    print("-" * 68)

    print("请选择您的【部署范围 / 使用模式】（不需要 AI 下载或不需要的环节可直接跳过）：")
    print("  [1] 极速模式：仅写剧本 + H3 提示词（生图/跑视频自己下载或由生图部门提供，跳过所有环境下载与浏览器配置）")
    print("  [2] 标准模式：写剧本 + H3 提示词 + H3 Studio Pro 批量跑视频（推荐：跳过生图浏览器与依赖下载，仅配批量生成器）")
    print("  [3] 全套自动化：写剧本 + 自动控制浏览器(Grok/GPT)生图下载 + 自动贴 Google 文档 + H3 批量跑视频")
    scope_in = input("👉 请选择模式 (1 / 2 / 3) [直接回车默认选 2]: ").strip()

    scope_map = {"1": "script_only", "2": "script_and_h3", "3": "full"}
    deploy_scope = scope_map.get(scope_in, "script_and_h3")

    cfg = status["current_config"]
    cur_gdoc = cfg.get("google_doc_url", "")
    cur_sdoc = cfg.get("script_doc_url", "")
    cur_plat = cfg.get("default_platform", "grok")

    gdoc_in = ""
    sdoc_in = ""
    plat_in = ""

    if deploy_scope == "full":
        if not status["playwright_installed"] or not status["pillow_installed"]:
            dep_in = input("  • 检测到未安装 playwright/pillow，是否需要自动为您下载安装？(y/N，您也可以自己下载，直接回车跳过): ").strip().lower()
            if dep_in in ("y", "yes", "是", "1"):
                subprocess.run([sys.executable, "-m", "pip", "install", "playwright>=1.55.1", "pillow>=13.0.0"])
            else:
                print("  ⏭️ 已跳过依赖自动下载（您可以后续自行安装）。")
        gdoc_in = input(f"  • 请输入《生图文档》Google Docs 链接 [直接回车保持默认或跳过]: ").strip()
        sdoc_in = input(f"  • 请输入《短剧剧本》Google Docs 链接 [直接回车保持默认或跳过]: ").strip()
        plat_in = input(f"  • 默认生图平台 (grok / gpt) [直接回车保持: {cur_plat}]: ").strip().lower()

    sc_in = "n"
    if deploy_scope in ("script_and_h3", "full"):
        sc_in = input("  • 是否在桌面创建「H3 Studio Pro (Python版批量生成器)」快捷方式？(Y/n) [直接回车默认创建]: ").strip().lower()
    else:
        sc_opt = input("  • 是否顺手在桌面创建「H3 Studio Pro」快捷方式备用？(y/N) [直接回车跳过]: ").strip().lower()
        sc_in = "y" if sc_opt in ("y", "yes", "是", "1") else "n"

    save_user_config(
        script_doc_url=sdoc_in if sdoc_in else None,
        google_doc_url=gdoc_in if gdoc_in else None,
        default_platform=plat_in if plat_in in ("grok", "gpt") else None,
        deploy_scope=deploy_scope,
        mark_initialized=True,
    )
    print(f"\n✅ 用户配置已保存至: workspace_data/config/user_config.json (部署范围: {deploy_scope})")

    if sc_in not in ("n", "no", "否", "0"):
        create_desktop_shortcut()
    else:
        print("💡 您选择了不创建桌面快捷方式；后续随时可直接双击根目录下的「H3 Studio Pro.exe」(Win) 或「H3 Studio Pro.command」(Mac) 启动。")

    if deploy_scope == "full":
        login_in = input("  • 是否现在弹出专属 Chrome 浏览器登录 Grok/GPT/Google 账号？(Y/n，选 n 可跳过后续自己登录): ").strip().lower()
        if login_in not in ("n", "no", "否", "0"):
            print("正在为您启动专属浏览器进行首次账号登录...")
            launch_login_browsers()
        else:
            print("⏭️ 已跳过浏览器登录引导。")
    else:
        print("🎉 首次部署已完成！已为您跳过不需要的下载与浏览器配置环节，现在可以直接开始工作。")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="短剧 AI Agent 工作流 — 部署与初始化引导脚本")
    parser.add_argument("--status", action="store_true", help="输出当前环境与初始化状态 (JSON)")
    parser.add_argument("--configure", action="store_true", help="更新用户配置并标记初始化完成")
    parser.add_argument(
        "--scope",
        type=str,
        choices=["script_only", "script_and_h3", "full"],
        default=None,
        help="设置部署范围: script_only(仅写剧本/提示词,全跳过) / script_and_h3(剧本+H3批量器,跳过生图下载) / full(全套自动化)",
    )
    parser.add_argument("--script-doc", type=str, default=None, help="设置《短剧剧本》Google 文档 URL")
    parser.add_argument("--gdoc", type=str, default=None, help="设置《生图文档》Google 文档 URL")
    parser.add_argument("--platform", type=str, choices=["grok", "gpt"], default=None, help="设置默认生图平台")
    parser.add_argument("--video-engine", type=str, choices=["rh", "flow", "colab"], default=None, help="设置主视频引擎标识: rh / flow / colab")
    parser.add_argument("--flow-model", type=str, default=None, help="设置 Google Flow 模型 (如 omni_1_2_flash, omni_1_1_flash, veo_3_1_lite, veo_3_1_fast, veo_3_1_quality)")
    parser.add_argument("--flow-duration", type=int, default=None, help="设置 Google Flow 视频时长 (秒, 如 8, 10)")
    parser.add_argument("--flow-resolution", type=str, choices=["720p", "360p"], default=None, help="设置 Google Flow 分辨率 (720p / 360p)")
    parser.add_argument("--flow-aspect", type=str, choices=["9:16", "16:9"], default=None, help="设置 Google Flow 画面比例")
    parser.add_argument("--flow-ref-mode", type=str, choices=["ingredients", "frames"], default=None, help="设置 Google Flow 参考图模式")
    parser.add_argument("--flow-batch", type=int, choices=[1, 2, 3, 4], default=None, help="设置 Google Flow 每次生成条数 (1~4)")
    parser.add_argument("--workflow", type=str, default=None, help="设置当前 RH/Colab 工作流预设名")
    parser.add_argument("--dispatch-strategy", type=str, default=None, help="设置算力调度策略 (web_only / api_only / colab_only / hybrid)")
    parser.add_argument("--steps", type=int, default=None, help="设置采样步数 (如 8, 12, 15)")
    parser.add_argument("--ai-active", type=str, default=None, help="设置 AI 当前正在调用的引擎指示灯 (逗号分隔, 如 colab,flow 或 none 清空)")
    parser.add_argument("--cols", type=int, default=None, help="Google 文档表格列数 (默认 7)")
    parser.add_argument("--table-width", type=int, default=None, help="Google 文档表格总宽 pt (默认 994)")
    parser.add_argument("--h3-prompts-dir", type=str, default=None, help="设置 H3 视频提示词监听目录")
    parser.add_argument("--draft-scripts-dir", type=str, default=None, help="设置初稿剧本默认存放目录")
    parser.add_argument("--draft-storyboard-dir", type=str, default=None, help="设置初稿分镜目录")
    parser.add_argument("--final-scripts-dir", type=str, default=None, help="设置定稿剧本监听目录")
    parser.add_argument("--final-panels-dir", type=str, default=None, help="设置定稿分镜图存放目录")
    parser.add_argument("--video-output-dir", type=str, default=None, help="设置视频片段成片默认输出目录")
    parser.add_argument("--reset-dirs", action="store_true", help="将全部 6 个监听与存储目录重置为默认 workspace_data 路径")
    parser.add_argument("--create-shortcut", action="store_true", help="在系统桌面创建 H3 Studio Pro (Python版批量生成器) 快捷方式")
    parser.add_argument("--login-browsers", action="store_true", help="启动独立 Chrome 打开 Grok/GPT/Google Docs 登录页")
    parser.add_argument("--interactive", action="store_true", help="运行命令行交互式部署向导")
    args = parser.parse_args()

    dir_patch = {}
    if args.h3_prompts_dir:
        dir_patch["h3_prompts_dir"] = args.h3_prompts_dir
    if args.draft_scripts_dir:
        dir_patch["draft_scripts_dir"] = args.draft_scripts_dir
    if args.draft_storyboard_dir:
        dir_patch["draft_storyboard_dir"] = args.draft_storyboard_dir
    if args.final_scripts_dir:
        dir_patch["final_scripts_dir"] = args.final_scripts_dir
    if args.final_panels_dir:
        dir_patch["final_panels_dir"] = args.final_panels_dir
    if args.video_output_dir:
        dir_patch["video_output_dir"] = args.video_output_dir

    flow_patch = {}
    if args.flow_model:
        flow_patch["model"] = args.flow_model
    if args.flow_duration is not None:
        flow_patch["duration"] = args.flow_duration
    if args.flow_resolution:
        flow_patch["resolution"] = args.flow_resolution
    if args.flow_aspect:
        flow_patch["aspect_ratio"] = args.flow_aspect
    if args.flow_ref_mode:
        flow_patch["ref_mode"] = args.flow_ref_mode
    if args.flow_batch is not None:
        flow_patch["batch_count"] = args.flow_batch

    h3_patch = {}
    if args.workflow:
        h3_patch["current"] = args.workflow
    if args.dispatch_strategy:
        h3_patch["dispatch_strategy"] = args.dispatch_strategy
    if args.steps is not None:
        h3_patch["steps"] = int(args.steps)

    ai_active_list = None
    if args.ai_active is not None:
        raw_act = args.ai_active.strip().lower()
        if raw_act in ("", "none", "clear", "off", "0"):
            ai_active_list = []
        else:
            ai_active_list = [x.strip() for x in raw_act.split(",") if x.strip()]

    has_any_cfg_flag = any([
        args.configure,
        dir_patch,
        args.reset_dirs,
        args.platform,
        args.video_engine,
        flow_patch,
        h3_patch,
        ai_active_list is not None,
    ])

    if args.status:
        print(json.dumps(check_environment(), ensure_ascii=False, indent=2))
    elif has_any_cfg_flag or args.login_browsers or args.create_shortcut:
        if has_any_cfg_flag:
            updated = save_user_config(
                script_doc_url=args.script_doc,
                google_doc_url=args.gdoc,
                default_platform=args.platform,
                video_engine=args.video_engine,
                flow_patch=flow_patch if flow_patch else None,
                h3_patch=h3_patch if h3_patch else None,
                ai_active_engines=ai_active_list,
                cols_per_row=args.cols,
                table_width_pt=args.table_width,
                deploy_scope=args.scope,
                paths_patch=dir_patch if dir_patch else None,
                reset_dirs=args.reset_dirs,
                mark_initialized=True,
            )
            print("✅ 配置已更新并实时同步至视频工作台 Pro (user_config.json):")
            print(json.dumps(updated, ensure_ascii=False, indent=2))
        if args.create_shortcut:
            create_desktop_shortcut()
        if args.login_browsers:
            launch_login_browsers()
    elif args.interactive:
        run_interactive_wizard()
    else:
        parser.print_help()
