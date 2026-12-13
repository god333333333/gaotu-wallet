'use strict';
// Swaps inside the wallet. Other people's services find the route and build the
// transaction; this file asks them for a quote, checks what came back, signs it
// with the user's key here in the main process and sends it. Keys never leave.
//
//   LI.FI    one API in front of ~40 exchanges and ~35 bridges (1inch, Kyber,
//            Sushi, OKX, Jupiter, DFlow, Across, Mayan, NEAR Intents, Layerswap...)
//            Ethereum, BNB Smart Chain, Solana, Bitcoin, TRON. No key needed.
//   Jupiter  Solana's own aggregator, asked directly as well; the better of the
//            two prices wins for Solana-to-Solana swaps.
//
// From and to: Ethereum, BNB Smart Chain, Solana, Bitcoin, TRON.
const { Wallet, Interface, getAddress, parseUnits, formatUnits } = require('ethers');
const { ed25519 } = require('@noble/curves/ed25519');
const { secp256k1 } = require('@noble/curves/secp256k1');
const { base58 } = require('@scure/base');
const btc = require('@scure/btc-signer');
const net = require('./net');
const { CHAINS } = require('./tokens');
const evm = require('./chains/evm');
const sol = require('./chains/sol');
const tron = require('./chains/tron');

const LIFI = 'https://li.quest/v1';
const JUP = 'https://lite-api.jup.ag/swap/v1';
const LCHAIN = { eth: 1, bsc: 56, sol: 1151111081099710, btc: 20000000000001, tron: 728126428 };
const CHAIN_OF = Object.fromEntries(Object.entries(LCHAIN).map(([k, v]) => [String(v), k]));
const NATIVE = { eth: '0x0000000000000000000000000000000000000000', bsc: '0x0000000000000000000000000000000000000000', sol: '11111111111111111111111111111111', btc: 'bitcoin', tron: 'T9yD14Nj9j7xAB4dbGeiX9h8unkKHxuWwb' };
const WSOL = 'So11111111111111111111111111111111111111112';
const FROM_CHAINS = ['eth', 'bsc', 'sol', 'btc', 'tron'];
const TRON_DIAMOND = 'TU3ymitEKCWQFtASkEeHaPb8NfZcJtCHLt';   // LI.FI's router on TRON (the diamondAddress its /chains API reports)
const TO_CHAINS = ['eth', 'bsc', 'sol', 'btc', 'tron'];
// LI.FI's router contract, the same address on Ethereum and BNB Smart Chain.
// Swap transactions and token approvals are only ever sent to this address.
const DIAMOND = '0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE';
const ERC20 = new Interface(['function approve(address spender, uint256 amount) returns (bool)', 'function allowance(address owner, address spender) view returns (uint256)', 'function balanceOf(address) view returns (uint256)']);
const hexBig = (h) => BigInt(h || '0x0');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isNative = (chain, address) => !address || address === NATIVE[chain] || (chain === 'sol' && address === WSOL);

