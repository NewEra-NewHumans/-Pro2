#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""执行器状态文件 (runner_status.py)

flow_runner.py / dreamina_runner.py 带 --status-file 启动时使用：
  1. 工作台关掉后执行器继续跑完：标准输出的管道断了不再报错退出；
  2. 进度和结果写进状态文件，工作台重启后照着这个文件接着等，不重新提交；
  3. 每 5 秒更新一次文件时间（心跳）。只看进程号不可靠：电脑重启后号码会被别的程序用掉。

也当启动器用：python runner_status.py <执行器.py> <参数...>
  Electron 退出时 Windows 会把它直接启动的程序一起关掉，再隔一层启动就不受影响。
  输出和退出码原样传回工作台。
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any

HEARTBEAT_SEC = 5
_lock = threading.Lock()


class _TolerantStream:
    """工作台退出后管道断开，写不进去就算了，不能让正在等成片的执行器跟着崩掉。"""

    def __init__(self, stream: Any) -> None:
        self._stream = stream

    def write(self, text: str) -> int:
        try:
            return self._stream.write(text)
        except (OSError, ValueError):
            return len(text)

    def flush(self) -> None:
        try:
            self._stream.flush()
        except (OSError, ValueError):
            pass

    def __getattr__(self, name: str) -> Any:
        return getattr(self._stream, name)


def write_status(path: Path, obj: dict[str, Any]) -> bool:
    """原子写入。工作台正好在读时 Windows 会拒绝替换，稍等再试。"""
    payload = {"pid": os.getpid(), "updatedAt": int(time.time() * 1000), **obj}
    with _lock:
        tmp = path.with_suffix(path.suffix + ".tmp")
        for _ in range(10):
            try:
                path.parent.mkdir(parents=True, exist_ok=True)
                tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
                os.replace(str(tmp), str(path))
                return True
            except OSError:
                time.sleep(0.1)
    return False


def _beat(path: Path) -> None:
    while True:
        time.sleep(HEARTBEAT_SEC)
        with _lock:
            try:
                os.utime(path, None)
            except OSError:
                pass


def start(path: Path) -> None:
    """进入「工作台关掉也继续跑」模式。"""
    sys.stdout = _TolerantStream(sys.stdout)
    sys.stderr = _TolerantStream(sys.stderr)
    threading.Thread(target=_beat, args=(path,), daemon=True).start()


if __name__ == "__main__":
    raise SystemExit(
        subprocess.call(
            [sys.executable, *sys.argv[1:]],
            stdin=subprocess.DEVNULL,
            stdout=sys.stdout,  # 必须显式传：不开控制台窗口时 Windows 不会自动继承，输出会全部丢失
            stderr=sys.stderr,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    )
