#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
H3 提示词与生成版剧本 确定性代码守门员 (Deterministic Guardrail & Schema Compiler)
版本: 26.11.11.1（好莱坞四部门工业级架构 · 零阉割防线版）
用途:
  作为工作流第 4 部门 🛡️【代码硬核场记】，供主控总导演、`tishici`（🎥【摄影与提示词并发组】）、`dinggao`（✍️【定稿编剧组】）直接调用，
  用 100% 确定性的 Python 规则在 0.2 秒内完成全量硬拦截（无需另开人工质检 Agent 重复盖章）：
    1. [C-21] [Shot N] 镜头正文内偷带 `<Picture N>` 或 `matching <Picture N>`
    2. [S-12] 菲语/Taglish 台词单段总音节 > 42，或单个 <d> 标签内音节过长未拆段加停顿
    3. [S-12] 使用 shrieks / yells / high-pitched 等导致尾音拔高破音的禁用词
    4. [26.11.02] 《生成版》利用 `刚发生：` 吞掉上一段末尾未拍的进入/下车/推门/拿取/跪下过渡动作
    5. [铁律三] `输出文件夹` 未按 `<日期文件夹>\\完成\\<定稿剧名>` 推导，或引用的 `图片：` 文件不存在
    6. [时间轴] 单段时长越界 (H3 非 5~15s；Seedance/即梦 4~30s；HappyWan 2~45s)、镜头时间戳 `At 00:XX.XXX` 倒退或超出总时长、镜头内部乱打毫秒秒表、缺少六段式必填块
    7. [防偷懒阉割 & 长度上下限] 严防单段或单镜偷工减料缩写（≥9 秒段 <1200 字符、<9 秒段 <900 字符或单镜干瘪直接报错打回），>3500 字符提醒精简（对齐 minimax-h3-my-style 的 1,800~3,500），>7000 字符硬上限报错
    8. [信仰与着装红线 & cfg=1.0 防反向触发] 中英文红线词检查 + 拦截 `(never black)` / `black cross` 反向触发黑十字架写法 + 拦截 `chest up` 与 `90-degree top-down` 同镜混写穿帮 (`C-28`)
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

CORE_DIR = Path(__file__).resolve().parent
WORKFLOW_ROOT = CORE_DIR.parent.resolve()
sys.pycache_prefix = str(WORKFLOW_ROOT / ".runtime" / "__pycache__")

# ── 长度与黄金提示词阈值（对齐 minimax-h3-my-style 26.11.13.1 黄金一遍过标准：1,800~3,500 字符精炼短句）──
PROMPT_CHARS_MIN_LONG = 1200   # ≥9 秒段最低下限（黄金提示词一般 1,800~3,500 字符）
PROMPT_CHARS_MIN_SHORT = 900   # <9 秒段最低下限
SHOT_CHARS_MIN = 80            # 单镜最低英文字符数
DIALOGUE_SHOT_CHARS_MIN = 110  # 含 <d> 台词镜头的最低英文字符数
PROMPT_CHARS_WARN = 3500       # 超过 3,500 字符提醒精简（与 minimax-h3-my-style 上限一致；26.12.09.5 前为 4,200，和技能对不上）
PROMPT_CHARS_ERROR = 7000      # 官方硬上限

# ── 信仰与着装红线（对齐 drama-faith-principles）────────────────────────────────
# (正则, 类别说明, 级别)；级别 error = 阻断，warning = 需人工确认
REDLINE_RULES_ZH: list[tuple[str, str, str]] = [
    (r"黑色十字架|黑十字架|深色十字架|铁十字架|金属十字架|带耶稣像的十字架|耶稣受难像|受难像",
     "[信仰红线·十字架] 十字架必须为浅色原木，且不用耶稣受难像", "error"),
    (r"超短裙|迷你裙|短裙|热裤|超短裤|低胸|露脐|露背|露肩|开高衩|抹胸",
     "[着装红线·女性] 裙子须到脚踝、礼服圆领，不暴露", "error"),
    (r"赤膊|光膀子|光着膀子|光上身|裸上身|上身赤裸|裸露上身",
     "[着装红线·男性] 男性不能光上身", "error"),
    (r"圣婴像|圣婴雕像|圣婴",
     "[信仰红线·圣像] 圣婴像一律改为圣母玛利亚雕像", "error"),
    (r"(?:对着|面向|正对|朝向)镜头(?:祷告|祈祷|画十字)",
     "[信仰红线·祷告] 祷告须侧身约 30° 朝画面左，不面向镜头", "error"),
    (r"圣经[^，。；\n]{0,8}(?:掉|落|摔|扔|丢)(?:在|到|进)?(?:地|泥|水)|圣经[^，。；\n]{0,8}(?:湿|弄脏|沾水|沾泥|泡水)",
     "[信仰红线·圣经] 圣经不能落地、沾水、弄脏", "error"),
]

REDLINE_RULES_EN: list[tuple[str, str, str]] = [
    (r"\b(?:black|dark|dark-brown|dark\s+brown|ebony|charcoal|iron|metal)\s+(?:wooden\s+|wood\s+)?(?:cross|crucifix)(?:es)?\b",
     "[信仰红线·十字架] 十字架必须为浅色原木（pale honey-beige raw wood）", "error"),
    (r"\bcrucifix(?:es)?\b",
     "[信仰红线·十字架] 不用带耶稣像的十字架（crucifix）", "error"),
    (r"\b(?:mini|micro|short|tiny)[\s-]?skirts?\b|\bminiskirts?\b",
     "[着装红线·女性] 裙子须为 ankle-length", "error"),
    (r"\b(?:knee-length|above-the-knee|mid-thigh|thigh-length)\s+(?:skirt|dress|gown)s?\b",
     "[着装红线·女性] 裙子须为 ankle-length", "error"),
    (r"\b(?:micro|hot|short|tiny|denim)[\s-]?(?:shorts|pants)\b",
     "[着装红线] 不穿超短裤；男性短裤至少七分（three-quarter length）", "error"),
    (r"\b(?:shirtless|bare-chested|bare\s+chested|topless|bare\s+torso|naked\s+torso)\b",
     "[着装红线·男性] 男性不能光上身", "error"),
    (r"\b(?:low-cut|plunging\s+neckline|cleavage|off-the-shoulder|off-shoulder|strapless|backless|high\s+slit|thigh-high\s+slit)\b",
     "[着装红线·女性] 礼服须圆领，不露肩、不露背、不低胸、不开高衩", "error"),
    (r"\bV-neck(?:line)?\s+(?:gown|dress)\b",
     "[着装红线·女性] 礼服须圆领（round neckline）", "warning"),
    (r"\bSanto\s+Ni(?:ñ|n)o\b|\b(?:Child|Infant|Baby)\s+Jesus\s+statue\b",
     "[信仰红线·圣像] 圣婴像一律改为 Virgin Mary statue", "error"),
    (r"\bpray(?:s|ing|ed)?\b[^.;\n]{0,60}?\b(?:facing|toward|towards|into|at)\s+the\s+(?:camera|lens|viewer)\b",
     "[信仰红线·祷告] 祷告须 turned about 30 degrees toward screen-left，never facing the camera", "error"),
    (r"\bBible\b[^.;\n]{0,40}?\b(?:falls|fell|drops|dropped|tumbles|thrown|tossed|on\s+the\s+(?:ground|floor|mud)|soaked|soggy|muddy|stained)\b",
     "[信仰红线·圣经] 圣经不能落地、沾水、弄脏（需人工确认）", "warning"),
]

