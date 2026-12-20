import json
import os
import sys
from pathlib import Path

# 统一工作流根目录 (E:\全套工作流)
CORE_DIR = Path(__file__).parent.resolve()
WORKFLOW_ROOT = CORE_DIR.parent.resolve()
BASE_DIR = WORKFLOW_ROOT

# 将所有 Python 字节码缓存统一收纳至 .runtime/__pycache__
RUNTIME_DIR = WORKFLOW_ROOT / ".runtime"
PYCACHE_DIR = RUNTIME_DIR / "__pycache__"
BROWSER_PROFILE_DIR = RUNTIME_DIR / "browser_profile"
BRAVE_PROFILE_DIR = RUNTIME_DIR / "brave_ai_profile"
BRAVE_PROFILES_ROOT = RUNTIME_DIR / "brave_profiles"
DEFAULT_BRAVE_PROFILE_NAME = "agent for video"
FIREFOX_PROFILE_DIR = RUNTIME_DIR / "firefox_profile"
FIREFOX_MCP_PROFILE_DIR = RUNTIME_DIR / "firefox_mcp_profile"
LOGS_DIR = RUNTIME_DIR / "logs"
sys.pycache_prefix = str(PYCACHE_DIR)

# 个人数据库与剧目资产默认目录 (workspace_data 固定默认路径体系)
WORKSPACE_DATA_DIR = WORKFLOW_ROOT / "workspace_data"
USER_CONFIG_DIR = WORKSPACE_DATA_DIR / "config"
USER_CONFIG_FILE = USER_CONFIG_DIR / "user_config.json"
SCRIPTS_DIR = WORKSPACE_DATA_DIR / "scripts_md"
DEFAULT_SCRIPTS_DRAFT_DIR = SCRIPTS_DIR / "01_初稿"
DEFAULT_SCRIPTS_FINAL_DIR = SCRIPTS_DIR / "02_定稿"
SCENES_DIR = WORKSPACE_DATA_DIR / "scenes_json"
DEFAULT_H3_PROMPTS_DIR = WORKSPACE_DATA_DIR / "h3_prompts"
OUTPUT_DIR = WORKSPACE_DATA_DIR / "output"
DEFAULT_DRAFT_STORYBOARD_DIR = WORKSPACE_DATA_DIR / "初稿分镜"
DEFAULT_FINAL_PANELS_DIR = WORKSPACE_DATA_DIR / "定稿分镜"
DEFAULT_VIDEO_OUTPUT_DIR = WORKSPACE_DATA_DIR / "视频片段"

DEFAULT_PATHS_MAP = {
    "h3_prompts_dir": str(DEFAULT_H3_PROMPTS_DIR),
    "draft_scripts_dir": str(DEFAULT_SCRIPTS_DRAFT_DIR),
    "draft_storyboard_dir": str(DEFAULT_DRAFT_STORYBOARD_DIR),
    "final_scripts_dir": str(DEFAULT_SCRIPTS_FINAL_DIR),
    "final_panels_dir": str(DEFAULT_FINAL_PANELS_DIR),
    "video_output_dir": str(DEFAULT_VIDEO_OUTPUT_DIR),
}

# 知识库与本地技能目录
KNOWLEDGE_DIR = WORKFLOW_ROOT / "knowledge"
SKILLS_DIR = WORKFLOW_ROOT / ".agents" / "skills"

for _d in (
    RUNTIME_DIR,
    PYCACHE_DIR,
    BROWSER_PROFILE_DIR,
    BRAVE_PROFILE_DIR,
    FIREFOX_PROFILE_DIR,
    FIREFOX_MCP_PROFILE_DIR,
    LOGS_DIR,
    USER_CONFIG_DIR,
    SCENES_DIR,
    OUTPUT_DIR,
):
    os.makedirs(_d, exist_ok=True)


def _normalize_configured_path(raw_path: str, default_path: Path, create: bool = False) -> Path:
    if not raw_path or not str(raw_path).strip():
        return default_path
    s = str(raw_path).strip()
    p = Path(s)
    # 若跨机器解压纯净包后旧盘符下的 workspace_data 不存在，自动对齐到当前工作区的 workspace_data
    norm_s = s.replace("/", "\\")
    marker = "\\workspace_data\\"
    idx = norm_s.lower().find(marker)
    if idx != -1 and not p.exists():
        rel_sub = norm_s[idx + len(marker) :].strip("\\")
        rebased = WORKSPACE_DATA_DIR / Path(rel_sub)
        if create:
            os.makedirs(rebased, exist_ok=True)
        return rebased
    if not p.is_absolute():
        abs_p = (WORKFLOW_ROOT / p).resolve()
        if create:
            os.makedirs(abs_p, exist_ok=True)
        return abs_p
    try:
        if create:
            os.makedirs(p, exist_ok=True)
        return p
    except Exception:
        return default_path


