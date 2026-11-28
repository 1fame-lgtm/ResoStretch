// Rendu : simule sur un canvas ce que l'écran affichera avec la résolution choisie.
// Un jeu à une résolution plus étroite voit moins large (même hauteur de vue, « Hor+ »),
// puis l'image est étirée, mise entre bandes noires ou centrée sur la dalle native.
(() => {
'use strict';

const MAX_FRAME_WIDTH = 1600;
const STAGE_PADDING = 16;
const BEZEL = 5;
const BEZEL_RADIUS = 11;
const SCREEN_RADIUS = 5;
const HANDLE_RADIUS = 13;
const HANDLE_GRAB = 22;
const PILL_HEIGHT = 22;
const PILL_MARGIN = 10;
const SPLIT_MIN = 0.04;
const SPLIT_MAX = 0.96;

// ---------- scène de test ----------

// Petit relief déterministe pour les montagnes de l'horizon.
const ridge = (t) => 0.5 * Math.sin(t * 7.1) + 0.3 * Math.sin(t * 13.7 + 1.3) + 0.2 * Math.sin(t * 29.3 + 0.4);

function drawFigure(ctx, x, footY, size) {
  const shadow = ctx.createRadialGradient(x, footY, 0, x, footY, size * 0.22);
  shadow.addColorStop(0, 'rgba(0, 0, 0, 0.45)');
  shadow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = shadow;
  ctx.fillRect(x - size * 0.25, footY - size * 0.06, size * 0.5, size * 0.12);

  ctx.fillStyle = 'rgba(232, 234, 246, 0.94)';
  const limb = size * 0.055;
  const legTop = footY - size * 0.36;
  ctx.beginPath();
  ctx.roundRect(x - size * 0.075, legTop, limb, size * 0.36, limb / 2);
  ctx.roundRect(x + size * 0.02, legTop, limb, size * 0.36, limb / 2);
  const bodyTop = footY - size * 0.72;
  ctx.roundRect(x - size * 0.1, bodyTop, size * 0.2, size * 0.4, size * 0.07);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(x, bodyTop - size * 0.085, size * 0.07, 0, Math.PI * 2);
  ctx.fill();
}

function drawScene(ctx, w, h, label, accent) {
  // Unité = hauteur : champ de vision vertical fixe, la largeur visible dépend du format.
  const u = h;
  const cx = w / 2;
  const horizon = h * 0.56;

  const sky = ctx.createLinearGradient(0, 0, 0, horizon);
  sky.addColorStop(0, '#10142a');
  sky.addColorStop(1, '#373b69');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, horizon);

  const glow = ctx.createRadialGradient(cx, horizon, 0, cx, horizon, u * 0.55);
  glow.addColorStop(0, 'rgba(255, 190, 150, 0.32)');
  glow.addColorStop(1, 'rgba(255, 190, 150, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, horizon);

  ctx.fillStyle = '#222543';
  ctx.beginPath();
  ctx.moveTo(0, horizon);
  for (let x = 0; x <= w; x += Math.max(2, w / 160)) {
    ctx.lineTo(x, horizon - u * (0.05 + 0.035 * ridge((x - cx) / u)));
  }
  ctx.lineTo(w, horizon);
  ctx.closePath();
  ctx.fill();

  const ground = ctx.createLinearGradient(0, horizon, 0, h);
  ground.addColorStop(0, '#1b1c2c');
  ground.addColorStop(1, '#0b0c14');
  ctx.fillStyle = ground;
  ctx.fillRect(0, horizon, w, h - horizon);

  // Grille au sol en perspective : ses carrés montrent bien l'étirement.
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, horizon, w, h - horizon);
  ctx.clip();
  ctx.strokeStyle = accent;
  ctx.globalAlpha = 0.32;
  ctx.lineWidth = Math.max(1, u * 0.0018);
  const spacing = u * 0.16;
  const columns = Math.ceil(w / spacing) + 8;
  ctx.beginPath();
  for (let i = -columns; i <= columns; i++) {
    ctx.moveTo(cx, horizon);
    ctx.lineTo(cx + i * spacing * 2.2, h);
  }
  for (let k = 1; k <= 16; k++) {
    const y = horizon + (h - horizon) * (k / 16) ** 2.1;
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  ctx.stroke();
  ctx.restore();

  drawFigure(ctx, cx - u * 0.5, horizon + u * 0.2, u * 0.42);
  drawFigure(ctx, cx + u * 0.42, horizon + u * 0.1, u * 0.3);
  drawFigure(ctx, cx + u * 0.08, horizon + u * 0.36, u * 0.58);

  // Réticule : un cercle parfait en natif, une ellipse une fois étiré.
  const ry = h * 0.4;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.lineWidth = Math.max(1.5, u * 0.004);
  ctx.beginPath();
  ctx.arc(cx, ry, u * 0.085, 0, Math.PI * 2);
  ctx.moveTo(cx - u * 0.03, ry);
  ctx.lineTo(cx - u * 0.012, ry);
  ctx.moveTo(cx + u * 0.012, ry);
  ctx.lineTo(cx + u * 0.03, ry);
  ctx.moveTo(cx, ry - u * 0.03);
  ctx.lineTo(cx, ry - u * 0.012);
  ctx.moveTo(cx, ry + u * 0.012);
  ctx.lineTo(cx, ry + u * 0.03);
  ctx.stroke();

  ctx.fillStyle = 'rgba(255, 255, 255, 0.86)';
  ctx.font = `600 ${Math.round(u * 0.04)}px "Segoe UI Variable Display", "Segoe UI", sans-serif`;
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(label, u * 0.04, h - u * 0.045);
}

function drawCover(ctx, image, w, h) {
  const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
  const dw = image.naturalWidth * scale;
  const dh = image.naturalHeight * scale;
  ctx.drawImage(image, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

function pill(ctx, text, x, y, alignRight) {
  ctx.font = '500 11.5px "Segoe UI Variable Text", "Segoe UI", sans-serif';
  const width = ctx.measureText(text).width + 18;
  const left = alignRight ? x - width : x;
  ctx.fillStyle = 'rgba(8, 9, 14, 0.62)';
  ctx.beginPath();
  ctx.roundRect(left, y, width, PILL_HEIGHT, PILL_HEIGHT / 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, left + 9, y + PILL_HEIGHT / 2 + 0.5);
}

// ---------- composant ----------

class Preview {
  #canvas;
  #ctx;
  #state = {
    native: { width: 1920, height: 1080 },
    target: { width: 1920, height: 1080 },
    scaling: 'stretch',
    source: 'scene',
    image: null,
    compare: true,
    accent: '#8b9cff',
    beforeLabel: '',
    afterLabel: '',
  };
  #split = 0.5;
  #dragging = false;
  #screenRect = null;
  #nativeFrame = null;
  #nativeKey = '';
  #targetFrame = null;
  #targetKey = '';
  #frame = 0;

  constructor(canvas) {
    this.#canvas = canvas;
    this.#ctx = canvas.getContext('2d');
    new ResizeObserver(() => this.#schedule()).observe(canvas.parentElement);
    canvas.addEventListener('pointerdown', (event) => this.#onPointerDown(event));
    canvas.addEventListener('pointermove', (event) => this.#onPointerMove(event));
    canvas.addEventListener('pointerup', (event) => this.#onPointerUp(event));
    canvas.addEventListener('pointercancel', (event) => this.#onPointerUp(event));
  }

  update(patch) {
    Object.assign(this.#state, patch);
    this.#schedule();
  }

  #schedule() {
    if (this.#frame) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.#draw();
    });
  }

  get #isNative() {
    const { native, target } = this.#state;
    return native.width === target.width && native.height === target.height;
  }

  get #comparing() {
    return this.#state.compare && !this.#isNative;
  }

  // ---------- images ----------

  #sceneOrImage(ctx, w, h, label) {
    const { source, image, accent } = this.#state;
    if (source === 'screen' && image) drawCover(ctx, image, w, h);
    else drawScene(ctx, w, h, label, accent);
  }

  #buildNativeFrame() {
    const { native, source, image, accent, beforeLabel } = this.#state;
    const key = [native.width, native.height, source, image?.src.length ?? 0, accent, beforeLabel].join('|');
    if (key === this.#nativeKey) return;
    const scale = Math.min(1, MAX_FRAME_WIDTH / native.width);
    const frame = makeCanvas(native.width * scale, native.height * scale);
    this.#sceneOrImage(frame.getContext('2d'), frame.width, frame.height, beforeLabel);
    this.#nativeFrame = frame;
    this.#nativeKey = key;
    this.#targetKey = '';
  }

  #buildTargetFrame() {
    const { native, target, source, image, accent, afterLabel } = this.#state;
    const key = [this.#nativeKey, target.width, target.height, afterLabel].join('|');
    if (key === this.#targetKey) return;
    // Même densité de pixels que l'image native : une petite résolution donne une image plus douce.
    const scale = this.#nativeFrame.width / native.width;
    const frame = makeCanvas(target.width * scale, target.height * scale);
    const ctx = frame.getContext('2d');
    if (source === 'screen' && image) {
      const src = this.#nativeFrame;
      const targetAspect = frame.width / frame.height;
      let sw = src.height * targetAspect;
      let sh = src.height;
      if (sw > src.width) {
        sw = src.width;
        sh = src.width / targetAspect;
      }
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(src, (src.width - sw) / 2, (src.height - sh) / 2, sw, sh, 0, 0, frame.width, frame.height);
    } else {
      drawScene(ctx, frame.width, frame.height, afterLabel, accent);
    }
    this.#targetFrame = frame;
    this.#targetKey = key;
  }

  // Où l'image finale se pose sur la dalle, selon la mise à l'échelle.
  #resultRect(screenRect) {
    const { native, target, scaling } = this.#state;
    const { x, y, w, h } = screenRect;
    if (this.#isNative || scaling === 'stretch') return screenRect;
    if (scaling === 'aspect') {
      const aspect = target.width / target.height;
      let rw = w;
      let rh = w / aspect;
      if (rh > h) {
        rh = h;
        rw = h * aspect;
      }
      return { x: x + (w - rw) / 2, y: y + (h - rh) / 2, w: rw, h: rh };
    }
    const rw = (w * target.width) / native.width;
    const rh = (h * target.height) / native.height;
    return { x: x + (w - rw) / 2, y: y + (h - rh) / 2, w: rw, h: rh };
  }

  // ---------- dessin ----------

  #draw() {
    const canvas = this.#canvas;
    const stage = canvas.parentElement;
    const dpr = window.devicePixelRatio || 1;
    const cssW = stage.clientWidth;
    const cssH = stage.clientHeight;
    if (cssW === 0 || cssH === 0) return;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }

    this.#buildNativeFrame();
    this.#buildTargetFrame();

    const ctx = this.#ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const { native } = this.#state;
    const aspect = native.width / native.height;
    let w = cssW - STAGE_PADDING * 2;
    let h = w / aspect;
    if (h > cssH - STAGE_PADDING * 2) {
      h = cssH - STAGE_PADDING * 2;
      w = h * aspect;
    }
    const screen = { x: (cssW - w) / 2, y: (cssH - h) / 2, w, h };
    this.#screenRect = screen;

    // cadre de l'écran
    ctx.fillStyle = 'rgba(6, 7, 11, 0.92)';
    ctx.beginPath();
    ctx.roundRect(screen.x - BEZEL, screen.y - BEZEL, w + BEZEL * 2, h + BEZEL * 2, BEZEL_RADIUS);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(screen.x, screen.y, w, h, SCREEN_RADIUS);
    ctx.clip();
    ctx.fillStyle = '#000';
    ctx.fillRect(screen.x, screen.y, w, h);
    ctx.imageSmoothingQuality = 'high';

    const result = this.#resultRect(screen);
    ctx.drawImage(this.#isNative ? this.#nativeFrame : this.#targetFrame, result.x, result.y, result.w, result.h);

    const splitX = screen.x + w * this.#split;
    if (this.#comparing) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(screen.x, screen.y, splitX - screen.x, h);
      ctx.clip();
      ctx.drawImage(this.#nativeFrame, screen.x, screen.y, w, h);
      ctx.restore();
    }
    ctx.restore();

    const { beforeLabel, afterLabel } = this.#state;
    if (this.#comparing) {
      this.#drawHandle(ctx, splitX, screen);
      pill(ctx, `Avant · ${beforeLabel}`, screen.x + PILL_MARGIN, screen.y + PILL_MARGIN, false);
      pill(ctx, `Après · ${afterLabel}`, screen.x + w - PILL_MARGIN, screen.y + PILL_MARGIN, true);
    } else {
      pill(ctx, afterLabel, screen.x + PILL_MARGIN, screen.y + PILL_MARGIN, false);
    }
  }

  #drawHandle(ctx, x, screen) {
    const cy = screen.y + screen.h / 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(x, screen.y);
    ctx.lineTo(x, cy - HANDLE_RADIUS);
    ctx.moveTo(x, cy + HANDLE_RADIUS);
    ctx.lineTo(x, screen.y + screen.h);
    ctx.stroke();

    ctx.fillStyle = 'rgba(14, 15, 22, 0.78)';
    ctx.beginPath();
    ctx.arc(x, cy, HANDLE_RADIUS, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x - 3, cy - 4);
    ctx.lineTo(x - 7, cy);
    ctx.lineTo(x - 3, cy + 4);
    ctx.moveTo(x + 3, cy - 4);
    ctx.lineTo(x + 7, cy);
    ctx.lineTo(x + 3, cy + 4);
    ctx.stroke();
  }

  // ---------- poignée avant / après ----------

  #splitFromEvent(event) {
    const rect = this.#canvas.getBoundingClientRect();
    const { x, w } = this.#screenRect;
    const ratio = (event.clientX - rect.left - x) / w;
    return Math.min(SPLIT_MAX, Math.max(SPLIT_MIN, ratio));
  }

  #nearHandle(event) {
    if (!this.#comparing || !this.#screenRect) return false;
    const rect = this.#canvas.getBoundingClientRect();
    const { x, y, w, h } = this.#screenRect;
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    return py >= y && py <= y + h && px >= x && px <= x + w;
  }

  #onPointerDown(event) {
    if (!this.#nearHandle(event)) return;
    this.#dragging = true;
    this.#canvas.setPointerCapture(event.pointerId);
    this.#split = this.#splitFromEvent(event);
    this.#schedule();
  }

  #onPointerMove(event) {
    if (this.#dragging) {
      this.#split = this.#splitFromEvent(event);
      this.#schedule();
      return;
    }
    const rect = this.#canvas.getBoundingClientRect();
    const near = this.#nearHandle(event)
      && Math.abs(event.clientX - rect.left - (this.#screenRect.x + this.#screenRect.w * this.#split)) < HANDLE_GRAB;
    this.#canvas.style.cursor = near ? 'ew-resize' : (this.#nearHandle(event) ? 'pointer' : 'default');
  }

  #onPointerUp(event) {
    if (!this.#dragging) return;
    this.#dragging = false;
    this.#canvas.releasePointerCapture(event.pointerId);
  }
}

window.Reso.Preview = Preview;
})();
