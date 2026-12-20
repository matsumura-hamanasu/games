/* audiofix.js — make Web Audio reliably audible on phones (iPhone first).
   Load it first in <head>, before any game code creates an AudioContext.

   Why: on iOS Safari an AudioContext only starts (or restarts) inside a real user
   activation: touchend / pointerup / click / keydown. A touch's pointerdown or
   touchstart does NOT count, so games that call resume() only there stay silent.
   After the app goes to the background, a call, Siri or another tab, iOS leaves
   the context "suspended" or "interrupted", and code that only checks for
   "suspended" never resumes it. Web Audio is also muted by the ringer switch
   unless the page asks for the "playback" audio session.

   What it does, without changing any game code:
   - wraps AudioContext so every context a page creates is tracked
   - on every activation event (capture phase on window, so no stopPropagation
     can hide it) resumes any context that is not running and plays one silent
     sample, which is what finally unlocks older iOS
   - on returning to the page retries, and the next tap finishes it
   - asks iOS 17+ for the "playback" audio session so sound plays in silent mode
   It never calls preventDefault, so taps, scrolling and game controls are untouched. */
(function () {
  if (window.__ggAudioFix) return; window.__ggAudioFix = 1;
  var Native = window.AudioContext || window.webkitAudioContext;
  if (!Native) return;
  var list = [];
  var noop = function () {};

  function track(c) { if (c && list.indexOf(c) < 0) list.push(c); return c; }

  // Constructor wrapper: `new AudioContext()` still returns a real AudioContext
  // (instanceof keeps working because the prototype is shared).
  function Wrapped(opts) {
    var c = opts === undefined ? new Native() : new Native(opts);
    track(c);
    if (inGesture) kick(c);
    return c;
  }
  Wrapped.prototype = Native.prototype;
  try { Object.setPrototypeOf(Wrapped, Native); } catch (e) {}
  try { window.AudioContext = Wrapped; } catch (e) {}
  if (window.webkitAudioContext) { try { window.webkitAudioContext = Wrapped; } catch (e) {} }

  function session() {
    try { if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'; } catch (e) {}
  }

  function silent(c) {
    try {
      var b = c.createBuffer(1, 1, c.sampleRate || 44100), s = c.createBufferSource();
      s.buffer = b; s.connect(c.destination); s.start(0);
    } catch (e) {}
  }

  function kick(c) {
    if (!c || c.state === 'closed') return;
    if (c.state !== 'running') {
      try { var p = c.resume(); if (p && p.catch) p.catch(noop); } catch (e) {}
      silent(c);
    }
  }

  var inGesture = false;
  function onGesture() {
    session();
    inGesture = true;
    for (var i = 0; i < list.length; i++) kick(list[i]);
    // Contexts created by the game's own handler for this same event get kicked in Wrapped().
    setTimeout(function () { inGesture = false; }, 0);
  }
  ['touchend', 'pointerup', 'mousedown', 'click', 'keydown'].forEach(function (t) {
    window.addEventListener(t, onGesture, { capture: true, passive: true });
  });

  // Coming back to the page: try at once (works on most browsers); on iOS the next tap finishes it.
  function back() { if (document.hidden) return; for (var i = 0; i < list.length; i++) kick(list[i]); }
  document.addEventListener('visibilitychange', back);
  window.addEventListener('pageshow', back);
  window.addEventListener('focus', back);

  // For tests and debugging.
  window.__ggAudio = { contexts: list, kick: onGesture };
})();
