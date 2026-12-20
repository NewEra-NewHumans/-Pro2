# -*- coding: utf-8 -*-
"""回归测试：MCP 扩展控制（自由创作、单段、剧目文件、素材、账号、统计、自动关机）。
用假工作台（本机临时 HTTP 服务）+ 临时目录，不碰真工作台、真剧目，不提交任何真实任务。"""
import json
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

CORE_DIR = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(CORE_DIR))
sys.dont_write_bytecode = True
import workbench_mcp_controls as ctl  # noqa: E402
import workbench_mcp_server as mcp  # noqa: E402

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


class Bench:
    """假工作台：记录收到的每条指令，按频道给出可改的回复"""

    def __init__(self, tmp: Path):
        self.calls = []
        self.missing = set()
        self.errors = {}
        self.stuck = False
        self.prompt_file = tmp / "剧A_提示词.md"
        self.prompt_file.write_text("# t\n", encoding="utf-8")
        self.segs = {"1-1": "已完成", "1-2": "生成中"}
        self.tasks = [
            {"id": "m1", "engine": "gpt", "mode": "image", "status": "已完成", "outputPath": "D:/a.png", "prompt": "x" * 300, "createdAt": 1, "params": {}},
            {"id": "m2", "engine": "flow", "mode": "video", "status": "生成中", "stageLabel": "someone@gmail.com 生成中", "params": {"duration": 8}},
        ]
        self.items = [{"index": i, "title": f"图{i}", "aspect": "9:16", "suggestedFilename": f"g{i}.png", "prompt": "p"} for i in (1, 2, 3)]
        self.api = {"masked": "abcd****wxyz", "note": "主号", "disabled": False, "coins": "12"}
        self.hub = {
            "id": "h1",
            "note": "someone@gmail.com",
            "enabled": True,
            "totp": {"code": "123456"},
            "sandboxDir": "C:/secret",
            "platforms": {"gpt": {"enabled": True, "bound": True, "status": "ready"}},
        }

    def state(self):
        return {
            "promptFile": str(self.prompt_file),
            "projectTitle": "剧A",
            "segments": [
                {"name": k, "status": v, "prompt": "P", "versions": [{"n": 0, "file": f"{k}.mp4", "path": "D:/x.mp4", "extra": 1}]} for k, v in self.segs.items()
            ],
            "accounts": [self.api],
            "webSeats": [],
            "flowAccounts": [{"id": "f1", "email": "someone@gmail.com", "credits": 5, "_lastProjectUrl": "https://secret"}],
            "dreaminaAccounts": [],
            "projects": [1, 2],
        }

    def handle(self, ch, args):
        self.calls.append((ch, args))
        a = args[0] if args else None
        if ch == "h3:manualGetState":
            return {"tasks": self.tasks, "workflows": [{"name": "8步唱歌"}], "accountStatus": {}, "outputRoot": "D:/o"}
        if ch == "h3:manualGetHistoryByDate":
            return [self.tasks[0]]
        if ch == "h3:manualSubmit":
            return {"ok": True, "task": {"id": "m9", "status": "排队中", **a}, "state": {"tasks": self.tasks}}
        if ch == "h3:manualCancel":
            next(t for t in self.tasks if t["id"] == a)["status"] = "已取消"
            return {"ok": True}
        if ch == "h3:manualCancelAll":
            return {"ok": True, "cancelled": 3}
        if ch == "h3:manualParsePromptFile":
            return {"ok": True, "items": self.items, "suggestedOutputDir": str(Path(a).parent / "out")}
        if ch == "h3:manualSubmitPromptFileBatch":
            return {"ok": True, "count": len(a["selectedIndices"]), "outputDir": a["outputDir"], "tasks": [{"id": "b1"}]}
        if ch == "h3:stopSegment" and not self.stuck:
            self.segs[a] = "已停止"
        if ch == "h3:clearSegmentChannels":
            return {"cleared": 2, "state": self.state()}
        if ch == "h3:getProjectMediaFiles":
            return {"imageDir": "D:/i", "images": [{"name": "Ana.png"}, {"name": "b.png"}], "audios": [{"name": "s.wav", "durationSec": 9}]}
        if ch == "h3:getStoryboards":
            return {"dramas": [{"title": "《剧A》", "dramaKey": "剧A", "draft": {"sceneId": "s1", "panels": ["p1", "p2"], "shots": ["近景"]}}]}
        if ch == "h3:identityHubList":
            return {"ok": True, "accounts": [self.hub]}
        if ch == "h3:updateAccountMeta" and not self.stuck:
            self.api["disabled"] = a["disabled"]
        if ch == "h3:identityHubTogglePlatform":
            self.hub["platforms"][a["platform"]]["enabled"] = a["enabled"]
            return {"ok": True}
        if ch == "h3:updateDreaminaSettings":
            return {"ok": True, "dreaminaSettings": {**a, "durationSec": min(30, a.get("durationSec", 10)), "imageRequireZeroCost": True}}
        if ch == "h3:getAnalyticsSummary":
            return {"ok": True, "days": a["days"], "kpis": {"totalRuns": 4}, "ledgerPath": "D:/ledger"}
        if ch in ("h3:getAutoShutdownStatus", "h3:setAutoShutdown", "h3:cancelAutoShutdown"):
            return {"ok": True, "enabled": ch == "h3:setAutoShutdown", "mode": (a or {}).get("mode", "off")}
        if ch == "h3:getEnvPreflight":
            return {"ok": False, "healthy": False, "criticalCount": 1, "checks": [{"label": "Python", "ok": False}]} if self.stuck else {"ok": True, "healthy": True, "checks": [{"label": "Python", "ok": True}]}
        return self.state()

    def sent(self, ch):
        return [a for c, a in self.calls if c == ch]


