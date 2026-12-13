'use strict';
// TRON via TronGrid. Transactions are protobuf-encoded and signed locally
// (no tronweb); TronGrid is only used for block refs, reads and broadcast.
const { secp256k1 } = require('@noble/curves/secp256k1');
const { sha256 } = require('@noble/hashes/sha256');
const { b58c } = require('../keys');
const net = require('../net');

const API = 'https://api.trongrid.io';

function addrBytes(a) {
  const b = b58c.decode(String(a));
  if (b.length !== 21 || b[0] !== 0x41) throw new Error('bad address');
  return b;
}
function validateAddress(a) { try { addrBytes(a); return true; } catch { return false; } }
const hex = (u8) => Buffer.from(u8).toString('hex');

// --- minimal protobuf writer ---
function varint(n) {
  n = BigInt(n); const out = [];
  do { let b = Number(n & 0x7fn); n >>= 7n; if (n) b |= 0x80; out.push(b); } while (n);
  return Uint8Array.from(out);
}
const cat = (...a) => Buffer.concat(a.map((x) => Buffer.from(x)));
const fVarint = (num, v) => cat(varint((num << 3) | 0), varint(v));
const fBytes = (num, b) => cat(varint((num << 3) | 2), varint(b.length), b);

function rawTx({ refBlockBytes, refBlockHash, expiration, timestamp, contractType, typeUrl, param, feeLimit }) {
  const any = cat(fBytes(1, Buffer.from(typeUrl)), fBytes(2, param));
  const contract = cat(fVarint(1, contractType), fBytes(2, any));
  return cat(
    fBytes(1, refBlockBytes), fBytes(4, refBlockHash), fVarint(8, expiration),
    fBytes(11, contract), fVarint(14, timestamp), feeLimit ? fVarint(18, feeLimit) : Buffer.alloc(0),
  );
}

async function balances(addr, tokens) {
  const out = {};
  const r = await net.getJson(`${API}/v1/accounts/${addr}`);
  const acct = r.data?.[0];
  for (const t of tokens) {
    if (!t.contract) { out[t.id] = String(acct?.balance || 0); continue; }
    const entry = (acct?.trc20 || []).find((o) => t.contract in o);
    out[t.id] = entry ? String(entry[t.contract]) : '0';
  }
  return out;
}

async function tokenInfo(contract) {
  const r = await net.getJson(`${API}/v1/contracts/${contract}/tokens?limit=1`).catch(() => null);
  const call = async (sel) => {
    const res = await net.postJson(`${API}/wallet/triggerconstantcontract`, { owner_address: contract, contract_address: contract, function_selector: sel, parameter: '', visible: true });
    return res.constant_result?.[0] || '';
  };
  const decimals = parseInt(await call('decimals()'), 16);
  const symRaw = await call('symbol()');
  const strOf = (h) => { try { const len = parseInt(h.slice(64, 128), 16); return Buffer.from(h.slice(128, 128 + len * 2), 'hex').toString('utf8'); } catch { return ''; } };
  if (!Number.isFinite(decimals)) throw new Error('Not a TRC-20 token');
  const symbol = strOf(symRaw) || 'TRC20';
  return { decimals, symbol, name: r?.data?.[0]?.name || symbol };
}

async function history(addr, tokens) {
  const items = [];
  const [nat, trc] = await Promise.all([
    net.getJson(`${API}/v1/accounts/${addr}/transactions?limit=20`).catch(() => ({ data: [] })),
    net.getJson(`${API}/v1/accounts/${addr}/transactions/trc20?limit=20`).catch(() => ({ data: [] })),
  ]);
  const hexAddr = hex(addrBytes(addr));
  for (const tx of nat.data || []) {
    const c = tx.raw_data?.contract?.[0];
    if (c?.type !== 'TransferContract') continue;
    const v = c.parameter.value;
    const out = v.owner_address?.toLowerCase() === hexAddr;
    items.push({
      tokenId: 'tron', hash: tx.txID, time: tx.block_timestamp || Date.now(),
      dir: out ? 'out' : 'in', amount: String(v.amount), fee: out ? String(tx.ret?.[0]?.fee ?? '') : null,
      counterparty: b58c.encode(Buffer.from(out ? v.to_address : v.owner_address, 'hex')),
      status: tx.ret?.[0]?.contractRet === 'SUCCESS' ? 'confirmed' : 'failed',
    });
  }
  const byC = new Map(tokens.filter((t) => t.contract).map((t) => [t.contract, t]));
  for (const tr of trc.data || []) {
    const t = byC.get(tr.token_info?.address); if (!t) continue;
    const out = tr.from === addr;
    items.push({ tokenId: t.id, hash: tr.transaction_id, time: tr.block_timestamp, dir: out ? 'out' : 'in', amount: String(tr.value), fee: null, counterparty: out ? tr.to : tr.from, status: 'confirmed' });
  }
  return items;
}

