'use strict';
// Ethereum + BNB Smart Chain over public JSON-RPC (publicnode). Transactions
// are built and signed locally with ethers (offline signer, no provider).
// History: Blockscout for Ethereum; BSC has no free key-less indexer, so the
// wallet keeps its own log there (sends + deposits it detects).
const { Wallet, Interface, getAddress, isAddress, formatUnits } = require('ethers');
const net = require('../net');
const { CHAINS } = require('../tokens');

const ERC20 = new Interface([
  'function transfer(address to, uint256 amount) returns (bool)',
  'function balanceOf(address) view returns (uint256)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
  'function name() view returns (string)',
]);
const GWEI = 1_000_000_000n;
const hexBig = (h) => BigInt(h || '0x0');
const toHex = (n) => '0x' + BigInt(n).toString(16);

function validateAddress(a) { return isAddress(String(a)) && /^0x[0-9a-fA-F]{40}$/.test(String(a)); }

async function balances(chain, addr, tokens) {
  const url = CHAINS[chain].rpc;
  const out = {};
  const calls = [{ jsonrpc: '2.0', id: 0, method: 'eth_getBalance', params: [addr, 'latest'] }];
  tokens.filter((t) => t.contract).forEach((t, i) => calls.push({
    jsonrpc: '2.0', id: i + 1, method: 'eth_call',
    params: [{ to: t.contract, data: ERC20.encodeFunctionData('balanceOf', [addr]) }, 'latest'],
  }));
  const res = await net.postJson(url, calls);
  const byId = new Map((Array.isArray(res) ? res : [res]).map((r) => [r.id, r]));
  for (const t of tokens) {
    if (!t.contract) { out[t.id] = hexBig(byId.get(0)?.result).toString(); continue; }
    const idx = tokens.filter((x) => x.contract).indexOf(t) + 1;
    const r = byId.get(idx);
    if (r?.result && r.result !== '0x') out[t.id] = hexBig(r.result).toString();
  }
  return out;
}

async function tokenInfo(chain, contract) {
  const url = CHAINS[chain].rpc;
  const call = (fn) => net.rpc(url, 'eth_call', [{ to: contract, data: ERC20.encodeFunctionData(fn, []) }, 'latest'])
    .then((r) => ERC20.decodeFunctionResult(fn, r)[0]);
  const [decimals, symbol, name] = await Promise.all([call('decimals'), call('symbol'), call('name').catch(() => '')]);
  return { decimals: Number(decimals), symbol: String(symbol), name: String(name || symbol) };
}

async function history(chain, addr, tokens) {
  if (chain !== 'eth') return []; // BSC: local log only (see header)
  const base = `https://eth.blockscout.com/api/v2/addresses/${addr}`;
  const lc = addr.toLowerCase();
  const items = [];
  const [txs, transfers] = await Promise.all([
    net.getJson(`${base}/transactions`).catch(() => ({ items: [] })),
    net.getJson(`${base}/token-transfers?type=ERC-20`).catch(() => ({ items: [] })),
  ]);
  for (const tx of txs.items || []) {
    if (BigInt(tx.value || 0) === 0n) continue; // contract calls without ETH value show via token transfers
    const out = tx.from?.hash?.toLowerCase() === lc;
    items.push({
      tokenId: 'eth', hash: tx.hash, time: Date.parse(tx.timestamp) || Date.now(),
      dir: out ? (tx.to?.hash?.toLowerCase() === lc ? 'self' : 'out') : 'in',
      amount: String(tx.value), fee: out ? String(tx.fee?.value || '') : null,
      counterparty: out ? tx.to?.hash : tx.from?.hash,
      status: tx.status === 'error' ? 'failed' : tx.result === 'pending' ? 'pending' : 'confirmed',
    });
  }
  const byContract = new Map(tokens.filter((t) => t.contract).map((t) => [t.contract.toLowerCase(), t]));
  for (const tr of transfers.items || []) {
    const t = byContract.get(tr.token?.address?.toLowerCase() || tr.token?.address_hash?.toLowerCase());
    if (!t) continue;
    const out = tr.from?.hash?.toLowerCase() === lc;
    items.push({
      tokenId: t.id, hash: tr.transaction_hash, time: Date.parse(tr.timestamp) || Date.now(),
      dir: out ? 'out' : 'in', amount: String(tr.total?.value || '0'), fee: null,
      counterparty: out ? tr.to?.hash : tr.from?.hash, status: 'confirmed',
    });
  }
  return items;
}