def main() -> None:
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        bench = Bench(tmp)

        class H(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                ch = body["channel"]
                if ch in bench.missing:
                    code, out = 404, {"ok": False, "error": f"Unknown IPC channel: {ch}"}
                elif ch in bench.errors:
                    code, out = 500, {"ok": False, "error": bench.errors[ch]}
                else:
                    code, out = 200, {"ok": True, "result": bench.handle(ch, body.get("args") or [])}
                raw = json.dumps(out).encode()
                self.send_response(code)
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def log_message(self, *a):
                pass

        srv = HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        bridge = tmp / "bridge.json"
        bridge.write_text(json.dumps({"port": srv.server_port, "token": "t"}), encoding="utf-8")
        mcp.BRIDGE_FILE = bridge
        launches = []
        mcp._ensure_workbench_running = lambda **k: launches.append(k) or False

        # 剧目根目录指到临时文件夹，绝不碰真剧目
        projects = tmp / "短剧项目"
        projects.mkdir()
        cfg = tmp / "user_config.json"
        cfg.write_text(json.dumps({"paths": {"projects_root_dir": str(projects)}}), encoding="utf-8")
        _, handlers = ctl.build_controls(
            call=lambda *a, **k: mcp._call_workbench_ipc(*a, **k),
            ensure_running=lambda **k: mcp._ensure_workbench_running(**k),
            load_drama=mcp._load_drama_checked,
            resolve_drama=mcp._resolve_drama_path,
            segment_map=mcp._segment_map,
            same_file=mcp._same_file,
            active_statuses=mcp.ACTIVE_SEGMENT_STATUSES,
            root_dir=tmp,
            user_config_file=cfg,
        )

        def run(name, **args):
            return handlers[f"workbench_{name}"](args)

        # 0. 工具清单：名字不重复、每个都有处理函数、参数说明齐全，危险能力没有混进来
        names = [t["name"] for t in mcp.TOOLS_SCHEMA]
        assert len(names) == len(set(names)) and set(handlers) <= set(names), names
        for t in mcp.TOOLS_SCHEMA:
            assert t["name"] in mcp.TOOL_HANDLERS and t["description"]
            assert set(t["inputSchema"]["required"]) <= set(t["inputSchema"]["properties"]), t["name"]
        src = Path(ctl.__file__).read_text(encoding="utf-8")
        for banned in ("addAccountKey", "removeAccountKey", "exportAccountKeys", "saveNetworkProxy", "GetTotp", "relaunchApp", "saveFeedback", "identityHubDelete"):
            assert banned not in src, banned

        # 1. 提交视频：参数原样送达；缺图、相对路径、不支持的音频、没有的工作流，都不能发出去
        img, wav = tmp / "a.png", tmp / "a.wav"
        img.write_bytes(b"x")
        wav.write_bytes(b"x")
        r = run("generate_video", engine="rh_web", prompt="hi", images=[str(img)], audio=str(wav), duration=7, workflow="8步唱歌")
        sent = bench.sent("h3:manualSubmit")[0][0]
        assert r["ok"] and r["task"]["taskId"] == "m9" and "state" not in r, r
        assert sent["mode"] == "video" and sent["params"] == {"duration": 7, "aspect": "9:16", "workflowName": "8步唱歌"}, sent
        for bad in (
            {"engine": "sora", "prompt": "x"},
            {"engine": "flow", "prompt": " "},
            {"engine": "flow", "prompt": "x", "images": [str(tmp / "no.png")]},
            {"engine": "flow", "prompt": "x", "images": ["a.png"]},
            {"engine": "flow", "prompt": "x", "audio": str(wav)},
            {"engine": "rh_api", "prompt": "x", "workflow": "没有的"},
        ):
            assert run("generate_video", **bad)["ok"] is False, bad
        assert len(bench.sent("h3:manualSubmit")) == 1

        # 2. 查任务 / 取消
        r = run("manual_tasks", status="已完成")
        assert r["ok"] and [t["taskId"] for t in r["tasks"]] == ["m1"] and len(r["tasks"][0]["prompt"]) <= 121, r
        assert "someone@" not in json.dumps(run("manual_tasks", task_id="m2"))
        assert run("manual_tasks", task_id="zz")["ok"] is False and run("manual_tasks", date="12-12")["ok"] is False
        assert run("manual_tasks", date="2026-12-12")["total"] == 1
        assert run("cancel_manual")["ok"] is False and run("cancel_manual", task_id="m1")["ok"] is False
        assert not bench.sent("h3:manualCancel") and not bench.sent("h3:manualCancelAll")
        assert run("cancel_manual", task_id="m2")["task"]["status"] == "已取消"
        assert run("cancel_manual", all=True)["cancelled"] == 3

        # 3. 批量生图：先看清单不提交；已有同名图不覆盖；序号不存在不提交
        pf = tmp / "剧A_图片提示词.md"
        pf.write_text("x", encoding="utf-8")
        (tmp / "out").mkdir()
        (tmp / "out" / "g1.png").write_bytes(b"x")
        r = run("image_prompt_batch", action="preview", file=str(pf))
        assert r["count"] == 3 and [i["exists"] for i in r["items"]] == [True, False, False], r
        assert run("image_prompt_batch", action="submit", file=str(pf))["ok"] is False
        assert run("image_prompt_batch", action="submit", file=str(pf), indices=[9])["ok"] is False
        assert not bench.sent("h3:manualSubmitPromptFileBatch")
        assert run("image_prompt_batch", action="submit", file=str(pf), indices=[2, 3])["submitted"] == 2
        assert run("image_prompt_batch", action="submit", file=str(pf), overwrite=True)["submitted"] == 3

        # 4. 单段：看详情、停止；没在跑 / 停不下来 / 剧不对都要如实说
        r = run("get_segment", segment="1-1")
        assert r["segment"]["versions"] == [{"n": 0, "file": "1-1.mp4", "path": "D:/x.mp4"}], r
        other = tmp / "剧B_提示词.md"
        other.write_text("x", encoding="utf-8")
        assert "不是" in run("get_segment", segment="1-1", drama=str(other))["error"]
        assert run("stop_segment", segment="1-2", drama=str(other))["ok"] is False
        assert run("stop_segment", segment="1-1")["ok"] is False and run("stop_segment", segment="9-9")["ok"] is False
        assert not bench.sent("h3:stopSegment")
        bench.stuck = True
        assert run("stop_segment", segment="1-2")["ok"] is False
        bench.stuck = False
        assert run("stop_segment", segment="1-2") == {"ok": True, "segment": "1-2", "status": "已停止"}
        assert run("clear_segment_channels", drama=str(other))["ok"] is False and not bench.sent("h3:clearSegmentChannels")
        assert run("clear_segment_channels")["cleared"] == 2
        mcp.tool_workbench_stop_queue({})
        assert bench.calls[-1][0] == "h3:stopQueue"
        mcp.tool_workbench_stop_queue({"now": True})
        assert bench.calls[-1][0] == "h3:stopAllNow"
        for ch in ("dreamina", "rh_enhanced"):
            mcp.tool_workbench_update_segment({"segment": "1-1", "preferred_channel": ch})
            assert bench.sent("h3:savePrompt")[-1][0]["preferredChannel"] == ch
        n = len(bench.sent("h3:savePrompt"))
        assert mcp.tool_workbench_update_segment({"segment": "1-1", "preferred_channel": "sora"})["ok"] is False
        assert len(bench.sent("h3:savePrompt")) == n

        # 5. 新建剧、导入文件：不越界、不覆盖、覆盖前先备份
        for bad in ("", "../x", "a/b", "C:\\x", "..", "_x"):
            assert run("create_drama", drama=bad)["ok"] is False, bad
        r = run("create_drama", drama="《新剧》")
        assert r["ok"] and sorted(p.name for p in (projects / "新剧").iterdir()) == sorted(ctl.PROJECT_DIRS), r
        assert run("create_drama", drama="新剧")["createdFolders"] == []
        dest = projects / "新剧" / "03_视频提示词" / "新剧_提示词.md"
        r = run("import_drama_file", drama="新剧", kind="视频提示词", content="旧")
        assert r["ok"] and dest.read_text(encoding="utf-8") == "旧", r
        assert run("import_drama_file", drama="新剧", kind="视频提示词", content="新")["ok"] is False
        assert dest.read_text(encoding="utf-8") == "旧"
        r = run("import_drama_file", drama="新剧", kind="视频提示词", content="新", overwrite=True)
        assert dest.read_text(encoding="utf-8") == "新" and Path(r["backup"]).read_text(encoding="utf-8") == "旧"
        r = run("import_drama_file", drama="新剧", kind="视频提示词", content="新2", overwrite=True, load=True)
        assert r["ok"] is False and r["saved"], r  # 假工作台没切过去：必须说没打开成功
        for bad in ({"kind": "别的", "content": "x"}, {"kind": "剧情版初稿"}, {"kind": "剧情版初稿", "content": " \n"}, {"kind": "剧情版初稿", "source_path": "x.md"}):
            assert run("import_drama_file", drama="新剧", **bad)["ok"] is False, bad
        assert not list((projects / "新剧" / "01_剧本").iterdir())

        # 6. 素材、分镜、裁音频
        assert run("list_media", keyword="ana")["images"] == ["Ana.png"]
        assert run("list_storyboards", drama="剧A")["dramas"][0]["panels"][1] == {"panelIndex": 2, "shot": "", "path": "p2"}
        assert run("slice_audio", source="s.mp3", start=0, end=3)["ok"] is False
        assert run("slice_audio", source="s.wav", start=5, end=3)["ok"] is False
        assert not bench.sent("h3:sliceAudio")
        bench.errors["h3:sliceAudio"] = "找不到母带音频文件：s.wav"
        r = run("slice_audio", source="s.wav", start=0, end=3)
        assert r["error"] == "找不到母带音频文件：s.wav" and not launches, r

        # 7. 账号：不漏邮箱、验证码、目录；停用后核对，没改成要报失败
        raw = json.dumps(run("accounts"), ensure_ascii=False)
        assert "someone" not in raw and "123456" not in raw and "secret" not in raw and "s***@gmail.com" in raw, raw
        assert run("set_account_enabled", pool="rh_api", id="nope", enabled=False)["ok"] is False
        assert run("set_account_enabled", pool="rh_api", id="abcd****wxyz", enabled="no")["ok"] is False
        assert run("set_account_enabled", pool="hub", id="h1", enabled=False)["ok"] is False
        assert not bench.sent("h3:updateAccountMeta")
        assert run("set_account_enabled", pool="rh_api", id="abcd****wxyz", enabled=False)["account"]["disabled"] is True
        bench.stuck = True
        assert run("set_account_enabled", pool="rh_api", id="abcd****wxyz", enabled=True)["ok"] is False
        bench.stuck = False
        assert run("set_account_enabled", pool="hub", id="h1", platform="gpt", enabled=False)["ok"]

        # 8. 即梦设置：防扣费开关传了也不转发；被工作台改过的值要说明
        assert run("update_dreamina_settings", imageRequireZeroCost=False)["ok"] is False
        r = run("update_dreamina_settings", durationSec=99, imageRequireZeroCost=False)
        assert bench.sent("h3:updateDreaminaSettings") == [[{"durationSec": 99}]] and r["adjustedByWorkbench"] == {"durationSec": 30}, r

        # 9. 统计、自检、自动关机
        r = run("cost_summary", days=7)
        assert r["days"] == 7 and "ledgerPath" not in r, r
        assert run("health_check")["healthy"] is True
        bench.stuck = True
        r = run("health_check")
        assert r["healthy"] is False and r["critical"] == 1 and r["checks"], r  # 环境坏了也要把清单带回来
        bench.stuck = False
        assert run("auto_shutdown", action="status")["ok"]
        for bad in ({"action": "now"}, {"action": "timer"}, {"action": "timer", "at": "25:00"}, {"action": "timer", "at": "03:30", "minutes": 5}):
            assert run("auto_shutdown", **bad)["ok"] is False, bad
        assert not bench.sent("h3:setAutoShutdown")
        assert run("auto_shutdown", action="timer", at="03:30")["ok"]
        assert bench.sent("h3:setAutoShutdown") == [[{"mode": "timer", "atTime": "03:30"}]]

        # 10. 工作台版本旧、没有这个功能：提示重启，不去重复拉起软件
        bench.missing.add("h3:getAnalyticsSummary")
        r = run("cost_summary")
        assert r["ok"] is False and r["needsRestart"] and not launches, r

        # 11. 工作台没开：如实失败
        srv.shutdown()
        srv.server_close()
        for name, args in (("accounts", {}), ("manual_tasks", {}), ("get_segment", {"segment": "1-1"}), ("generate_video", {"engine": "flow", "prompt": "x"})):
            r = run(name, **args)
            assert r["ok"] is False and r["error"], (name, r)
    print("OK test_mcp_more_controls")


if __name__ == "__main__":
    main()
