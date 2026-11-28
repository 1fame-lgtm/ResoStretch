'use strict';

const { app, BrowserWindow, Tray, Menu, Notification, globalShortcut, ipcMain, screen, desktopCapturer, dialog } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const display = require('./lib/display');
const { Settings, isMode } = require('./lib/store');
const { appIcon } = require('./lib/icon');

const MAIN = { width: 1240, height: 780, minWidth: 960, minHeight: 600 };
const CONFIRM = { width: 440, height: 208 };
const CONFIRM_SECONDS = 15;
const DISPLAY_SETTLE_MS = 600; // laisse Windows finir de réorganiser les écrans avant de placer une fenêtre
const MONITOR_REFRESH_DEBOUNCE_MS = 250;
const CAPTURE_EXCLUDE_MS = 150;
const MAX_CAPTURE_WIDTH = 2560;
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp'];
const SCALING_LABELS = { stretch: 'étirée', aspect: 'bandes noires', center: 'centrée' };

app.setAppUserModelId('com.resostretch.app');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  return;
}

let settings;
let mainWin;
let confirmWin;
let tray;
let monitors = [];
let pending = null; // résolution appliquée qui attend d'être confirmée : { monitorId, previous, mode, deadline, timer }
let notice = null; // dernier message pour l'utilisateur : { tone, text, at }
let quitting = false;
let refreshTimer = null;
// Écrans dont ResoStretch a changé la résolution depuis son lancement : seuls ceux-là sont
// remis à leur base en quittant (on ne touche jamais à un écran qu'on n'a pas modifié).
const touchedThisSession = new Set();
const hotkeys = {
  revert: { setting: 'revertHotkey', accelerator: null, error: null, action: () => runAction(revertAll) },
  toggle: { setting: 'toggleHotkey', accelerator: null, error: null, action: () => runAction(toggleStretch) },
};

// ---------- écrans ----------

const sameModeAndScaling = (a, b) => display.sameMode(a, b) && a.scaling === b.scaling;

// La base sert aussi de taille de référence de la dalle (aperçu, besoin d'étirer ou non).
function baseOf(monitor) {
  const { base } = settings.monitor(monitor.id);
  if (!base) throw new Error(`Pas de résolution de base pour ${monitor.gdiName}.`);
  return base;
}

const isBaseSize = (monitor, mode) => mode.width === baseOf(monitor).width && mode.height === baseOf(monitor).height;

function modeLabel(mode, monitor) {
  const size = `${mode.width} × ${mode.height} · ${mode.refresh} Hz`;
  return isBaseSize(monitor, mode) ? size : `${size} · ${SCALING_LABELS[mode.scaling] ?? 'mise à l\'échelle Windows'}`;
}

function monitorById(id) {
  const monitor = monitors.find((m) => m.id === id);
  if (!monitor) throw new Error('Cet écran n\'est plus branché. Actualise la liste.');
  return monitor;
}

function selectedMonitor() {
  return monitors.find((m) => m.id === settings.get().selectedMonitor) ?? monitors[0];
}

// Ce qui est affiché maintenant, sous forme de mode réapplicable.
function currentMode(monitor) {
  const { width, height, refresh, scaling } = monitor.current;
  return { width, height, refresh, scaling: scaling === 'custom' ? 'preferred' : scaling };
}

// Au premier passage d'un écran, sa base = ce qu'il affiche à ce moment-là, avant que ResoStretch
// n'y touche. (La résolution « préférée » annoncée par Windows n'est pas fiable sans EDID.)
function ensureBase(monitor) {
  if (settings.monitor(monitor.id).base) return;
  settings.updateMonitor(monitor.id, { base: currentMode(monitor) });
}

function refreshMonitors() {
  monitors = display.listMonitors();
  for (const monitor of monitors) ensureBase(monitor);
  if (monitors.length > 0 && !monitors.some((m) => m.id === settings.get().selectedMonitor)) {
    settings.update({ selectedMonitor: (monitors.find((m) => m.primary) ?? monitors[0]).id });
  }
  return monitors;
}

