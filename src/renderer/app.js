'use strict';
/* global warden, icon, hydrateIcons */

const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtMem = (b) => (b ? (b / 1048576).toFixed(b > 1073741824 ? 0 : 1) + ' MB' : '—');
const timeStr = (d) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const state = {
  view: 'wallet',
  settings: null,
  sys: null,
  procs: [],
  lastScan: null,
  scanning: false,
  scanType: 'quick',
  procFilter: 'all',
  procQuery: '',
  expanded: null,
  events: [],
  modules: {
    proc: true, hidden: true, inject: true, stealer: true, network: true, persist: true, tamper: true, yara: true,
  },
};

// ===========================================================================
// Toasts & events
// ===========================================================================
// Notifications: top centre, blurred glass, an icon badge that fits the message.
// kind: 'ok' | 'bad' | 'in' (money received). opts.html replaces the text with
// ready-made markup, opts.icon the badge glyph, opts.ms the time on screen.
const TOAST_ICONS = [[/copied/i, 'copy'], [/pin/i, 'key'], [/lock/i, 'lock'], [/hidden|visible/i, 'eyeOff'], [/sent|sending/i, 'send'], [/refresh/i, 'refresh']];
const toastQ = [];                  // front first
let toastTimer = null, toastHover = false;
function layoutToasts() {
  let y = 0;
  toastQ.forEach((t, i) => {
    const el = t.el, k = Math.min(i, 3);
    el.style.zIndex = String(50 - i);
    el.classList.toggle('back', i > 0 && !toastHover);
    if (toastHover) { el.style.transform = `translateY(${y}px)`; el.style.opacity = '1'; y += el.offsetHeight + 8; }
    else { el.style.transform = `translateY(${k * 10}px) scale(${1 - k * 0.07})`; el.style.opacity = i > 2 ? '0' : String(1 - i * 0.2); }
  });
}
function runToasts() {
  clearTimeout(toastTimer);
  if (!toastQ.length || toastHover) return;
  toastTimer = setTimeout(() => dropToast(toastQ[0]), toastQ.length > 3 ? Math.min(toastQ[0].ms, 2600) : toastQ[0].ms);
}
function dropToast(t, quiet) {
  const i = toastQ.indexOf(t); if (i < 0) return;
  toastQ.splice(i, 1);
  const el = t.el;
  if (quiet) el.remove();
  else { el.classList.add('out'); el.style.transform = `translateY(-22px) scale(.9)`; el.style.opacity = '0'; setTimeout(() => el.remove(), 420); }
  layoutToasts();
  if (i === 0) runToasts();
}
function toast(msg, kind = 'ok', opts = {}) {
  const box = $('#toasts');
  if (!box.dataset.pile) {
    box.dataset.pile = '1';
    box.addEventListener('mouseenter', () => { toastHover = true; clearTimeout(toastTimer); layoutToasts(); });
    box.addEventListener('mouseleave', () => { toastHover = false; layoutToasts(); runToasts(); });
  }
  const key = kind + '|' + (opts.html || msg);
  const same = toastQ.find((t) => t.key === key);
  if (same && same === toastQ[0]) { same.el.classList.remove('again'); void same.el.offsetWidth; same.el.classList.add('again'); runToasts(); return; }   // same notice again: nudge it, don't stack
  if (same) dropToast(same, true);
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.dataset.key = key;
  let ic = opts.icon;
  if (!ic) {
    if (kind === 'bad') ic = icon('alert');
    else { const hit = TOAST_ICONS.find(([re]) => re.test(msg)); ic = icon(hit ? hit[1] : 'check'); }
  }
  el.innerHTML = `<span class="t-badge">${ic}</span><div class="t-body">${opts.html || `<span class="t-msg">${esc(msg)}</span>`}</div>`;
  const first = !toastQ.length;
  el.style.opacity = '0';
  el.style.transform = first ? 'translateY(-26px) scale(.9)' : `translateY(${Math.min(toastQ.length, 3) * 10 + 14}px) scale(.8)`;   // the first drops in; later ones slide in behind
  box.appendChild(el);
  const t = { el, key, ms: opts.ms || 5000 };
  toastQ.push(t);
  while (toastQ.length > 6) dropToast(toastQ[1], true);
  el.onclick = () => dropToast(t);
  void el.offsetWidth;
  layoutToasts();
  if (first) runToasts();
}
function logEvent(kind, title, sub) {
  state.events.unshift({ kind, title, sub, at: new Date() });
  state.events = state.events.slice(0, 50);
  if (state.view === 'dashboard') renderView();
}

