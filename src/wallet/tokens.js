'use strict';
// Built-in tokens. Contract addresses are the official ones published by the
// issuers (Tether, Circle) and checked against the chains' explorers.
// cg = CoinGecko id used for the USD price.

const CHAINS = {
  btc:  { name: 'Bitcoin',          native: 'BTC', decimals: 8,  addr: 'btc',  explorer: 'https://mempool.space/tx/' },
  eth:  { name: 'Ethereum',         native: 'ETH', decimals: 18, addr: 'evm',  explorer: 'https://etherscan.io/tx/', chainId: 1n,  rpc: 'https://ethereum-rpc.publicnode.com', cgPlatform: 'ethereum' },
  bsc:  { name: 'BNB Smart Chain',  native: 'BNB', decimals: 18, addr: 'evm',  explorer: 'https://bscscan.com/tx/',  chainId: 56n, rpc: 'https://bsc-rpc.publicnode.com',      cgPlatform: 'binance-smart-chain' },
  sol:  { name: 'Solana',           native: 'SOL', decimals: 9,  addr: 'sol',  explorer: 'https://solscan.io/tx/', cgPlatform: 'solana' },
  tron: { name: 'TRON',             native: 'TRX', decimals: 6,  addr: 'tron', explorer: 'https://tronscan.org/#/transaction/', cgPlatform: 'tron' },
  ton:  { name: 'TON',              native: 'TON', decimals: 9,  addr: 'ton',  explorer: 'https://tonviewer.com/transaction/', cgPlatform: 'the-open-network' },
  xmr:  { name: 'Monero',           native: 'XMR', decimals: 12, addr: 'xmr',  explorer: 'https://xmrchain.net/tx/', cgPlatform: 'monero', node: 'http://node.monerodevs.org:18089' },
};

const BUILTIN = [
  { id: 'btc',       chain: 'btc',  symbol: 'BTC',  name: 'Bitcoin',  decimals: 8,  cg: 'bitcoin' },
  { id: 'eth',       chain: 'eth',  symbol: 'ETH',  name: 'Ethereum', decimals: 18, cg: 'ethereum' },
  { id: 'eth:usdt',  chain: 'eth',  symbol: 'USDT', name: 'Tether',   decimals: 6,  cg: 'tether',   contract: '0xdAC17F958D2ee523a2206206994597C13D831ec7' },
  { id: 'eth:usdc',  chain: 'eth',  symbol: 'USDC', name: 'USD Coin', decimals: 6,  cg: 'usd-coin', contract: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' },
  { id: 'sol',       chain: 'sol',  symbol: 'SOL',  name: 'Solana',   decimals: 9,  cg: 'solana' },
  { id: 'sol:usdc',  chain: 'sol',  symbol: 'USDC', name: 'USD Coin', decimals: 6,  cg: 'usd-coin', contract: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' },
  { id: 'sol:usdt',  chain: 'sol',  symbol: 'USDT', name: 'Tether',   decimals: 6,  cg: 'tether',   contract: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB' },
  { id: 'bsc',       chain: 'bsc',  symbol: 'BNB',  name: 'BNB',      decimals: 18, cg: 'binancecoin' },
  { id: 'bsc:usdt',  chain: 'bsc',  symbol: 'USDT', name: 'Tether',   decimals: 18, cg: 'tether',   contract: '0x55d398326f99059fF775485246999027B3197955' },
  { id: 'bsc:usdc',  chain: 'bsc',  symbol: 'USDC', name: 'USD Coin', decimals: 18, cg: 'usd-coin', contract: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d' },
  { id: 'tron',      chain: 'tron', symbol: 'TRX',  name: 'TRON',     decimals: 6,  cg: 'tron' },
  { id: 'tron:usdt', chain: 'tron', symbol: 'USDT', name: 'Tether',   decimals: 6,  cg: 'tether',   contract: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t' },
  { id: 'ton',       chain: 'ton',  symbol: 'TON',  name: 'Toncoin (Gram)', decimals: 9, cg: 'the-open-network' },
  { id: 'ton:usdt',  chain: 'ton',  symbol: 'USDT', name: 'Tether',   decimals: 6,  cg: 'tether',   contract: 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs' },
  { id: 'xmr',       chain: 'xmr',  symbol: 'XMR',  name: 'Monero',   decimals: 12, cg: 'monero' },
];

module.exports = { CHAINS, BUILTIN };
