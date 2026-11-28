'use strict';

// Réglages sauvegardés automatiquement dans %APPDATA%\ResoStretch\settings.json (écriture atomique).

const fs = require('node:fs');

const THEMES = ['verre', 'aurore', 'ocean', 'braise', 'graphite', 'image'];
const SCALINGS = ['stretch', 'aspect', 'center', 'identity', 'preferred'];
const PREVIEW_SOURCES = ['scene', 'screen'];
const MAX_PIXELS = 16384;
const MAX_REFRESH = 1000;

const isBool = (v) => typeof v === 'boolean';
const isString = (v) => typeof v === 'string';
const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInt = (min, max) => (v) => Number.isInteger(v) && v >= min && v <= max;
const inRange = (min, max) => (v) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

// Un mode d'affichage : résolution + fréquence (+ mise à l'échelle).
function isMode(v) {
  return isPlainObject(v)
    && isInt(1, MAX_PIXELS)(v.width)
    && isInt(1, MAX_PIXELS)(v.height)
    && isInt(1, MAX_REFRESH)(v.refresh)
    && SCALINGS.includes(v.scaling);
}

const isOptionalMode = (v) => v === null || isMode(v);

// Par écran : sa résolution de base, la dernière résolution confirmée, et le choix en cours dans l'appli.
function isMonitorEntry(v) {
  return isPlainObject(v) && isOptionalMode(v.base) && isOptionalMode(v.last) && isOptionalMode(v.draft);
}

const SETTINGS_SCHEMA = {
  revertHotkey: (v) => isString(v) && v.length > 0,
  toggleHotkey: (v) => isString(v) && v.length > 0,
  persist: isBool,
  restoreOnQuit: isBool,
  launchAtLogin: isBool,
  theme: (v) => THEMES.includes(v),
  wallpaper: (v) => v === null || isString(v),
  wallpaperDim: inRange(0, 0.9),
  wallpaperBlur: inRange(0, 40),
  previewSource: (v) => PREVIEW_SOURCES.includes(v),
  compare: isBool,
  selectedMonitor: (v) => v === null || isString(v),
  monitors: (v) => isPlainObject(v) && Object.values(v).every(isMonitorEntry),
};

const DEFAULT_SETTINGS = {
  revertHotkey: 'Control+Shift+F12',
  toggleHotkey: 'Control+Shift+F11',
  persist: true,
  restoreOnQuit: true,
  launchAtLogin: false,
  theme: 'verre',
  wallpaper: null,
  wallpaperDim: 0.45,
  wallpaperBlur: 14,
  previewSource: 'scene',
  compare: true,
  selectedMonitor: null,
  monitors: {},
};

const EMPTY_MONITOR = { base: null, last: null, draft: null };

function readJson(file, fallback) {
  if (!fs.existsSync(file)) return structuredClone(fallback);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// Écriture atomique : un crash pendant la sauvegarde ne laisse jamais un fichier à moitié écrit.
function writeJson(file, data) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

function validatePatch(patch) {
  for (const [key, value] of Object.entries(patch)) {
    const check = SETTINGS_SCHEMA[key];
    if (!check) throw new Error(`Réglage inconnu : ${key}`);
    if (!check(value)) throw new Error(`Valeur invalide pour ${key} : ${JSON.stringify(value)}`);
  }
}

class Settings {
  #file;
  #data;

  constructor(file) {
    this.#file = file;
    const stored = readJson(file, {});
    // Les réglages inconnus (anciennes versions) sont ignorés, les nouveaux prennent leur défaut.
    const known = Object.fromEntries(Object.entries(stored).filter(([key]) => key in SETTINGS_SCHEMA));
    validatePatch(known);
    this.#data = { ...DEFAULT_SETTINGS, ...known };
  }

  get() {
    return structuredClone(this.#data);
  }

  update(patch) {
    validatePatch(patch);
    this.#data = { ...this.#data, ...structuredClone(patch) };
    writeJson(this.#file, this.#data);
    return this.get();
  }

  monitor(id) {
    return { ...EMPTY_MONITOR, ...this.#data.monitors[id] };
  }

  updateMonitor(id, patch) {
    const monitors = { ...this.#data.monitors, [id]: { ...this.monitor(id), ...patch } };
    return this.update({ monitors });
  }
}

module.exports = { Settings, isMode };
