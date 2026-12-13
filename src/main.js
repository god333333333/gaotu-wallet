'use strict';
const { app, BrowserWindow, ipcMain, powerMonitor, Menu, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { execFile } = require('child_process');
const wallet = require('./wallet');

// ---------------------------------------------------------------------------
// Config store (userData/warden-config.json)
// ---------------------------------------------------------------------------
const DEFAULT_SETTINGS = {
  captureProtection: false,  // off by default; user turns it on in Settings
  lockOnMinimize: true,
  autoLockMinutes: 5,        // 0 = never
  hideFromTaskbar: false,
  alwaysOnTop: false,
  realtimeMonitor: true,
  notifyOnDetection: true,
  scanOnStartup: false,
  animBackground: true,      // pixel field behind screens and popups
  animReceive: true,         // bills into the balance on deposits
  animSend: true,            // bills burn after a send
  animNumbers: true,         // rolling balance numbers
  animStickman: false,        // the stickman who lives in the window
  navItems: ['wallet'],      // extra nav entries besides Settings
};
const NAV_CHOICES = ['home', 'wallet', 'antivirus'];

const configPath = () => path.join(app.getPath('userData'), 'warden-config.json');
let config = { pin: null, settings: { ...DEFAULT_SETTINGS } };

function loadConfig() {
  try {
    const raw = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
    config = { pin: raw.pin || null, settings: { ...DEFAULT_SETTINGS, ...(raw.settings || {}) } };
  } catch { /* first run */ }
}
function saveConfig() {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(config, null, 2));
}

// ---------------------------------------------------------------------------
// PIN handling: scrypt hash + salt, lockout enforced here (not in the UI)
// ---------------------------------------------------------------------------
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
let unlocked = false;
let failed = 0;
let lockedUntil = 0;

function hashPin(pin, saltHex) {
  return crypto.scryptSync(String(pin), Buffer.from(saltHex, 'hex'), 32, SCRYPT).toString('hex');
}
function validPinFormat(pin) { return typeof pin === 'string' && /^\d{4,8}$/.test(pin); }

function setPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex');
  config.pin = { salt, hash: hashPin(pin, salt) };
  saveConfig();
}
function checkPin(pin) {
  if (!config.pin || !validPinFormat(pin)) return false;
  const a = Buffer.from(hashPin(pin, config.pin.salt), 'hex');
  const b = Buffer.from(config.pin.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------
let win;

function applyWindowSettings() {
  if (!win) return;
  const s = config.settings;
  // WDA_EXCLUDEFROMCAPTURE on Win10 2004+: window shows as blank/absent in
  // screenshots, OBS, Discord/Teams screen share, Snipping Tool, etc.
  win.setContentProtection(!!s.captureProtection);
  win.setSkipTaskbar(!!s.hideFromTaskbar);
  win.setAlwaysOnTop(!!s.alwaysOnTop);
}

function lock(reason) {
  if (!unlocked) return;
  unlocked = false;
  win?.webContents.send('app:locked', reason);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1040,
    minHeight: 660,
    frame: false,
    backgroundColor: '#000000',
    icon: path.join(__dirname, '..', 'build', 'icon.ico'),
    show: false,
    title: 'Great Architect of the Universe',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged,
    },
  });
  applyWindowSettings();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // Re-apply once the window is actually shown: on Windows setContentProtection
  // set before the first show doesn't stick, so capture-hiding was off until the
  // user toggled it. Applying again after show makes the saved setting take hold.
  win.once('ready-to-show', () => { win.show(); applyWindowSettings(); });

  win.on('minimize', () => { if (config.settings.lockOnMinimize) lock('minimized'); });
  win.on('maximize', () => win.webContents.send('win:maximized', true));
  win.on('unmaximize', () => win.webContents.send('win:maximized', false));

  // Block navigation / new windows from the renderer.
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