// ===========================================================================
// Lock screen
// ===========================================================================
const lockState = { mode: 'unlock', buf: '', first: '', timer: null };
const MAX_PIN = 8;

function renderKeypad() {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'back', '0', 'go'];
  $('#keypad').innerHTML = keys.map((k) => {
    if (k === 'back') return `<button class="key fn" data-k="back" title="Backspace">${icon('backspace')}</button>`;
    if (k === 'go') return `<button class="key go" data-k="go" title="Enter">${icon('chevron')}</button>`;
    return `<button class="key" data-k="${k}">${k}</button>`;
  }).join('');
}
function renderDots() {
  // update dots in place so only the one that changed animates
  const box = $('#pinDots'), len = lockState.buf.length;
  const n = Math.min(Math.max(4, len), MAX_PIN);
  while (box.children.length < n) { const s = document.createElement('span'); if (box.children.length >= 4) s.className = 'extra'; box.append(s); }
  while (box.children.length > n) box.lastElementChild.remove();
  [...box.children].forEach((s, i) => {
    const on = i < len;
    if (on && !s.classList.contains('on')) { s.classList.remove('off'); s.classList.add('on'); }
    else if (!on && s.classList.contains('on')) { s.classList.remove('on'); s.classList.add('off'); }
  });
}
function setLockText(title, sub, msg = '', ok = false) {
  $('#lockTitle').textContent = title;
  $('#lockSub').textContent = sub;
  const m = $('#lockMsg');
  m.textContent = msg;
  m.classList.toggle('ok', ok);
}
function shake() {
  const c = $('#lockCard');
  c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake');
}
function slideLock() {
  const c = $('#lockCard');
  c.classList.remove('slide'); void c.offsetWidth; c.classList.add('slide');
}

async function showLock(reason) {
  closeMenu();
  if (window.walletStop) walletStop();
  if (window.closeModal) closeModal();
  if (window.qmenuClose) qmenuClose(true);
  $('#shell').hidden = true;
  $('#menu').hidden = true;
  $('#lock').hidden = false;
  lockState.buf = ''; lockState.first = '';
  const st = await warden.auth.status();
  if (!st.hasPin) {
    lockState.mode = 'setup';
    setLockText('Create your PIN', 'Choose a 4–8 digit PIN to protect the app', '', true);
  } else {
    lockState.mode = 'unlock';
    const why = reason === 'idle' ? 'Locked after inactivity' : '';
    setLockText('Great Architect of the Universe', 'Enter your PIN to continue', why, true);
    if (st.lockedUntil > Date.now()) startLockout(st.lockedUntil);
  }
  renderDots(); slideLock();
}

function startLockout(until) {
  clearInterval(lockState.timer);
  $('#keypad').classList.add('disabled');
  const tick = () => {
    const s = Math.ceil((until - Date.now()) / 1000);
    if (s <= 0) {
      clearInterval(lockState.timer);
      $('#keypad').classList.remove('disabled');
      setLockText('Great Architect of the Universe', 'Enter your PIN to continue', '', true);
      return;
    }
    setLockText('Too many attempts', 'Input is disabled for security', `Try again in ${s}s`);
  };
  tick();
  lockState.timer = setInterval(tick, 500);
}