// ---- token directory ---------------------------------------------------------
let dir = { at: 0, list: [], busy: null };
async function directory() {
  if (dir.list.length && Date.now() - dir.at < 3600_000) return dir.list;
  if (dir.busy) return dir.busy;
  dir.busy = (async () => {
    try {
      const r = await net.getJson(`${LIFI}/tokens?chains=${TO_CHAINS.map((c) => LCHAIN[c]).join(',')}&chainTypes=EVM,SVM,UTXO,TVM`, { timeout: 30000 });
      const list = [];
      for (const [id, toks] of Object.entries(r.tokens || {})) {
        const chain = CHAIN_OF[id]; if (!chain) continue;
        for (const t of toks) {
          if (!t.symbol || !(t.decimals >= 0)) continue;
          list.push({ chain, address: t.address, symbol: String(t.symbol).slice(0, 16), name: String(t.name || t.symbol).slice(0, 48), decimals: t.decimals,
            price: Number(t.priceUSD) || 0, logo: typeof t.logoURI === 'string' && t.logoURI.startsWith('https://') ? t.logoURI : null,
            ok: t.verificationStatus === 'verified', native: isNative(chain, t.address), major: Array.isArray(t.tags) && t.tags.includes('major_asset') });
        }
      }
      dir = { at: Date.now(), list, busy: null };
      return list;
    } catch (e) { dir.busy = null; if (dir.list.length) return dir.list; throw new Error('Could not load the token list: ' + e.message); }
  })();
  return dir.busy;
}
const MAJORS = ['ETH', 'BTC', 'SOL', 'BNB', 'TRX', 'USDT', 'USDC', 'WBTC', 'DAI', 'WETH', 'LINK', 'UNI', 'AAVE', 'JUP', 'BONK', 'WIF', 'PEPE', 'SHIB', 'CAKE', 'JTO', 'PYTH', 'RAY', 'LDO', 'ARB', 'ONDO', 'ENA', 'PENGU', 'TRUMP', 'FLOKI', 'DOGE'];
async function searchTokens({ chain, q, limit }) {
  const list = await directory();
  const s = String(q || '').trim().toLowerCase();
  const max = Math.min(Number(limit) || 60, 120);
  let pool = chain && chain !== 'all' ? list.filter((t) => t.chain === chain) : list;
  const score = (t) => {
    let v = 0;
    if (t.native) v += 60;
    if (t.major) v += 25;
    const mi = MAJORS.indexOf(t.symbol.toUpperCase()); if (mi >= 0 && t.ok) v += 40 - mi;
    if (t.ok) v += 15;
    if (t.price > 0) v += 5;
    if (t.logo) v += 3;
    if (s) {
      const sym = t.symbol.toLowerCase(), nm = t.name.toLowerCase();
      if (sym === s) v += 200; else if (sym.startsWith(s)) v += 90; else if (nm.startsWith(s)) v += 50; else if (sym.includes(s) || nm.includes(s)) v += 20;
      if (t.address.toLowerCase() === s) v += 500;
    }
    return v;
  };
  if (s) pool = pool.filter((t) => t.symbol.toLowerCase().includes(s) || t.name.toLowerCase().includes(s) || t.address.toLowerCase() === s);
  else pool = pool.filter((t) => t.ok && t.price > 0);
  return { tokens: pool.map((t) => [score(t), t]).sort((a, b) => b[0] - a[0]).slice(0, max).map((x) => x[1]), total: pool.length, chains: TO_CHAINS, fromChains: FROM_CHAINS };
}

// Token pictures come from many hosts, and the window may only show local
// images, so the main process fetches them (https, small, images only).
const logos = new Map();
async function logo({ url }) {
  url = String(url || '');
  if (!/^https:\/\/[^\s]+$/.test(url) || url.length > 400) throw new Error('bad url');
  if (logos.has(url)) return { data: logos.get(url) };
  let data = null;
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 7000);
    const r = await fetch(url, { signal: ctl.signal, redirect: 'follow' }); clearTimeout(t);
    const type = (r.headers.get('content-type') || '').split(';')[0].trim();
    if (r.ok && /^image\/(png|jpeg|webp|gif|svg\+xml)$/.test(type)) {
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length > 0 && buf.length <= 150_000) data = `data:${type};base64,${buf.toString('base64')}`;
    }
  } catch {}
  if (logos.size > 800) logos.delete(logos.keys().next().value);
  logos.set(url, data);
  return { data };
}

// ---- Solana: sign a transaction somebody else built -------------------------
function readShort(buf, o) { let n = 0, s = 0; for (;;) { const b = buf[o++]; n |= (b & 0x7f) << s; if (!(b & 0x80)) break; s += 7; } return [n, o]; }
function signSolTx(b64, priv, pubB58) {
  const buf = Buffer.from(b64, 'base64');
  let [nSig, o] = readShort(buf, 0);
  const sigStart = o; o += 64 * nSig;
  const msg = buf.subarray(o);
  let m = msg[0] & 0x80 ? 1 : 0;                         // versioned messages start with a version byte
  const required = msg[m]; m += 3;
  const [nKeys, k0] = readShort(msg, m);
  if (required !== nSig || nKeys < required) throw new Error('The swap transaction is malformed');
  const pub = Buffer.from(base58.decode(pubB58));
  let mine = -1;
  for (let i = 0; i < required; i++) {
    const key = msg.subarray(k0 + 32 * i, k0 + 32 * i + 32);
    if (key.equals(pub)) mine = i;
    else if (buf.subarray(sigStart + 64 * i, sigStart + 64 * i + 64).every((b) => b === 0)) throw new Error('The swap needs a signature this wallet cannot give');
  }
  if (mine !== 0) throw new Error('The swap transaction is not paid by this wallet');
  Buffer.from(ed25519.sign(msg, priv)).copy(buf, sigStart + 64 * mine);
  return buf.toString('base64');
}

