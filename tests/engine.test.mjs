import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import '../js/data.js';
import '../js/story_events.js';
import '../js/random_events.js';
import '../js/engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const Data = globalThis.ChronoData;
const Engine = globalThis.ChronoEngine;

test('all 52 MTG cards have valid 5-color archetypes, typeLine, flavor, statBadge, and are reachable', () => {
  assert.equal(Data.PARTS.length, 52);
  assert.equal(Data.PARTS[0].cardNo, '01/52');
  assert.equal(Data.PARTS[51].cardNo, '52/52');

  const archCounts = { early: 0, mid: 0, late: 0, precision: 0, risk: 0 };
  for (const p of Data.PARTS) {
    assert.ok(Data.ARCHETYPES[p.archetype], `Part ${p.id} has valid archetype`);
    assert.ok(p.typeLine && p.typeLine.length > 0, `Part ${p.id} has MTG typeLine`);
    assert.ok(p.flavor && p.flavor.length > 0, `Part ${p.id} has flavor text`);
    assert.ok(typeof p.statBadge === 'function' && p.statBadge(1).length > 0);
    archCounts[p.archetype]++;
  }
  for (const [k, cnt] of Object.entries(archCounts)) {
    assert.ok(cnt >= 7, `Archetype ${k} should have >=7 cards (got ${cnt})`);
  }

  const reachable = new Set(Data.PARTS.filter((p) => p.defaultUnlocked).map((p) => p.id));
  for (const ms of Data.UNLOCK_MILESTONES) {
    for (const pid of ms.unlockParts || []) reachable.add(pid);
  }
  assert.equal(reachable.size, 52);
});

test('display & needle rules: mod_whole_sec at 1.00s, mod_tenth_digit at 0.55s, mod_analog_hand full needle (3-slot SSR cost), mod_full_display 1.40x & -0.06s', () => {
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

  // mod_analog_hand is upgraded to UR (4 slots) with 70% needle blackout & -0.03s OK window restriction!
  const runHand = Engine.createNewRun();
  Engine.applyStageChoice(runHand, 'mod_analog_hand');
  assert.equal(Data.PART_MAP.mod_analog_hand.rarity, 'UR');
  assert.equal(Engine.getCardSlotCost('mod_analog_hand'), 4);
  assert.equal(Engine.getClockDisplayState(rc, 2.0, runHand, {}).showHand, true);
  const handLate = Engine.getClockDisplayState(rc, 2.15, runHand, {});
  assert.equal(handLate.showHand, false);
  assert.equal(handLate.handBlackedOut, true);
  assert.ok(
    Engine.getEffectiveWindows(1, runHand).early < Engine.getEffectiveWindows(1, Engine.createNewRun()).early,
    'mod_analog_hand narrows OK window by -0.01s'
  );

  // mod_full_display: 1.40x speed & -0.06s narrower window; sloppy stop (-22%) vs precision ±0.04s (1.45x + free ball!)
  const runFull = Engine.createNewRun();
  Engine.applyStageChoice(runFull, 'mod_full_display');
  assert.equal(Engine.computeClockSpeed(rc, 1.0, runFull, {}), 1.4);
  assert.equal(Engine.getEffectiveWindows(1, runFull).early, 0.42);

  const runPlain = Engine.createNewRun();
  const ptPlainSloppy = Engine.evaluateAttempt({ rawElapsed: 3.25, roundConfig: rc, run: runPlain }).pointsEarned;
  const ptFullSloppy = Engine.evaluateAttempt({ rawElapsed: 3.25, roundConfig: rc, run: runFull, wasBlinded: false }).pointsEarned;
  assert.ok(ptFullSloppy < ptPlainSloppy, 'mod_full_display penalizes sloppy stops (-22%)');

  const resFullExact = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc, run: runFull, wasBlinded: false });
  const ptPlainExact = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc, run: runPlain }).pointsEarned;
  assert.ok(resFullExact.pointsEarned >= ptPlainExact * 1.4, 'mod_full_display rewards ±0.04s precision with 1.45x score');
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

  // 🟡UR ast_zero_miracle triggers on .50 too, adds +0.07s magnet & +2 balls!
  const runZero = Engine.createNewRun();
  Engine.applyStageChoice(runZero, 'ast_zero_miracle');
  assert.equal(Engine.getMagnetAssist(runZero), 0.07);
  const mir = Engine.evaluateAttempt({ rawElapsed: 1.5, roundConfig: rc3, run: runZero });
  assert.equal(mir.success, true);
  assert.equal(mir.grade, 'JUST');
  assert.equal(mir.bonusBallsEarned, 2);

  // 🟣UR eco_golden_all grants +1 cyan heart (rewind) and 2.0x multiplier from Stage 6!
  const runCrown = Engine.createNewRun();
  Engine.applyStageChoice(runCrown, 'eco_golden_all');
  assert.equal(runCrown.rewindCharges, 1);
  const rc6 = { round: 6, target: 3.0, baseSpeed: 1.0, speedMode: 'constant' };
  const plain6 = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc6, run: Engine.createNewRun() }).pointsEarned;
  const crown6 = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc6, run: runCrown }).pointsEarned;
  assert.ok(crown6 >= plain6 * 1.95);
});

test('5-color build archetypes trigger resonance synergies across early, mid, late, precision, and risk builds', () => {
  // 🟢 Early Build (2+ green cards): STAGE 1..4 safe window!
  const runEarly = Engine.createNewRun();
  Engine.applyStageChoice(runEarly, 'ast_wide_bezel');
  Engine.applyStageChoice(runEarly, 'eco_even_pt');
  assert.equal(Engine.getActiveArchetypes(runEarly).has('early'), true);
  const wEarly1 = Engine.getEffectiveWindows(1, runEarly).early;
  // base 0.48 + wide 0.03 + wide early bonus 0.03 + opening resonance 0.09 + eco_even_pt passive 0.015 = 0.645 -> 0.65
  assert.equal(wEarly1, 0.65);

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

test('streak milestones unlock Guard Sleeves (3/6/9), Gold Sleeves (4/8), +1 Initial Life (5), and Ura S10 unlocks Gold Guard Sleeve', () => {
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
  assert.equal(Engine.getUnlockedSleeveCounts(meta).gold_guard, 0, 'Normal 10-streak does NOT unlock Gold Guard (moved to Ura S10!)');
  Engine.evaluateUnlocks({ mode: 'ura', victory: true, maxStreak: 10, streak: 10, stats: { maxBlindStreak: 0, bestError: 0.2, justCount: 0 } }, meta);
  assert.equal(Engine.getUnlockedSleeveCounts(meta).gold_guard, 1, 'Ura Stage 10 clear unlocks Gold Guard Sleeve!');

  // Retroactive unlock check: loading an existing save with bestStreak: 6 automatically unlocks guard:2, gold:1, lives:4, slots:3!
  const migrated = Engine.normalizeMeta({ bestStreak: 6, unlockedMilestones: [] });
  assert.equal(Engine.getUnlockedSleeveCounts(migrated).guard, 2, 'Retroactive 6-streak unlocks 2 Guard Sleeves');
  assert.equal(Engine.getUnlockedSleeveCounts(migrated).gold, 1, 'Retroactive 6-streak unlocks 1 Gold Sleeve');
  assert.equal(Engine.getInitialLivesForMeta(migrated), 4, 'Retroactive 6-streak unlocks initial lives = 4');
  assert.equal(Engine.getStarterSlotLimit(migrated), 3, 'Retroactive 6-streak unlocks 3 carry-in slots');
});

test('Guard, Gold (2x), and Gold Guard sleeves start at 0 unlocked and work with slot-cost system (R:1/SR:2/SSR:3/UR:4) and UR 1-charm-slot rule', () => {
  const meta = Engine.createDefaultMeta();
  // Starts with 0 sleeves unlocked until earned via achievements!
  assert.deepEqual(Engine.getUnlockedSleeveCounts(meta), { guard: 0, gold: 0, gold_guard: 0 });
  assert.equal(Engine.isBonusShatekiUnlocked(meta), false, 'Bonus shateki starts locked until achievement');

  Engine.evaluateUnlocks({ mode: 'ura', maxStreak: 10, streak: 10, victory: true, stats: { maxBlindStreak: 0, bestError: 0.2, justCount: 0 } }, meta);

  meta.stock.ast_wide_bezel = 1; // R (1枠)
  meta.stock.eco_even_pt = 1; // R (1枠)
  meta.stock.ast_magnet = 1; // R (1枠)
  meta.stock.mod_metronome = 1; // SR (2枠)
  meta.stock.mod_tenth_digit = 2; // SSR (3枠)
  meta.stock.mod_analog_hand = 1; // UR (4枠)
  meta.stock.mod_full_display = 1; // UR (4枠)

  // R=1, SR=2, SSR=3, UR=4 slot costs
  assert.equal(Engine.getCardSlotCost('ast_wide_bezel'), 1);
  assert.equal(Engine.getCardSlotCost('mod_metronome'), 2);
  assert.equal(Engine.getCardSlotCost('mod_tenth_digit'), 3);
  assert.equal(Engine.getCardSlotCost('mod_analog_hand'), 4);
  assert.equal(Engine.getCardSlotCost('mod_full_display'), 4);

  // SSR (3枠) fills all 3 starter slots, blocking additional cards
  assert.equal(Engine.equipStockCardToDeck(meta, 'mod_tenth_digit', 0).ok, true);
  assert.equal(Engine.getUsedStarterSlotCost(meta), 3);
  assert.equal(Engine.equipStockCardToDeck(meta, 'ast_wide_bezel').reason, 'slots_full');
  Engine.removeDeckSlot(meta, 0);

  // UR (4枠) requires 1 free charm slot; blocked when 2 charms are equipped!
  const c1 = Engine.awardShatekiCharm(meta, { rarity: 'R', templateId: 'charm_star', shelfRow: 2, rng: () => 0.1 });
  const c2 = Engine.awardShatekiCharm(meta, { rarity: 'R', templateId: 'charm_bell', shelfRow: 2, rng: () => 0.2 });
  assert.equal(Engine.equipCharm(meta, c1.uid).ok, true);
  assert.equal(Engine.equipCharm(meta, c2.uid).ok, true);
  assert.equal(Engine.equipStockCardToDeck(meta, 'mod_full_display').reason, 'need_charm_slot');

  // Unequip 1 charm -> UR (4枠) succeeds, reducing max charms from 2 to 1 & expanding starter limit to 4!
  assert.equal(Engine.unequipCharm(meta, c2.uid), true);
  const urEq = Engine.equipStockCardToDeck(meta, 'mod_full_display');
  assert.equal(urEq.ok, true);
  assert.equal(urEq.usedUrCharmSlot, true);
  assert.equal(Engine.isStarterUsingUrCharmSlot(meta), true);
  assert.equal(Engine.getMaxEquippedCharms(meta), 1);
  assert.equal(Engine.getStarterSlotLimit(meta), 4);
  assert.equal(Engine.equipCharm(meta, c2.uid).ok, false, 'Cannot equip 2nd charm while UR uses 1 charm slot');

  // Run starting with UR gets 7 total slots (4 starter + 3 mid-run) and can replace initial UR mid-run!
  const urRun = Engine.createNewRun(meta, { consumeDeck: false });
  assert.equal(Engine.getRunSlotCapacity(urRun), 7);
  assert.equal(Engine.getRunUsedSlots(urRun), 4);
  assert.equal(Engine.applyStageChoice(urRun, 'mod_tenth_digit').ok, true); // 4 + 3 = 7
  assert.equal(Engine.applyStageChoice(urRun, 'ast_magnet').reason, 'slots_full');
  const swapped = Engine.replaceRunCardsAndApply(urRun, ['mod_full_display'], 'ast_magnet');
  assert.equal(swapped.ok, true);
  assert.equal(Engine.hasPart(urRun, 'mod_full_display'), false, 'Initial card can be replaced mid-run');
  assert.equal(Engine.hasPart(urRun, 'ast_magnet'), true);

  // Clean deck -> test 3x R cards with Guard, Gold (2x), and Gold Guard sleeves!
  Engine.removeDeckSlot(meta, 0);
  Engine.unequipCharm(meta, c1.uid);
  assert.equal(Engine.setSlotSleeve(meta, 0, 'guard').ok, true);
  assert.equal(Engine.equipStockCardToDeck(meta, 'ast_magnet', 0).ok, true);
  assert.equal(Engine.setSlotSleeve(meta, 1, 'gold').ok, true);
  assert.equal(Engine.equipStockCardToDeck(meta, 'eco_even_pt', 1).ok, true);
  assert.equal(Engine.setSlotSleeve(meta, 2, 'gold_guard').ok, true);
  assert.equal(Engine.equipStockCardToDeck(meta, 'ast_wide_bezel', 2).ok, true);

  const run = Engine.createNewRun(meta, { consumeDeck: true });
  assert.equal(run.lives, 4);
  assert.equal(Engine.getRunSlotCapacity(run), 6);
  assert.equal(Engine.getRunUsedSlots(run), 3);
  assert.equal(Engine.getPartEffectivePower(run, 'eco_even_pt'), 2, 'Gold Sleeve grants 2x power');
  assert.equal(Engine.getPartEffectivePower(run, 'ast_wide_bezel'), 2);
  // base 0.48 + wide(2*0.03) + early bonus 0.03 + opening resonance 0.09 + eco_even_pt passive 0.015 = 0.675 -> 0.68
  assert.equal(Engine.getEffectiveWindows(1, run).early, 0.68);
  // Leveling up already-owned card costs 0 extra slots!
  assert.equal(Engine.canFitCardInRun(run, 'ast_magnet'), true);
  assert.equal(Engine.applyStageChoice(run, 'ast_magnet').ok, true);
  assert.equal(Engine.getRunUsedSlots(run), 3, 'LvUP costs 0 extra slots');

  assert.equal(Engine.getStockCount(meta, 'ast_magnet'), 1, 'Guard sleeve preserves stock');
  assert.equal(Engine.getStockCount(meta, 'ast_wide_bezel'), 1, 'Gold Guard sleeve preserves stock');
  assert.equal(Engine.getStockCount(meta, 'eco_even_pt'), 0, 'Gold sleeve consumes 1 stock');
});

test('10-stage point-clear quota, doubling combo (x1..x16), top-5 scoring cap, and STAGE 10 5x JUST victory (without trial score inflation)', () => {
  assert.equal(Data.STAGE_QUOTAS.length, 10);
  assert.equal(Engine.getStageQuota(1), 80);
  assert.equal(Engine.getStageQuota(10), 5800);
  // Bare-handed runs keep the lighter curve so five JUSTs still clear STAGE 10
  assert.equal(Engine.getStageQuota(10, Engine.createNewRun()), 3100);

  // STAGE 10 (including trial countdown gimmick!) pure no-card JUST x5 consecutive = 100 + 200 + 400 + 800 + 1600 = 3,100 -> VICTORY!
  const run10 = Engine.createNewRun();
  run10.lives = 5;
  Engine.initStageState(run10, 10);
  const rc10 = Engine.generateRoundConfig(10, run10, () => 0.5);
  assert.equal(rc10.isTrial, true, 'Stage 10 is a trial gimmick stage');
  assert.equal(rc10.countdown, true, 'Stage 10 uses countdown gimmick');
  const expectedEarned = [100, 200, 400, 800, 1600];
  let lastStageRes = null;
  for (let i = 0; i < 5; i++) {
    assert.equal(Engine.getNextComboMult(run10), Math.pow(2, i));
    const evalRes = Engine.evaluateAttempt({ rawElapsed: rc10.target, roundConfig: rc10, run: run10 });
    assert.equal(evalRes.grade, 'JUST');
    assert.equal(evalRes.stagePointsEarned, expectedEarned[i], 'Trial stage does NOT inflate stage clear score');
    assert.equal(evalRes.freeTicketsEarned, 1, 'Trial stage awards +1 free ticket');
    lastStageRes = Engine.applyStageAttempt(run10, evalRes);
    if (i < 4) assert.equal(lastStageRes.outcome, 'next_try');
  }
  assert.equal(run10.stageScore, 3100);
  assert.equal(lastStageRes.outcome, 'victory');
  assert.equal(run10.victory, true);

  // Top-5 cap: when lives = 6, 6th hit only replaces lowest of top 5 (never sums 6 stops!)
  assert.equal(Engine.computeTopScoredSum([25, 50, 100, 200, 400, 800], 5), 1550);

  // STAGE 1..7: 5 consecutive hits (x1..x16) is max multiplier; 6th consecutive hit resets to x1!
  const run7 = Engine.createNewRun();
  run7.lives = 6;
  Engine.initStageState(run7, 7);
  const rc7 = { round: 7, target: 3.0, baseSpeed: 1.0, speedMode: 'constant', isTrial: false };
  // Hit 1 = SAFE (30 x1 = 30), Hits 2..5 = JUST (200, 400, 800, 1600), Hit 6 = JUST (100 x1 = 100 -> replaces 30!)
  const s7Deltas = [3.15, 3.0, 3.0, 3.0, 3.0, 3.0];
  const s7ExpectedMults = [1, 2, 4, 8, 16, 1];
  for (let i = 0; i < 6; i++) {
    assert.equal(Engine.getNextComboMult(run7), s7ExpectedMults[i]);
    const ev = Engine.evaluateAttempt({ rawElapsed: s7Deltas[i], roundConfig: rc7, run: run7 });
    assert.equal(ev.comboDoublingMult, s7ExpectedMults[i]);
    Engine.applyStageAttempt(run7, ev);
  }
  assert.equal(run7.stageRawScore, 3100, 'S1..7 6th hit resets to x1 and cleanly replaces weak 1st hit without exceeding x31');

  // STAGE 8..10: 6th consecutive hit stays at x16, replacing 1st x1 hit via top-5 scoring (max x46)!
  const run8 = Engine.createNewRun();
  run8.lives = 6;
  Engine.initStageState(run8, 8);
  const rc8b = { round: 8, target: 3.0, baseSpeed: 1.0, speedMode: 'constant', isTrial: false };
  const s8ExpectedMults = [1, 2, 4, 8, 16, 16];
  for (let i = 0; i < 6; i++) {
    assert.equal(Engine.getNextComboMult(run8), s8ExpectedMults[i]);
    const ev = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc8b, run: run8 });
    assert.equal(ev.comboDoublingMult, s8ExpectedMults[i]);
    Engine.applyStageAttempt(run8, ev);
  }
  assert.equal(run8.stageRawScore, 4600, 'S8..10 6th hit stays at x16, replacing 1st x1 hit for 4,600 (x46)');

  // Cyan heart (rewind) preserves both tries and doubling combo, while normal miss resets combo to x1!
  const runMiss = Engine.createNewRun();
  runMiss.lives = 4;
  runMiss.rewindCharges = 1;
  Engine.initStageState(runMiss, 4); // quota 600
  const rc4 = { round: 4, target: 3.0, baseSpeed: 1.0, speedMode: 'constant', isTrial: false };
  const hit1 = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc4, run: runMiss });
  assert.equal(Engine.applyStageAttempt(runMiss, hit1).outcome, 'next_try');
  assert.equal(Engine.getNextComboMult(runMiss), 2);

  // Miss with cyan heart -> rewind keeps combo x2 and triesUsed = 1!
  const miss1 = Engine.evaluateAttempt({ rawElapsed: 1.0, roundConfig: rc4, run: runMiss });
  assert.equal(Engine.applyStageAttempt(runMiss, miss1).outcome, 'rewind');
  assert.equal(Engine.getNextComboMult(runMiss), 2);
  assert.equal(runMiss.stageTriesUsed, 1);

  // Miss without cyan heart -> miss_continue uses try and resets doubling combo back to x1!
  const miss2 = Engine.evaluateAttempt({ rawElapsed: 1.0, roundConfig: rc4, run: runMiss });
  assert.equal(Engine.applyStageAttempt(runMiss, miss2).outcome, 'miss_continue');
  assert.equal(Engine.getNextComboMult(runMiss), 1);
  assert.equal(runMiss.stageTriesUsed, 2);
});

test('bonus shateki unlocks via achievement, escalates cost per volley with big 5/10-ball discounts, and grants run-only instant prizes', () => {
  const meta = Engine.createDefaultMeta();
  const run = Engine.createNewRun(meta);
  const rc1 = { round: 1, target: 3.0, baseSpeed: 1.0, speedMode: 'constant', isTrial: false };

  // Locked initially!
  assert.equal(Engine.isBonusShatekiUnlocked(meta), false);
  assert.equal(Engine.payAndConsumeRunShatekiShot(run, meta, 1).reason, 'bonus_locked');

  // Unlock Bonus Shateki & 5/10-ball spread via milestones!
  meta.bestStreak = 8;
  Engine.evaluateUnlocks(null, meta);
  assert.equal(Engine.isBonusShatekiUnlocked(meta), true);
  assert.equal(Engine.isSpreadModeUnlocked(meta, 5), true);
  assert.equal(Engine.isSpreadModeUnlocked(meta, 10), true);

  // Stop 1 + Stop 2 + Stop 3 on STAGE 1: JUST (100) + JUST x2 (200) + JUST x4 (400) = 700/80
  const hit1 = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc1, run });
  assert.equal(Engine.applyStageAttempt(run, hit1, meta).outcome, 'quota_met_continue');
  const hit2 = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc1, run });
  assert.equal(Engine.applyStageAttempt(run, hit2, meta).outcome, 'quota_met_continue');
  const hit3 = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc1, run });
  assert.equal(Engine.applyStageAttempt(run, hit3, meta).outcome, 'quota_met_final');
  assert.equal(run.stageScore, 700);

  // Verify 1st volley costs on STAGE 1 (quota=80): steep high-cost tuning 1=350, 5=1900, 10=4800!
  assert.equal(Engine.getRunShatekiShotCost(run, meta, 1).scoreCost, 350);
  assert.equal(Engine.getRunShatekiShotCost(run, meta, 5).scoreCost, 1900);
  assert.equal(Engine.getRunShatekiShotCost(run, meta, 10).scoreCost, 4800);

  // 1st volley (1-ball = 350) -> 350/80; 2nd volley (x1.8) escalates to 630!
  const shot1 = Engine.payAndConsumeRunShatekiShot(run, meta, 1);
  assert.equal(shot1.ok, true);
  assert.equal(shot1.scorePaid, 350);
  assert.equal(run.stageScore, 350);
  assert.equal(Engine.getRunShatekiShotCost(run, meta, 1).scoreCost, 630, '2nd volley cost escalates (x1.8)!');
  assert.equal(Engine.getRunShatekiShotCost(run, meta, 10).scoreCost, 8640);

  // Instant card & charm apply to run ONLY, leaving meta.stock & meta.charmBox untouched!
  const instCard = Engine.awardInstantRunCard(run, 'ast_magnet');
  assert.equal(instCard.status, 'equipped');
  assert.equal(Engine.getStockCount(meta, 'ast_magnet'), 0);

  const instCharm = Engine.awardInstantRunCharm(run, { rarity: 'SR', templateId: 'charm_star', shelfRow: 1, rng: () => 0.2 });
  assert.equal(instCharm.ok, true);
  assert.equal(instCharm.charm.isInstant, true);
  assert.equal(meta.charmBox.length, 0);

  // Next stage resets volley count back to 1st volley AND scales with Stage 2 quota (floor 350)!
  Engine.initStageState(run, 2);
  assert.equal(run.stageBonusShotsTaken, 0);
  assert.equal(Engine.getRunShatekiShotCost(run, meta, 1).scoreCost, 350);

  // Risky shave below quota triggers funny gambler stat! (S2 quota=160, 1-ball=350)
  run.stageHitScores = [420];
  Engine.recomputeStageScore(run);
  const risky = Engine.payAndConsumeRunShatekiShot(run, meta, 1);
  assert.equal(risky.ok, true);
  assert.equal(risky.droppedBelowQuota, true);
  assert.equal(meta.funStats.shavedBelowQuota, 1);
  assert.equal(Engine.completeCurrentStage(run, meta).reason, 'below_quota');

  // Verify once-cleared stage loses clear status if shaved below quota, and results in GAME OVER if not recovered!
  meta.nextRunConditionId = 'calm';
  const runRevoke = Engine.createNewRun(meta);
  const rc1r = { round: 1, target: 3.0, baseSpeed: 1.0, speedMode: 'constant', isTrial: false };
  // Hit 1: JUST (100) + Hit 2: JUST x2 (200) -> boost to 400/80 (2 tries left) -> quota met!
  const rHit1 = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc1r, run: runRevoke });
  assert.equal(Engine.applyStageAttempt(runRevoke, rHit1, meta).outcome, 'quota_met_continue');
  const rHit2 = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc1r, run: runRevoke });
  assert.equal(Engine.applyStageAttempt(runRevoke, rHit2, meta).outcome, 'quota_met_continue');
  runRevoke.stageHitScores = [400];
  Engine.recomputeStageScore(runRevoke);
  assert.equal(Engine.getRunShatekiBudget(runRevoke).isQuotaMet, true);
  // Shave 350 points in Bonus Shateki -> drops to 50/80 -> NO LONGER CLEARED!
  const shaved = Engine.payAndConsumeRunShatekiShot(runRevoke, meta, 1);
  assert.equal(shaved.droppedBelowQuota, true);
  assert.equal(runRevoke.stageScore, 400 - shaved.scorePaid);
  assert.equal(Engine.getRunShatekiBudget(runRevoke).isQuotaMet, false);
  assert.equal(Engine.completeCurrentStage(runRevoke, meta).reason, 'below_quota');
  // Miss all remaining tries (initialLives=4 after 5-streak unlock -> 2 tries left) -> GAME OVER!
  const rMiss = Engine.evaluateAttempt({ rawElapsed: 0.5, roundConfig: rc1r, run: runRevoke });
  assert.equal(Engine.applyStageAttempt(runRevoke, rMiss, meta).outcome, 'miss_continue');
  assert.equal(Engine.applyStageAttempt(runRevoke, rMiss, meta).outcome, 'game_over');

  // Slot-full instant card queues for swap and cleanly replaces via replaceRunCardsAndApply!
  Engine.applyStageChoice(run, 'mod_full_display'); // 1 (magnet) + 4 = 5/6
  Engine.applyStageChoice(run, 'eco_even_pt'); // 5 + 1 = 6/6 full!
  const fullHit = Engine.awardInstantRunCard(run, 'mod_metronome'); // SR (2枠)
  assert.equal(fullHit.status, 'needs_swap');
  const swapped = Engine.replaceRunCardsAndApply(run, ['ast_magnet', 'eco_even_pt'], 'mod_metronome', { fromInstantShateki: true });
  assert.equal(swapped.ok, true);
  assert.equal(Engine.hasPart(run, 'mod_metronome'), true);
  assert.equal(run.pendingInstantCards.includes('mod_metronome'), false);
});

test('charm synthesis fuses 2 unequipped charms with PT into ranked-up charm and unlocks funny achievements', () => {
  const meta = Engine.createDefaultMeta();
  meta.points = 300;
  const r1 = Engine.awardShatekiCharm(meta, { rarity: 'R', templateId: 'charm_star', shelfRow: 2, rng: () => 0.1 });
  const r2 = Engine.awardShatekiCharm(meta, { rarity: 'R', templateId: 'charm_bell', shelfRow: 2, rng: () => 0.2 });

  // Equipped charm rejected from synthesis
  // v64: Charm Synthesis is locked until Clone Company Synthesizer Research Lv.1!
  assert.equal(Engine.isCharmSynthUnlocked(meta), false);
  assert.equal(Engine.getCharmSynthesisPreview(meta, r1.uid, r2.uid).reason, 'synth_locked');
  assert.equal(Engine.synthesizeCharms(meta, r1.uid, r2.uid, () => 0.5).reason, 'synth_locked');

  // Unlock Clone Company + Synthesizer Research Lv.1
  meta.unlockedMilestones.push('u_secret_card_clone');
  meta.cloneCompany.research.synthesizer = 1;
  assert.equal(Engine.isCharmSynthUnlocked(meta), true);

  Engine.equipCharm(meta, r1.uid);
  assert.equal(Engine.getCharmSynthesisPreview(meta, r1.uid, r2.uid).reason, 'equipped');
  Engine.unequipCharm(meta, r1.uid);

  // R + R -> guaranteed SR rank-up for 60 PT!
  const prev = Engine.getCharmSynthesisPreview(meta, r1.uid, r2.uid);
  assert.equal(prev.ok, true);
  assert.equal(prev.targetRarity, 'SR');
  assert.equal(prev.isRankUp, true);
  assert.equal(prev.cost, 60);

  const synth = Engine.synthesizeCharms(meta, r1.uid, r2.uid, () => 0.5);
  assert.equal(synth.ok, true);
  assert.equal(synth.charm.rarity, 'SR');
  assert.equal(meta.charmBox.length, 1);
  assert.equal(meta.funStats.charmSyntheses, 1);
  assert.ok(meta.unlockedMilestones.includes('u_funny_alchemist'), 'First synthesis unlocks funny alchemist milestone!');

  // Funny ±0.01s tragedy achievement check
  Engine.recordAttemptAnalytics(meta, {
    res: { success: true, timedOut: false, rawElapsed: 3.01, delta: 0.01, absDelta: 0.01 },
    roundConfig: { round: 1, target: 3.0, isTrial: false },
  });
  const funnyUnlocks = Engine.evaluateUnlocks(null, meta);
  assert.ok(funnyUnlocks.some((m) => m.id === 'u_funny_001_pain'));
  assert.ok(Data.UNLOCK_MILESTONES.length >= 28, 'Expanded achievement list has 28+ milestones');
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
  const shelves = Engine.generateShelfLineup(meta, () => 0.95);
  assert.equal(shelves.length, 3);
  assert.equal(shelves[0].length, 4, '3rd row (top) has 4 slots');
  assert.equal(shelves[1].length, 3, '2nd row (mid) has only 3 widely-spaced items');
  assert.equal(shelves[2].length, 3, '1st row (bottom) has only 3 widely-spaced items');
  assert.ok(shelves.flat().some((it) => it.kind === 'charm' || it.kind === 'card'), 'Shelf contains at least 1 real prize');
});

test('shateki auto-pay uses free balls first, deducts PT automatically, and unlocks 3/5/10 spread modes', () => {
  const meta = Engine.createDefaultMeta();
  meta.points = 300;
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
  assert.equal(meta.points, 300);

  // 1-ball shot uses free ball first (0 PT deducted)
  const freeShot = Engine.payAndConsumeShot(meta, 1);
  assert.equal(freeShot.ok, true);
  assert.equal(freeShot.freeBallsUsed, 1);
  assert.equal(freeShot.ptPaid, 0);
  assert.equal(meta.balls, 0);
  assert.equal(meta.points, 300);

  // Next 1-ball shot auto-pays 50 PT
  const paidShot = Engine.payAndConsumeShot(meta, 1);
  assert.equal(paidShot.ok, true);
  assert.equal(paidShot.ptPaid, 50);
  assert.equal(meta.points, 250);

  // Unlock 3-ball (3 hits or 3 streak), 5-ball (8 hits or 5 streak), 10-ball (18 hits or 8 streak)
  meta.bestStreak = 5;
  assert.equal(Engine.isSpreadModeUnlocked(meta, 3), true);
  assert.equal(Engine.isSpreadModeUnlocked(meta, 5), true);
  assert.equal(Engine.isSpreadModeUnlocked(meta, 10), false);

  meta.balls = 2; // 2 free balls discount 100PT off 130PT -> 30PT auto-pay
  const spread3 = Engine.payAndConsumeShot(meta, 3);
  assert.equal(spread3.ok, true);
  assert.equal(spread3.count, 3);
  assert.equal(spread3.freeBallsUsed, 2);
  assert.equal(spread3.ptPaid, 30);
  assert.equal(meta.balls, 0);
  assert.equal(meta.points, 220);

  // Unlock 10-ball via shateki hits
  meta.totalShatekiHits = 18;
  assert.equal(Engine.isSpreadModeUnlocked(meta, 10), true);
  const cantAfford10 = Engine.payAndConsumeShot(meta, 10);
  assert.equal(cantAfford10.ok, false);
  assert.equal(cantAfford10.reason, 'insufficient_points');
  assert.equal(cantAfford10.ptCost, 360);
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

test('all generated pixel art sprites exist for slingshot, shateki emblem, stopwatch, watch hand, 46 cards, 8 crown caps (+16 fitted watch mounts), 5 gems, and 3 grand complications', () => {
  const required = [
    'assets/pixel/slingshot.png',
    'assets/pixel/shateki_emblem.png',
    'assets/pixel/stopwatch.png',
    'assets/pixel/stopwatch_body.png',
    'assets/pixel/stopwatch_crown_center.png',
    'assets/pixel/stopwatch_crown_left.png',
    'assets/pixel/stopwatch_crown_right.png',
    'assets/pixel/hand_needle.png',
    'assets/pixel/ui/panel_frame.png',
    'assets/pixel/ui/panel_frame_ura.png',
    'assets/pixel/ui/btn_brass.png',
    'assets/pixel/ui/btn_wood.png',
    'assets/pixel/ui/btn_ruby.png',
    'assets/pixel/ui/btn_emerald.png',
    'assets/pixel/ui/title_plaque.png',
    'assets/pixel/ui/title_plaque_ura.png',
    'assets/pixel/watch_opts/opt_gear.png',
    'assets/pixel/watch_opts/opt_bell.png',
    'assets/pixel/watch_opts/opt_magnet.png',
    'assets/pixel/watch_opts/opt_guard.png',
    'assets/pixel/watch_opts/opt_lcd.png',
    'assets/pixel/watch_opts/opt_crown.png',
    ...Data.PARTS.map((p) => `assets/pixel/cards/${p.id}.png`),
    ...Data.CHARM_TEMPLATES.map((c) => `assets/pixel/charms/${c.id}.png`),
    ...Data.CHARM_TEMPLATES.flatMap((c) => [
      `assets/pixel/crown_caps/${c.id}_left.png`,
      `assets/pixel/crown_caps/${c.id}_right.png`,
    ]),
    ...Data.GEMS.map((g) => `assets/pixel/gems/${g.id}.png`),
    ...Data.GRAND_COMPLICATIONS.map((c) => `assets/pixel/complications/${c.id}.png`),
  ];
  for (const rel of required) {
    const full = path.join(ROOT, rel);
    assert.ok(fs.existsSync(full), `Missing pixel sprite: ${rel}`);
    assert.ok(fs.statSync(full).size > 150, `${rel} is valid non-empty PNG`);
  }
});

test('secret unlocks hide Bonus Shateki, 3/5/10 spread, Ura mode, and Grand Complications until unlocked', () => {
  const meta = Engine.createDefaultMeta();
  const visibleFresh = Engine.getVisibleMilestones(meta).map((m) => m.id);

  assert.equal(Engine.isUraUnlocked(meta), false);
  assert.equal(Engine.areGrandComplicationsUnlocked(meta), false);
  assert.equal(visibleFresh.includes('u_bonus_shateki'), false, 'Bonus Shateki milestone hidden before unlock');
  assert.equal(visibleFresh.includes('u_spread_3'), false, '3-ball spread hidden before unlock');
  assert.equal(visibleFresh.includes('u_spread_5'), false, '5-ball spread hidden before unlock');
  assert.equal(visibleFresh.includes('u_spread_10'), false, '10-ball spread hidden before unlock');
  assert.equal(visibleFresh.includes('u_ura_unlock'), false, 'Ura unlock hidden before clearing S10');
  assert.equal(visibleFresh.includes('u_grand_complications'), false, 'Grand Complications hidden before Ura unlock');
  assert.equal(Engine.setSelectedMode(meta, 'ura'), 'normal', 'Cannot select Ura mode while locked');

  // Clearing Normal STAGE 10 unlocks Ura Mode and reveals Grand Complications milestone!
  const run = Engine.createNewRun(meta);
  Engine.initStageState(run, 10);
  run.stageHitScores = [3500];
  Engine.recomputeStageScore(run);
  const fin = Engine.completeCurrentStage(run, meta);
  assert.equal(fin.isVictory, true);
  const newly = Engine.evaluateUnlocks(run, meta);
  assert.ok(newly.some((m) => m.id === 'u_ura_unlock'), 'S10 clear unlocks Ura mode');
  assert.equal(Engine.isUraUnlocked(meta), true);
  assert.equal(Engine.setSelectedMode(meta, 'ura'), 'ura');

  const visibleAfterUra = Engine.getVisibleMilestones(meta).map((m) => m.id);
  assert.ok(visibleAfterUra.includes('u_ura_unlock'), 'Unlocked Ura milestone now visible');
  assert.equal(visibleAfterUra.includes('u_grand_complications'), false, 'Grand Complications stays secret until achieved');
  assert.equal(visibleAfterUra.includes('u_ura_clear'), false, 'Ura S10 clear stays secret until achieved');
});

test('Grand Complications unlock after 10 gimmick clears and power Minute Repeater, Perpetual Calendar, and Tourbillon', () => {
  const meta = Engine.createDefaultMeta();
  meta.uraUnlocked = true;
  meta.gimmickClears = 9;
  assert.equal(Engine.areGrandComplicationsUnlocked(meta), false);

  meta.gimmickClears = 10;
  const unlocked = Engine.evaluateUnlocks(null, meta);
  assert.ok(unlocked.some((m) => m.id === 'u_grand_complications'));
  assert.equal(Engine.areGrandComplicationsUnlocked(meta), true);

  // Perpetual Calendar seasons S1-2 spring, S3-4 summer, S5-6 autumn, S7-8 winter, S9-10 moon phase
  assert.equal(Engine.getCalendarSeason(1).id, 'spring');
  assert.equal(Engine.getCalendarSeason(4).id, 'summer');
  assert.equal(Engine.getCalendarSeason(6).id, 'autumn');
  assert.equal(Engine.getCalendarSeason(8).id, 'winter');
  assert.equal(Engine.getCalendarSeason(9).id, 'moon');
  assert.equal(Engine.getCalendarSeason(10).id, 'moon');

  // Toggle Perpetual Calendar OFF vs ON -> affects ×1.1 base multiplier!
  Engine.setSelectedMode(meta, 'normal');
  meta.nextRunConditionId = 'calm';
  meta.complicationsEnabled = { minute_repeater: true, perpetual_calendar: true, tourbillon: false };
  const runCalOn = Engine.createNewRun(meta, { consumeDeck: false });
  const rc1 = { round: 1, target: 3.0, splitTarget: 1.5, isTrial: false, baseSpeed: 1.0, speedMode: 'constant', countdown: false };
  const evalCalOn = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc1, run: runCalOn, wasBlinded: true });

  const tog = Engine.toggleComplication(meta, 'perpetual_calendar');
  assert.equal(tog.ok, true);
  assert.equal(tog.enabled, false);
  const runCalOff = Engine.createNewRun(meta, { consumeDeck: false });
  const evalCalOff = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc1, run: runCalOff, wasBlinded: true });
  assert.equal(evalCalOn.stagePointsEarned, Math.round(evalCalOff.stagePointsEarned * 1.1));

  // Tourbillon: 75% damping on Crazy Time speed distortion + ×1.2 base multiplier!
  Engine.setSelectedMode(meta, 'ura');
  meta.complicationsEnabled = { minute_repeater: false, perpetual_calendar: false, tourbillon: false };
  const runNoTour = Engine.createNewRun(meta);
  runNoTour.uraGimmick = Data.URA_GIMMICK_MAP.crazy_time;
  const spdNoTour = Engine.computeClockSpeed(rc1, 0.5, runNoTour, {});

  meta.complicationsEnabled = { minute_repeater: false, perpetual_calendar: false, tourbillon: true };
  const runTour = Engine.createNewRun(meta);
  runTour.uraGimmick = Data.URA_GIMMICK_MAP.crazy_time;
  const spdTour = Engine.computeClockSpeed(rc1, 0.5, runTour, {});
  assert.ok(Math.abs(spdTour - 1.0) < Math.abs(spdNoTour - 1.0) * 0.35, 'Tourbillon damps Crazy Time speed swings by 75%');

  const evalNoTour = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc1, run: runNoTour, wasBlinded: true });
  const evalTour = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc1, run: runTour, wasBlinded: true });
  assert.equal(evalTour.stagePointsEarned, Math.round(evalNoTour.stagePointsEarned * 1.2));

  // Minute Repeater: 0.11 (+1♥), 0.22 (next 2×), 0.33 (next hand), 0.44 (neutralizes Naked!)
  meta.complicationsEnabled = { minute_repeater: true, perpetual_calendar: false, tourbillon: false };
  const runRep = Engine.createNewRun(meta);
  runRep.uraGimmick = Data.URA_GIMMICK_MAP.big_point;
  runRep.lives = 3;

  // 0.11 -> +1♥ recovery!
  const res11 = Engine.evaluateAttempt({ rawElapsed: 3.11, roundConfig: rc1, run: runRep, wasBlinded: true });
  assert.equal(res11.repeaterProc && res11.repeaterProc.code, '0.11');
  Engine.applyStageAttempt(runRep, res11, meta);
  assert.equal(runRep.lives, 4, '0.11 recovers +1♥');

  // 0.22 -> next play 2× score!
  const res22 = Engine.evaluateAttempt({ rawElapsed: 3.22, roundConfig: rc1, run: runRep, wasBlinded: true });
  assert.equal(res22.repeaterProc && res22.repeaterProc.code, '0.22');
  Engine.applyStageAttempt(runRep, res22, meta);
  assert.equal(runRep.repeaterNextDouble, true);
  const resAfter22 = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc1, run: runRep, wasBlinded: true });
  assert.equal(resAfter22.consumedRepeaterDouble, true);
  assert.ok(resAfter22.breakdown.some((b) => b.label.includes('0.22')));

  // 0.33 -> next play shows watch hand!
  const res33 = Engine.evaluateAttempt({ rawElapsed: 3.33, roundConfig: rc1, run: runRep, wasBlinded: true });
  assert.equal(res33.repeaterProc && res33.repeaterProc.code, '0.33');
  Engine.applyStageAttempt(runRep, res33, meta);
  assert.equal(runRep.repeaterNextHand, true);
  const disp33 = Engine.getClockDisplayState(rc1, 2.5, runRep, {});
  assert.equal(disp33.showHand, true, '0.33 displays pixel watch hand on next play');

  // 0.44 -> neutralizes Naked gimmick live!
  runRep.uraGimmick = Data.URA_GIMMICK_MAP.naked;
  runRep.nakedNeutralized = false;
  assert.equal(Engine.isNakedActive(runRep), true);
  const res44 = Engine.evaluateAttempt({ rawElapsed: 3.44, roundConfig: rc1, run: runRep, wasBlinded: true });
  assert.equal(res44.repeaterProc && res44.repeaterProc.code, '0.44');
  Engine.applyStageAttempt(runRep, res44, meta);
  assert.equal(runRep.nakedNeutralized, true);
  assert.equal(Engine.isNakedActive(runRep), false, '0.44 shatters Naked gimmick live!');
});

test('Ura mode applies 4 weighted gimmicks, Naked full suppression, 8 Demerit curses, 5 Gems, and 50/50 Forced Shateki', () => {
  const meta = Engine.createDefaultMeta();
  meta.uraUnlocked = true;
  meta.complicationsUnlocked = true;
  meta.points = 1000;
  Engine.setSelectedMode(meta, 'ura');

  // Drill all 3 Gem slots (100 + 250 + 450 = 800 PT)
  assert.equal(Engine.unlockGemSlot(meta).slots, 1);
  assert.equal(Engine.unlockGemSlot(meta).slots, 2);
  assert.equal(Engine.unlockGemSlot(meta).slots, 3);
  assert.equal(Engine.unlockGemSlot(meta).reason, 'max_slots');
  assert.equal(meta.points, 200);

  // Award & equip 3 different Gems
  Engine.awardGem(meta, 'gem_point');
  Engine.awardGem(meta, 'gem_paradigm');
  Engine.awardGem(meta, 'gem_time');
  assert.equal(Engine.equipGem(meta, 'gem_point').ok, true);
  assert.equal(Engine.equipGem(meta, 'gem_paradigm').ok, true);
  assert.equal(Engine.equipGem(meta, 'gem_time').ok, true);

  // Also equip a strong charm to verify Naked disables it
  const ch = Engine.awardShatekiCharm(meta, { rarity: 'UR', templateId: 'charm_star', shelfRow: 0, rng: () => 0.1 });
  Engine.equipCharm(meta, ch.uid);

  const run = Engine.createNewRun(meta);
  assert.equal(run.mode, 'ura');
  assert.equal(run.gems.length, 3);
  assert.ok(Data.URA_GIMMICK_MAP[run.uraGimmick.id], 'Every Ura stage rolls one of the 4 Ura gimmicks');

  // High-frequency vs low-frequency gimmick weights
  assert.ok(Data.URA_GIMMICK_MAP.big_point.weight > Data.URA_GIMMICK_MAP.crazy_time.weight * 2);
  assert.ok(Data.URA_GIMMICK_MAP.downer_param.weight > Data.URA_GIMMICK_MAP.naked.weight * 2);

  // Big Point raises quota by ×1.4 inside initStageState!
  run.uraGimmick = null;
  Engine.initStageState(run, 1, () => 0.65); // rolls downer_param (weight 44..86)
  assert.equal(run.uraGimmick.id, 'downer_param');
  const qBase = run.stageQuota;
  run.uraGimmick = null;
  Engine.initStageState(run, 1, () => 0.1); // rolls big_point (weight 0..44)
  assert.equal(run.uraGimmick.id, 'big_point');
  const qBig = run.stageQuota;
  assert.ok(qBig > qBase * 1.35, `Big Point (${qBig}) raises clear quota by ×1.4 over base (${qBase})`);

  // Demerit cards bypass sleeves & slots!
  run.parts.ast_wide_bezel = 1;
  const curseRes = Engine.awardDemeritRunCard(run, 'cur_heavy_hand');
  assert.equal(curseRes.ok, true);
  assert.equal(Engine.getDemeritLevel(run, 'cur_heavy_hand'), 1);

  // Naked disables merit cards, demerit cards, charms, complications, and blocks Gems!
  run.uraGimmick = Data.URA_GIMMICK_MAP.naked;
  run.nakedNeutralized = false;
  assert.equal(Engine.getPartLevel(run, 'ast_wide_bezel'), 0);
  assert.equal(Engine.getDemeritLevel(run, 'cur_heavy_hand'), 0);
  assert.equal(Engine.getEffectiveCharmBonus(run).ptPct, 0);
  assert.equal(Engine.isComplicationActive(run, 'tourbillon'), false);
  assert.equal(Engine.activateRunGem(run, 0, meta).reason, 'naked_blocked');

  // Switch out of Naked -> Gems work once per run!
  run.uraGimmick = Data.URA_GIMMICK_MAP.downer_param;
  const rc1 = { round: 1, target: 3.0, splitTarget: 1.5, isTrial: false, baseSpeed: 1.0, speedMode: 'constant', countdown: false };

  // 1) Point Stone: +1000 stage score immediately, cannot be used twice!
  const gp = Engine.activateRunGem(run, 0, meta);
  assert.equal(gp.ok, true);
  assert.ok(run.stageScore >= 1000);
  assert.equal(Engine.activateRunGem(run, 0, meta).reason, 'already_used');

  // 2) Paradigm Stone: miss turns into points and preserves combo!
  assert.equal(Engine.activateRunGem(run, 1, meta).ok, true);
  const missRes = Engine.evaluateAttempt({ rawElapsed: 1.2, roundConfig: rc1, run, wasBlinded: true });
  assert.equal(missRes.success, true, 'Paradigm Stone turns a miss into a scoring hit!');
  assert.equal(missRes.paradigmSaved, true);
  assert.ok(missRes.stagePointsEarned > 0);

  // 3) Time Stone: halves speed & shows non-blackout pixel hand!
  const spdBeforeTime = Engine.computeClockSpeed(rc1, 1.0, run, {});
  assert.equal(Engine.activateRunGem(run, 2, meta).ok, true);
  const spdAfterTime = Engine.computeClockSpeed(rc1, 1.0, run, {});
  assert.ok(Math.abs(spdAfterTime - spdBeforeTime * 0.5) < 0.02, 'Time Stone halves clock speed');
  assert.equal(Engine.getClockDisplayState(rc1, 2.8, run, {}).showHand, true, 'Time Stone shows watch hand');

  // 4) Max Stone & Anti-Gravity Roulette Stone
  run.gems.push({ id: 'gem_max', used: false }, { id: 'gem_antigravity', used: false });
  run.lives = 1;
  run.stageTriesUsed = 2;
  assert.equal(Engine.activateRunGem(run, 3, meta).ok, true);
  assert.equal(run.lives, Engine.getMaxLivesForRun(run), 'Max Stone restores red hearts to MAX');
  assert.equal(run.stageTriesUsed, 0, 'Max Stone restores remaining stage tries');

  assert.equal(Engine.activateRunGem(run, 4, meta).ok, true);
  assert.equal(run.stageAntiGravityActive, true);
  const jackpotRoulette = Engine.evaluateAntiGravityRoulette({ wedgeIndex: 4, roundConfig: rc1, run });
  assert.equal(jackpotRoulette.success, true);
  assert.equal(jackpotRoulette.grade, 'JUST');
  assert.ok(jackpotRoulette.stagePointsEarned >= 100);

  // Forced Shateki on Ura stage clear (3-10 balls single-burst volley!) + 50/50 Merit/Demerit shelves + 2-stage Gem drop!
  const finS1 = Engine.completeCurrentStage(run, meta, () => 0.5);
  assert.equal(finS1.ok, true);
  assert.equal(finS1.forcedShatekiBalls >= 3 && finS1.forcedShatekiBalls <= 10, true);
  assert.equal(finS1.gemEarned, null, 'S1 does not drop gem (every 2 stages)');
  const burst = Engine.consumeForcedShatekiBall(run, 'all');
  assert.equal(burst.ok, true);
  assert.equal(burst.used, finS1.forcedShatekiBalls, 'Single-burst volley fires all 3-10 forced balls simultaneously');
  assert.equal(burst.ballsLeft, 0);
  assert.equal(Engine.consumeForcedShatekiBall(run, 'all').reason, 'done');

  const shelves = Engine.generateUraForcedShelfLineup(meta);
  const flat = shelves.flat();
  assert.equal(flat.length, 10);
  assert.equal(flat.filter((x) => x.kind === 'card').length, 5, 'Exactly 5 merit targets');
  assert.equal(flat.filter((x) => x.kind === 'demerit').length, 5, 'Exactly 5 demerit targets');

  // S2 clear drops a Gem!
  Engine.initStageState(run, 2, () => 0.5);
  run.stageHitScores = [run.stageQuota + 50];
  Engine.recomputeStageScore(run);
  const finS2 = Engine.completeCurrentStage(run, meta, () => 0.2);
  assert.ok(finS2.gemEarned, 'Every 2 Ura stages (S2) awards 1 Gem!');
});

test('v29 polish: mid-run Shateki excludes crown caps, slow speed shows 1s intro needle, buff summary aggregates cleanly, guide removed, delete-save added, left crown fixed', () => {
  const meta = Engine.createDefaultMeta();

  // 1) Mid-run Shateki (includeCharms: false) NEVER spawns charms/crown caps AND obeys 2 DUD + 8 weighted run-only cards!
  const fullMeta = Engine.createDefaultMeta();
  fullMeta.unlockedParts = Data.PARTS.map((p) => p.id);
  for (let trial = 0; trial < 20; trial++) {
    const runShelves = Engine.generateShelfLineup(fullMeta, Math.random, { includeCharms: false });
    const items = runShelves.flat();
    assert.equal(items.length, 10);
    assert.equal(items.every((it) => it.kind !== 'charm'), true, 'Mid-run Shateki must never spawn crown caps');
    assert.equal(items.filter((it) => it.kind === 'dud').length, 2, 'Mid-run Shateki keeps 2 DUD targets');
    assert.equal(items.filter((it) => it.kind === 'card').length, 8, 'Mid-run Shateki has 8 card prizes');
  }
  // Title Shateki shelf (v83) has ultra-low DUD (0..1 DUD, 5% avg) + 9..10 prizes including 2 guaranteed Crown Caps!
  const metaShelves = Engine.generateShelfLineup(fullMeta, () => 0.2);
  const metaFlat = metaShelves.flat();
  assert.equal(metaFlat.filter((it) => it.kind === 'charm').length, 2, 'Title Shateki guarantees 2 Crown Caps per shelf');
  assert.ok(metaFlat.filter((it) => it.kind === 'dud').length <= 1, 'Title Shateki shelf has at most 1 DUD');
  assert.ok(metaFlat.filter((it) => it.kind !== 'dud').length >= 9, 'Title Shateki shelf has 9..10 prizes');

  // Title Shateki respawn replacement strictly obeys v85 5.0% DUD / 68.0% R / 18.0% SR / 6.5% SSR / 2.5% UR
  const repCounts = { DUD: 0, R: 0, SR: 0, SSR: 0, UR: 0 };
  for (let i = 0; i < 1000; i++) {
    const fixedRng = (() => {
      let called = false;
      return () => {
        if (!called) { called = true; return (i + 0.5) / 1000; }
        return 0.5;
      };
    })();
    const rep = Engine.rollShatekiReplacementItem(fullMeta, 0, fixedRng, { includeCharms: true });
    repCounts[rep.kind === 'dud' ? 'DUD' : rep.rarity] += 1;
  }
  assert.deepEqual(repCounts, { DUD: 50, R: 680, SR: 180, SSR: 65, UR: 25 }, 'Title respawn obeys exact 50/680/180/65/25 distribution');

  // 2) Slow-speed 1-second intro needle preview
  const run = Engine.createNewRun(meta);
  const rc = { round: 1, target: 3.0, splitTarget: 1.5, isTrial: false, baseSpeed: 1.0, speedMode: 'constant', countdown: false };

  // Normal speed (1.0x): NO intro needle
  const dispNormal = Engine.getClockDisplayState(rc, 0.3, run, { realElapsed: 0.3 });
  assert.equal(dispNormal.slowIntroHand, false);
  assert.equal(dispNormal.showHand, false);

  // Slowed speed (< 1.0x via ast_time_slow): shows needle during first 1.0s, hides after 1.0s!
  run.parts.ast_time_slow = 1;
  const dispSlowEarly = Engine.getClockDisplayState(rc, 0.4, run, { realElapsed: 0.45 });
  assert.equal(dispSlowEarly.slowIntroHand, true, 'Slowed clock shows intro needle during first 1.0s');
  assert.equal(dispSlowEarly.showHand, true);
  assert.ok(dispSlowEarly.currentSpeed < 0.95);

  const dispSlowAfter = Engine.getClockDisplayState(rc, 1.0, run, { realElapsed: 1.05 });
  assert.equal(dispSlowAfter.slowIntroHand, false, 'Intro needle hides after 1.0s');
  assert.equal(dispSlowAfter.showHand, false);

  // 3) computeActiveBuffSummary aggregates grouped totals accurately
  run.parts.ast_wide_bezel = 2;
  run.parts.ast_magnet = 1;
  run.parts.eco_discount = 1;
  const summary = Engine.computeActiveBuffSummary(run, rc);
  assert.equal(summary.naked, false);
  assert.ok(summary.activeCount >= 4, `Expected >=4 active buff categories, got ${summary.activeCount}`);
  const byKey = Object.fromEntries(summary.categories.map((c) => [c.key, c]));
  assert.ok(byKey.okWindow.totalText.startsWith('±'));
  assert.ok(byKey.magnet.totalText.startsWith('+'));
  assert.ok(byKey.speed.totalText.startsWith('×'));
  assert.ok(Number(byKey.speed.totalText.slice(1)) < 1.0);
  assert.ok(Number(byKey.scoreMult.totalText.slice(1)) > 1.3);

  // 4) Structural guards: guide removed, delete-save + buff drawer + flush crown preview added, no phantom left crown click in prepareRound
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  assert.equal(html.includes('id="btn-guide"'), false, 'Guide button removed');
  assert.equal(html.includes('id="guide-modal"'), false, 'Guide modal removed');
  assert.equal(html.includes('id="dial-charms-layer"'), false, 'Chain charms layer removed');
  assert.equal(html.includes('id="btn-delete-save"'), true, 'Delete save button exists next to stats reset');
  assert.equal(html.includes('id="buff-drawer"'), true, 'Collapsible left buff drawer exists');
  assert.equal(html.includes('id="preview-crown-left"'), true, 'Flush left crown preview exists');
  assert.equal(html.includes('id="preview-crown-right"'), true, 'Flush right crown preview exists');

  const prepMatch = appJs.match(/function prepareRound\([\s\S]*?\n  \}/);
  assert.ok(prepMatch, 'prepareRound found');
  assert.equal(prepMatch[0].includes("pulseCrown('left'"), false, 'prepareRound must NOT phantom-click left crown!');
});

test('SoundEngine executes all SFX methods including playGlassShatter, playGemMeteorDrop, and playWatchDropCatch without error', () => {
  const makeNode = () => ({
    connect() {},
    start() {},
    stop() {},
    frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} },
    gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} },
    type: 'sine',
  });
  class FakeAudioContext {
    constructor() { this.sampleRate = 44100; this.currentTime = 0; this.state = 'running'; this.destination = {}; }
    resume() { return Promise.resolve(); }
    createOscillator() { return makeNode(); }
    createGain() { return makeNode(); }
    createBiquadFilter() { return makeNode(); }
    createBuffer(_ch, len) { return { getChannelData: () => new Float32Array(len) }; }
    createBufferSource() { return makeNode(); }
  }
  const audioSandbox = {
    AudioContext: FakeAudioContext,
    localStorage: { getItem: () => null, setItem: () => {} },
  };
  audioSandbox.window = audioSandbox;
  audioSandbox.globalThis = audioSandbox;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'js/audio.js'), 'utf8'), audioSandbox);
  const A = audioSandbox.ChronoAudio;
  assert.ok(A);
  A.playWatchDropCatch(false);
  A.playGemMeteorDrop();
  A.playGlassShatter();
  A.playTargetHit('UR');
  A.playWoodClank();
  A.playStart();
  A.playGrade('JUST');
});

test('v37: milestones grant cards & permanent features instead of small PT, and equipment screen is unified', () => {
  // 1) ZERO milestones rely purely on small bonusPt anymore!
  for (const m of Data.UNLOCK_MILESTONES) {
    assert.equal(Boolean(m.bonusPt), false, `Milestone ${m.id} should reward cards/features instead of small PT`);
  }

  // 2) Early-miss milestone grants ast_early_pad directly to stock & unlocks it
  const meta = Engine.createDefaultMeta();
  meta.analytics.earlyMisses = 5;
  meta.analytics.timeoutMisses = 1;
  meta.funStats.nearJust001 = 1;
  meta.funStats.clutchClears = 1;
  meta.funStats.nakedStage3 = 1;
  meta.funStats.charmSyntheses = 1;
  meta.funStats.shavedBelowQuota = 1;
  meta.funStats.maxBonusVolleysInStage = 3;
  Engine.evaluateUnlocks(null, meta);

  assert.ok(meta.stock.ast_early_pad >= 1, 'u_funny_early_bird grants ast_early_pad card to stock');
  assert.ok(meta.stock.ast_rewind >= 1, 'u_funny_timeout grants ast_rewind card to stock');
  assert.ok(meta.stock.ast_magnet >= 1, 'u_funny_001_pain grants ast_magnet card to stock');
  assert.ok(meta.stock.ast_wide_bezel >= 1, 'u_funny_survivor grants ast_wide_bezel card to stock');

  // 3) Permanent unlocked features work live!
  assert.equal(Engine.hasUnlockedFeature(meta, 'alchemist_discount'), true);
  assert.equal(Engine.hasUnlockedFeature(meta, 'shateki_half_refresh'), true);
  assert.equal(Engine.hasUnlockedFeature(meta, 'gambler_discount'), true);
  assert.equal(Engine.hasUnlockedFeature(meta, 'survivor_shield'), true);
  assert.equal(Engine.hasUnlockedFeature(meta, 'extra_run_slot'), true);
  assert.equal(Engine.getMetaRefreshShelfCost(meta), 15, 'Half-price shelf refresh drops 30PT -> 15PT');

  const run = Engine.createNewRun(meta);
  assert.equal(Engine.getRunSlotCapacity(run), 7, 'extra_run_slot permanently expands run card cap 6 -> 7');
  assert.ok(run.rewindCharges >= 1, 'survivor_shield permanently grants +1 starting cyan shield heart');

  // 4) Unified Equipment Screen & Stylish Title CTA structural checks
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.equal(html.includes('id="box-view-loadout"'), true, 'Unified loadout equipment view exists');
  assert.equal(html.includes('id="btn-box-loadout"'), true, 'Unified top equipment tab exists');
  assert.equal(html.includes('id="btn-box-cards"'), false, 'Old split card tab removed');
  assert.equal(html.includes('id="btn-box-equip"'), false, 'Old split charm tab removed');
  assert.equal(html.includes('id="btn-box-ura"'), false, 'Old split ura tab removed');
  assert.equal(html.includes('id="title-start-sub"'), true, 'Stylish antique title plaque subtitle exists');
  assert.equal(html.includes('id="title-start-label">✦ 刻を刻む ✦<'), true, 'Stylish antique title plaque label set');
});

test('v38: 12 conditional base-score cards (+ and -), rare Crazy Time with live speed display, Ura Bonus Shateki 1.45x cost, deduped Shateki shelves, and Rewards Modal', () => {
  const newCardIds = [
    'eco_early_sniper',
    'eco_late_gambler',
    'eco_odd_pulse',
    'eco_first_strike',
    'eco_last_stand_base',
    'eco_mid_sweetspot',
    'eco_zero_digit_base',
    'eco_glass_cannon',
    'eco_high_target_hunter',
    'eco_combo_anvil',
    'eco_dark_foundry',
    'eco_chronos_ledger',
  ];
  for (const id of newCardIds) {
    assert.ok(Data.PART_MAP[id], `New card ${id} exists in PART_MAP`);
  }

  // 1) Test conditional +base / -base scoring for early/late/odd/zero/glass_cannon/dark_foundry/chronos_ledger
  const baseRc = { round: 2, target: 3.0, splitTarget: 1.5, isTrial: false, baseSpeed: 1.0, speedMode: 'constant', countdown: false };
  const makeRunWith = (cardId) => {
    const r = Engine.createNewRun();
    r.parts[cardId] = 1;
    return r;
  };
  const evalStop = (rc, rawElapsed, run, opts = {}) =>
    Engine.evaluateAttempt({ rawElapsed, roundConfig: rc, run, wasBlinded: true, rng: () => 0.5, ...opts });

  // eco_early_sniper: early (< target) -> +28 base, late (> target) -> -14 base
  const runBaseline = Engine.createNewRun();
  const baseEarly = evalStop(baseRc, 2.91, runBaseline);
  const sniperEarly = evalStop(baseRc, 2.91, makeRunWith('eco_early_sniper'));
  const sniperLate = evalStop(baseRc, 3.09, makeRunWith('eco_early_sniper'));
  assert.ok(sniperEarly.stagePointsEarned > baseEarly.stagePointsEarned, 'eco_early_sniper boosts early stop');
  assert.ok(sniperLate.stagePointsEarned < baseEarly.stagePointsEarned, 'eco_early_sniper penalizes late stop');

  // eco_late_gambler: late -> +32 base, early -> -14 base
  const gamblerLate = evalStop(baseRc, 3.09, makeRunWith('eco_late_gambler'));
  const gamblerEarly = evalStop(baseRc, 2.91, makeRunWith('eco_late_gambler'));
  assert.ok(gamblerLate.stagePointsEarned > baseEarly.stagePointsEarned, 'eco_late_gambler boosts late stop');
  assert.ok(gamblerEarly.stagePointsEarned < baseEarly.stagePointsEarned, 'eco_late_gambler penalizes early stop');

  // eco_odd_pulse: odd centisecond (2.91 -> 1 odd) boosts, even (2.92 -> 2 even) reduces
  const oddHit = evalStop(baseRc, 2.91, makeRunWith('eco_odd_pulse'));
  const evenHit = evalStop(baseRc, 2.92, makeRunWith('eco_odd_pulse'));
  assert.ok(oddHit.stagePointsEarned > evenHit.stagePointsEarned, 'eco_odd_pulse rewards odd centisecond vs even');

  // eco_first_strike: try 1..3 boosts (+30), try 5+ reduces (-10)
  const runFirst = makeRunWith('eco_first_strike');
  runFirst.stageTriesUsed = 0;
  const firstTry = evalStop(baseRc, 2.91, runFirst);
  runFirst.stageTriesUsed = 4;
  const fifthTry = evalStop(baseRc, 2.91, runFirst);
  assert.ok(firstTry.stagePointsEarned > baseEarly.stagePointsEarned, 'eco_first_strike boosts 1st try');
  assert.ok(fifthTry.stagePointsEarned < baseEarly.stagePointsEarned, 'eco_first_strike penalizes 5th try');

  // eco_last_stand_base: last remaining try boosts, full tries reduces
  const runLast = makeRunWith('eco_last_stand_base');
  runLast.stageTriesTotal = 3;
  runLast.stageTriesUsed = 2;
  const lastHit = evalStop(baseRc, 2.91, runLast);
  runLast.stageTriesUsed = 0;
  const fullTriesHit = evalStop(baseRc, 2.91, runLast);
  assert.ok(lastHit.stagePointsEarned > baseEarly.stagePointsEarned, 'eco_last_stand_base boosts final try');
  assert.ok(fullTriesHit.stagePointsEarned > baseEarly.stagePointsEarned, 'eco_last_stand_base keeps a small bonus early');
  assert.ok(lastHit.stagePointsEarned > fullTriesHit.stagePointsEarned, 'eco_last_stand_base peaks on the final try');

  // eco_mid_sweetspot: mid stage (round 4) boosts (+45), target<=2.50 reduces (-14)
  const midRc = { ...baseRc, round: 4, target: 3.0 };
  const earlyShortRc = { ...baseRc, round: 1, target: 2.0 };
  const midStageRes = evalStop(midRc, 2.91, makeRunWith('eco_mid_sweetspot'));
  const s1StageRes = evalStop(earlyShortRc, 1.91, makeRunWith('eco_mid_sweetspot'));
  const s1BaseRes = evalStop(earlyShortRc, 1.91, runBaseline);
  assert.ok(midStageRes.stagePointsEarned > baseEarly.stagePointsEarned, 'eco_mid_sweetspot boosts S4-S7');
  assert.ok(s1StageRes.stagePointsEarned < s1BaseRes.stagePointsEarned, 'eco_mid_sweetspot penalizes short <=2.50s targets');

  // eco_zero_digit_base: unpadded zeroCount! none -> +15, one -> +70, 3.00 -> two zeros (+140); its own pull moves the stop slightly
  const zeroHit = evalStop(baseRc, 3.04, makeRunWith('eco_zero_digit_base'));
  const noZeroHit = evalStop(baseRc, 2.91, makeRunWith('eco_zero_digit_base'));
  assert.equal(zeroHit.digits.zeroCount, 1, '3.0x has exactly 1 unpadded zero (not 2)');
  assert.equal(noZeroHit.digits.zeroCount, 0, '2.91 has 0 unpadded zeros (leading pad 0 ignored)');
  assert.ok(zeroHit.stagePointsEarned > baseEarly.stagePointsEarned, 'eco_zero_digit_base boosts 3.0x (+70)');
  assert.ok(noZeroHit.stagePointsEarned > baseEarly.stagePointsEarned, 'eco_zero_digit_base keeps a small bonus without zeros');
  assert.ok(zeroHit.stagePointsEarned > noZeroHit.stagePointsEarned, 'zeros pay more than none');

  // eco_glass_cannon: ±0.07s boosts (+58), outside ±0.13s reduces (-18)
  const gcTight = evalStop(baseRc, 2.95, makeRunWith('eco_glass_cannon'));
  const gcLoose = evalStop(baseRc, 2.75, makeRunWith('eco_glass_cannon'));
  const baseLoose = evalStop(baseRc, 2.75, runBaseline);
  assert.ok(gcTight.stagePointsEarned > baseEarly.stagePointsEarned, 'eco_glass_cannon heavily boosts ±0.07s');
  assert.ok(gcLoose.stagePointsEarned < baseLoose.stagePointsEarned, 'eco_glass_cannon penalizes loose ±0.13s+ stops');

  // eco_high_target_hunter: >= 3.20s target boosts (+85), < 2.60s target reduces (-25)
  const highRc = { ...baseRc, target: 4.5 };
  const lowRc = { ...baseRc, target: 2.0 };
  const highHunter = evalStop(highRc, 4.41, makeRunWith('eco_high_target_hunter'));
  const lowHunter = evalStop(lowRc, 1.91, makeRunWith('eco_high_target_hunter'));
  assert.ok(highHunter.stagePointsEarned > lowHunter.stagePointsEarned, 'eco_high_target_hunter rewards >=3.20s targets');

  // eco_combo_anvil: stageCombo >= 2 (nextStageCombo >= 3) boosts (+75) vs stageCombo 0 (nextStageCombo === 1) reduces (-18)
  const runCombo = makeRunWith('eco_combo_anvil');
  runCombo.stageCombo = 2;
  const comboHigh = evalStop(baseRc, 2.91, runCombo);
  runCombo.stageCombo = 0;
  const comboZero = evalStop(baseRc, 2.91, runCombo);
  assert.ok(comboHigh.stagePointsEarned > comboZero.stagePointsEarned, 'eco_combo_anvil rewards 3+ stage combo');
  assert.ok(comboZero.stagePointsEarned < baseEarly.stagePointsEarned, 'eco_combo_anvil penalizes cold combo 1');

  // eco_dark_foundry: blind (wasBlinded=true, no mod_full_display) boosts (+65); visible or full_display reduces (-25)
  const runDarkFoundry = makeRunWith('eco_dark_foundry');
  const runDarkWithFull = makeRunWith('eco_dark_foundry');
  runDarkWithFull.parts.mod_full_display = 1;
  const blindRes = evalStop(baseRc, 2.91, runDarkFoundry, { wasBlinded: true });
  const litRes = evalStop(baseRc, 2.91, runDarkFoundry, { wasBlinded: false });
  const fullRes = evalStop(baseRc, 2.91, runDarkWithFull, { wasBlinded: true });
  assert.ok(blindRes.stagePointsEarned > baseEarly.stagePointsEarned, 'eco_dark_foundry boosts blind stop');
  assert.ok(litRes.stagePointsEarned < baseEarly.stagePointsEarned, 'eco_dark_foundry penalizes visible stop');
  assert.ok(fullRes.stagePointsEarned < baseEarly.stagePointsEarned, 'eco_dark_foundry penalizes mod_full_display pairing');

  // eco_chronos_ledger: +0.025s magnet + tight ±0.05s high digitSum boosts heavily vs sloppy SAFE (>±0.11s) strictly penalizes (-15)
  const runLedger = makeRunWith('eco_chronos_ledger');
  assert.ok(Engine.getMagnetAssist(runLedger, 0.05) >= 0.025, 'eco_chronos_ledger grants +0.025s magnet');
  const ledgerTight = evalStop(baseRc, 2.99, runLedger);
  const ledgerLoose = evalStop(baseRc, 2.80, runLedger);
  const baseLooseLedger = evalStop(baseRc, 2.80, runBaseline);
  assert.ok(ledgerTight.stagePointsEarned > ledgerLoose.stagePointsEarned, 'eco_chronos_ledger rewards high digitSum + tight stop');
  assert.ok(ledgerLoose.stagePointsEarned < baseLooseLedger.stagePointsEarned, 'eco_chronos_ledger strictly lowers sloppy SAFE score (-15)');
  assert.ok(ledgerLoose.breakdown.some((b) => b.label === '帳簿減'), 'eco_chronos_ledger applies -15 penalty over ±0.11s');

  // 2) Crazy Time has low weight (<=6) and NEVER repeats consecutively!
  assert.ok(Data.URA_GIMMICK_MAP.crazy_time.weight <= 6, 'Crazy Time weight reduced to rare <=6');
  for (let i = 0; i < 20; i++) {
    const rolled = Engine.rollUraGimmick('crazy_time', () => i / 20);
    assert.notEqual(rolled.id, 'crazy_time', 'Crazy Time never repeats two stages in a row');
  }

  // 3) Live clock speed display enabled automatically during Crazy Time even without mod_speedometer
  const metaUra = Engine.createDefaultMeta();
  metaUra.uraUnlocked = true;
  Engine.setSelectedMode(metaUra, 'ura');
  const runCrazy = Engine.createNewRun(metaUra);
  runCrazy.uraGimmick = Data.URA_GIMMICK_MAP.crazy_time;
  const crazyDisp = Engine.getClockDisplayState(baseRc, 1.2, runCrazy, { realElapsed: 1.2 });
  assert.equal(crazyDisp.showSpeed, true, 'Crazy Time always exposes live clock speed multiplier');

  // 4) Ura Bonus Shateki costs ~1.45x higher than Normal mode for the same quota
  const runNorm = Engine.createNewRun();
  const runUra = Engine.createNewRun(metaUra);
  runNorm.stageQuota = 400;
  runNorm.stageScore = 1000;
  runUra.stageQuota = 400;
  runUra.stageScore = 1000;
  const normBudget = Engine.getRunShatekiBudget(runNorm);
  const uraBudget = Engine.getRunShatekiBudget(runUra);
  assert.ok(uraBudget.minShotCost > normBudget.minShotCost * 1.35, `Ura Bonus cost (${uraBudget.minShotCost}) is ~1.45x Normal (${normBudget.minShotCost})`);
  assert.ok(uraBudget.refreshCost > normBudget.refreshCost * 1.35, `Ura Refresh cost (${uraBudget.refreshCost}) is ~1.45x Normal (${normBudget.refreshCost})`);
  assert.ok(
    Engine.getRunShatekiShotCost(runUra, metaUra, 5).scoreCost >
      Engine.getRunShatekiShotCost(runNorm, metaUra, 5).scoreCost * 1.35,
    'Ura 5-ball Bonus cost is ~1.45x Normal'
  );

  // 5) Shateki shelf avoids duplicate card IDs across the 10 targets when pool is unlocked
  const fullMeta = Engine.createDefaultMeta();
  for (const p of Data.PARTS) {
    if (!fullMeta.unlockedParts.includes(p.id)) fullMeta.unlockedParts.push(p.id);
  }
  const shelves = Engine.generateShelfLineup(fullMeta, () => 0.37, { includeCharms: false });
  const cardTargets = shelves.flat().filter((t) => t.kind === 'card');
  const uniqueCardIds = new Set(cardTargets.map((t) => t.part.id));
  assert.equal(uniqueCardIds.size, cardTargets.length, 'No duplicate cards appear on the same Shateki shelf');

  // 6) Structural checks: Rewards modal, Buff Drawer anchored inside .dial-stage-slot, faster Shateki speeds
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const shatekiJs = fs.readFileSync(path.join(ROOT, 'js/shateki.js'), 'utf8');
  assert.equal(html.includes('id="shateki-reward-modal"'), true, 'Shateki Rewards modal exists');
  assert.equal(html.includes('id="btn-shateki-open-rewards"'), true, 'Shateki Rewards open button exists');
  const dialSlotIdx = html.indexOf('class="dial-stage-slot"');
  const buffWrapIdx = html.indexOf('id="buff-drawer-wrap"');
  const dialDropIdx = html.indexOf('id="dial-drop-shell"');
  assert.ok(dialSlotIdx > 0 && buffWrapIdx > dialSlotIdx && buffWrapIdx < dialDropIdx, 'Buff drawer sits inside .dial-stage-slot beside watch');
  assert.equal(shatekiJs.includes('minSpd: 96, maxSpd: 186'), true, 'Shateki top shelf speed boosted significantly');
});

test('v42: restored exhilarating Normal difficulty (0.905 OK shrink, uncapped assist stacking, speedometer self-proc fix)', () => {
  const run = Engine.createNewRun();
  assert.equal(Engine.getBaseWindowForRound(1, run), 0.48, 'S1 base OK window stays friendly ±0.48s');
  assert.equal(Engine.getBaseWindowForRound(10, run), 0.2, 'S10 base OK window restored to exhilarating ±0.20s');

  // Normal S6..S9 stay 1.00x base speed under calm condition; S10 is countdown 1.00x
  assert.equal(Engine.generateRoundConfig(4, run, () => 0.5).baseSpeed, 1.0);
  assert.equal(Engine.generateRoundConfig(6, run, () => 0.5).baseSpeed, 1.0);
  assert.equal(Engine.generateRoundConfig(9, run, () => 0.5).baseSpeed, 1.0);
  const rc10 = Engine.generateRoundConfig(10, run, () => 0.5);
  assert.equal(rc10.countdown, true);
  assert.equal(rc10.baseSpeed, 1.0);

  // Magnet stacking is uncapped again for exhilarating builds!
  const runMag = Engine.createNewRun();
  runMag.parts.ast_magnet = 4;
  runMag.goldParts.ast_magnet = 1; // 2x gold -> power = 8 -> 0.20s+
  assert.ok(Engine.getMagnetAssist(runMag, 0.08) >= 0.2, 'Full exhilarating magnet stacking restored');

  // mod_speedometer no longer self-triggers +40 on constant 1.0x Stage 1, but DOES trigger on S5 Trial / speed change
  const runSpd = Engine.createNewRun();
  runSpd.parts.mod_speedometer = 1;
  const rc1 = { round: 1, target: 3.0, baseSpeed: 1.0, speedMode: 'constant', isTrial: false };
  const rc5 = { round: 5, target: 3.0, baseSpeed: 1.28, speedMode: 'constant', isTrial: true };
  const res1 = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc1, run: runSpd, speedAtStop: 0.9, rng: () => 0.5 });
  const res5 = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc5, run: runSpd, speedAtStop: 1.15, rng: () => 0.5 });
  assert.equal(res1.triggeredParts.includes('mod_speedometer'), false, 'mod_speedometer does not self-trigger on constant S1');
  assert.equal(res5.triggeredParts.includes('mod_speedometer'), true, 'mod_speedometer triggers on Trial / speed-change stage');
});

test('v41/v43: Gold Guard on Ura S10, 2x Gold, 40% DUD Title Shateki distribution, and high Bonus Shateki 10-ball cost', () => {
  assert.equal(Data.SLEEVE_TYPES.gold.effectMult, 2);
  assert.equal(Data.SLEEVE_TYPES.gold_guard.effectMult, 2);

  // Verify Title Shateki 10-target shelf (v83) obeys 5% avg DUD + 100:250:380:220 prize distribution across 950 deterministic sweeps!
  const fullMeta = Engine.createDefaultMeta();
  fullMeta.unlockedParts = Data.PARTS.map((p) => p.id);
  const shelfCounts = { DUD: 0, R: 0, SR: 0, SSR: 0, UR: 0 };
  for (let i = 0; i < 950; i++) {
    let calls = 0;
    const rng = () => {
      calls += 1;
      if (calls === 1) return (i % 2 === 0) ? 0.25 : 0.75; // alternates 1 DUD (9 prizes) & 0 DUD (10 prizes) -> exact 5% DUD
      const prizeN = i % 2 === 0 ? 9 : 10;
      if (calls <= 1 + prizeN) return (i + 0.5) / 950;
      return 0.5;
    };
    const sh = Engine.generateShelfLineup(fullMeta, rng, { includeCharms: true }).flat();
    for (const it of sh) shelfCounts[it.kind === 'dud' ? 'DUD' : it.rarity] += 1;
  }
  assert.deepEqual(shelfCounts, { DUD: 475, R: 6460, SR: 1710, SSR: 617, UR: 238 }, 'Title shelf matches 5% DUD + 680:180:65:25 R-dominant split');

  // High Bonus Shateki 10-ball cost makes 10-ball rare luxury
  const runS5 = Engine.createNewRun();
  Engine.initStageState(runS5, 5);
  assert.ok(Engine.getRunShatekiShotCost(runS5, fullMeta, 10).scoreCost >= 8000, 'S5 10-ball Bonus Shateki is >=8,000 pts');
});

test('v44: starter card cooldowns trigger ONLY on STAGE 10 clear (not on failure), Gold Guard ignores cooldown, no Crown Cap CT stat, and free post-run Title Shateki refresh', () => {
  // 1) Base cooldowns per rarity & Crown Cap cooldownReduce stat removed
  assert.equal(Engine.getCardBaseCooldown('ast_magnet'), 1, 'R base cooldown = 1 run');
  assert.equal(Engine.getCardBaseCooldown('mod_metronome'), 2, 'SR base cooldown = 2 runs');
  assert.equal(Engine.getCardBaseCooldown('mod_tenth_digit'), 2, 'SSR base cooldown = 2 runs');
  assert.equal(Engine.getCardBaseCooldown('mod_full_display'), 3, 'UR base cooldown = 3 runs');
  assert.equal(Data.CHARM_STAT_DEFS.cooldownReduce, undefined, 'cooldownReduce stat removed from Crown Caps');
  for (let i = 0; i < 200; i++) {
    const ch = Engine.rollRandomCharm({ rarity: 'UR', rng: () => (i % 100) / 100 });
    assert.equal(ch.stats.some((s) => s.type === 'cooldownReduce'), false, 'Crown Caps never roll cooldownReduce');
  }

  const meta = Engine.createDefaultMeta();
  // Unlock all sleeves (including Ura S10 Gold Guard), then pin exact stock inventory for deterministic testing
  Engine.evaluateUnlocks({ mode: 'ura', maxStreak: 10, streak: 10, victory: true, stats: { maxBlindStreak: 0, bestError: 0.2, justCount: 0 } }, meta);
  meta.stock = {
    ast_magnet: 2, // R (1枠, CT 1)
    mod_metronome: 2, // SR (2枠, CT 2)
    ast_wide_bezel: 2, // R (1枠, CT 1)
    eco_even_pt: 2, // R (1枠, CT 1)
  };

  // Slot 0: Guard + ast_magnet (R, CT 1) | Slot 1: Normal + eco_even_pt (R, CT 1) | Slot 2: Gold Guard + ast_wide_bezel (immune!)
  assert.equal(Engine.setSlotSleeve(meta, 0, 'guard').ok, true);
  assert.equal(Engine.setSlotSleeve(meta, 2, 'gold_guard').ok, true);
  assert.equal(Engine.equipStockCardToDeck(meta, 'ast_magnet', 0).ok, true);
  assert.equal(Engine.equipStockCardToDeck(meta, 'eco_even_pt', 1).ok, true);
  assert.equal(Engine.equipStockCardToDeck(meta, 'ast_wide_bezel', 2).ok, true);

  // 2) FAILED RUN (Game Over before clearing S10): NO cooldowns applied! Familiar Guard build stays equipped for retry!
  const failRun = Engine.createNewRun(meta, { consumeDeck: true });
  assert.equal(Engine.getCardCooldownRemaining(meta, 'ast_magnet'), 0, 'No cooldown on run start');
  assert.equal(Engine.getCardCooldownRemaining(meta, 'eco_even_pt'), 0, 'No cooldown on run start');
  assert.equal(meta.deckSlots[0].partId, 'ast_magnet', 'Guard card stays equipped during run');
  const failRes = Engine.completeRunCooldowns(failRun, meta);
  assert.deepEqual(failRes.cooledIds, [], 'Failed run puts 0 cards on cooldown');
  assert.equal(Engine.getCardCooldownRemaining(meta, 'ast_magnet'), 0, 'Failed run leaves familiar Guard card immediately retryable!');
  assert.equal(meta.deckSlots[0].partId, 'ast_magnet', 'Guard card remains equipped after Game Over!');
  assert.equal(meta.freeTitleRefresh, true, 'Completing a run still grants 1 free Title Shateki shelf refresh');
  assert.equal(Engine.getMetaRefreshShelfCost(meta), 0, 'Free refresh makes shelf refresh cost 0 PT');

  // Consume free refresh without spending PT, then cost reverts to normal 30PT!
  meta.points = 100;
  const freeRef = Engine.refreshMetaShatekiShelf(meta);
  assert.equal(freeRef.ok, true);
  assert.equal(freeRef.free, true);
  assert.equal(meta.points, 100, 'Free refresh spends 0 PT');
  assert.equal(meta.freeTitleRefresh, false);
  assert.equal(Engine.getMetaRefreshShelfCost(meta), 30, 'Subsequent refresh reverts to standard PT cost');

  // 3) VICTORY RUN (STAGE 10 CLEAR): all 3 cards stayed equipped after failRun; now clearing S10 puts non-Gold-Guard cards on cooldown!
  assert.equal(meta.deckSlots[1].partId, 'eco_even_pt', 'Normal card with remaining stock also stays equipped after failed run');
  const winRun = Engine.createNewRun(meta, { consumeDeck: true });
  Engine.initStageState(winRun, 10);
  winRun.stageHitScores = [6500];
  Engine.recomputeStageScore(winRun);
  const winFin = Engine.completeCurrentStage(winRun, meta);
  assert.equal(winFin.isVictory, true);
  assert.equal(Engine.getCardCooldownRemaining(meta, 'ast_magnet'), 1, 'STAGE 10 clear puts Guard-sleeved R on 1-run cooldown');
  assert.equal(Engine.getCardCooldownRemaining(meta, 'eco_even_pt'), 1, 'STAGE 10 clear puts Normal R on 1-run cooldown');
  assert.equal(Engine.getCardCooldownRemaining(meta, 'ast_wide_bezel'), 0, 'Gold Guard card ignores cooldown even on clear!');
  assert.equal(meta.deckSlots[0].partId, null, 'Cooling card auto-unequips from Guard slot on Victory');
  assert.equal(meta.deckSlots[2].partId, 'ast_wide_bezel', 'Gold Guard card stays equipped after Victory!');

  // Cannot re-equip cooling card into normal/guard slot
  const blocked = Engine.equipStockCardToDeck(meta, 'ast_magnet', 0);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'cooldown');

  // CAN equip cooling card into an EMPTY Gold Guard slot (and removing Gold Guard evicts it cleanly!)
  Engine.removeDeckSlot(meta, 2);
  const bypass = Engine.equipStockCardToDeck(meta, 'ast_magnet');
  assert.equal(bypass.ok, true);
  assert.equal(bypass.slotIndex, 2);
  assert.equal(bypass.bypassedCooldownWithGoldGuard, true);
  Engine.setSlotSleeve(meta, 2, null);
  assert.equal(meta.deckSlots[2].partId, null, 'Removing Gold Guard immediately evicts cooling card');
  Engine.setSlotSleeve(meta, 2, 'gold_guard');

  // Auto-fill skips cooling cards for normal/guard slots and picks ready mod_metronome (SR, 2枠) + ast_wide_bezel (R, 1枠)
  Engine.autoFillStarterDeck(meta);
  assert.ok(meta.starterDeck.includes('mod_metronome'), 'Auto-fill selects ready SR card');
  assert.ok(meta.starterDeck.includes('ast_wide_bezel'), 'Auto-fill selects ready R card');
  assert.equal(meta.starterDeck.includes('ast_magnet'), false, 'Auto-fill skips cooling card when ready cards fill slots');

  // 4) Playing Run 2 with SR mod_metronome and clearing S10 -> ticks prior resting ast_magnet (1 -> 0 recovered!) AND sets SR cooldown = 2!
  Engine.removeDeckSlot(meta, 0);
  Engine.removeDeckSlot(meta, 1);
  Engine.removeDeckSlot(meta, 2);
  assert.equal(Engine.equipStockCardToDeck(meta, 'mod_metronome', 0).ok, true);
  const run2 = Engine.createNewRun(meta, { consumeDeck: true });
  assert.equal(Engine.getCardCooldownRemaining(meta, 'ast_magnet'), 1, 'Abandoning Run 2 mid-run does NOT skip Run 1 cooldown');
  Engine.initStageState(run2, 10);
  run2.stageHitScores = [6500];
  Engine.recomputeStageScore(run2);
  Engine.completeCurrentStage(run2, meta);
  assert.equal(Engine.getCardCooldownRemaining(meta, 'ast_magnet'), 0, 'ast_magnet recovers after resting through Run 2');
  assert.equal(Engine.getCardCooldownRemaining(meta, 'mod_metronome'), 2, 'SR carried to Victory gets 2-run cooldown');

  // 5) Save/load persistence of cardCooldowns & freeTitleRefresh via normalizeMeta (and legacy cooldownReduce stripped safely)
  meta.charmBox.push({
    uid: 'legacy_ct',
    templateId: 'charm_crown',
    rarity: 'UR',
    name: '旧キャップ',
    stats: [{ type: 'cooldownReduce', value: 1 }, { type: 'ptPct', value: 60 }],
  });
  const restored = Engine.normalizeMeta(JSON.parse(JSON.stringify(meta)));
  assert.equal(restored.cardCooldowns.mod_metronome, 2);
  assert.equal(restored.freeTitleRefresh, true);
  const legacyCharm = restored.charmBox.find((c) => c.uid === 'legacy_ct');
  assert.equal(legacyCharm.stats.some((s) => s.type === 'cooldownReduce'), false, 'Removed cooldownReduce stat stripped cleanly on load');
  assert.equal(legacyCharm.stats.some((s) => s.type === 'ptPct'), true, 'Valid charm stats preserved on load');
});

test('v46: farming to 0 tries with quota met banks clear so Bonus Shateki stays playable with all stage points (on HIT or MISS), and fresh stages always clear readout UI', () => {
  const meta = Engine.createDefaultMeta();
  meta.bestStreak = 3; // Unlock Bonus Shateki
  meta.nextRunConditionId = 'calm';

  // 1) Stage 3 (quota=300, 1-ball=570): reach 750 pts on final try (triesLeft=0) -> surplus 450 < 570, yet total 750 >= 570!
  const runHit = Engine.createNewRun(meta, { consumeDeck: false });
  Engine.initStageState(runHit, 3);
  runHit.stageTriesTotal = 4;
  runHit.stageTriesUsed = 3; // 1 try left
  runHit.stageHitScores = [650];
  Engine.recomputeStageScore(runHit);
  const rc3 = { round: 3, target: 3.0, baseSpeed: 1.0, speedMode: 'constant', isTrial: false };
  const evHit = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc3, run: runHit }); // +100 -> 750 pts
  const resHit = Engine.applyStageAttempt(runHit, evHit, meta);
  assert.equal(resHit.outcome, 'quota_met_final', '0 tries left with quota met & stageScore >= 1-ball pauses for Bonus Shateki');
  assert.equal(runHit.stageQuotaBanked, true);

  const bud = Engine.getRunShatekiBudget(runHit, meta);
  assert.equal(bud.triesLeft, 0);
  assert.equal(bud.stageQuotaBanked, true);
  assert.equal(bud.spendable, 750, 'All 750 earned points stay spendable at 0 tries once quota is cleared');
  assert.equal(bud.isQuotaMet, true);

  // Shoot 1-ball Bonus Shateki (570 pts -> remaining 180 < 300 quota), still clears cleanly!
  const shot = Engine.payAndConsumeRunShatekiShot(runHit, meta, 1);
  assert.equal(shot.ok, true, 'Bonus Shateki succeeds even at 0 tries left');
  assert.equal(shot.droppedBelowQuota, false, 'Banked stage clear is never revoked by post-clear Bonus Shateki');
  assert.equal(shot.isQuotaMet, true);
  assert.equal(runHit.stageScore, 750 - 570);
  const adv = Engine.completeCurrentStage(runHit, meta);
  assert.equal(adv.ok, true, 'Player can advance to Stage 4 cleanly after spending points at 0 tries');

  // 2) Same when the final farming try is a MISS (0 pts added, already had 650/300): STILL pauses for Bonus Shateki!
  const runMiss = Engine.createNewRun(meta, { consumeDeck: false });
  Engine.initStageState(runMiss, 3);
  runMiss.stageTriesTotal = 4;
  runMiss.stageTriesUsed = 3;
  runMiss.stageHitScores = [650];
  Engine.recomputeStageScore(runMiss);
  const evMiss = Engine.evaluateAttempt({ rawElapsed: 0.4, roundConfig: rc3, run: runMiss });
  assert.equal(evMiss.success, false);
  const resMiss = Engine.applyStageAttempt(runMiss, evMiss, meta);
  assert.equal(resMiss.outcome, 'quota_met_final', 'Missing final farming try still lets player shoot Bonus Shateki with banked score');
  assert.equal(runMiss.stageQuotaBanked, true);
  assert.equal(Engine.payAndConsumeRunShatekiShot(runMiss, meta, 1).ok, true);
  assert.equal(Engine.completeCurrentStage(runMiss, meta).ok, true);

  // 2b) Even when stageScore < minShotCost at 0 tries left (e.g. S3 400/300 < 570), NEVER auto-advance while Bonus Shateki is unlocked!
  const runLow = Engine.createNewRun(meta, { consumeDeck: false });
  Engine.initStageState(runLow, 3);
  runLow.stageTriesTotal = 4;
  runLow.stageTriesUsed = 3;
  runLow.stageHitScores = [300];
  Engine.recomputeStageScore(runLow);
  const resLow = Engine.applyStageAttempt(runLow, evHit, meta); // 400 / 300 (< 570 minShotCost)
  assert.equal(resLow.outcome, 'quota_met_final', 'Never auto-advances at 0 tries while Bonus Shateki is unlocked');
  assert.equal(resLow.canAffordBonusShot, false);
  assert.equal(resLow.minShotCost, 570);
  assert.equal(runLow.stageQuotaBanked, true);

  // 3) Structural check: app.js clears readout UI on fresh stages (stageTriesUsed === 0) & tracks phase timers
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  assert.equal(appJs.includes('function clearPlayReadoutUi()'), true);
  assert.equal(appJs.includes('function clearPendingPhaseTimer()'), true);
  assert.equal(appJs.includes('(state.run.stageTriesUsed || 0) === 0 && state.phase === \'ready\''), true);
});

test('v52: Normal Stage 5 uses fair 1.00x Precision Trial (quota -18% -> 670, SAFE half score keeping combo, GREAT+ +15 base)', () => {
  const meta = Engine.createDefaultMeta();
  meta.nextRunConditionId = 'calm';
  const run = Engine.createNewRun(meta, { consumeDeck: false });
  Engine.initStageState(run, 5);
  assert.equal(run.stageQuota, 670, 'Stage 5 Precision Trial lowers quota by -18% (820 -> 670)');

  const rc5 = Engine.generateRoundConfig(5, run, () => 0.5);
  assert.equal(rc5.isTrial, true);
  assert.equal(rc5.trial.id, 'precision_trial');
  assert.equal(rc5.baseSpeed, 1.0, 'Stage 5 Precision Trial keeps fair 1.00x clock speed');
  assert.equal(rc5.precisionTrial, true);

  // GREAT (±0.08s) gets +15 base bonus (50 + 15 = 65); SAFE (±0.20s) stays successful (keeps combo!) at half score (30 * 0.5 = 15)
  const rc5Fixed = { ...rc5, target: 3.0 };
  const resGreat = Engine.evaluateAttempt({ rawElapsed: 3.08, roundConfig: rc5Fixed, run });
  assert.equal(resGreat.grade, 'GREAT');
  assert.equal(resGreat.stagePointsEarned, 65, 'Precision Trial grants +15 base on GREAT+');

  const resSafe = Engine.evaluateAttempt({ rawElapsed: 3.20, roundConfig: rc5Fixed, run });
  assert.equal(resSafe.success, true, 'SAFE still succeeds and preserves combo on Stage 5');
  assert.equal(resSafe.grade, 'SAFE');
  assert.equal(resSafe.stagePointsEarned, 15, 'Precision Trial halves SAFE score (30 -> 15)');
});

test('v53: Ura Mode One-Wing gimmick (片翼の刻) bans early or late side at fair 1.00x speed while preserving JUST and Tourbillon 35% rescue', () => {
  assert.ok(Data.URA_GIMMICK_MAP.one_wing, 'one_wing gimmick exists in URA_GIMMICK_MAP');
  assert.equal(Data.URA_GIMMICKS.length, 5, 'Ura mode now has 5 gimmicks');

  const meta = Engine.createDefaultMeta();
  meta.uraUnlocked = true;
  Engine.setSelectedMode(meta, 'ura');
  const run = Engine.createNewRun(meta, { consumeDeck: false });
  run.uraGimmick = Data.URA_GIMMICK_MAP.one_wing;
  const rc = { round: 2, target: 3.0, baseSpeed: 1.0, speedMode: 'constant', isTrial: false };

  // 1) early_only (遅止め禁止): early & JUST succeed, +0.05s overshoot is MISS, clock stays 1.00x!
  run.uraOneWingSide = 'early_only';
  const winEarlyOnly = Engine.getEffectiveWindows(2, run);
  assert.ok(winEarlyOnly.early > 0.3);
  assert.equal(winEarlyOnly.late, 0, 'Late side completely banned without Tourbillon');
  assert.equal(Engine.computeClockSpeed(rc, 1.5, run, {}), 1.0, 'One-Wing keeps fair 1.00x clock speed');
  assert.equal(Engine.evaluateAttempt({ rawElapsed: 2.85, roundConfig: rc, run }).success, true, 'Early stop succeeds');
  assert.equal(Engine.evaluateAttempt({ rawElapsed: 3.00, roundConfig: rc, run }).grade, 'JUST', 'Exact 0.00s JUST succeeds');
  assert.equal(Engine.evaluateAttempt({ rawElapsed: 3.05, roundConfig: rc, run }).success, false, 'Overshoot misses under early_only');

  // 2) late_only (早止め禁止): late & JUST succeed, -0.05s undershoot is MISS!
  run.uraOneWingSide = 'late_only';
  const winLateOnly = Engine.getEffectiveWindows(2, run);
  assert.equal(winLateOnly.early, 0, 'Early side completely banned without Tourbillon');
  assert.ok(winLateOnly.late > 0.3);
  assert.equal(Engine.evaluateAttempt({ rawElapsed: 3.15, roundConfig: rc, run }).success, true, 'Late stop succeeds');
  assert.equal(Engine.evaluateAttempt({ rawElapsed: 3.00, roundConfig: rc, run }).grade, 'JUST', 'Exact 0.00s JUST succeeds');
  assert.equal(Engine.evaluateAttempt({ rawElapsed: 2.95, roundConfig: rc, run }).success, false, 'Undershoot misses under late_only');

  // 3) Tourbillon rescues 35% of the banned side!
  run.complications.tourbillon = true;
  const winTour = Engine.getEffectiveWindows(2, run);
  assert.ok(winTour.early >= 0.1, `Tourbillon restores 35% of banned early side (got ${winTour.early})`);
  assert.equal(Engine.evaluateAttempt({ rawElapsed: 2.95, roundConfig: rc, run }).success, true, 'Tourbillon saves slight slip into banned wing');

  // 4) Structural check (v54): Shateki canvas & 4-choice modal display RPG "E" equipped badges
  const shatekiJs = fs.readFileSync(path.join(ROOT, 'js/shateki.js'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  assert.equal(shatekiJs.includes('this._frameEquippedIds'), true, 'Shateki canvas tracks equipped cards per frame');
  assert.equal(shatekiJs.includes("ctx.fillText('E'"), true, 'Shateki canvas draws E badge on equipped card targets');
  assert.equal(appJs.includes('getEquippedPartIds'), true, 'app.js supplies active/starter equipped card IDs to Shateki');
  assert.equal(appJs.includes('equip-e-ribbon'), true, 'Stage clear 4-choice modal renders E equipped ribbon');
  assert.equal(appJs.includes('equip-e-inline'), true, 'Rewards modal & card headers render inline E badge');
});

test('v55: UR & SSR spawn rates are genuinely rare across Title, Bonus, and Ura Forced Shateki (no guaranteed UR/SSR shelves)', () => {
  const fullMeta = Engine.createDefaultMeta();
  fullMeta.unlockedParts = Data.PARTS.map((p) => p.id);

  // 1) Bonus Shateki shelf deterministic sweep (800 sweeps): exact 2 DUD + 8 prizes at 430:280:72:18
  const bonusShelfCounts = { DUD: 0, R: 0, SR: 0, SSR: 0, UR: 0 };
  let bonusShelvesWithNoSsrUr = 0;
  for (let i = 0; i < 800; i++) {
    let calls = 0;
    const rng = () => {
      if (calls < 8) { calls += 1; return (i + 0.5) / 800; }
      return 0.5;
    };
    const flat = Engine.generateShelfLineup(fullMeta, rng, { includeCharms: false }).flat();
    let hasHigh = false;
    for (const it of flat) {
      const k = it.kind === 'dud' ? 'DUD' : it.rarity;
      bonusShelfCounts[k] += 1;
      if (k === 'SSR' || k === 'UR') hasHigh = true;
    }
    if (!hasHigh) bonusShelvesWithNoSsrUr += 1;
  }
  assert.deepEqual(bonusShelfCounts, { DUD: 1600, R: 3440, SR: 2240, SSR: 576, UR: 144 }, 'Bonus shelf obeys 20% DUD + 430:280:72:18');
  assert.equal(bonusShelvesWithNoSsrUr, 710, 'Most Bonus Shateki shelves contain only R/SR instead of guaranteed UR+SSR');

  // 2) Bonus Shateki respawn deterministic sweep (1000 sweeps): exact 200/430/280/72/18
  const bonusRepCounts = { DUD: 0, R: 0, SR: 0, SSR: 0, UR: 0 };
  for (let i = 0; i < 1000; i++) {
    let called = false;
    const rng = () => {
      if (!called) { called = true; return (i + 0.5) / 1000; }
      return 0.5;
    };
    const rep = Engine.rollShatekiReplacementItem(fullMeta, 0, rng, { includeCharms: false });
    bonusRepCounts[rep.kind === 'dud' ? 'DUD' : rep.rarity] += 1;
  }
  assert.deepEqual(bonusRepCounts, { DUD: 200, R: 430, SR: 280, SSR: 72, UR: 18 }, 'Bonus respawn obeys 20/43/28/7.2/1.8%');

  // 3) Ura Forced Shateki shelf: exact 5 Merit + 5 Demerit, weighted R:48% / SR:36% / SSR:12.5% / UR:3.5%, deduped cards!
  let seed = 1337;
  const seededRng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const uraMeritCounts = { R: 0, SR: 0, SSR: 0, UR: 0 };
  let uraShelvesWithoutHigh = 0;
  for (let s = 0; s < 400; s++) {
    const flat = Engine.generateUraForcedShelfLineup(fullMeta, seededRng).flat();
    const merits = flat.filter((it) => it.kind === 'card');
    const curses = flat.filter((it) => it.kind === 'demerit');
    assert.equal(merits.length, 5, 'Ura Forced Shateki always has 5 merit cards');
    assert.equal(curses.length, 5, 'Ura Forced Shateki always has 5 demerit curses');
    const uniqIds = new Set(merits.map((it) => it.part.id));
    assert.equal(uniqIds.size, 5, 'Ura Forced Shateki deduplicates merit cards on the shelf');
    let hasHigh = false;
    for (const m of merits) {
      uraMeritCounts[m.rarity] += 1;
      if (m.rarity === 'SSR' || m.rarity === 'UR') hasHigh = true;
    }
    if (!hasHigh) uraShelvesWithoutHigh += 1;
  }
  assert.ok(uraMeritCounts.UR <= 110, `Ura UR count across 2000 merit slots should be rare (~70), got ${uraMeritCounts.UR}`);
  assert.ok(uraMeritCounts.SSR <= 320, `Ura SSR count across 2000 merit slots should be balanced (~250), got ${uraMeritCounts.SSR}`);
  assert.ok(uraShelvesWithoutHigh >= 130, `Many Ura Forced shelves should have no UR/SSR (~168/400), got ${uraShelvesWithoutHigh}`);

  // 4) v58/v83: Title Shateki ALWAYS guarantees at least 2 distinct Crown Caps and <= 1 DUD on every fresh shelf!
  for (let s = 0; s < 60; s++) {
    const flat = Engine.generateShelfLineup(fullMeta, seededRng, { includeCharms: true }).flat();
    const charms = flat.filter((it) => it.kind === 'charm');
    const duds = flat.filter((it) => it.kind === 'dud');
    assert.ok(duds.length <= 1, 'Title shelf has at most 1 DUD (v83 ultra-low DUD)');
    assert.equal(charms.length, 2, 'Title shelf with all cards unlocked guarantees 2 Crown Caps');
    const uniqTpl = new Set(charms.map((c) => c.charmTemplate.id));
    assert.equal(uniqTpl.size, 2, 'The 2 Crown Caps on a fresh shelf have distinct templates');
  }
});

test('v56: stage-clear 4-choice reroll spends leftover stageScore with quota-scaled escalating cost and avoids repeating current cards', () => {
  const meta = Engine.createDefaultMeta();
  meta.unlockedParts = Data.PARTS.map((p) => p.id);
  const run = Engine.createNewRun(meta, { consumeDeck: false });

  // Stage 3 (quota 300) -> 1st reroll = 120, 2nd = 190, 3rd = 290
  Engine.initStageState(run, 3);
  run.stageHitScores = [600];
  Engine.recomputeStageScore(run);
  assert.equal(run.stageScore, 600);

  const initInfo = Engine.getStageChoiceRerollInfo(run);
  assert.equal(initInfo.cost, 120, 'S3 1st reroll costs 40% of 300 quota = 120');
  assert.equal(initInfo.canAfford, true);

  const initialChoices = Engine.rollStageChoices(run, meta, 4, () => 0.25);
  const initialIds = initialChoices.map((c) => c.part.id);
  assert.equal(initialIds.length, 4);

  const metaPtBefore = meta.points;
  const r1 = Engine.rerollStageChoices(run, meta, { excludePartIds: initialIds, rng: () => 0.25 });
  assert.equal(r1.ok, true);
  assert.equal(r1.costPaid, 120);
  assert.equal(r1.stageScore, 480);
  assert.equal(meta.points, metaPtBefore, 'Stage-score reroll does NOT consume permanent PT');
  assert.equal(
    r1.choices.every((c) => !initialIds.includes(c.part.id)),
    true,
    'Reroll avoids repeating previous 4 cards when pool allows'
  );
  assert.equal(r1.nextInfo.cost, 190, 'S3 2nd reroll escalates to 1.6x (190)');

  // 2nd reroll: 480 - 190 = 290
  const r2 = Engine.rerollStageChoices(run, meta, {
    excludePartIds: r1.choices.map((c) => c.part.id),
    rng: () => 0.5,
  });
  assert.equal(r2.ok, true);
  assert.equal(r2.costPaid, 190);
  assert.equal(r2.stageScore, 290);
  assert.equal(r2.nextInfo.cost, 290, 'S3 3rd reroll escalates to 2.4x (290)');

  // 3rd reroll: 290 - 290 = 0
  const r3 = Engine.rerollStageChoices(run, meta, {
    excludePartIds: r2.choices.map((c) => c.part.id),
    rng: () => 0.75,
  });
  assert.equal(r3.ok, true);
  assert.equal(r3.stageScore, 0);

  // 4th reroll rejected cleanly due to 0 remaining stage score
  const r4 = Engine.rerollStageChoices(run, meta, { rng: () => 0.5 });
  assert.equal(r4.ok, false);
  assert.equal(r4.reason, 'insufficient_score');

  // Next stage resets stageChoiceRerolls to 0 (Stage 1 quota 80 -> min 40)
  Engine.initStageState(run, 1);
  assert.equal(run.stageChoiceRerolls, 0);
  assert.equal(Engine.getStageChoiceRerollInfo(run).cost, 40, 'S1 base reroll cost clamps cleanly to 40');

  // Structural UI check
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  assert.equal(html.includes('id="btn-vs-reroll"'), true, '4-choice modal includes reroll button');
  assert.equal(html.includes('id="vs-reroll-cost"'), true, '4-choice modal displays reroll cost & remaining score');
  assert.equal(appJs.includes('rerollStageChoiceModal'), true, 'app.js wires up rerollStageChoiceModal');
});

test('v57: START button shows remaining tries badge, build dock scrolls horizontally, and all 36 original pixel icons exist and are wired', () => {
  const expectedIcons = [
    'cond_calm',
    'cond_swift',
    'cond_longhand',
    'cond_silent',
    'cond_needle',
    'cond_tempest',
    'gim_precision',
    'gim_countdown',
    'gim_big_point',
    'gim_downer_param',
    'gim_one_wing',
    'gim_crazy_time',
    'gim_naked',
    'ui_equip',
    'ui_trophy',
    'ui_cards',
    'ui_crown_cap',
    'ui_stats',
    'ui_sound_on',
    'ui_sound_off',
    'ui_coin',
    'ui_ticket',
    'ui_ball',
    'ui_reroll',
    'ui_mode_normal',
    'ui_mode_ura',
    'ui_streak',
    'ui_clock_speed',
  ];
  for (const name of expectedIcons) {
    const p = path.join(ROOT, 'assets/pixel/icons', `${name}.png`);
    assert.equal(fs.existsSync(p), true, `Missing original pixel icon: assets/pixel/icons/${name}.png`);
  }
  for (const curse of Data.DEMERIT_CARDS) {
    const p = path.join(ROOT, 'assets/pixel/curses', `${curse.id}.png`);
    assert.equal(fs.existsSync(p), true, `Missing original curse sprite: assets/pixel/curses/${curse.id}.png`);
  }

  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const shatekiJs = fs.readFileSync(path.join(ROOT, 'js/shateki.js'), 'utf8');

  // 1) Remaining tries counter badge on START button
  assert.equal(html.includes('id="btn-trigger-tries"'), true, 'START button contains #btn-trigger-tries badge');
  assert.equal(appJs.includes("$('btn-trigger-tries')"), true, 'app.js updates #btn-trigger-tries');

  // 2) Horizontally scrollable build skill dock (#parts-grid)
  assert.equal(css.includes('#screen-play .parts-grid') && css.includes('overflow-x: auto !important'), true, 'Play build dock enables horizontal scroll');
  assert.equal(appJs.includes("const isScrollablePlayDock = targetEl.id === 'parts-grid'"), true, 'Play build dock renders all active skills without cutoff');

  // 3) Original pixel icons wired into UI and Shateki canvas
  assert.equal(appJs.includes('function condIconHtml('), true, 'app.js uses condIconHtml for Run Conditions (incl. 針穴の刻)');
  assert.equal(appJs.includes('function gimmickIconHtml('), true, 'app.js uses gimmickIconHtml for Gimmicks & Trials');
  assert.equal(appJs.includes('function curseSpriteHtml('), true, 'app.js uses curseSpriteHtml for Demerit Curses');
  assert.equal(shatekiJs.includes('assets/pixel/curses/'), true, 'Shateki canvas draws original curse pixel sprites');
});

test('v59: secret achievements 爆破技師 (8.98s -> 5-min 360° bomb) & カード複製会社設立 (10.00s -> expensive cloning) + 1% DUD clue graffiti', () => {
  const meta = Engine.createDefaultMeta();
  const run = Engine.createNewRun(meta, { consumeDeck: false });

  // 1) Timeout floor >= 12.0s so 8.98s and 10.00s are ALWAYS reachable on any stage!
  const rc = Engine.generateRoundConfig(1, run, () => 0.5);
  assert.ok(rc.timeoutAt >= 12.0, `timeoutAt must be >= 12.0s so 8.98s & 10.00s are reachable, got ${rc.timeoutAt}`);

  // 2) Initially locked & hidden (secret)
  assert.equal(Engine.isBombShatekiUnlocked(meta), false);
  assert.equal(Engine.isCardCloneUnlocked(meta), false);
  assert.equal(Engine.getBombShatekiStatus(meta, 100000).unlocked, false);

  // 3) Stopping at 8.98s (even on MISS!) unlocks 💣 爆破技師 -> bomb_shateki!
  const res898 = Engine.evaluateAttempt({ rawElapsed: 8.98, roundConfig: rc, run, timedOut: false });
  assert.equal(res898.success, false, '8.98s on S1 is a MISS');
  Engine.recordAttemptAnalytics(meta, { res: res898, roundConfig: rc });
  assert.equal(meta.funStats.stoppedAt898, 1);
  const unlocked1 = Engine.evaluateUnlocks(run, meta);
  assert.ok(unlocked1.some((m) => m.id === 'u_secret_bomb_tech'), '8.98s unlocks 爆破技師 even on MISS');
  assert.equal(Engine.isBombShatekiUnlocked(meta), true);

  // 4) 5-minute (300,000ms) real-time cooldown on 360° Bomb Shateki + persistence through normalizeMeta
  const t0 = 1_700_000_000_000;
  assert.equal(Engine.getBombShatekiStatus(meta, t0).ready, true);
  const fired = Engine.consumeBombShatekiShot(meta, t0);
  assert.equal(fired.ok, true);
  assert.equal(fired.bombReadyAt, t0 + 5 * 60 * 1000);

  // Blocked cleanly during cooldown (e.g. 2 min later -> 3:00 remaining)
  const midStatus = Engine.getBombShatekiStatus(meta, t0 + 120_000);
  assert.equal(midStatus.ready, false);
  assert.equal(midStatus.remainingSec, 180);
  assert.equal(Engine.formatCooldownMMSS(midStatus.remainingSec), '3:00');
  const blocked = Engine.consumeBombShatekiShot(meta, t0 + 120_000);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'cooldown');

  // Persisted cleanly across normalizeMeta
  const reloaded = Engine.normalizeMeta(JSON.parse(JSON.stringify(meta)));
  assert.equal(reloaded.bombReadyAt, t0 + 300_000);
  assert.equal(Engine.getBombShatekiStatus(reloaded, t0 + 300_000).ready, true, 'Ready right after 5 full minutes');

  // 5) Stopping at 10.00s exact (even on MISS!) unlocks 🏢 カード複製会社設立 -> card_clone_co!
  const res1000 = Engine.evaluateAttempt({ rawElapsed: 10.0, roundConfig: rc, run, timedOut: false });
  assert.equal(res1000.success, false, '10.00s on S1 is a MISS');
  Engine.recordAttemptAnalytics(meta, { res: res1000, roundConfig: rc });
  assert.equal(meta.funStats.stoppedAt1000, 1);
  const unlocked2 = Engine.evaluateUnlocks(run, meta);
  assert.ok(unlocked2.some((m) => m.id === 'u_secret_card_clone'), '10.00s unlocks カード複製会社設立 even on MISS');
  assert.equal(Engine.isCardCloneUnlocked(meta), true);

  // 6) v60/v62/v64 Card Cloning Company: starts at 1 line (PT-only, poor Lv.0 efficiency) -> Research unlocks Recycler, RP mode, 5 lines!
  const rPart = Data.PARTS.find((p) => p.rarity === 'R');
  const srPart = Data.PARTS.find((p) => p.rarity === 'SR');
  const urPart = Data.PARTS.find((p) => p.rarity === 'UR');
  assert.equal(Engine.getUnlockedCloneLines(meta), 1, 'Starts with 1 production line unlocked');
  assert.equal(Engine.isRecyclerUnlocked(meta), false, 'Recycler starts locked before Recycler Research Lv.1');
  assert.equal(Engine.getCloneRecipe(rPart, meta).ptCost, 240);
  assert.equal(Engine.getCloneRecipe(rPart, meta).rpCost, 50);
  assert.equal(Engine.getCloneRecipe(rPart, meta).durationSec, 240);
  assert.equal(Engine.getCloneRecipe(rPart, meta).outputCount, 1);
  assert.equal(Engine.getCloneRecipe(urPart, meta).ptCost, 3000);
  assert.equal(Engine.getCloneRecipe(urPart, meta).rpCost, 700);
  assert.equal(Engine.getCloneRecipe(urPart, meta).durationSec, 3600);

  // Unlock Recycler Research Lv.1 (500 PT) to test Recycler & RP mode!
  meta.stock = { [rPart.id]: 2, [srPart.id]: 1 };
  meta.clonedStock = {};
  meta.points = 1000;
  meta.recyclePoints = 0;
  assert.equal(Engine.startCardRecycle(meta, rPart.id, 'original', t0).reason, 'recycler_locked');
  assert.equal(Engine.upgradeCloneResearch(meta, 'recycler', t0).ok, true);
  assert.equal(Engine.isRecyclerUnlocked(meta), true);
  // v67: Place 1 Cloning Line & 1 Recycler Furnace from Equipment Inventory!
  assert.equal(Engine.placeCloneLineFromInventory(meta).ok, true);
  assert.equal(Engine.placeFurnaceFromInventory(meta, t0).ok, true);

  const recStart = Engine.startCardRecycle(meta, rPart.id, 'original', t0);
  assert.equal(recStart.ok, true);
  assert.equal(Engine.getOriginalStockCount(meta, rPart.id), 1, 'Recycling consumes 1 original');
  assert.equal(recStart.job.rpYield, 25);
  assert.equal(recStart.job.durationMs, 90_000);

  // Recycler full at 1/1 furnace until Recycler Research Lv.2!
  const recFull = Engine.startCardRecycle(meta, srPart.id, 'original', t0 + 10_000);
  assert.equal(recFull.ok, false);
  assert.equal(recFull.reason, 'recycler_full');

  // Fit 1 Original rPart into Line 1 Mold Slot (consumes 1 Original once; defaults to PT mode & autoEnabled ON!)
  const moldRes = Engine.installCloneMold(meta, 0, rPart.id, t0 + 10_000);
  assert.equal(moldRes.ok, true);
  assert.equal(Engine.getOriginalStockCount(meta, rPart.id), 0, 'Fitting mold consumes 1 Original card once');
  assert.equal(meta.cloneCompany.lines[0].moldPartId, rPart.id);
  assert.equal(meta.cloneCompany.lines[0].fuelMode, 'pt');
  assert.equal(meta.cloneCompany.lines[0].autoEnabled, true);
  Engine.setCloneAutoSettings(meta, { autoPtPercent: 50, autoRpEnabled: true }, t0 + 10_000);

  // Award 480 PT -> 50% (240 PT) routes into Line 1 PT hopper -> AUTO-STARTS CLONING immediately in PT mode (0 RP needed!)
  const awPt = Engine.awardMetaPoints(meta, 480, t0 + 20_000);
  assert.equal(awPt.routedToLines, 240);
  assert.equal(awPt.addedToWallet, 240);
  assert.ok(meta.cloneCompany.lines[0].job, 'Line 1 auto-started cloning in PT mode once PT filled!');
  assert.equal(meta.cloneCompany.lines[0].job.finishAt, t0 + 20_000 + 240_000);

  // At t0 + 90s: Recycle completes (+25 RP to wallet because Line 1 is in PT mode!)
  const tick1 = Engine.tickCloneCompany(meta, t0 + 90_000);
  assert.equal(tick1.completedRecycles.length, 1);
  assert.equal(meta.recyclePoints, 25);

  // At t0 + 260s: Cloning completes -> yields +1 CLONED card strictly in meta.clonedStock (mold stays installed!)
  const tick2 = Engine.tickCloneCompany(meta, t0 + 260_000);
  assert.equal(tick2.completedClones.length, 1);
  assert.equal(Engine.getOriginalStockCount(meta, rPart.id), 0, 'Original stock stays 0');
  assert.equal(Engine.getClonedStockCount(meta, rPart.id), 1, 'Cloned stock gained +1 copy');
  assert.equal(Engine.getStockCount(meta, rPart.id), 1, 'Total usable stock = 1');
  assert.equal(meta.cloneCompany.lines[0].moldPartId, rPart.id, 'Mold stays locked in Line 1 for continuous cloning!');

  // Produce a second clone manually with PT (NO extra Original needed!)
  meta.points = 5000;
  const secondRun = Engine.startCloneLineManual(meta, 0, t0 + 265_000);
  assert.equal(secondRun.ok, true, 'Fitted mold can keep producing clones using PT');
  Engine.tickCloneCompany(meta, t0 + 265_000 + 240_000);
  assert.equal(Engine.getClonedStockCount(meta, rPart.id), 2);
  assert.equal(meta.cloneCompany.lines[0].totalProduced, 2);

  // STRICT RULE: Cloned cards CANNOT be installed as a mold!
  meta.cloneCompany.research.slots = 1; // 2 lines
  assert.equal(Engine.placeCloneLineFromInventory(meta, 1).ok, true);
  const recloneAttempt = Engine.installCloneMold(meta, 1, rPart.id, t0 + 510_000);
  assert.equal(recloneAttempt.ok, false);
  assert.equal(recloneAttempt.reason, 'cloned_cannot_reclone', 'Cloned cards cannot be fitted as a mold!');
  assert.equal(Engine.storeCloneLineToInventory(meta, 1, t0 + 510_000).ok, true);
  meta.cloneCompany.research.slots = 0;

  // Cloned cards CAN be recycled (at Lv.1 yields lower RP than Originals: 13 RP vs 25 RP!)
  const recClone = Engine.startCardRecycle(meta, rPart.id, 'cloned', t0 + 510_000);
  assert.equal(recClone.ok, true, 'Cloned cards can be fed into the Recycler');
  assert.equal(recClone.job.rpYield, 13, 'Cloned card recycle yield is poor (50%) at Recycler Lv.1');
  assert.equal(Engine.getClonedStockCount(meta, rPart.id), 1);

  // Cloned cards CAN be equipped to starter deck and are consumed BEFORE Originals on run start!
  meta.stock[rPart.id] = 1; // 1 Original + 1 Cloned
  Engine.equipStockCardToDeck(meta, rPart.id);
  Engine.createNewRun(meta, { consumeDeck: true });
  assert.equal(Engine.getClonedStockCount(meta, rPart.id), 0, 'Run start consumes Cloned copy first');
  assert.equal(Engine.getOriginalStockCount(meta, rPart.id), 1, 'Original copy is preserved!');

  // Slots Research expansion: Lv.0->5 unlocks 1->2->3->4->5 lines & 0->1->1->2->2->3 sleeves!
  meta.points = 60000;
  assert.equal(Engine.upgradeCloneResearch(meta, 'slots', t0 + 520_000).costPaid, 800);
  assert.equal(Engine.upgradeCloneResearch(meta, 'slots', t0 + 520_000).costPaid, 2500);
  assert.equal(Engine.upgradeCloneResearch(meta, 'slots', t0 + 520_000).costPaid, 6000);
  assert.equal(Engine.upgradeCloneResearch(meta, 'slots', t0 + 520_000).costPaid, 14000);
  assert.equal(Engine.upgradeCloneResearch(meta, 'slots', t0 + 520_000).costPaid, 28000);
  assert.equal(Engine.getUnlockedCloneLines(meta), 5);
  assert.equal(Engine.getMaxRecycleSleeves(meta), 3);
  assert.equal(Engine.upgradeCloneResearch(meta, 'slots', t0 + 520_000).reason, 'max_level');

  // Persistence check across normalizeMeta
  const ccReloaded = Engine.normalizeMeta(JSON.parse(JSON.stringify(meta)));
  assert.equal(ccReloaded.cloneCompany.linesUnlocked, 5);
  assert.equal(ccReloaded.cloneCompany.research.slots, 5);
  assert.equal(ccReloaded.cloneCompany.recycleJobs.length, 1);
  assert.equal(ccReloaded.cloneCompany.lines[0].moldPartId, rPart.id);
  assert.equal(ccReloaded.cloneCompany.lines[0].totalProduced, 2);

  // 7) ~1% Secret Graffiti Clues on Shateki DUD targets (both messages appear!)
  let seed = 424242;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let totalDuds = 0;
  let clue898 = 0;
  let clue1000 = 0;
  for (let i = 0; i < 5000; i++) {
    const it = Engine.rollShatekiReplacementItem(meta, 0, rng, { includeCharms: false });
    if (it.kind === 'dud') {
      totalDuds += 1;
      if (it.clue && it.clue.id === 'clue_bomb_898') clue898 += 1;
      if (it.clue && it.clue.id === 'clue_clone_1000') clue1000 += 1;
    }
  }
  const totalClues = clue898 + clue1000;
  assert.ok(totalDuds >= 900);
  assert.ok(clue898 >= 1 && clue1000 >= 1, `Both DUD graffiti clues must spawn (got 898:${clue898}, 1000:${clue1000})`);
  const clueRate = totalClues / totalDuds;
  assert.ok(clueRate > 0.002 && clueRate < 0.03, `DUD clue rate should be ~1%, got ${(clueRate * 100).toFixed(2)}%`);

  // 8) Assets, SFX & UI hooks check
  assert.equal(fs.existsSync(path.join(ROOT, 'assets/pixel/icons/ui_bomb.png')), true);
  assert.equal(fs.existsSync(path.join(ROOT, 'assets/pixel/icons/ui_clone_co.png')), true);
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const shatekiJs = fs.readFileSync(path.join(ROOT, 'js/shateki.js'), 'utf8');
  const audioJs = fs.readFileSync(path.join(ROOT, 'js/audio.js'), 'utf8');
  assert.equal(html.includes('id="btn-shateki-bomb"'), true);
  assert.equal(html.includes('id="screen-clone-co"'), true);
  assert.equal(html.includes('id="cc-lines-list"'), true);
  assert.equal(html.includes('id="cc-recycle-picker"'), true);
  assert.equal(shatekiJs.includes('fireBombThrow(') && shatekiJs.includes('_detonateBomb('), true);
  assert.equal(audioJs.includes('playBombExplode(') && audioJs.includes('playCardClone('), true);
});

test('v61: Recycle Sleeve designates cards to auto-feed into Recycler while protecting equipped cards & supporting all/cloned_only/original_only modes', () => {
  const meta = Engine.createDefaultMeta();
  meta.unlockedMilestones.push('u_secret_card_clone');
  meta.cloneCompany.research.recycler = 2; // 2 furnaces unlocked
  meta.cloneCompany.research.slots = 3; // 2 recycle sleeves unlocked
  Engine.placeRecycleSleeveFromInventory(meta);
  Engine.placeRecycleSleeveFromInventory(meta);
  Engine.placeFurnaceFromInventory(meta, 1_700_100_000_000);
  Engine.placeFurnaceFromInventory(meta, 1_700_100_000_000);
  const rPart = Data.PARTS.find((p) => p.rarity === 'R');
  const srPart = Data.PARTS.find((p) => p.rarity === 'SR');
  const t0 = 1_700_100_000_000;

  // 1) Equipped card is PROTECTED even when designated in Recycle Sleeve!
  meta.stock = { [rPart.id]: 1 };
  Engine.equipStockCardToDeck(meta, rPart.id);
  const eqSleeve = Engine.setCardRecycleSleeve(meta, rPart.id, true, { mode: 'all', nowMs: t0 });
  assert.equal(eqSleeve.ok, true);
  assert.equal(Engine.isCardInRecycleSleeve(meta, rPart.id), true);
  assert.equal(meta.cloneCompany.recycleJobs.length, 0, 'Equipped copy must NOT be eaten by Recycle Sleeve');

  // 2) Obtaining a spare copy (e.g. from Shateki) auto-feeds immediately on tick!
  Engine.awardShatekiPrize(meta, rPart.id);
  assert.equal(Engine.getOriginalStockCount(meta, rPart.id), 2);
  const tick1 = Engine.tickCloneCompany(meta, t0 + 1000);
  assert.equal(tick1.autoStartedRecycles.length, 1, 'Spare copy auto-fed into Recycler');
  assert.equal(Engine.getOriginalStockCount(meta, rPart.id), 1, 'Equipped copy remains intact');
  assert.equal(meta.cloneCompany.recycleJobs.length, 1);

  // 3) Mode 'cloned_only' skips Originals and ONLY auto-recycles Cloned copies!
  meta.stock[srPart.id] = 2;
  meta.clonedStock[srPart.id] = 0;
  Engine.setCardRecycleSleeve(meta, srPart.id, true, { mode: 'cloned_only', nowMs: t0 + 2000 });
  assert.equal(Engine.getOriginalStockCount(meta, srPart.id), 2, 'cloned_only leaves Originals untouched');

  // Adding a Cloned copy immediately auto-feeds it on tick!
  meta.clonedStock[srPart.id] = 1;
  const tick2 = Engine.tickCloneCompany(meta, t0 + 3000);
  assert.equal(tick2.autoStartedRecycles.length, 1);
  assert.equal(tick2.autoStartedRecycles[0].job.source, 'cloned');
  assert.equal(Engine.getClonedStockCount(meta, srPart.id), 0);
  assert.equal(Engine.getOriginalStockCount(meta, srPart.id), 2);

  // 4) Mode cycling: cloned_only -> original_only -> all, and persistence through normalizeMeta!
  const cyc = Engine.cycleRecycleSleeveMode(meta, srPart.id, t0 + 4000);
  assert.equal(cyc.mode, 'original_only');
  const reloaded = Engine.normalizeMeta(JSON.parse(JSON.stringify(meta)));
  assert.equal(Engine.getRecycleSleeveEntry(reloaded, srPart.id).mode, 'original_only');
  assert.equal(Engine.isCardInRecycleSleeve(reloaded, rPart.id), true);

  // 5) Removing from Recycle Sleeve stops auto-recycling cleanly
  Engine.setCardRecycleSleeve(reloaded, srPart.id, false, { nowMs: t0 + 5000 });
  assert.equal(Engine.isCardInRecycleSleeve(reloaded, srPart.id), false);

  // 6) Asset & UI hook checks
  assert.equal(fs.existsSync(path.join(ROOT, 'assets/pixel/icons/ui_recycle_sleeve.png')), true);
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.equal(html.includes('id="cc-recycle-sleeves-list"'), true);
  assert.equal(html.includes('id="cc-sleeve-count-badge"'), true);
});

test('v62: Persistent Mold-Slot Factory continuously clones without re-consuming Originals, supports 5x hopper offline catch-up, and safely clears molds', () => {
  const meta = Engine.createDefaultMeta();
  meta.unlockedMilestones.push('u_secret_card_clone');
  const rPart = Data.PARTS.find((p) => p.rarity === 'R');
  const srPart = Data.PARTS.find((p) => p.rarity === 'SR');
  const recR = Engine.getCloneRecipe(rPart, meta);
  const capsR = Engine.getLineHopperCaps(rPart, meta);
  const t0 = 1_700_200_000_000;

  assert.equal(capsR.maxCycles, 5);
  assert.equal(capsR.ptCap, recR.ptCost * 5);
  assert.equal(capsR.rpCap, recR.rpCost * 5);

  // 1) Fit 1 Original card into Line 1 Mold -> consumes that 1 Original once, leaves 0 Originals in stock!
  Engine.placeCloneLineFromInventory(meta, 0);
  meta.stock = { [rPart.id]: 1 };
  meta.clonedStock = {};
  meta.points = recR.ptCost * 10;
  const inst = Engine.installCloneMold(meta, 0, rPart.id, t0);
  assert.equal(inst.ok, true);
  assert.equal(Engine.getOriginalStockCount(meta, rPart.id), 0);
  assert.equal(meta.cloneCompany.lines[0].moldPartId, rPart.id);
  assert.equal(meta.cloneCompany.lines[0].fuelMode, 'pt');
  assert.equal(meta.cloneCompany.lines[0].autoEnabled, true);

  // 2) Pre-load 4 cycles worth of PT into hopper -> Cycle 1 starts immediately, leaving 3 cycles queued in hopper!
  const alloc = Engine.allocateToCloneLine(meta, 0, { pt: recR.ptCost * 4 }, t0);
  assert.equal(alloc.ok, true);
  assert.equal(alloc.movedPt, recR.ptCost * 4);
  assert.ok(meta.cloneCompany.lines[0].job, 'Cycle 1 auto-started');
  assert.equal(meta.cloneCompany.lines[0].allocatedPt, recR.ptCost * 3, '3 cycles of PT remain queued in hopper');

  // 3) Auto-PT routing continues filling hopper EVEN WHILE Line 1 is running (capped at 5x hopper)!
  Engine.setCloneAutoSettings(meta, { autoPtPercent: 100, autoRpEnabled: true }, t0 + 1000);
  const routed = Engine.awardMetaPoints(meta, recR.ptCost * 5, t0 + 2000);
  assert.equal(routed.routedToLines, recR.ptCost * 2, 'Refilled remaining 2x hopper capacity while running');
  assert.equal(meta.cloneCompany.lines[0].allocatedPt, capsR.ptCap, 'Hopper capped cleanly at 5x cycles');

  // 4) Offline catch-up: advance time by 6 full cycles -> all 6 cycles (1 running + 5 hopper) settle with ZERO extra Originals!
  const durMs = recR.durationSec * 1000;
  const catchup = Engine.tickCloneCompany(meta, t0 + durMs * 6);
  assert.equal(catchup.completedClones.length, 6, 'All 6 consecutive factory cycles settled automatically');
  assert.equal(Engine.getClonedStockCount(meta, rPart.id), 6, 'Produced 6 Cloned copies from 1 fitted mold');
  assert.equal(Engine.getOriginalStockCount(meta, rPart.id), 0, 'Zero additional Originals required');
  assert.equal(meta.cloneCompany.lines[0].totalProduced, 6);
  assert.equal(meta.cloneCompany.lines[0].job, null, 'Stops cleanly once PT hopper empties');
  assert.equal(meta.cloneCompany.lines[0].allocatedPt, 0);

  // 5) Clearing fitted mold when busy is blocked; clearing when idle scraps mold & refunds unspent PT (never returns Original!)
  meta.points = recR.ptCost * 3;
  Engine.allocateToCloneLine(meta, 0, { pt: recR.ptCost * 2 }, t0 + durMs * 6 + 1000); // 1 starts, 1 stays buffered!
  const busyClear = Engine.clearCloneMold(meta, 0);
  assert.equal(busyClear.ok, false);
  assert.equal(busyClear.reason, 'busy');

  // Turn off auto so after 7th cycle completes, 1x PT remains buffered for refund test
  Engine.toggleCloneLineAuto(meta, 0, t0 + durMs * 6 + 2000);
  Engine.tickCloneCompany(meta, t0 + durMs * 7 + 2000);
  assert.equal(Engine.getClonedStockCount(meta, rPart.id), 7);
  const ptBeforeClear = meta.points;
  const leftoverPt = meta.cloneCompany.lines[0].allocatedPt;
  assert.equal(leftoverPt, recR.ptCost, '1x PT still buffered in hopper');

  const cleared = Engine.clearCloneMold(meta, 0);
  assert.equal(cleared.ok, true);
  assert.equal(cleared.removedPartId, rPart.id);
  assert.equal(cleared.refundedPt, leftoverPt);
  assert.equal(meta.points, ptBeforeClear + leftoverPt, 'Unspent hopper PT refunded to wallet');
  assert.equal(meta.cloneCompany.lines[0].moldPartId, null, 'Line 1 slot is now empty');
  assert.equal(Engine.getOriginalStockCount(meta, rPart.id), 0, 'Scrapped mold does NOT return consumed Original');

  // 6) Legacy save migration: an active v60/v61 job without moldPartId migrates cleanly into moldPartId
  const legacyRaw = JSON.parse(JSON.stringify(meta));
  delete legacyRaw.cloneCompany.research;
  legacyRaw.cloneCompany.lines[0] = {
    id: 0,
    targetPartId: srPart.id,
    allocatedPt: 10,
    allocatedRp: 5,
    autoEnabled: false,
    job: { partId: srPart.id, rarity: 'SR', startedAt: t0, finishAt: t0 + 10000, durationMs: 10000, outputCount: 2 },
  };
  const migrated = Engine.normalizeMeta(legacyRaw);
  assert.equal(migrated.cloneCompany.lines[0].moldPartId, srPart.id, 'Running legacy job migrates smoothly to fitted mold');

  // 7) UI & cache-buster sanity checks
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  assert.equal(html.includes('js/app.js?v='), true);
  assert.equal(appJs.includes('Engine.installCloneMold('), true);
  assert.equal(appJs.includes('Engine.clearCloneMold('), true);
});

test('v63: Recycle Sleeves enforce max 3 cap and route exact ratio (10/25/50/75/100%) on existing stock, 1-by-1 arrivals, and clone factory output', () => {
  const meta = Engine.createDefaultMeta();
  meta.unlockedMilestones.push('u_secret_card_clone');
  meta.cloneCompany.research.recycler = 3; // 3 furnaces unlocked
  meta.cloneCompany.research.slots = 5; // max 3 recycle sleeves unlocked
  for (let k = 0; k < 3; k++) {
    Engine.placeRecycleSleeveFromInventory(meta);
    Engine.placeFurnaceFromInventory(meta, 1_700_300_000_000);
  }
  const parts = Data.PARTS.filter((p) => p.rarity === 'R');
  const [p1, p2, p3, p4] = parts;
  const t0 = 1_700_300_000_000;

  assert.equal(Engine.getMaxRecycleSleeves(meta), 3);

  // 1) Initial stock ratio: 4 spare copies at 50% -> recycles 2 and keeps 2!
  meta.stock = { [p1.id]: 4 };
  meta.clonedStock = {};
  const s1 = Engine.setCardRecycleSleeve(meta, p1.id, true, { mode: 'all', percent: 50, nowMs: t0 });
  assert.equal(s1.ok, true);
  assert.equal(s1.percent, 50);
  assert.equal(s1.tickRes.autoStartedRecycles.length, 2, '50% of 4 spare copies = 2 fed immediately');
  assert.equal(Engine.getOriginalStockCount(meta, p1.id), 2, 'Remaining 2 copies kept untouched in stock');

  // Calling tick again does NOT eat the kept 2 copies!
  const recDurMs = Engine.getRecycleRecipe(p1, meta, 'original').durationSec * 1000;
  const settle1 = Engine.tickCloneCompany(meta, t0 + recDurMs + 1000);
  assert.equal(settle1.completedRecycles.length, 2);
  assert.equal(settle1.autoStartedRecycles.length, 0, 'Must NOT over-recycle kept copies!');
  assert.equal(Engine.getOriginalStockCount(meta, p1.id), 2);

  // 2) 1-by-1 arrivals at 50% (including equipped copy protection — no double counting!)
  meta.stock[p2.id] = 1;
  Engine.equipStockCardToDeck(meta, p2.id); // 1 equipped Original (protected)
  const s2 = Engine.setCardRecycleSleeve(meta, p2.id, true, { mode: 'all', percent: 50, nowMs: t0 + recDurMs + 2000 });
  assert.equal(s2.ok, true);
  assert.equal(s2.tickRes.autoStartedRecycles.length, 0);

  // Arrival #1 (Cloned copy): acc = 50 -> kept! (Must NOT double-count original + cloned freeTotal!)
  meta.clonedStock[p2.id] = 1;
  const arr1 = Engine.tickCloneCompany(meta, t0 + recDurMs + 3000);
  assert.equal(arr1.autoStartedRecycles.length, 0, '1st arrival kept (ratioAcc = 50)');
  assert.equal(Engine.getRecycleSleeveEntry(meta, p2.id).ratioAcc, 50);

  // Arrival #2 (Cloned copy): acc = 100 -> 1 recycled, 1 kept!
  meta.clonedStock[p2.id] = 2;
  const arr2 = Engine.tickCloneCompany(meta, t0 + recDurMs + 4000);
  assert.equal(arr2.autoStartedRecycles.length, 1, '2nd arrival triggers exact 50% recycle');
  assert.equal(Engine.getClonedStockCount(meta, p2.id), 1, '1 cloned copy kept alongside equipped original');
  assert.equal(Engine.getOriginalStockCount(meta, p2.id), 1, 'Equipped original untouched');

  // 3) 25% ratio on 1-by-1 arrivals (p3): recycles every 4th copy!
  const s3 = Engine.setCardRecycleSleeve(meta, p3.id, true, { mode: 'cloned_only', percent: 25, nowMs: t0 + recDurMs + 5000 });
  assert.equal(s3.ok, true);
  let recycledP3 = 0;
  for (let n = 1; n <= 4; n++) {
    meta.clonedStock[p3.id] = Engine.getClonedStockCount(meta, p3.id) + 1;
    const tk = Engine.tickCloneCompany(meta, t0 + recDurMs + 5000 + n * 1000);
    recycledP3 += tk.autoStartedRecycles.length;
  }
  assert.equal(recycledP3, 1, '25% of 4 clones = exactly 1 recycled');
  assert.equal(Engine.getClonedStockCount(meta, p3.id), 3, '3 of 4 clones kept in stock');

  // 4) Max 3 Recycle Sleeves strictly enforced! Adding 4th card fails cleanly with max_sleeves!
  assert.equal(meta.cloneCompany.recycleSleeves.length, 3);
  const s4 = Engine.setCardRecycleSleeve(meta, p4.id, true, { mode: 'all', percent: 100, nowMs: t0 + recDurMs + 10_000 });
  assert.equal(s4.ok, false);
  assert.equal(s4.reason, 'max_sleeves');
  assert.equal(meta.cloneCompany.recycleSleeves.length, 3);

  // Updating ratio on an EXISTING sleeve while at 3/3 succeeds cleanly!
  const upd = Engine.setRecycleSleevePercent(meta, p3.id, 75, t0 + recDurMs + 11_000);
  assert.equal(upd.ok, true);
  assert.equal(Engine.getRecycleSleeveEntry(meta, p3.id).percent, 75);

  // Removing 1 sleeve frees a slot so p4 can now be added!
  Engine.setCardRecycleSleeve(meta, p1.id, false, { nowMs: t0 + recDurMs + 12_000 });
  assert.equal(meta.cloneCompany.recycleSleeves.length, 2);
  const s4Ok = Engine.setCardRecycleSleeve(meta, p4.id, true, { mode: 'all', percent: 50, nowMs: t0 + recDurMs + 13_000 });
  assert.equal(s4Ok.ok, true);
  assert.equal(meta.cloneCompany.recycleSleeves.length, 3);

  // 5) Persistence & max-3 truncation in normalizeMeta
  const rawOver = JSON.parse(JSON.stringify(meta));
  rawOver.cloneCompany.recycleSleeves.push({ partId: p1.id, mode: 'all', percent: 25 }); // 4th entry in corrupted save
  const norm = Engine.normalizeMeta(rawOver);
  assert.equal(norm.cloneCompany.recycleSleeves.length, 3, 'normalizeMeta enforces max 3 Recycle Sleeves');
  assert.equal(Engine.getRecycleSleeveEntry(norm, p4.id).percent, 50);

  // 6) UI & cache-buster sanity checks
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.equal(html.includes('js/app.js?v='), true);
  assert.equal(html.includes('id="cc-sleeve-count-badge"'), true);
  assert.equal(html.includes('id="cc-recycle-sleeves-list"'), true);
});

test('v64: 4 Research Trees (Efficiency, Slots, Recycler, Synthesizer), Ura huge PT boost, early clone-recycle deficit -> endgame 0-PT self-sustaining RP factory', () => {
  const meta = Engine.createDefaultMeta();
  meta.unlockedMilestones.push('u_secret_card_clone', 'u_ura_unlock');
  meta.uraUnlocked = true;
  const rPart = Data.PARTS.find((p) => p.rarity === 'R');
  const urPart = Data.PARTS.find((p) => p.rarity === 'UR');
  const t0 = 1_700_400_000_000;

  // 1) Initial Lv.0 state: 1 line, 0 sleeves, Recycler locked, Synthesizer locked, PT-only cloning with poor efficiency!
  assert.equal(Engine.getUnlockedCloneLines(meta), 1);
  assert.equal(Engine.getMaxRecycleSleeves(meta), 0);
  assert.equal(Engine.isRecyclerUnlocked(meta), false);
  assert.equal(Engine.getRecyclerSlotCount(meta), 0);
  assert.equal(Engine.isCharmSynthUnlocked(meta), false);
  Engine.placeCloneLineFromInventory(meta, 0);
  assert.equal(Engine.setCloneLineFuelMode(meta, 0, 'rp', t0).reason, 'recycler_locked');
  assert.equal(Engine.startCardRecycle(meta, rPart.id, 'original', t0).reason, 'recycler_locked');
  const recLv0 = Engine.getCloneRecipe(rPart, meta);
  assert.equal(recLv0.ptCost, 240);
  assert.equal(recLv0.durationSec, 240);

  // 2) Ura Mode grants massively boosted Play Points (PT) compared to Normal Mode!
  meta.selectedMode = 'normal';
  const normRun = Engine.createNewRun(meta, { consumeDeck: false, mode: 'normal' });
  Engine.initStageState(normRun, 10);
  normRun.stageHitScores = [3500];
  Engine.recomputeStageScore(normRun);
  const normS10 = Engine.completeCurrentStage(normRun, meta);
  assert.equal(normS10.ok, true);

  const uraRun = Engine.createNewRun(meta, { consumeDeck: false, mode: 'ura' });
  Engine.initStageState(uraRun, 10);
  uraRun.stageHitScores = [Math.max(3500, uraRun.stageQuota + 200)];
  Engine.recomputeStageScore(uraRun);
  const uraS10 = Engine.completeCurrentStage(uraRun, meta);
  assert.equal(uraS10.ok, true);
  assert.ok(uraS10.shatekiPtEarned >= normS10.shatekiPtEarned * 8, `Ura S10 PT (${uraS10.shatekiPtEarned}) should dwarf Normal S10 PT (${normS10.shatekiPtEarned})`);
  assert.ok(uraS10.shatekiPtEarned >= 2000, `Ura S10 victory grants >= 2000 PT (got ${uraS10.shatekiPtEarned})`);

  // 3) Early Recycler Lv.1: cloning in RP mode costs MORE RP than recycling a cloned card (deficit)!
  meta.points = 200_000;
  assert.equal(Engine.upgradeCloneResearch(meta, 'recycler', t0).ok, true);
  assert.equal(Engine.isRecyclerUnlocked(meta), true);
  assert.equal(Engine.getRecyclerSlotCount(meta), 1);
  const earlySustainR = Engine.getSelfSustainMetrics(rPart, meta);
  const earlySustainUR = Engine.getSelfSustainMetrics(urPart, meta);
  assert.equal(earlySustainR.isSelfSustaining, false, 'Early cloned recycle MUST be deficit (cost > yield)');
  assert.equal(earlySustainUR.isSelfSustaining, false, 'Early UR cloned recycle MUST be deficit');
  assert.ok(earlySustainR.clonedRecycleRp < earlySustainR.rpCost);

  // 4) Synthesizer Research unlocks Charm Synthesis at Lv.1 and improves cost & bonus rank-up at Lv.2..3!
  const c1 = Engine.awardShatekiCharm(meta, { rarity: 'R', templateId: 'charm_bell', shelfRow: 0, rng: () => 0.31 });
  const c2 = Engine.awardShatekiCharm(meta, { rarity: 'SR', templateId: 'charm_star', shelfRow: 0, rng: () => 0.62 });
  assert.equal(Engine.getCharmSynthesisPreview(meta, c1.uid, c2.uid).reason, 'synth_locked');
  assert.equal(Engine.upgradeCloneResearch(meta, 'synthesizer', t0).ok, true); // Lv.1
  const prevLv1 = Engine.getCharmSynthesisPreview(meta, c1.uid, c2.uid);
  assert.equal(prevLv1.ok, true);
  assert.equal(prevLv1.bonusRankUpChancePct, 35);
  assert.equal(Engine.upgradeCloneResearch(meta, 'synthesizer', t0).ok, true); // Lv.2
  assert.equal(Engine.upgradeCloneResearch(meta, 'synthesizer', t0).ok, true); // Lv.3
  const prevLv3 = Engine.getCharmSynthesisPreview(meta, c1.uid, c2.uid);
  assert.ok(prevLv3.cost < prevLv1.cost, 'Synthesizer Lv.3 discounts synth PT cost');
  assert.equal(prevLv3.bonusRankUpChancePct, 55, 'Synthesizer Lv.3 boosts cross-rarity rank-up to 55%');

  // 5) Max out Efficiency (Lv.5), Slots (Lv.5), and Recycler (Lv.5) -> TRUE 0-PT SELF-SUSTAINING RP FACTORY!
  for (let k = 0; k < 5; k++) Engine.upgradeCloneResearch(meta, 'efficiency', t0);
  for (let k = 0; k < 5; k++) Engine.upgradeCloneResearch(meta, 'slots', t0);
  for (let k = 0; k < 4; k++) Engine.upgradeCloneResearch(meta, 'recycler', t0); // already Lv.1 -> Lv.5

  assert.equal(Engine.getUnlockedCloneLines(meta), 5);
  assert.equal(Engine.getMaxRecycleSleeves(meta), 3);
  assert.equal(Engine.getRecyclerSlotCount(meta), 5);

  const maxRecR = Engine.getCloneRecipe(rPart, meta);
  assert.ok(maxRecR.ptCost < recLv0.ptCost && maxRecR.durationSec < recLv0.durationSec, 'Efficiency Lv.5 slashes cost & duration');
  const maxSustainR = Engine.getSelfSustainMetrics(rPart, meta);
  const maxSustainUR = Engine.getSelfSustainMetrics(urPart, meta);
  assert.equal(maxSustainR.isSurplus50Pct, true, 'At max research, R cloned recycle > 2x RP cost (50% sleeve = pure profit!)');
  assert.equal(maxSustainUR.isSurplus50Pct, true, 'At max research, UR cloned recycle > 2x RP cost');

  // Prove end-to-end ZERO-PT self-sustaining factory loop (meta.points = 0 throughout!!):
  meta.points = 0;
  meta.recyclePoints = 0;
  meta.stock = { [rPart.id]: 1 };
  meta.clonedStock = {};
  Engine.placeRecycleSleeveFromInventory(meta);
  Engine.placeFurnaceFromInventory(meta, t0);
  Engine.installCloneMold(meta, 0, rPart.id, t0);
  assert.equal(Engine.setCloneLineFuelMode(meta, 0, 'rp', t0).ok, true);
  Engine.setCloneAutoSettings(meta, { autoPtPercent: 0, autoRpEnabled: true }, t0);
  // Register 50% Recycle Sleeve (cloned_only): keep 1 of every 2 clones, recycle the other 1!
  assert.equal(Engine.setCardRecycleSleeve(meta, rPart.id, true, { mode: 'cloned_only', percent: 50, nowMs: t0 }).ok, true);

  // Seed ONLY 2 cycles of RP (40 RP) and 0 PT!
  meta.recyclePoints = maxRecR.rpCost * 2;
  Engine.allocateToCloneLine(meta, 0, { rp: maxRecR.rpCost * 2 }, t0);
  const cloneMs = maxRecR.durationSec * 1000;
  const recycleMs = Engine.getRecycleRecipe(rPart, meta, 'cloned').durationSec * 1000;

  // Cycle 1 completes -> 1st clone KEPT (ratioAcc = 50), Cycle 2 starts automatically
  let now = t0 + cloneMs;
  Engine.tickCloneCompany(meta, now);
  assert.equal(Engine.getClonedStockCount(meta, rPart.id), 1, '1st clone kept in hand');

  // Cycle 2 completes -> 2nd clone auto-fed into Recycler by 50% Sleeve!
  now += cloneMs;
  const c2Tick = Engine.tickCloneCompany(meta, now);
  assert.equal(c2Tick.autoStartedRecycles.length, 1, '2nd clone auto-recycled by 50% sleeve');
  assert.equal(Engine.getClonedStockCount(meta, rPart.id), 1, '1st clone still kept safely');

  // Recycler finishes (+43 RP!) -> auto-routes 43 RP into Line 1 (needs only 20 RP!) -> Cycle 3 starts + 23 RP surplus!!
  now += recycleMs;
  const rTick = Engine.tickCloneCompany(meta, now);
  assert.equal(rTick.completedRecycles.length, 1);
  assert.equal(rTick.autoStartedClones.length, 1, 'Cycle 3 auto-started purely from recycled clone RP!');
  assert.equal(meta.points, 0, 'ZERO Play Points used!');
  assert.ok(meta.cloneCompany.lines[0].allocatedRp >= maxRecR.rpCost, 'Surplus RP already covers Cycle 4 too — true perpetual self-sustaining factory!');

  // 6) UI & cache-buster sanity checks
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.equal(html.includes('js/app.js?v='), true);
  assert.equal(html.includes('id="cc-tree-board"'), true);
  assert.equal(html.includes('id="cc-furnaces-badge"'), true);
  assert.equal(html.includes('id="cc-recycler-locked-msg"'), true);
});

test('v65: Debug Mode triple-tap on CHRONO C unlocks all features losslessly without touching normal save', () => {
  const dbg = Engine.createDebugUnlockedMeta();

  // 1) All currencies, milestones, cards, gems, charms, sleeves, complications, bomb, & clone company unlocked!
  assert.ok(dbg.points >= 999999);
  assert.ok(dbg.recyclePoints >= 99999);
  assert.equal(dbg.unlockedMilestones.length, Data.UNLOCK_MILESTONES.length, 'Every milestone unlocked');
  assert.equal(dbg.unlockedParts.length, Data.PARTS.length, 'All 40 cards unlocked');
  for (const p of Data.PARTS) {
    assert.ok(Engine.getOriginalStockCount(dbg, p.id) >= 5, `Debug has original stock for ${p.id}`);
    assert.ok(Engine.getClonedStockCount(dbg, p.id) >= 3, `Debug has cloned stock for ${p.id}`);
  }
  assert.equal(Engine.isUraUnlocked(dbg), true);
  assert.equal(Engine.areGrandComplicationsUnlocked(dbg), true);
  assert.equal(Engine.isBonusShatekiUnlocked(dbg), true);
  assert.equal(Engine.isSpreadModeUnlocked(dbg, 10), true);
  assert.equal(Engine.getBombShatekiStatus(dbg, Date.now()).ready, true);
  assert.equal(Engine.isCardCloneUnlocked(dbg), true);
  assert.equal(Engine.isRecyclerUnlocked(dbg), true);
  assert.equal(Engine.isCharmSynthUnlocked(dbg), true);
  assert.equal(Engine.getUnlockedCloneLines(dbg), 5);
  assert.equal(Engine.getRecyclerSlotCount(dbg), 5);
  assert.equal(Engine.getMaxRecycleSleeves(dbg), 3);
  assert.equal(dbg.gemSlotsUnlocked, 3);
  for (const g of Data.GEMS) {
    assert.equal(dbg.gemStock[g.id], 1, `Debug owns unique non-consumable gem ${g.id} (max 1)`);
  }
  const tplIds = new Set(dbg.charmBox.map((c) => c.templateId));
  assert.equal(tplIds.size, Data.CHARM_TEMPLATES.length, 'Debug includes all 8 Crown Cap templates');
  const sleeves = Engine.getUnlockedSleeveCounts(dbg);
  assert.equal(sleeves.guard, 3);
  assert.equal(sleeves.gold, 2);
  assert.equal(sleeves.gold_guard, 1);

  // 2) Title logo C triple-tap trigger, 'debug mode' badge below logo, & isolated save keys!
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  assert.equal(html.includes('js/app.js?v='), true);
  assert.equal(html.includes('<span class="title-debug-c" id="title-debug-c">C</span>HRONO STREAK'), true);
  assert.equal(html.includes('<div class="title-debug-badge" id="title-debug-badge" style="display:none;">debug mode</div>'), true);
  assert.equal(appJs.includes('DEBUG_MODE_KEY') && appJs.includes('DEBUG_META_KEY'), true);
  assert.equal(appJs.includes('toggleDebugMode()'), true);
});

test('v66: Dedicated Node-Graph Clone Company, Visual Research Tree, 360° 3D Impact Bomb Arena, and global button containment', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const bombJs = fs.readFileSync(path.join(ROOT, 'js/bomb_arena.js'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');

  // 1) Dedicated Clone Company Node-Graph + Research Tech-Tree screen
  assert.equal(html.includes('id="screen-clone-co"'), true);
  assert.equal(html.includes('id="cc-node-board"'), true);
  assert.equal(html.includes('id="cc-node-wires-svg"'), true);
  assert.equal(html.includes('id="cc-node-pt"'), true);
  assert.equal(html.includes('id="cc-node-rp"'), true);
  assert.equal(html.includes('id="cc-node-vault"'), true);
  assert.equal(html.includes('id="cc-node-furnace"'), true);
  assert.equal(html.includes('id="cc-view-research"'), true);
  assert.equal(html.includes('id="cc-tree-roadmap"'), true);
  assert.equal(html.includes('id="cc-tree-board"'), true);
  assert.equal(html.includes('id="cc-tree-inspector"'), true);
  assert.equal(html.includes('id="btn-cc-tree-upgrade"'), true);
  assert.equal(appJs.includes('drawCloneNodeWires()'), true);
  assert.equal(appJs.includes('renderCloneResearchTree()'), true);

  // 2) Dedicated 360° 3D Parabolic Bomb Throw Arena (impact detonation, no fuse timer!)
  assert.equal(fs.existsSync(path.join(ROOT, 'js/bomb_arena.js')), true);
  assert.equal(html.includes('js/bomb_arena.js?v='), true);
  assert.equal(html.includes('id="screen-bomb"'), true);
  assert.equal(html.includes('id="bomb-arena-canvas"'), true);
  assert.equal(html.includes('id="btn-bomb-throw"'), true);
  assert.equal(bombJs.includes('_project('), true, '3D perspective projection present');
  assert.equal(bombJs.includes('_screenToFloor('), true, '3D floor inverse aiming present');
  assert.equal(bombJs.includes('_detonateOnImpact('), true, 'Immediate impact detonation present');
  assert.equal(bombJs.includes('fuse'), false, 'No timed fuse in 3D impact bomb arena');

  // 3) Global button overflow & icon containment fixes
  assert.equal(css.includes('button .px-ui-icon'), true);
  assert.equal(css.includes('.closeup-actions') && css.includes('grid-template-columns: repeat(auto-fit, minmax(132px, 1fr))'), true);
  assert.equal(css.includes('.shateki-shop-row') && css.includes('flex-wrap: wrap !important'), true);
  assert.equal(html.includes('js/app.js?v='), true);
});

test('v67: 360° Bomb Arena packs 48 dense no-DUD prizes & Clone Company uses Equipment Inventory free placement/retraction', () => {
  // 1) Execute js/bomb_arena.js in sandbox and verify 48 targets, 3 concentric rings, ZERO DUDs, valid partId/charm/sprite!
  const bombCtx = vm.createContext({
    ChronoData: Data,
    ChronoEngine: Engine,
    ChronoAudio: null,
    console,
    Math,
  });
  bombCtx.globalThis = bombCtx;
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/bomb_arena.js'), 'utf8'), bombCtx);
  const BombArena = bombCtx.ChronoBombArena;
  assert.ok(BombArena, 'ChronoBombArena loaded cleanly');

  const dbg = Engine.createDebugUnlockedMeta();
  let bSeed = 9001;
  const bRng = () => {
    bSeed = (bSeed * 1664525 + 1013904223) >>> 0;
    return bSeed / 4294967296;
  };
  BombArena.populateRing(dbg, { includeCharms: true, rng: bRng });
  assert.equal(BombArena.targets.length, 48, 'Bomb Arena spawns 48 targets across 3 rings (10+16+22)');
  const duds = BombArena.targets.filter((t) => !t.item || t.item.kind === 'dud');
  assert.equal(duds.length, 0, 'Bomb Arena has ZERO DUDs (はずれなし)');
  const charms = BombArena.targets.filter((t) => t.item.kind === 'charm');
  const cards = BombArena.targets.filter((t) => t.item.kind === 'card');
  assert.equal(charms.length, 7, '7 Crown Caps distributed across the 3 rings');
  assert.equal(cards.length, 41, '41 Cards distributed across the 3 rings');
  for (const t of cards) {
    assert.ok(t.item.partId && Data.PART_MAP[t.item.partId], `Card has valid partId (${t.item.partId})`);
    assert.equal(t.item.sprite, `assets/pixel/cards/${t.item.partId}.png`);
  }
  for (const t of charms) {
    assert.ok(t.item.charm && t.item.charm.templateId, 'Charm has valid rolled charm object');
    assert.equal(t.item.sprite, `assets/pixel/charms/${t.item.charm.templateId}.png`);
  }

  // Also test includeCharms: false -> 48 real Cards, 0 DUDs!
  BombArena.populateRing(dbg, { includeCharms: false, rng: bRng });
  assert.equal(BombArena.targets.length, 48);
  assert.equal(BombArena.targets.every((t) => t.item.kind === 'card' && t.item.partId), true);

  // 2) Debug Mode owns 5 lines, 3 sleeves, 5 furnaces all stored in Equipment Inventory (0 placed initially!)
  const dbgInv = Engine.getFactoryInventorySummary(dbg);
  assert.deepEqual(dbgInv.lines, { owned: 5, placed: 0, inStock: 5 });
  assert.deepEqual(dbgInv.sleeves, { owned: 3, placed: 0, inStock: 3 });
  assert.deepEqual(dbgInv.furnaces, { owned: 5, placed: 0, inStock: 5 });

  // 3) Unplaced lines, sleeves, and furnaces cannot be used until placed from Inventory!
  const t0 = 1_700_700_000_000;
  const rPart = Data.PARTS.find((p) => p.rarity === 'R');
  assert.equal(Engine.installCloneMold(dbg, 0, rPart.id, t0).reason, 'not_placed');
  assert.equal(Engine.startCardRecycle(dbg, rPart.id, 'original', t0).reason, 'no_furnace_placed');
  assert.equal(Engine.setCardRecycleSleeve(dbg, rPart.id, true, { mode: 'all', percent: 50, nowMs: t0 }).reason, 'no_sleeve_placed');

  // Place 2 lines (e.g. #1 and #2), install mold on #1, verify busy & mold guards on retraction!
  assert.equal(Engine.placeCloneLineFromInventory(dbg).lineIdx, 0);
  assert.equal(Engine.placeCloneLineFromInventory(dbg).lineIdx, 1);
  assert.equal(Engine.getPlacedCloneLineCount(dbg), 2);
  assert.equal(Engine.installCloneMold(dbg, 0, rPart.id, t0).ok, true);
  assert.equal(Engine.storeCloneLineToInventory(dbg, 0, t0).reason, 'has_mold', 'Cannot retract line with fitted mold');
  // Empty Line #2 CAN be retracted cleanly!
  assert.equal(Engine.storeCloneLineToInventory(dbg, 1, t0).ok, true);
  assert.equal(Engine.getPlacedCloneLineCount(dbg), 1);

  // Clear mold on Line #1 -> now it CAN be retracted back to Inventory!
  assert.equal(Engine.clearCloneMold(dbg, 0).ok, true);
  assert.equal(Engine.storeCloneLineToInventory(dbg, 0, t0).ok, true);
  assert.equal(Engine.getPlacedCloneLineCount(dbg), 0);

  // Place 1 Sleeve & 1 Furnace -> auto-feeds & respects placed Furnace capacity (1/1 even though 5 owned)!
  assert.equal(Engine.placeRecycleSleeveFromInventory(dbg).placedSleeveSlots, 1);
  assert.equal(Engine.placeFurnaceFromInventory(dbg, t0).placedFurnaces, 1);
  assert.equal(Engine.setCardRecycleSleeve(dbg, rPart.id, true, { mode: 'cloned_only', percent: 100, nowMs: t0 }).ok, true);
  assert.equal(dbg.cloneCompany.recycleJobs.length, 1, 'Capped strictly at 1 placed furnace');
  assert.equal(Engine.storeFurnaceToInventory(dbg, t0).reason, 'busy', 'Cannot retract smelting furnace');

  // Placing a 2nd Furnace immediately auto-feeds the next queued card from the placed Sleeve!
  const p2 = Engine.placeFurnaceFromInventory(dbg, t0 + 1000);
  assert.equal(p2.ok, true);
  assert.equal(p2.placedFurnaces, 2);
  assert.equal(dbg.cloneCompany.recycleJobs.length, 2, '2nd placed furnace immediately started smelting!');

  // autoPlace: true (used by Card Closeup modal) smoothly places a sleeve from Inventory!
  const srPart = Data.PARTS.find((p) => p.rarity === 'SR');
  const autoSl = Engine.setCardRecycleSleeve(dbg, srPart.id, true, { mode: 'all', percent: 100, autoPlace: true, nowMs: t0 + 2000 });
  assert.equal(autoSl.ok, true);
  assert.equal(Engine.getPlacedSleeveCount(dbg), 2);

  // Retracting an assigned sleeve entry clears its card AND returns the sleeve slot to Inventory!
  const retSl = Engine.storeRecycleSleeveToInventory(dbg, 1, t0 + 3000);
  assert.equal(retSl.ok, true);
  assert.equal(retSl.removedPartId, srPart.id);
  assert.equal(Engine.getPlacedSleeveCount(dbg), 1);

  // 4) Legacy pre-v67 save migration keeps running jobs/molds/sleeves placed and puts unused machines in Inventory!
  const legacySave = Engine.createDefaultMeta();
  legacySave.unlockedMilestones.push('u_secret_card_clone');
  legacySave.cloneCompany = {
    research: { efficiency: 2, slots: 3, recycler: 3, synthesizer: 0 }, // 4 lines, 2 sleeves, 3 furnaces owned
    linesUnlocked: 4,
    lines: [
      { id: 0, moldPartId: rPart.id, fuelMode: 'pt', allocatedPt: 100, allocatedRp: 0, autoEnabled: true, totalProduced: 3, job: null },
      { id: 1, moldPartId: null, fuelMode: 'pt', allocatedPt: 0, allocatedRp: 0, autoEnabled: true, totalProduced: 0, job: null },
    ],
    recycleJobs: [
      { uid: 'rc_leg_1', partId: rPart.id, rarity: 'R', source: 'cloned', startedAt: t0, finishAt: t0 + 60000, durationMs: 60000, rpYield: 20 },
    ],
    recycleSleeves: [{ partId: rPart.id, mode: 'all', percent: 50 }],
  };
  const mig = Engine.normalizeMeta(legacySave);
  assert.equal(mig.cloneCompany.lines[0].placed, true, 'Active molded line preserved as placed');
  assert.equal(mig.cloneCompany.lines[1].placed, false, 'Empty line moved cleanly to Inventory');
  assert.equal(mig.cloneCompany.placedSleeveSlots, 1, '1 active sleeve preserved as placed');
  assert.equal(mig.cloneCompany.placedFurnaces, 1, '1 active furnace preserved as placed');

  // 5) HTML, CSS, & cache-buster v67 checks
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  assert.equal(html.includes('id="cc-inventory-dock"'), true);
  assert.equal(html.includes('id="cc-inv-items"'), true);
  assert.equal(html.includes('id="cc-furnaces-list"'), true);
  assert.equal(html.includes('js/app.js?v='), true);
  assert.equal(html.includes('js/bomb_arena.js?v='), true);
  assert.equal(css.includes('.cc-inventory-dock'), true);
  assert.equal(css.includes('.cc-furnace-node'), true);
});

test('v68: Unified golden gear-coin PT icon everywhere (0 mixed money emojis), zero-overlap 2-line Title tiles, fixed 9-slice border bleed, and decluttered UI', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const engineJs = fs.readFileSync(path.join(ROOT, 'js/engine.js'), 'utf8');
  const dataJs = fs.readFileSync(path.join(ROOT, 'js/data.js'), 'utf8');

  // 1) ZERO inconsistent money/coin emojis (🪙, 💰, 💵) anywhere across HTML & JS!
  for (const [fname, content] of [
    ['index.html', html],
    ['js/app.js', appJs],
    ['js/engine.js', engineJs],
    ['js/data.js', dataJs],
  ]) {
    assert.equal(/[🪙💰💵]/u.test(content), false, `${fname} must NOT use mixed emoji currency icons`);
  }

  // 2) Unified PT icon helper (ui_coin.png) used across all scenes!
  assert.equal(fs.existsSync(path.join(ROOT, 'assets/pixel/icons/ui_coin.png')), true);
  assert.equal(appJs.includes('function ptIconHtml('), true);
  assert.equal((appJs.match(/ptIconHtml\(/g) || []).length >= 14, true, 'ptIconHtml wired across every PT scene');
  assert.equal(html.includes('<span class="hud-unit">PT</span>'), true, 'HUD clearly pairs ui_coin.png with PT');

  // 3) Global 9-slice border-image bleed fix & 2-line Title tiles + decluttered Equipment tabs
  assert.equal(css.includes('border-image-width: 6px !important;'), true, '9-slice button frame no longer bleeds over text');
  assert.equal(css.includes('border-image-width: 9px !important;'), true, 'Title plaque frame no longer overlaps title text');
  assert.equal(
    css.includes('.title-sub-cta-row > button') && css.includes('flex-direction: column !important;'),
    true,
    'Title buttons use clean 2-line vertical layout to prevent horizontal text collisions'
  );
  assert.equal(css.includes('#screen-deck .deck-tabs') && css.includes('flex-wrap: nowrap !important;'), true);
  assert.equal(html.includes('css/style.css?v=') && html.includes('js/app.js?v='), true);
});

test('v69: Visual hierarchy (メリハリ) & radical noise reduction across Title, Equipment, Play, and Clone Company', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');

  // 1) Title noise hidden
  assert.equal(css.includes('#title-demo-clock') && css.includes('.title-mini-strip'), true);

  // 2) Clone Company noise stripped (no legend bar, no inventory prose header, concise node copy)
  assert.equal(html.includes('cc-flow-legend'), false, 'Flow legend bar removed for clean blueprint canvas');
  assert.equal(html.includes('cc-inv-header'), false, 'Verbose inventory header text removed');
  assert.equal(css.includes('.cc-tree-node.is-locked') && css.includes('.cc-tree-node.is-buyable'), true);

  // 3) Quiet secondary controls vs loud Primary CTA & cache-busters
  assert.equal(css.includes('v69: VISUAL HIERARCHY'), true);
  assert.equal(html.includes('css/style.css?v=') && html.includes('js/app.js?v='), true);
});

test('v70: Perpetual Calendar in-dial 3 o’clock twin wheels (01 03), 16-bit pixel Four Seasons & Moonphase sprites, and zero 非表示 text on watch face', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');

  // 1) All 10 custom 16-bit pixel art sprites (Four Seasons, Moonphase, & Domed Crystal Lens) exist!
  const calSprites = [
    'season_spring.png',
    'season_summer.png',
    'season_autumn.png',
    'season_winter.png',
    'season_moon.png',
    'moon_0.png',
    'moon_1.png',
    'moon_2.png',
    'moon_3.png',
    'crystal_lens.png',
  ];
  for (const fn of calSprites) {
    assert.equal(fs.existsSync(path.join(ROOT, 'assets/pixel/calendar', fn)), true, `Missing pixel sprite: ${fn}`);
  }

  // 2) Moonphase progression across Stages 1..10
  assert.equal(Engine.getCalendarMoonPhase(1).id, 'crescent');
  assert.equal(Engine.getCalendarMoonPhase(2).index, 0);
  assert.equal(Engine.getCalendarMoonPhase(3).id, 'half');
  assert.equal(Engine.getCalendarMoonPhase(5).index, 1);
  assert.equal(Engine.getCalendarMoonPhase(6).id, 'gibbous');
  assert.equal(Engine.getCalendarMoonPhase(8).index, 2);
  assert.equal(Engine.getCalendarMoonPhase(9).id, 'full');
  assert.equal(Engine.getCalendarMoonPhase(10).index, 3);

  // 3) In-dial Perpetual Calendar elements (12h Moonphase, 6h Seasons, 3h Stage/Play twin wheels)
  assert.equal(html.includes('id="dial-perpetual-layer"'), true);
  assert.equal(html.includes('id="dial-cal-moon-img"'), true);
  assert.equal(html.includes('id="dial-cal-season-img"'), true);
  assert.equal(html.includes('id="dial-cal-wheels"'), true);
  assert.equal(html.includes('id="dial-cal-stage"'), true);
  assert.equal(html.includes('id="dial-cal-play"'), true);
  assert.equal(css.includes('.dial-perpetual-layer') && css.includes('.dial-cal-wheels') && css.includes('.dial-cal-drum'), true);

  // 4) ZERO "非表示" text on the watch dial across HTML & app.js, and unified rigid-body watch rig so dial displays move WITH the rocking watch!
  assert.equal(html.includes('非表示'), false, 'index.html must NOT render 非表示 on the watch dial');
  assert.equal(appJs.includes('非表示'), false, 'app.js must NOT write 非表示 onto the watch dial');
  assert.equal(html.includes('id="dial-watch-rig"'), true, 'Watch shell + dial face + Perpetual Calendar share one rigid rig');
  assert.equal(html.includes('id="dial-crystal-lens"'), true, 'Domed sapphire crystal lens overlay exists above dial face');
  assert.equal(css.includes('.dial-crystal-lens') && css.includes('z-index: 5;'), true, 'Crystal lens sits above Perpetual Calendar, needle, and digits');
  assert.equal(css.includes('width: 46.0%;') && css.includes('height: 46.0%;'), true, 'Perpetual Calendar strictly clipped to exact 46% inner dial glass');
  assert.equal(css.includes('.dial-frame.is-running .dial-watch-rig'), true, 'Running tick motion animates the entire watch rig in lockstep');
  assert.equal(css.includes('.dial-frame.is-running .dial-watch-shell-wrap'), false, 'Shell must NOT animate independently from dial face');
  assert.equal(html.includes('css/style.css?v=') && html.includes('js/app.js?v='), true);
});

test('v73: Title pocket watch reflects Perpetual Calendar with real-world Four Seasons, Moonphase, Date (MM DD), live Time hands, and domed crystal lens', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');

  // 1) Real-world Four Seasons mapping by calendar month
  assert.equal(Engine.getRealCalendarSeason(new Date(2026, 2, 15)).id, 'spring');
  assert.equal(Engine.getRealCalendarSeason(new Date(2026, 4, 31)).sprite, 'assets/pixel/calendar/season_spring.png');
  assert.equal(Engine.getRealCalendarSeason(new Date(2026, 5, 1)).id, 'summer');
  assert.equal(Engine.getRealCalendarSeason(new Date(2026, 7, 20)).sprite, 'assets/pixel/calendar/season_summer.png');
  assert.equal(Engine.getRealCalendarSeason(new Date(2026, 8, 10)).id, 'autumn');
  assert.equal(Engine.getRealCalendarSeason(new Date(2026, 10, 25)).sprite, 'assets/pixel/calendar/season_autumn.png');
  assert.equal(Engine.getRealCalendarSeason(new Date(2026, 11, 8)).id, 'winter');
  assert.equal(Engine.getRealCalendarSeason(new Date(2026, 0, 15)).sprite, 'assets/pixel/calendar/season_winter.png');

  // 2) Real-world astronomical lunar phase mapping (New -> Half -> Gibbous -> Full)
  const newMoonEpoch = Date.UTC(2000, 0, 6, 18, 14, 0);
  const dayMs = 86400000;
  assert.equal(Engine.getRealMoonPhase(new Date(newMoonEpoch)).index, 0);
  assert.equal(Engine.getRealMoonPhase(new Date(newMoonEpoch + 7.38 * dayMs)).index, 1);
  assert.equal(Engine.getRealMoonPhase(new Date(newMoonEpoch + 11.5 * dayMs)).index, 2);
  assert.equal(Engine.getRealMoonPhase(new Date(newMoonEpoch + 14.765 * dayMs)).index, 3);
  assert.equal(Engine.getRealMoonPhase(new Date(newMoonEpoch + 14.765 * dayMs)).sprite, 'assets/pixel/calendar/moon_3.png');

  // 3) Real-world zero-padded Date & Time parts (MM | DD)
  const parts = Engine.getRealCalendarDateParts(new Date(2026, 3, 5, 9, 7, 3));
  assert.equal(parts.month, '04');
  assert.equal(parts.day, '05');
  assert.equal(parts.hours, '09');
  assert.equal(parts.minutes, '07');

  // 4) Title Watch DOM & Z-Index Stack: Face (3) < Season Glow (4) < Perpetual Calendar (5) < Real-Time Hands (6) < Domed Crystal Lens (7) < Ura Cracks (8)
  assert.equal(html.includes('id="title-perpetual-layer"'), true);
  assert.equal(html.includes('id="title-cal-moon-img"'), true);
  assert.equal(html.includes('id="title-cal-season-img"'), true);
  assert.equal(html.includes('id="title-cal-month"'), true);
  assert.equal(html.includes('id="title-cal-day"'), true);
  assert.equal(html.includes('id="title-watch-hands"'), true);
  assert.equal(html.includes('id="title-crystal-lens"'), true);
  assert.equal(css.includes('.title-perpetual-layer') && css.includes('.title-watch-dial--hands') && css.includes('.title-crystal-lens'), true);
  assert.equal(appJs.includes('function renderTitlePerpetualCalendar('), true);
  assert.equal((appJs.match(/renderTitlePerpetualCalendar\(/g) || []).length >= 3, true, 'renderTitlePerpetualCalendar defined and called in renderTitleScreen & startTitleClock');
  assert.equal(html.includes('css/style.css?v=') && html.includes('js/app.js?v='), true);
});

test('v74: Research Tree top tab, tree node buttons, and inspector CTA never squash on narrow viewports', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');

  assert.equal(css.includes('v74: RESEARCH TREE BUTTONS ANTI-SQUASH FIX'), true);
  assert.equal(css.includes('.cc-subpage-bar') && css.includes('flex-wrap: wrap !important;'), true, 'Clone Company header wraps cleanly instead of crushing Research Tree tab');
  assert.equal(css.includes('.cc-subpage-bar .cc-mode-switch') && css.includes('grid-template-columns: repeat(2, minmax(0, 1fr)) !important;'), true, 'Mobile puts Factory & Research Tree tabs on full-width 2-column row');
  assert.equal(css.includes('flex: 0 0 116px !important;') && css.includes('min-height: 68px !important;'), true, 'Research tree node buttons keep uniform non-shrinking width & height');
  assert.equal(css.includes('width: max-content !important;') && css.includes('.cc-insp-upgrade-btn'), true, 'Research tree board expands smoothly inside scrollable viewport & CTA stays full-width on mobile');
  assert.equal(html.includes('css/style.css?v=') && html.includes('js/app.js?v='), true);
});

test('v75: Locked secret buttons (Clone Company, 360° Bomb, Spread 3/5/10, Ura Tab) hide cleanly after exiting Debug Mode (no CSS display !important override)', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');

  // 1) None of the conditionally-hidden button selectors may declare `display: flex !important` or `display: inline-flex !important`
  assert.equal(/\.title-sub-cta-row\s*>\s*button\s*\{[^}]*display\s*:\s*[^;]*!important/.test(css), false, 'Title sub-CTA rule must NOT use display !important (breaks hidden Clone Co / 360° Bomb)');
  assert.equal(/\.shateki-shop-row\s+\.shateki-volley-btn\s*\{[^}]*display\s*:\s*[^;]*!important/.test(css), false, 'Shateki volley rule must NOT use display !important (breaks hidden 3/5/10 spread)');
  assert.equal(/\.shateki-shop-row\s+\.shateki-util-btn\s*\{[^}]*display\s*:\s*[^;]*!important/.test(css), false, 'Shateki util rule must NOT use display !important (breaks hidden Bomb & Ticket)');
  assert.equal(/\.equip-cat-bar\s+\.inv-tab-btn\s*\{[^}]*display\s*:\s*[^;]*!important/.test(css), false, 'Equipment inv-tab rule must NOT use display !important (breaks hidden Ura tab)');

  // 2) Global defensive CSS guard ensures inline display:none ALWAYS wins
  assert.equal(css.includes('[style*="display:none"]') && css.includes('[style*="display: none"]'), true);

  // 3) Debug mode cleanly resets transient tabs/animations on toggle & default meta keeps all secrets locked
  const fresh = Engine.createDefaultMeta();
  assert.equal(Engine.isCardCloneUnlocked(fresh), false);
  assert.equal(Engine.getBombShatekiStatus(fresh).unlocked, false);
  assert.equal(Engine.isUraUnlocked(fresh), false);
  assert.equal(Engine.areGrandComplicationsUnlocked(fresh), false);
  assert.equal(appJs.includes('cancelTitleUraShatter();') && appJs.includes("state.invTab = 'cards';"), true);
  assert.equal(html.includes('css/style.css?v=') && html.includes('js/app.js?v='), true);
});

test('v76: Realistic horological SFX — mechanical stopwatch start/stop, tactile UI clicks, Title tick-tock, and Play running escapement ticking', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const audioSrc = fs.readFileSync(path.join(ROOT, 'js/audio.js'), 'utf8');

  // Execute SoundEngine against a fake AudioContext verifying every new horological SFX method runs cleanly
  let noiseCalls = 0;
  let oscCalls = 0;
  const makeNode = (kind) => ({
    connect() {},
    start() {
      if (kind === 'buf') noiseCalls += 1;
      if (kind === 'osc') oscCalls += 1;
    },
    stop() {},
    frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} },
    Q: { setValueAtTime() {} },
    gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} },
    type: 'sine',
  });
  class FakeAudioContext {
    constructor() { this.sampleRate = 44100; this.currentTime = 0; this.state = 'running'; this.destination = {}; }
    resume() { return Promise.resolve(); }
    createOscillator() { return makeNode('osc'); }
    createGain() { return makeNode('gain'); }
    createBiquadFilter() { return makeNode('filter'); }
    createBuffer(_ch, len) { return { duration: len / this.sampleRate, sampleRate: this.sampleRate, getChannelData: () => new Float32Array(len) }; }
    createBufferSource() { return makeNode('buf'); }
  }
  const fakeWin = { AudioContext: FakeAudioContext };
  vm.runInNewContext(audioSrc, { window: fakeWin, globalThis: fakeWin, Math, Date, performance: { now: () => Date.now() } });
  const a = fakeWin.ChronoAudio;
  assert.ok(a);

  assert.equal(a.unlock(), true);
  assert.equal(a.isRunning(), true);

  noiseCalls = 0;
  a.playStart();
  assert.ok(noiseCalls >= 3, 'Realistic chronograph playStart uses multi-stage filtered mechanical impulses');

  noiseCalls = 0;
  a.playStopwatchStop();
  assert.ok(noiseCalls >= 2, 'playStopwatchStop emits crisp mechanical brake-lever snap');

  noiseCalls = 0;
  a.playTitleTickTock(true);
  a.playTitleTickTock(false, { dark: true });
  assert.ok(noiseCalls >= 4, 'Title tick-tock alternates crisp mechanical tick and tock impulses');

  noiseCalls = 0;
  a.playEscapementTick(false);
  a.playEscapementTick(true);
  assert.ok(noiseCalls >= 4, 'Play escapement emits rapid high-Q mechanical ticking ("ちっちっちっち")');

  // Tactile UI click & stopwatch start/stop are unified onto playMechanicalClick ("カチッ！")
  noiseCalls = 0;
  a._lastUiClickMs = 0;
  a.playUiClick();
  const afterFirst = noiseCalls;
  assert.ok(afterFirst >= 3, 'playUiClick emits unified 2-stage mechanical カチッ click');
  a.playUiClick();
  assert.equal(noiseCalls, afterFirst, 'playUiClick debounces immediate duplicate clicks');
  assert.equal(audioSrc.includes('playMechanicalClick(') && audioSrc.includes('this.playMechanicalClick({ volume: 0.9, pitch: 1.0 })'), true, 'UI clicks and Start sound share the same mechanical カチッ synthesizer');

  // Verify app.js wires Title tick-tock, Play running escapement, stopwatch stop, and global button click delegate
  assert.equal(appJs.includes('Audio.playTitleTickTock('), true);
  assert.equal(appJs.includes('Audio.playEscapementTick('), true);
  assert.equal(appJs.includes('Audio.playStopwatchStop()'), true);
  assert.equal(appJs.includes('NON_CLICK_BUTTON_IDS') && appJs.includes("e.target.closest('button')"), true);
  assert.equal(html.includes('css/style.css?v=') && html.includes('js/audio.js?v=') && html.includes('js/app.js?v='), true);
});

test('v78: Tapping a stage-clear draft card opens its full detail closeup first before confirming selection', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');

  assert.equal(appJs.includes('function openStageChoicePreview(choice)'), true);
  const renderBlock = appJs.match(/function renderStageChoiceCards\([\s\S]*?\n  \}/);
  assert.ok(renderBlock, 'renderStageChoiceCards found');
  assert.equal(renderBlock[0].includes('openStageChoicePreview(c)'), true, 'Card click & keyboard open detail preview instead of immediately picking');
  assert.equal(renderBlock[0].includes('pickStageChoice(p.id)'), false, 'Card click must NOT immediately pick without showing detail closeup');
  assert.equal(appJs.includes("opts.onPick ? '← 選び直す' : '閉じる'"), true, 'Detail closeup offers clean back-to-draft action alongside confirm CTA');
  assert.equal(html.includes('css/style.css?v=') && html.includes('js/app.js?v='), true);
});

test('v79: Run Conditions ("時の気流") completely removed from Title, Equipment, Play UI, and run simulation', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');

  // 1) UI elements & labels removed from Title, Equipment, and Play
  assert.equal(html.includes('id="title-run-condition"'), false, 'Title screen must not show 時の気流');
  assert.equal(html.includes('id="deck-run-condition"'), false, 'Equipment screen must not show 時の気流');
  assert.equal(html.includes('時の気流'), false, 'index.html contains zero 時の気流 copy');
  assert.equal(appJs.includes('時の気流'), false, 'app.js contains zero 時の気流 copy');

  // 2) Runs always start clean with runCondition = null and standard 1.00x base speed / quota
  const meta = Engine.createDefaultMeta();
  meta.nextRunConditionId = 'tempest'; // even if an older save had this stored
  const run = Engine.createNewRun(meta, { consumeDeck: true });
  assert.equal(run.runCondition, null, 'createNewRun no longer attaches any 時の気流 condition');
  Engine.initStageState(run, 3);
  assert.equal(run.stageQuota, Engine.getStageQuota(3, run), 'Normal Stage 3 quota is pure standard quota');
  const rc1 = Engine.generateRoundConfig(1, run, () => 0.5);
  assert.equal(rc1.target, 3.0);
  assert.equal(rc1.baseSpeed, 1.0);
  assert.equal(html.includes('css/style.css?v=') && html.includes('js/app.js?v='), true);
});

test('v80: Swapping SSR (3 slots) -> R (1 slot) at 6/6 slots leaves 4/6 slots and equips/allows the next fitting card without demanding another swap', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');

  // 1) Stage Choice flow: 6/6 [SSR(3) + SR(2) + R(1)] -> swap SSR(3) out for R(1) -> 4/6 -> SR(2) & R(1) fit immediately!
  const meta = Engine.createDefaultMeta();
  meta.unlockedParts = Data.PARTS.map((p) => p.id);
  const run = Engine.createNewRun(meta);
  assert.equal(Engine.getRunSlotCapacity(run), 6);
  assert.equal(Engine.applyStageChoice(run, 'ast_rewind').ok, true); // SSR (3)
  assert.equal(Engine.applyStageChoice(run, 'mod_whole_sec').ok, true); // SR (2)
  assert.equal(Engine.applyStageChoice(run, 'ast_magnet').ok, true); // R (1)
  assert.equal(Engine.getRunUsedSlots(run), 6);
  assert.equal(Engine.canFitCardInRun(run, 'ast_wide_bezel'), false);

  const swapped = Engine.replaceRunCardsAndApply(run, ['ast_rewind'], 'ast_wide_bezel');
  assert.equal(swapped.ok, true);
  assert.equal(Engine.getRunUsedSlots(run), 4, '6 - SSR(3) + R(1) = 4 slots used');
  assert.equal(Engine.canFitCardInRun(run, 'ast_early_pad'), true, 'Next R(1) fits at 4/6');
  assert.equal(Engine.canFitCardInRun(run, 'ast_time_slow'), true, 'Next SR(2) fits at 4/6');

  // 2) Bonus Shateki / Forced Shateki pending queue: hitting 2 R cards + 1 SSR card while at 6/6,
  //    then swapping SSR(3) out for R#1(1) -> 4/6 -> R#2(1) auto-equips immediately into 5/6 (and oversized SSR remains pending)!
  const runSh = Engine.createNewRun(meta);
  Engine.applyStageChoice(runSh, 'ast_rewind'); // SSR(3)
  Engine.applyStageChoice(runSh, 'mod_whole_sec'); // SR(2)
  Engine.applyStageChoice(runSh, 'ast_magnet'); // R(1)
  assert.equal(Engine.getRunUsedSlots(runSh), 6);

  const hit1 = Engine.awardInstantRunCard(runSh, 'ast_wide_bezel'); // R(1) -> pending
  const hit2 = Engine.awardInstantRunCard(runSh, 'ast_early_pad'); // R(1) -> pending
  const hit3 = Engine.awardInstantRunCard(runSh, 'eco_discount'); // SSR(3) -> pending
  assert.equal(hit1.status, 'needs_swap');
  assert.equal(hit2.status, 'needs_swap');
  assert.equal(hit3.status, 'needs_swap');
  assert.deepEqual(runSh.pendingInstantCards, ['ast_wide_bezel', 'ast_early_pad', 'eco_discount']);

  const shSwapped = Engine.replaceRunCardsAndApply(runSh, ['ast_rewind'], 'ast_wide_bezel', { fromInstantShateki: true });
  assert.equal(shSwapped.ok, true);
  assert.equal(shSwapped.autoEquipped.length, 1, 'R#2 automatically equips into freed space after SSR -> R swap');
  assert.equal(shSwapped.autoEquipped[0].part.id, 'ast_early_pad');
  assert.equal(Engine.getPartLevel(runSh, 'ast_early_pad'), 1);
  assert.equal(Engine.getRunUsedSlots(runSh), 5, '4 slots after swap + 1 auto-equipped R = 5/6');
  assert.deepEqual(runSh.pendingInstantCards, ['eco_discount'], 'Only oversized SSR(3) stays queued for swap');

  // 3) UI guards prevent openSwapModal / quick-equip / reward modal from asking to swap a card that fits
  assert.equal(appJs.includes('if (Engine.canFitCardInRun(state.run, partId)) {'), true);
  assert.equal(appJs.includes('claimRunShatekiPendingCard('), true);
  assert.equal(appJs.includes("actionMode = 'equip';"), true);
  assert.equal(html.includes('css/style.css?v=') && html.includes('js/app.js?v='), true);
});

test('v81: Violent Ura gem impact glass shatter SFX and Kenji Ito-style driving syncopated tick-tock for Ura mode', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const audioSrc = fs.readFileSync(path.join(ROOT, 'js/audio.js'), 'utf8');

  let bufStarts = 0;
  let oscStarts = 0;
  const makeNode = (kind) => ({
    connect() {},
    start() {
      if (kind === 'buf') bufStarts += 1;
      if (kind === 'osc') oscStarts += 1;
    },
    stop() {},
    frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} },
    Q: { setValueAtTime() {} },
    gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} },
    type: 'sine',
  });
  class FakeAudioContext {
    constructor() { this.sampleRate = 44100; this.currentTime = 0; this.state = 'running'; this.destination = {}; }
    resume() { return Promise.resolve(); }
    createOscillator() { return makeNode('osc'); }
    createGain() { return makeNode('gain'); }
    createBiquadFilter() { return makeNode('filter'); }
    createBuffer(_ch, len) { return { duration: len / this.sampleRate, sampleRate: this.sampleRate, getChannelData: () => new Float32Array(len) }; }
    createBufferSource() { return makeNode('buf'); }
  }
  const fakeWin = { AudioContext: FakeAudioContext };
  vm.runInNewContext(audioSrc, { window: fakeWin, globalThis: fakeWin, Math, Date, performance: { now: () => Date.now() } });
  const a = fakeWin.ChronoAudio;
  assert.ok(a);

  // 1) Violent multi-layered Ura gem glass shatter impact
  bufStarts = 0;
  oscStarts = 0;
  a.playGlassShatter();
  assert.ok(bufStarts >= 6, `playGlassShatter fires dual crunch/shatter bursts + crack + shard clatter (got ${bufStarts})`);
  assert.ok(oscStarts >= 12, `playGlassShatter fires sub-bass shockwave + frame warp + 11 crystal shards (got ${oscStarts})`);

  // 2) Full 16-step Kenji Ito-style syncopated Ura tick-tock cycle (both Title & Play compact mode)
  bufStarts = 0;
  oscStarts = 0;
  for (let s = 0; s < 16; s++) {
    a.playUraItoTick(s, { compact: false });
    a.playUraItoTick(s, { compact: true });
  }
  assert.ok(bufStarts >= 64, '16-step Ito-Ken tick-tock emits crisp metallic clockwork impulses on every step');
  assert.ok(oscStarts >= 48, '16-step Ito-Ken tick-tock layers driving minor-key staccato bass/harpsichord accents');

  // 3) app.js wires Ura Title + Ura Play Ito-Ken tick-tock and heavy screen shake on impact
  assert.equal((appJs.match(/Audio\.playUraItoTick\(/g) || []).length >= 2, true, 'Both Ura Title and Ura Play use playUraItoTick');
  assert.equal(appJs.includes("FX.shake($('screen-title'), 'heavy');"), true, 'Gem shatter impact triggers heavy screen shake');
  assert.equal(html.includes('css/style.css?v=') && html.includes('js/audio.js?v=') && html.includes('js/app.js?v='), true);
});

test('v82: Card ability audit fixes (zero display-vs-blind contradictions, reliable triggers) + 16-bit pixel card assets, 3D deal/flip UI, and card SFX', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const audioSrc = fs.readFileSync(path.join(ROOT, 'js/audio.js'), 'utf8');

  // 1) Zero display cards inside 🔴 risk (心眼ビルド)!
  const displayCardIds = new Set([
    'mod_full_display',
    'mod_tenth_digit',
    'mod_analog_hand',
    'mod_whole_sec',
    'mod_first_second',
    'mod_peek_unit',
    'mod_half_flash',
  ]);
  const riskCards = Data.PARTS.filter((p) => p.archetype === 'risk');
  assert.ok(riskCards.length >= 7, 'Risk archetype stays >= 7 pure non-display cards');
  for (const p of riskCards) {
    assert.equal(displayCardIds.has(p.id), false, `Risk (心眼) card ${p.id} must NOT be a display card`);
  }
  assert.equal(Data.PART_MAP.mod_full_display.archetype, 'precision', 'mod_full_display belongs to 🟡 技巧ビルド');
  assert.equal(Data.PART_MAP.mod_tenth_digit.archetype, 'mid', 'mod_tenth_digit belongs to 🔵 中盤ビルド');
  assert.equal(Data.PART_MAP.mod_analog_hand.archetype, 'mid', 'mod_analog_hand belongs to 🔵 中盤ビルド');

  // 2) mod_first_second caps pre-target shutoff at target - 0.65s so blind & blackout cards ALWAYS trigger!
  const rcShort = { round: 2, target: 2.0, splitTarget: 1.0, isTrial: false, baseSpeed: 1.0, speedMode: 'constant', countdown: false };
  const runFirstAndTenth = Engine.createNewRun();
  runFirstAndTenth.parts.mod_first_second = 4; // Raw S1..4 window would be 5.0s > 2.0s!
  runFirstAndTenth.parts.mod_tenth_digit = 1;
  runFirstAndTenth.parts.eco_dark_foundry = 1;
  const dispAtTarget = Engine.getClockDisplayState(rcShort, 1.98, runFirstAndTenth, {});
  assert.equal(dispAtTarget.visibility, 'blackout', 'mod_first_second never prevents mod_tenth_digit blackout at target');
  assert.equal(dispAtTarget.isBlindStop, true, 'blackout stop counts as blind stop');
  const resCombo = Engine.evaluateAttempt({
    rawElapsed: 1.98,
    roundConfig: rcShort,
    run: runFirstAndTenth,
    wasBlinded: dispAtTarget.isBlindStop,
    wasBlackout: dispAtTarget.isBlackout,
  });
  assert.equal(resCombo.triggeredParts.includes('mod_tenth_digit'), true, 'mod_tenth_digit x1.35 triggers with mod_first_second Lv4');
  assert.equal(resCombo.triggeredParts.includes('eco_dark_foundry'), true, 'eco_dark_foundry +65 triggers with mod_first_second Lv4');

  // 3) mod_whole_sec gives permanent +0.025s OK window AND +22/Lv blackout base score!
  const runWhole = Engine.createNewRun();
  runWhole.parts.mod_whole_sec = 2;
  const runPlain = Engine.createNewRun();
  assert.ok(
    Engine.getEffectiveWindows(2, runWhole).early > Engine.getEffectiveWindows(2, runPlain).early,
    'mod_whole_sec grants permanent OK window bonus'
  );
  const rc3 = { round: 2, target: 3.0, splitTarget: 1.5, isTrial: false, baseSpeed: 1.0, speedMode: 'constant', countdown: false };
  const wholeRes = Engine.evaluateAttempt({ rawElapsed: 2.95, roundConfig: rc3, run: runWhole, wasBlinded: true, wasBlackout: true });
  const plainRes = Engine.evaluateAttempt({ rawElapsed: 2.95, roundConfig: rc3, run: runPlain, wasBlinded: true, wasBlackout: false });
  assert.equal(wholeRes.triggeredParts.includes('mod_whole_sec'), true, 'mod_whole_sec triggers blackout base bonus');
  assert.ok(wholeRes.stagePointsEarned > plainRes.stagePointsEarned, 'mod_whole_sec boosts score on blackout');

  // 4) mod_analog_hand triggers cleanly from its own 70% needle blackout (wasHandBlackout), not unrelated digital blind
  const runHand = Engine.createNewRun();
  runHand.parts.mod_analog_hand = 1;
  const handOn = Engine.evaluateAttempt({ rawElapsed: 2.98, roundConfig: rc3, run: runHand, wasHandBlackout: true });
  const handOff = Engine.evaluateAttempt({ rawElapsed: 2.98, roundConfig: rc3, run: runHand, wasHandBlackout: false });
  assert.equal(handOn.triggeredParts.includes('mod_analog_hand'), true);
  assert.ok(handOn.breakdown.some((b) => b.label === '紅針精'), 'mod_analog_hand adds +30 base chip in breakdown');
  assert.equal(handOff.triggeredParts.includes('mod_analog_hand'), false);
  assert.ok(handOn.stagePointsEarned > handOff.stagePointsEarned);

  // 5) mod_countdown_ring still fires approachingAlert on slightly late stops (+0.20s)
  const runRing = Engine.createNewRun();
  runRing.parts.mod_countdown_ring = 1;
  const lateRingDisp = Engine.getClockDisplayState(rc3, 3.2, runRing, {});
  assert.equal(lateRingDisp.approachingAlert, true, 'mod_countdown_ring grace window covers +0.20s late stops');
  const ringRes = Engine.evaluateAttempt({ rawElapsed: 3.2, roundConfig: rc3, run: runRing, wasApproachingAlert: lateRingDisp.approachingAlert });
  assert.equal(ringRes.triggeredParts.includes('mod_countdown_ring'), true);

  // 6) mod_half_flash uses separate halfFlashRemaining & shuts off within 0.45s of target (never triggers peek penalty!)
  const runHalf = Engine.createNewRun();
  runHalf.parts.mod_half_flash = 1;
  assert.equal(Engine.getClockDisplayState(rc3, 1.55, runHalf, { halfFlashRemaining: 0.3 }).visibility, 'half_flash');
  assert.equal(Engine.getClockDisplayState(rc3, 2.75, runHalf, { halfFlashRemaining: 0.3 }).isBlindStop, true);

  // 7) JUST protects eco_odd_pulse, eco_early_sniper, eco_late_gambler from unfair magnet penalties
  const runOdd = Engine.createNewRun();
  runOdd.parts.eco_odd_pulse = 1;
  const oddJust = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc3, run: runOdd });
  assert.equal(oddJust.breakdown.some((b) => b.label === '偶数減'), false, 'JUST (3.00) is exempt from eco_odd_pulse -10 penalty');
  const runSnipMag = Engine.createNewRun();
  runSnipMag.parts.eco_early_sniper = 1;
  runSnipMag.parts.ast_magnet = 2; // 0.05s magnet snaps 3.02 -> 3.00 JUST
  const snipMagRes = Engine.evaluateAttempt({ rawElapsed: 3.02, roundConfig: rc3, run: runSnipMag });
  assert.equal(snipMagRes.grade, 'JUST');
  assert.equal(snipMagRes.breakdown.some((b) => b.label === '先制遅'), false, 'Magnet-snapped JUST never triggers 先制遅 penalty');

  // 8) eco_blind_master & risk resonance strictly respect !mod_full_display
  const runBlindFull = Engine.createNewRun();
  runBlindFull.parts.eco_blind_master = 1;
  runBlindFull.parts.mod_full_display = 1;
  const blindFullRes = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc3, run: runBlindFull, wasBlinded: true });
  assert.equal(blindFullRes.triggeredParts.includes('eco_blind_master'), false, 'eco_blind_master never triggers with mod_full_display');

  // 9) All new 16-bit pixel-art card assets exist
  const cardAssets = [
    'assets/pixel/cards/card_back.png',
    'assets/pixel/cards/frame_r.png',
    'assets/pixel/cards/frame_sr.png',
    'assets/pixel/cards/frame_ssr.png',
    'assets/pixel/cards/frame_ur.png',
    'assets/pixel/cards/art_mat.png',
    'assets/pixel/cards/card_grain.png',
    'assets/pixel/cards/deck_stack.png',
  ];
  for (const rel of cardAssets) {
    const p = path.join(ROOT, rel);
    assert.equal(fs.existsSync(p), true, `Missing 16-bit pixel card asset: ${rel}`);
    assert.ok(fs.statSync(p).size > 80, `Card asset ${rel} should be non-empty`);
  }

  // 10) 3D card markup, animations, and card SFX wiring
  assert.equal(css.includes('.card-3d-inner') && css.includes('cardDealFlyIn') && css.includes('cardCloseupFlipIn') && css.includes('frame_ur.png'), true);
  assert.equal(appJs.includes('assets/pixel/cards/card_back.png'), true);
  assert.equal(appJs.includes('Audio.playCardDeal(') && appJs.includes('Audio.playCardFlip(') && appJs.includes('Audio.playCardShuffle(') && appJs.includes('Audio.playCardPlace('), true);
  assert.equal(html.includes('css/style.css?v=') && html.includes('js/audio.js?v=') && html.includes('js/app.js?v='), true);

  // 11) Execute all 4 new physical card SFX cleanly
  let bufStarts = 0;
  let oscStarts = 0;
  const makeNode = (kind) => ({
    connect() {},
    start() {
      if (kind === 'buf') bufStarts += 1;
      if (kind === 'osc') oscStarts += 1;
    },
    stop() {},
    frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} },
    Q: { setValueAtTime() {} },
    gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} },
    type: 'sine',
  });
  class FakeAudioContext {
    constructor() { this.sampleRate = 44100; this.currentTime = 0; this.state = 'running'; this.destination = {}; }
    resume() { return Promise.resolve(); }
    createOscillator() { return makeNode('osc'); }
    createGain() { return makeNode('gain'); }
    createBiquadFilter() { return makeNode('filter'); }
    createBuffer(_ch, len) { return { duration: len / this.sampleRate, sampleRate: this.sampleRate, getChannelData: () => new Float32Array(len) }; }
    createBufferSource() { return makeNode('buf'); }
  }
  const fakeWin = { AudioContext: FakeAudioContext };
  vm.runInNewContext(audioSrc, { window: fakeWin, globalThis: fakeWin, Math, Date, performance: { now: () => Date.now() } });
  const a = fakeWin.ChronoAudio;
  a.playCardDeal(0);
  a.playCardDeal(3);
  a.playCardFlip('R');
  a.playCardFlip('SSR');
  a.playCardFlip('UR');
  a.playCardShuffle(6);
  a.playCardPlace();
  assert.ok(bufStarts >= 20, `Card SFX synthesize rich filtered paper noise transients (got ${bufStarts})`);
  assert.ok(oscStarts >= 12, `Card SFX synthesize crisp paper body & rarity foil glints (got ${oscStarts})`);
});

test('v83: Gems & Grand Complications hidden until unlocked, Gems unique (max 1) & non-consumable, and Title Shateki ultra-low DUD / ultra-high rare while Mid-Run Shateki unchanged', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');

  // 1) Gems & Grand Complications are completely hidden in DOM & Milestones until unlocked
  const fresh = Engine.createDefaultMeta();
  assert.equal(Engine.isUraUnlocked(fresh), false);
  assert.equal(Engine.areGrandComplicationsUnlocked(fresh), false);
  const visFresh = Engine.getVisibleMilestones(fresh).map((m) => m.id);
  assert.equal(visFresh.includes('u_ura_unlock'), false, 'Ura/Gems milestone hidden before achievement');
  assert.equal(visFresh.includes('u_grand_complications'), false, 'Grand Complications milestone hidden before achievement');

  // Even after Ura unlocks, Grand Complications stays secret until gimmickClears >= 10!
  fresh.uraUnlocked = true;
  const visUraOnly = Engine.getVisibleMilestones(fresh).map((m) => m.id);
  assert.equal(visUraOnly.includes('u_grand_complications'), false, 'Grand Complications stays hidden until 10 gimmick clears');

  fresh.gimmickClears = 10;
  Engine.evaluateUnlocks(null, fresh);
  assert.equal(Engine.areGrandComplicationsUnlocked(fresh), true);
  assert.equal(Engine.getVisibleMilestones(fresh).map((m) => m.id).includes('u_grand_complications'), true);

  assert.equal(html.includes('id="btn-inv-ura" data-inv="ura" type="button" style="display:none;"'), true);
  assert.equal(html.includes('id="ura-gems-section" style="display:none;"'), true);
  assert.equal(html.includes('id="ura-complications-section" style="display:none;"'), true);
  assert.equal(appJs.includes("uraLabelEl.textContent = uraOpen && compOpen ? 'ジェム・機構' : compOpen ? '三大機構' : 'ジェム';"), true);

  // 2) Gems are unique (max 1 per type, NEVER duplicates) and non-consumable!
  const m = Engine.createDefaultMeta();
  m.uraUnlocked = true;
  m.gemSlotsUnlocked = 3;

  const first = Engine.awardGem(m, 'gem_point');
  assert.equal(first.count, 1);
  assert.equal(first.isNew, true);
  const dup = Engine.awardGem(m, 'gem_point');
  assert.equal(dup.count, 1, 'Explicit duplicate award never exceeds 1');
  assert.equal(dup.alreadyOwned, true);
  assert.equal(m.gemStock.gem_point, 1);

  // Random drops fill ONLY the remaining 4 unowned gems, then return null once all 5 are owned
  const earnedIds = new Set(['gem_point']);
  for (let i = 0; i < 4; i++) {
    const aw = Engine.awardGem(m, null, () => 0);
    assert.ok(aw && aw.isNew, `Drop ${i + 2} grants a new unowned gem`);
    assert.equal(earnedIds.has(aw.gem.id), false, 'Random gem drop never duplicates owned gems');
    earnedIds.add(aw.gem.id);
  }
  assert.equal(earnedIds.size, 5);
  assert.equal(Engine.awardGem(m, null, () => 0), null, 'Once all 5 unique gems are owned, random drop returns null');

  // normalizeMeta clamps legacy duplicate stacks (e.g. 9) to 1 & deduplicates equippedGems
  const norm = Engine.normalizeMeta({
    uraUnlocked: true,
    gemSlotsUnlocked: 3,
    gemStock: { gem_point: 9, gem_time: 4 },
    equippedGems: ['gem_point', 'gem_point', 'gem_time'],
  });
  assert.equal(norm.gemStock.gem_point, 1);
  assert.equal(norm.gemStock.gem_time, 1);
  assert.deepEqual(norm.equippedGems, ['gem_point', 'gem_time']);

  // Cannot equip the same gem twice; activating in a run NEVER consumes it from permanent stock or equippedGems!
  assert.equal(Engine.equipGem(m, 'gem_point').ok, true);
  assert.equal(Engine.equipGem(m, 'gem_point').reason, 'already_equipped');
  const run1 = Engine.createNewRun(m, { mode: 'ura', consumeDeck: false });
  run1.uraGimmick = Data.URA_GIMMICK_MAP.big_point;
  assert.equal(run1.gems.length, 1);
  const act1 = Engine.activateRunGem(run1, 0, m);
  assert.equal(act1.ok, true);
  assert.equal(m.gemStock.gem_point, 1, 'Gem is NOT consumed from inventory after activation');
  assert.deepEqual(m.equippedGems, ['gem_point'], 'Gem stays equipped after activation');
  // Next run starts with the same gem ready to use again!
  const run2 = Engine.createNewRun(m, { mode: 'ura', consumeDeck: false });
  run2.uraGimmick = Data.URA_GIMMICK_MAP.big_point;
  assert.equal(run2.gems.length, 1);
  assert.equal(run2.gems[0].used, false);
  assert.equal(Engine.activateRunGem(run2, 0, m).ok, true);

  // 3) Title Shateki ultra-low DUD (5%) & super-high SSR/UR (38%/22%), while Mid-Run Bonus & Ura Forced stay unchanged!
  const fullMeta = Engine.createDefaultMeta();
  fullMeta.unlockedParts = Data.PARTS.map((p) => p.id);
  let seed = 98765;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let titleDuds = 0;
  let titleR = 0;
  let titleTotal = 0;
  for (let i = 0; i < 200; i++) {
    const flat = Engine.generateShelfLineup(fullMeta, rng, { includeCharms: true }).flat();
    assert.ok(flat.filter((x) => x.kind === 'dud').length <= 1, 'Title shelf never has more than 1 DUD');
    for (const it of flat) {
      titleTotal += 1;
      if (it.kind === 'dud') titleDuds += 1;
      else if (it.rarity === 'R') titleR += 1;
    }
  }
  assert.ok(titleDuds / titleTotal <= 0.08, `Title Shateki DUD rate must be ultra-low (~5%), got ${(titleDuds / titleTotal * 100).toFixed(1)}%`);
  assert.ok(titleR / titleTotal >= 0.62, `Title Shateki R rate must be predominantly R (~68%), got ${(titleR / titleTotal * 100).toFixed(1)}%`);

  // Mid-run Bonus Shateki unchanged: always 2 DUD + 8 cards, ~9% SSR+UR!
  const bonusFlat = Engine.generateShelfLineup(fullMeta, rng, { includeCharms: false }).flat();
  assert.equal(bonusFlat.filter((x) => x.kind === 'dud').length, 2, 'Mid-run Bonus Shateki unchanged at 2 DUDs');
  assert.equal(bonusFlat.filter((x) => x.kind === 'card').length, 8, 'Mid-run Bonus Shateki unchanged at 8 cards');

  assert.equal(html.includes('css/style.css?v=') && html.includes('js/engine.js?v=') && html.includes('js/app.js?v='), true);
});

test('v84: Pure mechanical analog watch dial (zero digital LCD on watch face) with calibrated ticks, target pin, and per-card hand behaviors', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');

  // 1) Digital LCD completely removed from the watch face; mechanical dial elements + post-stop readout present
  assert.equal(html.includes('id="dial-digits"'), false, 'Digital LCD #dial-digits removed from watch face');
  assert.equal(html.includes('id="dial-center-readout"'), false, 'Center digital readout overlay removed from watch face');
  assert.equal(html.includes('id="dial-mode-tag"'), false, 'Digital mode tag removed from watch face');
  assert.equal(html.includes('id="dial-subreadout"'), false, 'Digital subreadout removed from watch face');
  assert.equal(html.includes('id="dial-fine-ticks"'), true, 'Fine 0.1s mechanical chapter-ring ticks exist');
  assert.equal(html.includes('id="dial-target-pin"'), true, 'Golden target index pin exists on dial');
  assert.equal(html.includes('id="dial-center-hub"'), true, 'Brass & ruby center pinion cap exists on dial');
  assert.equal(html.includes('id="dial-result-readout"'), true, 'Post-stop result readout exists below watch');
  assert.equal(css.includes('.hand-style--jump_whole') && css.includes('.hand-style--step_tenth') && css.includes('.hand-style--crimson') && css.includes('.hand-style--gold'), true);
  assert.equal(appJs.includes('display.handAngleDeg') && appJs.includes('display.showDialHand'), true);

  const rc = { round: 2, target: 3.0, splitTarget: 1.5, isTrial: false, baseSpeed: 1.0, speedMode: 'constant', countdown: false };

  // 2) Blind (no display card): no hand while running
  const dBlind = Engine.getClockDisplayState(rc, 1.5, Engine.createNewRun(), {});
  assert.equal(dBlind.showDialHand, false);
  assert.equal(dBlind.dialMode, 'hidden');

  // 3) mod_whole_sec: 1-second deadbeat jumping hand (1.7s -> snaps to 1.0s = 90deg), blacks out <= 1.0s remaining
  const runWhole = Engine.createNewRun();
  runWhole.parts.mod_whole_sec = 1;
  const dWhole = Engine.getClockDisplayState(rc, 1.7, runWhole, {});
  assert.equal(dWhole.showDialHand, true);
  assert.equal(dWhole.handStyle, 'jump_whole');
  assert.equal(dWhole.handAngleDeg, 90, '1.7s on 3.0s target quantizes to 1.0s (90deg) jumping hand');
  const dWholeOut = Engine.getClockDisplayState(rc, 2.2, runWhole, {});
  assert.equal(dWholeOut.showDialHand, false);
  assert.equal(dWholeOut.dialMode, 'blackout');

  // 4) mod_tenth_digit: 0.1-second stepping hand + fine ticks (1.27s -> 1.2s = 108deg), blacks out <= 0.55s remaining
  const runTenth = Engine.createNewRun();
  runTenth.parts.mod_tenth_digit = 1;
  const dTenth = Engine.getClockDisplayState(rc, 1.27, runTenth, {});
  assert.equal(dTenth.showDialHand, true);
  assert.equal(dTenth.handStyle, 'step_tenth');
  assert.equal(dTenth.showFineTicks, true);
  assert.equal(dTenth.handAngleDeg, 108, '1.27s on 3.0s target quantizes to 1.2s (108deg) stepping hand');
  assert.equal(Engine.getClockDisplayState(rc, 2.5, runTenth, {}).showDialHand, false);

  // 5) mod_analog_hand: crimson smooth hand to 70%, then blacks out
  const runHand = Engine.createNewRun();
  runHand.parts.mod_analog_hand = 1;
  const dHand = Engine.getClockDisplayState(rc, 1.5, runHand, {});
  assert.equal(dHand.showDialHand, true);
  assert.equal(dHand.handStyle, 'crimson');
  assert.equal(dHand.handAngleDeg, 135);
  assert.equal(Engine.getClockDisplayState(rc, 2.2, runHand, {}).showDialHand, false);

  // 6) mod_full_display: royal gold smooth hand & fine ticks stay visible all the way at 100% (270deg)
  const runFull = Engine.createNewRun();
  runFull.parts.mod_full_display = 1;
  const dFull = Engine.getClockDisplayState(rc, 3.0, runFull, {});
  assert.equal(dFull.showDialHand, true);
  assert.equal(dFull.handStyle, 'gold');
  assert.equal(dFull.showFineTicks, true);
  assert.equal(dFull.handAngleDeg, 270);

  // 7) Peek (チラ見): luminous cyan hand & fine ticks
  const dPeek = Engine.getClockDisplayState(rc, 2.0, Engine.createNewRun(), { peekRemaining: 0.25 });
  assert.equal(dPeek.showDialHand, true);
  assert.equal(dPeek.handStyle, 'cyan');
  assert.equal(dPeek.handAngleDeg, 180);

  // 8) Reverse countdown trial sweeps hand counter-clockwise from 270deg -> 0deg (12 o'clock target!)
  const rcRev = { ...rc, countdown: true };
  const dRevStart = Engine.getClockDisplayState(rcRev, 0.0, runFull, {});
  const dRevTarget = Engine.getClockDisplayState(rcRev, 3.0, runFull, {});
  assert.equal(dRevStart.targetAngleDeg, 0);
  assert.equal(dRevStart.handAngleDeg, 270);
  assert.equal(dRevTarget.handAngleDeg, 0);

  // 9) Display card texts describe watch dial & hands rather than digital digits
  assert.equal(Data.PART_MAP.mod_full_display.mainEffect(1).includes('針'), true);
  assert.equal(Data.PART_MAP.mod_whole_sec.mainEffect(1).includes('針'), true);
  assert.equal(Data.PART_MAP.mod_tenth_digit.mainEffect(1).includes('針'), true);
  assert.equal(html.includes('css/style.css?v=') && html.includes('js/engine.js?v=') && html.includes('js/app.js?v='), true);
});

test('v85: Title Shateki R-dominant ratio, 5:7 TCG card proportions, pixel card sleeve overlays, closeup scroll fix, and mid-run Guard Sleeve discard consumption + popup', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');

  // 1) Title Shateki exact weights: 5% DUD + 68% R / 18% SR / 6.5% SSR / 2.5% UR (mostly R, almost no DUD)
  assert.deepEqual(Engine.TITLE_SHATEKI_DROP_WEIGHTS, { DUD: 50, R: 680, SR: 180, SSR: 65, UR: 25 });
  const fullMeta = Engine.createDefaultMeta();
  fullMeta.unlockedParts = Data.PARTS.map((p) => p.id);
  let seed = 424242;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const counts = { DUD: 0, R: 0, SR: 0, SSR: 0, UR: 0 };
  for (let i = 0; i < 300; i++) {
    const flat = Engine.generateShelfLineup(fullMeta, rng, { includeCharms: true }).flat();
    for (const it of flat) counts[it.kind === 'dud' ? 'DUD' : it.rarity] += 1;
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  assert.ok(counts.R / total >= 0.63 && counts.R / total <= 0.74, `Title Shateki R ratio should be ~68%, got ${(counts.R / total * 100).toFixed(1)}%`);
  assert.ok(counts.DUD / total <= 0.07, `Title Shateki DUD ratio should be ~5%, got ${(counts.DUD / total * 100).toFixed(1)}%`);
  assert.ok(counts.R > counts.SR * 2.5 && counts.SR > counts.SSR * 1.5, 'Title Shateki R >> SR > SSR > UR');
  // Mid-run Bonus Shateki untouched (2 DUD + 8 cards)
  const midFlat = Engine.generateShelfLineup(fullMeta, rng, { includeCharms: false }).flat();
  assert.equal(midFlat.filter((x) => x.kind === 'dud').length, 2);
  assert.equal(midFlat.filter((x) => x.kind === 'card').length, 8);

  // 2) Guard-Sleeved & Gold-Guard-Sleeved cards removed mid-run via Swap Modal consume 1 stock + sync deckSlots
  const m = Engine.createDefaultMeta();
  Engine.evaluateUnlocks({ mode: 'ura', maxStreak: 10, streak: 10, victory: true, stats: { maxBlindStreak: 0, bestError: 0.2, justCount: 0 } }, m);
  m.unlockedParts = Data.PARTS.map((p) => p.id);
  m.stock.ast_magnet = 2;      // R (1 slot) -> Guard Sleeve
  m.stock.mod_metronome = 1;   // SR (2 slots) -> Gold Guard Sleeve
  m.deckSlots = [
    { partId: 'ast_magnet', sleeve: 'guard' },
    { partId: 'mod_metronome', sleeve: 'gold_guard' },
    { partId: null, sleeve: null },
  ];
  Engine.syncStarterDeckWithStock(m);

  const run = Engine.createNewRun(m, { consumeDeck: true });
  // At run start, Guard & Gold Guard sleeves do NOT consume stock!
  assert.equal(Engine.getStockCount(m, 'ast_magnet'), 2, 'Guard sleeve preserves stock at run start');
  assert.equal(Engine.getStockCount(m, 'mod_metronome'), 1, 'Gold Guard sleeve preserves stock at run start');
  assert.equal(Engine.getRunCardSleeve(run, 'ast_magnet'), 'guard');
  assert.equal(Engine.getRunCardSleeve(run, 'mod_metronome'), 'gold_guard');
  assert.equal(Engine.isRunCardGuardProtected(run, 'ast_magnet'), true);
  assert.equal(Engine.isRunCardGuardProtected(run, 'mod_metronome'), true);

  // Fill remaining run slots (1 + 2 + 3 = 6/6)
  assert.equal(Engine.applyStageChoice(run, 'mod_tenth_digit').ok, true);
  assert.equal(Engine.getRunUsedSlots(run), Engine.getRunSlotCapacity(run));
  assert.equal(Engine.isRunCardGuardProtected(run, 'mod_tenth_digit'), false, 'Stage-picked card is not guard-protected');

  // Discarding a non-guard card does NOT consume any stock
  const resNoGuard = Engine.replaceRunCardsAndApply(run, ['mod_tenth_digit'], 'eco_odd_pulse', { meta: m });
  assert.equal(resNoGuard.ok, true);
  assert.equal(resNoGuard.consumedGuardCards.length, 0);
  assert.equal(Engine.getStockCount(m, 'ast_magnet'), 2);
  assert.equal(Engine.getStockCount(m, 'mod_metronome'), 1);

  // Discarding Guard-sleeved ast_magnet mid-run consumes 1 copy (2 -> 1) and marks discardedMidRun!
  const resGuard = Engine.replaceRunCardsAndApply(run, ['ast_magnet'], 'ast_wide_bezel', { meta: m });
  assert.equal(resGuard.ok, true);
  assert.equal(resGuard.consumedGuardCards.length, 1);
  assert.equal(resGuard.consumedGuardCards[0].partId, 'ast_magnet');
  assert.equal(Engine.getStockCount(m, 'ast_magnet'), 1, 'Discarding guard-sleeved card mid-run consumes 1 stock');
  assert.equal(Engine.isRunCardGuardProtected(run, 'ast_magnet'), false, 'No longer guard-protected after removal');

  // Discarding Gold-Guard-sleeved mod_metronome (last copy: 1 -> 0) removes it from meta.stock AND clears its deckSlot!
  const resGG = Engine.replaceRunCardsAndApply(run, ['mod_metronome'], 'eco_even_pt', { meta: m });
  assert.equal(resGG.ok, true);
  assert.equal(resGG.consumedGuardCards.length, 1);
  assert.equal(resGG.consumedGuardCards[0].partId, 'mod_metronome');
  assert.equal(Engine.getStockCount(m, 'mod_metronome'), 0, 'Discarding last gold-guard copy consumes it to 0');
  assert.equal(m.deckSlots[1].partId, null, 'Deck slot cleared when last guarded copy is consumed mid-run');
  assert.equal(m.deckSlots[1].sleeve, 'gold_guard', 'Sleeve itself stays in the slot');

  // 3) Guard discard warning popup markup & wiring exist
  assert.equal(html.includes('id="guard-discard-modal"'), true);
  assert.equal(html.includes('id="btn-guard-discard-confirm"'), true);
  assert.equal(html.includes('id="btn-guard-discard-cancel"'), true);
  assert.equal(appJs.includes('function openGuardDiscardWarningModal('), true);
  assert.equal(appJs.includes('swap-guard-warn-pill'), true);

  // 4) Authentic 5:7 TCG proportions, 4 pixel-art card sleeve overlays, and smooth Play closeup scrolling
  for (const fn of ['sleeve_guard.png', 'sleeve_gold.png', 'sleeve_gold_guard.png', 'sleeve_recycle.png']) {
    const p = path.join(ROOT, 'assets/pixel/cards', fn);
    assert.equal(fs.existsSync(p), true, `Missing sleeve overlay sprite: ${fn}`);
    assert.ok(fs.statSync(p).size > 200, `Sleeve overlay sprite too small: ${fn}`);
  }
  assert.equal(css.includes('aspect-ratio: 5 / 7'), true);
  assert.equal(css.includes('.card-sleeve-overlay--guard') && css.includes('.card-sleeve-overlay--gold_guard') && css.includes('.card-sleeve-overlay--recycle'), true);
  assert.equal(css.includes('.closeup-card-3d.is-closeup-settled:not(.is-closeup-flipped)'), true);
  assert.equal(css.includes('.closeup-rules-wrap'), true);
  assert.equal(appJs.includes('function sleeveOverlayHtml('), true);
  assert.equal(appJs.includes('.mtg-rules-wrap, .closeup-rules-wrap'), true);
  assert.equal(html.includes('css/style.css?v=') && html.includes('js/engine.js?v=') && html.includes('js/app.js?v='), true);
});

test('v86: Global consistency audit — milestone card names/colors match PARTS, Bomb Arena charm UID preservation, Buff Drawer curses/bell/rewind, honest charm score labels, runtime safety & layout guards', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const shatekiJs = fs.readFileSync(path.join(ROOT, 'js/shateki.js'), 'utf8');

  // 1) Programmatic cross-check: EVERY quoted card name「...」and color+rarity tag in UNLOCK_MILESTONES.rewardText matches Data.PARTS!
  const allCardNames = new Map(Data.PARTS.map((p) => [p.name, p]));
  for (const ms of Data.UNLOCK_MILESTONES) {
    const reward = String(ms.rewardText || '');
    const referencedIds = [...(ms.unlockParts || []), ...(ms.grantCards || [])];
    if (referencedIds.length === 0) continue;
    const quotedMatches = [...reward.matchAll(/(🟢|🔵|🟣|🟡|🔴)?(UR|SSR|SR|R)?「([^」]+)」/gu)];
    for (const [, manaEmoji, rarTag, quotedName] of quotedMatches) {
      const part = allCardNames.get(quotedName);
      assert.ok(part, `Milestone ${ms.id} quotes nonexistent card name 「${quotedName}」 in rewardText: ${reward}`);
      assert.ok(
        referencedIds.includes(part.id),
        `Milestone ${ms.id} quotes 「${quotedName}」 (${part.id}) not in unlockParts/grantCards`
      );
      if (manaEmoji) {
        const expectedMana = Data.ARCHETYPES[part.archetype].mana;
        assert.equal(
          manaEmoji,
          expectedMana,
          `Milestone ${ms.id} shows ${manaEmoji} for 「${quotedName}」, expected ${expectedMana}`
        );
      }
      if (rarTag) {
        assert.equal(
          rarTag,
          part.rarity,
          `Milestone ${ms.id} shows ${rarTag} for 「${quotedName}」, expected ${part.rarity}`
        );
      }
    }
  }

  // 2) Pre-rolled 360° Bomb Arena charm keeps its exact UID & stats when awarded via awardShatekiCharm
  const m = Engine.createDefaultMeta();
  const preRolled = Engine.rollRandomCharm({ rarity: 'SSR', templateId: 'charm_wing', shelfRow: 0, rng: () => 0.42 });
  const awardedCharm = Engine.awardShatekiCharm(m, preRolled);
  assert.equal(awardedCharm.uid, preRolled.uid, 'Pre-rolled Bomb Arena charm preserves exact UID');
  assert.deepEqual(awardedCharm.stats, preRolled.stats, 'Pre-rolled Bomb Arena charm preserves exact stats');
  assert.equal(Engine.equipCharm(m, awardedCharm.uid).ok, true, 'Bomb Arena charm equips cleanly from reward modal');

  // 3) computeActiveBuffSummary displays Ura Demerit Curses, 旅立ちの鐘 (mod_heartbeat_1s), and 水色♥ (rewindCharges)
  const uraMeta = Engine.createDefaultMeta();
  uraMeta.uraUnlocked = true;
  const uraRun = Engine.createNewRun(uraMeta, { mode: 'ura' });
  uraRun.uraGimmick = Data.URA_GIMMICK_MAP.big_point;
  uraRun.parts.mod_heartbeat_1s = 1;
  uraRun.rewindCharges = 2;
  Engine.awardDemeritRunCard(uraRun, 'cur_heavy_hand');
  const rc = { round: 2, target: 3.0, splitTarget: 1.5, isTrial: false, baseSpeed: 1.0, speedMode: 'constant', countdown: false };
  const buffSum = Engine.computeActiveBuffSummary(uraRun, rc);
  const byKey = Object.fromEntries(buffSum.categories.map((c) => [c.key, c]));
  assert.ok(byKey.assists && byKey.assists.detail.includes('旅立ちの鐘'), 'Buff drawer includes 旅立ちの鐘');
  assert.ok(byKey.assists && byKey.assists.detail.includes('水色♥×2'), 'Buff drawer includes 水色♥×2');
  assert.ok(byKey.curses && byKey.curses.detail.includes('鉛の秒針Lv1'), 'Buff drawer includes active Ura Demerit Curse');
  assert.equal(byKey.curses.totalText, '1枚');

  // 4) Crown Cap ptPct & justBonusPt describe Stage Score honestly without hidden 0.5x mismatch or PT currency confusion
  assert.equal(Data.CHARM_STAT_DEFS.ptPct.format(40), '獲得スコア +40%');
  assert.equal(Data.CHARM_STAT_DEFS.justBonusPt.format(120), 'ピタリ基礎 +60点');

  // 5) Runtime safety, copy cleanup & layout CSS guards
  assert.equal(appJs.includes('openShatekiScreen('), false, 'No broken openShatekiScreen reference');
  assert.equal(appJs.includes('Engine.getBombShatekiStatus(m)'), true, 'Valid inside renderShatekiUi');
  const keydownBlock = appJs.slice(appJs.indexOf("window.addEventListener('keydown'"));
  assert.equal(keydownBlock.includes('getBombShatekiStatus(m)'), false, 'No undeclared m inside keydown handler');
  assert.equal(appJs.includes('残り時間カウントダウン逆算'), false, 'Legacy digital countdown copy removed');
  assert.equal(appJs.includes('STAGE 5＝時計1.28倍速'), false, 'Legacy Stage 5 1.28x copy removed');
  assert.equal(shatekiJs.includes('カードBOX+1'), false, 'Legacy BOX copy replaced with 在庫 +1');
  assert.equal(css.includes('.collect-card.closeup-card'), true, 'Crown Cap closeup 5:7 flex frame defined');
  assert.equal(css.includes('z-index: 210') && css.includes('z-index: 195'), true, 'Toast & FX canvas render above modals');
  assert.equal(html.includes('css/style.css?v=') && html.includes('js/engine.js?v=') && html.includes('js/app.js?v='), true);
});

test('v87: Commercial release readiness — 100% offline WOFF2 fonts + OFL licenses, PWA/store icons, Demo STAGE 5 cap without premature S10 unlocks, Save Transfer Code checksum round-trip, and Full/Demo dist packages', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.webmanifest'), 'utf8'));

  // 1) 100% offline fonts: no external Google Fonts CDN in index.html; local WOFF2 + OFL licenses present & wired via @font-face
  assert.equal(html.includes('fonts.googleapis.com'), false, 'External Google Fonts link removed for offline play');
  assert.equal(html.includes('fonts.gstatic.com'), false, 'External gstatic preconnect removed');
  for (const f of ['DotGothic16-Regular.woff2', 'PressStart2P-Regular.woff2', 'OFL-DotGothic16.txt', 'OFL-PressStart2P.txt']) {
    const p = path.join(ROOT, 'assets/fonts', f);
    assert.equal(fs.existsSync(p), true, `Missing bundled font/license file: ${f}`);
    assert.ok(fs.statSync(p).size > 1000, `Font/license file unexpectedly small: ${f}`);
  }
  assert.equal(css.includes("url(../assets/fonts/DotGothic16-Regular.woff2) format('woff2')"), true);
  assert.equal(css.includes("url(../assets/fonts/PressStart2P-Regular.woff2) format('woff2')"), true);

  // 2) Commercial app icons & store cover exist and are wired into manifest.webmanifest & index.html
  for (const ic of ['icon-1024.png', 'icon-512.png', 'icon-192.png', 'apple-touch-icon.png', 'favicon.png']) {
    const p = path.join(ROOT, 'assets/icons', ic);
    assert.equal(fs.existsSync(p), true, `Missing app icon: ${ic}`);
    assert.ok(fs.statSync(p).size > 2000, `App icon too small: ${ic}`);
  }
  assert.equal(fs.existsSync(path.join(ROOT, 'assets/store/cover-630x500.png')), true, 'Store cover banner exists');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3, 'PWA manifest lists 192/512/1024 icons');
  assert.equal(html.includes('assets/icons/apple-touch-icon.png') && html.includes('assets/icons/favicon.png'), true);

  // 3) Checksummed Save Carry-Over Code (Demo -> Full / Cross-Device Backup) round-trips losslessly & rejects tampering
  const m = Engine.createDefaultMeta();
  m.points = 1480;
  m.recyclePoints = 95;
  m.bestStreak = 5;
  m.stock.ast_magnet = 3;
  m.clonedStock.mod_first_second = 2;
  const ch = Engine.awardShatekiCharm(m, { rarity: 'SR', templateId: 'charm_star', shelfRow: 1, rng: () => 0.33 });
  Engine.equipCharm(m, ch.uid);

  const code = Engine.exportSaveCode(m);
  assert.ok(code.startsWith('CS1-'), 'Save code uses CS1- versioned prefix');
  const restored = Engine.importSaveCode(code);
  assert.equal(restored.ok, true);
  assert.equal(restored.meta.points, 1480);
  assert.equal(restored.meta.recyclePoints, 95);
  assert.equal(restored.meta.bestStreak, 5);
  assert.equal(restored.meta.stock.ast_magnet, 3);
  assert.equal(restored.meta.clonedStock.mod_first_second, 2);
  assert.equal(restored.meta.equippedCharms.length, 1);
  assert.equal(restored.meta.equippedCharms[0].uid, ch.uid);

  // Tampering with 1 character must fail checksum verification
  const tampered = `${code.slice(0, -1)}${code.endsWith('a') ? 'b' : 'a'}`;
  const badRes = Engine.importSaveCode(tampered);
  assert.equal(badRes.ok, false);
  assert.equal(badRes.reason, 'bad_checksum');
  assert.equal(Engine.importSaveCode('').ok, false);
  assert.equal(Engine.importSaveCode('not-a-code').ok, false);

  // 4) Demo STAGE 5 cap triggers demo_victory cleanly without prematurely setting run.victory = true or unlocking Ura/S10
  const demoMeta = Engine.createDefaultMeta();
  demoMeta.stock.ast_magnet = 2;
  demoMeta.deckSlots[0] = { partId: 'ast_magnet', sleeve: null };
  Engine.syncStarterDeckWithStock(demoMeta);
  const demoRun = Engine.createNewRun(demoMeta, { consumeDeck: true, demoMaxStages: 5 });
  assert.equal(demoRun.demoMaxStages, 5);
  Engine.initStageState(demoRun, 5);
  demoRun.stageHitScores = [900];
  const rc5 = Engine.generateRoundConfig(5, demoRun, () => 0.5);
  const hit5 = Engine.evaluateAttempt({ rawElapsed: rc5.target, roundConfig: rc5, run: demoRun });
  const stageRes5 = Engine.applyStageAttempt(demoRun, hit5, demoMeta);
  assert.equal(stageRes5.outcome, 'demo_victory', 'STAGE 5 clear in Demo triggers demo_victory');
  assert.equal(demoRun.demoCleared, true);
  assert.equal(demoRun.victory, false, 'Demo STAGE 5 clear must NOT set full S10 victory=true');
  Engine.completeRunCooldowns(demoRun, demoMeta);
  assert.equal(Engine.getCardCooldownRemaining(demoMeta, 'ast_magnet'), 0, 'Demo STAGE 5 clear must not trigger S10-only cooldowns');
  Engine.evaluateUnlocks(demoRun, demoMeta);
  assert.equal(Engine.isUraUnlocked(demoMeta), false, 'Demo STAGE 5 clear must not prematurely unlock Ura mode');

  // 5) Release build config & packaging files exist (and dist/full + dist/demo if built have allowDebug: false & no test leaks)
  assert.equal(fs.existsSync(path.join(ROOT, 'js/build_config.js')), true);
  assert.equal(fs.existsSync(path.join(ROOT, 'scripts/build-release.mjs')), true);
  assert.equal(fs.existsSync(path.join(ROOT, 'capacitor.config.json')), true);
  assert.equal(fs.existsSync(path.join(ROOT, 'desktop/main.cjs')), true);
  if (fs.existsSync(path.join(ROOT, 'dist/full/js/build_config.js'))) {
    const fullCfg = fs.readFileSync(path.join(ROOT, 'dist/full/js/build_config.js'), 'utf8');
    const demoCfg = fs.readFileSync(path.join(ROOT, 'dist/demo/js/build_config.js'), 'utf8');
    assert.equal(fullCfg.includes('"edition": "full"') && fullCfg.includes('"allowDebug": false'), true);
    assert.equal(demoCfg.includes('"edition": "demo"') && demoCfg.includes('"allowDebug": false'), true);
    assert.equal(fs.existsSync(path.join(ROOT, 'dist/full/tests')), false, 'No test files leaked into commercial dist/full');
  }
  assert.equal(
    /js\/build_config\.js\?v=\d+/.test(html) &&
      /css\/style\.css\?v=\d+/.test(html) &&
      /js\/app\.js\?v=\d+/.test(html),
    true
  );
});

test('v88: Counterfeit Chimera Card Mixer (RP-revealed & unlocked, random rarity, stitched art, garbled text, blended abilities/demerits) + Novel Story, Hangout Buffs & 3 Statistical Endings', () => {
  // 1) Verify all 17 character expression portraits + counterfeit pixel assets exist on disk
  const portraitFiles = [
    'jin_normal.png',
    'jin_smirk.png',
    'jin_possessed.png',
    'jin_bright.png',
    'natsume_normal.png',
    'natsume_smile.png',
    'natsume_worry.png',
    'natsume_blush.png',
    'rokka_normal.png',
    'rokka_laugh.png',
    'rokka_annoyed.png',
    'rokka_blush.png',
    'shion_normal.png',
    'shion_smile.png',
    'shion_serious.png',
    'shion_blush.png',
    'watch_spirit.png',
  ];
  for (const pf of portraitFiles) {
    assert.equal(fs.existsSync(path.join(ROOT, 'assets/pixel/portraits', pf)), true, `Missing portrait ${pf}`);
  }
  assert.equal(fs.existsSync(path.join(ROOT, 'assets/pixel/cards/forged_stitch_overlay.png')), true);
  assert.equal(fs.existsSync(path.join(ROOT, 'assets/pixel/icons/ui_forger.png')), true);

  // 2) Forger Research starts completely hidden until RP is accumulated via recycling!
  const meta = Engine.createDefaultMeta();
  meta.unlockedMilestones.push('u_secret_card_clone');
  meta.points = 20000;
  assert.equal(Engine.isCardCloneUnlocked(meta), true);
  assert.equal(Engine.isForgerRevealed(meta), false, 'Forger must be hidden before accumulating RP');
  assert.equal(Engine.isForgerUnlocked(meta), false);
  const hiddenInfo = Engine.getCloneResearchInfo(meta, 'forger');
  assert.equal(hiddenInfo.hidden, true);
  assert.equal(Engine.upgradeCloneResearch(meta, 'forger').reason, 'hidden_until_rp');

  // Unlock Recycler Lv.1, place furnace, and recycle an R then SSR cloned card -> reveals Forger once >= 60 RP!
  assert.equal(Engine.upgradeCloneResearch(meta, 'recycler').ok, true);
  assert.equal(Engine.placeFurnaceFromInventory(meta).ok, true);
  meta.clonedStock.mod_half_flash = 1;
  meta.clonedStock.eco_high_target_hunter = 1;
  const t0 = 1_800_000_000_000;
  const recStart = Engine.startCardRecycle(meta, 'mod_half_flash', 'original', t0);
  assert.equal(recStart.ok, false, 'No original stock yet');
  const recClone = Engine.startCardRecycle(meta, 'mod_half_flash', 'cloned', t0);
  assert.equal(recClone.ok, true);
  // 1st cloned R yields 13 RP (<60 -> still hidden); recycle a cloned SSR (+80 RP -> 93 RP >= 60 -> reveals!)
  Engine.tickCloneCompany(meta, t0 + 999_999);
  assert.equal(Engine.isForgerRevealed(meta), false);
  Engine.startCardRecycle(meta, 'eco_high_target_hunter', 'cloned', t0 + 1_000_000);
  const tickReveal = Engine.tickCloneCompany(meta, t0 + 2_000_000);
  assert.equal(tickReveal.forgerNewlyRevealed, true, 'Accumulating RP reveals the secret Forger research');
  assert.equal(Engine.isForgerRevealed(meta), true);

  // Unlock Forger Lv.1 using RP (not PT!)
  const ptBefore = meta.points;
  const rpBefore = meta.recyclePoints;
  const unlockForger = Engine.upgradeCloneResearch(meta, 'forger');
  assert.equal(unlockForger.ok, true);
  assert.equal(unlockForger.currency, 'rp');
  assert.equal(meta.points, ptBefore, 'Forger research must NOT deduct PT');
  assert.ok(meta.recyclePoints < rpBefore, 'Forger research deducts RP');
  assert.equal(Engine.isForgerUnlocked(meta), true);

  // 3) Forge Chimera Cards: random rarities, garbled text, stitched ingredients, blended real traits & demerits
  meta.recyclePoints = 2000;
  meta.clonedStock.ast_magnet = 20;
  meta.clonedStock.mod_half_flash = 20;
  meta.clonedStock.eco_discount = 20;

  let seed = 98765;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const seenRarities = new Set();
  let sampleForged = null;
  for (let i = 0; i < 16; i++) {
    const fr = Engine.forgeChimeraCard(meta, ['ast_magnet', 'mod_half_flash', 'eco_discount'], {
      rng,
      nowMs: t0 + i * 1000,
    });
    assert.equal(fr.ok, true);
    seenRarities.add(fr.card.rarity);
    if (!sampleForged) sampleForged = fr.card;
  }
  assert.ok(seenRarities.size >= 3, `Forged cards roll random rarities, got: ${[...seenRarities].join(',')}`);
  assert.equal(sampleForged.isForged, true);
  assert.deepEqual(sampleForged.ingredients, ['ast_magnet', 'mod_half_flash', 'eco_discount']);
  assert.ok(/[▒▒▓█※?]/.test(sampleForged.mainEffect(1)), 'Forged card rules text is garbled');
  assert.equal(Engine.placeCloneLineFromInventory(meta).ok, true);
  assert.equal(
    Engine.installCloneMold(meta, 0, sampleForged.id).reason,
    'forged_cannot_clone',
    'Forged chimera cards cannot be cloned as press molds'
  );

  // Save/load round-trip hydrates forged cards cleanly into Data.PART_MAP
  const saveCode = Engine.exportSaveCode(meta);
  const imported = Engine.importSaveCode(saveCode);
  assert.equal(imported.ok, true);
  assert.ok(Data.PART_MAP[sampleForged.id] && Data.PART_MAP[sampleForged.id].isForged);

  // Equipping a forged card into a run blends its ingredients' abilities & demerits!
  const testRun = Engine.createNewRun(null, { consumeDeck: false });
  const appChoice = Engine.applyStageChoice(testRun, sampleForged.id, { forceIgnoreSlots: true });
  assert.equal(appChoice.ok, true);
  assert.equal(Engine.hasPart(testRun, 'ast_magnet'), true, 'Forged card delegates ast_magnet ability');
  assert.equal(Engine.hasPart(testRun, 'mod_half_flash'), true, 'Forged card delegates mod_half_flash ability');
  assert.equal(Engine.hasPart(testRun, 'eco_discount'), true, 'Forged card delegates eco_discount ability & constraint');
  assert.ok(Engine.getMagnetAssist(testRun, 0.05, false) > 0, 'Forged magnet pull is active');
  const rc1 = Engine.generateRoundConfig(1, testRun, () => 0.5);
  const evForged = Engine.evaluateAttempt({ rawElapsed: rc1.target + 0.14, roundConfig: rc1, run: testRun, rng });
  assert.ok(evForged.triggeredParts.includes(sampleForged.id), 'Forged card triggers during scoring');

  // Exiting debug / fresh meta hides Forger & clears temporary forged entries cleanly
  const freshAfter = Engine.normalizeMeta(Engine.createDefaultMeta());
  assert.equal(Engine.isForgerRevealed(freshAfter), false);
  assert.equal(Engine.isForgerUnlocked(freshAfter), false);
  assert.equal(Data.PARTS.length, 52, 'Canonical Data.PARTS stays strictly 52 cards');

  // 4) Escalating Stage Story Rewards + Hangout Character Unlock Gating + Next-Stage Merit/Demerit Buffs
  let prevPt = 0;
  for (let s = 1; s <= 9; s++) {
    const rw = Data.STORY_STAGE_REWARDS[s];
    assert.ok(rw && rw.pt > prevPt, `Stage ${s} story reward must escalate (${prevPt} -> ${rw && rw.pt})`);
    prevPt = rw.pt;
  }
  const storyMeta = Engine.createDefaultMeta();
  const storyRun = Engine.createNewRun(storyMeta, { consumeDeck: false });
  const c1 = Engine.claimStageStoryReward(storyRun, storyMeta, 1);
  assert.equal(c1.ok, true);
  assert.equal(c1.alreadyClaimed, false);
  assert.equal(storyMeta.points, Data.STORY_STAGE_REWARDS[1].pt);
  const c1Dup = Engine.claimStageStoryReward(storyRun, storyMeta, 1);
  assert.equal(c1Dup.alreadyClaimed, true);
  assert.equal(storyMeta.points, Data.STORY_STAGE_REWARDS[1].pt, 'No double-claiming same stage in one run');

  // Only Natsume is visitable initially; Rokka (8.98s) & Shion (10.00s) are locked!
  assert.deepEqual(
    Engine.getAvailableHangoutCharacters(storyMeta).map((c) => c.id),
    ['natsume']
  );
  assert.equal(Engine.applyHangoutVisit(storyRun, storyMeta, 'rokka').reason, 'char_locked');
  assert.equal(Engine.applyHangoutVisit(storyRun, storyMeta, 'shion').reason, 'char_locked');

  storyMeta.unlockedMilestones.push('u_secret_bomb_tech', 'u_secret_card_clone');
  assert.deepEqual(
    Engine.getAvailableHangoutCharacters(storyMeta).map((c) => c.id),
    ['natsume', 'rokka', 'shion']
  );

  // Visiting Rokka after Stage 1 grants a Stage 2-only Merit+Demerit buff and raises affection
  const visitRokka = Engine.applyHangoutVisit(storyRun, storyMeta, 'rokka', () => 0.01); // picks hb_rokka_nitro (+16% speed, x1.38 score)
  assert.equal(visitRokka.ok, true);
  assert.equal(storyMeta.story.affection.rokka, 1);
  assert.equal(storyRun.hangoutBuff.activeForStage, 2);
  assert.equal(Engine.getActiveHangoutBuff(storyRun, 1), null, 'Inactive on already-cleared Stage 1');
  Engine.initStageState(storyRun, 2, () => 0.5);
  assert.ok(Engine.getActiveHangoutBuff(storyRun, 2), 'Active on Stage 2');
  const rc2 = Engine.generateRoundConfig(2, storyRun, () => 0.5);
  assert.ok(Engine.computeClockSpeed(rc2, 0.5, storyRun, null) > 1.1, 'Rokka nitro demerit speeds up Stage 2 clock');
  storyRun.stageHitScores = [500];
  assert.equal(Engine.completeCurrentStage(storyRun, storyMeta).ok, true);
  assert.equal(storyRun.hangoutBuff, null, 'Hangout buff expires cleanly once Stage 2 is cleared');

  // 5) Ura Stage 10 3-Way Statistical Endings (Good + Romance Partner vs Bad Early vs Bad Late)
  const uraEarlyRun = Engine.createNewRun(storyMeta, { consumeDeck: false, mode: 'ura' });
  uraEarlyRun.everUsedCard = true;
  uraEarlyRun.stats = { attempts: 12, timedStops: 12, totalAbsError: 1.44, totalSignedDelta: -1.32, justCount: 2 };
  const endEarly = Engine.determineUraEnding(uraEarlyRun, storyMeta);
  assert.equal(endEarly.endingId, 'bad_early', 'Early stop tendency -> protagonist dies, watch seeks new host');

  const uraLateRun = Engine.createNewRun(storyMeta, { consumeDeck: false, mode: 'ura' });
  uraLateRun.everUsedCard = true;
  uraLateRun.stats = { attempts: 12, timedStops: 12, totalAbsError: 1.44, totalSignedDelta: 1.56, justCount: 3 };
  const endLate = Engine.determineUraEnding(uraLateRun, storyMeta);
  assert.equal(endLate.endingId, 'bad_late', 'Late stop tendency -> hollow watch polisher ending');

  const uraGoodRun = Engine.createNewRun(storyMeta, { consumeDeck: false, mode: 'ura' });
  uraGoodRun.everUsedCard = true;
  uraGoodRun.visitedChars = { natsume: 1, rokka: 2, shion: 3 };
  uraGoodRun.stats = { attempts: 14, timedStops: 14, totalAbsError: 0.42, totalSignedDelta: -0.02, justCount: 6 };
  const endGoodTop = Engine.determineUraEnding(uraGoodRun, storyMeta);
  assert.equal(endGoodTop.endingId, 'good', 'JUST >= 5 & avgAbsError <= 0.065 -> Good Ending');
  assert.equal(endGoodTop.partnerId, 'shion', 'Defaults to highest-bonded unlocked heroine');
  const endGoodChoice = Engine.determineUraEnding(uraGoodRun, storyMeta, 'natsume');
  assert.equal(endGoodChoice.partnerId, 'natsume', 'Honors player romance partner choice on Good Ending');
});

test('v89: Dynamic intermissions (timing/cards/relationships), Cardless Watch Reconciliation ending, minimal non-explanatory UI, and card pickup-flip focus animation', () => {
  // 1) Dynamic intermission analyzer & branching dialogues (timing: bita/early/late, deck: cardless/forged/archetype, relationships)
  const meta = Engine.createDefaultMeta();
  meta.unlockedMilestones.push('u_secret_bomb_tech', 'u_secret_card_clone');

  // Cardless + Bita profile
  const runBita = Engine.createNewRun(meta, { consumeDeck: false });
  runBita.stats = {
    attempts: 3,
    totalAbsError: 0.03,
    totalSignedDelta: 0.0,
    timedStops: 3,
    stageJustCount: 2,
    stageTimedStops: 3,
    stageSignedDeltaSum: 0.0,
    stageAbsErrorSum: 0.03,
    justCount: 2,
  };
  assert.equal(Engine.analyzeRunTimingProfile(runBita).profile, 'bita');
  assert.equal(Engine.analyzeRunCardProfile(runBita).kind, 'cardless');
  const later = { firstTimeStage: false }; // the first pass of a stage plays its plot scene alone
  const sBita = Engine.buildStageIntermissionScene(runBita, meta, 1, later);
  assert.equal(sBita.timingProfile, 'bita');
  assert.equal(sBita.deckProfile, 'cardless');
  assert.ok(sBita.lines.some((l) => l.text.includes('鳥肌')), 'Watch reacts to Bita stop');
  const sBare = Engine.buildStageIntermissionScene(Engine.createNewRun(meta, { consumeDeck: false }), meta, 2, later);
  assert.ok(sBare.lines.some((l) => l.text.includes('素手')), 'Watch reacts to cardless run');

  // Early + Risk archetype profile
  const runEarly = Engine.createNewRun(meta, { consumeDeck: false });
  runEarly.parts = { eco_blind_master: 1 };
  runEarly.stats = {
    attempts: 3,
    totalAbsError: 0.45,
    totalSignedDelta: -0.45,
    timedStops: 3,
    stageJustCount: 0,
    stageTimedStops: 3,
    stageSignedDeltaSum: -0.45,
    stageAbsErrorSum: 0.45,
    justCount: 0,
  };
  assert.equal(Engine.analyzeRunTimingProfile(runEarly).profile, 'early');
  assert.equal(Engine.analyzeRunCardProfile(runEarly).kind, 'risk');
  const sEarly = Engine.buildStageIntermissionScene(runEarly, meta, 3, later);
  assert.ok(sEarly.lines.some((l) => l.text.includes('前のめり')), 'Watch reacts to early stop');

  // Late + Forged chimera card profile
  meta.recyclePoints = 500;
  meta.cloneCompany.research.forger = 1;
  meta.cloneCompany.forgerRevealed = true;
  meta.clonedStock.ast_magnet = 2;
  meta.clonedStock.mod_half_flash = 2;
  const forgedRes = Engine.forgeChimeraCard(meta, ['ast_magnet', 'mod_half_flash']);
  assert.equal(forgedRes.ok, true);
  const runLateForged = Engine.createNewRun(meta, { consumeDeck: false });
  Engine.applyStageChoice(runLateForged, forgedRes.card.id, { forceIgnoreSlots: true });
  runLateForged.stats = {
    attempts: 3,
    totalAbsError: 0.48,
    totalSignedDelta: 0.48,
    timedStops: 3,
    stageJustCount: 0,
    stageTimedStops: 3,
    stageSignedDeltaSum: 0.48,
    stageAbsErrorSum: 0.48,
    justCount: 0,
  };
  assert.equal(Engine.analyzeRunTimingProfile(runLateForged).profile, 'late');
  assert.equal(Engine.analyzeRunCardProfile(runLateForged).kind, 'forged');
  meta.story.hangoutPlot = { natsume: 3, rokka: 3, shion: 3 }; // plot scenes already played
  const visitNatsumeFirst = Engine.applyHangoutVisit(runLateForged, meta, 'natsume');
  assert.equal(visitNatsumeFirst.ok, true);
  assert.ok(visitNatsumeFirst.lines.some((l) => l.text.includes('遅れ気味')), 'Natsume notices late stop');
  const visitNatsumeAgain = Engine.applyHangoutVisit(runLateForged, meta, 'natsume');
  assert.ok(visitNatsumeAgain.lines.some((l) => l.text.includes('縫い合わせた')), 'Natsume notices forged card');

  // Visiting Rokka right after Natsume triggers inter-character crossover line!
  const visitRokkaAfter = Engine.applyHangoutVisit(runLateForged, meta, 'rokka');
  assert.equal(visitRokkaAfter.ok, true);
  assert.equal(visitRokkaAfter.relationKey, 'after_natsume');
  assert.ok(visitRokkaAfter.lines.some((l) => l.text.includes('ナツメのとこで油売ってきた')), 'Rokka reacts to prior Natsume visit');

  // Locked characters remain strictly unvisitable
  const lockedMeta = Engine.createDefaultMeta();
  const lockedRun = Engine.createNewRun(lockedMeta, { consumeDeck: false });
  assert.equal(Engine.applyHangoutVisit(lockedRun, lockedMeta, 'rokka').reason, 'char_locked');
  assert.equal(Engine.applyHangoutVisit(lockedRun, lockedMeta, 'shion').reason, 'char_locked');

  // 2) Cardless Reconciliation Ending + discardRunCard for Forced Shateki
  const cardlessUra = Engine.createNewRun(meta, { consumeDeck: false, mode: 'ura' });
  assert.equal(Engine.isCardlessClear(cardlessUra), true);
  // Accidentally hit a merit card in Forced Shateki, then discard it before playing next stage
  Engine.awardInstantRunCard(cardlessUra, 'ast_magnet');
  assert.equal(Engine.isCardlessClear(cardlessUra), false);
  assert.equal(Engine.discardRunCard(cardlessUra, 'ast_magnet').ok, true);
  assert.equal(Engine.isCardlessClear(cardlessUra), true, 'Discarding stray Forced Shateki card before stopping preserves cardless run');
  const recEnd = Engine.determineUraEnding(cardlessUra, meta);
  assert.equal(recEnd.endingId, 'reconcile');
  assert.equal(recEnd.title, '時計との和解');

  // Playing even 1 stopwatch attempt with an equipped card marks everUsedCard = true -> no reconcile ending
  const usedCardRun = Engine.createNewRun(meta, { consumeDeck: false, mode: 'ura' });
  Engine.applyStageChoice(usedCardRun, 'ast_magnet', { forceIgnoreSlots: true });
  const rc1 = Engine.generateRoundConfig(1, usedCardRun, () => 0.5);
  const hit1 = Engine.evaluateAttempt({ rawElapsed: rc1.target + 0.12, roundConfig: rc1, run: usedCardRun });
  Engine.applyStageAttempt(usedCardRun, hit1, meta);
  Engine.discardRunCard(usedCardRun, 'ast_magnet');
  assert.equal(Engine.isCardlessClear(usedCardRun), false, 'Using a card during play disqualifies reconcile ending');
  assert.notEqual(Engine.determineUraEnding(usedCardRun, meta).endingId, 'reconcile');

  // 3) Explanatory story/UI annotations trimmed & card pickup-flip focus animations wired
  const dataJs = fs.readFileSync(path.join(ROOT, 'js/data.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const shatekiJs = fs.readFileSync(path.join(ROOT, 'js/shateki.js'), 'utf8');

  assert.equal(dataJs.includes('竜頭（ボタン）'), false);
  assert.equal(dataJs.includes('金貨（PT）'), false);
  assert.equal(dataJs.includes('『宝石（ジェム）』'), false);
  assert.equal(dataJs.includes('“装飾品（ジェム）”'), false);
  assert.equal(shatekiJs.includes('在庫 +1'), false);
  assert.equal(appJs.includes('GET（在庫×'), false);
  assert.equal(appJs.includes('🎁 時計からの段階報酬：'), false);
  assert.equal(appJs.includes('rewEl.style.display = \'none\';'), true, 'Story reward pill kept hidden');
  assert.equal(css.includes('@keyframes cardPickupLiftToFocus'), true);
  assert.equal(css.includes('@keyframes cardPickupTurn3D'), true);
  assert.equal(css.includes('.is-card-picked-up'), true);
  assert.equal(appJs.includes('--pickup-x:') && appJs.includes('is-card-picked-up'), true);
  assert.equal(/css\/style\.css\?v=\d+/.test(html) && /js\/app\.js\?v=\d+/.test(html), true);
});

test('v90: supple GPU paper-peel card motion, title event ON/OFF toggle blocking buffs, and 8 event/story trophies', () => {
  // 1) Title Event ON/OFF toggle persistence & run snapshot
  const meta = Engine.createDefaultMeta();
  assert.equal(Engine.areStoryEventsEnabled(meta), true, 'Story events default to ON');
  const runOn = Engine.createNewRun(meta, { consumeDeck: false });
  assert.equal(runOn.eventsEnabled, true);

  assert.equal(Engine.setStoryEventsEnabled(meta, false), false);
  assert.equal(Engine.areStoryEventsEnabled(meta), false);
  const saveCode = Engine.exportSaveCode(meta);
  const loaded = Engine.importSaveCode(saveCode);
  assert.equal(loaded.ok, true);
  assert.equal(Engine.areStoryEventsEnabled(loaded.meta), false, 'eventsEnabled=false persists across save/load');

  const runOff = Engine.createNewRun(meta, { consumeDeck: false });
  assert.equal(runOff.eventsEnabled, false);

  // 2) Strict No-Buff Enforcement when events are OFF
  const blockedVisit = Engine.applyHangoutVisit(runOff, meta, 'natsume', () => 0.1);
  assert.equal(blockedVisit.ok, false);
  assert.equal(blockedVisit.reason, 'events_disabled');
  assert.equal(meta.story.affection.natsume, 0, 'Affection does not increment while events are OFF');
  assert.equal(runOff.hangoutBuff, null);

  // Even if a hangoutBuff somehow existed on runOff, getActiveHangoutBuff MUST return null!
  runOff.hangoutBuff = { id: 'fake', activeForStage: 1, scoreMult: 1.5 };
  assert.equal(Engine.getActiveHangoutBuff(runOff, 1), null, 'getActiveHangoutBuff ignores buffs when eventsEnabled is false');

  // Re-enable events and verify hangout works & unlocks first-hangout trophy immediately
  Engine.setStoryEventsEnabled(meta, true);
  const runOn2 = Engine.createNewRun(meta, { consumeDeck: false });
  const visit1 = Engine.applyHangoutVisit(runOn2, meta, 'natsume', () => 0.1);
  assert.equal(visit1.ok, true);
  assert.ok(Engine.getActiveHangoutBuff(runOn2, 2), 'Buff activates normally when events are ON');
  assert.ok(meta.unlockedMilestones.includes('u_event_first_hangout'), 'First hangout trophy unlocks immediately');
  assert.ok(meta.freeTickets >= 1 && (meta.stock.mod_heartbeat_1s || 0) >= 1, 'First hangout trophy grants ticket + card');

  // 3) Remaining Event / Story Trophies unlock cleanly & respect secret gating
  const tMeta = Engine.createDefaultMeta();
  const visibleLocked = Engine.getVisibleMilestones(tMeta).map((m) => m.id);
  assert.equal(visibleLocked.includes('u_event_first_hangout'), true, 'Public event trophy is visible');
  assert.equal(visibleLocked.includes('u_event_bond_partner'), true, 'Public bond trophy is visible');
  assert.equal(visibleLocked.includes('u_event_normal_finale'), true, 'Public finale trophy is visible');
  assert.equal(visibleLocked.includes('u_event_three_shops'), false, 'Secret three-shops trophy hidden');
  assert.equal(visibleLocked.includes('u_event_reconcile_end'), false, 'Secret reconcile trophy hidden');
  assert.equal(visibleLocked.includes('u_event_good_end'), false, 'Secret good-end trophy hidden');
  assert.equal(visibleLocked.includes('u_event_romance_epilogue'), false, 'Secret romance trophy hidden');
  assert.equal(visibleLocked.includes('u_event_all_endings'), false, 'Secret all-endings trophy hidden');

  tMeta.uraUnlocked = true;
  tMeta.story.affection = { natsume: 3, rokka: 2, shion: 2 };
  tMeta.story.seenNormalStages['10'] = true;
  tMeta.story.seenEndings = {
    reconcile: true,
    good: true,
    bad_early: true,
    good_natsume: true,
  };
  Engine.evaluateUnlocks(null, tMeta);
  const expectedTrophies = [
    'u_event_first_hangout',
    'u_event_bond_partner',
    'u_event_normal_finale',
    'u_event_three_shops',
    'u_event_reconcile_end',
    'u_event_good_end',
    'u_event_romance_epilogue',
    'u_event_all_endings',
  ];
  for (const tid of expectedTrophies) {
    assert.ok(tMeta.unlockedMilestones.includes(tid), `Expected event trophy ${tid} to unlock`);
  }
  assert.ok(tMeta.unlockedParts.includes('ast_zero_miracle'));
  assert.ok(tMeta.unlockedParts.includes('eco_discount'));
  assert.ok(tMeta.unlockedParts.includes('eco_chronos_ledger'));
  assert.ok((tMeta.charmBox || []).length >= 4, 'Event trophies grant crown cap charms');

  // 4) HTML/CSS/JS checks: Event toggle + GPU-only supple paper-peel animations (zero filter/drop-shadow in keyframes)
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');

  assert.equal(html.includes('id="btn-title-events-toggle"'), true);
  assert.equal(/css\/style\.css\?v=\d+/.test(html) && /js\/app\.js\?v=\d+/.test(html), true);
  assert.equal(css.includes('.card-paper-bend'), true);
  assert.equal(css.includes('@keyframes cardPaperCreaseSweep'), true);
  assert.equal(css.includes('@keyframes cardPaperFlipToBack'), true);
  assert.equal(css.includes('@keyframes cardPaperFlipToFront'), true);
  assert.equal(css.includes('@keyframes cardDealPaperTurn'), true);
  assert.equal(appJs.includes('card-paper-bend') && appJs.includes('is-peeling-to-back') && appJs.includes('is-peeling-to-front'), true);

  for (const kfName of ['cardPickupTurn3D', 'cardFlipPop', 'cardPaperFlipToBack', 'cardPaperFlipToFront', 'cardDealPaperTurn', 'cardPickupLiftToFocus']) {
    const startIdx = css.indexOf(`@keyframes ${kfName}`);
    assert.ok(startIdx >= 0, `Missing @keyframes ${kfName}`);
    const nextIdx = css.indexOf('\n@keyframes ', startIdx + 10);
    const blockEnd = nextIdx > 0 ? nextIdx : startIdx + 1600;
    const kfSlice = css.slice(startIdx, Math.min(blockEnd, css.indexOf('\n}\n', startIdx) + 2));
    assert.equal(kfSlice.includes('drop-shadow('), false, `${kfName} must not animate drop-shadow()`);
    assert.equal(kfSlice.includes('filter:'), false, `${kfName} must not animate filter:`);
  }
});

test('v91: Shateki unlock episode explains card mechanics, tsundere Natsume opens gallery, and shop gates cleanly until unlocked', () => {
  // 1) Shop unlock gating & save/load persistence
  const fresh = Engine.createDefaultMeta();
  assert.equal(Engine.isShatekiShopUnlocked(fresh), false, 'Fresh save locks Shateki shop until Stage 1 clear');
  assert.equal(fresh.story.seenShatekiUnlock, false);

  fresh.bestStreak = 1;
  Engine.evaluateUnlocks(null, fresh);
  assert.ok(fresh.unlockedMilestones.includes('u_streak_1'));
  assert.equal(Engine.isShatekiShopUnlocked(fresh), true, 'Stage 1 clear unlocks Shateki shop');

  // Existing saves with PT / balls / hits remain unlocked
  const richSave = Engine.createDefaultMeta();
  richSave.points = 60;
  assert.equal(Engine.isShatekiShopUnlocked(richSave), true);

  fresh.story.seenShatekiUnlock = true;
  const loaded = Engine.importSaveCode(Engine.exportSaveCode(fresh));
  assert.equal(loaded.ok, true);
  assert.equal(loaded.meta.story.seenShatekiUnlock, true, 'seenShatekiUnlock persists across save/load');

  // 2) Unlock story episode explains WHY cards strengthen the watch & tsundere Natsume opens gallery
  const su = Data.STORY_SCENES.shatekiUnlock;
  assert.ok(su && Array.isArray(su.lines) && su.lines.length >= 10);
  const suText = su.lines.map((l) => l.text).join('\n');
  assert.ok(suText.includes('刻銘札'), 'Episode explains etched punch-cards (刻銘札)');
  assert.ok(suText.includes('オルゴール') && suText.includes('歯車'), 'Episode explains music-box gear rewriting');
  assert.ok(suText.includes('射的') && suText.includes('アンタのためじゃない'), 'Tsundere Natsume opens shooting gallery with classic excuse');

  // 3) Natsume rewritten consistently as tsundere across bio, hangouts, variants, and epilogue
  assert.ok(Data.STORY_CHARACTERS.natsume.bio.includes('ツンデレ'));
  const natsumeText = JSON.stringify({
    hangouts: Data.STORY_SCENES.hangouts.natsume,
    variants: Data.INTERMISSION_VARIANTS.hangouts.natsume,
    epilogue: Data.STORY_SCENES.endings.good.epilogues.natsume,
  });
  assert.equal(natsumeText.includes('いらっしゃい！ 一息ついていきませんか'), false, 'Legacy polite line removed');
  assert.equal(natsumeText.includes('待ってましたよ！'), false, 'Legacy polite line removed');
  assert.ok(natsumeText.includes('べ、別に'), 'Tsundere tone present across Natsume scripts');

  // 4) UI gating & cache-buster v91
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  assert.equal(/css\/style\.css\?v=\d+/.test(html) && /js\/app\.js\?v=\d+/.test(html), true);
  assert.equal(css.includes('.title-sub-cta-row.is-single'), true);
  assert.equal(appJs.includes('isShatekiShopUnlocked') && appJs.includes('shatekiUnlock'), true);
  assert.equal(Data.UNLOCK_MILESTONES.find((m) => m.id === 'u_streak_1').rewardText.includes('射的場解放'), true);
});

test('v92: 850+ multi-factor non-repeating story & commentary catalog (0 repeats across 10 full 9-stage runs!) + comprehensive Japanese copy fixes', () => {
  const cat = Data.STORY_EVENT_CATALOG;
  assert.ok(cat, 'STORY_EVENT_CATALOG loaded');

  // 1) Validate every single block ID is unique and every speaker/portrait expression is valid!
  const allIds = new Set();
  const validChars = Data.STORY_CHARACTERS;
  const checkPool = (pool, label) => {
    assert.ok(Array.isArray(pool) && pool.length > 0, `${label} pool exists`);
    for (const blk of pool) {
      assert.ok(blk.id && typeof blk.id === 'string', `${label} block has id`);
      assert.equal(allIds.has(blk.id), false, `Duplicate story event block id: ${blk.id}`);
      allIds.add(blk.id);
      assert.ok(Array.isArray(blk.lines) && blk.lines.length > 0, `Block ${blk.id} has lines`);
      for (const ln of blk.lines) {
        assert.ok(typeof ln.text === 'string' && ln.text.length > 3, `Block ${blk.id} line has text`);
        const charKey = ln.portraitChar || (ln.speaker === 'narrator' ? 'jin' : ln.speaker);
        const cDef = validChars[charKey];
        assert.ok(cDef, `Block ${blk.id} references unknown character ${charKey}`);
        assert.ok(
          cDef.portraits && (cDef.portraits[ln.expr || 'normal'] || cDef.portraits.normal),
          `Block ${blk.id} has valid portrait expr ${ln.expr} for ${charKey}`
        );
      }
    }
  };

  checkPool(cat.watchStageEpisodes, 'watchStageEpisodes');
  checkPool(cat.watchPlayingBlocks, 'watchPlayingBlocks');
  checkPool(cat.watchDeckBlocks, 'watchDeckBlocks');
  for (const cid of ['natsume', 'rokka', 'shion']) {
    const hp = cat.heroines[cid];
    assert.ok(hp, `Heroine pool ${cid} exists`);
    checkPool(hp.openers, `${cid}.openers`);
    checkPool(hp.episodes, `${cid}.episodes`);
    checkPool(hp.playing, `${cid}.playing`);
    checkPool(hp.decks, `${cid}.decks`);
    checkPool(hp.closings, `${cid}.closings`);
  }
  assert.ok(allIds.size >= 850, `Expected >=850 unique event blocks, got ${allIds.size}`);

  // 2) Every single one of the 46 canonical cards has a dedicated Watch card commentary block!
  const coveredCardIds = new Set();
  for (const blk of cat.watchDeckBlocks) {
    for (const pid of blk.partIds || []) coveredCardIds.add(pid);
  }
  for (const part of Data.PARTS) {
    assert.equal(coveredCardIds.has(part.id), true, `Watch has dedicated reaction for card ${part.id} (${part.name})`);
  }

  // 3) Context analyzer resolves time-of-day, season, playing tags, deck tags, and progression tags
  const ctxMeta = Engine.createDefaultMeta();
  ctxMeta.totalRuns = 12;
  ctxMeta.points = 1500;
  const ctxRun = Engine.createNewRun(ctxMeta, { consumeDeck: false });
  ctxRun.lives = 1;
  ctxRun.parts = { mod_analog_hand: 1 };
  const ctxCheck = Engine.analyzeStoryContext(ctxRun, ctxMeta, {
    now: new Date(2026, 0, 15, 2, 30, 0), // Jan 15, 02:30 AM -> winter + late_night
    stageNum: 8,
  });
  assert.equal(ctxCheck.season, 'winter');
  assert.equal(ctxCheck.timeOfDay, 'late_night');
  assert.equal(ctxCheck.stageBand, 'late');
  assert.equal(ctxCheck.playTags.has('clutch_life'), true);
  assert.equal(ctxCheck.deckTags.has('hasUr'), true);
  assert.equal(ctxCheck.progressTags.has('veteran'), true);
  assert.equal(ctxCheck.progressTags.has('wealthy'), true);

  // 4) 10 Consecutive Full 9-Stage Playthroughs in a SINGLE sitting (same winter night hour!) -> ZERO duplicate stage episodes AND ZERO duplicate heroine episodes!
  let seed = 20261223;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const simMeta = Engine.createDefaultMeta();
  simMeta.unlockedMilestones.push('u_secret_bomb_tech', 'u_secret_card_clone');
  const fixedNow = new Date(2026, 11, 23, 22, 15, 0); // Fixed Dec 23 22:15 (winter + night)
  const seenStageEpisodesAcross10Runs = new Set();
  const seenHeroineEpisodesAcross10Runs = new Set();
  const heroineOrder = ['natsume', 'rokka', 'shion'];

  for (let runIdx = 0; runIdx < 10; runIdx++) {
    simMeta.totalRuns = runIdx;
    const simRun = Engine.createNewRun(simMeta, { consumeDeck: false });
    // Equip a rotating card each run to exercise card-specific callouts too
    const cardPick = Data.PARTS[(runIdx * 4) % Data.PARTS.length];
    Engine.applyStageChoice(simRun, cardPick.id, { forceIgnoreSlots: true });

    const intraRunStageEpisodes = new Set();
    const intraRunHeroineEpisodes = new Set();

    for (let st = 1; st <= 9; st++) {
      simRun.round = st;
      simRun.stats.stageTimedStops = 3;
      simRun.stats.stageJustCount = st % 3 === 0 ? 2 : 0;
      simRun.stats.stageSignedDeltaSum = st % 3 === 1 ? -0.24 : 0.24;
      simRun.stats.stageAbsErrorSum = st % 3 === 0 ? 0.02 : 0.24;

      const wasSeen = Boolean(simMeta.story.seenNormalStages[String(st)]);
      Engine.claimStageStoryReward(simRun, simMeta, st);
      const scene = Engine.buildStageIntermissionScene(simRun, simMeta, st, {
        firstTimeStage: !wasSeen,
        now: fixedNow,
        rng,
      });
      assert.ok(scene && scene.episodeId, `Run ${runIdx + 1} Stage ${st} produced episodeId`);
      assert.equal(
        intraRunStageEpisodes.has(scene.episodeId),
        false,
        `Intra-run duplicate stage episode ${scene.episodeId} on run ${runIdx + 1}`
      );
      assert.equal(
        seenStageEpisodesAcross10Runs.has(scene.episodeId),
        false,
        `Cross-run duplicate stage episode ${scene.episodeId} within 10 full runs (run ${runIdx + 1}, stage ${st})`
      );
      intraRunStageEpisodes.add(scene.episodeId);
      seenStageEpisodesAcross10Runs.add(scene.episodeId);

      // Visit a heroine every single intermission (90 visits across 10 runs!)
      const charId = heroineOrder[(runIdx + st) % heroineOrder.length];
      const visit = Engine.applyHangoutVisit(simRun, simMeta, charId, rng, { now: fixedNow });
      assert.equal(visit.ok, true);
      assert.ok(visit.episodeId, `Visit to ${charId} produced episodeId`);
      assert.equal(
        intraRunHeroineEpisodes.has(visit.episodeId),
        false,
        `Intra-run duplicate heroine episode ${visit.episodeId}`
      );
      assert.equal(
        seenHeroineEpisodesAcross10Runs.has(visit.episodeId),
        false,
        `Cross-run duplicate heroine episode ${visit.episodeId} within 10 full runs (90 visits)`
      );
      intraRunHeroineEpisodes.add(visit.episodeId);
      seenHeroineEpisodesAcross10Runs.add(visit.episodeId);
    }
  }
  assert.equal(seenStageEpisodesAcross10Runs.size, 90, 'All 90 stage intermissions across 10 full runs were 100% unique');
  assert.equal(seenHeroineEpisodesAcross10Runs.size, 90, 'All 90 heroine visits across 10 full runs were 100% unique');

  // Even visiting ONLY Natsume 90 consecutive times across 10 full runs produces 90 unique Natsume episodes!
  const natsumeOnlyMeta = Engine.createDefaultMeta();
  const natsumeEpisodesSeen = new Set();
  for (let r = 0; r < 10; r++) {
    const nr = Engine.createNewRun(natsumeOnlyMeta, { consumeDeck: false });
    for (let st = 1; st <= 9; st++) {
      nr.round = st;
      const v = Engine.applyHangoutVisit(nr, natsumeOnlyMeta, 'natsume', rng, { now: fixedNow });
      assert.equal(v.ok, true);
      assert.equal(natsumeEpisodesSeen.has(v.episodeId), false, `Natsume-only 90 visits repeated ${v.episodeId} at visit ${natsumeEpisodesSeen.size + 1}`);
      natsumeEpisodesSeen.add(v.episodeId);
    }
  }
  assert.equal(natsumeEpisodesSeen.size, 90, 'Even 90 solo Natsume visits across 10 runs never repeat an episode');

  // Save/load preserves recentEventIds history
  const savedHistory = Engine.importSaveCode(Engine.exportSaveCode(simMeta));
  assert.equal(savedHistory.ok, true);
  assert.ok(savedHistory.meta.story.recentEventIds.length >= 200, 'recentEventIds persists across save/load');

  // 5) Japanese copy & typo regression guards across all runtime files
  const dataJs = fs.readFileSync(path.join(ROOT, 'js/data.js'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const engineJs = fs.readFileSync(path.join(ROOT, 'js/engine.js'), 'utf8');
  const shatekiJs = fs.readFileSync(path.join(ROOT, 'js/shateki.js'), 'utf8');
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

  assert.equal(dataJs.includes('図面が掘られた'), false, 'Fixed 掘られた -> 彫られた');
  assert.equal(dataJs.includes('影のスポンサー'), false, 'Fixed 影のスポンサー -> 陰のスポンサー');
  assert.equal(dataJs.includes('銘工の'), false, 'Fixed 銘工 -> 名工');
  assert.equal(dataJs.includes('文字盤に可動'), false, 'Fixed unnatural 可動 usage');
  assert.equal(dataJs.includes('細目盛が可動'), false, 'Fixed unnatural 細目盛が可動');
  assert.equal(appJs.includes('時間廃棄'), false, 'Fixed unnatural 時間廃棄');
  assert.equal(appJs.includes('が先決'), false, 'Fixed unnatural が先決');
  assert.equal(engineJs.includes('今ランで使用済み'), false, 'Fixed slang 今ラン');
  assert.equal(engineJs.includes('リサイクルPT不足'), false, 'Unified RP不足 wording');
  assert.equal(engineJs.includes('覗き×'), false, 'Unified チラ見 wording');
  assert.equal(shatekiJs.includes('ランダム性能ロール'), false, 'Fixed English slang ロール -> 付与');
  assert.equal(html.includes('復元・引き継ぐ'), false, 'Fixed grammar mismatch 復元・引き継ぐ -> 復元・引き継ぎ');
  assert.equal(/js\/story_events\.js\?v=\d+/.test(html) && /js\/app\.js\?v=\d+/.test(html), true);
});

test('v93: clock never drops time — long frames, rewinds and skill expiry integrate exactly', () => {
  const run = Engine.createNewRun();
  const rc = { round: 1, target: 3.0, baseSpeed: 1.0, speedMode: 'constant' };

  // One 300ms hitch equals the same span in 60fps frames (previously clamped to 50ms)
  assert.ok(Math.abs(Engine.advanceClock(rc, 1.0, run, {}, 0.3) - 1.3) < 1e-9);

  // A press that landed before the last rendered frame rewinds to the press
  assert.ok(Math.abs(Engine.advanceClock(rc, 3.01, run, {}, -0.01) - 3.0) < 1e-9);

  // Slow-mo (x0.35) that runs out in the middle of a hitch only slows its own share
  const fx = { slowmoRemaining: 0.1, peekRemaining: 0.5 };
  const t = Engine.advanceClock(rc, 0, run, fx, 0.4);
  assert.ok(Math.abs(t - (0.1 * 0.35 + 0.3)) < 0.008, `got ${t}`);
  assert.equal(fx.slowmoRemaining, 0);
  assert.ok(Math.abs(fx.peekRemaining - 0.1) < 1e-9);

  // Variable-speed trials give the same answer at any frame rate, well inside the ±5ms JUST window
  for (const trial of [
    { ...rc, speedMode: 'wave', waveAmp: 0.35 },
    { ...rc, speedMode: 'ramp', speedStart: 0.7, speedEnd: 1.4 },
  ]) {
    const at = (fps) => {
      let e = 0;
      for (let i = 0; i < 3 * fps; i++) e = Engine.advanceClock(trial, e, run, {}, 1 / fps);
      return e;
    };
    assert.ok(Math.abs(at(20) - at(144)) < 0.005, `${trial.speedMode}: ${at(20)} vs ${at(144)}`);
  }
});

test('v93: stopwatch uses real input time, effects never step backwards, and the stop moment is wired', () => {
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const fxJs = fs.readFileSync(path.join(ROOT, 'js/effects.js'), 'utf8');
  assert.equal(/Math\.min\(0\.05[^\n]*lastFrameTs/.test(appJs), false, 'stopwatch must not clamp frame time');
  assert.ok(appJs.includes('startStopwatch(e)') && appJs.includes('stopStopwatch(false, e)'));
  assert.ok(appJs.includes("addEventListener('visibilitychange'"));
  assert.ok(fxJs.includes('Math.max(0, (now - this.lastTime) / 1000)'));
  for (const fn of ['revealHiddenHand(res)', 'renderStopGhosts()', 'FX.flash()']) assert.ok(appJs.includes(fn), fn);
});

test('v94 story: plot hangouts play once in order, and talk matches time, bond and unlocks', () => {
  const meta = Engine.createDefaultMeta();
  const run = Engine.createNewRun(meta);
  const plot = Data.STORY_SCENES.hangouts.natsume;
  run.round = 1;
  const v1 = Engine.applyHangoutVisit(run, meta, 'natsume');
  assert.deepEqual(v1.lines, plot[0].lines, 'first visit plays the first plot scene');
  run.round = 2;
  const v2 = Engine.applyHangoutVisit(run, meta, 'natsume');
  assert.ok(!String(v2.episodeId).startsWith('hplot_'), 'the next plot scene waits for its stage');
  run.round = 8;
  assert.deepEqual(Engine.applyHangoutVisit(run, meta, 'natsume').lines, plot[1].lines);
  assert.deepEqual(Engine.applyHangoutVisit(run, meta, 'natsume').lines, plot[2].lines);
  assert.ok(!String(Engine.applyHangoutVisit(run, meta, 'natsume').episodeId).startsWith('hplot_'));

  // Progress survives a reload; an old save that already knows a heroine skips only the introduction.
  assert.equal(Engine.normalizeMeta(JSON.parse(JSON.stringify(meta))).story.hangoutPlot.natsume, 3);
  const old = JSON.parse(JSON.stringify(meta));
  delete old.story.hangoutPlot;
  assert.equal(Engine.normalizeMeta(old).story.hangoutPlot.natsume, 1);
  assert.equal(Engine.normalizeMeta(old).story.hangoutPlot.rokka, 0);

  // Scenes where Jin is losing himself are not followed by jokes about the deck.
  const heavy = Engine.buildStageIntermissionScene(Engine.createNewRun(meta), Engine.createDefaultMeta(), 8, {
    firstTimeStage: true,
  });
  assert.deepEqual(heavy.lines, Data.STORY_SCENES.normalStages[8].lines);

  // Night-only wording never appears without a time condition.
  for (const ep of Data.STORY_EVENT_CATALOG.watchStageEpisodes) {
    const text = ep.lines.map((l) => l.text).join('');
    if (/朧月|今夜|宵の|冴え渡る月/.test(text)) {
      assert.ok(ep.times && !ep.times.includes('daytime'), `${ep.id} needs a night condition`);
    }
  }
  const all = JSON.stringify([Data.STORY_SCENES, Data.STORY_EVENT_CATALOG, Data.HANGOUT_BUFF_POOL]);
  assert.ok(!/コルク|イトケン|骨董品屋/.test(all), 'shooting gallery uses a slingshot; no real-person names');
});

test('v95 talk: every exchange gets an answer, one remark per talk, and no double greeting', () => {
  const cat = Data.STORY_EVENT_CATALOG;
  const answered = (b) => new Set(b.lines.map((l) => l.speaker)).size > 1;
  for (const b of [...cat.watchStageEpisodes, ...cat.watchPlayingBlocks, ...cat.watchDeckBlocks]) {
    assert.ok(answered(b), `${b.id} is a monologue`);
  }
  for (const [cid, h] of Object.entries(cat.heroines)) {
    for (const b of [...h.openers, ...h.episodes]) assert.ok(answered(b) || b.farewell, `${cid} ${b.id} is a monologue`);
    assert.ok(h.episodes.some((b) => b.arrival), `${cid} has an arrival episode`);
  }

  const byId = new Map(Object.values(cat.heroines).flatMap((h) => h.episodes).map((b) => [b.id, b]));
  const meta = Engine.createDebugUnlockedMeta();
  meta.story.hangoutPlot = { natsume: 3, rokka: 3, shion: 3 };
  let seed = 7;
  const rng = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const topics = new Set();
  for (let r = 0; r < 12; r++) {
    const run = Engine.createNewRun(meta, { consumeDeck: false, mode: r % 3 === 2 ? 'ura' : 'normal' });
    Engine.applyStageChoice(run, Data.PARTS[r].id, { forceIgnoreSlots: true });
    for (let st = 1; st <= 9; st++) {
      run.round = st;
      const now = new Date(2026, (r * 3) % 12, 5, [6, 12, 17, 21, 2][st % 5]);
      const scene = Engine.buildStageIntermissionScene(run, meta, st, { rng, now, firstTimeStage: false });
      assert.ok(!(scene.playingBlockId && scene.deckBlockId), 'the watch makes one remark');
      const v = Engine.applyHangoutVisit(run, meta, ['natsume', 'rokka', 'shion'][(r + (st >> 1)) % 3], rng, { now });
      assert.ok(!(v.playingId && v.deckId), 'a heroine makes one remark');
      topics.add(v.playingId ? 'playing' : 'deck');
      const ep = byId.get(v.episodeId);
      assert.equal(Boolean(v.openerId), !ep.arrival, `${v.episodeId}: exactly one greeting`);
      assert.equal(Boolean(v.closingId), !ep.farewell, `${v.episodeId}: exactly one goodbye`);
      assert.ok(v.lines.length <= 10, `${v.episodeId}: ${v.lines.length} lines`);
    }
  }
  assert.equal(topics.size, 2, 'shops talk about both stops and cards');
});

test('v94 balance: six new cards, always-on help and the opening build work as their texts say', () => {
  const rc = (round, target = 3.0) => ({ round, target, baseSpeed: 1.0, speedMode: 'constant' });
  const withParts = (...ids) => {
    const run = Engine.createNewRun();
    for (const id of ids) Engine.applyStageChoice(run, id, { forceIgnoreSlots: true });
    return run;
  };
  const stop = (run, raw, cfg = rc(1)) => Engine.evaluateAttempt({ rawElapsed: raw, roundConfig: cfg, run, rng: () => 0.99 });

  // 号砲の一撃: landing the first stop powers the stage, missing it switches the bonus off
  const salvo = withParts('eco_opening_salvo');
  assert.ok(stop(salvo, 3.08).triggeredParts.includes('eco_opening_salvo'));
  salvo.stageTriesUsed = 2;
  salvo.stageOpeningHit = true;
  assert.ok(stop(salvo, 3.08).triggeredParts.includes('eco_opening_salvo'));
  salvo.stageOpeningHit = false;
  assert.equal(stop(salvo, 3.08).triggeredParts.includes('eco_opening_salvo'), false);
  Engine.initStageState(salvo, 2);
  assert.equal(salvo.stageOpeningHit, null, 'each stage starts fresh');

  // 黎明の王冠: combo starts one step ahead
  const bare = Engine.createNewRun();
  assert.equal(Engine.getNextComboMult(withParts('eco_dawn_crown')), Engine.getNextComboMult(bare) * 2);

  // 匠の連環: grows with consecutive GREAT+ stops
  const chain = withParts('eco_master_chain');
  const first = stop(chain, 3.0).pointsEarned;
  chain.stageFineChain = 4;
  assert.ok(stop(chain, 3.0).pointsEarned > first);

  // 五色の歯車: more colours, more score
  const mono = withParts('eco_rainbow_gear');
  const multi = withParts('eco_rainbow_gear', 'ast_magnet', 'ast_wide_bezel');
  assert.ok(stop(multi, 3.0).pointsEarned > stop(mono, 3.0).pointsEarned);

  // 身軽の心得: loses strength as the slots fill up
  const light = withParts('eco_light_load');
  const heavy = withParts('eco_light_load', 'eco_golden_all');
  assert.ok(Engine.getEffectiveWindows(6, light).early > Engine.getEffectiveWindows(6, withParts('eco_light_load', 'mod_peek_unit', 'ast_magnet', 'mod_whole_sec')).early - 0.02);
  assert.ok(Engine.getRunSlotCapacity(light) - Engine.getRunUsedSlots(light) > Engine.getRunSlotCapacity(heavy) - Engine.getRunUsedSlots(heavy));

  // Card texts always state the passive help they really give
  for (const [id, v] of Object.entries(Data.CARD_PASSIVES)) {
    const part = Data.PARTS.find((p) => p.id === id);
    assert.ok(part, `${id} exists`);
    for (const n of Object.values(v)) {
      assert.ok(part.desc(1).includes(`＋${n}秒`), `${id} desc shows ${n}`);
      assert.ok(part.mainEffect(1).includes(`+${n}s`), `${id} mainEffect shows ${n}`);
    }
  }

  // Quotas never fall, and a bare-handed run keeps the lighter curve
  for (let i = 0; i < 10; i += 1) {
    assert.ok(Data.BARE_HAND_QUOTAS[i] <= Data.STAGE_QUOTAS[i]);
    if (i) assert.ok(Data.STAGE_QUOTAS[i] > Data.STAGE_QUOTAS[i - 1]);
  }
});

test('v94 今日の一刻: same prompt for everyone, one try a day, no double reward, saved with the meta', async () => {
  await import('../js/daily.js');
  const Daily = globalThis.ChronoDaily;

  // Deterministic, always five playable targets, never the same theme on consecutive days
  let prevTheme = null;
  const seen = new Set();
  for (let i = 0; i < 400; i += 1) {
    const key = Daily.dateKey(new Date(2026, 0, 1 + i, 12));
    const c = Daily.getChallenge(key);
    assert.deepEqual(c, Daily.getChallenge(key));
    assert.equal(c.targets.length, 5);
    for (const t of c.targets) assert.ok(t >= 1 && t <= 9, `${key} target ${t}`);
    assert.notEqual(c.theme, prevTheme);
    prevTheme = c.theme;
    seen.add(c.theme);
  }
  assert.equal(seen.size, Daily.THEMES.length);

  const meta = Engine.createDefaultMeta();
  const play = (key, deltas) => deltas.map((d) => Daily.recordStop(meta, key, d)).at(-1);
  const day1 = play('2026-12-28', [0, 0.02, -0.05, 0.1, -0.03]);
  assert.equal(day1.done, true);
  assert.equal(day1.total, 0.2);
  assert.equal(day1.rewardPt, 100);
  assert.equal(Daily.recordStop(meta, '2026-12-28', 0).rewardPt, 0, 'a finished day takes no more stops');
  assert.equal(meta.daily.stops.length, 5);

  // Survives save and load, including a half-finished day
  const loaded = Engine.normalizeMeta(JSON.parse(JSON.stringify(meta)));
  assert.deepEqual(Daily.normalize(loaded.daily), Daily.normalize(meta.daily));

  assert.equal(play('2026-12-29', [0.4, 0.4, 0.4, 0.4, 5]).rewardPt, 50);
  assert.equal(meta.daily.streak, 2);
  assert.equal(meta.daily.stops[4], 1, 'one stop never costs more than a second');
  assert.equal(meta.daily.best, 0.2);
  assert.equal(play('2026-12-27', [0, 0, 0, 0, 0]).rewardPt, 0, 'turning the clock back pays nothing');
  play('2027-01-03', [0, 0, 0, 0, 0]);
  assert.equal(meta.daily.streak, 1, 'a missed day restarts the streak');

  const text = Daily.shareText({ key: '2026-12-28', stops: [0, 0.02, -0.05, 0.2, -0.9], streak: 3 }, 'https://example.com');
  assert.ok(text.includes('今日の一刻 12/28'));
  assert.ok(text.includes('🟨🟩🟦🟪⬛'));
  assert.ok(text.includes('3日連続'));
  assert.ok(text.endsWith('https://example.com'));
  assert.equal(Daily.titleMeta({ daily: { key: '2026-12-28', stops: [0, 0.1] } }, '2026-12-28'), '2/5');
  assert.doesNotThrow(() => Daily.normalize({ key: 5, stops: 'x', best: 'y' }));
});

test('v96 portraits & outfits: all 75 128x128 expression and outfit PNGs exist, resolve by stage/season/time/epilogue/pref, and keep locked characters hidden', () => {
  const chars = Data.STORY_CHARACTERS;
  const expectedOutfits = {
    jin: ['default', 'street', 'summer', 'winter', 'craftsman'],
    natsume: ['default', 'casual', 'summer', 'winter'],
    rokka: ['default', 'casual', 'summer', 'winter'],
    shion: ['default', 'casual', 'summer', 'winter'],
    watch: ['default', 'shattered', 'sealed'],
  };

  const uniquePngPaths = new Set();
  for (const [cid, expected] of Object.entries(expectedOutfits)) {
    const cDef = chars[cid];
    assert.ok(cDef, `Character ${cid} exists`);
    const expCount = cid === 'watch' ? 5 : 8;
    assert.equal(Object.keys(cDef.portraits).length, expCount, `${cid} has ${expCount} expressions`);
    assert.deepEqual(Object.keys(cDef.outfits), expected, `${cid} has expected outfits`);
    for (const src of Object.values(cDef.portraits)) uniquePngPaths.add(src);
    for (const oDef of Object.values(cDef.outfits)) {
      assert.ok(oDef.label && oDef.portraits, `${cid}.${oDef.id} has label and portraits`);
      for (const src of Object.values(oDef.portraits)) uniquePngPaths.add(src);
    }
  }

  // Every single referenced portrait PNG (75 unique files) exists and is a valid 128x128 PNG!
  assert.equal(uniquePngPaths.size, 75, '75 unique 128x128 portrait & outfit PNGs wired');
  for (const rel of uniquePngPaths) {
    const full = path.join(ROOT, rel);
    assert.ok(fs.existsSync(full), `Missing portrait PNG: ${rel}`);
    const buf = fs.readFileSync(full);
    assert.equal(buf.slice(0, 8).toString('hex'), '89504e470d0a1a0a', `${rel} has PNG signature`);
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    assert.equal(width, 128, `${rel} width is 128`);
    assert.equal(height, 128, `${rel} height is 128`);
  }

  // Suit portraits are completely removed per design ('スーツはやりすぎです')
  assert.equal(fs.existsSync(path.join(ROOT, 'assets/pixel/portraits/jin_suit_smirk.png')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'assets/pixel/portraits/jin_suit_bright.png')), false);

  // Hidden-until-unlocked safety for character outfits & Watch spoiler states
  const fresh = Engine.createDefaultMeta();
  assert.equal(Engine.getAvailableCharacterOutfits(fresh, 'rokka').length, 0, 'Locked Rokka outfits hidden');
  assert.equal(Engine.getAvailableCharacterOutfits(fresh, 'shion').length, 0, 'Locked Shion outfits hidden');
  assert.deepEqual(
    Engine.getAvailableCharacterOutfits(fresh, 'watch', { includeAuto: false }).map((o) => o.id),
    ['default'],
    'Watch shattered & sealed states hidden on fresh save'
  );

  // Automatic context outfit resolution (Jin vagrant -> street -> seasonal/craftsman; Heroine seasonal/casual; Ura shattered watch)
  assert.equal(
    Engine.resolveStoryPortrait({ speaker: 'natsume', expr: 'smile' }, { sceneType: 'shop_unlock', season: 'winter' }, fresh).outfitId,
    'default',
    'Shop unlock debut keeps iconic default apron'
  );
  assert.equal(
    Engine.resolveStoryPortrait({ speaker: 'natsume', expr: 'smile' }, { sceneType: 'hangout', season: 'summer', timeOfDay: 'daytime' }, fresh).src,
    'assets/pixel/portraits/natsume_summer_smile.png'
  );
  assert.equal(
    Engine.resolveStoryPortrait({ speaker: 'jin', expr: 'smirk' }, { sceneType: 'intermission', stageNum: 1, season: 'winter' }, fresh).src,
    'assets/pixel/portraits/jin_smirk.png',
    'Jin starts in tattered vagrant rags on Stage 1..3 even in winter'
  );
  assert.equal(
    Engine.resolveStoryPortrait({ speaker: 'jin', expr: 'smirk' }, { sceneType: 'intermission', stageNum: 5, season: 'winter' }, fresh).src,
    'assets/pixel/portraits/jin_street_smirk.png',
    'Jin upgrades to second-hand street coat in Stages 4..6'
  );
  assert.equal(
    Engine.resolveStoryPortrait({ speaker: 'jin', expr: 'smirk' }, { sceneType: 'intermission', stageNum: 8, season: 'winter', timeOfDay: 'night' }, fresh).src,
    'assets/pixel/portraits/jin_winter_smirk.png',
    'Jin wears warm winter coat & scarf in late stages once earning serious Watch gold'
  );
  assert.equal(
    Engine.resolveStoryPortrait({ speaker: 'shion', expr: 'blush' }, { sceneType: 'hangout', season: 'autumn', timeOfDay: 'late_night', bondTier: 'intimate' }, fresh).src,
    'assets/pixel/portraits/shion_casual_blush.png'
  );
  assert.equal(
    Engine.resolveStoryPortrait({ speaker: 'watch', expr: 'normal' }, { sceneType: 'intermission', isUra: true }, fresh).src,
    'assets/pixel/portraits/watch_shattered.png'
  );

  // Manual player outfit preference overrides auto season (while keeping Jin possessed eyes safe!) + persists across save/load
  Engine.setCharacterOutfitPref(fresh, 'jin', 'craftsman');
  Engine.setCharacterOutfitPref(fresh, 'natsume', 'casual');
  assert.equal(
    Engine.resolveStoryPortrait({ speaker: 'jin', expr: 'bright' }, { sceneType: 'intermission', season: 'summer' }, fresh).src,
    'assets/pixel/portraits/jin_craftsman_bright.png'
  );
  assert.equal(
    Engine.resolveStoryPortrait({ speaker: 'jin', expr: 'possessed' }, { sceneType: 'intermission', season: 'summer' }, fresh).src,
    'assets/pixel/portraits/jin_possessed.png',
    'Possessed horror state always preserves cursed eyes'
  );
  assert.equal(
    Engine.resolveStoryPortrait({ speaker: 'natsume', expr: 'pout' }, { sceneType: 'hangout', season: 'winter' }, fresh).src,
    'assets/pixel/portraits/natsume_casual_pout.png'
  );
  const reloaded = Engine.importSaveCode(Engine.exportSaveCode(fresh));
  assert.equal(reloaded.ok, true);
  assert.equal(reloaded.meta.story.outfitPrefs.jin, 'craftsman');
  assert.equal(reloaded.meta.story.outfitPrefs.natsume, 'casual');

  // Good End & Reconcile Epilogues showcase modest decent workwear (craftsman, no suit!) & sealed watch
  const shionEp = Data.STORY_SCENES.endings.good.epilogues.shion.lines;
  assert.equal(Engine.resolveStoryPortrait(shionEp[0]).src, 'assets/pixel/portraits/shion_casual_smile.png');
  assert.equal(Engine.resolveStoryPortrait(shionEp[1]).src, 'assets/pixel/portraits/jin_craftsman_bright.png');
  const recLines = Data.STORY_SCENES.endings.reconcile.lines;
  assert.equal(Engine.resolveStoryPortrait(recLines[3]).src, 'assets/pixel/portraits/watch_sealed.png');
  assert.equal(Engine.resolveStoryPortrait(recLines[4]).src, 'assets/pixel/portraits/jin_craftsman_bright.png');

  // Every single line across STORY_SCENES resolves to an existing portrait PNG on disk
  const collectSceneLines = (node, acc = []) => {
    if (!node || typeof node !== 'object') return acc;
    if (Array.isArray(node)) {
      for (const x of node) collectSceneLines(x, acc);
      return acc;
    }
    if (Array.isArray(node.lines)) acc.push(...node.lines);
    if (Array.isArray(node.baseLines)) acc.push(...node.baseLines);
    for (const [k, v] of Object.entries(node)) {
      if (k !== 'lines' && k !== 'baseLines' && typeof v === 'object') collectSceneLines(v, acc);
    }
    return acc;
  };
  for (const ln of collectSceneLines(Data.STORY_SCENES)) {
    const res = Engine.resolveStoryPortrait(ln);
    assert.ok(fs.existsSync(path.join(ROOT, res.src)), `STORY_SCENES line resolved missing PNG ${res.src}`);
  }
});

test('v97: Heroine hearts reset to 0 on every new run, Love Dynamics boosts heart gains & base score, and 24 Mid-Run Random Events apply varied Merit+Demerit choices', () => {
  const meta = Engine.createDebugUnlockedMeta();
  assert.deepEqual(meta.story.affection, { natsume: 3, rokka: 3, shion: 3 });

  // 1) Starting a new run resets all heroine affection hearts to 0!
  const run1 = Engine.createNewRun(meta);
  assert.deepEqual(meta.story.affection, { natsume: 0, rokka: 0, shion: 0 }, 'Hearts reset to 0 on new run start');
  assert.deepEqual(run1.affection, { natsume: 0, rokka: 0, shion: 0 });

  // Without Love Dynamics, visiting Natsume grants +1 heart
  const vPlain = Engine.applyHangoutVisit(run1, meta, 'natsume', () => 0.1);
  assert.equal(vPlain.ok, true);
  assert.equal(vPlain.affectionGain, 1);
  assert.equal(meta.story.affection.natsume, 1);

  // Starting another new run resets hearts right back to 0!
  const run2 = Engine.createNewRun(meta);
  assert.deepEqual(meta.story.affection, { natsume: 0, rokka: 0, shion: 0 }, 'Hearts reset to 0 again on next run');

  // 2) Equipping Love Dynamics (ラブダイナミクス) boosts heart gains (+1/Lv) AND scales stopwatch base score!
  const ldCard = Data.PART_MAP.eco_love_dynamics;
  assert.ok(ldCard && ldCard.name === 'ラブダイナミクス');
  assert.equal(fs.existsSync(path.join(ROOT, 'assets/pixel/cards/eco_love_dynamics.png')), true);

  const rc = { round: 2, target: 3.0, baseSpeed: 1.0, speedMode: 'constant' };
  const baseNoLove = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc, run: run2, rng: () => 0.5 }).pointsEarned;

  Engine.applyStageChoice(run2, 'eco_love_dynamics', { forceIgnoreSlots: true }); // Lv1 -> +1 extra heart per gain
  Engine.applyStageChoice(run2, 'eco_love_dynamics', { forceIgnoreSlots: true }); // Lv2 -> +2 extra hearts per gain!
  assert.equal(Engine.getLoveDynamicsHeartBonus(run2), 2);

  const vBoosted = Engine.applyHangoutVisit(run2, meta, 'natsume', () => 0.1);
  assert.equal(vBoosted.affectionGain, 3, 'Lv2 Love Dynamics turns +1 visit into +3 hearts!');
  assert.equal(meta.story.affection.natsume, 3);
  assert.equal(Engine.getRunTotalAffection(run2), 3);

  const withLove = Engine.evaluateAttempt({ rawElapsed: 3.0, roundConfig: rc, run: run2, rng: () => 0.5 });
  assert.ok(withLove.triggeredParts.includes('eco_love_dynamics'), 'Love Dynamics triggers during stopwatch scoring');
  assert.ok(withLove.pointsEarned > baseNoLove, `Love Dynamics boosts score (${withLove.pointsEarned} > ${baseNoLove})`);

  // 3) 24 Mid-Run Random Events: non-repeating in run, varied Merit+Demerit choices, synergizes with Love Dynamics, blocked when Events OFF!
  assert.equal(Array.isArray(Data.RANDOM_RUN_EVENTS) && Data.RANDOM_RUN_EVENTS.length >= 24, true, 'At least 24 random events defined');
  const seenIds = new Set();
  const openPool = Data.RANDOM_RUN_EVENTS.filter((ev) => !ev.chainOnly && Engine.isRandomEventEligible(ev, run2, meta));
  for (let i = 0; i < openPool.length; i++) {
    const map = Engine.getIntermissionMap(run2, meta, () => 0.05, { force: true });
    const ev = Engine.leaveIntermissionMap(run2, meta, { eventId: map.spots[0].event.id }).event;
    assert.ok(ev && ev.id && Array.isArray(ev.choices) && ev.choices.length >= 2);
    assert.equal(seenIds.has(ev.id), false, `Random event ${ev.id} never repeats in the same run`);
    seenIds.add(ev.id);
  }
  assert.equal(seenIds.size, openPool.length);

  // Test speed+score Merit/Demerit choice (rev_alley_tinker -> fast_gear: x1.45 score, +20% clock speed for next stage)
  run2.round = 2;
  run2.hangoutBuff = null;
  const chGear = Engine.applyRandomEventChoice(run2, meta, 'rev_alley_tinker', 'fast_gear', () => 0.2);
  assert.equal(chGear.ok, true);
  assert.equal(run2.randomEventBuff.activeForStage, 3);
  Engine.initStageState(run2, 3, () => 0.5);
  const rc3 = Engine.generateRoundConfig(3, run2, () => 0.5);
  assert.ok(Engine.computeClockSpeed(rc3, 0.5, run2, null) >= 1.19, 'Random event demerit accelerates Stage 3 clock');

  // Test heart-granting random event choice (rev_lost_ribbon_cat -> deliver_cat) multiplied by Lv2 Love Dynamics!
  const beforeTotalHearts = Engine.getRunTotalAffection(run2);
  const chCat = Engine.applyRandomEventChoice(run2, meta, 'rev_lost_ribbon_cat', 'deliver_cat', () => 0.2);
  assert.equal(chCat.ok, true);
  assert.equal(
    Engine.getRunTotalAffection(run2) - beforeTotalHearts,
    3 * 3,
    'Delivering cat grants (1 base + 2 Love Dynamics) = +3 hearts to all 3 unlocked heroines!'
  );

  // Test slot expansion + permanent window demerit choice (rev_rune_engraver -> expand_slot)
  const capBefore = Engine.getRunSlotCapacity(run2);
  const winBefore = Engine.getEffectiveWindows(3, run2).early;
  const chSlot = Engine.applyRandomEventChoice(run2, meta, 'rev_rune_engraver', 'expand_slot', () => 0.2);
  assert.equal(chSlot.ok, true);
  assert.equal(Engine.getRunSlotCapacity(run2), capBefore + 1);
  assert.ok(Engine.getEffectiveWindows(3, run2).early < winBefore, 'Permanent -0.02s OK window demerit applied');

  // Strict Event OFF guard: random events neither roll nor apply buffs when events are disabled!
  Engine.setStoryEventsEnabled(meta, false);
  const runOff = Engine.createNewRun(meta);
  assert.equal(Engine.getIntermissionMap(runOff, meta, () => 0.0, { force: true }), null);
  assert.equal(Engine.applyRandomEventChoice(runOff, meta, 'rev_alley_tinker', 'fast_gear').reason, 'events_disabled');
});


const eventEffects = (choice) => [
  choice,
  ...(choice.outcomes || []),
  ...(choice.coinFlip ? [choice.coinFlip.win, choice.coinFlip.lose] : []),
];

test('v98 events: every event has portraits on disk, valid chain links, and texts that state the real numbers', () => {
  const ids = Data.RANDOM_RUN_EVENTS.map((ev) => ev.id);
  assert.equal(new Set(ids).size, ids.length, 'Event ids are unique');
  assert.ok(ids.length >= 65, `65+ events, got ${ids.length}`);
  assert.equal(Object.keys(Data.RANDOM_RUN_EVENT_MAP).length, ids.length);

  const chainTargets = new Set();
  for (const ev of Data.RANDOM_RUN_EVENTS) {
    const npcSrc = ev.npcChar
      ? Engine.resolveStoryPortrait({ speaker: ev.npcChar, expr: ev.npcExpr }).src
      : Data.EVENT_NPCS[ev.npc] && Data.EVENT_NPCS[ev.npc].src;
    assert.ok(npcSrc && fs.existsSync(path.join(ROOT, npcSrc)), `${ev.id} counterpart picture exists (${npcSrc})`);
    const jinExprs = Data.STORY_CHARACTERS.jin.exprLabels;
    assert.ok(jinExprs[ev.jin], `${ev.id} has a Jin expression`);
    assert.ok(ev.choices.length >= 2 && ev.choices.length <= 3, `${ev.id} has 2-3 choices`);

    for (const ch of ev.choices) {
      const tag = `${ev.id}/${ch.id}`;
      for (const eff of eventEffects(ch)) {
        if (eff.jinExpr) assert.ok(jinExprs[eff.jinExpr], `${tag} result expression`);
        if (!ch.noEffect && !ch.outcomes && !ch.coinFlip) assert.ok(ch.resultText, `${tag} shows what came of it`);
        if ((ch.outcomes || ch.coinFlip) && eff !== ch) assert.ok(eff.resultText || ch.resultText, `${tag} shows each outcome`);
        if (eff.chain) {
          assert.ok(Data.RANDOM_RUN_EVENT_MAP[eff.chain], `${tag} -> ${eff.chain} exists`);
          assert.equal(Data.RANDOM_RUN_EVENT_MAP[eff.chain].chainOnly, true);
          chainTargets.add(eff.chain);
        }
        const curse = eff.addCurse || (eff.ptCostOrCurse && eff.ptCostOrCurse.curse);
        if (curse && curse !== 'random') {
          assert.ok(Data.DEMERIT_MAP[curse], `${tag} curse exists`);
          const txt = `${ch.meritText}${ch.demeritText}${eff.demeritText || ''}`;
          assert.ok(txt.includes(Data.DEMERIT_MAP[curse].name), `${tag} names its curse`);
        }

        // The text shown to the player must contain each number that is applied.
        const text = [ch.meritText, ch.demeritText, eff.meritText, eff.demeritText].filter(Boolean).join(' ');
        const own = eff === ch ? text : `${eff.meritText || ''} ${eff.demeritText || ''} ${eff.toast || ''}` + text;
        const pct = (m) => {
          const v = Math.round((m - 1) * 100);
          return `${v > 0 ? '+' : ''}${v}%`;
        };
        for (const mods of [eff.stageBuff, eff.permanentMods, ...(eff.timedMods || [])].filter(Boolean)) {
          for (const k of ['okWindowDelta', 'earlyWindowDelta', 'lateWindowDelta', 'magnetDelta']) {
            if (mods[k]) assert.ok(own.includes(`${mods[k] > 0 ? '+' : ''}${mods[k]}`), `${tag} states ${k} ${mods[k]}`);
          }
          for (const k of ['speedMult', 'quotaMult']) {
            if (mods[k]) assert.ok(own.includes(pct(mods[k])), `${tag} states ${k} ${pct(mods[k])}`);
          }
          if (mods.scoreMult) {
            const m = mods.scoreMult;
            assert.ok(own.includes(`×${m.toFixed(2)}`) || own.includes(`×${m}`) || own.includes(pct(m)), `${tag} states score ×${m}`);
          }
          for (const k of ['baseScoreDelta', 'nearBaseBonus', 'earlyStopBonus', 'lateStopBonus', 'justExtraBase']) {
            if (mods[k]) assert.ok(own.includes(`${mods[k] > 0 ? '+' : ''}${mods[k]}`), `${tag} states ${k} ${mods[k]}`);
          }
          if (mods.forcedBlackoutSec) assert.ok(own.includes(String(mods.forcedBlackoutSec)), `${tag} states blackout`);
        }
        if (eff.ptDelta) assert.ok(own.includes(`+${eff.ptDelta}PT`) || !ch.meritText.includes('PT'), `${tag} states PT gain`);
      }
    }
  }
  const followUps = Data.RANDOM_RUN_EVENTS.filter((ev) => ev.chainOnly).map((ev) => ev.id);
  assert.deepEqual([...chainTargets].sort(), [...followUps].sort(), 'Every follow-up is reachable and every link lands on one');
});

test('v98 events: the 70% rate is unchanged, started chains always go on, and hints appear only while the secret is locked', () => {
  const fresh = Engine.createDefaultMeta();
  const run = Engine.createNewRun(fresh);
  run.round = 3;
  run.mapEventsOffered = true;
  const spotsAt = (r, roll) => {
    r.intermissionMap = null;
    return Engine.getIntermissionMap(r, fresh, () => roll).spots;
  };
  assert.equal(spotsAt(run, 0.7).length, 0, 'A roll of 0.70 is a miss');
  assert.equal(spotsAt(run, 0.69).length, 2, 'A roll of 0.69 is a hit');

  // Hints: locked -> in the pool, unlocked -> gone. Rokka and Shion stay hidden until unlocked.
  const eligible = (m) => new Set(Data.RANDOM_RUN_EVENTS.filter((ev) => Engine.isRandomEventEligible(ev, run, m)).map((ev) => ev.id));
  const hintIds = Data.RANDOM_RUN_EVENTS.filter((ev) => ev.requires && ev.requires.lockedFeature).map((ev) => ev.id);
  assert.equal(hintIds.length, 6);
  const locked = eligible(fresh);
  assert.ok(hintIds.every((id) => locked.has(id)));
  assert.equal(locked.has('rev_rokka_test_shot') || locked.has('rev_shion_contract'), false);
  const debug = Engine.createDebugUnlockedMeta();
  const open = eligible(debug);
  assert.ok(hintIds.every((id) => !open.has(id)));
  assert.ok(open.has('rev_rokka_test_shot') && open.has('rev_shion_contract'));

  // Chain: borrow -> two stages later the collector is on every map, whatever the 70% roll says.
  const r = Engine.createNewRun(fresh);
  r.round = 2;
  r.seenRandomEventIds = ['rev_loan_shark'];
  r.mapEventsOffered = true;
  const res = Engine.applyRandomEventChoice(r, fresh, 'rev_loan_shark', 'borrow');
  assert.equal(res.continues, true);
  assert.ok(res.resultText);
  r.round = 3;
  assert.ok(spotsAt(r, 0.1).every((s) => !s.isChain), 'Not due yet');
  r.round = 4;
  assert.deepEqual(spotsAt(r, 0.9).map((s) => s.event.id), ['rev_loan_collector'], 'A started chain needs no roll; a second event still does');
  assert.equal(spotsAt(r, 0.1)[0].event.id, 'rev_loan_collector');
  Engine.leaveIntermissionMap(r, fresh, { eventId: 'rev_loan_collector' });
  assert.equal(r.pendingEventChains.length, 0);

  // Weighted results: the same choice can go well or badly.
  fresh.points = 0;
  const win = Engine.applyRandomEventChoice(r, fresh, 'rev_loan_collector', 'run_away', () => 0.1);
  assert.equal(win.tone, 'good');
  assert.equal(fresh.points, 60);
  r.lives = 3;
  const lose = Engine.applyRandomEventChoice(r, fresh, 'rev_loan_collector', 'run_away', () => 0.9);
  assert.equal(lose.tone, 'bad');
  assert.equal(r.lives, 2);
  assert.equal(r.demerits.cur_tax_debt, 1);

  // Purifying removes that curse again; with none left it heals.
  fresh.points = 500;
  Engine.applyRandomEventChoice(r, fresh, 'rev_curse_priest', 'purify', () => 0.1);
  assert.equal(r.demerits.cur_tax_debt, undefined);
  Engine.applyRandomEventChoice(r, fresh, 'rev_curse_priest', 'purify', () => 0.1);
  assert.equal(r.lives, 3);

  // Multi-stage effects cover exactly the promised stages.
  const t = Engine.createNewRun(fresh);
  t.round = 1;
  Engine.applyRandomEventChoice(t, fresh, 'rev_oil_seller', 'light_oil');
  const at = (st) => Engine.getCombinedEventStageMods(t, st).scoreMult;
  assert.deepEqual([at(1), at(2), at(3), at(4)], [1, 1.22, 1.22, 1]);

  // Reforging keeps slot cost and level, and never touches cards brought from the title.
  const f = Engine.createNewRun(fresh);
  Engine.applyStageChoice(f, 'ast_wide_bezel');
  Engine.applyStageChoice(f, 'ast_wide_bezel');
  Engine.applyRandomEventChoice(f, fresh, 'rev_card_mender', 'reforge', () => 0.3);
  assert.equal(f.parts.ast_wide_bezel, undefined);
  const [newId] = Object.keys(f.parts);
  assert.equal(Data.PART_MAP[newId].rarity, 'R');
  assert.equal(f.parts[newId], Math.min(2, Data.PART_MAP[newId].maxLv));
  const carried = Engine.createNewRun(fresh);
  carried.parts = { ast_wide_bezel: 1 };
  carried.carriedIn = [{ partId: 'ast_wide_bezel', sleeve: null }];
  Engine.applyRandomEventChoice(carried, fresh, 'rev_card_mender', 'reforge', () => 0.3);
  assert.deepEqual(carried.parts, { ast_wide_bezel: 1 });
  assert.equal(carried.permanentEventMods.baseScoreDelta, 18);
});

test('v98 event cards: one per color, with art, and each does what its text says', () => {
  const cards = Data.PARTS.filter((p) => p.eventCard);
  assert.deepEqual(cards.map((p) => p.archetype).sort(), ['early', 'late', 'mid', 'precision', 'risk']);
  for (const p of cards) assert.ok(fs.existsSync(path.join(ROOT, `assets/pixel/cards/${p.id}.png`)), `${p.id} art exists`);

  const meta = Engine.createDebugUnlockedMeta();
  const newRun = (cardId, lv = 1) => {
    const run = Engine.createNewRun(meta, { consumeDeck: false, mode: 'normal' });
    run.parts = {};
    run.goldParts = {};
    run.goldToggleInstruments = 0;
    run.carriedIn = [];
    run.demerits = {};
    run.round = 2;
    if (cardId) run.parts[cardId] = lv;
    return run;
  };
  const rc = { round: 3, target: 3.0, baseSpeed: 1.0, speedMode: 'constant' };
  const score = (run) => Engine.evaluateAttempt({ rawElapsed: 3.05, roundConfig: rc, run, rng: () => 0.99 });

  // 寄り道の切符: only on the stage right after an event, even when Jin walked away
  const ticket = newRun('eco_detour_ticket');
  assert.equal(score(ticket).triggeredParts.includes('eco_detour_ticket'), false);
  Engine.applyRandomEventChoice(ticket, meta, 'rev_alley_tinker', 'leave');
  ticket.round = 3;
  assert.ok(score(ticket).triggeredParts.includes('eco_detour_ticket'));

  // 追い風の羅針盤 / 厄除けの根付: +30% on the good side, -25% on the bad side
  const tail = newRun('eco_tailwind_compass');
  Engine.applyRandomEventChoice(tail, meta, 'rev_alley_tinker', 'fast_gear');
  const tm = Engine.getCombinedEventStageMods(tail, 3);
  assert.equal(tm.scoreMult, 1.585);
  assert.equal(tm.speedMult, 1.2);
  const ward = newRun('ast_ward_netsuke');
  Engine.applyRandomEventChoice(ward, meta, 'rev_alley_tinker', 'fast_gear');
  const wm = Engine.getCombinedEventStageMods(ward, 3);
  assert.equal(wm.scoreMult, 1.45);
  assert.equal(wm.speedMult, 1.15);

  // 災禍の契約: x1.45 under a drawback or a curse, nothing otherwise
  const pact = newRun('eco_calamity_pact');
  const calm = score(pact);
  assert.equal(calm.triggeredParts.includes('eco_calamity_pact'), false);
  Engine.awardDemeritRunCard(pact, 'cur_shaky_dial');
  const cursed = score(pact);
  assert.ok(cursed.triggeredParts.includes('eco_calamity_pact'));
  assert.ok(Math.abs(cursed.pointsEarned / calm.pointsEarned - 1.45) < 0.03);

  // 語り部の手帳: an event every intermission, +8% per event up to 8
  const tale = newRun('eco_storyteller_note');
  tale.mapEventsOffered = true;
  assert.equal(Engine.getIntermissionMap(tale, meta, () => 0.95).spots.length, 2);
  const base = score(tale).pointsEarned;
  tale.eventsResolved = 20;
  assert.ok(Math.abs(score(tale).pointsEarned / base - 1.64) < 0.03);

  // Events OFF: event cards are never offered in the draft
  const off = newRun(null);
  off.eventsEnabled = false;
  for (let i = 0; i < 60; i++) {
    assert.equal(Engine.rollStageChoices(off, meta, 4).some((c) => c.part.eventCard), false);
  }
});

test('v99: all 44 random-event portraits and 75 character portraits are genuine 128x128 16-bit pixel-art PNGs with 1:1 native CSS frames', () => {
  const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const eventPortraitPaths = [...new Set(Object.values(Data.EVENT_NPCS || {}).map((n) => n && n.src).filter(Boolean))];
  assert.equal(eventPortraitPaths.length, 44, 'All 44 random-event NPC/vignette portraits are covered');

  for (const rel of eventPortraitPaths) {
    const abs = path.join(ROOT, rel);
    assert.equal(fs.existsSync(abs), true, `Missing event portrait: ${rel}`);
    const buf = fs.readFileSync(abs);
    assert.equal(buf.subarray(0, 8).equals(PNG_SIG), true, `Invalid PNG header: ${rel}`);
    assert.equal(buf.readUInt32BE(16), 128, `Width must be 128px: ${rel}`);
    assert.equal(buf.readUInt32BE(20), 128, `Height must be 128px: ${rel}`);
    assert.ok(buf.length >= 20000, `Event portrait ${rel} (${buf.length}B) looks like a low-detail placeholder (<20KB)`);
  }

  const portraitDir = path.join(ROOT, 'assets/pixel/portraits');
  const portraitFiles = fs.readdirSync(portraitDir).filter((f) => f.endsWith('.png'));
  assert.equal(portraitFiles.length, 75, 'All 75 main character expression & outfit portraits exist');
  for (const pf of portraitFiles) {
    const abs = path.join(portraitDir, pf);
    const buf = fs.readFileSync(abs);
    assert.equal(buf.subarray(0, 8).equals(PNG_SIG), true, `Invalid PNG header: ${pf}`);
    assert.equal(buf.readUInt32BE(16), 128, `Width must be 128px: ${pf}`);
    assert.equal(buf.readUInt32BE(20), 128, `Height must be 128px: ${pf}`);
    assert.ok(buf.length >= 10000, `Character portrait ${pf} (${buf.length}B) too small`);
  }

  const css = fs.readFileSync(path.join(ROOT, 'css/style.css'), 'utf8');
  assert.ok(
    /\.story-portrait-box\s*\{[^}]*box-sizing:\s*content-box;[^}]*width:\s*128px;[^}]*height:\s*128px;/s.test(css),
    'Story portrait box renders 128x128 1:1 content-box without border-box row-dropping'
  );
  assert.ok(
    /\.random-event-figure\s*\{[^}]*box-sizing:\s*content-box;[^}]*width:\s*128px;[^}]*height:\s*128px;/s.test(css),
    'Random event figure renders 128x128 1:1 content-box without border-box row-dropping'
  );
});

test('v100 map: every event has a place, a sign on the map and a lead-in, and the map is one stop only', () => {
  for (const ev of Data.RANDOM_RUN_EVENTS) {
    assert.ok(Data.TOWN_PLACES[ev.place] && !Data.TOWN_PLACES[ev.place].char, `${ev.id} happens at an event place`);
    assert.ok(ev.lure && ev.lure.length <= 45, `${ev.id} has a sign on the map`);
    assert.ok(ev.arrive && ev.arrive !== ev.text, `${ev.id} has a lead-in`);
    assert.ok(ev.kicker.includes(' — '), `${ev.id} kicker names the scene`);
    if (ev.pursues) assert.ok(ev.chainOnly, `${ev.id}: only consequences may corner the player`);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'assets/pixel/ui/town_map.png')));

  const meta = Engine.createDebugUnlockedMeta();
  const run = Engine.createNewRun(meta);
  run.round = 3;
  let seed = 11;
  const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  // Two spots at two places, all three shops; reopening the map changes nothing.
  for (let i = 0; i < 200; i++) {
    const m = Engine.getIntermissionMap(run, meta, rng, { force: true });
    assert.equal(m.spots.length, 2);
    assert.notEqual(m.spots[0].place.id, m.spots[1].place.id);
    assert.deepEqual(m.shops.map((s) => s.character.id), ['natsume', 'rokka', 'shion']);
    for (const s of m.shops) {
      assert.equal(s.place.char, s.character.id);
      assert.equal(s.away, m.spots.some((x) => x.event.npcChar === s.character.id));
    }
    assert.deepEqual(Engine.getIntermissionMap(run, meta, rng), m);
  }

  // A shop is closed while its keeper is out on an event; an event that was passed by may come back.
  run.intermissionMap = { round: 3, eventIds: ['rev_natsume_errand', 'rev_quick_rival'] };
  assert.equal(Engine.leaveIntermissionMap(run, meta, { charId: 'natsume' }).reason, 'shop_closed');
  assert.equal(Engine.leaveIntermissionMap(run, meta, { eventId: 'rev_night_soba' }).reason, 'not_on_map');
  assert.deepEqual(Engine.leaveIntermissionMap(run, meta, { charId: 'rokka' }), { ok: true, event: null });
  assert.equal(run.seenRandomEventIds.length, 0);
  assert.equal(Engine.leaveIntermissionMap(run, meta, { eventId: 'rev_quick_rival' }).event.id, 'rev_quick_rival');
  assert.deepEqual(run.seenRandomEventIds, ['rev_quick_rival']);
});

test('v100 map: trouble can be dodged once, then it blocks every other road; good follow-ups just wait', () => {
  const meta = Engine.createDebugUnlockedMeta();
  const run = Engine.createNewRun(meta);
  run.mapEventsOffered = true;
  const open = (round) => {
    run.round = round;
    return Engine.getIntermissionMap(run, meta, () => 0.1);
  };
  run.pendingEventChains = [
    { eventId: 'rev_cat_return', fromEventId: 'rev_lost_ribbon_cat', dueStage: 3 },
    { eventId: 'rev_loan_collector', fromEventId: 'rev_loan_shark', dueStage: 4 },
  ];
  assert.deepEqual([open(3).spots[0].event.id, open(3).forced], ['rev_cat_return', false]);
  assert.equal(Engine.leaveIntermissionMap(run, meta).ok, true);
  assert.deepEqual([open(4).spots[0].event.id, open(4).forced], ['rev_cat_return', false], 'A kind follow-up never forces');
  Engine.leaveIntermissionMap(run, meta, { eventId: 'rev_cat_return' });
  assert.deepEqual([open(5).spots[0].event.id, open(5).forced], ['rev_loan_collector', false]);
  assert.equal(Engine.leaveIntermissionMap(run, meta, { charId: 'shion' }).ok, true);
  assert.deepEqual([open(6).spots[0].event.id, open(6).forced], ['rev_loan_collector', true]);
  assert.equal(Engine.leaveIntermissionMap(run, meta).reason, 'cornered');
  assert.equal(Engine.leaveIntermissionMap(run, meta, { charId: 'shion' }).reason, 'cornered');
  assert.equal(Engine.leaveIntermissionMap(run, meta, { eventId: open(6).spots[1].event.id }).reason, 'cornered');
  assert.equal(Engine.leaveIntermissionMap(run, meta, { eventId: 'rev_loan_collector' }).ok, true);
  assert.equal(run.pendingEventChains.length, 0);
});

test('v100: card counts written into the page match the real number of cards', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(html.includes(`data-tab="all" type="button">全${Data.PARTS.length}<`));
  assert.ok(html.includes(`全${Data.PARTS.length}種カード`));
});

test('v101 chains: three parts each, going on has a price, stopping is possible, and every ending pays for the rest of the run', () => {
  const chainEvents = Data.RANDOM_RUN_EVENTS.filter((ev) => ev.episodes);
  assert.equal(chainEvents.filter((ev) => ev.episode === 1).length, 7);
  const leadsOn = (ch) => Boolean(ch.chain || (ch.outcomes || []).some((o) => o.chain));
  for (const ev of Data.RANDOM_RUN_EVENTS) {
    assert.equal(Boolean(ev.episodes), ev.kind === 'chain', ev.id);
    if (ev.chainOnly) assert.ok(ev.episode > 1, `${ev.id} belongs to a story`);
  }
  for (const ev of chainEvents) {
    assert.equal(ev.episodes, 3);
    for (const ch of ev.choices) {
      const tag = `${ev.id}/${ch.id}`;
      for (const eff of eventEffects(ch)) {
        if (eff.chain) assert.equal(Data.RANDOM_RUN_EVENT_MAP[eff.chain].episode, ev.episode + 1, `${tag} leads to the next part`);
      }
      if (leadsOn(ch)) assert.ok(ch.demeritText && ch.demeritText !== 'なし', `${tag}: going on has a price`);
      if (ev.episode === 3) {
        assert.equal(leadsOn(ch), false);
        const best = ch.outcomes ? ch.outcomes.find((o) => o.tone === 'good') : ch;
        assert.ok(
          best.permanentMods || best.slotCapacityDelta || best.grantCharm || best.upgradeCount || best.rewindDelta >= 2,
          `${tag}: an ending pays for the rest of the run`
        );
      }
    }
    if (ev.episode === 2) {
      assert.ok(ev.choices.some(leadsOn), `${ev.id} can go on`);
      assert.ok(ev.choices.some((ch) => !leadsOn(ch)), `${ev.id} can be ended here`);
    }
  }
});

test('v101 map: the two spots differ in kind, started stories stay on the map, and none is offered that cannot end', () => {
  for (const kind of ['card', 'buff', 'chain', 'threat']) {
    assert.ok(fs.existsSync(path.join(ROOT, Data.EVENT_KINDS[kind].icon)), `${kind} icon exists`);
  }
  const count = (kind) => Data.RANDOM_RUN_EVENTS.filter((ev) => !ev.chainOnly && ev.kind === kind).length;
  assert.ok(count('card') >= 10 && count('buff') >= 10 && count('chain') === 7);
  assert.equal(Data.RANDOM_RUN_EVENT_MAP.rev_cap_stall.kind, 'card');
  assert.equal(Data.RANDOM_RUN_EVENT_MAP.rev_night_soba.kind, 'buff');

  const meta = Engine.createDebugUnlockedMeta();
  let seed = 5;
  const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const run = Engine.createNewRun(meta);
  for (let i = 0; i < 300; i++) {
    run.round = 1 + (i % 9);
    const [a, b] = Engine.getIntermissionMap(run, meta, rng, { force: true }).spots.map((s) => s.event);
    assert.notEqual(a.kind, b.kind);
    for (const ev of [a, b]) if (ev.kind === 'chain') assert.ok(run.round <= 6, `${ev.id} at stage ${run.round}`);
  }

  // Passed by again and again, the next part is still there; it goes once the ending is out of reach.
  run.mapEventsOffered = true;
  run.pendingEventChains = [{ eventId: 'rev_cat_return', fromEventId: 'rev_lost_ribbon_cat', dueStage: 6 }];
  const at = (round) => {
    run.round = round;
    const map = Engine.getIntermissionMap(run, meta, () => 0.99);
    Engine.leaveIntermissionMap(run, meta);
    return map.spots.map((s) => [s.event.id, s.lastChance]);
  };
  assert.deepEqual([at(5), at(6), at(7), at(8), at(9)], [[], [['rev_cat_return', false]], [['rev_cat_return', false]], [['rev_cat_return', true]], []]);

  // A shorter demo run has fewer maps, so stories have to start earlier.
  const demo = Engine.createNewRun(meta, { demoMaxStages: 5 });
  const opener = Data.RANDOM_RUN_EVENT_MAP.rev_rusty_key;
  demo.round = 2;
  assert.equal(Engine.isRandomEventEligible(opener, demo, meta), true);
  demo.round = 3;
  assert.equal(Engine.isRandomEventEligible(opener, demo, meta), false);
});

test('v101 effects: caps, several cards, several level-ups and lifting all curses', () => {
  const meta = Engine.createDebugUnlockedMeta();
  const newRun = () => {
    const run = Engine.createNewRun(meta, { consumeDeck: false, mode: 'normal' });
    run.parts = {};
    run.goldParts = {};
    run.demerits = {};
    run.round = 4;
    return run;
  };
  const cards = (run) => Object.keys(run.parts).filter((id) => run.parts[id] > 0);

  const cap = newRun();
  const boxed = meta.charmBox.length;
  const res = Engine.applyRandomEventChoice(cap, meta, 'rev_child_workshop', 'take_cap');
  assert.equal(cap.instantCharms.length, 1);
  assert.equal(cap.instantCharms[0].charm.rarity, 'UR');
  assert.ok(res.notes.some((n) => n.includes(cap.instantCharms[0].charm.name)));
  assert.equal(meta.charmBox.length, boxed, 'The cap is for this run only');

  // Effects for the rest of the run are listed for the player.
  const lasting = newRun();
  Engine.applyRandomEventChoice(lasting, meta, 'rev_loan_ledger', 'write_double');
  const row = Engine.computeActiveBuffSummary(lasting, Engine.generateRoundConfig(5, lasting)).categories.find((c) => c.key === 'permanent_event');
  assert.equal(row.detail, '獲得スコア ×1.50 / ノルマ +10%');
  const totalScoreMult = (r) =>
    Number(Engine.computeActiveBuffSummary(r, Engine.generateRoundConfig(5, r)).categories.find((c) => c.key === 'scoreMult').totalText.slice(1));
  assert.ok(Math.abs(totalScoreMult(lasting) / totalScoreMult(newRun()) - 1.5) < 0.02, 'The total in the buff list includes events');

  const slots = Engine.getRunSlotCapacity(cap);
  Engine.applyRandomEventChoice(cap, meta, 'rev_noble_manor', 'collection_card');
  assert.equal(Engine.getRunSlotCapacity(cap), slots + 1);
  assert.ok(cards(cap).length >= 1 && cards(cap).every((id) => Data.PART_MAP[id].rarity !== 'R'));

  const bench = newRun();
  bench.parts = { eco_streak_pt: 1 };
  Engine.applyRandomEventChoice(bench, meta, 'rev_child_workshop', 'use_bench');
  assert.equal(bench.parts.eco_streak_pt, 4);

  const cursed = newRun();
  Engine.awardDemeritRunCard(cursed, 'cur_tax_debt');
  Engine.awardDemeritRunCard(cursed, 'cur_rust_gear');
  Engine.applyRandomEventChoice(cursed, meta, 'rev_jizo_procession', 'bow_down');
  assert.deepEqual(cursed.demerits, {});
  assert.equal(cursed.permanentEventMods.magnetDelta, 0.025);

  // Only an ending counts as a story seen through.
  const before = meta.funStats.eventChainsFinished;
  Engine.applyRandomEventChoice(newRun(), meta, 'rev_cat_return', 'take_present');
  assert.equal(meta.funStats.eventChainsFinished, before);
  Engine.applyRandomEventChoice(newRun(), meta, 'rev_cat_parliament', 'nine_lives');
  assert.equal(meta.funStats.eventChainsFinished, before + 1);
});

test('v102: the first card choice comes after the scene that explains cards', () => {
  const appJs = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  const start = appJs.indexOf('function openStageChoiceModal(');
  const body = appJs.slice(start, appJs.indexOf('\n  }\n', start));
  assert.ok(body.indexOf('needsCardIntro()') > 0);
  assert.ok(body.indexOf('needsCardIntro()') < body.indexOf('rollStageChoices('), 'Explained before the cards are dealt');
  assert.ok(body.includes('playShatekiUnlockScene(() => openStageChoiceModal('));
  const text = Data.STORY_SCENES.shatekiUnlock.lines.map((l) => l.text).join('');
  assert.ok(text.includes('四枚') && text.includes('一枚だけ') && text.includes('枠') && text.includes('同じ色'));
  assert.equal(Data.SHATEKI_CONFIG.stageChoiceCount, 4, 'The scene promises four cards');
});

test('v103 wording: event lines use one set of terms, say how long they last, and fit the place they happen in', () => {
  for (const ev of Data.RANDOM_RUN_EVENTS) {
    const effects = ev.choices.flatMap((ch) => eventEffects(ch));
    for (const text of effects.flatMap((e) => [e.meritText, e.demeritText]).filter(Boolean)) {
      assert.doesNotMatch(text, /呪い|永続|減速|加速|速度|ラブダイナミクス|(?<!PT)不足時/, `${ev.id}: ${text}`);
      assert.doesNotMatch(text, /\S＆|＆\S/, `${ev.id} spacing: ${text}`);
      if (/OK範囲|時計スピード|獲得スコア|基礎点|ノルマ|ズレ補正|暗転|枠容量/.test(text.replace(/「[^」]*」/g, ''))) {
        assert.match(text, /次ステージ|のあいだ|このラン中/, `${ev.id} says when: ${text}`);
      }
    }
    // An event that has been given a place on the map does not claim to be in an alley elsewhere.
    if (ev.place !== 'alley') assert.doesNotMatch(`${ev.kicker}${ev.title}${ev.text}`, /路地/, `${ev.id} is at ${ev.place}`);
    // The three parts of a story carry the same name.
    if (ev.episode > 1) assert.match(ev.kicker, ev.episode === ev.episodes ? /・最終話$/ : /・その後$/);
  }
  const storyName = (ev) => ev.kicker.split(' — ')[1].split('・')[0];
  for (const ev of Data.RANDOM_RUN_EVENTS) {
    for (const next of ev.choices.flatMap((ch) => eventEffects(ch)).map((e) => e.chain).filter(Boolean)) {
      assert.equal(storyName(Data.RANDOM_RUN_EVENT_MAP[next]), storyName(ev), `${ev.id} -> ${next}`);
    }
  }
});

test('v103 events: what cannot be paid is not told as paid, and the player is warned before choosing', () => {
  for (const ev of Data.RANDOM_RUN_EVENTS) {
    for (const ch of ev.choices) {
      if (!(ch.ptCostOrQuota || ch.ptCostOrScoreMult || ch.ptCostOrCurse)) continue;
      assert.ok(ch.unpaidText, `${ev.id}/${ch.id} has a text for an empty purse`);
      const start = (points) => {
        const meta = Engine.createDefaultMeta();
        meta.points = points;
        return { meta, run: Engine.createNewRun(meta) };
      };
      const rich = start(9999);
      assert.equal(Engine.applyRandomEventChoice(rich.run, rich.meta, ev.id, ch.id).resultText, ch.resultText);
      const poor = start(0);
      assert.ok(Engine.getEventChoiceWarnings(poor.run, poor.meta, ch).some((w) => /PT足りない/.test(w)), ch.id);
      assert.equal(Engine.applyRandomEventChoice(poor.run, poor.meta, ev.id, ch.id).resultText, ch.unpaidText);
      assert.equal(poor.meta.points < 0, false);
    }
  }
  const meta = Engine.createDefaultMeta();
  const run = Engine.createNewRun(meta);
  const pick = (id, choice) => Data.RANDOM_RUN_EVENT_MAP[id].choices.find((c) => c.id === choice);
  run.lives = Engine.getMaxLivesForRun(run);
  assert.equal(Engine.getEventChoiceWarnings(run, meta, pick('rev_night_soba', 'eat_large')).length, 1, 'full lives');
  run.lives = 1;
  assert.equal(Engine.getEventChoiceWarnings(run, meta, pick('rev_night_soba', 'eat_large')).length, 0);
  assert.equal(Engine.getEventChoiceWarnings(run, meta, pick('rev_cap_diver', 'dive')).length, 1, 'last life');
  assert.equal(Engine.getEventChoiceWarnings(run, meta, pick('rev_jizo_procession', 'bow_down')).length, 1, 'no curse to lift');
});

test('v103 play: with no stops left, the target on show is the one just played', () => {
  const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
  assert.match(app, /if \(!keepTarget\) state\.roundConfig = Engine\.generateRoundConfig/);
  assert.equal(app.split("keepTarget: stageRes.outcome === 'quota_met_final'").length - 1, 2, 'after a hit and after a miss');
});
