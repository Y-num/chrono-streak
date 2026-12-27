(function (root) {
  'use strict';

  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.muted = false;
      this._noiseBuf = null;
      this._lastUiClickMs = 0;
      try {
        this.muted = localStorage.getItem('chrono_break_muted') === '1';
      } catch (_) {}
    }

    ensure() {
      if (this.muted) return null;
      if (!this.ctx) {
        const AudioCtx = root.AudioContext || root.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    unlock() {
      if (this.muted) return false;
      const ctx = this.ensure();
      return Boolean(ctx && ctx.state === 'running');
    }

    isRunning() {
      return Boolean(!this.muted && this.ctx && this.ctx.state === 'running');
    }

    _getNoiseBuffer(ctx) {
      if (this._noiseBuf && this._noiseBuf.sampleRate === ctx.sampleRate) {
        return this._noiseBuf;
      }
      const len = Math.max(1024, Math.floor((ctx.sampleRate || 44100) * 0.16));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate || 44100);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this._noiseBuf = buf;
      return buf;
    }

    _noiseImpulse({
      duration = 0.012,
      filterType = 'bandpass',
      freq = 3600,
      endFreq = null,
      q = 3.0,
      gain = 0.18,
      delay = 0,
      attack = 0.0002,
    }) {
      const ctx = this.ensure();
      if (!ctx) return;
      try {
        const now = ctx.currentTime + delay;
        const buf = this._getNoiseBuffer(ctx);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        const filter = ctx.createBiquadFilter();
        filter.type = filterType;
        if (filter.frequency && filter.frequency.setValueAtTime) {
          filter.frequency.setValueAtTime(freq, now);
          if (endFreq !== null && filter.frequency.exponentialRampToValueAtTime) {
            filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
          }
        }
        if (filter.Q && filter.Q.setValueAtTime) {
          filter.Q.setValueAtTime(q, now);
        }
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(gain, now + Math.min(attack, duration * 0.35));
        g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
        src.connect(filter);
        filter.connect(g);
        g.connect(ctx.destination);
        const maxOffset = Math.max(0, (buf.duration || 0.16) - duration - 0.01);
        const offset = maxOffset > 0 ? Math.random() * maxOffset : 0;
        src.start(now, offset, duration + 0.008);
        if (src.stop) src.stop(now + duration + 0.015);
      } catch (_) {}
    }

    setMuted(m) {
      this.muted = Boolean(m);
      try {
        localStorage.setItem('chrono_break_muted', this.muted ? '1' : '0');
      } catch (_) {}
    }

    toggleMute() {
      this.setMuted(!this.muted);
      return this.muted;
    }

    _tone({ freq = 440, endFreq = null, duration = 0.08, type = 'sine', gain = 0.14, delay = 0, attack = 0.006 }) {
      const ctx = this.ensure();
      if (!ctx) return;
      const now = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
      }
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(gain, now + Math.min(attack, duration * 0.4));
      g.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.02);
    }

    playMechanicalClick({ volume = 1.0, pitch = 1.0 } = {}) {
      // Razor-crisp 2-stage physical stopwatch / brass switch "カチッ！" (instant 0.2ms transients!)
      const v = volume;
      const p = pitch;

      // Stage 1 ("カ"): hard detent pre-click + solid brass body knock
      this._noiseImpulse({
        filterType: 'highpass',
        freq: 1400 * p,
        q: 1.0,
        duration: 0.007,
        attack: 0.00015,
        gain: 0.52 * v,
      });
      this._tone({
        freq: 1480 * p,
        endFreq: 420 * p,
        duration: 0.013,
        type: 'triangle',
        attack: 0.0002,
        gain: 0.32 * v,
      });
      this._tone({
        freq: 290 * p,
        endFreq: 95 * p,
        duration: 0.016,
        type: 'sine',
        attack: 0.00025,
        gain: 0.24 * v,
      });

      // Stage 2 ("チッ！", +24ms): crisp hardened-steel spring-catch snap!
      const t2 = 0.024;
      this._noiseImpulse({
        filterType: 'highpass',
        freq: 2600 * p,
        q: 1.0,
        duration: 0.009,
        attack: 0.00015,
        gain: 0.66 * v,
        delay: t2,
      });
      this._noiseImpulse({
        filterType: 'bandpass',
        freq: 4600 * p,
        q: 2.2,
        duration: 0.012,
        attack: 0.0002,
        gain: 0.54 * v,
        delay: t2,
      });
      this._tone({
        freq: 3350 * p,
        endFreq: 1550 * p,
        duration: 0.011,
        type: 'triangle',
        attack: 0.0002,
        gain: 0.3 * v,
        delay: t2,
      });
      this._tone({
        freq: 5800 * p,
        endFreq: 5350 * p,
        duration: 0.011,
        type: 'sine',
        attack: 0.0002,
        gain: 0.11 * v,
        delay: t2,
      });
      this._tone({
        freq: 460 * p,
        endFreq: 150 * p,
        duration: 0.012,
        type: 'sine',
        attack: 0.0002,
        gain: 0.2 * v,
        delay: t2,
      });
    }

    playStart() {
      // Crisp mechanical stopwatch crown push ("カチッ！")
      this.playMechanicalClick({ volume: 1.0, pitch: 1.0 });
    }

    playStopwatchStop() {
      // Matching mechanical stopwatch stop crown snap ("カチッ！", slightly firmer pitch)
      this.playMechanicalClick({ volume: 0.96, pitch: 0.92 });
    }

    playTitleTickTock(isTick = true, { dark = false } = {}) {
      // Antique pocket-watch alternating "チック・タック" escapement pulse for the Title screen
      const pitch = dark ? 0.92 : 1.0;
      if (isTick) {
        this._noiseImpulse({ freq: 3800 * pitch, q: 3.2, duration: 0.009, attack: 0.0002, gain: 0.22 });
        this._noiseImpulse({ filterType: 'highpass', freq: 5600 * pitch, q: 1.0, duration: 0.005, attack: 0.00015, gain: 0.11, delay: 0.001 });
        this._tone({ freq: 920 * pitch, endFreq: 680 * pitch, duration: 0.012, type: 'sine', attack: 0.0003, gain: 0.045 });
      } else {
        this._noiseImpulse({ freq: 2700 * pitch, q: 3.0, duration: 0.011, attack: 0.0002, gain: 0.2 });
        this._noiseImpulse({ filterType: 'highpass', freq: 4200 * pitch, q: 1.0, duration: 0.006, attack: 0.00015, gain: 0.09, delay: 0.001 });
        this._tone({ freq: 660 * pitch, endFreq: 490 * pitch, duration: 0.014, type: 'sine', attack: 0.0003, gain: 0.048 });
      }
    }

    playEscapementTick(odd = false) {
      // Rapid 21,600 vph Swiss mechanical stopwatch balance-wheel chatter ("ちっちっちっち...") while measuring!
      const f1 = odd ? 5200 : 5900;
      const f2 = odd ? 7600 : 8400;
      this._noiseImpulse({ freq: f1, q: 3.4, duration: 0.0065, attack: 0.00015, gain: odd ? 0.16 : 0.19 });
      this._noiseImpulse({ filterType: 'highpass', freq: f2, q: 1.0, duration: 0.004, attack: 0.00015, gain: 0.085, delay: 0.0008 });
      this._tone({ freq: odd ? 2550 : 2850, endFreq: odd ? 2150 : 2400, duration: 0.007, type: 'sine', attack: 0.0002, gain: 0.03 });
    }

    playUraItoTick(step = 0, { compact = false } = {}) {
      // Kenji Ito (Romancing SaGa / Seven Heroes) inspired urgent, syncopated 16-bit gothic clockwork tick-tock!
      // 16-step (2-bar) D harmonic minor / Phrygian driving ostinato fused with razor-sharp mechanical tick-tock percussion!
      const s = ((Math.floor(step) % 16) + 16) % 16;
      const isTick = s % 2 === 0;
      // Classic Ito-Ken syncopated accents on 0, 3, 6, 8, 11, 14 (driving 3+3+2 feel!)
      const isStrong = s === 0 || s === 8;
      const isSyncopated = s === 3 || s === 6 || s === 11 || s === 14;
      const vol = compact ? 0.78 : 1.0;

      // 1. Sharp metallic clockwork tick-tock percussion (always prominent so it reads unmistakably as チクタク!)
      if (isTick) {
        const g = (isStrong ? 0.34 : isSyncopated ? 0.28 : 0.2) * vol;
        this._noiseImpulse({ freq: isStrong ? 4600 : 4100, q: 2.8, duration: 0.0085, attack: 0.00015, gain: g });
        this._noiseImpulse({ filterType: 'highpass', freq: 6400, q: 1.0, duration: 0.005, attack: 0.00015, gain: g * 0.55, delay: 0.0008 });
        this._tone({ freq: isStrong ? 1320 : 1080, endFreq: 720, duration: 0.014, type: 'triangle', attack: 0.0002, gain: (isStrong ? 0.08 : 0.045) * vol });
      } else {
        const g = (isSyncopated ? 0.3 : 0.19) * vol;
        this._noiseImpulse({ freq: isSyncopated ? 3200 : 2650, q: 2.6, duration: 0.01, attack: 0.00015, gain: g });
        this._noiseImpulse({ filterType: 'highpass', freq: 4700, q: 1.0, duration: 0.0055, attack: 0.00015, gain: g * 0.45, delay: 0.0008 });
        this._tone({ freq: isSyncopated ? 840 : 640, endFreq: 430, duration: 0.015, type: 'triangle', attack: 0.0002, gain: (isSyncopated ? 0.07 : 0.04) * vol });
      }

      // 2. Driving 16-bit SNES staccato bass / harpsichord pulse (D harmonic minor: Dm -> Bb -> A7 turnaround!)
      const bassNotes = [
        146.83, null, 146.83, 174.61, 146.83, null, 220.0, 196.0,
        116.54, null, 116.54, 138.59, 110.0,  null, 138.59, 164.81,
      ];
      const harpNotes = [
        587.33, null, null, 698.46, null, null, 880.0, null,
        466.16, null, null, 554.37, null, null, 659.25, 880.0,
      ];
      const bFreq = bassNotes[s];
      if (bFreq) {
        this._tone({
          freq: bFreq,
          endFreq: bFreq * 0.992,
          duration: compact ? 0.048 : 0.068,
          type: 'sawtooth',
          attack: 0.0008,
          gain: (isStrong ? 0.065 : 0.046) * vol,
        });
      }
      const hFreq = harpNotes[s];
      if (hFreq) {
        this._tone({
          freq: hFreq,
          endFreq: hFreq * 0.996,
          duration: compact ? 0.038 : 0.056,
          type: 'square',
          attack: 0.0005,
          gain: (isStrong ? 0.036 : 0.028) * vol,
        });
      }
    }

    playTick(accent = false) {
      this._tone({
        freq: accent ? 1680 : 1080,
        endFreq: accent ? 1100 : 720,
        duration: 0.028,
        type: 'triangle',
        gain: accent ? 0.1 : 0.055,
      });
    }

    playMetronome(strong = false) {
      this._tone({
        freq: strong ? 980 : 660,
        endFreq: strong ? 740 : 520,
        duration: 0.045,
        type: 'sine',
        gain: strong ? 0.13 : 0.08,
      });
    }

    playSecondChime(secNumber = 1) {
      // Ascending pentatonic chime per elapsed second (1s, 2s, 3s, 4s...)
      const scale = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
      const freq = scale[Math.min(scale.length - 1, Math.max(0, secNumber - 1))];
      this._tone({ freq, duration: 0.14, type: 'triangle', gain: 0.13 });
      this._tone({ freq: freq * 2, duration: 0.1, type: 'sine', gain: 0.05, delay: 0.015 });
    }

    playHalfwayFlash() {
      this._tone({ freq: 1046.5, duration: 0.08, type: 'sine', gain: 0.13 });
      this._tone({ freq: 1567.98, duration: 0.14, type: 'triangle', gain: 0.12, delay: 0.04 });
    }

    playApproachingBeep() {
      this._tone({ freq: 880, endFreq: 960, duration: 0.09, type: 'sine', gain: 0.11 });
    }

    playModuleUnlock() {
      const notes = [440, 554.37, 659.25, 880];
      notes.forEach((n, i) => {
        this._tone({ freq: n, duration: 0.2, type: 'triangle', gain: 0.12, delay: i * 0.045 });
      });
    }

    playGachaCrank() {
      // Realistic gachapon handle ratchet: "gacha-gacha-GACHAN!"
      const clicks = [
        { t: 0.0, f: 420, e: 210, g: 0.13 },
        { t: 0.08, f: 480, e: 230, g: 0.14 },
        { t: 0.16, f: 560, e: 260, g: 0.15 },
        { t: 0.25, f: 640, e: 280, g: 0.16 },
        { t: 0.36, f: 320, e: 140, g: 0.18 },
        { t: 0.44, f: 880, e: 440, g: 0.14 },
      ];
      clicks.forEach((c) => {
        this._tone({ freq: c.f, endFreq: c.e, duration: 0.055, type: 'square', gain: c.g * 0.6, delay: c.t });
        this._tone({ freq: c.f * 1.5, endFreq: c.e, duration: 0.05, type: 'triangle', gain: c.g, delay: c.t });
      });
    }

    playCapsuleDrop(delay = 0) {
      // Hollow plastic capsule "koron-kon!" bounce in the chute
      this._tone({ freq: 290, endFreq: 165, duration: 0.09, type: 'sine', gain: 0.17, delay });
      this._tone({ freq: 410, endFreq: 260, duration: 0.065, type: 'triangle', gain: 0.11, delay: delay + 0.1 });
      this._tone({ freq: 520, endFreq: 380, duration: 0.045, type: 'sine', gain: 0.07, delay: delay + 0.18 });
    }

    playGachaUpgrade() {
      // Electric lightning fake-out upgrade! Silver -> SSR/UR!
      const bolts = [320, 640, 480, 960, 720, 1440];
      bolts.forEach((f, i) => {
        this._tone({ freq: f, endFreq: f * 1.4, duration: 0.07, type: 'sawtooth', gain: 0.11, delay: i * 0.045 });
      });
      this._tone({ freq: 523.25, endFreq: 1567.98, duration: 0.32, type: 'triangle', gain: 0.15, delay: 0.22 });
    }

    playCapsuleCrack(rarity = 'R') {
      // Crisp plastic shell snap "paka!" + rarity fanfare
      this._tone({ freq: 1120, endFreq: 340, duration: 0.045, type: 'triangle', gain: 0.17 });
      this.playGachaReveal(rarity);
    }

    playGachaSpin() {
      this.playGachaCrank();
    }

    playGachaReveal(rarity = 'R') {
      if (rarity === 'UR') {
        this._tone({ freq: 110, endFreq: 55, duration: 0.3, type: 'sine', gain: 0.22 });
        [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98].forEach((n, i) => {
          this._tone({ freq: n, duration: 0.36, type: 'triangle', gain: 0.11, delay: i * 0.04 });
        });
      } else if (rarity === 'SSR') {
        [587.33, 739.99, 880, 1174.66].forEach((n, i) => {
          this._tone({ freq: n, duration: 0.28, type: 'triangle', gain: 0.12, delay: i * 0.045 });
        });
      } else if (rarity === 'SR') {
        [523.25, 659.25, 783.99].forEach((n, i) => {
          this._tone({ freq: n, duration: 0.2, type: 'triangle', gain: 0.12, delay: i * 0.045 });
        });
      } else {
        this._tone({ freq: 523.25, duration: 0.12, type: 'triangle', gain: 0.12 });
        this._tone({ freq: 659.25, duration: 0.16, type: 'sine', gain: 0.11, delay: 0.05 });
      }
    }

    playBlindShutter() {
      this._tone({ freq: 290, endFreq: 95, duration: 0.12, type: 'sawtooth', gain: 0.08 });
      this._tone({ freq: 160, endFreq: 60, duration: 0.11, type: 'triangle', gain: 0.09, delay: 0.02 });
    }

    playLap(success) {
      if (success) {
        this._tone({ freq: 880, duration: 0.07, type: 'sine', gain: 0.14 });
        this._tone({ freq: 1318.5, duration: 0.13, type: 'triangle', gain: 0.15, delay: 0.045 });
      } else {
        this._tone({ freq: 420, endFreq: 310, duration: 0.08, type: 'triangle', gain: 0.09 });
      }
    }

    playSkill(skillId) {
      if (skillId === 'peek') {
        this._tone({ freq: 620, endFreq: 1480, duration: 0.16, type: 'sine', gain: 0.13 });
        this._tone({ freq: 1240, endFreq: 1860, duration: 0.14, type: 'triangle', gain: 0.08, delay: 0.05 });
      } else if (skillId === 'slowmo') {
        this._tone({ freq: 520, endFreq: 130, duration: 0.32, type: 'sine', gain: 0.16 });
        this._tone({ freq: 260, endFreq: 85, duration: 0.34, type: 'triangle', gain: 0.1, delay: 0.03 });
      } else if (skillId === 'overdrive') {
        this._tone({ freq: 220, endFreq: 660, duration: 0.18, type: 'sawtooth', gain: 0.11 });
        this._tone({ freq: 440, endFreq: 1120, duration: 0.2, type: 'triangle', gain: 0.12, delay: 0.06 });
      }
    }

    // comboStep (0..4) lifts the melody up a scale so a growing ×2/×4/×8/×16 chain is audible
    playGrade(grade, comboStep = 0) {
      const lift = Math.pow(2, [0, 2, 4, 7, 9][Math.max(0, Math.min(4, comboStep | 0))] / 12);
      if (grade === 'JUST') {
        // Radiant harmonic major-9th burst + deep sub impact
        this._tone({ freq: 110, endFreq: 52, duration: 0.28, type: 'sine', gain: 0.24 });
        const notes = [523.25, 659.25, 783.99, 1046.5, 1174.66];
        notes.forEach((n, idx) => {
          this._tone({ freq: n * lift, duration: 0.36, type: 'triangle', gain: 0.11, delay: idx * 0.032 });
        });
      } else if (grade === 'PERFECT') {
        this._tone({ freq: 140, endFreq: 65, duration: 0.18, type: 'sine', gain: 0.19 });
        this._tone({ freq: 587.33 * lift, duration: 0.16, type: 'triangle', gain: 0.13, delay: 0.01 });
        this._tone({ freq: 880 * lift, duration: 0.22, type: 'sine', gain: 0.14, delay: 0.05 });
        this._tone({ freq: 1174.66 * lift, duration: 0.24, type: 'triangle', gain: 0.11, delay: 0.09 });
      } else if (grade === 'GREAT') {
        this._tone({ freq: 440 * lift, duration: 0.11, type: 'triangle', gain: 0.13 });
        this._tone({ freq: 659.25 * lift, duration: 0.15, type: 'sine', gain: 0.12, delay: 0.04 });
      } else if (grade === 'GOOD') {
        this._tone({ freq: 392 * lift, duration: 0.1, type: 'triangle', gain: 0.11 });
        this._tone({ freq: 493.88 * lift, duration: 0.1, type: 'sine', gain: 0.09, delay: 0.04 });
      } else {
        // MISS buzzer + thud
        this._tone({ freq: 185, endFreq: 88, duration: 0.22, type: 'sawtooth', gain: 0.14 });
        this._tone({ freq: 132, endFreq: 62, duration: 0.26, type: 'square', gain: 0.09, delay: 0.05 });
      }
    }

    playRewind() {
      this._tone({ freq: 240, endFreq: 960, duration: 0.18, type: 'sawtooth', gain: 0.1 });
      this._tone({ freq: 420, endFreq: 1320, duration: 0.22, type: 'triangle', gain: 0.12, delay: 0.08 });
    }

    playDamageTaken() {
      this._tone({ freq: 120, endFreq: 42, duration: 0.24, type: 'sawtooth', gain: 0.18 });
    }

    playCoin() {
      this._tone({ freq: 987.77, duration: 0.07, type: 'sine', gain: 0.1 });
      this._tone({ freq: 1318.51, duration: 0.14, type: 'sine', gain: 0.11, delay: 0.055 });
    }

    playVictory() {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((n, i) => {
        this._tone({ freq: n, duration: 0.24, type: 'triangle', gain: 0.13, delay: i * 0.07 });
      });
    }

    playPhaseShift() {
      this._tone({ freq: 180, endFreq: 520, duration: 0.24, type: 'sawtooth', gain: 0.11 });
      this._tone({ freq: 260, endFreq: 780, duration: 0.28, type: 'sawtooth', gain: 0.11, delay: 0.14 });
    }

    playUiClick() {
      // Unified crisp mechanical "カチッ！" click for all buttons (debounced 35ms)
      const nowMs = typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
      if (nowMs - this._lastUiClickMs < 35) return;
      this._lastUiClickMs = nowMs;
      this.playMechanicalClick({ volume: 0.9, pitch: 1.0 });
    }

    playOneUp() {
      // Classic upbeat 16-bit extra-life (1UP!) jingle
      const notes = [659.25, 783.99, 1318.51, 1046.5, 1174.66, 1567.98];
      notes.forEach((n, i) => {
        this._tone({ freq: n, duration: 0.11, type: 'square', gain: 0.075, delay: i * 0.075 });
        this._tone({ freq: n, duration: 0.13, type: 'triangle', gain: 0.11, delay: i * 0.075 });
      });
    }

    playLifeLost() {
      // Distinct life-down buzzer (lighter than full game-over)
      this._tone({ freq: 320, endFreq: 190, duration: 0.11, type: 'sawtooth', gain: 0.11 });
      this._tone({ freq: 210, endFreq: 115, duration: 0.16, type: 'square', gain: 0.08, delay: 0.09 });
    }

    playSlingshotPull() {
      // Subtle rubber stretch tick
      this._tone({ freq: 220, endFreq: 310, duration: 0.055, type: 'triangle', gain: 0.07 });
    }

    playSlingshotShoot() {
      // Snappy elastic twang + high steel ball zip
      this._tone({ freq: 190, endFreq: 680, duration: 0.075, type: 'triangle', gain: 0.16 });
      this._tone({ freq: 520, endFreq: 1240, duration: 0.08, type: 'sine', gain: 0.09, delay: 0.02 });
    }

    playSpreadShoot(count = 3) {
      // Multi-ball fan volley! Rapid staggered elastic snaps!
      const bursts = Math.min(5, Math.max(2, Math.ceil(count / 2)));
      for (let i = 0; i < bursts; i++) {
        this._tone({
          freq: 210 + i * 55,
          endFreq: 760 + i * 95,
          duration: 0.07,
          type: 'triangle',
          gain: 0.13,
          delay: i * 0.022,
        });
      }
      if (count >= 10) {
        this._tone({ freq: 140, endFreq: 420, duration: 0.16, type: 'sawtooth', gain: 0.09 });
      }
    }

    playCharmClink() {
      // Delicate metallic golden pocket-watch charm jingle when tapped or swung!
      this._tone({ freq: 2093, endFreq: 1975, duration: 0.12, type: 'sine', gain: 0.09 });
      this._tone({ freq: 2637, duration: 0.15, type: 'triangle', gain: 0.07, delay: 0.03 });
      this._tone({ freq: 3136, duration: 0.1, type: 'sine', gain: 0.045, delay: 0.065 });
    }

    playWatchDropCatch(light = false) {
      // Antique brass pocket-watch catching taut on its top bow ring: metallic weight + ring clink!
      const vol = light ? 0.72 : 1.0;
      this._tone({ freq: 210, endFreq: 98, duration: 0.075, type: 'triangle', gain: 0.14 * vol });
      this._tone({ freq: 1480, endFreq: 1390, duration: 0.14, type: 'sine', gain: 0.085 * vol, delay: 0.01 });
      this._tone({ freq: 2217, endFreq: 2093, duration: 0.16, type: 'triangle', gain: 0.055 * vol, delay: 0.025 });
      this._tone({ freq: 2793, duration: 0.1, type: 'sine', gain: 0.038 * vol, delay: 0.08 });
    }

    playGemMeteorDrop() {
      // Shimmering crystalline whistle as the Ura Gem plunges from above
      this._tone({ freq: 1760, endFreq: 580, duration: 0.21, type: 'sine', gain: 0.09 });
      this._tone({ freq: 2637, endFreq: 920, duration: 0.18, type: 'triangle', gain: 0.05, delay: 0.02 });
    }

    playGlassShatter() {
      // Violent, earth-shaking crystal & brass destruction impact ("ガッシャァァァン！！バキィッ！！")
      if (this.muted) return;
      const ctx = this.ensure();
      if (!ctx) return;
      try {
        const now = ctx.currentTime;
        // 1A. Heavy full-spectrum crunch detonation (sweeping low-mid smash)
        const dur1 = 0.3;
        const len1 = Math.floor(ctx.sampleRate * dur1);
        const buf1 = ctx.createBuffer(1, len1, ctx.sampleRate);
        const d1 = buf1.getChannelData(0);
        for (let i = 0; i < len1; i++) {
          const env = Math.pow(1 - i / len1, 1.35);
          d1[i] = (Math.random() * 2 - 1) * env;
        }
        const n1 = ctx.createBufferSource();
        n1.buffer = buf1;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        if (lp.frequency && lp.frequency.setValueAtTime) {
          lp.frequency.setValueAtTime(3400, now);
          if (lp.frequency.exponentialRampToValueAtTime) lp.frequency.exponentialRampToValueAtTime(280, now + dur1);
        }
        const g1 = ctx.createGain();
        g1.gain.setValueAtTime(0.58, now);
        g1.gain.exponentialRampToValueAtTime(0.001, now + dur1);
        n1.connect(lp);
        lp.connect(g1);
        g1.connect(ctx.destination);
        n1.start(now);

        // 1B. Razor-sharp high-frequency glass explosion burst
        const dur2 = 0.24;
        const len2 = Math.floor(ctx.sampleRate * dur2);
        const buf2 = ctx.createBuffer(1, len2, ctx.sampleRate);
        const d2 = buf2.getChannelData(0);
        for (let i = 0; i < len2; i++) {
          const env = Math.pow(1 - i / len2, 1.6);
          d2[i] = (Math.random() * 2 - 1) * env;
        }
        const n2 = ctx.createBufferSource();
        n2.buffer = buf2;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        if (hp.frequency && hp.frequency.setValueAtTime) hp.frequency.setValueAtTime(1750, now);
        const g2 = ctx.createGain();
        g2.gain.setValueAtTime(0.5, now);
        g2.gain.exponentialRampToValueAtTime(0.001, now + dur2);
        n2.connect(hp);
        hp.connect(g2);
        g2.connect(ctx.destination);
        n2.start(now);
      } catch (_) {}

      // 2. Massive sub-bass shockwave + metallic case crush
      this._tone({ freq: 165, endFreq: 28, duration: 0.38, type: 'sine', attack: 0.0003, gain: 0.38 });
      this._tone({ freq: 230, endFreq: 42, duration: 0.3, type: 'sawtooth', attack: 0.0003, gain: 0.24 });
      this._tone({ freq: 118, endFreq: 34, duration: 0.22, type: 'square', attack: 0.0003, gain: 0.16 });

      // 3. Secondary violent fracture crack ("バキィッ！") + brass frame warp
      this._noiseImpulse({ filterType: 'bandpass', freq: 3200, q: 1.8, duration: 0.038, attack: 0.0002, gain: 0.65, delay: 0.026 });
      this._tone({ freq: 980, endFreq: 240, duration: 0.065, type: 'sawtooth', attack: 0.0002, gain: 0.16, delay: 0.024 });

      // 4. Violent rain of flying & clattering glass shards ("パリン！ジャラララッ！")
      this._noiseImpulse({ filterType: 'highpass', freq: 3600, q: 1.0, duration: 0.03, attack: 0.0002, gain: 0.38, delay: 0.065 });
      this._noiseImpulse({ filterType: 'highpass', freq: 4200, q: 1.0, duration: 0.028, attack: 0.0002, gain: 0.28, delay: 0.13 });
      this._noiseImpulse({ filterType: 'highpass', freq: 4800, q: 1.0, duration: 0.025, attack: 0.0002, gain: 0.2, delay: 0.21 });

      const shards = [
        { t: 0.0,   f: 4435, d: 0.11, g: 0.14, type: 'square' },
        { t: 0.015, f: 3322, d: 0.12, g: 0.13, type: 'triangle' },
        { t: 0.035, f: 5274, d: 0.09, g: 0.12, type: 'triangle' },
        { t: 0.055, f: 2637, d: 0.13, g: 0.11, type: 'square' },
        { t: 0.08,  f: 6272, d: 0.08, g: 0.1,  type: 'triangle' },
        { t: 0.11,  f: 3951, d: 0.11, g: 0.09, type: 'triangle' },
        { t: 0.145, f: 4978, d: 0.1,  g: 0.08, type: 'triangle' },
        { t: 0.185, f: 2960, d: 0.12, g: 0.07, type: 'triangle' },
        { t: 0.23,  f: 5588, d: 0.09, g: 0.06, type: 'triangle' },
        { t: 0.28,  f: 3520, d: 0.11, g: 0.045, type: 'triangle' },
        { t: 0.34,  f: 4699, d: 0.09, g: 0.035, type: 'triangle' },
      ];
      for (const s of shards) {
        this._tone({ freq: s.f, endFreq: s.f * 0.93, duration: s.d, type: s.type, attack: 0.0003, gain: s.g, delay: s.t });
      }
    }

    playWoodClank() {
      // Hollow wooden festival booth knock when missing a target
      this._tone({ freq: 260, endFreq: 120, duration: 0.065, type: 'triangle', gain: 0.14 });
      this._tone({ freq: 170, endFreq: 85, duration: 0.07, type: 'square', gain: 0.05, delay: 0.015 });
    }

    playTargetHit(rarity = 'R') {
      // Crisp prize knockdown "PAKON!" + rarity chime
      this._tone({ freq: 920, endFreq: 320, duration: 0.05, type: 'square', gain: 0.11 });
      this._tone({ freq: 540, endFreq: 210, duration: 0.07, type: 'triangle', gain: 0.15, delay: 0.01 });
      if (rarity === 'UR') {
        [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98].forEach((n, i) => {
          this._tone({ freq: n, duration: 0.28, type: 'triangle', gain: 0.11, delay: 0.03 + i * 0.04 });
        });
      } else if (rarity === 'SSR') {
        [587.33, 739.99, 880, 1174.66].forEach((n, i) => {
          this._tone({ freq: n, duration: 0.24, type: 'triangle', gain: 0.12, delay: 0.03 + i * 0.045 });
        });
      } else if (rarity === 'SR') {
        [523.25, 659.25, 880].forEach((n, i) => {
          this._tone({ freq: n, duration: 0.18, type: 'triangle', gain: 0.11, delay: 0.03 + i * 0.045 });
        });
      } else {
        this._tone({ freq: 659.25, duration: 0.11, type: 'triangle', gain: 0.11, delay: 0.03 });
        this._tone({ freq: 880, duration: 0.15, type: 'sine', gain: 0.1, delay: 0.08 });
      }
    }

    playBombThrow() {
      // Hissing fuse whistle + heavy brass lob whoosh
      this._tone({ freq: 340, endFreq: 760, duration: 0.11, type: 'triangle', gain: 0.15 });
      this._tone({ freq: 1400, endFreq: 900, duration: 0.18, type: 'sawtooth', gain: 0.05, delay: 0.04 });
    }

    playBombExplode() {
      // Chunky 16-bit SNES demolition boom: deep bass drop + crackling filtered noise burst + victory chime!
      const ctx = this.ensure();
      if (!ctx) return;
      const now = ctx.currentTime;
      this._tone({ freq: 185, endFreq: 32, duration: 0.42, type: 'sawtooth', gain: 0.22 });
      this._tone({ freq: 120, endFreq: 26, duration: 0.5, type: 'triangle', gain: 0.24, delay: 0.01 });
      this._tone({ freq: 290, endFreq: 55, duration: 0.25, type: 'square', gain: 0.1, delay: 0.02 });

      const dur = 0.44;
      const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        const env = Math.pow(1 - i / data.length, 1.85);
        data[i] = (Math.random() * 2 - 1) * env;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1600, now);
      filter.frequency.exponentialRampToValueAtTime(160, now + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.28, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);
      src.connect(filter);
      filter.connect(g);
      g.connect(ctx.destination);
      src.start(now);
    }

    playCardDeal(index = 0) {
      // Crisp physical cardstock slide-whoosh ("シュッ！") from the deck
      const p = 1 + Math.min(5, Math.max(0, index)) * 0.045;
      // Linen paper sliding across cardstock + air flutter
      this._noiseImpulse({
        filterType: 'bandpass',
        freq: 1150 * p,
        endFreq: 3150 * p,
        q: 1.5,
        duration: 0.056,
        attack: 0.009,
        gain: 0.28,
      });
      // Crisp trailing edge release flick
      this._noiseImpulse({
        filterType: 'highpass',
        freq: 3200 * p,
        q: 1.0,
        duration: 0.014,
        attack: 0.0005,
        gain: 0.22,
        delay: 0.022,
      });
      // Soft felt table settle cushion
      this._tone({
        freq: 220 * p,
        endFreq: 112 * p,
        duration: 0.026,
        type: 'sine',
        attack: 0.002,
        gain: 0.065,
        delay: 0.026,
      });
    }

    playCardFlip(rarity = 'R') {
      // Snappy physical cardstock bend & flip ("ペラッ！パシッ！")
      // Stage 1: Paper arc whoosh
      this._noiseImpulse({
        filterType: 'bandpass',
        freq: 920,
        endFreq: 3650,
        q: 1.8,
        duration: 0.044,
        attack: 0.006,
        gain: 0.26,
      });
      // Stage 2: Crisp cardstock snap peak ("パシッ！")
      const tSnap = 0.028;
      this._noiseImpulse({
        filterType: 'highpass',
        freq: 2650,
        q: 1.0,
        duration: 0.015,
        attack: 0.0003,
        gain: 0.42,
        delay: tSnap,
      });
      this._noiseImpulse({
        filterType: 'bandpass',
        freq: 4300,
        q: 2.2,
        duration: 0.018,
        attack: 0.0004,
        gain: 0.32,
        delay: tSnap,
      });
      this._tone({
        freq: 540,
        endFreq: 195,
        duration: 0.024,
        type: 'triangle',
        attack: 0.0004,
        gain: 0.14,
        delay: tSnap,
      });
      // Delicate foil glint for high-rarity card reveals
      if (rarity === 'UR') {
        this._tone({ freq: 1318.5, duration: 0.16, type: 'triangle', gain: 0.085, delay: 0.042 });
        this._tone({ freq: 1975.5, duration: 0.22, type: 'sine', gain: 0.075, delay: 0.078 });
      } else if (rarity === 'SSR') {
        this._tone({ freq: 1174.66, duration: 0.14, type: 'triangle', gain: 0.07, delay: 0.044 });
        this._tone({ freq: 1567.98, duration: 0.16, type: 'sine', gain: 0.055, delay: 0.08 });
      }
    }

    playCardShuffle(count = 6) {
      // Rapid physical riffle-shuffle cascade ("パララララッ！") + square-up deck tap
      const n = Math.min(9, Math.max(3, Math.floor(count) || 6));
      for (let i = 0; i < n; i++) {
        const t = i * 0.024;
        const p = 0.94 + i * 0.05;
        this._noiseImpulse({
          filterType: 'bandpass',
          freq: 2750 * p,
          endFreq: 4200 * p,
          q: 2.0,
          duration: 0.016,
          attack: 0.0004,
          gain: 0.26,
          delay: t,
        });
        this._tone({
          freq: 660 * p,
          endFreq: 240 * p,
          duration: 0.015,
          type: 'triangle',
          attack: 0.0004,
          gain: 0.075,
          delay: t,
        });
      }
      // Clean square-up deck tap at the end
      const tEnd = n * 0.024 + 0.024;
      this._noiseImpulse({
        filterType: 'lowpass',
        freq: 1900,
        q: 1.0,
        duration: 0.02,
        attack: 0.0003,
        gain: 0.24,
        delay: tEnd,
      });
      this._tone({
        freq: 210,
        endFreq: 88,
        duration: 0.032,
        type: 'sine',
        attack: 0.0005,
        gain: 0.12,
        delay: tEnd,
      });
    }

    playCardPlace() {
      // Tactile felt-table card slap / slot snap ("パチン！")
      this._tone({
        freq: 185,
        endFreq: 72,
        duration: 0.038,
        type: 'sine',
        attack: 0.0004,
        gain: 0.22,
      });
      this._noiseImpulse({
        filterType: 'bandpass',
        freq: 2250,
        endFreq: 1250,
        q: 1.8,
        duration: 0.02,
        attack: 0.0003,
        gain: 0.44,
      });
      this._noiseImpulse({
        filterType: 'highpass',
        freq: 3600,
        q: 1.0,
        duration: 0.011,
        attack: 0.0002,
        gain: 0.32,
        delay: 0.004,
      });
      this._tone({
        freq: 820,
        endFreq: 310,
        duration: 0.018,
        type: 'triangle',
        attack: 0.0003,
        gain: 0.14,
        delay: 0.003,
      });
    }

    playCardClone() {
      // Mechanical press stamp + sparkling twin-card chime
      this._tone({ freq: 220, endFreq: 110, duration: 0.08, type: 'square', gain: 0.12 });
      [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((n, i) => {
        this._tone({ freq: n, duration: 0.18, type: 'triangle', gain: 0.11, delay: 0.06 + i * 0.045 });
      });
    }
  }

  root.ChronoAudio = new SoundEngine();
})(typeof globalThis !== 'undefined' ? globalThis : window);