_NEG_ZH_BEFORE = re.compile(r"严禁|禁止|不要|不能|不用|不得|不准|不可|不许|避免|别穿|别戴|别用|绝不|不是|不穿|不戴|不出现|不允许|改成|改为|换成|替换|而非|绝非|并非|而不是|代替|取代")
_NEG_ZH_TIGHT = re.compile(r"[不非无没]")
_NEG_ZH_AFTER = re.compile(r"^[^，。；！？\n]{0,6}?(?:一律不用|不用|不要|禁用|禁止|改成|改为|换成|替换为)")
_NEG_EN = re.compile(r"\b(?:never|no|not|without|avoid|avoids|instead\s+of|rather\s+than|free\s+of|neither|nor)\b|n't\b", re.IGNORECASE)
_CLAUSE_BREAK = re.compile(r"[。；！？\n]|(?<!\d)[.;!?](?!\d)")


def _clause_start(text: str, pos: int) -> int:
    last = 0
    for m in _CLAUSE_BREAK.finditer(text, 0, pos):
        last = m.end()
    return last


def _is_negated(text: str, start: int, end: int, lang: str) -> bool:
    """关键词所在小句里，紧挨在它前面（中文 10 字 / 英文 60 字符内）或在它和匹配末尾之间出现否定词，才算“正在禁止它”。"""
    cs = _clause_start(text, start)
    if lang == "zh":
        window = text[max(cs, start - 10):start]
        if _NEG_ZH_BEFORE.search(window):
            return True
        # 紧贴关键词前 2 个字内的单字否定（不低胸、不光上身、非黑色）
        if _NEG_ZH_TIGHT.search(text[max(cs, start - 2):start]):
            return True
        # 关键词与匹配末尾之间的否定（圣经……绝不落地）
        if _NEG_ZH_BEFORE.search(text[start:end]) or _NEG_ZH_TIGHT.search(text[start + 1:end]):
            return True
        return bool(_NEG_ZH_AFTER.search(text[end:end + 12]))
    window = text[max(cs, start - 60):end]
    return bool(_NEG_EN.search(window))


def scan_redlines(text: str) -> list[tuple[int, str, str, str]]:
    """逐行扫描中英文红线词。返回 [(行号, 级别, 说明, 命中原文)]；`Avoid:` 行整行跳过（那是在列禁止项）。"""
    hits: list[tuple[int, str, str, str]] = []
    seen: set[tuple[int, str]] = set()
    for lineno, line in enumerate(text.splitlines(), start=1):
        if line.strip().lower().startswith("avoid:"):
            continue
        for rules, lang, flags in ((REDLINE_RULES_ZH, "zh", 0), (REDLINE_RULES_EN, "en", re.IGNORECASE)):
            for pat, msg, level in rules:
                for m in re.finditer(pat, line, flags):
                    if _is_negated(line, m.start(), m.end(), lang):
                        continue
                    if (lineno, msg) in seen:  # 同一行同一条规则只报一次
                        continue
                    seen.add((lineno, msg))
                    hits.append((lineno, level, msg, m.group(0)))
    return hits


# Taglish 里常见、词尾 e 不发音的英语借词（按需补充）
SILENT_E_EN = {
    "phone", "mine", "store", "grace", "sure", "please", "home", "nice", "time", "life", "like", "love", "case",
    "make", "take", "same", "game", "late", "date", "ride", "bike", "cake", "cute", "line", "fine", "sale", "note",
    "smile", "face", "place", "space", "race", "rice", "price", "voice", "choice", "house", "name", "came", "gave",
    "save", "wife", "five", "nine", "write", "white", "type", "hope", "joke", "huge", "page", "stage", "change",
    "wake", "lane", "plane", "shine", "drive", "alone", "done", "gone", "one", "someone", "anyone", "everyone",
}


def count_tagalog_syllables(text: str) -> int:
    """
    计算菲律宾语 / Taglish 台词音节数。
    移除 [Filipino] / [Tagalog] 等语言标签后，按元音簇与常见英语借词规则精准统计。
    """
    cleaned = re.sub(r"\[[^\]]*\]", " ", text)
    # 提取所有字母词
    words = re.findall(r"[A-Za-zÀ-ÿ']+", cleaned)
    total = 0
    for w in words:
        w_low = w.lower().strip("'")
        if not w_low:
            continue
        # 特殊常见缩写音节映射
        if w_low in ("po", "ba", "na", "pa", "ko", "mo", "ni", "sa", "si", "ay", "ng", "mga", "video"):
            total += 2 if w_low in ("mga", "video") else 1
            continue
        # Tagalog 双元音连读通常各自发音 (如 ba-ul, تا-o, diyos -> 2)，按元音统计并处理 y/w 介音
        # 将 iy / uw 等规整后统计元音块
        clusters = re.findall(r"[aeiouàáâãäåèéêëìíîïòóôõöùúûü]+", w_low)
        if not clusters:
            total += 1
        else:
            count = 0
            for c in clusters:
                # 菲律宾语中连续元音（如 aa, oo, au, ai, oa, eo, io）除常见英语词尾静默 e 外多分为独立音节
                if len(c) >= 2 and c not in ("ee", "oo", "ea", "ou"):
                    count += len(c)
                else:
                    count += 1
            # 英语借词词尾不发音的 e（phone、store、grace…）只对白名单里的英语词减 1；
            # 菲语词尾的 e 都要发音（kape、babae、bale），旧版按词尾字母猜会把 babae 算成 2 音节
            if w_low in SILENT_E_EN:
                count = max(1, count - 1)
            total += max(1, count)
    return total


