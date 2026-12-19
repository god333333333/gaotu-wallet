'use strict';
/* global warden, icon, $, esc, toast, state, renderView */
// Wallet screen: balance, tokens, history, accounts, send / receive, add token.
// All chain work and signing happens in the main process; this file only
// renders and asks for quotes / signatures by id.

let walletState = {
  loaded: false, info: null, balances: {}, prices: {}, errors: {}, history: null, histErrors: {},
  tab: 'tokens', showAll: false, hideZero: false, refreshing: false, lastTotal: null, pendingBursts: [],
};
let walletTimer = null, priceTimer = null;

// ---------- formatting ----------
function units(raw, dec) {
  let n = BigInt(raw || 0); const neg = n < 0n; if (neg) n = -n;
  const s = n.toString().padStart(dec + 1, '0');
  const i = s.slice(0, s.length - dec), f = s.slice(s.length - dec).replace(/0+$/, '');
  return (neg ? '-' : '') + i + (f ? '.' + f : '');
}
const unitsNum = (raw, dec) => Number(units(raw, dec));
function fmtAmt(x) {
  if (!x) return '0';
  const a = Math.abs(x);
  const d = a >= 1000 ? 2 : a >= 1 ? 4 : a >= 0.0001 ? 6 : 8;
  return x.toLocaleString('en-US', { maximumFractionDigits: d });
}
const fmtUsd = (x) => '$' + (x || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtPrice = (x) => (x == null ? '—' : '$' + x.toLocaleString('en-US', { minimumFractionDigits: x < 1 ? 4 : 2, maximumFractionDigits: x < 1 ? 4 : 2 }));
const short = (a) => (a && a.length > 14 ? a.slice(0, 6) + '…' + a.slice(-4) : a || '');

// ---------- coin icons (local SVG logos from coins.js) ----------
function coinIcon(t, size = 36) {
  const nativeSym = walletState.info?.chains[t.chain]?.native;
  const badge = t.symbol !== nativeSym && nativeSym ? `<span class="coin-badge">${coinSvg(nativeSym, Math.round(size * 0.42))}</span>` : '';
  return `<span class="coin" style="width:${size}px;height:${size}px">${coinSvg(t.symbol, size)}${badge}</span>`;
}

// ---------- data ----------
const W = (m, a) => warden.wallet(m, a);
const tokById = (id) => walletState.info?.tokens.find((t) => t.id === id);
const activeAcct = () => {
  const i = walletState.info; if (!i) return null;
  const w = i.wallets.find((x) => x.id === i.active.wallet);
  return { wallet: w, account: w?.accounts.find((a) => a.index === i.active.account) };
};
const addrOf = (chain) => {
  const a = activeAcct()?.account?.addresses || {};
  return a[{ btc: 'btc', eth: 'evm', bsc: 'evm', sol: 'sol', tron: 'tron', ton: 'ton', xmr: 'xmr' }[chain]];
};
function usdOf(id) {
  const t = tokById(id), p = walletState.prices[id]?.usd;
  if (!t || p == null) return 0;
  return unitsNum(walletState.balances[id] || 0, t.decimals) * p;
}
const totalUsd = () => (walletState.info?.tokens || []).reduce((s, t) => s + usdOf(t.id), 0);

let initing = null;
function walletInit() {
  if (!initing) initing = doWalletInit().finally(() => { initing = null; });
  return initing;
}
async function doWalletInit() {
  const r = await W('state');
  if (!r.ok) { toast(r.error || 'Wallet unavailable', 'bad'); return; }
  walletState.info = r; walletState.loaded = true;
  if (state.view === 'wallet') renderView();
  refreshPrices(); refreshBalances(true);
  clearInterval(walletTimer); clearInterval(priceTimer);
  walletTimer = setInterval(() => refreshBalances(false), 30_000);
  priceTimer = setInterval(refreshPrices, 60_000);
  // When the Monero address finishes deriving in the background, refetch state.
  if (!walletState.subbed && window.warden?.onWalletChanged) {
    walletState.subbed = true;
    warden.onWalletChanged(async () => {
      const s = await W('state');
      if (s.ok) { walletState.info = s; if (state.view === 'wallet') paintWallet(); }
    });
  }
}
function walletStop() { clearInterval(walletTimer); clearInterval(priceTimer); }

async function refreshPrices() {
  const r = await W('prices');
  if (r.ok) { walletState.prices = r.prices; if (state.view === 'wallet') paintWallet(); }
}

// Money that was just sent comes off the shown balance straight away, before the network has
// caught up. Each send is remembered here until the network's own balance drops (it landed),
// the transaction fails, or half an hour passes.
const HOLD_MS = 30 * 60_000;
walletState.outHolds = walletState.outHolds || [];
const acctKeyNow = () => walletState.info.active.wallet + ':' + walletState.info.active.account;
function decToRaw(str, decimals) {
  const m = /^(\d*)(?:\.(\d*))?$/.exec(String(str).trim()); if (!m) return 0n;
  return BigInt((m[1] || '0') + (m[2] || '').padEnd(decimals, '0').slice(0, decimals));
}
function holdOut(tokenId, amount, hash) {
  const t = tokById(tokenId); if (!t || walletState.balances[tokenId] == null) return;
  const raw = decToRaw(amount, t.decimals); if (raw <= 0n) return;
  const acct = acctKeyNow(), cur = BigInt(walletState.balances[tokenId]);
  const held = walletState.outHolds.filter((h) => h.acct === acct && h.id === tokenId).reduce((a, h) => a + BigInt(h.raw), 0n);
  walletState.outHolds.push({ acct, id: tokenId, raw: raw.toString(), base: (cur + held).toString(), time: Date.now(), hash });
  walletState.balances = { ...walletState.balances, [tokenId]: (cur > raw ? cur - raw : 0n).toString() };
}
function applyOutHolds(bals, acct) {                   // bals: fresh balances from the network, adjusted in place
  const now = Date.now(), keep = [], orig = {};
  for (const h of walletState.outHolds) {
    if (now - h.time > HOLD_MS) continue;
    if (h.acct !== acct || bals[h.id] == null) { keep.push(h); continue; }
    if (orig[h.id] == null) orig[h.id] = BigInt(bals[h.id]);
    if (orig[h.id] < BigInt(h.base)) continue;         // the network has taken it off: nothing left to hold
    const left = BigInt(bals[h.id]) - BigInt(h.raw); bals[h.id] = (left > 0n ? left : 0n).toString(); keep.push(h);
  }
  walletState.outHolds = keep;
}

// first = baseline load (no deposit animation for what is already there)
async function refreshBalances(first) {
  if (walletState.refreshing) return;
  walletState.refreshing = true;
  if (state.view === 'wallet') $('#wRefresh')?.classList.add('spin');
  const acctKey = walletState.info.active.wallet + ':' + walletState.info.active.account;
  const r = await W('balances');
  walletState.refreshing = false;
  $('#wRefresh')?.classList.remove('spin');
  if (!r.ok) return;
  const stillSame = acctKey === walletState.info.active.wallet + ':' + walletState.info.active.account;
  if (!stillSame) return;
  const prev = walletState.balances;
  applyOutHolds(r.balances, acctKey);
  walletState.errors = r.errors || {};
  // a failed chain keeps its last known balances instead of flashing to 0
  const merged = { ...prev, ...r.balances };
  if (!first && walletState.baselineFor === acctKey) {
    let moved = false;
    for (const [id, raw] of Object.entries(r.balances)) {
      const before = BigInt(prev[id] ?? raw);
      const diff = BigInt(raw) - before;
      if (diff !== 0n && !moved) { moved = true; setTimeout(historyChanged, 400); }   // after logIncoming below has been recorded
      if (diff > 0n) {
        const t = tokById(id);
        if (!t) continue;
        const amt = unitsNum(diff, t.decimals);
        const usd = amt * (walletState.prices[id]?.usd || 0);
        if (t.chain === 'bsc') W('logIncoming', { tokenId: id, amountRaw: diff.toString() });
        onIncomingFunds(id, amt, usd);
      }
    }
  }
  walletState.baselineFor = acctKey;
  walletState.balances = merged;
  if (state.view === 'wallet') paintWallet();
}

// Activity is cached, so anything that moves money has to refresh it: quietly (no flash),
// now and again a little later because the explorers lag behind the balance.
let histTimer = null;
async function reloadHistory() {
  const key = walletState.info.active.wallet + ':' + walletState.info.active.account;
  const r = await W('history').catch(() => null);
  if (!r || !r.ok || key !== walletState.info.active.wallet + ':' + walletState.info.active.account) return;
  walletState.history = r.items; walletState.histErrors = r.errors || {};
  const failed = new Set(r.items.filter((x) => x.status === 'failed').map((x) => x.hash));
  if (walletState.outHolds.some((h) => failed.has(h.hash))) { walletState.outHolds = walletState.outHolds.filter((h) => !failed.has(h.hash)); refreshBalances(false); }   // it never went: the money comes back
  if (state.view === 'wallet' && (walletState.tab === 'history' || walletState.detail) && !$('#wModal')) paintWallet();
}
function historyChanged() {
  reloadHistory();
  clearTimeout(histTimer); histTimer = setTimeout(() => { reloadHistory(); histTimer = setTimeout(reloadHistory, 45_000); }, 15_000);
}
async function loadHistory() {
  walletState.history = null;
  if (state.view === 'wallet') paintWallet();
  const r = await W('history');
  walletState.history = r.ok ? r.items : [];
  walletState.histErrors = r.errors || {};
  if (state.view === 'wallet') paintWallet();
}

// ---------- incoming funds ----------
function onIncomingFunds(tokenId, amount, usd) {
  const t = tokById(tokenId);
  toast(`Received ${fmtAmt(amount)} ${t ? t.symbol : ''}`, 'in', {
    icon: icon('receive'), ms: 5200,
    html: `<span class="t-sub">You received</span><span class="t-main">+${esc(fmtAmt(amount))}${t ? `<span class="t-coin">${coinSvg(t.symbol, 18)}</span>${esc(t.symbol)}` : ''}${usd ? `<i>${esc(fmtUsd(usd))}</i>` : ''}</span>`,
  });
  // Hold this deposit back from the displayed total: the receive burst releases it
  // note by note as the bills land in the balance (see cashBurst / releaseTotal).
  const held = usd > 0 ? usd : 0;
  if (window.stickman) window.stickman.cheer();
  if (!animOn('animReceive')) { if (walletState.history != null) setTimeout(loadHistory, 4000); return; } // animation off: the total just updates
  walletState.rollHold = (walletState.rollHold || 0) + held;
  if (state.view === 'wallet' && $('#wBalance') && !document.hidden) cashBurst(usd || amount, 'in', held);
  else walletState.pendingBursts.push({ usd: usd || amount, held });
  if (walletState.history != null) setTimeout(loadHistory, 4000);
}

// Money burst. Detailed pixel US dollar bills ($1/$10/$20/$50/$100), each with its
// own palette, portrait and layout like the real notes, fly out of the balance,
// flutter and fall, then catch fire: a ragged burn front (hot edge, char behind it,
// flames, embers, smoke) spreads from random ignition points and eats the whole
// note. The denominations shown add up to the amount received (so $9 → nine $1
// bills); above $100 it's a random spread of bills.
const BILL_W = 68, BILL_H = 29;
const BILL_NUM = { // 3x5 corner digits
  0: ['111', '101', '101', '101', '111'], 1: ['.1.', '11.', '.1.', '.1.', '111'],
  2: ['111', '..1', '111', '1..', '111'], 5: ['111', '1..', '111', '..1', '111'],
};
const BILL_BIG = { // 5x7 bold numerals for the large denomination
  0: ['.111.', '11.11', '11.11', '11.11', '11.11', '11.11', '.111.'],
  1: ['..11.', '.111.', '..11.', '..11.', '..11.', '..11.', '.1111'],
  2: ['.111.', '11.11', '...11', '..11.', '.11..', '11...', '11111'],
  5: ['11111', '11...', '1111.', '...11', '...11', '11.11', '.111.'],
};
// Portrait busts, 19 wide. K outline, H/h hair, S/s skin, D/d coat, W linen.
const BILL_FACE = {
  1: [ // Washington: powdered wig rolled wide at the ears
    '......KKKKKKK......', '....KKhhhhhhhKK....', '...KhhhhhhhhhhhK...', '..KhhhSSSSSSShhhK..',
    '..KhhSSSSSSSSShhK..', '.KhhhSSSSSSSSShhhK.', '.KhHSsKKSSSKKsSHhK.', '.KhHSSSSSsSSSSSHhK.',
    'KhhHSSSSSsSSSSSHhhK', 'KhhhHSSSssSSSSHhhhK', 'KhhhHSSSSSSSSSHhhhK', '.KhhHSSsKKKsSSHhhK.',
    '..KhHsSSSSSSSsHhK..', '...KKssSSSSSssKK...', '.....KWsssssWK.....', '...DDWWWWWWWWWDD...',
    '.DDDDDWWWWWWWDDDDD.', 'DDDDDDdWWWWWdDDDDDD', 'DDDDDDDdWWWdDDDDDDD', 'DDDDDDDDdWdDDDDDDDD',
  ],
  10: [ // Hamilton: dark hair swept back off a high forehead, narrow face
    '.......KKKKKK......', '.....KKHHHHHHKK....', '....KHHHHHHHHHHK...', '...KHHHHhhhHHHHHK..',
    '...KHHSSSSSSSHHHK..', '...KHSSSSSSSSSHHK..', '...KHSKKSSSKKSSHK..', '...KHSSSSsSSSSSHK..',
    '...KHSSSSsSSSSSHHK.', '....KSSSssSSSSsHHK.', '....KSSSSSSSSSsHK..', '....KsSSKKKSSsKK...',
    '.....KsSSSSSsK.....', '......KssSssK......', '.....DKWWWWWKD.....', '....DDDWWWWWDDD....',
    '..DDDDDDWWWDDDDDD..', '.DDDDDdDDWDDdDDDDD.', 'DDDDDDdDDDDDdDDDDDD', 'DDDDDDdDDDDDdDDDDDD',
    'DDDDDDdDDDDDdDDDDDD', 'DDDDDDdDDDDDdDDDDDD',
  ],
  20: [ // Jackson: tall wild shock of hair, heavy brows, long face
    '....KKKKKKKKKK.....', '...KhhhhHhhhhhKK...', '..KhhHhhhhhHhhhhK..', '.KhhhhhHhhhhhhHhhK.',
    '.KhHhhhhhhhhhhhhhK.', '.KhhhhSSSSSSShhhhK.', '.KhhhSSSSSSSSShhhK.', '.KhhhKKKSSSKKKhhhK.',
    '..KhhSsKSSSKsShhK..', '..KhhSSSSsSSSShhK..', '...KhSSSSsSSSShK...', '...KhsSSssSSSshK...',
    '....KsSKKKKSSsK....', '....KsSSSSSSSsK....', '.....KssSSSssK.....', '....DDKWWWWWKDD....',
    '..DDDDDDWWWDDDDDD..', '.DDDDDDDdWdDDDDDDD.', 'DDDDdDDDDdDDDDdDDDD', 'DDDDdDDDDDDDDDdDDDD',
    'DDDDdDDDDDDDDDdDDDD', 'DDDDdDDDDDDDDDdDDDD',
  ],
  50: [ // Grant: cropped hair, full beard, bow tie
    '......KKKKKKK......', '....KKHHHHHHHKK....', '...KHHHHHHHHHHHK...', '...KHHHSSSSSHHHK...',
    '..KHHSSSSSSSSSHHK..', '..KHSSSSSSSSSSSHK..', '..KHSKKKSSSKKKSHK..', '..KHSsKSSSSSKsSHK..',
    '..KHSSSSSsSSSSSHK..', '..KHHSSSSsSSSSHHK..', '..KHHHSSsssSSHHHK..', '..KHHHHHHHHHHHHHK..',
    '..KHHHHHsKsHHHHHK..', '...KHHHHHHHHHHHK...', '....KHHHHHHHHHK....', '....DKKHHHHHKKD....',
    '..DDDDWWKKKWWDDDD..', '.DDDDDDWWKWWDDDDDD.', 'DDDDDdDDDWDDDdDDDDD', 'DDDDDdDDDDDDDdDDDDD',
    'DDDDDdDDDDDDDdDDDDD', 'DDDDDdDDDDDDDdDDDDD',
  ],
  100: [ // Franklin: bald dome, long hair falling to the shoulders, round face
    '.......KKKKK.......', '.....KKSSSSSKK.....', '....KSSSSSSSSSK....', '...KSSSSSSSSSSSK...',
    '..KHSSSSSSSSSSSHK..', '..KHSSSSSSSSSSSHK..', '.KHHSKKKSSSKKKSHHK.', '.KHHSsKSSSSSKsSHHK.',
    '.KHHSSSSSsSSSSSHHK.', 'KHHHSSSSSsSSSSSHHHK', 'KHHHSSSSsssSSSSHHHK', 'KHHHsSSSSSSSSSsHHHK',
    'KHHHsSSKKKKKSSsHHHK', 'KHHHHsSSSSSSSsHHHHK', 'KHHHHHssSSSssHHHHHK', '.KHHHKKsssssKKHHHK.',
    '.KHHDDDWWWWWDDDHHK.', '.DDDDDdDWWWDdDDDDD.', 'DDDDDDdDDWDDdDDDDDD', 'DDDDDDdDDDDDdDDDDDD',
    'DDDDDDdDDDDDdDDDDDD', 'DDDDDDdDDDDDdDDDDDD',
  ],
};
const BILL_BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

// Paint one denomination into a BILL_W x BILL_H RGBA buffer.
function paintBill(denom) {
  const px = new Uint8ClampedArray(BILL_W * BILL_H * 4);
  const set = (x, y, c) => {
    if (x < 0 || y < 0 || x >= BILL_W || y >= BILL_H) return;
    const i = (y * BILL_W + x) * 4; px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = 255;
  };
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const rect = (x, y, w, h, c) => { for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) set(i, j, c); };
  const box = (x, y, w, h, c) => { rect(x, y, w, 1, c); rect(x, y + h - 1, w, 1, c); rect(x, y, 1, h, c); rect(x + w - 1, y, 1, h, c); };
  const disc = (cx, cy, rx, ry, c, hole = -1) => {
    for (let j = 0; j < BILL_H; j++) for (let i = 0; i < BILL_W; i++) {
      const dx = (i - cx) / rx, dy = (j - cy) / ry, d = dx * dx + dy * dy;
      if (d <= 1 && d > hole) set(i, j, c);
    }
  };
  const dith = (c, f) => { // ordered-dither tint, f(x,y) → 0..1 coverage
    for (let j = 0; j < BILL_H; j++) for (let i = 0; i < BILL_W; i++) if (f(i, j) > (BILL_BAYER[(j & 3) * 4 + (i & 3)] + 0.5) / 16) set(i, j, c);
  };
  const art = (rows, x, y, map, ok) => rows.forEach((row, j) => {
    for (let i = 0; i < row.length; i++) { const c = map[row[i]]; if (c && (!ok || ok(x + i, y + j))) set(x + i, y + j, c); }
  });
  const num = (s, x, y, c, font = BILL_NUM, sh) => {
    for (const ch of String(s)) { const f = font[ch]; if (sh) art(f, x + 1, y + 1, { 1: sh }); art(f, x, y, { 1: c }); x += f[0].length + 1; }
  };
  const words = (x, y, len, c) => { // engraved microtext: short runs with gaps
    const runs = [3, 2, 4, 1, 3, 2]; let k = (x + y) % runs.length, i = x;
    while (i < x + len) { const n = Math.min(runs[k++ % runs.length], x + len - i); rect(i, y, n, 1, c); i += n + 1; }
  };
  const glow = (cx, cy, rx, ry, k = 1) => (x, y) => { const dx = (x - cx) / rx, dy = (y - cy) / ry; return (1 - Math.sqrt(dx * dx + dy * dy)) * k; };
  const face = (x, y, m, ok) => art(BILL_FACE[denom], x, y, m, ok);
  const seal = (cx, cy, r, c, lite) => { // serrated Treasury seal
    disc(cx, cy, r, r, c);
    for (let a = 0; a < 8; a++) set(Math.round(cx + Math.cos(a * Math.PI / 4 + 0.4) * (r + 0.6)), Math.round(cy + Math.sin(a * Math.PI / 4 + 0.4) * (r + 0.6)), c);
    disc(cx, cy, r - 1.4, r - 1.4, lite, 0.35);
    rect(Math.floor(cx), Math.floor(cy), 2, 2, lite);
  };
  const ring = (cx, cy, r, c) => { disc(cx, cy, r, r, c, 0.5); rect(Math.floor(cx), Math.floor(cy) - 1, 2, 3, c); };

  if (denom === 1) {
    // Classic black-and-green single: heavy ornamental frame, oval portrait, two seals.
    const P = [229, 226, 200], K = [32, 42, 32], M = [98, 110, 86], L = [178, 184, 154], G = [38, 122, 72];
    rect(0, 0, BILL_W, BILL_H, P);
    rect(1, 1, 66, 27, K); rect(4, 4, 60, 21, P);
    for (let x = 2; x < 66; x += 2) { set(x, 2, L); set(x, 26, L); }
    for (let y = 2; y < 27; y += 2) { set(2, y, L); set(65, y, L); }
    box(5, 5, 58, 19, L);
    [[4, 4], [57, 4], [4, 18], [57, 18]].forEach(([x, y]) => { rect(x, y, 7, 7, K); box(x, y, 7, 7, M); num(1, x + 2, y + 1, P); });
    words(12, 7, 10, K); words(46, 7, 10, K);
    words(12, 21, 10, G); words(46, 21, 10, K);
    ring(15.5, 14, 4.5, K);
    seal(51.5, 14, 4.2, G, [150, 204, 164]);
    const inO = (x, y) => { const dx = (x - 33.5) / 10, dy = (y - 14) / 11; return dx * dx + dy * dy <= 0.74; };
    disc(33.5, 14, 10, 11, K);
    disc(33.5, 14, 10, 11, L, 0.86);
    disc(33.5, 14, 10, 11, K, 0.93);
    for (let y = 0; y < BILL_H; y++) for (let x = 0; x < BILL_W; x++) if (inO(x, y)) set(x, y, y & 1 ? [62, 74, 60] : [78, 90, 72]);
    face(24, 6, { K: [26, 34, 26], h: [240, 238, 220], H: [186, 190, 166], S: [218, 214, 188], s: [156, 160, 132], D: [38, 48, 38], d: M, W: [244, 242, 228] }, inO);
  } else if (denom === 10) {
    // Orange/yellow ten: big borderless Hamilton left of centre, red torch, orange 10.
    const P = [241, 230, 194], K = [56, 38, 26], M = [140, 106, 70], L = [206, 180, 132], R = [198, 66, 38], G = [46, 120, 72];
    rect(0, 0, BILL_W, BILL_H, P);
    dith([247, 202, 106], glow(40, 14, 30, 17, 1.15));
    dith([240, 168, 96], glow(12, 15, 13, 13, 0.8));
    box(1, 1, 66, 27, M);
    num(10, 3, 3, K); num(10, 58, 3, K); num(10, 3, 21, K);
    art(['...1...', '..11...', '..111..', '.11211.', '.12221.', '.12321.', '..121..', '.44444.', '..444..', '..444..', '...4...', '...4...', '...4...', '...4...', '..444..'],
      10, 5, { 1: R, 2: [240, 132, 40], 3: [252, 214, 110], 4: [150, 48, 34] });
    words(39, 4, 17, K); words(53, 9, 11, G);
    seal(45.5, 11, 3.4, G, [150, 204, 164]);
    words(41, 16, 9, R); words(40, 18, 11, R); words(42, 20, 8, R);
    words(40, 24, 11, M);
    face(20, 6, { K, H: [104, 70, 44], h: [150, 108, 68], S: [238, 216, 172], s: [196, 156, 106], D: [66, 44, 30], d: [104, 72, 48], W: [250, 244, 224] });
    num(10, 53, 18, [226, 124, 20], BILL_BIG, [120, 54, 16]);
  } else if (denom === 20) {
    // Green twenty with a peach centre: wild-haired Jackson, eagle, green 20.
    const P = [222, 232, 210], K = [28, 62, 44], M = [88, 130, 100], L = [168, 198, 168], G = [40, 132, 78];
    rect(0, 0, BILL_W, BILL_H, P);
    dith([244, 208, 170], glow(34, 14, 24, 16, 1.2));
    dith(L, (x) => (Math.abs(x - 33.5) - 24) / 12);
    box(1, 1, 66, 27, M); box(2, 2, 64, 25, P); box(3, 3, 62, 23, L);
    num(20, 5, 5, K); num(20, 56, 5, K); num(20, 5, 20, K);
    art(['1....11....1', '11..1111..11', '111.1111.111', '.1111111111.', '..11111111..', '...111111...', '....1111....', '...11..11...'],
      8, 11, { 1: M });
    seal(47.5, 10.5, 3.4, G, [158, 212, 172]);
    words(44, 16, 14, [214, 180, 56]); words(47, 5, 7, K);
    face(24, 6, { K, h: [226, 232, 212], H: [150, 176, 150], S: [228, 226, 196], s: [166, 180, 148], D: [34, 74, 52], d: [70, 112, 84], W: [246, 248, 236] });
    num(20, 52, 18, [30, 112, 64], BILL_BIG, [164, 206, 160]);
  } else if (denom === 50) {
    // Blue-and-red fifty: star field left, stripes right, bearded Grant.
    const P = [230, 228, 236], K = [40, 40, 66], M = [108, 108, 140], L = [186, 186, 210], G = [46, 120, 72];
    rect(0, 0, BILL_W, BILL_H, P);
    dith([128, 152, 216], (x, y) => (y > 2 && y < 26 ? 1.15 - Math.abs(x - 13) / 12 : 0));
    dith([220, 112, 116], (x, y) => (y > 3 && y < 25 && ((y >> 1) & 1) ? 1.1 - Math.abs(x - 50) / 15 : 0));
    for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { // stars
      const x = 6 + i * 5 + (j & 1) * 2, y = 9 + j * 4;
      if (x < 23 && y < 20) { set(x, y, [252, 252, 255]); set(x - 1, y, [214, 222, 246]); set(x + 1, y, [214, 222, 246]); set(x, y - 1, [214, 222, 246]); set(x, y + 1, [214, 222, 246]); }
    }
    box(1, 1, 66, 27, K); box(2, 2, 64, 25, L);
    num(50, 4, 4, K); num(50, 57, 4, K); num(50, 4, 20, K);
    seal(47.5, 11, 3.4, G, [150, 204, 164]);
    face(24, 6, { K, H: [72, 70, 98], h: [120, 118, 150], S: [232, 224, 220], s: [176, 168, 178], D: [46, 46, 76], d: [86, 86, 122], W: [250, 250, 255] });
    num(50, 52, 18, [58, 44, 120], BILL_BIG, [236, 226, 240]);
  } else {
    // Teal hundred: no frame, Franklin at left, blue 3D ribbon, copper inkwell, gold 100.
    const P = [206, 224, 222], K = [24, 56, 68], M = [82, 124, 132], L = [158, 194, 194], G = [46, 120, 72];
    rect(0, 0, BILL_W, BILL_H, P);
    dith([236, 222, 180], glow(50, 15, 16, 14, 1.3));
    dith(L, (x) => (10 - x) / 12);
    num(100, 3, 3, K); num(100, 3, 21, K);
    ring(8, 13, 3.2, M);
    words(42, 3, 13, M); words(43, 5, 11, M); words(42, 7, 9, M);
    seal(60.5, 10, 3.2, G, [150, 204, 164]);
    art(['........11', '......1112', '....11122.', '...11122..', '..11122...', '.11122....', '.1122.....', '.32.......', '3.........'],
      46, 5, { 1: [246, 244, 230], 2: [196, 204, 190], 3: K });
    art(['..111..', '.12221.', '..333..', '.11211.', '1122211', '1124211', '1144411', '.11111.', '..333..'],
      42, 13, { 1: [196, 108, 40], 2: [240, 174, 96], 3: [124, 62, 26], 4: [70, 120, 84] });
    rect(36, 0, 4, BILL_H, [40, 84, 188]);
    rect(36, 0, 1, BILL_H, [28, 60, 150]);
    for (let y = 1; y < BILL_H; y += 3) { set(37, y, [150, 190, 250]); set(38, y + 1, [150, 190, 250]); set(39, y, [104, 150, 236]); }
    face(15, 6, { K, H: [126, 158, 160], h: L, S: [226, 232, 220], s: [160, 188, 184], D: [30, 66, 78], d: [70, 110, 120], W: [246, 250, 246] });
    num(100, 48, 19, [226, 168, 30], BILL_BIG, [104, 66, 14]);
  }
  // cut-paper edge: slightly darker rim, nicked corners
  for (let j = 0; j < BILL_H; j++) for (let i = 0; i < BILL_W; i++) {
    if (i && j && i < BILL_W - 1 && j < BILL_H - 1) continue;
    const k = (j * BILL_W + i) * 4; px[k] *= 0.8; px[k + 1] *= 0.8; px[k + 2] *= 0.8;
  }
  [0, BILL_W - 1, (BILL_H - 1) * BILL_W, BILL_H * BILL_W - 1].forEach((k) => { px[k * 4 + 3] = 0; });
  return px;
}
const DENOMS = [100, 50, 20, 10, 1];
const BILLS = {};
DENOMS.forEach((d) => {
  const px = paintBill(d), cv = document.createElement('canvas');
  cv.width = BILL_W; cv.height = BILL_H;
  cv.getContext('2d').putImageData(new ImageData(px, BILL_W, BILL_H), 0, 0);
  BILLS[d] = { px, cv };
});

