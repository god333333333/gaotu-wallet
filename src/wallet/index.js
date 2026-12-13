'use strict';
// Wallet service for the main process: storage, IPC, quotes and signing.
//
// Security model
// - Seed phrases are encrypted with Windows DPAPI (Electron safeStorage), so
//   the wallet file is useless if copied to another Windows account/PC.
// - Seeds and private keys never go to the renderer, except when the user
//   explicitly reveals a seed with their PIN (same lockout as the lock screen).
// - The renderer asks for a *quote*; main builds the exact transaction and
//   returns a summary. Signing takes only the quote id, so what is signed is
//   exactly what was shown. Quotes expire after 2 minutes and are single-use.
const { ipcMain, safeStorage, app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { parseUnits, formatUnits } = require('ethers');
const QRCode = require('qrcode');
const keys = require('./keys');
const net = require('./net');
const { CHAINS, BUILTIN } = require('./tokens');
const chains = {
  btc: require('./chains/btc'), evm: require('./chains/evm'), sol: require('./chains/sol'),
  tron: require('./chains/tron'), ton: require('./chains/ton'),
};
const xmr = require('./chains/xmr'); // Monero: async child helper, handled separately
const xmrDir = () => path.join(app.getPath('userData'), 'xmr');
// where "view address" links go (also allow-listed in explorerOk)
const ADDR_EXPLORER = {
  btc: 'https://mempool.space/address/', eth: 'https://etherscan.io/address/', bsc: 'https://bscscan.com/address/',
  sol: 'https://solscan.io/account/', tron: 'https://tronscan.org/#/address/', ton: 'https://tonviewer.com/',
};
const modOf = (chain) => (chain === 'eth' || chain === 'bsc' ? chains.evm : chains[chain]);

let store = null;
const file = () => path.join(app.getPath('userData'), 'warden-wallet.json');
function load() {
  if (store) return store;
  try { store = JSON.parse(fs.readFileSync(file(), 'utf8')); } catch { store = null; }
  if (!store || !Array.isArray(store.wallets)) store = { version: 1, wallets: [], active: null, customTokens: [], localHistory: {} };
  store.customTokens ||= []; store.localHistory ||= {};
  return store;
}
function save() {
  const tmp = file() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
  fs.renameSync(tmp, file());
}

const enc = (m) => safeStorage.encryptString(m).toString('base64');
const dec = (b) => safeStorage.decryptString(Buffer.from(b, 'base64'));

function addWallet(name, mnemonic) {
  const w = { id: crypto.randomUUID(), name, seed: enc(mnemonic), accounts: [{ index: 0, name: 'Account #1' }], createdAt: Date.now() };
  store.wallets.push(w);
  store.active = { wallet: w.id, account: 0 };
  save();
  return w;
}
function ensureWallet() {
  load();
  if (!store.wallets.length) { addWallet('Main wallet', keys.newMnemonic()).auto = true; save(); } // random for every install
  if (!store.active || !store.wallets.find((w) => w.id === store.active.wallet)) store.active = { wallet: store.wallets[0].id, account: 0 };
}

const addrCache = new Map();
function account(walletId, index) {
  const w = store.wallets.find((x) => x.id === walletId);
  if (!w) throw new Error('Wallet not found');
  const ck = walletId + ':' + index;
  if (!addrCache.has(ck)) addrCache.set(ck, keys.deriveAccount(dec(w.seed), index).addresses);
  const base = addrCache.get(ck);
  // Monero address is derived asynchronously (see ensureXmr) and stored on the account.
  const acct = w.accounts.find((a) => a.index === index);
  const addresses = acct?.xmr?.address ? { ...base, xmr: acct.xmr.address } : base;
  return { wallet: w, addresses };
}

// Tell the renderer to refetch state (e.g. after the Monero address derives).
function pushChanged() {
  for (const w of BrowserWindow.getAllWindows()) { try { w.webContents.send('wallet:changed'); } catch {} }
}
// Derive + persist the Monero address for an account (idempotent). Returns true
// if it derived a new address. NEVER throws (so it can't block the wallet).
async function ensureXmr(walletId, index) {
  try {
    const w = store.wallets.find((x) => x.id === walletId);
    const acct = w?.accounts.find((a) => a.index === index);
    if (!acct || acct.xmr?.address) return false;
    const r = await xmr.address(dec(w.seed), index);
    if (r.ok) { acct.xmr = { address: r.address, viewKey: r.viewKey, pw: crypto.randomBytes(16).toString('hex'), restoreHeight: null }; save(); return true; }
  } catch {}
  return false;
}
const ensureActiveXmr = () => (store.active ? ensureXmr(store.active.wallet, store.active.account) : Promise.resolve(false));
// Fire-and-forget: derive the Monero address in the background, then nudge the UI.
const ensureActiveXmrBg = () => { ensureActiveXmr().then((d) => { if (d) pushChanged(); }).catch(() => {}); };

// Monero balance is slow (node sync), so it is cached and refreshed in the
// background; getBalances returns the last known value immediately.
const xmrBalCache = new Map();          // "walletId:index" -> { at, balance, unlocked }
const xmrBusy = new Set();
async function refreshXmrBalance(force) {
  const key = store.active.wallet + ':' + store.active.account;
  const c = xmrBalCache.get(key);
  if (!force && c && Date.now() - c.at < 60_000) return;
  if (xmrBusy.has(key)) return;
  xmrBusy.add(key);
  try {
    const w = store.wallets.find((x) => x.id === store.active.wallet);
    const acct = w?.accounts.find((a) => a.index === store.active.account);
    if (!acct?.xmr) return;
    fs.mkdirSync(xmrDir(), { recursive: true });
    const r = await xmr.balance({
      mnemonic: dec(w.seed), index: acct.index,
      path: path.join(xmrDir(), `${w.id}-${acct.index}.wallet`),
      password: acct.xmr.pw, restoreHeight: acct.xmr.restoreHeight,
    });
    if (r.ok) {
      xmrBalCache.set(key, { at: Date.now(), balance: r.balance, unlocked: r.unlocked });
      if (acct.xmr.restoreHeight == null && r.restoreHeight != null) { acct.xmr.restoreHeight = r.restoreHeight; save(); }
    }
  } finally { xmrBusy.delete(key); }
}
function activeAccount() {
  ensureWallet();
  return account(store.active.wallet, store.active.account);
}
const allTokens = () => [...BUILTIN, ...load().customTokens];
const addrFor = (addresses, chain) => addresses[CHAINS[chain].addr];

function publicState() {
  ensureWallet();
  return {
    wallets: store.wallets.map((w) => ({
      id: w.id, name: w.name,
      accounts: w.accounts.map((a) => ({ index: a.index, name: a.name, addresses: account(w.id, a.index).addresses })),
    })),
    active: store.active,
    tokens: allTokens(),
    chains: Object.fromEntries(Object.entries(CHAINS).map(([k, c]) => [k, { name: c.name, native: c.native, decimals: c.decimals, explorer: c.explorer, addrExplorer: ADDR_EXPLORER[k] }])),
  };
}

// ---- Solana: one seed, several addresses ------------------------------------
// Exodus and Ledger/Trust derive a different Solana address from the same seed
// than Phantom does. All of them are checked; balances are shown added
// together, and a send comes from whichever address holds the most.
const solParts = new Map();             // "walletId:index" -> { address: { tokenId: raw } }
const solEmpty = new Map();             // address -> time it was last seen with nothing on it
const solAddrs = (addresses) => [addresses.sol, ...(addresses.solAlt || []).map((a) => a.address)];
async function solBalances(addresses, list) {
  const parts = {}, total = {};
  let firstErr = null, ok = 0;
  await Promise.all(solAddrs(addresses).map(async (a, i) => {
    if (i > 0 && Date.now() - (solEmpty.get(a) || 0) < 10 * 60_000) return;   // an unused extra address is rechecked every 10 minutes
    try {
      const r = await chains.sol.balances(a, list);
      parts[a] = r; ok++;
      if (i > 0) { if (Object.values(r).every((v) => v === '0')) solEmpty.set(a, Date.now()); else solEmpty.delete(a); }
    } catch (e) { firstErr ||= e; }
  }));
  if (!parts[addresses.sol] && !ok) throw firstErr || new Error('Solana balance unavailable');
  for (const r of Object.values(parts)) for (const [k, v] of Object.entries(r)) total[k] = (BigInt(total[k] || 0) + BigInt(v)).toString();
  solParts.set(store.active.wallet + ':' + store.active.account, parts);
  return total;
}
// The address to spend a Solana token from: the one holding the most of it.
function solSource(addresses, tokenId) {
  const parts = solParts.get(store.active.wallet + ':' + store.active.account) || {};
  let best = addresses.sol, bal = BigInt(parts[addresses.sol]?.[tokenId] || 0);
  for (const a of solAddrs(addresses).slice(1)) { const b = BigInt(parts[a]?.[tokenId] || 0); if (b > bal) { best = a; bal = b; } }
  return best;
}
// Tokens found on any of the addresses are added to the list by themselves,
// but only ones CoinGecko knows, which keeps airdropped junk out.
let solScanAt = 0;
async function discoverSolTokens(addresses) {
  if (Date.now() - solScanAt < 5 * 60_000) return false;
  solScanAt = Date.now();
  const known = new Set(allTokens().filter((t) => t.chain === 'sol' && t.contract).map((t) => t.contract));
  const skip = new Set(store.solSkip || []);
  const found = new Map();
  for (const a of solAddrs(addresses)) { try { for (const [mint, v] of Object.entries(await chains.sol.heldTokens(a))) if (!known.has(mint) && !skip.has(mint)) found.set(mint, v); } catch {} }
  let added = false;
  for (const [mint, v] of [...found].slice(0, 8)) {
    try {
      const c = await net.getJson(`https://api.coingecko.com/api/v3/coins/solana/contract/${encodeURIComponent(mint)}`);
      if (!c || !c.id || !c.symbol) throw new Error('unknown');
      store.customTokens.push({ id: `sol:${mint}`, chain: 'sol', contract: mint, symbol: String(c.symbol).toUpperCase().slice(0, 12), name: String(c.name || 'SPL token').slice(0, 40), decimals: v.decimals, cg: c.id, custom: true, auto: true });
      added = true;
    } catch (e) { if (/404|not found|unknown/i.test(e.message)) (store.solSkip ||= []).push(mint); }   // not listed: remember, don't ask again
  }
  if (added || found.size) save();
  if (added) priceCache.at = 0;
  return added;
}

// ---- reads -----------------------------------------------------------------
async function getBalances() {
  ensureActiveXmrBg();
  const { addresses } = activeAccount();
  const toks = allTokens();
  const out = {}, errors = {};
  await Promise.all(Object.keys(CHAINS).filter((c) => c !== 'xmr').map(async (chain) => {
    const list = toks.filter((t) => t.chain === chain);
    const a = addrFor(addresses, chain);
    try {
      const r = chain === 'eth' || chain === 'bsc' ? await chains.evm.balances(chain, a, list) : chain === 'sol' ? await solBalances(addresses, list) : await chains[chain].balances(a, list);
      Object.assign(out, r);
    } catch (e) { errors[chain] = e.message; }
  }));
  // Monero: serve the cached value now, refresh in the background for next time.
  const xc = xmrBalCache.get(store.active.wallet + ':' + store.active.account);
  out['xmr'] = xc ? xc.balance : '0';
  refreshXmrBalance().catch(() => {});
  discoverSolTokens(addresses).then((added) => { if (added) pushChanged(); }).catch(() => {});
  return { balances: out, errors, at: Date.now() };
}

let priceCache = { at: 0, data: {} };
async function getPrices() {
  if (Date.now() - priceCache.at < 45_000) return priceCache.data;
  const toks = allTokens();
  const data = {};
  const ids = [...new Set(toks.map((t) => t.cg).filter(Boolean))];
  try {
    const r = await net.getJson(`https://api.coingecko.com/api/v3/simple/price?ids=${ids.join(',')}&vs_currencies=usd&include_24hr_change=true`);
    for (const t of toks) if (t.cg && r[t.cg]) data[t.id] = { usd: r[t.cg].usd, change: r[t.cg].usd_24h_change ?? null };
  } catch (e) { if (!Object.keys(priceCache.data).length) throw e; return priceCache.data; }
  // custom tokens without a CoinGecko id: look up by contract
  const byChain = {};
  for (const t of toks.filter((x) => !x.cg && x.contract)) (byChain[t.chain] ||= []).push(t);
  for (const [chain, list] of Object.entries(byChain)) {
    try {
      const r = await net.getJson(`https://api.coingecko.com/api/v3/simple/token_price/${CHAINS[chain].cgPlatform}?contract_addresses=${list.map((t) => t.contract).join(',')}&vs_currencies=usd&include_24hr_change=true`);
      for (const t of list) {
        const p = r[t.contract] || r[t.contract.toLowerCase()];
        if (p) data[t.id] = { usd: p.usd, change: p.usd_24h_change ?? null };
      }
    } catch {}
  }
  priceCache = { at: Date.now(), data };
  return data;
}

async function getHistory() {
  const { wallet, addresses } = activeAccount();
  const toks = allTokens();
  const items = [], errors = {};
  await Promise.all(Object.keys(CHAINS).filter((c) => c !== 'xmr').map(async (chain) => {
    const list = toks.filter((t) => t.chain === chain);
    const a = addrFor(addresses, chain);
    try {
      const r = chain === 'eth' || chain === 'bsc' ? await chains.evm.history(chain, a, list) : await chains[chain].history(a, list);
      items.push(...r);
      if (chain === 'sol') {                       // extra Solana addresses that hold something
        const parts = solParts.get(store.active.wallet + ':' + store.active.account) || {};
        for (const x of solAddrs(addresses).slice(1)) if (parts[x] && Object.values(parts[x]).some((v) => v !== '0')) { try { items.push(...await chains.sol.history(x, list)); } catch {} }
      }
    } catch (e) { errors[chain] = e.message; }
  }));
  // Monero has no address-based history API (privacy); outgoing sends are in localHistory.
  const local = store.localHistory[wallet.id + ':' + store.active.account] || [];
  const seen = new Set(items.map((i) => i.hash + ':' + i.tokenId));
  for (const l of local) if (!seen.has(l.hash + ':' + l.tokenId)) items.push(l);
  // a swap the explorer also lists keeps what only this wallet knows: what it was swapped to, and through whom
  const swaps = new Map(local.filter((l) => l.swap).map((l) => [l.hash + ':' + l.tokenId, l]));
  for (const i of items) { const l = swaps.get(i.hash + ':' + i.tokenId); if (l && i !== l) { i.swap = l.swap; i.counterparty = l.counterparty; } }
  items.sort((a, b) => b.time - a.time);
  return { items: items.slice(0, 150), errors };
}

function setLocalStatus(hash, status) {
  let hit = false;
  for (const list of Object.values(store.localHistory || {})) for (const l of list) if (l.hash === hash && l.status !== status) { l.status = status; hit = true; }
  if (hit) save();
}
function logLocal(item) {
  const k = store.active.wallet + ':' + store.active.account;
  const list = (store.localHistory[k] ||= []);
  list.unshift(item);
  if (list.length > 300) list.length = 300;
  save();
}

// ---- market data for the token page (CoinGecko, no key) ----
const chartCache = new Map();
const RANGES = { '1D': 1, '1W': 7, '1M': 30, '1Y': 365 };
async function getMarket({ tokenId, range }) {
  const t = allTokens().find((x) => x.id === tokenId);
  if (!t) throw new Error('Unknown token');
  const days = RANGES[range] || 1;
  const key = tokenId + ':' + days;
  const hit = chartCache.get(key);
  if (hit && Date.now() - hit.at < (days === 1 ? 120_000 : 600_000)) return hit.data;
  const base = 'https://api.coingecko.com/api/v3/coins/';
  const coin = t.cg ? encodeURIComponent(t.cg) : t.contract ? `${CHAINS[t.chain].cgPlatform}/contract/${encodeURIComponent(t.contract)}` : null;
  if (!coin) throw new Error('No market data for this token');
  const chart = await net.getJson(`${base}${coin}/market_chart?vs_currency=usd&days=${days}`);
  let pts = (chart.prices || []).filter((p) => Array.isArray(p) && isFinite(p[1]));
  const step = Math.max(1, Math.floor(pts.length / 160));
  pts = pts.filter((_p, i) => i % step === 0 || i === pts.length - 1).map(([x, y]) => [Math.round(x), y]);
  let stats = hit?.data.stats || null;
  if (t.cg && !stats) {
    try {
      const [m] = await net.getJson(`https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=${encodeURIComponent(t.cg)}`);
      if (m) stats = { marketCap: m.market_cap, volume: m.total_volume, high24: m.high_24h, low24: m.low_24h, ath: m.ath, supply: m.circulating_supply, rank: m.market_cap_rank };
    } catch {}
  }
  const data = { points: pts, stats };
  chartCache.set(key, { at: Date.now(), data });
  return data;
}

// ---- send ------------------------------------------------------------------
const quotes = new Map();
const bigToStr = (o) => JSON.parse(JSON.stringify(o, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));

async function feeOptions(tokenId) {
  const t = allTokens().find((x) => x.id === tokenId);
  if (!t) throw new Error('Unknown token');
  if (t.chain === 'xmr') return { fixed: true, note: 'Monero sets the network fee automatically (about 0.00008 XMR).' };
  const o = t.chain === 'eth' || t.chain === 'bsc' ? await chains.evm.feeOptions(t.chain) : await modOf(t.chain).feeOptions();
  if (o.unit === 'gwei') {
    const g = (x) => formatUnits(x, 'gwei');
    const lv = {};
    for (const [k, v] of Object.entries(o.levels)) lv[k] = typeof v === 'bigint' ? { gasPrice: g(v) } : { tip: g(v.tip), max: g(v.max) };
    return { unit: 'gwei', kind: o.kind, base: g(o.base), levels: lv };
  }
  return bigToStr(o);
}

async function quote({ tokenId, to, amount, max, fee }) {
  const t = allTokens().find((x) => x.id === tokenId);
  if (!t) throw new Error('Unknown token');
  if (t.chain === 'xmr') await ensureActiveXmr();
  const { wallet, addresses } = activeAccount();
  const from = t.chain === 'sol' ? solSource(addresses, t.id) : addrFor(addresses, t.chain);
  to = String(to || '').trim();
  if (to === from) throw new Error('That is this account\'s own address');
  let raw = 0n;
  if (!max) {
    if (!/^\d*\.?\d+$/.test(String(amount || '').trim())) throw new Error('Enter an amount');
    raw = parseUnits(String(amount).trim(), t.decimals);
    if (raw <= 0n) throw new Error('Amount must be more than 0');
  }
  if (t.chain === 'xmr') {
    if (max) throw new Error('Enter an amount to send Monero');
    if (!/^[48][1-9A-HJ-NP-Za-km-z]{94,105}$/.test(to)) throw new Error('That does not look like a Monero address');
    const id = crypto.randomUUID();
    quotes.set(id, { xmr: true, walletId: wallet.id, index: store.active.account, to, amount: raw.toString(), t, expires: Date.now() + 120_000, account: { ...store.active } });
    setTimeout(() => quotes.delete(id), 125_000);
    return {
      quoteId: id,
      review: {
        tokenId: t.id, symbol: t.symbol, chain: t.chain, network: CHAINS.xmr.name, from, to,
        amount: formatUnits(raw, t.decimals), amountRaw: raw.toString(),
        fee: '0.00008', maxFee: null, feeSymbol: 'XMR',
        feeNote: 'Monero network fee (estimate; the exact fee is set when the transaction is built, and shown after sending).',
        feeTokenId: 'xmr', expiresIn: 120,
      },
    };
  }
  const k = keys.deriveAccount(dec(wallet.seed), store.active.account).keys;
  const base = { token: t, from, to, amount: raw.toString(), max: !!max, fee };
  let q;
  if (t.chain === 'eth' || t.chain === 'bsc') q = await chains.evm.quote({ ...base, chain: t.chain, key: k.evm });
  else if (t.chain === 'ton') q = await chains.ton.quote({ ...base, keyTon: k.ton });
  else if (t.chain === 'sol') q = await chains.sol.quote({ ...base, key: from === addresses.sol ? k.sol : k.solAlt[from] });
  else q = await chains[t.chain].quote({ ...base, key: k[t.chain === 'tron' ? 'tron' : t.chain] });

  const id = crypto.randomUUID();
  quotes.set(id, { q, t, to, expires: Date.now() + 120_000, account: { ...store.active } });
  setTimeout(() => quotes.delete(id), 125_000);
  const nat = CHAINS[t.chain];
  return {
    quoteId: id,
    review: {
      tokenId: t.id, symbol: t.symbol, chain: t.chain, network: nat.name, from, to,
      amount: formatUnits(q.amount, t.decimals), amountRaw: q.amount,
      fee: formatUnits(q.fee, nat.decimals), maxFee: q.maxFee ? formatUnits(q.maxFee, nat.decimals) : null,
      feeSymbol: nat.native, feeNote: q.feeNote, feeTokenId: BUILTIN.find((b) => b.chain === t.chain && !b.contract).id,
      expiresIn: 120,
    },
  };
}

async function sign(quoteId) {
  const entry = quotes.get(quoteId);
  quotes.delete(quoteId); // single use
  if (!entry || Date.now() > entry.expires) throw new Error('This quote expired. Review the transaction again.');
  if (entry.account.wallet !== store.active.wallet || entry.account.account !== store.active.account) throw new Error('Account changed. Review the transaction again.');
  if (entry.xmr) {
    const w = store.wallets.find((x) => x.id === entry.walletId);
    const acct = w?.accounts.find((a) => a.index === entry.index);
    if (!acct?.xmr) throw new Error('Monero wallet is not ready yet');
    fs.mkdirSync(xmrDir(), { recursive: true });
    const r = await xmr.send({
      mnemonic: dec(w.seed), index: acct.index,
      path: path.join(xmrDir(), `${w.id}-${acct.index}.wallet`),
      password: acct.xmr.pw, restoreHeight: acct.xmr.restoreHeight, address: entry.to, amount: entry.amount,
    });
    if (!r.ok) throw new Error(r.error || 'Monero send failed');
    xmrBalCache.delete(store.active.wallet + ':' + store.active.account);
    logLocal({ tokenId: 'xmr', hash: r.txHash, time: Date.now(), dir: 'out', amount: entry.amount, fee: r.fee, counterparty: entry.to, status: 'pending', local: true });
    return { hash: r.txHash, explorer: CHAINS.xmr.explorer + r.txHash };
  }
  const hash = await entry.q.sign();
  const nat = CHAINS[entry.t.chain];
  logLocal({
    tokenId: entry.t.id, hash, time: Date.now(), dir: 'out', amount: entry.q.amount, fee: entry.q.fee,
    counterparty: entry.to, status: 'pending', local: true,
  });
  return { hash, explorer: nat.explorer + hash };
}

// ---- tokens ----------------------------------------------------------------
async function addToken({ chain, contract }) {
  if (!CHAINS[chain] || chain === 'btc') throw new Error('Pick a network that has tokens');
  contract = String(contract || '').trim();
  const mod = modOf(chain);
  if (!mod.validateAddress(contract)) throw new Error('That contract address is not valid for ' + CHAINS[chain].name);
  const id = `${chain}:${contract}`;
  if (allTokens().some((t) => t.chain === chain && t.contract?.toLowerCase() === contract.toLowerCase())) throw new Error('Token is already in the list');
  const info = chain === 'eth' || chain === 'bsc' ? await chains.evm.tokenInfo(chain, contract) : await mod.tokenInfo(contract);
  if (!(info.decimals >= 0 && info.decimals <= 36)) throw new Error('Token reports invalid decimals');
  const t = { id, chain, contract, symbol: info.symbol.slice(0, 12), name: info.name.slice(0, 40), decimals: info.decimals, cg: null, custom: true };
  store.customTokens.push(t); save(); priceCache.at = 0;
  return t;
}

// ---- IPC -------------------------------------------------------------------
// ---- swaps (see swap.js) ------------------------------------------------------
const swap = require('./swap').create({
  activeAccount: () => activeAccount(),
  active: () => store.active,
  setLocalStatus: (h, st) => setLocalStatus(h, st),
  allTokens: () => allTokens(),
  deriveKeys: () => { const { wallet } = activeAccount(); return keys.deriveAccount(dec(wallet.seed), store.active.account).keys; },
  solSource: (addresses, tokenId) => solSource(addresses, tokenId),
  logLocal: (item) => logLocal(item),
  // the coin you swapped into is added to the list if it is not there yet
  addCustomToken: (t) => {
    const native = require('./swap').NATIVE[t.chain];
    const all = allTokens();
    const hit = t.native || t.address === native ? all.find((x) => x.chain === t.chain && !x.contract) : all.find((x) => x.chain === t.chain && x.contract && x.contract.toLowerCase() === t.address.toLowerCase());
    if (hit) return hit.id;
    if (!CHAINS[t.chain] || t.chain === 'btc') return null;
    const n = { id: `${t.chain}:${t.address}`, chain: t.chain, contract: t.address, symbol: String(t.symbol).slice(0, 12), name: String(t.name).slice(0, 40), decimals: t.decimals, cg: null, custom: true, auto: true };
    store.customTokens.push(n); save(); priceCache.at = 0;
    return n.id;
  },
});

function register({ requireUnlocked, attemptPin }) {
  const h = (name, fn) => ipcMain.handle(name, requireUnlocked(async (_e, arg) => {
    try { return { ok: true, ...(await fn(arg || {})) }; } catch (e) { return { ok: false, error: e.message }; }
  }));
  h('wallet:state', () => { const s = publicState(); ensureActiveXmrBg(); return s; });
  h('wallet:swapTokens', (a) => swap.searchTokens(a));
  h('wallet:swapQuote', (a) => swap.quote(a));
  h('wallet:swapSign', (a) => swap.sign(a));
  h('wallet:swapStage', (a) => swap.stage(a));
  h('wallet:swapStatus', (a) => swap.status(a));
  h('wallet:logo', (a) => swap.logo(a));
  // the optional support transfer that goes with a swap: a normal send quote for 0.5% of the amount
  h('wallet:supportQuote', async ({ fromId, amount }) => {
    const { SUPPORT, FROM_CHAINS } = require('./swap');
    const t = allTokens().find((x) => x.id === fromId);
    if (!t || !FROM_CHAINS.includes(t.chain) || !SUPPORT.to[t.chain] || !/^\d*\.?\d+$/.test(String(amount || '').trim())) return { none: true };
    const raw = parseUnits(String(amount).trim(), t.decimals) * BigInt(SUPPORT.bps) / 10000n;
    if (raw <= 0n) return { none: true };
    const r = await quote({ tokenId: t.id, to: SUPPORT.to[t.chain], amount: formatUnits(raw, t.decimals) });
    return { quoteId: r.quoteId, percent: SUPPORT.percent, amount: r.review.amount, symbol: t.symbol, to: SUPPORT.to[t.chain], fee: r.review.maxFee || r.review.fee, feeSymbol: r.review.feeSymbol, feeTokenId: r.review.feeTokenId };
  });
  h('wallet:addListed', async ({ chain, address }) => {       // add a coin from the directory to the list
    const r = await swap.searchTokens({ chain, q: String(address || ''), limit: 5 });
    const t = r.tokens.find((x) => x.chain === chain && x.address.toLowerCase() === String(address).toLowerCase());
    if (!t) throw new Error('Token not found');
    if (t.native) throw new Error('That coin is already in the list');
    load();
    if (allTokens().some((x) => x.chain === chain && x.contract && x.contract.toLowerCase() === t.address.toLowerCase())) throw new Error('Token is already in the list');
    const n = { id: `${chain}:${t.address}`, chain, contract: t.address, symbol: t.symbol.slice(0, 12), name: t.name.slice(0, 40), decimals: t.decimals, cg: null, custom: true };
    store.customTokens.push(n); save(); priceCache.at = 0;
    return { token: n, state: publicState() };
  });
  h('wallet:create', ({ name }) => {
    ensureWallet();
    const m = keys.newMnemonic();
    addWallet(String(name || `Wallet ${store.wallets.length + 1}`).slice(0, 32), m);
    return { mnemonic: m, state: publicState() };
  });
  h('wallet:import', ({ name, mnemonic, replaceAuto }) => {
    ensureWallet();
    if (!keys.validMnemonic(mnemonic)) throw new Error('That seed phrase is not valid (check the words and their order)');
    // First-run import: the wallet this install made for itself minutes ago is
    // swapped for the user's own. Only ever that one untouched, just-made wallet.
    const auto = replaceAuto === true && store.wallets.length === 1 ? store.wallets[0] : null;
    const w = addWallet(String(name || (auto ? 'Main wallet' : 'Imported wallet')).slice(0, 32), keys.normalizeMnemonic(mnemonic));
    if (auto && auto.auto === true && auto.accounts.length === 1 && Date.now() - auto.createdAt < 30 * 60_000 && !Object.keys(store.localHistory).some((k) => k.startsWith(auto.id + ':'))) {
      store.wallets = store.wallets.filter((x) => x.id !== auto.id);
      store.active = { wallet: w.id, account: 0 };
      save();
    }
    return { state: publicState() };
  });
  h('wallet:addAccount', ({ walletId }) => {
    ensureWallet();
    const w = store.wallets.find((x) => x.id === walletId);
    if (!w) throw new Error('Wallet not found');
    let index = 0;                                   // lowest free number, so a deleted account can be added back
    while (w.accounts.some((a) => a.index === index)) index++;
    w.accounts.push({ index, name: `Account #${index + 1}` });
    store.active = { wallet: w.id, account: index };
    save();
    return { state: publicState() };
  });
  // Deleting needs the PIN. An account is only an entry in the list (same seed, so "Add account"
  // brings it back); deleting a wallet's last account removes that wallet and its seed from this PC.
  h('wallet:removeAccount', ({ walletId, index, pin }) => {
    ensureWallet();
    const w = store.wallets.find((x) => x.id === walletId);
    const a = w && w.accounts.find((x) => x.index === index);
    if (!a) throw new Error('Account not found');
    if (store.wallets.reduce((n, x) => n + x.accounts.length, 0) <= 1) throw new Error('This is your only account. It cannot be deleted.');
    const r = attemptPin(pin);
    if (!r.ok) throw new Error(r.error === 'locked_out' ? 'Too many wrong PINs. Try again later.' : `Wrong PIN${r.remaining != null ? ` (${r.remaining} left)` : ''}`);
    const wasActive = store.active.wallet === walletId && store.active.account === index;
    let removedWallet = false;
    if (w.accounts.length === 1) {
      store.wallets = store.wallets.filter((x) => x.id !== walletId);
      for (const k of Object.keys(store.localHistory || {})) if (k.startsWith(walletId + ':')) delete store.localHistory[k];
      removedWallet = true;
    } else {
      w.accounts = w.accounts.filter((x) => x.index !== index);
      delete (store.localHistory || {})[walletId + ':' + index];
    }
    if (wasActive || removedWallet && store.active.wallet === walletId) {
      const nw = store.wallets.find((x) => x.id === walletId) || store.wallets[0];
      store.active = { wallet: nw.id, account: nw.accounts[0].index };
    }
    save();
    return { state: publicState(), removedWallet };
  });
  h('wallet:select', ({ walletId, index }) => {
    ensureWallet();
    const w = store.wallets.find((x) => x.id === walletId);
    if (!w || !w.accounts.some((a) => a.index === index)) throw new Error('Account not found');
    store.active = { wallet: walletId, account: index };
    save();
    return { state: publicState() };
  });
  h('wallet:reveal', async ({ walletId, pin }) => {
    ensureWallet();
    const r = attemptPin(pin);
    if (!r.ok) throw new Error(r.error === 'locked_out' ? 'Too many wrong PINs. Try again later.' : `Wrong PIN${r.remaining != null ? ` (${r.remaining} left)` : ''}`);
    const w = store.wallets.find((x) => x.id === walletId);
    if (!w) throw new Error('Wallet not found');
    const mnemonic = dec(w.seed);
    // Also return the Monero 25-word seed for this wallet's active account, so
    // the XMR can be imported into any Monero wallet.
    const index = store.active.wallet === walletId ? store.active.account : 0;
    const x = await xmr.address(mnemonic, index).catch(() => ({ ok: false }));
    return { mnemonic, moneroSeed: x && x.ok ? x.moneroSeed : null };
  });
  h('wallet:rename', ({ walletId, index, name }) => {
    ensureWallet();
    const w = store.wallets.find((x) => x.id === walletId);
    if (!w) throw new Error('Wallet not found');
    name = String(name || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 32);
    if (!name) throw new Error('Enter a name');
    if (index == null) w.name = name;
    else { const a = w.accounts.find((x) => x.index === index); if (!a) throw new Error('Account not found'); a.name = name; }
    save();
    return { state: publicState() };
  });
  h('wallet:market', (a) => getMarket(a));
  h('wallet:balances', () => getBalances());
  h('wallet:prices', async () => ({ prices: await getPrices() }));
  h('wallet:history', () => getHistory());
  h('wallet:feeOptions', ({ tokenId }) => feeOptions(tokenId).then((options) => ({ options })));
  h('wallet:quote', (a) => quote(a));
  h('wallet:sign', ({ quoteId }) => sign(quoteId));
  h('wallet:addToken', async (a) => ({ token: await addToken(a) }));
  h('wallet:removeToken', ({ id }) => {
    load(); store.customTokens = store.customTokens.filter((t) => t.id !== id); save();
    return {};
  });
  h('wallet:qr', async ({ text }) => ({ dataUrl: await QRCode.toDataURL(String(text).slice(0, 200), { margin: 1, width: 360, color: { dark: '#000000', light: '#ffffff' } }) }));
  // deposits seen by the app on chains without a free history API (BSC)
  h('wallet:logIncoming', ({ tokenId, amountRaw }) => {
    const t = allTokens().find((x) => x.id === tokenId);
    if (!t || t.chain !== 'bsc' || !/^\d+$/.test(String(amountRaw))) return {};
    logLocal({ tokenId, hash: 'detected-' + Date.now(), time: Date.now(), dir: 'in', amount: String(amountRaw), fee: null, counterparty: null, status: 'confirmed', local: true, detected: true });
    return {};
  });
}

const explorerOk = (url) => [...Object.values(CHAINS).map((c) => c.explorer), ...Object.values(ADDR_EXPLORER)]
  .some((pre) => url.startsWith(pre) && /^[A-Za-z0-9_\-=]{20,120}$/.test(url.slice(pre.length)));

module.exports = { register, explorerOk };
