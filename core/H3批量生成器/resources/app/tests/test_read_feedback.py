# -*- coding: utf-8 -*-
"""回归测试：AI 读反馈必须读到工作台真正写入的数据，不读旧残留，文件损坏要如实报错。全部用临时文件夹。"""
import json
import sys
import tempfile
from pathlib import Path
from unittest import mock

CORE_DIR = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(CORE_DIR))
sys.dont_write_bytecode = True
import workbench_mcp_server as mcp  # noqa: E402

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def put(path: Path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(data if isinstance(data, str) else json.dumps(data, ensure_ascii=False), encoding="utf-8")


def drama(root: Path, name: str) -> Path:
    d = root / "短剧项目" / name
    put(d / "03_视频提示词" / f"{name}_提示词.md", "## 1-1\n")
    return d


def main():
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        current = {"ok": False}
        with mock.patch.object(mcp, "ROOT_DIR", root), mock.patch.object(mcp, "H3_PROMPTS_DIR", root / "h3"), \
                mock.patch.object(mcp, "_call_workbench_ipc", lambda *a, **k: current):
            # 新剧：状态文件在提示词旁边；意见、待复审、过审、图片意见都要读到
            a = drama(root, "甲")
            put(a / "03_视频提示词" / "审片状态.json", {
                "approved": {"1-1": True},
                "notes": {"2-1": {"text": "第一行\n第二行", "version": "2-1-2.mp4", "time": "t1"}},
                "prevNotes": {"3-1": {"text": "旧意见", "version": "3-1.mp4", "rerunFile": "3-1-1.mp4"}},
            })
            put(a / "02_图片与分镜" / ".draft_image_feedback.json", {"k": {"note": "换衣服", "imageName": "a.png", "imagePath": "x/a.png"}})
            put(a / ".final_feedback.json", {"imageNotes": {"b.png": {"note": "调亮"}}, "addedImages": ["c.png"]})
            put(a / "定稿反馈.md", "# x")
            r = mcp.tool_workbench_read_feedback({"drama": "甲"})
            assert r["ok"] and r["feedback"] == [{"segment": "2-1", "note": "第一行\n第二行", "version": "2-1-2.mp4", "time": "t1"}], r
            assert r["waitingReview"][0]["rerunFile"] == "3-1-1.mp4" and r["approvedSegments"] == ["1-1"]
            assert r["imageFeedback"]["draft"][0]["image"] == "a.png" and r["imageFeedback"]["final"][0]["note"] == "调亮"
            assert r["imageFeedback"]["finalSelectionFile"].endswith("定稿反馈.md") and r["pendingTotal"] == 3

            # 反馈已全部改完，但记录文件夹里残留旧「反馈.md」：不能再读出来
            b = drama(root, "乙")
            put(b / "03_视频提示词" / "审片状态.json", {"notes": {}})
            put(b / "03_视频提示词" / "记录" / "乙_提示词" / "反馈.md", "## 2-2\n旧的\n")
            assert mcp.tool_workbench_read_feedback({"drama": "乙"})["pendingTotal"] == 0

            # 很旧的剧只有「反馈.md」：仍能读到
            c = drama(root, "丙")
            put(c / "03_视频提示词" / "记录" / "丙_提示词" / "反馈.md", "## 2-4\n（2026-10-28 · 看的是 2-4.mp4）\n太快\n")
            assert mcp.tool_workbench_read_feedback({"drama": "丙"})["feedback"][0] == {
                "segment": "2-4", "note": "太快", "version": "2-4.mp4", "time": "2026-10-28"}

            # 还没写提示词、只有初稿图意见的剧；以及损坏的文件
            put(root / "短剧项目" / "丁" / "02_图片与分镜" / ".draft_image_feedback.json", {"d.png": {"note": "重画"}})
            assert mcp.tool_workbench_read_feedback({"drama": "丁"})["imageFeedback"]["draft"][0]["image"] == "d.png"
            e = drama(root, "戊")
            put(e / "03_视频提示词" / "审片状态.json", "{坏了")
            assert mcp.tool_workbench_read_feedback({"drama": "戊"})["ok"] is False

            # 没指定剧、工作台没开：列出有反馈的剧；工作台开着：读当前剧并列出其他剧
            r = mcp.tool_workbench_read_feedback({})
            assert r["drama"] is None and {x["drama"] for x in r["dramasWithFeedback"]} == {"甲", "丙", "丁"}
            assert len(r["unreadable"]) == 1
            current.update(ok=True, state={"promptFile": str(a / "03_视频提示词" / "甲_提示词.md")})
            r = mcp.tool_workbench_read_feedback({})
            assert r["drama"] == "甲" and {x["drama"] for x in r["dramasWithFeedback"]} == {"丙", "丁"}
            assert mcp.tool_workbench_read_feedback({"drama": "没有这部"})["ok"] is False
            flags = {d["drama"]: d["hasFeedback"] for d in mcp.tool_workbench_list_dramas({})["dramas"]}
            assert flags == {"甲": True, "乙": False, "丙": True, "戊": None}, flags
    print("PASS: test_read_feedback.py")


if __name__ == "__main__":
    main()