def load_user_config() -> dict:
    default_cfg = {
        "initialized": False,
        "deploy_scope": "script_and_h3",
        "script_doc_url": "",
        "google_doc_url": "",
        "default_platform": "grok",
        "browser_engine": "brave",
        "brave_profile_name": DEFAULT_BRAVE_PROFILE_NAME,
        "brave_cdp_port": 9223,
        "video_engine": "rh",
        "grok_url": "https://grok.com/imagine",
        "chatgpt_url": "https://chatgpt.com/",
        "table_layout": {
            "cols_per_row": 7,
            "table_width_pt": 994,
            "col_width_pt": 142,
            "aspect_ratio": "9:16",
        },
        "paths": dict(DEFAULT_PATHS_MAP),
        "flow_config": {
            "ref_mode": "ingredients",
            "aspect_ratio": "9:16",
            "model": "veo_3_1_lite",
            "resolution": "720p",
            "duration": 8,
            "batch_count": 1,
        },
        "ai_active_engines": [],
    }
    if USER_CONFIG_FILE.exists():
        try:
            loaded = json.loads(USER_CONFIG_FILE.read_text(encoding="utf-8-sig"))
            if isinstance(loaded, dict):
                loaded_paths = loaded.get("paths")
                loaded_flow = loaded.get("flow_config")
                default_cfg.update({k: v for k, v in loaded.items() if v != "" and k not in ("paths", "flow_config")})
                merged_paths = dict(DEFAULT_PATHS_MAP)
                if isinstance(loaded_paths, dict):
                    for pk, pv in loaded_paths.items():
                        if pv and str(pv).strip():
                            merged_paths[pk] = str(pv).strip()
                default_cfg["paths"] = merged_paths
                if isinstance(loaded_flow, dict):
                    default_cfg["flow_config"].update({k: v for k, v in loaded_flow.items() if v != "" and v is not None})
        except Exception:
            pass
    return default_cfg


def notify_workbench_control(payload: dict) -> dict:
    """向视频工作台 Pro 本地控制接口 (127.0.0.1:18923/api/ai-control) 实时推送状态或控制指令"""
    import urllib.request

    try:
        req_data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        headers = {"Content-Type": "application/json; charset=utf-8"}
        try:
            bridge = json.loads((WORKFLOW_ROOT / ".runtime" / "workbench_mcp_bridge.json").read_text(encoding="utf-8"))
            if bridge.get("token"):
                headers["X-H3-Token"] = str(bridge["token"])
        except Exception:
            pass
        req = urllib.request.Request(
            "http://127.0.0.1:18923/api/ai-control",
            data=req_data,
            headers=headers,
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=1.2) as resp:
            return json.loads(resp.read().decode("utf-8", errors="ignore"))
    except Exception:
        return {"ok": False}


def set_ai_engine_active(engine_name: str, active: bool) -> None:
    """控制工作台顶栏 AI 操控闪烁指示灯（干脆闪烁，跑完即停）"""
    eng = str(engine_name or "").strip().lower()
    if not eng:
        return
    try:
        cfg = load_user_config()
        cur_list = [str(x).lower() for x in (cfg.get("ai_active_engines") or []) if x]
        if active:
            if eng not in cur_list:
                cur_list.append(eng)
        else:
            cur_list = [x for x in cur_list if x != eng]
        cfg["ai_active_engines"] = cur_list
        USER_CONFIG_FILE.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass
    notify_workbench_control({"action": "ai_engine_active", "engine": eng, "active": bool(active)})


def sync_ai_settings_patch(patch: dict) -> dict:
    """将 AI 执行时使用的平台/引擎/模型/时长/路径实时写回 user_config.json 并通知工作台立即同步 UI"""
    cfg = load_user_config()
    for k, v in (patch or {}).items():
        if v is None:
            continue
        if k in ("paths", "flow_config", "h3_workflow") and isinstance(v, dict):
            cfg.setdefault(k, {}).update({sk: sv for sk, sv in v.items() if sv is not None})
        else:
            cfg[k] = v
    try:
        USER_CONFIG_FILE.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass
    notify_workbench_control({"action": "sync_config", "patch": patch})
    return cfg


