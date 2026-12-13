'use strict';
// Bitcoin via mempool.space (balances, UTXOs, fee rates, history, broadcast).
// Native SegWit (P2WPKH). Change goes back to the same address.
const btc = require('@scure/btc-signer');
const { secp256k1 } = require('@noble/curves/secp256k1');
const net = require('../net');

const API = 'https://mempool.space/api';
const DUST = 546n;

function validateAddress(a) {
  try { btc.Address(btc.NETWORK).decode(String(a)); return true; } catch { return false; }
}

async function balances(addr) {
  const r = await net.getJson(`${API}/address/${addr}`);
  const c = r.chain_stats, m = r.mempool_stats;
  const confirmed = BigInt(c.funded_txo_sum) - BigInt(c.spent_txo_sum);
  const pending = BigInt(m.funded_txo_sum) - BigInt(m.spent_txo_sum);
  return { btc: (confirmed + pending).toString() };
}

async function history(addr) {
  const txs = await net.getJson(`${API}/address/${addr}/txs`);
  return txs.map((tx) => {
    let inSum = 0n, outSum = 0n, toOthers = 0n, counter = null;
    for (const o of tx.vout) {
      if (o.scriptpubkey_address === addr) inSum += BigInt(o.value);
      else { toOthers += BigInt(o.value); counter = counter || o.scriptpubkey_address; }
    }
    for (const i of tx.vin) if (i.prevout?.scriptpubkey_address === addr) outSum += BigInt(i.prevout.value);
    const sent = outSum > 0n;
    if (!sent) counter = tx.vin[0]?.prevout?.scriptpubkey_address || null;
    return {
      tokenId: 'btc', hash: tx.txid,
      time: (tx.status.block_time || Math.floor(Date.now() / 1000)) * 1000,
      dir: sent ? (toOthers === 0n ? 'self' : 'out') : 'in',
      amount: (sent ? toOthers : inSum).toString(),
      fee: sent ? String(tx.fee) : null,
      counterparty: counter,
      status: tx.status.confirmed ? 'confirmed' : 'pending',
    };
  });
}

async function feeOptions() {
  const f = await net.getJson(`${API}/v1/fees/recommended`);
  return {
    unit: 'sat/vB',
    levels: { slow: f.hourFee, normal: f.halfHourFee, fast: f.fastestFee },
    min: f.minimumFee || 1,
  };
}

// vbytes for P2WPKH: ~10.5 overhead + 68 per input + 31 per output
const vsize = (nIn, nOut) => Math.ceil(10.5 + 68 * nIn + 31 * nOut);

async function quote({ from, to, amount, max, fee, key }) {
  if (!validateAddress(to)) throw new Error('Not a valid Bitcoin address');
  const opts = await feeOptions();
  const rate = fee?.custom != null ? Number(fee.custom) : opts.levels[fee?.level || 'normal'];
  if (!(rate >= 1 && rate <= 2000)) throw new Error('Fee rate must be between 1 and 2000 sat/vB');

  const utxos = (await net.getJson(`${API}/address/${from}/utxo`))
    .map((u) => ({ ...u, value: BigInt(u.value) }))
    .sort((a, b) => (b.value > a.value ? 1 : -1));
  if (!utxos.length) throw new Error('No spendable BTC in this account');

  const rateB = BigInt(Math.ceil(rate));
  let picked = [], total = 0n, send = 0n, feeSat = 0n, change = 0n;
  if (max) {
    picked = utxos; total = utxos.reduce((s, u) => s + u.value, 0n);
    feeSat = BigInt(vsize(picked.length, 1)) * rateB;
    send = total - feeSat;
  } else {
    send = BigInt(amount);
    for (const u of utxos) {
      picked.push(u); total += u.value;
      feeSat = BigInt(vsize(picked.length, 2)) * rateB;
      if (total >= send + feeSat) break;
    }
    if (total < send + feeSat) throw new Error('Not enough BTC to cover the amount and network fee');
    change = total - send - feeSat;
    if (change < DUST) { feeSat += change; change = 0n; } // tiny change goes to the miners
  }
  if (send < DUST) throw new Error('Amount is below the Bitcoin dust limit (546 sats)');

  const pub = secp256k1.getPublicKey(key, true);
  const payment = btc.p2wpkh(pub);
  const tx = new btc.Transaction();
  for (const u of picked) tx.addInput({ txid: u.txid, index: u.vout, witnessUtxo: { script: payment.script, amount: u.value } });
  tx.addOutputAddress(to, send);
  if (change > 0n) tx.addOutputAddress(from, change);

  return {
    amount: send.toString(), fee: feeSat.toString(), feeNote: `${rate} sat/vB`,
    signOnly() { tx.sign(key); tx.finalize(); return tx; },
    async sign() { return broadcast(this.signOnly().hex); },
  };
}

async function broadcast(hex) {
  const r = await fetch(`${API}/tx`, { method: 'POST', body: hex });
  const t = await r.text();
  if (!r.ok) throw new Error('Bitcoin network rejected the transaction: ' + t.slice(0, 200));
  return t.trim();
}

module.exports = { validateAddress, balances, history, feeOptions, quote };
