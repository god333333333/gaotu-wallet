// Monero helper. Runs as a short-lived child of the app's own binary with
// ELECTRON_RUN_AS_NODE=1 (so no separate Node runtime is shipped). All heavy
// WASM / worker-thread work (monero-ts) stays in this isolated process.
//
//   <binary> xmr-helper.mjs '<json command>'      (or XMR_CMD env var)
//   command: { op, mnemonic, index, server?, path?, password?, restoreHeight?, address?, amount? }
//   prints one JSON line { ok, ... } and exits.
//
// A balance/send keeps a local wallet cache file (path) so each sync only scans
// new blocks. The cache holds no secret the seed doesn't already give.
import moneroTs from 'monero-ts';
import crypto from 'crypto';
import fs from 'fs';

const L = 2n ** 252n + 27742317777372353535851937790883648493n;
const leToBig = (b) => { let n = 0n; for (let i = b.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(b[i]); return n; };
const bigToLe = (n) => { const b = Buffer.alloc(32); for (let i = 0; i < 32; i++) { b[i] = Number(n & 0xffn); n >>= 8n; } return b; };
// Deterministic Monero private spend key from the wallet's BIP39 mnemonic + account index.
const deriveSpend = (m, index) =>
  bigToLe(leToBig(crypto.createHmac('sha512', 'GAOTU Monero spend key v1').update(`${m.trim()}|${index || 0}`).digest().subarray(0, 32)) % L).toString('hex');

const NET = () => moneroTs.MoneroNetworkType.MAINNET;

async function daemonHeight(uri) {
  const d = await moneroTs.connectToDaemonRpc(uri);
  return d.getHeight();
}

// Returns { wallet, restoreHeight }. A new wallet starts ~1 day back so funds
// received right around setup aren't missed; an existing cache syncs onward.
async function openOrCreate(cmd) {
  const server = { uri: cmd.server };
  if (cmd.path && fs.existsSync(cmd.path)) {
    const wallet = await moneroTs.openWalletFull({ path: cmd.path, password: cmd.password || '', networkType: NET(), server });
    return { wallet, restoreHeight: cmd.restoreHeight != null ? Number(cmd.restoreHeight) : null };
  }
  let rh = cmd.restoreHeight != null ? Number(cmd.restoreHeight) : Math.max(0, (await daemonHeight(cmd.server)) - 720);
  const wallet = await moneroTs.createWalletFull({
    path: cmd.path || undefined,
    password: cmd.password || '',
    networkType: NET(),
    privateSpendKey: deriveSpend(cmd.mnemonic, cmd.index),
    server,
    restoreHeight: rh,
    proxyToWorker: false,
  });
  return { wallet, restoreHeight: rh };
}

async function main() {
  const cmd = JSON.parse(process.argv[2] || process.env.XMR_CMD || '{}');

  if (cmd.op === 'address') {
    const w = await moneroTs.createWalletKeys({ networkType: NET(), privateSpendKey: deriveSpend(cmd.mnemonic, cmd.index), language: 'English' });
    console.log(JSON.stringify({ ok: true, address: await w.getPrimaryAddress(), viewKey: await w.getPrivateViewKey(), moneroSeed: await w.getSeed() }));
    return;
  }

  const { wallet: w, restoreHeight } = await openOrCreate(cmd);
  try {
    await w.sync();                               // incremental from the wallet's own height
    if (cmd.path) { try { await w.save(); } catch {} }

    if (cmd.op === 'balance') {
      console.log(JSON.stringify({
        ok: true,
        address: await w.getPrimaryAddress(),
        balance: (await w.getBalance()).toString(),
        unlocked: (await w.getUnlockedBalance()).toString(),
        height: await w.getDaemonHeight(),
        restoreHeight,
      }));
    } else if (cmd.op === 'send') {
      const txs = await w.createTxs({ accountIndex: 0, address: cmd.address, amount: BigInt(cmd.amount), relay: true });
      const tx = Array.isArray(txs) ? txs[0] : txs;
      if (cmd.path) { try { await w.save(); } catch {} }
      console.log(JSON.stringify({ ok: true, txHash: tx.getHash(), fee: tx.getFee().toString(), amount: cmd.amount }));
    } else {
      console.log(JSON.stringify({ ok: false, error: 'unknown op' }));
    }
  } finally {
    try { await w.close(!!cmd.path); } catch {}
  }
}

main().then(() => process.exit(0)).catch((e) => {
  console.log(JSON.stringify({ ok: false, error: (e && e.message) || String(e) }));
  process.exit(0);
});
