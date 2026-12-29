(function (root) {
  'use strict';

  const Data = root.ChronoData;

  function getBuildConfig() {
    const raw = root.CHRONO_BUILD;
    if (raw && typeof raw === 'object') return raw;
    return {
      version: '1.0.0',
      edition: 'dev',
      allowDebug: true,
      demoMaxStage: 5,
      storeLinks: {},
    };
  }

  function isDemoEdition() {
    return getBuildConfig().edition === 'demo';
  }

  function isDebugAllowed() {
    const cfg = getBuildConfig();
    if (cfg.edition === 'full' || cfg.edition === 'demo') return false;
    return cfg.allowDebug !== false;
  }

  function fnv1aHex(str) {
    let h = 0x811c9dc5;
    const salted = `CHRONO_STREAK_V1::${str}`;
    for (let i = 0; i < salted.length; i++) {
      h ^= salted.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  }

  function encodeBase64UrlUtf8(str) {
    let b64;
    if (typeof Buffer !== 'undefined') {
      b64 = Buffer.from(str, 'utf8').toString('base64');
    } else {
      const bytes = new TextEncoder().encode(str);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      b64 = btoa(bin);
    }
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function decodeBase64UrlUtf8(b64url) {
    const b64 = String(b64url).replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(b64 + pad, 'base64').toString('utf8');
    }
    const bin = atob(b64 + pad);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function exportSaveCode(meta) {
    const clean = normalizeMeta(JSON.parse(JSON.stringify(meta || createDefaultMeta())));
    const json = JSON.stringify(clean);
    const payload = encodeBase64UrlUtf8(json);
    const sig = fnv1aHex(payload);
    return `CS1-${payload}-${sig}`;
  }

  function importSaveCode(codeString) {
    const trimmed = String(codeString || '').trim();
    if (!trimmed) {
      return { ok: false, reason: 'empty', message: '引き継ぎコードを入力してください' };
    }
    const m = trimmed.match(/^CS1-([A-Za-z0-9_-]+)-([0-9a-fA-F]{8})$/);
    if (!m) {
      return { ok: false, reason: 'bad_format', message: '引き継ぎコードの形式が正しくありません（CS1-... を確認してください）' };
    }
    const [, payload, sig] = m;
    if (fnv1aHex(payload) !== sig.toLowerCase()) {
      return { ok: false, reason: 'bad_checksum', message: '引き継ぎコードが破損しています（コピー漏れがないか確認してください）' };
    }
    try {
      const json = decodeBase64UrlUtf8(payload);
      const parsed = JSON.parse(json);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, reason: 'invalid_payload', message: 'セーブデータの形式が不正です' };
      }
      const normalized = normalizeMeta(parsed);
      return { ok: true, meta: normalized };
    } catch (_) {
      return { ok: false, reason: 'parse_error', message: '引き継ぎコードの復元に失敗しました' };
    }
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function round2(n) {
    return Math.round(n * 100) / 100;
  }

  function round3(n) {
    return Math.round(n * 1000) / 1000;
  }

  function randInt(min, max, rng = Math.random) {
    return Math.floor(rng() * (max - min + 1)) + min;
  }

  function formatTime(sec) {
    const clamped = Math.max(0, sec);
    const centis = Math.round(clamped * 100);
    const whole = Math.floor(centis / 100);
    const frac = centis % 100;
    return `${String(whole).padStart(2, '0')}.${String(frac).padStart(2, '0')}`;
  }

  function formatDelta(delta) {
    const r = round2(delta);
    if (Math.abs(r) < 0.005) return '±0.00秒';
    const sign = r > 0 ? '+' : '-';
    return `${sign}${Math.abs(r).toFixed(2)}秒`;
  }

  // ==================== 5-COLOR BUILD ARCHETYPE & RESONANCE SYNERGY ====================
  function getArchetypeCounts(partIdsOrMap) {
    const counts = { early: 0, mid: 0, late: 0, precision: 0, risk: 0 };
    if (!partIdsOrMap) return counts;
    if (Array.isArray(partIdsOrMap)) {
      const seen = new Set();
      for (const pid of partIdsOrMap) {
        if (!pid || seen.has(pid)) continue;
        const p = Data.PART_MAP[pid];
        if (p && p.archetype && counts[p.archetype] !== undefined) {
          seen.add(pid);
          counts[p.archetype] += 1;
        }
      }
    } else {
      for (const [pid, lv] of Object.entries(partIdsOrMap)) {
        if (!lv || lv <= 0) continue;
        const p = Data.PART_MAP[pid];
        if (p && p.archetype && counts[p.archetype] !== undefined) {
          counts[p.archetype] += 1;
        }
      }
    }
    return counts;
  }

  function getActiveArchetypes(run) {
    if (isNakedActive(run)) {
      return { counts: { early: 0, mid: 0, late: 0, precision: 0, risk: 0 }, active: [], has: () => false };
    }
    const counts = getArchetypeCounts(run && run.parts);
    const active = [];
    for (const arch of Data.ARCHETYPE_LIST) {
      const c = counts[arch.id] || 0;
      if (c >= arch.resonanceThreshold) {
        active.push({ ...arch, count: c });
      }
    }
    return { counts, active, has: (id) => (counts[id] || 0) >= (Data.ARCHETYPES[id]?.resonanceThreshold || 2) };
  }

  function getDeckArchetypeSummary(meta) {
    const ids = meta && Array.isArray(meta.deckSlots)
      ? meta.deckSlots.map((s) => s && s.partId).filter(Boolean)
      : [];
    const counts = getArchetypeCounts(ids);
    const active = Data.ARCHETYPE_LIST
      .filter((a) => (counts[a.id] || 0) >= a.resonanceThreshold)
      .map((a) => ({ ...a, count: counts[a.id] }));
    return { counts, active };
  }

  // ==================== PERSISTENT META, SLEEVES, CARD BOX & EQUIPMENT BOX ====================
  function getDefaultUnlockedPartIds() {
    return Data.PARTS.filter((p) => p.defaultUnlocked).map((p) => p.id);
  }

  function createDefaultAnalytics() {
    return {
      totalAttempts: 0,
      totalClears: 0,
      totalMisses: 0,
      earlyMisses: 0,
      lateMisses: 0,
      timeoutMisses: 0,
      sumSignedDelta: 0,
      sumAbsDelta: 0,
      timedAttempts: 0,
      byPhase: {
        early: { attempts: 0, misses: 0 },
        mid: { attempts: 0, misses: 0 },
        late: { attempts: 0, misses: 0 },
        trial: { attempts: 0, misses: 0 },
      },
      byDuration: {
        short: { attempts: 0, misses: 0, sumDelta: 0 },
        medium: { attempts: 0, misses: 0, sumDelta: 0 },
        long: { attempts: 0, misses: 0, sumDelta: 0 },
      },
      recentAttempts: [],
    };
  }

  function normalizeAnalytics(raw) {
    const base = createDefaultAnalytics();
    if (!raw || typeof raw !== 'object') return base;
    const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
    const int0 = (v) => Math.max(0, Math.floor(num(v)));

    base.totalAttempts = int0(raw.totalAttempts);
    base.totalClears = int0(raw.totalClears);
    base.totalMisses = int0(raw.totalMisses);
    base.earlyMisses = int0(raw.earlyMisses);
    base.lateMisses = int0(raw.lateMisses);
    base.timeoutMisses = int0(raw.timeoutMisses);
    base.sumSignedDelta = num(raw.sumSignedDelta);
    base.sumAbsDelta = Math.max(0, num(raw.sumAbsDelta));
    base.timedAttempts = int0(raw.timedAttempts);

    if (raw.byPhase && typeof raw.byPhase === 'object') {
      for (const k of ['early', 'mid', 'late', 'trial']) {
        if (raw.byPhase[k]) {
          base.byPhase[k] = {
            attempts: int0(raw.byPhase[k].attempts),
            misses: int0(raw.byPhase[k].misses),
          };
        }
      }
    }

    if (raw.byDuration && typeof raw.byDuration === 'object') {
      for (const k of ['short', 'medium', 'long']) {
        if (raw.byDuration[k]) {
          base.byDuration[k] = {
            attempts: int0(raw.byDuration[k].attempts),
            misses: int0(raw.byDuration[k].misses),
            sumDelta: num(raw.byDuration[k].sumDelta),
          };
        }
      }
    }

    if (Array.isArray(raw.recentAttempts)) {
      base.recentAttempts = raw.recentAttempts
        .slice(-24)
        .filter((it) => it && typeof it === 'object')
        .map((it) => ({
          delta: round2(num(it.delta)),
          rawDelta: round2(num(it.rawDelta)),
          success: Boolean(it.success),
          timedOut: Boolean(it.timedOut),
          round: Math.max(1, int0(it.round) || 1),
          target: round2(Math.max(0.5, num(it.target) || 3)),
          isTrial: Boolean(it.isTrial),
        }));
    }

    if (Array.isArray(raw.recycleSleeves)) {
      const seen = new Set();
      const validModes = new Set(['all', 'cloned_only', 'original_only']);
      const maxSleeves = (Data.CLONE_COMPANY_CONFIG && Data.CLONE_COMPANY_CONFIG.maxRecycleSleeves) || 3;
      base.recycleSleeves = [];
      for (const entry of raw.recycleSleeves) {
        if (base.recycleSleeves.length >= maxSleeves) break;
        const pid = typeof entry === 'string' ? entry : entry && entry.partId;
        if (!pid || !Data.PART_MAP[pid] || seen.has(pid)) continue;
        seen.add(pid);
        const mode = entry && validModes.has(entry.mode) ? entry.mode : 'all';
        const rawPct = entry && typeof entry === 'object' && entry.percent !== undefined ? Number(entry.percent) : 100;
        const percent = clamp(Math.floor(Number.isFinite(rawPct) ? rawPct : 100), 1, 100);
        const ratioAcc = entry && typeof entry === 'object' ? clamp(Math.floor(Number(entry.ratioAcc) || 0), 0, 99) : 0;
        const queuedCount = entry && typeof entry === 'object' ? Math.max(0, Math.floor(Number(entry.queuedCount) || 0)) : 0;
        const lastAvail =
          entry && typeof entry === 'object' && entry.lastAvail !== undefined && entry.lastAvail !== null
            ? Math.max(0, Math.floor(Number(entry.lastAvail) || 0))
            : null;
        base.recycleSleeves.push({ partId: pid, mode, percent, ratioAcc, queuedCount, lastAvail });
      }
    }
    return base;
  }

  function recordAttemptAnalytics(meta, { res, roundConfig }) {
    if (!meta || !res || !roundConfig) return;
    if (!meta.analytics) meta.analytics = createDefaultAnalytics();
    const an = meta.analytics;

    const rawDelta = round2((res.rawElapsed || 0) - (roundConfig.target || 0));
    const isMiss = !res.success;
    const isTimeout = Boolean(res.timedOut);

    an.totalAttempts += 1;
    if (res.success) {
      an.totalClears += 1;
    } else {
      an.totalMisses += 1;
      if (isTimeout) an.timeoutMisses += 1;
      else if (res.delta < 0) an.earlyMisses += 1;
      else an.lateMisses += 1;
    }

    if (!isTimeout) {
      an.timedAttempts += 1;
      an.sumSignedDelta = round3(an.sumSignedDelta + rawDelta);
      an.sumAbsDelta = round3(an.sumAbsDelta + Math.abs(rawDelta));
    }

    const r = roundConfig.round || 1;
    const phaseKey = r <= 3 ? 'early' : r <= 7 ? 'mid' : 'late';
    an.byPhase[phaseKey].attempts += 1;
    if (isMiss) an.byPhase[phaseKey].misses += 1;
    if (roundConfig.isTrial) {
      an.byPhase.trial.attempts += 1;
      if (isMiss) an.byPhase.trial.misses += 1;
    }

    const t = roundConfig.target || 3;
    const durKey = t <= 2.5 ? 'short' : t <= 3.8 ? 'medium' : 'long';
    an.byDuration[durKey].attempts += 1;
    if (isMiss) an.byDuration[durKey].misses += 1;
    if (!isTimeout) an.byDuration[durKey].sumDelta = round3(an.byDuration[durKey].sumDelta + rawDelta);

    if (!isTimeout && Math.abs((res.absDelta || 0) - 0.01) < 0.005) {
      if (!meta.funStats) meta.funStats = createDefaultFunStats();
      meta.funStats.nearJust001 = (meta.funStats.nearJust001 || 0) + 1;
    }

    // Secret stopwatch exact-time achievements (8.98s -> 爆破技師, 10.00s -> カード複製会社設立; MISS is allowed!)
    if (!isTimeout) {
      const csRaw = Math.round((res.rawElapsed || 0) * 100);
      const csEff = Math.round((res.effectiveTime || 0) * 100);
      if (csRaw === 898 || csEff === 898) {
        if (!meta.funStats) meta.funStats = createDefaultFunStats();
        meta.funStats.stoppedAt898 = (meta.funStats.stoppedAt898 || 0) + 1;
      }
      if (csRaw === 1000 || csEff === 1000) {
        if (!meta.funStats) meta.funStats = createDefaultFunStats();
        meta.funStats.stoppedAt1000 = (meta.funStats.stoppedAt1000 || 0) + 1;
      }
    }

    an.recentAttempts.push({
      delta: round2(res.delta || 0),
      rawDelta,
      success: Boolean(res.success),
      timedOut: isTimeout,
      round: r,
      target: round2(t),
      isTrial: Boolean(roundConfig.isTrial),
    });
    if (an.recentAttempts.length > 24) {
      an.recentAttempts.splice(0, an.recentAttempts.length - 24);
    }
  }

  function summarizeAnalytics(meta) {
    const an = normalizeAnalytics(meta && meta.analytics);
    const clearRatePct = an.totalAttempts > 0 ? Math.round((an.totalClears / an.totalAttempts) * 100) : 0;
    const avgSignedDelta = an.timedAttempts > 0 ? round3(an.sumSignedDelta / an.timedAttempts) : 0;
    const avgAbsDelta = an.timedAttempts > 0 ? round3(an.sumAbsDelta / an.timedAttempts) : 0;

    const earlyMissPct = an.totalMisses > 0 ? Math.round((an.earlyMisses / an.totalMisses) * 100) : 0;
    const lateMissPct = an.totalMisses > 0 ? Math.round((an.lateMisses / an.totalMisses) * 100) : 0;
    const timeoutMissPct = an.totalMisses > 0 ? Math.max(0, 100 - earlyMissPct - lateMissPct) : 0;

    let biasLabel = 'データなし';
    let biasColor = '#94a3b8';
    if (an.timedAttempts > 0) {
      if (avgSignedDelta <= -0.04) {
        biasLabel = '⏪ 早押し傾向';
        biasColor = '#38bdf8';
      } else if (avgSignedDelta >= 0.04) {
        biasLabel = '⏩ 遅押し傾向';
        biasColor = '#fb7185';
      } else {
        biasLabel = '🎯 中央バランス';
        biasColor = '#00e68a';
      }
    }

    const phaseMeta = [
      { id: 'early', label: '🟢 序盤(S1〜3)' },
      { id: 'mid', label: '🔵 中盤(S4〜7)' },
      { id: 'late', label: '🟣 終盤(S8〜10)' },
      { id: 'trial', label: '⚡ ギミック戦' },
    ];
    const phaseRows = phaseMeta.map((pm) => {
      const b = an.byPhase[pm.id];
      return {
        ...pm,
        attempts: b.attempts,
        misses: b.misses,
        missRatePct: b.attempts > 0 ? Math.round((b.misses / b.attempts) * 100) : 0,
      };
    });

    const durMeta = [
      { id: 'short', label: '短(〜2.5s)' },
      { id: 'medium', label: '中(2.5〜3.8s)' },
      { id: 'long', label: '長(3.8s〜)' },
    ];
    const durationRows = durMeta.map((dm) => {
      const b = an.byDuration[dm.id];
      const timedCnt = Math.max(0, b.attempts);
      return {
        ...dm,
        attempts: b.attempts,
        misses: b.misses,
        avgDelta: timedCnt > 0 ? round2(b.sumDelta / timedCnt) : 0,
      };
    });

    const trialRow = phaseRows.find((x) => x.id === 'trial');
    let advice = 'まずは数ステージ遊んでタイミング傾向を集計しよう！';
    if (an.totalAttempts >= 3) {
      if (an.totalMisses === 0) {
        advice = '🎉 ミスゼロで絶好調！このまま連続記録を伸ばそう！';
      } else if (an.timeoutMisses >= Math.max(2, an.totalMisses * 0.4)) {
        advice = '⌛ 時間切れが多め！目標直前で光る「🚨警告の蒼輪」や「🎵調律のメトロノーム」が効きます。';
      } else if (an.earlyMisses >= an.lateMisses + 2 || earlyMissPct >= 62) {
        advice = `⏪ 早押しミスが多め（${earlyMissPct}%）！少し長めに数えるか「⏪早撃ちの構え」がおすすめ！`;
      } else if (an.lateMisses >= an.earlyMisses + 2 || lateMissPct >= 62) {
        advice = `⏩ 遅押しミスが多め（${lateMissPct}%）！半拍早めに押すか「⏩粘り腰の呪印」がおすすめ！`;
      } else if (trialRow && trialRow.misses >= 2 && trialRow.missRatePct >= 40) {
        advice = '⚡ 5ステージ毎のギミック戦でのミスが多め！「🎵調律のメトロノーム」で速度変化を無効化しよう！';
      } else if (an.byDuration.long.misses >= 2 && an.byDuration.long.misses >= an.byDuration.short.misses + 1) {
        advice = '⏱ 長い目標（3.8秒〜）でズレやすい傾向！「✨折り返しの閃光」や「🔔旅立ちの鐘」で刻もう！';
      } else {
        advice = '⚖️ 早押し・遅押しが半々！「⭕開拓者の外枠」や「🧲引力の磁石」でさらに安定度UP！';
      }
    }

    return {
      totalAttempts: an.totalAttempts,
      totalClears: an.totalClears,
      totalMisses: an.totalMisses,
      clearRatePct,
      earlyMisses: an.earlyMisses,
      lateMisses: an.lateMisses,
      timeoutMisses: an.timeoutMisses,
      earlyMissPct,
      lateMissPct,
      timeoutMissPct,
      avgSignedDelta,
      avgAbsDelta,
      biasLabel,
      biasColor,
      phaseRows,
      durationRows,
      recentAttempts: an.recentAttempts,
      advice,
    };
  }

  function resetAnalytics(meta) {
    if (!meta) return;
    meta.analytics = createDefaultAnalytics();
  }

  function createDefaultFunStats() {
    return {
      totalStagesCleared: 0,
      nearJust001: 0,
      shavedBelowQuota: 0,
      maxBonusVolleysInStage: 0,
      charmSyntheses: 0,
      clutchClears: 0,
      nakedStage3: 0,
      stoppedAt898: 0,
      stoppedAt1000: 0,
      cardsCloned: 0,
      cardsForged: 0,
      bombsThrown: 0,
      eventsResolved: 0,
      eventChainsFinished: 0,
    };
  }

  function createDefaultStoryState() {
    return {
      eventsEnabled: true,
      seenOpening: false,
      seenShatekiUnlock: false,
      seenNormalStages: {},
      seenUraStages: {},
      seenEndings: {},
      affection: {
        natsume: 0,
        rokka: 0,
        shion: 0,
      },
      hangoutPlot: { natsume: 0, rokka: 0, shion: 0 },
      outfitPrefs: { jin: 'auto', natsume: 'auto', rokka: 'auto', shion: 'auto' },
      recentEventIds: [],
      autoSkipSeen: false,
    };
  }

  function normalizeStoryState(raw) {
    const base = createDefaultStoryState();
    if (!raw || typeof raw !== 'object') return base;
    base.eventsEnabled = raw.eventsEnabled === undefined ? true : Boolean(raw.eventsEnabled);
    base.seenOpening = Boolean(raw.seenOpening);
    base.seenShatekiUnlock = Boolean(raw.seenShatekiUnlock);
    base.autoSkipSeen = Boolean(raw.autoSkipSeen);
    if (Array.isArray(raw.recentEventIds)) {
      const seen = new Set();
      const cleaned = [];
      for (const id of raw.recentEventIds) {
        if (typeof id === 'string' && id.length > 0 && !seen.has(id)) {
          seen.add(id);
          cleaned.push(id);
        }
      }
      base.recentEventIds = cleaned.slice(-650);
    }
    if (raw.seenNormalStages && typeof raw.seenNormalStages === 'object') {
      for (const [k, v] of Object.entries(raw.seenNormalStages)) {
        if (v) base.seenNormalStages[String(k)] = true;
      }
    }
    if (raw.seenUraStages && typeof raw.seenUraStages === 'object') {
      for (const [k, v] of Object.entries(raw.seenUraStages)) {
        if (v) base.seenUraStages[String(k)] = true;
      }
    }
    if (raw.seenEndings && typeof raw.seenEndings === 'object') {
      for (const [k, v] of Object.entries(raw.seenEndings)) {
        if (v) base.seenEndings[String(k)] = true;
      }
    }
    if (raw.affection && typeof raw.affection === 'object') {
      for (const cid of ['natsume', 'rokka', 'shion']) {
        base.affection[cid] = Math.max(0, Math.floor(Number(raw.affection[cid]) || 0));
      }
    }
    // Saves made before plot scenes existed: skip the "first meeting" scene for heroines already met.
    for (const cid of ['natsume', 'rokka', 'shion']) {
      const rawPlot = raw.hangoutPlot && Number(raw.hangoutPlot[cid]);
      base.hangoutPlot[cid] = Number.isFinite(rawPlot)
        ? Math.max(0, Math.floor(rawPlot))
        : base.affection[cid] > 0
          ? 1
          : 0;
    }
    if (raw.outfitPrefs && typeof raw.outfitPrefs === 'object') {
      for (const cid of ['jin', 'natsume', 'rokka', 'shion']) {
        const val = raw.outfitPrefs[cid];
        const cDef = Data.STORY_CHARACTERS && Data.STORY_CHARACTERS[cid];
        if (val === 'auto') {
          base.outfitPrefs[cid] = 'auto';
        } else if (typeof val === 'string' && cDef && cDef.outfits && cDef.outfits[val]) {
          base.outfitPrefs[cid] = val;
        }
      }
    }
    return base;
  }

  // ==================== COUNTERFEIT CHIMERA CARDS (PART_MAP HYDRATION) ====================
  function purgeDynamicForgedFromPartMap() {
    if (!Data.PART_MAP) return;
    for (const k of Object.keys(Data.PART_MAP)) {
      if (k.startsWith('forged_') || (Data.PART_MAP[k] && Data.PART_MAP[k].isForged)) {
        delete Data.PART_MAP[k];
      }
    }
  }

  function normalizeChimeraPayload(rawChimera, ingredients = []) {
    const src = rawChimera && typeof rawChimera === 'object' ? rawChimera : {};
    const traitParts = {};
    if (src.traitParts && typeof src.traitParts === 'object') {
      for (const [pid, pow] of Object.entries(src.traitParts)) {
        if (Data.PART_MAP[pid] && !Data.PART_MAP[pid].isForged && Number(pow) > 0) {
          traitParts[pid] = round2(clamp(Number(pow), 0.1, 4.0));
        }
      }
    }
    if (Object.keys(traitParts).length === 0) {
      for (const pid of ingredients) {
        if (Data.PART_MAP[pid] && !Data.PART_MAP[pid].isForged) {
          traitParts[pid] = round2((traitParts[pid] || 0) + 0.75);
        }
      }
    }
    const rawMods = src.mods && typeof src.mods === 'object' ? src.mods : {};
    const mods = {
      okWindowDelta: round3(clamp(Number(rawMods.okWindowDelta) || 0, -0.15, 0.18)),
      magnetDelta: round3(clamp(Number(rawMods.magnetDelta) || 0, 0, 0.12)),
      speedMult: round2(clamp(Number(rawMods.speedMult) || 1.0, 0.72, 1.38)),
      baseScoreDelta: Math.round(clamp(Number(rawMods.baseScoreDelta) || 0, -40, 160)),
      scoreMult: round2(clamp(Number(rawMods.scoreMult) || 1.0, 0.65, 2.2)),
    };
    const validDemeritTypes = new Set([
      'narrow_window',
      'speed_surge',
      'early_blackout',
      'sloppy_penalty',
      'parity_curse',
      'side_bias',
    ]);
    const demerits = Array.isArray(src.demerits)
      ? src.demerits
          .filter((d) => d && typeof d === 'object' && validDemeritTypes.has(d.type))
          .slice(0, 3)
          .map((d) => ({
            type: d.type,
            value: Number(d.value) || 0.03,
            tag: String(d.tag || '混線欠陥'),
            parity: d.parity === 'odd' ? 'odd' : 'even',
            side: d.side === 'late' ? 'late' : 'early',
          }))
      : [{ type: 'narrow_window', value: 0.025, tag: '枠侵食', parity: 'even', side: 'early' }];
    return { traitParts, mods, demerits };
  }

  function serializeForgedCardSpec(spec) {
    if (!spec || typeof spec !== 'object' || !String(spec.id || '').startsWith('forged_')) return null;
    const validIngs = Array.isArray(spec.ingredients)
      ? spec.ingredients.filter((pid) => Data.PART_MAP[pid] && !Data.PART_MAP[pid].isForged).slice(0, 4)
      : [];
    if (validIngs.length < 2) return null;
    const rarity = Data.RARITY[spec.rarity] ? spec.rarity : 'R';
    const archetype = Data.ARCHETYPES[spec.archetype] ? spec.archetype : 'risk';
    const statBadgeText = String(
      typeof spec.statBadge === 'function' ? spec.statBadge(1) : spec.statBadgeText || spec.statBadge || '±?.??s'
    );
    const mainEffectText = String(
      typeof spec.mainEffect === 'function' ? spec.mainEffect(1) : spec.mainEffectText || spec.mainEffect || '※効果文字列混線※'
    );
    const subEffectText = String(
      typeof spec.subEffect === 'function' ? spec.subEffect(1) : spec.subEffectText || spec.subEffect || '※制約不明※'
    );
    const descText = String(
      typeof spec.desc === 'function' ? spec.desc(1) : spec.descText || spec.desc || `${mainEffectText} / ${subEffectText}`
    );
    return {
      id: String(spec.id),
      name: String(spec.name || '偽▒▒混線カード'),
      icon: String(spec.icon || '🧪'),
      rarity,
      archetype,
      machine: 'assist',
      typeLine: String(spec.typeLine || '🧪 偽造キメラ・混線'),
      tag: String(spec.tag || '偽造混線'),
      statBadgeText,
      mainEffectText,
      subEffectText,
      descText,
      shortDesc: String(spec.shortDesc || mainEffectText.slice(0, 28)),
      flavor: String(spec.flavor || '「複数の歯車と紙片を無理やり縫い合わせた違法カード。」'),
      ingredients: validIngs,
      chimera: normalizeChimeraPayload(spec.chimera, validIngs),
      createdAt: Math.max(0, Math.floor(Number(spec.createdAt) || 0)),
    };
  }

  function hydrateForgedCard(rawSpec) {
    const spec = serializeForgedCardSpec(rawSpec);
    if (!spec) return null;
    const card = {
      ...spec,
      isForged: true,
      cardNo: '#??/??',
      maxLv: 1,
      defaultUnlocked: true,
      hasConstraint: true,
      statBadge: () => spec.statBadgeText,
      mainEffect: () => spec.mainEffectText,
      subEffect: () => spec.subEffectText,
      desc: () => spec.descText,
    };
    Data.PART_MAP[card.id] = card;
    return card;
  }

  function normalizeFunStats(raw) {
    const base = createDefaultFunStats();
    if (!raw || typeof raw !== 'object') return base;
    for (const k of Object.keys(base)) {
      base[k] = Math.max(0, Math.floor(Number(raw[k]) || 0));
    }
    return base;
  }

  function createDefaultCloneResearch() {
    return {
      efficiency: 0,
      slots: 0,
      recycler: 0,
      synthesizer: 0,
      forger: 0,
    };
  }

  function createDefaultCloneLine(idx) {
    return {
      id: idx,
      placed: false, // v67: unlocked lines stay in Equipment Inventory until placed onto the Node Board!
      moldPartId: null, // Original card permanently fitted as press mold (consumed on install; prints forever until cleared!)
      fuelMode: 'pt', // 'pt' (Play Points ONLY) | 'rp' (Recycle Points ONLY — unlocked at Recycler Lv.1+)
      allocatedPt: 0,
      allocatedRp: 0,
      autoEnabled: true,
      totalProduced: 0,
      job: null,
    };
  }

  function createDefaultCloneCompany() {
    const maxLines = (Data.CLONE_COMPANY_CONFIG && Data.CLONE_COMPANY_CONFIG.maxLines) || 5;
    const lines = [];
    for (let i = 0; i < maxLines; i++) lines.push(createDefaultCloneLine(i));
    return {
      research: createDefaultCloneResearch(),
      linesUnlocked: 1,
      autoPtPercent: 0,
      autoRpEnabled: true,
      placedSleeveSlots: 0, // v67: placed Recycle Sleeve nodes on the Factory Board (0..getMaxRecycleSleeves)
      placedFurnaces: 0, // v67: placed Recycler Furnace nodes on the Factory Board (0..getRecyclerSlotCount)
      totalRpEarned: 0,
      forgerRevealed: false,
      lines,
      recycleJobs: [],
      recycleSleeves: [],
    };
  }

  function normalizeCloneCompany(raw) {
    const base = createDefaultCloneCompany();
    if (!raw || typeof raw !== 'object') return base;
    const cfg = Data.CLONE_COMPANY_CONFIG || {};
    const rCfg = cfg.research || {};
    const maxLines = cfg.maxLines || 5;

    if (raw.research && typeof raw.research === 'object') {
      base.research = {
        efficiency: clamp(Math.floor(Number(raw.research.efficiency) || 0), 0, (rCfg.efficiency && rCfg.efficiency.maxLv) || 5),
        slots: clamp(Math.floor(Number(raw.research.slots) || 0), 0, (rCfg.slots && rCfg.slots.maxLv) || 5),
        recycler: clamp(Math.floor(Number(raw.research.recycler) || 0), 0, (rCfg.recycler && rCfg.recycler.maxLv) || 5),
        synthesizer: clamp(Math.floor(Number(raw.research.synthesizer) || 0), 0, (rCfg.synthesizer && rCfg.synthesizer.maxLv) || 3),
        forger: clamp(Math.floor(Number(raw.research.forger) || 0), 0, (rCfg.forger && rCfg.forger.maxLv) || 3),
      };
    } else {
      // Legacy v60-v63 migration: preserve previously purchased lines / active recycler state smoothly!
      const prevLines = clamp(Math.floor(Number(raw.linesUnlocked) || 1), 1, maxLines);
      const prevSleevesLen = Array.isArray(raw.recycleSleeves) ? raw.recycleSleeves.length : 0;
      const inferredSlots = Math.max(
        prevLines >= 5 ? 4 : Math.max(0, prevLines - 1),
        prevSleevesLen >= 3 ? 5 : prevSleevesLen >= 2 ? 3 : prevSleevesLen >= 1 ? 1 : 0
      );
      const hasLegacyRecycler =
        (Array.isArray(raw.recycleJobs) && raw.recycleJobs.length > 0) || prevSleevesLen > 0;
      base.research = {
        efficiency: 0,
        slots: clamp(inferredSlots, 0, (rCfg.slots && rCfg.slots.maxLv) || 5),
        recycler: hasLegacyRecycler ? 1 : 0,
        synthesizer: 0,
        forger: 0,
      };
    }
    base.totalRpEarned = Math.max(0, Math.floor(Number(raw.totalRpEarned) || 0));
    const revealRpReq = cfg.forgerRevealRp || 60;
    base.forgerRevealed =
      Boolean(raw.forgerRevealed) || base.totalRpEarned >= revealRpReq || base.research.forger >= 1;

    const linesByLv = (rCfg.slots && rCfg.slots.linesByLv) || [1, 2, 3, 4, 5, 5];
    const sleevesByLv = (rCfg.slots && rCfg.slots.sleevesByLv) || [0, 1, 1, 2, 2, 3];
    const furnacesByLv = (rCfg.recycler && rCfg.recycler.furnacesByLv) || [0, 1, 2, 3, 4, 5];
    base.linesUnlocked = clamp(linesByLv[base.research.slots] || 1, 1, maxLines);
    const maxAllowedSleeves = sleevesByLv[base.research.slots] || 0;
    const maxAllowedFurnaces = furnacesByLv[base.research.recycler] || 0;

    const pct = Math.floor(Number(raw.autoPtPercent) || 0);
    base.autoPtPercent = [0, 25, 50, 100].includes(pct) ? pct : clamp(pct, 0, 100);
    base.autoRpEnabled = raw.autoRpEnabled !== undefined ? Boolean(raw.autoRpEnabled) : true;
    if (Array.isArray(raw.lines)) {
      for (let i = 0; i < maxLines; i++) {
        const src = raw.lines[i];
        if (!src || typeof src !== 'object') continue;
        let job = null;
        if (src.job && typeof src.job === 'object' && Data.PART_MAP[src.job.partId]) {
          const p = Data.PART_MAP[src.job.partId];
          const rec = getCloneRecipe(p);
          const durationMs = Math.max(1000, Math.floor(Number(src.job.durationMs) || rec.durationSec * 1000));
          const startedAt = Math.max(0, Math.floor(Number(src.job.startedAt) || 0));
          const finishAt = Math.max(startedAt, Math.floor(Number(src.job.finishAt) || startedAt + durationMs));
          job = {
            partId: p.id,
            rarity: p.rarity,
            fuelMode: src.job.fuelMode === 'rp' ? 'rp' : 'pt',
            startedAt,
            finishAt,
            durationMs,
            outputCount: Math.max(1, Math.floor(Number(src.job.outputCount) || rec.outputCount || 1)),
          };
        }
        const rawMold = src.moldPartId && Data.PART_MAP[src.moldPartId] ? src.moldPartId : null;
        const moldPartId = rawMold || (job ? job.partId : null);
        const fuelMode = src.fuelMode === 'rp' && base.research.recycler >= 1 ? 'rp' : 'pt';
        const isUnlockedIdx = i < base.linesUnlocked;
        const placed = isUnlockedIdx
          ? src.placed !== undefined
            ? Boolean(src.placed) || Boolean(moldPartId || job)
            : Boolean(moldPartId || job)
          : false;
        base.lines[i] = {
          id: i,
          placed,
          moldPartId,
          fuelMode,
          allocatedPt: moldPartId ? Math.max(0, Math.floor(Number(src.allocatedPt) || 0)) : 0,
          allocatedRp: moldPartId ? Math.max(0, Math.floor(Number(src.allocatedRp) || 0)) : 0,
          autoEnabled: src.autoEnabled !== undefined ? Boolean(src.autoEnabled) : true,
          totalProduced: Math.max(0, Math.floor(Number(src.totalProduced) || 0)),
          job,
        };
      }
    }
    if (Array.isArray(raw.recycleJobs) && maxAllowedFurnaces > 0) {
      base.recycleJobs = raw.recycleJobs
        .filter((j) => j && typeof j === 'object' && Data.PART_MAP[j.partId])
        .slice(0, maxAllowedFurnaces)
        .map((j, idx) => {
          const p = Data.PART_MAP[j.partId];
          const src = j.source === 'original' ? 'original' : 'cloned';
          const rec = getRecycleRecipe(p, null, src);
          const durationMs = Math.max(1000, Math.floor(Number(j.durationMs) || rec.durationSec * 1000));
          const startedAt = Math.max(0, Math.floor(Number(j.startedAt) || 0));
          const finishAt = Math.max(startedAt, Math.floor(Number(j.finishAt) || startedAt + durationMs));
          return {
            uid: String(j.uid || `rc_${startedAt}_${idx}`),
            partId: p.id,
            rarity: p.rarity,
            source: src,
            startedAt,
            finishAt,
            durationMs,
            rpYield: Math.max(1, Math.floor(Number(j.rpYield) || rec.rpYield)),
          };
        });
    }
    if (Array.isArray(raw.recycleSleeves) && maxAllowedSleeves > 0) {
      const seen = new Set();
      const validModes = new Set(['all', 'cloned_only', 'original_only']);
      base.recycleSleeves = [];
      for (const entry of raw.recycleSleeves) {
        if (base.recycleSleeves.length >= maxAllowedSleeves) break;
        const pid = typeof entry === 'string' ? entry : entry && entry.partId;
        if (!pid || !Data.PART_MAP[pid] || seen.has(pid)) continue;
        seen.add(pid);
        const mode = entry && validModes.has(entry.mode) ? entry.mode : 'all';
        const rawPct = entry && typeof entry === 'object' && entry.percent !== undefined ? Number(entry.percent) : 100;
        const percent = clamp(Math.floor(Number.isFinite(rawPct) ? rawPct : 100), 1, 100);
        const ratioAcc = entry && typeof entry === 'object' ? clamp(Math.floor(Number(entry.ratioAcc) || 0), 0, 99) : 0;
        const queuedCount = entry && typeof entry === 'object' ? Math.max(0, Math.floor(Number(entry.queuedCount) || 0)) : 0;
        const lastAvail =
          entry && typeof entry === 'object' && entry.lastAvail !== undefined && entry.lastAvail !== null
            ? Math.max(0, Math.floor(Number(entry.lastAvail) || 0))
            : null;
        base.recycleSleeves.push({ partId: pid, mode, percent, ratioAcc, queuedCount, lastAvail });
      }
    }
    base.placedFurnaces =
      raw.placedFurnaces !== undefined
        ? clamp(Math.floor(Number(raw.placedFurnaces) || 0), base.recycleJobs.length, maxAllowedFurnaces)
        : clamp(base.recycleJobs.length, 0, maxAllowedFurnaces);
    base.placedSleeveSlots =
      raw.placedSleeveSlots !== undefined
        ? clamp(Math.floor(Number(raw.placedSleeveSlots) || 0), base.recycleSleeves.length, maxAllowedSleeves)
        : clamp(base.recycleSleeves.length, 0, maxAllowedSleeves);
    return base;
  }

  function createDebugUnlockedMeta() {
    const rCfg = (Data.CLONE_COMPANY_CONFIG && Data.CLONE_COMPANY_CONFIG.research) || {};
    const stock = {};
    const clonedStock = {};
    const unlockedParts = [];
    for (const p of Data.PARTS || []) {
      unlockedParts.push(p.id);
      stock[p.id] = 5;
      clonedStock[p.id] = 3;
    }

    const gemStock = {};
    for (const g of Data.GEMS || []) {
      gemStock[g.id] = 1;
    }

    // Deterministic sample Crown Caps across all 8 templates & UR/SSR/SR/R rarities (ready for equip & synthesis!)
    let seed = 133742;
    const rng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const charmBox = [];
    const templates = Data.CHARM_TEMPLATES || [];
    const rarPairs = [
      ['UR', 'SR'],
      ['SSR', 'R'],
      ['UR', 'R'],
      ['SSR', 'SR'],
      ['UR', 'SSR'],
      ['SR', 'R'],
      ['SSR', 'R'],
      ['UR', 'SR'],
    ];
    for (let i = 0; i < templates.length; i++) {
      const tpl = templates[i];
      const pair = rarPairs[i % rarPairs.length];
      for (let j = 0; j < pair.length; j++) {
        const c = rollRandomCharm({ rarity: pair[j], templateId: tpl.id, shelfRow: 0, rng, minStatRollRatio: 0.65 });
        c.uid = `dbg_ch_${i}_${j}_${tpl.id}`;
        charmBox.push(c);
      }
    }

    const raw = {
      points: 999999,
      recyclePoints: 99999,
      balls: 99,
      freeTickets: 99,
      totalShatekiHits: 50,
      totalShotsFired: 100,
      unlockedMilestones: (Data.UNLOCK_MILESTONES || []).map((m) => m.id),
      unlockedParts,
      stock,
      clonedStock,
      cardCooldowns: {},
      freeTitleRefresh: true,
      bombReadyAt: 0,
      cloneCompany: {
        research: {
          efficiency: (rCfg.efficiency && rCfg.efficiency.maxLv) || 5,
          slots: (rCfg.slots && rCfg.slots.maxLv) || 5,
          recycler: (rCfg.recycler && rCfg.recycler.maxLv) || 5,
          synthesizer: (rCfg.synthesizer && rCfg.synthesizer.maxLv) || 3,
          forger: (rCfg.forger && rCfg.forger.maxLv) || 3,
        },
        linesUnlocked: (Data.CLONE_COMPANY_CONFIG && Data.CLONE_COMPANY_CONFIG.maxLines) || 5,
        autoPtPercent: 0,
        autoRpEnabled: true,
        placedSleeveSlots: 0,
        placedFurnaces: 0,
        totalRpEarned: 5000,
        forgerRevealed: true,
        lines: [],
        recycleJobs: [],
        recycleSleeves: [],
      },
      deckSlots: [
        { partId: null, sleeve: null },
        { partId: null, sleeve: null },
        { partId: null, sleeve: null },
      ],
      starterDeck: [],
      charmBox,
      equippedCharms: [],
      bestStreak: 10,
      totalJust: 20,
      bestErrorMs: 0,
      totalRuns: 20,
      uraUnlocked: true,
      selectedMode: 'normal',
      uraBestStage: 10,
      gimmickClears: 15,
      complicationsUnlocked: true,
      complicationsEnabled: {
        minute_repeater: true,
        perpetual_calendar: true,
        tourbillon: true,
      },
      gemSlotsUnlocked: (Data.URA_CONFIG && Data.URA_CONFIG.maxGemSlots) || 3,
      gemStock,
      equippedGems: [],
      nextRunConditionId: 'calm',
      funStats: {
        totalStagesCleared: 50,
        nearJust001: 1,
        shavedBelowQuota: 1,
        maxBonusVolleysInStage: 3,
        charmSyntheses: 1,
        clutchClears: 1,
        nakedStage3: 1,
        stoppedAt898: 1,
        stoppedAt1000: 1,
        cardsCloned: 5,
        cardsForged: 1,
        bombsThrown: 1,
        eventsResolved: 10,
        eventChainsFinished: 1,
      },
      story: {
        eventsEnabled: true,
        seenOpening: true,
        seenShatekiUnlock: true,
        seenNormalStages: { 1: true, 2: true, 3: true, 4: true, 5: true, 6: true, 7: true, 8: true, 9: true, 10: true },
        seenUraStages: { 2: true, 5: true, 8: true },
        seenEndings: {
          good: true,
          bad_early: true,
          bad_late: true,
          reconcile: true,
          good_natsume: true,
          good_rokka: true,
          good_shion: true,
        },
        affection: { natsume: 3, rokka: 3, shion: 3 },
        autoSkipSeen: false,
      },
    };
    return normalizeMeta(raw);
  }

  function createDefaultMeta() {
    return {
      points: 0,
      recyclePoints: 0,
      balls: 0,
      freeTickets: 0,
      totalShatekiHits: 0,
      totalShotsFired: 0,
      unlockedMilestones: [],
      unlockedParts: getDefaultUnlockedPartIds(),
      forgedCards: [],
      stock: {},
      clonedStock: {},
      cardCooldowns: {},
      freeTitleRefresh: false,
      bombReadyAt: 0,
      cloneCompany: createDefaultCloneCompany(),
      deckSlots: [
        { partId: null, sleeve: null },
        { partId: null, sleeve: null },
        { partId: null, sleeve: null },
      ],
      starterDeck: [],
      charmBox: [],
      equippedCharms: [],
      bestStreak: 0,
      totalJust: 0,
      bestErrorMs: null,
      totalRuns: 0,
      uraUnlocked: false,
      selectedMode: 'normal',
      uraBestStage: 0,
      gimmickClears: 0,
      complicationsUnlocked: false,
      complicationsEnabled: {
        minute_repeater: true,
        perpetual_calendar: true,
        tourbillon: true,
      },
      gemSlotsUnlocked: 0,
      gemStock: {},
      equippedGems: [],
      nextRunConditionId: 'calm',
      analytics: createDefaultAnalytics(),
      funStats: createDefaultFunStats(),
      story: createDefaultStoryState(),
      daily: null,
    };
  }

  function getRunCondition(metaOrId) {
    const map = Data.RUN_CONDITION_MAP || {};
    const list = Data.RUN_CONDITIONS || [];
    const id = typeof metaOrId === 'string' ? metaOrId : metaOrId && metaOrId.nextRunConditionId;
    return (id && map[id]) || list[0] || { id: 'calm', icon: '☀️', name: '平穏の刻', shortDesc: '標準計測', quotaMult: 1, speedMult: 1, okOffset: 0, targetRange: null, blackoutExtra: 0, blindMult: 1, greatBaseBonus: 0, combo3BaseBonus: 0 };
  }

  function rollNextRunCondition(prevId = null, rng = Math.random) {
    const list = Data.RUN_CONDITIONS || [];
    if (list.length === 0) return getRunCondition('calm');
    const pool = prevId && list.length > 1 ? list.filter((c) => c.id !== prevId) : list;
    return pool[Math.floor(rng() * pool.length)] || list[0];
  }

  function isUraUnlocked(meta) {
    if (!meta) return false;
    if (meta.uraUnlocked) return true;
    if (Array.isArray(meta.unlockedMilestones) && (meta.unlockedMilestones.includes('u_ura_unlock') || meta.unlockedMilestones.includes('u_streak_12'))) {
      return true;
    }
    return (meta.bestStreak || 0) >= 10;
  }

  function areGrandComplicationsUnlocked(meta) {
    if (!meta) return false;
    if (meta.complicationsUnlocked) return true;
    if (Array.isArray(meta.unlockedMilestones) && meta.unlockedMilestones.includes('u_grand_complications')) return true;
    const req = (Data.URA_CONFIG && Data.URA_CONFIG.gimmickClearsForComplications) || 10;
    return (meta.gimmickClears || 0) >= req;
  }

  function getVisibleMilestones(meta) {
    const unlocked = new Set((meta && meta.unlockedMilestones) || []);
    const uraOpen = isUraUnlocked(meta);
    return Data.UNLOCK_MILESTONES.filter((m) => {
      if (unlocked.has(m.id)) return true;
      if (m.secret) return false;
      if (m.requiresUra && !uraOpen) return false;
      return true;
    });
  }

  function getCalendarSeason(stageNum) {
    const s = clamp(Number(stageNum) || 1, 1, 10);
    const list = Data.CALENDAR_SEASONS || [];
    return list.find((it) => it.stages.includes(s)) || list[0] || { id: 'spring', icon: '🌸', name: '春', accent: '#f9a8d4' };
  }

  function getCalendarMoonPhase(stageNum) {
    const s = clamp(Number(stageNum) || 1, 1, 10);
    if (s >= 9) return { index: 3, id: 'full', name: '満月', sprite: 'assets/pixel/calendar/moon_3.png' };
    if (s >= 6) return { index: 2, id: 'gibbous', name: '十三夜', sprite: 'assets/pixel/calendar/moon_2.png' };
    if (s >= 3) return { index: 1, id: 'half', name: '上弦', sprite: 'assets/pixel/calendar/moon_1.png' };
    return { index: 0, id: 'crescent', name: '三日月', sprite: 'assets/pixel/calendar/moon_0.png' };
  }

  function getRealCalendarSeason(date = new Date()) {
    const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
    const month = d.getMonth() + 1; // 1..12
    const list = Data.CALENDAR_SEASONS || [];
    let id = 'winter';
    if (month >= 3 && month <= 5) id = 'spring';
    else if (month >= 6 && month <= 8) id = 'summer';
    else if (month >= 9 && month <= 11) id = 'autumn';
    const found = list.find((it) => it.id === id);
    const fallbacks = {
      spring: { id: 'spring', icon: '🌸', name: '春', accent: '#f9a8d4' },
      summer: { id: 'summer', icon: '🌻', name: '夏', accent: '#38bdf8' },
      autumn: { id: 'autumn', icon: '🍁', name: '秋', accent: '#fb923c' },
      winter: { id: 'winter', icon: '❄', name: '冬', accent: '#bae6fd' },
    };
    const base = found || fallbacks[id];
    return {
      ...base,
      sprite: `assets/pixel/calendar/season_${base.id}.png`,
    };
  }

  function getRealMoonPhase(date = new Date()) {
    const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
    // Reference astronomical New Moon: 2000-01-06 18:14 UTC; Synodic month: 29.53058867 days
    const refMs = Date.UTC(2000, 0, 6, 18, 14, 0);
    const synodicMs = 29.53058867 * 86400000;
    const raw = (d.getTime() - refMs) % synodicMs;
    const phase = ((raw + synodicMs) % synodicMs) / synodicMs; // 0 = new, 0.5 = full
    const illumination = (1 - Math.cos(phase * Math.PI * 2)) / 2;
    if (illumination >= 0.94) {
      return { index: 3, id: 'full', name: '満月', illumination, sprite: 'assets/pixel/calendar/moon_3.png' };
    }
    if (illumination >= 0.65) {
      return { index: 2, id: 'gibbous', name: '十三夜', illumination, sprite: 'assets/pixel/calendar/moon_2.png' };
    }
    if (illumination >= 0.25) {
      return { index: 1, id: 'half', name: phase < 0.5 ? '上弦' : '下弦', illumination, sprite: 'assets/pixel/calendar/moon_1.png' };
    }
    return { index: 0, id: 'crescent', name: '三日月', illumination, sprite: 'assets/pixel/calendar/moon_0.png' };
  }

  function getRealCalendarDateParts(date = new Date()) {
    const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
    return {
      month: String(d.getMonth() + 1).padStart(2, '0'),
      day: String(d.getDate()).padStart(2, '0'),
      hours: String(d.getHours()).padStart(2, '0'),
      minutes: String(d.getMinutes()).padStart(2, '0'),
      seconds: String(d.getSeconds()).padStart(2, '0'),
    };
  }

  function isNakedActive(run) {
    return Boolean(run && run.mode === 'ura' && run.uraGimmick && run.uraGimmick.id === 'naked' && !run.nakedNeutralized);
  }

  function isComplicationActive(runOrMeta, compId) {
    if (!runOrMeta || !compId) return false;
    // Detect Run object vs Meta object
    if (Object.prototype.hasOwnProperty.call(runOrMeta, 'round')) {
      if (isNakedActive(runOrMeta)) return false;
      return Boolean(runOrMeta.complications && runOrMeta.complications[compId]);
    }
    if (!areGrandComplicationsUnlocked(runOrMeta)) return false;
    return Boolean(runOrMeta.complicationsEnabled && runOrMeta.complicationsEnabled[compId]);
  }

  function getDemeritLevel(run, demeritId) {
    if (!run || !run.demerits || isNakedActive(run)) return 0;
    return Math.max(0, Math.floor(run.demerits[demeritId] || 0));
  }

  function getMaxLivesForRun(run) {
    const baseMax = Data.SHATEKI_CONFIG.maxLives || 6;
    const fragileLv = getDemeritLevel(run, 'cur_fragile_heart');
    return Math.max(3, baseMax - fragileLv);
  }

  function syncEquippedGems(meta) {
    if (!meta) return [];
    const maxSlots = clamp(Math.floor(Number(meta.gemSlotsUnlocked) || 0), 0, (Data.URA_CONFIG && Data.URA_CONFIG.maxGemSlots) || 3);
    meta.gemSlotsUnlocked = maxSlots;
    if (!meta.gemStock || typeof meta.gemStock !== 'object') meta.gemStock = {};
    // Gems are unique (max 1 owned per type) and non-consumable!
    for (const gid of Object.keys(meta.gemStock)) {
      if (Data.GEM_MAP && Data.GEM_MAP[gid] && Number(meta.gemStock[gid]) > 0) {
        meta.gemStock[gid] = 1;
      } else {
        delete meta.gemStock[gid];
      }
    }
    const seen = new Set();
    const clean = [];
    for (const gid of Array.isArray(meta.equippedGems) ? meta.equippedGems : []) {
      if (clean.length >= maxSlots) break;
      if (!Data.GEM_MAP || !Data.GEM_MAP[gid]) continue;
      if (!meta.gemStock[gid] || seen.has(gid)) continue;
      seen.add(gid);
      clean.push(gid);
    }
    meta.equippedGems = clean;
    return clean;
  }

  function getNextGemSlotCost(meta) {
    const cur = (meta && meta.gemSlotsUnlocked) || 0;
    const costs = (Data.URA_CONFIG && Data.URA_CONFIG.gemSlotCosts) || [100, 250, 450];
    return cur < costs.length ? costs[cur] : null;
  }

  function unlockGemSlot(meta) {
    if (!meta || !isUraUnlocked(meta)) {
      return { ok: false, reason: 'ura_locked', message: '裏ステージ解放後にジェムスロットを開孔できます' };
    }
    const cost = getNextGemSlotCost(meta);
    if (cost === null) {
      return { ok: false, reason: 'max_slots', message: 'ジェムスロットは最大（3枠）です' };
    }
    if ((meta.points || 0) < cost) {
      return { ok: false, reason: 'insufficient_points', cost, message: `PT不足（必要 ${cost}PT）` };
    }
    meta.points -= cost;
    meta.gemSlotsUnlocked = (meta.gemSlotsUnlocked || 0) + 1;
    syncEquippedGems(meta);
    return { ok: true, slots: meta.gemSlotsUnlocked, costPaid: cost };
  }

  function awardGem(meta, gemId = null, rng = Math.random) {
    if (!meta) return null;
    if (!meta.gemStock || typeof meta.gemStock !== 'object') meta.gemStock = {};
    const pool = Data.GEMS || [];
    let gem = null;
    if (gemId && Data.GEM_MAP && Data.GEM_MAP[gemId]) {
      gem = Data.GEM_MAP[gemId];
      const alreadyOwned = Boolean(meta.gemStock[gem.id] > 0);
      meta.gemStock[gem.id] = 1; // Unique collectible (max 1, never duplicates!)
      return { gem, count: 1, alreadyOwned, isNew: !alreadyOwned };
    }
    // Random drop: ONLY grant unowned gems so duplicates can never be obtained!
    const unowned = pool.filter((g) => !(meta.gemStock[g.id] > 0));
    if (unowned.length === 0) return null;
    gem = unowned[Math.floor(rng() * unowned.length)];
    if (!gem) return null;
    meta.gemStock[gem.id] = 1;
    return { gem, count: 1, alreadyOwned: false, isNew: true };
  }

  function equipGem(meta, gemId) {
    if (!meta || !Data.GEM_MAP || !Data.GEM_MAP[gemId]) return { ok: false, reason: 'invalid' };
    syncEquippedGems(meta);
    if (meta.gemSlotsUnlocked <= 0) {
      return { ok: false, reason: 'no_slots', message: 'まず時計にジェムスロットを開けてください' };
    }
    if (meta.equippedGems.includes(gemId)) {
      return { ok: false, reason: 'already_equipped', message: 'このジェムはすでに装着中です' };
    }
    if (meta.equippedGems.length >= meta.gemSlotsUnlocked) {
      return { ok: false, reason: 'slots_full', message: `ジェム枠が満杯です（${meta.gemSlotsUnlocked}枠）` };
    }
    const owned = meta.gemStock && meta.gemStock[gemId] > 0 ? 1 : 0;
    if (owned <= 0) {
      return { ok: false, reason: 'no_stock', message: '未入手のジェムです' };
    }
    meta.equippedGems.push(gemId);
    return { ok: true, gemId, equippedGems: [...meta.equippedGems] };
  }

  function unequipGem(meta, slotIdx) {
    if (!meta || !Array.isArray(meta.equippedGems)) return false;
    if (slotIdx < 0 || slotIdx >= meta.equippedGems.length) return false;
    meta.equippedGems.splice(slotIdx, 1);
    return true;
  }

  function toggleComplication(meta, compId) {
    if (!meta || !Data.GRAND_COMPLICATION_MAP || !Data.GRAND_COMPLICATION_MAP[compId]) {
      return { ok: false, reason: 'invalid' };
    }
    if (!areGrandComplicationsUnlocked(meta)) {
      return { ok: false, reason: 'locked', message: 'ギミック戦を累計10回クリアして三大機構を解放しよう' };
    }
    if (!meta.complicationsEnabled || typeof meta.complicationsEnabled !== 'object') {
      meta.complicationsEnabled = { minute_repeater: true, perpetual_calendar: true, tourbillon: true };
    }
    meta.complicationsEnabled[compId] = !meta.complicationsEnabled[compId];
    return { ok: true, compId, enabled: meta.complicationsEnabled[compId] };
  }

  function setSelectedMode(meta, mode) {
    if (!meta) return 'normal';
    if (mode === 'ura' && isUraUnlocked(meta)) {
      meta.selectedMode = 'ura';
    } else {
      meta.selectedMode = 'normal';
    }
    return meta.selectedMode;
  }

  function getCardSlotCost(partOrId) {
    const part = typeof partOrId === 'string' ? Data.PART_MAP[partOrId] : partOrId;
    if (!part) return 1;
    return (Data.CARD_SLOT_COST && Data.CARD_SLOT_COST[part.rarity]) || 1;
  }

  function isStarterUsingUrCharmSlot(meta) {
    if (!meta || !Array.isArray(meta.deckSlots)) return false;
    return meta.deckSlots.some((s) => s && s.partId && Data.PART_MAP[s.partId] && Data.PART_MAP[s.partId].rarity === 'UR');
  }

  function getMaxEquippedCharms(meta) {
    const base = Data.SHATEKI_CONFIG.maxEquippedCharms || 2;
    return Math.max(0, base - (isStarterUsingUrCharmSlot(meta) ? 1 : 0));
  }

  function getStarterSlotLimit(meta) {
    const base = Data.SHATEKI_CONFIG.baseStarterSlots || 3;
    return isStarterUsingUrCharmSlot(meta) ? base + 1 : base;
  }

  function getUsedStarterSlotCost(meta) {
    if (!meta || !Array.isArray(meta.deckSlots)) return 0;
    let sum = 0;
    for (const s of meta.deckSlots) {
      if (s && s.partId && Data.PART_MAP[s.partId]) {
        sum += getCardSlotCost(s.partId);
      }
    }
    return sum;
  }

  function getStageQuota(stageNum, run = null) {
    const bareHand = Boolean(run) && !Object.values(run.parts || {}).some((lv) => lv > 0);
    const list = (bareHand && Data.BARE_HAND_QUOTAS) || Data.STAGE_QUOTAS || [100, 220, 380, 600, 900, 1250, 1650, 2100, 2600, 3100];
    const idx = clamp((Number(stageNum) || 1) - 1, 0, list.length - 1);
    return list[idx];
  }

  function computeTopScoredSum(scores, cap = Data.SHATEKI_CONFIG.maxScoredStopsPerStage || 5) {
    if (!Array.isArray(scores) || scores.length === 0) return 0;
    return [...scores]
      .sort((a, b) => b - a)
      .slice(0, cap)
      .reduce((sum, v) => sum + (Number(v) || 0), 0);
  }

  // Small always-on OK-window / pull bonuses, listed in Data.CARD_PASSIVES (seconds, not scaled by level).
  function getCardPassives(run) {
    const sum = { ok: 0, pull: 0, early: 0, late: 0 };
    for (const [id, p] of Object.entries(Data.CARD_PASSIVES || {})) {
      if (!hasPart(run, id)) continue;
      for (const k of Object.keys(sum)) sum[k] += p[k] || 0;
    }
    return sum;
  }

  // The first two stops of a stage: where the opening (green) build does its work.
  function isOpeningShot(run) {
    return !run || (run.stageTriesUsed || 0) < 2;
  }

  // Opening momentum: the first stop of the stage landed (or is landing right now).
  function hasOpeningMomentum(run) {
    if (!run) return false;
    return run.stageOpeningHit === true || (run.stageOpeningHit == null && !(run.stageTriesUsed > 0));
  }

  // Number of different colours among the equipped cards (0-5).
  function getEquippedColorCount(run) {
    return Object.values(getArchetypeCounts(run && run.parts)).filter((n) => n > 0).length;
  }

  // Free slots counted by 身軽の心得 (0-4, and 0 without the card).
  function getLightLoadSlots(run) {
    if (!run || !hasPart(run, 'eco_light_load')) return 0;
    return clamp(getRunSlotCapacity(run) - getRunUsedSlots(run), 0, 4);
  }

  function getComboDoublingMult(round, comboStepIndex, run = null) {
    const step = Math.max(0, Math.floor(Number(comboStepIndex) || 0));
    const drainLv = run ? getDemeritLevel(run, 'cur_combo_drain') : 0;
    const maxExp = Math.max(2, 4 - drainLv); // Normally 4 (x16); curse Lv1 -> 3 (x8), Lv2 -> 2 (x4)
    // 🟢UR 黎明の王冠: every stage starts one combo step ahead.
    const headStart = run && hasPart(run, 'eco_dawn_crown') ? 1 : 0;
    // STAGE 8..10: 6th+ consecutive hit stays at maxExp (allows replacing 1st x1 hit via top-5 scoring!)
    // STAGE 1..7: 5 consecutive hits is the cap; 6th hit resets to x1!
    if ((Number(round) || 1) >= 8) {
      return Math.pow(2, Math.min(maxExp, step + headStart));
    }
    return Math.pow(2, Math.min(maxExp, (step % 5) + headStart));
  }

  function getNextComboMult(run) {
    const combo = (run && run.stageCombo) || 0;
    const round = (run && run.round) || 1;
    return getComboDoublingMult(round, combo, run);
  }

  function getRunSlotCapacity(run) {
    if (!run) return (Data.SHATEKI_CONFIG.baseStarterSlots || 3) + (Data.SHATEKI_CONFIG.runBonusSlots || 3);
    if (run.slotCapacity) return run.slotCapacity;
    const startBase = Data.SHATEKI_CONFIG.baseStarterSlots || 3;
    const bonus = Data.SHATEKI_CONFIG.runBonusSlots || 3;
    return (run.urCharmPledged ? startBase + 1 : startBase) + bonus;
  }

  function getRunUsedSlots(run) {
    if (!run || !run.parts) return 0;
    let sum = 0;
    for (const [id, lv] of Object.entries(run.parts)) {
      if (lv > 0 && Data.PART_MAP[id]) sum += getCardSlotCost(id);
    }
    return sum;
  }

  function canFitCardInRun(run, partId) {
    if (!run || !Data.PART_MAP[partId]) return false;
    // Leveling up an already-equipped card costs 0 extra slots!
    if (getPartLevel(run, partId) > 0) return true;
    return getRunUsedSlots(run) + getCardSlotCost(partId) <= getRunSlotCapacity(run);
  }

  function getInitialLivesForMeta(meta) {
    let lives = Data.SHATEKI_CONFIG.initialLives || 3;
    if (meta && Array.isArray(meta.unlockedMilestones)) {
      for (const m of Data.UNLOCK_MILESTONES) {
        if (m.bonusInitialLives && meta.unlockedMilestones.includes(m.id)) {
          lives += m.bonusInitialLives;
        }
      }
    }
    return Math.min(Data.SHATEKI_CONFIG.maxLives, lives);
  }

  function getUnlockedSleeveCounts(meta) {
    let guard = 0;
    let gold = 0;
    let gold_guard = 0;
    if (meta && Array.isArray(meta.unlockedMilestones)) {
      for (const m of Data.UNLOCK_MILESTONES) {
        if (!meta.unlockedMilestones.includes(m.id)) continue;
        if (m.guardSleeves) guard = Math.max(guard, m.guardSleeves);
        if (m.goldSleeves) gold = Math.max(gold, m.goldSleeves);
        if (m.goldGuardSleeves) gold_guard = Math.max(gold_guard, m.goldGuardSleeves);
      }
    }
    return { guard, gold, gold_guard };
  }

  function getUsedSleeveCounts(meta) {
    const used = { guard: 0, gold: 0, gold_guard: 0 };
    if (!meta || !Array.isArray(meta.deckSlots)) return used;
    for (const s of meta.deckSlots) {
      if (s && s.sleeve && used[s.sleeve] !== undefined) {
        used[s.sleeve] += 1;
      }
    }
    return used;
  }

  function getOriginalStockCount(meta, partId) {
    if (!meta || !meta.stock) return 0;
    return Math.max(0, Math.floor(meta.stock[partId] || 0));
  }

  function getClonedStockCount(meta, partId) {
    if (!meta || !meta.clonedStock) return 0;
    return Math.max(0, Math.floor(meta.clonedStock[partId] || 0));
  }

  function getStockCount(meta, partId) {
    return getOriginalStockCount(meta, partId) + getClonedStockCount(meta, partId);
  }

  function getTotalStockCount(meta) {
    const orig = meta && meta.stock
      ? Object.values(meta.stock).reduce((sum, n) => sum + Math.max(0, Math.floor(n || 0)), 0)
      : 0;
    const cloned = meta && meta.clonedStock
      ? Object.values(meta.clonedStock).reduce((sum, n) => sum + Math.max(0, Math.floor(n || 0)), 0)
      : 0;
    return orig + cloned;
  }

  function consumeOneCardFromStock(meta, partId, { preferCloned = true } = {}) {
    if (!meta || !partId) return null;
    const cCnt = getClonedStockCount(meta, partId);
    const oCnt = getOriginalStockCount(meta, partId);
    if (preferCloned && cCnt > 0) {
      meta.clonedStock[partId] = cCnt - 1;
      if (meta.clonedStock[partId] <= 0) delete meta.clonedStock[partId];
      return 'cloned';
    }
    if (oCnt > 0) {
      meta.stock[partId] = oCnt - 1;
      if (meta.stock[partId] <= 0) delete meta.stock[partId];
      return 'original';
    }
    if (!preferCloned && cCnt > 0) {
      meta.clonedStock[partId] = cCnt - 1;
      if (meta.clonedStock[partId] <= 0) delete meta.clonedStock[partId];
      return 'cloned';
    }
    return null;
  }

  function getEquippedCountInDeck(meta, partId) {
    if (!meta || !Array.isArray(meta.deckSlots)) return 0;
    let c = 0;
    for (const s of meta.deckSlots) {
      if (s && s.partId === partId) c++;
    }
    return c;
  }

  const CARD_DISMANTLE_PT = { R: 10, SR: 22, SSR: 45, UR: 90 };

  function canCarryInStarterDeck(partOrId) {
    const part = typeof partOrId === 'string' ? Data.PART_MAP[partOrId] : partOrId;
    return Boolean(part);
  }

  function getStockDraftBoostPct(meta, partOrId) {
    const part = typeof partOrId === 'string' ? Data.PART_MAP[partOrId] : partOrId;
    if (!part || (part.rarity !== 'SSR' && part.rarity !== 'UR')) return 0;
    const cnt = getStockCount(meta, part.id);
    return cnt > 0 ? Math.min(30, cnt * 10) : 0;
  }

  function dismantleStockCard(meta, partId) {
    const part = Data.PART_MAP[partId];
    if (!part) return { ok: false, reason: 'invalid' };
    syncStarterDeckWithStock(meta);
    const avail = getStockCount(meta, partId);
    const equipped = getEquippedCountInDeck(meta, partId);
    if (avail <= equipped) {
      return { ok: false, reason: 'in_use', message: '持ち込み中のカードは分解できません' };
    }
    // Consume cloned copies first so precious Original master cards stay protected!
    const consumedSource = consumeOneCardFromStock(meta, partId, { preferCloned: true });
    if (!consumedSource) return { ok: false, reason: 'no_stock' };
    const ptGained = CARD_DISMANTLE_PT[part.rarity] || 15;
    awardMetaPoints(meta, ptGained);
    pruneOrphanedForgedCards(meta);
    return { ok: true, ptGained, consumedSource, remaining: getStockCount(meta, partId) };
  }

  function getCardBaseCooldown(partOrId) {
    const part = typeof partOrId === 'string' ? Data.PART_MAP[partOrId] : partOrId;
    if (!part) return 1;
    const map = Data.CARD_COOLDOWN_BY_RARITY || { R: 1, SR: 2, SSR: 2, UR: 3 };
    return Math.max(0, Number(map[part.rarity] ?? 1));
  }

  function getCardCooldownRemaining(meta, partId) {
    if (!meta || !meta.cardCooldowns || !partId) return 0;
    return Math.max(0, Math.floor(Number(meta.cardCooldowns[partId]) || 0));
  }

  function getEffectiveCardCooldown(meta, partOrId, sleeveType = null) {
    const sleeveDef = sleeveType && Data.SLEEVE_TYPES ? Data.SLEEVE_TYPES[sleeveType] : null;
    if (sleeveDef && sleeveDef.ignoresCooldown) return 0;
    return getCardBaseCooldown(partOrId);
  }

  function hasEmptyGoldGuardSlot(meta) {
    if (!meta || !Array.isArray(meta.deckSlots)) return false;
    return meta.deckSlots.some(
      (s) => s && !s.partId && s.sleeve && Data.SLEEVE_TYPES[s.sleeve] && Data.SLEEVE_TYPES[s.sleeve].ignoresCooldown
    );
  }

  function completeRunCooldowns(run, meta) {
    if (!meta) return { recoveredIds: [], cooledIds: [], grantedFreeRefresh: false };
    if (run && run.cooldownsCompleted) return { recoveredIds: [], cooledIds: [], grantedFreeRefresh: false };
    if (!meta.cardCooldowns || typeof meta.cardCooldowns !== 'object') meta.cardCooldowns = {};

    const idsToTick =
      run && Array.isArray(run.priorCoolingIds)
        ? run.priorCoolingIds
        : Object.keys(meta.cardCooldowns);

    const recoveredIds = [];
    for (const pid of idsToTick) {
      const cur = Math.max(0, Math.floor(Number(meta.cardCooldowns[pid]) || 0));
      if (cur <= 0) {
        delete meta.cardCooldowns[pid];
        continue;
      }
      const next = cur - 1;
      if (next <= 0) {
        delete meta.cardCooldowns[pid];
        recoveredIds.push(pid);
      } else {
        meta.cardCooldowns[pid] = next;
      }
    }

    // Cooldowns ONLY trigger when clearing STAGE 10 (Victory), so failed runs keep familiar builds retryable!
    const cooledIds = [];
    if (run && run.victory && run.deckConsumed !== false && Array.isArray(run.carriedIn)) {
      for (const entry of run.carriedIn) {
        const pid = entry && entry.partId;
        if (!pid || !Data.PART_MAP[pid]) continue;
        const sleeveDef = entry.sleeve && Data.SLEEVE_TYPES ? Data.SLEEVE_TYPES[entry.sleeve] : null;
        if (sleeveDef && sleeveDef.ignoresCooldown) continue;
        const cd = getCardBaseCooldown(pid);
        if (cd > 0) {
          meta.cardCooldowns[pid] = Math.max(Number(meta.cardCooldowns[pid]) || 0, cd);
          if (!cooledIds.includes(pid)) cooledIds.push(pid);
        }
      }
    }

    meta.freeTitleRefresh = true;
    if (run) run.cooldownsCompleted = true;
    syncStarterDeckWithStock(meta);
    return { recoveredIds, cooledIds, grantedFreeRefresh: true };
  }

  function syncStarterDeckWithStock(meta) {
    const baseCap = Data.SHATEKI_CONFIG.baseStarterSlots || 3; // 3 starter slots (up to 3 card holders)
    const holderCount = baseCap;
    const unlockedSleeves = getUnlockedSleeveCounts(meta);
    const sleeveUsed = { guard: 0, gold: 0, gold_guard: 0 };
    const cardUsed = {};
    const equippedCharmsCount = Array.isArray(meta.equippedCharms) ? meta.equippedCharms.length : 0;
    const maxCharms = Data.SHATEKI_CONFIG.maxEquippedCharms || 2;
    const canPledgeCharmForUr = equippedCharmsCount < maxCharms;

    if (!Array.isArray(meta.deckSlots)) {
      meta.deckSlots = [];
      if (Array.isArray(meta.starterDeck)) {
        for (const pid of meta.starterDeck) {
          meta.deckSlots.push({ partId: pid, sleeve: null });
        }
      }
    }

    let usedCost = 0;
    let hasUr = false;
    const nextSlots = [];

    for (let i = 0; i < holderCount; i++) {
      const raw = meta.deckSlots[i] || { partId: null, sleeve: null };
      let sleeve = raw.sleeve && Data.SLEEVE_TYPES[raw.sleeve] ? raw.sleeve : null;
      if (sleeve) {
        if (sleeveUsed[sleeve] < unlockedSleeves[sleeve]) {
          sleeveUsed[sleeve] += 1;
        } else {
          sleeve = null;
        }
      }

      const sleeveDef = sleeve ? Data.SLEEVE_TYPES[sleeve] : null;
      let partId = raw.partId && Data.PART_MAP[raw.partId] ? raw.partId : null;
      if (partId) {
        const part = Data.PART_MAP[partId];
        const cost = getCardSlotCost(part);
        const stockAvail = getStockCount(meta, partId);
        const cur = cardUsed[partId] || 0;
        const blockedByCooldown =
          getCardCooldownRemaining(meta, partId) > 0 && !(sleeveDef && sleeveDef.ignoresCooldown);
        let fits = false;
        if (!blockedByCooldown && cur < stockAvail && cur < part.maxLv) {
          if (part.rarity === 'UR') {
            fits = !hasUr && usedCost === 0 && canPledgeCharmForUr;
          } else {
            fits = !hasUr && usedCost + cost <= baseCap;
          }
        }
        if (fits) {
          cardUsed[partId] = cur + 1;
          usedCost += cost;
          if (part.rarity === 'UR') hasUr = true;
        } else {
          partId = null;
        }
      }

      nextSlots.push({ partId, sleeve });
    }

    meta.deckSlots = nextSlots;
    meta.starterDeck = nextSlots.filter((s) => s.partId).map((s) => s.partId);
    return meta.starterDeck;
  }

  function syncEquippedCharms(meta) {
    if (!Array.isArray(meta.charmBox)) meta.charmBox = [];
    if (!Array.isArray(meta.equippedCharms)) meta.equippedCharms = [];
    const byUid = new Map(meta.charmBox.map((c) => [c.uid, c]));
    const maxCharms = getMaxEquippedCharms(meta);
    const seen = new Set();
    const clean = [];
    for (const eq of meta.equippedCharms) {
      if (!eq || !byUid.has(eq.uid) || seen.has(eq.uid)) continue;
      if (clean.length >= maxCharms) break;
      seen.add(eq.uid);
      const deg = ((Number(eq.angleDeg) || 0) % 360 + 360) % 360;
      clean.push({ uid: eq.uid, angleDeg: Math.round(deg) });
    }
    meta.equippedCharms = clean;
    return clean;
  }

  function normalizeMeta(raw) {
    purgeDynamicForgedFromPartMap();
    const base = createDefaultMeta();
    if (!raw || typeof raw !== 'object') return base;

    // 0) Hydrate saved Counterfeit Chimera Cards into Data.PART_MAP BEFORE validating stock/deck/recycler!
    const forgedCards = [];
    const seenForgedIds = new Set();
    if (Array.isArray(raw.forgedCards)) {
      for (const rawFc of raw.forgedCards) {
        const serialized = serializeForgedCardSpec(rawFc);
        if (!serialized || seenForgedIds.has(serialized.id)) continue;
        seenForgedIds.add(serialized.id);
        hydrateForgedCard(serialized);
        forgedCards.push(serialized);
      }
    }

    const unlockedMilestones = Array.isArray(raw.unlockedMilestones)
      ? Array.from(new Set(raw.unlockedMilestones))
      : [];

    const unlockedSet = new Set(base.unlockedParts);
    if (Array.isArray(raw.unlockedParts)) {
      for (const id of raw.unlockedParts) {
        if (Data.PART_MAP[id]) unlockedSet.add(id);
      }
    }
    for (const mId of unlockedMilestones) {
      const m = Data.UNLOCK_MILESTONES.find((x) => x.id === mId);
      if (m && m.unlockParts) {
        for (const pid of m.unlockParts) unlockedSet.add(pid);
      }
    }

    const stock = {};
    if (raw.stock && typeof raw.stock === 'object') {
      for (const [id, count] of Object.entries(raw.stock)) {
        if (Data.PART_MAP[id] && Number(count) > 0) {
          stock[id] = Math.floor(Number(count));
        }
      }
    }

    const clonedStock = {};
    if (raw.clonedStock && typeof raw.clonedStock === 'object') {
      for (const [id, count] of Object.entries(raw.clonedStock)) {
        if (Data.PART_MAP[id] && Number(count) > 0) {
          clonedStock[id] = Math.floor(Number(count));
        }
      }
    }

    const cardCooldowns = {};
    if (raw.cardCooldowns && typeof raw.cardCooldowns === 'object') {
      for (const [id, rem] of Object.entries(raw.cardCooldowns)) {
        if (Data.PART_MAP[id] && Number(rem) > 0) {
          cardCooldowns[id] = clamp(Math.floor(Number(rem)), 1, 10);
        }
      }
    }

    const charmBox = [];
    if (Array.isArray(raw.charmBox)) {
      for (const c of raw.charmBox) {
        if (c && c.uid && Data.CHARM_TEMPLATE_MAP[c.templateId] && Array.isArray(c.stats)) {
          charmBox.push({
            uid: String(c.uid),
            templateId: c.templateId,
            rarity: Data.RARITY[c.rarity] ? c.rarity : 'R',
            name: String(c.name || Data.CHARM_TEMPLATE_MAP[c.templateId].name),
            stats: c.stats.filter((s) => s && Data.CHARM_STAT_DEFS[s.type] && Number(s.value) > 0),
          });
        }
      }
    }

    let deckSlots = null;
    if (Array.isArray(raw.deckSlots)) {
      deckSlots = raw.deckSlots.map((s) => ({
        partId: s && s.partId ? s.partId : null,
        sleeve: s && s.sleeve ? s.sleeve : null,
      }));
    } else if (Array.isArray(raw.starterDeck)) {
      deckSlots = raw.starterDeck.map((pid) => ({ partId: pid, sleeve: null }));
    }

    const gemStock = {};
    if (raw.gemStock && typeof raw.gemStock === 'object') {
      for (const [gid, cnt] of Object.entries(raw.gemStock)) {
        if (Data.GEM_MAP && Data.GEM_MAP[gid] && Number(cnt) > 0) {
          gemStock[gid] = 1;
        }
      }
    }

    const compRaw = raw.complicationsEnabled && typeof raw.complicationsEnabled === 'object' ? raw.complicationsEnabled : {};
    const complicationsEnabled = {
      minute_repeater: compRaw.minute_repeater !== undefined ? Boolean(compRaw.minute_repeater) : true,
      perpetual_calendar: compRaw.perpetual_calendar !== undefined ? Boolean(compRaw.perpetual_calendar) : true,
      tourbillon: compRaw.tourbillon !== undefined ? Boolean(compRaw.tourbillon) : true,
    };

    const meta = {
      points: Math.max(0, Math.floor(Number(raw.points) || 0)),
      recyclePoints: Math.max(0, Math.floor(Number(raw.recyclePoints) || 0)),
      balls: Math.max(0, Math.floor(Number(raw.balls) || 0)),
      freeTickets: Math.max(0, Math.floor(Number(raw.freeTickets) || 0)),
      totalShatekiHits: Math.max(0, Math.floor(Number(raw.totalShatekiHits) || 0)),
      totalShotsFired: Math.max(0, Math.floor(Number(raw.totalShotsFired) || 0)),
      unlockedMilestones,
      unlockedParts: Array.from(unlockedSet),
      forgedCards,
      stock,
      clonedStock,
      cardCooldowns,
      freeTitleRefresh: Boolean(raw.freeTitleRefresh),
      bombReadyAt: Math.max(0, Math.floor(Number(raw.bombReadyAt) || 0)),
      cloneCompany: normalizeCloneCompany(raw.cloneCompany),
      deckSlots: deckSlots || [],
      starterDeck: [],
      charmBox,
      equippedCharms: Array.isArray(raw.equippedCharms) ? [...raw.equippedCharms] : [],
      bestStreak: Number(raw.bestStreak) || 0,
      totalJust: Number(raw.totalJust) || 0,
      bestErrorMs: raw.bestErrorMs === null || raw.bestErrorMs === undefined ? null : Number(raw.bestErrorMs),
      totalRuns: Number(raw.totalRuns) || 0,
      uraUnlocked: Boolean(raw.uraUnlocked) || unlockedMilestones.includes('u_ura_unlock') || (Number(raw.bestStreak) || 0) >= 10,
      selectedMode: raw.selectedMode === 'ura' ? 'ura' : 'normal',
      uraBestStage: Math.max(0, Math.floor(Number(raw.uraBestStage) || 0)),
      gimmickClears: Math.max(0, Math.floor(Number(raw.gimmickClears) || 0)),
      complicationsUnlocked: Boolean(raw.complicationsUnlocked) || unlockedMilestones.includes('u_grand_complications'),
      complicationsEnabled,
      gemSlotsUnlocked: clamp(Math.floor(Number(raw.gemSlotsUnlocked) || 0), 0, (Data.URA_CONFIG && Data.URA_CONFIG.maxGemSlots) || 3),
      gemStock,
      equippedGems: Array.isArray(raw.equippedGems) ? [...raw.equippedGems] : [],
      nextRunConditionId:
        raw.nextRunConditionId && Data.RUN_CONDITION_MAP && Data.RUN_CONDITION_MAP[raw.nextRunConditionId]
          ? raw.nextRunConditionId
          : 'calm',
      analytics: normalizeAnalytics(raw.analytics),
      funStats: normalizeFunStats(raw.funStats),
      story: normalizeStoryState(raw.story),
      daily: raw.daily && typeof raw.daily === 'object' ? { ...raw.daily } : null,
    };

    // Retroactively grant any milestones already earned by bestStreak / totalJust / bestErrorMs!
    evaluateUnlocks(null, meta);
    if (
      isCardCloneUnlocked(meta) &&
      meta.cloneCompany &&
      !meta.cloneCompany.forgerRevealed &&
      (meta.recyclePoints || 0) >= ((Data.CLONE_COMPANY_CONFIG && Data.CLONE_COMPANY_CONFIG.forgerRevealRp) || 60)
    ) {
      meta.cloneCompany.forgerRevealed = true;
    }
    if (!isUraUnlocked(meta)) meta.selectedMode = 'normal';
    syncStarterDeckWithStock(meta);
    syncEquippedCharms(meta);
    syncEquippedGems(meta);
    pruneOrphanedForgedCards(meta);
    return meta;
  }

  function pruneOrphanedForgedCards(meta) {
    if (!meta || !Array.isArray(meta.forgedCards)) return;
    const referenced = new Set();
    for (const [id, cnt] of Object.entries(meta.stock || {})) {
      if (cnt > 0 && id.startsWith('forged_')) referenced.add(id);
    }
    for (const [id, cnt] of Object.entries(meta.clonedStock || {})) {
      if (cnt > 0 && id.startsWith('forged_')) referenced.add(id);
    }
    for (const [id, cd] of Object.entries(meta.cardCooldowns || {})) {
      if (cd > 0 && id.startsWith('forged_')) referenced.add(id);
    }
    for (const s of meta.deckSlots || []) {
      if (s && s.partId && s.partId.startsWith('forged_')) referenced.add(s.partId);
    }
    if (meta.cloneCompany) {
      for (const rj of meta.cloneCompany.recycleJobs || []) {
        if (rj && rj.partId && rj.partId.startsWith('forged_')) referenced.add(rj.partId);
      }
      for (const rs of meta.cloneCompany.recycleSleeves || []) {
        if (rs && rs.partId && rs.partId.startsWith('forged_')) referenced.add(rs.partId);
      }
    }
    const kept = [];
    for (const fc of meta.forgedCards) {
      if (fc && referenced.has(fc.id)) {
        kept.push(fc);
      } else if (fc && fc.id && Data.PART_MAP[fc.id]) {
        delete Data.PART_MAP[fc.id];
      }
    }
    meta.forgedCards = kept;
  }

  function equipStockCardToDeck(meta, partId, preferredSlotIdx = null) {
    syncStarterDeckWithStock(meta);
    syncEquippedCharms(meta);
    const part = Data.PART_MAP[partId];
    if (!part) return { ok: false, reason: 'invalid' };

    const inStock = getStockCount(meta, partId);
    const equipped = getEquippedCountInDeck(meta, partId);
    if (equipped >= inStock) {
      return { ok: false, reason: 'no_stock', message: '在庫が足りません（射的で景品を落とそう！）' };
    }
    if (equipped >= part.maxLv) {
      return { ok: false, reason: 'max_lv', message: `このカードは最大 Lv.${part.maxLv} まで持ち込めます` };
    }

    const baseCap = Data.SHATEKI_CONFIG.baseStarterSlots || 3;
    const cost = getCardSlotCost(part);
    const usedCost = getUsedStarterSlotCost(meta);
    const hasUr = isStarterUsingUrCharmSlot(meta);

    if (part.rarity === 'UR') {
      const maxCharms = Data.SHATEKI_CONFIG.maxEquippedCharms || 2;
      if ((meta.equippedCharms || []).length >= maxCharms) {
        return {
          ok: false,
          reason: 'need_charm_slot',
          message: 'UR(4枠)を初期枠に持ち込むにはリューズキャップ枠を1枠空けてください！',
        };
      }
      if (usedCost > 0) {
        return {
          ok: false,
          reason: 'slots_full',
          message: 'UR(4枠)をセットするには他の初期カードを解除してください（計4枠必要）',
        };
      }
    } else if (hasUr || usedCost + cost > baseCap) {
      return {
        ok: false,
        reason: 'slots_full',
        message: hasUr
          ? 'UR(4枠)で初期枠がいっぱいです'
          : `初期スロット不足（必要 ${cost}枠 / 残り ${Math.max(0, baseCap - usedCost)}枠）`,
      };
    }

    const cd = getCardCooldownRemaining(meta, partId);
    const isEmptyGoldGuard = (idx) => {
      const s = meta.deckSlots[idx];
      return Boolean(
        s &&
          !s.partId &&
          s.sleeve &&
          Data.SLEEVE_TYPES[s.sleeve] &&
          Data.SLEEVE_TYPES[s.sleeve].ignoresCooldown
      );
    };

    let targetIdx = -1;
    if (cd > 0) {
      if (preferredSlotIdx !== null && isEmptyGoldGuard(preferredSlotIdx)) {
        targetIdx = preferredSlotIdx;
      } else {
        targetIdx = meta.deckSlots.findIndex((_, i) => isEmptyGoldGuard(i));
      }
      if (targetIdx === -1) {
        const unlockedGoldGuard = (getUnlockedSleeveCounts(meta).gold_guard || 0) > 0;
        return {
          ok: false,
          reason: 'cooldown',
          cooldown: cd,
          message: unlockedGoldGuard
            ? `⏳ クールタイム中（あと${cd}戦）※👑金ガード枠なら連投OK！`
            : `⏳ クールタイム中（あと${cd}戦 休憩）`,
        };
      }
    } else if (
      preferredSlotIdx !== null &&
      preferredSlotIdx >= 0 &&
      preferredSlotIdx < meta.deckSlots.length &&
      !meta.deckSlots[preferredSlotIdx].partId
    ) {
      targetIdx = preferredSlotIdx;
    } else {
      targetIdx = meta.deckSlots.findIndex((s) => !s.partId);
    }

    if (targetIdx === -1) {
      return { ok: false, reason: 'slots_full', message: '初期スロットがいっぱいです' };
    }

    meta.deckSlots[targetIdx].partId = partId;
    syncStarterDeckWithStock(meta);
    return {
      ok: true,
      slotIndex: targetIdx,
      usedUrCharmSlot: part.rarity === 'UR',
      bypassedCooldownWithGoldGuard: cd > 0,
    };
  }

  function removeDeckSlot(meta, slotIndex) {
    syncStarterDeckWithStock(meta);
    if (slotIndex < 0 || slotIndex >= meta.deckSlots.length) return false;
    meta.deckSlots[slotIndex].partId = null;
    syncStarterDeckWithStock(meta);
    return true;
  }

  function setSlotSleeve(meta, slotIndex, sleeveType) {
    syncStarterDeckWithStock(meta);
    if (slotIndex < 0 || slotIndex >= meta.deckSlots.length) return { ok: false, reason: 'invalid_slot' };
    if (sleeveType === null) {
      meta.deckSlots[slotIndex].sleeve = null;
      syncStarterDeckWithStock(meta);
      return { ok: true, sleeve: null };
    }
    if (!Data.SLEEVE_TYPES[sleeveType]) return { ok: false, reason: 'invalid_sleeve' };

    const unlocked = getUnlockedSleeveCounts(meta)[sleeveType] || 0;
    const usedElsewhere = meta.deckSlots.reduce(
      (sum, s, i) => sum + (i !== slotIndex && s.sleeve === sleeveType ? 1 : 0),
      0
    );
    if (usedElsewhere >= unlocked) {
      return {
        ok: false,
        reason: 'no_sleeve',
        message: `${Data.SLEEVE_TYPES[sleeveType].name}の空きがありません`,
      };
    }
    meta.deckSlots[slotIndex].sleeve = sleeveType;
    syncStarterDeckWithStock(meta);
    return { ok: true, sleeve: sleeveType };
  }

  function cycleSlotSleeve(meta, slotIndex) {
    syncStarterDeckWithStock(meta);
    if (slotIndex < 0 || slotIndex >= meta.deckSlots.length) return { ok: false };
    const unlocked = getUnlockedSleeveCounts(meta);
    const current = meta.deckSlots[slotIndex].sleeve;
    const order = [null, 'guard', 'gold', 'gold_guard'];
    const startIdx = order.indexOf(current);

    for (let step = 1; step <= order.length; step++) {
      const cand = order[(startIdx + step) % order.length];
      if (cand === null) {
        meta.deckSlots[slotIndex].sleeve = null;
        syncStarterDeckWithStock(meta);
        return { ok: true, sleeve: null };
      }
      const usedElsewhere = meta.deckSlots.reduce(
        (sum, s, i) => sum + (i !== slotIndex && s.sleeve === cand ? 1 : 0),
        0
      );
      if (usedElsewhere < (unlocked[cand] || 0)) {
        meta.deckSlots[slotIndex].sleeve = cand;
        syncStarterDeckWithStock(meta);
        return { ok: true, sleeve: cand };
      }
    }
    return { ok: false, message: '3連続クリアでガードスリーブ解放！' };
  }

  function autoFillStarterDeck(meta, preferredArchetype = null) {
    syncStarterDeckWithStock(meta);
    syncEquippedCharms(meta);
    const baseCap = Data.SHATEKI_CONFIG.baseStarterSlots || 3;
    const canUseUr = (meta.equippedCharms || []).length < (Data.SHATEKI_CONFIG.maxEquippedCharms || 2);
    const order = { UR: 4, SSR: 3, SR: 2, R: 1 };
    const isSlotGoldGuard = (s) =>
      Boolean(s && s.sleeve && Data.SLEEVE_TYPES[s.sleeve] && Data.SLEEVE_TYPES[s.sleeve].ignoresCooldown);
    const allIds = new Set([...Object.keys(meta.stock || {}), ...Object.keys(meta.clonedStock || {})]);
    const entries = Array.from(allIds)
      .map((id) => [id, getStockCount(meta, id)])
      .filter(([id, cnt]) => Data.PART_MAP[id] && cnt > 0)
      .map(([id, cnt]) => ({
        part: Data.PART_MAP[id],
        cnt,
        cost: getCardSlotCost(id),
        cooling: getCardCooldownRemaining(meta, id) > 0,
      }))
      .filter((e) => (e.part.rarity === 'UR' ? canUseUr : true))
      .sort((a, b) => {
        if ((a.cooling ? 1 : 0) !== (b.cooling ? 1 : 0)) return (a.cooling ? 1 : 0) - (b.cooling ? 1 : 0);
        if (preferredArchetype) {
          const am = a.part.archetype === preferredArchetype ? 1 : 0;
          const bm = b.part.archetype === preferredArchetype ? 1 : 0;
          if (bm !== am) return bm - am;
        }
        return order[b.part.rarity] - order[a.part.rarity] || b.cnt - a.cnt;
      });

    for (const s of meta.deckSlots) s.partId = null;
    let used = 0;
    for (const e of entries) {
      const targetIdx = e.cooling
        ? meta.deckSlots.findIndex((s) => !s.partId && isSlotGoldGuard(s))
        : meta.deckSlots.findIndex((s) => !s.partId);
      if (targetIdx === -1) continue;
      if (e.part.rarity === 'UR') {
        if (used === 0 && canUseUr) {
          meta.deckSlots[targetIdx].partId = e.part.id;
          used = 4;
          break;
        }
        continue;
      }
      if (used + e.cost <= baseCap) {
        meta.deckSlots[targetIdx].partId = e.part.id;
        used += e.cost;
      }
    }
    syncStarterDeckWithStock(meta);
    return meta.starterDeck;
  }

  // ==================== RANDOM-STAT CHARMS ====================
  function rollRandomCharm({
    rarity = null,
    templateId = null,
    shelfRow = 1,
    rng = Math.random,
    minStatRollRatio = 0,
  } = {}) {
    let finalRarity = rarity;
    if (!finalRarity) {
      const r = rng();
      if (shelfRow === 0) finalRarity = r < 0.28 ? 'UR' : r < 0.78 ? 'SSR' : 'SR';
      else if (shelfRow === 1) finalRarity = r < 0.08 ? 'UR' : r < 0.36 ? 'SSR' : r < 0.82 ? 'SR' : 'R';
      else finalRarity = r < 0.02 ? 'UR' : r < 0.14 ? 'SSR' : r < 0.48 ? 'SR' : 'R';
    }

    const valRng =
      minStatRollRatio > 0
        ? () => clamp(minStatRollRatio + rng() * (1 - minStatRollRatio), 0, 0.999999)
        : rng;

    const tpl =
      (templateId && Data.CHARM_TEMPLATE_MAP[templateId]) ||
      Data.CHARM_TEMPLATES[Math.floor(rng() * Data.CHARM_TEMPLATES.length)];

    const statCount =
      finalRarity === 'UR' ? 3 : finalRarity === 'SSR' ? (rng() < 0.45 ? 3 : 2) : finalRarity === 'SR' ? 2 : 1;

    const allDefs = Object.values(Data.CHARM_STAT_DEFS);
    const eligible = allDefs.filter((d) => Boolean(d.ranges[finalRarity]));

    const stats = [];
    const chosenTypes = new Set();

    const themeDef = Data.CHARM_STAT_DEFS[tpl.themeStat];
    if (themeDef && themeDef.ranges[finalRarity] && (finalRarity === 'UR' || finalRarity === 'SSR' || rng() < 0.65)) {
      const [lo, hi] = themeDef.ranges[finalRarity];
      stats.push({ type: themeDef.type, value: randInt(lo, hi, valRng) });
      chosenTypes.add(themeDef.type);
    }

    let guardLoop = 0;
    while (stats.length < statCount && guardLoop < 30) {
      guardLoop++;
      const pool = eligible.filter((d) => !chosenTypes.has(d.type));
      if (!pool.length) break;
      const pick = pool[Math.floor(rng() * pool.length)];
      if (pick.rareOnly && finalRarity === 'SSR' && rng() > 0.45) continue;
      const [lo, hi] = pick.ranges[finalRarity];
      stats.push({ type: pick.type, value: randInt(lo, hi, valRng) });
      chosenTypes.add(pick.type);
    }

    const prefixes = Data.CHARM_PREFIXES[finalRarity] || ['輝く'];
    const prefix = prefixes[Math.floor(rng() * prefixes.length)];
    const uid = `ch_${Date.now().toString(36)}_${Math.floor(rng() * 1e6).toString(36)}`;

    return {
      uid,
      templateId: tpl.id,
      rarity: finalRarity,
      name: `${prefix}${tpl.name}`,
      stats,
    };
  }

  function formatCharmStat(stat) {
    const def = Data.CHARM_STAT_DEFS[stat.type];
    return def ? def.format(stat.value) : `${stat.type}:${stat.value}`;
  }

  function awardShatekiCharm(meta, opts = {}) {
    const charm =
      opts && opts.uid && Array.isArray(opts.stats)
        ? opts
        : rollRandomCharm(opts);
    if (!Array.isArray(meta.charmBox)) meta.charmBox = [];
    if (!meta.charmBox.some((c) => c && c.uid === charm.uid)) {
      meta.charmBox.unshift(charm);
    }
    meta.totalShatekiHits = (meta.totalShatekiHits || 0) + 1;
    return charm;
  }

  function equipCharm(meta, charmUid, angleDeg = null) {
    syncEquippedCharms(meta);
    const charm = meta.charmBox.find((c) => c.uid === charmUid);
    if (!charm) return { ok: false, reason: 'not_found' };

    const existing = meta.equippedCharms.find((e) => e.uid === charmUid);
    if (existing) {
      if (angleDeg !== null) existing.angleDeg = Math.round(((angleDeg % 360) + 360) % 360);
      return { ok: true, equipped: existing };
    }

    const maxCharms = getMaxEquippedCharms(meta);
    if (meta.equippedCharms.length >= maxCharms) {
      return {
        ok: false,
        reason: 'full',
        message: isStarterUsingUrCharmSlot(meta)
          ? 'UR初期持込でリューズキャップ1枠使用中のため1個までしか装着できません'
          : `リューズキャップは最大${maxCharms}個までしか装着できません`,
      };
    }

    const defaultAngles = [45, 315];
    const deg =
      angleDeg !== null
        ? Math.round(((angleDeg % 360) + 360) % 360)
        : defaultAngles[meta.equippedCharms.length % defaultAngles.length];

    const entry = { uid: charmUid, angleDeg: deg };
    meta.equippedCharms.push(entry);
    return { ok: true, equipped: entry };
  }

  function unequipCharm(meta, charmUid) {
    syncEquippedCharms(meta);
    const before = meta.equippedCharms.length;
    meta.equippedCharms = meta.equippedCharms.filter((e) => e.uid !== charmUid);
    return meta.equippedCharms.length !== before;
  }

  function moveEquippedCharm(meta, charmUid, angleDeg) {
    syncEquippedCharms(meta);
    const entry = meta.equippedCharms.find((e) => e.uid === charmUid);
    if (!entry) return false;
    entry.angleDeg = Math.round(((Number(angleDeg) % 360) + 360) % 360);
    return true;
  }

  function dismantleCharm(meta, charmUid) {
    syncEquippedCharms(meta);
    const idx = meta.charmBox.findIndex((c) => c.uid === charmUid);
    if (idx === -1) return { ok: false };
    const charm = meta.charmBox[idx];
    meta.equippedCharms = meta.equippedCharms.filter((e) => e.uid !== charmUid);
    meta.charmBox.splice(idx, 1);
    const pt = Data.CHARM_DISMANTLE_PT[charm.rarity] || 10;
    meta.points = (meta.points || 0) + pt;
    return { ok: true, charm, ptGained: pt };
  }

  function getCharmSynthesisPreview(meta, uidA, uidB) {
    if (!meta || !uidA || !uidB || uidA === uidB) return { ok: false, reason: 'need_two' };
    syncEquippedCharms(meta);
    const cA = (meta.charmBox || []).find((c) => c.uid === uidA);
    if (!isCharmSynthUnlocked(meta)) {
      return {
        ok: false,
        reason: 'synth_locked',
        message: 'リューズキャップ合成はカード複製会社の「⚗️ 合成装置の研究 Lv.1」で解放されます！',
      };
    }
    const cB = (meta.charmBox || []).find((c) => c.uid === uidB);
    if (!cA || !cB) return { ok: false, reason: 'not_found' };
    const eqSet = new Set((meta.equippedCharms || []).map((e) => e.uid));
    if (eqSet.has(uidA) || eqSet.has(uidB)) {
      return { ok: false, reason: 'equipped', message: '装着中のリューズキャップは合成素材にできません' };
    }

    const order = ['R', 'SR', 'SSR', 'UR'];
    const iA = Math.max(0, order.indexOf(cA.rarity));
    const iB = Math.max(0, order.indexOf(cB.rarity));
    const sameRarity = iA === iB;
    const baseTargetIdx = sameRarity ? Math.min(3, iA + 1) : Math.max(iA, iB);
    const targetRarity = order[baseTargetIdx];
    const rawCost = (Data.CHARM_SYNTH_COST && Data.CHARM_SYNTH_COST[targetRarity]) || 60;
    const synthLv = getCloneResearchLevel(meta, 'synthesizer');
    const synthCfg = (Data.CLONE_COMPANY_CONFIG && Data.CLONE_COMPANY_CONFIG.research && Data.CLONE_COMPANY_CONFIG.research.synthesizer) || {};
    const synthCostMult = (synthCfg.costMults && synthCfg.costMults[synthLv]) || 1.0;
    const synthBonusAdd = (synthCfg.bonusRankUpAddPct && synthCfg.bonusRankUpAddPct[synthLv]) || 0;
    const alchMult = hasUnlockedFeature(meta, 'alchemist_discount') ? 0.75 : 1.0;
    const cost = Math.max(10, Math.round((rawCost * synthCostMult * alchMult) / 5) * 5);
    const canAfford = (meta.points || 0) >= cost;

    return {
      ok: true,
      charmA: cA,
      charmB: cB,
      sameRarity,
      isRankUp: sameRarity && iA < 3,
      isUrReroll: sameRarity && iA === 3,
      bonusRankUpChancePct: !sameRarity && baseTargetIdx < 3 ? Math.min(90, 35 + synthBonusAdd) : 0,
      targetRarity,
      cost,
      canAfford,
    };
  }

  function synthesizeCharms(meta, uidA, uidB, rng = Math.random) {
    const prev = getCharmSynthesisPreview(meta, uidA, uidB);
    if (!prev.ok) return prev;
    if (!prev.canAfford) {
      return { ok: false, reason: 'insufficient_points', cost: prev.cost, message: `PT不足（必要 ${prev.cost}PT）` };
    }

    const order = ['R', 'SR', 'SSR', 'UR'];
    let finalRarity = prev.targetRarity;
    let rankedUp = prev.isRankUp;
    if (!prev.sameRarity && prev.bonusRankUpChancePct > 0 && rng() * 100 < prev.bonusRankUpChancePct) {
      const nextIdx = Math.min(3, order.indexOf(finalRarity) + 1);
      finalRarity = order[nextIdx];
      rankedUp = true;
    }

    meta.points -= prev.cost;
    meta.charmBox = meta.charmBox.filter((c) => c.uid !== uidA && c.uid !== uidB);

    // Choose template from one of the two parents & bias stat values toward upper 60%!
    const templateId = rng() < 0.6 ? prev.charmA.templateId : prev.charmB.templateId;
    const forged = rollRandomCharm({
      rarity: finalRarity,
      templateId,
      shelfRow: 0,
      rng,
      minStatRollRatio: 0.4,
    });

    // Upgrade prefix cleanly to distinguish high-quality forged charms
    if (prev.isUrReroll && !forged.name.startsWith('極・')) {
      forged.name = `極・${forged.name}`;
    }

    meta.charmBox.unshift(forged);
    if (!meta.funStats) meta.funStats = createDefaultFunStats();
    meta.funStats.charmSyntheses = (meta.funStats.charmSyntheses || 0) + 1;
    const newlyUnlocked = evaluateUnlocks(null, meta);

    return {
      ok: true,
      charm: forged,
      costPaid: prev.cost,
      rankedUp,
      finalRarity,
      newlyUnlocked,
    };
  }

  function computeEquippedCharmBonuses(meta) {
    const out = {
      safeWindowSec: 0,
      magnetSec: 0,
      ptPct: 0,
      slowPct: 0,
      justBonusPt: 0,
      shatekiBallChance: 0,
      startRewind: 0,
      startLife: 0,
      charms: [],
    };
    if (!meta || !Array.isArray(meta.equippedCharms) || !Array.isArray(meta.charmBox)) return out;
    const byUid = new Map(meta.charmBox.map((c) => [c.uid, c]));
    for (const eq of meta.equippedCharms) {
      const c = byUid.get(eq.uid);
      if (!c) continue;
      out.charms.push({ charm: c, angleDeg: eq.angleDeg });
      for (const st of c.stats || []) {
        if (st.type === 'safeWindowMs') out.safeWindowSec = round3(out.safeWindowSec + st.value / 1000);
        else if (st.type === 'magnetMs') out.magnetSec = round3(out.magnetSec + st.value / 1000);
        else if (st.type === 'ptPct') out.ptPct += st.value;
        else if (st.type === 'slowPct') out.slowPct += st.value;
        else if (st.type === 'justBonusPt') out.justBonusPt += st.value;
        else if (st.type === 'shatekiBallChance') out.shatekiBallChance = Math.min(90, out.shatekiBallChance + st.value);
        else if (st.type === 'startRewind') out.startRewind += st.value;
        else if (st.type === 'startLife') out.startLife += st.value;
      }
    }
    return out;
  }

  function getUnlockConditionForPart(partId) {
    const m = Data.UNLOCK_MILESTONES.find((x) => x.unlockParts && x.unlockParts.includes(partId));
    return m ? m.conditionText : '初期から解放済み';
  }

  function hasUnlockedFeature(meta, featureId) {
    if (!meta || !Array.isArray(meta.unlockedMilestones)) return false;
    return Data.UNLOCK_MILESTONES.some(
      (m) => m.unlockFeature === featureId && meta.unlockedMilestones.includes(m.id)
    );
  }

  function getMetaRefreshShelfCost(meta) {
    if (meta && meta.freeTitleRefresh) return 0;
    const base = (Data.SHATEKI_CONFIG && Data.SHATEKI_CONFIG.refreshShelfCost) || 30;
    return hasUnlockedFeature(meta, 'shateki_half_refresh') ? Math.max(10, Math.round(base * 0.5)) : base;
  }

  function refreshMetaShatekiShelf(meta) {
    if (!meta) return { ok: false, reason: 'invalid' };
    if (meta.freeTitleRefresh) {
      meta.freeTitleRefresh = false;
      return { ok: true, free: true, costPaid: 0 };
    }
    const cost = getMetaRefreshShelfCost(meta);
    if ((meta.points || 0) < cost) {
      return { ok: false, reason: 'insufficient_points', cost };
    }
    meta.points -= cost;
    return { ok: true, free: false, costPaid: cost };
  }

  function evaluateUnlocks(run, meta) {
    const newlyUnlocked = [];
    for (const m of Data.UNLOCK_MILESTONES) {
      if (meta.unlockedMilestones.includes(m.id)) continue;
      if (m.check(run, meta)) {
        meta.unlockedMilestones.push(m.id);
        if (m.unlockParts) {
          for (const pid of m.unlockParts) {
            if (!meta.unlockedParts.includes(pid)) meta.unlockedParts.push(pid);
          }
        }
        if (m.grantCards) {
          if (!meta.stock) meta.stock = {};
          for (const pid of m.grantCards) {
            if (!Data.PART_MAP[pid]) continue;
            if (!meta.unlockedParts.includes(pid)) meta.unlockedParts.push(pid);
            meta.stock[pid] = (meta.stock[pid] || 0) + 1;
          }
        }
        if (m.grantTickets) {
          meta.freeTickets = (meta.freeTickets || 0) + m.grantTickets;
        }
        if (m.grantAllGems) {
          for (const g of Data.GEMS || []) awardGem(meta, g.id);
        }
        if (m.grantCharm) {
          awardShatekiCharm(meta, {
            rarity: m.grantCharm.rarity || 'UR',
            templateId: m.grantCharm.templateId || 'charm_crown',
            shelfRow: 0,
          });
        }
        if (m.bonusPt) meta.points = (meta.points || 0) + m.bonusPt;
        if (m.unlockFeature === 'ura_mode') meta.uraUnlocked = true;
        if (m.unlockFeature === 'grand_complications') meta.complicationsUnlocked = true;
        newlyUnlocked.push(m);
      }
    }
    syncStarterDeckWithStock(meta);
    syncEquippedGems(meta);
    return newlyUnlocked;
  }

  function rollUraGimmick(prevGimmickId = null, rng = Math.random) {
    const list = Data.URA_GIMMICKS || [];
    if (!list.length) return null;
    // Prevent rare high-difficulty gimmicks (crazy_time / naked) from ever rolling twice in a row!
    const pool = list.map((g) => {
      let w = g.weight;
      if (g.id === prevGimmickId) {
        w = g.id === 'crazy_time' || g.id === 'naked' ? 0 : g.weight * 0.45;
      }
      return { g, w };
    });
    const total = pool.reduce((s, x) => s + x.w, 0);
    let r = rng() * total;
    for (const item of pool) {
      r -= item.w;
      if (r <= 0) return item.g;
    }
    return pool[pool.length - 1].g;
  }

  function recomputeStageScore(run) {
    if (!run) return 0;
    const maxScored = Data.SHATEKI_CONFIG.maxScoredStopsPerStage || 5;
    const hitSum = computeTopScoredSum(run.stageHitScores || [], maxScored);
    const gemBonus = Math.max(0, Math.floor(run.stageGemBonusScore || 0));
    run.stageRawScore = hitSum + gemBonus;
    run.stageSpentScore = Math.max(0, Math.floor(run.stageSpentScore || 0));
    run.stageScore = Math.max(0, run.stageRawScore - run.stageSpentScore);
    return run.stageScore;
  }

  function initStageState(run, stageNum = 1, rng = Math.random) {
    if (!run) return run;
    const clampedStage = clamp(Number(stageNum) || 1, 1, Data.SHATEKI_CONFIG.maxStages || 10);
    run.round = clampedStage;
    run.stageTriesTotal = Math.max(1, run.lives || Data.SHATEKI_CONFIG.initialLives || 3);
    run.stageTriesUsed = 0;
    run.stageCombo = 0;
    run.stageFineChain = 0;
    run.stageOpeningHit = null;
    run.stageHitScores = [];
    run.stageGemBonusScore = 0;
    run.stageRawScore = 0;
    run.stageSpentScore = 0;
    run.stageScore = 0;
    run.stageBonusShotsTaken = 0;
    run.stageChoiceRerolls = 0;
    run.stageCleared = false;
    run.stageQuotaBanked = false;
    run.stageParadigmActive = false;
    run.stageTimeStoneActive = false;
    run.stageAntiGravityActive = false;
    run.nakedNeutralized = false;
    run.nakedNeutralizedReason = null;
    if (run.stats) {
      run.stats.stageJustCount = 0;
      run.stats.stageTimedStops = 0;
      run.stats.stageSignedDeltaSum = 0;
      run.stats.stageAbsErrorSum = 0;
    }

    // Expire any previous stage's one-stage Hangout / Random Event Buff while keeping newly picked buffs for clampedStage!
    if (run.hangoutBuff && run.hangoutBuff.activeForStage && run.hangoutBuff.activeForStage < clampedStage) {
      run.hangoutBuff = null;
    }
    if (run.randomEventBuff && run.randomEventBuff.activeForStage && run.randomEventBuff.activeForStage < clampedStage) {
      run.randomEventBuff = null;
    }
    if (Array.isArray(run.timedEventMods)) {
      run.timedEventMods = run.timedEventMods.filter((t) => t && t.toStage >= clampedStage);
    }
    const evMods = getCombinedEventStageMods(run, clampedStage);
    const hbQuotaMult = evMods.quotaMult || 1.0;

    if (run.mode === 'ura') {
      const prevId = run.uraGimmick ? run.uraGimmick.id : null;
      run.uraGimmick = rollUraGimmick(prevId, rng);
      run.uraOneWingSide =
        run.uraGimmick && run.uraGimmick.id === 'one_wing'
          ? rng() < 0.5
            ? 'early_only'
            : 'late_only'
          : null;
      if (run.uraGimmick && run.uraGimmick.id === 'naked' && run.repeaterNakedShield) {
        run.nakedNeutralized = true;
        run.nakedNeutralizedReason = 'repeater_044_shield';
        run.repeaterNakedShield = false;
      }
      let q = getStageQuota(clampedStage, run) * ((Data.URA_CONFIG && Data.URA_CONFIG.quotaBaseMult) || 1.25) * hbQuotaMult;
      if (run.uraGimmick && run.uraGimmick.id === 'big_point') {
        q *= run.uraGimmick.quotaMult || 1.4;
      }
      const greedyLv = getDemeritLevel(run, 'cur_greedy_quota');
      if (greedyLv > 0) {
        q *= 1 + greedyLv * 0.15;
      }
      run.stageQuota = Math.round(q / 10) * 10;
    } else {
      run.uraGimmick = null;
      run.uraOneWingSide = null;
      let trialQuotaMult = 1.0;
      if (clampedStage > 0 && clampedStage % 5 === 0 && Array.isArray(Data.TRIALS) && Data.TRIALS.length > 0) {
        const tierIdx = Math.floor(clampedStage / 5) - 1;
        const tr = Data.TRIALS[tierIdx % Data.TRIALS.length];
        if (tr && tr.quotaMult) trialQuotaMult = tr.quotaMult;
      }
      const combinedMult = trialQuotaMult * hbQuotaMult;
      const rawQ = getStageQuota(clampedStage, run) * combinedMult;
      run.stageQuota = Math.abs(combinedMult - 1.0) < 0.001 ? getStageQuota(clampedStage, run) : Math.round(rawQ / 10) * 10;
    }
    return run;
  }

  function completeCurrentStage(run, meta = null, rng = Math.random) {
    if (!run) return { ok: false, reason: 'no_run' };
    recomputeStageScore(run);
    if (run.stageScore < run.stageQuota && !run.stageQuotaBanked) {
      return { ok: false, reason: 'below_quota', stageScore: run.stageScore, stageQuota: run.stageQuota };
    }
    const maxStages = run.maxStages || Data.SHATEKI_CONFIG.maxStages || 10;
    const demoCap = run.demoMaxStages ? clamp(Number(run.demoMaxStages), 1, maxStages - 1) : null;
    const remainingTries = Math.max(0, run.stageTriesTotal - run.stageTriesUsed);
    const isVictory = run.round >= maxStages;
    const isDemoVictory = !isVictory && Boolean(demoCap && run.round >= demoCap);
    const isUra = run.mode === 'ura';
    const isGimmickStage = isUra || (run.round > 0 && run.round % 5 === 0);
    let gemEarned = null;
    let gemAutoEquipped = false;
    let forcedShatekiBalls = 0;

    if (!run.stageCleared) {
      run.stageCleared = true;
      run.stagesCleared = (run.stagesCleared || 0) + 1;
      run.streak = (run.streak || 0) + 1;
      if (run.streak > (run.maxStreak || 0)) run.maxStreak = run.streak;
      if (isVictory) run.victory = true;
      if (isDemoVictory) run.demoCleared = true;
      run.lastClearedStageStats = {
        justCount: (run.stats && run.stats.stageJustCount) || 0,
        timedStops: (run.stats && run.stats.stageTimedStops) || 0,
        signedDeltaSum: (run.stats && run.stats.stageSignedDeltaSum) || 0,
        absErrorSum: (run.stats && run.stats.stageAbsErrorSum) || 0,
      };

      if (meta) {
        if (!meta.funStats) meta.funStats = createDefaultFunStats();
        meta.funStats.totalStagesCleared = (meta.funStats.totalStagesCleared || 0) + 1;
        if (isGimmickStage) {
          meta.gimmickClears = (meta.gimmickClears || 0) + 1;
        }
        if (isUra) {
          meta.uraBestStage = Math.max(meta.uraBestStage || 0, run.round);
        }
        if (remainingTries === 0 && run.stageScore - run.stageQuota <= 10) {
          meta.funStats.clutchClears = (meta.funStats.clutchClears || 0) + 1;
        }
        if ((run.carriedIn || []).length === 0 && run.stagesCleared >= 3) {
          meta.funStats.nakedStage3 = (meta.funStats.nakedStage3 || 0) + 1;
        }

        // Ura Mode: earn 1 unowned unique Gem every 2 stages cleared (S2, S4, S6, S8, S10)! (No duplicates!)
        const dropEvery = (Data.URA_CONFIG && Data.URA_CONFIG.gemDropEveryStages) || 2;
        if (isUra && run.round % dropEvery === 0) {
          const aw = awardGem(meta, null, rng);
          if (aw && aw.isNew) {
            gemEarned = aw.gem;
            run.lastGemEarned = aw.gem;
            // If player has an open gem slot in this run, auto-slot it so they can use it immediately!
            const maxSlots = meta.gemSlotsUnlocked || 0;
            if (
              Array.isArray(run.gems) &&
              run.gems.length < maxSlots &&
              !run.gems.some((s) => s && s.id === aw.gem.id)
            ) {
              run.gems.push({ id: aw.gem.id, used: false });
              gemAutoEquipped = true;
            }
          }
        }
        if (isVictory) {
          completeRunCooldowns(run, meta);
        }
        // Settle active Hangout & Random Event clear bonuses (balls / RP / PT) when clearing this stage!
        for (const bNow of [getActiveHangoutBuff(run, run.round), getActiveRandomEventBuff(run, run.round)]) {
          if (!bNow) continue;
          if (bNow.clearBonusBalls > 0) {
            meta.balls = (meta.balls || 0) + bNow.clearBonusBalls;
          }
          if (bNow.clearBonusRp > 0 && isCardCloneUnlocked(meta)) {
            meta.recyclePoints = (meta.recyclePoints || 0) + bNow.clearBonusRp;
          } else if (bNow.clearBonusPt > 0) {
            awardMetaPoints(meta, bNow.clearBonusPt);
          }
        }
      }
      // Hangout & one-stage Random Event buffs apply only to one stage; expire upon stage clear!
      if (run.hangoutBuff && (!run.hangoutBuff.activeForStage || run.hangoutBuff.activeForStage <= run.round)) {
        run.hangoutBuff = null;
      }
      if (run.randomEventBuff && (!run.randomEventBuff.activeForStage || run.randomEventBuff.activeForStage <= run.round)) {
        run.randomEventBuff = null;
      }

      // Ura Mode: instead of 4-choice card draft, force 3..10 balls mandatory Shateki after clearing stages 1..9!
      if (isUra && !isVictory) {
        const minB = (Data.URA_CONFIG && Data.URA_CONFIG.forcedShatekiMinBalls) || 3;
        const maxB = (Data.URA_CONFIG && Data.URA_CONFIG.forcedShatekiMaxBalls) || 10;
        forcedShatekiBalls = randInt(minB, maxB, rng);
        run.forcedShatekiTotalBalls = forcedShatekiBalls;
        run.forcedShatekiBallsLeft = forcedShatekiBalls;
      }
    }

    const isTrialStage = run.round > 0 && run.round % 5 === 0;
    const baseStagePt =
      4 +
      run.round * 2 +
      remainingTries * 2 +
      Math.min(15, Math.floor((run.stageScore || 0) / 150)) +
      (isTrialStage ? 20 : 0) +
      (isVictory ? 120 : 0);
    // Ura Mode showers players with generous permanent Play Points (PT) to fuel Clone Company Research!
    const shatekiPtEarned = isUra
      ? Math.round(
          baseStagePt * 4 +
            run.round * 25 +
            Math.min(120, Math.floor((run.stageScore || 0) / 35)) +
            (isTrialStage ? 150 : 0) +
            (isVictory ? 1200 : 0)
        )
      : Math.round(baseStagePt);
    return {
      ok: true,
      outcome: isVictory ? 'victory' : isDemoVictory ? 'demo_victory' : 'stage_clear',
      isVictory,
      isDemoVictory,
      isUra,
      shatekiPtEarned,
      remainingTries,
      stageScore: run.stageScore,
      stageQuota: run.stageQuota,
      stageTriesLeft: remainingTries,
      gemEarned,
      gemAutoEquipped,
      forcedShatekiBalls,
    };
  }

  // ==================== BONUS SHATEKI (UNLOCKABLE, QUOTA-LINKED & ESCALATING PER STAGE!) ====================
  function isBonusShatekiUnlocked(meta) {
    if (!meta) return false;
    if (Array.isArray(meta.unlockedMilestones) && meta.unlockedMilestones.includes('u_bonus_shateki')) return true;
    if ((meta.bestStreak || 0) >= 2) return true;
    if (meta.funStats && (meta.funStats.totalStagesCleared || 0) >= 3) return true;
    return false;
  }

  function getBonusShatekiVolleyMult(volleysTaken = 0) {
    const n = Math.max(0, Math.floor(volleysTaken || 0));
    return round2(1 + n * 0.8 + n * Math.max(0, n - 1) * 0.2);
  }

  function getBonusBaseCostForQuota(quota, count = 1) {
    const midCfg = Data.SHATEKI_CONFIG.midRunShateki || {};
    const floors = midCfg.shotCosts || { 1: 80, 3: 190, 5: 280, 10: 460 };
    const ratios = midCfg.quotaRatios || { 1: 0.55, 3: 1.3, 5: 1.85, 10: 2.8 };
    const floor = floors[count] || count * 80;
    const ratio = ratios[count] || count * 0.55;
    return Math.max(floor, Math.round(((quota || 90) * ratio) / 10) * 10);
  }

  function getRunShatekiBudget(run, meta = null) {
    const midCfg = Data.SHATEKI_CONFIG.midRunShateki || { refreshCost: 60, refreshQuotaRatio: 0.45 };
    if (!run) {
      const base1 = getBonusBaseCostForQuota(90, 1);
      return {
        currentScore: 0,
        quota: 90,
        triesLeft: 0,
        surplus: 0,
        spendable: 0,
        isQuotaMet: false,
        stageQuotaBanked: false,
        canRiskBelowQuota: false,
        volleysTaken: 0,
        volleyMult: 1,
        refreshCost: midCfg.refreshCost || 60,
        minShotCost: base1,
      };
    }
    recomputeStageScore(run);
    const currentScore = run.stageScore || 0;
    const quota = run.stageQuota || getStageQuota(run.round || 1);
    const triesLeft = Math.max(0, (run.stageTriesTotal || run.lives || 3) - (run.stageTriesUsed || 0));
    const surplus = Math.max(0, currentScore - quota);
    const stageQuotaBanked = Boolean(run.stageQuotaBanked);
    const isQuotaMet = currentScore >= quota || stageQuotaBanked;
    // Once all tries are spent with quota cleared (stageQuotaBanked), ALL earned stage score can be spent on Bonus Shateki!
    const spendable = triesLeft > 0 || stageQuotaBanked ? currentScore : surplus;
    const volleysTaken = Math.max(0, Math.floor(run.stageBonusShotsTaken || 0));
    const volleyMult = getBonusShatekiVolleyMult(volleysTaken);
    const uraCostMult =
      run.mode === 'ura' ? ((Data.URA_CONFIG && Data.URA_CONFIG.uraBonusCostMult) || 1.45) : 1;
    const base1 = getBonusBaseCostForQuota(quota, 1);
    const gamblerMult =
      run.gamblerDiscount || hasUnlockedFeature(meta, 'gambler_discount') ? 0.8 : 1;
    const minShotCost = Math.max(20, Math.round((base1 * volleyMult * uraCostMult * gamblerMult) / 10) * 10);
    const rawRefresh = Math.max(
      midCfg.refreshCost || 60,
      Math.round((quota * (midCfg.refreshQuotaRatio || 0.45) * uraCostMult) / 10) * 10
    );
    const refreshCost =
      run.shatekiHalfRefresh || hasUnlockedFeature(meta, 'shateki_half_refresh')
        ? Math.max(20, Math.round((rawRefresh * 0.5) / 10) * 10)
        : rawRefresh;
    return {
      currentScore,
      quota,
      triesLeft,
      surplus,
      spendable,
      isQuotaMet,
      stageQuotaBanked,
      canRiskBelowQuota: triesLeft > 0 && !stageQuotaBanked,
      volleysTaken,
      volleyMult,
      refreshCost,
      minShotCost,
    };
  }

  function getRunShatekiShotCost(run, meta, count = 1) {
    const mode = getSpreadMode(count);
    const bonusUnlocked = isBonusShatekiUnlocked(meta);
    const unlocked = bonusUnlocked && isSpreadModeUnlocked(meta, mode.count);
    const budget = getRunShatekiBudget(run, meta);
    const baseCost = getBonusBaseCostForQuota(budget.quota, mode.count);
    const uraCostMult =
      run && run.mode === 'ura' ? ((Data.URA_CONFIG && Data.URA_CONFIG.uraBonusCostMult) || 1.45) : 1;
    const gamblerMult = (run && run.gamblerDiscount) || hasUnlockedFeature(meta, 'gambler_discount') ? 0.8 : 1;
    const scoreCost = Math.max(20, Math.round((baseCost * budget.volleyMult * uraCostMult * gamblerMult) / 10) * 10);
    const canAfford = unlocked && budget.spendable >= scoreCost;
    const afterScore = Math.max(0, budget.currentScore - scoreCost);
    const wouldDropBelowQuota = canAfford && !budget.stageQuotaBanked && afterScore < budget.quota;
    return {
      mode,
      count: mode.count,
      baseCost,
      scoreCost,
      volleyNum: budget.volleysTaken + 1,
      volleyMult: budget.volleyMult,
      bonusUnlocked,
      unlocked,
      canAfford,
      spendable: budget.spendable,
      currentScore: budget.currentScore,
      quota: budget.quota,
      triesLeft: budget.triesLeft,
      afterScore,
      wouldDropBelowQuota,
    };
  }

  function payAndConsumeRunShatekiShot(run, meta, count = 1) {
    const info = getRunShatekiShotCost(run, meta, count);
    if (!info.bonusUnlocked) {
      return { ok: false, reason: 'bonus_locked', mode: info.mode };
    }
    if (!info.unlocked) {
      return { ok: false, reason: 'locked', mode: info.mode };
    }
    if (!info.canAfford) {
      return {
        ok: false,
        reason: 'insufficient_score',
        scoreCost: info.scoreCost,
        spendable: info.spendable,
        mode: info.mode,
      };
    }
    run.stageSpentScore = (run.stageSpentScore || 0) + info.scoreCost;
    run.stageBonusShotsTaken = (run.stageBonusShotsTaken || 0) + 1;
    recomputeStageScore(run);
    run.midShatekiShots = (run.midShatekiShots || 0) + info.count;

    const droppedBelowQuota = !run.stageQuotaBanked && run.stageScore < run.stageQuota;
    if (meta) {
      meta.totalShotsFired = (meta.totalShotsFired || 0) + info.count;
      if (!meta.funStats) meta.funStats = createDefaultFunStats();
      if (droppedBelowQuota) meta.funStats.shavedBelowQuota = (meta.funStats.shavedBelowQuota || 0) + 1;
      meta.funStats.maxBonusVolleysInStage = Math.max(
        meta.funStats.maxBonusVolleysInStage || 0,
        run.stageBonusShotsTaken
      );
    }

    return {
      ok: true,
      count: info.count,
      scorePaid: info.scoreCost,
      volleyNum: run.stageBonusShotsTaken,
      stageScore: run.stageScore,
      stageQuota: run.stageQuota,
      isQuotaMet: run.stageScore >= run.stageQuota || Boolean(run.stageQuotaBanked),
      droppedBelowQuota,
      mode: info.mode,
    };
  }

  function refreshRunShatekiShelves(run) {
    const budget = getRunShatekiBudget(run);
    const cost = budget.refreshCost;
    if (!run || budget.spendable < cost) {
      return { ok: false, reason: 'insufficient_score', cost, spendable: budget.spendable };
    }
    run.stageSpentScore = (run.stageSpentScore || 0) + cost;
    recomputeStageScore(run);
    return { ok: true, costPaid: cost, stageScore: run.stageScore };
  }

  function awardInstantRunCard(run, partId) {
    const part = Data.PART_MAP[partId];
    if (!run || !part) return { ok: false, reason: 'invalid' };
    const prevLv = getPartLevel(run, partId);
    const midCfg = Data.SHATEKI_CONFIG.midRunShateki || { maxLvRefundScore: 30 };

    if (prevLv >= part.maxLv) {
      const refund = midCfg.maxLvRefundScore || 30;
      run.stageSpentScore = Math.max(0, (run.stageSpentScore || 0) - refund);
      recomputeStageScore(run);
      run.rewindCharges = (run.rewindCharges || 0) + 1;
      run.midShatekiHits = (run.midShatekiHits || 0) + 1;
      return { ok: true, status: 'max_bonus', part, refundScore: refund, gainedRewind: 1 };
    }

    if (canFitCardInRun(run, partId)) {
      const applied = applyStageChoice(run, partId);
      if (applied && applied.ok) {
        if (!Array.isArray(run.instantPartIds)) run.instantPartIds = [];
        if (prevLv === 0 && !run.instantPartIds.includes(partId)) {
          run.instantPartIds.push(partId);
        }
        run.midShatekiHits = (run.midShatekiHits || 0) + 1;
        return { ok: true, status: 'equipped', part, prevLv, newLv: applied.newLv, isNew: prevLv === 0 };
      }
    }

    if (!Array.isArray(run.pendingInstantCards)) run.pendingInstantCards = [];
    if (!run.pendingInstantCards.includes(partId)) {
      run.pendingInstantCards.push(partId);
    }
    run.midShatekiHits = (run.midShatekiHits || 0) + 1;
    return { ok: true, status: 'needs_swap', part, neededSlots: getCardSlotCost(part) };
  }

  function awardInstantRunCharm(run, { rarity = null, templateId = null, shelfRow = 1, rng = Math.random } = {}) {
    if (!run) return { ok: false, reason: 'no_run' };
    const charm = rollRandomCharm({ rarity, templateId, shelfRow, rng });
    charm.isInstant = true;

    if (!Array.isArray(run.instantCharms)) run.instantCharms = [];
    if (!run.charmBonus) {
      run.charmBonus = computeEquippedCharmBonuses(null);
    }
    if (!Array.isArray(run.charmBonus.charms)) run.charmBonus.charms = [];

    const candidateAngles = [135, 225, 90, 270, 180, 0, 25, 335];
    const usedAngles = new Set(run.charmBonus.charms.map((c) => c.angleDeg));
    const angleDeg =
      candidateAngles.find((deg) => !usedAngles.has(deg)) ?? ((135 + run.instantCharms.length * 47) % 360);

    run.instantCharms.push({ charm, angleDeg });
    const maxVisualTotal = (Data.SHATEKI_CONFIG.maxEquippedCharms || 2) + ((Data.SHATEKI_CONFIG.midRunShateki && Data.SHATEKI_CONFIG.midRunShateki.maxInstantCharms) || 4);
    if (run.charmBonus.charms.length < maxVisualTotal) {
      run.charmBonus.charms.push({ charm, angleDeg });
    }

    for (const st of charm.stats || []) {
      if (st.type === 'safeWindowMs') run.charmBonus.safeWindowSec = round3((run.charmBonus.safeWindowSec || 0) + st.value / 1000);
      else if (st.type === 'magnetMs') run.charmBonus.magnetSec = round3((run.charmBonus.magnetSec || 0) + st.value / 1000);
      else if (st.type === 'ptPct') run.charmBonus.ptPct = (run.charmBonus.ptPct || 0) + st.value;
      else if (st.type === 'slowPct') run.charmBonus.slowPct = (run.charmBonus.slowPct || 0) + st.value;
      else if (st.type === 'justBonusPt') run.charmBonus.justBonusPt = (run.charmBonus.justBonusPt || 0) + st.value;
      else if (st.type === 'shatekiBallChance') {
        run.charmBonus.shatekiBallChance = Math.min(90, (run.charmBonus.shatekiBallChance || 0) + st.value);
      } else if (st.type === 'startRewind') {
        run.charmBonus.startRewind = (run.charmBonus.startRewind || 0) + st.value;
        run.rewindCharges = (run.rewindCharges || 0) + st.value;
      } else if (st.type === 'startLife') {
        run.charmBonus.startLife = (run.charmBonus.startLife || 0) + st.value;
        run.lives = Math.min(Data.SHATEKI_CONFIG.maxLives, (run.lives || 3) + st.value);
        run.stageTriesTotal = Math.max(run.stageTriesTotal || run.lives, run.lives);
      }
    }

    run.midShatekiHits = (run.midShatekiHits || 0) + 1;
    return { ok: true, charm, angleDeg };
  }

  // ==================== RUN START ====================
  function createNewRun(meta = null, { consumeDeck = true, mode = null, demoMaxStages = null, rng = Math.random } = {}) {
    const parts = {};
    const goldParts = {};
    const forgedSpecs = {};
    let rewindCharges = 0;
    const carriedIn = [];
    const initialPartIds = [];
    let guardedCount = 0;
    let goldCount = 0;
    let goldToggleInstruments = 0;
    let urCharmPledged = false;

    const bcfg = getBuildConfig();
    const resolvedDemoCap =
      demoMaxStages !== null && demoMaxStages !== undefined
        ? clamp(Number(demoMaxStages) || 5, 1, 9)
        : bcfg.edition === 'demo'
        ? clamp(Number(bcfg.demoMaxStage) || 5, 1, 9)
        : null;

    const runMode =
      resolvedDemoCap
        ? 'normal'
        : mode === 'ura' || (mode === null && meta && meta.selectedMode === 'ura' && isUraUnlocked(meta))
        ? 'ura'
        : 'normal';

    let priorCoolingIds = [];
    if (meta) {
      syncStarterDeckWithStock(meta);
      syncEquippedCharms(meta);
      syncEquippedGems(meta);
      urCharmPledged = isStarterUsingUrCharmSlot(meta);
    }

    const charmBonus = computeEquippedCharmBonuses(meta);

    if (meta) {
      if (consumeDeck) {
        if (!meta.cardCooldowns || typeof meta.cardCooldowns !== 'object') meta.cardCooldowns = {};
        priorCoolingIds = Object.keys(meta.cardCooldowns).filter((id) => Number(meta.cardCooldowns[id]) > 0);
      }
      for (const slot of meta.deckSlots) {
        const pid = slot.partId;
        if (!pid) continue;
        const avail = getStockCount(meta, pid);
        const part = Data.PART_MAP[pid];
        if (!part || avail <= 0) continue;

        const sleeveDef = slot.sleeve ? Data.SLEEVE_TYPES[slot.sleeve] : null;
        const shouldConsume = consumeDeck && (!sleeveDef || sleeveDef.consumesStock);
        const isGold = Boolean(sleeveDef && sleeveDef.effectMult >= 2);

        if (shouldConsume) {
          // Consume cloned cards first so original master cards are preserved whenever possible!
          consumeOneCardFromStock(meta, pid, { preferCloned: true });
        }
        if (sleeveDef && !sleeveDef.consumesStock) guardedCount += 1;

        parts[pid] = Math.min(part.maxLv, (parts[pid] || 0) + 1);
        if (!initialPartIds.includes(pid)) initialPartIds.push(pid);
        if (isGold) {
          goldParts[pid] = (goldParts[pid] || 0) + 1;
          goldCount += 1;
          if (part.maxLv === 1 && pid !== 'eco_golden_all') goldToggleInstruments += 1;
        }
        if (pid === 'ast_rewind') rewindCharges += isGold ? 2 : 1;
        if (pid === 'eco_golden_all') rewindCharges += isGold ? 2 : 1;
        if (part.isForged) {
          forgedSpecs[pid] = part;
          const tp = (part.chimera && part.chimera.traitParts) || {};
          if ((tp.ast_rewind || 0) >= 0.5) rewindCharges += isGold ? 2 : 1;
          if ((tp.eco_golden_all || 0) >= 0.5) rewindCharges += isGold ? 2 : 1;
        }
        carriedIn.push({ partId: pid, sleeve: slot.sleeve || null });
      }
      if (consumeDeck) {
        syncStarterDeckWithStock(meta);
        pruneOrphanedForgedCards(meta);
      }
    }

    rewindCharges += charmBonus.startRewind;
    if (hasUnlockedFeature(meta, 'survivor_shield')) rewindCharges += 1;
    if (meta && consumeDeck && hasUnlockedFeature(meta, 'shateki_vip')) {
      meta.balls = (meta.balls || 0) + 1;
    }

    const baseLives = getInitialLivesForMeta(meta);
    const startLives = Math.min(Data.SHATEKI_CONFIG.maxLives, baseLives + charmBonus.startLife);
    const extraSlot = hasUnlockedFeature(meta, 'extra_run_slot') ? 1 : 0;
    const slotCapacity =
      (urCharmPledged ? (Data.SHATEKI_CONFIG.baseStarterSlots || 3) + 1 : Data.SHATEKI_CONFIG.baseStarterSlots || 3) +
      (Data.SHATEKI_CONFIG.runBonusSlots || 3) +
      extraSlot;

    const compsUnlocked = areGrandComplicationsUnlocked(meta);
    const complications = {
      minute_repeater: compsUnlocked && Boolean(meta && meta.complicationsEnabled && meta.complicationsEnabled.minute_repeater),
      perpetual_calendar: compsUnlocked && Boolean(meta && meta.complicationsEnabled && meta.complicationsEnabled.perpetual_calendar),
      tourbillon: compsUnlocked && Boolean(meta && meta.complicationsEnabled && meta.complicationsEnabled.tourbillon),
    };

    const gems =
      meta && isUraUnlocked(meta) && Array.isArray(meta.equippedGems)
        ? meta.equippedGems.slice(0, meta.gemSlotsUnlocked || 0).map((gid) => ({ id: gid, used: false }))
        : [];

    // Reset heroine affection hearts to 0 at the start of every new run!
    if (meta) {
      if (!meta.story) meta.story = createDefaultStoryState();
      meta.story.affection = { natsume: 0, rokka: 0, shion: 0 };
    }

    const run = {
      mode: runMode,
      runCondition: null,
      round: 1,
      maxStages: Data.SHATEKI_CONFIG.maxStages || 10,
      demoMaxStages: resolvedDemoCap,
      demoCleared: false,
      victory: false,
      lives: startLives,
      initialLives: startLives,
      lifeStreak: 0,
      streak: 0,
      maxStreak: 0,
      stagesCleared: 0,
      totalStopsInRun: 0,
      runPointsEarned: 0,
      totalScoreEarned: 0,
      rewindCharges,
      parts,
      forgedSpecs,
      everUsedCard: Object.values(parts).some((lv) => lv > 0),
      eventsEnabled: areStoryEventsEnabled(meta),
      affection: { natsume: 0, rokka: 0, shion: 0 },
      lastVisitedChar: null,
      lastClearedStageStats: null,
      demerits: {},
      hangoutBuff: null,
      randomEventBuff: null,
      permanentEventMods: {
        baseScoreDelta: 0,
        scoreMult: 1.0,
        speedMult: 1.0,
        okWindowDelta: 0,
        magnetDelta: 0,
        quotaMult: 1.0,
      },
      seenRandomEventIds: [],
      intermissionMap: null,
      mapEventsOffered: false,
      timedEventMods: [],
      pendingEventChains: [],
      eventsResolved: 0,
      lastEventStage: 0,
      visitedChars: { natsume: 0, rokka: 0, shion: 0 },
      claimedStoryStages: {},
      seenEventIds: [],
      goldParts,
      goldToggleInstruments,
      charmBonus,
      complications,
      gems,
      carriedIn,
      initialPartIds,
      deckConsumed: Boolean(consumeDeck),
      priorCoolingIds,
      cooldownsCompleted: false,
      instantPartIds: [],
      instantCharms: [],
      pendingInstantCards: [],
      midShatekiShots: 0,
      midShatekiHits: 0,
      urCharmPledged,
      slotCapacity,
      gamblerDiscount: hasUnlockedFeature(meta, 'gambler_discount'),
      shatekiHalfRefresh: hasUnlockedFeature(meta, 'shateki_half_refresh'),
      guardedCount,
      goldCount,
      stagePicks: 0,
      runUnlockedMilestones: [],
      stageQuota: getStageQuota(1),
      stageTriesTotal: startLives,
      stageTriesUsed: 0,
      stageCombo: 0,
      stageHitScores: [],
      stageGemBonusScore: 0,
      stageRawScore: 0,
      stageSpentScore: 0,
      stageScore: 0,
      stageBonusShotsTaken: 0,
      stageCleared: false,
      stageQuotaBanked: false,
      uraGimmick: null,
      uraOneWingSide: null,
      nakedNeutralized: false,
      nakedNeutralizedReason: null,
      repeaterNextDouble: false,
      repeaterNextHand: false,
      repeaterNakedShield: false,
      stageParadigmActive: false,
      stageTimeStoneActive: false,
      stageAntiGravityActive: false,
      forcedShatekiTotalBalls: 0,
      forcedShatekiBallsLeft: 0,
      lastGemEarned: null,
      stats: {
        attempts: 0,
        totalAbsError: 0,
        totalSignedDelta: 0,
        timedStops: 0,
        stageJustCount: 0,
        stageTimedStops: 0,
        stageSignedDeltaSum: 0,
        stageAbsErrorSum: 0,
        bestError: null,
        justCount: 0,
        rewindsTriggered: 0,
        livesGained: 0,
        bestSinglePt: 0,
        blindStreak: 0,
        maxBlindStreak: 0,
      },
    };
    return initStageState(run, 1, rng);
  }

  function awardDemeritRunCard(run, demeritId) {
    const curse = Data.DEMERIT_MAP && Data.DEMERIT_MAP[demeritId];
    if (!run || !curse) return { ok: false, reason: 'invalid' };
    if (!run.demerits) run.demerits = {};
    const prevLv = run.demerits[demeritId] || 0;
    const newLv = Math.min(curse.maxLv || 3, prevLv + 1);
    run.demerits[demeritId] = newLv;
    // Bypasses sleeves & slot capacity! If fragile heart, enforce reduced cap right away
    if (demeritId === 'cur_fragile_heart') {
      const cap = getMaxLivesForRun(run);
      run.lives = Math.min(run.lives, cap);
    }
    return { ok: true, curse, prevLv, newLv };
  }

  function consumeForcedShatekiBall(run, count = null) {
    if (!run || run.mode !== 'ura') return { ok: false, reason: 'not_ura' };
    const left = Math.max(0, Math.floor(run.forcedShatekiBallsLeft || 0));
    if (left <= 0) return { ok: false, reason: 'done', ballsLeft: 0 };
    const requested = count === null || count === undefined || count === 'all' ? left : Math.max(1, Math.floor(count));
    const used = Math.min(left, requested);
    run.forcedShatekiBallsLeft = left - used;
    return { ok: true, used, ballsLeft: run.forcedShatekiBallsLeft };
  }

  function activateRunGem(run, gemSlotIdx, meta = null) {
    if (!run || !Array.isArray(run.gems)) return { ok: false, reason: 'no_run' };
    if (isNakedActive(run)) {
      return { ok: false, reason: 'naked_blocked', message: '🚫 ネイキッド中はジェムを使用できません！' };
    }
    const slot = run.gems[gemSlotIdx];
    if (!slot) return { ok: false, reason: 'not_found' };
    if (slot.used) return { ok: false, reason: 'already_used', message: 'このジェムは今回の挑戦ですでに使用済みです' };
    const gem = Data.GEM_MAP && Data.GEM_MAP[slot.id];
    if (!gem) return { ok: false, reason: 'invalid' };

    slot.used = true;
    let message = `${gem.icon} ${gem.name} 発動！`;
    let triggeredStageClear = false;
    let clearResult = null;

    if (gem.id === 'gem_point') {
      run.stageGemBonusScore = (run.stageGemBonusScore || 0) + 1000;
      recomputeStageScore(run);
      message = '💎 ポイントストーン発動！ステージスコア +1,000点！';
      if (run.stageScore >= run.stageQuota && run.round >= (run.demoMaxStages || run.maxStages || 10)) {
        clearResult = completeCurrentStage(run, meta);
        triggeredStageClear = Boolean(clearResult && clearResult.ok);
      }
    } else if (gem.id === 'gem_antigravity') {
      run.stageAntiGravityActive = true;
      message = '🌀 アンチグラビティ発動！時計がルーレットに変身！';
    } else if (gem.id === 'gem_paradigm') {
      run.stageParadigmActive = true;
      message = '🛡️ パラダイム発動！このステージ中は失敗してもポイント化＆連撃維持！';
    } else if (gem.id === 'gem_max') {
      const cap = getMaxLivesForRun(run);
      run.lives = cap;
      run.stageTriesTotal = Math.max(run.stageTriesTotal || cap, cap);
      run.stageTriesUsed = 0;
      message = `❤️ マックスストーン発動！残機♥＆残り回数がMAX（${cap}）まで全回復！`;
    } else if (gem.id === 'gem_time') {
      run.stageTimeStoneActive = true;
      message = '⏳ タイムストーン発動！ステージ中 速度半分＆消えない針表示！';
    }

    return {
      ok: true,
      gem,
      slotIndex: gemSlotIdx,
      message,
      triggeredStageClear,
      clearResult,
    };
  }

  function applyStageAttempt(run, res, meta = null) {
    if (run && res && run.stageOpeningHit == null) run.stageOpeningHit = Boolean(res.success);
    const maxScored = Data.SHATEKI_CONFIG.maxScoredStopsPerStage || 5;
    const maxStages = run.maxStages || Data.SHATEKI_CONFIG.maxStages || 10;
    const budgetBefore = getRunShatekiBudget(run, meta);
    const minShotCost = budgetBefore.minShotCost;
    const bonusOpen = !meta || isBonusShatekiUnlocked(meta);

    run.totalStopsInRun = (run.totalStopsInRun || 0) + 1;
    if (Object.values(run.parts || {}).some((lv) => lv > 0)) {
      run.everUsedCard = true;
    }
    if (!run.stats) {
      run.stats = {
        attempts: 0,
        totalAbsError: 0,
        totalSignedDelta: 0,
        timedStops: 0,
        stageJustCount: 0,
        stageTimedStops: 0,
        stageSignedDeltaSum: 0,
        stageAbsErrorSum: 0,
        bestError: null,
        justCount: 0,
      };
    }
    const absErrVal = typeof res.absDelta === 'number' ? res.absDelta : 0;
    if (!res._statsRecorded) {
      res._statsRecorded = true;
      run.stats.attempts = (run.stats.attempts || 0) + 1;
      run.stats.totalAbsError = round3((run.stats.totalAbsError || 0) + absErrVal);
      if (run.stats.bestError === null || run.stats.bestError === undefined || absErrVal < run.stats.bestError) {
        run.stats.bestError = absErrVal;
      }
      if (res.grade === 'JUST') {
        run.stats.justCount = (run.stats.justCount || 0) + 1;
      }
    }
    if (res.grade === 'JUST') {
      run.stats.stageJustCount = (run.stats.stageJustCount || 0) + 1;
    }
    if (!res.timedOut && !res.isRoulette) {
      const signed = typeof res.rawDelta === 'number' ? res.rawDelta : typeof res.delta === 'number' ? res.delta : 0;
      run.stats.timedStops = (run.stats.timedStops || 0) + 1;
      run.stats.totalSignedDelta = round3((run.stats.totalSignedDelta || 0) + signed);
      run.stats.stageTimedStops = (run.stats.stageTimedStops || 0) + 1;
      run.stats.stageSignedDeltaSum = round3((run.stats.stageSignedDeltaSum || 0) + signed);
      run.stats.stageAbsErrorSum = round3((run.stats.stageAbsErrorSum || 0) + absErrVal);
    }
    // Consume one-play Minute Repeater buffs that were active on this attempt
    if (res.consumedRepeaterDouble) run.repeaterNextDouble = false;
    if (res.consumedRepeaterHand) run.repeaterNextHand = false;

    // Apply Minute Repeater 0.11 / 0.22 / 0.33 / 0.44 trigger!
    let repeaterLifeRecovered = false;
    if (res.repeaterProc) {
      const code = res.repeaterProc.code;
      const capLives = getMaxLivesForRun(run);
      if (code === '0.11') {
        if (run.lives < capLives) {
          run.lives += 1;
          run.stats.livesGained = (run.stats.livesGained || 0) + 1;
        }
        run.stageTriesTotal = Math.min(capLives + 2, (run.stageTriesTotal || run.lives) + 1);
        repeaterLifeRecovered = true;
      } else if (code === '0.22') {
        run.repeaterNextDouble = true;
      } else if (code === '0.33') {
        run.repeaterNextHand = true;
      } else if (code === '0.44') {
        if (run.mode === 'ura' && run.uraGimmick && run.uraGimmick.id === 'naked' && !run.nakedNeutralized) {
          run.nakedNeutralized = true;
          run.nakedNeutralizedReason = 'repeater_044_live';
        } else {
          run.repeaterNakedShield = true;
        }
      }
    }

    if (res.success) {
      run.stageTriesUsed = (run.stageTriesUsed || 0) + 1;
      run.stageCombo = (run.stageCombo || 0) + 1;
      run.stageFineChain = res.grade === 'SAFE' ? 0 : (run.stageFineChain || 0) + 1;
      if (!Array.isArray(run.stageHitScores)) run.stageHitScores = [];
      const stopPts = res.stagePointsEarned || res.pointsEarned || 0;
      run.stageHitScores.push(stopPts);
      recomputeStageScore(run);
      run.totalScoreEarned = (run.totalScoreEarned || 0) + stopPts;

      // Every streakForExtraLife consecutive hits grants +1♥ (up to getMaxLivesForRun)!
      run.lifeStreak = (run.lifeStreak || 0) + 1;
      let gainedLife = repeaterLifeRecovered;
      const req = Data.SHATEKI_CONFIG.streakForExtraLife || 4;
      const maxLivesCap = getMaxLivesForRun(run);
      if (run.lifeStreak >= req) {
        run.lifeStreak = 0;
        if (run.lives < maxLivesCap) {
          run.lives += 1;
          run.stageTriesTotal = Math.max(run.stageTriesTotal, run.lives);
          run.stats.livesGained = (run.stats.livesGained || 0) + 1;
          gainedLife = true;
        }
      }

      const stageTriesLeft = Math.max(0, run.stageTriesTotal - run.stageTriesUsed);
      const scoredCount = Math.min(maxScored, run.stageHitScores.length);

      if (run.stageScore >= run.stageQuota) {
        // Final STAGE 10 (or Demo STAGE 5 cap) clears immediately into Victory / Demo Clear!
        const effectiveFinalStage = run.demoMaxStages || maxStages;
        if (run.round >= effectiveFinalStage) {
          const fin = completeCurrentStage(run, meta);
          return {
            ...fin,
            gainedLife,
            scoredCount,
          };
        }

        // Stages 1..9: if tries remain, let player choose to keep farming, shoot Bonus Shateki, or advance!
        if (stageTriesLeft > 0) {
          return {
            outcome: 'quota_met_continue',
            gainedLife,
            shatekiPtEarned: 0,
            stageScore: run.stageScore,
            stageQuota: run.stageQuota,
            stageTriesLeft,
            scoredCount,
          };
        }

        // 0 tries left, quota met: NEVER auto-advance while Bonus Shateki is unlocked!
        // Lock in stage clear (stageQuotaBanked) so player always gets the clear bar to shoot Bonus Shateki (or use Gems) before advancing.
        run.stageQuotaBanked = true;
        if (bonusOpen) {
          return {
            outcome: 'quota_met_final',
            gainedLife,
            shatekiPtEarned: 0,
            stageScore: run.stageScore,
            stageQuota: run.stageQuota,
            stageTriesLeft: 0,
            scoredCount,
            canAffordBonusShot: run.stageScore >= minShotCost,
            minShotCost,
          };
        }

        const fin = completeCurrentStage(run, meta);
        return {
          ...fin,
          gainedLife,
          scoredCount,
        };
      }

      if (stageTriesLeft <= 0) {
        run.streak = 0;
        return {
          outcome: 'game_over',
          gainedLife,
          shatekiPtEarned: 0,
          stageScore: run.stageScore,
          stageQuota: run.stageQuota,
          stageTriesLeft: 0,
          scoredCount,
        };
      }

      return {
        outcome: 'next_try',
        gainedLife,
        shatekiPtEarned: 0,
        stageScore: run.stageScore,
        stageQuota: run.stageQuota,
        stageTriesLeft,
        scoredCount,
      };
    }

    // MISS!
    if ((run.rewindCharges || 0) > 0) {
      run.rewindCharges -= 1;
      run.stats.rewindsTriggered = (run.stats.rewindsTriggered || 0) + 1;
      return {
        outcome: 'rewind',
        gainedLife: false,
        shatekiPtEarned: 0,
        stageScore: run.stageScore,
        stageQuota: run.stageQuota,
        stageTriesLeft: Math.max(0, run.stageTriesTotal - run.stageTriesUsed),
        scoredCount: Math.min(maxScored, (run.stageHitScores || []).length),
      };
    }

    run.stageTriesUsed = (run.stageTriesUsed || 0) + 1;
    run.stageCombo = 0; // Reset doubling multiplier on miss!
    run.stageFineChain = 0;
    run.lifeStreak = 0;
    run.stats.blindStreak = 0;
    recomputeStageScore(run);
    const stageTriesLeft = Math.max(0, run.stageTriesTotal - run.stageTriesUsed);
    const scoredCount = Math.min(maxScored, (run.stageHitScores || []).length);

    if (stageTriesLeft <= 0) {
      // If quota was ALREADY met before this bonus farming try missed, lock in clear & allow spending all points on Bonus Shateki!
      if (run.stageScore >= run.stageQuota) {
        if (run.round >= maxStages) {
          const fin = completeCurrentStage(run, meta);
          return { ...fin, gainedLife: false, scoredCount };
        }
        run.stageQuotaBanked = true;
        if (bonusOpen) {
          return {
            outcome: 'quota_met_final',
            gainedLife: false,
            shatekiPtEarned: 0,
            stageScore: run.stageScore,
            stageQuota: run.stageQuota,
            stageTriesLeft: 0,
            scoredCount,
            canAffordBonusShot: run.stageScore >= minShotCost,
            minShotCost,
          };
        }
        const fin = completeCurrentStage(run, meta);
        return { ...fin, gainedLife: false, scoredCount };
      }

      run.streak = 0;
      return {
        outcome: 'game_over',
        gainedLife: false,
        shatekiPtEarned: 0,
        stageScore: run.stageScore,
        stageQuota: run.stageQuota,
        stageTriesLeft: 0,
        scoredCount,
      };
    }

    return {
      outcome: 'miss_continue',
      gainedLife: false,
      shatekiPtEarned: 0,
      stageScore: run.stageScore,
      stageQuota: run.stageQuota,
      stageTriesLeft,
      scoredCount,
    };
  }

  function applyLifeOnClear(run) {
    run.streak += 1;
    run.stagesCleared += 1;
    if (run.streak > run.maxStreak) run.maxStreak = run.streak;

    run.lifeStreak += 1;
    let gainedLife = false;
    const req = Data.SHATEKI_CONFIG.streakForExtraLife || 3;
    if (run.lifeStreak >= req) {
      run.lifeStreak = 0;
      if (run.lives < Data.SHATEKI_CONFIG.maxLives) {
        run.lives += 1;
        run.stats.livesGained = (run.stats.livesGained || 0) + 1;
        gainedLife = true;
      }
    }
    return { gainedLife, lives: run.lives, lifeStreak: run.lifeStreak };
  }

  function applyLifeOnMiss(run) {
    if (run.rewindCharges > 0) {
      run.rewindCharges -= 1;
      run.stats.rewindsTriggered = (run.stats.rewindsTriggered || 0) + 1;
      return { usedRewind: true, gameOver: false, lives: run.lives };
    }
    run.lives = Math.max(0, run.lives - 1);
    run.streak = 0;
    run.lifeStreak = 0;
    run.stats.blindStreak = 0;
    return {
      usedRewind: false,
      gameOver: run.lives <= 0,
      lives: run.lives,
    };
  }

  function getPartLevel(run, partId) {
    if (!run || !run.parts || isNakedActive(run)) return 0;
    return run.parts[partId] || 0;
  }

  function getEffectiveCharmBonus(run) {
    if (!run || !run.charmBonus || isNakedActive(run)) {
      return { safeWindowSec: 0, magnetSec: 0, ptPct: 0, slowPct: 0, justBonusPt: 0, shatekiBallChance: 0, startRewind: 0, startLife: 0 };
    }
    return run.charmBonus;
  }

  function getActiveHangoutBuff(run, stageNum = null) {
    if (!run || run.eventsEnabled === false || !run.hangoutBuff || isNakedActive(run)) return null;
    const st = stageNum !== null && stageNum !== undefined ? Number(stageNum) : Number(run.round) || 1;
    if (run.hangoutBuff.activeForStage && run.hangoutBuff.activeForStage !== st) return null;
    return run.hangoutBuff;
  }

  function getActiveRandomEventBuff(run, stageNum = null) {
    if (!run || run.eventsEnabled === false || !run.randomEventBuff || isNakedActive(run)) return null;
    const st = stageNum !== null && stageNum !== undefined ? Number(stageNum) : Number(run.round) || 1;
    if (run.randomEventBuff.activeForStage && run.randomEventBuff.activeForStage !== st) return null;
    return run.randomEventBuff;
  }

  // Multi-stage event effects (fromStage..toStage). They also cover effects that start a few stages later.
  function getActiveTimedEventMods(run, stageNum = null) {
    if (!run || run.eventsEnabled === false || !Array.isArray(run.timedEventMods) || isNakedActive(run)) return [];
    const st = stageNum !== null && stageNum !== undefined ? Number(stageNum) : Number(run.round) || 1;
    return run.timedEventMods.filter((t) => t && t.fromStage <= st && st <= t.toStage);
  }

  const EVENT_ADDITIVE_KEYS = [
    'okWindowDelta',
    'earlyWindowDelta',
    'lateWindowDelta',
    'magnetDelta',
    'baseScoreDelta',
    'nearBaseBonus',
    'earlyStopBonus',
    'lateStopBonus',
    'justExtraBase',
  ];
  const EVENT_HIGH_IS_GOOD_MULTS = ['scoreMult', 'safeScoreMult', 'sloppyScoreMult'];
  const EVENT_LOW_IS_GOOD_MULTS = ['speedMult', 'quotaMult'];

  function hasHarmfulEventMods(mods) {
    if (!mods) return false;
    return (
      EVENT_ADDITIVE_KEYS.some((k) => (Number(mods[k]) || 0) < 0) ||
      EVENT_HIGH_IS_GOOD_MULTS.some((k) => mods[k] && Number(mods[k]) < 1) ||
      EVENT_LOW_IS_GOOD_MULTS.some((k) => mods[k] && Number(mods[k]) > 1) ||
      (Number(mods.forcedBlackoutSec) || 0) > 0
    );
  }

  // 🔴SSR 災禍の契約: true while a limited-time event drawback or a curse card weighs on this stage.
  function isUnderEventHardship(run, stageNum = null) {
    if (!run || isNakedActive(run)) return false;
    if (Object.values(run.demerits || {}).some((lv) => lv > 0)) return true;
    return [getActiveRandomEventBuff(run, stageNum), ...getActiveTimedEventMods(run, stageNum)].some(hasHarmfulEventMods);
  }

  // 🔵SR 追い風の羅針盤 strengthens the good side of limited-time event effects, 🟡R 厄除けの根付 softens the bad side.
  function scaleEventModsByCards(run, mods) {
    const tail = getPartEffectivePower(run, 'eco_tailwind_compass');
    const ward = getPartEffectivePower(run, 'ast_ward_netsuke');
    if (!mods || (tail <= 0 && ward <= 0)) return mods;
    const good = 1 + tail * 0.3;
    const bad = 1 - Math.min(0.75, ward * 0.25);
    const out = { ...mods };
    for (const k of EVENT_ADDITIVE_KEYS) {
      const v = Number(mods[k]) || 0;
      if (v === 0) continue;
      const scaled = v * (v > 0 ? good : bad);
      out[k] = k.endsWith('WindowDelta') || k === 'magnetDelta' ? round3(scaled) : Math.round(scaled);
    }
    for (const k of EVENT_HIGH_IS_GOOD_MULTS) {
      const v = Number(mods[k]) || 1;
      if (v !== 1) out[k] = round3(1 + (v - 1) * (v > 1 ? good : bad));
    }
    for (const k of EVENT_LOW_IS_GOOD_MULTS) {
      const v = Number(mods[k]) || 1;
      if (v !== 1) out[k] = round3(Math.max(0.5, 1 + (v - 1) * (v < 1 ? good : bad)));
    }
    if (mods.forcedBlackoutSec) out.forcedBlackoutSec = round3(Number(mods.forcedBlackoutSec) * bad);
    return out;
  }

  function getCombinedEventStageMods(run, stageNum = null) {
    const out = {
      okWindowDelta: 0,
      earlyWindowDelta: 0,
      lateWindowDelta: 0,
      magnetDelta: 0,
      speedMult: 1.0,
      quotaMult: 1.0,
      forcedBlackoutSec: 0,
      baseScoreDelta: 0,
      nearBaseBonus: 0,
      earlyStopBonus: 0,
      lateStopBonus: 0,
      justExtraBase: 0,
      scoreMult: 1.0,
      safeScoreMult: 1.0,
      sloppyScoreMult: 1.0,
    };
    if (!run || run.eventsEnabled === false || isNakedActive(run)) return out;
    const hb = getActiveHangoutBuff(run, stageNum);
    const rb = scaleEventModsByCards(run, getActiveRandomEventBuff(run, stageNum));
    const timed = getActiveTimedEventMods(run, stageNum).map((t) => scaleEventModsByCards(run, t));
    const pm = run.permanentEventMods || null;
    for (const src of [hb, rb, ...timed, pm]) {
      if (!src) continue;
      out.okWindowDelta += Number(src.okWindowDelta) || 0;
      out.earlyWindowDelta += Number(src.earlyWindowDelta) || 0;
      out.lateWindowDelta += Number(src.lateWindowDelta) || 0;
      out.magnetDelta += Number(src.magnetDelta) || 0;
      if (src.speedMult) out.speedMult *= Number(src.speedMult);
      if (src.quotaMult) out.quotaMult *= Number(src.quotaMult);
      if ((src.forcedBlackoutSec || 0) > out.forcedBlackoutSec) {
        out.forcedBlackoutSec = Number(src.forcedBlackoutSec);
      }
      out.baseScoreDelta += Number(src.baseScoreDelta) || 0;
      out.nearBaseBonus += Number(src.nearBaseBonus) || 0;
      out.earlyStopBonus += Number(src.earlyStopBonus) || 0;
      out.lateStopBonus += Number(src.lateStopBonus) || 0;
      out.justExtraBase += Number(src.justExtraBase) || 0;
      if (src.scoreMult) out.scoreMult *= Number(src.scoreMult);
      if (src.safeScoreMult) out.safeScoreMult *= Number(src.safeScoreMult);
      if (src.sloppyScoreMult) out.sloppyScoreMult *= Number(src.sloppyScoreMult);
    }
    return out;
  }

  // What events have changed for the rest of the run, for the buff list.
  function describePermanentEventMods(run) {
    const pm = (run && run.permanentEventMods) || {};
    const signed = (v, unit) => `${v > 0 ? '+' : ''}${v}${unit}`;
    const pct = (m) => signed(Math.round((m - 1) * 100), '%');
    const out = [];
    if (pm.scoreMult && pm.scoreMult !== 1) out.push(`獲得スコア ×${pm.scoreMult.toFixed(2)}`);
    if (pm.baseScoreDelta) out.push(`基礎点 ${signed(pm.baseScoreDelta, '')}`);
    if (pm.okWindowDelta) out.push(`OK範囲 ${signed(pm.okWindowDelta, 's')}`);
    if (pm.magnetDelta) out.push(`自動ズレ補正 ${signed(pm.magnetDelta, 's')}`);
    if (pm.speedMult && pm.speedMult !== 1) out.push(`時計スピード ${pct(pm.speedMult)}`);
    if (pm.quotaMult && pm.quotaMult !== 1) out.push(`ノルマ ${pct(pm.quotaMult)}`);
    return out;
  }

  function isStageAfterEvent(run, stageNum = null) {
    if (!run || run.eventsEnabled === false || !run.lastEventStage) return false;
    const st = stageNum !== null && stageNum !== undefined ? Number(stageNum) : Number(run.round) || 1;
    return run.lastEventStage === st;
  }

  function getDetourTicketBonus(pow) {
    return Math.round(34 + (pow - 1) * 14);
  }

  function getCalamityPactMult(pow) {
    return round2(1.45 + (pow - 1) * 0.25);
  }

  function getStorytellerMult(run) {
    if (!run || !hasPart(run, 'eco_storyteller_note')) return 1;
    return round2(1 + Math.min(8, Math.max(0, run.eventsResolved || 0)) * 0.08);
  }

  function getLoveDynamicsHeartBonus(run) {
    if (!run) return 0;
    const pow = getPartEffectivePower(run, 'eco_love_dynamics');
    return Math.max(0, Math.floor(pow));
  }

  function getRunTotalAffection(run, meta = null) {
    const src =
      (run && run.affection) ||
      (meta && meta.story && meta.story.affection) ||
      null;
    if (!src) return 0;
    return Math.max(0, (Number(src.natsume) || 0) + (Number(src.rokka) || 0) + (Number(src.shion) || 0));
  }

  function gainHeroineAffection(run, meta, charId, baseDelta = 1) {
    if (!['natsume', 'rokka', 'shion'].includes(charId)) return 0;
    let delta = Math.trunc(Number(baseDelta) || 0);
    if (delta > 0) {
      delta += getLoveDynamicsHeartBonus(run);
    }
    if (meta) {
      if (!meta.story) meta.story = createDefaultStoryState();
      if (!meta.story.affection) meta.story.affection = { natsume: 0, rokka: 0, shion: 0 };
      meta.story.affection[charId] = Math.max(0, (Number(meta.story.affection[charId]) || 0) + delta);
    }
    if (run) {
      if (!run.affection) run.affection = { natsume: 0, rokka: 0, shion: 0 };
      if (meta && meta.story && meta.story.affection) {
        run.affection[charId] = meta.story.affection[charId];
      } else {
        run.affection[charId] = Math.max(0, (Number(run.affection[charId]) || 0) + delta);
      }
    }
    return delta;
  }

  function getEquippedForgedEntries(run) {
    if (!run || !run.parts || isNakedActive(run)) return [];
    const out = [];
    for (const [pid, lv] of Object.entries(run.parts)) {
      if (!lv || lv <= 0) continue;
      const def = (run.forgedSpecs && run.forgedSpecs[pid]) || Data.PART_MAP[pid];
      if (!def || !def.isForged || !def.chimera) continue;
      const goldCopies = (run.goldParts && run.goldParts[pid]) || 0;
      const goldMult = goldCopies > 0 ? Math.pow(2, goldCopies) : 1;
      out.push({ id: pid, card: def, chimera: def.chimera, goldMult });
    }
    return out;
  }

  function getPartEffectivePower(run, partId) {
    if (!run || !run.parts || isNakedActive(run)) return 0;
    const lv = getPartLevel(run, partId);
    let total = 0;
    if (lv > 0) {
      const goldCopies = (run.goldParts && run.goldParts[partId]) || 0;
      total += goldCopies > 0 ? lv * Math.pow(2, goldCopies) : lv;
    }
    if (partId && !String(partId).startsWith('forged_')) {
      for (const entry of getEquippedForgedEntries(run)) {
        const tp = entry.chimera && entry.chimera.traitParts && entry.chimera.traitParts[partId];
        if (tp > 0) {
          total += tp * entry.goldMult;
        }
      }
    }
    return round2(total);
  }

  function hasPart(run, partId) {
    return getPartEffectivePower(run, partId) > 0;
  }

  function isGoldPart(run, partId) {
    if (isNakedActive(run)) return false;
    if (run && run.goldParts && run.goldParts[partId] > 0) return true;
    if (partId && !String(partId).startsWith('forged_')) {
      for (const entry of getEquippedForgedEntries(run)) {
        if (entry.goldMult > 1 && entry.chimera && entry.chimera.traitParts && entry.chimera.traitParts[partId] > 0) {
          return true;
        }
      }
    }
    return false;
  }

  function getMagnetAssist(run, rawAbsDelta = null, wasApproachingAlert = false) {
    const pow = getPartEffectivePower(run, 'ast_magnet');
    let partMag = pow * 0.025;
    if (pow > 0 && rawAbsDelta !== null && rawAbsDelta <= 0.105) {
      partMag += 0.015; // 【技巧】Near-pin extra pull!
    }
    if (hasPart(run, 'ast_time_slow')) partMag += 0.03;
    if (hasPart(run, 'ast_zero_miracle')) partMag += 0.07;
    if (hasPart(run, 'eco_chronos_ledger')) partMag += 0.045;
    if (hasPart(run, 'eco_blind_master') && !hasPart(run, 'mod_full_display')) partMag += 0.025;

    partMag += getCardPassives(run).pull;

    const alertPow = getPartEffectivePower(run, 'mod_countdown_ring');
    if (alertPow > 0 && wasApproachingAlert) {
      partMag += 0.025 + (alertPow - 1) * 0.02;
    }

    const syn = getActiveArchetypes(run);
    const synMag = syn.has('precision') ? 0.015 : 0;
    const charmMag = getEffectiveCharmBonus(run).magnetSec || 0;
    const shakyPenalty = getDemeritLevel(run, 'cur_shaky_dial') * 0.025;
    let forgedMag = 0;
    for (const entry of getEquippedForgedEntries(run)) {
      const m = (entry.chimera.mods && entry.chimera.mods.magnetDelta) || 0;
      forgedMag += m * entry.goldMult;
    }
    const evMag = getCombinedEventStageMods(run).magnetDelta || 0;
    return Math.max(0, round3(partMag + synMag + charmMag + forgedMag + evMag - shakyPenalty));
  }

  function getPeekConfig(run) {
    const pow = getPartEffectivePower(run, 'mod_peek_unit');
    if (pow <= 0) return { unlocked: false, charges: 0, duration: 0 };
    const gold = isGoldPart(run, 'mod_peek_unit');
    const midExtra = (run && run.round >= 5) ? 1 : 0; // 【中盤】STAGE 5+ extra charge!
    return {
      unlocked: true,
      charges: (gold ? Math.min(5, 2 + Math.floor(pow / 2)) : Math.min(3, 1 + Math.floor((pow - 1) / 2))) + midExtra,
      duration: round2(0.32 + (pow - 1) * 0.16),
    };
  }

  function getSlowmoConfig(run) {
    const pow = getPartEffectivePower(run, 'mod_slowmo_unit');
    if (pow <= 0) return { unlocked: false, charges: 0, duration: 0 };
    const gold = isGoldPart(run, 'mod_slowmo_unit');
    const lateBoost = (run && run.round >= 7) ? 1 : 0; // 【覚醒】STAGE 7+ bonus!
    return {
      unlocked: true,
      charges: (gold ? 2 : 1) + lateBoost,
      duration: round2(1.3 + (pow - 1) * 0.4 + lateBoost * 0.5),
    };
  }

  function getBaseWindowForRound(round, run) {
    const brakePow = getPartEffectivePower(run, 'ast_shrink_brake');
    const brakeFactor = Math.min(0.8, brakePow * 0.28);
    const effStep = Math.max(0, round - 1) * (1 - brakeFactor);
    const raw = 0.48 * Math.pow(0.905, effStep);
    return Math.max(0.03, round2(raw));
  }

  function getEffectiveWindows(round, run, wasSlowmo = false) {
    const base = getBaseWindowForRound(round, run);
    const nextBase = getBaseWindowForRound(round + 1, run);

    const calcFor = (r, b) => {
      const syn = getActiveArchetypes(run);
      const widePow = getPartEffectivePower(run, 'ast_wide_bezel');
      let flat = widePow * 0.03;
      if (widePow > 0 && r <= 5) flat += 0.03; // 🟢【初動】STAGE 1〜5 bonus

      const earlyExtra = getPartEffectivePower(run, 'ast_early_pad') * 0.07;
      const latePow = getPartEffectivePower(run, 'ast_late_pad');
      const lateExtra = latePow * 0.09;
      if (latePow > 0 && run && run.lives <= 2) flat += 0.09; // 🟣【背水】赤♥2以下 bonus

      if (hasPart(run, 'mod_whole_sec')) flat += 0.015; // 🔵【中盤】砂時計の刻印（常時OK拡大）
      if (hasPart(run, 'mod_metronome')) flat += 0.06; // 🔵【中盤】調律メトロノーム
      if (hasPart(run, 'eco_high_target_hunter')) flat += 0.07; // 🔴SSR 長針の支配者
      if (hasPart(run, 'ast_shrink_brake') && r >= 5) flat += 0.04; // 🟣【覚醒】停滞の楔
      if (hasPart(run, 'eco_golden_all')) flat += 0.045; // 🟣UR 終焉の黄金王冠
      if (hasPart(run, 'eco_blind_master') && !hasPart(run, 'mod_full_display')) flat += 0.03; // 🔴【心眼】
      if (wasSlowmo && hasPart(run, 'mod_slowmo_unit')) flat += 0.08; // 🟣 氷結スロー中OK拡大

      // 🔴UR【制約】紅の秒針 (mod_analog_hand): 70% needle blackout + -0.01s narrower OK window!
      if (hasPart(run, 'mod_analog_hand')) flat -= 0.01;
      if (hasPart(run, 'mod_tenth_digit')) flat -= 0.03;
      // 🔴【制約】禁断の全知眼 (mod_full_display): 1.40x speed + -0.06s narrower OK window!
      if (hasPart(run, 'mod_full_display')) flat -= 0.06;

      // 🔴【制約】強欲の契約書 (eco_discount) narrows safe window for massive score!
      const greedPow = getPartEffectivePower(run, 'eco_discount');
      if (greedPow > 0) flat -= Math.min(0.06, greedPow * 0.015);

      // 5-Color Archetype Resonance Bonuses!
      const isOpening = isOpeningShot(run);
      if (syn.has('early')) flat += isOpening ? 0.09 : 0.04;
      const salvoPow = getPartEffectivePower(run, 'eco_opening_salvo');
      if (salvoPow > 0 && run && !(run.stageTriesUsed > 0)) flat += 0.1;
      if (isOpening && hasPart(run, 'eco_dawn_crown')) flat += 0.08;
      if (hasPart(run, 'eco_rainbow_gear')) flat += getEquippedColorCount(run) * 0.03;
      flat += getLightLoadSlots(run) * 0.025;

      const passive = getCardPassives(run);
      flat += passive.ok;
      if (syn.has('mid') && r >= 5 && r <= 10) flat += 0.03;
      if (syn.has('late') && (r >= 7 || (run && run.streak >= 5))) flat += 0.035;
      if (syn.has('risk') && !hasPart(run, 'mod_full_display')) flat += 0.02;

      const charmSafe = getEffectiveCharmBonus(run).safeWindowSec || 0;
      const goldInstSafe = isNakedActive(run) ? 0 : ((run && run.goldToggleInstruments) || 0) * 0.02;
      const heavyCurse = getDemeritLevel(run, 'cur_heavy_hand') * 0.035;

      let forgedEarlyDelta = 0;
      let forgedLateDelta = 0;
      for (const entry of getEquippedForgedEntries(run)) {
        const modWin = ((entry.chimera.mods && entry.chimera.mods.okWindowDelta) || 0) * entry.goldMult;
        forgedEarlyDelta += modWin;
        forgedLateDelta += modWin;
        for (const dm of entry.chimera.demerits || []) {
          if (dm.type === 'narrow_window') {
            forgedEarlyDelta -= dm.value;
            forgedLateDelta -= dm.value;
          } else if (dm.type === 'side_bias') {
            if (dm.side === 'early') forgedEarlyDelta -= dm.value;
            else forgedLateDelta -= dm.value;
          }
        }
      }

      const evWin = getCombinedEventStageMods(run, r);
      const hbOk = evWin.okWindowDelta || 0;
      const hbEarly = evWin.earlyWindowDelta || 0;
      const hbLate = evWin.lateWindowDelta || 0;

      let early = Math.max(
        0.02,
        round2(b + flat + earlyExtra + passive.early + charmSafe + goldInstSafe + forgedEarlyDelta + hbOk + hbEarly - heavyCurse)
      );
      let late = Math.max(
        0.02,
        round2(b + flat + lateExtra + passive.late + charmSafe + goldInstSafe + forgedLateDelta + hbOk + hbLate - heavyCurse)
      );

      // 🪽 Ura Gimmick: One Wing (片翼の刻) bans either late (overshoot) or early (undershoot) stops while keeping 1.00x fair clock!
      if (run && run.mode === 'ura' && run.uraGimmick && run.uraGimmick.id === 'one_wing') {
        const side = run.uraOneWingSide || 'early_only';
        const tourActive = isComplicationActive(run, 'tourbillon');
        if (side === 'early_only') {
          late = tourActive ? Math.max(0.04, round2(late * 0.35)) : 0;
        } else {
          early = tourActive ? Math.max(0.04, round2(early * 0.35)) : 0;
        }
      }

      return { early, late };
    };

    const cur = calcFor(round, base);
    const nxt = calcFor(round + 1, nextBase);

    return {
      base,
      nextBase,
      early: cur.early,
      late: cur.late,
      nextEarly: nxt.early,
      nextLate: nxt.late,
      isSymmetric: Math.abs(cur.early - cur.late) < 0.005,
    };
  }

  function generateRoundConfig(round, run, rng = Math.random) {
    let target;
    if (round === 1) {
      target = 3.0;
    } else if (round <= 4) {
      const steps = [2.0, 2.5, 3.0, 3.5, 4.0];
      target = steps[Math.floor(rng() * steps.length)];
    } else if (rng() < 0.16) {
      const special = [2.22, 2.77, 3.14, 3.33, 3.77, 4.44];
      target = special[Math.floor(rng() * special.length)];
    } else {
      const raw = 1.8 + rng() * 3.0;
      target = round2(Math.round(raw * 20) / 20);
    }

    const isTrial = round > 0 && round % 5 === 0;
    let trial = null;
    let baseSpeed = 1.0;
    let speedMode = 'constant';
    let speedStart = 1.0;
    let speedEnd = 1.0;
    let waveAmp = 0;
    let jamAt = null;
    let countdown = false;
    let precisionTrial = false;
    let safeScoreMult = 1.0;
    let trialGreatBonus = 0;

    if (isTrial) {
      const tierIdx = Math.floor(round / 5) - 1;
      trial = Data.TRIALS[tierIdx % Data.TRIALS.length];
      const g = trial.gimmick;
      if (g.type === 'speed') baseSpeed = g.value;
      else if (g.type === 'countdown') countdown = true;
      else if (g.type === 'precision') {
        precisionTrial = true;
        safeScoreMult = g.safeScoreMult !== undefined ? g.safeScoreMult : 0.5;
        trialGreatBonus = g.greatBaseBonus || 0;
      } else if (g.type === 'ramp') {
        speedMode = 'ramp';
        speedStart = g.start;
        speedEnd = g.end;
      } else if (g.type === 'jam') {
        jamAt = round2(target * g.ratio);
      } else if (g.type === 'wave') {
        speedMode = 'wave';
        waveAmp = g.amp;
      }
    }

    return {
      round,
      target,
      splitTarget: round2(target / 2),
      isTrial,
      trial,
      baseSpeed,
      speedMode,
      speedStart,
      speedEnd,
      waveAmp,
      jamAt,
      countdown,
      precisionTrial,
      safeScoreMult,
      trialGreatBonus,
      timeoutAt: round2(Math.max(12.0, target + 3.2)),
    };
  }

  function computeClockSpeed(roundConfig, elapsed, run, activeEffects) {
    let speed = roundConfig.baseSpeed || 1.0;
    if (roundConfig.speedMode === 'ramp') {
      const progress = clamp(elapsed / roundConfig.target, 0, 1.3);
      speed =
        roundConfig.speedStart +
        (roundConfig.speedEnd - roundConfig.speedStart) * Math.min(1, progress);
    } else if (roundConfig.speedMode === 'wave') {
      speed = 1.0 + Math.sin(elapsed * 3.8) * roundConfig.waveAmp;
    }

    // 🌑 Ura Gimmick: Crazy Time (wild chaotic speed swings 0.45x..2.15x!)
    const isCrazyTime = Boolean(run && run.mode === 'ura' && run.uraGimmick && run.uraGimmick.id === 'crazy_time');
    if (isCrazyTime) {
      const chaotic = 0.58 * Math.sin(elapsed * 3.1 + (roundConfig.round || 1)) + 0.38 * Math.cos(elapsed * 5.7);
      speed = clamp(speed + chaotic, 0.45, 2.15);
    }

    // ⚙️ Grand Complication: Tourbillon resists Ura & trial clock speed distortion by 75%!
    if (isComplicationActive(run, 'tourbillon') && Math.abs(speed - 1.0) > 0.001) {
      const damp = (Data.URA_CONFIG && Data.URA_CONFIG.tourbillonSpeedDamping) || 0.75;
      speed = 1.0 + (speed - 1.0) * (1 - damp);
    }

    // 🔵 調律のメトロノーム completely neutralizes Stage 5..10 trial speed gimmicks (and dampens 60% elsewhere)!
    if (hasPart(run, 'mod_metronome')) {
      if (roundConfig.round >= 5 && roundConfig.round <= 10 && !isCrazyTime) {
        speed = 1.0;
      } else {
        speed = 1.0 + (speed - 1.0) * 0.4;
      }
    }

    // 🔵 時速の羅針盤: steady -10% clock speed control
    if (hasPart(run, 'mod_speedometer')) {
      speed *= 0.9;
    }

    // 🔴【制約】禁断の全知眼 (mod_full_display) drawback: +40% clock speed!
    if (hasPart(run, 'mod_full_display')) {
      speed *= 1.4;
    }

    // ⛓️ Demerit: Rust Gear (+14% speed per level)
    const rustLv = getDemeritLevel(run, 'cur_rust_gear');
    if (rustLv > 0) {
      speed *= 1 + rustLv * 0.14;
    }

    // 🟣 重力の魔導 (ast_time_slow) scales powerfully with consecutive streak!
    const slowPow = getPartEffectivePower(run, 'ast_time_slow');
    const streakSlow = slowPow > 0 && run ? (run.streak || 0) * 2.5 : 0;
    const charmSlowPct = getEffectiveCharmBonus(run).slowPct || 0;
    const totalSlowPct = Math.min(65, slowPow * 12 + streakSlow + charmSlowPct);
    if (totalSlowPct > 0) {
      speed *= 1 - totalSlowPct / 100;
    }

    if (activeEffects && activeEffects.slowmoRemaining > 0) {
      speed *= 0.35;
    }

    // ⏳ Gem: Time Stone halves clock speed for the entire stage!
    if (run && run.stageTimeStoneActive && !isNakedActive(run)) {
      speed *= 0.5;
    }

    // 🧪 Counterfeit Chimera speed mutations & speed_surge demerits
    for (const entry of getEquippedForgedEntries(run)) {
      const sMult = (entry.chimera.mods && entry.chimera.mods.speedMult) || 1.0;
      speed *= sMult;
      for (const dm of entry.chimera.demerits || []) {
        if (dm.type === 'speed_surge' && dm.value > 0) speed *= dm.value;
      }
    }

    // 💬 Intermission Hangout & Random Event speed multiplier
    const evSpeed = getCombinedEventStageMods(run, roundConfig.round).speedMult || 1.0;
    if (Math.abs(evSpeed - 1.0) > 0.001) {
      speed *= evSpeed;
    }

    return clamp(speed, 0.22, 2.5);
  }

  /**
   * Advances the in-game clock by a real-time span (seconds) without ever dropping time.
   * JUST is a ±5ms call, so long frames are integrated in small steps instead of being clamped,
   * and skill timers expire at their true moment inside the span. A negative span rewinds the clock
   * to an input that happened before the last rendered frame (skill timers are left as they are).
   */
  function advanceClock(roundConfig, elapsed, run, activeEffects, dtSec) {
    const fx = activeEffects || {};
    const total = Number(dtSec) || 0;
    if (total === 0) return elapsed;
    const steps = Math.max(1, Math.ceil(Math.abs(total) / 0.008));
    const h = total / steps;
    let t = elapsed;
    for (let i = 0; i < steps; i++) {
      t += h * computeClockSpeed(roundConfig, t, run, fx);
      if (h > 0) {
        for (const key of ['peekRemaining', 'halfFlashRemaining', 'slowmoRemaining']) {
          if (fx[key] > 0) fx[key] = Math.max(0, fx[key] - h);
        }
      }
    }
    fx.realElapsed = Math.max(0, (fx.realElapsed || 0) + total);
    return Math.max(0, t);
  }

  function formatDisplayValue(roundConfig, elapsed, precision) {
    if (precision === 'hidden') return '--.--';
    if (precision === 'blackout') return '??.--';
    let value = elapsed;
    let neg = false;
    if (roundConfig.countdown) {
      const rem = roundConfig.target - elapsed;
      if (rem < 0) {
        neg = true;
        value = Math.abs(rem);
      } else {
        value = rem;
      }
    }
    const base = formatTime(value);
    const sign = neg ? '-' : '';
    if (precision === 'full') return `${sign}${base}`;
    if (precision === 'tenth') return `${sign}${base.slice(0, 4)}-`;
    if (precision === 'whole') return `${sign}${base.slice(0, 2)}.--`;
    return '--.--';
  }

  /**
   * Computes exact clock visibility including display constraints!
   * - mod_whole_sec (砂時計の刻印): BLACKS OUT in the final 1.00s (0.85s at Lv2, 0.70s at Lv3, min 0.55s)!
   * - mod_tenth_digit (残像のコンマ計): BLACKS OUT in the final 0.55s!
   * - mod_first_second (始動のレンズ): 2x duration on STAGE 1..4!
   */
  function getClockDisplayState(roundConfig, elapsed, run, activeEffects) {
    const peeking = Boolean(activeEffects && activeEffects.peekRemaining > 0);
    const jammed =
      !peeking &&
      roundConfig.jamAt !== null &&
      roundConfig.jamAt !== undefined &&
      elapsed >= roundConfig.jamAt;

    const currentSpeed = computeClockSpeed(roundConfig, elapsed, run, activeEffects);
    const introClockSec =
      activeEffects && typeof activeEffects.realElapsed === 'number'
        ? activeEffects.realElapsed
        : elapsed;
    const slowIntroHand = currentSpeed < 0.995 && introClockSec >= 0 && introClockSec < 1.0;

    const timeStoneHand = Boolean(run && run.stageTimeStoneActive && !isNakedActive(run));
    const repeaterHand = Boolean(run && run.repeaterNextHand && !isNakedActive(run));
    let extraBlackoutSec = 0;
    for (const entry of getEquippedForgedEntries(run)) {
      for (const dm of entry.chimera.demerits || []) {
        if (dm.type === 'early_blackout' && dm.value > extraBlackoutSec) extraBlackoutSec = dm.value;
      }
    }
    const evDisp = getCombinedEventStageMods(run, roundConfig.round);
    if (evDisp.forcedBlackoutSec && evDisp.forcedBlackoutSec > extraBlackoutSec) {
      extraBlackoutSec = evDisp.forcedBlackoutSec;
    }
    const blindVeilActive =
      !peeking &&
      !timeStoneHand &&
      ((getDemeritLevel(run, 'cur_blind_veil') > 0 && roundConfig.target - elapsed <= 0.85) ||
        (extraBlackoutSec > 0 && roundConfig.target - elapsed <= extraBlackoutSec));

    const hasAnalogHand = hasPart(run, 'mod_analog_hand');
    const handBlackedOut = !peeking && !timeStoneHand && !repeaterHand && !slowIntroHand && ((hasAnalogHand && elapsed >= roundConfig.target * 0.7) || (hasAnalogHand && blindVeilActive));
    const showHand = peeking || timeStoneHand || repeaterHand || slowIntroHand || (hasAnalogHand && !handBlackedOut);
    const isCrazyTime = Boolean(run && run.mode === 'ura' && run.uraGimmick && run.uraGimmick.id === 'crazy_time');
    const speedVaries =
      isCrazyTime ||
      (roundConfig.speedMode && roundConfig.speedMode !== 'constant') ||
      Math.abs(currentSpeed - 1.0) > 0.01;
    const showSpeed = peeking || hasPart(run, 'mod_speedometer') || speedVaries;

    const alertPow = getPartEffectivePower(run, 'mod_countdown_ring');
    const trialAlertBonus = roundConfig.isTrial ? 0.25 : 0;
    const alertSpan = alertPow > 0 ? round2(0.55 + (alertPow - 1) * 0.2 + trialAlertBonus) : 0;
    const remaining = roundConfig.target - elapsed;
    const approachingAlert = alertPow > 0 && remaining <= alertSpan && remaining >= -0.35;

    const firstPow = getPartEffectivePower(run, 'mod_first_second');
    const firstBase = firstPow > 0 ? round2(1.0 + (firstPow - 1) * 0.5) : 0;
    const rawFirstWindow = roundConfig.round <= 4 ? round2(firstBase * 2) : firstBase;
    const firstWindow =
      rawFirstWindow > 0
        ? Math.min(rawFirstWindow, Math.max(0.55, round2(roundConfig.target - 0.65)))
        : 0;
    const inInitialWindow = firstWindow > 0 && elapsed <= firstWindow;

    const halfFlashing = Boolean(activeEffects && activeEffects.halfFlashRemaining > 0 && remaining > 0.45);

    const wholePow = getPartEffectivePower(run, 'mod_whole_sec');
    const wholeBlackoutSec = wholePow > 0 ? Math.max(0.55, round2(1.0 - (wholePow - 1) * 0.15)) : 1.0;
    const wholeBlackedOut = wholePow > 0 && remaining <= wholeBlackoutSec;

    const hasTenth = hasPart(run, 'mod_tenth_digit');
    const tenthBlackedOut = hasTenth && remaining <= 0.55;

    let precision = 'hidden';
    let visibility = 'hidden';

    if (peeking) {
      precision = 'full';
      visibility = 'peek';
    } else if (blindVeilActive) {
      precision = 'blackout';
      visibility = 'blackout';
    } else if (!jammed) {
      if (hasPart(run, 'mod_full_display')) {
        precision = 'full';
        visibility = 'full';
      } else if (tenthBlackedOut || (!hasTenth && wholeBlackedOut)) {
        precision = 'blackout';
        visibility = 'blackout';
      } else if (halfFlashing) {
        precision = 'full';
        visibility = 'half_flash';
      } else if (inInitialWindow) {
        precision = 'full';
        visibility = 'initial';
      } else if (hasTenth) {
        precision = 'tenth';
        visibility = 'tenth';
      } else if (wholePow > 0) {
        precision = 'whole';
        visibility = 'whole';
      }
    } else {
      const ownsDigital = hasPart(run, 'mod_full_display') || firstPow > 0 || hasTenth || wholePow > 0;
      visibility = ownsDigital ? 'jammed' : 'hidden';
    }

    // Pure mechanical analog dial readout (ZERO digital LCD on watch face!)
    const targetSec = Math.max(0.1, roundConfig.target || 3.0);
    const isReverse = Boolean(roundConfig.countdown);
    const targetAngleDeg = isReverse ? 0 : 270;
    const toDialAngle = (secVal) => {
      if (isReverse) {
        const remRatio = (targetSec - secVal) / targetSec;
        return clamp(remRatio * 270, -85, 270);
      }
      return clamp((secVal / targetSec) * 270, 0, 355);
    };

    const showDialHand = Boolean(
      showHand || precision === 'full' || precision === 'tenth' || precision === 'whole'
    );
    let handStyle = 'hidden';
    let dialMode = 'hidden';
    let dialSecForHand = elapsed;

    if (showDialHand) {
      if (peeking) {
        handStyle = 'cyan';
        dialMode = 'smooth';
      } else if (hasPart(run, 'mod_full_display') && !blindVeilActive && !jammed) {
        handStyle = 'gold';
        dialMode = 'smooth';
      } else if (timeStoneHand || repeaterHand) {
        handStyle = 'gold';
        dialMode = 'smooth';
      } else if (hasAnalogHand && !handBlackedOut) {
        handStyle = 'crimson';
        dialMode = 'smooth';
      } else if (halfFlashing || inInitialWindow) {
        handStyle = 'amber';
        dialMode = 'smooth';
      } else if (precision === 'tenth') {
        handStyle = 'step_tenth';
        dialMode = 'tenth';
        dialSecForHand = Math.floor(elapsed * 10) / 10;
      } else if (precision === 'whole') {
        handStyle = 'jump_whole';
        dialMode = 'whole';
        dialSecForHand = Math.floor(elapsed);
      } else if (slowIntroHand) {
        handStyle = 'slow_intro';
        dialMode = 'smooth';
      } else {
        handStyle = 'amber';
        dialMode = 'smooth';
      }
    } else if (visibility === 'blackout' || handBlackedOut) {
      dialMode = 'blackout';
    } else if (visibility === 'jammed') {
      dialMode = 'jammed';
    }

    const handAngleDeg = round2(toDialAngle(dialSecForHand));
    const showFineTicks = Boolean(
      peeking ||
      timeStoneHand ||
      repeaterHand ||
      precision === 'full' ||
      precision === 'tenth' ||
      (hasAnalogHand && !handBlackedOut)
    );
    const showZoneArcs = Boolean(
      showDialHand ||
      hasPart(run, 'mod_full_display') ||
      hasPart(run, 'mod_analog_hand') ||
      hasPart(run, 'mod_tenth_digit') ||
      hasPart(run, 'mod_whole_sec') ||
      hasPart(run, 'mod_first_second') ||
      hasPart(run, 'mod_peek_unit') ||
      hasPart(run, 'mod_half_flash')
    );

    return {
      digitsText: formatDisplayValue(roundConfig, elapsed, precision),
      precision,
      visibility,
      isFullyVisible: precision === 'full',
      isBlindStop: precision === 'hidden' || precision === 'blackout',
      isBlackout: visibility === 'blackout',
      showHand,
      showDialHand,
      dialMode,
      handStyle,
      handAngleDeg,
      targetAngleDeg,
      showFineTicks,
      showZoneArcs,
      slowIntroHand,
      currentSpeed: round2(currentSpeed),
      handBlackedOut,
      showSpeed,
      approachingAlert,
      jammed,
      peeking,
    };
  }

  function inspectDigits(timeValue) {
    const formatted = formatTime(timeValue);
    const [wholeStr, fracStr] = formatted.split('.');
    const isRepdigit = fracStr[0] === fracStr[1];
    const isZeroFrac = fracStr === '00';
    const isHalfFrac = fracStr === '50';
    const isEvenLast = Number(fracStr[1]) % 2 === 0;
    const unpadded = `${Number(wholeStr)}.${fracStr}`;
    let sevenCount = 0;
    let zeroCount = 0;
    let digitSum = 0;
    for (const ch of unpadded) {
      if (ch === '7') sevenCount++;
      if (ch === '0') zeroCount++;
      if (ch >= '0' && ch <= '9') digitSum += Number(ch);
    }
    return {
      formatted,
      wholeStr,
      fracStr,
      isRepdigit,
      isZeroFrac,
      isHalfFrac,
      isEvenLast,
      isOddLast: !isEvenLast,
      sevenCount,
      zeroCount,
      digitSum,
    };
  }

  // ==================== SCORING WITH 5-COLOR BUILD SYNERGIES & MTG EFFECTS ====================
  function evaluateAttempt({
    rawElapsed,
    roundConfig,
    run,
    wasBlinded = true,
    wasBlackout = false,
    wasHandBlackout = null,
    wasApproachingAlert = false,
    wasSlowmo = false,
    speedAtStop = 1.0,
    timedOut = false,
    rng = Math.random,
  }) {
    const target = roundConfig.target;
    const windows = getEffectiveWindows(roundConfig.round, run, wasSlowmo);
    const rawDelta = rawElapsed - target;
    const magnet = timedOut ? 0 : getMagnetAssist(run, Math.abs(rawDelta), wasApproachingAlert);

    let effectiveTime = rawElapsed;
    let magnetApplied = 0;
    if (!timedOut && magnet > 0 && Math.abs(rawDelta) > 0.0001) {
      const pull = Math.min(Math.abs(rawDelta), magnet);
      effectiveTime = rawElapsed - Math.sign(rawDelta) * pull;
      magnetApplied = round2(pull);
    }

    effectiveTime = round2(Math.max(0, effectiveTime));
    const delta = round2(effectiveTime - target);
    const absDelta = round2(Math.abs(delta));
    const rawDigits = inspectDigits(round2(Math.max(0, rawElapsed)));
    const digits = inspectDigits(effectiveTime);

    const triggeredParts = [];
    if (magnetApplied > 0 && hasPart(run, 'ast_magnet')) triggeredParts.push('ast_magnet');

    let inWindow = !timedOut && delta >= -windows.early - 0.0001 && delta <= windows.late + 0.0001;
    let zeroMiracle = false;
    let paradigmSaved = false;
    if (
      !timedOut &&
      (digits.isZeroFrac || digits.isHalfFrac || rawDigits.isZeroFrac || rawDigits.isHalfFrac) &&
      hasPart(run, 'ast_zero_miracle')
    ) {
      inWindow = true;
      zeroMiracle = true;
      triggeredParts.push('ast_zero_miracle');
    }

    // 🛡️ Gem: Paradigm Stone turns ANY miss during this stage into points & preserves combo!
    if (!inWindow && run && run.stageParadigmActive && !isNakedActive(run)) {
      inWindow = true;
      paradigmSaved = true;
    }

    let grade = 'MISS';
    if (inWindow) {
      if (paradigmSaved) grade = 'SAFE';
      else if (absDelta <= 0.005 || zeroMiracle) grade = 'JUST';
      else if (absDelta <= 0.045) grade = 'PERFECT';
      else if (absDelta <= 0.11) grade = 'GREAT';
      else grade = 'SAFE';
    }

    // 🔔 Grand Complication: Minute Repeater (0.11 / 0.22 / 0.33 / 0.44 delta repdigits!)
    let repeaterProc = null;
    const ownsRepeater = Boolean(run && run.complications && run.complications.minute_repeater);
    const repeaterActive = isComplicationActive(run, 'minute_repeater');
    const effCenti = Math.round(absDelta * 100);
    const rawCenti = Math.round(Math.abs(rawDelta) * 100);
    const pickRepeaterCode = (c) => (c === 11 ? '0.11' : c === 22 ? '0.22' : c === 33 ? '0.33' : c === 44 ? '0.44' : null);
    const matchedCode = !timedOut ? pickRepeaterCode(effCenti) || pickRepeaterCode(rawCenti) : null;
    if (matchedCode) {
      // 0.44 can shatter Naked even during a Naked stage if player owns Minute Repeater!
      if (matchedCode === '0.44' && ownsRepeater && (inWindow || isNakedActive(run))) {
        repeaterProc = { code: '0.44', label: '🔔 0.44 ネイキッド無効化!' };
      } else if (repeaterActive && inWindow) {
        const labels = {
          '0.11': '🔔 0.11 残機+1回復!',
          '0.22': '🔔 0.22 次プレイ得点2倍!',
          '0.33': '🔔 0.33 次プレイ針表示!',
          '0.44': '🔔 0.44 ネイキッド無効化!',
        };
        repeaterProc = { code: matchedCode, label: labels[matchedCode] };
      }
    }

    const consumedRepeaterDouble = Boolean(run && run.repeaterNextDouble && !isNakedActive(run));
    const consumedRepeaterHand = Boolean(run && run.repeaterNextHand && !isNakedActive(run));

    let pointsEarned = 0;
    let stagePointsEarned = 0;
    let comboDoublingMult = 1;
    let freeTicketsEarned = 0;
    let bonusBallsEarned = 0;
    const breakdown = [];
    const nextStreak = inWindow ? run.streak + 1 : 0;
    const nextStageCombo = inWindow ? (run.stageCombo || 0) + 1 : 0;

    if (inWindow) {
      const syn = getActiveArchetypes(run);
      const gradeScoreMap = Data.SHATEKI_CONFIG.baseGradeScore || { JUST: 100, PERFECT: 75, GREAT: 50, SAFE: 30 };
      let subtotal = paradigmSaved
        ? (Data.URA_CONFIG && Data.URA_CONFIG.paradigmMissBaseScore) || 30
        : gradeScoreMap[grade] || 30;
      comboDoublingMult = getComboDoublingMult(roundConfig.round, nextStageCombo - 1, run);

      if (paradigmSaved) {
        breakdown.push({ label: '🛡️パラダイム', value: 'ミス得点化', type: 'skill' });
      }

      // 🟡UR 零秒の奇跡 (.00/.50 miracle +100 base & +2 balls!)
      if (zeroMiracle) {
        subtotal += 100;
        bonusBallsEarned += 2;
        breakdown.push({ label: '零秒奇跡', value: '+100点', type: 'relic' });
      }

      // Charm JUST bonus
      const charmJust = getEffectiveCharmBonus(run).justBonusPt || 0;
      if (grade === 'JUST' && charmJust > 0) subtotal += Math.round(charmJust * 0.5);

      // 🟢 初動 cards
      if (hasPart(run, 'ast_early_pad') && rawDelta <= 0) {
        subtotal += roundConfig.round <= 4 ? 28 : 16;
        triggeredParts.push('ast_early_pad');
      }
      if (hasPart(run, 'ast_rewind') && run.lives >= 3) {
        subtotal += 20;
        triggeredParts.push('ast_rewind');
      }

      // 🔵 中盤 cards
      const wholeSecPow = getPartEffectivePower(run, 'mod_whole_sec');
      if (wholeSecPow > 0 && wasBlackout) {
        const wBonus = wholeSecPow * 16;
        subtotal += wBonus;
        breakdown.push({ label: '砂時計', value: `+${wBonus}`, type: 'relic' });
        triggeredParts.push('mod_whole_sec');
      }
      const handBlackoutActive =
        hasPart(run, 'mod_analog_hand') &&
        (wasHandBlackout !== null ? Boolean(wasHandBlackout) : rawElapsed >= target * 0.7);
      if (handBlackoutActive && (absDelta <= 0.05 || grade === 'JUST')) {
        subtotal += 30;
        breakdown.push({ label: '紅針精', value: '+30', type: 'relic' });
        triggeredParts.push('mod_analog_hand');
      }
      if (hasPart(run, 'mod_half_flash')) {
        subtotal += 10;
        triggeredParts.push('mod_half_flash');
      }
      const isSpeedChallenge =
        Math.abs((roundConfig.baseSpeed || 1.0) - 1.0) > 0.01 ||
        (roundConfig.speedMode && roundConfig.speedMode !== 'constant') ||
        Boolean(roundConfig.isTrial) ||
        Boolean(run && run.mode === 'ura' && run.uraGimmick && run.uraGimmick.id === 'crazy_time');
      if (hasPart(run, 'mod_speedometer') && isSpeedChallenge) {
        subtotal += 40;
        bonusBallsEarned += 1;
        triggeredParts.push('mod_speedometer');
      }

      // 🟣 連撃の契約
      const streakEcoPow = getPartEffectivePower(run, 'eco_streak_pt');
      if (streakEcoPow > 0) {
        const streakMult = nextStreak >= 5 || nextStageCombo >= 3 ? 1.5 : 1;
        subtotal += Math.min(5, Math.max(1, nextStageCombo)) * streakEcoPow * 5 * streakMult;
        triggeredParts.push('eco_streak_pt');
      }

      // 🟡 狙撃手の報酬
      const precPow = getPartEffectivePower(run, 'eco_precision_pt');
      if (precPow > 0 && (absDelta <= 0.07 || grade === 'JUST')) {
        subtotal += precPow * (grade === 'JUST' ? 60 : 28);
        triggeredParts.push('eco_precision_pt');
      }

      // 🟡 技巧共鳴 bonus
      if (syn.has('precision') && (absDelta <= 0.07 || grade === 'JUST')) {
        subtotal += 20;
      }

      // 🟢 序盤の収穫
      const evenPow = getPartEffectivePower(run, 'eco_even_pt');
      if (evenPow > 0 && digits.isEvenLast) {
        subtotal += evenPow * 22;
        triggeredParts.push('eco_even_pt');
      }

      // 🟡 双子のダイス
      const repPow = getPartEffectivePower(run, 'eco_repdigit_pt');
      if (repPow > 0) {
        if (digits.isRepdigit) {
          subtotal += repPow * 80;
          bonusBallsEarned += 1;
          triggeredParts.push('eco_repdigit_pt');
        }
        if (absDelta <= 0.05) {
          subtotal += 40;
          triggeredParts.push('eco_repdigit_pt');
        }
      }

      // 🟡 幸運のセブン
      const l7Pow = getPartEffectivePower(run, 'eco_lucky7_pt');
      if (l7Pow > 0) {
        if (digits.sevenCount > 0) {
          subtotal += digits.sevenCount * l7Pow * 70;
          bonusBallsEarned += digits.sevenCount;
          if (digits.sevenCount >= 2) freeTicketsEarned += 1;
        } else if (rng() < 0.25) {
          bonusBallsEarned += 1;
        }
        triggeredParts.push('eco_lucky7_pt');
      }

      // ==================== V38 CONDITIONAL BASE-SCORE (+ / -) CARDS ====================
      const tryIndex = (run.stageTriesUsed || 0) + 1;
      const triesRemainingBefore = Math.max(1, (run.stageTriesTotal || run.lives || 3) - (run.stageTriesUsed || 0));

      // 1) 🟢R 先制の刻印 (早止め+28/Lv, 遅止め-14 ※ピタリ免除)
      const earlySniperPow = getPartEffectivePower(run, 'eco_early_sniper');
      if (earlySniperPow > 0) {
        if (rawDelta <= -0.005) {
          const v = earlySniperPow * 38;
          subtotal += v;
          breakdown.push({ label: '先制', value: `+${v}`, type: 'relic' });
          triggeredParts.push('eco_early_sniper');
        } else if (rawDelta >= 0.005 && delta > 0) {
          subtotal -= 8;
          breakdown.push({ label: '先制遅', value: '-8', type: 'skill' });
        }
      }

      // 2) 🟣R 残響の賭け (遅止め+32/Lv, 早止め-14 ※ピタリ免除)
      const lateGamblePow = getPartEffectivePower(run, 'eco_late_gambler');
      if (lateGamblePow > 0) {
        if (rawDelta >= 0.005) {
          const v = lateGamblePow * 38;
          subtotal += v;
          breakdown.push({ label: '残響', value: `+${v}`, type: 'relic' });
          triggeredParts.push('eco_late_gambler');
        } else if (rawDelta <= -0.005 && delta < 0) {
          subtotal -= 8;
          breakdown.push({ label: '残響早', value: '-8', type: 'skill' });
        }
      }

      // 3) 🔴R 奇数の拍動 (末尾奇数+24/Lv, 偶数-10 ※ピタリ賞免除)
      const oddPow = getPartEffectivePower(run, 'eco_odd_pulse');
      if (oddPow > 0) {
        if (digits.isOddLast) {
          const v = oddPow * 34;
          subtotal += v;
          breakdown.push({ label: '奇数', value: `+${v}`, type: 'relic' });
          triggeredParts.push('eco_odd_pulse');
        } else if (grade !== 'JUST') {
          subtotal -= 10;
          breakdown.push({ label: '偶数減', value: '-10', type: 'skill' });
        }
      }

      // 4) 🟢R 初撃の閃き (1〜3投目+30/Lv, 5投目以降-10)
      const firstStrikePow = getPartEffectivePower(run, 'eco_first_strike');
      if (firstStrikePow > 0) {
        if (tryIndex <= 3) {
          const v = firstStrikePow * 38;
          subtotal += v;
          breakdown.push({ label: '初撃', value: `+${v}`, type: 'relic' });
          triggeredParts.push('eco_first_strike');
        } else if (tryIndex >= 5) {
          subtotal -= 10;
          breakdown.push({ label: '息切れ', value: '-10', type: 'skill' });
        }
      }

      // 5) 🔵SR 中盤の職人芸 (S4..7 or target>=3.50 -> +45/Lv, target<=2.50 -> -14)
      const midSweetPow = getPartEffectivePower(run, 'eco_mid_sweetspot');
      if (midSweetPow > 0) {
        if ((roundConfig.round >= 4 && roundConfig.round <= 7) || roundConfig.target >= 3.5) {
          const v = midSweetPow * 60;
          subtotal += v;
          breakdown.push({ label: '職人', value: `+${v}`, type: 'relic' });
          triggeredParts.push('eco_mid_sweetspot');
        } else if (roundConfig.target <= 2.5) {
          subtotal -= 14;
          breakdown.push({ label: '短時間減', value: '-14', type: 'skill' });
        }
      }

      // 6) 🟡SR 零の刻印 (0の数×45/Lv, 0無し-8)
      const zeroDigPow = getPartEffectivePower(run, 'eco_zero_digit_base');
      if (zeroDigPow > 0) {
        if (digits.zeroCount > 0) {
          const v = digits.zeroCount * zeroDigPow * 70;
          subtotal += v;
          breakdown.push({ label: `零×${digits.zeroCount}`, value: `+${v}`, type: 'relic' });
          triggeredParts.push('eco_zero_digit_base');
        } else {
          subtotal += 15;
          breakdown.push({ label: '零無', value: '+15', type: 'relic' });
        }
      }

      // 7) 🟣SR 背水の礎 (ラスト1投 or 赤♥2以下 -> +55/Lv, 余裕時-12)
      const lastStandPow = getPartEffectivePower(run, 'eco_last_stand_base');
      if (lastStandPow > 0) {
        if (triesRemainingBefore <= 1 || run.lives <= 2) {
          const v = lastStandPow * 100;
          subtotal += v;
          breakdown.push({ label: '背水', value: `+${v}`, type: 'relic' });
          triggeredParts.push('eco_last_stand_base');
        } else {
          subtotal += 20;
          breakdown.push({ label: '備え', value: '+20', type: 'relic' });
        }
      }

      // 8) 🔴SR 硝子の大砲 (±0.07s以内/JUST +58/Lv, ±0.13s超 -18)
      const glassPow = getPartEffectivePower(run, 'eco_glass_cannon');
      if (glassPow > 0) {
        if (absDelta <= 0.07 || grade === 'JUST') {
          const v = glassPow * 95;
          subtotal += v;
          breakdown.push({ label: '硝子砲', value: `+${v}`, type: 'relic' });
          triggeredParts.push('eco_glass_cannon');
        } else if (absDelta > 0.13) {
          subtotal -= 18;
          breakdown.push({ label: '硝子砕', value: '-18', type: 'skill' });
        }
      }

      // 9) 🔵SSR 長針の支配者 (target>=3.20 -> +85/Lv, target<2.60 -> -25)
      const highTgtPow = getPartEffectivePower(run, 'eco_high_target_hunter');
      if (highTgtPow > 0) {
        if (roundConfig.target >= 3.2) {
          const v = highTgtPow * 125;
          subtotal += v;
          breakdown.push({ label: '長針', value: `+${v}`, type: 'relic' });
          triggeredParts.push('eco_high_target_hunter');
        } else if (roundConfig.target < 2.6) {
          subtotal -= 10;
          breakdown.push({ label: '短計測', value: '-10', type: 'skill' });
        }
      }

      // 10) 🟣SSR 連撃の鍛冶炉 (ステージ3連続目以降 +75/Lv, コンボ0時 -18)
      const anvilPow = getPartEffectivePower(run, 'eco_combo_anvil');
      if (anvilPow > 0) {
        if (nextStageCombo >= 3) {
          const v = anvilPow * 140;
          subtotal += v;
          breakdown.push({ label: '鍛冶炉', value: `+${v}`, type: 'relic' });
          triggeredParts.push('eco_combo_anvil');
        } else if (nextStageCombo === 1) {
          subtotal -= 18;
          breakdown.push({ label: '冷炉', value: '-18', type: 'skill' });
        }
      }

      // 11) 🔴SSR 闇の鋳造炉 (非表示 +65/Lv, 表示中 -25)
      const pureBlind = Boolean(wasBlinded && !hasPart(run, 'mod_full_display'));
      const darkFoundryPow = getPartEffectivePower(run, 'eco_dark_foundry');
      if (darkFoundryPow > 0) {
        if (pureBlind) {
          const v = darkFoundryPow * 100;
          subtotal += v;
          breakdown.push({ label: '闇鋳造', value: `+${v}`, type: 'relic' });
          triggeredParts.push('eco_dark_foundry');
        } else {
          subtotal -= 25;
          breakdown.push({ label: '光減', value: '-25', type: 'skill' });
        }
      }

      // 12) 🟡UR クロノスの出納帳 (GREAT以上±0.11s/JUSTで桁和×6 + ±0.05sで+55, セーフ±0.11s超で-15のみ)
      if (hasPart(run, 'eco_chronos_ledger')) {
        if (absDelta <= 0.11 || grade === 'JUST') {
          const sumBonus = digits.digitSum * 10 + (absDelta <= 0.05 || grade === 'JUST' ? 80 : 0);
          subtotal += sumBonus;
          breakdown.push({ label: '出納帳', value: `+${sumBonus}`, type: 'relic' });
          triggeredParts.push('eco_chronos_ledger');
        } else {
          subtotal -= 15;
          breakdown.push({ label: '帳簿減', value: '-15', type: 'skill' });
        }
      }

      // 🟢SR 号砲の一撃: landing the first stop powers the whole stage
      const salvoPow = getPartEffectivePower(run, 'eco_opening_salvo');
      if (salvoPow > 0 && hasOpeningMomentum(run)) {
        const v = salvoPow * 32;
        subtotal += v;
        breakdown.push({ label: '号砲', value: `+${v}`, type: 'relic' });
        triggeredParts.push('eco_opening_salvo');
      }

      // 🟡SSR 匠の連環: grows while every stop in the stage stays GREAT or better
      const chainPow = getPartEffectivePower(run, 'eco_master_chain');
      if (chainPow > 0 && grade !== 'SAFE') {
        const v = Math.min(5, (run.stageFineChain || 0) + 1) * (45 + (chainPow - 1) * 20);
        subtotal += v;
        breakdown.push({ label: '連環', value: `+${v}`, type: 'relic' });
        triggeredParts.push('eco_master_chain');
      }

      // 🔴R 身軽の心得: every free slot (max 4) is worth base points
      const freeSlots = getLightLoadSlots(run);
      if (freeSlots > 0) {
        const v = freeSlots * (18 + (getPartEffectivePower(run, 'eco_light_load') - 1) * 8);
        subtotal += v;
        breakdown.push({ label: `空き${freeSlots}枠`, value: `+${v}`, type: 'relic' });
        triggeredParts.push('eco_light_load');
      }

      // 🟡SR ラブダイナミクス: total heroine affection hearts earned in this run boost base score!
      const lovePow = getPartEffectivePower(run, 'eco_love_dynamics');
      if (lovePow > 0) {
        const hearts = Math.min(10, getRunTotalAffection(run));
        if (hearts > 0) {
          const v = hearts * (12 + (lovePow - 1) * 6);
          subtotal += v;
          breakdown.push({ label: `好感♥×${hearts}`, value: `+${v}`, type: 'relic' });
          triggeredParts.push('eco_love_dynamics');
        }
      }

      // 🟢R 寄り道の切符: base points on the stage right after a random event
      const detourPow = getPartEffectivePower(run, 'eco_detour_ticket');
      if (detourPow > 0 && isStageAfterEvent(run, roundConfig.round)) {
        const v = getDetourTicketBonus(detourPow);
        subtotal += v;
        breakdown.push({ label: '寄り道', value: `+${v}`, type: 'relic' });
        triggeredParts.push('eco_detour_ticket');
      }

      // Stage 5 Precision Trial: fair 1.00x clock — GREAT+ gets bonus base pts, SAFE still keeps combo at half score!
      if (roundConfig.precisionTrial) {
        if ((grade === 'JUST' || grade === 'PERFECT' || grade === 'GREAT') && roundConfig.trialGreatBonus > 0) {
          subtotal += roundConfig.trialGreatBonus;
          breakdown.push({ label: '🎯精密', value: `+${roundConfig.trialGreatBonus}`, type: 'relic' });
        }
      }

      // 🧪 Counterfeit Chimera flat base score & parity curse demerits
      const forgedEntries = getEquippedForgedEntries(run);
      for (const entry of forgedEntries) {
        const bDelta = Math.round(((entry.chimera.mods && entry.chimera.mods.baseScoreDelta) || 0) * entry.goldMult);
        if (bDelta !== 0) {
          subtotal += bDelta;
          breakdown.push({ label: '🧪偽造', value: `${bDelta > 0 ? '+' : ''}${bDelta}`, type: 'relic' });
        }
        for (const dm of entry.chimera.demerits || []) {
          if (dm.type === 'parity_curse' && grade !== 'JUST') {
            const hitCurse = (dm.parity === 'even' && digits.isEvenLast) || (dm.parity === 'odd' && digits.isOddLast);
            if (hitCurse) {
              subtotal -= Math.round(dm.value || 14);
              breakdown.push({ label: '🧪混線減', value: `-${Math.round(dm.value || 14)}`, type: 'skill' });
            }
          }
        }
        triggeredParts.push(entry.id);
      }

      // 💬 Intermission Hangout & Random Event flat base score bonuses
      const evScore = getCombinedEventStageMods(run, roundConfig.round);
      if (evScore) {
        if (evScore.baseScoreDelta) {
          subtotal += evScore.baseScoreDelta;
          breakdown.push({ label: '💬道中', value: `${evScore.baseScoreDelta > 0 ? '+' : ''}${evScore.baseScoreDelta}`, type: 'relic' });
        }
        if (evScore.nearBaseBonus && (absDelta <= 0.07 || grade === 'JUST')) {
          subtotal += evScore.nearBaseBonus;
          breakdown.push({ label: '💬照準', value: `+${evScore.nearBaseBonus}`, type: 'relic' });
        }
        if (evScore.earlyStopBonus && rawDelta <= 0) {
          subtotal += evScore.earlyStopBonus;
          breakdown.push({ label: '💬早撃', value: `+${evScore.earlyStopBonus}`, type: 'relic' });
        }
        if (evScore.lateStopBonus && rawDelta >= 0) {
          subtotal += evScore.lateStopBonus;
          breakdown.push({ label: '💬後出', value: `+${evScore.lateStopBonus}`, type: 'relic' });
        }
        if (evScore.justExtraBase && grade === 'JUST') {
          subtotal += evScore.justExtraBase;
          breakdown.push({ label: '💬極致', value: `+${evScore.justExtraBase}`, type: 'relic' });
        }
      }

      subtotal = Math.max(5, subtotal);

      let mult = 1.0;

      if (roundConfig.precisionTrial && grade === 'SAFE') {
        const sm = roundConfig.safeScoreMult !== undefined ? roundConfig.safeScoreMult : 0.5;
        mult *= sm;
        breakdown.push({ label: '🎯セーフ半減', value: `×${sm}`, type: 'skill' });
      }

      // 🟢 序盤の収穫 STAGE 1..4 +16%
      if (evenPow > 0 && roundConfig.round <= 4) mult *= 1.16;

      // 🔵 警告の蒼輪: +24% on stopping while lit
      if (hasPart(run, 'mod_countdown_ring') && wasApproachingAlert) {
        mult *= 1.1;
        breakdown.push({ label: '蒼輪', value: '+10%', type: 'relic' });
        triggeredParts.push('mod_countdown_ring');
      }

      // 🟣 粘り腰の呪印 & 停滞の楔
      if (hasPart(run, 'ast_late_pad') && run.lives <= 2) {
        mult *= 1.25;
        triggeredParts.push('ast_late_pad');
      }
      if (hasPart(run, 'ast_shrink_brake') && roundConfig.round >= 5) {
        mult *= 1.16;
        triggeredParts.push('ast_shrink_brake');
      }

      // 🟡 双子のダイス & 幸運のセブン + 零秒の奇跡
      if (repPow > 0) mult *= round2(1 + repPow * 0.2);
      if (l7Pow > 0) mult *= 1.2;
      if (hasPart(run, 'ast_zero_miracle') && grade === 'JUST') {
        mult *= 1.6;
        triggeredParts.push('ast_zero_miracle');
      }

      // 🔴 強欲の契約書 (+42%/Lv + 20% free ball!)
      const greedPow = getPartEffectivePower(run, 'eco_discount');
      if (greedPow > 0) {
        mult *= round2(1 + greedPow * 0.7);
        if (rng() < 0.2) bonusBallsEarned += 1;
        triggeredParts.push('eco_discount');
      }

      // 🔴 心眼の極意 (1.38/1.63/1.88x) & 🔵 紅の秒針 (70%針消灯後 1.35x) & 🔵 残像のコンマ計 (暗転後 1.35x)
      const blindPow = getPartEffectivePower(run, 'eco_blind_master');
      if (blindPow > 0 && pureBlind) {
        const bMult = round2(1.38 + (blindPow - 1) * 0.25);
        mult *= bMult;
        breakdown.push({ label: '心眼', value: `×${bMult}`, type: 'relic' });
        triggeredParts.push('eco_blind_master');
      }
      if (handBlackoutActive) {
        mult *= 1.6;
        breakdown.push({ label: '紅針暗転', value: '×1.6', type: 'relic' });
        triggeredParts.push('mod_analog_hand');
      }
      if (hasPart(run, 'mod_tenth_digit') && wasBlackout) {
        mult *= 1.1;
        breakdown.push({ label: '残像暗転', value: '×1.1', type: 'relic' });
        triggeredParts.push('mod_tenth_digit');
      }

      // 🟡UR 禁断の全知眼: ±0.04s -> 1.45x + ball, sloppy -> -22%
      if (hasPart(run, 'mod_full_display')) {
        if (absDelta <= 0.04 || grade === 'JUST') {
          mult *= 1.45;
          bonusBallsEarned += 1;
          triggeredParts.push('mod_full_display');
        } else {
          mult *= 0.78;
        }
      }

      // 🟣UR 終焉の黄金王冠 (1.65x -> S6+ 2.0x -> Gold Sleeve 2.4x)
      if (hasPart(run, 'eco_golden_all')) {
        const isGold = isGoldPart(run, 'eco_golden_all');
        const gMult = isGold ? 2.4 : roundConfig.round >= 6 ? 2.0 : 1.65;
        mult *= gMult;
        triggeredParts.push('eco_golden_all');
        if (isGold || nextStreak % 2 === 0) freeTicketsEarned += 1;
      }

      // ==================== V94 BUILD-DEFINING CARDS ====================
      if (hasPart(run, 'eco_dawn_crown')) {
        if (hasOpeningMomentum(run)) mult *= 1.3;
        triggeredParts.push('eco_dawn_crown');
      }
      // 🔴SSR 災禍の契約: event drawbacks and curses turn into score
      const calamityPow = getPartEffectivePower(run, 'eco_calamity_pact');
      if (calamityPow > 0 && isUnderEventHardship(run, roundConfig.round)) {
        const m = getCalamityPactMult(calamityPow);
        mult *= m;
        breakdown.push({ label: '災禍', value: `×${m}`, type: 'relic' });
        triggeredParts.push('eco_calamity_pact');
      }

      // 🟣SSR 語り部の手帳: every event met in this run adds score
      const taleMult = getStorytellerMult(run);
      if (taleMult > 1) {
        mult *= taleMult;
        breakdown.push({ label: '語り部', value: `×${taleMult}`, type: 'relic' });
        triggeredParts.push('eco_storyteller_note');
      }

      if (hasPart(run, 'eco_rainbow_gear')) {
        const colors = getEquippedColorCount(run);
        const rMult = round2(1 + colors * 0.18);
        mult *= rMult;
        breakdown.push({ label: `${colors}色`, value: `×${rMult}`, type: 'relic' });
        triggeredParts.push('eco_rainbow_gear');
      }
      if (hasPart(run, 'eco_void_king') && pureBlind) {
        const vMult = round2(1.4 + Math.min(5, nextStageCombo) * 0.25);
        mult *= vMult;
        breakdown.push({ label: '無明', value: `×${vMult}`, type: 'relic' });
        triggeredParts.push('eco_void_king');
      }
      if (hasPart(run, 'mod_slowmo_unit') && wasSlowmo) mult *= 1.3;
      if (hasPart(run, 'ast_time_slow')) mult *= round2(1 + Math.min(10, nextStreak) * 0.03);

      // 5-Color Archetype Resonance score multipliers!
      if (syn.has('early') && hasOpeningMomentum(run)) mult *= 1.5;
      if (syn.has('mid') && roundConfig.isTrial) mult *= 1.25;
      if (syn.has('late') && (roundConfig.round >= 7 || nextStreak >= 5)) mult *= 1.25;
      if (syn.has('risk') && pureBlind) mult *= 1.2;

      // Gold Sleeve bonus on maxLv:1 instrument cards (2x sleeve balanced)
      if (!isNakedActive(run) && (run.goldToggleInstruments || 0) > 0) {
        mult *= round2(1 + run.goldToggleInstruments * 0.22);
      }

      // Charm PT% bonus
      const charmPtPct = getEffectiveCharmBonus(run).ptPct || 0;
      if (charmPtPct > 0) mult *= round2(1 + charmPtPct / 100);

      // 🌑 Ura Gimmick: Downer Parameter (base multiplier x0.8)
      if (run && run.mode === 'ura' && run.uraGimmick && run.uraGimmick.id === 'downer_param') {
        mult *= run.uraGimmick.scoreMult || 0.8;
      }

      // 💸 Demerit: Time Tax (-16%/Lv)
      const taxLv = getDemeritLevel(run, 'cur_tax_debt');
      if (taxLv > 0) {
        mult *= Math.max(0.35, round2(1 - taxLv * 0.16));
      }

      // 🌙 Grand Complication: Perpetual Calendar ON -> base x1.1
      if (isComplicationActive(run, 'perpetual_calendar')) {
        mult *= (Data.URA_CONFIG && Data.URA_CONFIG.calendarBaseMult) || 1.1;
      }

      // ⚙️ Grand Complication: Tourbillon ON -> base x1.2
      if (isComplicationActive(run, 'tourbillon')) {
        mult *= (Data.URA_CONFIG && Data.URA_CONFIG.tourbillonBaseMult) || 1.2;
      }

      // 🔔 Minute Repeater 0.22 pending 2x score boost!
      if (consumedRepeaterDouble) {
        mult *= 2.0;
        breakdown.push({ label: '🔔0.22倍増', value: '×2.0', type: 'relic' });
      }

      // 🧪 Counterfeit Chimera score multipliers & sloppy_penalty demerit
      for (const entry of forgedEntries) {
        const rawSm = (entry.chimera.mods && entry.chimera.mods.scoreMult) || 1.0;
        const effSm = entry.goldMult > 1 && rawSm > 1 ? 1 + (rawSm - 1) * entry.goldMult : rawSm;
        if (Math.abs(effSm - 1.0) > 0.005) {
          mult *= effSm;
        }
        for (const dm of entry.chimera.demerits || []) {
          if (dm.type === 'sloppy_penalty' && absDelta > 0.1 && grade !== 'JUST') {
            mult *= dm.value || 0.7;
            breakdown.push({ label: '🧪粗雑減', value: `×${dm.value || 0.7}`, type: 'skill' });
          }
        }
      }

      // 💬 Intermission Hangout & Random Event score multipliers & demerit penalties
      if (evScore) {
        if (evScore.scoreMult && Math.abs(evScore.scoreMult - 1.0) > 0.005) {
          mult *= evScore.scoreMult;
        }
        if (evScore.safeScoreMult && Math.abs(evScore.safeScoreMult - 1.0) > 0.005 && grade === 'SAFE') {
          mult *= evScore.safeScoreMult;
          breakdown.push({ label: '💬セーフ減', value: `×${round2(evScore.safeScoreMult)}`, type: 'skill' });
        }
        if (evScore.sloppyScoreMult && Math.abs(evScore.sloppyScoreMult - 1.0) > 0.005 && absDelta > 0.11 && grade !== 'JUST') {
          mult *= evScore.sloppyScoreMult;
          breakdown.push({ label: '💬雑止減', value: `×${round2(evScore.sloppyScoreMult)}`, type: 'skill' });
        }
      }

      // Trial gimmick stages award bonus Meta PT & Free Ticket (do NOT inflate stage clear score!)
      if (roundConfig.isTrial && roundConfig.trial) {
        freeTicketsEarned += 1;
      }

      const ballChance = getEffectiveCharmBonus(run).shatekiBallChance || 0;
      if (ballChance > 0 && rng() * 100 < ballChance) bonusBallsEarned += 1;

      stagePointsEarned = Math.max(1, Math.round(subtotal * mult * comboDoublingMult));
      pointsEarned = stagePointsEarned;
    }

    return {
      success: inWindow,
      grade,
      timedOut,
      zeroMiracle,
      paradigmSaved,
      repeaterProc,
      consumedRepeaterDouble,
      consumedRepeaterHand,
      wasBlinded,
      rawElapsed: round2(rawElapsed),
      rawDelta: round3(rawDelta),
      effectiveTime,
      delta,
      absDelta,
      magnetApplied,
      digits,
      windows,
      nextStreak,
      nextStageCombo,
      comboDoublingMult,
      stagePointsEarned,
      pointsEarned,
      freeTicketsEarned,
      bonusBallsEarned,
      triggeredParts: Array.from(new Set(triggeredParts)),
      breakdown,
    };
  }

  // ==================== ANTI-GRAVITY ROULETTE STONE EVALUATOR ====================
  const ROULETTE_WEDGES = [
    { id: 'just', label: 'JUST!', grade: 'JUST', scoreMult: 1.0, color: '#ffb800' },
    { id: 'great1', label: 'GREAT', grade: 'GREAT', scoreMult: 1.0, color: '#00e68a' },
    { id: 'perf1', label: 'PERF', grade: 'PERFECT', scoreMult: 1.0, color: '#00e5ff' },
    { id: 'safe', label: 'SAFE', grade: 'SAFE', scoreMult: 1.0, color: '#4ade80' },
    { id: 'jackpot', label: '×2 JUST', grade: 'JUST', scoreMult: 2.0, color: '#f472b6' },
    { id: 'great2', label: 'GREAT', grade: 'GREAT', scoreMult: 1.0, color: '#00e68a' },
    { id: 'miss', label: 'MISS', grade: 'MISS', scoreMult: 0, color: '#ff3355' },
    { id: 'perf2', label: 'PERF', grade: 'PERFECT', scoreMult: 1.0, color: '#00e5ff' },
  ];

  function evaluateAntiGravityRoulette({ wedgeIndex = 0, roundConfig, run, rng = Math.random }) {
    const idx = ((Math.floor(Number(wedgeIndex) || 0) % ROULETTE_WEDGES.length) + ROULETTE_WEDGES.length) % ROULETTE_WEDGES.length;
    const wedge = ROULETTE_WEDGES[idx];
    const target = (roundConfig && roundConfig.target) || 3.0;
    const windows = getEffectiveWindows((roundConfig && roundConfig.round) || 1, run, false);
    const paradigmSaved = wedge.grade === 'MISS' && Boolean(run && run.stageParadigmActive && !isNakedActive(run));
    const inWindow = wedge.grade !== 'MISS' || paradigmSaved;
    const grade = paradigmSaved ? 'SAFE' : wedge.grade;
    const nextStreak = inWindow ? run.streak + 1 : 0;
    const nextStageCombo = inWindow ? (run.stageCombo || 0) + 1 : 0;
    const consumedRepeaterDouble = Boolean(run && run.repeaterNextDouble && !isNakedActive(run));
    const consumedRepeaterHand = Boolean(run && run.repeaterNextHand && !isNakedActive(run));

    let stagePointsEarned = 0;
    let comboDoublingMult = 1;
    let bonusBallsEarned = 0;
    const breakdown = [{ label: '🌀ルーレット', value: wedge.label, type: 'skill' }];

    if (inWindow) {
      const gradeScoreMap = Data.SHATEKI_CONFIG.baseGradeScore || { JUST: 100, PERFECT: 75, GREAT: 50, SAFE: 30 };
      let subtotal = paradigmSaved ? 30 : gradeScoreMap[grade] || 30;
      comboDoublingMult = getComboDoublingMult((roundConfig && roundConfig.round) || 1, nextStageCombo - 1, run);
      let mult = paradigmSaved ? 1.0 : wedge.scoreMult || 1.0;

      const charmPtPct = getEffectiveCharmBonus(run).ptPct || 0;
      if (charmPtPct > 0) mult *= round2(1 + charmPtPct / 100);
      if (run && run.mode === 'ura' && run.uraGimmick && run.uraGimmick.id === 'downer_param') {
        mult *= run.uraGimmick.scoreMult || 0.8;
      }
      const taxLv = getDemeritLevel(run, 'cur_tax_debt');
      if (taxLv > 0) mult *= Math.max(0.35, round2(1 - taxLv * 0.16));
      if (isComplicationActive(run, 'perpetual_calendar')) mult *= 1.1;
      if (isComplicationActive(run, 'tourbillon')) mult *= 1.2;
      if (consumedRepeaterDouble) mult *= 2.0;

      const ballChance = getEffectiveCharmBonus(run).shatekiBallChance || 0;
      if (ballChance > 0 && rng() * 100 < ballChance) bonusBallsEarned += 1;

      stagePointsEarned = Math.max(1, Math.round(subtotal * mult * comboDoublingMult));
    }

    return {
      success: inWindow,
      grade,
      isRoulette: true,
      rouletteWedge: wedge,
      rouletteIndex: idx,
      timedOut: false,
      zeroMiracle: false,
      paradigmSaved,
      repeaterProc: null,
      consumedRepeaterDouble,
      consumedRepeaterHand,
      wasBlinded: false,
      rawElapsed: target,
      effectiveTime: target,
      delta: 0,
      absDelta: 0,
      magnetApplied: 0,
      digits: inspectDigits(target),
      windows,
      nextStreak,
      nextStageCombo,
      comboDoublingMult,
      stagePointsEarned,
      pointsEarned: stagePointsEarned,
      freeTicketsEarned: 0,
      bonusBallsEarned,
      triggeredParts: [],
      breakdown,
    };
  }

  // ==================== VAMPIRE SURVIVORS 4-CHOICE (CALIBRATED SCORE-CARD DROP RATE!) ====================
  const SCORE_BOOSTER_PART_IDS = new Set([
    'eco_even_pt',
    'eco_streak_pt',
    'eco_precision_pt',
    'eco_repdigit_pt',
    'eco_lucky7_pt',
    'eco_blind_master',
    'eco_discount',
    'eco_golden_all',
    'ast_zero_miracle',
    'mod_analog_hand',
    'mod_tenth_digit',
    'mod_full_display',
    // v38 conditional base-score cards (fair unified score-draft throttling!)
    'eco_early_sniper',
    'eco_late_gambler',
    'eco_odd_pulse',
    'eco_first_strike',
    'eco_mid_sweetspot',
    'eco_zero_digit_base',
    'eco_last_stand_base',
    'eco_glass_cannon',
    'eco_high_target_hunter',
    'eco_combo_anvil',
    'eco_dark_foundry',
    'eco_chronos_ledger',
    'eco_opening_salvo',
    'eco_dawn_crown',
    'eco_master_chain',
    'eco_void_king',
    'eco_rainbow_gear',
    'eco_light_load',
    'eco_detour_ticket',
    'eco_calamity_pact',
    'eco_storyteller_note',
  ]);

  function rollStageChoices(
    run,
    meta,
    count = Data.SHATEKI_CONFIG.stageChoiceCount || 4,
    rng = Math.random,
    options = {}
  ) {
    const unlockedSet = new Set(meta && meta.unlockedParts ? meta.unlockedParts : getDefaultUnlockedPartIds());
    // Event cards do nothing while events are OFF, so they are never offered then.
    const eligible = Data.PARTS.filter(
      (p) =>
        unlockedSet.has(p.id) &&
        getPartLevel(run, p.id) < p.maxLv &&
        !(p.eventCard && run && run.eventsEnabled === false)
    );

    const archCounts = getArchetypeCounts(run && run.parts);
    const luckBoost = Math.min(0.55, (run.round || 1) * 0.04);
    const scoreWeight = Data.SHATEKI_CONFIG.scoreCardDraftWeight || 0.36;

    const weightOf = (p) => {
      const base = Data.RARITY[p.rarity].weight;
      let w = p.rarity === 'R' ? Math.max(26, base * (1 - luckBoost * 0.45)) : base * (1 + luckBoost * 0.75);
      // Control point-booster card drop rate so naked S10 clear rate stays around ~5% (meta charms/starters push it higher!)
      if (SCORE_BOOSTER_PART_IDS.has(p.id)) w *= scoreWeight;
      if (getPartLevel(run, p.id) > 0) w *= 1.15;
      if ((archCounts[p.archetype] || 0) > 0) w *= 1.25;
      // Avoid anti-synergy draft trolling between permanent full-display and pure blind builds
      const ownsBlindCore = hasPart(run, 'eco_dark_foundry') || hasPart(run, 'eco_blind_master');
      if (ownsBlindCore && p.id === 'mod_full_display') w *= 0.35;
      if (hasPart(run, 'mod_full_display') && (p.id === 'eco_dark_foundry' || p.id === 'eco_blind_master')) w *= 0.35;
      const boostPct = getStockDraftBoostPct(meta, p);
      if (boostPct > 0) w *= 1 + boostPct / 100;
      return w;
    };

    const excludeSet = new Set(options && options.excludePartIds ? options.excludePartIds : []);
    const primaryPool = excludeSet.size > 0 ? eligible.filter((p) => !excludeSet.has(p.id)) : [...eligible];
    const fallbackPool = excludeSet.size > 0 ? eligible.filter((p) => excludeSet.has(p.id)) : [];
    const picked = [];

    const drawFrom = (pool) => {
      while (picked.length < count && pool.length > 0) {
        const totalW = pool.reduce((sum, p) => sum + weightOf(p), 0);
        let roll = rng() * totalW;
        let idx = 0;
        for (let i = 0; i < pool.length; i++) {
          roll -= weightOf(pool[i]);
          if (roll <= 0) {
            idx = i;
            break;
          }
        }
        const part = pool.splice(idx, 1)[0];
        const prevLv = getPartLevel(run, part.id);
        picked.push({
          part,
          prevLv,
          nextLv: prevLv + 1,
          isNew: prevLv === 0,
        });
      }
    };

    drawFrom(primaryPool);
    if (picked.length < count && fallbackPool.length > 0) {
      drawFrom(fallbackPool);
    }
    return picked;
  }

  function getStageChoiceRerollInfo(run) {
    if (!run) {
      return {
        cost: 40,
        baseCost: 40,
        mult: 1,
        rerollsUsed: 0,
        stageScore: 0,
        quota: 80,
        canAfford: false,
        afterScore: 0,
      };
    }
    recomputeStageScore(run);
    const stageScore = run.stageScore || 0;
    const quota = run.stageQuota || getStageQuota(run.round || 1);
    const rerollsUsed = Math.max(0, Math.floor(run.stageChoiceRerolls || 0));
    const baseCost = Math.max(40, Math.round((quota * 0.4) / 10) * 10);
    // Escalating per-stage reroll multiplier: 1.0x -> 1.6x -> 2.4x -> 3.2x -> 4.0x...
    const mult = 1 + rerollsUsed * 0.6 + (rerollsUsed >= 2 ? (rerollsUsed - 1) * 0.2 : 0);
    const cost = Math.max(40, Math.round((baseCost * mult) / 10) * 10);
    const canAfford = stageScore >= cost;
    return {
      cost,
      baseCost,
      mult,
      rerollsUsed,
      stageScore,
      quota,
      canAfford,
      afterScore: Math.max(0, stageScore - cost),
    };
  }

  function rerollStageChoices(
    run,
    meta,
    { excludePartIds = [], count = Data.SHATEKI_CONFIG.stageChoiceCount || 4, rng = Math.random } = {}
  ) {
    if (!run) return { ok: false, reason: 'no_run' };
    const info = getStageChoiceRerollInfo(run);
    if (!info.canAfford) {
      return { ok: false, reason: 'insufficient_score', ...info };
    }
    const choices = rollStageChoices(run, meta, count, rng, { excludePartIds });
    if (choices.length === 0) {
      return { ok: false, reason: 'no_choices', ...info };
    }
    run.stageSpentScore = (run.stageSpentScore || 0) + info.cost;
    run.stageChoiceRerolls = info.rerollsUsed + 1;
    recomputeStageScore(run);
    return {
      ok: true,
      choices,
      costPaid: info.cost,
      stageScore: run.stageScore,
      rerollsUsed: run.stageChoiceRerolls,
      nextInfo: getStageChoiceRerollInfo(run),
    };
  }

  function applyStageChoice(run, partId, { forceIgnoreSlots = false } = {}) {
    const part = Data.PART_MAP[partId];
    if (!part) return null;
    const prevLv = getPartLevel(run, partId);
    if (prevLv >= part.maxLv) return null;
    if (!forceIgnoreSlots && prevLv === 0 && !canFitCardInRun(run, partId)) {
      return { ok: false, reason: 'slots_full', neededSlots: getCardSlotCost(part) };
    }
    const newLv = prevLv + 1;
    run.parts[partId] = newLv;
    run.stagePicks = (run.stagePicks || 0) + 1;
    if (partId === 'ast_rewind' || partId === 'eco_golden_all') run.rewindCharges = (run.rewindCharges || 0) + 1;
    if (part.isForged) {
      if (!run.forgedSpecs) run.forgedSpecs = {};
      run.forgedSpecs[partId] = part;
      const tp = (part.chimera && part.chimera.traitParts) || {};
      if ((tp.ast_rewind || 0) >= 0.5) run.rewindCharges = (run.rewindCharges || 0) + 1;
      if ((tp.eco_golden_all || 0) >= 0.5) run.rewindCharges = (run.rewindCharges || 0) + 1;
    }
    return { ok: true, part, prevLv, newLv, isNew: prevLv === 0 };
  }

  function removeRunPart(run, partId) {
    if (!run || !run.parts || !run.parts[partId]) return false;
    delete run.parts[partId];
    if (run.goldParts && run.goldParts[partId]) {
      const part = Data.PART_MAP[partId];
      if (part && part.maxLv === 1 && partId !== 'eco_golden_all') {
        run.goldToggleInstruments = Math.max(0, (run.goldToggleInstruments || 0) - run.goldParts[partId]);
      }
      run.goldCount = Math.max(0, (run.goldCount || 0) - run.goldParts[partId]);
      delete run.goldParts[partId];
    }
    return true;
  }

  function getRunCardSleeve(run, partId) {
    if (!run || !Array.isArray(run.carriedIn) || !partId) return null;
    const entry = run.carriedIn.find((e) => e && e.partId === partId && !e.discardedMidRun && e.sleeve);
    return entry ? entry.sleeve : null;
  }

  function isRunCardGuardProtected(run, partId) {
    if (!run || !Array.isArray(run.carriedIn) || !partId) return false;
    return run.carriedIn.some((e) => {
      if (!e || e.partId !== partId || e.discardedMidRun || !e.sleeve) return false;
      const sd = Data.SLEEVE_TYPES && Data.SLEEVE_TYPES[e.sleeve];
      return Boolean(sd && !sd.consumesStock);
    });
  }

  function replaceRunCardsAndApply(run, discardIds = [], newPartId, { fromInstantShateki = false, meta = null } = {}) {
    const part = Data.PART_MAP[newPartId];
    if (!part) return { ok: false, reason: 'invalid' };
    const uniqueDiscards = Array.from(new Set(discardIds)).filter((id) => getPartLevel(run, id) > 0 && id !== newPartId);
    const freed = uniqueDiscards.reduce((sum, id) => sum + getCardSlotCost(id), 0);
    const needed = getPartLevel(run, newPartId) > 0 ? 0 : getCardSlotCost(newPartId);
    const afterUsed = getRunUsedSlots(run) - freed + needed;
    if (afterUsed > getRunSlotCapacity(run)) {
      return { ok: false, reason: 'still_full', overflow: afterUsed - getRunSlotCapacity(run) };
    }
    const consumedGuardCards = [];
    for (const id of uniqueDiscards) {
      // Removing a Guard-Sleeved (non-consuming) card mid-run breaks its guard protection and consumes 1 copy from stock!
      if (Array.isArray(run.carriedIn)) {
        for (const entry of run.carriedIn) {
          if (!entry || entry.partId !== id || entry.discardedMidRun || !entry.sleeve) continue;
          const sd = Data.SLEEVE_TYPES && Data.SLEEVE_TYPES[entry.sleeve];
          if (sd && !sd.consumesStock) {
            entry.discardedMidRun = true;
            if (meta && run.deckConsumed !== false) {
              consumeOneCardFromStock(meta, id, { preferCloned: true });
            }
            consumedGuardCards.push({ partId: id, sleeve: entry.sleeve, part: Data.PART_MAP[id] || null });
          }
        }
      }
      removeRunPart(run, id);
    }
    if (consumedGuardCards.length > 0 && meta) {
      syncStarterDeckWithStock(meta);
    }
    const res = applyStageChoice(run, newPartId, { forceIgnoreSlots: true });
    if (res && res.ok) {
      res.consumedGuardCards = consumedGuardCards;
    }
    if (res && res.ok && fromInstantShateki) {
      if (!Array.isArray(run.instantPartIds)) run.instantPartIds = [];
      if (!run.instantPartIds.includes(newPartId)) run.instantPartIds.push(newPartId);
      if (Array.isArray(run.pendingInstantCards)) {
        run.pendingInstantCards = run.pendingInstantCards.filter((id) => id !== newPartId);
      }
      res.autoEquipped = resolvePendingInstantCards(run);
    }
    return res;
  }

  function claimPendingInstantCard(run, partId) {
    const part = Data.PART_MAP[partId];
    if (!run || !part) return { ok: false, reason: 'invalid' };
    const prevLv = getPartLevel(run, partId);
    const midCfg = Data.SHATEKI_CONFIG.midRunShateki || { maxLvRefundScore: 30 };

    if (prevLv >= part.maxLv) {
      const refund = midCfg.maxLvRefundScore || 30;
      run.stageSpentScore = Math.max(0, (run.stageSpentScore || 0) - refund);
      recomputeStageScore(run);
      run.rewindCharges = (run.rewindCharges || 0) + 1;
      if (Array.isArray(run.pendingInstantCards)) {
        run.pendingInstantCards = run.pendingInstantCards.filter((id) => id !== partId);
      }
      return { ok: true, status: 'max_bonus', part, refundScore: refund, gainedRewind: 1 };
    }

    if (!canFitCardInRun(run, partId)) {
      return { ok: false, reason: 'slots_full', neededSlots: getCardSlotCost(part) };
    }

    const applied = applyStageChoice(run, partId);
    if (!applied || !applied.ok) {
      return { ok: false, reason: 'slots_full', neededSlots: getCardSlotCost(part) };
    }

    if (!Array.isArray(run.instantPartIds)) run.instantPartIds = [];
    if (prevLv === 0 && !run.instantPartIds.includes(partId)) {
      run.instantPartIds.push(partId);
    }
    if (Array.isArray(run.pendingInstantCards)) {
      run.pendingInstantCards = run.pendingInstantCards.filter((id) => id !== partId);
    }
    return { ok: true, status: 'equipped', part, prevLv, newLv: applied.newLv, isNew: prevLv === 0 };
  }

  function resolvePendingInstantCards(run) {
    if (!run || !Array.isArray(run.pendingInstantCards) || run.pendingInstantCards.length === 0) return [];
    const queue = [...run.pendingInstantCards];
    const resolved = [];
    for (const pid of queue) {
      if (!run.pendingInstantCards.includes(pid)) continue;
      const part = Data.PART_MAP[pid];
      if (!part) {
        run.pendingInstantCards = run.pendingInstantCards.filter((id) => id !== pid);
        continue;
      }
      const prevLv = getPartLevel(run, pid);
      if (prevLv >= part.maxLv || canFitCardInRun(run, pid)) {
        const res = claimPendingInstantCard(run, pid);
        if (res && res.ok) resolved.push(res);
      }
    }
    return resolved;
  }

  // ==================== PACHINKO SHATEKI ENGINE (AUTO-PAY + 3/5/10 SPREAD MODES!) ====================
  function getSpreadMode(countOrId = 1) {
    return (
      Data.SHATEKI_CONFIG.spreadModes.find((m) => m.count === countOrId || m.id === countOrId) ||
      Data.SHATEKI_CONFIG.spreadModes[0]
    );
  }

  function isSpreadModeUnlocked(meta, countOrId = 1) {
    const mode = getSpreadMode(countOrId);
    if (!mode || (mode.unlockHits <= 0 && mode.unlockStreak <= 0)) return true;
    const msId = `u_spread_${mode.count}`;
    if (meta && Array.isArray(meta.unlockedMilestones) && meta.unlockedMilestones.includes(msId)) return true;
    const hits = (meta && meta.totalShatekiHits) || 0;
    const best = (meta && meta.bestStreak) || 0;
    return hits >= mode.unlockHits || best >= mode.unlockStreak;
  }

  function getShotAutoPayCost(meta, count = 1) {
    const mode = getSpreadMode(count);
    const unlocked = isSpreadModeUnlocked(meta, mode.count);
    const availBalls = Math.max(0, (meta && meta.balls) || 0);
    const freeBallsUsed = Math.min(availBalls, mode.count);
    const ptCost =
      freeBallsUsed >= mode.count
        ? 0
        : Math.max(0, mode.cost - freeBallsUsed * Data.SHATEKI_CONFIG.ballSingleCost);
    const canAfford = ((meta && meta.points) || 0) >= ptCost;
    return {
      mode,
      count: mode.count,
      baseCost: mode.cost,
      freeBallsUsed,
      ptCost,
      unlocked,
      canAfford,
    };
  }

  function payAndConsumeShot(meta, count = 1) {
    const info = getShotAutoPayCost(meta, count);
    if (!info.unlocked) {
      return { ok: false, reason: 'locked', mode: info.mode };
    }
    if (!info.canAfford) {
      return { ok: false, reason: 'insufficient_points', ptCost: info.ptCost, mode: info.mode };
    }
    meta.balls = Math.max(0, (meta.balls || 0) - info.freeBallsUsed);
    meta.points = Math.max(0, (meta.points || 0) - info.ptCost);
    meta.totalShotsFired = (meta.totalShotsFired || 0) + info.count;
    return {
      ok: true,
      count: info.count,
      freeBallsUsed: info.freeBallsUsed,
      ptPaid: info.ptCost,
      mode: info.mode,
    };
  }

  function buyShootingBalls(meta, pack = false) {
    const cfg = Data.SHATEKI_CONFIG;
    const cost = pack ? cfg.ballPackCost : cfg.ballSingleCost;
    const count = pack ? cfg.ballPackCount : 1;
    if ((meta.points || 0) < cost) return { ok: false, reason: 'insufficient_points', cost };
    meta.points -= cost;
    meta.balls = (meta.balls || 0) + count;
    return { ok: true, added: count, costPaid: cost, balls: meta.balls };
  }

  function redeemFreeBallTicket(meta) {
    if ((meta.freeTickets || 0) <= 0) return { ok: false, reason: 'no_ticket' };
    meta.freeTickets -= 1;
    const added = Data.SHATEKI_CONFIG.ticketBalls || 3;
    meta.balls = (meta.balls || 0) + added;
    return { ok: true, added, balls: meta.balls };
  }

  function consumeShootingBall(meta) {
    if ((meta.balls || 0) <= 0) return false;
    meta.balls -= 1;
    meta.totalShotsFired = (meta.totalShotsFired || 0) + 1;
    return true;
  }

  function awardShatekiPrize(meta, partId) {
    const part = Data.PART_MAP[partId];
    if (!part) return null;
    const prevStock = getStockCount(meta, partId);
    const newStock = prevStock + 1;
    meta.stock[partId] = newStock;
    meta.totalShatekiHits = (meta.totalShatekiHits || 0) + 1;
    return { part, prevStock, newStock };
  }

  function pickFromRarityPreference(unlockedParts, preferredRarities, rng) {
    for (const rList of preferredRarities) {
      const candidates = unlockedParts.filter((p) => rList.includes(p.rarity));
      if (candidates.length > 0) return candidates[Math.floor(rng() * candidates.length)];
    }
    return unlockedParts[Math.floor(rng() * unlockedParts.length)];
  }

  /**
   * Computes grouped, summed live totals for all active buffs/debuffs in the current run & stage
   * so the collapsible Left Buff Drawer can show each buff category's combined total clearly!
   */
  function computeActiveBuffSummary(run, roundConfig) {
    if (!run) return { naked: false, activeCount: 0, categories: [] };
    const cfg = roundConfig || {
      round: run.round || 1,
      target: 3.0,
      baseSpeed: 1.0,
      speedMode: 'constant',
      isTrial: (run.round || 1) % 5 === 0,
    };
    const round = cfg.round || run.round || 1;
    const naked = isNakedActive(run);
    const syn = getActiveArchetypes(run);
    const charmBonus = getEffectiveCharmBonus(run);
    const categories = [];

    // 1. OK Window total
    const windows = getEffectiveWindows(round, run, false);
    const earlyDelta = round2(windows.early - windows.base);
    const lateDelta = round2(windows.late - windows.base);
    const brakePow = getPartEffectivePower(run, 'ast_shrink_brake');
    const brakePct = Math.min(80, Math.round(brakePow * 28));
    const okChanged = Math.abs(earlyDelta) >= 0.005 || Math.abs(lateDelta) >= 0.005 || brakePct > 0;
    const okTotalText = windows.isSymmetric
      ? `±${windows.early.toFixed(2)}s`
      : `-${windows.early.toFixed(2)}/+${windows.late.toFixed(2)}s`;
    const okDeltaStr = windows.isSymmetric
      ? `${earlyDelta >= 0 ? '+' : ''}${earlyDelta.toFixed(2)}s`
      : `早${earlyDelta >= 0 ? '+' : ''}${earlyDelta.toFixed(2)} / 遅${lateDelta >= 0 ? '+' : ''}${lateDelta.toFixed(2)}`;
    const okDetails = [`基礎±${windows.base.toFixed(2)}s (${okDeltaStr})`];
    if (brakePct > 0) okDetails.push(`縮小 ${brakePct}%軽減`);
    categories.push({
      key: 'okWindow',
      icon: '📏',
      label: 'OK範囲',
      totalText: okTotalText,
      detail: okDetails.join(' / '),
      tone: naked ? 'disabled' : earlyDelta < -0.005 && lateDelta < -0.005 ? 'curse' : okChanged ? 'buff' : 'neutral',
      active: okChanged,
    });

    // 2. Auto Magnet total
    const baseMagnet = getMagnetAssist(run, null, false);
    const nearPinExtra = getPartEffectivePower(run, 'ast_magnet') > 0 ? 0.015 : 0;
    const alertPow = getPartEffectivePower(run, 'mod_countdown_ring');
    const alertExtra = alertPow > 0 ? round3(0.025 + (alertPow - 1) * 0.02) : 0;
    const magDetails = [];
    if (nearPinExtra > 0) magDetails.push(`ニアピン時 +${nearPinExtra.toFixed(3)}s`);
    if (alertExtra > 0) magDetails.push(`蒼輪点灯時 +${alertExtra.toFixed(3)}s`);
    const shakyLv = getDemeritLevel(run, 'cur_shaky_dial');
    if (shakyLv > 0) magDetails.push(`デメリット -${(shakyLv * 0.025).toFixed(3)}s`);
    categories.push({
      key: 'magnet',
      icon: '🧲',
      label: '自動ズレ補正',
      totalText: baseMagnet > 0 ? `+${baseMagnet.toFixed(3).replace(/0$/, '')}s` : '±0.00s',
      detail: magDetails.length ? magDetails.join(' / ') : baseMagnet > 0 ? '常時引き寄せ発動中' : '補正なし',
      tone: naked ? 'disabled' : baseMagnet > 0 ? 'buff' : shakyLv > 0 ? 'curse' : 'neutral',
      active: baseMagnet > 0 || alertExtra > 0,
    });

    // 3. Clock Speed multiplier total
    const curSpd = computeClockSpeed(cfg, 0.25, run, null);
    const spdPct = Math.round((curSpd - 1.0) * 100);
    const spdNotes = [];
    if (curSpd < 0.995) spdNotes.push('開始1秒針プレビュー有');
    if (isComplicationActive(run, 'tourbillon')) spdNotes.push('トゥールビヨン変動75%耐性');
    if (hasPart(run, 'mod_metronome')) spdNotes.push('メトロノーム速度安定');
    if (run.stageTimeStoneActive && !naked) spdNotes.push('タイムストーン ×0.50');
    const rustLv = getDemeritLevel(run, 'cur_rust_gear');
    if (rustLv > 0) spdNotes.push(`錆歯車 +${rustLv * 14}%`);
    categories.push({
      key: 'speed',
      icon: '⏱',
      label: '時計スピード',
      totalText: `×${curSpd.toFixed(2)}`,
      detail: spdNotes.length ? spdNotes.join(' / ') : spdPct === 0 ? '標準速度' : `${spdPct > 0 ? '+' : ''}${spdPct}%`,
      tone: naked ? 'disabled' : curSpd < 0.995 ? 'buff' : curSpd > 1.01 ? 'warn' : 'neutral',
      active: Math.abs(curSpd - 1.0) > 0.005 || isComplicationActive(run, 'tourbillon'),
    });

    // 4. Score Multiplier total (always-on + conditional notes)
    let passMult = 1.0;
    const condNotes = [];
    const evenPow = getPartEffectivePower(run, 'eco_even_pt');
    if (evenPow > 0 && round <= 4) passMult *= 1.16;
    if (hasPart(run, 'ast_late_pad') && run.lives <= 2) passMult *= 1.25;
    if (hasPart(run, 'ast_shrink_brake') && round >= 5) passMult *= 1.16;
    const repPow = getPartEffectivePower(run, 'eco_repdigit_pt');
    if (repPow > 0) passMult *= round2(1 + repPow * 0.2);
    if (getPartEffectivePower(run, 'eco_lucky7_pt') > 0) passMult *= 1.2;
    if (hasPart(run, 'eco_rainbow_gear')) passMult *= round2(1 + getEquippedColorCount(run) * 0.18);
    const calamityPow = getPartEffectivePower(run, 'eco_calamity_pact');
    if (calamityPow > 0) {
      if (isUnderEventHardship(run, round)) passMult *= getCalamityPactMult(calamityPow);
      else condNotes.push(`災禍×${getCalamityPactMult(calamityPow)}`);
    }
    passMult *= getStorytellerMult(run);
    const greedPow = getPartEffectivePower(run, 'eco_discount');
    if (greedPow > 0) passMult *= round2(1 + greedPow * 0.7);
    if (hasPart(run, 'eco_golden_all')) {
      const isGold = isGoldPart(run, 'eco_golden_all');
      passMult *= isGold ? 2.4 : round >= 6 ? 2.0 : 1.65;
    }
    if (syn.has('early') && hasOpeningMomentum(run)) passMult *= 1.5;
    if (hasPart(run, 'eco_dawn_crown') && hasOpeningMomentum(run)) passMult *= 1.3;
    if (syn.has('mid') && cfg.isTrial) passMult *= 1.25;
    if (syn.has('late') && (round >= 7 || (run.streak || 0) >= 5)) passMult *= 1.25;
    if (!naked && (run.goldToggleInstruments || 0) > 0) {
      passMult *= round2(1 + run.goldToggleInstruments * 0.22);
    }
    if (charmBonus.ptPct > 0) passMult *= round2(1 + charmBonus.ptPct / 100);
    if (run.mode === 'ura' && run.uraGimmick && run.uraGimmick.id === 'downer_param') {
      passMult *= run.uraGimmick.scoreMult || 0.8;
    }
    const taxLv = getDemeritLevel(run, 'cur_tax_debt');
    if (taxLv > 0) passMult *= Math.max(0.35, round2(1 - taxLv * 0.16));
    if (isComplicationActive(run, 'perpetual_calendar')) {
      passMult *= (Data.URA_CONFIG && Data.URA_CONFIG.calendarBaseMult) || 1.1;
    }
    if (isComplicationActive(run, 'tourbillon')) {
      passMult *= (Data.URA_CONFIG && Data.URA_CONFIG.tourbillonBaseMult) || 1.2;
    }
    if (run.repeaterNextDouble && !naked) {
      passMult *= 2.0;
      condNotes.push('🔔0.22次プレイ×2.0');
    }
    const eventMods = getCombinedEventStageMods(run, round);
    passMult = round2(passMult * eventMods.scoreMult);

    const blindPow = getPartEffectivePower(run, 'eco_blind_master');
    if (blindPow > 0) condNotes.push(`心眼×${round2(1.38 + (blindPow - 1) * 0.25)}`);
    if (hasPart(run, 'mod_analog_hand')) condNotes.push('暗転針×1.60');
    if (hasPart(run, 'mod_tenth_digit')) condNotes.push('暗転コンマ×1.10');
    if (hasPart(run, 'mod_countdown_ring')) condNotes.push('蒼輪×1.10');
    if (hasPart(run, 'ast_zero_miracle')) condNotes.push('JUST×1.60');
    if (syn.has('risk')) condNotes.push('心眼共鳴×1.20');

    const nextComboMult = getNextComboMult(run);
    const drainLv = getDemeritLevel(run, 'cur_combo_drain');
    const maxComboMult = drainLv >= 2 ? 4 : drainLv === 1 ? 8 : 16;
    categories.push({
      key: 'scoreMult',
      icon: '✨',
      label: 'スコア倍率',
      totalText: `×${passMult.toFixed(2)}`,
      detail: [`次コンボ×${nextComboMult}(最大×${maxComboMult})`, ...condNotes].join(' / '),
      tone: naked ? 'disabled' : passMult > 1.01 ? 'buff' : passMult < 0.99 ? 'curse' : 'neutral',
      active: Math.abs(passMult - 1.0) > 0.005 || condNotes.length > 0,
    });

    // 5. Flat Score & Bonus Balls
    let flatGuaranteed = eventMods.baseScoreDelta;
    const flatNotes = [];
    if (hasPart(run, 'mod_half_flash')) flatGuaranteed += 10;
    if (hasPart(run, 'ast_rewind') && run.lives >= 3) flatGuaranteed += 20;
    const lightPow = getPartEffectivePower(run, 'eco_light_load');
    if (lightPow > 0) flatGuaranteed += getLightLoadSlots(run) * (10 + lightPow * 8);
    const detourPow = getPartEffectivePower(run, 'eco_detour_ticket');
    if (detourPow > 0 && isStageAfterEvent(run, round)) flatGuaranteed += getDetourTicketBonus(detourPow);
    const salvoPow = getPartEffectivePower(run, 'eco_opening_salvo');
    if (salvoPow > 0 && hasOpeningMomentum(run)) flatNotes.push(`号砲+${salvoPow * 32}`);
    const chainPow = getPartEffectivePower(run, 'eco_master_chain');
    if (chainPow > 0) flatNotes.push(`連環+${(25 + chainPow * 20) * Math.min(5, (run.stageFineChain || 0) + 1)}`);
    const streakEcoPow = getPartEffectivePower(run, 'eco_streak_pt');
    if (streakEcoPow > 0) {
      const stPts = Math.round(Math.min(5, Math.max(1, (run.stageCombo || 0) + 1)) * streakEcoPow * 5);
      flatGuaranteed += stPts;
      flatNotes.push(`連撃+${stPts}`);
    }
    if (hasPart(run, 'ast_early_pad')) flatNotes.push(`早止+${round <= 4 ? 28 : 16}`);
    const precPow = getPartEffectivePower(run, 'eco_precision_pt');
    if (precPow > 0) flatNotes.push(`±0.07s:+${precPow * 28}`);
    if (evenPow > 0) flatNotes.push(`偶数+${evenPow * 22}`);
    if (getPartEffectivePower(run, 'eco_early_sniper') > 0) flatNotes.push(`早止+${getPartEffectivePower(run, 'eco_early_sniper') * 28}/遅-14`);
    if (getPartEffectivePower(run, 'eco_late_gambler') > 0) flatNotes.push(`遅止+${getPartEffectivePower(run, 'eco_late_gambler') * 32}/早-14`);
    if (getPartEffectivePower(run, 'eco_odd_pulse') > 0) flatNotes.push(`奇数+${getPartEffectivePower(run, 'eco_odd_pulse') * 24}/偶-10`);
    if (getPartEffectivePower(run, 'eco_first_strike') > 0) flatNotes.push(`初撃+${getPartEffectivePower(run, 'eco_first_strike') * 38}/5投-10`);
    if (getPartEffectivePower(run, 'eco_mid_sweetspot') > 0) flatNotes.push(`中盤+${getPartEffectivePower(run, 'eco_mid_sweetspot') * 60}`);
    if (getPartEffectivePower(run, 'eco_zero_digit_base') > 0) flatNotes.push(`零毎+${getPartEffectivePower(run, 'eco_zero_digit_base') * 70}/無+15`);
    if (getPartEffectivePower(run, 'eco_last_stand_base') > 0) flatNotes.push(`背水+${getPartEffectivePower(run, 'eco_last_stand_base') * 100}`);
    if (getPartEffectivePower(run, 'eco_glass_cannon') > 0) flatNotes.push(`硝子+${getPartEffectivePower(run, 'eco_glass_cannon') * 95}/粗-18`);
    if (getPartEffectivePower(run, 'eco_high_target_hunter') > 0) flatNotes.push(`長針+${getPartEffectivePower(run, 'eco_high_target_hunter') * 125}`);
    if (getPartEffectivePower(run, 'eco_combo_anvil') > 0) flatNotes.push(`3連+${getPartEffectivePower(run, 'eco_combo_anvil') * 140}`);
    if (getPartEffectivePower(run, 'eco_dark_foundry') > 0) flatNotes.push(`闇+${getPartEffectivePower(run, 'eco_dark_foundry') * 100}/明-25`);
    if (hasPart(run, 'eco_chronos_ledger')) flatNotes.push('桁和×10/粗-15');
    if (repPow > 0) flatNotes.push(`ゾロ目+${repPow * 80}`);
    const l7Pow = getPartEffectivePower(run, 'eco_lucky7_pt');
    if (l7Pow > 0) flatNotes.push(`7:+${l7Pow * 70}`);
    if (charmBonus.justBonusPt > 0) flatNotes.push(`JUST+${Math.round(charmBonus.justBonusPt * 0.5)}`);
    if (charmBonus.shatekiBallChance > 0) flatNotes.push(`玉+${charmBonus.shatekiBallChance}%`);
    categories.push({
      key: 'flatBonus',
      icon: 'PT',
      label: '加算＆玉',
      totalText: flatGuaranteed !== 0 ? `${flatGuaranteed > 0 ? '+' : ''}${flatGuaranteed}点` : flatNotes.length ? '条件発動' : '+0点',
      detail: flatNotes.length ? flatNotes.join(' / ') : flatGuaranteed !== 0 ? 'クリア時基礎加算' : '加算効果なし',
      tone: naked ? 'disabled' : flatGuaranteed < 0 ? 'curse' : flatGuaranteed > 0 || flatNotes.length ? 'buff' : 'neutral',
      active: flatGuaranteed !== 0 || flatNotes.length > 0,
    });

    // 6. Visual, Needle & Active Skills
    const assists = [];
    if (hasPart(run, 'mod_full_display')) assists.push('全知眼');
    if (hasPart(run, 'mod_first_second')) {
      const fp = getPartEffectivePower(run, 'mod_first_second');
      const sec = round2((1.0 + (fp - 1) * 0.5) * (round <= 4 ? 2 : 1));
      assists.push(`始動${sec}s`);
    }
    if (hasPart(run, 'mod_tenth_digit')) assists.push('コンマ計');
    if (hasPart(run, 'mod_whole_sec')) assists.push('砂時計');
    if (hasPart(run, 'mod_analog_hand')) assists.push('紅の秒針');
    if (run.repeaterNextHand && !naked) assists.push('🔔0.33針表示');
    if (run.stageTimeStoneActive && !naked) assists.push('⏳針常時表示');
    if (curSpd < 0.995) assists.push('減速1秒針');
    if (hasPart(run, 'mod_heartbeat_1s')) assists.push('旅立ちの鐘');
    if (hasPart(run, 'mod_half_flash')) assists.push('折返し閃光');
    if (hasPart(run, 'mod_countdown_ring')) assists.push('警告蒼輪');
    const peekCfg = getPeekConfig(run);
    if (peekCfg.unlocked) assists.push(`チラ見×${peekCfg.charges}`);
    const slowCfg = getSlowmoConfig(run);
    if (slowCfg.unlocked) assists.push(`スロー×${slowCfg.charges}`);
    if ((run.rewindCharges || 0) > 0 && !naked) assists.push(`水色♥×${run.rewindCharges}`);
    if (run.stageParadigmActive && !naked) assists.push('🛡ミス得点化');
    if (run.stageAntiGravityActive && !naked) assists.push('🌀ルーレット');
    categories.push({
      key: 'assists',
      icon: '👁',
      label: '視界・スキル',
      totalText: assists.length ? `${assists.length}種発動` : '標準',
      detail: assists.length ? assists.join(' / ') : '補助計器なし',
      tone: naked ? 'disabled' : assists.length ? 'buff' : 'neutral',
      active: assists.length > 0,
    });

    // 7. Resonance & Active Curses / Gimmick
    const activeSynNames = (syn.active || []).map(
      (arch) => `${arch.mana || ''}${arch.resonanceName || arch.name}`
    );
    const demeritEntries = Object.entries(run.demerits || {}).filter(([, lv]) => lv > 0);
    if (activeSynNames.length > 0) {
      categories.push({
        key: 'resonance',
        icon: '💠',
        label: '色共鳴',
        totalText: `${activeSynNames.length}色発動`,
        detail: activeSynNames.join(' / '),
        tone: naked ? 'disabled' : 'buff',
        active: true,
      });
    }
    const hbSummary = getActiveHangoutBuff(run, round);
    if (hbSummary) {
      categories.push({
        key: 'hangout',
        icon: '💬',
        label: '幕間バフ',
        totalText: hbSummary.name,
        detail: `◎${hbSummary.meritText} ／ ▲${hbSummary.demeritText}`,
        tone: naked ? 'disabled' : 'buff',
        active: true,
      });
    }
    const rbSummary = getActiveRandomEventBuff(run, round);
    if (rbSummary) {
      categories.push({
        key: 'random_event',
        icon: rbSummary.icon || '🎲',
        label: '道中イベント',
        totalText: rbSummary.name,
        detail: `◎${rbSummary.meritText} ／ ▲${rbSummary.demeritText}`,
        tone: naked ? 'disabled' : 'buff',
        active: true,
      });
    }
    for (const [i, t] of getActiveTimedEventMods(run, round).entries()) {
      categories.push({
        key: `timed_event_${i}`,
        icon: t.icon || '⏳',
        label: `継続効果（STAGE ${t.toStage}まで）`,
        totalText: t.name,
        detail: t.text,
        tone: naked ? 'disabled' : hasHarmfulEventMods(t) ? 'warn' : 'buff',
        active: true,
      });
    }
    const lasting = run.eventsEnabled === false ? [] : describePermanentEventMods(run);
    if (lasting.length > 0) {
      categories.push({
        key: 'permanent_event',
        icon: '🔗',
        label: 'イベントの永続効果',
        totalText: 'ランの最後まで',
        detail: lasting.join(' / '),
        tone: naked ? 'disabled' : 'buff',
        active: true,
      });
    }
    const forgedSummary = getEquippedForgedEntries(run);
    if (forgedSummary.length > 0) {
      categories.push({
        key: 'forged',
        icon: '🧪',
        label: '偽造混線',
        totalText: `${forgedSummary.length}枚稼働`,
        detail: forgedSummary.map((e) => e.card.name).join(' / '),
        tone: naked ? 'disabled' : 'warn',
        active: true,
      });
    }
    if (naked || demeritEntries.length > 0 || (run.mode === 'ura' && run.uraGimmick)) {
      const notes = [];
      if (naked) notes.push('ネイキッド：全バフ無効中！');
      else if (run.mode === 'ura' && run.uraGimmick) {
        const wingTag =
          run.uraGimmick.id === 'one_wing'
            ? run.uraOneWingSide === 'late_only'
              ? '（早止め禁止）'
              : '（遅止め禁止）'
            : '';
        notes.push(`${run.uraGimmick.icon}${run.uraGimmick.name}${wingTag}`);
      }
      for (const [cid, lv] of demeritEntries) {
        const c = Data.DEMERIT_MAP && Data.DEMERIT_MAP[cid];
        if (c) notes.push(`${c.name}Lv${lv}`);
      }
      categories.push({
        key: 'curses',
        icon: naked ? '🚫' : '⛓',
        label: naked ? 'ギミック' : 'デメリット・制約',
        totalText: naked ? '全無効' : `${demeritEntries.length}枚`,
        detail: notes.join(' / '),
        tone: 'curse',
        active: true,
      });
    }

    const activeCount = categories.filter((c) => c.active && c.key !== 'curses').length;

    return {
      naked,
      activeCount,
      curseCount: demeritEntries.length,
      categories,
    };
  }

  // Title Shateki (タイトル射的 — v85): ultra-low DUD (5.0%) & predominantly R (68% R / 18% SR / 6.5% SSR / 2.5% UR)!
  // -> Fresh 10-target shelf: 0 DUD + 10 prizes (50%) or 1 DUD + 9 prizes (50%) -> avg 5.0% DUD, mostly R + exciting SR/SSR/UR!
  const TITLE_SHATEKI_DROP_WEIGHTS = Object.freeze({ DUD: 50, R: 680, SR: 180, SSR: 65, UR: 25 });
  // Bonus Shateki (道中ボーナス射的 — UNCHANGED): 20.0% DUD / 43.0% R / 28.0% SR / 7.2% SSR / 1.8% UR (2 DUD + 8 cards!)
  const SHATEKI_TIER_WEIGHTS = Object.freeze({ DUD: 200, R: 430, SR: 280, SSR: 72, UR: 18 });
  // Ura Forced Shateki (裏・強制射的 メリット5枠 — UNCHANGED): 48.0% R / 36.0% SR / 12.5% SSR / 3.5% UR (per 1000)
  const URA_FORCED_MERIT_WEIGHTS = Object.freeze({ R: 480, SR: 360, SSR: 125, UR: 35 });

  function rollWeightedRarity(weights, rng, { excludeDud = false } = {}) {
    const order = excludeDud ? ['R', 'SR', 'SSR', 'UR'] : ['DUD', 'R', 'SR', 'SSR', 'UR'];
    let total = 0;
    for (const key of order) {
      total += weights[key] || 0;
    }
    if (total <= 0) return 'R';
    let roll = rng() * total;
    for (const key of order) {
      const w = weights[key] || 0;
      if (w <= 0) continue;
      if (roll < w) return key;
      roll -= w;
    }
    return order[order.length - 1];
  }

  function rollTitlePrizeRarity(rng) {
    // Exact 680:180:65:25 rarity ratio among Title Shateki hits (95% prize rate -> 68% R / 18% SR / 6.5% SSR / 2.5% UR)
    return rollWeightedRarity(TITLE_SHATEKI_DROP_WEIGHTS, rng, { excludeDud: true });
  }

  function rollBonusPrizeRarity(rng) {
    // Exact 430:280:72:18 rarity ratio among hits (80% prize rate -> 43.0% R / 28.0% SR / 7.2% SSR / 1.8% UR)
    return rollWeightedRarity(SHATEKI_TIER_WEIGHTS, rng, { excludeDud: true });
  }

  function shuffleWithRng(list, rng) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function makeShatekiTargetForTier({
    tier,
    unlocked,
    rowIdx,
    slotIdx,
    rng,
    includeCharms,
    preferCharm = false,
    usedCardIds = null,
    usedCharmTplIds = null,
  }) {
    if (tier === 'DUD') {
      const cluePool = Data.SHATEKI_DUD_CLUES || [];
      const clueChance = (Data.SHATEKI_CONFIG && Data.SHATEKI_CONFIG.dudClueChance) ?? 0.01;
      const clue =
        cluePool.length > 0 && rng() < clueChance
          ? cluePool[Math.floor(rng() * cluePool.length)]
          : null;
      return {
        uid: `dud_${rowIdx}_${slotIdx}_${Math.floor(rng() * 99999)}`,
        row: rowIdx,
        kind: 'dud',
        rarity: 'DUD',
        clue,
        alive: true,
      };
    }

    const exactCards = unlocked.filter((p) => p.rarity === tier);
    const useCharm = includeCharms && (exactCards.length === 0 || preferCharm);

    if (useCharm) {
      const freshTpls = usedCharmTplIds
        ? Data.CHARM_TEMPLATES.filter((t) => !usedCharmTplIds.has(t.id))
        : Data.CHARM_TEMPLATES;
      const tplPool = freshTpls.length > 0 ? freshTpls : Data.CHARM_TEMPLATES;
      const tpl = tplPool[Math.floor(rng() * tplPool.length)];
      if (usedCharmTplIds && tpl) usedCharmTplIds.add(tpl.id);
      return {
        uid: `ch_${rowIdx}_${slotIdx}_${Math.floor(rng() * 99999)}`,
        row: rowIdx,
        kind: 'charm',
        charmTemplate: tpl,
        rarity: tier,
        alive: true,
      };
    }

    let part;
    if (exactCards.length > 0) {
      const fresh = usedCardIds ? exactCards.filter((p) => !usedCardIds.has(p.id)) : exactCards;
      const pool = fresh.length > 0 ? fresh : exactCards;
      part = pool[Math.floor(rng() * pool.length)];
    } else {
      const fallbackOrder =
        tier === 'UR'
          ? [['SSR'], ['SR'], ['R']]
          : tier === 'SSR'
          ? [['SR'], ['R']]
          : [['R'], ['SR']];
      const freshUnlocked = usedCardIds ? unlocked.filter((p) => !usedCardIds.has(p.id)) : unlocked;
      part = pickFromRarityPreference(freshUnlocked.length > 0 ? freshUnlocked : unlocked, fallbackOrder, rng);
    }
    if (usedCardIds && part) usedCardIds.add(part.id);

    return {
      uid: `cd_${rowIdx}_${slotIdx}_${Math.floor(rng() * 99999)}`,
      row: rowIdx,
      kind: 'card',
      part,
      rarity: part.rarity,
      alive: true,
    };
  }

  /**
   * Generates 3 shooting shelves (4 + 3 + 3 = 10 targets total):
   * - Title Shateki (includeCharms !== false): 0..1 DUD (5.0% avg) + 9..10 Prizes (2 guaranteed Crown Caps + Cards) at R:68% / SR:18% / SSR:6.5% / UR:2.5% (deduped!)
   * - Bonus Shateki (includeCharms === false): 2 DUD (20%) + 8 Card Prizes rolled at R:430 / SR:280 / SSR:72 / UR:18 (deduped!)
   */
  function generateShelfLineup(meta, rng = Math.random, options = {}) {
    const includeCharms = options.includeCharms !== false;
    const unlockedSet = new Set(meta && meta.unlockedParts ? meta.unlockedParts : getDefaultUnlockedPartIds());
    const unlocked = Data.PARTS.filter((p) => unlockedSet.has(p.id));
    const usedCardIds = new Set();
    const usedCharmTplIds = new Set();
    const tierRank = { UR: 4, SSR: 3, SR: 2, R: 1 };

    if (includeCharms) {
      // Title Shateki (v85): 50% 0 DUD (10 prizes) / 50% 1 DUD (9 prizes) -> exact 5.0% average DUD rate, predominantly R (68% R)!
      const dudCount = rng() < 0.5 ? 1 : 0;
      const prizeCount = 10 - dudCount;
      const prizes = [];
      for (let i = 0; i < prizeCount; i++) {
        prizes.push(rollTitlePrizeRarity(rng));
      }
      prizes.sort((a, b) => (tierRank[b] || 0) - (tierRank[a] || 0));

      // Guarantee 2 distinct Crown Caps on every fresh Title Shateki shelf: 1 in top half (0..3), 1 in lower half (4..prizeCount-1)!
      const upperCharmIdx = Math.floor(rng() * 4);
      const lowerCharmIdx = 4 + Math.floor(rng() * Math.max(1, prizeCount - 4));
      const prizeSpecs = prizes.map((tier, idx) => ({
        tier,
        forceCharm: idx === upperCharmIdx || idx === lowerCharmIdx,
      }));

      // Fill rows (4 + 3 + 3 = 10): top shelf gets the rarest 4 prizes; optional single DUD goes on bottom shelf!
      const dudSpec = { tier: 'DUD', forceCharm: false };
      const rowSpecs = [
        shuffleWithRng([prizeSpecs[0], prizeSpecs[1], prizeSpecs[2], prizeSpecs[3]], rng),
        shuffleWithRng([prizeSpecs[4], prizeSpecs[5], prizeSpecs[6]], rng),
        shuffleWithRng(
          dudCount === 1 ? [prizeSpecs[7], prizeSpecs[8], dudSpec] : [prizeSpecs[7], prizeSpecs[8], prizeSpecs[9]],
          rng
        ),
      ];

      return rowSpecs.map((specs, rowIdx) =>
        specs.map((spec, slotIdx) => {
          const hasCardForTier = spec.tier !== 'DUD' && unlocked.some((p) => p.rarity === spec.tier);
          const preferCharm = spec.tier !== 'DUD' && (spec.forceCharm || !hasCardForTier);
          return makeShatekiTargetForTier({
            tier: spec.tier,
            unlocked,
            rowIdx,
            slotIdx,
            rng,
            includeCharms: true,
            preferCharm,
            usedCardIds,
            usedCharmTplIds,
          });
        })
      );
    }

    const prizes = [];
    for (let i = 0; i < 8; i++) {
      prizes.push(rollBonusPrizeRarity(rng));
    }
    prizes.sort((a, b) => (tierRank[b] || 0) - (tierRank[a] || 0));

    // Place top 3 rarest cards on top shelf (4 slots), next 2 on middle (3 slots), remaining 3 on lower (3 slots) -> 2 DUD + 8 Cards!
    const rowTierSpecs = [
      shuffleWithRng([prizes[0], prizes[1], prizes[2], 'DUD'], rng),
      shuffleWithRng([prizes[3], prizes[4], 'DUD'], rng),
      shuffleWithRng([prizes[5], prizes[6], prizes[7]], rng),
    ];

    return rowTierSpecs.map((tiers, rowIdx) =>
      tiers.map((tier, slotIdx) =>
        makeShatekiTargetForTier({
          tier,
          unlocked,
          rowIdx,
          slotIdx,
          rng,
          includeCharms: false,
          preferCharm: false,
          usedCardIds,
        })
      )
    );
  }

  /**
   * Rolls a single respawn target:
   * - Title Shateki (includeCharms !== false): 5.0% DUD / 68.0% R / 18.0% SR / 6.5% SSR / 2.5% UR (35% of non-DUD prizes are Crown Caps!)
   * - Bonus Shateki (includeCharms === false): 20.0% DUD / 43.0% R / 28.0% SR / 7.2% SSR / 1.8% UR
   */
  function rollShatekiReplacementItem(meta, rowIdx = 0, rng = Math.random, options = {}) {
    const includeCharms = options.includeCharms !== false;
    const unlockedSet = new Set(meta && meta.unlockedParts ? meta.unlockedParts : getDefaultUnlockedPartIds());
    const unlocked = Data.PARTS.filter((p) => unlockedSet.has(p.id));

    const tier = rollWeightedRarity(
      includeCharms ? TITLE_SHATEKI_DROP_WEIGHTS : SHATEKI_TIER_WEIGHTS,
      rng
    );

    const preferCharm = includeCharms && tier !== 'DUD' && rng() < 0.35;
    return makeShatekiTargetForTier({
      tier,
      unlocked,
      rowIdx,
      slotIdx: 0,
      rng,
      includeCharms,
      preferCharm,
    });
  }

  /**
   * Ura Mode Forced Shateki shelf lineup:
   * Exactly 50% Merit Cards (5 targets, R:58% / SR:34% / SSR:6.5% / UR:1.5%, deduped) and 50% Demerit Curse Cards (5 targets)!
   */
  function generateUraForcedShelfLineup(meta, rng = Math.random) {
    const unlockedSet = new Set(meta && meta.unlockedParts ? meta.unlockedParts : getDefaultUnlockedPartIds());
    const unlocked = Data.PARTS.filter((p) => unlockedSet.has(p.id));
    const demerits = Data.DEMERIT_CARDS || [];
    const usedCardIds = new Set();

    const entries = [];
    // 5 Merit Cards rolled cleanly with rare-gated UR/SSR weights & card deduplication
    for (let i = 0; i < 5; i++) {
      const tier = rollWeightedRarity(URA_FORCED_MERIT_WEIGHTS, rng);
      const target = makeShatekiTargetForTier({
        tier,
        unlocked,
        rowIdx: 0,
        slotIdx: i,
        rng,
        includeCharms: false,
        preferCharm: false,
        usedCardIds,
      });
      target.uid = `um_${i}_${Math.floor(rng() * 99999)}`;
      entries.push(target);
    }
    // 5 Demerit Curse Cards!
    for (let i = 0; i < 5; i++) {
      const curse = demerits[Math.floor(rng() * demerits.length)];
      entries.push({
        uid: `uc_${i}_${Math.floor(rng() * 99999)}`,
        kind: 'demerit',
        curse,
        rarity: 'CURSE',
        alive: true,
      });
    }

    // Fisher-Yates shuffle so merit & demerit targets are interspersed 50/50!
    for (let i = entries.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [entries[i], entries[j]] = [entries[j], entries[i]];
    }

    const rowCounts = [4, 3, 3];
    const shelves = [];
    let cursor = 0;
    for (let r = 0; r < rowCounts.length; r++) {
      const row = [];
      for (let c = 0; c < rowCounts[r]; c++) {
        const it = entries[cursor++];
        it.row = r;
        row.push(it);
      }
      shelves.push(row);
    }
    return shelves;
  }

  // ==================== SECRET FEATURES: 360° BOMB SHATEKI & CARD CLONE COMPANY ====================
  function isBombShatekiUnlocked(meta) {
    return hasUnlockedFeature(meta, 'bomb_shateki');
  }

  function getBombShatekiStatus(meta, nowMs = Date.now()) {
    const unlocked = isBombShatekiUnlocked(meta);
    const cooldownMs = (Data.SHATEKI_CONFIG && Data.SHATEKI_CONFIG.bombCooldownMs) || 5 * 60 * 1000;
    const readyAt = Math.max(0, Math.floor((meta && meta.bombReadyAt) || 0));
    const remainingMs = Math.max(0, readyAt - nowMs);
    const remainingSec = Math.ceil(remainingMs / 1000);
    const ready = unlocked && remainingMs <= 0;
    return { unlocked, ready, readyAt, remainingMs, remainingSec, cooldownMs };
  }

  function consumeBombShatekiShot(meta, nowMs = Date.now()) {
    const status = getBombShatekiStatus(meta, nowMs);
    if (!status.unlocked) {
      return { ok: false, reason: 'locked', message: '実績「爆破技師」を解除すると使えます' };
    }
    if (!status.ready) {
      return {
        ok: false,
        reason: 'cooldown',
        remainingSec: status.remainingSec,
        remainingMs: status.remainingMs,
        message: `クールタイム中（あと ${formatCooldownMMSS(status.remainingSec)}）`,
      };
    }
    meta.bombReadyAt = nowMs + status.cooldownMs;
    meta.totalShotsFired = (meta.totalShotsFired || 0) + 1;
    if (!meta.funStats) meta.funStats = createDefaultFunStats();
    meta.funStats.bombsThrown = (meta.funStats.bombsThrown || 0) + 1;
    return {
      ok: true,
      bombReadyAt: meta.bombReadyAt,
      cooldownMs: status.cooldownMs,
    };
  }

  function formatCooldownMMSS(totalSec) {
    const s = Math.max(0, Math.ceil(Number(totalSec) || 0));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${String(rem).padStart(2, '0')}`;
  }

  function isCardCloneUnlocked(meta) {
    return hasUnlockedFeature(meta, 'card_clone_co');
  }

  function ensureCloneCompany(meta) {
    if (!meta) return createDefaultCloneCompany();
    if (!meta.cloneCompany || typeof meta.cloneCompany !== 'object' || !Array.isArray(meta.cloneCompany.lines)) {
      meta.cloneCompany = createDefaultCloneCompany();
    }
    if (!meta.cloneCompany.research || typeof meta.cloneCompany.research !== 'object') {
      meta.cloneCompany.research = createDefaultCloneResearch();
    }
    if (!meta.clonedStock || typeof meta.clonedStock !== 'object') meta.clonedStock = {};
    if (typeof meta.recyclePoints !== 'number' || Number.isNaN(meta.recyclePoints)) meta.recyclePoints = 0;
    const cfg = Data.CLONE_COMPANY_CONFIG || {};
    const slotsCfg = (cfg.research && cfg.research.slots) || {};
    const linesByLv = slotsCfg.linesByLv || [1, 2, 3, 4, 5, 5];
    const slotsLv = clamp(Math.floor(Number(meta.cloneCompany.research.slots) || 0), 0, slotsCfg.maxLv || 5);
    meta.cloneCompany.linesUnlocked = clamp(linesByLv[slotsLv] || 1, 1, cfg.maxLines || 5);
    const sleevesByLv = slotsCfg.sleevesByLv || [0, 1, 1, 2, 2, 3];
    const maxSleeves = clamp(sleevesByLv[slotsLv] || 0, 0, cfg.maxRecycleSleeves || 3);
    const recCfg = (cfg.research && cfg.research.recycler) || {};
    const furnacesByLv = recCfg.furnacesByLv || [0, 1, 2, 3, 4, 5];
    const recLv = clamp(Math.floor(Number(meta.cloneCompany.research.recycler) || 0), 0, recCfg.maxLv || 5);
    const maxFurnaces = Math.max(0, furnacesByLv[recLv] || 0);
    if (!Array.isArray(meta.cloneCompany.recycleJobs)) meta.cloneCompany.recycleJobs = [];
    if (!Array.isArray(meta.cloneCompany.recycleSleeves)) meta.cloneCompany.recycleSleeves = [];
    meta.cloneCompany.placedSleeveSlots = clamp(
      Math.floor(Number(meta.cloneCompany.placedSleeveSlots) || 0),
      Math.min(maxSleeves, meta.cloneCompany.recycleSleeves.length),
      maxSleeves
    );
    meta.cloneCompany.placedFurnaces = clamp(
      Math.floor(Number(meta.cloneCompany.placedFurnaces) || 0),
      Math.min(maxFurnaces, meta.cloneCompany.recycleJobs.length),
      maxFurnaces
    );
    return meta.cloneCompany;
  }

  function getPlacedCloneLineCount(meta) {
    if (!meta || !isCardCloneUnlocked(meta)) return 0;
    const cc = ensureCloneCompany(meta);
    let n = 0;
    for (let i = 0; i < cc.linesUnlocked; i++) {
      if (cc.lines[i] && cc.lines[i].placed) n += 1;
    }
    return n;
  }

  function getPlacedSleeveCount(meta) {
    if (!meta || !isCardCloneUnlocked(meta)) return 0;
    const cc = ensureCloneCompany(meta);
    const maxSleeves = getMaxRecycleSleeves(meta);
    return clamp(
      Math.floor(Number(cc.placedSleeveSlots) || 0),
      Math.min(maxSleeves, (cc.recycleSleeves || []).length),
      maxSleeves
    );
  }

  function getPlacedFurnaceCount(meta) {
    if (!meta || !isCardCloneUnlocked(meta)) return 0;
    const cc = ensureCloneCompany(meta);
    const maxFurnaces = getRecyclerSlotCount(meta);
    return clamp(
      Math.floor(Number(cc.placedFurnaces) || 0),
      Math.min(maxFurnaces, (cc.recycleJobs || []).length),
      maxFurnaces
    );
  }

  function getFactoryInventorySummary(meta) {
    const unlocked = isCardCloneUnlocked(meta);
    const linesOwned = unlocked ? getUnlockedCloneLines(meta) : 0;
    const linesPlaced = unlocked ? getPlacedCloneLineCount(meta) : 0;
    const sleevesOwned = unlocked ? getMaxRecycleSleeves(meta) : 0;
    const sleevesPlaced = unlocked ? getPlacedSleeveCount(meta) : 0;
    const furnacesOwned = unlocked ? getRecyclerSlotCount(meta) : 0;
    const furnacesPlaced = unlocked ? getPlacedFurnaceCount(meta) : 0;
    return {
      lines: { owned: linesOwned, placed: linesPlaced, inStock: Math.max(0, linesOwned - linesPlaced) },
      sleeves: { owned: sleevesOwned, placed: sleevesPlaced, inStock: Math.max(0, sleevesOwned - sleevesPlaced) },
      furnaces: { owned: furnacesOwned, placed: furnacesPlaced, inStock: Math.max(0, furnacesOwned - furnacesPlaced) },
    };
  }

  function placeCloneLineFromInventory(meta, lineIdx = null) {
    if (!meta || !isCardCloneUnlocked(meta)) {
      return { ok: false, reason: 'locked', message: '実績「カード複製会社設立」を解除してください' };
    }
    const cc = ensureCloneCompany(meta);
    let targetIdx = -1;
    if (lineIdx !== null && lineIdx !== undefined) {
      const idx = Math.floor(Number(lineIdx));
      if (idx < 0 || idx >= cc.linesUnlocked || !cc.lines[idx]) {
        return { ok: false, reason: 'line_locked', message: 'このラインは未解放です' };
      }
      if (cc.lines[idx].placed) {
        return { ok: false, reason: 'already_placed', message: `ライン #${idx + 1} はすでに設置済みです` };
      }
      targetIdx = idx;
    } else {
      for (let i = 0; i < cc.linesUnlocked; i++) {
        if (cc.lines[i] && !cc.lines[i].placed) {
          targetIdx = i;
          break;
        }
      }
    }
    if (targetIdx === -1) {
      return {
        ok: false,
        reason: 'no_stock',
        message: 'インベントリに未設置の複製ラインがありません（スロット研究で増設できます）',
      };
    }
    cc.lines[targetIdx].placed = true;
    return { ok: true, lineIdx: targetIdx, line: cc.lines[targetIdx] };
  }

  function storeCloneLineToInventory(meta, lineIdx, nowMs = Date.now()) {
    if (!meta || !isCardCloneUnlocked(meta)) {
      return { ok: false, reason: 'locked', message: '実績「カード複製会社設立」を解除してください' };
    }
    tickCloneCompany(meta, nowMs);
    const cc = ensureCloneCompany(meta);
    const line = cc.lines[lineIdx];
    if (!line || lineIdx < 0 || lineIdx >= cc.linesUnlocked) {
      return { ok: false, reason: 'line_locked', message: 'このラインは未解放です' };
    }
    if (!line.placed) {
      return { ok: false, reason: 'not_placed', message: 'このラインはすでにインベントリに収納済みです' };
    }
    if (line.job) {
      return { ok: false, reason: 'busy', message: '複製稼働中のラインは収納できません（完成後に収納してください）' };
    }
    if (line.moldPartId) {
      return { ok: false, reason: 'has_mold', message: '原版カードを外してからインベントリに収納してください' };
    }
    const refundedPt = Math.max(0, Math.floor(line.allocatedPt || 0));
    const refundedRp = Math.max(0, Math.floor(line.allocatedRp || 0));
    meta.points = (meta.points || 0) + refundedPt;
    meta.recyclePoints = (meta.recyclePoints || 0) + refundedRp;
    line.allocatedPt = 0;
    line.allocatedRp = 0;
    line.placed = false;
    return { ok: true, lineIdx, refundedPt, refundedRp };
  }

  function placeRecycleSleeveFromInventory(meta) {
    if (!meta || !isCardCloneUnlocked(meta)) {
      return { ok: false, reason: 'locked', message: '実績「カード複製会社設立」を解除してください' };
    }
    const cc = ensureCloneCompany(meta);
    const maxSleeves = getMaxRecycleSleeves(meta);
    if (maxSleeves <= 0) {
      return {
        ok: false,
        reason: 'locked_research',
        message: '「🏭 スロット研究 Lv.1」で分配スリーブを解放してください！',
      };
    }
    const placed = getPlacedSleeveCount(meta);
    if (placed >= maxSleeves) {
      return {
        ok: false,
        reason: 'no_stock',
        message: 'インベントリに未設置の分配スリーブがありません（スロット研究で最大3枠まで増設可能）',
      };
    }
    cc.placedSleeveSlots = placed + 1;
    return { ok: true, placedSleeveSlots: cc.placedSleeveSlots, maxSleeves };
  }

  function storeRecycleSleeveToInventory(meta, entryIdx = null, nowMs = Date.now()) {
    if (!meta || !isCardCloneUnlocked(meta)) {
      return { ok: false, reason: 'locked', message: '実績「カード複製会社設立」を解除してください' };
    }
    const cc = ensureCloneCompany(meta);
    const placed = getPlacedSleeveCount(meta);
    if (placed <= 0) {
      return { ok: false, reason: 'none_placed', message: '設置済みの分配スリーブがありません' };
    }
    let removedPartId = null;
    if (entryIdx !== null && entryIdx !== undefined) {
      const idx = Math.floor(Number(entryIdx));
      if (idx >= 0 && idx < cc.recycleSleeves.length) {
        removedPartId = cc.recycleSleeves[idx] ? cc.recycleSleeves[idx].partId : null;
        cc.recycleSleeves.splice(idx, 1);
      }
      cc.placedSleeveSlots = Math.max(cc.recycleSleeves.length, placed - 1);
    } else {
      if (placed <= cc.recycleSleeves.length) {
        return { ok: false, reason: 'in_use', message: '設定中のカードを解除してから収納してください' };
      }
      cc.placedSleeveSlots = placed - 1;
    }
    const tickRes = tickCloneCompany(meta, nowMs);
    return { ok: true, placedSleeveSlots: cc.placedSleeveSlots, removedPartId, tickRes };
  }

  function placeFurnaceFromInventory(meta, nowMs = Date.now()) {
    if (!meta || !isCardCloneUnlocked(meta)) {
      return { ok: false, reason: 'locked', message: '実績「カード複製会社設立」を解除してください' };
    }
    const cc = ensureCloneCompany(meta);
    const maxFurnaces = getRecyclerSlotCount(meta);
    if (maxFurnaces <= 0) {
      return {
        ok: false,
        reason: 'recycler_locked',
        message: '「♻️ リサイクル装置の研究 Lv.1」でリサイクル炉を開発してください！',
      };
    }
    const placed = getPlacedFurnaceCount(meta);
    if (placed >= maxFurnaces) {
      return {
        ok: false,
        reason: 'no_stock',
        message: 'インベントリに未設置のリサイクル炉がありません（リサイクル研究で増設可能）',
      };
    }
    cc.placedFurnaces = placed + 1;
    const tickRes = tickCloneCompany(meta, nowMs);
    return { ok: true, placedFurnaces: cc.placedFurnaces, maxFurnaces, tickRes };
  }

  function storeFurnaceToInventory(meta, nowMs = Date.now()) {
    if (!meta || !isCardCloneUnlocked(meta)) {
      return { ok: false, reason: 'locked', message: '実績「カード複製会社設立」を解除してください' };
    }
    tickCloneCompany(meta, nowMs);
    const cc = ensureCloneCompany(meta);
    const placed = getPlacedFurnaceCount(meta);
    if (placed <= 0) {
      return { ok: false, reason: 'none_placed', message: '設置済みのリサイクル炉がありません' };
    }
    if (placed <= (cc.recycleJobs || []).length) {
      return {
        ok: false,
        reason: 'busy',
        message: '解体稼働中のリサイクル炉は収納できません（完了後に収納してください）',
      };
    }
    cc.placedFurnaces = placed - 1;
    return { ok: true, placedFurnaces: cc.placedFurnaces };
  }

  function getCloneResearchLevel(meta, key) {
    if (!meta) return 0;
    const cc = ensureCloneCompany(meta);
    const cfg = Data.CLONE_COMPANY_CONFIG && Data.CLONE_COMPANY_CONFIG.research && Data.CLONE_COMPANY_CONFIG.research[key];
    const maxLv = (cfg && cfg.maxLv) || 5;
    return clamp(Math.floor(Number(cc.research && cc.research[key]) || 0), 0, maxLv);
  }

  function isForgerRevealed(meta) {
    if (!meta || !isCardCloneUnlocked(meta)) return false;
    const cc = ensureCloneCompany(meta);
    const req = (Data.CLONE_COMPANY_CONFIG && Data.CLONE_COMPANY_CONFIG.forgerRevealRp) || 60;
    return Boolean(
      cc.forgerRevealed ||
        (cc.totalRpEarned || 0) >= req ||
        (meta.recyclePoints || 0) >= req ||
        getCloneResearchLevel(meta, 'forger') >= 1
    );
  }

  function isForgerUnlocked(meta) {
    return isCardCloneUnlocked(meta) && getCloneResearchLevel(meta, 'forger') >= 1;
  }

  function getCloneResearchInfo(meta, key) {
    const cfg = Data.CLONE_COMPANY_CONFIG && Data.CLONE_COMPANY_CONFIG.research && Data.CLONE_COMPANY_CONFIG.research[key];
    if (!cfg) return null;
    const currency = cfg.currency === 'rp' ? 'rp' : 'pt';
    const hidden = Boolean(cfg.hiddenUntilRp && !isForgerRevealed(meta));
    const level = getCloneResearchLevel(meta, key);
    const isMax = level >= cfg.maxLv;
    const nextCost = isMax ? null : (cfg.costs && cfg.costs[level]) || 1000;
    const wallet = currency === 'rp' ? Math.floor((meta && meta.recyclePoints) || 0) : Math.floor((meta && meta.points) || 0);
    const canAfford = !hidden && !isMax && isCardCloneUnlocked(meta) && wallet >= nextCost;
    return {
      ...cfg,
      currency,
      hidden,
      level,
      isMax,
      nextCost,
      canAfford,
    };
  }

  function getUnlockedCloneLines(meta) {
    const cfg = Data.CLONE_COMPANY_CONFIG || {};
    const slotsCfg = (cfg.research && cfg.research.slots) || {};
    const linesByLv = slotsCfg.linesByLv || [1, 2, 3, 4, 5, 5];
    const lv = getCloneResearchLevel(meta, 'slots');
    return clamp(linesByLv[lv] || 1, 1, cfg.maxLines || 5);
  }

  function getMaxRecycleSleeves(meta = null) {
    const cfg = Data.CLONE_COMPANY_CONFIG || {};
    if (!meta) return cfg.maxRecycleSleeves || 3;
    const slotsCfg = (cfg.research && cfg.research.slots) || {};
    const sleevesByLv = slotsCfg.sleevesByLv || [0, 1, 1, 2, 2, 3];
    const lv = getCloneResearchLevel(meta, 'slots');
    return clamp(sleevesByLv[lv] || 0, 0, cfg.maxRecycleSleeves || 3);
  }

  function isRecyclerUnlocked(meta) {
    return isCardCloneUnlocked(meta) && getCloneResearchLevel(meta, 'recycler') >= 1;
  }

  function getRecyclerSlotCount(meta) {
    if (!isCardCloneUnlocked(meta)) return 0;
    const cfg = Data.CLONE_COMPANY_CONFIG || {};
    const recCfg = (cfg.research && cfg.research.recycler) || {};
    const furnacesByLv = recCfg.furnacesByLv || [0, 1, 2, 3, 4, 5];
    const lv = getCloneResearchLevel(meta, 'recycler');
    return Math.max(0, furnacesByLv[lv] || 0);
  }

  function isCharmSynthUnlocked(meta) {
    return isCardCloneUnlocked(meta) && getCloneResearchLevel(meta, 'synthesizer') >= 1;
  }

  function upgradeCloneResearch(meta, key, nowMs = Date.now()) {
    if (!meta || !isCardCloneUnlocked(meta)) {
      return { ok: false, reason: 'locked', message: '実績「カード複製会社設立」を解除してください' };
    }
    const info = getCloneResearchInfo(meta, key);
    if (!info) return { ok: false, reason: 'invalid', message: '無効な研究項目です' };
    if (info.hidden) {
      return {
        ok: false,
        reason: 'hidden_until_rp',
        message: 'カードをリサイクルに回してRPを貯めると、この秘密研究が出現します',
      };
    }
    if (info.isMax) {
      return { ok: false, reason: 'max_level', message: `${info.name}はすでに最大レベル（Lv.${info.maxLv}）です！` };
    }
    const cc = ensureCloneCompany(meta);
    if (info.currency === 'rp') {
      const curRp = Math.max(0, Math.floor(meta.recyclePoints || 0));
      if (curRp < info.nextCost) {
        return {
          ok: false,
          reason: 'insufficient_rp',
          cost: info.nextCost,
          recyclePoints: curRp,
          message: `RP不足（${info.name} Lv.${info.level + 1} には ♻${info.nextCost.toLocaleString()}RP 必要）`,
        };
      }
      meta.recyclePoints = curRp - info.nextCost;
      cc.forgerRevealed = true;
    } else {
      const curPt = Math.max(0, Math.floor(meta.points || 0));
      if (curPt < info.nextCost) {
        return {
          ok: false,
          reason: 'insufficient_points',
          cost: info.nextCost,
          points: curPt,
          message: `PT不足（${info.name} Lv.${info.level + 1} には ${info.nextCost.toLocaleString()}PT 必要）`,
        };
      }
      meta.points = curPt - info.nextCost;
    }
    cc.research[key] = info.level + 1;
    cc.linesUnlocked = getUnlockedCloneLines(meta);
    const tickRes = tickCloneCompany(meta, nowMs);
    return {
      ok: true,
      key,
      currency: info.currency,
      def: info,
      newLevel: cc.research[key],
      maxLv: info.maxLv,
      costPaid: info.nextCost,
      pointsLeft: meta.points,
      rpLeft: meta.recyclePoints,
      linesUnlocked: cc.linesUnlocked,
      tickRes,
    };
  }

  function getCloneRecipe(partOrId, meta = null) {
    const part = typeof partOrId === 'string' ? Data.PART_MAP[partOrId] : partOrId;
    const cfg = Data.CLONE_COMPANY_CONFIG || {};
    const recipes = cfg.cloneRecipes;
    const rar = (part && part.rarity) || 'R';
    const base = (recipes && recipes[rar]) || { ptCost: 240, rpCost: 50, durationSec: 240, outputCount: 1 };
    const effLv = getCloneResearchLevel(meta, 'efficiency');
    const effCfg = (cfg.research && cfg.research.efficiency) || {};
    const costMult = (effCfg.costMults && effCfg.costMults[effLv]) || 1.0;
    const timeMult = (effCfg.timeMults && effCfg.timeMults[effLv]) || 1.0;
    return {
      ptCost: Math.max(10, Math.round(base.ptCost * costMult)),
      rpCost: Math.max(5, Math.round(base.rpCost * costMult)),
      durationSec: Math.max(15, Math.round(base.durationSec * timeMult)),
      outputCount: base.outputCount || 1,
      basePtCost: base.ptCost,
      baseRpCost: base.rpCost,
      baseDurationSec: base.durationSec,
      effLv,
    };
  }

  function getRecycleRecipe(partOrId, meta = null, source = 'original') {
    const part = typeof partOrId === 'string' ? Data.PART_MAP[partOrId] : partOrId;
    const cfg = Data.CLONE_COMPANY_CONFIG || {};
    const recipes = cfg.recycleRecipes;
    const rar = (part && part.rarity) || 'R';
    const base = (recipes && recipes[rar]) || { rpYield: 25, durationSec: 90 };
    const recLv = getCloneResearchLevel(meta, 'recycler');
    const effLv = Math.max(1, recLv);
    const recCfg = (cfg.research && cfg.research.recycler) || {};
    const multList = source === 'cloned' ? recCfg.clonedYieldMults : recCfg.origYieldMults;
    const mult = (multList && multList[effLv]) || (source === 'cloned' ? 0.5 : 1.0);
    const speed = (recCfg.speedMults && recCfg.speedMults[effLv]) || 1.0;
    return {
      rpYield: Math.max(1, Math.round(base.rpYield * mult)),
      durationSec: Math.max(10, Math.round(base.durationSec / speed)),
      unlocked: recLv >= 1,
      recLv,
      source: source === 'cloned' ? 'cloned' : 'original',
    };
  }

  function getSelfSustainMetrics(partOrId, meta = null) {
    const cloneRec = getCloneRecipe(partOrId, meta);
    const clonedRec = getRecycleRecipe(partOrId, meta, 'cloned');
    const netRp = clonedRec.rpYield - cloneRec.rpCost;
    return {
      rpCost: cloneRec.rpCost,
      clonedRecycleRp: clonedRec.rpYield,
      netRpPerRecycledClone: netRp,
      ratio: round2(clonedRec.rpYield / Math.max(1, cloneRec.rpCost)),
      isSelfSustaining: clonedRec.rpYield >= cloneRec.rpCost,
      isSurplus50Pct: clonedRec.rpYield >= cloneRec.rpCost * 2,
    };
  }

  function getCardCloneCost(partOrId, meta = null) {
    return getCloneRecipe(partOrId, meta).ptCost;
  }

  function getNextCloneLineCost(meta) {
    const info = getCloneResearchInfo(meta, 'slots');
    return info ? info.nextCost : null;
  }

  function getAvailableOriginalForClone(meta, partId) {
    if (!meta || !partId) return 0;
    const orig = getOriginalStockCount(meta, partId);
    const cloned = getClonedStockCount(meta, partId);
    const equipped = getEquippedCountInDeck(meta, partId);
    // Equipped slots can be backed by cloned copies first; only excess equipped slots lock originals!
    const lockedOriginals = Math.max(0, equipped - cloned);
    return Math.max(0, orig - lockedOriginals);
  }

  function getAvailableCardsForRecycle(meta, partId, source = 'cloned') {
    if (!meta || !partId) return 0;
    const orig = getOriginalStockCount(meta, partId);
    const cloned = getClonedStockCount(meta, partId);
    const total = orig + cloned;
    const equipped = getEquippedCountInDeck(meta, partId);
    const freeTotal = Math.max(0, total - equipped);
    return Math.min(source === 'original' ? orig : cloned, freeTotal);
  }

  function getLineHopperCaps(partOrId, meta = null) {
    const rec = getCloneRecipe(partOrId, meta);
    const mult = (Data.CLONE_COMPANY_CONFIG && Data.CLONE_COMPANY_CONFIG.maxHopperCycles) || 5;
    return { ptCap: rec.ptCost * mult, rpCap: rec.rpCost * mult, cycles: mult, maxCycles: mult };
  }

  function routePtToAutomatedLines(meta, ptAmount) {
    if (!meta || ptAmount <= 0 || !isCardCloneUnlocked(meta)) return 0;
    const cc = ensureCloneCompany(meta);
    let left = Math.floor(ptAmount);
    let routed = 0;
    // Pass 1: prioritize automated PT-mode lines needing 1 full cycle; Pass 2: top up 5x hopper!
    // RP-mode lines take ZERO Play Points!
    for (let pass = 0; pass < 2 && left > 0; pass++) {
      for (let i = 0; i < cc.linesUnlocked && left > 0; i++) {
        const line = cc.lines[i];
        if (!line || !line.placed || !line.autoEnabled || !line.moldPartId) continue;
        if ((line.fuelMode || 'pt') !== 'pt') continue;
        const rec = getCloneRecipe(line.moldPartId, meta);
        const targetCap = pass === 0 ? rec.ptCost : getLineHopperCaps(line.moldPartId, meta).ptCap;
        const need = Math.max(0, targetCap - (line.allocatedPt || 0));
        if (need <= 0) continue;
        const give = Math.min(left, need);
        line.allocatedPt = (line.allocatedPt || 0) + give;
        left -= give;
        routed += give;
      }
    }
    return routed;
  }

  function routeRpToAutomatedLines(meta, rpAmount) {
    if (!meta || rpAmount <= 0 || !isRecyclerUnlocked(meta)) return 0;
    const cc = ensureCloneCompany(meta);
    if (!cc.autoRpEnabled) return 0;
    let left = Math.floor(rpAmount);
    let routed = 0;
    // ONLY routes RP into RP-mode automated lines!
    for (let pass = 0; pass < 2 && left > 0; pass++) {
      for (let i = 0; i < cc.linesUnlocked && left > 0; i++) {
        const line = cc.lines[i];
        if (!line || !line.placed || !line.autoEnabled || !line.moldPartId) continue;
        if (line.fuelMode !== 'rp') continue;
        const rec = getCloneRecipe(line.moldPartId, meta);
        const targetCap = pass === 0 ? rec.rpCost : getLineHopperCaps(line.moldPartId, meta).rpCap;
        const need = Math.max(0, targetCap - (line.allocatedRp || 0));
        if (need <= 0) continue;
        const give = Math.min(left, need);
        line.allocatedRp = (line.allocatedRp || 0) + give;
        left -= give;
        routed += give;
      }
    }
    return routed;
  }

  function awardMetaPoints(meta, amount, nowMs = Date.now()) {
    const amt = Math.max(0, Math.floor(Number(amount) || 0));
    if (!meta || amt <= 0) return { addedToWallet: 0, routedToLines: 0, tickRes: null };
    let routedToLines = 0;
    if (isCardCloneUnlocked(meta)) {
      const cc = ensureCloneCompany(meta);
      const pct = clamp(Math.floor(cc.autoPtPercent || 0), 0, 100);
      if (pct > 0) {
        const budget = Math.floor((amt * pct) / 100);
        routedToLines = routePtToAutomatedLines(meta, budget);
      }
    }
    const addedToWallet = amt - routedToLines;
    meta.points = Math.max(0, Math.floor(meta.points || 0)) + addedToWallet;
    const tickRes = routedToLines > 0 ? tickCloneCompany(meta, nowMs) : null;
    return { addedToWallet, routedToLines, tickRes };
  }

  function getRecycleSleeveMatchingAvail(meta, partId, mode = 'all') {
    if (!meta || !partId) return 0;
    if (mode === 'cloned_only') return getAvailableCardsForRecycle(meta, partId, 'cloned');
    if (mode === 'original_only') return getAvailableCardsForRecycle(meta, partId, 'original');
    const orig = getOriginalStockCount(meta, partId);
    const cloned = getClonedStockCount(meta, partId);
    const equipped = getEquippedCountInDeck(meta, partId);
    return Math.max(0, orig + cloned - equipped);
  }

  function getRecycleSleeveEntry(meta, partId) {
    if (!meta || !partId) return null;
    const cc = ensureCloneCompany(meta);
    if (!Array.isArray(cc.recycleSleeves)) cc.recycleSleeves = [];
    return cc.recycleSleeves.find((e) => e && e.partId === partId) || null;
  }

  function isCardInRecycleSleeve(meta, partId) {
    return Boolean(getRecycleSleeveEntry(meta, partId));
  }

  function feedRecycleSleevesIntoRecycler(meta, nowMs = Date.now()) {
    const started = [];
    if (!meta || !isRecyclerUnlocked(meta)) return started;
    const cc = ensureCloneCompany(meta);
    const activeFurnaces = getPlacedFurnaceCount(meta);
    if (activeFurnaces <= 0) return started;
    if (!Array.isArray(cc.recycleJobs)) cc.recycleJobs = [];
    if (!Array.isArray(cc.recycleSleeves) || cc.recycleSleeves.length === 0) return started;

    // 1) Track inflows per sleeve using deterministic ratio splitter (works even when placed Furnaces are full!)
    for (const entry of cc.recycleSleeves) {
      if (!entry || !Data.PART_MAP[entry.partId]) continue;
      const mode = entry.mode || 'all';
      const pct = clamp(Math.floor(entry.percent !== undefined ? Number(entry.percent) : 100), 1, 100);
      entry.percent = pct;
      const curAvail = getRecycleSleeveMatchingAvail(meta, entry.partId, mode);
      if (entry.lastAvail === null || entry.lastAvail === undefined) {
        entry.lastAvail = curAvail;
      } else if (curAvail > entry.lastAvail) {
        const delta = curAvail - entry.lastAvail;
        if (pct >= 100) {
          entry.queuedCount = curAvail;
          entry.ratioAcc = 0;
        } else {
          const totalAcc = (entry.ratioAcc || 0) + delta * pct;
          entry.queuedCount = (entry.queuedCount || 0) + Math.floor(totalAcc / 100);
          entry.ratioAcc = totalAcc % 100;
        }
        entry.lastAvail = curAvail;
      } else if (curAvail < entry.lastAvail) {
        entry.lastAvail = curAvail;
      }
      if (pct >= 100) {
        entry.queuedCount = curAvail;
        entry.ratioAcc = 0;
      } else {
        entry.queuedCount = Math.min(Math.max(0, Math.floor(entry.queuedCount || 0)), curAvail);
      }
    }

    // 2) Feed queued copies into open PLACED Recycler Furnace slots (round-robin across placed sleeves)
    let guard = 0;
    while (cc.recycleJobs.length < activeFurnaces && guard < 20) {
      guard += 1;
      let fedThisPass = false;
      for (const entry of cc.recycleSleeves) {
        if (cc.recycleJobs.length >= activeFurnaces) break;
        if (!entry || !Data.PART_MAP[entry.partId]) continue;
        const pct = entry.percent || 100;
        if (pct < 100 && (entry.queuedCount || 0) <= 0) continue;
        const part = Data.PART_MAP[entry.partId];
        const mode = entry.mode || 'all';
        let src = null;
        if (mode === 'cloned_only') {
          if (getAvailableCardsForRecycle(meta, part.id, 'cloned') >= 1) src = 'cloned';
        } else if (mode === 'original_only') {
          if (getAvailableCardsForRecycle(meta, part.id, 'original') >= 1) src = 'original';
        } else {
          if (getAvailableCardsForRecycle(meta, part.id, 'cloned') >= 1) src = 'cloned';
          else if (getAvailableCardsForRecycle(meta, part.id, 'original') >= 1) src = 'original';
        }
        if (!src) continue;

        if (src === 'original') {
          meta.stock[part.id] = getOriginalStockCount(meta, part.id) - 1;
          if (meta.stock[part.id] <= 0) delete meta.stock[part.id];
        } else {
          meta.clonedStock[part.id] = getClonedStockCount(meta, part.id) - 1;
          if (meta.clonedStock[part.id] <= 0) delete meta.clonedStock[part.id];
        }
        const afterAvail = getRecycleSleeveMatchingAvail(meta, part.id, mode);
        entry.lastAvail = afterAvail;
        if (pct < 100) {
          entry.queuedCount = Math.max(0, Math.min((entry.queuedCount || 1) - 1, afterAvail));
        } else {
          entry.queuedCount = afterAvail;
        }

        const rec = getRecycleRecipe(part, meta, src);
        const durationMs = rec.durationSec * 1000;
        const job = {
          uid: `rc_auto_${nowMs}_${started.length}_${Math.floor(Math.random() * 9999)}`,
          partId: part.id,
          rarity: part.rarity,
          source: src,
          startedAt: nowMs,
          finishAt: nowMs + durationMs,
          durationMs,
          rpYield: rec.rpYield,
          fromSleeve: true,
        };
        cc.recycleJobs.push(job);
        started.push({ part, job });
        fedThisPass = true;
      }
      if (!fedThisPass) break;
    }
    return started;
  }

  function setCardRecycleSleeve(meta, partId, enabled, { mode, percent, autoPlace = false, nowMs = Date.now() } = {}) {
    if (!meta || !isCardCloneUnlocked(meta)) {
      return { ok: false, reason: 'locked', message: '実績「カード複製会社設立」を解除してください' };
    }
    const part = Data.PART_MAP[partId];
    if (!part) return { ok: false, reason: 'invalid', message: '無効なカードです' };
    const cc = ensureCloneCompany(meta);
    if (!Array.isArray(cc.recycleSleeves)) cc.recycleSleeves = [];
    const maxSleeves = getMaxRecycleSleeves(meta);
    const validModes = new Set(['all', 'cloned_only', 'original_only']);

    const idx = cc.recycleSleeves.findIndex((e) => e && e.partId === partId);
    let finalMode = 'all';
    let finalPercent = 100;

    if (enabled) {
      if (!isRecyclerUnlocked(meta)) {
        return {
          ok: false,
          reason: 'recycler_locked',
          message: 'リサイクルスリーブを使うには「♻️ リサイクル装置の研究 Lv.1」が必要です！',
        };
      }
      if (idx === -1) {
        if (maxSleeves <= 0) {
          return {
            ok: false,
            reason: 'max_sleeves',
            max: 0,
            message: '「🏭 スロット研究 Lv.1」でリサイクルスリーブ枠を解放してください！',
          };
        }
        let placedSleeves = getPlacedSleeveCount(meta);
        if (cc.recycleSleeves.length >= placedSleeves) {
          if (autoPlace && placedSleeves < maxSleeves) {
            cc.placedSleeveSlots = placedSleeves + 1;
            placedSleeves = cc.placedSleeveSlots;
          } else if (placedSleeves < maxSleeves) {
            return {
              ok: false,
              reason: 'no_sleeve_placed',
              max: maxSleeves,
              placed: placedSleeves,
              message: '空き分配スリーブが未設置です（設備インベントリからスリーブを設置してください）',
            };
          } else {
            return {
              ok: false,
              reason: 'max_sleeves',
              max: maxSleeves,
              message:
                maxSleeves < 3
                  ? `リサイクルスリーブ満枠（現在最大${maxSleeves}枠・スロット研究で最大3枠まで拡張可能）`
                  : `リサイクルスリーブは最大${maxSleeves}枠までです（他のカードを解除してください）`,
            };
          }
        }
        finalMode = validModes.has(mode) ? mode : 'all';
        finalPercent = clamp(Math.floor(percent !== undefined ? Number(percent) : 100), 1, 100);
        const avail = getRecycleSleeveMatchingAvail(meta, partId, finalMode);
        const totalPts = avail * finalPercent;
        const queuedCount = finalPercent >= 100 ? avail : Math.floor(totalPts / 100);
        const ratioAcc = finalPercent >= 100 ? 0 : totalPts % 100;
        cc.recycleSleeves.push({
          partId,
          mode: finalMode,
          percent: finalPercent,
          ratioAcc,
          queuedCount,
          lastAvail: avail,
        });
      } else {
        const cur = cc.recycleSleeves[idx];
        finalMode = mode !== undefined && validModes.has(mode) ? mode : cur.mode || 'all';
        finalPercent =
          percent !== undefined
            ? clamp(Math.floor(Number(percent) || 100), 1, 100)
            : clamp(Math.floor(cur.percent !== undefined ? Number(cur.percent) : 100), 1, 100);
        if (finalMode !== cur.mode || finalPercent !== cur.percent) {
          const avail = getRecycleSleeveMatchingAvail(meta, partId, finalMode);
          const totalPts = avail * finalPercent;
          cur.mode = finalMode;
          cur.percent = finalPercent;
          cur.lastAvail = avail;
          cur.queuedCount = finalPercent >= 100 ? avail : Math.floor(totalPts / 100);
          cur.ratioAcc = finalPercent >= 100 ? 0 : totalPts % 100;
        }
      }
    } else if (idx !== -1) {
      cc.recycleSleeves.splice(idx, 1);
    }
    const tickRes = tickCloneCompany(meta, nowMs);
    return { ok: true, enabled: Boolean(enabled), part, mode: finalMode, percent: finalPercent, tickRes };
  }

  function setRecycleSleevePercent(meta, partId, percent, nowMs = Date.now()) {
    const entry = getRecycleSleeveEntry(meta, partId);
    if (!entry) return { ok: false, reason: 'not_in_sleeve' };
    return setCardRecycleSleeve(meta, partId, true, { percent, nowMs });
  }

  function cycleRecycleSleeveMode(meta, partId, nowMs = Date.now()) {
    const entry = getRecycleSleeveEntry(meta, partId);
    if (!entry) return { ok: false, reason: 'not_in_sleeve' };
    const order = ['all', 'cloned_only', 'original_only'];
    const nextMode = order[(order.indexOf(entry.mode || 'all') + 1) % order.length];
    return setCardRecycleSleeve(meta, partId, true, { mode: nextMode, nowMs });
  }

  function canLineAffordAutoStart(line, rec, recyclerOpen) {
    const fuel = line.fuelMode === 'rp' && recyclerOpen ? 'rp' : 'pt';
    if (fuel === 'rp') return (line.allocatedRp || 0) >= rec.rpCost;
    return (line.allocatedPt || 0) >= rec.ptCost;
  }

  function deductLineAutoStart(line, rec, recyclerOpen) {
    const fuel = line.fuelMode === 'rp' && recyclerOpen ? 'rp' : 'pt';
    if (fuel === 'rp') {
      line.allocatedRp = Math.max(0, (line.allocatedRp || 0) - rec.rpCost);
    } else {
      line.allocatedPt = Math.max(0, (line.allocatedPt || 0) - rec.ptCost);
    }
    return fuel;
  }

  function tickCloneCompany(meta, nowMs = Date.now()) {
    const result = { completedRecycles: [], completedClones: [], autoStartedClones: [], autoStartedRecycles: [] };
    if (!meta || !isCardCloneUnlocked(meta)) return result;
    const cc = ensureCloneCompany(meta);
    const recyclerOpen = isRecyclerUnlocked(meta);

    // 1) Settle completed Recycling jobs -> grant RP (auto-routing into RP-driven automated lines!)
    const stillRecycling = [];
    const revealReq = (Data.CLONE_COMPANY_CONFIG && Data.CLONE_COMPANY_CONFIG.forgerRevealRp) || 60;
    for (const rj of cc.recycleJobs || []) {
      if (nowMs >= rj.finishAt) {
        const routedRp = routeRpToAutomatedLines(meta, rj.rpYield);
        const walletRp = rj.rpYield - routedRp;
        meta.recyclePoints = Math.max(0, Math.floor(meta.recyclePoints || 0)) + walletRp;
        cc.totalRpEarned = Math.max(0, Math.floor(cc.totalRpEarned || 0)) + (rj.rpYield || 0);
        if (!cc.forgerRevealed && (cc.totalRpEarned >= revealReq || meta.recyclePoints >= revealReq)) {
          cc.forgerRevealed = true;
          result.forgerNewlyRevealed = true;
        }
        result.completedRecycles.push({ ...rj, routedRp, walletRp });
      } else {
        stillRecycling.push(rj);
      }
    }
    cc.recycleJobs = stillRecycling;
    if (result.completedRecycles.length > 0) {
      pruneOrphanedForgedCards(meta);
    }

    // 2) Continuous factory production on every PLACED line with a fitted Original Mold (supports multi-cycle offline catch-up!)
    for (let i = 0; i < cc.linesUnlocked; i++) {
      const line = cc.lines[i];
      if (!line || !line.placed) continue;
      let cycleGuard = 0;
      while (cycleGuard < 10) {
        cycleGuard += 1;
        // 2a) Settle finished cloning cycle -> deliver CLONED card strictly into meta.clonedStock!
        if (line.job && nowMs >= line.job.finishAt) {
          const finishedJob = line.job;
          const qty = Math.max(1, finishedJob.outputCount || 1);
          meta.clonedStock[finishedJob.partId] = getClonedStockCount(meta, finishedJob.partId) + qty;
          if (!meta.funStats) meta.funStats = createDefaultFunStats();
          meta.funStats.cardsCloned = (meta.funStats.cardsCloned || 0) + qty;
          line.totalProduced = (line.totalProduced || 0) + qty;
          line.job = null;
          result.completedClones.push({ lineIdx: i, ...finishedJob, outputCount: qty });

          // If auto-production is ON & active fuel hopper has enough PT (or RP), immediately chain next cycle!
          if (line.autoEnabled && line.moldPartId && Data.PART_MAP[line.moldPartId]) {
            const part = Data.PART_MAP[line.moldPartId];
            const rec = getCloneRecipe(part, meta);
            if (canLineAffordAutoStart(line, rec, recyclerOpen)) {
              const usedFuel = deductLineAutoStart(line, rec, recyclerOpen);
              const durationMs = rec.durationSec * 1000;
              const chainStart = finishedJob.finishAt;
              line.job = {
                partId: part.id,
                rarity: part.rarity,
                fuelMode: usedFuel,
                startedAt: chainStart,
                finishAt: chainStart + durationMs,
                durationMs,
                outputCount: rec.outputCount || 1,
              };
              result.autoStartedClones.push({ lineIdx: i, part, job: line.job });
              continue; // Check if chained cycle ALSO already finished during offline elapsed time!
            }
          }
          break;
        }

        // 2b) Idle line with fitted Mold + autoEnabled + enough buffered fuel -> auto-start production!
        if (!line.job && line.autoEnabled && line.moldPartId && Data.PART_MAP[line.moldPartId]) {
          const part = Data.PART_MAP[line.moldPartId];
          const rec = getCloneRecipe(part, meta);
          if (canLineAffordAutoStart(line, rec, recyclerOpen)) {
            const usedFuel = deductLineAutoStart(line, rec, recyclerOpen);
            const durationMs = rec.durationSec * 1000;
            line.job = {
              partId: part.id,
              rarity: part.rarity,
              fuelMode: usedFuel,
              startedAt: nowMs,
              finishAt: nowMs + durationMs,
              durationMs,
              outputCount: rec.outputCount || 1,
            };
            result.autoStartedClones.push({ lineIdx: i, part, job: line.job });
          }
        }
        break;
      }
    }

    // 3) Auto-feed cards designated in Recycle Sleeves into open Recycler Furnace slots!
    result.autoStartedRecycles = feedRecycleSleevesIntoRecycler(meta, nowMs);

    return result;
  }

  function unlockNextCloneLine(meta) {
    return upgradeCloneResearch(meta, 'slots');
  }

  function setCloneLineFuelMode(meta, lineIdx, fuelMode, nowMs = Date.now()) {
    if (!meta || !isCardCloneUnlocked(meta)) return { ok: false, reason: 'locked' };
    const cc = ensureCloneCompany(meta);
    const line = cc.lines[lineIdx];
    if (!line || lineIdx < 0 || lineIdx >= cc.linesUnlocked) return { ok: false, reason: 'line_locked' };
    if (!line.placed) return { ok: false, reason: 'not_placed', message: 'まずインベントリから複製ラインを設置してください' };
    const nextFuel = fuelMode === 'rp' ? 'rp' : 'pt';
    if (nextFuel === 'rp' && !isRecyclerUnlocked(meta)) {
      return {
        ok: false,
        reason: 'recycler_locked',
        message: 'RP駆動複製は「♻️ リサイクル装置の研究 Lv.1」で解放されます！',
      };
    }
    let refundedPt = 0;
    let refundedRp = 0;
    if (nextFuel === 'rp' && (line.allocatedPt || 0) > 0) {
      refundedPt = Math.floor(line.allocatedPt);
      meta.points = (meta.points || 0) + refundedPt;
      line.allocatedPt = 0;
    } else if (nextFuel === 'pt' && (line.allocatedRp || 0) > 0) {
      refundedRp = Math.floor(line.allocatedRp);
      meta.recyclePoints = (meta.recyclePoints || 0) + refundedRp;
      line.allocatedRp = 0;
    }
    line.fuelMode = nextFuel;
    const tickRes = tickCloneCompany(meta, nowMs);
    return { ok: true, fuelMode: nextFuel, refundedPt, refundedRp, tickRes };
  }

  function installCloneMold(meta, lineIdx, partId, nowMs = Date.now()) {
    if (!meta || !isCardCloneUnlocked(meta)) {
      return { ok: false, reason: 'locked', message: '実績「カード複製会社設立」を解除してください' };
    }
    tickCloneCompany(meta, nowMs);
    const cc = ensureCloneCompany(meta);
    const line = cc.lines[lineIdx];
    if (!line || lineIdx < 0 || lineIdx >= cc.linesUnlocked) {
      return { ok: false, reason: 'line_locked', message: 'このラインは未解放です' };
    }
    if (!line.placed) {
      return { ok: false, reason: 'not_placed', message: 'このラインは未設置です（設備インベントリから設置してください）' };
    }
    if (line.job) {
      return { ok: false, reason: 'busy', message: '複製稼働中は原版を変更できません' };
    }
    const part = partId ? Data.PART_MAP[partId] : null;
    if (!part) {
      return { ok: false, reason: 'invalid', message: '原版にするカードを選択してください' };
    }
    if (part.isForged) {
      return {
        ok: false,
        reason: 'forged_cannot_clone',
        message: '偽造キメラカードは不安定なため複製ラインの原版にはできません',
      };
    }
    if (line.moldPartId === part.id) {
      return { ok: true, alreadyInstalled: true, part, line };
    }

    // STRICT: Only ORIGINAL cards can be fitted into a Cloning Slot as a Mold (never Cloned cards!)
    const origAvail = getAvailableOriginalForClone(meta, part.id);
    if (origAvail < 1) {
      const hasCloneOnly = getClonedStockCount(meta, part.id) > 0 && getOriginalStockCount(meta, part.id) === 0;
      return {
        ok: false,
        reason: hasCloneOnly ? 'cloned_cannot_reclone' : 'no_original',
        message: hasCloneOnly
          ? '複製カードは原版にできません（射的でオリジナルカードを入手してください）'
          : getOriginalStockCount(meta, part.id) > 0
          ? 'オリジナルカードが初期枠に装着中です（外してからセットしてください）'
          : 'オリジナルカードの在庫がありません（セット時に原本を1枚消費します）',
      };
    }

    // Refund any unspent PT/RP from previous mold cleanly before scrapping the old mold!
    if (line.allocatedPt > 0) {
      meta.points = (meta.points || 0) + line.allocatedPt;
      line.allocatedPt = 0;
    }
    if (line.allocatedRp > 0) {
      meta.recyclePoints = (meta.recyclePoints || 0) + line.allocatedRp;
      line.allocatedRp = 0;
    }

    // Consume 1 ORIGINAL card permanently into this press slot's mold!
    meta.stock[part.id] = getOriginalStockCount(meta, part.id) - 1;
    if (meta.stock[part.id] <= 0) delete meta.stock[part.id];
    line.moldPartId = part.id;
    line.autoEnabled = true;
    const tickRes = tickCloneCompany(meta, nowMs);
    return { ok: true, part, line, tickRes };
  }

  function clearCloneMold(meta, lineIdx) {
    if (!meta || !isCardCloneUnlocked(meta)) return { ok: false, reason: 'locked' };
    const cc = ensureCloneCompany(meta);
    const line = cc.lines[lineIdx];
    if (!line || lineIdx < 0 || lineIdx >= cc.linesUnlocked) return { ok: false, reason: 'line_locked' };
    if (!line.placed) return { ok: false, reason: 'not_placed', message: 'このラインは未設置です' };
    if (line.job) return { ok: false, reason: 'busy', message: '複製稼働中は原版を外せません（完成をお待ちください）' };
    const prevMoldId = line.moldPartId;
    const refundedPt = Math.max(0, Math.floor(line.allocatedPt || 0));
    const refundedRp = Math.max(0, Math.floor(line.allocatedRp || 0));
    meta.points = (meta.points || 0) + refundedPt;
    meta.recyclePoints = (meta.recyclePoints || 0) + refundedRp;
    line.allocatedPt = 0;
    line.allocatedRp = 0;
    line.moldPartId = null;
    return { ok: true, removedPartId: prevMoldId, refundedPt, refundedRp };
  }

  function toggleCloneLineAuto(meta, lineIdx, nowMs = Date.now()) {
    if (!meta || !isCardCloneUnlocked(meta)) return { ok: false, reason: 'locked' };
    const cc = ensureCloneCompany(meta);
    const line = cc.lines[lineIdx];
    if (!line || lineIdx < 0 || lineIdx >= cc.linesUnlocked) return { ok: false, reason: 'line_locked' };
    if (!line.placed) return { ok: false, reason: 'not_placed' };
    line.autoEnabled = !line.autoEnabled;
    const tickRes = tickCloneCompany(meta, nowMs);
    return { ok: true, autoEnabled: line.autoEnabled, tickRes };
  }

  function setCloneAutoSettings(meta, { autoPtPercent, autoRpEnabled } = {}, nowMs = Date.now()) {
    if (!meta || !isCardCloneUnlocked(meta)) return { ok: false, reason: 'locked' };
    const cc = ensureCloneCompany(meta);
    if (autoPtPercent !== undefined) {
      cc.autoPtPercent = clamp(Math.floor(Number(autoPtPercent) || 0), 0, 100);
    }
    if (autoRpEnabled !== undefined) {
      cc.autoRpEnabled = Boolean(autoRpEnabled);
    }
    const tickRes = tickCloneCompany(meta, nowMs);
    return { ok: true, autoPtPercent: cc.autoPtPercent, autoRpEnabled: cc.autoRpEnabled, tickRes };
  }

  function allocateToCloneLine(meta, lineIdx, { pt = 0, rp = 0 } = {}, nowMs = Date.now()) {
    if (!meta || !isCardCloneUnlocked(meta)) return { ok: false, reason: 'locked' };
    const cc = ensureCloneCompany(meta);
    const line = cc.lines[lineIdx];
    if (!line || lineIdx < 0 || lineIdx >= cc.linesUnlocked) return { ok: false, reason: 'line_locked' };
    if (!line.placed) return { ok: false, reason: 'not_placed', message: 'まずインベントリから複製ラインを設置してください' };
    if (!line.moldPartId || !Data.PART_MAP[line.moldPartId]) {
      return { ok: false, reason: 'no_mold', message: 'まずオリジナルカードを原版スロットにはめてください' };
    }
    const caps = getLineHopperCaps(line.moldPartId, meta);
    const fuel = line.fuelMode === 'rp' && isRecyclerUnlocked(meta) ? 'rp' : 'pt';
    let movedPt = 0;
    let movedRp = 0;
    const wantPt = Math.max(0, Math.floor(Number(pt) || 0));
    const wantRp = Math.max(0, Math.floor(Number(rp) || 0));
    if (fuel === 'pt' && wantPt > 0) {
      const capPt = Math.max(0, caps.ptCap - (line.allocatedPt || 0));
      movedPt = Math.min(wantPt, capPt, Math.max(0, Math.floor(meta.points || 0)));
      if (movedPt > 0) {
        meta.points -= movedPt;
        line.allocatedPt = (line.allocatedPt || 0) + movedPt;
      }
    }
    if (fuel === 'rp' && wantRp > 0) {
      const capRp = Math.max(0, caps.rpCap - (line.allocatedRp || 0));
      movedRp = Math.min(wantRp, capRp, Math.max(0, Math.floor(meta.recyclePoints || 0)));
      if (movedRp > 0) {
        meta.recyclePoints -= movedRp;
        line.allocatedRp = (line.allocatedRp || 0) + movedRp;
      }
    }
    const tickRes = tickCloneCompany(meta, nowMs);
    return { ok: true, movedPt, movedRp, fuelMode: fuel, line, tickRes };
  }

  function reclaimCloneLineAllocation(meta, lineIdx) {
    if (!meta || !isCardCloneUnlocked(meta)) return { ok: false, reason: 'locked' };
    const cc = ensureCloneCompany(meta);
    const line = cc.lines[lineIdx];
    if (!line || lineIdx < 0 || lineIdx >= cc.linesUnlocked) return { ok: false, reason: 'line_locked' };
    if (!line.placed) return { ok: false, reason: 'not_placed' };
    const refundedPt = Math.max(0, Math.floor(line.allocatedPt || 0));
    const refundedRp = Math.max(0, Math.floor(line.allocatedRp || 0));
    meta.points = (meta.points || 0) + refundedPt;
    meta.recyclePoints = (meta.recyclePoints || 0) + refundedRp;
    line.allocatedPt = 0;
    line.allocatedRp = 0;
    return { ok: true, refundedPt, refundedRp };
  }

  function startCloneLineManual(meta, lineIdx, nowMs = Date.now()) {
    if (!meta || !isCardCloneUnlocked(meta)) {
      return { ok: false, reason: 'locked', message: '実績「カード複製会社設立」を解除してください' };
    }
    tickCloneCompany(meta, nowMs);
    const cc = ensureCloneCompany(meta);
    const line = cc.lines[lineIdx];
    if (!line || lineIdx < 0 || lineIdx >= cc.linesUnlocked) {
      return { ok: false, reason: 'line_locked', message: 'このラインは未解放です' };
    }
    if (!line.placed) {
      return { ok: false, reason: 'not_placed', message: 'このラインは未設置です（設備インベントリから設置してください）' };
    }
    if (line.job) {
      return { ok: false, reason: 'busy', message: 'このラインは現在複製稼働中です' };
    }
    const part = line.moldPartId ? Data.PART_MAP[line.moldPartId] : null;
    if (!part) {
      return { ok: false, reason: 'no_mold', message: 'まずオリジナルカードを原版スロットにはめてください' };
    }

    const rec = getCloneRecipe(part, meta);
    const fuel = line.fuelMode === 'rp' && isRecyclerUnlocked(meta) ? 'rp' : 'pt';
    let ptSpent = 0;
    let rpSpent = 0;

    if (fuel === 'rp') {
      const allocRp = Math.max(0, Math.floor(line.allocatedRp || 0));
      const needWalletRp = Math.max(0, rec.rpCost - allocRp);
      const walletRp = Math.max(0, Math.floor(meta.recyclePoints || 0));
      if (walletRp < needWalletRp) {
        return {
          ok: false,
          reason: 'insufficient_rp',
          rpCost: rec.rpCost,
          message: `RP不足（あと ${needWalletRp - walletRp}RP 必要）`,
        };
      }
      meta.recyclePoints = walletRp - needWalletRp;
      line.allocatedRp = Math.max(0, allocRp - rec.rpCost);
      rpSpent = rec.rpCost;
    } else {
      const allocPt = Math.max(0, Math.floor(line.allocatedPt || 0));
      const needWalletPt = Math.max(0, rec.ptCost - allocPt);
      const walletPt = Math.max(0, Math.floor(meta.points || 0));
      if (walletPt < needWalletPt) {
        return {
          ok: false,
          reason: 'insufficient_points',
          cost: rec.ptCost,
          message: `PT不足（あと ${needWalletPt - walletPt}PT 必要）`,
        };
      }
      meta.points = walletPt - needWalletPt;
      line.allocatedPt = Math.max(0, allocPt - rec.ptCost);
      ptSpent = rec.ptCost;
    }

    // Fitted Original Mold stays installed! Only active fuel (PT OR RP) is consumed!
    const durationMs = rec.durationSec * 1000;
    line.job = {
      partId: part.id,
      rarity: part.rarity,
      fuelMode: fuel,
      startedAt: nowMs,
      finishAt: nowMs + durationMs,
      durationMs,
      outputCount: rec.outputCount || 1,
    };
    return { ok: true, part, job: line.job, fuelMode: fuel, ptSpent, rpSpent };
  }

  function startCardRecycle(meta, partId, source = 'cloned', nowMs = Date.now()) {
    if (!meta || !isCardCloneUnlocked(meta)) {
      return { ok: false, reason: 'locked', message: '実績「カード複製会社設立」を解除してください' };
    }
    if (!isRecyclerUnlocked(meta)) {
      return {
        ok: false,
        reason: 'recycler_locked',
        message: 'リサイクル装置は「♻️ リサイクル装置の研究 Lv.1」で開発できます！',
      };
    }
    tickCloneCompany(meta, nowMs);
    const cc = ensureCloneCompany(meta);
    const activeFurnaces = getPlacedFurnaceCount(meta);
    if (activeFurnaces <= 0) {
      return {
        ok: false,
        reason: 'no_furnace_placed',
        message: 'リサイクル炉が未設置です（設備インベントリからリサイクル炉を設置してください）',
      };
    }
    if ((cc.recycleJobs || []).length >= activeFurnaces) {
      return {
        ok: false,
        reason: 'recycler_full',
        message: `設置中のリサイクル炉が満杯です（稼働 ${cc.recycleJobs.length}/${activeFurnaces}炉・インベントリから炉を増設または完了待ち）`,
      };
    }
    const part = Data.PART_MAP[partId];
    if (!part) return { ok: false, reason: 'invalid', message: '無効なカードです' };
    const src = source === 'original' ? 'original' : 'cloned';
    const avail = getAvailableCardsForRecycle(meta, part.id, src);
    if (avail < 1) {
      return {
        ok: false,
        reason: 'no_stock',
        message:
          src === 'original'
            ? 'リサイクル可能なオリジナル在庫がありません（装備中カードは外してください）'
            : 'リサイクル可能な複製カードがありません',
      };
    }

    if (src === 'original') {
      meta.stock[part.id] = getOriginalStockCount(meta, part.id) - 1;
      if (meta.stock[part.id] <= 0) delete meta.stock[part.id];
    } else {
      meta.clonedStock[part.id] = getClonedStockCount(meta, part.id) - 1;
      if (meta.clonedStock[part.id] <= 0) delete meta.clonedStock[part.id];
    }

    const rec = getRecycleRecipe(part, meta, src);
    const durationMs = rec.durationSec * 1000;
    const job = {
      uid: `rc_${nowMs}_${Math.floor(Math.random() * 99999)}`,
      partId: part.id,
      rarity: part.rarity,
      source: src,
      startedAt: nowMs,
      finishAt: nowMs + durationMs,
      durationMs,
      rpYield: rec.rpYield,
    };
    cc.recycleJobs.push(job);
    return { ok: true, part, job };
  }

  // ==================== COUNTERFEIT CHIMERA MIXER (偽造カード作成) ====================
  function getForgeRpCost(meta, ingredientCount = 2) {
    const cfg = Data.CLONE_COMPANY_CONFIG || {};
    const base = cfg.forgeBaseRpCost || 45;
    const extraCount = Math.max(0, clamp(Math.floor(Number(ingredientCount) || 2), 2, 4) - 2);
    const extra = extraCount * (cfg.forgeExtraCardRpCost || 15);
    const lv = getCloneResearchLevel(meta, 'forger');
    const mults = (cfg.research && cfg.research.forger && cfg.research.forger.rpCostMults) || [1, 1, 0.8, 0.65];
    return Math.max(10, Math.round((base + extra) * (mults[lv] || 1)));
  }

  function getAvailableCardsForForge(meta, partId) {
    if (!meta || !partId || !Data.PART_MAP[partId]) return 0;
    const total = getStockCount(meta, partId);
    const equipped = getEquippedCountInDeck(meta, partId);
    return Math.max(0, total - equipped);
  }

  function garbleTextFragments(fragments, rng = Math.random, maxLen = 46) {
    const glitches = ['▒▒', '▓', '█', '※', '¿', '╱', '??', '§'];
    const chunks = [];
    for (let i = 0; i < fragments.length; i++) {
      const clean = String(fragments[i] || '')
        .replace(/[「」『』（）()]/g, '')
        .trim();
      if (!clean) continue;
      const start = clean.length > 5 ? Math.floor(rng() * Math.min(4, clean.length - 3)) : 0;
      const take = clamp(3 + Math.floor(rng() * 5), 2, Math.max(2, clean.length - start));
      let piece = clean.slice(start, start + take);
      // Corrupt numbers inside the text so exact values cannot be read!
      piece = piece.replace(/\d/g, (d) => (rng() < 0.65 ? '?' : d));
      chunks.push(piece);
      if (i < fragments.length - 1 || rng() < 0.5) {
        chunks.push(glitches[Math.floor(rng() * glitches.length)]);
      }
    }
    const joined = chunks.join('');
    return (joined || '▒▒混線不明▒▒').slice(0, maxLen);
  }

  function rollForgedRarity(rng = Math.random, forgerLv = 1) {
    const cfg = (Data.CLONE_COMPANY_CONFIG && Data.CLONE_COMPANY_CONFIG.forgedRarityWeights) || {
      R: 30,
      SR: 30,
      SSR: 25,
      UR: 15,
    };
    const bonusHigh = Math.max(0, (forgerLv - 1) * 4);
    const table = [
      ['R', Math.max(15, (cfg.R || 30) - bonusHigh)],
      ['SR', cfg.SR || 30],
      ['SSR', (cfg.SSR || 25) + Math.ceil(bonusHigh * 0.6)],
      ['UR', (cfg.UR || 15) + Math.floor(bonusHigh * 0.6)],
    ];
    const total = table.reduce((s, [, w]) => s + w, 0);
    let r = rng() * total;
    for (const [rar, w] of table) {
      r -= w;
      if (r <= 0) return rar;
    }
    return 'SR';
  }

  function forgeChimeraCard(meta, ingredientPartIds = [], { rng = Math.random, nowMs = Date.now() } = {}) {
    if (!meta || !isCardCloneUnlocked(meta)) {
      return { ok: false, reason: 'locked', message: '実績「カード複製会社設立」を解除してください' };
    }
    if (!isForgerUnlocked(meta)) {
      return {
        ok: false,
        reason: 'forger_locked',
        message: '研究ツリーで「🧪 偽造カードの研究 Lv.1」をRPで解放してください！',
      };
    }
    if (!Array.isArray(ingredientPartIds) || ingredientPartIds.length < 2 || ingredientPartIds.length > 4) {
      return { ok: false, reason: 'invalid_count', message: 'ミキサーに入れるカードを2〜4枚選んでください' };
    }

    const neededByPart = {};
    const sourceCards = [];
    for (const pid of ingredientPartIds) {
      const p = Data.PART_MAP[pid];
      if (!p) return { ok: false, reason: 'invalid_part', message: '無効なカードが含まれています' };
      neededByPart[pid] = (neededByPart[pid] || 0) + 1;
      sourceCards.push(p);
    }
    for (const [pid, reqCnt] of Object.entries(neededByPart)) {
      const avail = getAvailableCardsForForge(meta, pid);
      if (avail < reqCnt) {
        const nm = Data.PART_MAP[pid] ? Data.PART_MAP[pid].name : pid;
        return {
          ok: false,
          reason: 'no_stock',
          message: `「${nm}」の未装着在庫が足りません（必要${reqCnt}枚 / 利用可能${avail}枚）`,
        };
      }
    }

    const rpCost = getForgeRpCost(meta, sourceCards.length);
    const curRp = Math.max(0, Math.floor(meta.recyclePoints || 0));
    if (curRp < rpCost) {
      return {
        ok: false,
        reason: 'insufficient_rp',
        rpCost,
        recyclePoints: curRp,
        message: `RP不足（必要 ♻${rpCost}RP / 所持 ♻${curRp}RP）`,
      };
    }

    // Deduct RP & consume 1 copy of each mixed card (cloned copies preferred over originals!)
    meta.recyclePoints = curRp - rpCost;
    for (const pid of ingredientPartIds) {
      consumeOneCardFromStock(meta, pid, { preferCloned: true });
    }

    // Flatten canonical base ingredient IDs (if re-mixing an existing forged card, pull its base ingredients!)
    const canonicalIngs = [];
    for (const card of sourceCards) {
      if (card.isForged && Array.isArray(card.ingredients)) {
        for (const subId of card.ingredients) {
          if (Data.PART_MAP[subId] && !Data.PART_MAP[subId].isForged && canonicalIngs.length < 4) {
            canonicalIngs.push(subId);
          }
        }
      } else if (!card.isForged && canonicalIngs.length < 4) {
        canonicalIngs.push(card.id);
      }
    }
    while (canonicalIngs.length < 2) {
      const fallback = Data.PARTS[Math.floor(rng() * Data.PARTS.length)];
      canonicalIngs.push(fallback.id);
    }

    const forgerLv = getCloneResearchLevel(meta, 'forger');
    const bonusArr =
      (Data.CLONE_COMPANY_CONFIG &&
        Data.CLONE_COMPANY_CONFIG.research &&
        Data.CLONE_COMPANY_CONFIG.research.forger &&
        Data.CLONE_COMPANY_CONFIG.research.forger.traitPowerBonus) || [0, 0, 0.15, 0.3];
    const powerBonus = bonusArr[forgerLv] || 0;

    const rarity = rollForgedRarity(rng, forgerLv);
    const baseParts = canonicalIngs.map((id) => Data.PART_MAP[id]).filter(Boolean);
    const pickedArchPart = baseParts[Math.floor(rng() * baseParts.length)] || Data.PARTS[0];
    const archetype = pickedArchPart.archetype || 'risk';
    const archDef = Data.ARCHETYPES[archetype] || Data.ARCHETYPES.risk;

    // 1) Blend real gameplay abilities from all mixed cards
    const traitParts = {};
    for (const bp of baseParts) {
      const rollPow = 0.55 + rng() * 0.75 + powerBonus;
      traitParts[bp.id] = round2(clamp((traitParts[bp.id] || 0) + rollPow, 0.4, 2.6));
    }

    // 2) Blend mutated numeric stats
    const rarTier = rarity === 'UR' ? 3 : rarity === 'SSR' ? 2 : rarity === 'SR' ? 1 : 0;
    const mods = {
      okWindowDelta: round3((rng() - 0.35) * 0.08 + rarTier * 0.006),
      magnetDelta: rng() < 0.6 ? round3(0.008 + rng() * 0.026 + rarTier * 0.004) : 0,
      speedMult: round2(0.88 + rng() * 0.24),
      baseScoreDelta: Math.round(-6 + rng() * (24 + rarTier * 16)),
      scoreMult: round2(0.95 + rng() * (0.22 + rarTier * 0.12)),
    };

    // 3) Mix in 1..2 active counterfeit demerits/constraints
    const demeritPool = [
      { type: 'narrow_window', value: round3(0.018 + rng() * 0.03), tag: '枠侵食' },
      { type: 'speed_surge', value: round2(1.07 + rng() * 0.13), tag: '暴走歯車' },
      { type: 'early_blackout', value: round2(0.55 + rng() * 0.4), tag: '混線暗転' },
      { type: 'sloppy_penalty', value: round2(0.64 + rng() * 0.14), tag: '粗雑減衰' },
      {
        type: 'parity_curse',
        parity: rng() < 0.5 ? 'even' : 'odd',
        value: Math.round(12 + rng() * 14),
        tag: '奇偶逆流',
      },
      {
        type: 'side_bias',
        side: rng() < 0.5 ? 'early' : 'late',
        value: round3(0.024 + rng() * 0.03),
        tag: '片側欠損',
      },
    ];
    const demCount = sourceCards.length >= 3 || rng() < 0.45 ? 2 : 1;
    const pickedDemerits = [];
    const poolCopy = [...demeritPool];
    for (let i = 0; i < demCount && poolCopy.length > 0; i++) {
      const idx = Math.floor(rng() * poolCopy.length);
      pickedDemerits.push(poolCopy.splice(idx, 1)[0]);
    }

    // 4) Splice & corrupt strings from the mixed cards so text is unreadable gibberish!
    const nameSplices = sourceCards.map((c, idx) => {
      const nm = String(c.name || '').replace(/[▒▒▓█※]/g, '');
      if (nm.length <= 2) return nm;
      const pos = idx % 2 === 0 ? 0 : Math.max(0, nm.length - 3);
      return nm.slice(pos, pos + 2 + Math.floor(rng() * 2));
    });
    const nameSeps = ['▒', '▓', '×', '※'];
    let garbledName = '';
    for (let i = 0; i < nameSplices.length; i++) {
      garbledName += nameSplices[i];
      if (i < nameSplices.length - 1) {
        garbledName += nameSeps[Math.floor(rng() * nameSeps.length)];
      }
    }
    garbledName = (garbledName || '偽▒混線カード').slice(0, 14);

    const mainFrags = baseParts.map((bp) => (typeof bp.mainEffect === 'function' ? bp.mainEffect(1) : ''));
    const subFrags = [
      ...baseParts.map((bp) => (typeof bp.subEffect === 'function' ? bp.subEffect(1) : '')),
      ...pickedDemerits.map((d) => `制約:${d.tag}`),
    ];
    const mainEffectText = garbleTextFragments(mainFrags, rng, 44);
    const subEffectText = `【混線制約】${garbleTextFragments(subFrags, rng, 40)}`;
    const statBadgeText = rng() < 0.5 ? '±?.??s/×?.?' : '+??▒/??%';
    const descText = `※偽造混線体※ ${mainEffectText} ／／ ${subEffectText}（※実戦投入まで正確な数値判読不能）`;
    const flavorFrags = baseParts.map((bp) => bp.flavor || bp.name);
    const flavor = `「${garbleTextFragments(flavorFrags, rng, 34)}…」`;

    const uid = `forged_${nowMs.toString(36)}_${Math.floor(rng() * 1679616).toString(36)}`;
    const spec = serializeForgedCardSpec({
      id: uid,
      name: garbledName,
      icon: '🧪',
      rarity,
      archetype,
      typeLine: `${archDef.mana} 偽造キメラ・${sourceCards.length}枚縫合`,
      tag: '偽造混線',
      statBadgeText,
      mainEffectText,
      subEffectText,
      descText,
      shortDesc: mainEffectText.slice(0, 24),
      flavor,
      ingredients: canonicalIngs,
      chimera: {
        traitParts,
        mods,
        demerits: pickedDemerits,
      },
      createdAt: nowMs,
    });

    const card = hydrateForgedCard(spec);
    if (!Array.isArray(meta.forgedCards)) meta.forgedCards = [];
    meta.forgedCards.push(spec);
    meta.stock[card.id] = 1;
    if (!meta.unlockedParts.includes(card.id)) meta.unlockedParts.push(card.id);
    if (!meta.funStats) meta.funStats = createDefaultFunStats();
    meta.funStats.cardsForged = (meta.funStats.cardsForged || 0) + 1;
    syncStarterDeckWithStock(meta);
    pruneOrphanedForgedCards(meta);

    return {
      ok: true,
      card,
      spec,
      rpPaid: rpCost,
      rpLeft: meta.recyclePoints,
      ingredients: canonicalIngs,
    };
  }

  // ==================== STORY PROGRESSION, INTERMISSION HANGOUTS & 3-WAY ENDINGS ====================
  function isShatekiShopUnlocked(meta) {
    if (!meta) return false;
    if (Array.isArray(meta.unlockedMilestones) && meta.unlockedMilestones.includes('u_streak_1')) return true;
    if ((meta.bestStreak || 0) >= 1) return true;
    if ((meta.totalShatekiHits || 0) > 0 || (meta.totalShotsFired || 0) > 0) return true;
    if ((meta.balls || 0) > 0 || (meta.freeTickets || 0) > 0) return true;
    if ((meta.points || 0) >= ((Data.SHATEKI_CONFIG && Data.SHATEKI_CONFIG.ballSingleCost) || 50)) return true;
    if (meta.story && meta.story.seenShatekiUnlock) return true;
    return false;
  }

  function isStoryCharacterUnlocked(meta, charId) {
    if (charId === 'jin' || charId === 'watch' || charId === 'natsume') return true;
    if (charId === 'rokka') return isBombShatekiUnlocked(meta);
    if (charId === 'shion') return isCardCloneUnlocked(meta);
    return false;
  }

  function getAvailableHangoutCharacters(meta) {
    const chars = Data.STORY_CHARACTERS || {};
    const order = ['natsume', 'rokka', 'shion'];
    return order
      .filter((cid) => chars[cid] && isStoryCharacterUnlocked(meta, cid))
      .map((cid) => ({
        ...chars[cid],
        affection:
          (meta && meta.story && meta.story.affection && Number(meta.story.affection[cid])) || 0,
      }));
  }

  function getAvailableCharacterOutfits(meta, charId, { includeAuto = true } = {}) {
    const chars = Data.STORY_CHARACTERS || {};
    const cDef = chars[charId];
    if (!cDef || !isStoryCharacterUnlocked(meta, charId)) return [];
    const outfitsObj = cDef.outfits || {};
    const list = [];
    if (includeAuto && charId !== 'watch') {
      list.push({ id: 'auto', label: '自動（季節・状況）' });
    }
    for (const [oid, oDef] of Object.entries(outfitsObj)) {
      if (charId === 'watch') {
        const st = (meta && meta.story) || {};
        const seenEnds = st.seenEndings || {};
        if (oid === 'shattered' && !isUraUnlocked(meta) && !(st.seenNormalStages && st.seenNormalStages['10'])) {
          continue;
        }
        if (
          oid === 'sealed' &&
          !seenEnds.good &&
          !seenEnds.reconcile &&
          !seenEnds.good_natsume &&
          !seenEnds.good_rokka &&
          !seenEnds.good_shion
        ) {
          continue;
        }
      }
      list.push({ id: oid, label: oDef.label || oid });
    }
    return list;
  }

  function getCharacterOutfitPref(meta, charId) {
    if (!meta || !meta.story || !meta.story.outfitPrefs) return 'auto';
    return meta.story.outfitPrefs[charId] || 'auto';
  }

  function setCharacterOutfitPref(meta, charId, outfitId) {
    if (!meta || !['jin', 'natsume', 'rokka', 'shion'].includes(charId)) return 'auto';
    meta.story = normalizeStoryState(meta.story);
    const cDef = Data.STORY_CHARACTERS && Data.STORY_CHARACTERS[charId];
    if (outfitId === 'auto' || !(cDef && cDef.outfits && cDef.outfits[outfitId])) {
      meta.story.outfitPrefs[charId] = 'auto';
    } else {
      meta.story.outfitPrefs[charId] = outfitId;
    }
    return meta.story.outfitPrefs[charId];
  }

  function cycleCharacterOutfitPref(meta, charId) {
    const opts = getAvailableCharacterOutfits(meta, charId, { includeAuto: true });
    if (opts.length === 0) return 'auto';
    const cur = getCharacterOutfitPref(meta, charId);
    const idx = opts.findIndex((o) => o.id === cur);
    const next = opts[(idx + 1) % opts.length];
    return setCharacterOutfitPref(meta, charId, next.id);
  }

  function resolveCharacterOutfit(charId, ctx = {}, meta = null) {
    const chars = Data.STORY_CHARACTERS || {};
    const cDef = chars[charId];
    if (!cDef || !cDef.outfits) return 'default';

    if (ctx && ctx.outfit && cDef.outfits[ctx.outfit]) {
      return ctx.outfit;
    }

    if (charId === 'watch') {
      if (ctx && ctx.isUra && cDef.outfits.shattered) return 'shattered';
      return 'default';
    }

    const pref = getCharacterOutfitPref(meta, charId);
    if (pref && pref !== 'auto' && cDef.outfits[pref]) {
      return pref;
    }

    const sceneType = (ctx && ctx.sceneType) || '';
    if (sceneType === 'opening' || sceneType === 'shop_unlock') {
      return 'default';
    }

    const season = (ctx && ctx.season) || getRealCalendarSeason(new Date());
    const timeOfDay = (ctx && ctx.timeOfDay) || resolveTimeOfDaySlot(new Date().getHours());
    const bondTier = (ctx && ctx.bondTier) || '';

    // Jin starts every run as a penniless alley vagrant in tattered rags ('default'),
    // then gradually dresses slightly better ('street' -> seasonal coat/vest) as Watch rewards pile up!
    if (charId === 'jin') {
      const stg = Number((ctx && ctx.stageNum) || 1);
      const isUra = Boolean(ctx && ctx.isUra);
      if (!isUra && stg <= 3) {
        return 'default';
      }
      if (!isUra && stg <= 6) {
        return cDef.outfits.street ? 'street' : 'default';
      }
      if (season === 'winter' && cDef.outfits.winter) return 'winter';
      if (season === 'summer' && cDef.outfits.summer) return 'summer';
      return cDef.outfits.street ? 'street' : 'default';
    }

    if (season === 'winter' && cDef.outfits.winter) {
      if (timeOfDay === 'late_night' && bondTier === 'intimate' && cDef.outfits.casual) {
        return 'casual';
      }
      return 'winter';
    }
    if (season === 'summer' && cDef.outfits.summer) {
      return 'summer';
    }

    if (
      cDef.outfits.casual &&
      (timeOfDay === 'late_night' || (bondTier === 'intimate' && timeOfDay === 'night'))
    ) {
      return 'casual';
    }

    return 'default';
  }

  function resolveStoryPortrait(line = {}, ctx = {}, meta = null) {
    const chars = Data.STORY_CHARACTERS || {};
    const charKey = line.portraitChar || (line.speaker === 'narrator' ? 'jin' : line.speaker) || 'jin';
    const cDef = chars[charKey] || chars.jin;
    const expr = line.expr || 'normal';
    const mergedCtx = line.outfit ? { ...(ctx || {}), outfit: line.outfit } : ctx || {};
    const outfitId = resolveCharacterOutfit(charKey, mergedCtx, meta);
    const outfitDef = (cDef && cDef.outfits && cDef.outfits[outfitId]) || null;

    let src = null;
    // Keep Jin's cursed hollow golden-gear eyes visible whenever 'possessed' is active!
    if (charKey === 'jin' && expr === 'possessed' && cDef && cDef.portraits && cDef.portraits.possessed) {
      src = cDef.portraits.possessed;
    } else if (outfitDef && outfitDef.portraits) {
      src = outfitDef.portraits[expr] || outfitDef.portraits.normal || null;
    }
    if (!src && cDef && cDef.portraits) {
      src = cDef.portraits[expr] || cDef.portraits.normal || null;
    }
    if (!src) {
      src = 'assets/pixel/portraits/jin_normal.png';
    }

    const speakerDef = line.speaker && line.speaker !== 'narrator' ? chars[line.speaker] : null;
    const speakerName = line.name || (speakerDef ? `${speakerDef.name}` : '語り');
    const accent = (speakerDef && speakerDef.color) || (cDef && cDef.color) || '#e8b959';
    return {
      charKey,
      expr,
      outfitId,
      outfitLabel: (outfitDef && outfitDef.label) || '通常',
      src,
      speakerName,
      accent,
    };
  }

  function isCardlessClear(run) {
    if (!run) return false;
    if (run.everUsedCard) return false;
    return Object.values(run.parts || {}).every((lv) => !lv || lv <= 0);
  }

  function discardRunCard(run, partId) {
    if (!run || !partId || !run.parts || !(run.parts[partId] > 0)) {
      return { ok: false, reason: 'not_equipped' };
    }
    if (isRunCardGuardProtected(run, partId)) {
      return { ok: false, reason: 'guard_protected' };
    }
    removeRunPart(run, partId);
    if (Array.isArray(run.instantPartIds)) {
      run.instantPartIds = run.instantPartIds.filter((id) => id !== partId);
    }
    return { ok: true, partId };
  }

  function analyzeRunTimingProfile(run) {
    const stats = (run && run.stats) || {};
    const lastSt =
      run && run.lastClearedStageStats && run.lastClearedStageStats.timedStops > 0
        ? run.lastClearedStageStats
        : stats.stageTimedStops > 0
        ? {
            justCount: stats.stageJustCount || 0,
            timedStops: stats.stageTimedStops || 0,
            signedDeltaSum: stats.stageSignedDeltaSum || 0,
            absErrorSum: stats.stageAbsErrorSum || 0,
          }
        : null;

    const totalTimed = Math.max(0, Number(stats.timedStops) || 0);
    const totalAttempts = Math.max(1, Number(stats.attempts) || totalTimed || 1);
    const totalJust = Math.max(0, Number(stats.justCount) || 0);
    const totalAvgAbs = round3((Number(stats.totalAbsError) || 0) / totalAttempts);

    const srcCount = lastSt ? lastSt.timedStops : totalTimed;
    const avgSigned = srcCount > 0
      ? round3((lastSt ? lastSt.signedDeltaSum : Number(stats.totalSignedDelta) || 0) / srcCount)
      : 0;
    const avgAbs = srcCount > 0
      ? round3((lastSt ? lastSt.absErrorSum : Number(stats.totalAbsError) || 0) / srcCount)
      : totalAvgAbs;
    const stageJust = lastSt ? lastSt.justCount : totalJust;

    let profile = 'late';
    if ((stageJust >= 1 && avgAbs <= 0.085) || (totalJust >= 2 && totalAvgAbs <= 0.055)) {
      profile = 'bita';
    } else if (avgSigned < 0) {
      profile = 'early';
    } else {
      profile = 'late';
    }
    return { profile, avgSigned, avgAbs, stageJust, totalJust };
  }

  function analyzeRunCardProfile(run) {
    const parts = (run && run.parts) || {};
    const activeEntries = Object.entries(parts).filter(([pid, lv]) => lv > 0 && Data.PART_MAP[pid]);
    if (activeEntries.length === 0) {
      return { kind: 'cardless', totalCards: 0, forgedCount: 0, dominantArchetype: null };
    }
    const forgedCount = activeEntries.filter(([pid]) => {
      const p = (run.forgedSpecs && run.forgedSpecs[pid]) || Data.PART_MAP[pid];
      return Boolean(p && p.isForged);
    }).length;

    const archWeights = {};
    for (const [pid, lv] of activeEntries) {
      const p = (run.forgedSpecs && run.forgedSpecs[pid]) || Data.PART_MAP[pid];
      if (!p || !p.archetype) continue;
      const w = getCardSlotCost(p) + lv * 0.5;
      archWeights[p.archetype] = (archWeights[p.archetype] || 0) + w;
    }
    let dominantArchetype = null;
    let bestW = -1;
    for (const [arch, w] of Object.entries(archWeights)) {
      if (w > bestW) {
        bestW = w;
        dominantArchetype = arch;
      }
    }
    return {
      kind: forgedCount > 0 ? 'forged' : dominantArchetype || 'early',
      totalCards: activeEntries.length,
      forgedCount,
      dominantArchetype,
    };
  }

  const MAX_RECENT_STORY_EVENTS = 650;

  function resolveTimeOfDaySlot(hour) {
    const h = ((Math.floor(Number(hour) || 0) % 24) + 24) % 24;
    if (h >= 5 && h <= 8) return 'early_morning';
    if (h >= 9 && h <= 15) return 'daytime';
    if (h >= 16 && h <= 18) return 'evening';
    if (h >= 19 && h <= 22) return 'night';
    return 'late_night';
  }

  function resolveSeasonSlot(month1Based) {
    const m = clamp(Math.floor(Number(month1Based) || 1), 1, 12);
    if (m >= 3 && m <= 5) return 'spring';
    if (m >= 6 && m <= 8) return 'summer';
    if (m >= 9 && m <= 11) return 'autumn';
    return 'winter';
  }

  function analyzeStoryContext(run, meta = null, opts = {}) {
    const rawNow = opts && opts.now !== undefined && opts.now !== null ? new Date(opts.now) : new Date();
    const validNow = Number.isNaN(rawNow.getTime()) ? new Date() : rawNow;
    const hour = opts && typeof opts.hour === 'number' ? opts.hour : validNow.getHours();
    const month = opts && typeof opts.month === 'number' ? opts.month : validNow.getMonth() + 1;
    const timeOfDay = (opts && opts.timeOfDay) || resolveTimeOfDaySlot(hour);
    const season = (opts && opts.season) || resolveSeasonSlot(month);

    const stage = clamp(Math.floor(Number((opts && opts.stageNum) || (run && run.round) || 1)), 1, 10);
    const stageBand = stage <= 3 ? 'early' : stage <= 6 ? 'mid' : 'late';
    const isUra = Boolean(run && run.mode === 'ura');
    const mode = isUra ? 'ura' : 'normal';

    const timing = analyzeRunTimingProfile(run);
    const deck = analyzeRunCardProfile(run);

    const parts = (run && run.parts) || {};
    const equippedIds = Object.keys(parts).filter((pid) => parts[pid] > 0 && ((run && run.forgedSpecs && run.forgedSpecs[pid]) || Data.PART_MAP[pid]));

    const playTags = new Set();
    if (timing.stageJust >= 2 || timing.totalJust >= 4) playTags.add('multi_just');
    if (run) {
      const initL = Math.max(1, Number(run.initialLives) || 3);
      const curL = Number(run.lives);
      if (Number.isFinite(curL) && curL <= 1) playTags.add('clutch_life');
      if (Number.isFinite(curL) && curL >= initL) playTags.add('flawless_stage');
      const q = Math.max(1, Number(run.stageQuota) || getStageQuota(stage));
      const sc = Number(run.stageScore) || 0;
      if (sc >= q * 1.8) playTags.add('overkill_score');
      else if (sc >= q && sc <= q * 1.14) playTags.add('razor_quota');
      if ((Number(run.maxStreak) || Number(run.streak) || 0) >= 5) playTags.add('high_streak');
      if (stage === 5 || isUra) playTags.add('gimmick_stage');
      if (isUra && run.uraGimmick) {
        if (run.uraGimmick.id === 'crazy_time') playTags.add('ura_crazy');
        if (run.uraGimmick.id === 'one_wing') playTags.add('ura_onewing');
        if (run.uraGimmick.id === 'naked') playTags.add('ura_naked');
        if (run.uraGimmick.id === 'big_point') playTags.add('ura_bigpoint');
        if (run.uraGimmick.id === 'downer_param') playTags.add('ura_downer');
      }
      if (isUra && (run.forcedShatekiTotalBalls || 0) > 0) playTags.add('forced_shateki');
      if (Object.values(run.demerits || {}).some((lv) => lv > 0)) playTags.add('cursed');
      if (Array.isArray(run.gems) && run.gems.some((g) => g && g.used)) playTags.add('used_gem');
      if (
        run.complications &&
        (run.complications.minute_repeater || run.complications.perpetual_calendar || run.complications.tourbillon)
      ) {
        playTags.add('complications_active');
      }
    }

    const deckTags = new Set();
    const archSet = new Set();
    let hasUr = false;
    for (const pid of equippedIds) {
      const p = (run && run.forgedSpecs && run.forgedSpecs[pid]) || Data.PART_MAP[pid];
      if (!p) continue;
      if (p.archetype) archSet.add(p.archetype);
      if (p.rarity === 'UR') hasUr = true;
    }
    if (hasUr) deckTags.add('hasUr');
    if (run && (run.goldCount || 0) > 0) deckTags.add('hasGold');
    if (run && (run.guardedCount || 0) > 0) deckTags.add('hasGuard');
    if (run && run.charmBonus && Array.isArray(run.charmBonus.charms) && run.charmBonus.charms.length > 0) {
      deckTags.add('hasCharm');
    }
    if (archSet.size >= 3) deckTags.add('multiColor');
    if (run) {
      const syn = getActiveArchetypes(run);
      if (syn && Array.isArray(syn.active) && syn.active.length > 0) deckTags.add('hasResonance');
      if (equippedIds.length > 0 && getRunUsedSlots(run) >= getRunSlotCapacity(run)) deckTags.add('fullSlots');
    }

    const progressTags = new Set();
    const totalRuns = (meta && Number(meta.totalRuns)) || 0;
    if (totalRuns <= 2) progressTags.add('rookie');
    else if (totalRuns <= 7) progressTags.add('experienced');
    else progressTags.add('veteran');
    if (meta) {
      if (isUraUnlocked(meta)) progressTags.add('ura_unlocked');
      if (areGrandComplicationsUnlocked(meta)) progressTags.add('complications_unlocked');
      if (isBombShatekiUnlocked(meta)) progressTags.add('bomb_unlocked');
      if (isCardCloneUnlocked(meta)) progressTags.add('clone_unlocked');
      if (isForgerUnlocked(meta)) progressTags.add('forger_unlocked');
      if ((meta.points || 0) >= 800) progressTags.add('wealthy');
      else if ((meta.points || 0) < 50) progressTags.add('broke');
      if (meta.story && meta.story.seenEndings && Object.keys(meta.story.seenEndings).some((k) => meta.story.seenEndings[k])) {
        progressTags.add('seen_ending');
      }
    }

    return {
      now: validNow,
      hour,
      month,
      timeOfDay,
      season,
      stage,
      stageBand,
      mode,
      isUra,
      timing,
      deck,
      equippedIds,
      playTags,
      deckTags,
      progressTags,
    };
  }

  function matchesStoryEventBlock(block, ctx, extra = {}) {
    if (!block || !Array.isArray(block.lines) || block.lines.length === 0) return false;
    if (block.modes && !block.modes.includes(ctx.mode)) return false;
    if (block.stages && !block.stages.includes(ctx.stage)) return false;
    if (block.stageBands && !block.stageBands.includes(ctx.stageBand)) return false;
    if (block.times && !block.times.includes(ctx.timeOfDay)) return false;
    if (block.seasons && !block.seasons.includes(ctx.season)) return false;
    if (block.timings && !block.timings.includes(ctx.timing.profile)) return false;
    if (block.decks && !block.decks.includes(ctx.deck.kind)) return false;
    if (block.relations && !block.relations.includes(extra.relationKey)) return false;
    if (block.bondTiers && !block.bondTiers.includes(extra.bondTier)) return false;
    if (typeof block.minAffection === 'number' && (extra.affection || 0) < block.minAffection) return false;
    if (block.partIds && !block.partIds.some((pid) => ctx.equippedIds.includes(pid))) return false;
    if (block.playTags && !block.playTags.some((t) => ctx.playTags.has(t))) return false;
    if (block.deckTags && !block.deckTags.some((t) => ctx.deckTags.has(t))) return false;
    if (block.progressTags && !block.progressTags.some((t) => ctx.progressTags.has(t))) return false;
    return true;
  }

  function scoreStoryBlockSpecificity(block) {
    let s = Number(block.priority) || 0;
    if (block.partIds) s += 4;
    if (block.playTags) s += 2.5;
    if (block.times) s += 2;
    if (block.seasons) s += 2;
    if (block.progressTags) s += 1.5;
    if (block.deckTags) s += 1.5;
    if (block.stages) s += 1.5;
    if (block.relations) s += 2;
    if (block.modes) s += 1;
    if (block.stageBands) s += 0.8;
    if (block.timings) s += 1;
    if (block.decks) s += 1;
    if (block.bondTiers) s += 0.8;
    return s;
  }

  function recordStoryEventSeen(id, run, meta) {
    if (!id) return;
    if (run) {
      if (!Array.isArray(run.seenEventIds)) run.seenEventIds = [];
      const existingRunIdx = run.seenEventIds.indexOf(id);
      if (existingRunIdx >= 0) run.seenEventIds.splice(existingRunIdx, 1);
      run.seenEventIds.push(id);
    }
    if (meta) {
      if (!meta.story) meta.story = createDefaultStoryState();
      if (!Array.isArray(meta.story.recentEventIds)) meta.story.recentEventIds = [];
      const existingMetaIdx = meta.story.recentEventIds.indexOf(id);
      if (existingMetaIdx >= 0) meta.story.recentEventIds.splice(existingMetaIdx, 1);
      meta.story.recentEventIds.push(id);
      if (meta.story.recentEventIds.length > MAX_RECENT_STORY_EVENTS) {
        meta.story.recentEventIds.splice(0, meta.story.recentEventIds.length - MAX_RECENT_STORY_EVENTS);
      }
    }
  }

  function pickStoryEventBlock(pool, ctx, run, meta, extra = {}, rng = Math.random) {
    if (!Array.isArray(pool) || pool.length === 0) return null;
    const eligible = pool.filter((b) => matchesStoryEventBlock(b, ctx, extra));
    if (eligible.length === 0) return null;

    const runList = (run && Array.isArray(run.seenEventIds)) ? run.seenEventIds : [];
    const runSeen = new Set(runList);
    const recentList =
      meta && meta.story && Array.isArray(meta.story.recentEventIds) ? meta.story.recentEventIds : [];
    const recentIdx = new Map();
    for (let i = 0; i < recentList.length; i++) {
      recentIdx.set(recentList[i], i);
    }

    const unseenEverywhere = eligible.filter((b) => !runSeen.has(b.id) && !recentIdx.has(b.id));
    let chosen = null;

    if (unseenEverywhere.length > 0) {
      const canonical = !extra.skipCanonicalFirst
        ? unseenEverywhere.find((b) => b.canonicalFirst)
        : null;
      if (canonical) {
        chosen = canonical;
      } else {
        let bestScore = -Infinity;
        for (const b of unseenEverywhere) {
          const sc = scoreStoryBlockSpecificity(b);
          if (sc > bestScore) bestScore = sc;
        }
        const topBand = unseenEverywhere.filter((b) => scoreStoryBlockSpecificity(b) >= bestScore - 1.2);
        chosen = topBand[Math.floor(rng() * topBand.length)] || unseenEverywhere[0];
      }
    } else {
      const unseenInRun = eligible.filter((b) => !runSeen.has(b.id));
      if (unseenInRun.length > 0) {
        unseenInRun.sort((a, b) => {
          const ia = recentIdx.has(a.id) ? recentIdx.get(a.id) : -1;
          const ib = recentIdx.has(b.id) ? recentIdx.get(b.id) : -1;
          return ia - ib;
        });
        chosen = unseenInRun[0];
      } else {
        const runIdx = new Map(runList.map((id, i) => [id, i]));
        const copy = [...eligible].sort((a, b) => (runIdx.get(a.id) ?? -1) - (runIdx.get(b.id) ?? -1));
        chosen = copy[0];
      }
    }

    if (chosen && chosen.id) {
      recordStoryEventSeen(chosen.id, run, meta);
    }
    return chosen;
  }

  // One remark per talk, about how Jin stops or what he carries. The watch alternates by
  // stage and a shop takes the other subject. Being down to the last life always comes first.
  function pickTalkRemark(playingPool, deckPool, topicFirst, ctx, run, meta, extra, rng) {
    const urgent = ctx.playTags.has('clutch_life');
    const order = !urgent && topicFirst === 'deck' ? ['deck', 'playing'] : ['playing', 'deck'];
    for (const topic of order) {
      const block = pickStoryEventBlock(topic === 'deck' ? deckPool : playingPool, ctx, run, meta, extra, rng);
      if (block) {
        if (run) run.lastTalkTopic = topic;
        return { topic, block };
      }
    }
    return null;
  }

  function buildStageIntermissionScene(run, meta = null, stageNum = null, opts = {}) {
    const st = clamp(Math.floor(Number(stageNum || (run && run.round) || 1)), 1, 9);
    const rng = (opts && typeof opts.rng === 'function') ? opts.rng : Math.random;
    const ctx = analyzeStoryContext(run, meta, { ...opts, stageNum: st });
    const isUra = ctx.isUra;
    const scenes = Data.STORY_SCENES || {};
    const baseScene = isUra
      ? scenes.uraStages && scenes.uraStages[st]
      : scenes.normalStages && scenes.normalStages[st];

    const catalog = Data.STORY_EVENT_CATALOG || null;
    const runSeen = new Set((run && Array.isArray(run.seenEventIds)) ? run.seenEventIds : []);
    const recentSeen = new Set(
      (meta && meta.story && Array.isArray(meta.story.recentEventIds)) ? meta.story.recentEventIds : []
    );

    const seenMap = isUra
      ? meta && meta.story && meta.story.seenUraStages
      : meta && meta.story && meta.story.seenNormalStages;
    const firstTimeStage =
      opts && opts.firstTimeStage !== undefined
        ? Boolean(opts.firstTimeStage)
        : !(seenMap && seenMap[String(st)]);

    let kicker = '';
    let title = '';
    let epLines = [];
    let episodeId = null;

    const baseId = baseScene && (baseScene.id || `${isUra ? 'ura' : 'normal'}_s${st}`);
    const canUseCanonicalBase =
      Boolean(baseScene) &&
      firstTimeStage &&
      !runSeen.has(baseId) &&
      !recentSeen.has(baseId);

    if (canUseCanonicalBase) {
      episodeId = baseId;
      recordStoryEventSeen(baseId, run, meta);
      kicker = baseScene.kicker;
      title = baseScene.title;
      epLines = [...(baseScene.lines || [])];
    } else if (catalog && Array.isArray(catalog.watchStageEpisodes) && catalog.watchStageEpisodes.length > 0) {
      const pickedEp = pickStoryEventBlock(catalog.watchStageEpisodes, ctx, run, meta, {}, rng);
      if (pickedEp) {
        episodeId = pickedEp.id;
        kicker =
          pickedEp.kicker ||
          (isUra ? `裏STAGE ${st} CLEAR — 影刻の幕間` : `STAGE ${st} CLEAR — 幕間の囁き`);
        title = pickedEp.title || (baseScene ? baseScene.title : '懐中時計の囁き');
        epLines = [...pickedEp.lines];
      }
    }

    if (epLines.length === 0) {
      if (!baseScene) return null;
      episodeId = baseId;
      recordStoryEventSeen(baseId, run, meta);
      kicker = baseScene.kicker;
      title = baseScene.title;
      epLines = [...(baseScene.lines || [])];
    }

    // Plot scenes and scenes where Jin is losing himself stand alone; elsewhere the watch
    // reacts to the stop first, then the episode closes the scene.
    const standsAlone = episodeId === baseId || epLines.some((l) => l && l.expr === 'possessed');
    const remark =
      !standsAlone && catalog
        ? pickTalkRemark(catalog.watchPlayingBlocks, catalog.watchDeckBlocks, st % 2 ? 'playing' : 'deck', ctx, run, meta, {}, rng)
        : null;
    const playingBlockId = remark && remark.topic === 'playing' ? remark.block.id : null;
    const deckBlockId = remark && remark.topic === 'deck' ? remark.block.id : null;

    const lines = [...(remark ? remark.block.lines : []), ...epLines];
    return {
      episodeId,
      playingBlockId,
      deckBlockId,
      kicker,
      title,
      lines,
      timingProfile: ctx.timing.profile,
      deckProfile: ctx.deck.kind,
      timeOfDay: ctx.timeOfDay,
      season: ctx.season,
    };
  }

  function areStoryEventsEnabled(meta) {
    return !meta || !meta.story || meta.story.eventsEnabled !== false;
  }

  function setStoryEventsEnabled(meta, enabled) {
    if (!meta) return Boolean(enabled);
    meta.story = normalizeStoryState(meta.story);
    meta.story.eventsEnabled = Boolean(enabled);
    return meta.story.eventsEnabled;
  }

  function applyHangoutVisit(run, meta, charId, rng = Math.random, opts = {}) {
    if ((meta && !areStoryEventsEnabled(meta)) || (run && run.eventsEnabled === false)) {
      if (run) run.hangoutBuff = null;
      return {
        ok: false,
        reason: 'events_disabled',
        message: 'イベントOFF中は利用できません',
      };
    }
    const chars = Data.STORY_CHARACTERS || {};
    const charDef = chars[charId];
    if (!charDef || !['natsume', 'rokka', 'shion'].includes(charId)) {
      return { ok: false, reason: 'invalid_char', message: '無効なキャラクターです' };
    }
    if (!isStoryCharacterUnlocked(meta, charId)) {
      return {
        ok: false,
        reason: 'char_locked',
        message: 'このキャラクターの店は未解放のため、まだ会いに行けません',
      };
    }

    const affectionGain = gainHeroineAffection(run, meta, charId, 1);

    const prevChar = run ? run.lastVisitedChar : null;
    let nextStage = 2;
    if (run) {
      if (!run.visitedChars) run.visitedChars = { natsume: 0, rokka: 0, shion: 0 };
      run.visitedChars[charId] = (run.visitedChars[charId] || 0) + 1;
      run.lastVisitedChar = charId;
      nextStage = (run.round || 1) + 1;
    }

    const pool = (Data.HANGOUT_BUFF_POOL && Data.HANGOUT_BUFF_POOL[charId]) || [];
    const pickedBuff = pool.length > 0 ? pool[Math.floor(rng() * pool.length)] : null;
    let activeBuff = null;
    if (pickedBuff && run) {
      activeBuff = {
        ...pickedBuff,
        activeForStage: nextStage,
      };
      run.hangoutBuff = activeBuff;
      if (pickedBuff.tempRewind > 0) {
        run.rewindCharges = (run.rewindCharges || 0) + pickedBuff.tempRewind;
      }
    }

    const affection = (meta && meta.story && meta.story.affection && meta.story.affection[charId]) || 1;
    const bondTier = affection <= 1 ? 'first' : affection <= 3 ? 'close' : 'intimate';
    const timing = analyzeRunTimingProfile(run);
    const deck = analyzeRunCardProfile(run);

    const unlockedIds = ['natsume', 'rokka', 'shion'].filter((id) => isStoryCharacterUnlocked(meta, id));
    const closeVisitedCount = unlockedIds.filter((id) => {
      const aff = (meta && meta.story && meta.story.affection && meta.story.affection[id]) || 0;
      const vis = (run && run.visitedChars && run.visitedChars[id]) || 0;
      return aff >= 2 && vis >= 1;
    }).length;

    let relationKey = bondTier;
    if (prevChar && prevChar !== charId && isStoryCharacterUnlocked(meta, prevChar)) {
      relationKey = `after_${prevChar}`;
    } else if (closeVisitedCount >= 2) {
      relationKey = 'triangle';
    }

    const ctx = analyzeStoryContext(run, meta, opts);
    const catalog = Data.STORY_EVENT_CATALOG || null;
    const hCat = catalog && catalog.heroines && catalog.heroines[charId];
    const hVar =
      Data.INTERMISSION_VARIANTS &&
      Data.INTERMISSION_VARIANTS.hangouts &&
      Data.INTERMISSION_VARIANTS.hangouts[charId];
    const pickExtra = { relationKey, bondTier, affection };

    let lines = [];
    let episodeId = null;
    let openerId = null;
    let playingId = null;
    let deckId = null;
    let closingId = null;

    // Plot scenes carry the story the endings rely on, so each one plays once, in order.
    const plotScenes =
      (Data.STORY_SCENES && Data.STORY_SCENES.hangouts && Data.STORY_SCENES.hangouts[charId]) || [];
    let plotScene = null;
    if (meta && meta.story) {
      if (!meta.story.hangoutPlot) meta.story.hangoutPlot = { natsume: 0, rokka: 0, shion: 0 };
      const next = plotScenes[meta.story.hangoutPlot[charId] || 0];
      const curStage = (run && run.round) || 1;
      if (next && curStage >= (next.minStage || 1)) {
        plotScene = next;
        episodeId = `hplot_${charId}_${meta.story.hangoutPlot[charId] || 0}`;
        meta.story.hangoutPlot[charId] = (meta.story.hangoutPlot[charId] || 0) + 1;
      }
    }

    if (plotScene) {
      lines = [...(plotScene.lines || [])];
    } else if (hCat) {
      // An arrival episode is itself the greeting, so it replaces a plain opener.
      const plainGreeting = relationKey === bondTier && !ctx.isUra;
      const episodes = plainGreeting ? hCat.episodes : hCat.episodes.filter((b) => !b.arrival);
      const epBlk = pickStoryEventBlock(episodes, ctx, run, meta, pickExtra, rng);
      const openerBlk =
        epBlk && epBlk.arrival ? null : pickStoryEventBlock(hCat.openers, ctx, run, meta, pickExtra, rng);
      const topicFirst = run && run.lastTalkTopic === 'playing' ? 'deck' : 'playing';
      const remark = pickTalkRemark(hCat.playing, hCat.decks, topicFirst, ctx, run, meta, pickExtra, rng);
      const isFarewell = Boolean(epBlk && epBlk.farewell);
      const closeBlk = isFarewell ? null : pickStoryEventBlock(hCat.closings, ctx, run, meta, pickExtra, rng);

      openerId = openerBlk && openerBlk.id;
      episodeId = epBlk && epBlk.id;
      if (remark && remark.topic === 'playing') playingId = remark.block.id;
      if (remark && remark.topic === 'deck') deckId = remark.block.id;
      closingId = closeBlk && closeBlk.id;

      const linesOf = (block) => (block && block.lines) || [];
      const remarkLines = linesOf(remark && remark.block);
      lines = isFarewell
        ? [...linesOf(openerBlk), ...remarkLines, ...linesOf(epBlk)]
        : [...linesOf(openerBlk), ...linesOf(epBlk), ...remarkLines, ...linesOf(closeBlk)];
    } else if (hVar) {
      const openerLines =
        (hVar.openers && (hVar.openers[relationKey] || hVar.openers[bondTier] || hVar.openers.first)) || [];
      const timingLines = (hVar.byTiming && hVar.byTiming[timing.profile]) || [];
      const deckLines = (hVar.byDeck && hVar.byDeck[deck.kind]) || [];
      const closingLines = (hVar.closings && (hVar.closings[bondTier] || hVar.closings.first)) || [];
      lines = [...openerLines, ...timingLines, ...deckLines, ...closingLines];
    } else {
      const scripts =
        (Data.STORY_SCENES && Data.STORY_SCENES.hangouts && Data.STORY_SCENES.hangouts[charId]) || [];
      const curStage = (run && run.round) || 1;
      let chosenScript = scripts[0] || { lines: [] };
      for (const sc of scripts) {
        if (curStage >= (sc.minStage || 1)) chosenScript = sc;
      }
      lines = [...(chosenScript.lines || [])];
    }

    const newlyUnlocked = meta ? evaluateUnlocks(run, meta) : [];
    if (run && newlyUnlocked.length > 0) {
      if (!Array.isArray(run.runUnlockedMilestones)) run.runUnlockedMilestones = [];
      for (const ms of newlyUnlocked) {
        if (!run.runUnlockedMilestones.some((x) => x.id === ms.id)) {
          run.runUnlockedMilestones.push(ms);
        }
      }
    }

    return {
      ok: true,
      character: charDef,
      affection,
      affectionGain,
      bondTier,
      relationKey,
      timingProfile: timing.profile,
      deckProfile: deck.kind,
      timeOfDay: ctx.timeOfDay,
      season: ctx.season,
      episodeId,
      openerId,
      playingId,
      deckId,
      closingId,
      buff: activeBuff,
      lines,
      newlyUnlocked,
    };
  }

  function claimStageStoryReward(run, meta, stageNum = null) {
    const st = clamp(Math.floor(Number(stageNum || (run && run.round) || 1)), 1, 9);
    const table = Data.STORY_STAGE_REWARDS || {};
    const reward = table[st];
    if (!reward || !meta) return { ok: false, alreadyClaimed: false, reward: null };
    if (run) {
      if (!run.claimedStoryStages) run.claimedStoryStages = {};
      if (run.claimedStoryStages[st]) {
        return { ok: true, alreadyClaimed: true, reward };
      }
      run.claimedStoryStages[st] = true;
    }
    if (reward.pt > 0) {
      awardMetaPoints(meta, reward.pt);
      if (run) run.runPointsEarned = (run.runPointsEarned || 0) + reward.pt;
    }
    if (reward.balls > 0) {
      meta.balls = (meta.balls || 0) + reward.balls;
    }
    if (reward.tickets > 0) {
      meta.freeTickets = (meta.freeTickets || 0) + reward.tickets;
    }
    if (!meta.story) meta.story = createDefaultStoryState();
    meta.story.seenNormalStages[String(st)] = true;
    return {
      ok: true,
      alreadyClaimed: false,
      stage: st,
      reward,
    };
  }

  // Maps left after this one before the run ends, minus the parts still to come. Below 0: the ending is out of reach.
  function getStorySlack(ev, run) {
    const lastMap = ((run && (run.demoMaxStages || run.maxStages)) || 10) - 1;
    return lastMap - ((run && run.round) || 1) - (ev.episodes - ev.episode);
  }

  // Who/when a random event may appear for. Hint events use `lockedFeature` so they vanish once the secret is found.
  function isRandomEventEligible(ev, run, meta = null) {
    // No story starts, or asks for a price, when its ending can no longer be reached.
    if (ev && ev.episodes && getStorySlack(ev, run) < 0) return false;
    const req = (ev && ev.requires) || null;
    if (!req) return true;
    const round = (run && run.round) || 1;
    if (req.minStage && round < req.minStage) return false;
    if (req.maxStage && round > req.maxStage) return false;
    if (req.lockedFeature && (!meta || hasUnlockedFeature(meta, req.lockedFeature))) return false;
    if (req.character && !isStoryCharacterUnlocked(meta, req.character)) return false;
    return true;
  }

  // Event spots on one map, at different places so there is a real choice.
  const MAP_EVENT_SPOTS = 2;

  function pickWeighted(list, rng) {
    const weightOf = (x) => (typeof x.weight === 'number' ? Math.max(0, x.weight) : 1);
    const total = list.reduce((sum, x) => sum + weightOf(x), 0);
    let roll = rng() * total;
    for (const x of list) {
      roll -= weightOf(x);
      if (roll < 0) return x;
    }
    return list[list.length - 1];
  }

  // The town map shown between stages: heroine shops, plus event spots on about 70% of maps.
  // Jin has time for one stop, so nothing happens that the player did not walk to.
  // Reopening the map of the same stage returns the same spots.
  function getIntermissionMap(run, meta = null, rng = Math.random, opts = {}) {
    if ((meta && !areStoryEventsEnabled(meta)) || !run || run.eventsEnabled === false) return null;
    const round = run.round || 1;
    if (!run.intermissionMap || run.intermissionMap.round !== round || opts.force) {
      run.intermissionMap = { round, eventIds: rollMapEventIds(run, meta, rng, opts) };
    }
    const chains = run.pendingEventChains || [];
    const spots = run.intermissionMap.eventIds.map((id) => {
      const event = Data.RANDOM_RUN_EVENT_MAP[id];
      const chain = chains.find((c) => c.eventId === id) || null;
      return {
        event,
        place: Data.TOWN_PLACES[event.place],
        isChain: Boolean(chain),
        forced: Boolean(chain && event.pursues && chain.dodged),
        // Passing it by now would put the ending out of reach.
        lastChance: Boolean(chain && getStorySlack(event, run) === 0),
      };
    });
    const shops = getAvailableHangoutCharacters(meta).map((character) => ({
      character,
      place: Object.values(Data.TOWN_PLACES).find((p) => p.char === character.id),
      // She cannot mind the shop while she is out in town.
      away: spots.some((s) => s.event.npcChar === character.id),
    }));
    return { spots, shops, forced: spots.some((s) => s.forced) };
  }

  function rollMapEventIds(run, meta, rng, opts) {
    const round = run.round || 1;
    // Always an event by the second map, and always with 🟣SSR 語り部の手帳.
    const mustTrigger =
      Boolean(opts.force) || (round >= 2 && !run.mapEventsOffered) || hasPart(run, 'eco_storyteller_note');
    const isHit = mustTrigger || rng() < 0.7;

    // A story that was started keeps going: its next part is on every map until Jin goes there,
    // even when the roll misses. One that has caught up with Jin goes first.
    const picked = [];
    const canAdd = (ev) => picked.length < MAP_EVENT_SPOTS && !picked.some((p) => p.place === ev.place);
    const due = (run.pendingEventChains || [])
      .filter((c) => c.dueStage <= round)
      .map((c) => ({ event: Data.RANDOM_RUN_EVENT_MAP[c.eventId], dodged: c.dodged }))
      .filter((c) => isRandomEventEligible(c.event, run, meta));
    for (const c of [...due.filter((x) => x.dodged && x.event.pursues), ...due]) {
      if (canAdd(c.event)) picked.push(c.event);
    }

    // The two spots are of different kinds, so the choice between them matters.
    const seen = new Set(run.seenRandomEventIds || []);
    const base = Data.RANDOM_RUN_EVENTS.filter((ev) => !ev.chainOnly && isRandomEventEligible(ev, run, meta));
    while (isHit && picked.length < MAP_EVENT_SPOTS) {
      const open = base.filter((ev) => canAdd(ev) && !picked.some((p) => p.kind === ev.kind));
      const fresh = open.filter((ev) => !seen.has(ev.id));
      const candidates = fresh.length > 0 ? fresh : open;
      if (candidates.length === 0) break;
      picked.push(pickWeighted(candidates, rng));
    }
    if (picked.length > 0) run.mapEventsOffered = true;
    return picked.map((ev) => ev.id);
  }

  // Leaves the map for one stop: { eventId }, { charId } or {} to walk straight on.
  // Returns the event to play when the stop is one.
  function leaveIntermissionMap(run, meta, stop = {}) {
    const map = getIntermissionMap(run, meta);
    if (!map) return { ok: false, reason: 'events_disabled' };
    const spot = stop.eventId ? map.spots.find((s) => s.event.id === stop.eventId) : null;
    if (stop.eventId && !spot) return { ok: false, reason: 'not_on_map' };
    if (map.forced && !(spot && spot.forced)) return { ok: false, reason: 'cornered' };
    if (stop.charId && !map.shops.some((s) => s.character.id === stop.charId && !s.away)) {
      return { ok: false, reason: 'shop_closed' };
    }
    if (spot) {
      if (!run.seenRandomEventIds.includes(spot.event.id)) run.seenRandomEventIds.push(spot.event.id);
      run.pendingEventChains = run.pendingEventChains.filter((c) => c.eventId !== spot.event.id);
    }
    for (const c of run.pendingEventChains) {
      if (map.spots.some((s) => s.event.id === c.eventId)) c.dodged = true;
    }
    return { ok: true, event: spot ? spot.event : null };
  }

  // Swaps one card drafted in this run for a random card of the same slot cost and level.
  // Cards brought from the title and cards that already paid out a rewind heart are left alone.
  function transformRandomRunCard(run, meta, rng) {
    const kept = new Set((run.carriedIn || []).map((e) => e && e.partId));
    const blocked = new Set(['ast_rewind', 'eco_golden_all']);
    const own = Object.keys(run.parts || {}).filter(
      (pid) => run.parts[pid] > 0 && Data.PART_MAP[pid] && !Data.PART_MAP[pid].isForged && !kept.has(pid) && !blocked.has(pid)
    );
    if (own.length === 0) return null;
    const fromId = own[Math.floor(rng() * own.length)];
    const from = Data.PART_MAP[fromId];
    const unlocked = meta && Array.isArray(meta.unlockedParts) ? meta.unlockedParts : getDefaultUnlockedPartIds();
    const pool = Data.PARTS.filter(
      (p) =>
        p.id !== fromId &&
        !blocked.has(p.id) &&
        !(run.parts[p.id] > 0) &&
        getCardSlotCost(p) === getCardSlotCost(from) &&
        unlocked.includes(p.id)
    );
    if (pool.length === 0) return null;
    const to = pool[Math.floor(rng() * pool.length)];
    const lv = Math.min(run.parts[fromId], to.maxLv || 1);
    removeRunPart(run, fromId);
    run.parts[to.id] = lv;
    if (Array.isArray(run.instantPartIds)) {
      run.instantPartIds = run.instantPartIds.map((id) => (id === fromId ? to.id : id));
    }
    return { from, to, lv };
  }

  // What the player should know before choosing: a price that cannot be paid, or a cure with nothing to cure.
  function getEventChoiceWarnings(run, meta, choice) {
    const effects = [choice, ...(choice.outcomes || [])];
    const lives = run.lives || 1;
    const fullLives = lives >= getMaxLivesForRun(run);
    const points = (meta && meta.points) || 0;
    const price = Math.max(
      0,
      ...effects.map((e) => Number((e.ptCostOrQuota || e.ptCostOrScoreMult || e.ptCostOrCurse || {}).pt) || 0)
    );
    const curses = Object.values(run.demerits || {}).filter((lv) => lv > 0).length;
    const warnings = [];
    if (points < price) warnings.push(`${price - points}PT足りない`);
    if (lives <= 1 && effects.some((e) => e.sacrificeLifeOrQuota || e.sacrificeLifeOrBlackout)) {
      warnings.push('残機1なので、♥の代わりの代償を払う');
    }
    if (fullLives && effects.some((e) => e.livesDelta > 0)) warnings.push('残機は上限なので、♥は増えない');
    if (fullLives && curses === 0 && choice.removeCurseOrLife) warnings.push('今は解除も回復も必要ない');
    if (curses === 0 && choice.removeAllCurses) warnings.push('今はデメリットカードを持っていない');
    return warnings;
  }

  function applyRandomEventChoice(run, meta, eventId, choiceId, rng = Math.random) {
    if ((meta && !areStoryEventsEnabled(meta)) || !run || run.eventsEnabled === false) {
      if (run) run.randomEventBuff = null;
      return { ok: false, reason: 'events_disabled', message: 'イベントOFF中は利用できません' };
    }
    const ev = Data.RANDOM_RUN_EVENT_MAP && Data.RANDOM_RUN_EVENT_MAP[eventId];
    if (!ev) return { ok: false, reason: 'invalid_event', message: 'イベントが見つかりません' };
    const choice = (ev.choices || []).find((c) => c.id === choiceId) || ev.choices[0];
    if (!choice) return { ok: false, reason: 'invalid_choice', message: '選択肢が見つかりません' };

    const round = run.round || 1;
    const nextStage = round + 1;
    const signed = (n) => `${n > 0 ? '+' : ''}${n}`;

    // One of several weighted results (good or bad), or the choice itself when the result is fixed.
    let eff = choice;
    let customToast = null;
    if (choice.coinFlip) {
      const won = rng() < 0.5;
      eff = { ...(won ? choice.coinFlip.win : choice.coinFlip.lose), tone: won ? 'good' : 'bad' };
      customToast = eff.toast || null;
    } else if (Array.isArray(choice.outcomes) && choice.outcomes.length > 0) {
      eff = pickWeighted(choice.outcomes, rng);
    }

    run.eventsResolved = (run.eventsResolved || 0) + 1;
    run.lastEventStage = nextStage;
    if (meta) {
      if (!meta.funStats) meta.funStats = createDefaultFunStats();
      meta.funStats.eventsResolved = (meta.funStats.eventsResolved || 0) + 1;
    }
    const chainId = eff.chain || choice.chain || null;
    const continues = Boolean(chainId && Data.RANDOM_RUN_EVENT_MAP[chainId]);
    const chainDelay = eff.chainDelay || choice.chainDelay || 1;
    if (continues) {
      if (!Array.isArray(run.pendingEventChains)) run.pendingEventChains = [];
      run.pendingEventChains.push({
        eventId: chainId,
        fromEventId: ev.id,
        dueStage: round + chainDelay,
      });
    } else if (ev.episode && ev.episode === ev.episodes && meta) {
      meta.funStats.eventChainsFinished = (meta.funStats.eventChainsFinished || 0) + 1;
    }

    const resultText = eff.resultText || choice.resultText || null;
    const resultInfo = {
      eventId: ev.id,
      choiceId: choice.id,
      resultText,
      tone: eff.tone || choice.tone || 'neutral',
      jinExpr: eff.jinExpr || choice.jinExpr || null,
      continues,
      continuesIn: continues ? chainDelay : 0,
    };
    const collectUnlocks = () => {
      const list = meta ? evaluateUnlocks(run, meta) : [];
      if (list.length > 0) {
        if (!Array.isArray(run.runUnlockedMilestones)) run.runUnlockedMilestones = [];
        for (const ms of list) {
          if (!run.runUnlockedMilestones.some((x) => x.id === ms.id)) run.runUnlockedMilestones.push(ms);
        }
      }
      return list;
    };

    if (choice.noEffect) {
      return {
        ok: true,
        ...resultInfo,
        noEffect: true,
        notes: [],
        summaryText: `${ev.icon} 何もせず先へ進んだ`,
        newlyUnlocked: collectUnlocks(),
      };
    }

    const stageBuff = { ...(eff.stageBuff || {}) };
    const meritLabel = eff.meritText || choice.meritText || '';
    const demeritLabel = eff.demeritText || (eff === choice ? choice.demeritText : '') || (choice.outcomes ? 'なし' : choice.demeritText) || '';
    const notes = [];

    // Lives & Rewind adjustments
    const maxLives = getMaxLivesForRun(run);
    if (eff.livesDelta) {
      const prevL = run.lives || 1;
      run.lives = clamp(prevL + eff.livesDelta, 1, Math.max(prevL, maxLives));
      if (run.lives !== prevL) notes.push(`赤♥${signed(run.lives - prevL)}`);
    }
    if (eff.sacrificeLifeOrQuota) {
      if ((run.lives || 1) > 1) {
        run.lives -= 1;
        notes.push('赤♥-1');
      } else {
        stageBuff.quotaMult = (stageBuff.quotaMult || 1.0) * Number(eff.sacrificeLifeOrQuota);
        notes.push(`次ステージのノルマ+${Math.round((Number(eff.sacrificeLifeOrQuota) - 1) * 100)}%`);
      }
    }
    if (eff.sacrificeLifeOrBlackout) {
      if ((run.lives || 1) > 1) {
        run.lives -= 1;
        notes.push('赤♥-1');
      } else {
        stageBuff.forcedBlackoutSec = Math.max(stageBuff.forcedBlackoutSec || 0, Number(eff.sacrificeLifeOrBlackout));
        notes.push(`次ステージ残り${eff.sacrificeLifeOrBlackout}秒から暗転`);
      }
    }
    if (eff.rewindDelta) {
      const prevR = run.rewindCharges || 0;
      run.rewindCharges = Math.max(0, prevR + eff.rewindDelta);
      if (run.rewindCharges !== prevR) notes.push(`水色♥${signed(run.rewindCharges - prevR)}`);
    }

    // Meta currencies & items
    const gainPt = (pt) => {
      if (!meta || pt <= 0) return;
      awardMetaPoints(meta, pt);
      run.runPointsEarned = (run.runPointsEarned || 0) + pt;
      notes.push(`+${pt}PT`);
    };
    const payPt = (cost) => {
      if (!meta || (meta.points || 0) < cost) {
        if (choice.unpaidText) Object.assign(resultInfo, { resultText: choice.unpaidText, tone: 'neutral', jinExpr: 'tired' });
        return false;
      }
      meta.points -= cost;
      notes.push(`-${cost}PT`);
      return true;
    };
    const addCurse = (curseId) => {
      const pool = Data.DEMERIT_CARDS || [];
      const id = curseId === 'random' ? (pool[Math.floor(rng() * pool.length)] || {}).id : curseId;
      const res = awardDemeritRunCard(run, id);
      if (res.ok) notes.push(`${res.curse.icon}デメリット「${res.curse.name}」`);
    };
    if (eff.ptDelta) gainPt(eff.ptDelta);
    if (eff.ptCostOrQuota) {
      if (!payPt(Number(eff.ptCostOrQuota.pt) || 0)) {
        const qm = Number(eff.ptCostOrQuota.quotaMult) || 1.15;
        stageBuff.quotaMult = (stageBuff.quotaMult || 1.0) * qm;
        notes.push(`次ステージのノルマ+${Math.round((qm - 1) * 100)}%`);
      }
    }
    if (eff.ptCostOrScoreMult) {
      if (!payPt(Number(eff.ptCostOrScoreMult.pt) || 0)) {
        const sm = Number(eff.ptCostOrScoreMult.scoreMult) || 0.9;
        stageBuff.scoreMult = (stageBuff.scoreMult || 1.0) * sm;
        notes.push(`次ステージ獲得スコア×${sm}`);
      }
    }
    if (eff.ptCostOrCurse) {
      if (!payPt(Number(eff.ptCostOrCurse.pt) || 0)) addCurse(eff.ptCostOrCurse.curse);
    }
    if (eff.rpOrPtDelta && meta) {
      if (isCardCloneUnlocked(meta)) {
        meta.recyclePoints = (meta.recyclePoints || 0) + (eff.rpOrPtDelta.rp || 0);
        notes.push(`♻+${eff.rpOrPtDelta.rp}RP`);
      } else {
        gainPt(eff.rpOrPtDelta.pt || 0);
      }
    }
    if (eff.ballsDelta && meta) {
      meta.balls = Math.max(0, (meta.balls || 0) + eff.ballsDelta);
      notes.push(`⚪玉${signed(eff.ballsDelta)}`);
    }
    if (eff.ticketsDelta && meta) {
      meta.freeTickets = Math.max(0, (meta.freeTickets || 0) + eff.ticketsDelta);
      notes.push(`🎟券${signed(eff.ticketsDelta)}`);
    }

    // Curse cards (run-only)
    if (eff.removeAllCurses) {
      const count = Object.values(run.demerits || {}).filter((lv) => lv > 0).length;
      run.demerits = {};
      if (count > 0) notes.push(`デメリットカード${count}枚をすべて解除`);
    }
    if (eff.addCurse) addCurse(eff.addCurse);
    if (eff.removeCurseOrLife) {
      const owned = Object.keys(run.demerits || {}).filter((id) => run.demerits[id] > 0);
      if (owned.length > 0) {
        const id = owned[Math.floor(rng() * owned.length)];
        run.demerits[id] -= 1;
        if (run.demerits[id] <= 0) delete run.demerits[id];
        const c = Data.DEMERIT_MAP && Data.DEMERIT_MAP[id];
        notes.push(`デメリット「${(c && c.name) || id}」を1段階解除`);
      } else {
        const prevL = run.lives || 1;
        run.lives = clamp(prevL + 1, 1, Math.max(prevL, maxLives));
        if (run.lives !== prevL) notes.push('赤♥+1');
      }
    }

    // Heroine affection hearts (synergizes directly with Love Dynamics!)
    const unlockedHeroines = ['natsume', 'rokka', 'shion'].filter((cid) => isStoryCharacterUnlocked(meta, cid));
    if (eff.heartsDelta) {
      for (const [cid, delta] of Object.entries(eff.heartsDelta)) {
        if (!unlockedHeroines.includes(cid)) continue;
        const gained = gainHeroineAffection(run, meta, cid, delta);
        const cName = (Data.STORY_CHARACTERS[cid] && Data.STORY_CHARACTERS[cid].name) || cid;
        notes.push(`${cName}♥${signed(gained)}`);
      }
    }
    if (eff.allUnlockedHeartsDelta && unlockedHeroines.length > 0) {
      let gainedEach = 0;
      for (const cid of unlockedHeroines) {
        gainedEach = gainHeroineAffection(run, meta, cid, eff.allUnlockedHeartsDelta);
      }
      notes.push(`全員♥+${gainedEach}`);
    }
    if (eff.randomUnlockedHeartsDelta && unlockedHeroines.length > 0) {
      const targetCid = unlockedHeroines[Math.floor(rng() * unlockedHeroines.length)] || unlockedHeroines[0];
      const gained = gainHeroineAffection(run, meta, targetCid, eff.randomUnlockedHeartsDelta);
      const cName = (Data.STORY_CHARACTERS[targetCid] && Data.STORY_CHARACTERS[targetCid].name) || targetCid;
      notes.push(`${cName}♥+${gained}`);
    }
    if (eff.randomHeartLoss && unlockedHeroines.length > 0) {
      const withHearts = unlockedHeroines.filter((cid) => {
        const cur = (run.affection && run.affection[cid]) || (meta && meta.story && meta.story.affection && meta.story.affection[cid]) || 0;
        return cur > 0;
      });
      if (withHearts.length > 0) {
        const targetCid = withHearts[Math.floor(rng() * withHearts.length)] || withHearts[0];
        gainHeroineAffection(run, meta, targetCid, -Math.abs(eff.randomHeartLoss));
        const cName = (Data.STORY_CHARACTERS[targetCid] && Data.STORY_CHARACTERS[targetCid].name) || targetCid;
        notes.push(`${cName}♥-${Math.abs(eff.randomHeartLoss)}`);
      }
    }

    // Permanent run modifiers
    const permMods = () => {
      if (!run.permanentEventMods) {
        run.permanentEventMods = { baseScoreDelta: 0, scoreMult: 1, speedMult: 1, okWindowDelta: 0, magnetDelta: 0, quotaMult: 1 };
      }
      return run.permanentEventMods;
    };
    const addPermBase = (v) => {
      const pm = permMods();
      pm.baseScoreDelta = (pm.baseScoreDelta || 0) + v;
      notes.push(`このラン中ずっと基礎点+${v}`);
    };

    // Card upgrade / slot expansion / instant card
    if (eff.slotCapacityDelta) {
      run.slotCapacity = Math.max(1, getRunSlotCapacity(run) + eff.slotCapacityDelta);
      notes.push(`枠+${eff.slotCapacityDelta}`);
    }
    for (let n = eff.upgradeRandomEquippedOrPermBase ? eff.upgradeCount || 1 : 0; n > 0; n--) {
      const specOf = (pid) => (run.forgedSpecs && run.forgedSpecs[pid]) || Data.PART_MAP[pid];
      const upgradable = Object.keys(run.parts || {}).filter((pid) => {
        const p = specOf(pid);
        return run.parts[pid] > 0 && p && run.parts[pid] < (p.maxLv || 1);
      });
      if (upgradable.length > 0) {
        const pickPid = upgradable[Math.floor(rng() * upgradable.length)];
        run.parts[pickPid] += 1;
        notes.push(`${specOf(pickPid).name} LvUP!`);
      } else {
        addPermBase(Number(eff.upgradeRandomEquippedOrPermBase));
      }
    }
    if (eff.transformCardOrPermBase) {
      const tr = transformRandomRunCard(run, meta, rng);
      if (tr) notes.push(`${tr.from.name} → ${tr.to.name}`);
      else addPermBase(Number(eff.transformCardOrPermBase));
    }
    for (let n = Number(eff.grantRandomInstantCard) || 0; n > 0; n--) {
      const fitPool = Data.PARTS.filter((p) => {
        if (meta && Array.isArray(meta.unlockedParts) && !meta.unlockedParts.includes(p.id) && !p.defaultUnlocked) return false;
        if (eff.grantCardRarities && !eff.grantCardRarities.includes(p.rarity)) return false;
        const curLv = getPartLevel(run, p.id);
        return curLv > 0 ? curLv < (p.maxLv || 1) : canFitCardInRun(run, p.id);
      });
      if (fitPool.length > 0) {
        const pickedCard = fitPool[Math.floor(rng() * fitPool.length)];
        const inst = awardInstantRunCard(run, pickedCard.id);
        if (inst && inst.ok) {
          notes.push(`🃏${pickedCard.name}獲得`);
        }
      } else {
        run.rewindCharges = (run.rewindCharges || 0) + 1;
        if (meta) awardMetaPoints(meta, 75);
        notes.push('枠満杯還元：水色♥+1 / +75PT');
      }
    }
    if (eff.grantCharm) {
      const { charm } = awardInstantRunCharm(run, { rarity: eff.grantCharm === true ? null : eff.grantCharm, templateId: eff.grantCharmTemplate, rng });
      notes.push(`🧢${charm.rarity}「${charm.name}」獲得（${charm.stats.map(formatCharmStat).join('・')}）`);
    }
    if (eff.permanentMods) {
      const pm = permMods();
      if (eff.permanentMods.baseScoreDelta) pm.baseScoreDelta = (pm.baseScoreDelta || 0) + eff.permanentMods.baseScoreDelta;
      if (eff.permanentMods.okWindowDelta) pm.okWindowDelta = round3((pm.okWindowDelta || 0) + eff.permanentMods.okWindowDelta);
      if (eff.permanentMods.magnetDelta) pm.magnetDelta = round3((pm.magnetDelta || 0) + eff.permanentMods.magnetDelta);
      if (eff.permanentMods.scoreMult) pm.scoreMult = round3((pm.scoreMult || 1) * eff.permanentMods.scoreMult);
      if (eff.permanentMods.speedMult) pm.speedMult = round3((pm.speedMult || 1) * eff.permanentMods.speedMult);
      if (eff.permanentMods.quotaMult) pm.quotaMult = round3((pm.quotaMult || 1) * eff.permanentMods.quotaMult);
    }

    // Effects lasting several stages, or starting later. `from` / `to` count stages from the next one (1 = next stage).
    for (const t of eff.timedMods || []) {
      if (!Array.isArray(run.timedEventMods)) run.timedEventMods = [];
      const { from, to, text, ...mods } = t;
      run.timedEventMods.push({
        ...mods,
        eventId: ev.id,
        icon: ev.icon || '⏳',
        name: ev.title,
        text: text || '',
        fromStage: round + from,
        toStage: round + to,
      });
    }

    // Next-stage buff/debuff
    if (Object.keys(stageBuff).length > 0) {
      run.randomEventBuff = {
        id: `${ev.id}_${choice.id}`,
        eventId: ev.id,
        choiceId: choice.id,
        icon: ev.icon || '🎲',
        name: `${ev.icon || '🎲'} ${ev.title}`,
        meritText: meritLabel,
        demeritText: demeritLabel,
        activeForStage: nextStage,
        ...stageBuff,
      };
    }

    return {
      ok: true,
      ...resultInfo,
      buff: run.randomEventBuff,
      meritText: choice.teaser === 'merit' ? null : eff.meritText || null,
      // The price is left out: the notes say what was really paid.
      demeritText:
        choice.teaser === 'demerit' ? null : (eff.demeritText || '').replace(/^-\d+PT 消費（[^）]*）( ＆ )?/, '') || null,
      notes,
      summaryText: customToast || `${ev.icon} ${ev.title}：${notes.length > 0 ? notes.join(' / ') : choice.label}`,
      newlyUnlocked: collectUnlocks(),
    };
  }

  function determineUraEnding(run, meta = null, preferredPartnerId = null) {
    const stats = (run && run.stats) || {};
    const attempts = Math.max(1, Number(stats.attempts) || Number(stats.timedStops) || 1);
    const justCount = Math.max(0, Math.floor(Number(stats.justCount) || 0));
    const avgAbsError = round3((Number(stats.totalAbsError) || 0) / attempts);

    let avgSignedDelta = 0;
    if ((Number(stats.timedStops) || 0) > 0) {
      avgSignedDelta = round3((Number(stats.totalSignedDelta) || 0) / Number(stats.timedStops));
    } else if (meta) {
      avgSignedDelta = summarizeAnalytics(meta).avgSignedDelta || 0;
    }

    const scenes = (Data.STORY_SCENES && Data.STORY_SCENES.endings) || {};

    // Secret Ending: Cardless Clear reconciles with the Watch!
    if (isCardlessClear(run) && scenes.reconcile) {
      const recDef = scenes.reconcile;
      return {
        endingId: 'reconcile',
        isCardless: true,
        isGood: true,
        justCount,
        avgAbsError,
        avgSignedDelta,
        partnerId: null,
        eligiblePartners: [],
        kicker: recDef.kicker,
        title: recDef.title,
        summaryBadge: recDef.summaryBadge,
        lines: [...(recDef.lines || [])],
      };
    }

    // Good End Condition: JUST >= 5 AND average absolute error <= 0.065s!
    const isGood = justCount >= 5 && avgAbsError <= 0.065;
    let endingId = 'bad_late';
    if (isGood) {
      endingId = 'good';
    } else if (avgSignedDelta < 0) {
      endingId = 'bad_early';
    } else {
      endingId = 'bad_late';
    }

    // Determine unlocked romanceable heroines who have been talked to!
    const unlockedChars = getAvailableHangoutCharacters(meta);
    const visitedInRun = (run && run.visitedChars) || {};
    const candidates = unlockedChars
      .map((c) => {
        const runVisits = Number(visitedInRun[c.id]) || 0;
        const totalAff = Number(c.affection) || 0;
        return {
          id: c.id,
          name: c.name,
          role: c.role,
          color: c.color,
          runVisits,
          affection: totalAff,
          score: runVisits * 3 + totalAff,
        };
      })
      .filter((c) => c.runVisits > 0 || c.affection > 0)
      .sort((a, b) => b.score - a.score);

    let partnerId = null;
    if (endingId === 'good') {
      if (
        preferredPartnerId &&
        candidates.some((c) => c.id === preferredPartnerId) &&
        isStoryCharacterUnlocked(meta, preferredPartnerId)
      ) {
        partnerId = preferredPartnerId;
      } else if (candidates.length > 0) {
        partnerId = candidates[0].id;
      }
    }

    const endDef = scenes[endingId] || scenes.bad_late;
    let lines = [];
    let epilogueTitle = endDef ? endDef.title : '';
    if (endingId === 'good' && endDef) {
      const epKey = partnerId && endDef.epilogues && endDef.epilogues[partnerId] ? partnerId : 'solo';
      const ep = (endDef.epilogues && endDef.epilogues[epKey]) || { lines: [] };
      lines = [...(endDef.baseLines || []), ...(ep.lines || [])];
      if (ep.title) epilogueTitle = `${endDef.title} 〜${ep.title}〜`;
    } else if (endDef) {
      lines = [...(endDef.lines || [])];
    }

    return {
      endingId,
      isGood,
      justCount,
      avgAbsError,
      avgSignedDelta,
      partnerId,
      eligiblePartners: endingId === 'good' ? candidates : [],
      kicker: endDef ? endDef.kicker : 'ENDING',
      title: epilogueTitle,
      summaryBadge: endDef ? endDef.summaryBadge : '',
      lines,
    };
  }

  root.ChronoEngine = {
    clamp,
    round2,
    round3,
    formatTime,
    formatDelta,
    getArchetypeCounts,
    getActiveArchetypes,
    getDeckArchetypeSummary,
    getDefaultUnlockedPartIds,
    createDefaultAnalytics,
    normalizeAnalytics,
    recordAttemptAnalytics,
    summarizeAnalytics,
    resetAnalytics,
    createDefaultFunStats,
    normalizeFunStats,
    createDefaultMeta,
    createDebugUnlockedMeta,
    isUraUnlocked,
    areGrandComplicationsUnlocked,
    getVisibleMilestones,
    getCalendarSeason,
    getCalendarMoonPhase,
    getRealCalendarSeason,
    getRealMoonPhase,
    getRealCalendarDateParts,
    isNakedActive,
    isComplicationActive,
    getDemeritLevel,
    getMaxLivesForRun,
    syncEquippedGems,
    getNextGemSlotCost,
    unlockGemSlot,
    awardGem,
    equipGem,
    unequipGem,
    toggleComplication,
    setSelectedMode,
    normalizeMeta,
    getCardSlotCost,
    isStarterUsingUrCharmSlot,
    getMaxEquippedCharms,
    getStarterSlotLimit,
    getUsedStarterSlotCost,
    getStageQuota,
    computeTopScoredSum,
    getComboDoublingMult,
    getNextComboMult,
    getRunSlotCapacity,
    getRunUsedSlots,
    canFitCardInRun,
    getInitialLivesForMeta,
    getUnlockedSleeveCounts,
    getUsedSleeveCounts,
    getOriginalStockCount,
    getClonedStockCount,
    getStockCount,
    getTotalStockCount,
    consumeOneCardFromStock,
    getEquippedCountInDeck,
    CARD_DISMANTLE_PT,
    canCarryInStarterDeck,
    getStockDraftBoostPct,
    dismantleStockCard,
    getCardBaseCooldown,
    getCardCooldownRemaining,
    getEffectiveCardCooldown,
    hasEmptyGoldGuardSlot,
    completeRunCooldowns,
    syncStarterDeckWithStock,
    syncEquippedCharms,
    equipStockCardToDeck,
    removeDeckSlot,
    setSlotSleeve,
    cycleSlotSleeve,
    autoFillStarterDeck,
    rollRandomCharm,
    formatCharmStat,
    awardShatekiCharm,
    equipCharm,
    unequipCharm,
    moveEquippedCharm,
    dismantleCharm,
    getCharmSynthesisPreview,
    synthesizeCharms,
    computeEquippedCharmBonuses,
    getUnlockConditionForPart,
    hasUnlockedFeature,
    getMetaRefreshShelfCost,
    refreshMetaShatekiShelf,
    evaluateUnlocks,
    rollUraGimmick,
    recomputeStageScore,
    initStageState,
    completeCurrentStage,
    isBonusShatekiUnlocked,
    getBonusShatekiVolleyMult,
    getRunShatekiBudget,
    getRunShatekiShotCost,
    payAndConsumeRunShatekiShot,
    refreshRunShatekiShelves,
    awardInstantRunCard,
    awardInstantRunCharm,
    createNewRun,
    awardDemeritRunCard,
    consumeForcedShatekiBall,
    activateRunGem,
    applyStageAttempt,
    applyLifeOnClear,
    applyLifeOnMiss,
    getPartLevel,
    getEffectiveCharmBonus,
    getPartEffectivePower,
    hasPart,
    isGoldPart,
    getMagnetAssist,
    getPeekConfig,
    getSlowmoConfig,
    getBaseWindowForRound,
    getEffectiveWindows,
    generateRoundConfig,
    computeClockSpeed,
    advanceClock,
    getClockDisplayState,
    computeActiveBuffSummary,
    inspectDigits,
    evaluateAttempt,
    ROULETTE_WEDGES,
    evaluateAntiGravityRoulette,
    rollStageChoices,
    getStageChoiceRerollInfo,
    rerollStageChoices,
    applyStageChoice,
    removeRunPart,
    getRunCardSleeve,
    isRunCardGuardProtected,
    replaceRunCardsAndApply,
    claimPendingInstantCard,
    resolvePendingInstantCards,
    getSpreadMode,
    isSpreadModeUnlocked,
    getShotAutoPayCost,
    payAndConsumeShot,
    buyShootingBalls,
    redeemFreeBallTicket,
    consumeShootingBall,
    awardShatekiPrize,
    TITLE_SHATEKI_DROP_WEIGHTS,
    SHATEKI_TIER_WEIGHTS,
    URA_FORCED_MERIT_WEIGHTS,
    getRunCondition,
    rollNextRunCondition,
    generateShelfLineup,
    rollShatekiReplacementItem,
    generateUraForcedShelfLineup,
    isBombShatekiUnlocked,
    getBombShatekiStatus,
    consumeBombShatekiShot,
    formatCooldownMMSS,
    isCardCloneUnlocked,
    getCloneResearchLevel,
    getCloneResearchInfo,
    getUnlockedCloneLines,
    getPlacedCloneLineCount,
    getPlacedSleeveCount,
    getPlacedFurnaceCount,
    getFactoryInventorySummary,
    placeCloneLineFromInventory,
    storeCloneLineToInventory,
    placeRecycleSleeveFromInventory,
    storeRecycleSleeveToInventory,
    placeFurnaceFromInventory,
    storeFurnaceToInventory,
    isRecyclerUnlocked,
    getRecyclerSlotCount,
    isCharmSynthUnlocked,
    upgradeCloneResearch,
    getCardCloneCost,
    getCloneRecipe,
    getRecycleRecipe,
    getSelfSustainMetrics,
    getLineHopperCaps,
    getNextCloneLineCost,
    getAvailableOriginalForClone,
    getAvailableCardsForRecycle,
    awardMetaPoints,
    tickCloneCompany,
    unlockNextCloneLine,
    setCloneLineFuelMode,
    installCloneMold,
    clearCloneMold,
    toggleCloneLineAuto,
    setCloneAutoSettings,
    allocateToCloneLine,
    reclaimCloneLineAllocation,
    startCloneLineManual,
    startCardRecycle,
    getMaxRecycleSleeves,
    getRecycleSleeveMatchingAvail,
    getRecycleSleeveEntry,
    isCardInRecycleSleeve,
    setCardRecycleSleeve,
    setRecycleSleevePercent,
    cycleRecycleSleeveMode,
    hydrateForgedCard,
    serializeForgedCardSpec,
    pruneOrphanedForgedCards,
    isForgerRevealed,
    isForgerUnlocked,
    getForgeRpCost,
    getAvailableCardsForForge,
    forgeChimeraCard,
    getEquippedForgedEntries,
    getActiveHangoutBuff,
    getActiveRandomEventBuff,
    getCombinedEventStageMods,
    getLoveDynamicsHeartBonus,
    getRunTotalAffection,
    gainHeroineAffection,
    getIntermissionMap,
    leaveIntermissionMap,
    applyRandomEventChoice,
    getEventChoiceWarnings,
    createDefaultStoryState,
    isRandomEventEligible,
    getActiveTimedEventMods,
    isUnderEventHardship,
    areStoryEventsEnabled,
    setStoryEventsEnabled,
    isShatekiShopUnlocked,
    isStoryCharacterUnlocked,
    getAvailableHangoutCharacters,
    getAvailableCharacterOutfits,
    getCharacterOutfitPref,
    setCharacterOutfitPref,
    cycleCharacterOutfitPref,
    resolveCharacterOutfit,
    resolveStoryPortrait,
    isCardlessClear,
    discardRunCard,
    analyzeRunTimingProfile,
    analyzeRunCardProfile,
    analyzeStoryContext,
    buildStageIntermissionScene,
    applyHangoutVisit,
    claimStageStoryReward,
    determineUraEnding,
    getBuildConfig,
    isDemoEdition,
    isDebugAllowed,
    exportSaveCode,
    importSaveCode,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
