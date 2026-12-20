#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""视频工作台 Pro 执行守卫 (workbench_gate.py)

职责：
  强制所有生图与视频生成脚本必须由「视频工作台 Pro」主进程调度执行，
  防止外部终端或 AI 绕过工作台私自跑图/跑片。
  支持通过隐蔽环境变量进入开发者调试模式。
"""
from __future__ import annotations

import hmac
import json
import os
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
BRIDGE_FILE = ROOT_DIR / ".runtime" / "workbench_mcp_bridge.json"


def _read_active_bridge_token() -> str:
    if not BRIDGE_FILE.is_file():
        return ""
    try:
        data = json.loads(BRIDGE_FILE.read_text(encoding="utf-8"))
        return str(data.get("token") or "").strip()
    except Exception:
        return ""


def require_workbench_execution(action_name: str = "媒体生成") -> None:
    """校验调用方是否为运行中的「视频工作台 Pro」或已开启开发者调试模式。"""
    if str(os.environ.get("H3_DEV_DEBUG_BYPASS", "")).strip() == "1":
        return

    exec_token = str(os.environ.get("H3_WORKBENCH_EXEC_TOKEN", "")).strip()
    bridge_token = _read_active_bridge_token()
    if exec_token and bridge_token and hmac.compare_digest(exec_token, bridge_token):
        return

    msg = (
        f"🚫 [工作台执行守卫] 拒绝执行「{action_name}」：所有生图与视频生成必须通过「视频工作台 Pro」统一调度执行，"
        "严禁在工作台之外直接运行脚本。请通过工作台界面或 MCP 工具（workbench_run_segments / workbench_generate_image / workbench_regen_storyboard_panel）下达指令。"
    )
    print(msg, file=sys.stderr)
    raise SystemExit(2)
