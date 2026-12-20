"use strict";

/**
 * RunningHub 网页席位池、每日30积分福利直连与状态巡检模块（从 H3StudioRunnerEngine 无损拆离的独立插件模块）
 */

const fs = require("node:fs");
const { isAllowedBrowserExe } = require("../core/browser_exe_guard.cjs");
const path = require("node:path");
const https = require("node:https");
const { spawn } = require("node:child_process");

function attachRhWebSeatMethods(proto, {
  isHeadlessTest = false,
} = {}) {
  class _Mixin {
  async claimAndSyncRhWelfareByToken(tok, uid, { shouldClaim = true } = {}) {
    const authHeaders = {
      Authorization: `Bearer ${tok}`,
      "Content-Type": "application/json",
      Origin: "https://www.runninghub.ai",
      Referer: "https://www.runninghub.ai/",
    };
    const postJson = async (url, bodyObj) => {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 12000);
      try {
        const resp = await fetch(url, {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify(bodyObj || {}),
          signal: ctrl.signal,
        });
        return await resp.json();
      } finally {
        clearTimeout(timer);
      }
    };

    // 第 1 步：并发查询账户信息 + 新版「福利中心」状态（issue: true 同步激活免费视频/图片权益）
    const [jUser, jSum] = await Promise.all([
      postJson("https://www.runninghub.ai/uc/getUserInfo", { userId: uid }),
      postJson("https://www.runninghub.ai/api/welfare/summary", { issue: true }).catch(() => null),
    ]);

    if (!jUser || jUser.code !== 0 || !jUser.data) {
      return {
        ok: false,
        tokenInvalid: Boolean(
          jUser &&
            (jUser.code === 412 ||
              jUser.code === 401 ||
              jUser.code === 403 ||
              /TOKEN_MISSION|TOKEN_EXPIRED|UNAUTHORIZED/i.test(String(jUser.msg || "")))
        ),
      };
    }

    let finalData = jUser.data;
    const beforePts =
      finalData.pointBalance !== undefined && finalData.pointBalance !== null
        ? Number(finalData.pointBalance)
        : NaN;
    const beforeCoins =
      finalData.totalCoin !== undefined && finalData.totalCoin !== null
        ? Number(finalData.totalCoin)
        : NaN;

    const sumData = jSum && jSum.code === 0 && jSum.data ? jSum.data : null;
    const alreadyGranted = Boolean(sumData && sumData.dailyGift && sumData.dailyGift.granted);
    const loginCoinTriggered = Boolean(finalData.loginCoinTriggered);

    let dailyClaimedNow = false;
    let memberClaimedNow = false;

    // 第 2 步：若开启自动领取/手动点击领取，且今日 30 积分尚未领取，直连福利中心点击领取
    if (shouldClaim) {
      const canClaimDaily = !sumData || (sumData.enabled !== false && !alreadyGranted);
      if (canClaimDaily) {
        try {
          const jClaim = await postJson("https://www.runninghub.ai/api/welfare/daily-gift/claim", {});
          if (jClaim && jClaim.code === 0 && jClaim.data !== false) {
            dailyClaimedNow = true;
          }
        } catch {}
      }

      // 若该账号同时具备可领取的会员专属周期福利积分，一并自动领取
      const mem = sumData && sumData.member;
      if (
        mem &&
        mem.eligible &&
        !mem.claimedToday &&
        Number(mem.claimedCount || 0) < Number(mem.maxClaims || 0)
      ) {
        try {
          const jMem = await postJson("https://www.runninghub.ai/api/welfare/member/claim", {});
          if (jMem && jMem.code === 0 && jMem.data) {
            memberClaimedNow = true;
          }
        } catch {}
      }
    }

    let finalGranted = alreadyGranted || dailyClaimedNow;

    // 第 3 步：若刚触发了每日 30 积分领取、会员福利领取或旧版登录赠币，等待入账后拉取最新余额
    if (dailyClaimedNow || memberClaimedNow || loginCoinTriggered) {
      await new Promise((r) => setTimeout(r, 550));
      const [jUser2, jSum2] = await Promise.all([
        postJson("https://www.runninghub.ai/uc/getUserInfo", { userId: uid }).catch(() => null),
        postJson("https://www.runninghub.ai/api/welfare/summary", { issue: false }).catch(() => null),
      ]);
      if (jUser2 && jUser2.code === 0 && jUser2.data) {
        finalData = jUser2.data;
      }
      if (jSum2 && jSum2.code === 0 && jSum2.data) {
        sumData = jSum2.data;
        if (jSum2.data.dailyGift) {
          finalGranted = Boolean(jSum2.data.dailyGift.granted) || finalGranted;
        }
      }
    }

    const afterPts =
      finalData.pointBalance !== undefined && finalData.pointBalance !== null
        ? Number(finalData.pointBalance)
        : NaN;
    const afterCoins =
      finalData.totalCoin !== undefined && finalData.totalCoin !== null
        ? Number(finalData.totalCoin)
        : NaN;

    let gainedNow = 0;
    if (!isNaN(beforePts) && !isNaN(afterPts) && afterPts > beforePts) {
      gainedNow = Math.round((afterPts - beforePts) * 100) / 100;
    } else if (!isNaN(beforeCoins) && !isNaN(afterCoins) && afterCoins > beforeCoins) {
      gainedNow = Math.round((afterCoins - beforeCoins) * 100) / 100;
    } else if (dailyClaimedNow && !alreadyGranted) {
      gainedNow = 30;
    }

    const newlyTriggered = Boolean(
      (!alreadyGranted && (dailyClaimedNow || finalGranted)) ||
      memberClaimedNow ||
      loginCoinTriggered ||
      gainedNow > 0
    );

    const freeVideoRem =
      sumData && sumData.freeVideo && sumData.freeVideo.remaining !== undefined
        ? Number(sumData.freeVideo.remaining)
        : null;

    return {
      ok: true,
      userData: finalData,
      dailyGranted: finalGranted,
      newlyTriggered,
      gainedNow,
      freeVideoRemaining: Number.isFinite(freeVideoRem) ? freeVideoRem : null,
    };
  }

  async fetchLiveRhSeatUserInfo(userDataDir, profileDir, { autoClaim = false, forceRefresh = false } = {}) {
    const check = this.inspectProfileRhSession(userDataDir, profileDir, forceRefresh);
    if (check.connStatus !== "connected" || !check.candidateTokens.length) {
      return { ...check, liveVerified: false, bonusTriggeredNow: false, dailyGranted: false, gainedNow: 0 };
    }
    const orderedTokens = [...check.candidateTokens].sort((a, b) => Number(b.exp || 0) - Number(a.exp || 0));
    let sawExplicitInvalid = false;
    let sawNetworkError = false;
    for (const tk of orderedTokens) {
      const uid = tk.sub || check.rhId;
      if (!uid) continue;
      try {
        const res = await this.claimAndSyncRhWelfareByToken(tk.tok, uid, { shouldClaim: autoClaim });
        if (res && res.ok && res.userData) {
          const data = res.userData;
          const email = data.email || "";
          const nick = data.nickName || "";
          if (email || nick) {
            check.rhAccountLabel = email && nick ? `${email} (${nick})` : email || nick;
          }
          const pts = data.pointBalance !== undefined && data.pointBalance !== null ? Number(data.pointBalance) : NaN;
          const cns = data.totalCoin !== undefined && data.totalCoin !== null ? Number(data.totalCoin) : NaN;
          if (!isNaN(pts) && (pts > 0 || data.billingVersion === "NEW" || !(cns > 0))) {
            check.rhCoins = Number.isInteger(pts) ? String(pts) : String(Math.round(pts * 100) / 100);
          } else if (!isNaN(cns)) {
            check.rhCoins = String(cns);
          }
          check.token = tk.tok;
          if (data.apiKey) check.seatApiKey = String(data.apiKey).trim();
          return {
            ...check,
            liveVerified: true,
            bonusTriggeredNow: Boolean(res.newlyTriggered),
            dailyGranted: Boolean(res.dailyGranted),
            gainedNow: Number(res.gainedNow || 0),
            freeVideoRemaining: res.freeVideoRemaining !== undefined ? res.freeVideoRemaining : null,
          };
        }
        if (res && res.tokenInvalid) {
          sawExplicitInvalid = true;
        }
      } catch {
        sawNetworkError = true;
      }
    }
    if (sawExplicitInvalid && !sawNetworkError) {
      check.connStatus = "expired";
      check.tokenExpireText = "登录凭证已失效，请重登";
    }
    return { ...check, liveVerified: false, bonusTriggeredNow: false, dailyGranted: false, gainedNow: 0 };
  }

  syncIdentityHubRhSeatsToWebSeats() {
    if (!this.identityHubManager || !this.identityHubManager.state) return 0;
    const hubAccs = Array.isArray(this.identityHubManager.state.accounts) ? this.identityHubManager.state.accounts : [];
    if (hubAccs.length === 0) return 0;
    if (!Array.isArray(this.proMeta.webSeats)) this.proMeta.webSeats = [];
    const seats = this.proMeta.webSeats;
    let changed = 0;

    const validHubSeatKeys = new Set();

    for (const acc of hubAccs) {
      if (!acc || !acc.id || acc.enabled === false) continue;
      const rhMeta = acc.platforms && acc.platforms.rh;
      // P0-3 修复：必须同时启用且已打通（bound === true）才同步至正式 RH 网页席位，绝不把未登录空壳号注入跑片池
      if (!rhMeta || !rhMeta.enabled || !rhMeta.bound) continue;
      const loc =
        typeof this.identityHubManager.resolveAccountProfileLocation === "function"
          ? this.identityHubManager.resolveAccountProfileLocation(acc)
          : null;
      if (!loc || !loc.userDataDir) continue;

      // 若该身份中枢账号本身是从老 webSeats 迁过去的同 Profile，避免重复建席位
      if (acc.legacyProfileDir && seats.some((s) => s && s.profileDir === acc.legacyProfileDir && s.source !== "identity_hub")) {
        continue;
      }

      const seatKey = String(acc.id);
      validHubSeatKeys.add(seatKey);
      const displayLabel = String(acc.label || acc.googleEmail || seatKey).trim();
      const customUd = String(loc.userDataDir);
      const customPd = String(loc.profileDir || "Default");
      const existing = seats.find((s) => s && s.profileDir === seatKey);
      if (existing) {
        let updated = false;
        if (existing.customUserDataDir !== customUd) {
          existing.customUserDataDir = customUd;
          updated = true;
        }
        if (existing.customProfileDir !== customPd) {
          existing.customProfileDir = customPd;
          updated = true;
        }
        if (!existing.isSandbox) {
          existing.isSandbox = true;
          updated = true;
        }
        if (existing.source !== "identity_hub") {
          existing.source = "identity_hub";
          updated = true;
        }
        if (displayLabel && existing.name !== displayLabel) {
          existing.name = displayLabel;
          if (!existing.note || existing.note === seatKey) existing.note = displayLabel;
          updated = true;
        }
        if (updated) changed++;
      } else {
        const initConn = rhMeta.status === "ready" ? "connected" : "unlinked";
        seats.push({
          profileDir: seatKey,
          name: displayLabel,
          note: displayLabel,
          isSandbox: true,
          source: "identity_hub",
          hubAccountId: seatKey,
          customUserDataDir: customUd,
          customProfileDir: customPd,
          avatarStyle: "purple-hub",
          avatarColor: "#a855f7",
          picturePath: "",
          hasRhData: Boolean(rhMeta.bound),
          connStatus: initConn,
          rhAccountLabel: acc.googleEmail || displayLabel,
          tokenExpireText: "",
          lastVerifiedAt: "",
          disabled: false,
          running: 0,
          coins: rhMeta.quota !== null && rhMeta.quota !== undefined ? String(rhMeta.quota) : "",
          noBalance: false,
          _v4Checked: false,
        });
        changed++;
      }
    }
    // 清理 Identity Hub 中已删除、停用或关闭 RH 的僵尸同步席位（避免只增不删与幽灵残留）
    const beforeLen = seats.length;
    if (beforeLen > 0) {
      this.proMeta.webSeats = seats.filter((s) => !(s && s.source === "identity_hub" && !validHubSeatKeys.has(String(s.profileDir || ""))));
      if (this.proMeta.webSeats.length !== beforeLen) {
        changed += beforeLen - this.proMeta.webSeats.length;
      }
    }
    if (changed > 0) {
      this.saveProMeta();
    }
    return changed;
  }

  async verifyWebSeatsConnection({ profileDir, silentStartup = false } = {}) {
    if (this._verifyingWebSeatsPromise && !profileDir) {
      return this._verifyingWebSeatsPromise;
    }
    const runTask = async () => {
      this.syncIdentityHubRhSeatsToWebSeats();
      const userDataDir = this.getChromeUserDataDir();
      const todayKey = this.getTodayDateKey();
      this._lastWelfareDayChecked = todayKey;
      const seats = Array.isArray(this.proMeta.webSeats) ? this.proMeta.webSeats : [];
      const targets = profileDir ? seats.filter((s) => s.profileDir === profileDir) : seats;
      const globalAutoClaim = this.proMeta.autoClaimDailyBonus !== false;
      let connectedCnt = 0;
      let unlinkedCnt = 0;
      let totalLiveCoins = 0;
      let bonusAutoTriggeredCnt = 0;
      let bonusAutoGainedTotal = 0;

      // 并发 8 路向 RunningHub 云端实时查询每个坐席的最新积分(pointBalance) / RH币余额，并在开启自动领福利时顺手领取今日 30 积分
      const batchSize = 8;
      for (let i = 0; i < targets.length; i += batchSize) {
        const batch = targets.slice(i, i + batchSize);
        await Promise.all(
          batch.map(async (s) => {
            const shouldAutoClaim = globalAutoClaim && !s.disabled;
            const check = await this.fetchLiveRhSeatUserInfo(userDataDir, s.profileDir, {
              autoClaim: shouldAutoClaim,
              forceRefresh: Boolean(profileDir) || !silentStartup,
            });
            s.hasRhData = check.hasRhData;
            s.connStatus = check.connStatus;
            s.rhAccountLabel = check.rhAccountLabel;
            s.tokenExpireText = check.tokenExpireText || (check.connStatus === "connected" ? "会话有效" : "");
            if (check.rhCoins !== "") {
              s.coins = check.rhCoins;
              const cVal = parseFloat(s.coins);
              if (!isNaN(cVal)) s.noBalance = cVal <= 0;
            }
            if (check.freeVideoRemaining !== null && check.freeVideoRemaining !== undefined) {
              s.freeVideoRemaining = Number(check.freeVideoRemaining);
              s.freeVideoDate = todayKey;
            }
            if (check.dailyGranted || check.bonusTriggeredNow) {
              s.bonusClaimedDate = todayKey;
            } else if (check.liveVerified && !check.dailyGranted && s.bonusClaimedDate === todayKey) {
              s.bonusClaimedDate = "";
            }
            if (check.bonusTriggeredNow) {
              bonusAutoTriggeredCnt++;
              bonusAutoGainedTotal += Number(check.gainedNow || 0);
            }
            s.lastVerifiedAt = new Date().toLocaleTimeString();
            s._v2Checked = true;
            s._v4Checked = true;

            if (check.connStatus === "connected") {
              connectedCnt++;
              const cNum = parseFloat(s.coins);
              if (!isNaN(cNum) && cNum > 0) totalLiveCoins += cNum;
            } else {
              unlinkedCnt++;
            }
          })
        );
      }

      this.saveProMeta();
      this.emitState();
      const gainNum = Math.round(bonusAutoGainedTotal * 100) / 100;
      const bonusTip =
        bonusAutoTriggeredCnt > 0
          ? ` · 🎁 后台自动进「福利」领到 ${bonusAutoTriggeredCnt} 个号共 +${gainNum > 0 ? gainNum : bonusAutoTriggeredCnt * 30} 积分`
          : "";
      const msg = profileDir
        ? `分身 [${profileDir}] 实时检测完成：${targets[0]?.rhAccountLabel || "未知"} · 余额 ${targets[0]?.coins ?? "--"} 积分/币${bonusTip}`
        : `已完成 ${targets.length} 个坐席云端余额刷新：🟢已连接 ${connectedCnt} 个 · 🪙总剩余 ${Math.round(totalLiveCoins * 100) / 100} 积分/币${bonusTip}`;
      this.log(`🔌 ${msg}`);
      if (!silentStartup || bonusAutoTriggeredCnt > 0) {
        this.emitToast(msg, connectedCnt > 0 ? "success" : "warning");
      }
      return this.getPublicState();
    };

    if (!profileDir) {
      this._verifyingWebSeatsPromise = runTask().finally(() => {
        this._verifyingWebSeatsPromise = null;
      });
      return this._verifyingWebSeatsPromise;
    }
    return runTask();
  }

  getPublicWebSeats() {
    this.syncIdentityHubRhSeatsToWebSeats();
    const todayKey = this.getTodayDateKey();
    const seats = Array.isArray(this.proMeta.webSeats) ? this.proMeta.webSeats : [];
    let dirty = false;
    const userDataDir = this.getChromeUserDataDir();
    for (const s of seats) {
      if (!s._v4Checked) {
        const check = this.inspectProfileRhSession(userDataDir, s.profileDir);
        s.hasRhData = check.hasRhData;
        s.connStatus = check.connStatus;
        s.rhAccountLabel = check.rhAccountLabel;
        s.tokenExpireText = check.tokenExpireText;
        if (check.rhCoins !== "") s.coins = check.rhCoins;
        s.lastVerifiedAt = new Date().toLocaleTimeString();
        s._v3Checked = true;
        s._v4Checked = true;
        dirty = true;
      }
    }
    if (dirty) {
      this.saveProMeta();
      if (!this._initialLiveSyncTriggered && !isHeadlessTest) {
        this._initialLiveSyncTriggered = true;
        setTimeout(() => {
          this.verifyWebSeatsConnection({ silentStartup: true }).catch(() => {});
        }, 600);
      }
    }
    return seats.map((s, idx) => {
      const todaySpent = s.spentDate === todayKey ? Number(s.todaySpent || 0) : 0;
      const bonusClaimedToday = s.bonusClaimedDate === todayKey;
      const bonusEligible = s.connStatus === "connected" && !s.disabled && !bonusClaimedToday;
      return {
        no: idx + 1,
        profileDir: s.profileDir,
        name: s.name || s.profileDir,
        note: s.note || s.name || s.profileDir,
        isSandbox: Boolean(s.isSandbox || /^rh_sandbox_\d+$/i.test(String(s.profileDir || ""))),
        avatarStyle: s.avatarStyle || "blue-user",
        avatarColor: s.avatarColor || "#8ab4f8",
        picturePath: s.picturePath || "",
        hasRhData: Boolean(s.hasRhData),
        connStatus: s.connStatus || "unlinked",
        rhAccountLabel: s.rhAccountLabel || "未检测到 RH 登录记录",
        tokenExpireText: s.tokenExpireText || "",
        lastVerifiedAt: s.lastVerifiedAt || "",
        disabled: Boolean(s.disabled),
        running: Number(s.running || 0),
        coins: s.coins !== undefined && s.coins !== null && s.coins !== "网页就绪" ? String(s.coins) : "",
        todaySpent,
        bonusClaimedToday,
        bonusEligible,
      };
    });
  }

  saveWebSeatsSelection({ selectedProfiles, protectedProfiles, dispatchStrategy, autoClaimDailyBonus }) {
    if (dispatchStrategy !== undefined) {
      this.proMeta.dispatchStrategy = String(dispatchStrategy);
    }
    if (autoClaimDailyBonus !== undefined) {
      const prevAuto = this.proMeta.autoClaimDailyBonus;
      this.proMeta.autoClaimDailyBonus = Boolean(autoClaimDailyBonus);
      if (this.proMeta.autoClaimDailyBonus && prevAuto === false && !isHeadlessTest) {
        setTimeout(() => {
          if (Array.isArray(this.proMeta.webSeats) && this.proMeta.webSeats.length > 0) {
            this.verifyWebSeatsConnection({ silentStartup: false }).catch(() => {});
          }
        }, 150);
      }
    }
    if (Array.isArray(protectedProfiles)) {
      this.proMeta.protectedProfiles = [...new Set(protectedProfiles.map(String))];
    }
    if (Array.isArray(selectedProfiles)) {
      const scanRes = this.scanChromeProfiles();
      const byDir = new Map(scanRes.profiles.map((p) => [p.profileDir, p]));
      const existingSeats = Array.isArray(this.proMeta.webSeats) ? this.proMeta.webSeats : [];
      const existingByDir = new Map(existingSeats.map((s) => [s.profileDir, s]));
      const protectedSet = new Set(this.proMeta.protectedProfiles || []);
      const nextSeats = [];
      const addedDirs = new Set();
      for (const dir of selectedProfiles) {
        if (protectedSet.has(dir)) continue;
        const prev = existingByDir.get(dir);
        const info = byDir.get(dir);
        if (prev) {
          if (info) {
            prev.name = info.name;
            prev.avatarStyle = info.avatarStyle;
            prev.avatarColor = info.avatarColor;
            prev.picturePath = info.picturePath;
            prev.hasRhData = info.hasRhData;
            prev.connStatus = info.connStatus;
            prev.rhAccountLabel = info.rhAccountLabel;
            prev.tokenExpireText = info.tokenExpireText;
            // P1-10 修复：仅当老席位没有有效实时余额时才用本地 LevelDB 缓存回填，不覆盖云端实时余额与冷却状态
            const hasLiveCoins = prev.coins !== undefined && prev.coins !== null && String(prev.coins).trim() !== "" && !isNaN(parseFloat(prev.coins));
            if (!hasLiveCoins && info.rhCoins) {
              prev.coins = info.rhCoins;
              const cNum = parseFloat(info.rhCoins);
              if (!isNaN(cNum)) prev.noBalance = cNum <= 0;
            }
          }
          nextSeats.push(prev);
          addedDirs.add(dir);
        } else if (info) {
          nextSeats.push({
            profileDir: info.profileDir,
            name: info.name,
            note: info.name,
            avatarStyle: info.avatarStyle,
            avatarColor: info.avatarColor,
            picturePath: info.picturePath,
            hasRhData: info.hasRhData,
            connStatus: info.connStatus,
            rhAccountLabel: info.rhAccountLabel,
            tokenExpireText: info.tokenExpireText,
            disabled: false,
            coins: info.rhCoins || "网页就绪",
            todaySpent: 0,
            spentDate: this.getTodayDateKey(),
            bonusClaimedDate: "",
          });
          addedDirs.add(dir);
        }
      }
      // 保留所有工作台内置独立沙盒账号，避免扫描导入 Chrome 分身时误删内置独立号
      for (const prev of existingSeats) {
        if (!prev || !prev.profileDir || addedDirs.has(prev.profileDir)) continue;
        if (prev.isSandbox || /^rh_sandbox_\d+$/i.test(String(prev.profileDir))) {
          nextSeats.push(prev);
          addedDirs.add(prev.profileDir);
        }
      }
      // 按自然数字排序（例如 用户1, 用户2, ..., 用户10, 用户35）方便日常查看
      nextSeats.sort((a, b) =>
        String(a.name || "").localeCompare(String(b.name || ""), "zh-CN", { numeric: true })
      );
      this.proMeta.webSeats = nextSeats;
    }
    this.refreshQueuePredictedChannels();
    this.saveProMeta();
    if (dispatchStrategy !== undefined) {
      this.syncToUserConfigJson();
    }
    this.emitState();
    return this.getPublicState();
  }

  createRhWebSandboxSeat({ label } = {}) {
    if (!Array.isArray(this.proMeta.webSeats)) {
      this.proMeta.webSeats = [];
    }
    const seats = this.proMeta.webSeats;
    const usedDirs = new Set(seats.map((s) => String((s && s.profileDir) || "").toLowerCase()));
    let idx = 1;
    while (usedDirs.has(`rh_sandbox_${idx}`)) idx += 1;
    const profileDir = `rh_sandbox_${idx}`;
    const displayName = String(label || `RH 独立号 #${idx}`).trim() || `RH 独立号 #${idx}`;
    const isolatedUd = this.getRhWebIsolatedUserDataDir(profileDir, { ensureDir: true });

    const newSeat = {
      profileDir,
      name: displayName,
      note: displayName,
      isSandbox: true,
      userDataDir: isolatedUd,
      avatarStyle: "green-user",
      avatarColor: "#38bdf8",
      picturePath: "",
      hasRhData: false,
      connStatus: "unlinked",
      rhAccountLabel: "等待在独立窗口登录 RH 账号",
      tokenExpireText: "请在弹出的独立窗口完成登录",
      disabled: false,
      coins: "网页就绪",
      todaySpent: 0,
      spentDate: this.getTodayDateKey(),
      bonusClaimedDate: "",
      _v3Checked: true,
      _v4Checked: true,
    };
    seats.push(newSeat);
    seats.sort((a, b) =>
      String(a.name || "").localeCompare(String(b.name || ""), "zh-CN", { numeric: true })
    );
    this.refreshQueuePredictedChannels();
    this.saveProMeta();
    this.emitState();

    if (!isHeadlessTest) {
      try {
        this.openChromeProfileWindow({
          profileDir,
          url: "https://www.runninghub.ai/zh-tw",
        });
      } catch (e) {
        this.log(`⚠️ 弹出 RH 内置独立登录窗失败 [${profileDir}]: ${e && e.message}`);
      }
    }
    return { ok: true, seat: newSeat, state: this.getPublicState() };
  }

  updateWebSeatMeta({ profileDir, note, disabled, remove, markProtected }) {
    if (!profileDir) return this.getPublicState();
    const seats = Array.isArray(this.proMeta.webSeats) ? this.proMeta.webSeats : [];
    if (markProtected) {
      const pSet = new Set(this.proMeta.protectedProfiles || []);
      pSet.add(profileDir);
      this.proMeta.protectedProfiles = [...pSet];
      this.proMeta.webSeats = seats.filter((s) => s.profileDir !== profileDir);
      this.saveProMeta();
      this.emitToast(`已将分身 ${profileDir} 移入保护名单（永久不导入）`, "info");
      this.emitState();
      return this.getPublicState();
    }
    if (remove) {
      const removedSeat = seats.find((s) => s && s.profileDir === profileDir);
      if (
        removedSeat &&
        removedSeat.source === "identity_hub" &&
        removedSeat.hubAccountId &&
        this.identityHubManager &&
        typeof this.identityHubManager.togglePlatform === "function"
      ) {
        // 联动关闭全能号侧 RH 开关，防止下一次 getPublicState() 立即重新插回秒复活
        this.identityHubManager.togglePlatform(removedSeat.hubAccountId, "rh", { enabled: false });
      }
      this.proMeta.webSeats = seats.filter((s) => s.profileDir !== profileDir);
      this.saveProMeta();
      this.emitToast(`已从云端坐席池移除 ${profileDir}`, "info");
      this.emitState();
      return this.getPublicState();
    }
    const target = seats.find((s) => s.profileDir === profileDir);
    if (target) {
      if (note !== undefined && note !== null) target.note = String(note).trim() || target.name;
      if (disabled !== undefined && disabled !== null) target.disabled = Boolean(disabled);
      this.saveProMeta();
      this.emitState();
    }
    return this.getPublicState();
  }

  openChromeProfileWindow({ profileDir, url, accountId, email, browserType, browserExe, userDataDir }) {
    if (!profileDir) throw new Error("未指定浏览器分身目录");
    const bt = String(browserType || "chrome").toLowerCase();
    const spec = this.detectInstalledBrowserSpec(bt);
    const exePath = (browserExe && isAllowedBrowserExe(browserExe) && fs.existsSync(browserExe) ? browserExe : spec.exe) || this.getChromeExePath();
    const targetUrl = String(url || "https://flow.google.com/").trim();

    const launchTarget = bt === "chrome" ? this.resolveChromeProfileLaunchTarget(profileDir) : { userDataDir: userDataDir || spec.userDataDir, profileDirName: profileDir, isCustomUserDataDir: true };
    const chromeArgs = [];
    if (launchTarget.isSandbox) {
      const sandboxManager = require("../core/sandbox_manager.cjs");
      const cdpPort =
        Number.isFinite(Number(launchTarget.cdpPort)) && Number(launchTarget.cdpPort) > 0
          ? Number(launchTarget.cdpPort)
          : sandboxManager.allocateAccountPort("rh_web", profileDir, bt);
      chromeArgs.push(`--remote-debugging-port=${cdpPort}`, "--remote-debugging-address=127.0.0.1");
    }
    if (launchTarget.isCustomUserDataDir && launchTarget.userDataDir) {
      chromeArgs.push(`--user-data-dir=${launchTarget.userDataDir}`);
    }
    chromeArgs.push(
      `--profile-directory=${launchTarget.profileDirName}`,
      "--disable-blink-features=AutomationControlled",
      "--mute-audio",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding"
    );
    if (launchTarget.isSandbox) {
      chromeArgs.push("--window-position=120,80", "--window-size=1280,860", "--no-first-run", "--no-default-browser-check");
    }
    chromeArgs.push(targetUrl);
    const child = spawn(exePath, chromeArgs, {
      detached: true,
      stdio: "ignore",
    });
    child.on("error", (e) => { try { console.error(`${spec.browserName} 启动失败:`, e && e.message); } catch {} });
    child.unref();

    const isRhTarget = Boolean(launchTarget.isSandbox) || /runninghub\.(ai|cn)/i.test(targetUrl);
    if (isRhTarget && !isHeadlessTest) {
      this.watchRhWebSeatLogin(profileDir, child);
    }

    this.log(`🌐 已唤醒 ${spec.browserName} ${launchTarget.isSandbox ? "内置独立沙盒" : "分身"} [${profileDir}] -> ${targetUrl}`);
    this.emitToast(
      launchTarget.isSandbox
        ? `🛡️ 已打开内置独立浏览器 [${profileDir}]：登录 RunningHub 后工作台将自动识别并同步余额，无需手动刷新`
        : `已打开 ${spec.browserName} 分身：${profileDir}`,
      "info"
    );
    return { ok: true };
  }

  watchRhWebSeatLogin(profileDir, childProc = null, { intervalMs = 2500, maxDurationMs = 5 * 60 * 1000 } = {}) {
    if (!profileDir) return;
    if (!this._rhLoginWatchers) this._rhLoginWatchers = new Map();
    const prev = this._rhLoginWatchers.get(profileDir);
    if (prev && typeof prev.stop === "function") {
      prev.stop();
    }

    const startedAt = Date.now();
    let stopped = false;
    let checking = false;
    let timer = null;

    const stop = () => {
      if (stopped) return;
      stopped = true;
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
      if (this._rhLoginWatchers && this._rhLoginWatchers.get(profileDir)?.stop === stop) {
        this._rhLoginWatchers.delete(profileDir);
      }
    };

    const probeOnce = async (isFinal = false) => {
      if (stopped || checking) return;
      if (!isFinal && Date.now() - startedAt > maxDurationMs) {
        stop();
        return;
      }
      const seats = Array.isArray(this.proMeta && this.proMeta.webSeats) ? this.proMeta.webSeats : [];
      const seat = seats.find((s) => s && s.profileDir === profileDir);
      if (!seat) {
        stop();
        return;
      }
      checking = true;
      try {
        const userDataDir = this.getChromeUserDataDir();
        const check = this.inspectProfileRhSession(userDataDir, profileDir, true);
        if (check && check.connStatus === "connected" && (check.token || (check.candidateTokens && check.candidateTokens.length > 0))) {
          stop();
          await this.verifyWebSeatsConnection({ profileDir, silentStartup: false });
          return;
        }
        if (isFinal) {
          stop();
        }
      } catch {
        if (isFinal) stop();
      } finally {
        checking = false;
      }
    };

    timer = setInterval(() => {
      probeOnce(false).catch(() => {});
    }, Math.max(800, Number(intervalMs) || 2500));
    if (typeof timer.unref === "function") timer.unref();

    if (childProc && typeof childProc.once === "function") {
      childProc.once("exit", () => {
        if (stopped) return;
        const t = setTimeout(() => {
          probeOnce(true).catch(() => {});
        }, 700);
        if (typeof t.unref === "function") t.unref();
      });
    }

    this._rhLoginWatchers.set(profileDir, { stop, startedAt });
  }

  async claimWebSeatDailyBonus({ profileDir } = {}) {
    if (this._claimingWelfareInFlight) {
      this.emitToast("⏳ 正在执行一键领福利，请等待当前批次完成", "info");
      return this.getPublicState();
    }
    this._claimingWelfareInFlight = true;
    try {
    this.syncIdentityHubRhSeatsToWebSeats();
    const userDataDir = this.getChromeUserDataDir();
    const todayKey = this.getTodayDateKey();
    this._lastWelfareDayChecked = todayKey;
    const seats = Array.isArray(this.proMeta.webSeats) ? this.proMeta.webSeats : [];
    const targets = profileDir
      ? seats.filter((s) => s.profileDir === profileDir)
      : seats.filter((s) => !s.disabled);

    if (targets.length === 0) {
      this.emitToast("当前没有可执行的云端坐席，请先扫描导入分身", "warning");
      return this.getPublicState();
    }

    this.log(`🎁 开始执行「一键领福利」：正在后台直连 RH 福利中心自动领取 ${targets.length} 个账号今日 30 积分...`);
    let loginSuccessCnt = 0;
    let newlyTriggeredCnt = 0;
    let alreadyClaimedCnt = 0;
    let gainedCoinsTotal = 0;
    let totalLiveCoins = 0;

    const batchSize = 8;
    for (let i = 0; i < targets.length; i += batchSize) {
      const batch = targets.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async (s) => {
          const prevCoinNum = parseFloat(s.coins);
          // P1-10 修复：批量领福利也强制刷新会话缓存（forceRefresh=true），避免 60s 旧缓存跳过刚登录的新号
          const check = this.inspectProfileRhSession(userDataDir, s.profileDir, true);
          if (check.connStatus !== "connected" || !check.candidateTokens.length) {
            s.connStatus = check.connStatus;
            s.rhAccountLabel = check.rhAccountLabel;
            s.tokenExpireText = check.tokenExpireText;
            return;
          }

          const orderedTokens = [...check.candidateTokens].sort((a, b) => Number(b.exp || 0) - Number(a.exp || 0));
          let sawExplicitInvalid = false;
          let sawNetworkError = false;
          let handled = false;

          for (const tk of orderedTokens) {
            const uid = tk.sub || check.rhId;
            if (!uid) continue;
            try {
              const res = await this.claimAndSyncRhWelfareByToken(tk.tok, uid, { shouldClaim: true });
              if (!res || !res.ok || !res.userData) {
                if (res && res.tokenInvalid) sawExplicitInvalid = true;
                continue;
              }

              const finalData = res.userData;
              loginSuccessCnt++;
              handled = true;
              s.connStatus = "connected";
              s.tokenExpireText = check.tokenExpireText || "会话有效";
              const email = finalData.email || "";
              const nick = finalData.nickName || "";
              if (email || nick) {
                s.rhAccountLabel = email && nick ? `${email} (${nick})` : email || nick;
              }
              const pts = finalData.pointBalance !== undefined && finalData.pointBalance !== null ? Number(finalData.pointBalance) : NaN;
              const cns = finalData.totalCoin !== undefined && finalData.totalCoin !== null ? Number(finalData.totalCoin) : NaN;
              if (!isNaN(pts) && (pts > 0 || finalData.billingVersion === "NEW" || !(cns > 0))) {
                s.coins = Number.isInteger(pts) ? String(pts) : String(Math.round(pts * 100) / 100);
              } else if (!isNaN(cns)) {
                s.coins = String(cns);
              }
              const newCoinNum = parseFloat(s.coins);
              if (!isNaN(newCoinNum)) {
                s.noBalance = newCoinNum <= 0;
              }
              if (res.freeVideoRemaining !== null && res.freeVideoRemaining !== undefined && Number.isFinite(Number(res.freeVideoRemaining))) {
                s.freeVideoRemaining = Number(res.freeVideoRemaining);
                s.freeVideoDate = todayKey;
              }
              if (!isNaN(newCoinNum) && newCoinNum > 0) {
                totalLiveCoins += newCoinNum;
              }

              const deltaFromPrev =
                !isNaN(prevCoinNum) && !isNaN(newCoinNum) && newCoinNum > prevCoinNum
                  ? Math.round((newCoinNum - prevCoinNum) * 100) / 100
                  : 0;
              const effectiveGain = Number(res.gainedNow || 0) > 0 ? Number(res.gainedNow) : deltaFromPrev;

              if (res.newlyTriggered || effectiveGain > 0) {
                newlyTriggeredCnt++;
                gainedCoinsTotal += effectiveGain > 0 ? effectiveGain : 30;
                s.bonusClaimedDate = todayKey;
              } else if (res.dailyGranted) {
                alreadyClaimedCnt++;
                s.bonusClaimedDate = todayKey;
              }

              s.lastVerifiedAt = new Date().toLocaleTimeString();
              s._v3Checked = true;
              s._v4Checked = true;
              break;
            } catch {
              sawNetworkError = true;
            }
          }

          if (!handled && sawExplicitInvalid && !sawNetworkError) {
            s.connStatus = "expired";
            s.tokenExpireText = "登录凭证已失效，请重登";
          }
        })
      );
    }

    this.saveProMeta();
    this.emitState();
    const gainText =
      newlyTriggeredCnt > 0
        ? ` · 🎉 本次新领到账 +${Math.round(gainedCoinsTotal * 100) / 100} 积分 (${newlyTriggeredCnt}个号)`
        : alreadyClaimedCnt > 0
        ? ` · 今日 30 积分福利均已领取 (${alreadyClaimedCnt}个号)`
        : " · 今日可领福利均已到账";
    const summaryMsg = `🎁 一键领福利执行完毕：已连接官网 ${loginSuccessCnt}/${targets.length} 个账号${gainText} · 当前正数总余额 ${Math.round(totalLiveCoins * 100) / 100} 积分/币`;
    this.log(summaryMsg);
    this.emitToast(summaryMsg, loginSuccessCnt > 0 ? "success" : "warning");
    return this.getPublicState();
    } finally {
      this._claimingWelfareInFlight = false;
    }
  }

  }
  for (const key of Object.getOwnPropertyNames(_Mixin.prototype)) {
    if (key !== "constructor") {
      proto[key] = _Mixin.prototype[key];
    }
  }
}

module.exports = { attachRhWebSeatMethods };
