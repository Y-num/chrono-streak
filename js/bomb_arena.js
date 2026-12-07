(function (root) {
  'use strict';

  const Data = root.ChronoData;
  const Engine = root.ChronoEngine;
  const Audio = root.ChronoAudio;

  const RARITY_BORDER = {
    R: '#74d680',
    SR: '#38bdf8',
    SSR: '#c084fc',
    UR: '#fbbf24',
    CURSE: '#f43f5e',
    DUD: '#64748b',
  };

  const RARITY_BG = {
    R: '#163522',
    SR: '#112c42',
    SSR: '#2f1645',
    UR: '#45300b',
    DUD: '#1b1d24',
  };

  class ChronoBombArena {
    constructor() {
      this.canvas = null;
      this.ctx = null;
      this.callbacks = {};
      this.active = false;
      this.rafId = null;
      this.lastTs = 0;
      this.clockSec = 0;

      this.width = 480;
      this.height = 480;
      this.dpr = 1;

      this.targets = [];
      this.aimX = 0;
      this.aimY = -0.58; // world floor coordinates within radius <= 0.92
      this.blastRadius = 0.34;
      this.dragging = false;

      // Active thrown bomb (ballistic parabolic arc — explodes immediately on impact z <= 0!)
      this.flightBomb = null;
      this.explosions = [];
      this.particles = [];
      this.popCards = [];
      this.shakeTime = 0;
      this.shakeMag = 0;

      this.sprites = {};
      this._resizeBound = () => this.resize();
      this._loopBound = (ts) => this._loop(ts);
    }

    init(canvas, callbacks = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.callbacks = callbacks || {};
      this._bindPointerEvents();
      window.addEventListener('resize', this._resizeBound);
      this.resize();
    }

    _getSprite(src) {
      if (!src || typeof Image === 'undefined') return null;
      if (this.sprites[src]) return this.sprites[src];
      const img = new Image();
      img.src = src;
      this.sprites[src] = img;
      return img;
    }

    _getLayout() {
      const w = this.width;
      const h = this.height;
      // 3D elevated perspective pavilion: floor ellipse centered slightly low so high parabolic arcs fit cleanly!
      const cx = w * 0.5;
      const cy = h * 0.62;
      const rx = Math.min(w * 0.44, h * 0.49);
      const ry = rx * 0.54; // ~32-38° perspective tilt
      const zScale = rx * 0.92;
      return { w, h, cx, cy, rx, ry, zScale };
    }

    // Project 3D world coordinate (wx, wy, wz) -> 2D screen (sx, sy, scale) with true perspective foreshortening!
    _project(wx, wy, wz, L) {
      // wy in [-1 (far north), +1 (near south)]
      const persp = 1 + wy * 0.24;
      const sx = L.cx + wx * L.rx * persp;
      const sy = L.cy + wy * L.ry * (1 + wy * 0.08) - wz * L.zScale * persp;
      return { sx, sy, scale: persp };
    }

    // Inverse-project screen tap/drag (sx, sy) -> arena floor (wx, wy) clamped inside the 360° ring!
    _screenToFloor(sx, sy, L) {
      // Iterative 3-step exact inversion of perspective ground projection
      let wy = Engine.clamp((sy - L.cy) / Math.max(1, L.ry), -1.1, 1.1);
      for (let k = 0; k < 3; k++) {
        wy = Engine.clamp((sy - L.cy) / Math.max(1, L.ry * (1 + wy * 0.08)), -1.15, 1.15);
      }
      const persp = 1 + wy * 0.24;
      let wx = (sx - L.cx) / Math.max(1, L.rx * persp);
      const dist = Math.hypot(wx, wy);
      const maxR = 0.94;
      if (dist > maxR) {
        wx = (wx / dist) * maxR;
        wy = (wy / dist) * maxR;
      }
      return { wx, wy };
    }

    resize() {
      if (!this.canvas || !this.canvas.parentElement) return;
      const rect = this.canvas.parentElement.getBoundingClientRect();
      const w = Math.max(260, Math.floor(rect.width));
      const h = Math.max(260, Math.floor(rect.height));
      this.dpr = Math.min(2, window.devicePixelRatio || 1);
      this.width = w;
      this.height = h;
      this.canvas.width = Math.floor(w * this.dpr);
      this.canvas.height = Math.floor(h * this.dpr);
      this.canvas.style.width = `${w}px`;
      this.canvas.style.height = `${h}px`;
    }

    open(meta, { includeCharms = true } = {}) {
      this.active = true;
      this.flightBomb = null;
      this.explosions = [];
      this.particles = [];
      this.popCards = [];
      this.shakeTime = 0;
      this.dragging = false;
      this.aimX = 0;
      this.aimY = -0.58;
      this.populateRing(meta, { includeCharms });
      this.resize();
      this.lastTs = performance.now();
      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.rafId = requestAnimationFrame(this._loopBound);
      this._notifyAimChanged();
    }

    close() {
      this.active = false;
      this.dragging = false;
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    _rollNoDudRarity(rng = Math.random) {
      const r = rng() * 100;
      if (r < 2.5) return 'UR';
      if (r < 13.0) return 'SSR';
      if (r < 46.0) return 'SR';
      return 'R';
    }

    populateRing(meta, { includeCharms = true, rng = Math.random } = {}) {
      this.targets = [];
      const unlockedSet = new Set(
        meta && Array.isArray(meta.unlockedParts) && meta.unlockedParts.length > 0
          ? meta.unlockedParts
          : (Data.PARTS || []).map((p) => p.id)
      );
      const unlockedCards = (Data.PARTS || []).filter((p) => unlockedSet.has(p.id));
      const fallbackCards = unlockedCards.length > 0 ? unlockedCards : (Data.PARTS || []);
      const charmTemplates = Data.CHARM_TEMPLATES || [];

      const seenPartIds = new Set();
      const seenCharmTpls = new Set();

      // v67: 48 dense targets across 3 concentric 360° rings — ZERO DUDs (はずれなし)!
      // Inner: 10, Middle: 16, Outer: 22 => 48 real Cards & Crown Caps!
      const ringSpecs = [
        { count: 10, radius: 0.34, omega: 0.20, ringIdx: 0, charmSlots: [2, 7] },
        { count: 16, radius: 0.62, omega: -0.15, ringIdx: 1, charmSlots: [3, 11] },
        { count: 22, radius: 0.88, omega: 0.11, ringIdx: 2, charmSlots: [2, 9, 17] },
      ];

      let uidCounter = 0;
      for (const ring of ringSpecs) {
        const charmSlotSet = new Set(ring.charmSlots);
        for (let i = 0; i < ring.count; i++) {
          const angle =
            (i / ring.count) * Math.PI * 2 +
            (ring.ringIdx === 1 ? Math.PI / ring.count : ring.ringIdx === 2 ? Math.PI / (ring.count * 2) : 0);
          const tier = this._rollNoDudRarity(rng);
          const isCharm = includeCharms && charmTemplates.length > 0 && charmSlotSet.has(i);

          let rolled;
          if (isCharm) {
            const freshTpls = charmTemplates.filter((tpl) => !seenCharmTpls.has(tpl.id));
            const tplPool = freshTpls.length > 0 ? freshTpls : charmTemplates;
            const tpl = tplPool[Math.floor(rng() * tplPool.length)];
            if (tpl) seenCharmTpls.add(tpl.id);
            const charm = Engine.rollRandomCharm({
              rarity: tier,
              templateId: tpl ? tpl.id : null,
              shelfRow: ring.ringIdx === 2 ? 0 : 1,
              rng,
            });
            rolled = {
              kind: 'charm',
              charm,
              charmTemplate: tpl || null,
              rarity: charm.rarity,
              name: charm.name,
              icon: charm.icon,
              sprite: `assets/pixel/charms/${charm.templateId}.png`,
            };
          } else {
            let tierCards = fallbackCards.filter((p) => p.rarity === tier);
            if (tierCards.length === 0) {
              const order = tier === 'UR' ? ['SSR', 'SR', 'R'] : tier === 'SSR' ? ['SR', 'R'] : ['R', 'SR'];
              for (const fb of order) {
                tierCards = fallbackCards.filter((p) => p.rarity === fb);
                if (tierCards.length > 0) break;
              }
            }
            if (tierCards.length === 0) tierCards = fallbackCards;
            let fresh = tierCards.filter((p) => !seenPartIds.has(p.id));
            if (fresh.length === 0) {
              // All unique cards in this tier placed once — cycle cleanly without ever spawning a DUD!
              for (const p of tierCards) seenPartIds.delete(p.id);
              fresh = tierCards;
            }
            const part = fresh[Math.floor(rng() * fresh.length)];
            if (part) seenPartIds.add(part.id);
            rolled = {
              kind: 'card',
              part,
              partId: part.id,
              rarity: part.rarity,
              name: part.name,
              icon: part.icon,
              sprite: `assets/pixel/cards/${part.id}.png`,
            };
          }

          if (rolled.sprite) this._getSprite(rolled.sprite);

          this.targets.push({
            uid: `ba_${uidCounter++}`,
            ringIdx: ring.ringIdx,
            radius: ring.radius,
            angle,
            omega: ring.omega,
            wx: Math.cos(angle) * ring.radius,
            wy: Math.sin(angle) * ring.radius,
            item: rolled,
            hit: false,
            bobPhase: rng() * Math.PI * 2,
          });
        }
      }
      this._getSprite('assets/pixel/icons/ui_bomb.png');
    }

    getPredictedHits() {
      const hits = [];
      for (const t of this.targets) {
        if (t.hit) continue;
        const d = Math.hypot(t.wx - this.aimX, t.wy - this.aimY);
        if (d <= this.blastRadius) hits.push(t);
      }
      return hits;
    }

    getAimInfo() {
      const deg = Math.round(((Math.atan2(this.aimX, -this.aimY) * 180) / Math.PI + 360) % 360);
      const distPct = Math.round(Engine.clamp(Math.hypot(this.aimX, this.aimY) / 0.94, 0, 1) * 100);
      const predicted = this.getPredictedHits();
      const nonDud = predicted.filter((t) => t.item && t.item.kind !== 'dud').length;
      return {
        angleDeg: deg,
        distPct,
        totalInBlast: predicted.length,
        prizesInBlast: nonDud,
        inFlight: Boolean(this.flightBomb),
      };
    }

    setAimByPolar(angleDeg, distPct) {
      if (this.flightBomb) return;
      const rad = ((Number(angleDeg) || 0) * Math.PI) / 180;
      const r = Engine.clamp((Number(distPct) || 55) / 100, 0.12, 0.94);
      this.aimX = Math.sin(rad) * r;
      this.aimY = -Math.cos(rad) * r;
      this._notifyAimChanged();
    }

    _notifyAimChanged() {
      if (this.callbacks.onAimChange) {
        this.callbacks.onAimChange(this.getAimInfo());
      }
    }

    throwBomb() {
      if (!this.active || this.flightBomb) return false;
      if (this.callbacks.onThrowAttempt && !this.callbacks.onThrowAttempt()) {
        return false;
      }
      if (Audio && Audio.playBombThrow) Audio.playBombThrow();
      const tx = this.aimX;
      const ty = this.aimY;
      const dist = Math.hypot(tx, ty);
      // True 3D ballistic parabola: peak height scales with distance; explodes the INSTANT it touches the floor (t === 1)!
      const flightDuration = 0.46 + dist * 0.34;
      const peakHeight = 0.42 + dist * 0.34;
      this.flightBomb = {
        startX: 0,
        startY: 0,
        startZ: 0.08,
        targetX: tx,
        targetY: ty,
        peakHeight,
        elapsed: 0,
        duration: flightDuration,
        wx: 0,
        wy: 0,
        wz: 0.08,
        spin: 0,
        trail: [],
      };
      this._notifyAimChanged();
      return true;
    }

    _detonateOnImpact(bx, by) {
      if (Audio && Audio.playBombExplode) Audio.playBombExplode();
      this.shakeTime = 0.45;
      this.shakeMag = 9;

      // Multi-layered 3D impact shockwave rings on the arena floor
      this.explosions.push({
        wx: bx,
        wy: by,
        r: 0.04,
        maxR: this.blastRadius * 1.18,
        life: 0.48,
        maxLife: 0.48,
        color: '#ff6b00',
      });
      this.explosions.push({
        wx: bx,
        wy: by,
        r: 0.02,
        maxR: this.blastRadius * 0.92,
        life: 0.34,
        maxLife: 0.34,
        color: '#fde047',
      });

      // 3D firework embers & debris launching into the air!
      const colors = ['#fde047', '#fb923c', '#ff3355', '#ffffff', '#38bdf8'];
      for (let i = 0; i < 42; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 0.35 + Math.random() * 1.35;
        this.particles.push({
          wx: bx,
          wy: by,
          wz: 0.03,
          vx: Math.cos(ang) * spd,
          vy: Math.sin(ang) * spd,
          vz: 0.55 + Math.random() * 1.25,
          life: 0.45 + Math.random() * 0.42,
          maxLife: 0.87,
          size: 3 + Math.random() * 4.5,
          color: colors[i % colors.length],
        });
      }

      const collectedItems = [];
      let dudCount = 0;
      let dudClue = null;

      for (const t of this.targets) {
        if (t.hit) continue;
        const d = Math.hypot(t.wx - bx, t.wy - by);
        if (d <= this.blastRadius) {
          t.hit = true;
          this.popCards.push({
            wx: t.wx,
            wy: t.wy,
            wz: 0.05,
            vz: 1.15 + Math.random() * 0.45,
            vx: (t.wx - bx) * 0.45,
            vy: (t.wy - by) * 0.45,
            item: t.item,
            life: 0.85,
            maxLife: 0.85,
          });
          if (t.item.kind === 'dud') {
            dudCount += 1;
            if (t.item.clue) dudClue = t.item.clue;
          } else {
            collectedItems.push(t.item);
          }
        }
      }

      if (this.callbacks.onDetonate) {
        this.callbacks.onDetonate({
          items: collectedItems,
          dudCount,
          dudClue,
        });
      }
      this._notifyAimChanged();
    }

    _bindPointerEvents() {
      const getPos = (e) => {
        const rect = this.canvas.getBoundingClientRect();
        return {
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
        };
      };

      const updateAimFromEvent = (e) => {
        if (!this.active || this.flightBomb) return;
        const p = getPos(e);
        const L = this._getLayout();
        const floor = this._screenToFloor(p.x, p.y, L);
        this.aimX = floor.wx;
        this.aimY = floor.wy;
        this._notifyAimChanged();
      };

      this.canvas.addEventListener('pointerdown', (e) => {
        if (!this.active || this.flightBomb) return;
        e.preventDefault();
        this.dragging = true;
        if (this.canvas.setPointerCapture) {
          try {
            this.canvas.setPointerCapture(e.pointerId);
          } catch (_) {}
        }
        updateAimFromEvent(e);
      });

      this.canvas.addEventListener('pointermove', (e) => {
        if (!this.dragging || !this.active || this.flightBomb) return;
        e.preventDefault();
        updateAimFromEvent(e);
      });

      const endDrag = () => {
        this.dragging = false;
      };
      this.canvas.addEventListener('pointerup', endDrag);
      this.canvas.addEventListener('pointercancel', endDrag);
    }

    _loop(ts) {
      if (!this.active) return;
      const dt = Math.min(0.05, Math.max(0.001, (ts - this.lastTs) / 1000));
      this.lastTs = ts;
      this.clockSec += dt;

      this._update(dt);
      this._render();
      this.rafId = requestAnimationFrame(this._loopBound);
    }

    _update(dt) {
      // Orbit 360° targets smoothly around the clockwork arena
      for (const t of this.targets) {
        if (t.hit) continue;
        t.angle += t.omega * dt;
        t.wx = Math.cos(t.angle) * t.radius;
        t.wy = Math.sin(t.angle) * t.radius;
      }

      // Advance 3D parabolic thrown bomb -> EXPLODES IMMEDIATELY AT IMPACT (t >= 1, z <= 0)!
      if (this.flightBomb) {
        const b = this.flightBomb;
        b.elapsed += dt;
        const t = Math.min(1, b.elapsed / Math.max(0.05, b.duration));
        b.wx = b.startX + (b.targetX - b.startX) * t;
        b.wy = b.startY + (b.targetY - b.startY) * t;
        // Exact parabolic height curve starting at startZ and landing at z = 0
        b.wz = Math.max(0, b.startZ * (1 - t) + 4 * b.peakHeight * t * (1 - t));
        b.spin += dt * 11;
        b.trail.push({ wx: b.wx, wy: b.wy, wz: b.wz, life: 0.28 });
        if (b.trail.length > 26) b.trail.shift();

        if (t >= 1) {
          const hitX = b.targetX;
          const hitY = b.targetY;
          this.flightBomb = null;
          this._detonateOnImpact(hitX, hitY);
        }
      }

      if (this.shakeTime > 0) {
        this.shakeTime = Math.max(0, this.shakeTime - dt);
      }

      // Update explosions
      for (let i = this.explosions.length - 1; i >= 0; i--) {
        const ex = this.explosions[i];
        ex.life -= dt;
        const p = 1 - Math.max(0, ex.life / ex.maxLife);
        ex.r = ex.maxR * (0.15 + 0.85 * Math.pow(p, 0.55));
        if (ex.life <= 0) this.explosions.splice(i, 1);
      }

      // Update 3D particles with gravity
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life -= dt;
        p.wx += p.vx * dt;
        p.wy += p.vy * dt;
        p.wz += p.vz * dt;
        p.vz -= 2.9 * dt;
        if (p.wz < 0) {
          p.wz = 0;
          p.vz *= -0.35;
          p.vx *= 0.7;
          p.vy *= 0.7;
        }
        if (p.life <= 0) this.particles.splice(i, 1);
      }

      // Update collected flying standee cards
      for (let i = this.popCards.length - 1; i >= 0; i--) {
        const pc = this.popCards[i];
        pc.life -= dt;
        pc.wx += pc.vx * dt;
        pc.wy += pc.vy * dt;
        pc.wz += pc.vz * dt;
        pc.vz -= 1.8 * dt;
        if (pc.life <= 0) this.popCards.splice(i, 1);
      }

      // Live counter refresh every ~120ms as orbiting cards drift into blast ring
      if (Math.floor(this.clockSec * 8) !== Math.floor((this.clockSec - dt) * 8)) {
        this._notifyAimChanged();
      }
    }

    _drawFloorEllipse(ctx, wx, wy, radius, L, { fill, stroke, lineWidth = 2, dash = null } = {}) {
      const segs = 40;
      ctx.beginPath();
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const pt = this._project(wx + Math.cos(a) * radius, wy + Math.sin(a) * radius, 0, L);
        if (i === 0) ctx.moveTo(pt.sx, pt.sy);
        else ctx.lineTo(pt.sx, pt.sy);
      }
      ctx.closePath();
      if (dash) ctx.setLineDash(dash);
      else ctx.setLineDash([]);
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lineWidth;
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    _render() {
      const ctx = this.ctx;
      if (!ctx) return;
      const L = this._getLayout();

      ctx.save();
      ctx.scale(this.dpr, this.dpr);

      // Screen shake on explosion impact!
      if (this.shakeTime > 0) {
        const s = (this.shakeTime / 0.45) * this.shakeMag;
        ctx.translate((Math.random() - 0.5) * s * 2, (Math.random() - 0.5) * s * 2);
      }

      // 1) Deep starry horological amphitheater sky backdrop
      const skyGrad = ctx.createLinearGradient(0, 0, 0, L.h);
      skyGrad.addColorStop(0, '#090710');
      skyGrad.addColorStop(0.45, '#191122');
      skyGrad.addColorStop(1, '#0c0806');
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, L.w, L.h);

      // Subtle horizon glow behind the 360° pavilion
      const hGlow = ctx.createRadialGradient(L.cx, L.cy - L.ry * 0.6, 8, L.cx, L.cy, L.rx * 1.35);
      hGlow.addColorStop(0, 'rgba(245, 158, 11, 0.18)');
      hGlow.addColorStop(0.55, 'rgba(180, 83, 9, 0.08)');
      hGlow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = hGlow;
      ctx.fillRect(0, 0, L.w, L.h);

      // 2) 3D Tilted 360° Clockwork Arena Floor Platform
      // Platform beveled rim
      this._drawFloorEllipse(ctx, 0, 0.03, 1.04, L, {
        fill: '#23160d',
        stroke: '#785020',
        lineWidth: 3,
      });
      // Main wooden/brass stage floor
      this._drawFloorEllipse(ctx, 0, 0, 1.0, L, {
        fill: '#1b1410',
        stroke: '#e8b959',
        lineWidth: 2.5,
      });
      // Concentric 3-ring orbit tracks & 12 clock-face radial spokes
      this._drawFloorEllipse(ctx, 0, 0, 0.88, L, { stroke: 'rgba(232, 185, 89, 0.25)', lineWidth: 1.2, dash: [4, 5] });
      this._drawFloorEllipse(ctx, 0, 0, 0.62, L, { stroke: 'rgba(232, 185, 89, 0.28)', lineWidth: 1.2, dash: [4, 5] });
      this._drawFloorEllipse(ctx, 0, 0, 0.34, L, { stroke: 'rgba(232, 185, 89, 0.32)', lineWidth: 1.2, dash: [4, 5] });
      this._drawFloorEllipse(ctx, 0, 0, 0.14, L, { fill: '#2c1e12', stroke: '#f59e0b', lineWidth: 2 });

      const cPt = this._project(0, 0, 0, L);
      ctx.strokeStyle = 'rgba(232, 185, 89, 0.16)';
      ctx.lineWidth = 1;
      for (let h = 0; h < 12; h++) {
        const a = (h / 12) * Math.PI * 2;
        const edge = this._project(Math.cos(a), Math.sin(a), 0, L);
        ctx.beginPath();
        ctx.moveTo(cPt.sx, cPt.sy);
        ctx.lineTo(edge.sx, edge.sy);
        ctx.stroke();
      }

      // 3) Ground Projected Blast Landing Zone (shows exact impact AoE on the 3D floor!)
      const pulse = 0.5 + 0.5 * Math.sin(this.clockSec * 7);
      if (!this.flightBomb) {
        this._drawFloorEllipse(ctx, this.aimX, this.aimY, this.blastRadius, L, {
          fill: `rgba(249, 115, 22, ${0.18 + pulse * 0.1})`,
          stroke: '#fb923c',
          lineWidth: 2.2,
          dash: [6, 4],
        });
        this._drawFloorEllipse(ctx, this.aimX, this.aimY, 0.045, L, {
          fill: 'rgba(253, 224, 71, 0.9)',
          stroke: '#ff3355',
          lineWidth: 1.5,
        });
      } else {
        // Show locked landing bullseye while bomb arcs through 3D air!
        this._drawFloorEllipse(ctx, this.flightBomb.targetX, this.flightBomb.targetY, this.blastRadius, L, {
          fill: 'rgba(239, 68, 68, 0.24)',
          stroke: '#fde047',
          lineWidth: 2.5,
        });
      }

      // 4) Ground Shockwave Explosions
      for (const ex of this.explosions) {
        const alpha = Engine.clamp(ex.life / ex.maxLife, 0, 1);
        this._drawFloorEllipse(ctx, ex.wx, ex.wy, ex.r, L, {
          fill: `rgba(255, 115, 0, ${alpha * 0.35})`,
          stroke: ex.color,
          lineWidth: 3.5 * alpha + 1,
        });
      }

      // 5) Depth-Sorted 3D Renderables (360° standee cards + center mortar pedestal + popped cards!)
      const equippedSet = this.callbacks.getEquippedPartIds ? this.callbacks.getEquippedPartIds() : new Set();
      const renderables = [];

      for (const t of this.targets) {
        if (t.hit) continue;
        renderables.push({ kind: 'target', y: t.wy, target: t });
      }
      renderables.push({ kind: 'pedestal', y: 0 });
      for (const pc of this.popCards) {
        renderables.push({ kind: 'pop', y: pc.wy, pop: pc });
      }
      renderables.sort((a, b) => a.y - b.y);

      for (const r of renderables) {
        if (r.kind === 'pedestal') {
          this._drawCenterPedestal(ctx, L);
        } else if (r.kind === 'target') {
          this._drawStandeeTarget(ctx, r.target, L, equippedSet);
        } else if (r.kind === 'pop') {
          this._drawPoppedCard(ctx, r.pop, L);
        }
      }

      // 6) 3D Parabolic Trajectory Preview Arc (from center pedestal -> high in air -> landing bullseye!)
      if (!this.flightBomb) {
        const dist = Math.hypot(this.aimX, this.aimY);
        const peakH = 0.42 + dist * 0.34;
        const steps = 18;
        for (let i = 1; i < steps; i++) {
          const frac = i / steps;
          const wx = this.aimX * frac;
          const wy = this.aimY * frac;
          const wz = 0.08 * (1 - frac) + 4 * peakH * frac * (1 - frac);
          const pt = this._project(wx, wy, wz, L);
          const dotR = (2.1 + Math.sin(frac * Math.PI) * 2.1) * pt.scale;
          ctx.beginPath();
          ctx.arc(pt.sx, pt.sy, dotR, 0, Math.PI * 2);
          ctx.fillStyle = i % 2 === 0 ? 'rgba(253, 224, 71, 0.92)' : 'rgba(251, 146, 60, 0.82)';
          ctx.fill();
        }
      }

      // 7) Active Thrown 3D Bomb + Ground Shadow!
      if (this.flightBomb) {
        const b = this.flightBomb;
        // Ground shadow directly beneath bomb
        const shPt = this._project(b.wx, b.wy, 0, L);
        const shScale = Math.max(0.38, 1 - b.wz * 0.75) * shPt.scale;
        ctx.beginPath();
        ctx.ellipse(shPt.sx, shPt.sy, 14 * shScale, 7 * shScale, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
        ctx.fill();

        // Glowing spark trail in 3D space
        for (let i = 0; i < b.trail.length; i++) {
          const tr = b.trail[i];
          const tp = this._project(tr.wx, tr.wy, tr.wz, L);
          const a = (i + 1) / b.trail.length;
          ctx.beginPath();
          ctx.arc(tp.sx, tp.sy, (2 + a * 3.5) * tp.scale, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(253, 224, 71, ${a * 0.65})`;
          ctx.fill();
        }

        // Bomb sprite flying in 3D (grows dramatically as it climbs up toward camera!)
        const bp = this._project(b.wx, b.wy, b.wz, L);
        const bombSize = (28 + b.wz * 30) * bp.scale;
        const bombImg = this._getSprite('assets/pixel/icons/ui_bomb.png');
        ctx.save();
        ctx.translate(bp.sx, bp.sy);
        ctx.rotate(b.spin);
        if (bombImg && bombImg.complete && bombImg.naturalWidth > 0) {
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(bombImg, -bombSize / 2, -bombSize / 2, bombSize, bombSize);
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, bombSize * 0.42, 0, Math.PI * 2);
          ctx.fillStyle = '#1e293b';
          ctx.fill();
          ctx.strokeStyle = '#fb923c';
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }
        ctx.restore();
      }

      // 8) 3D Explosion Particles
      for (const p of this.particles) {
        const pt = this._project(p.wx, p.wy, p.wz, L);
        const a = Engine.clamp(p.life / p.maxLife, 0, 1);
        ctx.globalAlpha = a;
        ctx.fillStyle = p.color;
        const sz = p.size * pt.scale;
        ctx.fillRect(pt.sx - sz / 2, pt.sy - sz / 2, sz, sz);
      }
      ctx.globalAlpha = 1;

      ctx.restore();
    }

    _drawCenterPedestal(ctx, L) {
      const pt = this._project(0, 0, 0, L);
      // Brass base
      ctx.beginPath();
      ctx.ellipse(pt.sx, pt.sy, 18 * pt.scale, 10 * pt.scale, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#3b2412';
      ctx.fill();
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2;
      ctx.stroke();

      // Ready bomb sitting in cradle when not in flight!
      if (!this.flightBomb) {
        const bob = Math.sin(this.clockSec * 4) * 0.015;
        const bp = this._project(0, 0, 0.085 + bob, L);
        const sz = 28 * bp.scale;
        const img = this._getSprite('assets/pixel/icons/ui_bomb.png');
        if (img && img.complete && img.naturalWidth > 0) {
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(img, bp.sx - sz / 2, bp.sy - sz / 2, sz, sz);
        } else {
          ctx.beginPath();
          ctx.arc(bp.sx, bp.sy, 11 * bp.scale, 0, Math.PI * 2);
          ctx.fillStyle = '#f97316';
          ctx.fill();
        }
      }
    }

    _drawStandeeTarget(ctx, t, L, equippedSet) {
      const inBlast = !this.flightBomb && Math.hypot(t.wx - this.aimX, t.wy - this.aimY) <= this.blastRadius;
      const basePt = this._project(t.wx, t.wy, 0, L);
      const bob = Math.sin(this.clockSec * 3.1 + t.bobPhase) * 0.012;
      const s = basePt.scale;
      const isDud = t.item.kind === 'dud';
      const isHighlight = t.item.kind === 'charm' || t.item.rarity === 'UR' || t.item.rarity === 'SSR';
      const cardW = (isDud ? 22 : isHighlight ? 26 : 24) * s;
      const cardH = (isDud ? 26 : isHighlight ? 34 : 31) * s;
      const topY = basePt.sy - cardH - bob * L.zScale;

      // Ground shadow
      ctx.beginPath();
      ctx.ellipse(basePt.sx, basePt.sy, cardW * 0.45, cardW * 0.2, 0, 0, Math.PI * 2);
      ctx.fillStyle = inBlast ? 'rgba(253, 224, 71, 0.42)' : 'rgba(0, 0, 0, 0.5)';
      ctx.fill();

      // Standee body
      const borderColor = inBlast ? '#fde047' : RARITY_BORDER[isDud ? 'DUD' : t.item.rarity] || '#94a3b8';
      const bgColor = RARITY_BG[isDud ? 'DUD' : t.item.rarity] || '#1a1f2c';
      ctx.save();
      if (inBlast) {
        ctx.shadowColor = '#fb923c';
        ctx.shadowBlur = 12;
      }
      ctx.fillStyle = bgColor;
      ctx.strokeStyle = borderColor;
      ctx.lineWidth = inBlast ? 2.4 : 1.6;
      ctx.fillRect(basePt.sx - cardW / 2, topY, cardW, cardH);
      ctx.strokeRect(basePt.sx - cardW / 2, topY, cardW, cardH);
      ctx.restore();

      if (isDud) {
        ctx.fillStyle = 'rgba(203, 213, 225, 0.55)';
        ctx.font = `700 ${Math.max(9, Math.round(12 * s))}px monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(t.item.clue ? '?' : '✕', basePt.sx, topY + cardH * 0.5);
      } else {
        const img = this._getSprite(t.item.sprite);
        const iconSz = Math.min(cardW * 0.78, cardH * 0.58);
        if (img && img.complete && img.naturalWidth > 0) {
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(img, basePt.sx - iconSz / 2, topY + 3 * s, iconSz, iconSz);
        }
        // Rarity tag at bottom of standee
        ctx.fillStyle = borderColor;
        ctx.font = `700 ${Math.max(7, Math.round(8.5 * s))}px monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(t.item.rarity || 'R', basePt.sx, topY + cardH - 2 * s);

        // Equipped "E" corner tag!
        if (t.item.kind === 'card' && t.item.partId && equippedSet.has(t.item.partId)) {
          const eb = Math.max(9, Math.round(11 * s));
          ctx.fillStyle = '#059669';
          ctx.fillRect(basePt.sx - cardW / 2, topY, eb, eb);
          ctx.fillStyle = '#ffffff';
          ctx.font = `700 ${Math.max(7, Math.round(8.5 * s))}px monospace`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('E', basePt.sx - cardW / 2 + eb / 2, topY + eb / 2);
        }
      }
    }

    _drawPoppedCard(ctx, pc, L) {
      const pt = this._project(pc.wx, pc.wy, pc.wz, L);
      const a = Engine.clamp(pc.life / pc.maxLife, 0, 1);
      const sz = 28 * pt.scale;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.translate(pt.sx, pt.sy);
      const img = pc.item && pc.item.sprite ? this._getSprite(pc.item.sprite) : null;
      if (img && img.complete && img.naturalWidth > 0) {
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, -sz / 2, -sz / 2, sz, sz);
      } else {
        ctx.fillStyle = '#fde047';
        ctx.fillRect(-8, -8, 16, 16);
      }
      ctx.restore();
    }
  }

  root.ChronoBombArena = new ChronoBombArena();
})(typeof globalThis !== 'undefined' ? globalThis : window);
