// Thèmes et petits utilitaires partagés par la fenêtre principale et la fenêtre de confirmation.
// Portée propre : seuls les noms exposés dans window.Reso sont visibles des pages.
(() => {
'use strict';

const THEMES = {
  verre: { label: 'Verre', accent: '#8b9cff' },
  aurore: { label: 'Aurore', accent: '#b9a2ff' },
  ocean: { label: 'Océan', accent: '#5cc8f2' },
  braise: { label: 'Braise', accent: '#ff9466' },
  graphite: { label: 'Graphite', accent: '#e8e8ee' },
  image: { label: 'Image', accent: '#8b9cff' },
};

const SCALINGS = {
  stretch: { label: 'Étirée', hint: "L'image remplit tout l'écran : tout paraît plus large." },
  aspect: { label: 'Bandes noires', hint: 'Les proportions sont gardées, avec des bandes noires sur les bords.' },
  center: { label: 'Centrée', hint: 'Pixel pour pixel au centre de l\'écran, sans agrandir.' },
};

const KEY_LABELS = {
  Control: 'Ctrl',
  CommandOrControl: 'Ctrl',
  Shift: 'Maj',
  Alt: 'Alt',
  Super: 'Win',
  Space: 'Espace',
  Up: 'Haut',
  Down: 'Bas',
  Left: 'Gauche',
  Right: 'Droite',
  Enter: 'Entrée',
  Backspace: 'Retour',
  Delete: 'Suppr',
  Insert: 'Inser',
  PageUp: 'Page préc.',
  PageDown: 'Page suiv.',
};

// Formats courants, du plus utilisé pour étirer au moins utilisé.
const RATIOS = [
  { label: '4:3', value: 4 / 3 },
  { label: '5:4', value: 5 / 4 },
  { label: '16:10', value: 16 / 10 },
  { label: '16:9', value: 16 / 9 },
  { label: '21:9', value: 64 / 27 },
  { label: '3:2', value: 3 / 2 },
  { label: '32:9', value: 32 / 9 },
];
const RATIO_TOLERANCE = 0.012;

const numberFmt = new Intl.NumberFormat('fr', { maximumFractionDigits: 2 });

function ratioLabel(width, height) {
  const value = width / height;
  const known = RATIOS.find((r) => Math.abs(value - r.value) / r.value < RATIO_TOLERANCE);
  return known ? known.label : `${numberFmt.format(value)}:1`;
}

function hotkeyParts(accelerator) {
  return accelerator.split('+').map((part) => KEY_LABELS[part] ?? part);
}

function renderKeys(container, accelerator) {
  container.replaceChildren(
    ...hotkeyParts(accelerator).map((label) => {
      const key = document.createElement('kbd');
      key.textContent = label;
      return key;
    }),
  );
}

function applyTheme(settings) {
  const root = document.documentElement;
  root.dataset.theme = settings.theme;
  root.style.setProperty('--accent', (THEMES[settings.theme] ?? THEMES.verre).accent);
  root.style.setProperty('--wallpaper', settings.wallpaperUrl ? `url("${settings.wallpaperUrl}")` : 'none');
  root.style.setProperty('--wallpaper-dim', String(settings.wallpaperDim));
  root.style.setProperty('--wallpaper-blur', `${settings.wallpaperBlur}px`);
}

const sizeLabel = (mode) => `${mode.width} × ${mode.height}`;

window.Reso = { THEMES, SCALINGS, RATIOS, ratioLabel, numberFmt, hotkeyParts, renderKeys, applyTheme, sizeLabel };
})();
