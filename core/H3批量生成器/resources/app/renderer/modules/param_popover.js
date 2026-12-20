/* 参数弹出框（Studio 精工 / 所有布局通用）
 * 点按钮 → 在按钮上方弹出：标题 + 刻度滑块 + 数字框。
 * 用法：ParamPop.open(anchorBtn, { key, title, min, max, step, floor, ceil, ticks, unit, decimals, value, onInput(v) })
 *  - min/max：滑块轨道范围；floor/ceil：允许的最小/最大值（数字框可超出滑块范围时用）
 */
(function () {
  "use strict";
  let pop = null;
  let cur = null; // { anchor, cfg }

  function fmt(cfg, v) {
    const d = cfg.decimals || 0;
    return d ? String(Math.round(v * Math.pow(10, d)) / Math.pow(10, d)) : String(Math.round(v));
  }
  function clamp(cfg, v) {
    const lo = cfg.floor !== undefined ? cfg.floor : cfg.min;
    const hi = cfg.ceil !== undefined ? cfg.ceil : cfg.max;
    v = Math.min(hi, Math.max(lo, v));
    const st = cfg.step || 1;
    return Math.round(v / st) * st;
  }
  function pct(cfg, v) {
    return Math.max(0, Math.min(100, ((Math.min(Math.max(v, cfg.min), cfg.max) - cfg.min) / (cfg.max - cfg.min)) * 100));
  }

  function build() {
    pop = document.createElement("div");
    pop.className = "pp-pop";
    pop.setAttribute("role", "dialog");
    pop.innerHTML =
      '<div class="pp-title"></div>' +
      '<div class="pp-row">' +
      '<div class="pp-track-wrap">' +
      '<input type="range" class="pp-range" />' +
      '<div class="pp-ticks"></div>' +
      '<div class="pp-labels"></div>' +
      "</div>" +
      '<label class="pp-num-box"><input type="number" class="pp-num" /><span class="pp-unit"></span></label>' +
      "</div>";
    document.body.appendChild(pop);
    const range = pop.querySelector(".pp-range");
    const num = pop.querySelector(".pp-num");
    range.addEventListener("input", () => commit(Number(range.value), "range"));
    num.addEventListener("change", () => commit(Number(num.value), "num"));
    num.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { commit(Number(num.value), "num"); close(); }
    });
    document.addEventListener("pointerdown", (e) => {
      if (!cur) return;
      if (pop.contains(e.target) || cur.anchor.contains(e.target)) return;
      close();
    }, true);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && cur) close(); });
    window.addEventListener("resize", () => cur && close());
    document.addEventListener("scroll", (e) => { if (cur && !pop.contains(e.target)) place(); }, true);
  }

  function paint(v) {
    const cfg = cur.cfg;
    const range = pop.querySelector(".pp-range");
    const num = pop.querySelector(".pp-num");
    range.value = Math.min(Math.max(v, cfg.min), cfg.max);
    range.style.setProperty("--pp-fill", pct(cfg, v) + "%");
    if (document.activeElement !== num) num.value = fmt(cfg, v);
  }

  function commit(raw, from) {
    if (!cur) return;
    const cfg = cur.cfg;
    let v = isFinite(raw) ? raw : cfg.value;
    v = clamp(cfg, v);
    cfg.value = v;
    paint(v);
    if (from === "num") pop.querySelector(".pp-num").value = fmt(cfg, v);
    try { cfg.onInput && cfg.onInput(v); } catch (e) { console.error(e); }
  }

  function place() {
    if (!cur) return;
    const r = cur.anchor.getBoundingClientRect();
    const pw = pop.offsetWidth, ph = pop.offsetHeight;
    let left = r.left + r.width / 2 - pw / 2;
    left = Math.max(10, Math.min(window.innerWidth - pw - 10, left));
    let top = r.top - ph - 8;
    let below = false;
    if (top < 8) { top = r.bottom + 8; below = true; }
    pop.style.left = Math.round(left) + "px";
    pop.style.top = Math.round(top) + "px";
    pop.classList.toggle("is-below", below);
    pop.style.setProperty("--pp-origin", Math.round(r.left + r.width / 2 - left) + "px");
  }

  function open(anchor, cfg) {
    if (!pop) build();
    const ar = anchor.getBoundingClientRect();
    if (!ar.width && !ar.height) return; // 按钮不可见时不弹
    if (cur && cur.anchor === anchor) { close(); return; }
    if (cur) close(true);
    cur = { anchor, cfg };
    pop.querySelector(".pp-title").textContent = cfg.title || "";
    pop.querySelector(".pp-unit").textContent = cfg.unit || "";
    const range = pop.querySelector(".pp-range");
    range.min = cfg.min; range.max = cfg.max; range.step = cfg.step || 1;
    const num = pop.querySelector(".pp-num");
    num.min = cfg.floor !== undefined ? cfg.floor : cfg.min;
    num.max = cfg.ceil !== undefined ? cfg.ceil : cfg.max;
    num.step = cfg.step || 1;
    const ticks = cfg.ticks || [];
    pop.querySelector(".pp-ticks").innerHTML = ticks
      .slice(1, -1)
      .map((t) => `<i style="--p:${pct(cfg, t)}"></i>`)
      .join("");
    pop.querySelector(".pp-labels").innerHTML = ticks
      .map((t) => `<span style="--p:${pct(cfg, t)}">${cfg.tickDecimals ? Number(t).toFixed(cfg.tickDecimals) : t}</span>`)
      .join("");
    paint(cfg.value);
    anchor.classList.add("is-pp-open");
    anchor.setAttribute("aria-expanded", "true");
    pop.classList.remove("is-open");
    pop.style.display = "block";
    place();
    requestAnimationFrame(() => pop.classList.add("is-open"));
    setTimeout(() => { try { range.focus({ preventScroll: true }); } catch (_) { typeof __swallow === "function" && __swallow("param_popover.js:open", _); } }, 30);
  }

  function close(instant) {
    if (!cur) return;
    const a = cur.anchor;
    a.classList.remove("is-pp-open");
    a.setAttribute("aria-expanded", "false");
    // 数字框里还没回车的值也要生效
    const num = pop.querySelector(".pp-num");
    if (document.activeElement === num && num.value !== "" && Number(num.value) !== cur.cfg.value) commit(Number(num.value), "num");
    cur = null;
    pop.classList.remove("is-open");
    if (instant) { pop.style.display = "none"; return; }
    setTimeout(() => { if (!cur) pop.style.display = "none"; }, 160);
  }

  // 外部值变化时同步正在打开的弹出框
  function update(anchor, v) {
    if (cur && cur.anchor === anchor && document.activeElement !== pop.querySelector(".pp-range")) {
      cur.cfg.value = v;
      paint(v);
    }
  }

  window.ParamPop = { open, close, update, isOpen: (a) => !!(cur && (!a || cur.anchor === a)) };
})();
