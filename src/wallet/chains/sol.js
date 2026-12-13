'use strict';
// Solana over public JSON-RPC. Transactions (legacy message format) are
// serialized and signed here with ed25519, so no Solana SDK is needed.
const { ed25519 } = require('@noble/curves/ed25519');
const { sha256 } = require('@noble/hashes/sha256');
const { base58 } = require('@scure/base');
const net = require('../net');

const RPCS = ['https://solana-rpc.publicnode.com', 'https://api.mainnet-beta.solana.com'];
async function rpc(method, params, order = RPCS) {
  let last;
  for (const u of order) {
    try { return await net.rpc(u, method, params); } catch (e) { last = e; }
  }
  throw last;
}

const SYSTEM = '11111111111111111111111111111111';
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL';
const BUDGET = 'ComputeBudget111111111111111111111111111111';

const dec = (s) => base58.decode(s);
function validateAddress(a) {
  try { return dec(String(a)).length === 32; } catch { return false; }
}

function isOnCurve(bytes) {
  try { ed25519.ExtendedPoint.fromHex(bytes); return true; } catch { return false; }
}
function findPda(seeds, programId) {
  const pid = dec(programId);
  const marker = new TextEncoder().encode('ProgramDerivedAddress');
  for (let bump = 255; bump >= 0; bump--) {
    const h = sha256(concat(...seeds, Uint8Array.of(bump), pid, marker));
    if (!isOnCurve(h)) return base58.encode(h);
  }
  throw new Error('no PDA');
}
const ataOf = (owner, mint, tokenProgram) => findPda([dec(owner), dec(tokenProgram), dec(mint)], ATA);

function concat(...arrs) {
  const out = new Uint8Array(arrs.reduce((s, a) => s + a.length, 0));
  let o = 0; for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}
function shortvec(n) {
  const b = [];
  for (;;) { let x = n & 0x7f; n >>= 7; if (n) { b.push(x | 0x80); } else { b.push(x); break; } }
  return Uint8Array.from(b);
}
const u64 = (v) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(v), true); return b; };
const u32 = (v) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, true); return b; };

// ix = { program, keys: [{ pubkey, signer, writable }], data }
function compile(payer, ixs, blockhash) {
  const metas = new Map();
  const touch = (pubkey, signer, writable) => {
    const m = metas.get(pubkey) || { pubkey, signer: false, writable: false };
    m.signer ||= signer; m.writable ||= writable; metas.set(pubkey, m);
  };
  touch(payer, true, true);
  for (const ix of ixs) { for (const k of ix.keys) touch(k.pubkey, k.signer, k.writable); touch(ix.program, false, false); }
  const all = [...metas.values()];
  const order = [
    all.filter((m) => m.signer && m.writable), all.filter((m) => m.signer && !m.writable),
    all.filter((m) => !m.signer && m.writable), all.filter((m) => !m.signer && !m.writable),
  ];
  // payer first
  order[0].sort((a, b) => (a.pubkey === payer ? -1 : b.pubkey === payer ? 1 : 0));
  const keys = order.flat();
  const index = new Map(keys.map((m, i) => [m.pubkey, i]));
  const header = Uint8Array.of(order[0].length + order[1].length, order[1].length, order[3].length);
  const ixBytes = ixs.map((ix) => concat(
    Uint8Array.of(index.get(ix.program)),
    shortvec(ix.keys.length), Uint8Array.from(ix.keys.map((k) => index.get(k.pubkey))),
    shortvec(ix.data.length), ix.data,
  ));
  return concat(header, shortvec(keys.length), ...keys.map((k) => dec(k.pubkey)), dec(blockhash), shortvec(ixs.length), ...ixBytes);
}

async function mintProgram(mint) {
  const info = await rpc('getAccountInfo', [mint, { encoding: 'base64' }]);
  const owner = info?.value?.owner;
  if (owner !== TOKEN && owner !== TOKEN22) throw new Error('Not an SPL token mint');
  return owner;
}

