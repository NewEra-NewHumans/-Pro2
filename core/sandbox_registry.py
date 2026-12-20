"""
企业级浏览器沙盒与端口频段单一真相注册表（Python 侧）
与 Node.js `main/core/sandbox_manager.cjs` 共读同一份 `port_bands.json`，
确保所有引擎端口频段 100% 物理隔离且永不侵占 9222 应急备用浏览器端口。
"""

from __future__ import annotations

import json
import re
from pathlib import Path

WORKFLOW_ROOT = Path(__file__).resolve().parent.parent
PORT_BANDS_PATH = WORKFLOW_ROOT / "core" / "H3批量生成器" / "resources" / "app" / "main" / "core" / "port_bands.json"

DEFAULT_PORT_BANDS = {
    "fallback_browser_port": 9222,
    "bands": {
        "flow": {"start": 21000, "end": 21999, "label": "Google Flow"},
        "dreamina": {"start": 22000, "end": 22999, "label": "Dreamina"},
        "gpt": {"start": 23000, "end": 23999, "label": "ChatGPT"},
        "grok": {"start": 24000, "end": 24999, "label": "Grok"},
    },
}


def load_port_bands() -> dict:
    try:
        if PORT_BANDS_PATH.exists():
            parsed = json.loads(PORT_BANDS_PATH.read_text(encoding="utf-8-sig"))
            if isinstance(parsed, dict) and isinstance(parsed.get("bands"), dict):
                return parsed
    except Exception:
        pass
    return DEFAULT_PORT_BANDS


def stable_hash31(text: str) -> int:
    h = 0
    for ch in str(text or ""):
        h = (h * 31 + ord(ch)) & 0x7FFFFFFF
    return h


def sanitize_account_slug(raw: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_-]+", "_", str(raw or "default").strip()).strip("_")
    return cleaned or "default"


def get_fallback_browser_port() -> int:
    cfg = load_port_bands()
    return int(cfg.get("fallback_browser_port") or 9222)


def allocate_account_port(engine: str, account_id: str = "default", browser_type: str = "chrome") -> int:
    """为指定引擎与账号分配该引擎专属频段内的确定性 CDP 端口（与 Node.js 算法 100% 一致，永不返回 9222）。"""
    cfg = load_port_bands()
    eng = str(engine or "").strip().lower()
    band = (cfg.get("bands") or {}).get(eng) or {"start": 25000, "end": 25999}
    start = int(band.get("start", 25000))
    end = int(band.get("end", 25999))
    span = max(1, end - start)
    key = f"{eng}::{str(browser_type or 'chrome').strip().lower()}::{str(account_id or 'default').strip()}"
    h = stable_hash31(key)
    port = start + 1 + (h % span)
    if port == get_fallback_browser_port():
        port += 1
    return port


def get_sandbox_user_data_dir(
    engine: str,
    account_id: str = "default",
    browser_type: str = "chrome",
    workflow_root: Path | str | None = None,
    ensure_dir: bool = True,
) -> Path:
    root = Path(workflow_root) if workflow_root else WORKFLOW_ROOT
    eng = re.sub(r"[^a-z0-9_-]+", "_", str(engine or "misc").strip().lower())
    bt = re.sub(r"[^a-z0-9_-]+", "_", str(browser_type or "chrome").strip().lower())
    slug = sanitize_account_slug(account_id)

    if eng == "flow":
        legacy = root / ".runtime" / "flow_profiles" / f"{bt}_{slug}"
        if legacy.exists():
            return legacy
    elif eng == "dreamina":
        legacy = root / ".runtime" / "dreamina_profiles" / f"{bt}_{slug}"
        if legacy.exists():
            return legacy

    sandbox_dir = root / ".runtime" / "browser_sandboxes" / eng / f"{bt}_{slug}"
    if ensure_dir:
        sandbox_dir.mkdir(parents=True, exist_ok=True)
    return sandbox_dir
