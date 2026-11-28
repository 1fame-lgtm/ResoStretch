'use strict';

// Vérification visuelle : ouvre l'appli, prend des captures de la fenêtre à plusieurs tailles et
// dans plusieurs états, puis quitte. Ne change JAMAIS la résolution (aucun clic sur « Appliquer »).
// Lancer : npx electron scripts/shots.js --out=<dossier>

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const outDir = process.argv.find((a) => a.startsWith('--out='))?.slice('--out='.length);
if (!outDir) throw new Error('Argument --out=<dossier> requis.');
fs.mkdirSync(outDir, { recursive: true });
// Réglages jetables : le test ne lit ni n'écrit jamais ceux de l'appli.
app.setPath('userData', path.join(outDir, 'userdata'));

const SIZES = [[1567, 695], [960, 600]];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const windows = [];

async function shot(win, name) {
  const image = await win.webContents.capturePage();
  fs.writeFileSync(path.join(outDir, `${name}.png`), image.toPNG());
  console.log(`capture ${name}.png`);
}

const run = (win, code) => win.webContents.executeJavaScript(code);
const clickText = (selector, text) => `(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)}));
  if (!el) throw new Error('introuvable : ' + ${JSON.stringify(text)});
  el.click();
})()`;

async function scenario() {
  const [main, confirm] = windows;
  await wait(1200);
  for (const [w, h] of SIZES) {
    main.setSize(w, h);
    main.center();
    await wait(600);
    await shot(main, `resolution-${w}x${h}`);
  }
  main.setSize(...SIZES[0]);
  await wait(400);

  await run(main, clickText('#ratioSeg button', '4:3'));
  await run(main, clickText('.mode-chip', '1440 × 1080'));
  await wait(400);
  await shot(main, 'etiree-1440');
  for (const scaling of ['Bandes noires', 'Centrée']) {
    await run(main, clickText('#scalingSeg button', scaling));
    await wait(400);
    await shot(main, `mise-echelle-${scaling.split(' ')[0].toLowerCase()}`);
  }
  await run(main, clickText('#scalingSeg button', 'Étirée'));

  await run(main, "document.getElementById('customW').value = '1437'; document.getElementById('customW').dispatchEvent(new Event('input'));");
  await run(main, "document.getElementById('customH').value = '1079'; document.getElementById('customH').dispatchEvent(new Event('input'));");
  await wait(900);
  await shot(main, 'personnalisee-1437');

  await run(main, clickText('.mode-chip', '1440 × 1080'));
  await run(main, clickText('#sourceSeg button', 'Mon écran'));
  await wait(2500);
  await shot(main, 'source-mon-ecran');
  await run(main, clickText('#sourceSeg button', 'Scène de test'));

  await run(main, clickText('.nav-item', 'Réglages'));
  for (const [w, h] of SIZES) {
    main.setSize(w, h);
    await wait(600);
    await shot(main, `reglages-${w}x${h}`);
  }

  // retour à l'état de départ pour le choix enregistré
  await run(main, clickText('.nav-item', 'Résolution'));
  await run(main, clickText('#ratioSeg button', '16:9'));
  await run(main, clickText('.mode-chip', '1920 × 1080'));
  await wait(600);

  // fenêtre de confirmation, remplie à la main (aucune résolution n'est appliquée)
  await run(confirm, `document.getElementById('modeLabel').textContent = '1440 × 1080 · 60 Hz · étirée';
    document.getElementById('bar').style.width = '62%';
    document.getElementById('countText').textContent = "Retour à l'ancienne résolution dans 10 s";`);
  confirm.showInactive();
  await wait(500);
  await shot(confirm, 'confirmation');
  confirm.hide();

  app.quit();
}

app.on('browser-window-created', (_event, win) => {
  windows.push(win);
  win.webContents.on('console-message', (event) => console.log(`[page ${event.level}] ${event.message}`));
  if (windows.length === 1) {
    win.webContents.once('did-finish-load', () => scenario().catch((error) => {
      console.error('ÉCHEC du scénario :', error);
      app.exit(1);
    }));
  }
});

require('../main.js');
