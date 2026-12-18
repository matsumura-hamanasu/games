/*
 * feel-kit.js — スマホ向けブラウザゲームの「手触り」キット（依存なし・1ファイル）
 *
 * 使い方: <script src="feel-kit.js"></script> もしくは中身を単一HTMLに貼る。
 *   const F = FeelKit.create({ bpm: 120, key: 'C', scale: 'major' });
 *   // 毎フレーム: const dt = F.step(realDt);   ← ヒットストップ中は dt が小さくなる
 *   //            const {x, y, rot} = F.camera(); ctx.translate(x, y); ctx.rotate(rot);
 *   //            F.drawParticles(ctx);  F.drawPops(ctx);
 *   // 出来事:     F.feedback('medium', x, y, { sfx: 'hit', color: '#ff5d8f' });
 *
 * 中身: 減衰トラウマ式の画面揺れ / 重なっても壊れないヒットストップ / ばね（response と dampingRatio）/
 *       イージング / 粒子 / 数字ポップ / 効果音シンセ（ZzFX 由来、MIT, Frank Force）/
 *       調にそろえた音程・連続取得で音階が上がる / BPM に合わせた発音（音はめ）/ 振動 / 動きを減らす設定。
 *
 * 根拠: design/game-feel-guide.md（awesome-gamedev-agent-skills の game-feel、threejs-game-skills の game-feel.md、
 *       任天堂「開発者に訊きました：スーパーマリオブラザーズ ワンダー」、emilkowalski/skills apple-design）
 * ライセンス: このファイルは MIT。zzfxGen 部分は ZzFX (MIT, Copyright 2019 Frank Force) を改変。
 */
