# -*- coding: utf-8 -*-
"""
MiniMax H3 影视三轨去背景音乐节点 (H3CleanBGMKeepSFX)
功能：
  专为短剧视频设计，架在 VAEDecodeAudio (254) 与 VHS_VideoCombine (364) 之间。
  采用 HDemucs 四轨分离 + STFT 谐波/瞬态环境音二次分离（影视三轨 DnR 逻辑）：
    1. 100% 保留 Speech (人声对白、哭喊、叹息、呼吸)
    2. 100% 保留 SFX / Foley (打耳光、摔盘子、砸门、脚步声等瞬态动作音效)
    3. 保留 Ambient (雨声、风声、室内外环境底噪)
    4. 精准剥离并相消 Music (钢琴、小提琴、弦乐、合成器等背景音乐旋律)
"""

from __future__ import annotations

import torch
import torch.nn.functional as F
import torchaudio

_CACHED_HDEMUCS_MODEL = None
_CACHED_HDEMUCS_SR = 44100


def _get_hdemucs_model(device: torch.device):
    global _CACHED_HDEMUCS_MODEL, _CACHED_HDEMUCS_SR
    if _CACHED_HDEMUCS_MODEL is None:
        bundle = torchaudio.pipelines.HDEMUCS_HIGH_MUSDB_PLUS
        _CACHED_HDEMUCS_SR = int(bundle.sample_rate)
        model = bundle.get_model()
        model.eval()
        _CACHED_HDEMUCS_MODEL = model
    _CACHED_HDEMUCS_MODEL = _CACHED_HDEMUCS_MODEL.to(device)
    return _CACHED_HDEMUCS_MODEL, _CACHED_HDEMUCS_SR


def _median_filter_2d(tensor: torch.Tensor, kernel_h: int, kernel_w: int) -> torch.Tensor:
    """
    在 [B, C, F, T] 频谱图上执行快速二维中值滤波（用于分离持续乐器谐波 vs 瞬态动作音/宽频环境音）。
    """
    pad_h = kernel_h // 2
    pad_w = kernel_w // 2
    padded = F.pad(tensor, (pad_w, pad_w, pad_h, pad_h), mode="reflect")
    unfolded = padded.unfold(2, kernel_h, 1).unfold(3, kernel_w, 1)
    unfolded = unfolded.contiguous().view(*tensor.shape, kernel_h * kernel_w)
    return unfolded.median(dim=-1).values


def _extract_tonal_music_from_stem(
    stem_wav: torch.Tensor,
    n_fft: int = 2048,
    hop_length: int = 512,
    harmonic_time_frames: int = 17,
    percussive_freq_bins: int = 15,
    ambient_preserve: float = 1.0,
) -> torch.Tensor:
    """
    从 Demucs 的 `other` / `bass` 轨中进一步把【有音高旋律的纯背景音乐 (钢琴/弦乐/长音伴奏)】
    与【宽频环境音 (雨声/风声/底噪) + 摔盘子/打耳光中高频余响】分离开来。
    返回纯旋律背景音乐波形 `tonal_bgm_wav`，供原声反向相消。
    """
    if ambient_preserve <= 0.01:
        # 若不额外保留 other 轨里的环境音，直接将整个 other 轨视为背景音乐剥离
        return stem_wav

    orig_shape = stem_wav.shape  # [B, C, N]
    b, c, n_samples = orig_shape
    flat = stem_wav.reshape(b * c, n_samples)
    window = torch.hann_window(n_fft, device=stem_wav.device, dtype=stem_wav.dtype)

    spec = torch.stft(
        flat,
        n_fft=n_fft,
        hop_length=hop_length,
        win_length=n_fft,
        window=window,
        return_complex=True,
    )
    mag = spec.abs().unsqueeze(1)  # [B*C, 1, F, T]

    # 1. 沿时间轴做中值滤波 -> 提取持续稳定的乐器音符/弦乐/钢琴谐波 (Harmonic BGM)
    harm_mag = _median_filter_2d(mag, kernel_h=1, kernel_w=harmonic_time_frames)
    # 2. 沿频率轴做中值滤波 -> 提取瞬态冲击音(摔盘子/巴掌余响)与宽频环境声(雨声/风声)
    perc_amb_mag = _median_filter_2d(mag, kernel_h=percussive_freq_bins, kernel_w=1)

    # 根据 ambient_preserve 权重调整掩码，保护环境音与动作音效不被当成 BGM 抽走
    weight_amb = max(0.0, float(ambient_preserve)) * 1.15
    h2 = harm_mag.pow(2)
    p2 = (perc_amb_mag * weight_amb).pow(2)
    bgm_mask = (h2 / (h2 + p2 + 1e-8)).squeeze(1)  # [B*C, F, T]

    bgm_spec = spec * bgm_mask
    tonal_bgm = torch.istft(
        bgm_spec,
        n_fft=n_fft,
        hop_length=hop_length,
        win_length=n_fft,
        window=window,
        length=n_samples,
    )
    return tonal_bgm.reshape(orig_shape)