async function balances(addr, tokens) {
  const out = {};
  const native = tokens.find((t) => !t.contract);
  if (native) out[native.id] = String((await rpc('getBalance', [addr, { commitment: 'confirmed' }])).value);
  for (const t of tokens.filter((x) => x.contract)) {
    const r = await rpc('getTokenAccountsByOwner', [addr, { mint: t.contract }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
    out[t.id] = r.value.reduce((s, a) => s + BigInt(a.account.data.parsed.info.tokenAmount.amount), 0n).toString();
  }
  return out;
}

// Every SPL token (both token programs) this address holds: { mint: { amount, decimals } }
async function heldTokens(addr) {
  const out = {};
  for (const programId of [TOKEN, TOKEN22]) {
    const r = await rpc('getTokenAccountsByOwner', [addr, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }]);
    for (const a of r.value) {
      const i = a.account.data.parsed.info, amt = BigInt(i.tokenAmount.amount);
      if (amt <= 0n || i.tokenAmount.decimals === 0) continue;   // empty accounts and NFTs
      const cur = out[i.mint] || { amount: 0n, decimals: i.tokenAmount.decimals };
      cur.amount += amt; out[i.mint] = cur;
    }
  }
  for (const k of Object.keys(out)) out[k].amount = out[k].amount.toString();
  return out;
}

async function tokenInfo(mint) {
  const info = await rpc('getAccountInfo', [mint, { encoding: 'jsonParsed' }]);
  const p = info?.value?.data?.parsed;
  if (p?.type !== 'mint') throw new Error('Not an SPL token mint');
  return { decimals: p.info.decimals, symbol: mint.slice(0, 4).toUpperCase(), name: 'SPL token' };
}

async function history(addr, tokens) {
  // publicnode truncates signature lists for busy addresses; ask Solana's RPC first
  const sigs = await rpc('getSignaturesForAddress', [addr, { limit: 15 }], [RPCS[1], RPCS[0]]);
  const byMint = new Map(tokens.filter((t) => t.contract).map((t) => [t.contract, t]));
  const items = [];
  for (const s of sigs) {
    let tx;
    try { tx = await rpc('getTransaction', [s.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }]); } catch { continue; }
    if (!tx) continue;
    const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey || k);
    const i = keys.indexOf(addr);
    const time = (s.blockTime || tx.blockTime || Date.now() / 1000) * 1000;
    const status = s.err ? 'failed' : 'confirmed';
    let found = false;
    // token balance changes owned by us
    const pre = tx.meta?.preTokenBalances || [], post = tx.meta?.postTokenBalances || [];
    for (const pb of post.filter((b) => b.owner === addr)) {
      const t = byMint.get(pb.mint); if (!t) continue;
      const before = pre.find((b) => b.accountIndex === pb.accountIndex)?.uiTokenAmount.amount || '0';
      const diff = BigInt(pb.uiTokenAmount.amount) - BigInt(before);
      if (diff === 0n) continue;
      const other = post.find((b) => b.mint === pb.mint && b.owner !== addr)?.owner || null;
      items.push({ tokenId: t.id, hash: s.signature, time, dir: diff > 0n ? 'in' : 'out', amount: (diff < 0n ? -diff : diff).toString(), fee: null, counterparty: other, status });
      found = true;
    }
    for (const pb of pre.filter((b) => b.owner === addr && !post.some((p) => p.accountIndex === b.accountIndex))) {
      const t = byMint.get(pb.mint); if (!t || pb.uiTokenAmount.amount === '0') continue;
      items.push({ tokenId: t.id, hash: s.signature, time, dir: 'out', amount: pb.uiTokenAmount.amount, fee: null, counterparty: null, status });
      found = true;
    }
    if (i >= 0 && !found) {
      const fee = i === 0 ? BigInt(tx.meta.fee) : 0n;
      const diff = BigInt(tx.meta.postBalances[i]) - BigInt(tx.meta.preBalances[i]) + fee;
      if (diff !== 0n) {
        const other = keys.find((k, j) => j !== i && j < tx.meta.postBalances.length && tx.meta.postBalances[j] !== tx.meta.preBalances[j]) || null;
        items.push({ tokenId: 'sol', hash: s.signature, time, dir: diff > 0n ? 'in' : 'out', amount: (diff < 0n ? -diff : diff).toString(), fee: i === 0 ? String(fee) : null, counterparty: other, status });
      }
    }
  }
  return items;
}

async function feeOptions() {
  // priority fee in micro-lamports per compute unit
  let p = [];
  try { p = (await rpc('getRecentPrioritizationFees', [])).map((x) => x.prioritizationFee).sort((a, b) => a - b); } catch {}
  const pct = (q) => (p.length ? p[Math.min(p.length - 1, Math.floor(p.length * q))] : 0);
  return { unit: 'µlamports/CU', levels: { slow: 0, normal: Math.max(1000, pct(0.5)), fast: Math.max(20000, pct(0.9)) } };
}

