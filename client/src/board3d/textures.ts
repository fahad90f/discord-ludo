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

/** One face of the die: glowing pips inside a thin frame, white on black. */
export const dieFace = (value: number) =>
  paint(256, (ctx, s) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = '#6a6a6a';
    ctx.lineWidth = s * 0.018;
    roundRect(ctx, s * 0.09, s * 0.09, s * 0.82, s * 0.82, s * 0.14);
    ctx.stroke();
    ctx.shadowColor = '#fff';
    ctx.shadowBlur = s * 0.07;
    ctx.fillStyle = '#fff';
    for (const [x, y] of PIPS[value]) {
      ctx.beginPath();
      ctx.arc(x * s, y * s, s * 0.082, 0, Math.PI * 2);
      ctx.fill();
      ctx.fill();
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
