#!/usr/bin/env python3
"""剧目流水线状态（26.11.09.4）

不移动任何文件。按现有文件夹把每部剧的文件找出来，算出做到哪一步、下一步该做什么、
下一步要读哪些技能。任何 AI（Antigravity、Claude、Codex……）和人都可以用。

    python core/pipeline.py status            所有在做的剧，一行一部
    python core/pipeline.py status 剧名       某一部的详细情况（文件、段数、审片）
    python core/pipeline.py next 剧名         下一步做什么 + 要读的技能
    python core/pipeline.py scan              只重建索引 workspace_data/剧目索引.json
    python core/pipeline.py set 剧名 状态=完成  手动标记：状态（进行中/完成/暂停/测试）、图片文件夹、备注
    python core/pipeline.py status --all      连完成、暂停、测试的也列出来

只读不改：不会自动重跑、自动改提示词。审片由用户自己做（用户 26.11.09 定的）。
"""
from __future__ import annotations

import json
import re
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WS = ROOT / "workspace_data"
PROJECTS_ROOT = ROOT / "短剧项目"
INDEX_FILE = WS / "剧目索引.json"

MANUAL_KEYS = ("状态", "图片文件夹", "备注")
STALE_DAYS = 21
STATUS_VALUES = ("进行中", "完成", "暂停", "测试")

# 每一步：说明、要读的技能（.agents/skills 下的文件夹名）、要用的命令
STAGES = {
    "初稿": {
        "下一步": "出图片提示词表 → 等分镜图 → 按图出定稿（只出生成版定稿；先出分镜设计表再落地）",
        "技能": ["short-drama-script", "drama-faith-principles"],
        "定稿时再加": ["short-drama-script/references/craft.md", "short-drama-script/references/camera-acting.md"],
        "命令": ['python 知识库/工具/kb.py search "场面 情绪 手法"（只在写定稿时搜）'],
    },
    "剧情版定稿": {
        "下一步": "按剧情版定稿 + 分镜图写生成版定稿",
        "技能": ["short-drama-script", "drama-faith-principles"],
        "定稿时再加": ["short-drama-script/references/craft.md", "short-drama-script/references/camera-acting.md"],
        "命令": ['python 知识库/工具/kb.py search "场面 情绪 手法"'],
    },
    "定稿": {
        "下一步": "把生成版定稿转成 H3 提示词，写进 短剧项目/<剧名>/03_视频提示词/<剧名>_提示词.md",
        "技能": ["minimax-h3-my-style", "h3-batch-runner", "drama-faith-principles"],
        "定稿时再加": [],
        "命令": ["python 知识库/工具/kb.py err --core（通用错误规则）", 'python 知识库/工具/kb.py err "关键词"（查具体坑）'],
    },
    "跑片": {
        "下一步": "在视频工作台里把没跑的段跑完",
        "技能": ["h3-batch-runner"],
        "定稿时再加": [],
        "命令": [],
    },
    "审片": {
        "下一步": "用户在视频工作台审片：满意的点通过，要改的写备注（AI 不自动判断、不自动重跑）。可先跑审片抽帧，看段与段接不接得上",
        "技能": [],
        "定稿时再加": [],
        "命令": ['python core/审片抽帧.py "<成片文件夹>"（取每段最新版，出交界/切镜联系表和审片清单）'],
    },
    "改段": {
        "下一步": "按审片备注 / 反馈.md 改对应段的提示词，用户确认后再重跑那一段",
        "技能": ["h3-batch-runner", "minimax-h3-my-style"],
        "定稿时再加": [],
        "命令": ['python 知识库/工具/kb.py err "症状关键词"'],
    },
    "完成": {
        "下一步": "全部段已通过，剪辑出片；有新坑记进 记忆库/错误收件箱.md",
        "技能": [],
        "定稿时再加": [],
        "命令": [],
    },
}

_DATE_PREFIX = re.compile(r"^\d{4}(?=\D)")
_SEG_HEAD = re.compile(r"^##\s+(\S+)", re.M)