def check_h3_file(md_path: Path, target_seg: str | None = None) -> dict:
    """对 `<剧名>_提示词.md` 执行静态编译级全量/单段检查"""
    if not md_path.exists():
        return {"ok": False, "errors": [f"文件不存在: {md_path}"], "warnings": [], "segments_checked": 0}

    text = md_path.read_text(encoding="utf-8-sig")
    lines = text.splitlines()
    errors: list[str] = []
    warnings: list[str] = []

    # 1. 检查文件头路径规范
    img_dir_str = ""
    out_dir_str = ""
    for ln in lines[:15]:
        m_img = re.match(r"^图片文件夹[：:]\s*(.+)$", ln.strip())
        if m_img:
            img_dir_str = m_img.group(1).strip()
        m_out = re.match(r"^输出文件夹[：:]\s*(.+)$", ln.strip())
        if m_out:
            out_dir_str = m_out.group(1).strip()

    if not img_dir_str:
        errors.append("[HEADER] 缺少 `图片文件夹：...` 声明")
    if not out_dir_str:
        errors.append("[HEADER] 缺少 `输出文件夹：...` 声明")
    elif img_dir_str:
        img_p = Path(img_dir_str)
        out_p = Path(out_dir_str)
        # 检查是否误建在图片文件夹内部
        try:
            if img_p.resolve() in out_p.resolve().parents:
                errors.append(
                    f"[铁律三·路径违规] 输出文件夹 `{out_dir_str}` 严禁建在单个图片文件夹 `{img_dir_str}` 内部！"
                    f" 必须设为 `<日期文件夹>\\完成\\<定稿剧名>`（如 `{img_p.parent / '完成' / out_p.name}`）"
                )
        except Exception:
            pass

    img_dir_path = Path(img_dir_str) if img_dir_str else None
    img_dir_exists = bool(img_dir_path and img_dir_path.exists())

    # 2. 切分段落 `## 段号` 或 `### 段号`
    seg_pattern = re.compile(r"^#{2,3}\s+([^\s#]+)\s*$", re.MULTILINE)
    matches = list(seg_pattern.finditer(text))
    if not matches:
        errors.append("[STRUCTURE] 未找到任何 `## 段号` 段落标题")
        return {"ok": False, "errors": errors, "warnings": warnings, "segments_checked": 0}

    checked_count = 0
    for idx, m in enumerate(matches):
        seg_id = m.group(1).strip()
        if target_seg and seg_id != target_seg:
            continue
        checked_count += 1
        start_pos = m.end()
        end_pos = matches[idx + 1].start() if idx + 1 < len(matches) else len(text)
        seg_body = text[start_pos:end_pos].strip()
        seg_lines = seg_body.splitlines()

        # 2.1 检查时长、通道与图片行
        dur_val: int | None = None
        imgs_list: list[str] = []
        seg_channel: str = ""
        for sln in seg_lines[:8]:
            m_dur = re.match(r"^时长[：:]\s*(-?\d+)\s*s?$", sln.strip(), re.IGNORECASE)
            if m_dur:
                dur_val = int(m_dur.group(1))
            m_ch = re.match(r"^(?:通道|引擎|channel)[：:]\s*(.+)$", sln.strip(), re.IGNORECASE)
            if m_ch:
                seg_channel = m_ch.group(1).strip().lower()
            m_pics = re.match(r"^图片[：:]\s*(.+)$", sln.strip())
            if m_pics:
                # 兼容英文逗号 `,`、竖线 `|｜` 分隔多图；中文逗号 `，` 与顿号 `、` 仅在紧跟图片扩展名后才切分，防止切碎含中文逗号的定妆图文件名
                raw_pics = re.split(
                    r"\s*[|｜,]\s*|(?:(?<=\.png)|(?<=\.jpg)|(?<=\.bmp)|(?<=\.gif)|(?<=\.svg)|(?<=\.jpeg)|(?<=\.webp))\s*[，、;；]\s*",
                    m_pics.group(1),
                    flags=re.IGNORECASE,
                )
                imgs_list = [p.strip().strip("\"'") for p in raw_pics if p.strip().strip("\"'")]

        is_dreamina_seg = any(k in seg_channel for k in ("dreamina", "即梦", "seedance"))
        is_seedance_fmt = any(
            tag in seg_body for tag in ("[References]", "[Overview]", "[Timeline]")
        )
        is_seedance_or_dreamina = is_dreamina_seg or is_seedance_fmt
        # 26.12.12 HappyWan：通道写 happywan / 万相，或正文用 HappyWan 格式（References + Overall setup + `Shot N (a-bs):`）
        is_happywan_seg = any(k in seg_channel for k in ("happywan", "happy wan", "万相"))
        is_happywan_fmt = bool(
            re.search(r"(?m)^References\s*$", seg_body)
            and re.search(r"(?m)^Overall setup\s*$", seg_body)
            and re.search(r"(?m)^Shot\s+\d+\s*\(", seg_body)
        )
        is_happywan = is_happywan_seg or is_happywan_fmt

        if dur_val is None:
            errors.append(f"[{seg_id}] 缺少 `时长：N` 声明")
        elif is_happywan:
            if not (2 <= dur_val <= 45):
                errors.append(f"[{seg_id}] 时长 `{dur_val}` 越界（HappyWan 单段必须在 2~45 秒之间）")
        elif is_seedance_or_dreamina:
            if not (4 <= dur_val <= 30):
                errors.append(f"[{seg_id}] 时长 `{dur_val}` 越界（Seedance 2.5 / Dreamina 单段必须在 4~30 秒之间）")
        elif not (5 <= dur_val <= 15):
            errors.append(f"[{seg_id}] 时长 `{dur_val}` 越界（H3 单段必须在 5~15 秒之间）")

        if not imgs_list:
            errors.append(f"[{seg_id}] 缺少 `图片：...` 参考图声明")
        else:
            # 若本地图片文件夹存在，核查图片文件名是否真实存在
            if img_dir_exists and img_dir_path:
                for img_name in imgs_list:
                    candidate_1 = img_dir_path / img_name
                    candidate_2 = img_dir_path / "zc" / img_name
                    if not candidate_1.exists() and not candidate_2.exists():
                        errors.append(f"[{seg_id}] 引用的图片 `{img_name}` 在 `{img_dir_path}` 中不存在！请核对 `_拼图预览/图片索引清单.md`")

        # 2.2 检查 `<Picture N>` 编号是否越界
        pic_refs = [int(n) for n in re.findall(r"<Picture\s+(\d+)>", seg_body)]
        if pic_refs and imgs_list:
            max_pic = max(pic_refs)
            if max_pic > len(imgs_list):
                errors.append(
                    f"[{seg_id}] 正文引用了 `<Picture {max_pic}>`，但 `图片：` 行只挂载了 {len(imgs_list)} 张图 ({', '.join(imgs_list)})"
                )

        # 2.3 检查 `[Shot N]` 镜头行与时间戳（黄金写法允许并鼓励在 [Shot N] 中使用 `matching <Picture 1>` 或 `from <Picture 2>` 锚定构图与人物）
        shot_lines = [sln.strip() for sln in seg_lines if re.match(r"^\[Shot\s+\d+\]", sln.strip())]
        if is_happywan:
            hw_shots = re.findall(r"(?m)^Shot\s+\d+\s*\((\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)s\)", seg_body)
            if not hw_shots:
                errors.append(f"[{seg_id}] 未找到任何 `Shot 1 (0-Ns):` 镜头行（HappyWan 格式）")
            else:
                prev_end = 0.0
                for a_s, b_s in hw_shots:
                    a_f, b_f = float(a_s), float(b_s)
                    if abs(a_f - prev_end) > 0.05:
                        errors.append(f"[{seg_id}] HappyWan 镜头时间段不连续：上一镜结束 {prev_end:g}s，下一镜从 {a_f:g}s 开始")
                    if b_f <= a_f:
                        errors.append(f"[{seg_id}] HappyWan 镜头时间段 `{a_s}-{b_s}s` 结束不晚于开始")
                    prev_end = b_f
                if dur_val and abs(prev_end - dur_val) > 0.05:
                    errors.append(f"[{seg_id}] HappyWan 最后一镜结束在 {prev_end:g}s，和 `时长：{dur_val}` 对不上")
        elif not shot_lines and not is_seedance_fmt:
            errors.append(f"[{seg_id}] 未找到任何 `[Shot 1]` 镜头行")

        shot_timestamps: list[float] = [0.0]
        for sln in shot_lines:
            shot_tag_m = re.match(r"^(\[Shot\s+\d+\])", sln)
            shot_tag = shot_tag_m.group(1) if shot_tag_m else "[Shot ?]"
            # 检查时间戳递增与范围 + 严禁在镜头内部打毫秒秒表（26.11.11 核心纠偏）
            all_at_ts = re.findall(r"\bAt\s+00:(\d{2}\.\d+)", sln, re.IGNORECASE)
            is_shot_1 = bool(re.match(r"^\[Shot\s+1\]", sln))
            if is_shot_1 and all_at_ts:
                warnings.append(
                    f"[{seg_id} · {shot_tag}] [WARN_INTRA_SHOT_TIMESTAMP] `[Shot 1]` 严禁写时间戳 `At 00:{all_at_ts[0]}`！"
                    f" 时间戳只用于标记 `[Shot 2]` 及之后的切镜点，镜头内动作和 `<d>` 停顿请改用 `As he steps forward / Pausing briefly...` 等自然连接词。"
                )
            elif (not is_shot_1) and len(all_at_ts) > 1:
                warnings.append(
                    f"[{seg_id} · {shot_tag}] [WARN_INTRA_SHOT_TIMESTAMP] 同一镜头内出现了 {len(all_at_ts)} 个 `At 00:XX.XXX` 时间戳（{', '.join('00:' + t for t in all_at_ts)}）！"
                    f" `At 00:XX.XXX` 只准在镜头开头标切镜，严禁在镜头内部打毫秒秒表卡死表演。"
                )
            intra_range_ts = re.findall(r"\b(?:Until|By|From)\s+00:\d{2}\.\d+", sln, re.IGNORECASE)
            if intra_range_ts:
                warnings.append(
                    f"[{seg_id} · {shot_tag}] [WARN_INTRA_SHOT_TIMESTAMP] 检测到镜头内秒表区间词 `{intra_range_ts[0]}`！"
                    f" 请改用自然动作顺序连接词（如 `Completing the action with a full second to spare...`）。"
                )
            if all_at_ts and not is_shot_1:
                ts_sec = float(all_at_ts[0])
                if ts_sec <= shot_timestamps[-1]:
                    errors.append(f"[{seg_id} · {shot_tag}] 镜头切点时间 `00:{all_at_ts[0]}` 未递增（上一镜为 {shot_timestamps[-1]:.2f}s）")
                if dur_val and ts_sec >= dur_val - 0.3:
                    errors.append(f"[{seg_id} · {shot_tag}] 镜头切点时间 `{ts_sec}s` 超出或过近段末总时长 `{dur_val}s`")
                shot_timestamps.append(ts_sec)

            # 检查 C-28：90度垂直顶拍与胸上中近景混写 / 顶拍带口型未标 off-screen
            if re.search(r"\b(?:90-degree\s+top-down|top-down\s+overhead|bird's-eye\s+overhead)\b", sln, re.IGNORECASE):
                if re.search(r"\b(?:chest\s+up|medium\s+close-up|waist\s+up)\b", sln, re.IGNORECASE):
                    errors.append(
                        f"[{seg_id} · {shot_tag}] [ERR_C28_CONTRADICTORY_TOPDOWN] 严禁把 `90-degree top-down`（垂直顶拍）与 `chest up / medium close-up` 写在同一镜！"
                        f" 会导致演员仰头冲摄像机镜头傻笑。90°顶拍手部/书本只能拍前臂与双手（`face completely out of frame`）。"
                    )
                elif "<d>" in sln and not re.search(r"\boff-screen\b|\bvoiceover\b|\bout\s+of\s+frame\b", sln, re.IGNORECASE):
                    warnings.append(
                        f"[{seg_id} · {shot_tag}] [WARN_C28_TOPDOWN_DIALOGUE] 90°垂直顶拍镜头内含 `<d>` 台词但未注明 `off-screen` / `face out of frame`，易引发演员仰头看镜头口播。"
                    )

            # 2.3b 防偷懒阉割检查：单镜描述严禁干瘪缩写成流水账
            shot_len = len(sln)
            if "<d>" in sln and shot_len < DIALOGUE_SHOT_CHARS_MIN:
                errors.append(
                    f"[{seg_id} · {shot_tag}] [ERR_ANTI_CASTRATION_SPARSE_DIALOGUE_SHOT] 含台词镜头仅 {shot_len} 字符（下限 {DIALOGUE_SHOT_CHARS_MIN}）！"
                    f" 严禁把说话镜头删成干瘪的 `speaks: <d>...</d>` 流水账，必须完整保留景别焦段、运镜、情绪起因、视线看着谁/低头看什么、微表情与手部动作！"
                )
            elif shot_len < SHOT_CHARS_MIN:
                errors.append(
                    f"[{seg_id} · {shot_tag}] [ERR_ANTI_CASTRATION_SPARSE_SHOT] 单镜描述仅 {shot_len} 字符（下限 {SHOT_CHARS_MIN}）！"
                    f" 严禁阉割镜头细节，必须补齐景别焦段、运镜轨迹、人物走位、视线落点与身体/手部动作细节！"
                )

        # 2.4 检查镜头内台词 `<d>...</d>` 音节数 (S-12 核心铁律，仅扫描 [Shot N] 行，排除 retention_analysis 里的文字提及 `<d> tags`)
        d_tags = re.findall(r"<d>([^<\n]+)</d>", "\n".join(shot_lines))
        seg_total_syllables = 0
        for d_idx, d_content in enumerate(d_tags, start=1):
            syl = count_tagalog_syllables(d_content)
            seg_total_syllables += syl
            if syl > 18:
                errors.append(
                    f"[{seg_id} · <d>#{d_idx}] [ERR_S12_LONG_CLAUSE] 单个 `<d>` 标签内菲语音节高达 {syl} 音节（上限 15~18 音节）："
                    f"`{d_content.strip()}`。必须拆成两个 `<d>` 标签并在中间加入 0.3~0.5s 物理换气/微动作停顿！"
                )
            elif syl > 15:
                warnings.append(
                    f"[{seg_id} · <d>#{d_idx}] 单个 `<d>` 标签为 {syl} 音节（接近 15 音节警戒线）：`{d_content.strip()}`"
                )

        max_seg_syllables = 95 if (dur_val and dur_val >= 14) else (60 if (dur_val and dur_val >= 12) else 42)
        if seg_total_syllables > max_seg_syllables:
            errors.append(
                f"[{seg_id}] [ERR_S12_SYLLABLE_OVERLOAD] 本段菲语总音节数高达 {seg_total_syllables} 音节（当前 {dur_val}s 段红线 ≤ {max_seg_syllables} 音节）！"
                f" 跑视频必出现快进与尾音升调，必须拆分为 `{seg_id}a` / `{seg_id}b` 两段！"
            )

        # 2.5 检查禁用尖叫拔高词 (排除 Avoid / never 行)
        for sln in seg_lines:
            if sln.strip().startswith("Avoid:") or "never " in sln.lower():
                continue
            bad_vocal = re.findall(r"\b(shrieks?|shrill|high-pitched|screams?\s+at\s+the\s+top)\b", sln, re.IGNORECASE)
            if bad_vocal:
                errors.append(
                    f"[{seg_id}] [ERR_S12_SHRILL_WORD] 检测到易引发 H3 尾段升调尖叫的禁用词 `{bad_vocal[0]}`。请改用 `low, grounded, trembling, choked, firm` 等沉稳声线词。"
                )

        # 2.5b 单段长度上下限（防偷懒阉割下限 + 硬上限 7000）
        body_start = seg_body.find("subject_definitions:")
        prompt_body = seg_body[body_start:] if body_start >= 0 else seg_body
        prompt_chars = len(prompt_body.strip())
        min_required = PROMPT_CHARS_MIN_LONG if (dur_val is None or dur_val >= 9) else PROMPT_CHARS_MIN_SHORT
        hard_cap = 15000 if is_seedance_or_dreamina else PROMPT_CHARS_ERROR
        warn_cap = 12000 if is_seedance_or_dreamina else PROMPT_CHARS_WARN
        if is_happywan:
            # HappyWan 单段最长 45 秒、镜头多，不按 H3 的 3500 提醒；硬上限仍是用户软件的 7000
            warn_cap = PROMPT_CHARS_ERROR
        if prompt_chars < min_required:
            errors.append(
                f"[{seg_id}] [ERR_ANTI_CASTRATION_SPARSE_PROMPT] 提示词正文仅 {prompt_chars} 字符（低于最低细节饱满度下限 {min_required}）！"
                f" 严禁偷懒缩写或阉割生成版细节，必须 100% 补齐走位、视线落点、面部微表情、手部起落轨迹与运镜四要素！"
            )
        elif prompt_chars > hard_cap:
            errors.append(
                f"[{seg_id}] [ERR_LEN_OVER_HARD_CAP] 提示词正文 {prompt_chars} 字符，超过硬上限 {hard_cap}。"
                f" 按 my-style 第四步顺序砍：重复的锁定 → 参考图里已看得见的环境 → 非情绪镜头的细节；仍放不下就拆段或删镜头。"
            )
        elif prompt_chars > warn_cap:
            warnings.append(
                f"[{seg_id}] [WARN_LEN_OVER_TARGET] 提示词正文 {prompt_chars} 字符，超过目标上沿 {warn_cap}"
                f"（复杂动作段可以多一些）。先查有没有同一服装/道具描述重复写了多遍。"
            )

        # 2.5c 信仰与着装红线（中英文；Avoid 行与带否定词的句子放行）
        for ln_no, level, msg, hit in scan_redlines(seg_body):
            line_text = seg_body.splitlines()[ln_no - 1].strip()
            snippet = line_text if len(line_text) <= 160 else line_text[:157] + "..."
            item = f"[{seg_id}] {msg}：命中「{hit}」 → `{snippet}`"
            (errors if level == "error" else warnings).append(item)

        # 2.5d ComfyUI cfg=1.0 负面词反向触发拦截 (C-29：如 never black / no black cross / black crosses 会反向生成黑十字架)
        rev_triggers = re.findall(
            r"\(\s*never\s+black[^)]*\)|\b(?:never|no|not|avoid[s:]?)\s+(?:a\s+|any\s+)?(?:black|dark(?:-|\s+)brown)\s+(?:wooden\s+|wood\s+)?cross(?:es)?\b|\bblack\s+cross(?:es)?\b",
            seg_body,
            re.IGNORECASE,
        )
        if rev_triggers:
            warnings.append(
                f"[{seg_id}] [WARN_C29_CFG1_REVERSE_TRIGGER] 检测到 `{rev_triggers[0]}`！在 ComfyUI cfg=1.0 单流无负向条件下，"
                f"写 `never black` 或在 `Avoid:` 写 `black crosses` 会反向激活生成黑十字架。请删除负面黑字，仅用纯正面 `pale honey-beige raw wood cross` 锁死！"
            )

        # 2.6 检查屏蔽背景音乐必填块 non_diegetic_music (S-10 核心铁律：兼容 `None. No background music.` 与 `N/A. background_music: none.`；Seedance/即梦格式免检)
        has_sing_audio = any(re.match(r"^(?:音频|驱动音频|歌曲|Audio)[：:]", sln.strip(), re.IGNORECASE) for sln in seg_lines[:8])
        if is_happywan:
            # HappyWan 不用 non_diegetic_music 字段，改为在 Constraints 和 Rules 里各写一次不要配乐
            if len(re.findall(r"no background music", seg_body, re.IGNORECASE)) < 2:
                errors.append(f"[{seg_id}] [ERR_HW_BGM] HappyWan 提示词要在 Constraints 和 Rules 里各写一次 `No background music`")
        elif not has_sing_audio and not is_seedance_fmt:
            if "non_diegetic_music:" not in seg_body:
                errors.append(
                    f"[{seg_id}] [ERR_S10_MISSING_BGM_BLOCK] 缺少 `non_diegetic_music:` 屏蔽背景音乐字段！"
                    f" 每段末尾必须固定写入：`non_diegetic_music:\\nNone. No background music.`"
                )
            else:
                m_ndm = re.search(r"non_diegetic_music:\s*\n?([^\n]+)", seg_body, re.IGNORECASE)
                ndm_val = m_ndm.group(1).strip() if m_ndm else ""
                if not ndm_val or ("none" not in ndm_val.lower() and "n/a" not in ndm_val.lower()):
                    errors.append(
                        f"[{seg_id}] [ERR_S10_INVALID_BGM_BLOCK] `non_diegetic_music:` 内容 `{ndm_val}` 未包含 `None` 或 `N/A` 屏蔽锁！"
                    )
            # 检查是否误写了反向触发配乐的词汇 (soundtrack / musical score / piano / violin)
            bad_bgm_words = re.findall(r"\b(soundtrack|musical\s+score|no\s+piano|no\s+strings|no\s+violin)\b", seg_body, re.IGNORECASE)
            if bad_bgm_words:
                warnings.append(
                    f"[{seg_id}] [WARN_S10_BGM_TRIGGER_WORD] 检测到 `{bad_bgm_words[0]}`，在 ComfyUI cfg=1.0 下易反向触发配乐，建议移除并仅保留 `non_diegetic_music: N/A. background_music: none...`"
                )

    return {
        "ok": len(errors) == 0,
        "errors": errors,
        "warnings": warnings,
        "segments_checked": checked_count,
    }