async function submitPin() {
  const pin = lockState.buf;
  if (pin.length < 4) { shake(); setLockText($('#lockTitle').textContent, $('#lockSub').textContent, 'PIN must be at least 4 digits'); return; }

  if (lockState.mode === 'setup') {
    lockState.first = pin; lockState.buf = ''; lockState.mode = 'confirm';
    setLockText('Confirm your PIN', 'Enter the same PIN again', '', true);
    renderDots(); slideLock();
    return;
  }
  if (lockState.mode === 'confirm') {
    if (pin !== lockState.first) {
      lockState.mode = 'setup'; lockState.buf = ''; lockState.first = '';
      shake(); renderDots();
      setLockText('Create your PIN', 'Choose a 4–8 digit PIN to protect the app', "PINs didn't match — start again");
      return;
    }
    const r = await warden.auth.setup(pin);
    if (!r.ok) { shake(); setLockText('Create your PIN', '', r.error); return; }
    await enterApp(true);
    return;
  }
  const r = await warden.auth.unlock(pin);
  lockState.buf = ''; renderDots(); slideLock();
  if (r.ok) { await enterApp(false); return; }
  shake();
  if (r.error === 'locked_out' || (r.lockedUntil && r.lockedUntil > Date.now())) { startLockout(r.lockedUntil); return; }
  setLockText('Great Architect of the Universe', 'Enter your PIN to continue',
    r.remaining > 0 ? `Wrong PIN — ${r.remaining} attempt${r.remaining === 1 ? '' : 's'} left` : 'Wrong PIN');
}

function pressKey(k) {
  if ($('#lock').hidden || $('#keypad').classList.contains('disabled')) return;
  if (k === 'back') lockState.buf = lockState.buf.slice(0, -1);
  else if (k === 'go') { submitPin(); return; }
  else if (/^\d$/.test(k) && lockState.buf.length < MAX_PIN) lockState.buf += k;
  renderDots();
}

$('#keypad').addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (b) pressKey(b.dataset.k); });
document.addEventListener('keydown', (e) => {
  if ($('#lock').hidden) return;
  if (/^\d$/.test(e.key)) pressKey(e.key);
  else if (e.key === 'Backspace') pressKey('back');
  else if (e.key === 'Enter') pressKey('go');
  else if (e.key === 'Escape') { lockState.buf = ''; renderDots(); }
});

// ===========================================================================
// App shell
// ===========================================================================

// ---------- Navigation: plain dropdowns ----------
const AV_ITEMS = [
  { go: 'dashboard', icon: 'grid', name: 'Overview' },
  { go: 'scan', icon: 'scan', name: 'Scan' },
  { go: 'processes', icon: 'cpu', name: 'Processes' },
  { go: 'hidden', icon: 'ghost', name: 'Hidden apps' },
  { go: 'network', icon: 'globe', name: 'Network' },
  { go: 'persistence', icon: 'anchor', name: 'Persistence' },
  { go: 'quarantine', icon: 'box', name: 'Quarantine' },
];
// Nav entries the user can show (Settings > Navigation bar). Settings is
// always last and is a plain button: its page is one long scrolling list.
const NAV_DEFS = {
  wallet: { icon: 'wallet', label: 'Wallet', go: 'wallet' },
  settings: { icon: 'gear', label: 'Settings', go: 'settings' },
};
let openMenu = null, closeTimer = null, pixelField = null;

function renderMenus() {
  const dd = $('#ddAntivirus');
  if (dd) dd.innerHTML = AV_ITEMS.map((it) =>
    `<button class="dd-item" data-go="${it.go}">${icon(it.icon)}<span>${it.name}</span></button>`).join('');
}
function renderNav() {
  const keys = [...(state.settings?.navItems || ['wallet']).filter((k) => NAV_DEFS[k]), 'settings'];
  const chev = '<svg class="chev" viewBox="0 0 12 12"><path d="M2.5 4.5L6 8l3.5-3.5"/></svg>';
  $('#menu').innerHTML = '<div class="liquid" id="liquid"></div>' + keys.map((k) => {
    const d = NAV_DEFS[k];
    return `<div class="menu-item" data-menu="${k}">
      <button class="menu-btn" ${d.go ? `data-nav-go="${d.go}"` : 'aria-haspopup="true" aria-expanded="false"'}>
        <span class="mb-ic">${icon(d.icon)}</span><span class="mb-label">${d.label}</span>${d.dropdown ? chev : ''}
      </button>${d.dropdown ? '<div class="dropdown" id="ddAntivirus"></div>' : ''}
    </div>`;
  }).join('');
  renderMenus();
  document.querySelectorAll('.menu-item').forEach((m) => {
    m.addEventListener('mouseenter', () => openTo(m.dataset.menu));
    m.addEventListener('mouseleave', scheduleClose);
    const btn = m.querySelector('[data-nav-go]');
    if (btn) btn.addEventListener('click', () => go(btn.dataset.navGo));
    const dd = m.querySelector('.dropdown');
    if (dd) dd.addEventListener('click', (e) => { const g = e.target.closest('[data-go]'); if (g) go(g.dataset.go, g.dataset.sec); });
  });
}