// Per-note burn map: 0..1 "time at which this pixel burns". Fire spreads from one
// or two random ignition points and the front is roughened by smooth noise, so
// every note burns differently.
function billBurnMap() {
  const n = BILL_W * BILL_H, thr = new Float32Array(n);
  const pts = [];
  for (let k = 1 + ((Math.random() * 2) | 0); k > 0; k--) {
    const side = (Math.random() * 4) | 0, u = Math.random();
    pts.push(side === 0 ? [u * BILL_W, 0] : side === 1 ? [u * BILL_W, BILL_H] : side === 2 ? [0, u * BILL_H] : [BILL_W, u * BILL_H]);
  }
  if (Math.random() < 0.3) pts.push([Math.random() * BILL_W, Math.random() * BILL_H]); // a hole opens mid-note
  const lattice = (cell) => {
    const gw = Math.ceil(BILL_W / cell) + 2, gh = Math.ceil(BILL_H / cell) + 2, g = new Float32Array(gw * gh);
    for (let i = 0; i < g.length; i++) g[i] = Math.random();
    return (x, y) => {
      const fx = x / cell, fy = y / cell, x0 = fx | 0, y0 = fy | 0;
      let tx = fx - x0, ty = fy - y0; tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
      const a = g[y0 * gw + x0], b = g[y0 * gw + x0 + 1], c = g[(y0 + 1) * gw + x0], d = g[(y0 + 1) * gw + x0 + 1];
      return a + (b - a) * tx + (c + (d - c) * tx - a - (b - a) * tx) * ty;
    };
  };
  const n1 = lattice(11), n2 = lattice(5), n3 = lattice(2.5);
  let lo = 1e9, hi = -1e9;
  for (let y = 0; y < BILL_H; y++) for (let x = 0; x < BILL_W; x++) {
    let d = 1e9;
    for (const p of pts) d = Math.min(d, Math.hypot(x - p[0], (y - p[1]) * 1.25));
    const v = d / 46 + n1(x, y) * 0.42 + n2(x, y) * 0.2 + n3(x, y) * 0.09 + Math.random() * 0.03;
    thr[y * BILL_W + x] = v; if (v < lo) lo = v; if (v > hi) hi = v;
  }
  for (let i = 0; i < n; i++) thr[i] = (thr[i] - lo) / (hi - lo);
  return thr;
}

// Render one note frame into dst: paper shaded by tilt, and (bp > -1) burnt up to
// burn progress bp — gone behind the front, white-hot/orange/red at the edge, then
// glowing char, black char and scorched brown paper ahead of it.
function billFrame(src, thr, bp, shade, dst, tick) {
  const burning = bp > -1;
  for (let i = 0, j = 0; i < src.length; i += 4, j++) {
    if (!src[i + 3]) { dst[i + 3] = 0; continue; }
    let r = src[i] * shade, g = src[i + 1] * shade, b = src[i + 2] * shade;
    if (burning) {
      const d = thr[j] - bp + (((j * 7919 + tick * 104729) % 97) / 97 - 0.5) * 0.022;
      if (d < 0) { dst[i + 3] = 0; continue; }
      if (d < 0.018) { r = 255; g = 248; b = 186; }
      else if (d < 0.04) { r = 255; g = 184; b = 48; }
      else if (d < 0.062) { r = 236; g = 92; b = 20; }
      else if (d < 0.085) { r = 120; g = 30; b = 12; }
      else if (d < 0.13) { r = 26; g = 17; b = 13; }
      else if (d < 0.19) { const k = (d - 0.13) / 0.06; r = 26 + (r * 0.5 - 26) * k; g = 17 + (g * 0.4 - 17) * k; b = 13 + (b * 0.3 - 13) * k; }
      else if (d < 0.3) { const k = (d - 0.19) / 0.11; r *= 0.5 + 0.5 * k; g *= 0.4 + 0.6 * k; b *= 0.3 + 0.7 * k; }
    }
    dst[i] = r; dst[i + 1] = g; dst[i + 2] = b; dst[i + 3] = 255;
  }
}

// Break a USD amount into real-denomination bills that add up to it ($9 → 9x$1).
const BILL_D = 6; // how many pixels thick a note is drawn (chunky block-item look)
function billsFor(usd) {
  let amt = Math.max(1, Math.round(usd));
  const out = [];
  if (amt > 100) { const n = 7 + ((Math.random() * 7) | 0); for (let i = 0; i < n; i++) out.push(DENOMS[(Math.random() * DENOMS.length) | 0]); return out; }
  for (const d of DENOMS) while (amt >= d && out.length < 16) { out.push(d); amt -= d; }
  return out.length ? out : [1];
}

