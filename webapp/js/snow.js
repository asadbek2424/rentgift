// Seasonal decoration. Season: December–February → "winter" (override for testing: ?season=winter / ?season=off).
// Winter: light snow over the whole Mini App (tiny, slow, barely noticeable flakes on a canvas that never takes
// taps) and a denser snowfall inside the intro (js/splash.js uses RGSnow.attach for that).
(function () {
  var season = '';
  try {
    var q = new URLSearchParams(location.search).get('season');
    var m = new Date().getMonth() + 1;
    season = q !== null ? q : (m === 12 || m <= 2 ? 'winter' : '');
    if (season === 'off') season = '';
  } catch (e) { season = ''; }
  window.__season = season;
  if (season) document.documentElement.setAttribute('data-season', season);
  var reduce = false;
  try { reduce = matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { /* old WebView */ }

  // canvas, {count, min, max, speed, opacity} → {stop()}
  function attach(canvas, o) {
    o = o || {};
    var ctx = canvas.getContext && canvas.getContext('2d');
    if (!ctx || reduce) return { stop: function () {} };
    var busy = false, idle = 0;
    if (o.pauseOnScroll) {
      // while the finger is on the screen or the page scrolls, the snow stands still so all the work goes to the scroll
      var hold = function () { busy = true; clearTimeout(idle); };
      var free = function () { clearTimeout(idle); idle = setTimeout(function () { busy = false; }, 250); };
      addEventListener('touchstart', hold, { passive: true, capture: true });
      addEventListener('touchend', free, { passive: true, capture: true });
      addEventListener('touchcancel', free, { passive: true, capture: true });
      addEventListener('scroll', function () { hold(); free(); }, { passive: true, capture: true });
      addEventListener('wheel', function () { hold(); free(); }, { passive: true, capture: true });
    }
    var dpr = o.dpr || Math.min(2, window.devicePixelRatio || 1), W = 0, H = 0, flakes = [], raf = 0, last = 0, alive = true;
    function size() {
      W = canvas.clientWidth || innerWidth; H = canvas.clientHeight || innerHeight;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function flake(top) {
      var r = (o.min || 0.6) + Math.random() * ((o.max || 1.8) - (o.min || 0.6));
      return { x: Math.random() * W, y: top ? -10 - Math.random() * 40 : Math.random() * H, r: r,
        vy: (o.speed || 18) * (0.6 + r / 2.2) * (0.7 + Math.random() * 0.6),     // px per second, bigger = faster
        sway: 8 + Math.random() * 18, phase: Math.random() * 6.3, freq: 0.4 + Math.random() * 0.8,
        a: (o.opacity || 0.55) * (0.55 + Math.random() * 0.45) };
    }
    size();
    for (var i = 0; i < (o.count || 30); i++) flakes.push(flake(false));
    addEventListener('resize', size);
    function frame(t) {
      if (!alive) return;
      raf = requestAnimationFrame(frame);
      if (document.hidden || (o.pauseOnScroll && busy)) { last = t; return; }
      if (o.fps && last && t - last < 1000 / o.fps - 2) return;
      var dt = Math.min(0.05, (t - (last || t)) / 1000); last = t;
      ctx.clearRect(0, 0, W, H);
      for (var i = 0; i < flakes.length; i++) {
        var f = flakes[i];
        f.y += f.vy * dt; f.phase += f.freq * dt;
        var x = f.x + Math.sin(f.phase) * f.sway;
        if (f.y > H + 6) { flakes[i] = flake(true); continue; }
        ctx.globalAlpha = f.a;
        ctx.beginPath(); ctx.arc(x, f.y, f.r, 0, 6.2832); ctx.fillStyle = '#ffffff'; ctx.fill();
      }
      ctx.globalAlpha = 1;
    }
    raf = requestAnimationFrame(frame);
    return { stop: function () { alive = false; cancelAnimationFrame(raf); removeEventListener('resize', size); ctx.clearRect(0, 0, W, H); } };
  }
  window.RGSnow = { attach: attach, season: season };

  // the Mini App itself: a few tiny flakes, above the content but never in the way of a tap
  if (season === 'winter') {
    var start = function () {
      if (document.getElementById('app-snow')) return;
      var c = document.createElement('canvas');
      c.id = 'app-snow'; c.setAttribute('aria-hidden', 'true');
      document.body.appendChild(c);
      attach(c, { count: 22, min: 0.7, max: 1.8, speed: 16, opacity: 0.45, dpr: 1, fps: 30, pauseOnScroll: true });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  }
})();