function moveLiquid(item, fresh) {
  const liq = $('#liquid');
  if (fresh) liq.style.transition = 'none';
  liq.style.left = item.offsetLeft + 'px';
  liq.style.width = item.offsetWidth + 'px';
  if (fresh) {
    void liq.offsetWidth; liq.style.transition = '';
    liq.classList.remove('appear'); void liq.offsetWidth; liq.classList.add('appear'); // replay fade-in every time
  } else { liq.classList.add('squish'); setTimeout(() => liq.classList.remove('squish'), 180); }
  liq.classList.add('on');
}

function openTo(name) {
  clearTimeout(closeTimer);
  if (openMenu === name) return;
  moveLiquid($(`.menu-item[data-menu="${name}"]`), !openMenu);
  openMenu = name;
  document.querySelectorAll('.menu-item').forEach((m) => {
    const on = m.dataset.menu === name;
    m.classList.toggle('open', on);
    if (!m.querySelector('[data-nav-go]')) m.querySelector('.menu-btn').setAttribute('aria-expanded', on);
  });
}
function closeMenu() {
  clearTimeout(closeTimer);
  openMenu = null;
  $('#liquid').classList.remove('on', 'appear');
  document.querySelectorAll('.menu-item').forEach((m) => {
    m.classList.remove('open');
    if (!m.querySelector('[data-nav-go]')) m.querySelector('.menu-btn').setAttribute('aria-expanded', 'false');
  });
}
const scheduleClose = () => { clearTimeout(closeTimer); closeTimer = setTimeout(closeMenu, 150); };

document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-ext]');
  if (!a) return;
  e.preventDefault();
  warden.openExternal(a.href);
});
renderNav();
// Animation switches (Settings > Animations). Missing keys count as on.
const animOn = (k) => !state.settings || state.settings[k] !== false;
const NO_PX_KEY = 'ui.noPixels'; // remembered so the lock screen, shown before settings load, follows it too
function applyAnimSettings() {
  const want = state.settings ? animOn('animBackground') : localStorage.getItem(NO_PX_KEY) !== '1';
  if (state.settings) localStorage.setItem(NO_PX_KEY, want ? '0' : '1');
  if (!want && pixelField) { try { pixelField.destroy(); } catch (_) {} pixelField = null; }
  else if (want && !pixelField && window.mountPixels) pixelField = window.mountPixels($('#pixelStage')); // runs behind every screen
  if (state.settings && window.stickman) window.stickman.enable(state.settings.animStickman === true);
}
applyAnimSettings();

function go(view, section) {
  closeMenu();
  state.view = view; state.expanded = null;
  renderView();
  $('#content .view')?.classList.add('slide-in'); // horizontal slide on page change
  const c = $('#content');
  if (section) {
    const el = c.querySelector(`[data-section="${section}"]`);
    if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1300); }
  } else c.scrollTop = 0;
}

function renderTitleStatus() { /* title bar status pills removed */ }

async function enterApp(firstTime) {
  clearInterval(lockState.timer);
  $('#lock').hidden = true;
  $('#shell').hidden = false;
  $('#menu').hidden = false;
  const [s, sys] = await Promise.all([warden.settings.get(), warden.sys.info()]);
  state.settings = s.settings; state.sys = sys;
  renderTitleStatus();
  applyAnimSettings();
  renderNav();
  renderView();
  if (window.walletInit) walletInit();
  logEvent('ok', firstTime ? 'PIN created — app secured' : 'Unlocked', sys.host);
  if (firstTime) toast('PIN set. The app is now protected.');
  if (firstTime && window.walletWelcome) setTimeout(() => window.walletWelcome(), 900);   // create, import or skip
  checkForUpdate(false);
  if (!updTimer) updTimer = setInterval(() => checkForUpdate(false), 6 * 3600 * 1000);
}