function applyToMonitor(monitor, mode) {
  const base = baseOf(monitor);
  display.applyMode(monitor.gdiName, mode, { persist: settings.get().persist, reference: base });
  if (display.sameMode(mode, base)) touchedThisSession.delete(monitor.id);
  else touchedThisSession.add(monitor.id);
}

// Fenêtre Electron qui correspond à un écran Windows (même coin haut-gauche en pixels physiques).
function electronDisplayFor(monitor) {
  const { x, y } = display.readCurrent(monitor.gdiName);
  return screen.getAllDisplays().find((d) => {
    const rect = screen.dipToScreenRect(null, d.bounds);
    return rect.x === x && rect.y === y;
  }) ?? screen.getPrimaryDisplay();
}

// ---------- état partagé avec les fenêtres ----------

function publicSettings() {
  const s = settings.get();
  const wallpaperUrl = s.wallpaper && fs.existsSync(s.wallpaper)
    ? `${pathToFileURL(s.wallpaper).href}?v=${fs.statSync(s.wallpaper).mtimeMs}`
    : null;
  return { ...s, wallpaperUrl };
}

function publicState() {
  return {
    settings: publicSettings(),
    monitors: monitors.map((m) => {
      const saved = settings.monitor(m.id);
      return { ...m, saved, atBase: Boolean(saved.base) && display.sameMode(m.current, saved.base) };
    }),
    pending: pending && {
      monitorId: pending.monitorId,
      mode: pending.mode,
      previous: pending.previous,
      deadline: pending.deadline,
      seconds: CONFIRM_SECONDS,
      label: modeLabel(pending.mode, monitorById(pending.monitorId)),
    },
    notice,
    hotkeyErrors: { revert: hotkeys.revert.error, toggle: hotkeys.toggle.error },
  };
}

function broadcastState() {
  const state = publicState();
  for (const win of [mainWin, confirmWin]) {
    if (win && !win.isDestroyed()) win.webContents.send('state', state);
  }
  rebuildTrayMenu();
}

function setNotice(tone, text) {
  notice = text ? { tone, text, at: Date.now() } : null;
}

// Actions lancées hors de la fenêtre (raccourci, minuteur, zone de notification) : l'erreur est
// montrée à l'utilisateur, jamais avalée en silence.
function runAction(action) {
  try {
    action();
  } catch (error) {
    console.error('[ResoStretch]', error);
    setNotice('error', error.message);
    if (!mainWin.isVisible() && Notification.isSupported()) {
      new Notification({ title: 'ResoStretch', body: error.message, icon: appIcon(64) }).show();
    }
  }
  refreshMonitors();
  broadcastState();
}

// ---------- appliquer / confirmer / revenir ----------

function applyFromApp(monitorId, mode) {
  if (!isMode(mode)) throw new Error('Mode invalide.');
  const monitor = monitorById(monitorId);
  const saved = settings.monitor(monitorId);
  // Une résolution non confirmée sur un autre écran est annulée d'abord. Sur le même écran,
  // le retour se fera vers la résolution d'avant la toute première.
  if (pending && pending.monitorId !== monitorId) resolvePending(false);
  const previous = pending ? pending.previous : currentMode(monitor);
  clearPending();

  applyToMonitor(monitor, mode);
  setNotice(null, null);

  const isBase = saved.base && display.sameMode(saved.base, mode);
  const alreadyConfirmed = saved.last && sameModeAndScaling(saved.last, mode);
  if (!isBase && !alreadyConfirmed) startPending(monitorId, previous, mode);
}

function startPending(monitorId, previous, mode) {
  const deadline = Date.now() + CONFIRM_SECONDS * 1000;
  pending = {
    monitorId,
    previous,
    mode,
    deadline,
    timer: setTimeout(() => runAction(() => resolvePending(false, true)), CONFIRM_SECONDS * 1000),
  };
  setTimeout(showConfirm, DISPLAY_SETTLE_MS);
}

function clearPending() {
  if (!pending) return;
  clearTimeout(pending.timer);
  pending = null;
  if (confirmWin && !confirmWin.isDestroyed()) confirmWin.hide();
}