def drama_name(stem: str) -> str:
    """文件名 → 剧名：去掉开头的日期（如 1030），取第一个下划线前面的部分。"""
    name = stem.split("_", 1)[0]
    name = _DATE_PREFIX.sub("", name)
    return name.strip()


def rel(p: Path) -> str:
    return p.relative_to(ROOT).as_posix()


def _read_text(p: Path) -> str:
    try:
        return p.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return ""


def _read_json(p: Path):
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def _mtime(p: Path) -> float:
    try:
        return p.stat().st_mtime
    except OSError:
        return 0.0


def discover() -> dict[str, dict]:
    dramas: dict[str, dict] = {}
    if not PROJECTS_ROOT.is_dir():
        return dramas

    def get(name: str) -> dict:
        return dramas.setdefault(name, {"初稿": [], "剧情版定稿": [], "生成版定稿": [], "合并定稿": [], "提示词": None, "项目目录": PROJECTS_ROOT / name})

    for proj_dir in sorted(PROJECTS_ROOT.iterdir()):
        if not proj_dir.is_dir() or proj_dir.name.startswith("_") or proj_dir.name.startswith("."):
            continue
        name = proj_dir.name
        scripts_dir = proj_dir / "01_剧本"
        prompts_dir = proj_dir / "03_视频提示词"
        has_any = False
        if scripts_dir.is_dir():
            for f in sorted(scripts_dir.glob("*.md")):
                low = f.name.lower()
                if "反馈" in f.name or low == "readme.md":
                    continue
                has_any = True
                d = get(name)
                if "剧情版定稿" in f.stem:
                    d["剧情版定稿"].append(f)
                elif "生成版定稿" in f.stem:
                    d["生成版定稿"].append(f)
                elif "定稿" in f.stem:
                    d["合并定稿"].append(f)
                else:
                    d["初稿"].append(f)
        if prompts_dir.is_dir():
            for f in sorted(prompts_dir.glob("*_提示词.md")):
                has_any = True
                get(name)["提示词"] = f
        if not has_any and (proj_dir / "02_图片与分镜").is_dir():
            # 只有图片或空工程目录时也先登记
            if any((proj_dir / "02_图片与分镜").rglob("*")):
                get(name)
    return dramas


def segments_of(prompt_file: Path | None) -> list[str]:
    if not prompt_file:
        return []
    seen, out = set(), []
    for seg in _SEG_HEAD.findall(_read_text(prompt_file)):
        if seg not in seen:
            seen.add(seg)
            out.append(seg)
    return out


def record_dir_of(name: str, prompt_file: Path | None) -> Path:
    """找工作台真正写跑片记录（已跑指纹.txt / 审片状态.json）的文件夹。

    工作台的规则（main.cjs getRecDir）：提示词文件在「监控目录」根下时写到 <监控目录>/记录/<文件名>，
    否则直接写在提示词文件旁边。旧版这里只看 03_视频提示词/记录/<文件名>，
    提示词放在 03_视频提示词/ 根下时就永远读不到，进度一直显示"没跑过"。
    """
    stem = prompt_file.stem if prompt_file else f"{name}_提示词"
    default = PROJECTS_ROOT / name / "03_视频提示词" / "记录" / stem
    cands: list[Path] = []
    if prompt_file:
        cands += [prompt_file.parent, prompt_file.parent / "记录" / stem]
    cands.append(default)
    for d in cands:
        if (d / "已跑指纹.txt").is_file() or (d / "审片状态.json").is_file():
            return d
    return default


