'use strict';

// Test RÉEL : change vraiment la résolution (à lancer seulement avec l'accord de l'utilisateur).
// 1) Appliquer 1440 × 1080 étiré et laisser le retour automatique agir au bout de 15 s.
// 2) Appliquer à nouveau, cliquer « Garder ».
// 3) Raccourci Ctrl+Maj+F12 (retour à la base), puis Ctrl+Maj+F11 (bascule) et F12 encore.
// La résolution de départ est TOUJOURS remise à la fin, même en cas d'erreur.
// Lancer : npx electron scripts/live-test.js --out=<dossier>

const { app, desktopCapturer } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const koffi = require('koffi');
const display = require('../lib/display');

const outDir = process.argv.find((a) => a.startsWith('--out='))?.slice('--out='.length);
if (!outDir) throw new Error('Argument --out=<dossier> requis.');
const userData = path.join(outDir, 'userdata');
fs.rmSync(userData, { recursive: true, force: true }); // base relevée à neuf
fs.mkdirSync(userData, { recursive: true });
app.setPath('userData', userData);

const TARGET_LABEL = '1440 × 1080';
const SETTLE_MS = 3000;
const CONFIRM_TIMEOUT_MS = 15000;
const WATCHDOG_MS = 120000;
const VK = { SHIFT: 0x10, CONTROL: 0x11, F11: 0x7a, F12: 0x7b };
const KEYEVENTF_KEYUP = 0x2;

const user32 = koffi.load('user32.dll');
const keybdEvent = user32.func('void __stdcall keybd_event(uint8_t bVk, uint8_t bScan, uint32_t dwFlags, uintptr_t dwExtraInfo)');

const [startMonitor] = display.listMonitors();
const gdiName = startMonitor.gdiName;
const startMode = { width: startMonitor.current.width, height: startMonitor.current.height, refresh: startMonitor.current.refresh };
const windows = [];
const results = [];

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (...parts) => console.log(new Date().toISOString().slice(11, 19), ...parts);

function snapshot() {
  const m = display.listMonitors().find((x) => x.gdiName === gdiName);
  return `${m.current.width}x${m.current.height}@${m.current.refresh} échelle=${m.current.scaling}`;
}

function expect(label, predicate) {
  const now = snapshot();
  const ok = predicate(display.readCurrent(gdiName), now);
  results.push(`${ok ? 'OK   ' : 'ÉCHEC'} ${label} -> ${now}`);
  log(ok ? 'OK   ' : 'ÉCHEC', label, '->', now);
}

// Seule la résolution est vérifiée : la mise à l'échelle rapportée par Windows n'est pas fiable
// (le pilote NVIDIA peut la remplacer), elle est seulement affichée dans le journal.
const isTarget = (c) => c.width === 1440 && c.height === 1080;
const isStart = (c) => display.sameMode(c, startMode);

function pressHotkey(keys) {
  for (const vk of keys) keybdEvent(vk, 0, 0, 0);
  for (const vk of [...keys].reverse()) keybdEvent(vk, 0, KEYEVENTF_KEYUP, 0);
}

function restoreStart() {
  if (isStart(display.readCurrent(gdiName))) return;
  display.applyMode(gdiName, { ...startMode, scaling: 'stretch' }, { persist: true, reference: startMode });
  log('résolution de départ remise de force');
}

async function screenCapture(name) {
  const current = display.readCurrent(gdiName);
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: current.width, height: current.height } });
  fs.writeFileSync(path.join(outDir, `${name}.png`), sources[0].thumbnail.toPNG());
  log('capture', name);
}

const run = (win, code) => win.webContents.executeJavaScript(code);
const click = (selector, text) => `(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)}));
  if (!el) throw new Error('introuvable : ' + ${JSON.stringify(text)});
  el.click();
})()`;

async function selectTarget(main) {
  await run(main, click('.nav-item', 'Résolution'));
  await run(main, click('#ratioSeg button', '4:3'));
  await run(main, click('.mode-chip', TARGET_LABEL));
  await run(main, click('#scalingSeg button', 'Étirée'));
  await wait(400);
}

async function scenario() {
  const [main, confirm] = windows;
  log('départ', snapshot());
  await wait(1500);

  // 1) appliquer puis laisser le minuteur revenir tout seul
  await selectTarget(main);
  await run(main, "document.getElementById('applyBtn').click()");
  await wait(SETTLE_MS);
  expect('Appliquer : 1440 × 1080 étirée', isTarget);
  await screenCapture('1-applique-avec-confirmation');
  results.push(`INFO  fenêtre de confirmation visible : ${confirm.isVisible()}`);
  await wait(CONFIRM_TIMEOUT_MS);
  expect('Sans réponse : retour automatique', isStart);
  results.push(`INFO  message : ${await run(main, "document.getElementById('notice').textContent")}`);

  // 2) appliquer puis garder
  await selectTarget(main);
  await run(main, "document.getElementById('applyBtn').click()");
  await wait(SETTLE_MS);
  await run(confirm, "document.getElementById('keepBtn').click()");
  await wait(1500);
  expect('Garder : reste en 1440 × 1080 étirée', isTarget);
  await wait(CONFIRM_TIMEOUT_MS + 1000);
  expect('Toujours en 1440 × 1080 après 16 s (gardée)', isTarget);

  // 3) raccourcis globaux
  pressHotkey([VK.CONTROL, VK.SHIFT, VK.F12]);
  await wait(SETTLE_MS);
  expect('Ctrl+Maj+F12 : retour à la base', isStart);
  pressHotkey([VK.CONTROL, VK.SHIFT, VK.F11]);
  await wait(SETTLE_MS);
  expect('Ctrl+Maj+F11 : bascule vers la résolution gardée', isTarget);
  await screenCapture('2-bascule-f11');
  pressHotkey([VK.CONTROL, VK.SHIFT, VK.F12]);
  await wait(SETTLE_MS);
  expect('Ctrl+Maj+F12 : retour à la base', isStart);
}

function finish(code) {
  try {
    restoreStart();
  } catch (error) {
    console.error('IMPOSSIBLE de remettre la résolution de départ :', error);
  }
  console.log(`\n${results.join('\n')}\nfinal : ${snapshot()}`);
  app.exit(code);
}

setTimeout(() => {
  results.push('ÉCHEC délai dépassé');
  finish(2);
}, WATCHDOG_MS);

app.on('browser-window-created', (_event, win) => {
  windows.push(win);
  win.webContents.on('console-message', (event) => {
    if (event.level === 'error') console.log(`[page] ${event.message}`);
  });
  if (windows.length === 1) {
    win.webContents.once('did-finish-load', () => scenario()
      .then(() => finish(results.some((r) => r.startsWith('ÉCHEC')) ? 1 : 0))
      .catch((error) => {
        results.push(`ÉCHEC ${error.message}`);
        finish(1);
      }));
  }
});

require('../main.js');
