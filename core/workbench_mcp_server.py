#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
视频工作台 Pro (H3 Studio Pro) & 短剧工作流 — 官方本地 MCP 接口服务端 (workbench_mcp_server.py)
版本: 26.12.12.7

功能说明:
1. 标准 MCP (Model Context Protocol, JSON-RPC 2.0 over stdio) 服务端，零第三方依赖，支持热重载。
2. 通过 `.runtime/workbench_mcp_bridge.json` 与正在运行的「视频工作台 Pro」桌面端建立毫秒级 (<5ms) 直连控制通道，本文件内的核心工具（扩展控制见 workbench_mcp_controls.py，全部清单用 --list-tools 查看）：
   - `workbench_status`               : 查询工作台实时状态（剧目进度 + H3工作流参数 + Flow引擎参数 + 通道策略）
   - `workbench_list_dramas`          : 列出全部在制剧目与完片进度（支持只看未完片剧目）
   - `workbench_load_drama`           : 让工作台直接加载/切换指定剧目
   - `workbench_run_segments`         : 精准控制工作台开跑（跑全部未完成段 / 精准重跑指定段号如 ["2-1", "3-2"]）
   - `workbench_stop_queue`           : 停止工作台排队；now=true 连正在生成的一起停
   - `workbench_update_segment`       : 精准修改某一段提示词/时长/用图/单段通道，并可立即触发单段重跑
   - `workbench_read_feedback`        : 读用户存下的全部反馈（视频段、初稿图、定稿图）与最近报错；实现在 workbench_feedback.py
   - `workbench_recover_from_log`     : 触发「按日志零扣费找回」云端已提交任务的成片，绝不重跑扣费
   - `workbench_update_h3_workflow`   : 【设置按钮 1】调整 H3/RunningHub/Colab 工作流全部参数（预设切换/增删改、采样步数 steps、转场步数、像素、帧率、CRF、并发数、通道策略、节点ID）
   - `workbench_update_flow_settings` : 【设置按钮 2】调整 Google Flow 引擎与生图平台全部参数（主力引擎 rh/flow 切换、Flow 模型、ingredients/frames 参考模式、720p/1080p 分辨率、时长、每次生成数、默认生图平台 grok/gpt）
   - `workbench_update_global_dirs`   : 【设置按钮 3】调整工作台全局运行模式（自动/手动、沙盒模式、配色主题）与 6 大默认监听存储目录
   - `workbench_pack_grids`           : 一键执行分镜图与定妆图宫格拼图 (pack_storyboard_grids.py)
   - `workbench_check_guardrail`      : 一键执行代码守门员校验 (h3_compiler.py: check-h3 / check-gen / syllables)