// ---------- Updates (GitHub releases) ----------
let updState = null, updTimer = null;
async function checkForUpdate(manual) {
  if (!warden.update) return;
  let r; try { r = await warden.update.check(); } catch (e) { r = { ok: false, error: e.message }; }
  if (!r || !r.ok) { if (manual) toast((r && r.error) || 'Could not check for updates', 'bad'); return; }
  updState = r;
  if (r.available) showUpdateBar(); else if (manual) toast('You have the latest version');
}
function showUpdateBar() {
  if ($('#updBar') || !updState) return;
  const b = document.createElement('div');
  b.id = 'updBar'; b.className = 'upd-bar';
  b.innerHTML = `<span class="upd-dot"></span><span class="upd-txt">Version ${esc(updState.latest)} is available</span><button class="upd-go">Update</button><button class="upd-x" aria-label="Later">\u2715</button>`;
  document.body.appendChild(b);
  b.querySelector('.upd-x').onclick = () => b.remove();
  b.querySelector('.upd-go').onclick = async () => {
    const go = b.querySelector('.upd-go'); go.disabled = true;
    b.querySelector('.upd-txt').textContent = 'Downloading the installer\u2026';
    const r = await warden.update.install();
    if (!r.ok) { toast(r.error || 'Update failed', 'bad'); go.disabled = false; b.querySelector('.upd-txt').textContent = `Version ${updState.latest} is available`; }
    else b.querySelector('.upd-txt').textContent = 'Starting the installer\u2026';
  };
}


warden.auth.onLocked((reason) => showLock(reason));
document.querySelectorAll('[data-win]').forEach((b) => b.addEventListener('click', () => warden.win.control(b.dataset.win)));

// ===========================================================================
// Views
// ===========================================================================

function renderView() {
  const v = { wallet: () => window.vWallet(), settings: vSettings }[state.view] || (() => window.vWallet());
  $('#content').innerHTML = `<div class="view">${v()}</div>`;
  bindView();
  if (window.afterRender) window.afterRender(state.view);
}

// ---------- Settings ----------
function row(ic, title, sub, control, extra = '') {
  return `<div class="set-row"><div class="s-txt"><b>${title}${extra}</b><span>${sub}</span></div>${control}</div>`;
}
const navTog = (k) => `<button class="toggle ${(state.settings?.navItems || []).includes(k) ? 'on' : ''}" data-navtog="${k}" aria-label="${k}"></button>`;
const tog = (key) => `<button class="toggle ${state.settings?.[key] ? 'on' : ''}" data-set="${key}" aria-label="${key}"></button>`;