async function energyPrice() {
  const p = await net.getJson(`${API}/wallet/getchainparameters`);
  return BigInt(p.chainParameter.find((x) => x.key === 'getEnergyFee')?.value || 100);
}

async function feeOptions() {
  return { unit: 'TRX fee limit', levels: { slow: 15, normal: 30, fast: 50 } };
}

async function quote({ token, from, to, amount, max, fee, key }) {
  if (!validateAddress(to)) throw new Error('Not a valid TRON address');
  const acct = (await net.getJson(`${API}/v1/accounts/${from}`)).data?.[0];
  const trx = BigInt(acct?.balance || 0);
  const toAcct = (await net.getJson(`${API}/v1/accounts/${to}`)).data?.[0];
  const res = await net.postJson(`${API}/wallet/getaccountresource`, { address: from, visible: true });
  const freeBw = BigInt((res.freeNetLimit || 0) - (res.freeNetUsed || 0) + (res.NetLimit || 0) - (res.NetUsed || 0));

  let contractType, typeUrl, param, send, estFee, feeLimit = 0n;
  if (!token.contract) {
    send = max ? trx : BigInt(amount);
    estFee = (freeBw >= 300n ? 0n : 300_000n) + (toAcct ? 0n : 1_000_000n); // bandwidth burn + new-account fee
    if (max) send -= estFee;
    if (send <= 0n || send + estFee > trx) throw new Error('Not enough TRX for the amount plus network fee');
    contractType = 1; typeUrl = 'type.googleapis.com/protocol.TransferContract';
    param = cat(fBytes(1, addrBytes(from)), fBytes(2, addrBytes(to)), fVarint(3, send));
  } else {
    const entry = (acct?.trc20 || []).find((o) => token.contract in o);
    const bal = BigInt(entry ? entry[token.contract] : 0);
    send = max ? bal : BigInt(amount);
    if (send <= 0n || send > bal) throw new Error(`Not enough ${token.symbol}`);
    const data = 'a9059cbb' + hex(addrBytes(to).slice(1)).padStart(64, '0') + send.toString(16).padStart(64, '0');
    const sim = await net.postJson(`${API}/wallet/triggerconstantcontract`, {
      owner_address: from, contract_address: token.contract, data, visible: true,
    });
    const energy = BigInt(sim.energy_used || 65000);
    const haveEnergy = BigInt(Math.max(0, (res.EnergyLimit || 0) - (res.EnergyUsed || 0)));
    estFee = (energy > haveEnergy ? (energy - haveEnergy) * (await energyPrice()) : 0n) + (freeBw >= 350n ? 0n : 350_000n);
    const limitTrx = fee?.custom != null ? Number(fee.custom) : (await feeOptions()).levels[fee?.level || 'normal'];
    if (!(limitTrx >= 1 && limitTrx <= 1000)) throw new Error('Fee limit must be 1 – 1000 TRX');
    feeLimit = BigInt(Math.round(limitTrx * 1e6));
    if (estFee > feeLimit) feeLimit = estFee + estFee / 5n; // never set a limit that would make it fail
    if (estFee > trx) throw new Error('Not enough TRX to pay the network fee (energy)');
    contractType = 31; typeUrl = 'type.googleapis.com/protocol.TriggerSmartContract';
    param = cat(fBytes(1, addrBytes(from)), fBytes(2, addrBytes(token.contract)), fBytes(4, Buffer.from(data, 'hex')));
  }

  return {
    amount: send.toString(), fee: estFee.toString(), maxFee: feeLimit ? feeLimit.toString() : undefined,
    feeNote: feeLimit ? `fee limit ${Number(feeLimit) / 1e6} TRX` : 'bandwidth',
    async signOnly(refOverride) {
      const blk = refOverride || await net.postJson(`${API}/wallet/getnowblock`, {});
      const num = BigInt(blk.block_header.raw_data.number);
      const numBytes = Buffer.alloc(8); numBytes.writeBigUInt64BE(num);
      const now = Date.now();
      const raw = rawTx({
        refBlockBytes: numBytes.subarray(6, 8), refBlockHash: Buffer.from(blk.blockID, 'hex').subarray(8, 16),
        expiration: now + 60_000, timestamp: now, contractType, typeUrl, param, feeLimit,
      });
      const txid = sha256(raw);
      const s = secp256k1.sign(txid, key);
      const sig = cat(s.toCompactRawBytes(), Uint8Array.of(s.recovery + 27));
      return { raw, txid, txBytes: cat(fBytes(1, raw), fBytes(2, sig)) };
    },
    async sign() {
      const { txid, txBytes } = await this.signOnly();
      const r = await net.postJson(`${API}/wallet/broadcasthex`, { transaction: txBytes.toString('hex') });
      if (!r.result) throw new Error('TRON network rejected the transaction: ' + (r.message ? Buffer.from(r.message, 'hex').toString() : r.code || 'unknown'));
      return hex(txid);
    },
  };
}

