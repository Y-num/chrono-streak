(function (root) {
  'use strict';

  class EffectsLayer {
    constructor() {
      this.canvas = null;
      this.ctx = null;
      this.particles = [];
      this.rings = [];
      this.running = false;
      this.lastTime = 0;
    }

    init(canvas) {
      this.canvas = canvas;
      if (!canvas) return;
      this.ctx = canvas.getContext('2d');
      this.resize();
      window.addEventListener('resize', () => this.resize());
    }

    resize() {
      if (!this.canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.canvas.width = Math.floor(window.innerWidth * dpr);
      this.canvas.height = Math.floor(window.innerHeight * dpr);
      this.canvas.style.width = `${window.innerWidth}px`;
      this.canvas.style.height = `${window.innerHeight}px`;
      if (this.ctx) {
        this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }
    }

    burst(x, y, color = '#ffb800', count = 24, speed = 260) {
      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.4;
        const spd = speed * (0.35 + Math.random() * 0.85);
        this.particles.push({
          x,
          y,
          vx: Math.cos(angle) * spd,
          vy: Math.sin(angle) * spd,
          size: 2 + Math.random() * 3.5,
          alpha: 1,
          life: 0.35 + Math.random() * 0.35,
          maxLife: 0.7,
          color,
        });
      }
      this.rings.push({
        x,
        y,
        r: 18,
        maxR: 135,
        alpha: 0.9,
        color,
        width: 3,
      });
      this._ensureLoop();
    }

    ring(x, y, color = '#00e5ff', maxR = 110) {
      this.rings.push({
        x,
        y,
        r: 24,
        maxR,
        alpha: 0.75,
        color,
        width: 2.5,
      });
      this._ensureLoop();
    }

    _ensureLoop() {
      if (this.running) return;
      this.running = true;
      this.lastTime = performance.now();
      const tick = (now) => {
        // rAF timestamps can precede performance.now(): never step backwards
        const dt = Math.min(0.05, Math.max(0, (now - this.lastTime) / 1000));
        this.lastTime = now;
        this._updateAndDraw(dt);
        if (this.particles.length > 0 || this.rings.length > 0) {
          requestAnimationFrame(tick);
        } else {
          this.running = false;
        }
      };
      requestAnimationFrame(tick);
    }

    _updateAndDraw(dt) {
      if (!this.ctx || !this.canvas) return;
      const ctx = this.ctx;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);

      for (let i = this.rings.length - 1; i >= 0; i--) {
        const ring = this.rings[i];
        ring.r += (ring.maxR - ring.r) * Math.min(1, dt * 11);
        ring.alpha -= dt * 2.1;
        if (ring.alpha <= 0.01) {
          this.rings.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.beginPath();
        ctx.arc(ring.x, ring.y, ring.r, 0, Math.PI * 2);
        ctx.strokeStyle = ring.color;
        ctx.globalAlpha = Math.max(0, ring.alpha);
        ctx.lineWidth = ring.width;
        ctx.stroke();
        ctx.restore();
      }

      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.94;
        p.vy = p.vy * 0.94 + 260 * dt;
        p.life -= dt;
        p.alpha = Math.max(0, p.life / p.maxLife);
        if (p.life <= 0) {
          this.particles.splice(i, 1);
          continue;
        }
        ctx.save();
        ctx.globalAlpha = p.alpha;
        ctx.fillStyle = p.color;
        // Crisp 16-bit square pixel sparks!
        const sz = Math.max(3, Math.round(p.size * 1.6));
        ctx.fillRect(Math.round(p.x - sz / 2), Math.round(p.y - sz / 2), sz, sz);
        ctx.restore();
      }
    }

    shake(el, intensity = 'medium') {
      if (!el) return;
      const cls = intensity === 'heavy' ? 'shake-heavy' : 'shake-light';
      el.classList.remove('shake-light', 'shake-heavy');
      void el.offsetWidth;
      el.classList.add(cls);
      setTimeout(() => el.classList.remove(cls), 380);
    }

    prefersReducedMotion() {
      return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    haptic(pattern) {
      if (!navigator.vibrate || this.prefersReducedMotion()) return;
      try {
        navigator.vibrate(pattern);
      } catch (_) {
        /* unsupported */
      }
    }

    // One-shot full-screen flash reserved for ★ピタリ賞★
    flash(color = '#ffd670') {
      if (this.prefersReducedMotion()) return;
      const node = document.createElement('div');
      node.className = 'just-flash';
      node.style.background = color;
      document.body.appendChild(node);
      setTimeout(() => node.remove(), 420);
    }

    spawnFloatText(container, text, color = '#ffb800', large = false) {
      if (!container) return;
      const node = document.createElement('div');
      node.className = `float-text${large ? ' float-text--lg' : ''}`;
      node.textContent = text;
      node.style.color = color;
      // Spawn in the gap between the quota strip and the watch, so it hides neither the score nor the clock.
      const box = container.getBoundingClientRect();
      const strip = container.querySelector('.quota-strip');
      const dial = container.querySelector('.dial-frame');
      let top = box.height * 0.11;
      if (strip && dial) {
        const gapTop = strip.getBoundingClientRect().bottom - box.top;
        const gapBottom = dial.getBoundingClientRect().top - box.top;
        top = Math.max(gapTop + 26, gapTop + (gapBottom - gapTop) * 0.62);
      }
      node.style.left = `${50 + (Math.random() - 0.5) * 8}%`;
      node.style.top = `${Math.round(top)}px`;
      container.appendChild(node);
      setTimeout(() => node.remove(), 1100);
    }
  }

  root.ChronoFX = new EffectsLayer();
})(typeof globalThis !== 'undefined' ? globalThis : window);
