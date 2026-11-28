'use strict';

// Écrit build/icon.png (256 px) à partir de l'icône dessinée en code, pour l'exe.
// Lancer : npx electron scripts/make-icon.js

const { app } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const ICON_SIZE = 256;

app.whenReady().then(() => {
  const { appIcon } = require('../lib/icon');
  const dir = path.join(__dirname, '..', 'build');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'icon.png'), appIcon(ICON_SIZE).toPNG());
  console.log('build/icon.png écrit');
  app.quit();
});
