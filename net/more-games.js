/* グミゲーム「他のグミゲームで遊ぶ」導線
   各ゲームのトップ画面（#home、FPSは #title が見えている間）だけボタンを出す。プレイ中は出さないので誤タップしない。
   押すとボトムシートで他のグミゲームをカードで選べ、ゲーム一覧（ポータル）にも行ける。
   ゲームの並びと色はポータル（/index.html の G）と同じにそろえる。絵は各ゲームフォルダの thumb-s.webp（ポータルの thumb.webp と同じ画面から切り出した小さい版）。 */
(function () {
  'use strict';
  if (window.__ggmore) return; window.__ggmore = 1;
  var APP = String(window.GG_APP || '').replace(/[^a-z0-9_-]/gi, '');
  if (!APP || APP === 'portal') return;
  var G = [
    { p: 'gummy-game', n: 'グミ・ショット', d: '実在グミの能力で飛ばして、ブロックをくずす', c: '#ff5f6d' },
    { p: 'gummy-fps', n: 'グミファイト サバイバル', d: '武器をひろって最後の1体まで生きのこるFPS', c: '#3d7bff' },
    { p: 'gumi-bridge', n: 'グミのびーる橋', d: 'グミを伸ばして橋をかけ、グミンをゴールへ', c: '#ffb81c' },
    { p: 'gummy-stick', n: 'くっつきグミ', d: 'スワイプで全部すべる。同じ色をくっつけよう', c: '#8a5cff' },
    { p: 'gummy-escape', n: 'ぷるぷる脱出', d: 'つぶれて伸びて、お菓子工場から脱出', c: '#1fb3c9' }
  ];
  /* ボタンの位置（各ゲームのタイトル画面で空いている所）。t=上から(px)、b=下から(px)、below=その要素のすぐ下、l=左から(px)、なければ中央 */
  var POS = {
    'gummy-game': { t: 60, l: 12, css: '@media (orientation:portrait) and (max-height:700px){.ggmo-fab{height:36px;top:calc(env(safe-area-inset-top,0px) + 55px)!important}}' },
    'gummy-fps': { t: 72, l: 12, tp: 136 },
    'gumi-bridge': { below: '#homeLogo', gap: 14 },
    'gummy-stick': { below: '#home .logo', gap: 10, low: 'calc(env(safe-area-inset-top,0px) + 14px)',
      css: '@media (min-height:481px){#heroWrap{margin-top:58px}#hero{width:min(84vw,46vh,380px,calc(100vh - 380px))}}' +
        '@media (max-height:480px){.ggmo-fab{left:calc(max(0px,(100vw - 520px)/2) + 112px)!important;right:auto!important;margin:0!important}}' },
    'gummy-escape': { below: '#home .logo', gap: 14 }
  };
  var HOME = { 'gummy-fps': 'title' };
  /* いま遊んでいるか。ホームが消えても、マップや設定・着せ替え・協力のシートはまだ「遊んだ」に数えない */
  function sel(q) { return !!document.querySelector(q); }
  var PLAYING = {
    'gummy-game': function () { return sel('#home.off') && sel('#hud:not(.off)'); },
    'gummy-fps': function () { return sel('body.playing'); },
    'gumi-bridge': function () { return !sel('.scr.on'); },
    'gummy-stick': function () { return sel('#game:not([hidden])'); },
    'gummy-escape': function () { return sel('body.playing'); }
  };
  var Q = new URLSearchParams(location.search);
  /* ポータルの「今日の問題」から ?daily=1 で来た時、ホームが見えたらそのゲームのデイリーのボタンを1回だけ押す。
     ボタンが見つからない時や、10秒たってもホームが出ない時は何もしない（ふつうにホームから遊べる） */
  var DAILY = { 'gumi-bridge': '#dPlay', 'gummy-stick': '#home [data-a="daily"]' };
  var wantDaily = Q.get('daily') === '1' && !!DAILY[APP], dailyBy = Date.now() + 10000;
  function goDaily() {
    wantDaily = false;
    /* 読みこみ直しや「戻る」で、また始まらないように印を消す */
    try { Q.delete('daily'); var q = Q.toString(); history.replaceState(history.state, '', location.pathname + (q ? '?' + q : '') + location.hash); } catch (e) {}
    var b = Date.now() < dailyBy && document.querySelector(DAILY[APP]);
    if (b) b.click();
  }
  /* ポータルの「つづき」から ?go=1 だけで来た時、ホームが見えたらそのゲームの「あそぶ」（続きの面）を1回だけ押す。
     ほかの印（daily・more・xfer など）や # が付いたリンクでは何もしない。
     印は開いてすぐ消すので、読みこみ直しや「戻る」「進む」ではホームが出る。先に自分でさわったら、代わりには押さない */
  var GO = { 'gummy-game': '#play', 'gumi-bridge': '#playBig', 'gummy-stick': '#playBtn', 'gummy-escape': '#hPlay' };
  var wantGo = false, goBy = Date.now() + 10000;
  if (Q.has('go')) {
    wantGo = Q.toString() === 'go=1' && !location.hash && !!GO[APP];
    Q.delete('go');
    try { var gq = Q.toString(); history.replaceState(history.state, '', location.pathname + (gq ? '?' + gq : '') + location.hash); } catch (e) {}
    ['pointerdown', 'touchstart', 'keydown'].forEach(function (t) { window.addEventListener(t, function () { wantGo = false; }, { capture: true, passive: true, once: true }); });
  }
  function goPlay() {
    wantGo = false;
    var b = Date.now() < goBy && document.querySelector(GO[APP]);
    if (b) { fab.hidden = true; window.GG_GO = 1; b.click(); window.GG_GO = 0; }  // GG_GO: 脱出は最初にさわるまで時間を止めて待つ
  }
  var FONT = '"M PLUS Rounded 1c",system-ui,"Hiragino Sans",sans-serif';

  var css = '' +
    '.ggmo-fab{position:fixed;z-index:2147482990;display:flex;align-items:center;gap:6px;height:40px;padding:0 14px 0 8px;border:0;border-radius:999px;background:#fff;color:#2a1630;font:800 14px/1 ' + FONT + ';box-shadow:0 3px 0 rgba(42,22,48,.18),0 6px 16px rgba(42,22,48,.16);cursor:pointer;-webkit-tap-highlight-color:transparent;transition:transform .12s cubic-bezier(.23,1,.32,1);touch-action:manipulation;white-space:nowrap}' +
    '.ggmo-fab::after{content:"";position:absolute;inset:-4px -2px}' +
    '.ggmo-fab:active{transform:scale(.95)}.ggmo-fab[hidden]{display:none}' +
    '.ggmo-fab .mini{display:flex;margin-right:2px}.ggmo-fab .mini svg{width:18px;height:21px;margin-right:-7px}' +
    '.ggmo-fab .mini svg:last-child{margin-right:0}' +
    '.ggmo-fab:focus-visible,.ggmo-sheet a:focus-visible,.ggmo-x:focus-visible{outline:3px solid #3d7bff;outline-offset:2px}' +
    '.ggmo-back{position:fixed;inset:0;z-index:2147483001;background:rgba(30,12,36,.42);opacity:0;transition:opacity .2s}.ggmo-back.on{opacity:1}' +
    '.ggmo-sheet{position:fixed;left:0;right:0;bottom:0;z-index:2147483002;max-width:520px;margin:0 auto;max-height:min(88vh,760px);max-height:min(88dvh,760px);display:flex;flex-direction:column;background:#fff8fb;color:#2a1630;border-radius:24px 24px 0 0;box-shadow:0 -8px 30px rgba(30,12,36,.25);transform:translateY(105%);transition:transform .32s cubic-bezier(.23,1,.32,1);font:500 15px/1.5 ' + FONT + ';padding-bottom:env(safe-area-inset-bottom,0px)}' +
    '.ggmo-sheet.on{transform:none}.ggmo-sheet *{box-sizing:border-box}' +
    '.ggmo-grab{width:44px;height:5px;border-radius:3px;background:#e7cfdc;margin:8px auto 0;flex:none}' +
    '.ggmo-hd{display:flex;align-items:center;gap:8px;padding:8px 8px 4px 18px;flex:none;touch-action:none}' +
    '.ggmo-hd h2{flex:1;margin:0;font-size:19px;font-weight:800}' +
    '.ggmo-x{width:44px;height:44px;border:0;border-radius:50%;background:transparent;color:#7a6280;cursor:pointer;display:grid;place-items:center}.ggmo-x svg{width:22px;height:22px}' +
    '.ggmo-body{overflow:auto;padding:6px 14px 8px;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;display:grid;gap:10px}' +
    '.ggmo-g{display:grid;grid-template-columns:92px minmax(0,1fr) auto;gap:12px;align-items:center;padding:10px 12px 10px 10px;background:#fff;border-radius:20px;box-shadow:0 3px 0 #f2cfe0;color:inherit;text-decoration:none;-webkit-tap-highlight-color:transparent;transition:transform .12s cubic-bezier(.23,1,.32,1),box-shadow .12s}' +
    '.ggmo-g:active{transform:translateY(2px) scale(.985);box-shadow:0 1px 0 #f2cfe0}' +
    '.ggmo-ic{width:92px;height:60px;border-radius:12px;overflow:hidden;display:grid;place-items:center}.ggmo-ic svg{width:46px;height:53px}.ggmo-ic img{display:block;width:100%;height:100%;object-fit:cover}' +
    '.ggmo-g b{display:block;font-size:17px;line-height:1.25;word-break:keep-all;overflow-wrap:anywhere}.ggmo-g small{display:block;margin-top:2px;color:#7a6280;font-size:13px;line-height:1.4}' +
    '.ggmo-go{display:grid;place-items:center;width:40px;height:40px;border-radius:50%;color:#fff}.ggmo-go svg{width:20px;height:20px}' +
    '.ggmo-here{font-size:12px;font-weight:800;padding:4px 10px;border-radius:99px;background:#f6e3ee;color:#7a6280;white-space:nowrap}' +
    '.ggmo-g.cur{box-shadow:0 0 0 2px #f0d4e4;background:#fff8fb}' +
    '.ggmo-ft{flex:none;padding:8px 14px 14px}' +
    '.ggmo-all{display:flex;align-items:center;justify-content:center;gap:8px;height:52px;border-radius:999px;background:#ff4f86;color:#fff;font:800 16px/1 ' + FONT + ';text-decoration:none;box-shadow:0 4px 0 #d9336a;transition:transform .12s,box-shadow .12s}' +
    '.ggmo-all:active{transform:translateY(3px);box-shadow:0 1px 0 #d9336a}.ggmo-all svg{width:20px;height:20px}' +
    '.ggmo-xf{display:flex;align-items:center;justify-content:center;gap:6px;width:100%;min-height:44px;margin-top:6px;border:0;background:none;color:#7a6280;font:800 14px/1.2 ' + FONT + ';cursor:pointer;-webkit-tap-highlight-color:transparent}.ggmo-xf svg{width:18px;height:18px;flex:none}.ggmo-xf:active{opacity:.6}' +
    '@media (prefers-reduced-motion:reduce){.ggmo-sheet,.ggmo-back{transition:none}}';

  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  function bear(c) {
    return '<svg viewBox="0 0 64 74" aria-hidden="true"><g fill="' + c + '"><circle cx="16" cy="14" r="9"/><circle cx="48" cy="14" r="9"/><ellipse cx="32" cy="28" rx="20" ry="18"/><ellipse cx="32" cy="54" rx="22" ry="20"/><circle cx="10" cy="46" r="7"/><circle cx="54" cy="46" r="7"/></g><circle cx="25" cy="26" r="2.6" fill="#2a1630"/><circle cx="39" cy="26" r="2.6" fill="#2a1630"/><ellipse cx="32" cy="34" rx="5" ry="3.5" fill="#2a1630" opacity=".7"/><ellipse cx="22" cy="44" rx="6" ry="9" fill="#fff" opacity=".35"/></svg>';
  }
  var ICO = {
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    go: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"/></svg>',
    swap: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h13l-3-3M20 16H7l3 3"/></svg>',
    grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"><rect x="4" y="4" width="6.5" height="6.5" rx="2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="2"/></svg>'
  };
  function tapSound() {
    try {
      var A = window.__ggmoAC || (window.__ggmoAC = new (window.AudioContext || window.webkitAudioContext)());
      if (A.state === 'suspended') A.resume();
      var t = A.currentTime, o = A.createOscillator(), g = A.createGain();
      o.type = 'sine'; o.frequency.setValueAtTime(660, t); o.frequency.exponentialRampToValueAtTime(990, t + .07);
      g.gain.setValueAtTime(.0001, t); g.gain.exponentialRampToValueAtTime(.12, t + .01); g.gain.exponentialRampToValueAtTime(.0001, t + .14);
      o.connect(g); g.connect(A.destination); o.start(t); o.stop(t + .16);
    } catch (e) {}
    try { navigator.vibrate && navigator.vibrate(8); } catch (e) {}
  }

  var fab, back, sheet, isOpen = false, lastFocus = null;
  function build() {
    var st = el('style'); st.textContent = css; document.head.appendChild(st);
    fab = el('button', 'ggmo-fab'); fab.type = 'button'; fab.hidden = true;
    var others = G.filter(function (g) { return g.p !== APP; });
    fab.innerHTML = '<span class="mini" aria-hidden="true">' + others.slice(0, 3).map(function (g) { return bear(g.c); }).join('') + '</span>';
    fab.appendChild(el('span', '', '他のグミゲームで遊ぶ'));
    var pos = POS[APP] || { t: 60, l: 12 };
    if (pos.below) fab.style.top = '-100px';
    else if (pos.b != null) fab.style.bottom = 'calc(env(safe-area-inset-bottom,0px) + ' + pos.b + 'px)';
    else fab.style.top = 'calc(env(safe-area-inset-top,0px) + ' + pos.t + 'px)';
    if (pos.tp != null) { var ps = document.createElement('style'); ps.textContent = '@media (orientation:portrait){.ggmo-fab{top:calc(env(safe-area-inset-top,0px) + ' + pos.tp + 'px)!important}}'; document.head.appendChild(ps); }
    if (pos.css) { var pc = document.createElement('style'); pc.textContent = pos.css; document.head.appendChild(pc); window.dispatchEvent(new Event('resize')); }  // ボタンのぶんの場所をあける
    if (pos.l != null) fab.style.left = 'calc(env(safe-area-inset-left,0px) + ' + pos.l + 'px)';
    else { fab.style.left = '0'; fab.style.right = '0'; fab.style.margin = '0 auto'; fab.style.width = 'max-content'; }
    fab.addEventListener('click', function () { tapSound(); open(); });
    document.body.appendChild(fab);

    back = el('div', 'ggmo-back'); back.hidden = true; back.addEventListener('click', close);
    sheet = el('div', 'ggmo-sheet'); sheet.hidden = true;
    sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true'); sheet.setAttribute('aria-labelledby', 'ggmo-h');
    sheet.appendChild(el('div', 'ggmo-grab'));
    var hd = el('div', 'ggmo-hd'); var h = el('h2', '', '他のグミゲームで遊ぶ'); h.id = 'ggmo-h'; hd.appendChild(h);
    var x = el('button', 'ggmo-x'); x.type = 'button'; x.setAttribute('aria-label', 'とじる'); x.innerHTML = ICO.x; x.addEventListener('click', close); hd.appendChild(x);
    sheet.appendChild(hd);
    var body = el('div', 'ggmo-body');
    others.concat(G.filter(function (g) { return g.p === APP; })).forEach(function (g) {
      var cur = g.p === APP;
      var a = el(cur ? 'div' : 'a', 'ggmo-g' + (cur ? ' cur' : ''));
      if (!cur) { a.href = '../' + g.p + '/'; a.addEventListener('click', tapSound); }
      var ic = el('div', 'ggmo-ic'); ic.style.background = g.c + '22';
      /* 各ゲームの画面から切り出したサムネ（ポータルと同じ画面）。読めなければクマの絵に戻す */
      var im = el('img'); im.src = '../' + g.p + '/thumb-s.webp'; im.alt = ''; im.width = 92; im.height = 60; im.decoding = 'async';
      im.onerror = function () { ic.innerHTML = bear(g.c); }; ic.appendChild(im); a.appendChild(ic);
      var tx = el('div'); tx.appendChild(el('b', '', g.n)); tx.appendChild(el('small', '', g.d)); a.appendChild(tx);
      if (cur) a.appendChild(el('span', 'ggmo-here', 'いまここ'));
      else { var go = el('span', 'ggmo-go'); go.style.background = g.c; go.innerHTML = ICO.go; go.setAttribute('aria-hidden', 'true'); a.appendChild(go); }
      body.appendChild(a);
    });
    sheet.appendChild(body);
    var ft = el('div', 'ggmo-ft'); var all = el('a', 'ggmo-all'); all.href = '../'; all.innerHTML = ICO.grid; all.appendChild(el('span', '', 'ゲーム一覧（トップ）へ'));
    all.addEventListener('click', tapSound); ft.appendChild(all);
    /* データ引きつぎ（Safari とホーム画面アプリ・別のスマホの間。net/transfer.js） */
    var xf = el('button', 'ggmo-xf'); xf.type = 'button'; xf.innerHTML = ICO.swap; xf.appendChild(el('span', '', 'データ引きつぎ（Safari⇄アプリ・機種変更）'));
    xf.addEventListener('click', function () { tapSound(); if (window.ggTransfer && window.ggTransfer.open) window.ggTransfer.open(); });
    ft.appendChild(xf); sheet.appendChild(ft);
    document.body.appendChild(back); document.body.appendChild(sheet);

    /* 下にスワイプでとじる */
    var y0 = null, dy = 0, t0 = 0;
    [sheet.querySelector('.ggmo-grab'), hd].forEach(function (hh) {
      hh.style.touchAction = 'none';
      hh.addEventListener('pointerdown', function (e) { if (e.target.closest('.ggmo-x')) return; y0 = e.clientY; dy = 0; t0 = performance.now(); sheet.style.transition = 'none'; hh.setPointerCapture && hh.setPointerCapture(e.pointerId); });
      hh.addEventListener('pointermove', function (e) { if (y0 == null) return; var d = e.clientY - y0; dy = Math.max(0, d); sheet.style.transform = 'translateY(' + (d < 0 ? d * .2 : dy) + 'px)'; });
      function up() { if (y0 == null) return; y0 = null; sheet.style.transition = ''; var v = dy / Math.max(1, performance.now() - t0); sheet.style.transform = ''; if (dy > 110 || v > .6) close(); }
      hh.addEventListener('pointerup', up); hh.addEventListener('pointercancel', up);
    });
    document.addEventListener('keydown', function (e) { if (isOpen && e.key === 'Escape') close(); });
    /* ゲーム側のタップ処理へ伝わらないようにする */
    ['pointerdown', 'touchstart', 'mousedown'].forEach(function (ev) {
      [fab, back, sheet].forEach(function (n) { n.addEventListener(ev, function (e) { e.stopPropagation(); }, { passive: true }); });
    });
  }
  function open() {
    if (isOpen) return; isOpen = true; lastFocus = document.activeElement;
    back.hidden = false; sheet.hidden = false; [back, sheet].forEach(function (n) { n.style.pointerEvents = ''; n.inert = false; });
    requestAnimationFrame(function () { requestAnimationFrame(function () { back.classList.add('on'); sheet.classList.add('on'); var f = sheet.querySelector('a.ggmo-g'); f && f.focus({ preventScroll: true }); }); });
  }
  function close() {
    if (!isOpen) return; isOpen = false;
    back.classList.remove('on'); sheet.classList.remove('on'); if (window.ggShut) window.ggShut([back, sheet]);
    setTimeout(function () { if (!isOpen) { back.hidden = true; sheet.hidden = true; } }, 330);
    if (lastFocus && lastFocus.focus) try { lastFocus.focus({ preventScroll: true }); } catch (e) {}
  }

  function visible(e) {
    if (!e || !e.isConnected) return false;
    if (e.hidden || e.getAttribute('aria-hidden') === 'true') return false;
    for (var n = e; n && n.nodeType === 1; n = n.parentElement) { var cs = getComputedStyle(n); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < .15) return false; }
    var r = e.getBoundingClientRect(); return r.width > 40 && r.height > 40 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  }
  /* 最後に遊んだゲーム gg_last をポータルが読む。ホームを一度見てから遊び始めた時だけ書く（開いただけでは書かない）。
     画面の切りかわりの一瞬を数えないよう、2回続けて見えた時に書く */
  var homeSeen = false, playTicks = 0;
  function markLast(on) {
    if (on) { homeSeen = true; playTicks = 0; return; }
    if (!homeSeen || !PLAYING[APP]) return;
    if (!PLAYING[APP]()) { playTicks = 0; return; }
    if (++playTicks < 2) return;
    homeSeen = false; playTicks = 0;
    try {
      /* gg_played: 遊び始めた作の印 {作:1}。1面もクリアせずに別の作へ移っても「まだのゲーム」に戻さない。今までの gg_last の作も入れておく */
      var pl = null, ol = null;
      try { pl = JSON.parse(localStorage.getItem('gg_played')); } catch (e) {}
      try { ol = JSON.parse(localStorage.getItem('gg_last')); } catch (e) {}
      if (!pl || typeof pl !== 'object' || Array.isArray(pl)) pl = {};
      if (ol && typeof ol.g === 'string') pl[ol.g] = 1;
      pl[APP] = 1;
      localStorage.setItem('gg_last', JSON.stringify({ g: APP, t: Date.now() }));
      localStorage.setItem('gg_played', JSON.stringify(pl));
    } catch (e) {}
  }
  /* ホームの上に、そのゲームの札（せってい・たいせん など）が開いているか。ボタンの所に出ている物を見て決める。
     ボタンはどの札よりも手前にあるので、開いている間はかくさないと札の字にかぶる */
  function covered(home, b, last) {
    var r = b.hidden ? last.r : b.getBoundingClientRect(); if (!r || !r.width) return false;
    last.r = r;
    return [.1, .5, .9].some(function (k) {
      var h = document.elementsFromPoint(r.left + r.width * k, r.top + r.height / 2).filter(function (n) { return !n.closest('[class^="ggmo-"],[class^="ggfb-"]'); })[0];
      return !!h && !home.contains(h) && !h.contains(home) && !(h.tagName === 'CANVAS' && h.clientWidth >= innerWidth * .9);  // 画面いっぱいの絵（紙ふぶきなど）は札ではない
    });
  }
  var last = {}; window.ggCovered = covered;  // ご意見のボタン（net/feedback.js）も使う
  function tick() {
    if (!fab) return;
    var home = document.getElementById(HOME[APP] || 'home'), on = visible(home);
    markLast(on);
    var show = on && !covered(home, fab, last);
    if (fab.hidden === show) fab.hidden = !show;
    if (on) place();
    if (!on && isOpen) close();
    if (on && wantDaily) goDaily();
    if (on && wantGo) goPlay();
  }
  function place() {
    var pos = POS[APP]; if (!pos || !pos.below) return;
    var a = document.querySelector(pos.below); if (!a) return;
    if (pos.low && innerHeight <= 480) { if (fab.style.top !== pos.low) fab.style.top = pos.low; return; }  // 低い横画面: 上の段のまん中が空いている
    var y = Math.round(a.getBoundingClientRect().bottom + (pos.gap || 8)) + 'px';
    if (fab.style.top !== y) fab.style.top = y;
  }
  /* データ引きつぎをどのゲームでも使えるように読み込む（ゲーム本体の head は書きかえない） */
  function loadTransfer() {
    if (window.ggTransfer || document.querySelector('script[src$="net/transfer.js"]')) return;
    var sc = document.createElement('script'); sc.src = '../net/transfer.js'; sc.async = true; document.head.appendChild(sc);
  }
  function init() {
    loadTransfer();
    build(); tick(); setInterval(tick, 400);
    document.addEventListener('click', function () { setTimeout(tick, 30); setTimeout(tick, 250); }, true);  // 札が開いたら すぐかくす
    window.ggMoreGames = { open: open, close: close };
    if (Q.get('more') === '1') setTimeout(open, 300);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
