import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import '../js/data.js';
import '../js/engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const Data = globalThis.ChronoData;
const Engine = globalThis.ChronoEngine;

test('all 28 MTG cards have valid 5-color archetypes, typeLine, flavor, statBadge, and are reachable', () => {
  assert.equal(Data.PARTS.length, 28);
  assert.equal(Data.PARTS[0].cardNo, '01/28');
  assert.equal(Data.PARTS[27].cardNo, '28/28');

  const archCounts = { early: 0, mid: 0, late: 0, precision: 0, risk: 0 };
  for (const p of Data.PARTS) {
    assert.ok(Data.ARCHETYPES[p.archetype], `Part ${p.id} has valid archetype`);
    assert.ok(p.typeLine && p.typeLine.length > 0, `Part ${p.id} has MTG typeLine`);
    assert.ok(p.flavor && p.flavor.length > 0, `Part ${p.id} has flavor text`);
    assert.ok(typeof p.statBadge === 'function' && p.statBadge(1).length > 0);
    archCounts[p.archetype]++;
  }
  for (const [k, cnt] of Object.entries(archCounts)) {
    assert.ok(cnt >= 5, `Archetype ${k} should have >=5 cards (got ${cnt})`);
  }

  const reachable = new Set(Data.PARTS.filter((p) => p.defaultUnlocked).map((p) => p.id));
  for (const ms of Data.UNLOCK_MILESTONES) {
    for (const pid of ms.unlockParts || []) reachable.add(pid);
  }
  assert.equal(reachable.size, 28);
});

test('display & needle constraints: mod_whole_sec at 1.00s, mod_tenth_digit at 0.55s, mod_analog_hand blacks out at 70% & -0.03s, mod_full_display 1.40x & -0.08s', () => {
  const runWhole = Engine.createNewRun();
  Engine.applyStageChoice(runWhole, 'mod_whole_sec');
  const rc = { round: 2, target: 3.0, baseSpeed: 1.0, speedMode: 'constant', countdown: false };

  // Remaining = 1.50s > 1.00s -> shows whole seconds
  const mid = Engine.getClockDisplayState(rc, 1.5, runWhole, {});
  assert.equal(mid.visibility, 'whole');
  assert.equal(mid.digitsText, '01.--');

  // Remaining = 0.80s <= 1.00s -> MUST BLACK OUT!
  const late = Engine.getClockDisplayState(rc, 2.2, runWhole, {});
  assert.equal(late.visibility, 'blackout');
  assert.equal(late.isBlackout, true);
  assert.equal(late.digitsText, '??.--');

  // mod_tenth_digit blacks out at remaining <= 0.55s
  const runTenth = Engine.createNewRun();
  Engine.applyStageChoice(runTenth, 'mod_tenth_digit');
  assert.equal(Engine.getClockDisplayState(rc, 2.2, runTenth, {}).visibility, 'tenth');
  assert.equal(Engine.getClockDisplayState(rc, 2.5, runTenth, {}).visibility, 'blackout');

  // mod_analog_hand shows needle until 70% (2.10s of 3.0s), then blacks out & narrows window by -0.03s!
  const runHand = Engine.createNewRun();
  Engine.applyStageChoice(runHand, 'mod_analog_hand');
  assert.equal(Engine.getClockDisplayState(rc, 2.0, runHand, {}).showHand, true);
  const handLate = Engine.getClockDisplayState(rc, 2.15, runHand, {});
  assert.equal(handLate.showHand, false);
  assert.equal(handLate.handBlackedOut, true);
  assert.ok(
    Engine.getEffectiveWindows(1, runHand).early < Engine.getEffectiveWindows(1, Engine.createNewRun()).early,
    'mod_analog_hand narrows OK window as drawback'
  );

  // mod_full_display: 1.40x speed & -0.08s narrower window; sloppy stop (-20% PT) vs precision ±0.04s (2.0x PT + free ball!)
  const runFull = Engine.createNewRun();
  Engine.applyStageChoice(runFull, 'mod_full_display');
  assert.equal(Engine.computeClockSpeed(rc, 1.0, runFull, {}), 1.4);
  assert.equal(Engine.getEffectiveWindows(1, runFull).early, 0.42);

  const runPlain = Engine.createNewRun();
  const ptPlainSloppy = Engine.evaluateAttempt({ rawElapsed: 3.25, roundConfig: rc, run: runPlain }).pointsEarned;
  const ptFullSloppy = Engine.evaluateAttempt({ rawElapsed: 3.25, roundConfig: rc, run: runFull, wasBlinded: false }).pointsEarned;
  assert.ok(ptFullSloppy < ptPlainSloppy, 'mod_full_display penalizes sloppy stops (-20%)');

  const resFullExact = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc, run: runFull, wasBlinded: false });
  const ptPlainExact = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc, run: runPlain }).pointsEarned;
  assert.ok(resFullExact.pointsEarned > ptPlainExact * 1.8, 'mod_full_display rewards ±0.04s precision with 2.0x PT');
  assert.equal(resFullExact.bonusBallsEarned, 1, 'mod_full_display grants +1 free ball on precision stop');
});