def run_record(name: str, prompt_file: Path | None) -> dict:
    rd = record_dir_of(name, prompt_file)
    ran: set[str] = set()
    for line in _read_text(rd / "已跑指纹.txt").splitlines():
        seg = line.split("\t", 1)[0].strip()
        if seg:
            ran.add(seg)
    review = _read_json(rd / "审片状态.json") or {}
    approved = {k for k, v in (review.get("approved") or {}).items() if v}
    notes = review.get("notes") or {}
    pending_notes = {k: (v.get("text", "") if isinstance(v, dict) else str(v)) for k, v in notes.items() if k not in approved}
    feedback = rd / "反馈.md"
    fb_text = _read_text(feedback).strip()
    fb_has_items = bool(re.search(r"^##\s+\S+", fb_text, re.M))

    # 优先融合显式状态机 短剧项目/<剧名>/project_state.json（纯只读）
    state_file = PROJECTS_ROOT / name / "project_state.json"
    pstate = _read_json(state_file)
    total_reworks = 0
    if isinstance(pstate, dict) and isinstance(pstate.get("segments"), dict):
        for seg_name, seg_info in pstate["segments"].items():
            if not isinstance(seg_info, dict):
                continue
            st = str(seg_info.get("status", "")).strip()
            vc = int(seg_info.get("versionCount") or 0)
            total_reworks += int(seg_info.get("reworkCount") or 0)
            if vc > 0 or st in ("review", "approved", "rework"):
                ran.add(seg_name)
            if st == "approved":
                approved.add(seg_name)
                pending_notes.pop(seg_name, None)
            elif st == "rework" and seg_name not in approved:
                note_txt = str(seg_info.get("lastNote") or "").strip()
                if note_txt and seg_name not in pending_notes:
                    pending_notes[seg_name] = note_txt

    return {
        "记录文件夹": rel(rd) if rd.is_dir() else "",
        "状态机文件": rel(state_file) if state_file.is_file() else "",
        "已跑": ran,
        "已通过": approved,
        "待改备注": pending_notes,
        "返工次数": total_reworks,
        "反馈有待改": fb_has_items,
        "最近运行": max(_mtime(rd / "运行日志.txt"), _mtime(rd / "已跑指纹.txt"), _mtime(state_file)),
    }


def compute(name: str, files: dict, manual: dict) -> dict:
    segs = segments_of(files["提示词"])
    rec = run_record(name, files["提示词"])
    seg_set = set(segs)
    ran = rec["已跑"] & seg_set if seg_set else rec["已跑"]
    approved = rec["已通过"] & seg_set if seg_set else rec["已通过"]
    not_run = [s for s in segs if s not in rec["已跑"]]
    ran_not_approved = [s for s in segs if s in rec["已跑"] and s not in rec["已通过"]]
    has_final = bool(files["合并定稿"]) or bool(files["生成版定稿"])

    if files["提示词"] and segs:
        if rec["待改备注"] or rec["反馈有待改"]:
            stage = "改段"
        elif not_run:
            stage = "跑片"
        elif ran_not_approved:
            stage = "审片"
        else:
            stage = "完成"
    elif has_final:
        stage = "定稿"
    elif files["剧情版定稿"]:
        stage = "剧情版定稿"
    else:
        stage = "初稿"

    all_files = files["初稿"] + files["剧情版定稿"] + files["生成版定稿"] + files["合并定稿"] + ([files["提示词"]] if files["提示词"] else [])
    last = max([_mtime(f) for f in all_files] + [rec["最近运行"]] or [0.0])
    return {
        "剧名": name,
        "阶段": stage,
        "状态": manual.get("状态") or "进行中",
        "图片文件夹": manual.get("图片文件夹", ""),
        "备注": manual.get("备注", ""),
        "文件": {
            "初稿": [rel(f) for f in files["初稿"]],
            "剧情版定稿": [rel(f) for f in files["剧情版定稿"]],
            "生成版定稿": [rel(f) for f in files["生成版定稿"]],
            "合并定稿": [rel(f) for f in files["合并定稿"]],
            "提示词": rel(files["提示词"]) if files["提示词"] else "",
            "跑片记录": rec["记录文件夹"],
            "状态机": rec.get("状态机文件", ""),
        },
        "段数": len(segs),
        "已跑": len(ran),
        "已通过": len(approved),
        "返工次数": rec.get("返工次数", 0),
        "没跑的段": not_run,
        "待审的段": ran_not_approved,
        "待改备注": rec["待改备注"],
        "最近改动": datetime.fromtimestamp(last).strftime("%Y-%m-%d %H:%M") if last else "",
        "_last": last,
    }


