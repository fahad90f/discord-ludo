import { Shape } from 'three';
import type { Pt } from '../board/geometry';

/**
 * A polygon with its corners rounded off, as a shape in three's XY plane.
 * Board `y` (down the screen) is flipped, so that laying the shape flat with
 * `FLAT` puts it back where the board has it.
 */
export function roundedShape(polygon: Pt[], radius: number): Shape {
  const shape = new Shape();
  const n = polygon.length;
  for (let i = 0; i < n; i++) {
    const prev = polygon[(i + n - 1) % n];
    const here = polygon[i];
    const next = polygon[(i + 1) % n];
    const toPrev = Math.hypot(prev.x - here.x, prev.y - here.y);
    const toNext = Math.hypot(next.x - here.x, next.y - here.y);
    const a = Math.min(radius, toPrev / 2) / toPrev;
    const b = Math.min(radius, toNext / 2) / toNext;
    const start = { x: here.x + (prev.x - here.x) * a, y: here.y + (prev.y - here.y) * a };
    const end = { x: here.x + (next.x - here.x) * b, y: here.y + (next.y - here.y) * b };
    if (i === 0) shape.moveTo(start.x, -start.y);
    else shape.lineTo(start.x, -start.y);
    shape.quadraticCurveTo(here.x, -here.y, end.x, -end.y);
  }
  shape.closePath();
  return shape;
}

/** Rotation that lays an XY shape flat on the board, facing up. */
export const FLAT = -Math.PI / 2;
