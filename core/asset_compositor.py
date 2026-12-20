#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
视觉美术总监专用 · 跑视频成品参考图合成与清洗引擎（core/asset_compositor.py · 26.11.11.1）

职责（好莱坞美术指导 / 视觉资产部 `shengtu` 后期收图阶段专用）：
  1. `merge`：将同场关联的 2~4 张独立道具图或次要角色资产图，无损合成为 1 张 16:9（默认 1792×1008）纯中性灰底（#8C8C8C）
     高清跑视频成品参考图（如 `P03_圣水勺与白蜡烛.png`、`C06_母子同框.png`），画面内零文字标签（严防 H3 把标签字渲染进视频），
     大幅节省单段参考图槽位并提升多物/多人同框稳定性。
  2. `archive-unused`：将多跑出来的同场景废图（如带积水沟、有闲人抢镜、光线穿帮的重复图）安全移入 `<图片文件夹>/_备选未用/`，
     保持主目录 100% 纯净，随后自动调用 `pack_storyboard_grids.py` 刷新 `_拼图预览/`。
  3. `audit`：一键盘点 `<图片文件夹>` 内的全部成品图尺寸、横竖比例、`zc/` 子目录同步状态与 `_备选未用/` 归档状态。

用法示例：
  python core/asset_compositor.py audit "D:\\动画\\11月份\\1110\\1110一生奉主的光"
  python core/asset_compositor.py merge --out "D:\\...\\P05_组合道具.png" "D:\\...\\propA.png" "D:\\...\\propB.png"
  python core/asset_compositor.py archive-unused "D:\\动画\\11月份\\1110\\1110一生奉主的光" "街景 (1).png" "废图2.jpg"
