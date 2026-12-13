'use strict';
/* global icon, esc, state, go, $ */
// Q page switcher: a blurred overlay with a vertical wheel of pages.
// It fades/scales in smoothly and fast (no pixel build). The page
// underneath is clickable again the moment it starts closing.
(() => {
  const PAGES = [
    { go: 'wallet', icon: 'wallet', name: 'Wallet' },
    { go: 'settings', icon: 'gear', name: 'Settings' },
  ];
  const STEP = 66; // vertical distance between wheel items

  let el, wheel, sel = 0, open = false, closeT = null;

  function build() {
    el = document.createElement('div');
    el.className = 'qmenu';
    el.innerHTML = `<div class="q-wheel" id="qWheel"></div><div class="q-hint"><span class="kbd">↑</span><span class="kbd">↓</span> choose · <span class="kbd">Enter</span> open · <span class="kbd">Q</span> / <span class="kbd">Esc</span> close</div>`;
    document.body.appendChild(el);
    wheel = el.querySelector('#qWheel');
    wheel.innerHTML = PAGES.map((p, i) => `<button class="q-item" data-i="${i}"><span class="q-ic">${icon(p.icon)}</span><span>${esc(p.name)}</span></button>`).join('');
    wheel.addEventListener('click', (e) => {
      const b = e.target.closest('.q-item'); if (!b) return;
      const i = Number(b.dataset.i);
      if (i === sel) choose(); else { sel = i; layout(); }
    });
    el.addEventListener('wheel', (e) => { e.preventDefault(); move(e.deltaY > 0 ? 1 : -1); }, { passive: false });
    el.addEventListener('mousedown', (e) => { if (e.target === el) close(); });
  }

  function layout() {
    wheel.querySelectorAll('.q-item').forEach((b, i) => {
      const d = i - sel, a = Math.abs(d);
      b.style.transform = `translate(-50%, -50%) translateY(${d * STEP}px) scale(${Math.max(0.55, 1 - a * 0.14)})`;
      b.style.opacity = a > 3 ? 0 : String(1 - a * 0.24);
      b.style.pointerEvents = a > 3 ? 'none' : 'auto';
      b.classList.toggle('on', d === 0);
      b.style.zIndex = String(10 - a);
    });
  }
  const move = (dir) => { sel = Math.max(0, Math.min(PAGES.length - 1, sel + dir)); layout(); };

  function openMenu() {
    if (!el) build();
    if (open) return;
    open = true;
    clearTimeout(closeT);
    sel = Math.max(0, PAGES.findIndex((p) => p.go === state.view));
    layout();
    el.classList.remove('closing');
    el.classList.add('show');
    el.style.pointerEvents = 'auto';
  }
  function close(instant) {
    if (!el || !open) return;
    open = false;
    el.style.pointerEvents = 'none'; // page underneath is usable right away
    if (instant) { clearTimeout(closeT); el.classList.remove('show', 'closing'); return; }
    el.classList.remove('show');
    el.classList.add('closing');
    closeT = setTimeout(() => el.classList.remove('closing'), 160);
  }
  function choose() {
    const p = PAGES[sel];
    close();
    if (state.view !== p.go) go(p.go);
  }

  const typing = (t) => t && (t.closest('input, textarea, select, [contenteditable]'));
  document.addEventListener('keydown', (e) => {
    if (!$('#lock').hidden || $('#shell').hidden) return;
    if (open) {
      if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') { e.preventDefault(); move(1); }
      else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') { e.preventDefault(); move(-1); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(); }
      else if (e.key === 'Escape' || e.key === 'q' || e.key === 'Q') { e.preventDefault(); close(); }
      return;
    }
    if ((e.key === 'q' || e.key === 'Q') && !e.ctrlKey && !e.altKey && !e.metaKey && !typing(e.target) && !document.getElementById('wModal')) {
      e.preventDefault(); openMenu();
    }
  });

  window.qmenuOpen = openMenu;
  window.qmenuClose = close;
})();