def load_index() -> dict:
    data = _read_json(INDEX_FILE)
    return data if isinstance(data, dict) else {}


def scan(write: bool = True) -> list[dict]:
    old = load_index().get("剧目", {})
    found = discover()
    rows = []
    for name, files in found.items():
        manual = {k: old.get(name, {}).get(k, "") for k in MANUAL_KEYS}
        rows.append(compute(name, files, manual))
    # 只在索引里手动登记过、但文件还没出现的剧（比如刚开题）也保留
    for name, entry in old.items():
        if name not in found and any(entry.get(k) for k in MANUAL_KEYS):
            rows.append({**{k: entry.get(k, "") for k in MANUAL_KEYS}, "状态": entry.get("状态") or "进行中", "剧名": name, "阶段": "未开始", "文件": {}, "段数": 0,
                         "已跑": 0, "已通过": 0, "没跑的段": [], "待审的段": [], "待改备注": {}, "最近改动": "", "_last": 0.0})
    rows.sort(key=lambda r: r["_last"], reverse=True)
    if write:
        out = {
            "说明": "由 core/pipeline.py 自动生成。只有「状态」「图片文件夹」「备注」是手填的（用 pipeline.py set 改），其余每次扫描重算。",
            "更新时间": datetime.now().strftime("%Y-%m-%d %H:%M"),
            "剧目": {r["剧名"]: {k: v for k, v in r.items() if k not in ("剧名", "_last")} for r in rows},
        }
        INDEX_FILE.parent.mkdir(parents=True, exist_ok=True)
        INDEX_FILE.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    return rows


def find(rows: list[dict], query: str, quiet_missing: bool = False):
    """返回 (剧, 是否有歧义)。"""
    exact = [r for r in rows if r["剧名"] == query]
    if exact:
        return exact[0], False
    part = [r for r in rows if query in r["剧名"]]
    if len(part) == 1:
        return part[0], False
    if len(part) > 1:
        print("有好几部剧名字里带「%s」，请写完整剧名：%s" % (query, "、".join(r["剧名"] for r in part)))
        return None, True
    if not quiet_missing:
        print(f"没找到「{query}」。运行 python core/pipeline.py status --all 看全部剧名。")
    return None, False


def _w(text: str) -> int:
    import unicodedata
    return sum(2 if unicodedata.east_asian_width(ch) in "WF" else 1 for ch in text)


def pad(text: str, width: int) -> str:
    """按显示宽度补空格（中文占两格），表格才对得齐。"""
    while _w(text) > width - 1:
        text = text[:-1]
    return text + " " * (width - _w(text))


def progress(r: dict) -> str:
    if not r["段数"]:
        return ""
    return f"{r['已跑']}/{r['段数']} 段已跑，{r['已通过']} 段已通过"


def cmd_status(args: list[str]) -> None:
    show_all = "--all" in args
    args = [a for a in args if a != "--all"]
    rows = scan()
    if args:
        r, _ = find(rows, args[0])
        if r:
            print_detail(r)
        return
    stale_before = datetime.now().timestamp() - STALE_DAYS * 86400
    def visible(r: dict) -> bool:
        if show_all:
            return True
        # 状态是进行中、但超过 3 周没动的老剧也先收起来（多半已经做完，只是没标记）
        return r["状态"] == "进行中" and (r["_last"] == 0 or r["_last"] >= stale_before)
    shown = [r for r in rows if visible(r)]
    hidden_done = sum(1 for r in rows if not show_all and r["状态"] != "进行中")
    hidden_stale = len(rows) - len(shown) - hidden_done
    print(pad("剧名", 34) + pad("阶段", 12) + pad("进度", 30) + "最近改动")
    print("-" * 72)
    for r in shown:
        mark = "" if r["状态"] == "进行中" else f"［{r['状态']}］"
        print(pad(mark + r["剧名"], 34) + pad(r["阶段"], 12) + pad(progress(r), 30) + r["最近改动"])
    print("-" * 72)
    extra = []
    if hidden_done:
        extra.append(f"{hidden_done} 部标了完成/暂停/测试")
    if hidden_stale:
        extra.append(f"{hidden_stale} 部超过 {STALE_DAYS} 天没动")
    print(f"共 {len(shown)} 部" + (f"（另有 {'，'.join(extra)}，加 --all 显示；做完的可以 set 剧名 状态=完成）" if extra else ""))
    print("看某一部：python core/pipeline.py status 剧名；下一步：python core/pipeline.py next 剧名")