def _run_hdemucs_chunks(
    model: torch.Tensor,
    wav_44k: torch.Tensor,
    sample_rate: int = 44100,
    segment_sec: float = 10.0,
    overlap: float = 0.25,
) -> torch.Tensor:
    """
    分块重叠推理 HDemucs，返回 [B, 4, C, N] (0: drums, 1: bass, 2: other, 3: vocals)
    """
    b, c, total_len = wav_44k.shape
    chunk_len = int(sample_rate * segment_sec)
    stride = max(1, int(chunk_len * (1.0 - overlap)))

    if total_len <= chunk_len:
        with torch.no_grad():
            return model(wav_44k)

    out = torch.zeros((b, 4, c, total_len), device=wav_44k.device, dtype=wav_44k.dtype)
    weight_sum = torch.zeros((1, 1, 1, total_len), device=wav_44k.device, dtype=wav_44k.dtype)
    fade_len = min(chunk_len // 4, max(1, chunk_len - stride))
    win = torch.ones(chunk_len, device=wav_44k.device, dtype=wav_44k.dtype)
    if fade_len > 0:
        ramp = torch.linspace(0.0, 1.0, fade_len, device=wav_44k.device, dtype=wav_44k.dtype)
        win[:fade_len] = ramp
        win[-fade_len:] = ramp.flip(0)
    win_view = win.view(1, 1, 1, -1)

    for start in range(0, total_len, stride):
        end = min(total_len, start + chunk_len)
        seg = wav_44k[..., start:end]
        cur_len = end - start
        if cur_len < chunk_len:
            seg = F.pad(seg, (0, chunk_len - cur_len))
        with torch.no_grad():
            pred = model(seg)[..., :cur_len]
        w = win_view[..., :cur_len]
        out[..., start:end] += pred * w
        weight_sum[..., start:end] += w
        if end >= total_len:
            break

    return out / weight_sum.clamp_min(1e-8)


class H3CleanBGMKeepSFX:
    """
    H3 影视三轨去背景音乐 (保留人声+动作音效+环境音)
    直接串在 VAEDecodeAudio (254) 与 VHS_VideoCombine (364) 之间。
    """

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "audio": ("AUDIO",),
                "bgm_remove_strength": (
                    "FLOAT",
                    {
                        "default": 1.0,
                        "min": 0.0,
                        "max": 1.2,
                        "step": 0.05,
                        "tooltip": "背景音乐剥离强度（默认 1.0 = 100% 彻底去除钢琴/弦乐等背景音乐）",
                    },
                ),
                "keep_sfx_and_slaps": (
                    "FLOAT",
                    {
                        "default": 1.0,
                        "min": 0.0,
                        "max": 1.5,
                        "step": 0.05,
                        "tooltip": "保留打耳光、摔盘子、砸门、脚步等瞬态动作音效强度（默认 1.0 = 100% 无损保留）",
                    },
                ),
                "keep_ambient_sound": (
                    "FLOAT",
                    {
                        "default": 0.85,
                        "min": 0.0,
                        "max": 1.0,
                        "step": 0.05,
                        "tooltip": "保留雨声、风声、环境底噪的谐波分离精细度（0.85 兼顾去净BGM与保留环境音；调为 0 则连同环境底噪强力全砍）",
                    },
                ),
            }
        }

    RETURN_TYPES = ("AUDIO", "AUDIO", "AUDIO")
    RETURN_NAMES = ("clean_audio (去BGM留人声+音效)", "dialogue_and_sfx (纯人声+动作音)", "removed_bgm (被剥离的BGM)")
    FUNCTION = "clean_bgm"
    CATEGORY = "MiniMax_H3/Audio"

    def clean_bgm(
        self,
        audio: dict,
        bgm_remove_strength: float = 1.0,
        keep_sfx_and_slaps: float = 1.0,
        keep_ambient_sound: float = 0.85,
    ):
        waveform: torch.Tensor = audio["waveform"]
        orig_sr: int = int(audio["sample_rate"])

        if bgm_remove_strength <= 0.001:
            zeros = torch.zeros_like(waveform)
            return (audio, audio, {"waveform": zeros, "sample_rate": orig_sr})

        device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        orig_device = waveform.device
        orig_dtype = waveform.dtype

        wav = waveform.to(device=device, dtype=torch.float32)
        if wav.ndim == 2:
            wav = wav.unsqueeze(0)

        b, c, orig_len = wav.shape
        # HDemucs 需要双声道 (Stereo) 输入
        if c == 1:
            wav_stereo = wav.expand(b, 2, orig_len)
        elif c > 2:
            wav_stereo = wav[:, :2, :]
        else:
            wav_stereo = wav

        model, model_sr = _get_hdemucs_model(device)

        if orig_sr != model_sr:
            wav_44k = torchaudio.functional.resample(wav_stereo, orig_sr, model_sr)
        else:
            wav_44k = wav_stereo

        # 标准化音量送入 HDemucs，保证分离精度
        ref_mean = wav_44k.mean(dim=(1, 2), keepdim=True)
        ref_std = wav_44k.std(dim=(1, 2), keepdim=True).clamp_min(1e-5)
        norm_wav = (wav_44k - ref_mean) / ref_std

        stems_44k = _run_hdemucs_chunks(model, norm_wav, sample_rate=model_sr)
        stems_44k = stems_44k * ref_std.unsqueeze(1) + ref_mean.unsqueeze(1)

        # stems_44k 顺序: 0=drums(瞬态打击/动作音), 1=bass(低音伴奏), 2=other(旋律乐器+环境声), 3=vocals(人声)
        drums_44k = stems_44k[:, 0]
        bass_44k = stems_44k[:, 1]
        other_44k = stems_44k[:, 2]
        vocals_44k = stems_44k[:, 3]

        # 从 other 与 bass 中精准提取【纯乐器谐波旋律 BGM】，把宽频环境音(雨声/风声)和摔盘子余音留下来
        tonal_other_bgm = _extract_tonal_music_from_stem(
            other_44k,
            ambient_preserve=keep_ambient_sound,
        )
        tonal_bass_bgm = _extract_tonal_music_from_stem(
            bass_44k,
            ambient_preserve=keep_ambient_sound * 0.5,
        )

        pure_bgm_44k = tonal_other_bgm + tonal_bass_bgm

        # 核心相消公式：原声 - 纯BGM旋律 + 动作音效补偿
        clean_44k = wav_44k - float(bgm_remove_strength) * pure_bgm_44k
        if abs(float(keep_sfx_and_slaps) - 1.0) > 1e-3:
            clean_44k = clean_44k + (float(keep_sfx_and_slaps) - 1.0) * drums_44k

        dlg_sfx_44k = vocals_44k + float(keep_sfx_and_slaps) * drums_44k

        # 还原采样率与声道数
        if orig_sr != model_sr:
            clean_out = torchaudio.functional.resample(clean_44k, model_sr, orig_sr)[..., :orig_len]
            dlg_sfx_out = torchaudio.functional.resample(dlg_sfx_44k, model_sr, orig_sr)[..., :orig_len]
            bgm_out = torchaudio.functional.resample(pure_bgm_44k, model_sr, orig_sr)[..., :orig_len]
        else:
            clean_out = clean_44k[..., :orig_len]
            dlg_sfx_out = dlg_sfx_44k[..., :orig_len]
            bgm_out = pure_bgm_44k[..., :orig_len]

        if clean_out.shape[-1] < orig_len:
            pad_n = orig_len - clean_out.shape[-1]
            clean_out = F.pad(clean_out, (0, pad_n))
            dlg_sfx_out = F.pad(dlg_sfx_out, (0, pad_n))
            bgm_out = F.pad(bgm_out, (0, pad_n))

        if c == 1:
            clean_out = clean_out.mean(dim=1, keepdim=True)
            dlg_sfx_out = dlg_sfx_out.mean(dim=1, keepdim=True)
            bgm_out = bgm_out.mean(dim=1, keepdim=True)

        # 防爆音限幅 (-0.5 dBFS)
        peak = clean_out.abs().amax(dim=(1, 2), keepdim=True).clamp_min(1e-8)
        clean_out = torch.where(peak > 0.95, clean_out * (0.95 / peak), clean_out)

        return (
            {"waveform": clean_out.to(device=orig_device, dtype=orig_dtype), "sample_rate": orig_sr},
            {"waveform": dlg_sfx_out.to(device=orig_device, dtype=orig_dtype), "sample_rate": orig_sr},
            {"waveform": bgm_out.to(device=orig_device, dtype=orig_dtype), "sample_rate": orig_sr},
        )


NODE_CLASS_MAPPINGS = {
    "H3CleanBGMKeepSFX": H3CleanBGMKeepSFX,
}

NODE_DISPLAY_NAME_MAPPINGS = {
    "H3CleanBGMKeepSFX": "🎬 H3 影视三轨去背景音乐 (保留人声+打耳光摔盘子+环境音)",
}