(function (root) {
  'use strict';

  // ---------- イージング ----------
  const Ease = {
    linear: t => t,
    outCubic: t => 1 - Math.pow(1 - t, 3),
    outQuint: t => 1 - Math.pow(1 - t, 5),
    inCubic: t => t * t * t,
    inOutCubic: t => (t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    outBack: (t, s = 1.70158) => 1 + (s + 1) * Math.pow(t - 1, 3) + s * Math.pow(t - 1, 2),
    outElastic: t => (t === 0 || t === 1 ? t : Math.pow(2, -10 * t) * Math.sin((t * 10 - .75) * (2 * Math.PI) / 3) + 1),
    // CSS cubic-bezier(.23,1,.32,1) 相当の強い ease-out（Appllama 推奨）
    outStrong: t => 1 - Math.pow(1 - t, 4),
  };

  // ---------- ばね（apple-design: response 秒, dampingRatio 1.0=弾まない / 0.8=少し弾む） ----------
  class Spring {
    constructor(value = 0, { response = 0.35, damping = 1.0 } = {}) {
      this.value = value; this.target = value; this.velocity = 0;
      this.set(response, damping);
    }
    set(response, damping) {
      this.response = response; this.damping = damping;
      const w = 2 * Math.PI / Math.max(0.01, response);
      this.k = w * w; this.c = 2 * damping * w; return this;
    }
    to(target, velocity) { this.target = target; if (velocity !== undefined) this.velocity = velocity; return this; }
    snap(v) { this.value = this.target = v; this.velocity = 0; return this; }
    impulse(v) { this.velocity += v; return this; }
    update(dt) {
      // 半陰的オイラーを細かく刻んで安定させる
      let t = Math.min(dt, 0.1);
      while (t > 0) {
        const h = Math.min(t, 1 / 240);
        const a = -this.k * (this.value - this.target) - this.c * this.velocity;
        this.velocity += a * h; this.value += this.velocity * h; t -= h;
      }
      if (this.settled()) { this.value = this.target; this.velocity = 0; }
      return this.value;
    }
    settled(eps = 1e-3) { return Math.abs(this.value - this.target) < eps && Math.abs(this.velocity) < eps * 10; }
  }

  // ---------- 音階 ----------
  const NOTE = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
  const SCALES = {
    major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10],
    pentatonic: [0, 2, 4, 7, 9], minorPentatonic: [0, 3, 5, 7, 10],
  };
  function degreeToHz(key, scale, degree, octave = 5) {
    const sc = SCALES[scale] || SCALES.major;
    const o = Math.floor(degree / sc.length), d = ((degree % sc.length) + sc.length) % sc.length;
    const midi = 12 * (octave + 1 + o) + (NOTE[key] || 0) + sc[d];
    return 440 * Math.pow(2, (midi - 69) / 12);
  }

  // ---------- ZzFX 由来の波形生成（バッファを返す。再生は別） ----------
  function zzfxGen(sampleRate, volume = 1, randomness = .05, frequency = 220, attack = 0, sustain = 0, release = .1,
    shape = 0, shapeCurve = 1, slide = 0, deltaSlide = 0, pitchJump = 0, pitchJumpTime = 0, repeatTime = 0, noise = 0,
    modulation = 0, bitCrush = 0, delay = 0, sustainVolume = 1, decay = 0, tremolo = 0, filter = 0, rand = Math.random) {
    const PI2 = Math.PI * 2, abs = Math.abs, sign = v => (v < 0 ? -1 : 1);
    let startSlide = slide *= 500 * PI2 / sampleRate / sampleRate;
    let startFrequency = frequency *= (1 + randomness * 2 * rand() - randomness) * PI2 / sampleRate;
    let modOffset = 0, repeat = 0, crush = 0, jump = 1, length, b = [], t = 0, i = 0, s = 0, f;
    const quality = 2, w = PI2 * abs(filter) * 2 / sampleRate, cos = Math.cos(w), alpha = Math.sin(w) / 2 / quality,
      a0 = 1 + alpha, a1 = -2 * cos / a0, a2 = (1 - alpha) / a0, b0 = (1 + sign(filter) * cos) / 2 / a0,
      b1 = -(sign(filter) + cos) / a0, b2 = b0;
    let x2 = 0, x1 = 0, y2 = 0, y1 = 0;
    attack = attack * sampleRate || 9; decay *= sampleRate; sustain *= sampleRate; release *= sampleRate;
    delay *= sampleRate; deltaSlide *= 500 * PI2 / sampleRate ** 3; modulation *= PI2 / sampleRate;
    pitchJump *= PI2 / sampleRate; pitchJumpTime *= sampleRate; repeatTime = repeatTime * sampleRate | 0;
    for (length = attack + decay + sustain + release + delay | 0; i < length; b[i++] = s * volume) {
      if (!(++crush % (bitCrush * 100 | 0))) {
        s = shape ? shape > 1 ? shape > 2 ? shape > 3 ? shape > 4 ? (t / PI2 % 1 < shapeCurve / 2) * 2 - 1 :
          Math.sin(t ** 3) : Math.max(Math.min(Math.tan(t), 1), -1) : 1 - (2 * t / PI2 % 2 + 2) % 2 :
          1 - 4 * abs(Math.round(t / PI2) - t / PI2) : Math.sin(t);
        s = (repeatTime ? 1 - tremolo + tremolo * Math.sin(PI2 * i / repeatTime) : 1) *
          (shape > 4 ? s : sign(s) * abs(s) ** shapeCurve) *
          (i < attack ? i / attack : i < attack + decay ? 1 - ((i - attack) / decay) * (1 - sustainVolume) :
            i < attack + decay + sustain ? sustainVolume : i < length - delay ? (length - i - delay) / release * sustainVolume : 0);
        s = delay ? s / 2 + (delay > i ? 0 : (i < length - delay ? 1 : (length - i) / delay) * b[i - delay | 0] / 2 / volume) : s;
        if (filter) s = y1 = b2 * x2 + b1 * (x2 = x1) + b0 * (x1 = s) - a2 * y2 - a1 * (y2 = y1);
      }
      f = (frequency += slide += deltaSlide) * Math.cos(modulation * modOffset++);
      t += f + f * noise * (i * i * PI2 % 2 - 1);
      if (jump && ++jump > pitchJumpTime) { frequency += pitchJump; startFrequency += pitchJump; jump = 0; }
      if (repeatTime && !(++repeat % repeatTime)) { frequency = startFrequency; slide = startSlide; jump ||= 1; }
    }
    return b;
  }

  // 効果音プリセット（ZzFX 引数。frequency は null なら調に合わせて差し替える）
  // グミらしさ: 柔らかい三角波/サイン、短いピッチ上昇、低域の「ぽよん」
  const SFX = {
    tap:    [.6, 0, null, 0, .01, .04, 1, 1.6, 0, 0, 0, 0, 0, 0, 0, 0, 0, .6],
    ui:     [.4, 0, null, 0, .005, .03, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, .8],
    pop:    [.9, .05, null, .005, .02, .08, 0, 1.8, 30, 0, 0, 0, 0, 0, 0, 0, 0, .7],
    coin:   [.7, 0, null, 0, .02, .18, 1, 1.4, 0, 0, null, .05, 0, 0, 0, 0, 0, .8],
    boing:  [1, .05, 180, .01, .06, .22, 0, 1.2, -6, 1, 0, 0, 0, 0, 12, 0, 0, .9],
    jump:   [.8, .05, null, .01, .03, .12, 1, 1.5, 12, 0, 0, 0, 0, 0, 0, 0, 0, .7],
    land:   [.9, .1, 90, .005, .02, .1, 4, 1, -8, 0, 0, 0, 0, .6, 0, 0, 0, .7],
    hit:    [1.2, .1, 160, .005, .03, .14, 4, 1.6, -9, 0, 0, 0, 0, .8, 0, .1, 0, .6],
    boom:   [1.6, .1, 70, .01, .12, .5, 4, 2, -2, 0, 0, 0, 0, 1, 0, .3, 0, .5],
    whoosh: [.6, .2, 300, .05, .05, .2, 4, .5, -15, 0, 0, 0, 0, 1, 0, 0, 0, .5, 0, 0, 1200],
    fail:   [.8, 0, null, .01, .1, .3, 2, 1, -2, 0, 0, 0, 0, 0, 0, 0, 0, .6],
  };

  function create(opts = {}) {
    const o = Object.assign({ bpm: 120, key: 'C', scale: 'pentatonic', volume: .7, rng: Math.random, maxParticles: 400 }, opts);
    const reduced = !!(opts.reducedMotion ?? (root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches));
    const S = {
      opts: o, reducedMotion: reduced, shakeStrength: reduced ? 0 : 1, haptics: true, muted: false,
      trauma: 0, traumaDecay: 1.4, _t: 0, timeScale: 1, _stopUntil: 0, _prevScale: 1, now: 0,
      particles: [], pops: [], tweens: [], combo: 0, _comboAt: -1, flash: 0,
    };

    // ---- 時間: 本物の dt を渡すと、ヒットストップ込みのゲーム用 dt を返す ----
    S.step = function (realDt) {
      realDt = Math.min(Math.max(realDt, 0), 0.1);
      S.now += realDt;
      if (S._stopUntil && S.now >= S._stopUntil) { S.timeScale = S._prevScale; S._stopUntil = 0; }
      // 揺れ・演出は本物の時間で進める（止まっても揺れは収まる）
      S.trauma = Math.max(0, S.trauma - S.traumaDecay * realDt);
      S._t += realDt * 30;
      S.flash = Math.max(0, S.flash - realDt * 6);
      updateParticles(realDt); updatePops(realDt); updateTweens(realDt);
      return realDt * S.timeScale;
    };

    // ---- 画面揺れ（トラウマの2乗、サイン合成。毎フレーム乱数にしない） ----
    S.shake = function (amount) { S.trauma = Math.min(1, S.trauma + Math.max(0, amount)); };
    S.camera = function (maxX = 14, maxY = 10, maxRot = 0.05) {
      const k = S.trauma * S.trauma * S.shakeStrength;
      if (!k) return { x: 0, y: 0, rot: 0 };
      return { x: maxX * k * Math.sin(S._t * 1.7), y: maxY * k * Math.sin(S._t * 2.3 + 1), rot: maxRot * k * Math.sin(S._t * 1.1 + 2) };
    };

    // ---- ヒットストップ（重なっても最遅の締切まで、元の速度へ戻す） ----
    S.hitstop = function (ms = 60, slow = 0.05) {
      if (ms <= 0) return;
      if (!S._stopUntil) S._prevScale = S.timeScale;
      S._stopUntil = Math.max(S._stopUntil, S.now + ms / 1000);
      S.timeScale = Math.min(S.timeScale, slow);
    };

    // ---- トゥイーン（値のオブジェクトを動かす。途中で同じ key を上書き可能＝割り込める） ----
    S.tween = function (obj, prop, to, dur = .25, ease = Ease.outCubic, key) {
      key = key || prop;
      S.tweens = S.tweens.filter(t => !(t.obj === obj && t.key === key));
      S.tweens.push({ obj, prop, key, from: obj[prop], to, dur: Math.max(.001, dur), t: 0, ease });
    };
    function updateTweens(dt) {
      for (const tw of S.tweens) { tw.t = Math.min(1, tw.t + dt / tw.dur); tw.obj[tw.prop] = tw.from + (tw.to - tw.from) * tw.ease(tw.t); }
      S.tweens = S.tweens.filter(tw => tw.t < 1);
    }

    // ---- つぶれ・伸び（見た目専用。当たり判定は変えない） obj.sx/obj.sy を使う ----
    S.squash = function (obj, amount = .25, dur = .28) {
      if (obj.sx === undefined) { obj.sx = 1; obj.sy = 1; }
      const a = S.reducedMotion ? amount * .3 : amount;
      obj.sx = 1 + a; obj.sy = 1 - a * .8;
      S.tween(obj, 'sx', 1, dur, Ease.outElastic); S.tween(obj, 'sy', 1, dur, Ease.outElastic);
    };
    S.stretch = function (obj, amount = .2, dur = .22) {
      if (obj.sx === undefined) { obj.sx = 1; obj.sy = 1; }
      obj.sx = 1 - amount * .6; obj.sy = 1 + amount;
      S.tween(obj, 'sx', 1, dur, Ease.outBack); S.tween(obj, 'sy', 1, dur, Ease.outBack);
    };

    // ---- 粒子 ----
    S.burst = function (x, y, n = 10, { color = '#fff', colors, speed = 220, life = .5, size = 5, gravity = 600, spread = Math.PI * 2, angle = -Math.PI / 2, shape = 'circle' } = {}) {
      if (S.reducedMotion) n = Math.ceil(n / 3);
      for (let i = 0; i < n && S.particles.length < o.maxParticles; i++) {
        const a = angle + (o.rng() - .5) * spread, v = speed * (.4 + o.rng() * .8);
        S.particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: life * (.6 + o.rng() * .6), age: 0, size: size * (.6 + o.rng() * .8), color: colors ? colors[i % colors.length] : color, gravity, shape, rot: o.rng() * 6, vr: (o.rng() - .5) * 12 });
      }
    };
    function updateParticles(dt) {
      for (const p of S.particles) { p.age += dt; p.vy += p.gravity * dt; p.vx *= (1 - 1.5 * dt); p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt; }
      S.particles = S.particles.filter(p => p.age < p.life);
    }
    S.drawParticles = function (ctx) {
      for (const p of S.particles) {
        const k = 1 - p.age / p.life, s = p.size * (0.4 + 0.6 * k);
        ctx.globalAlpha = Math.min(1, k * 1.5); ctx.fillStyle = p.color;
        if (p.shape === 'rect') { ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.fillRect(-s, -s * .6, s * 2, s * 1.2); ctx.restore(); }
        else { ctx.beginPath(); ctx.arc(p.x, p.y, s, 0, Math.PI * 2); ctx.fill(); }
      }
      ctx.globalAlpha = 1;
    };

    // ---- 数字・文字ポップ（scale .95 から出す。scale 0 から出さない） ----
    S.pop = function (x, y, text, { color = '#fff', stroke = '#3a1d2e', size = 28, life = .8 } = {}) {
      S.pops.push({ x, y, text: String(text), color, stroke, size, life, age: 0 });
    };
    function updatePops(dt) { for (const p of S.pops) p.age += dt; S.pops = S.pops.filter(p => p.age < p.life); }
    S.drawPops = function (ctx, font = '900 {s}px "M PLUS Rounded 1c", system-ui, sans-serif') {
      for (const p of S.pops) {
        const t = p.age / p.life, sc = t < .2 ? .95 + .25 * Ease.outBack(t / .2) : 1.2 - .2 * Math.min(1, (t - .2) / .3);
        ctx.save(); ctx.translate(p.x, p.y - 40 * Ease.outCubic(t)); ctx.scale(sc, sc);
        ctx.globalAlpha = t > .7 ? 1 - (t - .7) / .3 : 1;
        ctx.font = font.replace('{s}', p.size); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineJoin = 'round'; ctx.lineWidth = p.size * .22; ctx.strokeStyle = p.stroke; ctx.strokeText(p.text, 0, 0);
        ctx.fillStyle = p.color; ctx.fillText(p.text, 0, 0); ctx.restore();
      }
      ctx.globalAlpha = 1;
    };
    // 白フラッシュ（1秒3回まで。動きを減らす設定では弱める）
    S.drawFlash = function (ctx, w, h, color = '#fff') {
      if (S.flash <= 0) return; ctx.globalAlpha = S.flash * (S.reducedMotion ? .15 : .35); ctx.fillStyle = color; ctx.fillRect(0, 0, w, h); ctx.globalAlpha = 1;
    };

    // ---- 振動（1操作1回。意味のある瞬間だけ） ----
    S.vibrate = function (pattern = 10) { if (S.haptics && root.navigator && navigator.vibrate) try { navigator.vibrate(pattern); } catch (e) { } };

    // ---- 音 ----
    let ctx = null, master = null, duck = null;
    const cache = new Map();
    function audio() {
      if (ctx) return ctx;
      const AC = root.AudioContext || root.webkitAudioContext; if (!AC) return null;
      ctx = new AC(); master = ctx.createGain(); duck = ctx.createGain();
      master.gain.value = o.volume; duck.connect(master); master.connect(ctx.destination);
      return ctx;
    }
    // 最初のタッチで音を解禁（iOS 対策）。ゲーム開始時に一度呼ぶ。
    S.unlock = function () { const c = audio(); if (c && c.state !== 'running') c.resume(); };
    if (root.addEventListener) ['pointerdown', 'keydown', 'touchstart'].forEach(ev => root.addEventListener(ev, S.unlock, { once: true, passive: true }));

    S.setKey = function (key, scale) { o.key = key; if (scale) o.scale = scale; };
    S.note = (degree, octave = 5) => degreeToHz(o.key, o.scale, degree, octave);

    function buffer(name, params) {
      const c = audio(); if (!c) return null;
      const id = name + ':' + params.join(',');
      if (cache.has(id)) return cache.get(id);
      const data = zzfxGen(c.sampleRate, ...params.map((v, i) => (i === 1 ? 0 : v)));
      const b = c.createBuffer(1, Math.max(1, data.length), c.sampleRate); b.getChannelData(0).set(data);
      if (cache.size > 200) cache.clear();
      cache.set(id, b); return b;
    }
    // play('coin', { degree: 4, pitch: 1, when: 'beat'|'half'|0 })
    S.play = function (name, { degree = 0, octave = 5, gain = 1, pitch = 1, when = 0, vary = .05 } = {}) {
      if (S.muted) return;
      const c = audio(); if (!c || c.state !== 'running') return;
      const base = SFX[name] ? SFX[name].slice() : name; // 配列を直接渡してもよい
      if (base[2] === null) base[2] = degreeToHz(o.key, o.scale, degree, octave);
      if (base[10] === null) base[10] = base[2] * .5; // coin の2音目は5度上相当
      while (base.length < 21) base.push(0);
      const b = buffer(typeof name === 'string' ? name : 'raw', base); if (!b) return;
      const src = c.createBufferSource(), g = c.createGain();
      src.buffer = b; src.playbackRate.value = pitch * (1 + (o.rng() - .5) * 2 * vary); // 同じ音の連打を機械的にしない
      g.gain.value = gain; src.connect(g).connect(duck);
      src.start(S.nextBeatTime(when));
      return src;
    };
    // 連続取得で音階が上がる（一定時間あくとリセット）
    S.comboNote = function (name = 'coin', { window = .9 } = {}) {
      if (S.now - S._comboAt > window) S.combo = 0;
      S._comboAt = S.now; const d = S.combo++;
      S.play(name, { degree: d % 10, octave: 5 + Math.floor(d / 10) % 2 });
      return d + 1;
    };
    // 音はめ: 'beat'=次の拍、'half'=次の8分、数値=秒後。拍の手前 40ms 以内ならその拍に寄せずに即時
    S.beatLength = () => 60 / o.bpm;
    S.nextBeatTime = function (when) {
      const c = audio(); if (!c) return 0;
      if (!when) return c.currentTime;
      if (typeof when === 'number') return c.currentTime + when;
      const step = when === 'half' ? S.beatLength() / 2 : S.beatLength();
      const t = c.currentTime, next = Math.ceil(t / step) * step;
      return next - t < .04 ? next : (next - t > step * .5 ? t : next);
    };
    // 拍の位相（0〜1）。敵やステージを BGM に合わせて揺らすのに使う
    S.beatPhase = function () { const c = audio(); const t = c ? c.currentTime : S.now; return (t / S.beatLength()) % 1; };
    S.duck = function (v = .5, ms = 120) {
      if (!duck) return; const t = ctx.currentTime;
      duck.gain.cancelScheduledValues(t); duck.gain.setValueAtTime(v, t); duck.gain.linearRampToValueAtTime(1, t + ms / 1000 + .15);
    };

    // ---- 出来事の重さ別セット（ゲーム全体の釣り合いを1か所で保つ） ----
    const TIERS = {
      small: { trauma: .12, stop: 0, n: 4, vib: 0 },
      medium: { trauma: .38, stop: 50, n: 10, vib: 12 },
      large: { trauma: .85, stop: 120, n: 30, vib: [20, 40, 30] },
    };
    S.feedback = function (tier, x, y, { sfx, degree, color = '#fff', colors, obj, text, beat } = {}) {
      const T = TIERS[tier] || TIERS.small;
      if (T.trauma) S.shake(T.trauma);
      if (T.stop) { S.hitstop(T.stop); S.duck(.6, T.stop); }
      if (x !== undefined) S.burst(x, y, T.n, { color, colors, speed: tier === 'large' ? 380 : 220 });
      if (obj) S.squash(obj, tier === 'large' ? .35 : tier === 'medium' ? .25 : .12);
      if (text !== undefined && x !== undefined) S.pop(x, y - 10, text, { color });
      if (tier === 'large') S.flash = 1;
      if (sfx) S.play(sfx, { degree: degree || 0, when: beat || 0 });
      if (T.vib) S.vibrate(T.vib);
    };

    return S;
  }

  root.FeelKit = { create, Spring, Ease, SFX, SCALES, degreeToHz, zzfxGen };
})(typeof window !== 'undefined' ? window : globalThis);
