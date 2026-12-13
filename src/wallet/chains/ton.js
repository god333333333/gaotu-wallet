'use strict';
// TON (Telegram's "Gram") via toncenter. Wallet contract v4R2, messages built
// and signed locally with @ton/core; toncenter only reads and broadcasts.
const { Address, beginCell, internal, external, storeMessage, SendMode, toNano } = require('@ton/core');
const net = require('../net');

const V2 = 'https://toncenter.com/api/v2';
const V3 = 'https://toncenter.com/api/v3';

function validateAddress(a) {
  try { Address.parse(String(a)); return true; } catch { return false; }
}
const raw = (a) => Address.parse(a).toRawString().toUpperCase();
const hexHash = (h) => (/^[0-9a-f]{64}$/i.test(h || '') ? h.toLowerCase() : Buffer.from(String(h || ''), 'base64').toString('hex'));

async function jettonWallet(owner, master) {
  const r = await net.getJson(`${V3}/jetton/wallets?owner_address=${encodeURIComponent(owner)}&jetton_address=${encodeURIComponent(master)}&limit=1`);
  return r.jetton_wallets?.[0] || null;
}

async function balances(addr, tokens) {
  const out = {};
  for (const t of tokens) {
    if (!t.contract) out[t.id] = String((await net.getJson(`${V2}/getAddressBalance?address=${encodeURIComponent(addr)}`)).result || '0');
    else out[t.id] = String((await jettonWallet(addr, t.contract))?.balance || '0');
  }
  return out;
}

async function tokenInfo(master) {
  const r = await net.getJson(`${V3}/jetton/masters?address=${encodeURIComponent(master)}&limit=1`);
  const j = r.jetton_masters?.[0];
  if (!j) throw new Error('Not a TON jetton');
  const meta = r.metadata?.[j.address]?.token_info?.[0] || {};
  return { decimals: Number(j.jetton_content?.decimals ?? meta.extra?.decimals ?? 9), symbol: j.jetton_content?.symbol || meta.symbol || 'JETTON', name: j.jetton_content?.name || meta.name || 'Jetton' };
}

async function history(addr, tokens) {
  const items = [];
  const me = raw(addr);
  const txs = await net.getJson(`${V3}/transactions?account=${encodeURIComponent(addr)}&limit=20&sort=desc`).catch(() => ({ transactions: [] }));
  for (const tx of txs.transactions || []) {
    const time = tx.now * 1000, hash = hexHash(tx.hash);
    const status = tx.description?.aborted ? 'failed' : 'confirmed';
    const inV = BigInt(tx.in_msg?.value || 0);
    if (tx.in_msg?.source && inV > 0n && !tx.in_msg.opcode?.startsWith?.('0x7362d09c')) {
      items.push({ tokenId: 'ton', hash, time, dir: 'in', amount: inV.toString(), fee: null, counterparty: tx.in_msg.source, status });
    }
    for (const m of tx.out_msgs || []) {
      const v = BigInt(m.value || 0);
      if (v === 0n) continue;
      items.push({ tokenId: 'ton', hash, time, dir: 'out', amount: v.toString(), fee: String(tx.total_fees || ''), counterparty: m.destination, status });
    }
  }
  for (const t of tokens.filter((x) => x.contract)) {
    const r = await net.getJson(`${V3}/jetton/transfers?owner_address=${encodeURIComponent(addr)}&jetton_master=${encodeURIComponent(t.contract)}&limit=20&sort=desc`).catch(() => ({ jetton_transfers: [] }));
    for (const j of r.jetton_transfers || []) {
      const out = raw(j.source) === me;
      items.push({ tokenId: t.id, hash: hexHash(j.transaction_hash), time: j.transaction_now * 1000, dir: out ? 'out' : 'in', amount: String(j.amount), fee: null, counterparty: out ? j.destination : j.source, status: j.transaction_aborted ? 'failed' : 'confirmed' });
    }
  }
  return items;
}

async function feeOptions() { return { unit: 'TON', fixed: true, levels: {} }; }

async function quote({ token, from, to, amount, max, keyTon }) {
  if (!validateAddress(to)) throw new Error('Not a valid TON address');
  const info = await net.getJson(`${V3}/walletInformation?address=${encodeURIComponent(from)}&use_v2=false`);
  const tonBal = BigInt(info.balance || 0);
  const seqno = info.status === 'active' ? Number(info.seqno || 0) : 0;
  const deployed = info.status === 'active';
  const dest = Address.parseFriendly(to);

  let msg, send, fee;
  if (!token.contract) {
    fee = toNano('0.006') + (deployed ? 0n : toNano('0.01'));
    send = max ? tonBal - fee : BigInt(amount);
    if (send <= 0n || send + fee > tonBal) throw new Error('Not enough TON for the amount plus network fee');
    msg = internal({ to: dest.address, value: send, bounce: dest.isBounceable, body: undefined });
  } else {
    const jw = await jettonWallet(from, token.contract);
    const bal = BigInt(jw?.balance || 0);
    send = max ? bal : BigInt(amount);
    if (!jw || send <= 0n || send > bal) throw new Error(`Not enough ${token.symbol}`);
    const attach = toNano('0.05'); // forwarded for jetton fees; unused part comes back
    fee = attach + (deployed ? 0n : toNano('0.01'));
    if (fee > tonBal) throw new Error('Not enough TON to pay the network fee (about 0.05 TON, most is refunded)');
    const body = beginCell()
      .storeUint(0x0f8a7ea5, 32).storeUint(0, 64).storeCoins(send)
      .storeAddress(dest.address).storeAddress(Address.parse(from))
      .storeBit(0).storeCoins(1n).storeBit(0).endCell();
    msg = internal({ to: Address.parse(jw.address), value: attach, bounce: true, body });
  }

  return {
    amount: send.toString(), fee: fee.toString(),
    feeNote: token.contract ? 'about 0.05 TON attached, unused part is refunded' : (deployed ? 'standard' : 'includes first-time wallet activation'),
    signOnly() {
      const { wallet, secret } = keyTon;
      const transfer = wallet.createTransfer({ seqno, secretKey: secret, messages: [msg], sendMode: SendMode.PAY_GAS_SEPARATELY + SendMode.IGNORE_ERRORS });
      const ext = external({ to: wallet.address, init: deployed ? undefined : wallet.init, body: transfer });
      return { transfer, cell: beginCell().store(storeMessage(ext)).endCell() };
    },
    async sign() {
      const { cell } = this.signOnly();
      const boc = cell.toBoc().toString('base64');
      const r = await net.postJson(`${V2}/sendBocReturnHash`, { boc });
      if (!r.ok) throw new Error('TON network rejected the transaction: ' + (r.error || 'unknown'));
      // explorers want the external-message hash as hex
      const h = r.result?.hash;
      if (h && /^[0-9a-f]{64}$/i.test(h)) return h.toLowerCase();
      if (h) return Buffer.from(h, 'base64').toString('hex');
      return Buffer.from(cell.hash()).toString('hex');
    },
  };
}

module.exports = { validateAddress, balances, history, feeOptions, quote, tokenInfo };
