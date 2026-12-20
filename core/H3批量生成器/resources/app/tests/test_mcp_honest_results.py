# -*- coding: utf-8 -*-
"""回归测试：MCP 接口必须如实汇报结果（不许假成功、不许跑错剧、改单段不许动别的字段）。
用假工作台（本机临时 HTTP 服务）测试，不碰真工作台、不提交任何真实任务。"""
import json
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

CORE_DIR = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(CORE_DIR))
sys.dont_write_bytecode = True
import workbench_mcp_server as mcp  # noqa: E402

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


class FakeBench:
    def __init__(self, tmp: Path):
        self.a = tmp / "剧A_提示词.md"
        self.b = tmp / "剧B_提示词.md"
        for p in (self.a, self.b):
            p.write_text("# t\n", encoding="utf-8")
        self.reset()

    def reset(self):
        self.calls = []
        self.current = self.a
        self.switch_works = True
        self.lock = None
        self.delay = {}
        self.replies = {}
        self.segs = {"1-1": "已完成", "1-2": "未跑", "1-3": "缺图"}

    def state(self):
        return {
            "promptFile": str(self.current),
            "projectTitle": self.current.stem,
            "segments": [{"name": k, "status": v, "duration": 7, "versions": []} for k, v in self.segs.items()],
            "runLock": self.lock,
        }

    def handle(self, channel, args):
        self.calls.append((channel, args))
        if channel in self.delay:
            time.sleep(self.delay[channel])
        if channel in self.replies:
            return self.replies[channel]
        if channel == "h3:loadProject" and self.switch_works:
            self.current = Path(args[0])
        if channel == "h3:runUnfinished" and not self.lock:
            self.segs["1-2"] = "排队中"
        if channel == "h3:runSegments" and not self.lock:
            p = args[0]
            names = p if isinstance(p, list) else [n for n in p["names"] if self.segs[n] != "已完成"]
            for n in names:
                if self.segs[n] != "缺图":
                    self.segs[n] = "排队中"
        if channel == "h3:savePrompt" and args[0].get("rerun") and not self.lock:
            self.segs[args[0]["name"]] = "排队中"
        return self.state()

    def channels(self):
        return [c for c, _ in self.calls]


