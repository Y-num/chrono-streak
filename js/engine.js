(function (root) {
  'use strict';

  const Data = root.ChronoData;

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
        advice = '⚡ 5回毎ギミック戦でのミスが多め！「🎵調律のメトロノーム」で速度変化を無効化しよう！';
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
    };
  }

  function normalizeFunStats(raw) {
    const base = createDefaultFunStats();
    if (!raw || typeof raw !== 'object') return base;
    for (const k of Object.keys(base)) {
      base[k] = Math.max(0, Math.floor(Number(raw[k]) || 0));
    }
    return base;
  }

  function createDefaultMeta() {
    return {
      points: 0,
      balls: 0,
      freeTickets: 0,
      totalShatekiHits: 0,
      totalShotsFired: 0,
      unlockedMilestones: [],
      unlockedParts: getDefaultUnlockedPartIds(),
      stock: {},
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
      analytics: createDefaultAnalytics(),
      funStats: createDefaultFunStats(),
    };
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

  function getStageQuota(stageNum) {
    const list = Data.STAGE_QUOTAS || [100, 220, 380, 600, 900, 1250, 1650, 2100, 2600, 3100];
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

  function getComboDoublingMult(round, comboStepIndex) {
    const step = Math.max(0, Math.floor(Number(comboStepIndex) || 0));
    // STAGE 8..10: 6th+ consecutive hit stays at x16 (allows replacing 1st x1 hit via top-5 scoring!)
    // STAGE 1..7: 5 consecutive hits (x1..x16 = max x31 total) is the cap; 6th hit resets to x1!
    if ((Number(round) || 1) >= 8) {
      return Math.pow(2, Math.min(4, step));
    }
    return Math.pow(2, step % 5);
  }

  function getNextComboMult(run) {
    const combo = (run && run.stageCombo) || 0;
    const round = (run && run.round) || 1;
    return getComboDoublingMult(round, combo);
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

  function getStockCount(meta, partId) {
    if (!meta || !meta.stock) return 0;
    return Math.max(0, Math.floor(meta.stock[partId] || 0));
  }

  function getTotalStockCount(meta) {
    if (!meta || !meta.stock) return 0;
    return Object.values(meta.stock).reduce((sum, n) => sum + Math.max(0, Math.floor(n || 0)), 0);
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
    return cnt > 0 ? Math.min(180, cnt * 60) : 0;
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
    meta.stock[partId] = avail - 1;
    if (meta.stock[partId] <= 0) delete meta.stock[partId];
    const ptGained = CARD_DISMANTLE_PT[part.rarity] || 15;
    meta.points = (meta.points || 0) + ptGained;
    return { ok: true, ptGained, remaining: getStockCount(meta, partId) };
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

      let partId = raw.partId && Data.PART_MAP[raw.partId] ? raw.partId : null;
      if (partId) {
        const part = Data.PART_MAP[partId];
        const cost = getCardSlotCost(part);
        const stockAvail = getStockCount(meta, partId);
        const cur = cardUsed[partId] || 0;
        let fits = false;
        if (cur < stockAvail && cur < part.maxLv) {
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
    const base = createDefaultMeta();
    if (!raw || typeof raw !== 'object') return base;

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

    const meta = {
      points: Math.max(0, Math.floor(Number(raw.points) || 0)),
      balls: Math.max(0, Math.floor(Number(raw.balls) || 0)),
      freeTickets: Math.max(0, Math.floor(Number(raw.freeTickets) || 0)),
      totalShatekiHits: Math.max(0, Math.floor(Number(raw.totalShatekiHits) || 0)),
      totalShotsFired: Math.max(0, Math.floor(Number(raw.totalShotsFired) || 0)),
      unlockedMilestones,
      unlockedParts: Array.from(unlockedSet),
      stock,
      deckSlots: deckSlots || [],
      starterDeck: [],
      charmBox,
      equippedCharms: Array.isArray(raw.equippedCharms) ? [...raw.equippedCharms] : [],
      bestStreak: Number(raw.bestStreak) || 0,
      totalJust: Number(raw.totalJust) || 0,
      bestErrorMs: raw.bestErrorMs === null || raw.bestErrorMs === undefined ? null : Number(raw.bestErrorMs),
      totalRuns: Number(raw.totalRuns) || 0,
      analytics: normalizeAnalytics(raw.analytics),
      funStats: normalizeFunStats(raw.funStats),
    };

    // Retroactively grant any milestones already earned by bestStreak / totalJust / bestErrorMs!
    evaluateUnlocks(null, meta);
    syncStarterDeckWithStock(meta);
    syncEquippedCharms(meta);
    return meta;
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
          message: 'UR(4枠)を初期持ち込みするにはチャーム枠を1枠空けてください！',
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

    let targetIdx = -1;
    if (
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
    return { ok: true, slotIndex: targetIdx, usedUrCharmSlot: part.rarity === 'UR' };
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
        return { ok: true, sleeve: null };
      }
      const usedElsewhere = meta.deckSlots.reduce(
        (sum, s, i) => sum + (i !== slotIndex && s.sleeve === cand ? 1 : 0),
        0
      );
      if (usedElsewhere < (unlocked[cand] || 0)) {
        meta.deckSlots[slotIndex].sleeve = cand;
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
    const entries = Object.entries(meta.stock || {})
      .filter(([id, cnt]) => Data.PART_MAP[id] && cnt > 0)
      .map(([id, cnt]) => ({ part: Data.PART_MAP[id], cnt, cost: getCardSlotCost(id) }))
      .filter((e) => (e.part.rarity === 'UR' ? canUseUr : true))
      .sort((a, b) => {
        if (preferredArchetype) {
          const am = a.part.archetype === preferredArchetype ? 1 : 0;
          const bm = b.part.archetype === preferredArchetype ? 1 : 0;
          if (bm !== am) return bm - am;
        }
        return order[b.part.rarity] - order[a.part.rarity] || b.cnt - a.cnt;
      });

    for (const s of meta.deckSlots) s.partId = null;
    let used = 0;
    let slotIdx = 0;
    for (const e of entries) {
      if (slotIdx >= meta.deckSlots.length) break;
      if (e.part.rarity === 'UR') {
        if (used === 0 && canUseUr) {
          meta.deckSlots[slotIdx++].partId = e.part.id;
          used = 4;
          break;
        }
        continue;
      }
      if (used + e.cost <= baseCap) {
        meta.deckSlots[slotIdx++].partId = e.part.id;
        used += e.cost;
      }
    }
    syncStarterDeckWithStock(meta);
    return meta.starterDeck;
  }

  // ==================== RANDOM-STAT CHARMS ====================
  function rollRandomCharm({ rarity = null, templateId = null, shelfRow = 1, rng = Math.random } = {}) {
    let finalRarity = rarity;
    if (!finalRarity) {
      const r = rng();
      if (shelfRow === 0) finalRarity = r < 0.28 ? 'UR' : r < 0.78 ? 'SSR' : 'SR';
      else if (shelfRow === 1) finalRarity = r < 0.08 ? 'UR' : r < 0.36 ? 'SSR' : r < 0.82 ? 'SR' : 'R';
      else finalRarity = r < 0.02 ? 'UR' : r < 0.14 ? 'SSR' : r < 0.48 ? 'SR' : 'R';
    }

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
      stats.push({ type: themeDef.type, value: randInt(lo, hi, rng) });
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
      stats.push({ type: pick.type, value: randInt(lo, hi, rng) });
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

  function awardShatekiCharm(meta, { rarity = null, templateId = null, shelfRow = 1, rng = Math.random } = {}) {
    const charm = rollRandomCharm({ rarity, templateId, shelfRow, rng });
    if (!Array.isArray(meta.charmBox)) meta.charmBox = [];
    meta.charmBox.unshift(charm);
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
          ? 'UR初期持込でチャーム1枠使用中のため最大1個まで装備できます'
          : `チャームは最大${maxCharms}個まで装備できます`,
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
    const cB = (meta.charmBox || []).find((c) => c.uid === uidB);
    if (!cA || !cB) return { ok: false, reason: 'not_found' };
    const eqSet = new Set((meta.equippedCharms || []).map((e) => e.uid));
    if (eqSet.has(uidA) || eqSet.has(uidB)) {
      return { ok: false, reason: 'equipped', message: '装備中のチャームは合成素材にできません' };
    }

    const order = ['R', 'SR', 'SSR', 'UR'];
    const iA = Math.max(0, order.indexOf(cA.rarity));
    const iB = Math.max(0, order.indexOf(cB.rarity));
    const sameRarity = iA === iB;
    const baseTargetIdx = sameRarity ? Math.min(3, iA + 1) : Math.max(iA, iB);
    const targetRarity = order[baseTargetIdx];
    const cost = (Data.CHARM_SYNTH_COST && Data.CHARM_SYNTH_COST[targetRarity]) || 60;
    const canAfford = (meta.points || 0) >= cost;

    return {
      ok: true,
      charmA: cA,
      charmB: cB,
      sameRarity,
      isRankUp: sameRarity && iA < 3,
      isUrReroll: sameRarity && iA === 3,
      bonusRankUpChancePct: !sameRarity && baseTargetIdx < 3 ? 35 : 0,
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

    // Choose template from one of the two parents & bias stat rolls toward upper 60% of the range!
    const templateId = rng() < 0.6 ? prev.charmA.templateId : prev.charmB.templateId;
    const boostedRng = () => 0.4 + rng() * 0.599;
    const forged = rollRandomCharm({ rarity: finalRarity, templateId, shelfRow: 0, rng: boostedRng });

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
        if (m.bonusPt) meta.points = (meta.points || 0) + m.bonusPt;
        newlyUnlocked.push(m);
      }
    }
    syncStarterDeckWithStock(meta);
    return newlyUnlocked;
  }

  function recomputeStageScore(run) {
    if (!run) return 0;
    const maxScored = Data.SHATEKI_CONFIG.maxScoredStopsPerStage || 5;
    run.stageRawScore = computeTopScoredSum(run.stageHitScores || [], maxScored);
    run.stageSpentScore = Math.max(0, Math.floor(run.stageSpentScore || 0));
    run.stageScore = Math.max(0, run.stageRawScore - run.stageSpentScore);
    return run.stageScore;
  }

  function initStageState(run, stageNum = 1) {
    if (!run) return run;
    const clampedStage = clamp(Number(stageNum) || 1, 1, Data.SHATEKI_CONFIG.maxStages || 10);
    run.round = clampedStage;
    run.stageQuota = getStageQuota(clampedStage);
    run.stageTriesTotal = Math.max(1, run.lives || Data.SHATEKI_CONFIG.initialLives || 3);
    run.stageTriesUsed = 0;
    run.stageCombo = 0;
    run.stageHitScores = [];
    run.stageRawScore = 0;
    run.stageSpentScore = 0;
    run.stageScore = 0;
    run.stageBonusShotsTaken = 0;
    run.stageCleared = false;
    return run;
  }

  function completeCurrentStage(run, meta = null) {
    if (!run) return { ok: false, reason: 'no_run' };
    recomputeStageScore(run);
    if (run.stageScore < run.stageQuota) {
      return { ok: false, reason: 'below_quota', stageScore: run.stageScore, stageQuota: run.stageQuota };
    }
    const maxStages = run.maxStages || Data.SHATEKI_CONFIG.maxStages || 10;
    const remainingTries = Math.max(0, run.stageTriesTotal - run.stageTriesUsed);
    const isVictory = run.round >= maxStages;

    if (!run.stageCleared) {
      run.stageCleared = true;
      run.stagesCleared = (run.stagesCleared || 0) + 1;
      run.streak = (run.streak || 0) + 1;
      if (run.streak > (run.maxStreak || 0)) run.maxStreak = run.streak;
      if (isVictory) run.victory = true;

      if (meta) {
        if (!meta.funStats) meta.funStats = createDefaultFunStats();
        meta.funStats.totalStagesCleared = (meta.funStats.totalStagesCleared || 0) + 1;
        if (remainingTries === 0 && run.stageScore - run.stageQuota <= 10) {
          meta.funStats.clutchClears = (meta.funStats.clutchClears || 0) + 1;
        }
        if ((run.carriedIn || []).length === 0 && run.stagesCleared >= 3) {
          meta.funStats.nakedStage3 = (meta.funStats.nakedStage3 || 0) + 1;
        }
      }
    }

    const isTrialStage = run.round > 0 && run.round % 5 === 0;
    const shatekiPtEarned = Math.round(
      4 +
        run.round * 2 +
        remainingTries * 2 +
        Math.min(15, Math.floor((run.stageScore || 0) / 150)) +
        (isTrialStage ? 20 : 0) +
        (isVictory ? 120 : 0)
    );
    return {
      ok: true,
      outcome: isVictory ? 'victory' : 'stage_clear',
      isVictory,
      shatekiPtEarned,
      remainingTries,
      stageScore: run.stageScore,
      stageQuota: run.stageQuota,
      stageTriesLeft: remainingTries,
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

  function getRunShatekiBudget(run) {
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
    const isQuotaMet = currentScore >= quota;
    const spendable = triesLeft > 0 ? currentScore : surplus;
    const volleysTaken = Math.max(0, Math.floor(run.stageBonusShotsTaken || 0));
    const volleyMult = getBonusShatekiVolleyMult(volleysTaken);
    const base1 = getBonusBaseCostForQuota(quota, 1);
    const minShotCost = Math.round((base1 * volleyMult) / 10) * 10;
    const refreshCost = Math.max(
      midCfg.refreshCost || 60,
      Math.round((quota * (midCfg.refreshQuotaRatio || 0.45)) / 10) * 10
    );
    return {
      currentScore,
      quota,
      triesLeft,
      surplus,
      spendable,
      isQuotaMet,
      canRiskBelowQuota: triesLeft > 0,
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
    const budget = getRunShatekiBudget(run);
    const baseCost = getBonusBaseCostForQuota(budget.quota, mode.count);
    const scoreCost = Math.round((baseCost * budget.volleyMult) / 10) * 10;
    const canAfford = unlocked && budget.spendable >= scoreCost;
    const afterScore = Math.max(0, budget.currentScore - scoreCost);
    const wouldDropBelowQuota = canAfford && afterScore < budget.quota;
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

    const droppedBelowQuota = run.stageScore < run.stageQuota;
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
      isQuotaMet: run.stageScore >= run.stageQuota,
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
  function createNewRun(meta = null, { consumeDeck = true } = {}) {
    const parts = {};
    const goldParts = {};
    let rewindCharges = 0;
    const carriedIn = [];
    const initialPartIds = [];
    let guardedCount = 0;
    let goldCount = 0;
    let goldToggleInstruments = 0;
    let urCharmPledged = false;

    if (meta) {
      syncStarterDeckWithStock(meta);
      syncEquippedCharms(meta);
      urCharmPledged = isStarterUsingUrCharmSlot(meta);
      for (const slot of meta.deckSlots) {
        const pid = slot.partId;
        if (!pid) continue;
        const avail = getStockCount(meta, pid);
        const part = Data.PART_MAP[pid];
        if (!part || avail <= 0) continue;

        const sleeveDef = slot.sleeve ? Data.SLEEVE_TYPES[slot.sleeve] : null;
        const shouldConsume = consumeDeck && (!sleeveDef || sleeveDef.consumesStock);
        const isGold = Boolean(sleeveDef && sleeveDef.effectMult >= 5);

        if (shouldConsume) {
          meta.stock[pid] = Math.max(0, avail - 1);
          if (meta.stock[pid] === 0) delete meta.stock[pid];
        }
        if (sleeveDef && !sleeveDef.consumesStock) guardedCount += 1;

        parts[pid] = Math.min(part.maxLv, (parts[pid] || 0) + 1);
        if (!initialPartIds.includes(pid)) initialPartIds.push(pid);
        if (isGold) {
          goldParts[pid] = (goldParts[pid] || 0) + 1;
          goldCount += 1;
          if (part.maxLv === 1 && pid !== 'eco_golden_all') goldToggleInstruments += 1;
        }
        if (pid === 'ast_rewind') rewindCharges += isGold ? 5 : 1;
        if (pid === 'eco_golden_all') rewindCharges += isGold ? 3 : 1;
        carriedIn.push({ partId: pid, sleeve: slot.sleeve || null });
      }
      if (consumeDeck) syncStarterDeckWithStock(meta);
    }

    const charmBonus = computeEquippedCharmBonuses(meta);
    rewindCharges += charmBonus.startRewind;

    const baseLives = getInitialLivesForMeta(meta);
    const startLives = Math.min(Data.SHATEKI_CONFIG.maxLives, baseLives + charmBonus.startLife);
    const slotCapacity =
      (urCharmPledged ? (Data.SHATEKI_CONFIG.baseStarterSlots || 3) + 1 : Data.SHATEKI_CONFIG.baseStarterSlots || 3) +
      (Data.SHATEKI_CONFIG.runBonusSlots || 3);

    const run = {
      round: 1,
      maxStages: Data.SHATEKI_CONFIG.maxStages || 10,
      victory: false,
      lives: startLives,
      initialLives: startLives,
      lifeStreak: 0,
      streak: 0,
      maxStreak: 0,
      stagesCleared: 0,
      runPointsEarned: 0,
      totalScoreEarned: 0,
      rewindCharges,
      parts,
      goldParts,
      goldToggleInstruments,
      charmBonus,
      carriedIn,
      initialPartIds,
      instantPartIds: [],
      instantCharms: [],
      pendingInstantCards: [],
      midShatekiShots: 0,
      midShatekiHits: 0,
      urCharmPledged,
      slotCapacity,
      guardedCount,
      goldCount,
      stagePicks: 0,
      runUnlockedMilestones: [],
      stageQuota: getStageQuota(1),
      stageTriesTotal: startLives,
      stageTriesUsed: 0,
      stageCombo: 0,
      stageHitScores: [],
      stageRawScore: 0,
      stageSpentScore: 0,
      stageScore: 0,
      stageBonusShotsTaken: 0,
      stageCleared: false,
      stats: {
        attempts: 0,
        totalAbsError: 0,
        bestError: null,
        justCount: 0,
        rewindsTriggered: 0,
        livesGained: 0,
        bestSinglePt: 0,
        blindStreak: 0,
        maxBlindStreak: 0,
      },
    };
    return initStageState(run, 1);
  }

  function applyStageAttempt(run, res, meta = null) {
    const maxScored = Data.SHATEKI_CONFIG.maxScoredStopsPerStage || 5;
    const maxStages = run.maxStages || Data.SHATEKI_CONFIG.maxStages || 10;
    const budgetBefore = getRunShatekiBudget(run);
    const minShotCost = budgetBefore.minShotCost;
    const bonusOpen = !meta || isBonusShatekiUnlocked(meta);

    if (res.success) {
      run.stageTriesUsed = (run.stageTriesUsed || 0) + 1;
      run.stageCombo = (run.stageCombo || 0) + 1;
      if (!Array.isArray(run.stageHitScores)) run.stageHitScores = [];
      const stopPts = res.stagePointsEarned || res.pointsEarned || 0;
      run.stageHitScores.push(stopPts);
      recomputeStageScore(run);
      run.totalScoreEarned = (run.totalScoreEarned || 0) + stopPts;

      // Every 3 consecutive hits grants +1♥ (which also expands max tries!)
      run.lifeStreak = (run.lifeStreak || 0) + 1;
      let gainedLife = false;
      const req = Data.SHATEKI_CONFIG.streakForExtraLife || 3;
      if (run.lifeStreak >= req) {
        run.lifeStreak = 0;
        if (run.lives < Data.SHATEKI_CONFIG.maxLives) {
          run.lives += 1;
          run.stageTriesTotal = Math.max(run.stageTriesTotal, run.lives);
          run.stats.livesGained = (run.stats.livesGained || 0) + 1;
          gainedLife = true;
        }
      }

      const stageTriesLeft = Math.max(0, run.stageTriesTotal - run.stageTriesUsed);
      const scoredCount = Math.min(maxScored, run.stageHitScores.length);

      if (run.stageScore >= run.stageQuota) {
        // Final STAGE 10 clears immediately into Victory!
        if (run.round >= maxStages) {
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

        // 0 tries left, quota met: if Bonus Shateki unlocked & surplus affords a shot, allow spending surplus before advancing!
        if (bonusOpen && run.stageScore - run.stageQuota >= minShotCost) {
          return {
            outcome: 'quota_met_final',
            gainedLife,
            shatekiPtEarned: 0,
            stageScore: run.stageScore,
            stageQuota: run.stageQuota,
            stageTriesLeft: 0,
            scoredCount,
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
    run.lifeStreak = 0;
    run.stats.blindStreak = 0;
    recomputeStageScore(run);
    const stageTriesLeft = Math.max(0, run.stageTriesTotal - run.stageTriesUsed);
    const scoredCount = Math.min(maxScored, (run.stageHitScores || []).length);

    if (stageTriesLeft <= 0) {
      // If quota was ALREADY met before this bonus farming try missed, you STILL clear the stage!
      if (run.stageScore >= run.stageQuota) {
        if (run.round >= maxStages) {
          const fin = completeCurrentStage(run, meta);
          return { ...fin, gainedLife: false, scoredCount };
        }
        if (bonusOpen && run.stageScore - run.stageQuota >= minShotCost) {
          return {
            outcome: 'quota_met_final',
            gainedLife: false,
            shatekiPtEarned: 0,
            stageScore: run.stageScore,
            stageQuota: run.stageQuota,
            stageTriesLeft: 0,
            scoredCount,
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
    if (!run || !run.parts) return 0;
    return run.parts[partId] || 0;
  }

  function getPartEffectivePower(run, partId) {
    const lv = getPartLevel(run, partId);
    if (lv <= 0) return 0;
    const goldCopies = (run && run.goldParts && run.goldParts[partId]) || 0;
    return lv + goldCopies * 4;
  }

  function hasPart(run, partId) {
    return getPartLevel(run, partId) > 0;
  }

  function isGoldPart(run, partId) {
    return Boolean(run && run.goldParts && run.goldParts[partId] > 0);
  }

  function getMagnetAssist(run, rawAbsDelta = null, wasApproachingAlert = false) {
    const pow = getPartEffectivePower(run, 'ast_magnet');
    let partMag = pow * 0.025;
    if (pow > 0 && rawAbsDelta !== null && rawAbsDelta <= 0.105) {
      partMag += 0.015; // 【技巧】Near-pin extra pull!
    }
    if (hasPart(run, 'ast_time_slow')) partMag += 0.02;
    if (hasPart(run, 'ast_zero_miracle')) partMag += 0.05;
    if (hasPart(run, 'eco_blind_master') && !hasPart(run, 'mod_full_display')) partMag += 0.025;

    const alertPow = getPartEffectivePower(run, 'mod_countdown_ring');
    if (alertPow > 0 && wasApproachingAlert) {
      partMag += 0.04 + (alertPow - 1) * 0.025;
    }

    const syn = getActiveArchetypes(run);
    const synMag = syn.has('precision') ? 0.015 : 0;
    const charmMag = (run && run.charmBonus && run.charmBonus.magnetSec) || 0;
    return round3(partMag + synMag + charmMag);
  }

  function getPeekConfig(run) {
    const pow = getPartEffectivePower(run, 'mod_peek_unit');
    if (pow <= 0) return { unlocked: false, charges: 0, duration: 0 };
    const gold = isGoldPart(run, 'mod_peek_unit');
    const midExtra = (run && run.round >= 5) ? 1 : 0; // 【中盤】STAGE 5+ extra charge!
    return {
      unlocked: true,
      charges: (gold ? Math.min(9, 4 + Math.floor(pow / 2)) : Math.min(3, 1 + Math.floor((pow - 1) / 2))) + midExtra,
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
      charges: (gold ? 4 : 1) + lateBoost,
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
      let flat = widePow * 0.024;
      if (widePow > 0 && r <= 5) flat += 0.03; // 🟢【初動】STAGE 1〜5 bonus

      const earlyExtra = getPartEffectivePower(run, 'ast_early_pad') * 0.07;
      const latePow = getPartEffectivePower(run, 'ast_late_pad');
      const lateExtra = latePow * 0.07;
      if (latePow > 0 && run && run.lives <= 2) flat += 0.09; // 🟣【背水】赤♥2以下 bonus

      if (hasPart(run, 'mod_half_flash')) flat += r >= 5 && r <= 10 ? 0.04 : 0.025; // 🔵【中盤】折り返しの閃光
      if (hasPart(run, 'mod_metronome')) flat += 0.03; // 🔵【中盤】調律メトロノーム
      if (hasPart(run, 'ast_shrink_brake') && r >= 5) flat += 0.04; // 🟣【覚醒】停滞の楔
      if (hasPart(run, 'eco_golden_all')) flat += 0.045; // 🟣UR 終焉の黄金王冠
      if (hasPart(run, 'eco_blind_master') && !hasPart(run, 'mod_full_display')) flat += 0.03; // 🔴【心眼】
      if (wasSlowmo && hasPart(run, 'mod_slowmo_unit')) flat += 0.05; // 🟣 氷結スロー中OK拡大

      // 🔴UR【制約】紅の秒針 (mod_analog_hand): 70% needle blackout + -0.03s narrower OK window!
      if (hasPart(run, 'mod_analog_hand')) flat -= 0.03;
      // 🔴【制約】禁断の全知眼 (mod_full_display): 1.40x speed + -0.08s narrower OK window!
      if (hasPart(run, 'mod_full_display')) flat -= 0.08;

      // 🔴【制約】強欲の契約書 (eco_discount) narrows safe window for massive score!
      const greedPow = getPartEffectivePower(run, 'eco_discount');
      if (greedPow > 0) flat -= Math.min(0.12, greedPow * 0.025);

      // 5-Color Archetype Resonance Bonuses!
      if (syn.has('early') && r <= 4) flat += 0.04;
      if (syn.has('mid') && r >= 5 && r <= 10) flat += 0.03;
      if (syn.has('late') && (r >= 7 || (run && run.streak >= 5))) flat += 0.035;
      if (syn.has('risk') && !hasPart(run, 'mod_full_display')) flat += 0.02;

      const charmSafe = (run && run.charmBonus && run.charmBonus.safeWindowSec) || 0;
      const goldInstSafe = ((run && run.goldToggleInstruments) || 0) * 0.035;

      return {
        early: Math.max(0.02, round2(b + flat + earlyExtra + charmSafe + goldInstSafe)),
        late: Math.max(0.02, round2(b + flat + lateExtra + charmSafe + goldInstSafe)),
      };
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

    if (isTrial) {
      const tierIdx = Math.floor(round / 5) - 1;
      trial = Data.TRIALS[tierIdx % Data.TRIALS.length];
      const g = trial.gimmick;
      if (g.type === 'speed') baseSpeed = g.value;
      else if (g.type === 'countdown') countdown = true;
      else if (g.type === 'ramp') {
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
      timeoutAt: round2(target + 3.2),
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

    // 🔵 調律のメトロノーム completely neutralizes Stage 5..10 trial speed gimmicks (and dampens 60% elsewhere)!
    if (hasPart(run, 'mod_metronome')) {
      if (roundConfig.round >= 5 && roundConfig.round <= 10) {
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

    // 🟣 重力の魔導 (ast_time_slow) scales powerfully with consecutive streak!
    const slowPow = getPartEffectivePower(run, 'ast_time_slow');
    const streakSlow = slowPow > 0 && run ? (run.streak || 0) * 2.5 : 0;
    const charmSlowPct = (run && run.charmBonus && run.charmBonus.slowPct) || 0;
    const totalSlowPct = Math.min(65, slowPow * 12 + streakSlow + charmSlowPct);
    if (totalSlowPct > 0) {
      speed *= 1 - totalSlowPct / 100;
    }

    if (activeEffects && activeEffects.slowmoRemaining > 0) {
      speed *= 0.35;
    }
    return clamp(speed, 0.22, 2.5);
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

    const hasAnalogHand = hasPart(run, 'mod_analog_hand');
    const handBlackedOut = !peeking && hasAnalogHand && elapsed >= roundConfig.target * 0.7;
    const showHand = peeking || (hasAnalogHand && !handBlackedOut);
    const showSpeed = peeking || hasPart(run, 'mod_speedometer');

    const alertPow = getPartEffectivePower(run, 'mod_countdown_ring');
    const trialAlertBonus = roundConfig.isTrial ? 0.25 : 0;
    const alertSpan = alertPow > 0 ? round2(0.55 + (alertPow - 1) * 0.2 + trialAlertBonus) : 0;
    const remaining = roundConfig.target - elapsed;
    const approachingAlert = alertPow > 0 && remaining <= alertSpan && remaining >= -0.08;

    const firstPow = getPartEffectivePower(run, 'mod_first_second');
    const firstBase = firstPow > 0 ? round2(1.0 + (firstPow - 1) * 0.5) : 0;
    const firstWindow = roundConfig.round <= 4 ? round2(firstBase * 2) : firstBase;
    const inInitialWindow = firstWindow > 0 && elapsed <= firstWindow;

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
    } else if (!jammed) {
      if (hasPart(run, 'mod_full_display')) {
        precision = 'full';
        visibility = 'full';
      } else if (inInitialWindow) {
        precision = 'full';
        visibility = 'initial';
      } else if (hasTenth) {
        if (tenthBlackedOut) {
          precision = 'blackout';
          visibility = 'blackout';
        } else {
          precision = 'tenth';
          visibility = 'tenth';
        }
      } else if (wholePow > 0) {
        if (wholeBlackedOut) {
          precision = 'blackout';
          visibility = 'blackout';
        } else {
          precision = 'whole';
          visibility = 'whole';
        }
      }
    } else {
      const ownsDigital = hasPart(run, 'mod_full_display') || firstPow > 0 || hasTenth || wholePow > 0;
      visibility = ownsDigital ? 'jammed' : 'hidden';
    }

    return {
      digitsText: formatDisplayValue(roundConfig, elapsed, precision),
      precision,
      visibility,
      isFullyVisible: precision === 'full',
      isBlackout: visibility === 'blackout',
      showHand,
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
    let sevenCount = 0;
    for (const ch of formatted) {
      if (ch === '7') sevenCount++;
    }
    return { formatted, wholeStr, fracStr, isRepdigit, isZeroFrac, isHalfFrac, isEvenLast, sevenCount };
  }

  // ==================== SCORING WITH 5-COLOR BUILD SYNERGIES & MTG EFFECTS ====================
  function evaluateAttempt({
    rawElapsed,
    roundConfig,
    run,
    wasBlinded = true,
    wasBlackout = false,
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
    if (
      !timedOut &&
      (digits.isZeroFrac || digits.isHalfFrac || rawDigits.isZeroFrac || rawDigits.isHalfFrac) &&
      hasPart(run, 'ast_zero_miracle')
    ) {
      inWindow = true;
      zeroMiracle = true;
      triggeredParts.push('ast_zero_miracle');
    }

    let grade = 'MISS';
    if (inWindow) {
      if (absDelta <= 0.005 || zeroMiracle) grade = 'JUST';
      else if (absDelta <= 0.045) grade = 'PERFECT';
      else if (absDelta <= 0.11) grade = 'GREAT';
      else grade = 'SAFE';
    }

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
      const gradeScoreMap = Data.SHATEKI_CONFIG.baseGradeScore || { JUST: 100, PERFECT: 50, GREAT: 28, SAFE: 15 };
      let subtotal = gradeScoreMap[grade] || 15;
      comboDoublingMult = getComboDoublingMult(roundConfig.round, nextStageCombo - 1);

      // 🟡UR 零秒の奇跡 (.00/.50 miracle +100 base & +2 balls!)
      if (zeroMiracle) {
        subtotal += 100;
        bonusBallsEarned += 2;
        breakdown.push({ label: '零秒奇跡', value: '+100点', type: 'relic' });
      }

      // Charm JUST bonus
      const charmJust = (run && run.charmBonus && run.charmBonus.justBonusPt) || 0;
      if (grade === 'JUST' && charmJust > 0) subtotal += Math.round(charmJust * 0.5);

      // 🟢 初動 cards
      if (hasPart(run, 'ast_early_pad') && rawDelta <= 0) {
        subtotal += roundConfig.round <= 4 ? 28 : 16;
        triggeredParts.push('ast_early_pad');
      }
      if (hasPart(run, 'ast_rewind') && run.lives >= 3) {
        subtotal += 12;
        triggeredParts.push('ast_rewind');
      }

      // 🔵 中盤 cards
      if (hasPart(run, 'mod_half_flash')) {
        subtotal += 14;
        triggeredParts.push('mod_half_flash');
      }
      if (hasPart(run, 'mod_speedometer') && (Math.abs(speedAtStop - 1.0) > 0.03 || roundConfig.isTrial)) {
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
      if (precPow > 0 && absDelta <= 0.07) {
        subtotal += precPow * (grade === 'JUST' ? 45 : 16);
        triggeredParts.push('eco_precision_pt');
      }

      // 🟡 技巧共鳴 bonus
      if (syn.has('precision') && absDelta <= 0.07) {
        subtotal += 20;
      }

      // 🟢 序盤の収穫
      const evenPow = getPartEffectivePower(run, 'eco_even_pt');
      if (evenPow > 0 && digits.isEvenLast) {
        subtotal += evenPow * 14;
        triggeredParts.push('eco_even_pt');
      }

      // 🟡 双子のダイス
      const repPow = getPartEffectivePower(run, 'eco_repdigit_pt');
      if (repPow > 0) {
        if (digits.isRepdigit) {
          subtotal += repPow * 60;
          bonusBallsEarned += 1;
          triggeredParts.push('eco_repdigit_pt');
        }
        if (absDelta <= 0.05) {
          subtotal += 24;
          triggeredParts.push('eco_repdigit_pt');
        }
      }

      // 🟡 幸運のセブン
      const l7Pow = getPartEffectivePower(run, 'eco_lucky7_pt');
      if (l7Pow > 0) {
        if (digits.sevenCount > 0) {
          subtotal += digits.sevenCount * l7Pow * 50;
          bonusBallsEarned += digits.sevenCount;
          if (digits.sevenCount >= 2) freeTicketsEarned += 1;
        } else if (rng() < 0.25) {
          bonusBallsEarned += 1;
        }
        triggeredParts.push('eco_lucky7_pt');
      }

      let mult = 1.0;

      // 🟢 序盤の収穫 STAGE 1..4 +16%
      if (evenPow > 0 && roundConfig.round <= 4) mult *= 1.16;

      // 🔵 警告の蒼輪: +24% on stopping while lit
      if (hasPart(run, 'mod_countdown_ring') && wasApproachingAlert) {
        mult *= 1.24;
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
      if (repPow > 0) mult *= round2(1 + repPow * 0.14);
      if (l7Pow > 0) mult *= 1.12;
      if (hasPart(run, 'ast_zero_miracle') && grade === 'JUST') {
        mult *= 1.6;
        triggeredParts.push('ast_zero_miracle');
      }

      // 🔴 強欲の契約書 (+42%/Lv + 20% free ball!)
      const greedPow = getPartEffectivePower(run, 'eco_discount');
      if (greedPow > 0) {
        mult *= round2(1 + greedPow * 0.42);
        if (rng() < 0.2) bonusBallsEarned += 1;
        triggeredParts.push('eco_discount');
      }

      // 🔴 心眼の極意 (1.38/1.63/1.88x) & 紅の秒針 (1.35x + ±0.05s +30) & 残像のコンマ計 (1.35x)
      const blindPow = getPartEffectivePower(run, 'eco_blind_master');
      if (blindPow > 0 && wasBlinded) {
        mult *= round2(1.38 + (blindPow - 1) * 0.25);
        triggeredParts.push('eco_blind_master');
      }
      if (hasPart(run, 'mod_analog_hand') && wasBlinded) {
        if (absDelta <= 0.05) subtotal += 30;
        mult *= 1.35;
        triggeredParts.push('mod_analog_hand');
      }
      if (hasPart(run, 'mod_tenth_digit') && wasBlackout) {
        mult *= 1.35;
        triggeredParts.push('mod_tenth_digit');
      }

      // 🔴UR 禁断の全知眼: ±0.04s -> 1.45x + ball, sloppy -> -22%
      if (hasPart(run, 'mod_full_display')) {
        if (absDelta <= 0.04) {
          mult *= 1.45;
          bonusBallsEarned += 1;
          triggeredParts.push('mod_full_display');
        } else {
          mult *= 0.78;
        }
      }

      // 🟣UR 終焉の黄金王冠 (1.65x -> S6+ 2.0x -> Gold Sleeve 3.0x)
      if (hasPart(run, 'eco_golden_all')) {
        const isGold = isGoldPart(run, 'eco_golden_all');
        const gMult = isGold ? 3.0 : roundConfig.round >= 6 ? 2.0 : 1.65;
        mult *= gMult;
        triggeredParts.push('eco_golden_all');
        if (isGold || nextStreak % 2 === 0) freeTicketsEarned += 1;
      }

      // 5-Color Archetype Resonance score multipliers!
      if (syn.has('early') && roundConfig.round <= 4) mult *= 1.15;
      if (syn.has('mid') && roundConfig.isTrial) mult *= 1.25;
      if (syn.has('late') && (roundConfig.round >= 7 || nextStreak >= 5)) mult *= 1.25;
      if (syn.has('risk') && wasBlinded) mult *= 1.2;

      // Gold Sleeve bonus on maxLv:1 instrument cards
      if ((run.goldToggleInstruments || 0) > 0) {
        mult *= round2(1 + run.goldToggleInstruments * 0.35);
      }

      // Charm PT% bonus
      const charmPtPct = (run && run.charmBonus && run.charmBonus.ptPct) || 0;
      if (charmPtPct > 0) mult *= round2(1 + charmPtPct / 100);

      // Trial gimmick stages award bonus Meta PT & Free Ticket (do NOT inflate stage clear score!)
      if (roundConfig.isTrial && roundConfig.trial) {
        freeTicketsEarned += 1;
      }

      const ballChance = (run && run.charmBonus && run.charmBonus.shatekiBallChance) || 0;
      if (ballChance > 0 && rng() * 100 < ballChance) bonusBallsEarned += 1;

      stagePointsEarned = Math.max(1, Math.round(subtotal * mult * comboDoublingMult));
      pointsEarned = stagePointsEarned;
    }

    return {
      success: inWindow,
      grade,
      timedOut,
      zeroMiracle,
      wasBlinded,
      rawElapsed: round2(rawElapsed),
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
  ]);

  function rollStageChoices(run, meta, count = Data.SHATEKI_CONFIG.stageChoiceCount || 4, rng = Math.random) {
    const unlockedSet = new Set(meta && meta.unlockedParts ? meta.unlockedParts : getDefaultUnlockedPartIds());
    const eligible = Data.PARTS.filter((p) => unlockedSet.has(p.id) && getPartLevel(run, p.id) < p.maxLv);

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
      const boostPct = getStockDraftBoostPct(meta, p);
      if (boostPct > 0) w *= 1 + boostPct / 100;
      return w;
    };

    const pool = [...eligible];
    const picked = [];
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
    return picked;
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

  function replaceRunCardsAndApply(run, discardIds = [], newPartId, { fromInstantShateki = false } = {}) {
    const part = Data.PART_MAP[newPartId];
    if (!part) return { ok: false, reason: 'invalid' };
    const uniqueDiscards = Array.from(new Set(discardIds)).filter((id) => getPartLevel(run, id) > 0 && id !== newPartId);
    const freed = uniqueDiscards.reduce((sum, id) => sum + getCardSlotCost(id), 0);
    const needed = getPartLevel(run, newPartId) > 0 ? 0 : getCardSlotCost(newPartId);
    const afterUsed = getRunUsedSlots(run) - freed + needed;
    if (afterUsed > getRunSlotCapacity(run)) {
      return { ok: false, reason: 'still_full', overflow: afterUsed - getRunSlotCapacity(run) };
    }
    for (const id of uniqueDiscards) {
      removeRunPart(run, id);
    }
    const res = applyStageChoice(run, newPartId, { forceIgnoreSlots: true });
    if (res && res.ok && fromInstantShateki) {
      if (!Array.isArray(run.instantPartIds)) run.instantPartIds = [];
      if (!run.instantPartIds.includes(newPartId)) run.instantPartIds.push(newPartId);
      if (Array.isArray(run.pendingInstantCards)) {
        run.pendingInstantCards = run.pendingInstantCards.filter((id) => id !== newPartId);
      }
    }
    return res;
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
   * Generates 3 shooting shelves with wide open lanes on lower rows (3 items each)
   * so Row 0 (top / 3rd shelf) is cleanly reachable both through gaps AND via high-power lob shots!
   */
  function generateShelfLineup(meta, rng = Math.random) {
    const unlockedSet = new Set(meta && meta.unlockedParts ? meta.unlockedParts : getDefaultUnlockedPartIds());
    const unlocked = Data.PARTS.filter((p) => unlockedSet.has(p.id));

    const makeCharmEntry = (rowIdx, i) => {
      const tpl = Data.CHARM_TEMPLATES[Math.floor(rng() * Data.CHARM_TEMPLATES.length)];
      let rarity;
      const r = rng();
      if (rowIdx === 0) rarity = r < 0.35 ? 'UR' : 'SSR';
      else if (rowIdx === 1) rarity = r < 0.12 ? 'UR' : r < 0.45 ? 'SSR' : 'SR';
      else rarity = r < 0.25 ? 'SR' : 'R';
      return {
        uid: `ch_${rowIdx}_${i}_${Math.floor(rng() * 99999)}`,
        row: rowIdx,
        kind: 'charm',
        charmTemplate: tpl,
        rarity,
        alive: true,
      };
    };

    const makeRow = (rowIdx, count, preferredRarities, charmSlotIdx) => {
      const items = [];
      for (let i = 0; i < count; i++) {
        if (i === charmSlotIdx) {
          items.push(makeCharmEntry(rowIdx, i));
        } else {
          const part = pickFromRarityPreference(unlocked, preferredRarities, rng);
          items.push({
            uid: `cd_${rowIdx}_${i}_${Math.floor(rng() * 99999)}`,
            row: rowIdx,
            kind: 'card',
            part,
            rarity: part.rarity,
            alive: true,
          });
        }
      }
      return items;
    };

    return [
      makeRow(0, 4, [['UR', 'SSR'], ['SR'], ['R']], Math.floor(rng() * 4)), // 3rd row (top): 4 high-rarity prizes!
      makeRow(1, 3, [['SR', 'SSR'], ['R', 'UR']], Math.floor(rng() * 3)), // 2nd row (mid): 3 widely-spaced prizes!
      makeRow(2, 3, [['R', 'SR'], ['SSR', 'UR']], rng() < 0.5 ? Math.floor(rng() * 3) : -1), // 1st row (bottom): 3 widely-spaced prizes!
    ];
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
    getStockCount,
    getTotalStockCount,
    getEquippedCountInDeck,
    CARD_DISMANTLE_PT,
    canCarryInStarterDeck,
    getStockDraftBoostPct,
    dismantleStockCard,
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
    evaluateUnlocks,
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
    applyStageAttempt,
    applyLifeOnClear,
    applyLifeOnMiss,
    getPartLevel,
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
    getClockDisplayState,
    inspectDigits,
    evaluateAttempt,
    rollStageChoices,
    applyStageChoice,
    removeRunPart,
    replaceRunCardsAndApply,
    getSpreadMode,
    isSpreadModeUnlocked,
    getShotAutoPayCost,
    payAndConsumeShot,
    buyShootingBalls,
    redeemFreeBallTicket,
    consumeShootingBall,
    awardShatekiPrize,
    generateShelfLineup,
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