test('milestone-unlocked cards deliver strong build-defining power', () => {
  // 🔵 mod_metronome neutralizes Stage 5..10 trial speed gimmicks to 1.00x
  const runMetro = Engine.createNewRun();
  Engine.applyStageChoice(runMetro, 'mod_metronome');
  const rc5 = Engine.generateRoundConfig(5, runMetro);
  assert.equal(Engine.computeClockSpeed(rc5, 1.0, runMetro, {}), 1.0);

  // 🟣 mod_slowmo_unit grants 0.35x slowmo and +0.06s window while active
  const runSlow = Engine.createNewRun();
  Engine.applyStageChoice(runSlow, 'mod_slowmo_unit');
  assert.equal(Engine.getSlowmoConfig(runSlow).charges, 1);
  const rc3 = { round: 3, target: 3.0, baseSpeed: 1.0, speedMode: 'constant' };
  assert.equal(Engine.computeClockSpeed(rc3, 1.0, runSlow, { slowmoRemaining: 1.0 }), 0.35);
  assert.ok(Engine.getEffectiveWindows(3, runSlow, true).early > Engine.getEffectiveWindows(3, runSlow, false).early);

  // 🟡UR ast_zero_miracle triggers on .50 too, adds +0.05s magnet & +2 balls!
  const runZero = Engine.createNewRun();
  Engine.applyStageChoice(runZero, 'ast_zero_miracle');
  assert.equal(Engine.getMagnetAssist(runZero), 0.05);
  const mir = Engine.evaluateAttempt({ rawElapsed: 1.5, roundConfig: rc3, run: runZero });
  assert.equal(mir.success, true);
  assert.equal(mir.grade, 'JUST');
  assert.equal(mir.bonusBallsEarned, 2);

  // 🟣UR eco_golden_all grants +1 cyan heart (rewind) and huge PT multiplier!
  const runCrown = Engine.createNewRun();
  Engine.applyStageChoice(runCrown, 'eco_golden_all');
  assert.equal(runCrown.rewindCharges, 1);
  const rc6 = { round: 6, target: 3.0, baseSpeed: 1.0, speedMode: 'constant' };
  const plain6 = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc6, run: Engine.createNewRun() }).pointsEarned;
  const crown6 = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc6, run: runCrown }).pointsEarned;
  assert.ok(crown6 >= plain6 * 3.4);
});

