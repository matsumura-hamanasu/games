/* haptics.js — a small tap feel on iPhone, where navigator.vibrate does not exist.
   Load it first in <head>, before any game code checks for navigator.vibrate.

   Safari has never shipped the Vibration API. The only haptic a web page can cause is
   the tick of a native <input type="checkbox" switch> (iOS 18+) when it flips:
   - iOS 26.5+ gives it only for a real finger tap that reaches the switch, so while a
     finger is down on a button an invisible <label> with a switch sits on top of it.
     The tap is still the button's own click; the label then flips the switch.
   - Older iOS (and possibly later ones) also gives it for label.click() from script.
     navigator.vibrate is filled in that way, so hits and landings tick where allowed.
     Where iOS refuses, that call simply does nothing.
   A tick has one fixed strength: patterns and lengths are ignored.
   Buttons that act on touch and cancel the click (fire, jump) get no tick from the label.
   Follows each game's own vibration switch. Android and desktop are left untouched. */
(function () {
  if (window.__ggHaptics) return; window.__ggHaptics = 1;
  var ios = /iP(hone|od)/.test(navigator.userAgent);
  if (navigator.vibrate || !ios || !('switch' in HTMLInputElement.prototype)) return;

  // Where each game keeps its vibration setting; anything unreadable counts as on.
  var OFF = {
    'gummy-fps': ['gummybr-set', function (s) { return s.vib === false; }],
    'gummy-stick': ['kuttsuki-gummy-v1', function (s) { return s.vib === false || s.vib === 0; }],
    'gumi-bridge': ['gumi-bridge', function (s) { return !!s.nv; }],
    'gummy-escape': ['purupuru-escape', function (s) { return s.vib === false; }]
  };
  function off() {
    var o = OFF[window.GG_APP];
    try { return !!o && o[1](JSON.parse(localStorage.getItem(o[0]) || '{}') || {}); } catch (e) { return false; }
  }

  function make(css) {
    var l = document.createElement('label'), i = document.createElement('input');
    i.type = 'checkbox'; i.setAttribute('switch', ''); i.tabIndex = -1;
    i.style.cssText = 'position:absolute!important;left:0;top:0;width:51px;height:31px;margin:0;opacity:0!important;pointer-events:none!important';
    l.setAttribute('aria-hidden', 'true'); l.style.cssText = css; l.appendChild(i);
    return { l: l, i: i };
  }
  var tap = make('position:absolute!important;inset:0!important;display:block!important;width:auto!important;height:auto!important;' +
    'margin:0!important;padding:0!important;opacity:1!important;background:none!important;border:0!important;overflow:hidden!important;' +
    'z-index:2147483647!important;pointer-events:auto!important;-webkit-tap-highlight-color:transparent');
  var script = make('display:none');

  var inTap = false, host = null;
  // The switches' own events are ours: no game code should see a second click or change.
  function own(e) {
    var t = e.target;
    if (t === tap.i || t === script.i || t === script.l) { e.stopImmediatePropagation(); return; }
    if (e.type === 'click' && t === tap.l) { inTap = true; setTimeout(function () { inTap = false; }, 0); }
  }
  ['click', 'input', 'change'].forEach(function (n) { window.addEventListener(n, own, true); });
  // After the button's own handlers ran: the tap may have turned vibration on or off, or redrawn the button.
  window.addEventListener('click', function (e) {
    if (e.target !== tap.l) return;
    tap.i.disabled = off();
    if (host && !tap.l.parentNode) host.appendChild(tap.l);
  });

  window.addEventListener('touchstart', function (e) {
    var t = e.target, b = t && t.closest && t.closest('button,[role="button"]');
    if (!b || b.disabled) return;
    tap.i.disabled = off(); // a disabled switch is never flipped by its label
    if (b === tap.l.parentNode) return;
    host = b;
    if (getComputedStyle(b).position === 'static') b.style.position = 'relative';
    b.appendChild(tap.l);
  }, { capture: true, passive: true });

  var last = 0;
  navigator.vibrate = function (p) {
    var now = performance.now(), any = Array.isArray(p) ? p.some(function (v) { return v > 0; }) : p > 0;
    // the tap itself is about to tick; and never more than one tick per 60 ms
    if (!any || inTap || now - last < 60) return true;
    last = now;
    if (!script.l.parentNode) (document.body || document.documentElement).appendChild(script.l);
    script.l.click();
    return true;
  };
})();
