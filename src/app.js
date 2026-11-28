'use strict';

const { THEMES, SCALINGS, RATIOS, ratioLabel, numberFmt, renderKeys, applyTheme, sizeLabel, Preview } = window.Reso;
const api = window.reso;

const PAGE_TITLES = { resolution: 'Résolution', reglages: 'Réglages' };
const DRAFT_SAVE_MS = 350;
const CUSTOM_CHECK_MS = 300;
const MIN_CUSTOM = 320;
const MAX_CUSTOM = 16384;
const OTHER_GROUP = 'Autres';
const RATIO_ORDER = [...RATIOS.map((r) => r.label), OTHER_GROUP];
const ASPECT_EPSILON = 0.005;
const HOTKEY_KINDS = { revertHotkey: 'revert', toggleHotkey: 'toggle' };

const $ = (id) => document.getElementById(id);

let state; // état envoyé par le process principal
let monitorId = null;
let selection = null; // { width, height, refresh, scaling } choisi dans l'appli
let ratioTab = null; // onglet de format affiché (null = celui de la sélection)
let busy = false;
let localNotice = null; // { tone, text, at }
let customCheck = { key: '', status: 'idle', message: '' }; // vérification d'une résolution tapée à la main
let capture = { monitorId: null, image: null, status: 'idle', message: '' };
let capturingHotkey = null;
let draftTimer = null;
let customTimer = null;

const preview = new Preview($('previewCanvas'));

// ---------- écrans ----------

function currentMonitor() {
  return state.monitors.find((m) => m.id === monitorId) ?? state.monitors[0] ?? null;
}

// La base de l'écran sert de taille de référence de la dalle (aperçu, besoin d'étirer ou non).
const reference = (m) => m.saved.base;
const isFullSize = (m, mode) => mode.width === reference(m).width && mode.height === reference(m).height;
const findMode = (m, mode) => m.modes.find((x) => x.width === mode.width && x.height === mode.height) ?? null;
const monitorNumber = (m) => m.gdiName.match(/(\d+)$/)?.[1] ?? '';

function monitorTitle(m) {
  return `Écran ${monitorNumber(m)} · ${m.name || 'sans nom'}${m.primary ? ' · principal' : ''}`;
}

function scalingName(scaling) {
  return SCALINGS[scaling]?.label.toLowerCase() ?? 'mise à l\'échelle Windows';
}

function modeText(m, mode) {
  const size = `${sizeLabel(mode)} · ${mode.refresh} Hz`;
  return isFullSize(m, mode) ? size : `${size} · ${scalingName(mode.scaling)}`;
}

function refreshOptions(m, mode) {
  const listed = findMode(m, mode) ?? findMode(m, reference(m));
  return listed ? listed.refreshes : [mode.refresh];
}

// Une sélection toujours cohérente avec ce que l'écran propose.
function normalize(m, mode) {
  const scaling = SCALINGS[mode.scaling] ? mode.scaling : 'stretch';
  const options = refreshOptions(m, mode);
  const refresh = options.includes(mode.refresh) ? mode.refresh : options[0];
  return { width: mode.width, height: mode.height, refresh, scaling };
}

function initialSelection(m) {
  const { draft, last } = m.saved;
  return normalize(m, draft ?? last ?? { ...m.current, scaling: 'stretch' });
}

function selectionIsCurrent(m) {
  const c = m.current;
  if (c.width !== selection.width || c.height !== selection.height || c.refresh !== selection.refresh) return false;
  return isFullSize(m, selection) || c.scaling === selection.scaling;
}

function select(patch) {
  const m = currentMonitor();
  selection = normalize(m, { ...selection, ...patch });
  clearTimeout(draftTimer);
  const id = m.id;
  const draft = selection;
  draftTimer = setTimeout(() => api.saveDraft(id, draft), DRAFT_SAVE_MS);
  render();
}

async function chooseMonitor(id) {
  monitorId = id;
  const m = currentMonitor();
  selection = initialSelection(m);
  ratioTab = null;
  $('customW').value = '';
  $('customH').value = '';
  syncCustomInputs(m);
  render();
  handleResult(await api.selectMonitor(id));
  if (state.settings.previewSource === 'screen' && capture.monitorId !== id) captureScreen();
}

// ---------- résultats et messages ----------