// ---- providers ---------------------------------------------------------------
const lifiErr = (e) => {
  const m = String(e.body?.message || e.message || '');
  if (/no available quotes|no routes|not found|None of the available routes/i.test(m)) return new Error('No route for this pair and amount right now. Try a larger amount or another token.');
  if (/amount.*(too low|small)|minimum/i.test(m)) return new Error('That amount is too small for this swap.');
  return new Error(m.replace(/^li\.quest:\s*/, '').slice(0, 160) || 'The swap service did not answer');
};
async function lifiQuote({ from, to, raw, fromAddress, toAddress, slippage }, pick = {}) {
  const cross = from.chain !== to.chain;
  const p = new URLSearchParams({ fromChain: LCHAIN[from.chain], toChain: LCHAIN[to.chain], fromToken: from.address, toToken: to.address, fromAmount: raw.toString(), fromAddress, toAddress, slippage: String(slippage), integrator: 'gaotu-wallet' });
  if (pick.allow) p.set(cross ? 'allowBridges' : 'allowExchanges', pick.allow);
  if (pick.deny && pick.deny.length) p.set(cross ? 'denyBridges' : 'denyExchanges', pick.deny.join(','));
  let q;
  try { q = await net.getJson(`${LIFI}/quote?${p}`, { timeout: 25000, noRetry: true }); } catch (e) { throw lifiErr(e); }
  if (!q?.estimate?.toAmount || !q.transactionRequest) throw new Error('No route for this pair right now.');
  const usd = (arr) => (arr || []).reduce((s, f) => s + (Number(f.amountUSD) || 0), 0);
  return {
    provider: 'LI.FI', logo: /^https:\/\//.test(q.toolDetails?.logoURI || '') ? q.toolDetails.logoURI : null, tool: String(q.tool || ''), key: 'lifi:' + String(q.tool || ''), via: q.toolDetails?.name || q.tool || 'LI.FI',
    toAmount: BigInt(q.estimate.toAmount), toMin: BigInt(q.estimate.toAmountMin || q.estimate.toAmount),
    fromUsd: Number(q.estimate.fromAmountUSD) || 0, toUsd: Number(q.estimate.toAmountUSD) || 0,
    gasUsd: usd(q.estimate.gasCosts), feeUsd: usd(q.estimate.feeCosts), seconds: Number(q.estimate.executionDuration) || 0,
    approval: q.estimate.approvalAddress || null, tx: q.transactionRequest,
  };
}
async function jupQuote({ from, to, raw, slippage }) {
  const mint = (t) => (isNative('sol', t.address) ? WSOL : t.address);
  const q = await net.getJson(`${JUP}/quote?inputMint=${mint(from)}&outputMint=${mint(to)}&amount=${raw}&slippageBps=${Math.round(slippage * 10000)}&restrictIntermediateTokens=true`, { timeout: 12000, noRetry: true });
  if (!q?.outAmount) throw new Error('No Jupiter route');
  return {
    provider: 'Jupiter', logo: 'https://raw.githubusercontent.com/lifinance/types/main/src/assets/icons/exchanges/jupiter.svg', tool: 'jupiter', key: 'jupiter', via: [...new Set((q.routePlan || []).map((r) => r.swapInfo?.label).filter(Boolean))].slice(0, 2).join(' + ') || 'Jupiter',
    toAmount: BigInt(q.outAmount), toMin: BigInt(q.otherAmountThreshold || q.outAmount), fromUsd: 0, toUsd: 0, gasUsd: 0, feeUsd: 0, seconds: 0, approval: null, jup: q,
  };
}

