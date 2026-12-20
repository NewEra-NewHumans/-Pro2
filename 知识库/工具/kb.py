# -*- coding: utf-8 -*-
"""
短剧知识库工具 kb.py（26.11.09）

只用 Python 标准库；装了 Ollama 和向量模型（默认 bge-m3）时自动加上语义搜索。

常用命令（在 E:\\全套工作流 下运行）：
  python 知识库/工具/kb.py search "雨夜 父子 对峙 哭戏"        搜最相关的 5 张卡（一行一张，省 token）
  python 知识库/工具/kb.py search "离别 孤独" -k 8 --cat 构图机位
  python 知识库/工具/kb.py search "..." --full                 前 3 张直接输出全文
  python 知识库/工具/kb.py show CUT-SMT-020 ACT-SAD-004         输出指定卡片全文
  python 知识库/工具/kb.py build [--embed]                     重建索引和《卡片总表》（--embed 同时建语义向量）
  python 知识库/工具/kb.py inbox                               看待拆解的视频和待审核的片子
  python 知识库/工具/kb.py prep [视频] [--at 秒 --dur 秒]       抽联系表 / 高光连拍，生成档案与审核单模板
  python 知识库/工具/kb.py approve <片名> [--all]               审核单里打勾的卡入库
  python 知识库/工具/kb.py stats                               统计每张卡在定稿里用了几次、对应段落返工几次
  python 知识库/工具/kb.py lint                                检查卡片格式、标签、编号
  python 知识库/工具/kb.py err --core                          转提示词前看：✅ 硬规则全文 + 其余条目一行症状
  python 知识库/工具/kb.py err "三只手 抱书" [--full]           按症状搜错误库（一行一条）
  python 知识库/工具/kb.py err P-02 S-10                        输出指定错误条目全文
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import shutil
import sys
import urllib.request
from collections import Counter, defaultdict
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

TOOLS = Path(__file__).resolve().parent
KB = TOOLS.parent
ROOT = KB.parent
CARDS = KB / "卡片"
FILMS = KB / "片库"
INBOX = KB / "待拆解"
REVIEW = KB / "待审核"
IDX = KB / "_索引"
STANDARD = KB / "拆解入库标准.md"
ERROR_DB = ROOT / ".agents" / "skills" / "short-drama-script" / "references" / "error-db.md"
ERR_ID_RE = re.compile(r"^[PSACK]-\d{2}$")

CATEGORY_DIR = {
    "钩子": "钩子", "节奏结构": "节奏结构", "表演": "表演", "动作拆解": "动作拆解",
    "运镜爆点": "运镜爆点", "构图机位": "构图机位", "转场衔接": "转场衔接", "空镜插入": "空镜插入",
    "光色氛围": "光色氛围", "造型场景": "造型场景", "生成写法": "生成写法",
}
REQUIRED = ["id", "类别", "名称", "适用", "标签", "难度", "来源", "状态"]
ID_RE = re.compile(r"\b([A-Z]{2,4}-[A-Z0-9]{2,4}-\d{3})\b")
EMBED_MODEL = os.environ.get("KB_EMBED_MODEL", "bge-m3")
OLLAMA = os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434").rstrip("/")
VIDEO_EXT = {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"}


# ---------------------------------------------------------------- 卡片读写
def parse_card(path: Path) -> dict | None:
    text = path.read_text(encoding="utf-8")
    m = re.match(r"^---\s*\n(.*?)\n---\s*\n?(.*)$", text, re.S)
    if not m:
        return None
    meta = {}
    for line in m.group(1).splitlines():
        if ":" in line:
            k, v = line.split(":", 1)
            meta[k.strip()] = v.strip()
    meta["正文"] = m.group(2).strip()
    meta["标签列表"] = [t.strip() for t in re.split(r"[,，、]", meta.get("标签", "")) if t.strip()]
    meta["路径"] = str(path.relative_to(KB)).replace("\\", "/")
    return meta


def write_card(path: Path, c: dict) -> None:
    head = "\n".join(f"{k}: {c.get(k, '')}" for k in REQUIRED)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f"---\n{head}\n---\n{c['正文'].strip()}\n", encoding="utf-8")


def load_cards() -> list[dict]:
    out = []
    for p in sorted(CARDS.rglob("*.md")):
        c = parse_card(p)
        if c and c.get("id"):
            out.append(c)
    return out


def load_vocab() -> set[str]:
    if not STANDARD.exists():
        return set()
    t = STANDARD.read_text(encoding="utf-8")
    sec = t.split("### 4.4", 1)[-1].split("\n## ", 1)[0]
    words = set()
    for line in sec.splitlines():
        if line.startswith("- **") and "**：" in line:
            words.update(w.strip() for w in line.split("**：", 1)[1].split(",") if w.strip())
    return words


# ---------------------------------------------------------------- 检索
def tokens(text: str) -> list[str]:
    text = text.lower()
    out = re.findall(r"[a-z0-9]+", text)
    for run in re.findall(r"[\u4e00-\u9fff]+", text):
        out.extend(run[i:i + 2] for i in range(len(run) - 1))
        if len(run) == 1:
            out.append(run)
    return out


def card_fields(c: dict) -> dict[str, list[str]]:
    body = re.sub(r"`[^`]*`", " ", c.get("正文", ""))  # 英文固定句不参与中文检索
    name_chars = re.findall(r"[\u4e00-\u9fff]", c.get("名称", ""))
    tag_chars = re.findall(r"[\u4e00-\u9fff]", " ".join(c["标签列表"]))
    return {
        "名称": (tokens(c.get("名称", "")) + name_chars) * 3,
        "标签": (tokens(" ".join(c["标签列表"])) + c["标签列表"] + tag_chars) * 3,
        "适用": tokens(c.get("适用", "")) * 2,
        "正文": tokens(body),
        "类别": tokens(c.get("类别", "")),
    }


def bm25(cards: list[dict], query: str) -> list[float]:
    docs = [sum(card_fields(c).values(), []) for c in cards]
    q = tokens(query) + [w for w in re.split(r"\s+", query) if w]
    n = len(docs)
    avg = sum(len(d) for d in docs) / max(n, 1)
    df = Counter()
    for d in docs:
        df.update(set(d))
    scores = []
    for d in docs:
        tf = Counter(d)
        s = 0.0
        for t in q:
            if t not in tf:
                continue
            idf = math.log(1 + (n - df[t] + 0.5) / (df[t] + 0.5))
            s += idf * tf[t] * 2.2 / (tf[t] + 1.2 * (0.25 + 0.75 * len(d) / avg))
        scores.append(s)
    return scores


def ollama_embed(texts: list[str], timeout: int = 120) -> list[list[float]] | None:
    try:
        req = urllib.request.Request(f"{OLLAMA}/api/embed",
                                     data=json.dumps({"model": EMBED_MODEL, "input": texts}).encode(),
                                     headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read())["embeddings"]
    except urllib.error.HTTPError:
        pass
    except Exception:
        return None
    try:
        out = []
        for t in texts:
            req = urllib.request.Request(f"{OLLAMA}/api/embeddings",
                                         data=json.dumps({"model": EMBED_MODEL, "prompt": t}).encode(),
                                         headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                out.append(json.loads(r.read())["embedding"])
        return out
    except Exception:
        return None


def embed_text(c: dict) -> str:
    return f"{c.get('名称','')}。{c.get('适用','')}。{c.get('标签','')}。{re.sub(r'`[^`]*`', '', c.get('正文',''))[:600]}"


def cosine(a, b) -> float:
    na = math.sqrt(sum(x * x for x in a)) or 1.0
    nb = math.sqrt(sum(x * x for x in b)) or 1.0
    return sum(x * y for x, y in zip(a, b)) / (na * nb)


def load_effect() -> dict:
    p = IDX / "效果.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def search(query: str, k: int = 5, cat: str | None = None) -> list[tuple[float, dict]]:
    cards = [c for c in load_cards() if c.get("状态") != "停用" and (not cat or c.get("类别") == cat)]
    if not cards:
        return []
    lex = bm25(cards, query)
    top = max(lex) or 1.0
    lex = [s / top for s in lex]
    final = lex[:]
    vec_file = IDX / "向量.json"
    if vec_file.exists():
        vecs = json.loads(vec_file.read_text(encoding="utf-8"))
        qv = ollama_embed([query], timeout=8)
        if qv:
            for i, c in enumerate(cards):
                v = vecs.get(c["id"])
                if v:
                    final[i] = 0.45 * lex[i] + 0.55 * max(0.0, cosine(qv[0], v))
    eff = load_effect()
    for i, c in enumerate(cards):
        if c.get("状态", "").startswith("✅"):
            final[i] *= 1.05
        e = eff.get(c["id"])
        if e and e.get("用") and e.get("返工", 0) / e["用"] > 0.5:
            final[i] *= 0.9
    ranked = sorted(zip(final, cards), key=lambda x: -x[0])
    return [(s, c) for s, c in ranked[:k] if s > 0]


def one_line(c: dict, eff: dict) -> str:
    m = re.search(r"\*\*做法\*\*[:：]\s*(.+)", c.get("正文", ""))
    gist = (m.group(1) if m else c.get("正文", "")).replace("\n", " ")
    gist = re.sub(r"\*\*", "", gist)[:60]
    e = eff.get(c["id"], {})
    use = f"｜用{e.get('用',0)}返{e.get('返工',0)}" if e else ""
    return f"{c['id']}｜{c.get('名称','')}｜{c.get('难度','')}{use}｜{gist}…  ({c['路径']})"


# ---------------------------------------------------------------- 索引
def build(embed: bool = False) -> None:
    cards = load_cards()
    IDX.mkdir(parents=True, exist_ok=True)
    slim = [{k: c.get(k) for k in ("id", "类别", "名称", "适用", "标签", "难度", "来源", "状态", "路径")} for c in cards]
    (IDX / "cards.json").write_text(json.dumps(slim, ensure_ascii=False, indent=1), encoding="utf-8")
    eff = load_effect()
    lines = ["# 卡片总表（自动生成，勿手改）", "",
             f"共 {len(cards)} 张。搜索：`python 知识库/工具/kb.py search \"场面 情绪 手法\"`", ""]
    by = defaultdict(list)
    for c in cards:
        by[c.get("类别", "其他")].append(c)
    for cat in CATEGORY_DIR:
        if cat not in by:
            continue
        lines += [f"## {cat}（{len(by[cat])}）", "", "| ID | 名称 | 标签 | 难度 | 状态 | 用/返工 |", "|---|---|---|---|---|---|"]
        for c in by[cat]:
            e = eff.get(c["id"], {})
            lines.append(f"| {c['id']} | {c.get('名称','')} | {c.get('标签','')} | {c.get('难度','')} | {c.get('状态','')} | {e.get('用','')}/{e.get('返工','')} |")
        lines.append("")
    (KB / "卡片总表.md").write_text("\n".join(lines), encoding="utf-8")
    films = defaultdict(list)
    for c in cards:
        for f in set(re.findall(r"《([^》]+)》", c.get("来源", ""))) or {"通用规律"}:
            films[f].append(c["id"])
    reports = sorted(p.name for p in (FILMS / "原始报告").glob("*.md")) if (FILMS / "原始报告").exists() else []
    fl = ["# 片目（自动生成，勿手改）", "", "每部参考片出了哪些卡；原始拆解报告在 `原始报告/`（只在需要追溯原片时才读）。", "",
          "| 参考片 | 卡数 | 原始报告 | 卡片 |", "|---|---|---|---|"]
    for f, ids in sorted(films.items()):
        num = re.match(r"参考片(\d+)", f)
        key = f.split("·")[-1][:4]
        reps = [r for r in reports if (num and (f"报告{num.group(1)}" in r or f"参考片{num.group(1)}" in r)) or (len(key) == 4 and key in r)]
        fl.append(f"| {f} | {len(ids)} | {'<br>'.join(reps)} | {' '.join(sorted(ids))} |")
    FILMS.mkdir(exist_ok=True)
    (FILMS / "片目.md").write_text("\n".join(fl) + "\n", encoding="utf-8")
    msg = f"索引已重建：{len(cards)} 张卡"
    vec_file = IDX / "向量.json"
    if embed or vec_file.exists():
        old = json.loads(vec_file.read_text(encoding="utf-8")) if vec_file.exists() else {}
        sig_file = IDX / "向量签名.json"
        sig = json.loads(sig_file.read_text(encoding="utf-8")) if sig_file.exists() else {}
        todo = [c for c in cards if c["id"] not in old or sig.get(c["id"]) != hashlib.md5(embed_text(c).encode('utf-8')).hexdigest()[:12]]
        if todo:
            vs = ollama_embed([embed_text(c) for c in todo])
            if vs:
                for c, v in zip(todo, vs):
                    old[c["id"]] = [round(x, 5) for x in v]
                    sig[c["id"]] = hashlib.md5(embed_text(c).encode('utf-8')).hexdigest()[:12]
                msg += f"；语义向量更新 {len(todo)} 张（模型 {EMBED_MODEL}）"
            else:
                msg += f"；⚠ 连不上 Ollama 或没有 {EMBED_MODEL} 模型，只用关键词搜索（ollama pull {EMBED_MODEL} 后再 build --embed）"
        ids = {c["id"] for c in cards}
        old = {k: v for k, v in old.items() if k in ids}
        vec_file.write_text(json.dumps(old), encoding="utf-8")
        sig_file.write_text(json.dumps(sig), encoding="utf-8")
    print(msg)


# ---------------------------------------------------------------- 入库流程
def inbox() -> None:
    vids = [p for p in INBOX.glob("*") if p.suffix.lower() in VIDEO_EXT] if INBOX.exists() else []
    print(f"待拆解视频 {len(vids)} 个：")
    for v in vids:
        state = "已预处理" if (REVIEW / v.stem).exists() else "未处理"
        print(f"  - {v.name}（{state}）")
    rv = [d for d in REVIEW.glob("*") if d.is_dir()] if REVIEW.exists() else []
    print(f"待审核 {len(rv)} 部：")
    for d in rv:
        n = len(list((d / "卡片").glob("*.md")))
        checked = 0
        if (d / "审核单.md").exists():
            checked = len(re.findall(r"- \[[xX]\]", (d / "审核单.md").read_text(encoding="utf-8")))
        print(f"  - {d.name}：草稿卡 {n} 张，已勾 {checked} 张")


def prep(video: str | None, at: float | None, dur: float) -> None:
    sys.path.insert(0, str(TOOLS))
    import video_preprocessor as vp
    targets = [Path(video)] if video else [p for p in INBOX.glob("*") if p.suffix.lower() in VIDEO_EXT]
    if not targets:
        print(f"没有视频。把参考视频放进 {INBOX} 再运行。")
        return
    for v in targets:
        d = REVIEW / v.stem
        frames = d / "帧"
        frames.mkdir(parents=True, exist_ok=True)
        (d / "卡片").mkdir(exist_ok=True)
        if at is None:
            vp.generate_overview_contact_sheet(str(v), str(frames))
        else:
            vp.extract_highlight_strip(str(v), str(frames), at, dur, f"at{int(at)}")
        if not (d / "档案.md").exists():
            tpl = STANDARD.read_text(encoding="utf-8").split("```markdown", 1)[1].split("```", 1)[0]
            (d / "档案.md").write_text(tpl.replace("《片名》", f"《{v.stem}》").strip() + "\n", encoding="utf-8")
        if not (d / "审核单.md").exists():
            (d / "审核单.md").write_text(
                f"# 《{v.stem}》审核单\n\n要入库的打 [x]，然后运行：python 知识库/工具/kb.py approve {v.stem}\n\n", encoding="utf-8")
        print(f"✅ {v.name} → {d}")
    print("下一步：AI 按《拆解入库标准》看 帧/ 里的联系表，写 档案.md、卡片/*.md（草稿编号如 CUT-SMT-N01）、审核单.md。")


def similarity(a: str, b: str) -> float:
    sa, sb = set(tokens(a)), set(tokens(b))
    return len(sa & sb) / max(1, len(sa | sb))


def next_id(prefix: str, existing: set[str]) -> str:
    nums = [int(i.rsplit("-", 1)[1]) for i in existing if i.startswith(prefix + "-") and i.rsplit("-", 1)[1].isdigit()]
    return f"{prefix}-{(max(nums) + 1) if nums else 1:03d}"


def approve(name: str, all_cards: bool) -> None:
    d = REVIEW / name
    if not d.exists():
        sys.exit(f"找不到 {d}")
    sheet = (d / "审核单.md").read_text(encoding="utf-8") if (d / "审核单.md").exists() else ""
    drafts = {}
    for p in (d / "卡片").glob("*.md"):
        c = parse_card(p)
        if c:
            drafts[c["id"]] = (p, c)
    chosen = {}
    for line in sheet.splitlines():
        m = re.match(r"\s*- \[([ xX])\]\s*([A-Z0-9-]+)(.*)", line)
        if m and (m.group(1).lower() == "x" or all_cards):
            merge = re.search(r"合并到\s*([A-Z]{2,4}-[A-Z0-9]{2,4}-\d{3})", m.group(3))
            chosen[m.group(2)] = merge.group(1) if merge else None
    if all_cards:
        for k in drafts:
            chosen.setdefault(k, None)
    existing = load_cards()
    ids = {c["id"] for c in existing}
    by_id = {c["id"]: c for c in existing}
    added, merged = [], []
    for tmp, target in chosen.items():
        if tmp not in drafts:
            print(f"⚠ 审核单里的 {tmp} 没有对应草稿卡，跳过")
            continue
        p, c = drafts[tmp]
        if target and target in by_id:
            t = by_id[target]
            if c.get("来源") and c["来源"] not in t.get("来源", ""):
                t["来源"] = f"{t.get('来源','')}；{c['来源']}".strip("；")
                write_card(KB / t["路径"], t)
            merged.append(f"{tmp} → {target}")
            continue
        prefix = re.sub(r"-N?\d+$", "", tmp)
        new = next_id(prefix, ids)
        ids.add(new)
        c["id"] = new
        if not c.get("状态"):
            c["状态"] = "新"
        for e in existing:
            s = similarity(c.get("名称", "") + c.get("适用", ""), e.get("名称", "") + e.get("适用", ""))
            if s > 0.45:
                print(f"  ⚠ {new} 和 {e['id']}《{e.get('名称')}》很像（{s:.2f}），请确认不是重复")
        write_card(CARDS / CATEGORY_DIR.get(c.get("类别", ""), "其他") / f"{new}.md", c)
        added.append(f"{tmp} → {new}")
    FILMS.mkdir(exist_ok=True)
    if (d / "档案.md").exists():
        text = (d / "档案.md").read_text(encoding="utf-8")
        for a in added:
            old, new = a.split(" → ")
            text = text.replace(old, new)
        (FILMS / f"{name}.md").write_text(text, encoding="utf-8")
    shutil.rmtree(d, ignore_errors=True)
    for v in INBOX.glob(f"{name}.*"):
        if v.suffix.lower() in VIDEO_EXT:
            (INBOX / "已拆").mkdir(exist_ok=True)
            shutil.move(str(v), str(INBOX / "已拆" / v.name))
    print(f"入库 {len(added)} 张：{'；'.join(added) or '无'}")
    print(f"合并 {len(merged)} 张：{'；'.join(merged) or '无'}")
    build()


# ---------------------------------------------------------------- 效果回流
def stats(custom_final_dir: str | None = None, custom_prompts_dir: str | None = None, no_write: bool = False) -> None:
    cfg = ROOT / "workspace_data" / "config" / "user_config.json"
    final_dir = ROOT / "workspace_data" / "scripts_md" / "02_定稿"
    prompts_dir = ROOT / "workspace_data" / "h3_prompts"
    if cfg.exists():
        paths = json.loads(cfg.read_text(encoding="utf-8")).get("paths", {})
        final_dir = Path(paths.get("final_scripts_dir", final_dir))
        prompts_dir = Path(paths.get("h3_prompts_dir", prompts_dir))
    if custom_final_dir:
        final_dir = Path(custom_final_dir)
    if custom_prompts_dir:
        prompts_dir = Path(custom_prompts_dir)
    valid_ids = {c["id"] for c in load_cards()}
    seg_re = re.compile(r"(?:^#+.*?|段\s*)(\d+-\d+[a-z]?)", re.M)
    eff: dict = defaultdict(lambda: {"用": 0, "返工": 0, "剧": []})
    for f in final_dir.glob("*生成版*.md") if final_dir.exists() else []:
        drama = f.stem.split("_")[0]
        fb = prompts_dir / "记录" / f"{drama}_提示词" / "反馈.md"
        rework = set()
        if fb.exists():
            rework = {re.sub(r"(-\d+)?$", "", s) if s.count("-") > 1 else s
                      for s in re.findall(r"^##\s*(\d+-\d+[a-z]?(?:-\d+)?)", fb.read_text(encoding="utf-8"), re.M)}
        seg = None
        for line in f.read_text(encoding="utf-8").splitlines():
            m = seg_re.search(line)
            if m and (line.startswith("#") or "段" in line[:12]):
                seg = m.group(1)
            for cid in ID_RE.findall(line):
                if cid not in valid_ids:
                    continue
                e = eff[cid]
                e["用"] += 1
                if drama not in e["剧"]:
                    e["剧"].append(drama)
                if seg and seg in rework:
                    e["返工"] += 1
    if not no_write:
        IDX.mkdir(parents=True, exist_ok=True)
        (IDX / "效果.json").write_text(json.dumps(eff, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"统计完成：{len(eff)} 张知识库卡片在定稿里被用过。")
    for cid, e in sorted(eff.items(), key=lambda x: -x[1]["用"])[:15]:
        print(f"  {cid}：用 {e['用']} 次，所在段返工 {e['返工']} 次（{'、'.join(e['剧'][:3])}）")
    if not no_write:
        build()


def lint() -> None:
    vocab = load_vocab()
    cards = load_cards()
    seen, problems = {}, []
    for c in cards:
        for k in REQUIRED:
            if not c.get(k):
                problems.append(f"{c['路径']}：缺 {k}")
        if c["id"] in seen:
            problems.append(f"{c['id']} 重复：{seen[c['id']]} 和 {c['路径']}")
        seen[c["id"]] = c["路径"]
        if "**H3**" not in c["正文"]:
            problems.append(f"{c['id']}：缺 H3 写法")
        bad = [t for t in c["标签列表"] if vocab and t not in vocab]
        if bad:
            problems.append(f"{c['id']}：标签不在词表 {bad}")
        if c.get("类别") not in CATEGORY_DIR:
            problems.append(f"{c['id']}：类别 {c.get('类别')} 不在类别表")
    print("\n".join(problems) if problems else f"✅ {len(cards)} 张卡格式全部合格")


# ---------------------------------------------------------------- 错误库（只读，库本身仍是 error-db.md 一份）
def load_errors() -> list[dict]:
    if not ERROR_DB.exists():
        return []
    rows, cat = [], ""
    for line in ERROR_DB.read_text(encoding="utf-8").splitlines():
        if line.startswith("## "):
            cat = line[3:].strip()
            continue
        if not line.startswith("| "):
            continue
        parts = [x.strip() for x in line.strip().strip("|").split("|")]
        if len(parts) < 5 or not ERR_ID_RE.match(parts[0]):
            continue
        rows.append({"id": parts[0], "类别": cat, "症状": parts[1], "原因": parts[2],
                     "改法": "|".join(parts[3:-1]).strip(), "状态": parts[-1]})
    return rows


def err_line(e: dict, width: int = 70) -> str:
    sym = re.sub(r"（[^）]*）", "", e["症状"]).strip()  # 去掉出处，省 token
    return f"{e['id']}｜{e['状态']}｜{sym[:width]}"


def err_full(e: dict) -> str:
    return f"\n===== {e['id']}（{e['状态']}）{e['症状']}\n原因：{e['原因']}\n改法：{e['改法']}"


def err_cmd(args: list[str], full: bool, core: bool, k: int) -> None:
    errs = load_errors()
    if not errs:
        print(f"找不到错误库：{ERROR_DB}")
        return
    if core:
        hard = [e for e in errs if e["状态"].startswith("✅")]
        print(f"错误库硬规则（✅ 跑过确认有效，共 {len(hard)} 条；全文在 {ERROR_DB.relative_to(ROOT).as_posix()}）")
        for e in hard:
            sym = re.sub(r"（[^）]*）", "", e["症状"]).strip()
            print(f"- {e['id']} {sym}\n  → {e['改法']}")
        rest = [e for e in errs if not e["状态"].startswith("✅")]
        print(f"\n其余 {len(rest)} 条（试 / 新）只列症状。这一段的场面沾边的，用 kb.py err <编号> 看改法：")
        cat = ""
        for e in rest:
            if e["类别"] != cat:
                cat = e["类别"]
                print(f"[{cat}]")
            print("  " + err_line(e, 40))
        return
    if args and all(ERR_ID_RE.match(a) for a in args):
        by = {e["id"]: e for e in errs}
        for a in args:
            print(err_full(by[a]) if a in by else f"找不到 {a}")
        return
    query = " ".join(args)
    if not query:
        print("用法：kb.py err --core ｜ kb.py err \"症状关键词\" ｜ kb.py err P-02 S-10")
        return
    docs = [
        (tokens(e["症状"]) + re.findall(r"[\u4e00-\u9fff]", e["症状"])) * 2
        + tokens(e["原因"])
        + re.findall(r"[\u4e00-\u9fff]", e["原因"])
        + tokens(re.sub(r"`[^`]*`", " ", e["改法"]))
        for e in errs
    ]
    q = tokens(query) + [w for w in re.split(r"\s+", query.lower()) if w]
    n, avg = len(docs), sum(len(d) for d in docs) / max(len(docs), 1)
    df = Counter()
    for d in docs:
        df.update(set(d))
    scored = []
    for e, d in zip(errs, docs):
        tf = Counter(d)
        sc = sum(math.log(1 + (n - df[t] + 0.5) / (df[t] + 0.5)) * tf[t] * 2.2 / (tf[t] + 1.2 * (0.25 + 0.75 * len(d) / avg))
                 for t in q if t in tf)
        if sc > 0:
            scored.append((sc + (0.5 if e["状态"].startswith("✅") else 0), e))
    scored.sort(key=lambda x: -x[0])
    if not scored:
        print("错误库里没有相关条目。")
        return
    for i, (_, e) in enumerate(scored[:k]):
        print(err_full(e) if full and i < 3 else err_line(e))
    if not full:
        print("看全文：kb.py err <编号>，或加 --full")


def main() -> None:
    ap = argparse.ArgumentParser(description="短剧知识库工具")
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("search"); s.add_argument("query"); s.add_argument("-k", type=int, default=5)
    s.add_argument("--cat"); s.add_argument("--full", action="store_true")
    sh = sub.add_parser("show"); sh.add_argument("ids", nargs="+")
    b = sub.add_parser("build"); b.add_argument("--embed", action="store_true")
    sub.add_parser("inbox")
    p = sub.add_parser("prep"); p.add_argument("video", nargs="?"); p.add_argument("--at", type=float)
    p.add_argument("--dur", type=float, default=3.0)
    a = sub.add_parser("approve"); a.add_argument("name"); a.add_argument("--all", action="store_true")
    st = sub.add_parser("stats")
    st.add_argument("--final-dir", default=None, help="指定定稿目录（测试用）")
    st.add_argument("--prompts-dir", default=None, help="指定提示词目录（测试用）")
    st.add_argument("--no-write", action="store_true", help="只输出统计，不改写 _索引/效果.json")
    sub.add_parser("lint")
    er = sub.add_parser("err"); er.add_argument("query", nargs="*"); er.add_argument("--core", action="store_true")
    er.add_argument("--full", action="store_true"); er.add_argument("-k", type=int, default=6)
    dc = sub.add_parser("docs", help="检索 knowledge/ 下的部署与规范长文档")
    dc.add_argument("query"); dc.add_argument("-k", type=int, default=5)
    args = ap.parse_args()
    if args.cmd == "search":
        res = search(args.query, args.k, args.cat)
        if not res:
            print("没有找到相关卡片。")
            return
        eff = load_effect()
        for i, (sc, c) in enumerate(res):
            if args.full and i < 3:
                print(f"\n===== {c['id']} {c.get('名称','')}（{c.get('适用','')}）\n{c['正文']}")
            else:
                print(one_line(c, eff))
    elif args.cmd == "show":
        by = {c["id"]: c for c in load_cards()}
        for i in args.ids:
            c = by.get(i)
            print(f"\n===== {i} {c.get('名称','')}（{c.get('适用','')}｜{c.get('来源','')}）\n{c['正文']}" if c else f"找不到 {i}")
    elif args.cmd == "build":
        build(args.embed)
    elif args.cmd == "inbox":
        inbox()
    elif args.cmd == "prep":
        prep(args.video, args.at, args.dur)
    elif args.cmd == "approve":
        approve(args.name, args.all)
    elif args.cmd == "stats":
        stats(args.final_dir, args.prompts_dir, args.no_write)
    elif args.cmd == "lint":
        lint()
    elif args.cmd == "err":
        err_cmd(args.query, args.full, args.core, args.k)
    elif args.cmd == "docs":
        docs_dir = ROOT / "knowledge"
        if not docs_dir.is_dir():
            print("未找到 knowledge/ 目录。")
            return
        terms = [t.lower() for t in re.split(r"[\s,，、/|]+", args.query.strip()) if t]
        hits = []
        for p in sorted(docs_dir.glob("*.md")):
            txt = p.read_text(encoding="utf-8", errors="ignore")
            secs = re.split(r"(?m)^(?=#{1,3}\s+)", txt)
            for sec in secs:
                low = sec.lower()
                sc = sum(low.count(t) for t in terms)
                if sc > 0:
                    first_line = sec.strip().splitlines()[0].strip() if sec.strip() else p.name
                    snippet = " ".join(sec.strip().splitlines()[1:4]).strip()[:160]
                    hits.append((sc, p.name, first_line, snippet))
        hits.sort(key=lambda x: x[0], reverse=True)
        if not hits:
            print("knowledge/ 中未找到匹配段落。")
            return
        for sc, fname, heading, snippet in hits[: args.k]:
            print(f"[{fname}] {heading} (命中:{sc})")
            if snippet:
                print(f"   {snippet}")


if __name__ == "__main__":
    main()
