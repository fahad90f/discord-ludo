/**
 * Every texture in the 3D scene is painted here on a canvas, so the game
 * loads no image files (nothing for Discord's proxy to fetch or block).
 */

import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping, SRGBColorSpace } from 'three';

type Paint = (ctx: CanvasRenderingContext2D, size: number) => void;

function paint(size: number, draw: Paint): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, size);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.anisotropy = 4;
  return texture;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** The glowing outline of a square, white on black (drawn additively). */
export const tileOutline = () =>
  paint(256, (ctx, s) => {
    const m = s * 0.085;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, s, s);
    ctx.shadowColor = '#fff';
    ctx.shadowBlur = s * 0.07;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = s * 0.03;
    roundRect(ctx, m, m, s - m * 2, s - m * 2, s * 0.15);
    ctx.stroke();
    ctx.stroke();
  });

/** A lit square: brightest at the rim, softer in the middle. */
export const tileFill = () =>
  paint(256, (ctx, s) => {
    const m = s * 0.085;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, s, s);
    const glow = ctx.createRadialGradient(s / 2, s / 2, s * 0.1, s / 2, s / 2, s * 0.62);
    glow.addColorStop(0, '#8a8a8a');
    glow.addColorStop(1, '#d8d8d8');
    ctx.fillStyle = glow;
    roundRect(ctx, m, m, s - m * 2, s - m * 2, s * 0.15);
    ctx.fill();
  });

export const starGlyph = () =>
  paint(256, (ctx, s) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, s, s);
    ctx.translate(s / 2, s / 2);
    ctx.shadowColor = '#fff';
    ctx.shadowBlur = s * 0.06;
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = (i % 2 === 0 ? 0.3 : 0.125) * s;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
  });

/** An arrow head pointing toward -x, down the home column. */
export const chevron = () =>
  paint(256, (ctx, s) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, s, s);
    ctx.shadowColor = '#fff';
    ctx.shadowBlur = s * 0.05;
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = s * 0.075;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(s * 0.68, s * 0.3);
    ctx.lineTo(s * 0.36, s * 0.5);
    ctx.lineTo(s * 0.68, s * 0.7);
    ctx.stroke();
  });

/** A soft round glow, for light pooling under tokens and for sparks. */
export const softDot = () =>
  paint(128, (ctx, s) => {
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    // Close to a bell curve, so the glow has no visible edge.
    for (const [stop, level] of [[0, 255], [0.12, 196], [0.28, 118], [0.45, 60], [0.62, 26], [0.8, 8], [1, 0]]) {
      g.addColorStop(stop, `rgb(${level},${level},${level})`);
    }
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  });

/** Faint circuit lines that repeat across the top of the board. */
export const circuit = () => {
  const texture = paint(256, (ctx, s) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.9;
    ctx.strokeRect(1, 1, s - 2, s - 2);
    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.moveTo(s / 2, 0);
    ctx.lineTo(s / 2, s);
    ctx.moveTo(0, s / 2);
    ctx.lineTo(s, s / 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#fff';
    for (const [x, y] of [[0, 0], [s, 0], [0, s], [s, s]]) {
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  });
  texture.wrapS = texture.wrapT = RepeatWrapping;
  return texture;
};

/** A vertical fade, bright at the bottom: wraps the light beams. */
export const beamFade = () =>
  paint(64, (ctx, s) => {
    const g = ctx.createLinearGradient(0, s, 0, 0);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.5, '#555555');
    g.addColorStop(1, '#000000');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  });

const PIPS: Record<number, [number, number][]> = {
  1: [[0.5, 0.5]],
  2: [[0.27, 0.27], [0.73, 0.73]],
  3: [[0.26, 0.26], [0.5, 0.5], [0.74, 0.74]],
  4: [[0.28, 0.28], [0.72, 0.28], [0.28, 0.72], [0.72, 0.72]],
  5: [[0.26, 0.26], [0.74, 0.26], [0.5, 0.5], [0.26, 0.74], [0.74, 0.74]],
  6: [[0.3, 0.24], [0.3, 0.5], [0.3, 0.76], [0.7, 0.24], [0.7, 0.5], [0.7, 0.76]],
};

