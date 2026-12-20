#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Google Vids 视频生成执行器（视频工作台 Pro 调度专用）。

与 flow_runner.py 同契约、同浏览器分身：用 Playwright over CDP 附着该 Google
账号已登录的 Chrome/Edge/Brave 沙盒分身，打开 docs.google.com/videos/create，
在页面主世界注入 VIDS_PAGE_LIB_JS（移植自火狐多账户管理 vids-page-lib.js，
选择器/文案表集中在那段 JS 里，真机实测后只改那里），依次：
prepare（方向/Create AI videos/Create-Animate 页签/传图/提示词/Omni 参数读回核对）
→ clickGenerate（只点一次）→ 轮询 genStatus（最长 15 分钟）→ Insert
→ 导出整文档 MP4（expect_download 捕获，response 嗅探兜底）→ 校验落盘。

stdout 契约（工作台 provider 按此解析）：
  VIDS_STAGE: <阶段说明>          阶段行
  VIDS_CLICKED                    真正点下 Generate 时立刻打印一行（记账信号）
  VIDS_RESULT_JSON:{...}          成功，成片已落到 --output
失败抛带前缀的错误（打印到 stderr 并以非零码退出）：
  VIDS_LOGIN_REQUIRED / VIDS_QUOTA / VIDS_BLOCKED / VIDS_FAILED /
  VIDS_UNCERTAIN（已点生成但结果不明，勿自动重跑）/ VIDS_CDP_BUSY
失败信息附「页面按钮：」清单（diagnose 脱敏），供截图反馈修选择器。

