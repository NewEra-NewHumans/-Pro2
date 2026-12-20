#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
一键打包「短剧 AI Agent 工作流」纯净分享版 (Release Exporter)
作用：
  将当前文件夹中的【AI 引导总纲 (AGENTS.md / GEMINI.md)】、【本地技能库 (.agents/skills)】、
  【防错知识库 (knowledge)】与【核心自动化引擎 (core)】打包为标准 .zip 与防拦截 .7z 发行包。
  自动剔除：
    - 个人 API Key / 网页席位 / 浏览器登录 Cookie 缓存 (.runtime/browser_profile, h3_runner_settings, pro_accounts_meta)
    - 个人 Google Docs 链接、个人 Google 云盘目录 ID、个人机器身份指纹与私有隧道地址
    - 个人已创作的剧本、分镜图、提示词、视频与日报数据 (workspace_data/*)
    - 实验性半成品与历史备份 (_sandbox)
  完整保留：
    - 全部标准与自定义 H3 ComfyUI 工作流配置及模板 (干爽去BGM终极版 / 8步 / 8步唱歌 / 文武双全固定_api 等，Key 清零)
    - Colab 云盘安全版启动器 (.ipynb)、一键启动器 (.ipynb)、云端部署教程 (.html) 与纯净版 gdrive_bridge_config.json 模板
    - 未初始化的 user_config.json (initialized: false)，解压后自动触发首次使用引导部署
"""

from __future__ import annotations

import json
import re
import sys
import zipfile
from datetime import datetime
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

CORE_DIR = Path(__file__).resolve().parent
WORKFLOW_ROOT = CORE_DIR.parent.resolve()
sys.pycache_prefix = str(WORKFLOW_ROOT / ".runtime" / "__pycache__")


# 无论放在哪一层，这些个人敏感凭证/会话文件绝不进分享包
SENSITIVE_NAME_RE = re.compile(
    r"(^\.env(\..*)?$|\.(pem|key|p12|pfx)$|^h3_runner_settings\.json$|^pro_accounts_meta\.json$|^gemini_config\.json$"
    r"|^\.colab_client_identity\.json$|^\.colab_gateway_url\.txt$"
    r"|^credentials.*\.json$|^token.*\.json$|^cookies?(\.|$)"
    r"|^unified_accounts_sandbox\.json$|^feedback_config\.json$|^workbench_mcp_bridge\.json$)",
    re.IGNORECASE,
)
# 密钥的三种落盘形态：mac_b64 / safeStorage / Windows DPAPI 十六进制串
STORED_KEY_RE = re.compile(rb"mac_b64:[A-Za-z0-9+/=]{16,}|\"safe:[A-Za-z0-9+/=]{16,}|\b[0-9a-fA-F]{200,}\b|dpapi:[A-Za-z0-9+/=]{16,}|plain:[A-Z2-7]{16,}|\bsk-[A-Za-z0-9_-]{20,}|\bghp_[A-Za-z0-9]{20,}")


def verify_release_clean(zip_path: Path) -> None:
    """打包后终审校验：零个人资料残留 + JSON/Notebook 语法完整 + 工作流与 Colab 配置文件齐全；任一不通过立即删包报错。"""
    problems = []
    personal_str_re = re.compile(
        r"marsjuly|lushsdf|lb8381121|h3-colab-cluster-hub|strength-walks-fur-impacts|adipex-perceived|"
        r"1jzr1uf7bn4qv|2adjvfk6x9o7g|1fvwgCgz30N5up|1WMbf5G8A4|1xIF8S368bN9PnECOiY|"
        r"1VTix_1beU8klD96IFZ8aFZg1Q9U9SmESjZ9g|1gBlTBV_AjZg|1Y0dk_M0omHnV1FJ|成员A",
        re.IGNORECASE,
    )
    required_entries = {
        "workspace_data/config/user_config.json",
        "workspace_data/config/gdrive_bridge_config.json",
        "workspace_data/config/干爽去BGM终极版.json",
        "workspace_data/config/YZ金鱼_MiniMax_H3_Colab_云盘安全版.ipynb",
        "core/H3批量生成器/resources/app/portable_seed.json",
        "core/H3批量生成器/resources/app/workflow_templates.json",
        "core/H3批量生成器/resources/app/干爽去BGM终极版.json",
        "core/H3批量生成器/resources/app/YZ金鱼_MiniMax_H3_Colab_云盘安全版.ipynb",
        "core/H3批量生成器/resources/app/gdrive_bridge_engine.cjs",
        "core/H3批量生成器/resources/app/colab_gateway_builtin.cjs",
        "core/H3批量生成器/resources/app/main/project_state.cjs",
        "core/H3批量生成器/resources/app/main/analytics_ledger.cjs",
        "core/H3批量生成器/resources/app/main/rh_enhanced_engine.cjs",
        "core/H3批量生成器/resources/app/main/wizard_scanner.cjs",
        "core/H3批量生成器/resources/app/main/ipc_wizard.cjs",
        "core/H3批量生成器/resources/app/main/manual_studio.cjs",
        "core/H3批量生成器/resources/app/main/dreamina_engine.cjs",
        "core/H3批量生成器/resources/app/main/env_preflight.cjs",
        "core/H3批量生成器/resources/app/main/core/cloud_updater.cjs",
        "core/H3批量生成器/resources/app/main/core/crypto_utils.cjs",
        "core/H3批量生成器/resources/app/main/core/logger.cjs",
        "core/H3批量生成器/resources/app/main/core/media_server.cjs",
        "core/H3批量生成器/resources/app/main/core/display_watchdog.cjs",
        "core/H3批量生成器/resources/app/main/core/prompt_and_audio.cjs",
        "core/H3批量生成器/resources/app/main/core/swallow.cjs",
        "core/H3批量生成器/resources/app/main/core/workflow_node_guard.cjs",
        "core/H3批量生成器/resources/app/main/core/output_dir_match.cjs",
        "core/H3批量生成器/resources/app/main/core/workflow_resolver.cjs",
        "core/H3批量生成器/resources/app/main/core/auto_shutdown.cjs",
        "core/H3批量生成器/resources/app/main/ipc/ipc_storyboards.cjs",
        "core/H3批量生成器/resources/app/main/ipc/ipc_toolkit.cjs",
        "core/H3批量生成器/resources/app/main/ipc/ipc_system_and_updater.cjs",
        "core/H3批量生成器/resources/app/main/ipc/ipc_colab_and_feedback.cjs",
        "core/H3批量生成器/resources/app/main/ipc/ipc_canvas.cjs",
        "core/H3批量生成器/resources/app/main/ipc/ipc_canvas_gemini.cjs",
        "core/H3批量生成器/resources/app/main/providers/rh_runner_provider.cjs",
        "core/H3批量生成器/resources/app/main/providers/browser_and_flow_sync.cjs",
        "core/H3批量生成器/resources/app/main/providers/rh_web_seats.cjs",
        "core/H3批量生成器/resources/app/main/providers/flow_runner_provider.cjs",
        "core/H3批量生成器/resources/app/main/providers/dreamina_provider.cjs",
        "core/H3批量生成器/resources/app/main/providers/vids_runner_provider.cjs",
        "core/H3批量生成器/resources/app/main/core/identity_hub_manager.cjs",
        "core/H3批量生成器/resources/app/main/ipc/ipc_identity_hub.cjs",
        "core/H3批量生成器/resources/app/main/providers/rh_workflow_driver.cjs",
        "core/H3批量生成器/resources/app/renderer/styles/app_core.css",
        "core/H3批量生成器/resources/app/renderer/styles/app_ux_patches.css",
        "core/H3批量生成器/resources/app/renderer/styles/app_overlays.css",
        "core/H3批量生成器/resources/app/renderer/modules/studio_core.js",
        "core/H3批量生成器/resources/app/renderer/views/accounts_and_webseats_view.js",
        "core/H3批量生成器/resources/app/renderer/views/settings_and_presets_view.js",
        "core/H3批量生成器/resources/app/renderer/views/colab_modal.js",
        "core/H3批量生成器/resources/app/renderer/views/world_clock_and_ui_widgets.js",
        "core/H3批量生成器/resources/app/renderer/views/flow_accounts_view.js",
        "core/H3批量生成器/resources/app/renderer/modules/ux_enhancements.js",
        "core/H3批量生成器/resources/app/renderer/modules/audio_and_multi_drama.js",
        "core/H3批量生成器/resources/app/renderer/modules/update_and_plugins.js",
        "core/H3批量生成器/resources/app/renderer/modules/wizard.js",
        "core/H3批量生成器/resources/app/renderer/modules/wizard_script_reader.js",
        "core/H3批量生成器/resources/app/renderer/modules/wizard_step3.js",
        "core/H3批量生成器/resources/app/renderer/modules/wizard_step4.js",
        "core/H3批量生成器/resources/app/renderer/modules/manual_studio.js",
        "core/H3批量生成器/resources/app/renderer/modules/dreamina_pool.js",
        "core/H3批量生成器/resources/app/renderer/modules/canvas/canvas_state.js",
        "core/H3批量生成器/resources/app/renderer/modules/canvas/canvas_viewport.js",
        "core/H3批量生成器/resources/app/renderer/modules/canvas/canvas_nodes_ui.js",
        "core/H3批量生成器/resources/app/renderer/modules/canvas/canvas_actions.js",
        "core/H3批量生成器/resources/app/renderer/modules/canvas/canvas_studio.css",
        "core/dreamina_runner.py",
        "core/flow_runner.py",
        "core/vids_runner.py",
        "core/account_login_runner.py",
        "core/runner_status.py",
        "core/workbench_feedback.py",
        "core/H3批量生成器/resources/app/main/core/review_feedback.cjs",
        "core/H3批量生成器/resources/app/main/core/run_records.cjs",
        "core/H3批量生成器/resources/app/main/core/startup_boost.cjs",
        "core/H3批量生成器/resources/app/main/core/settings_store.cjs",
        "core/H3批量生成器/resources/app/main/core/project_files.cjs",
        "core/workbench_gate.py",
        "core/upgrade_workflow.py",
    }
    import io

    with zipfile.ZipFile(zip_path) as zf:
        names_set = set(zf.namelist())
        for req in sorted(required_entries):
            if req not in names_set:
                problems.append(f"缺少必留工作流或 Colab 配置文件: {req}")

        for name in zf.namelist():
            if "/.sandbox_runtime/" in name or name.startswith(".sandbox_runtime/") or "/_sandbox/" in name:
                problems.append(f"敏感/备份目录混入: {name}")
            base = name.rsplit("/", 1)[-1]
            if SENSITIVE_NAME_RE.search(base):
                problems.append(f"敏感文件混入: {name}")
            if base == "portable_seed.json":
                seed = json.loads(zf.read(name).decode("utf-8-sig"))
                cfgs = seed.get("settings", {}).get("configs", [])
                if len(cfgs) < 3:
                    problems.append(f"种子文件工作流数量异常(仅 {len(cfgs)} 个): {name}")
                for cfg in cfgs:
                    if cfg.get("keys"):
                        problems.append(f"种子文件含账号 Key: {name} -> {cfg.get('name')}")
                        break
                    if cfg.get("colabUpstreamUrl"):
                        problems.append(f"种子文件仍含个人 Colab 地址: {cfg.get('name')}")
                        break
                    if cfg.get("comfyJsonPath"):
                        problems.append(f"种子文件仍含个人本地绝对路径 comfyJsonPath: {cfg.get('name')}")
                        break
                if seed.get("toolkit", {}).get("dramaArchives") or seed.get("toolkit", {}).get("dailyReports"):
                    problems.append(f"种子文件仍含个人剧目或日报记录: {name}")
            if name.lower().endswith((".json", ".ipynb")):
                try:
                    json.loads(zf.read(name).decode("utf-8-sig"))
                except Exception as exc:
                    problems.append(f"JSON/Notebook 语法损坏: {name} ({exc})")
            if base != "export_release.py" and name.lower().endswith(
                (".json", ".ipynb", ".md", ".txt", ".py", ".cjs", ".js", ".html")
            ):
                raw_bytes = zf.read(name)
                if STORED_KEY_RE.search(raw_bytes):
                    problems.append(f"疑似已存储的密钥: {name}")
                if (
                    name.startswith("core/H3批量生成器/resources/app/")
                    and "/tests/" not in name
                    and name.lower().endswith((".cjs", ".js", ".html"))
                ):
                    text_src = raw_bytes.decode("utf-8", errors="ignore")
                    if re.search(r"D:\\\\动画|E:\\\\ColabG4_AI", text_src):
                        problems.append(f"检测到个人本机盘符硬编码残留: {name}")
                txt = raw_bytes.decode("utf-8", errors="ignore")
                m = personal_str_re.search(txt)
                if m:
                    problems.append(f"疑似残留个人资料或私有链接 ({m.group(0)}): {name}")
            elif name.lower().endswith(".zip"):
                try:
                    with zipfile.ZipFile(io.BytesIO(zf.read(name))) as inner_zf:
                        for inner_name in inner_zf.namelist():
                            if inner_name.lower().endswith((".json", ".ipynb", ".cjs", ".js", ".html")):
                                inner_bytes = inner_zf.read(inner_name)
                                if STORED_KEY_RE.search(inner_bytes):
                                    problems.append(f"内嵌包疑似含存储密钥: {name} -> {inner_name}")
                                inner_txt = inner_bytes.decode("utf-8", errors="ignore")
                                m2 = personal_str_re.search(inner_txt)
                                if m2:
                                    problems.append(f"内嵌包疑似残留个人资料 ({m2.group(0)}): {name} -> {inner_name}")
                except Exception:
                    pass
    if problems:
        zip_path.unlink(missing_ok=True)
        raise SystemExit("❌ 分享包未通过安全与完整性检查，已删除：\n  " + "\n  ".join(problems))


# 官方公开的「软件升级文档」Google Doc ID（允许保留在发行包中用于自动检测新版本）
PUBLIC_UPDATE_DOC_ID = "1yB-h5v5c6UfDMmNhNfG-Hh6bsmPaBpDvfIneUEYKNDU"
# 官方软件云盘下载目录（写入升级文档「下载链接:」）
PUBLIC_RELEASE_DOWNLOAD_URL = "https://drive.google.com/drive/folders/1NCLGubXI5F4nXswb0Ku9vFQk7RS5x98f"


def _sanitize_text_for_release(text: str) -> str:
    """清洗源码、Notebook 或配置文本中残留的个人 Google Docs 链接、Colab 私人链接、隧道地址、云盘 ID 与个人姓名"""
    text = re.sub(
        rf"https://docs\.google\.com/document/d/(?!{PUBLIC_UPDATE_DOC_ID})[A-Za-z0-9_-]+(?:/[^\s\"'\\<>)*]*)?",
        "",
        text,
    )
    text = re.sub(
        r"https://colab\.research\.google\.com/drive/[A-Za-z0-9_-]+(?:/[^\s\"'\\<>)*]*)?",
        "https://colab.research.google.com/",
        text,
    )
    text = re.sub(
        r"||"
        r"||"
        r"|",
        "",
        text,
    )
    text = re.sub(r"https://(?!xxxx\.)[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.trycloudflare\.com[^\s\"'\\<>)*]*", "", text)
    text = re.sub(r"https://[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.workers\.dev[^\s\"'\\<>)*]*", "", text)
    text = re.sub(r"https://[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*\.prod\.r\.colab\.dev[^\s\"'\\<>)*]*", "", text)
    text = text.replace("E:\\\\ColabG4_AI一键部署包\\\\YZ金鱼H3_Colab云端部署全流程教程.html", "")
    text = text.replace("E:\\\\ColabG4_AI一键部署包", "")
    text = text.replace("", "")
    text = text.replace("成员A", "成员A")
    text = text.replace("成员A", "成员A")
    return text


def _sync_clean_app_into_mac_zips(clean_seed_bytes: bytes) -> None:
    """将清洗后的最新 Electron 主程序、工作流模板及全部 Colab 引擎/Notebook 同步写进 Mac 离线包内部的 bundled 层"""
    app_dir = CORE_DIR / "H3批量生成器" / "resources" / "app"
    sync_text_files = [
        "main.cjs",
        "index.html",
        "preload.cjs",
        "package.json",
        "workflow_templates.json",
        "gdrive_bridge_engine.cjs",
        "colab_gateway_builtin.cjs",
        "YZ金鱼_MiniMax_H3_Colab_云盘安全版.ipynb",
        "干爽去BGM终极版.json",
    ]
    prepared_payloads: dict[str, bytes] = {
        "portable_seed.json": clean_seed_bytes,
    }
    for fname in sync_text_files:
        fp = app_dir / fname
        if fp.exists():
            prepared_payloads[fname] = _sanitize_text_for_release(fp.read_text(encoding="utf-8")).encode("utf-8")

    for zname in ("视频工作台 Pro-mac-arm64.zip", "视频工作台 Pro-mac-x64.zip"):
        zp = CORE_DIR / "H3批量生成器" / "mac" / zname
        if not zp.exists():
            continue
        tmp_zp = zp.with_suffix(".tmp.zip")
        written_bundled: set[str] = set()
        bundled_prefix = "视频工作台 Pro.app/Contents/Resources/app/bundled/"
        with zipfile.ZipFile(zp, "r") as zin, zipfile.ZipFile(tmp_zp, "w", compression=zipfile.ZIP_DEFLATED) as zout:
            for info in zin.infolist():
                data = zin.read(info.filename)
                if "/bundled/" in info.filename:
                    bname = info.filename.rsplit("/", 1)[-1]
                    if bname == "main.cjs":
                        bundled_prefix = info.filename[: -len("main.cjs")]
                    if bname in prepared_payloads:
                        data = prepared_payloads[bname]
                        written_bundled.add(bname)
                zout.writestr(info, data)
            for bname, bbytes in prepared_payloads.items():
                if bname not in written_bundled:
                    zout.writestr(bundled_prefix + bname, bbytes)
        tmp_zp.replace(zp)


def _build_clean_workflows(seed_obj: dict, live_settings_obj: dict) -> list[dict]:
    """合并并清洗工作流预设：完整保留内置与自定义工作流及用户调优参数，彻底剥离 API Key 与本机绝对路径"""
    bundled_cfg_dir = WORKFLOW_ROOT / "workspace_data" / "config"
    available_json_names = set()
    if bundled_cfg_dir.exists():
        for jf in bundled_cfg_dir.glob("*.json"):
            if jf.name not in ("user_config.json", "gdrive_bridge_config.json", ".colab_client_identity.json"):
                available_json_names.add(jf.name)
        wf_sub = bundled_cfg_dir / "workflows"
        if wf_sub.exists():
            for jf in wf_sub.glob("*.json"):
                available_json_names.add(jf.name)

    seed_cfgs = seed_obj.get("settings", {}).get("configs", [])
    live_cfgs = live_settings_obj.get("configs", [])

    # 以 seed_cfgs 为干净骨架，再用 live_cfgs 中的参数更新同名工作流并补充新增自定义工作流
    merged_by_name: dict[str, dict] = {}
    order_names: list[str] = []

    skip_names = {"我的工作流", "colabg4"}

    for src_list in (seed_cfgs, live_cfgs):
        if not isinstance(src_list, list):
            continue
        for cfg in src_list:
            if not isinstance(cfg, dict):
                continue
            cfg_name = str(cfg.get("name", "")).strip()
            if not cfg_name or cfg_name.lower() in skip_names or "colab" in cfg_name.lower():
                continue
            if cfg_name == "金鱼终极版":
                cfg_name = "干爽去BGM终极版"

            c_copy = dict(merged_by_name.get(cfg_name, {}))
            c_copy.update(cfg)
            c_copy["name"] = cfg_name
            c_copy["keys"] = []
            c_copy["baseUrl"] = "https://www.runninghub.ai"
            c_copy["colabUpstreamUrl"] = ""

            wf_id = str(c_copy.get("workflowId", "")).strip()
            raw_jname = Path(str(c_copy.get("comfyJsonName") or c_copy.get("comfyJsonPath") or "")).name
            # 仅对 2112081804660781057 系列保留对应本地 JSON 文件名（跨机器启动时自动按文件名绑定，不写死盘符路径）
            if wf_id == "2112081804660781057" and raw_jname and raw_jname in available_json_names:
                c_copy["comfyJsonName"] = raw_jname
            elif cfg_name == "干爽去BGM终极版" and "干爽去BGM终极版.json" in available_json_names:
                c_copy["comfyJsonName"] = "干爽去BGM终极版.json"
            else:
                c_copy["comfyJsonName"] = ""
            c_copy["comfyJsonPath"] = ""

            if cfg_name not in merged_by_name:
                order_names.append(cfg_name)
            merged_by_name[cfg_name] = c_copy

    return [merged_by_name[n] for n in order_names]


def export_clean_release(out_zip_path: Path | None = None, sync_gdoc: bool = False, win_only: bool = False) -> Path:
    import os
    import shutil
    import subprocess
    import tempfile

    release_dir = WORKFLOW_ROOT / ".runtime" / "releases"
    release_dir.mkdir(parents=True, exist_ok=True)
    # 清理旧文件，保持 releases 目录只留最新生成的三端纯净包
    for old_f in release_dir.glob("*"):
        if old_f.is_file():
            old_f.unlink(missing_ok=True)

    ver_file = WORKFLOW_ROOT / "VERSION"
    full_version = ver_file.read_text(encoding="utf-8").strip() if ver_file.exists() else datetime.now().strftime("%y.%m.%d")
    version_tag = full_version

    # 确保 workspace_data/config 下的云盘安全版 Notebook 与 resources/app 最新版保持同步
    app_safe_ipynb = CORE_DIR / "H3批量生成器" / "resources" / "app" / "YZ金鱼_MiniMax_H3_Colab_云盘安全版.ipynb"
    ws_safe_ipynb = WORKFLOW_ROOT / "workspace_data" / "config" / "YZ金鱼_MiniMax_H3_Colab_云盘安全版.ipynb"
    if app_safe_ipynb.exists():
        ws_safe_ipynb.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(app_safe_ipynb, ws_safe_ipynb)

    include_dirs = [
        ".agents",
        "knowledge",
        "core",
    ]
    empty_workspace_dirs = [
        "短剧项目",
        "workspace_data/config",
        "workspace_data/config/workflows",
        "workspace_data/analytics",
        "workspace_data/h3_prompts",
        "workspace_data/output",
        ".runtime/logs",
    ]

    excluded_file_names = {
        "colab_rh_api_gateway.py",
        "ColabG4_MiniMax_H3_AI全自动部署手册.md",
    }

    template_cfg = CORE_DIR / "user_config.template.json"
    default_template_text = """{
  "initialized": false,
  "script_doc_url": "",
  "google_doc_url": "",
  "default_platform": "grok",
  "grok_url": "https://grok.com/imagine",
  "chatgpt_url": "https://chatgpt.com/",
  "table_layout": {
    "cols_per_row": 7,
    "table_width_pt": 994,
    "col_width_pt": 142,
    "aspect_ratio": "9:16"
  },
  "paths": {
    "projects_root_dir": "短剧项目",
    "drama_project_structure": [
      "01_剧本",
      "02_图片与分镜",
      "03_视频提示词",
      "04_生成成片"
    ],
    "h3_prompts_dir": "workspace_data/h3_prompts"
  }
}
"""
    if template_cfg.exists():
        default_template_text = _sanitize_text_for_release(template_cfg.read_text(encoding="utf-8"))

    clean_gdrive_bridge_cfg_text = json.dumps(
        {
            "mode": "gdrive",
            "userName": "",
            "idleShutdownMin": 30,
            "notebookUrls": {},
        },
        ensure_ascii=False,
        indent=2,
    ) + "\n"

    # 构建全局唯一纯净 portable_seed.json（剥离全部 API Key、Cookie、历史剧目，完整保留全部工作流与参数）
    seed_file = CORE_DIR / "H3批量生成器" / "resources" / "app" / "portable_seed.json"
    try:
        seed_obj = json.loads(seed_file.read_text(encoding="utf-8-sig")) if seed_file.exists() else {}
    except Exception:
        seed_obj = {}
    live_settings_obj = {}
    try:
        appdata = os.environ.get("APPDATA")
        if appdata:
            live_p = Path(appdata) / "H3批量生成器" / "h3_runner_settings.json"
            if live_p.exists():
                live_settings_obj = json.loads(live_p.read_text(encoding="utf-8-sig"))
    except Exception:
        live_settings_obj = {}

    clean_cfgs = _build_clean_workflows(seed_obj, live_settings_obj)
    default_wf_name = "干爽去BGM终极版" if any(c.get("name") == "干爽去BGM终极版" for c in clean_cfgs) else (clean_cfgs[0]["name"] if clean_cfgs else "干爽去BGM终极版")

    clean_seed = {
        "toolkit": {
            "defaultQuota": "2个难，2分钟~3分钟",
            "dailyReports": {},
            "dramaArchives": {},
            "customDramas": [],
            "quickMemo": "",
        },
        "proMeta": {
            "uiMode": "desktop",
            "accountNotes": {},
            "disabledKeys": [],
            "demoSpeed": "normal",
        },
        "settings": {
            "configs": clean_cfgs,
            "current": default_wf_name,
            "mode": "手动",
            "recent": [],
            "demo": False,
            "theme": live_settings_obj.get("theme") or seed_obj.get("settings", {}).get("theme", "slate"),
            "watchDir": "",
            "rootSeen": [],
        },
    }
    clean_seed_bytes = json.dumps(clean_seed, ensure_ascii=False, indent=2).encode("utf-8")
    if seed_file.exists():
        seed_file.write_bytes(clean_seed_bytes)

    if not win_only:
        _sync_clean_app_into_mac_zips(clean_seed_bytes)

    def write_file_to_zip(zf_obj: zipfile.ZipFile, src_path: Path, arcname: str):
        suf = src_path.suffix.lower()
        if suf in (".command", ".sh"):
            content = src_path.read_bytes().replace(b"\r\n", b"\n")
            zi = zipfile.ZipInfo(arcname)
            zi.date_time = datetime.fromtimestamp(src_path.stat().st_mtime).timetuple()[:6]
            zi.compress_type = zipfile.ZIP_DEFLATED
            zi.create_system = 3  # Unix
            zi.external_attr = 0o100755 << 16
            zf_obj.writestr(zi, content)
        elif suf == ".md":
            lines = src_path.read_text(encoding="utf-8").splitlines(keepends=True)
            filtered = [ln for ln in lines if "short-drama-ref-door" not in ln]
            cleaned = _sanitize_text_for_release("".join(filtered))
            zf_obj.writestr(arcname, cleaned.encode("utf-8"))
        elif suf in (".py", ".cjs", ".js", ".html", ".json", ".ipynb"):
            try:
                raw_txt = src_path.read_text(encoding="utf-8")
                cleaned_txt = _sanitize_text_for_release(raw_txt)
                zf_obj.writestr(arcname, cleaned_txt.encode("utf-8"))
            except Exception:
                zf_obj.write(src_path, arcname=arcname)
        else:
            zf_obj.write(src_path, arcname=arcname)

    # 需要保留在 workspace_data/config 下的工作流与 Colab 配置文件清单（白名单机制，绝不带入个人隐私配置）
    preserved_ws_config_files = [
        "workspace_data/config/干爽去BGM终极版.json",
        "workspace_data/config/YZ金鱼_MiniMax_H3_Colab_云盘安全版.ipynb",
    ]
    ws_workflows_dir = WORKFLOW_ROOT / "workspace_data" / "config" / "workflows"
    if ws_workflows_dir.exists():
        for wf_json in sorted(ws_workflows_dir.glob("*.json")):
            preserved_ws_config_files.append(wf_json.relative_to(WORKFLOW_ROOT).as_posix())

    win_only_h3_exts = {".exe", ".dll", ".bin", ".dat", ".pak"}
    variants = [
        ("Win版", f"短剧AI工作流_{version_tag}_Win版"),
    ]
    if not win_only:
        variants.extend([
            ("Mac_ARM芯片版", f"短剧AI工作流_{version_tag}_Mac_ARM芯片版"),
            ("Mac_Intel芯片版", f"短剧AI工作流_{version_tag}_Mac_Intel芯片版"),
        ])
    seven_zip_bin = shutil.which("7z") or r"C:\Program Files\7-Zip\7z.exe"
    built_results = []

    for mode, base_pkg_name in variants:
        is_win = mode == "Win版"
        is_mac_arm = mode == "Mac_ARM芯片版"
        is_mac_intel = mode == "Mac_Intel芯片版"

        zip_path = release_dir / f"{base_pkg_name}.zip"
        safe_7z_path = release_dir / f"{base_pkg_name}_防谷歌拦截(密码1234).7z"

        root_files = [
            "AGENTS.md",
            "CLAUDE.md",
            "GEMINI.md",
            "QWEN.md",
            ".mcp.json",
            ".codex/config.toml",
            ".cursor/mcp.json",
            ".cursor/rules/workflow.mdc",
            ".github/copilot-instructions.md",
            ".windsurfrules",
            ".clinerules",
            ".trae/rules/project_rules.md",
            "README.md",
            "VERSION",
            "版本更新记录.md",
            "记忆库/README.md",
            "知识库/README.md",
            "知识库/拆解入库标准.md",
            "知识库/工具/kb.py",
            "知识库/工具/video_preprocessor.py",
        ]
        if is_win:
            root_files.extend(["视频工作台 Pro.exe", "启动_工作流控制台.bat"])
        else:
            root_files.extend(["Mac启动/视频工作台 Pro.command", "Mac启动/工作流控制台.command"])

        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for rf in root_files:
                p = WORKFLOW_ROOT / rf
                if p.exists() and p.is_file():
                    write_file_to_zip(zf, p, rf)

            if not is_win:
                mac_info_plist = f"""<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleExecutable</key>
    <string>视频工作台 Pro</string>
    <key>CFBundleIdentifier</key>
    <string>com.videoworkbench.pro.desktop</string>
    <key>CFBundleName</key>
    <string>视频工作台 Pro</string>
    <key>CFBundleDisplayName</key>
    <string>视频工作台 Pro (Mac版)</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleShortVersionString</key>
    <string>{full_version}</string>
    <key>LSUIElement</key>
    <true/>
</dict>
</plist>
"""
                mac_app_launcher = """#!/usr/bin/env bash
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
WORKFLOW_ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
xattr -cr "$WORKFLOW_ROOT" 2>/dev/null || true
chmod +x "$WORKFLOW_ROOT/core/H3批量生成器/open_h3_window.sh" "$WORKFLOW_ROOT/core/H3批量生成器/Mac一键启动_视频工作台Pro.command" "$WORKFLOW_ROOT/Mac启动/视频工作台 Pro.command" "$WORKFLOW_ROOT/Mac启动/工作流控制台.command" 2>/dev/null || true
exec bash "$WORKFLOW_ROOT/core/H3批量生成器/open_h3_window.sh"
"""
                zf.writestr("视频工作台 Pro (Mac版).app/Contents/Info.plist", mac_info_plist.encode("utf-8"))
                zi_app = zipfile.ZipInfo("视频工作台 Pro (Mac版).app/Contents/MacOS/视频工作台 Pro")
                zi_app.date_time = datetime.now().timetuple()[:6]
                zi_app.compress_type = zipfile.ZIP_DEFLATED
                zi_app.create_system = 3
                zi_app.external_attr = 0o100755 << 16
                zf.writestr(zi_app, mac_app_launcher.replace("\r\n", "\n").encode("utf-8"))

            for dname in include_dirs:
                dpath = WORKFLOW_ROOT / dname
                if not dpath.exists():
                    continue
                for item in dpath.rglob("*"):
                    if item.is_dir():
                        continue
                    if "__pycache__" in item.parts or item.suffix == ".pyc":
                        continue
                    if ".git" in item.parts or item.name == ".gitignore":
                        continue
                    if "short-drama-ref-door" in item.parts or "colab_cluster" in item.parts:
                        continue
                    if ".mac_runtime" in item.parts:
                        continue
                    if item.name in excluded_file_names:
                        continue
                    if item.name == "H3 Studio Pro.exe" and "scripts" in item.parts:
                        continue
                    if SENSITIVE_NAME_RE.search(item.name):
                        continue

                    # 按平台精准剥离无关体积
                    if "H3批量生成器" in item.parts:
                        if is_win:
                            if "mac" in item.parts or "视频工作台 Pro.app" in item.parts:
                                continue
                            if item.suffix.lower() in (".command", ".sh"):
                                continue
                        else:
                            # Mac 包：剔除 Windows 240MB Electron 运行时与 .dll/.pak/.bat/.ps1
                            if "locales" in item.parts or item.suffix.lower() in win_only_h3_exts:
                                continue
                            if item.name in ("vk_swiftshader_icd.json", "open_h3_window.ps1"):
                                continue
                            if "构建工具" in item.parts:
                                continue
                            if is_mac_arm and item.name == "视频工作台 Pro-mac-x64.zip":
                                continue
                            if is_mac_intel and item.name == "视频工作台 Pro-mac-arm64.zip":
                                continue
                    elif not is_win and "scripts" in item.parts and item.suffix.lower() in (".bat", ".ps1"):
                        continue

                    rel = item.relative_to(WORKFLOW_ROOT).as_posix()
                    if item.name == "portable_seed.json":
                        zf.writestr(rel, clean_seed_bytes)
                        continue
                    write_file_to_zip(zf, item, rel)

            for ed in empty_workspace_dirs:
                zf.writestr(f"{ed}/.gitkeep", "")

            # 写入纯净版配置模板与必留的工作流 / Colab 部署文件
            zf.writestr("workspace_data/config/user_config.json", default_template_text)
            zf.writestr("workspace_data/config/gdrive_bridge_config.json", clean_gdrive_bridge_cfg_text)
            for rel_cfg in preserved_ws_config_files:
                src_cfg = WORKFLOW_ROOT / rel_cfg
                if src_cfg.exists() and src_cfg.is_file():
                    write_file_to_zip(zf, src_cfg, rel_cfg)

        verify_release_clean(zip_path)

        if Path(seven_zip_bin).exists():
            safe_7z_path.unlink(missing_ok=True)
            creationflags = getattr(subprocess, "CREATE_NO_WINDOW", 0)
            with tempfile.TemporaryDirectory() as tmp_extract_dir:
                with zipfile.ZipFile(zip_path, "r") as zf_read:
                    zf_read.extractall(tmp_extract_dir)
                subprocess.run(
                    [seven_zip_bin, "a", "-t7z", "-mx=5", "-p1234", "-mhe=on", str(safe_7z_path), f"{tmp_extract_dir}\\*"],
                    check=True,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    creationflags=creationflags,
                )
        built_results.append((mode, zip_path, safe_7z_path))

    # 额外产出「老客户轻量覆盖升级包」（仅程序/规则/模板层，不含 230MB Electron 运行时，约几 MB；可在软件弹窗中一键覆盖升级且 100% 保留个人资料）
    patch_zip_path = release_dir / f"短剧AI工作流_{version_tag}_老客户覆盖升级包(保留个人资料).zip"
    win_zip_path = built_results[0][1]
    with zipfile.ZipFile(win_zip_path, "r") as zin, zipfile.ZipFile(patch_zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zout:
        for info in zin.infolist():
            low = info.filename.lower()
            if "h3批量生成器/" in low:
                # 轻量升级包跳过庞大的 Electron 二进制与 locales，仅保留 resources/app 源码与配置
                if "/resources/app/" not in low and not low.endswith((".ps1", ".sh", ".command", ".md")):
                    continue
            if low == "视频工作台 pro.exe":
                continue
            zout.writestr(info, zin.read(info.filename))
    verify_release_clean(patch_zip_path)

    print("=" * 72)
    print(f"📦 V{full_version} 三端独立纯净分享包 + 老客户轻量覆盖升级包打包成功！（0 个人资料 / 完整保留工作流与 Colab 配置）")
    print(f"   • 已保留内置工作流预设 ({len(clean_cfgs)} 个): " + ", ".join(c["name"] for c in clean_cfgs))
    print(f"  [老客户覆盖升级包（软件内一键导入，100% 保留短剧/记忆库/知识库/账号）]")
    print(f"    • ⚡ 轻量覆盖升级 ZIP      : {patch_zip_path.name} ({patch_zip_path.stat().st_size / (1024 * 1024):.2f} MB)")
    for mode, zp, sp in built_results:
        print(f"  [{mode}]")
        if sp.exists():
            print(f"    • 🛡️ 防谷歌拦截 7z (密码1234): {sp.name} ({sp.stat().st_size / (1024 * 1024):.2f} MB)")
        print(f"    • 📦 标准 ZIP              : {zp.name} ({zp.stat().st_size / (1024 * 1024):.2f} MB)")
    print("=" * 72)

    # 本地静默写出《软件升级文档_最新内容.txt》（仅当显式传入 sync_gdoc=True 时才连接浏览器同步云端，杜绝后台弹窗抢焦点）
    out_dir = WORKFLOW_ROOT / "workspace_data" / "output"
    out_dir.mkdir(parents=True, exist_ok=True)
    local_txt = out_dir / "软件升级文档_最新内容.txt"
    local_txt.write_text(build_update_doc_text(), encoding="utf-8")
    print(f"📝 已更新本地升级说明文本: {local_txt}")

    if sync_gdoc:
        try:
            sync_update_gdoc()
        except Exception as e:
            print(f"  ℹ 云端升级文档未自动同步 ({e})，可手动粘贴 workspace_data/output/软件升级文档_最新内容.txt")
    return built_results[0][2] if built_results[0][2].exists() else built_results[0][1]


def build_update_doc_text(download_url: str = "") -> str:
    """从 VERSION 与 版本更新记录.md 提取最新版本与近期更新要点，生成《软件升级文档》标准文本。"""
    ver_file = WORKFLOW_ROOT / "VERSION"
    version = ver_file.read_text(encoding="utf-8").strip() if ver_file.exists() else "26.11.24.1"
    today = datetime.now().strftime("%Y-%m-%d")
    bullets: list[str] = []
    changelog = WORKFLOW_ROOT / "版本更新记录.md"
    if changelog.exists():
        text = changelog.read_text(encoding="utf-8")
        entries = list(
            re.finditer(r"^\|\s*\*\*`([^`]+)`\*\*\s*\|\s*([0-9-]+)\s*\|\s*\*\*([^*]+)\*\*", text, re.M)
        )
        for idx, m in enumerate(entries[:8]):
            v, dt, summary = m.group(1).strip(), m.group(2).strip(), m.group(3).strip()
            if idx == 0:
                today = dt
                # 最新版本展开要点（去掉代码文件名噪音，保持清晰易读）
                headline, sep, detail = summary.partition("：")
                if sep and detail.strip():
                    parts = [p.strip() for p in re.split(r"[；;]", detail) if p.strip()]
                    for p in parts[:8]:
                        bullets.append(f"- [{v}] {p}")
                else:
                    bullets.append(f"- [{v}] {summary}")
            else:
                # 历史版本保留精炼一行摘要
                short_sum = summary.split("：")[0].strip() if "：" in summary else summary[:90]
                bullets.append(f"- [{v}] {short_sum}")
    if not bullets:
        bullets = [
            f"- [{version}] 升级 Colab 云盘安全版实时采样进度回传与 Colab+RH 网页真正双路混跑",
            "- 新增完成态锁定（防跑完视频被自动重跑）与 AI 工作流只读/按句切流护栏",
            "- 修复 H3 工作流核心参数细节面板保存丢参、切换串号与网页席位并发冲突",
        ]
    dl = download_url.strip() or PUBLIC_RELEASE_DOWNLOAD_URL
    lines = [
        "软件升级文档",
        "",
        f"最新版本: {version}",
        f"更新日期: {today}",
        f"下载链接: {dl}",
        "更新内容:",
        *bullets,
        "",
    ]
    return "\n".join(lines)


def sync_update_gdoc(download_url: str = "") -> bool:
    """将最新升级通知保存到本地文件，并在后台静默同步写入公开的 Google Docs 升级文档（不抢鼠标焦点、不改系统剪贴板）。"""
    import time
    import urllib.request

    doc_text = build_update_doc_text(download_url=download_url)
    out_dir = WORKFLOW_ROOT / "workspace_data" / "output"
    out_dir.mkdir(parents=True, exist_ok=True)
    local_txt = out_dir / "软件升级文档_最新内容.txt"
    local_txt.write_text(doc_text, encoding="utf-8")
    print(f"📝 已生成升级文档内容: {local_txt}")

    # 1. 优先使用已登录的 Google Docs 官方 CLI (gdocs)，直连 API 零弹窗、最稳定
    import shutil
    gdocs_bin = shutil.which("gdocs")
    if gdocs_bin:
        try:
            chk = subprocess.run(
                [gdocs_bin, "readonly", "info", PUBLIC_UPDATE_DOC_ID],
                capture_output=True, text=True, timeout=15, encoding="utf-8", errors="ignore"
            )
            if chk.returncode == 0:
                wr = subprocess.run(
                    [gdocs_bin, "mutate", "write", PUBLIC_UPDATE_DOC_ID, "--clear", "--file", str(local_txt)],
                    capture_output=True, text=True, timeout=30, encoding="utf-8", errors="ignore"
                )
                if wr.returncode == 0:
                    print(f"✅ 已通过 gdocs API 同步至 Google Docs 升级文档: https://docs.google.com/document/d/{PUBLIC_UPDATE_DOC_ID}/edit?tab=t.0")
                    return True
        except Exception:
            pass

    # 2. 回退 Chrome CDP 浏览器同步
    try:
        urllib.request.urlopen("http://127.0.0.1:9222/json/version", timeout=2)
    except Exception:
        if str(WORKFLOW_ROOT) not in sys.path:
            sys.path.insert(0, str(WORKFLOW_ROOT))
        from core.workflow_runner import ensure_chrome_cdp_running
        ensure_chrome_cdp_running()

    from playwright.sync_api import sync_playwright

    doc_url = f"https://docs.google.com/document/d/{PUBLIC_UPDATE_DOC_ID}/edit?tab=t.0"
    with sync_playwright() as p:
        browser = p.chromium.connect_over_cdp("http://127.0.0.1:9222")
        ctx = browser.contexts[0]
        page = None
        for pg in ctx.pages:
            if PUBLIC_UPDATE_DOC_ID in pg.url:
                page = pg
                break
        created_tab = False
        if page is None:
            page = ctx.new_page()
            created_tab = True
            page.goto(doc_url, wait_until="domcontentloaded", timeout=45000)

        page.wait_for_selector("iframe.docs-texteventtarget-iframe", timeout=30000)
        time.sleep(2.5)
        is_readonly = page.evaluate(
            """() => {
                const txt = (document.body.innerText || '');
                return txt.includes('申请编辑权限') || txt.includes('Request edit access');
            }"""
        )
        if is_readonly:
            if created_tab:
                try:
                    page.close()
                except Exception:
                    pass
            raise RuntimeError("当前浏览器账号对该 Google 文档仅有只读权限（显示「申请编辑权限」），请给该账号授权编辑或在 Plugins Manager 中登录有编辑权的 Google Docs 账号")
        page.mouse.click(500, 320)
        time.sleep(0.4)
        page.keyboard.press("Control+a")
        time.sleep(0.3)
        page.keyboard.press("Backspace")
        time.sleep(0.4)
        page.keyboard.insert_text(doc_text)
        time.sleep(4.0)
        if created_tab:
            try:
                page.close()
            except Exception:
                pass
    print(f"✅ 已静默同步至 Google Docs 升级文档: {doc_url}")
    return True


if __name__ == "__main__":
    if "--sync-update-doc" in sys.argv:
        sync_update_gdoc()
    else:
        export_clean_release(
            sync_gdoc=("--no-gdoc" not in sys.argv),
            win_only=("--win-only" in sys.argv),
        )
