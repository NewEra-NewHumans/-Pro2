#!/usr/bin/env python3
"""
将生图部门提供的分镜图与定妆/道具资产图批量拼接为带【序号 + 原文件名】顶栏的高清宫格图（Contact Sheets）。
用途：
  1. 从「初稿 + 分镜图」到「定稿」阶段：将 30~50 张单图合并为 3~5 张宫格拼图读取，彻底解决多图读取慢与上下文压缩（Context Compression）导致的漏细节事故。
  2. 「写 H3 视频提示词」阶段：直接复用拼图与《图片索引清单.md》，看着画面直接通过顶栏原文件名绑定 `图片：xxx.png | yyy.jpg`，大幅提升写提示词效率与准确率。

核心特性：
  - 自动同步 `<图片文件夹>/zc` 子目录中的定妆图/资产图到 `<图片文件夹>` 根目录（防止 H3 Studio Pro 报“缺参考图”）。
  - 智能横竖分流：
    * 横版图（如 16:9 三视图定妆卡 `Character_asset_design_triptych_*.jpg`）自动按 2列×3行（6格横版，单格 960×540）拼入 `grid_assets_*.jpg`，确保三视图人脸与服装细节极大化清晰度；
    * 竖版/方版图（如 9:16 分镜图 `001.png` ~ `039.png` 及竖版道具图）按自然数字顺序排列，默认按 4列×3行（12宫格，或 `--grid 9` 切 3×3 九宫格，单格 450×800）拼入 `grid_shots_*.jpg`。
  - 每格顶部自带高对比度黑底白字/黄字双层标签栏，直接印上 `[#序号] 原文件名`，绝不遮挡画面内容。
  - 输出至 `<图片文件夹>/_拼图预览/`（含 `grid_*.jpg` 与 `图片索引清单.md`），与原图隔离，不干扰 H3 Studio Pro 扫描。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
PREVIEW_DIR_NAME = "_拼图预览"

ASSET_KEYWORDS = (
    "character",
    "triptych",
    "asset",
    "sheet",
    "prop",
    "定妆",
    "三宫格",
    "三视图",
    "角色",
    "人物",
    "道具",
    "设定",
)


def load_font(size: int, bold: bool = True) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    """跨平台加载清晰的中英文粗体字体（Windows / macOS / Linux）。"""
    candidates = []
    if sys.platform == "win32":
        win_fonts = Path(os.environ.get("WINDIR", r"C:\Windows")) / "Fonts"
        if bold:
            candidates.extend([
                win_fonts / "msyhbd.ttc",
                win_fonts / "msyh.ttc",
                win_fonts / "simhei.ttf",
                win_fonts / "arialbd.ttf",
            ])
        else:
            candidates.extend([
                win_fonts / "msyh.ttc",
                win_fonts / "simhei.ttf",
                win_fonts / "arial.ttf",
            ])
    elif sys.platform == "darwin":
        candidates.extend([
            Path("/System/Library/Fonts/PingFang.ttc"),
            Path("/System/Library/Fonts/STHeiti Medium.ttc"),
            Path("/System/Library/Fonts/Helvetica.ttc"),
        ])
    else:
        candidates.extend([
            Path("/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"),
            Path("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"),
        ])

    for font_path in candidates:
        if font_path.exists():
            try:
                return ImageFont.truetype(str(font_path), size=size)
            except Exception:
                continue
    try:
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def sync_zc_assets_to_root(image_dir: Path) -> list[str]:
    """
    如果 `<图片文件夹>/zc` 存在，将其中尚未复制到 `<图片文件夹>` 根目录的图片自动同步一份到根目录，
    确保后续在 `_提示词.md` 中直接写文件名时 H3 Studio Pro 100% 能找到文件。
    返回所有源自 zc 目录的文件名集合。
    """
    zc_dir = image_dir / "zc"
    zc_names: list[str] = []
    if not zc_dir.exists() or not zc_dir.is_dir():
        return zc_names

    for f in sorted(zc_dir.iterdir()):
        if f.is_file() and f.suffix.lower() in IMAGE_EXTS:
            zc_names.append(f.name)
            target = image_dir / f.name
            if not target.exists():
                try:
                    shutil.copy2(f, target)
                except Exception as e:
                    print(f"[WARN] 复制 zc 资产图失败 {f.name}: {e}", file=sys.stderr)
    return zc_names


def natural_sort_key(path: Path, zc_set: set[str]) -> tuple:
    """
    排序规则：
      1. 纯数字/镜号开头的分镜图（如 000.png, 001 (1).png, 002.png, 1-1.png）按数字自然顺序排在前面；
      2. 非数字开头的补充镜头/道具图（如 Burlap_sack_..., Changing_shot_...）排在中间；
      3. 定妆三视图/角色资产图（含 zc 目录图片或文件名带 character/triptych 等关键词）排在资产组。
    """
    name = path.stem
    low = name.lower()
    is_asset_kw = (path.name in zc_set) or any(k in low for k in ASSET_KEYWORDS)

    # 匹配形如 "001", "001 (2)", "1-2", "panel_03" 的编号
    m = re.match(r"^(?:panel[_-]?)?(\d+)(?:[-_](\d+))?(?:\s*\((\d+)\))?$", name.strip(), re.I)
    if m and not is_asset_kw:
        main_num = int(m.group(1))
        sub_num = int(m.group(2)) if m.group(2) else 0
        paren_num = int(m.group(3)) if m.group(3) else 0
        return (0, main_num, sub_num, paren_num, low)

    # 开头带数字的其他分镜文件（如 "003_a"）
    m_lead = re.match(r"^(\d+)", name.strip())
    if m_lead and not is_asset_kw:
        parts = [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", name)]
        return (1, int(m_lead.group(1)), 0, 0, parts)

    if not is_asset_kw:
        parts = [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", name)]
        return (2, 0, 0, 0, parts)

    parts = [int(t) if t.isdigit() else t.lower() for t in re.split(r"(\d+)", name)]
    return (3, 0, 0, 0, parts)


def wrap_filename_lines(filename: str, max_chars_per_line: int, max_lines: int = 2) -> list[str]:
    """将文件名按行宽拆分为 1~2 行；若极端超长则保留首尾关键特征。"""
    if len(filename) <= max_chars_per_line:
        return [filename]
    total_cap = max_chars_per_line * max_lines
    if len(filename) > total_cap:
        keep_head = total_cap - 18
        filename = filename[:keep_head] + "…" + filename[-16:]
    lines = []
    for i in range(0, len(filename), max_chars_per_line):
        lines.append(filename[i : i + max_chars_per_line])
        if len(lines) >= max_lines:
            break
    return lines


def render_grid_page(
    items: list[dict],
    out_path: Path,
    cols: int,
    rows: int,
    cell_w: int,
    cell_h: int,
    header_h: int,
    page_title: str,
) -> None:
    """渲染单张宫格拼图页面，每格上方带黑底高亮文件名标签栏（不满整页时自动裁剪多余空行）。"""
    pad = 6
    top_banner_h = 44
    actual_rows = max(1, min(rows, (len(items) + cols - 1) // cols))
    canvas_w = cols * cell_w + (cols + 1) * pad
    canvas_h = top_banner_h + actual_rows * (cell_h + header_h) + (actual_rows + 1) * pad

    canvas = Image.new("RGB", (canvas_w, canvas_h), (15, 23, 42))
    draw = ImageDraw.Draw(canvas)

    font_banner = load_font(22, bold=True)
    font_idx = load_font(19, bold=True)
    font_name = load_font(17, bold=True)

    # 页面顶部总标题栏
    draw.rectangle([0, 0, canvas_w, top_banner_h], fill=(30, 41, 59))
    draw.text((14, 10), page_title, fill=(56, 189, 248), font=font_banner)

    max_chars = max(20, int((cell_w - 16) / 9.5))

    for slot, item in enumerate(items):
        r = slot // cols
        c = slot % cols
        x0 = pad + c * (cell_w + pad)
        y0 = top_banner_h + pad + r * (cell_h + header_h + pad)

        # 单元格外框与顶部标签栏底色
        draw.rectangle(
            [x0 - 1, y0 - 1, x0 + cell_w + 1, y0 + header_h + cell_h + 1],
            outline=(71, 85, 105),
            width=2,
        )
        draw.rectangle([x0, y0, x0 + cell_w, y0 + header_h], fill=(17, 24, 39))
        draw.line([x0, y0 + header_h, x0 + cell_w, y0 + header_h], fill=(245, 158, 11), width=2)

        # 第 1 行：[#序号] + 分类标签 + 原图尺寸
        badge = f"[#{item['index']:02d}] {item['category']} ({item['width']}×{item['height']})"
        draw.text((x0 + 8, y0 + 4), badge, fill=(251, 191, 36), font=font_idx)

        # 第 2~3 行：原文件名（白色高对比度）
        name_lines = wrap_filename_lines(item["filename"], max_chars_per_line=max_chars, max_lines=2)
        for ln_idx, ln_text in enumerate(name_lines):
            draw.text(
                (x0 + 8, y0 + 28 + ln_idx * 20),
                ln_text,
                fill=(255, 255, 255),
                font=font_name,
            )

        # 缩略图区域（等比居中缩放，绝不拉伸变形）
        img_box_y0 = y0 + header_h
        draw.rectangle([x0, img_box_y0, x0 + cell_w, img_box_y0 + cell_h], fill=(0, 0, 0))
        try:
            with Image.open(item["path"]) as im:
                im_rgb = im.convert("RGB")
                iw, ih = im_rgb.size
                scale = min(cell_w / iw, cell_h / ih)
                nw = max(1, int(iw * scale))
                nh = max(1, int(ih * scale))
                resized = im_rgb.resize((nw, nh), Image.Resampling.LANCZOS)
                paste_x = x0 + (cell_w - nw) // 2
                paste_y = img_box_y0 + (cell_h - nh) // 2
                canvas.paste(resized, (paste_x, paste_y))
        except Exception as e:
            draw.text((x0 + 12, img_box_y0 + 20), f"读取失败: {e}", fill=(248, 113, 113), font=font_name)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path, format="JPEG", quality=90, optimize=True)


def pack_storyboard_grids(
    image_dir: str | Path,
    grid_size: int = 12,
    force: bool = False,
) -> dict:
    """
    扫描 `<图片文件夹>`，生成宫格拼图与《图片索引清单.md》。
    参数：
      - image_dir: 生图部门提供的图片文件夹路径
      - grid_size: 竖版分镜图每页格数，支持 9 (3x3) 或 12 (4x3)，默认 12
      - force: 是否强制重新生成（默认若原图数量与修改时间未变则直接复用已有拼图）
    """
    img_dir = Path(image_dir).resolve()
    if not img_dir.exists() or not img_dir.is_dir():
        raise FileNotFoundError(f"找不到图片文件夹: {img_dir}")

    # 1. 自动把 zc 子文件夹里的定妆/资产图同步到根目录，避免跑视频找不到图
    zc_names = sync_zc_assets_to_root(img_dir)
    zc_set = set(zc_names)

    # 2. 收集根目录下的全部图片（自动跳过 _拼图预览 等子目录）
    raw_files = [
        f for f in img_dir.iterdir()
        if f.is_file() and f.suffix.lower() in IMAGE_EXTS and not f.name.startswith("_grid_")
    ]
    raw_files.sort(key=lambda p: natural_sort_key(p, zc_set))

    preview_dir = img_dir / PREVIEW_DIR_NAME
    preview_dir.mkdir(parents=True, exist_ok=True)
    meta_file = preview_dir / "pack_meta.json"
    index_md_file = preview_dir / "图片索引清单.md"

    # 计算当前图片集合签名，若未变化且非 force，直接秒回已有结果
    sig_items = [f"{f.name}:{f.stat().st_size}:{int(f.stat().st_mtime)}" for f in raw_files]
    signature = f"grid={grid_size}|count={len(raw_files)}|" + ";".join(sig_items)

    if not force and meta_file.exists() and index_md_file.exists():
        try:
            old_meta = json.loads(meta_file.read_text(encoding="utf-8"))
            if old_meta.get("signature") == signature:
                existing_grids = [Path(p) for p in old_meta.get("grid_files", []) if Path(p).exists()]
                if len(existing_grids) == len(old_meta.get("grid_files", [])) and existing_grids:
                    return old_meta
        except Exception:
            pass

    # 清理旧拼图
    for old_f in preview_dir.glob("grid_*.jpg"):
        try:
            old_f.unlink()
        except Exception:
            pass

    portrait_items: list[dict] = []
    landscape_items: list[dict] = []
    all_items: list[dict] = []

    for idx, f in enumerate(raw_files, start=1):
        try:
            with Image.open(f) as im:
                w, h = im.size
        except Exception:
            w, h = (0, 0)

        low_name = f.stem.lower()
        is_asset = (f.name in zc_set) or any(k in low_name for k in ASSET_KEYWORDS)
        is_landscape = w > h * 1.05

        if is_landscape:
            category = "横版定妆/资产" if is_asset else "横版参考图"
        else:
            category = "竖版定妆/道具" if is_asset else "分镜图"

        item = {
            "index": idx,
            "filename": f.name,
            "path": str(f),
            "width": w,
            "height": h,
            "category": category,
            "is_landscape": is_landscape,
            "grid_file": "",
        }
        all_items.append(item)
        if is_landscape:
            landscape_items.append(item)
        else:
            portrait_items.append(item)

    generated_grids: list[str] = []

    # 3. 渲染竖版分镜/道具拼图（默认 4x3=12宫格 或 3x3=9宫格）
    p_cols = 3 if grid_size == 9 else 4
    p_rows = 3
    p_per_page = p_cols * p_rows
    p_total_pages = max(1, (len(portrait_items) + p_per_page - 1) // p_per_page) if portrait_items else 0

    for page_idx in range(p_total_pages):
        chunk = portrait_items[page_idx * p_per_page : (page_idx + 1) * p_per_page]
        grid_name = f"grid_shots_{page_idx + 1:02d}.jpg"
        out_path = preview_dir / grid_name
        first_no = chunk[0]["index"]
        last_no = chunk[-1]["index"]
        title = (
            f"{img_dir.name} — 分镜拼图 {page_idx + 1}/{p_total_pages} "
            f"([#{first_no:02d}] ~ [#{last_no:02d}] · 共 {len(chunk)} 张)"
        )
        render_grid_page(
            items=chunk,
            out_path=out_path,
            cols=p_cols,
            rows=p_rows,
            cell_w=450,
            cell_h=800,
            header_h=72,
            page_title=title,
        )
        for it in chunk:
            it["grid_file"] = grid_name
        generated_grids.append(str(out_path))

    # 4. 渲染横版定妆三视图/资产拼图（2列×3行 = 6格横版，单格 960×540，人脸与服装极清）
    l_cols = 2
    l_rows = 3
    l_per_page = l_cols * l_rows
    l_total_pages = max(1, (len(landscape_items) + l_per_page - 1) // l_per_page) if landscape_items else 0

    for page_idx in range(l_total_pages):
        chunk = landscape_items[page_idx * l_per_page : (page_idx + 1) * l_per_page]
        grid_name = f"grid_assets_{page_idx + 1:02d}.jpg"
        out_path = preview_dir / grid_name
        first_no = chunk[0]["index"]
        last_no = chunk[-1]["index"]
        title = (
            f"{img_dir.name} — 定妆/横版资产拼图 {page_idx + 1}/{l_total_pages} "
            f"([#{first_no:02d}] ~ [#{last_no:02d}] · 共 {len(chunk)} 张)"
        )
        render_grid_page(
            items=chunk,
            out_path=out_path,
            cols=l_cols,
            rows=l_rows,
            cell_w=920,
            cell_h=518,
            header_h=72,
            page_title=title,
        )
        for it in chunk:
            it["grid_file"] = grid_name
        generated_grids.append(str(out_path))

    # 5. 生成《图片索引清单.md》（方便 AI 直接复制原文件名写入 `_提示词.md`）
    md_lines = [
        f"# 📑 图片索引清单 — `{img_dir.name}`",
        "",
        f"- **图片文件夹路径**：`{img_dir}`",
        f"- **拼图预览文件夹**：`{preview_dir}`",
        f"- **原图总数**：**{len(all_items)} 张**（竖版分镜/道具图 {len(portrait_items)} 张 + 横版定妆/资产图 {len(landscape_items)} 张）",
        f"- **合并后宫格图数量**：**{len(generated_grids)} 张**（AI 定稿与写提示词时只需读取这 {len(generated_grids)} 张拼图 + 本清单，严禁逐张读取原单图）",
        "",
        "## 一、合并后的宫格拼图列表（AI 直接用 `read_file` 读取以下文件）",
        "",
    ]
    for g_path in generated_grids:
        md_lines.append(f"- `{g_path}`")

    md_lines.extend([
        "",
        "## 二、原图序号与文件名精确对照表（写 `_提示词.md` 的 `图片：` 行时直接复制下表「原文件名」）",
        "",
        "| 序号 | 分类 | 原文件名（100% 精确，直接复制） | 分辨率 | 所在拼图 |",
        "| :--- | :--- | :--- | :--- | :--- |",
    ])
    for it in all_items:
        md_lines.append(
            f"| `[#{it['index']:02d}]` | {it['category']} | `{it['filename']}` | {it['width']}×{it['height']} | `{it['grid_file']}` |"
        )

    index_md_file.write_text("\n".join(md_lines) + "\n", encoding="utf-8")

    result = {
        "image_dir": str(img_dir),
        "preview_dir": str(preview_dir),
        "index_md": str(index_md_file),
        "total_images": len(all_items),
        "grid_count": len(generated_grids),
        "grid_files": generated_grids,
        "zc_synced_count": len(zc_names),
        "signature": signature,
    }
    meta_file.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    return result


def main() -> None:
    parser = argparse.ArgumentParser(
        description="将生图文件夹中的全部分镜图与定妆图合并为带【序号+原文件名】顶栏的宫格大图"
    )
    parser.add_argument("image_dir", help="生图部门给的图片文件夹路径")
    parser.add_argument(
        "--grid",
        type=int,
        choices=[9, 12],
        default=12,
        help="竖屏分镜图每张拼图的格数：12 (4列×3行，默认) 或 9 (3列×3行)",
    )
    parser.add_argument("--force", action="store_true", help="强制重新生成拼图")
    args = parser.parse_args()

    res = pack_storyboard_grids(args.image_dir, grid_size=args.grid, force=args.force)
    print(f"✅ 拼图完成！共 {res['total_images']} 张原图 -> 合并为 {res['grid_count']} 张宫格图")
    if res["zc_synced_count"]:
        print(f"🔄 已自动从 zc/ 子目录同步 {res['zc_synced_count']} 张定妆/资产图至图片文件夹根目录")
    print(f"📄 索引清单: {res['index_md']}")
    for idx, gp in enumerate(res["grid_files"], start=1):
        print(f"🖼️ 拼图 [{idx}/{res['grid_count']}]: {gp}")


if __name__ == "__main__":
    main()