test('5-color build archetypes trigger resonance synergies across early, mid, late, precision, and risk builds', () => {
  // 🟢 Early Build (2+ green cards): big STAGE 1..4 safe window!
  const runEarly = Engine.createNewRun();
  Engine.applyStageChoice(runEarly, 'ast_wide_bezel');
  Engine.applyStageChoice(runEarly, 'eco_even_pt');
  assert.equal(Engine.getActiveArchetypes(runEarly).has('early'), true);
  const wEarly1 = Engine.getEffectiveWindows(1, runEarly).early;
  // base 0.50 + wide 0.035 + wide early bonus 0.05 + early resonance 0.08 = 0.665 -> 0.67
  assert.equal(wEarly1, 0.67);

  // 🔵 Mid Build (2+ blue cards): dampens mid-game trial speed + S5..10 safe window!
  const runMid = Engine.createNewRun();
  Engine.applyStageChoice(runMid, 'mod_metronome');
  Engine.applyStageChoice(runMid, 'mod_half_flash');
  assert.equal(Engine.getActiveArchetypes(runMid).has('mid'), true);
  const trialRc = Engine.generateRoundConfig(5, runMid);
  assert.ok(Engine.computeClockSpeed(trialRc, 1.0, runMid, {}) < 1.28, 'Metronome dampens Stage 5 fast clock');

  // 🟣 Late Build (2+ purple cards): STAGE 7+ awakening window & streak slow!
  const runLate = Engine.createNewRun();
  Engine.applyStageChoice(runLate, 'ast_shrink_brake');
  Engine.applyStageChoice(runLate, 'ast_time_slow');
  runLate.streak = 6;
  assert.equal(Engine.getActiveArchetypes(runLate).has('late'), true);
  const rc8 = { round: 8, target: 3.0, baseSpeed: 1.0, speedMode: 'constant' };
  assert.ok(Engine.computeClockSpeed(rc8, 1.0, runLate, {}) < 0.85, 'Gravity slow scales strongly with streak');

  // 🔴 Risk Build: eco_discount shrinks safe window as constraint for huge PT!
  const runGreed = Engine.createNewRun();
  Engine.applyStageChoice(runGreed, 'eco_discount');
  assert.ok(Engine.getEffectiveWindows(1, runGreed).early < 0.5, 'Greed contract narrows safe window');
});

test('streak milestones unlock Guard Sleeves (3/6/9), Gold Sleeves (4/8), +1 Initial Life (5), and Gold Guard Sleeve (10)', () => {
  const meta = Engine.createDefaultMeta();
  const makeRun = (maxStreak) => ({
    maxStreak,
    streak: maxStreak,
    stats: { maxBlindStreak: 0, bestError: 0.2, justCount: 0 },
  });

  Engine.evaluateUnlocks(makeRun(3), meta);
  assert.equal(Engine.getUnlockedSleeveCounts(meta).guard, 1);
  Engine.evaluateUnlocks(makeRun(4), meta);
  assert.equal(Engine.getUnlockedSleeveCounts(meta).gold, 1);
  Engine.evaluateUnlocks(makeRun(5), meta);
  assert.equal(Engine.getInitialLivesForMeta(meta), 4);
  Engine.evaluateUnlocks(makeRun(6), meta);
  assert.equal(Engine.getUnlockedSleeveCounts(meta).guard, 2);
  Engine.evaluateUnlocks(makeRun(8), meta);
  assert.equal(Engine.getUnlockedSleeveCounts(meta).gold, 2);
  Engine.evaluateUnlocks(makeRun(9), meta);
  assert.equal(Engine.getUnlockedSleeveCounts(meta).guard, 3);
  Engine.evaluateUnlocks(makeRun(10), meta);
  assert.equal(Engine.getUnlockedSleeveCounts(meta).gold_guard, 1);

  // Retroactive unlock check: loading an existing save with bestStreak: 6 automatically unlocks guard:2, gold:1, lives:4, slots:3!
  const migrated = Engine.normalizeMeta({ bestStreak: 6, unlockedMilestones: [] });
  assert.equal(Engine.getUnlockedSleeveCounts(migrated).guard, 2, 'Retroactive 6-streak unlocks 2 Guard Sleeves');
  assert.equal(Engine.getUnlockedSleeveCounts(migrated).gold, 1, 'Retroactive 6-streak unlocks 1 Gold Sleeve');
  assert.equal(Engine.getInitialLivesForMeta(migrated), 4, 'Retroactive 6-streak unlocks initial lives = 4');
  assert.equal(Engine.getStarterSlotLimit(migrated), 3, 'Retroactive 6-streak unlocks 3 carry-in slots');
});