/** One face of the die: a lit frame, corner marks and glowing pips, white on black. */
export const dieFace = (value: number) =>
  paint(256, (ctx, s) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, s, s);
    // A faint grid inside, like a panel of glass.
    ctx.strokeStyle = '#161616';
    ctx.lineWidth = s * 0.006;
    for (let i = 1; i < 6; i++) {
      const at = s * (0.14 + (0.72 * i) / 6);
      ctx.beginPath();
      ctx.moveTo(at, s * 0.14);
      ctx.lineTo(at, s * 0.86);
      ctx.moveTo(s * 0.14, at);
      ctx.lineTo(s * 0.86, at);
      ctx.stroke();
    }
    // The frame that makes the edges of the cube glow.
    ctx.shadowColor = '#fff';
    ctx.shadowBlur = s * 0.06;
    ctx.strokeStyle = '#e8e8e8';
    ctx.lineWidth = s * 0.028;
    roundRect(ctx, s * 0.06, s * 0.06, s * 0.88, s * 0.88, s * 0.13);
    ctx.stroke();
    // Corner marks.
    ctx.shadowBlur = s * 0.02;
    ctx.strokeStyle = '#8a8a8a';
    ctx.lineWidth = s * 0.014;
    for (const [cx, cy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      const x = s / 2 - cx * s * 0.33;
      const y = s / 2 - cy * s * 0.33;
      ctx.beginPath();
      ctx.moveTo(x + cx * s * 0.07, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + cy * s * 0.07);
      ctx.stroke();
    }
    // Pips: a bright core inside a thin ring.
    for (const [x, y] of PIPS[value]) {
      ctx.shadowBlur = s * 0.07;
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(x * s, y * s, s * 0.066, 0, Math.PI * 2);
      ctx.fill();
      ctx.fill();
      ctx.shadowBlur = s * 0.02;
      ctx.strokeStyle = '#b0b0b0';
      ctx.lineWidth = s * 0.012;
      ctx.beginPath();
      ctx.arc(x * s, y * s, s * 0.103, 0, Math.PI * 2);
      ctx.stroke();
    }
  });

/** One dash and one gap: repeated around the ring that marks whose turn it is. */
export const dashes = () =>
  paint(64, (ctx, s) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = '#fff';
    ctx.fillRect(s * 0.08, 0, s * 0.56, s);
  });

