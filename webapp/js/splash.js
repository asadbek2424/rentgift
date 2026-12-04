// RentaGift intro (v5): the shield halves slam together, the crown drops on top, and the logo stays in the middle
// of the screen while «RentaGift» fades in under it. About 2.5 s; splash_sfx_soft.mp3 follows it.
// Winter (js/snow.js → window.__season): snow falls, a snow drift rises from the bottom, a
// Santa hat drops onto the crown.
// Spring: petals drift down, blossoming branches swing in from the top corners, a meadow with tulips rises from
// the bottom and a garland of blossoms drops onto the crown.
// Summer: the sun rises behind the logo, palm fronds swing in from the top corners, the sea and a beach rise from
// the bottom, a beach ball bounces onto the sand and sunglasses drop onto the logo.
// When it finishes it sets window.__splashDone and fires `splash:done`; app.js then fades the splash out.
// Sound may be blocked by the browser until the user taps — then the intro simply plays silently.
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var screen = $('sp2-screen'), stage = $('sp2-stage'), logo = $('sp2-logo'), glow = $('sp2-glow'), ring = $('sp2-ring');
  var pL = $('sp2-L'), pR = $('sp2-R'), pC = $('sp2-C'), name = $('sp2-name');
  var hat = $('sp2-hat'), hills = $('sp2-hills'), wtop = $('sp2-wtop'), firL = $('sp2-firL'), firR = $('sp2-firR'), snowCanvas = $('sp2-snow');
  if (!screen || !logo || !logo.animate) { finish(); return; }
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var WINTER = window.__season === 'winter' && !!hat && !!wtop && !!hills;
  var brL = $('sp2-brL'), brR = $('sp2-brR'), meadow = $('sp2-meadow'), tuL = $('sp2-tuL'), tuR = $('sp2-tuR'), wreath = $('sp2-wreath');
  var SPRING = window.__season === 'spring' && !!brL && !!brR && !!meadow && !!wreath;
  // spring pictures are only fetched in spring (data-src → src)
  var springImgs = SPRING ? [brL, brR, meadow, tuL, tuR].map(function (n) { return n && n.querySelector('img'); }).concat([wreath]).filter(Boolean) : [];
  var sun = $('sp2-sun'), paL = $('sp2-paL'), paR = $('sp2-paR'), beach = $('sp2-beach'), ball = $('sp2-ball'), shades = $('sp2-shades');
  var SUMMER = window.__season === 'summer' && !!sun && !!paL && !!paR && !!beach && !!shades;
  if (SUMMER) springImgs = [paL, paR, beach].map(function (n) { return n.querySelector('img'); }).concat([ball, shades]).filter(Boolean);
  springImgs.forEach(function (i) { if (i.dataset.src) i.src = i.dataset.src; });
  // the winter pictures are inlined so their parts (pompom, waving arm) can move on their own
  var loadArt = WINTER && window.fetch ? Promise.all([
    fetch('/static/img/splash/santa-hat.svg?v=2').then(function (r) { return r.text(); }).then(function (t) { hat.innerHTML = t; }),
    fetch('/static/img/splash/winter-top.svg?v=1').then(function (r) { return r.text(); }).then(function (t) { wtop.innerHTML = t; }),
    fetch('/static/img/splash/winter-fir.svg?v=2').then(function (r) { return r.text(); }).then(function (t) { firL.innerHTML = t; firR.innerHTML = t; })
  ]).catch(function () { WINTER = false; }) : Promise.resolve();

  // ---------- timeline (ms) ----------
  var SIDE_IN = 350, SIDE_HIT = 800;
  var CROWN_IN = 1000, CROWN_HIT = 1420;
  var NAME_IN = 1550, NAME_DUR = 520;
  var END = 2500;
  var SCENE_IN = 0, HAT_IN = 1750, HAT_LAND = 2190;
  var WINTER_END = 3000;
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
      [pL, pR, pC, name].concat(WINTER ? [hat, hills, wtop, firL, firR] : []).concat(SPRING ? [brL, brR, meadow, tuL, tuR, wreath] : [])
        .concat(SUMMER ? [sun, paL, paR, beach, ball, shades] : []).forEach(function (n) { A(n, [{ opacity: 1 }], { duration: 1 }); });
      setTimeout(finish, 600); return;
    }
    if (WINTER) winter();
    else if (SPRING) spring();
    else if (SUMMER) summer();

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
    setTimeout(finish, WINTER || SPRING || SUMMER ? WINTER_END : END);
  }

  function winter() {
    var snow = window.RGSnow && snowCanvas ? window.RGSnow.attach(snowCanvas, { count: 55, min: 1, max: 2.8, speed: 36, opacity: 0.6 }) : null;
    if (snow) window.addEventListener('splash:done', function () { setTimeout(snow.stop, 1200); }, { once: true });
    // the winter scene builds up around the logo: hills rise, fir branches slide in from the sides,
    // the snowy branch with the garland comes down from the top and the lights switch on one by one
    A(hills, [{ opacity: 0, transform: 'translateY(45%)' }, { opacity: 1, transform: 'translateY(0)' }],
      { duration: 900, delay: SCENE_IN, easing: EASE_OUT });
    A(firL, [{ opacity: 0, transform: 'translateX(-70%) rotate(-8deg)' }, { opacity: 1, transform: 'translateX(0) rotate(0)' }],
      { duration: 850, delay: SCENE_IN + 150, easing: 'cubic-bezier(.2,.9,.3,1.15)' });
    A(firR, [{ opacity: 0, transform: 'scaleX(-1) translateX(-70%) rotate(-8deg)' }, { opacity: 1, transform: 'scaleX(-1) translateX(0) rotate(0)' }],
      { duration: 850, delay: SCENE_IN + 250, easing: 'cubic-bezier(.2,.9,.3,1.15)' });
    wtop.style.transformOrigin = '0 0';
    A(wtop, [
      { opacity: 0, transform: 'translateY(-60%) rotate(-4deg)' },
      { opacity: 1, transform: 'translateY(3%) rotate(1.2deg)', offset: .7 },
      { opacity: 1, transform: 'translateY(-1%) rotate(-.4deg)', offset: .86 },
      { opacity: 1, transform: 'translateY(0) rotate(0)' }
    ], { duration: 1100, delay: SCENE_IN + 100, easing: 'ease-out' });
    setTimeout(function () { wtop.classList.add('lit'); }, SCENE_IN + 1000);
    [firL, firR].forEach(function (f, i) { setTimeout(function () { f.classList.add('sway'); }, SCENE_IN + 1100 + i * 300); });
    // the Santa hat drops onto the crown, squashes a little and the pompom swings
    hat.style.transformOrigin = '45% 85%';
    A(hat, [
      { opacity: 0, transform: 'translate(-18px,-240px) rotate(-38deg) scale(1.15)', easing: 'cubic-bezier(.45,0,.9,.5)' },
      { opacity: 1, transform: 'translate(0,0) rotate(1deg) scale(1)', offset: .74, easing: 'ease-out' },
      { opacity: 1, transform: 'translate(0,3px) rotate(-2deg) scale(1.05,.9)', offset: .84, easing: 'ease-in-out' },
      { opacity: 1, transform: 'translate(0,-4px) rotate(1deg) scale(.98,1.04)', offset: .93, easing: 'ease-in' },
      { opacity: 1, transform: 'translate(0,0) rotate(0) scale(1)' }
    ], { duration: (HAT_LAND - HAT_IN) / 0.74, delay: HAT_IN });
    setTimeout(function () { hat.classList.add('landed'); }, HAT_LAND);
    impact(HAT_LAND, 0.45);
  }

  function spring() {
    var petals = window.RGSnow && snowCanvas
      ? window.RGSnow.attach(snowCanvas, { petals: true, count: 26, min: 1.5, max: 2.6, speed: 34, opacity: 0.95 }) : null;
    if (petals) window.addEventListener('splash:done', function () { setTimeout(petals.stop, 1200); }, { once: true });
    var BOUNCE = 'cubic-bezier(.2,.9,.3,1.15)';
    // the meadow rises, the tulips grow out of it, the branches swing down from the top corners
    A(meadow, [{ opacity: 0, transform: 'translateY(60%)' }, { opacity: 1, transform: 'translateY(0)' }],
      { duration: 900, delay: SCENE_IN, easing: EASE_OUT });
    [tuL, tuR].forEach(function (t, i) {
      if (!t) return;
      A(t, [{ opacity: 0, transform: 'scale(.2,0)' }, { opacity: 1, transform: 'scale(1.06,1.08)', offset: .75 }, { opacity: 1, transform: 'scale(1)' }],
        { duration: 750, delay: SCENE_IN + 600 + i * 180, easing: 'ease-out' });
      setTimeout(function () { t.classList.add('sway'); }, SCENE_IN + 1500 + i * 250);
    });
    A(brL, [{ opacity: 0, transform: 'translate(-30%,-40%) rotate(-14deg)' }, { opacity: 1, transform: 'translate(0,0) rotate(2deg)', offset: .75 },
      { opacity: 1, transform: 'translate(0,0) rotate(0)' }], { duration: 1100, delay: SCENE_IN + 100, easing: BOUNCE });
    // (the right branch is the left one mirrored with `scale: -1 1`, so the same movement mirrors too)
    A(brR, [{ opacity: 0, transform: 'translate(-30%,-40%) rotate(-14deg)' }, { opacity: 1, transform: 'translate(0,0) rotate(2deg)', offset: .75 },
      { opacity: 1, transform: 'translate(0,0) rotate(0)' }], { duration: 1100, delay: SCENE_IN + 250, easing: BOUNCE });
    [brL, brR].forEach(function (b, i) { setTimeout(function () { b.classList.add('sway'); }, SCENE_IN + 1350 + i * 300); });
    // the garland of blossoms drops onto the crown and settles
    wreath.style.transformOrigin = '50% 80%';
    A(wreath, [
      { opacity: 0, transform: 'translate(0,-240px) rotate(-10deg) scale(1.15)', easing: 'cubic-bezier(.45,0,.9,.5)' },
      { opacity: 1, transform: 'translate(0,0) rotate(1deg) scale(1)', offset: .74, easing: 'ease-out' },
      { opacity: 1, transform: 'translate(0,3px) rotate(-1deg) scale(1.05,.9)', offset: .84, easing: 'ease-in-out' },
      { opacity: 1, transform: 'translate(0,-4px) rotate(.5deg) scale(.98,1.04)', offset: .93, easing: 'ease-in' },
      { opacity: 1, transform: 'translate(0,0) rotate(0) scale(1)' }
    ], { duration: (HAT_LAND - HAT_IN) / 0.74, delay: HAT_IN });
    impact(HAT_LAND, 0.45);
  }

  function summer() {
    var BOUNCE = 'cubic-bezier(.2,.9,.3,1.15)';
    // the sun rises behind the logo
    A(sun, [{ opacity: 0, transform: 'translateY(160px) scale(.6)' }, { opacity: 1, transform: 'translateY(0) scale(1)' }],
      { duration: 1300, delay: SCENE_IN, easing: EASE_OUT });
    // the sea and the beach rise, the palm fronds swing in from the top corners
    A(beach, [{ opacity: 0, transform: 'translateY(70%)' }, { opacity: 1, transform: 'translateY(0)' }],
      { duration: 900, delay: SCENE_IN + 100, easing: EASE_OUT });
    A(paL, [{ opacity: 0, transform: 'translate(-40%,-40%) rotate(-18deg)' }, { opacity: 1, transform: 'translate(0,0) rotate(3deg)', offset: .75 },
      { opacity: 1, transform: 'translate(0,0) rotate(0)' }], { duration: 1050, delay: SCENE_IN + 150, easing: BOUNCE });
    // (the right frond is the left one mirrored with `scale: -1 1`, so the same movement mirrors too)
    A(paR, [{ opacity: 0, transform: 'translate(-40%,-40%) rotate(-18deg)' }, { opacity: 1, transform: 'translate(0,0) rotate(3deg)', offset: .75 },
      { opacity: 1, transform: 'translate(0,0) rotate(0)' }], { duration: 1050, delay: SCENE_IN + 300, easing: BOUNCE });
    [paL, paR].forEach(function (p, i) { setTimeout(function () { p.classList.add('sway'); }, SCENE_IN + 1300 + i * 300); });
    // a beach ball flies in from the right and bounces on the sand
    if (ball) A(ball, [
      { opacity: 1, transform: 'translate(160px,-260px) rotate(0)', easing: 'cubic-bezier(.45,0,.9,.5)' },
      { opacity: 1, transform: 'translate(0,0) rotate(-300deg)', offset: .45, easing: 'cubic-bezier(.1,.6,.4,1)' },
      { opacity: 1, transform: 'translate(-26px,-70px) rotate(-420deg)', offset: .68, easing: 'cubic-bezier(.6,0,.9,.5)' },
      { opacity: 1, transform: 'translate(-44px,0) rotate(-520deg)', offset: .84, easing: 'cubic-bezier(.1,.6,.4,1)' },
      { opacity: 1, transform: 'translate(-52px,-18px) rotate(-560deg)', offset: .93, easing: 'ease-in' },
      { opacity: 1, transform: 'translate(-58px,0) rotate(-590deg)' }
    ], { duration: 1500, delay: SCENE_IN + 700 });
    // the sunglasses drop onto the logo
    shades.style.transformOrigin = '50% 50%';
    A(shades, [
      { opacity: 0, transform: 'translate(0,-260px) rotate(-14deg) scale(1.2)', easing: 'cubic-bezier(.45,0,.9,.5)' },
      { opacity: 1, transform: 'translate(0,0) rotate(1deg) scale(1)', offset: .74, easing: 'ease-out' },
      { opacity: 1, transform: 'translate(0,3px) rotate(-2deg) scale(1.06,.9)', offset: .84, easing: 'ease-in-out' },
      { opacity: 1, transform: 'translate(0,-4px) rotate(1deg) scale(.98,1.04)', offset: .93, easing: 'ease-in' },
      { opacity: 1, transform: 'translate(0,0) rotate(0) scale(1)' }
    ], { duration: (HAT_LAND - HAT_IN) / 0.74, delay: HAT_IN });
    impact(HAT_LAND, 0.45);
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
  var images = Promise.race([Promise.all([pL, pR, pC].concat(springImgs).map(decode).concat([loadArt])), new Promise(function (r) { setTimeout(r, 1200); })]);
  // the intro must never be held back by sound or slow images for long
  Promise.all([images, resumed, Promise.race([loadSfx, new Promise(function (r) { setTimeout(r, 700); })])])
    .then(function () { return document.fonts ? document.fonts.ready : null; }).then(start, start);
  setTimeout(finish, 6000);   // safety: never hold the app longer than this
})();