function resolvePending(keep, timedOut = false) {
  if (!pending) return;
  const { monitorId, previous, mode } = pending;
  clearPending();
  if (keep) {
    settings.updateMonitor(monitorId, { last: mode });
    setNotice('ok', 'Résolution gardée.');
    return;
  }
  applyToMonitor(monitorById(monitorId), previous);
  setNotice('info', timedOut ? 'Pas de confirmation : retour automatique à la résolution précédente.' : 'Retour à la résolution précédente.');
}

// Raccourci principal : chaque écran qui n'est pas sur sa base y retourne.
function revertAll() {
  clearPending();
  for (const monitor of refreshMonitors()) {
    const { base } = settings.monitor(monitor.id);
    if (base && !display.sameMode(monitor.current, base)) applyToMonitor(monitor, base);
  }
  setNotice('ok', 'Résolution de base remise.');
}

// Second raccourci : base <-> dernière résolution confirmée de l'écran sélectionné.
function toggleStretch() {
  const away = refreshMonitors().some((m) => {
    const { base } = settings.monitor(m.id);
    return base && !display.sameMode(m.current, base);
  });
  if (away || pending) return revertAll();
  const monitor = selectedMonitor();
  const { last } = settings.monitor(monitor.id);
  if (!last) {
    showMain();
    throw new Error('Aucune résolution confirmée pour cet écran : applique-en une et garde-la d\'abord.');
  }
  applyToMonitor(monitor, last);
  setNotice('ok', `Passé en ${modeLabel(last, monitor)}.`);
}

// ---------- raccourcis globaux ----------

function registerHotkey(kind, accelerator) {
  const slot = hotkeys[kind];
  if (slot.accelerator) globalShortcut.unregister(slot.accelerator);
  slot.accelerator = null;
  let ok;
  try {
    ok = globalShortcut.register(accelerator, slot.action);
  } catch {
    return 'Combinaison non valide.';
  }
  if (!ok) return 'Raccourci déjà utilisé par une autre application.';
  slot.accelerator = accelerator;
  return null;
}

function registerAllHotkeys() {
  const s = settings.get();
  for (const [kind, slot] of Object.entries(hotkeys)) slot.error = registerHotkey(kind, s[slot.setting]);
}

function unregisterAllHotkeys() {
  for (const slot of Object.values(hotkeys)) {
    if (slot.accelerator) globalShortcut.unregister(slot.accelerator);
    slot.accelerator = null;
  }
}

// ---------- fenêtres ----------

const securePrefs = { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false };

function createMainWindow() {
  mainWin = new BrowserWindow({
    width: MAIN.width,
    height: MAIN.height,
    minWidth: MAIN.minWidth,
    minHeight: MAIN.minHeight,
    frame: false,
    show: false,
    title: 'ResoStretch',
    icon: appIcon(256),
    backgroundColor: '#00000000',
    backgroundMaterial: 'acrylic',
    webPreferences: securePrefs,
  });
  mainWin.loadFile(path.join(__dirname, 'src', 'app.html'));
  mainWin.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    mainWin.hide(); // reste dans la zone de notification : les raccourcis continuent de marcher
  });
  mainWin.on('maximize', () => mainWin.webContents.send('window:maximized', true));
  mainWin.on('unmaximize', () => mainWin.webContents.send('window:maximized', false));
  // Arrêt ou déconnexion de Windows : même règle que quand on quitte l'appli.
  mainWin.on('session-end', restoreBeforeExit);
}

function createConfirmWindow() {
  confirmWin = new BrowserWindow({
    width: CONFIRM.width,
    height: CONFIRM.height,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    title: 'ResoStretch',
    icon: appIcon(64),
    backgroundColor: '#00000000',
    backgroundMaterial: 'acrylic',
    webPreferences: securePrefs,
  });
  confirmWin.setAlwaysOnTop(true, 'screen-saver');
  confirmWin.loadFile(path.join(__dirname, 'src', 'confirm.html'));
  // Alt+F4 sur la question = « non, revenir ».
  confirmWin.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    if (pending) runAction(() => resolvePending(false));
  });
}