function vSettings() {
  const s = state.settings || {};
  const opts = [[0, 'Never'], [1, '1 minute'], [5, '5 minutes'], [15, '15 minutes'], [30, '30 minutes']];
  const group = (id, title, rows) => `<div class="set-group" data-section="${id}"><h3>${title}</h3><div class="set-list">${rows.join('')}</div></div>`;
  return `<div class="set-page">
  <div class="page-head"><div><h2>Settings</h2><p>Security, privacy and how the app looks</p></div></div>

  ${group('security', 'Security', [
    row('lock', 'Lock now', 'Lock the app right away. Your PIN is needed to get back in.', `<button class="btn set-btn" data-act="locknow">${icon('lock')}Lock</button>`),
    row('key', 'Change PIN', 'Enter your current PIN, then choose a new one.', `<button class="btn set-btn" data-act="changepin">${icon('key')}Change</button>`),
    row('lock', 'Lock when minimized', 'Ask for your PIN every time the app is restored.', tog('lockOnMinimize')),
    row('lock', 'Auto-lock after inactivity', 'Lock when your PC has been idle for this long.',
      `<select class="input" id="autoLock">${opts.map(([v, l]) => `<option value="${v}" ${s.autoLockMinutes === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`),
  ])}

  ${group('animations', 'Animations', [
    row('bolt', 'Pixel background', 'The drifting pixels behind every screen and popup.', tog('animBackground')),
    row('bolt', 'Receiving money', 'Bills fly out and drop into your balance when money arrives.', tog('animReceive')),
    row('bolt', 'Sending money', 'Bills fly out of your balance and burn up after you send.', tog('animSend')),
    row('bolt', 'Stickmen', 'Two pixel fighters who battle across the screen with guns and grenades. Tap one to make him jump, drag to throw him.', tog('animStickman')),
    row('bolt', 'Stickmen mood', 'Fight only, fight with a smoke break now and then, or no fighting at all: they just chill and smoke.',
      `<select class="input" id="stickMode">${[['fight', 'Fight only'], ['both', 'Smoke and fight'], ['chill', 'Always chill and smoke']].map(([v, l]) => `<option value="${v}" ${window.stickman && window.stickman.mode() === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`),
    row('bolt', 'Counting numbers', 'Balances roll up and down to their new value instead of jumping.', tog('animNumbers')),
  ])}

  ${group('privacy', 'Privacy &amp; stealth', [
    row('eyeOff', 'Hide from screen capture', 'The app shows as blank in screenshots, Snipping Tool, OBS and Discord/Teams/Zoom screen share. You still see it normally.', tog('captureProtection')),
    row('monitor', 'Hide from taskbar', 'Remove the taskbar button. Use Alt+Tab to get back to the app.', tog('hideFromTaskbar')),
    row('bolt', 'Always on top', 'Keep the app window above other windows.', tog('alwaysOnTop')),
  ])}

  ${group('about', 'About', [
    row('wallet', `Great Architect of the Universe ${esc(state.sys?.version || '')}`, `${esc(state.sys?.host || '')} · Windows ${esc(state.sys?.release || '')}`, `<button class="btn set-btn" data-act="checkupd">${icon('refresh')}Check for updates</button>`),
  ])}
  </div>`;
}

// ===========================================================================
// View event binding
// ===========================================================================
function bindView() {
  const c = $('#content');
  c.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));
  c.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', async () => {
    const a = b.dataset.act;
    if (a === 'locknow') { warden.auth.lock(); return; }
    if (a === 'changepin') { changePinFlow(); return; }
    if (a === 'checkupd') { b.disabled = true; await checkForUpdate(true); b.disabled = false; return; }
  }));

  // Settings
  c.querySelectorAll('[data-set]').forEach((b) => b.addEventListener('click', async () => {
    const key = b.dataset.set;
    const r = await warden.settings.set({ [key]: !state.settings[key] });
    if (r.ok) {
      state.settings = r.settings;
      b.classList.toggle('on', !!state.settings[key]); // flip in place so the pixels sweep
      renderTitleStatus();
      if (key.startsWith('anim')) applyAnimSettings();
      if (key === 'captureProtection') {
        toast(state.settings.captureProtection ? 'Hidden from screenshots & screen share' : 'Visible to screen capture again', state.settings.captureProtection ? 'ok' : 'bad');
        logEvent('info', 'Screen-capture protection ' + (state.settings.captureProtection ? 'enabled' : 'disabled'));
      }
    }
  }));
  c.querySelectorAll('[data-navtog]').forEach((b) => b.addEventListener('click', async () => {
    const k = b.dataset.navtog;
    const cur = state.settings.navItems || [];
    const next = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k];
    const r = await warden.settings.set({ navItems: next });
    if (r.ok) { state.settings = r.settings; b.classList.toggle('on', next.includes(k)); renderNav(); }
  }));
  const al = $('#autoLock');
  if (al) al.addEventListener('change', async () => {
    const r = await warden.settings.set({ autoLockMinutes: Number(al.value) });
    if (r.ok) { state.settings = r.settings; toast('Auto-lock updated'); }
  });
  const sm = $('#stickMode');
  if (sm) sm.addEventListener('change', () => { if (window.stickman) window.stickman.mode(sm.value); });
}

// ===========================================================================
hydrateIcons();
renderKeypad();
showLock();
