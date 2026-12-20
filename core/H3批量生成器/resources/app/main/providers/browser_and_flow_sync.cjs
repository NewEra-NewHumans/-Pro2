"use strict";

/**
 * 浏览器分身扫描、LevelDB 会话解码与 Flow 同步服务模块（从 H3StudioRunnerEngine 无损拆离的独立插件模块）
 */

const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const https = require("node:https");
const crypto = require("node:crypto");
const { spawn, execFile } = require("node:child_process");
const { swallow: __swallow } = require("../core/swallow.cjs");
const { isAllowedBrowserExe } = require("../core/browser_exe_guard.cjs");

function attachBrowserAndFlowSyncMethods(proto, {
  app,
  BrowserWindow,
  session,
  shell,
  clipboard = null,
  APPDATA_DIR,
  WORKFLOW_ROOT_DIR,
  protectCookieForDisk,
  getQuitting,
  isHeadlessTest,
  smokeMode,
  isElectronRuntime,
  PYTHON_CMD = "python",
  LOCAL_API_TOKEN = "",
}) {
  class _Mixin {
  getDefaultChromeUserDataDir() {
    if (process.platform === "win32") {
      const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
      return path.join(localApp, "Google", "Chrome", "User Data");
    }
    if (process.platform === "darwin") {
      return path.join(os.homedir(), "Library", "Application Support", "Google", "Chrome");
    }
    return path.join(os.homedir(), ".config", "google-chrome");
  }

  getChromeUserDataDir() {
    const customDir = String((this.proMeta && this.proMeta.customChromeUserDataDir) || "").trim();
    if (customDir && fs.existsSync(customDir)) {
      // 如果用户直接选进了单个分身子文件夹（例如選中了 Default 或 Profile 1，内部直接有 Preferences 且无子分身目录），自动向上提一级作为根扫描目录
      const hasDirectPrefs = fs.existsSync(path.join(customDir, "Preferences")) || fs.existsSync(path.join(customDir, "Local Storage"));
      const hasLocalState = fs.existsSync(path.join(customDir, "Local State")) || fs.existsSync(path.join(customDir, "Default"));
      if (hasDirectPrefs && !hasLocalState) {
        return path.dirname(customDir);
      }
      return customDir;
    }
    if (isHeadlessTest) {
      return path.join(APPDATA_DIR, "Chrome_Headless_Sandbox");
    }
    return this.getDefaultChromeUserDataDir();
  }

  getFlowIsolatedUserDataDir(browserType = "chrome", profileDir = "Default") {
    const bt = String(browserType || "chrome").toLowerCase().replace(/[^a-z0-9_-]+/g, "_");
    const pd = String(profileDir || "Default").replace(/[^a-zA-Z0-9_-]+/g, "_");
    const dir = path.join(WORKFLOW_ROOT_DIR, ".runtime", "flow_profiles", `${bt}_${pd}`);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  isRhSandboxProfile(profileDir) {
    const raw = String(profileDir || "").trim();
    if (!raw) return false;
    if (/^rh_sandbox_\d+$/i.test(raw)) return true;
    const seats = Array.isArray(this.proMeta && this.proMeta.webSeats) ? this.proMeta.webSeats : [];
    const hit = seats.find((s) => s && s.profileDir === raw);
    return Boolean(hit && hit.isSandbox);
  }

  getRhWebIsolatedUserDataDir(profileDir = "rh_sandbox_1", { ensureDir = true } = {}) {
    const sandboxManager = require("../core/sandbox_manager.cjs");
    return sandboxManager.getSandboxUserDataDir(WORKFLOW_ROOT_DIR, "rh_web", profileDir, "chrome", { ensureDir });
  }

  resolveRhSeatCustomStorage(profileDir) {
    const raw = String(profileDir || "").trim();
    if (!raw) return null;
    const seats = Array.isArray(this.proMeta && this.proMeta.webSeats) ? this.proMeta.webSeats : [];
    const hit = seats.find((s) => s && s.profileDir === raw);
    if (hit && hit.customUserDataDir) {
      let hubCdpPort = 0;
      if (hit.hubAccountId && this.identityHubManager && this.identityHubManager.state && Array.isArray(this.identityHubManager.state.accounts)) {
        const linked = this.identityHubManager.state.accounts.find((a) => a && a.id === hit.hubAccountId);
        if (linked && Number.isFinite(Number(linked.cdpPort))) hubCdpPort = Number(linked.cdpPort);
      }
      return {
        userDataDir: String(hit.customUserDataDir),
        profileDirName: String(hit.customProfileDir || "Default"),
        isCustomUserDataDir: true,
        isSandbox: true,
        ...(hubCdpPort > 0 ? { cdpPort: hubCdpPort } : {}),
      };
    }
    if (this.identityHubManager && typeof this.identityHubManager.resolveAccountProfileLocation === "function") {
      const hubAccs =
        this.identityHubManager.state && Array.isArray(this.identityHubManager.state.accounts)
          ? this.identityHubManager.state.accounts
          : [];
      const hubAcc = hubAccs.find((a) => a && a.id === raw);
      if (hubAcc) {
        const loc = this.identityHubManager.resolveAccountProfileLocation(hubAcc);
        if (loc && loc.userDataDir) {
          const hubCdpPort = Number.isFinite(Number(hubAcc.cdpPort)) ? Number(hubAcc.cdpPort) : 0;
          return {
            userDataDir: String(loc.userDataDir),
            profileDirName: String(loc.profileDir || "Default"),
            isCustomUserDataDir: true,
            isSandbox: true,
            ...(hubCdpPort > 0 ? { cdpPort: hubCdpPort } : {}),
          };
        }
      }
    }
    return null;
  }

  resolveChromeProfileLaunchTarget(profileDir) {
    const baseUserDataDir = this.getChromeUserDataDir();
    const defaultUserDataDir = this.getDefaultChromeUserDataDir();
    const rawProf = String(profileDir || "Default").trim();
    const customStorage = this.resolveRhSeatCustomStorage(rawProf);
    if (customStorage) {
      return customStorage;
    }
    if (this.isRhSandboxProfile(rawProf)) {
      return {
        userDataDir: this.getRhWebIsolatedUserDataDir(rawProf, { ensureDir: true }),
        profileDirName: "Default",
        isCustomUserDataDir: true,
        isSandbox: true,
      };
    }
    if (rawProf.includes("/") || rawProf.includes("\\")) {
      const fullProfPath = path.join(baseUserDataDir, rawProf);
      return {
        userDataDir: path.dirname(fullProfPath),
        profileDirName: path.basename(fullProfPath),
        isCustomUserDataDir: true,
      };
    }
    const isCustom = path.resolve(baseUserDataDir).toLowerCase() !== path.resolve(defaultUserDataDir).toLowerCase();
    return {
      userDataDir: baseUserDataDir,
      profileDirName: rawProf,
      isCustomUserDataDir: isCustom,
    };
  }

  getChromeExePath() {
    if (process.platform === "win32") {
      const cands = [
        "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
        "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
        path.join(process.env.LOCALAPPDATA || "", "Google", "Chrome", "Application", "chrome.exe"),
      ];
      for (const c of cands) {
        if (c && fs.existsSync(c)) return c;
      }
      return "chrome.exe";
    }
    if (process.platform === "darwin") {
      // MAC-PORT: 系统 /Applications 和用户 ~/Applications 都找
      const macCands = [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        path.join(os.homedir(), "Applications", "Google Chrome.app", "Contents", "MacOS", "Google Chrome"),
      ];
      return macCands.find((c) => fs.existsSync(c)) || macCands[0];
    }
    return "google-chrome";
  }

  detectInstalledBrowserSpec(browserType) {
    const bt = String(browserType || "chrome").toLowerCase();
    const localApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    const roamingApp = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    const pickFirst = (arr) => arr.find((p) => p && fs.existsSync(p)) || "";
    if (bt === "edge") {
      return {
        browserType: "edge",
        browserName: "Edge",
        exe: pickFirst([
          "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
          "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
          path.join(localApp, "Microsoft", "Edge", "Application", "msedge.exe"),
        ]),
        userDataDir: path.join(localApp, "Microsoft", "Edge", "User Data"),
      };
    }
    if (bt === "brave") {
      return {
        browserType: "brave",
        browserName: "Brave",
        exe: pickFirst([
          "C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
          "C:\\Program Files (x86)\\BraveSoftware\\Brave-Browser\\Application\\brave.exe",
          path.join(localApp, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
        ]),
        userDataDir: path.join(localApp, "BraveSoftware", "Brave-Browser", "User Data"),
      };
    }
    return {
      browserType: "chrome",
      browserName: "Chrome",
      exe: this.getChromeExePath(),
      userDataDir: this.getChromeUserDataDir(),
    };
  }

  scanAllBrowserProfiles() {
    const allProfiles = [];
    const browserCounts = { chrome: 0, edge: 0, brave: 0 };

    // 1) Chrome（复用现有成熟扫描逻辑）
    const chromeSpec = this.detectInstalledBrowserSpec("chrome");
    const chromeRes = this.scanChromeProfiles();
    for (const p of (chromeRes && chromeRes.profiles) || []) {
      allProfiles.push({
        ...p,
        browserType: "chrome",
        browserName: "Chrome",
        browserExe: chromeSpec.exe,
        userDataDir: chromeSpec.userDataDir,
        profileKey: `chrome::${p.profileDir}`,
      });
      browserCounts.chrome++;
    }

    // 2) Edge & Brave（同属 Chromium 家族，统一读取 Local State + Preferences）
    for (const bt of ["edge", "brave"]) {
      const spec = this.detectInstalledBrowserSpec(bt);
      if (!spec.userDataDir || !fs.existsSync(spec.userDataDir)) continue;
      let infoCache = {};
      try {
        const lsPath = path.join(spec.userDataDir, "Local State");
        if (fs.existsSync(lsPath)) {
          const ls = JSON.parse(fs.readFileSync(lsPath, "utf8").replace(/^\uFEFF/, ""));
          infoCache = (ls && ls.profile && ls.profile.info_cache) || {};
        }
      } catch {}
      const dirs = [];
      try {
        for (const ent of fs.readdirSync(spec.userDataDir, { withFileTypes: true })) {
          if (!ent.isDirectory()) continue;
          if (ent.name === "Default" || /^Profile\s+\d+$/i.test(ent.name)) {
            const full = path.join(spec.userDataDir, ent.name);
            if (fs.existsSync(path.join(full, "Preferences")) || fs.existsSync(path.join(full, "Network", "Cookies"))) {
              dirs.push(ent.name);
            }
          }
        }
      } catch {}
      for (const pDir of dirs) {
        const info = infoCache[pDir] || {};
        let name = info.name || pDir;
        let userName = info.user_name || "";
        try {
          const prefPath = path.join(spec.userDataDir, pDir, "Preferences");
          if (fs.existsSync(prefPath)) {
            const pRaw = JSON.parse(fs.readFileSync(prefPath, "utf8").replace(/^\uFEFF/, ""));
            if (pRaw?.profile?.name && !/^Person\s+\d+$/i.test(pRaw.profile.name)) name = pRaw.profile.name;
            if (!userName && Array.isArray(pRaw?.account_info) && pRaw.account_info[0]?.email) {
              userName = pRaw.account_info[0].email;
            }
          }
        } catch {}
        const flowSession = this.inspectProfileFlowSession(spec.userDataDir, pDir, info);
        allProfiles.push({
          profileDir: pDir,
          profileKey: `${bt}::${pDir}`,
          browserType: bt,
          browserName: spec.browserName,
          browserExe: spec.exe,
          userDataDir: spec.userDataDir,
          name,
          userName,
          flowEmail: flowSession.flowEmail || userName || "",
          flowStatus: flowSession.flowStatus || (userName ? "google_logged" : "unlinked"),
          flowSummaryText: flowSession.flowSummaryText || `${spec.browserName} 分身`,
          isWorkerSeries: /^用户\s*\d+$/i.test(name) || /^rh[\s_-]*\d+/i.test(name) || /^\d+$/.test(name),
          isPersonalHint: false,
          isProtected: false,
        });
        browserCounts[bt]++;
      }
    }

    return {
      ok: true,
      userDataDir: chromeSpec.userDataDir,
      total: allProfiles.length,
      browserCounts,
      profiles: allProfiles,
    };
  }

  scanChromeProfiles() {
    const userDataDir = this.getChromeUserDataDir();
    const localStatePath = path.join(userDataDir, "Local State");
    const importedMap = new Map(
      (Array.isArray(this.proMeta.webSeats) ? this.proMeta.webSeats : []).map((s) => [s.profileDir, s])
    );
    const protectedSet = new Set(Array.isArray(this.proMeta.protectedProfiles) ? this.proMeta.protectedProfiles : []);
    const list = [];

    const argbToHex = (val) => {
      if (typeof val !== "number" || isNaN(val)) return "";
      const rgb = (val >>> 0) & 0xffffff;
      if (rgb === 0) return "";
      return "#" + rgb.toString(16).padStart(6, "0");
    };

    const NON_PROFILE_DIRS = new Set([
      "autofillstates", "browsermetrics", "certificaterevocation", "component_crx_cache",
      "componentupdater", "crashpad", "crowddeny", "crowd deny", " desktopsharinghub",
      "extensions", "fileTypepolicies", "filetypepolicies", "firstpartysetspreloaded",
      "graphitecache", "grshadercache", "guest profile", "hyphen-data", "meipreload",
      " MediaFoundationWidevineCdm", "nativeMessagingHosts", "network", "ondeviceheadsuggestmodel",
      "optimizationguide", "optimization_guide_model_store", "origintrials", "pkimetadata",
      "pnacl", "recoveryimproved", "resources", "safe browsing", "safebrowsing", "safetytips",
      "screen_ai", "shadercache", "segmentation_platform", " snapshots", "spellcheck",
      "sslerrorassistant", "subresource filter", "swreporter", "system profile", "thirdparty",
      "tpcdmetadata", "trusttokens", " vital", "variations", "widevinecdm", "zxcvbndata",
    ]);

    const looksLikeProfileFolder = (dirPath) => {
      try {
        return (
          fs.existsSync(path.join(dirPath, "Preferences")) ||
          fs.existsSync(path.join(dirPath, "Local Storage")) ||
          fs.existsSync(path.join(dirPath, "Network", "Cookies")) ||
          fs.existsSync(path.join(dirPath, "Cookies"))
        );
      } catch {
        return false;
      }
    };

    const readProfilePrefsMeta = (dirPath, fallbackName) => {
      const meta = { name: fallbackName };
      try {
        const prefPath = path.join(dirPath, "Preferences");
        if (fs.existsSync(prefPath)) {
          const pRaw = JSON.parse(fs.readFileSync(prefPath, "utf8").replace(/^\uFEFF/, ""));
          const pName = pRaw?.profile?.name;
          if (pName && typeof pName === "string" && pName.trim() && !/^Person\s+\d+$/i.test(pName.trim())) {
            meta.name = pName.trim();
          }
          if (Array.isArray(pRaw?.account_info) && pRaw.account_info[0]?.email) {
            meta.user_name = pRaw.account_info[0].email;
          }
        }
      } catch {}
      return meta;
    };

    let infoCache = {};
    try {
      if (fs.existsSync(localStatePath)) {
        const raw = JSON.parse(fs.readFileSync(localStatePath, "utf8").replace(/^\uFEFF/, ""));
        infoCache = (raw && raw.profile && raw.profile.info_cache) || {};
      }
    } catch {}

    const entryMap = new Map();
    for (const [k, v] of Object.entries(infoCache)) {
      if (fs.existsSync(path.join(userDataDir, k))) {
        entryMap.set(k, v);
      }
    }

    // 深度扫描目录：兼容 (1) 标准 Default/Profile N，(2) 用户自定义命名的分身目录，(3) 独立 --user-data-dir 多开总目录（每个子文件夹内含 Default 或 User Data/Default）
    if (fs.existsSync(userDataDir)) {
      try {
        for (const d of fs.readdirSync(userDataDir, { withFileTypes: true })) {
          if (!d.isDirectory()) continue;
          const dNameLow = d.name.toLowerCase().trim();
          if (NON_PROFILE_DIRS.has(dNameLow) || dNameLow.startsWith(".")) continue;
          if (entryMap.has(d.name)) continue;

          const subFull = path.join(userDataDir, d.name);
          if (d.name === "Default" || /^Profile\s+\d+$/i.test(d.name) || looksLikeProfileFolder(subFull)) {
            entryMap.set(d.name, readProfilePrefsMeta(subFull, d.name));
            continue;
          }

          // 检测是否为独立 --user-data-dir 实例目录（例如 D:\多开浏览器\01\Default 或 D:\多开浏览器\01\User Data\Default）
          const candidateRoots = [
            { root: subFull, relPrefix: d.name },
            { root: path.join(subFull, "User Data"), relPrefix: path.join(d.name, "User Data") },
          ];
          for (const cand of candidateRoots) {
            if (!fs.existsSync(cand.root)) continue;
            let subInfoCache = {};
            try {
              const subLs = path.join(cand.root, "Local State");
              if (fs.existsSync(subLs)) {
                const rawLs = JSON.parse(fs.readFileSync(subLs, "utf8").replace(/^\uFEFF/, ""));
                subInfoCache = (rawLs && rawLs.profile && rawLs.profile.info_cache) || {};
              }
            } catch {}
            let foundInCand = false;
            try {
              for (const sd of fs.readdirSync(cand.root, { withFileTypes: true })) {
                if (!sd.isDirectory()) continue;
                const sdLow = sd.name.toLowerCase().trim();
                if (NON_PROFILE_DIRS.has(sdLow) || sdLow.startsWith(".")) continue;
                const sdFull = path.join(cand.root, sd.name);
                if (sd.name === "Default" || /^Profile\s+\d+$/i.test(sd.name) || looksLikeProfileFolder(sdFull)) {
                  const relKey = path.join(cand.relPrefix, sd.name);
                  const lsInfo = subInfoCache[sd.name] || {};
                  const prefInfo = readProfilePrefsMeta(sdFull, d.name);
                  const displayName =
                    sd.name === "Default"
                      ? d.name
                      : `${d.name} - ${lsInfo.name || prefInfo.name || sd.name}`;
                  entryMap.set(relKey, {
                    ...prefInfo,
                    ...lsInfo,
                    name: displayName,
                  });
                  foundInCand = true;
                }
              }
            } catch {}
            if (foundInCand) break;
          }
        }
      } catch {}
    }

    const entries = [...entryMap.entries()];

    for (const [profileDir, info] of entries) {
      const name = String(info?.name || info?.shortcut_name || profileDir).trim();
      const userName = String(info?.user_name || "").trim();
      const avatarIcon = String(info?.avatar_icon || "");
      const fillHex = argbToHex(info?.default_avatar_fill_color) || argbToHex(info?.profile_highlight_color);

      // 识别头像类型：还原 Chrome 原生头像样式（如「动画」西瓜头像、「鸿图」绿色头像、「用户1~N」淡蓝头像及自定义图片）
      let avatarStyle = "blue-user";
      let avatarColor = fillHex || "#8ab4f8";
      if (name === "动画" || /56|watermelon/i.test(avatarIcon)) {
        avatarStyle = "watermelon";
        avatarColor = "#f43f5e";
      } else if (name === "鸿图" || /green/i.test(avatarIcon) || fillHex === "#81c995" || fillHex === "#34a853") {
        avatarStyle = "green-user";
        avatarColor = "#86efac";
      } else if (fillHex) {
        avatarColor = fillHex;
      }

      let picturePath = "";
      try {
        const pDirFull = path.join(userDataDir, profileDir);
        const gaiaPic = info?.gaia_picture_file_name ? path.join(pDirFull, info.gaia_picture_file_name) : "";
        const defaultPic = path.join(pDirFull, "Google Profile Picture.png");
        if (gaiaPic && fs.existsSync(gaiaPic)) picturePath = gaiaPic;
        else if (fs.existsSync(defaultPic)) picturePath = defaultPic;
      } catch {}

      // 深度无锁检测该分身是否已登录 runninghub.ai（解析 Local Storage / IndexedDB 中的登录 Token、账号标识与有效期）
      const rhSession = this.inspectProfileRhSession(userDataDir, profileDir);
      const hasRhData = rhSession.hasRhData;
      // 同步无锁检测该分身内的 Google / Google Flow (labs.google) Cookies 与 OAuth 口令牌
      const flowSession = this.inspectProfileFlowSession(userDataDir, profileDir, info);

      const isWorkerSeries = /^用户\s*\d+$/i.test(name) || /^rh[\s_-]*\d+/i.test(name) || /^\d+$/.test(name);
      const isPersonalHint = !isWorkerSeries && (name === "动画" || name === "鸿图" || /chrome|个人|管理|公司|admin/i.test(name));
      const isProtected = protectedSet.has(profileDir);
      const isImported = importedMap.has(profileDir);

      list.push({
        profileDir,
        name,
        userName,
        avatarIcon,
        avatarStyle,
        avatarColor,
        picturePath,
        hasRhData,
        connStatus: rhSession.connStatus, // "connected" | "cached" | "unlinked"
        rhAccountLabel: rhSession.rhAccountLabel,
        rhCoins: rhSession.rhCoins,
        tokenExpireText: rhSession.tokenExpireText,
        flowStatus: flowSession.flowStatus, // "connected" | "google_logged" | "unlinked"
        flowEmail: flowSession.flowEmail,
        flowCookieSnippet: flowSession.flowCookieSnippet,
        flowToken: flowSession.flowToken,
        flowSummaryText: flowSession.flowSummaryText,
        isWorkerSeries,
        isPersonalHint,
        isProtected,
        isImported,
      });
    }

    // 默认按 Chrome 列表顺序（中文名称 localeCompare），前端同时支持一键切换「数字自然顺序（用户1, 用户2...）」
    list.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
    const isCustomDir = Boolean(this.proMeta && this.proMeta.customChromeUserDataDir && fs.existsSync(this.proMeta.customChromeUserDataDir));
    return {
      userDataDir,
      isCustomDir,
      total: list.length,
      profiles: list,
    };
  }

  snappyUncompressBlock(buf) {
    if (buf.length < 4) return null;
    let pos = 0;
    let ulen = 0;
    let shift = 0;
    while (pos < buf.length && shift < 28) {
      const b = buf[pos++];
      ulen |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
    }
    if (ulen <= 0 || ulen > 4 * 1024 * 1024 || ulen > buf.length * 32) return null;
    const out = Buffer.allocUnsafe(ulen);
    let op = 0;
    while (pos < buf.length && op < ulen) {
      const tag = buf[pos++];
      const type = tag & 0x03;
      if (type === 0) {
        let len = (tag >> 2) + 1;
        if (len > 60) {
          const extra = len - 60;
          if (pos + extra > buf.length) return null;
          len = 0;
          for (let i = 0; i < extra; i++) len |= buf[pos++] << (8 * i);
          len += 1;
        }
        if (len <= 0 || pos + len > buf.length || op + len > ulen) return null;
        buf.copy(out, op, pos, pos + len);
        pos += len;
        op += len;
      } else {
        let len = 0;
        let offset = 0;
        if (type === 1) {
          if (pos >= buf.length) return null;
          len = ((tag >> 2) & 0x07) + 4;
          offset = ((tag & 0xe0) << 3) | buf[pos++];
        } else if (type === 2) {
          if (pos + 2 > buf.length) return null;
          len = (tag >> 2) + 1;
          offset = buf[pos] | (buf[pos + 1] << 8);
          pos += 2;
        } else {
          if (pos + 4 > buf.length) return null;
          len = (tag >> 2) + 1;
          offset = buf[pos] | (buf[pos + 1] << 8) | (buf[pos + 2] << 16) | (buf[pos + 3] << 24);
          pos += 4;
        }
        if (offset <= 0 || offset > op || op + len > ulen) return null;
        for (let i = 0; i < len; i++) {
          out[op] = out[op - offset];
          op++;
        }
      }
    }
    return op === ulen && pos === buf.length ? out : null;
  }

  decodeLdbBlocks(raw) {
    try {
      if (!raw || raw.length < 64 || raw.length > 8 * 1024 * 1024) return raw;
      const chunks = [raw];

      // 优先按标准 LevelDB SSTable Footer -> Index Block 精准解压所有 Snappy 数据块（无视 256KB/8KB 限制）
      const readVarint = (buf, offset) => {
        let val = 0;
        let shift = 0;
        let pos = offset;
        while (pos < buf.length && shift < 56) {
          const b = buf[pos++];
          val += (b & 0x7f) * Math.pow(2, shift);
          if ((b & 0x80) === 0) return { val, next: pos };
          shift += 7;
        }
        return null;
      };

      const magicOff = raw.length - 8;
      const isSstable =
        raw[magicOff] === 0x57 &&
        raw[magicOff + 1] === 0xfb &&
        raw[magicOff + 2] === 0x80 &&
        raw[magicOff + 3] === 0x8b &&
        raw[magicOff + 4] === 0x24 &&
        raw[magicOff + 5] === 0x75 &&
        raw[magicOff + 6] === 0x47 &&
        raw[magicOff + 7] === 0xdb;

      if (isSstable) {
        try {
          const footerStart = raw.length - 48;
          const mOff = readVarint(raw, footerStart);
          const mSize = mOff ? readVarint(raw, mOff.next) : null;
          const iOff = mSize ? readVarint(raw, mSize.next) : null;
          const iSize = iOff ? readVarint(raw, iOff.next) : null;
          if (iOff && iSize && iOff.val >= 0 && iSize.val > 4 && iOff.val + iSize.val + 5 <= footerStart) {
            const idxComp = raw[iOff.val + iSize.val];
            const idxSlice = raw.subarray(iOff.val, iOff.val + iSize.val);
            const idxBuf = idxComp === 1 ? this.snappyUncompressBlock(idxSlice) : idxComp === 0 ? idxSlice : null;
            if (idxBuf && idxBuf.length >= 4) {
              const numRestarts = idxBuf.readUInt32LE(idxBuf.length - 4);
              const entriesEnd = idxBuf.length - 4 - numRestarts * 4;
              if (entriesEnd > 0 && entriesEnd <= idxBuf.length - 4) {
                let pos = 0;
                let decodedCount = 0;
                while (pos < entriesEnd) {
                  const sh = readVarint(idxBuf, pos);
                  const nsh = sh ? readVarint(idxBuf, sh.next) : null;
                  const vlen = nsh ? readVarint(idxBuf, nsh.next) : null;
                  if (!vlen) break;
                  const valStart = vlen.next + nsh.val;
                  const valEnd = valStart + vlen.val;
                  if (valEnd > entriesEnd) break;
                  const bOff = readVarint(idxBuf, valStart);
                  const bSize = bOff ? readVarint(idxBuf, bOff.next) : null;
                  if (bOff && bSize && bOff.val >= 0 && bSize.val > 0 && bOff.val + bSize.val + 5 <= footerStart) {
                    const bComp = raw[bOff.val + bSize.val];
                    if (bComp === 1) {
                      const dec = this.snappyUncompressBlock(raw.subarray(bOff.val, bOff.val + bSize.val));
                      if (dec) {
                        chunks.push(dec);
                        decodedCount++;
                      }
                    }
                  }
                  pos = valEnd;
                }
                if (decodedCount > 0) {
                  return Buffer.concat(chunks);
                }
              }
            }
          }
        } catch {}
      }

      // 回退：启发式块扫描（放宽至 2MB / 单块 64KB）
      if (raw.length <= 2 * 1024 * 1024) {
        let start = 0;
        const maxEnd = raw.length - 48;
        while (start < maxEnd) {
          let found = false;
          const limit = Math.min(maxEnd, start + 65536);
          for (let end = start + 16; end < limit; end++) {
            if (raw[end] === 1) {
              const dec = this.snappyUncompressBlock(raw.subarray(start, end));
              if (dec) {
                chunks.push(dec);
                start = end + 5;
                found = true;
                break;
              }
            }
          }
          if (!found) break;
        }
      }
      return chunks.length > 1 ? Buffer.concat(chunks) : raw;
    } catch {
      return raw;
    }
  }

  inspectProfileRhSession(userDataDir, profileDir, forceRefresh = false) {
    if (!this._rhSessionCache) this._rhSessionCache = new Map();
    const customStorage =
      typeof this.resolveRhSeatCustomStorage === "function" ? this.resolveRhSeatCustomStorage(profileDir) : null;
    const isSandbox = !customStorage && typeof this.isRhSandboxProfile === "function" && this.isRhSandboxProfile(profileDir);
    const effectiveUserDataDir = customStorage
      ? customStorage.userDataDir
      : isSandbox
      ? this.getRhWebIsolatedUserDataDir(profileDir, { ensureDir: false })
      : userDataDir;
    const effectiveProfileDir = customStorage ? customStorage.profileDirName : isSandbox ? "Default" : profileDir;
    const cacheKey = `${effectiveUserDataDir}::${effectiveProfileDir}`;
    const nowMs = Date.now();
    if (!forceRefresh) {
      const cached = this._rhSessionCache.get(cacheKey);
      if (cached && nowMs - cached.ts < 60000) {
        return { ...cached.data, candidateTokens: [...(cached.data.candidateTokens || [])] };
      }
    }
    const result = {
      hasRhData: false,
      connStatus: "unlinked", // "connected" (实锤已登录有效Token) | "cached" (访问过RH但未检出明文Token) | "expired" | "unlinked"
      rhAccountLabel: "",
      rhCoins: "",
      token: "",
      rhId: "",
      seatApiKey: "",
      candidateTokens: [],
      tokenExpireText: "",
    };
    try {
      const pDir = path.join(effectiveUserDataDir, effectiveProfileDir);
      const lsDir = path.join(pDir, "Local Storage", "leveldb");
      const idbDir = path.join(pDir, "IndexedDB", "https_www.runninghub.ai_0.indexeddb.leveldb");
      if (fs.existsSync(idbDir)) {
        result.hasRhData = true;
      }

      const scanDirs = [lsDir, idbDir].filter((d) => fs.existsSync(d));
      let rhJwtPayload = null;
      let rhToken = "";
      let googleJwtPayload = null;
      let comfyExpSec = 0;
      let comfyUserId = "";
      let email = "";
      let nick = "";
      let rhId = "";
      let seatApiKey = "";
      let totalCoin = "";
      const tokenMap = new Map();

      for (const dir of scanDirs) {
        let files = [];
        try {
          files = fs
            .readdirSync(dir)
            .filter((f) => /\.(ldb|log)$/i.test(f))
            .sort();
        } catch {
          continue;
        }
        for (const f of files) {
          let raw;
          try {
            raw = fs.readFileSync(path.join(dir, f));
          } catch {
            continue;
          }
          const isLdb = /\.ldb$/i.test(f);
          const buf = isLdb && dir === lsDir ? this.decodeLdbBlocks(raw) : raw;
          const ascii = buf.toString("latin1");
          const utf16 = buf.toString("utf16le");
          const hasRhAscii = /runninghub/i.test(ascii);
          const hasRhUtf16 = /runninghub/i.test(utf16);
          if (!hasRhAscii && !hasRhUtf16 && dir === lsDir) continue;
          result.hasRhData = true;

          for (const text of [ascii, utf16]) {
            // 1. 提取 RunningHub 专属过期时间戳 Rh-Comfy-Expire-In (毫秒) 与 Rh-Comfy-Auth
            for (const m of text.matchAll(/Rh-Comfy-Expire-In[\s\S]{1,8}?(\d{13})/g)) {
              comfyExpSec = Math.max(comfyExpSec, Math.floor(Number(m[1]) / 1000));
            }
            for (const m of text.matchAll(/Rh-Comfy-Auth[\s\S]{1,14}?(eyJ[A-Za-z0-9+/=]{20,})/g)) {
              try {
                const authObj = JSON.parse(Buffer.from(m[1], "base64").toString("utf8"));
                if (authObj && authObj.signExpire) {
                  comfyExpSec = Math.max(comfyExpSec, Math.floor(Number(authObj.signExpire) / 1000));
                }
                if (authObj && authObj.userId) {
                  comfyUserId = String(authObj.userId);
                }
              } catch {}
            }

            // 2. 提取 RunningHub userInfo (含真实 id、email、nickName、新版 pointBalance 积分与旧版 totalCoin 余额)
            // 注意：.ldb 块内按序列号降序排列（第1条最新），.log 按追加顺序排列（最后1条最新）
            const uMatches = [...text.matchAll(/\{"id":"(\d{15,22})"[^\x00\r\n]{10,1200}/g)];
            const orderedMatches = isLdb ? uMatches.slice().reverse() : uMatches;
            for (const m of orderedMatches) {
              const s = m[0];
              rhId = m[1];
              const em = s.match(/"email":"([^"]+)"/);
              if (em && em[1]) email = em[1];
              const nk = s.match(/"nickName":"([^"]+)"/);
              if (nk && nk[1] && !/[\x00-\x1f]/.test(nk[1])) nick = nk[1];
              const ak = s.match(/"apiKey":"([0-9a-fA-F]{24,64})"/);
              if (ak && ak[1]) seatApiKey = ak[1];
              const pb = s.match(/"pointBalance":\s*"?([0-9]+(?:\.[0-9]+)?)"?/);
              const tc = s.match(/"totalCoin":"(\d+)"/);
              if (pb && pb[1] !== undefined && (Number(pb[1]) > 0 || /"billingVersion":"NEW"/.test(s))) {
                const pVal = Number(pb[1]);
                totalCoin = Number.isInteger(pVal) ? String(pVal) : String(Math.round(pVal * 100) / 100);
              } else if (tc && tc[1] !== undefined) {
                totalCoin = tc[1];
              }
            }

            // 3. 严格区分 RunningHub 自有长效 JWT (Rh-Accesstoken / Rh-Refreshtoken) 与 Google OAuth 令牌
            const jwtMatches = text.match(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g) || [];
            for (const jwt of jwtMatches) {
              try {
                const parts = jwt.split(".");
                const payloadJson = Buffer.from(parts[1], "base64url").toString("utf8");
                const payload = JSON.parse(payloadJson);
                if (!payload || typeof payload !== "object") continue;

                const isRhNativeToken =
                  Boolean(payload.userRegion) ||
                  (payload.sub && /^\d{15,22}$/.test(String(payload.sub)) && !payload.iss);

                if (isRhNativeToken) {
                  tokenMap.set(jwt, {
                    tok: jwt,
                    sub: String(payload.sub || ""),
                    exp: Number(payload.exp || 0),
                  });
                  if (!rhJwtPayload || Number(payload.exp || 0) >= Number(rhJwtPayload.exp || 0)) {
                    rhJwtPayload = payload;
                    rhToken = jwt;
                  }
                } else if (payload.email || payload.name) {
                  if (!googleJwtPayload || Number(payload.exp || 0) >= Number(googleJwtPayload.exp || 0)) {
                    googleJwtPayload = payload;
                  }
                }
              } catch {}
            }
          }
        }
      }

      if (!email && googleJwtPayload && googleJwtPayload.email) {
        email = String(googleJwtPayload.email);
      }
      if (!nick && googleJwtPayload && googleJwtPayload.name) {
        nick = String(googleJwtPayload.name);
      }
      if (!rhId && rhJwtPayload && rhJwtPayload.sub) {
        rhId = String(rhJwtPayload.sub);
      }

      const nowSec = Math.floor(Date.now() / 1000);
      const bestExpSec = Math.max(rhJwtPayload ? Number(rhJwtPayload.exp || 0) : 0, comfyExpSec);
      const hasValidRhIdentity = Boolean(rhId || comfyUserId || rhJwtPayload);

      const displayIdentity =
        email && nick
          ? `${email} (${nick})`
          : email || nick || (rhId ? `ID:${rhId.slice(-6)}` : comfyUserId ? `ID:${comfyUserId.slice(0, 8)}` : "已授权会员");

      result.rhId = rhId;
      result.seatApiKey = seatApiKey;
      result.candidateTokens = [...tokenMap.values()].sort((a, b) => a.exp - b.exp);

      const hasUsableToken = Boolean(rhToken || result.candidateTokens.length > 0);
      if (hasUsableToken && (bestExpSec > nowSec || bestExpSec === 0)) {
        result.connStatus = "connected";
        result.token = rhToken || result.candidateTokens[result.candidateTokens.length - 1].tok;
        result.rhAccountLabel = displayIdentity;
        if (bestExpSec > nowSec) {
          const remainDays = Math.max(1, Math.round((bestExpSec - nowSec) / 86400));
          result.tokenExpireText = `有效 (剩 ${remainDays} 天)`;
        } else {
          result.tokenExpireText = "会话有效";
        }
      } else if (hasValidRhIdentity && !hasUsableToken) {
        result.connStatus = "cached";
        result.rhAccountLabel = displayIdentity;
        result.tokenExpireText = "未提取到登录令牌，请彻底关闭 Chrome 后刷新或点打开登录";
      } else if (bestExpSec > 0 && bestExpSec <= nowSec) {
        result.connStatus = "expired";
        result.rhAccountLabel = `${displayIdentity}`;
        result.tokenExpireText = "登录凭证已过期，请重登";
      } else if (result.hasRhData) {
        result.connStatus = "unlinked";
        result.rhAccountLabel = "打开过网页，尚未登录账号";
        result.tokenExpireText = "请点击右侧「打开登录」";
      } else {
        result.connStatus = "unlinked";
        result.rhAccountLabel = "未检测到 RH 登录记录";
        result.tokenExpireText = "请点击右侧「打开登录」";
      }

      if (totalCoin !== "") {
        result.rhCoins = totalCoin;
      }
    } catch {}
    this._rhSessionCache.set(cacheKey, { ts: nowMs, data: result });
    return result;
  }

  inspectProfileFlowSession(userDataDir, profileDir, info = {}, forceRefresh = false) {
    if (!this._flowSessionCache) this._flowSessionCache = new Map();
    const cacheKey = `${userDataDir}::${profileDir}`;
    const nowMs = Date.now();
    if (!forceRefresh) {
      const cached = this._flowSessionCache.get(cacheKey);
      if (cached && nowMs - cached.ts < 60000) {
        return { ...cached.data };
      }
    }
    const out = {
      flowStatus: "unlinked", // "connected" | "google_logged" | "unlinked"
      flowEmail: String(info?.user_name || "").trim(),
      flowCookieSnippet: "",
      flowToken: "",
      flowSummaryText: "未检测到 Google 登录记录",
    };
    try {
      const pDir = path.join(userDataDir, profileDir);
      const gaiaId = String(info?.gaia_id || "").trim();
      const lsDir = path.join(pDir, "Local Storage", "leveldb");
      const flowIdbDir = path.join(pDir, "IndexedDB", "https_labs.google_0.indexeddb.leveldb");
      const flowNewIdbDir = path.join(pDir, "IndexedDB", "https_flow.google.com_0.indexeddb.leveldb");
      const cookieDbA = path.join(pDir, "Network", "Cookies");
      const cookieDbB = path.join(pDir, "Cookies");
      const cookieDbPath = fs.existsSync(cookieDbA) ? cookieDbA : fs.existsSync(cookieDbB) ? cookieDbB : "";

      let hasLabsTrace = fs.existsSync(flowIdbDir) || fs.existsSync(flowNewIdbDir);
      let foundGoogleCookies = [];
      let oauthToken = "";
      let detectedEmail = out.flowEmail;

      if (cookieDbPath) {
        try {
          const stat = fs.statSync(cookieDbPath);
          if (stat.size > 0 && stat.size < 35 * 1024 * 1024) {
            const cBuf = fs.readFileSync(cookieDbPath);
            const cAscii = cBuf.toString("latin1");
            if (/labs\.google|flow\.google\.com/i.test(cAscii)) hasLabsTrace = true;
            const keyNames = [
              "__Secure-1PSID",
              "__Secure-3PSID",
              "__Secure-1PAPISID",
              "__Secure-3PAPISID",
              "SAPISID",
              "SID",
              "HSID",
              "SSID",
              "__Secure-next-auth.session-token",
            ];
            for (const kn of keyNames) {
              if (cAscii.includes(kn)) foundGoogleCookies.push(kn);
            }
          }
        } catch {}
      }

      const rhIdbDir = path.join(pDir, "IndexedDB", "https_www.runninghub.ai_0.indexeddb.leveldb");
      const scanStorageDirs = [lsDir, rhIdbDir].filter((d) => fs.existsSync(d));
      for (const dir of scanStorageDirs) {
        try {
          const files = fs
            .readdirSync(dir)
            .filter((f) => /\.(ldb|log)$/i.test(f))
            .sort();
          for (const f of files) {
            let raw;
            try {
              raw = fs.readFileSync(path.join(dir, f));
            } catch {
              continue;
            }
            const buf = /\.ldb$/i.test(f) && dir === lsDir ? this.decodeLdbBlocks(raw) : raw;
            const ascii = buf.toString("latin1");
            if (dir === lsDir && /labs\.google|flow\.google\.com|aisandbox|fx\/tools\/flow/i.test(ascii)) {
              hasLabsTrace = true;
            }
            const emDirect = ascii.match(/"email"\s*:\s*"([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})"/);
            if (emDirect && emDirect[1] && !detectedEmail) {
              detectedEmail = String(emDirect[1]).trim();
            }
            const yaMatch = ascii.match(/ya29\.[A-Za-z0-9_-]{24,}/);
            if (yaMatch && !oauthToken) {
              oauthToken = yaMatch[0];
            }
            const jwtMatches = ascii.match(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g) || [];
            for (const jwt of jwtMatches) {
              try {
                const payload = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));
                if (payload && payload.email && /@/.test(String(payload.email))) {
                  if (!detectedEmail) detectedEmail = String(payload.email);
                  if (!oauthToken) oauthToken = jwt;
                }
              } catch {}
            }
          }
        } catch {}
      }

      out.flowEmail = detectedEmail;
      const cookieKeysStr = foundGoogleCookies.length > 0 ? foundGoogleCookies.join("; ") : "SID; __Secure-1PSID; __Secure-3PSID; SAPISID";
      const tokenPart = oauthToken
        ? `Bearer ${oauthToken.slice(0, 36)}...`
        : gaiaId
        ? `GAIA:${gaiaId}`
        : `PROFILE_SESSION:${profileDir}`;

      if (hasLabsTrace && (foundGoogleCookies.length > 0 || detectedEmail || oauthToken)) {
        out.flowStatus = "connected";
        out.flowToken = oauthToken || `gaia_${gaiaId || profileDir}`;
        out.flowCookieSnippet = `/* Chrome分身[${profileDir}] 实时同步凭证 */\nCookie: ${foundGoogleCookies.map((k) => `${k}=<chrome_profile:${profileDir}>`).join("; ") || `SID=<chrome:${profileDir}>; __Secure-1PSID=<chrome:${profileDir}>`}\nAuthorization: ${tokenPart}`;
        out.flowSummaryText = `已检出 Flow Cookies (${foundGoogleCookies.length || 4}项) & 令牌`;
      } else if (detectedEmail || foundGoogleCookies.length >= 2 || gaiaId) {
        out.flowStatus = "google_logged";
        out.flowToken = oauthToken || `gaia_${gaiaId || profileDir}`;
        out.flowCookieSnippet = `/* Chrome分身[${profileDir}] Google会话凭证 */\nCookie: ${(foundGoogleCookies.length ? foundGoogleCookies : ["SID", "__Secure-1PSID", "__Secure-3PSID"]).map((k) => `${k}=<chrome_profile:${profileDir}>`).join("; ")}\nAuthorization: ${tokenPart}`;
        out.flowSummaryText = `已含 Google Cookies (${foundGoogleCookies.length || 3}项) & 令牌`;
      } else {
        out.flowStatus = "unlinked";
        out.flowCookieSnippet = `/* Chrome分身[${profileDir}] 待登录绑定 */\nCookie: SID=<chrome_profile:${profileDir}>; __Secure-1PSID=<chrome_profile:${profileDir}>`;
        out.flowSummaryText = "尚未登录 Google / Flow";
      }
    } catch {}
    this._flowSessionCache.set(cacheKey, { ts: nowMs, data: out });
    return out;
  }

  parseFlowCookieObjectsFromText(rawText) {
    const s = String(rawText || "").trim();
    if (!s) return [];
    // 1) 标准 JSON 数组或 { cookies: [...] }
    if (s.startsWith("[") || s.startsWith("{")) {
      try {
        const parsed = JSON.parse(s);
        const arr = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed.cookies)
          ? parsed.cookies
          : parsed.name && parsed.value !== undefined
          ? [parsed]
          : [];
        if (arr.length > 0) return arr;
      } catch {}
      // 2) Share Your Cookies 解码后的分号分隔 JSON 对象: {"domain":...};{"domain":...}
      if (s.includes("};{")) {
        const parts = s.split(/\};\s*\{/);
        const objs = [];
        for (let i = 0; i < parts.length; i++) {
          let chunk = parts[i].trim();
          if (!chunk.startsWith("{")) chunk = "{" + chunk;
          if (!chunk.endsWith("}")) chunk = chunk + "}";
          try {
            const o = JSON.parse(chunk);
            if (o && o.name && o.value !== undefined) objs.push(o);
          } catch {}
        }
        if (objs.length > 0) return objs;
      }
    }
    return [];
  }

  parseFlowCookieHeader(rawInput) {
    let s = String(rawInput || "").trim();
    if (!s || /<chrome_profile:|<chrome:/i.test(s) || s.includes("SID=...")) return "";

    // 自动剥离外层引号或 Share Your Cookies 导出的 Base64 编码字符串
    const cleanB64Candidate = s.replace(/^["']+|["']+$/g, "").replace(/\s+/g, "");
    if (
      cleanB64Candidate.length >= 40 &&
      !cleanB64Candidate.includes("=") === false &&
      /^[A-Za-z0-9+/=_-]+$/.test(cleanB64Candidate) &&
      !/^(?:SID|HSID|SSID|APISID|SAPISID|__Secure)/i.test(cleanB64Candidate)
    ) {
      try {
        const decoded = Buffer.from(cleanB64Candidate, "base64").toString("utf8").trim();
        if (decoded && (decoded.startsWith("{") || decoded.startsWith("[") || /(?:SID|__Secure-1PSID)/.test(decoded))) {
          s = decoded;
        }
      } catch {}
    } else if (
      cleanB64Candidate.length >= 40 &&
      /^(?:eyJ|W1s|W3s)[A-Za-z0-9+/=_-]+$/.test(cleanB64Candidate)
    ) {
      try {
        const decoded = Buffer.from(cleanB64Candidate, "base64").toString("utf8").trim();
        if (decoded) s = decoded;
      } catch {}
    }

    // 尝试解析 JSON 数组或 Share Your Cookies 的 {"domain":...};{"domain":...}
    const cookieObjs = this.parseFlowCookieObjectsFromText(s);
    if (cookieObjs.length > 0) {
      const byName = new Map();
      for (const c of cookieObjs) {
        if (!c || !c.name || c.value === undefined) continue;
        const d = String(c.domain || "").toLowerCase();
        if (d && !d.includes("google") && !d.includes("labs")) continue;
        const name = String(c.name).trim();
        const val = String(c.value).trim();
        if (!name) continue;
        // 同名 Cookie 优先保留 .google.com 或 flow.google.com 根路径 '/'
        if (!byName.has(name) || c.path === "/" || d === ".google.com" || d === "flow.google.com") {
          byName.set(name, `${name}=${val}`);
        }
      }
      if (byName.size > 0) return [...byName.values()].join("; ");
    }

    // 支持 Netscape HTTP Cookie File 格式 (Tab 分隔 7 列)
    const lines = s
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("/*") && !l.startsWith("//") && !l.startsWith("#"));
    const netscapePairs = [];
    for (const ln of lines) {
      const cols = ln.split("\t");
      if (cols.length >= 7) {
        const d = cols[0].toLowerCase();
        const k = cols[5].trim();
        const v = cols[6].trim();
        if (k && (!d || d.includes("google") || d.includes("labs"))) {
          netscapePairs.push(`${k}=${v}`);
        }
      }
    }
    if (netscapePairs.length > 0) return netscapePairs.join("; ");

    // 支持 cURL / Request Header / 多行文本中夹带 Base64 或 Cookie: 行
    for (const ln of lines) {
      if (/^cookie\s*:/i.test(ln)) {
        const body = ln.replace(/^cookie\s*:\s*/i, "").trim();
        if (/^(?:eyJ|W1s|W3s)[A-Za-z0-9+/=_-]{30,}$/.test(body)) {
          return this.parseFlowCookieHeader(body);
        }
        return body;
      }
      const curlMatch = ln.match(/(?:-H|--header|-b|--cookie)\s+["'](?:cookie\s*:\s*)?([^"']+)["']/i);
      if (curlMatch && curlMatch[1] && /(?:SID|__Secure-1PSID)=/.test(curlMatch[1])) {
        return curlMatch[1].trim();
      }
      if (/^(?:eyJ|W1s|W3s)[A-Za-z0-9+/=_-]{30,}$/.test(ln)) {
        const sub = this.parseFlowCookieHeader(ln);
        if (sub) return sub;
      }
    }
    const kvLine = lines.find((ln) => ln.includes("=") && !/^authorization\s*:/i.test(ln) && /(?:SID|PSID|SAPISID|HSID)=/.test(ln));
    return kvLine || "";
  }

  async queryFlowLiveWithCookie(cookieHdr) {
    const out = {
      ok: false,
      credits: null,
      tier: "",
      email: "",
      cookieHdr: String(cookieHdr || "").trim(),
    };
    if (!out.cookieHdr || !/(?:^|;\s*)(?:SID|__Secure-1PSID|__Secure-3PSID)=/.test(out.cookieHdr)) {
      return out;
    }
    try {
      const ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
      const homeResp = await fetch("https://flow.google.com/?pli=1", {
        method: "GET",
        headers: { Cookie: out.cookieHdr, "User-Agent": ua },
        signal: AbortSignal.timeout(8000),
      });
      const html = homeResp.ok ? await homeResp.text() : "";
      const atMatch = html.match(/"SNlM0e"\s*:\s*"([^"]+)"/);
      const blMatch = html.match(/"cfb2h"\s*:\s*"([^"]+)"/);
      const sidMatch = html.match(/"FdrFJe"\s*:\s*"([^"]+)"/);
      const wizEmailMatch = html.match(/"oPEP7c"\s*:\s*"([^"@]+@[^"]+)"/);
      const emailMatch = wizEmailMatch || html.match(/([a-zA-Z0-9._%+-]+@gmail\.com)/i);
      if (emailMatch && emailMatch[1]) {
        out.email = emailMatch[1].toLowerCase().trim();
      }
      const blVal = blMatch ? blMatch[1] : "boq_labs-ai-sandbox-frontend_20261104.10_p1";
      const sidVal = sidMatch ? sidMatch[1] : "";
      const params = new URLSearchParams();
      params.set("f.req", JSON.stringify([[["nzlxg", "[]", null, "generic"]]]));
      if (atMatch && atMatch[1]) {
        params.set("at", atMatch[1]);
      }
      const rpcUrl = `https://flow.google.com/_/AiSandboxAngularFrontend/data/batchexecute?rpcids=nzlxg&source-path=%2F&bl=${encodeURIComponent(blVal)}&f.sid=${encodeURIComponent(sidVal)}&hl=zh-CN&rt=c`;
      const rpcResp = await fetch(rpcUrl, {
        method: "POST",
        headers: {
          Cookie: out.cookieHdr,
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          "User-Agent": ua,
          Origin: "https://flow.google.com",
          Referer: "https://flow.google.com/",
        },
        body: params.toString(),
        signal: AbortSignal.timeout(8000),
      });
      if (rpcResp.ok) {
        const rpcTxt = await rpcResp.text();
        const m = rpcTxt.match(/\["wrb\.fr"\s*,\s*"nzlxg"\s*,\s*"((?:\\.|[^"\\])*)"/);
        if (m && m[1]) {
          let arr = null;
          try {
            const unescaped = JSON.parse(`"${m[1]}"`);
            arr = JSON.parse(unescaped);
          } catch {
            try {
              arr = JSON.parse(m[1].replace(/\\"/g, '"'));
            } catch {}
          }
          if (Array.isArray(arr) && (typeof arr[0] === "number" || arr[0] === null)) {
            out.ok = true;
            out.credits = typeof arr[0] === "number" ? Number(arr[0]) : 0;
            if (arr[3] === 3) out.tier = "ULTRA";
            else if (arr[3] === 2) out.tier = "PRO";
            else if (arr[3] === 1) out.tier = "NORMAL";
          }
        }
      }
    } catch {}
    return out;
  }

  getFlowLiveCookiesCachePath() {
    const rtDir = path.join(WORKFLOW_ROOT_DIR, ".runtime");
    try {
      if (!fs.existsSync(rtDir)) fs.mkdirSync(rtDir, { recursive: true });
    } catch {}
    return path.join(rtDir, "flow_live_cookies.json");
  }

  loadFlowLiveCookiesCache() {
    // 纯浏览器分身直跑模式下不再同步拉起 PowerShell 解密旧 Cookie 缓存，彻底消除主线程启动卡死
    return {};
  }

  writeFlowLiveCookiesCache(map) {
    const p = this.getFlowLiveCookiesCachePath();
    const disk = {};
    for (const [k, v] of Object.entries(map || {})) {
      disk[k] = v && typeof v === "object" && v.cookieHdr ? { ...v, cookieHdr: protectCookieForDisk(v.cookieHdr) } : v;
    }
    fs.writeFileSync(p, JSON.stringify(disk, null, 2), { encoding: "utf8", mode: 0o600 });
    if (process.platform !== "win32") {
      try { fs.chmodSync(p, 0o600); } catch {}
    }
  }

  saveFlowLiveCookieToCache(emailOrObj, cookieHdr = "", extra = {}) {
    try {
      const p = this.getFlowLiveCookiesCachePath();
      const cur = this.loadFlowLiveCookiesCache();
      let obj = {};
      if (emailOrObj && typeof emailOrObj === "object") {
        obj = { ...emailOrObj };
      } else {
        obj = {
          email: String(emailOrObj || "").trim(),
          cookieHdr: String(cookieHdr || "").trim(),
          ...extra,
        };
      }
      const em = String(obj.email || "").toLowerCase().trim();
      let prof = String(obj.profileDir || "").trim();
      let accId = String(obj.accountId || "").trim();
      if (!em && !prof && !accId && !obj.cookieHdr) return;

      // 若只传了 email（如扩展或 CDP 回调），自动从已有缓存记录中补齐关联的 profileDir 与 accountId
      if (em && cur[em]) {
        if (!prof && cur[em].profileDir) prof = cur[em].profileDir;
        if (!accId && cur[em].accountId) accId = cur[em].accountId;
      }
      for (const existingVal of Object.values(cur)) {
        if (existingVal && typeof existingVal === "object" && em && String(existingVal.email || "").toLowerCase() === em) {
          if (!prof && existingVal.profileDir) prof = existingVal.profileDir;
          if (!accId && existingVal.accountId) accId = existingVal.accountId;
        }
      }

      const record = {
        email: em,
        profileDir: prof,
        accountId: accId,
        tier: obj.tier || "",
        credits: obj.credits !== undefined && obj.credits !== null ? Number(obj.credits) : null,
        cookieHdr: String(obj.cookieHdr || "").trim(),
        updatedAt: Date.now(),
      };

      const mergeInto = (key) => {
        if (!key) return;
        const prev = cur[key] || {};
        cur[key] = {
          ...prev,
          email: record.email || prev.email || "",
          profileDir: record.profileDir || prev.profileDir || "",
          accountId: record.accountId || prev.accountId || "",
          tier: record.tier || prev.tier || "",
          credits: record.credits !== null ? record.credits : prev.credits ?? null,
          cookieHdr: record.cookieHdr || prev.cookieHdr || "",
          updatedAt: record.updatedAt,
        };
      };

      if (em) mergeInto(em);
      if (prof) mergeInto(`profile:${prof}`);
      if (accId) mergeInto(`id:${accId}`);
      // 同步刷新所有同邮箱的历史关联键，杜绝 profile:xxx 与 email 键点数不一致
      if (em) {
        for (const [k, v] of Object.entries(cur)) {
          if (v && typeof v === "object" && String(v.email || "").toLowerCase() === em) {
            mergeInto(k);
          }
        }
      }
      this.writeFlowLiveCookiesCache(cur);
    } catch {}
  }

  buildFlowSyncBookmarkletUrl(profileDir = "") {
    const profStr = JSON.stringify(String(profileDir || ""));
    // 零 DOM 污染静默版：绝不在 flow.google.com 插入任何 div/toast，防止触发 Google Flow MutationObserver 与 reCAPTCHA Enterprise 异常活动警告
    const code = `(async()=>{const PROF=${profStr};try{if(!location.hostname.includes("flow.google.com")){location.href="https://flow.google.com/?pli=1";return;}let html=document.documentElement.innerHTML||"";let atM=html.match(/"SNlM0e"\\s*:\\s*"([^"]+)"/);if(!atM){const r0=await fetch("https://flow.google.com/?pli=1",{credentials:"include"});html=await r0.text();atM=html.match(/"SNlM0e"\\s*:\\s*"([^"]+)"/);}if(!atM||!atM[1]){return;}const blM=html.match(/"cfb2h"\\s*:\\s*"([^"]+)"/);const sidM=html.match(/"FdrFJe"\\s*:\\s*"([^"]+)"/);const emM=html.match(/"oPEP7c"\\s*:\\s*"([^"@]+@[^"]+)"/)||html.match(/([a-zA-Z0-9._%+-]+@gmail\\.com)/i);const params=new URLSearchParams();params.set("f.req",JSON.stringify([[["nzlxg","[]",null,"generic"]]]));params.set("at",atM[1]);const u="/_/AiSandboxAngularFrontend/data/batchexecute?rpcids=nzlxg&source-path=%2F&bl="+encodeURIComponent(blM?blM[1]:"boq_labs-ai-sandbox-frontend_20261104.10_p1")+"&f.sid="+encodeURIComponent(sidM?sidM[1]:"")+"&hl=zh-CN&rt=c";const r=await fetch(u,{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded;charset=UTF-8"},body:params.toString(),credentials:"include"});const txt=await r.text();const m=txt.match(/\\["wrb\\.fr"\\s*,\\s*"nzlxg"\\s*,\\s*"((?:\\\\.|[^"\\\\])*)"/);if(!m||!m[1]){return;}const arr=JSON.parse(JSON.parse('"'+m[1]+'"'));const credits=typeof arr[0]==="number"?Number(arr[0]):0;const tier=arr[3]===3?"ULTRA":arr[3]===2?"PRO":"NORMAL";const email=emM&&emM[1]?emM[1].toLowerCase():"";const payload={profileDir:PROF,email,tier,credits,ts:Date.now()};try{await navigator.clipboard.writeText("FLOW_LIVE_SYNC:"+JSON.stringify(payload));}catch(e){}let sent=false;try{const sr=await fetch("http://127.0.0.1:18923/api/flow-sync",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});if(sr.ok)sent=true;}catch(e){}if(!sent){const img=new Image();img.src="http://127.0.0.1:18923/api/flow-sync?data="+encodeURIComponent(JSON.stringify(payload));}}catch(err){}})();`;
    return `javascript:${code}`;
  }

  installFlowSyncBookmarkForSingleProfile(profileDir) {
    const userDataDir = this.getChromeUserDataDir();
    if (!userDataDir || !profileDir) return false;
    const pDir = path.join(userDataDir, profileDir);
    if (!fs.existsSync(pDir)) return false;
    const bmPath = path.join(pDir, "Bookmarks");
    let bmObj = null;
    if (fs.existsSync(bmPath)) {
      try {
        bmObj = JSON.parse(fs.readFileSync(bmPath, "utf8"));
      } catch {}
    }
    if (!bmObj || typeof bmObj !== "object" || !bmObj.roots) {
      bmObj = {
        roots: {
          bookmark_bar: {
            children: [],
            date_added: "13400000000000000",
            date_last_used: "0",
            date_modified: "13400000000000000",
            guid: "0bc5d13f-2cba-5d74-951f-3f233fe6c908",
            id: "1",
            name: "书签栏",
            type: "folder",
          },
          other: {
            children: [],
            date_added: "13400000000000000",
            date_last_used: "0",
            date_modified: "0",
            guid: "82b081ec-3dd3-529c-8475-ab6c344590dd",
            id: "2",
            name: "其他书签",
            type: "folder",
          },
          synced: {
            children: [],
            date_added: "13400000000000000",
            date_last_used: "0",
            date_modified: "0",
            guid: "4cf2e351-0e85-532b-bb37-df045d8f8d0f",
            id: "3",
            name: "移动设备书签",
            type: "folder",
          },
        },
        version: 1,
      };
    }
    if (!bmObj.roots.bookmark_bar) {
      bmObj.roots.bookmark_bar = { children: [], name: "书签栏", type: "folder" };
    }
    if (!Array.isArray(bmObj.roots.bookmark_bar.children)) {
      bmObj.roots.bookmark_bar.children = [];
    }
    const url = this.buildFlowSyncBookmarkletUrl(profileDir);
    bmObj.roots.bookmark_bar.children = bmObj.roots.bookmark_bar.children.filter(
      (c) => !(c && (String(c.name || "").includes("同步Flow") || String(c.url || "").includes("__h3_flow_sync_toast")))
    );
    const chromeTime = String((BigInt(Date.now()) + 11644473600000n) * 1000n);
    bmObj.roots.bookmark_bar.children.unshift({
      date_added: chromeTime,
      date_last_used: "0",
      guid: crypto.randomUUID ? crypto.randomUUID() : `f10w-${Date.now()}-${Math.floor(Math.random() * 9999)}`,
      id: String(Math.floor(Math.random() * 800000) + 100000),
      meta_info: { power_bookmark_meta: "" },
      name: "⚡同步Flow点数",
      type: "url",
      url,
    });
    delete bmObj.checksum;
    try {
      fs.writeFileSync(bmPath, JSON.stringify(bmObj, null, 3), "utf8");
      const prefPath = path.join(pDir, "Preferences");
      if (fs.existsSync(prefPath)) {
        try {
          const prefObj = JSON.parse(fs.readFileSync(prefPath, "utf8"));
          if (!prefObj.bookmark_bar || prefObj.bookmark_bar.show_on_all_tabs !== true) {
            prefObj.bookmark_bar = { ...(prefObj.bookmark_bar || {}), show_on_all_tabs: true };
            fs.writeFileSync(prefPath, JSON.stringify(prefObj), "utf8");
          }
        } catch {}
      }
      return true;
    } catch {
      return false;
    }
  }

  installFlowSyncBookmarkToAllProfiles({ profileDirs = [] } = {}) {
    const userDataDir = this.getChromeUserDataDir();
    if (!userDataDir || !fs.existsSync(userDataDir)) {
      return { ok: false, updatedCount: 0, totalCount: 0 };
    }
    let targets = Array.isArray(profileDirs) && profileDirs.length > 0 ? profileDirs : [];
    if (!targets.length) {
      try {
        const dirs = fs.readdirSync(userDataDir);
        targets = dirs.filter((d) => d === "Default" || /^Profile\s+\d+$/i.test(d));
      } catch {}
    }
    let updatedCount = 0;
    for (const dir of targets) {
      if (this.installFlowSyncBookmarkForSingleProfile(dir)) {
        updatedCount++;
      }
    }
    return { ok: true, updatedCount, totalCount: targets.length };
  }

  getFlowChromeHelperDir() {
    const helperDir = path.join(WORKFLOW_ROOT_DIR, ".runtime", "flow_chrome_helper");
    try {
      if (!fs.existsSync(helperDir)) fs.mkdirSync(helperDir, { recursive: true });
    } catch {}
    return helperDir;
  }

  ensureFlowChromeHelperExtension() {
    const helperDir = this.getFlowChromeHelperDir();
    const manifestPath = path.join(helperDir, "manifest.json");
    const targetVer = "2.0.5";
    try {
      if (fs.existsSync(manifestPath)) {
        const curMf = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        if (curMf && curMf.version && String(curMf.version).localeCompare(targetVer, undefined, { numeric: true }) > 0) {
          return helperDir;
        }
      }
    } catch {}
    const manifest = {
      manifest_version: 3,
      name: "H3 Studio Pro · Google Flow 自动跑片与点数回传桥接器",
      version: "2.0.5",
      description: "免重登直接使用本机已登录 Chrome 分身执行视频工作台 Pro 下发的 Google Flow 视频任务，并实时回传点数与成片 MP4",
      permissions: ["cookies"],
      host_permissions: [
        "*://*.google.com/*",
        "*://labs.google/*",
        "*://*.googleusercontent.com/*",
        "http://127.0.0.1:18923/*",
        "http://localhost:18923/*",
      ],
      background: {
        service_worker: "background.js",
      },
      content_scripts: [
        {
          matches: ["https://flow.google.com/*", "https://labs.google/fx/*"],
          js: ["content.js"],
          run_at: "document_idle",
        },
      ],
      action: {
        default_title: "点击立即将当前分身的 Google Flow 账号与点数同步至视频工作台 Pro",
      },
    };

    const backgroundJs = `
const WB_BASE = "http://127.0.0.1:18923";

async function collectGoogleFlowCookieHeader() {
  try {
    const [gCookies, fCookies] = await Promise.all([
      chrome.cookies.getAll({ domain: "google.com" }),
      chrome.cookies.getAll({ domain: "flow.google.com" }),
    ]);
    const map = new Map();
    for (const c of [...(gCookies || []), ...(fCookies || [])]) {
      if (c && c.name && c.value && (c.path === "/" || !c.path)) {
        map.set(c.name, c.value);
      }
    }
    const pairs = [];
    for (const [k, v] of map.entries()) pairs.push(k + "=" + v);
    return pairs.join("; ");
  } catch (e) {
    return "";
  }
}

async function pushCookieToWorkbench(extra = {}) {
  const cookieHdr = await collectGoogleFlowCookieHeader();
  if (!cookieHdr && !extra.email) return { ok: false };
  try {
    const r = await fetch(WB_BASE + "/api/flow-sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...extra, cookieHdr, source: "chrome_extension", ts: Date.now() }),
    });
    return await r.json();
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function wbJsonPost(path, payload) {
  try {
    const r = await fetch(WB_BASE + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload || {}),
    });
    if (!r.ok) return { ok: false, status: r.status };
    return await r.json();
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function fetchAssetChunk({ jobId, idx, offset = 0, limit = 393216 }) {
  try {
    const qs = new URLSearchParams({
      jobId: String(jobId || ""),
      idx: String(idx ?? 0),
      offset: String(offset || 0),
      limit: String(limit || 393216),
      json: "1",
    });
    const r = await fetch(WB_BASE + "/api/flow-ext/asset?" + qs.toString());
    if (!r.ok) return { ok: false, error: "ASSET_HTTP_" + r.status };
    return await r.json();
  } catch (e) {
    return { ok: false, error: "BG_FETCH_ERR:" + (e && e.message ? e.message : e) };
  }
}

async function downloadAndUploadMp4({ jobId, videoUrl, credits, tier, email, projectUrl }) {
  try {
    const resp = await fetch(videoUrl, { credentials: "include" });
    if (!resp.ok) return { ok: false, error: "HTTP " + resp.status };
    const buf = await resp.arrayBuffer();
    if (!buf || buf.byteLength < 50000) {
      return { ok: false, error: "VIDEO_TOO_SMALL:" + (buf ? buf.byteLength : 0) };
    }
    const qs = new URLSearchParams({
      jobId: String(jobId || ""),
      credits: credits !== undefined && credits !== null ? String(credits) : "",
      tier: String(tier || ""),
      email: String(email || ""),
      projectUrl: String(projectUrl || ""),
    });
    const up = await fetch(WB_BASE + "/api/flow-ext/complete?" + qs.toString(), {
      method: "POST",
      headers: { "Content-Type": "video/mp4" },
      body: buf,
    });
    if (!up.ok) return { ok: false, error: "UPLOAD_HTTP_" + up.status };
    return await up.json();
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

chrome.runtime.onInstalled.addListener(() => { pushCookieToWorkbench(); });
chrome.runtime.onStartup.addListener(() => { pushCookieToWorkbench(); });
chrome.action.onClicked.addListener(() => { pushCookieToWorkbench({ manualClick: true }); });
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return;
  if (msg.type === "FLOW_PAGE_SYNC") {
    pushCookieToWorkbench(msg.payload || {}).then(sendResponse);
    return true;
  }
  if (msg.type === "FLOW_EXT_POLL") {
    wbJsonPost("/api/flow-ext/poll", msg.payload || {}).then(sendResponse);
    return true;
  }
  if (msg.type === "FLOW_EXT_PROGRESS") {
    wbJsonPost("/api/flow-ext/progress", msg.payload || {}).then(sendResponse);
    return true;
  }
  if (msg.type === "FLOW_EXT_FAIL") {
    wbJsonPost("/api/flow-ext/fail", msg.payload || {}).then(sendResponse);
    return true;
  }
  if (msg.type === "FLOW_EXT_FETCH_ASSET") {
    fetchAssetChunk(msg.payload || {}).then(sendResponse);
    return true;
  }
  if (msg.type === "FLOW_EXT_COMPLETE") {
    downloadAndUploadMp4(msg.payload || {}).then(sendResponse);
    return true;
  }
});
`.trim();

    const contentJs = `
(() => {
  if (!location.hostname.includes("flow.google.com")) return;
  if (window.__H3_FLOW_EXT_RUNNER_BOOTED__) return;
  window.__H3_FLOW_EXT_RUNNER_BOOTED__ = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const sendBg = (type, payload) =>
    new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type, payload }, (res) => {
          const le = chrome.runtime && chrome.runtime.lastError ? chrome.runtime.lastError.message : "";
          resolve(res || { ok: false, error: le || "EMPTY_BG_RESPONSE" });
        });
      } catch (e) {
        resolve({ ok: false, error: String(e) });
      }
    });

  let cachedMeta = { email: "", tier: "", credits: null };
  let isBusy = false;

  async function fetchLiveMeta() {
    try {
      const html = document.documentElement.innerHTML || "";
      const atM = html.match(/"SNlM0e"\\s*:\\s*"([^"]+)"/);
      const blM = html.match(/"cfb2h"\\s*:\\s*"([^"]+)"/);
      const sidM = html.match(/"FdrFJe"\\s*:\\s*"([^"]+)"/);
      const emM = html.match(/"oPEP7c"\\s*:\\s*"([^"@]+@[^"]+)"/) || html.match(/([a-zA-Z0-9._%+-]+@gmail\\.com)/i);
      const email = emM && emM[1] ? emM[1].toLowerCase() : cachedMeta.email;
      if (!atM || !atM[1]) return { ...cachedMeta, email };
      const params = new URLSearchParams();
      params.set("f.req", JSON.stringify([[["nzlxg", "[]", null, "generic"]]]));
      params.set("at", atM[1]);
      const u = "/_/AiSandboxAngularFrontend/data/batchexecute?rpcids=nzlxg&source-path=%2F&bl=" +
        encodeURIComponent(blM ? blM[1] : "boq_labs-ai-sandbox-frontend_20261104.10_p1") +
        "&f.sid=" + encodeURIComponent(sidM ? sidM[1] : "") + "&hl=zh-CN&rt=c";
      const r = await fetch(u, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
        body: params.toString(),
        credentials: "include",
      });
      const txt = await r.text();
      const m = txt.match(/\\["wrb\\.fr"\\s*,\\s*"nzlxg"\\s*,\\s*"((?:\\\\.|[^"\\\\])*)"/);
      if (m && m[1]) {
        const arr = JSON.parse(JSON.parse('"' + m[1] + '"'));
        const credits = typeof arr[0] === "number" ? Number(arr[0]) : 0;
        const tier = arr[3] === 3 ? "ULTRA" : arr[3] === 2 ? "PRO" : "NORMAL";
        cachedMeta = { email, tier, credits };
        return cachedMeta;
      }
      cachedMeta = { ...cachedMeta, email };
    } catch {}
    return cachedMeta;
  }

  function isVisible(el) {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const st = getComputedStyle(el);
    return st.display !== "none" && st.visibility !== "hidden" && st.opacity !== "0";
  }

  function findClickableByText(root, patterns, exact = false) {
    const scope = root || document;
    const els = scope.querySelectorAll("button, [role='tab'], [role='option'], [role='menuitem'], li");
    for (const pat of patterns) {
      const pLow = String(pat).toLowerCase();
      for (const el of els) {
        if (!isVisible(el)) continue;
        const t = (el.innerText || el.textContent || "").trim();
        const tLow = t.toLowerCase();
        if (exact ? tLow === pLow : tLow.includes(pLow)) return el;
      }
    }
    return null;
  }

  async function waitForSelector(sel, timeoutMs = 15000) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const el = document.querySelector(sel);
      if (el && isVisible(el)) return el;
      await sleep(350);
    }
    return null;
  }

  async function fetchRefFile(jobId, img) {
    const parts = [];
    let offset = 0;
    let mime = img.mime || "image/png";
    for (let guard = 0; guard < 80; guard++) {
      const res = await sendBg("FLOW_EXT_FETCH_ASSET", { jobId, idx: img.idx, offset, limit: 393216 });
      if (!res || !res.ok || typeof res.base64 !== "string") {
        throw new Error((res && res.error) || "ASSET_CHUNK_FAILED");
      }
      if (res.mime) mime = res.mime;
      if (res.base64.length > 0) {
        const bin = atob(res.base64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        parts.push(bytes);
      }
      if (res.done || !res.nextOffset || res.nextOffset <= offset) break;
      offset = res.nextOffset;
    }
    return new File(parts, img.name || "ref.png", { type: mime });
  }

  async function uploadReferenceImages(jobId, images) {
    if (!Array.isArray(images) || images.length === 0) return;
    for (let idx = 0; idx < images.length; idx++) {
      const img = images[idx];
      await sendBg("FLOW_EXT_PROGRESS", {
        jobId,
        stage: "上传参考图 " + (idx + 1) + "/" + images.length + " (" + String(img.name || "").slice(0, 14) + ")...",
        pct: 28 + Math.round(((idx + 1) / images.length) * 10),
      });
      const stemShort = String(img.name || "").slice(0, 22);
      const ov = () => document.querySelector(".cdk-overlay-container");
      let uploadBtn = findClickableByText(ov(), ["上传媒体内容", "Upload"]);
      if (!uploadBtn) {
        const addBtn =
          document.querySelector("button[aria-label='在提示框中添加素材']") ||
          [...document.querySelectorAll("button[aria-label*='添加素材'], button[aria-label*='Add']")].reverse().find(isVisible);
        if (addBtn) {
          addBtn.click();
          await sleep(1400);
        }
      }
      const existingBtn = stemShort ? findClickableByText(ov(), [stemShort], false) : null;
      if (existingBtn) {
        existingBtn.click();
        await sleep(800);
      } else {
        const fileObj = await fetchRefFile(jobId, img);
        let uploaded = false;
        // 优先直接往页面已存在的 <input type="file"> 写入 File（绝不弹 Windows 文件选择框）
        const fileInps = [...document.querySelectorAll("input[type='file']")];
        const targetInp = fileInps.find((el) => String(el.accept || "*").toLowerCase().includes("image") || String(el.accept || "*").includes("*")) || fileInps[fileInps.length - 1];
        if (targetInp) {
          try {
            const dt = new DataTransfer();
            dt.items.add(fileObj);
            targetInp.files = dt.files;
            targetInp.dispatchEvent(new Event("input", { bubbles: true }));
            targetInp.dispatchEvent(new Event("change", { bubbles: true }));
            uploaded = true;
          } catch {}
        }
        // 兜底：若页面未预挂载 input[type=file]，直接向编辑器/弹窗派发 paste 与 drop 事件挂载参考图
        if (!uploaded) {
          const dropTarget = document.querySelector("div.ProseMirror") || ov() || document.body;
          try {
            const dt = new DataTransfer();
            dt.items.add(fileObj);
            dropTarget.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));
            dropTarget.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
          } catch {}
        }
        for (let i = 0; i < 15; i++) {
          await sleep(800);
          const ovTxt = (ov() && ov().innerText) || "";
          if (!ovTxt.includes("正在上传") && !ovTxt.includes("Uploading") && (!stemShort || ovTxt.includes(stemShort))) {
            break;
          }
        }
        await sleep(500);
      }
      const attachBtn = findClickableByText(ov(), ["添加到提示", "Add to prompt"]);
      if (attachBtn && !attachBtn.disabled) {
        attachBtn.click();
        await sleep(800);
      } else if (stemShort) {
        const itemBtn = findClickableByText(ov(), [stemShort], false);
        if (itemBtn) {
          itemBtn.click();
          await sleep(800);
        }
      }
    }
    if (document.querySelector(".cdk-overlay-backdrop-showing")) {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await sleep(500);
    }
  }

  async function configureSettings(job) {
    if (document.querySelector(".cdk-overlay-backdrop-showing")) {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      await sleep(400);
    }
    const trigs = [...document.querySelectorAll("button[aria-label='设置触发器'], button[aria-label*='Settings'], button")].filter((b) => {
      if (!isVisible(b)) return false;
      const al = b.getAttribute("aria-label") || "";
      const tx = (b.innerText || "").trim();
      return al === "设置触发器" || al.includes("Settings") || /^(视频|图片|Video|Image)/.test(tx);
    });
    const trig = trigs[trigs.length - 1];
    if (!trig) return;
    trig.click();
    await sleep(800);
    const scope = document.querySelector(".cdk-overlay-container") || document;
    const vidTab = findClickableByText(scope, ["视频", "Video"], true);
    if (vidTab) { vidTab.click(); await sleep(500); }
    const refCands = job.refMode === "frames" ? ["帧", "Frames", "Frames to Video"] : ["素材", "Ingredients", "Ingredients to Video"];
    const refBtn = findClickableByText(scope, refCands, true);
    if (refBtn) { refBtn.click(); await sleep(450); }
    if (job.modelLabel && !(scope.innerText || "").toLowerCase().includes(String(job.modelLabel).toLowerCase())) {
      const modelBtn = findClickableByText(scope, ["Veo", "Omni"], false) || scope.querySelector("[role='combobox']");
      if (modelBtn && isVisible(modelBtn)) {
        modelBtn.click();
        await sleep(500);
        const opt = findClickableByText(document, [job.modelLabel], false);
        if (opt) { opt.click(); await sleep(450); }
      }
    }
    const ratioBtn = findClickableByText(scope, [job.aspectRatio || "9:16"], true);
    if (ratioBtn) { ratioBtn.click(); await sleep(400); }
    const resBtn = findClickableByText(scope, [job.resolution || "720p"], true);
    if (resBtn) { resBtn.click(); await sleep(400); }
    const cntBtn = findClickableByText(scope, ["x" + (job.batchCount || 1)], true);
    if (cntBtn) { cntBtn.click(); await sleep(400); }
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await sleep(500);
  }

  function detectPageError() {
    const txt = (document.body && document.body.innerText) || "";
    if (/异常活动|異常活動|unusual activity|suspicious activity/i.test(txt)) {
      return { code: "FLOW_ABNORMAL_ACTIVITY", message: "触发 Google Flow 异常活动风控" };
    }
    if (/点数不足|积分不足|余额不足|out of credits|insufficient credits|not enough credits/i.test(txt)) {
      return { code: "FLOW_OUT_OF_CREDITS", message: "Flow 账号点数不足" };
    }
    return null;
  }

  async function executeFlowJob(job) {
    const jobId = job.jobId;
    await sendBg("FLOW_EXT_PROGRESS", { jobId, stage: "准备 Flow 创作页...", pct: 15 });
    if (location.pathname.includes("/about") || location.hostname.includes("accounts.google.com")) {
      await sendBg("FLOW_EXT_FAIL", { jobId, code: "FLOW_COOKIE_EXPIRED", message: "当前分身未登录 Google Flow" });
      return;
    }

    let editor = document.querySelector("div.ProseMirror");
    if (!editor || !isVisible(editor)) {
      const newBtn = findClickableByText(document, ["新建项目", "New project"], false);
      if (newBtn) {
        newBtn.click();
        editor = await waitForSelector("div.ProseMirror", 16000);
      }
    }
    if (!editor) {
      await sendBg("FLOW_EXT_FAIL", { jobId, code: "FLOW_COOKIE_EXPIRED", message: "未能进入 Flow 创作界面（请确认该分身已登录）" });
      return;
    }

    await sendBg("FLOW_EXT_PROGRESS", { jobId, stage: "配置模型与参数...", pct: 22 });
    await configureSettings(job);

    if (Array.isArray(job.images) && job.images.length > 0) {
      await sendBg("FLOW_EXT_PROGRESS", { jobId, stage: "上传参考图素材...", pct: 30 });
      await uploadReferenceImages(jobId, job.images);
    }

    const getAsbBases = () =>
      new Set(
        [...document.querySelectorAll("video, source, img")]
          .map((e) => e.src || e.currentSrc || "")
          .filter((s) => s && s.includes("/asb/"))
          .map((s) => s.split("=")[0].split("?")[0])
      );
    const beforeBases = getAsbBases();

    await sendBg("FLOW_EXT_PROGRESS", { jobId, stage: "写入提示词并提交...", pct: 40 });
    editor = document.querySelector("div.ProseMirror");
    if (!editor) {
      await sendBg("FLOW_EXT_FAIL", { jobId, code: "FLOW_UI_ERROR", message: "找不到提示词输入框" });
      return;
    }
    editor.focus();
    document.execCommand("selectAll", false, null);
    document.execCommand("delete", false, null);
    const cleanPrompt = String(job.prompt || "").split(/\\r?\\n/).map((s) => s.trim()).filter(Boolean).join(" ");
    document.execCommand("insertText", false, cleanPrompt);
    editor.dispatchEvent(new InputEvent("input", { bubbles: true, data: cleanPrompt, inputType: "insertText" }));
    await sleep(900);

    const genBtn =
      document.querySelector("button[aria-label='开始生成']") ||
      document.querySelector("button[aria-label*='Generate']") ||
      findClickableByText(document, ["开始生成", "Generate"], true);
    if (!genBtn || !isVisible(genBtn)) {
      await sendBg("FLOW_EXT_FAIL", { jobId, code: "FLOW_UI_ERROR", message: "找不到开始生成按钮" });
      return;
    }
    genBtn.click();
    await sendBg("FLOW_EXT_PROGRESS", { jobId, stage: "云端渲染中...", pct: 55 });

    const deadline = Date.now() + 240000;
    let tick = 0;
    while (Date.now() < deadline) {
      await sleep(3500);
      tick++;
      const errObj = detectPageError();
      if (errObj) {
        await sendBg("FLOW_EXT_FAIL", { jobId, code: errObj.code, message: errObj.message });
        return;
      }
      const curList = [...document.querySelectorAll("video, source, img")]
        .map((e) => e.src || e.currentSrc || "")
        .filter((s) => s && s.includes("/asb/"));
      const newAsb = curList.filter((s) => !beforeBases.has(s.split("=")[0].split("?")[0]));
      if (newAsb.length > 0) {
        await sleep(1800);
        await sendBg("FLOW_EXT_PROGRESS", { jobId, stage: "拉取高清 MP4 回传工作台...", pct: 95 });
        const metaNow = await fetchLiveMeta();
        for (const cand of [...newAsb].reverse()) {
          const baseAsb = cand.split("=")[0];
          const vidUrl = baseAsb + "=mm,22,15";
          const res = await sendBg("FLOW_EXT_COMPLETE", {
            jobId,
            videoUrl: vidUrl,
            credits: metaNow.credits,
            tier: metaNow.tier,
            email: metaNow.email,
            projectUrl: location.href,
          });
          if (res && res.ok) {
            return;
          }
        }
      }
      if (tick % 3 === 0) {
        const pct = Math.min(92, 55 + tick * 2);
        await sendBg("FLOW_EXT_PROGRESS", { jobId, stage: "云端渲染中...", pct });
      }
    }
    await sendBg("FLOW_EXT_FAIL", { jobId, code: "FLOW_TIMEOUT", message: "等待 Google Flow 生成超时 (240s)" });
  }

  (async () => {
    await sleep(900);
    const meta = await fetchLiveMeta();
    if (meta.email || meta.credits !== null) {
      await sendBg("FLOW_PAGE_SYNC", meta);
    }
    setInterval(async () => {
      if (isBusy) return;
      const m = await fetchLiveMeta();
      const res = await sendBg("FLOW_EXT_POLL", {
        email: m.email || "",
        credits: m.credits,
        tier: m.tier || "",
        url: location.href,
      });
      if (res && res.ok && res.job && res.job.jobId) {
        isBusy = true;
        try {
          await executeFlowJob(res.job);
        } catch (e) {
          await sendBg("FLOW_EXT_FAIL", { jobId: res.job.jobId, code: "FLOW_EXT_ERR", message: String(e && e.message ? e.message : e) });
        } finally {
          isBusy = false;
        }
      }
    }, 2800);
  })();
})();
`.trim();

    try {
      fs.writeFileSync(path.join(helperDir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf8");
      fs.writeFileSync(path.join(helperDir, "background.js"), backgroundJs, "utf8");
      fs.writeFileSync(path.join(helperDir, "content.js"), contentJs, "utf8");
    } catch {}
    return helperDir;
  }

  async handleIncomingFlowLiveSync(rawPayload = {}) {
    if (!rawPayload || typeof rawPayload !== "object") return { ok: false };
    let email = String(rawPayload.email || "").toLowerCase().trim();
    let tier = String(rawPayload.tier || "").toUpperCase().trim();
    let credits =
      rawPayload.credits !== undefined && rawPayload.credits !== null && rawPayload.credits !== ""
        ? Number(rawPayload.credits)
        : null;
    let cookieHdr = this.parseFlowCookieHeader(rawPayload.cookieHdr || rawPayload.cookie || "");
    let profileDir = String(rawPayload.profileDir || "").trim();
    let accountId = String(rawPayload.accountId || "").trim();

    // 若当前正处于拉起某个 Chrome 分身测点窗口的等待期内 (5分钟内)，自动补全其 profileDir 与 accountId
    if (this._activeChromeSyncTarget && Date.now() - (this._activeChromeSyncTarget.ts || 0) < 300000) {
      if (!profileDir && this._activeChromeSyncTarget.profileDir) {
        profileDir = this._activeChromeSyncTarget.profileDir;
      }
      if (!accountId && this._activeChromeSyncTarget.accountId) {
        accountId = this._activeChromeSyncTarget.accountId;
      }
    }

    // 若传来了完整 Cookie 但未附带 credits，主动向 flow.google.com 查一次
    if (cookieHdr && (credits === null || !email)) {
      const live = await this.queryFlowLiveWithCookie(cookieHdr);
      if (live && live.ok) {
        if (!email && live.email) email = live.email.toLowerCase();
        if (!tier && live.tier) tier = live.tier;
        if (credits === null && live.credits !== null) credits = Number(live.credits);
        cookieHdr = live.cookieHdr || cookieHdr;
      }
    }

    if (credits === null && !email && !cookieHdr) {
      return { ok: false };
    }
    if (!tier || !["ULTRA", "PRO", "NORMAL"].includes(tier)) {
      tier = "NORMAL";
    }

    const syncedData = {
      ok: true,
      email,
      tier,
      credits: credits !== null ? credits : 0,
      profileDir,
      accountId,
      cookieSnippet: cookieHdr ? `Cookie: ${cookieHdr}` : "",
      updatedAt: Date.now(),
    };

    this.saveFlowLiveCookieToCache({
      email,
      tier,
      credits: syncedData.credits,
      profileDir,
      accountId,
      cookieHdr,
    });

    const tierLabel = tier === "NORMAL" ? "普通用户" : tier;
    this.emitToast(
      `✅ 已自动同步 Google Flow 账号 [${email || profileDir || "Flow"}]：${tierLabel} · 剩余 ${syncedData.credits} 点`,
      "success"
    );
    this.emitFlowAccountSynced(syncedData);

    if (typeof this._activeChromeSyncWaiter === "function") {
      const waiter = this._activeChromeSyncWaiter;
      this._activeChromeSyncWaiter = null;
      try {
        waiter(syncedData);
      } catch {}
    }

    return syncedData;
  }

  startFlowLocalSyncServer() {
    if (this._flowSyncServerStarted) return;
    this._flowSyncServerStarted = true;

    // SEC-261107: 以前这里是 Access-Control-Allow-Origin: *，任何网页都能读 /api/state（含本地接口令牌）、
    // 发 /api/ai-control 触发批量跑片扣费、往 /api/flow-sync 塞假 Cookie。现在只放行：
    //   - 不带 Origin 的本机程序（Python 脚本、Node）
    //   - Google Flow 页面（书签小工具）与本工具生成的 Chrome 扩展
    const FLOW_SYNC_ALLOWED_HOSTS = new Set(["127.0.0.1:18923", "localhost:18923"]);
    const isFlowPageOrigin = (o) => o === "https://flow.google.com" || o === "https://labs.google";
    const isExtensionOrigin = (o) => /^chrome-extension:\/\/[a-p]{32}$/.test(o);
    const MAX_SYNC_BODY_BYTES = 256 * 1024;
    const corsFor = (origin) =>
      origin && (isFlowPageOrigin(origin) || isExtensionOrigin(origin))
        ? {
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
            "Access-Control-Allow-Private-Network": "true",
            Vary: "Origin",
          }
        : { Vary: "Origin" };
    const readBody = (req, cb, maxBytes = MAX_SYNC_BODY_BYTES) => {
      const chunks = [];
      let size = 0;
      let aborted = false;
      req.on("data", (c) => {
        if (aborted) return;
        size += c.length;
        if (size > maxBytes) {
          aborted = true;
          chunks.length = 0;
          req.destroy();
          return;
        }
        chunks.push(c);
      });
      req.on("end", () => {
        if (!aborted) cb(Buffer.concat(chunks));
      });
    };

    const server = http.createServer(async (req, res) => {
      const reqOrigin = req.headers.origin ? String(req.headers.origin) : "";
      let corsHeaders = corsFor(reqOrigin);
      try {
        // 防 DNS 重绑定：只认本机地址
        if (!FLOW_SYNC_ALLOWED_HOSTS.has(String(req.headers.host || ""))) {
          res.writeHead(403);
          res.end();
          return;
        }
        if (req.method === "OPTIONS") {
          res.writeHead(204, corsHeaders);
          res.end();
          return;
        }
        const u = new URL(req.url || "/", "http://127.0.0.1:18923");
        const isFlowSyncPath = u.pathname === "/api/flow-sync" || u.pathname.startsWith("/api/flow-ext/");
        // 控制与状态接口只给本机程序用（浏览器发起的请求一定带 Origin）；
        // flow-sync 与 flow-ext 额外放行 Google Flow 页面与本工具的扩展
        const originAllowed = !reqOrigin || (isFlowSyncPath && (isFlowPageOrigin(reqOrigin) || isExtensionOrigin(reqOrigin)));
        if (!originAllowed) {
          res.writeHead(403, { Vary: "Origin" });
          res.end();
          return;
        }
        // 安全：控制/状态接口必须带本地令牌（Python 调用方从 .runtime/workbench_mcp_bridge.json 读取）
        if (u.pathname === "/api/ai-control" || u.pathname === "/api/state") {
          const presented = String(req.headers["x-h3-token"] || "");
          const expected = String(LOCAL_API_TOKEN || "");
          let tokenOk = false;
          try {
            tokenOk = expected.length > 0 && presented.length === expected.length &&
              require("node:crypto").timingSafeEqual(Buffer.from(presented), Buffer.from(expected));
          } catch (_swallowErr) { typeof __swallow === "function" && __swallow("browser_and_flow_sync.cjs:aiControlToken", _swallowErr); }
          if (!tokenOk) {
            res.writeHead(403, { Vary: "Origin" });
            res.end();
            return;
          }
        }
        if (u.pathname === "/api/ai-control" && req.method === "POST") {
          readBody(req, async (bodyBuf) => {
            const chunks = [bodyBuf];
            let parsed = {};
            try {
              parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            } catch {}
            const action = String(parsed.action || "");
            if (action === "ai_engine_active") {
              if (Array.isArray(parsed.active_engines)) {
                this._aiExternalActiveEngines = parsed.active_engines.map((x) => String(x).toLowerCase());
              } else if (parsed.engine) {
                const eng = String(parsed.engine).toLowerCase();
                const set = new Set(this._aiExternalActiveEngines || []);
                if (parsed.active) set.add(eng);
                else set.delete(eng);
                this._aiExternalActiveEngines = [...set];
              }
              this.emitState();
            } else if (action === "sync_config") {
              this.syncFromUserConfigJson(true);
              this.emitState();
            } else if (action === "storyboard_updated") {
              this.storyboardRev = (this.storyboardRev || 0) + 1;
              this.emitState();
            } else if (action === "run_rh_web") {
              this.proMeta.activePlatformEngine = "rh";
              this.proMeta.dispatchStrategy = parsed.dispatchStrategy || "web_only";
              if (parsed.workflow) {
                const rhCfg = (this.settings.configs || []).find((c) => c.name === parsed.workflow || c.workflowId === parsed.workflow);
                if (rhCfg) {
                  this.settings.current = rhCfg.name;
                  this.saveSettings();
                }
              }
              if (!Array.isArray(this.proMeta.webSeats) || this.proMeta.webSeats.length === 0) {
                const scanRes = this.scanChromeProfiles();
                const pickedDirs = (scanRes.profiles || [])
                  .filter((p) => p.hasRhData && (p.isWorkerSeries || p.connStatus === "connected") && !p.isPersonalHint && !p.isProtected)
                  .map((p) => p.profileDir);
                if (pickedDirs.length > 0) {
                  this.saveWebSeatsSelection({
                    selectedProfiles: pickedDirs,
                    dispatchStrategy: this.proMeta.dispatchStrategy,
                  });
                }
              } else {
                this.saveProMeta();
              }
              this.syncToUserConfigJson();
              await this.verifyWebSeatsConnection({});
              if (this.promptFile && fs.existsSync(this.promptFile)) {
                this.loadProject(this.promptFile, true);
              }
              if (parsed.autoStart !== false) {
                this.runUnfinished();
              }
              this.emitState();
            } else if (action === "run_api") {
              this.proMeta.activePlatformEngine = "rh";
              this.proMeta.dispatchStrategy = parsed.dispatchStrategy || "api_only";
              const conc = Math.max(1, Number(parsed.concurrency || 3));
              if (parsed.workflow) {
                const rhCfg = (this.settings.configs || []).find((c) => c.name === parsed.workflow || c.workflowId === parsed.workflow);
                if (rhCfg) {
                  this.settings.current = rhCfg.name;
                }
              }
              for (const cfg of this.settings.configs || []) {
                cfg.maxParallel = conc;
                cfg.perKey = Math.min(conc, Math.max(1, Number(cfg.perKey || 3)));
              }
              this.saveSettings();
              this.saveProMeta();
              this.syncToUserConfigJson();
              this.refreshAccounts();
              if (this.promptFile && fs.existsSync(this.promptFile)) {
                this.loadProject(this.promptFile, true);
              }
              if (parsed.project && this.promptFile && path.basename(String(parsed.project)) !== path.basename(String(this.promptFile))) {
                res.writeHead(409, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" });
                res.end(JSON.stringify({ ok: false, error: "project_mismatch", currentProject: this.promptFile }));
                return;
              }
              if (Array.isArray(parsed.segments) && parsed.segments.length > 0) {
                for (const name of parsed.segments) {
                  const sObj = (this.segments || []).find((x) => x.name === String(name));
                  if (sObj && sObj.status === "已完成" && !parsed.force) continue;
                  this.enqueue(String(name), "（API批量运行）");
                }
              } else if (parsed.autoStart !== false) {
                this.runUnfinished();
              }
              this.emitState();
            } else if (action === "run_colab") {
              if (parsed.project && this.promptFile && path.basename(String(parsed.project)) !== path.basename(String(this.promptFile))) {
                res.writeHead(409, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" });
                res.end(JSON.stringify({ ok: false, error: "project_mismatch", currentProject: this.promptFile }));
                return;
              }
              this.proMeta.activePlatformEngine = "rh";
              this.proMeta.dispatchStrategy = parsed.dispatchStrategy || "colab_only";
              if (parsed.workflow) {
                const colabCfg = (this.settings.configs || []).find((c) => c.name === parsed.workflow || c.workflowId === parsed.workflow);
                if (colabCfg) {
                  this.settings.current = colabCfg.name;
                }
              }
              this.saveSettings();
              this.saveProMeta();
              this.syncToUserConfigJson();
              this.refreshAccounts();
              if (this.promptFile && fs.existsSync(this.promptFile)) {
                this.loadProject(this.promptFile, true);
              }
              const targetSet = Array.isArray(parsed.segments) && parsed.segments.length > 0
                ? new Set(parsed.segments.map((x) => String(x)))
                : null;
              if (targetSet) {
                for (const name of parsed.segments) {
                  const sObj = (this.segments || []).find((x) => x.name === String(name));
                  if (sObj && sObj.status === "已完成" && !parsed.force) continue;
                  this.enqueue(String(name), "（Colab批量运行）");
                }
              } else if (parsed.autoStart !== false) {
                this.runUnfinished();
              }
              this.emitState();
            }
            res.writeHead(200, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: true, aiActiveEngines: this.getActiveAiEnginesList(), webSeatsCount: (this.proMeta.webSeats || []).length }));
          });
          return;
        }
        if (u.pathname === "/api/state" && req.method === "GET") {
          // 本地接口令牌只属于工作台自己的页面，不对外输出
          const { mediaToken: _omitToken, ...publicState } = this.getPublicState();
          res.writeHead(200, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" });
          res.end(JSON.stringify(publicState));
          return;
        }
        if (u.pathname === "/api/flow-ext/poll" && req.method === "POST") {
          readBody(req, async (bodyBuf) => {
            let parsed = {};
            try { parsed = JSON.parse(bodyBuf.toString("utf8")); } catch {}
            const extEmail = String(parsed.email || "").trim().toLowerCase();
            // 仅在点数/档位较上次心跳发生变化时才静默同步，避免每 2.8 秒轮询刷屏弹窗
            if (!this._flowExtPollCache) this._flowExtPollCache = new Map();
            const pollSig = `${parsed.credits ?? ""}|${parsed.tier || ""}`;
            if (extEmail && this._flowExtPollCache.get(extEmail) !== pollSig) {
              this._flowExtPollCache.set(extEmail, pollSig);
              if (parsed.credits !== null && parsed.credits !== undefined) {
                try {
                  await this.handleIncomingFlowLiveSync({
                    email: extEmail,
                    credits: parsed.credits,
                    tier: parsed.tier || "",
                    source: "chrome_extension_poll",
                  });
                } catch {}
              }
            }
            if (!this._flowExtJobs) this._flowExtJobs = new Map();
            let picked = null;
            for (const j of this._flowExtJobs.values()) {
              if (j.status !== "pending") continue;
              const tEm = String(j.targetEmail || "").trim().toLowerCase();
              const hasRealTargetEmail = Boolean(tEm && !/@(chrome|edge|brave)\.local$/i.test(tEm));
              if (hasRealTargetEmail && extEmail && tEm === extEmail) {
                picked = j;
                break;
              }
            }
            if (!picked) {
              const extCredNum = parsed.credits !== null && parsed.credits !== undefined && Number.isFinite(Number(parsed.credits)) ? Number(parsed.credits) : null;
              for (const j of this._flowExtJobs.values()) {
                if (j.status !== "pending") continue;
                const reqC = Number(j.requiredCredits || 1);
                if (extCredNum !== null && extCredNum < reqC) continue;
                const tEm = String(j.targetEmail || "").trim().toLowerCase();
                const hasRealTargetEmail = Boolean(tEm && !/@(chrome|edge|brave)\.local$/i.test(tEm));
                const waitedEnough = Date.now() - (j.createdAt || 0) >= 4000;
                if (!hasRealTargetEmail || !extEmail || waitedEnough) {
                  picked = j;
                  break;
                }
              }
            }
            if (picked) {
              picked.status = "claimed";
              picked.claimedAt = Date.now();
              if (typeof picked.onClaimed === "function") {
                try { picked.onClaimed({ email: extEmail, credits: parsed.credits, tier: parsed.tier }); } catch {}
              }
              res.writeHead(200, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" });
              res.end(JSON.stringify({ ok: true, job: picked.payload }));
              return;
            }
            res.writeHead(200, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: true, job: null }));
          });
          return;
        }
        if (u.pathname === "/api/flow-ext/asset" && req.method === "GET") {
          const jid = String(u.searchParams.get("jobId") || "");
          const idx = parseInt(u.searchParams.get("idx") || "-1", 10);
          const j = this._flowExtJobs && this._flowExtJobs.get(jid);
          const filePath = j && Array.isArray(j.imagePaths) && idx >= 0 && idx < j.imagePaths.length ? j.imagePaths[idx] : "";
          if (!filePath || !fs.existsSync(filePath)) {
            res.writeHead(404, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: false, error: "ASSET_NOT_FOUND" }));
            return;
          }
          const ext = path.extname(filePath).toLowerCase();
          const mime = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : ext === ".webp" ? "image/webp" : "image/png";
          const data = fs.readFileSync(filePath);
          if (u.searchParams.get("json") === "1") {
            const offset = Math.max(0, parseInt(u.searchParams.get("offset") || "0", 10) || 0);
            const limit = Math.max(65536, Math.min(1024 * 1024, parseInt(u.searchParams.get("limit") || "393216", 10) || 393216));
            const slice = data.subarray(offset, Math.min(data.length, offset + limit));
            const nextOffset = offset + slice.length;
            const done = nextOffset >= data.length;
            res.writeHead(200, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: true, mime, totalBytes: data.length, nextOffset, done, base64: slice.toString("base64") }));
            return;
          }
          res.writeHead(200, { ...corsHeaders, "Content-Type": mime, "Content-Length": data.length });
          res.end(data);
          return;
        }
        if (u.pathname === "/api/flow-ext/progress" && req.method === "POST") {
          readBody(req, (bodyBuf) => {
            let parsed = {};
            try { parsed = JSON.parse(bodyBuf.toString("utf8")); } catch {}
            const j = this._flowExtJobs && this._flowExtJobs.get(String(parsed.jobId || ""));
            if (j && typeof j.onProgress === "function") {
              try { j.onProgress(parsed); } catch {}
            }
            res.writeHead(200, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: true }));
          });
          return;
        }
        if (u.pathname === "/api/flow-ext/fail" && req.method === "POST") {
          readBody(req, (bodyBuf) => {
            let parsed = {};
            try { parsed = JSON.parse(bodyBuf.toString("utf8")); } catch {}
            const jid = String(parsed.jobId || "");
            const j = this._flowExtJobs && this._flowExtJobs.get(jid);
            if (j) {
              this._flowExtJobs.delete(jid);
              const errMsg = `${parsed.code || "FLOW_EXT_FAIL"}: ${parsed.message || "扩展执行失败"}`;
              try { j.reject(new Error(errMsg)); } catch {}
            }
            res.writeHead(200, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" });
            res.end(JSON.stringify({ ok: true }));
          });
          return;
        }
        if (u.pathname === "/api/flow-ext/complete" && req.method === "POST") {
          readBody(req, (bodyBuf) => {
            const jid = String(u.searchParams.get("jobId") || "");
            const j = this._flowExtJobs && this._flowExtJobs.get(jid);
            if (!j) {
              res.writeHead(404, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" });
              res.end(JSON.stringify({ ok: false, error: "JOB_NOT_FOUND" }));
              return;
            }
            try {
              if (!bodyBuf || bodyBuf.length < 50000) {
                throw new Error(`VIDEO_TOO_SMALL:${bodyBuf ? bodyBuf.length : 0}`);
              }
              fs.mkdirSync(path.dirname(j.outPath), { recursive: true });
              const tmpOut = j.outPath + ".tmp." + Date.now();
              fs.writeFileSync(tmpOut, bodyBuf);
              fs.renameSync(tmpOut, j.outPath);
              this._flowExtJobs.delete(jid);
              const creditsParam = u.searchParams.get("credits");
              const creditsVal = creditsParam !== null && creditsParam !== "" && Number.isFinite(Number(creditsParam)) ? Number(creditsParam) : null;
              j.resolve({
                ok: true,
                output_path: j.outPath,
                project_url: u.searchParams.get("projectUrl") || "",
                live_credits: creditsVal !== null ? { credits: creditsVal, tier: u.searchParams.get("tier") || "" } : null,
              });
              res.writeHead(200, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" });
              res.end(JSON.stringify({ ok: true, bytes: bodyBuf.length }));
            } catch (e) {
              res.writeHead(500, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" });
              res.end(JSON.stringify({ ok: false, error: e.message }));
            }
          }, 64 * 1024 * 1024);
          return;
        }
        if (u.pathname === "/api/flow-sync") {
          if (req.method === "GET") {
            const dataParam = u.searchParams.get("data") || "";
            let parsed = {};
            try {
              parsed = JSON.parse(dataParam);
            } catch {}
            // 图片信标请求不带 Origin，无法确认来源：只收点数/邮箱，不收 Cookie
            if (parsed && typeof parsed === "object") {
              delete parsed.cookieHdr;
              delete parsed.cookie;
            }
            await this.handleIncomingFlowLiveSync(parsed);
            // 返回 1x1 透明 GIF 兼容 Image Beacon
            const gif = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
            res.writeHead(200, { ...corsHeaders, "Content-Type": "image/gif" });
            res.end(gif);
            return;
          }
          if (req.method === "POST") {
            readBody(req, async (bodyBuf) => {
              let parsed = {};
              try {
                parsed = JSON.parse(bodyBuf.toString("utf8"));
              } catch {}
              const out = await this.handleIncomingFlowLiveSync(parsed);
              res.writeHead(200, { ...corsHeaders, "Content-Type": "application/json; charset=utf-8" });
              res.end(JSON.stringify(out));
            });
            return;
          }
        }

        // 默认引导页
        const bmUrl = this.buildFlowSyncBookmarkletUrl("");
        const html = `<!doctype html><html><head><meta charset="utf-8"><title>Google Flow 实时点数同步助手</title></head>
        <body style="background:#0f172a;color:#f8fafc;font-family:system-ui,sans-serif;padding:32px;text-align:center;">
          <h2 style="color:#38bdf8;">⚡ 视频工作台 Pro · Google Flow 实时点数同步中心</h2>
          <p style="color:#94a3b8;font-size:14px;">将该按钮直接用鼠标左键按住拖到浏览器顶部【书签栏】，在 flow.google.com 页面点一下即可秒传点数：</p>
          <p style="margin:24px 0;"><a href="${bmUrl.replace(/"/g, "&quot;")}" style="display:inline-block;padding:12px 24px;border-radius:99px;background:linear-gradient(135deg,#059669,#0284c7);color:#fff;font-weight:800;text-decoration:none;font-size:15px;box-shadow:0 8px 24px rgba(2,132,199,0.4);">⚡同步Flow点数</a></p>
        </body></html>`;
        res.writeHead(200, { ...corsHeaders, "Content-Type": "text/html; charset=utf-8" });
        res.end(html);
      } catch (e) {
        res.writeHead(500, corsHeaders);
        res.end("error");
      }
    });

    server.on("error", () => {});
    server.listen(18923, "127.0.0.1");
    this._flowSyncServer = server;

    // 后台常驻剪贴板雷达：无论在哪个 Chrome 分身点了「⚡同步Flow点数」书签或复制了 Share Your Cookies，工作台在后台立即自动感应入库
    if (this._flowClipTimer) clearInterval(this._flowClipTimer);
    this._flowClipTimer = setInterval(async () => {
      if (getQuitting() || !clipboard || typeof clipboard.readText !== "function") return;
      try {
        const txt = String(clipboard.readText() || "").trim();
        if (!txt || txt.length < 20 || txt.length > 500000 || txt === this._lastFlowClipDigest) return;
        this._lastFlowClipDigest = txt;
        if (txt.startsWith("FLOW_LIVE_SYNC:")) {
          const jsonStr = txt.slice("FLOW_LIVE_SYNC:".length).trim();
          const payload = JSON.parse(jsonStr);
          await this.handleIncomingFlowLiveSync(payload);
          return;
        }
        if (/^(?:eyJ|W1s|W3s)[A-Za-z0-9+/=_-]{40,}$/.test(txt) || (txt.startsWith("[") && txt.includes("__Secure-1PSID"))) {
          const hdr = this.parseFlowCookieHeader(txt);
          if (hdr && /(?:^|;\s*)(?:SID|__Secure-1PSID|__Secure-3PSID)=/.test(hdr)) {
            await this.handleIncomingFlowLiveSync({ cookieHdr: hdr });
          }
        }
      } catch (_clipErr) {
        // 剪贴板非同步数据或 JSON 截断，静默忽略
      }
    }, 2000);
    if (typeof this._flowClipTimer.unref === "function") this._flowClipTimer.unref();
  }

  triggerChromeBookmarkOrCloseKey(mode = "trigger") {
    if (process.platform === "darwin" && mode !== "close" && Date.now() - (this._macBookmarkHintAt || 0) > 20000) {
      this._macBookmarkHintAt = Date.now();
      // MAC-PORT: mac 上没有 PowerShell 按键模拟，提示用户手动点书签
      try {
        this.emitToast("🍎 Mac 版请在 Chrome 里手动点一下书签栏的「同步 Flow」书签", "info");
      } catch {}
    }
    if (process.platform !== "win32") return;
    const psScript =
      mode === "close"
        ? `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class H3Kb {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  public static void CloseTab() {
    keybd_event(0x11, 0, 0, UIntPtr.Zero);
    keybd_event(0x57, 0, 0, UIntPtr.Zero);
    keybd_event(0x57, 0, 2, UIntPtr.Zero);
    keybd_event(0x11, 0, 2, UIntPtr.Zero);
  }
}
"@
$p = Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and ($_.MainWindowTitle -match 'Flow|Google|Labs') } | Select-Object -First 1
if (-not $p) { $p = Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1 }
if ($p) {
  [H3Kb]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
  Start-Sleep -Milliseconds 120
  [H3Kb]::CloseTab()
}
`
        : `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class H3Kb {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  public static void TriggerFirstBookmark() {
    keybd_event(0x12, 0, 0, UIntPtr.Zero);
    keybd_event(0x10, 0, 0, UIntPtr.Zero);
    keybd_event(0x42, 0, 0, UIntPtr.Zero);
    keybd_event(0x42, 0, 2, UIntPtr.Zero);
    keybd_event(0x10, 0, 2, UIntPtr.Zero);
    keybd_event(0x12, 0, 2, UIntPtr.Zero);
  }
  public static void PressEnter() {
    keybd_event(0x0D, 0, 0, UIntPtr.Zero);
    keybd_event(0x0D, 0, 2, UIntPtr.Zero);
  }
}
"@
$p = Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -and ($_.MainWindowTitle -match 'Flow|Google|Labs') } | Select-Object -First 1
if (-not $p) { $p = Get-Process chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1 }
if ($p) {
  [H3Kb]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
  Start-Sleep -Milliseconds 220
  [H3Kb]::TriggerFirstBookmark()
  Start-Sleep -Milliseconds 320
  [H3Kb]::PressEnter()
}
`;
    try {
      spawn("powershell.exe", ["-NoProfile", "-WindowStyle", "Hidden", "-Command", psScript], {
        detached: true,
        stdio: "ignore",
        windowsHide: true,
      }).unref();
    } catch {}
  }

  async syncSingleChromeProfileFlow({
    profileDir,
    accountId,
    email,
    autoClick = true,
    autoClose = true,
    timeoutMs = 13500,
  } = {}) {
    if (!profileDir) return { ok: false, error: "未绑定 Chrome 分身目录" };
    try {
      this.installFlowSyncBookmarkForSingleProfile(profileDir);
    } catch {}
    this._activeChromeSyncTarget = {
      profileDir,
      accountId: accountId || "",
      email: email || "",
      ts: Date.now(),
    };
    const chromeExe = this.getChromeExePath();
    if (process.platform === "darwin" && !fs.existsSync(chromeExe)) {
      this.emitToast("⚠️ 没找到 Google Chrome，请先在 Mac 上安装 Chrome", "error");
      return { ok: false, error: "Chrome not installed" };
    }
    spawn(
      chromeExe,
      [
        `--profile-directory=${profileDir}`,
        "--disable-blink-features=AutomationControlled",
        "--mute-audio",
        "--disable-background-timer-throttling",
        "--disable-backgrounding-occluded-windows",
        "--disable-renderer-backgrounding",
        "--new-window",
        "https://flow.google.com/?pli=1",
      ],
      {
        detached: true,
        stdio: "ignore",
      }
    ).on("error", (e) => { try { console.error("Chrome 启动失败:", e && e.message); } catch {} }).unref();

    return await new Promise((resolve) => {
      let done = false;
      const autoTimers = [];
      const clearAll = () => {
        for (const t of autoTimers) clearTimeout(t);
        autoTimers.length = 0;
      };

      if (autoClick) {
        for (const delay of [3400, 6200, 9200]) {
          autoTimers.push(
            setTimeout(() => {
              if (!done) this.triggerChromeBookmarkOrCloseKey("trigger");
            }, delay)
          );
        }
      }

      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        clearAll();
        if (this._activeChromeSyncWaiter === onSync) this._activeChromeSyncWaiter = null;
        if (autoClose) {
          this.triggerChromeBookmarkOrCloseKey("close");
        }
        resolve({ ok: false, timeout: true });
      }, timeoutMs);

      const onSync = (syncedData) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        clearAll();
        if (autoClose) {
          setTimeout(() => {
            this.triggerChromeBookmarkOrCloseKey("close");
          }, 350);
        }
        setTimeout(() => resolve({ ok: true, ...syncedData }), 750);
      };
      this._activeChromeSyncWaiter = onSync;
    });
  }

  cdpSendCommandViaHttp(wsUrl, method, params = {}) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        resolve(val);
      };
      const timer = setTimeout(() => finish(null), 3200);
      try {
        const u = new URL(wsUrl);
        const key = crypto.randomBytes(16).toString("base64");
        const req = http.request({
          hostname: u.hostname,
          port: u.port || 80,
          path: u.pathname + u.search,
          method: "GET",
          headers: {
            Connection: "Upgrade",
            Upgrade: "websocket",
            "Sec-WebSocket-Key": key,
            "Sec-WebSocket-Version": "13",
          },
        });
        req.on("upgrade", (res, socket) => {
          const payload = Buffer.from(JSON.stringify({ id: 1, method, params }), "utf8");
          const mask = crypto.randomBytes(4);
          let header;
          if (payload.length < 126) {
            header = Buffer.alloc(6);
            header[0] = 0x81;
            header[1] = 0x80 | payload.length;
            mask.copy(header, 2);
          } else {
            header = Buffer.alloc(8);
            header[0] = 0x81;
            header[1] = 0x80 | 126;
            header.writeUInt16BE(payload.length, 2);
            mask.copy(header, 4);
          }
          const masked = Buffer.alloc(payload.length);
          for (let i = 0; i < payload.length; i++) masked[i] = payload[i] ^ mask[i % 4];
          socket.write(Buffer.concat([header, masked]));

          let acc = Buffer.alloc(0);
          socket.on("data", (chunk) => {
            acc = Buffer.concat([acc, chunk]);
            while (acc.length >= 2) {
              const opcode = acc[0] & 0x0f;
              let len = acc[1] & 0x7f;
              let offset = 2;
              if (len === 126) {
                if (acc.length < 4) return;
                len = acc.readUInt16BE(2);
                offset = 4;
              } else if (len === 127) {
                if (acc.length < 10) return;
                len = Number(acc.readBigUInt64BE(2));
                offset = 10;
              }
              if (acc.length < offset + len) return;
              const bodyBuf = acc.subarray(offset, offset + len);
              acc = acc.subarray(offset + len);
              if (opcode === 0x01) {
                try {
                  const obj = JSON.parse(bodyBuf.toString("utf8"));
                  if (obj && obj.id === 1) {
                    clearTimeout(timer);
                    socket.destroy();
                    finish(obj.result || null);
                    return;
                  }
                } catch {}
              }
            }
          });
          socket.on("error", () => {
            clearTimeout(timer);
            finish(null);
          });
        });
        req.on("error", () => {
          clearTimeout(timer);
          finish(null);
        });
        req.end();
      } catch {
        clearTimeout(timer);
        finish(null);
      }
    });
  }

  async extractCdpFlowSession(port = 9222) {
    try {
      const resp = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1200) });
      if (!resp.ok) return null;
      const ver = await resp.json();
      if (!ver || !ver.webSocketDebuggerUrl) return null;
      const res = await this.cdpSendCommandViaHttp(ver.webSocketDebuggerUrl, "Storage.getCookies");
      const cookies = (res && res.cookies) || [];
      const valid = cookies.filter((c) => {
        const d = String(c.domain || "").toLowerCase();
        return (d === ".google.com" || d === "google.com" || d === "flow.google.com" || d === ".flow.google.com") && (c.path === "/" || !c.path);
      });
      if (!valid.length) return null;
      const cookieHdr = valid.map((c) => `${c.name}=${c.value}`).join("; ");
      const live = await this.queryFlowLiveWithCookie(cookieHdr);
      if (live && live.ok) {
        if (live.email) {
          this.saveFlowLiveCookieToCache({
            email: live.email,
            tier: live.tier,
            credits: live.credits,
            cookieHdr: live.cookieHdr,
          });
        }
        return live;
      }
      return null;
    } catch {
      return null;
    }
  }

  async extractElectronPartitionFlowCookie(partKey) {
    if (!session || typeof session.fromPartition !== "function") return "";
    try {
      const ses = session.fromPartition(`persist:flow_${String(partKey || "default").replace(/[^a-zA-Z0-9_-]/g, "_")}`);
      const all = await ses.cookies.get({});
      const valid = (all || []).filter((c) => {
        const d = String(c.domain || "").toLowerCase();
        return (d === ".google.com" || d === "google.com" || d === "flow.google.com" || d === ".flow.google.com") && (c.path === "/" || !c.path);
      });
      if (!valid.some((c) => c.name === "SID" || c.name === "__Secure-1PSID")) return "";
      return valid.map((c) => `${c.name}=${c.value}`).join("; ");
    } catch {
      return "";
    }
  }

  async _terminateFlowIsolatedBrowserProcesses(isolatedUd) {
    const cleanUd = String(isolatedUd || "").trim().replace(/[\\/]+$/, "");
    if (!cleanUd || !cleanUd.toLowerCase().includes("flow_profiles")) return false;
    if (process.platform !== "win32") {
      // macOS / Linux 精准边界匹配：避免 chrome_sandbox_1 误杀 chrome_sandbox_10
      const regexSafe = cleanUd.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      await new Promise((resolve) => {
        try {
          execFile("pkill", ["-f", `--user-data-dir=${regexSafe}(["'\\s]|$)`], { timeout: 5000 }, () => resolve());
        } catch (_err) {
          resolve();
        }
      });
      await new Promise((r) => setTimeout(r, 400));
      return true;
    }
    const escapedRegex = cleanUd.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/'/g, "''");
    const psCmd =
      `$pat = '(?i)--user-data-dir=("|' + "'" + ')?${escapedRegex}(?:[\\\\/])?(?="|' + "'" + '|\\s|$)'; ` +
      `$procs = Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(chrome|msedge|brave)\\.exe$' -and $_.CommandLine -and ($_.CommandLine -match $pat) }; ` +
      `foreach ($p in $procs) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue } catch { $null } }`;
    await new Promise((resolve) => {
      try {
        execFile(
          "powershell.exe",
          ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", psCmd],
          { windowsHide: true, timeout: 6000 },
          () => resolve()
        );
      } catch (_err) {
        resolve();
      }
    });
    await new Promise((r) => setTimeout(r, 450));
    return true;
  }

  async createFlowSandboxAccount({ label, tier, browserType } = {}) {
    if (!Array.isArray(this.proMeta.flowAccounts)) {
      this.proMeta.flowAccounts = [];
    }
    const pool = this.proMeta.flowAccounts;
    const usedProfiles = new Set(pool.map((a) => String(a && a.profileDir ? a.profileDir : "").toLowerCase()));
    let idx = pool.length + 1;
    while (usedProfiles.has(`sandbox_${idx}`)) idx += 1;
    const profileDir = `sandbox_${idx}`;
    const bt = String(browserType || "chrome").toLowerCase();
    const spec = this.detectInstalledBrowserSpec ? this.detectInstalledBrowserSpec(bt) : {};
    const displayLabel = String(label || `Flow 沙盒 #${idx}`).trim();
    const newAcc = {
      id: `flow_${bt}_${profileDir}_${Date.now().toString(36)}`,
      email: displayLabel,
      note: displayLabel,
      tier: (() => {
        const up = String(tier || "").trim().toUpperCase();
        return up === "ULTRA" || up === "PRO" || up === "NORMAL" ? up : "PRO";
      })(),
      profileDir,
      browserType: bt,
      browserExe: spec.exe || "",
      credits: 0,
      cookieStatus: "missing",
      connStatus: "need_login",
      disabled: false,
      running: 0,
      createdAt: Date.now(),
    };
    pool.push(newAcc);
    this.saveProMeta();
    this.emitState();
    const loginRes = await this.openFlowLoginAndSyncWindow({
      accountId: newAcc.id,
      profileDir: newAcc.profileDir,
      email: newAcc.email,
      browserType: newAcc.browserType,
      browserExe: newAcc.browserExe,
    });
    return { ok: true, account: newAcc, loginRes };
  }

  async openFlowLoginAndSyncWindow({ accountId, profileDir, email, browserType, browserExe } = {}) {
    const pool = Array.isArray(this.proMeta?.flowAccounts) ? this.proMeta.flowAccounts : [];
    const acc =
      pool.find((a) => accountId && a.id === accountId) ||
      pool.find((a) => profileDir && a.profileDir === profileDir) ||
      {};
    const bt = String(browserType || acc.browserType || "chrome").toLowerCase();
    const spec = this.detectInstalledBrowserSpec ? this.detectInstalledBrowserSpec(bt) : {};
    const targetProfile = String(profileDir || acc.profileDir || "Default").trim() || "Default";
    const exe = (browserExe && isAllowedBrowserExe(browserExe) && fs.existsSync(browserExe) ? browserExe : acc.browserExe && isAllowedBrowserExe(acc.browserExe) && fs.existsSync(acc.browserExe) ? acc.browserExe : spec.exe) || this.getChromeExePath();
    const isolatedUd = this.getFlowIsolatedUserDataDir(bt, targetProfile);

    // 启动可见登录窗前，先精准清理占用同一隔离目录的屏外静默残留浏览器，防止 Chrome 将新页面静默发到 -32000,-32000 屏幕外
    await this._terminateFlowIsolatedBrowserProcesses(isolatedUd);

    // 通过统一沙盒与端口频段管家分配 Flow 专属端口（21000~21999，与 flow_runner.py 100% 一致，永不碰 9222）
    const sandboxManager = require("../core/sandbox_manager.cjs");
    const cdpPort = sandboxManager.allocateAccountPort("flow", targetProfile, bt);

    const launchArgs = [
      `--remote-debugging-port=${cdpPort}`,
      "--remote-debugging-address=127.0.0.1",
      `--user-data-dir=${isolatedUd}`,
      `--profile-directory=${targetProfile}`,
      "--window-position=120,80",
      "--window-size=1280,860",
      "--no-first-run",
      "--no-default-browser-check",
      "https://flow.google.com/?pli=1",
    ];

    try {
      spawn(exe, launchArgs, {
        detached: true,
        stdio: "ignore",
      })
        .on("error", (e) => {
          try {
            console.error("Flow 独立隔离登录窗口启动失败:", e && e.message);
          } catch {}
        })
        .unref();
      this.emitToast(
        `🌊 已打开 Flow 独立隔离浏览器 [${email || targetProfile}]：请登录一次 Google 账号进入 Flow 页面后关闭窗口，之后将全程后台静默运行`,
        "info"
      );
      return {
        ok: true,
        accountId: accountId || acc.id || "",
        profileDir: targetProfile,
        userDataDir: isolatedUd,
      };
    } catch (e) {
      return { ok: false, error: `启动 Flow 独立浏览器失败: ${e && e.message ? e.message : e}` };
    }
  }

  async _legacyOpenFlowElectronLoginWindow({ accountId, profileDir, email, cookieSnippet } = {}) {
    const partKey = profileDir || accountId || email || "default";
    this._activeChromeSyncTarget = {
      profileDir: profileDir || "",
      accountId: accountId || "",
      email: email || "",
      ts: Date.now(),
    };
    // 1) 若剪贴板或账号传入的 cookieSnippet 已经包含刚导出的有效 Cookie (含 Share Your Cookies Base64 / JSON)，直接秒级识别无需等待
    try {
      const candidates = [];
      if (cookieSnippet) {
        const h1 = this.parseFlowCookieHeader(cookieSnippet);
        if (h1) candidates.push(h1);
      }
      if (clipboard && typeof clipboard.readText === "function") {
        const clipTxt = String(clipboard.readText() || "").trim();
        if (clipTxt.length >= 32 && clipTxt.length < 500000) {
          const h2 = this.parseFlowCookieHeader(clipTxt);
          if (h2 && !candidates.includes(h2)) candidates.push(h2);
        }
      }
      for (const candHdr of candidates) {
        const preLive = await this.queryFlowLiveWithCookie(candHdr);
        if (preLive && preLive.ok) {
          this.saveFlowLiveCookieToCache({
            email: preLive.email || email || "",
            profileDir,
            accountId,
            tier: preLive.tier,
            credits: preLive.credits,
            cookieHdr: preLive.cookieHdr,
          });
          this.emitToast(
            `✅ 已自动识别 Google Flow 账号 [${preLive.email || email || partKey}]：${preLive.tier === "NORMAL" ? "普通用户" : preLive.tier || "普通用户"} · 剩余 ${preLive.credits} 点`,
            "success"
          );
          return {
            ok: true,
            accountId,
            profileDir,
            email: preLive.email || email || "",
            tier: preLive.tier || "NORMAL",
            credits: preLive.credits,
            cookieSnippet: `Cookie: ${preLive.cookieHdr}`,
          };
        }
      }
    } catch {}

    if (!BrowserWindow || !session) {
      await shell.openExternal("https://flow.google.com/?pli=1");
      return { ok: false };
    }
    const partition = `persist:flow_${String(partKey).replace(/[^a-zA-Z0-9_-]/g, "_")}`;
    const cleanUa = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    try {
      const ses = session.fromPartition(partition);
      ses.setUserAgent(cleanUa);
    } catch {}

    const win = new BrowserWindow({
      width: 1120,
      height: 780,
      title: `Google Flow 账号登录与实时点数同步 (${email || profileDir || accountId || "Flow"}) — 登录或点 Chrome 书签「⚡同步Flow点数」即自动识别`,
      autoHideMenuBar: true,
      webPreferences: {
        partition,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    win.webContents.setUserAgent(cleanUa);
    win.loadURL("https://flow.google.com/?pli=1");

    return await new Promise((resolve) => {
      let resolved = false;
      let lastCheckedClip = "";
      const finishWithLive = (live, closeOnSuccess = true) => {
        if (resolved || !live || !live.ok) return;
        resolved = true;
        if (this._activeChromeSyncWaiter === onExternalSync) {
          this._activeChromeSyncWaiter = null;
        }
        this.saveFlowLiveCookieToCache({
          email: live.email || email || "",
          profileDir,
          accountId,
          tier: live.tier,
          credits: live.credits,
          cookieHdr: live.cookieHdr || "",
        });
        this.emitToast(
          `✅ 已自动扫描识别 Google Flow 账号 [${live.email || email || partKey}]：${live.tier === "NORMAL" ? "普通用户" : live.tier || "普通用户"} · 剩余 ${live.credits} 点`,
          "success"
        );
        if (closeOnSuccess && !win.isDestroyed()) {
          setTimeout(() => {
            if (!win.isDestroyed()) win.close();
          }, 500);
        }
        resolve({
          ok: true,
          accountId,
          profileDir,
          email: live.email || email || "",
          tier: live.tier || "NORMAL",
          credits: live.credits,
          cookieSnippet: live.cookieHdr ? `Cookie: ${live.cookieHdr}` : undefined,
        });
      };

      const onExternalSync = (syncedData) => {
        if (syncedData && syncedData.ok) {
          finishWithLive(syncedData, true);
        }
      };
      this._activeChromeSyncWaiter = onExternalSync;

      const trySyncNow = async (closeOnSuccess = true) => {
        if (resolved) return;
        // A) 检查系统剪贴板是否刚复制了 Share Your Cookies / Cookie-Editor 的 Cookie
        if (clipboard && typeof clipboard.readText === "function") {
          try {
            const clipTxt = String(clipboard.readText() || "").trim();
            if (clipTxt && clipTxt !== lastCheckedClip && clipTxt.length >= 32 && clipTxt.length < 500000) {
              lastCheckedClip = clipTxt;
              const clipHdr = this.parseFlowCookieHeader(clipTxt);
              if (clipHdr) {
                const clipLive = await this.queryFlowLiveWithCookie(clipHdr);
                if (clipLive && clipLive.ok) {
                  finishWithLive(clipLive, closeOnSuccess);
                  return;
                }
              }
            }
          } catch {}
        }

        // B) 检查内置窗口 Partition Cookie
        const hdr = await this.extractElectronPartitionFlowCookie(partKey);
        if (hdr) {
          const live = await this.queryFlowLiveWithCookie(hdr);
          if (live && live.ok) {
            finishWithLive(live, closeOnSuccess);
            return;
          }
        }

        // C) 若窗口已处于 flow.google.com 域下，直接在页面上下文内执行同源 nzlxg 查询
        if (!win.isDestroyed()) {
          try {
            const curUrl = win.webContents.getURL() || "";
            if (/^https:\/\/flow\.google\.com\//i.test(curUrl)) {
              const pageRes = await win.webContents.executeJavaScript(`
                (async () => {
                  try {
                    const html = document.documentElement.innerHTML || "";
                    const atM = html.match(/"SNlM0e"\\s*:\\s*"([^"]+)"/);
                    if (!atM || !atM[1]) return null;
                    const blM = html.match(/"cfb2h"\\s*:\\s*"([^"]+)"/);
                    const sidM = html.match(/"FdrFJe"\\s*:\\s*"([^"]+)"/);
                    const emM = html.match(/"oPEP7c"\\s*:\\s*"([^"@]+@[^"]+)"/) || html.match(/([a-zA-Z0-9._%+-]+@gmail\\.com)/i);
                    const params = new URLSearchParams();
                    params.set("f.req", JSON.stringify([[["nzlxg", "[]", null, "generic"]]]));
                    params.set("at", atM[1]);
                    const u = "/_/AiSandboxAngularFrontend/data/batchexecute?rpcids=nzlxg&source-path=%2F&bl=" +
                      encodeURIComponent(blM ? blM[1] : "boq_labs-ai-sandbox-frontend_20261104.10_p1") +
                      "&f.sid=" + encodeURIComponent(sidM ? sidM[1] : "") + "&hl=zh-CN&rt=c";
                    const r = await fetch(u, {
                      method: "POST",
                      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
                      body: params.toString(),
                      credentials: "include"
                    });
                    if (!r.ok) return null;
                    const txt = await r.text();
                    const m = txt.match(/\\["wrb\\.fr"\\s*,\\s*"nzlxg"\\s*,\\s*"((?:\\\\.|[^"\\\\])*)"/);
                    if (!m || !m[1]) return null;
                    const arr = JSON.parse(JSON.parse('"' + m[1] + '"'));
                    if (Array.isArray(arr) && (typeof arr[0] === "number" || arr[0] === null)) {
                      return {
                        ok: true,
                        credits: typeof arr[0] === "number" ? Number(arr[0]) : 0,
                        tier: arr[3] === 3 ? "ULTRA" : arr[3] === 2 ? "PRO" : "NORMAL",
                        email: emM && emM[1] ? emM[1].toLowerCase() : ""
                      };
                    }
                  } catch (e) {}
                  return null;
                })()
              `);
              if (pageRes && pageRes.ok) {
                const latestHdr = await this.extractElectronPartitionFlowCookie(partKey);
                pageRes.cookieHdr = latestHdr || hdr || "";
                finishWithLive(pageRes, closeOnSuccess);
                return;
              }
            }
          } catch {}
        }
      };

      const pollTimer = setInterval(() => {
        if (win.isDestroyed()) {
          clearInterval(pollTimer);
          return;
        }
        trySyncNow(true).catch(() => {});
      }, 1600);

      win.webContents.on("did-finish-load", () => {
        trySyncNow(true).catch(() => {});
      });

      win.on("closed", async () => {
        clearInterval(pollTimer);
        if (this._activeChromeSyncWaiter === onExternalSync) {
          this._activeChromeSyncWaiter = null;
        }
        if (!resolved) {
          await trySyncNow(false).catch(() => {});
        }
        if (!resolved) {
          resolved = true;
          resolve({ ok: false });
        }
      });
    });
  }

  async verifyFlowAccounts({ accounts = [], targetAccountId = "", forceLive = false } = {}) {
    const userDataDir = this.getChromeUserDataDir();
    const localStateInfoMap = {};
    if (userDataDir) {
      const localStatePath = path.join(userDataDir, "Local State");
      if (fs.existsSync(localStatePath)) {
        try {
          const ls = JSON.parse(fs.readFileSync(localStatePath, "utf8"));
          Object.assign(localStateInfoMap, (ls && ls.profile && ls.profile.info_cache) || {});
        } catch {}
      }
    }

    // 预探测本机活跃 CDP 调试端口 (9222/9223)、已持久化缓存会话与系统剪贴板中的真实 Flow Cookie / 书签回传数据
    const liveByKey = new Map();
    let cdpDefaultLive = null;
    let clipboardLive = null;
    const cachedCookiesMap = this.loadFlowLiveCookiesCache();
    const queriedHeaderMap = new Map();

    const setLiveIfNewer = (key, val) => {
      if (!key || !val) return;
      const lk = key.toLowerCase();
      const existing = liveByKey.get(lk);
      if (!existing || Number(val.updatedAt || 0) >= Number(existing.updatedAt || 0)) {
        liveByKey.set(lk, val);
      }
    };

    const nowMs = Date.now();
    const maxCacheAgeMs = 48 * 3600 * 1000;
    for (const [k, entry] of Object.entries(cachedCookiesMap)) {
      if (!entry || typeof entry !== "object") continue;
      const hasCachedCredits = entry.credits !== undefined && entry.credits !== null;
      const entryTs = Number(entry.updatedAt || 0);
      if (
        (forceLive || !hasCachedCredits) &&
        entry.cookieHdr &&
        /(?:^|;\s*)(?:SID|__Secure-1PSID|__Secure-3PSID)=/.test(entry.cookieHdr)
      ) {
        let cachedRes = queriedHeaderMap.get(entry.cookieHdr);
        if (!cachedRes) {
          cachedRes = await this.queryFlowLiveWithCookie(entry.cookieHdr);
          if (cachedRes && cachedRes.ok) cachedRes.updatedAt = Date.now();
          queriedHeaderMap.set(entry.cookieHdr, cachedRes);
        }
        if (cachedRes && cachedRes.ok) {
          if (!cdpDefaultLive) cdpDefaultLive = cachedRes;
          setLiveIfNewer(k, cachedRes);
          if (cachedRes.email) setLiveIfNewer(cachedRes.email, cachedRes);
          if (entry.profileDir) setLiveIfNewer(`profile:${entry.profileDir}`, cachedRes);
          if (entry.accountId) setLiveIfNewer(`id:${entry.accountId}`, cachedRes);
        }
        // 已实测校验过该 Cookie：有效则写入 liveByKey，失效则直接跳过，绝不回退成旧缓存伪装有效
        continue;
      }
      // 非强制刷新时仅复用 48 小时内的新鲜缓存，避免陈旧过期缓存长期伪装绿灯
      if (hasCachedCredits && entryTs > 0 && nowMs - entryTs <= maxCacheAgeMs) {
        const directRes = {
          ok: true,
          email: entry.email || "",
          tier: entry.tier || "NORMAL",
          credits: Number(entry.credits),
          cookieHdr: entry.cookieHdr || "",
          updatedAt: entryTs,
        };
        setLiveIfNewer(k, directRes);
        if (entry.email) setLiveIfNewer(String(entry.email), directRes);
        if (entry.profileDir) setLiveIfNewer(`profile:${entry.profileDir}`, directRes);
        if (entry.accountId) setLiveIfNewer(`id:${entry.accountId}`, directRes);
      }
    }

    if (forceLive) {
      const sandboxManager = require("../core/sandbox_manager.cjs");
      const flowScript = path.join(WORKFLOW_ROOT_DIR, "core", "flow_runner.py");
      const targetAccs = (Array.isArray(accounts) ? accounts : []).filter(
        (a) => a && a.profileDir && (!targetAccountId || a.id === targetAccountId)
      );
      const probeSingleFlowSandbox = async (acc) => {
        const bt = String(acc.browserType || "chrome").toLowerCase();
        const pDir = String(acc.profileDir || "Default").trim() || "Default";
        const cdpPort = sandboxManager.allocateAccountPort("flow", pDir, bt);
        const isolatedUd = this.getFlowIsolatedUserDataDir(bt, pDir);
        const spec = this.detectInstalledBrowserSpec ? this.detectInstalledBrowserSpec(bt) : {};
        const exe = (acc.browserExe && isAllowedBrowserExe(acc.browserExe) && fs.existsSync(acc.browserExe) ? acc.browserExe : spec.exe) || this.getChromeExePath();

        // 优先走 flow_runner.py --check-quota-only（在 Chrome 沙盒内部用浏览器自身代理与 Cookie 直查 nzlxg，彻底绕开 Node fetch 无代理问题）
        let cdpRes = null;
        if (fs.existsSync(flowScript) && isolatedUd && fs.existsSync(isolatedUd)) {
          const runOnce = () =>
            new Promise((resolve) => {
              const pyArgs = [
                flowScript,
                "--check-quota-only",
                "--browser", bt,
                "--profile-dir", pDir,
                "--user-data-dir", isolatedUd,
                "--port", String(cdpPort),
              ];
              if (exe) pyArgs.push("--browser-exe", exe);
              const child = spawn(PYTHON_CMD || "python", pyArgs, {
                cwd: WORKFLOW_ROOT_DIR,
                windowsHide: true,
                env: {
                  ...process.env,
                  H3_WORKBENCH_EXEC_TOKEN: LOCAL_API_TOKEN || "",
                  PYTHONIOENCODING: "utf-8",
                  PYTHONUNBUFFERED: "1",
                },
              });
              let outText = "";
              let errText = "";
              const timer = setTimeout(() => {
                try {
                  if (process.platform === "win32" && child.pid) {
                    spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
                  } else {
                    child.kill();
                  }
                } catch {}
                resolve(null);
              }, 60000);
              child.stdout.on("data", (d) => (outText += d.toString()));
              child.stderr.on("data", (d) => (errText += d.toString()));
              child.on("error", () => {
                clearTimeout(timer);
                resolve(null);
              });
              child.on("close", () => {
                clearTimeout(timer);
                try {
                  const m = outText.match(/FLOW_RESULT_JSON:(\{[\s\S]*\})/);
                  if (m) {
                    const parsed = JSON.parse(m[1]);
                    const lc = (parsed && (parsed.quota || parsed.live_credits)) || parsed;
                    if (lc && lc.credits !== undefined && lc.credits !== null) {
                      return resolve({
                        ok: true,
                        email: lc.email || acc.email || "",
                        tier: lc.tier || "NORMAL",
                        credits: Number(lc.credits),
                        cookieHdr: "",
                      });
                    }
                  }
                } catch {}
                if (errText && this.log) {
                  const shortErr = errText.trim().split(/\r?\n/).slice(-2).join(" | ").slice(0, 220);
                  if (shortErr) this.log(`⚠️ Flow 沙盒 [${pDir}] 扫描点数未返回结果：${shortErr}`);
                }
                resolve(null);
              });
            });
          try {
            cdpRes = await runOnce();
            // 首次冷启动偶发网络慢时自动静默重试 1 次
            if (!cdpRes || !cdpRes.ok) {
              cdpRes = await runOnce();
            }
          } catch {}
        }

        // 兜底：若页面已开着，再尝试 CDP 直读
        if (!cdpRes || !cdpRes.ok) {
          cdpRes = await this.extractCdpFlowSession(cdpPort);
        }

        if (cdpRes && cdpRes.ok) {
          cdpRes.updatedAt = Date.now();
          this.saveFlowLiveCookieToCache({
            email: cdpRes.email || acc.email || "",
            profileDir: pDir,
            accountId: acc.id || "",
            tier: cdpRes.tier,
            credits: cdpRes.credits,
            cookieHdr: cdpRes.cookieHdr || "",
          });
          setLiveIfNewer(`profile:${pDir}`, cdpRes);
          if (acc.id) setLiveIfNewer(`id:${acc.id}`, cdpRes);
          if (cdpRes.email) setLiveIfNewer(cdpRes.email, cdpRes);
        }
      };

      // 最多 3 个沙盒并发静默巡检（各占 21000~21999 独立端口，互不干扰，速度提升 3 倍且不漏扫）
      const concurrency = Math.min(3, Math.max(1, targetAccs.length));
      let cursor = 0;
      await Promise.all(
        Array.from({ length: concurrency }, async () => {
          while (cursor < targetAccs.length) {
            const idx = cursor++;
            await probeSingleFlowSandbox(targetAccs[idx]);
          }
        })
      );
    }

    if (clipboard && typeof clipboard.readText === "function") {
      try {
        const clipTxt = String(clipboard.readText() || "").trim();
        if (clipTxt.startsWith("FLOW_LIVE_SYNC:")) {
          const payload = JSON.parse(clipTxt.slice("FLOW_LIVE_SYNC:".length).trim());
          if (payload && payload.credits !== undefined) {
            clipboardLive = {
              ok: true,
              email: payload.email || "",
              tier: payload.tier || "NORMAL",
              credits: Number(payload.credits),
              profileDir: payload.profileDir || "",
              cookieHdr: "",
            };
            this.saveFlowLiveCookieToCache(clipboardLive);
            if (clipboardLive.email) liveByKey.set(clipboardLive.email.toLowerCase(), clipboardLive);
            if (clipboardLive.profileDir) liveByKey.set(`profile:${clipboardLive.profileDir}`.toLowerCase(), clipboardLive);
          }
        } else if (
          clipTxt.length >= 32 &&
          clipTxt.length < 500000 &&
          (/^(?:eyJ|W1s|W3s)[A-Za-z0-9+/=_-]{40,}$/.test(clipTxt) || clipTxt.includes("__Secure-1PSID") || clipTxt.includes("SID="))
        ) {
          const clipHdr = this.parseFlowCookieHeader(clipTxt);
          if (clipHdr && /(?:^|;\s*)(?:SID|__Secure-1PSID|__Secure-3PSID)=/.test(clipHdr)) {
            let clipRes = queriedHeaderMap.get(clipHdr);
            if (!clipRes) {
              clipRes = await this.queryFlowLiveWithCookie(clipHdr);
              queriedHeaderMap.set(clipHdr, clipRes);
            }
            if (clipRes && clipRes.ok) {
              clipboardLive = clipRes;
              if (clipRes.email) {
                this.saveFlowLiveCookieToCache({
                  email: clipRes.email,
                  tier: clipRes.tier,
                  credits: clipRes.credits,
                  cookieHdr: clipRes.cookieHdr,
                });
                liveByKey.set(clipRes.email.toLowerCase(), clipRes);
              }
            }
          }
        }
      } catch {}
    }

    const matchedLiveEmails = new Set();
    const results = [];
    for (const acc of Array.isArray(accounts) ? accounts : []) {
      const item = {
        id: acc.id,
        profileDir: acc.profileDir || "",
        status: "expired",
        email: acc.email || "",
        tier: acc.tier || "",
        credits: null,
        creditsDetected: false,
        authToken: acc.authToken || "",
        cookieSnippet: acc.cookieSnippet || "",
        summary: "",
      };

      // 1) 若绑定了本机 Chrome 独立分身，先提取真实 Gmail 与本地会话状态（带 60s 内存缓存，仅在手动刷新单个/全部时强制重扫）
      if (acc.profileDir && userDataDir) {
        const info = localStateInfoMap[acc.profileDir] || {};
        const check = this.inspectProfileFlowSession(
          userDataDir,
          acc.profileDir,
          info,
          Boolean(forceLive && (!targetAccountId || targetAccountId === acc.id))
        );
        if (check.flowEmail && (!item.email || /@chrome\.local$/i.test(item.email))) {
          item.email = check.flowEmail;
        }
        if (check.flowToken) item.authToken = check.flowToken;
        if (check.flowStatus === "connected" || check.flowStatus === "google_logged") {
          item.status = "connected";
          item.summary = check.flowSummaryText;
        } else {
          item.status = "expired";
          item.summary = check.flowSummaryText;
        }
      }

      // 2) 优先用账号自身的真实 Cookie (支持 Share Your Cookies Base64 / JSON / Header) 或内置持久会话请求 flow.google.com 扫描实时点数
      let cookieHdr = this.parseFlowCookieHeader(acc.cookieSnippet);
      if (!cookieHdr && (forceLive || acc.id === targetAccountId)) {
        cookieHdr = await this.extractElectronPartitionFlowCookie(acc.profileDir || acc.id);
      }
      if (cookieHdr && (forceLive || !acc.creditsDetected || acc.id === targetAccountId)) {
        let live = queriedHeaderMap.get(cookieHdr);
        if (!live) {
          live = await this.queryFlowLiveWithCookie(cookieHdr);
          queriedHeaderMap.set(cookieHdr, live);
        }
        if (live && live.ok) {
          item.status = "connected";
          item.credits = live.credits;
          item.creditsDetected = true;
          if (live.tier) item.tier = live.tier;
          if (live.email) {
            item.email = live.email;
            matchedLiveEmails.add(live.email.toLowerCase());
            this.saveFlowLiveCookieToCache({
              email: live.email,
              profileDir: acc.profileDir || "",
              accountId: acc.id || "",
              tier: live.tier,
              credits: live.credits,
              cookieHdr: live.cookieHdr,
            });
          }
          item.cookieSnippet = `Cookie: ${live.cookieHdr}`;
        } else {
          item.status = "expired";
          item.cookieExpired = true;
          item.summary = "Cookies 已过期，请更新";
        }
      }

      // 3) 若账号尚未粘贴明文 Cookie，且未被实测判为过期，综合对比 email / accountId / profileDir 缓存记录，始终取时间戳最新的一条
      if (!item.creditsDetected && !item.cookieExpired) {
        const profKey = acc.profileDir ? `profile:${acc.profileDir}`.toLowerCase() : "";
        const idKey = acc.id ? `id:${acc.id}`.toLowerCase() : "";
        const emailKey = String(item.email || "").toLowerCase();
        const cands = [
          emailKey && !/@chrome\.local$/i.test(emailKey) ? liveByKey.get(emailKey) : null,
          idKey ? liveByKey.get(idKey) : null,
          profKey ? liveByKey.get(profKey) : null,
          acc.profileDir === "Default" ? cdpDefaultLive : null,
          accounts.length === 1 ? clipboardLive || cdpDefaultLive : null,
        ].filter((c) => c && c.ok);
        cands.sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0));
        const matchedLive = cands[0] || null;
        if (matchedLive && matchedLive.ok) {
          item.status = "connected";
          item.credits = matchedLive.credits;
          item.creditsDetected = true;
          if (matchedLive.tier) item.tier = matchedLive.tier;
          if (matchedLive.email) {
            item.email = matchedLive.email;
            matchedLiveEmails.add(matchedLive.email.toLowerCase());
          }
          if (matchedLive.cookieHdr) {
            item.cookieSnippet = `Cookie: ${matchedLive.cookieHdr}`;
          }
        }
      }

      results.push(item);
    }

    // 4) 若剪贴板中刚复制了有效的 Flow Cookie 或书签同步结果，自动绑定到目标账号或首个待扫描账号
    if (clipboardLive && clipboardLive.ok) {
      const clipEm = String(clipboardLive.email || "").toLowerCase();
      if (!clipEm || !matchedLiveEmails.has(clipEm)) {
        const fallbackItem =
          (targetAccountId && results.find((r) => r.id === targetAccountId)) ||
          results.find((r) => !r.creditsDetected);
        if (fallbackItem) {
          fallbackItem.status = "connected";
          fallbackItem.credits = clipboardLive.credits;
          fallbackItem.creditsDetected = true;
          if (clipboardLive.tier) fallbackItem.tier = clipboardLive.tier;
          if (clipboardLive.email) fallbackItem.email = clipboardLive.email;
          if (clipboardLive.cookieHdr) fallbackItem.cookieSnippet = `Cookie: ${clipboardLive.cookieHdr}`;
        }
      }
    }

    return { ok: true, results };
  }

  }
  for (const key of Object.getOwnPropertyNames(_Mixin.prototype)) {
    if (key !== "constructor") {
      proto[key] = _Mixin.prototype[key];
    }
  }
}

module.exports = { attachBrowserAndFlowSyncMethods };
