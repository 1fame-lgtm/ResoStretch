'use strict';

// Question posée après chaque nouvelle résolution. Le vrai minuteur tourne dans le process
// principal : cette fenêtre ne fait qu'afficher le temps restant et transmettre la réponse.

const { applyTheme } = window.Reso;
const api = window.reso;
const TICK_MS = 100;

const $ = (id) => document.getElementById(id);

let pending = null;
let answered = false;

function tick() {
  if (!pending) return;
  const total = pending.seconds * 1000;
  const left = Math.max(0, pending.deadline - Date.now());
  $('bar').style.width = `${((left / total) * 100).toFixed(2)}%`;
  const seconds = Math.ceil(left / 1000);
  $('countText').textContent = `Retour à l'ancienne résolution dans ${seconds} s`;
}

function render(state) {
  applyTheme(state.settings);
  pending = state.pending;
  if (!pending) return;
  answered = false;
  $('modeLabel').textContent = pending.label;
  tick();
}

async function answer(keep) {
  if (!pending || answered) return;
  answered = true;
  await api.answerConfirm(keep);
}

$('keepBtn').addEventListener('click', () => answer(true));
$('revertBtn').addEventListener('click', () => answer(false));
window.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') answer(true);
  else if (event.key === 'Escape') answer(false);
});

setInterval(tick, TICK_MS);

(async () => {
  render(await api.init());
  api.onState(render);
})();
