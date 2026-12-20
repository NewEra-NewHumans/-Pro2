# -*- coding: utf-8 -*-
"""
将《金锡纸包着的铁块（1102假金条）》的定稿剧本（含微切片电影感镜头设计）和分镜图
生成 7 列满宽（994pt）HTML 表格，并自动上传（粘贴）到 Google Docs《动画》文档顶部。
"""
import base64
import io
import os
import sys
import time
from pathlib import Path
from PIL import Image

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from core.workflow_runner import ensure_chrome_cdp_running

DOC_URL = ""


def img_to_b64_cell(img_path: Path, target_w: int = 180) -> str:
    with Image.open(img_path) as im:
        im = im.convert("RGB")
        w, h = im.size
        new_h = int(h * (target_w / w))
        im = im.resize((target_w, new_h), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, format="JPEG", quality=82)
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return (
        f'<td style="width:142pt;border:1px solid #000;padding:3pt;vertical-align:top;">'
        f'<img width="{target_w}" src="data:image/jpeg;base64,{b64}"></td>'
    )


def empty_img_cell() -> str:
    return '<td style="width:142pt;border:1px solid #000;padding:3pt;">&nbsp;</td>'


def text_cell(colspan: int, inner_html: str) -> str:
    w_pt = colspan * 142
    return (
        f'<td colspan="{colspan}" style="width:{w_pt}pt;border:1px solid #000;'
        f'padding:6pt;font-size:10pt;vertical-align:top;line-height:1.45;">'
        f'{inner_html}</td>'
    )


