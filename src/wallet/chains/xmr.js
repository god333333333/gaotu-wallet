'use strict';
// Monero bridge. Monero's privacy-preserving crypto (CryptoNote addresses,
// RingCT, view-key chain scanning) is done by the official monero-ts library,
// run in a short-lived child of the app's own binary (ELECTRON_RUN_AS_NODE) so
// the WASM / worker threads never touch the Electron main process.
const { execFile } = require('child_process');
const path = require('path');

const HELPER = path.join(__dirname, '..', 'xmr-helper.mjs');
const NODE = 'http://node.monerodevs.org:18089';

function run(cmd, timeoutMs) {
  return new Promise((resolve) => {
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', XMR_CMD: JSON.stringify(cmd) };
    execFile(process.execPath, [HELPER], { env, timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (err, stdout) => {
        if (err && !stdout) return resolve({ ok: false, error: err.killed ? 'Monero node timed out' : err.message });
        try {
          const line = String(stdout).trim().split(/\r?\n/).filter(Boolean).pop();
          resolve(JSON.parse(line));
        } catch { resolve({ ok: false, error: 'Monero helper returned no result' }); }
      });
  });
}

module.exports = {
  NODE,
  // keys-only, offline, instant
  address: (mnemonic, index) => run({ op: 'address', mnemonic, index }, 45_000),
  // connects to the node and syncs the local cache
  balance: (opts) => run({ op: 'balance', server: NODE, ...opts }, 180_000),
  send: (opts) => run({ op: 'send', server: NODE, ...opts }, 240_000),
};
