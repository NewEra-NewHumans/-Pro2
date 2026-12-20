# -*- coding: utf-8 -*-
"""
对话包生成器（make_chat_pack.py）

给"只有网页聊天、读不到文件夹"的 AI（网页版千问、DeepSeek、ChatGPT 等）用：
把某个岗位卡 + 它「必读文件」里列的文件 + 这部剧的相关文件，打成一个 .md，
用户上传这一个文件，AI 就能照岗位卡干活。

用法：
    python core/make_chat_pack.py <岗位代号> [--drama 剧名] [--images 图片文件夹] [--files 额外文件 ...] [--out 输出路径]
    python core/make_chat_pack.py --list

例：
    python core/make_chat_pack.py dinggao --drama 金蛋
    python core/make_chat_pack.py tishici --drama 金蛋 --files "workspace_data/scripts_md/02_定稿/金蛋_生成版定稿.md"

只读不改；输出默认放在 .runtime/对话包/。
"""
from __future__ import annotations

import argparse
import re
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CARD_DIR = ROOT / ".agents" / "subagents"
NOT_CARDS = {"README.md", "平台调用附录.md"}
WARN_CHARS = 150_000  # 超过这个字数，很多网页模型会读不完

# 岗位卡里这几节列出的文件会被打进包：第 2 节「必读文件」、第 7 节「不能运行命令时」
PACK_SECTIONS = ("2.", "7.")
PATH_RE = re.compile(r"`([^`\n]+?\.md)`")


def list_cards() -> list[str]:
    return sorted(p.stem for p in CARD_DIR.glob("*.md") if p.name not in NOT_CARDS)


def card_sections(text: str) -> dict[str, str]:
    """按 '## N. 标题' 切分岗位卡。"""
    out, cur, buf = {}, None, []
    for line in text.splitlines():
        m = re.match(r"^##\s+(\d+\.)", line)
        if m:
            if cur:
                out[cur] = "\n".join(buf)
            cur, buf = m.group(1), []
        elif cur:
            buf.append(line)
    if cur:
        out[cur] = "\n".join(buf)
    return out


def wanted_paths(card_text: str, drama: str | None, images: str | None = None) -> tuple[list[str], list[str]]:
    """返回（可以打包的相对路径，需要用户另外提供的路径）。"""
    secs = card_sections(card_text)
    found, need = [], []
    for key in PACK_SECTIONS:
        for raw in PATH_RE.findall(secs.get(key, "")):
            p = raw.strip()
            if drama:
                p = p.replace("<剧名>", drama).replace("<定稿剧名>", drama)
            if images:
                p = p.replace("<图片文件夹>", images.rstrip("/\\"))
            if "<类别>" in p or "<编号>" in p:
                continue  # 知识库单张卡：按需查，不整库打包
            if "<" in p:
                need.append(p)
            elif p not in found:
                found.append(p)
    return found, need


def drama_files(drama: str) -> list[str]:
    """workspace_data/scripts_md 下文件名以「剧名_」开头的 .md。"""
    base = ROOT / "workspace_data" / "scripts_md"
    if not base.is_dir():
        return []
    return [str(p.relative_to(ROOT)).replace("\\", "/")
            for p in sorted(base.rglob(f"{drama}_*.md"))]


def drama_section(text: str, drama: str) -> str | None:
    """从《剧目档案》里只取标题含剧名的那一节。"""
    for level in ("###", "##"):
        parts = re.split(rf"(?m)^(?={level}\s)", text)
        hits = [p for p in parts if p.startswith(level + " ") and drama in p.splitlines()[0]]
        if hits:
            return "\n".join(hits).strip()
    return None


def read(rel: str) -> str | None:
    p = ROOT / rel
    if not p.is_file():
        return None
    return p.read_text(encoding="utf-8", errors="replace")


