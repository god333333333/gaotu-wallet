<div align="center">

<img src="docs/logo.png" width="120" alt="Great Architect of the Universe Wallet">

# Great Architect of the Universe — Wallet

**A private multi-chain crypto wallet for Windows.**
PIN-locked, hidden from screen capture, your keys stay on your PC.

<a href="../../releases/latest/download/GAOTU-Wallet-Setup.exe"><img src="docs/download-button.svg" width="300" alt="Download for Windows"></a>

<sub><a href="../../releases/latest">All releases</a> · Windows 10/11, 64-bit</sub>

</div>

## Install

1. Click **Download for Windows** above. You get `GAOTU-Wallet-Setup.exe`.
2. Run it. It downloads the newest version, installs it for your Windows account (no administrator rights) and adds a desktop shortcut. If the wallet is already installed it finds it and updates it instead.
3. Open the wallet, choose your PIN, then create a wallet, import one or skip.

The installer is not code-signed, so Windows SmartScreen may ask you to confirm with **More info → Run anyway**.

**Updates.** The wallet checks this repository's releases and shows an **Update** button when a new version is out; pressing it runs the same installer and keeps your wallets and settings. Closing the window keeps the wallet in the tray (locked); while it runs it also downloads a newer installer in the background, checks it against the SHA-256 GitHub publishes for the file, and runs it the next time the wallet starts. The installer can add the wallet to Windows startup (on by default, one switch on the first page or in the tray menu). To remove the app use Windows' *Installed apps* list; your wallets and settings stay on the PC.

## Features

- **Multi-chain** — Bitcoin, Ethereum, Solana, BNB Smart Chain, TRON, TON and Monero, with USDT and USDC
- **Live prices & charts** — 1D / 1W / 1M / 1Y charts and market stats for every token
- **Send & receive** — fee options on send, QR codes on receive, multiple accounts and wallets
- **Activity** — click any transaction for its full details (status, addresses, fee, transaction ID) with the block explorer one button away; sends that are not confirmed yet are greyed with a loader, and their amount leaves your balance right away
- **Swap** — trade coins inside the wallet on Ethereum, BNB Chain, Solana, Bitcoin and TRON (TRX, USDT and other TRON tokens) through LI.FI and Jupiter; several services are quoted and you pick one. Transactions are signed on your PC; the services charge their own fees. The confirm screen also shows an optional 0.5% wallet fee for the developers (a pixel heart next to the fees): it is on by default, one click removes it, and it is sent as a separate, visible transfer
- **Your keys, your coins** — seed phrases are encrypted with Windows' own data protection and never leave your PC
- **PIN lock** — 4–8 digits, salted scrypt hash, growing lockout after wrong tries
- **Works with your other wallets** — Solana addresses that Exodus, Ledger and Trust derive from the same seed are counted too, and SPL tokens you hold are added automatically
- **Private by default** — seed phrases stay blurred until you hover them, and the window is hidden from screen capture whenever a PIN pad or seed phrase is on screen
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
