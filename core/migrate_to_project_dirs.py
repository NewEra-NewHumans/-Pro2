#!/usr/bin/env python3
"""将旧版分散目录（scripts_md / 初稿分镜 / 定稿分镜 / h3_prompts / 视频片段）
全量无损迁移到新版「一剧一文件夹」结构：E:\\全套工作流\\短剧项目\\<剧名>\\{01_剧本,02_图片与分镜,03_视频提示词,04_生成成片}。

用法:
  python core/migrate_to_project_dirs.py --check     # 只检测是否仍有旧版剧目资料（JSON输出）
  python core/migrate_to_project_dirs.py --execute   # 执行无损迁移并输出迁移报告
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import sys
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parent.parent
WS = ROOT / "workspace_data"
PROJECTS_ROOT = ROOT / "短剧项目"

LEGACY_DRAFT_DIR = WS / "scripts_md" / "01_初稿"
LEGACY_FINAL_DIR = WS / "scripts_md" / "02_定稿"
LEGACY_DRAFT_SB_DIR = WS / "初稿分镜"
LEGACY_FINAL_SB_DIR = WS / "定稿分镜"
LEGACY_PROMPT_DIR = WS / "h3_prompts"
LEGACY_RECORD_DIR = LEGACY_PROMPT_DIR / "记录"
LEGACY_VIDEO_DIR = WS / "视频片段"

CONFLICT_BACKUP_DIR = ROOT / "_sandbox" / "_迁移冲突备份"

_DATE_PREFIX = re.compile(r"^\d{4}(?=\D)")
_IGNORE_FILES = {"反馈.md", "flow_提示词.md", "readme.md"}
_IGNORE_DIRS = {"__manual__", "记录", "_拼图预览", ".git"}

SLUG_TO_DRAMA = {
    "golden_mango": "黄金芒果",
    "rusty_motorcycle": "生锈的摩托",
    "bottle_chapel": "海上瓶子小教堂",
    "pharmacy_door": "药店门口",
    "borrowed_day": "借来的一天",
    "old_umbrella": "一把旧伞",
    "kache": "卡车沙子旁白",
    "tmdh": "雨夜里的那扇甜品店门",
}


def extract_drama_title(stem: str) -> str:
    name = stem.split("_", 1)[0]
    name = _DATE_PREFIX.sub("", name).strip()
    return name


def resolve_existing_drama_folder(raw_name: str) -> str:
    """若 短剧项目 下已有包含或匹配该剧名的文件夹，优先复用其准确名称。"""
    if PROJECTS_ROOT.is_dir():
        existing = [d.name for d in PROJECTS_ROOT.iterdir() if d.is_dir() and not d.name.startswith("_")]
        if raw_name in existing:
            return raw_name
        for ex in existing:
            if raw_name and (raw_name in ex or ex in raw_name):
                return ex
    return raw_name


def match_folder_to_drama(folder_path: Path) -> str:
    fname = folder_path.name
    lower = fname.lower()
    for slug, title in SLUG_TO_DRAMA.items():
        if slug in lower:
            return resolve_existing_drama_folder(title)
    # 尝试从 storyboard_preview.html 提取中文剧名
    preview = folder_path / "storyboard_preview.html"
    if preview.is_file():
        try:
            head = preview.read_text(encoding="utf-8", errors="ignore")[:2048]
            if PROJECTS_ROOT.is_dir():
                for d in PROJECTS_ROOT.iterdir():
                    if d.is_dir() and not d.name.startswith("_") and len(d.name) >= 2 and d.name in head:
                        return d.name
        except OSError:
            pass
    # 尝试按文件夹名本身匹配（去掉 _分镜图 / _配图 / _GPT超写实配图 等后缀）
    cleaned = re.sub(r"(_分镜图|_GPT超写实配图|_配图|_grid_\d+|_full)$", "", fname, flags=re.I)
    cleaned = _DATE_PREFIX.sub("", cleaned).strip()
    return resolve_existing_drama_folder(cleaned or fname)


def ensure_drama_dirs(title: str) -> dict[str, Path]:
    base = PROJECTS_ROOT / title
    dirs = {
        "root": base,
        "scripts": base / "01_剧本",
        "images": base / "02_图片与分镜",
        "draft_images": base / "02_图片与分镜" / "初稿分镜",
        "final_images": base / "02_图片与分镜" / "定稿分镜",
        "prompts": base / "03_视频提示词",
        "records": base / "03_视频提示词" / "记录",
        "videos": base / "04_生成成片",
    }
    for p in dirs.values():
        p.mkdir(parents=True, exist_ok=True)
    return dirs


def safe_move_file(src: Path, dst: Path, stats: dict) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    if not dst.exists():
        shutil.move(str(src), str(dst))
        stats["moved_files"] += 1
        return
    # 若目标已存在：保留较新的文件，把较旧的移入冲突备份
    try:
        if src.stat().st_mtime > dst.stat().st_mtime and src.stat().st_size != dst.stat().st_size:
            CONFLICT_BACKUP_DIR.mkdir(parents=True, exist_ok=True)
            shutil.copy2(str(dst), str(CONFLICT_BACKUP_DIR / f"{dst.name}.old"))
            shutil.move(str(src), str(dst))
            stats["moved_files"] += 1
        else:
            CONFLICT_BACKUP_DIR.mkdir(parents=True, exist_ok=True)
            shutil.move(str(src), str(CONFLICT_BACKUP_DIR / src.name))
            stats["dedup_files"] += 1
    except OSError:
        stats["errors"].append(f"移动失败: {src} -> {dst}")


def safe_move_tree(src_dir: Path, dst_dir: Path, stats: dict) -> None:
    if not src_dir.is_dir():
        return
    for item in list(src_dir.rglob("*")):
        if item.is_file():
            rel_p = item.relative_to(src_dir)
            safe_move_file(item, dst_dir / rel_p, stats)
    # 清理空目录
    for sub in sorted([p for p in src_dir.rglob("*") if p.is_dir()], reverse=True):
        try:
            if not any(sub.iterdir()):
                sub.rmdir()
        except OSError:
            pass
    try:
        if not any(src_dir.iterdir()):
            src_dir.rmdir()
    except OSError:
        pass


def scan_legacy_items() -> list[dict]:
    items = []
    if LEGACY_DRAFT_DIR.is_dir():
        for f in LEGACY_DRAFT_DIR.glob("*.md"):
            if f.name.lower() in _IGNORE_FILES:
                continue
            items.append({"kind": "draft_script", "path": str(f), "drama": resolve_existing_drama_folder(extract_drama_title(f.stem))})
    if LEGACY_FINAL_DIR.is_dir():
        for f in LEGACY_FINAL_DIR.glob("*.md"):
            if f.name.lower() in _IGNORE_FILES:
                continue
            items.append({"kind": "final_script", "path": str(f), "drama": resolve_existing_drama_folder(extract_drama_title(f.stem))})
    if LEGACY_DRAFT_SB_DIR.is_dir():
        for ent in LEGACY_DRAFT_SB_DIR.iterdir():
            if ent.name in _IGNORE_DIRS:
                continue
            if ent.is_dir():
                items.append({"kind": "draft_images_dir", "path": str(ent), "drama": match_folder_to_drama(ent)})
            elif ent.is_file() and ent.suffix.lower() in (".json", ".md", ".png", ".jpg", ".jpeg", ".webp"):
                items.append({"kind": "draft_images_file", "path": str(ent), "drama": match_folder_to_drama(ent)})
    if LEGACY_FINAL_SB_DIR.is_dir():
        for ent in LEGACY_FINAL_SB_DIR.iterdir():
            if ent.name in _IGNORE_DIRS:
                continue
            if ent.is_dir():
                items.append({"kind": "final_images_dir", "path": str(ent), "drama": match_folder_to_drama(ent)})
    if LEGACY_PROMPT_DIR.is_dir():
        for f in LEGACY_PROMPT_DIR.glob("*_提示词.md"):
            if f.name.lower() in _IGNORE_FILES:
                continue
            items.append({"kind": "prompt_file", "path": str(f), "drama": resolve_existing_drama_folder(extract_drama_title(f.stem))})
    if LEGACY_RECORD_DIR.is_dir():
        for ent in LEGACY_RECORD_DIR.iterdir():
            if ent.is_dir() and ent.name != "flow_提示词":
                items.append({"kind": "record_dir", "path": str(ent), "drama": resolve_existing_drama_folder(extract_drama_title(ent.name))})
    if LEGACY_VIDEO_DIR.is_dir():
        for ent in LEGACY_VIDEO_DIR.iterdir():
            if ent.name in _IGNORE_DIRS:
                continue
            items.append({"kind": "video_item", "path": str(ent), "drama": resolve_existing_drama_folder(extract_drama_title(ent.stem if ent.is_file() else ent.name))})
    return items


def execute_migration() -> dict:
    items = scan_legacy_items()
    stats = {"total_items": len(items), "moved_files": 0, "dedup_files": 0, "dramas": [], "errors": []}
    touched = set()
    for it in items:
        drama = it["drama"]
        if not drama:
            continue
        touched.add(drama)
        dirs = ensure_drama_dirs(drama)
        src = Path(it["path"])
        kind = it["kind"]
        if kind in ("draft_script", "final_script"):
            safe_move_file(src, dirs["scripts"] / src.name, stats)
        elif kind == "draft_images_dir":
            safe_move_tree(src, dirs["draft_images"] / src.name, stats)
        elif kind == "draft_images_file":
            safe_move_file(src, dirs["draft_images"] / src.name, stats)
        elif kind == "final_images_dir":
            safe_move_tree(src, dirs["final_images"], stats)
        elif kind == "prompt_file":
            safe_move_file(src, dirs["prompts"] / src.name, stats)
        elif kind == "record_dir":
            safe_move_tree(src, dirs["records"] / src.name, stats)
        elif kind == "video_item":
            if src.is_dir():
                safe_move_tree(src, dirs["videos"] / src.name, stats)
            else:
                safe_move_file(src, dirs["videos"] / src.name, stats)
    stats["dramas"] = sorted(touched)
    return stats


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="只检测旧目录残留，不移动文件")
    parser.add_argument("--execute", action="store_true", help="执行全量无损迁移")
    args = parser.parse_args()

    if args.execute:
        res = execute_migration()
        print(json.dumps(res, ensure_ascii=False, indent=2))
        return 0 if not res["errors"] else 1

    items = scan_legacy_items()
    print(json.dumps({"hasLegacy": len(items) > 0, "count": len(items), "items": items[:20]}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