def build_gold_foil_iron_html() -> str:
    folder = Path(r"D:\动画\11月份\1102\1102假金条")
    row1_imgs = [
        "001.png", "002.png", "003.png", "004.png",
        "005 (1).png", "005 (2).png", "006.png",
    ]
    row2_imgs = [
        "007.png", "008.png", "009.png", "009 (2).png",
        "010.png", "011.png", "012.png",
    ]
    row3_imgs = [
        "012 (2).png", "013.png", "014.png", "015.png",
        "016.png", "017.png", "018 (1).png",
    ]
    row4_imgs = [
        "018 (2).png", "019.png", "020.png",
    ]

    r1_img_tr = "<tr>" + "".join(img_to_b64_cell(folder / f) for f in row1_imgs) + "</tr>"
    r1_txt_tr = (
        "<tr>"
        + text_cell(
            3,
            "<b>第一场（上）｜捧花走上走廊停步 & 门缝窥视妻子开保险柜密谋私奔（豪宅二楼 · 傍晚 · 18秒）</b><br>"
            "<b>【前3秒黄金钩子】</b>0–1.5s 40岁富商 Marco（浅蓝长袖衬衫、深色西裤、银表）左手捧红玫瑰花束、右手托深红丝绒戒指盒面带温柔笑意走上水晶灯走廊，主卧门虚掩传出女人狂喜笑声，他右手悬在门把上方 3厘米处猛然顿住；1.5–3s 透过门缝主观窥视，34岁妻子 Elena（粉色半袖连衣裙胸前带白色大蝴蝶结、珍珠发夹与珍珠项链）正半蹲在敞开的深灰保险柜前，一手拿手机贴耳、一手狂喜抚摸成堆金条与千元比索现金。<br>"
            "<b>段 1-1（8秒｜用图 001、002｜微切片：REF_CAM_001 声音先入与动作顺接｜REF_COMP_001 竖屏门框前景遮挡窥视）</b>：<b>镜1</b>（50mm中近景跟拍急停，0–3.5s）Marco 捧红玫瑰与红丝绒盒迈步走向主卧门，闻声顿步凝神。✂ <b>镜2</b>（35mm门缝过肩窥视中景缓推，3.5–8s）左前景深棕门框遮挡 1/4，主卧内左侧 Elena 半蹲在右侧敞开的深灰保险柜前抚金条狂喜通话：<br>"
            "<b>Elena</b>：亲爱的，保险柜打开了！全是黄金和现金——明天一早我们就远走高飞！<br>"
            "<i>\"Babe, bukas na ang safe! Puro ginto at cash—bukas na bukas, tatakas na tayo!\"</i><br>"
            "<b>段 1-2（10秒｜用图 002、003｜微切片：REF_ACT_B01_001 瞳孔地震→咬肌鼓起→攥盒青筋凸起→无声后退）</b>：<b>镜1</b>（50mm近景微俯，0–4s）Elena 拍着成捆现金轻蔑翻白眼冷笑：<br>"
            "<b>Elena</b>：那个傻男人什么都不知道！等他明天一出门，这些全归我们！<br>"
            "<i>\"Walang alam ang tangang 'yon! Pag-alis niya bukas, simot lahat 'to!\"</i><br>"
            "✂ <b>镜2</b>（85mm大特写转近景，4–10s）右前景门框阴影中，Marco 双眼猛睁、眼白迅速充血，咬肌剧烈绷紧；镜头扫过他右手死死攥紧深红丝绒戒指盒、手背青筋暴起指节发白；他死咬下唇咽下血气，悄无声息后退半步，闭眼再睁开时化作一片冰冷决绝。",
        )
        + text_cell(
            4,
            "<b>第一场（中）｜深夜书房金锡纸包深灰铸铁块 & 保险柜掉包藏入木地板暗格（夜至次日晨 · 12秒）</b><br>"
            "<b>段 1-3（12秒｜用图 004、005 (1)、005 (2)、006｜无台词｜微切片：REF_CAM_001 高频动作顺接蒙太奇｜REF_COMP_001 前景道具纵深构图）</b>：<br>"
            "<b>镜1（制假特写）</b>（50mm微俯近景横移，0–4s）深夜书房单盏暖黄台灯高反差侧光下（<code>004.png</code>），左前景堆着粗糙深灰色生铁块，Marco 双手利落地用亮金色锡纸将一块深灰铸铁块严丝合缝包裹按压，拇指用力抚平棱角，使其在灯光下泛出逼真金条光泽。<br>"
            "✂ <b>镜2（保险柜掉包）</b>（35mm侧面中近景，4–8.5s）次日清晨主卧内（<code>005 (1).png</code>、<code>005 (2).png</code>），Marco 半蹲在画面左侧，左手迅速从右侧深灰保险柜抽出沉甸甸的真金条与真钞塞进黑色旅行袋，右手将金锡纸包的假金条与道具纸钞整齐码回保险柜原位并合上柜门。<br>"
            "✂ <b>镜3（地板暗格封存真金）</b>（35mm高角度俯拍下摇，8.5–12s）书房隐蔽角落（<code>006.png</code>），Marco 半蹲在左侧将装满真金条的黑色旅行袋稳稳放进右侧木地板暗格内，伸手将厚木地板盖板严丝合缝盖好。",
        )
        + "</tr>"
    )

    r2_img_tr = "<tr>" + "".join(img_to_b64_cell(folder / f) for f in row2_imgs) + "</tr>"
    r2_txt_tr = (
        "<tr>"
        + text_cell(
            4,
            "<b>第一场（下）｜客厅提公文包假笑送别 & 别墅铁门外与软饭男狂喜私奔（日 · 11秒）</b><br>"
            "<b>段 1-4（11秒｜用图 007、008、009、009 (2)｜微切片：REF_CAM_001 动作顺接切镜）</b>：<b>镜1</b>（50mm双人中近景，0–5.5s）一楼明亮客厅内（<code>007.png</code>），右侧穿粉裙白蝴蝶结的 Elena 冲左侧提深棕公文包的 Marco 露出甜美假笑催促：<br>"
            "<b>Elena</b>：亲爱的，你今天还不去公司吗？<br>"
            "<i>\"Hon, 'di ka pa ba papasok sa opisina?\"</i><br>"
            "<b>Marco</b>（平静克制颔首）：马上就走。你多保重。<br>"
            "<i>\"Aalis na ako. Mag-iingat ka.\"</i><br>"
            "✂ <b>镜2</b>（35mm远景，5.5–7.5s）黑色轿车驶出别墅雕花铁门（<code>008.png</code>）。✂ <b>镜3</b>（50mm中景跟拍，7.5–11s）别墅铁门外（<code>009.png</code>、<code>009 (2).png</code>），Elena 左手拉着装满假金条的黑色大行李箱从左侧飞奔而出，扑进右侧站在黑轿车旁的情人 Victor（油亮背头、墨绿西装套装、敞领红黄大花衬衫、粗金链）怀里狂喜拥抱。",
        )
        + text_cell(
            3,
            "<b>第二场（上）｜海景套房开箱炫富 & 软饭男双手撕开金锡纸露出灰铁块（海景酒店 · 日 · 20秒）</b><br>"
            "<b>段 2-1（9秒｜用图 010｜微切片：REF_CAM_001 动作顺接切镜）</b>：<b>镜1</b>（35mm双人中景推轨，0–5.5s）阳光海景套房客厅内（<code>010.png</code>），大理石茶几上黑色行李箱敞开堆满“金条”与钞票，坐左侧米白沙发的 Elena 张开双臂仰头欢呼：<br>"
            "<b>Elena</b>：亲爱的你看！我们这辈子都发大财了！<br>"
            "<i>\"Babe, tingnan mo! Mayaman na tayo habambuhay!\"</i><br>"
            "站在右侧的 Victor 双手捧起一根金条凑到嘴边贪婪亲吻。✂ <b>镜2</b>（50mm近景快推，5.5–9s）Victor 门牙轻磕金条边角竟发出脆薄锡纸声，得意笑容瞬间僵死，拇指指甲猛抠金条表皮裂缝。<br>"
            "<b>段 2-2（11秒｜用图 011、012｜微切片：REF_SPEED_001 撕锡纸快推冲击｜REF_ACT_B04_001 俯身指鼻暴怒发难）</b>：<b>镜1【爆点】</b>（50mm大特写急推，0–4s）Victor（<code>011.png</code>）咬牙双手猛力一撕——亮金色锡纸被大片扯开，露出里面粗糙暗沉的深灰色生铁块！✂ <b>镜2</b>（35mm微仰压迫双人中近景，4–11s）Victor（<code>012.png</code>）俯身右手食指戳向左侧沙发上抱剥皮铁块发抖的 Elena 鼻尖暴怒咆哮：<br>"
            "<b>Victor</b>：这些全都是假的？！全是金锡纸包的破铁块和假钞！<br>"
            "<i>\"Peke lahat 'to?! Bakal lang na binalot sa palara at pekeng pera!\"</i>",
        )
        + "</tr>"
    )

    r3_img_tr = "<tr>" + "".join(img_to_b64_cell(folder / f) for f in row3_imgs) + "</tr>"
    r3_txt_tr = (
        "<tr>"
        + text_cell(
            3,
            "<b>第二场（下）｜软饭男掀翻行李箱铁块砸地绝情抛弃 & 酒店石阶绝望痛哭（12秒）</b><br>"
            "<b>段 2-3（12秒｜用图 012 (2)、013、014｜微切片：REF_ACT_B04_001 掀箱决裂｜REF_COMP_001 高角度大俯拍孤立构图）</b>：<b>镜1【爆点】</b>（35mm手持中景，0–6.5s）套房内（<code>013.png</code>），右侧 Victor 双手猛地将茶几上的黑色行李箱底朝天掀翻，几十块深灰色生铁块、碎金锡纸与假钞哗啦砸落满地！左侧 Elena 哭喊去拉他衣袖被一把狠甩开：<br>"
            "<b>Victor</b>：你这个没用的废物！守着你的破铁块过日子吧！<br>"
            "<i>\"Wala kang kwenta! Diyan ka na sa mga bakal mo!\"</i><br>"
            "✂ <b>镜2</b>（24mm高角度大俯拍拉远，6.5–12s）酒店大门外石阶上（<code>014.png</code>），右上方车道上 Victor 的黑轿车绝尘而去；左下方石阶上，穿粉裙白蝴蝶结的 Elena 跌坐在敞开的行李箱与满地深灰铁块烂锡纸旁，双手捂脸失声痛哭。",
        )
        + text_cell(
            2,
            "<b>第三场｜家庭祭坛圣母像与原木十字架前侧身 30 度含泪祷告 & 晨光读《HOLY BIBLE》拍定工厂蓝图（夜至晨 · 20秒）</b><br>"
            "<b>段 3-1（10秒｜用图 015｜微切片：REF_ACT_B01_001 隐忍单滴泪滑落｜REF_COMP_001 左前景烛光圣母像纵深）</b>：<b>镜1</b>（50mm中景缓推至中近景，0–10s）卧室祈祷角暖黄烛光中（<code>015.png</code>），左侧木柜铺白蕾丝布供奉蓝白长袍<b>圣母玛利亚雕像</b>、白百合与蜡烛，上方墙面挂一枚<b>浅蜜米色小巧素雅原木十字架</b>；右侧 Marco <b>身体向左侧转 30度呈四分之三侧身（严守信仰红线，绝不正对镜头）</b>双膝跪地合十闭目，一滴热泪顺脸颊滑落：<br>"
            "<b>Marco</b>：主啊，我的心好痛……但我把我的明天完全交托在祢手里。<br>"
            "<i>\"Panginoon, ang sakit po... pero sa Iyo ko po ipinagkakatiwala ang bukas ko.\"</i><br>"
            "<b>段 3-2（10秒｜用图 016｜微切片：REF_CAM_001 视线引导下摇）</b>：<b>镜1</b>（50mm中近景下摇微推，0–10s）清晨丁达尔金色阳光从左窗洒入（<code>016.png</code>），Marco 坐扶手椅左手捧<b>唯一一本</b>黑皮金边《HOLY BIBLE》，右手拭去右眼角残泪，合上圣经后右手坚定按在前景玻璃桌上的真金条与蓝色封面《FOOD PROCESSING PLANT BUSINESS PLAN》食品加工厂蓝图上：<br>"
            "<b>Marco</b>：箴言说要专心仰赖主。我要用这些真金去帮助穷苦的乡亲。<br>"
            "<i>\"Sabi sa Kawikaan, magtiwala sa Diyos. Gagamitin ko ang gintong 'to para sa mahihirap.\"</i>",
        )
        + text_cell(
            2,
            "<b>第四场（上）｜现代化食品厂车间给老女工发补助 & 大门口招工牌前重逢（半年后 · 日 · 18秒）</b><br>"
            "<b>段 4-1（9秒｜用图 017｜微切片：REF_CAM_001 双手交接顺接）</b>：<b>镜1</b>（50mm双人中近景推轨，0–9s）明亮不锈钢食品加工厂车间内（<code>017.png</code>），右侧换上深藏青定制西装与白衬衫的 Marco 微笑将印有 <code>ADDITIONAL ASSISTANCE</code> 的白信封递给左侧 65岁女工 Lola Rosa（浅蓝工帽与浅蓝工服）：<br>"
            "<b>Marco</b>：罗莎阿婆，这是给您买药的额外补助。<br>"
            "<i>\"Lola Rosa, dagdag-tulong po ito para sa gamot ninyo.\"</i><br>"
            "<b>Lola Rosa</b>（含泪接过）：太感谢您了，马可先生！愿天主降福于您！<br>"
            "<i>\"Maraming salamat, Sir Marco! Pagpalain ka ng Diyos!\"</i><br>"
            "<b>段 4-2（9秒｜用图 018 (1)｜微切片：REF_SPEED_001 重逢快推）</b>：<b>镜1</b>（35mm中景转50mm近景快推，0–9s）工厂大门口左侧 <code>NOW HIRING</code> 招工牌旁（<code>018 (1).png</code>），穿褪色起皱旧暗粉连衣裙（无蝴蝶结无首饰）、提破旧深棕皮包的 Elena 抬头认出从右侧黑色总裁轿车旁走出的西装老板竟是前夫 Marco，吓得脸色煞白：<br>"
            "<b>Elena</b>：马、马可？！你……你竟然是这家工厂的老板？！<br>"
            "<i>\"M-Marco?! Ikaw... ikaw ang may-ari ng pabrikang 'to?!\"</i>",
        )
        + "</tr>"
    )

    r4_img_tr = (
        "<tr>"
        + "".join(img_to_b64_cell(folder / f) for f in row4_imgs)
        + "".join(empty_img_cell() for _ in range(4))
        + "</tr>"
    )
    r4_txt_tr = (
        "<tr>"
        + text_cell(
            7,
            "<b>第四场（下）｜落魄前妻哭求当洗碗工、基督徒的终极宽恕 & 金色夕阳下侧身 30 度感恩仰望（日转黄昏 · 29秒 + 可选口播 8秒）</b><br>"
            "<b>段 4-3（10秒｜用图 018 (1)、018 (2)｜微切片：REF_ACT_B01_001 羞愧垂头落泪哀求）</b>：<b>镜1</b>（85mm近景微俯，0–6.5s）工厂大门口左侧，穿褪色旧粉裙的 Elena 羞愧低头泪如雨下，双手死死绞着破旧皮包提手哽咽哀求。✂ <b>镜2</b>（85mm近景，6.5–10s）右侧深藏青西装 Marco 平静悲悯地注视着她：<br>"
            "<b>Elena</b>：原谅我吧，马可……他抛弃了我。哪怕只让我当个洗碗工，求你发发慈悲……<br>"
            "<i>\"Patawarin mo ako, Marco... Iniwan niya ako. Kahit tagahugas lang, parang awa mo na...\"</i><br>"
            "<b>段 4-4（11秒｜用图 018 (2)、019｜微切片：REF_CAM_001 情感重音切镜｜REF_ACT_B01_001 捧表崩溃悔泣）</b>：<b>镜1</b>（50mm双人中近景缓推，0–6.5s）夕阳暖光中，右侧 Marco 温和而笃定地开口宽恕。✂ <b>镜2</b>（50mm近景，6.5–11s）左侧 Elena 双手颤抖着捧着白色的 <code>JOB APPLICATION</code> 录用登记表，无地自容地弯腰失声痛哭：<br>"
            "<b>Marco</b>：天主让我选择了祝福而不是报复。我原谅你了——明天来上班吧。<br>"
            "<i>\"Pinili ng Diyos na pagpalain ako kaysa maghiganti. Pinapatawad na kita—pumasok ka bukas.\"</i><br>"
            "<b>段 4-5（8秒｜用图 019｜微切片：REF_COMP_001 竖屏前后景深双人心理构图：左后景虚化捧表悔泣 vs 右前景侧身30度合十仰望）</b>：<b>镜1</b>（50mm中近景微仰极慢推轨，0–8s）漫天金色夕阳下（<code>019.png</code>），左后景虚化处 Elena 双手捧白色求职表低头忏悔落泪；右前景焦点内，穿深藏青西装的 Marco <b>身体向左侧转 30度呈四分之三侧身（不看镜头）</b>，双手合十仰望绚烂晚霞轻声感恩：<br>"
            "<b>Marco</b>：感谢主，赐予这全新的开始。<br>"
            "<i>\"Salamat po, Panginoon, sa bagong simula.\"</i><br>"
            "<b>【可选宣教尾镜】段 4-6（8秒｜用图 020）</b>：日间工厂门口（<code>020.png</code>），深藏青西装 Marco 面带温暖微笑面向镜头伸出右手诚恳劝勉：<i>\"Kahit gaano kasakit ang pagtataksil, huwag kang gaganti—ang Diyos ang bahala sa'yo.\"</i>（无论背叛有多痛，都不要去报复——把一切交给天主，祂必亲自眷顾你。）<br>"
            "<b>【全剧完 · 共 4 场 14 段正片（132 秒 / 2分12秒）+ 1 段可选尾镜（8 秒）】</b>",
        )
        + "</tr>"
    )

    body = (
        '<h1 style="font-size:20pt;margin:8pt 0;font-weight:normal;">✅假金条（金锡纸包着的铁块）</h1>\n'
        '<table border="1" style="width:994pt;table-layout:fixed;border-collapse:collapse;">\n'
        + r1_img_tr + "\n" + r1_txt_tr + "\n"
        + r2_img_tr + "\n" + r2_txt_tr + "\n"
        + r3_img_tr + "\n" + r3_txt_tr + "\n"
        + r4_img_tr + "\n" + r4_txt_tr + "\n"
        + "</table>\n<p>&nbsp;</p>\n"
    )
    return body


