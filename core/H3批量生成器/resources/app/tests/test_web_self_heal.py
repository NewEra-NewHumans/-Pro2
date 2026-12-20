# -*- coding: utf-8 -*-
"""单元测试：core/web_self_heal.py（弹窗清道夫防误点红线 + 三层自愈热缓存读写）"""
import sys
import tempfile
from pathlib import Path

CORE_DIR = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(CORE_DIR))

from web_self_heal import (
    clear_selector_override,
    get_cached_selector,
    is_forbidden_button_text,
    is_safe_dismiss_text,
    save_selector_override,
)


def main() -> None:
    # 1. 严守商业付费/破坏性按钮黑名单
    forbidden_samples = [
        "Upgrade to Ultra",
        "Subscribe Now",
        "Get Pro $19.99/mo",
        "立即开通会员",
        "立即充值 ¥99",
        "去支付",
        "Sign out",
        "退出登录",
        "Delete account",
    ]
    for txt in forbidden_samples:
        assert is_forbidden_button_text(txt), f"必须拦截高危按钮: {txt}"
        assert not is_safe_dismiss_text(txt), f"高危按钮绝不可进入安全关闭白名单: {txt}"

    # 2. 合法弹窗关闭/确认白名单
    safe_samples = ["Got it", "Agree", "I understand", "Skip", "我知道了", "同意", "稍后再说", "关闭", "×"]
    for txt in safe_samples:
        assert not is_forbidden_button_text(txt), f"安全按钮不应被误判为黑名单: {txt}"
        assert is_safe_dismiss_text(txt), f"安全按钮应命中白名单: {txt}"

    # 3. 常规生成按钮既不是黑名单，也不应被弹窗清道夫当成关闭按钮误点
    assert not is_forbidden_button_text("Generate")
    assert not is_safe_dismiss_text("Generate")

    # 4. selector_overrides.json 热缓存原子写入、读取与清理
    with tempfile.TemporaryDirectory() as td:
        ov_path = Path(td) / "selector_overrides.json"
        assert get_cached_selector("dreamina", "submit_generate", ov_path) == ""
        save_selector_override(
            "dreamina",
            "submit_generate",
            'button[aria-label="Generate"]',
            meta={"score": 70},
            path=ov_path,
        )
        assert get_cached_selector("dreamina", "submit_generate", ov_path) == 'button[aria-label="Generate"]'
        clear_selector_override("dreamina", "submit_generate", ov_path)
        assert get_cached_selector("dreamina", "submit_generate", ov_path) == ""

    print("PASS test_web_self_heal.py (billing blacklist, safe dismiss whitelist, atomic selector cache)")


if __name__ == "__main__":
    main()