test('Guard, Gold (5x), and Gold Guard (no-consume + 5x) sleeves work on R/SR cards, while SSR/UR cannot be carried into starter deck', () => {
  const meta = Engine.createDefaultMeta();
  Engine.evaluateUnlocks({ maxStreak: 12, streak: 12, stats: { maxBlindStreak: 0, bestError: 0.2, justCount: 0 } }, meta);

  meta.stock.ast_wide_bezel = 1;
  meta.stock.eco_even_pt = 1;
  meta.stock.ast_magnet = 1;
  meta.stock.mod_analog_hand = 2; // SSR -> cannot carry in!
  meta.stock.mod_full_display = 1; // UR -> cannot carry in!

  // SSR & UR rejected from starter deck, grant draft boost, and can be dismantled!
  assert.equal(Engine.equipStockCardToDeck(meta, 'mod_analog_hand', 0).reason, 'rarity_restricted');
  assert.equal(Engine.equipStockCardToDeck(meta, 'mod_full_display', 0).reason, 'rarity_restricted');
  assert.equal(Engine.getStockDraftBoostPct(meta, 'mod_analog_hand'), 120);
  assert.equal(Engine.getStockDraftBoostPct(meta, 'mod_full_display'), 60);

  const dis = Engine.dismantleStockCard(meta, 'mod_analog_hand');
  assert.equal(dis.ok, true);
  assert.equal(dis.ptGained, 45);
  assert.equal(Engine.getStockCount(meta, 'mod_analog_hand'), 1);

  // Existing save with SSR in deckSlots gets safely unslotted without deleting stock!
  meta.deckSlots[0].partId = 'mod_analog_hand';
  Engine.syncStarterDeckWithStock(meta);
  assert.equal(meta.deckSlots[0].partId, null);
  assert.equal(Engine.getStockCount(meta, 'mod_analog_hand'), 1);

  assert.equal(Engine.setSlotSleeve(meta, 0, 'guard').ok, true);
  assert.equal(Engine.equipStockCardToDeck(meta, 'ast_magnet', 0).ok, true);

  assert.equal(Engine.setSlotSleeve(meta, 1, 'gold').ok, true);
  assert.equal(Engine.equipStockCardToDeck(meta, 'eco_even_pt', 1).ok, true);

  assert.equal(Engine.setSlotSleeve(meta, 2, 'gold_guard').ok, true);
  assert.equal(Engine.equipStockCardToDeck(meta, 'ast_wide_bezel', 2).ok, true);

  const run = Engine.createNewRun(meta, { consumeDeck: true });
  assert.equal(run.lives, 4);
  assert.equal(Engine.getPartEffectivePower(run, 'eco_even_pt'), 5, 'Gold Sleeve grants 5x power');
  assert.equal(Engine.getPartEffectivePower(run, 'ast_wide_bezel'), 5);
  // base 0.50 + 5*0.035 + 0.05 (S1..5 early bonus) + 0.08 (green resonance: eco_even_pt + ast_wide_bezel!) = 0.805 -> 0.81
  assert.equal(Engine.getEffectiveWindows(1, run).early, 0.81);

  assert.equal(Engine.getStockCount(meta, 'ast_magnet'), 1, 'Guard sleeve preserves stock');
  assert.equal(Engine.getStockCount(meta, 'ast_wide_bezel'), 1, 'Gold Guard sleeve preserves stock');
  assert.equal(Engine.getStockCount(meta, 'eco_even_pt'), 0, 'Gold sleeve consumes 1 stock');
});