// cashBurst(usd, kind, held)
//  'in'  — notes burst out of the balance, hang and flutter for a beat, then swoop
//          back into the number one by one. `held` is the USD the caller put on hold
//          (walletState.rollHold) so the total has not counted it yet; every landing
//          releases that note's share and the balance ticks up, ending on the true total.
//  'out' — notes fly out, tumble, fall and burn away completely.
function cashBurst(usd, kind = 'in', held = 0) {
  const el = $('#wBalance');
  if (!el) { if (held) releaseTotal(held); return; }
  const recv = kind !== 'out';
  let box = el.getBoundingClientRect();
  const cx = box.left + box.width / 2, cy = box.top + box.height / 2;
  const denoms = billsFor(usd);
  const cv = document.createElement('canvas');
  cv.className = 'burst-canvas';
  document.body.appendChild(cv);
  cv.style.zIndex = '45';                           // on top of the balance so the burst is actually visible
  const dpr = Math.min(2, devicePixelRatio || 1);
  cv.width = innerWidth * dpr; cv.height = innerHeight * dpr;
  const ctx = cv.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = false;
  const n = denoms.length, sum = denoms.reduce((a, b) => a + b, 0);
  const slots = denoms.map((_, i) => i).sort(() => Math.random() - 0.5); // fan the notes out so they don't stack
  const bump = (k, ms) => {                         // squash/pop the balance number (looked up fresh: it can be re-rendered)
    const b = $('#wBalance');
    if (b && b.animate) b.animate([{ transform: 'scale(1)' }, { transform: `scale(${1 + k})`, offset: 0.4 }, { transform: 'scale(1)' }], { duration: ms, easing: 'cubic-bezier(.3,1.5,.5,1)' });
  };
  const lean = Math.max(-0.5, Math.min(0.5, (innerWidth / 2 - cx) / innerWidth * 1.4)); // fan toward the roomier side of the window
  bump(-0.05, 220);                                 // anticipation: the number dips, then spits the notes out
  const T_OUT = 560, hangFor = 420 + Math.min(500, n * 40), gap = Math.max(70, Math.min(170, 1300 / n)), T_HOME = 600;
  const parts = denoms.map((d, i) => {
    const f = n > 1 ? slots[i] / (n - 1) - 0.5 : (Math.random() - 0.5) * 0.5;
    const oc = document.createElement('canvas');
    oc.width = BILL_W; oc.height = BILL_H;
    const octx = oc.getContext('2d');
    const sc = document.createElement('canvas');     // darkened copy: the note's thick sides
    sc.width = BILL_W; sc.height = BILL_H;
    const sctx = sc.getContext('2d');
    const p = {
      d, src: BILLS[d].px, oc, octx, sc, sctx, img: octx.createImageData(BILL_W, BILL_H),
      x: cx + (Math.random() - 0.5) * box.width * 0.4,
      y: cy + (Math.random() - 0.5) * box.height * 0.3,
      rot: (Math.random() - 0.5) * 0.9,
      fl: Math.random() * 6.28, vfl: (0.05 + Math.random() * 0.05) * (Math.random() < 0.5 ? -1 : 1), // flutter phase
      sw: Math.random() * 6.28, vsw: 0.045 + Math.random() * 0.03,                                 // side-to-side sway
      cp: 0.9 + Math.random() * 0.25,
      seed: (Math.random() * 1000) | 0,
    };
    if (recv) {
      // fan up and around the number to a hang point kept inside the window
      const a = -Math.PI / 2 + lean + f * Math.min(3.6, 1.3 + n * 0.2) + (Math.random() - 0.5) * 0.25;
      const R = 120 + Math.random() * 90 + (i % 2) * 40;
      p.x0 = p.x; p.y0 = p.y;
      p.hx = Math.max(80, Math.min(innerWidth - 80, cx + Math.cos(a) * R * 1.5));
      p.hy = Math.max(60, Math.min(innerHeight - 60, cy + Math.sin(a) * R * 0.85 + 10));
      p.born = (slots[i] / n) * Math.min(260, n * 30);
      p.home = T_OUT + hangFor + (n - 1 - i) * gap + Math.random() * 30; // staggered so the total steps up; biggest note lands last
      p.spin = (Math.random() < 0.5 ? -1 : 1) * (0.6 + Math.random() * 0.8);
      p.bend = (Math.random() < 0.5 ? -1 : 1) * (50 + Math.random() * 70);
      p.share = held * d / sum;
    } else {
      const a = -Math.PI / 2 + lean + f * Math.min(2.3, 0.9 + n * 0.14) + (Math.random() - 0.5) * 0.3;
      const sp = 4.5 + Math.random() * 3.5;
      p.thr = billBurnMap();
      p.vx = Math.cos(a) * sp * 1.25; p.vy = Math.sin(a) * sp - 0.5;   // pop out & up, then drift down
      p.vr = (Math.random() - 0.5) * 0.11;
      p.born = 110 + (slots[i] / n) * Math.min(420, n * 45) + Math.random() * 40;
      p.burn = 0.36 + Math.random() * 0.14;
      p.life = 2700 + Math.random() * 1100;
    }
    return p;
  });
  let owed = held;                                   // USD still held back from the balance by this burst
  const fx = [];                                     // flames, embers, smoke, glints
  const FLAME = ['255,248,186', '255,196,60', '246,120,24', '214,60,18', '120,30,14'];
  const GLINT = ['255,255,255', '206,255,214', '255,240,170'];
  const t0 = performance.now();
  let last = t0;
  const scroller = $('#content'), scroll0 = scroller ? scroller.scrollTop : 0;   // the burst belongs to the page, not the window
  const frame = (now) => {
    const dt = Math.min(48, now - last) / 16.67; last = now;
    const t = now - t0, tick = (now / 45) | 0;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    const sdy = scroller && scroller.isConnected ? scroll0 - scroller.scrollTop : 0;
    cv.style.transform = sdy ? `translateY(${sdy}px)` : '';
    let alive = 0, tx = cx, ty = cy;
    if (recv) { const b = $('#wBalance'); if (b) box = b.getBoundingClientRect(); tx = box.left + box.width / 2; ty = box.top + box.height / 2 - sdy; }
    for (const p of parts) {
      const age = t - p.born;
      if (p.dead) continue;
      alive++;
      if (age < 0) continue;
      p.sw += p.vsw * dt; p.fl += p.vfl * dt;
      let x, y, rot, s, sy = Math.cos(p.fl), alpha = Math.min(1, age / 90), bp = -9, bq = -1; // sy: 3D flutter
      const q = Math.min(1, age / 300) - 1, pop = 1 + 2.6 * q * q * q + 1.6 * q * q;                      // ease-out-back pop
      if (recv) {
        const k = Math.min(1, age / T_OUT), k1 = k - 1, out = 1 + 2.3 * k1 * k1 * k1 + 1.3 * k1 * k1;     // overshoot to the hang point
        const hang = Math.max(0, age - T_OUT);
        x = p.x0 + (p.hx - p.x0) * out + Math.sin(p.sw) * 7 * k;
        y = p.y0 + (p.hy - p.y0) * out + Math.cos(p.sw * 0.8) * 5 * k + hang * 0.016;
        rot = p.rot + p.spin * (1 - Math.exp(-age / 500)) + Math.sin(p.sw) * 0.16 * k;
        s = p.cp * pop;
        const u = (t - p.home) / T_HOME;
        if (u > 0) {
          if (p.sx == null) {                        // lock the start of the swoop; curve out and round, not straight in
            p.sx = x; p.sy0 = y; p.sr = rot;
            const dx = tx - x, dy = ty - y, len = Math.hypot(dx, dy) || 1;
            p.kx = x - dx * 0.28 - (dy / len) * p.bend; p.ky = y - dy * 0.28 + (dx / len) * p.bend;
          }
          if (u >= 1) {                              // absorbed: tick the balance up by this note's share
            p.dead = true; alive--;
            const left = parts.some((o) => !o.dead);
            const amt = left ? Math.min(owed, p.share) : owed;
            owed -= amt;
            if (held) releaseTotal(amt);
            bump(0.035 + Math.min(0.03, p.d / 2500), 300);
            for (let g = 0; g < 9; g++) {
              const ga = Math.random() * 6.28, gs = 1.2 + Math.random() * 2.4;
              fx.push({ type: 3, x: tx + (Math.random() - 0.5) * box.width * 0.5, y: ty + (Math.random() - 0.5) * box.height * 0.4, vx: Math.cos(ga) * gs, vy: Math.sin(ga) * gs - 0.6, age: 0, life: 320 + Math.random() * 260, sz: 2 + Math.random() * 2, ph: g });
            }
            continue;
          }
          const e = u * u * (2.4 * u - 1.4);         // ease-in-back: a little wind-up away, then it dives in
          const m = 1 - e;
          x = m * m * p.sx + 2 * m * e * p.kx + e * e * tx;
          y = m * m * p.sy0 + 2 * m * e * p.ky + e * e * ty;
          rot = p.sr * (1 - u) + p.spin * 2.2 * u * u;
          s = p.cp * (1 - 0.74 * Math.pow(u, 2.4)) * (u > 0.8 ? 1 + Math.sin((u - 0.8) * 5 * Math.PI) * 0.12 : 1);
          sy += (1 - sy) * u;
          if (u > 0.85) alpha = (1 - u) / 0.15;
          if (u > 0.25 && Math.random() < 0.5 * dt) fx.push({ type: 3, x: x + (Math.random() - 0.5) * 18, y: y + (Math.random() - 0.5) * 10, vx: 0, vy: 0.2, age: 0, life: 260 + Math.random() * 200, sz: 2, ph: Math.random() * 6 });
        }
      } else {
        const prog = age / p.life;
        if (prog >= 1) { p.dead = true; alive--; continue; }
        // paper physics: quick launch, air drag, slow fluttering fall
        p.vy += 0.17 * dt;
        p.vx *= Math.pow(0.984, dt);
        if (p.vy > 0) p.vy *= Math.pow(0.95, dt);
        const fall = Math.max(0, Math.min(1, p.vy / 2));
        p.x += (p.vx + Math.cos(p.sw) * 1.2 * fall) * dt; p.y += p.vy * dt;
        p.rot += p.vr * dt; p.vr *= Math.pow(0.992, dt);
        x = p.x; y = p.y; rot = p.rot + Math.sin(p.sw) * 0.22 * fall; s = p.cp * pop;
        if (prog >= p.burn) { bq = (prog - p.burn) / (1 - p.burn); bp = -0.3 + 1.34 * bq; }
      }
      billFrame(p.src, p.thr, bp, 0.86 + 0.14 * Math.abs(sy), p.img.data, tick + p.seed);
      p.octx.putImageData(p.img, 0, 0);
      const hot = bq >= 0 && bq < 0.96;
      if (hot) {                                     // warm glow under a burning note
        const gr = 32 * p.cp, ga = 0.2 * Math.sin(Math.min(1, bq * 1.05) * Math.PI) * (0.85 + 0.15 * Math.sin(now * 0.03 + p.seed));
        const grd = ctx.createRadialGradient(x, y, 0, x, y, gr);
        grd.addColorStop(0, `rgba(255,150,40,${ga})`); grd.addColorStop(1, 'rgba(255,90,20,0)');
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = grd; ctx.fillRect(x - gr, y - gr, gr * 2, gr * 2);
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.translate(x, y); ctx.rotate(rot); ctx.scale(s, s);
      // Thick block item: the note spins about its upright axis (sy = cos of the turn)
      // and is extruded BILL_D pixels deep. Dark copies stacked back to front make the
      // sides, which show as a slab when it turns edge-on and along the top always.
      p.sctx.globalCompositeOperation = 'copy'; p.sctx.drawImage(p.oc, 0, 0);
      p.sctx.globalCompositeOperation = 'source-atop'; p.sctx.fillStyle = 'rgba(0,0,0,.5)'; p.sctx.fillRect(0, 0, BILL_W, BILL_H);
      const turn = Math.sin(p.fl) * (recv ? 1 - Math.max(0, Math.min(1, (t - p.home) / T_HOME)) : 1);
      const fw = Math.max(Math.abs(sy), 1.3 / (BILL_W * s));             // never thinner than a screen pixel
      const dxT = BILL_D * turn, dyT = -BILL_D * 0.34, steps = Math.ceil(BILL_D * s * 1.25) + 2;
      for (let k = 0; k < steps; k++) {
        const f = k / (steps - 1);                   // 0 = back face, 1 = front face
        const ox = (0.5 - f) * dxT, oy = (0.5 - f) * dyT;
        ctx.drawImage(k === steps - 1 ? p.oc : p.sc, ox - BILL_W * fw / 2, oy - BILL_H / 2, BILL_W * fw, BILL_H);
      }
      ctx.restore();
      if (hot && fx.length < 520) {                  // shed flames/embers/smoke from the burn front
        const c = Math.cos(rot), sn = Math.sin(rot);
        const want = 2 + (Math.random() < 0.5 * dt ? 1 : 0);
        for (let k = 0, made = 0; k < 14 && made < want; k++) {
          const j = (Math.random() * p.thr.length) | 0, d = p.thr[j] - bp;
          if (d < 0 || d > 0.07 || !p.src[j * 4 + 3]) continue;
          made++;
          const lx = ((j % BILL_W) + 0.5 - BILL_W / 2) * s * Math.abs(sy), ly = (((j / BILL_W) | 0) + 0.5 - BILL_H / 2) * s;
          const r = Math.random(), type = r < 0.74 ? 0 : r < 0.88 ? 1 : 2;
          fx.push({
            type, x: x + lx * c - ly * sn, y: y + lx * sn + ly * c, age: 0,
            vx: p.vx * 0.3 + (Math.random() - 0.5) * (type === 1 ? 1.6 : 0.5),
            vy: p.vy * 0.3 - (type === 0 ? 0.7 + Math.random() * 0.9 : type === 1 ? 1 + Math.random() * 1.6 : 0.4),
            life: type === 0 ? 240 + Math.random() * 260 : type === 1 ? 600 + Math.random() * 700 : 800 + Math.random() * 500,
            sz: type === 0 ? p.cp * (1.2 + Math.random() * 1.3) : type === 1 ? p.cp * 0.9 : p.cp * 2,
            ph: Math.random() * 6.28,
          });
        }
      }
    }
    for (let i = fx.length - 1; i >= 0; i--) {
      const e = fx[i];
      e.age += dt * 16.67;
      const f = e.age / e.life;
      if (f >= 1) { fx[i] = fx[fx.length - 1]; fx.pop(); continue; }
      let sz, col, al;
      if (e.type === 0) {                            // flame tongue: rises, cools, shrinks
        e.vy -= 0.05 * dt; e.vx *= Math.pow(0.94, dt);
        sz = e.sz * (1 - 0.65 * f); col = FLAME[Math.min(4, (f * 5) | 0)]; al = f > 0.7 ? (1 - f) / 0.3 : 1;
      } else if (e.type === 1) {                     // ember: drifts up on the heat, flickers out
        e.vy += 0.012 * dt; e.vx += Math.sin(e.ph + e.age * 0.012) * 0.05 * dt; e.vy *= Math.pow(0.985, dt);
        sz = e.sz; col = f < 0.35 ? FLAME[1] : f < 0.7 ? FLAME[2] : FLAME[3]; al = (1 - f) * (0.65 + 0.35 * Math.sin(e.ph + e.age * 0.05));
      } else if (e.type === 2) {                     // smoke wisp
        e.vy -= 0.008 * dt; e.vx += Math.sin(e.ph + e.age * 0.004) * 0.02 * dt;
        sz = e.sz * (1 + 1.6 * f); col = '70,64,60'; al = 0.26 * Math.sin(Math.min(1, f * 1.2) * Math.PI);
      } else {                                       // glint off the number / trail behind a homing note
        e.vx *= Math.pow(0.9, dt); e.vy *= Math.pow(0.9, dt);
        sz = e.sz * (1 - 0.5 * f); col = GLINT[(e.ph | 0) % 3]; al = 1 - f * f;
      }
      e.x += e.vx * dt; e.y += e.vy * dt;
      const q = Math.max(1, Math.round(sz));
      ctx.fillStyle = `rgba(${col},${Math.max(0, al)})`;
      ctx.fillRect(Math.round(e.x - q / 2), Math.round(e.y - q / 2), q, q);
    }
    if (alive || fx.length) requestAnimationFrame(frame);
    else { cv.remove(); if (owed > 0) { releaseTotal(owed); owed = 0; } }
  };
  requestAnimationFrame(frame);
}
window.cashBurst = cashBurst;

// ---------- rolling (odometer) numbers ----------
// Any element with data-roll="<key>" data-to="<number>" data-fmt="usdbig|usd|amt"
// smoothly counts from its last value to the new one on every paint. First time
// a key is seen it rolls up from 0, so balances climb when the wallet loads.
walletState.rollCache = walletState.rollCache || {};
function fmtRoll(v, fmt, sym) {
  if (fmt === 'usdbig') { const [w, c] = fmtUsd(v).split('.'); return `${w}<span>.${c}</span>`; }
  if (fmt === 'amt') return `${fmtAmt(v)}${sym ? ` <span>${sym}</span>` : ''}`;
  return fmtUsd(v);
}
// A newer roll on the same element supersedes the running one, and the cache
// follows the value on screen, so a roll that is interrupted (by a repaint or by
// the next bill landing) carries on from where the number actually is.
function rollEl(el, from, to, fmt, sym, key, dur = 850) {
  if (!animOn('animNumbers')) dur = 1; // counting animation off: jump straight to the value
  const t0 = performance.now(), ease = (x) => 1 - Math.pow(1 - x, 3);
  const id = (el._rollId = (el._rollId || 0) + 1);
  const step = (now) => {
    if (!el.isConnected || el._rollId !== id) return;
    const k = Math.min(1, (now - t0) / dur), v = k < 1 ? from + (to - from) * ease(k) : to;
    if (key) walletState.rollCache[key] = v;
    el.innerHTML = fmtRoll(v, fmt, sym);
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
// walletState.rollHold: USD of fresh deposits whose bills are still in the air.
// The total shows (real total - hold); each landing bill releases its share.
walletState.rollHold = walletState.rollHold || 0;
function applyRolls(root) {
  (root || document).querySelectorAll('[data-roll]').forEach((el) => {
    const key = el.dataset.roll, fmt = el.dataset.fmt || 'usd', sym = el.dataset.sym || '';
    let to = parseFloat(el.dataset.to) || 0;
    if (key === 'total' && walletState.rollHold) to = Math.max(0, to - walletState.rollHold);
    const from = key in walletState.rollCache ? walletState.rollCache[key] : 0;
    walletState.rollCache[key] = to;
    if (Math.abs(to - from) < Math.max(1e-9, Math.abs(to) * 1e-4)) { el._rollId = (el._rollId || 0) + 1; el.innerHTML = fmtRoll(to, fmt, sym); return; }
    rollEl(el, from, to, fmt, sym, key);
  });
}
// Release `usd` of held deposit into the total and roll the balance up to it.
// Looks #wBalance up fresh (the home view may have re-rendered) and is a no-op on
// screen when it is absent or hidden; the next paint then shows the right number.
function releaseTotal(usd) {
  const h = (walletState.rollHold || 0) - usd;
  walletState.rollHold = h > 0.004 ? h : 0;
  const el = $('#wBalance');
  if (!el || el.dataset.roll !== 'total') return;
  const to = Math.max(0, (parseFloat(el.dataset.to) || 0) - walletState.rollHold);
  const from = 'total' in walletState.rollCache ? walletState.rollCache.total : to;
  rollEl(el, from, to, 'usdbig', '', 'total', 420);
}

// ---------- view ----------
const HIDE_KEY = 'w.hideBalances';
walletState.hidden = localStorage.getItem(HIDE_KEY) === '1';
// which coins show in the list; the rest stay in the wallet but hidden from view
const SHOWN_KEY = 'w.shownTokens';
const DEFAULT_SHOWN = ['btc', 'eth', 'eth:usdt', 'sol', 'ton', 'xmr'];
try { const s = JSON.parse(localStorage.getItem(SHOWN_KEY)); walletState.shown = new Set(Array.isArray(s) ? s : DEFAULT_SHOWN); }
catch (_) { walletState.shown = new Set(DEFAULT_SHOWN); }
const saveShown = () => localStorage.setItem(SHOWN_KEY, JSON.stringify([...walletState.shown]));
walletState.detail = null;      // token id when a token page is open
walletState.range = '1D';
walletState.market = {};        // tokenId:range -> {points, stats} | 'loading' | {error}
walletState.query = '';
walletState.net = 'all';
const mask = (s) => (walletState.hidden ? `<span class="w-blur">${s}</span>` : s);
const BRAND = { BTC: '#F7931A', ETH: '#627EEA', USDT: '#26A17B', USDC: '#2775CA', SOL: '#9945FF', BNB: '#F3BA2F', TRX: '#EB0029', TON: '#0098EA' };

function vWallet() {
  if (!walletState.loaded) { walletInit(); return `<div class="wallet"><div class="w-skel">${icon('wallet')}<span>Opening wallet…</span></div></div>`; }
  return `<div class="wallet" id="walletRoot"></div>`;
}
window.vWallet = vWallet;

function paintWallet() {
  const root = $('#walletRoot');
  if (!root) return;
  if (walletState.detail && tokById(walletState.detail)) paintDetail(root); else { walletState.detail = null; paintHome(root); }
  if (walletState.pendingBursts.length && $('#wBalance')) {
    const b = walletState.pendingBursts.splice(0);
    if (!animOn('animReceive')) b.forEach((u) => releaseTotal(u.held)); // switched off while these were waiting
    else setTimeout(() => b.forEach((u, i) => setTimeout(() => cashBurst(u.usd, 'in', u.held), i * 400)), 250);
  }
}

function dayChangeUsd() {
  let now = 0, before = 0;
  for (const t of walletState.info.tokens) {
    const usd = usdOf(t.id), ch = walletState.prices[t.id]?.change;
    if (!usd) continue;
    now += usd; before += ch == null ? usd : usd / (1 + ch / 100);
  }
  return { abs: now - before, pct: before ? ((now - before) / before) * 100 : 0 };
}
function changePill(pct, abs) {
  if (pct == null || !isFinite(pct)) return '<span class="w-chg">—</span>';
  const up = pct >= 0;
  return `<span class="w-chg ${up ? 'up' : 'down'}"><svg viewBox="0 0 10 10"><path d="${up ? 'M5 2l4 6H1z' : 'M5 8L1 2h8z'}"/></svg>${abs != null ? mask((up ? '+' : '−') + fmtUsd(Math.abs(abs)).slice(0)) + ' · ' : ''}${Math.abs(pct).toFixed(2)}%</span>`;
}

function headerHtml() {
  const { wallet, account } = activeAcct();
  const info = walletState.info;
  const natives = Object.keys(info.chains).map((c) => info.tokens.find((t) => t.chain === c && !t.contract)).filter(Boolean);
  return `
    <div class="w-head">
      <button class="w-acct" id="wAcct" title="Wallets & accounts">${avatar(wallet.id + account.index)}
        <span class="w-acct-txt"><b>${esc(account.name)}</b><span>${esc(wallet.name)}</span></span>
        <svg class="chev" viewBox="0 0 12 12"><path d="M2.5 4.5L6 8l3.5-3.5"/></svg></button>
      <button class="w-nets" id="wNets" title="Coins and networks">
        <span class="w-stack">${natives.slice(0, 4).map((t) => coinSvg(t.symbol, 22)).join('')}</span>
        <span class="w-more">${natives.length} networks</span></button>
      <span style="flex:1"></span>
      <button class="w-icon-btn" id="wHide" title="${walletState.hidden ? 'Show balances' : 'Hide balances'}">${icon(walletState.hidden ? 'eyeOff' : 'eye')}</button>
      <button class="w-icon-btn" id="wRefresh" title="Refresh">${icon('refresh')}</button>
    </div>`;
}

function allocationHtml() {
  const list = walletState.info.tokens.map((t) => ({ t, usd: usdOf(t.id) })).filter((x) => x.usd > 0.005);
  const total = list.reduce((s, x) => s + x.usd, 0);
  if (!total) return '';
  const bySym = {};
  for (const x of list) bySym[x.t.symbol] = (bySym[x.t.symbol] || 0) + x.usd;
  const parts = Object.entries(bySym).sort((a, b) => b[1] - a[1]);
  return `<div class="w-alloc">${parts.map(([s, v]) => `<i style="flex:${v};background:${BRAND[s] || '#666'}" title="${esc(s)} ${((v / total) * 100).toFixed(1)}%"></i>`).join('')}</div>
    <div class="w-alloc-legend">${parts.slice(0, 5).map(([s, v]) => `<span><i style="background:${BRAND[s] || '#666'}"></i>${esc(s)} <b>${((v / total) * 100).toFixed(1)}%</b></span>`).join('')}</div>`;
}

function actionBtn(act, ic, label, primary) {
  return `<button class="w-act ${primary ? 'primary' : ''}" data-wact="${act}"><span>${icon(ic)}</span>${label}</button>`;
}

function paintHome(root) {
  const info = walletState.info;
  const total = totalUsd();
  const [whole, cents] = fmtUsd(total).split('.');
  const d = dayChangeUsd();
  const errs = Object.keys(walletState.errors);
  root.innerHTML = `
    ${headerHtml()}
    <section class="w-hero">
      <div class="w-label">Total balance</div>
      <div class="w-balance-row"><div class="w-balance ${walletState.hidden ? 'w-blur' : ''}" id="wBalance" ${walletState.hidden ? '' : `data-roll="total" data-to="${total}" data-fmt="usdbig"`}>${whole}<span>.${cents}</span></div></div>
      ${total ? `<div class="w-sub"><span class="${walletState.hidden ? 'w-blur' : ''}">${changePill(d.pct, d.abs)}</span><span class="muted">today</span></div>` : ''}
      <div class="w-actions">
        ${actionBtn('send', 'send', 'Send', true)}
        ${actionBtn('receive', 'receive', 'Receive')}
        ${actionBtn('swap', 'swap2', 'Swap')}
      </div>
    </section>
    <section class="w-panel">
      <div class="w-tabs">
        <button class="${walletState.tab === 'tokens' ? 'on' : ''}" data-wtab="tokens">Tokens</button>
        <button class="${walletState.tab === 'history' ? 'on' : ''}" data-wtab="history">Activity</button>
        <span style="flex:1"></span>
        ${walletState.tab === 'tokens' ? `
          <label class="w-search">${icon('search')}<input id="wSearch" placeholder="Search tokens" value="${esc(walletState.query)}" spellcheck="false"></label>
          <select class="w-select" id="wNet"><option value="all" data-icon="globe">All networks</option>${Object.entries(info.chains).map(([k, c]) => `<option value="${k}" data-coin="${esc(c.native)}" ${walletState.net === k ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
          <button class="w-icon-btn sm" id="wManageTok" title="Manage coins &amp; add tokens">${icon('sliders')}</button>` : ''}
      </div>
      <div id="wList">${walletState.tab === 'tokens' ? tokensHtml() : historyHtml()}</div>
    </section>
    ${errs.length ? `<div class="w-net-errors">${icon('alert')}<span>Couldn't reach ${errs.map((c) => esc(info.chains[c]?.name || c)).join(', ')} just now. Showing the last known balance; it retries every 30 s.</span></div>` : ''}`;
  bindHome(root);
  applyRolls(root);
}

function avatar(seed) {
  // deterministic symmetric pixel avatar in the logo colours
  let h = 2166136261; for (const ch of String(seed) + '#') h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  let cells = '';
  for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) {
    h = (Math.imul(h, 1103515245) + 12345) >>> 0;
    const c = ['#fdb91e', '#4a7cff', '#0d1430', '#ffd36b', '#0d1430'][(h >>> 16) % 5];
    cells += `<rect x="${x}" y="${y}" width="1" height="1" fill="${c}"/><rect x="${4 - x}" y="${y}" width="1" height="1" fill="${c}"/>`;
  }
  return `<svg class="w-avatar" viewBox="0 0 5 5" shape-rendering="crispEdges">${cells}</svg>`;
}

function tokenRows() {
  const q = walletState.query.trim().toLowerCase();
  let list = walletState.info.tokens.map((t) => ({ t, usd: usdOf(t.id) }));
  list = list.filter((x) => walletState.shown.has(x.t.id));   // only the coins the user keeps visible
  if (walletState.net !== 'all') list = list.filter((x) => x.t.chain === walletState.net);
  if (q) list = list.filter((x) => `${x.t.symbol} ${x.t.name} ${walletState.info.chains[x.t.chain].name}`.toLowerCase().includes(q));
  if (walletState.hideZero) list = list.filter((x) => BigInt(walletState.balances[x.t.id] || 0) > 0n);
  return list.sort((a, b) => b.usd - a.usd || (a.t.contract ? 1 : 0) - (b.t.contract ? 1 : 0));
}
function tokensHtml() {
  const list = tokenRows();
  const shown = walletState.showAll || walletState.query || walletState.net !== 'all' ? list : list.slice(0, 9);
  if (!list.length) return `<div class="empty">${icon('search')}<div>No tokens match</div></div>`;
  return `
    <div class="w-thead"><span>Token</span><span>Price</span><span>24h</span><span>Balance</span></div>
    <div class="w-list">${shown.map(({ t, usd }) => {
      const p = walletState.prices[t.id];
      const raw = walletState.balances[t.id];
      const bal = unitsNum(raw || 0, t.decimals);
      return `
      <button class="w-row tok" data-token="${esc(t.id)}">
        ${coinIcon(t)}
        <span class="w-name"><b>${esc(t.name)}</b><span>${esc(t.symbol)} · ${esc(walletState.info.chains[t.chain].name)}</span></span>
        <span class="w-num"><b>${fmtPrice(p?.usd)}</b></span>
        <span class="w-num">${changePill(p?.change)}</span>
        <span class="w-num"><b ${raw == null || walletState.hidden ? '' : `data-roll="bal:${esc(t.id)}" data-to="${usd}" data-fmt="usd"`}>${raw == null ? '<i class="w-dots"></i>' : mask(fmtUsd(usd))}</b><span>${raw == null ? '' : mask(fmtAmt(bal) + ' ' + esc(t.symbol))}</span></span>
        <span class="w-go">${icon('chevron')}</span>
      </button>`;
    }).join('')}
    </div>
    ${shown.length < list.length || (walletState.showAll && list.length > 9) ? `<button class="w-more-btn" id="wShowMore">${walletState.showAll ? 'Show less' : `Show all ${list.length} tokens`}</button>` : ''}`;
}

function historyRows(items) {
  let lastDay = '';
  return items.map((x) => {
    const t = tokById(x.tokenId); if (!t) return '';
    const amt = unitsNum(x.amount, t.decimals);
    const usd = amt * (walletState.prices[t.id]?.usd || 0);
    const d = new Date(x.time);
    const today = new Date().toDateString() === d.toDateString();
    const day = today ? 'Today' : d.toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
    const head = day !== lastDay ? `<div class="w-day">${esc(day)}</div>` : '';
    lastDay = day;
    const sx = x.swap && typeof x.swap === 'object' ? x.swap : null;
    const wfee = !x.swap && x.dir === 'out' && x.counterparty && WALLET_FEE_TO.has(String(x.counterparty).toLowerCase());   // the wallet fee that went with a swap
    const verb = wfee ? 'Swap fee ·' : x.swap ? 'Swapped' : x.dir === 'in' ? 'Received' : x.dir === 'self' ? 'Moved' : 'Sent';
    const waiting = x.status !== 'confirmed' && x.status !== 'failed';   // sent, not yet in a block
    return `${head}
      <div class="w-row hist link ${wfee ? 'wfee' : ''} ${waiting ? 'wait' : ''}" data-tx="${walletState.history.indexOf(x)}" title="Transaction details">
        <span class="w-hico">${coinSvg(t.symbol, 36)}<span class="w-dirb ${sx ? 'swap' : wfee ? 'fee' : x.dir}">${icon(wfee ? 'heart' : sx ? 'swap2' : x.dir === 'in' ? 'receive' : x.dir === 'self' ? 'swap' : 'send')}</span></span>
        <span class="w-name"><b>${verb} ${esc(t.symbol)}${sx ? ` <i class="w-swto">→</i> ${esc(sx.to)}` : ''}</b><span>${sx ? `via ${esc(sx.service || 'swap service')}` : x.swap ? esc(String(x.counterparty || 'Swap').replace(/^Swap to/, 'To')) : wfee ? 'Wallet fee to the founders' : x.counterparty ? (x.dir === 'in' ? 'From ' : 'To ') + esc(short(x.counterparty)) : esc(walletState.info.chains[t.chain].name)} · ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></span>
        <span class="w-num"><b class="${x.dir === 'in' ? 'up' : ''}">${mask((x.dir === 'in' ? '+' : x.dir === 'out' ? '−' : '') + fmtAmt(amt) + ' ' + esc(t.symbol))}</b><span class="${sx ? 'up' : ''}">${sx ? mask('+' + swNum(sx.toAmount) + ' ' + esc(sx.to)) : usd ? mask(fmtUsd(usd)) : ''}</span></span>
        <span class="w-row-acts">${x.status === 'failed' ? '<span class="pill bad">failed</span>' : waiting ? '<i class="w-load" title="Waiting for the network"></i>' : ''}${icon('chevron')}</span>
      </div>`;
  }).join('');
}
// Everything known about one transaction, in a popup; the explorer is one button away.
function openTx(x) {
  const t = x && tokById(x.tokenId); if (!t) return;
  const ch = walletState.info.chains[t.chain], amt = unitsNum(x.amount, t.decimals), usd = amt * (walletState.prices[t.id]?.usd || 0);
  const sx = x.swap && typeof x.swap === 'object' ? x.swap : null;
  const wfee = !x.swap && x.dir === 'out' && x.counterparty && WALLET_FEE_TO.has(String(x.counterparty).toLowerCase());
  const waiting = x.status !== 'confirmed' && x.status !== 'failed';
  const kind = wfee ? 'Swap fee' : x.swap ? 'Swap' : x.dir === 'in' ? 'Received' : x.dir === 'self' ? 'Moved between your addresses' : 'Sent';
  const link = x.hash && !x.detected ? ch.explorer + x.hash : '';
  const d = new Date(x.time), sign = x.dir === 'in' ? '+' : x.dir === 'out' ? '−' : '';
  const nat = walletState.info.tokens.find((k) => k.chain === t.chain && k.symbol === ch.native);
  const fee = x.fee && nat && /^\d+$/.test(String(x.fee)) && BigInt(x.fee) > 0n ? unitsNum(x.fee, nat.decimals) : 0;
  const isAddr = x.counterparty && !/\s/.test(String(x.counterparty));
  const line = (k, v) => `<div class="sw-line"><span>${k}</span><b>${v}</b></div>`;
  const cp = (v) => `<span class="tx-long">${esc(v)}</span><button class="w-icon-btn sm" data-copy="${esc(v)}" title="Copy">${icon('copy')}</button>`;
  const rows = [
    line('Status', x.status === 'failed' ? '<span class="tx-st bad">Failed</span>' : waiting ? '<span class="tx-st wait"><i class="w-load"></i>Waiting for the network</span>' : '<span class="tx-st ok">Completed</span>'),
    line('Type', esc(kind)),
    line('Date', esc(d.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) + ', ' + d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }))),
    line('Amount', `${esc(sign + fmtAmt(amt))} ${esc(t.symbol)}${usd ? `<i>${esc(fmtUsd(usd))}</i>` : ''}`),
    sx ? line('You get', `+${esc(swNum(sx.toAmount))} ${esc(sx.to)}`) : '',
    sx && sx.service ? line('Swap service', esc(sx.service)) : '',
    isAddr ? `<div class="sw-line tx-wrap"><span>${x.dir === 'in' ? 'From' : 'To'}</span><b>${cp(String(x.counterparty))}</b></div>` : x.counterparty ? line('Details', esc(String(x.counterparty))) : '',
    wfee ? line('What it is', 'Wallet fee to the founders') : '',
    line('Network', esc(ch.name)),
    fee ? line('Network fee', `${esc(fmtAmt(fee))} ${esc(nat.symbol)}${walletState.prices[nat.id]?.usd ? `<i>${esc(fmtUsd(fee * walletState.prices[nat.id].usd))}</i>` : ''}`) : '',
    x.hash && !x.detected ? `<div class="sw-line tx-wrap"><span>Transaction ID</span><b>${cp(x.hash)}</b></div>` : line('Transaction ID', 'Not known: the app noticed this deposit from the balance'),
  ].join('');
  const box = modal(`<div class="tx-head">${coinSvg(t.symbol, 44)}<div class="tx-amt ${x.dir === 'in' ? 'up' : ''}">${esc(sign + fmtAmt(amt))} ${esc(t.symbol)}</div><div class="muted small">${esc(kind)}${usd ? ' · ' + esc(fmtUsd(usd)) : ''}</div></div>
    <div class="tx-lines">${rows}</div>
    <div class="w-modal-foot">${link ? `<button class="btn" id="txExp">${icon('external')}Open in explorer</button>` : ''}<button class="btn primary" id="txOk">Done</button></div>`, 'w-tx');
  box.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = () => copy(b.dataset.copy)));
  if (link) $('#txExp').onclick = () => warden.openExternal(link);
  $('#txOk').onclick = closeModal;
}
const bindTx = (root) => root.querySelectorAll('[data-tx]').forEach((b) => (b.onclick = () => openTx((walletState.history || [])[+b.dataset.tx])));
function historyHtml(filterId) {
  const h = walletState.history;
  if (h == null) return `<div class="w-list">${'<div class="w-row skel"><i></i><i></i><i></i></div>'.repeat(4)}</div>`;
  const items = filterId ? h.filter((x) => x.tokenId === filterId) : h;
  const herr = Object.keys(walletState.histErrors);
  const errHtml = herr.length ? `<div class="w-net-errors">${icon('alert')}<span>Couldn't load history from ${herr.map((c) => esc(walletState.info.chains[c]?.name || c)).join(', ')}.</span></div>` : '';
  if (!items.length) return `<div class="empty">${icon('history')}<div>No transactions yet</div><div class="small" style="margin-top:4px">Transfers you send or receive show up here.</div></div>${errHtml}`;
  return `<div class="w-list">${historyRows(items)}</div>${errHtml}
    ${filterId && !filterId.startsWith('bsc') ? '' : '<p class="muted small w-foot">BNB Smart Chain has no free public history service, so it lists sends made here and deposits the app noticed.</p>'}`;
}

function bindCommon(root) {
  $('#wRefresh')?.addEventListener('click', () => { refreshBalances(false); refreshPrices(); if (walletState.tab === 'history' || walletState.detail) loadHistory(); });
  $('#wHide')?.addEventListener('click', () => { walletState.hidden = !walletState.hidden; localStorage.setItem(HIDE_KEY, walletState.hidden ? '1' : '0'); paintWallet(); });
  $('#wAcct')?.addEventListener('click', openAccounts);
  $('#wNets')?.addEventListener('click', openTokenManager);
  root.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => warden.openExternal(b.dataset.open)));
  bindTx(root);
  if (walletState.refreshing) $('#wRefresh')?.classList.add('spin');
}
function bindList(root) {
  root.querySelectorAll('[data-token]').forEach((b) => (b.onclick = () => openToken(b.dataset.token)));
  root.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => warden.openExternal(b.dataset.open)));
  bindTx(root);
  const sm = $('#wShowMore'); if (sm) sm.onclick = () => { walletState.showAll = !walletState.showAll; paintList(); };
}
function paintList() {
  const l = $('#wList'); if (!l) return;
  l.innerHTML = walletState.tab === 'tokens' ? tokensHtml() : historyHtml();
  bindList(l);
}
function bindHome(root) {
  bindCommon(root);
  bindList(root);
  root.querySelectorAll('[data-wtab]').forEach((b) => (b.onclick = () => {
    walletState.tab = b.dataset.wtab;
    if (walletState.tab === 'history' && walletState.history == null) loadHistory();
    paintWallet();
  }));
  root.querySelectorAll('[data-wact]').forEach((b) => (b.onclick = () => {
    const a = b.dataset.wact;
    if (a === 'send') openSend(); else if (a === 'receive') openReceive(); else if (a === 'swap') openSwap();
  }));
  const s = $('#wSearch'); if (s) s.oninput = () => { walletState.query = s.value; paintList(); };
  const n = $('#wNet'); if (n) n.onchange = () => { walletState.net = n.value; paintList(); };
  $('#wManageTok')?.addEventListener('click', openTokenManager);
}

