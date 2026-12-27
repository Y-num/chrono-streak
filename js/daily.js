/**
 * 今日の一刻 (daily challenge)
 * Five targets a day, identical for every player, one official try each. No cards, no gimmicks.
 * The logic part is pure (Node-testable); mount() wires the screen.
 */
(function (root) {
  'use strict';

  const STOPS = 5;
  const MAX_MISS_SEC = 1.0; // a stop can never cost more than this
  const GRADES = [
    { max: 0.005, key: 'JUST', mark: '🟨' },
    { max: 0.045, key: 'PERFECT', mark: '🟩' },
    { max: 0.11, key: 'GREAT', mark: '🟦' },
    { max: 0.3, key: 'SAFE', mark: '🟪' },
    { max: Infinity, key: 'MISS', mark: '⬛' },
  ];
  const RANKS = [
    { max: 0.05, name: '神域' },
    { max: 0.15, name: '達人' },
    { max: 0.3, name: '熟練' },
    { max: 0.6, name: '上々' },
    { max: Infinity, name: '見習い' },
  ];
  const REWARD_BASE = 50;
  const REWARD_FINE = 50;
  const FINE_TOTAL = 0.3;

  const r2 = (n) => Math.round(n * 100) / 100;
  const r3 = (n) => Math.round(n * 1000) / 1000;

  // Themes keep the days from feeling alike while staying a plain stopwatch test.
  const THEMES = [
    { name: 'いつもの刻', make: (rnd) => [2, 3, 4, 3, 5].map((b) => r2(b + rnd() * 1.4 - 0.7)) },
    { name: '短い刻', make: (rnd) => Array.from({ length: STOPS }, () => r2(1.2 + rnd() * 1.3)) },
    { name: '長い刻', make: (rnd) => Array.from({ length: STOPS }, () => r2(5 + rnd() * 3.5)) },
    { name: '昇る刻', make: (rnd) => { const s = 1.2 + rnd() * 0.6; const d = 0.7 + rnd() * 0.6; return Array.from({ length: STOPS }, (_, i) => r2(s + d * i)); } },
    { name: '沈む刻', make: (rnd) => { const s = 5.2 + rnd() * 0.8; const d = 0.7 + rnd() * 0.3; return Array.from({ length: STOPS }, (_, i) => r2(s - d * i)); } },
    { name: '同じ刻', make: (rnd) => { const t = r2(2 + rnd() * 2.5); return Array.from({ length: STOPS }, () => t); } },
    { name: '揺れる刻', make: (rnd) => Array.from({ length: STOPS }, (_, i) => r2(i % 2 ? 4.4 + rnd() * 1.6 : 1.4 + rnd() * 0.8)) },
  ];

  function dateKey(d = new Date()) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  const isKey = (k) => typeof k === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(k);

  function dayNumber(key) {
    const [y, m, d] = key.split('-').map(Number);
    return Math.round(Date.UTC(y, m - 1, d) / 86400000);
  }

  function seededRandom(key) {
    let h = 2166136261;
    for (const ch of `chrono-daily:${key}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return () => {
      h = (h + 0x6d2b79f5) | 0;
      let t = Math.imul(h ^ (h >>> 15), 1 | h);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function getChallenge(key) {
    // Walk the themes in a fixed order so the same one never comes up two days in a row.
    const theme = THEMES[(((dayNumber(key) * 3) % THEMES.length) + THEMES.length) % THEMES.length];
    return { key, theme: theme.name, targets: theme.make(seededRandom(key)) };
  }

  const gradeOf = (delta) => GRADES.find((g) => Math.abs(delta) <= g.max + 1e-9);
  const rankOf = (total) => RANKS.find((r) => total <= r.max + 1e-9);
  const totalOf = (stops) => r2(stops.reduce((sum, d) => sum + Math.min(MAX_MISS_SEC, Math.abs(d)), 0));

  function normalize(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const stops = (Array.isArray(src.stops) ? src.stops : [])
      .map(Number)
      .filter((n) => Number.isFinite(n))
      .slice(0, STOPS)
      .map((n) => r3(Math.max(-9, Math.min(9, n))));
    const count = (n) => Math.max(0, Math.floor(Number(n) || 0));
    return {
      key: isKey(src.key) ? src.key : null,
      stops: isKey(src.key) ? stops : [],
      lastDoneKey: isKey(src.lastDoneKey) ? src.lastDoneKey : null,
      streak: count(src.streak),
      days: count(src.days),
      best: src.best == null || !Number.isFinite(Number(src.best)) ? null : Math.max(0, r2(Number(src.best))),
    };
  }

  function getToday(meta, key) {
    if (meta.daily && meta.daily.key === key) return meta.daily;
    meta.daily = { ...normalize(meta.daily), key, stops: [] };
    return meta.daily;
  }

  /** Records one stop. Returns { done, total, rewardPt, isBest } (reward only on the day's last stop). */
  function recordStop(meta, key, delta) {
    const day = getToday(meta, key);
    if (day.stops.length >= STOPS) return { done: true, total: totalOf(day.stops), rewardPt: 0, isBest: false };
    day.stops.push(r3(Math.max(-MAX_MISS_SEC, Math.min(MAX_MISS_SEC, delta))));
    const total = totalOf(day.stops);
    if (day.stops.length < STOPS) return { done: false, total, rewardPt: 0, isBest: false };

    // Turning the device clock back never pays twice.
    const fresh = !day.lastDoneKey || key > day.lastDoneKey;
    const isBest = day.best == null || total < day.best;
    if (isBest) day.best = total;
    if (fresh) {
      const gap = day.lastDoneKey ? dayNumber(key) - dayNumber(day.lastDoneKey) : 0;
      day.streak = gap === 1 ? day.streak + 1 : 1;
      day.days += 1;
      day.lastDoneKey = key;
    }
    return { done: true, total, isBest, rewardPt: fresh ? REWARD_BASE + (total <= FINE_TOTAL ? REWARD_FINE : 0) : 0 };
  }

  function shareText(day, url = '') {
    const [, m, d] = day.key.split('-').map(Number);
    const total = totalOf(day.stops);
    const lines = [
      `CHRONO STREAK 今日の一刻 ${m}/${d}`,
      day.stops.map((s) => gradeOf(s).mark).join(''),
      `合計ズレ ${total.toFixed(2)}秒【${rankOf(total).name}】${day.streak > 1 ? ` ${day.streak}日連続` : ''}`,
    ];
    if (url) lines.push(url);
    return lines.join('\n');
  }

  // ==================== SCREEN ====================
  function mount({ getMeta, save, audio, fx, toast, grantPt, close, shareUrl }) {
    const $ = (id) => document.getElementById(id);
    const REVEAL_MS = 380;
    let phase = 'idle'; // idle | running | reveal | done
    let t0 = 0;
    let raf = 0;
    let timer = 0;
    let tick = 0;
    let challenge = null;
    let last = null;

    const isOpen = () => $('screen-daily').classList.contains('is-active');
    const day = () => getToday(getMeta(), challenge.key);
    const inputTime = (e) => {
      const now = performance.now();
      const ts = e && Number(e.timeStamp);
      return ts > 0 && ts <= now && now - ts < 400 ? ts : now;
    };
    const signed = (d) => `${d > 0 ? '+' : d < 0 ? '-' : '±'}${Math.abs(d).toFixed(2)}`;

    function setHand(deg, shown) {
      $('daily-hand').setAttribute('transform', `rotate(${deg.toFixed(2)} 60 60)`);
      $('daily-hand').style.opacity = shown ? '1' : '0';
    }

    function render() {
      const cur = day();
      const idx = cur.stops.length;
      const done = idx >= STOPS;
      const [, m, d] = challenge.key.split('-').map(Number);
      $('daily-date').textContent = `${m}/${d}`;
      $('daily-theme').textContent = challenge.theme;
      const showTarget = challenge.targets[Math.min(idx, STOPS - 1)];
      $('daily-target').textContent = done && phase !== 'reveal' ? totalOf(cur.stops).toFixed(2) : showTarget.toFixed(2);
      $('daily-target-label').textContent = done && phase !== 'reveal' ? '合計ズレ' : '目標';
      $('daily-pips').innerHTML = challenge.targets
        .map((t, i) => {
          const s = cur.stops[i];
          const cls = s == null ? (i === idx && !done ? 'is-now' : '') : `is-${gradeOf(s).key.toLowerCase()}`;
          return `<span class="daily-pip ${cls}"><b>${s == null ? t.toFixed(2) : signed(s)}</b></span>`;
        })
        .join('');
      const finished = done && phase !== 'reveal';
      $('daily-result').textContent = finished
        ? `${rankOf(totalOf(cur.stops)).name}${cur.streak > 1 ? ` ・ ${cur.streak}日連続` : ''}`
        : last && phase === 'idle'
          ? `${gradeOf(last.delta).key} ${signed(last.delta)}`
          : '';
      $('daily-result').dataset.grade = finished ? 'done' : last && phase === 'idle' ? gradeOf(last.delta).key : '';
      $('btn-daily-stop').textContent = phase === 'running' ? 'ストップ' : '計測開始';
      $('btn-daily-stop').classList.toggle('is-running', phase === 'running');
      $('btn-daily-stop').style.display = finished ? 'none' : '';
      $('btn-daily-stop').disabled = phase === 'reveal';
      $('btn-daily-share').style.display = finished ? '' : 'none';
      $('daily-watch').classList.toggle('is-running', phase === 'running');
    }

    function stopLoop() {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      raf = 0;
      timer = 0;
    }

    function start(e) {
      phase = 'running';
      last = null;
      tick = 0;
      t0 = inputTime(e);
      audio.playStart();
      fx.haptic(8);
      setHand(0, false);
      render();
      const target = challenge.targets[day().stops.length];
      const loop = (now) => {
        if (phase !== 'running') return;
        const el = (now - t0) / 1000;
        if (el * 6 > tick + 1) {
          tick = Math.floor(el * 6);
          audio.playEscapementTick(tick % 2 === 1);
        }
        if (el >= target + MAX_MISS_SEC) {
          finishStop(target + MAX_MISS_SEC);
          return;
        }
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    }

    function finishStop(elapsed) {
      stopLoop();
      const idx = day().stops.length;
      const target = challenge.targets[idx];
      const delta = r2(r2(elapsed) - target);
      phase = 'reveal';
      audio.playStopwatchStop();
      // Saved before the reveal, so closing the page cannot undo a stop.
      const res = recordStop(getMeta(), challenge.key, delta);
      if (res.rewardPt) grantPt(res.rewardPt);
      save();
      last = { delta: day().stops[idx] };

      const settle = () => {
        const grade = gradeOf(delta).key;
        phase = res.done ? 'done' : 'idle';
        setHand(((target + delta) / target) * 270, true);
        render();
        if (grade === 'MISS') audio.playLap(false);
        else audio.playGrade(grade, day().stops.length - 1);
        fx.haptic(grade === 'JUST' ? [12, 40, 20] : 10);
        const box = $('daily-watch').getBoundingClientRect();
        if (grade === 'JUST' || grade === 'PERFECT') {
          fx.ring(box.left + box.width / 2, box.top + box.height / 2, grade === 'JUST' ? '#facc15' : '#34d399', 110);
        }
        if (res.done && res.rewardPt) toast(`今日の一刻 達成 ＋${res.rewardPt}PT`);
      };

      $('daily-pips').children[idx].classList.add('is-now');
      $('btn-daily-stop').disabled = true;
      $('daily-watch').classList.remove('is-running');
      if (fx.prefersReducedMotion()) {
        settle();
        return;
      }
      const r0 = performance.now();
      const draw = (now) => {
        if (phase !== 'reveal') return;
        const p = Math.max(0, Math.min(1, (now - r0) / REVEAL_MS));
        setHand(((target + delta) / target) * 270 * (1 - Math.pow(1 - p, 3)), true);
        if (p < 1) raf = requestAnimationFrame(draw);
      };
      raf = requestAnimationFrame(draw);
      timer = setTimeout(() => {
        cancelAnimationFrame(raf);
        settle();
      }, REVEAL_MS);
    }

    function press(e) {
      if (phase === 'running') finishStop((inputTime(e) - t0) / 1000);
      else if (phase === 'idle') start(e);
    }

    /** Leaving mid-measurement voids it, unless the target has already gone by. */
    function interrupt() {
      if (phase !== 'running') return;
      const el = (performance.now() - t0) / 1000;
      if (el > challenge.targets[day().stops.length]) {
        finishStop(el);
        return;
      }
      stopLoop();
      phase = 'idle';
      render();
      toast('⏸ 中断したので、いまの計測はノーカウント');
    }

    function open() {
      stopLoop();
      challenge = getChallenge(dateKey());
      last = null;
      phase = day().stops.length >= STOPS ? 'done' : 'idle';
      setHand(0, false);
      render();
    }

    function leave() {
      interrupt();
      stopLoop();
      phase = 'idle';
      close();
    }

    async function share() {
      const text = shareText(day(), shareUrl());
      try {
        await navigator.clipboard.writeText(text);
        toast('📋 結果をコピーしました');
      } catch (_) {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        toast(ok ? '📋 結果をコピーしました' : 'コピーできませんでした');
      }
    }

    const ticks = $('daily-ticks');
    for (let i = 0; i < 12; i += 1) {
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', '60');
      line.setAttribute('x2', '60');
      line.setAttribute('y1', '6');
      line.setAttribute('y2', i % 3 ? '10' : '13');
      line.setAttribute('transform', `rotate(${i * 30} 60 60)`);
      ticks.appendChild(line);
    }
    const onPress = (e) => {
      if (e.button > 0) return;
      e.preventDefault();
      press(e);
    };
    $('btn-daily-stop').addEventListener('pointerdown', onPress);
    $('daily-watch').addEventListener('pointerdown', onPress);
    $('btn-daily-share').addEventListener('click', share);
    $('btn-daily-back').addEventListener('click', leave);
    document.addEventListener('visibilitychange', () => document.hidden && isOpen() && interrupt());
    window.addEventListener('keydown', (e) => {
      if (!isOpen() || e.repeat) return;
      if (e.code === 'Space' || e.code === 'Enter') {
        if (e.target && e.target.closest && e.target.closest('#btn-daily-back, #btn-daily-share')) return;
        e.preventDefault();
        press(e);
      } else if (e.code === 'Escape') {
        leave();
      }
    });

    return { open };
  }

  /** Short label for the title screen: empty until today's five stops are done. */
  function titleMeta(meta, key = dateKey()) {
    const day = meta && meta.daily;
    if (!day || day.key !== key || !day.stops.length) return '';
    return day.stops.length >= STOPS ? `${totalOf(day.stops).toFixed(2)}秒` : `${day.stops.length}/${STOPS}`;
  }

  root.ChronoDaily = { STOPS, THEMES, dateKey, getChallenge, gradeOf, rankOf, totalOf, normalize, getToday, recordStop, shareText, titleMeta, mount };
})(typeof window !== 'undefined' ? window : globalThis);