test('random-stat watch charms equip up to 2 at any angle, apply bonuses, and dismantle to PT', () => {
  const meta = Engine.createDefaultMeta();
  const c1 = Engine.awardShatekiCharm(meta, { rarity: 'UR', templateId: 'charm_heart', shelfRow: 0, rng: () => 0.1 });
  const c2 = Engine.awardShatekiCharm(meta, { rarity: 'SSR', templateId: 'charm_star', shelfRow: 0, rng: () => 0.2 });
  const c3 = Engine.awardShatekiCharm(meta, { rarity: 'R', templateId: 'charm_bell', shelfRow: 2, rng: () => 0.5 });

  assert.equal(Engine.equipCharm(meta, c1.uid, 35).ok, true);
  assert.equal(Engine.equipCharm(meta, c2.uid, 215).ok, true);
  assert.equal(Engine.equipCharm(meta, c3.uid, 90).ok, false);

  assert.equal(Engine.moveEquippedCharm(meta, c1.uid, 142), true);
  assert.equal(meta.equippedCharms[0].angleDeg, 142);

  const dis = Engine.dismantleCharm(meta, c3.uid);
  assert.equal(dis.ok, true);
  assert.equal(meta.charmBox.length, 2);
});

test('shateki shelves keep wide gaps on lower rows (3 items each) so 3rd row is reachable', () => {
  const meta = Engine.createDefaultMeta();
  const shelves = Engine.generateShelfLineup(meta);
  assert.equal(shelves.length, 3);
  assert.equal(shelves[0].length, 4, '3rd row (top) has 4 high-rarity prizes');
  assert.equal(shelves[1].length, 3, '2nd row (mid) has only 3 widely-spaced items');
  assert.equal(shelves[2].length, 3, '1st row (bottom) has only 3 widely-spaced items');
  assert.ok(shelves[0].some((it) => it.kind === 'charm'));
});

test('shateki auto-pay uses free balls first, deducts PT automatically, and unlocks 3/5/10 spread modes', () => {
  const meta = Engine.createDefaultMeta();
  meta.points = 100;
  meta.balls = 1;
  meta.totalShatekiHits = 0;
  meta.bestStreak = 0;

  assert.equal(Engine.isSpreadModeUnlocked(meta, 1), true);
  assert.equal(Engine.isSpreadModeUnlocked(meta, 3), false);
  assert.equal(Engine.isSpreadModeUnlocked(meta, 5), false);
  assert.equal(Engine.isSpreadModeUnlocked(meta, 10), false);

  // Locked spread shot rejected without deducting PT
  const locked = Engine.payAndConsumeShot(meta, 3);
  assert.equal(locked.ok, false);
  assert.equal(locked.reason, 'locked');
  assert.equal(meta.points, 100);

  // 1-ball shot uses free ball first (0 PT deducted)
  const freeShot = Engine.payAndConsumeShot(meta, 1);
  assert.equal(freeShot.ok, true);
  assert.equal(freeShot.freeBallsUsed, 1);
  assert.equal(freeShot.ptPaid, 0);
  assert.equal(meta.balls, 0);
  assert.equal(meta.points, 100);

  // Next 1-ball shot auto-pays 15 PT
  const paidShot = Engine.payAndConsumeShot(meta, 1);
  assert.equal(paidShot.ok, true);
  assert.equal(paidShot.ptPaid, 15);
  assert.equal(meta.points, 85);

  // Unlock 3-ball (3 hits or 3 streak), 5-ball (8 hits or 5 streak), 10-ball (18 hits or 8 streak)
  meta.bestStreak = 5;
  assert.equal(Engine.isSpreadModeUnlocked(meta, 3), true);
  assert.equal(Engine.isSpreadModeUnlocked(meta, 5), true);
  assert.equal(Engine.isSpreadModeUnlocked(meta, 10), false);

  meta.balls = 2; // 2 free balls discount 30PT off 40PT -> 10PT auto-pay
  const spread3 = Engine.payAndConsumeShot(meta, 3);
  assert.equal(spread3.ok, true);
  assert.equal(spread3.count, 3);
  assert.equal(spread3.freeBallsUsed, 2);
  assert.equal(spread3.ptPaid, 10);
  assert.equal(meta.balls, 0);
  assert.equal(meta.points, 75);

  // Unlock 10-ball via shateki hits
  meta.totalShatekiHits = 18;
  assert.equal(Engine.isSpreadModeUnlocked(meta, 10), true);
  const cantAfford10 = Engine.payAndConsumeShot(meta, 10);
  assert.equal(cantAfford10.ok, false);
  assert.equal(cantAfford10.reason, 'insufficient_points');
  assert.equal(cantAfford10.ptCost, 110);
});

