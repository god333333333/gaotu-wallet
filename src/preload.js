'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const WALLET_CALLS = new Set(['state', 'create', 'import', 'addAccount', 'select', 'reveal', 'balances', 'prices',
  'history', 'feeOptions', 'quote', 'sign', 'addToken', 'removeToken', 'qr', 'logIncoming', 'rename', 'market',
  'swapTokens', 'swapQuote', 'swapSign', 'swapStage', 'swapStatus', 'logo', 'addListed', 'removeAccount', 'supportQuote']);

contextBridge.exposeInMainWorld('warden', {
  auth: {
    status: () => ipcRenderer.invoke('auth:status'),
    setup: (pin) => ipcRenderer.invoke('auth:setup', pin),
    unlock: (pin) => ipcRenderer.invoke('auth:unlock', pin),
    lock: () => ipcRenderer.invoke('auth:lock'),
    change: (current, next) => ipcRenderer.invoke('auth:change', { current, next }),
    onLocked: (cb) => ipcRenderer.on('app:locked', (_e, reason) => cb(reason)),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (patch) => ipcRenderer.invoke('settings:set', patch),
  },
  sys: { info: () => ipcRenderer.invoke('sys:info') },
  update: { check: () => ipcRenderer.invoke('update:check'), install: () => ipcRenderer.invoke('update:install') },
  openExternal: (url) => ipcRenderer.invoke('open:external', url),
  // Only these wallet calls exist; seeds/keys never come back except via
  // 'reveal', which the main process gates behind the PIN.
  wallet: (method, arg) => (WALLET_CALLS.has(method)
    ? ipcRenderer.invoke('wallet:' + method, arg)
    : Promise.resolve({ ok: false, error: 'unknown call' })),
  onWalletChanged: (cb) => ipcRenderer.on('wallet:changed', () => cb()),
  win: {
    control: (a) => ipcRenderer.send('win:control', a),
    sensitive: (on) => ipcRenderer.send('win:sensitive', on === true),
    onMaximized: (cb) => ipcRenderer.on('win:maximized', (_e, v) => cb(v)),
  },
});
