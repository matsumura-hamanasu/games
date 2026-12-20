/* nozoom.js — stop the page from zooming by accident on phones.
   iOS Safari ignores user-scalable=no / maximum-scale for pinch, so this adds:
   - touch-action:manipulation on the root (no double-tap zoom; elements that set
     touch-action:none keep it, since the effective value is the intersection)
   - preventDefault on Safari gesture events (pinch) and multi-finger touchmove
   - dblclick preventDefault (desktop / old iOS double-tap)
   - a reset if the page still ends up zoomed (visualViewport.scale > 1)
   It never cancels touchstart/touchend, so taps, clicks and multi-touch game
   controls are untouched. Load it early in <head>. */
(function () {
  if (window.__ggNoZoom) return; window.__ggNoZoom = 1;
  var VP = 'width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover';
  function meta() {
    var m = document.querySelector('meta[name="viewport"]');
    if (!m) { m = document.createElement('meta'); m.name = 'viewport'; (document.head || document.documentElement).appendChild(m); }
    return m;
  }
  meta().setAttribute('content', VP);

  var st = document.createElement('style');
  st.textContent = 'html{touch-action:manipulation;-webkit-text-size-adjust:100%;text-size-adjust:100%}' +
    'input,textarea,select{touch-action:manipulation}';
  (document.head || document.documentElement).appendChild(st);

  var stop = function (e) { if (e.cancelable) e.preventDefault(); };
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (t) {
    document.addEventListener(t, stop, { passive: false });
  });
  // Two or more fingers moving = pinch. Game handlers on elements still receive the event first.
  document.addEventListener('touchmove', function (e) {
    if ((e.touches && e.touches.length > 1) || (typeof e.scale === 'number' && e.scale !== 1)) stop(e);
  }, { passive: false });
  document.addEventListener('dblclick', stop, { passive: false });
  // Ctrl/⌘ + wheel or + / - zoom on desktop browsers.
  document.addEventListener('wheel', function (e) { if (e.ctrlKey) stop(e); }, { passive: false });

  // If something still zoomed the page (e.g. an old iOS focus zoom), snap back once no field is focused.
  var vv = window.visualViewport;
  if (vv) {
    var t = 0;
    var fix = function () {
      if (vv.scale <= 1.01) return;
      var a = document.activeElement;
      if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
      clearTimeout(t);
      t = setTimeout(function () {
        var m = meta();
        m.setAttribute('content', VP.replace('maximum-scale=1', 'maximum-scale=1.0001'));
        setTimeout(function () { m.setAttribute('content', VP); }, 60);
      }, 120);
    };
    vv.addEventListener('resize', fix);
    document.addEventListener('focusout', function () { setTimeout(fix, 300); });
  }
})();
