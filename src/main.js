'use strict';
const { app, BrowserWindow, ipcMain, powerMonitor, Menu, shell, Tray } = require('electron');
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
let sensitive = false;   // the renderer reports a PIN pad or seed phrase on screen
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
  // Always hidden from screenshots and recordings while the app is locked (PIN
  // entry) or a PIN pad / seed phrase is on screen, whatever the setting says.
  win.setContentProtection(!!s.captureProtection || !unlocked || sensitive);
  win.setSkipTaskbar(!!s.hideFromTaskbar);
  win.setAlwaysOnTop(!!s.alwaysOnTop);
}

function lock(reason) {
  if (!unlocked) return;
  unlocked = false; applyWindowSettings();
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
  win.once('ready-to-show', () => { if (!startHidden) win.show(); applyWindowSettings(); });
  // Closing the window keeps the wallet running in the tray (locked), so it can keep itself up to date.
  // "Quit" in the tray menu really closes it.
  win.on('close', (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
    lock('hidden');
  });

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
  unlocked = true; applyWindowSettings();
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
  if (r.ok) { unlocked = true; applyWindowSettings(); }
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

ipcMain.on('win:sensitive', (_e, on) => { const v = on === true; if (v !== sensitive) { sensitive = v; applyWindowSettings(); } });
ipcMain.on('win:control', (_e, action) => {
  if (!win) return;
  if (action === 'min') win.minimize();
  else if (action === 'max') (win.isMaximized() ? win.unmaximize() : win.maximize());
  else if (action === 'close') win.close();
});

wallet.register({ requireUnlocked, attemptPin });

// ---------------------------------------------------------------------------
// Updates: the latest GitHub release is compared with this version. Updating
// downloads that release's installer and hands over to it; nothing installs
// until the user presses Update.
// ---------------------------------------------------------------------------
const UPDATE_REPO = 'god333333333/gaotu-wallet';
const SETUP_NAME = 'GAOTU-Wallet-Setup.exe';
const isNewer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
let updateAsset = null;
async function checkUpdate() {
  const r = await fetch(`https://api.github.com/repos/${UPDATE_REPO}/releases/latest`, { headers: { 'User-Agent': 'gaotu-wallet', Accept: 'application/vnd.github+json' } });
  if (!r.ok) throw new Error('GitHub answered ' + r.status);
  const j = await r.json();
  const latest = String(j.tag_name || '').replace(/^v/, '');
  const a = (j.assets || []).find((x) => x.name === SETUP_NAME);
  const ok = /^\d+\.\d+\.\d+$/.test(latest) && !!a && String(a.browser_download_url).startsWith(`https://github.com/${UPDATE_REPO}/releases/download/`);
  updateAsset = ok ? { url: a.browser_download_url, size: a.size, digest: a.digest || null } : null;
  return { ok: true, current: app.getVersion(), latest, available: ok && isNewer(latest, app.getVersion()), notes: String(j.body || '').slice(0, 600) };
}
async function installUpdate() {
  if (!updateAsset) await checkUpdate();
  if (!updateAsset) throw new Error('No installer in the latest release');
  if (/electron(\.exe)?$/i.test(path.basename(process.execPath))) throw new Error('Updates only work in the installed app');
  const r = await fetch(updateAsset.url, { headers: { 'User-Agent': 'gaotu-wallet' } });
  if (!r.ok) throw new Error('Download failed (' + r.status + ')');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length !== updateAsset.size) throw new Error('The download was incomplete. Try again.');
  if (updateAsset.digest && updateAsset.digest.startsWith('sha256:') && crypto.createHash('sha256').update(buf).digest('hex') !== updateAsset.digest.slice(7)) throw new Error('The download did not match the published file.');
  const file = path.join(app.getPath('temp'), SETUP_NAME);
  fs.writeFileSync(file, buf);
  require('child_process').spawn(file, ['--update', path.dirname(process.execPath)], { detached: true, stdio: 'ignore' }).unref();
  setTimeout(() => app.quit(), 400);
  return { ok: true };
}

