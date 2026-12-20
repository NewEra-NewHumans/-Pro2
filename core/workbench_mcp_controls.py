# -*- coding: utf-8 -*-
"""视频工作台 MCP 的扩展控制：自由创作、单段控制、剧目文件、素材、账号池、统计、自检、自动关机。

只负责「校验参数 → 转给工作台 → 如实汇报」，不含任何跑片、调度、计费逻辑（那些只在工作台里有一份）。
由 workbench_mcp_server.py 调用 build_controls() 挂载。

故意不开放（只能用户在工作台界面里自己操作）：密钥增删与导出、登录与验证码、代理、账号删除、
计费价格、标记过审、重启软件。
"""
from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

VIDEO_ENGINES = ("flow", "dreamina", "colab", "rh_api", "rh_web", "rh_enhanced")
IMAGE_ENGINES = ("gpt", "grok", "flow", "dreamina")
MANUAL_STATUSES = ("排队中", "等待前置图", "生成中", "已完成", "失败", "已取消", "已中断")
MANUAL_OPEN_STATUSES = ("排队中", "等待前置图", "生成中")
IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".webp")
AUDIO_EXTS = (".wav", ".mp3", ".m4a", ".aac", ".ogg", ".flac")
PROJECT_DIRS = ("01_剧本", "02_图片与分镜", "03_视频提示词", "04_生成成片")
# 文件种类 → 放进哪个子文件夹、叫什么名字（与 AGENTS.md 第 5 节一致）
DRAMA_FILES = {
    "剧情版初稿": ("01_剧本", "{name}_剧情版初稿.md"),
    "图片提示词": ("01_剧本", "{name}_图片提示词.md"),
    "生成版定稿": ("01_剧本", "{name}_生成版定稿.md"),
    "视频提示词": ("03_视频提示词", "{name}_提示词.md"),
}
# 即梦设置里只开放画面参数；「图片必须零扣费」等防扣费开关不给 AI 改
DREAMINA_KEYS = (
    "model",
    "aspectRatio",
    "durationSec",
    "resolution",
    "refMode",
    "unlimitedMode",
    "generateAudio",
    "imageModel",
    "imageAspectRatio",
    "imageResolution",
    "imageCount",
)
EMAIL_RE = re.compile(r"([A-Za-z0-9._%+\-])[A-Za-z0-9._%+\-]*@([A-Za-z0-9.\-]+\.[A-Za-z]{2,})")


def _mask(text: Any) -> str:
    """账号名里常带邮箱，给 AI 看之前打码"""
    return EMAIL_RE.sub(r"\1***@\2", str(text or ""))


def _fail(res: Dict[str, Any], fallback: str = "工作台没有执行成功") -> Dict[str, Any]:
    out = {"ok": False, "error": res.get("error") or fallback}
    for key in ("uncertain", "needsRestart"):
        if res.get(key):
            out[key] = True
    return out


def _int(val: Any, default: int, low: int, high: int) -> int:
    try:
        return max(low, min(high, int(val)))
    except (TypeError, ValueError):
        return default


def _check_files(paths: List[str], exts: Tuple[str, ...], label: str) -> Optional[str]:
    for p in paths:
        fp = Path(p)
        if not fp.is_absolute():
            return f"{label}要传完整路径：{p}"
        if not fp.is_file():
            return f"找不到{label}：{p}"
        if fp.suffix.lower() not in exts:
            return f"{label}格式不支持：{fp.name}"
    return None


def slim_manual_task(task: Dict[str, Any]) -> Dict[str, Any]:
    params = task.get("params") or {}
    prompt = str(task.get("prompt") or "")
    out = {
        "taskId": task.get("id"),
        "engine": task.get("engine"),
        "mode": task.get("mode"),
        "status": task.get("status"),
        "progress": task.get("progressNum"),
        "stage": _mask(task.get("stageLabel"))[-120:],
        "outputPath": task.get("outputPath") or None,
        "error": _mask(task.get("error"))[-400:] or None,
        "prompt": prompt[:120] + ("…" if len(prompt) > 120 else ""),
        "duration": params.get("duration") if task.get("mode") == "video" else None,
        "savedTo": params.get("saveToPath") or None,
        "spend": task.get("spend"),
        "createdAt": time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(float(task.get("createdAt") or 0) / 1000))
        if task.get("createdAt")
        else None,
    }
    return {k: v for k, v in out.items() if v is not None}


