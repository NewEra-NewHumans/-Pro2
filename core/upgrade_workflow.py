#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""商业级安全覆盖升级引擎 (upgrade_workflow.py)

特性：
  1. 支持直接读取「完整纯净版 .zip」或「老客户轻量覆盖升级包 .zip」覆盖升级旧版目录。
  2. 升级前自动将旧版程序文件备份至 `_sandbox/_升级回滚/<旧版本号>_<时间戳>/`。
  3. 严格保护用户全部个人资料（100% 跳过不删不改）：
     - 短剧项目/、记忆库/、知识库/（仅更新 知识库/工具/ 脚本）、.runtime/、
       workspace_data/analytics/、workspace_data/h3_prompts/、workspace_data/output/、
       workspace_data/config/user_config.json 等个人配置与历史剧目。
  4. 仅安全替换程序与规则层（core/、.agents/、knowledge/、AGENTS.md、VERSION 等）。
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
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

# 绝对禁止覆盖/触碰的用户个人资产前缀
PROTECTED_PREFIXES = (
    "短剧项目/",
    "记忆库/",
    ".runtime/",
    "_sandbox/",
    "workspace_data/analytics/",
    "workspace_data/h3_prompts/",
    "workspace_data/output/",
    "workspace_data/scripts_md/",
    "workspace_data/初稿分镜/",
    "workspace_data/定稿分镜/",
    "workspace_data/视频片段/",
)

# 绝对禁止覆盖的用户个人配置文件（精确路径）
PROTECTED_EXACT = {
    "workspace_data/config/user_config.json",
    "workspace_data/config/gdrive_bridge_config.json",
    "workspace_data/config/wizard_hidden_dramas.json",
    "workspace_data/config/.colab_client_identity.json",
    "workspace_data/config/.colab_gateway_url.txt",
    "workspace_data/剧目索引.json",
}

# 知识库中只允许更新工具脚本，绝不动用户的片库/卡片/索引
ALLOWED_KB_PREFIXES = (
    "知识库/工具/",
    "知识库/README.md",
    "知识库/拆解入库标准.md",
)

# 运行中可能被 Windows 锁定的二进制运行时后缀（若被锁定则跳过，不阻断 app 源码热覆盖）
LOCKABLE_BINARY_EXTS = {".exe", ".dll", ".pak", ".bin", ".dat", ".node"}


def _detect_zip_root_prefix(names: list[str]) -> str:
    """兼容压缩包内直接平铺或套了一层顶级目录的情况。"""
    markers = ("VERSION", "AGENTS.md", "core/pipeline.py")
    for n in names:
        norm = n.replace("\\", "/")
        for m in markers:
            if norm == m:
                return ""
            if norm.endswith("/" + m):
                return norm[: -len(m)]
    return ""


def _classify_action(rel_path: str, target_exists: bool) -> str:
    """返回: 'skip' | 'copy_if_missing' | 'overwrite'"""
    norm = rel_path.replace("\\", "/").lstrip("/")
    if not norm or norm.endswith("/") or norm.endswith("/.gitkeep") or norm == ".gitkeep":
        return "skip"
    if "__pycache__/" in norm or norm.endswith(".pyc"):
        return "skip"
    if norm in PROTECTED_EXACT:
        return "skip"
    for p in PROTECTED_PREFIXES:
        if norm.startswith(p):
            # 记忆库/README.md 仅在缺失时补充，绝不覆盖用户记忆
            if norm == "记忆库/README.md" and not target_exists:
                return "copy_if_missing"
            return "skip"
    if norm.startswith("知识库/"):
        if any(norm == ap or norm.startswith(ap) for ap in ALLOWED_KB_PREFIXES):
            return "overwrite"
        return "skip"
    if norm.startswith("workspace_data/config/"):
        # 新版 Colab Notebook 随程序更新；工作流 JSON 只补新不盖旧
        if norm.lower().endswith(".ipynb"):
            return "overwrite"
        return "copy_if_missing"
    return "overwrite"