function handleResult(result) {
  state = result.state;
  if (!result.ok) localNotice = { tone: 'error', text: result.error, at: Date.now() };
  render();
  return result;
}

function latestNotice() {
  const candidates = [state.notice, localNotice].filter(Boolean);
  return candidates.sort((a, b) => b.at - a.at)[0] ?? null;
}

// ---------- fenêtre et navigation ----------

$('winClose').addEventListener('click', () => api.close());
$('winMin').addEventListener('click', () => api.minimize());
$('winMax').addEventListener('click', () => api.maximize());

for (const item of document.querySelectorAll('.nav-item')) {
  item.addEventListener('click', () => showPage(item.dataset.page));
}

function showPage(page) {
  for (const item of document.querySelectorAll('.nav-item')) item.classList.toggle('active', item.dataset.page === page);
  for (const section of document.querySelectorAll('.page')) section.hidden = section.id !== `page-${page}`;
  $('pageTitle').textContent = PAGE_TITLES[page];
  document.querySelector('.pages').scrollTop = 0;
}

$('refreshBtn').addEventListener('click', async () => {
  const button = $('refreshBtn');
  button.classList.remove('spinning');
  void button.offsetWidth; // relance l'animation
  button.classList.add('spinning');
  handleResult(await api.refreshMonitors());
});

// ---------- choix de l'écran ----------

function closeMonitorMenu() {
  $('monitorMenu').hidden = true;
  $('monitorSelect').classList.remove('open');
}

$('monitorBtn').addEventListener('click', (event) => {
  event.stopPropagation();
  if (!$('monitorMenu').hidden) return closeMonitorMenu();
  $('monitorMenu').replaceChildren(
    ...state.monitors.map((m) => {
      const option = document.createElement('button');
      option.textContent = monitorTitle(m);
      option.title = `${option.textContent} · ${m.gpu}`;
      option.classList.toggle('active', m.id === monitorId);
      option.addEventListener('click', () => {
        closeMonitorMenu();
        if (m.id !== monitorId) chooseMonitor(m.id);
      });
      return option;
    }),
  );
  $('monitorMenu').hidden = false;
  $('monitorSelect').classList.add('open');
});

document.addEventListener('click', (event) => {
  if (!event.target.closest('#monitorSelect')) closeMonitorMenu();
});

// ---------- résolutions ----------

function groupKey(mode) {
  const ratio = ratioLabel(mode.width, mode.height);
  return RATIO_ORDER.includes(ratio) ? ratio : OTHER_GROUP;
}

function groupModes(m) {
  const groups = new Map();
  for (const mode of m.modes) {
    const key = groupKey(mode);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(mode);
  }
  return RATIO_ORDER.filter((key) => groups.has(key)).map((key) => ({ key, modes: groups.get(key) }));
}

// Un onglet par format (4:3, 5:4…) : seules les résolutions de ce format sont affichées.
function renderModes(m) {
  const groups = groupModes(m);
  const keys = groups.map((g) => g.key);
  if (!keys.includes(ratioTab)) ratioTab = keys.includes(groupKey(selection)) ? groupKey(selection) : keys[0];
  const baseKey = groupKey(reference(m));
  $('selectionHint').textContent = `base en ${ratioLabel(reference(m).width, reference(m).height)}`;

  $('ratioSeg').replaceChildren(
    ...keys.map((key) => {
      const tab = document.createElement('button');
      tab.textContent = key;
      tab.classList.toggle('active', key === ratioTab);
      tab.classList.toggle('has-selection', key === groupKey(selection));
      if (key === baseKey) tab.title = 'Format de la base';
      tab.addEventListener('click', () => {
        ratioTab = key;
        render();
      });
      return tab;
    }),
  );

  const group = groups.find((g) => g.key === ratioTab);
  $('modeChips').replaceChildren(
    ...(group?.modes ?? []).map((mode) => {
      const chip = document.createElement('button');
      chip.className = 'mode-chip';
      chip.classList.toggle('active', mode.width === selection.width && mode.height === selection.height);
      const isCurrent = mode.width === m.current.width && mode.height === m.current.height;
      chip.classList.toggle('current', isCurrent);
      const text = document.createElement('span');
      text.textContent = sizeLabel(mode);
      chip.append(text);
      if (isFullSize(m, mode)) {
        const tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = 'base';
        chip.append(tag);
      }
      const tips = [isFullSize(m, mode) && 'Résolution de base', isCurrent && 'Affichée en ce moment'].filter(Boolean);
      chip.title = tips.length ? tips.join(' · ') : `Jusqu'à ${mode.refreshes[0]} Hz`;
      chip.addEventListener('click', () => {
        $('customW').value = '';
        $('customH').value = '';
        select({ width: mode.width, height: mode.height });
      });
      return chip;
    }),
  );
}

