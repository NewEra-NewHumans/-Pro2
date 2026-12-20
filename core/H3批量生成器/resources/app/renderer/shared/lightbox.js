// ==================== 共享大图预览灯箱 (extracted from index.html) ====================
let LIGHTBOX_ZOOM = 1;

function openLightbox(url, caption, galleryIdx = -1) {
  let lb = document.getElementById("imgLightbox");
  if (!lb) {
    lb = document.createElement("div");
    lb.id = "imgLightbox";
    lb.className = "modal-backdrop";
    lb.onclick = (e) => {
      // 点击顶部工具条和右侧反馈栏以外的任何空白区域（或图片本身）立即退出大图模式
      if (!e.target.closest("#lbTopBar") && !e.target.closest("#lbFeedbackPanel")) {
        lb.style.display = "none";
      }
    };
    lb.addEventListener(
      "wheel",
      (e) => {
        if (lb.style.display === "none") return;
        e.preventDefault();
        const delta = e.deltaY < 0 ? 0.18 : -0.18;
        zoomLightbox(delta);
      },
      { passive: false }
    );
    window.addEventListener("keydown", (e) => {
      if (!lb || lb.style.display === "none") return;
      if (e.key === "Escape") lb.style.display = "none";
      else if (e.key === "ArrowLeft") stepLightbox(-1);
      else if (e.key === "ArrowRight") stepLightbox(1);
    });
    document.body.appendChild(lb);
  }
  if (galleryIdx >= 0 && LIGHTBOX_GALLERY[galleryIdx]) {
    LIGHTBOX_IDX = galleryIdx;
    url = LIGHTBOX_GALLERY[galleryIdx].url;
    caption = LIGHTBOX_GALLERY[galleryIdx].caption;
  } else {
    LIGHTBOX_IDX = -1;
  }
  LIGHTBOX_ZOOM = 1;
  const hasNav = LIGHTBOX_IDX >= 0 && LIGHTBOX_GALLERY.length > 1;
  const curItem = LIGHTBOX_IDX >= 0 ? LIGHTBOX_GALLERY[LIGHTBOX_IDX] : null;
  const showFb = Boolean(curItem && curItem.enableFeedback);
  const fbScope = (curItem && curItem.feedbackScope) || "draft";
  const savedFb = showFb && typeof window.wizGetImageFeedbackNote === "function"
    ? window.wizGetImageFeedbackNote(curItem.imageName, fbScope, curItem.imagePath || "")
    : "";
  const fbPanelTitle = fbScope === "final" ? "📝 定稿图片反馈" : "📝 初稿图片反馈";
  const fbFileHint = fbScope === "final"
    ? "保存后自动写入该剧 <code>定稿反馈.md</code>（与初稿图片反馈完全隔离），回到 AI 对话让 AI 读取定稿反馈即可自动修改。"
    : "保存后自动写入该剧 <code>02_图片与分镜/初稿图片反馈.md</code>（与定稿反馈完全隔离），回到 AI 对话让 AI 读取初稿图片反馈即可自动改图。";
  lb.innerHTML = `
    <div id="lbStageWrap" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;width:100vw;height:100vh;cursor:zoom-out;padding:14px 20px;box-sizing:border-box;">
      <div id="lbTopBar" style="display:flex;align-items:center;gap:10px;background:rgba(12,16,24,0.88);backdrop-filter:blur(16px);padding:8px 18px;border-radius:999px;border:1px solid rgba(255,255,255,0.18);box-shadow:0 12px 32px rgba(0,0,0,0.45);z-index:10;cursor:default;" onclick="event.stopPropagation()">
        ${hasNav ? `<button class="btn" style="padding:4px 12px;font-size:12.5px;" onclick="stepLightbox(-1)">◀ 上一镜</button>` : ""}
        <div style="color:#f4f7fc;font-size:13.5px;font-weight:600;max-width:56vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeAttr(caption || "")}</div>
        ${hasNav ? `<button class="btn" style="padding:4px 12px;font-size:12.5px;" onclick="stepLightbox(1)">下一镜 ▶</button>` : ""}
        <div style="width:1px;height:16px;background:rgba(255,255,255,0.18);margin:0 2px;"></div>
        <button class="btn" style="padding:3px 9px;font-size:12px;" onclick="zoomLightbox(-0.25)" title="缩小">－</button>
        <span id="lbZoomText" style="font-size:11.5px;color:#cbd5e1;font-family:'JetBrains Mono',monospace;min-width:42px;text-align:center;cursor:pointer;" onclick="zoomLightbox(0, true)" title="点击恢复 100%">100%</span>
        <button class="btn" style="padding:3px 9px;font-size:12px;" onclick="zoomLightbox(0.25)" title="放大">＋</button>
        <button class="btn" style="padding:4px 10px;font-size:12px;" onclick="document.getElementById('imgLightbox').style.display='none'" title="关闭 (Esc)">✕</button>
      </div>
      <div id="lbImgArea" style="flex:1;display:flex;align-items:center;justify-content:center;gap:20px;width:100%;min-height:0;overflow:visible;">
        <img id="lbMainImg" src="${url}" style="height:82vh;width:auto;max-width:${showFb ? "calc(92vw - 360px)" : "92vw"};max-height:82vh;object-fit:contain;border-radius:14px;border:1px solid rgba(255,255,255,0.16);box-shadow:0 24px 68px rgba(0,0,0,0.68);cursor:zoom-out;transition:transform 0.18s cubic-bezier(0.22,1,0.36,1);" />
        ${
          showFb
            ? `<div id="lbFeedbackPanel" onclick="event.stopPropagation()" style="width:330px;flex-shrink:0;background:rgba(15,23,42,0.92);backdrop-filter:blur(18px);border:1px solid rgba(255,255,255,0.16);border-radius:16px;padding:18px;display:flex;flex-direction:column;gap:12px;color:#f8fafc;box-shadow:0 20px 50px rgba(0,0,0,0.5);cursor:default;">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                  <strong style="font-size:14.5px;color:#fff;">${fbPanelTitle}</strong>
                  <span style="font-size:11px;padding:2px 8px;border-radius:999px;background:rgba(59,130,246,0.22);color:#93c5fd;">AI 可直读</span>
                </div>
                <div style="font-size:12px;color:#94a3b8;word-break:break-all;">当前图片：<strong style="color:#e2e8f0;">${escapeAttr(curItem.imageName || caption || "")}</strong></div>
                <textarea id="lbFeedbackInput" spellcheck="false" placeholder="输入这张图需要修改的地方（例如：人物衣服颜色不对，改成浅蓝；手里的十字架再明显一点）&#10;&#10;清空后点「存反馈」可撤销反馈。" style="width:100%;min-height:170px;resize:vertical;border-radius:10px;border:1px solid rgba(255,255,255,0.18);background:rgba(2,6,23,0.65);color:#f8fafc;padding:10px 12px;font-size:13px;line-height:1.6;outline:none;box-sizing:border-box;">${escapeAttr(savedFb)}</textarea>
                <div style="display:flex;gap:8px;">
                  <button type="button" class="btn btn-primary" style="flex:1;justify-content:center;padding:8px 12px;font-size:13px;font-weight:700;" onclick="wizSaveLightboxFeedback()">💾 存反馈</button>
                  <button type="button" class="btn" style="padding:8px 10px;font-size:12px;" onclick="wizCopyAiFeedbackPrompt('${fbScope}')" title="复制让 AI 读反馈的指令">📋 复制给AI</button>
                </div>
                <div style="font-size:11.5px;color:#94a3b8;line-height:1.5;">
                  ${fbFileHint}
                </div>
              </div>`
            : ""
        }
      </div>
    </div>
  `;
  lb.style.display = "flex";
}

function zoomLightbox(delta, reset = false) {
  LIGHTBOX_ZOOM = reset ? 1 : Math.min(3.0, Math.max(0.6, +(LIGHTBOX_ZOOM + delta).toFixed(2)));
  const img = document.getElementById("lbMainImg");
  const txt = document.getElementById("lbZoomText");
  if (img) img.style.transform = `scale(${LIGHTBOX_ZOOM})`;
  if (txt) txt.textContent = `${Math.round(LIGHTBOX_ZOOM * 100)}%`;
}

function stepLightbox(delta) {
  if (LIGHTBOX_IDX < 0 || !LIGHTBOX_GALLERY.length) return;
  const nextIdx = (LIGHTBOX_IDX + delta + LIGHTBOX_GALLERY.length) % LIGHTBOX_GALLERY.length;
  openLightbox("", "", nextIdx);
}