async function feeOptions(chain) {
  const url = CHAINS[chain].rpc;
  if (chain === 'bsc') {
    const gp = hexBig(await net.rpc(url, 'eth_gasPrice'));
    return { unit: 'gwei', kind: 'legacy', base: gp, levels: { slow: gp, normal: gp * 12n / 10n, fast: gp * 2n } };
  }
  let [block, tip] = await Promise.all([
    net.rpc(url, 'eth_getBlockByNumber', ['latest', false]),
    net.rpc(url, 'eth_maxPriorityFeePerGas').then(hexBig).catch(() => GWEI / 10n),
  ]);
  const base = hexBig(block.baseFeePerGas);
  // nodes sometimes suggest a near-zero tip; keep at least 0.01 gwei so it gets mined
  if (tip < GWEI / 100n) tip = GWEI / 100n;
  const lv = (tipMul, baseMul) => {
    const p = tip * BigInt(tipMul) / 10n;
    return { tip: p, max: base * BigInt(baseMul) / 10n + p };
  };
  return { unit: 'gwei', kind: '1559', base, levels: { slow: lv(8, 12), normal: lv(10, 20), fast: lv(20, 25) } };
}

async function quote({ chain, token, from, to, amount, max, fee, key }) {
  if (!validateAddress(to)) throw new Error(`Not a valid ${CHAINS[chain].name} address`);
  to = getAddress(to);
  const url = CHAINS[chain].rpc;
  const opts = await feeOptions(chain);
  const nonce = hexBig(await net.rpc(url, 'eth_getTransactionCount', [from, 'pending']));

  let gas = { };
  if (opts.kind === 'legacy') {
    const gp = fee?.custom != null ? parseGwei(fee.custom.gasPrice) : opts.levels[fee?.level || 'normal'];
    gas = { type: 0, gasPrice: gp };
  } else if (fee?.custom != null) {
    const tip = parseGwei(fee.custom.tip), mx = parseGwei(fee.custom.max);
    if (mx < tip) throw new Error('Max fee must be at least the priority fee');
    gas = { type: 2, maxPriorityFeePerGas: tip, maxFeePerGas: mx };
  } else {
    const l = opts.levels[fee?.level || 'normal'];
    gas = { type: 2, maxPriorityFeePerGas: l.tip, maxFeePerGas: l.max };
  }
  const price = gas.gasPrice ?? gas.maxFeePerGas;

  let txReq, sendAmount, gasLimit;
  const nativeBal = hexBig(await net.rpc(url, 'eth_getBalance', [from, 'latest']));
  if (!token.contract) {
    gasLimit = 21000n;
    // contracts as recipients may need more; ask the node
    const code = await net.rpc(url, 'eth_getCode', [to, 'latest']);
    if (code && code !== '0x') gasLimit = hexBig(await net.rpc(url, 'eth_estimateGas', [{ from, to, value: '0x1' }])) * 12n / 10n;
    const maxFee = gasLimit * price;
    sendAmount = max ? nativeBal - maxFee : BigInt(amount);
    if (sendAmount <= 0n) throw new Error(`Not enough ${CHAINS[chain].native} to cover the network fee`);
    if (sendAmount + maxFee > nativeBal) throw new Error(`Not enough ${CHAINS[chain].native} for the amount plus network fee`);
    txReq = { to, value: sendAmount, data: '0x' };
  } else {
    const bal = hexBig(await net.rpc(url, 'eth_call', [{ to: token.contract, data: ERC20.encodeFunctionData('balanceOf', [from]) }, 'latest']));
    sendAmount = max ? bal : BigInt(amount);
    if (sendAmount <= 0n || sendAmount > bal) throw new Error(`Not enough ${token.symbol}`);
    const data = ERC20.encodeFunctionData('transfer', [to, sendAmount]);
    gasLimit = await net.rpc(url, 'eth_estimateGas', [{ from, to: token.contract, data }])
      .then((g) => hexBig(g) * 13n / 10n).catch(() => 100000n);
    if (gasLimit * price > nativeBal) throw new Error(`Not enough ${CHAINS[chain].native} to pay the network fee`);
    txReq = { to: token.contract, value: 0n, data };
  }

  const estFee = gasLimit * (gas.gasPrice ?? (opts.base + gas.maxPriorityFeePerGas < gas.maxFeePerGas ? opts.base + gas.maxPriorityFeePerGas : gas.maxFeePerGas));
  const tx = { ...txReq, ...gas, gasLimit, nonce: Number(nonce), chainId: CHAINS[chain].chainId };
  return {
    amount: sendAmount.toString(), fee: estFee.toString(), maxFee: (gasLimit * price).toString(),
    feeNote: gas.gasPrice != null ? `${formatUnits(gas.gasPrice, 'gwei')} gwei` : `max ${formatUnits(gas.maxFeePerGas, 'gwei')} gwei · tip ${formatUnits(gas.maxPriorityFeePerGas, 'gwei')} gwei`,
    signOnly() { return new Wallet('0x' + Buffer.from(key).toString('hex')).signTransaction(tx); },
    async sign() { return net.rpc(url, 'eth_sendRawTransaction', [await this.signOnly()]); },
  };
}

function parseGwei(v) {
  const s = String(v ?? '').trim();
  if (!/^\d+(\.\d{1,9})?$/.test(s)) throw new Error('Enter gas in gwei, e.g. 1.5');
  const [i, f = ''] = s.split('.');
  return BigInt(i) * GWEI + BigInt((f + '000000000').slice(0, 9));
}

module.exports = { validateAddress, balances, history, feeOptions, quote, tokenInfo };