_CFG = load_user_config()
_CFG_PATHS = _CFG.get("paths") or {}

H3_PROMPTS_DIR = _normalize_configured_path(_CFG_PATHS.get("h3_prompts_dir", ""), DEFAULT_H3_PROMPTS_DIR)
SCRIPTS_DRAFT_DIR = _normalize_configured_path(_CFG_PATHS.get("draft_scripts_dir", ""), DEFAULT_SCRIPTS_DRAFT_DIR)
DRAFT_STORYBOARD_DIR = _normalize_configured_path(_CFG_PATHS.get("draft_storyboard_dir", ""), DEFAULT_DRAFT_STORYBOARD_DIR)
OUTPUT_DIR = DRAFT_STORYBOARD_DIR
SCRIPTS_FINAL_DIR = _normalize_configured_path(_CFG_PATHS.get("final_scripts_dir", ""), DEFAULT_SCRIPTS_FINAL_DIR)
FINAL_PANELS_DIR = _normalize_configured_path(_CFG_PATHS.get("final_panels_dir", ""), DEFAULT_FINAL_PANELS_DIR)
VIDEO_OUTPUT_DIR = _normalize_configured_path(_CFG_PATHS.get("video_output_dir", ""), DEFAULT_VIDEO_OUTPUT_DIR)

# Google 文档链接（剧本源文档 & 生图排版目标文档）
SCRIPT_DOC_URL = _CFG.get("script_doc_url", "")
GOOGLE_DOC_URL = _CFG.get("google_doc_url", "")

# 生图平台入口
GROK_URL = _CFG.get("grok_url", "https://grok.com/imagine")
CHATGPT_URL = _CFG.get("chatgpt_url", "https://chatgpt.com/")
DEFAULT_PLATFORM = _CFG.get("default_platform", "grok")
BROWSER_ENGINE = str(_CFG.get("browser_engine") or "brave").strip().lower()
BRAVE_CDP_PORT = int(_CFG.get("brave_cdp_port") or 9223)
BRAVE_PROFILE_NAME = str(_CFG.get("brave_profile_name") or DEFAULT_BRAVE_PROFILE_NAME).strip() or DEFAULT_BRAVE_PROFILE_NAME
if _CFG.get("firefox_profile_dir") and str(_CFG.get("firefox_profile_dir")).strip():
    FIREFOX_PROFILE_DIR = Path(str(_CFG.get("firefox_profile_dir")).strip())


def _safe_profile_slug(name: str) -> str:
    import re as _re
    s = _re.sub(r'[\\/:*?"<>|]+', "_", str(name or "").strip()).strip(". ")
    s = _re.sub(r"\s+", "_", s)
    return s or "agent_for_video"


def _sync_brave_profile_display_name(user_data_dir: Path, display_name: str) -> None:
    """将沙盒内 Default 分身的窗口显示名称同步为用户指定的分身名（如 agent for video），方便任务栏与右上角一眼分辨"""
    if not display_name:
        return
    for rel, path_keys in (
        (Path("Local State"), ("profile", "info_cache", "Default", "name")),
        (Path("Default") / "Preferences", ("profile", "name")),
    ):
        fp = user_data_dir / rel
        if not fp.exists():
            continue
        try:
            obj = json.loads(fp.read_text(encoding="utf-8", errors="ignore"))
            cur = obj
            for k in path_keys[:-1]:
                if not isinstance(cur, dict) or k not in cur or not isinstance(cur[k], dict):
                    cur = None
                    break
                cur = cur[k]
            if isinstance(cur, dict) and cur.get(path_keys[-1]) != display_name:
                cur[path_keys[-1]] = display_name
                tmp = fp.with_suffix(fp.suffix + ".tmp")
                tmp.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8")
                os.replace(tmp, fp)
        except Exception:
            pass


