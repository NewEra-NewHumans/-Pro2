# -*- coding: utf-8 -*-
"""
审片抽帧.py —— 一部剧跑完后，快速检查“段与段接不接得上、段内切镜跳不跳”。

用法（在 E:\\全套工作流 下运行）：
    python core/审片抽帧.py "D:\\动画\\11月份\\1125\\完成\\天使的麻袋"
    python core/审片抽帧.py "<成片文件夹>" --out "<输出文件夹>" --threshold 12

做什么：
1. 每段只取最新跑出来的那一版（1-2.mp4 / 1-2-1.mp4 / 1-2-2.mp4 里取修改时间最新的）。
2. 交界检查：上一段倒数 0.6 秒那帧 + 下一段第 0.6 秒那帧，并排拼在一起（首尾各 0.5 秒剪辑时会剪掉）。
   两帧构图太像（同景别同角度）时标“⚠ 可能跳”，并列出最像的 6 个交界供人工复核。
3. 段内切镜检查：自动找切点，切点前后 0.25 秒各一帧并排。
4. 输出：交界_01.jpg…、切镜_01.jpg…、审片清单.md（用了哪些版本、每段镜头数、全片平均镜长、可能跳的交界）。

只读成片，不改任何文件。需要本机 ffmpeg（或 pip install imageio-ffmpeg）；拼图和自动标“可能跳”需要 Pillow（pip install pillow），
没有 Pillow 时只抽单帧，不拼图。
"""
from __future__ import annotations

import argparse
import re
import shutil
import subprocess
import sys
from pathlib import Path

SEG_RE = re.compile(r"^(\d+)-(\d+)([a-zA-Z]?)(?:-(\d+))?$")


def ffmpeg_bin() -> str:
    if shutil.which("ffmpeg"):
        return "ffmpeg"
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        print("找不到 ffmpeg。请安装 ffmpeg，或运行：pip install imageio-ffmpeg")
        sys.exit(1)


FF = ffmpeg_bin()


def run(cmd: list[str]) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                          text=True, encoding="utf-8", errors="ignore")


def duration(video: Path) -> float:
    out = run([FF, "-hide_banner", "-i", str(video)]).stderr
    m = re.search(r"Duration:\s*(\d+):(\d+):([\d.]+)", out)
    if not m:
        return 0.0
    h, mi, s = m.groups()
    return int(h) * 3600 + int(mi) * 60 + float(s)


def cut_points(video: Path, scene: float = 0.3) -> list[float]:
    out = run([FF, "-hide_banner", "-i", str(video), "-vf",
               f"select='gt(scene,{scene})',showinfo", "-an", "-f", "null", "-"]).stderr
    return [float(x) for x in re.findall(r"pts_time:([\d.]+)", out)]


def grab(video: Path, t: float, dst: Path, width: int = 240) -> bool:
    r = run([FF, "-v", "error", "-y", "-ss", f"{max(0.0, t):.3f}", "-i", str(video),
             "-frames:v", "1", "-vf", f"scale={width}:-2", str(dst)])
    return r.returncode == 0 and dst.exists()


def pick_latest(folder: Path) -> list[tuple[str, Path]]:
    best: dict[tuple, tuple[float, Path, str]] = {}
    for f in folder.glob("*.mp4"):
        m = SEG_RE.match(f.stem)
        if not m:
            continue
        sc, sg, ab, _ = m.groups()
        key = (int(sc), int(sg), ab.lower())
        seg = f"{sc}-{sg}{ab}"
        mt = f.stat().st_mtime
        if key not in best or mt > best[key][0]:
            best[key] = (mt, f, seg)
    return [(best[k][2], best[k][1]) for k in sorted(best)]


def try_pil():
    try:
        from PIL import Image, ImageDraw, ImageChops, ImageStat  # noqa: F401
        return True
    except Exception:
        return False


HAS_PIL = try_pil()


def similarity(a: Path, b: Path) -> float:
    """两帧构图有多像：缩成 12x21 灰度、去掉亮度差后算相关系数（-1～1，越大越像）。
    26.11.26 用《天使的麻袋》校准：已知会跳的交界在 0.15–0.33，正常交界多在 0.10 以下。"""
    from PIL import Image
    def vec(p):
        im = Image.open(p).convert("L").resize((12, 21))
        v = list(im.get_flattened_data()) if hasattr(im, "get_flattened_data") else list(im.getdata())
        mu = sum(v) / len(v)
        sd = (sum((x - mu) ** 2 for x in v) / len(v)) ** 0.5 or 1.0
        return [(x - mu) / sd for x in v]
    va, vb = vec(a), vec(b)
    return sum(x * y for x, y in zip(va, vb)) / len(va)


def pair_image(a: Path, b: Path, label: str, warn: bool, dst: Path):
    from PIL import Image, ImageDraw
    ia, ib = Image.open(a).convert("RGB"), Image.open(b).convert("RGB")
    h = max(ia.height, ib.height)
    canvas = Image.new("RGB", (ia.width + ib.width + 6, h + 28), (20, 20, 20))
    canvas.paste(ia, (0, 28))
    canvas.paste(ib, (ia.width + 6, 28))
    d = ImageDraw.Draw(canvas)
    d.text((6, 7), label, fill=(255, 80, 80) if warn else (255, 230, 0))
    canvas.save(dst, quality=88)