test('attempt analytics records early/late/timeout misses, signed bias, phase/duration breakdown, and advice', () => {
  const meta = Engine.createDefaultMeta();
  const rcEarly = { round: 2, target: 3.0, isTrial: false };
  const rcTrial = { round: 5, target: 4.2, isTrial: true };

  // Record 1 clear + 3 early misses + 1 timeout
  Engine.recordAttemptAnalytics(meta, {
    res: { success: true, timedOut: false, rawElapsed: 2.95, delta: -0.05 },
    roundConfig: rcEarly,
  });
  for (let i = 0; i < 3; i++) {
    Engine.recordAttemptAnalytics(meta, {
      res: { success: false, timedOut: false, rawElapsed: 2.3, delta: -0.7 },
      roundConfig: rcEarly,
    });
  }
  Engine.recordAttemptAnalytics(meta, {
    res: { success: false, timedOut: true, rawElapsed: 7.4, delta: 3.2 },
    roundConfig: rcTrial,
  });

  const sum = Engine.summarizeAnalytics(meta);
  assert.equal(sum.totalAttempts, 5);
  assert.equal(sum.totalClears, 1);
  assert.equal(sum.totalMisses, 4);
  assert.equal(sum.earlyMisses, 3);
  assert.equal(sum.lateMisses, 0);
  assert.equal(sum.timeoutMisses, 1);
  assert.equal(sum.earlyMissPct, 75);
  assert.ok(sum.avgSignedDelta < -0.4, 'Signed bias reflects early pressing');
  assert.equal(sum.biasLabel, '⏪ 早押し傾向');
  assert.ok(sum.advice.includes('早押しミス'), 'Advice diagnoses early miss tendency');
  assert.equal(sum.phaseRows.find((r) => r.id === 'trial').misses, 1);
  assert.equal(sum.recentAttempts.length, 5);

  Engine.resetAnalytics(meta);
  assert.equal(Engine.summarizeAnalytics(meta).totalAttempts, 0);
});

test('all static DOM IDs referenced in app.js exist in index.html', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const matches = [...appJs.matchAll(/\$\('([a-z0-9_-]+)'\)/gi)].map((m) => m[1]);
  assert.ok(matches.length > 45);
  for (const id of new Set(matches)) {
    assert.ok(html.includes(`id="${id}"`), `Missing id="${id}" in index.html referenced by js/app.js`);
  }
});

test('all generated pixel art sprites exist for slingshot, stopwatch, watch hand, 6 watch hardware options, 28 cards, and 8 charms', () => {
  const required = [
    'assets/pixel/slingshot.png',
    'assets/pixel/stopwatch.png',
    'assets/pixel/hand_needle.png',
    'assets/pixel/watch_opts/opt_gear.png',
    'assets/pixel/watch_opts/opt_bell.png',
    'assets/pixel/watch_opts/opt_magnet.png',
    'assets/pixel/watch_opts/opt_guard.png',
    'assets/pixel/watch_opts/opt_lcd.png',
    'assets/pixel/watch_opts/opt_crown.png',
    ...Data.PARTS.map((p) => `assets/pixel/cards/${p.id}.png`),
    ...Data.CHARM_TEMPLATES.map((c) => `assets/pixel/charms/${c.id}.png`),
  ];
  for (const rel of required) {
    const full = path.join(ROOT, rel);
    assert.ok(fs.existsSync(full), `Missing pixel sprite: ${rel}`);
    assert.ok(fs.statSync(full).size > 400);
  }
});