def wrap_full_html(title: str, body_inner: str) -> str:
    return (
        '<!DOCTYPE html><html><head><meta charset="utf-8">'
        f"<title>{title}</title></head><body>\n"
        f"{body_inner}\n"
        "</body></html>"
    )


def paste_html_into_gdoc(page, html_fragment: str):
    page.evaluate(
        """(html) => {
            const dt = new DataTransfer();
            dt.setData('text/html', html);
            dt.setData('text/plain', ' ');
            const win = document.querySelector('iframe.docs-texteventtarget-iframe').contentWindow;
            const doc = win.document;
            const target = doc.querySelector('[contenteditable="true"]') || doc.body;
            target.focus();
            const evt = new ClipboardEvent('paste', {
                clipboardData: dt,
                bubbles: true,
                cancelable: true
            });
            target.dispatchEvent(evt);
        }""",
        html_fragment,
    )


def main():
    print("[1/3] 正在生成《金锡纸包着的铁块（1102假金条）》7 列满宽 HTML 文件...")
    drama_body = build_gold_foil_iron_html()

    out_dir = PROJECT_ROOT / "workspace_data" / "output" / "1102假金条"
    out_dir.mkdir(parents=True, exist_ok=True)

    html_path = out_dir / "剧本与图片_按场整理.html"
    html_path.write_text(wrap_full_html("金锡纸包着的铁块_剧本与图片", drama_body), encoding="utf-8")
    print(f"  -> 已保存本地预览备份: {html_path}")

    print("[2/3] 正在连接 Chrome CDP 并打开 Google Docs《动画》文档...")
    ensure_chrome_cdp_running()
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        browser = p.chromium.connect_over_cdp("http://127.0.0.1:9222")
        ctx = browser.contexts[0]

        page = None
        for pg in ctx.pages:
            if "" in pg.url:
                page = pg
                break
        if page is None:
            page = ctx.new_page()
            page.goto(DOC_URL, wait_until="domcontentloaded", timeout=60000)
        else:
            page.bring_to_front()

        page.set_viewport_size({"width": 1600, "height": 1000})
        page.wait_for_selector("iframe.docs-texteventtarget-iframe", timeout=30000)
        time.sleep(3)

        try:
            ctx.grant_permissions(["clipboard-read", "clipboard-write"], origin="https://docs.google.com")
        except Exception:
            pass

        # 点击页面中央纸张文字区域（避开左侧大纲栏）以确保进入文本光标模式
        page.mouse.click(800, 260)
        time.sleep(0.6)

        # 跳到文档最开头（第1行 "动画" 标题），下移1行到既有剧目上方，新建空行并恢复普通文本
        page.keyboard.press("Control+Home")
        time.sleep(0.4)
        page.keyboard.press("ArrowDown")
        time.sleep(0.2)
        page.keyboard.press("Home")
        time.sleep(0.2)
        page.keyboard.press("Enter")
        time.sleep(0.2)
        page.keyboard.press("ArrowUp")
        time.sleep(0.3)
        # 重置段落样式为普通文本 (Ctrl+Alt+0)，居左对齐 (Ctrl+Shift+L)
        page.keyboard.press("Control+Alt+0")
        time.sleep(0.3)
        page.keyboard.press("Control+Shift+L")
        time.sleep(0.4)

        print("[3/3] 正在粘贴《✅假金条（金锡纸包着的铁块）》到《动画》文档...")
        wrote_clip = page.evaluate(
            """async (html) => {
                try {
                    const blobHtml = new Blob([html], {type: 'text/html'});
                    const blobText = new Blob([' '], {type: 'text/plain'});
                    await navigator.clipboard.write([
                        new ClipboardItem({'text/html': blobHtml, 'text/plain': blobText})
                    ]);
                    return true;
                } catch (e) {
                    return false;
                }
            }""",
            drama_body,
        )
        if wrote_clip:
            page.keyboard.press("Control+v")
        else:
            paste_html_into_gdoc(page, drama_body)

        # 等待图片上传与云端保存完成
        for i in range(12):
            time.sleep(2)
            print(f"  ...等待 Google Docs 渲染与保存 ({(i+1)*2}s)")

        # 滚回顶部截图验证
        page.keyboard.press("Control+Home")
        time.sleep(2)
        shot_top = out_dir / "动画文档_上传完成.png"
        page.screenshot(path=str(shot_top))
        print(f"  -> 顶部截图已保存: {shot_top}")


if __name__ == "__main__":
    main()
