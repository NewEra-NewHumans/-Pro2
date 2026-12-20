/* [26.11.08 -> 26.11.11.5] 多剧并行查看 + 48kHz 录音棚级物理建模立体声提示音引擎（零方波锯齿波、-1.8dBFS 真峰值防爆音归一化、音乐厅早期反射空间混响 + 支持本地自定义音频） */
(function () {
  const esc = (x) => String(x == null ? "" : x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const normPath = (p) => String(p || "").replace(/\\/g, "/").toLowerCase();

  // ---------------- 48kHz 立体声物理建模原声乐器音色预设（彻底剔除劣质方波/锯齿波与破音叠加） ----------------
  // instrument: crystal(水晶钢片琴) | droplet(山泉玉露) | marimba(紫檀木琴/马林巴) | harp(音乐厅竖琴) | bowl(冥想铜钵)
  //             chime(琉璃风铃) | woodtap(极简原木轻叩) | silver(纯银清铃) | padchord(丝绒电钢大九和弦) | piano(三角钢琴)
  //             temple(古铜深钟) | bubble(晶莹液滴) | aurora(极光泛音) | orchestra(交响竖琴凯旋曲)
  const INSTRUMENTS = {
    crystal:   { attack: 0.0035, partials: [[1, 1.0, 1.0], [2.001, 0.34, 0.62], [3.998, 0.14, 0.36], [6.27, 0.055, 0.16]], detuneCents: 3.2, mallet: 0.09 },
    droplet:   { attack: 0.0028, partials: [[1, 1.0, 1.0], [2.0, 0.16, 0.45]], detuneCents: 1.5, mallet: 0.04 },
    marimba:   { attack: 0.0026, partials: [[1, 1.0, 1.0], [3.99, 0.38, 0.32], [9.18, 0.11, 0.11]], detuneCents: 2.2, mallet: 0.16 },
    harp:      { attack: 0.0045, partials: [[1, 1.0, 1.0], [2.0, 0.46, 0.72], [3.001, 0.22, 0.50], [4.003, 0.09, 0.34], [5.006, 0.04, 0.22]], detuneCents: 4.0, mallet: 0.06 },
    bowl:      { attack: 0.0140, partials: [[1, 1.0, 1.0], [1.0024, 0.42, 0.96], [2.756, 0.28, 0.68], [5.18, 0.11, 0.40]], detuneCents: 4.8, mallet: 0.05 },
    chime:     { attack: 0.0025, partials: [[1, 1.0, 1.0], [2.76, 0.26, 0.52], [5.40, 0.09, 0.24]], detuneCents: 3.6, mallet: 0.07 },
    woodtap:   { attack: 0.0018, partials: [[1, 1.0, 1.0], [2.0, 0.28, 0.55], [3.14, 0.12, 0.22]], detuneCents: 1.8, mallet: 0.18 },
    silver:    { attack: 0.0024, partials: [[1, 1.0, 1.0], [2.002, 0.40, 0.68], [3.005, 0.18, 0.44], [4.01, 0.07, 0.24]], detuneCents: 3.0, mallet: 0.07 },
    padchord:  { attack: 0.0180, partials: [[1, 1.0, 1.0], [2.0, 0.32, 0.76], [3.0, 0.11, 0.52], [4.0, 0.045, 0.35]], detuneCents: 5.5, mallet: 0.02 },
    piano:     { attack: 0.0038, partials: [[1, 1.0, 1.0], [2.0007, 0.48, 0.78], [3.0024, 0.24, 0.58], [4.005, 0.12, 0.42], [5.01, 0.06, 0.28], [6.018, 0.03, 0.18]], detuneCents: 2.8, mallet: 0.08 },
    temple:    { attack: 0.0120, partials: [[1, 1.0, 1.0], [1.501, 0.44, 0.84], [2.003, 0.34, 0.72], [2.998, 0.18, 0.52], [4.24, 0.08, 0.32]], detuneCents: 4.5, mallet: 0.06 },
    aurora:    { attack: 0.0280, partials: [[1, 1.0, 1.0], [1.999, 0.42, 0.88], [2.998, 0.18, 0.72], [4.002, 0.08, 0.54]], detuneCents: 6.5, mallet: 0.01 },
    orchestra: { attack: 0.0065, partials: [[1, 1.0, 1.0], [2.0, 0.52, 0.80], [3.0, 0.26, 0.62], [4.002, 0.12, 0.44], [5.005, 0.05, 0.28]], detuneCents: 4.2, mallet: 0.05 },
  };
  const S = (f, t, d, inst = "crystal", g = 0.75, pan = 0, to = 0) => ({ f, t, d, inst, g, pan, to });
  const DONE_SOUNDS = [
    { id: "dingdong", name: "空灵水晶双音", reverb: 0.26, notes: [
      S(1318.51, 0.00, 0.62, "crystal", 0.85, -0.18), S(659.25, 0.00, 0.72, "padchord", 0.35, -0.10),
      S(1046.50, 0.19, 1.05, "crystal", 0.92,  0.18), S(523.25, 0.19, 1.15, "padchord", 0.42,  0.10),
    ] },
    { id: "drop", name: "清泉玉露", reverb: 0.24, notes: [
      S(540, 0.00, 0.19, "droplet", 0.90, -0.08, 1320),
      S(1320, 0.11, 0.48, "crystal", 0.34, 0.12),
    ] },
    { id: "xylo", name: "紫檀木琴三连", reverb: 0.20, notes: [
      S(587.33, 0.00, 0.32, "marimba", 0.82, -0.26),
      S(739.99, 0.10, 0.34, "marimba", 0.86,  0.00),
      S(880.00, 0.20, 0.58, "marimba", 0.95,  0.26),
    ] },
    { id: "harp", name: "音乐厅竖琴泛音", reverb: 0.32, notes: [
      S(523.25, 0.00, 0.95, "harp", 0.72, -0.35),
      S(659.25, 0.07, 0.95, "harp", 0.76, -0.18),
      S(783.99, 0.14, 0.98, "harp", 0.80,  0.00),
      S(987.77, 0.21, 1.02, "harp", 0.84,  0.18),
      S(1174.66, 0.28, 1.28, "harp", 0.90, 0.35),
    ] },
    { id: "bell", name: "冥想颂钵清磬", reverb: 0.35, notes: [
      S(523.25, 0.00, 1.85, "bowl", 0.88, -0.12),
      S(783.99, 0.01, 1.65, "bowl", 0.42,  0.16),
    ] },
    { id: "chime", name: "微风琉璃风铃", reverb: 0.32, notes: [
      S(1174.66, 0.00, 0.78, "chime", 0.72, -0.38),
      S(1318.51, 0.09, 0.80, "chime", 0.76,  0.28),
      S(1567.98, 0.19, 0.85, "chime", 0.78, -0.16),
      S(1760.00, 0.30, 1.08, "chime", 0.82,  0.34),
    ] },
    { id: "beep", name: "极简原木轻叩", reverb: 0.16, notes: [
      S(783.99, 0.00, 0.16, "woodtap", 0.82, -0.14),
      S(1046.50, 0.12, 0.28, "woodtap", 0.92, 0.14),
    ] },
    { id: "coin", name: "纯银清铃拾取", reverb: 0.24, notes: [
      S(987.77, 0.00, 0.24, "silver", 0.82, -0.15),
      S(1318.51, 0.085, 0.78, "silver", 0.95, 0.15),
      S(659.25, 0.085, 0.65, "padchord", 0.32, 0.0),
    ] },
    { id: "chord", name: "丝绒大九和弦", reverb: 0.34, notes: [
      S(349.23, 0.00, 1.35, "padchord", 0.76, -0.22),
      S(440.00, 0.02, 1.32, "padchord", 0.70,  0.20),
      S(523.25, 0.04, 1.30, "padchord", 0.72, -0.12),
      S(659.25, 0.06, 1.28, "padchord", 0.68,  0.16),
      S(783.99, 0.10, 1.25, "crystal",  0.48,  0.00),
    ] },
    { id: "marimba", name: "暖木马林巴上行", reverb: 0.22, notes: [
      S(392.00, 0.00, 0.36, "marimba", 0.80, -0.30),
      S(493.88, 0.09, 0.38, "marimba", 0.84, -0.10),
      S(587.33, 0.18, 0.42, "marimba", 0.88,  0.10),
      S(783.99, 0.27, 0.68, "marimba", 0.94,  0.30),
    ] },
    { id: "piano", name: "施坦威三角钢琴", reverb: 0.28, notes: [
      S(261.63, 0.00, 1.45, "piano", 0.72, -0.25),
      S(392.00, 0.03, 1.40, "piano", 0.74, -0.06),
      S(659.25, 0.06, 1.36, "piano", 0.82,  0.14),
      S(987.77, 0.10, 1.32, "piano", 0.76,  0.28),
    ] },
    { id: "gong", name: "深邃古铜钟鸣", reverb: 0.38, notes: [
      S(196.00, 0.00, 2.15, "temple", 0.92,  0.00),
      S(293.66, 0.01, 1.85, "temple", 0.48, -0.22),
      S(392.00, 0.02, 1.60, "bowl",   0.36,  0.22),
    ] },
    { id: "bubble", name: "晶莹气泡轻跃", reverb: 0.20, notes: [
      S(420, 0.00, 0.14, "droplet", 0.85, -0.22, 980),
      S(580, 0.11, 0.16, "droplet", 0.92,  0.22, 1360),
    ] },
    { id: "scifi", name: "星际极光泛音", reverb: 0.38, notes: [
      S(440.00, 0.00, 1.25, "aurora",  0.74, -0.32),
      S(659.25, 0.06, 1.22, "aurora",  0.76,  0.30),
      S(987.77, 0.12, 1.18, "aurora",  0.72, -0.14),
      S(1318.51, 0.18, 1.15, "crystal", 0.46, 0.18),
    ] },
    { id: "fanfare", name: "交响竖琴凯旋曲", reverb: 0.34, notes: [
      S(523.25, 0.00, 0.36, "orchestra", 0.76, -0.28),
      S(659.25, 0.11, 0.38, "orchestra", 0.80, -0.08),
      S(783.99, 0.22, 0.42, "orchestra", 0.84,  0.12),
      S(1046.50, 0.35, 1.35, "orchestra", 0.95, 0.22),
      S(523.25, 0.35, 1.38, "piano",     0.64, -0.22),
      S(659.25, 0.37, 1.32, "harp",      0.56,  0.06),
    ] },
  ];
  window.H3_DONE_SOUNDS = DONE_SOUNDS;
  const SOUND_KEY = "h3_done_sound_v1";
  const CUSTOM_SOUND_KEY = "h3_done_sound_custom_v1";
  const DEF_CFG = { when: "both", seg: "dingdong", drama: "fanfare", volume: 70 };

  function loadCustomSoundMeta() {
    try {
      const raw = JSON.parse(localStorage.getItem(CUSTOM_SOUND_KEY) || "null");
      if (raw && typeof raw.dataUrl === "string" && raw.dataUrl.startsWith("data:audio")) {
        return { name: String(raw.name || "自定义音频").slice(0, 60), dataUrl: raw.dataUrl };
      }
    } catch (e) { typeof __swallow === "function" && __swallow("audio_and_multi_drama.js:loadCustomSoundMeta", e); }
    return null;
  }
  let CUSTOM_SOUND = loadCustomSoundMeta();

  function loadSoundCfg() {
    let c = {};
    try { c = JSON.parse(localStorage.getItem(SOUND_KEY) || "{}") || {}; } catch (e) { c = {}; }
    const ok = (id) => (id === "custom" && !!CUSTOM_SOUND) || DONE_SOUNDS.some((x) => x.id === id);
    return {
      when: ["both", "seg", "drama", "off"].includes(c.when) ? c.when : DEF_CFG.when,
      seg: ok(c.seg) ? c.seg : DEF_CFG.seg,
      drama: ok(c.drama) ? c.drama : DEF_CFG.drama,
      volume: isFinite(Number(c.volume)) ? Math.max(0, Math.min(100, Number(c.volume))) : DEF_CFG.volume,
    };
  }
  let SOUND_CFG = loadSoundCfg();
  window.getDoneSoundConfig = () => Object.assign({}, SOUND_CFG, { hasCustom: !!CUSTOM_SOUND, customName: CUSTOM_SOUND ? CUSTOM_SOUND.name : "" });

  // 48kHz 立体声离线物理建模合成器（带木槌柔化瞬态、泛音自然衰减、立体声微解谐、音乐厅早期反射混响与 -1.8dBFS 真峰值归一化）
  const PCM_CACHE = new Map();
  function synthesizeStudioStereoPcm(snd, sampleRate) {
    const sr = sampleRate || 48000;
    const cacheKey = `${snd.id}@${sr}`;
    if (PCM_CACHE.has(cacheKey)) return PCM_CACHE.get(cacheKey);

    let maxEnd = 0.6;
    for (const n of snd.notes) {
      if (n.t + n.d + 0.45 > maxEnd) maxEnd = n.t + n.d + 0.45;
    }
    const totalFrames = Math.ceil(maxEnd * sr);
    const left = new Float32Array(totalFrames);
    const right = new Float32Array(totalFrames);
    const twoPi = Math.PI * 2;

    for (const n of snd.notes) {
      const spec = INSTRUMENTS[n.inst] || INSTRUMENTS.crystal;
      const startFrame = Math.max(0, Math.floor(n.t * sr));
      const noteFrames = Math.min(totalFrames - startFrame, Math.floor((n.d + 0.08) * sr));
      if (noteFrames <= 8) continue;

      const attackFrames = Math.max(12, Math.floor(spec.attack * sr));
      const panAngle = ((Math.max(-1, Math.min(1, n.pan || 0)) + 1) * 0.25) * Math.PI;
      const gainL = Math.cos(panAngle) * n.g;
      const gainR = Math.sin(panAngle) * n.g;
      const detuneRatio = Math.pow(2, (spec.detuneCents || 2.5) / 2400);
      const hasGlide = n.to && n.to > 0 && n.to !== n.f;
      const glideLogRatio = hasGlide ? Math.log(n.to / n.f) : 0;

      for (let pIdx = 0; pIdx < spec.partials.length; pIdx++) {
        const [mult, pAmp, decayScale] = spec.partials[pIdx];
        const baseFreqL = n.f * mult / detuneRatio;
        const baseFreqR = n.f * mult * detuneRatio;
        if (baseFreqR >= sr * 0.46) continue;
        // 高次泛音衰减更快，模拟真实琴槌毛毡与木质/水晶阻尼
        const tau = Math.max(0.028, n.d * 0.34 * decayScale);
        const invTauSr = 1 / (tau * sr);
        let phaseL = (pIdx * 0.6180339887) % 1.0 * twoPi;
        let phaseR = phaseL + (pIdx % 2 === 0 ? 0.18 : -0.18);

        for (let i = 0; i < noteFrames; i++) {
          let env;
          if (i < attackFrames) {
            // 半余弦丝滑起音（0 咔哒声）
            env = 0.5 * (1 - Math.cos((Math.PI * i) / attackFrames));
          } else {
            env = Math.exp(-(i - attackFrames) * invTauSr);
          }
          // 尾端 18ms 余弦平滑归零防截断毛刺
          const rem = noteFrames - i;
          if (rem < 864) env *= 0.5 * (1 - Math.cos((Math.PI * rem) / 864));

          let curFL = baseFreqL;
          let curFR = baseFreqR;
          if (hasGlide) {
            const prog = Math.min(1, i / Math.max(1, n.d * sr));
            const shaped = 1 - Math.pow(1 - prog, 1.85);
            const gMul = Math.exp(glideLogRatio * shaped);
            curFL *= gMul;
            curFR *= gMul;
          }
          phaseL += (twoPi * curFL) / sr;
          phaseR += (twoPi * curFR) / sr;

          const amp = pAmp * env;
          const idx = startFrame + i;
          left[idx] += Math.sin(phaseL) * amp * gainL;
          right[idx] += Math.sin(phaseR) * amp * gainR;
        }
      }

      // 真实琴槌触弦柔和瞬态（带低通滤波包络，增加木质/水晶颗粒真实感，绝无高频毛刺）
      if (spec.mallet > 0) {
        const mFrames = Math.min(noteFrames, Math.floor(0.014 * sr));
        let lpState = 0;
        for (let i = 0; i < mFrames; i++) {
          const mEnv = Math.sin((Math.PI * i) / mFrames) * Math.exp(-i / (0.004 * sr)) * spec.mallet;
          // 确定性伪随机柔滑激发（避免每次试听不一致）
          const exc = Math.sin(i * 1.73205 + n.f * 0.01) * 0.5 + Math.sin(i * 2.64575) * 0.5;
          lpState += 0.22 * (exc - lpState);
          const idx = startFrame + i;
          left[idx] += lpState * mEnv * gainL;
          right[idx] += lpState * mEnv * gainR;
        }
      }
    }

    // 音乐厅立体声早期反射与柔和丝绒尾音混响（Schroeder/FDN 交叉多抽头空间感）
    const wet = typeof snd.reverb === "number" ? snd.reverb : 0.26;
    if (wet > 0.01) {
      const taps = [
        [Math.floor(0.023 * sr), 0.30, 1],
        [Math.floor(0.041 * sr), 0.24, -1],
        [Math.floor(0.067 * sr), 0.19, 1],
        [Math.floor(0.103 * sr), 0.14, -1],
        [Math.floor(0.157 * sr), 0.10, 1],
        [Math.floor(0.229 * sr), 0.065, -1],
      ];
      const revL = new Float32Array(totalFrames);
      const revR = new Float32Array(totalFrames);
      let dampL = 0;
      let dampR = 0;
      for (let i = 0; i < totalFrames; i++) {
        let accL = 0;
        let accR = 0;
        for (let t = 0; t < taps.length; t++) {
          const d = taps[t][0];
          if (i >= d) {
            const g = taps[t][1];
            if (t % 2 === 0) {
              accL += (right[i - d] + revR[i - d] * 0.28) * g;
              accR += (left[i - d] + revL[i - d] * 0.28) * g;
            } else {
              accL += (left[i - d] + revL[i - d] * 0.25) * g;
              accR += (right[i - d] + revR[i - d] * 0.25) * g;
            }
          }
        }
        // 温润高频空气吸收低通（消除金属冷硬感）
        dampL += 0.28 * (accL - dampL);
        dampR += 0.28 * (accR - dampR);
        revL[i] = dampL;
        revR[i] = dampR;
      }
      for (let i = 0; i < totalFrames; i++) {
        left[i] = left[i] * (1 - wet * 0.22) + revL[i] * wet;
        right[i] = right[i] * (1 - wet * 0.22) + revR[i] * wet;
      }
    }

    // 真峰值归一化至 -1.8 dBFS (peak = 0.81)，彻底根除任何多音叠加削波失真！
    let peak = 0;
    for (let i = 0; i < totalFrames; i++) {
      const al = Math.abs(left[i]);
      const ar = Math.abs(right[i]);
      if (al > peak) peak = al;
      if (ar > peak) peak = ar;
    }
    const targetPeak = 0.81;
    const normGain = peak > 1e-5 ? targetPeak / peak : 1;
    let finalPeak = 0;
    for (let i = 0; i < totalFrames; i++) {
      left[i] *= normGain;
      right[i] *= normGain;
      const m = Math.max(Math.abs(left[i]), Math.abs(right[i]));
      if (m > finalPeak) finalPeak = m;
    }

    const result = { left, right, frames: totalFrames, sampleRate: sr, peak: finalPeak };
    PCM_CACHE.set(cacheKey, result);
    return result;
  }

  // 供自动化无头测试直接核验 15 款音色的真实采样峰值与无失真特性
  window.__inspectStudioSoundPcm = function (id) {
    const snd = DONE_SOUNDS.find((x) => x.id === id) || DONE_SOUNDS[0];
    const pcm = synthesizeStudioStereoPcm(snd, 48000);
    return { id: snd.id, name: snd.name, sampleRate: pcm.sampleRate, frames: pcm.frames, durationSec: +(pcm.frames / pcm.sampleRate).toFixed(3), peak: +pcm.peak.toFixed(4) };
  };

  let audioCtx = null;
  let masterLimiter = null;
  const AUDIO_BUF_CACHE = new Map();
  let customHtmlAudio = null;

  function ctxNow() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      audioCtx = new AC();
      try {
        masterLimiter = audioCtx.createDynamicsCompressor();
        masterLimiter.threshold.value = -1.5;
        masterLimiter.knee.value = 6;
        masterLimiter.ratio.value = 12;
        masterLimiter.attack.value = 0.002;
        masterLimiter.release.value = 0.12;
        masterLimiter.connect(audioCtx.destination);
      } catch (e) {
        masterLimiter = null;
      }
    }
    if (audioCtx.state === "suspended") audioCtx.resume().catch((_swallowErr) => typeof __swallow === "function" && __swallow("audio_and_multi_drama.js:ctxNow", _swallowErr));
    return audioCtx;
  }

  function playDoneSound(id, volumePct) {
    const useCustom = id === "custom" && CUSTOM_SOUND && CUSTOM_SOUND.dataUrl;
    const snd = useCustom ? { id: "custom", name: CUSTOM_SOUND.name } : (DONE_SOUNDS.find((x) => x.id === id) || DONE_SOUNDS[0]);
    const vol = Math.max(0, Math.min(1, (volumePct === undefined ? SOUND_CFG.volume : volumePct) / 100));
    window.__lastPlayedSound = { id: snd.id, vol, at: Date.now() };
    if (vol <= 0) return snd.id;

    if (useCustom) {
      try {
        if (customHtmlAudio) { try { customHtmlAudio.pause(); } catch (_) { typeof __swallow === "function" && __swallow("audio_and_multi_drama.js:playDoneSound", _); } }
        customHtmlAudio = new Audio(CUSTOM_SOUND.dataUrl);
        customHtmlAudio.volume = vol;
        customHtmlAudio.play().catch((_swallowErr) => typeof __swallow === "function" && __swallow("audio_and_multi_drama.js:playDoneSound", _swallowErr));
      } catch (e) { typeof __swallow === "function" && __swallow("audio_and_multi_drama.js:playDoneSound", e); }
      return "custom";
    }

    const ac = ctxNow();
    if (!ac) return snd.id;
    const sr = ac.sampleRate || 48000;
    const bufKey = `${snd.id}@${sr}`;
    let audioBuf = AUDIO_BUF_CACHE.get(bufKey);
    if (!audioBuf) {
      const pcm = synthesizeStudioStereoPcm(snd, sr);
      audioBuf = ac.createBuffer(2, pcm.frames, sr);
      audioBuf.getChannelData(0).set(pcm.left);
      audioBuf.getChannelData(1).set(pcm.right);
      AUDIO_BUF_CACHE.set(bufKey, audioBuf);
    }
    const src = ac.createBufferSource();
    src.buffer = audioBuf;
    const gainNode = ac.createGain();
    gainNode.gain.value = vol;
    src.connect(gainNode);
    gainNode.connect(masterLimiter || ac.destination);
    src.start(ac.currentTime + 0.008);
    return snd.id;
  }
  window.playDoneSound = playDoneSound;

  function saveSoundCfg() {
    try { localStorage.setItem(SOUND_KEY, JSON.stringify(SOUND_CFG)); } catch (e) { typeof __swallow === "function" && __swallow("audio_and_multi_drama.js:saveSoundCfg", e); }
  }
  function renderSoundSettings() {
    const segSel = document.getElementById("sndSeg");
    const drSel = document.getElementById("sndDrama");
    const baseOpts = DONE_SOUNDS.map((x, i) => `<option value="${x.id}">${i + 1}. ${esc(x.name)}</option>`).join("");
    const customOpt = CUSTOM_SOUND ? `<option value="custom">🎵 自定义：${esc(CUSTOM_SOUND.name)}</option>` : "";
    const fullOpts = baseOpts + customOpt;
    const expectedCount = DONE_SOUNDS.length + (CUSTOM_SOUND ? 1 : 0);
    if (segSel && (segSel.options.length !== expectedCount || segSel.getAttribute("data-custom-name") !== (CUSTOM_SOUND ? CUSTOM_SOUND.name : ""))) {
      segSel.innerHTML = fullOpts;
      segSel.setAttribute("data-custom-name", CUSTOM_SOUND ? CUSTOM_SOUND.name : "");
    }
    if (drSel && (drSel.options.length !== expectedCount || drSel.getAttribute("data-custom-name") !== (CUSTOM_SOUND ? CUSTOM_SOUND.name : ""))) {
      drSel.innerHTML = fullOpts;
      drSel.setAttribute("data-custom-name", CUSTOM_SOUND ? CUSTOM_SOUND.name : "");
    }
    if (!CUSTOM_SOUND) {
      if (SOUND_CFG.seg === "custom") SOUND_CFG.seg = DEF_CFG.seg;
      if (SOUND_CFG.drama === "custom") SOUND_CFG.drama = DEF_CFG.drama;
    }
    const whenSel = document.getElementById("sndWhen");
    if (whenSel) whenSel.value = SOUND_CFG.when;
    if (segSel) segSel.value = SOUND_CFG.seg;
    if (drSel) drSel.value = SOUND_CFG.drama;
    const vol = document.getElementById("sndVolume");
    if (vol) vol.value = String(SOUND_CFG.volume);
    const volTxt = document.getElementById("sndVolumeTxt");
    if (volTxt) volTxt.textContent = `${SOUND_CFG.volume}%`;
    const off = SOUND_CFG.when === "off";
    if (segSel) segSel.disabled = off || SOUND_CFG.when === "drama";
    if (drSel) drSel.disabled = off || SOUND_CFG.when === "seg";

    const stTxt = document.getElementById("sndCustomStatusTxt");
    const clrBtn = document.getElementById("btnClearCustomSound");
    if (stTxt) {
      stTxt.textContent = CUSTOM_SOUND
        ? `当前已载入本地音频：「${CUSTOM_SOUND.name}」`
        : "已内置 15 款 48kHz 录音棚级原声器乐音色，也可导入你喜欢的本地音频";
      stTxt.style.color = CUSTOM_SOUND ? "var(--green)" : "var(--muted)";
    }
    if (clrBtn) clrBtn.style.display = CUSTOM_SOUND ? "inline-flex" : "none";

    const pal = document.getElementById("sndPalette");
    if (pal) {
      pal.innerHTML = DONE_SOUNDS.map((x, i) => {
        const tags = [x.id === SOUND_CFG.seg ? "每段" : "", x.id === SOUND_CFG.drama ? "整剧" : ""].filter(Boolean).join("·");
        const cls = (x.id === SOUND_CFG.seg ? " is-seg" : "") + (x.id === SOUND_CFG.drama ? " is-drama" : "");
        return `<button type="button" class="sound-chip${cls}" data-snd="${x.id}" title="点击试听无损立体声音色" onclick="previewDoneSound('${x.id}')">${i + 1}. ${esc(x.name)}${tags ? `<small>${tags}</small>` : ""}</button>`;
      }).join("");
    }
  }
  window.onSelectCustomDoneSoundFile = function (inputEl) {
    const file = inputEl && inputEl.files && inputEl.files[0];
    if (!file) return;
    if (file.size > 4.5 * 1024 * 1024) {
      if (typeof showToast === "function") showToast("音频文件请控制在 4.5MB 以内（推荐短促提示音）", "warn");
      inputEl.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = function () {
      const dataUrl = String(reader.result || "");
      if (!dataUrl.startsWith("data:audio")) {
        if (typeof showToast === "function") showToast("请选择有效的音频文件 (.mp3 / .wav / .m4a / .ogg)", "error");
        return;
      }
      CUSTOM_SOUND = { name: file.name, dataUrl };
      try { localStorage.setItem(CUSTOM_SOUND_KEY, JSON.stringify(CUSTOM_SOUND)); } catch (e) {
        if (typeof showToast === "function") showToast("本地缓存空间不足，请换用更小的音频文件", "error");
        CUSTOM_SOUND = loadCustomSoundMeta();
        return;
      }
      SOUND_CFG.seg = "custom";
      SOUND_CFG.drama = "custom";
      saveSoundCfg();
      renderSoundSettings();
      playDoneSound("custom", Math.max(SOUND_CFG.volume, 35));
      if (typeof showToast === "function") showToast(`已导入并启用自定义提示音：${file.name}`, "success");
    };
    reader.readAsDataURL(file);
    inputEl.value = "";
  };
  window.clearCustomDoneSound = function () {
    CUSTOM_SOUND = null;
    try { localStorage.removeItem(CUSTOM_SOUND_KEY); } catch (e) { typeof __swallow === "function" && __swallow("audio_and_multi_drama.js:clearCustomDoneSound", e); }
    if (SOUND_CFG.seg === "custom") SOUND_CFG.seg = DEF_CFG.seg;
    if (SOUND_CFG.drama === "custom") SOUND_CFG.drama = DEF_CFG.drama;
    saveSoundCfg();
    renderSoundSettings();
    if (typeof showToast === "function") showToast("已恢复内置录音棚级提示音", "info");
  };
  window.onDoneSoundSettingChange = function () {
    const whenSel = document.getElementById("sndWhen");
    const segSel = document.getElementById("sndSeg");
    const drSel = document.getElementById("sndDrama");
    const vol = document.getElementById("sndVolume");
    if (whenSel) SOUND_CFG.when = whenSel.value;
    if (segSel && segSel.value) SOUND_CFG.seg = segSel.value;
    if (drSel && drSel.value) SOUND_CFG.drama = drSel.value;
    if (vol) SOUND_CFG.volume = Math.max(0, Math.min(100, Number(vol.value) || 0));
    saveSoundCfg();
    renderSoundSettings();
  };
  window.previewDoneSound = function (which) {
    const id = which === "seg" ? SOUND_CFG.seg : which === "drama" ? SOUND_CFG.drama : which;
    playDoneSound(id, Math.max(SOUND_CFG.volume, 20));
  };

  // 收到主进程的完成事件（completions 带递增 seq）→ 按设置响铃；一批里有整剧完成就只响整剧那一声
  let lastDoneSeq = null;
  let lastRingAt = 0;
  function handleCompletions(st) {
    if (!st || typeof st.completionSeq !== "number") return;
    if (lastDoneSeq === null) { lastDoneSeq = st.completionSeq; return; } // 打开软件时不补响旧事件
    if (st.completionSeq <= lastDoneSeq) return;
    const fresh = (st.completions || []).filter((e) => e.seq > lastDoneSeq);
    lastDoneSeq = st.completionSeq;
    if (SOUND_CFG.when === "off" || !fresh.length) return;
    const hasDrama = fresh.some((e) => e.kind === "drama");
    const hasSeg = fresh.some((e) => e.kind === "seg");
    let id = "";
    if (hasDrama && (SOUND_CFG.when === "both" || SOUND_CFG.when === "drama")) id = SOUND_CFG.drama;
    else if (hasSeg && (SOUND_CFG.when === "both" || SOUND_CFG.when === "seg")) id = SOUND_CFG.seg;
    if (!id) return;
    if (!hasDrama && Date.now() - lastRingAt < 600) return; // 几段同时跑完只响一声
    lastRingAt = Date.now();
    playDoneSound(id);
  }

  // ---------------- 侧栏进度条 / 置灰 / 顶栏后台进度 ----------------
  const runTxt = (r) => {
    const bits = [`已完成 ${r.done}/${r.total} 段`];
    if (r.running) bits.push(`生成 ${r.running}`);
    if (r.queued) bits.push(`排队 ${r.queued}`);
    if (r.failed) bits.push(`失败 ${r.failed}`);
    return bits.join(" · ");
  };
  function applyMultiDrama(st) {
    if (!st) return;
    const runs = Array.isArray(st.runningProjects) ? st.runningProjects : [];
    const byPath = new Map(runs.map((r) => [normPath(r.promptFile), r]));
    document.querySelectorAll(".proj-run-meter[data-run-path]").forEach((el) => {
      const r = byPath.get(normPath(el.getAttribute("data-run-path")));
      // 正在看这部剧时不显示（段卡片里已有进度）；切到别的剧本时才在这部剧下面显示
      if (!r || r.isView) { el.style.display = "none"; return; }
      el.style.display = "";
      const fill = el.querySelector(".proj-run-fill");
      if (fill) fill.style.width = `${r.pct}%`;
      const txt = el.querySelector(".proj-run-txt");
      const pctTxt = `${r.pct}%`;
      if (txt && txt.textContent !== pctTxt) txt.textContent = pctTxt;
      el.title = `《${r.title}》${runTxt(r)}`;
    });

    const lock = st.runLock;
    // Studio 精工主题：按钮 / 状态只留关键词，剧名放到鼠标悬停提示里
    const brief = document.documentElement.getAttribute("data-ui-shell") === "studio";
    document.body.classList.toggle("ux-run-locked", Boolean(lock));
    const runBtn = document.getElementById("btnRunPrimary");
    if (runBtn && lock) {
      runBtn.disabled = true;
      runBtn.dataset.mode = "locked";
      runBtn.title = lock.message || "";
      const t = runBtn.querySelector("#btnRunPrimaryTxt");
      const lbl = brief ? "等后台跑完" : `《${lock.title}》跑完后可开跑`;
      if (t && t.textContent !== lbl) t.textContent = lbl;
    }
    const stopBtn = document.getElementById("btnStopQueue");
    if (stopBtn) {
      const lbl = stopBtn.querySelector("span");
      const want = lock && !brief ? `停止《${lock.title}》排队` : "停止排队";
      if (lock) stopBtn.style.display = "inline-flex";
      if (lbl && lbl.textContent !== want) lbl.textContent = want;
      stopBtn.title = lock
        ? `停止后台《${lock.title}》的排队：已在云端生成中的段会继续跑完，未开始的段不再提交`
        : "停止排队：已在云端生成中的段会继续跑完，未开始的段不再提交（锁定暂停不会自动重开）";
    }
    const stopNowBtn = document.getElementById("btnStopAllNow");
    if (stopNowBtn) {
      const lbl = stopNowBtn.querySelector("span");
      const want = lock && !brief ? `立即全停《${lock.title}》` : "立即全停";
      if (lock) stopNowBtn.style.display = "inline-flex";
      if (lbl && lbl.textContent !== want) lbl.textContent = want;
      stopNowBtn.title = lock
        ? `立即全停《${lock.title}》：立刻中断正在生成中的视频并清空队列`
        : "立即全停：立刻中断所有正在生成/上传/下载的视频，并清空排队队列";
    }
    const qTxt = document.getElementById("uxQueueTxt");
    if (qTxt && lock && !brief && !qTxt.innerHTML.includes("后台《")) qTxt.innerHTML += ` · 后台《${esc(lock.title)}》跑片中`;
    if (lock) {
      const qDot = document.getElementById("uxQueueDot");
      if (qDot) qDot.className = "ux-dot is-run";
    }

    // 顶栏小胶囊：看别的剧时也能瞟一眼后台那部剧跑到哪了，点一下切回去
    let pill = document.getElementById("uxBgRunPill");
    const title = document.getElementById("curProjTitle");
    if (!pill && title && title.parentNode) {
      pill = document.createElement("span");
      pill.id = "uxBgRunPill";
      pill.className = "ux-bg-run-pill";
      pill.onclick = () => { const f = pill.dataset.file; if (f && typeof loadProject === "function") loadProject(f); };
      title.insertAdjacentElement("afterend", pill);
    }
    if (pill) {
      const bg = runs.find((r) => !r.isView);
      if (bg) {
        pill.style.display = "inline-flex";
        pill.dataset.file = bg.promptFile;
        const html = brief
          ? `<span class="ux-bg-dot"></span><span>后台 ${bg.done}/${bg.total}</span>`
          : `<span class="ux-bg-dot"></span><span>后台跑片《${esc(bg.title)}》${bg.done}/${bg.total} · ${bg.pct}%</span>`;
        if (pill.innerHTML !== html) pill.innerHTML = html;
        pill.title = `点击切回《${bg.title}》 · ${runTxt(bg)}`;
      } else {
        pill.style.display = "none";
      }
    }
  }

  if (typeof renderAll === "function") {
    const _prevRenderAll = renderAll;
    renderAll = function () {
      const r = _prevRenderAll.apply(this, arguments);
      try { applyMultiDrama(arguments[0]); } catch (e) { console.error("[multi-drama]", e); }
      try { handleCompletions(arguments[0]); } catch (e) { console.error("[done-sound]", e); }
      return r;
    };
  }
  const init = () => {
    renderSoundSettings();
    try { if (typeof syncReviewStopModeUI === "function") syncReviewStopModeUI(); } catch (e) { typeof __swallow === "function" && __swallow("audio_and_multi_drama.js:init", e); }
    try { if (typeof STATE !== "undefined" && STATE) { applyMultiDrama(STATE); handleCompletions(STATE); } } catch (e) { typeof __swallow === "function" && __swallow("audio_and_multi_drama.js:init", e); }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