def check_gen_file(gen_path: Path, story_path: Path | None = None) -> dict:
    """对 `<剧名>_生成版定稿.md` 执行防阉割饱满度、防吞动作（26.11.02）与红线检查"""
    if not gen_path.exists():
        return {"ok": False, "errors": [f"生成版文件不存在: {gen_path}"], "warnings": []}

    text = gen_path.read_text(encoding="utf-8-sig")
    errors: list[str] = []
    warnings: list[str] = []

    # 1. 检查 `刚发生：` 是否吞掉了应当实拍的位移/拿取/跪下/进门过渡动作
    swallow_verbs = re.compile(
        r"(开车赶来|急刹停下|推开车门|下车冲|冲过来|跑过来|走过来|推门进|走进屋|跪进|扑通跪|跪下|从.*掏出|从.*拿出|一把抢过|搂进怀里|砸进泥坑)"
    )
    for idx, ln in enumerate(text.splitlines(), start=1):
        if "刚发生" in ln:
            m_swallow = swallow_verbs.search(ln)
            if m_swallow:
                warnings.append(
                    f"[第 {idx} 行 · 疑似 26.11.02 吞过渡动作] `刚发生` 行内检测到动态过程词「{m_swallow.group(1)}」："
                    f"`{ln.strip()}`。请核实该动作是否已在上一段最后一镜实拍完成？若上一段未拍，严禁塞进 `刚发生` 吞掉，必须写进本段 `镜 1` 实拍！"
                )

    # 2. 剧情版 → 生成版 防吞动作对齐（--story）
    if story_path is not None:
        if not story_path.exists():
            errors.append(f"[--story] 剧情版文件不存在: {story_path}")
        else:
            story = story_path.read_text(encoding="utf-8-sig")
            gen_lines = text.splitlines()
            shot_text = "\n".join(l for l in gen_lines if "刚发生" not in l)
            swallow_text = "\n".join(l for l in gen_lines if "刚发生" in l)
            for verb in sorted(set(m.group(1) for m in swallow_verbs.finditer(story))):
                if ".*" in verb or len(verb) < 2:
                    continue
                if verb in shot_text:
                    continue
                where = "只出现在「刚发生」里" if verb in swallow_text else "在生成版里找不到"
                warnings.append(f"[--story · 疑似吞动作] 剧情版有「{verb}」，{where}。请确认这个过程是否在某一段的镜头里实拍了。")

    # 3. 检查生成版单镜防偷懒阉割（每个 `镜 N` 块必须写满景别运镜、走位、视线、动作表情）
    all_lines = text.splitlines()
    shot_head_re = re.compile(r"^\s*(?:[-*]\s*)?(?:\*\*)?(?:镜\s*\d+|\[镜\s*\d+\])")
    shot_starts = [i for i, ln in enumerate(all_lines) if shot_head_re.match(ln)]
    for s_idx, start_ln in enumerate(shot_starts):
        end_ln = shot_starts[s_idx + 1] if s_idx + 1 < len(shot_starts) else min(len(all_lines), start_ln + 15)
        block_lines = []
        for k in range(start_ln, end_ln):
            cur = all_lines[k]
            if k > start_ln and (cur.startswith("## ") or cur.startswith("### ") or cur.startswith("--- ") or cur.strip() == "---" or "段尾核对" in cur):
                break
            block_lines.append(cur.strip())
        block_len = sum(len(x) for x in block_lines)
        if block_len < 75:
            errors.append(
                f"[第 {start_ln + 1} 行 · ERR_GEN_SPARSE_SHOT] 生成版单镜描述仅 {block_len} 字（不足 75 字），疑似缩写阉割：`{all_lines[start_ln].strip()}`！"
                f" 必须完整写明景别焦段、运镜轨迹、人物走位、视线落点、哪只手怎么抬放与面部微表情变化！"
            )

    # 4. 检查信仰与着装红线（中英文）
    for ln_no, level, msg, hit in scan_redlines(text):
        line_text = all_lines[ln_no - 1].strip()
        item = f"[第 {ln_no} 行] {msg}：命中「{hit}」 → `{line_text}`"
        (errors if level == "error" else warnings).append(item)

    # 5. 知识库卡片编号校验（按需 RAG：不强制每段凑数打卡，但凡引用的【调用卡片】编号必须真实存在）
    kb_idx_file = WORKFLOW_ROOT / "知识库" / "_索引" / "cards.json"
    valid_card_ids: set[str] = set()
    if kb_idx_file.exists():
        try:
            valid_card_ids = {c["id"] for c in json.loads(kb_idx_file.read_text(encoding="utf-8")) if c.get("id")}
        except Exception:
            pass
    card_id_re = re.compile(r"\b([A-Z]{2,4}-[A-Z0-9]{2,4}-\d{3})\b")
    card_lines = [
        (i, ln)
        for i, ln in enumerate(all_lines, start=1)
        if ("【调用卡片】" in ln or "【调用微切片】" in ln)
    ]
    if card_lines and valid_card_ids:
        for ln_no, ln_txt in card_lines:
            if "【调用卡片】" not in ln_txt:
                continue
            cited_ids = card_id_re.findall(ln_txt)
            if not cited_ids:
                warnings.append(f"[第 {ln_no} 行] `【调用卡片】` 行未包含标准卡片编号（如 CUT-SMT-001）：`{ln_txt.strip()}`")
            for cid in cited_ids:
                if cid not in valid_card_ids:
                    errors.append(
                        f"[第 {ln_no} 行 · ERR_KB_INVALID_CARD_ID] `【调用卡片】` 引用了不存在的知识库卡片编号 `{cid}`！请通过 `python 知识库/工具/kb.py search` 查询真实卡号。"
                    )

    return {
        "ok": len(errors) == 0,
        "errors": errors,
        "warnings": warnings,
    }


