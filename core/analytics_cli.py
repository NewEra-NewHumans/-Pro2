#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""短剧显式状态机 & 成本与返工归因账本 CLI 工具 (analytics_cli.py)

用法：
  python core/analytics_cli.py sync-states              # 为 短剧项目/ 下所有剧目刷新 project_state.json
  python core/analytics_cli.py state <剧名>              # 查看某部剧的显式状态机
  python core/analytics_cli.py summary --days 30        # 查看成本与返工归因账本汇总
"""
from __future__ import annotations

import argparse
import io
import json
import os
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

if sys.stdout and hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
elif sys.stdout and not isinstance(sys.stdout, io.TextIOWrapper):
    pass

ROOT = Path(__file__).resolve().parent.parent
PROJECTS_ROOT = ROOT / "短剧项目"
LEDGER_FILE = ROOT / "workspace_data" / "analytics" / "run_ledger.jsonl"
SEG_HEAD_RE = re.compile(r"^##\s+(\S+)", re.M)


def _now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _atomic_write_json(fp: Path, data: dict) -> None:
    fp.parent.mkdir(parents=True, exist_ok=True)
    tmp = fp.with_suffix(f".{os.getpid()}.{int(time.time() * 1000)}.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, fp)


def _read_json(fp: Path):
    if not fp.is_file():
        return None
    try:
        return json.loads(fp.read_text(encoding="utf-8"))
    except Exception:
        return None


def sync_all_states() -> list[dict]:
    results = []
    if not PROJECTS_ROOT.is_dir():
        return results
    for proj_dir in sorted(PROJECTS_ROOT.iterdir()):
        if not proj_dir.is_dir() or proj_dir.name.startswith(".") or proj_dir.name.startswith("_"):
            continue
        state_fp = proj_dir / "project_state.json"
        existing = _read_json(state_fp)
        if not isinstance(existing, dict):
            existing = {
                "schemaVersion": 1,
                "drama": proj_dir.name,
                "stage": "draft",
                "stageLabel": "初稿",
                "createdAt": _now_iso(),
                "updatedAt": _now_iso(),
                "promptFile": "",
                "summary": {},
                "segments": {},
            }
        existing["drama"] = proj_dir.name
        segs_map = existing.setdefault("segments", {})

        # 扫描提示词与审片记录
        p_dir = proj_dir / "03_视频提示词"
        seg_names: list[str] = []
        prompt_file = None
        if p_dir.is_dir():
            p_files = sorted(p_dir.glob("*_提示词.md"))
            if p_files:
                prompt_file = p_files[0]
                existing["promptFile"] = prompt_file.name
                txt = prompt_file.read_text(encoding="utf-8", errors="replace")
                for m in SEG_HEAD_RE.findall(txt):
                    if m not in seg_names:
                        seg_names.append(m)

        # 读取已有审片状态
        review_approved: set[str] = set()
        review_notes: dict[str, str] = {}
        if prompt_file:
            rd = p_dir / "记录" / prompt_file.stem
            rev = _read_json(rd / "审片状态.json") or {}
            if isinstance(rev, dict):
                review_approved = {k for k, v in (rev.get("approved") or {}).items() if v}
                for k, v in (rev.get("notes") or {}).items():
                    if k not in review_approved:
                        review_notes[k] = v.get("text", "") if isinstance(v, dict) else str(v)

        # 扫描 04_生成成片
        v_dir = proj_dir / "04_生成成片"
        mp4s = [f.name for f in sorted(v_dir.glob("*.mp4"))] if v_dir.is_dir() else []

        for sn in seg_names:
            esc = re.escape(sn)
            pat = re.compile(rf"(^|[^0-9a-zA-Z\-]){esc}([^0-9a-zA-Z]|$)", re.I)
            matched = [m for m in mp4s if pat.search(m)]
            prev = segs_map.get(sn) if isinstance(segs_map.get(sn), dict) else {}
            if sn in review_approved or prev.get("status") == "approved":
                st = "approved"
            elif sn in review_notes or prev.get("status") == "rework":
                st = "rework"
            elif matched:
                st = "review"
            else:
                st = prev.get("status") or "pending"
            vers = matched if matched else (prev.get("versions") or [])
            vc = len(vers)
            segs_map[sn] = {
                **prev,
                "status": st,
                "versions": vers,
                "versionCount": vc,
                "selectedVersion": prev.get("selectedVersion") or (vers[-1] if vers else ""),
                "reworkCount": max(int(prev.get("reworkCount") or 0), max(0, vc - 1)),
                "lastNote": review_notes.get(sn, prev.get("lastNote", "")),
                "updatedAt": prev.get("updatedAt") or _now_iso(),
            }

        # 汇总 summary
        total = len(segs_map)
        done = sum(1 for v in segs_map.values() if v.get("status") in ("review", "approved") or (v.get("status") == "rework" and v.get("versionCount", 0) > 0))
        approved = sum(1 for v in segs_map.values() if v.get("status") == "approved")
        rework = sum(1 for v in segs_map.values() if v.get("status") == "rework")
        failed = sum(1 for v in segs_map.values() if v.get("status") == "failed")
        pending = max(0, total - done - failed - sum(1 for v in segs_map.values() if v.get("status") == "rework" and v.get("versionCount", 0) == 0))
        total_vers = sum(int(v.get("versionCount") or 0) for v in segs_map.values())
        total_rw_ev = sum(int(v.get("reworkCount") or 0) for v in segs_map.values())
        total_coins = round(sum(float(v.get("totalConsumeCoins") or v.get("lastConsumeCoins") or 0) for v in segs_map.values()), 2)
        total_sec = round(sum(float(v.get("totalCostSec") or v.get("lastCostSec") or 0) for v in segs_map.values()))

        if total > 0:
            if approved >= total:
                stage, label = "done", "完成"
            elif rework > 0:
                stage, label = "rework", "改段"
            elif done >= total:
                stage, label = "review", "审片"
            elif done > 0 or failed > 0:
                stage, label = "rendering", "跑片"
            else:
                stage, label = "prompts", "已出提示词"
        else:
            s_dir = proj_dir / "01_剧本"
            mds = [f.name for f in s_dir.glob("*.md") if "反馈" not in f.name] if s_dir.is_dir() else []
            if any("生成版定稿" in m or "定稿" in m for m in mds):
                stage, label = "final", "定稿"
            elif mds:
                stage, label = "draft", "初稿"
            else:
                stage, label = "storyboard", "分镜图"

        existing["stage"] = stage
        existing["stageLabel"] = label
        existing["updatedAt"] = _now_iso()
        existing["summary"] = {
            "totalSegments": total,
            "doneCount": done,
            "approvedCount": approved,
            "reworkCount": rework,
            "failedCount": failed,
            "pendingCount": pending,
            "totalVersions": total_vers,
            "totalReworkEvents": total_rw_ev,
            "totalConsumeCoins": total_coins,
            "totalCostSec": total_sec,
        }
        _atomic_write_json(state_fp, existing)
        results.append({"drama": proj_dir.name, "stage": label, "segments": total, "approved": approved, "reworks": total_rw_ev})
    return results


def show_state(drama: str) -> int:
    target = PROJECTS_ROOT / drama / "project_state.json"
    if not target.is_file():
        # 模糊匹配
        for d in sorted(PROJECTS_ROOT.iterdir()):
            if d.is_dir() and drama in d.name and (d / "project_state.json").is_file():
                target = d / "project_state.json"
                break
    data = _read_json(target)
    if not data:
        print(f"未找到《{drama}》的 project_state.json（可先运行 sync-states）")
        return 1
    print(json.dumps(data, ensure_ascii=False, indent=2))
    return 0


def show_summary(days: int = 30, drama: str = "") -> int:
    cutoff_ms = (time.time() - days * 86400) * 1000 if days > 0 else 0
    events = []
    if LEDGER_FILE.is_file():
        for line in LEDGER_FILE.read_text(encoding="utf-8", errors="replace").splitlines():
            s = line.strip()
            if not s:
                continue
            try:
                obj = json.loads(s)
            except Exception:
                continue
            if cutoff_ms and float(obj.get("ts") or 0) < cutoff_ms:
                continue
            if drama and drama.lower() not in str(obj.get("drama") or "").lower():
                continue
            events.append(obj)

    runs = [e for e in events if e.get("type") == "run_done"]
    fails = [e for e in events if e.get("type") == "run_failed"]
    approvals = [e for e in events if e.get("type") == "review_approved"]
    reworks = [e for e in events if e.get("type") == "review_rework"]
    first_pass = sum(1 for e in approvals if e.get("firstPass"))
    total_coins = round(sum(float(e.get("consumeCoins") or 0) for e in runs), 2)
    secs = [float(e.get("costSec") or 0) for e in runs if float(e.get("costSec") or 0) > 0]
    avg_sec = round(sum(secs) / len(secs)) if secs else 0

    state_files = list(PROJECTS_ROOT.glob("*/project_state.json")) if PROJECTS_ROOT.is_dir() else []
    print(f"=== 成本与返工归因账本（最近 {days if days > 0 else '全部'} 天）===")
    print(f"账本路径: {LEDGER_FILE}")
    print(f"状态机覆盖: {len(state_files)} 部短剧 | 账本事件: {len(events)} 条")
    print(f"跑片成功: {len(runs)} | 失败: {len(fails)} | 累计消耗: {total_coins} 币 | 均耗时: {avg_sec}s")
    fp_str = f"{round(first_pass / len(approvals) * 100)}%" if approvals else "--"
    print(f"过审段数: {len(approvals)} | 一次过审率: {fp_str} | 返工反馈: {len(reworks)}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="短剧状态机与成本返工账本工具")
    sub = parser.add_subparsers(dest="cmd", required=True)

    sub.add_parser("sync-states", help="刷新全部剧目 project_state.json")

    p_st = sub.add_parser("state", help="查看单部剧状态机")
    p_st.add_argument("drama", help="剧名或关键词")

    p_sum = sub.add_parser("summary", help="查看成本与返工汇总")
    p_sum.add_argument("--days", type=int, default=30, help="统计天数，0 表示全部")
    p_sum.add_argument("--drama", default="", help="按剧名筛选")

    args = parser.parse_args()
    if args.cmd == "sync-states":
        res = sync_all_states()
        print(f"已刷新 {len(res)} 部剧目的 project_state.json")
        for r in res[:10]:
            print(f"  - {r['drama']}: {r['stage']} ({r['approved']}/{r['segments']} 过审, 返工 {r['reworks']})")
        if len(res) > 10:
            print(f"  ... 等共 {len(res)} 部")
        return 0
    if args.cmd == "state":
        return show_state(args.drama)
    if args.cmd == "summary":
        return show_summary(args.days, args.drama)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
