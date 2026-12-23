/* iPhone の「ホーム画面に追加」で開いたときの画面の高さの不具合よけ。
   iOS 26 以降のホーム画面アプリでは、ステータスバーが消えずに残るのに、ページの高さは画面いっぱいのまま
   （safe-area-inset-top が 0 になる）ことがある（WebKit bug 301994 / 316008）。すると、そのぶんゲームの下が見切れる。
   その形を見つけたときだけ、ページの高さをステータスバーのぶん縮め、全画面の要素(position:fixed)もその中に収める。
   ふつうのブラウザや、正しく動いているホーム画面アプリでは何もしない。?pwacut=数値 で試せる。 */
(function () {
  var q = /[?&]pwacut=(\d+)/.exec(location.search);
  var ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var standalone = navigator.standalone === true ||
    (window.matchMedia && (matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches));
  if (!q && !(ios && standalone)) return;
  var origH = Object.getOwnPropertyDescriptor(Window.prototype, 'innerHeight') || Object.getOwnPropertyDescriptor(window, 'innerHeight');
  var readH = function () { return origH && origH.get ? origH.get.call(window) : document.documentElement.clientHeight; };
  var cut = 0;
  function measure() {
    if (q) return +q[1];
    var d = document.createElement('div');
    d.style.cssText = 'position:fixed;left:0;top:0;width:1px;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top,0px)';
    (document.body || document.documentElement).appendChild(d);
    var top = d.offsetHeight; d.remove();
    var full = Math.max(screen.height, screen.width) , h = readH();
    var portrait = h > (origH ? window.innerWidth : 0);
    var notch = Math.min(screen.height, screen.width) >= 375 && full >= 780;
    /* 不具合の形：ステータスバーがあるはずの機種なのに上の安全域が 0、しかもページの高さが画面の高さとほぼ同じ */
    if (portrait && notch && top < 1 && h >= full - 4) return full >= 852 ? 59 : 50;
    return 0;
  }
  function apply() {
    var c = measure();
    if (c === cut) return;
    cut = c;
    var root = document.documentElement;
    if (cut > 0) { root.classList.add('pwacut'); root.style.setProperty('--pwa-cut', cut + 'px'); }
    else root.classList.remove('pwacut');
    window.dispatchEvent(new Event('resize'));
  }
  try {
    Object.defineProperty(window, 'innerHeight', { configurable: true, get: function () { return readH() - cut; } });
  } catch (e) {}
  var st = document.createElement('style');
  st.textContent = 'html.pwacut{height:100%;background:#16121c!important}' +
    'html.pwacut body{position:relative!important;height:calc(100% - var(--pwa-cut))!important;min-height:0!important;max-height:calc(100% - var(--pwa-cut))!important;overflow:hidden!important;overflow:clip!important;transform:translateZ(0)}' +
    'html.pwacut #app{height:auto!important;bottom:0!important}';
  document.head.appendChild(st);
  if (document.body) apply(); else document.addEventListener('DOMContentLoaded', apply);
  window.addEventListener('orientationchange', function () { setTimeout(apply, 300); });
  window.addEventListener('pageshow', apply);
})();

/* もう一つの形（2026-12-23 実機のスクショで確認、iPhone 414×896）：ページは画面のいちばん上から始まるのに、
   高さだけステータスバーのぶん短く、画面の下にページの背景色の帯が残る（WebKit bug 301108 / 301994）。
   帯の中にはページから何も描けず、色は html/body の背景色で決まる。そこで、画面のいちばん下に見えている色を
   背景色に写し、帯が画面の続きに見えるようにする。html.pwaband は、ホームバーが帯の中にあって
   下の安全域が要らない目印。根本の対策は各ページの status-bar-style=black（アイコンを入れ直した時に効く）。 */