// ---------- token page ----------
function openToken(id) {
  walletState.detail = id;
  if (walletState.history == null) loadHistory();
  paintWallet();
  $('#content').scrollTop = 0;
  loadMarket(id, walletState.range);
}
async function loadMarket(id, range) {
  const key = id + ':' + range;
  const cur = walletState.market[key];
  if (cur === 'loading' || (cur && !cur.error && Date.now() - cur.at < 120_000)) return;
  walletState.market[key] = 'loading';
  const r = await W('market', { tokenId: id, range });
  walletState.market[key] = r.ok ? { points: r.points, stats: r.stats, at: Date.now() } : { error: r.error, at: Date.now() };
  if (walletState.detail === id && walletState.range === range) paintChart();
}

function paintDetail(root) {
  const id = walletState.detail;
  const t = tokById(id);
  const info = walletState.info;
  const ch = info.chains[t.chain];
  const p = walletState.prices[id];
  const raw = walletState.balances[id];
  const bal = unitsNum(raw || 0, t.decimals);
  const usd = usdOf(id), total = totalUsd();
  const addr = addrOf(t.chain);
  root.innerHTML = `
    ${headerHtml()}
    <button class="w-back" id="wBack">${icon('chevron')}<span>Tokens</span></button>
    <section class="w-td-head">
      <span class="w-td-logo">${coinIcon(t, 52)}</span>
      <div class="w-td-title"><h2>${esc(t.name)}</h2><span>${esc(t.symbol)} on ${esc(ch.name)}${t.custom ? ' · custom token' : ''}</span></div>
      <span style="flex:1"></span>
      <div class="w-td-price"><b id="wPx">${fmtPrice(p?.usd)}</b><span id="wPxChg">${changePill(p?.change)}</span></div>
    </section>
    <section class="w-panel w-chart-card">
      <div class="w-ranges">${['1D', '1W', '1M', '1Y'].map((r) => `<button class="${walletState.range === r ? 'on' : ''}" data-range="${r}">${r}</button>`).join('')}</div>
      <div class="w-chart" id="wChart"></div>
    </section>
    <div class="w-td-grid">
      <section class="w-panel w-holding">
        <div class="w-label">Your balance</div>
        <div class="w-hold-amt" id="wBalance" ${raw == null || walletState.hidden ? '' : `data-roll="detamt:${esc(id)}" data-to="${bal}" data-fmt="amt" data-sym="${esc(t.symbol)}"`}>${raw == null ? '<i class="w-dots"></i>' : mask(fmtAmt(bal) + ' <span>' + esc(t.symbol) + '</span>')}</div>
        <div class="w-hold-usd"><span ${walletState.hidden ? '' : `data-roll="detusd:${esc(id)}" data-to="${usd}" data-fmt="usd"`}>${mask(fmtUsd(usd))}</span>${total && usd ? ` <span class="muted">· ${((usd / total) * 100).toFixed(1)}% of portfolio</span>` : ''}</div>
        <div class="w-actions small">
          ${actionBtn('send', 'send', 'Send', true)}
          ${actionBtn('receive', 'receive', 'Receive')}
          ${SW_FROM.includes(t.chain) ? actionBtn('swap', 'swap2', 'Swap') : ''}
          ${actionBtn('copy', 'copy', 'Copy address')}
          ${actionBtn('explorer', 'external', 'Explorer')}
        </div>
        <div class="w-addr-line"><span class="muted">Address</span><span class="mono" title="${esc(addr)}">${esc(short(addr))}</span></div>
        ${t.contract ? `<div class="w-addr-line"><span class="muted">Contract</span><button class="mono w-linkish" data-copy="${esc(t.contract)}" title="Copy contract">${esc(short(t.contract))} ${icon('copy')}</button></div>` : ''}
        ${t.custom ? `<button class="w-text-btn danger" id="wRmTok">${icon('x')}Remove token from list</button>` : ''}
      </section>
      <section class="w-panel w-stats" id="wStats"></section>
    </div>
    <section class="w-panel">
      <div class="w-tabs"><button class="on">Activity</button></div>
      ${historyHtml(id)}
    </section>`;
  bindCommon(root);
  applyRolls(root);
  $('#wBack').onclick = () => { walletState.detail = null; paintWallet(); };
  root.querySelectorAll('[data-range]').forEach((b) => (b.onclick = () => {
    walletState.range = b.dataset.range;
    root.querySelectorAll('[data-range]').forEach((x) => x.classList.toggle('on', x === b));
    paintChart(); loadMarket(id, walletState.range);
  }));
  root.querySelectorAll('[data-wact]').forEach((b) => (b.onclick = () => {
    const a = b.dataset.wact;
    if (a === 'send') openSend(id); else if (a === 'receive') openReceive(id); else if (a === 'swap') openSwap(id);
    else if (a === 'copy') copy(addr);
    else warden.openExternal(ch.addrExplorer + addr);
  }));
  root.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = () => copy(b.dataset.copy)));
  const rm = $('#wRmTok'); if (rm) rm.onclick = async () => {
    await W('removeToken', { id });
    const s = await W('state'); if (s.ok) walletState.info = s;
    walletState.detail = null; paintWallet(); toast(`${t.symbol} removed`);
  };
  paintChart();
}

