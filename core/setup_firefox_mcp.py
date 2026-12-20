"""
一键安装与配置「火狐双引擎」（Playwright Firefox MCP + 脚本直连火狐）
适用于本机与分发给客户的纯净工作流包：
1. 确保 Playwright Firefox 浏览器内核已安装；
2. 创建两个物理隔离的独立火狐资料夹（绝不碰用户日常火狐）：
   - .runtime/firefox_profile       （供 workflow_runner.py 批量脚本直连使用，零 token、极速贴图）
   - .runtime/firefox_mcp_profile   （供 firefox-playwright-mcp 精细网页操作使用，防文件锁冲突）
3. 自动向 Antigravity 全局 MCP 配置 (~/.gemini/config/mcp_config.json) 注册 firefox-playwright-mcp；
4. 同步更新 workspace_data/config/user_config.json 的 browser_engine = "firefox"。
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

from config import (
    FIREFOX_MCP_PROFILE_DIR,
    FIREFOX_PROFILE_DIR,
    USER_CONFIG_FILE,
    load_user_config,
)


def find_mcp_config_path() -> Path:
    home = Path.home()
    candidates = [
        home / ".gemini" / "config" / "mcp_config.json",
        home / ".gemini" / "antigravity" / "mcp_config.json",
    ]
    for p in candidates:
        if p.exists():
            return p
    return candidates[0]


def ensure_playwright_firefox() -> bool:
    try:
        from playwright.sync_api import sync_playwright

        with sync_playwright() as p:
            exe = p.firefox.executable_path
            if exe and os.path.exists(exe):
                print(f"[OK] Playwright Firefox 内核已就绪: {exe}")
                return True
    except Exception:
        pass

    print("[Step 1] 正在安装 Playwright Firefox 浏览器内核...")
    res = subprocess.run([sys.executable, "-m", "playwright", "install", "firefox"])
    if res.returncode != 0:
        print("[WARN] Playwright Firefox 安装返回非零状态，请检查网络后重试。")
        return False
    print("[OK] Playwright Firefox 内核安装完成。")
    return True


def register_firefox_mcp(mcp_config_path: Path | None = None) -> Path:
    target = mcp_config_path or find_mcp_config_path()
    target.parent.mkdir(parents=True, exist_ok=True)
    data = {"mcpServers": {}}
    if target.exists():
        try:
            loaded = json.loads(target.read_text(encoding="utf-8-sig"))
            if isinstance(loaded, dict):
                data = loaded
                data.setdefault("mcpServers", {})
        except Exception:
            pass

    FIREFOX_PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    FIREFOX_MCP_PROFILE_DIR.mkdir(parents=True, exist_ok=True)

    npx_cmd = "npx.cmd" if os.name == "nt" else "npx"
    data["mcpServers"]["firefox-playwright-mcp"] = {
        "command": npx_cmd,
        "args": [
            "-y",
            "@playwright/mcp@latest",
            "--browser",
            "firefox",
            "--user-data-dir",
            str(FIREFOX_MCP_PROFILE_DIR),
            "--viewport-size",
            "1440x900",
        ],
    }
    target.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[OK] 已向 {target} 注册 MCP: firefox-playwright-mcp")
    print(f"     MCP 独立火狐资料夹: {FIREFOX_MCP_PROFILE_DIR}")
    return target


def set_default_browser_engine(engine: str = "firefox") -> None:
    cfg = load_user_config()
    cfg["browser_engine"] = engine
    USER_CONFIG_FILE.parent.mkdir(parents=True, exist_ok=True)
    USER_CONFIG_FILE.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[OK] 已将工作流默认脚本浏览器切换为: {engine}（资料夹: {FIREFOX_PROFILE_DIR}）")


def main():
    parser = argparse.ArgumentParser(description="一键安装配置火狐双引擎（Playwright Firefox MCP + 脚本直连火狐）")
    parser.add_argument("--skip-install", action="store_true", help="跳过 playwright install firefox 检查")
    parser.add_argument("--browser", choices=["firefox", "chrome"], default="firefox", help="设置脚本默认浏览器引擎")
    args = parser.parse_args()

    print("=" * 60)
    print("🦊 菲律宾短剧工作流 · 火狐双引擎一键配置向导")
    print("=" * 60)
    if not args.skip_install:
        ensure_playwright_firefox()
    register_firefox_mcp()
    set_default_browser_engine(args.browser)
    print("-" * 60)
    print("🎉 配置完成！")
    print("  1. 精细网页交互（MCP）：重开/刷新会话后即可使用 firefox-playwright-mcp")
    print("  2. 批量苦力活（脚本直连）：python core/workflow_runner.py --init-login --browser firefox")
    print("     首次登录一次 Grok / ChatGPT / Google 文档后即可全自动零 token 跑片贴图！")
    print("=" * 60)


if __name__ == "__main__":
    main()