// ---- updates in the background -------------------------------------------------
// While the wallet runs it looks for a newer release now and then and downloads its installer
// quietly. Nothing is replaced while you use the app: the downloaded installer runs the next
// time the wallet starts. Only an installer whose SHA-256 matches the one GitHub publishes for
// the release file is ever kept or run.
const updDir = () => path.join(app.getPath('userData'), 'updates');
const pendingPath = () => path.join(updDir(), 'pending.json');
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const inInstalledApp = () => app.isPackaged && !/electron(\.exe)?$/i.test(path.basename(process.execPath));
function readPending() { try { return JSON.parse(fs.readFileSync(pendingPath(), 'utf8')); } catch { return null; } }
function clearPending() {
  try { for (const f of fs.readdirSync(updDir())) fs.unlinkSync(path.join(updDir(), f)); } catch {}
}
let bgBusy = false;
async function backgroundUpdate() {
  if (bgBusy || !inInstalledApp()) return;
  bgBusy = true;
  try {
    const c = await checkUpdate();
    const a = updateAsset;
    if (!c.available || !a || !a.digest || !/^sha256:[0-9a-f]{64}$/.test(a.digest)) return;
    const p = readPending();
    if (p && p.version === c.latest && fs.existsSync(p.file)) return;            // already waiting for the next start
    const r = await fetch(a.url, { headers: { 'User-Agent': 'gaotu-wallet' } });
    if (!r.ok) return;
    const buf = Buffer.from(await r.arrayBuffer());
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    if (buf.length !== a.size || sha !== a.digest.slice(7)) return;
    clearPending();
    fs.mkdirSync(updDir(), { recursive: true });
    const file = path.join(updDir(), `GAOTU-Wallet-Setup-${c.latest}.exe`);
    fs.writeFileSync(file, buf);
    fs.writeFileSync(pendingPath(), JSON.stringify({ version: c.latest, file, sha256: sha }));
    if (tray) tray.setToolTip(`GAOTU Wallet. Version ${c.latest} installs the next time it starts`);
  } catch {} finally { bgBusy = false; }
}
// At start: hand over to a downloaded installer if one is waiting. True when the app should stop here.
function applyPendingUpdate() {
  const p = readPending();
  if (!p) return false;
  try {
    const ok = inInstalledApp() && /^\d+\.\d+\.\d+$/.test(String(p.version)) && isNewer(p.version, app.getVersion())
      && typeof p.file === 'string' && path.dirname(p.file) === updDir() && fs.existsSync(p.file) && /^[0-9a-f]{64}$/.test(String(p.sha256)) && sha256File(p.file) === p.sha256;
    if (!ok) { clearPending(); return false; }
    const args = ['--update', path.dirname(process.execPath)];
    if (startHidden) args.push('--hidden');
    try { fs.unlinkSync(pendingPath()); } catch {}                                 // one try only: a failed install must not loop
    require('child_process').spawn(p.file, args, { detached: true, stdio: 'ignore' }).unref();
    return true;
  } catch { clearPending(); return false; }
}
ipcMain.handle('update:check', requireUnlocked(async () => { try { return await checkUpdate(); } catch (e) { return { ok: false, error: 'Could not check for updates: ' + e.message }; } }));
ipcMain.handle('update:install', requireUnlocked(async () => { try { return await installUpdate(); } catch (e) { return { ok: false, error: e.message }; } }));

let elevatedCache = null;
function isElevated() {
  if (elevatedCache !== null) return elevatedCache;
  try { require('child_process').execFileSync('net', ['session'], { stdio: 'ignore', windowsHide: true }); elevatedCache = true; }
  catch { elevatedCache = false; }
  return elevatedCache;
}

// ---------------------------------------------------------------------------
// One wallet at a time: starting it again (or its shortcut) brings the running one forward.
let tray = null, quitting = false;
const startHidden = process.argv.includes('--hidden');
function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show(); win.focus(); applyWindowSettings();
}
// Start with Windows: one value under the user's own Run key (the installer writes the same one).
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', RUN_NAME = 'GAOTU Wallet';
const reg = (args) => require('child_process').execFileSync('reg', args, { stdio: 'ignore', windowsHide: true });
function autoStartOn() { try { reg(['query', RUN_KEY, '/v', RUN_NAME]); return true; } catch { return false; } }
function setAutoStart(on) {
  if (!inInstalledApp()) return;
  try {
    if (on) reg(['add', RUN_KEY, '/v', RUN_NAME, '/t', 'REG_SZ', '/d', `"${process.execPath}" --hidden`, '/f']);
    else reg(['delete', RUN_KEY, '/v', RUN_NAME, '/f']);
    // remembered so an update keeps the choice
    reg(['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\GAOTUWallet', '/v', 'AutoStart', '/t', 'REG_DWORD', '/d', on ? '1' : '0', '/f']);
  } catch {}
}
function makeTray() {
  try {
    tray = new Tray(path.join(__dirname, '..', 'build', 'icon.ico'));
    tray.setToolTip('GAOTU Wallet');
    const menu = () => tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Open wallet', click: showWindow },
      { label: 'Check for updates', click: () => backgroundUpdate() },
      { label: 'Start with Windows', type: 'checkbox', checked: autoStartOn(), click: (i) => { setAutoStart(i.checked); menu(); } },
      { type: 'separator' },
      { label: 'Quit', click: () => { quitting = true; app.quit(); } },
    ]));
    menu();
    tray.on('click', showWindow);
    tray.on('double-click', showWindow);
  } catch { tray = null; }
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, argv) => { if (!argv.includes('--hidden')) showWindow(); });
  app.on('before-quit', () => { quitting = true; });
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    loadConfig();
    if (applyPendingUpdate()) { quitting = true; setTimeout(() => app.quit(), 300); return; }
    createWindow();
    makeTray();
    if (!tray) startHiddenFallback();
    setTimeout(backgroundUpdate, 15_000);
    setInterval(backgroundUpdate, 3 * 60 * 60_000);
  });
}
// without a tray icon a hidden window could never be reached: show it
function startHiddenFallback() { if (win && !win.isVisible()) win.show(); }
app.on('window-all-closed', () => app.quit());
