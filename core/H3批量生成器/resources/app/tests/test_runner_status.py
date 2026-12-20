# -*- coding: utf-8 -*-
"""回归测试：执行器状态文件与「只取回、不提交」模式。不联网、不开浏览器。"""
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

CORE = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(CORE))
import flow_runner  # noqa: E402
import runner_status  # noqa: E402


class RunnerStatusTest(unittest.TestCase):
    def test_keeps_running_after_workbench_closes_pipe(self):
        with tempfile.TemporaryDirectory() as d:
            sf = Path(d) / "s.json"
            code = (
                "import sys,time;from pathlib import Path;import runner_status as r;p=Path(sys.argv[1]);"
                "r.write_status(p,{'done':False});r.start(p);print('a',flush=True);time.sleep(1);"
                "[print('b',flush=True) for _ in range(50)];r.write_status(p,{'done':True})"
            )
            p = subprocess.Popen([sys.executable, "-c", code, str(sf)], cwd=CORE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            p.stdout.readline()
            p.stdout.close()
            p.stderr.close()
            p.wait(timeout=30)
            self.assertTrue(json.loads(sf.read_text(encoding="utf-8"))["done"])

    def test_heartbeat_touches_file(self):
        with tempfile.TemporaryDirectory() as d, mock.patch.object(runner_status, "HEARTBEAT_SEC", 0.05):
            sf = Path(d) / "s.json"
            runner_status.write_status(sf, {})
            os.utime(sf, (1, 1))
            out, err = sys.stdout, sys.stderr
            try:
                runner_status.start(sf)
                time.sleep(0.4)
            finally:
                sys.stdout, sys.stderr = out, err
            self.assertGreater(sf.stat().st_mtime, 1000)

    def test_launcher_passes_exit_code_and_output(self):
        r = subprocess.run([sys.executable, str(CORE / "runner_status.py"), "-c", "print('hi');raise SystemExit(3)"], capture_output=True, text=True)
        self.assertEqual((r.returncode, r.stdout.strip()), (3, "hi"))


class CollectOnlyTest(unittest.TestCase):
    """跑真的 run_flow_task，浏览器换成假的：只能打开原项目并下载，不能有任何提交动作。"""

    def test_collect_never_submits(self):
        page = mock.MagicMock()
        page.url = "https://flow.google.com/project/abc"
        page.evaluate.return_value = [{"url": "https://flow-content.google/video/1", "isVideoTag": True, "x": 0, "y": 0}]
        ctx = mock.MagicMock(pages=[])
        ctx.new_page.return_value = page
        ctx.request.get.return_value = mock.MagicMock(ok=True, headers={"content-type": "video/mp4"}, body=lambda: b"\0\0\0\x20ftyp" + b"x" * 90000)
        pw = mock.MagicMock()
        pw.__enter__.return_value.chromium.connect_over_cdp.return_value.contexts = [ctx]
        banned = ["open_fresh_flow_project", "configure_flow_generation_settings", "upload_and_attach_ingredients",
                  "human_click_locator", "approve_flow_video_generation", "clear_flow_site_storage_keep_cookies"]
        patches = {n: mock.DEFAULT for n in banned}
        with tempfile.TemporaryDirectory() as d, mock.patch.multiple(
            flow_runner, sync_playwright=lambda: pw, ensure_stealth_chrome_cdp=mock.MagicMock(return_value="x"),
            fetch_and_report_live_flow_quota=mock.MagicMock(), sync_credits_after_generation=mock.MagicMock(return_value=None),
            warmup_recaptcha_enterprise=mock.MagicMock(), detect_abnormal_activity_error=mock.MagicMock(return_value=False),
            _sweep_popups=None,
        ), mock.patch.multiple(flow_runner, **patches) as m:
            out = Path(d) / "o.mp4"
            res = flow_runner.run_flow_task(prompt="", output_path=out, project_url=page.url, project_name="__manual__", collect_only=True)
            self.assertTrue(res["ok"])
            self.assertGreater(out.stat().st_size, 80000)
            page.goto.assert_called_once()
            self.assertEqual(page.goto.call_args.args[0], page.url)
            for name in banned:
                m[name].assert_not_called()
            page.locator.assert_not_called()


if __name__ == "__main__":
    unittest.main()