def main() -> None:
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        bench = FakeBench(tmp)

        class H(BaseHTTPRequestHandler):
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                out = json.dumps({"ok": True, "result": bench.handle(body["channel"], body.get("args") or [])}).encode()
                try:
                    self.send_response(200)
                    self.send_header("Content-Length", str(len(out)))
                    self.end_headers()
                    self.wfile.write(out)
                except OSError:
                    pass

            def log_message(self, *a):
                pass

        srv = HTTPServer(("127.0.0.1", 0), H)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        bridge = tmp / "bridge.json"
        bridge.write_text(json.dumps({"port": srv.server_port, "token": "t"}), encoding="utf-8")
        mcp.BRIDGE_FILE = bridge
        launches = []
        mcp._ensure_workbench_running = lambda **k: launches.append(k) or False

        run, upd = mcp.tool_workbench_run_segments, mcp.tool_workbench_update_segment

        # 1. 正常开跑：切到目标剧，只汇报真的排上队的段
        r = run({"drama": str(bench.b), "segments": ["1-1", "1-2"]})
        assert r["ok"] and r["activeSegments"] == ["1-2"] and r["skippedCompleted"] == ["1-1"], r

        # 2. 目标剧没打开：必须失败，而且绝不能发出开跑指令（旧版会去跑界面上另一部剧）
        for args in ({"drama": str(bench.b)}, {"drama": str(bench.b), "segments": ["1-2"]}):
            bench.reset()
            bench.switch_works = False
            r = run(args)
            assert not r["ok"] and "没有切换到目标剧" in r["error"], r
            assert bench.channels() == ["h3:loadProject"], bench.calls

        # 3. 另一部剧占着、缺图、段号不存在：都不许说成功
        bench.reset()
        bench.lock = {"message": "《别的剧》正在跑"}
        for args in ({}, {"segments": ["1-2"]}, {"segments": ["1-1"], "force_rerun": True}):
            r = run(args)
            assert not r["ok"] and "《别的剧》正在跑" in r["error"], r
        bench.reset()
        r = run({"segments": ["1-3"]})
        assert not r["ok"] and r["notStarted"] == {"1-3": "缺图"}, r
        r = run({"segments": ["9-9"]})
        assert not r["ok"] and "9-9" in r["error"], r
        r = run({"segments": ["1-1"]})
        assert r["ok"] and r["activeSegments"] == [], "已完成的段跳过，不算失败"

        # 4. 改单段：只发送用户给的字段
        bench.reset()
        assert upd({"segment": "1-2", "prompt": "new"})["ok"]
        sent = bench.calls[-1][1][0]
        assert sent == {"name": "1-2", "onlyMeta": False, "rerun": False, "prompt": "new"}, sent
        assert upd({"segment": "1-2", "images": ["a.png"]})["ok"]
        assert "prompt" not in bench.calls[-1][1][0] and "duration" not in bench.calls[-1][1][0]
        assert upd({"segment": "1-2", "preferred_channel": ""})["ok"]
        assert bench.calls[-1][1][0] == {"name": "1-2", "onlyMeta": True, "rerun": False, "preferredChannel": ""}
        n = len(bench.calls)
        assert not upd({"segment": "9-9", "prompt": "x"})["ok"]
        assert not upd({"segment": "1-2"})["ok"]
        assert not upd({"segment": "1-2", "prompt": " "})["ok"]
        assert "h3:savePrompt" not in bench.channels()[n:]
        bench.lock = {"message": "《别的剧》正在跑"}
        r = upd({"segment": "1-2", "prompt": "x", "rerun": True})
        assert not r["ok"] and r["saved"] and "《别的剧》正在跑" in r["error"], r

        # 5. 工作台内层拒绝，外层也必须是失败，且 MCP 标 isError
        bench.reset()
        bench.replies = {
            "h3:manualSubmit": {"ok": False, "error": "找不到参考图"},
            "h3:regenStoryboardPanel": {"ok": False, "error": "BUSY"},
        }
        r = mcp.tool_workbench_generate_image({"prompt": "p"})
        assert not r["ok"] and r["error"] == "找不到参考图", r
        assert not mcp.tool_workbench_regen_storyboard_panel({"sceneId": "s", "panelIndex": 1})["ok"]
        rpc = mcp._handle_rpc_request(
            {"id": 1, "method": "tools/call", "params": {"name": "workbench_generate_image", "arguments": {"prompt": "p"}}}
        )
        assert rpc["result"]["isError"] is True

        # 6. 等不到回复：标「不确定」，绝不自动重发（重发 = 可能扣两次钱）
        bench.reset()
        bench.delay = {"h3:manualSubmit": 0.6}
        real = mcp._call_workbench_ipc
        mcp._call_workbench_ipc = lambda ch, a=None, timeout=8.0: real(ch, a, timeout=0.2 if ch == "h3:manualSubmit" else timeout)
        launches.clear()
        r = mcp.tool_workbench_generate_image({"prompt": "p"})
        mcp._call_workbench_ipc = real
        time.sleep(0.6)
        assert not r["ok"] and r["uncertain"] and bench.channels().count("h3:manualSubmit") == 1 and not launches, r

        # 7. 工作台没开、也拉不起来：如实报失败
        srv.shutdown()
        srv.server_close()
        for r in (
            run({"drama": str(bench.b)}),
            run({}),
            mcp.tool_workbench_load_drama({"drama": str(bench.b)}),
            upd({"drama": str(bench.b), "segment": "1-2", "prompt": "x"}),
        ):
            assert r["ok"] is False and r["error"], r
    print("OK test_mcp_honest_results")


if __name__ == "__main__":
    main()