// Champs « Personnalisée » : n'acceptent que des chiffres ; la molette ne change rien.
function readCustom() {
  const width = Number($('customW').value);
  const height = Number($('customH').value);
  const valid = (v) => Number.isInteger(v) && v >= MIN_CUSTOM && v <= MAX_CUSTOM;
  return valid(width) && valid(height) ? { width, height } : null;
}

function syncCustomInputs(m) {
  if (findMode(m, selection)) return;
  $('customW').value = String(selection.width);
  $('customH').value = String(selection.height);
}

for (const input of [$('customW'), $('customH')]) {
  input.addEventListener('input', () => {
    input.value = input.value.replace(/\D/g, '');
    const size = readCustom();
    if (!size) return;
    ratioTab = null; // l'onglet suit le format tapé
    select(size);
  });
}

async function checkCustom(m) {
  const key = `${m.id}|${selection.width}x${selection.height}@${selection.refresh}`;
  if (customCheck.key === key) return;
  customCheck = { key, status: 'checking', message: '' };
  clearTimeout(customTimer);
  const mode = selection;
  customTimer = setTimeout(async () => {
    const result = await api.testMode(m.id, mode);
    if (customCheck.key !== key) return;
    customCheck = { key, status: result.ok ? 'ok' : 'missing', message: result.error ?? '' };
    render();
  }, CUSTOM_CHECK_MS);
}

function renderCustomWarn(m) {
  const warn = $('customWarn');
  if (findMode(m, selection)) {
    warn.hidden = true;
    return;
  }
  checkCustom(m);
  warn.hidden = false;
  warn.dataset.tone = customCheck.status === 'ok' ? 'ok' : 'warn';
  warn.textContent = {
    checking: 'Vérification auprès de la carte graphique…',
    ok: 'Ta carte graphique accepte cette résolution.',
    missing: 'Pas encore proposée par ta carte graphique : le rendu est visible, mais pour l\'appliquer, crée-la d\'abord dans le logiciel de ta carte (détails dans Réglages).',
  }[customCheck.status] ?? '';
}

function renderRefresh(m) {
  $('refreshSeg').replaceChildren(
    ...refreshOptions(m, selection).map((hz) => {
      const button = document.createElement('button');
      button.textContent = `${hz} Hz`;
      button.classList.toggle('active', hz === selection.refresh);
      button.addEventListener('click', () => select({ refresh: hz }));
      return button;
    }),
  );
}

for (const button of $('scalingSeg').querySelectorAll('button')) {
  button.addEventListener('click', () => select({ scaling: button.dataset.value }));
}

function renderScaling(m) {
  const fullSize = isFullSize(m, selection);
  $('scalingSeg').classList.toggle('disabled', fullSize);
  for (const button of $('scalingSeg').querySelectorAll('button')) {
    button.classList.toggle('active', button.dataset.value === selection.scaling);
    button.disabled = fullSize;
  }
  $('scalingHint').textContent = fullSize
    ? 'Inutile à la taille de la base : l\'image remplit déjà l\'écran.'
    : SCALINGS[selection.scaling].hint;
}

// ---------- rendu ----------

for (const button of $('sourceSeg').querySelectorAll('button')) {
  button.addEventListener('click', async () => {
    handleResult(await api.setSettings({ previewSource: button.dataset.value }));
    if (button.dataset.value === 'screen' && capture.monitorId !== monitorId) captureScreen();
  });
}

$('recaptureBtn').addEventListener('click', () => captureScreen());

$('compareSwitch').addEventListener('click', async () => {
  handleResult(await api.setSettings({ compare: !state.settings.compare }));
});