// Optional support for the wallet's founders: 0.5% of what is paid in a swap, sent as its own
// ordinary transfer to these public addresses. Offered on the confirm screen, where it can be turned off.
const SUPPORT = {
  percent: 0.5, bps: 50,   // 0.5%
  to: {
    eth: '0x73a0F6EB2b7670f81254204364102da2eB26F674', bsc: '0x73a0F6EB2b7670f81254204364102da2eB26F674',
    sol: 'BYVZQ3saWcxxnNHZTz2R9LEc3Y9Qhw3p3z8P3Jbqp2Su', btc: 'bc1qq95ew8ep4xrkzm40l2e6n3mr35f9mz6fjrvrrg',
    // ton is not used yet (swaps cannot start there)
    ton: 'UQBwirXbpaZeslq-Lhi4OBsoglNMKABtSQu_VTxP8UZ8D3Ia', tron: 'TTph4f9MF4TVYPgSBhWfWfj3UKsfbmbgYk',
  },
};

// ---- the engine ----------------------------------------------------------------
function create(ctx) {
  // ctx: { activeAccount, allTokens, deriveKeys, solSource, addCustomToken, logLocal }
  const quotes = new Map();
  const fromRef = (t) => ({ chain: t.chain, address: t.contract || NATIVE[t.chain], symbol: t.symbol, decimals: t.decimals, id: t.id });

  async function quote({ fromId, to, amount, slippage, service }) {
    const ft = ctx.allTokens().find((t) => t.id === fromId);
    if (!ft || !FROM_CHAINS.includes(ft.chain)) throw new Error('This coin cannot be swapped from yet');
    if (!to || !TO_CHAINS.includes(to.chain) || !to.address) throw new Error('Pick the coin you want to receive');
    const known = (await directory()).find((t) => t.chain === to.chain && t.address.toLowerCase() === String(to.address).toLowerCase());
    if (!known) throw new Error('That token is not available for swapping');
    const from = fromRef(ft);
    if (from.chain === known.chain && from.address.toLowerCase() === known.address.toLowerCase()) throw new Error('Pick two different coins');
    if (!/^\d*\.?\d+$/.test(String(amount || '').trim())) throw new Error('Enter an amount');
    const raw = parseUnits(String(amount).trim(), from.decimals);
    if (raw <= 0n) throw new Error('Enter an amount');
    slippage = [0.001, 0.005, 0.01, 0.03].includes(Number(slippage)) ? Number(slippage) : 0.005;

    const { addresses } = ctx.activeAccount();
    const fromAddress = from.chain === 'sol' ? ctx.solSource(addresses, ft.id) : addresses[CHAINS[from.chain].addr];
    const toAddress = addresses[CHAINS[known.chain].addr];
    const args = { from, to: known, raw, fromAddress, toAddress, slippage };
    // Every service that can do this pair gets asked, so the choice is the user's. `service`
    // (a key from an earlier answer) refreshes just that one.
    const sol = from.chain === 'sol' && known.chain === 'sol';
    const good = [], seen = new Set();
    let firstErr = null;
    const take = (res) => { for (const r of res) { if (r.status === 'fulfilled') { if (!seen.has(r.value.key)) { seen.add(r.value.key); good.push(r.value); } } else firstErr = firstErr || r.reason; } };
    if (service) {
      if (!/^(jupiter|lifi:[a-z0-9_-]{1,40})$/i.test(String(service))) throw new Error('Unknown swap service');
      take(await Promise.allSettled([service === 'jupiter' ? (sol ? jupQuote(args) : Promise.reject(new Error('Jupiter only swaps inside Solana'))) : lifiQuote(args, { allow: service.slice(5) })]));
    } else {
      take(await Promise.allSettled([lifiQuote(args), ...(sol ? [jupQuote(args)] : [])]));
      for (let i = 0; i < 2 && good.some((g) => g.provider === 'LI.FI'); i++) {      // next-best services, one more each round
        const n = good.length;
        take(await Promise.allSettled([lifiQuote(args, { deny: good.filter((g) => g.provider === 'LI.FI').map((g) => g.tool) })]));
        if (good.length === n) break;
      }
    }
    if (!good.length) throw firstErr || new Error('No route for this pair right now.');
    good.sort((a, b) => (b.toAmount > a.toAmount ? 1 : b.toAmount < a.toAmount ? -1 : 0));
    const ref = good.find((g) => g.provider === 'LI.FI' && g.toUsd > 0);
    for (const g of good) if (g.provider === 'Jupiter' && ref) { g.fromUsd = ref.fromUsd; g.toUsd = ref.toUsd * Number(g.toAmount) / Number(ref.toAmount || 1n); }

    const active = { ...ctx.active() };
    const inp = Number(formatUnits(raw, from.decimals));
    const options = good.map((best) => {
      const id = require('crypto').randomUUID();
      quotes.set(id, { best, from, ft, to: known, raw, fromAddress, toAddress, slippage, active, expires: Date.now() + 60_000 });
      setTimeout(() => quotes.delete(id), 65_000);
      const out = Number(formatUnits(best.toAmount, known.decimals));
      return {
        quoteId: id, service: best.key, provider: best.provider, via: best.via, logo: best.logo || null,
        fromAmount: formatUnits(raw, from.decimals), toAmount: formatUnits(best.toAmount, known.decimals), toMin: formatUnits(best.toMin, known.decimals),
        rate: inp > 0 ? out / inp : 0, fromUsd: best.fromUsd, toUsd: best.toUsd, gasUsd: best.gasUsd, feeUsd: best.feeUsd, seconds: best.seconds,
        impact: best.fromUsd > 0 && best.toUsd > 0 ? (best.toUsd - best.fromUsd) / best.fromUsd : null,
        needsApproval: !!(best.approval && !isNative(from.chain, from.address) && (from.chain === 'eth' || from.chain === 'bsc' || from.chain === 'tron')),
        crossChain: from.chain !== known.chain, fromAddress, toAddress, slippage,
        from: { symbol: from.symbol, chain: from.chain }, to: { symbol: known.symbol, chain: known.chain, name: known.name },
      };
    });
    return { quoteId: options[0].quoteId, expiresIn: 60, quote: options[0], options };
  }

  // ---- senders, one per kind of chain
  async function sendEvm(q, key, note) {
    const chain = q.from.chain, url = CHAINS[chain].rpc, tx = q.best.tx;
    if (!tx.to || getAddress(tx.to) !== DIAMOND) throw new Error('The swap service returned an unexpected contract. Nothing was sent.');
    if (tx.chainId != null && BigInt(tx.chainId) !== CHAINS[chain].chainId) throw new Error('The swap service returned a transaction for another network.');
    const wallet = new Wallet('0x' + Buffer.from(key).toString('hex'));
    const me = q.fromAddress;
    const fees = async () => {
      const o = await evm.feeOptions(chain);
      if (o.kind === 'legacy') return { type: 0, gasPrice: o.levels.fast || o.levels.normal };
      const l = o.levels.fast || o.levels.normal; return { type: 2, maxPriorityFeePerGas: l.tip, maxFeePerGas: l.max };
    };
    const push = async (req) => {
      const nonce = Number(hexBig(await net.rpc(url, 'eth_getTransactionCount', [me, 'pending'])));
      return net.rpc(url, 'eth_sendRawTransaction', [await wallet.signTransaction({ ...req, ...(await fees()), nonce, chainId: CHAINS[chain].chainId })]);
    };
    const mined = async (hash) => {
      for (let i = 0; i < 60; i++) {
        await sleep(2500);
        const r = await net.rpc(url, 'eth_getTransactionReceipt', [hash]).catch(() => null);
        if (r) { if (hexBig(r.status) !== 1n) throw new Error('The approval failed on-chain. Nothing was swapped.'); return; }
      }
      throw new Error('The approval is taking too long. Try the swap again in a minute.');
    };
    const value = BigInt(tx.value || 0);
    const nativeBal = hexBig(await net.rpc(url, 'eth_getBalance', [me, 'latest']));
    if (!isNative(chain, q.from.address)) {
      const token = q.from.address;
      const bal = hexBig(await net.rpc(url, 'eth_call', [{ to: token, data: ERC20.encodeFunctionData('balanceOf', [me]) }, 'latest']));
      if (bal < q.raw) throw new Error(`Not enough ${q.from.symbol}`);
      if (!q.best.approval || getAddress(q.best.approval) !== DIAMOND) throw new Error('The swap service asked to approve an unexpected contract. Nothing was sent.');
      const allowance = hexBig(await net.rpc(url, 'eth_call', [{ to: token, data: ERC20.encodeFunctionData('allowance', [me, DIAMOND]) }, 'latest']));
      if (allowance < q.raw) {
        note('approve');
        const approve = async (amt) => {
          const data = ERC20.encodeFunctionData('approve', [DIAMOND, amt]);
          const gasLimit = await net.rpc(url, 'eth_estimateGas', [{ from: me, to: token, data }]).then((g) => hexBig(g) * 13n / 10n).catch(() => 90000n);
          await mined(await push({ to: token, value: 0n, data, gasLimit }));
        };
        if (allowance > 0n) await approve(0n);          // USDT-style tokens want the old allowance cleared first
        await approve(q.raw);                            // exactly this swap's amount, never unlimited
      }
    } else if (value < q.raw) throw new Error('The swap service returned an unexpected amount. Nothing was sent.');
    note('send');
    let gasLimit = tx.gasLimit ? hexBig(tx.gasLimit) : 0n;
    const est = await net.rpc(url, 'eth_estimateGas', [{ from: me, to: DIAMOND, data: tx.data, value: '0x' + value.toString(16) }]).then((g) => hexBig(g) * 13n / 10n).catch((e) => { if (!gasLimit) throw new Error('The swap would fail: ' + e.message.slice(0, 120)); return 0n; });
    if (est > gasLimit) gasLimit = est;
    const f = await fees();
    if (value + gasLimit * (f.gasPrice ?? f.maxFeePerGas) > nativeBal) throw new Error(`Not enough ${CHAINS[chain].native} for the swap plus the network fee`);
    return push({ to: DIAMOND, value, data: tx.data, gasLimit });
  }

  async function sendSol(q, key, note) {
    let b64;
    if (q.best.provider === 'Jupiter') {
      const r = await net.postJson(`${JUP}/swap`, { quoteResponse: q.best.jup, userPublicKey: q.fromAddress, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true,
        prioritizationFeeLamports: { priorityLevelWithMaxLamports: { maxLamports: 2_000_000, priorityLevel: 'high' } } }, { timeout: 20000, noRetry: true });
      b64 = r?.swapTransaction;
    } else b64 = q.best.tx?.data;
    if (!b64) throw new Error('The swap service did not return a transaction');
    const signed = signSolTx(b64, key, q.fromAddress);
    note('send');
    const sim = await sol.rpc('simulateTransaction', [signed, { encoding: 'base64', sigVerify: false, commitment: 'confirmed' }]).catch(() => null);
    if (sim?.value?.err) {
      const logs = (sim.value.logs || []).join(' ');
      throw new Error(/insufficient (funds|lamports)/i.test(logs) ? 'Not enough balance for the swap plus Solana fees' : /slippage|0x1771/i.test(logs) ? 'The price moved past your slippage limit. Try again.' : 'The swap would fail right now. Try again.');
    }
    return sol.rpc('sendTransaction', [signed, { encoding: 'base64', skipPreflight: true, maxRetries: 5 }]);
  }

  // TRON: the service sends a whole unsigned transaction. Only its contract call is taken from it,
  // and only if it is one call to LI.FI's router, made by this wallet, moving no more than the
  // amount entered. The transaction around it is rebuilt here. Tokens are approved for exactly
  // this swap's amount first.
  async function sendTron(q, key, note) {
    const me = q.fromAddress, tx = q.best.tx, T = 1_000_000n, token = isNative('tron', q.from.address) ? null : q.from.address;
    const bad = (m) => new Error(`The swap service returned ${m}. Nothing was sent.`);
    let p, feeLimit;
    try {
      const raw = tron.readPb(Buffer.from(String(tx.data || '').replace(/^0x/, ''), 'hex'));
      const contracts = raw.filter((f) => f[0] === 11);
      if (contracts.length !== 1) throw 0;
      const c = tron.readPb(contracts[0][1]);
      const any = tron.readPb(c.find((f) => f[0] === 2)[1]);
      if (c.find((f) => f[0] === 1)[1] !== 31n || any.find((f) => f[0] === 1)[1].toString() !== 'type.googleapis.com/protocol.TriggerSmartContract') throw 0;
      p = tron.readPb(any.find((f) => f[0] === 2)[1]);
      feeLimit = raw.find((f) => f[0] === 18)?.[1] || 0n;
    } catch { throw bad('a transaction this wallet cannot read'); }
    const get = (n) => p.find((f) => f[0] === n)?.[1];
    if (p.some((f) => ![1, 2, 3, 4].includes(f[0])) || !Buffer.isBuffer(get(1)) || !Buffer.isBuffer(get(2)) || !Buffer.isBuffer(get(4))) throw bad('an unexpected kind of transaction');
    if (!get(1).equals(Buffer.from(tron.addrBytes(me)))) throw bad('a transaction for another account');
    if (!get(2).equals(Buffer.from(tron.addrBytes(TRON_DIAMOND)))) throw bad('an unexpected contract');
    const callValue = typeof get(3) === 'bigint' ? get(3) : 0n, data = get(4).toString('hex');
    if (token ? callValue > 100n * T : (callValue < q.raw || callValue > q.raw + 100n * T)) throw bad('an unexpected amount');
    if (feeLimit <= 0n || feeLimit > 600n * T) throw bad('an unreasonable network fee limit');

    const need = (sun) => `about ${(Number(sun) / 1e6).toFixed(1)} TRX`;
    if (token) {
      const call = async (data) => { const r = await tron.simulate({ from: me, contract: token, data }); if (!r.ok || !r.out) throw new Error('Could not read the token contract. Try again.'); return BigInt('0x' + r.out.slice(0, 64)); };
      if (await call('70a08231' + tron.word(me)) < q.raw) throw new Error(`Not enough ${q.from.symbol}`);
      if (q.best.approval !== TRON_DIAMOND) throw new Error('The swap service asked to approve an unexpected contract. Nothing was sent.');
      const allowance = await call('dd62ed3e' + tron.word(me) + tron.word(TRON_DIAMOND));
      if (allowance < q.raw) {
        note('approve');
        const approve = async (amt) => {
          const d = '095ea7b3' + tron.word(TRON_DIAMOND) + tron.word(amt);
          const sim = await tron.simulate({ from: me, contract: token, data: d });
          if (!sim.ok) throw new Error('The approval would fail right now. Try again.');
          const have = await tron.resources(me), cost = await tron.callCost(sim.energy, 350, have);
          if (cost > have.trx) throw new Error(`Not enough TRX for the approval's network fee (${need(cost)})`);
          await tron.mined(await tron.sendTrigger({ param: tron.triggerParam(me, token, d, 0n), feeLimit: cost + cost / 2n + 5n * T, key }), 'The approval');
        };
        if (allowance > 0n) await approve(0n);          // USDT wants the old allowance cleared first
        await approve(q.raw);                            // exactly this swap's amount, never unlimited
      }
    }
    note('send');
    const sim = await tron.simulate({ from: me, contract: TRON_DIAMOND, data, callValue });
    if (!sim.ok) throw new Error('The swap would fail right now' + (sim.message ? ` (${sim.message})` : '') + '. Try again.');
    const have = await tron.resources(me), cost = await tron.callCost(sim.energy, data.length / 2 + 300, have);
    if (callValue + cost > have.trx) throw new Error(`Not enough TRX for the swap plus the network fee (${need(cost)})`);
    if (cost > feeLimit) feeLimit = cost + cost / 5n;
    if (feeLimit > 600n * T) throw new Error(`The network fee for this swap is unusually high (${need(cost)}). Nothing was sent.`);
    return tron.sendTrigger({ param: tron.triggerParam(me, TRON_DIAMOND, data, callValue), feeLimit, key });
  }

  // Bitcoin: the service sends a half-built transaction (PSBT). Every coin it
  // spends must be ours, and what leaves us must not exceed amount + a sane fee.
  async function sendBtc(q, key, note) {
    const tx = btc.Transaction.fromPSBT(Buffer.from(String(q.best.tx.data || ''), 'hex'));
    const mine = Buffer.from(btc.p2wpkh(secp256k1.getPublicKey(key, true)).script);
    let inSum = 0n, back = 0n, out = 0n;
    for (let i = 0; i < tx.inputsLength; i++) {
      const u = tx.getInput(i).witnessUtxo;
      if (!u || !Buffer.from(u.script).equals(mine)) throw new Error('The swap transaction spends coins that are not this wallet\'s. Nothing was sent.');
      inSum += u.amount;
    }
    for (let i = 0; i < tx.outputsLength; i++) { const o = tx.getOutput(i); if (Buffer.from(o.script).equals(mine)) back += o.amount; else out += o.amount; }
    const fee = inSum - back - out;
    if (out < q.raw || out > q.raw + 3000n) throw new Error('The swap transaction sends a different amount than you entered. Nothing was sent.');
    if (fee < 0n || fee > 200_000n || fee > q.raw / 4n + 20_000n) throw new Error('The swap transaction has an unreasonable network fee. Nothing was sent.');
    note('send');
    tx.sign(key); tx.finalize();
    const r = await fetch('https://mempool.space/api/tx', { method: 'POST', body: tx.hex });
    const t = await r.text();
    if (!r.ok) throw new Error('Bitcoin network rejected the transaction: ' + t.slice(0, 160));
    return t.trim();
  }

  const progress = new Map();   // quoteId -> 'approve' | 'send'
  async function sign({ quoteId }) {
    const q = quotes.get(quoteId);
    quotes.delete(quoteId);
    if (!q || Date.now() > q.expires) throw new Error('This price expired. Get a new quote.');
    const a = ctx.active();
    if (a.wallet !== q.active.wallet || a.account !== q.active.account) throw new Error('Account changed. Get a new quote.');
    const k = ctx.deriveKeys();
    const note = (s) => progress.set(quoteId, s);
    let hash;
    try {
      if (q.from.chain === 'eth' || q.from.chain === 'bsc') hash = await sendEvm(q, k.evm, note);
      else if (q.from.chain === 'sol') hash = await sendSol(q, q.fromAddress === ctx.activeAccount().addresses.sol ? k.sol : k.solAlt[q.fromAddress], note);
      else if (q.from.chain === 'btc') hash = await sendBtc(q, k.btc, note);
      else if (q.from.chain === 'tron') hash = await sendTron(q, k.tron, note);
      else throw new Error('This coin cannot be swapped from yet');
    } finally { setTimeout(() => progress.delete(quoteId), 60_000); }
    const toId = ctx.addCustomToken(q.to);                 // so the new coin shows in the list
    ctx.logLocal({ tokenId: q.ft.id, hash, time: Date.now(), dir: 'out', amount: q.raw.toString(), fee: '0', counterparty: `Swap to ${q.to.symbol}`, status: 'pending', local: true,
      swap: { to: q.to.symbol, toChain: q.to.chain, toAmount: formatUnits(q.best.toAmount, q.to.decimals), toTokenId: toId || null, service: q.best.provider === 'Jupiter' ? 'Jupiter' : q.best.via, at: Date.now() } });
    return { hash, explorer: CHAINS[q.from.chain].explorer + hash, toTokenId: toId, track: { hash, from: q.from.chain, to: q.to.chain, provider: q.best.provider } };
  }
  const stage = ({ quoteId }) => ({ stage: progress.get(quoteId) || null });

  async function status({ hash, from, to, provider }) {
    if (!FROM_CHAINS.includes(from) || !TO_CHAINS.includes(to) || !/^[0-9a-zA-Z]{32,100}$/.test(String(hash))) throw new Error('bad status request');
    if (provider === 'Jupiter' || (from === 'sol' && to === 'sol')) {
      const r = await sol.rpc('getSignatureStatuses', [[hash], { searchTransactionHistory: true }]);
      const s = r?.value?.[0];
      const state = !s ? 'pending' : s.err ? 'failed' : (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized') ? 'done' : 'pending';
      if (state !== 'pending' && ctx.setLocalStatus) ctx.setLocalStatus(hash, state === 'done' ? 'confirmed' : 'failed');
      return { state };
    }
    try {
      const r = await net.getJson(`${LIFI}/status?txHash=${hash}&fromChain=${LCHAIN[from]}&toChain=${LCHAIN[to]}`, { timeout: 12000, noRetry: true });
      const state = r.status === 'DONE' ? 'done' : r.status === 'FAILED' ? 'failed' : 'pending';
      if (state !== 'pending' && ctx.setLocalStatus) ctx.setLocalStatus(hash, state === 'done' ? 'confirmed' : 'failed');
      return { state, detail: r.substatusMessage || null, receiveHash: r.receiving?.txHash || null };
    } catch { return { state: 'pending' }; }
  }

  return { quote, sign, stage, status, searchTokens, logo };
}

module.exports = { create, signSolTx, SUPPORT, NATIVE, FROM_CHAINS, TO_CHAINS, _test: { lifiQuote, jupQuote, directory, searchTokens } };
