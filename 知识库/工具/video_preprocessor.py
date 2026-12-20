# -*- coding: utf-8 -*-
"""
本地零 Token 视频预处理引擎 (video_preprocessor.py)
职责：
1. 自动调用本地 FFmpeg 检测视频时长、切镜点（Scene Detection）；
2. 将全片按每秒 1 帧抽出并拼成带精确时间码的 6×6 网格联系表大图（Contact Sheet），让视觉 AI 用 1 张图的 Token 看完全片结构；
3. 对指定的高光秒数区间（如 00:34 - 00:38 爆点/微表情段）按每秒 4 帧（0.25s/帧）加密抽帧并拼成四连拍对比图，供显微镜级拆解与嵌入《可视化图文学习报告》。
"""

import os
import sys
import shutil
import subprocess
import argparse
from pathlib import Path


def get_ffmpeg_bin() -> str:
    if shutil.which("ffmpeg"):
        return "ffmpeg"
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return "ffmpeg"


def run_ffmpeg(cmd: list) -> bool:
    """运行本地 FFmpeg 命令（0 Token 消耗）"""
    if cmd and cmd[0] == "ffmpeg":
        cmd[0] = get_ffmpeg_bin()
    try:
        subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        return True
    except Exception as e:
        print(f"[错误] FFmpeg 执行失败: {e}")
        return False


def generate_overview_contact_sheet(video_path: str, out_dir: str, fps: float = 1.0, cols: int = 6, rows: int = 6):
    """
    第 1 步（粗筛省 Token）：每秒截 1 帧，自动印上时间码，拼成 6×6 网格大图
    """
    os.makedirs(out_dir, exist_ok=True)
    stem = Path(video_path).stem
    out_pattern = os.path.join(out_dir, f"{stem}_overview_grid_%02d.jpg")

    vf_filter = (
        f"fps={fps},"
        f"scale=360:-1,"
        f"drawtext=text='%{{pts\\:hms}}':x=8:y=8:fontsize=20:fontcolor=white:box=1:boxcolor=black@0.65,"
        f"tile={cols}x{rows}:margin=4:padding=4"
    )
    cmd = [
        "ffmpeg", "-y", "-i", video_path,
        "-vf", vf_filter,
        "-q:v", "3",
        out_pattern
    ]
    print(f"[1/2] 正在生成全片 {cols}x{rows} 时间码联系表大图 (0 Token)...")
    if run_ffmpeg(cmd):
        print(f"  ✅ 已输出至: {out_dir}")


def extract_highlight_strip(video_path: str, out_dir: str, start_sec: float, duration_sec: float, label: str = "highlight"):
    """
    第 2 步（高光显微镜）：只对关键 2~4 秒按每秒 4 帧（0.25s/帧）抽帧并拼成横排连拍图，嵌入给用户的学习报告
    """
    os.makedirs(out_dir, exist_ok=True)
    stem = Path(video_path).stem
    total_frames = max(4, min(12, int(duration_sec * 4)))
    out_file = os.path.join(out_dir, f"{stem}_{label}_{int(start_sec)}s_4fps_strip.jpg")

    vf_filter = (
        f"fps=4,"
        f"scale=420:-1,"
        f"drawtext=text='%{{pts\\:hms}}':x=10:y=10:fontsize=22:fontcolor=yellow:box=1:boxcolor=black@0.7,"
        f"tile=4x{max(1, (total_frames + 3) // 4)}:margin=6:padding=6"
    )
    cmd = [
        "ffmpeg", "-y",
        "-ss", str(start_sec),
        "-t", str(duration_sec),
        "-i", video_path,
        "-vf", vf_filter,
        "-frames:v", "1",
        "-q:v", "2",
        out_file
    ]
    print(f"[2/2] 正在生成高光段 [{start_sec}s ~ {start_sec + duration_sec}s] 每秒4帧显微镜连拍图...")
    if run_ffmpeg(cmd):
        print(f"  ✅ 高光连拍图已生成: {out_file}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="短剧参考视频零 Token 预处理工具")
    parser.add_argument("video", help="输入参考视频路径")
    parser.add_argument("--out", default=str(Path(__file__).resolve().parent.parent / "待审核" / "_frames"), help="截图输出目录（平时用 kb.py prep，不直接调用本脚本）")
    parser.add_argument("--highlight-start", type=float, default=None, help="高光段起始秒数（可选）")
    parser.add_argument("--highlight-dur", type=float, default=3.0, help="高光段持续秒数（默认3秒）")
    parser.add_argument("--label", default="burst", help="高光段标签名")
    args = parser.parse_args()

    generate_overview_contact_sheet(args.video, args.out)
    if args.highlight_start is not None:
        extract_highlight_strip(args.video, args.out, args.highlight_start, args.highlight_dur, args.label)
