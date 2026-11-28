'use strict';

// Icône de l'appli dessinée en code (anticrénelée) : un disque en dégradé avec un écran
// blanc et une double flèche horizontale (l'étirement). Pas de fichier image à maintenir.

const { nativeImage } = require('electron');

const FROM = [0x5c, 0xc8, 0xf2];
const TO = [0x8b, 0x9c, 0xff];
const DISC_RADIUS = 0.47;
const FRAME = { halfWidth: 0.27, halfHeight: 0.19, radius: 0.06, stroke: 0.05 };
const ARROW = { reach: 0.15, head: 0.07, stroke: 0.045 };

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const mix = (a, b, t) => a + (b - a) * t;

function roundRectDistance(px, py, halfWidth, halfHeight, radius) {
  const qx = Math.abs(px) - halfWidth + radius;
  const qy = Math.abs(py) - halfHeight + radius;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

function segmentDistance(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const t = clamp01(((px - ax) * abx + (py - ay) * aby) / (abx * abx + aby * aby));
  return Math.hypot(px - ax - abx * t, py - ay - aby * t);
}

// Segments de la double flèche, en coordonnées normalisées autour du centre.
const { reach, head } = ARROW;
const ARROW_SEGMENTS = [
  [-reach, 0, reach, 0],
  [-reach, 0, -reach + head, -head],
  [-reach, 0, -reach + head, head],
  [reach, 0, reach - head, -head],
  [reach, 0, reach - head, head],
];

function glyphCoverage(nx, ny, pixel) {
  const frame = Math.abs(roundRectDistance(nx, ny, FRAME.halfWidth, FRAME.halfHeight, FRAME.radius)) - FRAME.stroke / 2;
  let distance = frame;
  for (const [ax, ay, bx, by] of ARROW_SEGMENTS) {
    distance = Math.min(distance, segmentDistance(nx, ny, ax, ay, bx, by) - ARROW.stroke / 2);
  }
  return clamp01(0.5 - distance / pixel);
}

function drawBitmap(size) {
  const buffer = Buffer.alloc(size * size * 4);
  const pixel = 1 / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / size - 0.5;
      const ny = (y + 0.5) / size - 0.5;
      const disc = clamp01(0.5 - (Math.hypot(nx, ny) - DISC_RADIUS) / pixel);
      if (disc === 0) continue;

      const glyph = glyphCoverage(nx, ny, pixel);
      const t = clamp01((nx + ny + 1) / 2);
      const rgb = FROM.map((c, i) => mix(mix(c, TO[i], t), 255, glyph));
      const offset = (y * size + x) * 4;
      // BGRA prémultiplié
      buffer[offset] = Math.round(rgb[2] * disc);
      buffer[offset + 1] = Math.round(rgb[1] * disc);
      buffer[offset + 2] = Math.round(rgb[0] * disc);
      buffer[offset + 3] = Math.round(255 * disc);
    }
  }
  return buffer;
}

function appIcon(size, scaleFactor = 1) {
  return nativeImage.createFromBitmap(drawBitmap(size), { width: size, height: size, scaleFactor });
}

module.exports = { appIcon };
