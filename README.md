<div align="center">

<img src="docs/logo.png" width="120" alt="Great Architect of the Universe Wallet">

# Great Architect of the Universe — Wallet

**A private multi-chain crypto wallet for Windows.**
PIN-locked, hidden from screen capture, your keys stay on your PC.

<a href="../../releases/latest/download/GAOTU-Wallet-win-x64.zip"><img src="docs/download-button.svg" width="300" alt="Download for Windows"></a>

<sub><a href="../../releases/latest">All releases</a> · Windows 10/11, 64-bit</sub>

</div>

## Install

1. Click **Download for Windows** above.
2. Unzip it anywhere, for example your Desktop.
3. Open the **GAOTU Wallet** folder, run **Great Architect of the Universe.exe** and choose your PIN.

## Features

- **Multi-chain** — Bitcoin, Ethereum, Solana, BNB Smart Chain, TRON, TON and Monero, with USDT and USDC
- **Live prices & charts** — 1D / 1W / 1M / 1Y charts and market stats for every token
- **Send & receive** — fee options on send, QR codes on receive, multiple accounts and wallets
- **Your keys, your coins** — seed phrases are encrypted with Windows' own data protection and never leave your PC
- **PIN lock** — 4–8 digits, salted scrypt hash, growing lockout after wrong tries
- **Stealth** — optional hide-from-screen-capture, hide-from-taskbar, always-on-top

## Privacy

This is a self-custody wallet. It runs entirely on your computer — there is no account, no server storing your keys, and no antivirus or background scanning. Your seed phrase is yours alone; back it up and keep it safe.

---

## Build from source

You need [Node.js](https://nodejs.org) 20 or newer.

```
npm install
npm start
```

The code is plain Electron with no build step: `src/main.js` is the main process, `src/wallet` holds the chain logic and key handling, and `src/renderer` is the interface.

## Licence

Source code is released under the [MIT licence](LICENSE). The bundled Inter typeface is under the SIL Open Font License 1.1. The code has not had an independent security audit; read it and use it at your own risk.
