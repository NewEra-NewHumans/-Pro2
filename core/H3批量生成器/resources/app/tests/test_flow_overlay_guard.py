"""无头回归测试：Google Flow Angular CDK 毛玻璃遮罩 (blurred-backdrop) 自动清障与点击拦截重试"""

import sys
from pathlib import Path

CORE_DIR = Path(__file__).resolve().parents[4]
if str(CORE_DIR) not in sys.path:
    sys.path.insert(0, str(CORE_DIR))

import flow_runner as fr


class _FakeLoc:
    def __init__(self, page, sel: str):
        self.page = page
        self.sel = sel

    @property
    def first(self):
        return self

    def count(self):
        if "cdk-overlay-backdrop" in self.sel:
            return 1 if self.page.has_backdrop else 0
        if "Crop and save" in self.sel and self.page.has_rights:
            return 1
        return 0

    def is_visible(self):
        return self.count() > 0

    def click(self, timeout=5000):
        if "Crop and save" in self.sel and self.page.has_rights:
            self.page.has_rights = False
            self.page.has_backdrop = False
            return
        if self.page.has_backdrop:
            raise RuntimeError(
                "<div class='cdk-overlay-backdrop blurred-backdrop cdk-overlay-backdrop-showing'></div> "
                "subtree intercepts pointer events - retrying click action - waiting 500ms"
            )
        self.page.clicked = True


class _FakeKB:
    def __init__(self, page):
        self.page = page

    def press(self, key: str):
        if key == "Escape" and self.page.esc_closes:
            self.page.has_backdrop = False


class _FakeMouse:
    def __init__(self, page):
        self.page = page

    def click(self, x: float, y: float):
        if x == 12 and y == 12:
            self.page.has_backdrop = False


class _FakePage:
    def __init__(self, has_backdrop=True, has_rights=False, esc_closes=False):
        self.has_backdrop = has_backdrop
        self.has_rights = has_rights
        self.esc_closes = esc_closes
        self.clicked = False
        self.keyboard = _FakeKB(self)
        self.mouse = _FakeMouse(self)

    def locator(self, sel: str):
        return _FakeLoc(self, sel)

    def wait_for_timeout(self, ms: int):
        pass


def main():
    # 1. 协议/裁剪弹窗清除
    p1 = _FakePage(has_backdrop=True, has_rights=True)
    assert fr.dismiss_flow_blocking_overlay(p1) is True
    assert p1.has_backdrop is False

    # 2. Escape 清除毛玻璃遮罩
    p2 = _FakePage(has_backdrop=True, esc_closes=True)
    assert fr.dismiss_flow_blocking_overlay(p2) is True
    assert p2.has_backdrop is False

    # 3. 顽固遮罩通过边缘点击清除，且 _safe_click_flow_locator 自动清障并重试成功
    p3 = _FakePage(has_backdrop=True, esc_closes=False)
    fr._safe_click_flow_locator(p3, _FakeLoc(p3, "button[aria-label='add']"))
    assert p3.has_backdrop is False and p3.clicked is True

    print("PASS test_flow_overlay_guard.py (rights/crop modal, Escape, backdrop edge click, pointer-intercept retry)")


if __name__ == "__main__":
    main()