def resolve_brave_profile_binding(profile_name: str | None = None) -> dict:
    """按分身名字解析独立防锁沙盒目录与专属调试端口（方案 B1：绝不与小店 Agent 或日常 Brave 抢锁/串号）"""
    import hashlib as _hashlib

    live_cfg = load_user_config()
    raw_name = (
        str(profile_name).strip()
        if profile_name and str(profile_name).strip()
        else str(live_cfg.get("brave_profile_name") or BRAVE_PROFILE_NAME or DEFAULT_BRAVE_PROFILE_NAME).strip()
    )
    if not raw_name:
        raw_name = DEFAULT_BRAVE_PROFILE_NAME
    base_port = int(live_cfg.get("brave_cdp_port") or BRAVE_CDP_PORT or 9223)

    # 默认短剧分身平滑复用已有 .runtime/brave_ai_profile（保留原有 GPT/Grok/Google 登录态，无需重登）
    is_default_video_profile = raw_name.lower() in (DEFAULT_BRAVE_PROFILE_NAME.lower(), "default", "brave_ai_profile")
    if is_default_video_profile and BRAVE_PROFILE_DIR.exists():
        profile_dir = BRAVE_PROFILE_DIR
        port = base_port
    else:
        slug = _safe_profile_slug(raw_name)
        BRAVE_PROFILES_ROOT.mkdir(parents=True, exist_ok=True)
        profile_dir = BRAVE_PROFILES_ROOT / slug
        profile_dir.mkdir(parents=True, exist_ok=True)
        # 为每个自定义名字稳定分配 9224~9289 范围内的专属端口，避免与 9222(Chrome)/9223(默认短剧) 撞车
        h = int(_hashlib.md5(raw_name.lower().encode("utf-8")).hexdigest()[:4], 16)
        port = 9224 + (h % 66)

    _sync_brave_profile_display_name(profile_dir, raw_name)
    return {
        "name": raw_name,
        "user_data_dir": profile_dir,
        "port": port,
        "cdp_url": f"http://127.0.0.1:{port}",
    }


def list_brave_profiles() -> dict:
    """列出本机系统 Brave 分身及工作流已纳管的命名隔离沙盒分身"""
    sys_profiles = []
    if os.name == "nt":
        sys_ud = Path(os.path.expandvars(r"%LOCALAPPDATA%\BraveSoftware\Brave-Browser\User Data"))
    elif sys.platform == "darwin":
        sys_ud = Path.home() / "Library/Application Support/BraveSoftware/Brave-Browser"
    else:
        sys_ud = Path.home() / ".config/BraveSoftware/Brave-Browser"
    sys_ls = sys_ud / "Local State"
    if sys_ls.exists():
        try:
            cache = json.loads(sys_ls.read_text(encoding="utf-8", errors="ignore")).get("profile", {}).get("info_cache", {})
            for p_dir, info in cache.items():
                sys_profiles.append({"profile_dir": p_dir, "name": info.get("name") or p_dir, "user_name": info.get("user_name") or ""})
        except Exception:
            pass

    managed = []
    active = resolve_brave_profile_binding()
    managed.append({
        "name": active["name"],
        "user_data_dir": str(active["user_data_dir"]),
        "port": active["port"],
        "active": True,
    })
    if BRAVE_PROFILES_ROOT.exists():
        for sub in sorted(BRAVE_PROFILES_ROOT.iterdir()):
            if sub.is_dir() and str(sub) != str(active["user_data_dir"]):
                managed.append({"name": sub.name, "user_data_dir": str(sub), "port": resolve_brave_profile_binding(sub.name)["port"], "active": False})
    return {"active": active, "managed_sandboxes": managed, "system_brave_profiles": sys_profiles}


def find_brave_executable() -> str:
    if sys.platform == "darwin":
        candidates = [
            "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
            str(Path.home() / "Applications/Brave Browser.app/Contents/MacOS/Brave Browser"),
        ]
    elif os.name == "nt":
        candidates = [
            r"C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe",
            r"C:\Program Files (x86)\BraveSoftware\Brave-Browser\Application\brave.exe",
            os.path.expandvars(r"%LOCALAPPDATA%\BraveSoftware\Brave-Browser\Application\brave.exe"),
        ]
    else:
        candidates = [
            "/usr/bin/brave-browser",
            "/usr/bin/brave",
        ]
    for c in candidates:
        if os.path.exists(c):
            return c
    return candidates[0]


BRAVE_EXECUTABLE = find_brave_executable()


def find_chrome_executable() -> str:
    if sys.platform == "darwin":
        candidates = [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            str(Path.home() / "Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
        ]
    elif os.name == "nt":
        candidates = [
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
            os.path.expandvars(r"%LOCALAPPDATA%\Google\Chrome\Application\chrome.exe"),
        ]
    else:
        candidates = [
            "/usr/bin/google-chrome",
            "/usr/bin/google-chrome-stable",
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser",
        ]
    for c in candidates:
        if os.path.exists(c):
            return c
    return candidates[0]


CHROME_EXECUTABLE = find_chrome_executable()