async function quote({ token, from, to, amount, max, fee, key }) {
  if (!validateAddress(to)) throw new Error('Not a valid Solana address');
  const opts = await feeOptions();
  const micro = fee?.custom != null ? Number(fee.custom) : opts.levels[fee?.level || 'normal'];
  if (!(micro >= 0 && micro <= 50_000_000)) throw new Error('Priority fee must be 0 – 50,000,000 µlamports/CU');
  const cuLimit = token.contract ? 60000 : 1000;
  const ixs = [];
  if (micro > 0) {
    ixs.push({ program: BUDGET, keys: [], data: concat(Uint8Array.of(2), u32(cuLimit)) });
    ixs.push({ program: BUDGET, keys: [], data: concat(Uint8Array.of(3), u64(micro)) });
  }
  const baseFee = 5000n + BigInt(Math.ceil(micro * cuLimit / 1e6));
  let send, rent = 0n;
  const solBal = BigInt((await rpc('getBalance', [from, { commitment: 'confirmed' }])).value);

  if (!token.contract) {
    send = max ? solBal - baseFee : BigInt(amount);
    if (send <= 0n || send + baseFee > solBal) throw new Error('Not enough SOL for the amount plus network fee');
    // a brand-new recipient must receive at least the rent-exempt minimum
    const toInfo = await rpc('getAccountInfo', [to, { encoding: 'base64' }]);
    if (!toInfo?.value && send < 890880n) throw new Error('A new Solana address must receive at least 0.00089088 SOL');
    ixs.push({ program: SYSTEM, keys: [{ pubkey: from, signer: true, writable: true }, { pubkey: to, signer: false, writable: true }], data: concat(u32(2), u64(send)) });
  } else {
    const prog = await mintProgram(token.contract);
    const src = ataOf(from, token.contract, prog);
    const srcBal = await rpc('getTokenAccountBalance', [src]).then((r) => BigInt(r.value.amount)).catch(() => 0n);
    send = max ? srcBal : BigInt(amount);
    if (send <= 0n || send > srcBal) throw new Error(`Not enough ${token.symbol}`);
    // if "to" is a wallet, send to its token account (created if missing)
    const toInfo = await rpc('getAccountInfo', [to, { encoding: 'jsonParsed' }]);
    const toIsTokenAcct = toInfo?.value?.data?.parsed?.type === 'account';
    const dest = toIsTokenAcct ? to : ataOf(to, token.contract, prog);
    if (!toIsTokenAcct) {
      const destInfo = await rpc('getAccountInfo', [dest, { encoding: 'base64' }]);
      if (!destInfo?.value) {
        rent = BigInt(await rpc('getMinimumBalanceForRentExemption', [prog === TOKEN ? 165 : 170]));
        ixs.push({ program: ATA, data: Uint8Array.of(1), keys: [
          { pubkey: from, signer: true, writable: true }, { pubkey: dest, signer: false, writable: true },
          { pubkey: to, signer: false, writable: false }, { pubkey: token.contract, signer: false, writable: false },
          { pubkey: SYSTEM, signer: false, writable: false }, { pubkey: prog, signer: false, writable: false },
        ] });
      }
    }
    if (baseFee + rent > solBal) throw new Error('Not enough SOL to pay the network fee' + (rent ? ' and the recipient\'s token account rent' : ''));
    ixs.push({ program: prog, data: concat(Uint8Array.of(12), u64(send), Uint8Array.of(token.decimals)), keys: [
      { pubkey: src, signer: false, writable: true }, { pubkey: token.contract, signer: false, writable: false },
      { pubkey: dest, signer: false, writable: true }, { pubkey: from, signer: true, writable: false },
    ] });
  }

  return {
    amount: send.toString(), fee: (baseFee + rent).toString(),
    feeNote: (micro ? `priority ${micro} µlamports/CU` : 'no priority fee') + (rent ? ' · includes token account rent' : ''),
    async signOnly() {
      const { value } = await rpc('getLatestBlockhash', [{ commitment: 'finalized' }]);
      const msg = compile(from, ixs, value.blockhash);
      const sig = ed25519.sign(msg, key);
      return Buffer.from(concat(shortvec(1), sig, msg)).toString('base64');
    },
    async sign() {
      return rpc('sendTransaction', [await this.signOnly(), { encoding: 'base64', preflightCommitment: 'confirmed' }]);
    },
  };
}

module.exports = { rpc, validateAddress, balances, heldTokens, history, feeOptions, quote, tokenInfo, _test: { compile, ataOf } };
