# -*- coding: utf-8 -*-
"""审片与图片反馈的统一读取（MCP 接口 workbench_read_feedback 的实现）。

只读，不改任何文件，不依赖工作台是否打开，也不绑定任何 AI 软件。
- 视频反馈：以记录文件夹里的「审片状态.json」为准；很旧的剧只有「反馈.md」时才退回去读它
- 图片反馈：02_图片与分镜/.draft_image_feedback.json（初稿）与 .final_feedback.json（定稿）
"""
from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Dict, List, Optional

STATE_NAME = "审片状态.json"
NOTES_MD_NAME = "反馈.md"
PROMPT_DIR_NAME = "03_视频提示词"
_META_LINE = re.compile(r"^（(?:(.*?)·)?\s*看的是\s*(.*?)）$")


class FeedbackReadError(Exception):
    """反馈文件存在但读不出来。必须如实报给 AI，不能当成“没有反馈”。"""


def _read_json(path: Path) -> Dict[str, Any]:
    if not path.is_file():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError) as exc:
        raise FeedbackReadError(f"反馈文件读不出来：{path}（{exc}）") from exc
    return data if isinstance(data, dict) else {}


def record_dir_of(md_path: Path) -> Path:
    """工作台写记录的文件夹：提示词文件旁边，或 记录/<文件名>/。两处都有时取最近更新的。"""
    sub = md_path.parent / "记录" / md_path.stem
    for name in (STATE_NAME, "运行日志.txt", NOTES_MD_NAME):
        # 旧版集中目录里多部剧共用一个文件夹，旁边的「反馈.md」可能是别的剧的，不能拿来用
        dirs = [sub] if name == NOTES_MD_NAME and md_path.parent.name != PROMPT_DIR_NAME else [sub, md_path.parent]
        hits = [d for d in dirs if (d / name).is_file()]
        if hits:
            return max(hits, key=lambda d: (d / name).stat().st_mtime)
    return sub


def _parse_notes_md(path: Path) -> Dict[str, Dict[str, str]]:
    notes: Dict[str, Dict[str, str]] = {}
    cur: Optional[Dict[str, str]] = None
    if not path.is_file():
        return notes
    for raw in path.read_text(encoding="utf-8-sig", errors="replace").splitlines():
        line = raw.strip()
        head = re.match(r"^##\s+(\S+)", line)
        if head:
            cur = notes.setdefault(head.group(1), {"text": "", "version": "", "time": ""})
            continue
        if cur is None or not line or line.startswith((">", "#")):
            continue
        meta = _META_LINE.match(line)
        if meta:
            cur["time"], cur["version"] = (meta.group(1) or "").strip(), meta.group(2).strip()
        else:
            cur["text"] = f"{cur['text']}\n{line}".strip()
    return notes


def _note_rows(notes: Any) -> List[Dict[str, str]]:
    rows = []
    for seg, item in (notes.items() if isinstance(notes, dict) else []):
        item = item if isinstance(item, dict) else {"text": item}
        text = str(item.get("text") or "").strip()
        if text:
            rows.append({
                "segment": str(seg),
                "note": text,
                "version": str(item.get("version") or ""),
                "time": str(item.get("time") or ""),
                **({"rerunFile": str(item["rerunFile"])} if item.get("rerunFile") else {}),
            })
    return rows


def read_video_feedback(md_path: Path) -> Dict[str, Any]:
    rec = record_dir_of(md_path)
    state_file = rec / STATE_NAME
    source: Optional[Path] = None
    if state_file.is_file():
        state, source = _read_json(state_file), state_file
        notes = state.get("notes")
    else:
        state, notes = {}, _parse_notes_md(rec / NOTES_MD_NAME)
        source = rec / NOTES_MD_NAME if notes else None
    approved = state.get("approved") if isinstance(state.get("approved"), dict) else {}
    return {
        "recordDir": str(rec),
        "sourceFile": str(source) if source else None,
        "feedback": _note_rows(notes),
        "waitingReview": _note_rows(state.get("prevNotes")),
        "approvedSegments": [k for k, v in approved.items() if v],
    }


def read_image_feedback(drama_dir: Path) -> Dict[str, Any]:
    img_dir = drama_dir / "02_图片与分镜"
    draft_file = img_dir / ".draft_image_feedback.json"
    if not draft_file.is_file():
        draft_file = img_dir / ".image_feedback.json"
    final = _read_json(drama_dir / ".final_feedback.json")

    def rows(data: Any) -> List[Dict[str, str]]:
        out = []
        for key, item in (data.items() if isinstance(data, dict) else []):
            item = item if isinstance(item, dict) else {"note": item}
            note = str(item.get("note") or "").strip()
            if note:
                out.append({
                    "image": str(item.get("imageName") or key),
                    "note": note,
                    "path": str(item.get("imagePath") or ""),
                    "time": str(item.get("updatedAt") or ""),
                })
        return out

    changed = any(final.get(k) for k in ("addedImages", "removedImages", "sceneOverrides"))
    final_md = drama_dir / "定稿反馈.md"
    return {
        "draft": rows(_read_json(draft_file)),
        "final": rows(final.get("imageNotes")),
        # 用户在定稿页增删过选图时，完整清单看这个文件
        "finalSelectionFile": str(final_md) if changed and final_md.is_file() else None,
    }


def pending_counts(md_path: Optional[Path], drama_dir: Optional[Path]) -> Dict[str, int]:
    video = len(read_video_feedback(md_path)["feedback"]) if md_path else 0
    images = read_image_feedback(drama_dir) if drama_dir else {"draft": [], "final": []}
    return {"video": video, "draftImages": len(images["draft"]), "finalImages": len(images["final"])}


def drama_dir_of(md_path: Path) -> Optional[Path]:
    return md_path.parent.parent if md_path.parent.name == PROMPT_DIR_NAME else None


def recent_errors(record_dir: Path, limit: int) -> List[str]:
    log_file = record_dir / "运行日志.txt"
    if not log_file.is_file():
        return []
    words = ("error", "fail", "失败", "异常", "超时", "timeout", "warn", "http 4", "http 5", "报错")
    lines = log_file.read_text(encoding="utf-8", errors="replace").splitlines()
    return [ln.strip() for ln in lines if any(w in ln.lower() for w in words)][-limit:]