const fmtBig = (x) => (x == null ? '—' : x >= 1e12 ? '$' + (x / 1e12).toFixed(2) + 'T' : x >= 1e9 ? '$' + (x / 1e9).toFixed(2) + 'B' : x >= 1e6 ? '$' + (x / 1e6).toFixed(2) + 'M' : fmtUsd(x));
function paintChart() {
  const box = $('#wChart'); if (!box) return;
  const id = walletState.detail, m = walletState.market[id + ':' + walletState.range];
  const anyStats = Object.keys(walletState.market).filter((k) => k.startsWith(id + ':')).map((k) => walletState.market[k]).find((v) => v && v.stats)?.stats;
  const st = $('#wStats');
  if (st) {
    const s = anyStats;
    const cells = [['Market cap', fmtBig(s?.marketCap)], ['24h volume', fmtBig(s?.volume)], ['24h high', fmtPrice(s?.high24)], ['24h low', fmtPrice(s?.low24)], ['All-time high', fmtPrice(s?.ath)], ['Rank', s?.rank ? '#' + s.rank : '—']];
    st.innerHTML = `<div class="w-label">Market</div><div class="w-stat-grid">${cells.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('')}</div><div class="w-src">Prices from CoinGecko</div>`;
  }
  if (!m || m === 'loading') { box.innerHTML = '<div class="w-chart-skel"></div>'; return; }
  if (m.error || !m.points?.length) { box.innerHTML = `<div class="w-chart-empty">${icon('info')}<span>${esc(m.error || 'No price history for this token')}</span></div>`; return; }
  const pts = m.points;
  const W_ = box.clientWidth || 800, H = 240, pad = 6;
  const ys = pts.map((p) => p[1]);
  let lo = Math.min(...ys), hi = Math.max(...ys);
  if (hi - lo < hi * 1e-6) { hi += hi * 0.001 || 1; lo -= lo * 0.001 || 1; }
  const x = (i) => (i / (pts.length - 1)) * W_;
  const y = (v) => pad + (1 - (v - lo) / (hi - lo)) * (H - pad * 2);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p[1]).toFixed(1)}`).join('');
  const up = ys[ys.length - 1] >= ys[0];
  const col = up ? '#3ddc97' : '#ff5c72';
  const rangePct = ((ys[ys.length - 1] - ys[0]) / ys[0]) * 100;
  const gid = 'wg' + Math.random().toString(36).slice(2, 7);
  box.innerHTML = `
    <svg width="${W_}" height="${H}" viewBox="0 0 ${W_} ${H}">
      <defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${col}" stop-opacity=".28"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>
      <path d="${line}L${W_} ${H}L0 ${H}Z" fill="url(#${gid})"/>
      <path d="${line}" fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      <line id="wXh" x1="0" x2="0" y1="0" y2="${H}" stroke="rgba(255,255,255,.25)" stroke-dasharray="3 4" visibility="hidden"/>
      <circle id="wDot" r="5" fill="${col}" stroke="#000" stroke-width="2" visibility="hidden"/>
    </svg>
    <div class="w-tip" id="wTip"></div>
    <div class="w-chart-range">${walletState.range} ${changePill(rangePct)}</div>`;
  const svg = box.querySelector('svg'), tip = $('#wTip'), xh = $('#wXh'), dot = $('#wDot');
  const fmtT = (ts) => new Date(ts).toLocaleString([], walletState.range === '1D' ? { hour: '2-digit', minute: '2-digit' } : walletState.range === '1Y' ? { month: 'short', day: 'numeric', year: 'numeric' } : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  svg.addEventListener('mousemove', (e) => {
    const r = svg.getBoundingClientRect();
    const i = Math.max(0, Math.min(pts.length - 1, Math.round(((e.clientX - r.left) / r.width) * (pts.length - 1))));
    const px = x(i), py = y(pts[i][1]);
    xh.setAttribute('x1', px); xh.setAttribute('x2', px); xh.setAttribute('visibility', 'visible');
    dot.setAttribute('cx', px); dot.setAttribute('cy', py); dot.setAttribute('visibility', 'visible');
    tip.innerHTML = `<b>${fmtPrice(pts[i][1])}</b><span>${fmtT(pts[i][0])}</span>`;
    tip.style.left = Math.max(60, Math.min(W_ - 60, px)) + 'px';
    tip.classList.add('on');
    $('#wPx').textContent = fmtPrice(pts[i][1]);
  });
  svg.addEventListener('mouseleave', () => {
    xh.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); tip.classList.remove('on');
    $('#wPx').textContent = fmtPrice(walletState.prices[id]?.usd);
  });
}
addEventListener('resize', () => { if (state.view === 'wallet' && walletState.detail) paintChart(); });

// dropdown option with coin logo, network badge and optional right-hand text (see fancy-select.js)
function tokOption(x, selected, right) {
  const ch = walletState.info.chains[x.chain];
  return `<option value="${esc(x.id)}" data-coin="${esc(x.symbol)}" data-badge="${esc(ch.native)}" data-sub="${esc(ch.name)}"${right != null ? ` data-right="${esc(right)}"` : ''} ${selected ? 'selected' : ''}>${esc(x.symbol)}</option>`;
}

// ---------- modal helper ----------
let modalPixels = null;
function modal(html, cls = '') {
  closeModal();
  const m = document.createElement('div');
  m.className = 'w-modal-back';
  m.id = 'wModal';
  m.innerHTML = `<div class="w-modal ${cls}"><button class="w-x" data-close>${icon('x')}</button>${html}</div>`;
  document.body.appendChild(m);
  m.addEventListener('mousedown', (e) => { if (e.target === m) closeModal(); });
  m.querySelector('[data-close]').onclick = closeModal;
  const box = m.querySelector('.w-modal');
  dressModal(box);
  if (window.mountPixels && animOn('animBackground')) { try { modalPixels = window.mountPixels(box); } catch (_) {} } // pixel field behind every popup
  new MutationObserver(() => dressModal(box)).observe(box, { childList: true }); // pages swapped in later (seed, sent…)
  requestAnimationFrame(() => m.classList.add('in'));
  return box;
}
// Header with an icon tile, in the app's gold style
const MODAL_ICONS = {
  'Wallets & accounts': 'wallet', 'Show seed phrase': 'key', 'Seed phrase': 'key', 'New wallet created': 'plus',
  'Import seed phrase': 'key', 'Your addresses': 'globe', 'Receive': 'receive', 'Send': 'send',
  'Review transaction': 'eye', 'Add token': 'plus',
};
function dressModal(box) {
  const h = box.querySelector(':scope > h3');   // no icon tile, no title — bare like the Send popup
  if (h) h.remove();
}
function closeModal() {
  const m = $('#wModal');
  if (!m) return;
  if (modalPixels) { try { modalPixels.destroy(); } catch (_) {} modalPixels = null; }
  if (wizRO) { try { wizRO.disconnect(); } catch (_) {} wizRO = null; }
  activeStep = null; wizAnimating = false;
  m.removeAttribute('id');               // a new popup can open right away
  m.classList.add('out');
  m.style.pointerEvents = 'none';
  setTimeout(() => m.remove(), 230);
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#wModal')) closeModal(); });
const copy = (text) => navigator.clipboard.writeText(text).then(() => toast('Copied'));

// ---------- accounts ----------
function deleteAccount(walletId, index) {
  const info = walletState.info, w = info.wallets.find((x) => x.id === walletId), a = w && w.accounts.find((x) => x.index === index);
  if (!a) return;
  const last = w.accounts.length === 1;
  pinPad(`Delete ${a.name}`, last
    ? 'This is the only account of this wallet, so the wallet and its seed phrase are removed from this PC. Without your written backup, everything in it is lost for good. Enter your PIN to delete.'
    : 'The account is removed from your list. Its coins stay on the blockchain and "Add account" brings it back. Enter your PIN to delete.',
  async (pin, ctl) => {
    let r;
    try { r = await W('removeAccount', { walletId, index, pin }); } catch (e) { r = { ok: false, error: (e && e.message) || 'Could not delete' }; }
    if (!r || !r.ok) return (r && r.error) || 'Wrong PIN';
    ctl.done();
    switchedAccount(r.state);
    toast(r.removedWallet ? 'Wallet deleted' : 'Account deleted');
    setTimeout(openAccounts, 260);
  });
}
function openAccounts() {
  const info = walletState.info;
  const total = info.wallets.reduce((n, w) => n + w.accounts.length, 0);
  const m = modal(`
    <div class="w-wz-head"><h4>Accounts</h4>
      <div class="w-wz-sub">Choose the account to use.</div></div>
    <div class="w-accts-list">
    ${info.wallets.map((w) => w.accounts.map((a) => `
          <div role="button" tabindex="0" class="w-acct-row ${info.active.wallet === w.id && info.active.account === a.index ? 'on' : ''}" data-pick="${esc(w.id)}" data-idx="${a.index}">
            ${avatar(w.id + a.index)}<div><div class="w-acct-name"><b class="w-rn" data-rn-w="${esc(w.id)}" data-rn-i="${a.index}">${esc(a.name)}</b><button class="w-pen" title="Rename">${icon('edit')}</button></div><span class="mono">${esc(short(a.addresses.evm))} · ${esc(short(a.addresses.btc))}</span></div>
            ${total > 1 ? `<button class="w-del" title="Delete account" data-del-w="${esc(w.id)}" data-del-i="${a.index}">${icon('trash')}</button>` : ''}
            ${info.active.wallet === w.id && info.active.account === a.index ? icon('check') : ''}
          </div>`).join('')).join('')}
    </div>
    <div class="w-accts-links">
      <button class="w-link" data-reveal="${esc(info.active.wallet)}">${icon('key')}Show seed phrase</button>
    </div>
    <div class="w-modal-foot">
      <button class="btn" id="wImport">Import seed phrase</button>
      <button class="btn primary" data-addacct="${esc(info.active.wallet)}">Add account</button>
    </div>`, 'w-accts');
  m.querySelectorAll('[data-pick]').forEach((b) => (b.onclick = async () => {
    const r = await W('select', { walletId: b.dataset.pick, index: Number(b.dataset.idx) });
    if (r.ok) switchedAccount(r.state);
  }));
  m.querySelectorAll('[data-addacct]').forEach((b) => (b.onclick = async () => {
    const r = await W('addAccount', { walletId: b.dataset.addacct });
    if (r.ok) { switchedAccount(r.state); toast('Account added'); }
  }));
  m.querySelectorAll('.w-rn').forEach((b) => b.addEventListener('dblclick', (e) => { e.stopPropagation(); renameInline(b); }));
  m.querySelectorAll('[data-reveal]').forEach((b) => (b.onclick = () => revealSeed(b.dataset.reveal)));
  m.querySelectorAll('.w-del').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); deleteAccount(b.dataset.delW, Number(b.dataset.delI)); }));
  m.querySelectorAll('.w-pen').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); const n = b.previousElementSibling; if (n && n.classList.contains('w-rn')) renameInline(n); }));
  $('#wImport').onclick = importWallet;
}
function renameInline(b) {
  const inp = document.createElement('input');
  inp.className = 'input w-rn-input'; inp.value = b.textContent; inp.maxLength = 32;
  b.replaceWith(inp); inp.nextElementSibling?.classList.contains('w-pen') && inp.nextElementSibling.remove();
  inp.focus(); inp.select();
  inp.addEventListener('click', (e) => e.stopPropagation());
  let done = false;
  const finish = async (ok) => {
    if (done) return; done = true;
    if (ok && inp.value.trim() && inp.value.trim() !== b.textContent) {
      const r = await W('rename', { walletId: b.dataset.rnW, index: b.dataset.rnI != null ? Number(b.dataset.rnI) : null, name: inp.value });
      if (r.ok) { walletState.info = r.state; paintWallet(); } else toast(r.error, 'bad');
    }
    openAccounts();
  };
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') { e.stopPropagation(); finish(false); } });
  inp.addEventListener('blur', () => finish(true));
}
function switchedAccount(st) {
  walletState.info = st; walletState.balances = {}; walletState.history = null; walletState.errors = {};
  walletState.baselineFor = null;
  closeModal(); paintWallet(); refreshBalances(true);
  if (walletState.tab === 'history') loadHistory();
}

function seedGrid(m) {
  // blurred until the pointer is over it, so a glance at the screen shows nothing
  return `<div class="w-seed-wrap"><div class="w-seed">${m.split(' ').map((w, i) => `<span style="--i:${i}"><i>${i + 1}</i><b>${esc(w)}</b></span>`).join('')}</div>
    <div class="w-seed-veil">${icon('eye')}<span>Hover to reveal</span></div></div>`;
}
// PIN pad popup, same dots + keypad as the lock screen (click or type).
// onPin(pin, ctl) runs on confirm: return a string to show it as an error (dots
// shake and clear), or nothing to carry on. ctl.head() retitles the popup for a
// next step, ctl.done() stops the keyboard capture before the popup is reused.
function pinPad(title, sub, onPin) {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'back', '0', 'go'];
  const m = modal(`
    <div class="w-wz-head"><h4 id="wPinTtl">${esc(title)}</h4>
      <div class="w-wz-sub" id="wPinSub">${esc(sub)}</div></div>
    <div class="pin-dots w-pin-dots" id="wPinDots"><span></span><span></span><span></span><span></span></div>
    <p class="w-err w-pin-err" id="wErr"></p>
    <div class="keypad w-pin-pad" id="wPinPad">${keys.map((k) => k === 'back'
      ? `<button type="button" class="key fn" data-k="back" title="Backspace">${icon('backspace')}</button>`
      : k === 'go' ? `<button type="button" class="key go" data-k="go" title="Enter">${icon('chevron')}</button>`
        : `<button type="button" class="key" data-k="${k}">${k}</button>`).join('')}</div>`, 'w-pin');
  let buf = '', busy = false;
  const dots = () => {
    const box = $('#wPinDots'); if (!box) return;
    const n = Math.min(Math.max(4, buf.length), 8);
    while (box.children.length < n) { const sp = document.createElement('span'); if (box.children.length >= 4) sp.className = 'extra'; box.append(sp); }
    while (box.children.length > n) box.lastElementChild.remove();
    [...box.children].forEach((sp, k) => {
      const on = k < buf.length;
      if (on && !sp.classList.contains('on')) { sp.classList.remove('off'); sp.classList.add('on'); }
      else if (!on && sp.classList.contains('on')) { sp.classList.remove('on'); sp.classList.add('off'); }
    });
  };
  const onKey = (e) => {
    if (!m.isConnected || !$('#wPinPad') || !m.contains($('#wPinPad'))) { document.removeEventListener('keydown', onKey, true); return; }
    if (/^\d$/.test(e.key)) { e.preventDefault(); press(e.key); }
    else if (e.key === 'Backspace') { e.preventDefault(); press('back'); }
    else if (e.key === 'Enter') { e.preventDefault(); press('go'); }
  };
  document.addEventListener('keydown', onKey, true);
  const ctl = {
    m,
    head(t, s2) { const a = $('#wPinTtl'), b = $('#wPinSub'); if (a) a.textContent = t; if (b) b.textContent = s2; },
    done() { document.removeEventListener('keydown', onKey, true); },
  };
  const submit = async () => {
    if (busy) return;
    const err = $('#wErr');
    if (buf.length < 4) { err.textContent = 'PIN must be at least 4 digits'; return; }
    busy = true;
    const pin = buf;
    let msg;
    try { msg = await onPin(pin, ctl); } catch (e) { msg = (e && e.message) || 'Something went wrong'; }
    buf = ''; busy = false;
    if (!m.isConnected || !m.contains($('#wPinPad'))) return;
    dots();
    if (msg) {
      $('#wErr').textContent = msg;
      const box = $('#wPinDots'); if (box) { box.classList.remove('shake'); void box.offsetWidth; box.classList.add('shake'); }
    }
  };
  function press(k) {
    if (busy) return;
    const err = $('#wErr'); if (err) err.textContent = '';
    if (k === 'go') { submit(); return; }
    if (k === 'back') buf = buf.slice(0, -1);
    else if (/^\d$/.test(k) && buf.length < 8) buf += k;
    dots();
  }
  $('#wPinPad').addEventListener('click', (e) => { const b = e.target.closest('[data-k]'); if (b) { press(b.dataset.k); b.blur(); } });
  return m;
}
function revealSeed(walletId) {
  pinPad('Show seed phrase', 'Enter your PIN. Anyone with these words can take everything in this wallet — never type them into a website or send them to anyone.', async (pin, ctl) => {
    const m = ctl.m;
    let r;
    try { r = await W('reveal', { walletId, pin }); } catch (e) { r = { ok: false, error: (e && e.message) || 'Wrong PIN' }; }
    if (!r || typeof r !== 'object') r = { ok: false, error: 'Wrong PIN' };
    if (!m.isConnected) { r.mnemonic = null; r.moneroSeed = null; return; }
    if (!r.ok) return r.error || 'Wrong PIN';
    ctl.done();
    m.classList.remove('w-pin');                     // the word list may need to scroll
    m.innerHTML = `<button class="w-x" data-close>${icon('x')}</button><div class="w-wz-head"><h4>Seed phrase</h4></div>
      <p class="muted" style="margin-top:10px">Write these ${r.mnemonic.split(' ').length} words down in order and keep them offline. They restore this wallet's Bitcoin, Ethereum, Solana, BNB, TRON and TON in this app or any standard wallet (MetaMask, Phantom, Trust, TronLink…).</p>
      ${seedGrid(r.mnemonic)}
      ${r.moneroSeed ? `
      <p class="muted" style="margin-top:16px;font-weight:700;color:#fff">Monero (XMR) seed · 25 words</p>
      <p class="muted">Monero uses its own seed. These 25 words restore your XMR in any Monero wallet (Feather, Cake, Monero GUI). The words above do not cover Monero.</p>
      ${seedGrid(r.moneroSeed)}` : ''}
      <div class="w-modal-foot"><button class="btn" id="wHide">Hide</button></div>`;
    m.querySelector('[data-close]').onclick = closeModal;
    $('#wHide').onclick = closeModal;
    r.mnemonic = null; r.moneroSeed = null;
  });
}
// Settings > Change PIN: current PIN, new PIN, new PIN again, all on the pad.
function changePinFlow() {
  let step = 0, cur = '', next = '';
  const first = () => { step = 0; cur = ''; next = ''; };
  pinPad('Change PIN', 'Enter your current PIN.', async (pin, ctl) => {
    if (step === 0) { cur = pin; step = 1; ctl.head('New PIN', 'Choose a new PIN, 4 to 8 digits.'); return; }
    if (step === 1) { next = pin; step = 2; ctl.head('Confirm new PIN', 'Enter the new PIN once more.'); return; }
    if (pin !== next) { step = 1; next = ''; ctl.head('New PIN', 'Choose a new PIN, 4 to 8 digits.'); return 'Those did not match. Choose the new PIN again.'; }
    let r;
    try { r = await warden.auth.change(cur, next); } catch (e) { r = { ok: false, error: (e && e.message) || 'Could not change PIN' }; }
    first();
    if (!r || !r.ok) { ctl.head('Change PIN', 'Enter your current PIN.'); return (r && r.error) || 'Could not change PIN'; }
    ctl.done(); closeModal();
    toast('PIN changed'); logEvent('ok', 'PIN changed');
  });
}
window.changePinFlow = changePinFlow;
async function newWallet() {
  const r = await W('create', {});
  if (!r.ok) { toast(r.error, 'bad'); return; }
  const m = modal(`<h3>New wallet created</h3>
    <p class="muted">This is its new, random seed phrase. Write it down now and keep it offline. You can see it again later with your PIN.</p>
    ${seedGrid(r.mnemonic)}
    <div class="w-modal-foot"><button class="btn primary" id="wSaved">I saved it</button></div>`);
  $('#wSaved').onclick = () => switchedAccount(r.state);
  m.querySelector('[data-close]').onclick = () => switchedAccount(r.state);
}
function importWallet(replaceAuto) {
  modal(`<h3>Import seed phrase</h3>
    <p class="muted">Paste a 12 or 24 word seed phrase. It is encrypted on this PC and never sent anywhere.</p>
    <form id="wImpForm" class="w-form col">
      <input class="input" id="wImpName" placeholder="Wallet name" maxlength="32">
      <textarea class="input" id="wImpSeed" rows="3" placeholder="word1 word2 word3 …" spellcheck="false" autocomplete="off"></textarea>
      <button class="btn primary" type="submit">Import</button>
    </form><p class="w-err" id="wErr"></p>`);
  $('#wImpForm').onsubmit = async (e) => {
    e.preventDefault();
    const r = await W('import', { name: $('#wImpName').value.trim(), mnemonic: $('#wImpSeed').value, replaceAuto: replaceAuto === true });
    if (!r.ok) { $('#wErr').textContent = r.error; return; }
    toast('Wallet imported'); switchedAccount(r.state);
  };
}

// First run, right after the PIN is chosen: create, import or skip. A wallet
// already exists by then (every install makes its own), so "create" and "skip"
// keep it and "import" swaps it for the user's own.
function walletWelcome() {
  const opt = (act, ic, title, desc, i) => `<button class="w-wel-opt" data-wel="${act}" style="--i:${i}"><span class="w-wel-ic">${icon(ic)}</span>
    <span class="w-wel-txt"><b>${title}</b><span>${desc}</span></span><span class="w-wel-go">${icon('chevron')}</span></button>`;
  const m = modal(`<div class="w-wz-head"><div class="w-wz-kick">Welcome</div><h4>Set up your wallet</h4></div>
    <p class="muted" style="margin-top:8px">Pick how you want to start. You can add more wallets later from the account menu.</p>
    <div class="w-wel-list">
      ${opt('create', 'plus', 'Create a new wallet', 'A fresh 12-word wallet made on this PC.', 0)}
      ${opt('import', 'key', 'Import a wallet', 'Bring your own in with its seed phrase.', 1)}
      ${opt('skip', 'bolt', 'Skip for now', 'Start right away and back it up later.', 2)}
    </div>`, 'w-welcome');
  const act = async (a) => {
    if (a === 'import') { closeModal(); setTimeout(() => importWallet(true), 240); return; }
    if (a === 'skip') { closeModal(); toast('Wallet ready. Back up its seed phrase from the account menu when you can.'); return; }
    let id = null; try { const st = await W('state'); id = (st.state || st).active.wallet; } catch {}
    m.innerHTML = `<button class="w-x" data-close>${icon('x')}</button><div class="w-wel-done"><span class="w-wel-tick">${icon('check')}</span>
      <h4>Your wallet is ready</h4>
      <p class="muted">It was created on this PC and is protected by your PIN. Its seed phrase is the only way to restore it, so write it down before you put money in.</p></div>
      <div class="w-modal-foot w-wel-foot"><button class="btn" id="wWelLater">Later</button><button class="btn primary" id="wWelBack">Back up now</button></div>`;
    m.querySelector('[data-close]').onclick = closeModal;
    $('#wWelLater').onclick = () => { closeModal(); toast('You can back it up any time from the account menu.'); };
    $('#wWelBack').onclick = () => { closeModal(); if (id) setTimeout(() => revealSeed(id), 240); };
  };
  m.querySelectorAll('[data-wel]').forEach((b) => (b.onclick = () => act(b.dataset.wel)));
}
window.walletWelcome = walletWelcome;

// While a PIN pad, a seed phrase or the seed import box is on screen the window
// is hidden from screenshots and screen recording, even with that setting off.
(() => {
  let last = null, queued = false;
  const check = () => {
    queued = false;
    const on = !!document.querySelector('.w-seed, .w-pin, #wImpSeed');
    if (on !== last) { last = on; try { warden.win.sensitive(on); } catch {} }
  };
  new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(check); } }).observe(document.documentElement, { childList: true, subtree: true });
})();

// The same seed's Solana addresses as other wallets derive them (Exodus, Ledger/Trust).
function solExtra(ch) {
  const info = walletState.info, names = { exodus: 'Exodus', ledger: 'Ledger / Trust' };
  return (activeAcct()?.account?.addresses?.solAlt || []).map((x) => `<div class="w-addr-row">${coinIcon(info.tokens.find((t) => t.chain === 'sol' && !t.contract), 28)}
      <div><b>Solana · ${esc(names[x.kind] || x.kind)} address</b><span class="mono">${esc(x.address)}</span></div>
      <button class="w-icon-btn sm" data-open="${esc(ch.addrExplorer + x.address)}" title="View in block explorer">${icon('external')}</button>
      <button class="w-icon-btn sm" data-copy="${esc(x.address)}" title="Copy">${icon('copy')}</button></div>`).join('');
}
function openAddresses() {
  const info = walletState.info;
  const seen = new Set();
  const rows = Object.entries(info.chains).map(([c, ch]) => {
    const a = addrOf(c);
    return `<div class="w-addr-row">${coinIcon(info.tokens.find((t) => t.chain === c && !t.contract), 28)}
      <div><b>${esc(ch.name)}</b><span class="mono">${esc(a)}</span></div>
      <button class="w-icon-btn sm" data-open="${esc(ch.addrExplorer + a)}" title="View in block explorer">${icon('external')}</button>
      <button class="w-icon-btn sm" data-copy="${esc(a)}" title="Copy">${icon('copy')}</button></div>` + (c === 'sol' ? solExtra(ch) : '');
  }).join('');
  const m = modal(`<h3>Your addresses</h3><p class="muted">Ethereum and BNB Smart Chain share one address. Send each coin only on its own network. Solana has extra addresses because other wallets place the same seed phrase on a different one; all of them count toward your balance.</p><div class="w-addr-list">${rows}</div>`, 'wide');
  m.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = () => copy(b.dataset.copy)));
  m.querySelectorAll('[data-open]').forEach((b) => (b.onclick = () => warden.openExternal(b.dataset.open)));
}

// ---------- receive ----------
async function openReceive(tokenId) {
  const info = walletState.info;
  const t = tokById(tokenId) || info.tokens[0];
  const opts = info.tokens.map((x) => tokOption(x, x.id === t.id)).join('');
  const m = modal(`<h3>Receive</h3>
    <select class="input" id="wRecvTok">${opts}</select>
    <div class="w-qr" id="wQr"></div>
    <div class="w-recv-addr"><span class="mono" id="wRecvAddr"></span><button class="w-icon-btn" id="wRecvCopy">${icon('copy')}</button></div>
    <p class="w-warn" id="wRecvWarn"></p>`);
  const paint = async () => {
    const tok = tokById($('#wRecvTok').value);
    const a = addrOf(tok.chain);
    $('#wRecvAddr').textContent = a;
    $('#wRecvWarn').textContent = `Only send ${tok.symbol} on ${info.chains[tok.chain].name} to this address. Other networks can lose the funds.`;
    $('#wQr').innerHTML = '';
    try {
      const q = await W('qr', { text: a });
      if (q && q.dataUrl) $('#wQr').innerHTML = `<img alt="QR code" src="${q.dataUrl}">`;
    } catch (_) { /* address + copy still work without the QR */ }
  };
  $('#wRecvTok').onchange = paint;
  $('#wRecvCopy').onclick = () => copy($('#wRecvAddr').textContent);
  paint();
}

// ---------- send ----------
const send = { tokenId: null, to: '', amount: '', inUsd: false, max: false, fee: { level: 'normal' }, feeOpts: null, quoteId: null, review: null };
const WIZ = ['token', 'to', 'amount', 'fee', 'review'];
let wizIdx = 0, wizRO = null, activeStep = null, wizAnimating = false;
const BACK_SVG = '<svg viewBox="0 0 12 12" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7.5 2.5 4 6l3.5 3.5"/></svg>';

function openSend(tokenId) {
  const info = walletState.info;
  const held = info.tokens.filter((t) => BigInt(walletState.balances[t.id] || 0) > 0n);
  send.tokenId = tokenId || held[0]?.id || info.tokens[0].id;
  send.to = ''; send.amount = ''; send.inUsd = false; send.max = false; send.fee = { level: 'normal' }; send.feeOpts = null; send.quoteId = null; send.review = null;
  wizIdx = 0;
  const box = modal('<div class="w-wizard" id="wWizard"><div class="w-steps" id="wSteps"></div></div><div class="w-dots-row" id="wDots"></div>', 'wide w-send w-wiz');
  // keep the sheet height tied to the active step so every resize (async fees, custom input…) eases smoothly
  activeStep = null; wizAnimating = false;
  wizRO = new ResizeObserver(() => {
    const wiz = $('#wWizard');
    if (wiz && activeStep && activeStep.isConnected && !wizAnimating) wiz.style.height = activeStep.offsetHeight + 'px';
  });
  goStep(0, 0);
}
function observeStep(el) { if (wizRO) { wizRO.disconnect(); wizRO.observe(el); } }

function renderWizDots() {   // was renderDots — renamed to not clobber app.js's PIN-dots renderDots()
  const d = $('#wDots'); if (!d) return;
  d.innerHTML = WIZ.map((_, i) => `<span class="w-dot ${i === wizIdx ? 'on' : ''} ${i < wizIdx ? 'done' : ''}"></span>`).join('');
}
function stepErr(msg) { const e = $('#wErr'); if (e) e.textContent = msg || ''; }
function focusStep(name) {
  if (name === 'to') setTimeout(() => $('#wTo')?.focus(), 30);
  else if (name === 'amount') setTimeout(() => $('#wAmt')?.focus(), 30);
}
function rebuildStep() {
  const host = $('#wSteps'); const el = host && host.firstElementChild; if (!el) return;
  el.innerHTML = buildStep(WIZ[wizIdx]); wireStep(WIZ[wizIdx], el);
}

// swipe between steps: insides slide left/right while the sheet height eases to fit
function goStep(idx, dir) {
  const host = $('#wSteps'), wiz = $('#wWizard'); if (!host || !wiz) return;
  wizIdx = idx;
  while (host.children.length > 1) host.firstElementChild.remove(); // drop any mid-swipe leftover
  const old = host.firstElementChild;
  const neu = document.createElement('div');
  neu.className = 'w-step';
  neu.innerHTML = buildStep(WIZ[idx]);
  host.appendChild(neu);
  wireStep(WIZ[idx], neu);
  renderWizDots();
  if (dir === 0 || !old) {
    if (old) old.remove();
    activeStep = neu; wizAnimating = false;
    wiz.style.height = neu.offsetHeight + 'px';   // fixed px (never auto) so later changes can ease
    observeStep(neu);
    focusStep(WIZ[idx]);
    return;
  }
  wizAnimating = true;
  const h0 = wiz.offsetHeight;
  // stack both slides so only the content swipes; the sheet itself never jumps
  [old, neu].forEach((s) => { s.style.position = 'absolute'; s.style.top = '0'; s.style.left = '0'; s.style.width = '100%'; });
  const h1 = neu.offsetHeight;
  neu.style.transition = 'none'; old.style.transition = 'none';
  neu.style.transform = `translateX(${dir * 100}%)`; old.style.transform = 'translateX(0)';
  wiz.style.height = h0 + 'px';
  void neu.offsetWidth; // flush the start state
  requestAnimationFrame(() => {
    neu.style.transition = ''; old.style.transition = '';
    wiz.style.height = h1 + 'px';                 // height eases in step with the swipe
    neu.style.transform = 'translateX(0)';
    old.style.transform = `translateX(${-dir * 100}%)`;
  });
  setTimeout(() => {
    if (old.parentNode) old.remove();
    neu.style.position = ''; neu.style.transform = ''; neu.style.transition = '';
    activeStep = neu; wizAnimating = false;
    wiz.style.height = neu.offsetHeight + 'px';   // settle to the true height (eases if async content grew it)
    observeStep(neu);
    focusStep(WIZ[idx]);
  }, 340);
}

function navNext() {
  if (WIZ[wizIdx] === 'token') return goStep(1, 1);
  if (WIZ[wizIdx] === 'to') { if (!send.to) return stepErr('Paste a recipient address'); return goStep(2, 1); }
  if (WIZ[wizIdx] === 'amount') { if (!send.max && !(parseFloat(send.amount) > 0)) return stepErr('Enter an amount'); return goStep(3, 1); }
}
function navBack() { if (wizIdx > 0) goStep(wizIdx - 1, -1); }

function buildStep(name) {
  const info = walletState.info;
  const t = tokById(send.tokenId);
  const price = walletState.prices[t.id]?.usd;
  const back = `<button type="button" class="w-wz-back" data-back>${BACK_SVG}Back</button>`;
  if (name === 'token') {
    // only coins you hold or keep in your list (plus whatever's already picked)
    const avail = info.tokens.filter((x) => BigInt(walletState.balances[x.id] || 0) > 0n || walletState.shown.has(x.id) || x.id === send.tokenId);
    const opts = avail.map((x) => tokOption(x, x.id === t.id, mask(fmtAmt(unitsNum(walletState.balances[x.id] || 0, x.decimals))))).join('');
    return `<div class="w-wz-head"><span class="w-wz-kick">Asset</span><h4>What are you sending?</h4></div>
      <select class="input" id="wSendTok">${opts}</select>
      <button type="button" class="btn primary w-wz-go" data-next>Continue</button>`;
  }
  if (name === 'to') {
    return `${back}<div class="w-wz-head"><span class="w-wz-kick">To</span><h4>Recipient address</h4></div>
      <input class="input mono" id="wTo" placeholder="Paste ${esc(info.chains[t.chain].name)} address" value="${esc(send.to)}" spellcheck="false">
      <p class="w-err" id="wErr"></p>
      <button type="button" class="btn primary w-wz-go" data-next>Next</button>`;
  }
  if (name === 'amount') {
    const bal = unitsNum(walletState.balances[t.id] || 0, t.decimals);
    return `${back}<div class="w-wz-head"><span class="w-wz-kick">Amount</span><h4>How much ${esc(t.symbol)}?</h4><div class="w-wz-sub">Balance ${fmtAmt(bal)} ${esc(t.symbol)}</div></div>
      <div class="w-amount">
        <input class="input" id="wAmt" inputmode="decimal" placeholder="0" value="${esc(send.max ? 'Max' : send.amount)}">
        <button type="button" class="w-chip ${send.inUsd ? 'on' : ''}" id="wUnit" ${price ? '' : 'disabled title="No USD price for this token"'}>${send.inUsd ? 'USD' : esc(t.symbol)}</button>
        <button type="button" class="w-chip ${send.max ? 'on' : ''}" id="wMax">Max</button>
      </div>
      <div class="muted small w-conv" id="wConv"></div>
      <p class="w-err" id="wErr"></p>
      <button type="button" class="btn primary w-wz-go" data-next>Next</button>`;
  }
  if (name === 'fee') {
    return `${back}<div class="w-wz-head"><span class="w-wz-kick">Network fee</span><h4>Choose a speed</h4></div>
      <div class="w-fees" id="wFees"><span class="muted small">Loading fee options…</span></div>
      <div id="wCustomFee"></div>
      <p class="w-err" id="wErr"></p>
      <button type="button" class="btn primary w-wz-go" id="wReview">Review</button>`;
  }
  // review / sign
  const rv = send.review;
  const price2 = walletState.prices[t.id]?.usd || 0;
  const feePrice = walletState.prices[rv.feeTokenId]?.usd || 0;
  const amtUsd = (+rv.amount) * price2, feeUsd = (+rv.fee) * feePrice;
  const same = rv.symbol === rv.feeSymbol;
  return `${back}<div class="w-review-amt">${coinIcon(t, 44)}<div><b>${fmtAmt(+rv.amount)} ${esc(rv.symbol)}</b><span>${price2 ? fmtUsd(amtUsd) : ''}</span></div></div>
    <dl class="w-review">
      <dt>Network</dt><dd>${esc(rv.network)}</dd>
      <dt>To</dt><dd class="mono to">${esc(rv.to)}</dd>
      <dt>Network fee</dt><dd>${fmtAmt(+rv.fee)} ${esc(rv.feeSymbol)}${feePrice ? ` · ${fmtUsd(feeUsd)}` : ''}<span class="muted small">${esc(rv.feeNote || '')}${rv.maxFee && rv.maxFee !== rv.fee ? ` · at most ${fmtAmt(+rv.maxFee)} ${esc(rv.feeSymbol)}` : ''}</span></dd>
      <dt>Total</dt><dd><b>${same ? `${fmtAmt(+rv.amount + +rv.fee)} ${esc(rv.symbol)}` : `${fmtAmt(+rv.amount)} ${esc(rv.symbol)} + ${fmtAmt(+rv.fee)} ${esc(rv.feeSymbol)}`}</b>${price2 ? ` · ${fmtUsd(amtUsd + feeUsd)}` : ''}</dd>
    </dl>
    <p class="w-warn">Check the address. Blockchain transfers can't be undone. <span id="wExp"></span></p>
    <p class="w-err" id="wErr"></p>
    <button type="button" class="btn primary w-wz-go" id="wSign">Sign &amp; send</button>`;
}

function wireStep(name, el) {
  el.querySelector('[data-back]')?.addEventListener('click', navBack);
  el.querySelector('[data-next]')?.addEventListener('click', navNext);
  const t = tokById(send.tokenId);
  const price = walletState.prices[t.id]?.usd;
  if (name === 'token') {
    $('#wSendTok').onchange = () => { send.tokenId = $('#wSendTok').value; send.max = false; send.amount = ''; send.fee = { level: 'normal' }; send.feeOpts = null; };
  } else if (name === 'to') {
    $('#wTo').oninput = () => { send.to = $('#wTo').value.trim(); stepErr(''); };
    $('#wTo').addEventListener('paste', () => setTimeout(() => { send.to = $('#wTo').value.trim(); }, 0));
    $('#wTo').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); navNext(); } });
  } else if (name === 'amount') {
    const conv = () => {
      const v = parseFloat($('#wAmt').value);
      $('#wConv').textContent = send.max ? `Sends your whole ${t.symbol} balance${t.contract ? '' : ' minus the fee'}` :
        !price || !v ? '' : send.inUsd ? `≈ ${fmtAmt(v / price)} ${t.symbol}` : `≈ ${fmtUsd(v * price)}`;
    };
    $('#wAmt').oninput = () => { send.max = false; $('#wMax').classList.remove('on'); send.amount = $('#wAmt').value.replace(',', '.'); stepErr(''); conv(); };
    $('#wAmt').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); navNext(); } });
    $('#wUnit').onclick = () => {
      if (!price) return;
      const v = parseFloat($('#wAmt').value);
      send.inUsd = !send.inUsd;
      if (v && !send.max) send.amount = send.inUsd ? (v * price).toFixed(2) : String(+(v / price).toFixed(Math.min(8, t.decimals)));
      rebuildStep(); $('#wAmt')?.focus();
    };
    $('#wMax').onclick = () => { send.max = !send.max; rebuildStep(); };
    conv();
  } else if (name === 'fee') {
    loadFees(t);
    $('#wReview').onclick = () => doQuote();
  } else if (name === 'review') {
    wireReview();
  }
}

async function loadFees(t) {
  if (!send.feeOpts || send.feeOpts.tokenId !== t.id) {
    const r = await W('feeOptions', { tokenId: t.id });
    if (!r.ok) { $('#wFees').innerHTML = `<span class="w-err">${esc(r.error)}</span>`; return; }
    send.feeOpts = { ...r.options, tokenId: t.id };
  }
  paintFees();
}
// round a fee to a sensible precision for its magnitude
const feeRound = (v) => (v >= 100 ? Math.round(v) : v >= 10 ? Math.round(v * 10) / 10 : Math.round(v * 100) / 100);

// min/max range + how a slider value maps to a fee, per chain's fee model
function feeSliderCfg(o) {
  if (o.unit === 'gwei' && o.kind === '1559') {
    const base = +o.base || 0.1, fMax = +o.levels.fast.max, tip = o.levels.normal.tip;
    const lo = Math.max(0.1, feeRound(base));
    const hi = Math.max(feeRound(fMax * 3), lo + 1);
    return { lo, hi, unit: 'gwei', def: +o.levels.normal.max, toFee: (v) => ({ max: String(v), tip }) };
  }
  if (o.unit === 'gwei') { // legacy gas price
    const n = +o.levels.normal.gasPrice, f = +o.levels.fast.gasPrice;
    const lo = Math.max(0.1, feeRound(n * 0.25)), hi = Math.max(feeRound(f * 3), lo + 1);
    return { lo, hi, unit: 'gwei', def: n, toFee: (v) => ({ gasPrice: String(v) }) };
  }
  // single-number units: sat/vB, µlamports/CU, TRX fee limit
  const slow = +o.levels.slow, norm = +o.levels.normal, fast = +o.levels.fast;
  const lo = feeRound(slow > 1 ? Math.max(1, slow * 0.5) : Math.max(0.1, slow || 0.1));
  const hi = Math.max(feeRound(fast * 4), lo + 5);
  return { lo, hi, unit: o.unit, def: norm, toFee: (v) => String(v) };
}

function paintFees() {
  const o = send.feeOpts, el = $('#wFees'); if (!el || !o) return;
  const cfEl = $('#wCustomFee'); if (cfEl) cfEl.innerHTML = '';
  if (o.fixed) { el.innerHTML = `<span class="muted small">${esc(o.note || 'TON fees are fixed by the network (about 0.005 TON).')}</span>`; return; }

  const cfg = feeSliderCfg(o);
  // current slider value — from an earlier custom pick, else the network's normal
  let cur;
  if (send.fee.level === 'custom') {
    const c = send.fee.custom;
    cur = +(typeof c === 'object' ? (c.max ?? c.gasPrice ?? cfg.def) : c);
  } else cur = +cfg.def;
  cur = Math.min(cfg.hi, Math.max(cfg.lo, cur || +cfg.def));
  const commit = (v) => { send.fee = { level: 'custom', custom: cfg.toFee(v) }; };
  commit(cur); // the fee is always whatever the slider sits on — fully freeform

  el.innerHTML = `<div class="w-fs" id="wFs">
      <div class="w-fs-val"><b id="wFsNum">${cur}</b> <span>${esc(cfg.unit)}</span></div>
      <div class="w-fs-rail" id="wFsRail"><div class="w-fs-fill" id="wFsFill"></div><div class="w-fs-knob" id="wFsKnob"></div></div>
      <div class="w-fs-ends"><span>${cfg.lo} min</span><span>${cfg.hi} max</span></div>
    </div>`;
  const fs = $('#wFs'), rail = $('#wFsRail'), fill = $('#wFsFill'), knob = $('#wFsKnob'), num = $('#wFsNum');
  const place = (frac) => { const l = `calc(${(frac * 100).toFixed(2)}% - ${(frac * 18 - 9).toFixed(2)}px)`; knob.style.left = l; fill.style.width = l; };
  const fracOf = (v) => Math.min(1, Math.max(0, (v - cfg.lo) / (cfg.hi - cfg.lo)));
  const valOf = (frac) => feeRound(cfg.lo + frac * (cfg.hi - cfg.lo));
  const setFrac = (frac) => { const v = valOf(frac); place(frac); num.textContent = v; commit(v); };
  place(fracOf(cur));

  const fx = (x) => { const r = rail.getBoundingClientRect(); return Math.min(1, Math.max(0, (x - r.left) / r.width)); };
  let drag = false;
  rail.addEventListener('pointerdown', (e) => { drag = true; fs.classList.add('no-anim'); try { rail.setPointerCapture(e.pointerId); } catch (_) {} setFrac(fx(e.clientX)); e.preventDefault(); });
  rail.addEventListener('pointermove', (e) => { if (drag) setFrac(fx(e.clientX)); });
  const end = () => { if (drag) { drag = false; fs.classList.remove('no-anim'); } };
  rail.addEventListener('pointerup', end);
  rail.addEventListener('pointercancel', end);
}
function renderCustom(o) {
  const cf = $('#wCustomFee'); if (!cf) return;
  if (send.fee.level !== 'custom') { cf.innerHTML = ''; return; }
  if (o.unit === 'gwei' && o.kind === '1559') {
    cf.innerHTML = `<div class="w-form"><input class="input" id="cfMax" value="${esc(send.fee.custom.max)}" placeholder="Max fee (gwei)"><input class="input" id="cfTip" value="${esc(send.fee.custom.tip)}" placeholder="Priority (gwei)"></div><div class="muted small">Max fee per gas · priority tip per gas, in gwei. Base fee now ${(+o.base).toFixed(3)} gwei.</div>`;
    $('#cfMax').oninput = () => (send.fee.custom.max = $('#cfMax').value.trim());
    $('#cfTip').oninput = () => (send.fee.custom.tip = $('#cfTip').value.trim());
  } else if (o.unit === 'gwei') {
    cf.innerHTML = `<div class="w-form"><input class="input" id="cfGp" value="${esc(send.fee.custom.gasPrice)}" placeholder="Gas price (gwei)"></div>`;
    $('#cfGp').oninput = () => (send.fee.custom.gasPrice = $('#cfGp').value.trim());
  } else {
    const hint = { 'sat/vB': 'satoshis per virtual byte', 'µlamports/CU': 'priority fee in micro-lamports per compute unit', 'TRX fee limit': 'most TRX this token transfer may burn' }[o.unit] || o.unit;
    cf.innerHTML = `<div class="w-form"><input class="input" id="cfV" value="${esc(send.fee.custom)}" placeholder="${esc(o.unit)}"></div><div class="muted small">${esc(hint)}</div>`;
    $('#cfV').oninput = () => (send.fee.custom = $('#cfV').value.trim());
  }
}
function defaultCustom(o) {
  const n = o.levels.normal;
  if (o.unit === 'gwei') return typeof n === 'object' && n.gasPrice ? { gasPrice: n.gasPrice } : { max: n.max, tip: n.tip };
  return String(n);
}

async function doQuote() {
  const t = tokById(send.tokenId);
  const price = walletState.prices[t.id]?.usd;
  let amount = send.amount;
  if (!send.max && send.inUsd) {
    const v = parseFloat(amount);
    if (!v || !price) return stepErr('Enter an amount');
    amount = (v / price).toFixed(Math.min(t.decimals, 12)).replace(/\.?0+$/, '');
  }
  const btn = $('#wReview'); if (btn) { btn.disabled = true; btn.textContent = 'Preparing…'; }
  const fee = send.fee.level === 'custom' ? { custom: send.fee.custom } : { level: send.fee.level };
  const r = await W('quote', { tokenId: t.id, to: send.to, amount, max: send.max, fee });
  if (!r.ok) { if (btn) { btn.disabled = false; btn.textContent = 'Review'; } return stepErr(r.error); }
  send.quoteId = r.quoteId; send.review = r.review;
  goStep(4, 1);
}

function wireReview() {
  const rv = send.review;
  let left = rv.expiresIn;
  const tick = setInterval(() => {
    left--; const e = $('#wExp');
    if (!e) return clearInterval(tick);          // step left the DOM (back / closed)
    e.textContent = left > 0 ? `Quote valid for ${left}s.` : 'Quote expired.';
    if (left <= 0) { clearInterval(tick); const s = $('#wSign'); if (s) s.disabled = true; }
  }, 1000);
  const sign = $('#wSign');
  sign.onclick = async () => {
    sign.disabled = true; sign.textContent = 'Signing…';
    const r = await W('sign', { quoteId: send.quoteId });
    clearInterval(tick);
    if (!r.ok) { stepErr(r.error); sign.disabled = false; sign.textContent = 'Sign & send'; return; }
    showSent(rv, r);
  };
}

function showSent(rv, r) {
  const back = document.getElementById('wModal');
  const box = back ? back.querySelector('.w-modal') : null;
  if (!box) return;
  if (modalPixels) { try { modalPixels.destroy(); } catch (_) {} modalPixels = null; }
  box.innerHTML = `<button class="w-x" data-close>${icon('x')}</button>
    <div class="w-done">${icon('check')}<div class="w-done-ttl">Sent</div><p class="muted">${fmtAmt(+rv.amount)} ${esc(rv.symbol)} is on its way to ${esc(short(rv.to))}.</p>
    <p class="mono small w-hash">${esc(r.hash)}</p>
    <div class="w-modal-foot"><button class="btn" id="wExplorer">${icon('external')}View on explorer</button><button class="btn primary" id="wDone">Done</button></div></div>`;
  const usd = (parseFloat(rv.amount) || 0) * (walletState.prices[rv.tokenId]?.usd || 0);
  holdOut(rv.tokenId, rv.amount, r.hash);
  const closeFx = () => { closeModal(); if (state.view === 'wallet') paintWallet(); setTimeout(() => { if ($('#wBalance') && animOn('animSend')) cashBurst(usd || parseFloat(rv.amount) || 0, 'out'); }, 180); };
  box.querySelector('[data-close]').onclick = closeFx;
  if (window.mountPixels && animOn('animBackground')) { try { modalPixels = window.mountPixels(box); } catch (_) {} }
  $('#wDone').onclick = closeFx;
  $('#wExplorer').onclick = () => warden.openExternal(r.explorer);
  setTimeout(() => refreshBalances(false), 5000);
  historyChanged();
}

// ---------- swap ----------
// Other services find the route (see src/wallet/swap.js); this is the screen.
const SW_CHAINS = { eth: 'Ethereum', bsc: 'BNB Chain', sol: 'Solana', btc: 'Bitcoin', tron: 'TRON' };
const SW_FROM = ['eth', 'bsc', 'sol', 'btc', 'tron'];
const SW_NATIVE = { eth: '0x0000000000000000000000000000000000000000', bsc: '0x0000000000000000000000000000000000000000', sol: '11111111111111111111111111111111', btc: 'bitcoin', tron: 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb' };
let sw = null;

const swWalletTok = (d) => d && walletState.info.tokens.find((t) => t.chain === d.chain && (t.contract ? t.contract.toLowerCase() === String(d.address).toLowerCase() : d.address === SW_NATIVE[d.chain]));
const swAsDir = (t) => ({ chain: t.chain, address: t.contract || SW_NATIVE[t.chain], symbol: t.symbol, name: t.name, decimals: t.decimals, price: walletState.prices[t.id]?.usd || 0, logo: null });
function swIcon(d, size) {
  const wt = d.id ? d : swWalletTok(d);
  if (wt && !wt.custom) return coinIcon(wt, size);
  return swLogo(d.logo, d.symbol, size);
}
const swLogoCache = new Map();
function swLogo(url, name, size) {
  const have = url && swLogoCache.get(url);
  return `<span class="sw-logo ${have ? 'has' : ''}" style="width:${size}px;height:${size}px;font-size:${Math.round(size * 0.42)}px${have ? `;background-image:url(&quot;${have}&quot;)` : ''}" ${have ? 'data-done="1"' : ''} data-logo="${esc(url || '')}">${esc(String(name || '?').slice(0, 1).toUpperCase())}</span>`;
}
function swLoadLogos(root) {
  root.querySelectorAll('[data-logo]:not([data-done])').forEach((el) => {
    el.dataset.done = '1';
    const url = el.dataset.logo; if (!url) return;
    W('logo', { url }).then((r) => { if (r && r.ok && r.data) swLogoCache.set(url, r.data); if (r && r.ok && r.data && el.isConnected) { el.style.backgroundImage = `url("${r.data}")`; el.classList.add('has'); } }).catch(() => {});
  });
}
const swNum = (x, max = 6) => { const n = Number(x) || 0; return n === 0 ? '0' : n.toLocaleString('en-US', { maximumFractionDigits: n >= 1000 ? 2 : n >= 1 ? Math.min(4, max) : max, maximumSignificantDigits: n < 1 ? 6 : undefined }); };
const swBal = (id) => { const t = tokById(id); return t ? unitsNum(walletState.balances[id] || 0, t.decimals) : 0; };
const swTime = (s) => (!s ? 'A few seconds' : s < 90 ? `About ${Math.max(5, Math.round(s / 5) * 5)} seconds` : `About ${Math.round(s / 60)} minutes`);

async function openSwap(fromId) {
  const info = walletState.info;
  const can = info.tokens.filter((t) => SW_FROM.includes(t.chain));
  let from = can.find((t) => t.id === fromId);
  if (!from) from = can.slice().sort((a, b) => usdOf(b.id) - usdOf(a.id))[0] || can[0];
  if (!from) { toast('No swappable coins in this wallet', 'bad'); return; }
  sw = { from: from.id, to: null, amount: '', slippage: 0.005, options: null, pick: null, quote: null, quoteId: null, at: 0, loading: false, err: null, seq: 0, timer: null, refresh: null, busy: false, view: 'main' };
  sw.box = modal('<div id="swBody"></div>', 'w-swap');
  swMain();
  swDefaultTo();
}
window.openSwap = openSwap;
async function swDefaultTo() {
  const f = tokById(sw.from), mine = sw;
  const wantNative = /^(USDT|USDC|DAI)$/i.test(f.symbol) || f.chain === 'btc';
  const r = await W('swapTokens', { chain: f.chain === 'btc' ? 'eth' : f.chain, q: wantNative ? '' : 'USDC', limit: 12 });
  if (sw !== mine || sw.to || !r.ok) return;
  sw.to = r.tokens.find((t) => (wantNative ? t.native : /^USDC$/i.test(t.symbol) && t.ok)) || r.tokens[0] || null;
  if ($('#swToBtn')) { swPaintTokens(); swQuoteSoon(0); }
}
const swAlive = () => sw && sw.box && sw.box.isConnected && $('#wModal') && $('#wModal').contains(sw.box);
function swStopTimers() { if (sw) { clearTimeout(sw.timer); clearTimeout(sw.refresh); } }

function swMain() {
  const body = sw.box.querySelector('#swBody');
  body.innerHTML = `
    <div class="w-wz-head"><div class="w-wz-kick">Swap</div><h4>Swap coins</h4></div>
    <div class="sw-card" id="swFromCard">
      <div class="sw-top"><span>You pay</span><button type="button" class="sw-bal" id="swBal"></button></div>
      <div class="sw-row"><button type="button" class="sw-tok" id="swFromBtn"></button><input class="sw-amt" id="swAmt" inputmode="decimal" placeholder="0" autocomplete="off" spellcheck="false" maxlength="24"></div>
      <div class="sw-bot"><span id="swFromNet"></span><span id="swFromUsd"></span></div>
    </div>
    <div class="sw-mid"><button type="button" class="sw-flip" id="swFlip" title="Switch the two coins">${icon('swap')}</button></div>
    <div class="sw-card">
      <div class="sw-top"><span>You get</span><span id="swVia"></span></div>
      <div class="sw-row"><button type="button" class="sw-tok" id="swToBtn"></button><div class="sw-out" id="swOut">0</div></div>
      <div class="sw-bot"><span id="swToNet"></span><span id="swToUsd"></span></div>
    </div>
    <div class="sw-info" id="swInfo"></div>
    <p class="w-err sw-err" id="swErr"></p>
    <button type="button" class="btn primary sw-go" id="swGo" disabled>Enter an amount</button>`;
  const amt = $('#swAmt');
  amt.value = sw.amount;
  amt.oninput = () => {
    let v = amt.value.replace(/,/g, '.').replace(/[^\d.]/g, ''); const i = v.indexOf('.');
    if (i >= 0) v = v.slice(0, i + 1) + v.slice(i + 1).replace(/\./g, '');
    if (v !== amt.value) amt.value = v;
    sw.amount = v; sw.quote = null; sw.err = null; swPaintQuote(); swQuoteSoon(450);
  };
  $('#swFromBtn').onclick = () => swPicker('from');
  $('#swToBtn').onclick = () => swPicker('to');
  $('#swBal').onclick = () => {
    const t = tokById(sw.from); let b = swBal(sw.from);
    if (!t.contract) b = Math.max(0, b - ({ eth: 0.004, bsc: 0.002, sol: 0.01, btc: 0.00003 }[t.chain] || 0));   // leave room for the network fee
    sw.amount = b > 0 ? String(Number(b.toFixed(Math.min(t.decimals, 8)))) : ''; amt.value = sw.amount; sw.quote = null; sw.err = null; swPaintQuote(); swQuoteSoon(0);
  };
  $('#swFlip').onclick = () => {
    const wt = swWalletTok(sw.to);
    if (!wt || !SW_FROM.includes(wt.chain)) { toast(sw.to ? `You can swap from ${sw.to.symbol} once it is in your wallet` : 'Pick the coin you want first'); return; }
    const oldFrom = tokById(sw.from);
    sw.from = wt.id; sw.to = swAsDir(oldFrom);
    if (sw.quote) sw.amount = String(Number(Number(sw.quote.toAmount).toFixed(8)));
    sw.quote = null; sw.err = null;
    $('#swFlip').classList.remove('spin'); void $('#swFlip').offsetWidth; $('#swFlip').classList.add('spin');
    amt.value = sw.amount; swPaintTokens(); swQuoteSoon(0);
  };
  $('#swGo').onclick = () => { if (sw.err) swQuoteSoon(0); else if (sw.quote) swConfirm(); };
  swPaintTokens();
  setTimeout(() => amt.focus(), 120);
}
function swTokBtn(d, net) {
  return d ? `${swIcon(d, 30)}<span class="sw-tok-t"><b>${esc(d.symbol)}</b></span>${icon('chevron')}` : `<span class="sw-tok-t"><b>Pick a coin</b></span>${icon('chevron')}`;
}
function swPaintTokens() {
  const f = tokById(sw.from);
  $('#swFromBtn').innerHTML = swTokBtn(f);
  $('#swToBtn').innerHTML = swTokBtn(sw.to);
  $('#swFromNet').textContent = 'on ' + SW_CHAINS[f.chain];
  $('#swToNet').textContent = sw.to ? 'on ' + SW_CHAINS[sw.to.chain] : '';
  $('#swBal').innerHTML = `Balance <b>${esc(swNum(swBal(sw.from)))}</b> <i>Max</i>`;
  swLoadLogos(sw.box);
  swPaintQuote();
}
function swPaintQuote() {
  if (!$('#swGo')) return;
  const f = tokById(sw.from), q = sw.quote, n = parseFloat(sw.amount) || 0, go = $('#swGo'), out = $('#swOut');
  const price = walletState.prices[sw.from]?.usd || 0;
  $('#swFromUsd').textContent = n ? (q && q.fromUsd ? fmtUsd(q.fromUsd) : price ? fmtUsd(n * price) : '') : '';
  out.classList.toggle('load', sw.loading && !q);
  out.classList.toggle('has', !!q);
  out.textContent = q ? swNum(q.toAmount) : sw.loading ? '' : '0';
  $('#swToUsd').textContent = q && q.toUsd ? fmtUsd(q.toUsd) : '';
  $('#swVia').textContent = q ? `via ${swSvcName(q)}` : '';
  $('#swErr').textContent = sw.err || '';
  const short = n > swBal(sw.from) + 1e-12;
  go.disabled = true; go.classList.remove('wait');
  if (!sw.to) go.textContent = 'Pick the coin you want';
  else if (!n) go.textContent = 'Enter an amount';
  else if (short) go.textContent = `Not enough ${f.symbol}`;
  else if (sw.loading && !q) { go.textContent = 'Finding the best price'; go.classList.add('wait'); }
  else if (sw.err) { go.textContent = 'Try again'; go.disabled = false; }
  else if (q) { go.textContent = 'Review swap'; go.disabled = false; }
  else go.textContent = 'Enter an amount';
  const info = $('#swInfo');
  if (!q) { info.classList.remove('on'); return; }
  const slip = [0.001, 0.005, 0.01, 0.03].map((s) => `<button type="button" class="sw-chip ${s === sw.slippage ? 'on' : ''}" data-slip="${s}">${s * 100}%</button>`).join('');
  const opts = sw.options && sw.options.length ? sw.options : [q];
  const bestOut = Math.max(...opts.map((o) => Number(o.toAmount))), minSec = Math.min(...opts.map((o) => o.seconds || 0));
  const toWt = swWalletTok(sw.to), toCoin = toWt && !toWt.custom ? `data-right-coin="${esc(toWt.symbol)}"` : `data-right-logo="${esc(sw.to.logo || '')}" data-right-name="${esc(sw.to.symbol)}"`;
  const opt = (o) => {
    const best = Number(o.toAmount) === bestOut, d = bestOut > 0 ? (Number(o.toAmount) - bestOut) / bestOut : 0;
    const tag = best ? (opts.length > 1 ? 'Best price' : '') : `${(d * 100).toFixed(Math.abs(d) < 0.001 ? 3 : 2)}%${(o.seconds || 0) === minSec && opts.some((x) => (x.seconds || 0) > minSec) ? ' · fastest' : ''}`;
    return `<option value="${esc(o.service)}" ${o.service === q.service ? 'selected' : ''} data-logo="${esc(o.logo || '')}" data-sub="${esc(swTime(o.seconds))} · fees ${fmtUsd((o.gasUsd || 0) + (o.feeUsd || 0))}"
      data-right="${esc(swNum(o.toAmount))}" ${toCoin} data-right-sub="${esc(tag)}" data-tone="${best ? 'up' : 'down'}">${esc(swSvcName(o))}</option>`;
  };
  info.innerHTML = `
    <div class="sw-svc-h"><span>Service</span><span>${opts.length > 1 ? `${opts.length} to choose from` : 'only one for this pair'}</span></div>
    <select class="input sw-svc-sel" id="swSvc">${opts.map(opt).join('')}</select>
    <div class="sw-box">
    <div class="sw-line"><span>Rate</span><b>1 ${esc(f.symbol)} = ${esc(swNum(q.rate))} ${esc(sw.to.symbol)}</b></div>
    <div class="sw-line"><span>Fees</span><b>${fmtUsd((q.gasUsd || 0) + (q.feeUsd || 0))} <i>network ${fmtUsd(q.gasUsd || 0)} + service ${fmtUsd(q.feeUsd || 0)}</i></b></div>
    <div class="sw-line"><span>Slippage</span><span class="sw-chips">${slip}</span></div></div>`;
  info.classList.add('on');
  swLoadLogos(info);
  $('#swSvc').onchange = (e) => swPickService(e.target.value);
  info.querySelectorAll('[data-slip]').forEach((b) => (b.onclick = () => { sw.slippage = Number(b.dataset.slip); sw.quote = null; swPaintQuote(); swQuoteSoon(0); }));
}
function swQuoteSoon(ms) {
  swStopTimers();
  const n = parseFloat(sw.amount) || 0;
  if (!sw.to || !n) { sw.loading = false; swPaintQuote(); return; }
  sw.loading = true; swPaintQuote();
  sw.timer = setTimeout(swQuote, ms);
}
// swQuote()        asks every service and lists them; the one picked before stays picked
// swQuote(service) refreshes only that service's price
async function swQuote(service) {
  const mine = sw, seq = ++sw.seq;
  clearTimeout(sw.refresh);
  const r = await W('swapQuote', { fromId: sw.from, to: { chain: sw.to.chain, address: sw.to.address }, amount: sw.amount, slippage: sw.slippage, service: service || undefined }).catch((e) => ({ ok: false, error: e.message }));
  if (sw !== mine || seq !== sw.seq || !swAlive()) return;
  sw.loading = false;
  if (!r.ok) { sw.quote = null; sw.quoteId = null; sw.err = r.error || 'No price available'; if (!service) sw.options = null; }
  else {
    const now = Date.now(), fresh = r.options.map((o) => ({ ...o, at: now }));
    if (service && sw.options) { sw.options = sw.options.map((o) => fresh.find((f) => f.service === o.service) || o); for (const f of fresh) if (!sw.options.some((o) => o.service === f.service)) sw.options.push(f); }
    else sw.options = fresh;
    const chosen = sw.options.find((o) => o.service === (service || sw.pick)) || sw.options[0];
    sw.quote = chosen; sw.quoteId = chosen.quoteId; sw.at = chosen.at; sw.err = null;
  }
  if (sw.view === 'confirm') swConfirm(true); else swPaintQuote();
  if (r.ok && !sw.busy) sw.refresh = setTimeout(() => { if (swAlive() && !sw.busy && sw.quote && (sw.view === 'confirm' || sw.view === 'main')) swQuote(sw.quote.service); }, 42_000);   // prices go stale: keep the picked one fresh
}
const swSvcName = (o) => (o.provider === 'Jupiter' ? 'Jupiter' : o.via);
function swPickService(key) {
  const o = (sw.options || []).find((x) => x.service === key); if (!o) return;
  sw.pick = key;
  if (Date.now() - o.at > 45_000) { sw.quote = o; sw.quoteId = null; swPaintQuote(); swQuote(key); return; }
  sw.quote = o; sw.quoteId = o.quoteId; sw.at = o.at; swPaintQuote();
}

// ---- coin picker (also used by "Browse all coins" in Manage coins)
function swPickerUi(host, { title, side, onPick, onBack }) {
  const info = walletState.info;
  let chain = 'all', q = '', seq = 0, t = null;
  const chains = side === 'from' ? SW_FROM : ['eth', 'bsc', 'sol', 'btc', 'tron'];
  host.innerHTML = `
    <div class="sw-ph">${onBack ? `<button type="button" class="sw-back" id="swBack">${icon('chevron')}</button>` : ''}<h4>${esc(title)}</h4></div>
    <div class="sw-search"><span>${icon('search')}</span><input id="swQ" placeholder="${side === 'from' ? 'Search your coins' : 'Search by name, symbol or address'}" autocomplete="off" spellcheck="false"></div>
    <div class="sw-chips sw-nets">${['all', ...chains].map((c) => `<button type="button" class="sw-chip ${c === 'all' ? 'on' : ''}" data-net="${c}">${c === 'all' ? 'All' : esc(SW_CHAINS[c])}</button>`).join('')}</div>
    <div class="sw-list" id="swList"></div>`;
  const list = host.querySelector('#swList');
  const row = (d, right, i) => `<button type="button" class="sw-item" data-i="${i}" style="--i:${Math.min(i, 14)}">${swIcon(d, 36)}
      <span class="sw-item-t"><b>${esc(d.symbol)}</b><span>${esc(d.name)} · ${esc(SW_CHAINS[d.chain] || info.chains[d.chain]?.name || d.chain)}</span></span><span class="sw-item-r">${right}</span></button>`;
  const show = (items, rights) => {
    list.innerHTML = items.length ? items.map((d, i) => row(d, rights[i], i)).join('') : `<div class="sw-empty">${q ? 'Nothing found. Try the contract address.' : 'No coins here yet.'}</div>`;
    list.scrollTop = 0;
    list.querySelectorAll('[data-i]').forEach((b) => (b.onclick = () => onPick(items[Number(b.dataset.i)])));
    swLoadLogos(list);
  };
  const load = async () => {
    const my = ++seq;
    if (side === 'from') {
      const s = q.toLowerCase();
      const items = info.tokens.filter((x) => SW_FROM.includes(x.chain) && (chain === 'all' || x.chain === chain) && (!s || x.symbol.toLowerCase().includes(s) || x.name.toLowerCase().includes(s)))
        .sort((a, b) => usdOf(b.id) - usdOf(a.id) || swBal(b.id) - swBal(a.id));
      show(items, items.map((x) => `<b>${esc(swNum(swBal(x.id)))}</b><span>${fmtUsd(usdOf(x.id))}</span>`));
      return;
    }
    if (!list.children.length) list.innerHTML = '<div class="sw-empty sw-wait">Loading coins</div>';
    const r = await W('swapTokens', { chain, q, limit: 80 }).catch((e) => ({ ok: false, error: e.message }));
    if (my !== seq || !list.isConnected) return;
    if (!r.ok) { list.innerHTML = `<div class="sw-empty">${esc(r.error || 'Could not load coins')}</div>`; return; }
    show(r.tokens, r.tokens.map((x) => { const wt = swWalletTok(x), b = wt ? swBal(wt.id) : 0; return b > 0 ? `<b>${esc(swNum(b))}</b><span>${x.price ? fmtPrice(x.price) : ''}</span>` : `<b>${x.price ? fmtPrice(x.price) : ''}</b>${wt ? '<span>in your list</span>' : ''}`; }));
  };
  host.querySelector('#swQ').oninput = (e) => { q = e.target.value.trim(); clearTimeout(t); t = setTimeout(load, side === 'from' ? 0 : 220); };
  host.querySelectorAll('[data-net]').forEach((b) => (b.onclick = () => { chain = b.dataset.net; host.querySelectorAll('[data-net]').forEach((x) => x.classList.toggle('on', x === b)); load(); }));
  if (onBack) host.querySelector('#swBack').onclick = onBack;
  load();
  setTimeout(() => host.querySelector('#swQ')?.focus(), 120);
}
function swPicker(side) {
  swStopTimers(); sw.seq++; sw.loading = false; sw.view = 'pick';
  swPickerUi(sw.box.querySelector('#swBody'), {
    title: side === 'from' ? 'You pay' : 'You get', side,
    onBack: () => { sw.view = 'main'; swMain(); swQuoteSoon(0); },
    onPick: (d) => {
      if (side === 'from') { sw.from = d.id; const to = sw.to && swWalletTok(sw.to); if (to && to.id === d.id) sw.to = null; }
      else { const f = tokById(sw.from), wt = swWalletTok(d); if (wt && wt.id === f.id) { toast('Pick two different coins'); return; } sw.to = d; }
      sw.quote = null; sw.err = null; sw.view = 'main'; swMain(); swQuoteSoon(0);
    },
  });
}

// ---- review, send, result
function swConfirm(refreshed) {
  const f = tokById(sw.from), q = sw.quote, body = sw.box.querySelector('#swBody');
  sw.view = 'confirm';
  if (!q) { sw.view = 'main'; swMain(); return; }
  const loss = q.impact != null && q.impact < -0.03;
  body.innerHTML = `
    <div class="w-wz-head"><div class="w-wz-kick">Review</div><h4>Confirm swap</h4></div>
    <div class="sw-rev">
      <div class="sw-rev-side">${swIcon(f, 40)}<b>${esc(swNum(q.fromAmount))} ${esc(f.symbol)}</b><span>${esc(SW_CHAINS[f.chain])}${q.fromUsd ? ' · ' + fmtUsd(q.fromUsd) : ''}</span></div>
      <div class="sw-rev-arrow">${icon('chevron')}</div>
      <div class="sw-rev-side">${swIcon(sw.to, 40)}<b>${esc(swNum(q.toAmount))} ${esc(sw.to.symbol)}</b><span>${esc(SW_CHAINS[sw.to.chain])}${q.toUsd ? ' · ' + fmtUsd(q.toUsd) : ''}</span></div>
    </div>
    <div class="sw-box sw-box-rev">
      <div class="sw-line"><span>Rate</span><b>1 ${esc(f.symbol)} = ${esc(swNum(q.rate))} ${esc(sw.to.symbol)}</b></div>
      <div class="sw-line"><span>You get at least</span><b>${esc(swNum(q.toMin))} ${esc(sw.to.symbol)}</b></div>
      <div class="sw-line"><span>Service</span><b class="sw-svc-in">${swLogo(q.logo, swSvcName(q), 18)}${esc(swSvcName(q))} <i>${q.provider === 'Jupiter' ? 'route ' + esc(q.via) : 'through ' + esc(q.provider)}</i></b></div>
      <div class="sw-line sw-fees"><span>Fees</span><b><span id="swHeart"></span><span id="swFeeTot">${fmtUsd((q.gasUsd || 0) + (q.feeUsd || 0))}</span> <i id="swFeeParts">network ${fmtUsd(q.gasUsd || 0)} + service ${fmtUsd(q.feeUsd || 0)}</i></b></div>
      <div class="sw-line"><span>Time</span><b>${esc(swTime(q.seconds))}</b></div>
      <div class="sw-line"><span>Arrives at</span><b class="mono">${esc(short(q.toAddress))} <i>your ${esc(SW_CHAINS[sw.to.chain])} address</i></b></div>
    </div>
    ${q.needsApproval ? `<p class="sw-note">${icon('info')}<span>${esc(f.symbol)} needs a one-time approval for exactly this amount first, so this is two transactions and two network fees.</span></p>` : ''}
    ${loss ? `<p class="sw-note bad">${icon('alert')}<span>You get about ${Math.abs(q.impact * 100).toFixed(1)}% less value than you pay. That is a poor price for this pair.</span></p>` : ''}
    <p class="w-err sw-err" id="swErr">${refreshed === 'moved' ? 'The price was updated. Check it and confirm again.' : ''}</p>
    <div class="w-modal-foot sw-foot"><button type="button" class="btn" id="swBackBtn">Back</button><button type="button" class="btn primary" id="swYes">Swap now</button></div>`;
  swLoadLogos(body);
  $('#swBackBtn').onclick = () => { sw.view = 'main'; swMain(); };
  $('#swYes').onclick = swSend;
  swSupport();
}
// Support for the founders: 0.5% of what you pay, as its own transfer. Ticked by default, one click
// turns it off. It is only offered when the balance covers swap + support and that extra transfer's
// network fee is at most $1; otherwise nothing is shown and nothing is sent.
async function swSupport() {
  const f = tokById(sw.from), key = sw.from + '|' + sw.amount, mine = sw;
  const paint = (clicked) => {
    const box = $('#swHeart'), o = sw.sup && sw.sup.key === key ? sw.sup.offer : null, q = sw.quote;
    if (!box || !q) return;
    if (!o) { box.innerHTML = ''; return; }
    const usd = Number(o.amount) * (walletState.prices[sw.from]?.usd || 0), on = !!sw.supOn;
    box.innerHTML = `<button type="button" class="px-heart ${on ? '' : 'dead'} ${clicked ? (on ? 'revive' : 'die') : 'pop'}" id="swSupBtn" role="switch" aria-checked="${on}" aria-label="Wallet fee">${pixelHeart()}
      <span class="px-tip">${on ? `Wallet fee (${fmtUsd(usd)})` : 'Wallet fee off'}<i>${on ? `${o.percent}% · ${esc(swNum(o.amount))} ${esc(f.symbol)} to the founders. Click to remove` : 'Click to support the founders'}</i></span></button>`;
    $('#swFeeTot').textContent = fmtUsd((q.gasUsd || 0) + (q.feeUsd || 0) + (on ? usd : 0));
    $('#swFeeParts').textContent = `network ${fmtUsd(q.gasUsd || 0)} + service ${fmtUsd(q.feeUsd || 0)}${on ? ` + wallet ${fmtUsd(usd)}` : ''}`;
    $('#swSupBtn').onclick = () => { sw.supOn = !sw.supOn; paint(true); };
  };
  if (sw.sup && sw.sup.key === key) { paint(); return; }
  sw.sup = { key, offer: null };
  const r = await W('supportQuote', { fromId: sw.from, amount: sw.amount }).catch(() => null);
  if (sw !== mine || !sw.sup || sw.sup.key !== key || !r || !r.ok || r.none) return;
  const feePrice = walletState.prices[r.feeTokenId]?.usd, feeUsd = feePrice ? Number(r.fee) * feePrice : null;
  const native = !f.contract, need = Number(sw.amount) + Number(r.amount) + (native ? Number(r.fee) * 2 : 0);
  if (feeUsd == null || feeUsd > 1 || need > swBal(sw.from)) return;      // too costly to send, or not enough for both
  sw.sup.offer = r;
  if (sw.supOn == null) sw.supOn = true;
  paint();
}
// where the optional wallet fee of a swap goes (the same public addresses as in wallet/swap.js); used to label it in Activity
const WALLET_FEE_TO = new Set(['0x73a0F6EB2b7670f81254204364102da2eB26F674', 'BYVZQ3saWcxxnNHZTz2R9LEc3Y9Qhw3p3z8P3Jbqp2Su', 'bc1qq95ew8ep4xrkzm40l2e6n3mr35f9mz6fjrvrrg', 'TTph4f9MF4TVYPgSBhWfWfj3UKsfbmbgYk'].map((a) => a.toLowerCase()));
// 9x8 pixel heart: a dark rim, the body, one light pixel
function pixelHeart() {
  const rim = ['.XXX.XXX.', 'XXXXXXXXX', 'XXXXXXXXX', 'XXXXXXXXX', '.XXXXXXX.', '..XXXXX..', '...XXX...', '....X....'];
  const body = ['.........', '..X...X..', '.XXX.XXX.', '.XXXXXXX.', '..XXXXX..', '...XXX...', '....X....', '.........'];
  const runs = (rows, cls) => rows.map((r, y) => [...r.matchAll(/X+/g)].map((m) => `<rect class="${cls}" x="${m.index}" y="${y}" width="${m[0].length}" height="1"/>`).join('')).join('');
  return `<svg viewBox="0 0 9 8" shape-rendering="crispEdges">${runs(rim, 'ph-rim')}${runs(body, 'ph-body')}<rect class="ph-glint" x="2" y="2" width="1" height="1"/></svg>`;
}
async function swSupportSend() {
  const o = sw.supOn && sw.sup && sw.sup.key === sw.from + '|' + sw.amount ? sw.sup.offer : null;
  if (!o) return null;
  const q = await W('supportQuote', { fromId: sw.from, amount: sw.amount }).catch(() => null);   // a fresh one: the first may be too old by now
  if (!q || !q.ok || q.none) return null;
  const r = await W('sign', { quoteId: q.quoteId }).catch(() => null);
  return r && r.ok ? { amount: q.amount, symbol: q.symbol } : null;
}
async function swSend() {
  if (sw.busy) return;
  const f = tokById(sw.from), yes = $('#swYes'), back = $('#swBackBtn'), err = $('#swErr');
  if (Date.now() - sw.at > 50_000 || !sw.quoteId) {              // too old to send: get a fresh price and ask again
    yes.disabled = true; yes.textContent = 'Updating the price'; yes.classList.add('wait');
    swStopTimers(); const old = sw.quote; await swQuote(old && old.service);
    if (sw.view === 'confirm' && sw.quote && $('#swErr') && old && Number(sw.quote.toMin) < Number(old.toMin) * 0.995) $('#swErr').textContent = 'The price was updated. Check it and confirm again.';
    else if (sw.view === 'confirm' && sw.quote) return swSend();
    if (!sw.quote && sw.view === 'confirm') { sw.view = 'main'; swMain(); swPaintQuote(); }
    return;
  }
  sw.busy = true; swStopTimers();
  yes.disabled = true; back.disabled = true; yes.classList.add('wait'); yes.textContent = 'Sending the swap'; err.textContent = '';
  const id = sw.quoteId, mine = sw;
  const poll = setInterval(async () => {
    const s = await W('swapStage', { quoteId: id }).catch(() => null);
    if (s && s.ok && s.stage && sw === mine && yes.isConnected) yes.textContent = s.stage === 'approve' ? `Approving ${f.symbol}` : 'Sending the swap';
  }, 900);
  const r = await W('swapSign', { quoteId: id }).catch((e) => ({ ok: false, error: e.message }));
  clearInterval(poll);
  if (sw !== mine) return;
  sw.busy = false; sw.quoteId = null;
  if (!r.ok) {
    if (!swAlive()) { toast(r.error || 'Swap failed', 'bad'); return; }
    yes.disabled = false; back.disabled = false; yes.classList.remove('wait'); yes.textContent = 'Try again'; err.textContent = r.error || 'Swap failed';
    sw.at = 0;
    return;
  }
  const st = await W('state').catch(() => null);
  if (st && st.ok) walletState.info = st;
  if (r.toTokenId && walletState.shown) { walletState.shown.add(r.toTokenId); saveShown(); }
  const mineSup = sw;
  swSupportSend().then((s) => { if (s && sw === mineSup && $('#swSupLine')) { $('#swSupLine').hidden = false; $('#swSupLine').querySelector('b').textContent = `${swNum(s.amount)} ${s.symbol} sent. Thank you`; } }).catch(() => {});
  swDone(r);
}
function swDone(r) {
  const f = tokById(sw.from), q = sw.quote, to = sw.to, mine = sw;
  if (!swAlive()) { toast('Swap sent'); return; }
  sw.view = 'done';
  sw.box.querySelector('#swBody').innerHTML = `
    <div class="sw-done" id="swDone">
      <div class="sw-pair"><span class="sw-pair-c">${swIcon(f, 52)}</span><span class="sw-flow"><i></i><i></i><i></i><i></i><i></i></span><span class="sw-pair-c to">${swIcon(to, 52)}<span class="sw-badge">${icon('check')}</span></span></div>
      <h4 id="swDoneT">Swap sent</h4>
      <p class="muted" id="swDoneP">Your ${esc(f.symbol)} is on its way. ${esc(to.symbol)} arrives in your wallet when the swap settles.</p>
      <div class="sw-box sw-box-rev">
        <div class="sw-line"><span>You paid</span><b>${esc(swNum(q.fromAmount))} ${esc(f.symbol)}</b></div>
        <div class="sw-line"><span>You get</span><b>about ${esc(swNum(q.toAmount))} ${esc(to.symbol)}</b></div>
        <div class="sw-line"><span>Service</span><b class="sw-svc-in">${swLogo(q.logo, swSvcName(q), 18)}${esc(swSvcName(q))}</b></div>
        <div class="sw-line" id="swSupLine" hidden><span>Support</span><b></b></div>
        <div class="sw-line"><span>Status</span><span class="sw-track" id="swTrack"><i></i><span>Waiting for the network</span></span></div>
      </div></div>
    <div class="w-modal-foot sw-foot"><button type="button" class="btn" id="swExp">${icon('external')}Explorer</button><button type="button" class="btn primary" id="swOk">Done</button></div>`;
  swLoadLogos(sw.box);
  $('#swExp').onclick = () => warden.openExternal(r.explorer);
  $('#swOk').onclick = closeModal;
  paintWallet(); setTimeout(() => refreshBalances(false), 4000); refreshPrices(); historyChanged();
  let n = 0;
  const tick = async () => {
    const s = await W('swapStatus', r.track).catch(() => null);
    const live = sw === mine && swAlive() && $('#swTrack');
    if (s && s.ok && s.state === 'done') {
      refreshBalances(false); setTimeout(() => refreshBalances(false), 8000); historyChanged();
      if (live) { $('#swTrack').className = 'sw-track ok'; $('#swTrack').innerHTML = `${icon('check')}<span>Completed</span>`; $('#swDoneT').textContent = 'Swap complete'; $('#swDoneP').textContent = `${to.symbol} is in your wallet.`; $('#swDone').classList.add('ok'); }
      else toast(`Swap complete: ${to.symbol} is in your wallet`);
      return;
    }
    if (s && s.ok && s.state === 'failed') {
      if (live) { $('#swTrack').className = 'sw-track bad'; $('#swTrack').innerHTML = `${icon('alert')}<span>${esc(s.detail || 'The swap failed on-chain. Check the explorer.')}</span>`; $('#swDoneT').textContent = 'Swap failed'; $('#swDone').classList.add('bad'); }
      else toast('A swap failed on-chain. Check the explorer.', 'bad');
      return;
    }
    if (live && s && s.ok && s.detail) $('#swTrack').querySelector('span').textContent = s.detail;
    if (++n < 240) setTimeout(tick, n < 20 ? 3000 : 8000);
  };
  setTimeout(tick, 2500);
}

// "Browse all coins": the swap services' whole directory, to add any coin to the list
function openTokenBrowser() {
  const box = modal('<div id="swBody"></div>', 'w-swap');
  swPickerUi(box.querySelector('#swBody'), {
    title: 'Add a coin', side: 'to',
    onPick: async (d) => {
      const wt = swWalletTok(d);
      if (wt) { walletState.shown.add(wt.id); saveShown(); paintWallet(); toast(`${wt.symbol} is in your list`); return; }
      const r = await W('addListed', { chain: d.chain, address: d.address });
      if (!r.ok) { toast(r.error, 'bad'); return; }
      walletState.info = r.state;
      walletState.shown.add(r.token.id); saveShown();
      toast(`${r.token.symbol} added`);
      paintWallet(); refreshBalances(true); refreshPrices();
    },
  });
}

// ---------- manage coins ----------
function openTokenManager() {
  const info = walletState.info;
  let net = 'all', q = '';
  const m = modal(`
    <div class="w-wz-head"><div class="w-wz-kick">Coins</div><h4>Your coin list</h4></div>
    <div class="sw-search"><span>${icon('search')}</span><input id="wTmQ" placeholder="Search your coins" autocomplete="off" spellcheck="false"></div>
    <div class="sw-chips sw-nets" id="wTmNets"><button type="button" class="sw-chip on" data-net="all">All</button>${Object.entries(info.chains).filter(([k]) => info.tokens.some((t) => t.chain === k)).map(([k, c]) => `<button type="button" class="sw-chip" data-net="${k}">${esc(c.name)}</button>`).join('')}</div>
    <div class="tm-bar"><span id="wTmCount"></span><button type="button" class="tm-zero" id="wTmZero" role="switch" aria-checked="${walletState.hideZero}"><span>Hide empty</span><span class="w-switch ${walletState.hideZero ? 'on' : ''}"><i></i></span></button></div>
    <div class="sw-list tm-list" id="wTmList"></div>
    <div class="tm-foot">
      <button type="button" class="tm-tile" id="wTmBrowse"><span class="tm-tile-i">${icon('search')}</span><span><b>Browse all coins</b><span>Thousands, from the swap services</span></span></button>
      <button type="button" class="tm-tile" id="wTmAdd"><span class="tm-tile-i">${icon('plus')}</span><span><b>Add by address</b><span>Paste a contract</span></span></button>
      <button type="button" class="tm-tile" id="wTmAddr"><span class="tm-tile-i">${icon('receive')}</span><span><b>Your addresses</b><span>On every network</span></span></button>
    </div>`, 'w-swap w-tm');
  const list = m.querySelector('#wTmList');
  const paint = () => {
    const s = q.toLowerCase();
    const items = info.tokens.filter((t) => (net === 'all' || t.chain === net) && (!s || t.symbol.toLowerCase().includes(s) || t.name.toLowerCase().includes(s)))
      .sort((a, b) => usdOf(b.id) - usdOf(a.id));
    m.querySelector('#wTmCount').textContent = `${info.tokens.filter((t) => walletState.shown.has(t.id)).length} of ${info.tokens.length} shown`;
    list.innerHTML = items.length ? items.map((t, i) => {
      const on = walletState.shown.has(t.id), bal = swBal(t.id);
      return `<button type="button" class="sw-item tm-item ${on ? 'on' : ''}" data-tog="${esc(t.id)}" role="switch" aria-checked="${on}" style="--i:${Math.min(i, 14)}">${coinIcon(t, 36)}
        <span class="sw-item-t"><b>${esc(t.symbol)}</b><span>${esc(t.name)} · ${esc(info.chains[t.chain].name)}${t.custom ? ' · added by you' : ''}</span></span>
        <span class="sw-item-r">${bal > 0 ? `<b>${esc(swNum(bal))}</b><span>${fmtUsd(usdOf(t.id))}</span>` : ''}</span>
        <span class="w-switch ${on ? 'on' : ''}"><i></i></span></button>`;
    }).join('') : '<div class="sw-empty">No coin with that name in your list. Try "Browse all coins".</div>';
    list.querySelectorAll('[data-tog]').forEach((b) => (b.onclick = () => {
      const id = b.dataset.tog;
      if (walletState.shown.has(id)) walletState.shown.delete(id); else walletState.shown.add(id);
      const on = walletState.shown.has(id);
      b.classList.toggle('on', on); b.setAttribute('aria-checked', on); b.querySelector('.w-switch').classList.toggle('on', on);
      m.querySelector('#wTmCount').textContent = `${info.tokens.filter((t) => walletState.shown.has(t.id)).length} of ${info.tokens.length} shown`;
      saveShown(); paintList();
    }));
  };
  m.querySelector('#wTmQ').oninput = (e) => { q = e.target.value.trim(); paint(); };
  m.querySelectorAll('[data-net]').forEach((b) => (b.onclick = () => { net = b.dataset.net; m.querySelectorAll('[data-net]').forEach((x) => x.classList.toggle('on', x === b)); paint(); list.scrollTop = 0; }));
  $('#wTmZero').onclick = () => {
    walletState.hideZero = !walletState.hideZero;
    const z = $('#wTmZero'); z.querySelector('.w-switch').classList.toggle('on', walletState.hideZero); z.setAttribute('aria-checked', walletState.hideZero);
    paintList();
  };
  $('#wTmAdd').onclick = openAddToken;
  $('#wTmBrowse').onclick = openTokenBrowser;
  $('#wTmAddr').onclick = openAddresses;
  paint();
}

// ---------- add custom token ----------
function openAddToken() {
  const info = walletState.info;
  modal(`<h3>Add token</h3>
    <p class="muted">Paste the token's contract (mint / jetton master) address. Its name, symbol and decimals are read from the blockchain.</p>
    <form id="wTokForm" class="w-form col">
      <label>Network</label>
      <select class="input" id="wTokChain">${['eth', 'bsc', 'sol', 'tron', 'ton'].map((c) => `<option value="${c}" data-coin="${esc(info.chains[c].native)}">${esc(info.chains[c].name)}</option>`).join('')}</select>
      <label>Contract address</label>
      <input class="input mono" id="wTokAddr" placeholder="0x… / mint / T… / EQ…" spellcheck="false">
      <p class="w-err" id="wErr"></p>
      <button class="btn primary" type="submit">Add token</button>
    </form>`);
  $('#wTokForm').onsubmit = async (e) => {
    e.preventDefault();
    const b = e.submitter; b.disabled = true; b.textContent = 'Checking…';
    const r = await W('addToken', { chain: $('#wTokChain').value, contract: $('#wTokAddr').value.trim() });
    if (!r.ok) { $('#wErr').textContent = r.error; b.disabled = false; b.textContent = 'Add token'; return; }
    const s = await W('state'); if (s.ok) walletState.info = s;
    if (r.token?.id) { walletState.shown.add(r.token.id); saveShown(); }   // a coin you added should show
    toast(`${r.token.symbol} added`);
    closeModal(); paintWallet(); refreshBalances(true); refreshPrices();
  };
}

// render hook from app.js
window.afterRender = (view) => { if (view === 'wallet' && walletState.loaded) paintWallet(); };
