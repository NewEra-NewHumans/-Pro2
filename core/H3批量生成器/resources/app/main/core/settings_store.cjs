"use strict";

/**
 * 设置读写模块（从 main.cjs 的 H3StudioRunnerEngine 拆出，行为不变）
 *
 * 负责：工作台设置的默认值、读取、保存，以及和 workspace_data/config/user_config.json 双向同步目录。
 * API Key 落盘前必须经 encryptKeyForStorage 加密；账号名单（proMeta）不在这里，仍由 main.cjs 管理。
 */

const fs = require("node:fs");
const path = require("node:path");
const { swallow: __swallow } = require("./swallow.cjs");
const { splitList } = require("./prompt_and_audio.cjs");

function attachSettingsStoreMethods(proto, {
  APP_DIR,
  DEFAULT_WORKSPACE_PATHS,
  LEGACY_SETTINGS_FILE,
  SETTINGS_FILE,
  USER_CONFIG_JSON_FILE,
  WORKFLOW_ROOT_DIR,
  atomicWriteFileSync,
  decryptBatchWindowsDpapi,
  decryptStoredKey,
  detectDefaultWatchDir,
  encryptKeyForStorage,
  maskKey,
  normalizeWorkspaceDir,
  readPortableSeed,
}) {
  class _Mixin {
  newDefaultConfig(name) {
    const isSing = String(name || "").includes("唱歌") || String(name || "").includes("对口型");
    const isStep8 = String(name || "").includes("8+step");
    const wsComfyJson = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", "干爽去BGM终极版.json");
    const bundledComfyJson = path.join(APP_DIR, "干爽去BGM终极版.json");
    const defaultComfyJson = fs.existsSync(wsComfyJson) ? wsComfyJson : bundledComfyJson;
    const isCleanUltimate = !isSing && !isStep8;
    return {
      name,
      baseUrl: "https://www.runninghub.ai",
      colabUpstreamUrl: "",
      comfyJsonPath: isCleanUltimate && fs.existsSync(defaultComfyJson) ? defaultComfyJson : "",
      comfyJsonName: isCleanUltimate && fs.existsSync(defaultComfyJson) ? path.basename(defaultComfyJson) : "",
      workflowId: isSing ? "2100630790853222402" : isStep8 ? "2107766883595665410" : "2112081804660781057",
      keys: [],
      maxParallel: 5,
      perKey: isSing ? 1 : 3,
      nodeImages: isSing ? "37,38,46,40,52,53" : isStep8 ? "37,38,39,40,41,43,44,45" : "51,49,50,43,19,23,199,200,201",
      nodeAudio: isSing ? "57" : "48",
      audioField: "audio",
      nodePrompt: isSing ? "36" : isStep8 ? "36" : "263",
      nodeDuration: isSing ? "14" : isStep8 ? "14" : "259",
      nodeAspect: isSing ? "16" : isStep8 ? "16" : "252",
      nodeSeed: isSing ? "9" : isStep8 ? "9" : "397",
      fields: isSing
        ? "image,prompt,value,aspect_ratio,noise_seed"
        : isStep8
        ? "image,prompt,value,aspect_ratio,noise_seed"
        : "image,text,value,aspect_ratio,seed",
      durStr: false,
      seedStr: false,
      aspectValue: "9:16 (Portrait Widescreen)",
      emptySlot: "None",
      pollSeconds: 20,
      timeoutMin: 45,
      retries: 2,
      // 工作流高级参数与省币/高画质档位预设
      qualityPreset: isStep8 ? "eco" : "high", // "eco" (省币极速档) | "balanced" (均衡推荐档) | "high" (原版高画质档) | "custom" (自定义细节档)
      nodeSteps: isSing ? "7" : isStep8 ? "7" : "261",
      nodeSampler: isSing ? "" : isStep8 ? "" : "397",
      nodeVideoCombine: isSing ? "12" : isStep8 ? "12" : "364",
      megapixels: isSing || isStep8 ? 0.7 : 1.0,
      steps: isSing || isStep8 ? 10 : 12,
      transitionStep: isSing || isStep8 ? "" : 6,
      lowresScale: isSing || isStep8 ? "" : 0.6,
      upscaleBlend: "",
      shift: isStep8 ? 7 : 10,
      frameRate: 24,
      crf: isSing || isStep8 ? 19 : 16,
      customNodeFields: [],
    };
  }

  loadSettings() {
    let raw = null;
    let legacyRaw = null;
    const seed = readPortableSeed();
    const seedSettings = seed && seed.settings ? seed.settings : null;
    try {
      if (fs.existsSync(SETTINGS_FILE)) {
        raw = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8").replace(/^\uFEFF/, ""));
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("settings_store.cjs:loadSettings", _swallowErr); }
    try {
      if (fs.existsSync(LEGACY_SETTINGS_FILE)) {
        legacyRaw = JSON.parse(fs.readFileSync(LEGACY_SETTINGS_FILE, "utf8").replace(/^\uFEFF/, ""));
      }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("settings_store.cjs:loadSettings", _swallowErr); }

    // 仅当新配置文件不存在或 configs 为空时，才从旧版 settings.json 或跨平台种子 portable_seed.json 初始化；
    // 已有有效 h3_runner_settings.json 时（哪怕纯网页号模式未填 API Key），严禁整份覆盖用户保存的配置（下方循环仍会自动合并缺失的 Key）
    if (!raw || !Array.isArray(raw.configs) || raw.configs.length === 0) {
      if (legacyRaw && Array.isArray(legacyRaw.configs) && legacyRaw.configs.length > 0) {
        raw = legacyRaw;
      } else if (seedSettings && Array.isArray(seedSettings.configs) && seedSettings.configs.length > 0) {
        raw = seedSettings;
      }
    }
    if (!legacyRaw && seedSettings && seedSettings.configs) {
      legacyRaw = seedSettings;
    }

    const defaultWatch = detectDefaultWatchDir();
    if (!raw) {
      const c1 = this.newDefaultConfig("H3参考图（我的）");
      const c2 = this.newDefaultConfig("8+step_minimax_h3_r2va_api (1)");
      const c3 = this.newDefaultConfig("8步唱歌");
      raw = {
        configs: [c1, c2, c3],
        current: c1.name,
        mode: "自动",
        recent: [],
        demo: false,
        theme: "dark",
        watchDir: defaultWatch,
        rootSeen: [],
      };
    }

    let cfgsRaw = raw.configs || [];
    if (!Array.isArray(cfgsRaw)) cfgsRaw = [cfgsRaw];
    const deletedSet = new Set(Array.isArray(raw.deletedConfigs) ? raw.deletedConfigs.map(String) : []);
    const configsCustomized = Boolean(raw.configsCustomized);

    // 合并 legacyRaw (settings.json) 及跨平台种子 (portable_seed.json) 中新增的工作流与 Key（确保 macOS 免配置继承全部 32 个账号）
    for (const extraRaw of [legacyRaw, seedSettings]) {
      if (extraRaw && Array.isArray(extraRaw.configs)) {
        for (const lc of extraRaw.configs) {
          const existing = cfgsRaw.find(
            (x) =>
              x.name === lc.name ||
              (lc.name === "干爽去BGM终极版" && x.name === "金鱼终极版") ||
              (lc.name === "金鱼终极版" && x.name === "干爽去BGM终极版")
          );
          if (!existing) {
            if (!deletedSet.has(lc.name) && !configsCustomized) {
              cfgsRaw.push(lc);
            } else if (cfgsRaw.length > 0 && lc.keys) {
              const ek = Array.isArray(cfgsRaw[0].keys) ? cfgsRaw[0].keys : cfgsRaw[0].keys ? [cfgsRaw[0].keys] : [];
              const lk = Array.isArray(lc.keys) ? Array.from(lc.keys) : lc.keys ? [lc.keys] : [];
              cfgsRaw[0].keys = [...ek, ...lk];
            }
          } else {
            for (const k of ["nodeAudio", "audioField", "nodeImages", "nodePrompt", "nodeDuration", "nodeAspect", "nodeSeed", "fields", "workflowId"]) {
              if ((!existing[k] || String(existing[k]) === "") && lc[k]) {
                existing[k] = lc[k];
              }
            }
            const ek = Array.isArray(existing.keys) ? existing.keys : existing.keys ? [existing.keys] : [];
            const lk = Array.isArray(lc.keys) ? Array.from(lc.keys) : lc.keys ? [lc.keys] : [];
            existing.keys = [...ek, ...lk];
          }
        }
      }
    }

    // 批量预解密所有 Windows DPAPI Key（仅在启动时执行一次，耗时 < 200ms）
    const allHexKeys = [];
    for (const c of cfgsRaw) {
      const rk = Array.isArray(c.keys) ? c.keys : c.keys ? [c.keys] : [];
      allHexKeys.push(...rk);
    }
    decryptBatchWindowsDpapi(allHexKeys);

    const cfgs = [];
    const globalKeyPool = [];
    const globalKeySet = new Set();
    const deletedKeySet = new Set(
      Array.isArray(this.proMeta && this.proMeta.deletedKeys)
        ? this.proMeta.deletedKeys.map((x) => String(x || "").trim()).filter(Boolean)
        : []
    );

    const cleanJsonPath = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", "干爽去BGM终极版.json");
    for (const c of cfgsRaw) {
      let cfgName = String(c.name || "默认配置");
      if (cfgName === "金鱼终极版") cfgName = "干爽去BGM终极版";
      const n = this.newDefaultConfig(cfgName);
      for (const k of Object.keys(n)) {
        if (k !== "keys" && k !== "name" && c[k] !== undefined && c[k] !== null && String(c[k]) !== "") {
          n[k] = c[k];
        }
      }
      if (/YZ金鱼-MiniMax_H3_终极篇/i.test(String(n.comfyJsonPath || "")) || /YZ金鱼-MiniMax_H3_终极篇/i.test(String(n.comfyJsonName || ""))) {
        if (String(n.workflowId) === "2112081804660781057" && fs.existsSync(cleanJsonPath)) {
          n.comfyJsonPath = cleanJsonPath;
          n.comfyJsonName = "干爽去BGM终极版.json";
        } else {
          n.comfyJsonPath = "";
          n.comfyJsonName = "";
        }
      }
      if ((!n.comfyJsonPath || !fs.existsSync(n.comfyJsonPath)) && n.comfyJsonName) {
        const safeBase = path.basename(String(n.comfyJsonName).trim());
        const candWf = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", "workflows", safeBase);
        const candRoot = path.join(WORKFLOW_ROOT_DIR, "workspace_data", "config", safeBase);
        const candApp = path.join(APP_DIR, safeBase);
        if (fs.existsSync(candWf)) n.comfyJsonPath = candWf;
        else if (fs.existsSync(candRoot)) n.comfyJsonPath = candRoot;
        else if (fs.existsSync(candApp)) n.comfyJsonPath = candApp;
      }
      if (String(n.workflowId) === "2112081804660781057") {
        const expectedGoldImages = ["51", "49", "50", "43", "19", "23", "199", "200", "201"];
        const curImgList = splitList(n.nodeImages || "");
        const hasCoreGoldNodes = ["51", "49", "50", "43", "19", "23"].every((id) => curImgList.includes(id));
        if (!curImgList.length || (hasCoreGoldNodes && curImgList.join(",") !== expectedGoldImages.join(","))) {
          n.nodeImages = expectedGoldImages.join(",");
        }
        if (!n.nodeAudio) n.nodeAudio = "48";
        if (n.steps === "" || n.steps === undefined || isNaN(Number(n.steps))) n.steps = 12;
        if (n.shift === "" || n.shift === undefined || isNaN(Number(n.shift))) n.shift = 10;
        if (n.lowresScale === "" || n.lowresScale === undefined || isNaN(Number(n.lowresScale))) n.lowresScale = 0.6;
        if (n.transitionStep === "" || n.transitionStep === undefined || isNaN(Number(n.transitionStep))) n.transitionStep = 6;
      }
      // 针对已知的 8步唱歌 / 对口型 工作流 (2100630790853222402) 自动补齐完整节点映射（尊重用户自己保存的分辨率与步数）
      if (n.name.includes("唱歌") || n.name.includes("对口型") || String(n.workflowId) === "2100630790853222402") {
        n.workflowId = "2100630790853222402";
        if (!c.nodeImages) n.nodeImages = "37,38,46,40,52,53";
        if (!c.nodeAudio) n.nodeAudio = "57";
        if (!c.nodePrompt) n.nodePrompt = "36";
        if (!c.nodeDuration) n.nodeDuration = "14";
        if (!c.nodeAspect) n.nodeAspect = "16";
        if (!c.nodeSeed) n.nodeSeed = "9";
        if (!c.fields) n.fields = "image,prompt,value,aspect_ratio,noise_seed";
        if (!c.nodeSteps) n.nodeSteps = "7";
        if (c.nodeSampler === undefined) n.nodeSampler = "";
        if (!c.nodeVideoCombine) n.nodeVideoCombine = "12";
        if (n.megapixels === "" || n.megapixels === undefined || isNaN(Number(n.megapixels))) n.megapixels = 0.7;
        if (n.steps === "" || n.steps === undefined || isNaN(Number(n.steps))) n.steps = 10;
      }
      if (String(n.workflowId) !== "2112081804660781057") {
        if (/干爽去BGM终极版\.json$/i.test(String(n.comfyJsonPath || "")) || /干爽去BGM终极版\.json$/i.test(String(n.comfyJsonName || ""))) {
          n.comfyJsonPath = "";
          n.comfyJsonName = "";
        }
      }
      const rkList = Array.isArray(c.keys) ? c.keys : c.keys ? [c.keys] : [];
      const decKeys = [];
      const seenInCfg = new Set();
      for (const rk of rkList) {
        const dk = decryptStoredKey(rk);
        if (!dk || String(dk).startsWith("demoKey")) continue;
        if (deletedKeySet.has(dk) || deletedKeySet.has(maskKey(dk))) continue;
        if (!seenInCfg.has(dk)) {
          seenInCfg.add(dk);
          decKeys.push(dk);
          if (!globalKeySet.has(dk)) {
            globalKeySet.add(dk);
            globalKeyPool.push(dk);
          }
        }
      }
      n.keys = decKeys;
      cfgs.push(n);
    }
    if (!cfgs.length) cfgs.push(this.newDefaultConfig("H3参考图（我的）"));

    // 确保所有工作流配置共享完整的账号池（例如 8步唱歌 自动同步主配置的 32 个 Key）
    if (globalKeyPool.length > 0) {
      for (const c of cfgs) {
        const curSet = new Set(c.keys);
        for (const gk of globalKeyPool) {
          if (!curSet.has(gk)) {
            curSet.add(gk);
            c.keys.push(gk);
          }
        }
      }
    }

    let watchDir = String(raw.watchDir || legacyRaw?.watchDir || defaultWatch);
    if (!fs.existsSync(watchDir)) {
      watchDir = defaultWatch;
    }

    const hasRealKeys = globalKeyPool.length > 0;
    let isDemo = false;
    if (!hasRealKeys && raw.demo === true && process.env.H3_ENABLE_DEMO_KEYS === "1") {
      isDemo = true;
    }

    const recent = Array.isArray(raw.recent) ? raw.recent : raw.recent ? [raw.recent] : [];
    const curMigrated = raw.current === "金鱼终极版" ? "干爽去BGM终极版" : String(raw.current || cfgs[0].name);
    this.settings = {
      configs: cfgs,
      current: curMigrated,
      mode: String(raw.mode || "自动"),
      recent: recent.map(String).filter(Boolean),
      demo: isDemo,
      theme: String(raw.theme || "dark"),
      watchDir,
      rootSeen: raw.rootSeen || [],
      deletedConfigs: [...deletedSet],
      configsCustomized,
    };

    // 启动时与 workspace_data/config/user_config.json 进行双向对齐（确保默认 workspace_data 路径与 AI 设定一致）
    this.syncFromUserConfigJson(false);
  }

  syncFromUserConfigJson(emitToastOnUpdate = false) {
    try {
      if (!fs.existsSync(USER_CONFIG_JSON_FILE)) {
        this.syncToUserConfigJson();
        return false;
      }
      const st = fs.statSync(USER_CONFIG_JSON_FILE);
      this._userConfigMtime = st.mtimeMs;
      const ucfg = JSON.parse(fs.readFileSync(USER_CONFIG_JSON_FILE, "utf8").replace(/^\uFEFF/, ""));
      const p = (ucfg && typeof ucfg.paths === "object" && ucfg.paths) ? ucfg.paths : {};

      const isTemplateUninit = ucfg && ucfg.initialized === false;
      const pickDirField = (jsonVal, metaVal, defaultVal) => {
        if (isTemplateUninit && metaVal && path.resolve(metaVal).toLowerCase() !== path.resolve(defaultVal).toLowerCase()) {
          return normalizeWorkspaceDir(metaVal, defaultVal);
        }
        return normalizeWorkspaceDir(jsonVal || metaVal, defaultVal);
      };

      const nextProjectsRoot = pickDirField(
        p.projects_root_dir,
        this.proMeta.projectsRootDir,
        DEFAULT_WORKSPACE_PATHS.projectsRootDir
      );
      const nextWatch = pickDirField(
        p.h3_prompts_dir,
        this.settings.watchDir,
        DEFAULT_WORKSPACE_PATHS.watchDir
      );
      const nextDraftScripts = pickDirField(
        p.draft_scripts_dir,
        this.proMeta.draftScriptsDir,
        DEFAULT_WORKSPACE_PATHS.draftScriptsDir
      );
      const nextDraftSb = pickDirField(
        p.draft_storyboard_dir,
        this.proMeta.draftStoryboardDir,
        DEFAULT_WORKSPACE_PATHS.draftStoryboardDir
      );
      const nextFinalSb = pickDirField(
        p.final_scripts_dir,
        this.proMeta.finalStoryboardDir,
        DEFAULT_WORKSPACE_PATHS.finalStoryboardDir
      );
      const nextFinalPanels = pickDirField(
        p.final_panels_dir,
        this.proMeta.finalPanelsDir,
        DEFAULT_WORKSPACE_PATHS.finalPanelsDir
      );
      const nextVideoOut = pickDirField(
        p.video_output_dir,
        this.proMeta.videoOutputDir,
        DEFAULT_WORKSPACE_PATHS.videoOutputDir
      );

      let changed = false;
      const changedLabels = [];
      if (this.proMeta.projectsRootDir !== nextProjectsRoot) {
        this.proMeta.projectsRootDir = nextProjectsRoot;
        changed = true;
        changedLabels.push("短剧项目总目录");
      }
      if (this.settings.watchDir !== nextWatch) {
        this.settings.watchDir = nextWatch;
        changed = true;
        changedLabels.push("提示词目录");
      }
      if (this.proMeta.draftScriptsDir !== nextDraftScripts) {
        this.proMeta.draftScriptsDir = nextDraftScripts;
        changed = true;
        changedLabels.push("初稿剧本目录");
      }
      if (this.proMeta.draftStoryboardDir !== nextDraftSb) {
        this.proMeta.draftStoryboardDir = nextDraftSb;
        changed = true;
        changedLabels.push("初稿分镜目录");
      }
      if (this.proMeta.finalStoryboardDir !== nextFinalSb) {
        this.proMeta.finalStoryboardDir = nextFinalSb;
        changed = true;
        changedLabels.push("定稿剧本目录");
      }
      if (this.proMeta.finalPanelsDir !== nextFinalPanels) {
        this.proMeta.finalPanelsDir = nextFinalPanels;
        changed = true;
        changedLabels.push("定稿分镜图目录");
      }
      if (this.proMeta.videoOutputDir !== nextVideoOut) {
        this.proMeta.videoOutputDir = nextVideoOut;
        changed = true;
        changedLabels.push("视频片段输出目录");
      }

      // 同步 AI 在 user_config.json 中修改的生图平台、视频引擎、Flow 配置与 H3 工作流设定
      if (ucfg && typeof ucfg.default_platform === "string") {
        const dp = ucfg.default_platform.trim().toLowerCase();
        if ((dp === "grok" || dp === "gpt") && this.proMeta.defaultImagePlatform !== dp) {
          this.proMeta.defaultImagePlatform = dp;
          changed = true;
          changedLabels.push(`生图平台(${dp.toUpperCase()})`);
        }
      }

      if (ucfg && typeof ucfg.video_engine === "string") {
        const ve = ucfg.video_engine.trim().toLowerCase();
        if (ve === "flow" && this.proMeta.activePlatformEngine !== "flow") {
          this.proMeta.activePlatformEngine = "flow";
          changed = true;
          changedLabels.push("视频引擎(Flow)");
        } else if ((ve === "rh" || ve === "colab") && this.proMeta.activePlatformEngine !== "rh") {
          this.proMeta.activePlatformEngine = "rh";
          changed = true;
          changedLabels.push(`视频引擎(${ve.toUpperCase()})`);
        }
      }

      const fc = (ucfg && typeof ucfg.flow_config === "object" && ucfg.flow_config) || null;
      if (fc) {
        const modelLabelMap = {
          veo_3_1_fast: "Veo 3.1 - Fast",
          veo_3_1_lite: "Veo 3.1 - Lite",
          veo_3_1_quality: "Veo 3.1 - Quality",
          omni_1_2_flash: "Omni 1.2 Flash",
          omni_1_2_pro: "Omni 1.2 Pro",
        };
        if (fc.model && typeof fc.model === "string") {
          const rawM = fc.model.trim();
          let nextModelId = rawM;
          let nextModelLabel = modelLabelMap[rawM] || rawM;
          if (/1\.2.*pro/i.test(rawM)) {
            nextModelId = "omni_1_2_pro";
            nextModelLabel = "Omni 1.2 Pro";
          } else if (/1\.2|omni/i.test(rawM)) {
            nextModelId = "omni_1_2_flash";
            nextModelLabel = "Omni 1.2 Flash";
          } else if (/fast/i.test(rawM)) {
            nextModelId = "veo_3_1_fast";
            nextModelLabel = "Veo 3.1 - Fast";
          } else if (/quality/i.test(rawM)) {
            nextModelId = "veo_3_1_quality";
            nextModelLabel = "Veo 3.1 - Quality";
          } else if (/lite/i.test(rawM)) {
            nextModelId = "veo_3_1_lite";
            nextModelLabel = "Veo 3.1 - Lite";
          }
          if (this.proMeta.flowModelId !== nextModelId || this.proMeta.flowModelLabel !== nextModelLabel) {
            this.proMeta.flowModelId = nextModelId;
            this.proMeta.flowModelLabel = nextModelLabel;
            changed = true;
            changedLabels.push(`Flow模型(${nextModelLabel})`);
          }
        }
        if (fc.ref_mode && String(this.proMeta.flowRefMode || "ingredients") !== String(fc.ref_mode)) {
          this.proMeta.flowRefMode = String(fc.ref_mode);
          changed = true;
          changedLabels.push(`Flow参考模式(${fc.ref_mode})`);
        }
        if (fc.aspect_ratio && String(this.proMeta.flowAspectRatio || "9:16") !== String(fc.aspect_ratio)) {
          this.proMeta.flowAspectRatio = String(fc.aspect_ratio);
          changed = true;
          changedLabels.push(`Flow比例(${fc.aspect_ratio})`);
        }
        if (fc.resolution && String(this.proMeta.flowResolution || "720p") !== String(fc.resolution)) {
          this.proMeta.flowResolution = String(fc.resolution);
          changed = true;
          changedLabels.push(`Flow分辨率(${fc.resolution})`);
        }
        if (fc.duration !== undefined && Number(this.proMeta.flowDurationSec || 8) !== Number(fc.duration)) {
          this.proMeta.flowDurationSec = Number(fc.duration || 8);
          changed = true;
          changedLabels.push(`Flow时长(${fc.duration}s)`);
        }
        if (fc.batch_count !== undefined && Number(this.proMeta.flowBatchCount || 1) !== Number(fc.batch_count)) {
          this.proMeta.flowBatchCount = Number(fc.batch_count || 1);
          changed = true;
          changedLabels.push(`Flow每次条数(x${fc.batch_count})`);
        }
      }

      if (ucfg && Array.isArray(ucfg.ai_active_engines)) {
        const prevList = JSON.stringify(this._aiExternalActiveEngines || []);
        const nextList = ucfg.ai_active_engines.map((x) => String(x).toLowerCase());
        if (prevList !== JSON.stringify(nextList)) {
          this._aiExternalActiveEngines = nextList;
          this.emitState();
        }
      }

      // 同步 AI 在 user_config.json 中显式修改的 H3 工作流与参数设定（启动时以软件本地配置为准；运行期仅响应带 _aiExplicitUpdate 标记的显式指令）
      const hw = (ucfg && typeof ucfg.h3_workflow === "object" && ucfg.h3_workflow) || null;
      let clearAiExplicitFlag = false;
      if (emitToastOnUpdate && hw && hw._aiExplicitUpdate === true) {
        clearAiExplicitFlag = true;
        const validStrats = ["hybrid", "web_only", "api_only", "colab_only", "web+api", "web+colab", "api+colab", "web+api+colab"];
        const isComboStrat = /^(web|api|flow|colab|vids|dreamina|higgsfield|rh_enhanced)(\+(web|api|flow|colab|vids|dreamina|higgsfield|rh_enhanced))*$/.test(String(hw.dispatch_strategy || ""));
        if (hw.dispatch_strategy && (validStrats.includes(String(hw.dispatch_strategy)) || isComboStrat || String(hw.dispatch_strategy) === "flow_only" || String(hw.dispatch_strategy) === "vids_only")) {
          if (this.proMeta.dispatchStrategy !== String(hw.dispatch_strategy)) {
            this.proMeta.dispatchStrategy = String(hw.dispatch_strategy);
            changed = true;
            changedLabels.push(`算力调度策略(${hw.dispatch_strategy})`);
          }
        }
        if (hw.current && typeof hw.current === "string") {
          const targetName = hw.current.trim();
          if (targetName) {
            let matchCfg = this.settings.configs.find(
              (c) => c.name === targetName || c.workflowId === targetName || c.name.includes(targetName)
            );
            if (!matchCfg && this.settings.configs.length > 0) {
              const baseCfg = this.getCurrentConfig() || this.settings.configs[0];
              const defCfg = this.newDefaultConfig(targetName);
              matchCfg = {
                ...defCfg,
                keys: Array.isArray(baseCfg.keys) ? [...baseCfg.keys] : [],
                workflowId: hw.workflow_id ? String(hw.workflow_id) : defCfg.workflowId,
              };
              this.settings.configs.push(matchCfg);
              changed = true;
              changedLabels.push(`新增工作流(${targetName})`);
            }
            if (matchCfg && this.settings.current !== matchCfg.name) {
              this.settings.current = matchCfg.name;
              changed = true;
              changedLabels.push(`切换工作流(${matchCfg.name})`);
            }
          }
        }
        const activeCfg = this.getCurrentConfig();
        if (activeCfg) {
          const syncCfgField = (jsonKey, cfgKey, label, isNum = false) => {
            if (hw[jsonKey] === undefined || hw[jsonKey] === null || hw[jsonKey] === "") return;
            const nextVal = isNum ? Number(hw[jsonKey]) : String(hw[jsonKey]);
            if (isNum && isNaN(nextVal)) return;
            if (String(activeCfg[cfgKey] ?? "") !== String(nextVal)) {
              activeCfg[cfgKey] = nextVal;
              changed = true;
              changedLabels.push(label);
            }
          };
          syncCfgField("workflow_id", "workflowId", "Workflow ID", false);
          syncCfgField("quality_preset", "qualityPreset", "画质档位", false);
          syncCfgField("megapixels", "megapixels", "分辨率(MP)", true);
          syncCfgField("steps", "steps", "采样步数", true);
          syncCfgField("transition_step", "transitionStep", "二阶段切高分步数", true);
          syncCfgField("lowres_scale", "lowresScale", "一阶段低分比例", true);
          syncCfgField("shift", "shift", "时间偏移(Shift)", true);
          syncCfgField("frame_rate", "frameRate", "输出帧率(FPS)", true);
          syncCfgField("crf", "crf", "画质压缩(CRF)", true);
        }
      }

      if (changed) {
        this.saveSettings();
        this.saveProMeta();
        if (emitToastOnUpdate) {
          if (this.promptFile && fs.existsSync(this.promptFile)) {
            this.loadProject(this.promptFile, true);
          } else {
            this.initDefaultProject();
          }
          this.log(`🤖 已自动同步 AI 设定更新：${changedLabels.join("、")}`);
          this.emitToast(`🤖 已自动同步 AI 设定变更：${changedLabels.join("、")}`, "success");
          this.emitState();
        }
      }
      // 启动时将软件本地真实配置回写至 user_config.json；运行期显式同步后清除一次性标记 _aiExplicitUpdate
      if (!emitToastOnUpdate || clearAiExplicitFlag || !ucfg.paths || Object.keys(p).length < 6 || !ucfg.h3_workflow || !ucfg.flow_config) {
        this.syncToUserConfigJson();
      }
      return changed;
    } catch {
      return false;
    }
  }

  syncToUserConfigJson() {
    try {
      this._lastUserConfigSaveTs = Date.now();
      let ucfg = {
        initialized: true,
        deploy_scope: "full",
      };
      if (fs.existsSync(USER_CONFIG_JSON_FILE)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(USER_CONFIG_JSON_FILE, "utf8").replace(/^\uFEFF/, ""));
          if (parsed && typeof parsed === "object") ucfg = parsed;
        } catch (_swallowErr) { typeof __swallow === "function" && __swallow("settings_store.cjs:syncToUserConfigJson", _swallowErr); }
      }
      ucfg.default_platform = this.proMeta.defaultImagePlatform || ucfg.default_platform || "grok";
      const curCfg = this.getCurrentConfig();
      const chState = this.parseDispatchChannels(this.proMeta.dispatchStrategy || "web+api");
      const isColabActive =
        this.proMeta.activePlatformEngine !== "flow" &&
        Boolean(chState.colab && !chState.web && !chState.api);
      ucfg.video_engine = this.proMeta.activePlatformEngine === "flow" ? "flow" : isColabActive ? "colab" : "rh";
      ucfg.flow_config = {
        model: this.proMeta.flowModelId || "veo_3_1_lite",
        model_label: this.proMeta.flowModelLabel || "Veo 3.1 - Lite",
        ref_mode: this.proMeta.flowRefMode || "ingredients",
        aspect_ratio: this.proMeta.flowAspectRatio || "9:16",
        resolution: this.proMeta.flowResolution || "720p",
        duration: Number(this.proMeta.flowDurationSec || 8),
        batch_count: Number(this.proMeta.flowBatchCount || 1),
      };
      ucfg.paths = {
        projects_root_dir: this.proMeta.projectsRootDir || DEFAULT_WORKSPACE_PATHS.projectsRootDir,
        drama_project_structure: ["01_剧本", "02_图片与分镜", "03_视频提示词", "04_生成成片"],
        h3_prompts_dir: this.settings.watchDir || DEFAULT_WORKSPACE_PATHS.watchDir,
        draft_scripts_dir: this.proMeta.draftScriptsDir || DEFAULT_WORKSPACE_PATHS.draftScriptsDir,
        draft_storyboard_dir: this.proMeta.draftStoryboardDir || DEFAULT_WORKSPACE_PATHS.draftStoryboardDir,
        final_scripts_dir: this.proMeta.finalStoryboardDir || DEFAULT_WORKSPACE_PATHS.finalStoryboardDir,
        final_panels_dir: this.proMeta.finalPanelsDir || DEFAULT_WORKSPACE_PATHS.finalPanelsDir,
        video_output_dir: this.proMeta.videoOutputDir || DEFAULT_WORKSPACE_PATHS.videoOutputDir,
      };
      if (curCfg) {
        ucfg.h3_workflow = {
          current: curCfg.name || "H3",
          workflow_id: curCfg.workflowId || "",
          dispatch_strategy: this.proMeta.dispatchStrategy || "hybrid",
          quality_preset: curCfg.qualityPreset || "high",
          megapixels: curCfg.megapixels !== undefined && curCfg.megapixels !== "" ? Number(curCfg.megapixels) : 0.8,
          steps: curCfg.steps !== undefined && curCfg.steps !== "" ? Number(curCfg.steps) : 8,
          transition_step: curCfg.transitionStep !== undefined ? curCfg.transitionStep : 3,
          lowres_scale: curCfg.lowresScale !== undefined ? curCfg.lowresScale : 0.6,
          shift: curCfg.shift !== undefined && curCfg.shift !== "" ? curCfg.shift : 5,
          frame_rate: curCfg.frameRate !== undefined && curCfg.frameRate !== "" ? Number(curCfg.frameRate) : 24,
          crf: curCfg.crf !== undefined && curCfg.crf !== "" ? Number(curCfg.crf) : 19,
        };
      }
      atomicWriteFileSync(USER_CONFIG_JSON_FILE, JSON.stringify(ucfg, null, 2), "utf8");
      try {
        this._userConfigMtime = fs.statSync(USER_CONFIG_JSON_FILE).mtimeMs;
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("settings_store.cjs:syncToUserConfigJson", _swallowErr); }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("settings_store.cjs:syncToUserConfigJson", _swallowErr); }
  }

  saveSettings() {
    try {
      this._lastSelfSaveTs = Date.now();
      const outCfgs = this.settings.configs.map((c) => {
        const oc = { ...c };
        oc.keys = (c.keys || []).filter(Boolean).map((k) => encryptKeyForStorage(k));
        return oc;
      });
      const out = {
        configs: outCfgs,
        current: this.settings.current,
        mode: this.settings.mode,
        recent: (this.settings.recent || []).slice(0, 10),
        demo: Boolean(this.settings.demo),
        theme: this.settings.theme,
        watchDir: this.settings.watchDir,
        rootSeen: this.settings.rootSeen || [],
        deletedConfigs: Array.isArray(this.settings.deletedConfigs) ? this.settings.deletedConfigs : [],
        configsCustomized: Boolean(this.settings.configsCustomized),
      };
      const jsonStr = JSON.stringify(out, null, 2);
      // macOS / Linux：配置里有账号 Key，只允许当前用户读写（Windows 忽略 mode）
      atomicWriteFileSync(SETTINGS_FILE, jsonStr, { encoding: "utf8", mode: 0o600 });
      try {
        fs.chmodSync(SETTINGS_FILE, 0o600);
      } catch (_swallowErr) { typeof __swallow === "function" && __swallow("settings_store.cjs:saveSettings", _swallowErr); }
    } catch (_swallowErr) { typeof __swallow === "function" && __swallow("settings_store.cjs:saveSettings", _swallowErr); }
  }
  }
  for (const key of Object.getOwnPropertyNames(_Mixin.prototype)) {
    if (key !== "constructor") proto[key] = _Mixin.prototype[key];
  }
}

module.exports = { attachSettingsStoreMethods };