def check_draft_file(draft_path: Path) -> dict:
    """对 `<剧名>_剧情版初稿.md` 执行 26.11.27 统一标准模板与红线校验"""
    if not draft_path.exists():
        return {"ok": False, "errors": [f"剧情版初稿文件不存在: {draft_path}"], "warnings": [], "shots_checked": 0}

    text = draft_path.read_text(encoding="utf-8-sig")
    all_lines = text.splitlines()
    errors: list[str] = []
    warnings: list[str] = []

    # 1. 文档核心骨架检查
    if not re.search(r"(?m)^#{2,3}\s*(?:\d+\.\s*)?.*人物", text):
        errors.append("[骨架 · ERR_DRAFT_MISSING_CAST] 缺少「人物与核心道具表」章节（如 `## 1. 人物与核心道具表`）。")
    if not re.search(r"(?m)^#{2,3}\s*(?:\d+\.\s*)?.*钩子", text):
        errors.append("[骨架 · ERR_DRAFT_MISSING_HOOK] 缺少「开头 3 秒钩子」章节（如 `## 2. 开头 3 秒钩子`）。")
    if not re.search(r"(?m)^#{2,3}\s*第[一二三四五六七八九十\d]+场", text):
        errors.append("[骨架 · ERR_DRAFT_MISSING_SCENE] 缺少标准分场标题（如 `### 第一场｜地点｜日｜预算 30 秒`）。")
    if not re.search(r"(?m)^#{2,3}\s*(?:\d+\.\s*)?.*预算", text):
        errors.append("[骨架 · ERR_DRAFT_MISSING_BUDGET] 缺少「场次预算表」章节（如 `## 4. 场次预算表与亮点说明`）。")

    # 2. 逐镜头校验：优先支持 26.12.07「一镜一行」（`【景别·运镜】...`），同时向后兼容旧版 `#### 镜头 N｜标题`
    shot_head_re = re.compile(r"^\s*#{3,4}\s*镜头\s*(\d+)\s*[｜|](.*)$")
    inline_shot_re = re.compile(r"^\s*【([^】]{2,30})】\s*(\S.*)$")
    shot_starts = [i for i, ln in enumerate(all_lines) if shot_head_re.match(ln)]
    inline_shots = [i for i, ln in enumerate(all_lines) if inline_shot_re.match(ln)]
    focal_or_tc_re = re.compile(r"(\b\d{2,3}\s*mm\b|\bf/\d+(?:\.\d+)?\b|\b00:\d{2}\.\d\b)", re.IGNORECASE)
    filipino_line_re = re.compile(r"[（(]\s*\*?[A-Za-z][A-Za-z0-9'’\"“”,.\-?!…\s]{3,}\*?\s*[）)]")
    shots_checked_count = 0

    if not shot_starts and inline_shots:
        # 26.12.07 新版「一镜一行」格式校验
        shots_checked_count = len(inline_shots)
        dialogue_re = re.compile(r"^\s*[^【#\-\*\s][^：:（(]{0,20}[（(][^）)]{1,30}[）)]\s*[：:]\s*\S+")
        for idx, ln in enumerate(all_lines):
            m_ft = focal_or_tc_re.search(ln)
            if m_ft and inline_shot_re.match(ln):
                warnings.append(
                    f"[第 {idx + 1} 行 · WARN_DRAFT_OVERSTEP] 出现「{m_ft.group(1)}」，初稿不写焦段与每镜时间码，请留给定稿生成版。"
                )
            if dialogue_re.match(ln):
                next_non_empty = ""
                for k in range(idx + 1, min(idx + 3, len(all_lines))):
                    if all_lines[k].strip():
                        next_non_empty = all_lines[k]
                        break
                if not filipino_line_re.search(next_non_empty):
                    errors.append(
                        f"[第 {idx + 1} 行 · ERR_DRAFT_MISSING_FILIPINO_LINE] 对白行缺少紧随其后的 Taglish/菲语对照台词（如 `（*...*）`）：`{ln.strip()}`"
                    )
    else:
        shots_checked_count = len(shot_starts)
        if not shot_starts:
            errors.append("[镜头 · ERR_DRAFT_NO_SHOTS] 未检测到标准镜头行（新版格式：`【景别·运镜】画面描述`，或旧版：`#### 镜头 1｜短标题 `[主]``）。")

        level_re = re.compile(r"`?\[(主|次|过)\]`?")
        camera_re = re.compile(r"^\s*[-*]?\s*(?:\*\*)?镜头(?:\*\*)?\s*[：:]\s*(.*)$")
        visual_re = re.compile(r"^\s*[-*]?\s*(?:\*\*)?画面(?:\*\*)?\s*[：:]\s*(.*)$")
        char_head_re = re.compile(r"^\s*\*\*([^*：:]+?)\*\*\s*$")
        field_expr_re = re.compile(r"^\s*[-*]?\s*(?:\*\*)?表情(?:\*\*)?\s*[：:]\s*\S+")
        field_tone_re = re.compile(r"^\s*[-*]?\s*(?:\*\*)?语气(?:\*\*)?\s*[：:]\s*\S+")

        for s_idx, start_ln in enumerate(shot_starts):
            end_ln = shot_starts[s_idx + 1] if s_idx + 1 < len(shot_starts) else len(all_lines)
            block_lines: list[tuple[int, str]] = []
            for k in range(start_ln, end_ln):
                cur = all_lines[k]
                if k > start_ln and (re.match(r"^\s*#{2,3}\s+", cur) or cur.strip().startswith("**【完】**")):
                    break
                block_lines.append((k + 1, cur))

            head_line_no, head_text = block_lines[0]
            m_head = shot_head_re.match(head_text)
            shot_label = f"镜头 {m_head.group(1)}" if m_head else f"第 {head_line_no} 行镜头"
            m_lvl = level_re.search(head_text)
            level = m_lvl.group(1) if m_lvl else None
            if not level:
                errors.append(f"[第 {head_line_no} 行 · ERR_DRAFT_MISSING_LEVEL] {shot_label} 标题缺少主次分级标签 `[主]` / `[次]` / `[过]`：`{head_text.strip()}`")

            camera_content = None
            visual_content = None
            for _, ln in block_lines[1:]:
                if camera_content is None:
                    mc = camera_re.match(ln)
                    if mc:
                        camera_content = mc.group(1).strip()
                if visual_content is None:
                    mv = visual_re.match(ln)
                    if mv:
                        visual_content = mv.group(1).strip()

            if not camera_content:
                errors.append(f"[第 {head_line_no} 行 · ERR_DRAFT_MISSING_CAMERA] {shot_label} 缺少独立的 `- **镜头**：` 行（需单独成行写明景别、角度、运镜与构图）。")
            elif len(camera_content) < 12:
                warnings.append(f"[第 {head_line_no} 行 · WARN_DRAFT_BRIEF_CAMERA] {shot_label} 的「镜头」行仅 {len(camera_content)} 字，建议把构图（前景/后景/视线压迫）与运镜写得更具体。")

            if not visual_content:
                errors.append(f"[第 {head_line_no} 行 · ERR_DRAFT_MISSING_VISUAL] {shot_label} 缺少独立的 `- **画面**：` 行。")

            char_blocks: list[tuple[int, str, list[str]]] = []
            cur_char: tuple[int, str, list[str]] | None = None
            for ln_no, ln in block_lines[1:]:
                if ln.strip().startswith("**转场") or ln.strip().startswith("**剪辑备注"):
                    if cur_char is not None:
                        char_blocks.append(cur_char)
                        cur_char = None
                    continue
                m_ch = char_head_re.match(ln)
                if m_ch and m_ch.group(1).strip() not in ("【完】", "镜头", "画面"):
                    if cur_char is not None:
                        char_blocks.append(cur_char)
                    cur_char = (ln_no, m_ch.group(1).strip(), [])
                    continue
                if cur_char is not None:
                    cur_char[2].append(ln)
            if cur_char is not None:
                char_blocks.append(cur_char)

            if level == "主" and not char_blocks:
                errors.append(f"[第 {head_line_no} 行 · ERR_DRAFT_NO_CHARACTER_BLOCK] 主戏 {shot_label} 缺少人物拆解块（需按 `**人物名**` 至少写明 `表情：`）。")

            for c_ln, c_name, c_lines in char_blocks:
                has_expr = any(field_expr_re.match(x) for x in c_lines)
                has_tone = any(field_tone_re.match(x) for x in c_lines)
                if not has_expr:
                    errors.append(
                        f"[第 {c_ln} 行 · ERR_DRAFT_MISSING_ACTING_FIELD] {shot_label} 人物「{c_name}」缺少必填槽位：表情。"
                    )
                if has_tone:
                    c_body = "\n".join(c_lines)
                    if not filipino_line_re.search(c_body):
                        errors.append(
                            f"[第 {c_ln} 行 · ERR_DRAFT_MISSING_FILIPINO_LINE] {shot_label} 人物「{c_name}」写了 `语气：` 但未检测到括号内的 Taglish/菲语对照台词（如 `（*...*）`）。"
                        )

            for ln_no, ln in block_lines[1:]:
                m_ft = focal_or_tc_re.search(ln)
                if m_ft:
                    warnings.append(
                        f"[第 {ln_no} 行 · WARN_DRAFT_OVERSTEP] {shot_label} 出现「{m_ft.group(1)}」，初稿不写焦段与每镜时间码，请留给定稿生成版。"
                    )

    # 3. 信仰与着装红线检查
    for ln_no, level_r, msg, hit in scan_redlines(text):
        line_text = all_lines[ln_no - 1].strip()
        item = f"[第 {ln_no} 行] {msg}：命中「{hit}」 → `{line_text}`"
        (errors if level_r == "error" else warnings).append(item)

    return {
        "ok": len(errors) == 0,
        "errors": errors,
        "warnings": warnings,
        "shots_checked": shots_checked_count,
    }


