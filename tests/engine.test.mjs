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

test('all 28 collectible cards have cardNo #01..#28 and are reachable via milestones', () => {
  assert.equal(Data.PARTS.length, 28);
  assert.equal(Data.PARTS[0].cardNo, '#01');
  assert.equal(Data.PARTS[27].cardNo, '#28');

  const reachable = new Set(Data.PARTS.filter((p) => p.defaultUnlocked).map((p) => p.id));
  assert.equal(reachable.size, 10);

  for (const ms of Data.UNLOCK_MILESTONES) {
    for (const pid of ms.unlockParts || []) {
      assert.ok(Data.PART_MAP[pid], `Milestone ${ms.id} references valid part ${pid}`);
      reachable.add(pid);
    }
  }
  assert.equal(reachable.size, 28);
});

test('streak milestones unlock Guard Sleeves (3/6/9), Gold Sleeves (4/8), +1 Initial Life (5), and Gold Guard Sleeve (10)', () => {
  const meta = Engine.createDefaultMeta();
  const makeRun = (maxStreak) => ({
    maxStreak,
    streak: maxStreak,
    stats: { maxBlindStreak: 0, bestError: 0.2, justCount: 0 },
  });

  assert.deepEqual(Engine.getUnlockedSleeveCounts(meta), { guard: 0, gold: 0, gold_guard: 0 });
  assert.equal(Engine.getInitialLivesForMeta(meta), 3);

  Engine.evaluateUnlocks(makeRun(3), meta);
  assert.equal(Engine.getUnlockedSleeveCounts(meta).guard, 1);
  assert.equal(Engine.getStarterSlotLimit(meta), 3);

  Engine.evaluateUnlocks(makeRun(4), meta);
  assert.equal(Engine.getUnlockedSleeveCounts(meta).gold, 1);

  Engine.evaluateUnlocks(makeRun(5), meta);
  assert.equal(Engine.getInitialLivesForMeta(meta), 4, '5-streak permanently adds +1 initial life');

  Engine.evaluateUnlocks(makeRun(6), meta);
  assert.equal(Engine.getUnlockedSleeveCounts(meta).guard, 2);

  Engine.evaluateUnlocks(makeRun(8), meta);
  assert.equal(Engine.getUnlockedSleeveCounts(meta).gold, 2);

  Engine.evaluateUnlocks(makeRun(9), meta);
  assert.equal(Engine.getUnlockedSleeveCounts(meta).guard, 3, 'Guard Sleeve caps at 3 slots at 9-streak');

  Engine.evaluateUnlocks(makeRun(10), meta);
  assert.equal(Engine.getUnlockedSleeveCounts(meta).gold_guard, 1, '10-streak unlocks Gold Guard Sleeve');
});

test('Guard, Gold (5x), and Gold Guard (no-consume + 5x) sleeves work accurately on run start', () => {
  const meta = Engine.createDefaultMeta();
  Engine.evaluateUnlocks({ maxStreak: 12, streak: 12, stats: { maxBlindStreak: 0, bestError: 0.2, justCount: 0 } }, meta);

  meta.stock.ast_wide_bezel = 1;
  meta.stock.ast_rewind = 1;
  meta.stock.ast_magnet = 1;

  // Slot 0: Guard Sleeve -> ast_magnet (no consume, 1x power)
  assert.equal(Engine.setSlotSleeve(meta, 0, 'guard').ok, true);
  assert.equal(Engine.equipStockCardToDeck(meta, 'ast_magnet', 0).ok, true);

  // Slot 1: Gold Sleeve -> ast_rewind (consumes 1, 5x power = 5 rewinds!)
  assert.equal(Engine.setSlotSleeve(meta, 1, 'gold').ok, true);
  assert.equal(Engine.equipStockCardToDeck(meta, 'ast_rewind', 1).ok, true);

  // Slot 2: Gold Guard Sleeve -> ast_wide_bezel (no consume AND 5x power = +0.175s!)
  assert.equal(Engine.setSlotSleeve(meta, 2, 'gold_guard').ok, true);
  assert.equal(Engine.equipStockCardToDeck(meta, 'ast_wide_bezel', 2).ok, true);

  const run = Engine.createNewRun(meta, { consumeDeck: true });
  assert.equal(run.lives, 4, 'Includes +1 permanent initial life from 5-streak unlock');
  assert.equal(run.rewindCharges, 5, 'Gold Sleeve ast_rewind grants 5x = 5 rewind shields');
  assert.equal(Engine.getPartEffectivePower(run, 'ast_wide_bezel'), 5, 'Gold Guard grants 5x power');
  assert.equal(Engine.getEffectiveWindows(1, run).early, 0.68, '0.50 + 5*0.035 = 0.675 -> 0.68');
  assert.equal(Engine.getMagnetAssist(run), 0.025, 'Guard sleeve ast_magnet has normal 1x power');

  // Stock check: Guard & Gold Guard DID NOT consume stock; Gold DID consume stock!
  assert.equal(Engine.getStockCount(meta, 'ast_magnet'), 1, 'Guard sleeve preserves card stock');
  assert.equal(Engine.getStockCount(meta, 'ast_wide_bezel'), 1, 'Gold Guard sleeve preserves card stock');
  assert.equal(Engine.getStockCount(meta, 'ast_rewind'), 0, 'Gold sleeve consumes 1 card stock');
});