// Idle auto-lock
setInterval(() => {
  const mins = Number(config.settings.autoLockMinutes) || 0;
  if (unlocked && mins > 0 && powerMonitor.getSystemIdleTime() >= mins * 60) lock('idle');
}, 10_000);

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
const requireUnlocked = (fn) => (...args) => (unlocked ? fn(...args) : { ok: false, error: 'locked' });

ipcMain.handle('auth:status', () => ({ hasPin: !!config.pin, unlocked, lockedUntil }));

ipcMain.handle('auth:setup', (_e, pin) => {
  if (config.pin) return { ok: false, error: 'PIN already set' };
  if (!validPinFormat(pin)) return { ok: false, error: 'PIN must be 4–8 digits' };
  setPin(pin);
  unlocked = true;
  return { ok: true };
});

// Shared by the lock screen and by wallet actions that need the PIN again
// (revealing a seed phrase), so both count toward the same lockout.
function attemptPin(pin) {
  const now = Date.now();
  if (now < lockedUntil) return { ok: false, error: 'locked_out', lockedUntil };
  if (checkPin(pin)) { failed = 0; return { ok: true }; }
  failed += 1;
  // 5 free tries, then exponential back-off: 30s, 60s, 120s ... capped at 15 min
  if (failed >= 5) lockedUntil = now + Math.min(15 * 60_000, 30_000 * 2 ** (failed - 5));
  return { ok: false, error: 'wrong_pin', remaining: Math.max(0, 5 - failed), lockedUntil };
}

ipcMain.handle('auth:unlock', (_e, pin) => {
  const r = attemptPin(pin);
  if (r.ok) unlocked = true;
  return r;
});

ipcMain.handle('auth:lock', () => { lock('manual'); return { ok: true }; });

ipcMain.handle('auth:change', requireUnlocked((_e, { current, next }) => {
  if (!checkPin(current)) return { ok: false, error: 'Current PIN is wrong' };
  if (!validPinFormat(next)) return { ok: false, error: 'New PIN must be 4–8 digits' };
  setPin(next);
  return { ok: true };
}));

ipcMain.handle('settings:get', requireUnlocked(() => ({ ok: true, settings: config.settings })));
ipcMain.handle('settings:set', requireUnlocked((_e, patch) => {
  for (const k of Object.keys(patch || {})) {
    if (k === 'navItems') {
      if (Array.isArray(patch[k])) config.settings.navItems = NAV_CHOICES.filter((c) => patch[k].includes(c));
    } else if (k in DEFAULT_SETTINGS && typeof patch[k] === typeof DEFAULT_SETTINGS[k]) config.settings[k] = patch[k];
  }
  saveConfig();
  applyWindowSettings();
  return { ok: true, settings: config.settings };
}));

ipcMain.handle('sys:info', () => ({
  platform: process.platform,
  release: require('os').release(),
  host: require('os').hostname(),
  elevated: isElevated(),
  version: app.getVersion(),
}));

// Only these exact links may be opened in the user's browser.
const EXTERNAL_ALLOW = new Set(['https://simple.wikipedia.org/wiki/Organization']);
ipcMain.handle('open:external', (_e, url) => {
  url = String(url || '');
  if (!EXTERNAL_ALLOW.has(url) && !wallet.explorerOk(url)) return { ok: false };
  shell.openExternal(url);
  return { ok: true };
});

ipcMain.on('win:control', (_e, action) => {
  if (!win) return;
  if (action === 'min') win.minimize();
  else if (action === 'max') (win.isMaximized() ? win.unmaximize() : win.maximize());
  else if (action === 'close') win.close();
});

wallet.register({ requireUnlocked, attemptPin });

let elevatedCache = null;
function isElevated() {
  if (elevatedCache !== null) return elevatedCache;
  try { require('child_process').execFileSync('net', ['session'], { stdio: 'ignore', windowsHide: true }); elevatedCache = true; }
  catch { elevatedCache = false; }
  return elevatedCache;
}

// ---------------------------------------------------------------------------
app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  loadConfig();
  createWindow();
});
app.on('window-all-closed', () => app.quit());
