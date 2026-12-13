'use strict';
// Normal on/off switch, but the track's inside is a pixel panel:
//   off = red pixels, on = green pixels, flush (no gaps), each a slightly
//   different shade. The knob slides, and flipping sweeps the colour across
//   the pixels as a diagonal wave.
(() => {
  const COLS = 10, ROWS = 5;
  const rnd = (c, r, k) => { const v = Math.sin((c + 1) * 12.9898 + (r + 1) * 78.233 + k * 3.77) * 43758.5453; return v - Math.floor(v); };
  const shade = (base, c, r, k) => {
    const L = base.l + (rnd(c, r, k) - 0.5) * 14;
    const H = base.h + (rnd(c, r, k + 9) - 0.5) * 10;
    return `hsl(${H.toFixed(0)} ${base.s}% ${L.toFixed(1)}%)`;
  };
  const ON = { h: 150, s: 70, l: 50 };
  const OFF = { h: 349, s: 80, l: 57 };

  function build(t) {
    if (t.dataset.pt) return;
    t.dataset.pt = '1';
    let html = '<span class="pt-grid">';
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const delay = Math.round((c + r) * 22); // diagonal wavefront
        html += `<i style="left:${(c / COLS) * 100}%;top:${(r / ROWS) * 100}%;width:${100 / COLS + 0.6}%;height:${100 / ROWS + 0.6}%;`
          + `--on:${shade(ON, c, r, 1)};--off:${shade(OFF, c, r, 2)};transition-delay:${delay}ms"></i>`;
      }
    }
    html += '</span><span class="pt-knob"></span>';
    t.insertAdjacentHTML('afterbegin', html);
  }
  const scan = () => document.querySelectorAll('.toggle').forEach(build);
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
  scan();
})();
