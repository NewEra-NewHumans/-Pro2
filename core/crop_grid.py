#!/usr/bin/env python3
"""把 N×M 宫格分镜图（带细白分隔缝 thin white gutters 或等分宫格）裁成单张 9:16 竖屏镜头图（纯 Pillow 实现，无需 numpy）。"""
from __future__ import annotations

import argparse
from pathlib import Path
from PIL import Image


def find_bounds(profile: list[float], n: int, total: int, gutter_thresh: float = 0.85) -> list[tuple[int, int]]:
    g = [val > gutter_thresh for val in profile]
    runs: list[tuple[int, int]] = []
    i = 0
    while i < len(g):
        if g[i]:
            j = i
            while j < len(g) and g[j]:
                j += 1
            runs.append((i, j))
            i = j
        else:
            i += 1
    cuts = []
    for k in range(1, n):
        target = k * total / n
        best = min(runs, key=lambda r: abs((r[0] + r[1]) / 2 - target)) if runs else None
        if best and abs((best[0] + best[1]) / 2 - target) < total / (n * 4):
            cuts.append(best)
        else:
            cuts.append((int(target), int(target)))
    start = runs[0][1] if runs and runs[0][0] == 0 else 0
    end = runs[-1][0] if runs and runs[-1][1] == total else total
    edges = [start] + [x for c in cuts for x in c] + [end]
    return [(edges[2 * i], edges[2 * i + 1]) for i in range(n)]


def crop_3x3_grid(
    grid_image_path: str | Path,
    output_dir: str | Path,
    rows: int = 3,
    cols: int = 3,
    trim_ratio: float = 0.008,
    bright: int = 225,
) -> list[Path]:
    """
    优先识别九宫格之间的细白分隔缝（thin white gutters）精准切开；
    若无明显白缝则自动等分并微裁边缘，输出 9 张 9:16 竖屏单图。
    """
    grid_path = Path(grid_image_path)
    out_dir = Path(output_dir)
    out_dir.mkdir(parents=True, exist_ok=True)

    im = Image.open(grid_path).convert("RGB")
    w, h = im.size
    pixels = list(im.getdata())

    # 统计每列与每行中亮白像素（>220）或纯黑分隔线像素（<38）的比例
    col_white = [0] * w
    row_white = [0] * h
    col_black = [0] * w
    row_black = [0] * h
    for idx_px, (r, g_val, b) in enumerate(pixels):
        x = idx_px % w
        y = idx_px // w
        if r > bright and g_val > bright and b > bright:
            col_white[x] += 1
            row_white[y] += 1
        elif r < 38 and g_val < 38 and b < 38:
            col_black[x] += 1
            row_black[y] += 1

    col_profile = [max(col_white[x], col_black[x]) / h for x in range(w)]
    row_profile = [max(row_white[y], row_black[y]) / w for y in range(h)]

    col_b = find_bounds(col_profile, cols, w, gutter_thresh=0.65)
    row_b = find_bounds(row_profile, rows, h, gutter_thresh=0.65)

    saved_paths: list[Path] = []
    idx = 1
    for (y0, y1) in row_b:
        for (x0, x1) in col_b:
            cell_w = x1 - x0
            cell_h = y1 - y0
            dx = int(cell_w * trim_ratio)
            dy = int(cell_h * trim_ratio)
            panel = im.crop((x0 + dx, y0 + dy, x1 - dx, y1 - dy))
            panel_path = out_dir / f"panel_{idx:02d}.png"
            panel.save(panel_path, format="PNG", optimize=True)
            saved_paths.append(panel_path)
            idx += 1

    return saved_paths


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("grid")
    ap.add_argument("outdir")
    ap.add_argument("--rows", type=int, default=3)
    ap.add_argument("--cols", type=int, default=3)
    args = ap.parse_args()
    paths = crop_3x3_grid(args.grid, args.outdir, args.rows, args.cols)
    for p in paths:
        print(p)