async function captureScreen() {
  const m = currentMonitor();
  if (!m) return;
  capture = { ...capture, status: 'busy', message: '' };
  render();
  const result = await api.captureScreen(m.id);
  if (!result.ok) {
    capture = { monitorId: null, image: null, status: 'error', message: result.error };
    render();
    return;
  }
  const image = new Image();
  image.src = result.value;
  await image.decode();
  capture = { monitorId: m.id, image, status: 'idle', message: '' };
  render();
}

function renderPreview(m) {
  const source = state.settings.previewSource;
  for (const button of $('sourceSeg').querySelectorAll('button')) button.classList.toggle('active', button.dataset.value === source);
  $('recaptureBtn').hidden = source !== 'screen';
  $('compareSwitch').setAttribute('aria-checked', String(state.settings.compare));

  const usable = source === 'screen' && capture.monitorId === m.id ? capture.image : null;
  const message = source === 'screen' && capture.status === 'busy' ? 'Capture de l\'écran…'
    : source === 'screen' && capture.status === 'error' ? capture.message : '';
  $('stageMessage').hidden = !message;
  $('stageMessage').textContent = message;

  const fullSize = isFullSize(m, selection);
  preview.update({
    native: reference(m),
    target: { width: selection.width, height: selection.height },
    scaling: selection.scaling,
    source,
    image: usable,
    compare: state.settings.compare,
    accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
    beforeLabel: sizeLabel(reference(m)),
    afterLabel: fullSize ? sizeLabel(selection) : `${sizeLabel(selection)} · ${scalingName(selection.scaling)}`,
  });
}

function percent(value) {
  return `${Math.round(value * 100)} %`;
}

function renderStats(m) {
  const n = reference(m);
  const t = selection;
  const baseAspect = n.width / n.height;
  const targetAspect = t.width / t.height;
  const fullSize = isFullSize(m, t);

  $('statRatio').textContent = ratioLabel(t.width, t.height);
  $('statRatioSub').textContent = `écran en ${ratioLabel(n.width, n.height)}`;

  let stretch = 'Aucun';
  let stretchSub = 'proportions gardées';
  if (fullSize) {
    stretchSub = 'taille de la base';
  } else if (t.scaling === 'stretch') {
    const factor = baseAspect / targetAspect;
    if (factor > 1 + ASPECT_EPSILON) {
      stretch = `×${numberFmt.format(factor)}`;
      stretchSub = 'en largeur';
    } else if (factor < 1 - ASPECT_EPSILON) {
      stretch = `×${numberFmt.format(1 / factor)}`;
      stretchSub = 'en hauteur';
    } else {
      stretchSub = 'mêmes proportions, image agrandie';
    }
  }
  $('statStretch').textContent = stretch;
  $('statStretchSub').textContent = stretchSub;

  const pixels = (t.width * t.height) / (n.width * n.height);
  $('statPixels').textContent = percent(pixels);
  $('statPixelsSub').textContent = `${numberFmt.format((t.width * t.height) / 1e6)} Mpx sur ${numberFmt.format((n.width * n.height) / 1e6)}`;

  let fill = 1;
  let fillSub = 'toute la dalle';
  if (!fullSize && t.scaling === 'aspect') {
    fill = Math.min(targetAspect / baseAspect, baseAspect / targetAspect);
    if (fill < 1 - ASPECT_EPSILON) fillSub = targetAspect < baseAspect ? 'bandes noires sur les côtés' : 'bandes noires en haut et en bas';
  } else if (!fullSize && t.scaling === 'center') {
    fill = Math.min(1, t.width / n.width) * Math.min(1, t.height / n.height);
    if (fill < 1) fillSub = 'cadre noir autour';
  }
  $('statFill').textContent = percent(fill);
  $('statFillSub').textContent = fillSub;
}

// ---------- appliquer / revenir ----------

$('applyBtn').addEventListener('click', async () => {
  const m = currentMonitor();
  busy = true;
  localNotice = null;
  render();
  try {
    handleResult(await api.applyMode(m.id, selection));
  } finally {
    busy = false;
    render();
  }
});

$('revertBtn').addEventListener('click', async () => {
  localNotice = null;
  handleResult(await api.revertToBase());
});

$('useCurrentBtn').addEventListener('click', async () => {
  handleResult(await api.useCurrentAsBase(currentMonitor().id));
});

