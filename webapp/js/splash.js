// RentaGift intro (v5): the shield halves slam together, the crown drops on top, and the logo stays in the middle
// of the screen while «RentaGift» fades in under it. About 2.5 s; splash_sfx_soft.mp3 follows it.
// Winter (js/snow.js → window.__season): snow falls, a snow drift rises from the bottom, a
// Santa hat drops onto the crown, and Santa's sleigh with two reindeer flies out from behind the logo, leaving a
// trail of sparkles, lands on the snow with a puff and laughs «Ho-ho-ho» (winter_sfx.mp3: sleigh bells + the voice).
// When it finishes it sets window.__splashDone and fires `splash:done`; app.js then fades the splash out.
// Sound may be blocked by the browser until the user taps — then the intro simply plays silently.
(function () {
  var $ = function (id) { return document.getElementById(id); };
  var screen = $('sp2-screen'), stage = $('sp2-stage'), logo = $('sp2-logo'), glow = $('sp2-glow'), ring = $('sp2-ring');
  var pL = $('sp2-L'), pR = $('sp2-R'), pC = $('sp2-C'), name = $('sp2-name');
  var hat = $('sp2-hat'), hills = $('sp2-hills'), wtop = $('sp2-wtop'), firL = $('sp2-firL'), firR = $('sp2-firR'), snowCanvas = $('sp2-snow'), sleigh = $('sp2-sleigh');
  if (!screen || !logo || !logo.animate) { finish(); return; }
  var reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  var WINTER = window.__season === 'winter' && !!hat && !!sleigh && !!wtop && !!hills;
  // the winter pictures are inlined so their parts (pompom, waving arm) can move on their own
  var loadArt = WINTER && window.fetch ? Promise.all([
    fetch('/static/img/splash/santa-hat.svg?v=2').then(function (r) { return r.text(); }).then(function (t) { hat.innerHTML = t; }),
    fetch('/static/img/splash/sleigh.svg?v=1').then(function (r) { return r.text(); }).then(function (t) { sleigh.innerHTML = t; }),
    fetch('/static/img/splash/winter-top.svg?v=1').then(function (r) { return r.text(); }).then(function (t) { wtop.innerHTML = t; }),
    fetch('/static/img/splash/winter-fir.svg?v=2').then(function (r) { return r.text(); }).then(function (t) { firL.innerHTML = t; firR.innerHTML = t; })
  ]).then(function () { WINTER = WINTER && !!sleigh.firstElementChild; }).catch(function () { WINTER = false; }) : Promise.resolve();

  // ---------- timeline (ms) ----------
  var SIDE_IN = 350, SIDE_HIT = 800;
  var CROWN_IN = 1000, CROWN_HIT = 1420;
  var NAME_IN = 1550, NAME_DUR = 520;
  var END = 2500;
  var SCENE_IN = 0, HAT_IN = 1750, HAT_LAND = 2190;
  var SLEIGH_IN = 2050, SLEIGH_LAND = 3950, WINTER_END = 5000;
  var WINTER_SFX_AT = 1.45;   // seconds into winter_sfx.mp3 where «Ho-ho-ho» starts (sleigh bells before it)
  var VOLUME = 0.8;           // the file itself is already soft; this keeps a little headroom

  // ---------- sound ----------
  var SFX = '/static/img/splash/splash_sfx_soft.mp3?v=4';
  var AC = window.AudioContext || window.webkitAudioContext;
  var actx = null, sfx = null, src = null, audioEl = null;
  try { actx = AC ? new AC() : null; } catch (e) { actx = null; }
  var WSFX = '/static/img/splash/winter_sfx.mp3?v=1', wsfx = null, wAudio = null;
  function decodeUrl(url) {
    return fetch(url).then(function (r) { return r.arrayBuffer(); })
      .then(function (b) { return new Promise(function (ok, no) { actx.decodeAudioData(b, ok, no); }); });
  }
  var loadSfx = actx && window.fetch ? Promise.all([
    decodeUrl(SFX).then(function (buf) { sfx = buf; }).catch(function () {}),
    WINTER ? decodeUrl(WSFX).then(function (buf) { wsfx = buf; }).catch(function () {}) : null
  ]) : Promise.resolve();
  // the winter sound (bells while the sleigh flies, then «Ho-ho-ho» at the landing); it is let to finish on its own
  function playWinterSound() {
    if (reduce) return;
    if (actx && wsfx && actx.state === 'running') {
      try {
        var g = actx.createGain(); g.gain.value = VOLUME; g.connect(actx.destination);
        var s2 = actx.createBufferSource(); s2.buffer = wsfx; s2.connect(g); s2.start(actx.currentTime + 0.02);
        return;
      } catch (e) { /* fall back to <audio> */ }
    }
    try { wAudio = new Audio(WSFX); wAudio.volume = VOLUME; var p = wAudio.play(); if (p && p.catch) p.catch(function () {}); } catch (e) { /* no sound */ }
  }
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
      [pL, pR, pC, name].concat(WINTER ? [hat, hills, wtop, firL, firR, sleigh] : []).forEach(function (n) { A(n, [{ opacity: 1 }], { duration: 1 }); });
      setTimeout(finish, 600); return;
    }
    if (WINTER) winter();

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
    setTimeout(finish, WINTER ? WINTER_END : END);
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
    setTimeout(flySleigh, SLEIGH_IN);
  }

  // Santa's sleigh: comes out from behind the logo small and far away, swings out to the left, grows as it comes
  // closer and lands on the snow drift with a puff of snow; then Santa laughs and waves.
  function flySleigh() {
    var scr = screen.getBoundingClientRect(), lr = logo.getBoundingClientRect(), fr = sleigh.getBoundingClientRect();
    var dx = (lr.left + lr.width / 2) - (fr.left + fr.width / 2), dy = (lr.top + lr.height * .4) - (fr.top + fr.height / 2);
    var DUR = SLEIGH_LAND - SLEIGH_IN, TOUCH = .86;
    // the bells start while it flies so that «Ho-ho-ho» comes right as the runners touch the snow
    setTimeout(playWinterSound, Math.max(0, DUR * TOUCH - WINTER_SFX_AT * 1000));
    sleigh.classList.add('flying');
    sleigh.style.zIndex = '2';                 // behind the logo at first…
    setTimeout(function () { sleigh.style.zIndex = '6'; }, DUR * .22);   // …in front of everything once it is out
    A(sleigh, [
      { opacity: 0, transform: 'translate(' + dx + 'px,' + dy + 'px) scale(.12) rotate(4deg)' },
      { opacity: 1, transform: 'translate(' + (dx - 50) + 'px,' + (dy - 70) + 'px) scale(.24) rotate(6deg)', offset: .18 },
      { opacity: 1, transform: 'translate(' + (dx * .2 - 70) + 'px,' + (dy * .62 - 60) + 'px) scale(.55) rotate(-4deg)', offset: .45 },
      { opacity: 1, transform: 'translate(' + (fr.width * .35) + 'px,' + (dy * .2) + 'px) scale(.85) rotate(-9deg)', offset: .7 },
      { opacity: 1, transform: 'translate(14px,-4px) scale(1) rotate(-2deg)', offset: TOUCH, easing: 'ease-out' },
      { opacity: 1, transform: 'translate(3px,1px) scale(1.03,.95) rotate(0)', offset: .93, easing: 'ease-in-out' },
      { opacity: 1, transform: 'translate(0,0) scale(1) rotate(0)' }
    ], { duration: DUR, easing: 'cubic-bezier(.4,.05,.45,1)' });
    // a trail of golden sparkles behind the runners while it flies
    var trail = setInterval(function () {
      var r = sleigh.getBoundingClientRect();
      spark(r.left + r.width * .9 - scr.left, r.top + r.height * .9 - scr.top, r.width / 230);
    }, 40);
    setTimeout(function () { clearInterval(trail); }, DUR * TOUCH);
    setTimeout(function () {
      var r = sleigh.getBoundingClientRect();
      puff(r.left + r.width * .55 - scr.left, r.bottom - scr.top - r.height * .04, r.width);
      shake(0, .35);
    }, DUR * TOUCH);
    setTimeout(function () { sleigh.classList.remove('flying'); sleigh.classList.add('landed'); }, DUR);
  }
  function spark(x, y, k) {
    var s = document.createElement('i'), size = (3 + Math.random() * 4) * Math.max(.4, k);
    s.className = 'sp2-spark';
    s.style.cssText = 'left:' + x + 'px;top:' + y + 'px;width:' + size + 'px;height:' + size + 'px';
    screen.appendChild(s);
    A(s, [{ opacity: 1, transform: 'translate(-50%,-50%) scale(1)' },
      { opacity: 0, transform: 'translate(' + (8 + Math.random() * 18) + 'px,' + (10 + Math.random() * 22) + 'px) scale(.2)' }],
      { duration: 650 + Math.random() * 350, easing: 'ease-out' }).onfinish = function () { s.remove(); };
  }
  function puff(x, y, w) {
    for (var i = 0; i < 18; i++) {
      var p = document.createElement('i'), size = 4 + Math.random() * 9, ang = Math.PI * (1.05 + Math.random() * .9);
      var dist = w * (.12 + Math.random() * .3);
      p.className = 'sp2-puff';
      p.style.cssText = 'left:' + (x + (Math.random() - .5) * w * .7) + 'px;top:' + y + 'px;width:' + size + 'px;height:' + size + 'px';
      screen.appendChild(p);
      A(p, [{ opacity: .95, transform: 'translate(-50%,-50%) scale(.6)' },
        { opacity: 0, transform: 'translate(' + Math.cos(ang) * dist + 'px,' + (Math.sin(ang) * dist * .55) + 'px) scale(1.4)' }],
        { duration: 700 + Math.random() * 400, easing: 'cubic-bezier(.2,.8,.3,1)' }).onfinish = function () { this.effect.target.remove(); };
    }
  }

  function finish() {
    if (window.__splashDone) return;
    window.__splashDone = true;
    window.dispatchEvent(new Event('splash:done'));
  }
  window.addEventListener('splash:done', function () { setTimeout(stopSound, 900); });   // the winter «Ho-ho-ho» is let to finish

  var started = false;
  var start = function () { if (started) return; started = true; requestAnimationFrame(play); };
  var resumed = actx && actx.state !== 'running'
    ? Promise.race([actx.resume().catch(function () {}), new Promise(function (r) { setTimeout(r, 150); })]) : null;
  var decode = function (i) { return i.decode ? i.decode().catch(function () {}) : null; };
  var images = Promise.race([Promise.all([pL, pR, pC].map(decode).concat([loadArt])), new Promise(function (r) { setTimeout(r, 1200); })]);
  // the intro must never be held back by sound or slow images for long
  Promise.all([images, resumed, Promise.race([loadSfx, new Promise(function (r) { setTimeout(r, 700); })])])
    .then(function () { return document.fonts ? document.fonts.ready : null; }).then(start, start);
  setTimeout(finish, 7500);   // safety: never hold the app longer than this
})();
