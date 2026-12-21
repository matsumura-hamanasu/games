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