function renderActions(m) {
  const current = selectionIsCurrent(m);
  // une résolution tapée à la main ne s'applique qu'une fois acceptée par la carte graphique
  const unsupported = !findMode(m, selection) && customCheck.status !== 'ok';
  $('applyBtn').disabled = busy || current || unsupported;
  $('applyBtn').textContent = busy ? 'Application…' : current ? 'Déjà affichée' : 'Appliquer';
  const everythingAtBase = state.monitors.every((x) => x.atBase) && !state.pending;
  $('revertBtn').disabled = everythingAtBase;
  renderKeys($('revertKeys'), state.settings.revertHotkey);

  const notice = latestNotice();
  $('notice').hidden = !notice;
  if (notice) {
    $('notice').textContent = notice.text;
    $('notice').dataset.tone = notice.tone;
  }

  const { base } = m.saved;
  $('baseLabel').textContent = base ? modeText(m, base) : '—';
  $('useCurrentBtn').disabled = m.atBase;
}

function renderTopbar(m) {
  const chip = $('currentChip');
  const c = m.current;
  if (m.atBase) {
    chip.dataset.state = 'ready';
    $('currentChipText').textContent = `Base · ${sizeLabel(c)} · ${c.refresh} Hz`;
  } else {
    chip.dataset.state = 'active';
    $('currentChipText').textContent = modeText(m, c);
  }
  chip.title = `${monitorTitle(m)} · affichage actuel`;
  $('monitorLabel').textContent = monitorTitle(m);
  $('monitorBtn').title = `${monitorTitle(m)} · ${m.gpu}`;
}

// ---------- réglages ----------

async function saveSettings(patch) {
  return handleResult(await api.setSettings(patch));
}

for (const toggle of document.querySelectorAll('.switch[data-key]')) {
  toggle.addEventListener('click', () => saveSettings({ [toggle.dataset.key]: !state.settings[toggle.dataset.key] }));
}

function buildThemes() {
  const container = $('themes');
  for (const [id, theme] of Object.entries(THEMES)) {
    const button = document.createElement('button');
    button.className = 'theme';
    button.dataset.theme = id;
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.dataset.preview = id;
    if (id === 'image') {
      swatch.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6v12M6 12h12"/></svg>';
    }
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = theme.label;
    button.append(swatch, name);
    button.addEventListener('click', async () => {
      if (id === 'image' && !state.settings.wallpaperUrl) {
        handleResult(await api.pickWallpaper());
        return;
      }
      saveSettings({ theme: id });
    });
    container.append(button);
  }
}

function bindSlider(input, key, cssVar, format) {
  const paint = () => {
    const ratio = (Number(input.value) - Number(input.min)) / (Number(input.max) - Number(input.min));
    input.style.setProperty('--fill', `${(ratio * 100).toFixed(1)}%`);
    input.nextElementSibling.textContent = format(Number(input.value));
  };
  // aperçu en direct pendant le glissé, enregistrement au relâché
  input.addEventListener('input', () => {
    paint();
    document.documentElement.style.setProperty(cssVar, key === 'wallpaperBlur' ? `${input.value}px` : input.value);
  });
  input.addEventListener('change', () => saveSettings({ [key]: Number(input.value) }));
  return paint;
}

const paintDim = bindSlider($('wallpaperDim'), 'wallpaperDim', '--wallpaper-dim', (v) => `${Math.round(v * 100)} %`);
const paintBlur = bindSlider($('wallpaperBlur'), 'wallpaperBlur', '--wallpaper-blur', (v) => `${v} px`);

$('pickWallpaper').addEventListener('click', async () => handleResult(await api.pickWallpaper()));

const hotkeyErrors = { revert: null, toggle: null };

function renderSettings() {
  const s = state.settings;
  for (const toggle of document.querySelectorAll('.switch[data-key]')) toggle.setAttribute('aria-checked', String(s[toggle.dataset.key]));
  for (const button of document.querySelectorAll('.hotkey[data-hotkey]')) {
    if (capturingHotkey !== button.dataset.hotkey) renderKeys(button.querySelector('.keys'), s[button.dataset.hotkey]);
  }
  for (const p of document.querySelectorAll('[data-hotkey-error]')) {
    const message = hotkeyErrors[p.dataset.hotkeyError] ?? state.hotkeyErrors[p.dataset.hotkeyError];
    p.textContent = message ?? '';
    p.hidden = !message;
  }
  for (const theme of document.querySelectorAll('.theme')) theme.classList.toggle('active', theme.dataset.theme === s.theme);
  document.querySelector('.swatch[data-preview="image"] .icon').toggleAttribute('hidden', Boolean(s.wallpaperUrl));
  $('wallpaperRows').hidden = s.theme !== 'image';
  $('wallpaperDim').value = s.wallpaperDim;
  $('wallpaperBlur').value = s.wallpaperBlur;
  paintDim();
  paintBlur();
}

