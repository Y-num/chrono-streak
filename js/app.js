(function () {
  'use strict';

  const Data = window.ChronoData;
  const Engine = window.ChronoEngine;
  const Audio = window.ChronoAudio;
  const FX = window.ChronoFX;
  const Shateki = window.ChronoShateki;
  const BombArena = window.ChronoBombArena;
  const Daily = window.ChronoDaily;

  const META_KEY = 'chrono_streak_meta_v5';
  const DEBUG_MODE_KEY = 'chrono_streak_debug_mode_v1';
  const DEBUG_META_KEY = 'chrono_streak_debug_meta_v1';

  const state = {
    screen: 'title',
    prevScreen: 'title',
    meta: null,
    debugMode: false,
    debugTapTimes: [],
    boxMode: 'loadout', // 'loadout' (unified equipment screen!) | 'milestones'
    invTab: 'cards', // 'cards' | 'caps' | 'ura'
    deckTab: 'stock',
    deckPage: 0,
    charmPage: 0,
    charmSynthMode: false,
    charmSynthSelection: [],
    msPage: 0,
    selectedCharmSlot: 0,
    shatekiShotCount: 1,
    shatekiBombMode: false,
    bombCooldownTimer: null,
    bombArenaTimer: null,
    bombReturnScreen: 'shateki',
    cloneCompanyTimer: null,
    cloneCoTab: 'factory', // 'factory' | 'research'
    cloneCoReturnScreen: 'deck',
    selectedResearchNode: { key: 'efficiency', level: 1 },
    armedClearMoldLine: null,
    armedClearMoldTimer: null,
    pendingMoldPartId: null,
    lineMoldDrafts: {},
    sleeveDrafts: {},
    buffDrawerOpen: false,
    deleteSaveArmed: false,
    deleteSaveTimer: null,
    infoTipTimer: null,
    soundBeatTimer: null,
    ownedPage: 0,
    run: null,
    roundConfig: null,
    phase: 'ready', // 'ready' | 'running' | 'cooldown' | 'choosing' | 'over'
    stageChoices: [],
    shatekiMode: 'meta', // 'meta' | 'run' | 'ura_forced'
    forcedShatekiInFlight: false,
    rouletteAngle: 22.5,
    rouletteBuilt: false,
    swapContext: 'stage_choice', // 'stage_choice' | 'run_shateki'
    pendingSwapPartId: null,
    pendingSwapDiscards: new Set(),
    lastShatekiPrize: null,
    shatekiSessionLoot: [],
    shatekiSessionDuds: 0,
    shatekiRewardExitDest: null,
    elapsed: 0,
    lastFrameTs: 0,
    rafId: null,
    peekChargesLeft: 0,
    slowmoChargesLeft: 0,
    hasTriggeredJamSfx: false,
    hasTriggeredBlackoutSfx: false,
    hasTriggeredHandBlackoutSfx: false,
    hasTriggeredHalfFlash: false,
    hasTriggeredApproachBeep: false,
    lastHalfTickIdx: 0,
    lastWholeSecIdx: 0,
    activeEffects: {
      peekRemaining: 0,
      halfFlashRemaining: 0,
      slowmoRemaining: 0,
      realElapsed: 0,
    },
    titleRafId: null,
    toastTimer: null,
    crownTimers: { center: null, left: null, right: null },
    tempoTuneTimer: null,
    zoneScanTimer: null,
    watchDropAnim: { play: null, title: null },
    watchDropDir: 1,
    titleShatterAnim: null,
    uraGemCycleIdx: 0,
    titleOrbitReveal: 0,
    stageChoiceAnimTimers: [],
    stageGhosts: [], // signed deltas of this stage's previous stops
    animateDeckDeal: false,
    justPlacedSlotIdx: -1,
    forgerSelectedIds: [],
    activeStory: null,
    lastRunEnding: null,
    lastTappedCardEl: null,
    lastTappedCardRect: null,
    activePickedSourceEl: null,
    closeupEnterTimer: null,
    closeupFlipTimer: null,
  };

  function clearStageChoiceAnimTimers() {
    if (Array.isArray(state.stageChoiceAnimTimers)) {
      for (const tid of state.stageChoiceAnimTimers) clearTimeout(tid);
      state.stageChoiceAnimTimers = [];
    }
  }

  const $ = (id) => document.getElementById(id);

  function cardSpriteHtml(part, cls = 'px-icon-sm') {
    if (part && part.isForged) {
      const rawIngs =
        Array.isArray(part.ingredients) && part.ingredients.length >= 2
          ? part.ingredients.slice(0, 4)
          : ['ast_magnet', 'eco_discount'];
      const n = Math.min(4, Math.max(2, rawIngs.length));
      const shards = rawIngs
        .slice(0, n)
        .map(
          (pid, idx) =>
            `<img class="px-sprite forged-shard forged-shard--${idx}" src="assets/pixel/cards/${pid}.png" alt="" loading="lazy" />`
        )
        .join('');
      return `<span class="forged-chimera-sprite forged-chimera-sprite--n${n} ${cls}" title="${part.name}">${shards}<img class="px-sprite forged-stitch-img" src="assets/pixel/cards/forged_stitch_overlay.png" alt="" /></span>`;
    }
    return `<img class="px-sprite ${cls}" src="assets/pixel/cards/${part.id}.png" alt="${part.name}" loading="lazy" />`;
  }

  function getAllCatalogAndForgedParts(meta) {
    const forged =
      meta && Array.isArray(meta.forgedCards)
        ? meta.forgedCards.map((fc) => Data.PART_MAP[fc.id]).filter(Boolean)
        : [];
    return [...forged, ...Data.PARTS];
  }

  const SLEEVE_TAG_LABELS = {
    guard: '🛡 ガード',
    gold: '✨ ゴールド×2',
    gold_guard: '👑 金ガード×2',
    recycle: '♻ リサイクル',
  };

  function sleeveOverlayHtml(sleeveKey) {
    if (!sleeveKey || !SLEEVE_TAG_LABELS[sleeveKey]) return '';
    return `<span class="card-sleeve-overlay card-sleeve-overlay--${sleeveKey}" aria-hidden="true"></span><span class="card-sleeve-tag card-sleeve-tag--${sleeveKey}">${SLEEVE_TAG_LABELS[sleeveKey]}</span>`;
  }

  function getDeckCardSleeveKey(meta, partId) {
    if (!meta || !partId) return null;
    const priority = { gold_guard: 4, gold: 3, guard: 2 };
    let best = null;
    let bestScore = 0;
    if (Array.isArray(meta.deckSlots)) {
      for (const s of meta.deckSlots) {
        if (s && s.partId === partId && s.sleeve && (priority[s.sleeve] || 0) > bestScore) {
          best = s.sleeve;
          bestScore = priority[s.sleeve];
        }
      }
    }
    if (best) return best;
    if (Engine.isCardCloneUnlocked(meta) && Engine.getRecycleSleeveEntry(meta, partId)) {
      return 'recycle';
    }
    return null;
  }

  function charmSpriteHtml(charmOrTplId, cls = 'px-icon-sm') {
    const tplId = typeof charmOrTplId === 'string' ? charmOrTplId : charmOrTplId.templateId;
    return `<img class="px-sprite ${cls}" src="assets/pixel/charms/${tplId}.png" alt="リューズキャップ" loading="lazy" />`;
  }

  function shatekiEmblemHtml(cls = 'shateki-emblem-icon') {
    return `<img class="px-sprite ${cls}" src="assets/pixel/shateki_emblem.png" alt="" />`;
  }

  function uiIconHtml(name, cls = 'px-ui-icon') {
    return `<img class="px-sprite ${cls}" src="assets/pixel/icons/${name}.png" alt="" />`;
  }

  function ptIconHtml(cls = 'px-ui-icon px-ui-icon--xs') {
    return `<img class="px-sprite ${cls}" src="assets/pixel/icons/ui_coin.png" alt="PT" />`;
  }

  function curseSpriteHtml(curseOrId, cls = 'px-icon-sm') {
    const cid = typeof curseOrId === 'string' ? curseOrId : curseOrId.id;
    const alt = typeof curseOrId === 'string' ? 'デメリットカード' : curseOrId.name || 'デメリットカード';
    return `<img class="px-sprite ${cls}" src="assets/pixel/curses/${cid}.png" alt="${alt}" loading="lazy" />`;
  }

  function condIconHtml(cond, cls = 'px-ui-icon') {
    const id = typeof cond === 'string' ? cond : cond && cond.id;
    return uiIconHtml(`cond_${id || 'calm'}`, cls);
  }

  function gimmickIconHtml(gimmickOrId, cls = 'px-ui-icon') {
    const id = typeof gimmickOrId === 'string' ? gimmickOrId : gimmickOrId && gimmickOrId.id;
    const map = {
      big_point: 'gim_big_point',
      downer_param: 'gim_downer_param',
      one_wing: 'gim_one_wing',
      crazy_time: 'gim_crazy_time',
      naked: 'gim_naked',
      precision_trial: 'gim_precision',
      reverse_count: 'gim_countdown',
    };
    return uiIconHtml(map[id] || 'gim_precision', cls);
  }

  function crownCapWatchSpritePath(tplId, side) {
    if (!tplId) return `assets/pixel/stopwatch_crown_${side}.png`;
    return `assets/pixel/crown_caps/${tplId}_${side}.png?v=30`;
  }

  function gemSpriteHtml(gemOrId, cls = 'gem-sprite-sm') {
    const gid = typeof gemOrId === 'string' ? gemOrId : gemOrId.id;
    const alt = typeof gemOrId === 'string' ? 'ジェム' : gemOrId.name || 'ジェム';
    return `<img class="px-sprite ${cls}" src="assets/pixel/gems/${gid}.png" alt="${alt}" loading="lazy" />`;
  }

  function complicationSpriteHtml(compOrId, cls = 'comp-sprite-img') {
    const cid = typeof compOrId === 'string' ? compOrId : compOrId.id;
    const alt = typeof compOrId === 'string' ? '機構' : compOrId.name || '機構';
    return `<img class="px-sprite ${cls}" src="assets/pixel/complications/${cid}.png" alt="${alt}" loading="lazy" />`;
  }

  function formatMtgRules(text) {
    return String(text || '').replace(/(【[^】]+】)/g, (m) =>
      m === '【制約】' ? `<span class="mtg-kw--warn">${m}</span>` : `<span class="mtg-kw">${m}</span>`
    );
  }

  function renderResonanceBadges(targetEl, activeList, showInlineDesc = true) {
    if (!targetEl) return;
    if (!activeList || activeList.length === 0) {
      targetEl.style.display = 'none';
      targetEl.innerHTML = '';
      return;
    }
    targetEl.style.display = 'flex';
    targetEl.innerHTML = '';
    for (const arch of activeList) {
      const b = document.createElement('span');
      b.className = 'res-badge';
      b.style.setProperty('--res-color', arch.accent);
      b.innerHTML = showInlineDesc
        ? `${arch.mana}${arch.resonanceName}(${arch.count}) <span class="res-badge-detail">${arch.resonanceShort}</span>`
        : `${arch.mana}${arch.resonanceName}(${arch.count})`;
      const tip = (e) => {
        const tt = $('floating-tooltip');
        $('tt-name').textContent = `${arch.mana} ${arch.resonanceName}（${arch.name}）`;
        $('tt-rarity').textContent = `${arch.count}枚発動`;
        $('tt-rarity').style.color = arch.accent;
        $('tt-desc').textContent = arch.resonanceDesc;
        tt.classList.add('is-visible');
        moveTooltip(e);
      };
      b.addEventListener('mouseenter', tip);
      b.addEventListener('mousemove', moveTooltip);
      b.addEventListener('mouseleave', hideTooltip);
      b.addEventListener('click', (e) => {
        tip(e);
        setTimeout(hideTooltip, 2600);
      });
      targetEl.appendChild(b);
    }
  }

  // ==================== PERSISTENT META STORAGE & LOSSLESS DEBUG MODE ====================
  function loadNormalMeta() {
    try {
      const raw = localStorage.getItem(META_KEY);
      if (raw) return Engine.normalizeMeta(JSON.parse(raw));

      for (const oldKey of ['chrono_streak_meta_v4', 'chrono_streak_meta_v3', 'chrono_streak_meta_v2']) {
        const oldRaw = localStorage.getItem(oldKey);
        if (oldRaw) {
          const prev = JSON.parse(oldRaw);
          return Engine.normalizeMeta({
            points: (Number(prev.points) || 0) + 30,
            balls: (Number(prev.balls) || 0) + 2,
            freeTickets: prev.freeTickets || 0,
            totalShatekiHits: prev.totalShatekiHits || 0,
            totalShotsFired: prev.totalShotsFired || 0,
            stock: prev.stock || {},
            starterDeck: prev.starterDeck || [],
            bestStreak: prev.bestStreak,
            totalJust: prev.totalJust,
            bestErrorMs: prev.bestErrorMs,
            unlockedMilestones: prev.unlockedMilestones,
            unlockedParts: prev.unlockedParts,
          });
        }
      }
    } catch (_) {}
    return Engine.createDefaultMeta();
  }

  function loadMeta() {
    if (Engine.isDebugAllowed()) {
      try {
        if (localStorage.getItem(DEBUG_MODE_KEY) === '1') {
          state.debugMode = true;
          const dbgRaw = localStorage.getItem(DEBUG_META_KEY);
          if (dbgRaw) return Engine.normalizeMeta(JSON.parse(dbgRaw));
          return Engine.createDebugUnlockedMeta();
        }
      } catch (_) {}
    } else {
      try {
        localStorage.removeItem(DEBUG_MODE_KEY);
        localStorage.removeItem(DEBUG_META_KEY);
      } catch (_) {}
    }
    state.debugMode = false;
    return loadNormalMeta();
  }

  function saveMeta() {
    try {
      const key = state.debugMode ? DEBUG_META_KEY : META_KEY;
      localStorage.setItem(key, JSON.stringify(state.meta));
    } catch (_) {}
  }

  function toggleDebugMode() {
    if (!Engine.isDebugAllowed()) return;
    stopCloneCompanyTicker();
    stopBombCooldownTicker();
    stopBombArenaTicker();
    cancelTitleUraShatter();
    disarmClearMold();
    state.charmSynthMode = false;
    state.charmSynthSelection = [];
    state.shatekiBombMode = false;
    state.shatekiShotCount = 1;
    state.lineMoldDrafts = {};
    state.invTab = 'cards';
    state.cloneCoTab = 'factory';
    state.selectedResearchNode = null;
    state.forgerSelectedIds = [];

    if (!state.debugMode) {
      // Save real player meta safely to META_KEY first, then switch to isolated Debug Sandbox!
      saveMeta();
      state.debugMode = true;
      state.meta = Engine.createDebugUnlockedMeta();
      try {
        localStorage.setItem(DEBUG_MODE_KEY, '1');
        localStorage.setItem(DEBUG_META_KEY, JSON.stringify(state.meta));
      } catch (_) {}
      Audio.playModuleUnlock();
      renderTopHud();
      renderTitleScreen();
      showToast('🛠️ debug mode ON：全機能解放！（元のセーブは保護・C3連タップで復帰）');
    } else {
      // Restore original real save cleanly from META_KEY!
      state.debugMode = false;
      try {
        localStorage.removeItem(DEBUG_MODE_KEY);
        localStorage.removeItem(DEBUG_META_KEY);
      } catch (_) {}
      state.meta = loadNormalMeta();
      Audio.playUiClick();
      renderTopHud();
      renderTitleScreen();
      showToast('🔄 debug mode OFF：元の状態に戻しました');
    }
  }

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('is-shown');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove('is-shown'), Math.min(5000, Math.max(2400, msg.length * 70)));
  }

  function renderTopHud() {
    const m = state.meta;
    if (!m) return;
    $('hud-pt').textContent = String(m.points || 0);

    const inPlay = state.screen === 'play' && state.run;

    // Show ONLY relevant pills per screen so HUD stays calm!
    $('hud-balls-pill').style.display = !inPlay && (m.balls || 0) > 0 ? 'inline-flex' : 'none';
    $('hud-balls').textContent = String(m.balls || 0);

    $('hud-ticket-pill').style.display = !inPlay && m.freeTickets > 0 ? 'inline-flex' : 'none';
    $('hud-ticket').textContent = String(m.freeTickets || 0);

    $('hud-life-pill').style.display = inPlay ? 'inline-flex' : 'none';
    $('hud-streak-pill').style.display = inPlay ? 'inline-flex' : 'none';
    $('btn-home').style.display = inPlay ? 'inline-flex' : 'none';
    $('btn-stats').style.display = inPlay ? 'none' : 'inline-flex';

    if (inPlay) {
      $('hud-lives').textContent = String(state.run.lives);
      const req = Data.SHATEKI_CONFIG.streakForExtraLife || 7;
      const filled = Math.min(req, state.run.lifeStreak || 0);
      $('hud-life-pips').textContent =
        req <= 5 ? '●'.repeat(filled) + '○'.repeat(Math.max(0, req - filled)) : `${filled}/${req}`;
      $('hud-streak').textContent = String(state.run.streak);
      const rew = state.run.rewindCharges || 0;
      $('hud-rewind-wrap').style.display = rew > 0 ? 'inline-flex' : 'none';
      $('hud-rewind').textContent = String(rew);
    } else {
      $('hud-rewind-wrap').style.display = 'none';
    }
  }

  function getConsumedDeckCount(meta) {
    Engine.syncStarterDeckWithStock(meta);
    let consumed = 0;
    for (const s of meta.deckSlots) {
      if (!s.partId) continue;
      const def = s.sleeve ? Data.SLEEVE_TYPES[s.sleeve] : null;
      if (!def || def.consumesStock) consumed++;
    }
    return consumed;
  }

  function renderTitleScreen({ deferShatter = false } = {}) {
    const m = state.meta;
    Engine.syncStarterDeckWithStock(m);
    Engine.syncEquippedCharms(m);
    $('title-daily-meta').textContent = Daily.titleMeta(m);
    const usedSlots = Engine.getUsedStarterSlotCost(m);
    const slotLimit = Engine.getStarterSlotLimit(m);
    const totalStock = Engine.getTotalStockCount(m);
    const carried = m.starterDeck.length;
    const charmBonus = Engine.computeEquippedCharmBonuses(m);
    const initLives = Math.min(
      Data.SHATEKI_CONFIG.maxLives,
      Engine.getInitialLivesForMeta(m) + charmBonus.startLife
    );

    const dbgBadge = $('title-debug-badge');
    if (dbgBadge) dbgBadge.style.display = state.debugMode && Engine.isDebugAllowed() ? '' : 'none';
    const edBadge = $('title-edition-badge');
    if (edBadge) {
      const bcfg = Engine.getBuildConfig();
      if (bcfg.edition === 'demo') {
        edBadge.textContent = `TRIAL DEMO (〜STAGE ${bcfg.demoMaxStage || 5})`;
        edBadge.style.display = '';
      } else {
        edBadge.style.display = 'none';
      }
    }

    $('rec-streak').textContent = `${m.bestStreak || 0}連続`;
    $('rec-init-lives').textContent = `♥${initLives}`;
    $('rec-deck-status').textContent = `${usedSlots}/${slotLimit}枠`;
    const evBtn = $('btn-title-events-toggle');
    if (evBtn) {
      const evOn = Engine.areStoryEventsEnabled(m);
      evBtn.textContent = evOn ? 'イベント ON' : 'イベント OFF';
      evBtn.classList.toggle('is-off', !evOn);
      evBtn.setAttribute('aria-pressed', evOn ? 'true' : 'false');
    }

    const uraUnlocked = Engine.isUraUnlocked(m);
    if (!uraUnlocked && m.selectedMode === 'ura') {
      Engine.setSelectedMode(m, 'normal');
    }
    const isUra = uraUnlocked && m.selectedMode === 'ura';
    $('title-mode-switch').style.display = uraUnlocked ? 'grid' : 'none';
    $('btn-mode-normal').classList.toggle('is-active', !isUra);
    $('btn-mode-ura').classList.toggle('is-active', isUra);
    $('screen-title').classList.toggle('is-ura-mode', isUra);
    const titleShell = $('title-watch-shell');
    if (titleShell && !deferShatter) {
      titleShell.classList.toggle('is-glass-shattered', isUra);
      state.titleOrbitReveal = isUra ? 1 : 0;
    } else if (!isUra) {
      state.titleOrbitReveal = 0;
    }

    $('title-start-label').textContent = isUra ? '✦ 影刻へ挑む ✦' : '✦ 刻を刻む ✦';
    const subEl = $('title-start-sub');
    if (subEl) {
      subEl.textContent = isUra
        ? carried > 0
          ? `持込 ${usedSlots}枠 · SHATTERED`
          : 'SHATTERED CHRONO'
        : carried > 0
        ? `持込 ${usedSlots}枠`
        : 'WIND THE CHRONO';
    }

    const shatekiBtn = $('btn-open-shateki');
    const shatekiUnlocked = Engine.isShatekiShopUnlocked(m);
    if (shatekiBtn) shatekiBtn.style.display = shatekiUnlocked ? '' : 'none';
    const canShootOrBuy =
      Boolean(m.freeTitleRefresh) ||
      (m.balls || 0) > 0 ||
      (m.freeTickets || 0) > 0 ||
      (m.points || 0) >= Data.SHATEKI_CONFIG.ballSingleCost;
    shatekiBtn.classList.toggle('is-ready', shatekiUnlocked && canShootOrBuy);
    $('title-shateki-meta').innerHTML = m.freeTitleRefresh
      ? (m.balls || 0) > 0
        ? `無料入替 · ${m.balls}玉`
        : '無料入替OK'
      : (m.balls || 0) > 0
      ? `${uiIconHtml('ui_ball', 'px-ui-icon px-ui-icon--xs')}${m.balls}玉`
      : m.freeTickets > 0
      ? `${uiIconHtml('ui_ticket', 'px-ui-icon px-ui-icon--xs')}券×${m.freeTickets}`
      : `${ptIconHtml()}${m.points}PT`;

    $('title-deck-meta').textContent = `所持 ${totalStock + m.charmBox.length}`;

    // Title shortcuts for unlocked endgame dedicated forms (Card Cloning Company & 360° 3D Bomb Arena!)
    const titleCloneBtn = $('btn-title-clone-co');
    const forgerTabEl = $('btn-cc-tab-forger');
    if (forgerTabEl) {
      forgerTabEl.style.display = Engine.isForgerUnlocked(m) ? '' : 'none';
    }
    const cloneOpen = Engine.isCardCloneUnlocked(m);
    if (titleCloneBtn) {
      titleCloneBtn.style.display = cloneOpen ? '' : 'none';
      if (cloneOpen) {
        const inv = Engine.getFactoryInventorySummary(m);
        const rKeys = ['efficiency', 'slots', 'recycler', 'synthesizer'];
        if (Engine.isForgerRevealed(m)) rKeys.push('forger');
        const readyRes = rKeys.some((k) => {
          const inf = Engine.getCloneResearchInfo(m, k);
          return inf && !inf.hidden && inf.canAfford;
        });
        $('title-clone-meta').textContent = readyRes ? '研究可能' : `設置 ${inv.lines.placed}/${inv.lines.owned}`;
        titleCloneBtn.classList.toggle('is-ready', readyRes);
      }
    }
    const titleBombBtn = $('btn-title-bomb');
    const bStat = Engine.getBombShatekiStatus(m);
    if (titleBombBtn) {
      titleBombBtn.style.display = bStat.unlocked ? '' : 'none';
      if (bStat.unlocked) {
        $('title-bomb-meta').textContent = bStat.ready ? '準備OK' : Engine.formatCooldownMMSS(bStat.remainingSec);
        titleBombBtn.classList.toggle('is-ready', bStat.ready);
      }
    }
    const subCtaRow = document.querySelector('#screen-title .title-sub-cta-row');
    if (subCtaRow) {
      subCtaRow.classList.toggle('is-single', !shatekiUnlocked && !cloneOpen && !bStat.unlocked);
    }

    // Reflect equipped Crown Caps on the Title pocket watch too!
    const byUid = new Map((m.charmBox || []).map((c) => [c.uid, c]));
    const leftCap = m.equippedCharms && m.equippedCharms[0] ? byUid.get(m.equippedCharms[0].uid) : null;
    const rightCap = m.equippedCharms && m.equippedCharms[1] ? byUid.get(m.equippedCharms[1].uid) : null;
    const titleCrownL = $('title-crown-left');
    const titleCrownR = $('title-crown-right');
    if (titleCrownL) titleCrownL.src = crownCapWatchSpritePath(leftCap ? leftCap.templateId : null, 'left');
    if (titleCrownR) titleCrownR.src = crownCapWatchSpritePath(rightCap ? rightCap.templateId : null, 'right');

    // Reflect Perpetual Calendar on the Title pocket watch using real-world season, moonphase, date, and live time!
    renderTitlePerpetualCalendar(new Date());
  }

  function switchScreen(name) {
    if (state.screen === 'shateki' && name !== 'shateki') {
      state.shatekiBombMode = false;
      Shateki.setBombMode(false);
      stopBombCooldownTicker();
      Shateki.stop();
    }
    if (state.screen === 'bomb' && name !== 'bomb') {
      stopBombArenaTicker();
      if (BombArena) BombArena.close();
    }
    if (state.screen === 'clone-co' && name !== 'clone-co') {
      stopCloneCompanyTicker();
      disarmClearMold();
    }
    if (state.screen === 'play' && name !== 'play') {
      setBuffDrawerOpen(false);
      settleWatchDrop('play');
    }
    if (state.screen === 'title' && name !== 'title') {
      settleWatchDrop('title');
      cancelTitleUraShatter();
    }

    if (state.screen !== name && (name === 'shateki' || name === 'deck')) {
      if (state.screen === 'title' || state.screen === 'summary' || state.screen === 'play') {
        state.prevScreen = state.screen;
      }
    }

    state.screen = name;
    document.querySelectorAll('.screen').forEach((s) => s.classList.remove('is-active'));
    const target = $(`screen-${name}`);
    if (target) target.classList.add('is-active');

    renderTopHud();

    if (name === 'title') {
      const isUraActive = Engine.isUraUnlocked(state.meta) && state.meta.selectedMode === 'ura';
      startTitleClock();
      renderTitleScreen({ deferShatter: isUraActive });
      if (isUraActive) {
        triggerTitleUraShatter({ silent: false });
      } else {
        triggerWatchDropSwing('title', { light: true });
      }
    } else {
      stopTitleClock();
    }

    if (name === 'clone-co') {
      settleCloneCompanyAndNotify({ quiet: true });
      renderCloneCompanyView();
      syncCloneCompanyTicker();
    }

    if (name === 'bomb') {
      if (BombArena) BombArena.open(state.meta, { includeCharms: true });
      renderBombArenaUi();
      syncBombArenaTicker();
    }

    if (name === 'shateki') {
      renderShatekiUi();
      syncBombCooldownTicker();
      requestAnimationFrame(() => {
        if (state.screen === 'shateki') {
          Shateki.setShotCount(state.shatekiShotCount);
          Shateki.setBombMode(state.shatekiBombMode);
          Shateki.start(state.meta);
        }
      });
    }
    if (state.screen === 'deck' && name !== 'deck') {
      stopCloneCompanyTicker();
    }
    if (name === 'deck') {
      state.animateDeckDeal = true;
      Audio.playCardDeal(0);
      settleCloneCompanyAndNotify({ quiet: false });
      renderBoxScreen();
      syncCloneCompanyTicker();
    }
  }

  function openShateki(mode = 'meta') {
    clearPendingPhaseTimer();
    const isForced = mode === 'ura_forced' && Boolean(state.run) && state.run.mode === 'ura' && state.phase !== 'over';
    const isRun = !isForced && mode === 'run' && Boolean(state.run) && state.phase !== 'over';
    if (isRun && !Engine.isBonusShatekiUnlocked(state.meta)) {
      Audio.playUiClick();
      showToast('🔒 ボーナス射的は実績で解放されます！');
      return;
    }
    if (!isForced && !isRun && !Engine.isShatekiShopUnlocked(state.meta)) {
      Audio.playUiClick();
      showToast('🔒 STAGE 1をクリアすると射的場が解放されます');
      return;
    }
    state.shatekiMode = isForced ? 'ura_forced' : isRun ? 'run' : 'meta';
    state.shatekiBombMode = false;
    Shateki.setBombMode(false);
    state.forcedShatekiInFlight = false;
    state.lastShatekiPrize = null;
    state.shatekiSessionLoot = [];
    state.shatekiSessionDuds = 0;
    state.shatekiRewardExitDest = null;
    $('shateki-reward-modal').classList.remove('is-open');
    if (isForced) {
      const burstCount = Math.max(1, state.run.forcedShatekiBallsLeft || state.run.forcedShatekiTotalBalls || 3);
      state.shatekiShotCount = burstCount;
      state.phase = 'choosing';
    } else if (isRun && state.run.pendingInstantCards && state.run.pendingInstantCards.length > 0) {
      const pid = state.run.pendingInstantCards[0];
      const part = Data.PART_MAP[pid];
      if (part) {
        const stillNeedsSwap = !Engine.canFitCardInRun(state.run, part.id);
        state.lastShatekiPrize = {
          kind: 'instant_card',
          part,
          status: stillNeedsSwap ? 'needs_swap' : 'ready_equip',
          neededSlots: Engine.getCardSlotCost(part),
        };
      }
    }
    Shateki.setMode(state.shatekiMode);
    switchScreen('shateki');
    if (
      !isForced &&
      !isRun &&
      Engine.areStoryEventsEnabled(state.meta) &&
      !(state.meta.story && state.meta.story.seenShatekiUnlock) &&
      Data.STORY_SCENES &&
      Data.STORY_SCENES.shatekiUnlock
    ) {
      playShatekiUnlockScene();
    }
    if (isForced && state.run) {
      const balls = state.run.forcedShatekiBallsLeft || 0;
      showToast(`🌑 裏・強制射的（${balls}玉）`);
    }
  }

  function syncMidRunSkillCharges() {
    if (!state.run) return;
    const peekCfg = Engine.getPeekConfig(state.run);
    const slowCfg = Engine.getSlowmoConfig(state.run);
    if (peekCfg.unlocked && state.peekChargesLeft < peekCfg.charges) {
      state.peekChargesLeft = peekCfg.charges;
    }
    if (slowCfg.unlocked && state.slowmoChargesLeft < slowCfg.charges) {
      state.slowmoChargesLeft = slowCfg.charges;
    }
  }

  // ==================== PULL-BACK PACHINKO SHATEKI SCREEN (META + MID-RUN + URA FORCED) ====================
  function renderShatekiUi() {
    const m = state.meta;
    const cfg = Data.SHATEKI_CONFIG;
    const isForced = state.shatekiMode === 'ura_forced' && Boolean(state.run);
    const isRun = !isForced && state.shatekiMode === 'run' && Boolean(state.run);
    renderTopHud();

    if (isForced) {
      const left = Math.max(0, state.run.forcedShatekiBallsLeft || 0);
      const total = Math.max(left, state.run.forcedShatekiTotalBalls || left);
      state.shatekiShotCount = Math.max(1, left || total);
    } else if (!Engine.isSpreadModeUnlocked(m, state.shatekiShotCount)) {
      state.shatekiShotCount = 1;
    }
    Shateki.setShotCount(state.shatekiShotCount);

    $('screen-shateki').classList.toggle('is-run-mode', isRun || isForced);
    $('shateki-title').innerHTML = isForced
      ? `${shatekiEmblemHtml()}裏・強制射的`
      : isRun
      ? `${shatekiEmblemHtml()}ボーナス射的`
      : `${shatekiEmblemHtml()}射的場`;
    $('btn-shateki-back').style.display = isForced ? 'none' : 'inline-flex';
    $('btn-shateki-back').textContent = isRun ? '← プレイへ' : '← 戻る';
    $('btn-shateki-to-deck').style.display = isRun || isForced ? 'none' : 'inline-flex';
    $('btn-shateki-run-slots').style.display = isRun || isForced ? 'inline-flex' : 'none';
    $('shateki-run-banner').style.display = isRun ? 'flex' : 'none';
    $('shateki-shop-row').style.display = isForced ? 'none' : 'flex';
    $('shateki-forced-bar').style.display = isForced ? 'flex' : 'none';

    const budget = isRun ? Engine.getRunShatekiBudget(state.run, m) : null;
    if (isForced) {
      const left = Math.max(0, state.run.forcedShatekiBallsLeft || 0);
      const total = Math.max(left, state.run.forcedShatekiTotalBalls || left);
      const readyNext = left === 0 && !state.forcedShatekiInFlight;
      $('shateki-balls-pill').innerHTML = left > 0 ? `${uiIconHtml('ui_mode_ura', 'px-ui-icon px-ui-icon--xs')}一括 ${left}玉` : '✅ 発射完了';
      $('btn-shateki-run-slots').innerHTML = `${uiIconHtml('ui_cards', 'px-ui-icon px-ui-icon--xs')}${Engine.getRunUsedSlots(state.run)}/${Engine.getRunSlotCapacity(state.run)}枠`;
      $('shateki-forced-status').textContent = readyNext
        ? '✅ 一括発射完了！次の裏ステージへ進もう'
        : left === 0
        ? `💥 全${total}玉 一括発射中…着弾判定中！`
        : `強制射的：全${total}玉を一括発射！（デメリットカードはスリーブ無視！）`;
      $('btn-shateki-forced-next').style.display = readyNext ? 'inline-flex' : 'none';
    } else if (isRun) {
      $('shateki-balls-pill').textContent = `⚡ 削れる ${budget.spendable}点`;
      $('btn-shateki-run-slots').innerHTML = `${uiIconHtml('ui_cards', 'px-ui-icon px-ui-icon--xs')}${Engine.getRunUsedSlots(state.run)}/${Engine.getRunSlotCapacity(state.run)}枠`;
      const banner = $('shateki-run-banner');
      banner.classList.toggle('is-below-quota', !budget.isQuotaMet);
      const volleyTag = `第${budget.volleysTaken + 1}射目${budget.volleyMult > 1 ? `(×${budget.volleyMult})` : ''}`;
      $('shateki-run-banner-text').textContent = budget.stageQuotaBanked
        ? `${volleyTag} · クリア確定 (${budget.spendable}点)`
        : `${volleyTag} · ${budget.currentScore}/${budget.quota}点`;
      $('shateki-run-tries').textContent = budget.stageQuotaBanked ? '残0回(確定)' : `残${budget.triesLeft}回`;
    } else {
      $('shateki-balls-pill').innerHTML =
        (m.balls || 0) > 0
          ? `${uiIconHtml('ui_ball', 'px-ui-icon px-ui-icon--xs')}無料×${m.balls}`
          : `${ptIconHtml()}自動払い`;
    }

    const spreadIcons = { 1: '1発', 3: '3発', 5: '5発', 10: '10発' };
    const spreadBtns = [
      { count: 1, btn: $('btn-spread-1'), titleEl: null, costEl: $('spread-cost-1') },
      { count: 3, btn: $('btn-spread-3'), titleEl: $('spread-title-3'), costEl: $('spread-cost-3') },
      { count: 5, btn: $('btn-spread-5'), titleEl: $('spread-title-5'), costEl: $('spread-cost-5') },
      { count: 10, btn: $('btn-spread-10'), titleEl: $('spread-title-10'), costEl: $('spread-cost-10') },
    ];

    if (!isForced) {
      for (const item of spreadBtns) {
        const info = isRun
          ? Engine.getRunShatekiShotCost(state.run, m, item.count)
          : Engine.getShotAutoPayCost(m, item.count);
        // Hide locked 3/5/10 spread modes completely until unlocked!
        if (item.count > 1) {
          item.btn.style.display = info.unlocked ? '' : 'none';
        }
        const isActive = !state.shatekiBombMode && info.unlocked && state.shatekiShotCount === item.count;
        item.btn.classList.toggle('is-active', isActive);
        item.btn.classList.toggle('is-locked', !info.unlocked);
        item.btn.classList.toggle('is-cant-afford', info.unlocked && !info.canAfford);

        if (info.unlocked) {
          if (item.titleEl) {
            item.titleEl.innerHTML = `${uiIconHtml('ui_ball', 'px-ui-icon px-ui-icon--xs')}${spreadIcons[item.count]}`;
          }
          if (isRun) {
            item.costEl.textContent = `-${info.scoreCost}点`;
            item.costEl.style.color = info.canAfford ? (info.wouldDropBelowQuota ? '#fb923c' : '#fde047') : '#fda4af';
          } else if (info.ptCost === 0) {
            item.costEl.textContent = '無料';
            item.costEl.style.color = '#86efac';
          } else if (info.freeBallsUsed > 0) {
            item.costEl.innerHTML = `${ptIconHtml()}${info.ptCost}PT`;
            item.costEl.style.color = '#00e5ff';
          } else {
            item.costEl.innerHTML = `${ptIconHtml()}${info.ptCost}PT`;
            item.costEl.style.color = info.canAfford ? '#ffb800' : '#fda4af';
          }
        }
      }

      // 360-degree Clockwork Bomb button (unlocked by secret achievement 爆破技師; 5-min real-time cooldown!)
      const bombBtn = $('btn-shateki-bomb');
      const bombStatusEl = $('shateki-bomb-status');
      if (bombBtn && bombStatusEl) {
        const bStatus = Engine.getBombShatekiStatus(m);
        if (bStatus.unlocked) {
          bombBtn.style.display = '';
          if (!bStatus.ready && state.shatekiBombMode) {
            state.shatekiBombMode = false;
            Shateki.setBombMode(false);
          }
          bombBtn.classList.toggle('is-active', state.shatekiBombMode && bStatus.ready);
          bombBtn.classList.toggle('is-ready', bStatus.ready);
          bombBtn.classList.toggle('is-cooling', !bStatus.ready);
          bombStatusEl.textContent = bStatus.ready ? '準備OK!' : Engine.formatCooldownMMSS(bStatus.remainingSec);
          bombStatusEl.style.color = bStatus.ready ? '#fde047' : '#cbd5e1';
        } else {
          bombBtn.style.display = 'none';
        }
      }
    }

    const ticketBtn = $('btn-redeem-ticket');
    if (!isRun && !isForced && (m.freeTickets || 0) > 0) {
      ticketBtn.style.display = 'flex';
      $('shateki-ticket-count').textContent = String(m.freeTickets);
    } else {
      ticketBtn.style.display = 'none';
    }

    if (!isForced) {
      const metaRefreshCost = Engine.getMetaRefreshShelfCost(m);
      const isFreeTitleRefresh = !isRun && Boolean(m.freeTitleRefresh);
      const canRefresh = isRun ? budget.spendable >= budget.refreshCost : isFreeTitleRefresh || (m.points || 0) >= metaRefreshCost;
      const refreshBtn = $('btn-refresh-shelves');
      $('shateki-refresh-price').innerHTML = isRun
        ? `${budget.refreshCost}点`
        : isFreeTitleRefresh
        ? '無料'
        : `${ptIconHtml()}${metaRefreshCost}PT`;
      refreshBtn.classList.toggle('is-free-refresh', isFreeTitleRefresh);
      refreshBtn.disabled = !canRefresh;
    }

    // Show prize bar ONLY after hitting something so booth has maximum height & zero idle clutter!
    const prizeBar = $('shateki-prize-bar');
    const prizeEl = $('shateki-last-prize');
    const equipBtn = $('btn-shateki-quick-equip');
    const rewardBtn = $('btn-shateki-open-rewards');
    const last = state.lastShatekiPrize;
    const lootTotal = state.shatekiSessionLoot.length;
    if (rewardBtn) {
      rewardBtn.style.display = lootTotal > 0 ? 'inline-flex' : 'none';
      rewardBtn.textContent = `🎁 獲得(${lootTotal})`;
    }

    if (!last) {
      prizeBar.style.display = 'none';
    } else if (last.kind === 'dud') {
      prizeBar.style.display = 'flex';
      if (last.clue) {
        prizeEl.innerHTML = `<span style="color:#fde68a;">📝</span> <strong style="color:#fde68a;">「${last.clue.text}」</strong> <span style="color:#cbd5e1;font-size:10px;">ハズレ板の落書き</span>`;
      } else {
        prizeEl.innerHTML = `<span style="color:#a89f97;">✕</span> <strong style="color:#cbd5e1;">ハズレ…</strong> <span style="color:#a89f97;font-size:10px;">スカ！ 何も手に入らなかった</span>`;
      }
      equipBtn.disabled = true;
      equipBtn.classList.add('is-done');
      equipBtn.textContent = last.clue ? '📝 落書き' : '✕ ハズレ';
    } else if (last.kind === 'demerit') {
      prizeBar.style.display = 'flex';
      const cu = last.curse;
      prizeEl.innerHTML = `<span style="font-size:15px;">${cu.icon}</span> <strong style="color:#fda4af;">💀【デメリットカード取得】${cu.name} Lv.${last.newLv}</strong> <span style="color:#fecdd3;font-size:10px;">${cu.shortDesc}</span>`;
      equipBtn.disabled = true;
      equipBtn.classList.add('is-done');
      equipBtn.textContent = '💀 強制取得';
    } else if (last.kind === 'instant_charm') {
      prizeBar.style.display = 'flex';
      const ch = last.charm;
      const rar = Data.RARITY[ch.rarity];
      const statsText = ch.stats.map(Engine.formatCharmStat).join('・');
      prizeEl.innerHTML = `${charmSpriteHtml(ch, 'px-icon-xs')} <strong style="color:${rar.color};">⚡[${rar.label}] ${ch.name}</strong> <span style="color:#a5f3fc;font-size:10px;">${statsText}</span>`;
      equipBtn.disabled = true;
      equipBtn.classList.add('is-done');
      equipBtn.textContent = '✓ 即装着済';
    } else if (last.kind === 'instant_card') {
      prizeBar.style.display = 'flex';
      const p = last.part;
      const rar = Data.RARITY[p.rarity];
      const cost = Engine.getCardSlotCost(p);
      if (last.status === 'needs_swap' || last.status === 'ready_equip') {
        const isEq = Boolean(state.run && (state.run.parts[p.id] || 0) > 0);
        const fitsNow = Boolean(state.run && (Engine.canFitCardInRun(state.run, p.id) || Engine.getPartLevel(state.run, p.id) >= p.maxLv));
        prizeEl.innerHTML = `${cardSpriteHtml(p, 'px-icon-xs')} ${
          isEq ? '<span class="equip-e-inline" title="装備中">E</span>' : ''
        }<strong style="color:${rar.color};">⚡[${rar.label}·${cost}枠] ${p.name}</strong> <span style="color:${
          fitsNow ? '#86efac' : '#fda4af'
        };font-size:10px;">${fitsNow ? '空き枠に装備OK' : '満枠(入替で装備)'}</span>`;
        equipBtn.disabled = false;
        equipBtn.classList.remove('is-done');
        equipBtn.textContent = fitsNow ? '⚡ 装備する' : '🔄 入替装備';
      } else if (last.status === 'max_bonus') {
        prizeEl.innerHTML = `${cardSpriteHtml(p, 'px-icon-xs')} <span class="equip-e-inline" title="装備中">E</span><strong style="color:${rar.color};">💎 ${p.name} MAX還元</strong> <span style="color:#a5f3fc;font-size:10px;">+${last.refundScore}点 & 水色♥+1</span>`;
        equipBtn.disabled = true;
        equipBtn.classList.add('is-done');
        equipBtn.textContent = '✓ 還元済';
      } else {
        prizeEl.innerHTML = `${cardSpriteHtml(p, 'px-icon-xs')} <span class="equip-e-inline" title="装備中">E</span><strong style="color:${rar.color};">⚡[${rar.label}·${cost}枠] ${p.name}</strong> <span class="stock-badge">Lv.${last.newLv}</span>`;
        equipBtn.disabled = true;
        equipBtn.classList.add('is-done');
        equipBtn.textContent = '✓ 即装備済';
      }
    } else if (last.kind === 'charm') {
      prizeBar.style.display = 'flex';
      const ch = last.charm;
      const rar = Data.RARITY[ch.rarity];
      const statsText = ch.stats.map(Engine.formatCharmStat).join('・');
      const isEquipped = m.equippedCharms.some((e) => e.uid === ch.uid);
      const canEquip = !isEquipped && m.equippedCharms.length < Engine.getMaxEquippedCharms(m);

      prizeEl.innerHTML = `${charmSpriteHtml(ch, 'px-icon-xs')} <strong style="color:${rar.color};">[${rar.label}] ${ch.name}</strong> <span style="color:#a5f3fc;font-size:10px;">${statsText}</span>`;
      equipBtn.disabled = isEquipped;
      equipBtn.classList.toggle('is-done', isEquipped);
      equipBtn.textContent = isEquipped ? '✓ 装着済' : canEquip ? '👑 装着' : '👑 装備へ';
    } else {
      prizeBar.style.display = 'flex';
      const p = last.part;
      const rar = Data.RARITY[p.rarity];
      const stockCnt = Engine.getStockCount(m, p.id);
      const eqCnt = Engine.getEquippedCountInDeck(m, p.id);
      const cd = Engine.getCardCooldownRemaining(m, p.id);
      const hasEmptyGG = Engine.hasEmptyGoldGuardSlot(m);
      const cost = Engine.getCardSlotCost(p);
      const usedCost = Engine.getUsedStarterSlotCost(m);
      const baseCap = cfg.baseStarterSlots || 3;
      const hasUr = Engine.isStarterUsingUrCharmSlot(m);
      const maxCharms = cfg.maxEquippedCharms || 2;
      const fitsStarter =
        p.rarity === 'UR'
          ? usedCost === 0 && (m.equippedCharms || []).length < maxCharms
          : !hasUr && usedCost + cost <= baseCap;
      const blockedByCd = cd > 0 && !hasEmptyGG;
      const canEquip = !blockedByCd && stockCnt > eqCnt && eqCnt < p.maxLv && fitsStarter;

      prizeEl.innerHTML = `${cardSpriteHtml(p, 'px-icon-xs')} ${
        eqCnt > 0 ? '<span class="equip-e-inline" title="初期枠に装備中">E</span>' : ''
      }<strong style="color:${rar.color};">[${rar.label}·${cost}枠] ${p.name}</strong> <span class="stock-badge">×${stockCnt}</span>${
        cd > 0 ? ` <span class="stock-badge" style="color:#93c5fd;border-color:#60a5fa;">⏳${cd}戦</span>` : ''
      }`;
      equipBtn.disabled = blockedByCd || (eqCnt > 0 && !canEquip);
      equipBtn.classList.toggle('is-done', blockedByCd || (eqCnt > 0 && !canEquip));
      equipBtn.textContent = blockedByCd
        ? `⏳ 休憩(${cd}戦)`
        : canEquip
        ? cd > 0
          ? '👑 金ガードへ'
          : `🎒 セット(${cost}枠)`
        : eqCnt > 0
        ? '✓ セット済'
        : p.rarity === 'UR' && (m.equippedCharms || []).length >= maxCharms
        ? '要キャップ空枠'
        : '枠不足';
    }
  }

  function stopBombCooldownTicker() {
    if (state.bombCooldownTimer) {
      clearInterval(state.bombCooldownTimer);
      state.bombCooldownTimer = null;
    }
  }

  function syncBombCooldownTicker() {
    stopBombCooldownTicker();
    if (state.screen !== 'shateki' || state.shatekiMode === 'ura_forced') return;
    const status = Engine.getBombShatekiStatus(state.meta);
    if (!status.unlocked || status.ready) return;
    state.bombCooldownTimer = setInterval(() => {
      if (state.screen !== 'shateki') {
        stopBombCooldownTicker();
        return;
      }
      renderShatekiUi();
      const nowStatus = Engine.getBombShatekiStatus(state.meta);
      if (nowStatus.ready) {
        stopBombCooldownTicker();
        showToast('💣 360°ボム射的の準備が完了しました！');
      }
    }, 1000);
  }

  function stopBombArenaTicker() {
    if (state.bombArenaTimer) {
      clearInterval(state.bombArenaTimer);
      state.bombArenaTimer = null;
    }
  }

  function renderBombArenaUi() {
    if (!state.meta) return;
    const status = Engine.getBombShatekiStatus(state.meta);
    const cdPill = $('bomb-arena-cd-pill');
    const throwBtn = $('btn-bomb-throw');
    const throwLbl = $('btn-bomb-throw-label');
    const inFlight = BombArena && BombArena.flightBomb;

    if (cdPill) {
      cdPill.textContent = status.ready ? '準備OK!' : `あと ${Engine.formatCooldownMMSS(status.remainingSec)}`;
      cdPill.classList.toggle('is-ready', status.ready);
    }
    if (throwBtn && throwLbl) {
      throwBtn.disabled = !status.ready || Boolean(inFlight);
      throwLbl.textContent = inFlight
        ? '投擲中… 着弾で即爆破！'
        : status.ready
        ? 'ボムを投擲！（着弾即爆破）'
        : `⏳ クールタイム中（あと ${Engine.formatCooldownMMSS(status.remainingSec)}）`;
    }
    const shufBtn = $('btn-bomb-shuffle');
    if (shufBtn) {
      const refCost = Engine.getMetaRefreshShelfCost(state.meta);
      shufBtn.textContent = refCost === 0 ? '🔄 無料入替' : `🔄 入替(${refCost}PT)`;
      shufBtn.disabled = Boolean(inFlight) || (state.meta.points || 0) < refCost;
    }
  }

  function syncBombArenaTicker() {
    stopBombArenaTicker();
    if (state.screen !== 'bomb') return;
    const status = Engine.getBombShatekiStatus(state.meta);
    if (!status.unlocked || status.ready) return;
    state.bombArenaTimer = setInterval(() => {
      if (state.screen !== 'bomb') {
        stopBombArenaTicker();
        return;
      }
      renderBombArenaUi();
      const nowStat = Engine.getBombShatekiStatus(state.meta);
      if (nowStat.ready) {
        stopBombArenaTicker();
        showToast('💣 360°ボムの準備が完了しました！');
      }
    }, 1000);
  }

  function openBombArenaScreen(returnScreen = 'shateki') {
    const status = Engine.getBombShatekiStatus(state.meta);
    if (!status.unlocked) {
      Audio.playUiClick();
      showToast('🔒 実績「爆破技師」を解除すると使えます');
      return;
    }
    state.bombReturnScreen = returnScreen;
    Audio.playUiClick();
    switchScreen('bomb');
  }

  function handleBombArenaDetonate({ items = [], dudCount = 0, dudClue = null } = {}) {
    state.shatekiSessionLoot = [];
    state.shatekiSessionDuds = dudCount;
    const prevHits = state.meta.totalShatekiHits || 0;
    let lastAwarded = null;
    for (const item of items) {
      if (item.kind === 'charm' && item.charm) {
        const ch = Engine.awardShatekiCharm(state.meta, item.charm);
        const entry = { kind: 'charm', charm: ch, rarity: ch.rarity };
        state.shatekiSessionLoot.push(entry);
        lastAwarded = entry;
      } else if (item.kind === 'card' && item.partId) {
        const res = Engine.awardShatekiPrize(state.meta, item.partId);
        if (res && res.part) {
          const entry = { kind: 'card', part: res.part, rarity: res.part.rarity, newStock: res.newStock };
          state.shatekiSessionLoot.push(entry);
          lastAwarded = entry;
        }
      }
    }
    if (lastAwarded) state.lastShatekiPrize = lastAwarded;
    settleCloneCompanyAndNotify({ quiet: true });
    checkLiveShatekiUnlocks(null, prevHits);
    saveMeta();
    renderTopHud();
    renderBombArenaUi();
    syncBombArenaTicker();
    if (dudClue) {
      showToast(`📝 爆風の中から落書き発見「${dudClue.text}」`);
    }
    setTimeout(() => {
      if (state.screen !== 'bomb') return;
      if (state.shatekiSessionLoot.length > 0) {
        Audio.playModuleUnlock();
        openShatekiRewardModal(null);
      } else {
        showToast('💥 着弾爆破！今回は景品に届かなかった… 次回は的の密集地帯を狙おう！');
      }
    }, 520);
  }

  function toggleShatekiBombMode() {
    if (state.shatekiMode === 'ura_forced') return;
    openBombArenaScreen('shateki');
  }

  function handleShatekiFireBomb() {
    const res = Engine.consumeBombShatekiShot(state.meta);
    if (!res.ok) {
      Audio.playUiClick();
      showToast(res.message || 'ボムを投げられません');
      state.shatekiBombMode = false;
      Shateki.setBombMode(false);
      renderShatekiUi();
      return false;
    }
    state.shatekiBombMode = false;
    saveMeta();
    renderShatekiUi();
    syncBombCooldownTicker();
    return true;
  }

  function selectShatekiSpread(count) {
    const mode = Engine.getSpreadMode(count);
    if (!Engine.isSpreadModeUnlocked(state.meta, mode.count)) {
      Audio.playUiClick();
      showToast(`🔒 ${mode.label}は「${mode.unlockText}」で解放！`);
      return;
    }
    state.shatekiBombMode = false;
    Shateki.setBombMode(false);
    state.shatekiShotCount = mode.count;
    Shateki.setShotCount(mode.count);
    Audio.playUiClick();
    renderShatekiUi();
    if (mode.count > 1) {
      if (state.shatekiMode === 'run' && state.run) {
        const info = Engine.getRunShatekiShotCost(state.run, state.meta, mode.count);
        showToast(`💥 ${mode.label}（スコア -${info.scoreCost}点）`);
      } else {
        const info = Engine.getShotAutoPayCost(state.meta, mode.count);
        showToast(`💥 ${mode.label}（${info.ptCost === 0 ? '無料玉を優先使用' : `自動 ${info.ptCost}PT`}）`);
      }
    }
  }

  function handleRedeemTicket() {
    if (state.shatekiMode === 'run' || state.shatekiMode === 'ura_forced') return;
    const res = Engine.redeemFreeBallTicket(state.meta);
    if (!res.ok) return;
    Audio.playModuleUnlock();
    saveMeta();
    renderShatekiUi();
    showToast(`🎁 無料玉 +${res.added}発（射的時に優先消費）`);
  }

  function handleRefreshShelves() {
    if (state.shatekiMode === 'ura_forced') return;
    if (state.shatekiMode === 'run' && state.run) {
      const res = Engine.refreshRunShatekiShelves(state.run);
      if (!res.ok) {
        showToast(`スコア不足（必要 ${res.cost}点 / 削れる ${res.spendable}点）`);
        return;
      }
      Audio.playUiClick();
      Shateki.refreshShelves(state.meta);
      renderShatekiUi();
      showToast(`🔄 棚を入れ替え！（スコア -${res.costPaid}点 → ${res.stageScore}点）`);
      return;
    }
    const res = Engine.refreshMetaShatekiShelf(state.meta);
    if (!res.ok) {
      showToast(`PT不足（${res.cost}PT）`);
      return;
    }
    Audio.playUiClick();
    saveMeta();
    Shateki.refreshShelves(state.meta);
    renderShatekiUi();
    if (res.free) {
      showToast('🔄 ラン特典で棚を無料入替しました！');
    }
  }

  function handleShatekiFireShot(count) {
    if (state.shatekiMode === 'ura_forced' && state.run) {
      const res = Engine.consumeForcedShatekiBall(state.run, 'all');
      if (!res.ok) {
        Audio.playUiClick();
        return false;
      }
      state.forcedShatekiInFlight = true;
      renderShatekiUi();
      return true;
    }

    if (state.shatekiMode === 'run' && state.run) {
      const res = Engine.payAndConsumeRunShatekiShot(state.run, state.meta, count);
      if (!res.ok) {
        Audio.playUiClick();
        if (res.reason === 'bonus_locked') {
          showToast('🔒 ボーナス射的は実績で解放！');
        } else if (res.reason === 'locked') {
          showToast(`🔒 ${res.mode.label}は「${res.mode.unlockText}」で解放！`);
        } else {
          showToast(`⚡ 削れるスコア不足（必要 ${res.scoreCost}点 / 現在 ${res.spendable}点）`);
        }
        return false;
      }
      const newly = Engine.evaluateUnlocks(state.run, state.meta);
      saveMeta();
      renderShatekiUi();
      if (newly.length > 0) {
        Audio.playModuleUnlock();
        if (!Array.isArray(state.run.runUnlockedMilestones)) state.run.runUnlockedMilestones = [];
        for (const ms of newly) state.run.runUnlockedMilestones.push(ms);
        showToast(`🎉 実績解放：${newly.map((x) => x.title).join(' / ')}`);
      } else if (res.droppedBelowQuota) {
        showToast(`⚠️ ノルマ未満 (${res.stageScore}/${res.stageQuota}点) — プレイに戻って取り返そう！`);
      }
      return true;
    }

    const res = Engine.payAndConsumeShot(state.meta, count);
    if (!res.ok) {
      Audio.playUiClick();
      if (res.reason === 'locked') {
        showToast(`🔒 ${res.mode.label}は「${res.mode.unlockText}」で解放！`);
      } else {
        showToast(`PT不足（必要 ${res.ptCost}PT）— ゲームで稼ごう！`);
      }
      return false;
    }
    saveMeta();
    renderShatekiUi();
    return true;
  }

  function checkLiveShatekiUnlocks(fallbackToast, prevHits = 0) {
    const dummyRun = state.run || {
      maxStreak: 0,
      streak: 0,
      stats: { bestError: null, justCount: 0, maxBlindStreak: 0 },
    };
    const newly = Engine.evaluateUnlocks(dummyRun, state.meta);
    const curHits = state.meta.totalShatekiHits || 0;
    const newSpreads = Data.SHATEKI_CONFIG.spreadModes.filter(
      (sm) => sm.unlockHits > 0 && prevHits < sm.unlockHits && curHits >= sm.unlockHits
    );

    if (newly.length > 0 || newSpreads.length > 0) {
      Audio.playModuleUnlock();
      const labels = [
        ...newly.map((x) => x.title),
        ...newSpreads.map((s) => `射的「${s.label}」`),
      ];
      showToast(`🎉 解放：${labels.join(' / ')}`);
    } else if (fallbackToast) {
      showToast(fallbackToast);
    }
  }

  function handleShatekiHitCard(part) {
    if ((state.shatekiMode === 'run' || state.shatekiMode === 'ura_forced') && state.run) {
      const awarded = Engine.awardInstantRunCard(state.run, part.id);
      if (!awarded || !awarded.ok) return;
      syncMidRunSkillCharges();
      const entry = { kind: 'instant_card', part, ...awarded };
      state.lastShatekiPrize = entry;
      state.shatekiSessionLoot.push(entry);
      if (awarded.status === 'equipped') {
        showToast(`🃏 ${part.name}`);
      } else if (awarded.status === 'max_bonus') {
        showToast(`💎 ${part.name} MAX還元`);
      } else {
        showToast(`🔄 ${part.name}（枠超過）`);
      }
      renderShatekiUi();
      requestAnimationFrame(() => Shateki.resize());
      return;
    }

    const prevHits = state.meta.totalShatekiHits || 0;
    const awarded = Engine.awardShatekiPrize(state.meta, part.id);
    if (!awarded) return;
    const entry = { kind: 'card', part, newStock: awarded.newStock };
    state.lastShatekiPrize = entry;
    state.shatekiSessionLoot.push(entry);
    const autoRecycled = settleCloneCompanyAndNotify({ quiet: false });
    if (!autoRecycled) {
      checkLiveShatekiUnlocks(`🃏 ${part.name}`, prevHits);
    } else {
      checkLiveShatekiUnlocks(null, prevHits);
    }
    saveMeta();
    renderShatekiUi();
    requestAnimationFrame(() => Shateki.resize());
  }

  function handleShatekiHitDemerit(curse) {
    if (!state.run || !curse) return;
    const awarded = Engine.awardDemeritRunCard(state.run, curse.id);
    if (!awarded || !awarded.ok) return;
    const entry = { kind: 'demerit', curse: awarded.curse, newLv: awarded.newLv };
    state.lastShatekiPrize = entry;
    state.shatekiSessionLoot.push(entry);
    showToast(`💀 ${awarded.curse.name} Lv.${awarded.newLv}`);
    renderShatekiUi();
    requestAnimationFrame(() => Shateki.resize());
  }

  function handleForcedBallsSettled() {
    state.forcedShatekiInFlight = false;
    if (state.screen === 'shateki' && state.shatekiMode === 'ura_forced') {
      renderShatekiUi();
      openShatekiRewardModal('ura_next');
    }
  }

  function handleForcedShatekiNext() {
    if (!state.run || state.shatekiMode !== 'ura_forced') return;
    if ((state.run.forcedShatekiBallsLeft || 0) > 0 || state.forcedShatekiInFlight) return;
    Audio.playUiClick();
    state.run.pendingInstantCards = [];
    $('shateki-reward-modal').classList.remove('is-open');
    closeSwapModal();
    switchScreen('play');
    transitionToNextStageWithStory();
  }

  function handleShatekiHitDud(_rowIdx, clue = null) {
    state.shatekiSessionDuds += 1;
    state.lastShatekiPrize = { kind: 'dud', clue: clue || null };
    if (clue && clue.text) {
      showToast(`📝 ハズレ板の落書き「${clue.text}」`);
    }
    renderShatekiUi();
  }

  function handleShatekiHitCharm(charmTemplate, rarity, rowIdx) {
    if (state.shatekiMode === 'run' && state.run) {
      // Mid-run Bonus Shateki is cards-only; guard against any stale charm target
      return;
    }

    const prevHits = state.meta.totalShatekiHits || 0;
    const charm = Engine.awardShatekiCharm(state.meta, {
      templateId: charmTemplate.id,
      rarity,
      shelfRow: rowIdx,
    });
    const entry = { kind: 'charm', charm };
    state.lastShatekiPrize = entry;
    state.shatekiSessionLoot.push(entry);
    checkLiveShatekiUnlocks(`👑 ${charm.name}`, prevHits);
    saveMeta();
    renderShatekiUi();
    requestAnimationFrame(() => Shateki.resize());
  }

  // ==================== SHATEKI SESSION REWARDS RESULT MODAL ====================
  function openShatekiRewardModal(exitDest = null) {
    state.shatekiRewardExitDest = exitDest;
    renderShatekiRewardModal();
    $('shateki-reward-modal').classList.add('is-open');
  }

  function closeShatekiRewardModal(executeExit = false) {
    $('shateki-reward-modal').classList.remove('is-open');
    const dest = state.shatekiRewardExitDest;
    state.shatekiRewardExitDest = null;
    if (!executeExit || !dest) return;

    state.shatekiSessionLoot = [];
    state.shatekiSessionDuds = 0;

    if (dest === 'ura_next') {
      handleForcedShatekiNext();
    } else if (dest === 'deck') {
      state.boxMode = 'loadout';
      state.invTab = state.lastShatekiPrize && state.lastShatekiPrize.kind === 'charm' ? 'caps' : 'cards';
      state.deckTab = Engine.getTotalStockCount(state.meta) > 0 ? 'stock' : 'all';
      state.deckPage = 0;
      state.charmPage = 0;
      switchScreen('deck');
    } else if (dest === 'back') {
      const back = state.shatekiMode === 'run' && state.run && state.phase !== 'over' ? 'play' : 'title';
      switchScreen(back);
      if (back === 'play') renderPlayUi(true);
    }
  }

  function renderShatekiRewardModal() {
    const loot = state.shatekiSessionLoot || [];
    const duds = state.shatekiSessionDuds || 0;
    const isForced = state.shatekiMode === 'ura_forced';
    const isRun = state.shatekiMode === 'run';

    $('shateki-reward-title').textContent = isForced
      ? '🌑 裏・強制射的 獲得リザルト'
      : isRun
      ? '⚡ ボーナス射的 獲得リザルト'
      : '🎁 射的 獲得リザルト';

    const meritCount = loot.filter((x) => x.kind !== 'demerit').length;
    const curseCount = loot.filter((x) => x.kind === 'demerit').length;
    const sumParts = [`獲得 ${meritCount}件`];
    if (curseCount > 0) sumParts.push(`💀 デメリット ${curseCount}枚`);
    if (duds > 0) sumParts.push(`✕ ハズレ ${duds}回`);
    $('shateki-reward-summary').textContent = sumParts.join(' ／ ');

    const okBtn = $('btn-shateki-reward-ok');
    if (state.shatekiRewardExitDest === 'ura_next') {
      okBtn.textContent = '▶ 次ステージへ進む';
    } else if (state.shatekiRewardExitDest === 'deck') {
      okBtn.textContent = '⚙ 装備画面へ進む';
    } else if (state.shatekiRewardExitDest === 'back') {
      okBtn.textContent = isRun ? '✓ 確認してプレイへ戻る' : '✓ 確認して戻る';
    } else {
      okBtn.textContent = '✓ 確認して閉じる';
    }

    const listEl = $('shateki-reward-list');
    listEl.innerHTML = '';

    if (loot.length === 0) {
      listEl.innerHTML = `<div class="shateki-reward-empty">${
        duds > 0 ? `ハズレ ${duds}回… 今回は景品なし！` : 'まだ獲得した景品はありません'
      }</div>`;
      return;
    }

    const m = state.meta;
    for (const item of loot) {
      const row = document.createElement('div');
      if (item.kind === 'demerit' && item.curse) {
        row.className = 'shateki-reward-item is-demerit';
        row.innerHTML = `
          <div class="sr-icon">${curseSpriteHtml(item.curse, 'px-icon-sm')}</div>
          <div class="sr-info">
            <div class="sr-head">
              <span class="sr-badge sr-badge--curse">デメリット</span>
              <strong class="sr-name">${item.curse.name} Lv.${item.newLv}</strong>
            </div>
            <div class="sr-desc">${item.curse.shortDesc}</div>
          </div>
          <span class="sr-tag sr-tag--curse">強制取得</span>
        `;
      } else if (item.kind === 'charm' && item.charm) {
        const ch = item.charm;
        const rar = Data.RARITY[ch.rarity];
        const isEq = (m.equippedCharms || []).some((e) => e.uid === ch.uid);
        row.className = `shateki-reward-item`;
        row.style.borderColor = rar.color;
        row.innerHTML = `
          <div class="sr-icon">${charmSpriteHtml(ch, 'px-icon-sm')}</div>
          <div class="sr-info">
            <div class="sr-head">
              <span class="sr-badge" style="background:${rar.color};color:#090604;">${rar.label}</span>
              <strong class="sr-name">${ch.name}</strong>
            </div>
            <div class="sr-desc">${ch.stats.map(Engine.formatCharmStat).join(' / ')}</div>
          </div>
          <button class="rates-btn sr-act-btn" type="button" ${isEq ? 'disabled' : ''}>${
            isEq ? '✓装着済' : `${uiIconHtml('ui_crown_cap', 'px-ui-icon px-ui-icon--xs')}装着`
          }</button>
        `;
        row.addEventListener('click', (e) => {
          if (e.target.closest('button')) return;
          openCharmCloseup(ch, { showBoxActions: false });
        });
        const btn = row.querySelector('.sr-act-btn');
        if (btn && !isEq) {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const res = Engine.equipCharm(m, ch.uid);
            if (!res.ok) {
              showToast(res.message || '装着できません');
              return;
            }
            Audio.playUiClick();
            saveMeta();
            showToast(`👑 ${ch.name} を装着！`);
            renderShatekiRewardModal();
            renderShatekiUi();
          });
        }
      } else if (item.part) {
        const p = item.part;
        const rar = Data.RARITY[p.rarity];
        const cost = Engine.getCardSlotCost(p);
        row.className = 'shateki-reward-item';
        row.style.borderColor = rar.color;

        let actionHtml = '';
        let actionMode = null;
        if (item.kind === 'instant_card' && state.run) {
          const pendingIds = Array.isArray(state.run.pendingInstantCards) ? state.run.pendingInstantCards : [];
          const isPending = pendingIds.includes(p.id);
          const curLv = Engine.getPartLevel(state.run, p.id);
          if (item.status === 'max_bonus') {
            actionHtml = `<span class="sr-tag">💎+${item.refundScore}点</span>`;
          } else if (isPending) {
            if (curLv >= p.maxLv || Engine.canFitCardInRun(state.run, p.id)) {
              actionMode = 'equip';
              actionHtml = '<button class="rates-btn sr-act-btn" type="button">⚡装備</button>';
            } else {
              actionMode = 'swap';
              actionHtml = '<button class="rates-btn sr-act-btn" type="button">🔄入替</button>';
            }
          } else {
            const canDiscardForCardless =
              (state.shatekiMode === 'ura_forced' || state.shatekiMode === 'run') &&
              curLv > 0 &&
              !Engine.isRunCardGuardProtected(state.run, p.id);
            actionHtml = canDiscardForCardless
              ? `<span class="sr-tag">Lv.${Math.max(1, curLv || item.newLv || 1)}</span><button class="rates-btn sr-discard-btn" type="button" style="border-color:#fb7185;color:#fda4af;">破棄</button>`
              : `<span class="sr-tag">Lv.${Math.max(1, curLv || item.newLv || 1)}</span>`;
          }
        } else {
          const stockCnt = Engine.getStockCount(m, p.id);
          const eqCnt = Engine.getEquippedCountInDeck(m, p.id);
          actionHtml = `<span class="sr-tag">在庫×${stockCnt}${eqCnt > 0 ? `(装${eqCnt})` : ''}</span>`;
        }

        const isCardEquipped =
          item.kind === 'instant_card'
            ? Boolean(state.run && (state.run.parts[p.id] || 0) > 0)
            : Engine.getEquippedCountInDeck(m, p.id) > 0;

        row.innerHTML = `
          <div class="sr-icon">${cardSpriteHtml(p, 'px-icon-sm')}</div>
          <div class="sr-info">
            <div class="sr-head">
              ${isCardEquipped ? '<span class="equip-e-inline" title="装備中">E</span>' : ''}
              <span class="sr-badge" style="background:${rar.color};color:#090604;">${rar.label}·${cost}枠</span>
              <strong class="sr-name">${p.name}</strong>
            </div>
            <div class="sr-desc">${p.shortDesc}</div>
          </div>
          ${actionHtml}
        `;
        row.addEventListener('click', (e) => {
          if (e.target.closest('button')) return;
          openCardCloseup(p, { lv: item.newLv || 1, displayLv: item.newLv || 1, showDeckAction: false });
        });
        const actBtn = row.querySelector('.sr-act-btn');
        if (actBtn) {
          actBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (actionMode === 'equip') {
              claimRunShatekiPendingCard(p.id);
            } else {
              openSwapModal(p.id, 'run_shateki');
            }
          });
        }
        const disBtn = row.querySelector('.sr-discard-btn');
        if (disBtn) {
          disBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const dr = Engine.discardRunCard(state.run, p.id);
            if (dr && dr.ok) {
              Audio.playUiClick();
              showToast(`🗑 ${p.name} を破棄`);
              renderShatekiRewardModal();
              if (state.screen === 'shateki') renderShatekiUi();
              else renderPlayUi(true);
            }
          });
        }
      }
      listEl.appendChild(row);
    }
  }

  function syncShatekiLootAfterInstantEquip(claimedResults) {
    if (!Array.isArray(claimedResults) || claimedResults.length === 0) return;
    for (const c of claimedResults) {
      if (!c || !c.part) continue;
      for (const entry of state.shatekiSessionLoot || []) {
        if (entry.kind === 'instant_card' && entry.part && entry.part.id === c.part.id && entry.status === 'needs_swap') {
          entry.status = c.status || 'equipped';
          if (c.newLv !== undefined) entry.newLv = c.newLv;
          if (c.refundScore !== undefined) entry.refundScore = c.refundScore;
        }
      }
    }
  }

  function claimRunShatekiPendingCard(partId) {
    if (!state.run || !partId) return false;
    const claimed = Engine.claimPendingInstantCard(state.run, partId);
    if (!claimed || !claimed.ok) {
      openSwapModal(partId, 'run_shateki');
      return false;
    }
    const extraResolved = Engine.resolvePendingInstantCards(state.run) || [];
    syncShatekiLootAfterInstantEquip([claimed, ...extraResolved]);
    syncMidRunSkillCharges();
    Audio.playCoin();
    const rar = Data.RARITY[claimed.part.rarity];
    FX.burst(window.innerWidth / 2, window.innerHeight / 2, rar.color, 26, 240);
    if (claimed.status === 'max_bonus') {
      state.lastShatekiPrize = { kind: 'instant_card', ...claimed };
      showToast(`💎 ${claimed.part.name} MAX還元！+${claimed.refundScore}点 ＆ 水色♥+1`);
    } else {
      const nextQueued = state.run.pendingInstantCards && state.run.pendingInstantCards[0];
      if (nextQueued && Data.PART_MAP[nextQueued]) {
        const np = Data.PART_MAP[nextQueued];
        const stillNeedsSwap = !Engine.canFitCardInRun(state.run, np.id);
        state.lastShatekiPrize = {
          kind: 'instant_card',
          part: np,
          status: stillNeedsSwap ? 'needs_swap' : 'ready_equip',
          neededSlots: Engine.getCardSlotCost(np),
        };
      } else {
        state.lastShatekiPrize = { kind: 'instant_card', part: claimed.part, status: 'equipped', newLv: claimed.newLv };
      }
      showToast(`⚡ ${claimed.part.name} を装備！(Lv.${claimed.newLv})`);
    }
    if ($('shateki-reward-modal').classList.contains('is-open')) renderShatekiRewardModal();
    if (state.screen === 'shateki') renderShatekiUi();
    else renderPlayUi(true);
    return true;
  }

  function handleShatekiQuickEquip() {
    const last = state.lastShatekiPrize;
    if (!last || last.kind === 'demerit' || last.kind === 'dud') return;
    if (last.kind === 'instant_card') {
      if (last.status === 'needs_swap' || last.status === 'ready_equip') {
        if (state.run && (Engine.canFitCardInRun(state.run, last.part.id) || Engine.getPartLevel(state.run, last.part.id) >= last.part.maxLv)) {
          claimRunShatekiPendingCard(last.part.id);
        } else {
          openSwapModal(last.part.id, 'run_shateki');
        }
      }
      return;
    }
    if (last.kind === 'instant_charm') return;
    if (last.kind === 'charm') {
      const res = Engine.equipCharm(state.meta, last.charm.uid);
      if (res.ok) {
        Audio.playUiClick();
        saveMeta();
        renderShatekiUi();
        showToast(`👑 ${last.charm.name} をリューズに装着！`);
      } else {
        state.boxMode = 'loadout';
        state.invTab = 'caps';
        state.charmPage = 0;
        switchScreen('deck');
      }
      return;
    }
    const eq = Engine.equipStockCardToDeck(state.meta, last.part.id);
    if (!eq.ok) {
      showToast(eq.message || 'セットできません');
      return;
    }
    Audio.playUiClick();
    saveMeta();
    renderShatekiUi();
    showToast(eq.usedUrCharmSlot ? `🎒 ${last.part.name} をセット！（👑キャップ1枠使用）` : `🎒 ${last.part.name} をセット！`);
  }

  function stopCloneCompanyTicker() {
    if (state.cloneCompanyTimer) {
      clearInterval(state.cloneCompanyTimer);
      state.cloneCompanyTimer = null;
    }
  }

  function formatDurationLabel(totalSec) {
    const s = Math.max(0, Math.ceil(Number(totalSec) || 0));
    if (s >= 60) {
      const m = Math.floor(s / 60);
      const rem = s % 60;
      return rem === 0 ? `${m}分` : `${m}分${rem}秒`;
    }
    return `${s}秒`;
  }

  function announceCloneCompanyEvents(tickRes, { quiet = false } = {}) {
    if (!tickRes) return false;
    const changed =
      tickRes.completedRecycles.length > 0 ||
      tickRes.completedClones.length > 0 ||
      tickRes.autoStartedClones.length > 0 ||
      (tickRes.autoStartedRecycles && tickRes.autoStartedRecycles.length > 0);
    if (!changed) return false;
    saveMeta();
    if (!quiet) {
      if (tickRes.completedClones.length > 0) {
        Audio.playCardClone();
        const names = tickRes.completedClones
          .map((c) => `${(Data.PART_MAP[c.partId] && Data.PART_MAP[c.partId].name) || c.partId}×${c.outputCount}`)
          .join(' / ');
        showToast(`🏢 複製完了！${names}（複製在庫に追加！）`);
      } else if (tickRes.completedRecycles.length > 0) {
        const totalRp = tickRes.completedRecycles.reduce((sum, r) => sum + r.rpYield, 0);
        showToast(
          tickRes.forgerNewlyRevealed
            ? `🧪 秘密研究出現！+${totalRp}RP獲得により研究ツリーに「偽造カードの研究」が解放可能になりました！`
            : `♻ リサイクル完了！+${totalRp}RP 獲得`
        );
      } else if (tickRes.autoStartedClones.length > 0) {
        const names = tickRes.autoStartedClones.map((a) => a.part.name).join(' / ');
        showToast(`🤖 自動複製稼働：${names}`);
      } else if (tickRes.autoStartedRecycles && tickRes.autoStartedRecycles.length > 0) {
        const names = tickRes.autoStartedRecycles.map((a) => a.part.name).join(' / ');
        showToast(`♻ リサイクルスリーブ作動：${names} を自動投入！`);
      }
    }
    return true;
  }

  function settleCloneCompanyAndNotify({ quiet = false } = {}) {
    if (!state.meta || !Engine.isCardCloneUnlocked(state.meta)) return false;
    const tickRes = Engine.tickCloneCompany(state.meta, Date.now());
    return announceCloneCompanyEvents(tickRes, { quiet });
  }

  function grantPermanentPt(amount, { quietAuto = false } = {}) {
    const amt = Math.max(0, Math.floor(Number(amount) || 0));
    if (!state.meta || amt <= 0) return { addedToWallet: 0, routedToLines: 0 };
    const res = Engine.awardMetaPoints(state.meta, amt, Date.now());
    if (res.tickRes) {
      announceCloneCompanyEvents(res.tickRes, { quiet: quietAuto });
    }
    return res;
  }

  function syncCloneCompanyTicker() {
    stopCloneCompanyTicker();
    if (state.screen !== 'clone-co') return;
    if (!Engine.isCardCloneUnlocked(state.meta)) return;
    const cc = state.meta.cloneCompany;
    const hasActiveJob =
      (cc && Array.isArray(cc.recycleJobs) && cc.recycleJobs.length > 0) ||
      (cc && Array.isArray(cc.lines) && cc.lines.some((l) => l && l.job));
    if (!hasActiveJob) return;
    state.cloneCompanyTimer = setInterval(() => {
      if (state.screen !== 'clone-co') {
        stopCloneCompanyTicker();
        return;
      }
      const changed = settleCloneCompanyAndNotify({ quiet: false });
      const activeEl = document.activeElement;
      const isPickingSelect =
        activeEl && activeEl.tagName === 'SELECT' && $('screen-clone-co') && $('screen-clone-co').contains(activeEl);
      if (!isPickingSelect || changed) {
        renderCloneCompanyView();
      }
      if (changed) {
        renderTopHud();
      }
      const curCc = state.meta.cloneCompany;
      const stillActive =
        (curCc && curCc.recycleJobs && curCc.recycleJobs.length > 0) ||
        (curCc && curCc.lines && curCc.lines.some((l) => l && l.job));
      if (!stillActive) stopCloneCompanyTicker();
    }, 1000);
  }

  function disarmClearMold() {
    state.armedClearMoldLine = null;
    if (state.armedClearMoldTimer) {
      clearTimeout(state.armedClearMoldTimer);
      state.armedClearMoldTimer = null;
    }
  }

  function openCloneCompanyScreen({ tab = 'factory', partId = null, returnScreen = null } = {}) {
    if (!Engine.isCardCloneUnlocked(state.meta)) {
      showToast('🔒 実績「カード複製会社設立」を解除してください');
      return;
    }
    disarmClearMold();
    if (returnScreen) state.cloneCoReturnScreen = returnScreen;
    else if (state.screen !== 'clone-co') state.cloneCoReturnScreen = state.screen || 'deck';
    state.cloneCoTab =
      tab === 'forger' && Engine.isForgerUnlocked(state.meta)
        ? 'forger'
        : tab === 'research'
        ? 'research'
        : 'factory';
    if (partId) {
      state.pendingMoldPartId = partId;
      const cc = state.meta.cloneCompany;
      const unlocked = Engine.getUnlockedCloneLines(state.meta);
      if (cc && Array.isArray(cc.lines)) {
        let emptyIdx = cc.lines.slice(0, unlocked).findIndex((l) => l && l.placed && !l.moldPartId && !l.job);
        if (emptyIdx === -1) {
          const placedRes = Engine.placeCloneLineFromInventory(state.meta);
          if (placedRes && placedRes.ok) {
            emptyIdx = placedRes.lineIdx;
            saveMeta();
          }
        }
        if (emptyIdx !== -1) {
          state.lineMoldDrafts[emptyIdx] = partId;
        }
      }
    }
    switchScreen('clone-co');
  }

  function jumpToCloneCompanyWithCard(partId = null) {
    openCloneCompanyScreen({ tab: 'factory', partId });
  }

  // ==================== UNIFIED EQUIPMENT SCREEN (LOADOUT + INVENTORY) & MILESTONES ====================
  function renderBoxScreen() {
    const meta = state.meta;
    settleCloneCompanyAndNotify({ quiet: true });
    Engine.syncStarterDeckWithStock(meta);
    Engine.syncEquippedCharms(meta);
    Engine.syncEquippedGems(meta);
    renderTopHud();

    const uraOpen = Engine.isUraUnlocked(meta);
    const compOpen = Engine.areGrandComplicationsUnlocked(meta);
    const showUraTab = uraOpen || compOpen;
    if (!showUraTab && state.invTab === 'ura') {
      state.invTab = 'cards';
    }
    if (state.invTab === 'clone') {
      state.invTab = 'cards';
    }
    if (state.boxMode !== 'loadout' && state.boxMode !== 'milestones') {
      state.boxMode = 'loadout';
    }

    const deckShatekiBtn = $('btn-deck-to-shateki');
    if (deckShatekiBtn) {
      deckShatekiBtn.style.display = Engine.isShatekiShopUnlocked(meta) ? '' : 'none';
    }
    $('btn-inv-ura').style.display = showUraTab ? '' : 'none';
    const uraLabelEl = $('btn-inv-ura-label');
    if (uraLabelEl) {
      uraLabelEl.textContent = uraOpen && compOpen ? 'ジェム・機構' : compOpen ? '三大機構' : 'ジェム';
    }
    $('unified-ura-slots').style.display = uraOpen ? '' : 'none';
    const gemsSec = $('ura-gems-section');
    if (gemsSec) gemsSec.style.display = uraOpen ? '' : 'none';
    const compsSec = $('ura-complications-section');
    if (compsSec) compsSec.style.display = compOpen ? '' : 'none';
    $('box-cards-count').textContent = String(Engine.getTotalStockCount(meta));
    $('box-equip-count').textContent = String(meta.charmBox.length);

    document.querySelectorAll('#box-mode-switch .box-mode-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.box === state.boxMode);
    });
    document.querySelectorAll('.box-view').forEach((v) => v.classList.remove('is-active'));
    const activeView = $(`box-view-${state.boxMode}`);
    if (activeView) activeView.classList.add('is-active');

    if (state.boxMode === 'loadout') {
      document.querySelectorAll('.inv-tab-btn').forEach((btn) => {
        btn.classList.toggle('is-active', btn.dataset.inv === state.invTab);
      });
      document.querySelectorAll('.inv-pane').forEach((p) => p.classList.remove('is-active'));
      const activePane = $(`inv-pane-${state.invTab}`);
      if (activePane) activePane.classList.add('is-active');

      // Always render ALL top loadout widgets live so Cards, Crown Caps, and unlocked Gems/Complications stay unified!
      renderCardBoxView();
      renderEquipBoxView();
      if (showUraTab) renderUraBoxView();
    } else {
      renderMilestonesView();
    }
  }

  function describeResearchNodeShort(key, lv, cfg) {
    if (key === 'efficiency') {
      const cutPct = Math.round((1 - ((cfg.costMults && cfg.costMults[lv]) || 1)) * 100);
      return `コスト＆時間 -${cutPct}%`;
    }
    if (key === 'slots') {
      const lines = (cfg.linesByLv && cfg.linesByLv[lv]) || 1;
      const sleeves = (cfg.sleevesByLv && cfg.sleevesByLv[lv]) || 0;
      return `ライン${lines}本・枠${sleeves}`;
    }
    if (key === 'recycler') {
      if (lv === 1) return '炉1＆RP複製解放';
      const f = (cfg.furnacesByLv && cfg.furnacesByLv[lv]) || lv;
      const cm = Math.round(((cfg.clonedYieldMults && cfg.clonedYieldMults[lv]) || 0.5) * 100);
      return `${f}炉・複製RP${cm}%`;
    }
    if (key === 'synthesizer') {
      if (lv === 1) return 'キャップ合成解放';
      const disc = Math.round((1 - ((cfg.costMults && cfg.costMults[lv]) || 1)) * 100);
      const add = (cfg.bonusRankUpAddPct && cfg.bonusRankUpAddPct[lv]) || 0;
      return `費用-${disc}%・昇格+${add}%`;
    }
    if (key === 'forger') {
      if (lv === 1) return '偽造ミキサー解放';
      const disc = Math.round((1 - ((cfg.rpCostMults && cfg.rpCostMults[lv]) || 1)) * 100);
      const pwr = Math.round(((cfg.traitPowerBonus && cfg.traitPowerBonus[lv]) || 0) * 100);
      return `RP-${disc}%・出力+${pwr}%`;
    }
    return '';
  }

  function describeResearchNodeDetail(key, lv, cfg, meta) {
    const sampleR = Data.PARTS.find((p) => p.rarity === 'R');
    if (key === 'efficiency') {
      const prevMult = (cfg.costMults && cfg.costMults[lv - 1]) || 1;
      const nextMult = (cfg.costMults && cfg.costMults[lv]) || 1;
      const cutPct = Math.round((1 - nextMult) * 100);
      const basePt = Data.CLONE_COMPANY_CONFIG.cloneRecipes.R.ptCost;
      const baseRp = Data.CLONE_COMPANY_CONFIG.cloneRecipes.R.rpCost;
      const baseSec = Data.CLONE_COMPANY_CONFIG.cloneRecipes.R.durationSec;
      return `全レア度の複製コスト(PT/RP)と所要時間を初期比 ${cutPct}% 削減！（例 Rカード：${Math.round(basePt * prevMult)}PT/${Math.round(baseRp * prevMult)}RP/${formatDurationLabel(Math.round(baseSec * prevMult))} → ${Math.round(basePt * nextMult)}PT/${Math.round(baseRp * nextMult)}RP/${formatDurationLabel(Math.round(baseSec * nextMult))}）`;
    }
    if (key === 'slots') {
      const prevL = (cfg.linesByLv && cfg.linesByLv[lv - 1]) || 1;
      const nextL = (cfg.linesByLv && cfg.linesByLv[lv]) || 1;
      const prevS = (cfg.sleevesByLv && cfg.sleevesByLv[lv - 1]) || 0;
      const nextS = (cfg.sleevesByLv && cfg.sleevesByLv[lv]) || 0;
      return `複製ラインを ${prevL}本 → ${nextL}本、自動リサイクルスリーブを ${prevS}枠 → ${nextS}枠 へ拡張！複数カードを同時量産＆自動分配できます。`;
    }
    if (key === 'recycler') {
      const f = (cfg.furnacesByLv && cfg.furnacesByLv[lv]) || lv;
      const om = Math.round(((cfg.origYieldMults && cfg.origYieldMults[lv]) || 1) * 100);
      const cm = Math.round(((cfg.clonedYieldMults && cfg.clonedYieldMults[lv]) || 0.5) * 100);
      const spd = (cfg.speedMults && cfg.speedMults[lv]) || 1;
      if (lv === 1) {
        return `リサイクル炉(1炉)と「PT不要のRP駆動複製」を解放！カードを炉で解体してRP化できます（※Lv.1時点の複製解体効率は${cm}%で赤字。さらに研究するとRP黒字・完全自給へ進化！）。`;
      }
      const baseRp = Data.CLONE_COMPANY_CONFIG.recycleRecipes.R.rpYield;
      const curCloneRp = sampleR ? Engine.getCloneRecipe(sampleR, meta).rpCost : 50;
      const nextYield = Math.round(baseRp * ((cfg.clonedYieldMults && cfg.clonedYieldMults[lv]) || 0.5));
      return `リサイクル炉が ${f}炉 に増設＆速度 ${spd.toFixed(2)}倍！原本RP ${om}% ／ 複製カード解体RP ${cm}%（R複製カードの解体 +${nextYield}RP ／ 現在のR複製コスト ${curCloneRp}RP）。`;
    }
    if (key === 'synthesizer') {
      if (lv === 1) {
        return `装備画面「キャップ」タブの「⚗️ リューズキャップ合成」を解放！未装着キャップ2個をPT合成して上位ランクの強力キャップを生み出せます。`;
      }
      const disc = Math.round((1 - ((cfg.costMults && cfg.costMults[lv]) || 1)) * 100);
      const add = (cfg.bonusRankUpAddPct && cfg.bonusRankUpAddPct[lv]) || 0;
      return `リューズキャップ合成の必要PTが ${disc}% 割引され、異レア同士の合成時ランクUP率が +${add}% 上昇（合計${35 + add}%）します！`;
    }
    if (key === 'forger') {
      if (lv === 1) {
        return `リサイクルポイント(RP)で「🧪 偽造ミキサー」を解放！未装着カード2〜4枚をミキサーにかけ、絵柄も文字列も能力・デメリットも混ざり合ったランダムレアの偽造カードを生成できます。`;
      }
      const disc = Math.round((1 - ((cfg.rpCostMults && cfg.rpCostMults[lv]) || 1)) * 100);
      const pwr = Math.round(((cfg.traitPowerBonus && cfg.traitPowerBonus[lv]) || 0) * 100);
      return `偽造ミキサーの消費RPを ${disc}% 割引し、混ぜたカードから引き継ぐ内部能力の出力が +${pwr}% 強化され、SSR/URの生成確率も上昇します！`;
    }
    return '';
  }

  function drawCloneNodeWires() {
    const svg = $('cc-node-wires-svg');
    const board = $('cc-node-board');
    if (!svg || !board || state.screen !== 'clone-co' || state.cloneCoTab !== 'factory') return;

    const bRect = board.getBoundingClientRect();
    const w = Math.max(board.scrollWidth, Math.ceil(bRect.width));
    const h = Math.max(board.scrollHeight, Math.ceil(bRect.height));
    if (w <= 0 || h <= 0) return;
    svg.setAttribute('width', String(w));
    svg.setAttribute('height', String(h));
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);

    const getPortPos = (portName) => {
      const el = board.querySelector(`[data-port="${portName}"]`);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        x: r.left - bRect.left + r.width * 0.5,
        y: r.top - bRect.top + r.height * 0.5,
      };
    };

    const meta = state.meta;
    if (!meta || !Engine.isCardCloneUnlocked(meta)) return;
    const cc = meta.cloneCompany || {};
    const linesUnlocked = Engine.getUnlockedCloneLines(meta);
    const recyclerOpen = Engine.isRecyclerUnlocked(meta);
    const placedFurnaces = Engine.getPlacedFurnaceCount(meta);
    const rSleeves = Array.isArray(cc.recycleSleeves) ? cc.recycleSleeves : [];
    const sleeveByPart = new Map();
    rSleeves.forEach((s, idx) => sleeveByPart.set(s.partId, idx));

    const paths = [];
    const addCubic = (p1, p2, cls) => {
      if (!p1 || !p2) return;
      const dx = Math.max(36, Math.abs(p2.x - p1.x) * 0.48);
      const d = `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} C ${(p1.x + dx).toFixed(1)} ${p1.y.toFixed(1)}, ${(p2.x - dx).toFixed(1)} ${p2.y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
      paths.push(`<path class="cc-wire ${cls}" d="${d}" />`);
    };

    const ptOut = getPortPos('pt-out');
    const rpOut = getPortPos('rp-out');
    const rpIn = getPortPos('rp-in');
    const vaultIn = getPortPos('vault-in');

    let anyRpActive = false;

    for (let i = 0; i < linesUnlocked; i++) {
      const line = cc.lines && cc.lines[i];
      if (!line || !line.placed) continue;
      const lIn = getPortPos(`line-in-${i}`);
      const lOut = getPortPos(`line-out-${i}`);
      const isRp = line.fuelMode === 'rp' && recyclerOpen;
      const activeCls = line.job ? ' is-flowing' : line.moldPartId ? '' : ' is-dim';

      if (isRp) {
        anyRpActive = true;
        addCubic(rpOut, lIn, `cc-wire--rp${activeCls}`);
      } else {
        addCubic(ptOut, lIn, `cc-wire--pt${activeCls}`);
      }

      if (line.moldPartId) {
        if (sleeveByPart.has(line.moldPartId)) {
          const sIdx = sleeveByPart.get(line.moldPartId);
          addCubic(lOut, getPortPos(`sleeve-in-${sIdx}`), `cc-wire--card${line.job ? ' is-flowing' : ''}`);
        } else {
          addCubic(lOut, vaultIn, `cc-wire--card${line.job ? ' is-flowing' : ''}`);
        }
      }
    }

    // Active Recycle Sleeve Splitter Nodes -> Individually Placed Recycler Furnaces!
    if (recyclerOpen && placedFurnaces > 0) {
      const isRecFlowing = cc.recycleJobs && cc.recycleJobs.length > 0 ? ' is-flowing' : '';
      const wiredFurnaces = new Set();
      rSleeves.forEach((s, idx) => {
        const sOut = getPortPos(`sleeve-out-${idx}`);
        const fIdx = idx % placedFurnaces;
        const fIn = getPortPos(`furnace-in-${fIdx}`);
        addCubic(sOut, fIn, `cc-wire--rec${isRecFlowing}`);
        wiredFurnaces.add(fIdx);
      });
      // If more furnaces are placed than active sleeves, fan out sleeve #0 so every placed furnace visibly connects!
      if (rSleeves.length > 0) {
        const primaryOut = getPortPos('sleeve-out-0');
        for (let f = 0; f < placedFurnaces; f++) {
          if (wiredFurnaces.has(f)) continue;
          const fIn = getPortPos(`furnace-in-${f}`);
          addCubic(primaryOut, fIn, `cc-wire--rec${isRecFlowing}`);
        }
      }

      // Self-Sustaining Return Loop Wire: Every Placed Furnace Out -> Shared Bottom Bus -> RP Tank In!
      if (rpIn) {
        const loopY = h - 10;
        const leftX = Math.max(8, rpIn.x - 20);
        const loopFlow = anyRpActive || (cc.recycleJobs && cc.recycleJobs.length > 0) ? ' is-flowing' : '';
        let maxRightX = 0;
        const fOuts = [];
        for (let f = 0; f < placedFurnaces; f++) {
          const fo = getPortPos(`furnace-out-${f}`);
          if (fo) {
            fOuts.push(fo);
            maxRightX = Math.max(maxRightX, Math.min(w - 8, fo.x + 18));
          }
        }
        if (fOuts.length > 0) {
          // Connect each placed furnace output into the right vertical collector bus
          const topFo = fOuts[0];
          for (const fo of fOuts) {
            const branch = `M ${fo.x.toFixed(1)} ${fo.y.toFixed(1)} L ${maxRightX.toFixed(1)} ${fo.y.toFixed(1)}`;
            paths.push(`<path class="cc-wire cc-wire--loop${loopFlow}" d="${branch}" />`);
          }
          // Shared trunk from top furnace bus -> bottom channel -> left bus -> RP Tank In
          const trunk = `M ${maxRightX.toFixed(1)} ${topFo.y.toFixed(1)} L ${maxRightX.toFixed(1)} ${loopY.toFixed(1)} L ${leftX.toFixed(1)} ${loopY.toFixed(1)} L ${leftX.toFixed(1)} ${rpIn.y.toFixed(1)} L ${rpIn.x.toFixed(1)} ${rpIn.y.toFixed(1)}`;
          paths.push(`<path class="cc-wire cc-wire--loop${loopFlow}" d="${trunk}" />`);
        }
      }
    }

    svg.innerHTML = paths.join('');
  }

  function renderCloneResearchTree() {
    const meta = state.meta;
    if (!meta || !Engine.isCardCloneUnlocked(meta)) return;
    const sampleR = Data.PARTS.find((p) => p.rarity === 'R');
    const effLv = Engine.getCloneResearchLevel(meta, 'efficiency');
    const recLv = Engine.getCloneResearchLevel(meta, 'recycler');
    const effCfg = Data.CLONE_COMPANY_CONFIG.research.efficiency;
    const cutPct = Math.round((1 - ((effCfg.costMults && effCfg.costMults[effLv]) || 1)) * 100);
    const sustain = sampleR ? Engine.getSelfSustainMetrics(sampleR, meta) : null;
    const ratioPct = sustain && recLv > 0 ? Math.round((sustain.clonedRecycleRp / Math.max(1, sustain.rpCost)) * 100) : 0;

    // 1) Self-Sufficiency Roadmap Banner
    const roadHost = $('cc-tree-roadmap');
    if (roadHost) {
      const barPct = Math.min(100, Math.round((ratioPct / 200) * 100));
      const badgeTxt =
        recLv === 0
          ? '未開発'
          : sustain && sustain.isSurplus50Pct
          ? `${ratioPct}% ✨0PT自給OK`
          : sustain && sustain.isSelfSustaining
          ? `${ratioPct}% ✓黒字`
          : `${ratioPct}% 赤字`;
      roadHost.innerHTML = `
        <div class="cc-road-top">
          <span>コスト/時間 <strong>-${cutPct}%</strong></span>
          <span>廃棄効率 <strong style="color:${ratioPct >= 200 ? '#7dd3fc' : ratioPct >= 100 ? '#86efac' : '#fda4af'};">${badgeTxt}</strong></span>
        </div>
        <div class="cc-road-bar">
          <div class="cc-road-fill" style="width:${barPct}%;"></div>
          <span class="cc-road-mark" style="left:50%;" title="100% 黒字ライン">100%</span>
        </div>
      `;
    }

    // Ensure selected research node is valid (Forger track stays completely hidden until RP accumulated!)
    const keys = ['efficiency', 'slots', 'recycler', 'synthesizer'];
    if (Engine.isForgerRevealed(meta)) {
      keys.push('forger');
    }
    if (!state.selectedResearchNode || !keys.includes(state.selectedResearchNode.key)) {
      state.selectedResearchNode = { key: 'efficiency', level: Math.min(5, effLv + 1) };
    }

    // 2) Interactive Visual Tech Tree Board
    const board = $('cc-tree-board');
    if (board) {
      board.innerHTML = '';
      for (const key of keys) {
        const info = Engine.getCloneResearchInfo(meta, key);
        if (!info || info.hidden) continue;
        const isRp = info.currency === 'rp';
        const track = document.createElement('div');
        track.className = 'cc-tree-track';

        const labelCol = document.createElement('div');
        labelCol.className = 'cc-tree-branch-head';
        labelCol.innerHTML = `
          <span class="cc-tree-branch-icon">${info.icon}</span>
          <div class="cc-tree-branch-txt">
            <strong>${info.name}</strong>
            <span>Lv.${info.level}/${info.maxLv}${isRp ? ' · ♻RP研究' : ''}</span>
          </div>
        `;
        track.appendChild(labelCol);

        const nodesRow = document.createElement('div');
        nodesRow.className = 'cc-tree-nodes-row';

        for (let lv = 1; lv <= info.maxLv; lv++) {
          if (lv > 1) {
            const conn = document.createElement('span');
            conn.className = `cc-tree-conn${info.level >= lv ? ' is-done' : info.level === lv - 1 ? ' is-next' : ''}`;
            nodesRow.appendChild(conn);
          }
          const cost = (info.costs && info.costs[lv - 1]) || 1000;
          const isDone = info.level >= lv;
          const isNext = info.level === lv - 1;
          const wallet = isRp ? meta.recyclePoints || 0 : meta.points || 0;
          const canBuy = isNext && wallet >= cost;
          const isSelected = state.selectedResearchNode.key === key && state.selectedResearchNode.level === lv;
          const costLabel = isRp ? `♻${cost.toLocaleString()}RP` : `${ptIconHtml()}${cost.toLocaleString()}PT`;

          const nodeBtn = document.createElement('button');
          nodeBtn.type = 'button';
          nodeBtn.className = `cc-tree-node${isDone ? ' is-done' : canBuy ? ' is-buyable' : isNext ? ' is-next' : ' is-locked'}${isSelected ? ' is-selected' : ''}`;
          nodeBtn.innerHTML = `
            <span class="cc-tn-lv">Lv.${lv} ${isDone ? '✓' : canBuy ? '⚡' : isNext ? '▶' : '🔒'}</span>
            <span class="cc-tn-short">${describeResearchNodeShort(key, lv, info)}</span>
            <span class="cc-tn-cost">${isDone ? '研究済' : costLabel}</span>
          `;
          nodeBtn.addEventListener('click', () => {
            Audio.playUiClick();
            state.selectedResearchNode = { key, level: lv };
            renderCloneResearchTree();
          });
          nodesRow.appendChild(nodeBtn);
        }

        track.appendChild(nodesRow);
        board.appendChild(track);
      }
    }

    // 3) Selected Node Inspector & Big Research CTA
    const selKey = state.selectedResearchNode.key;
    const selLv = state.selectedResearchNode.level;
    const selInfo = Engine.getCloneResearchInfo(meta, selKey);
    const titleEl = $('cc-insp-title');
    const statusEl = $('cc-insp-status');
    const descEl = $('cc-insp-desc');
    const upBtn = $('btn-cc-tree-upgrade');
    if (selInfo && titleEl && statusEl && descEl && upBtn) {
      const isRp = selInfo.currency === 'rp';
      const cost = (selInfo.costs && selInfo.costs[selLv - 1]) || 0;
      const isDone = selInfo.level >= selLv;
      const isNext = selInfo.level === selLv - 1;
      const wallet = isRp ? meta.recyclePoints || 0 : meta.points || 0;
      const canBuy = isNext && wallet >= cost;
      const costStr = isRp ? `♻${cost.toLocaleString()}RP` : `${cost.toLocaleString()}PT`;
      titleEl.textContent = `${selInfo.icon} ${selInfo.name} Lv.${selLv}`;
      statusEl.textContent = isDone
        ? '✓ 研究完了'
        : isNext
        ? `必要 ${costStr}`
        : `先に Lv.${selLv - 1} の研究が必要`;
      statusEl.className = `cc-insp-status ${isDone ? 'is-done' : canBuy ? 'is-ready' : 'is-locked'}`;
      descEl.textContent = describeResearchNodeDetail(selKey, selLv, selInfo, meta);

      if (isDone) {
        upBtn.disabled = true;
        upBtn.textContent = '✓ 研究完了済';
      } else if (!isNext) {
        upBtn.disabled = true;
        upBtn.textContent = `🔒 要 Lv.${selLv - 1}`;
      } else if (!canBuy) {
        upBtn.disabled = true;
        upBtn.innerHTML = isRp
          ? `♻RP不足 (${cost.toLocaleString()}RP)`
          : `${ptIconHtml()}PT不足 (${cost.toLocaleString()}PT)`;
      } else {
        upBtn.disabled = false;
        const verb = selLv === 1 && (selKey === 'recycler' || selKey === 'synthesizer' || selKey === 'forger') ? '解放' : '研究';
        upBtn.innerHTML = isRp
          ? `🧪 Lv.${selLv} ${verb} (♻${cost.toLocaleString()}RP)`
          : `🔬 Lv.${selLv} ${verb} (${ptIconHtml()}${cost.toLocaleString()}PT)`;
      }
    }
  }

  function renderCloneCompanyView() {
    const meta = state.meta;
    if (!Engine.isCardCloneUnlocked(meta)) return;
    const cc = meta.cloneCompany || {};
    const now = Date.now();
    const maxLines = (Data.CLONE_COMPANY_CONFIG && Data.CLONE_COMPANY_CONFIG.maxLines) || 5;
    const linesUnlocked = Engine.getUnlockedCloneLines(meta);
    const recyclerOpen = Engine.isRecyclerUnlocked(meta);
    const maxFurnaces = Engine.getRecyclerSlotCount(meta);
    const maxSleeves = Engine.getMaxRecycleSleeves(meta);
    const inv = Engine.getFactoryInventorySummary(meta);

    // Sync top bar wallets, tabs, & research-ready notification dot
    $('cc-wallet-pt').textContent = (meta.points || 0).toLocaleString();
    $('cc-wallet-rp').textContent = (meta.recyclePoints || 0).toLocaleString();
    $('cc-lines-badge').textContent = `${inv.lines.placed}/${inv.lines.owned}`;
    $('cc-furnaces-badge').textContent = `${inv.furnaces.placed}/${inv.furnaces.owned}`;

    const forgerOpen = Engine.isForgerUnlocked(meta);
    const forgerTabBtn = $('btn-cc-tab-forger');
    if (forgerTabBtn) {
      forgerTabBtn.style.display = forgerOpen ? '' : 'none';
    }
    if (state.cloneCoTab === 'forger' && !forgerOpen) {
      state.cloneCoTab = 'factory';
    }

    const rKeys = ['efficiency', 'slots', 'recycler', 'synthesizer'];
    if (Engine.isForgerRevealed(meta)) rKeys.push('forger');
    const anyResearchReady = rKeys.some((k) => {
      const inf = Engine.getCloneResearchInfo(meta, k);
      return inf && !inf.hidden && inf.canAfford;
    });
    const dotEl = $('cc-research-ready-dot');
    if (dotEl) dotEl.style.display = anyResearchReady ? 'inline-block' : 'none';

    document.querySelectorAll('#cc-mode-switch [data-cc-tab]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.ccTab === state.cloneCoTab);
    });
    const facView = $('cc-view-factory');
    const resView = $('cc-view-research');
    const frgView = $('cc-view-forger');
    if (facView) facView.classList.toggle('is-active', state.cloneCoTab === 'factory');
    if (resView) resView.classList.toggle('is-active', state.cloneCoTab === 'research');
    if (frgView) frgView.classList.toggle('is-active', state.cloneCoTab === 'forger');

    if (state.cloneCoTab === 'research') {
      renderCloneResearchTree();
      return;
    }
    if (state.cloneCoTab === 'forger') {
      renderCloneForgerView();
      return;
    }

    // ---- v67: EQUIPMENT INVENTORY DOCK (FREELY PLACE & RETRACT MACHINES!) ----
    const jumpToResearch = (key, level) => {
      Audio.playUiClick();
      state.selectedResearchNode = { key, level };
      state.cloneCoTab = 'research';
      renderCloneCompanyView();
    };

    const doPlaceLine = () => {
      const res = Engine.placeCloneLineFromInventory(meta);
      if (!res.ok) {
        Audio.playUiClick();
        showToast(res.message || '設置できません');
        return;
      }
      Audio.playModuleUnlock();
      saveMeta();
      showToast(`🏭 複製ライン #${res.lineIdx + 1} を工場へ設置しました！`);
      renderCloneCompanyView();
    };

    const doPlaceSleeve = () => {
      const res = Engine.placeRecycleSleeveFromInventory(meta);
      if (!res.ok) {
        Audio.playUiClick();
        showToast(res.message || '設置できません');
        return;
      }
      Audio.playModuleUnlock();
      saveMeta();
      showToast(`♻ 分配スリーブ #${res.placedSleeveSlots} を工場へ設置しました！`);
      renderCloneCompanyView();
    };

    const doPlaceFurnace = () => {
      const res = Engine.placeFurnaceFromInventory(meta, Date.now());
      if (!res.ok) {
        Audio.playUiClick();
        showToast(res.message || '設置できません');
        return;
      }
      Audio.playModuleUnlock();
      announceCloneCompanyEvents(res.tickRes);
      saveMeta();
      showToast(`🔥 リサイクル炉 #${res.placedFurnaces} を工場へ設置しました！`);
      renderTopHud();
      renderCloneCompanyView();
      syncCloneCompanyTicker();
    };

    const invHost = $('cc-inv-items');
    if (invHost) {
      const slotsLv = Engine.getCloneResearchLevel(meta, 'slots');
      const recLv = Engine.getCloneResearchLevel(meta, 'recycler');
      const nextSleeveLv = slotsLv < 1 ? 1 : slotsLv < 3 ? 3 : 5;
      const invDefs = [
        {
          id: 'lines',
          icon: '🏭',
          name: 'ライン',
          stat: inv.lines,
          maxTotal: maxLines,
          onPlace: doPlaceLine,
          onResearch: () => jumpToResearch('slots', Math.min(5, slotsLv + 1)),
          lockedMsg: null,
        },
        {
          id: 'sleeves',
          icon: '♻',
          name: 'スリーブ',
          stat: inv.sleeves,
          maxTotal: 3,
          onPlace: doPlaceSleeve,
          onResearch: () => jumpToResearch('slots', nextSleeveLv),
          lockedMsg: '🔒 要研究',
        },
        {
          id: 'furnaces',
          icon: '🔥',
          name: '炉',
          stat: inv.furnaces,
          maxTotal: 5,
          onPlace: doPlaceFurnace,
          onResearch: () => jumpToResearch('recycler', Math.min(5, recLv + 1)),
          lockedMsg: '🔒 要研究',
        },
      ];

      invHost.innerHTML = '';
      for (const item of invDefs) {
        const chip = document.createElement('div');
        const hasStock = item.stat.inStock > 0;
        const isLocked = item.stat.owned === 0;
        chip.className = `cc-inv-chip cc-inv-chip--${item.id}${hasStock ? ' has-stock' : ''}${isLocked ? ' is-locked' : ''}`;

        let btnHtml = '';
        if (isLocked) {
          btnHtml = `<button class="cc-inv-btn cc-inv-btn--research" data-inv-act="research" type="button">${item.lockedMsg || '🔒 研究'}</button>`;
        } else if (hasStock) {
          btnHtml = `<button class="cc-inv-btn cc-inv-btn--place" data-inv-act="place" type="button">＋設置</button>`;
        } else if (item.stat.owned < item.maxTotal) {
          btnHtml = `<button class="cc-inv-btn cc-inv-btn--research" data-inv-act="research" type="button">研究</button>`;
        } else {
          btnHtml = `<button class="cc-inv-btn cc-inv-btn--done" type="button" disabled>MAX</button>`;
        }

        chip.innerHTML = `
          <div class="cc-inv-chip-info">
            <span class="cc-inv-chip-name">${item.icon} ${item.name}</span>
            <span class="cc-inv-chip-counts">残 <strong class="cc-inv-stock-num">${item.stat.inStock}</strong>/${item.stat.owned}</span>
          </div>
          ${btnHtml}
        `;
        const pBtn = chip.querySelector('[data-inv-act="place"]');
        if (pBtn) pBtn.addEventListener('click', item.onPlace);
        const rBtn = chip.querySelector('[data-inv-act="research"]');
        if (rBtn) rBtn.addEventListener('click', item.onResearch);
        invHost.appendChild(chip);
      }
    }

    // ---- STAGE 1: RESOURCE NODES (PT Power & RP Tank) ----
    const ptValEl = $('cc-node-pt-val');
    if (ptValEl) ptValEl.textContent = `${(meta.points || 0).toLocaleString()} PT`;
    const rpValEl = $('cc-node-rp-val');
    if (rpValEl) rpValEl.textContent = `${(meta.recyclePoints || 0).toLocaleString()} RP`;

    document.querySelectorAll('#cc-auto-pt-pills .cc-pill-btn').forEach((btn) => {
      btn.classList.toggle('is-active', Number(btn.dataset.ptPct) === (cc.autoPtPercent || 0));
    });
    const rpAutoBtn = $('btn-cc-auto-rp');
    if (rpAutoBtn) {
      rpAutoBtn.style.display = recyclerOpen ? '' : 'none';
      rpAutoBtn.classList.toggle('is-active', Boolean(cc.autoRpEnabled));
      rpAutoBtn.textContent = `自動割当: ${cc.autoRpEnabled ? 'ON' : 'OFF'}`;
    }
    const sampleR = Data.PARTS.find((p) => p.rarity === 'R');
    const sustainChip = $('cc-node-sustain-chip');
    if (sustainChip) {
      if (!recyclerOpen) {
        sustainChip.className = 'cc-node-sustain-pill is-locked';
        sustainChip.textContent = '🔒 要研究 Lv.1';
      } else {
        const sm = sampleR ? Engine.getSelfSustainMetrics(sampleR, meta) : null;
        if (sm && sm.isSurplus50Pct) {
          sustainChip.className = 'cc-node-sustain-pill is-surplus';
          sustainChip.textContent = '✨ 0PT自給OK';
        } else if (sm && sm.isSelfSustaining) {
          sustainChip.className = 'cc-node-sustain-pill is-even';
          sustainChip.textContent = '✓ RP黒字';
        } else {
          sustainChip.className = 'cc-node-sustain-pill is-deficit';
          sustainChip.textContent = '⚠ 複製廃棄 赤字';
        }
      }
    }

    // Build sorted selectable cards list (Originals first, then all unlocked!)
    const unlockedSet = new Set(meta.unlockedParts || Engine.getDefaultUnlockedPartIds());
    const rarOrd = { UR: 4, SSR: 3, SR: 2, R: 1 };
    const selectableParts = Data.PARTS.filter((p) => unlockedSet.has(p.id) || Engine.getStockCount(meta, p.id) > 0).sort(
      (a, b) => {
        const ao = Engine.getOriginalStockCount(meta, a.id) > 0 ? 1 : 0;
        const bo = Engine.getOriginalStockCount(meta, b.id) > 0 ? 1 : 0;
        if (bo !== ao) return bo - ao;
        return rarOrd[b.rarity] - rarOrd[a.rarity];
      }
    );

    // ---- STAGE 2: PLACED CLONING PRESS MACHINE NODES ----
    const linesHost = $('cc-lines-list');
    linesHost.innerHTML = '';

    const placedLineIndices = [];
    for (let i = 0; i < linesUnlocked; i++) {
      const l = cc.lines && cc.lines[i];
      if (l && l.placed) placedLineIndices.push(i);
    }

    if (placedLineIndices.length === 0) {
      const emptyDrop = document.createElement('div');
      emptyDrop.className = 'cc-empty-col-drop';
      emptyDrop.innerHTML = `
        <button class="cc-inv-btn cc-inv-btn--place" type="button">＋ ライン設置 (残${inv.lines.inStock})</button>
      `;
      emptyDrop.querySelector('button').addEventListener('click', doPlaceLine);
      linesHost.appendChild(emptyDrop);
    }

    for (const i of placedLineIndices) {
      const line = cc.lines[i];
      const box = document.createElement('div');
      const job = line.job;
      const moldPart = line.moldPartId ? Data.PART_MAP[line.moldPartId] : null;
      const activeFuel = line.fuelMode === 'rp' && recyclerOpen ? 'rp' : 'pt';
      box.className = `cc-node-box cc-line-card${job ? ' is-running' : moldPart && line.autoEnabled ? ' is-auto' : ''}`;
      const portInCls = activeFuel === 'rp' ? 'cc-port--rp' : 'cc-port--pt';

      if (moldPart) {
        const rar = Data.RARITY[moldPart.rarity] || Data.RARITY.R;
        const rec = Engine.getCloneRecipe(moldPart, meta);
        const caps = Engine.getLineHopperCaps(moldPart, meta);
        const sustain = Engine.getSelfSustainMetrics(moldPart, meta);
        const allocPt = line.allocatedPt || 0;
        const allocRp = line.allocatedRp || 0;
        const activeAlloc = activeFuel === 'rp' ? allocRp : allocPt;
        const activeCost = activeFuel === 'rp' ? rec.rpCost : rec.ptCost;
        const activeCap = activeFuel === 'rp' ? caps.rpCap : caps.ptCap;
        const activeWallet = activeFuel === 'rp' ? meta.recyclePoints || 0 : meta.points || 0;
        const activePct = Math.min(100, Math.round((activeAlloc / Math.max(1, activeCost)) * 100));
        const readyCycles = Math.floor(activeAlloc / Math.max(1, activeCost));
        const canStartManual = !job && activeAlloc + activeWallet >= activeCost;
        const isArmedClear = state.armedClearMoldLine === i;

        let jobHtml = '';
        let statusText = line.autoEnabled ? `🤖 自動(${activeFuel.toUpperCase()})` : '⏸ 手動待機';
        if (job) {
          const remSec = Math.max(0, Math.ceil((job.finishAt - now) / 1000));
          const pct = Engine.clamp(Math.round(((now - job.startedAt) / Math.max(1, job.durationMs)) * 100), 0, 100);
          statusText = `⚙ あと ${Engine.formatCooldownMMSS(remSec)}`;
          jobHtml = `
            <div class="cc-job-bar-wrap">
              <div class="cc-progress-track"><div class="cc-progress-fill" style="width:${pct}%;"></div></div>
              <span class="cc-job-pct">${pct}%</span>
            </div>
          `;
        }

        const sustainNoteHtml =
          activeFuel === 'rp'
            ? `<div class="cc-sustain-note ${
                sustain.isSurplus50Pct ? 'is-surplus' : sustain.isSelfSustaining ? 'is-even' : 'is-deficit'
              }">廃棄+${sustain.clonedRecycleRp} / 消費${sustain.rpCost}RP${
                sustain.isSurplus50Pct ? ' ✨自給' : sustain.isSelfSustaining ? ' ✓黒字' : ' ⚠赤字'
              }</div>`
            : '';

        box.innerHTML = `
          <span class="cc-port cc-port--in ${portInCls}" data-port="line-in-${i}"></span>
          <span class="cc-port cc-port--out cc-port--card" data-port="line-out-${i}"></span>
          <div class="cc-line-head">
            <span class="cc-line-num">🏭 LINE ${i + 1}</span>
            <span class="cc-line-status${job ? ' is-running' : ''}">${statusText}</span>
            <button class="cc-pill-btn${line.autoEnabled ? ' is-active' : ''}" data-cc-act="auto" type="button">自動:${line.autoEnabled ? 'ON' : 'OFF'}</button>
          </div>
          <div class="cc-mold-header">
            ${cardSpriteHtml(moldPart, 'px-icon-sm')}
            <div class="cc-mold-info">
              <div class="cc-mold-title-row">
                <strong style="color:${rar.color};">[${rar.label}] ${moldPart.name}</strong>
                <span class="cc-produced-badge">累計${line.totalProduced || 0}</span>
              </div>
              <div class="cc-mold-sub">${formatDurationLabel(rec.durationSec)} / 枚</div>
            </div>
          </div>
          <div class="cc-fuel-row">
            <button class="cc-fuel-btn${activeFuel === 'pt' ? ' is-active' : ''}" data-cc-fuel="pt" type="button">${ptIconHtml()}PT(${rec.ptCost})</button>
            <button class="cc-fuel-btn cc-fuel-btn--rp${activeFuel === 'rp' ? ' is-active' : ''}" data-cc-fuel="rp" type="button" ${
              recyclerOpen ? '' : 'disabled'
            }>${recyclerOpen ? `♻RP(${rec.rpCost})` : '🔒RP(要研究)'}</button>
          </div>
          ${sustainNoteHtml}
          ${jobHtml}
          <div class="cc-alloc-row">
            <span class="cc-alloc-label">${activeFuel === 'rp' ? 'RP' : 'PT'} <strong>${activeAlloc}</strong>/${activeCost} (待機${readyCycles})</span>
            <div class="cc-mini-track"><div class="cc-mini-fill cc-mini-fill--${activeFuel}" style="width:${activePct}%;"></div></div>
            <div class="cc-alloc-btns">
              <button class="cc-tiny-btn" data-cc-act="alloc-1x" type="button" ${activeWallet <= 0 || activeAlloc >= activeCap ? 'disabled' : ''}>+1</button>
              <button class="cc-tiny-btn" data-cc-act="alloc-max" type="button" ${activeWallet <= 0 || activeAlloc >= activeCap ? 'disabled' : ''}>最大</button>
            </div>
          </div>
          <div class="cc-line-actions">
            ${
              !job
                ? `<button class="primary-cta cc-start-btn" data-cc-act="start" type="button" ${canStartManual ? '' : 'disabled'}>▶ 1枚複製</button>`
                : ''
            }
            ${
              allocPt > 0 || allocRp > 0
                ? '<button class="secondary-btn cc-reclaim-btn" data-cc-act="reclaim" type="button">↩ 回収</button>'
                : ''
            }
            <button class="secondary-btn cc-clear-mold-btn${isArmedClear ? ' is-armed' : ''}" data-cc-act="clear-mold" type="button" ${job ? 'disabled' : ''}>${
              job ? '稼働中' : isArmedClear ? '⚠ 破棄確定' : '🔄 原版変更'
            }</button>
          </div>
        `;

        box.querySelectorAll('[data-cc-fuel]').forEach((btn) => {
          btn.addEventListener('click', () => {
            disarmClearMold();
            const mode = btn.dataset.ccFuel;
            const res = Engine.setCloneLineFuelMode(meta, i, mode, Date.now());
            if (!res.ok) {
              Audio.playUiClick();
              showToast(res.message || '切替できません');
              return;
            }
            Audio.playUiClick();
            announceCloneCompanyEvents(res.tickRes);
            saveMeta();
            renderTopHud();
            renderCloneCompanyView();
            syncCloneCompanyTicker();
          });
        });

        const bindAlloc = (selector, payload) => {
          const btn = box.querySelector(selector);
          if (!btn) return;
          btn.addEventListener('click', () => {
            disarmClearMold();
            Audio.playUiClick();
            const res = Engine.allocateToCloneLine(meta, i, payload, Date.now());
            if (res.ok) {
              announceCloneCompanyEvents(res.tickRes);
              saveMeta();
              renderTopHud();
              renderCloneCompanyView();
              syncCloneCompanyTicker();
            }
          });
        };
        bindAlloc('[data-cc-act="alloc-1x"]', activeFuel === 'rp' ? { rp: rec.rpCost } : { pt: rec.ptCost });
        bindAlloc('[data-cc-act="alloc-max"]', activeFuel === 'rp' ? { rp: caps.rpCap } : { pt: caps.ptCap });
      } else {
        const draftId = state.lineMoldDrafts[i] || '';
        const draftPart = draftId ? Data.PART_MAP[draftId] : null;
        const draftOrigAvail = draftPart ? Engine.getAvailableOriginalForClone(meta, draftPart.id) : 0;

        const optionsHtml = [
          `<option value="">-- 原版にする原本カードを選択 --</option>`,
          ...selectableParts.map((p) => {
            const oAvail = Engine.getAvailableOriginalForClone(meta, p.id);
            const oTotal = Engine.getOriginalStockCount(meta, p.id);
            const c = Engine.getClonedStockCount(meta, p.id);
            const r = Engine.getCloneRecipe(p, meta);
            const sel = draftId === p.id ? ' selected' : '';
            const statusTag =
              oAvail >= 1 ? `原×${oAvail}` : oTotal > 0 ? `装備中` : c > 0 ? `複×${c}不可` : `原本なし`;
            return `<option value="${p.id}"${sel}>[${p.rarity}] ${p.name}（${statusTag}｜${r.ptCost}PT）</option>`;
          }),
        ].join('');

        box.innerHTML = `
          <span class="cc-port cc-port--in ${portInCls}" data-port="line-in-${i}"></span>
          <span class="cc-port cc-port--out cc-port--card" data-port="line-out-${i}"></span>
          <div class="cc-line-head">
            <span class="cc-line-num">🏭 LINE ${i + 1}</span>
            <span class="cc-line-status">原版空きスロット</span>
            <div class="cc-head-right-btns">
              <button class="cc-pill-btn${line.autoEnabled ? ' is-active' : ''}" data-cc-act="auto" type="button">自動:${line.autoEnabled ? 'ON' : 'OFF'}</button>
              <button class="cc-retract-btn" data-cc-act="store-line" type="button" title="インベントリへ収納">📤 収納</button>
            </div>
          </div>
          <div class="cc-install-row">
            ${draftPart ? cardSpriteHtml(draftPart, 'px-icon-xs') : ''}
            <select class="cc-select" data-cc-act="mold-pick">${optionsHtml}</select>
          </div>
          <button class="primary-cta cc-install-btn" data-cc-act="install-mold" type="button" ${draftOrigAvail >= 1 ? '' : 'disabled'}>🔧 原版セット (原本-1)</button>
        `;
      }

      const storeLineBtn = box.querySelector('[data-cc-act="store-line"]');
      if (storeLineBtn) {
        storeLineBtn.addEventListener('click', () => {
          disarmClearMold();
          Audio.playUiClick();
          const res = Engine.storeCloneLineToInventory(meta, i, Date.now());
          if (!res.ok) {
            showToast(res.message || '収納できません');
            return;
          }
          delete state.lineMoldDrafts[i];
          saveMeta();
          showToast(`📤 LINE ${i + 1} を設備インベントリへ収納しました`);
          renderTopHud();
          renderCloneCompanyView();
        });
      }

      const autoBtn = box.querySelector('[data-cc-act="auto"]');
      if (autoBtn) {
        autoBtn.addEventListener('click', () => {
          disarmClearMold();
          Audio.playUiClick();
          const res = Engine.toggleCloneLineAuto(meta, i, Date.now());
          if (res.ok) {
            announceCloneCompanyEvents(res.tickRes);
            saveMeta();
            renderTopHud();
            renderCloneCompanyView();
            syncCloneCompanyTicker();
          }
        });
      }

      const moldSel = box.querySelector('[data-cc-act="mold-pick"]');
      if (moldSel) {
        moldSel.addEventListener('change', () => {
          Audio.playUiClick();
          state.lineMoldDrafts[i] = moldSel.value || '';
          renderCloneCompanyView();
        });
      }

      const installBtn = box.querySelector('[data-cc-act="install-mold"]');
      if (installBtn) {
        installBtn.addEventListener('click', () => {
          disarmClearMold();
          const pid = state.lineMoldDrafts[i] || '';
          const res = Engine.installCloneMold(meta, i, pid, Date.now());
          if (!res.ok) {
            Audio.playUiClick();
            showToast(res.message || '原版をセットできません');
            return;
          }
          delete state.lineMoldDrafts[i];
          if (state.pendingMoldPartId === pid) state.pendingMoldPartId = null;
          Audio.playModuleUnlock();
          announceCloneCompanyEvents(res.tickRes, { quiet: true });
          saveMeta();
          showToast(`🏭 LINE ${i + 1} に ${res.part.name} を原版にセット！（外すまで連続複製！）`);
          renderTopHud();
          renderCloneCompanyView();
          syncCloneCompanyTicker();
        });
      }

      const startBtn = box.querySelector('[data-cc-act="start"]');
      if (startBtn) {
        startBtn.addEventListener('click', () => {
          disarmClearMold();
          const res = Engine.startCloneLineManual(meta, i, Date.now());
          if (!res.ok) {
            Audio.playUiClick();
            showToast(res.message || '複製を開始できません');
            return;
          }
          Audio.playCardClone();
          saveMeta();
          showToast(`🏭 LINE ${i + 1}：${res.part.name} 複製開始（あと${formatDurationLabel(res.job.durationMs / 1000)}）`);
          renderTopHud();
          renderCloneCompanyView();
          syncCloneCompanyTicker();
        });
      }

      const reclaimBtn = box.querySelector('[data-cc-act="reclaim"]');
      if (reclaimBtn) {
        reclaimBtn.addEventListener('click', () => {
          disarmClearMold();
          Audio.playUiClick();
          const res = Engine.reclaimCloneLineAllocation(meta, i);
          if (res.ok) {
            saveMeta();
            showToast(`↩ 回収（+${res.refundedPt}PT / +${res.refundedRp}RP）`);
            renderTopHud();
            renderCloneCompanyView();
          }
        });
      }

      const clearBtn = box.querySelector('[data-cc-act="clear-mold"]');
      if (clearBtn) {
        clearBtn.addEventListener('click', () => {
          Audio.playUiClick();
          if (state.armedClearMoldLine !== i) {
            disarmClearMold();
            state.armedClearMoldLine = i;
            state.armedClearMoldTimer = setTimeout(() => {
              state.armedClearMoldLine = null;
              state.armedClearMoldTimer = null;
              if (state.screen === 'clone-co') renderCloneCompanyView();
            }, 4500);
            showToast('⚠ もう一度タップすると原版を破棄して外します（原本は戻りません）');
            renderCloneCompanyView();
            return;
          }
          disarmClearMold();
          const res = Engine.clearCloneMold(meta, i);
          if (!res.ok) {
            showToast(res.message || '原版を外せません');
            return;
          }
          saveMeta();
          showToast(`🔄 LINE ${i + 1} の原版を外しました`);
          renderTopHud();
          renderCloneCompanyView();
        });
      }

      linesHost.appendChild(box);
    }

    // ---- STAGE 3: PLACED RECYCLE SLEEVE SPLITTER NODES (0..3) ----
    const rSleeves = Array.isArray(cc.recycleSleeves) ? cc.recycleSleeves : [];
    const sleevedSet = new Set(rSleeves.map((s) => s.partId));
    const sleeveBadgeEl = $('cc-sleeve-count-badge');
    if (sleeveBadgeEl) {
      sleeveBadgeEl.textContent = `${inv.sleeves.placed}/${inv.sleeves.owned}`;
      sleeveBadgeEl.style.color = inv.sleeves.owned === 0 ? '#94a3b8' : inv.sleeves.placed >= inv.sleeves.owned ? '#fde047' : '#86efac';
    }

    const sleeveHost = $('cc-recycle-sleeves-list');
    if (sleeveHost) {
      sleeveHost.innerHTML = '';
      if (inv.sleeves.placed === 0) {
        if (maxSleeves === 0) {
          const lockNode = document.createElement('div');
          lockNode.className = 'cc-node-box cc-sleeve-node is-locked';
          lockNode.innerHTML = `
            <div class="cc-node-head">
              <span class="cc-node-title">🔒 スリーブ未解放</span>
              <button class="cc-tiny-btn" type="button">研究 ›</button>
            </div>
          `;
          lockNode.querySelector('button').addEventListener('click', () => jumpToResearch('slots', 1));
          sleeveHost.appendChild(lockNode);
        } else {
          const emptyDrop = document.createElement('div');
          emptyDrop.className = 'cc-empty-col-drop';
          emptyDrop.innerHTML = `
            <button class="cc-inv-btn cc-inv-btn--place" type="button">＋ スリーブ設置 (残${inv.sleeves.inStock})</button>
          `;
          emptyDrop.querySelector('button').addEventListener('click', doPlaceSleeve);
          sleeveHost.appendChild(emptyDrop);
        }
      } else {
        const modeLabels = { all: '全在庫', cloned_only: '複製のみ', original_only: '原本のみ' };
        const pctChoices = (Data.CLONE_COMPANY_CONFIG && Data.CLONE_COMPANY_CONFIG.recycleSleevePercents) || [10, 25, 50, 75, 100];
        const addable = selectableParts.filter((p) => !sleevedSet.has(p.id));

        for (let sIdx = 0; sIdx < inv.sleeves.placed; sIdx++) {
          const entry = rSleeves[sIdx] || null;
          if (entry && Data.PART_MAP[entry.partId]) {
            const sp = Data.PART_MAP[entry.partId];
            const pct = entry.percent !== undefined ? entry.percent : 100;
            const keepPct = 100 - pct;
            const qCnt = entry.queuedCount || 0;
            const acc = entry.ratioAcc || 0;
            const node = document.createElement('div');
            node.className = 'cc-node-box cc-sleeve-node is-active';
            node.innerHTML = `
              <span class="cc-port cc-port--in cc-port--card" data-port="sleeve-in-${sIdx}"></span>
              <span class="cc-port cc-port--out cc-port--rec" data-port="sleeve-out-${sIdx}"></span>
              <div class="cc-sleeve-card-top">
                ${cardSpriteHtml(sp, 'px-icon-xs')}
                <span class="cc-sleeve-chip-name">${sp.name}</span>
                <button class="cc-sleeve-mode-btn" data-sl-act="mode" type="button">${modeLabels[entry.mode || 'all'] || '全在庫'}</button>
                <button class="cc-sleeve-rm-btn" data-sl-act="remove" type="button" title="カード解除">✕</button>
                <button class="cc-retract-btn cc-retract-btn--sm" data-sl-act="store" type="button" title="インベントリへ収納">📤</button>
              </div>
              <div class="cc-split-bar">
                <span class="cc-split-keep" style="width:${keepPct}%;">${keepPct > 18 ? `保管${keepPct}%` : ''}</span>
                <span class="cc-split-rec" style="width:${pct}%;">${pct > 18 ? `廃棄${pct}%` : ''}</span>
              </div>
              <div class="cc-sleeve-pct-pills">
                ${pctChoices.map((val) => `<button class="cc-sleeve-pct-btn${pct === val ? ' is-active' : ''}" data-sl-pct="${val}" type="button">${val}%</button>`).join('')}
              </div>
              <div class="cc-sleeve-ratio-note">${pct >= 100 ? '余剰を全投入' : qCnt > 0 ? `投入待ち ${qCnt}枚 (次${acc}%)` : `割合ゲージ ${acc}/100%`}</div>
            `;
            node.querySelector('[data-sl-act="mode"]').addEventListener('click', () => {
              Audio.playUiClick();
              const res = Engine.cycleRecycleSleeveMode(meta, sp.id, Date.now());
              if (res.ok) {
                announceCloneCompanyEvents(res.tickRes);
                saveMeta();
                renderTopHud();
                renderCloneCompanyView();
                syncCloneCompanyTicker();
              }
            });
            node.querySelectorAll('[data-sl-pct]').forEach((btn) => {
              btn.addEventListener('click', () => {
                Audio.playUiClick();
                const res = Engine.setRecycleSleevePercent(meta, sp.id, Number(btn.dataset.slPct), Date.now());
                if (res.ok) {
                  announceCloneCompanyEvents(res.tickRes);
                  saveMeta();
                  renderTopHud();
                  renderCloneCompanyView();
                  syncCloneCompanyTicker();
                }
              });
            });
            node.querySelector('[data-sl-act="remove"]').addEventListener('click', () => {
              Audio.playUiClick();
              Engine.setCardRecycleSleeve(meta, sp.id, false, { nowMs: Date.now() });
              saveMeta();
              renderCloneCompanyView();
            });
            node.querySelector('[data-sl-act="store"]').addEventListener('click', () => {
              Audio.playUiClick();
              const res = Engine.storeRecycleSleeveToInventory(meta, sIdx, Date.now());
              if (res.ok) {
                saveMeta();
                showToast('📤 分配スリーブを設備インベントリへ収納しました');
                renderCloneCompanyView();
              }
            });
            sleeveHost.appendChild(node);
          } else {
            // Empty PLACED Sleeve Splitter Slot (ready to assign a card OR retract back to Inventory!)
            const draftPid = state.sleeveDrafts.partId || '';
            const draftPct = state.sleeveDrafts.percent || 50;
            const emptyNode = document.createElement('div');
            emptyNode.className = 'cc-node-box cc-sleeve-node cc-sleeve-node--add';
            emptyNode.innerHTML = `
              <span class="cc-port cc-port--in cc-port--card" data-port="sleeve-in-${sIdx}"></span>
              <span class="cc-port cc-port--out cc-port--rec" data-port="sleeve-out-${sIdx}"></span>
              <div class="cc-node-head">
                <span class="cc-node-title"><img src="assets/pixel/icons/ui_recycle_sleeve.png" alt="" class="px-sprite px-ui-icon px-ui-icon--xs" />スリーブ #${sIdx + 1}（空き）</span>
                <button class="cc-retract-btn" data-sl-act="store-empty" type="button">📤 収納</button>
              </div>
              ${
                !recyclerOpen
                  ? `<div class="cc-node-desc">⚠ 自動廃棄には「♻ リサイクル研究 Lv.1」が必要です</div>
                     <button class="cc-tiny-btn" data-sl-act="go-rec" type="button">🔬 リサイクル研究へ ›</button>`
                  : `<select class="cc-select" data-add-sl="part">
                       <option value="">-- 自動廃棄カード選択 --</option>
                       ${addable
                         .map((p) => {
                           const rC = Engine.getRecycleRecipe(p, meta, 'cloned');
                           return `<option value="${p.id}"${draftPid === p.id ? ' selected' : ''}>[${p.rarity}] ${p.name} (複+${rC.rpYield}RP)</option>`;
                         })
                         .join('')}
                     </select>
                     <div class="cc-sleeve-add-foot">
                       <select class="cc-select cc-sleeve-pct-select" data-add-sl="pct">
                         ${[100, 75, 50, 25, 10]
                           .map((v) => `<option value="${v}"${draftPct === v ? ' selected' : ''}>割合 ${v}%</option>`)
                           .join('')}
                       </select>
                       <button class="cc-tiny-btn cc-tiny-btn--orig" data-add-sl="go" type="button" ${addable.length === 0 ? 'disabled' : ''}>＋割当</button>
                     </div>`
              }
            `;
            emptyNode.querySelector('[data-sl-act="store-empty"]').addEventListener('click', () => {
              Audio.playUiClick();
              const res = Engine.storeRecycleSleeveToInventory(meta, null, Date.now());
              if (res.ok) {
                saveMeta();
                showToast('📤 空き分配スリーブを設備インベントリへ収納しました');
                renderCloneCompanyView();
              } else {
                showToast(res.message || '収納できません');
              }
            });
            const goRecBtn = emptyNode.querySelector('[data-sl-act="go-rec"]');
            if (goRecBtn) {
              goRecBtn.addEventListener('click', () => jumpToResearch('recycler', 1));
            }
            const pSel = emptyNode.querySelector('[data-add-sl="part"]');
            const pctSel = emptyNode.querySelector('[data-add-sl="pct"]');
            const goBtn = emptyNode.querySelector('[data-add-sl="go"]');
            if (pSel && pctSel && goBtn) {
              pSel.addEventListener('change', () => {
                state.sleeveDrafts.partId = pSel.value;
              });
              pctSel.addEventListener('change', () => {
                state.sleeveDrafts.percent = Number(pctSel.value) || 50;
              });
              goBtn.addEventListener('click', () => {
                const pid = pSel.value;
                const pctVal = Number(pctSel.value) || 50;
                if (!pid) {
                  Audio.playUiClick();
                  showToast('自動リサイクルするカードを選択してください');
                  return;
                }
                const res = Engine.setCardRecycleSleeve(meta, pid, true, { mode: 'all', percent: pctVal, nowMs: Date.now() });
                if (!res.ok) {
                  Audio.playUiClick();
                  showToast(res.message || '割当できません');
                  return;
                }
                state.sleeveDrafts.partId = '';
                Audio.playUiClick();
                announceCloneCompanyEvents(res.tickRes);
                saveMeta();
                renderTopHud();
                renderCloneCompanyView();
                syncCloneCompanyTicker();
              });
            }
            sleeveHost.appendChild(emptyNode);
          }
        }
      }
    }

    // ---- STAGE 4: INDIVIDUALLY PLACED RECYCLER FURNACE NODES + MANUAL FEED PANEL ----
    const rJobs = cc.recycleJobs || [];
    const furnacesHost = $('cc-furnaces-list');
    const furnacePanel = $('cc-node-furnace');
    const recLockedEl = $('cc-recycler-locked-msg');
    const recBodyEl = $('cc-recycler-body');
    const recRateNote = $('cc-recycle-rate-note');

    if (furnacesHost) {
      furnacesHost.innerHTML = '';
      if (recyclerOpen && inv.furnaces.placed === 0) {
        const emptyDrop = document.createElement('div');
        emptyDrop.className = 'cc-empty-col-drop';
        emptyDrop.innerHTML = `
          <button class="cc-inv-btn cc-inv-btn--place" type="button">＋ 炉を設置 (残${inv.furnaces.inStock})</button>
        `;
        emptyDrop.querySelector('button').addEventListener('click', doPlaceFurnace);
        furnacesHost.appendChild(emptyDrop);
      } else if (recyclerOpen && inv.furnaces.placed > 0) {
        for (let fIdx = 0; fIdx < inv.furnaces.placed; fIdx++) {
          const rj = rJobs[fIdx] || null;
          const fNode = document.createElement('div');
          fNode.className = `cc-node-box cc-furnace-node${rj ? ' is-running' : ''}`;
          if (rj) {
            const rp = Data.PART_MAP[rj.partId];
            const remSec = Math.max(0, Math.ceil((rj.finishAt - now) / 1000));
            const pct = Engine.clamp(Math.round(((now - rj.startedAt) / Math.max(1, rj.durationMs)) * 100), 0, 100);
            fNode.innerHTML = `
              <span class="cc-port cc-port--in cc-port--rec" data-port="furnace-in-${fIdx}"></span>
              <span class="cc-port cc-port--out cc-port--rp" data-port="furnace-out-${fIdx}"></span>
              <div class="cc-line-head">
                <span class="cc-line-num">🔥 炉 #${fIdx + 1}</span>
                <span class="cc-line-status is-running">解体中 ${Engine.formatCooldownMMSS(remSec)}</span>
              </div>
              <div class="cc-recycle-job">
                ${rp ? cardSpriteHtml(rp, 'px-icon-xs') : ''}
                <div class="cc-job-info">
                  <div class="cc-job-title">
                    <span class="cc-src-tag cc-src-tag--${rj.source}">${rj.source === 'original' ? '原' : '複'}</span>
                    <strong>${rp ? rp.name : rj.partId}</strong>
                    <span style="color:#86efac;">+${rj.rpYield}RP</span>
                  </div>
                  <div class="cc-progress-track"><div class="cc-progress-fill cc-progress-fill--rp" style="width:${pct}%;"></div></div>
                </div>
              </div>
            `;
          } else {
            fNode.innerHTML = `
              <span class="cc-port cc-port--in cc-port--rec" data-port="furnace-in-${fIdx}"></span>
              <span class="cc-port cc-port--out cc-port--rp" data-port="furnace-out-${fIdx}"></span>
              <div class="cc-line-head">
                <span class="cc-line-num">🔥 炉 #${fIdx + 1}</span>
                <span class="cc-line-status">待機</span>
                <button class="cc-retract-btn" data-fn-act="store" type="button" title="インベントリへ収納">📤 収納</button>
              </div>
            `;
            fNode.querySelector('[data-fn-act="store"]').addEventListener('click', () => {
              Audio.playUiClick();
              const res = Engine.storeFurnaceToInventory(meta, Date.now());
              if (!res.ok) {
                showToast(res.message || '収納できません');
                return;
              }
              saveMeta();
              showToast('📤 リサイクル炉を設備インベントリへ収納しました');
              renderCloneCompanyView();
            });
          }
          furnacesHost.appendChild(fNode);
        }
      }
    }

    if (!recyclerOpen) {
      if (furnacePanel) furnacePanel.style.display = '';
      $('cc-recycle-slots-badge').textContent = '未開発';
      if (recRateNote) recRateNote.textContent = 'リサイクル研究 Lv.1 で解放';
      if (recLockedEl) recLockedEl.style.display = '';
      if (recBodyEl) recBodyEl.style.display = 'none';
      requestAnimationFrame(drawCloneNodeWires);
      return;
    }

    if (inv.furnaces.placed === 0) {
      if (furnacePanel) furnacePanel.style.display = 'none';
      requestAnimationFrame(drawCloneNodeWires);
      return;
    }

    if (furnacePanel) furnacePanel.style.display = '';
    if (recLockedEl) recLockedEl.style.display = 'none';
    if (recBodyEl) recBodyEl.style.display = '';
    $('cc-recycle-slots-badge').textContent = `${rJobs.length}/${inv.furnaces.placed}炉稼働`;
    if (recRateNote) {
      const recLv = Engine.getCloneResearchLevel(meta, 'recycler');
      const rCfg = Data.CLONE_COMPANY_CONFIG.research.recycler;
      const om = Math.round((rCfg.origYieldMults[recLv] || 1) * 100);
      const cm = Math.round((rCfg.clonedYieldMults[recLv] || 0.5) * 100);
      recRateNote.textContent = `Lv.${recLv}（原本${om}% / 複製${cm}%）`;
    }

    const pickerHost = $('cc-recycle-picker');
    pickerHost.innerHTML = '';
    const allRecyclableCatalog = getAllCatalogAndForgedParts(meta);
    const ownedRecyclable = allRecyclableCatalog.filter(
      (p) =>
        Engine.getAvailableCardsForRecycle(meta, p.id, 'original') > 0 ||
        Engine.getAvailableCardsForRecycle(meta, p.id, 'cloned') > 0
    );
    if (ownedRecyclable.length === 0) {
      pickerHost.innerHTML = '<div class="cc-empty-hint">余剰カードなし</div>';
    } else {
      const recyclerFull = rJobs.length >= inv.furnaces.placed;
      for (const p of ownedRecyclable) {
        const origFree = Engine.getAvailableCardsForRecycle(meta, p.id, 'original');
        const cloneFree = Engine.getAvailableCardsForRecycle(meta, p.id, 'cloned');
        const rOrig = Engine.getRecycleRecipe(p, meta, 'original');
        const rClone = Engine.getRecycleRecipe(p, meta, 'cloned');
        const rar = Data.RARITY[p.rarity];
        const row = document.createElement('div');
        row.className = 'cc-recycle-pick-row';
        row.innerHTML = `
          <div class="cc-recycle-pick-left">
            ${cardSpriteHtml(p, 'px-icon-xs')}
            <span style="color:${rar.color};font-family:var(--mono);font-size:9.5px;font-weight:700;">${rar.label}</span>
            <strong class="cc-recycle-pick-name">${p.name}</strong>
          </div>
          <div class="cc-recycle-pick-btns">
            ${
              cloneFree > 0
                ? `<button class="cc-tiny-btn cc-tiny-btn--clone" data-rc-src="cloned" type="button" ${recyclerFull ? 'disabled' : ''}>複×${cloneFree} +${rClone.rpYield}RP</button>`
                : ''
            }
            ${
              origFree > 0
                ? `<button class="cc-tiny-btn cc-tiny-btn--orig" data-rc-src="original" type="button" ${recyclerFull ? 'disabled' : ''}>原×${origFree} +${rOrig.rpYield}RP</button>`
                : ''
            }
          </div>
        `;
        row.querySelectorAll('[data-rc-src]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const src = btn.dataset.rcSrc;
            const res = Engine.startCardRecycle(meta, p.id, src, Date.now());
            if (!res.ok) {
              Audio.playUiClick();
              showToast(res.message || 'リサイクルできません');
              return;
            }
            Audio.playUiClick();
            saveMeta();
            renderTopHud();
            renderCloneCompanyView();
            syncCloneCompanyTicker();
          });
        });
        pickerHost.appendChild(row);
      }
    }

    requestAnimationFrame(drawCloneNodeWires);
  }

  function renderCloneForgerView() {
    const meta = state.meta;
    if (!meta || !Engine.isForgerUnlocked(meta)) return;
    const forgerLv = Engine.getCloneResearchLevel(meta, 'forger');
    const lvBadge = $('cc-forger-lv-badge');
    if (lvBadge) lvBadge.textContent = `Lv.${forgerLv}`;

    // Sanitize selected ingredient IDs against current unequipped stock
    const usedCounts = {};
    const validSelected = [];
    for (const pid of state.forgerSelectedIds || []) {
      if (validSelected.length >= 4) break;
      const p = Data.PART_MAP[pid];
      if (!p) continue;
      const avail = Engine.getAvailableCardsForForge(meta, pid);
      const cur = usedCounts[pid] || 0;
      if (cur < avail) {
        usedCounts[pid] = cur + 1;
        validSelected.push(pid);
      }
    }
    state.forgerSelectedIds = validSelected;

    // 1) Render 4 Mixer Slots
    const slotsEl = $('cc-forger-slots');
    if (slotsEl) {
      slotsEl.innerHTML = '';
      for (let i = 0; i < 4; i++) {
        const pid = validSelected[i] || null;
        const p = pid ? Data.PART_MAP[pid] : null;
        const slot = document.createElement('button');
        slot.type = 'button';
        slot.className = `cc-forger-slot${p ? ' is-filled' : ''}`;
        if (p) {
          const rar = Data.RARITY[p.rarity];
          slot.innerHTML = `
            ${cardSpriteHtml(p, 'px-icon-sm')}
            <span class="cc-forger-slot-name" style="color:${rar.color};">[${rar.label}] ${p.name}</span>
            <span style="font-size:9.5px;color:#fda4af;">タップで外す</span>
          `;
          slot.addEventListener('click', () => {
            Audio.playUiClick();
            state.forgerSelectedIds.splice(i, 1);
            renderCloneForgerView();
          });
        } else {
          slot.innerHTML = `
            <span style="font-size:14px;opacity:0.65;">${i < 2 ? '🧪' : '＋'}</span>
            <span>素材枠 ${i + 1}${i < 2 ? ' (必須)' : ' (任意)'}</span>
          `;
        }
        slotsEl.appendChild(slot);
      }
    }

    // 2) Cost & Execute Button
    const selCount = validSelected.length;
    const rpCost = Engine.getForgeRpCost(meta, Math.max(2, selCount));
    const curRp = Math.floor(meta.recyclePoints || 0);
    const canRun = selCount >= 2 && selCount <= 4 && curRp >= rpCost;
    const costInfoEl = $('cc-forger-cost-info');
    if (costInfoEl) {
      costInfoEl.innerHTML =
        selCount < 2
          ? `素材をあと <strong>${2 - selCount}枚</strong> 選んでください（2枚で ♻${rpCost}RP）`
          : curRp < rpCost
          ? `<span style="color:#fda4af;">♻RP不足：必要 ${rpCost}RP ／ 所持 ${curRp}RP（リサイクルで貯めよう）</span>`
          : `選択 ${selCount}枚 ｜ 消費 <strong>♻${rpCost}RP</strong>（所持 ${curRp}RP）`;
    }
    const runBtn = $('btn-cc-forger-run');
    if (runBtn) {
      runBtn.disabled = !canRun;
      runBtn.textContent = selCount >= 2 ? `🧪 ミキサー起動 (♻${rpCost}RP)` : '🧪 ミキサー起動';
    }
    const clearBtn = $('btn-cc-forger-clear');
    if (clearBtn) {
      clearBtn.disabled = selCount === 0;
    }

    // 3) Available Stock Picker
    const pickerEl = $('cc-forger-picker');
    if (pickerEl) {
      pickerEl.innerHTML = '';
      const allParts = getAllCatalogAndForgedParts(meta);
      const availParts = allParts.filter((p) => Engine.getAvailableCardsForForge(meta, p.id) > 0);
      if (availParts.length === 0) {
        pickerEl.innerHTML = '<div class="cc-empty-hint">投入できる未装着カードがありません（射的や複製で増やそう）</div>';
      } else {
        for (const p of availParts) {
          const totalAvail = Engine.getAvailableCardsForForge(meta, p.id);
          const alreadyPicked = usedCounts[p.id] || 0;
          const remain = Math.max(0, totalAvail - alreadyPicked);
          const rar = Data.RARITY[p.rarity];
          const row = document.createElement('div');
          row.className = 'cc-forger-pick-row';
          row.innerHTML = `
            <div class="cc-forger-pick-info">
              ${cardSpriteHtml(p, 'px-icon-xs')}
              <span style="color:${rar.color};font-family:var(--mono);font-size:9.5px;font-weight:700;">${rar.label}</span>
              <span class="cc-forger-pick-title">${p.name}</span>
              <span style="font-size:9.5px;color:#94a3b8;flex-shrink:0;">残${remain}</span>
            </div>
            <button class="cc-tiny-btn cc-tiny-btn--clone" type="button" ${remain <= 0 || selCount >= 4 ? 'disabled' : ''}>＋投入</button>
          `;
          row.querySelector('button').addEventListener('click', () => {
            if (remain <= 0 || state.forgerSelectedIds.length >= 4) return;
            Audio.playCardPlace();
            state.forgerSelectedIds.push(p.id);
            renderCloneForgerView();
          });
          pickerEl.appendChild(row);
        }
      }
    }

    // 4) Owned Forged Cards Vault
    const vaultEl = $('cc-forged-vault-list');
    const countEl = $('cc-forged-count');
    const ownedForged = (meta.forgedCards || [])
      .map((fc) => Data.PART_MAP[fc.id])
      .filter((p) => p && Engine.getStockCount(meta, p.id) > 0);
    if (countEl) countEl.textContent = String(ownedForged.length);
    if (vaultEl) {
      vaultEl.innerHTML = '';
      if (ownedForged.length === 0) {
        vaultEl.innerHTML = '<div class="cc-empty-hint">まだ偽造カードはありません（ミキサーで作成するとここに並び、装備画面から持ち込めます）</div>';
      } else {
        for (const fp of [...ownedForged].reverse()) {
          const rar = Data.RARITY[fp.rarity];
          const cost = Engine.getCardSlotCost(fp);
          const eq = Engine.getEquippedCountInDeck(meta, fp.id) > 0;
          const row = document.createElement('div');
          row.className = 'cc-forger-pick-row';
          row.innerHTML = `
            <div class="cc-forger-pick-info">
              ${cardSpriteHtml(fp, 'px-icon-sm')}
              <div style="min-width:0;flex:1;">
                <div class="cc-forger-pick-title" style="color:${rar.color};">[${rar.label}·${cost}枠] ${fp.name} ${eq ? '<span class="equip-e-inline">E</span>' : ''}</div>
                <div style="font-size:9.5px;color:#e9d5ff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${fp.mainEffect(1)}</div>
              </div>
            </div>
            <button class="rates-btn" type="button">詳細</button>
          `;
          row.querySelector('button').addEventListener('click', () => {
            openCardCloseup(fp, { lv: 1, displayLv: 1, showDeckAction: true });
          });
          vaultEl.appendChild(row);
        }
      }
    }
  }

  function renderUraBoxView() {
    const meta = state.meta;
    const uraOpen = Engine.isUraUnlocked(meta);
    const compOpen = Engine.areGrandComplicationsUnlocked(meta);
    Engine.syncEquippedGems(meta);

    const gemsSec = $('ura-gems-section');
    const compsSec = $('ura-complications-section');
    $('unified-ura-slots').style.display = uraOpen ? '' : 'none';
    if (gemsSec) gemsSec.style.display = uraOpen ? '' : 'none';
    if (compsSec) compsSec.style.display = compOpen ? '' : 'none';

    if (uraOpen) {
      const maxSlots = (Data.URA_CONFIG && Data.URA_CONFIG.maxGemSlots) || 3;
      const unlockedSlots = meta.gemSlotsUnlocked || 0;
      const nextCost = Engine.getNextGemSlotCost(meta);

      $('gem-slot-badge').textContent = `${unlockedSlots}/${maxSlots}枠`;
      const drillBtn = $('btn-unlock-gem-slot');
      if (nextCost === null) {
        drillBtn.textContent = '✓ 最大(3枠)開孔済';
        drillBtn.disabled = true;
      } else {
        drillBtn.innerHTML = `${ptIconHtml()}スロット開孔 (${nextCost}PT)`;
        drillBtn.disabled = (meta.points || 0) < nextCost;
      }

      const eqRow = $('equipped-gems-row');
      eqRow.innerHTML = '';
      for (let i = 0; i < maxSlots; i++) {
        const box = document.createElement('button');
        box.type = 'button';
        if (i >= unlockedSlots) {
          box.className = 'gem-slot-box is-locked';
          box.disabled = true;
          box.innerHTML = `<span>🔒 枠${i + 1}</span><span>未開孔</span>`;
        } else {
          const gid = meta.equippedGems[i];
          const gem = gid ? Data.GEM_MAP[gid] : null;
          if (gem) {
            box.className = 'gem-slot-box is-filled';
            box.style.borderColor = gem.color;
            box.innerHTML = `${gemSpriteHtml(gem, 'gem-sprite-md')}<strong style="font-size:9.5px;">${gem.name}</strong><span style="font-size:9.5px;color:#fda4af;">タップで外す</span>`;
            box.addEventListener('click', () => {
              Audio.playUiClick();
              Engine.unequipGem(meta, i);
              saveMeta();
              renderBoxScreen();
            });
            bindTooltipTrigger(box, () => ({
              name: `${gem.icon} ${gem.name}`,
              tag: `スロット${i + 1}装着中（非消耗）`,
              tagColor: gem.color,
              desc: `${gem.desc}\n（消耗しない永続レリック・1ランにつき1度発動可能）`,
            }));
          } else {
            box.className = 'gem-slot-box is-open';
            box.innerHTML = `<span>💎 枠${i + 1}</span><span style="font-size:9.5px;color:#94a3b8;">空き</span>`;
          }
        }
        eqRow.appendChild(box);
      }

      const stockGrid = $('gem-stock-grid');
      stockGrid.innerHTML = '';
      for (const gem of Data.GEMS || []) {
        const owned = Boolean(meta.gemStock && meta.gemStock[gem.id] > 0);
        const eqIdx = (meta.equippedGems || []).indexOf(gem.id);
        const isEquipped = eqIdx >= 0;
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `gem-stock-card${owned ? ' is-owned' : ' is-empty'}${isEquipped ? ' is-equipped' : ''}`;
        if (owned) card.style.borderColor = gem.color;
        card.innerHTML = `
          ${gemSpriteHtml(gem, 'gem-sprite-lg')}
          <span style="font-weight:700;line-height:1.2;">${gem.shortName || gem.name}</span>
          <span style="font-family:var(--mono);font-size:9.5px;color:${
            isEquipped ? '#fde047' : owned ? '#86efac' : '#94a3b8'
          };">${isEquipped ? '✓ 装着中' : owned ? '所持済・非消耗' : '未入手'}</span>
        `;
        card.addEventListener('click', () => {
          if (!owned) {
            Audio.playUiClick();
            showToast(`${gem.icon} ${gem.name}：${gem.desc}（裏ステージ2面クリア毎に未所持ジェムを入手！）`);
            return;
          }
          if (isEquipped) {
            Audio.playUiClick();
            Engine.unequipGem(meta, eqIdx);
            saveMeta();
            showToast(`${gem.icon} ${gem.name} を外しました`);
            renderBoxScreen();
            return;
          }
          const res = Engine.equipGem(meta, gem.id);
          if (!res.ok) {
            Audio.playUiClick();
            showToast(res.message || '装備できません');
            return;
          }
          Audio.playUiClick();
          saveMeta();
          showToast(`${gem.icon} ${gem.name} を時計に装着！`);
          renderBoxScreen();
        });
        bindTooltipTrigger(card, () => ({
          name: `${gem.icon} ${gem.name}`,
          tag: isEquipped ? '装着中（非消耗）' : owned ? '永続所持（各1個限定）' : '裏ステージ2面毎に入手',
          tagColor: gem.color,
          desc: `${gem.desc}\n（消耗品ではなく各1個限定・装着中は毎ラン1回発動可能）`,
        }));
        stockGrid.appendChild(card);
      }
    }

    const compList = $('complications-list');
    compList.innerHTML = '';
    if (compOpen) {
      $('complications-progress-badge').textContent = '✓ 三大機構 解放済！';
      for (const c of Data.GRAND_COMPLICATIONS || []) {
        const enabled = Boolean(meta.complicationsEnabled && meta.complicationsEnabled[c.id]);
        const row = document.createElement('div');
        row.className = 'comp-row is-unlocked';
        row.innerHTML = `
          <div class="comp-row-main">
            <div class="comp-sprite-frame">${complicationSpriteHtml(c, 'comp-sprite-img')}</div>
            <div class="comp-row-info">
              <div class="comp-row-title">${c.name}</div>
              <div class="comp-row-desc">${c.desc}</div>
            </div>
          </div>
          <button class="comp-toggle-btn${enabled ? ' is-on' : ''}" type="button">
            ${enabled ? 'ON' : 'OFF'}
          </button>
        `;
        const togBtn = row.querySelector('.comp-toggle-btn');
        if (togBtn) {
          togBtn.addEventListener('click', () => {
            const res = Engine.toggleComplication(meta, c.id);
            if (!res.ok) return;
            Audio.playUiClick();
            saveMeta();
            showToast(`${c.icon} ${c.name}：${res.enabled ? 'ON' : 'OFF'}`);
            renderUraBoxView();
          });
        }
        compList.appendChild(row);
      }
    }
  }

  function renderCardBoxView() {
    const meta = state.meta;
    const cloneBanner = $('clone-co-banner');
    if (cloneBanner) {
      cloneBanner.style.display = Engine.isCardCloneUnlocked(meta) ? 'flex' : 'none';
    }
    const baseCap = Data.SHATEKI_CONFIG.baseStarterSlots || 3;
    const slotLimit = Engine.getStarterSlotLimit(meta);
    const usedCost = Engine.getUsedStarterSlotCost(meta);
    const usingUrCharm = Engine.isStarterUsingUrCharmSlot(meta);
    const unlockedSleeves = Engine.getUnlockedSleeveCounts(meta);
    const usedSleeves = Engine.getUsedSleeveCounts(meta);
    const hasAnySleeve = unlockedSleeves.guard + unlockedSleeves.gold + unlockedSleeves.gold_guard > 0;
    const hasEmptyGG = Engine.hasEmptyGoldGuardSlot(meta);

    $('slot-count-badge').textContent = `${usedCost}/${slotLimit}枠`;
    const urNote = $('ur-cap-limit-note');
    if (urNote) urNote.style.display = usingUrCharm ? 'block' : 'none';

    const sleeveInvEl = $('sleeve-inventory-pills');
    sleeveInvEl.innerHTML = `
      <span class="sleeve-pill sleeve-pill--guard is-interactive${unlockedSleeves.guard > 0 ? ' is-unlocked' : ''}" data-sleeve-info="guard" role="button" tabindex="0">🛡${usedSleeves.guard}/${unlockedSleeves.guard}</span>
      <span class="sleeve-pill sleeve-pill--gold is-interactive${unlockedSleeves.gold > 0 ? ' is-unlocked' : ''}" data-sleeve-info="gold" role="button" tabindex="0">✨${usedSleeves.gold}/${unlockedSleeves.gold}</span>
      <span class="sleeve-pill sleeve-pill--gold_guard is-interactive${unlockedSleeves.gold_guard > 0 ? ' is-unlocked' : ''}" data-sleeve-info="gold_guard" role="button" tabindex="0">👑${usedSleeves.gold_guard}/${unlockedSleeves.gold_guard}</span>
    `;
    sleeveInvEl.querySelectorAll('[data-sleeve-info]').forEach((el) => {
      const key = el.dataset.sleeveInfo;
      const sd = Data.SLEEVE_TYPES[key];
      if (!sd) return;
      const unlockHintMap = {
        guard: '3・6・9連続クリアで最大3枠解放',
        gold: '4・8連続クリアで最大2枠解放',
        gold_guard: '裏STAGE 10制覇で1枠解放',
      };
      bindTooltipTrigger(el, () => ({
        name: `${sd.icon} ${sd.name}`,
        tag: `所持 ${unlockedSleeves[key]}/${sd.maxOwned}`,
        tagColor: sd.color,
        desc: `${sd.desc}\n解放条件：${unlockHintMap[key]}`,
      }));
    });

    const deckSyn = Engine.getDeckArchetypeSummary(meta);
    renderResonanceBadges($('deck-resonance-bar'), deckSyn.active);

    const slotsEl = $('starter-slots-grid');
    slotsEl.innerHTML = '';
    const displaySlotCount = meta.deckSlots.length || baseCap;

    for (let i = 0; i < displaySlotCount; i++) {
      const box = document.createElement('div');
      const slot = meta.deckSlots[i] || { partId: null, sleeve: null };
      const part = slot && slot.partId ? Data.PART_MAP[slot.partId] : null;
      const sleeveKey = slot ? slot.sleeve : null;
      const sleeveDef = sleeveKey ? Data.SLEEVE_TYPES[sleeveKey] : null;
      const isOccupiedByCost = !part && (usingUrCharm || usedCost >= baseCap);

      box.className = `starter-slot${part ? ' is-filled' : isOccupiedByCost ? ' is-locked' : ''}${
        sleeveKey ? ` is-sleeve-${sleeveKey}` : ''
      }${state.justPlacedSlotIdx === i ? ' is-slot-placed' : ''}`;

      const sleeveLabel = sleeveDef ? sleeveDef.shortName : hasAnySleeve ? '+スリーブ' : 'スリーブ';
      const cost = part ? Engine.getCardSlotCost(part) : 0;
      const slotEffCd = part ? Engine.getEffectiveCardCooldown(meta, part, sleeveKey) : 0;
      const slotCdTag = part
        ? sleeveDef && sleeveDef.ignoresCooldown
          ? '連投OK'
          : `クリア後 ${slotEffCd}戦休み`
        : '';
      const emptyLabel = usingUrCharm
        ? 'URで満枠(👑-1)'
        : usedCost >= baseCap
        ? `満枠 (${usedCost}/${baseCap}枠)`
        : `空き (残${baseCap - usedCost}枠)`;
      box.innerHTML = `
        <div class="slot-top-row">
          <button class="slot-sleeve-btn${sleeveKey ? ` slot-sleeve-btn--${sleeveKey}` : ''}" type="button">${sleeveLabel}</button>
          ${part ? '<button class="slot-remove-btn" data-card-sfx="1" type="button">✕</button>' : `<span class="slot-label">初期${i + 1}</span>`}
        </div>
        ${
          part
            ? `<div class="slot-card-row">
                <span class="slot-card-thumb${sleeveKey ? ` is-sleeved-${sleeveKey}` : ''}">${cardSpriteHtml(part, 'px-icon-sm')}</span>
                <div style="min-width:0;">
                  <div class="slot-card-name">${part.name}</div>
                  <div class="slot-card-sub">${cost}枠${part.rarity === 'UR' ? '·👑-1' : ''} ${sleeveDef ? sleeveDef.badge : `×${Engine.getStockCount(meta, part.id)}`} · ${slotCdTag}</div>
                </div>
              </div>`
            : `<div class="slot-card-name" style="color:var(--text-muted);">${emptyLabel}</div>`
        }
      `;

      box.querySelector('.slot-sleeve-btn').addEventListener('click', () => {
        const res = Engine.cycleSlotSleeve(meta, i);
        if (!res.ok) {
          showToast(res.message || '連続クリア実績でスリーブ解放！');
          return;
        }
        Audio.playUiClick();
        saveMeta();
        const sd = res.sleeve ? Data.SLEEVE_TYPES[res.sleeve] : null;
        showToast(sd ? `枠${i + 1}：${sd.name}（${sd.badge}）` : `枠${i + 1}：スリーブ解除`);
        renderBoxScreen();
      });

      const remBtn = box.querySelector('.slot-remove-btn');
      if (remBtn) {
        remBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          Audio.playCardDeal(0);
          Engine.removeDeckSlot(meta, i);
          saveMeta();
          renderBoxScreen();
        });
      }

      if (part) {
        box.addEventListener('click', (e) => {
          if (e.target.closest('button')) return;
          const isGold = Boolean(sleeveDef && sleeveDef.effectMult >= 2);
          openCardCloseup(part, {
            lv: isGold ? 2 : 1,
            displayLv: 1,
            isGold,
            sleeveDef,
            showDeckAction: false,
          });
        });
      }
      slotsEl.appendChild(box);
    }

    document.querySelectorAll('.deck-tab').forEach((t) => {
      t.classList.toggle('is-active', t.dataset.tab === state.deckTab);
    });

    const cardsGrid = $('deck-cards-grid');
    cardsGrid.innerHTML = '';

    const allCatalog = getAllCatalogAndForgedParts(meta);
    let filtered;
    if (state.deckTab === 'stock') {
      filtered = allCatalog.filter((p) => Engine.getStockCount(meta, p.id) > 0);
    } else if (state.deckTab === 'all') {
      filtered = [...allCatalog];
    } else {
      filtered = allCatalog.filter((p) => p.archetype === state.deckTab);
    }

    filtered.sort((a, b) => {
      const sa = Engine.getStockCount(meta, a.id);
      const sb = Engine.getStockCount(meta, b.id);
      if ((sb > 0 ? 1 : 0) !== (sa > 0 ? 1 : 0)) return (sb > 0 ? 1 : 0) - (sa > 0 ? 1 : 0);
      if (sa > 0 && sb > 0) {
        const ca = Engine.getCardCooldownRemaining(meta, a.id) > 0 ? 1 : 0;
        const cb = Engine.getCardCooldownRemaining(meta, b.id) > 0 ? 1 : 0;
        if (ca !== cb) return ca - cb;
      }
      const ua = meta.unlockedParts.includes(a.id) ? 1 : 0;
      const ub = meta.unlockedParts.includes(b.id) ? 1 : 0;
      if (ub !== ua) return ub - ua;
      return sb - sa;
    });

    if (filtered.length === 0) {
      $('deck-page-info').textContent = '1/1';
      $('btn-deck-prev').disabled = true;
      $('btn-deck-next').disabled = true;
      cardsGrid.innerHTML =
        '<div style="grid-column:1/-1;display:grid;place-items:center;text-align:center;color:var(--text-dim);font-size:12px;">在庫なし — 射的場でカードを集めよう</div>';
      return;
    }

    const pageSize = 8;
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    state.deckPage = Engine.clamp(state.deckPage, 0, totalPages - 1);
    const pageItems = filtered.slice(state.deckPage * pageSize, (state.deckPage + 1) * pageSize);

    $('deck-page-info').textContent = `${state.deckPage + 1}/${totalPages}`;
    $('btn-deck-prev').disabled = state.deckPage <= 0;
    $('btn-deck-next').disabled = state.deckPage >= totalPages - 1;

    state.justPlacedSlotIdx = -1;
    const shouldDealAnimate = Boolean(state.animateDeckDeal);
    state.animateDeckDeal = false;

    pageItems.forEach((p, cardIdx) => {
      const unlocked = meta.unlockedParts.includes(p.id);
      const stockCnt = Engine.getStockCount(meta, p.id);
      const equippedCnt = Engine.getEquippedCountInDeck(meta, p.id);
      const availToAdd = stockCnt - equippedCnt;
      const cd = Engine.getCardCooldownRemaining(meta, p.id);
      const rar = Data.RARITY[p.rarity];
      const arch = Data.ARCHETYPES[p.archetype] || Data.ARCHETYPES.early;

      const card = document.createElement('div');
      card.className = `deck-card card-3d mtg-card--${arch.colorKey} mtg-rar--${p.rarity}${
        !unlocked ? ' is-locked' : cd > 0 && stockCnt > 0 ? ' is-cooldown' : stockCnt > 0 ? ' is-in-deck' : ' is-excluded'
      }${shouldDealAnimate ? ' is-deck-deal' : ''}`;
      if (shouldDealAnimate) {
        card.style.setProperty('--deal-delay', `${cardIdx * 26}ms`);
        card.style.setProperty('--fan-rot', `${(((cardIdx % 4) - 1.5) * 1.4).toFixed(1)}deg`);
      }

      const cost = Engine.getCardSlotCost(p);
      if (!unlocked) {
        const cond = Engine.getUnlockConditionForPart(p.id);
        card.innerHTML = `
          <div class="card-3d-inner">
            <div class="card-face card-face--front mtg-card mtg-card--${arch.colorKey} mtg-rar--${p.rarity}${p.isForged ? ' is-forged-card' : ''}">
              <div class="mtg-head">
                <span class="mtg-name">🔒 ${p.name}</span>
                <span class="mtg-mana">${arch.mana}<span style="color:${rar.color};">${rar.label}</span><span class="slot-cost-pip">${cost}枠</span></span>
              </div>
              <div class="mtg-art is-locked-art">${cardSpriteHtml(p, 'px-icon-md')}</div>
              <div class="mtg-type-line"><span>${p.typeLine}</span></div>
              <div class="mtg-rules-wrap">
                <div class="mtg-rules-box">
                  <div class="mtg-rules-text" style="color:#fde68a;">解放：${cond}</div>
                </div>
                <span class="mtg-scroll-hint" aria-hidden="true">↕ スライド</span>
              </div>
              <span class="card-paper-bend" aria-hidden="true"></span>
            </div>
            <div class="card-face card-face--back">
              <img src="assets/pixel/cards/card_back.png" alt="" class="card-back-art px-sprite" draggable="false" />
              <span class="card-paper-bend" aria-hidden="true"></span>
            </div>
          </div>
        `;
        card.addEventListener('click', (e) => {
          if (e.target.closest('button')) return;
          if (card.dataset.wasDragging === '1') {
            card.dataset.wasDragging = '';
            return;
          }
          openCardCloseup(p, { lv: 1, displayLv: 1, locked: true });
        });
      } else {
        const maxCharms = Data.SHATEKI_CONFIG.maxEquippedCharms || 2;
        const fitsStarter =
          p.rarity === 'UR'
            ? usedCost === 0 && (meta.equippedCharms || []).length < maxCharms
            : !usingUrCharm && usedCost + cost <= baseCap;
        const blockedByCd = cd > 0 && !hasEmptyGG;
        const canEquip = !blockedByCd && availToAdd > 0 && equippedCnt < p.maxLv && fitsStarter;
        const btnDisabled = stockCnt === 0 || blockedByCd || (availToAdd <= 0 && equippedCnt > 0) || equippedCnt >= p.maxLv;
        const btnText =
          stockCnt === 0
            ? '射的で入手'
            : equippedCnt > 0 && availToAdd <= 0
            ? `✓ セット(${equippedCnt})`
            : blockedByCd
            ? `⏳ あと${cd}戦`
            : canEquip
            ? cd > 0
              ? '👑 金ガードへ'
              : `＋ セット(${cost}枠)`
            : p.rarity === 'UR' && (meta.equippedCharms || []).length >= maxCharms
            ? '要キャップ空枠'
            : `枠不足(${cost}枠)`;

        const origCnt = Engine.getOriginalStockCount(meta, p.id);
        const clonedCnt = Engine.getClonedStockCount(meta, p.id);
        const stockCornerLabel =
          clonedCnt > 0
            ? origCnt > 0
              ? `原${origCnt}·複${clonedCnt}`
              : `複×${clonedCnt}`
            : `×${stockCnt}`;

        const recSleeveEntry = Engine.isCardCloneUnlocked(meta) ? Engine.getRecycleSleeveEntry(meta, p.id) : null;
        const deckSleeveKey = getDeckCardSleeveKey(meta, p.id);
        card.innerHTML = `
          <div class="card-3d-inner">
            <div class="card-face card-face--front mtg-card mtg-card--${arch.colorKey} mtg-rar--${p.rarity}${p.isForged ? ' is-forged-card' : ''}">
              <div class="mtg-head">
                <span class="mtg-name">${p.name}</span>
                <span class="mtg-mana">${arch.mana}<span style="color:${rar.color};">${rar.label}</span><span class="slot-cost-pip">${cost}枠</span></span>
              </div>
              <div class="mtg-art">
                ${cardSpriteHtml(p, 'px-icon-md')}
                ${equippedCnt > 0 ? '<span class="mtg-e-corner" title="初期枠に装備中">E</span>' : cd > 0 ? `<span class="mtg-cd-corner">⏳ あと${cd}戦</span>` : ''}
                ${recSleeveEntry ? `<span class="mtg-rc-corner" title="リサイクルスリーブ指定中（割合${recSleeveEntry.percent || 100}%）">♻${recSleeveEntry.percent || 100}%</span>` : ''}
                <span class="mtg-stock-corner${stockCnt === 0 ? ' is-zero' : clonedCnt > 0 ? ' has-clones' : ''}" title="${
                  clonedCnt > 0 ? `オリジナル×${origCnt} ／ 複製×${clonedCnt}` : `在庫×${stockCnt}`
                }">${stockCornerLabel}</span>
              </div>
              <div class="mtg-type-line"><span>${p.typeLine}</span></div>
              <div class="mtg-rules-wrap">
                <div class="mtg-rules-box">
                  <div class="mtg-main-fx">${p.mainEffect(1)}</div>
                  <div class="mtg-sub-fx${p.hasConstraint ? ' is-warn' : ''}">${p.subEffect(1)}</div>
                </div>
                <span class="mtg-scroll-hint" aria-hidden="true">↕ スライド</span>
              </div>
              <div class="mtg-footer">
                <button class="dc-btn${
                  equippedCnt > 0 ? ' is-equipped' : blockedByCd ? ' is-cooldown-btn' : canEquip ? ' is-on' : ''
                }" data-act="equip" data-card-sfx="1" type="button" ${btnDisabled ? 'disabled' : ''}>${btnText}</button>
                <span class="mtg-pt-box">${p.statBadge(1)}</span>
              </div>
              <span class="card-paper-bend" aria-hidden="true"></span>
            </div>
            ${sleeveOverlayHtml(deckSleeveKey)}
            <div class="card-face card-face--back">
              <img src="assets/pixel/cards/card_back.png" alt="" class="card-back-art px-sprite" draggable="false" />
              <span class="card-paper-bend" aria-hidden="true"></span>
            </div>
          </div>
        `;

        card.addEventListener('mouseenter', (e) => showTooltip(p, 1, e));
        card.addEventListener('mousemove', moveTooltip);
        card.addEventListener('mouseleave', hideTooltip);
        card.addEventListener('click', (e) => {
          if (e.target.closest('button')) return;
          if (card.dataset.wasDragging === '1') {
            card.dataset.wasDragging = '';
            return;
          }
          openCardCloseup(p, { lv: 1, displayLv: 1, showDeckAction: true });
        });

        const eqBtn = card.querySelector('[data-act="equip"]');
        if (eqBtn) {
          eqBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const res = Engine.equipStockCardToDeck(meta, p.id);
            if (!res.ok) {
              Audio.playUiClick();
              showToast(res.message || 'セットできません');
              return;
            }
            Audio.playCardPlace();
            state.justPlacedSlotIdx = typeof res.slotIndex === 'number' ? res.slotIndex : 0;
            saveMeta();
            if (res.bypassedCooldownWithGoldGuard) {
              showToast(`👑 ${p.name} を金ガード枠にセット！（クールタイム無視）`);
            } else if (res.usedUrCharmSlot) {
              showToast(`🎒 ${p.name} セット！（※UR持込中は👑キャップ枠が1枠に制限）`);
            }
            renderBoxScreen();
          });
        }
      }

      cardsGrid.appendChild(card);
    });

    initScrollableRulesBoxes(cardsGrid);
  }

  function renderEquipBoxView() {
    const meta = state.meta;
    const baseMaxEq = Data.SHATEKI_CONFIG.maxEquippedCharms || 2;
    const curMaxEq = Engine.getMaxEquippedCharms(meta);
    const usingUrCharm = Engine.isStarterUsingUrCharmSlot(meta);
    const byUid = new Map(meta.charmBox.map((c) => [c.uid, c]));

    if (state.selectedCharmSlot >= meta.equippedCharms.length && meta.equippedCharms.length > 0) {
      state.selectedCharmSlot = 0;
    }

    $('charm-count-badge').textContent = `${meta.equippedCharms.length}/${curMaxEq}${usingUrCharm ? ' (UR制限中)' : ''}`;

    // Swap live left & right crown cap sprites on the preview pocket watch (flush mount, zero tacked-on feel!)
    const leftEq = meta.equippedCharms[0] ? byUid.get(meta.equippedCharms[0].uid) : null;
    const rightEq = meta.equippedCharms[1] ? byUid.get(meta.equippedCharms[1].uid) : null;
    const prevLeft = $('preview-crown-left');
    const prevRight = $('preview-crown-right');
    if (prevLeft) {
      prevLeft.src = crownCapWatchSpritePath(leftEq ? leftEq.templateId : null, 'left');
      prevLeft.classList.toggle('is-cap-selected', state.selectedCharmSlot === 0 && Boolean(leftEq));
    }
    if (prevRight) {
      prevRight.src = crownCapWatchSpritePath(rightEq ? rightEq.templateId : null, 'right');
      prevRight.classList.toggle('is-cap-selected', state.selectedCharmSlot === 1 && Boolean(rightEq));
    }

    const slotSideLabels = ['左リューズ', '右リューズ'];
    const activeEq = meta.equippedCharms[state.selectedCharmSlot];
    const activeCh = activeEq ? byUid.get(activeEq.uid) : null;
    $('charm-mount-hint').textContent = activeCh
      ? `${slotSideLabels[state.selectedCharmSlot] || 'リューズ'}：${activeCh.name}`
      : '左・右リューズに装着';

    const eqRow = $('equipped-charms-row');
    eqRow.innerHTML = '';
    for (let i = 0; i < baseMaxEq; i++) {
      const eq = meta.equippedCharms[i];
      const ch = eq ? byUid.get(eq.uid) : null;
      const isUrLocked = i >= curMaxEq && !ch;
      const sideLabel = slotSideLabels[i] || `枠${i + 1}`;
      const slot = document.createElement('div');
      slot.className = `eq-charm-slot${ch ? ' is-filled' : isUrLocked ? ' is-locked' : ''}${
        i === state.selectedCharmSlot && ch ? ' is-selected' : ''
      }`;

      if (isUrLocked) {
        slot.innerHTML = `
          <div class="slot-label" style="color:#fb7185;">🔒 ${sideLabel}</div>
          <div class="slot-card-name" style="color:#fda4af;">UR持込により制限中</div>
        `;
      } else if (ch) {
        const rar = Data.RARITY[ch.rarity];
        slot.style.borderColor = i === state.selectedCharmSlot ? '#ffb800' : rar.color;
        slot.innerHTML = `
          <div class="slot-top-row">
            <span class="slot-label" style="color:${rar.color};">${sideLabel}</span>
            <div style="display:flex;gap:3px;align-items:center;">
              <button class="eq-zoom-btn" type="button" title="拡大表示">🔍</button>
              <button class="slot-remove-btn" type="button">✕</button>
            </div>
          </div>
          <div class="slot-card-row">
            ${charmSpriteHtml(ch, 'px-icon-sm')}
            <div style="min-width:0;">
              <div class="slot-card-name">${ch.name}</div>
            </div>
          </div>
        `;
        slot.addEventListener('click', (e) => {
          if (e.target.closest('button')) return;
          Audio.playUiClick();
          state.selectedCharmSlot = i;
          renderEquipBoxView();
        });
        slot.querySelector('.eq-zoom-btn').addEventListener('click', (e) => {
          e.stopPropagation();
          openCharmCloseup(ch, { showBoxActions: true });
        });
        slot.querySelector('.slot-remove-btn').addEventListener('click', (e) => {
          e.stopPropagation();
          Audio.playUiClick();
          Engine.unequipCharm(meta, ch.uid);
          saveMeta();
          renderBoxScreen();
        });
      } else {
        slot.innerHTML = `
          <div class="slot-label">${sideLabel}</div>
          <div class="slot-card-name" style="color:var(--text-muted);">標準リューズ</div>
        `;
      }
      eqRow.appendChild(slot);
    }

    const cb = Engine.computeEquippedCharmBonuses(meta);
    const parts = [];
    if (cb.safeWindowSec > 0) parts.push(`範囲+${cb.safeWindowSec.toFixed(3).replace(/0$/, '')}s`);
    if (cb.magnetSec > 0) parts.push(`補正+${cb.magnetSec.toFixed(3).replace(/0$/, '')}s`);
    if (cb.ptPct > 0) parts.push(`スコア+${cb.ptPct}%`);
    if (cb.slowPct > 0) parts.push(`速度-${cb.slowPct}%`);
    if (cb.justBonusPt > 0) parts.push(`ピタリ+${Math.round(cb.justBonusPt * 0.5)}点`);
    if (cb.shatekiBallChance > 0) parts.push(`玉+${cb.shatekiBallChance}%`);
    if (cb.startRewind > 0) parts.push(`水色♥+${cb.startRewind}`);
    if (cb.startLife > 0) parts.push(`♥+${cb.startLife}`);
    $('charm-bonus-summary').textContent = parts.length > 0 ? `合計：${parts.join(' / ')}` : 'リューズキャップ未装着';

    // Sync Charm Synthesis UI state (unlocked via Clone Company Synthesizer Research Lv.1!)
    const synthUnlocked = Engine.isCharmSynthUnlocked(meta);
    if (!synthUnlocked && state.charmSynthMode) {
      state.charmSynthMode = false;
      state.charmSynthSelection = [];
    }
    const eqUidSet = new Set(meta.equippedCharms.map((e) => e.uid));
    state.charmSynthSelection = (state.charmSynthSelection || []).filter(
      (uid) => byUid.has(uid) && !eqUidSet.has(uid)
    );
    const synthToggle = $('btn-charm-synth-mode');
    const cloneUnlocked = Engine.isCardCloneUnlocked(meta);
    synthToggle.style.display = cloneUnlocked || synthUnlocked ? '' : 'none';
    synthToggle.classList.toggle('is-active', state.charmSynthMode);
    synthToggle.classList.toggle('is-locked', !synthUnlocked);
    synthToggle.textContent = !synthUnlocked
      ? '🔒 合成 (研究へ)'
      : state.charmSynthMode
      ? '✕ 合成終了'
      : '⚗️ 合成';
    $('charm-synth-bar').style.display = synthUnlocked && state.charmSynthMode ? 'flex' : 'none';

    if (state.charmSynthMode) {
      const cA = byUid.get(state.charmSynthSelection[0]) || null;
      const cB = byUid.get(state.charmSynthSelection[1]) || null;
      const sA = $('synth-slot-a');
      const sB = $('synth-slot-b');
      sA.classList.toggle('is-filled', Boolean(cA));
      sB.classList.toggle('is-filled', Boolean(cB));
      sA.textContent = cA ? `[${cA.rarity}] ${cA.name}` : '素材1をタップ';
      sB.textContent = cB ? `[${cB.rarity}] ${cB.name}` : '素材2をタップ';

      const prev = cA && cB ? Engine.getCharmSynthesisPreview(meta, cA.uid, cB.uid) : null;
      const execBtn = $('btn-do-synth');
      if (prev && prev.ok) {
        const upLabel = prev.isRankUp
          ? `→ [${prev.targetRarity}] 確定ランクUP!`
          : prev.isUrReroll
          ? '→ [UR] 極上リロール!'
          : `→ [${prev.targetRarity}]${prev.bonusRankUpChancePct > 0 ? ` (${prev.bonusRankUpChancePct}%で+1)` : ''}`;
        $('synth-preview-text').textContent = `${upLabel} ／ 必要 ${prev.cost}PT`;
        execBtn.disabled = !prev.canAfford;
        execBtn.innerHTML = prev.canAfford
          ? `⚗️ 合成 (${ptIconHtml()}-${prev.cost}PT)`
          : `${ptIconHtml()}PT不足 (${prev.cost}PT)`;
      } else {
        $('synth-preview-text').textContent = '未装着2個を選択（同レア同士で確定ランクUP！）';
        execBtn.disabled = true;
        execBtn.textContent = '⚗️ 合成';
      }
    }

    const grid = $('charm-box-grid');
    grid.innerHTML = '';

    if (meta.charmBox.length === 0) {
      $('charm-page-info').textContent = '1/1';
      $('btn-charm-prev').disabled = true;
      $('btn-charm-next').disabled = true;
      grid.innerHTML =
        '<div style="grid-column:1/-1;display:grid;place-items:center;text-align:center;color:var(--text-dim);font-size:12px;">保管なし — タイトル射的場でリューズキャップを落とそう</div>';
      return;
    }

    const pageSize = 8;
    const totalPages = Math.max(1, Math.ceil(meta.charmBox.length / pageSize));
    state.charmPage = Engine.clamp(state.charmPage, 0, totalPages - 1);
    const pageItems = meta.charmBox.slice(state.charmPage * pageSize, (state.charmPage + 1) * pageSize);

    $('charm-page-info').textContent = `${state.charmPage + 1}/${totalPages}`;
    $('btn-charm-prev').disabled = state.charmPage <= 0;
    $('btn-charm-next').disabled = state.charmPage >= totalPages - 1;

    const toggleSynthPick = (ch, isEquipped) => {
      if (isEquipped) {
        Audio.playUiClick();
        showToast('装着中のリューズキャップは外してから合成素材にしてください');
        return;
      }
      Audio.playUiClick();
      const idx = state.charmSynthSelection.indexOf(ch.uid);
      if (idx !== -1) {
        state.charmSynthSelection.splice(idx, 1);
      } else if (state.charmSynthSelection.length < 2) {
        state.charmSynthSelection.push(ch.uid);
      } else {
        state.charmSynthSelection[1] = ch.uid;
      }
      renderEquipBoxView();
    };

    for (const ch of pageItems) {
      const rar = Data.RARITY[ch.rarity];
      const eqIdx = meta.equippedCharms.findIndex((e) => e.uid === ch.uid);
      const isEquipped = eqIdx !== -1;
      const disPt = Data.CHARM_DISMANTLE_PT[ch.rarity] || 10;
      const synthIdx = state.charmSynthSelection.indexOf(ch.uid);
      const isSynthPicked = state.charmSynthMode && synthIdx !== -1;

      const card = document.createElement('div');
      card.className = `deck-card collect-card collect-card--${ch.rarity}${isEquipped ? ' is-in-deck' : ''}${
        isSynthPicked ? ' is-synth-selected' : state.charmSynthMode && isEquipped ? ' is-synth-disabled' : ''
      }`;
      card.innerHTML = `
        <div class="collect-meta-row">
          <span style="color:${rar.color};font-weight:700;">${rar.label} ${rar.stars}</span>
          ${isSynthPicked ? `<span style="color:#e9d5ff;font-weight:700;">素材${synthIdx + 1}</span>` : ''}
        </div>
        <div class="dc-art-stage collect-art-bg" style="border-color:${rar.color};">
          ${charmSpriteHtml(ch, 'px-icon-md')}
        </div>
        <div class="dc-title">${ch.name}</div>
        <div class="charm-stat-list">
          ${ch.stats
            .map((st) => {
              const rare = st.type === 'startLife' || st.type === 'startRewind';
              return `<div class="charm-stat-chip${rare ? ' charm-stat-chip--rare' : ''}">${Engine.formatCharmStat(st)}</div>`;
            })
            .join('')}
        </div>
        <div class="dc-actions">
          ${
            state.charmSynthMode
              ? `<button class="dc-btn${isSynthPicked ? ' is-equipped' : ' is-on'}" data-act="synth-pick" type="button" ${
                  isEquipped ? 'disabled' : ''
                }>${isEquipped ? '装着中' : isSynthPicked ? `✓ 素材${synthIdx + 1}` : '⚗️ 選択'}</button>`
              : `<button class="dc-btn${isEquipped ? ' is-equipped' : ' is-on'}" data-act="toggle" type="button">
                  ${isEquipped ? (eqIdx === 0 ? '✓ 左リューズ' : '✓ 右リューズ') : '👑 装着'}
                </button>
                <button class="dc-btn dc-btn--dismantle" data-act="dismantle" type="button" ${isEquipped ? 'disabled' : ''}>${ptIconHtml()}+${disPt}</button>`
          }
        </div>
      `;

      card.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        if (state.charmSynthMode) {
          toggleSynthPick(ch, isEquipped);
        } else {
          openCharmCloseup(ch, { showBoxActions: true });
        }
      });

      const spBtn = card.querySelector('[data-act="synth-pick"]');
      if (spBtn) {
        spBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          toggleSynthPick(ch, isEquipped);
        });
      }

      const togBtn = card.querySelector('[data-act="toggle"]');
      if (togBtn) {
        togBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (isEquipped) {
            Audio.playUiClick();
            Engine.unequipCharm(meta, ch.uid);
            saveMeta();
            renderBoxScreen();
          } else {
            const res = Engine.equipCharm(meta, ch.uid);
            if (!res.ok) {
              showToast(res.message || '装備できません');
              return;
            }
            Audio.playUiClick();
            state.selectedCharmSlot = meta.equippedCharms.length - 1;
            saveMeta();
            renderBoxScreen();
          }
        });
      }

      const disBtn = card.querySelector('[data-act="dismantle"]');
      if (disBtn) {
        disBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const res = Engine.dismantleCharm(meta, ch.uid);
          if (res.ok) {
            Audio.playCoin();
            saveMeta();
            showToast(`♻ +${res.ptGained}PT`);
            renderBoxScreen();
          }
        });
      }

      grid.appendChild(card);
    }
  }

  function handleCharmSynthesis() {
    if (state.charmSynthSelection.length < 2) return;
    const [uidA, uidB] = state.charmSynthSelection;
    const res = Engine.synthesizeCharms(state.meta, uidA, uidB);
    if (!res.ok) {
      Audio.playUiClick();
      showToast(res.message || '合成できません');
      return;
    }
    state.charmSynthSelection = [];
    saveMeta();
    Audio.playModuleUnlock();
    const rar = Data.RARITY[res.charm.rarity];
    FX.burst(window.innerWidth / 2, window.innerHeight / 2, rar.color, 36, 280);
    renderBoxScreen();
    const extraMs = res.newlyUnlocked && res.newlyUnlocked.length > 0
      ? ` ／ 🎉 ${res.newlyUnlocked.map((m) => m.title).join('・')}`
      : '';
    showToast(`⚗️ 合成成功！[${res.charm.rarity}] ${res.charm.name} 誕生！${extraMs}`);
    openCharmCloseup(res.charm, { showBoxActions: true });
  }

  function renderMilestonesView() {
    const meta = state.meta;
    const msList = $('milestones-list');
    const visible = Engine.getVisibleMilestones(meta);
    const doneVisible = visible.filter((m) => meta.unlockedMilestones.includes(m.id)).length;
    $('ms-progress-badge').textContent = `${doneVisible}/${visible.length}`;
    const isMobile = window.innerWidth <= 880;
    const pageSize = isMobile ? 4 : 6;
    const totalPages = Math.max(1, Math.ceil(visible.length / pageSize));
    state.msPage = Engine.clamp(state.msPage, 0, totalPages - 1);
    const slice = visible.slice(state.msPage * pageSize, (state.msPage + 1) * pageSize);

    msList.innerHTML = '';
    for (const ms of slice) {
      const done = meta.unlockedMilestones.includes(ms.id);
      const item = document.createElement('div');
      item.className = `milestone-item${done ? ' is-done' : ''}`;
      item.innerHTML = `
        <div class="ms-top">
          <span>${done ? '✅' : '🔒'} ${ms.title}</span>
          <span style="font-size:10px;color:${done ? '#86efac' : '#94a3b8'};">${ms.conditionText}</span>
        </div>
        <div class="ms-reward">${ms.rewardText}</div>
      `;
      msList.appendChild(item);
    }

    $('ms-page-info').textContent = `${state.msPage + 1}/${totalPages}`;
    $('btn-ms-prev').disabled = state.msPage <= 0;
    $('btn-ms-next').disabled = state.msPage >= totalPages - 1;
  }

  // ==================== CHAINED PENDULUM CHARMS, WATCH EVOLUTION & PIXEL HAND ====================
  // ==================== FLUSH CROWN CAPS ON WATCH (LEFT & RIGHT PUSHERS) ====================
  function renderPlayDialCharms() {
    const leftImg = $('dial-crown-left');
    const rightImg = $('dial-crown-right');
    if (!leftImg || !rightImg || !state.run) return;

    const naked = Engine.isNakedActive(state.run);
    const charms = (state.run.charmBonus && state.run.charmBonus.charms) || [];
    const leftCap = charms[0] ? charms[0].charm : null;
    const rightCap = charms[1] ? charms[1].charm : null;

    const leftSrc = crownCapWatchSpritePath(leftCap ? leftCap.templateId : null, 'left');
    const rightSrc = crownCapWatchSpritePath(rightCap ? rightCap.templateId : null, 'right');

    if (leftImg.getAttribute('src') !== leftSrc) leftImg.setAttribute('src', leftSrc);
    if (rightImg.getAttribute('src') !== rightSrc) rightImg.setAttribute('src', rightSrc);

    leftImg.classList.toggle('is-cap-mounted', Boolean(leftCap));
    rightImg.classList.toggle('is-cap-mounted', Boolean(rightCap));
    leftImg.classList.toggle('is-cap-naked', Boolean(leftCap) && naked);
    rightImg.classList.toggle('is-cap-naked', Boolean(rightCap) && naked);

    const leftHit = $('btn-crown-left');
    const rightHit = $('btn-crown-right');
    if (leftHit) {
      leftHit.title = leftCap
        ? `左リューズ【${leftCap.name}】：準備中は1秒テンポ調律 / 計測中はチラ見`
        : '左リューズ：準備中は1秒テンポ調律 / 計測中はチラ見';
    }
    if (rightHit) {
      rightHit.title = rightCap
        ? `右リューズ【${rightCap.name}】：準備中はOK範囲確認 / 計測中はスロー・ストップ`
        : '右リューズ：準備中はOK範囲確認 / 計測中はスロー・ストップ';
    }
  }

  // ==================== COLLAPSIBLE LEFT ACTIVE BUFFS DRAWER ====================
  function setBuffDrawerOpen(open) {
    state.buffDrawerOpen = Boolean(open);
    const wrap = $('buff-drawer-wrap');
    const btn = $('btn-buff-drawer');
    const drawer = $('buff-drawer');
    const arrow = $('buff-tab-arrow');
    if (wrap) wrap.classList.toggle('is-open', state.buffDrawerOpen);
    if (btn) btn.setAttribute('aria-expanded', state.buffDrawerOpen ? 'true' : 'false');
    if (drawer) drawer.setAttribute('aria-hidden', state.buffDrawerOpen ? 'false' : 'true');
    if (arrow) arrow.textContent = state.buffDrawerOpen ? '◂' : '▸';
    if (state.buffDrawerOpen) renderBuffDrawer();
  }

  function renderBuffDrawer() {
    const listEl = $('buff-drawer-list');
    const badgeEl = $('buff-tab-badge');
    const tabBtn = $('btn-buff-drawer');
    if (!listEl || !badgeEl) return;
    if (!state.run) {
      listEl.innerHTML = '';
      badgeEl.textContent = '0';
      return;
    }

    const summary = Engine.computeActiveBuffSummary(state.run, state.roundConfig);
    badgeEl.textContent = summary.naked ? '無' : String(summary.activeCount);
    if (tabBtn) {
      tabBtn.classList.toggle('is-naked', summary.naked);
      tabBtn.classList.toggle('has-curses', !summary.naked && summary.curseCount > 0);
    }

    listEl.innerHTML = summary.categories
      .map(
        (cat) => `
        <div class="buff-row buff-row--${cat.tone}">
          <div class="buff-row-top">
            <span class="buff-row-name">${cat.key === 'flatBonus' ? ptIconHtml() : cat.icon} ${cat.label}</span>
            <strong class="buff-row-val">${cat.totalText}</strong>
          </div>
          <div class="buff-row-detail">${cat.detail}</div>
        </div>`
      )
      .join('');
  }

  function renderWatchAppearance() {
    const frame = $('dial-frame');
    if (!frame) return;
    frame.classList.toggle('is-running', state.phase === 'running');
  }

  function triggerBellRattle() {
    // Card-driven watch bolt-on hardware was removed to keep the pixel stopwatch clean.
  }

  function polarToCartesian(cx, cy, r, angleDeg) {
    const rad = ((angleDeg - 90) * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  }

  function describeArc(cx, cy, r, startAngle, endAngle) {
    if (endAngle - startAngle <= 0.1) return '';
    const clampedEnd = Math.min(endAngle, startAngle + 359.5);
    const start = polarToCartesian(cx, cy, r, clampedEnd);
    const end = polarToCartesian(cx, cy, r, startAngle);
    const largeArc = clampedEnd - startAngle <= 180 ? '0' : '1';
    return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} 0 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
  }

  function buildDialTicks(roundConfig = null) {
    const majorG = $('dial-ticks');
    const fineG = $('dial-fine-ticks');
    const targetPin = $('dial-target-pin');
    const halfMarker = $('dial-half-marker');
    const target = Math.max(0.5, (roundConfig && roundConfig.target) || 3.0);
    const isReverse = Boolean(roundConfig && roundConfig.countdown);
    const toAngle = (secVal) => (isReverse ? ((target - secVal) / target) * 270 : (secVal / target) * 270);

    if (majorG) {
      majorG.innerHTML = '';
      // Start index notch (0.00s: 12 o'clock normal, 9 o'clock reverse)
      const startDeg = isReverse ? 270 : 0;
      const sp0 = polarToCartesian(130, 130, 118, startDeg);
      const sp1 = polarToCartesian(130, 130, 104, startDeg);
      const startLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      startLine.setAttribute('x1', sp0.x.toFixed(1));
      startLine.setAttribute('y1', sp0.y.toFixed(1));
      startLine.setAttribute('x2', sp1.x.toFixed(1));
      startLine.setAttribute('y2', sp1.y.toFixed(1));
      startLine.setAttribute('stroke', '#f8fafc');
      startLine.setAttribute('stroke-width', '3');
      majorG.appendChild(startLine);

      // Calibrated 1.0-second brass baton ticks around chapter ring!
      const maxSec = Math.floor(target * 1.25);
      for (let s = 1; s <= maxSec; s++) {
        const deg = toAngle(s);
        if (deg < -65 || deg > 342) continue;
        const isTargetSec = Math.abs(s - target) < 0.02;
        const pOuter = polarToCartesian(130, 130, 118, deg);
        const pInner = polarToCartesian(130, 130, isTargetSec ? 101 : 106, deg);
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', pOuter.x.toFixed(1));
        line.setAttribute('y1', pOuter.y.toFixed(1));
        line.setAttribute('x2', pInner.x.toFixed(1));
        line.setAttribute('y2', pInner.y.toFixed(1));
        line.setAttribute('stroke', isTargetSec ? '#ffd670' : 'rgba(255, 224, 138, 0.85)');
        line.setAttribute('stroke-width', isTargetSec ? '3' : '2.2');
        majorG.appendChild(line);

        // Subtle miniature antique brass index dot just inside each whole-second baton
        if (!isTargetSec) {
          const pDot = polarToCartesian(130, 130, 99, deg);
          const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
          dot.setAttribute('cx', pDot.x.toFixed(1));
          dot.setAttribute('cy', pDot.y.toFixed(1));
          dot.setAttribute('r', '1.8');
          dot.setAttribute('fill', 'rgba(255, 224, 138, 0.72)');
          majorG.appendChild(dot);
        }
      }
    }

    if (fineG) {
      fineG.innerHTML = '';
      // Fine 0.1s sub-ticks for high-precision analog dial reading
      const maxTenth = Math.floor(target * 12);
      for (let t = 1; t <= maxTenth; t++) {
        if (t % 10 === 0) continue;
        const sec = t / 10;
        const deg = toAngle(sec);
        if (deg < -60 || deg > 338) continue;
        const isHalf = t % 5 === 0;
        const pOuter = polarToCartesian(130, 130, 118, deg);
        const pInner = polarToCartesian(130, 130, isHalf ? 110 : 113, deg);
        const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
        line.setAttribute('x1', pOuter.x.toFixed(1));
        line.setAttribute('y1', pOuter.y.toFixed(1));
        line.setAttribute('x2', pInner.x.toFixed(1));
        line.setAttribute('y2', pInner.y.toFixed(1));
        line.setAttribute('stroke', isHalf ? 'rgba(255, 232, 168, 0.62)' : 'rgba(232, 185, 89, 0.36)');
        line.setAttribute('stroke-width', isHalf ? '1.5' : '1');
        fineG.appendChild(line);
      }
    }

    if (targetPin) {
      // Base polygon points inward at 9 o'clock (270deg). Rotate +90deg -> 12 o'clock (0deg) on Reverse Countdown!
      targetPin.setAttribute('transform', isReverse ? 'rotate(90 130 130)' : 'rotate(0 130 130)');
    }

    if (halfMarker) {
      const halfPos = polarToCartesian(130, 130, 114, 135);
      halfMarker.setAttribute('cx', halfPos.x.toFixed(1));
      halfMarker.setAttribute('cy', halfPos.y.toFixed(1));
    }
  }

  function buildRouletteSvg() {
    if (state.rouletteBuilt) return;
    const svg = $('dial-roulette-wheel');
    if (!svg) return;
    const wedges = Engine.ROULETTE_WEDGES || [];
    const n = wedges.length;
    if (n === 0) return;
    const step = 360 / n;
    const cx = 100;
    const cy = 100;
    const r = 96;
    svg.innerHTML = '';

    for (let i = 0; i < n; i++) {
      const w = wedges[i];
      const a0 = i * step;
      const a1 = (i + 1) * step;
      const p0 = polarToCartesian(cx, cy, r, a0);
      const p1 = polarToCartesian(cx, cy, r, a1);
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', `M ${cx} ${cy} L ${p0.x.toFixed(2)} ${p0.y.toFixed(2)} A ${r} ${r} 0 0 1 ${p1.x.toFixed(2)} ${p1.y.toFixed(2)} Z`);
      path.setAttribute('fill', w.color);
      path.setAttribute('fill-opacity', w.grade === 'MISS' ? '0.92' : '0.84');
      path.setAttribute('stroke', '#090b10');
      path.setAttribute('stroke-width', '2.5');
      svg.appendChild(path);

      const midAngle = a0 + step * 0.5;
      const tp = polarToCartesian(cx, cy, r * 0.65, midAngle);
      const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      txt.setAttribute('x', tp.x.toFixed(1));
      txt.setAttribute('y', tp.y.toFixed(1));
      txt.setAttribute('text-anchor', 'middle');
      txt.setAttribute('dominant-baseline', 'middle');
      txt.setAttribute('fill', '#090b10');
      txt.setAttribute('font-size', '11');
      txt.setAttribute('font-weight', '700');
      txt.setAttribute('font-family', 'DotGothic16, monospace');
      txt.setAttribute('transform', `rotate(${midAngle.toFixed(1)} ${tp.x.toFixed(1)} ${tp.y.toFixed(1)})`);
      txt.textContent = w.label;
      svg.appendChild(txt);
    }

    const hub = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    hub.setAttribute('cx', String(cx));
    hub.setAttribute('cy', String(cy));
    hub.setAttribute('r', '18');
    hub.setAttribute('fill', '#0e1324');
    hub.setAttribute('stroke', '#ffb800');
    hub.setAttribute('stroke-width', '3');
    svg.appendChild(hub);
    state.rouletteBuilt = true;
  }

  function setCalendarWheelNum(el, val) {
    if (!el) return;
    if (el.textContent === val) return;
    el.textContent = val;
    el.classList.remove('is-ticking');
    void el.offsetWidth;
    el.classList.add('is-ticking');
  }

  function renderComplicationsDial() {
    const run = state.run;
    const seasonBg = $('dial-season-bg');
    const perpetualLayer = $('dial-perpetual-layer');
    const dialFrame = $('dial-frame');
    const compBar = $('watch-complications-bar');
    const calWin = $('dial-calendar-win');
    const tourCage = $('dial-tourbillon-cage');
    const repBadge = $('dial-repeater-badge');
    const rouletteLayer = $('dial-roulette-layer');
    if (!run || !seasonBg || !calWin || !tourCage || !rouletteLayer) return;

    const calOn = Engine.isComplicationActive(run, 'perpetual_calendar');
    const tourOn = Engine.isComplicationActive(run, 'tourbillon');
    const repOn = Engine.isComplicationActive(run, 'minute_repeater');
    const rouletteOn = Boolean(run.stageAntiGravityActive && !Engine.isNakedActive(run));

    // Soft atmospheric seasonal sky glow + full in-dial Perpetual Calendar complication (12h Moonphase, 6h Four Seasons, 3h Stage/Play Wheels!)
    seasonBg.classList.remove('is-active', 'season-spring', 'season-summer', 'season-autumn', 'season-winter', 'season-moon');
    if (dialFrame) dialFrame.classList.toggle('has-perpetual-cal', calOn && !rouletteOn);
    if (perpetualLayer) perpetualLayer.classList.toggle('is-active', calOn && !rouletteOn);

    if (calOn) {
      const season = Engine.getCalendarSeason(run.round);
      const moon = Engine.getCalendarMoonPhase(run.round);
      seasonBg.classList.add('is-active', `season-${season.id}`);

      const moonImg = $('dial-cal-moon-img');
      const moonWrap = $('dial-cal-moon');
      if (moonImg) {
        const nextMoonSrc = moon.sprite;
        if (moonImg.getAttribute('src') !== nextMoonSrc) moonImg.setAttribute('src', nextMoonSrc);
      }
      if (moonWrap) moonWrap.classList.toggle('is-full-moon', moon.index === 3);

      const seasonImg = $('dial-cal-season-img');
      if (seasonImg) {
        const nextSeasonSrc = `assets/pixel/calendar/season_${season.id}.png`;
        if (seasonImg.getAttribute('src') !== nextSeasonSrc) seasonImg.setAttribute('src', nextSeasonSrc);
      }

      const stageStr = String(Engine.clamp(run.round || 1, 1, 99)).padStart(2, '0');
      const playStr = String(Engine.clamp((run.totalStopsInRun || 0) + 1, 1, 99)).padStart(2, '0');
      setCalendarWheelNum($('dial-cal-stage'), stageStr);
      setCalendarWheelNum($('dial-cal-play'), playStr);

      calWin.style.display = 'inline-flex';
      calWin.innerHTML = `<img src="assets/pixel/complications/perpetual_calendar.png" alt="" class="px-sprite watch-comp-icon" /><span>${season.name} · ${moon.name}</span>`;
    } else {
      calWin.style.display = 'none';
    }

    tourCage.style.display = tourOn ? 'inline-flex' : 'none';
    if (repBadge) repBadge.style.display = repOn ? 'inline-flex' : 'none';
    if (compBar) compBar.style.display = calOn || tourOn || repOn ? 'flex' : 'none';

    rouletteLayer.style.display = rouletteOn ? 'block' : 'none';
    const dialSvg = $('dial-svg');
    if (dialSvg) dialSvg.style.opacity = rouletteOn ? '0.18' : '1';
    if (rouletteOn) {
      buildRouletteSvg();
      $('dial-roulette-wheel').style.transform = `rotate(${state.rouletteAngle.toFixed(1)}deg)`;
    }
  }

  function renderPlayGemBar() {
    const bar = $('play-gem-bar');
    const run = state.run;
    if (!bar || !run) return;
    const gems = Array.isArray(run.gems) ? run.gems : [];
    if (gems.length === 0) {
      bar.style.display = 'none';
      bar.innerHTML = '';
      return;
    }
    const naked = Engine.isNakedActive(run);
    bar.style.display = 'flex';
    bar.innerHTML = '';
    gems.forEach((slot, idx) => {
      const gem = Data.GEM_MAP && Data.GEM_MAP[slot.id];
      if (!gem) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `play-gem-btn${slot.used ? ' is-used' : naked ? ' is-blocked' : ''}`;
      if (!slot.used && !naked) btn.style.borderColor = gem.color;
      btn.disabled = slot.used || state.phase !== 'ready';
      btn.innerHTML = `${gemSpriteHtml(gem, 'gem-sprite-sm')}<span>${gem.shortName || gem.name}</span>`;
      btn.title = `${gem.name}：${gem.desc}`;
      btn.addEventListener('click', () => handleActivateGem(idx));
      bar.appendChild(btn);
    });
  }

  function handleActivateGem(idx) {
    if (state.phase !== 'ready' || !state.run) return;
    const res = Engine.activateRunGem(state.run, idx, state.meta);
    if (!res.ok) {
      Audio.playUiClick();
      showToast(res.message || '今は使用できません');
      return;
    }
    Audio.playModuleUnlock();
    const rect = $('dial-frame').getBoundingClientRect();
    if (rect.width > 0) {
      FX.burst(rect.left + rect.width / 2, rect.top + rect.height / 2, res.gem.color || '#c084fc', 34, 280);
    }
    showToast(res.message);

    if (res.gem.id === 'gem_antigravity') {
      state.rouletteAngle = 22.5;
      buildRouletteSvg();
    }

    if (res.triggeredStageClear && res.clearResult) {
      const fin = res.clearResult;
      const run = state.run;
      const meta = state.meta;
      if (fin.shatekiPtEarned > 0) {
        run.runPointsEarned += fin.shatekiPtEarned;
        grantPermanentPt(fin.shatekiPtEarned);
      }
      if (run.maxStreak > (meta.bestStreak || 0)) meta.bestStreak = run.maxStreak;
      const midUnlocked = Engine.evaluateUnlocks(run, meta);
      if (midUnlocked.length > 0) {
        if (!Array.isArray(run.runUnlockedMilestones)) run.runUnlockedMilestones = [];
        for (const ms of midUnlocked) run.runUnlockedMilestones.push(ms);
      }
      saveMeta();
      renderTopHud();
      state.phase = 'over';
      showSummary({ effectiveTime: state.roundConfig ? state.roundConfig.target : 3.0 }, { victory: true });
      return;
    }

    renderPlayUi(true);
  }

  function updateDialZones() {
    if (!state.roundConfig || !state.run) return;
    const rc = state.roundConfig;
    const target = rc.target;
    const win = Engine.getEffectiveWindows(rc.round, state.run);
    buildDialTicks(rc);

    const earlyDeg = Math.min(88, (win.early / target) * 270);
    const lateDeg = Math.min(84, (win.late / target) * 270);
    const perfDeg = Math.min(earlyDeg, lateDeg, (0.04 / target) * 270);

    const hasDialGuide =
      Engine.hasPart(state.run, 'mod_analog_hand') ||
      Engine.hasPart(state.run, 'mod_full_display') ||
      Engine.hasPart(state.run, 'mod_tenth_digit') ||
      Engine.hasPart(state.run, 'mod_whole_sec') ||
      Engine.hasPart(state.run, 'mod_first_second') ||
      Engine.hasPart(state.run, 'mod_peek_unit') ||
      Engine.hasPart(state.run, 'mod_half_flash') ||
      (!Engine.isNakedActive(state.run) && (state.run.stageTimeStoneActive || state.run.repeaterNextHand));
    const safeArc = $('dial-safe-arc');
    const perfArc = $('dial-perfect-arc');
    const targetCenterDeg = rc.countdown ? 0 : 270;
    const arcStart = rc.countdown ? targetCenterDeg - lateDeg : targetCenterDeg - earlyDeg;
    const arcEnd = rc.countdown ? targetCenterDeg + earlyDeg : targetCenterDeg + lateDeg;
    safeArc.setAttribute('d', describeArc(130, 130, 114, arcStart, arcEnd));
    perfArc.setAttribute('d', describeArc(130, 130, 114, targetCenterDeg - perfDeg, targetCenterDeg + perfDeg));
    safeArc.style.opacity = hasDialGuide ? '0.88' : '0.18';
    perfArc.style.opacity = hasDialGuide ? '0.95' : '0.28';
    $('dial-half-marker').style.opacity = Engine.hasPart(state.run, 'mod_half_flash') ? '0.95' : '0.28';

    const halfSpan = 0.65;
    const leftPct = Math.max(0, 50 - (win.early / halfSpan) * 50);
    const rightPct = Math.min(100, 50 + (win.late / halfSpan) * 50);
    const pSafe = $('pbar-safe');
    pSafe.style.left = `${leftPct.toFixed(2)}%`;
    pSafe.style.width = `${Math.max(1.5, rightPct - leftPct).toFixed(2)}%`;

    const perfLeftPct = Math.max(leftPct, 50 - Math.min(50, (Math.min(0.045, win.early) / halfSpan) * 50));
    const perfRightPct = Math.min(rightPct, 50 + Math.min(50, (Math.min(0.045, win.late) / halfSpan) * 50));
    const pPerf = $('pbar-perfect');
    pPerf.style.left = `${perfLeftPct.toFixed(2)}%`;
    pPerf.style.width = `${Math.max(1.2, perfRightPct - perfLeftPct).toFixed(2)}%`;
  }

  function setPixelHandTransform(handEl, angleDeg) {
    if (!handEl) return;
    handEl.style.transform = `translate(-50%, -50%) rotate(${angleDeg.toFixed(2)}deg)`;
  }

  const HAND_STYLE_CLASSES = [
    'is-slow-intro',
    'hand-style--gold',
    'hand-style--crimson',
    'hand-style--cyan',
    'hand-style--step_tenth',
    'hand-style--jump_whole',
    'hand-style--amber',
    'hand-style--slow_intro',
    'hand-style--stopped-hit',
    'hand-style--stopped-miss',
  ];

  function updateDialVisual(elapsed, revealOverride = false, stopSuccess = null) {
    const rc = state.roundConfig;
    const run = state.run;
    if (!rc || !run) return;

    const handEl = $('dial-pixel-hand');
    const sweepEl = $('dial-sweep-arc');
    const safeArc = $('dial-safe-arc');
    const perfArc = $('dial-perfect-arc');
    const fineTicks = $('dial-fine-ticks');
    const frameEl = $('dial-frame');

    const isReverse = Boolean(rc.countdown);
    const targetSec = Math.max(0.1, rc.target || 3.0);
    const rawAngle = isReverse
      ? Engine.clamp(((targetSec - elapsed) / targetSec) * 270, -85, 270)
      : Engine.clamp((elapsed / targetSec) * 270, 0, 355);

    const drawSweepTo = (deg) => {
      if (isReverse) {
        if (Math.abs(270 - deg) < 0.5) return '';
        return deg <= 270 ? describeArc(130, 130, 114, deg, 270) : '';
      }
      if (deg < 0.5) return '';
      return describeArc(130, 130, 114, 0, deg);
    };

    handEl.classList.remove(...HAND_STYLE_CLASSES);
    frameEl.classList.remove('is-approaching', 'is-dial-blackout', 'is-dial-jammed', 'is-dial-peek');
    frameEl.classList.toggle('is-slowmo-active', state.phase === 'running' && state.activeEffects.slowmoRemaining > 0);
    syncSkillCrownLocks();

    // STOPPED: lock the mechanical watch hand at exact stop angle over revealed OK/JUST arcs (ZERO digital LCD!)
    if (revealOverride) {
      setPixelHandTransform(handEl, rawAngle);
      handEl.style.opacity = '1';
      handEl.classList.add(stopSuccess === false ? 'hand-style--stopped-miss' : 'hand-style--stopped-hit');
      sweepEl.style.opacity = '0.84';
      sweepEl.setAttribute('d', drawSweepTo(rawAngle));
      sweepEl.setAttribute('stroke', stopSuccess === false ? '#ff3355' : '#ffb800');
      if (safeArc) safeArc.style.opacity = '0.94';
      if (perfArc) perfArc.style.opacity = '0.98';
      if (fineTicks) fineTicks.style.opacity = '0.72';
      return;
    }

    // READY / CHOOSING: pure antique pocket watch face — hand parked cleanly at Start!
    if (state.phase === 'ready' || state.phase === 'choosing') {
      if (run.stageAntiGravityActive && !Engine.isNakedActive(run)) {
        handEl.style.opacity = '0';
        sweepEl.style.opacity = '0';
        sweepEl.setAttribute('d', '');
        return;
      }
      const startDeg = isReverse ? 270 : 0;
      setPixelHandTransform(handEl, startDeg);
      sweepEl.setAttribute('d', '');
      sweepEl.style.opacity = '0';

      const startSpeed = Engine.computeClockSpeed(rc, 0, run, null);
      const readyDisplay = Engine.getClockDisplayState(rc, 0, run, { realElapsed: 0 });
      const hasReadyHand =
        readyDisplay.showDialHand ||
        startSpeed < 0.995 ||
        Engine.hasPart(run, 'mod_analog_hand') ||
        Engine.hasPart(run, 'mod_full_display') ||
        Engine.hasPart(run, 'mod_tenth_digit') ||
        Engine.hasPart(run, 'mod_whole_sec') ||
        Engine.hasPart(run, 'mod_first_second') ||
        (!Engine.isNakedActive(run) && (run.stageTimeStoneActive || run.repeaterNextHand));
      handEl.style.opacity = hasReadyHand ? '0.96' : '0';
      if (hasReadyHand) {
        const readyStyle =
          readyDisplay.handStyle !== 'hidden'
            ? readyDisplay.handStyle
            : startSpeed < 0.995
            ? 'slow_intro'
            : 'amber';
        handEl.classList.add(`hand-style--${readyStyle}`);
        if (readyStyle === 'slow_intro') handEl.classList.add('is-slow-intro');
      }
      if (fineTicks) {
        fineTicks.style.opacity =
          Engine.hasPart(run, 'mod_full_display') || Engine.hasPart(run, 'mod_tenth_digit') ? '0.82' : '0.32';
      }
      return;
    }

    // RUNNING: Pure mechanical analog watch dial & hands (ZERO digital numbers!)
    const display = Engine.getClockDisplayState(rc, elapsed, run, state.activeEffects);

    if (display.approachingAlert) frameEl.classList.add('is-approaching');
    if (display.peeking) frameEl.classList.add('is-dial-peek');
    else if (display.dialMode === 'blackout') frameEl.classList.add('is-dial-blackout');
    else if (display.dialMode === 'jammed') frameEl.classList.add('is-dial-jammed');

    if (display.showDialHand) {
      handEl.style.opacity = '1';
      handEl.classList.add(`hand-style--${display.handStyle}`);
      if (display.handStyle === 'slow_intro') handEl.classList.add('is-slow-intro');
      setPixelHandTransform(handEl, display.handAngleDeg);

      sweepEl.style.opacity =
        display.handStyle === 'jump_whole'
          ? '0.52'
          : display.handStyle === 'step_tenth'
          ? '0.68'
          : display.handStyle === 'slow_intro'
          ? '0.65'
          : '0.88';
      sweepEl.setAttribute('d', drawSweepTo(display.handAngleDeg));
    } else {
      handEl.style.opacity = '0';
      sweepEl.style.opacity = '0';
      sweepEl.setAttribute('d', '');
    }

    if (fineTicks) {
      fineTicks.style.opacity = display.showFineTicks ? '0.88' : '0.2';
    }
    if (safeArc && perfArc) {
      const showZonesLive = display.showZoneArcs && display.showDialHand;
      safeArc.style.opacity = showZonesLive ? '0.9' : display.showZoneArcs ? '0.24' : '0.14';
      perfArc.style.opacity = showZonesLive ? '0.96' : display.showZoneArcs ? '0.32' : '0.2';
    }

    if (display.peeking) {
      sweepEl.setAttribute('stroke', '#00e5ff');
    } else if (state.activeEffects.slowmoRemaining > 0) {
      sweepEl.setAttribute('stroke', '#a78bfa');
    } else if (display.handStyle === 'crimson') {
      sweepEl.setAttribute('stroke', '#fb7185');
    } else if (display.handStyle === 'slow_intro') {
      sweepEl.setAttribute('stroke', '#7dd3fc');
    } else {
      sweepEl.setAttribute('stroke', display.approachingAlert ? '#ff3355' : '#ffb800');
    }
  }

  // ==================== TITLE ANIMATED CLOCK & REAL-WORLD PERPETUAL CALENDAR ====================
  function renderTitlePerpetualCalendar(nowDate = new Date()) {
    const shell = $('title-watch-shell');
    const layer = $('title-perpetual-layer');
    const seasonBg = $('title-season-bg');
    const emblem = $('title-emblem');
    if (!shell || !layer || !state.meta) return;

    const calOn = Engine.isComplicationActive(state.meta, 'perpetual_calendar');
    shell.classList.toggle('has-perpetual-cal', calOn);
    layer.classList.toggle('is-active', calOn);
    if (seasonBg) {
      seasonBg.classList.remove('is-active', 'season-spring', 'season-summer', 'season-autumn', 'season-winter', 'season-moon');
    }

    if (!calOn) {
      if (emblem) emblem.title = 'タップで揺れる';
      return;
    }

    const season = Engine.getRealCalendarSeason(nowDate);
    const moon = Engine.getRealMoonPhase(nowDate);
    const parts = Engine.getRealCalendarDateParts(nowDate);

    if (seasonBg) seasonBg.classList.add('is-active', `season-${season.id}`);

    const moonImg = $('title-cal-moon-img');
    const moonWrap = $('title-cal-moon');
    if (moonImg && moonImg.getAttribute('src') !== moon.sprite) {
      moonImg.setAttribute('src', moon.sprite);
    }
    if (moonWrap) moonWrap.classList.toggle('is-full-moon', moon.index === 3);

    const seasonImg = $('title-cal-season-img');
    if (seasonImg && seasonImg.getAttribute('src') !== season.sprite) {
      seasonImg.setAttribute('src', season.sprite);
    }

    setCalendarWheelNum($('title-cal-month'), parts.month);
    setCalendarWheelNum($('title-cal-day'), parts.day);

    if (emblem) {
      emblem.title = `${season.name} · ${moon.name} · ${parts.month}/${parts.day} ${parts.hours}:${parts.minutes}（タップで揺れる）`;
    }
  }

  function buildTitleWatchDial() {
    const g = $('title-dial-ticks');
    if (!g) return;
    const ns = 'http://www.w3.org/2000/svg';
    g.innerHTML = '';
    for (let i = 0; i < 60; i++) {
      const deg = i * 6;
      const isMajor = i % 5 === 0;
      const isQuarter = i % 15 === 0;
      const rOut = 54.0;
      const rIn = isQuarter ? 48.0 : isMajor ? 49.4 : 51.2;
      const rad = ((deg - 90) * Math.PI) / 180;
      const line = document.createElementNS(ns, 'line');
      line.setAttribute('x1', (60 + Math.cos(rad) * rIn).toFixed(2));
      line.setAttribute('y1', (60 + Math.sin(rad) * rIn).toFixed(2));
      line.setAttribute('x2', (60 + Math.cos(rad) * rOut).toFixed(2));
      line.setAttribute('y2', (60 + Math.sin(rad) * rOut).toFixed(2));
      line.setAttribute('class', isMajor ? 'title-tick-major' : 'title-tick-minor');
      line.setAttribute('stroke', isMajor ? '#2c1b0e' : '#6c4d26');
      line.setAttribute('stroke-width', isQuarter ? '2.0' : isMajor ? '1.4' : '0.8');
      g.appendChild(line);
    }
  }

  function startTitleClock() {
    stopTitleClock();
    const startTs = performance.now();
    let lastTs = startTs;
    let lastCalMinuteKey = '';
    let lastTickHalfSec = Math.floor(Date.now() / 500);
    let uraTickAcc = 0;
    let uraTickStep = 0;
    const hourHand = $('title-hand-hour');
    const minHand = $('title-hand-min');
    const secHand = $('title-hand-sec');
    const orbitHost = $('title-ura-gem-orbit');
    const orbitGems = orbitHost ? Array.from(orbitHost.querySelectorAll('.ura-orbit-gem')) : [];
    const tiltRad = (-13 * Math.PI) / 180;
    const cosTilt = Math.cos(tiltRad);
    const sinTilt = Math.sin(tiltRad);

    const tick = (now) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const elapsedSec = (now - startTs) / 1000;
      const sec = elapsedSec % 5;
      const el = $('title-demo-clock');
      if (el) {
        if (sec < 1.7) {
          el.textContent = '--.--';
          el.style.color = '#937f65';
        } else if (sec < 2.9) {
          el.textContent = `${String(Math.floor(sec)).padStart(2, '0')}.--`;
          el.style.color = '#7dd3d8';
        } else if (sec < 4.0) {
          el.textContent = `${Engine.formatTime(sec).slice(0, 4)}-`;
          el.style.color = '#6ee3a3';
        } else {
          el.textContent = Engine.formatTime(sec);
          el.style.color = '#ffe08a';
        }
      }

      const shellEl = $('title-watch-shell');
      const shattered = Boolean(shellEl && shellEl.classList.contains('is-glass-shattered'));

      // Live real-time mechanical pocket watch hands (5Hz classic escapement sweep; reversed sec in shattered Ura mode) + real-world Perpetual Calendar sync!
      const d = new Date();
      if (hourHand || minHand || secHand) {
        const ms = d.getMilliseconds();
        const mechSec = d.getSeconds() + Math.floor(ms / 200) * 0.2;
        const mins = d.getMinutes() + mechSec / 60;
        const hrs = (d.getHours() % 12) + mins / 60;
        if (hourHand) hourHand.setAttribute('transform', `rotate(${(hrs * 30).toFixed(2)} 60 60)`);
        if (minHand) minHand.setAttribute('transform', `rotate(${(mins * 6).toFixed(2)} 60 60)`);
        if (secHand) {
          const secDeg = shattered ? -(mechSec * 6) : mechSec * 6;
          secHand.setAttribute('transform', `rotate(${secDeg.toFixed(2)} 60 60)`);
        }
      }
      const calMinuteKey = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}-${d.getHours()}-${d.getMinutes()}`;
      if (calMinuteKey !== lastCalMinuteKey) {
        lastCalMinuteKey = calMinuteKey;
        renderTitlePerpetualCalendar(d);
      }

      // Title Screen Clock Sound:
      // - Normal Mode: calm antique pocket watch "チック・タック" every 0.5s
      // - Ura Mode (Shattered): driving Kenji Ito-style syncopated 156 BPM gothic clockwork tick-tock!
      const canTickAudio =
        state.screen === 'title' &&
        Audio.isRunning() &&
        (!document.visibilityState || document.visibilityState === 'visible');
      const curHalfSec = Math.floor(d.getTime() / 500);
      if (shattered) {
        lastTickHalfSec = curHalfSec;
        const gemFalling = Boolean(state.titleShatterAnim && state.titleShatterAnim.phase === 'gem_fall');
        if (canTickAudio && !gemFalling) {
          uraTickAcc += dt * 5.2; // 156 BPM driving 8th-note pulse
          if (uraTickAcc >= 1) {
            uraTickAcc %= 1;
            Audio.playUraItoTick(uraTickStep, { compact: false });
            uraTickStep = (uraTickStep + 1) % 16;
          }
        }
      } else {
        uraTickAcc = 0;
        uraTickStep = 0;
        if (curHalfSec !== lastTickHalfSec) {
          lastTickHalfSec = curHalfSec;
          if (canTickAudio) {
            Audio.playTitleTickTock(curHalfSec % 2 === 0, { dark: false });
          }
        }
      }

      // 5 Gems 3D Halo Orbit around the shattered Ura pocket watch!
      if (orbitGems.length > 0 && shellEl) {
        if (shattered) {
          state.titleOrbitReveal = Math.min(1, state.titleOrbitReveal + dt * 2.4);
          // Smooth overshoot ease-out so gems burst outward into orbit right after glass shatter
          const p = state.titleOrbitReveal;
          const ease = 1 - Math.pow(1 - p, 3);
          const w = shellEl.offsetWidth || 120;
          const rx = w * 0.64 * ease;
          const ry = w * 0.24 * ease;
          const baseAng = elapsedSec * 1.45;
          // Follow current vertical watch offset subtly if watch is still dropping/bouncing
          const dropY = state.titleShatterAnim ? state.titleShatterAnim.y : 0;

          for (let i = 0; i < orbitGems.length; i++) {
            const gEl = orbitGems[i];
            const theta = baseAng + (i * Math.PI * 2) / orbitGems.length;
            const lx = Math.cos(theta) * rx;
            const ly = Math.sin(theta) * ry;
            const ox = lx * cosTilt - ly * sinTilt;
            const oy = lx * sinTilt + ly * cosTilt + dropY;
            const depth = Math.sin(theta); // -1 (behind watch) .. +1 (in front of watch)
            const scale = (0.76 + (depth + 1) * 0.2) * (0.45 + 0.55 * ease);
            const alpha = (depth > 0 ? 1.0 : 0.72 + (depth + 1) * 0.14) * Math.min(1, p * 2.2);
            const isFront = depth >= 0;
            gEl.classList.toggle('is-front', isFront);
            gEl.classList.toggle('is-back', !isFront);
            gEl.style.opacity = alpha.toFixed(3);
            gEl.style.transform = `translate(calc(-50% + ${ox.toFixed(1)}px), calc(-50% + ${oy.toFixed(1)}px)) scale(${scale.toFixed(3)})`;
          }
        } else if (state.titleOrbitReveal > 0 || orbitGems[0].style.opacity !== '0') {
          state.titleOrbitReveal = 0;
          for (const gEl of orbitGems) {
            gEl.style.opacity = '0';
          }
        }
      }

      state.titleRafId = requestAnimationFrame(tick);
    };
    state.titleRafId = requestAnimationFrame(tick);
  }

  function stopTitleClock() {
    if (state.titleRafId) {
      cancelAnimationFrame(state.titleRafId);
      state.titleRafId = null;
    }
  }

  // ==================== TOOLTIP ====================
  function showTooltip(part, lv, event, extraText = '') {
    const rar = Data.RARITY[part.rarity];
    const arch = Data.ARCHETYPES[part.archetype] || Data.ARCHETYPES.early;
    const body = `${part.desc(lv || 1)}${extraText ? ` ／ ${extraText}` : ''}${part.flavor ? `\n${part.flavor}` : ''}`;
    showInfoTooltip(
      {
        name: `${arch.mana} ${part.name}${lv ? ` (Lv.${lv})` : ''}`,
        tag: `${rar.label} · ${part.typeLine}`,
        tagColor: rar.color,
        desc: body,
      },
      event
    );
  }

  function showInfoTooltip(info, event, anchorEl = null) {
    if (!info) return;
    const tt = $('floating-tooltip');
    if (info.iconHtml) {
      $('tt-name').innerHTML = `${info.iconHtml}<span>${info.name || ''}</span>`;
    } else {
      $('tt-name').textContent = info.name || '';
    }
    $('tt-rarity').textContent = info.tag || '';
    $('tt-rarity').style.color = info.tagColor || '#a5f3fc';
    $('tt-desc').textContent = info.desc || '';
    tt.classList.add('is-visible');
    if (anchorEl && (!event || event.type === 'click' || event.pointerType === 'touch')) {
      positionTooltipNearElement(anchorEl);
    } else if (event) {
      moveTooltip(event);
    }
  }

  function positionTooltipNearElement(el) {
    const tt = $('floating-tooltip');
    const rect = el.getBoundingClientRect();
    const tw = tt.offsetWidth || 250;
    const th = tt.offsetHeight || 84;
    let x = rect.left + rect.width / 2 - tw / 2;
    let y = rect.bottom + 8;
    if (x + tw > window.innerWidth - 8) x = window.innerWidth - tw - 8;
    if (x < 8) x = 8;
    if (y + th > window.innerHeight - 8) y = rect.top - th - 8;
    tt.style.left = `${Math.round(x)}px`;
    tt.style.top = `${Math.round(Math.max(8, y))}px`;
  }

  function moveTooltip(event) {
    const tt = $('floating-tooltip');
    const pad = 12;
    const tw = tt.offsetWidth || 250;
    const th = tt.offsetHeight || 96;
    let x = event.clientX + pad;
    let y = event.clientY + pad;
    if (x + tw > window.innerWidth - 8) x = event.clientX - tw - pad;
    if (y + th > window.innerHeight - 8) y = event.clientY - th - pad;
    tt.style.left = `${Math.round(Math.max(8, x))}px`;
    tt.style.top = `${Math.round(Math.max(8, y))}px`;
  }

  function hideTooltip() {
    clearTimeout(state.infoTipTimer);
    $('floating-tooltip').classList.remove('is-visible');
  }

  function bindTooltipTrigger(el, getInfo) {
    if (!el) return;
    el.addEventListener('mouseenter', (e) => {
      clearTimeout(state.infoTipTimer);
      showInfoTooltip(getInfo(), e, el);
    });
    el.addEventListener('mousemove', (e) => moveTooltip(e));
    el.addEventListener('mouseleave', hideTooltip);
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      const tt = $('floating-tooltip');
      if (tt.classList.contains('is-visible') && tt.dataset.anchorId === (el.id || el.dataset.sleeveInfo || '')) {
        hideTooltip();
        return;
      }
      tt.dataset.anchorId = el.id || el.dataset.sleeveInfo || '';
      showInfoTooltip(getInfo(), e, el);
      clearTimeout(state.infoTipTimer);
      state.infoTipTimer = setTimeout(hideTooltip, 3800);
    });
  }

  function bindHudTooltips() {
    bindTooltipTrigger($('hud-life-pill'), () => {
      const run = state.run;
      const lives = run ? run.lives : 0;
      const rew = run ? run.rewindCharges || 0 : 0;
      const req = Data.SHATEKI_CONFIG.streakForExtraLife || 7;
      const maxLives = run ? Engine.getMaxLivesForRun(run) : Data.SHATEKI_CONFIG.maxLives || 6;
      const filled = run ? Math.min(req, run.lifeStreak || 0) : 0;
      const remain = Math.max(1, req - filled);
      return {
        name: rew > 0 ? '♥ 残機(ストップ回数) ＆ 🩵 水色ハート' : '♥ 残機（ストップ可能回数）',
        tag: rew > 0 ? `赤${lives}回 ＋ 水色${rew}` : `あと${remain}連続で+1`,
        tagColor: rew > 0 ? '#38bdf8' : '#fda4af',
        desc:
          `赤♥（現在 ${lives}/${maxLives}）：各ステージでストップできる回数！ただしポイントが反映されるのは上位5回まで（${req}連続成功で+1♥／あと${remain}回）。\n` +
          `水色♥（現在 ${rew}）：ミスを自動でやり直し！ストップ回数も倍々倍率も途切れません。`,
      };
    });

    bindTooltipTrigger($('hud-streak-pill'), () => {
      const run = state.run;
      const m = state.meta || {};
      const st = run ? run.streak : 0;
      return {
        name: '🔥 連続ステージクリア',
        tag: `最高 ${m.bestStreak || 0}連続`,
        tagColor: '#00e68a',
        desc:
          `現在 ${st}ステージ連続クリア中（全10ステージ）！ステージ内では連続成功ごとにポイントが倍々（×1→×2→×4→×8→×16）に増加！\n` +
          `連続クリア数を伸ばすほど、スリーブ・初期♥+1・射的ばら撒き・URカードなどが解放されます！`,
      };
    });

    bindTooltipTrigger($('quota-strip'), () => {
      const run = state.run;
      const maxScored = Data.SHATEKI_CONFIG.maxScoredStopsPerStage || 5;
      const cur = run ? run.stageScore || 0 : 0;
      const tgt = run ? run.stageQuota || 100 : 100;
      const nextMult = run ? Engine.getNextComboMult(run) : 1;
      const left = run ? Math.max(0, (run.stageTriesTotal || 3) - (run.stageTriesUsed || 0)) : 3;
      return {
        name: '🎯 ステージノルマ（ポイントクリア制）',
        tag: `${cur} / ${tgt}点`,
        tagColor: cur >= tgt ? '#00e68a' : '#00e5ff',
        desc:
          `残りストップ ${left}回・次の成功は ×${nextMult}倍！\n` +
          `連続成功で ×1→×2→×4→×8→×16倍（ミスで×1）。S1〜7は5連続が最大（6発目は×1倍へリセット）、STAGE 8〜10のみ6発目も×16倍で上位${maxScored}回の上書きOK！`,
      };
    });

    bindTooltipTrigger($('hud-pt-pill'), () => {
      const pt = (state.meta && state.meta.points) || 0;
      const modes = Data.SHATEKI_CONFIG.spreadModes || [];
      const priceText = modes.map((m) => `${m.count}発${m.cost}PT`).join('／');
      return {
        iconHtml: ptIconHtml(),
        name: '保有ポイント (PT)',
        tag: `${pt} PT`,
        tagColor: '#ffb800',
        desc: `タイトル射的・キャップ合成・カード複製会社の研究と複製に使用します（${priceText}）。`,
      };
    });

    bindTooltipTrigger($('hud-balls-pill'), () => {
      const b = (state.meta && state.meta.balls) || 0;
      const single = Data.SHATEKI_CONFIG.ballSingleCost || 50;
      return {
        iconHtml: uiIconHtml('ui_ball', 'px-ui-icon px-ui-icon--xs'),
        name: '無料パチンコ玉',
        tag: `${b} 玉`,
        tagColor: '#f1f5f9',
        desc: `タイトル射的を撃つ際、PTより先に自動で消費されます（1玉＝${single}PT分）。`,
      };
    });

    bindTooltipTrigger($('hud-ticket-pill'), () => {
      const t = (state.meta && state.meta.freeTickets) || 0;
      return {
        iconHtml: uiIconHtml('ui_ticket', 'px-ui-icon px-ui-icon--xs'),
        name: '無料玉券',
        tag: `${t} 枚`,
        tagColor: '#c084fc',
        desc: '射的場の下部「+3玉」ボタンで無料パチンコ玉3個と交換できます。',
      };
    });

    bindTooltipTrigger($('trial-chip'), () => {
      if (state.run && state.run.mode === 'ura' && state.run.uraGimmick) {
        const g = state.run.uraGimmick;
        const shattered = g.id === 'naked' && state.run.nakedNeutralized;
        return {
          name: shattered ? `🔔 ${g.name}（無効化済！）` : `${g.icon} 裏ギミック：${g.name}`,
          tag: shattered ? 'ミニッツリピーター0.44' : '裏ステージ常時発動',
          tagColor: shattered ? '#00e68a' : g.color || '#f43f5e',
          desc: shattered
            ? `ミニッツリピーター「0.44」の効果により、このステージのネイキッドは無効化されました！全カード・ジェム・リューズキャップ・三大機構が通常通り発動します。`
            : `${g.desc}\n（裏ステージは全10面がギミック戦！2面クリア毎にジェム入手・クリア後は強制射的！）`,
        };
      }
      const tr = state.roundConfig && state.roundConfig.trial;
      return {
        name: tr ? `⚡ ギミック戦：${tr.label}` : '⚡ ギミック戦',
        tag: '恒久PT+20 & 無料券',
        tagColor: '#fb7185',
        desc: tr
          ? `5ステージごとの試練ステージ！（STAGE 5＝精密の試練［セーフ半減・GREAT以上+15点］／STAGE 10＝逆回転ダイヤル。クリアで恒久PT＋20＆🎟無料玉券！）`
          : '5ステージごとに発生する特殊ルールステージです。',
      };
    });

    bindTooltipTrigger($('clock-speed-pill'), () => {
      const spd =
        state.roundConfig && state.run
          ? Engine.computeClockSpeed(state.roundConfig, state.elapsed, state.run, state.activeEffects)
          : 1;
      return {
        name: '⏱ 現在の時計スピード',
        tag: `${spd.toFixed(2)}倍速`,
        tagColor: '#00e5ff',
        desc: '1.00倍が通常速度。スロー系カードで遅くなり、ギミック戦や「禁断の全知眼」などで速くなります。',
      };
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.is-interactive') && !e.target.closest('.part-chip') && !e.target.closest('.res-badge') && !e.target.closest('.charm-pendulum')) {
        hideTooltip();
      }
    });
  }

  // ==================== POCKET-WATCH DROP & CENTER-RING PENDULUM ("ぶらんぶらん") ====================
  function settleWatchDrop(which) {
    const anim = state.watchDropAnim[which];
    if (anim && anim.rafId) {
      cancelAnimationFrame(anim.rafId);
    }
    state.watchDropAnim[which] = null;
    const rig = $(which === 'title' ? 'title-pendulum-rig' : 'dial-pendulum-rig');
    const chain = $(which === 'title' ? 'title-drop-chain' : 'dial-drop-chain');
    if (rig) {
      rig.style.transform = '';
      rig.style.opacity = '';
    }
    if (chain) {
      chain.style.opacity = '0';
      chain.style.transform = 'translateX(-50%)';
    }
  }

  function triggerWatchDropSwing(which, { light = false, silent = false } = {}) {
    settleWatchDrop(which);
    const rig = $(which === 'title' ? 'title-pendulum-rig' : 'dial-pendulum-rig');
    const chain = $(which === 'title' ? 'title-drop-chain' : 'dial-drop-chain');
    const shell = $(which === 'title' ? 'title-watch-shell' : 'dial-drop-shell');
    if (!rig) return;

    const isTitle = which === 'title';
    const dir = state.watchDropDir;
    state.watchDropDir = -dir;

    const fallDur = isTitle ? 0.23 : light ? 0.2 : 0.25;
    const dropPx = isTitle ? 145 : light ? 165 : 255;
    const startAngle = -dir * (isTitle ? 14 : light ? 13 : 16);

    const anim = {
      rafId: null,
      phase: 'fall',
      t: 0,
      lastTs: performance.now(),
      y: -dropPx,
      yVel: 0,
      angle: startAngle,
      angVel: 0,
      chainAlpha: 0,
      chainRetract: 0,
    };
    state.watchDropAnim[which] = anim;

    const applyFrame = () => {
      rig.style.transform = `translateY(${anim.y.toFixed(2)}px) rotate(${anim.angle.toFixed(2)}deg)`;
      if (chain) {
        const cy = anim.y - anim.chainRetract;
        chain.style.opacity = anim.chainAlpha.toFixed(3);
        chain.style.transform = `translateX(-50%) translateY(${cy.toFixed(2)}px)`;
      }
    };

    applyFrame();

    const step = (now) => {
      if (state.watchDropAnim[which] !== anim) return;
      const dt = Math.min(0.04, Math.max(0.001, (now - anim.lastTs) / 1000));
      anim.lastTs = now;
      anim.t += dt;

      if (anim.phase === 'fall') {
        const p = Math.min(1, anim.t / fallDur);
        anim.y = -dropPx * (1 - p * p);
        anim.angle = startAngle * (1 - p * 0.22);
        anim.chainAlpha = Math.min(1, p * 3.8);

        if (p >= 1) {
          // Center bow ring catches taut on the brass hook -> bouncy downward tug + juicy pendulum swing!
          anim.phase = 'swing';
          anim.y = 0;
          anim.yVel = isTitle ? 220 : light ? 235 : 340;
          anim.angVel = dir * (isTitle ? 235 : light ? 225 : 295);
          anim.chainAlpha = 1;
          if (!silent) {
            Audio.playWatchDropCatch(light || isTitle);
          }
          if (!isTitle && shell) {
            const rect = shell.getBoundingClientRect();
            if (rect.width > 0) {
              FX.burst(rect.left + rect.width * 0.5, rect.top + rect.height * 0.085, '#ffd670', light ? 7 : 11, 95);
            }
          }
        }
      } else {
        // Vertical catch bounce spring on the center ring
        const yAcc = -340 * anim.y - 21 * anim.yVel;
        anim.yVel += yAcc * dt;
        anim.y += anim.yVel * dt;

        // True gravity pendulum pivoting strictly around the center bow ring (transform-origin: 50% 8.5%)
        const omegaSq = isTitle ? 96 : 82;
        const damp = isTitle ? 2.15 : 1.9;
        const rad = (anim.angle * Math.PI) / 180;
        const angAcc = -omegaSq * Math.sin(rad) * (180 / Math.PI) - damp * anim.angVel;
        anim.angVel += angAcc * dt;
        anim.angle = Engine.clamp(anim.angle + anim.angVel * dt, -34, 34);

        const nearlyStill = Math.abs(anim.angle) < 2.4 && Math.abs(anim.angVel) < 18 && Math.abs(anim.y) < 0.9;
        if (nearlyStill) {
          anim.chainAlpha = Math.max(0, anim.chainAlpha - dt * 3.6);
          anim.chainRetract += dt * 42;
        }

        if (
          Math.abs(anim.angle) < 0.14 &&
          Math.abs(anim.angVel) < 1.6 &&
          Math.abs(anim.y) < 0.22 &&
          Math.abs(anim.yVel) < 2 &&
          anim.chainAlpha <= 0.01
        ) {
          settleWatchDrop(which);
          return;
        }
      }

      applyFrame();
      anim.rafId = requestAnimationFrame(step);
    };

    anim.rafId = requestAnimationFrame(step);
  }

  function cancelTitleUraShatter() {
    if (state.titleShatterAnim && state.titleShatterAnim.rafId) {
      cancelAnimationFrame(state.titleShatterAnim.rafId);
    }
    state.titleShatterAnim = null;
    const gemEl = $('title-falling-gem');
    const shardHost = $('title-glass-shards');
    const shell = $('title-watch-shell');
    if (gemEl) {
      gemEl.style.opacity = '0';
      gemEl.style.transform = 'translate(-50%, -50%)';
    }
    if (shardHost) shardHost.innerHTML = '';
    if (shell) shell.classList.remove('is-shatter-flash');
  }

  function triggerTitleUraShatter({ silent = false } = {}) {
    settleWatchDrop('title');
    cancelTitleUraShatter();

    const shell = $('title-watch-shell');
    const rig = $('title-pendulum-rig');
    const chain = $('title-drop-chain');
    const gemEl = $('title-falling-gem');
    const gemImg = $('title-falling-gem-img');
    const shardHost = $('title-glass-shards');
    if (!shell || !rig || !gemEl) return;

    // Pick a gem sprite (prefer player's equipped/owned gems, cycling through all 5 pixel gems)
    const allGemIds = (Data.GEMS || []).map((g) => g.id);
    const preferred = (state.meta && Array.isArray(state.meta.equippedGems) && state.meta.equippedGems.filter(Boolean)) || [];
    const pool = preferred.length > 0 ? preferred : allGemIds.length > 0 ? allGemIds : ['gem_point'];
    const gemId = pool[state.uraGemCycleIdx % pool.length];
    state.uraGemCycleIdx += 1;
    if (gemImg) gemImg.src = `assets/pixel/gems/${gemId}.png`;

    // Start unbroken high up so the falling Gem visibly SHATTERS the glass and knocks the watch down!
    shell.classList.remove('is-glass-shattered', 'is-shatter-flash');
    state.titleOrbitReveal = 0;
    if (shardHost) shardHost.innerHTML = '';

    const dir = state.watchDropDir;
    state.watchDropDir = -dir;

    const startWatchY = -108;
    const gemStartY = -275;
    const gemFallDur = 0.22;

    const anim = {
      rafId: null,
      phase: 'gem_fall', // 'gem_fall' -> 'knockdown' -> 'swing'
      t: 0,
      lastTs: performance.now(),
      y: startWatchY,
      yVel: 0,
      angle: -dir * 9,
      angVel: 0,
      chainAlpha: 0.9,
      chainRetract: 0,
      shards: [],
    };
    state.titleShatterAnim = anim;

    const spawnShards = (originY) => {
      if (!shardHost) return;
      shardHost.innerHTML = '';
      const shardPolys = [
        'polygon(50% 0%, 100% 62%, 18% 100%, 0% 35%)',
        'polygon(15% 0%, 95% 22%, 75% 100%, 0% 70%)',
        'polygon(40% 0%, 100% 45%, 52% 100%, 5% 65%)',
        'polygon(20% 5%, 100% 0%, 82% 95%, 0% 60%)',
      ];
      for (let i = 0; i < 11; i++) {
        const el = document.createElement('span');
        el.className = 'glass-shard';
        const ang = (i / 11) * Math.PI * 2 + (Math.random() - 0.5) * 0.42;
        const spd = 62 + Math.random() * 115;
        const size = 6 + Math.random() * 7;
        el.style.width = `${size.toFixed(1)}px`;
        el.style.height = `${size.toFixed(1)}px`;
        el.style.clipPath = shardPolys[i % shardPolys.length];
        shardHost.appendChild(el);
        anim.shards.push({
          el,
          x: (Math.random() - 0.5) * 14,
          y: originY + (Math.random() - 0.5) * 14,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 65,
          rot: Math.random() * 360,
          vrot: (Math.random() > 0.5 ? 1 : -1) * (240 + Math.random() * 340),
          life: 0.72 + Math.random() * 0.34,
          maxLife: 1.06,
        });
      }
    };

    if (!silent) Audio.playGemMeteorDrop();

    const applyWatchFrame = () => {
      rig.style.transform = `translateY(${anim.y.toFixed(2)}px) rotate(${anim.angle.toFixed(2)}deg)`;
      if (chain) {
        const cy = anim.y - anim.chainRetract;
        chain.style.opacity = anim.chainAlpha.toFixed(3);
        chain.style.transform = `translateX(-50%) translateY(${cy.toFixed(2)}px)`;
      }
    };

    applyWatchFrame();

    const step = (now) => {
      if (state.titleShatterAnim !== anim) return;
      const dt = Math.min(0.04, Math.max(0.001, (now - anim.lastTs) / 1000));
      anim.lastTs = now;
      anim.t += dt;

      // Update flying glass shards
      for (let i = anim.shards.length - 1; i >= 0; i--) {
        const sh = anim.shards[i];
        sh.life -= dt;
        if (sh.life <= 0) {
          sh.el.remove();
          anim.shards.splice(i, 1);
          continue;
        }
        sh.vy += 580 * dt;
        sh.x += sh.vx * dt;
        sh.y += sh.vy * dt;
        sh.rot += sh.vrot * dt;
        const alpha = Math.min(1, sh.life / (sh.maxLife * 0.45));
        sh.el.style.opacity = alpha.toFixed(3);
        sh.el.style.transform = `translate(calc(-50% + ${sh.x.toFixed(1)}px), calc(-50% + ${sh.y.toFixed(1)}px)) rotate(${sh.rot.toFixed(1)}deg)`;
      }

      if (anim.phase === 'gem_fall') {
        const p = Math.min(1, anim.t / gemFallDur);
        const gemY = gemStartY + (startWatchY - gemStartY) * (p * p);
        const gemRot = p * 230;
        const gemScale = 0.9 + p * 0.35;
        gemEl.style.opacity = Math.min(1, p * 4.5).toFixed(3);
        gemEl.style.transform = `translate(-50%, calc(-50% + ${gemY.toFixed(1)}px)) rotate(${gemRot.toFixed(1)}deg) scale(${gemScale.toFixed(2)})`;
        // Watch trembles faintly as the gem closes in
        anim.y = startWatchY + p * 8;
        applyWatchFrame();

        if (p >= 1) {
          // IMPACT! SHATTER THE WATCH CRYSTAL & KNOCK THE WATCH DOWNWARD!
          anim.phase = 'knockdown';
          gemEl.style.opacity = '0';
          shell.classList.add('is-glass-shattered', 'is-shatter-flash');
          setTimeout(() => {
            if (shell) shell.classList.remove('is-shatter-flash');
          }, 95);

          spawnShards(anim.y);
          state.titleOrbitReveal = 0.01;
          if (!silent) {
            try { Audio.playGlassShatter(); } catch (_) {}
          }

          const rect = shell.getBoundingClientRect();
          if (rect.width > 0) {
            const impactX = rect.left + rect.width * 0.5;
            const impactY = rect.top + rect.height * 0.58 + anim.y;
            FX.burst(impactX, impactY, '#e0f2fe', 18, 230);
            FX.burst(impactX, impactY, '#f43f5e', 14, 195);
            FX.ring(impactX, impactY, '#f43f5e', 115);
            FX.shake($('screen-title'), 'heavy');
          }

          anim.yVel = 460;
          anim.angVel = dir * 135;
        }
      } else if (anim.phase === 'knockdown') {
        // Shattered watch plunges down under impact + gravity until center ring catches on chain!
        anim.yVel += 1550 * dt;
        anim.y += anim.yVel * dt;
        anim.angle = Engine.clamp(anim.angle + anim.angVel * dt, -34, 34);
        anim.chainAlpha = 1;

        if (anim.y >= 0) {
          anim.phase = 'swing';
          anim.y = 0;
          anim.yVel = 300;
          anim.angVel = dir * 320;
          if (!silent) Audio.playWatchDropCatch(false);
        }
        applyWatchFrame();
      } else {
        // Center ring caught taut -> heavy dramatic pendulum ぶらんぶらん swing!
        const yAcc = -330 * anim.y - 20 * anim.yVel;
        anim.yVel += yAcc * dt;
        anim.y += anim.yVel * dt;

        const omegaSq = 92;
        const damp = 1.9;
        const rad = (anim.angle * Math.PI) / 180;
        const angAcc = -omegaSq * Math.sin(rad) * (180 / Math.PI) - damp * anim.angVel;
        anim.angVel += angAcc * dt;
        anim.angle = Engine.clamp(anim.angle + anim.angVel * dt, -36, 36);

        const nearlyStill = Math.abs(anim.angle) < 2.4 && Math.abs(anim.angVel) < 18 && Math.abs(anim.y) < 0.9;
        if (nearlyStill) {
          anim.chainAlpha = Math.max(0, anim.chainAlpha - dt * 3.4);
          anim.chainRetract += dt * 42;
        }

        applyWatchFrame();

        if (
          Math.abs(anim.angle) < 0.14 &&
          Math.abs(anim.angVel) < 1.6 &&
          Math.abs(anim.y) < 0.22 &&
          Math.abs(anim.yVel) < 2 &&
          anim.chainAlpha <= 0.01 &&
          anim.shards.length === 0
        ) {
          rig.style.transform = '';
          if (chain) {
            chain.style.opacity = '0';
            chain.style.transform = 'translateX(-50%)';
          }
          state.titleShatterAnim = null;
          return;
        }
      }

      anim.rafId = requestAnimationFrame(step);
    };

    anim.rafId = requestAnimationFrame(step);
  }

  function kickWatchPendulum(which) {
    if (which === 'title' && state.titleShatterAnim) {
      if (state.titleShatterAnim.phase === 'swing') {
        const dir = state.watchDropDir;
        state.watchDropDir = -dir;
        state.titleShatterAnim.angVel = Engine.clamp(state.titleShatterAnim.angVel + dir * 240, -360, 360);
        state.titleShatterAnim.yVel = Math.max(state.titleShatterAnim.yVel, 140);
        state.titleShatterAnim.chainAlpha = 1;
        state.titleShatterAnim.chainRetract = 0;
        Audio.playWatchDropCatch(true);
      }
      return;
    }
    const existing = state.watchDropAnim[which];
    if (existing && existing.phase === 'swing') {
      const dir = state.watchDropDir;
      state.watchDropDir = -dir;
      existing.angVel = Engine.clamp(existing.angVel + dir * 240, -340, 340);
      existing.yVel = Math.max(existing.yVel, 140);
      existing.chainAlpha = 1;
      existing.chainRetract = 0;
      Audio.playWatchDropCatch(true);
      return;
    }
    if (which === 'title' && Engine.isUraUnlocked(state.meta) && state.meta.selectedMode === 'ura') {
      triggerTitleUraShatter({ silent: false });
      return;
    }
    triggerWatchDropSwing(which, { light: true, silent: false });
  }

  // ==================== RUN & STAGE FLOW ====================
  function clearPendingPhaseTimer() {
    if (state.pendingPhaseTimer) {
      clearTimeout(state.pendingPhaseTimer);
      state.pendingPhaseTimer = null;
    }
  }

  function schedulePhaseTimer(fn, delayMs) {
    clearPendingPhaseTimer();
    state.pendingPhaseTimer = setTimeout(() => {
      state.pendingPhaseTimer = null;
      fn();
    }, delayMs);
  }

  function clearPlayReadoutUi() {
    const badge = $('dial-grade-badge');
    if (badge) {
      badge.classList.remove('is-shown');
      badge.textContent = '';
    }
    const resReadout = $('dial-result-readout');
    if (resReadout) {
      resReadout.classList.remove('is-shown');
      resReadout.textContent = '';
      resReadout.style.color = '';
    }
    const needle = $('pbar-needle');
    if (needle) needle.classList.remove('is-visible');
    const chips = $('breakdown-chips');
    if (chips) chips.innerHTML = '';
  }

  function startNewRun() {
    clearPendingPhaseTimer();
    cancelStopwatchLoop();
    $('stage-choice-modal').classList.remove('is-open');
    $('swap-modal').classList.remove('is-open');
    $('town-map-modal').classList.remove('is-open');
    $('random-event-modal').classList.remove('is-open');
    $('story-modal').classList.remove('is-open');
    state.lastRunEnding = null;

    state.run = Engine.createNewRun(state.meta, { consumeDeck: true });
    const eventsActive =
      state.run.eventsEnabled !== false && Engine.areStoryEventsEnabled(state.meta);
    const shouldPlayOpening =
      eventsActive &&
      state.run.mode === 'normal' &&
      !(state.meta.story && state.meta.story.seenOpening);
    if (shouldPlayOpening) {
      if (!state.meta.story) {
        state.meta.story = {
          eventsEnabled: Engine.areStoryEventsEnabled(state.meta),
          seenOpening: true,
          seenShatekiUnlock: false,
          seenNormalStages: {},
          seenUraStages: {},
          seenEndings: {},
          affection: { natsume: 0, rokka: 0, shion: 0 },
          recentEventIds: [],
          autoSkipSeen: false,
        };
      }
      state.meta.story.seenOpening = true;
    }
    saveMeta();

    clearPlayReadoutUi();

    Audio.playUiClick();
    switchScreen('play');
    prepareRound(1, false, { resetStage: true, dropWatch: 'full' });

    if (shouldPlayOpening && Data.STORY_SCENES && Data.STORY_SCENES.opening) {
      openStoryScene({
        kicker: Data.STORY_SCENES.opening.kicker,
        title: Data.STORY_SCENES.opening.title,
        lines: Data.STORY_SCENES.opening.lines,
        sceneContext: { sceneType: 'opening' },
        canAutoSkip: false,
      });
    }
  }

  function prepareRound(roundNum, preserveLastReadout = false, { resetStage = true, dropWatch = null, keepTarget = false } = {}) {
    clearPendingPhaseTimer();
    const run = state.run;
    if (resetStage) {
      state.stageGhosts = [];
      Engine.initStageState(run, roundNum);
    } else {
      run.round = roundNum;
    }
    state.phase = 'ready';
    state.elapsed = 0;
    state.hasTriggeredJamSfx = false;
    state.hasTriggeredBlackoutSfx = false;
    state.hasTriggeredHandBlackoutSfx = false;
    state.hasTriggeredHalfFlash = false;
    state.hasTriggeredApproachBeep = false;
    state.lastHalfTickIdx = 0;
    state.lastWholeSecIdx = 0;
    state.activeEffects = { peekRemaining: 0, halfFlashRemaining: 0, slowmoRemaining: 0, realElapsed: 0 };

    const peekCfg = Engine.getPeekConfig(run);
    const slowCfg = Engine.getSlowmoConfig(run);
    state.peekChargesLeft = peekCfg.charges;
    state.slowmoChargesLeft = slowCfg.charges;

    // With no stops left there is no next target: the one just played stays beside its result.
    if (!keepTarget) state.roundConfig = Engine.generateRoundConfig(roundNum, run);
    if (resetStage) {
      if (run.mode === 'ura' && run.uraGimmick) {
        if (run.uraGimmick.id === 'naked' && run.nakedNeutralized) {
          showToast('🔔 ミニッツリピーター0.44発動！ネイキッドを無効化した！');
        } else if (run.uraGimmick.id === 'one_wing') {
          const isLateBan = (run.uraOneWingSide || 'early_only') === 'early_only';
          showToast(
            isLateBan
              ? '🪽 裏ギミック：片翼の刻（遅止め禁止！目標より手前で止めろ）'
              : '🪽 裏ギミック：片翼の刻（早止め禁止！目標以降で止めろ）'
          );
        } else {
          showToast(`${run.uraGimmick.icon} 裏ギミック：${run.uraGimmick.name}（${run.uraGimmick.desc}）`);
        }
      } else if (state.roundConfig.isTrial && state.roundConfig.trial) {
        showToast(`⚡ ギミック戦：${state.roundConfig.trial.label}（クリアで恒久PT+20＆無料券！）`);
      }
    }

    const shouldClearReadout = !preserveLastReadout || resetStage || (run.stageTriesUsed || 0) === 0;
    if (shouldClearReadout) {
      clearPlayReadoutUi();
    }
    renderPlayUi(!shouldClearReadout);
    if (state.screen === 'play' && (dropWatch || resetStage)) {
      triggerWatchDropSwing('play', { light: dropWatch !== 'full' });
    }
  }

  function renderQuotaStrip() {
    const run = state.run;
    if (!run) return;
    const score = run.stageScore || 0;
    const quota = Math.max(1, run.stageQuota || 100);
    const pct = Math.min(100, Math.round((score / quota) * 100));
    const nextMult = Engine.getNextComboMult(run);
    const triesTotal = run.stageTriesTotal || run.lives || 3;
    const triesLeft = Math.max(0, triesTotal - (run.stageTriesUsed || 0));
    const maxScored = Data.SHATEKI_CONFIG.maxScoredStopsPerStage || 5;
    const scoredCnt = Math.min(maxScored, (run.stageHitScores || []).length);

    $('quota-current').textContent = String(score);
    $('quota-target').textContent = String(quota);
    $('quota-bar-fill').style.width = `${pct}%`;
    $('quota-strip').classList.toggle('is-cleared', score >= quota || Boolean(run.stageQuotaBanked));

    const comboEl = $('quota-combo-badge');
    comboEl.textContent = `次 ×${nextMult}`;
    comboEl.classList.toggle('is-hot', nextMult >= 4);
    $('dial-frame').dataset.heat = String(Math.round(Math.log2(Math.max(1, nextMult))));

    $('quota-tries-text').textContent = `上位 ${scoredCnt}/${maxScored}反映`;
  }

  function renderPlayUi(preserveLastReadout = false) {
    const freshStage = Boolean(state.run && (state.run.stageTriesUsed || 0) === 0 && state.phase === 'ready');
    const keepReadout = Boolean(preserveLastReadout) && !freshStage;
    if (!keepReadout) clearPlayReadoutUi();
    renderTopHud();
    renderRoundBanner();
    renderWatchAppearance();
    renderComplicationsDial();
    renderPlayDialCharms();
    renderBuffDrawer();
    updateDialZones();
    if (!keepReadout) updateDialVisual(0, false);
    renderStopGhosts();
    renderControls();
    renderOwnedParts($('parts-grid'), []);
  }

  function precisionBarPct(delta) {
    return Engine.clamp(50 + (delta / 0.65) * 50, 2, 98);
  }

  // Faint marks where this stage's earlier stops landed, so the next press can be corrected by feel.
  function renderStopGhosts() {
    const recent = state.stageGhosts.slice(-5);
    $('pbar-ghosts').innerHTML = recent
      .map((g, i) => {
        const opacity = 0.3 + 0.55 * ((i + 1) / recent.length);
        return `<i class="${g.success ? 'is-hit' : 'is-miss'}" style="left:${precisionBarPct(g.delta).toFixed(1)}%;opacity:${opacity.toFixed(2)}"></i>`;
      })
      .join('');
  }

  function updateClockSpeedPill(spd, isCrazy, show) {
    const pill = $('clock-speed-pill');
    const txt = $('clock-speed-text');
    if (!pill || !txt) return;
    pill.style.display = show ? 'inline-flex' : 'none';
    if (!show) return;
    txt.textContent = isCrazy ? `変動 ×${spd.toFixed(2)}` : `×${spd.toFixed(2)}`;
    pill.classList.toggle('is-speed-fast', spd > 1.08);
    pill.classList.toggle('is-speed-slow', spd < 0.94);
    pill.classList.toggle('is-speed-crazy', Boolean(isCrazy));
  }

  function renderRoundBanner() {
    const run = state.run;
    const rc = state.roundConfig;
    if (!run || !rc) return;

    const isUra = run.mode === 'ura';
    const isCrazy = Boolean(isUra && run.uraGimmick && run.uraGimmick.id === 'crazy_time');
    $('screen-play').classList.toggle('is-ura-run', isUra);

    const win = Engine.getEffectiveWindows(rc.round, run);
    const low = Math.max(0, rc.target - win.early).toFixed(2);
    const high = (rc.target + win.late).toFixed(2);

    const banner = $('round-banner');
    banner.classList.toggle('is-trial', rc.isTrial || isUra);

    $('round-chip').innerHTML = isUra
      ? `${uiIconHtml('ui_mode_ura', 'px-ui-icon px-ui-icon--xs')}裏 S${rc.round}/${run.maxStages || 10}`
      : `STAGE ${rc.round}/${run.maxStages || 10}`;
    const gBanner = $('gimmick-banner');
    const gTag = $('gimmick-banner-tag');
    const gDesc = $('gimmick-banner-desc');
    gBanner.classList.remove('is-ura', 'is-trial', 'is-neutralized');

    // Keep #trial-chip hidden whenever #gimmick-banner displays the full gimmick explanation (no duplicate clutter!)
    $('trial-chip').style.display = 'none';

    if (isUra && run.uraGimmick) {
      const g = run.uraGimmick;
      const shattered = g.id === 'naked' && run.nakedNeutralized;

      gBanner.style.display = 'flex';
      if (shattered) {
        gBanner.classList.add('is-neutralized');
        gTag.innerHTML = `${complicationSpriteHtml('minute_repeater', 'px-ui-icon px-ui-icon--xs')}ネイキッド無効化！`;
        gDesc.textContent = 'ミニッツリピーター0.44発動！全カード・ジェム・機構が復活中';
      } else {
        gBanner.classList.add('is-ura');
        gTag.innerHTML = `${gimmickIconHtml(g, 'px-ui-icon px-ui-icon--xs')}${g.name}`;
        let desc = g.shortDesc || g.desc;
        if (g.id === 'crazy_time') {
          desc = Engine.isComplicationActive(run, 'tourbillon')
            ? '速度変動（トゥールビヨン75%軽減中・右上倍率表示）'
            : '速度0.45〜2.15×変動（右上に現在倍率を常時表示）';
        } else if (g.id === 'one_wing') {
          const isLateBan = (run.uraOneWingSide || 'early_only') === 'early_only';
          const hasTour = Engine.isComplicationActive(run, 'tourbillon');
          gTag.innerHTML = `${gimmickIconHtml('one_wing', 'px-ui-icon px-ui-icon--xs')}${
            isLateBan ? '片翼の刻（遅止め禁止）' : '片翼の刻（早止め禁止）'
          }`;
          desc = isLateBan
            ? hasTour
              ? '目標オーバーNG（トゥールビヨンで35%救済中・速度1.00×）'
              : '目標オーバー即ミス！手前で止めろ（速度は等速1.00倍）'
            : hasTour
            ? '早止めNG（トゥールビヨンで35%救済中・速度1.00×）'
            : '早止め即ミス！目標以降を狙え（速度は等速1.00倍）';
        }
        gDesc.textContent = desc;
      }
    } else if (rc.isTrial && rc.trial) {
      const trialDescMap = {
        precision_trial: '時計は等速1.00倍！セーフ得点半減・GREAT以上+15点＆ノルマ-18%（クリアでPT+20＆無料券）',
        fast_beat: '1.28倍速進行！クリアでPT+20＆無料券',
        reverse_count: '文字盤の針が逆回転！（クリアでPT+20＆無料券）',
        ramp_accel: '経過で徐々に加速！',
        lcd_jam: '後半45%で針が霧に隠れる！',
        wave_pulse: '時計速度が波状に変動！',
      };
      const cleanLabel = String(rc.trial.label || '').replace(/^🎯\s*/, '');
      gBanner.style.display = 'flex';
      gBanner.classList.add('is-trial');
      gTag.innerHTML = `${gimmickIconHtml(rc.trial.id, 'px-ui-icon px-ui-icon--xs')}${cleanLabel}`;
      gDesc.textContent = trialDescMap[rc.trial.id] || '特殊ルールステージ！';
    } else {
      gBanner.style.display = 'none';
    }

    const spd = Engine.computeClockSpeed(rc, state.elapsed, run, state.activeEffects);
    const showSpeed =
      isCrazy ||
      (rc.speedMode && rc.speedMode !== 'constant') ||
      Math.abs(spd - 1.0) > 0.01 ||
      Engine.hasPart(run, 'mod_speedometer') ||
      state.activeEffects.peekRemaining > 0;
    updateClockSpeedPill(spd, isCrazy, showSpeed);

    $('target-time').textContent = rc.countdown
      ? `${rc.target.toFixed(2)}秒(逆)`
      : `${rc.target.toFixed(2)}秒`;

    $('window-value').textContent = `${low}〜${high}`;
    $('window-next').textContent = win.isSymmetric
      ? `±${win.early.toFixed(2)}秒`
      : `-${win.early.toFixed(2)}/+${win.late.toFixed(2)}`;

    renderQuotaStrip();
  }

  function advanceClearedStage() {
    clearPendingPhaseTimer();
    if (state.phase !== 'ready' || !state.run) return;
    const fin = Engine.completeCurrentStage(state.run, state.meta);
    if (!fin.ok) {
      showToast(`ノルマ未達 (${fin.stageScore || 0}/${fin.stageQuota || 100}点) — 残り回数で回収しよう！`);
      return;
    }

    const run = state.run;
    const meta = state.meta;
    run.pendingInstantCards = [];
    if (fin.shatekiPtEarned > 0) {
      run.runPointsEarned += fin.shatekiPtEarned;
      grantPermanentPt(fin.shatekiPtEarned);
    }
    if (run.maxStreak > (meta.bestStreak || 0)) meta.bestStreak = run.maxStreak;

    const midUnlocked = Engine.evaluateUnlocks(run, meta);
    if (midUnlocked.length > 0) {
      if (!Array.isArray(run.runUnlockedMilestones)) run.runUnlockedMilestones = [];
      for (const ms of midUnlocked) run.runUnlockedMilestones.push(ms);
      showToast(`🎉 解放：${midUnlocked.map((x) => x.title).join(' / ')}`);
    }
    saveMeta();
    renderTopHud();

    if (fin.gemEarned) {
      showToast(`💎 ジェム入手：${fin.gemEarned.icon} ${fin.gemEarned.name}！${fin.gemAutoEquipped ? '（時計に自動装着！）' : ''}`);
    }

    if (fin.isVictory || fin.isDemoVictory) {
      state.phase = 'over';
      showSummary(
        { effectiveTime: state.roundConfig ? state.roundConfig.target : 3.0 },
        { victory: Boolean(fin.isVictory), demoVictory: Boolean(fin.isDemoVictory) }
      );
      return;
    }

    if (run.mode === 'ura') {
      openShateki('ura_forced');
      return;
    }

    openStageChoiceModal(
      { shatekiPtEarned: fin.shatekiPtEarned, stageScore: fin.stageScore, stageQuota: fin.stageQuota },
      false
    );
  }

  function renderControls() {
    const run = state.run;
    if (!run) return;

    const budget = Engine.getRunShatekiBudget(run, state.meta);
    const bonusUnlocked = Engine.isBonusShatekiUnlocked(state.meta);
    const maxStages = run.demoMaxStages || run.maxStages || 10;
    const showClearBar = state.phase === 'ready' && budget.isQuotaMet && run.round < maxStages;
    const isRoulette = Boolean(run.stageAntiGravityActive && !Engine.isNakedActive(run));

    const clearBar = $('stage-clear-bar');
    clearBar.style.display = showClearBar ? 'grid' : 'none';
    clearBar.classList.toggle('is-single', !bonusUnlocked);
    if (showClearBar) {
      $('btn-stage-advance').innerHTML = run.mode === 'ura'
        ? `${shatekiEmblemHtml('shateki-emblem-icon shateki-emblem-icon--xs')}強制射的へ進む`
        : '✅ 次ステージへ (4択)';
      const shBtn = $('btn-stage-shateki');
      shBtn.style.display = bonusUnlocked ? '' : 'none';
      if (bonusUnlocked) {
        const canAfford = budget.spendable >= budget.minShotCost;
        shBtn.innerHTML = canAfford
          ? `${shatekiEmblemHtml('shateki-emblem-icon shateki-emblem-icon--xs')}ボーナス射的 (${budget.spendable}点)`
          : `${shatekiEmblemHtml('shateki-emblem-icon shateki-emblem-icon--xs')}射的 (${budget.spendable}/${budget.minShotCost}点)`;
        shBtn.disabled = !canAfford;
      }
    }

    const dockShatekiBtn = $('btn-play-shateki-peek');
    dockShatekiBtn.style.display = bonusUnlocked ? '' : 'none';
    if (bonusUnlocked) {
      const canShootDock = state.phase === 'ready' && budget.spendable >= budget.minShotCost;
      dockShatekiBtn.classList.toggle('is-affordable', canShootDock);
      dockShatekiBtn.innerHTML = canShootDock
        ? `${shatekiEmblemHtml('shateki-emblem-icon shateki-emblem-icon--xs')}ボーナス(${budget.spendable})`
        : `${shatekiEmblemHtml('shateki-emblem-icon shateki-emblem-icon--xs')}ボーナス射的`;
      dockShatekiBtn.disabled = state.phase === 'running';
    }

    const trig = $('btn-trigger');
    const trigLabel = $('btn-trigger-label');
    const trigTries = $('btn-trigger-tries');
    const triesTotal = run.stageTriesTotal || run.lives || 3;
    const triesUsed = run.stageTriesUsed || 0;
    const triesLeft = Math.max(0, triesTotal - triesUsed);
    trig.classList.remove('trigger-btn--start', 'trigger-btn--stop');
    if (state.phase === 'running') {
      trig.style.display = 'flex';
      trig.classList.add('trigger-btn--stop');
      trigLabel.textContent = isRoulette ? '■ ルーレット停止！' : '■ ストップ！';
      if (trigTries) {
        trigTries.style.display = 'inline-flex';
        trigTries.textContent = `${Math.min(triesTotal, triesUsed + 1)}/${triesTotal}回目`;
        trigTries.classList.remove('is-last-try');
      }
      trig.disabled = false;
    } else if (state.phase === 'ready') {
      if (budget.isQuotaMet && budget.triesLeft <= 0) {
        trig.style.display = 'none';
      } else {
        trig.style.display = 'flex';
        trig.classList.add('trigger-btn--start');
        trigLabel.textContent = isRoulette
          ? '🌀 ルーレット回転！'
          : budget.isQuotaMet
          ? '▶ 続けて稼ぐ'
          : '▶ スタート';
        if (trigTries) {
          trigTries.style.display = 'inline-flex';
          trigTries.textContent = `残${triesLeft}/${triesTotal}回`;
          trigTries.classList.toggle('is-last-try', triesLeft === 1 && !budget.isQuotaMet);
        }
        trig.disabled = false;
      }
    } else {
      trig.style.display = 'flex';
      trig.classList.add('trigger-btn--start');
      trigLabel.textContent = '…';
      if (trigTries) trigTries.style.display = 'none';
      trig.disabled = true;
    }

    renderPlayGemBar();

    // Hide skill row completely unless at least one active skill is unlocked!
    const peekCfg = Engine.getPeekConfig(run);
    const slowCfg = Engine.getSlowmoConfig(run);
    const hasSkills = peekCfg.unlocked || slowCfg.unlocked;
    $('active-tools-row').style.display = hasSkills ? 'grid' : 'none';

    const peekBtn = $('btn-peek');
    peekBtn.style.display = peekCfg.unlocked ? 'flex' : 'none';
    if (peekCfg.unlocked) {
      $('btn-peek-top').innerHTML = `<img src="assets/pixel/cards/mod_peek_unit.png" alt="" class="px-sprite px-ui-icon px-ui-icon--xs" />チラ見 (${state.peekChargesLeft})`;
      peekBtn.disabled = state.phase !== 'running' || state.peekChargesLeft <= 0;
    }

    const slowBtn = $('btn-slowmo');
    slowBtn.style.display = slowCfg.unlocked ? 'flex' : 'none';
    if (slowCfg.unlocked) {
      $('btn-slowmo-top').innerHTML = `<img src="assets/pixel/cards/mod_slowmo_unit.png" alt="" class="px-sprite px-ui-icon px-ui-icon--xs" />スロー (${state.slowmoChargesLeft})`;
      slowBtn.disabled = state.phase !== 'running' || state.slowmoChargesLeft <= 0;
    }
  }

  function renderOwnedParts(targetEl, procIds = []) {
    const run = state.run;
    if (!targetEl || !run) return;
    const entries = Object.entries(run.parts).filter(([, lv]) => lv > 0);
    const demeritEntries = Object.entries(run.demerits || {}).filter(([, lv]) => lv > 0);
    const naked = Engine.isNakedActive(run);
    if (targetEl.id === 'parts-grid') {
      $('owned-count').textContent = `${Engine.getRunUsedSlots(run)}/${Engine.getRunSlotCapacity(run)}枠${
        demeritEntries.length > 0 ? `・デメリット${demeritEntries.length}` : ''
      }`;
      $('btn-open-owned').style.display = entries.length + demeritEntries.length > 0 ? 'inline-block' : 'none';
      const syn = Engine.getActiveArchetypes(run);
      renderResonanceBadges($('play-resonance-bar'), syn.active);
    }
    if (entries.length === 0 && demeritEntries.length === 0) {
      targetEl.innerHTML = '<div class="parts-empty">カードなし</div>';
      return;
    }

    targetEl.innerHTML = '';
    const isScrollablePlayDock = targetEl.id === 'parts-grid';
    const maxVisible = isScrollablePlayDock ? Infinity : window.innerWidth <= 880 ? 7 : 14;
    let shown = 0;

    for (const [id, lv] of demeritEntries) {
      if (shown >= maxVisible) break;
      const curse = Data.DEMERIT_MAP && Data.DEMERIT_MAP[id];
      if (!curse) continue;
      const chip = document.createElement('div');
      chip.className = 'part-chip is-demerit';
      chip.innerHTML = `${curseSpriteHtml(curse, 'px-icon-xs')}<span>${curse.name}</span><span class="part-lv">${lv}</span>`;
      bindTooltipTrigger(chip, () => ({
        name: `【デメリット】${curse.name} (Lv.${lv})`,
        tag: naked ? 'ネイキッド中無効' : 'スリーブ無視・強制取得',
        tagColor: '#f43f5e',
        desc: `${curse.desc(lv)}${naked ? '\n※現在はネイキッド発動中のため無効化されています' : ''}`,
      }));
      targetEl.appendChild(chip);
      shown++;
    }

    for (const [id, lv] of entries) {
      if (shown >= maxVisible) break;
      const part = Data.PART_MAP[id];
      if (!part) continue;
      const rar = Data.RARITY[part.rarity];
      const cost = Engine.getCardSlotCost(part);
      const isGold = Engine.isGoldPart(run, id);
      const runSleeveKey = Engine.getRunCardSleeve(run, id);
      const runSleeveDef = runSleeveKey && Data.SLEEVE_TYPES ? Data.SLEEVE_TYPES[runSleeveKey] : null;
      const effPow = naked ? lv : Engine.getPartEffectivePower(run, id);
      const chip = document.createElement('div');
      chip.className = `part-chip${isGold ? ' part-chip--gold' : ''}${
        runSleeveKey === 'guard' || runSleeveKey === 'gold_guard' ? ` part-chip--${runSleeveKey}` : ''
      }${procIds.includes(id) ? ' part-chip--proc' : ''}`;
      chip.style.borderColor = rar.color;
      if (naked) chip.style.opacity = '0.45';
      chip.innerHTML = `${cardSpriteHtml(part, 'px-icon-xs')}${
        runSleeveDef ? `<span title="${runSleeveDef.name}">${runSleeveDef.icon}</span>` : ''
      }<span>${part.name}</span><span class="slot-cost-pip">${cost}枠</span><span class="part-lv">${lv}</span>${
        isGold ? '<span class="gold-x5-tag">×2</span>' : ''
      }`;
      const extra = `${cost}枠${runSleeveDef ? ` ／ ${runSleeveDef.icon} ${runSleeveDef.name}` : ''}${
        isGold ? ' ／ ✨ ゴールド効果×2' : ''
      }${naked ? ' ／ 🚫 ネイキッド中無効' : ''}`;
      chip.addEventListener('mouseenter', (e) => showTooltip(part, effPow, e, extra));
      chip.addEventListener('mousemove', (e) => moveTooltip(e));
      chip.addEventListener('mouseleave', hideTooltip);
      chip.addEventListener('click', (e) => {
        e.stopPropagation();
        openCardCloseup(part, { lv: effPow, displayLv: lv, isGold, sleeveDef: runSleeveDef });
      });
      targetEl.appendChild(chip);
      shown++;
    }
    const totalAll = entries.length + demeritEntries.length;
    if (totalAll > shown) {
      const more = document.createElement('span');
      more.className = 'part-chip';
      more.textContent = `+${totalAll - shown}`;
      more.addEventListener('click', openOwnedModal);
      targetEl.appendChild(more);
    }
  }

  function openOwnedModal() {
    state.ownedPage = 0;
    renderOwnedModal();
    $('owned-modal').classList.add('is-open');
  }

  function renderOwnedModal() {
    if (!state.run) return;
    const partRows = Object.entries(state.run.parts)
      .filter(([, lv]) => lv > 0)
      .map(([id, lv]) => ({ kind: 'part', id, lv }));
    const demeritRows = Object.entries(state.run.demerits || {})
      .filter(([, lv]) => lv > 0)
      .map(([id, lv]) => ({ kind: 'demerit', id, lv }));
    const entries = [...demeritRows, ...partRows];
    const pageSize = 5;
    const totalPages = Math.max(1, Math.ceil(entries.length / pageSize));
    state.ownedPage = Engine.clamp(state.ownedPage, 0, totalPages - 1);
    $('owned-page-info').textContent = `${state.ownedPage + 1}/${totalPages}`;
    $('btn-owned-prev').disabled = state.ownedPage <= 0;
    $('btn-owned-next').disabled = state.ownedPage >= totalPages - 1;

    const initIds = Array.isArray(state.run.initialPartIds) ? state.run.initialPartIds : [];
    const instantIds = Array.isArray(state.run.instantPartIds) ? state.run.instantPartIds : [];
    const slice = entries.slice(state.ownedPage * pageSize, (state.ownedPage + 1) * pageSize);
    const listEl = $('owned-modal-list');
    listEl.innerHTML = slice
      .map((entry) => {
        if (entry.kind === 'demerit') {
          const cu = Data.DEMERIT_MAP && Data.DEMERIT_MAP[entry.id];
          if (!cu) return '';
          return `<div class="rate-item" style="border-color:#f43f5e;background:#250712;">
            <div class="rate-item-row">
              <span style="display:inline-flex;align-items:center;justify-content:center;width:28px;flex-shrink:0;">${curseSpriteHtml(cu, 'px-icon-sm')}</span>
              <div class="rate-item-left">
                <strong style="color:#fecdd3;">${cu.name} <span style="color:#f43f5e;font-family:var(--mono);font-size:10px;">[デメリット]</span></strong>
                <span class="rate-item-sub" style="color:#fda4af;">${cu.desc(entry.lv)}</span>
              </div>
            </div>
            <span style="font-family:var(--mono);font-size:11px;color:#fb7185;white-space:nowrap;">Lv.${entry.lv}</span>
          </div>`;
        }
        const { id, lv } = entry;
        const p = Data.PART_MAP[id];
        if (!p) return '';
        const rar = Data.RARITY[p.rarity];
        const cost = Engine.getCardSlotCost(p);
        const isInit = initIds.includes(id);
        const isInst = instantIds.includes(id);
        const originCls = isInst ? ' is-instant' : isInit ? ' is-init' : '';
        const originTxt = isInst ? '射的' : isInit ? '初期' : '道中';
        const isGold = Engine.isGoldPart(state.run, id);
        const runSleeveKey = Engine.getRunCardSleeve(state.run, id);
        const runSleeveDef = runSleeveKey && Data.SLEEVE_TYPES ? Data.SLEEVE_TYPES[runSleeveKey] : null;
        const effPow = Engine.getPartEffectivePower(state.run, id) || lv;
        return `<div class="rate-item is-interactive" data-part-id="${id}" data-lv="${lv}">
          <div class="rate-item-row">
            <span class="slot-card-thumb${runSleeveKey ? ` is-sleeved-${runSleeveKey}` : ''}">${cardSpriteHtml(p, 'px-icon-sm')}</span>
            <div class="rate-item-left">
              <strong>${p.name} <span style="color:${rar.color};font-family:var(--mono);font-size:10px;">[${p.rarity}·${cost}枠]</span> <span class="swap-origin-tag${originCls}">${originTxt}</span> ${
                runSleeveDef ? `<span class="swap-origin-tag" style="color:#7dd3fc;">${runSleeveDef.icon}${runSleeveDef.shortName}</span>` : ''
              } ${
                isGold ? '<span class="gold-x5-tag">×2</span>' : ''
              }</strong>
              <span class="rate-item-sub" style="color:#ffffff;">${p.mainEffect(effPow)}</span>
              <span class="rate-item-sub" style="color:${p.hasConstraint ? '#fda4af' : '#a5f3fc'};">${p.subEffect(effPow)}</span>
            </div>
          </div>
          <span style="font-family:var(--mono);font-size:11px;color:var(--cyan);white-space:nowrap;">Lv.${lv} 🔍</span>
        </div>`;
      })
      .join('');

    listEl.querySelectorAll('[data-part-id]').forEach((row) => {
      row.addEventListener('click', () => {
        const pid = row.dataset.partId;
        const lv = Number(row.dataset.lv) || 1;
        const part = Data.PART_MAP[pid];
        if (!part || !state.run) return;
        const isGold = Engine.isGoldPart(state.run, pid);
        const effPow = Engine.getPartEffectivePower(state.run, pid);
        const runSleeveKey = Engine.getRunCardSleeve(state.run, pid);
        const runSleeveDef = runSleeveKey && Data.SLEEVE_TYPES ? Data.SLEEVE_TYPES[runSleeveKey] : null;
        openCardCloseup(part, { lv: effPow, displayLv: lv, isGold, sleeveDef: runSleeveDef });
      });
    });
  }

  // ==================== CLOSE-UP CARD & CHARM INSPECTOR MODAL ====================
  function closeCloseupModal() {
    if (state.closeupEnterTimer) {
      clearTimeout(state.closeupEnterTimer);
      state.closeupEnterTimer = null;
    }
    if (state.closeupFlipTimer) {
      clearTimeout(state.closeupFlipTimer);
      state.closeupFlipTimer = null;
    }
    if (state.activePickedSourceEl && state.activePickedSourceEl.classList) {
      state.activePickedSourceEl.classList.remove('is-card-picked-up');
    }
    state.activePickedSourceEl = null;
    state.closeupConfirmAction = null;
    $('closeup-modal').classList.remove('is-open');
  }

  function openCardCloseup(part, opts = {}) {
    if (!part) return;
    hideTooltip();

    if (state.closeupEnterTimer) {
      clearTimeout(state.closeupEnterTimer);
      state.closeupEnterTimer = null;
    }
    if (state.closeupFlipTimer) {
      clearTimeout(state.closeupFlipTimer);
      state.closeupFlipTimer = null;
    }
    if (state.activePickedSourceEl && state.activePickedSourceEl.classList) {
      state.activePickedSourceEl.classList.remove('is-card-picked-up');
    }
    state.activePickedSourceEl = null;

    const rawSrcEl = opts.sourceEl || state.lastTappedCardEl;
    const validSrcEl = rawSrcEl && rawSrcEl.isConnected && rawSrcEl.getBoundingClientRect ? rawSrcEl : null;
    const srcRect = validSrcEl ? validSrcEl.getBoundingClientRect() : state.lastTappedCardRect;
    state.lastTappedCardRect = null;
    state.lastTappedCardEl = null;

    if (validSrcEl && validSrcEl.classList) {
      validSrcEl.classList.add('is-card-picked-up');
      state.activePickedSourceEl = validSrcEl;
    }

    const vw = typeof window !== 'undefined' ? window.innerWidth || 390 : 390;
    const vh = typeof window !== 'undefined' ? window.innerHeight || 720 : 720;
    const targetW = Math.min(vw * 0.86, 300);
    let pickupX = 0;
    let pickupY = 72;
    let pickupScale = 0.56;
    let pickupTilt = '-9deg';
    if (srcRect && srcRect.width > 0 && srcRect.height > 0) {
      const dx = Math.round(srcRect.left + srcRect.width * 0.5 - vw * 0.5);
      const dy = Math.round(srcRect.top + srcRect.height * 0.5 - vh * 0.46);
      pickupX = Engine.clamp(dx, -220, 220);
      pickupY = Engine.clamp(dy, -260, 260);
      pickupScale = Engine.clamp(Math.round((srcRect.width / targetW) * 100) / 100, 0.28, 0.86);
      pickupTilt = dx < 0 ? '-10deg' : '10deg';
    }

    if (Audio.playCardDeal) Audio.playCardDeal(0);
    setTimeout(() => Audio.playCardFlip(part.rarity), 95);

    const meta = state.meta;
    const rar = Data.RARITY[part.rarity];
    const arch = Data.ARCHETYPES[part.archetype] || Data.ARCHETYPES.early;
    const effLv = opts.lv || 1;
    const dispLv = opts.displayLv || effLv;
    const locked = Boolean(opts.locked);
    const isGold = Boolean(opts.isGold);
    const stockCnt = Engine.getStockCount(meta, part.id);
    const origCnt = Engine.getOriginalStockCount(meta, part.id);
    const clonedCnt = Engine.getClonedStockCount(meta, part.id);
    const cost = Engine.getCardSlotCost(part);
    const cd = Engine.getCardCooldownRemaining(meta, part.id);
    const baseCd = Engine.getCardBaseCooldown(part);
    const runSleeveKey =
      !locked && !opts.onPick && state.run && state.screen === 'play'
        ? Engine.getRunCardSleeve(state.run, part.id)
        : null;
    const deckSleeveKey =
      !locked && !opts.onPick && state.screen !== 'play'
        ? getDeckCardSleeveKey(meta, part.id)
        : null;
    const resolvedSleeveKey = (opts.sleeveDef && opts.sleeveDef.id) || runSleeveKey || deckSleeveKey || null;
    const resolvedSleeveDef =
      opts.sleeveDef ||
      (resolvedSleeveKey && Data.SLEEVE_TYPES && Data.SLEEVE_TYPES[resolvedSleeveKey]) ||
      null;
    const isGuardProtected = Boolean(
      (state.screen === 'play' && state.run && Engine.isRunCardGuardProtected(state.run, part.id)) ||
      (resolvedSleeveDef && !resolvedSleeveDef.consumesStock)
    );
    const effCd = Engine.getEffectiveCardCooldown(meta, part, resolvedSleeveDef ? resolvedSleeveDef.id : null);
    const hasEmptyGG = Engine.hasEmptyGoldGuardSlot(meta);
    const equippedCnt = Engine.getEquippedCountInDeck(meta, part.id);
    const usedCost = Engine.getUsedStarterSlotCost(meta);
    const baseCap = Data.SHATEKI_CONFIG.baseStarterSlots || 3;
    const usingUrCharm = Engine.isStarterUsingUrCharmSlot(meta);
    const maxCharms = Data.SHATEKI_CONFIG.maxEquippedCharms || 2;
    const fitsStarter =
      part.rarity === 'UR'
        ? usedCost === 0 && (meta.equippedCharms || []).length < maxCharms
        : !usingUrCharm && usedCost + cost <= baseCap;

    let cornerBadge =
      cd > 0
        ? `⏳ あと${cd}戦休憩・×${stockCnt}`
        : clonedCnt > 0
        ? `原本×${origCnt} / 複製×${clonedCnt}・${cost}枠`
        : `在庫 ×${stockCnt}・${cost}枠`;
    if (locked) cornerBadge = `🔒 未解放・${cost}枠`;
    else if (resolvedSleeveDef) cornerBadge = `${resolvedSleeveDef.icon} ${resolvedSleeveDef.name}`;
    else if (resolvedSleeveKey === 'recycle') cornerBadge = '♻ リサイクルスリーブ中';
    else if (isGold) cornerBadge = '✨ ゴールド効果×2';
    else if (opts.onPick && opts.triggersResonance) cornerBadge = `✨ 共鳴発動!・${cost}枠`;
    else if (opts.onPick && !opts.isNew && opts.curLv) cornerBadge = `Lv.${opts.curLv}→${dispLv} (0枠)`;
    else if (opts.isNew) cornerBadge = `✨ NEW・${cost}枠`;
    else if (opts.onPick || state.screen === 'play') cornerBadge = `Lv.${dispLv} / MAX ${part.maxLv}・${cost}枠`;

    const guardDiscardNote = isGuardProtected
      ? '<div class="closeup-desc-note" style="color:#fda4af;">⚠️ 道中の入替で外すと1枚消滅</div>'
      : '';

    const cdDescLine =
      cd > 0
        ? `<div class="closeup-desc-note" style="color:#93c5fd;">⏳ あと ${cd}戦 休憩</div>`
        : '';

    const isEquippedInContext =
      !locked &&
      (opts.onPick || state.screen === 'play'
        ? Boolean(state.run && (state.run.parts[part.id] || 0) > 0)
        : equippedCnt > 0);
    const peelDir = pickupX < -12 ? -1 : 1;
    const host = $('closeup-card-host');
    host.innerHTML = `
      <div class="card-3d closeup-card-3d is-closeup-entering mtg-card--${arch.colorKey} mtg-rar--${part.rarity}" id="closeup-card-3d" style="--pickup-x:${pickupX}px;--pickup-y:${pickupY}px;--pickup-scale:${pickupScale};--pickup-tilt:${pickupTilt};--peel-dir:${peelDir};">
        <div class="card-3d-inner">
          <div class="card-face card-face--front mtg-card closeup-card closeup-card-front mtg-card--${arch.colorKey} mtg-rar--${part.rarity}${part.isForged ? ' is-forged-card' : ''}">
            <div class="mtg-head">
              <span class="mtg-name">${
                isEquippedInContext ? '<span class="equip-e-inline" title="装備中">E</span>' : ''
              }${locked ? `🔒 ${part.name}` : part.name}</span>
              <span class="mtg-mana">${arch.mana}<span style="color:${rar.color};">${rar.label}</span><span class="slot-cost-pip">${cost}枠</span></span>
            </div>
            <div class="closeup-art${locked ? ' is-locked-art' : ''}">
              <span class="closeup-corner-badge">${cornerBadge}</span>
              ${cardSpriteHtml(part, 'px-icon-lg')}
              <span class="closeup-flip-hint">🔄 タップで裏面</span>
            </div>
            <div class="mtg-type-line">
              <span>${part.typeLine}</span>
              <span style="color:var(--amber);font-family:var(--mono);">${part.cardNo}</span>
            </div>
            <div class="closeup-rules-wrap">
              <div class="closeup-rules">
                ${
                  locked
                    ? `<div class="closeup-main-fx" style="color:#fde68a;">解放：${Engine.getUnlockConditionForPart(part.id)}</div>`
                    : `<div class="closeup-main-fx">${part.mainEffect(effLv)}</div>
                       <div class="closeup-sub-fx${part.hasConstraint ? ' is-warn' : ''}">${part.subEffect(effLv)}</div>
                       <div class="closeup-desc-note">${part.desc(effLv)}</div>
                       ${guardDiscardNote}
                       ${cdDescLine}
                       <div class="closeup-desc-note" style="color:${arch.accent};">${arch.mana} 共鳴(${arch.resonanceThreshold}枚〜)：${arch.resonanceDesc}</div>
                       ${part.flavor ? `<div class="closeup-flavor">${part.flavor}</div>` : ''}`
                }
              </div>
              <span class="mtg-scroll-hint" aria-hidden="true">↕ スライド</span>
            </div>
            <div class="mtg-footer">
              <span class="mtg-no">MAX Lv.${part.maxLv}</span>
              <span class="mtg-pt-box">${part.statBadge(effLv)}</span>
            </div>
            <span class="card-paper-bend" aria-hidden="true"></span>
          </div>
          ${sleeveOverlayHtml(resolvedSleeveKey)}
          <div class="card-face card-face--back">
            <img src="assets/pixel/cards/card_back.png" alt="CHRONO STREAK カード裏面" class="card-back-art px-sprite" draggable="false" />
            <span class="closeup-back-tap-badge">🔄 タップして表面へ</span>
            <span class="card-paper-bend" aria-hidden="true"></span>
          </div>
        </div>
      </div>
    `;

    const closeup3d = host.querySelector('.closeup-card-3d');
    const closeupInner = closeup3d ? closeup3d.querySelector('.card-3d-inner') : null;
    if (closeup3d) {
      const finishCloseupEnter = () => {
        if (state.closeupEnterTimer) {
          clearTimeout(state.closeupEnterTimer);
          state.closeupEnterTimer = null;
        }
        if (!closeup3d.isConnected) return;
        closeup3d.classList.remove('is-closeup-entering');
        if (
          !closeup3d.classList.contains('is-closeup-flipped') &&
          !closeup3d.classList.contains('is-peeling-to-back')
        ) {
          closeup3d.classList.add('is-closeup-settled');
        }
        initScrollableRulesBoxes(host);
      };
      if (closeupInner) {
        const onEnterEnd = (e) => {
          if (e.target !== closeupInner) return;
          closeupInner.removeEventListener('animationend', onEnterEnd);
          finishCloseupEnter();
        };
        closeupInner.addEventListener('animationend', onEnterEnd);
      }
      state.closeupEnterTimer = setTimeout(finishCloseupEnter, 600);

      const toggleCloseupFlip = () => {
        if (state.closeupEnterTimer) {
          clearTimeout(state.closeupEnterTimer);
          state.closeupEnterTimer = null;
        }
        if (state.closeupFlipTimer) {
          clearTimeout(state.closeupFlipTimer);
          state.closeupFlipTimer = null;
        }
        closeup3d.classList.remove('is-closeup-entering');
        const willFlip = !closeup3d.classList.contains('is-closeup-flipped');
        if (willFlip) {
          closeup3d.classList.remove('is-closeup-settled', 'is-peeling-to-front');
          void closeup3d.offsetWidth;
          closeup3d.classList.add('is-closeup-flipped', 'is-peeling-to-back');
          const doneBack = () => {
            if (state.closeupFlipTimer) {
              clearTimeout(state.closeupFlipTimer);
              state.closeupFlipTimer = null;
            }
            if (closeup3d.isConnected) {
              closeup3d.classList.remove('is-peeling-to-back');
            }
          };
          if (closeupInner) {
            const onBackEnd = (e) => {
              if (e.target !== closeupInner) return;
              closeupInner.removeEventListener('animationend', onBackEnd);
              doneBack();
            };
            closeupInner.addEventListener('animationend', onBackEnd);
          }
          state.closeupFlipTimer = setTimeout(doneBack, 520);
        } else {
          closeup3d.classList.remove('is-closeup-flipped', 'is-peeling-to-back');
          void closeup3d.offsetWidth;
          closeup3d.classList.add('is-peeling-to-front');
          const doneFront = () => {
            if (state.closeupFlipTimer) {
              clearTimeout(state.closeupFlipTimer);
              state.closeupFlipTimer = null;
            }
            if (!closeup3d.isConnected) return;
            closeup3d.classList.remove('is-peeling-to-front');
            if (!closeup3d.classList.contains('is-closeup-flipped')) {
              closeup3d.classList.add('is-closeup-settled');
              initScrollableRulesBoxes(host);
            }
          };
          if (closeupInner) {
            const onFrontEnd = (e) => {
              if (e.target !== closeupInner) return;
              closeupInner.removeEventListener('animationend', onFrontEnd);
              doneFront();
            };
            closeupInner.addEventListener('animationend', onFrontEnd);
          }
          state.closeupFlipTimer = setTimeout(doneFront, 520);
        }
        Audio.playCardFlip(part.rarity);
      };
      const artBox = closeup3d.querySelector('.closeup-art');
      const backFace = closeup3d.querySelector('.card-face--back');
      if (artBox) artBox.addEventListener('click', toggleCloseupFlip);
      if (backFace) backFace.addEventListener('click', toggleCloseupFlip);
      const rulesBox = closeup3d.querySelector('.closeup-rules');
      if (rulesBox) {
        const settleNow = () => {
          closeup3d.classList.remove('is-closeup-entering');
          if (!closeup3d.classList.contains('is-closeup-flipped')) {
            closeup3d.classList.add('is-closeup-settled');
          }
        };
        rulesBox.addEventListener('click', (e) => e.stopPropagation());
        rulesBox.addEventListener('pointerdown', (e) => {
          settleNow();
          e.stopPropagation();
        });
        rulesBox.addEventListener(
          'touchstart',
          (e) => {
            settleNow();
            e.stopPropagation();
          },
          { passive: true }
        );
        rulesBox.addEventListener('touchmove', (e) => e.stopPropagation(), { passive: true });
      }
    }

    const actions = $('closeup-actions');
    actions.innerHTML = '';

    state.closeupConfirmAction = null;
    if (opts.onPick) {
      const pickBtn = document.createElement('button');
      pickBtn.type = 'button';
      pickBtn.dataset.cardSfx = '1';
      pickBtn.className = 'primary-cta';
      const needsSwap = state.run && !Engine.canFitCardInRun(state.run, part.id);
      pickBtn.textContent = needsSwap
        ? `🔄 スロット入替で獲得 (${cost}枠)`
        : !opts.isNew && opts.curLv
        ? `⚡ Lv.${dispLv} に強化する`
        : '⚡ このカードを選ぶ';
      const confirmPick = () => {
        closeCloseupModal();
        opts.onPick();
      };
      state.closeupConfirmAction = confirmPick;
      pickBtn.addEventListener('click', confirmPick);
      actions.appendChild(pickBtn);
    } else if (opts.showDeckAction && !locked) {
      const blockedByCd = cd > 0 && !hasEmptyGG;
      const canEquip = !blockedByCd && stockCnt > equippedCnt && equippedCnt < part.maxLv && fitsStarter;
      const eqBtn = document.createElement('button');
      eqBtn.type = 'button';
      eqBtn.dataset.cardSfx = '1';
      eqBtn.className = canEquip ? 'primary-cta' : 'secondary-btn';
      eqBtn.disabled = stockCnt === 0 || blockedByCd || (stockCnt <= equippedCnt && equippedCnt > 0) || equippedCnt >= part.maxLv;
      eqBtn.textContent =
        stockCnt === 0
          ? '射的場で入手'
          : equippedCnt > 0 && stockCnt <= equippedCnt
          ? `✓ セット済(${equippedCnt})`
          : blockedByCd
          ? `⏳ クールタイム中 (あと${cd}戦)`
          : canEquip
          ? cd > 0
            ? '👑 金ガード枠にセット (CT無視)'
            : `🎒 初期枠にセット (${cost}枠)`
          : part.rarity === 'UR' && (meta.equippedCharms || []).length >= maxCharms
          ? '👑 キャップ1枠空けてセット'
          : `枠不足 (${cost}枠必要)`;
      eqBtn.addEventListener('click', () => {
        const res = Engine.equipStockCardToDeck(meta, part.id);
        if (!res.ok) {
          Audio.playUiClick();
          showToast(res.message || 'セットできません');
          return;
        }
        Audio.playCardPlace();
        state.justPlacedSlotIdx = typeof res.slotIndex === 'number' ? res.slotIndex : 0;
        saveMeta();
        renderBoxScreen();
        closeCloseupModal();
        showToast(
          res.bypassedCooldownWithGoldGuard
            ? `👑 ${part.name} を金ガード枠にセット！（クールタイム無視）`
            : res.usedUrCharmSlot
            ? `🎒 ${part.name} をセット！（👑キャップ1枠使用）`
            : `🎒 ${part.name} をセット！`
        );
      });
      actions.appendChild(eqBtn);

      if (Engine.isCardCloneUnlocked(meta) && Engine.isRecyclerUnlocked(meta)) {
        const recEntry = Engine.getRecycleSleeveEntry(meta, part.id);
        const inRecSleeve = Boolean(recEntry);
        const curSleeves = (meta.cloneCompany && Array.isArray(meta.cloneCompany.recycleSleeves) ? meta.cloneCompany.recycleSleeves.length : 0);
        const maxSleeves = Engine.getMaxRecycleSleeves(meta);
        const isFull = !inRecSleeve && curSleeves >= maxSleeves;
        const recSleeveBtn = document.createElement('button');
        recSleeveBtn.type = 'button';
        recSleeveBtn.className = `secondary-btn closeup-recycle-sleeve-btn${inRecSleeve ? ' is-on' : ''}`;
        recSleeveBtn.disabled = isFull;
        recSleeveBtn.innerHTML = `${uiIconHtml('ui_recycle_sleeve', 'px-ui-icon px-ui-icon--xs')}${
          inRecSleeve
            ? `✓ リサイクルスリーブ中（割合${recEntry.percent || 100}%・解除）`
            : maxSleeves === 0
            ? '🔒 リサイクルスリーブ（スロット研究Lv1）'
            : isFull
            ? `リサイクルスリーブ満枠 (${curSleeves}/${maxSleeves})`
            : `リサイクルスリーブに入れる (${curSleeves}/${maxSleeves})`
        }`;
        recSleeveBtn.addEventListener('click', () => {
          Audio.playUiClick();
          const res = Engine.setCardRecycleSleeve(meta, part.id, !inRecSleeve, { mode: 'all', percent: 100, autoPlace: true, nowMs: Date.now() });
          if (!res.ok) {
            showToast(res.message || 'リサイクルスリーブに登録できません');
            return;
          }
          const notified = announceCloneCompanyEvents(res.tickRes);
          saveMeta();
          renderBoxScreen();
          if (!notified) {
            showToast(
              !inRecSleeve
                ? `♻ ${part.name} をリサイクルスリーブに登録！（割合は複製会社画面で10〜100%変更可）`
                : `♻ ${part.name} のリサイクルスリーブを解除しました`
            );
          }
          openCardCloseup(part, { lv: 1, displayLv: 1, showDeckAction: true });
        });
        actions.appendChild(recSleeveBtn);
      }

      if (Engine.isCardCloneUnlocked(meta) && (origCnt >= 1 || clonedCnt >= 1)) {
        const cloneBtn = document.createElement('button');
        cloneBtn.type = 'button';
        cloneBtn.className = 'secondary-btn closeup-clone-btn';
        if (part.isForged) {
          cloneBtn.innerHTML = `${uiIconHtml('ui_forger', 'px-ui-icon px-ui-icon--xs')}複製会社で再ミキサー / リサイクル`;
          cloneBtn.addEventListener('click', () => {
            closeCloseupModal();
            openCloneCompanyScreen({
              tab: Engine.isForgerUnlocked(meta) ? 'forger' : 'factory',
              returnScreen: 'deck',
            });
          });
        } else {
          cloneBtn.innerHTML = `${uiIconHtml('ui_clone_co', 'px-ui-icon px-ui-icon--xs')}${
            origCnt >= 1 ? '複製会社で原版セット / リサイクル' : '複製会社でリサイクル（複製は原版不可）'
          }`;
          cloneBtn.addEventListener('click', () => {
            closeCloseupModal();
            jumpToCloneCompanyWithCard(origCnt >= 1 ? part.id : null);
          });
        }
        actions.appendChild(cloneBtn);
      }

      if (stockCnt > equippedCnt) {
        const disPt = Engine.CARD_DISMANTLE_PT[part.rarity] || 15;
        const disBtn = document.createElement('button');
        disBtn.type = 'button';
        disBtn.className = 'secondary-btn';
        disBtn.style.borderColor = '#fb7185';
        disBtn.style.color = '#fda4af';
        disBtn.innerHTML = `${ptIconHtml()}1枚分解 (+${disPt}PT)`;
        disBtn.addEventListener('click', () => {
          const res = Engine.dismantleStockCard(meta, part.id);
          if (res.ok) {
            Audio.playCoin();
            saveMeta();
            renderBoxScreen();
            closeCloseupModal();
            showToast(`♻ ${part.name} 分解 +${res.ptGained}PT`);
          }
        });
        actions.appendChild(disBtn);
      }
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'secondary-btn';
    closeBtn.textContent = opts.onPick ? '← 選び直す' : '閉じる';
    closeBtn.addEventListener('click', closeCloseupModal);
    actions.appendChild(closeBtn);

    $('closeup-modal').classList.add('is-open');
    requestAnimationFrame(() => initScrollableRulesBoxes(host));
  }

  function openCharmCloseup(charm, opts = {}) {
    if (!charm) return;
    hideTooltip();
    Audio.playUiClick();

    const meta = state.meta;
    const rar = Data.RARITY[charm.rarity];
    const tpl = Data.CHARM_TEMPLATE_MAP[charm.templateId];
    const eqIdx = meta.equippedCharms.findIndex((e) => e.uid === charm.uid);
    const isEquipped = eqIdx !== -1;
    const isInstant = Boolean(charm.isInstant);
    const sideName = eqIdx === 0 ? '左リューズ' : '右リューズ';
    const angleText = isInstant
      ? '⚡ この挑戦限定で即装着中（終了時リセット）'
      : isEquipped
      ? `${sideName}に装着中`
      : '未装着（保管庫）';
    const disPt = Data.CHARM_DISMANTLE_PT[charm.rarity] || 10;

    const host = $('closeup-card-host');
    host.innerHTML = `
      <div class="collect-card collect-card--${charm.rarity} closeup-card" style="--mtg-pinline:${rar.color};">
        <div class="mtg-head">
          <span class="mtg-name">${isInstant ? '⚡👑' : '👑'} ${charm.name}</span>
          <span class="mtg-mana" style="color:${rar.color};">${rar.label} ${rar.stars}</span>
        </div>
        <div class="closeup-art" style="border-color:${rar.color};">
          <span class="closeup-corner-badge" style="border-color:${rar.color};color:${rar.color};">${
            isInstant ? '⚡ このラン限定・即装着' : isEquipped ? `👑 ${sideName}装着中` : '📦 所持品'
          }</span>
          ${charmSpriteHtml(charm, 'px-icon-lg')}
        </div>
        <div class="mtg-type-line">
          <span>懐中時計リューズキャップ</span>
          <span style="color:#a5f3fc;">${angleText}</span>
        </div>
        <div class="closeup-rules-wrap">
          <div class="closeup-rules">
            <div class="closeup-charm-stats">
              ${charm.stats
                .map((st) => {
                  const rare = st.type === 'startLife' || st.type === 'startRewind';
                  return `<div class="closeup-charm-stat${rare ? ' closeup-charm-stat--rare' : ''}">✦ ${Engine.formatCharmStat(st)}</div>`;
                })
                .join('')}
            </div>
            ${tpl && tpl.flavor ? `<div class="closeup-flavor">「${tpl.flavor}」</div>` : ''}
          </div>
          <span class="mtg-scroll-hint" aria-hidden="true">↕ スライド</span>
        </div>
      </div>
    `;

    const actions = $('closeup-actions');
    actions.innerHTML = '';

    if (opts.showBoxActions) {
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = isEquipped ? 'secondary-btn' : 'primary-cta';
      toggleBtn.textContent = isEquipped ? '✕ リューズから外す' : '👑 リューズに装着';
      toggleBtn.addEventListener('click', () => {
        if (isEquipped) {
          Audio.playUiClick();
          Engine.unequipCharm(meta, charm.uid);
          saveMeta();
          renderBoxScreen();
          closeCloseupModal();
        } else {
          const res = Engine.equipCharm(meta, charm.uid);
          if (!res.ok) {
            showToast(res.message || '装着できません');
            return;
          }
          Audio.playCoin();
          state.selectedCharmSlot = meta.equippedCharms.length - 1;
          saveMeta();
          renderBoxScreen();
          closeCloseupModal();
          showToast(`👑 ${charm.name} を装着！`);
        }
      });
      actions.appendChild(toggleBtn);

      if (!isEquipped) {
        const disBtn = document.createElement('button');
        disBtn.type = 'button';
        disBtn.className = 'secondary-btn';
        disBtn.style.borderColor = '#fb7185';
        disBtn.style.color = '#fda4af';
        disBtn.innerHTML = `${ptIconHtml()}分解 (+${disPt}PT)`;
        disBtn.addEventListener('click', () => {
          const res = Engine.dismantleCharm(meta, charm.uid);
          if (res.ok) {
            Audio.playCoin();
            saveMeta();
            renderBoxScreen();
            closeCloseupModal();
            showToast(`♻ +${res.ptGained}PT`);
          }
        });
        actions.appendChild(disBtn);
      }
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'secondary-btn';
    closeBtn.textContent = opts.onPick ? '← 選び直す' : '閉じる';
    closeBtn.addEventListener('click', closeCloseupModal);
    actions.appendChild(closeBtn);

    $('closeup-modal').classList.add('is-open');
    requestAnimationFrame(() => initScrollableRulesBoxes(host));
  }

  // ==================== SLIDABLE CARD EFFECT BOXES (TOUCH + MOUSE DRAG + SCROLL GUARD) ====================
  function updateRulesBoxScrollState(wrap, box) {
    const canScroll = box.scrollHeight > box.clientHeight + 2;
    wrap.classList.toggle('is-scrollable', canScroll);
    const atEnd = !canScroll || box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
    wrap.classList.toggle('is-scrolled-end', atEnd);
  }

  function initScrollableRulesBoxes(container) {
    if (!container) return;
    const wraps = container.querySelectorAll('.mtg-rules-wrap, .closeup-rules-wrap');
    wraps.forEach((wrap) => {
      const box = wrap.querySelector('.mtg-rules-box, .closeup-rules');
      if (!box) return;
      if (box.dataset.scrollBound === '1') {
        updateRulesBoxScrollState(wrap, box);
        return;
      }
      box.dataset.scrollBound = '1';
      const card = wrap.closest('.card-3d, .vs-mtg-btn, .deck-card, .mtg-card');

      const markDrag = () => {
        if (!card) return;
        card.dataset.wasDragging = '1';
        clearTimeout(card._dragResetTimer);
        card._dragResetTimer = setTimeout(() => {
          card.dataset.wasDragging = '';
        }, 260);
      };

      box.addEventListener(
        'scroll',
        () => {
          updateRulesBoxScrollState(wrap, box);
          markDrag();
        },
        { passive: true }
      );

      // Mobile touch slide detection so sliding effect text NEVER accidentally picks the card!
      let touchStartY = 0;
      box.addEventListener(
        'touchstart',
        (e) => {
          if (e.touches && e.touches.length > 0) touchStartY = e.touches[0].clientY;
        },
        { passive: true }
      );
      box.addEventListener(
        'touchmove',
        (e) => {
          if (e.touches && e.touches.length > 0 && Math.abs(e.touches[0].clientY - touchStartY) > 6) {
            markDrag();
          }
        },
        { passive: true }
      );

      // Desktop mouse drag-to-slide inside clipped rules box (in addition to mouse wheel!)
      box.addEventListener('mousedown', (e) => {
        if (!wrap.classList.contains('is-scrollable') || e.button !== 0) return;
        const startY = e.clientY;
        const startScrollTop = box.scrollTop;
        let moved = false;

        const onMove = (me) => {
          const dy = me.clientY - startY;
          if (Math.abs(dy) > 5) moved = true;
          if (moved) {
            box.scrollTop = startScrollTop - dy;
            updateRulesBoxScrollState(wrap, box);
            markDrag();
          }
        };
        const onUp = () => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          if (moved) markDrag();
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    });

    requestAnimationFrame(() => {
      container.querySelectorAll('.mtg-rules-wrap, .closeup-rules-wrap').forEach((wrap) => {
        const box = wrap.querySelector('.mtg-rules-box, .closeup-rules');
        if (box) updateRulesBoxScrollState(wrap, box);
      });
    });
  }

  // ==================== VAMPIRE SURVIVORS 4-CHOICE & SLOT SWAP MODAL ====================
  function renderStageChoiceRerollButton() {
    const btn = $('btn-vs-reroll');
    const costEl = $('vs-reroll-cost');
    if (!btn || !costEl) return;
    const info = Engine.getStageChoiceRerollInfo(state.run);
    const hasChoices = Array.isArray(state.stageChoices) && state.stageChoices.length > 0;
    btn.disabled = !info.canAfford || !hasChoices;
    costEl.textContent = `-${info.cost}点（残${info.stageScore}点）`;
    btn.title = info.canAfford
      ? `余りスコアを ${info.cost}点 消費して4択カードを引き直す（残スコア ${info.stageScore}点）`
      : `余りスコアが足りません（必要 ${info.cost}点 ／ 残 ${info.stageScore}点）`;
  }

  function openStageChoicePreview(choice) {
    if (!choice || !choice.part || state.phase !== 'choosing') return;
    const p = choice.part;
    const curLv = (state.run && state.run.parts && state.run.parts[p.id]) || 0;
    const archInfo = Engine.getActiveArchetypes(state.run);
    const arch = Data.ARCHETYPES[p.archetype] || Data.ARCHETYPES.early;
    const curArchCnt = archInfo.counts[p.archetype] || 0;
    const triggersResonance = Boolean(choice.isNew && curArchCnt === arch.resonanceThreshold - 1);
    openCardCloseup(p, {
      lv: choice.nextLv,
      displayLv: choice.nextLv,
      curLv,
      isNew: choice.isNew,
      triggersResonance,
      sourceEl: state.lastTappedCardEl,
      onPick: () => pickStageChoice(p.id),
    });
  }

  function renderStageChoiceCards(choices, { animateDeal = true, animateReroll = false } = {}) {
    clearStageChoiceAnimTimers();
    const archInfo = Engine.getActiveArchetypes(state.run);
    const grid = $('vs-choice-grid');
    grid.innerHTML = '';

    const dealVectors = [
      { x: '95px', y: '-135px', rot: '-11deg' },
      { x: '-95px', y: '-135px', rot: '11deg' },
      { x: '95px', y: '-190px', rot: '-7deg' },
      { x: '-95px', y: '-190px', rot: '7deg' },
    ];

    choices.forEach((c, idx) => {
      const p = c.part;
      const rar = Data.RARITY[p.rarity];
      const arch = Data.ARCHETYPES[p.archetype] || Data.ARCHETYPES.early;
      const isEquipped = !c.isNew;
      const curLv = (state.run && state.run.parts && state.run.parts[p.id]) || 0;
      const cost = Engine.getCardSlotCost(p);
      const needsSwap = !Engine.canFitCardInRun(state.run, p.id);
      const lvLabel = c.isNew ? 'NEW' : `Lv.${curLv}→${c.nextLv}`;
      const curArchCnt = archInfo.counts[p.archetype] || 0;
      const triggersResonance = c.isNew && curArchCnt === arch.resonanceThreshold - 1;
      const vec = dealVectors[idx % dealVectors.length];

      const card = document.createElement('div');
      card.setAttribute('role', 'button');
      card.tabIndex = 0;
      card.className = `vs-mtg-btn card-3d mtg-card--${arch.colorKey} mtg-rar--${p.rarity}${
        isEquipped ? ' is-equipped-choice' : ''
      }${animateReroll ? ' is-rerolled' : ''}${animateDeal ? ' is-facedown is-dealing' : ''}`;
      if (animateDeal) {
        card.style.setProperty('--deal-x', vec.x);
        card.style.setProperty('--deal-y', vec.y);
        card.style.setProperty('--deal-rot', vec.rot);
        card.style.setProperty('--deal-delay', `${idx * 85}ms`);
      }
      card.innerHTML = `
        <div class="card-3d-inner">
          <div class="card-face card-face--front mtg-card mtg-card--${arch.colorKey} mtg-rar--${p.rarity}${p.isForged ? ' is-forged-card' : ''}">
            <div class="mtg-head">
              <span class="mtg-name">${isEquipped ? '<span class="equip-e-inline" title="装備中">E</span>' : ''}${p.name}</span>
              <span class="mtg-mana">${arch.mana}<span style="color:${rar.color};">${rar.label}</span><span class="slot-cost-pip">${c.isNew ? cost : 0}枠</span></span>
            </div>
            <div class="mtg-art mtg-art--lg">
              ${
                isEquipped
                  ? `<span class="equip-e-ribbon" title="現在装備中">E 装備中</span>`
                  : triggersResonance
                  ? '<span class="mtg-syn-ribbon">✨共鳴発動!</span>'
                  : needsSwap
                  ? '<span class="mtg-syn-ribbon" style="background:rgba(251,113,133,0.92);color:#fff;">🔄入替必要</span>'
                  : ''
              }
              ${cardSpriteHtml(p, 'px-icon-lg')}
            </div>
            <div class="mtg-type-line">
              <span>${p.typeLine.replace('ビルド', '')}</span>
              <span style="color:var(--amber);font-family:var(--mono);">${lvLabel}</span>
            </div>
            <div class="mtg-rules-wrap">
              <div class="mtg-rules-box">
                <div class="mtg-main-fx">${p.mainEffect(c.nextLv)}</div>
                <div class="mtg-sub-fx${p.hasConstraint ? ' is-warn' : ''}">${p.subEffect(c.nextLv)}</div>
                <div class="mtg-flavor">${p.flavor}</div>
              </div>
              <span class="mtg-scroll-hint" aria-hidden="true">↕ スライド</span>
            </div>
            <div class="mtg-footer">
              <span class="mtg-no">${needsSwap ? '🔄 枠入替' : p.cardNo}</span>
              <span class="mtg-pt-box">${p.statBadge(c.nextLv)}</span>
            </div>
            <span class="card-paper-bend" aria-hidden="true"></span>
          </div>
          <div class="card-face card-face--back">
            <img src="assets/pixel/cards/card_back.png" alt="CHRONO STREAK カード裏面" class="card-back-art px-sprite" draggable="false" />
            <span class="card-paper-bend" aria-hidden="true"></span>
          </div>
        </div>
      `;

      const openPreview = () => {
        if (card.classList.contains('is-facedown')) {
          card.classList.remove('is-facedown', 'is-dealing');
        }
        openStageChoicePreview(c);
      };
      card.addEventListener('click', () => {
        if (card.dataset.wasDragging === '1') {
          card.dataset.wasDragging = '';
          return;
        }
        openPreview();
      });
      card.addEventListener('keydown', (e) => {
        if (e.code === 'Enter' || e.code === 'Space') {
          e.preventDefault();
          openPreview();
        }
      });
      grid.appendChild(card);

      if (animateDeal) {
        const dealSfxDelay = idx * 85 + 22;
        const flipDelay = idx * 85 + 255;
        state.stageChoiceAnimTimers.push(
          setTimeout(() => {
            if (state.phase === 'choosing') Audio.playCardDeal(idx);
          }, dealSfxDelay)
        );
        state.stageChoiceAnimTimers.push(
          setTimeout(() => {
            if (!card.isConnected) return;
            card.classList.remove('is-facedown');
            card.classList.add('is-just-flipped');
            if (state.phase === 'choosing') Audio.playCardFlip(p.rarity);
            const cleanupTid = setTimeout(() => {
              card.classList.remove('is-dealing', 'is-just-flipped');
            }, 470);
            state.stageChoiceAnimTimers.push(cleanupTid);
          }, flipDelay)
        );
      }
    });

    initScrollableRulesBoxes(grid);
  }

  function rerollStageChoiceModal() {
    if (state.phase !== 'choosing' || !state.run) return;
    const cfg = Data.SHATEKI_CONFIG;
    const prevIds = (state.stageChoices || []).map((c) => c.part.id);
    const res = Engine.rerollStageChoices(state.run, state.meta, {
      excludePartIds: prevIds,
      count: cfg.stageChoiceCount,
    });
    if (!res.ok) {
      Audio.playUiClick();
      if (res.reason === 'insufficient_score') {
        showToast(`余りスコア不足（必要 ${res.cost}点 ／ 残 ${res.stageScore}点）`);
      }
      renderStageChoiceRerollButton();
      return;
    }

    clearStageChoiceAnimTimers();
    state.stageChoices = res.choices;
    closeCloseupModal();
    Audio.playCardShuffle(6);
    renderStageChoiceRerollButton();

    const grid = $('vs-choice-grid');
    const oldCards = grid ? Array.from(grid.querySelectorAll('.vs-mtg-btn')) : [];
    if (oldCards.length > 0) {
      oldCards.forEach((el, i) => {
        el.style.setProperty('--discard-delay', `${i * 22}ms`);
        el.classList.add('is-discarding');
      });
      state.stageChoiceAnimTimers.push(
        setTimeout(() => {
          if (state.phase === 'choosing') {
            renderStageChoiceCards(res.choices, { animateDeal: true, animateReroll: true });
          }
        }, 190)
      );
    } else {
      renderStageChoiceCards(res.choices, { animateDeal: true, animateReroll: true });
    }

    const btn = $('btn-vs-reroll');
    if (btn) {
      const rect = btn.getBoundingClientRect();
      FX.burst(rect.left + rect.width * 0.5, rect.top + rect.height * 0.5, '#38bdf8', 14, 150);
    }
    showToast(`🎲 カードをリロール！（-${res.costPaid}点 → 残${res.stageScore}点）`);
  }

  function openStageChoiceModal(lastResult, gainedLife = false) {
    clearPendingPhaseTimer();
    clearPlayReadoutUi();
    if (needsCardIntro()) {
      // The first cards ever: say what they are before asking to pick one.
      state.phase = 'choosing';
      state.stageChoices = [];
      playNormalStageScene(state.run.round, () =>
        playShatekiUnlockScene(() => openStageChoiceModal(lastResult, gainedLife))
      );
      return;
    }
    const cfg = Data.SHATEKI_CONFIG;
    const choices = Engine.rollStageChoices(state.run, state.meta, cfg.stageChoiceCount);
    if (choices.length === 0) {
      grantPermanentPt(cfg.stageSkipPt);
      saveMeta();
      showToast(`全最大Lv！+${cfg.stageSkipPt}PT`);
      transitionToNextStageWithStory();
      return;
    }

    state.phase = 'choosing';
    state.stageChoices = choices;
    $('vs-clear-badge').innerHTML = gainedLife
      ? `STAGE ${state.run.round} CLEAR · ♥1UP`
      : `STAGE ${state.run.round} CLEAR`;
    $('btn-vs-skip').textContent = 'スキップ';

    const usedSlots = Engine.getRunUsedSlots(state.run);
    const capSlots = Engine.getRunSlotCapacity(state.run);
    $('vs-slot-pill').textContent = `枠 ${usedSlots}/${capSlots}`;

    // Live 5-color build progress strip so player knows which color completes Resonance!
    const archInfo = Engine.getActiveArchetypes(state.run);
    $('vs-build-progress').innerHTML = Data.ARCHETYPE_LIST.map((a) => {
      const cnt = archInfo.counts[a.id] || 0;
      const on = cnt >= a.resonanceThreshold;
      return `<span class="vbp-pill${on ? ' is-active' : ''}" style="--vbp-color:${a.accent};">${a.mana}${a.shortName}${
        on ? `${cnt}★` : `${cnt}/${a.resonanceThreshold}`
      }</span>`;
    }).join('');

    renderStageChoiceCards(choices, { animateDeal: true });
    renderStageChoiceRerollButton();

    $('stage-choice-modal').classList.add('is-open');
  }

  function pickStageChoice(partId) {
    if (state.phase !== 'choosing') return;
    if (!Engine.canFitCardInRun(state.run, partId)) {
      openSwapModal(partId);
      return;
    }
    const applied = Engine.applyStageChoice(state.run, partId);
    if (!applied || !applied.ok) {
      openSwapModal(partId);
      return;
    }
    clearStageChoiceAnimTimers();
    $('stage-choice-modal').classList.remove('is-open');
    Audio.playCardPlace();
    const rar = Data.RARITY[applied.part.rarity];
    FX.burst(window.innerWidth / 2, window.innerHeight / 2, rar.color, 26, 260);
    transitionToNextStageWithStory();
  }

  function openSwapModal(partId, context = 'stage_choice') {
    const part = Data.PART_MAP[partId];
    if (!part || !state.run) return;
    // Never require a slot swap when the incoming card already fits into remaining slots (or is a 0-slot level-up)!
    if (Engine.canFitCardInRun(state.run, partId)) {
      if (context === 'run_shateki') {
        claimRunShatekiPendingCard(partId);
      } else {
        pickStageChoice(partId);
      }
      return;
    }
    state.swapContext = context;
    state.pendingSwapPartId = partId;
    state.pendingSwapDiscards = new Set();
    Audio.playUiClick();
    renderSwapModal();
    $('swap-modal').classList.add('is-open');
  }

  function closeGuardDiscardModal() {
    $('guard-discard-modal').classList.remove('is-open');
  }

  function openGuardDiscardWarningModal(guardPartIds) {
    const run = state.run;
    if (!run || !Array.isArray(guardPartIds) || guardPartIds.length === 0) return;
    const bodyEl = $('guard-discard-body');
    const rowsHtml = guardPartIds
      .map((pid) => {
        const part = Data.PART_MAP[pid];
        if (!part) return '';
        const sleeveKey = Engine.getRunCardSleeve(run, pid) || 'guard';
        const sleeveDef = (Data.SLEEVE_TYPES && Data.SLEEVE_TYPES[sleeveKey]) || Data.SLEEVE_TYPES.guard;
        const curStock = Engine.getStockCount(state.meta, pid);
        const afterStock = Math.max(0, curStock - 1);
        return `
          <div class="guard-warn-row">
            <span class="slot-card-thumb is-sleeved-${sleeveKey}">${cardSpriteHtml(part, 'px-icon-sm')}</span>
            <div style="min-width:0;flex:1;">
              <div style="font-weight:700;color:#fff;">${part.name} <span style="color:#7dd3fc;font-size:10px;">[${sleeveDef.icon} ${sleeveDef.shortName}]</span></div>
              <div style="font-size:10px;color:#fda4af;">在庫：${curStock}枚 → ${afterStock}枚（1枚消滅）</div>
            </div>
          </div>
        `;
      })
      .join('');
    bodyEl.innerHTML = `
      <div class="guard-warn-alert">
        ガードスリーブで保護されたカードを道中で取り外すと、保護が解除され<strong>在庫から1枚消滅</strong>します！
      </div>
      <div class="guard-warn-list">${rowsHtml}</div>
      <div style="font-size:11px;color:#cbd5e1;">
        本当にこのカードを外して入れ替えますか？
      </div>
    `;
    Audio.playUiClick();
    $('guard-discard-modal').classList.add('is-open');
  }

  function closeSwapModal() {
    state.pendingSwapPartId = null;
    state.pendingSwapDiscards = new Set();
    closeGuardDiscardModal();
    $('swap-modal').classList.remove('is-open');
  }

  function renderSwapModal() {
    const run = state.run;
    const incoming = Data.PART_MAP[state.pendingSwapPartId];
    if (!run || !incoming) return;

    const rar = Data.RARITY[incoming.rarity];
    const inCost = Engine.getPartLevel(run, incoming.id) > 0 ? 0 : Engine.getCardSlotCost(incoming);
    const used = Engine.getRunUsedSlots(run);
    const cap = Engine.getRunSlotCapacity(run);
    const freed = Array.from(state.pendingSwapDiscards).reduce((sum, id) => sum + Engine.getCardSlotCost(id), 0);
    const afterUsed = used - freed + inCost;
    const shortfall = Math.max(0, afterUsed - cap);
    const selectedGuardCount = Array.from(state.pendingSwapDiscards).filter((id) =>
      Engine.isRunCardGuardProtected(run, id)
    ).length;

    $('swap-incoming-info').innerHTML = `
      ${cardSpriteHtml(incoming, 'px-icon-sm')}
      <div style="min-width:0;flex:1;">
        <div style="font-size:12px;font-weight:700;color:#fff;">
          ${state.swapContext === 'run_shateki' ? '⚡ラン限定獲得：' : '獲得：'}${incoming.name}
          <span style="color:${rar.color};font-family:var(--mono);font-size:10px;">[${incoming.rarity}·${inCost}枠]</span>
        </div>
        <div style="font-size:10px;color:#cbd5e1;">${incoming.mainEffect(1)}</div>
      </div>
    `;

    const statusEl = $('swap-status-text');
    statusEl.classList.toggle('is-ready', shortfall === 0);
    statusEl.textContent =
      shortfall === 0
        ? selectedGuardCount > 0
          ? `⚠️ 入れ替えOK（入替後 ${afterUsed}/${cap}枠 ※ガード保護${selectedGuardCount}枚は消滅します）`
          : `✓ 入れ替えOK！（入替後 ${afterUsed}/${cap}枠）`
        : `あと ${shortfall}枠 空けてください（現在 ${used}/${cap}枠 ＋ 獲得 ${inCost}枠${freed > 0 ? ` − 外す ${freed}枠` : ''}）`;

    $('btn-confirm-swap').disabled = shortfall > 0;

    const initIds = Array.isArray(run.initialPartIds) ? run.initialPartIds : [];
    const instantIds = Array.isArray(run.instantPartIds) ? run.instantPartIds : [];
    const listEl = $('swap-current-list');
    listEl.innerHTML = '';

    const entries = Object.entries(run.parts).filter(([id, lv]) => lv > 0 && id !== incoming.id);
    for (const [id, lv] of entries) {
      const p = Data.PART_MAP[id];
      if (!p) continue;
      const pRar = Data.RARITY[p.rarity];
      const pCost = Engine.getCardSlotCost(p);
      const isInit = initIds.includes(id);
      const isInst = instantIds.includes(id);
      const originCls = isInst ? ' is-instant' : isInit ? ' is-init' : '';
      const originTxt = isInst ? '射的' : isInit ? '初期' : '道中';
      const runSleeveKey = Engine.getRunCardSleeve(run, id);
      const isGuardProtected = Engine.isRunCardGuardProtected(run, id);
      const selected = state.pendingSwapDiscards.has(id);

      const item = document.createElement('button');
      item.type = 'button';
      item.className = `swap-item${selected ? ' is-selected' : ''}`;
      item.innerHTML = `
        <span class="slot-card-thumb${runSleeveKey ? ` is-sleeved-${runSleeveKey}` : ''}">${cardSpriteHtml(p, 'px-icon-sm')}</span>
        <div class="swap-item-info">
          <div class="swap-item-title">
            <span class="swap-origin-tag${originCls}">${originTxt}</span>
            <span>${p.name}</span>
            <span style="color:${pRar.color};font-family:var(--mono);font-size:10px;">[${p.rarity}·Lv.${lv}]</span>
            ${isGuardProtected ? '<span class="swap-guard-warn-pill">🛡 外すと消滅</span>' : ''}
          </div>
          <div class="swap-item-sub">${p.mainEffect(Engine.getPartEffectivePower(run, id))}</div>
        </div>
        <span class="swap-item-cost">${selected ? `✕ -${pCost}枠` : `${pCost}枠`}</span>
      `;
      item.addEventListener('click', () => {
        Audio.playUiClick();
        if (state.pendingSwapDiscards.has(id)) state.pendingSwapDiscards.delete(id);
        else state.pendingSwapDiscards.add(id);
        renderSwapModal();
      });
      listEl.appendChild(item);
    }
  }

  function confirmSwapModal(bypassGuardConfirm = false) {
    if (!state.pendingSwapPartId || !state.run) return;
    const isRunShateki = state.swapContext === 'run_shateki';
    if (!isRunShateki && state.phase !== 'choosing') return;

    const discardIds = Array.from(state.pendingSwapDiscards);
    const guardDiscardIds = discardIds.filter((id) => Engine.isRunCardGuardProtected(state.run, id));
    if (!bypassGuardConfirm && guardDiscardIds.length > 0) {
      openGuardDiscardWarningModal(guardDiscardIds);
      return;
    }
    closeGuardDiscardModal();

    const res = Engine.replaceRunCardsAndApply(
      state.run,
      discardIds,
      state.pendingSwapPartId,
      { fromInstantShateki: isRunShateki, meta: state.meta }
    );
    if (!res || !res.ok) {
      showToast('空き枠が足りません！さらにカードを選んで外してください');
      return;
    }
    const lostGuard = Array.isArray(res.consumedGuardCards) ? res.consumedGuardCards : [];
    if (lostGuard.length > 0) {
      saveMeta();
    }
    const rar = Data.RARITY[res.part.rarity];
    closeSwapModal();
    Audio.playCardPlace();
    FX.burst(window.innerWidth / 2, window.innerHeight / 2, rar.color, 28, 260);
    if (lostGuard.length > 0) {
      const lostNames = lostGuard.map((g) => (g.part ? g.part.name : g.partId)).join('・');
      showToast(`⚠️ ガード解除：${lostNames} が1枚消滅し、${res.part.name} と入れ替え完了`);
    } else {
      showToast(`🔄 ${res.part.name} と入れ替え完了！`);
    }

    if (isRunShateki) {
      const autoEq = Array.isArray(res.autoEquipped) ? res.autoEquipped : [];
      syncShatekiLootAfterInstantEquip([res, ...autoEq]);
      syncMidRunSkillCharges();
      if (autoEq.length > 0) {
        const names = autoEq.map((a) => a.part.name).join('・');
        showToast(`🔄 ${res.part.name} 入替完了！空き枠に ${names} も自動装備！`);
      }
      const nextQueued = state.run.pendingInstantCards && state.run.pendingInstantCards[0];
      if (nextQueued && Data.PART_MAP[nextQueued]) {
        const np = Data.PART_MAP[nextQueued];
        const stillNeedsSwap = !Engine.canFitCardInRun(state.run, np.id);
        state.lastShatekiPrize = {
          kind: 'instant_card',
          part: np,
          status: stillNeedsSwap ? 'needs_swap' : 'ready_equip',
          neededSlots: Engine.getCardSlotCost(np),
        };
      } else {
        state.lastShatekiPrize = { kind: 'instant_card', part: res.part, status: 'equipped', newLv: res.newLv };
      }
      if ($('shateki-reward-modal').classList.contains('is-open')) renderShatekiRewardModal();
      if (state.screen === 'shateki') renderShatekiUi();
      else renderPlayUi(true);
      return;
    }

    $('stage-choice-modal').classList.remove('is-open');
    transitionToNextStageWithStory();
  }

  function skipStageChoice() {
    if (state.phase !== 'choosing') return;
    clearStageChoiceAnimTimers();
    closeSwapModal();
    $('stage-choice-modal').classList.remove('is-open');
    const bonus = Data.SHATEKI_CONFIG.stageSkipPt;
    grantPermanentPt(bonus);
    state.run.runPointsEarned += bonus;
    saveMeta();
    Audio.playCoin();
    transitionToNextStageWithStory();
  }

  // ==================== 3-CROWN MECHANICAL ANIMATIONS & INTERACTIVE PUSHERS ====================
  function pulseCrown(which, durationMs = 200, glowClass = null) {
    const el = $(`dial-crown-${which}`);
    if (!el) return;
    clearTimeout(state.crownTimers[which]);
    el.classList.remove('is-pop', 'is-glow-cyan', 'is-glow-violet', 'is-glow-amber');
    el.classList.add('is-pressed');
    if (glowClass) el.classList.add(glowClass);
    state.crownTimers[which] = setTimeout(() => {
      el.classList.remove('is-pressed', 'is-glow-cyan', 'is-glow-violet', 'is-glow-amber');
      void el.offsetWidth;
      el.classList.add('is-pop');
      setTimeout(() => el.classList.remove('is-pop'), 240);
    }, durationMs);
  }

  function popCrown(which) {
    const el = $(`dial-crown-${which}`);
    if (!el) return;
    el.classList.remove('is-pressed', 'is-pop', 'is-glow-cyan', 'is-glow-violet', 'is-glow-amber');
    void el.offsetWidth;
    el.classList.add('is-pop');
    setTimeout(() => el.classList.remove('is-pop'), 260);
  }

  function syncSkillCrownLocks() {
    const leftEl = $('dial-crown-left');
    const rightEl = $('dial-crown-right');
    const peeking = state.phase === 'running' && state.activeEffects.peekRemaining > 0;
    const slowing = state.phase === 'running' && state.activeEffects.slowmoRemaining > 0;

    if (leftEl) {
      const wasPeeking = leftEl.dataset.skillLock === '1';
      if (peeking) {
        leftEl.dataset.skillLock = '1';
        leftEl.classList.add('is-pressed', 'is-glow-cyan');
      } else if (wasPeeking) {
        leftEl.dataset.skillLock = '';
        popCrown('left');
      }
    }
    if (rightEl) {
      const wasSlowing = rightEl.dataset.skillLock === '1';
      if (slowing) {
        rightEl.dataset.skillLock = '1';
        rightEl.classList.add('is-pressed', 'is-glow-violet');
      } else if (wasSlowing) {
        rightEl.dataset.skillLock = '';
        popCrown('right');
      }
    }
  }

  function cancelTempoTune() {
    if (state.tempoTuneTimer) {
      clearTimeout(state.tempoTuneTimer);
      state.tempoTuneTimer = null;
    }
  }

  function handleCenterCrownPress(e) {
    if (state.screen !== 'play') return;
    if (state.phase === 'ready') startStopwatch(e);
    else if (state.phase === 'running') stopStopwatch(false, e);
  }

  function handleLeftCrownPress() {
    if (state.screen !== 'play' || !state.run) return;
    if (state.phase === 'running') {
      const peekCfg = Engine.getPeekConfig(state.run);
      if (peekCfg.unlocked && state.peekChargesLeft > 0) {
        activatePeek();
        return;
      }
      Audio.playUiClick();
      pulseCrown('left', 170, 'is-glow-cyan');
      return;
    }
    if (state.phase === 'ready') {
      // Pre-start 1.00s two-beat tempo tuner (strictly auto-cancels the instant Start is pressed!)
      cancelTempoTune();
      pulseCrown('left', 190, 'is-glow-cyan');
      Audio.playMetronome(true);
      triggerBeatRing('is-pulse');
      showToast('🎵 1秒テンポ調律：カチッ…（1.00秒）…カチッ');
      state.tempoTuneTimer = setTimeout(() => {
        state.tempoTuneTimer = null;
        if (state.screen === 'play' && state.phase === 'ready') {
          pulseCrown('left', 190, 'is-glow-cyan');
          Audio.playMetronome(true);
          triggerBeatRing('is-pulse');
        }
      }, 1000);
    }
  }

  function handleRightCrownPress(e) {
    if (state.screen !== 'play' || !state.run) return;
    if (state.phase === 'running') {
      const slowCfg = Engine.getSlowmoConfig(state.run);
      if (slowCfg.unlocked && state.slowmoChargesLeft > 0) {
        activateSlowmo();
        return;
      }
      stopStopwatch(false, e);
      return;
    }
    if (state.phase === 'ready') {
      // Pre-start OK-zone optical scan flash!
      pulseCrown('right', 260, 'is-glow-amber');
      Audio.playCharmClink();
      triggerBeatRing('is-half-flash');
      const frameEl = $('dial-frame');
      if (frameEl) {
        frameEl.classList.add('is-zone-scan');
        clearTimeout(state.zoneScanTimer);
        state.zoneScanTimer = setTimeout(() => frameEl.classList.remove('is-zone-scan'), 420);
      }
      if (state.roundConfig) {
        const win = Engine.getEffectiveWindows(state.roundConfig.round, state.run);
        const low = Math.max(0, state.roundConfig.target - win.early).toFixed(2);
        const high = (state.roundConfig.target + win.late).toFixed(2);
        const spanText = win.isSymmetric
          ? `±${win.early.toFixed(2)}秒`
          : `-${win.early.toFixed(2)}/+${win.late.toFixed(2)}秒`;
        showToast(`✨ OK範囲チェック：${low}〜${high}秒（幅 ${spanText}）`);
      }
    }
  }

  // ==================== ACTIVE TOOLS & STOPWATCH LOOP ====================
  function activatePeek() {
    if (state.phase !== 'running' || state.peekChargesLeft <= 0) return;
    const cfg = Engine.getPeekConfig(state.run);
    if (!cfg.unlocked) return;
    state.peekChargesLeft -= 1;
    state.activeEffects.peekRemaining = Math.max(state.activeEffects.peekRemaining, cfg.duration);
    Audio.playSkill('peek');
    syncSkillCrownLocks();
    const rect = $('dial-frame').getBoundingClientRect();
    FX.ring(rect.left + rect.width / 2, rect.top + rect.height / 2, '#00e5ff', 140);
    renderControls();
  }

  function activateSlowmo() {
    if (state.phase !== 'running' || state.slowmoChargesLeft <= 0) return;
    const cfg = Engine.getSlowmoConfig(state.run);
    if (!cfg.unlocked) return;
    state.slowmoChargesLeft -= 1;
    state.activeEffects.slowmoRemaining = Math.max(state.activeEffects.slowmoRemaining, cfg.duration);
    Audio.playSkill('slowmo');
    syncSkillCrownLocks();
    const rect = $('dial-frame').getBoundingClientRect();
    FX.ring(rect.left + rect.width / 2, rect.top + rect.height / 2, '#a78bfa', 140);
    renderControls();
  }

  function triggerBeatRing(className) {
    const ring = $('dial-beat-ring');
    ring.classList.remove('is-pulse', 'is-half-flash');
    void ring.offsetWidth;
    ring.classList.add(className);
  }

  // The moment the finger/key actually went down, not when this handler got its turn on a busy main thread.
  function inputTimeOf(e) {
    const now = performance.now();
    const ts = e && Number(e.timeStamp);
    return ts > 0 && ts <= now && now - ts < 400 ? ts : now;
  }

  function startStopwatch(e = null) {
    if (state.phase !== 'ready') return;
    cancelTempoTune();
    settleWatchDrop('play');
    state.phase = 'running';
    state.elapsed = 0;
    state.activeEffects.realElapsed = 0;
    state.lastFrameTs = inputTimeOf(e);
    state.lastHalfTickIdx = 0;
    state.lastWholeSecIdx = 0;
    state.escapementAcc = 0;
    state.escapementTickCount = 0;
    state.hasTriggeredJamSfx = false;
    state.hasTriggeredBlackoutSfx = false;
    state.hasTriggeredHandBlackoutSfx = false;
    state.hasTriggeredHalfFlash = false;
    state.hasTriggeredApproachBeep = false;

    clearPendingPhaseTimer();
    clearPlayReadoutUi();

    Audio.playStart();
    FX.haptic(8);
    const frameEl = $('dial-frame');
    frameEl.classList.remove('is-start-kick', 'is-stop-snap', 'is-slowmo-active', 'is-just');
    void frameEl.offsetWidth;
    frameEl.classList.add('is-running', 'is-start-kick');
    setTimeout(() => frameEl.classList.remove('is-start-kick'), 260);

    const startRect = frameEl.getBoundingClientRect();
    if (startRect.width > 0) {
      FX.ring(startRect.left + startRect.width / 2, startRect.top + startRect.height / 2, '#00e5ff', 105);
    }

    updateDialVisual(0, false);
    renderControls();

    const loop = (now) => {
      if (state.phase !== 'running') return;
      const dt = Math.max(0, (now - state.lastFrameTs) / 1000);
      state.lastFrameTs = Math.max(state.lastFrameTs, now);

      // 🌀 Anti-Gravity Stone: dial turns into a live spinning roulette wheel (no overlapping text!)
      if (state.run && state.run.stageAntiGravityActive && !Engine.isNakedActive(state.run)) {
        state.rouletteAngle = (state.rouletteAngle + dt * 540) % 360;
        const wheel = $('dial-roulette-wheel');
        if (wheel) wheel.style.transform = `rotate(${state.rouletteAngle.toFixed(1)}deg)`;
        state.rafId = requestAnimationFrame(loop);
        return;
      }

      state.elapsed = Engine.advanceClock(state.roundConfig, state.elapsed, state.run, state.activeEffects, dt);
      const speed = Engine.computeClockSpeed(state.roundConfig, state.elapsed, state.run, state.activeEffects);

      // Running mechanical stopwatch ticking:
      // - Normal Mode: rapid 21,600 vph Swiss escapement ("ちっちっちっち...")
      // - Ura Mode: driving Kenji Ito-style syncopated gothic clockwork tick-tock!
      if ((state.activeEffects.realElapsed || 0) >= 0.055) {
        const isUraRun = Boolean(state.run && state.run.mode === 'ura');
        const tickRate = isUraRun ? 5.4 : 6.0;
        state.escapementAcc = (state.escapementAcc || 0) + dt * Engine.clamp(speed, 0.45, 2.2) * tickRate;
        if (state.escapementAcc >= 1) {
          state.escapementAcc %= 1;
          state.escapementTickCount = (state.escapementTickCount || 0) + 1;
          if (isUraRun) {
            Audio.playUraItoTick(state.escapementTickCount - 1, { compact: true });
          } else {
            Audio.playEscapementTick(state.escapementTickCount % 2 === 1);
          }
        }
      }

      const display = Engine.getClockDisplayState(
        state.roundConfig,
        state.elapsed,
        state.run,
        state.activeEffects
      );

      const isCrazyLive = Boolean(state.run && state.run.mode === 'ura' && state.run.uraGimmick && state.run.uraGimmick.id === 'crazy_time');
      updateClockSpeedPill(speed, isCrazyLive, display.showSpeed);

      if (display.visibility === 'jammed' && !state.hasTriggeredJamSfx) {
        state.hasTriggeredJamSfx = true;
        Audio.playBlindShutter();
      }
      if (display.visibility === 'blackout' && !state.hasTriggeredBlackoutSfx) {
        state.hasTriggeredBlackoutSfx = true;
        Audio.playBlindShutter();
      }
      if (display.handBlackedOut && !state.hasTriggeredHandBlackoutSfx) {
        state.hasTriggeredHandBlackoutSfx = true;
        Audio.playBlindShutter();
      }

      if (
        !state.hasTriggeredHalfFlash &&
        state.elapsed >= state.roundConfig.splitTarget &&
        Engine.hasPart(state.run, 'mod_half_flash')
      ) {
        state.hasTriggeredHalfFlash = true;
        state.activeEffects.halfFlashRemaining = Math.max(state.activeEffects.halfFlashRemaining || 0, 0.35);
        Audio.playHalfwayFlash();
        triggerBeatRing('is-half-flash');
        triggerBellRattle();
      }

      if (display.approachingAlert && !state.hasTriggeredApproachBeep) {
        state.hasTriggeredApproachBeep = true;
        Audio.playApproachingBeep();
        triggerBellRattle();
      }

      const hasMetro = Engine.hasPart(state.run, 'mod_metronome');
      const has1sChime = Engine.hasPart(state.run, 'mod_heartbeat_1s');
      const hasEarlyHalfBeat = has1sChime && state.roundConfig.round <= 5;

      const wholeSecIdx = Math.floor(state.elapsed);
      if (wholeSecIdx > state.lastWholeSecIdx) {
        state.lastWholeSecIdx = wholeSecIdx;
        if (has1sChime) {
          Audio.playSecondChime(wholeSecIdx);
          triggerBeatRing('is-pulse');
          triggerBellRattle();
        }
      }

      const halfTickIdx = Math.floor(state.elapsed / 0.5);
      if (halfTickIdx > state.lastHalfTickIdx) {
        state.lastHalfTickIdx = halfTickIdx;
        if (hasMetro || hasEarlyHalfBeat) {
          const isWhole = halfTickIdx % 2 === 0;
          if (!(isWhole && has1sChime)) {
            Audio.playMetronome(hasMetro ? isWhole : false);
            triggerBeatRing('is-pulse');
            triggerBellRattle();
          }
        }
      }

      updateDialVisual(state.elapsed, false);

      if (state.elapsed >= state.roundConfig.timeoutAt) {
        stopStopwatch(true);
        return;
      }

      state.rafId = requestAnimationFrame(loop);
    };

    state.rafId = requestAnimationFrame(loop);
  }

  function cancelStopwatchLoop() {
    cancelTempoTune();
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    const frameEl = $('dial-frame');
    if (frameEl) frameEl.classList.remove('is-running', 'is-slowmo-active', 'is-start-kick', 'is-zone-scan');
    for (const k of ['center', 'left', 'right']) {
      const c = $(`dial-crown-${k}`);
      if (c) {
        c.dataset.skillLock = '';
        c.classList.remove('is-pressed', 'is-glow-cyan', 'is-glow-violet', 'is-glow-amber');
      }
    }
  }

  // Leaving the app mid-measurement voids the attempt (same target, no try spent), unless it was already a sure overshoot.
  function handleAppHiddenDuringRun() {
    if (state.phase !== 'running' || !state.run || !state.roundConfig) return;
    const isRoulette = state.run.stageAntiGravityActive && !Engine.isNakedActive(state.run);
    if (!isRoulette) {
      const dt = (performance.now() - state.lastFrameTs) / 1000;
      const at = Engine.advanceClock(state.roundConfig, state.elapsed, state.run, { ...state.activeEffects }, dt);
      const win = Engine.getEffectiveWindows(state.roundConfig.round, state.run);
      if (at > state.roundConfig.target + win.late) {
        stopStopwatch(true);
        return;
      }
    }
    const sameRound = state.roundConfig;
    cancelStopwatchLoop();
    prepareRound(state.run.round, false, { resetStage: false });
    state.roundConfig = sameRound;
    renderPlayUi(false);
    showToast('⏸ 中断したので、いまの計測はノーカウント');
  }

  function stopStopwatch(timedOut = false, e = null) {
    if (state.phase !== 'running') return;

    const isRoulette = Boolean(state.run && state.run.stageAntiGravityActive && !Engine.isNakedActive(state.run));
    const dt = timedOut ? 0 : (inputTimeOf(e) - state.lastFrameTs) / 1000;
    const exactElapsed = timedOut
      ? state.roundConfig.timeoutAt
      : isRoulette
        ? state.elapsed
        : Engine.advanceClock(state.roundConfig, state.elapsed, state.run, state.activeEffects, dt);
    const speed = isRoulette
      ? 1.0
      : Engine.computeClockSpeed(state.roundConfig, exactElapsed, state.run, state.activeEffects);

    cancelStopwatchLoop();
    if (!timedOut) Audio.playStopwatchStop();
    state.phase = 'cooldown';
    const frameEl = $('dial-frame');
    frameEl.classList.remove('is-running', 'is-slowmo-active', 'is-start-kick');
    void frameEl.offsetWidth;
    frameEl.classList.add('is-stop-snap');
    setTimeout(() => frameEl.classList.remove('is-stop-snap'), 200);
    // Chronograph mechanical feel: center crown springs back up while right pusher clicks down to lock the time!
    popCrown('center');
    pulseCrown('right', 240, 'is-glow-amber');

    let res;
    if (isRoulette) {
      const wheel = $('dial-roulette-wheel');
      if (wheel) wheel.style.transform = `rotate(${state.rouletteAngle.toFixed(1)}deg)`;
      const nWedges = (Engine.ROULETTE_WEDGES && Engine.ROULETTE_WEDGES.length) || 8;
      const stepDeg = 360 / nWedges;
      const topTheta = (360 - (state.rouletteAngle % 360)) % 360;
      const wedgeIndex = Math.floor(topTheta / stepDeg) % nWedges;
      res = Engine.evaluateAntiGravityRoulette({
        wedgeIndex,
        roundConfig: state.roundConfig,
        run: state.run,
      });
      state.elapsed = res.effectiveTime;
    } else {
      const displayAtStop = Engine.getClockDisplayState(
        state.roundConfig,
        exactElapsed,
        state.run,
        state.activeEffects
      );

      res = Engine.evaluateAttempt({
        rawElapsed: exactElapsed,
        roundConfig: state.roundConfig,
        run: state.run,
        wasBlinded: Boolean(displayAtStop.isBlindStop),
        wasBlackout: displayAtStop.isBlackout,
        wasHandBlackout: displayAtStop.handBlackedOut,
        wasApproachingAlert: displayAtStop.approachingAlert,
        wasSlowmo: state.activeEffects.slowmoRemaining > 0,
        speedAtStop: speed,
        timedOut,
      });

      state.elapsed = res.effectiveTime;
      if (!displayAtStop.showDialHand && !timedOut && !FX.prefersReducedMotion()) {
        revealHiddenHand(res);
        return;
      }
      updateDialVisual(res.effectiveTime, true, res.success);
    }

    applyAttemptResult(res);
  }

  // Blind stop: the unseen hand races from the start mark to where it really was, and only then is the call made.
  const HAND_REVEAL_MS = 380;
  function revealHiddenHand(res) {
    const run = state.run;
    const t0 = performance.now();
    const isLive = () => state.phase === 'cooldown' && state.screen === 'play' && state.run === run;
    const draw = (now) => {
      if (!isLive() || !state.pendingPhaseTimer) return;
      const p = Engine.clamp((now - t0) / HAND_REVEAL_MS, 0, 1);
      updateDialVisual(res.effectiveTime * (1 - Math.pow(1 - p, 3)), true, true);
      if (p < 1) requestAnimationFrame(draw);
    };
    schedulePhaseTimer(() => {
      if (!isLive()) return;
      updateDialVisual(res.effectiveTime, true, res.success);
      applyAttemptResult(res);
    }, HAND_REVEAL_MS);
    updateDialVisual(0, true, true);
    requestAnimationFrame(draw);
    for (let i = 0; i < 5; i++) {
      setTimeout(() => isLive() && Audio.playEscapementTick(i % 2 === 1), 30 + i * i * 18);
    }
  }

  function applyAttemptResult(res) {
    const run = state.run;
    const meta = state.meta;

    Engine.recordAttemptAnalytics(meta, { res, roundConfig: state.roundConfig });
    res._statsRecorded = true;
    run.stats.attempts += 1;
    run.stats.totalAbsError += res.absDelta;
    if (run.stats.bestError === null || res.absDelta < run.stats.bestError) {
      run.stats.bestError = res.absDelta;
    }

    if (res.grade === 'JUST') {
      run.stats.justCount += 1;
      meta.totalJust = (meta.totalJust || 0) + 1;
    }
    const errMs = Math.round(res.absDelta * 1000);
    if (meta.bestErrorMs === null || errMs < meta.bestErrorMs) {
      meta.bestErrorMs = errMs;
    }

    const gradeTextMap = {
      JUST: '★ ピタリ賞 ★',
      PERFECT: '超おしい！',
      GREAT: 'ナイス！',
      SAFE: 'セーフ',
      MISS: res.timedOut ? '時間切れ' : 'ミス',
    };

    const badge = $('dial-grade-badge');
    badge.className = `dial-grade-badge dial-grade-badge--${res.grade} is-shown`;
    badge.textContent = gradeTextMap[res.grade] || res.grade;

    const resReadout = $('dial-result-readout');
    if (resReadout) {
      if (res.isRoulette) {
        resReadout.textContent = `🌀 ${res.rouletteWedge ? res.rouletteWedge.label : res.grade}`;
      } else {
        resReadout.textContent = `${Engine.formatTime(res.effectiveTime)}秒 (${Engine.formatDelta(res.delta)})${
          res.magnetApplied > 0 ? ' 🧲' : ''
        }`;
      }
      resReadout.style.color = res.success ? '#86efac' : '#fda4af';
      resReadout.classList.add('is-shown');
    }

    const needle = $('pbar-needle');
    needle.style.left = `${precisionBarPct(res.delta)}%`;
    needle.classList.add('is-visible');

    if (!res.isRoulette && !res.timedOut) state.stageGhosts.push({ delta: res.delta, success: res.success });
    if (res.grade === 'JUST') {
      const frameEl = $('dial-frame');
      frameEl.classList.remove('is-just');
      void frameEl.offsetWidth;
      frameEl.classList.add('is-just');
      setTimeout(() => frameEl.classList.remove('is-just'), 1150);
      FX.flash();
      FX.haptic([22, 40, 70]);
    } else {
      FX.haptic(!res.success ? [45, 35, 45] : res.grade === 'PERFECT' ? 28 : 14);
    }

    const dialRect = $('dial-frame').getBoundingClientRect();
    const cx = dialRect.left + dialRect.width / 2;
    const cy = dialRect.top + dialRect.height / 2;

    const bEl = $('breakdown-chips');
    bEl.innerHTML = '';

    const stageRes = Engine.applyStageAttempt(run, res, meta);

    if (res.repeaterProc) {
      Audio.playSecondChime(3);
      showToast(res.repeaterProc.label);
      const repEl = $('dial-repeater-badge');
      if (repEl) {
        repEl.classList.remove('is-chime');
        void repEl.offsetWidth;
        repEl.classList.add('is-chime');
        setTimeout(() => repEl.classList.remove('is-chime'), 600);
      }
    }
    if (stageRes.gemEarned) {
      showToast(
        `💎 ジェム入手：${stageRes.gemEarned.icon} ${stageRes.gemEarned.name}！${
          stageRes.gemAutoEquipped ? '（時計に自動装着！）' : ''
        }`
      );
    }

    if (res.success) {
      meta.freeTickets += res.freeTicketsEarned;
      if (res.bonusBallsEarned > 0) meta.balls = (meta.balls || 0) + res.bonusBallsEarned;
      if (res.stagePointsEarned > run.stats.bestSinglePt) run.stats.bestSinglePt = res.stagePointsEarned;

      if (res.wasBlinded) {
        run.stats.blindStreak = (run.stats.blindStreak || 0) + 1;
        run.stats.maxBlindStreak = Math.max(run.stats.maxBlindStreak || 0, run.stats.blindStreak);
      } else {
        run.stats.blindStreak = 0;
      }

      if (stageRes.shatekiPtEarned > 0) {
        run.runPointsEarned += stageRes.shatekiPtEarned;
        grantPermanentPt(stageRes.shatekiPtEarned);
      }
      if (run.maxStreak > (meta.bestStreak || 0)) meta.bestStreak = run.maxStreak;

      const midUnlocked = Engine.evaluateUnlocks(run, meta);
      if (midUnlocked.length > 0) {
        if (!Array.isArray(run.runUnlockedMilestones)) run.runUnlockedMilestones = [];
        for (const ms of midUnlocked) run.runUnlockedMilestones.push(ms);
        showToast(`🎉 解放：${midUnlocked.map((x) => x.title).join(' / ')}`);
      }
      saveMeta();

      Audio.playGrade(res.grade === 'SAFE' ? 'GOOD' : res.grade, Math.log2(Math.max(1, res.comboDoublingMult || 1)));
      Audio.playCoin();

      if (stageRes.gainedLife) {
        setTimeout(() => Audio.playOneUp(), 140);
        FX.burst(cx, cy, '#ff4d6d', 36, 320);
        FX.spawnFloatText($('chrono-panel'), '♥ 1UP!', '#ff4d6d', true);
      } else if (stageRes.outcome === 'victory') {
        setTimeout(() => Audio.playOneUp(), 140);
        FX.burst(cx, cy, '#ffb800', 60, 380);
        FX.shake($('app-shell'), 'heavy');
        FX.spawnFloatText($('chrono-panel'), '🏆 全10ステージ制覇!', '#ffb800', true);
      } else if (res.grade === 'JUST') {
        FX.burst(cx, cy, '#ffb800', 46, 350);
        FX.shake($('app-shell'), 'heavy');
        FX.spawnFloatText($('chrono-panel'), `ピタリ！ +${res.stagePointsEarned}点`, '#ffd670', true);
      } else if (res.grade === 'PERFECT') {
        FX.burst(cx, cy, '#00e5ff', 28, 280);
        FX.spawnFloatText($('chrono-panel'), `+${res.stagePointsEarned}点 (×${res.comboDoublingMult})`, '#00e5ff', false);
      } else {
        FX.burst(cx, cy, '#00e68a', 18, 220);
        FX.spawnFloatText($('chrono-panel'), `+${res.stagePointsEarned}点 (×${res.comboDoublingMult})`, '#00e68a', false);
      }

      const chips = [
        `<span class="b-chip" style="border-color:#ffb800;color:#ffb800;">+${res.stagePointsEarned}点${
          res.comboDoublingMult > 1 ? ` (×${res.comboDoublingMult})` : ''
        }</span>`,
      ];
      if (stageRes.outcome === 'victory') {
        chips.push(`<span class="b-chip b-chip--grade">🏆 STAGE 10</span>`);
      } else if (stageRes.outcome === 'stage_clear') {
        chips.push(`<span class="b-chip b-chip--grade">CLEAR</span>`);
      } else if (stageRes.outcome === 'quota_met_continue') {
        chips.push(`<span class="b-chip b-chip--grade">✓ ノルマ達成</span>`);
      } else if (stageRes.outcome === 'quota_met_final') {
        chips.push(`<span class="b-chip b-chip--grade">✓ クリア確定</span>`);
      } else if (stageRes.outcome === 'game_over') {
        chips.push(`<span class="b-chip b-chip--skill">未達 ${stageRes.stageScore}/${stageRes.stageQuota}</span>`);
      }
      if (res.repeaterProc) chips.push(`<span class="b-chip b-chip--relic">${res.repeaterProc.label}</span>`);
      if (res.paradigmSaved) chips.push(`<span class="b-chip b-chip--relic">🛡️ パラダイム</span>`);
      if (stageRes.gemEarned) chips.push(`<span class="b-chip b-chip--relic">💎 ${stageRes.gemEarned.name}</span>`);
      if (res.magnetApplied > 0) chips.push(`<span class="b-chip b-chip--relic">🧲${res.magnetApplied.toFixed(2)}s</span>`);
      for (const bd of (res.breakdown || []).slice(0, 2)) {
        if (bd.label === '🛡️パラダイム' || bd.label === '🔔0.22倍増') continue;
        chips.push(`<span class="b-chip b-chip--${bd.type || 'relic'}">${bd.label}${bd.value}</span>`);
      }
      const synNow = Engine.getActiveArchetypes(run);
      if (synNow.active.length > 0 && chips.length < 4) {
        const a0 = synNow.active[0];
        chips.push(`<span class="b-chip b-chip--grade">${a0.mana}${a0.resonanceName}</span>`);
      }
      if (stageRes.gainedLife) chips.push(`<span class="b-chip b-chip--skill">♥ 1UP!</span>`);
      if (res.bonusBallsEarned > 0) chips.push(`<span class="b-chip b-chip--split">玉+${res.bonusBallsEarned}</span>`);
      if (res.freeTicketsEarned > 0) chips.push(`<span class="b-chip b-chip--split">無料券+${res.freeTicketsEarned}</span>`);
      bEl.innerHTML = chips.slice(0, 4).join('');

      renderTopHud();
      renderRoundBanner();
      renderComplicationsDial();
      renderBuffDrawer();
      if (res.repeaterProc) {
        renderWatchAppearance();
        renderPlayDialCharms();
      }
      renderOwnedParts($('parts-grid'), res.triggeredParts);
      renderControls();

      if (stageRes.outcome === 'victory' || stageRes.outcome === 'demo_victory') {
        state.phase = 'over';
        schedulePhaseTimer(() => {
          showSummary(res, {
            victory: stageRes.outcome === 'victory',
            demoVictory: stageRes.outcome === 'demo_victory',
          });
        }, 950);
      } else if (stageRes.outcome === 'stage_clear') {
        schedulePhaseTimer(() => {
          if (state.screen === 'play' && state.phase === 'cooldown') {
            if (run.mode === 'ura') {
              openShateki('ura_forced');
            } else {
              openStageChoiceModal(
                { ...res, shatekiPtEarned: stageRes.shatekiPtEarned, stageScore: stageRes.stageScore, stageQuota: stageRes.stageQuota },
                stageRes.gainedLife
              );
            }
          }
        }, 680);
      } else if (
        stageRes.outcome === 'next_try' ||
        stageRes.outcome === 'quota_met_continue' ||
        stageRes.outcome === 'quota_met_final'
      ) {
        schedulePhaseTimer(() => {
          if (state.screen === 'play' && state.phase === 'cooldown') {
            prepareRound(run.round, true, { resetStage: false, keepTarget: stageRes.outcome === 'quota_met_final' });
          }
        }, 640);
      } else {
        state.phase = 'over';
        Audio.playGrade('MISS');
        schedulePhaseTimer(() => {
          showSummary(res, { victory: false });
        }, 880);
      }
    } else {
      if (stageRes.shatekiPtEarned > 0) {
        run.runPointsEarned += stageRes.shatekiPtEarned;
        grantPermanentPt(stageRes.shatekiPtEarned);
      }
      if (run.maxStreak > (meta.bestStreak || 0)) meta.bestStreak = run.maxStreak;
      const missUnlocked = Engine.evaluateUnlocks(run, meta);
      if (missUnlocked.length > 0) {
        Audio.playModuleUnlock();
        if (!Array.isArray(run.runUnlockedMilestones)) run.runUnlockedMilestones = [];
        for (const ms of missUnlocked) run.runUnlockedMilestones.push(ms);
        showToast(`🎉 実績解放：${missUnlocked.map((x) => x.title).join(' / ')}`);
      }
      saveMeta();

      if (stageRes.outcome === 'rewind') {
        Audio.playRewind();
        pulseCrown('left', 340, 'is-glow-cyan');
        FX.burst(cx, cy, '#00e5ff', 28, 250);
        FX.shake($('chrono-panel'), 'light');
        FX.spawnFloatText($('chrono-panel'), '🩵 やり直し!', '#00e5ff', false);
        bEl.innerHTML = `<span class="b-chip b-chip--split">🩵 水色♥発動！回数＆倍々キープでやり直し</span>`;

        renderTopHud();
        renderQuotaStrip();
        renderWatchAppearance();
        renderBuffDrawer();
        renderOwnedParts($('parts-grid'), ['ast_rewind']);
        renderControls();

        schedulePhaseTimer(() => {
          if (state.screen === 'play' && state.phase === 'cooldown') {
            prepareRound(run.round, true, { resetStage: false });
          }
        }, 700);
      } else if (stageRes.outcome === 'miss_continue' || stageRes.outcome === 'quota_met_final') {
        Audio.playLifeLost();
        FX.burst(cx, cy, '#ff3355', 22, 220);
        FX.shake($('chrono-panel'), 'light');
        const alreadyCleared = stageRes.stageScore >= stageRes.stageQuota || Boolean(run.stageQuotaBanked);
        FX.spawnFloatText(
          $('chrono-panel'),
          alreadyCleared ? '0点 (ノルマ済!)' : '0点・倍々リセット',
          alreadyCleared ? '#fde047' : '#ff3355',
          false
        );
        bEl.innerHTML = alreadyCleared
          ? `<span class="b-chip b-chip--grade">✓ クリア確定</span>`
          : `<span class="b-chip b-chip--skill">0点 · 残${stageRes.stageTriesLeft}回</span>`;

        renderTopHud();
        renderQuotaStrip();
        renderComplicationsDial();
        renderBuffDrawer();
        renderControls();

        schedulePhaseTimer(() => {
          if (state.screen === 'play' && state.phase === 'cooldown') {
            prepareRound(run.round, true, { resetStage: false, keepTarget: stageRes.outcome === 'quota_met_final' });
          }
        }, 760);
      } else if (stageRes.outcome === 'stage_clear') {
        Audio.playCoin();
        bEl.innerHTML = `<span class="b-chip b-chip--grade">CLEAR</span>`;
        renderTopHud();
        renderRoundBanner();
        renderComplicationsDial();
        renderControls();
        schedulePhaseTimer(() => {
          if (state.screen === 'play' && state.phase === 'cooldown') {
            if (run.mode === 'ura') {
              openShateki('ura_forced');
            } else {
              openStageChoiceModal(
                { ...res, shatekiPtEarned: stageRes.shatekiPtEarned, stageScore: stageRes.stageScore, stageQuota: stageRes.stageQuota },
                false
              );
            }
          }
        }, 720);
      } else if (stageRes.outcome === 'victory') {
        state.phase = 'over';
        renderTopHud();
        renderQuotaStrip();
        renderControls();
        setTimeout(() => {
          showSummary(res, { victory: true });
        }, 900);
      } else {
        state.phase = 'over';
        Audio.playGrade('MISS');
        FX.burst(cx, cy, '#ff3355', 34, 250);
        FX.shake($('app-shell'), 'heavy');
        bEl.innerHTML = `<span class="b-chip b-chip--skill">💔 ノルマ未達 (${stageRes.stageScore}/${stageRes.stageQuota}点)</span>`;
        renderTopHud();
        renderQuotaStrip();
        renderControls();

        setTimeout(() => {
          showSummary(res, { victory: false });
        }, 880);
      }
    }
  }

  // ==================== SUMMARY & RESULT UNLOCKS ====================
  function showSummary(lastAttempt, { victory = false, demoVictory = false } = {}) {
    clearPendingPhaseTimer();
    cancelStopwatchLoop();
    closeSwapModal();
    $('stage-choice-modal').classList.remove('is-open');
    const run = state.run;
    const meta = state.meta;
    meta.totalRuns = (meta.totalRuns || 0) + 1;

    const isDemoClear = Boolean(demoVictory || run.demoCleared);
    const eventsActive = run.eventsEnabled !== false && Engine.areStoryEventsEnabled(meta);
    let precomputedUraEndRes = null;
    if ((victory || run.victory) && !isDemoClear && eventsActive) {
      if (!meta.story) {
        meta.story = {
          eventsEnabled: Engine.areStoryEventsEnabled(meta),
          seenOpening: true,
          seenShatekiUnlock: false,
          seenNormalStages: {},
          seenUraStages: {},
          seenEndings: {},
          affection: { natsume: 0, rokka: 0, shion: 0 },
          recentEventIds: [],
          autoSkipSeen: false,
        };
      }
      if (run.mode === 'normal') {
        meta.story.seenNormalStages['10'] = true;
        if (
          Engine.isCardlessClear(run) &&
          Data.STORY_SCENES &&
          Data.STORY_SCENES.endings &&
          Data.STORY_SCENES.endings.reconcile
        ) {
          meta.story.seenEndings.reconcile = true;
        }
      } else if (run.mode === 'ura') {
        precomputedUraEndRes = Engine.determineUraEnding(run, meta);
        state.lastRunEnding = precomputedUraEndRes;
        meta.story.seenEndings[precomputedUraEndRes.endingId] = true;
        if (precomputedUraEndRes.partnerId) {
          meta.story.seenEndings[`good_${precomputedUraEndRes.partnerId}`] = true;
        }
      }
    }

    Engine.completeRunCooldowns(run, meta);
    const endUnlocked = Engine.evaluateUnlocks(run, meta);
    const newlyUnlocked = [...(run.runUnlockedMilestones || []), ...endUnlocked];
    Engine.syncStarterDeckWithStock(meta);
    saveMeta();

    const bestInRun = run.maxStreak || 0;
    const isNewRecord = bestInRun > 0 && bestInRun >= meta.bestStreak;
    const avgErrMs =
      run.stats.attempts > 0 ? Math.round((run.stats.totalAbsError / run.stats.attempts) * 1000) : 0;
    const runStageCap = run.demoMaxStages || run.maxStages || 10;

    if (victory || run.victory) {
      Audio.playOneUp();
      $('summary-kicker').textContent = run.mode === 'ura' ? '🌑 SHADOW MASTER!' : '🏆 CONGRATULATIONS!';
      $('summary-kicker').style.color = run.mode === 'ura' ? '#fda4af' : '#ffb800';
      $('summary-title').textContent = run.mode === 'ura' ? '裏ステージ全10面完全制覇！' : '全10ステージ完全制覇！';
      $('summary-sub').textContent = `${run.mode === 'ura' ? '裏 ' : ''}STAGE 10 CLEAR (${run.stageScore}/${run.stageQuota}点) ／ 累計 ${run.totalScoreEarned || 0}点`;
    } else if (isDemoClear) {
      Audio.playOneUp();
      $('summary-kicker').textContent = '🎉 TRIAL CLEAR!';
      $('summary-kicker').style.color = '#fde047';
      $('summary-title').textContent = `体験版 全${runStageCap}ステージ突破！`;
      $('summary-sub').textContent = `STAGE ${runStageCap} CLEAR (${run.stageScore}/${run.stageQuota}点) ／ 累計 ${run.totalScoreEarned || 0}点`;
    } else {
      $('summary-kicker').textContent = isNewRecord ? '🏆 自己ベスト更新！' : 'GAME OVER';
      $('summary-kicker').style.color = isNewRecord ? '#ffb800' : '#ff3355';
      $('summary-title').textContent = `${run.mode === 'ura' ? '🌑 裏 ' : ''}STAGE ${run.round}/${runStageCap} で終了`;
      $('summary-sub').textContent = `スコア ${run.stageScore || 0}/${run.stageQuota || 100}点（目標 ${state.roundConfig.target.toFixed(
        2
      )}秒 → ${Engine.formatTime(lastAttempt.effectiveTime)}秒）`;
    }

    const demoCtaEl = $('summary-demo-cta');
    const demoLinksEl = $('summary-demo-store-links');
    if (demoCtaEl) {
      const showDemoCta = Engine.isDemoEdition() && (isDemoClear || (run.stagesCleared || 0) >= 3);
      demoCtaEl.style.display = showDemoCta ? 'flex' : 'none';
      if (showDemoCta && demoLinksEl) {
        const links = (Engine.getBuildConfig().storeLinks) || {};
        const defs = [
          { key: 'itch', label: '🛒 itch.io 製品版へ' },
          { key: 'booth', label: '🛒 BOOTH 製品版へ' },
          { key: 'steam', label: '🎮 Steam 製品版へ' },
          { key: 'appStore', label: '📱 App Store へ' },
          { key: 'googlePlay', label: '📱 Google Play へ' },
        ];
        demoLinksEl.innerHTML = defs
          .filter((d) => typeof links[d.key] === 'string' && links[d.key].trim().length > 0)
          .map((d) => `<a class="demo-store-link" href="${links[d.key]}" target="_blank" rel="noopener noreferrer">${d.label}</a>`)
          .join('');
        demoLinksEl.style.display = demoLinksEl.innerHTML ? 'flex' : 'none';
      }
    }

    const unlockBox = $('summary-unlocks');
    const unlockList = $('summary-unlock-list');
    if (newlyUnlocked.length > 0) {
      Audio.playModuleUnlock();
      unlockBox.style.display = 'flex';
      unlockList.innerHTML = '';
      for (const ms of newlyUnlocked.slice(0, 2)) {
        const row = document.createElement('div');
        row.className = 'unlock-row';
        row.innerHTML = `
          <div class="unlock-row-title">✨ ${ms.title}</div>
          <div class="unlock-row-reward">${ms.rewardText}</div>
        `;
        unlockList.appendChild(row);
      }
      if (newlyUnlocked.length > 2) {
        const extra = document.createElement('div');
        extra.className = 'unlock-row-reward';
        extra.style.textAlign = 'center';
        extra.textContent = `ほか +${newlyUnlocked.length - 2}件 解放`;
        unlockList.appendChild(extra);
      }
    } else {
      unlockBox.style.display = 'none';
    }

    $('summary-stats').innerHTML = `
      <div class="sum-stat"><span class="sum-stat-label">クリア数</span><span class="sum-stat-val">${run.stagesCleared}/${runStageCap}</span></div>
      <div class="sum-stat"><span class="sum-stat-label px-inline-label">${ptIconHtml()}獲得PT</span><span class="sum-stat-val" style="color:var(--amber)">+${run.runPointsEarned}PT</span></div>
      <div class="sum-stat"><span class="sum-stat-label">累計スコア</span><span class="sum-stat-val" style="color:var(--cyan)">${run.totalScoreEarned || 0}</span></div>
      <div class="sum-stat"><span class="sum-stat-label">平均ズレ</span><span class="sum-stat-val" style="color:var(--mint)">${avgErrMs}ms</span></div>
    `;

    const anSum = Engine.summarizeAnalytics(meta);
    if (anSum.totalAttempts > 0) {
      const biasSigned = `${anSum.avgSignedDelta >= 0 ? '+' : ''}${anSum.avgSignedDelta.toFixed(2)}s`;
      const missHint =
        anSum.totalMisses > 0
          ? `早${anSum.earlyMissPct}% / 遅${anSum.lateMissPct}%`
          : 'ミス0';
      $('summary-tendency-text').innerHTML = `${uiIconHtml('ui_stats', 'px-ui-icon px-ui-icon--xs')}<strong style="color:${anSum.biasColor};">${anSum.biasLabel}</strong>（平均 ${biasSigned}・${missHint}）`;
    } else {
      $('summary-tendency-text').innerHTML = `${uiIconHtml('ui_stats', 'px-ui-icon px-ui-icon--xs')}失敗傾向・タイミング統計を見る`;
    }

    const nextGoals = Engine.getVisibleMilestones(meta)
      .filter((m) => !meta.unlockedMilestones.includes(m.id))
      .slice(0, 1);
    const goalsEl = $('summary-next-goals');
    if (nextGoals.length > 0) {
      const g = nextGoals[0];
      goalsEl.innerHTML = `<div class="next-goal-item">⚑ 次：<strong>${g.conditionText}</strong> → ${g.rewardText}</div>`;
    } else {
      goalsEl.innerHTML = '<div class="next-goals-title">👑 全アンロック達成！</div>';
    }

    const shatekiBtn = $('btn-summary-shateki');
    const shatekiUnlocked = Engine.isShatekiShopUnlocked(meta);
    if (shatekiBtn) shatekiBtn.style.display = shatekiUnlocked ? '' : 'none';
    const canPlayShateki =
      (meta.balls || 0) > 0 ||
      (meta.freeTickets || 0) > 0 ||
      (meta.points || 0) >= Data.SHATEKI_CONFIG.ballSingleCost;
    shatekiBtn.classList.toggle('is-ready', shatekiUnlocked && canPlayShateki);
    shatekiBtn.innerHTML = (meta.balls || 0) > 0
      ? `${shatekiEmblemHtml()}射的 (${meta.balls}玉)`
      : `${shatekiEmblemHtml()}射的 (${ptIconHtml()}${meta.points}PT)`;

    const carried = meta.starterDeck.length;
    const consumed = getConsumedDeckCount(meta);
    $('btn-new-run').textContent =
      carried > 0 ? (consumed === 0 ? `▶ もう1回` : `▶ もう1回(-${consumed})`) : '▶ もう1回';

    const endingBannerEl = $('summary-ending-banner');
    if (endingBannerEl) {
      endingBannerEl.style.display = 'none';
      endingBannerEl.innerHTML = '';
    }

    if ((victory || run.victory) && !isDemoClear && eventsActive) {
      if (run.mode === 'normal') {
        const recDef =
          Engine.isCardlessClear(run) &&
          Data.STORY_SCENES &&
          Data.STORY_SCENES.endings &&
          Data.STORY_SCENES.endings.reconcile;
        if (recDef) {
          if (endingBannerEl) {
            endingBannerEl.style.display = 'flex';
            endingBannerEl.innerHTML = `
              <span class="summary-ending-kicker">${recDef.kicker}</span>
              <div class="summary-ending-title">🤝 ${recDef.title}</div>
            `;
            endingBannerEl.onclick = () => {
              openStoryScene({ kicker: recDef.kicker, title: recDef.title, lines: recDef.lines, canAutoSkip: false });
            };
          }
          openStoryScene({ kicker: recDef.kicker, title: recDef.title, lines: recDef.lines, canAutoSkip: false });
        } else {
          const s10 = Data.STORY_SCENES && Data.STORY_SCENES.normalStages && Data.STORY_SCENES.normalStages[10];
          if (s10 && endingBannerEl) {
            endingBannerEl.style.display = 'flex';
            endingBannerEl.innerHTML = `
              <span class="summary-ending-kicker">${s10.kicker}</span>
              <div class="summary-ending-title">💎 ${s10.title}</div>
            `;
            endingBannerEl.onclick = () => {
              openStoryScene({ kicker: s10.kicker, title: s10.title, lines: s10.lines, canAutoSkip: false });
            };
          }
          if (s10) {
            openStoryScene({ kicker: s10.kicker, title: s10.title, lines: s10.lines, canAutoSkip: false });
          }
        }
      } else if (run.mode === 'ura') {
        const endRes = precomputedUraEndRes || Engine.determineUraEnding(run, meta);
        state.lastRunEnding = endRes;

        const renderEndingBanner = (er) => {
          if (!endingBannerEl || !er) return;
          endingBannerEl.style.display = 'flex';
          endingBannerEl.innerHTML = `
            <span class="summary-ending-kicker">${er.kicker}</span>
            <div class="summary-ending-title">${er.title}</div>
            <div class="summary-ending-sub">${er.summaryBadge}</div>
          `;
          endingBannerEl.onclick = () => playUraEndingStory(run, meta, er.partnerId);
        };
        renderEndingBanner(endRes);
        playUraEndingStory(run, meta, null, renderEndingBanner);
      }
    }

    switchScreen('summary');
  }

  // ==================== 16-BIT STORY NOVEL, INTERMISSION HANGOUT & ARCHIVE UI ====================
  function resolveStoryPortrait(line, sceneContext = null) {
    if (Engine.resolveStoryPortrait) {
      return Engine.resolveStoryPortrait(line, sceneContext || {}, state.meta);
    }
    const chars = Data.STORY_CHARACTERS || {};
    const charKey = line.portraitChar || (line.speaker === 'narrator' ? 'jin' : line.speaker) || 'jin';
    const cDef = chars[charKey] || chars.jin;
    const expr = line.expr || 'normal';
    const src =
      (cDef && cDef.portraits && (cDef.portraits[expr] || cDef.portraits.normal)) ||
      'assets/pixel/portraits/jin_normal.png';
    const speakerDef = line.speaker && line.speaker !== 'narrator' ? chars[line.speaker] : null;
    const speakerName = line.name || (speakerDef ? `${speakerDef.name}` : '語り');
    const accent = (speakerDef && speakerDef.color) || (cDef && cDef.color) || '#e8b959';
    return { src, speakerName, accent };
  }

  function renderActiveStoryLine() {
    const st = state.activeStory;
    if (!st || !Array.isArray(st.lines) || st.lines.length === 0) return;
    const idx = Engine.clamp(st.index, 0, st.lines.length - 1);
    const line = st.lines[idx];
    const pInfo = resolveStoryPortrait(line, st.sceneContext);

    $('story-kicker').textContent = st.kicker || 'STORY';
    $('story-title').textContent = st.title || '物語';
    const imgEl = $('story-portrait-img');
    if (imgEl) {
      imgEl.src = pInfo.src;
      imgEl.alt = pInfo.speakerName;
    }
    const pBox = $('story-portrait-box');
    if (pBox) pBox.style.borderColor = pInfo.accent;

    const spkEl = $('story-speaker-badge');
    if (spkEl) {
      spkEl.textContent = pInfo.speakerName;
      spkEl.style.borderColor = pInfo.accent;
      spkEl.style.color = pInfo.accent;
    }
    $('story-page-indicator').textContent = `${idx + 1}/${st.lines.length}`;
    $('story-dialog-text').textContent = line.text || '';

    const rewEl = $('story-reward-pill');
    if (rewEl) {
      rewEl.style.display = 'none';
      rewEl.textContent = '';
    }

    const autoBtn = $('btn-story-autoskip');
    if (autoBtn) {
      const on = Boolean(state.meta && state.meta.story && state.meta.story.autoSkipSeen);
      autoBtn.classList.toggle('is-on', on);
      autoBtn.textContent = `既読スキップ: ${on ? 'ON' : 'OFF'}`;
    }

    if (line.sfx === 'stone_crash' && !st.playedLineSfx[idx]) {
      st.playedLineSfx[idx] = true;
      if (Audio.playUraStoneCrash) Audio.playUraStoneCrash();
      else if (Audio.playGlassShatter) Audio.playGlassShatter();
      FX.shake($('story-novel-card'), 'heavy');
    }

    const partnerBox = $('story-partner-choices');
    const nextBtn = $('btn-story-next');
    const awaitingPartner =
      st.partnerChoiceAtIndex !== null &&
      idx === st.partnerChoiceAtIndex &&
      Array.isArray(st.partnerChoices) &&
      st.partnerChoices.length > 1 &&
      !st.partnerChosen;

    if (partnerBox && nextBtn) {
      if (awaitingPartner) {
        partnerBox.style.display = 'flex';
        partnerBox.innerHTML = `<div style="font-size:11px;color:#fbcfe8;font-weight:700;">💞 新しい人生を誰と共に歩みますか？</div>`;
        for (const cand of st.partnerChoices) {
          const thumbInfo = resolveStoryPortrait({ speaker: cand.id, expr: 'smile', outfit: 'casual' }, st.sceneContext);
          const thumb = (thumbInfo && thumbInfo.src) || 'assets/pixel/portraits/natsume_smile.png';
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'story-partner-btn';
          btn.innerHTML = `
            <img src="${thumb}" alt="" class="px-sprite" style="width:36px;height:36px;border-radius:3px;border:1px solid ${cand.color};object-fit:cover;" />
            <div>
              <div style="color:${cand.color};">${cand.name}</div>
              <div style="font-size:10px;color:#cbd5e1;">${cand.role}</div>
            </div>
          `;
          btn.addEventListener('click', () => {
            Audio.playUiClick();
            st.partnerChosen = true;
            if (typeof st.onPickPartner === 'function') {
              st.onPickPartner(cand.id);
            }
          });
          partnerBox.appendChild(btn);
        }
        nextBtn.style.display = 'none';
      } else {
        partnerBox.style.display = 'none';
        nextBtn.style.display = '';
        nextBtn.textContent = idx >= st.lines.length - 1 ? '閉じる ✓' : '次へ ▶';
      }
    }
  }

  function openStoryScene({
    kicker = 'STORY',
    title = '物語',
    lines = [],
    rewardText = null,
    canAutoSkip = false,
    sceneContext = null,
    partnerChoices = null,
    partnerChoiceAtIndex = null,
    onPickPartner = null,
    onComplete = null,
  } = {}) {
    if (!Array.isArray(lines) || lines.length === 0) {
      if (typeof onComplete === 'function') onComplete();
      return;
    }
    if (canAutoSkip && state.meta && state.meta.story && state.meta.story.autoSkipSeen) {
      if (typeof onComplete === 'function') onComplete();
      return;
    }
    const defaultCtx = sceneContext || {
      isUra: Boolean(state.run && state.run.mode === 'ura'),
      stageNum: (state.run && state.run.round) || 1,
    };
    state.activeStory = {
      kicker,
      title,
      lines: [...lines],
      index: 0,
      rewardText,
      sceneContext: defaultCtx,
      partnerChoices,
      partnerChoiceAtIndex,
      partnerChosen: false,
      onPickPartner,
      onComplete,
      playedLineSfx: {},
    };
    renderActiveStoryLine();
    $('story-modal').classList.add('is-open');
  }

  function closeStoryScene() {
    const st = state.activeStory;
    state.activeStory = null;
    $('story-modal').classList.remove('is-open');
    if (st && typeof st.onComplete === 'function') {
      st.onComplete();
    }
  }

  function advanceStoryScene() {
    const st = state.activeStory;
    if (!st) {
      $('story-modal').classList.remove('is-open');
      return;
    }
    if (st.index < st.lines.length - 1) {
      st.index += 1;
      renderActiveStoryLine();
      return;
    }
    closeStoryScene();
  }

  function playUraEndingStory(run, meta, forcedPartnerId = null, onUpdatedEnding = null) {
    const initialRes = Engine.determineUraEnding(run, meta, forcedPartnerId);
    const goodDef = Data.STORY_SCENES && Data.STORY_SCENES.endings && Data.STORY_SCENES.endings.good;
    if (
      initialRes.isGood &&
      !forcedPartnerId &&
      initialRes.eligiblePartners.length > 1 &&
      goodDef &&
      Array.isArray(goodDef.baseLines)
    ) {
      const baseLen = goodDef.baseLines.length;
      openStoryScene({
        kicker: initialRes.kicker,
        title: goodDef.title,
        lines: [...goodDef.baseLines],
        partnerChoices: initialRes.eligiblePartners,
        partnerChoiceAtIndex: baseLen - 1,
        onPickPartner: (pickedId) => {
          const updated = Engine.determineUraEnding(run, meta, pickedId);
          state.lastRunEnding = updated;
          if (meta && meta.story) {
            meta.story.seenEndings[`good_${pickedId}`] = true;
            const partnerUnlocks = Engine.evaluateUnlocks(run, meta);
            if (partnerUnlocks.length > 0) Audio.playModuleUnlock();
            saveMeta();
          }
          if (typeof onUpdatedEnding === 'function') onUpdatedEnding(updated);
          if (state.activeStory) {
            const ep = (goodDef.epilogues && goodDef.epilogues[pickedId]) || { lines: [] };
            state.activeStory.title = updated.title;
            state.activeStory.lines = [...goodDef.baseLines, ...(ep.lines || [])];
            state.activeStory.index = baseLen;
            renderActiveStoryLine();
          }
        },
      });
      return;
    }
    openStoryScene({
      kicker: initialRes.kicker,
      title: initialRes.title,
      lines: initialRes.lines,
      canAutoSkip: false,
    });
  }

  // The town map between stages. Jin has time for one stop: a heroine's shop, an event, or none.
  const getEventIconKind = (event) => (event.pursues ? 'threat' : event.kind);

  const getEpisodeLabel = (event) =>
    event.episode === event.episodes ? '最終話' : `第${event.episode}話 / 全${event.episodes}話`;

  // What to expect from this kind of event, without giving the event itself away.
  function getEventHint(event, lastChance) {
    if (!event.episodes) return Data.EVENT_KINDS[event.kind].hint;
    if (event.episode === event.episodes) {
      return `このランの最後まで効く、大きな見返りがある。${lastChance ? '行けるのは今回が最後。' : ''}`;
    }
    if (event.pursues) return '避けられるのは一度だけ。代償を払えば、最終話へ進める。';
    if (event.episode === 1) return '続きのある話。途中で代償を払い、最終話まで行けば大きな見返りがある。';
    return `代償を払って最終話へ進むか、ここで降りるか。${lastChance ? '今回を逃すと最終話に間に合わない。' : ''}`;
  }

  function openIntermissionMap(onDone) {
    const run = state.run;
    const meta = state.meta;
    const map = Engine.getIntermissionMap(run, meta);
    if (!map || (map.spots.length === 0 && map.shops.length === 0)) {
      onDone();
      return;
    }

    const story = Engine.analyzeStoryContext(run, meta);
    const shopPortrait = (ch) =>
      resolveStoryPortrait(
        { speaker: ch.id, expr: 'smile' },
        {
          sceneType: 'hangout',
          isUra: run.mode === 'ura',
          season: story.season,
          timeOfDay: story.timeOfDay,
          bondTier: ch.affection <= 0 ? 'first' : ch.affection <= 2 ? 'close' : 'intimate',
        }
      );

    $('town-map-kicker').textContent = `INTERMISSION — STAGE ${(run.round || 1) + 1} へ進む前に`;
    $('town-map-lead').textContent = map.forced
      ? '避けても避けても、あの話がついてくる。今夜は向き合うしかない。'
      : map.spots.length > 0
        ? '次の刻まで、寄れるのは一か所だけだ。'
        : '今夜の街は静かだ。店なら開いている。';

    const close = () => $('town-map-modal').classList.remove('is-open');
    const pinsEl = $('town-map-pins');
    const panelEl = $('town-map-panel');
    pinsEl.innerHTML = '';
    panelEl.innerHTML = '';

    const visitShop = (ch) => {
      const left = Engine.leaveIntermissionMap(run, meta, { charId: ch.id });
      if (!left.ok) return;
      close();
      const visit = Engine.applyHangoutVisit(run, meta, ch.id);
      if (!visit.ok) {
        showToast(visit.message || '訪問できません');
        onDone();
        return;
      }
      if (visit.newlyUnlocked && visit.newlyUnlocked.length > 0) Audio.playModuleUnlock();
      saveMeta();
      renderTopHud();
      openStoryScene({
        kicker: ch.role,
        title: ch.name,
        lines: visit.lines,
        rewardText: null,
        sceneContext: {
          sceneType: 'hangout',
          isUra: run.mode === 'ura',
          stageNum: run.round || 1,
          season: visit.season,
          timeOfDay: visit.timeOfDay,
          bondTier: visit.bondTier,
        },
        canAutoSkip: false,
        onComplete: onDone,
      });
    };
    const visitEvent = (ev) => {
      const left = Engine.leaveIntermissionMap(run, meta, { eventId: ev.id });
      if (!left.ok) return;
      close();
      openRandomEvent(left.event, onDone);
    };

    const stops = [
      ...map.shops.map(({ character: ch, place, away }) => ({
        id: ch.id,
        place,
        kind: 'shop',
        color: ch.color,
        closed: away || map.forced,
        tag: `${ch.name} ♥×${ch.affection}`,
        text: away
          ? '灯りは点いているが、店は留守だ。『すぐ戻る』の札が揺れている。'
          : `${ch.name}に会いに行く。話せば♥が増え、次のステージに影響が出る。`,
        portrait: () => shopPortrait(ch),
        character: ch,
        go: () => visitShop(ch),
      })),
      ...map.spots.map(({ event, place, forced, lastChance }) => {
        const kind = getEventIconKind(event);
        return {
          id: event.id,
          place,
          kind,
          icon: Data.EVENT_KINDS[kind].icon,
          closed: map.forced && !forced,
          tag: `${Data.EVENT_KINDS[kind].name}${event.episodes ? ` ${getEpisodeLabel(event)}` : ''}`,
          badge: event.episodes ? `${event.episode}/${event.episodes}` : '',
          text: event.lure,
          hint: getEventHint(event, lastChance),
          go: () => visitEvent(event),
        };
      }),
    ];

    const drawRoute = (place) => {
      const from = Data.TOWN_START;
      const midY = (from.y + place.y) / 2;
      $('town-map-route').setAttribute('d', `M${from.x} ${from.y} L${from.x} ${midY} L${place.x} ${midY} L${place.x} ${place.y}`);
    };

    const select = (stop, pin) => {
      for (const el of pinsEl.children) el.classList.toggle('is-selected', el === pin);
      drawRoute(stop.place);
      panelEl.innerHTML = '';

      const portrait = stop.portrait && stop.portrait();
      const thumb = document.createElement('div');
      thumb.className = 'town-map-thumb';
      if (portrait) {
        thumb.style.backgroundImage = `url("${portrait.src}")`;
      } else {
        // A close-up of the place on the map itself.
        thumb.classList.add('is-place');
        thumb.style.backgroundPosition = `${((stop.place.x - 9) / 82) * 100}% ${((stop.place.y - 16) / 76) * 100}%`;
      }

      const info = document.createElement('div');
      info.className = 'town-map-info';
      const head = document.createElement('div');
      head.className = 'town-map-place';
      head.textContent = stop.place.name;
      const tag = document.createElement('span');
      tag.className = `town-map-tag is-${stop.kind}`;
      tag.textContent = stop.tag;
      head.appendChild(tag);
      const text = document.createElement('p');
      text.textContent = stop.text;
      info.append(head, text);
      if (stop.hint) {
        const hint = document.createElement('p');
        hint.className = 'town-map-hint';
        hint.textContent = stop.hint;
        info.appendChild(hint);
      }
      if (stop.character) {
        const ch = stop.character;
        const auto = Engine.getCharacterOutfitPref(meta, ch.id) === 'auto';
        const outfit = document.createElement('button');
        outfit.type = 'button';
        outfit.className = 'rates-btn town-map-outfit';
        outfit.textContent = `👗 ${auto ? `自動(${portrait.outfitLabel || '通常'})` : portrait.outfitLabel || '通常'}`;
        outfit.title = '衣装を切り替え';
        outfit.addEventListener('click', () => {
          Audio.playUiClick();
          Engine.cycleCharacterOutfitPref(meta, ch.id);
          saveMeta();
          pin.querySelector('img').src = stop.portrait().src;
          select(stop, pin);
        });
        info.appendChild(outfit);
      }

      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'primary-cta town-map-go';
      go.disabled = stop.closed;
      go.textContent = stop.closed ? '今は行けない' : 'ここへ行く ▶';
      go.addEventListener('click', () => {
        Audio.playUiClick();
        stop.go();
      });
      panelEl.append(thumb, info, go);
    };

    const pins = stops.map((stop) => {
      const pin = document.createElement('button');
      pin.type = 'button';
      pin.className = `town-map-pin is-${stop.kind}${stop.closed ? ' is-closed' : ''}`;
      pin.style.left = `${stop.place.x}%`;
      pin.style.top = `${stop.place.y}%`;
      if (stop.color) pin.style.setProperty('--pin-color', stop.color);
      const mark = document.createElement('span');
      mark.className = 'town-map-mark';
      const img = document.createElement('img');
      img.src = stop.portrait ? stop.portrait().src : stop.icon;
      img.alt = '';
      mark.appendChild(img);
      const label = document.createElement('span');
      label.className = 'town-map-label';
      label.textContent = stop.place.name;
      pin.append(mark, label);
      if (stop.badge) {
        const badge = document.createElement('span');
        badge.className = 'town-map-badge';
        badge.textContent = stop.badge;
        pin.appendChild(badge);
      }
      pin.addEventListener('click', () => {
        Audio.playUiClick();
        select(stop, pin);
      });
      pinsEl.appendChild(pin);
      return pin;
    });

    const straight = $('btn-town-map-skip');
    straight.disabled = map.forced;
    straight.onclick = () => {
      Audio.playUiClick();
      if (!Engine.leaveIntermissionMap(run, meta).ok) return;
      close();
      onDone();
    };

    const firstOpen = Math.max(0, stops.findIndex((s) => !s.closed && s.kind !== 'shop'));
    select(stops[firstOpen], pins[firstOpen]);
    $('town-map-modal').classList.add('is-open');
    guardDoubleTap($('town-map-modal'));
  }

  // A page that opens under the finger must not take the second half of a double tap as an answer.
  function guardDoubleTap(modal) {
    modal.classList.add('is-settling');
    clearTimeout(modal.settleTimer);
    modal.settleTimer = setTimeout(() => modal.classList.remove('is-settling'), 350);
  }

  function openRandomEvent(ev, onDone) {
    const run = state.run;
    const meta = state.meta;

    // Same clothes as the story scenes of this stage.
    const story = Engine.analyzeStoryContext ? Engine.analyzeStoryContext(run, meta) : {};
    const sceneCtx = {
      sceneType: 'intermission',
      isUra: run.mode === 'ura',
      stageNum: run.round || 1,
      season: story.season,
      timeOfDay: story.timeOfDay,
    };
    const showJin = (expr) => {
      $('random-event-jin-img').src = resolveStoryPortrait({ speaker: 'jin', expr: expr || 'normal' }, sceneCtx).src;
    };
    const showNpc = (expr) => {
      const npc = ev.npcChar
        ? resolveStoryPortrait({ speaker: ev.npcChar, expr: expr || ev.npcExpr || 'normal' }, sceneCtx)
        : (Data.EVENT_NPCS && Data.EVENT_NPCS[ev.npc]) || null;
      const img = $('random-event-npc-img');
      img.parentElement.style.display = npc ? '' : 'none';
      if (!npc) return;
      img.src = npc.src;
      $('random-event-npc-name').textContent = ev.npcName || npc.speakerName || npc.name;
    };

    const kindIcon = document.createElement('img');
    kindIcon.className = 'random-event-kind';
    kindIcon.src = Data.EVENT_KINDS[getEventIconKind(ev)].icon;
    kindIcon.alt = '';
    $('random-event-kicker').replaceChildren(
      kindIcon,
      `${Data.TOWN_PLACES[ev.place].name} — ${ev.kicker.split(' — ')[1]}`
    );
    $('random-event-title').textContent = `${ev.icon || '🎲'} ${ev.title}`;
    const descEl = $('random-event-desc');
    const arrive = document.createElement('p');
    arrive.className = 'random-event-arrive';
    arrive.textContent = ev.arrive;
    const scene = document.createElement('p');
    scene.textContent = ev.text;
    descEl.replaceChildren(arrive, scene);
    descEl.className = 'random-event-desc';
    showNpc();
    showJin(ev.jin);
    // What Jin has to pay with. Also redrawn after the choice.
    const showStatus = () => {
      const curses = Object.values(run.demerits || {}).filter((lv) => lv > 0).length;
      const items = [
        ['is-life', `♥ 残機 ${run.lives || 0}/${Engine.getMaxLivesForRun(run)}`],
        ['is-rewind', `♥ やり直し ${run.rewindCharges || 0}`],
        ['is-pt', `${meta.points || 0} PT`],
      ];
      if (curses > 0) items.push(['is-curse', `デメリット ${curses}`]);
      $('random-event-status').replaceChildren(
        ...items.map(([cls, text]) => {
          const el = document.createElement('span');
          el.className = cls;
          el.textContent = text;
          return el;
        })
      );
    };
    showStatus();
    const choicesEl = $('random-event-choices');
    choicesEl.innerHTML = '';

    const finish = () => {
      $('random-event-modal').classList.remove('is-open');
      if (typeof onDone === 'function') onDone();
    };

    // Second page: what came of the choice.
    const showResult = (res) => {
      showStatus();
      guardDoubleTap($('random-event-modal'));
      showJin(res.jinExpr || ev.jin);
      if (ev.npcChar) showNpc(res.npcExpr);
      descEl.textContent = res.resultText;
      descEl.classList.add(`is-${res.tone}`);
      choicesEl.innerHTML = '';
      if (res.notes.length > 0 || res.meritText || res.demeritText) {
        const box = document.createElement('div');
        box.className = 'random-event-result';
        const addRow = (cls, text) => {
          const row = document.createElement('div');
          row.className = cls;
          row.textContent = text;
          box.appendChild(row);
        };
        if (res.meritText && res.meritText !== 'なし') addRow('random-event-choice-merit', `◎ ${res.meritText}`);
        if (res.demeritText && res.demeritText !== 'なし') addRow('random-event-choice-demerit', `▲ ${res.demeritText}`);
        if (res.notes.length > 0) addRow('random-event-notes', `→ ${res.notes.join(' / ')}`);
        choicesEl.appendChild(box);
      }
      if (res.continues) {
        const more = document.createElement('div');
        more.className = 'random-event-continues';
        more.textContent = `🔗 この話には続きがある。${res.continuesIn > 1 ? `${res.continuesIn}ステージ後` : '次'}の地図に現れる。`;
        choicesEl.appendChild(more);
      }
      const next = document.createElement('button');
      next.type = 'button';
      next.className = 'primary-cta random-event-next';
      next.textContent = '先へ進む ▶';
      next.addEventListener('click', () => {
        Audio.playUiClick();
        finish();
      });
      choicesEl.appendChild(next);
      next.focus({ preventScroll: true });
    };

    // Where a choice takes the story. Not told when the choice keeps its consequences to itself.
    const getStoryNote = (ch) => {
      if (!ev.episodes || ev.episode === ev.episodes || ch.teaser === 'demerit') return '';
      const next = ev.episode + 1 === ev.episodes ? '最終話' : `第${ev.episode + 1}話`;
      if (ch.chain) return `🔗 ${next}へ続く`;
      if ((ch.outcomes || []).some((o) => o.chain)) return `🔗 うまくいけば${next}へ続く`;
      return ev.episode > 1 ? '■ この話はここで終わる' : '';
    };

    for (const ch of ev.choices) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'random-event-choice-btn';
      const storyNote = getStoryNote(ch);
      const demeritHtml =
        ch.noEffect || !ch.demeritText || ch.demeritText === 'なし'
          ? ''
          : `<div class="random-event-choice-demerit">▲ ${ch.demeritText}</div>`;
      btn.innerHTML = `
        <div class="random-event-choice-title">▶ ${ch.label}</div>
        <div class="random-event-choice-merit">◎ ${ch.meritText || '変化なし'}</div>
        ${demeritHtml}
        ${Engine.getEventChoiceWarnings(run, meta, ch).map((w) => `<div class="random-event-choice-warn">※ ${w}</div>`).join('')}
        ${storyNote ? `<div class="random-event-choice-story${storyNote.startsWith('🔗') ? ' is-more' : ''}">${storyNote}</div>` : ''}
      `;
      btn.addEventListener('click', () => {
        Audio.playUiClick();
        const res = Engine.applyRandomEventChoice(run, meta, ev.id, ch.id);
        if (!res || !res.ok) {
          finish();
          return;
        }
        if (res.newlyUnlocked && res.newlyUnlocked.length > 0) {
          Audio.playModuleUnlock();
        } else if (!res.noEffect && res.tone !== 'bad') {
          Audio.playCoin();
        }
        saveMeta();
        renderTopHud();
        // Only walking away has no result text: every other choice shows what came of it.
        if (res.resultText) showResult({ ...res, npcExpr: ch.npcExprAfter });
        else finish();
      });
      choicesEl.appendChild(btn);
    }

    $('random-event-modal').classList.add('is-open');
    guardDoubleTap($('random-event-modal'));
  }

  // Keys for the story, event and town map pages. True while any page is open, so that
  // Space / Enter never reach the stopwatch or the summary screen behind it.
  function handleStoryKeys(e) {
    const isOpen = (id) => $(id).classList.contains('is-open');
    const confirm = e.code === 'Space' || e.code === 'Enter';
    const press = (el) => {
      e.preventDefault();
      if (el && !el.disabled && el.offsetParent && !el.closest('.is-settling')) el.click();
    };
    const onButtonIn = (id) => document.activeElement.tagName === 'BUTTON' && $(id).contains(document.activeElement);

    if (isOpen('story-modal')) {
      if (e.code === 'Escape') press($('btn-story-skip'));
      else if (confirm && !onButtonIn('story-modal')) press($('btn-story-next'));
    } else if (isOpen('random-event-modal')) {
      const idx = ['Digit1', 'Digit2', 'Digit3', 'Digit4'].indexOf(e.code);
      if (idx >= 0) press($('random-event-choices').querySelectorAll('.random-event-choice-btn')[idx]);
    } else if (isOpen('town-map-modal')) {
      const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.code];
      if (step) {
        const pins = [...$('town-map-pins').children];
        const cur = pins.findIndex((p) => p.classList.contains('is-selected'));
        const pin = pins[(cur + step + pins.length) % pins.length];
        press(pin);
        pin.focus({ preventScroll: true });
      } else if (confirm && document.activeElement !== $('btn-town-map-skip')) {
        press($('town-map-panel').querySelector('.town-map-go'));
      }
    } else if (isOpen('story-archive-modal')) {
      if (e.code === 'Escape') press($('btn-close-story-archive'));
    } else {
      return Boolean(document.querySelector('.modal-backdrop.is-open'));
    }
    return true;
  }

  function needsCardIntro() {
    const { run, meta } = state;
    return (
      run.mode === 'normal' &&
      run.round === 1 &&
      run.eventsEnabled !== false &&
      Engine.areStoryEventsEnabled(meta) &&
      !(meta.story && meta.story.seenShatekiUnlock)
    );
  }

  // Natsume opens her shop, and the watch explains the cards.
  function playShatekiUnlockScene(onComplete = null) {
    const { meta } = state;
    if (!meta.story) meta.story = Engine.createDefaultStoryState();
    meta.story.seenShatekiUnlock = true;
    saveMeta();
    const su = Data.STORY_SCENES.shatekiUnlock;
    openStoryScene({
      kicker: su.kicker,
      title: su.title,
      lines: su.lines,
      sceneContext: { sceneType: 'shop_unlock' },
      onComplete,
    });
  }

  function playNormalStageScene(clearedStage, onComplete) {
    const { run, meta } = state;
    const wasSeen = Boolean(
      meta && meta.story && meta.story.seenNormalStages && meta.story.seenNormalStages[String(clearedStage)]
    );
    run.stageSceneShown = clearedStage;
    Engine.claimStageStoryReward(run, meta, clearedStage);
    saveMeta();
    renderTopHud();
    const scene = Engine.buildStageIntermissionScene(run, meta, clearedStage, { firstTimeStage: !wasSeen });
    openStoryScene({
      kicker: scene && scene.kicker,
      title: scene && scene.title,
      lines: (scene && scene.lines) || [],
      sceneContext: {
        sceneType: 'intermission',
        isUra: false,
        stageNum: clearedStage,
        season: scene && scene.season,
        timeOfDay: scene && scene.timeOfDay,
      },
      canAutoSkip: wasSeen,
      onComplete,
    });
  }

  function transitionToNextStageWithStory() {
    const run = state.run;
    const meta = state.meta;
    if (!run) return;
    const clearedStage = run.round || 1;
    const goNextRound = () => {
      if (!state.run) return;
      switchScreen('play');
      prepareRound(clearedStage + 1, false, { resetStage: true });
    };
    if (run.eventsEnabled === false || !Engine.areStoryEventsEnabled(meta)) {
      goNextRound();
      return;
    }
    const openIntermissionThenNext = () => {
      openIntermissionMap(goNextRound);
    };

    if (run.mode === 'normal' && clearedStage >= 1 && clearedStage <= 9) {
      // Already told before the first card choice.
      if (run.stageSceneShown === clearedStage) openIntermissionThenNext();
      else playNormalStageScene(clearedStage, openIntermissionThenNext);
      return;
    }

    if (run.mode === 'ura' && clearedStage >= 1 && clearedStage <= 9) {
      const wasSeen = Boolean(
        meta && meta.story && meta.story.seenUraStages && meta.story.seenUraStages[String(clearedStage)]
      );
      const scene = Engine.buildStageIntermissionScene(run, meta, clearedStage, { firstTimeStage: !wasSeen });
      if (scene && Array.isArray(scene.lines) && scene.lines.length > 0) {
        if (meta && meta.story) {
          meta.story.seenUraStages[String(clearedStage)] = true;
          saveMeta();
        }
        openStoryScene({
          kicker: scene.kicker,
          title: scene.title,
          lines: scene.lines,
          rewardText: null,
          sceneContext: {
            sceneType: 'intermission',
            isUra: true,
            stageNum: clearedStage,
            season: scene.season,
            timeOfDay: scene.timeOfDay,
          },
          canAutoSkip: wasSeen,
          onComplete: openIntermissionThenNext,
        });
        return;
      }
      openIntermissionThenNext();
      return;
    }

    goNextRound();
  }

  function openStoryArchiveModal() {
    const meta = state.meta;
    const st = (meta && meta.story) || {};
    const scenes = Data.STORY_SCENES || {};
    const entries = [];

    if (scenes.opening) {
      entries.push({
        unlocked: Boolean(st.seenOpening),
        label: 'プロローグ：ネコババ時計と悪魔の賭け',
        play: () => openStoryScene({ kicker: scenes.opening.kicker, title: scenes.opening.title, lines: scenes.opening.lines }),
      });
    }
    if (scenes.shatekiUnlock) {
      entries.push({
        unlocked: Boolean(st.seenShatekiUnlock || Engine.isShatekiShopUnlocked(meta)),
        label: '射的場解放：べ、別にアンタのためじゃないし！',
        play: () => openStoryScene({ kicker: scenes.shatekiUnlock.kicker, title: scenes.shatekiUnlock.title, lines: scenes.shatekiUnlock.lines }),
      });
    }
    for (let s = 1; s <= 10; s++) {
      const sc = scenes.normalStages && scenes.normalStages[s];
      if (!sc) continue;
      entries.push({
        unlocked: Boolean((st.seenNormalStages && st.seenNormalStages[String(s)]) || (meta.bestStreak || 0) >= s),
        label: `表STAGE ${s}：${sc.title}`,
        play: () => openStoryScene({ kicker: sc.kicker, title: sc.title, lines: sc.lines }),
      });
    }
    for (const us of [2, 5, 8]) {
      const sc = scenes.uraStages && scenes.uraStages[us];
      if (!sc) continue;
      entries.push({
        unlocked: Boolean((st.seenUraStages && st.seenUraStages[String(us)]) || (meta.uraBestStage || 0) >= us),
        label: `裏STAGE ${us}：${sc.title}`,
        play: () => openStoryScene({ kicker: sc.kicker, title: sc.title, lines: sc.lines }),
      });
    }
    const ends = scenes.endings || {};
    if (ends.good) {
      entries.push({
        unlocked: Boolean(st.seenEndings && st.seenEndings.good),
        label: '🌟 グッドエンド：零秒の封印と夜明け',
        play: () => {
          const ep = (ends.good.epilogues && ends.good.epilogues.solo) || { lines: [] };
          openStoryScene({ kicker: ends.good.kicker, title: ends.good.title, lines: [...ends.good.baseLines, ...ep.lines] });
        },
      });
      for (const cid of ['natsume', 'rokka', 'shion']) {
        if (!Engine.isStoryCharacterUnlocked(meta, cid)) continue;
        const cDef = Data.STORY_CHARACTERS && Data.STORY_CHARACTERS[cid];
        const ep = ends.good.epilogues && ends.good.epilogues[cid];
        if (!cDef || !ep) continue;
        entries.push({
          unlocked: Boolean(st.seenEndings && st.seenEndings[`good_${cid}`]),
          label: `💞 グッドエンド後日談（${cDef.name}）：${ep.title}`,
          play: () =>
            openStoryScene({
              kicker: ends.good.kicker,
              title: `${ends.good.title} 〜${ep.title}〜`,
              lines: [...ends.good.baseLines, ...ep.lines],
            }),
        });
      }
    }
    if (ends.bad_early) {
      entries.push({
        unlocked: Boolean(st.seenEndings && st.seenEndings.bad_early),
        label: '⏪ 早押しバッドエンド：急ぎすぎた秒針と、次の持ち主',
        play: () => openStoryScene({ kicker: ends.bad_early.kicker, title: ends.bad_early.title, lines: ends.bad_early.lines }),
      });
    }
    if (ends.bad_late) {
      entries.push({
        unlocked: Boolean(st.seenEndings && st.seenEndings.bad_late),
        label: '⏩ 遅押しバッドエンド：美しき時計廃人',
        play: () => openStoryScene({ kicker: ends.bad_late.kicker, title: ends.bad_late.title, lines: ends.bad_late.lines }),
      });
    }
    if (ends.reconcile) {
      entries.push({
        unlocked: Boolean(st.seenEndings && st.seenEndings.reconcile),
        label: '🤝 時計との和解',
        play: () => openStoryScene({ kicker: ends.reconcile.kicker, title: ends.reconcile.title, lines: ends.reconcile.lines }),
      });
    }

    const listEl = $('story-archive-list');
    listEl.innerHTML = '';

    // Character Portrait & Outfit Wardrobe Viewer (strictly respecting hidden-until-unlocked characters!)
    const unlockedGalleryChars = ['jin', 'natsume', 'rokka', 'shion', 'watch'].filter((cid) =>
      Engine.isStoryCharacterUnlocked(meta, cid)
    );
    if (unlockedGalleryChars.length > 0) {
      if (!state.wardrobePreview || !unlockedGalleryChars.includes(state.wardrobePreview.charId)) {
        state.wardrobePreview = { charId: 'natsume', expr: 'normal', outfit: null };
      }
      const wp = state.wardrobePreview;
      const cDef = Data.STORY_CHARACTERS[wp.charId] || Data.STORY_CHARACTERS.jin;
      const outfitChoices = Engine.getAvailableCharacterOutfits
        ? Engine.getAvailableCharacterOutfits(meta, wp.charId, { includeAuto: wp.charId !== 'watch' })
        : [{ id: 'default', label: '通常' }];
      const curPref =
        wp.charId === 'watch'
          ? wp.outfit || 'default'
          : Engine.getCharacterOutfitPref
            ? Engine.getCharacterOutfitPref(meta, wp.charId)
            : 'auto';
      const activeViewOutfit =
        wp.outfit && cDef.outfits && cDef.outfits[wp.outfit]
          ? wp.outfit
          : curPref !== 'auto'
            ? curPref
            : undefined;
      const exprKeys = Object.keys((cDef && cDef.portraits) || { normal: '' }).filter((ek) => {
        if (wp.charId !== 'watch') return true;
        if (ek === 'shattered' && !outfitChoices.some((o) => o.id === 'shattered')) return false;
        if (ek === 'sealed' && !outfitChoices.some((o) => o.id === 'sealed')) return false;
        return true;
      });
      if (!exprKeys.includes(wp.expr)) wp.expr = exprKeys[0] || 'normal';
      const pRes = resolveStoryPortrait(
        { speaker: wp.charId, expr: wp.expr, ...(activeViewOutfit ? { outfit: activeViewOutfit } : {}) },
        { sceneType: 'hangout' }
      );

      const wardCard = document.createElement('div');
      wardCard.className = 'story-wardrobe-card';
      wardCard.innerHTML = `
        <div class="story-wardrobe-tabs"></div>
        <div class="story-wardrobe-body">
          <div class="story-portrait-box story-wardrobe-portrait" style="border-color:${cDef.color};">
            <img class="px-sprite story-portrait-img" src="${pRes.src}" alt="${cDef.name}" />
          </div>
          <div class="story-wardrobe-controls">
            <div class="story-wardrobe-name" style="color:${cDef.color};">${cDef.name} <span class="story-wardrobe-role">${cDef.role}</span></div>
            <div class="story-wardrobe-row" data-row="outfits"></div>
            <div class="story-wardrobe-row" data-row="exprs"></div>
          </div>
        </div>
      `;
      const tabsEl = wardCard.querySelector('.story-wardrobe-tabs');
      for (const cid of unlockedGalleryChars) {
        const cd = Data.STORY_CHARACTERS[cid];
        const tBtn = document.createElement('button');
        tBtn.type = 'button';
        tBtn.className = `rates-btn story-wardrobe-tab${cid === wp.charId ? ' is-active' : ''}`;
        if (cid === wp.charId) tBtn.style.borderColor = cd.color;
        tBtn.textContent = cd.name;
        tBtn.addEventListener('click', () => {
          Audio.playUiClick();
          state.wardrobePreview = { charId: cid, expr: 'normal', outfit: null };
          openStoryArchiveModal();
        });
        tabsEl.appendChild(tBtn);
      }

      const outfitsRow = wardCard.querySelector('[data-row="outfits"]');
      for (const oc of outfitChoices) {
        const isSel =
          wp.charId === 'watch'
            ? (wp.outfit || 'default') === oc.id
            : wp.outfit
              ? wp.outfit === oc.id
              : curPref === oc.id;
        const oBtn = document.createElement('button');
        oBtn.type = 'button';
        oBtn.className = `rates-btn story-wardrobe-chip${isSel ? ' is-active' : ''}`;
        oBtn.textContent = oc.id === 'auto' ? '👗 自動' : oc.label;
        oBtn.addEventListener('click', () => {
          Audio.playUiClick();
          if (wp.charId !== 'watch' && Engine.setCharacterOutfitPref) {
            Engine.setCharacterOutfitPref(meta, wp.charId, oc.id);
            saveMeta();
            wp.outfit = oc.id === 'auto' ? null : oc.id;
          } else {
            wp.outfit = oc.id;
          }
          openStoryArchiveModal();
        });
        outfitsRow.appendChild(oBtn);
      }

      const exprsRow = wardCard.querySelector('[data-row="exprs"]');
      const exprLabels = (cDef && cDef.exprLabels) || {};
      for (const ek of exprKeys) {
        const eBtn = document.createElement('button');
        eBtn.type = 'button';
        eBtn.className = `rates-btn story-wardrobe-chip${wp.expr === ek ? ' is-active' : ''}`;
        eBtn.textContent = exprLabels[ek] || ek;
        eBtn.addEventListener('click', () => {
          Audio.playUiClick();
          wp.expr = ek;
          openStoryArchiveModal();
        });
        exprsRow.appendChild(eBtn);
      }

      listEl.appendChild(wardCard);
    }

    for (const item of entries) {
      const row = document.createElement('div');
      row.className = `story-archive-item${item.unlocked ? '' : ' is-locked'}`;
      row.innerHTML = `
        <span>${item.unlocked ? item.label : '🔒 未到達チャプター'}</span>
        <button class="rates-btn" type="button" ${item.unlocked ? '' : 'disabled'}>${item.unlocked ? '▶ 再生' : '未解放'}</button>
      `;
      if (item.unlocked) {
        row.querySelector('button').addEventListener('click', () => {
          $('story-archive-modal').classList.remove('is-open');
          item.play();
        });
      }
      listEl.appendChild(row);
    }
    $('story-archive-modal').classList.add('is-open');
  }

  // ==================== SAVE DATA BACKUP & DEMO->FULL CARRY-OVER MODAL ====================
  function openSaveTransferModal() {
    if (state.debugMode) {
      showToast('⚠️ debug mode 中は引き継ぎコードを発行できません（通常モードに戻してください）');
      return;
    }
    const exportEl = $('save-export-code');
    const importEl = $('save-import-code');
    if (exportEl) exportEl.value = Engine.exportSaveCode(state.meta);
    if (importEl) importEl.value = '';
    $('save-transfer-modal').classList.add('is-open');
  }

  function closeSaveTransferModal() {
    $('save-transfer-modal').classList.remove('is-open');
  }

  function copySaveExportCode() {
    const exportEl = $('save-export-code');
    if (!exportEl) return;
    const code = exportEl.value || Engine.exportSaveCode(state.meta);
    exportEl.value = code;
    exportEl.focus();
    exportEl.select();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(code).then(
        () => showToast('📋 引き継ぎコードをクリップボードにコピーしました！'),
        () => showToast('📋 コードを選択しました（コピーして保存してください）')
      );
    } else {
      try {
        document.execCommand('copy');
        showToast('📋 引き継ぎコードをコピーしました！');
      } catch (_) {
        showToast('📋 コードを選択しました（手動でコピーしてください）');
      }
    }
    Audio.playUiClick();
  }

  function applyImportedSaveCode() {
    if (state.debugMode) {
      showToast('⚠️ debug mode を解除してから読み込んでください');
      return;
    }
    const importEl = $('save-import-code');
    const res = Engine.importSaveCode(importEl ? importEl.value : '');
    if (!res.ok) {
      Audio.playUiClick();
      showToast(`⚠️ ${res.message || '引き継ぎコードが無効です'}`);
      return;
    }
    stopCloneCompanyTicker();
    stopBombCooldownTicker();
    stopBombArenaTicker();
    cancelStopwatchLoop();
    state.meta = res.meta;
    if (Engine.isDemoEdition() && state.meta.selectedMode === 'ura') {
      Engine.setSelectedMode(state.meta, 'normal');
    }
    saveMeta();
    Audio.playModuleUnlock();
    closeSaveTransferModal();
    $('stats-modal').classList.remove('is-open');
    renderTopHud();
    if (state.screen === 'title') renderTitleScreen();
    else if (state.screen === 'deck') renderBoxScreen();
    else if (state.screen === 'shateki') renderShatekiUi();
    else if (state.screen === 'clone-co') renderCloneCompanyView();
    showToast('✨ セーブデータの引き継ぎ・復元が完了しました！');
  }

  // ==================== MISS & TIMING ANALYTICS MODAL ====================
  function disarmDeleteSave() {
    state.deleteSaveArmed = false;
    clearTimeout(state.deleteSaveTimer);
    state.deleteSaveTimer = null;
    const btn = $('btn-delete-save');
    if (btn) {
      btn.classList.remove('is-armed');
      btn.textContent = '⚠️ データ削除';
    }
  }

  function handleDeleteSaveClick() {
    const btn = $('btn-delete-save');
    if (!state.deleteSaveArmed) {
      state.deleteSaveArmed = true;
      Audio.playUiClick();
      if (btn) {
        btn.classList.add('is-armed');
        btn.textContent = '⚠️ もう一度押すと削除';
      }
      showToast('⚠️ もう一度押すと全セーブデータ（カード・PT・実績・キャップ）が完全削除されます！');
      clearTimeout(state.deleteSaveTimer);
      state.deleteSaveTimer = setTimeout(disarmDeleteSave, 5000);
      return;
    }

    disarmDeleteSave();
    cancelStopwatchLoop();
    closeSwapModal();
    closeCloseupModal();
    $('stage-choice-modal').classList.remove('is-open');
    $('owned-modal').classList.remove('is-open');
    $('stats-modal').classList.remove('is-open');

    try {
      for (const k of [META_KEY, DEBUG_MODE_KEY, DEBUG_META_KEY, 'chrono_streak_meta_v4', 'chrono_streak_meta_v3', 'chrono_streak_meta_v2']) {
        localStorage.removeItem(k);
      }
    } catch (_) {}

    state.debugMode = false;
    state.meta = Engine.createDefaultMeta();
    state.run = null;
    state.roundConfig = null;
    state.phase = 'ready';
    state.lastShatekiPrize = null;
    state.charmSynthMode = false;
    state.charmSynthSelection = [];
    state.forgerSelectedIds = [];
    state.shatekiShotCount = 1;
    setBuffDrawerOpen(false);
    saveMeta();
    Audio.playUiClick();
    switchScreen('title');
    renderTopHud();
    renderTitleScreen();
    showToast('⚠️ 全セーブデータを完全削除し、初期化しました');
  }

  function openStatsModal() {
    disarmDeleteSave();
    renderStatsModal();
    $('stats-modal').classList.add('is-open');
  }

  function renderStatsModal() {
    const s = Engine.summarizeAnalytics(state.meta);
    const signedStr = s.totalAttempts > 0 ? `${s.avgSignedDelta >= 0 ? '+' : ''}${s.avgSignedDelta.toFixed(2)}s` : '--';

    $('stats-kpi-grid').innerHTML = `
      <div class="stats-kpi-cell">
        <span class="stats-kpi-label">累計試行</span>
        <span class="stats-kpi-val">${s.totalAttempts}回</span>
      </div>
      <div class="stats-kpi-cell">
        <span class="stats-kpi-label">成功率</span>
        <span class="stats-kpi-val" style="color:var(--mint);">${s.totalAttempts > 0 ? `${s.clearRatePct}%` : '--'}</span>
      </div>
      <div class="stats-kpi-cell">
        <span class="stats-kpi-label">平均ズレ</span>
        <span class="stats-kpi-val" style="color:${s.biasColor};">${signedStr}</span>
      </div>
      <div class="stats-kpi-cell">
        <span class="stats-kpi-label">押し方傾向</span>
        <span class="stats-kpi-val" style="color:${s.biasColor};font-size:11px;">${s.biasLabel}</span>
      </div>
    `;

    $('stats-miss-total').textContent = `累計 ${s.totalMisses}ミス`;
    const missBar = $('stats-miss-bar');
    if (s.totalMisses === 0) {
      missBar.innerHTML = `<div class="stats-bar-seg" style="width:100%;background:rgba(255,255,255,0.08);"></div>`;
    } else {
      missBar.innerHTML = `
        <div class="stats-bar-seg stats-bar-seg--early" style="width:${s.earlyMissPct}%;"></div>
        <div class="stats-bar-seg stats-bar-seg--late" style="width:${s.lateMissPct}%;"></div>
        <div class="stats-bar-seg stats-bar-seg--timeout" style="width:${s.timeoutMissPct}%;"></div>
      `;
    }

    $('stats-miss-legend').innerHTML = `
      <span class="stats-leg-item"><i class="stats-leg-dot" style="background:#38bdf8;"></i>⏪早押し <strong>${s.earlyMisses}</strong>(${s.earlyMissPct}%)</span>
      <span class="stats-leg-item"><i class="stats-leg-dot" style="background:#fb7185;"></i>⏩遅押し <strong>${s.lateMisses}</strong>(${s.lateMissPct}%)</span>
      <span class="stats-leg-item"><i class="stats-leg-dot" style="background:#ffb800;"></i>⌛時間切れ <strong>${s.timeoutMisses}</strong>(${s.timeoutMissPct}%)</span>
    `;

    $('stats-phase-list').innerHTML = s.phaseRows
      .map(
        (r) => `<div class="stats-mini-row">
          <span>${r.label}</span>
          <span class="stats-mini-val" style="color:${r.misses > 0 ? '#fda4af' : '#94a3b8'};">${
            r.attempts > 0 ? `${r.misses}/${r.attempts} (${r.missRatePct}%)` : '--'
          }</span>
        </div>`
      )
      .join('');

    $('stats-duration-list').innerHTML = s.durationRows
      .map((r) => {
        const dStr = `${r.avgDelta >= 0 ? '+' : ''}${r.avgDelta.toFixed(2)}s`;
        const col = r.avgDelta <= -0.04 ? '#38bdf8' : r.avgDelta >= 0.04 ? '#fb7185' : '#00e68a';
        return `<div class="stats-mini-row">
          <span>${r.label}</span>
          <span class="stats-mini-val">${
            r.attempts > 0
              ? `<span style="color:${col};">${dStr}</span> <span style="color:#fda4af;">(${r.misses}ミス)</span>`
              : '--'
          }</span>
        </div>`;
      })
      .join('');

    const track = $('stats-scatter-track');
    const dotsHtml = s.recentAttempts
      .map((a, idx) => {
        const val = a.timedOut ? 0.8 : a.rawDelta;
        const pct = Engine.clamp(50 + (val / 0.8) * 48, 3, 97);
        const yPct = 26 + (idx % 3) * 24;
        const cls = a.success ? 'stats-scatter-dot--ok' : 'stats-scatter-dot--miss';
        const tip = `S${a.round}: ${a.timedOut ? '時間切れ' : `${val >= 0 ? '+' : ''}${val.toFixed(2)}s`} (${a.success ? '成功' : 'ミス'})`;
        return `<span class="stats-scatter-dot ${cls}" style="left:${pct.toFixed(1)}%;top:${yPct}%;" title="${tip}"></span>`;
      })
      .join('');
    track.innerHTML = `<div class="stats-scatter-center"></div>${dotsHtml}`;

    $('stats-advice-box').textContent = `💡 ${s.advice}`;
  }

  // ==================== INPUT WIRING ====================
  function updateMuteButton() {
    $('btn-mute').innerHTML = uiIconHtml(Audio.muted ? 'ui_sound_off' : 'ui_sound_on', 'px-ui-icon px-ui-icon--btn');
  }

  function bindEvents() {
    bindHudTooltips();

    // Unlock Web Audio cleanly on first user gesture so Title pocket-watch "チック・タック" begins naturally
    const unlockAudioOnce = () => {
      Audio.unlock();
    };
    window.addEventListener('pointerdown', unlockAudioOnce, { passive: true });
    window.addEventListener('touchstart', unlockAudioOnce, { passive: true });
    window.addEventListener('keydown', unlockAudioOnce, { passive: true });

    // Record last tapped card element & rect so closeup modal can perform a physical flip-and-pickup entrance!
    document.addEventListener(
      'pointerdown',
      (e) => {
        const hit =
          e.target && e.target.closest
            ? e.target.closest('.card-3d, .starter-slot, .part-chip, .shateki-reward-item, .cc-forger-pick-row, .swap-item')
            : null;
        if (hit && !hit.closest('#closeup-modal')) {
          state.lastTappedCardEl = hit;
          try {
            state.lastTappedCardRect = hit.getBoundingClientRect();
          } catch (_) {
            state.lastTappedCardRect = null;
          }
        }
      },
      true
    );

    // Universal tactile mechanical click for all normal UI buttons (debounced 35ms inside Audio.playUiClick)
    const NON_CLICK_BUTTON_IDS = new Set([
      'btn-trigger',
      'btn-daily-stop',
      'btn-crown-center',
      'btn-crown-left',
      'btn-crown-right',
      'btn-peek',
      'btn-slowmo',
      'btn-bomb-throw',
      'btn-mode-ura',
      'btn-mute',
      'btn-vs-reroll',
      'btn-deck-prev',
      'btn-deck-next',
      'btn-deck-auto',
      'btn-deck-clear',
    ]);
    document.addEventListener(
      'click',
      (e) => {
        const btn = e.target && e.target.closest ? e.target.closest('button') : null;
        if (!btn || btn.disabled) return;
        if (btn.id && NON_CLICK_BUTTON_IDS.has(btn.id)) return;
        if (btn.dataset && btn.dataset.cardSfx === '1') return;
        if (btn.classList && btn.classList.contains('deck-tab')) return;
        Audio.playUiClick();
      },
      true
    );

    $('btn-start-run').addEventListener('click', startNewRun);

    const dailyUi = Daily.mount({
      getMeta: () => state.meta,
      save: saveMeta,
      audio: Audio,
      fx: FX,
      toast: showToast,
      grantPt: (pt) => {
        grantPermanentPt(pt);
        renderTopHud();
      },
      close: () => switchScreen('title'),
      shareUrl: () => {
        const links = Engine.getBuildConfig().storeLinks || {};
        return links.steam || links.itch || links.booth || '';
      },
    });
    $('btn-title-daily').addEventListener('click', () => {
      switchScreen('daily');
      dailyUi.open();
    });

    const eventsToggleBtn = $('btn-title-events-toggle');
    if (eventsToggleBtn) {
      eventsToggleBtn.addEventListener('click', () => {
        Audio.playUiClick();
        const nextOn = !Engine.areStoryEventsEnabled(state.meta);
        Engine.setStoryEventsEnabled(state.meta, nextOn);
        saveMeta();
        renderTitleScreen();
        showToast(nextOn ? 'イベント ON' : 'イベント OFF（バフ無効）');
      });
    }

    $('btn-mode-normal').addEventListener('click', () => {
      Audio.playUiClick();
      cancelTitleUraShatter();
      Engine.setSelectedMode(state.meta, 'normal');
      saveMeta();
      renderTitleScreen();
      triggerWatchDropSwing('title', { light: false });
    });
    $('btn-mode-ura').addEventListener('click', () => {
      if (!Engine.isUraUnlocked(state.meta)) return;
      Engine.setSelectedMode(state.meta, 'ura');
      saveMeta();
      renderTitleScreen({ deferShatter: true });
      triggerTitleUraShatter({ silent: false });
    });
    $('btn-unlock-gem-slot').addEventListener('click', () => {
      const res = Engine.unlockGemSlot(state.meta);
      if (!res.ok) {
        Audio.playUiClick();
        showToast(res.message || 'スロットを開けられません');
        return;
      }
      Audio.playModuleUnlock();
      saveMeta();
      showToast(`💎 ジェムスロット ${res.slots}枠目を開孔！（-${res.costPaid}PT）`);
      renderBoxScreen();
    });
    $('btn-shateki-forced-next').addEventListener('click', handleForcedShatekiNext);

    $('btn-open-shateki').addEventListener('click', () => {
      Audio.playUiClick();
      openShateki('meta');
    });
    $('btn-summary-shateki').addEventListener('click', () => {
      Audio.playUiClick();
      openShateki('meta');
    });
    $('btn-deck-to-shateki').addEventListener('click', () => {
      Audio.playUiClick();
      openShateki('meta');
    });
    $('btn-play-shateki-peek').addEventListener('click', () => {
      if (state.phase !== 'ready' || !state.run) return;
      Audio.playUiClick();
      openShateki('run');
    });
    $('btn-stage-shateki').addEventListener('click', () => {
      if (state.phase !== 'ready' || !state.run) return;
      Audio.playUiClick();
      openShateki('run');
    });
    $('btn-stage-advance').addEventListener('click', () => {
      Audio.playUiClick();
      advanceClearedStage();
    });
    $('btn-shateki-run-slots').addEventListener('click', () => {
      Audio.playUiClick();
      openOwnedModal();
    });
    $('btn-shateki-to-deck').addEventListener('click', () => {
      Audio.playUiClick();
      if (state.shatekiSessionLoot.length > 0 || state.shatekiSessionDuds > 0) {
        openShatekiRewardModal('deck');
        return;
      }
      state.boxMode = 'loadout';
      state.invTab = state.lastShatekiPrize && state.lastShatekiPrize.kind === 'charm' ? 'caps' : 'cards';
      state.deckTab = Engine.getTotalStockCount(state.meta) > 0 ? 'stock' : 'all';
      state.deckPage = 0;
      state.charmPage = 0;
      switchScreen('deck');
    });
    $('btn-shateki-back').addEventListener('click', () => {
      Audio.playUiClick();
      if (state.shatekiSessionLoot.length > 0 || state.shatekiSessionDuds > 0) {
        openShatekiRewardModal('back');
        return;
      }
      const back = state.shatekiMode === 'run' && state.run && state.phase !== 'over' ? 'play' : 'title';
      switchScreen(back);
      if (back === 'play') renderPlayUi(true);
    });
    $('btn-shateki-open-rewards').addEventListener('click', () => {
      Audio.playUiClick();
      openShatekiRewardModal(null);
    });
    $('btn-close-shateki-reward').addEventListener('click', () => {
      Audio.playUiClick();
      closeShatekiRewardModal(state.shatekiRewardExitDest === 'ura_next');
    });
    $('btn-shateki-reward-ok').addEventListener('click', () => {
      Audio.playUiClick();
      closeShatekiRewardModal(true);
    });
    $('shateki-reward-modal').addEventListener('click', (e) => {
      if (e.target === $('shateki-reward-modal')) {
        closeShatekiRewardModal(state.shatekiRewardExitDest === 'ura_next');
      }
    });

    $('btn-spread-1').addEventListener('click', () => selectShatekiSpread(1));
    $('btn-spread-3').addEventListener('click', () => selectShatekiSpread(3));
    $('btn-spread-5').addEventListener('click', () => selectShatekiSpread(5));
    $('btn-spread-10').addEventListener('click', () => selectShatekiSpread(10));
    $('btn-shateki-bomb').addEventListener('click', toggleShatekiBombMode);
    $('btn-redeem-ticket').addEventListener('click', handleRedeemTicket);
    $('btn-refresh-shelves').addEventListener('click', handleRefreshShelves);
    $('btn-shateki-quick-equip').addEventListener('click', handleShatekiQuickEquip);
    $('shateki-last-prize').addEventListener('click', () => {
      const last = state.lastShatekiPrize;
      if (!last) return;
      if (last.kind === 'dud') {
        showToast(last.clue ? `📝 ハズレ板の落書き「${last.clue.text}」` : '✕ ハズレ的… 別の的を狙おう！');
      } else if (last.kind === 'demerit') {
        showToast(`${last.curse.icon} ${last.curse.name}：${last.curse.desc(last.newLv)}`);
      } else if (last.kind === 'charm' || last.kind === 'instant_charm') {
        openCharmCloseup(last.charm, { showBoxActions: false });
      } else if (last.part) {
        openCardCloseup(last.part, { lv: last.newLv || 1, displayLv: last.newLv || 1, showDeckAction: false });
      }
    });
    $('closeup-modal').addEventListener('click', (e) => {
      if (e.target === $('closeup-modal')) closeCloseupModal();
    });

    document.querySelectorAll('#box-mode-switch .box-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        Audio.playUiClick();
        state.boxMode = btn.dataset.box;
        renderBoxScreen();
      });
    });

    document.querySelectorAll('.inv-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        Audio.playUiClick();
        state.invTab = btn.dataset.inv;
        renderBoxScreen();
      });
    });

    $('btn-open-clone-tab').addEventListener('click', () => {
      Audio.playUiClick();
      openCloneCompanyScreen({ tab: 'factory', returnScreen: 'deck' });
    });
    const btnTitleClone = $('btn-title-clone-co');
    if (btnTitleClone) {
      btnTitleClone.addEventListener('click', () => {
        Audio.playUiClick();
        openCloneCompanyScreen({ tab: 'factory', returnScreen: 'title' });
      });
    }
    const btnTitleBomb = $('btn-title-bomb');
    if (btnTitleBomb) {
      btnTitleBomb.addEventListener('click', () => openBombArenaScreen('title'));
    }
    const btnCcBack = $('btn-clone-co-back');
    if (btnCcBack) {
      btnCcBack.addEventListener('click', () => {
        Audio.playUiClick();
        const dest = state.cloneCoReturnScreen || 'deck';
        switchScreen(dest);
        if (dest === 'deck') renderBoxScreen();
      });
    }
    document.querySelectorAll('#cc-mode-switch [data-cc-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        Audio.playUiClick();
        const t = btn.dataset.ccTab;
        if (t === 'forger' && !Engine.isForgerUnlocked(state.meta)) return;
        state.cloneCoTab = t === 'forger' ? 'forger' : t === 'research' ? 'research' : 'factory';
        renderCloneCompanyView();
      });
    });
    const btnForgerClear = $('btn-cc-forger-clear');
    if (btnForgerClear) {
      btnForgerClear.addEventListener('click', () => {
        state.forgerSelectedIds = [];
        renderCloneForgerView();
      });
    }
    const btnForgerRun = $('btn-cc-forger-run');
    if (btnForgerRun) {
      btnForgerRun.addEventListener('click', () => {
        const res = Engine.forgeChimeraCard(state.meta, state.forgerSelectedIds, { nowMs: Date.now() });
        if (!res.ok) {
          showToast(res.message || '偽造カードを作成できません');
          return;
        }
        state.forgerSelectedIds = [];
        saveMeta();
        Audio.playCardFlip(res.card.rarity);
        const rar = Data.RARITY[res.card.rarity];
        FX.burst(window.innerWidth * 0.5, window.innerHeight * 0.45, rar.color, 34, 300);
        renderTopHud();
        renderCloneCompanyView();
        showToast(`🧪 [${res.card.rarity}] ${res.card.name}`);
        openCardCloseup(res.card, { lv: 1, displayLv: 1, showDeckAction: true });
      });
    }
    const btnTreeUp = $('btn-cc-tree-upgrade');
    if (btnTreeUp) {
      btnTreeUp.addEventListener('click', () => {
        const sel = state.selectedResearchNode;
        if (!sel) return;
        const res = Engine.upgradeCloneResearch(state.meta, sel.key, Date.now());
        if (!res.ok) {
          Audio.playUiClick();
          showToast(res.message || '研究できません');
          return;
        }
        Audio.playModuleUnlock();
        announceCloneCompanyEvents(res.tickRes, { quiet: true });
        saveMeta();
        const unit = res.currency === 'rp' ? 'RP' : 'PT';
        showToast(
          sel.key === 'forger' && res.newLevel === 1
            ? `🧪 偽造ミキサー解放！上の「偽造ミキサー」タブからカードを混ぜて偽造カードを作れます！（-♻${res.costPaid.toLocaleString()}RP）`
            : `🔬 ${res.def.icon} ${res.def.name} Lv.${res.newLevel} 達成！（-${res.costPaid.toLocaleString()}${unit}）`
        );
        if (res.newLevel < res.maxLv) {
          state.selectedResearchNode = { key: sel.key, level: res.newLevel + 1 };
        }
        renderTopHud();
        renderCloneCompanyView();
      });
    }
    $('btn-story-next').addEventListener('click', () => {
      advanceStoryScene();
    });
    $('btn-story-skip').addEventListener('click', () => {
      closeStoryScene();
    });
    $('btn-story-autoskip').addEventListener('click', () => {
      if (!state.meta.story) {
        state.meta.story = {
          eventsEnabled: Engine.areStoryEventsEnabled(state.meta),
          seenOpening: false,
          seenShatekiUnlock: false,
          seenNormalStages: {},
          seenUraStages: {},
          seenEndings: {},
          affection: { natsume: 0, rokka: 0, shion: 0 },
          recentEventIds: [],
          autoSkipSeen: false,
        };
      }
      state.meta.story.autoSkipSeen = !state.meta.story.autoSkipSeen;
      saveMeta();
      renderActiveStoryLine();
      showToast(`📖 既読ストーリーの自動スキップを ${state.meta.story.autoSkipSeen ? 'ON' : 'OFF'} にしました`);
    });
    $('btn-open-story-log').addEventListener('click', () => {
      openStoryArchiveModal();
    });
    $('btn-close-story-archive').addEventListener('click', () => {
      $('story-archive-modal').classList.remove('is-open');
    });
    $('story-archive-modal').addEventListener('click', (e) => {
      if (e.target === $('story-archive-modal')) {
        $('story-archive-modal').classList.remove('is-open');
      }
    });
    const btnBombBack = $('btn-bomb-back');
    if (btnBombBack) {
      btnBombBack.addEventListener('click', () => {
        Audio.playUiClick();
        const dest = state.bombReturnScreen || 'shateki';
        if (dest === 'shateki') openShateki('meta');
        else switchScreen(dest);
      });
    }
    const btnBombShuffle = $('btn-bomb-shuffle');
    if (btnBombShuffle) {
      btnBombShuffle.addEventListener('click', () => {
        const res = Engine.refreshMetaShatekiShelf(state.meta);
        if (!res.ok) {
          Audio.playUiClick();
          showToast(res.message || 'PTが足りません');
          return;
        }
        Audio.playUiClick();
        saveMeta();
        if (BombArena) BombArena.populateRing(state.meta, { includeCharms: true });
        renderTopHud();
        renderBombArenaUi();
        showToast(res.free || res.costPaid === 0 ? '🔄 360°棚を無料シャッフル！' : `🔄 360°棚をシャッフル！（-${res.costPaid}PT）`);
      });
    }
    const sliderAng = $('bomb-slider-angle');
    const sliderDist = $('bomb-slider-dist');
    const onSliderChange = () => {
      if (!BombArena || !sliderAng || !sliderDist) return;
      BombArena.setAimByPolar(Number(sliderAng.value), Number(sliderDist.value));
    };
    if (sliderAng) sliderAng.addEventListener('input', onSliderChange);
    if (sliderDist) sliderDist.addEventListener('input', onSliderChange);
    const btnBombThrow = $('btn-bomb-throw');
    if (btnBombThrow) {
      btnBombThrow.addEventListener('click', () => {
        if (BombArena) BombArena.throwBomb();
      });
    }
    window.addEventListener('resize', () => {
      if (state.screen === 'clone-co' && state.cloneCoTab === 'factory') {
        requestAnimationFrame(drawCloneNodeWires);
      }
    });

    const titleDebugC = $('title-debug-c');
    if (titleDebugC) {
      titleDebugC.addEventListener('click', () => {
        if (!Engine.isDebugAllowed()) return;
        const now = Date.now();
        state.debugTapTimes = (state.debugTapTimes || []).filter((t) => now - t <= 900);
        state.debugTapTimes.push(now);
        if (state.debugTapTimes.length >= 3) {
          state.debugTapTimes = [];
          toggleDebugMode();
        }
      });
    }
    document.querySelectorAll('#cc-auto-pt-pills .cc-pill-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        Audio.playUiClick();
        const res = Engine.setCloneAutoSettings(state.meta, { autoPtPercent: Number(btn.dataset.ptPct) }, Date.now());
        if (res.ok) {
          announceCloneCompanyEvents(res.tickRes);
          saveMeta();
          renderTopHud();
          renderCloneCompanyView();
          syncCloneCompanyTicker();
        }
      });
    });
    $('btn-cc-auto-rp').addEventListener('click', () => {
      Audio.playUiClick();
      const cur = Boolean(state.meta.cloneCompany && state.meta.cloneCompany.autoRpEnabled);
      const res = Engine.setCloneAutoSettings(state.meta, { autoRpEnabled: !cur }, Date.now());
      if (res.ok) {
        announceCloneCompanyEvents(res.tickRes);
        saveMeta();
        renderTopHud();
        renderCloneCompanyView();
        syncCloneCompanyTicker();
      }
    });

    const watchPreview = $('charm-watch-preview');
    watchPreview.addEventListener('click', (e) => {
      const meta = state.meta;
      if (!meta || !meta.equippedCharms.length) return;
      const rect = watchPreview.getBoundingClientRect();
      const clickedRight = e.clientX > rect.left + rect.width * 0.5;
      const targetIdx = clickedRight && meta.equippedCharms[1] ? 1 : 0;
      Audio.playUiClick();
      state.selectedCharmSlot = targetIdx;
      renderEquipBoxView();
    });

    $('btn-buff-drawer').addEventListener('click', (e) => {
      e.stopPropagation();
      Audio.playUiClick();
      setBuffDrawerOpen(!state.buffDrawerOpen);
    });
    $('btn-close-buff-drawer').addEventListener('click', (e) => {
      e.stopPropagation();
      Audio.playUiClick();
      setBuffDrawerOpen(false);
    });
    document.addEventListener('pointerdown', (e) => {
      if (!state.buffDrawerOpen) return;
      const wrap = $('buff-drawer-wrap');
      if (wrap && !wrap.contains(e.target)) {
        setBuffDrawerOpen(false);
      }
    });

    $('btn-open-deck').addEventListener('click', () => {
      Audio.playUiClick();
      state.boxMode = 'loadout';
      state.invTab = 'cards';
      state.deckTab = Engine.getTotalStockCount(state.meta) > 0 ? 'stock' : 'all';
      state.deckPage = 0;
      switchScreen('deck');
    });
    $('btn-summary-deck').addEventListener('click', () => {
      Audio.playUiClick();
      state.boxMode = 'loadout';
      state.invTab = 'cards';
      state.deckTab = Engine.getTotalStockCount(state.meta) > 0 ? 'stock' : 'all';
      state.deckPage = 0;
      switchScreen('deck');
    });
    $('btn-deck-back').addEventListener('click', () => {
      Audio.playUiClick();
      switchScreen('title');
    });
    $('btn-deck-start').addEventListener('click', startNewRun);

    $('btn-deck-auto').addEventListener('click', () => {
      Audio.playCardShuffle(5);
      const pref = Data.ARCHETYPES[state.deckTab] ? state.deckTab : null;
      Engine.autoFillStarterDeck(state.meta, pref);
      state.animateDeckDeal = true;
      state.justPlacedSlotIdx = 0;
      saveMeta();
      renderBoxScreen();
      setTimeout(() => Audio.playCardPlace(), 150);
    });

    $('btn-deck-clear').addEventListener('click', () => {
      Audio.playCardShuffle(4);
      for (const s of state.meta.deckSlots) s.partId = null;
      Engine.syncStarterDeckWithStock(state.meta);
      saveMeta();
      renderBoxScreen();
    });

    document.querySelectorAll('.deck-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        Audio.playCardShuffle(4);
        state.deckTab = tab.dataset.tab;
        state.deckPage = 0;
        state.animateDeckDeal = true;
        renderBoxScreen();
      });
    });

    $('btn-deck-prev').addEventListener('click', () => {
      if (state.deckPage > 0) {
        Audio.playCardDeal(0);
        state.deckPage -= 1;
        state.animateDeckDeal = true;
        renderBoxScreen();
      }
    });
    $('btn-deck-next').addEventListener('click', () => {
      Audio.playCardDeal(1);
      state.deckPage += 1;
      state.animateDeckDeal = true;
      renderBoxScreen();
    });

    $('btn-charm-synth-mode').addEventListener('click', () => {
      Audio.playUiClick();
      if (!Engine.isCharmSynthUnlocked(state.meta)) {
        if (Engine.isCardCloneUnlocked(state.meta)) {
          state.selectedResearchNode = { key: 'synthesizer', level: 1 };
          openCloneCompanyScreen({ tab: 'research', returnScreen: 'deck' });
          showToast('🔬「⚗️ 合成装置の研究 Lv.1」でリューズキャップ合成を解放できます！');
        }
        return;
      }
      state.charmSynthMode = !state.charmSynthMode;
      state.charmSynthSelection = [];
      renderEquipBoxView();
    });
    $('btn-do-synth').addEventListener('click', handleCharmSynthesis);

    $('btn-charm-prev').addEventListener('click', () => {
      if (state.charmPage > 0) {
        Audio.playUiClick();
        state.charmPage -= 1;
        renderBoxScreen();
      }
    });
    $('btn-charm-next').addEventListener('click', () => {
      Audio.playUiClick();
      state.charmPage += 1;
      renderBoxScreen();
    });

    $('btn-ms-prev').addEventListener('click', () => {
      if (state.msPage > 0) {
        Audio.playUiClick();
        state.msPage -= 1;
        renderBoxScreen();
      }
    });
    $('btn-ms-next').addEventListener('click', () => {
      Audio.playUiClick();
      state.msPage += 1;
      renderBoxScreen();
    });

    $('btn-trigger').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (state.phase === 'ready') startStopwatch(e);
      else if (state.phase === 'running') stopStopwatch(false, e);
    });
    $('btn-crown-center').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      handleCenterCrownPress(e);
    });
    $('btn-crown-left').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      handleLeftCrownPress();
    });
    $('btn-crown-right').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      handleRightCrownPress(e);
    });
    $('btn-peek').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      activatePeek();
    });
    $('btn-slowmo').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      activateSlowmo();
    });
    $('btn-vs-reroll').addEventListener('click', rerollStageChoiceModal);
    $('btn-vs-skip').addEventListener('click', skipStageChoice);
    $('btn-confirm-swap').addEventListener('click', () => confirmSwapModal(false));
    $('btn-cancel-swap').addEventListener('click', closeSwapModal);
    $('btn-back-swap').addEventListener('click', closeSwapModal);
    $('swap-modal').addEventListener('click', (e) => {
      if (e.target === $('swap-modal')) closeSwapModal();
    });
    $('btn-guard-discard-confirm').addEventListener('click', () => confirmSwapModal(true));
    $('btn-guard-discard-cancel').addEventListener('click', () => {
      Audio.playUiClick();
      closeGuardDiscardModal();
    });
    $('btn-guard-discard-x').addEventListener('click', () => {
      Audio.playUiClick();
      closeGuardDiscardModal();
    });
    $('guard-discard-modal').addEventListener('click', (e) => {
      if (e.target === $('guard-discard-modal')) closeGuardDiscardModal();
    });

    $('btn-open-owned').addEventListener('click', () => {
      Audio.playUiClick();
      openOwnedModal();
    });
    $('btn-close-owned').addEventListener('click', () => $('owned-modal').classList.remove('is-open'));
    $('owned-modal').addEventListener('click', (e) => {
      if (e.target === $('owned-modal')) $('owned-modal').classList.remove('is-open');
    });
    $('btn-owned-prev').addEventListener('click', () => {
      if (state.ownedPage > 0) {
        Audio.playUiClick();
        state.ownedPage -= 1;
        renderOwnedModal();
      }
    });
    $('btn-owned-next').addEventListener('click', () => {
      Audio.playUiClick();
      state.ownedPage += 1;
      renderOwnedModal();
    });

    $('btn-new-run').addEventListener('click', startNewRun);
    $('title-emblem').addEventListener('click', () => kickWatchPendulum('title'));
    $('btn-summary-title').addEventListener('click', () => {
      cancelStopwatchLoop();
      switchScreen('title');
    });
    $('btn-home').addEventListener('click', () => {
      cancelStopwatchLoop();
      closeSwapModal();
      $('stage-choice-modal').classList.remove('is-open');
      switchScreen('title');
    });

    $('btn-stats').addEventListener('click', () => {
      Audio.playUiClick();
      openStatsModal();
    });
    $('summary-tendency-bar').addEventListener('click', () => {
      Audio.playUiClick();
      openStatsModal();
    });
    $('btn-close-stats').addEventListener('click', () => {
      disarmDeleteSave();
      $('stats-modal').classList.remove('is-open');
    });
    $('stats-modal').addEventListener('click', (e) => {
      if (e.target === $('stats-modal')) {
        disarmDeleteSave();
        $('stats-modal').classList.remove('is-open');
      }
    });
    $('btn-reset-stats').addEventListener('click', () => {
      disarmDeleteSave();
      Engine.resetAnalytics(state.meta);
      saveMeta();
      Audio.playUiClick();
      renderStatsModal();
      showToast('🗑 統計データをリセットしました');
    });
    const btnOpenTransfer = $('btn-open-save-transfer');
    if (btnOpenTransfer) {
      btnOpenTransfer.addEventListener('click', () => {
        disarmDeleteSave();
        Audio.playUiClick();
        openSaveTransferModal();
      });
    }
    const btnDemoTransfer = $('btn-demo-open-transfer');
    if (btnDemoTransfer) {
      btnDemoTransfer.addEventListener('click', () => {
        Audio.playUiClick();
        openSaveTransferModal();
      });
    }
    $('btn-close-save-transfer').addEventListener('click', () => {
      Audio.playUiClick();
      closeSaveTransferModal();
    });
    $('save-transfer-modal').addEventListener('click', (e) => {
      if (e.target === $('save-transfer-modal')) closeSaveTransferModal();
    });
    $('btn-copy-save-code').addEventListener('click', copySaveExportCode);
    $('btn-apply-save-code').addEventListener('click', applyImportedSaveCode);
    $('btn-delete-save').addEventListener('click', handleDeleteSaveClick);

    $('btn-mute').addEventListener('click', () => {
      Audio.toggleMute();
      updateMuteButton();
      if (!Audio.muted) Audio.playUiClick();
    });

    window.addEventListener('resize', () => {
      if (state.screen === 'play') {
        renderOwnedParts($('parts-grid'), []);
        if ($('stage-choice-modal').classList.contains('is-open')) {
          initScrollableRulesBoxes($('vs-choice-grid'));
        }
      }
      if (state.screen === 'deck') renderBoxScreen();
      if (state.screen === 'shateki') Shateki.resize();
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) handleAppHiddenDuringRun();
    });

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;

      if ($('shateki-reward-modal').classList.contains('is-open')) {
        if (e.code === 'Escape') closeShatekiRewardModal(state.shatekiRewardExitDest === 'ura_next');
        return;
      }
      if ($('closeup-modal').classList.contains('is-open')) {
        if (e.code === 'Escape') {
          closeCloseupModal();
        } else if (e.code === 'Enter' && typeof state.closeupConfirmAction === 'function') {
          e.preventDefault();
          state.closeupConfirmAction();
        }
        return;
      }
      if ($('swap-modal').classList.contains('is-open')) {
        if (e.code === 'Escape') closeSwapModal();
        return;
      }
      if ($('stats-modal').classList.contains('is-open')) {
        if (e.code === 'Escape') {
          disarmDeleteSave();
          $('stats-modal').classList.remove('is-open');
        }
        return;
      }
      if ($('owned-modal').classList.contains('is-open')) {
        if (e.code === 'Escape') $('owned-modal').classList.remove('is-open');
        return;
      }
      if ($('stage-choice-modal').classList.contains('is-open')) {
        const idxMap = { Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3 };
        if (e.code in idxMap && state.stageChoices[idxMap[e.code]]) {
          e.preventDefault();
          openStageChoicePreview(state.stageChoices[idxMap[e.code]]);
        } else if (e.code === 'KeyR') {
          e.preventDefault();
          rerollStageChoiceModal();
        }
        return;
      }
      if (handleStoryKeys(e)) return;

      if (state.screen === 'play') {
        if (e.code === 'Space' || e.code === 'Enter') {
          e.preventDefault();
          if (state.phase === 'ready') {
            const budget = Engine.getRunShatekiBudget(state.run);
            if (budget.isQuotaMet && budget.triesLeft <= 0) advanceClearedStage();
            else startStopwatch(e);
          } else if (state.phase === 'running') {
            stopStopwatch(false, e);
          }
        } else if (e.code === 'Digit1') {
          activatePeek();
        } else if (e.code === 'Digit2') {
          activateSlowmo();
        }
      } else if (state.screen === 'summary') {
        const onButton = document.activeElement && document.activeElement.tagName === 'BUTTON';
        if (!onButton && (e.code === 'Space' || e.code === 'Enter')) {
          e.preventDefault();
          startNewRun();
        }
      }
    });
  }

  function init() {
    state.meta = loadMeta();
    settleCloneCompanyAndNotify({ quiet: true });
    saveMeta(); // Persist any retroactive milestone unlocks immediately!
    FX.init($('fx-canvas'));
    Shateki.init($('shateki-canvas'), {
      getMeta: () => state.meta,
      getEquippedPartIds: () => {
        if ((state.shatekiMode === 'run' || state.shatekiMode === 'ura_forced') && state.run) {
          return new Set(
            Object.entries(state.run.parts || {})
              .filter(([, lv]) => lv > 0)
              .map(([id]) => id)
          );
        }
        return new Set((state.meta && state.meta.starterDeck) || []);
      },
      getShotCostInfo: (count) => {
        if (state.shatekiMode === 'ura_forced' && state.run) {
          const left = Math.max(0, state.run.forcedShatekiBallsLeft || 0);
          return { count: Math.max(1, left), unlocked: true, canAfford: left > 0, ballsLeft: left, ptCost: 0, scoreCost: 0 };
        }
        return state.shatekiMode === 'run' && state.run
          ? Engine.getRunShatekiShotCost(state.run, state.meta, count)
          : Engine.getShotAutoPayCost(state.meta, count);
      },
      onFireShot: handleShatekiFireShot,
      onFireBomb: handleShatekiFireBomb,
      onBombModeChange: (enabled) => {
        state.shatekiBombMode = Boolean(enabled);
        renderShatekiUi();
      },
      onHitCard: handleShatekiHitCard,
      onHitCharm: handleShatekiHitCharm,
      onHitDemerit: handleShatekiHitDemerit,
      onHitDud: handleShatekiHitDud,
      onForcedBallsSettled: handleForcedBallsSettled,
      onMiss: () => {},
    });
    if (BombArena && $('bomb-arena-canvas')) {
      BombArena.init($('bomb-arena-canvas'), {
        getEquippedPartIds: () => new Set((state.meta && state.meta.starterDeck) || []),
        onAimChange: (info) => {
          const degEl = $('bomb-aim-deg');
          const distEl = $('bomb-aim-dist');
          const hitsEl = $('bomb-aim-hits');
          const sAng = $('bomb-slider-angle');
          const sDist = $('bomb-slider-dist');
          if (degEl) degEl.textContent = `${info.angleDeg}°`;
          if (distEl) distEl.textContent = `${info.distPct}%`;
          if (hitsEl) hitsEl.textContent = `${info.prizesInBlast}枚`;
          if (sAng && document.activeElement !== sAng) sAng.value = String(info.angleDeg);
          if (sDist && document.activeElement !== sDist) sDist.value = String(Math.max(15, Math.min(94, info.distPct)));
          renderBombArenaUi();
        },
        onThrowAttempt: () => {
          const res = Engine.consumeBombShatekiShot(state.meta, Date.now());
          if (!res.ok) {
            Audio.playUiClick();
            showToast(res.message || 'クールタイム中です');
            return false;
          }
          saveMeta();
          renderBombArenaUi();
          return true;
        },
        onDetonate: handleBombArenaDetonate,
      });
    }
    buildDialTicks();
    buildTitleWatchDial();
    buildRouletteSvg();
    renderTopHud();
    const initIsUra = Engine.isUraUnlocked(state.meta) && state.meta.selectedMode === 'ura';
    renderTitleScreen({ deferShatter: initIsUra });
    updateMuteButton();
    bindEvents();
    startTitleClock();
    if (initIsUra) {
      triggerTitleUraShatter({ silent: true });
    } else {
      triggerWatchDropSwing('title', { silent: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
