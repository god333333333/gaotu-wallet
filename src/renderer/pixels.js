'use strict';
// Pixel field behind the app: small gold/blue squares twinkle at random,
// now and then a pixel "G" or an unfinished pentagram is sketched somewhere,
// and squares near the cursor are pulled toward it like a magnet.
// window.mountPixels(host) -> { destroy() }
(() => {
  const CELL = 8;              // grid pitch (px): every square snaps to this grid
  const SIZE = 4;              // square size for G / star pixels (px)
  const DOT = 6;               // square size for loose twinkles (px)
  const AMBIENT_RATE = 0.004;  // random twinkles per ms
  const MAGNET_R = 90;         // only squares this close to the cursor are pulled in
  const MAGNET_F = 0.0035;     // pull strength (spring toward a spot near the cursor)
  const MAX_SPEED = 7;         // px per frame: a fast mouse outruns the squares
  const SHAPE_EVERY = [8000, 14000]; // ms between G / pentagram sketches
  const MAX = 900;             // particle cap

  const GOLD = '253,185,30', BLUE = '74,124,255';
  const G = [
    '.####',
    '#....',
    '#..##',
    '#...#',
    '.###.',
  ];

  const rnd = (a, b) => a + Math.random() * (b - a);

  window.mountPixels = (host) => {
    const cv = document.createElement('canvas');
    cv.className = 'pixel-field';
    host.prepend(cv);
    const ctx = cv.getContext('2d');
    let W = 0, H = 0, dpr = 1, raf = 0, last = 0, nextShape = performance.now() + 1200;
    let mx = -1e4, my = -1e4, pointerIn = false;
    const parts = [];

    function resize() {
      const r = host.getBoundingClientRect();
      W = r.width; H = r.height; dpr = Math.min(2, devicePixelRatio || 1);
      cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
      cv.style.width = W + 'px'; cv.style.height = H + 'px';
    }

    function add(x, y, o = {}) {
      if (parts.length >= MAX) return;
      parts.push({
        x, y, vx: 0, vy: 0, t: 0,
        delay: o.delay || 0,
        life: o.life || rnd(900, 1800),
        peak: o.peak || rnd(0.35, 0.75),
        color: o.color || (Math.random() < 0.6 ? GOLD : BLUE),
        stick: !!o.stick, // shape pixels hold still unless the magnet grabs them
        size: o.size || DOT,
      });
    }

    // 1-3 neighbouring squares: a tiny random twinkle
    function twinkle(x, y, o) {
      let c = Math.round(x / CELL), r = Math.round(y / CELL);
      const n = 1 + ((Math.random() * 2) | 0);
      const color = Math.random() < 0.6 ? GOLD : BLUE;
      for (let k = 0; k < n; k++) {
        add(c * CELL, r * CELL, { color, ...o });
        if (Math.random() < 0.5) c += Math.random() < 0.5 ? 1 : -1; else r += Math.random() < 0.5 ? 1 : -1;
      }
    }

    function sketchG(cx, cy) {
      const life = rnd(3800, 5200);
      const flip = Math.random() < 0.15; // now and then it comes out mirrored, like a glitch
      G.forEach((row, r) => [...row].forEach((ch, c) => {
        if (ch !== '#' || Math.random() < 0.25) return; // gaps so it looks scattered
        let gc = (flip ? 4 - c : c) - 2, gr = r - 2;
        if (Math.random() < 0.15) { gc += Math.random() < 0.5 ? 1 : -1; } // stray pixels
        if (Math.random() < 0.1) { gr += Math.random() < 0.5 ? 1 : -1; }
        add(cx + gc * CELL, cy + gr * CELL, { color: GOLD, delay: rnd(0, 700), life, peak: rnd(0.45, 0.9), stick: true, size: SIZE });
      }));
    }

    function sketchPentagram(cx, cy) {
      const R = (4 + ((Math.random() * 3) | 0)) * CELL;
      const rot = rnd(-0.35, 0.35);
      // points are nudged at random, so some stars come out a little crooked
      const pts = [0, 1, 2, 3, 4].map((k) => {
        const a = -Math.PI / 2 + rot + k * (Math.PI * 2 / 5) + rnd(-0.12, 0.12);
        const rr = R * rnd(0.85, 1.12);
        return [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr];
      });
      const order = [0, 2, 4, 1, 3, 0];
      const start = (Math.random() * 5) | 0;
      const segs = 5; // the full star, drawn stroke by stroke from a random point
      const seen = new Set();
      const color = Math.random() < 0.5 ? BLUE : GOLD;
      const life = rnd(3800, 5200);
      let step = 0;
      for (let s = 0; s < segs; s++) {
        const j = (start + s) % 5;
        const [x0, y0] = pts[order[j]], [x1, y1] = pts[order[j + 1]];
        const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / (CELL * 0.5));
        for (let i = 0; i <= n; i++) {
          const gx = Math.round((x0 + (x1 - x0) * i / n) / CELL), gy = Math.round((y0 + (y1 - y0) * i / n) / CELL);
          const key = gx + ',' + gy;
          if (seen.has(key)) continue;
          seen.add(key); step++;
          if (Math.random() < 0.1) continue;
          // drawn stroke by stroke, like someone sketching it
          add(gx * CELL, gy * CELL, { color, delay: step * 28 + rnd(0, 60), life: life + step * 28, peak: rnd(0.55, 0.9), stick: true, size: SIZE });
        }
      }
    }

    function frame(now) {
      const dt = Math.min(48, now - (last || now)); last = now;

      // random background twinkles
      let n = dt * AMBIENT_RATE;
      while (n > 0) { if (n < 1 && Math.random() > n) break; n--; twinkle(rnd(0, W), rnd(0, H)); }

      // now and then, a G or an unfinished pentagram somewhere random
      if (now >= nextShape && W > 200 && H > 200) {
        (Math.random() < 0.5 ? sketchG : sketchPentagram)(rnd(60, W - 60), rnd(80, H - 60));
        nextShape = now + rnd(SHAPE_EVERY[0], SHAPE_EVERY[1]);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        if (p.delay > 0) { p.delay -= dt; continue; }
        p.t += dt;

        // magnet: squares in range are drawn to their own spot just around the
        // cursor (never into it) and cling there; move too fast and they fall
        // out of range and get left behind.
        if (pointerIn) {
          const d = Math.hypot(mx - p.x, my - p.y);
          if (d < MAGNET_R) {
            if (p.ox === undefined) { const a = rnd(0, Math.PI * 2), r = rnd(12, 30); p.ox = Math.cos(a) * r; p.oy = Math.sin(a) * r; }
            p.vx += (mx + p.ox - p.x) * MAGNET_F * dt;
            p.vy += (my + p.oy - p.y) * MAGNET_F * dt;
            p.stick = false;
          }
        }
        if (!p.stick) {
          const damp = Math.pow(0.8, dt / 16);
          p.vx *= damp; p.vy *= damp;
          const sp = Math.hypot(p.vx, p.vy);
          if (sp > MAX_SPEED) { p.vx *= MAX_SPEED / sp; p.vy *= MAX_SPEED / sp; }
          p.x += p.vx * dt / 16; p.y += p.vy * dt / 16;
        }

        const k = p.t / p.life;
        if (k >= 1) { parts.splice(i, 1); continue; }
        // quick fade in, slow fade out, stepped for a pixel look
        let a = k < 0.15 ? k / 0.15 : 1 - (k - 0.15) / 0.85;
        a = Math.ceil(a * 4) / 4 * p.peak;
        if (a <= 0) continue;
        ctx.fillStyle = `rgba(${p.color},${a})`;
        // snap to the grid so moving squares jump cell to cell
        const inset = (CELL - p.size) / 2;
        ctx.fillRect(Math.round(p.x / CELL) * CELL + inset, Math.round(p.y / CELL) * CELL + inset, p.size, p.size);
      }

      raf = document.hidden ? 0 : requestAnimationFrame(frame);
      if (!raf) last = 0;
    }

    function onMove(e) {
      const r = host.getBoundingClientRect();
      mx = e.clientX - r.left; my = e.clientY - r.top;
      pointerIn = mx >= 0 && my >= 0 && mx <= W && my <= H;
    }
    function onLeave() { pointerIn = false; }
    const onVis = () => { if (!document.hidden && !raf) raf = requestAnimationFrame(frame); };

    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();
    addEventListener('pointermove', onMove);
    document.documentElement.addEventListener('mouseleave', onLeave);
    document.addEventListener('visibilitychange', onVis);
    raf = requestAnimationFrame(frame);

    return {
      destroy() {
        cancelAnimationFrame(raf); ro.disconnect();
        removeEventListener('pointermove', onMove);
        document.documentElement.removeEventListener('mouseleave', onLeave);
        document.removeEventListener('visibilitychange', onVis);
        cv.remove();
      },
    };
  };
})();