def apply_upgrade_zip(zip_path: Path, target_dir: Path, backup: bool = True) -> dict:
    if not zip_path.is_file():
        return {"ok": False, "error": f"升级包不存在: {zip_path}"}
    if not target_dir.is_dir():
        return {"ok": False, "error": f"目标目录不存在: {target_dir}"}

    old_ver_file = target_dir / "VERSION"
    old_version = old_ver_file.read_text(encoding="utf-8", errors="ignore").strip() if old_ver_file.is_file() else "unknown"

    with zipfile.ZipFile(zip_path, "r") as zf:
        names = zf.namelist()
        prefix = _detect_zip_root_prefix(names)

        # 校验是否为合法工作流包
        stripped_set = set()
        for n in names:
            norm = n.replace("\\", "/")
            if prefix and not norm.startswith(prefix):
                continue
            stripped_set.add(norm[len(prefix) :] if prefix else norm)

        if "VERSION" not in stripped_set and "core/H3批量生成器/resources/app/main.cjs" not in stripped_set:
            return {"ok": False, "error": "该压缩包不是有效的「视频工作台 Pro / 短剧工作流」升级包（缺少 VERSION 或核心程序）"}

        new_version = old_version
        if "VERSION" in stripped_set:
            try:
                new_version = zf.read(prefix + "VERSION").decode("utf-8", errors="ignore").strip() or old_version
            except Exception:
                pass

        ts = datetime.now().strftime("%y.%m.%d_%H%M%S")
        backup_dir = target_dir / "_sandbox" / "_升级回滚" / f"v{old_version}_{ts}"
        if backup:
            backup_dir.mkdir(parents=True, exist_ok=True)

        updated_files = 0
        added_files = 0
        skipped_protected = 0
        skipped_locked = []

        # 防 zip bomb：条目数与解压总量设上限（正常升级包约 250 个文件 / 数 MB）
        file_infos = [i for i in zf.infolist() if not i.is_dir()]
        if len(file_infos) > 5000:
            return {"ok": False, "error": f"升级包文件数异常（{len(file_infos)} 个），已拒绝导入"}
        if sum(i.file_size for i in file_infos) > 2 * 1024 * 1024 * 1024:
            return {"ok": False, "error": "升级包解压总量超过 2GB，已拒绝导入"}
        total_written = 0
        target_resolved = target_dir.resolve()

        for info in zf.infolist():
            if info.is_dir():
                continue
            if info.file_size > 512 * 1024 * 1024:
                return {"ok": False, "error": f"升级包内单文件过大：{info.filename}，已拒绝导入"}
            raw_name = info.filename.replace("\\", "/")
            if prefix and not raw_name.startswith(prefix):
                continue
            rel = raw_name[len(prefix) :] if prefix else raw_name
            # 防路径穿越：拒绝绝对路径、盘符与 .. 段，落点必须在目标目录内
            if (
                not rel
                or rel.startswith("/")
                or (len(rel) > 1 and rel[1] == ":")
                or ".." in Path(rel).parts
            ):
                skipped_protected += 1
                continue

            dest = (target_dir / rel).resolve()
            if dest != target_resolved and target_resolved not in dest.parents:
                skipped_protected += 1
                continue
            exists = dest.exists()
            action = _classify_action(rel, exists)
            if action == "skip":
                skipped_protected += 1
                continue
            if action == "copy_if_missing" and exists:
                skipped_protected += 1
                continue

            # 升级前备份将被覆盖的旧程序文件（跳过大体积二进制，节省回滚空间）
            if backup and exists and dest.suffix.lower() not in LOCKABLE_BINARY_EXTS:
                try:
                    bk_dest = backup_dir / rel
                    bk_dest.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(dest, bk_dest)
                except Exception:
                    pass

            data = zf.read(info.filename)
            total_written += len(data)
            if total_written > 2 * 1024 * 1024 * 1024:
                return {"ok": False, "error": "升级包实际解压量超过 2GB，已中止导入"}
            dest.parent.mkdir(parents=True, exist_ok=True)
            try:
                tmp_dest = dest.with_name(f".{dest.name}.upg_{os.getpid()}.tmp")
                tmp_dest.write_bytes(data)
                os.replace(tmp_dest, dest)
                if exists:
                    updated_files += 1
                else:
                    added_files += 1
            except PermissionError:
                try:
                    if tmp_dest.exists():
                        tmp_dest.unlink()
                except Exception:
                    pass
                if dest.suffix.lower() in LOCKABLE_BINARY_EXTS:
                    skipped_locked.append(rel)
                else:
                    return {
                        "ok": False,
                        "error": f"文件被占用无法覆盖: {rel}（请先关闭工作台后重试）",
                    }

    return {
        "ok": True,
        "oldVersion": old_version,
        "newVersion": new_version,
        "updatedFiles": updated_files,
        "addedFiles": added_files,
        "skippedProtected": skipped_protected,
        "skippedLocked": skipped_locked,
        "backupDir": str(backup_dir) if backup else "",
        "targetDir": str(target_dir),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="短剧 AI 工作流 · 商业级安全覆盖升级器")
    parser.add_argument("--zip", required=True, help="新版完整包或覆盖升级包 (.zip) 路径")
    parser.add_argument("--target", default="", help="旧版工作流根目录路径（默认自动定位）")
    parser.add_argument("--no-backup", action="store_true", help="不生成回滚备份")
    parser.add_argument("--json", action="store_true", help="输出 JSON 结果")
    args = parser.parse_args()

    target = Path(args.target).resolve() if args.target else Path(__file__).resolve().parent.parent
    res = apply_upgrade_zip(Path(args.zip).resolve(), target, backup=not args.no_backup)
    if args.json:
        print(json.dumps(res, ensure_ascii=False))
    else:
        if res.get("ok"):
            print(f"✅ 覆盖升级成功：v{res['oldVersion']} -> v{res['newVersion']}")
            print(f"   • 更新程序文件: {res['updatedFiles']} 个 | 新增: {res['addedFiles']} 个")
            print(f"   • 100% 跳过保护的用户个人资料/配置: {res['skippedProtected']} 项")
            if res.get("backupDir"):
                print(f"   • 旧版回滚备份: {res['backupDir']}")
        else:
            print(f"❌ 升级失败: {res.get('error')}")
    return 0 if res.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