// ---------- saisie d'un raccourci ----------

const CODE_KEYS = {
  Space: 'Space', Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'",
  Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Backquote: '`',
};

function keyFromCode(code) {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^F\d{1,2}$/.test(code)) return code;
  if (/^Numpad\d$/.test(code)) return `num${code.slice(6)}`;
  return CODE_KEYS[code] ?? null;
}

function hotkeyButton(setting) {
  return document.querySelector(`.hotkey[data-hotkey="${setting}"]`);
}

function startCapture(setting) {
  if (capturingHotkey) return;
  capturingHotkey = setting;
  hotkeyErrors[HOTKEY_KINDS[setting]] = null;
  const button = hotkeyButton(setting);
  button.classList.add('capturing');
  const waiting = document.createElement('span');
  waiting.className = 'waiting';
  waiting.textContent = 'Tape la combinaison…';
  button.querySelector('.keys').replaceChildren(waiting);
  renderSettings();
  api.captureHotkey(true);
  window.addEventListener('keydown', onCaptureKey, true);
  window.addEventListener('blur', cancelCapture);
}

function onCaptureKey(event) {
  event.preventDefault();
  event.stopPropagation();
  if (event.key === 'Escape') return endCapture(null);
  const key = keyFromCode(event.code);
  if (!key) return; // touche de modification seule : on attend la suite
  const modifiers = [];
  if (event.ctrlKey) modifiers.push('Control');
  if (event.altKey) modifiers.push('Alt');
  if (event.shiftKey) modifiers.push('Shift');
  if (event.metaKey) modifiers.push('Super');
  if (modifiers.length === 0 && !/^F\d+$/.test(key)) {
    hotkeyErrors[HOTKEY_KINDS[capturingHotkey]] = 'Ajoute Ctrl, Alt ou Maj (ou utilise une touche F1 à F24).';
    renderSettings();
    return;
  }
  endCapture([...modifiers, key].join('+'));
}

function cancelCapture() {
  endCapture(null);
}

async function endCapture(accelerator) {
  const setting = capturingHotkey;
  window.removeEventListener('keydown', onCaptureKey, true);
  window.removeEventListener('blur', cancelCapture);
  hotkeyButton(setting).classList.remove('capturing');
  // les raccourcis reviennent avant d'enregistrer : le nouveau remplace alors proprement l'ancien
  api.captureHotkey(false);
  if (accelerator) {
    const result = await api.setSettings({ [setting]: accelerator });
    state = result.state;
    hotkeyErrors[HOTKEY_KINDS[setting]] = result.ok ? null : result.error;
  }
  capturingHotkey = null;
  render();
}

for (const button of document.querySelectorAll('.hotkey[data-hotkey]')) {
  button.addEventListener('click', () => startCapture(button.dataset.hotkey));
}

// ---------- rendu global ----------

function render() {
  applyTheme(state.settings);
  renderSettings();
  const m = currentMonitor();
  if (!m) {
    $('currentChipText').textContent = 'Aucun écran';
    return;
  }
  if (!selection) selection = initialSelection(m);
  renderTopbar(m);
  renderModes(m);
  renderCustomWarn(m);
  renderRefresh(m);
  renderScaling(m);
  renderPreview(m);
  renderStats(m);
  renderActions(m);
}

// ---------- démarrage ----------

(async () => {
  state = await api.init();
  monitorId = state.settings.selectedMonitor;
  buildThemes();
  const m = currentMonitor();
  if (m) {
    selection = initialSelection(m);
    syncCustomInputs(m);
  }
  render();
  if (state.settings.previewSource === 'screen') captureScreen();

  api.onState((next) => {
    state = next;
    if (!state.monitors.some((x) => x.id === monitorId)) {
      monitorId = state.settings.selectedMonitor;
      selection = null;
      ratioTab = null;
    }
    render();
  });
})();
