(function () {
  'use strict';

  const Data = window.ChronoData;
  const Engine = window.ChronoEngine;
  const Audio = window.ChronoAudio;
  const FX = window.ChronoFX;
  const Shateki = window.ChronoShateki;

  const META_KEY = 'chrono_streak_meta_v5';

  const state = {
    screen: 'title',
    prevScreen: 'title',
    meta: null,
    boxMode: 'cards', // 'cards' | 'equip' | 'milestones'
    deckTab: 'stock',
    deckPage: 0,
    charmPage: 0,
    msPage: 0,
    selectedCharmSlot: 0, // 0 or 1 for interactive watch placement
    isDraggingWatchCharm: false,
    ownedPage: 0,
    run: null,
    roundConfig: null,
    phase: 'ready', // 'ready' | 'running' | 'cooldown' | 'choosing' | 'over'
    stageChoices: [],
    lastShatekiPrize: null, // { kind: 'card', part } | { kind: 'charm', charm }
    elapsed: 0,
    lastFrameTs: 0,
    rafId: null,
    peekChargesLeft: 0,
    slowmoChargesLeft: 0,
    hasTriggeredJamSfx: false,
    hasTriggeredHalfFlash: false,
    hasTriggeredApproachBeep: false,
    lastHalfTickIdx: 0,
    lastWholeSecIdx: 0,
    activeEffects: {
      peekRemaining: 0,
      slowmoRemaining: 0,
    },
    titleRafId: null,
    toastTimer: null,
  };

  const $ = (id) => document.getElementById(id);

  function cardSpriteHtml(part, cls = 'px-icon-sm') {
    return `<img class="px-sprite ${cls}" src="assets/pixel/cards/${part.id}.png" alt="${part.name}" loading="lazy" />`;
  }

  function charmSpriteHtml(charmOrTplId, cls = 'px-icon-sm') {
    const tplId = typeof charmOrTplId === 'string' ? charmOrTplId : charmOrTplId.templateId;
    return `<img class="px-sprite ${cls}" src="assets/pixel/charms/${tplId}.png" alt="チャーム" loading="lazy" />`;
  }

  // ==================== PERSISTENT META STORAGE ====================
  function loadMeta() {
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

  function saveMeta() {
    try {
      localStorage.setItem(META_KEY, JSON.stringify(state.meta));
    } catch (_) {}
  }

  function showToast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('is-shown');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove('is-shown'), 2600);
  }

  function renderTopHud() {
    const m = state.meta;
    if (!m) return;
    $('hud-pt').textContent = String(m.points || 0);

    const showBalls = state.screen === 'shateki' || (m.balls || 0) > 0;
    $('hud-balls-pill').style.display = showBalls ? 'inline-flex' : 'none';
    $('hud-balls').textContent = String(m.balls || 0);

    if (m.freeTickets > 0) {
      $('hud-ticket-pill').style.display = 'inline-flex';
      $('hud-ticket').textContent = String(m.freeTickets);
    } else {
      $('hud-ticket-pill').style.display = 'none';
    }

    const inPlay = state.screen === 'play' && state.run;
    $('hud-life-pill').style.display = inPlay ? 'inline-flex' : 'none';
    $('hud-streak-pill').style.display = inPlay ? 'inline-flex' : 'none';
    $('btn-home').style.display = inPlay ? 'inline-flex' : 'none';

    if (inPlay) {
      $('hud-lives').textContent = String(state.run.lives);
      const req = Data.SHATEKI_CONFIG.streakForExtraLife || 3;
      const filled = Math.min(req, state.run.lifeStreak || 0);
      $('hud-life-pips').textContent = '●'.repeat(filled) + '○'.repeat(Math.max(0, req - filled));
      $('hud-streak').textContent = String(state.run.streak);
      if (state.run.rewindCharges > 0) {
        $('hud-rewind-pill').style.display = 'inline-flex';
        $('hud-rewind').textContent = String(state.run.rewindCharges);
      } else {
        $('hud-rewind-pill').style.display = 'none';
      }
    } else {
      $('hud-rewind-pill').style.display = 'none';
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

  function renderTitleScreen() {
    const m = state.meta;
    Engine.syncStarterDeckWithStock(m);
    Engine.syncEquippedCharms(m);
    const slotLimit = Engine.getStarterSlotLimit(m);
    const totalStock = Engine.getTotalStockCount(m);
    const carried = m.starterDeck.length;
    const consumed = getConsumedDeckCount(m);
    const charmBonus = Engine.computeEquippedCharmBonuses(m);
    const initLives = Math.min(
      Data.SHATEKI_CONFIG.maxLives,
      Engine.getInitialLivesForMeta(m) + charmBonus.startLife
    );

    $('rec-streak').textContent = `${m.bestStreak || 0}連続`;
    $('rec-init-lives').textContent = String(initLives);
    $('rec-deck-status').textContent = `${carried}/${slotLimit}枠`;
    $('rec-charm-status').textContent = `${m.equippedCharms.length}/${Data.SHATEKI_CONFIG.maxEquippedCharms}個`;
    $('rec-parts').textContent = `${m.unlockedParts.length}/${Data.PARTS.length}`;

    if (carried > 0) {
      $('title-start-label').textContent =
        consumed === 0 ? `▶ スタート (🛡無消費${carried}枚)` : `▶ スタート (${carried}枚・消費${consumed})`;
    } else {
      $('title-start-label').textContent = '▶ スタート';
    }

    const shatekiBtn = $('btn-open-shateki');
    const canShootOrBuy =
      (m.balls || 0) > 0 ||
      (m.freeTickets || 0) > 0 ||
      (m.points || 0) >= Data.SHATEKI_CONFIG.ballSingleCost;
    shatekiBtn.classList.toggle('is-ready', canShootOrBuy);
    $('title-shateki-meta').textContent =
      (m.balls || 0) > 0
        ? `残玉${m.balls}`
        : m.freeTickets > 0
        ? `無料×${m.freeTickets}`
        : `${m.points}PT`;

    $('title-deck-meta').textContent = `🃏${totalStock}/💍${m.charmBox.length}`;
  }

  function switchScreen(name) {
    if (state.screen === 'shateki' && name !== 'shateki') {
      Shateki.stop();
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
      startTitleClock();
      renderTitleScreen();
    } else {
      stopTitleClock();
    }

    if (name === 'shateki') {
      renderShatekiUi();
      requestAnimationFrame(() => {
        if (state.screen === 'shateki') {
          Shateki.start(state.meta);
        }
      });
    }
    if (name === 'deck') renderBoxScreen();
  }

  // ==================== PULL-BACK PACHINKO SHATEKI SCREEN ====================
  function renderShatekiUi() {
    const m = state.meta;
    const cfg = Data.SHATEKI_CONFIG;
    renderTopHud();

    $('shateki-balls-pill').textContent = `⚪ 残玉: ${m.balls || 0}`;
    $('shateki-stock-total').textContent = `🃏${Engine.getTotalStockCount(m)} / 💍${m.charmBox.length}`;

    const can1 = (m.points || 0) >= cfg.ballSingleCost;
    const can5 = (m.points || 0) >= cfg.ballPackCost;
    const canRefresh = (m.points || 0) >= cfg.refreshShelfCost;

    const btn1 = $('btn-buy-ball-1');
    btn1.disabled = !can1;
    btn1.classList.toggle('is-affordable', can1);

    const btn5 = $('btn-buy-ball-5');
    btn5.disabled = !can5;
    btn5.classList.toggle('is-affordable', can5);

    const ticketBtn = $('btn-redeem-ticket');
    if ((m.freeTickets || 0) > 0) {
      ticketBtn.style.display = 'flex';
      $('shateki-ticket-count').textContent = String(m.freeTickets);
    } else {
      ticketBtn.style.display = 'none';
    }

    $('btn-refresh-shelves').disabled = !canRefresh;

    const prizeEl = $('shateki-last-prize');
    const equipBtn = $('btn-shateki-quick-equip');
    const last = state.lastShatekiPrize;

    if (!last) {
      prizeEl.innerHTML = '👇 後ろに引っ張って角度をつけ、離すと直線ショット！カード＆レアチャームを狙おう！';
      equipBtn.style.display = 'none';
    } else if (last.kind === 'charm') {
      const ch = last.charm;
      const rar = Data.RARITY[ch.rarity];
      const statsText = ch.stats.map(Engine.formatCharmStat).join(' / ');
      const isEquipped = m.equippedCharms.some((e) => e.uid === ch.uid);
      const canEquip = !isEquipped && m.equippedCharms.length < cfg.maxEquippedCharms;

      prizeEl.innerHTML = `${charmSpriteHtml(ch, 'px-icon-xs')} <strong style="color:${rar.color};">[${rar.label}] ${ch.name}</strong> <span style="color:#a5f3fc;font-size:10px;">${statsText}</span>`;
      equipBtn.style.display = 'inline-block';
      equipBtn.disabled = isEquipped;
      equipBtn.classList.toggle('is-done', isEquipped);
      equipBtn.textContent = isEquipped ? '✓ 時計に装備済' : canEquip ? '⌚ 時計に装備' : '💍 装備BOXへ';
    } else {
      const p = last.part;
      const rar = Data.RARITY[p.rarity];
      const stockCnt = Engine.getStockCount(m, p.id);
      const eqCnt = Engine.getEquippedCountInDeck(m, p.id);
      const slotLimit = Engine.getStarterSlotLimit(m);
      const canEquip = stockCnt > eqCnt && m.starterDeck.length < slotLimit && eqCnt < p.maxLv;

      prizeEl.innerHTML = `${cardSpriteHtml(p, 'px-icon-xs')} <strong style="color:${rar.color};">[${rar.label}] ${p.name}</strong> <span class="stock-badge">在庫×${stockCnt}</span>`;
      equipBtn.style.display = 'inline-block';
      equipBtn.disabled = !canEquip;
      equipBtn.classList.toggle('is-done', eqCnt > 0 && !canEquip);
      equipBtn.textContent = canEquip
        ? '🎒 デッキへ'
        : eqCnt > 0
        ? `✓ セット中(${eqCnt})`
        : '枠いっぱい';
    }
  }

  function handleBuyBalls(pack = false) {
    const res = Engine.buyShootingBalls(state.meta, pack);
    if (!res.ok) {
      showToast(`PTが足りません！（必要：${res.cost}PT）`);
      return;
    }
    Audio.playCoin();
    saveMeta();
    renderShatekiUi();
    showToast(`⚪ パチンコ玉 +${res.added}発 購入！（残玉 ${res.balls}）`);
  }

  function handleRedeemTicket() {
    const res = Engine.redeemFreeBallTicket(state.meta);
    if (!res.ok) return;
    Audio.playModuleUnlock();
    saveMeta();
    renderShatekiUi();
    showToast(`🎁 無料玉券でパチンコ玉 +${res.added}発 GET！`);
  }

  function handleRefreshShelves() {
    const cost = Data.SHATEKI_CONFIG.refreshShelfCost;
    if ((state.meta.points || 0) < cost) {
      showToast(`PTが足りません！（棚入替：${cost}PT）`);
      return;
    }
    state.meta.points -= cost;
    Audio.playUiClick();
    saveMeta();
    Shateki.refreshShelves(state.meta);
    renderShatekiUi();
    showToast('🔄 射的の景品棚を入れ替えました！');
  }

  function handleShatekiConsumeBall() {
    if (!Engine.consumeShootingBall(state.meta)) {
      Audio.playUiClick();
      showToast('⚪ 玉がありません！下のボタンからPTで玉を買おう！');
      return false;
    }
    saveMeta();
    renderShatekiUi();
    return true;
  }

  function checkLiveShatekiUnlocks(fallbackToast) {
    const dummyRun = state.run || {
      maxStreak: 0,
      streak: 0,
      stats: { bestError: null, justCount: 0, maxBlindStreak: 0 },
    };
    const newly = Engine.evaluateUnlocks(dummyRun, state.meta);
    if (newly.length > 0) {
      Audio.playModuleUnlock();
      showToast(`🎉 アンロック！${newly.map((x) => x.title).join(' / ')}`);
    } else if (fallbackToast) {
      showToast(fallbackToast);
    }
  }

  function handleShatekiHitCard(part) {
    const awarded = Engine.awardShatekiPrize(state.meta, part.id);
    if (!awarded) return;
    state.lastShatekiPrize = { kind: 'card', part };
    checkLiveShatekiUnlocks(`🃏 「${part.name}」GET！（カードBOX 在庫×${awarded.newStock}）`);
    saveMeta();
    renderShatekiUi();
  }

  function handleShatekiHitCharm(charmTemplate, rarity, rowIdx) {
    const charm = Engine.awardShatekiCharm(state.meta, {
      templateId: charmTemplate.id,
      rarity,
      shelfRow: rowIdx,
    });
    state.lastShatekiPrize = { kind: 'charm', charm };
    const summary = charm.stats.map(Engine.formatCharmStat).join(' / ');
    checkLiveShatekiUnlocks(`💍 [${charm.rarity}] ${charm.name} GET！（${summary}）`);
    saveMeta();
    renderShatekiUi();
  }

  function handleShatekiQuickEquip() {
    const last = state.lastShatekiPrize;
    if (!last) return;
    if (last.kind === 'charm') {
      const res = Engine.equipCharm(state.meta, last.charm.uid);
      if (res.ok) {
        Audio.playCoin();
        saveMeta();
        renderShatekiUi();
        showToast(`⌚ 「${last.charm.name}」を時計に装備しました！（装備BOXで角度変更OK）`);
      } else {
        state.boxMode = 'equip';
        state.charmPage = 0;
        switchScreen('deck');
      }
      return;
    }
    const eq = Engine.equipStockCardToDeck(state.meta, last.part.id);
    if (!eq.ok) {
      showToast(eq.message || 'デッキにセットできません');
      return;
    }
    Audio.playCoin();
    saveMeta();
    renderShatekiUi();
    showToast(`🎒 「${last.part.name}」を次回持ち込みデッキにセット！`);
  }

  // ==================== CARD BOX, SLEEVES, EQUIPMENT BOX & MILESTONES ====================
  function renderBoxScreen() {
    const meta = state.meta;
    Engine.syncStarterDeckWithStock(meta);
    Engine.syncEquippedCharms(meta);
    renderTopHud();

    const totalStock = Engine.getTotalStockCount(meta);
    $('box-cards-count').textContent = String(totalStock);
    $('box-equip-count').textContent = String(meta.charmBox.length);

    const carried = meta.starterDeck.length;
    const consumed = getConsumedDeckCount(meta);
    $('btn-deck-start').textContent =
      carried > 0
        ? consumed === 0
          ? `▶ 出撃 (無消費${carried})`
          : `▶ 出撃 (消費${consumed})`
        : '▶ 出撃';

    document.querySelectorAll('.box-mode-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.box === state.boxMode);
    });
    document.querySelectorAll('.box-view').forEach((v) => v.classList.remove('is-active'));
    const activeView = $(`box-view-${state.boxMode}`);
    if (activeView) activeView.classList.add('is-active');

    if (state.boxMode === 'cards') renderCardBoxView();
    else if (state.boxMode === 'equip') renderEquipBoxView();
    else renderMilestonesView();
  }

  function renderCardBoxView() {
    const meta = state.meta;
    const slotLimit = Engine.getStarterSlotLimit(meta);
    const unlockedSleeves = Engine.getUnlockedSleeveCounts(meta);
    const usedSleeves = Engine.getUsedSleeveCounts(meta);
    const hasAnySleeve = unlockedSleeves.guard + unlockedSleeves.gold + unlockedSleeves.gold_guard > 0;

    $('slot-count-badge').textContent = `${meta.starterDeck.length}/${slotLimit}枠`;

    $('sleeve-inventory-pills').innerHTML = `
      <span class="sleeve-pill sleeve-pill--guard${unlockedSleeves.guard > 0 ? ' is-unlocked' : ''}" title="3/6/9連続クリアで解放（消費なし）">🛡ガード ${usedSleeves.guard}/${unlockedSleeves.guard}</span>
      <span class="sleeve-pill sleeve-pill--gold${unlockedSleeves.gold > 0 ? ' is-unlocked' : ''}" title="4/8連続クリアで解放（効果5倍）">✨金×5 ${usedSleeves.gold}/${unlockedSleeves.gold}</span>
      <span class="sleeve-pill sleeve-pill--gold_guard${unlockedSleeves.gold_guard > 0 ? ' is-unlocked' : ''}" title="10連続クリアで解放（消費なし＆効果5倍）">👑金ガード ${usedSleeves.gold_guard}/${unlockedSleeves.gold_guard}</span>
    `;

    // Render Carry-In Slots with Sleeve badges & cycle button!
    const slotsEl = $('starter-slots-grid');
    slotsEl.innerHTML = '';
    const slotHints = ['', '', '3連続で解放', '7連続で解放', '12連続で解放'];
    const displaySlotCount = Math.min(5, Math.max(slotLimit + 1, 3));

    for (let i = 0; i < displaySlotCount; i++) {
      const box = document.createElement('div');
      const isUnlocked = i < slotLimit;
      const slot = isUnlocked ? meta.deckSlots[i] : null;
      const part = slot && slot.partId ? Data.PART_MAP[slot.partId] : null;
      const sleeveKey = slot ? slot.sleeve : null;
      const sleeveDef = sleeveKey ? Data.SLEEVE_TYPES[sleeveKey] : null;

      box.className = `starter-slot${!isUnlocked ? ' is-locked' : part ? ' is-filled' : ''}${
        sleeveKey ? ` is-sleeve-${sleeveKey}` : ''
      }`;

      if (!isUnlocked) {
        box.innerHTML = `
          <div class="slot-label">枠 ${i + 1} 🔒</div>
          <div class="slot-card-name">${slotHints[i] || '実績で解放'}</div>
        `;
      } else {
        const sleeveLabel = sleeveDef ? sleeveDef.shortName : hasAnySleeve ? '+スリーブ' : '🔒スリーブ';
        const costTag = sleeveDef
          ? sleeveDef.consumesStock
            ? '消費1・×5倍!'
            : sleeveDef.effectMult >= 5
            ? '無消費・×5倍!'
            : '🛡消費なし!'
          : '開始時1消費';

        box.innerHTML = `
          <div class="slot-top-row">
            <button class="slot-sleeve-btn${sleeveKey ? ` slot-sleeve-btn--${sleeveKey}` : ''}" type="button" title="タップでスリーブ装着・切替">${sleeveLabel}</button>
            ${part ? '<button class="slot-remove-btn" type="button">✕</button>' : `<span class="slot-label">枠${i + 1}</span>`}
          </div>
          ${
            part
              ? `<div class="slot-card-row">
                  ${cardSpriteHtml(part, 'px-icon-sm')}
                  <div style="min-width:0;">
                    <div class="slot-card-name">${part.name}</div>
                    <div class="slot-card-sub">${costTag} (在庫×${Engine.getStockCount(meta, part.id)})</div>
                  </div>
                </div>`
              : `<div class="slot-card-name" style="color:var(--text-dim);">＋ カードを選択 (${costTag})</div>`
          }
        `;

        box.querySelector('.slot-sleeve-btn').addEventListener('click', () => {
          const res = Engine.cycleSlotSleeve(meta, i);
          if (!res.ok) {
            showToast(res.message || '連続クリア実績でスリーブを解放しよう！');
            return;
          }
          Audio.playCoin();
          saveMeta();
          const sd = res.sleeve ? Data.SLEEVE_TYPES[res.sleeve] : null;
          showToast(sd ? `枠${i + 1}に「${sd.name}」を装着！（${sd.desc}）` : `枠${i + 1}のスリーブを外しました`);
          renderBoxScreen();
        });

        const remBtn = box.querySelector('.slot-remove-btn');
        if (remBtn) {
          remBtn.addEventListener('click', () => {
            Audio.playUiClick();
            Engine.removeDeckSlot(meta, i);
            saveMeta();
            renderBoxScreen();
          });
        }
      }
      slotsEl.appendChild(box);
    }

    // Filter Tabs
    document.querySelectorAll('.deck-tab').forEach((t) => {
      t.classList.toggle('is-active', t.dataset.tab === state.deckTab);
    });

    const cardsGrid = $('deck-cards-grid');
    cardsGrid.innerHTML = '';

    let filtered;
    if (state.deckTab === 'stock') {
      filtered = Data.PARTS.filter((p) => Engine.getStockCount(meta, p.id) > 0);
    } else if (state.deckTab === 'all') {
      filtered = [...Data.PARTS];
    } else {
      filtered = Data.PARTS.filter((p) => p.machine === state.deckTab);
    }

    filtered.sort((a, b) => {
      const sa = Engine.getStockCount(meta, a.id);
      const sb = Engine.getStockCount(meta, b.id);
      if ((sb > 0 ? 1 : 0) !== (sa > 0 ? 1 : 0)) return (sb > 0 ? 1 : 0) - (sa > 0 ? 1 : 0);
      const ua = meta.unlockedParts.includes(a.id) ? 1 : 0;
      const ub = meta.unlockedParts.includes(b.id) ? 1 : 0;
      if (ub !== ua) return ub - ua;
      return sb - sa;
    });

    if (filtered.length === 0) {
      $('deck-page-info').textContent = '1 / 1';
      $('btn-deck-prev').disabled = true;
      $('btn-deck-next').disabled = true;
      cardsGrid.innerHTML =
        '<div style="grid-column:1/-1;display:grid;place-items:center;text-align:center;color:var(--text-dim);font-size:12px;padding:16px;">カードBOXに在庫がありません。<br />「🎯 射的」でカードを撃ち落としてコレクションしよう！</div>';
      return;
    }

    const isMobile = window.innerWidth <= 880;
    const pageSize = isMobile ? 4 : 8;
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    state.deckPage = Engine.clamp(state.deckPage, 0, totalPages - 1);
    const pageItems = filtered.slice(state.deckPage * pageSize, (state.deckPage + 1) * pageSize);

    $('deck-page-info').textContent = `${state.deckPage + 1} / ${totalPages}`;
    $('btn-deck-prev').disabled = state.deckPage <= 0;
    $('btn-deck-next').disabled = state.deckPage >= totalPages - 1;

    for (const p of pageItems) {
      const unlocked = meta.unlockedParts.includes(p.id);
      const stockCnt = Engine.getStockCount(meta, p.id);
      const equippedCnt = Engine.getEquippedCountInDeck(meta, p.id);
      const availToAdd = stockCnt - equippedCnt;
      const rar = Data.RARITY[p.rarity];

      const card = document.createElement('div');
      card.className = `deck-card collect-card collect-card--${p.rarity}${
        !unlocked ? ' is-locked' : stockCnt > 0 ? ' is-in-deck' : ' is-excluded'
      }`;

      if (!unlocked) {
        const cond = Engine.getUnlockConditionForPart(p.id);
        card.innerHTML = `
          <div class="collect-meta-row">
            <span class="collect-no">${p.cardNo}</span>
            <span class="collect-stars" style="color:${rar.color};">${rar.stars}</span>
          </div>
          <div class="dc-head">
            <span class="dc-title">🔒 ${p.name}</span>
            <span class="dc-rar" style="color:${rar.color};border:1px solid ${rar.color};">${rar.label}</span>
          </div>
          <div class="dc-art-stage collect-art-bg is-locked-art">
            ${cardSpriteHtml(p, 'px-icon-md')}
            <span class="collect-tag-pill">${p.tag}</span>
          </div>
          <div class="dc-lock-cond">解放：${cond}</div>
        `;
      } else {
        const canEquip = availToAdd > 0 && meta.starterDeck.length < slotLimit && equippedCnt < p.maxLv;
        card.innerHTML = `
          <div class="collect-meta-row">
            <span class="collect-no">${p.cardNo}</span>
            <span class="collect-stars" style="color:${rar.color};">${rar.stars} ${rar.label}</span>
            <span class="stock-badge${stockCnt === 0 ? ' is-zero' : ''}">×${stockCnt}</span>
          </div>
          <div class="dc-head">
            <span class="dc-title">${p.name}</span>
          </div>
          <div class="dc-art-stage collect-art-bg" style="border-color:${rar.color};">
            ${cardSpriteHtml(p, 'px-icon-md')}
            <span class="collect-tag-pill">${p.tag}</span>
          </div>
          <div class="dc-desc">${p.desc(1)}</div>
          <div class="dc-actions">
            <button class="dc-btn${equippedCnt > 0 ? ' is-equipped' : canEquip ? ' is-on' : ''}" data-act="equip" type="button" ${
          !canEquip ? 'disabled' : ''
        }>${
          stockCnt === 0
            ? '射的で入手'
            : equippedCnt >= p.maxLv
            ? `最大(${equippedCnt}枚中)`
            : equippedCnt > 0
            ? `＋もう1枚 (${equippedCnt})`
            : '＋ 持ち込む'
        }</button>
          </div>
        `;

        card.querySelector('[data-act="equip"]').addEventListener('click', () => {
          const res = Engine.equipStockCardToDeck(meta, p.id);
          if (!res.ok) {
            showToast(res.message || 'セットできません');
            return;
          }
          Audio.playCoin();
          saveMeta();
          renderBoxScreen();
        });
      }

      cardsGrid.appendChild(card);
    }
  }

  function renderEquipBoxView() {
    const meta = state.meta;
    const maxEq = Data.SHATEKI_CONFIG.maxEquippedCharms;
    const byUid = new Map(meta.charmBox.map((c) => [c.uid, c]));

    if (state.selectedCharmSlot >= meta.equippedCharms.length && meta.equippedCharms.length > 0) {
      state.selectedCharmSlot = 0;
    }

    $('charm-count-badge').textContent = `${meta.equippedCharms.length}/${maxEq}個`;

    // Render live charms on interactive watch preview!
    const pinsEl = $('charm-watch-pins');
    pinsEl.innerHTML = '';
    meta.equippedCharms.forEach((eq, idx) => {
      const ch = byUid.get(eq.uid);
      if (!ch) return;
      const rad = ((eq.angleDeg - 90) * Math.PI) / 180;
      const leftPct = 50 + Math.cos(rad) * 44;
      const topPct = 50 + Math.sin(rad) * 44;
      const pin = document.createElement('div');
      pin.className = `preview-charm-pin${idx === state.selectedCharmSlot ? ' is-selected' : ''}`;
      pin.style.left = `${leftPct.toFixed(1)}%`;
      pin.style.top = `${topPct.toFixed(1)}%`;
      pin.innerHTML = charmSpriteHtml(ch, 'px-icon-sm');
      pinsEl.appendChild(pin);
    });

    const activeEq = meta.equippedCharms[state.selectedCharmSlot];
    $('charm-mount-hint').textContent = activeEq
      ? `枠${state.selectedCharmSlot + 1}: ${activeEq.angleDeg}° (縁をタップで移動)`
      : 'チャーム装備後、縁をタップで配置！';

    // Render 2 Equipped Charm Slots
    const eqRow = $('equipped-charms-row');
    eqRow.innerHTML = '';
    for (let i = 0; i < maxEq; i++) {
      const eq = meta.equippedCharms[i];
      const ch = eq ? byUid.get(eq.uid) : null;
      const slot = document.createElement('div');
      slot.className = `eq-charm-slot${ch ? ' is-filled' : ''}${i === state.selectedCharmSlot && ch ? ' is-selected' : ''}`;

      if (ch) {
        const rar = Data.RARITY[ch.rarity];
        slot.style.borderColor = i === state.selectedCharmSlot ? '#ffb800' : rar.color;
        slot.innerHTML = `
          <div class="slot-top-row">
            <span class="slot-label" style="color:${rar.color};">装備${i + 1} (${eq.angleDeg}°)</span>
            <button class="slot-remove-btn" type="button">✕</button>
          </div>
          <div class="slot-card-row">
            ${charmSpriteHtml(ch, 'px-icon-sm')}
            <div style="min-width:0;">
              <div class="slot-card-name">${ch.name}</div>
              <div class="slot-card-sub">${ch.stats.map(Engine.formatCharmStat).join(' / ')}</div>
            </div>
          </div>
        `;
        slot.addEventListener('click', (e) => {
          if (e.target.closest('.slot-remove-btn')) return;
          Audio.playUiClick();
          state.selectedCharmSlot = i;
          renderEquipBoxView();
        });
        slot.querySelector('.slot-remove-btn').addEventListener('click', () => {
          Audio.playUiClick();
          Engine.unequipCharm(meta, ch.uid);
          saveMeta();
          renderBoxScreen();
        });
      } else {
        slot.innerHTML = `
          <div class="slot-label">装備枠 ${i + 1}（空き）</div>
          <div class="slot-card-name" style="color:var(--text-dim);">下の装備BOXから装着</div>
        `;
      }
      eqRow.appendChild(slot);
    }

    // Bonus Summary Strip
    const cb = Engine.computeEquippedCharmBonuses(meta);
    const parts = [];
    if (cb.safeWindowSec > 0) parts.push(`セーフ+${cb.safeWindowSec.toFixed(3).replace(/0$/, '')}s`);
    if (cb.magnetSec > 0) parts.push(`補正+${cb.magnetSec.toFixed(3).replace(/0$/, '')}s`);
    if (cb.ptPct > 0) parts.push(`PT+${cb.ptPct}%`);
    if (cb.slowPct > 0) parts.push(`減速-${cb.slowPct}%`);
    if (cb.justBonusPt > 0) parts.push(`ピタリ+${cb.justBonusPt}PT`);
    if (cb.shatekiBallChance > 0) parts.push(`玉ドロ${cb.shatekiBallChance}%`);
    if (cb.startRewind > 0) parts.push(`初期🛡+${cb.startRewind}`);
    if (cb.startLife > 0) parts.push(`初期♥+${cb.startLife}`);
    $('charm-bonus-summary').textContent =
      parts.length > 0 ? `✨ 発動中のチャーム合計：${parts.join(' ／ ')}` : 'チャーム未装備（射的場でレアチャームを撃ち落とそう！）';

    // Paginated Equipment Box Grid
    const grid = $('charm-box-grid');
    grid.innerHTML = '';

    if (meta.charmBox.length === 0) {
      $('charm-page-info').textContent = '1 / 1';
      $('btn-charm-prev').disabled = true;
      $('btn-charm-next').disabled = true;
      grid.innerHTML =
        '<div style="grid-column:1/-1;display:grid;place-items:center;text-align:center;color:var(--text-dim);font-size:12px;padding:16px;">まだチャームを持っていません。<br />「🎯 射的」の棚に並ぶ 💍チャーム を撃ち落としてランダム性能を厳選しよう！</div>';
      return;
    }

    const isMobile = window.innerWidth <= 880;
    const pageSize = isMobile ? 4 : 8;
    const totalPages = Math.max(1, Math.ceil(meta.charmBox.length / pageSize));
    state.charmPage = Engine.clamp(state.charmPage, 0, totalPages - 1);
    const pageItems = meta.charmBox.slice(state.charmPage * pageSize, (state.charmPage + 1) * pageSize);

    $('charm-page-info').textContent = `${state.charmPage + 1} / ${totalPages}`;
    $('btn-charm-prev').disabled = state.charmPage <= 0;
    $('btn-charm-next').disabled = state.charmPage >= totalPages - 1;

    for (const ch of pageItems) {
      const rar = Data.RARITY[ch.rarity];
      const eqIdx = meta.equippedCharms.findIndex((e) => e.uid === ch.uid);
      const isEquipped = eqIdx !== -1;
      const disPt = Data.CHARM_DISMANTLE_PT[ch.rarity] || 10;

      const card = document.createElement('div');
      card.className = `deck-card collect-card collect-card--${ch.rarity}${isEquipped ? ' is-in-deck' : ''}`;
      card.innerHTML = `
        <div class="collect-meta-row">
          <span style="color:${rar.color};font-weight:700;">${rar.label}</span>
          <span class="collect-stars" style="color:${rar.color};">${rar.stars}</span>
        </div>
        <div class="dc-head">
          <span class="dc-title">${ch.name}</span>
        </div>
        <div class="dc-art-stage collect-art-bg" style="border-color:${rar.color};">
          ${charmSpriteHtml(ch, 'px-icon-md')}
        </div>
        <div class="charm-stat-list">
          ${ch.stats
            .map((st) => {
              const rare = st.type === 'startLife' || st.type === 'startRewind';
              return `<div class="charm-stat-chip${rare ? ' charm-stat-chip--rare' : ''}">${Engine.formatCharmStat(st)}</div>`;
            })
            .join('')}
        </div>
        <div class="dc-actions">
          <button class="dc-btn${isEquipped ? ' is-equipped' : ' is-on'}" data-act="toggle" type="button">
            ${isEquipped ? `✓ 枠${eqIdx + 1} (外す)` : '⌚ 装備する'}
          </button>
          <button class="dc-btn dc-btn--dismantle" data-act="dismantle" type="button" ${
            isEquipped ? 'disabled' : ''
          } title="分解してPTに変換">♻+${disPt}</button>
        </div>
      `;

      card.querySelector('[data-act="toggle"]').addEventListener('click', () => {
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
          Audio.playCoin();
          state.selectedCharmSlot = meta.equippedCharms.length - 1;
          saveMeta();
          showToast(`⌚ 「${ch.name}」を装着！上の時計の縁をタップで位置を自由に変えられます`);
          renderBoxScreen();
        }
      });

      card.querySelector('[data-act="dismantle"]').addEventListener('click', () => {
        const res = Engine.dismantleCharm(meta, ch.uid);
        if (res.ok) {
          Audio.playCoin();
          saveMeta();
          showToast(`♻ 「${ch.name}」を分解して +${res.ptGained}PT 獲得！`);
          renderBoxScreen();
        }
      });

      grid.appendChild(card);
    }
  }

  function updateWatchCharmAngleFromEvent(e) {
    const meta = state.meta;
    const eq = meta.equippedCharms[state.selectedCharmSlot];
    if (!eq) return;
    const rect = $('charm-watch-preview').getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const deg = (Math.atan2(e.clientY - cy, e.clientX - cx) * 180) / Math.PI + 90;
    Engine.moveEquippedCharm(meta, eq.uid, deg);
    saveMeta();
    renderEquipBoxView();
  }

  function renderMilestonesView() {
    const meta = state.meta;
    const msList = $('milestones-list');
    const isMobile = window.innerWidth <= 880;
    const pageSize = isMobile ? 4 : 6;
    const totalPages = Math.max(1, Math.ceil(Data.UNLOCK_MILESTONES.length / pageSize));
    state.msPage = Engine.clamp(state.msPage, 0, totalPages - 1);
    const slice = Data.UNLOCK_MILESTONES.slice(state.msPage * pageSize, (state.msPage + 1) * pageSize);

    msList.innerHTML = '';
    for (const ms of slice) {
      const done = meta.unlockedMilestones.includes(ms.id);
      const item = document.createElement('div');
      item.className = `milestone-item${done ? ' is-done' : ''}`;
      item.innerHTML = `
        <div class="ms-top">
          <span>${done ? '✅' : '🔒'} ${ms.title}</span>
          <span style="font-size:10.5px;color:${done ? '#86efac' : '#94a3b8'};">${done ? '達成済' : '未達成'}</span>
        </div>
        <div class="ms-cond">条件：${ms.conditionText}</div>
        <div class="ms-reward">${ms.rewardText}</div>
      `;
      msList.appendChild(item);
    }

    $('ms-page-info').textContent = `${state.msPage + 1} / ${totalPages}`;
    $('btn-ms-prev').disabled = state.msPage <= 0;
    $('btn-ms-next').disabled = state.msPage >= totalPages - 1;
  }

  // ==================== LIVE STOPWATCH CHARMS & SVG DIAL ====================
  function renderPlayDialCharms() {
    const layer = $('dial-charms-layer');
    if (!layer || !state.run) return;
    layer.innerHTML = '';
    const charms = (state.run.charmBonus && state.run.charmBonus.charms) || [];
    charms.forEach(({ charm, angleDeg }, idx) => {
      const rar = Data.RARITY[charm.rarity];
      const rad = ((angleDeg - 90) * Math.PI) / 180;
      const leftPct = 50 + Math.cos(rad) * 48;
      const topPct = 50 + Math.sin(rad) * 48;

      const pin = document.createElement('div');
      pin.className = 'dial-charm-pin';
      pin.style.left = `${leftPct.toFixed(1)}%`;
      pin.style.top = `${topPct.toFixed(1)}%`;
      pin.innerHTML = `<img class="px-sprite dial-charm-sprite" style="animation-delay:${idx * 0.7}s;filter:drop-shadow(0 0 6px ${rar.color}) drop-shadow(0 3px 0 #05070d);" src="assets/pixel/charms/${charm.templateId}.png" alt="${charm.name}" />`;

      const showCharmTip = (e) => {
        const tt = $('floating-tooltip');
        $('tt-name').textContent = `💍 ${charm.name}`;
        $('tt-rarity').textContent = rar.label;
        $('tt-rarity').style.color = rar.color;
        $('tt-desc').textContent = charm.stats.map(Engine.formatCharmStat).join(' ／ ');
        tt.classList.add('is-visible');
        moveTooltip(e);
      };
      pin.addEventListener('mouseenter', showCharmTip);
      pin.addEventListener('mousemove', moveTooltip);
      pin.addEventListener('mouseleave', hideTooltip);
      pin.addEventListener('click', (e) => {
        showCharmTip(e);
        setTimeout(hideTooltip, 2400);
      });
      layer.appendChild(pin);
    });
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

  function buildDialTicks() {
    const g = $('dial-ticks');
    if (!g) return;
    g.innerHTML = '';
    for (let i = 0; i < 60; i++) {
      const deg = i * 6;
      const major = i % 5 === 0;
      const p1 = polarToCartesian(130, 130, major ? 100 : 103, deg);
      const p2 = polarToCartesian(130, 130, 112, deg);
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', p1.x.toFixed(1));
      line.setAttribute('y1', p1.y.toFixed(1));
      line.setAttribute('x2', p2.x.toFixed(1));
      line.setAttribute('y2', p2.y.toFixed(1));
      line.setAttribute('stroke', major ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.1)');
      line.setAttribute('stroke-width', major ? '2' : '1');
      g.appendChild(line);
    }
    const halfPos = polarToCartesian(130, 130, 106, 135);
    $('dial-half-marker').setAttribute('cx', halfPos.x.toFixed(1));
    $('dial-half-marker').setAttribute('cy', halfPos.y.toFixed(1));
  }

  function updateDialZones() {
    if (!state.roundConfig || !state.run) return;
    const target = state.roundConfig.target;
    const win = Engine.getEffectiveWindows(state.roundConfig.round, state.run);

    const earlyDeg = Math.min(88, (win.early / target) * 270);
    const lateDeg = Math.min(84, (win.late / target) * 270);
    const perfDeg = Math.min(earlyDeg, lateDeg, (0.04 / target) * 270);

    const hasHand = Engine.hasPart(state.run, 'mod_analog_hand');
    const safeArc = $('dial-safe-arc');
    const perfArc = $('dial-perfect-arc');
    safeArc.setAttribute('d', describeArc(130, 130, 106, 270 - earlyDeg, 270 + lateDeg));
    perfArc.setAttribute('d', describeArc(130, 130, 106, 270 - perfDeg, 270 + perfDeg));
    safeArc.style.opacity = hasHand ? '1' : '0.32';
    perfArc.style.opacity = hasHand ? '1' : '0.32';
    $('dial-half-marker').style.opacity = Engine.hasPart(state.run, 'mod_half_flash') ? '1' : '0.18';

    const halfSpan = 0.65;
    const leftPct = Math.max(0, 50 - (win.early / halfSpan) * 50);
    const rightPct = Math.min(100, 50 + (win.late / halfSpan) * 50);
    const pSafe = $('pbar-safe');
    pSafe.style.left = `${leftPct.toFixed(2)}%`;
    pSafe.style.width = `${Math.max(1.5, rightPct - leftPct).toFixed(2)}%`;

    const perfHalfPct = Math.min(50, (0.04 / halfSpan) * 50);
    const pPerf = $('pbar-perfect');
    pPerf.style.left = `${(50 - perfHalfPct).toFixed(2)}%`;
    pPerf.style.width = `${(perfHalfPct * 2).toFixed(2)}%`;
  }

  function renderModuleLedStrip() {
    const strip = $('module-led-strip');
    if (!strip || !state.run) return;
    const items = Engine.getModuleStatusSummary(state.run);
    strip.innerHTML = items
      .map(
        (it) =>
          `<span class="led-pill${it.active ? ' is-on' : ''}"><span class="led-dot"></span>${it.name}:${it.value}</span>`
      )
      .join('');
  }

  function updateDialVisual(elapsed, revealOverride = false) {
    const rc = state.roundConfig;
    const run = state.run;
    if (!rc || !run) return;

    const digitsEl = $('dial-digits');
    const handEl = $('dial-hand');
    const sweepEl = $('dial-sweep-arc');
    const modeTag = $('dial-mode-tag');
    const frameEl = $('dial-frame');

    const ratio = elapsed / rc.target;
    const angle = Math.min(355, Math.max(0, ratio * 270));

    digitsEl.classList.remove('is-blinded', 'is-hidden', 'is-partial', 'is-slowmo', 'is-peek');
    frameEl.classList.remove('is-approaching');

    if (revealOverride) {
      digitsEl.textContent = Engine.formatTime(elapsed);
      handEl.style.opacity = '1';
      sweepEl.style.opacity = '1';
      handEl.setAttribute('transform', `rotate(${angle.toFixed(2)} 130 130)`);
      sweepEl.setAttribute('d', describeArc(130, 130, 106, 0, angle));
      sweepEl.setAttribute('stroke', '#ffb800');
      modeTag.textContent = '止めたタイム';
      modeTag.style.color = '#ffb800';
      return;
    }

    if (state.phase === 'ready' || state.phase === 'choosing') {
      const hasAnyLcd =
        Engine.hasPart(run, 'mod_full_display') ||
        Engine.hasPart(run, 'mod_tenth_digit') ||
        Engine.hasPart(run, 'mod_whole_sec') ||
        Engine.hasPart(run, 'mod_first_second');

      if (!hasAnyLcd) {
        digitsEl.textContent = '--.--';
        digitsEl.classList.add('is-hidden');
        modeTag.textContent = '時計は非表示';
        modeTag.style.color = '#94a3b8';
      } else {
        digitsEl.textContent = rc.countdown ? Engine.formatTime(rc.target) : '00.00';
        modeTag.textContent = rc.countdown ? '逆算待機' : 'スタート待機';
        modeTag.style.color = '#94a3b8';
      }
      handEl.setAttribute('transform', 'rotate(0 130 130)');
      sweepEl.setAttribute('d', '');
      handEl.style.opacity = Engine.hasPart(run, 'mod_analog_hand') ? '0.9' : '0.12';
      sweepEl.style.opacity = '0';
      return;
    }

    const display = Engine.getClockDisplayState(rc, elapsed, run, state.activeEffects);
    digitsEl.textContent = display.digitsText;

    if (display.approachingAlert) frameEl.classList.add('is-approaching');

    if (display.showHand) {
      handEl.style.opacity = '1';
      sweepEl.style.opacity = '1';
      handEl.setAttribute('transform', `rotate(${angle.toFixed(2)} 130 130)`);
      sweepEl.setAttribute('d', describeArc(130, 130, 106, 0, angle));
    } else {
      handEl.style.opacity = '0.06';
      sweepEl.style.opacity = '0';
      sweepEl.setAttribute('d', '');
    }

    if (display.peeking) {
      digitsEl.classList.add('is-peek');
      sweepEl.setAttribute('stroke', '#00e5ff');
      modeTag.textContent = 'チラ見中！';
      modeTag.style.color = '#00e5ff';
    } else if (display.visibility === 'jammed') {
      digitsEl.classList.add('is-blinded');
      modeTag.textContent = 'ノイズ妨害！';
      modeTag.style.color = '#ff3355';
    } else if (display.visibility === 'hidden') {
      digitsEl.classList.add('is-hidden');
      modeTag.textContent = display.approachingAlert
        ? 'もうすぐ目標！'
        : display.showHand
        ? 'アナログ針のみ'
        : '頭の中で数えよう';
      modeTag.style.color = display.approachingAlert ? '#ffb800' : '#94a3b8';
    } else if (display.visibility === 'whole' || display.visibility === 'tenth') {
      digitsEl.classList.add('is-partial');
      modeTag.textContent = display.visibility === 'tenth' ? '0.1秒まで表示' : '秒だけ表示';
      modeTag.style.color = '#00e5ff';
    } else if (display.visibility === 'initial') {
      modeTag.textContent = '最初だけ表示中';
      modeTag.style.color = '#00e68a';
    } else {
      modeTag.textContent = rc.countdown ? '残り時間' : 'ぜんぶ表示';
      modeTag.style.color = '#ffb800';
    }

    if (state.activeEffects.slowmoRemaining > 0 && !display.peeking) {
      digitsEl.classList.add('is-slowmo');
      sweepEl.setAttribute('stroke', '#a78bfa');
      modeTag.textContent = 'スロー (0.45倍)';
      modeTag.style.color = '#a78bfa';
    } else if (!display.peeking) {
      sweepEl.setAttribute('stroke', display.approachingAlert ? '#ff3355' : '#ffb800');
    }
  }

  // ==================== TITLE ANIMATED CLOCK ====================
  function startTitleClock() {
    stopTitleClock();
    const startTs = performance.now();
    const tick = (now) => {
      const sec = ((now - startTs) / 1000) % 5;
      const el = $('title-demo-clock');
      if (el) {
        if (sec < 1.7) {
          el.textContent = '--.--';
          el.style.color = '#64748b';
        } else if (sec < 2.9) {
          el.textContent = `${String(Math.floor(sec)).padStart(2, '0')}.--`;
          el.style.color = '#00e5ff';
        } else if (sec < 4.0) {
          el.textContent = `${Engine.formatTime(sec).slice(0, 4)}-`;
          el.style.color = '#00e68a';
        } else {
          el.textContent = Engine.formatTime(sec);
          el.style.color = '#ffb800';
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
    const tt = $('floating-tooltip');
    const rar = Data.RARITY[part.rarity];
    $('tt-name').textContent = `${part.cardNo} ${part.name}${lv ? ` (Lv.${lv})` : ''}`;
    $('tt-rarity').textContent = rar.label;
    $('tt-rarity').style.color = rar.color;
    $('tt-desc').textContent = extraText ? `${part.desc(lv || 1)} ／ ${extraText}` : part.desc(lv || 1);
    tt.classList.add('is-visible');
    moveTooltip(event);
  }

  function moveTooltip(event) {
    const tt = $('floating-tooltip');
    const pad = 12;
    let x = event.clientX + pad;
    let y = event.clientY + pad;
    if (x + 260 > window.innerWidth) x = event.clientX - 260 - pad;
    if (y + 110 > window.innerHeight) y = event.clientY - 110 - pad;
    tt.style.left = `${Math.max(8, x)}px`;
    tt.style.top = `${Math.max(8, y)}px`;
  }

  function hideTooltip() {
    $('floating-tooltip').classList.remove('is-visible');
  }

  // ==================== RUN & STAGE FLOW ====================
  function startNewRun() {
    cancelStopwatchLoop();
    $('stage-choice-modal').classList.remove('is-open');

    state.run = Engine.createNewRun(state.meta, { consumeDeck: true });
    saveMeta();

    $('dial-grade-badge').classList.remove('is-shown');
    $('dial-subreadout').textContent = '';
    $('pbar-needle').classList.remove('is-visible');

    Audio.playStart();
    switchScreen('play');
    prepareRound(1, false);

    const win = Engine.getEffectiveWindows(1, state.run);
    const low = Math.max(0, state.roundConfig.target - win.early).toFixed(2);
    const high = (state.roundConfig.target + win.late).toFixed(2);
    const carriedCount = state.run.carriedIn.length;

    const tags = [];
    if (state.run.goldCount > 0) tags.push(`✨×5金スリーブ${state.run.goldCount}`);
    if (state.run.guardedCount > 0) tags.push(`🛡消費なし${state.run.guardedCount}`);
    if (state.run.charmBonus.charms.length > 0) tags.push(`💍チャーム${state.run.charmBonus.charms.length}`);
    if (tags.length > 0 || carriedCount > 0) {
      showToast(`🎒 出撃！${tags.length ? tags.join(' / ') : `持ち込み${carriedCount}枚`}・初期♥${state.run.lives}`);
    }
    $('breakdown-chips').innerHTML = `<span class="b-chip" style="color:var(--text-main);">
      ♥${state.run.lives}残機・${low}〜${high}秒で止めて4択強化！
    </span>`;
  }

  function prepareRound(roundNum, preserveLastReadout = false) {
    const run = state.run;
    run.round = roundNum;
    state.phase = 'ready';
    state.elapsed = 0;
    state.hasTriggeredJamSfx = false;
    state.hasTriggeredHalfFlash = false;
    state.hasTriggeredApproachBeep = false;
    state.lastHalfTickIdx = 0;
    state.lastWholeSecIdx = 0;
    state.activeEffects = { peekRemaining: 0, slowmoRemaining: 0 };

    const peekCfg = Engine.getPeekConfig(run);
    const slowCfg = Engine.getSlowmoConfig(run);
    state.peekChargesLeft = peekCfg.charges;
    state.slowmoChargesLeft = slowCfg.charges;

    state.roundConfig = Engine.generateRoundConfig(roundNum, run);
    if (state.roundConfig.isTrial && state.roundConfig.trial) {
      showToast(`⚡ ${state.roundConfig.trial.name}！（クリアでPT ${state.roundConfig.trial.ptMult}倍＆無料玉券！）`);
    }

    renderPlayUi(preserveLastReadout);
  }

  function renderPlayUi(preserveLastReadout = false) {
    renderTopHud();
    renderRoundBanner();
    renderModuleLedStrip();
    renderPlayDialCharms();
    updateDialZones();
    if (!preserveLastReadout) updateDialVisual(0, false);
    renderControls();
    renderOwnedParts($('parts-grid'), []);
  }

  function renderRoundBanner() {
    const run = state.run;
    const rc = state.roundConfig;
    if (!run || !rc) return;

    const win = Engine.getEffectiveWindows(rc.round, run);
    const low = Math.max(0, rc.target - win.early).toFixed(2);
    const high = (rc.target + win.late).toFixed(2);

    const banner = $('round-banner');
    banner.classList.toggle('is-trial', rc.isTrial);

    $('round-chip').textContent = `STAGE ${rc.round}`;
    if (rc.isTrial && rc.trial) {
      $('trial-chip').style.display = 'inline-flex';
      $('trial-chip').textContent = `⚡ ${rc.trial.label} (PT ${rc.trial.ptMult}倍)`;
    } else {
      $('trial-chip').style.display = 'none';
    }

    $('target-time').textContent = rc.countdown
      ? `${rc.target.toFixed(2)}秒(逆)`
      : `${rc.target.toFixed(2)}秒`;

    $('window-value').textContent = `${low}〜${high}秒`;
    $('window-next').textContent = win.isSymmetric
      ? `±${win.early.toFixed(2)}秒（次±${win.nextEarly.toFixed(2)}）`
      : `-${win.early.toFixed(2)}/+${win.late.toFixed(2)}秒`;

    const showSpeed = Engine.hasPart(run, 'mod_speedometer') || state.activeEffects.peekRemaining > 0;
    const spd = Engine.computeClockSpeed(rc, state.elapsed, run, state.activeEffects);
    $('clock-speed-text').textContent = showSpeed ? `${spd.toFixed(2)}倍` : 'ひみつ';
  }

  function renderControls() {
    const run = state.run;
    if (!run) return;

    const trig = $('btn-trigger');
    const trigLabel = $('btn-trigger-label');
    trig.classList.remove('trigger-btn--start', 'trigger-btn--stop');
    if (state.phase === 'running') {
      trig.classList.add('trigger-btn--stop');
      trigLabel.textContent = 'ストップ！';
      trig.disabled = false;
    } else if (state.phase === 'ready') {
      trig.classList.add('trigger-btn--start');
      trigLabel.textContent = `STAGE ${run.round} スタート`;
      trig.disabled = false;
    } else {
      trig.classList.add('trigger-btn--start');
      trigLabel.textContent = '…';
      trig.disabled = true;
    }

    const peekCfg = Engine.getPeekConfig(run);
    const peekBtn = $('btn-peek');
    peekBtn.classList.toggle('is-locked', !peekCfg.unlocked);
    if (!peekCfg.unlocked) {
      $('btn-peek-top').textContent = '🔒 チラ見';
      $('btn-peek-sub').textContent = '4択/持ち込みで解放';
      peekBtn.disabled = true;
    } else {
      $('btn-peek-top').textContent = `🔭 チラ見(残${state.peekChargesLeft})`;
      $('btn-peek-sub').textContent = `${peekCfg.duration.toFixed(2)}秒透視`;
      peekBtn.disabled = state.phase !== 'running' || state.peekChargesLeft <= 0;
    }

    const slowCfg = Engine.getSlowmoConfig(run);
    const slowBtn = $('btn-slowmo');
    slowBtn.classList.toggle('is-locked', !slowCfg.unlocked);
    slowBtn.classList.toggle('is-violet', slowCfg.unlocked);
    if (!slowCfg.unlocked) {
      $('btn-slowmo-top').textContent = '🔒 スロー';
      $('btn-slowmo-sub').textContent = '4択/持ち込みで解放';
      slowBtn.disabled = true;
    } else {
      $('btn-slowmo-top').textContent = `❄️ スロー(残${state.slowmoChargesLeft})`;
      $('btn-slowmo-sub').textContent = `${slowCfg.duration.toFixed(2)}秒0.45倍`;
      slowBtn.disabled = state.phase !== 'running' || state.slowmoChargesLeft <= 0;
    }
  }

  function renderOwnedParts(targetEl, procIds = []) {
    const run = state.run;
    if (!targetEl || !run) return;
    const entries = Object.entries(run.parts).filter(([, lv]) => lv > 0);
    if (targetEl.id === 'parts-grid') {
      $('owned-count').textContent = String(entries.length);
      $('btn-open-owned').style.display = entries.length > 0 ? 'inline-block' : 'none';
    }
    if (entries.length === 0) {
      targetEl.innerHTML = '<div class="parts-empty">ステージクリアで4択カードを獲得しよう！</div>';
      return;
    }

    targetEl.innerHTML = '';
    const isMobile = window.innerWidth <= 880;
    const maxVisible = targetEl.id === 'parts-grid' ? (isMobile ? 7 : 16) : 8;
    for (const [id, lv] of entries.slice(0, maxVisible)) {
      const part = Data.PART_MAP[id];
      if (!part) continue;
      const rar = Data.RARITY[part.rarity];
      const isGold = Engine.isGoldPart(run, id);
      const effPow = Engine.getPartEffectivePower(run, id);
      const chip = document.createElement('div');
      chip.className = `part-chip${isGold ? ' part-chip--gold' : ''}${procIds.includes(id) ? ' part-chip--proc' : ''}`;
      chip.style.borderColor = rar.color;
      chip.innerHTML = `${cardSpriteHtml(part, 'px-icon-xs')}<span>${part.name}</span><span class="part-lv">Lv.${lv}</span>${
        isGold ? '<span class="gold-x5-tag">×5</span>' : ''
      }`;
      const extra = isGold ? '✨ ゴールドスリーブ効果×5発動中！' : '';
      chip.addEventListener('mouseenter', (e) => showTooltip(part, effPow, e, extra));
      chip.addEventListener('mousemove', (e) => moveTooltip(e));
      chip.addEventListener('mouseleave', hideTooltip);
      chip.addEventListener('click', (e) => {
        showTooltip(part, effPow, e, extra);
        setTimeout(hideTooltip, 2400);
      });
      targetEl.appendChild(chip);
    }
    if (entries.length > maxVisible) {
      const more = document.createElement('span');
      more.className = 'part-chip';
      more.textContent = `+${entries.length - maxVisible}`;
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
    const entries = Object.entries(state.run.parts).filter(([, lv]) => lv > 0);
    const pageSize = 5;
    const totalPages = Math.max(1, Math.ceil(entries.length / pageSize));
    state.ownedPage = Engine.clamp(state.ownedPage, 0, totalPages - 1);
    $('owned-page-info').textContent = `${state.ownedPage + 1} / ${totalPages}`;
    $('btn-owned-prev').disabled = state.ownedPage <= 0;
    $('btn-owned-next').disabled = state.ownedPage >= totalPages - 1;

    const slice = entries.slice(state.ownedPage * pageSize, (state.ownedPage + 1) * pageSize);
    $('owned-modal-list').innerHTML = slice
      .map(([id, lv]) => {
        const p = Data.PART_MAP[id];
        if (!p) return '';
        const rar = Data.RARITY[p.rarity];
        const isGold = Engine.isGoldPart(state.run, id);
        const effPow = Engine.getPartEffectivePower(state.run, id);
        return `<div class="rate-item">
          <div class="rate-item-row">
            ${cardSpriteHtml(p, 'px-icon-sm')}
            <div class="rate-item-left">
              <strong>${p.cardNo} ${p.name} <span style="color:${rar.color};font-family:var(--mono);font-size:10px;">[${p.rarity}]</span> ${
                isGold ? '<span class="gold-x5-tag">GOLD×5</span>' : ''
              }</strong>
              <span class="rate-item-sub">${p.desc(effPow)}</span>
            </div>
          </div>
          <span style="font-family:var(--mono);font-size:11px;color:var(--cyan);white-space:nowrap;">Lv.${lv}/${p.maxLv}</span>
        </div>`;
      })
      .join('');
  }

  // ==================== VAMPIRE SURVIVORS 4-CHOICE (COLLECTIBLE CARD STYLE!) ====================
  function openStageChoiceModal(lastResult, gainedLife = false) {
    const cfg = Data.SHATEKI_CONFIG;
    const choices = Engine.rollStageChoices(state.run, state.meta, cfg.stageChoiceCount);
    if (choices.length === 0) {
      state.meta.points += cfg.stageSkipPt;
      saveMeta();
      showToast(`全カード最大Lv！ボーナス +${cfg.stageSkipPt}PT`);
      prepareRound(state.run.round + 1, true);
      return;
    }

    state.phase = 'choosing';
    state.stageChoices = choices;
    $('vs-clear-badge').textContent = gainedLife
      ? `STAGE ${state.run.round} CLEAR! +${lastResult.pointsEarned}PT ＆ ♥1UP!`
      : `STAGE ${state.run.round} CLEAR!  +${lastResult.pointsEarned} PT`;
    $('btn-vs-skip').textContent = `⏭ 選ばずに +${cfg.stageSkipPt}PT もらう`;

    const grid = $('vs-choice-grid');
    grid.innerHTML = '';

    choices.forEach((c) => {
      const p = c.part;
      const rar = Data.RARITY[p.rarity];
      const lvLabel = c.isNew ? 'NEW!' : `Lv.${c.prevLv} → ${c.nextLv}`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `vs-card-btn collect-card collect-card--${p.rarity}`;
      btn.style.setProperty('--vs-color', rar.color);
      btn.innerHTML = `
        <div class="collect-meta-row" style="width:100%;">
          <span class="collect-no">${p.cardNo}</span>
          <span class="collect-stars" style="color:${rar.color};">${rar.stars}</span>
        </div>
        <div class="vs-card-top">
          <span class="oc-rar" style="color:${rar.color};border:2px solid ${rar.color};background:${rar.color}22;">${rar.label}</span>
          <span class="oc-lv-tag">${lvLabel}</span>
        </div>
        <div class="vs-art collect-art-bg">${cardSpriteHtml(p, 'px-icon-lg')}</div>
        <div class="vs-name">${p.name}</div>
        <div class="vs-desc">${p.desc(c.nextLv)}</div>
        <div class="vs-pick-cta">これを強化 ▶</div>
      `;
      btn.addEventListener('click', () => pickStageChoice(p.id));
      grid.appendChild(btn);
    });

    Audio.playModuleUnlock();
    $('stage-choice-modal').classList.add('is-open');
  }

  function pickStageChoice(partId) {
    if (state.phase !== 'choosing') return;
    const applied = Engine.applyStageChoice(state.run, partId);
    $('stage-choice-modal').classList.remove('is-open');
    if (applied) {
      Audio.playCoin();
      const rar = Data.RARITY[applied.part.rarity];
      FX.burst(window.innerWidth / 2, window.innerHeight / 2, rar.color, 26, 260);
      showToast(`⚡ ${applied.part.name} Lv.${applied.newLv} を獲得！`);
    }
    prepareRound(state.run.round + 1, false);
  }

  function skipStageChoice() {
    if (state.phase !== 'choosing') return;
    $('stage-choice-modal').classList.remove('is-open');
    const bonus = Data.SHATEKI_CONFIG.stageSkipPt;
    state.meta.points += bonus;
    state.run.runPointsEarned += bonus;
    saveMeta();
    Audio.playCoin();
    showToast(`+${bonus}PT を獲得して次のステージへ！`);
    prepareRound(state.run.round + 1, false);
  }

  // ==================== ACTIVE TOOLS & STOPWATCH LOOP ====================
  function activatePeek() {
    if (state.phase !== 'running' || state.peekChargesLeft <= 0) return;
    const cfg = Engine.getPeekConfig(state.run);
    if (!cfg.unlocked) return;
    state.peekChargesLeft -= 1;
    state.activeEffects.peekRemaining = Math.max(state.activeEffects.peekRemaining, cfg.duration);
    Audio.playSkill('peek');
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

  function startStopwatch() {
    if (state.phase !== 'ready') return;
    state.phase = 'running';
    state.elapsed = 0;
    state.lastFrameTs = performance.now();
    state.lastHalfTickIdx = 0;
    state.lastWholeSecIdx = 0;
    state.hasTriggeredJamSfx = false;
    state.hasTriggeredHalfFlash = false;
    state.hasTriggeredApproachBeep = false;

    $('dial-grade-badge').classList.remove('is-shown');
    $('dial-subreadout').textContent = '';
    $('pbar-needle').classList.remove('is-visible');

    Audio.playStart();
    renderControls();

    const loop = (now) => {
      if (state.phase !== 'running') return;
      const dt = Math.min(0.05, Math.max(0, (now - state.lastFrameTs) / 1000));
      state.lastFrameTs = now;

      if (state.activeEffects.peekRemaining > 0) {
        state.activeEffects.peekRemaining = Math.max(0, state.activeEffects.peekRemaining - dt);
      }
      if (state.activeEffects.slowmoRemaining > 0) {
        state.activeEffects.slowmoRemaining = Math.max(0, state.activeEffects.slowmoRemaining - dt);
      }

      const speed = Engine.computeClockSpeed(state.roundConfig, state.elapsed, state.run, state.activeEffects);
      state.elapsed += dt * speed;

      const display = Engine.getClockDisplayState(
        state.roundConfig,
        state.elapsed,
        state.run,
        state.activeEffects
      );

      $('clock-speed-text').textContent = display.showSpeed ? `${speed.toFixed(2)}倍` : 'ひみつ';

      if (display.visibility === 'jammed' && !state.hasTriggeredJamSfx) {
        state.hasTriggeredJamSfx = true;
        Audio.playBlindShutter();
      }

      if (
        !state.hasTriggeredHalfFlash &&
        state.elapsed >= state.roundConfig.splitTarget &&
        Engine.hasPart(state.run, 'mod_half_flash')
      ) {
        state.hasTriggeredHalfFlash = true;
        Audio.playHalfwayFlash();
        triggerBeatRing('is-half-flash');
        $('dial-subreadout').textContent = `半分！（${state.roundConfig.splitTarget.toFixed(2)}秒）`;
        $('dial-subreadout').style.color = '#ffb800';
      }

      if (display.approachingAlert && !state.hasTriggeredApproachBeep) {
        state.hasTriggeredApproachBeep = true;
        Audio.playApproachingBeep();
      }

      const hasMetro = Engine.hasPart(state.run, 'mod_metronome');
      const has1sChime = Engine.hasPart(state.run, 'mod_heartbeat_1s');

      const wholeSecIdx = Math.floor(state.elapsed);
      if (wholeSecIdx > state.lastWholeSecIdx) {
        state.lastWholeSecIdx = wholeSecIdx;
        if (has1sChime) {
          Audio.playSecondChime(wholeSecIdx);
          triggerBeatRing('is-pulse');
        }
      }

      const halfTickIdx = Math.floor(state.elapsed / 0.5);
      if (halfTickIdx > state.lastHalfTickIdx) {
        state.lastHalfTickIdx = halfTickIdx;
        if (hasMetro) {
          const isWhole = halfTickIdx % 2 === 0;
          if (!(isWhole && has1sChime)) {
            Audio.playMetronome(isWhole);
            triggerBeatRing('is-pulse');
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
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
  }

  function stopStopwatch(timedOut = false) {
    if (state.phase !== 'running') return;

    const now = performance.now();
    const dt = timedOut ? 0 : Math.min(0.05, Math.max(0, (now - state.lastFrameTs) / 1000));
    const speed = Engine.computeClockSpeed(state.roundConfig, state.elapsed, state.run, state.activeEffects);
    const exactElapsed = timedOut ? state.roundConfig.timeoutAt : state.elapsed + dt * speed;

    cancelStopwatchLoop();
    state.phase = 'cooldown';

    const displayAtStop = Engine.getClockDisplayState(
      state.roundConfig,
      exactElapsed,
      state.run,
      state.activeEffects
    );

    const res = Engine.evaluateAttempt({
      rawElapsed: exactElapsed,
      roundConfig: state.roundConfig,
      run: state.run,
      wasBlinded: !displayAtStop.isFullyVisible,
      timedOut,
    });

    state.elapsed = res.effectiveTime;
    updateDialVisual(res.effectiveTime, true);
    applyAttemptResult(res);
  }

  function applyAttemptResult(res) {
    const run = state.run;
    const meta = state.meta;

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
      JUST: '★ ピタリ賞！ ★',
      PERFECT: '超おしい！',
      GREAT: 'ナイス！',
      SAFE: 'セーフ！',
      MISS: res.timedOut ? '時間切れ' : 'ミス…',
    };

    const badge = $('dial-grade-badge');
    badge.className = `dial-grade-badge dial-grade-badge--${res.grade} is-shown`;
    badge.textContent = gradeTextMap[res.grade] || res.grade;

    const sub = $('dial-subreadout');
    sub.textContent =
      res.magnetApplied > 0
        ? `ズレ ${Engine.formatDelta(res.delta)}（🧲補正）`
        : `ズレ ${Engine.formatDelta(res.delta)}`;
    sub.style.color = res.success ? '#00e68a' : '#ff3355';

    const needlePct = Engine.clamp(50 + (res.delta / 0.65) * 50, 2, 98);
    const needle = $('pbar-needle');
    needle.style.left = `${needlePct}%`;
    needle.classList.add('is-visible');

    const dialRect = $('dial-frame').getBoundingClientRect();
    const cx = dialRect.left + dialRect.width / 2;
    const cy = dialRect.top + dialRect.height / 2;

    const bEl = $('breakdown-chips');
    bEl.innerHTML = '';

    if (res.success) {
      const lifeUpdate = Engine.applyLifeOnClear(run);

      run.runPointsEarned += res.pointsEarned;
      meta.points += res.pointsEarned;
      meta.freeTickets += res.freeTicketsEarned;
      if (res.bonusBallsEarned > 0) {
        meta.balls = (meta.balls || 0) + res.bonusBallsEarned;
      }
      if (res.pointsEarned > run.stats.bestSinglePt) run.stats.bestSinglePt = res.pointsEarned;

      if (res.wasBlinded) {
        run.stats.blindStreak = (run.stats.blindStreak || 0) + 1;
        run.stats.maxBlindStreak = Math.max(run.stats.maxBlindStreak || 0, run.stats.blindStreak);
      } else {
        run.stats.blindStreak = 0;
      }

      if (run.maxStreak > (meta.bestStreak || 0)) meta.bestStreak = run.maxStreak;
      saveMeta();

      Audio.playGrade(res.grade === 'SAFE' ? 'GOOD' : res.grade);
      Audio.playCoin();

      if (lifeUpdate.gainedLife) {
        setTimeout(() => Audio.playOneUp(), 140);
        FX.burst(cx, cy, '#ff4d6d', 36, 320);
        FX.spawnFloatText($('chrono-panel'), '♥ 1UP!', '#ff4d6d', true);
        showToast(`💖 3連続クリア達成！残機 ♥+1UP（現在 ♥${lifeUpdate.lives}）`);
      } else if (res.grade === 'JUST') {
        FX.burst(cx, cy, '#ffb800', 46, 350);
        FX.shake($('app-shell'), 'heavy');
      } else if (res.grade === 'PERFECT') {
        FX.burst(cx, cy, '#00e5ff', 28, 280);
      } else {
        FX.burst(cx, cy, '#00e68a', 18, 220);
      }

      if (!lifeUpdate.gainedLife) {
        FX.spawnFloatText($('chrono-panel'), `+${res.pointsEarned} PT`, '#ffb800', res.grade === 'JUST');
      }

      const totalChip = document.createElement('span');
      totalChip.className = 'b-chip';
      totalChip.style.borderColor = '#ffb800';
      totalChip.style.color = '#ffb800';
      totalChip.textContent = `+${res.pointsEarned}PT!`;
      bEl.appendChild(totalChip);

      if (lifeUpdate.gainedLife) {
        const upChip = document.createElement('span');
        upChip.className = 'b-chip b-chip--skill';
        upChip.textContent = `♥ 1UP! (残機${lifeUpdate.lives})`;
        bEl.appendChild(upChip);
      }

      const maxChips = window.innerWidth <= 880 ? 2 : 4;
      for (const b of res.breakdown.slice(0, maxChips)) {
        const chip = document.createElement('span');
        chip.className = `b-chip b-chip--${b.type}`;
        chip.textContent = `${b.label} ${b.value}`;
        bEl.appendChild(chip);
      }

      if (res.bonusBallsEarned > 0) {
        showToast(`🍀 チャーム幸運発動！パチンコ玉 +${res.bonusBallsEarned}発 獲得！`);
      } else if (res.freeTicketsEarned > 0) {
        showToast(`🎁 射的の無料玉券 +${res.freeTicketsEarned}枚 獲得！（1枚で+3玉）`);
      }

      renderTopHud();
      renderOwnedParts($('parts-grid'), res.triggeredParts);
      renderControls();

      setTimeout(() => {
        if (state.screen === 'play' && state.phase === 'cooldown') {
          openStageChoiceModal(res, lifeUpdate.gainedLife);
        }
      }, 680);
    } else {
      const missRes = Engine.applyLifeOnMiss(run);
      saveMeta();

      if (missRes.usedRewind) {
        Audio.playRewind();
        FX.burst(cx, cy, '#00e5ff', 28, 250);
        FX.shake($('chrono-panel'), 'light');
        showToast(`🛡️ お守り発動！ライフも連続も減らずにやり直せます（残${run.rewindCharges}）`);
        bEl.innerHTML = `<span class="b-chip b-chip--split">🛡️ お守り発動！STAGE ${run.round} やり直し</span>`;

        renderTopHud();
        renderOwnedParts($('parts-grid'), ['ast_rewind']);
        renderControls();

        setTimeout(() => {
          if (state.screen === 'play' && state.phase === 'cooldown') {
            prepareRound(run.round, true);
          }
        }, 720);
      } else if (!missRes.gameOver) {
        Audio.playLifeLost();
        FX.burst(cx, cy, '#ff3355', 22, 220);
        FX.shake($('chrono-panel'), 'light');
        FX.spawnFloatText($('chrono-panel'), '-1 ♥', '#ff3355', false);
        showToast(`💔 ミス！残機 ♥あと${missRes.lives}（連続リセット・STAGE ${run.round}再挑戦）`);
        bEl.innerHTML = `<span class="b-chip b-chip--skill">💔 残機 -1（あと♥${missRes.lives}）STAGE ${run.round} 再挑戦！</span>`;

        renderTopHud();
        renderControls();

        setTimeout(() => {
          if (state.screen === 'play' && state.phase === 'cooldown') {
            prepareRound(run.round, true);
          }
        }, 820);
      } else {
        state.phase = 'over';
        Audio.playGrade('MISS');
        FX.burst(cx, cy, '#ff3355', 34, 250);
        FX.shake($('app-shell'), 'heavy');
        bEl.innerHTML = `<span class="b-chip b-chip--skill">💔 残機0！記録 ${Engine.formatTime(res.effectiveTime)}秒（ズレ ${Engine.formatDelta(res.delta)}）</span>`;
        renderTopHud();
        renderControls();

        setTimeout(() => {
          showSummary(res);
        }, 920);
      }
    }
  }

  // ==================== SUMMARY & RESULT UNLOCKS ====================
  function showSummary(lastMiss) {
    cancelStopwatchLoop();
    $('stage-choice-modal').classList.remove('is-open');
    const run = state.run;
    const meta = state.meta;
    meta.totalRuns = (meta.totalRuns || 0) + 1;

    const newlyUnlocked = Engine.evaluateUnlocks(run, meta);
    Engine.syncStarterDeckWithStock(meta);
    saveMeta();

    const bestInRun = run.maxStreak || 0;
    const isNewRecord = bestInRun > 0 && bestInRun >= meta.bestStreak;
    const avgErrMs =
      run.stats.attempts > 0 ? Math.round((run.stats.totalAbsError / run.stats.attempts) * 1000) : 0;

    $('summary-kicker').textContent = isNewRecord ? '🏆 自己ベスト更新！' : '今回の結果（残機0）';
    $('summary-kicker').style.color = isNewRecord ? '#ffb800' : '#ff3355';
    $('summary-title').textContent = `最大 ${bestInRun} 連続（計${run.stagesCleared}クリア）`;

    const low = Math.max(0, state.roundConfig.target - lastMiss.windows.early).toFixed(2);
    const high = (state.roundConfig.target + lastMiss.windows.late).toFixed(2);
    $('summary-sub').textContent = `STAGE ${run.round}終了：目標 ${state.roundConfig.target.toFixed(
      2
    )}秒 → 記録 ${Engine.formatTime(lastMiss.effectiveTime)}秒（OK ${low}〜${high}秒）`;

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
        extra.textContent = `ほか +${newlyUnlocked.length - 2}件 アンロック！`;
        unlockList.appendChild(extra);
      }
    } else {
      unlockBox.style.display = 'none';
    }

    $('summary-stats').innerHTML = `
      <div class="sum-stat"><span class="sum-stat-label">獲得PT</span><span class="sum-stat-val" style="color:var(--amber)">+${run.runPointsEarned}</span></div>
      <div class="sum-stat"><span class="sum-stat-label">保有PT</span><span class="sum-stat-val" style="color:var(--cyan)">${meta.points}PT</span></div>
      <div class="sum-stat"><span class="sum-stat-label">♥1UP回数</span><span class="sum-stat-val" style="color:#fda4af">+${run.stats.livesGained || 0}</span></div>
      <div class="sum-stat"><span class="sum-stat-label">平均ズレ</span><span class="sum-stat-val" style="color:var(--mint)">${avgErrMs}ms</span></div>
    `;

    const nextGoals = Data.UNLOCK_MILESTONES.filter((m) => !meta.unlockedMilestones.includes(m.id)).slice(0, 1);
    const goalsEl = $('summary-next-goals');
    if (nextGoals.length > 0) {
      const g = nextGoals[0];
      goalsEl.innerHTML = `
        <div class="next-goals-title">🎯 次のアンロック</div>
        <div class="next-goal-item"><strong>${g.conditionText}</strong> → ${g.rewardText}</div>
      `;
    } else {
      goalsEl.innerHTML = '<div class="next-goals-title">👑 全アンロック達成！最強デッキ＆チャームで記録更新しよう！</div>';
    }

    const shatekiBtn = $('btn-summary-shateki');
    const canPlayShateki =
      (meta.balls || 0) > 0 ||
      (meta.freeTickets || 0) > 0 ||
      (meta.points || 0) >= Data.SHATEKI_CONFIG.ballSingleCost;
    shatekiBtn.classList.toggle('is-ready', canPlayShateki);
    shatekiBtn.textContent =
      (meta.balls || 0) > 0
        ? `🎯 射的へ (残玉${meta.balls})`
        : meta.freeTickets > 0
        ? `🎯 射的へ (無料券×${meta.freeTickets})`
        : `🎯 射的へ (${meta.points}PT)`;

    const carried = meta.starterDeck.length;
    const consumed = getConsumedDeckCount(meta);
    $('btn-new-run').textContent =
      carried > 0
        ? consumed === 0
          ? `▶ もう1回 (無消費${carried})`
          : `▶ もう1回 (消費${consumed})`
        : '▶ もう1回';

    renderOwnedParts($('summary-parts'), []);
    switchScreen('summary');
  }

  // ==================== INPUT WIRING ====================
  function updateMuteButton() {
    $('btn-mute').textContent = Audio.muted ? '🔇' : '🔊';
  }

  function bindEvents() {
    $('btn-start-run').addEventListener('click', startNewRun);

    // Shateki navigation
    $('btn-open-shateki').addEventListener('click', () => {
      Audio.playUiClick();
      switchScreen('shateki');
    });
    $('btn-summary-shateki').addEventListener('click', () => {
      Audio.playUiClick();
      switchScreen('shateki');
    });
    $('btn-deck-to-shateki').addEventListener('click', () => {
      Audio.playUiClick();
      switchScreen('shateki');
    });
    $('btn-play-shateki-peek').addEventListener('click', () => {
      if (state.phase === 'running') return;
      Audio.playUiClick();
      switchScreen('shateki');
    });
    $('btn-shateki-to-deck').addEventListener('click', () => {
      Audio.playUiClick();
      state.boxMode = state.lastShatekiPrize && state.lastShatekiPrize.kind === 'charm' ? 'equip' : 'cards';
      state.deckTab = Engine.getTotalStockCount(state.meta) > 0 ? 'stock' : 'all';
      state.deckPage = 0;
      state.charmPage = 0;
      switchScreen('deck');
    });
    $('btn-shateki-back').addEventListener('click', () => {
      Audio.playUiClick();
      const back = state.prevScreen === 'play' && state.run && state.phase !== 'over' ? 'play' : 'title';
      switchScreen(back);
      if (back === 'play') renderPlayUi(true);
    });

    // Shateki shop & quick equip
    $('btn-buy-ball-1').addEventListener('click', () => handleBuyBalls(false));
    $('btn-buy-ball-5').addEventListener('click', () => handleBuyBalls(true));
    $('btn-redeem-ticket').addEventListener('click', handleRedeemTicket);
    $('btn-refresh-shelves').addEventListener('click', handleRefreshShelves);
    $('btn-shateki-quick-equip').addEventListener('click', handleShatekiQuickEquip);

    // Box Mode Switch (Card Box / Equipment Box / Milestones)
    document.querySelectorAll('.box-mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        Audio.playUiClick();
        state.boxMode = btn.dataset.box;
        renderBoxScreen();
      });
    });

    // Interactive Watch Charm Mount drag/tap!
    const watchPreview = $('charm-watch-preview');
    watchPreview.addEventListener('pointerdown', (e) => {
      if (!state.meta.equippedCharms.length) return;
      e.preventDefault();
      state.isDraggingWatchCharm = true;
      try {
        watchPreview.setPointerCapture(e.pointerId);
      } catch (_) {}
      updateWatchCharmAngleFromEvent(e);
      Audio.playUiClick();
    });
    watchPreview.addEventListener('pointermove', (e) => {
      if (!state.isDraggingWatchCharm) return;
      updateWatchCharmAngleFromEvent(e);
    });
    watchPreview.addEventListener('pointerup', () => {
      state.isDraggingWatchCharm = false;
    });
    watchPreview.addEventListener('pointercancel', () => {
      state.isDraggingWatchCharm = false;
    });

    // Deck / Box navigation & actions
    $('btn-open-deck').addEventListener('click', () => {
      Audio.playUiClick();
      state.boxMode = 'cards';
      state.deckTab = Engine.getTotalStockCount(state.meta) > 0 ? 'stock' : 'all';
      state.deckPage = 0;
      switchScreen('deck');
    });
    $('btn-summary-deck').addEventListener('click', () => {
      Audio.playUiClick();
      state.boxMode = 'cards';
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
      Audio.playCoin();
      Engine.autoFillStarterDeck(state.meta);
      saveMeta();
      showToast('在庫からおまかせ編成しました！');
      renderBoxScreen();
    });

    $('btn-deck-clear').addEventListener('click', () => {
      Audio.playUiClick();
      for (const s of state.meta.deckSlots) s.partId = null;
      Engine.syncStarterDeckWithStock(state.meta);
      saveMeta();
      renderBoxScreen();
    });

    document.querySelectorAll('.deck-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        Audio.playUiClick();
        state.deckTab = tab.dataset.tab;
        state.deckPage = 0;
        renderBoxScreen();
      });
    });

    $('btn-deck-prev').addEventListener('click', () => {
      if (state.deckPage > 0) {
        Audio.playUiClick();
        state.deckPage -= 1;
        renderBoxScreen();
      }
    });
    $('btn-deck-next').addEventListener('click', () => {
      Audio.playUiClick();
      state.deckPage += 1;
      renderBoxScreen();
    });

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

    // Play controls
    $('btn-trigger').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (state.phase === 'ready') startStopwatch();
      else if (state.phase === 'running') stopStopwatch(false);
    });
    $('btn-peek').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      activatePeek();
    });
    $('btn-slowmo').addEventListener('pointerdown', (e) => {
      e.preventDefault();
      activateSlowmo();
    });
    $('btn-vs-skip').addEventListener('click', skipStageChoice);

    // Owned cards modal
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
    $('btn-summary-title').addEventListener('click', () => {
      cancelStopwatchLoop();
      switchScreen('title');
    });
    $('btn-home').addEventListener('click', () => {
      cancelStopwatchLoop();
      $('stage-choice-modal').classList.remove('is-open');
      switchScreen('title');
    });

    $('btn-mute').addEventListener('click', () => {
      Audio.toggleMute();
      updateMuteButton();
    });
    $('btn-guide').addEventListener('click', () => {
      Audio.playUiClick();
      $('guide-modal').classList.add('is-open');
    });
    $('btn-close-guide').addEventListener('click', () => $('guide-modal').classList.remove('is-open'));
    $('guide-modal').addEventListener('click', (e) => {
      if (e.target === $('guide-modal')) $('guide-modal').classList.remove('is-open');
    });

    window.addEventListener('resize', () => {
      if (state.screen === 'play') renderOwnedParts($('parts-grid'), []);
      if (state.screen === 'deck') renderBoxScreen();
      if (state.screen === 'shateki') Shateki.resize();
    });

    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;

      if ($('guide-modal').classList.contains('is-open')) {
        if (e.code === 'Escape') $('guide-modal').classList.remove('is-open');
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
          pickStageChoice(state.stageChoices[idxMap[e.code]].part.id);
        }
        return;
      }

      if (state.screen === 'play') {
        if (e.code === 'Space' || e.code === 'Enter') {
          e.preventDefault();
          if (state.phase === 'ready') startStopwatch();
          else if (state.phase === 'running') stopStopwatch(false);
        } else if (e.code === 'Digit1') {
          activatePeek();
        } else if (e.code === 'Digit2') {
          activateSlowmo();
        }
      } else if (state.screen === 'summary') {
        if (e.code === 'Space' || e.code === 'Enter') {
          e.preventDefault();
          startNewRun();
        }
      }
    });
  }

  function init() {
    state.meta = loadMeta();
    FX.init($('fx-canvas'));
    Shateki.init($('shateki-canvas'), {
      getMeta: () => state.meta,
      onConsumeBall: handleShatekiConsumeBall,
      onHitCard: handleShatekiHitCard,
      onHitCharm: handleShatekiHitCharm,
      onMiss: () => {},
    });
    buildDialTicks();
    renderTopHud();
    renderTitleScreen();
    updateMuteButton();
    bindEvents();
    startTitleClock();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
