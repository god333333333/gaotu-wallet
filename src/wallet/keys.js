'use strict';
// Seed phrases and per-chain key derivation. Runs only in the main process;
// private keys never cross into the renderer.
//
// Paths match the common wallets so the same seed restores elsewhere:
//   BTC  m/84'/0'/0'/0/i      native SegWit (bc1q...)      Electrum/Trust/Exodus
//   EVM  m/44'/60'/0'/0/i     ETH + BNB Smart Chain         MetaMask
//   TRON m/44'/195'/0'/0/i                                  TronLink/Trust
//   SOL  m/44'/501'/i'/0'     SLIP-10 ed25519               Phantom/Solflare
//        m/44'/501'/i'/0/0    BIP32 key used as ed25519 seed  Exodus      (extra address, same seed)
//        m/44'/501'/i'        SLIP-10 ed25519               Ledger/Trust (extra address, same seed)
//   TON  m/44'/607'/i'        SLIP-10 ed25519, wallet v4R2  Trust Wallet
const bip39 = require('@scure/bip39');
const { wordlist } = require('@scure/bip39/wordlists/english');
const { HDKey } = require('@scure/bip32');
const { secp256k1 } = require('@noble/curves/secp256k1');
const { ed25519 } = require('@noble/curves/ed25519');
const { hmac } = require('@noble/hashes/hmac');
const { sha512 } = require('@noble/hashes/sha512');
const { sha256 } = require('@noble/hashes/sha256');
const { keccak_256 } = require('@noble/hashes/sha3');
const { base58, createBase58check } = require('@scure/base');
const btc = require('@scure/btc-signer');
const { computeAddress } = require('ethers');
const { WalletContractV4 } = require('@ton/ton/dist/wallets/WalletContractV4');

const b58c = createBase58check(sha256);

const newMnemonic = () => bip39.generateMnemonic(wordlist, 128); // 12 words, CSPRNG
const normalizeMnemonic = (m) => String(m || '').trim().toLowerCase().split(/\s+/).join(' ');
const validMnemonic = (m) => bip39.validateMnemonic(normalizeMnemonic(m), wordlist);
const seedOf = (m) => bip39.mnemonicToSeedSync(normalizeMnemonic(m));

function slip10Ed25519(seed, path) {
  let I = hmac(sha512, new TextEncoder().encode('ed25519 seed'), seed);
  let k = I.slice(0, 32), c = I.slice(32);
  for (const idx of path) {
    const data = new Uint8Array(37);
    data[0] = 0; data.set(k, 1);
    new DataView(data.buffer).setUint32(33, (idx | 0x80000000) >>> 0);
    I = hmac(sha512, c, data);
    k = I.slice(0, 32); c = I.slice(32);
  }
  return k;
}

const hex = (u8) => Buffer.from(u8).toString('hex');

function tronAddressFromPriv(priv) {
  const pub = secp256k1.getPublicKey(priv, false).slice(1);
  const body = new Uint8Array(21);
  body[0] = 0x41; body.set(keccak_256(pub).slice(12), 1);
  return b58c.encode(body);
}

// Returns { addresses, keys } for one account index. keys stay in main.
function deriveAccount(mnemonic, index) {
  const seed = seedOf(mnemonic);
  const root = HDKey.fromMasterSeed(seed);

  const btcNode = root.derive(`m/84'/0'/0'/0/${index}`);
  const evmNode = root.derive(`m/44'/60'/0'/0/${index}`);
  const trxNode = root.derive(`m/44'/195'/0'/0/${index}`);
  const solPriv = slip10Ed25519(seed, [44, 501, index, 0]);
  const tonPriv = slip10Ed25519(seed, [44, 607, index]);
  const solPub = ed25519.getPublicKey(solPriv);
  // Other wallets put the same seed on other Solana addresses. They are watched and spendable too.
  const solAltKeys = { exodus: root.derive(`m/44'/501'/${index}'/0/0`).privateKey, ledger: slip10Ed25519(seed, [44, 501, index]) };
  const solAlt = Object.entries(solAltKeys).map(([kind, priv]) => ({ kind, address: base58.encode(ed25519.getPublicKey(priv)), priv }));
  const tonPub = ed25519.getPublicKey(tonPriv);
  const tonWallet = WalletContractV4.create({ workchain: 0, publicKey: Buffer.from(tonPub) });

  const addresses = {
    btc: btc.p2wpkh(btcNode.publicKey).address,
    evm: computeAddress('0x' + hex(evmNode.privateKey)),
    tron: tronAddressFromPriv(trxNode.privateKey),
    sol: base58.encode(solPub),
    solAlt: solAlt.map((a) => ({ kind: a.kind, address: a.address })),
    ton: tonWallet.address.toString({ bounceable: false, urlSafe: true }),
  };
  const keys = {
    btc: btcNode.privateKey,
    evm: evmNode.privateKey,
    tron: trxNode.privateKey,
    sol: solPriv,
    solAlt: Object.fromEntries(solAlt.map((a) => [a.address, a.priv])),
    ton: { secret: Buffer.concat([Buffer.from(tonPriv), Buffer.from(tonPub)]), wallet: tonWallet },
  };
  return { addresses, keys };
}

module.exports = { newMnemonic, validMnemonic, normalizeMnemonic, deriveAccount, b58c, tronAddressFromPriv };