test('random-stat watch charms drop into Equipment Box, equip up to 2 at any angle, apply bonuses, and dismantle to PT', () => {
  const meta = Engine.createDefaultMeta();
  const c1 = Engine.awardShatekiCharm(meta, { rarity: 'UR', templateId: 'charm_heart', shelfRow: 0, rng: () => 0.1 });
  const c2 = Engine.awardShatekiCharm(meta, { rarity: 'SSR', templateId: 'charm_star', shelfRow: 0, rng: () => 0.2 });
  const c3 = Engine.awardShatekiCharm(meta, { rarity: 'R', templateId: 'charm_bell', shelfRow: 2, rng: () => 0.5 });

  assert.equal(meta.charmBox.length, 3);
  assert.ok(c1.stats.length >= 2);
  assert.ok(c1.name.includes('ルビーハート'));

  assert.equal(Engine.equipCharm(meta, c1.uid, 35).ok, true);
  assert.equal(Engine.equipCharm(meta, c2.uid, 215).ok, true);
  assert.equal(Engine.equipCharm(meta, c3.uid, 90).ok, false, 'Max 2 charms equipped at once');

  // Move charm 1 to arbitrary angle 142°
  assert.equal(Engine.moveEquippedCharm(meta, c1.uid, 142), true);
  assert.equal(meta.equippedCharms[0].angleDeg, 142);

  // Verify bonuses apply in createNewRun
  const bonuses = Engine.computeEquippedCharmBonuses(meta);
  assert.equal(bonuses.charms.length, 2);
  const run = Engine.createNewRun(meta);
  assert.equal(run.lives, 3 + bonuses.startLife);
  assert.equal(run.rewindCharges, bonuses.startRewind);

  // Dismantle unequipped charm c3 for PT
  const ptBefore = meta.points;
  const dis = Engine.dismantleCharm(meta, c3.uid);
  assert.equal(dis.ok, true);
  assert.equal(meta.points, ptBefore + Data.CHARM_DISMANTLE_PT.R);
  assert.equal(meta.charmBox.length, 2);
});

test('lives start at 3, every 3 consecutive clears grants +1 life, rewind protects life & streak, 0 lives = game over', () => {
  const meta = Engine.createDefaultMeta();
  const run = Engine.createNewRun(meta);
  assert.equal(run.lives, 3);

  assert.equal(Engine.applyLifeOnClear(run).gainedLife, false);
  assert.equal(Engine.applyLifeOnClear(run).gainedLife, false);
  const c3 = Engine.applyLifeOnClear(run);
  assert.equal(c3.gainedLife, true);
  assert.equal(run.lives, 4);

  Engine.applyStageChoice(run, 'ast_rewind');
  const mShield = Engine.applyLifeOnMiss(run);
  assert.equal(mShield.usedRewind, true);
  assert.equal(run.lives, 4);
  assert.equal(run.streak, 3);

  assert.equal(Engine.applyLifeOnMiss(run).gameOver, false);
  assert.equal(Engine.applyLifeOnMiss(run).gameOver, false);
  assert.equal(Engine.applyLifeOnMiss(run).gameOver, false);
  const finalMiss = Engine.applyLifeOnMiss(run);
  assert.equal(finalMiss.gameOver, true);
  assert.equal(run.lives, 0);
  assert.equal(run.maxStreak, 3);
});

test('shateki buys balls, redeems free tickets, and populates 3 shelves with both collectible cards and charms', () => {
  const meta = Engine.createDefaultMeta();
  meta.points = 80;
  meta.freeTickets = 1;

  assert.equal(Engine.buyShootingBalls(meta, true).ok, true);
  assert.equal(meta.points, 20);
  assert.equal(meta.balls, 5);

  assert.equal(Engine.redeemFreeBallTicket(meta).ok, true);
  assert.equal(meta.balls, 8);

  const shelves = Engine.generateShelfLineup(meta);
  assert.equal(shelves.length, 3);
  assert.ok(shelves[0].some((it) => it.kind === 'charm'), 'Top shelf includes rare charm target');
  assert.ok(shelves[1].some((it) => it.kind === 'charm'), 'Mid shelf includes charm target');
  assert.ok(shelves[0].some((it) => it.kind === 'card'), 'Top shelf includes collectible cards');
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

test('all generated pixel art sprites exist for slingshot, stopwatch, all 28 cards, and all 8 watch charms', () => {
  const required = [
    'assets/pixel/slingshot.png',
    'assets/pixel/stopwatch.png',
    ...Data.PARTS.map((p) => `assets/pixel/cards/${p.id}.png`),
    ...Data.CHARM_TEMPLATES.map((c) => `assets/pixel/charms/${c.id}.png`),
  ];
  for (const rel of required) {
    const full = path.join(ROOT, rel);
    assert.ok(fs.existsSync(full), `Missing pixel sprite: ${rel}`);
    assert.ok(fs.statSync(full).size > 400);
  }
});
