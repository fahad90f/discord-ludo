import { useEffect, useRef } from 'react';
import { PALETTE } from '../lib/colors';
import { useApp } from '../lib/store';

interface Piece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  spin: number;
  angle: number;
  color: string;
}

const COLORS = Object.values(PALETTE).map((p) => p.main);

/** A burst of confetti every time a player finishes. */
export function Confetti() {
  const celebrations = useApp((s) => s.celebrations);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const seen = useRef(celebrations);

  useEffect(() => {
    if (celebrations === seen.current) return;
    seen.current = celebrations;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const ratio = Math.min(devicePixelRatio || 1, 2);
    const width = (canvas.width = canvas.clientWidth * ratio);
    const height = (canvas.height = canvas.clientHeight * ratio);

    const pieces: Piece[] = Array.from({ length: 140 }, (_, i) => {
      // Two cannons, one from each lower corner.
      const left = i % 2 === 0;
      const aim = (left ? -Math.PI / 3 : (-2 * Math.PI) / 3) + (Math.random() - 0.5) * 0.9;
      const power = (0.9 + Math.random() * 0.9) * height * 0.022;
      return {
        x: left ? 0 : width,
        y: height * 0.92,
        vx: Math.cos(aim) * power,
        vy: Math.sin(aim) * power,
        size: (5 + Math.random() * 6) * ratio,
        spin: (Math.random() - 0.5) * 0.4,
        angle: Math.random() * Math.PI,
        color: COLORS[i % COLORS.length],
      };
    });

    let frame = 0;
    let raf = 0;
    const tick = () => {
      frame++;
      ctx.clearRect(0, 0, width, height);
      for (const piece of pieces) {
        piece.vy += height * 0.00042;
        piece.vx *= 0.985;
        piece.vy *= 0.985;
        piece.x += piece.vx;
        piece.y += piece.vy;
        piece.angle += piece.spin;
        ctx.save();
        ctx.translate(piece.x, piece.y);
        ctx.rotate(piece.angle);
        ctx.globalAlpha = Math.max(0, 1 - frame / 170);
        ctx.fillStyle = piece.color;
        ctx.fillRect(-piece.size / 2, -piece.size / 4, piece.size, piece.size / 2);
        ctx.restore();
      }
      if (frame < 170) raf = requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, width, height);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [celebrations]);

  return <canvas ref={canvasRef} className="confetti" aria-hidden="true" />;
}