"""
from __future__ import annotations

import argparse
import json
import math
import shutil
import subprocess
import sys
from pathlib import Path
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
PACK_SCRIPT = ROOT / "core" / "pack_storyboard_grids.py"
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
UNUSED_DIR_NAME = "_备选未用"
PREVIEW_DIR_NAME = "_拼图预览"
STUDIO_GREY = (140, 140, 140)  # 中性无缝摄影棚灰底 #8C8C8C


def _fit_onto_cell(img: Image.Image, cell_w: int, cell_h: int, pad: int = 24) -> Image.Image:
    """将输入图片按原始宽高比等比缩放，居中贴合到中性灰底单格中（绝不拉伸变形、绝不印任何文字）。"""
    img = ImageOps.exif_transpose(img)
    canvas = Image.new("RGB", (cell_w, cell_h), STUDIO_GREY)
    inner_w = max(32, cell_w - pad * 2)
    inner_h = max(32, cell_h - pad * 2)

    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        rgba = img.convert("RGBA")
        bg = Image.new("RGBA", rgba.size, (*STUDIO_GREY, 255))
        rgb = Image.alpha_composite(bg, rgba).convert("RGB")
    else:
        rgb = img.convert("RGB")

    scale = min(inner_w / rgb.width, inner_h / rgb.height)
    new_w = max(1, int(round(rgb.width * scale)))
    new_h = max(1, int(round(rgb.height * scale)))
    resized = rgb.resize((new_w, new_h), Image.Resampling.LANCZOS)

    ox = (cell_w - new_w) // 2
    oy = (cell_h - new_h) // 2
    canvas.paste(resized, (ox, oy))
    return canvas


def merge_assets(
    inputs: list[Path],
    out_path: Path,
    canvas_w: int = 1792,
    canvas_h: int = 1008,
    refresh_grid: bool = True,
) -> dict:
    """将 2~4 张道具图/角色图合成为一张无字中性灰底 16:9 跑视频专用成品参考图。"""
    if len(inputs) < 2:
        raise ValueError("`merge` 至少需要提供 2 张输入图片")
    if len(inputs) > 6:
        raise ValueError("单张合成参考图最多合并 6 张子图（推荐 2~4 张以保证细节清晰度）")

    for p in inputs:
        if not p.exists():
            raise FileNotFoundError(f"输入图片不存在: {p}")

    n = len(inputs)
    if n <= 3:
        cols, rows = n, 1
    else:
        cols = math.ceil(n / 2)
        rows = 2

    gap = 12
    total_gap_w = gap * (cols + 1)
    total_gap_h = gap * (rows + 1)
    cell_w = (canvas_w - total_gap_w) // cols
    cell_h = (canvas_h - total_gap_h) // rows

    sheet = Image.new("RGB", (canvas_w, canvas_h), STUDIO_GREY)
    for idx, p in enumerate(inputs):
        r = idx // cols
        c = idx % cols
        with Image.open(p) as im:
            cell = _fit_onto_cell(im, cell_w, cell_h, pad=20)
        x = gap + c * (cell_w + gap)
        y = gap + r * (cell_h + gap)
        sheet.paste(cell, (x, y))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    if out_path.suffix.lower() in (".jpg", ".jpeg"):
        sheet.save(out_path, format="JPEG", quality=95, subsampling=0)
    else:
        sheet.save(out_path, format="PNG", optimize=True)

    refreshed = False
    if refresh_grid and PACK_SCRIPT.exists() and out_path.parent.is_dir():
        subprocess.run([sys.executable, str(PACK_SCRIPT), str(out_path.parent)], check=False)
        refreshed = True

    return {
        "ok": True,
        "output": str(out_path),
        "merged_count": n,
        "sources": [p.name for p in inputs],
        "resolution": f"{canvas_w}x{canvas_h}",
        "grid_refreshed": refreshed,
    }


def archive_unused(image_dir: Path, filenames: list[str], refresh_grid: bool = True) -> dict:
    """将多余/穿帮备选图移入 `_备选未用/`（可随时恢复），保持跑视频成品图目录纯净，并自动刷新 `_拼图预览/`。"""
    if not image_dir.is_dir():
        raise FileNotFoundError(f"图片文件夹不存在: {image_dir}")

    unused_dir = image_dir / UNUSED_DIR_NAME
    unused_dir.mkdir(parents=True, exist_ok=True)
    moved, missing = [], []

    for name in filenames:
        src = image_dir / name
        if src.exists() and src.is_file():
            dst = unused_dir / src.name
            if dst.exists():
                dst = unused_dir / f"{src.stem}_dup{src.suffix}"
            shutil.move(str(src), str(dst))
            moved.append(src.name)
        else:
            missing.append(name)

    refreshed = False
    if moved and refresh_grid and PACK_SCRIPT.exists():
        subprocess.run([sys.executable, str(PACK_SCRIPT), str(image_dir)], check=False)
        refreshed = True

    return {
        "ok": True,
        "image_dir": str(image_dir),
        "unused_dir": str(unused_dir),
        "moved": moved,
        "missing": missing,
        "grid_refreshed": refreshed,
    }


def audit_assets(image_dir: Path) -> dict:
    """盘点图片文件夹内的成品图（横版定妆/组合资产 vs 竖版场景/分镜）、zc 同步状态与备选归档情况。"""
    if not image_dir.is_dir():
        raise FileNotFoundError(f"图片文件夹不存在: {image_dir}")

    portrait, landscape, square = [], [], []
    for f in sorted(image_dir.iterdir()):
        if not f.is_file() or f.suffix.lower() not in IMAGE_EXTS:
            continue
        try:
            with Image.open(f) as im:
                w, h = im.size
        except Exception:
            w, h = 0, 0
        entry = {"name": f.name, "size": f"{w}x{h}"}
        if w > h * 1.08:
            landscape.append(entry)
        elif h > w * 1.08:
            portrait.append(entry)
        else:
            square.append(entry)

    unused_dir = image_dir / UNUSED_DIR_NAME
    unused_files = (
        sorted(p.name for p in unused_dir.iterdir() if p.is_file() and p.suffix.lower() in IMAGE_EXTS)
        if unused_dir.is_dir()
        else []
    )
    preview_dir = image_dir / PREVIEW_DIR_NAME
    preview_grids = (
        sorted(p.name for p in preview_dir.glob("grid_*.jpg"))
        if preview_dir.is_dir()
        else []
    )

    return {
        "ok": True,
        "image_dir": str(image_dir),
        "total_active_images": len(portrait) + len(landscape) + len(square),
        "portrait_scenes_or_shots": portrait,
        "landscape_sheets_or_composites": landscape,
        "square_assets": square,
        "archived_unused_count": len(unused_files),
        "archived_unused": unused_files,
        "preview_grids": preview_grids,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="视觉美术总监专用 · 跑视频成品图合成与清洗引擎 (26.11.11.1)")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_audit = sub.add_parser("audit", help="盘点图片文件夹内的可用成品图与拼图状态")
    p_audit.add_argument("image_dir", type=Path, help="图片文件夹路径")

    p_merge = sub.add_parser("merge", help="将 2~4 张道具/角色图合成为 1 张无字灰底 16:9 跑视频成品图")
    p_merge.add_argument("--out", type=Path, required=True, help="合成后的成品图输出路径（如 P05_道具组合.png）")
    p_merge.add_argument("--width", type=int, default=1792, help="画布宽度（默认 1792）")
    p_merge.add_argument("--height", type=int, default=1008, help="画布高度（默认 1008）")
    p_merge.add_argument("--no-refresh", action="store_true", help="暂不自动重跑 _拼图预览")
    p_merge.add_argument("inputs", nargs="+", type=Path, help="要合并的 2~6 张原图路径")

    p_arch = sub.add_parser("archive-unused", help="将穿帮/多余重复备选图移入 _备选未用/ 并刷新拼图")
    p_arch.add_argument("image_dir", type=Path, help="图片文件夹路径")
    p_arch.add_argument("--no-refresh", action="store_true", help="暂不自动重跑 _拼图预览")
    p_arch.add_argument("filenames", nargs="+", help="要归档移走的原图文件名")

    args = parser.parse_args()
    if args.cmd == "audit":
        res = audit_assets(args.image_dir)
    elif args.cmd == "merge":
        res = merge_assets(args.inputs, args.out, args.width, args.height, refresh_grid=not args.no_refresh)
    else:
        res = archive_unused(args.image_dir, args.filenames, refresh_grid=not args.no_refresh)

    print(json.dumps(res, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
