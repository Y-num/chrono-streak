(function (root) {
  'use strict';

  const Data = root.ChronoData;
  const Engine = root.ChronoEngine;
  const Audio = root.ChronoAudio;

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  class ShatekiGame {
    constructor() {
      this.canvas = null;
      this.ctx = null;
      this.callbacks = {};
      this.active = false;
      this.rafId = null;
      this.lastTs = 0;
      this.time = 0;

      this.width = 400;
      this.height = 400;
      this.dpr = 1;

      this.slingshotImg = null;
      this.spriteCache = new Map();

      this.rows = [];
      this.lastUnlockedCount = 0;
      this.balls = [];
      this.bombs = [];
      this.fallingTargets = [];
      this.ricochets = [];
      this.particles = [];
      this.popups = [];
      this.rings = [];
      this.shakeTime = 0;
      this.shakeMag = 0;
      this.recoil = 0;

      // Pull-back slingshot aiming & spread mode state!
      this.mode = 'meta'; // 'meta' (permanent BOX with PT) | 'run' (instant run-only shaving stage score)
      this.shotCount = 1; // 1 | 3 | 5 | 10
      this.bombMode = false; // 360-degree Clockwork Bomb Throw mode (5-min cooldown!)
      this.pointerId = null;
      this.isPulling = false;
      this.pullOriginX = 200;
      this.pullOriginY = 300;
      this.pullCurX = 200;
      this.pullCurY = 300;
      this.launchAngle = -Math.PI / 2; // Straight up default
      this.pullPower = 0; // 0..1
      this.pullValid = false;
      this.keyAimMode = false;
      this.keyPower = 0.78;
      this.keys = new Set();

      this._boundPointerDown = this._onPointerDown.bind(this);
      this._boundPointerMove = this._onPointerMove.bind(this);
      this._boundPointerUp = this._onPointerUp.bind(this);
      this._boundPointerCancel = this._onPointerCancel.bind(this);
      this._boundKeyDown = this._onKeyDown.bind(this);
      this._boundKeyUp = this._onKeyUp.bind(this);
      this._boundLoop = this._loop.bind(this);
    }

    setMode(mode) {
      const next = mode === 'ura_forced' ? 'ura_forced' : mode === 'run' ? 'run' : 'meta';
      if (this.mode !== next || next === 'ura_forced') {
        this.mode = next;
        this.rows = []; // Generate fresh shelves when switching booths or entering forced Ura shateki!
      }
      if (next === 'ura_forced') {
        this.bombMode = false;
      }
    }

    setShotCount(count) {
      this.shotCount = Math.max(1, Math.floor(Number(count) || 1));
    }

    setBombMode(enabled) {
      this.bombMode = Boolean(enabled) && this.mode !== 'ura_forced';
      if (this.bombMode) {
        this._getSprite('assets/pixel/icons/ui_bomb.png');
      }
    }

    _getSpreadDeg(count) {
      const n = Math.max(1, Math.floor(Number(count) || 1));
      if (this.mode === 'ura_forced') {
        return n <= 1 ? 0 : clamp(16 + (n - 2) * 5.2, 22, 60);
      }
      const mode = Engine.getSpreadMode(n);
      return (mode && mode.spreadDeg) || 0;
    }

    _getCurrentCostInfo() {
      if (this.callbacks.getShotCostInfo) {
        return this.callbacks.getShotCostInfo(this.shotCount);
      }
      const meta = this.callbacks.getMeta ? this.callbacks.getMeta() : null;
      return meta
        ? Engine.getShotAutoPayCost(meta, this.shotCount)
        : { count: 1, ptCost: 15, freeBallsUsed: 0, canAfford: true };
    }

    init(canvas, callbacks = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.callbacks = callbacks;

      const sling = new Image();
      sling.src = 'assets/pixel/slingshot.png';
      this.slingshotImg = sling;

      canvas.addEventListener('pointerdown', this._boundPointerDown);
      canvas.addEventListener('pointermove', this._boundPointerMove);
      canvas.addEventListener('pointerup', this._boundPointerUp);
      canvas.addEventListener('pointercancel', this._boundPointerCancel);
      window.addEventListener('keydown', this._boundKeyDown);
      window.addEventListener('keyup', this._boundKeyUp);
    }

    _getSprite(path) {
      if (this.spriteCache.has(path)) return this.spriteCache.get(path);
      const img = new Image();
      img.src = path;
      this.spriteCache.set(path, img);
      return img;
    }

    resize() {
      if (!this.canvas) return;
      const parent = this.canvas.parentElement;
      const rect = parent ? parent.getBoundingClientRect() : this.canvas.getBoundingClientRect();
      const w = Math.max(260, Math.floor(rect.width));
      const h = Math.max(220, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      this.width = w;
      this.height = h;
      this.dpr = dpr;
      this.canvas.width = Math.floor(w * dpr);
      this.canvas.height = Math.floor(h * dpr);
      this.canvas.style.width = `${w}px`;
      this.canvas.style.height = `${h}px`;

      this._layoutRowGeometry();
    }

    _getLayout() {
      const W = this.width;
      const H = this.height;
      const awningH = clamp(Math.round(H * 0.068), 18, 28);
      const bannerH = 0;
      const slingZoneH = clamp(Math.round(H * 0.23), 72, 110);
      const top = awningH + 8;
      const bottom = H - slingZoneH - 4;
      const bandH = Math.max(52, (bottom - top) / 3);
      const slingX = Math.round(W * 0.5);
      const slingY = Math.round(H - slingZoneH * 0.52);
      const maxPullDist = clamp(Math.round(H * 0.22), 56, 108);
      return { W, H, awningH, bannerH, slingZoneH, top, bottom, bandH, slingX, slingY, maxPullDist };
    }

    _layoutRowGeometry() {
      if (!this.rows.length) return;
      const L = this._getLayout();
      const specs = [
        // Row 0 (3rd shelf - Top): brisk high-skill target rail!
        { dir: -1, scaleH: 0.9, speedRatio: 0.28, minSpd: 96, maxSpd: 186, gapMult: 1.82, label: '3列目 SSR+' },
        // Row 1 (2nd shelf - Mid): lively moving targets
        { dir: 1, scaleH: 0.92, speedRatio: 0.21, minSpd: 74, maxSpd: 142, gapMult: 2.3, label: '2列目 SR+' },
        // Row 2 (1st shelf - Bottom): steady brisk pace
        { dir: -1, scaleH: 0.95, speedRatio: 0.16, minSpd: 56, maxSpd: 108, gapMult: 2.35, label: '1列目 R+' },
      ];
      const forcedBoost = this.mode === 'ura_forced' ? 1.22 : 1.0;

      this.rows.forEach((row, idx) => {
        const s = specs[idx];
        const cardH = clamp(Math.round((L.bandH - 6) * s.scaleH), 46, 84);
        const cardW = clamp(Math.round(cardH * 0.92), 44, 78);
        const shelfY = Math.round(L.top + (idx + 1) * L.bandH - 5);
        const count = row.items.length || 3;
        const spacing = Math.max(Math.round(cardW * s.gapMult), (L.W + cardW + 32) / count);
        const trackLen = spacing * count;

        row.dir = s.dir;
        row.speed = clamp(L.W * s.speedRatio, s.minSpd, s.maxSpd) * forcedBoost;
        row.cardW = cardW;
        row.cardH = cardH;
        row.shelfY = shelfY;
        row.spacing = spacing;
        row.trackLen = trackLen;
        row.label = s.label;

        row.items.forEach((it, i) => {
          if (typeof it.pos !== 'number' || Number.isNaN(it.pos)) {
            it.pos = i * spacing + (idx % 2 === 0 ? 18 : 54);
          } else {
            it.pos = ((it.pos % trackLen) + trackLen) % trackLen;
          }
        });
      });
    }

    _preloadItemSprite(item) {
      if (item.kind === 'charm' && item.charmTemplate) {
        this._getSprite(`assets/pixel/charms/${item.charmTemplate.id}.png`);
      } else if (item.kind === 'demerit' && item.curse) {
        this._getSprite(`assets/pixel/curses/${item.curse.id}.png`);
      } else if (item.part) {
        this._getSprite(`assets/pixel/cards/${item.part.id}.png`);
      }
    }

    refreshShelves(meta) {
      const lineup =
        this.mode === 'ura_forced'
          ? Engine.generateUraForcedShelfLineup(meta)
          : Engine.generateShelfLineup(meta, Math.random, { includeCharms: this.mode !== 'run' });
      this.rows = lineup.map((items, rowIdx) => ({
        rowIdx,
        dir: rowIdx === 1 ? 1 : -1,
        speed: 90,
        cardW: 52,
        cardH: 58,
        shelfY: 120 + rowIdx * 84,
        spacing: 120,
        trackLen: 600,
        label: '',
        items: items.map((item, i) => {
          this._preloadItemSprite(item);
          return {
            uid: item.uid,
            row: rowIdx,
            kind: item.kind || 'card',
            part: item.part || null,
            curse: item.curse || null,
            charmTemplate: item.charmTemplate || null,
            clue: item.clue || null,
            rarity: item.rarity || (item.part ? item.part.rarity : 'R'),
            alive: true,
            respawnTimer: 0,
            popScale: 0.25,
            pos: NaN,
            slotIdx: i,
          };
        }),
      }));
      this._layoutRowGeometry();
    }

    start(meta) {
      this.active = true;
      this.isPulling = false;
      this.pullValid = false;
      this.pointerId = null;
      this.keys.clear();
      this.balls = [];
      this.bombs = [];
      this.fallingTargets = [];
      this.ricochets = [];
      this.particles = [];
      this.popups = [];
      this.rings = [];

      this.resize();
      const unlockedCount = meta && meta.unlockedParts ? meta.unlockedParts.length : 0;
      const hasDisallowedCharm =
        this.mode === 'run' &&
        this.rows.some((r) => (r.items || []).some((it) => it.kind === 'charm'));
      if (!this.rows.length || unlockedCount !== this.lastUnlockedCount || hasDisallowedCharm) {
        this.lastUnlockedCount = unlockedCount;
        this.refreshShelves(meta);
      } else {
        this._layoutRowGeometry();
      }

      this.lastTs = performance.now();
      cancelAnimationFrame(this.rafId);
      this.rafId = requestAnimationFrame(this._boundLoop);
    }

    stop() {
      this.active = false;
      this.isPulling = false;
      this.pullValid = false;
      this.pointerId = null;
      this.keys.clear();
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    _canvasCoords(e) {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
    }

    _computePullVector() {
      const L = this._getLayout();
      // Pull vector = current finger/mouse position minus drag origin
      // Pulling opposite the throw vector launches toward the intended direction!
      const rawDx = this.pullCurX - this.pullOriginX;
      const rawDy = this.pullCurY - this.pullOriginY;
      const dist = Math.hypot(rawDx, rawDy);

      if (this.bombMode) {
        // 360-degree Bomb Mode: drag in ANY direction across a full 360° circle!
        if (dist < 14) {
          this.pullValid = false;
          this.pullPower = 0;
          return;
        }
        const launchDx = -rawDx;
        const launchDy = -rawDy;
        this.launchAngle = Math.atan2(launchDy, launchDx); // Full -PI .. +PI (360 degrees!)
        this.pullPower = clamp((dist - 12) / L.maxPullDist, 0.14, 1.0);
        this.pullValid = true;
        return;
      }

      // Standard ball shot: must pull backward (downward) at least 14px so accidental taps never misfire!
      if (dist < 14 || rawDy < 8) {
        this.pullValid = false;
        this.pullPower = 0;
        return;
      }

      // Opposite direction of pull!
      const launchDx = -rawDx;
      const launchDy = -rawDy;
      let ang = Math.atan2(launchDy, launchDx); // -PI..0 is upward hemisphere
      // Clamp launch angle between -162 deg (up-left) and -18 deg (up-right)
      const minAng = (-162 * Math.PI) / 180;
      const maxAng = (-18 * Math.PI) / 180;
      ang = clamp(ang, minAng, maxAng);

      this.launchAngle = ang;
      this.pullPower = clamp((dist - 12) / L.maxPullDist, 0.12, 1.0);
      this.pullValid = true;
    }

    _onPointerDown(e) {
      if (!this.active) return;
      e.preventDefault();
      const pt = this._canvasCoords(e);
      this.pointerId = e.pointerId;
      this.isPulling = true;
      this.keyAimMode = false;
      this.pullOriginX = pt.x;
      this.pullOriginY = pt.y;
      this.pullCurX = pt.x;
      this.pullCurY = pt.y;
      this.pullValid = false;
      this.pullPower = 0;

      const costInfo = this._getCurrentCostInfo();
      if (costInfo.canAfford) {
        Audio.playSlingshotPull();
      }

      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch (_) {}
    }

    _onPointerMove(e) {
      if (!this.active || !this.isPulling || e.pointerId !== this.pointerId) return;
      const pt = this._canvasCoords(e);
      this.pullCurX = pt.x;
      this.pullCurY = pt.y;
      this._computePullVector();
    }

    _onPointerUp(e) {
      if (!this.active || !this.isPulling || e.pointerId !== this.pointerId) return;
      e.preventDefault();
      const pt = this._canvasCoords(e);
      this.pullCurX = pt.x;
      this.pullCurY = pt.y;
      this._computePullVector();

      const valid = this.pullValid;
      const ang = this.launchAngle;
      const pwr = this.pullPower;

      this.isPulling = false;
      this.pullValid = false;
      this.pullPower = 0;
      this.pointerId = null;

      try {
        this.canvas.releasePointerCapture(e.pointerId);
      } catch (_) {}

      if (valid) {
        if (this.bombMode) {
          this.fireBombThrow(ang, pwr);
        } else {
          this.fireLinearShot(ang, pwr);
        }
      } else {
        const L = this._getLayout();
        this.popups.push({
          x: L.W * 0.5,
          y: L.slingY - 34,
          text: this.bombMode ? '💣 360°好きな方向へ引いて投げよう！' : '↓ 後ろに引っ張って角度をつけよう！',
          sub: '',
          color: this.bombMode ? '#fb923c' : '#fde68a',
          life: 0.9,
          maxLife: 0.9,
        });
      }
    }

    _onPointerCancel(e) {
      if (e.pointerId === this.pointerId) {
        this.isPulling = false;
        this.pullValid = false;
        this.pullPower = 0;
        this.pointerId = null;
      }
    }

    _onKeyDown(e) {
      if (!this.active) return;
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) {
        e.preventDefault();
        this.keyAimMode = true;
        this.keys.add(e.code);
      } else if (e.code === 'Space' || e.code === 'Enter') {
        if (document.querySelector('.modal-backdrop.is-open')) return;
        e.preventDefault();
        this.keyAimMode = true;
        if (this.bombMode) {
          this.fireBombThrow(this.launchAngle, this.keyPower);
        } else {
          this.fireLinearShot(this.launchAngle, this.keyPower);
        }
      }
    }

    _onKeyUp(e) {
      this.keys.delete(e.code);
    }

    fireLinearShot(angle, power) {
      if (!this.active) return;
      const count = this.shotCount || 1;
      const paid = this.callbacks.onFireShot
        ? this.callbacks.onFireShot(count)
        : this.callbacks.onConsumeBall
        ? this.callbacks.onConsumeBall()
        : true;
      if (!paid) {
        this.shakeTime = 0.16;
        this.shakeMag = 3;
        return;
      }

      const L = this._getLayout();
      const clampedPwr = clamp(power, 0.15, 1);
      const isPierce = clampedPwr >= 0.8;
      const baseSpeed = 760 + clampedPwr * 560;
      const spreadRad = (this._getSpreadDeg(count) * Math.PI) / 180;

      this.recoil = count >= 5 ? 1.35 : 1.0;
      if (count > 1) {
        Audio.playSpreadShoot(count);
        this.shakeTime = count >= 10 ? 0.22 : 0.12;
        this.shakeMag = count >= 10 ? 5 : 3;
      } else {
        Audio.playSlingshotShoot();
      }

      for (let i = 0; i < count; i++) {
        const frac = count === 1 ? 0 : i / (count - 1) - 0.5;
        const shotAng = clamp(angle + frac * spreadRad, (-166 * Math.PI) / 180, (-14 * Math.PI) / 180);
        const spdJitter = count > 1 ? 0.95 + ((i % 3) * 0.04) : 1.0;
        const speed = baseSpeed * spdJitter;
        this.balls.push({
          x: L.slingX + frac * 14,
          y: L.slingY - 12,
          vx: Math.cos(shotAng) * speed,
          vy: Math.sin(shotAng) * speed,
          r: isPierce ? 9 : 8,
          lobToTop: isPierce,
          pierceLeft: isPierce ? 2 : 1,
          hitRows: new Set(),
          bounces: 0,
          trail: [],
        });
      }
    }

    _getBombBlastRadius(L) {
      return clamp(Math.round(Math.min(L.W, L.H) * 0.21), 64, 84);
    }

    _traceBombPath(startX, startY, angle, power, L) {
      const clampedPwr = clamp(power, 0.14, 1.0);
      const speed = 340 + clampedPwr * 450;
      const fuseTotal = 0.24 + clampedPwr * 0.48;
      let x = startX;
      let y = startY;
      let vx = Math.cos(angle) * speed;
      let vy = Math.sin(angle) * speed;
      const minX = 16;
      const maxX = L.W - 16;
      const minY = L.awningH + 14;
      const maxY = L.H - 16;
      const stepDt = 0.01;
      const steps = Math.max(1, Math.round(fuseTotal / stepDt));
      const dots = [];
      for (let s = 0; s < steps; s++) {
        x += vx * stepDt;
        y += vy * stepDt;
        if (x <= minX || x >= maxX) {
          x = clamp(x, minX, maxX);
          vx = -vx;
        }
        if (y <= minY || y >= maxY) {
          y = clamp(y, minY, maxY);
          vy = -vy;
        }
        if (s % 2 === 0 || s === steps - 1) {
          dots.push({ x, y });
        }
      }
      return { dots, detX: x, detY: y, speed, fuseTotal, blastRadius: this._getBombBlastRadius(L) };
    }

    fireBombThrow(angle, power) {
      if (!this.active || !this.bombMode) return;
      const allowed = this.callbacks.onFireBomb ? this.callbacks.onFireBomb() : true;
      if (!allowed) {
        this.shakeTime = 0.16;
        this.shakeMag = 3;
        return;
      }

      const L = this._getLayout();
      const clampedPwr = clamp(power, 0.14, 1.0);
      const speed = 340 + clampedPwr * 450;
      const fuseTotal = 0.24 + clampedPwr * 0.48;
      this.recoil = 1.25;
      Audio.playBombThrow();

      this.bombs.push({
        x: L.slingX,
        y: L.slingY - 12,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        rot: 0,
        vrot: (Math.cos(angle) >= 0 ? 1 : -1) * 11,
        fuse: fuseTotal,
        fuseTotal,
        blastRadius: this._getBombBlastRadius(L),
        trail: [],
      });

      this.bombMode = false;
      if (this.callbacks.onBombModeChange) this.callbacks.onBombModeChange(false);
    }

    _detonateBomb(bomb, L) {
      Audio.playBombExplode();
      this.shakeTime = 0.42;
      this.shakeMag = 10;

      // Triple expanding explosion shockwaves + dense pixel flame & ember shower!
      this.rings.push({ x: bomb.x, y: bomb.y, r: 10, maxR: bomb.blastRadius * 1.15, color: '#ff4500', life: 0.42, maxLife: 0.42 });
      this.rings.push({ x: bomb.x, y: bomb.y, r: 6, maxR: bomb.blastRadius * 0.88, color: '#fde047', life: 0.32, maxLife: 0.32 });
      this.rings.push({ x: bomb.x, y: bomb.y, r: 4, maxR: bomb.blastRadius * 0.55, color: '#ffffff', life: 0.2, maxLife: 0.2 });
      this._spawnSparks(bomb.x, bomb.y, '#ff5500', 26);
      this._spawnSparks(bomb.x, bomb.y, '#fde047', 20);
      this._spawnSparks(bomb.x, bomb.y, '#fb7185', 12);

      // Collect EVERY alive target whose rectangle intersects the blast circle!
      const brSq = bomb.blastRadius * bomb.blastRadius;
      let prizesHit = 0;
      for (const row of this.rows) {
        for (const item of row.items) {
          if (!item.alive) continue;
          const rect = this._getTargetRect(row, item);
          const closestX = clamp(bomb.x, rect.x, rect.x + rect.w);
          const closestY = clamp(bomb.y, rect.y, rect.y + rect.h);
          const dx = bomb.x - closestX;
          const dy = bomb.y - closestY;
          if (dx * dx + dy * dy <= brSq) {
            const blastVec = {
              x: rect.cx,
              y: rect.cy,
              vx: (rect.cx - bomb.x) * 4.5,
              vy: (rect.cy - bomb.y) * 4.5 - 120,
            };
            if (item.kind === 'dud') {
              // Blast shatters DUD boards harmlessly (and reveals secret graffiti if present!)
              item.alive = false;
              item.respawnTimer = 2.1;
              this._spawnSparks(rect.cx, rect.cy, '#94a3b8', 10);
              if (item.clue && this.callbacks.onHitDud) {
                this.callbacks.onHitDud(row.rowIdx, item.clue);
              }
            } else {
              prizesHit += 1;
              this._handleTargetHit({ row, item, rect }, blastVec, { silent: true });
            }
          }
        }
      }

      this.popups.push({
        x: clamp(bomb.x, 86, L.W - 86),
        y: Math.max(54, bomb.y - 18),
        text: prizesHit > 0 ? `💥 爆破成功！ ×${prizesHit}個GET！` : '💥 ドカーン！（範囲内に景品なし…）',
        sub: prizesHit > 0 ? '360°ボム射的・範囲一括獲得！' : '次は的の密集地帯を狙おう',
        color: prizesHit > 0 ? '#fde047' : '#fb923c',
        life: 1.5,
        maxLife: 1.5,
      });
    }

    _pickReplacementItem(rowIdx) {
      const meta = this.callbacks.getMeta ? this.callbacks.getMeta() : null;
      if (this.mode === 'ura_forced') {
        const lineup = Engine.generateUraForcedShelfLineup(meta);
        const rowItems = lineup[rowIdx] || lineup[2];
        const chosen = rowItems[Math.floor(Math.random() * rowItems.length)];
        this._preloadItemSprite(chosen);
        return chosen;
      }
      const chosen = Engine.rollShatekiReplacementItem(meta, rowIdx, Math.random, {
        includeCharms: this.mode !== 'run',
      });
      this._preloadItemSprite(chosen);
      return chosen;
    }

    _getTargetRect(row, item) {
      const cx = item.pos - row.cardW * 0.5;
      const x = cx - row.cardW * 0.5;
      const y = row.shelfY - row.cardH - 5;
      return { x, y, w: row.cardW, h: row.cardH + 5, cx, cy: y + row.cardH * 0.5 };
    }

    _findTargetCollision(bx, by, br, hitRows = null) {
      // ALWAYS check all rows front-to-back (never ghost through lower rows!) with generous +6px hitbox forgiveness
      const padR = br + 6;
      for (let rIdx = this.rows.length - 1; rIdx >= 0; rIdx--) {
        if (hitRows && hitRows.has(rIdx)) continue;
        const row = this.rows[rIdx];
        if (!row) continue;
        for (const item of row.items) {
          if (!item.alive) continue;
          const rect = this._getTargetRect(row, item);
          const closestX = clamp(bx, rect.x, rect.x + rect.w);
          const closestY = clamp(by, rect.y, rect.y + rect.h);
          const distSq = (bx - closestX) ** 2 + (by - closestY) ** 2;
          if (distSq <= padR * padR) {
            return { row, item, rect };
          }
        }
      }
      return null;
    }

    _traceAimTrajectory(startX, startY, angle, L, maxDist = 560) {
      const step = 11;
      let x = startX;
      let y = startY;
      let dx = Math.cos(angle) * step;
      let dy = Math.sin(angle) * step;
      let bounces = 0;
      const dots = [];
      let lockedHit = null;

      for (let dist = step; dist <= maxDist; dist += step) {
        x += dx;
        y += dy;
        if (x <= 14 || x >= L.W - 14) {
          x = clamp(x, 14, L.W - 14);
          dx = -dx;
          bounces += 1;
          if (bounces > 1) break;
        }
        if (y < L.awningH + 6) break;
        if (Math.round(dist / step) % 2 === 1) {
          dots.push({ x, y, dist });
        }
        const hit = this._findTargetCollision(x, y, 7, null);
        if (hit) {
          lockedHit = hit;
          dots.push({ x, y, dist });
          break;
        }
      }
      return { dots, lockedHit };
    }

    _spawnSparks(x, y, color, count = 20) {
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
        const spd = 75 + Math.random() * 195;
        this.particles.push({
          x,
          y,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd - 35,
          size: Math.random() > 0.45 ? 5 : 3,
          color: i % 4 === 0 ? '#ffffff' : color,
          life: 0.42 + Math.random() * 0.26,
          maxLife: 0.68,
        });
      }
    }

    _handleTargetHit(hit, ball, opts = {}) {
      const { row, item, rect } = hit;
      const isDemerit = item.kind === 'demerit' && Boolean(item.curse);
      const isDud = item.kind === 'dud';
      const silent = Boolean(opts && opts.silent);
      const rar = isDemerit
        ? { label: '呪い', color: '#f43f5e' }
        : isDud
        ? { label: 'ハズレ', color: '#94a3b8' }
        : Data.RARITY[item.rarity || 'R'];

      item.alive = false;
      item.respawnTimer = 2.1;

      this.fallingTargets.push({
        x: rect.cx,
        y: rect.cy,
        w: row.cardW,
        h: row.cardH,
        kind: item.kind,
        part: item.part,
        curse: item.curse,
        charmTemplate: item.charmTemplate,
        rarity: item.rarity,
        vx: ball.vx * 0.22 + row.dir * 35,
        vy: -155,
        rot: 0,
        vrot: (Math.random() > 0.5 ? 1 : -1) * 8.2,
        alpha: 1,
      });

      this._spawnSparks(ball.x, ball.y, rar.color, isDud ? 10 : isDemerit || item.rarity === 'UR' || item.kind === 'charm' ? 30 : 22);
      if (!isDud) {
        this.rings.push({ x: ball.x, y: ball.y, r: 8, maxR: 56, color: rar.color, life: 0.32, maxLife: 0.32 });
      }

      if (isDud) {
        const hasClue = Boolean(item.clue);
        this.popups.push({
          x: clamp(ball.x, 86, this.width - 86),
          y: Math.max(66, ball.y - 12),
          text: hasClue ? `「${item.clue.text}」` : '✕ ハズレ…',
          sub: hasClue ? '…ハズレ板に謎の落書きがある' : 'スカ！',
          color: hasClue ? '#fde68a' : '#cbd5e1',
          life: hasClue ? 1.85 : 0.95,
          maxLife: hasClue ? 1.85 : 0.95,
        });
        this.shakeTime = 0.09;
        this.shakeMag = 2.5;
        if (!silent) Audio.playWoodClank();
        if (this.callbacks.onHitDud) {
          this.callbacks.onHitDud(row.rowIdx, item.clue || null);
        }
      } else if (isDemerit) {
        this.popups.push({
          x: clamp(ball.x, 82, this.width - 82),
          y: Math.max(66, ball.y - 12),
          text: `💀 呪い: ${item.curse.name}`,
          sub: item.curse.shortDesc,
          color: '#fb7185',
          life: 1.4,
          maxLife: 1.4,
        });
        this.shakeTime = 0.3;
        this.shakeMag = 7;
        if (!silent) Audio.playLifeLost();
        if (this.callbacks.onHitDemerit) {
          this.callbacks.onHitDemerit(item.curse, row.rowIdx);
        }
      } else if (item.kind === 'charm' && item.charmTemplate) {
        this.popups.push({
          x: clamp(ball.x, 82, this.width - 82),
          y: Math.max(66, ball.y - 12),
          text: `👑 ${item.charmTemplate.name} GET!`,
          sub: this.mode === 'run' ? `[${rar.label}] ⚡ラン限定・即装着!` : `[${rar.label}] ランダム性能ロール!`,
          color: rar.color,
          life: 1.3,
          maxLife: 1.3,
        });
        if (!silent) {
          this.shakeTime = 0.28;
          this.shakeMag = 6;
          Audio.playTargetHit(item.rarity);
        }
        if (this.callbacks.onHitCharm) {
          this.callbacks.onHitCharm(item.charmTemplate, item.rarity, row.rowIdx);
        }
      } else if (item.part) {
        this.popups.push({
          x: clamp(ball.x, 76, this.width - 76),
          y: Math.max(66, ball.y - 12),
          text: `GET! ${item.part.name}`,
          sub: this.mode === 'run' || this.mode === 'ura_forced' ? `[${rar.label}] ⚡この挑戦限定・即装備!` : `[${rar.label}] 在庫 +1`,
          color: rar.color,
          life: 1.2,
          maxLife: 1.2,
        });
        if (!silent) {
          this.shakeTime = item.rarity === 'UR' || item.rarity === 'SSR' ? 0.26 : 0.16;
          this.shakeMag = item.rarity === 'UR' ? 6.5 : 4;
          Audio.playTargetHit(item.rarity);
        }
        if (this.callbacks.onHitCard) {
          this.callbacks.onHitCard(item.part, row.rowIdx);
        }
      }
    }

    _update(dt) {
      this.time += dt;
      const L = this._getLayout();

      // Keyboard angle/power adjustment (full 360° in Bomb mode!)
      if (this.keys.size > 0) {
        if (this.bombMode) {
          if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) {
            this.launchAngle -= 2.2 * dt;
          }
          if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) {
            this.launchAngle += 2.2 * dt;
          }
        } else {
          const minAng = (-162 * Math.PI) / 180;
          const maxAng = (-18 * Math.PI) / 180;
          if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) {
            this.launchAngle = clamp(this.launchAngle - 1.55 * dt, minAng, maxAng);
          }
          if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) {
            this.launchAngle = clamp(this.launchAngle + 1.55 * dt, minAng, maxAng);
          }
        }
        if (this.keys.has('ArrowUp') || this.keys.has('KeyW')) {
          this.keyPower = clamp(this.keyPower + 0.85 * dt, 0.2, 1.0);
        }
        if (this.keys.has('ArrowDown') || this.keys.has('KeyS')) {
          this.keyPower = clamp(this.keyPower - 0.85 * dt, 0.2, 1.0);
        }
      }

      // Advance moving wooden shelves
      for (const row of this.rows) {
        for (const item of row.items) {
          item.pos += row.dir * row.speed * dt;
          if (item.pos > row.trackLen) item.pos -= row.trackLen;
          if (item.pos < 0) item.pos += row.trackLen;

          if (item.alive) {
            if (item.popScale < 1) {
              item.popScale = Math.min(1, item.popScale + dt * 4.5);
            }
          } else {
            item.respawnTimer -= dt;
            if (item.respawnTimer <= 0) {
              const rep = this._pickReplacementItem(row.rowIdx);
              item.kind = rep.kind || 'card';
              item.part = rep.part || null;
              item.curse = rep.curse || null;
              item.charmTemplate = rep.charmTemplate || null;
              item.clue = rep.clue || null;
              item.rarity = rep.rarity || (rep.part ? rep.part.rarity : 'R');
              item.alive = true;
              item.popScale = 0.2;
            }
          }
        }
      }

      // Sub-stepped fast linear ball flight + bank bounce + zero-tunneling target collision!
      const subSteps = 8;
      const subDt = dt / subSteps;
      for (let i = this.balls.length - 1; i >= 0; i--) {
        const b = this.balls[i];
        let done = false;

        for (let step = 0; step < subSteps; step++) {
          b.x += b.vx * subDt;
          b.y += b.vy * subDt;

          // Bank-shot bounce off side wooden pillars (up to 1 bank bounce!)
          if (b.x <= 14 || b.x >= L.W - 14) {
            b.x = clamp(b.x, 14, L.W - 14);
            b.vx = -b.vx;
            b.bounces += 1;
            this._spawnSparks(b.x, b.y, '#c49a6c', 7);
            Audio.playWoodClank();
            if (b.bounces > 2) {
              done = true;
              break;
            }
          }

          // Check straight-line target hit across ALL rows! Golden full-power shot pierces into 1 extra row!
          const hit = this._findTargetCollision(b.x, b.y, b.r, b.hitRows);
          if (hit) {
            this._handleTargetHit(hit, b);
            if (b.hitRows) b.hitRows.add(hit.row.rowIdx);
            b.pierceLeft = (b.pierceLeft || 1) - 1;
            if (b.pierceLeft <= 0 || hit.row.rowIdx === 0) {
              done = true;
              break;
            }
          }

          // Missed off top wooden awning
          if (b.y < L.awningH + 4 || b.y > L.H + 30) {
            if (!b.hitRows || b.hitRows.size === 0) {
              this._spawnSparks(clamp(b.x, 16, L.W - 16), L.awningH + 8, '#c49a6c', 9);
              this.ricochets.push({
                x: clamp(b.x, 16, L.W - 16),
                y: L.awningH + 10,
                vx: -b.vx * 0.18,
                vy: 90,
                r: 5,
                life: 0.45,
              });
              this.popups.push({
                x: clamp(b.x, 52, L.W - 52),
                y: L.awningH + 28,
                text: 'コンッ…',
                sub: '',
                color: '#cbd5e1',
                life: 0.55,
                maxLife: 0.55,
              });
              Audio.playWoodClank();
              if (this.callbacks.onMiss) this.callbacks.onMiss();
            }
            done = true;
            break;
          }
        }

        b.trail.push({ x: b.x, y: b.y });
        if (b.trail.length > 7) b.trail.shift();

        if (done) {
          this.balls.splice(i, 1);
          if (this.balls.length === 0 && this.mode === 'ura_forced' && this.callbacks.onForcedBallsSettled) {
            this.callbacks.onForcedBallsSettled();
          }
        }
      }

      // 360-degree thrown Clockwork Bombs (4-wall elastic reflection + fuse timer detonation!)
      const minBX = 16;
      const maxBX = L.W - 16;
      const minBY = L.awningH + 14;
      const maxBY = L.H - 16;
      for (let i = this.bombs.length - 1; i >= 0; i--) {
        const bm = this.bombs[i];
        const bSteps = 4;
        const bDt = dt / bSteps;
        for (let s = 0; s < bSteps; s++) {
          bm.x += bm.vx * bDt;
          bm.y += bm.vy * bDt;
          let bounced = false;
          if (bm.x <= minBX || bm.x >= maxBX) {
            bm.x = clamp(bm.x, minBX, maxBX);
            bm.vx = -bm.vx;
            bounced = true;
          }
          if (bm.y <= minBY || bm.y >= maxBY) {
            bm.y = clamp(bm.y, minBY, maxBY);
            bm.vy = -bm.vy;
            bounced = true;
          }
          if (bounced) {
            this._spawnSparks(bm.x, bm.y, '#fb923c', 6);
            Audio.playWoodClank();
          }
        }
        bm.rot += bm.vrot * dt;
        bm.fuse -= dt;
        bm.trail.push({ x: bm.x, y: bm.y });
        if (bm.trail.length > 10) bm.trail.shift();
        if (Math.random() < 0.65) {
          this.particles.push({
            x: bm.x + (Math.random() - 0.5) * 8,
            y: bm.y + (Math.random() - 0.5) * 8,
            vx: (Math.random() - 0.5) * 80,
            vy: -40 - Math.random() * 60,
            size: 3,
            color: Math.random() > 0.5 ? '#fde047' : '#ff6b00',
            life: 0.24,
            maxLife: 0.24,
          });
        }
        if (bm.fuse <= 0) {
          this._detonateBomb(bm, L);
          this.bombs.splice(i, 1);
        }
      }

      // Falling targets
      for (let i = this.fallingTargets.length - 1; i >= 0; i--) {
        const f = this.fallingTargets[i];
        f.vy += 680 * dt;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.rot += f.vrot * dt;
        f.alpha -= dt * 1.45;
        if (f.alpha <= 0 || f.y > L.H + 80) this.fallingTargets.splice(i, 1);
      }

      for (let i = this.ricochets.length - 1; i >= 0; i--) {
        const rc = this.ricochets[i];
        rc.vy += 580 * dt;
        rc.x += rc.vx * dt;
        rc.y += rc.vy * dt;
        rc.life -= dt;
        if (rc.life <= 0) this.ricochets.splice(i, 1);
      }

      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.vy += 420 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.life -= dt;
        if (p.life <= 0) this.particles.splice(i, 1);
      }

      for (let i = this.rings.length - 1; i >= 0; i--) {
        const r = this.rings[i];
        r.life -= dt;
        const prog = 1 - Math.max(0, r.life / r.maxLife);
        r.r = 8 + (r.maxR - 8) * prog;
        if (r.life <= 0) this.rings.splice(i, 1);
      }

      for (let i = this.popups.length - 1; i >= 0; i--) {
        const pop = this.popups[i];
        pop.y -= 26 * dt;
        pop.life -= dt;
        if (pop.life <= 0) this.popups.splice(i, 1);
      }

      if (this.shakeTime > 0) this.shakeTime = Math.max(0, this.shakeTime - dt);
      if (this.recoil > 0) this.recoil = Math.max(0, this.recoil - dt * 7);
    }

    _drawBackground(ctx, L) {
      ctx.fillStyle = '#231511';
      ctx.fillRect(0, 0, L.W, L.H);

      const plankH = 26;
      for (let y = L.awningH; y < L.H - L.slingZoneH; y += plankH) {
        ctx.fillStyle = Math.floor(y / plankH) % 2 === 0 ? '#2b1a14' : '#251611';
        ctx.fillRect(0, y, L.W, plankH - 2);
        ctx.fillStyle = '#180d0a';
        ctx.fillRect(0, y + plankH - 2, L.W, 2);
      }

      // Side wooden bank-shot pillars
      ctx.fillStyle = '#4c2c16';
      ctx.fillRect(0, L.awningH, 10, L.H);
      ctx.fillRect(L.W - 10, L.awningH, 10, L.H);
      ctx.fillStyle = '#8b5a2b';
      ctx.fillRect(8, L.awningH, 2, L.H);
      ctx.fillRect(L.W - 10, L.awningH, 2, L.H);

      const g1 = ctx.createRadialGradient(34, L.awningH + 22, 4, 34, L.awningH + 22, 90);
      g1.addColorStop(0, 'rgba(255, 184, 0, 0.22)');
      g1.addColorStop(1, 'rgba(255, 184, 0, 0)');
      ctx.fillStyle = g1;
      ctx.fillRect(0, L.awningH, 130, 120);

      const g2 = ctx.createRadialGradient(L.W - 34, L.awningH + 22, 4, L.W - 34, L.awningH + 22, 90);
      g2.addColorStop(0, 'rgba(255, 184, 0, 0.22)');
      g2.addColorStop(1, 'rgba(255, 184, 0, 0)');
      ctx.fillStyle = g2;
      ctx.fillRect(L.W - 130, L.awningH, 130, 120);
    }

    _drawAwningAndBanner(ctx, L) {
      const stripeW = clamp(Math.round(L.W / 12), 24, 42);
      const count = Math.ceil(L.W / stripeW) + 1;
      for (let i = 0; i < count; i++) {
        const sx = i * stripeW;
        ctx.fillStyle = i % 2 === 0 ? '#c82333' : '#fef3c7';
        ctx.fillRect(sx, 0, stripeW, L.awningH - 4);
        ctx.fillStyle = i % 2 === 0 ? '#8e1622' : '#d6c69c';
        ctx.fillRect(sx, L.awningH - 4, stripeW, 4);
      }
      ctx.fillStyle = '#090b10';
      ctx.fillRect(0, L.awningH, L.W, 2);
    }

    _drawTargetItem(ctx, x, y, w, h, item, scale = 1) {
      const isDemerit = item.kind === 'demerit' && Boolean(item.curse);
      const isDud = item.kind === 'dud';
      const rar = isDemerit
        ? { label: '呪い', color: '#f43f5e' }
        : isDud
        ? { label: 'ハズレ', color: '#94a3b8' }
        : Data.RARITY[item.rarity || 'R'];
      ctx.save();
      ctx.translate(x + w * 0.5, y + h);
      ctx.scale(scale, scale);
      ctx.translate(-(w * 0.5), -h);

      if (isDud) {
        // Weathered wooden junk/dud target (unmistakably muted so players can aim around it!)
        ctx.fillStyle = '#261b15';
        ctx.fillRect(Math.round(w * 0.16), h - 1, Math.round(w * 0.68), 6);
        ctx.fillStyle = '#57463b';
        ctx.fillRect(Math.round(w * 0.2), h - 2, Math.round(w * 0.6), 4);

        ctx.fillStyle = '#141110';
        ctx.fillRect(1, 2, w - 2, h - 4);
        ctx.fillStyle = '#312925';
        ctx.fillRect(3, 4, w - 6, h - 8);
        ctx.strokeStyle = '#6b5e55';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(3, 4, w - 6, h - 8);

        // Top muted badge
        ctx.fillStyle = '#574d47';
        ctx.fillRect(3, 4, w - 6, 11);
        ctx.fillStyle = '#e7dfd8';
        ctx.font = 'bold 8px DotGothic16, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('ハズレ', w * 0.5, 9.5, w - 6);

        // Pixelated cracked cross mark in sunken wood box
        const cx = Math.round(w * 0.5);
        const cy = Math.round(h * 0.52);
        const arm = Math.max(6, Math.round(Math.min(w, h) * 0.17));
        ctx.strokeStyle = item.clue ? 'rgba(139, 126, 116, 0.45)' : '#8b7e74';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(cx - arm, cy - arm);
        ctx.lineTo(cx + arm, cy + arm);
        ctx.moveTo(cx + arm, cy - arm);
        ctx.lineTo(cx - arm, cy + arm);
        ctx.stroke();

        // ~1% subtle scratched secret hint graffiti on wooden DUD board ("よくみると…")!
        if (item.clue && Array.isArray(item.clue.lines)) {
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(-0.045);
          ctx.fillStyle = 'rgba(235, 224, 198, 0.62)';
          ctx.font = 'bold 6.5px DotGothic16, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const lines = item.clue.lines;
          const lh = 7.5;
          const startY = -((lines.length - 1) * lh) * 0.5;
          for (let li = 0; li < lines.length; li++) {
            ctx.fillText(lines[li], 0, startY + li * lh, w - 8);
          }
          ctx.restore();
        }

        // Bottom scrap nameplate
        ctx.fillStyle = 'rgba(18, 14, 12, 0.88)';
        ctx.fillRect(4, h - 14, w - 8, 10);
        ctx.fillStyle = item.clue ? '#d6c6a8' : '#a89f97';
        ctx.font = '8px DotGothic16, monospace';
        ctx.fillText(item.clue ? '…？' : 'スカ…', w * 0.5, h - 8.5, w - 8);

        ctx.restore();
        return;
      }

      if (isDemerit) {
        // Menacing dark-crimson cursed demerit target (clearly distinguishable so player can dodge it!)
        ctx.fillStyle = '#3b0712';
        ctx.fillRect(Math.round(w * 0.14), h - 2, Math.round(w * 0.72), 7);
        ctx.fillStyle = '#e11d48';
        ctx.fillRect(Math.round(w * 0.18), h - 3, Math.round(w * 0.64), 4);

        ctx.fillStyle = '#1f0610';
        ctx.fillRect(2, 2, w - 4, h - 5);
        const pulse = 0.22 + 0.12 * Math.sin(this.time * 6 + x * 0.05);
        ctx.fillStyle = `rgba(244, 63, 94, ${pulse.toFixed(2)})`;
        ctx.fillRect(4, 4, w - 8, h - 9);

        ctx.strokeStyle = '#f43f5e';
        ctx.lineWidth = 2.5;
        ctx.strokeRect(2, 2, w - 4, h - 5);

        ctx.fillStyle = '#e11d48';
        ctx.fillRect(2, 2, w - 4, 12);
        ctx.fillStyle = '#fff1f2';
        ctx.font = 'bold 8px DotGothic16, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('呪い', w * 0.5, 8.5, w - 6);

        const curseImg = this._getSprite(`assets/pixel/curses/${item.curse.id}.png`);
        if (curseImg) {
          const spSize = Math.min(w - 14, h - 28, 30);
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(
            curseImg,
            Math.round((w - spSize) * 0.5),
            Math.round(14 + (h - 28 - spSize) * 0.5),
            spSize,
            spSize
          );
        } else {
          ctx.fillStyle = '#fecdd3';
          ctx.font = `${Math.max(18, Math.round(h * 0.34))}px sans-serif`;
          ctx.fillText(item.curse.icon || '💀', w * 0.5, h * 0.49);
        }

        ctx.fillStyle = '#fda4af';
        ctx.font = 'bold 8px DotGothic16, monospace';
        ctx.fillText(item.curse.name, w * 0.5, h - 11, w - 8);
        ctx.restore();
        return;
      }

      if (item.kind === 'charm' && item.charmTemplate) {
        // Hanging rare collectible charm target on velvet jewel stand!
        const sway = Math.sin(this.time * 4.2 + x * 0.04) * 0.09;
        // Pedestal base
        ctx.fillStyle = '#3b1528';
        ctx.fillRect(Math.round(w * 0.14), h - 2, Math.round(w * 0.72), 7);
        ctx.fillStyle = '#db2777';
        ctx.fillRect(Math.round(w * 0.18), h - 3, Math.round(w * 0.64), 4);

        // Glowing jewel backdrop
        ctx.fillStyle = '#1b1030';
        ctx.fillRect(2, 2, w - 4, h - 5);
        ctx.fillStyle = `${rar.color}30`;
        ctx.fillRect(4, 4, w - 8, h - 9);

        // Sparkling double border
        ctx.strokeStyle = rar.color;
        ctx.lineWidth = 2;
        ctx.strokeRect(2, 2, w - 4, h - 5);

        // Top crown-cap badge
        ctx.fillStyle = rar.color;
        ctx.fillRect(2, 2, w - 4, 12);
        ctx.fillStyle = '#090b10';
        ctx.font = 'bold 8px DotGothic16, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`👑${rar.label}キャップ`, w * 0.5, 8.5, w - 6);

        // Crisp upright pixel crown cap sprite (no tacky dangle sway!)
        const sp = this._getSprite(`assets/pixel/charms/${item.charmTemplate.id}.png`);
        const artSize = Math.max(24, Math.min(w - 8, h - 24));
        ctx.save();
        ctx.translate(w * 0.5, 14);
        if (sp && sp.complete && sp.naturalWidth > 0) {
          ctx.drawImage(sp, Math.round(-artSize * 0.5), 2, artSize, artSize);
        } else {
          ctx.fillStyle = '#ffffff';
          ctx.font = '22px sans-serif';
          ctx.fillText(item.charmTemplate.icon, 0, artSize * 0.5);
        }
        ctx.restore();

        // Bottom label
        ctx.fillStyle = 'rgba(11, 8, 22, 0.9)';
        ctx.fillRect(3, h - 14, w - 6, 11);
        ctx.fillStyle = '#fde68a';
        ctx.font = '8px DotGothic16, monospace';
        ctx.fillText('リューズ装飾', w * 0.5, h - 8.5, w - 8);
      } else if (item.part) {
        // MTG-style 5-Color Trading Card target on wooden stand!
        const part = item.part;
        const arch = Data.ARCHETYPES[part.archetype] || Data.ARCHETYPES.early;
        ctx.fillStyle = '#3b210e';
        ctx.fillRect(Math.round(w * 0.14), h - 1, Math.round(w * 0.72), 6);
        ctx.fillStyle = '#8b5a2b';
        ctx.fillRect(Math.round(w * 0.18), h - 2, Math.round(w * 0.64), 4);

        // Outer black MTG border + inner 5-color archetype frame
        ctx.fillStyle = '#07080d';
        ctx.fillRect(0, 0, w, h - 2);
        ctx.fillStyle = arch.frameDark;
        ctx.fillRect(2, 2, w - 4, h - 6);
        ctx.fillStyle = arch.frameLight;
        ctx.fillRect(2, 2, w - 4, 13);

        if (part.rarity === 'UR' || part.rarity === 'SSR') {
          const shine = ((this.time * 48 + x) % (w + h)) - h * 0.5;
          ctx.fillStyle = 'rgba(255,255,255,0.2)';
          ctx.fillRect(clamp(Math.round(shine), 2, w - 8), 2, 5, h - 6);
        }

        // Colored pinline border
        ctx.strokeStyle = rar.color;
        ctx.lineWidth = 1.5;
        ctx.strokeRect(2, 2, w - 4, h - 6);

        // Rarity badge + archetype accent dot
        const badgeW = part.rarity.length > 2 ? 23 : 17;
        ctx.fillStyle = rar.color;
        ctx.fillRect(3, 3, badgeW, 10);
        ctx.fillStyle = '#090b10';
        ctx.font = 'bold 6.5px "Press Start 2P", DotGothic16, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(rar.label, 3 + badgeW * 0.5, 8.2);

        ctx.fillStyle = arch.accent;
        ctx.fillRect(w - 10, 4, 6, 6);

        // Card sprite inside sunken art window
        const artSize = Math.max(20, Math.min(w - 12, h - 25));
        const artX = Math.round((w - artSize) * 0.5);
        const artY = Math.round(14 + (h - 28 - artSize) * 0.5);
        ctx.fillStyle = '#0b0e18';
        ctx.fillRect(4, 14, w - 8, h - 28);
        const sp = this._getSprite(`assets/pixel/cards/${part.id}.png`);
        if (sp && sp.complete && sp.naturalWidth > 0) {
          ctx.drawImage(sp, artX, artY, artSize, artSize);
        }

        // Crisp 16-bit RPG "E" badge when this card is currently equipped (starter deck in Title Shateki, or active build in Bonus/Forced Shateki!)
        const isEquipped = Boolean(this._frameEquippedIds && this._frameEquippedIds.has(part.id));
        if (isEquipped) {
          ctx.strokeStyle = '#34d399';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(4.5, 14.5, w - 9, h - 29);

          const ew = 13;
          const eh = 12;
          const ex = w - ew - 3;
          const ey = 15;
          ctx.fillStyle = '#06281c';
          ctx.fillRect(ex - 1, ey - 1, ew + 2, eh + 2);
          ctx.fillStyle = '#10b981';
          ctx.fillRect(ex, ey, ew, eh);
          ctx.strokeStyle = '#fef08a';
          ctx.lineWidth = 1;
          ctx.strokeRect(ex + 0.5, ey + 0.5, ew - 1, eh - 1);
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 7.5px "Press Start 2P", DotGothic16, monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('E', ex + ew * 0.5 + 0.5, ey + eh * 0.5 + 0.5);
        }

        // Bottom nameplate bar
        ctx.fillStyle = 'rgba(7, 9, 16, 0.92)';
        ctx.fillRect(3, h - 14, w - 6, 10);
        ctx.fillStyle = '#f8fafc';
        ctx.font = `${w < 48 ? 7.5 : 8.5}px DotGothic16, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const shortName = part.name.length > 6 ? part.name.slice(0, 6) : part.name;
        ctx.fillText(shortName, w * 0.5, h - 8.5, w - 8);
      }

      ctx.restore();
    }

    _drawShelvesAndTargets(ctx, L) {
      this._frameEquippedIds = this.callbacks.getEquippedPartIds ? this.callbacks.getEquippedPartIds() : null;
      for (const row of this.rows) {
        const sy = row.shelfY;

        ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
        ctx.fillRect(10, sy + 9, L.W - 20, 6);
        ctx.fillStyle = '#5a3519';
        ctx.fillRect(10, sy, L.W - 20, 10);
        ctx.fillStyle = '#945f32';
        ctx.fillRect(10, sy, L.W - 20, 3);
        ctx.fillStyle = '#331c0b';
        ctx.fillRect(10, sy + 8, L.W - 20, 2);

        const step = 28;
        const shift = (((this.time * row.speed * row.dir) % step) + step) % step;
        ctx.fillStyle = 'rgba(255, 227, 130, 0.25)';
        for (let bx = 14 + shift - step; bx < L.W - 14; bx += step) {
          if (bx >= 12 && bx <= L.W - 18) ctx.fillRect(Math.round(bx), sy + 4, 6, 2);
        }

        ctx.fillStyle = row.rowIdx === 0 ? '#ffb800' : row.rowIdx === 1 ? '#00e5ff' : '#00e68a';
        ctx.font = 'bold 8.5px DotGothic16, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(row.label, 14, sy - row.cardH - 5 > L.top ? sy - row.cardH - 2 : sy - 2);

        ctx.save();
        ctx.beginPath();
        ctx.rect(10, L.awningH + L.bannerH + 2, L.W - 20, L.H);
        ctx.clip();

        for (const item of row.items) {
          if (!item.alive) continue;
          const r = this._getTargetRect(row, item);
          if (r.x + r.w < 4 || r.x > L.W - 4) continue;
          this._drawTargetItem(ctx, Math.round(r.x), Math.round(r.y), row.cardW, row.cardH, item, item.popScale);
        }
        ctx.restore();
      }
    }

    _drawFallingTargets(ctx) {
      for (const f of this.fallingTargets) {
        ctx.save();
        ctx.globalAlpha = clamp(f.alpha, 0, 1);
        ctx.translate(f.x, f.y);
        ctx.rotate(f.rot);
        this._drawTargetItem(ctx, -f.w * 0.5, -f.h * 0.5, f.w, f.h, f, 1);
        ctx.restore();
      }
    }

    _drawSlingshotAndAim(ctx, L) {
      const counterTop = L.H - L.slingZoneH + 10;
      ctx.fillStyle = '#3c2110';
      ctx.fillRect(0, counterTop, L.W, L.H - counterTop);
      ctx.fillStyle = '#7c4c26';
      ctx.fillRect(0, counterTop, L.W, 5);
      ctx.fillStyle = '#180c06';
      ctx.fillRect(0, counterTop + 5, L.W, 2);

      const slingSize = clamp(Math.round(L.slingZoneH * 0.92), 64, 96);
      const slingX = L.slingX;
      const recoilShift = Math.round(this.recoil * 9);
      const slingTopY = Math.round(L.slingY - slingSize * 0.36 - recoilShift);

      // Draw pixel wooden slingshot frame
      if (this.slingshotImg && this.slingshotImg.complete && this.slingshotImg.naturalWidth > 0) {
        ctx.drawImage(this.slingshotImg, Math.round(slingX - slingSize * 0.5), slingTopY, slingSize, slingSize);
      }

      const aiming = this.pullValid || this.keyAimMode;
      const pwr = this.isPulling ? this.pullPower : this.keyPower;
      const forkLeftX = slingX - Math.round(slingSize * 0.24);
      const forkRightX = slingX + Math.round(slingSize * 0.24);
      const forkY = slingTopY + Math.round(slingSize * 0.24);

      const costInfo = this._getCurrentCostInfo();
      const isRunMode = this.mode === 'run';
      const isForcedMode = this.mode === 'ura_forced';
      const isBombMode = Boolean(this.bombMode && !isForcedMode);

      if (isBombMode) {
        // 360-degree antique brass compass ring around the slingshot!
        const compassR = Math.round(slingSize * 0.56);
        ctx.save();
        ctx.strokeStyle = 'rgba(251, 146, 60, 0.65)';
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.arc(slingX, L.slingY - 10, compassR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        for (let t = 0; t < 8; t++) {
          const ta = (t * Math.PI) / 4;
          ctx.fillStyle = t % 2 === 0 ? '#fde047' : '#fb923c';
          ctx.fillRect(
            Math.round(slingX + Math.cos(ta) * compassR - 1.5),
            Math.round(L.slingY - 10 + Math.sin(ta) * compassR - 1.5),
            3,
            3
          );
        }
        ctx.restore();
      }

      if (aiming && isBombMode) {
        const stretchLen = 14 + pwr * 42;
        const vib = Math.sin(this.time * 48) * 1.1;
        const pouchX = slingX - Math.cos(this.launchAngle) * stretchLen + vib;
        const pouchY = L.slingY - 10 - Math.sin(this.launchAngle) * stretchLen;
        const traced = this._traceBombPath(slingX, L.slingY - 12, this.launchAngle, pwr, L);

        // Draw 360° bouncing bomb throw arc dots!
        for (let dIdx = 0; dIdx < traced.dots.length; dIdx++) {
          const pt = traced.dots[dIdx];
          const alpha = Math.max(0.28, (1 - dIdx / (traced.dots.length + 3)) * 0.95);
          ctx.fillStyle = '#090b10';
          ctx.fillRect(Math.round(pt.x - 3), Math.round(pt.y - 3), 6, 6);
          ctx.fillStyle = dIdx % 2 === 0 ? `rgba(253, 224, 71, ${alpha})` : `rgba(251, 146, 60, ${alpha})`;
          ctx.fillRect(Math.round(pt.x - 2), Math.round(pt.y - 2), 4, 4);
        }

        // Pulsing AoE Blast Radius Preview at the exact detonation coordinates!
        const pulseR = traced.blastRadius + Math.sin(this.time * 10) * 2.5;
        ctx.save();
        ctx.fillStyle = 'rgba(255, 80, 20, 0.16)';
        ctx.beginPath();
        ctx.arc(traced.detX, traced.detY, pulseR, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fb923c';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([7, 5]);
        ctx.beginPath();
        ctx.arc(traced.detX, traced.detY, pulseR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(traced.detX - 8, traced.detY);
        ctx.lineTo(traced.detX + 8, traced.detY);
        ctx.moveTo(traced.detX, traced.detY - 8);
        ctx.lineTo(traced.detX, traced.detY + 8);
        ctx.stroke();

        // Highlight every non-DUD prize currently inside the predicted blast radius!
        const brSq = traced.blastRadius * traced.blastRadius;
        for (const row of this.rows) {
          for (const item of row.items) {
            if (!item.alive || item.kind === 'dud') continue;
            const r = this._getTargetRect(row, item);
            const cx = clamp(traced.detX, r.x, r.x + r.w);
            const cy = clamp(traced.detY, r.y, r.y + r.h);
            if ((traced.detX - cx) ** 2 + (traced.detY - cy) ** 2 <= brSq) {
              ctx.strokeStyle = '#fde047';
              ctx.lineWidth = 2.5;
              ctx.strokeRect(Math.round(r.x - 3), Math.round(r.y - 3), Math.round(r.w + 6), Math.round(r.h + 6));
            }
          }
        }
        ctx.restore();

        // Stretched fiery bands + Clockwork Bomb sprite seated in pouch!
        ctx.strokeStyle = '#090b10';
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(forkLeftX, forkY);
        ctx.lineTo(pouchX, pouchY);
        ctx.lineTo(forkRightX, forkY);
        ctx.stroke();
        ctx.strokeStyle = '#f97316';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(forkLeftX, forkY);
        ctx.lineTo(pouchX, pouchY);
        ctx.lineTo(forkRightX, forkY);
        ctx.stroke();

        const bombImg = this._getSprite('assets/pixel/icons/ui_bomb.png');
        if (bombImg && bombImg.complete && bombImg.naturalWidth > 0) {
          ctx.drawImage(bombImg, Math.round(pouchX - 13), Math.round(pouchY - 13), 26, 26);
        } else {
          ctx.fillStyle = '#f97316';
          ctx.beginPath();
          ctx.arc(pouchX, pouchY, 9, 0, Math.PI * 2);
          ctx.fill();
        }

        // 360-degree angle readout + throw power meter!
        const deg360 = ((Math.round((this.launchAngle * 180) / Math.PI) + 90) % 360 + 360) % 360;
        const barW = 84;
        const barH = 8;
        const bx = slingX + slingSize * 0.5;
        const by = L.slingY + 8;
        if (bx + barW < L.W - 6) {
          ctx.fillStyle = '#fde047';
          ctx.font = 'bold 9.5px DotGothic16, monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText(`💣 360° ${deg360}°`, bx, by - 2);
          ctx.fillStyle = '#090b10';
          ctx.fillRect(bx, by, barW, barH);
          ctx.fillStyle = '#f97316';
          ctx.fillRect(bx + 1, by + 1, Math.round((barW - 2) * pwr), barH - 2);
          ctx.strokeStyle = '#fde047';
          ctx.lineWidth = 1;
          ctx.strokeRect(bx, by, barW, barH);
        }
      } else if (aiming) {
        const isHighLob = pwr >= 0.8;
        const stretchLen = 14 + pwr * 42;
        const vib = isHighLob ? Math.sin(this.time * 55) * 1.3 : 0;
        const pouchX = slingX - Math.cos(this.launchAngle) * stretchLen + vib;
        const pouchY = L.slingY - 10 - Math.sin(this.launchAngle) * stretchLen;

        // Full-length trajectory sight line with wall-bounce preview & live target lock-on!
        const spreadRad = (this._getSpreadDeg(this.shotCount) * Math.PI) / 180;
        let guideRays;
        if (isForcedMode && this.shotCount > 1) {
          guideRays = [];
          for (let gi = 0; gi < this.shotCount; gi++) {
            guideRays.push(gi / (this.shotCount - 1) - 0.5);
          }
        } else {
          guideRays = this.shotCount === 1 ? [0] : this.shotCount === 3 ? [-0.5, 0, 0.5] : [-0.5, -0.25, 0, 0.25, 0.5];
        }
        const maxSightDist = Math.hypot(L.W, L.H) * 0.95;

        for (const frac of guideRays) {
          const rayAng = clamp(this.launchAngle + frac * spreadRad, (-166 * Math.PI) / 180, (-14 * Math.PI) / 180);
          const isCenter = Math.abs(frac) < 0.08;
          const traced = this._traceAimTrajectory(
            slingX + frac * 14,
            L.slingY - 12,
            rayAng,
            L,
            isCenter || isForcedMode ? maxSightDist * (isCenter ? 1 : 0.78) : maxSightDist * 0.65
          );
          const hitIsDemerit = Boolean(traced.lockedHit && traced.lockedHit.item && traced.lockedHit.item.kind === 'demerit');
          for (let dIdx = 0; dIdx < traced.dots.length; dIdx++) {
            const pt = traced.dots[dIdx];
            const alpha = Math.max(0.24, (1 - dIdx / (traced.dots.length + 5)) * (isCenter ? 0.95 : isForcedMode ? 0.62 : 0.55));
            const sz = isCenter ? 5 : 3.5;
            ctx.fillStyle = '#090b10';
            ctx.fillRect(Math.round(pt.x - sz * 0.5 - 1), Math.round(pt.y - sz * 0.5 - 1), sz + 2, sz + 2);
            ctx.fillStyle = hitIsDemerit
              ? `rgba(244, 63, 94, ${alpha})`
              : isHighLob
              ? `rgba(255, 208, 70, ${alpha})`
              : `rgba(0, 229, 255, ${alpha})`;
            ctx.fillRect(Math.round(pt.x - sz * 0.5), Math.round(pt.y - sz * 0.5), sz, sz);
          }

          // Highlight locked-on targets: crimson warning for Demerit Curses, neon green/gold for Merits!
          if ((isCenter || isForcedMode) && traced.lockedHit) {
            const r = traced.lockedHit.rect;
            ctx.save();
            ctx.strokeStyle = hitIsDemerit ? '#f43f5e' : isHighLob ? '#fde047' : '#00e68a';
            ctx.lineWidth = hitIsDemerit ? 2.5 : isCenter ? 2.5 : 1.8;
            ctx.strokeRect(Math.round(r.x - 3), Math.round(r.y - 3), Math.round(r.w + 6), Math.round(r.h + 6));
            ctx.restore();
          }
        }

        // Stretched rubber bands pulling backward!
        ctx.strokeStyle = '#090b10';
        ctx.lineWidth = 7;
        ctx.beginPath();
        ctx.moveTo(forkLeftX, forkY);
        ctx.lineTo(pouchX, pouchY);
        ctx.lineTo(forkRightX, forkY);
        ctx.stroke();

        ctx.strokeStyle = isHighLob ? '#ffb800' : '#dc2626';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(forkLeftX, forkY);
        ctx.lineTo(pouchX, pouchY);
        ctx.lineTo(forkRightX, forkY);
        ctx.stroke();

        // Steel pachinko ball cluster seated in pouch!
        const visualBalls = isForcedMode
          ? Math.min(5, Math.max(2, Math.ceil(this.shotCount / 2)))
          : this.shotCount >= 5
          ? 3
          : this.shotCount >= 3
          ? 2
          : 1;
        for (let vb = 0; vb < visualBalls; vb++) {
          const ox = (vb - (visualBalls - 1) / 2) * (visualBalls >= 4 ? 5.5 : 7);
          ctx.fillStyle = '#090b10';
          ctx.beginPath();
          ctx.arc(pouchX + ox, pouchY, isHighLob ? 9.5 : 8.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = isHighLob ? '#fde047' : '#cbd5e1';
          ctx.beginPath();
          ctx.arc(pouchX + ox, pouchY, isHighLob ? 7.5 : 6.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(Math.round(pouchX + ox - 3), Math.round(pouchY - 3), 3, 3);
        }

        // Compact power, spread count & auto-pay cost readout next to slingshot
        const degFromUp = Math.round(((this.launchAngle + Math.PI / 2) * 180) / Math.PI);
        const barW = 84;
        const barH = 8;
        const bx = slingX + slingSize * 0.5;
        const by = L.slingY + 8;
        if (bx + barW < L.W - 6) {
          ctx.fillStyle = isHighLob ? '#fde047' : '#a5f3fc';
          ctx.font = 'bold 9.5px DotGothic16, monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          const costTag = isForcedMode
            ? `一括${costInfo.ballsLeft || this.shotCount}玉!`
            : isRunMode
            ? `-${costInfo.scoreCost}点`
            : costInfo.ptCost === 0
            ? '無料'
            : `${costInfo.ptCost}PT`;
          ctx.fillText(
            isHighLob ? `🔥貫通×${this.shotCount} (${costTag})` : `×${this.shotCount} ${degFromUp}° (${costTag})`,
            bx,
            by - 2
          );
          ctx.fillStyle = '#090b10';
          ctx.fillRect(bx, by, barW, barH);
          ctx.fillStyle = isHighLob ? '#ffb800' : '#00e5ff';
          ctx.fillRect(bx + 1, by + 1, Math.round((barW - 2) * pwr), barH - 2);
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(bx + Math.round(barW * 0.8), by - 1, 2, barH + 2);
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1;
          ctx.strokeRect(bx, by, barW, barH);
        }
      } else {
        // Minimal centered cue over counter showing automatic payment cost!
        const pulse = 0.74 + 0.26 * Math.sin(this.time * 4.6);
        ctx.save();
        ctx.globalAlpha = pulse;
        const bw = Math.min(L.W - 24, 286);
        const bx = Math.round((L.W - bw) * 0.5);
        const by = Math.round(counterTop - 24);
        ctx.fillStyle = 'rgba(15, 19, 34, 0.92)';
        ctx.fillRect(bx, by, bw, 20);
        const warnBelow = isRunMode && costInfo.canAfford && costInfo.wouldDropBelowQuota;
        ctx.strokeStyle = !costInfo.canAfford ? '#ff3355' : warnBelow ? '#ffb800' : isForcedMode ? '#f43f5e' : '#00e5ff';
        ctx.lineWidth = 2;
        ctx.strokeRect(bx, by, bw, 20);
        ctx.fillStyle = !costInfo.canAfford ? '#fecdd3' : warnBelow ? '#fde68a' : isForcedMode ? '#fecdd3' : '#a5f3fc';
        ctx.font = 'bold 10px DotGothic16, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        let cueText;
        if (isBombMode) {
          cueText = '💣 360°ボム準備OK！ 好きな角度へ引っ張って投擲！';
          ctx.strokeStyle = '#f97316';
          ctx.fillStyle = '#fde047';
        } else if (isForcedMode) {
          cueText = costInfo.canAfford
            ? `🌑 引っ張って全${costInfo.ballsLeft || 0}玉を一括発射！（呪いを避けろ！）`
            : '✅ 一括発射完了！下の「▶ 次ステージへ」を押そう';
        } else if (isRunMode) {
          if (!costInfo.canAfford) {
            cueText = `削れる点数不足（×${this.shotCount}には ${costInfo.scoreCost}点 必要）`;
          } else if (warnBelow) {
            cueText = `⚠️ 発射でノルマ未満（-${costInfo.scoreCost}点・残回数で回収）`;
          } else {
            cueText = `↓ 引っ張って発射（×${this.shotCount}・スコア -${costInfo.scoreCost}点）`;
          }
        } else {
          const costStr = costInfo.ptCost === 0 ? '無料玉使用' : `自動${costInfo.ptCost}PT`;
          cueText = costInfo.canAfford
            ? `↓ 引っ張って発射（×${this.shotCount}・${costStr}）`
            : `PT不足（×${this.shotCount}には ${costInfo.ptCost}PT 必要）`;
        }
        ctx.fillText(cueText, L.W * 0.5, by + 10, bw - 16);
        ctx.restore();
      }
    }

    _drawBalls(ctx) {
      for (const rc of this.ricochets) {
        ctx.fillStyle = '#94a3b8';
        ctx.beginPath();
        ctx.arc(rc.x, rc.y, rc.r, 0, Math.PI * 2);
        ctx.fill();
      }

      for (const b of this.balls) {
        const isGold = Boolean(b.lobToTop);
        for (let i = 0; i < b.trail.length; i++) {
          const tr = b.trail[i];
          const ratio = (i + 1) / (b.trail.length + 1);
          ctx.fillStyle = isGold
            ? `rgba(255, 208, 70, ${ratio * 0.55})`
            : `rgba(226, 232, 240, ${ratio * 0.42})`;
          ctx.beginPath();
          ctx.arc(tr.x, tr.y, b.r * ratio * 0.9, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.fillStyle = '#090b10';
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r + 1.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = isGold ? '#fde047' : '#cbd5e1';
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = isGold ? '#d97706' : '#64748b';
        ctx.beginPath();
        ctx.arc(b.x + 1.6, b.y + 1.6, b.r * 0.62, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(Math.round(b.x - 3), Math.round(b.y - 3), 3, 3);
      }

      // Render spinning thrown Clockwork Bombs with burning fuse aura!
      const bombImg = this.bombs.length > 0 ? this._getSprite('assets/pixel/icons/ui_bomb.png') : null;
      for (const bm of this.bombs) {
        for (let i = 0; i < bm.trail.length; i++) {
          const tr = bm.trail[i];
          const ratio = (i + 1) / (bm.trail.length + 1);
          ctx.fillStyle = `rgba(251, 146, 60, ${(ratio * 0.6).toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(tr.x, tr.y, 7 * ratio, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.save();
        ctx.translate(bm.x, bm.y);
        ctx.rotate(bm.rot);
        if (bombImg && bombImg.complete && bombImg.naturalWidth > 0) {
          ctx.drawImage(bombImg, -14, -14, 28, 28);
        } else {
          ctx.fillStyle = '#1e293b';
          ctx.beginPath();
          ctx.arc(0, 0, 10, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#fb923c';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    _drawEffects(ctx) {
      for (const r of this.rings) {
        ctx.save();
        ctx.globalAlpha = clamp(r.life / r.maxLife, 0, 1);
        ctx.strokeStyle = r.color;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      for (const p of this.particles) {
        ctx.save();
        ctx.globalAlpha = clamp(p.life / p.maxLife, 0, 1);
        ctx.fillStyle = p.color;
        ctx.fillRect(Math.round(p.x - p.size * 0.5), Math.round(p.y - p.size * 0.5), p.size, p.size);
        ctx.restore();
      }

      for (const pop of this.popups) {
        ctx.save();
        ctx.globalAlpha = clamp(pop.life / (pop.maxLife * 0.5), 0, 1);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = 'bold 12.5px DotGothic16, monospace';
        ctx.fillStyle = '#090b10';
        ctx.fillText(pop.text, Math.round(pop.x) + 2, Math.round(pop.y) + 2);
        ctx.fillStyle = pop.color;
        ctx.fillText(pop.text, Math.round(pop.x), Math.round(pop.y));
        if (pop.sub) {
          ctx.font = 'bold 9.5px DotGothic16, "Press Start 2P", monospace';
          ctx.fillStyle = '#090b10';
          ctx.fillText(pop.sub, Math.round(pop.x) + 1, Math.round(pop.y) + 14);
          ctx.fillStyle = '#fef3c7';
          ctx.fillText(pop.sub, Math.round(pop.x), Math.round(pop.y) + 13);
        }
        ctx.restore();
      }
    }

    _render() {
      const ctx = this.ctx;
      if (!ctx) return;
      const L = this._getLayout();

      ctx.save();
      ctx.scale(this.dpr, this.dpr);
      ctx.imageSmoothingEnabled = false;

      if (this.shakeTime > 0) {
        ctx.translate(
          Math.round((Math.random() - 0.5) * 2 * this.shakeMag),
          Math.round((Math.random() - 0.5) * 2 * this.shakeMag)
        );
      }

      this._drawBackground(ctx, L);
      this._drawShelvesAndTargets(ctx, L);
      this._drawFallingTargets(ctx);
      this._drawAwningAndBanner(ctx, L);
      this._drawSlingshotAndAim(ctx, L);
      this._drawBalls(ctx);
      this._drawEffects(ctx);

      ctx.restore();
    }

    _loop(now) {
      if (!this.active) return;
      const dt = Math.min(0.05, Math.max(0, (now - this.lastTs) / 1000));
      this.lastTs = now;
      this._update(dt);
      this._render();
      this.rafId = requestAnimationFrame(this._boundLoop);
    }
  }

  root.ChronoShateki = new ShatekiGame();
})(typeof globalThis !== 'undefined' ? globalThis : window);