function showConfirm() {
  if (!pending) return;
  const { workArea } = electronDisplayFor(monitorById(pending.monitorId));
  confirmWin.setBounds({
    x: Math.round(workArea.x + (workArea.width - CONFIRM.width) / 2),
    y: Math.round(workArea.y + (workArea.height - CONFIRM.height) / 2),
    width: CONFIRM.width,
    height: CONFIRM.height,
  });
  broadcastState();
  confirmWin.show();
  confirmWin.focus();
}

function showMain() {
  if (mainWin.isMinimized()) mainWin.restore();
  mainWin.show();
  mainWin.focus();
}

function rebuildTrayMenu() {
  if (!tray) return;
  const s = settings.get();
  const monitor = selectedMonitor();
  const last = monitor && settings.monitor(monitor.id).last;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Ouvrir ResoStretch', click: showMain },
    { type: 'separator' },
    { label: 'Revenir à la base', accelerator: s.revertHotkey, registerAccelerator: false, click: () => runAction(revertAll) },
    ...(last ? [{
      label: `Base / ${last.width} × ${last.height}`,
      accelerator: s.toggleHotkey,
      registerAccelerator: false,
      click: () => runAction(toggleStretch),
    }] : []),
    { type: 'separator' },
    { label: 'Quitter', click: () => app.quit() },
  ]));
}

function createTray() {
  tray = new Tray(appIcon(32, 2));
  tray.setToolTip('ResoStretch');
  tray.on('click', showMain);
  rebuildTrayMenu();
}

function applyLoginItem(enabled) {
  // En développement, Electron doit recevoir le dossier de l'appli en argument.
  const args = app.isPackaged ? ['--hidden'] : [app.getAppPath(), '--hidden'];
  app.setLoginItemSettings({ openAtLogin: enabled, path: process.execPath, args });
}

function scheduleMonitorRefresh() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => {
    refreshMonitors();
    broadcastState();
  }, MONITOR_REFRESH_DEBOUNCE_MS);
}

// ---------- IPC ----------

// Les erreurs prévues (mode refusé…) reviennent à la fenêtre sous forme de message.
async function guarded(fn) {
  try {
    const value = await fn();
    return { ok: true, value, state: publicState() };
  } catch (error) {
    console.error('[ResoStretch]', error);
    return { ok: false, error: error.message, state: publicState() };
  } finally {
    rebuildTrayMenu();
  }
}

function afterChange(fn) {
  return guarded(() => {
    try {
      return fn();
    } finally {
      refreshMonitors();
      // la fenêtre de confirmation et la zone de notification suivent aussi
      setImmediate(broadcastState);
    }
  });
}

