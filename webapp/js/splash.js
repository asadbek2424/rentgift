// RentaGift intro (v4, short): the shield halves slam together, the crown drops on top, and the logo stays in
// the middle of the screen while «RentaGift» fades in under it. About 2.5 s; splash_sfx_soft.mp3 follows it.
// When it finishes it sets window.__splashDone and fires `splash:done`; app.js then fades the splash out.
// Sound may be blocked by the browser until the user taps — then the intro simply plays silently.
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var screen = $('sp2-screen'), stage = $('sp2-stage'), logo = $('sp2-logo'), glow = $('sp2-glow'), ring = $('sp2-ring');
  var pL = $('sp2-L'), pR = $('sp2-R'), pC = $('sp2-C'), name = $('sp2-name');
  if (!screen || !logo || !logo.animate) { finish(); return; }
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- timeline (ms) ----------
  var SIDE_IN = 350, SIDE_HIT = 800;
  var CROWN_IN = 1000, CROWN_HIT = 1420;
  var NAME_IN = 1550, NAME_DUR = 520;
  var END = 2500;
  var VOLUME = 0.8;           // the file itself is already soft; this keeps a little headroom

  // ---------- sound ----------
  var SFX = '/static/img/splash/splash_sfx_soft.mp3?v=4';
  var AC = window.AudioContext || window.webkitAudioContext;
  var actx = null, sfx = null, src = null, audioEl = null;
  try { actx = AC ? new AC() : null; } catch (e) { actx = null; }
  var loadSfx = actx && window.fetch ? fetch(SFX).then(function (r) { return r.arrayBuffer(); })
    .then(function (b) { return new Promise(function (ok, no) { actx.decodeAudioData(b, ok, no); }); })
    .then(function (buf) { sfx = buf; }).catch(function () {}) : Promise.resolve();
  var unlock = function () { if (actx && actx.state !== 'running') actx.resume().catch(function () {}); };
  ['pointerdown', 'touchstart', 'keydown'].forEach(function (e) { addEventListener(e, unlock, { once: true, passive: true }); });

  function playSound() {
    if (reduce) return;
    if (actx && sfx && actx.state === 'running') {
      try {
        var gain = actx.createGain(); gain.gain.value = VOLUME; gain.connect(actx.destination);
        src = actx.createBufferSource(); src.buffer = sfx; src.connect(gain); src.start(actx.currentTime + 0.02);
        return;
      } catch (e) { /* fall back to <audio> */ }
    }
    try {   // some WebViews allow <audio> autoplay while the AudioContext is still suspended
      audioEl = new Audio(SFX); audioEl.volume = VOLUME;
      var p = audioEl.play(); if (p && p.catch) p.catch(function () {});
    } catch (e) { /* no sound */ }
  }
  function stopSound() {
    try { if (src) src.stop(); } catch (e) {}
    try { if (audioEl) audioEl.pause(); } catch (e) {}
  }

  // ---------- helpers ----------
  var EASE_IN = 'cubic-bezier(.55,0,1,.45)', EASE_OUT = 'cubic-bezier(.2,.8,.2,1)';
  function A(node, kf, opt) { var o = { fill: 'both' }; for (var k in opt) o[k] = opt[k]; return node.animate(kf, o); }
  function shake(at, power) {
    A(stage, [
      { transform: 'translate(0,0)' },
      { transform: 'translate(' + (-5 * power) + 'px,' + (3 * power) + 'px)', offset: .12 },
      { transform: 'translate(' + (4 * power) + 'px,' + (-3 * power) + 'px)', offset: .3 },
      { transform: 'translate(' + (-2 * power) + 'px,' + (1 * power) + 'px)', offset: .55 },
      { transform: 'translate(0,0)' }
    ], { duration: 340, delay: at, fill: 'none' });
  }
  function impact(at, power) {
    shake(at, power);
    A(glow, [{ opacity: 0 }, { opacity: .9 * power }, { opacity: 0 }], { duration: 650, delay: at, easing: 'ease-out', fill: 'none' });
    A(ring, [{ opacity: .9, transform: 'translate(-50%,-50%) scale(.3)' }, { opacity: 0, transform: 'translate(-50%,-50%) scale(1.6)' }],
      { duration: 600, delay: at, easing: 'ease-out', fill: 'none' });
    A(logo, [{ filter: 'brightness(1.6) drop-shadow(0 0 18px #38d6ff)' }, { filter: 'brightness(1) drop-shadow(0 0 0 transparent)' }],
      { duration: 500, delay: at, easing: 'ease-out', fill: 'none' });
  }

  function play() {
    playSound();
    var sr = screen.getBoundingClientRect(), lr = logo.getBoundingClientRect();
    // the logo stays where it is (centre of the screen); the name goes right under it
    name.style.top = (lr.bottom - sr.top + 18) + 'px';

    if (reduce) {
      [pL, pR, pC, name].forEach(function (n) { A(n, [{ opacity: 1 }], { duration: 1 }); });
      setTimeout(finish, 600); return;
    }

    // 1. halves slam
    var W = sr.width;
    A(pL, [{ opacity: 1, transform: 'translateX(' + (-W) + 'px)' }, { opacity: 1, transform: 'translateX(0)' }], { duration: SIDE_HIT - SIDE_IN, delay: SIDE_IN, easing: EASE_IN });
    A(pR, [{ opacity: 1, transform: 'translateX(' + W + 'px)' }, { opacity: 1, transform: 'translateX(0)' }], { duration: SIDE_HIT - SIDE_IN, delay: SIDE_IN, easing: EASE_IN });
    try {   // tiny recoil (composite: 'add' is missing in some old WebViews)
      A(pL, [{ transform: 'translateX(0)' }, { transform: 'translateX(-6px)' }, { transform: 'translateX(0)' }], { duration: 220, delay: SIDE_HIT, easing: 'ease-out', composite: 'add', fill: 'none' });
      A(pR, [{ transform: 'translateX(0)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }], { duration: 220, delay: SIDE_HIT, easing: 'ease-out', composite: 'add', fill: 'none' });
    } catch (e) { /* skip recoil */ }
    impact(SIDE_HIT, 1);

    // 2. crown drops
    var fall = lr.top - sr.top + lr.height;
    pC.style.transformOrigin = '50% 100%';
    A(pC, [
      { opacity: 1, transform: 'translateY(' + (-fall) + 'px) scaleY(1.08)', easing: EASE_IN },
      { opacity: 1, transform: 'translateY(0) scaleY(1)', offset: .78, easing: 'ease-out' },
      { opacity: 1, transform: 'translateY(0) scaleY(.9)', offset: .84, easing: 'ease-out' },
      { opacity: 1, transform: 'translateY(-10px) scaleY(1.02)', offset: .92, easing: 'ease-in' },
      { opacity: 1, transform: 'translateY(0) scaleY(1)' }
    ], { duration: (CROWN_HIT - CROWN_IN) / .78, delay: CROWN_IN });
    impact(CROWN_HIT, 1.1);

    // 3. the name appears under the logo (the logo does not move)
    A(name, [{ opacity: 0, transform: 'translateY(10px)', filter: 'blur(6px)' }, { opacity: 1, transform: 'translateY(0)', filter: 'blur(0)' }],
      { duration: NAME_DUR, delay: NAME_IN, easing: EASE_OUT });
    setTimeout(finish, END);
  }

  function finish() {
    if (window.__splashDone) return;
    window.__splashDone = true;
    window.dispatchEvent(new Event('splash:done'));
  }
  window.addEventListener('splash:done', function () { setTimeout(stopSound, 900); });

  var started = false;
  var start = function () { if (started) return; started = true; requestAnimationFrame(play); };
  var resumed = actx && actx.state !== 'running'
    ? Promise.race([actx.resume().catch(function () {}), new Promise(function (r) { setTimeout(r, 150); })]) : null;
  var decode = function (i) { return i.decode ? i.decode().catch(function () {}) : null; };
  var images = Promise.race([Promise.all([pL, pR, pC].map(decode)), new Promise(function (r) { setTimeout(r, 1200); })]);
  // the intro must never be held back by sound or slow images for long
  Promise.all([images, resumed, Promise.race([loadSfx, new Promise(function (r) { setTimeout(r, 700); })])])
    .then(function () { return document.fonts ? document.fonts.ready : null; }).then(start, start);
  setTimeout(finish, 6000);   // safety: never hold the app longer than this
})();
