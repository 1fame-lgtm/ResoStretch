'use strict';

// Test sans risque : lit les écrans et fait valider par Windows (CDS_TEST / SDC_VALIDATE)
// des changements de résolution et d'étirement, SANS jamais modifier l'affichage.
// Lancer : node scripts/selftest.js

const display = require('../lib/display');

let failures = 0;
function step(label, fn) {
  try {
    const result = fn();
    console.log(`OK    ${label}${result ? ` -> ${result}` : ''}`);
  } catch (error) {
    failures++;
    console.log(`ÉCHEC ${label} -> ${error.message}`);
  }
}

const monitors = display.listMonitors();
if (monitors.length === 0) throw new Error('Aucun écran trouvé.');

for (const monitor of monitors) {
  const { gdiName, current } = monitor;
  console.log(`\n${monitor.name || 'Écran'} (${gdiName}) · actuel ${current.width}x${current.height}@${current.refresh} · ${monitor.modes.length} modes`);

  const stretched = monitor.modes.find((m) => m.width * current.height < current.width * m.height && m.height === current.height)
    ?? monitor.modes.find((m) => m.width < current.width);
  step('un mode étiré est proposé', () => {
    if (!stretched) throw new Error('aucun');
    return `${stretched.width}x${stretched.height}`;
  });
  if (stretched) {
    step(`Windows accepte ${stretched.width}x${stretched.height}@${stretched.refreshes[0]} étirée, en un seul appel (test)`, () =>
      display.testMode(gdiName, { width: stretched.width, height: stretched.height, refresh: stretched.refreshes[0], scaling: 'stretch' }, { reference: current }));
  }
  step('Windows refuse un mode inexistant (1437x1079)', () => {
    try {
      display.testMode(gdiName, { width: 1437, height: 1079, refresh: 60, scaling: 'stretch' }, { reference: current });
    } catch (error) {
      return `refusé, message : « ${error.message} »`;
    }
    throw new Error('accepté alors que le mode n\'existe pas');
  });
  for (const scaling of display.USER_SCALINGS) {
    step(`la carte accepte la mise à l'échelle « ${scaling} » (validation)`, () =>
      display.setScaling(gdiName, scaling, { persist: false, validateOnly: true }));
  }
  step("l'écran n'a pas bougé", () => {
    const after = display.readCurrent(gdiName);
    if (!display.sameMode(after, current)) throw new Error(`${after.width}x${after.height}@${after.refresh}`);
    return `${after.width}x${after.height}@${after.refresh}`;
  });
}

console.log(failures ? `\n${failures} échec(s).` : '\nTout est bon.');
process.exitCode = failures ? 1 : 0;