def main():
    parser = argparse.ArgumentParser(description="H3 提示词与剧本 确定性代码守门员 (26.11.27)")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_draft = sub.add_parser("check-draft", help="校验 <剧名>_剧情版初稿.md（统一标准模板 + 红线）")
    p_draft.add_argument("path", type=Path, help="剧情版初稿 .md 文件路径")

    p_h3 = sub.add_parser("check-h3", help="校验 <剧名>_提示词.md")
    p_h3.add_argument("path", type=Path, help="提示词 .md 文件路径")
    p_h3.add_argument("--seg", type=str, default=None, help="仅校验指定段号（如 1-3）")

    p_gen = sub.add_parser("check-gen", help="校验 <剧名>_生成版定稿.md")
    p_gen.add_argument("path", type=Path, help="生成版定稿 .md 文件路径")
    p_gen.add_argument("--story", type=Path, default=None, help="可选：对照的剧情版定稿 .md 路径")

    p_syl = sub.add_parser("syllables", help="计算一句菲语/Taglish 台词的精确音节数")
    p_syl.add_argument("text", type=str, help="菲语台词文本")

    args = parser.parse_args()

    if args.cmd == "syllables":
        cnt = count_tagalog_syllables(args.text)
        print(json.dumps({
            "text": args.text,
            "syllables": cnt,
            "est_seconds_normal_4_0": round(cnt / 4.0, 2),
            "est_seconds_normal_with_15pct_buffer": round((cnt / 4.0) * 1.15, 2),
            "est_seconds_slow_with_15pct_buffer": round((cnt / 3.2) * 1.15, 2),
            "single_d_tag_ok": cnt <= 15,
            "segment_total_ok": cnt <= 42,
        }, ensure_ascii=False, indent=2))
        return

    if args.cmd == "check-draft":
        res = check_draft_file(args.path)
    elif args.cmd == "check-h3":
        res = check_h3_file(args.path, target_seg=args.seg)
    else:
        res = check_gen_file(args.path, story_path=args.story)

    print(json.dumps(res, ensure_ascii=False, indent=2))
    if not res["ok"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