def print_detail(r: dict) -> None:
    print(f"《{r['剧名']}》  阶段：{r['阶段']}  状态：{r['状态']}")
    for k, v in r["文件"].items():
        if v:
            for item in (v if isinstance(v, list) else [v]):
                print(f"  {k}：{item}")
    if r.get("图片文件夹"):
        print(f"  图片文件夹：{r['图片文件夹']}")
    if r["段数"]:
        print(f"  {progress(r)}")
        if r["没跑的段"]:
            print(f"  没跑：{'、'.join(r['没跑的段'])}")
        if r["待审的段"]:
            print(f"  跑了还没通过：{'、'.join(r['待审的段'])}")
        for seg, text in r["待改备注"].items():
            print(f"  待改 {seg}：{text}")
    if r.get("备注"):
        print(f"  备注：{r['备注']}")
    print()
    print_next(r)


def print_next(r: dict) -> None:
    st = STAGES.get(r["阶段"])
    if not st:
        print("还没有任何文件。先诊断给方向、写剧情版初稿（技能 short-drama-script）。")
        return
    print(f"下一步：{st['下一步']}")
    skills = st["技能"] + st["定稿时再加"]
    if skills:
        print("要读的技能：")
        for s in skills:
            path = f".agents/skills/{s}" if "/" in s else f".agents/skills/{s}/SKILL.md"
            print(f"  - {path}")
    for c in st["命令"]:
        print(f"  命令：{c}")


def cmd_next(args: list[str]) -> None:
    if not args:
        print("用法：python core/pipeline.py next 剧名")
        return
    r, _ = find(scan(), args[0])
    if r:
        print(f"《{r['剧名']}》现在在「{r['阶段']}」。")
        print_next(r)


def cmd_set(args: list[str]) -> None:
    if len(args) < 2 or not all("=" in a for a in args[1:]):
        print("用法：python core/pipeline.py set 剧名 状态=完成 图片文件夹=E:\\图\\1108 备注=...")
        print("状态可选：" + "、".join(STATUS_VALUES))
        return
    rows = scan()
    r, ambiguous = find(rows, args[0], quiet_missing=True)
    if ambiguous:
        return
    if not r:
        print(f"「{args[0]}」还没有任何文件，先登记进索引。")
    name = r["剧名"] if r else args[0]
    data = load_index()
    entry = data.setdefault("剧目", {}).setdefault(name, {})
    for a in args[1:]:
        k, v = a.split("=", 1)
        k = k.strip()
        if k not in MANUAL_KEYS:
            print(f"只能改：{'、'.join(MANUAL_KEYS)}（「{k}」是自动算的）")
            return
        if k == "状态" and v not in STATUS_VALUES:
            print("状态可选：" + "、".join(STATUS_VALUES))
            return
        entry[k] = v.strip()
    INDEX_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    scan()
    print(f"已更新《{name}》：" + "，".join(args[1:]))


def main(argv: list[str]) -> int:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except (AttributeError, ValueError):
            pass
    if not argv or argv[0] in ("-h", "--help", "help"):
        print(__doc__)
        return 0
    cmd, rest = argv[0], argv[1:]
    if cmd == "status":
        cmd_status(rest)
    elif cmd == "next":
        cmd_next(rest)
    elif cmd == "scan":
        rows = scan()
        print(f"已扫描 {len(rows)} 部剧 → {rel(INDEX_FILE)}")
    elif cmd == "set":
        cmd_set(rest)
    else:
        print(__doc__)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
