"use strict";
const { swallow: __swallow } = require("../core/swallow.cjs");

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { writeJsonAtomic } = require("./ipc_canvas.cjs");

/**
 * 自由创作台 · Gemini AI API 独立 Beta 模块
 * 特性：API Key 走 crypto_utils 加密存储 + 原子写入 + 脱敏回显，方便日后继续开发扩展。
 */
function registerCanvasGeminiIpc(deps) {
  const {
    handle,
    WORKFLOW_ROOT_DIR,
    electronNet,
    encryptKeyForStorage,
    decryptStoredKey,
    maskKey,
  } = deps;

  const WS_ROOT = path.join(WORKFLOW_ROOT_DIR, "workspace_data");
  const GEMINI_CONFIG_FILE = path.join(WS_ROOT, "config", "gemini_config.json");
  const CANVAS_ASSETS_ROOT = path.join(WS_ROOT, "自由创作", "canvas_assets");

  for (const dir of [path.dirname(GEMINI_CONFIG_FILE), CANVAS_ASSETS_ROOT]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function defaultGeminiConfig() {
    return {
      apiKey: "",
      baseUrl: "https://generativelanguage.googleapis.com",
      textModel: "gemini-2.5-flash",
      imageModel: "gemini-2.5-flash-image",
    };
  }

  function normalizeBaseUrl(raw) {
    let s = String(raw || "").trim().replace(/\/+$/, "");
    s = s.replace(/\/v1beta$/i, "").replace(/\/v1$/i, "");
    return s || "https://generativelanguage.googleapis.com";
  }

  function safeDecrypt(stored) {
    if (!stored) return "";
    if (typeof decryptStoredKey === "function") {
      try {
        const plain = decryptStoredKey(stored);
        if (plain) return String(plain).trim();
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_canvas_gemini.cjs:safeDecrypt", _swallowErr); }
    }
    return String(stored).trim();
  }

  function safeEncrypt(plain) {
    const s = String(plain || "").trim();
    if (!s) return "";
    if (typeof encryptKeyForStorage === "function") {
      try {
        return encryptKeyForStorage(s);
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_canvas_gemini.cjs:safeEncrypt", _swallowErr); }
    }
    return s;
  }

  function safeMask(plain) {
    if (!plain) return "";
    if (typeof maskKey === "function") {
      try {
        return maskKey(plain);
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_canvas_gemini.cjs:safeMask", _swallowErr); }
    }
    if (plain.length <= 8) return "****";
    return `${plain.slice(0, 4)}****${plain.slice(-4)}`;
  }

  function readGeminiConfig() {
    const def = defaultGeminiConfig();
    try {
      if (!fs.existsSync(GEMINI_CONFIG_FILE)) return def;
      const raw = JSON.parse(fs.readFileSync(GEMINI_CONFIG_FILE, "utf8").replace(/^\uFEFF/, ""));
      const storedKey = raw.apiKeyEnc || raw.apiKey || "";
      return {
        apiKey: safeDecrypt(storedKey),
        baseUrl: normalizeBaseUrl(raw.baseUrl || def.baseUrl),
        textModel: String(raw.textModel || def.textModel).trim() || def.textModel,
        imageModel: String(raw.imageModel || def.imageModel).trim() || def.imageModel,
      };
    } catch {
      return def;
    }
  }

  function writeGeminiConfig(patch = {}) {
    const cur = readGeminiConfig();
    const nextPlainKey =
      patch.apiKey !== undefined ? String(patch.apiKey || "").trim() : cur.apiKey;
    const next = {
      apiKey: nextPlainKey,
      baseUrl: patch.baseUrl !== undefined ? normalizeBaseUrl(patch.baseUrl) : cur.baseUrl,
      textModel:
        patch.textModel !== undefined
          ? String(patch.textModel || "").trim() || cur.textModel
          : cur.textModel,
      imageModel:
        patch.imageModel !== undefined
          ? String(patch.imageModel || "").trim() || cur.imageModel
          : cur.imageModel,
    };
    const diskObj = {
      apiKeyEnc: next.apiKey ? safeEncrypt(next.apiKey) : "",
      baseUrl: next.baseUrl,
      textModel: next.textModel,
      imageModel: next.imageModel,
      updatedAt: Date.now(),
    };
    writeJsonAtomic(GEMINI_CONFIG_FILE, diskObj);
    return next;
  }

  function toPublicConfig(cfg) {
    return {
      baseUrl: cfg.baseUrl,
      textModel: cfg.textModel,
      imageModel: cfg.imageModel,
      hasApiKey: Boolean(cfg.apiKey),
      maskedApiKey: cfg.apiKey ? safeMask(cfg.apiKey) : "",
      beta: true,
    };
  }

  function guessMimeType(filePath) {
    const ext = path.extname(String(filePath || "")).toLowerCase();
    if (ext === ".png") return "image/png";
    if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
    if (ext === ".webp") return "image/webp";
    if (ext === ".bmp") return "image/bmp";
    if (ext === ".wav") return "audio/wav";
    if (ext === ".mp3") return "audio/mpeg";
    return "application/octet-stream";
  }

  async function callGeminiFetch(url, body, apiKey, timeoutMs = 120000) {
    const doFetch =
      electronNet && typeof electronNet.fetch === "function" ? electronNet.fetch.bind(electronNet) : fetch;
    let timer = null;
    try {
      const fetchPromise = doFetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(body),
      });
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`请求超时 (${Math.round(timeoutMs / 1000)}s)`)), timeoutMs);
      });
      const resp = await Promise.race([fetchPromise, timeoutPromise]);
      const text = await resp.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch {
        data = { rawText: text };
      }
      if (!resp.ok) {
        const msg =
          (data && data.error && data.error.message) ||
          (data && data.message) ||
          `HTTP ${resp.status}: ${text.slice(0, 300)}`;
        const err = new Error(msg);
        err.status = resp.status;
        throw err;
      }
      return data;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function extractTextFromCandidate(data) {
    const parts =
      (data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) ||
      [];
    return parts
      .filter((p) => typeof p.text === "string")
      .map((p) => p.text)
      .join("\n")
      .trim();
  }

  function extractInlineImageFromCandidate(data) {
    const parts =
      (data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) ||
      [];
    for (const p of parts) {
      const inl = p.inlineData || p.inline_data;
      if (inl && inl.data) {
        return {
          mimeType: inl.mimeType || inl.mime_type || "image/png",
          data: inl.data,
        };
      }
    }
    return null;
  }

  async function fetchAvailableGeminiModels(baseUrl, apiKey) {
    const doFetch =
      electronNet && typeof electronNet.fetch === "function" ? electronNet.fetch.bind(electronNet) : fetch;
    const resp = await doFetch(`${normalizeBaseUrl(baseUrl)}/v1beta/models`, {
      method: "GET",
      headers: { "x-goog-api-key": apiKey },
    });
    if (!resp.ok) return [];
    const data = await resp.json();
    const list = Array.isArray(data && data.models) ? data.models : [];
    return list
      .filter(
        (m) =>
          m &&
          typeof m.name === "string" &&
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes("generateContent") &&
          /gemini/i.test(m.name) &&
          !/embedding|imagen|aqa|tts|image/i.test(m.name)
      )
      .map((m) => m.name.replace(/^models\//, ""));
  }

  // ==================== Beta Gemini IPC Handlers ====================

  handle("h3:geminiGetConfig", () => ({
    ok: true,
    config: toPublicConfig(readGeminiConfig()),
  }));

  handle("h3:geminiSaveConfig", (patch = {}) => {
    const saved = writeGeminiConfig(patch);
    return {
      ok: true,
      config: toPublicConfig(saved),
    };
  });

  handle("h3:geminiTestConnection", async (override = {}) => {
    const saved = readGeminiConfig();
    const ov = override || {};
    const cfg = {
      ...saved,
      apiKey: ov.apiKey ? String(ov.apiKey).trim() : saved.apiKey,
      baseUrl: ov.baseUrl ? normalizeBaseUrl(ov.baseUrl) : saved.baseUrl,
      textModel: ov.textModel ? String(ov.textModel).trim() : saved.textModel,
    };
    if (!cfg.apiKey) return { ok: false, error: "请先填写 Gemini API Key (Beta)" };
    const base = normalizeBaseUrl(cfg.baseUrl);
    const model = cfg.textModel || "gemini-2.5-flash";

    const tryModel = async (m) => {
      const url = `${base}/v1beta/models/${encodeURIComponent(m)}:generateContent`;
      const data = await callGeminiFetch(
        url,
        {
          contents: [{ role: "user", parts: [{ text: "Reply with OK" }] }],
          generationConfig: { maxOutputTokens: 32 },
        },
        cfg.apiKey,
        45000
      );
      return extractTextFromCandidate(data) || "OK";
    };

    try {
      const reply = await tryModel(model);
      const availableModels = await fetchAvailableGeminiModels(base, cfg.apiKey).catch(() => []);
      return { ok: true, model, reply, availableModels };
    } catch (e) {
      const msg = e && e.message ? e.message : String(e);
      if (/no longer available|not found|not supported/i.test(msg)) {
        try {
          const available = await fetchAvailableGeminiModels(base, cfg.apiKey);
          const preferred =
            available.find((m) => /gemini-2\.5-flash/i.test(m)) ||
            available.find((m) => /flash/i.test(m)) ||
            available[0];
          if (preferred) {
            const reply = await tryModel(preferred);
            writeGeminiConfig({ apiKey: cfg.apiKey, baseUrl: base, textModel: preferred });
            return { ok: true, model: preferred, reply, autoSwitched: true, availableModels: available };
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_canvas_gemini.cjs:registerCanvasGeminiIpc", _swallowErr); }
      }
      return { ok: false, error: msg };
    }
  });

  handle("h3:geminiText", async (payload = {}) => {
    const cfg = readGeminiConfig();
    if (!cfg.apiKey) {
      return { ok: false, error: "未配置 Gemini API Key (Beta)，请先在画布顶部「API 设置 (Beta)」中填写" };
    }
    const model = String(payload.model || cfg.textModel || "gemini-2.5-flash").trim();
    const url = `${cfg.baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const parts = [];
    if (Array.isArray(payload.images)) {
      for (const imgPath of payload.images) {
        try {
          if (imgPath && fs.existsSync(imgPath)) {
            parts.push({
              inlineData: {
                mimeType: guessMimeType(imgPath),
                data: fs.readFileSync(imgPath).toString("base64"),
              },
            });
          }
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("ipc_canvas_gemini.cjs:registerCanvasGeminiIpc", _swallowErr); }
      }
    }
    parts.push({ text: String(payload.prompt || "") });
    const body = {
      contents: [{ role: "user", parts }],
      generationConfig: {
        temperature: typeof payload.temperature === "number" ? payload.temperature : 0.7,
      },
    };
    if (payload.systemInstruction) {
      body.systemInstruction = { parts: [{ text: String(payload.systemInstruction) }] };
    }
    if (payload.jsonMode) {
      body.generationConfig.responseMimeType = "application/json";
    }
    try {
      const data = await callGeminiFetch(url, body, cfg.apiKey, 120000);
      return { ok: true, text: extractTextFromCandidate(data), model };
    } catch (e) {
      return { ok: false, error: e.message || String(e) };
    }
  });

  handle("h3:geminiImage", async (payload = {}) => {
    const cfg = readGeminiConfig();
    if (!cfg.apiKey) {
      return { ok: false, error: "未配置 Gemini API Key (Beta)，请先在画布顶部「API 设置 (Beta)」中填写" };
    }
    const model = String(payload.model || cfg.imageModel || "gemini-2.5-flash-image").trim();
    const aspectRatio = String(payload.aspectRatio || "9:16").trim();
    const imageSize = String(payload.imageSize || "1K").trim();
    const style = String(payload.style || "").trim();
    const rawPrompt = String(payload.prompt || "").trim();
    if (!rawPrompt) return { ok: false, error: "请输入生图提示词" };

    const fullPrompt = style && style !== "默认" ? `${rawPrompt}\n\nVisual style: ${style}.` : rawPrompt;
    const outDir = path.join(CANVAS_ASSETS_ROOT, todayStr());
    fs.mkdirSync(outDir, { recursive: true });
    const outPath = path.join(outDir, `nb_${Date.now()}_${crypto.randomBytes(3).toString("hex")}.png`);

    try {
      const url = `${cfg.baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      const parts = [];
      if (Array.isArray(payload.inputImages)) {
        for (const imgPath of payload.inputImages) {
          if (imgPath && fs.existsSync(imgPath)) {
            parts.push({
              inlineData: {
                mimeType: guessMimeType(imgPath),
                data: fs.readFileSync(imgPath).toString("base64"),
              },
            });
          }
        }
      }
      parts.push({ text: fullPrompt });
      const buildBody = (includeSize) => ({
        contents: [{ role: "user", parts }],
        generationConfig: {
          responseModalities: ["IMAGE", "TEXT"],
          imageConfig: includeSize ? { aspectRatio, imageSize } : { aspectRatio },
        },
      });
      let data;
      try {
        data = await callGeminiFetch(url, buildBody(Boolean(imageSize && imageSize !== "1K")), cfg.apiKey, 120000);
      } catch (err) {
        if (/imageSize|image_config|imageConfig|Unknown name/i.test(String(err.message || ""))) {
          data = await callGeminiFetch(url, buildBody(false), cfg.apiKey, 120000);
        } else {
          throw err;
        }
      }
      const img = extractInlineImageFromCandidate(data);
      const text = extractTextFromCandidate(data);
      if (!img || !img.data) {
        return { ok: false, error: text || "模型未返回图片，请检查模型名称或提示词" };
      }
      fs.writeFileSync(outPath, Buffer.from(img.data, "base64"));
      return { ok: true, filePath: outPath, text, model };
    } catch (e) {
      return { ok: false, error: e.message || String(e) };
    }
  });

  handle("h3:geminiTranscribeAudio", async (payload = {}) => {
    const cfg = readGeminiConfig();
    if (!cfg.apiKey) {
      return { ok: false, error: "未配置 Gemini API Key (Beta)" };
    }
    const audioBase64 = String(payload.audioBase64 || "").trim();
    const mimeType = String(payload.mimeType || "audio/webm").split(";")[0].trim() || "audio/webm";
    if (!audioBase64) return { ok: false, error: "没有录到有效的音频数据" };

    const model = cfg.textModel || "gemini-2.5-flash";
    const url = `${cfg.baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    try {
      const data = await callGeminiFetch(
        url,
        {
          contents: [
            {
              role: "user",
              parts: [
                { inlineData: { mimeType, data: audioBase64 } },
                { text: "请将这段语音准确转写为文字（保留原语言与自然标点，只输出转写文本本身）：" },
              ],
            },
          ],
          generationConfig: { temperature: 0.2 },
        },
        cfg.apiKey,
        60000
      );
      return { ok: true, text: extractTextFromCandidate(data) };
    } catch (e) {
      return { ok: false, error: e.message || String(e) };
    }
  });
}

module.exports = { registerCanvasGeminiIpc };