注意：整套 Vids 页面自动化尚未真机实测（文案/流程按官方帮助与界面常识写，
prepare/genStatus/exportMp4 均做了容错与读回核对，参数对不上宁可报错不生成）。
"""
from __future__ import annotations

import argparse
import base64
import json
import mimetypes
import os
import re
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

sys.pycache_prefix = str(Path(__file__).resolve().parent.parent / ".runtime" / "__pycache__")

from playwright.sync_api import sync_playwright, Page, BrowserContext  # noqa: F401  (类型标注用)

from config import BROWSER_PROFILE_DIR, set_ai_engine_active
from flow_runner import (
    STEALTH_INIT_SCRIPT,
    compute_profile_cdp_port,
    resolve_browser_executable,
    _is_system_default_browser_user_data,
    _prepare_flow_shadow_user_data_dir,
)
from workbench_gate import require_workbench_execution
import runner_status

VIDS_CREATE_URL = "https://docs.google.com/videos/create"
GEN_TIMEOUT_SEC = 15 * 60
EXPORT_TIMEOUT_SEC = 180
MIN_MP4_BYTES = 100 * 1024

_STATUS_FILE: Path | None = None
_STATUS: dict = {}
_CLICKED = False  # 已点下 Generate：此后任何失败都按「结果不明」处理，绝不重点


def report_status(**fields) -> None:
    if _STATUS_FILE is not None:
        _STATUS.update(fields)
        runner_status.write_status(_STATUS_FILE, _STATUS)


def stage(msg: str, pct: int | None = None) -> None:
    print(f"VIDS_STAGE: {msg}", flush=True)
    if pct is not None:
        report_status(pct=int(pct))


class VidsError(RuntimeError):
    """带契约前缀的失败。code 形如 VIDS_QUOTA，str() 为「CODE: 说明」。"""

    def __init__(self, code: str, msg: str):
        self.code = code
        super().__init__(f"{code}: {msg}")


def _diagnose_suffix(page: Page | None) -> str:
    """失败时附页面按钮清单（JS 侧已脱敏：去邮箱/长串、URL 只留域名+路径前段）。"""
    if page is None:
        return ""
    try:
        d = page.evaluate("() => window.__bamVidsLib ? window.__bamVidsLib.diagnose() : null")
    except Exception:
        return ""
    if not d:
        return ""
    buttons = " / ".join(str(b) for b in (d.get("buttons") or [])[:20])
    return f"；页面按钮：{buttons}" if buttons else ""


def fail(code: str, msg: str, page: Page | None = None) -> VidsError:
    return VidsError(code, msg + _diagnose_suffix(page))


# ---------------------------------------------------------------------------
# 浏览器分身 CDP（照 flow_runner.ensure_stealth_chrome_cdp，起始页换 Vids、
# 错误前缀换 VIDS_CDP_BUSY；与 Flow 共用同一分身目录与端口，登录态共享）
# ---------------------------------------------------------------------------

def ensure_vids_chrome_cdp(
    port: int,
    user_data_dir: str | Path | None = None,
    profile_dir: str | None = None,
    browser_type: str = "chrome",
    browser_exe: str | None = None,
) -> str:
    cdp_url = f"http://127.0.0.1:{port}"
    try:
        urllib.request.urlopen(f"{cdp_url}/json/version", timeout=1.5)
        return cdp_url
    except Exception:
        pass

    exe_path = resolve_browser_executable(browser_type, browser_exe)
    target_user_data = str(user_data_dir or BROWSER_PROFILE_DIR)
    if _is_system_default_browser_user_data(target_user_data):
        target_user_data = _prepare_flow_shadow_user_data_dir(
            browser_type, target_user_data, profile_dir or "Default"
        )

    # 该隔离目录已有调试浏览器在跑时复用其真实端口（DevToolsActivePort）
    try:
        dt_file = Path(target_user_data) / "DevToolsActivePort"
        if dt_file.exists():
            first_line = dt_file.read_text(encoding="utf-8", errors="ignore").splitlines()[0].strip()
            if first_line.isdigit():
                live_url = f"http://127.0.0.1:{first_line}"
                urllib.request.urlopen(f"{live_url}/json/version", timeout=1.2)
                return live_url
    except Exception:
        pass

    cmd = [
        exe_path,
        f"--remote-debugging-port={port}",
        "--remote-debugging-address=127.0.0.1",
        f"--user-data-dir={target_user_data}",
        "--disable-blink-features=AutomationControlled",
        "--mute-audio",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "--window-position=-32000,-32000",
        "--window-size=1360,900",
    ]
    hub_proxy = (os.environ.get("H3_IDENTITY_HUB_PROXY") or "").strip()
    if hub_proxy:
        cmd.append(f"--proxy-server={hub_proxy}")
    if profile_dir:
        cmd.append(f"--profile-directory={profile_dir}")
    cmd.append(VIDS_CREATE_URL)

    popen_kwargs: dict = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    if os.name == "nt":
        si = subprocess.STARTUPINFO()
        si.dwFlags |= subprocess.STARTF_USESHOWWINDOW
        si.wShowWindow = 7  # SW_SHOWMINNOACTIVE: 后台静默启动，不弹窗、不抢焦点
        popen_kwargs["startupinfo"] = si

    try:
        subprocess.Popen(cmd, **popen_kwargs)
    except Exception as e:
        raise VidsError("VIDS_CDP_BUSY", f"无法启动浏览器分身 [{profile_dir or 'Default'}]：{e}") from e
    for _ in range(18):
        time.sleep(0.8)
        try:
            urllib.request.urlopen(f"{cdp_url}/json/version", timeout=1)
            return cdp_url
        except Exception:
            pass
    bt_label = {"chrome": "Chrome", "edge": "Edge", "brave": "Brave"}.get(
        str(browser_type or "chrome").lower(), "浏览器"
    )
    raise VidsError(
        "VIDS_CDP_BUSY",
        f"无法连接 {bt_label} 分身 [{profile_dir or 'Default'}] 的调试端口 ({port})。"
        f"通常是因为普通模式下的 {bt_label} 正在占用该用户目录，请先关闭该 {bt_label} 窗口后重试。",
    )


# ---------------------------------------------------------------------------
# 页面助手 JS（移植自火狐多账户管理 src/vids-page-lib.js，主世界版）
# ---------------------------------------------------------------------------

VIDS_PAGE_LIB_JS = r'''
/* Google Vids 页面助手（Playwright 主世界版）：由火狐多账户管理 vids-page-lib.js 移植，
 * 剥掉火狐内容脚本沙箱适配，选择器与文案表与火狐版保持一致，
 * Vids 界面改版/真机实测后只改这里的 TEXT 文案表与流程假设。 */
(() => {
  'use strict';
  const LIB_VERSION = 2;
  if (window.__bamVidsLib && (window.__bamVidsLib.version || 0) >= LIB_VERSION) return;
  const W = window; // 主世界：直接用页面自己的 window/File/DataTransfer
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const q = (s, root = document) => { try { return root.querySelector(s); } catch (_) { return null; } };
  const qa = (s, root = document) => { try { return [...root.querySelectorAll(s)]; } catch (_) { return []; } };
  const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
  const visible = el => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return false;
    const st = getComputedStyle(el);
    return st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity || 1) > 0;
  };
  async function waitFor(fn, ms, step = 300) {
    const end = Date.now() + ms;
    for (;;) {
      let v = null;
      try { v = fn(); } catch (_) {}
      if (v) return v;
      if (Date.now() > end) return null;
      await sleep(step);
    }
  }
  // 元素文案：aria-label 优先（Google Docs 系界面图标按钮靠它），再拼可见文字与 title。
  const label = el => clean(`${el.getAttribute?.('aria-label') || ''} ${el.textContent || ''} ${el.getAttribute?.('title') || ''}`);
  const shortLabel = el => clean(el.getAttribute?.('aria-label') || el.textContent || el.getAttribute?.('title') || '');

  // ---- 文案表（唯一维护点）----
  // I13：点击匹配收紧——只用全等（^...$）或词边界（\b...\b），不再宽松包含，
  // 避免点到正文/提示词里带 generate/insert/download 字样的元素；中英文变体都在此清单维护。
  const TEXT = {
    createAiVideos: [/^create ai videos?$/i, /^创建 ?ai ?视频$/, /^ai ?生成视频$/],
    aiVideo: [/^ai video$/i, /^ai 视频$/],
    modeCreate: [/^create$/i, /^创建$/, /^文生视频$/, /^text to video$/i],
    modeAnimate: [/^animate$/i, /^图生视频$/, /^image to video$/i],
    generate: [/^generate$/i, /^generate video$/i, /^生成$/, /^生成视频$/],
    insert: [/^insert$/i, /^插入$/, /^insert (into|to) (scene|video|vid)$/i, /^插入(到)?场景$/],
    addImage: [/^(add|upload) (an? )?(image|ingredient)s?$/i, /^ingredients?$/i, /^添加图片$/, /^上传图片$/, /^参考图$/, /^upload$/i, /^上传$/],
    portrait: [/^portrait$/i, /^竖屏$/, /^9\s*[:：]\s*16/],
    landscape: [/^landscape$/i, /^横屏$/, /^16\s*[:：]\s*9/],
    square: [/^square$/i, /^方形$/, /^1\s*[:：]\s*1/],
    omni: [/\bomni\b/i],
    fileMenu: [/^file$/i, /^文件$/],
    download: [/^download$/i, /^download (video|mp4)$/i, /^下载$/, /^下载(视频| ?mp4)$/i],
    mp4: [/\bmp4\b/i, /\.mp4$/i],
    shareExport: [/^share$/i, /^export$/i, /^分享$/, /^导出$/],
    dismiss: [/^got it$/i, /^ok,? got it$/i, /^dismiss$/i, /^close$/i, /^我知道了$/, /^关闭$/, /^知道了$/, /^not now$/i, /^稍后$/, /^skip$/i, /^跳过$/],
    next: [/^next$/i, /^下一步$/, /^continue$/i, /^继续$/, /^start$/i, /^开始$/, /^create$/i],
    quota: [/quota|generation limit|limit reached|out of (credits|generations)|no (more )?(generations|credits) (left|remaining)|monthly limit|额度(已|不)|已达.*上限|生成次数.*用完|本月.*已用完/i],
    blocked: [/content policy|policy violation|blocked|safety (filter|guideline)|can'?t generate|couldn'?t generate|审核|违规|无法生成|不能生成|被拦截/i],
    failed: [/generation failed|failed to generate|something went wrong|an error occurred|生成失败|出错了|请重试|try again/i],
    generating: [/generating|creating your video|生成中|正在生成|请稍候|working on it/i],
    login: [/sign in|登录|登入/i]
  };

  const CLICKABLE = 'button, [role="button"], [role="menuitem"], [role="tab"], [role="option"], [role="radio"], a[href], input[type="button"], input[type="submit"], [aria-label]';
  function clickables(root = document) {
    const seen = new Set(), out = [];
    for (const el of qa(CLICKABLE, root)) {
      if (seen.has(el) || !visible(el)) continue;
      seen.add(el);
      const t = shortLabel(el);
      if (!t || t.length > 80) continue;
      out.push(el);
    }
    return out;
  }
  const disabled = el => !!el.disabled || el.getAttribute?.('aria-disabled') === 'true' || el.classList?.contains('disabled');
  // I13：文案规范化——小写、合并空白、去首尾标点，再与文案表全等/词边界模式匹配。
  const normLabel = t => clean(t).toLowerCase().replace(/^[\s·•:：\-—|/\\()（）\[\]]+|[\s·•:：\-—|/\\()（）\[\]]+$/g, '');
  // 按文案找可点击元素：规范化全等 > 词边界命中 > 组合文案命中（限长）；同分取文案最短的（避免点到大容器）。
  function findByText(patterns, { root = document, exclude = null, enabledOnly = false } = {}) {
    let best = null, bestScore = -1;
    for (const el of clickables(root)) {
      if (exclude && exclude(el)) continue;
      if (enabledOnly && disabled(el)) continue;
      const t = shortLabel(el), nt = normLabel(t), full = label(el);
      let score = -1;
      for (const re of patterns) {
        if (re.test(nt)) score = Math.max(score, nt.length <= 24 ? 3 : 2);
        else if (t.length <= 40 && re.test(normLabel(full))) score = Math.max(score, 1);
      }
      if (score < 0) continue;
      const rank = score * 1000 - Math.min(t.length, 200);
      if (rank > bestScore) { bestScore = rank; best = el; }
    }
    return best;
  }
  function fire(el, type) {
    el.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
  }
  function mouseSeq(el, types) {
    const r = el.getBoundingClientRect();
    const init = { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, view: window };
    for (const t of types) {
      try { el.dispatchEvent(new MouseEvent(t, init)); } catch (_) {}
    }
  }
  async function clickEl(el, waitMs = 350) {
    if (!el) return false;
    try { el.scrollIntoView({ block: 'center' }); } catch (_) {}
    mouseSeq(el, ['pointerdown', 'mousedown']);
    try { el.click(); } catch (_) { mouseSeq(el, ['pointerup', 'mouseup', 'click']); }
    mouseSeq(el, ['pointerup', 'mouseup']);
    if (waitMs > 0) await sleep(waitMs);
    return true;
  }
  const escapeKey = () => {
    const t = document.activeElement || document.body;
    t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
  };

  // I12 诊断脱敏：URL 只留域名+路径前段（去掉文档 ID/查询参数），文本去邮箱与长令牌并限长。
  const redactText = (t, max = 120) => clean(String(t || '')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<邮箱>')
    .replace(/https?:\/\/[^\s]+/g, m => { try { const u = new URL(m); return u.hostname + u.pathname.split('/').slice(0, 3).join('/'); } catch (_) { return '<链接>'; } })
    .replace(/[A-Za-z0-9_-]{32,}/g, '<长串>')).slice(0, max);
  const redactUrl = u => { try { const x = new URL(u); return x.hostname + x.pathname.split('/').slice(0, 3).join('/'); } catch (_) { return ''; } };
  function buttonTexts(limit = 30) {
    const out = [], seen = new Set();
    for (const el of clickables()) {
      const t = shortLabel(el);
      if (t && !seen.has(t)) { seen.add(t); out.push(redactText(t, 40)); }
      if (out.length >= limit) break;
    }
    return out;
  }
  function diagnose() {
    return {
      url: redactUrl(location.href),
      title: redactText(document.title || '', 40),
      buttons: buttonTexts(30),
      inputs: qa('input, textarea, [contenteditable="true"], [role="textbox"], [role="slider"]').filter(visible).slice(0, 12)
        .map(el => `${el.localName}${el.type ? ':' + el.type : ''} ${redactText(el.getAttribute('aria-label') || el.getAttribute('placeholder') || '', 30)}`)
    };
  }
  function pageKind() {
    const u = location.href;
    if (/accounts\.google\.com|ServiceLogin/.test(u)) return 'login';
    if (/docs\.google\.com\/videos\/d\/[^/]+\/edit/.test(u)) return 'editor';
    if (/docs\.google\.com\/videos\/(create|u\/\d+\/create)/.test(u)) return 'create';
    if (/docs\.google\.com\/videos/.test(u)) return 'home';
    return 'other';
  }
  function probe() {
    return { ok: true, url: redactUrl(location.href), kind: pageKind(), buttons: buttonTexts(30) };
  }

  // 关掉挡路的弹窗/提示（只点明确的「知道了/关闭/跳过」，不碰生成相关按钮）。
  async function dismissDialogs() {
    const steps = [];
    for (let i = 0; i < 4; i++) {
      const dlg = qa('[role="dialog"], [role="alertdialog"]').filter(visible)[0];
      const btn = findByText(TEXT.dismiss, { root: dlg || document });
      if (!btn) break;
      steps.push('关弹窗：' + shortLabel(btn).slice(0, 30));
      await clickEl(btn);
      await sleep(500);
    }
    return steps;
  }

  const promptBox = () => {
    const cands = qa('textarea, [contenteditable="true"], [role="textbox"]').filter(visible)
      .filter(el => !/search|搜索|title|标题|name|名称/i.test(`${el.getAttribute('aria-label') || ''} ${el.getAttribute('placeholder') || ''}`));
    if (!cands.length) return null;
    const scored = cands.map(el => {
      const hint = `${el.getAttribute('aria-label') || ''} ${el.getAttribute('placeholder') || ''}`;
      const r = el.getBoundingClientRect();
      let s = r.width * r.height / 10000;
      if (/describe|prompt|提示|描述|生成词|video|视频/i.test(hint)) s += 1000;
      return { el, s };
    }).sort((a, b) => b.s - a.s);
    return scored[0].el;
  };
  async function setPrompt(text) {
    const box = await waitFor(promptBox, 20000, 400);
    if (!box) return { ok: false, error: '找不到提示词输入框' };
    box.focus();
    await sleep(200);
    // 先全选清掉旧内容，再用 insertText 写入（Docs 系编辑器认这个），不行再退到 value 赋值。
    try { document.execCommand('selectAll', false, null); } catch (_) {}
    let done = false;
    try { done = document.execCommand('insertText', false, text); } catch (_) {}
    if (!done) {
      if ('value' in box) {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
          || Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        if (setter) setter.call(box, text); else box.value = text;
      } else {
        box.textContent = text;
      }
      fire(box, 'input'); fire(box, 'change');
    }
    await sleep(400);
    const got = clean('value' in box ? box.value : box.textContent);
    const head = clean(text).slice(0, 24);
    if (head && !got.includes(head)) return { ok: false, error: '提示词没有写进输入框（页面可能改版）' };
    return { ok: true };
  }

  function pageFile(img) {
    const bin = atob(img.base64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], img.name || 'image.png', { type: img.type || 'image/png' });
  }
  function setInputFiles(input, imgs) {
    const dt = new DataTransfer();
    for (const img of imgs) dt.items.add(pageFile(img));
    input.files = dt.files;
    fire(input, 'input'); fire(input, 'change');
  }
  const imgSrcs = () => new Set(qa('img').filter(visible).map(i => i.getAttribute('src') || '').filter(Boolean));
  // 上传图片：接住页面自己创建的 file input（照 Flow 的做法），没有就用现成的 input，
  // 再没有就往面板上派发拖放事件。逐张上传（Animate 只用第一张，Create 参考图最多 7 张）。
  async function uploadImages(imgs) {
    const steps = [];
    let uploaded = 0;
    for (const img of imgs) {
      const before = imgSrcs();
      let handed = false;
      const existing = qa('input[type="file"]').filter(el => !el.disabled)[0];
      const trigger = findByText(TEXT.addImage, { enabledOnly: true });
      if (trigger) {
        let caught = null;
        const proto = W.HTMLInputElement.prototype, origClick = proto.click, origPicker = proto.showPicker;
        proto.click = function () { if (this.type === 'file') { caught = this; return undefined; } return origClick.call(this); };
        if (origPicker) proto.showPicker = function () { if (this.type === 'file') { caught = this; return undefined; } return origPicker.call(this); };
        try {
          await clickEl(trigger);
          await waitFor(() => caught, 4000, 150);
        } finally {
          proto.click = origClick;
          if (origPicker) proto.showPicker = origPicker;
        }
        if (caught) { setInputFiles(caught, [img]); handed = true; steps.push(`已把图片「${img.name}」交给上传框`); }
      }
      if (!handed && existing) { setInputFiles(existing, [img]); handed = true; steps.push(`已把图片「${img.name}」填入文件框`); }
      if (!handed) {
        // 拖放兜底：往提示词面板/拖放区派发 dragenter/dragover/drop
        const zone = promptBox()?.closest('div') || document.body;
        const dt = new DataTransfer();
        dt.items.add(pageFile(img));
        for (const type of ['dragenter', 'dragover', 'drop']) {
          const ev = new DragEvent(type, { bubbles: true, cancelable: true });
          try { Object.defineProperty(ev, 'dataTransfer', { value: dt }); } catch (_) {}
          zone.dispatchEvent(ev);
          await sleep(200);
        }
        handed = true;
        steps.push(`已用拖放方式放入图片「${img.name}」`);
      }
      // 核对：页面上出现新缩略图或文件名，才算传上去了
      const stem = clean(String(img.name || '').replace(/\.[^.]+$/, ''));
      const seen = await waitFor(() => {
        for (const src of imgSrcs()) if (!before.has(src)) return true;
        return stem && clean(document.body?.innerText || '').includes(stem) ? true : null;
      }, 20000, 500);
      if (!seen) return { ok: false, uploaded, steps, error: `图片「${img.name}」交给了页面，但没看到它出现在编辑器里（上传可能失败）` };
      uploaded++;
      await sleep(600);
    }
    return { ok: true, uploaded, steps };
  }

  // Omni 胶囊面板：比例/时长/分辨率。先看胶囊文案，已对的就不动；改完读回核对，
  // 核对不上就报错（绝不带着错参数点生成）。
  function omniCapsule() {
    return findByText(TEXT.omni, { enabledOnly: false });
  }
  function capsuleText() {
    const c = omniCapsule();
    return c ? label(c) : '';
  }
  function panelRoot() {
    // 打开的菜单/弹层优先；没有就用整个文档（选项可能直接铺在侧边栏里）
    const pops = qa('[role="menu"], [role="dialog"], [role="listbox"]').filter(visible);
    return pops[pops.length - 1] || document;
  }
  async function pickOption(patterns, what) {
    const el = await waitFor(() => findByText(patterns, { root: panelRoot() }) || findByText(patterns), 4000, 300);
    if (!el) return { ok: false, error: `设置面板里找不到「${what}」选项` };
    const already = el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true'
      || /\b(selected|checked|active)\b/i.test(el.className || '');
    if (!already) await clickEl(el);
    await sleep(400);
    return { ok: true, already };
  }
  function sliderEl() {
    return qa('input[type="range"], [role="slider"]').filter(visible)[0] || null;
  }
  function readDurationSec() {
    const s = sliderEl();
    if (s) {
      const vt = clean(s.getAttribute('aria-valuetext') || '');
      const m = vt.match(/(\d+)\s*(?:秒|s\b|sec)/i);
      if (m) return Number(m[1]);
      const now = Number(s.getAttribute('aria-valuenow'));
      if (Number.isFinite(now) && now >= 3 && now <= 15) return now;
      if (s.type === 'range') {
        const v = Number(s.value), min = Number(s.min) || 0, max = Number(s.max) || 0;
        if (min >= 1 && max <= 20 && v >= min && v <= max) return v; // 滑杆本身就是秒数
      }
    }
    const txt = clean(panelRoot().innerText || document.body?.innerText || '');
    const m = txt.match(/(?:duration|时长|長さ)\D{0,12}(\d+)\s*(?:秒|s\b|sec)/i) || capsuleText().match(/(\d+)\s*(?:秒|s\b)/i);
    return m ? Number(m[1]) : null;
  }
  async function setDuration(sec) {
    if (readDurationSec() === sec) return { ok: true, already: true };
    const s = sliderEl();
    if (!s) {
      // 没有滑杆时可能是一排秒数按钮
      const btn = findByText([new RegExp(`^${sec}\\s*(秒|s|sec)?$`, 'i')]);
      if (btn) { await clickEl(btn); await sleep(400); if (readDurationSec() === sec) return { ok: true }; }
      return { ok: false, error: `找不到时长滑杆，无法确认时长是 ${sec} 秒` };
    }
    const setVal = v => {
      if (s.type === 'range') {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        if (setter) setter.call(s, String(v)); else s.value = String(v);
      } else {
        s.setAttribute('aria-valuenow', String(v));
      }
      fire(s, 'input'); fire(s, 'change');
    };
    // 方式一：直接设值（滑杆值可能是秒数，也可能是档位序号，逐档试并读回）
    const min = Number(s.min ?? s.getAttribute('aria-valuemin')) || 0;
    const max = Number(s.max ?? s.getAttribute('aria-valuemax')) || 15;
    const step = Math.max(1, Number(s.step) || 1);
    const tries = [...new Set([sec, ...Array.from({ length: Math.floor((max - min) / step) + 1 }, (_, i) => min + i * step)])];
    for (const v of tries.slice(0, 24)) {
      if (v < min || v > max) continue;
      setVal(v);
      await sleep(300);
      if (readDurationSec() === sec) return { ok: true };
    }
    // 方式二：聚焦后键盘方向键逐格调
    try {
      s.focus();
      for (let i = 0; i < 20; i++) {
        const cur = readDurationSec();
        if (cur === sec) return { ok: true };
        const key = cur == null || cur < sec ? 'ArrowRight' : 'ArrowLeft';
        s.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true }));
        await sleep(250);
      }
      if (readDurationSec() === sec) return { ok: true };
    } catch (_) {}
    // 方式三：按比例点滑杆轨道
    try {
      const r = s.getBoundingClientRect();
      const ratio = max > min ? (sec - min) / (max - min) : 0.5;
      const init = { bubbles: true, cancelable: true, clientX: r.left + r.width * Math.max(0, Math.min(1, ratio)), clientY: r.top + r.height / 2, view: window };
      for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) s.dispatchEvent(new MouseEvent(t, init));
      await sleep(400);
      if (readDurationSec() === sec) return { ok: true };
    } catch (_) {}
    return { ok: false, error: `时长没调到 ${sec} 秒（页面显示 ${readDurationSec() ?? '未知'} 秒），已停止，避免用错时长生成` };
  }
  async function setOmniSettings({ aspect, durationSec, resolution }) {
    const steps = [];
    const cap = capsuleText();
    const aspectOk = cap.includes(aspect);
    const resOk = cap.toLowerCase().includes(String(resolution).toLowerCase());
    const durM = cap.match(/(\d+)\s*(?:秒|s\b)/i);
    const durOk = durM && Number(durM[1]) === durationSec;
    if (aspectOk && resOk && durOk) return { ok: true, steps: ['Omni 参数已是目标值：' + cap.slice(0, 60)] };
    const capsule = omniCapsule();
    if (capsule) { await clickEl(capsule); await sleep(700); steps.push('打开 Omni 设置面板'); }
    try {
      if (!aspectOk) {
        const r = await pickOption(aspect === '16:9' ? TEXT.landscape : TEXT.portrait, aspect);
        if (!r.ok) return { ok: false, steps, error: r.error };
        steps.push(`比例设为 ${aspect}`);
      }
      if (!resOk) {
        const r = await pickOption([new RegExp(`^${resolution}$`, 'i'), new RegExp(`\\b${resolution}\\b`, 'i')], resolution); // I13：词边界，不宽松包含
        if (!r.ok) return { ok: false, steps, error: r.error };
        steps.push(`分辨率设为 ${resolution}`);
      }
      const d = await setDuration(durationSec);
      if (!d.ok) return { ok: false, steps, error: d.error };
      steps.push(`时长设为 ${durationSec} 秒（已读回核对）`);
      return { ok: true, steps };
    } finally {
      escapeKey();
      await sleep(400);
      const c2 = omniCapsule();
      if (c2 && sliderEl()) { await clickEl(c2); await sleep(400); } // 面板还开着就点胶囊收起
    }
  }

  // 准备阶段：关弹窗 → 选画布方向 → 进 AI 面板 → 选模式 → 传图 → 写提示词 → 设 Omni 参数。
  async function prepare(o) {
    const steps = [];
    const mode = o.mode === 'animate' ? 'animate' : 'create';
    steps.push(...await dismissDialogs());
    if (pageKind() === 'login') return { ok: false, code: 'login', error: '这个账号在 Vids 是未登录状态', steps };
    // 新建文档先选画布方向（竖屏/横屏），再点 Create AI videos
    const dirBtn = findByText(o.aspect === '16:9' ? TEXT.landscape : TEXT.portrait);
    const createBtn0 = findByText(TEXT.createAiVideos);
    if (dirBtn && createBtn0) {
      await clickEl(dirBtn);
      steps.push(`画布方向：${o.aspect === '16:9' ? '横屏' : '竖屏'}`);
      await sleep(500);
    }
    if (!promptBox()) {
      const entry = findByText(TEXT.createAiVideos) || findByText(TEXT.aiVideo);
      if (entry) {
        await clickEl(entry);
        steps.push('进入 AI 视频面板：' + shortLabel(entry).slice(0, 30));
        await sleep(800);
      }
    }
    steps.push(...await dismissDialogs());
    // 选模式页签（Create / Animate）；已经在目标模式时页签可能没有或已选中
    const modeBtn = findByText(mode === 'animate' ? TEXT.modeAnimate : TEXT.modeCreate,
      { exclude: el => TEXT.createAiVideos.some(re => re.test(shortLabel(el))) });
    if (modeBtn && modeBtn.getAttribute('aria-selected') !== 'true') {
      await clickEl(modeBtn);
      steps.push(`模式：${mode === 'animate' ? '图生视频 Animate' : '文生视频 Create'}`);
      await sleep(700);
    }
    const box = await waitFor(promptBox, 30000, 500);
    if (!box) return { ok: false, error: '等了 30 秒还没看到 Vids 的提示词输入框（页面可能改版或账号没有 AI 功能）', steps };
    // 图生先传图（Animate 只用第一张），文生参考图最多 7 张
    const imgs = Array.isArray(o.images) ? o.images.filter(x => x && x.base64) : [];
    if (imgs.length) {
      const use = mode === 'animate' ? imgs.slice(0, 1) : imgs.slice(0, 7);
      const up = await uploadImages(use);
      steps.push(...(up.steps || []));
      if (!up.ok) return { ok: false, error: up.error, steps };
    } else if (mode === 'animate') {
      return { ok: false, error: '图生视频没有图片可传', steps };
    }
    const p = await setPrompt(o.prompt || '');
    if (!p.ok) return { ok: false, error: p.error, steps };
    steps.push('提示词已写入');
    const omni = await setOmniSettings({ aspect: o.aspect || '9:16', durationSec: o.durationSec || 8, resolution: o.resolution || '720p' });
    steps.push(...(omni.steps || []));
    if (!omni.ok) return { ok: false, error: omni.error, steps };
    const gen = generateButton();
    if (!gen) return { ok: false, error: '找不到 Generate 生成按钮', steps };
    if (disabled(gen)) return { ok: false, error: 'Generate 按钮是灰的（提示词或图片可能没被页面接受）', steps };
    return { ok: true, steps, mode };
  }

  function generateButton() {
    return findByText(TEXT.generate);
  }
  // 只点一次。点之前再确认按钮可用；返回后由后台轮询 status，绝不在这里重试。
  async function clickGenerate() {
    const gen = generateButton();
    if (!gen) return { ok: false, error: '找不到 Generate 生成按钮' };
    if (disabled(gen)) return { ok: false, error: 'Generate 按钮是灰的，没有点' };
    // 不等待：点下立刻返回，Python 侧随即打印 VIDS_CLICKED 记账（只点这一次）
    await clickEl(gen, 0);
    return { ok: true, clicked: true };
  }

  // I13：状态文本只取弹窗/状态区域（alert/status/dialog/toast/banner/aria-live），不扫正文，
  // 避免用户提示词或场景文字里带 quota/blocked/generating 字样被误判为状态。
  function alertText() {
    return qa('[role="alert"], [role="status"], [role="dialog"], [role="alertdialog"], [aria-live="polite"], [aria-live="assertive"], [class*="toast" i], [class*="snackbar" i], [class*="banner" i]').filter(visible)
      .map(el => clean(el.innerText || el.textContent)).filter(Boolean).join(' | ').slice(0, 600);
  }
  function genStatus() {
    const kind = pageKind();
    if (kind === 'login') return { state: 'login', detail: '页面跳到了 Google 登录' };
    const alerts = alertText();
    const gen = generateButton();
    if (TEXT.quota.test(alerts)) return { state: 'quota', detail: redactText(alerts, 160) };
    // 正文兜底仅限强额度短语 + 多信号确认（Generate 变灰或消失），单靠正文出现 quota 字样不判
    if (!gen || disabled(gen)) {
      const body = clean(document.body?.innerText || '');
      if (/limit reached|monthly limit|out of (credits|generations)|额度已用完|本月.*已用完|已达.*上限/i.test(body)) {
        return { state: 'quota', detail: '页面提示额度已用完（正文强信号+按钮状态确认）' };
      }
    }
    const insert = findByText(TEXT.insert, { enabledOnly: true });
    if (insert) return { state: 'ready', detail: '片段已生成，可以 Insert' };
    if (TEXT.blocked.test(alerts)) return { state: 'blocked', detail: redactText(alerts, 160) };
    if (TEXT.failed.test(alerts)) return { state: 'failed', detail: redactText(alerts, 160) };
    const prog = qa('[role="progressbar"]').filter(visible)[0];
    if (prog || TEXT.generating.test(alerts)) {
      return { state: 'generating', detail: redactText(alerts, 100) };
    }
    if (gen && disabled(gen)) return { state: 'generating', detail: 'Generate 按钮变灰，生成中' };
    return { state: 'unknown', detail: redactText(alerts, 100) };
  }

  async function clickInsert() {
    const btn = await waitFor(() => findByText(TEXT.insert, { enabledOnly: true }), 15000, 400);
    if (!btn) return { ok: false, error: '找不到 Insert 插入按钮（片段可能还没生成好）' };
    await clickEl(btn);
    // 插入后 Insert 按钮消失或场景里出现视频元素
    const done = await waitFor(() => !findByText(TEXT.insert, { enabledOnly: true }) || qa('video').filter(visible).length > 0, 15000, 500);
    if (!done) return { ok: false, error: '点了 Insert，但没确认片段已插入场景' };
    await sleep(1000);
    return { ok: true };
  }

  // 导出整文档 MP4：File 菜单 → Download → MP4（子菜单悬停展开）；不行再试 Share/Export。
  async function exportMp4() {
    const steps = [];
    const tryMenuPath = async (topPatterns, topName) => {
      const top = findByText(topPatterns);
      if (!top) return { ok: false, error: `找不到「${topName}」菜单` };
      await clickEl(top);
      steps.push(`打开 ${topName} 菜单`);
      await sleep(700);
      let dl = await waitFor(() => findByText(TEXT.download, { root: panelRoot() }) || findByText(TEXT.download), 5000, 300);
      if (!dl) { escapeKey(); return { ok: false, error: `${topName} 菜单里没有 Download/下载`, menu: buttonTexts(40) }; }
      // 子菜单靠悬停展开：先悬停，再找 MP4；找不到再点 Download 本身
      mouseSeq(dl, ['pointerover', 'mouseover', 'mouseenter']);
      await sleep(800);
      let mp4 = findByText(TEXT.mp4, { root: panelRoot() }) || findByText(TEXT.mp4);
      if (!mp4) {
        await clickEl(dl);
        steps.push('点 Download 展开子菜单');
        mp4 = await waitFor(() => findByText(TEXT.mp4, { root: panelRoot() }) || findByText(TEXT.mp4), 5000, 300);
      }
      if (!mp4) { escapeKey(); return { ok: false, error: 'Download 子菜单里没有 MP4 选项', menu: buttonTexts(40) }; }
      await clickEl(mp4);
      steps.push('已点 MP4 导出：' + shortLabel(mp4).slice(0, 40));
      return { ok: true, steps };
    };
    const r1 = await tryMenuPath(TEXT.fileMenu, 'File/文件');
    if (r1.ok) return r1;
    const r2 = await tryMenuPath(TEXT.shareExport, 'Share/Export');
    if (r2.ok) return r2;
    return { ok: false, steps, error: `导出菜单没走通（${r1.error}；${r2.error}）`, menu: r2.menu || r1.menu || buttonTexts(40) };
  }

  window.__bamVidsLib = {
    version: LIB_VERSION,
    probe, diagnose, prepare, clickGenerate, genStatus, clickInsert, exportMp4,
    dismissDialogs, buttonTexts
  };
})();
'''


# ---------------------------------------------------------------------------
# 执行流程
# ---------------------------------------------------------------------------

def _lib_call(page: Page, expr: str, arg=None):
    """调用页面助手。先确保 lib 已装（add_init_script 已装时为 no-op）。"""
    page.evaluate(VIDS_PAGE_LIB_JS)
    if arg is None:
        return page.evaluate(expr)
    return page.evaluate(expr, arg)


def _validate_mp4(path: Path) -> tuple[bool, str]:
    try:
        size = path.stat().st_size
    except OSError:
        return False, "成片文件不存在"
    if size <= MIN_MP4_BYTES:
        return False, f"成片只有 {size} 字节（≤100KB），不像真视频"
    try:
        with path.open("rb") as f:
            head = f.read(16)
    except OSError as e:
        return False, f"成片读不了：{e}"
    if len(head) < 8 or head[4:8] != b"ftyp":
        return False, "成片不是 MP4（缺 ftyp 文件头）"
    return True, ""


def _image_payload(paths: list[Path]) -> list[dict]:
    out = []
    for p in paths:
        mime = mimetypes.guess_type(p.name)[0] or "image/png"
        out.append(
            {
                "name": p.name,
                "type": mime,
                "base64": base64.b64encode(p.read_bytes()).decode("ascii"),
            }
        )
    return out


def _sniff_download(ctx: BrowserContext, candidates: list[str], output_path: Path) -> bool:
    """response 嗅探兜底：带分身 cookies 直下候选 MP4 URL，校验通过才落盘。"""
    for url in reversed(candidates):  # 最新出现的优先
        try:
            resp = ctx.request.get(url, timeout=120_000)
            if not resp.ok:
                continue
            body = resp.body()
        except Exception:
            continue
        if len(body) <= MIN_MP4_BYTES or body[4:8] != b"ftyp":
            continue
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_bytes(body)
        return True
    return False


def _export_mp4(page: Page, ctx: BrowserContext, output_path: Path, sniffed: list[str]) -> None:
    """点导出菜单并捕获下载。下载事件监听先行（防菜单点击瞬间就触发而错过），
    未捕获时用 expect_download 分段等待（云端渲染可能要几分钟），
    最后 response 嗅探 URL 直下兜底。全部失败抛 VIDS_UNCERTAIN（已生成勿重跑）。"""
    downloads: list = []
    page.on("download", lambda d: downloads.append(d))

    stage("导出 MP4：打开导出菜单", 92)
    res = _lib_call(page, "() => window.__bamVidsLib.exportMp4()")
    for s in (res or {}).get("steps") or []:
        stage(str(s))
    if not res or not res.get("ok"):
        menu = " / ".join(str(b) for b in ((res or {}).get("menu") or [])[:20])
        raise fail(
            "VIDS_UNCERTAIN",
            f"片段已生成并插入，但导出菜单没走通：{(res or {}).get('error') or '未知'}"
            + (f"；菜单按钮：{menu}" if menu else ""),
            page,
        )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    deadline = time.time() + EXPORT_TIMEOUT_SEC
    got = None
    while time.time() < deadline:
        if downloads:
            got = downloads[0]
            break
        # 分段 expect_download：每段最多等 10 秒，段间复查事件监听与嗅探候选，
        # 避免下载已被监听捕获时还在这里干等满超时。
        try:
            with page.expect_download(timeout=10_000) as dl_info:
                page.wait_for_timeout(500)
            got = dl_info.value
            break
        except Exception:
            continue  # 本段没等到下载，继续下一段

    if got is not None:
        try:
            got.save_as(str(output_path))
        except Exception as e:
            raise fail("VIDS_UNCERTAIN", f"导出下载已触发但保存失败：{e}", page) from e
        ok, why = _validate_mp4(output_path)
        if ok:
            return
        stage(f"下载文件校验不过（{why}），改用嗅探地址直下兜底")
    else:
        stage("导出后没等到浏览器下载，改用嗅探地址直下兜底")

    if _sniff_download(ctx, sniffed, output_path):
        return
    raise fail(
        "VIDS_UNCERTAIN",
        "片段已生成并插入，但导出 MP4 没拿到成片文件（下载未触发且嗅探无可用地址），请勿自动重跑以免重复扣额度",
        page,
    )


def run_vids_task(
    *,
    prompt: str,
    output_path: Path,
    image_paths: list[Path],
    aspect: str = "9:16",
    resolution: str = "720p",
    duration_sec: int = 8,
    browser_type: str = "chrome",
    browser_exe: str | None = None,
    profile_dir: str | None = None,
    user_data_dir: str | None = None,
    cdp_port: int = 0,
    project_name: str = "",
) -> dict:
    global _CLICKED
    t0 = time.perf_counter()
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(encoding="utf-8", line_buffering=True)
        except Exception:
            pass

    prompt = str(prompt or "").strip()
    if not prompt:
        raise VidsError("VIDS_FAILED", "提示词为空，没有提交")
    imgs = [p for p in image_paths if p]
    for p in imgs:
        if not p.exists():
            raise VidsError("VIDS_FAILED", f"找不到参考图：{p.name}，没有提交")
    # 有图走 Animate 图生（只用第 1 张，3-10 秒）；无图走 Create 文生（3-15 秒，
    # 页面助手在文生模式下最多带 7 张参考图，本执行器无图时不带图）。
    mode = "animate" if imgs else "create"
    use_imgs = imgs[:1] if mode == "animate" else imgs[:7]
    lo, hi = (3, 10) if mode == "animate" else (3, 15)
    dur = max(lo, min(hi, int(duration_sec or 8)))
    if dur != int(duration_sec or 8):
        stage(f"时长 {duration_sec} 秒超出 Vids {'图生' if mode == 'animate' else '文生'}范围，已钳制为 {dur} 秒")
    aspect = aspect if aspect in ("9:16", "16:9") else "9:16"
    resolution = resolution if resolution in ("720p", "1080p") else "720p"
    output_path.parent.mkdir(parents=True, exist_ok=True)

    bt = str(browser_type or "chrome").strip().lower()
    port = int(cdp_port or 0) or compute_profile_cdp_port(bt, profile_dir or "Default")
    stage(f"连接浏览器分身 [{profile_dir or 'Default'}]（{bt}，端口 {port}）", 8)
    cdp_url = ensure_vids_chrome_cdp(
        port=port,
        user_data_dir=user_data_dir,
        profile_dir=profile_dir,
        browser_type=bt,
        browser_exe=browser_exe,
    )

    sniffed: list[str] = []
    with sync_playwright() as pw:
        try:
            browser = pw.chromium.connect_over_cdp(cdp_url)
        except Exception as e:
            raise VidsError("VIDS_CDP_BUSY", f"连不上浏览器分身的调试端口 ({port})：{e}") from e
        ctx = browser.contexts[0] if browser.contexts else browser.new_context()
        ctx.add_init_script(STEALTH_INIT_SCRIPT)
        # 页面助手随每次导航自动装入（prepare 中途跳页也不丢）；登录页上只装不动作
        ctx.add_init_script(VIDS_PAGE_LIB_JS)
        page = ctx.new_page()
        page.set_default_timeout(120_000)

        def _on_response(resp) -> None:
            try:
                u = resp.url or ""
                ct = str(resp.headers.get("content-type", "")).lower()
                if resp.status not in (200, 206):
                    return
                if "video/mp4" in ct or (
                    (".mp4" in u.split("?")[0])
                    and re.search(r"googlevideo\.com|googleusercontent\.com|docs\.google\.com", u)
                ):
                    if u not in sniffed:
                        sniffed.append(u)
            except Exception:
                pass

        page.on("response", _on_response)
        try:
            stage("打开 Google Vids 新建文档", 12)
            page.goto(VIDS_CREATE_URL, wait_until="domcontentloaded", timeout=60_000)
            page.wait_for_timeout(2500)
            if "accounts.google.com" in page.url or "ServiceLogin" in page.url:
                raise fail(
                    "VIDS_LOGIN_REQUIRED",
                    "这个 Google 账号在 Vids 是未登录状态，请先在工作台账号池检测/自动登录后再跑",
                    page,
                )

            stage(f"准备生成：{'图生 Animate' if mode == 'animate' else '文生 Create'} · {aspect} · {resolution} · {dur} 秒", 18)
            prep = _lib_call(
                page,
                "(o) => window.__bamVidsLib.prepare(o)",
                {
                    "mode": mode,
                    "prompt": prompt,
                    "aspect": aspect,
                    "resolution": resolution,
                    "durationSec": dur,
                    "images": _image_payload(use_imgs),
                },
            )
            for s in (prep or {}).get("steps") or []:
                stage(str(s))
            if not prep or not prep.get("ok"):
                if (prep or {}).get("code") == "login":
                    raise fail("VIDS_LOGIN_REQUIRED", prep.get("error") or "账号未登录", page)
                raise fail("VIDS_FAILED", (prep or {}).get("error") or "准备阶段失败，没有点生成", page)

            stage("参数已读回核对，点击 Generate（只点一次）", 30)
            try:
                clicked = _lib_call(page, "() => window.__bamVidsLib.clickGenerate()")
            except Exception as e:
                # evaluate 中途断开时无法确认点没点上：按已扣额度/结果不明处理，绝不重点
                _CLICKED = True
                print("VIDS_CLICKED", flush=True)
                report_status(submitted=True, clicked=True, pct=35)
                raise fail("VIDS_UNCERTAIN", f"点击 Generate 时页面连接中断，是否已提交不明：{e}", page) from e
            if not clicked or not clicked.get("ok"):
                raise fail("VIDS_FAILED", (clicked or {}).get("error") or "Generate 没点上", page)
            _CLICKED = True
            print("VIDS_CLICKED", flush=True)
            report_status(submitted=True, clicked=True, pct=35)

            stage("已提交，等待 Vids 生成（最长 15 分钟）", 35)
            gen_deadline = time.time() + GEN_TIMEOUT_SEC
            last_stage_at = 0.0
            while True:
                if time.time() > gen_deadline:
                    raise fail(
                        "VIDS_UNCERTAIN",
                        "等了 15 分钟还没确认片段生成完成（额度可能已扣），请勿自动重跑",
                        page,
                    )
                try:
                    st = _lib_call(page, "() => window.__bamVidsLib.genStatus()") or {}
                except Exception:
                    st = {"state": "unknown", "detail": "页面状态读取中断，继续等"}
                state = str(st.get("state") or "unknown")
                detail = str(st.get("detail") or "")
                if state == "ready":
                    stage("片段已生成", 85)
                    break
                if state == "login":
                    raise fail("VIDS_LOGIN_REQUIRED", detail or "生成途中跳到了 Google 登录页", page)
                if state == "quota":
                    raise fail("VIDS_QUOTA", detail or "Vids 本月生成额度已用完", page)
                if state == "blocked":
                    raise fail("VIDS_BLOCKED", detail or "内容被 Vids 审核拦截", page)
                if state == "failed":
                    raise fail("VIDS_FAILED", detail or "Vids 生成失败", page)
                now = time.time()
                if now - last_stage_at >= 30:
                    last_stage_at = now
                    waited = int(GEN_TIMEOUT_SEC - (gen_deadline - now))
                    pct = min(84, 35 + int(49 * waited / GEN_TIMEOUT_SEC))
                    stage(f"生成中…已等 {waited} 秒" + (f"（{detail}）" if detail else ""), pct)
                page.wait_for_timeout(5000)

            stage("把片段 Insert 插入场景", 88)
            ins = None
            for attempt in range(2):
                try:
                    ins = _lib_call(page, "() => window.__bamVidsLib.clickInsert()")
                except Exception as e:
                    ins = {"ok": False, "error": str(e)}
                if ins and ins.get("ok"):
                    break
                if attempt == 0:
                    page.wait_for_timeout(5000)
            if not ins or not ins.get("ok"):
                raise fail(
                    "VIDS_UNCERTAIN",
                    f"片段已生成，但 Insert 没确认成功：{(ins or {}).get('error') or '未知'}，请勿自动重跑",
                    page,
                )

            _export_mp4(page, ctx, output_path, sniffed)
            ok, why = _validate_mp4(output_path)
            if not ok:
                raise fail("VIDS_UNCERTAIN", f"导出的文件校验不过（{why}），请勿自动重跑", page)

            elapsed = round(time.perf_counter() - t0, 2)
            stage(f"完成，成片已保存（{output_path.stat().st_size // 1024} KB，用时 {elapsed} 秒）", 100)
            return {
                "ok": True,
                "output": str(output_path),
                "mode": mode,
                "durationSec": dur,
                "aspect": aspect,
                "resolution": resolution,
                "clicked": True,
                "bytes": output_path.stat().st_size,
                "elapsed_sec": elapsed,
                "projectName": project_name,
            }
        finally:
            try:
                page.close()
            except Exception:
                pass


def main() -> int:
    global _STATUS_FILE
    parser = argparse.ArgumentParser(description="Google Vids 视频自动化生成引擎（工作台调度专用）")
    parser.add_argument("--prompt", type=str, default="", help="生成提示词")
    parser.add_argument("--output", type=str, default="", help="输出文件路径 (.mp4)")
    parser.add_argument("--images", type=str, nargs="*", default=[], help="参考图路径列表（有图走图生，只用第 1 张）")
    parser.add_argument("--aspect", type=str, choices=["9:16", "16:9"], default="9:16", help="画面比例")
    parser.add_argument("--resolution", type=str, choices=["720p", "1080p"], default="720p", help="分辨率")
    parser.add_argument("--duration", type=int, default=8, help="视频时长(秒)，图生钳制 3-10、文生 3-15")
    parser.add_argument("--browser", type=str, default="chrome", choices=["chrome", "edge", "brave"], help="目标浏览器类型")
    parser.add_argument("--browser-exe", type=str, default="", help="目标浏览器可执行文件路径（可选）")
    parser.add_argument("--profile-dir", type=str, default="", help="浏览器分身目录名 (如 Default, sandbox_1)")
    parser.add_argument("--user-data-dir", type=str, default="", help="浏览器 User Data 根目录")
    parser.add_argument("--port", type=int, default=0, help="CDP 调试端口（0=按分身自动分配，与 Flow 同端口）")
    parser.add_argument("--project-name", type=str, default="", help="工作台项目名称（可选）")
    parser.add_argument("--status-file", type=str, default="", help="状态文件路径（供工作台重启后接着等结果）")
    args = parser.parse_args()

    require_workbench_execution("Google Vids 视频生成")
    if args.status_file:
        _STATUS_FILE = Path(args.status_file)
        report_status(done=False, pct=5, submitted=False, clicked=False)
        runner_status.start(_STATUS_FILE)

    try:
        set_ai_engine_active("vids", True)
    except Exception:
        pass
    try:
        res = run_vids_task(
            prompt=args.prompt,
            output_path=Path(args.output or "vids_output.mp4"),
            image_paths=[Path(p) for p in args.images if p],
            aspect=args.aspect,
            resolution=args.resolution,
            duration_sec=args.duration,
            browser_type=args.browser,
            browser_exe=args.browser_exe or None,
            profile_dir=args.profile_dir or None,
            user_data_dir=args.user_data_dir or None,
            cdp_port=args.port,
            project_name=args.project_name,
        )
        report_status(done=True, ok=True, pct=100, result=res)
        print("VIDS_RESULT_JSON:" + json.dumps(res, ensure_ascii=False), flush=True)
        return 0
    except VidsError as e:
        report_status(done=True, ok=False, clicked=_CLICKED, result={"error": str(e), "code": e.code})
        print(str(e), file=sys.stderr, flush=True)
        return 2
    except Exception as e:  # 未预期异常：点过生成按结果不明，没点按失败
        code = "VIDS_UNCERTAIN" if _CLICKED else "VIDS_FAILED"
        msg = f"{code}: {e}"
        report_status(done=True, ok=False, clicked=_CLICKED, result={"error": msg, "code": code})
        print(msg, file=sys.stderr, flush=True)
        return 2
    finally:
        try:
            set_ai_engine_active("vids", False)
        except Exception:
            pass


if __name__ == "__main__":
    raise SystemExit(main())