def build_controls(
    *,
    call: Callable[..., Dict[str, Any]],
    ensure_running: Callable[..., bool],
    load_drama: Callable[..., Dict[str, Any]],
    resolve_drama: Callable[[str], str],
    segment_map: Callable[[Dict[str, Any]], Dict[str, Dict[str, Any]]],
    same_file: Callable[[Any, Any], bool],
    active_statuses: Tuple[str, ...],
    root_dir: Path,
    user_config_file: Path,
) -> Tuple[List[Dict[str, Any]], Dict[str, Callable[[Dict[str, Any]], Dict[str, Any]]]]:
    """返回 (工具定义列表, 工具名→处理函数)"""

    schemas: List[Dict[str, Any]] = []
    handlers: Dict[str, Callable[[Dict[str, Any]], Dict[str, Any]]] = {}

    def tool(name: str, description: str, props: Optional[Dict[str, Any]] = None, required: Optional[List[str]] = None):
        def deco(fn):
            schemas.append(
                {
                    "name": name,
                    "description": description,
                    "inputSchema": {"type": "object", "properties": props or {}, "required": required or []},
                }
            )
            handlers[name] = fn
            return fn

        return deco

    def projects_root() -> Path:
        try:
            cfg = json.loads(user_config_file.read_text(encoding="utf-8"))
            raw = str((cfg.get("paths") or {}).get("projects_root_dir") or "").strip()
            if raw and Path(raw).is_dir():
                return Path(raw)
        except (OSError, ValueError, AttributeError):
            pass
        return root_dir / "短剧项目"

    def current_state(drama: str) -> Dict[str, Any]:
        """读当前状态。指定了剧名但界面上不是这部时报错，不偷偷切换用户正在看的剧。"""
        res = call("h3:getState", [])
        if not res.get("ok") or not isinstance(res.get("state"), dict):
            return _fail(res, "读不到工作台状态")
        if drama:
            want = resolve_drama(drama)
            if not same_file(res["state"].get("promptFile"), want):
                return {
                    "ok": False,
                    "error": f"工作台当前打开的是《{res['state'].get('projectTitle')}》，不是《{drama}》。请先用 workbench_load_drama 切过去",
                }
        return {"ok": True, "state": res["state"]}

    def submit_manual(channel: str, payload: Dict[str, Any], timeout: float = 15.0) -> Dict[str, Any]:
        res = call(channel, [payload], timeout=timeout)
        if res.get("offline") and not res.get("needsRestart") and ensure_running():
            res = call(channel, [payload], timeout=timeout)
        return res

    # ------------------------------------------------------------------ 自由创作
    @tool(
        "workbench_generate_video",
        "在工作台「自由创作」里提交一条单独的视频（不属于任何剧的分镜段）。会消耗账号额度：只在用户要求生成这条视频时调用，每次调用只提交一条。剧里的分镜段请用 workbench_run_segments。提交后用 workbench_manual_tasks 查进度和成片路径。",
        {
            "engine": {
                "type": "string",
                "enum": list(VIDEO_ENGINES),
                "description": "用哪个通道：flow(Google Flow) / dreamina(即梦) / colab / rh_api(RunningHub 密钥) / rh_web(RunningHub 网页号) / rh_enhanced(RunningHub 增强)。用户没说时先问用户",
            },
            "prompt": {"type": "string", "description": "视频提示词"},
            "images": {"type": "array", "items": {"type": "string"}, "description": "可选：参考图完整路径，按顺序"},
            "audio": {"type": "string", "description": "可选：音频完整路径（flow 不支持）"},
            "duration": {"type": "integer", "description": "秒数，默认 8。超出通道上限时工作台会压到上限，实际秒数见返回值"},
            "aspect": {"type": "string", "enum": ["9:16", "16:9", "1:1"], "description": "画幅，默认 9:16"},
            "resolution": {"type": "string", "description": "可选：清晰度，如 720p / 1080p"},
            "model": {"type": "string", "description": "可选：模型名（flow / dreamina 用），如 'Omni 1.2 Flash'"},
            "ref_mode": {
                "type": "string",
                "enum": ["ingredients", "frames", "auto", "omni_ref", "first_frame", "first_last_frame", "text2video"],
                "description": "可选：参考图用法。flow 用 ingredients / frames；dreamina 用 auto / omni_ref / first_frame / first_last_frame / text2video",
            },
            "workflow": {"type": "string", "description": "可选：工作流预设名（colab / rh_api / rh_web 用）"},
            "generate_audio": {"type": "boolean", "description": "可选：即梦是否同时生成声音"},
        },
        ["engine", "prompt"],
    )
    def generate_video(args: Dict[str, Any]) -> Dict[str, Any]:
        engine = str(args.get("engine") or "").strip().lower()
        prompt = str(args.get("prompt") or "").strip()
        if engine not in VIDEO_ENGINES:
            return {"ok": False, "error": f"engine 必须是 {' / '.join(VIDEO_ENGINES)} 之一"}
        if not prompt:
            return {"ok": False, "error": "缺少视频提示词 prompt"}
        images = [str(p).strip() for p in (args.get("images") or []) if str(p).strip()]
        audio = str(args.get("audio") or "").strip()
        bad = _check_files(images, IMAGE_EXTS, "参考图") or (_check_files([audio], AUDIO_EXTS, "音频") if audio else None)
        if bad:
            return {"ok": False, "error": f"{bad}。没有提交，没有扣费"}
        if audio and engine == "flow":
            return {"ok": False, "error": "Google Flow 不支持上传音频。没有提交，没有扣费"}
        params: Dict[str, Any] = {
            "duration": _int(args.get("duration"), 8, 1, 30),
            "aspect": str(args.get("aspect") or "9:16"),
        }
        for src, dst in (("resolution", "resolution"), ("model", "model"), ("ref_mode", "refMode"), ("generate_audio", "generateAudio")):
            if args.get(src) not in (None, ""):
                params[dst] = args[src]
        if engine == "rh_enhanced" and params.get("refMode") in ("first_frame", "first_last_frame"):
            params["creationMode"] = params["refMode"]
        workflow = str(args.get("workflow") or "").strip()
        if workflow:
            st = call("h3:manualGetState", [])
            if not st.get("ok"):
                return _fail(st)
            names = [str(w.get("name")) for w in (st["state"].get("workflows") or [])]
            if workflow not in names:
                return {"ok": False, "error": f"没有叫「{workflow}」的工作流。现有：{'、'.join(names)}。没有提交，没有扣费"}
            params["workflowName"] = workflow
        payload = {"mode": "video", "engine": engine, "prompt": prompt, "images": images, "audioPath": audio, "params": params}
        res = submit_manual("h3:manualSubmit", payload)
        if not res.get("ok"):
            return _fail(res, "提交失败")
        task = (res.get("state") or {}).get("task") or {}
        return {"ok": True, "task": slim_manual_task(task), "next": "用 workbench_manual_tasks 传 task_id 查进度"}

    @tool(
        "workbench_manual_tasks",
        "查询「自由创作」里的生图、生视频任务：进度、报错、花费、成品文件路径。workbench_generate_image / workbench_generate_video 提交后用这个查结果。只读。",
        {
            "task_id": {"type": "string", "description": "可选：只查这一条"},
            "status": {"type": "string", "enum": list(MANUAL_STATUSES), "description": "可选：按状态筛选"},
            "mode": {"type": "string", "enum": ["image", "video"], "description": "可选：只看图片或视频"},
            "date": {"type": "string", "description": "可选：查某一天已完成的作品，格式 2026-12-12"},
            "limit": {"type": "integer", "description": "最多返回几条，默认 20，上限 80"},
        },
    )
    def manual_tasks(args: Dict[str, Any]) -> Dict[str, Any]:
        task_id = str(args.get("task_id") or "").strip()
        date = str(args.get("date") or "").strip()
        extra: Dict[str, Any] = {}
        if date:
            if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date):
                return {"ok": False, "error": "date 格式应为 2026-12-12"}
            res = call("h3:manualGetHistoryByDate", [date], timeout=15.0)
            if not res.get("ok"):
                return _fail(res)
            rows = res.get("state") or []
        else:
            res = call("h3:manualGetState", [])
            if not res.get("ok"):
                return _fail(res)
            rows = res["state"].get("tasks") or []
            extra = {"idleAccounts": res["state"].get("accountStatus"), "outputRoot": res["state"].get("outputRoot")}
        if task_id:
            hit = [t for t in rows if t.get("id") == task_id]
            if not hit:
                return {"ok": False, "error": f"最近的任务里没有 {task_id}。较早的任务可以传 date 按日期查"}
            return {"ok": True, "task": slim_manual_task(hit[0])}
        for key in ("status", "mode"):
            if args.get(key):
                rows = [t for t in rows if t.get(key) == args[key]]
        limit = _int(args.get("limit"), 20, 1, 80)
        return {"ok": True, "total": len(rows), "tasks": [slim_manual_task(t) for t in rows[:limit]], **extra}

    @tool(
        "workbench_cancel_manual",
        "取消「自由创作」里还没完成的任务。传 task_id 取消一条；all=true 取消全部（包括用户自己提交的，只在用户明确说全部取消时用）。已经在云端跑的任务可能仍会扣费。RH-Enhanced 云端停不掉时任务会保持「生成中」，等成片出来自动收下；再取消一次才是彻底放弃，不要自动重复取消。",
        {
            "task_id": {"type": "string", "description": "要取消的任务编号"},
            "all": {"type": "boolean", "description": "取消全部未完成任务"},
        },
    )
    def cancel_manual(args: Dict[str, Any]) -> Dict[str, Any]:
        task_id = str(args.get("task_id") or "").strip()
        if task_id and args.get("all"):
            return {"ok": False, "error": "task_id 和 all 只能传一个"}
        if args.get("all") is True:
            res = call("h3:manualCancelAll", [])
            if not res.get("ok"):
                return _fail(res)
            return {"ok": True, "cancelled": (res.get("state") or {}).get("cancelled", 0)}
        if not task_id:
            return {"ok": False, "error": "请传 task_id，或用 all=true 取消全部"}
        before = manual_tasks({"task_id": task_id})
        if not before.get("ok"):
            return before
        if before["task"].get("status") not in MANUAL_OPEN_STATUSES:
            return {"ok": False, "error": f"这条任务已经是「{before['task'].get('status')}」，不用取消"}
        res = call("h3:manualCancel", [task_id])
        if not res.get("ok"):
            return _fail(res)
        return manual_tasks({"task_id": task_id})

    @tool(
        "workbench_image_prompt_batch",
        "读取一份 *_图片提示词.md 并批量生图，成品自动放进该剧的「初稿分镜」文件夹。先用 action=preview 看识别到哪些图（不生成、不扣费），确认后再 action=submit。同名图片已存在时默认拒绝，避免覆盖。",
        {
            "action": {"type": "string", "enum": ["preview", "submit"], "description": "preview 只看清单；submit 正式提交"},
            "drama": {"type": "string", "description": "剧名（自动找该剧的图片提示词文件），与 file 二选一"},
            "file": {"type": "string", "description": "图片提示词文件完整路径，与 drama 二选一"},
            "indices": {"type": "array", "items": {"type": "integer"}, "description": "可选：只生成这些序号（见 preview 的 index），不传则全部"},
            "engine": {"type": "string", "enum": list(IMAGE_ENGINES), "description": "生图通道，默认 gpt"},
            "chain_ref": {"type": "boolean", "description": "九宫格是否用前一张当参考图锁脸，默认 true"},
            "output_dir": {"type": "string", "description": "可选：成品存放文件夹完整路径"},
            "overwrite": {"type": "boolean", "description": "同名图片已存在时是否覆盖，默认 false；用户同意重画时才传 true"},
        },
        ["action"],
    )
    def image_prompt_batch(args: Dict[str, Any]) -> Dict[str, Any]:
        action = str(args.get("action") or "").strip()
        if action not in ("preview", "submit"):
            return {"ok": False, "error": "action 必须是 preview 或 submit"}
        raw_file, drama = str(args.get("file") or "").strip(), str(args.get("drama") or "").strip()
        if bool(raw_file) == bool(drama):
            return {"ok": False, "error": "file 和 drama 请传其中一个"}
        path = Path(raw_file) if raw_file else projects_root() / drama / "01_剧本" / f"{drama}_图片提示词.md"
        if drama and not path.is_file():
            found = sorted(path.parent.glob("*_图片提示词.md")) if path.parent.is_dir() else []
            if len(found) > 1:
                return {"ok": False, "error": f"《{drama}》有多份图片提示词，请用 file 指定：{'、'.join(p.name for p in found)}"}
            path = found[0] if found else path
        if not path.is_absolute() or not path.is_file():
            return {"ok": False, "error": f"找不到图片提示词文件：{path}"}
        engine = str(args.get("engine") or "gpt").strip().lower()
        if engine not in IMAGE_ENGINES:
            return {"ok": False, "error": f"engine 必须是 {' / '.join(IMAGE_ENGINES)} 之一"}
        out_dir = str(args.get("output_dir") or "").strip()
        if out_dir and not Path(out_dir).is_absolute():
            return {"ok": False, "error": "output_dir 要传完整路径"}

        parsed = call("h3:manualParsePromptFile", [str(path)], timeout=15.0)
        if parsed.get("offline") and not parsed.get("needsRestart") and ensure_running():
            parsed = call("h3:manualParsePromptFile", [str(path)], timeout=15.0)
        if not parsed.get("ok"):
            return _fail(parsed, "解析图片提示词文件失败")
        info = parsed["state"]
        items = info.get("items") or []
        if not items:
            return {"ok": False, "error": "这份文件里没有识别到可生成的图片"}
        target_dir = out_dir or str(info.get("suggestedOutputDir") or "")
        try:
            wanted = {int(n) for n in (args.get("indices") or [])}
        except (TypeError, ValueError):
            return {"ok": False, "error": "indices 必须是数字列表"}
        unknown = sorted(wanted - {int(it["index"]) for it in items})
        if unknown:
            return {"ok": False, "error": f"没有这些序号：{unknown}。共识别到 {len(items)} 张"}
        chosen = [it for it in items if not wanted or int(it["index"]) in wanted]
        rows = []
        for it in chosen:
            fname = str(it.get("suggestedFilename") or "")
            exists = bool(fname and target_dir and (Path(target_dir) / fname).exists())
            rows.append({"index": it["index"], "title": it.get("title"), "aspect": it.get("aspect"), "file": fname, "exists": exists})
        if action == "preview":
            return {"ok": True, "file": str(path), "outputDir": target_dir, "count": len(rows), "items": rows}

        clash = [r["file"] for r in rows if r["exists"]]
        if clash and args.get("overwrite") is not True:
            return {
                "ok": False,
                "error": f"这些图片已经存在：{'、'.join(clash)}。没有提交。只画缺的请传 indices，用户同意重画再传 overwrite=true",
            }
        payload: Dict[str, Any] = {
            "filePath": str(path),
            "engine": engine,
            "chainRef": args.get("chain_ref") is not False,
            "outputDir": target_dir,
            "selectedIndices": [int(it["index"]) for it in chosen],
        }
        res = submit_manual("h3:manualSubmitPromptFileBatch", payload, timeout=20.0)
        if not res.get("ok"):
            return _fail(res, "批量提交失败")
        st = res.get("state") or {}
        return {
            "ok": True,
            "submitted": st.get("count"),
            "outputDir": st.get("outputDir"),
            "taskIds": [t.get("id") for t in (st.get("tasks") or [])],
            "next": "用 workbench_manual_tasks 查进度",
        }

    # ------------------------------------------------------------------ 批量视频：单段
    @tool(
        "workbench_get_segment",
        "查看当前剧某一段的完整信息：状态、提示词、参考图、时长、单段工作流与通道、报错、花费、每个版本的成片路径、用户的审片备注。只读。",
        {
            "segment": {"type": "string", "description": "段号，如 '2-1'"},
            "drama": {"type": "string", "description": "可选：核对剧名；工作台打开的不是这部剧时会报错，不会自动切换"},
        },
        ["segment"],
    )
    def get_segment(args: Dict[str, Any]) -> Dict[str, Any]:
        name = str(args.get("segment") or "").strip()
        cur = current_state(str(args.get("drama") or "").strip())
        if not cur["ok"]:
            return cur
        st = cur["state"]
        seg = segment_map(st).get(name)
        if not seg:
            return {"ok": False, "error": f"当前剧《{st.get('projectTitle')}》里没有段 {name or '(空)'}"}
        keys = (
            "name", "status", "stageLabel", "progressNum", "elapsedSec", "duration", "images", "audio", "workflow",
            "preferredChannel", "channel", "consumeCoins", "taskCostTime", "note", "approved", "warnings", "prompt",
        )
        info = {k: seg[k] for k in keys if seg.get(k) not in (None, "", [])}
        info["account"] = _mask(seg.get("account")) or None
        info["error"] = seg.get("error") or seg.get("errorMsg") or None
        info["versions"] = [
            {k: v[k] for k in ("n", "file", "path", "size", "mtime") if k in v} for v in (seg.get("versions") or []) if isinstance(v, dict)
        ]
        guard = ((st.get("guard") or {}).get("bySeg") or {}).get(name)
        if guard:
            info["guard"] = guard
        return {"ok": True, "projectTitle": st.get("projectTitle"), "imageDir": st.get("imageDir"), "segment": info}

    @tool(
        "workbench_stop_segment",
        "只停止当前剧的某一段（排队中或生成中），其它段照常跑。已经在云端生成的可能仍会扣费。只在用户要求停这一段时用。",
        {
            "segment": {"type": "string", "description": "段号，如 '2-1'"},
            "drama": {"type": "string", "description": "可选：核对剧名，避免停错剧"},
        },
        ["segment"],
    )
    def stop_segment(args: Dict[str, Any]) -> Dict[str, Any]:
        name = str(args.get("segment") or "").strip()
        cur = current_state(str(args.get("drama") or "").strip())
        if not cur["ok"]:
            return cur
        seg = segment_map(cur["state"]).get(name)
        if not seg:
            return {"ok": False, "error": f"当前剧《{cur['state'].get('projectTitle')}》里没有段 {name or '(空)'}"}
        if seg.get("status") not in active_statuses:
            return {"ok": False, "error": f"段 {name} 没有在跑（当前状态：{seg.get('status')}）"}
        res = call("h3:stopSegment", [name])
        if not res.get("ok"):
            return _fail(res)
        after = segment_map(res["state"]).get(name, {}).get("status")
        if after in active_statuses:
            return {"ok": False, "error": f"段 {name} 没有停下来（当前状态：{after}）"}
        return {"ok": True, "segment": name, "status": after}

    @tool(
        "workbench_clear_segment_channels",
        "清除当前剧所有分镜段单独指定的通道，让它们都跟随全局通道设置。会改写提示词文件里的「通道」行，只在用户要求时用。",
        {"drama": {"type": "string", "description": "可选：核对剧名，避免改错剧"}},
    )
    def clear_segment_channels(args: Dict[str, Any]) -> Dict[str, Any]:
        cur = current_state(str(args.get("drama") or "").strip())
        if not cur["ok"]:
            return cur
        res = call("h3:clearSegmentChannels", [])
        if not res.get("ok"):
            return _fail(res)
        return {"ok": True, "projectTitle": cur["state"].get("projectTitle"), "cleared": (res.get("state") or {}).get("cleared", 0)}

    # ------------------------------------------------------------------ 剧目文件
    def clean_drama_name(raw: Any) -> Tuple[str, Optional[str]]:
        name = str(raw or "").strip().strip("《》").strip()
        if not name:
            return "", "缺少剧名"
        if re.search(r'[\\/:*?"<>|\x00-\x1f]', name) or name.startswith((".", "_")) or name.endswith(".") or len(name) > 60:
            return "", "剧名不能含 \\ / : * ? \" < > | ，不能以 . 或 _ 开头，最长 60 字"
        return name, None

    @tool(
        "workbench_create_drama",
        "新建一部剧的标准文件夹（01_剧本、02_图片与分镜、03_视频提示词、04_生成成片）。剧已存在时只补缺的文件夹，不动已有文件。",
        {"drama": {"type": "string", "description": "剧名"}},
        ["drama"],
    )
    def create_drama(args: Dict[str, Any]) -> Dict[str, Any]:
        name, err = clean_drama_name(args.get("drama"))
        if err:
            return {"ok": False, "error": err}
        base = projects_root() / name
        existed = base.is_dir()
        created = []
        for sub in PROJECT_DIRS:
            if not (base / sub).is_dir():
                (base / sub).mkdir(parents=True)
                created.append(sub)
        return {"ok": True, "drama": name, "path": str(base), "alreadyExisted": existed, "createdFolders": created}

    @tool(
        "workbench_import_drama_file",
        "把剧本或提示词存进某部剧的标准位置并按规则命名（剧不存在会自动建）。文件已存在时默认拒绝；overwrite=true 时先把旧文件备份到该剧的「_旧版」再替换。导入视频提示词后建议接着调 workbench_check_guardrail。",
        {
            "drama": {"type": "string", "description": "剧名"},
            "kind": {"type": "string", "enum": list(DRAMA_FILES), "description": "文件种类"},
            "content": {"type": "string", "description": "文件正文，与 source_path 二选一"},
            "source_path": {"type": "string", "description": "现有 .md / .txt 文件完整路径，与 content 二选一"},
            "overwrite": {"type": "boolean", "description": "是否替换已有文件，默认 false"},
            "load": {"type": "boolean", "description": "导入视频提示词后是否立即在工作台打开这部剧，默认 false"},
        },
        ["drama", "kind"],
    )
    def import_drama_file(args: Dict[str, Any]) -> Dict[str, Any]:
        name, err = clean_drama_name(args.get("drama"))
        if err:
            return {"ok": False, "error": err}
        kind = str(args.get("kind") or "").strip()
        if kind not in DRAMA_FILES:
            return {"ok": False, "error": f"kind 必须是 {' / '.join(DRAMA_FILES)} 之一"}
        src = str(args.get("source_path") or "").strip()
        text = args.get("content")
        if bool(src) == bool(text):
            return {"ok": False, "error": "content 和 source_path 请传其中一个"}
        if src:
            sp = Path(src)
            if not sp.is_absolute() or not sp.is_file() or sp.suffix.lower() not in (".md", ".txt"):
                return {"ok": False, "error": f"找不到可导入的 .md / .txt 文件：{src}"}
            try:
                text = sp.read_text(encoding="utf-8-sig")
            except UnicodeDecodeError:
                return {"ok": False, "error": f"文件不是 UTF-8 编码，没有导入：{src}"}
        text = str(text)
        if not text.strip():
            return {"ok": False, "error": "内容是空的，没有导入"}
        if args.get("load") and kind != "视频提示词":
            return {"ok": False, "error": "只有「视频提示词」可以导入后直接打开"}

        sub, pattern = DRAMA_FILES[kind]
        base = projects_root() / name
        dest = base / sub / pattern.format(name=name)
        backup = None
        if dest.exists():
            if args.get("overwrite") is not True:
                return {"ok": False, "error": f"文件已存在，没有覆盖：{dest}。用户同意替换再传 overwrite=true"}
            backup = base / "_旧版" / f"{dest.name}.{time.strftime('%Y%m%d_%H%M%S')}.bak"
            backup.parent.mkdir(parents=True, exist_ok=True)
            backup.write_bytes(dest.read_bytes())
        create_drama({"drama": name})
        tmp = dest.with_name(dest.name + ".tmp")
        tmp.write_text(text, encoding="utf-8", newline="\n")
        os.replace(tmp, dest)
        out: Dict[str, Any] = {"ok": True, "drama": name, "kind": kind, "path": str(dest)}
        if backup:
            out["backup"] = str(backup)
        if args.get("load"):
            loaded = load_drama(str(dest))
            if not loaded.get("ok"):
                return {**out, "ok": False, "saved": True, "error": f"文件已存好，但没能在工作台打开：{loaded.get('error')}"}
            out["loadedSegments"] = len(loaded["state"].get("segments") or [])
        return out

    @tool("workbench_rescan", "让工作台重新扫描剧目列表，并重新读取当前剧的提示词文件与成片。手动改过文件、列表没刷新时用。")
    def rescan(args: Dict[str, Any]) -> Dict[str, Any]:
        res = call("h3:rescanProjects", [], timeout=20.0)
        if not res.get("ok"):
            return _fail(res)
        st = res["state"]
        return {"ok": True, "projectTitle": st.get("projectTitle"), "dramaCount": len(st.get("projects") or []), "segments": len(st.get("segments") or [])}

    # ------------------------------------------------------------------ 素材与分镜
    @tool(
        "workbench_list_media",
        "列出当前剧图片文件夹里可用的参考图和音频（含音频秒数）。填 workbench_update_segment 的 images / audio 前先查文件名。只读。",
        {
            "drama": {"type": "string", "description": "可选：核对剧名"},
            "keyword": {"type": "string", "description": "可选：只列文件名含这个词的"},
        },
    )
    def list_media(args: Dict[str, Any]) -> Dict[str, Any]:
        cur = current_state(str(args.get("drama") or "").strip())
        if not cur["ok"]:
            return cur
        res = call("h3:getProjectMediaFiles", [], timeout=15.0)
        if not res.get("ok"):
            return _fail(res)
        st, kw = res["state"], str(args.get("keyword") or "").strip().lower()
        images = [i["name"] for i in st.get("images") or [] if kw in i["name"].lower()]
        audios = [{"name": a["name"], "durationSec": a.get("durationSec")} for a in st.get("audios") or [] if kw in a["name"].lower()]
        return {"ok": True, "projectTitle": cur["state"].get("projectTitle"), "imageDir": st.get("imageDir"), "images": images, "audios": audios}

    @tool(
        "workbench_slice_audio",
        "从当前剧文件夹里的一条 .wav 母带裁出一小段，存成新的 .wav（不改母带）。唱歌、对口型的段用。",
        {
            "source": {"type": "string", "description": "母带文件名（只支持 .wav，见 workbench_list_media）"},
            "start": {"type": "number", "description": "开始秒数"},
            "end": {"type": "number", "description": "结束秒数"},
            "segment": {"type": "string", "description": "可选：给哪一段用，会写进文件名"},
        },
        ["source", "start", "end"],
    )
    def slice_audio(args: Dict[str, Any]) -> Dict[str, Any]:
        source = str(args.get("source") or "").strip()
        try:
            start, end = float(args.get("start")), float(args.get("end"))
        except (TypeError, ValueError):
            return {"ok": False, "error": "start 和 end 必须是秒数"}
        if not source.lower().endswith(".wav"):
            return {"ok": False, "error": "只支持 .wav 母带"}
        if not 0 <= start < end:
            return {"ok": False, "error": "end 必须大于 start，且 start 不能小于 0"}
        payload = {"sourceFile": source, "startSec": start, "endSec": end, "segName": str(args.get("segment") or "")}
        res = call("h3:sliceAudio", [payload], timeout=20.0)
        if not res.get("ok"):
            return _fail(res)
        st = res["state"]
        return {"ok": True, "fileName": st.get("fileName"), "path": st.get("path"), "durationSec": st.get("durationSec")}

    @tool(
        "workbench_list_storyboards",
        "列出「分镜」栏里的剧和每一格图片的路径，拿到 workbench_regen_storyboard_panel 需要的 sceneId 和格号。只读。",
        {
            "drama": {"type": "string", "description": "可选：只看剧名含这个词的"},
            "limit": {"type": "integer", "description": "最多返回几部剧，默认 5，上限 30"},
        },
    )
    def list_storyboards(args: Dict[str, Any]) -> Dict[str, Any]:
        res = call("h3:getStoryboards", [], timeout=30.0)
        if not res.get("ok"):
            return _fail(res)
        kw = str(args.get("drama") or "").strip()
        hits = [d for d in res["state"].get("dramas") or [] if kw in str(d.get("title") or "") or kw in str(d.get("dramaKey") or "")]
        rows = []
        for d in hits[: _int(args.get("limit"), 5, 1, 30)]:
            draft = d.get("draft") or {}
            shots = draft.get("shots") or []
            rows.append(
                {
                    "title": d.get("title"),
                    "sceneId": draft.get("sceneId"),
                    "hasDraft": d.get("hasRealDraft"),
                    "hasFinal": d.get("hasRealFinal"),
                    "panels": [
                        {"panelIndex": i + 1, "shot": shots[i] if i < len(shots) else "", "path": p}
                        for i, p in enumerate(draft.get("panels") or [])
                    ],
                }
            )
        return {"ok": True, "total": len(hits), "dramas": rows}

    # ------------------------------------------------------------------ 账号池
    POOLS = ("rh_api", "rh_web", "flow", "dreamina", "hub")

    @tool(
        "workbench_accounts",
        "查看账号池：每个账号能不能用、余额或点数、是否停用、正在跑几条（邮箱已打码，不含密钥和登录信息）。",
        {
            "pool": {"type": "string", "enum": list(POOLS), "description": "可选：只看一个池。hub 是全能号（GPT / Grok / Flow / RH 共用的登录号）"},
            "refresh": {"type": "boolean", "description": "是否先联网刷新 RunningHub 密钥余额，默认 false"},
        },
    )
    def accounts(args: Dict[str, Any]) -> Dict[str, Any]:
        pool = str(args.get("pool") or "").strip()
        if pool and pool not in POOLS:
            return {"ok": False, "error": f"pool 必须是 {' / '.join(POOLS)} 之一"}
        res = call("h3:refreshBalances", [], timeout=90.0) if args.get("refresh") is True else call("h3:getState", [])
        if not res.get("ok"):
            return _fail(res)
        st = res["state"]
        now_sec = time.time()

        def row(a: Dict[str, Any], id_key: str, *keys: str) -> Dict[str, Any]:
            out = {
                "id": a.get(id_key),
                "name": _mask(a.get("note") or a.get("label") or a.get("name") or a.get("email")),
                "disabled": bool(a.get("disabled")),
                "running": a.get("running") or 0,
            }
            out.update({k: _mask(a[k]) if isinstance(a[k], str) else a[k] for k in keys if a.get(k) not in (None, "")})
            if float(a.get("coolUntil") or 0) > now_sec:
                out["cooling"] = True
            return out

        out: Dict[str, Any] = {"ok": True, "dispatchStrategy": st.get("dispatchStrategy")}
        if pool in ("", "rh_api"):
            out["rh_api"] = [row(a, "masked", "coins", "coolSeconds", "noBalance", "invalidKey", "msg") for a in st.get("accounts") or []]
        if pool in ("", "rh_web"):
            out["rh_web"] = [row(a, "profileDir", "connStatus", "coins", "todaySpent", "bonusClaimedToday") for a in st.get("webSeats") or []]
        if pool in ("", "flow"):
            out["flow"] = [row(a, "id", "connStatus", "credits", "tier") for a in st.get("flowAccounts") or []]
        if pool in ("", "dreamina"):
            out["dreamina"] = [
                row(a, "id", "connStatus", "credits", "planTier", "unlimitedAvailable", "lastError") for a in st.get("dreaminaAccounts") or []
            ]
        if pool in ("", "hub"):
            hub = call("h3:identityHubList", [{}], timeout=20.0)
            if not hub.get("ok"):
                out["hubError"] = hub.get("error")
                if pool == "hub":
                    return _fail(hub)
            else:
                out["hub"] = [
                    {
                        "id": a.get("id"),
                        "name": _mask(a.get("note") or a.get("label") or a.get("googleEmail")),
                        "enabled": a.get("enabled"),
                        "platforms": {
                            k: {f: p.get(f) for f in ("enabled", "bound", "status", "inCooldown")} for k, p in (a.get("platforms") or {}).items()
                        },
                    }
                    for a in hub["state"].get("accounts") or []
                ]
        return out

    @tool(
        "workbench_set_account_enabled",
        "停用或恢复账号池里的一个账号（不删除、不动登录）。只在用户点名某个账号时用。账号 id 来自 workbench_accounts。flow / dreamina 池请在工作台界面里停用。",
        {
            "pool": {"type": "string", "enum": ["rh_api", "rh_web", "hub"], "description": "账号在哪个池"},
            "id": {"type": "string", "description": "workbench_accounts 返回的 id"},
            "enabled": {"type": "boolean", "description": "true 恢复使用；false 停用"},
            "platform": {"type": "string", "enum": ["flow", "gpt", "rh", "grok"], "description": "pool=hub 时必填：开关这个号的哪个平台"},
        },
        ["pool", "id", "enabled"],
    )
    def set_account_enabled(args: Dict[str, Any]) -> Dict[str, Any]:
        pool, acc_id, enabled = str(args.get("pool") or ""), str(args.get("id") or "").strip(), args.get("enabled")
        platform = str(args.get("platform") or "").strip()
        if pool not in ("rh_api", "rh_web", "hub"):
            return {"ok": False, "error": "pool 必须是 rh_api / rh_web / hub 之一"}
        if not isinstance(enabled, bool):
            return {"ok": False, "error": "enabled 必须是 true 或 false"}
        if pool == "hub" and platform not in ("flow", "gpt", "rh", "grok"):
            return {"ok": False, "error": "全能号要指定 platform：flow / gpt / rh / grok"}

        def lookup() -> Tuple[Optional[Dict[str, Any]], Optional[Dict[str, Any]]]:
            got = accounts({"pool": pool})
            if not got.get("ok"):
                return None, got
            return next((a for a in got[pool] if a["id"] == acc_id), None), None

        found, err = lookup()
        if err:
            return err
        if not found:
            return {"ok": False, "error": f"{pool} 池里没有这个账号：{acc_id or '(空)'}"}
        if pool == "rh_api":
            res = call("h3:updateAccountMeta", [{"masked": acc_id, "disabled": not enabled}])
        elif pool == "rh_web":
            res = call("h3:updateWebSeatMeta", [{"profileDir": acc_id, "disabled": not enabled}])
        else:
            res = call("h3:identityHubTogglePlatform", [{"id": acc_id, "platform": platform, "enabled": enabled}])
        if not res.get("ok"):
            return _fail(res)
        after, err = lookup()
        if err or not after:
            return {"ok": False, "error": "已发出修改，但没能核对结果，请用 workbench_accounts 查看"}
        now_on = after["platforms"].get(platform, {}).get("enabled") if pool == "hub" else not after["disabled"]
        if bool(now_on) is not enabled:
            return {"ok": False, "error": "工作台没有改成功，账号状态没变"}
        return {"ok": True, "pool": pool, "account": after}

    @tool(
        "workbench_update_dreamina_settings",
        "调整即梦 / Seedance 的全局生成设置（模型、画幅、秒数、清晰度、参考图用法、无限模式、声音、生图模型等）。只在用户点名要改即梦设置时用。防扣费开关只能在工作台界面里改。",
        {
            "model": {"type": "string", "description": "视频模型名"},
            "aspectRatio": {"type": "string", "enum": ["9:16", "16:9", "1:1", "3:4", "4:3"], "description": "视频画幅"},
            "durationSec": {"type": "integer", "description": "视频秒数（4-30）"},
            "resolution": {"type": "string", "enum": ["480p", "720p", "1080p"], "description": "视频清晰度"},
            "refMode": {"type": "string", "enum": ["auto", "omni_ref", "first_frame", "first_last_frame", "text2video"], "description": "参考图用法"},
            "unlimitedMode": {"type": "boolean", "description": "是否用无限模式；关掉会消耗点数"},
            "generateAudio": {"type": "boolean", "description": "是否生成声音"},
            "imageModel": {"type": "string", "description": "生图模型，如 Seedream 5.5"},
            "imageAspectRatio": {"type": "string", "description": "生图画幅"},
            "imageResolution": {"type": "string", "enum": ["1K", "2K", "4K"], "description": "生图清晰度"},
            "imageCount": {"type": "integer", "description": "每次生图张数（1-4）"},
        },
    )
    def update_dreamina_settings(args: Dict[str, Any]) -> Dict[str, Any]:
        patch = {k: args[k] for k in DREAMINA_KEYS if args.get(k) is not None}
        if not patch:
            return {"ok": False, "error": f"没有可修改的设置。可用：{'、'.join(DREAMINA_KEYS)}"}
        res = call("h3:updateDreaminaSettings", [patch])
        if not res.get("ok"):
            return _fail(res)
        now = (res.get("state") or {}).get("dreaminaSettings") or {}
        changed = {k: now.get(k) for k in patch if str(now.get(k)).lower() != str(patch[k]).lower()}
        out: Dict[str, Any] = {"ok": True, "dreaminaSettings": {k: now.get(k) for k in DREAMINA_KEYS}}
        if changed:
            out["adjustedByWorkbench"] = changed
        return out

    # ------------------------------------------------------------------ 统计、自检、自动关机
    @tool(
        "workbench_cost_summary",
        "查看跑片统计：次数、失败、返工、花费的币和时间，按通道、按剧、按返工最多的段汇总。只读。",
        {
            "days": {"type": "integer", "description": "最近几天，默认 30"},
            "drama": {"type": "string", "description": "可选：只看这部剧"},
        },
    )
    def cost_summary(args: Dict[str, Any]) -> Dict[str, Any]:
        payload = {"days": _int(args.get("days"), 30, 1, 3650), "drama": str(args.get("drama") or "").strip()}
        res = call("h3:getAnalyticsSummary", [payload], timeout=20.0)
        if not res.get("ok"):
            return _fail(res)
        return {"ok": True, **{k: res["state"].get(k) for k in ("days", "eventCount", "kpis", "channels", "dramas", "hotReworkSegments")}}

    @tool(
        "workbench_health_check",
        "检查工作台运行环境（Python、浏览器、磁盘、目录等）是否正常，有问题会给出处理办法。工作台报错、跑不动时先调这个。",
        {"deep": {"type": "boolean", "description": "是否再跑一遍完整诊断，默认 false"}},
    )
    def health_check(args: Dict[str, Any]) -> Dict[str, Any]:
        res = call("h3:getEnvPreflight", [], timeout=30.0)
        st = res.get("state")
        # 环境有严重问题时工作台也会回 ok=false，但检查清单还在：照样带回去，这正是用户要看的
        if not isinstance(st, dict) or "checks" not in st:
            return _fail(res)
        out: Dict[str, Any] = {"ok": True, "healthy": st.get("healthy"), "critical": st.get("criticalCount"), "warnings": st.get("warningCount")}
        out["checks"] = [{k: c.get(k) for k in ("label", "ok", "detail", "fixHint") if c.get(k) not in (None, "")} for c in st.get("checks") or []]
        if args.get("deep") is True:
            diag = call("h3:runDiagnostics", [], timeout=60.0)
            out["diagnostics"] = diag.get("state") if diag.get("ok") else {"ok": False, "error": diag.get("error")}
        return out

    @tool(
        "workbench_auto_shutdown",
        "查看、设置或取消「自动关机」（会真的关掉用户的电脑，关机前有 60 秒倒计时）。设置只在用户明确要求关机时用；查看和取消随时可用。",
        {
            "action": {
                "type": "string",
                "enum": ["status", "after_jobs", "timer", "cancel"],
                "description": "status 查看；after_jobs 任务全部跑完后关机；timer 定时关机；cancel 取消",
            },
            "minutes": {"type": "integer", "description": "action=timer：多少分钟后关机（1-1440），与 at 二选一"},
            "at": {"type": "string", "description": "action=timer：几点关机，如 03:30，与 minutes 二选一"},
        },
        ["action"],
    )
    def auto_shutdown(args: Dict[str, Any]) -> Dict[str, Any]:
        action = str(args.get("action") or "").strip()
        if action == "status":
            res = call("h3:getAutoShutdownStatus", [])
        elif action == "cancel":
            res = call("h3:cancelAutoShutdown", [])
        elif action == "after_jobs":
            res = call("h3:setAutoShutdown", [{"mode": "after_jobs"}])
        elif action == "timer":
            at, minutes = str(args.get("at") or "").strip(), args.get("minutes")
            if bool(at) == (minutes is not None):
                return {"ok": False, "error": "minutes 和 at 请传其中一个"}
            if at and not re.fullmatch(r"([01]?\d|2[0-3]):[0-5]\d", at):
                return {"ok": False, "error": "at 格式应为 03:30"}
            res = call("h3:setAutoShutdown", [{"mode": "timer", "atTime": at} if at else {"mode": "timer", "minutes": minutes}])
        else:
            return {"ok": False, "error": "action 必须是 status / after_jobs / timer / cancel 之一"}
        if not res.get("ok"):
            return _fail(res)
        st = res["state"]
        return {"ok": True, **{k: st.get(k) for k in ("enabled", "mode", "summary", "remainingSec", "activeJobs")}}

    return schemas, handlers
