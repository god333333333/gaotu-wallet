'use strict';
/* global icon, coinSvg */
// Replaces native <select> menus with a styled dropdown in the app's look.
// The real <select> stays in the page (hidden) and keeps its value, so the
// rest of the code keeps using .value and 'change' as before.
// Optional per-<option> data: data-coin (logo symbol), data-badge (network
// logo symbol), data-icon (app icon name), data-sub (second line),
// data-right (text on the right, e.g. a balance), data-logo (remote logo, loaded
// through the app; the text's first letter shows until it arrives), data-right-coin /
// data-right-logo (small coin after the right text), data-right-sub (second line on
// the right), data-tone (up | down: colours the right side).
(() => {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CHEV = '<svg class="fs-chev" viewBox="0 0 12 12"><path d="M2.5 4.5L6 8l3.5-3.5"/></svg>';
  let open = null; // { sel, btn, list, idx }

  function iconOf(o, size) {
    if (!o) return '';
    const d = o.dataset;
    if (d.coin && window.coinSvg) {
      const badge = d.badge && d.badge !== d.coin ? `<span class="fs-badge">${coinSvg(d.badge, Math.round(size * 0.45))}</span>` : '';
      return `<span class="fs-ic coin" style="width:${size}px;height:${size}px">${coinSvg(d.coin, size)}${badge}</span>`;
    }
    if (d.logo != null && window.swLogo) return `<span class="fs-ic logo">${window.swLogo(d.logo, o.textContent, size)}</span>`;
    if (d.icon && window.icon) return `<span class="fs-ic app">${icon(d.icon)}</span>`;
    return '';
  }
  function optHtml(o, size) {
    if (!o) return '';
    const d = o.dataset;
    return `${iconOf(o, size)}<span class="fs-txt"><b>${esc(o.textContent)}</b>${d.sub ? `<span>${esc(d.sub)}</span>` : ''}</span>` +
      (d.right ? `<span class="fs-right ${d.tone === 'up' || d.tone === 'down' ? d.tone : ''} ${d.rightSub ? 'two' : ''}"><span class="fs-amt">${esc(d.right)}${
        d.rightCoin && window.coinSvg ? coinSvg(d.rightCoin, 16) : d.rightLogo != null && window.swLogo ? window.swLogo(d.rightLogo, d.rightName || '?', 16) : ''}</span>${d.rightSub ? `<em>${esc(d.rightSub)}</em>` : ''}</span>` : '');
  }

  function enhance(sel) {
    if (sel.dataset.fancy) return;
    sel.dataset.fancy = '1';
    sel.classList.add('fs-native');
    sel.tabIndex = -1;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'fs-btn' + (sel.classList.contains('w-select') ? ' compact' : '');
    if (sel.id) btn.dataset.for = sel.id;
    sel.after(btn);
    const paint = () => { btn.innerHTML = optHtml(sel.selectedOptions[0], btn.classList.contains('compact') ? 20 : 26, true) + CHEV; };
    paint();
    if (window.swLoadLogos) window.swLoadLogos(btn);
    sel.addEventListener('change', () => { paint(); if (window.swLoadLogos) window.swLoadLogos(btn); });
    // toggle on mousedown + stopPropagation so the global "close on mousedown" can't race a reopen
    btn.addEventListener('mousedown', (e) => { e.stopPropagation(); if (open && open.sel === sel) close(); else show(sel, btn); });
    btn.addEventListener('keydown', (e) => {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key) && !open) { e.preventDefault(); show(sel, btn); }
    });
  }

  function show(sel, btn) {
    close();
    const list = document.createElement('div');
    list.className = 'fs-list fs-blue'; // blue accents on every dropdown (same as the send popup)
    list.setAttribute('role', 'listbox');
    const opts = [...sel.options];
    list.innerHTML = opts.map((o, i) => `<div class="fs-opt ${o.selected ? 'sel' : ''}" role="option" data-i="${i}">${optHtml(o, 28, false)}<span class="fs-check">${o.selected && window.icon ? icon('check') : ''}</span></div>`).join('');
    document.body.appendChild(list);
    if (window.swLoadLogos) window.swLoadLogos(list);
    // place under the button, or above it when there is no room below
    const r = btn.getBoundingClientRect();
    const w = Math.max(r.width, 230);
    list.style.minWidth = w + 'px';
    const h = Math.min(list.scrollHeight, 340);
    const below = innerHeight - r.bottom - 12;
    const top = below >= h || below > r.top ? r.bottom + 6 : r.top - 6 - h;
    list.style.top = Math.max(8, top) + 'px';
    list.style.left = Math.min(innerWidth - w - 8, Math.max(8, r.left)) + 'px';
    list.style.maxHeight = (below >= h || below > r.top ? Math.min(340, below) : Math.min(340, r.top - 14)) + 'px';
    if (top < r.top) list.classList.add('up');
    btn.classList.add('open');
    open = { sel, btn, list, idx: sel.selectedIndex };
    hover(open.idx, true);
    list.addEventListener('mousedown', (e) => e.stopPropagation());
    list.addEventListener('mousemove', (e) => { const o = e.target.closest('.fs-opt'); if (o) hover(Number(o.dataset.i)); });
    list.addEventListener('click', (e) => { const o = e.target.closest('.fs-opt'); if (o) pick(Number(o.dataset.i)); });
  }
  function hover(i, scroll) {
    if (!open) return;
    const n = open.sel.options.length;
    open.idx = Math.max(0, Math.min(n - 1, i));
    open.list.querySelectorAll('.fs-opt').forEach((el, k) => el.classList.toggle('hot', k === open.idx));
    if (scroll) open.list.children[open.idx]?.scrollIntoView({ block: 'nearest' });
  }
  function pick(i) {
    if (!open) return;
    const { sel, btn } = open;
    close();
    if (sel.selectedIndex !== i) {
      sel.selectedIndex = i;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (btn.isConnected) btn.focus({ preventScroll: true });
  }
  function close() {
    if (!open) return;
    const { list, btn } = open;
    open = null;
    btn.classList.remove('open');
    list.classList.add('out');
    setTimeout(() => list.remove(), 140);
  }

  // keys go to the open list first (so Esc doesn't also close the popup and Q doesn't open the switcher)
  addEventListener('keydown', (e) => {
    if (!open) return;
    if (e.key === 'ArrowDown') hover(open.idx + 1, true);
    else if (e.key === 'ArrowUp') hover(open.idx - 1, true);
    else if (e.key === 'Enter' || e.key === ' ') pick(open.idx);
    else if (e.key === 'Escape' || e.key === 'Tab') close();
    else return;
    e.preventDefault(); e.stopImmediatePropagation();
  }, true);
  addEventListener('mousedown', () => close()); // click anywhere outside a select button closes it
  addEventListener('resize', () => close());
  addEventListener('scroll', (e) => { if (open && !open.list.contains(e.target)) close(); }, true);
  addEventListener('blur', () => close());

  const scan = () => {
    document.querySelectorAll('select.input, select.w-select').forEach(enhance);
    if (open && !open.sel.isConnected) close();
  };
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
  scan();
})();