// ---- contract calls somebody else built (swaps) ---------------------------------
// minimal protobuf reader: [[field, BigInt | Buffer], ...]
function readPb(b) {
  const out = []; let o = 0;
  const vi = () => { let v = 0n, s = 0n; for (;;) { if (o >= b.length) throw new Error('bad transaction'); const x = b[o++]; v |= BigInt(x & 0x7f) << s; if (!(x & 0x80)) return v; s += 7n; if (s > 70n) throw new Error('bad transaction'); } };
  while (o < b.length) {
    const k = vi(), f = Number(k >> 3n), w = Number(k & 7n);
    if (w === 0) out.push([f, vi()]);
    else if (w === 2) { const n = Number(vi()); if (o + n > b.length) throw new Error('bad transaction'); out.push([f, Buffer.from(b.subarray(o, o + n))]); o += n; }
    else throw new Error('bad transaction');
  }
  return out;
}
const word = (v) => (typeof v === 'bigint' ? v.toString(16) : hex(addrBytes(v).slice(1))).padStart(64, '0');
// read-only call / dry run of a contract call
async function simulate({ from, contract, data, callValue }) {
  const r = await net.postJson(`${API}/wallet/triggerconstantcontract`, { owner_address: from, contract_address: contract, data, call_value: Number(callValue || 0), visible: true });
  // a call that would revert still answers result:true; it shows as a message and a non-SUCCESS ret
  const ok = !!r?.result?.result && !r.result.message && !(r.transaction?.ret || []).some((x) => x.ret && x.ret !== 'SUCCESS');
  return { ok, energy: BigInt(r?.energy_used || 0), out: r?.constant_result?.[0] || '', message: r?.result?.message ? Buffer.from(r.result.message, 'hex').toString().slice(0, 120) : '' };
}
async function resources(from) {
  const acct = (await net.getJson(`${API}/v1/accounts/${from}`)).data?.[0];
  const res = await net.postJson(`${API}/wallet/getaccountresource`, { address: from, visible: true });
  return {
    trx: BigInt(acct?.balance || 0),
    energy: BigInt(Math.max(0, (res.EnergyLimit || 0) - (res.EnergyUsed || 0))),
    bandwidth: BigInt(Math.max(0, (res.freeNetLimit || 0) - (res.freeNetUsed || 0) + (res.NetLimit || 0) - (res.NetUsed || 0))),
  };
}
// what a call would burn in TRX (sun), given what the account already has staked/free
async function callCost(energy, bytes, have) {
  return (energy > have.energy ? (energy - have.energy) * (await energyPrice()) : 0n) + (have.bandwidth >= BigInt(bytes) ? 0n : BigInt(bytes) * 1000n);
}
// sign and broadcast one TriggerSmartContract; `param` is the encoded contract message
async function sendTrigger({ param, feeLimit, key }) {
  const blk = await net.postJson(`${API}/wallet/getnowblock`, {});
  const numBytes = Buffer.alloc(8); numBytes.writeBigUInt64BE(BigInt(blk.block_header.raw_data.number));
  const now = Date.now();
  const raw = rawTx({ refBlockBytes: numBytes.subarray(6, 8), refBlockHash: Buffer.from(blk.blockID, 'hex').subarray(8, 16), expiration: now + 60_000, timestamp: now,
    contractType: 31, typeUrl: 'type.googleapis.com/protocol.TriggerSmartContract', param, feeLimit });
  const txid = sha256(raw);
  const sg = secp256k1.sign(txid, key);
  const r = await net.postJson(`${API}/wallet/broadcasthex`, { transaction: cat(fBytes(1, raw), fBytes(2, cat(sg.toCompactRawBytes(), Uint8Array.of(sg.recovery + 27)))).toString('hex') });
  if (!r.result) throw new Error('TRON network rejected the transaction: ' + (r.message ? Buffer.from(r.message, 'hex').toString() : r.code || 'unknown'));
  return hex(txid);
}
const triggerParam = (from, contract, data, callValue) => cat(fBytes(1, addrBytes(from)), fBytes(2, addrBytes(contract)), callValue ? fVarint(3, callValue) : Buffer.alloc(0), fBytes(4, Buffer.from(data, 'hex')));
// waits until the transaction is in a block; throws if it failed there
async function mined(txid, what) {
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const r = await net.postJson(`${API}/wallet/gettransactioninfobyid`, { value: txid }).catch(() => null);
    if (r && r.id) { if (r.result === 'FAILED' || (r.receipt?.result && r.receipt.result !== 'SUCCESS')) throw new Error(`${what} failed on-chain (${r.receipt?.result || 'failed'}). Nothing was swapped.`); return; }
  }
  throw new Error(`${what} is taking too long. Try the swap again in a minute.`);
}

module.exports = { validateAddress, balances, history, feeOptions, quote, tokenInfo, addrBytes, readPb, word, simulate, resources, callCost, sendTrigger, triggerParam, mined, _test: { rawTx, cat, fBytes, fVarint, addrBytes } };