(function () {
  var ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var standalone = navigator.standalone === true ||
    (window.matchMedia && (matchMedia('(display-mode: standalone)').matches || matchMedia('(display-mode: fullscreen)').matches));
  if (!(ios && standalone)) return;
  var root = document.documentElement, px = document.createElement('canvas'), last = '', timer = 0, base = '';
  px.width = px.height = 1;
  var pc = px.getContext('2d', { willReadFrequently: true });
  function insetTop() {
    var d = document.createElement('div');
    d.style.cssText = 'position:fixed;left:0;top:0;width:1px;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top,0px)';
    document.body.appendChild(d); var t = d.offsetHeight; d.remove(); return t;
  }
  function fill(color) { pc.fillStyle = 'rgba(0,0,0,0)'; pc.fillStyle = color; pc.fillRect(0, 0, 1, 1); }
  /* グラデーションは、いちばん奥の層の最後の色（下のはしの色）で代表させる */
  function paint(cs) {
    fill(cs.backgroundColor);
    var m = cs.backgroundImage.indexOf('gradient') >= 0 && cs.backgroundImage.match(/(?:rgba?|color)\([^)]*\)/g);
    if (m) fill(m[m.length - 1]);
  }
  /* 下のはしに重なっている要素を、奥から手前へ 1px に重ね塗りして色を出す */
  function bottomColor() {
    var y = window.innerHeight - 1, x = Math.round(window.innerWidth / 2);
    var list = document.elementsFromPoint(x, y).filter(function (e) { return e !== root && e !== document.body; });
    pc.globalAlpha = 1; pc.clearRect(0, 0, 1, 1);
    fill(base); if (getComputedStyle(document.body).backgroundImage !== 'none') paint(getComputedStyle(document.body));
    for (var i = list.length - 1; i >= 0; i--) {
      var e = list[i], a = 1;
      for (var n = e; n && n !== root; n = n.parentElement) a *= +getComputedStyle(n).opacity;
      pc.globalAlpha = a;
      if (e.tagName === 'CANVAS' && e.width && e.height) {
        var r = e.getBoundingClientRect(), keep = pc.getImageData(0, 0, 1, 1), g;
        try { pc.drawImage(e, Math.floor((x - r.left) / r.width * e.width), Math.min(e.height - 1, Math.floor((y - r.top) / r.height * e.height)), 1, 1, 0, 0, 1, 1); } catch (_) {}
        /* 3D(WebGL)は描いた直後しか読めず真っ黒になる。その時は無かったことにする */
        g = pc.getImageData(0, 0, 1, 1).data; if (!(g[0] + g[1] + g[2])) pc.putImageData(keep, 0, 0);
      } else paint(getComputedStyle(e));
    }
    var c = pc.getImageData(0, 0, 1, 1).data;
    return c[3] > 250 ? 'rgb(' + c[0] + ',' + c[1] + ',' + c[2] + ')' : '';
  }
  function set(c) {
    if (c === last) return; last = c;
    [root, document.body].forEach(function (e) { if (c) e.style.setProperty('background-color', c, 'important'); else e.style.removeProperty('background-color'); });
  }
  function tick() {
    if (document.hidden) return;
    /* スクロールするページ（ポータル）は元の背景色のまま */
    if (document.scrollingElement && document.scrollingElement.scrollHeight > window.innerHeight + 4 && getComputedStyle(document.body).overflowY !== 'hidden') return set('');
    set(bottomColor());
  }
  function check() {
    if (!base) { base = getComputedStyle(document.body).backgroundColor; if (/, 0\)$/.test(base)) base = getComputedStyle(root).backgroundColor; }
    var h = window.innerHeight, gap = Math.max(screen.width, screen.height) - h;
    var band = h > window.innerWidth && gap >= 20 && gap <= 100;
    root.classList.toggle('pwaband', band && insetTop() >= 20);
    clearInterval(timer); timer = 0;
    if (band) { tick(); timer = setInterval(tick, 250); } else set('');
  }
  if (document.body) check(); else document.addEventListener('DOMContentLoaded', check);
  window.addEventListener('resize', check);
  window.addEventListener('pageshow', check);
})();