def build(code: str, drama: str | None, extra: list[str], images: str | None = None) -> tuple[str, list[str], list[str]]:
    card_rel = f".agents/subagents/{code}.md"
    card = read(card_rel)
    if card is None:
        raise SystemExit(f"找不到岗位卡 {card_rel}。可用的岗位：{', '.join(list_cards())}")

    paths, need = wanted_paths(card, drama, images)
    if drama:
        paths += [p for p in drama_files(drama) if p not in paths]
    for e in extra:
        rel = str(Path(e).resolve().relative_to(ROOT)) if Path(e).is_absolute() else e
        rel = rel.replace("\\", "/")
        if rel not in paths:
            paths.append(rel)

    missing, blocks = [], []
    for rel in paths:
        txt = read(rel)
        if txt is None:
            missing.append(rel)
            continue
        if drama and rel.endswith("记忆库/剧目档案.md"):
            sec = drama_section(txt, drama)
            if sec:
                txt = sec
        blocks.append(f"\n\n---\n\n## 📄 文件：`{rel}`\n\n{txt.strip()}\n")

    ver = (read("VERSION") or "").strip()
    head = f"""# 对话包：{code}{'｜' + drama if drama else ''}

> 由 `core/make_chat_pack.py` 生成｜工作流版本 {ver}｜{datetime.now():%Y-%m-%d %H:%M}

## 给 AI 的说明（先读）

你现在读不到用户电脑上的文件夹，所以用户把需要的文件都打进了这一个包里。
1. 你的岗位就是下面「岗位卡」写的那个岗位，严格照岗位卡做；本包里的文件就是岗位卡「必读文件」里列的那些。
2. 你不能运行命令：遇到要运行命令的步骤，照岗位卡第 7 节「不能运行命令时」做，并在回复里写明哪些命令需要用户自己运行。
3. 岗位卡第 5 节要求"写进文件"的内容，你写在回复里，并在每一份内容前标明「请保存为：<文件路径>」，用户会自己存。
4. 岗位卡里提到、但本包没有的文件，见末尾「本包缺少的文件」；需要时请用户补发，不要凭空编造内容。
"""
    out = head + f"\n\n---\n\n## 🪪 岗位卡：`{card_rel}`\n\n{card.strip()}\n" + "".join(blocks)
    tail = []
    if need or missing:
        tail.append("\n\n---\n\n## 本包缺少的文件\n")
        for p in need:
            tail.append(f"- `{p}`（路径里有占位符，请用户补发；图片请直接上传）")
        for p in missing:
            tail.append(f"- `{p}`（用户电脑上没有这个文件）")
    return out + "\n".join(tail) + "\n", need, missing


def main() -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description="把岗位卡和它要读的文件打成一个对话包，给只能网页聊天的 AI 用。")
    ap.add_argument("code", nargs="?", help="岗位代号，如 dinggao")
    ap.add_argument("--drama", help="剧名（替换岗位卡里的 <剧名>，并带上这部剧的剧本文件）")
    ap.add_argument("--files", nargs="*", default=[], help="额外要带的文件（相对本文件夹）")
    ap.add_argument("--images", help="图片文件夹路径（替换岗位卡里的 <图片文件夹>，带上它的 _拼图预览/图片索引清单.md；拼图图片仍需手动上传）")
    ap.add_argument("--out", help="输出路径，默认 .runtime/对话包/<代号>_<剧名>_对话包.md")
    ap.add_argument("--list", action="store_true", help="列出所有岗位代号")
    a = ap.parse_args()

    if a.list or not a.code:
        print("可用的岗位：", ", ".join(list_cards()))
        return

    text, need, missing = build(a.code, a.drama, a.files, a.images)
    out = Path(a.out) if a.out else ROOT / ".runtime" / "对话包" / f"{a.code}_{a.drama or '通用'}_对话包.md"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(text, encoding="utf-8")

    print(f"已生成：{out}")
    print(f"字数：{len(text):,}")
    if len(text) > WARN_CHARS:
        print(f"⚠️ 超过 {WARN_CHARS:,} 字，部分网页模型可能读不完；可以去掉 --drama 里不需要的文件，或换上下文更大的模型。")
    if need:
        print("需要另外提供：", "；".join(need))
    if missing:
        print("电脑上没有：", "；".join(missing))


if __name__ == "__main__":
    main()