"""

import argparse
import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, List, Optional

import workbench_feedback as feedback_store  # noqa: E402
from workbench_mcp_controls import build_controls, slim_manual_task  # noqa: E402

ROOT_DIR = Path(__file__).resolve().parent.parent
BRIDGE_FILE = ROOT_DIR / ".runtime" / "workbench_mcp_bridge.json"
H3_PROMPTS_DIR = ROOT_DIR / "workspace_data" / "h3_prompts"
USER_CONFIG_FILE = ROOT_DIR / "workspace_data" / "config" / "user_config.json"


def _read_bridge_info() -> Optional[Dict[str, Any]]:
    if not BRIDGE_FILE.exists():
        return None
    try:
        return json.loads(BRIDGE_FILE.read_text(encoding="utf-8"))
    except Exception:
        return None


def _is_timeout_error(err: BaseException) -> bool:
    reason = getattr(err, "reason", None)
    return isinstance(err, TimeoutError) or isinstance(reason, TimeoutError)


def _call_workbench_ipc(channel: str, args: Optional[List[Any]] = None, timeout: float = 8.0) -> Dict[str, Any]:
    """通过本机安全令牌毫秒级直连「视频工作台 Pro」的 /api/ipc 接口"""
    info = _read_bridge_info()
    if not info or not info.get("port") or not info.get("token"):
        return {"ok": False, "offline": True, "error": "视频工作台 Pro 当前未启动（或尚未写入本地桥接文件）"}

    url = f"http://127.0.0.1:{info['port']}/api/ipc"
    payload = json.dumps({"channel": channel, "args": args or []}).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "x-h3-token": str(info["token"]),
            "x-h3-mcp": "1",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            data = json.loads(raw)
            if data.get("ok"):
                result = data.get("result")
                # 工作台把请求收下了，但业务上拒绝（如生图被拒、重画正忙）：必须如实报失败，不能只看外层 ok
                if isinstance(result, dict) and result.get("ok") is False:
                    return {
                        "ok": False,
                        "offline": False,
                        "error": str(result.get("error") or result.get("message") or "工作台拒绝了这次操作"),
                        "state": result,
                    }
                return {"ok": True, "offline": False, "state": result}
            return {"ok": False, "offline": False, "error": data.get("error", "未知 IPC 错误")}
    except urllib.error.HTTPError as e:
        # 工作台在线、只是这条指令报错：把真正的原因带回去，也不要误判成「没启动」再去拉一遍
        try:
            detail = str(json.loads(e.read().decode("utf-8", errors="replace")).get("error") or "")
        except Exception:
            detail = ""
        if e.code == 404 and detail.startswith("Unknown IPC channel"):
            return {"ok": False, "offline": False, "needsRestart": True, "error": "正在运行的工作台版本较旧，还没有这个功能。请重启一次「视频工作台 Pro」"}
        if e.code == 500 and detail:
            return {"ok": False, "offline": False, "error": detail}
        if e.code == 404:
            return {
                "ok": False,
                "offline": True,
                "needsRestart": True,
                "error": "检测到旧版工作台进程尚未加载 MCP 桥接补丁，请重启一次「视频工作台 Pro」即可激活毫秒级直连。",
            }
        return {"ok": False, "offline": True, "error": f"HTTP {e.code}: {e.reason}"}
    except Exception as e:
        if _is_timeout_error(e):
            # 请求已送达但没等到回复：工作台可能已经执行。标成 uncertain，调用方不能直接重发，否则会重复提交、重复扣费
            return {
                "ok": False,
                "offline": False,
                "uncertain": True,
                "error": f"工作台 {timeout:.0f} 秒内没有回复，指令可能已经执行。请先用 workbench_status 查看，不要直接重发",
            }
        return {"ok": False, "offline": True, "error": f"工作台未响应 ({e})"}


def _ensure_workbench_running(project_md: Optional[str] = None, run_segs: Optional[List[str]] = None) -> bool:
    """若工作台未打开，通过启动器拉起/唤醒工作台"""
    ps1 = ROOT_DIR / "core" / "H3批量生成器" / "open_h3_window.ps1"
    exe = ROOT_DIR / "core" / "H3批量生成器" / "H3 Studio Pro.exe"
    if exe.exists():
        cmd = [str(exe)]
        if project_md:
            cmd.append(f"--project={project_md}")
        if run_segs:
            cmd.append(f"--run-seg={','.join(run_segs)}")
        subprocess.Popen(cmd, cwd=str(ROOT_DIR))
    elif ps1.exists() and os.name == "nt":
        subprocess.Popen(
            ["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ps1)],
            cwd=str(ROOT_DIR),
        )
    else:
        return False

    for _ in range(12):
        time.sleep(0.5)
        ping = _call_workbench_ipc("h3:getState", [], timeout=2.0)
        if ping.get("ok"):
            return True
    return False


def _summarize_state(state: Dict[str, Any]) -> Dict[str, Any]:
    """将工作台庞大的完整 state 提炼为包含【剧目进度 + H3工作流设置 + Flow设置 + 全局目录】的精准摘要"""
    if not isinstance(state, dict):
        return {"raw": state}
    segs = state.get("segments") or []
    done, running, queued, failed, pending = [], [], [], [], []
    for s in segs:
        name = s.get("name", "")
        st = str(s.get("status", "")).strip()
        v_count = len(s.get("versions") or [])
        item = f"{name}(V{v_count})" if v_count else name
        # 优先判定正在运行、排队中、失败/缺图状态（兼容 main.cjs 中文状态与旧英文状态，防止已有 V1 的重跑段被短路归入 done）
        if st in ("running", "生成中", "上传图片", "上传音频", "提交中", "下载中"):
            running.append(item)
        elif st in ("queued", "排队中"):
            queued.append(item)
        elif st in ("error", "failed", "失败", "缺图"):
            err_detail = s.get("error") or s.get("errorMsg") or s.get("note") or st
            failed.append(f"{name}:{err_detail}")
        elif st in ("done", "已完成") or v_count > 0:
            done.append(item)
        else:
            pending.append(name)

    all_presets = state.get("configNames") or []
    flow_rt = state.get("flowRuntime") or {}

    proj_state_summary = None
    try:
        p_file = state.get("promptFile")
        p_title = str(state.get("projectTitle") or "").strip()
        cand_dirs = []
        if p_file:
            pf = Path(str(p_file))
            if pf.parent.name in ("03_视频提示词", "01_剧本"):
                cand_dirs.append(pf.parent.parent)
        if p_title:
            cand_dirs.append(ROOT_DIR / "短剧项目" / p_title)
        for cd in cand_dirs:
            sf = cd / "project_state.json"
            if sf.is_file():
                ps_data = json.loads(sf.read_text(encoding="utf-8"))
                proj_state_summary = {
                    "stage": ps_data.get("stageLabel") or ps_data.get("stage"),
                    "summary": ps_data.get("summary"),
                    "updatedAt": ps_data.get("updatedAt"),
                }
                break
    except Exception:
        proj_state_summary = None

    return {
        "online": True,
        "projectTitle": state.get("projectTitle"),
        "projectState": proj_state_summary,
        "promptFile": state.get("promptFile"),
        "imageDir": state.get("imageDir"),
        "outputDir": state.get("outputDir"),
        "activePlatformEngine": state.get("activePlatformEngine") or "rh",
        "dispatchStrategy": state.get("dispatchStrategy"),
        "runMode": state.get("mode"),
        "demoMode": state.get("demo"),
        "h3Workflow": state.get("currentConfig"),
        "availableWorkflowPresets": all_presets,
        "flowSettings": {
            "activePlatformEngine": state.get("activePlatformEngine") or "rh",
            "flowModelId": flow_rt.get("modelId"),
            "flowModelLabel": flow_rt.get("modelLabel"),
            "flowRefMode": flow_rt.get("refMode"),
            "flowAspectRatio": flow_rt.get("aspectRatio"),
            "flowResolution": flow_rt.get("resolution"),
            "flowDurationSec": flow_rt.get("durationSec"),
            "flowBatchCount": flow_rt.get("batchCount"),
            "defaultImagePlatform": state.get("defaultImagePlatform"),
        },
        "workspaceDirs": {
            "watchDir": state.get("watchDir"),
            "draftScriptsDir": state.get("draftScriptsDir"),
            "draftStoryboardDir": state.get("draftStoryboardDir"),
            "finalStoryboardDir": state.get("finalStoryboardDir"),
            "finalPanelsDir": state.get("finalPanelsDir"),
            "videoOutputDir": state.get("videoOutputDir"),
        },
        "totalSegments": len(segs),
        "doneCount": len(done),
        "runningCount": len(running),
        "queuedCount": len(queued),
        "failedCount": len(failed),
        "pendingCount": len(pending),
        "doneSegments": done,
        "runningSegments": running,
        "queuedSegments": queued,
        "failedSegments": failed,
        "pendingSegments": pending,
    }


def _scan_offline_dramas() -> Dict[str, Any]:
    """当工作台未打开时，直接扫描磁盘上的提示词与视频输出目录"""
    dramas = []
    if H3_PROMPTS_DIR.exists():
        for md in sorted(H3_PROMPTS_DIR.glob("*_提示词.md"), key=lambda p: p.stat().st_mtime, reverse=True):
            text = md.read_text(encoding="utf-8", errors="replace")
            out_dir = None
            segs = []
            for line in text.splitlines():
                if line.startswith("输出文件夹："):
                    out_dir = line.split("：", 1)[1].strip()
                elif line.startswith("输出文件夹:"):
                    out_dir = line.split(":", 1)[1].strip()
                elif line.startswith("## "):
                    segs.append(line[3:].strip().split()[0])
            done_segs = []
            if out_dir and Path(out_dir).exists():
                for s in segs:
                    if (Path(out_dir) / f"{s}.mp4").exists():
                        done_segs.append(s)
            dramas.append(
                {
                    "drama": md.stem.replace("_提示词", ""),
                    "promptFile": str(md),
                    "outputDir": out_dir,
                    "totalSegments": len(segs),
                    "doneCount": len(done_segs),
                    "doneSegments": done_segs,
                    "pendingSegments": [s for s in segs if s not in done_segs],
                }
            )
    return {
        "online": False,
        "note": "视频工作台 Pro 当前未开启直连，已从磁盘实时扫描全剧进度：",
        "dramas": dramas[:10],
    }


def _collect_all_prompt_files() -> List[Path]:
    """收集 短剧项目/*/03_视频提示词/*_提示词.md 与 workspace_data/h3_prompts/*_提示词.md 并去重按修改时间倒序排列"""
    seen = set()
    found: List[Path] = []
    search_dirs: List[Path] = []
    drama_root = ROOT_DIR / "短剧项目"
    if drama_root.exists():
        for sub in drama_root.iterdir():
            if sub.is_dir() and not sub.name.startswith("_"):
                p_dir = sub / "03_视频提示词"
                if p_dir.is_dir():
                    search_dirs.append(p_dir)
    if H3_PROMPTS_DIR.exists():
        search_dirs.append(H3_PROMPTS_DIR)

    for d in search_dirs:
        for md in d.glob("*_提示词.md"):
            if not md.is_file():
                continue
            rp = str(md.resolve()).lower()
            if rp not in seen:
                seen.add(rp)
                found.append(md)
    found.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    return found


def _resolve_drama_path(drama_or_path: str) -> str:
    p = Path(drama_or_path)
    if p.exists():
        return str(p.resolve())
    name = drama_or_path.replace("_提示词.md", "").replace(".md", "").strip()
    candidates = [
        ROOT_DIR / "短剧项目" / name / "03_视频提示词" / f"{name}_提示词.md",
        H3_PROMPTS_DIR / f"{name}_提示词.md",
    ]
    for cand in candidates:
        if cand.exists():
            return str(cand.resolve())
    # 兜底：在 短剧项目/<name>/03_视频提示词/ 下找第一个 *_提示词.md
    proj_prompt_dir = ROOT_DIR / "短剧项目" / name / "03_视频提示词"
    if proj_prompt_dir.is_dir():
        matches = sorted(proj_prompt_dir.glob("*_提示词.md"))
        if matches:
            return str(matches[0].resolve())
    raise FileNotFoundError(f"未找到提示词文件: {drama_or_path} (已查 {candidates[0]} 与 {candidates[1]})")


# ============================================================================
#  MCP 工具实现 (状态 + 跑片控制 + 3大分类设置按钮 + 拼图与守门员)
# ============================================================================
def tool_workbench_status(args: Dict[str, Any]) -> Dict[str, Any]:
    res = _call_workbench_ipc("h3:getState", [])
    if res.get("ok"):
        return _summarize_state(res["state"])
    offline = _scan_offline_dramas()
    offline["ipcMessage"] = res.get("error")
    return offline


# 与 main.cjs isActive() 一致：处于这些状态才算真的排上队或正在跑
SEGMENT_CHANNELS = ("colab", "web", "api", "flow", "dreamina", "rh_enhanced")
ACTIVE_SEGMENT_STATUSES = ("排队中", "上传图片", "上传音频", "提交中", "生成中", "下载中")


def _same_file(a: Any, b: Any) -> bool:
    if not a or not b:
        return False
    return os.path.normcase(os.path.realpath(str(a))) == os.path.normcase(os.path.realpath(str(b)))


def _load_drama_checked(md_path: str, allow_launch: bool = True) -> Dict[str, Any]:
    """让工作台打开指定剧，并核对界面上真的切到了这部剧。没切过去一律算失败，绝不让后续指令落到别的剧上。"""
    res = _call_workbench_ipc("h3:loadProject", [md_path])
    if not res.get("ok") and res.get("offline") and not res.get("needsRestart") and allow_launch:
        if not _ensure_workbench_running(project_md=md_path):
            return {"ok": False, "error": "视频工作台 Pro 没有启动成功，什么都没有执行。请手动打开工作台后再试"}
        res = _call_workbench_ipc("h3:loadProject", [md_path])
    if not res.get("ok"):
        return {"ok": False, "error": f"打开剧目失败：{res.get('error')}"}
    state = res.get("state")
    current = state.get("promptFile") if isinstance(state, dict) else None
    if not _same_file(current, md_path):
        return {
            "ok": False,
            "error": f"工作台没有切换到目标剧（目标：{md_path}；当前仍是：{current or '没有打开任何剧'}），已停止，没有执行后续操作",
        }
    return {"ok": True, "state": state}


def _segment_map(state: Any) -> Dict[str, Dict[str, Any]]:
    segs = state.get("segments") if isinstance(state, dict) else None
    return {str(s.get("name", "")): s for s in (segs or []) if isinstance(s, dict)}


def tool_workbench_load_drama(args: Dict[str, Any]) -> Dict[str, Any]:
    drama = str(args.get("drama") or "").strip()
    if not drama:
        return {"ok": False, "error": "请提供 drama 参数（剧名或 _提示词.md 路径）"}
    res = _load_drama_checked(_resolve_drama_path(drama))
    if not res.get("ok"):
        return res
    return {"ok": True, "state": _summarize_state(res["state"])}


def tool_workbench_run_segments(args: Dict[str, Any]) -> Dict[str, Any]:
    """遥控视频工作台跑片。
    护栏规则：默认 force_rerun=False，当传入 segments 列表时会自动附带 skipCompleted=True 跳过状态为「已完成」的分镜，严禁误重跑已完片镜头！
    只有当用户在本次对话中明确点名要求重跑某段已完成视频时，才允许显式传 force_rerun=True。
    只有核对到分镜真的进入队列或正在跑，才返回 ok=True。
    """
    drama = str(args.get("drama") or "").strip()
    seg_list = [str(s).strip() for s in (args.get("segments") or []) if str(s).strip()]
    run_unfinished = bool(args.get("run_unfinished", not seg_list))
    force_rerun = bool(args.get("force_rerun", False))
    if not seg_list and not run_unfinished:
        return {"ok": False, "error": "没有指定要跑的段号，也没有要求跑全部未完成段，什么都没有执行"}

    if drama:
        loaded = _load_drama_checked(_resolve_drama_path(drama))
    else:
        loaded = _call_workbench_ipc("h3:getState", [])
        if loaded.get("offline") and not loaded.get("needsRestart"):
            return {"ok": False, "error": "视频工作台 Pro 没有打开，也没有指定剧名，无法确定要跑哪部剧，什么都没有执行"}
    if not loaded.get("ok"):
        return {"ok": False, "error": loaded.get("error")}

    before = _segment_map(loaded["state"])
    if seg_list:
        missing = [n for n in seg_list if n not in before]
        if missing:
            return {"ok": False, "error": f"当前剧《{loaded['state'].get('projectTitle')}》里没有这些段：{', '.join(missing)}，什么都没有执行"}

    if seg_list:
        payload: Any = seg_list if force_rerun else {"names": seg_list, "skipCompleted": True}
        action = "runSegments"
        res = _call_workbench_ipc("h3:runSegments", [payload])
    else:
        action = "runUnfinished"
        res = _call_workbench_ipc("h3:runUnfinished", [])
    if not res.get("ok"):
        return {"ok": False, "action": action, "error": res.get("error"), "uncertain": bool(res.get("uncertain"))}

    state = res["state"]
    after = _segment_map(state)
    names = seg_list or list(after)
    active = [n for n in names if after.get(n, {}).get("status") in ACTIVE_SEGMENT_STATUSES]
    completed = [n for n in names if after.get(n, {}).get("status") == "已完成"]
    not_started = [n for n in names if n not in active and n not in completed]
    out: Dict[str, Any] = {
        "ok": True,
        "action": action,
        "projectTitle": state.get("projectTitle"),
        "activeSegments": active,
        "skippedCompleted": completed,
        "forceRerun": force_rerun,
        "state": _summarize_state(state),
    }
    if not_started:
        out["notStarted"] = {n: after.get(n, {}).get("status") or "未知" for n in not_started}
    failed_force = completed if (force_rerun and seg_list) else []
    if not_started or failed_force:
        lock = state.get("runLock")
        reason = lock.get("message") if isinstance(lock, dict) else ""
        blocked = ", ".join(not_started + failed_force)
        out["error"] = f"这些段没有开跑：{blocked}。{reason or '请查看工作台上的提示（常见原因：缺图、时长超限、没有可用账号）'}"
        # 一段都没跑起来 = 失败；部分跑起来 = 仍算成功，但必须带上没开跑的段
        if not active:
            out["ok"] = False
    elif not active:
        out["message"] = "这些段都已经完成，没有需要跑的，没有重复扣费"
    return out


def tool_workbench_stop_queue(args: Dict[str, Any]) -> Dict[str, Any]:
    """默认只清空排队、正在生成的继续跑完；now=True 连正在生成的一起停"""
    res = _call_workbench_ipc("h3:stopAllNow" if args.get("now") is True else "h3:stopQueue", [])
    if res.get("ok"):
        return {"ok": True, "state": _summarize_state(res["state"])}
    return {"ok": False, "error": res.get("error")}


def tool_workbench_update_segment(args: Dict[str, Any]) -> Dict[str, Any]:
    """精准修改单段（如 '2-1'）的提示词、时长、图片、音频、单段工作流（workflow，如 '干爽去BGM终极版' / '8步唱歌'）或单段通道（preferred_channel: 'colab' / 'web' / 'api' / 'flow' / 'dreamina' / 'rh_enhanced'）。
    当用户要求不同段落使用不同工作流或通道（如「前面用干爽版，后面用8步，最后一段用Flow」）时，必须逐段调用本工具挂载单段配置，严禁修改全局工作流！
    """
    drama = str(args.get("drama") or "").strip()
    seg_name = str(args.get("segment") or "").strip()
    if not seg_name:
        return {"ok": False, "error": "必须提供 segment 段号（如 '2-1'）"}

    loaded = _load_drama_checked(_resolve_drama_path(drama)) if drama else _call_workbench_ipc("h3:getState", [])
    if not loaded.get("ok"):
        return {"ok": False, "error": loaded.get("error")}
    if seg_name not in _segment_map(loaded["state"]):
        return {"ok": False, "error": f"当前剧《{loaded['state'].get('projectTitle')}》里没有段 {seg_name}，没有修改任何内容"}

    raw_ch = args.get("preferred_channel") if args.get("preferred_channel") is not None else args.get("preferredChannel")
    norm_ch = str(raw_ch).strip().lower() if raw_ch is not None and str(raw_ch).strip() != "" else ("" if raw_ch == "" else None)
    only_meta = (
        args.get("prompt") is None
        and args.get("duration") is None
        and args.get("images") is None
        and args.get("audio") is None
    )

    # 没传的字段不带过去，工作台会保留原值（传 null 会被当成「清空」，导致报错或时长变成 10 秒）
    payload: Dict[str, Any] = {"name": seg_name, "onlyMeta": only_meta, "rerun": bool(args.get("rerun", False))}
    for key in ("prompt", "duration", "images", "audio", "workflow"):
        if args.get(key) is not None:
            payload[key] = args[key]
    if norm_ch is not None:
        payload["preferredChannel"] = norm_ch
    if len(payload) == 3 and not payload["rerun"]:
        return {"ok": False, "error": "没有提供任何要修改的内容"}
    if norm_ch and norm_ch not in SEGMENT_CHANNELS:
        return {"ok": False, "error": f"没有「{raw_ch}」这个通道，没有修改任何内容。可用：{' / '.join(SEGMENT_CHANNELS)}"}
    if "prompt" in payload and not str(payload["prompt"]).strip():
        return {"ok": False, "error": "新提示词是空的，没有修改任何内容"}
    res = _call_workbench_ipc("h3:savePrompt", [payload])
    if res.get("ok"):
        seg_after = _segment_map(res["state"]).get(seg_name, {})
        if payload["rerun"] and seg_after.get("status") not in ACTIVE_SEGMENT_STATUSES:
            lock = res["state"].get("runLock")
            why = lock.get("message") if isinstance(lock, dict) else f"当前状态：{seg_after.get('status')}"
            return {"ok": False, "updatedSegment": seg_name, "saved": True, "error": f"段 {seg_name} 的修改已保存，但没有开始重跑。{why}"}
        return {
            "ok": True,
            "updatedSegment": seg_name,
            "projectTitle": res["state"].get("projectTitle"),
            "duration": seg_after.get("duration"),
            "workflow": payload.get("workflow"),
            "preferredChannel": norm_ch,
            "rerun": payload["rerun"],
            "state": _summarize_state(res["state"]),
        }
    return {"ok": False, "error": res.get("error")}


def tool_workbench_update_h3_workflow(args: Dict[str, Any]) -> Dict[str, Any]:
    """【严禁擅自调用】除非用户在本次对话中明确点名要求修改软件全局工作流、算力通道或核心采样参数，否则严禁调用本工具！若用户未提工作流只说「跑视频」，必须 100% 保持软件当前设置；若用户要求不同段落使用不同工作流/通道（如「前面用干爽版，后面用8步，最后一段用Flow」），请对各段调用 workbench_update_segment 设置单段 workflow / preferred_channel，严禁改动全局工作流！

    【设置按钮 1】调整 H3 / RunningHub / Colab 全局工作流、采样步数、画质、并发、通道策略与节点映射。
    """
    allowed_keys = (
        "currentConfig",
        "presetAction",
        "presetName",
        "oldPresetName",
        "dispatchStrategy",
        "qualityPreset",
        "steps",
        "transitionStep",
        "megapixels",
        "lowresScale",
        "upscaleBlend",
        "shift",
        "frameRate",
        "crf",
        "maxParallel",
        "perKey",
        "pollSeconds",
        "timeoutMin",
        "workflowId",
        "baseUrl",
        "colabUpstreamUrl",
        "nodeImages",
        "nodeAudio",
        "audioField",
        "nodePrompt",
        "nodeDuration",
        "nodeAspect",
        "nodeSeed",
        "nodeSteps",
        "nodeSampler",
        "nodeVideoCombine",
        "aspectValue",
        "emptySlot",
        "autoSyncCloudNodes",
    )
    patch: Dict[str, Any] = {"_aiExplicitUpdate": True}
    for k in allowed_keys:
        if k in args and args[k] is not None:
            patch[k] = args[k]
    if any(k in patch for k in ("steps", "transitionStep", "megapixels", "lowresScale", "upscaleBlend", "shift", "frameRate", "crf")):
        if "qualityPreset" not in patch:
            patch["qualityPreset"] = "custom"

    res = _call_workbench_ipc("h3:updateSettings", [patch])
    if res.get("ok"):
        st = _summarize_state(res["state"])
        return {"ok": True, "appliedH3WorkflowPatch": patch, "h3Workflow": st.get("h3Workflow"), "dispatchStrategy": st.get("dispatchStrategy")}

    if res.get("offline"):
        ucfg: Dict[str, Any] = {"initialized": True, "deploy_scope": "full"}
        if USER_CONFIG_FILE.exists():
            try:
                loaded = json.loads(USER_CONFIG_FILE.read_text(encoding="utf-8-sig"))
                if isinstance(loaded, dict):
                    ucfg = loaded
            except Exception:
                pass
        hw = ucfg.get("h3_workflow")
        if not isinstance(hw, dict):
            hw = {}
        hw["_aiExplicitUpdate"] = True
        field_map = {
            "currentConfig": "current",
            "dispatchStrategy": "dispatch_strategy",
            "workflowId": "workflow_id",
            "qualityPreset": "quality_preset",
            "megapixels": "megapixels",
            "steps": "steps",
            "transitionStep": "transition_step",
            "lowresScale": "lowres_scale",
            "upscaleBlend": "upscale_blend",
            "shift": "shift",
            "frameRate": "frame_rate",
            "crf": "crf",
        }
        for src_k, dst_k in field_map.items():
            if src_k in patch and patch[src_k] is not None:
                hw[dst_k] = patch[src_k]
        ucfg["h3_workflow"] = hw
        USER_CONFIG_FILE.parent.mkdir(parents=True, exist_ok=True)
        tmp_file = USER_CONFIG_FILE.with_suffix(".json.tmp")
        tmp_file.write_text(json.dumps(ucfg, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(str(tmp_file), str(USER_CONFIG_FILE))
        return {
            "ok": True,
            "offlineFallback": True,
            "appliedH3WorkflowPatch": patch,
            "h3Workflow": hw,
        }

    return {"ok": False, "error": res.get("error")}


def tool_workbench_update_flow_settings(args: Dict[str, Any]) -> Dict[str, Any]:
    """【设置按钮 2】调整 Google Flow 视频/图片生成设置及主力平台切换 (rh / flow)"""
    flow_payload: Dict[str, Any] = {}
    key_map = {
        "activePlatformEngine": "activePlatformEngine",
        "flowModelId": "flowModelId",
        "flowModelLabel": "flowModelLabel",
        "flowRefMode": "flowRefMode",
        "flowAspectRatio": "flowAspectRatio",
        "flowResolution": "flowResolution",
        "flowDurationSec": "flowDurationSec",
        "flowBatchCount": "flowBatchCount",
        "defaultImagePlatform": "defaultImagePlatform",
    }
    for arg_k, ipc_k in key_map.items():
        if arg_k in args and args[arg_k] is not None:
            flow_payload[ipc_k] = args[arg_k]

    res = _call_workbench_ipc("h3:syncFlowRuntimeOptions", [flow_payload])
    if not res.get("ok"):
        return {"ok": False, "error": res.get("error")}

    # 同时读取最新状态返回确认
    st_res = _call_workbench_ipc("h3:getState", [])
    st = _summarize_state(st_res["state"]) if st_res.get("ok") else {}
    return {
        "ok": True,
        "appliedFlowPatch": flow_payload,
        "flowSettings": st.get("flowSettings"),
    }


def tool_workbench_update_global_dirs(args: Dict[str, Any]) -> Dict[str, Any]:
    """【设置按钮 3】调整工作台全局运行模式（自动/手动、沙盒、主题）及 6 大默认监听与存储目录"""
    if args.get("resetAllDirs"):
        res = _call_workbench_ipc("h3:browseCustomDir", ["resetAll"])
        if res.get("ok"):
            st = _summarize_state(res["state"])
            return {"ok": True, "resetAllDirs": True, "workspaceDirs": st.get("workspaceDirs")}
        return {"ok": False, "error": res.get("error")}

    patch: Dict[str, Any] = {}
    for k in (
        "mode",
        "demo",
        "demoSpeed",
        "theme",
        "watchDir",
        "draftScriptsDir",
        "draftStoryboardDir",
        "finalStoryboardDir",
        "finalPanelsDir",
        "videoOutputDir",
    ):
        if k in args and args[k] is not None:
            patch[k] = args[k]

    res = _call_workbench_ipc("h3:updateSettings", [patch])
    if res.get("ok"):
        st = _summarize_state(res["state"])
        return {
            "ok": True,
            "appliedGlobalPatch": patch,
            "runMode": st.get("runMode"),
            "demoMode": st.get("demoMode"),
            "workspaceDirs": st.get("workspaceDirs"),
        }
    return {"ok": False, "error": res.get("error")}


# 保留向后兼容别名
def tool_workbench_update_settings(args: Dict[str, Any]) -> Dict[str, Any]:
    return tool_workbench_update_h3_workflow(args)


def tool_workbench_pack_grids(args: Dict[str, Any]) -> Dict[str, Any]:
    image_dir = str(args.get("image_dir") or "").strip()
    if not image_dir:
        return {"ok": False, "error": "必须提供 image_dir（图片文件夹路径）"}
    cmd = [sys.executable, str(ROOT_DIR / "core" / "pack_storyboard_grids.py"), image_dir]
    if args.get("grid"):
        cmd.extend(["--grid", str(args["grid"])])
    proc = subprocess.run(cmd, cwd=str(ROOT_DIR), capture_output=True, text=True, encoding="utf-8", errors="replace")
    preview_dir = Path(image_dir) / "_拼图预览"
    grids = [str(p) for p in sorted(preview_dir.glob("grid_*.jpg"))] if preview_dir.exists() else []
    index_md = str(preview_dir / "图片索引清单.md") if (preview_dir / "图片索引清单.md").exists() else None
    return {
        "ok": proc.returncode == 0,
        "returncode": proc.returncode,
        "indexMd": index_md,
        "gridImages": grids,
        "stdout": proc.stdout[-1500:],
        "stderr": proc.stderr[-800:] if proc.stderr else "",
    }


def tool_workbench_check_guardrail(args: Dict[str, Any]) -> Dict[str, Any]:
    mode = str(args.get("mode") or "check-h3").strip()
    target = str(args.get("target") or "").strip()
    story = str(args.get("story") or "").strip()
    if not target:
        return {"ok": False, "error": "必须提供 target（提示词路径、生成版定稿路径或待测算菲语台词）"}
    cmd = [sys.executable, str(ROOT_DIR / "core" / "h3_compiler.py"), mode, target]
    if mode == "check-gen" and story:
        cmd.extend(["--story", story])
    proc = subprocess.run(cmd, cwd=str(ROOT_DIR), capture_output=True, text=True, encoding="utf-8", errors="replace")
    out = (proc.stdout or "").strip()
    try:
        parsed = json.loads(out)
        return parsed
    except Exception:
        return {
            "ok": proc.returncode == 0,
            "returncode": proc.returncode,
            "stdout": out,
            "stderr": (proc.stderr or "").strip(),
        }


def tool_workbench_list_dramas(args: Dict[str, Any]) -> Dict[str, Any]:
    """列出全部在制剧目及完片进度（纯只读，同时扫描 短剧项目/*/03_视频提示词 与 workspace_data/h3_prompts）"""
    limit = int(args.get("limit") or 20)
    limit = max(1, min(limit, 100))
    only_unfinished = bool(args.get("only_unfinished", False))

    dramas: List[Dict[str, Any]] = []
    for md in _collect_all_prompt_files():
        text = md.read_text(encoding="utf-8", errors="replace")
        out_dir = None
        segs: List[str] = []
        for line in text.splitlines():
            if line.startswith("输出文件夹："):
                out_dir = line.split("：", 1)[1].strip()
            elif line.startswith("输出文件夹:"):
                out_dir = line.split(":", 1)[1].strip()
            elif line.startswith("## "):
                seg_id = line[3:].strip().split()[0]
                if seg_id:
                    segs.append(seg_id)

        done_segs: List[str] = []
        if out_dir and Path(out_dir).exists():
            out_path = Path(out_dir)
            for s in segs:
                if (out_path / f"{s}.mp4").exists():
                    done_segs.append(s)

        pending_segs = [s for s in segs if s not in done_segs]
        if only_unfinished and not pending_segs and segs:
            continue

        try:
            has_feedback: Optional[bool] = any(feedback_store.pending_counts(md, feedback_store.drama_dir_of(md)).values())
        except feedback_store.FeedbackReadError:
            has_feedback = None  # 反馈文件损坏，读不出来

        stage_label = None
        if md.parent.name == "03_视频提示词":
            ps_file = md.parent.parent / "project_state.json"
            if ps_file.is_file():
                try:
                    ps = json.loads(ps_file.read_text(encoding="utf-8", errors="replace"))
                    stage_label = ps.get("stageLabel") or ps.get("stage")
                except Exception:
                    stage_label = None

        dramas.append(
            {
                "drama": md.stem.replace("_提示词", ""),
                "stage": stage_label,
                "promptFile": str(md),
                "outputDir": out_dir,
                "totalSegments": len(segs),
                "doneCount": len(done_segs),
                "pendingCount": len(pending_segs),
                "pendingSegments": pending_segs,
                "hasFeedback": has_feedback,
                "updatedAt": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(md.stat().st_mtime)),
            }
        )

    return {
        "ok": True,
        "totalCount": len(dramas),
        "onlyUnfinished": only_unfinished,
        "dramas": dramas[:limit],
    }


def _all_drama_targets() -> List[Dict[str, Any]]:
    """所有剧目：[{drama, md, dir}]。还没写视频提示词、只有图片反馈的剧也算。"""
    targets = []
    for md in _collect_all_prompt_files():
        targets.append({"drama": md.stem.replace("_提示词", ""), "md": md, "dir": feedback_store.drama_dir_of(md)})
    known = {t["dir"].resolve() for t in targets if t["dir"]}
    root = ROOT_DIR / "短剧项目"
    for sub in sorted(root.iterdir()) if root.is_dir() else []:
        if sub.is_dir() and not sub.name.startswith("_") and sub.resolve() not in known:
            targets.append({"drama": sub.name, "md": None, "dir": sub})
    return targets


def tool_workbench_read_feedback(args: Dict[str, Any]) -> Dict[str, Any]:
    """读用户存下的反馈（视频段 + 初稿图 + 定稿图）。只读，工作台没打开也能用。"""
    drama = str(args.get("drama") or "").strip()
    max_error_lines = max(1, min(int(args.get("max_error_lines") or 25), 100))
    targets = _all_drama_targets()

    target: Optional[Dict[str, Any]] = None
    if drama:
        target = next((t for t in targets if t["drama"] == drama or (t["dir"] and t["dir"].name == drama)), None)
        if target is None:
            try:
                md = Path(_resolve_drama_path(drama))
            except FileNotFoundError as exc:
                return {"ok": False, "error": str(exc)}
            target = {"drama": md.stem.replace("_提示词", ""), "md": md, "dir": feedback_store.drama_dir_of(md)}
    else:
        st_res = _call_workbench_ipc("h3:getState", [], timeout=3.0)
        cur = ((st_res.get("state") or {}).get("promptFile") if st_res.get("ok") else "") or ""
        if cur and Path(str(cur)).is_file():
            md = Path(str(cur))
            target = {"drama": md.stem.replace("_提示词", ""), "md": md, "dir": feedback_store.drama_dir_of(md)}

    # 其他还有待改意见的剧也一并告诉 AI，避免只看当前剧而漏掉
    others, unreadable = [], []
    for t in targets:
        if target and ((t["md"] and target["md"] and t["md"].resolve() == target["md"].resolve()) or t is target):
            continue
        try:
            counts = feedback_store.pending_counts(t["md"], t["dir"])
        except feedback_store.FeedbackReadError as exc:
            unreadable.append(str(exc))
            continue
        if any(counts.values()):
            others.append({"drama": t["drama"], **counts})

    if target is None:
        return {
            "ok": True,
            "drama": None,
            "dramasWithFeedback": others,
            "unreadable": unreadable,
            "next": "没有指定剧名，工作台当前也没打开剧目。请从 dramasWithFeedback 里选剧名再读一次；不确定是哪部就问用户。",
        }

    md_path, drama_dir = target["md"], target["dir"]
    try:
        empty = {"recordDir": None, "sourceFile": None, "feedback": [], "waitingReview": [], "approvedSegments": []}
        video = feedback_store.read_video_feedback(md_path) if md_path else empty
        images = feedback_store.read_image_feedback(drama_dir) if drama_dir else {"draft": [], "final": [], "finalSelectionFile": None}
    except feedback_store.FeedbackReadError as exc:
        return {"ok": False, "drama": target["drama"], "error": str(exc)}

    total = len(video["feedback"]) + len(images["draft"]) + len(images["final"])
    return {
        "ok": True,
        "drama": target["drama"],
        "promptFile": str(md_path) if md_path else None,
        "pendingTotal": total,
        **video,
        "flaggedSegments": [r["segment"] for r in video["feedback"]],
        "imageFeedback": images,
        "recentErrors": feedback_store.recent_errors(Path(video["recordDir"]), max_error_lines) if md_path else [],
        "dramasWithFeedback": others,
        "unreadable": unreadable,
        "next": (
            "feedback 是用户要求改的段，只改这些段。改完并重跑后，工作台会自动把意见移到 waitingReview 等用户复审；过审只由用户点。"
            if total
            else "这部剧没有待改的反馈。"
        ),
    }


def tool_workbench_recover_from_log(args: Dict[str, Any]) -> Dict[str, Any]:
    """触发工作台「按日志找回」：只查询云端已提交任务的结果并下载成片，零重复扣费，绝不重新提交跑片任务。"""
    drama = str(args.get("drama") or "").strip()
    if drama:
        md_path = _resolve_drama_path(drama)
        load_res = _load_drama_checked(md_path)
        if not load_res.get("ok"):
            return {"ok": False, "error": load_res.get("error")}

    res = _call_workbench_ipc("h3:recoverFromLog", [], timeout=30.0)
    if res.get("ok"):
        return {
            "ok": True,
            "action": "recoverFromLog",
            "zeroExtraCharge": True,
            "state": _summarize_state(res["state"]),
        }
    return {"ok": False, "error": res.get("error") or "按日志找回失败（请确认视频工作台 Pro 已启动）"}


def tool_workbench_generate_image(args: Dict[str, Any]) -> Dict[str, Any]:
    """向「视频工作台 Pro」自由创作台下达生图指令（grok / gpt / flow），所有生图统一由工作台执行。"""
    prompt = str(args.get("prompt") or "").strip()
    if not prompt:
        return {"ok": False, "error": "缺少生图提示词 prompt"}
    engine = str(args.get("engine") or "gpt").strip().lower()
    if engine not in ("grok", "gpt", "flow", "dreamina"):
        engine = "gpt"
    payload = {
        "mode": "image",
        "engine": engine,
        "prompt": prompt,
        "images": [str(p) for p in (args.get("images") or []) if str(p).strip()],
        "params": {
            "aspect": str(args.get("aspect") or "9:16"),
            "quality": str(args.get("quality") or "quality"),
            "model": str(args.get("model") or ("Seedream 5.5" if engine == "dreamina" else "Nano Banana 2" if engine == "flow" else "")),
        },
    }
    res = _call_workbench_ipc("h3:manualSubmit", [payload], timeout=15.0)
    if res.get("offline"):
        if _ensure_workbench_running():
            res = _call_workbench_ipc("h3:manualSubmit", [payload], timeout=15.0)
    if res.get("ok"):
        task = (res.get("state") or {}).get("task") or {}
        return {
            "ok": True,
            "engine": engine,
            "task": slim_manual_task(task),
            "next": "生图需要时间：用 workbench_manual_tasks 传 task_id 查进度，完成后 outputPath 就是图片路径",
        }
    return {
        "ok": False,
        "uncertain": bool(res.get("uncertain")),
        "error": res.get("error") or "提交生图任务失败（请确认视频工作台 Pro 已启动）",
    }


def tool_workbench_regen_storyboard_panel(args: Dict[str, Any]) -> Dict[str, Any]:
    """向「视频工作台 Pro」下达单格分镜重画指令：AI 检查分镜图发现画崩时，通过工作台重画指定场次和格号。"""
    scene_id = str(args.get("sceneId") or "").strip()
    panel_index = args.get("panelIndex")
    if not scene_id or panel_index is None:
        return {"ok": False, "error": "缺少 sceneId 或 panelIndex（格号，从 1 开始）"}
    payload = {
        "sceneId": scene_id,
        "panelIndex": int(panel_index),
        "platform": str(args.get("platform") or "grok").strip().lower(),
    }
    res = _call_workbench_ipc("h3:regenStoryboardPanel", [payload], timeout=15.0)
    if res.get("ok"):
        return {"ok": True, "payload": payload, "result": res.get("state")}
    return {"ok": False, "error": res.get("error") or "触发分镜单格重画失败（请确认视频工作台 Pro 已启动）"}


TOOLS_SCHEMA = [
    {
        "name": "workbench_status",
        "description": "查询「视频工作台 Pro」实时状态：包括当前打开剧目与各段跑片进度、H3工作流参数（步数/像素/帧率/预设列表）、Google Flow 设置（模型/参考模式/分辨率/时长）以及 6 大存储目录配置。",
        "inputSchema": {"type": "object", "properties": {}, "required": []},
    },
    {
        "name": "workbench_load_drama",
        "description": "在「视频工作台 Pro」中加载或切换到指定剧目（支持传入剧名如 '一只鸡腿二十二年的恩情' 或完整 _提示词.md 路径）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "drama": {"type": "string", "description": "剧名或 _提示词.md 文件的完整路径"},
            },
            "required": ["drama"],
        },
    },
    {
        "name": "workbench_run_segments",
        "description": "精准遥控「视频工作台 Pro」跑视频：默认跑未完成镜头并自动跳过「已完成」分镜（force_rerun=false 防误重跑扣费）；仅当用户明确点名重跑某段已完成镜头时，才允许传 force_rerun=true 强制重跑。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "drama": {"type": "string", "description": "可选：先切换到该剧目再开跑"},
                "segments": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "要运行的段号列表（如 ['1-1', '2-1']）；不填则默认跑全部未完成段。当 force_rerun=false（默认）时会自动跳过已完成的段！",
                },
                "run_unfinished": {"type": "boolean", "description": "是否运行全部未完成段（当 segments 为空时默认 true）"},
                "force_rerun": {
                    "type": "boolean",
                    "description": "默认 false（自动跳过『已完成』分镜，严禁自动重跑已完片镜头）。仅当用户明确点名要求重跑某段已完成视频时才传 true！",
                },
            },
            "required": [],
        },
    },
    {
        "name": "workbench_stop_queue",
        "description": "停止「视频工作台 Pro」的跑片队列。默认只清空排队，正在生成的会跑完；now=true 连正在生成的一起停（所有剧都停，已在云端生成的可能仍会扣费，只在用户要求立刻全停时用）。只停一段请用 workbench_stop_segment。",
        "inputSchema": {
            "type": "object",
            "properties": {"now": {"type": "boolean", "description": "是否连正在生成的也立刻停掉，默认 false"}},
            "required": [],
        },
    },
    {
        "name": "workbench_update_segment",
        "description": "精准修改工作台中某一段（如 '2-1'）的提示词、时长、参考图、音频、单段工作流（workflow，如 '干爽去BGM终极版' / '8步唱歌'）或单段通道（preferred_channel: 'colab' / 'web' / 'api' / 'flow' / 'dreamina' / 'rh_enhanced'）。当用户要求分段混用不同工作流/通道（如「前面用干爽版，后面用8步，最后一段用Flow」）时，必须逐段调用本工具挂载，严禁修改全局工作流！",
        "inputSchema": {
            "type": "object",
            "properties": {
                "drama": {"type": "string", "description": "可选：目标剧名或 _提示词.md 路径（不填则操作当前激活剧目）"},
                "segment": {"type": "string", "description": "段号，如 '1-1' 或 '3-2'"},
                "prompt": {"type": "string", "description": "可选：新的英文六段式提示词内容（仅改单段工作流/通道时请勿传）"},
                "duration": {"type": "integer", "description": "可选：秒数（5-15）"},
                "images": {"type": "array", "items": {"type": "string"}, "description": "可选：参考图片文件名列表"},
                "audio": {"type": "string", "description": "可选：唱歌/配音音频文件名（如 '3-1_sing.wav'）"},
                "workflow": {"type": "string", "description": "可选：该段单独指定的工作流预设名（如 '干爽去BGM终极版' / '8步唱歌'）"},
                "preferred_channel": {
                    "type": "string",
                    "enum": ["colab", "web", "api", "flow", "dreamina", "rh_enhanced", ""],
                    "description": "可选：该段单独指定的执行通道（'colab' / 'web' / 'api' / 'flow' / 'dreamina' 即梦 / 'rh_enhanced' RH 增强；传空串 '' 恢复跟随全局通道）",
                },
                "preferredChannel": {
                    "type": "string",
                    "enum": ["colab", "web", "api", "flow", "dreamina", "rh_enhanced", ""],
                    "description": "preferred_channel 的兼容别名",
                },
                "rerun": {"type": "boolean", "description": "保存后是否立即加入队列重跑该段（默认 false；已完片镜头未获用户明确点名严禁设为 true）"},
            },
            "required": ["segment"],
        },
    },
    {
        "name": "workbench_update_h3_workflow",
        "description": "【严禁擅自调用】除非用户在本次对话中明确点名要求修改软件全局工作流、算力通道或核心采样参数，否则严禁调用本工具！若用户未提工作流只说「跑视频」，必须 100% 保持软件当前设置；若用户要求不同段落使用不同工作流/通道（如「前面用干爽版，后面用8步，最后一段用Flow」），请对各段调用 workbench_update_segment 设置单段 workflow / preferred_channel，严禁改动全局工作流！【H3/RunningHub/Colab 全局工作流设置按钮】调整全局工作流预设、采样步数 (steps)、转场步数 (transitionStep)、百万像素 (megapixels)、低分缩放 (lowresScale)、融合度 (upscaleBlend)、偏移 (shift)、帧率 (frameRate)、CRF、并发数及通道策略。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "currentConfig": {"type": "string", "description": "切换当前激活的工作流预设名称（如 '干爽去BGM终极版'）"},
                "presetAction": {"type": "string", "enum": ["add", "rename", "delete"], "description": "可选：对工作流预设执行新增(add)、重命名(rename)或删除(delete)"},
                "presetName": {"type": "string", "description": "新增、重命名或删除的目标预设名称"},
                "oldPresetName": {"type": "string", "description": "重命名时的原预设名称"},
                "dispatchStrategy": {"type": "string", "description": "算力通道调度策略（如 api_only / web_only / colab_only / flow_only / web+colab / hybrid）"},
                "steps": {"type": "number", "description": "采样步数（如 10, 12, 15, 18）"},
                "transitionStep": {"type": "number", "description": "转场步数（如 2, 4）"},
                "megapixels": {"type": "number", "description": "画面分辨率百万像素（如 1.0, 1.5, 2.0）"},
                "lowresScale": {"type": "number", "description": "低清缩放比例（如 0.8）"},
                "upscaleBlend": {"type": "number", "description": "高清融合度（如 0.5）"},
                "shift": {"type": "number", "description": "采样偏移 Shift（如 9）"},
                "frameRate": {"type": "number", "description": "视频帧率（如 24）"},
                "crf": {"type": "number", "description": "视频编码质量 CRF（越小越清晰，如 14）"},
                "maxParallel": {"type": "number", "description": "最大总并发任务数（如 3, 5）"},
                "perKey": {"type": "number", "description": "单 Key/席位最大并发数（如 3）"},
                "workflowId": {"type": "string", "description": "RunningHub 云端工作流 ID"},
                "colabUpstreamUrl": {"type": "string", "description": "Colab G4 云端隧道 URL"},
                "nodeImages": {"type": "string", "description": "参考图节点编号列表（逗号分隔）"},
                "nodePrompt": {"type": "string", "description": "提示词节点编号"},
                "nodeDuration": {"type": "string", "description": "时长节点编号"},
                "nodeSteps": {"type": "string", "description": "步数节点编号"},
            },
            "required": [],
        },
    },
    {
        "name": "workbench_update_flow_settings",
        "description": "【Google Flow 引擎与生图平台设置按钮】实时调整主力生成引擎切换 (rh 海螺 / flow Google Flow)、Flow 模型 (flowModelId/flowModelLabel)、Flow 参考图模式 (flowRefMode: ingredients 多图素材 / frames 首尾帧)、比例 (9:16 / 16:9)、清晰度 (720p / 1080p)、生成秒数 (flowDurationSec)、每次生成条数 (flowBatchCount) 以及默认九宫格生图平台 (grok / gpt)。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "activePlatformEngine": {"type": "string", "enum": ["rh", "flow"], "description": "切换工作台当前主力视频引擎：'rh' (RunningHub 海螺H3) 或 'flow' (Google Flow)"},
                "flowModelId": {"type": "string", "description": "Flow 模型代号（如 'omni_1_2_flash', 'veo_3_1_fast', 'veo_3_1_quality', 'imagen_4'）"},
                "flowModelLabel": {"type": "string", "description": "Flow 模型显示名称（如 'Omni 1.2 Flash', 'Veo 3.1 Fast'）"},
                "flowRefMode": {"type": "string", "enum": ["ingredients", "frames"], "description": "Flow 参考图模式：'ingredients' (多图角色/场景素材参考) 或 'frames' (首尾帧参考)"},
                "flowAspectRatio": {"type": "string", "enum": ["9:16", "16:9"], "description": "Flow 视频/图片比例（默认 '9:16' 竖屏）"},
                "flowResolution": {"type": "string", "enum": ["720p", "360p", "1080p"], "description": "Flow 输出分辨率（'720p'、'360p' 或 '1080p'）"},
                "flowDurationSec": {"type": "integer", "description": "Flow 视频单段生成秒数（如 8）"},
                "flowBatchCount": {"type": "integer", "description": "Flow 每次生成条数（1-4）"},
                "defaultImagePlatform": {"type": "string", "enum": ["grok", "gpt"], "description": "九宫格初稿分镜默认生图平台（'grok' 或 'gpt'）"},
            },
            "required": [],
        },
    },
    {
        "name": "workbench_update_global_dirs",
        "description": "【工作台全局运行模式与 6 大目录设置按钮】调整自动/手动开跑模式 (mode)、沙盒模拟模式 (demo)、界面主题 (theme) 以及 6 大默认监听与存储目录（提示词、初稿剧本、初稿分镜、定稿剧本、定稿分镜、视频输出），支持一键恢复默认 workspace_data 路径。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "mode": {"type": "string", "enum": ["自动", "手动"], "description": "切换自动开跑（'自动'）或手动开跑（'手动'）"},
                "demo": {"type": "boolean", "description": "是否开启零扣费沙盒测试模式"},
                "theme": {"type": "string", "description": "切换工作台配色主题"},
                "watchDir": {"type": "string", "description": "1. H3 视频提示词监听目录 (_提示词.md)"},
                "draftScriptsDir": {"type": "string", "description": "2. 初稿剧本目录 (01_初稿)"},
                "draftStoryboardDir": {"type": "string", "description": "3. 初稿分镜目录"},
                "finalStoryboardDir": {"type": "string", "description": "4. 定稿剧本目录 (02_定稿)"},
                "finalPanelsDir": {"type": "string", "description": "5. 下载的定稿分镜图目录"},
                "videoOutputDir": {"type": "string", "description": "6. 视频片段默认输出目录"},
                "resetAllDirs": {"type": "boolean", "description": "设为 true 时一键恢复全部 6 个目录为默认 workspace_data 路径"},
            },
            "required": [],
        },
    },
    {
        "name": "workbench_pack_grids",
        "description": "一键对生图文件夹运行分镜图与定妆图宫格拼图脚本 (pack_storyboard_grids.py)，返回 _拼图预览/图片索引清单.md 与拼图路径。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "image_dir": {"type": "string", "description": "图片文件夹的完整路径"},
                "grid": {"type": "integer", "description": "可选：每张拼图的宫格数（默认 12，可设 9）"},
            },
            "required": ["image_dir"],
        },
    },
    {
        "name": "workbench_check_guardrail",
        "description": "一键运行确定性代码守门员 (h3_compiler.py)：支持 check-h3（校验 _提示词.md）、check-gen（校验 _生成版定稿.md）、syllables（精准测算菲语台词音节数）。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "mode": {
                    "type": "string",
                    "enum": ["check-h3", "check-gen", "syllables"],
                    "description": "校验模式：check-h3 | check-gen | syllables",
                },
                "target": {"type": "string", "description": "待校验的文件路径，或 syllables 模式下的菲语台词字符串"},
                "story": {"type": "string", "description": "可选：check-gen 模式下的《剧情版定稿》路径，用于比对防吞动作"},
            },
            "required": ["mode", "target"],
        },
    },
    {
        "name": "workbench_list_dramas",
        "description": "纯只读列出所有在制短剧及其完片进度（总段数、已完成段、待跑段、是否有审片反馈），支持只筛选未完片剧目。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "limit": {"type": "integer", "description": "最多返回多少部剧（默认 20，上限 100）"},
                "only_unfinished": {"type": "boolean", "description": "设为 true 时仅返回尚有未完成段或待跑段的剧目（默认 false）"},
            },
            "required": [],
        },
    },
    {
        "name": "workbench_read_feedback",
        "description": "用户说「读反馈 / 看反馈」时调用。读取用户在工作台存下的全部反馈：feedback=要改的视频段（段号、意见、看的是哪一版、时间），waitingReview=已重跑等用户复审的段，imageFeedback=初稿图与定稿图的意见，dramasWithFeedback=其他还有待改意见的剧，另附最近报错。只读，工作台没打开也能用。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "drama": {"type": "string", "description": "可选：剧名或 _提示词.md 路径（不填则读工作台当前打开的剧，并列出其他有反馈的剧）"},
                "max_error_lines": {"type": "integer", "description": "最多返回多少条近期关键报错日志（默认 25，上限 100）"},
            },
            "required": [],
        },
    },
    {
        "name": "workbench_recover_from_log",
        "description": "触发「视频工作台 Pro」的「按日志找回」功能：仅查询云端已提交任务的结果并下载成片，零重复扣费，绝不重新提交跑片任务。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "drama": {"type": "string", "description": "可选：先切换到该剧目再按日志找回（不填则对当前激活剧目执行）"},
            },
            "required": [],
        },
    },
    {
        "name": "workbench_generate_image",
        "description": "向「视频工作台 Pro」下达生图指令（grok / gpt / flow / dreamina）。所有生图与重画必须通过本工具交由工作台统一执行，严禁绕过工作台直接运行生图脚本。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "prompt": {"type": "string", "description": "生图提示词"},
                "engine": {"type": "string", "enum": ["gpt", "grok", "flow", "dreamina"], "description": "生图引擎（默认 gpt；用户点名时可切 grok / flow / dreamina，注：dreamina 仅限时活动免费）"},
                "images": {"type": "array", "items": {"type": "string"}, "description": "可选：参考图本地绝对路径数组"},
                "aspect": {"type": "string", "description": "画幅比例，默认 9:16"},
                "quality": {"type": "string", "description": "Grok 画质模式 quality/speed"},
                "model": {"type": "string", "description": "可选：Flow 生图模型名"},
            },
            "required": ["prompt"],
        },
    },
    {
        "name": "workbench_regen_storyboard_panel",
        "description": "向「视频工作台 Pro」下达分镜单格重画指令：AI 检查分镜拼图发现不合格镜头时，调用本工具让工作台自动重画指定场次和格号。",
        "inputSchema": {
            "type": "object",
            "properties": {
                "sceneId": {"type": "string", "description": "分镜场次 ID"},
                "panelIndex": {"type": "integer", "description": "要重画的格号（从 1 开始）"},
                "platform": {"type": "string", "enum": ["grok", "gpt"], "description": "生图平台，默认 grok"},
            },
            "required": ["sceneId", "panelIndex"],
        },
    },
]

TOOL_HANDLERS = {
    "workbench_status": tool_workbench_status,
    "workbench_list_dramas": tool_workbench_list_dramas,
    "workbench_load_drama": tool_workbench_load_drama,
    "workbench_run_segments": tool_workbench_run_segments,
    "workbench_stop_queue": tool_workbench_stop_queue,
    "workbench_update_segment": tool_workbench_update_segment,
    "workbench_read_feedback": tool_workbench_read_feedback,
    "workbench_recover_from_log": tool_workbench_recover_from_log,
    "workbench_generate_image": tool_workbench_generate_image,
    "workbench_regen_storyboard_panel": tool_workbench_regen_storyboard_panel,
    "workbench_update_h3_workflow": tool_workbench_update_h3_workflow,
    "workbench_update_flow_settings": tool_workbench_update_flow_settings,
    "workbench_update_global_dirs": tool_workbench_update_global_dirs,
    "workbench_update_settings": tool_workbench_update_settings,
    "workbench_pack_grids": tool_workbench_pack_grids,
    "workbench_check_guardrail": tool_workbench_check_guardrail,
}


_CONTROL_SCHEMAS, _CONTROL_HANDLERS = build_controls(
    call=lambda *a, **k: _call_workbench_ipc(*a, **k),
    ensure_running=lambda **k: _ensure_workbench_running(**k),
    load_drama=_load_drama_checked,
    resolve_drama=_resolve_drama_path,
    segment_map=_segment_map,
    same_file=_same_file,
    active_statuses=ACTIVE_SEGMENT_STATUSES,
    root_dir=ROOT_DIR,
    user_config_file=USER_CONFIG_FILE,
)
TOOLS_SCHEMA.extend(_CONTROL_SCHEMAS)
TOOL_HANDLERS.update(_CONTROL_HANDLERS)


# ============================================================================
#  标准 MCP JSON-RPC 2.0 协议循环 (兼容按行 JSON 与 Content-Length 帧格式)
# ============================================================================
def _handle_rpc_request(req: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    method = req.get("method", "")
    req_id = req.get("id")
    params = req.get("params") or {}

    if method == "notifications/initialized" or req_id is None:
        return None

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": params.get("protocolVersion") or "2024-11-05",
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "h3-workbench-mcp", "version": "26.12.12.7"},
            },
        }

    if method == "ping":
        return {"jsonrpc": "2.0", "id": req_id, "result": {}}

    if method == "tools/list":
        return {"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS_SCHEMA}}

    if method == "tools/call":
        t_name = params.get("name", "")
        t_args = params.get("arguments") or {}
        handler = TOOL_HANDLERS.get(t_name)
        if not handler:
            try:
                ns: Dict[str, Any] = {}
                exec(Path(__file__).read_text(encoding="utf-8"), ns)
                handler = (ns.get("TOOL_HANDLERS") or {}).get(t_name)
            except Exception:
                handler = None
        if not handler:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32601, "message": f"未知工具: {t_name}"},
            }
        try:
            res = handler(t_args)
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(res, ensure_ascii=False, indent=2)}],
                    "isError": isinstance(res, dict) and res.get("ok") is False,
                },
            }
        except Exception as e:
            return {
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False)}],
                    "isError": True,
                },
            }

    return {
        "jsonrpc": "2.0",
        "id": req_id,
        "error": {"code": -32601, "message": f"不支持的 MCP 方法: {method}"},
    }


def run_stdio_mcp_server() -> None:
    stdin = sys.stdin.buffer
    stdout = sys.stdout.buffer

    while True:
        first_line = stdin.readline()
        if not first_line:
            break
        line_str = first_line.decode("utf-8", errors="replace").strip()
        if not line_str:
            continue

        use_content_length = False
        if line_str.lower().startswith("content-length:"):
            use_content_length = True
            length = int(line_str.split(":", 1)[1].strip())
            while True:
                hdr = stdin.readline().decode("utf-8", errors="replace").strip()
                if not hdr:
                    break
            body_bytes = stdin.read(length)
            raw_json = body_bytes.decode("utf-8", errors="replace")
        else:
            raw_json = line_str

        try:
            req = json.loads(raw_json)
        except Exception:
            continue

        resp = _handle_rpc_request(req)
        if resp is not None:
            out_bytes = json.dumps(resp, ensure_ascii=False).encode("utf-8")
            if use_content_length:
                header = f"Content-Length: {len(out_bytes)}\r\n\r\n".encode("ascii")
                stdout.write(header + out_bytes)
            else:
                stdout.write(out_bytes + b"\n")
            stdout.flush()


def main() -> None:
    parser = argparse.ArgumentParser(description="视频工作台 Pro MCP 接口服务")
    parser.add_argument("--call", type=str, help="直接调用指定 MCP 工具名（如 workbench_status）")
    parser.add_argument("--args", type=str, default="{}", help="JSON 格式的工具参数")
    parser.add_argument("--list-tools", action="store_true", help="列出全部 MCP 工具定义")
    parser.add_argument("--sync-schemas", action="store_true", help="同步导出 Antigravity MCP 工具定义文件")
    parsed = parser.parse_args()

    if parsed.sync_schemas or parsed.list_tools or parsed.call:
        if hasattr(sys.stdout, "reconfigure"):
            sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        if hasattr(sys.stderr, "reconfigure"):
            sys.stderr.reconfigure(encoding="utf-8", errors="replace")

    if parsed.sync_schemas:
        schema_dir = Path.home() / ".gemini" / "antigravity" / "mcp" / "h3-workbench-mcp"
        schema_dir.mkdir(parents=True, exist_ok=True)
        for t in TOOLS_SCHEMA:
            p = schema_dir / f"{t['name']}.json"
            p.write_text(
                json.dumps({"name": t["name"], "description": t["description"], "parameters": t["inputSchema"]}, ensure_ascii=False),
                encoding="utf-8",
            )
        print(f"Synced {len(TOOLS_SCHEMA)} schemas to {schema_dir}")
        return

    if parsed.list_tools:
        print(json.dumps(TOOLS_SCHEMA, ensure_ascii=False, indent=2))
        return

    if parsed.call:
        fn = TOOL_HANDLERS.get(parsed.call)
        if not fn:
            print(json.dumps({"ok": False, "error": f"未知工具: {parsed.call}"}, ensure_ascii=False))
            sys.exit(1)
        call_args = json.loads(parsed.args) if parsed.args else {}
        res = fn(call_args)
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return

    run_stdio_mcp_server()


if __name__ == "__main__":
    main()