function registerIpc() {
  ipcMain.handle('init', () => publicState());
  ipcMain.handle('monitors:refresh', () => guarded(() => refreshMonitors() && null));
  ipcMain.handle('monitor:select', (_event, id) => guarded(() => {
    monitorById(id);
    settings.update({ selectedMonitor: id });
  }));
  ipcMain.handle('mode:apply', (_event, id, mode) => afterChange(() => applyFromApp(id, mode)));
  ipcMain.handle('mode:test', (_event, id, mode) => guarded(() => {
    if (!isMode(mode)) throw new Error('Mode invalide.');
    const monitor = monitorById(id);
    display.testMode(monitor.gdiName, mode, { reference: baseOf(monitor) });
  }));
  ipcMain.handle('mode:draft', (_event, id, mode) => guarded(() => {
    if (!isMode(mode)) throw new Error('Mode invalide.');
    settings.updateMonitor(monitorById(id).id, { draft: mode });
  }));
  ipcMain.handle('base:revert', () => afterChange(revertAll));
  ipcMain.handle('base:useCurrent', (_event, id) => afterChange(() => {
    settings.updateMonitor(id, { base: currentMode(monitorById(id)) });
    setNotice('ok', 'Nouvelle base enregistrée.');
  }));
  ipcMain.handle('confirm:answer', (_event, keep) => afterChange(() => resolvePending(Boolean(keep))));

  ipcMain.handle('settings:set', (_event, patch) => guarded(() => {
    const before = settings.get();
    for (const [kind, slot] of Object.entries(hotkeys)) {
      const key = slot.setting;
      if (!(key in patch) || patch[key] === before[key]) continue;
      const otherKey = kind === 'revert' ? 'toggleHotkey' : 'revertHotkey';
      if (patch[key] === (patch[otherKey] ?? before[otherKey])) throw new Error('Ce raccourci sert déjà à l\'autre action.');
      const error = registerHotkey(kind, patch[key]);
      if (error) {
        slot.error = registerHotkey(kind, before[key]);
        throw new Error(error);
      }
      slot.error = null;
    }
    const next = settings.update(patch);
    if (next.launchAtLogin !== before.launchAtLogin) applyLoginItem(next.launchAtLogin);
  }));

  // Pendant la saisie d'un nouveau raccourci, les anciens ne doivent rien déclencher.
  ipcMain.on('hotkey:capture', (_event, capturing) => {
    if (capturing) unregisterAllHotkeys();
    else registerAllHotkeys();
  });

  ipcMain.handle('capture:screen', (_event, id) => guarded(async () => {
    const monitor = monitorById(id);
    const target = electronDisplayFor(monitor);
    const scale = Math.min(1, MAX_CAPTURE_WIDTH / monitor.current.width);
    const thumbnailSize = { width: Math.round(monitor.current.width * scale), height: Math.round(monitor.current.height * scale) };
    // La fenêtre de l'appli est exclue de la capture : on voit ce qu'il y a derrière.
    mainWin.setContentProtection(true);
    try {
      await new Promise((resolve) => setTimeout(resolve, CAPTURE_EXCLUDE_MS));
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize });
      const source = sources.find((s) => s.display_id === String(target.id));
      if (!source) throw new Error('Capture de cet écran impossible.');
      return source.thumbnail.toDataURL();
    } finally {
      mainWin.setContentProtection(false);
    }
  }));

  ipcMain.handle('wallpaper:pick', () => guarded(async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWin, {
      title: 'Choisir un fond d\'écran',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: IMAGE_EXTENSIONS }],
    });
    if (canceled || filePaths.length === 0) return;
    const source = filePaths[0];
    const dest = path.join(app.getPath('userData'), `fond${path.extname(source).toLowerCase()}`);
    const previous = settings.get().wallpaper;
    if (previous && previous !== dest) await fs.promises.rm(previous, { force: true });
    await fs.promises.copyFile(source, dest);
    settings.update({ wallpaper: dest, theme: 'image' });
  }));

  ipcMain.on('window:minimize', () => mainWin.minimize());
  ipcMain.on('window:maximize', () => (mainWin.isMaximized() ? mainWin.unmaximize() : mainWin.maximize()));
  ipcMain.on('window:close', () => mainWin.close());
}

// ---------- démarrage / arrêt ----------

// Une résolution jamais confirmée ne survit pas à la fermeture. Si c'est réglé ainsi, les écrans
// changés pendant cette session reviennent à leur base ; les autres ne sont jamais touchés.
function restoreBeforeExit() {
  try {
    if (pending) resolvePending(false);
    if (!settings.get().restoreOnQuit) return;
    for (const monitor of refreshMonitors()) {
      if (!touchedThisSession.has(monitor.id)) continue;
      const base = baseOf(monitor);
      if (!display.sameMode(monitor.current, base)) applyToMonitor(monitor, base);
    }
  } catch (error) {
    console.error('[ResoStretch] retour à la base impossible en quittant :', error);
  }
}

app.on('second-instance', () => showMain());
app.on('before-quit', () => {
  if (quitting) return;
  quitting = true;
  restoreBeforeExit();
});
app.on('will-quit', () => globalShortcut.unregisterAll());

app.whenReady().then(() => {
  const userData = app.getPath('userData');
  fs.mkdirSync(userData, { recursive: true });
  settings = new Settings(path.join(userData, 'settings.json'));

  refreshMonitors();
  registerIpc();
  createMainWindow();
  createConfirmWindow();
  createTray();
  registerAllHotkeys();

  for (const event of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(event, scheduleMonitorRefresh);

  if (!process.argv.includes('--hidden')) mainWin.once('ready-to-show', () => mainWin.show());
});