/** A dim, cloudy night sky wrapped around the whole scene. */
export const nebula = () => {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const base = ctx.createLinearGradient(0, 0, 0, 512);
  base.addColorStop(0, '#02030a');
  base.addColorStop(0.45, '#060a1c');
  base.addColorStop(0.62, '#080d24');
  base.addColorStop(1, '#020308');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 1024, 512);
  ctx.globalCompositeOperation = 'lighter';
  // [x, y, radius, colour]; each cloud is drawn again one width away so the seam does not show.
  const clouds: [number, number, number, string][] = [
    [180, 250, 230, 'rgba(96, 52, 210, 0.2)'],
    [470, 300, 200, 'rgba(18, 118, 170, 0.17)'],
    [730, 230, 250, 'rgba(150, 40, 170, 0.13)'],
    [930, 320, 190, 'rgba(30, 80, 200, 0.17)'],
    [330, 180, 130, 'rgba(40, 170, 190, 0.1)'],
    [610, 360, 150, 'rgba(110, 70, 230, 0.12)'],
  ];
  for (const [x, y, radius, color] of clouds) {
    for (const shift of [-1024, 0, 1024]) {
      const glow = ctx.createRadialGradient(x + shift, y, 0, x + shift, y, radius);
      glow.addColorStop(0, color);
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = glow;
      ctx.fillRect(x + shift - radius, y - radius, radius * 2, radius * 2);
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = RepeatWrapping;
  return texture;
};

/** Which of the seven bars (a-g, clockwise from the top, middle last) each digit lights. */
const BARS: Record<number, string> = { 1: 'bc', 2: 'abged', 3: 'abgcd', 4: 'fgbc', 5: 'afgcd', 6: 'afgecd' };

/** The number rolled, as a seven-bar readout on a dark plate that floats over the die. */
export const digit = (value: number) =>
  paint(256, (ctx, s) => {
    const w = s * 0.27;
    const h = s * 0.5;
    const x0 = (s - w) / 2;
    const y0 = (s - h) / 2;
    const gap = s * 0.035;
    // The plate keeps the number readable over whatever is behind it.
    const left = s * 0.2;
    const right = s * 0.8;
    const top = s * 0.1;
    const bottom = s * 0.9;
    const cut = s * 0.1;
    ctx.beginPath();
    ctx.moveTo(left + cut, top);
    ctx.lineTo(right, top);
    ctx.lineTo(right, bottom - cut);
    ctx.lineTo(right - cut, bottom);
    ctx.lineTo(left, bottom);
    ctx.lineTo(left, top + cut);
    ctx.closePath();
    ctx.fillStyle = 'rgba(12, 14, 20, 0.86)';
    ctx.fill();
    ctx.strokeStyle = '#8c8c8c';
    ctx.lineWidth = s * 0.014;
    ctx.stroke();

    const bars: Record<string, [number, number, number, number]> = {
      a: [x0 + gap, y0, x0 + w - gap, y0],
      b: [x0 + w, y0 + gap, x0 + w, y0 + h / 2 - gap],
      c: [x0 + w, y0 + h / 2 + gap, x0 + w, y0 + h - gap],
      d: [x0 + gap, y0 + h, x0 + w - gap, y0 + h],
      e: [x0, y0 + h / 2 + gap, x0, y0 + h - gap],
      f: [x0, y0 + gap, x0, y0 + h / 2 - gap],
      g: [x0 + gap, y0 + h / 2, x0 + w - gap, y0 + h / 2],
    };
    ctx.lineCap = 'round';
    ctx.lineWidth = s * 0.055;
    // Unlit bars stay faintly visible, like a real readout.
    ctx.strokeStyle = '#2b2b2b';
    for (const [ax, ay, bx, by] of Object.values(bars)) {
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }
    ctx.shadowColor = '#fff';
    ctx.shadowBlur = s * 0.05;
    ctx.strokeStyle = '#fff';
    for (const name of BARS[value]) {
      const [ax, ay, bx, by] = bars[name];
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }
  });

/** A padlock, white so the sprite's colour tints it, on a dark disc. */
export const padlock = () =>
  paint(128, (ctx, s) => {
    const c = s / 2;
    ctx.fillStyle = 'rgba(4, 7, 14, 0.82)';
    ctx.beginPath();
    ctx.arc(c, c, s * 0.44, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.lineWidth = s * 0.035;
    ctx.stroke();

    ctx.shadowColor = '#ffffff';
    ctx.shadowBlur = s * 0.08;
    ctx.lineWidth = s * 0.075;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(c - s * 0.11, c - s * 0.02);
    ctx.lineTo(c - s * 0.11, c - s * 0.1);
    ctx.arc(c, c - s * 0.1, s * 0.11, Math.PI, 0);
    ctx.lineTo(c + s * 0.11, c - s * 0.02);
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, c - s * 0.19, c - s * 0.03, s * 0.38, s * 0.28, s * 0.06);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(4, 7, 14, 0.9)';
    ctx.beginPath();
    ctx.arc(c, c + s * 0.09, s * 0.04, 0, Math.PI * 2);
    ctx.fill();
  });