def sheet(images: list[Path], dst: Path, cols: int = 4):
    from PIL import Image
    ims = [Image.open(p).convert("RGB") for p in images]
    w = max(i.width for i in ims)
    h = max(i.height for i in ims)
    rows = (len(ims) + cols - 1) // cols
    canvas = Image.new("RGB", (cols * (w + 8), rows * (h + 8)), (0, 0, 0))
    for n, im in enumerate(ims):
        canvas.paste(im, ((n % cols) * (w + 8), (n // cols) * (h + 8)))
    canvas.save(dst, quality=85)


def main():
    ap = argparse.ArgumentParser(description="审片抽帧：交界帧 + 段内切镜帧联系表")
    ap.add_argument("folder", help="成片文件夹，例如 D:\\动画\\...\\完成\\天使的麻袋")
    ap.add_argument("--out", help="输出文件夹（默认：成片文件夹\\_审片抽帧）")
    ap.add_argument("--threshold", type=float, default=0.12,
                    help="交界两帧构图相似度高于这个值就标“可能跳”（默认 0.12，越小越严）")
    ap.add_argument("--scene", type=float, default=0.3, help="切镜检测灵敏度（默认 0.3）")
    args = ap.parse_args()

    folder = Path(args.folder)
    if not folder.is_dir():
        print(f"找不到文件夹：{folder}")
        sys.exit(1)
    out = Path(args.out) if args.out else folder / "_审片抽帧"
    frames = out / "_帧"
    frames.mkdir(parents=True, exist_ok=True)

    segs = pick_latest(folder)
    if not segs:
        print("文件夹里没有 1-1.mp4 这种命名的片段。")
        sys.exit(1)

    info = []  # (seg, file, dur, cuts)
    for seg, f in segs:
        d = duration(f)
        c = cut_points(f, args.scene)
        info.append((seg, f, d, c))
        print(f"{seg:>6}  {f.name:<16} {d:5.1f}s  {len(c) + 1} 镜")

    # ---- 交界
    pairs, warns, ranked = [], [], []
    for i in range(len(info) - 1):
        s1, f1, d1, _ = info[i]
        s2, f2, _, _ = info[i + 1]
        a, b = frames / f"end_{s1}.jpg", frames / f"start_{s2}.jpg"
        if not (grab(f1, d1 - 0.6, a) and grab(f2, 0.6, b)):
            continue
        if HAS_PIL:
            sim = similarity(a, b)
            warn = sim > args.threshold
            label = f"{s1} end -> {s2} start   sim {sim:.2f}" + ("   !! JUMP?" if warn else "")
            ranked.append((sim, s1, s2))
            if warn:
                warns.append((s1, s2, sim))
            p = frames / f"pair_{i:02d}.jpg"
            pair_image(a, b, label, warn, p)
            pairs.append(p)

    # ---- 段内切镜
    cut_pairs = []
    for seg, f, d, cuts in info:
        for k, t in enumerate(cuts, 1):
            a, b = frames / f"c_{seg}_{k}a.jpg", frames / f"c_{seg}_{k}b.jpg"
            if grab(f, t - 0.25, a, 200) and grab(f, t + 0.25, b, 200) and HAS_PIL:
                p = frames / f"cut_{seg}_{k}.jpg"
                pair_image(a, b, f"{seg} cut{k} @{t:.1f}s", False, p)
                cut_pairs.append(p)

    sheets = []
    if HAS_PIL:
        for n in range(0, len(pairs), 8):
            dst = out / f"交界_{n // 8 + 1:02d}.jpg"
            sheet(pairs[n:n + 8], dst, cols=4)
            sheets.append(dst.name)
        for n in range(0, len(cut_pairs), 12):
            dst = out / f"切镜_{n // 12 + 1:02d}.jpg"
            sheet(cut_pairs[n:n + 12], dst, cols=4)
            sheets.append(dst.name)

    # ---- 清单
    shots = sum(len(c) + 1 for *_, c in info)
    usable = sum(max(0.0, d - 1.0) for _, _, d, _ in info)  # 首尾各 0.5 秒剪掉
    lines = [f"# 审片清单 · {folder.name}", "",
             f"- 片段 {len(info)} 段，镜头约 {shots} 个；剪掉首尾空白后约 {usable:.0f} 秒，"
             f"平均镜长约 **{usable / max(shots, 1):.2f} 秒**（目标 2.5–3.2 秒）", ""]
    if warns:
        lines += ["## ⚠ 可能跳的交界（两边画面太像，同景别同角度）", ""]
        lines += [f"- {a} → {b}（相似度 {d:.2f}）" for a, b, d in warns]
        lines += ["", "改法：按 craft.md「段间交界对照表」，一边换景别（差 1 档以上）或换角度（30° 以上）。", ""]
    elif HAS_PIL:
        lines += ["没有发现画面太像的交界。", ""]
    if ranked:
        top = sorted(ranked, reverse=True)[:6]
        lines += ["## 最像的 6 个交界（自动判断只看构图，不看状态；这几个请肉眼再看一遍）", ""]
        lines += [f"- {a} → {b}（{d:.2f}）" for d, a, b in top]
        lines += ["", "肉眼还要看：道具状态（开没开、在谁手里）、姿势（站/跪/坐）、哭到几分，交界两边是否一致。", ""]
    lines += ["## 用了哪些版本", "", "| 段 | 文件 | 时长 | 镜头数 |", "|---|---|---|---|"]
    lines += [f"| {s} | {f.name} | {d:.1f}s | {len(c) + 1} |" for s, f, d, c in info]
    if sheets:
        lines += ["", "## 联系表", ""] + [f"- {x}" for x in sheets]
    else:
        lines += ["", "没装 Pillow，只抽了单帧（在 _帧 文件夹）。pip install pillow 后可自动拼图和标可能跳。"]
    (out / "审片清单.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"\n完成：{out}")
    if warns:
        print(f"可能跳的交界 {len(warns)} 处，见 审片清单.md")


if __name__ == "__main__":
    main()
