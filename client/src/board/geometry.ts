/**
 * Where everything on the board is drawn.
 *
 * The board is built from `arms` identical arms around a regular polygon, so
 * the same code draws the classic cross (4 arms) and the six-player star.
 * Units are board squares: every cell is 1x1.
 *
 * Each arm is 3 cells wide and 6 long. Looking outward along an arm, tokens
 * travel clockwise: out along the left column, across the end cell, and back
 * in along the right column, where the arm's start square is. The middle
 * column is that arm's home column. The yard sits in the wedge on the
 * clockwise side of the arm, next to its start square.
 */

import {
  HOME_COLUMN,
  SEGMENT,
  STAR_OFFSET,
  YARD,
  homeStep,
  isOnTrack,
  lastTrackStep,
  trackIndex,
  trackLength,
} from '../../../shared/board';

export interface Pt {
  x: number;
  y: number;
}

export interface Cell {
  key: string;
  x: number;
  y: number;
  /** Rotation of the cell, in degrees. */
  rot: number;
  arm: number;
  kind: 'track' | 'start' | 'star' | 'gate' | 'home';
}

export interface Yard {
  /** Outline of the coloured area. */
  shape: Pt[];
  center: Pt;
  /** Radius of the pale disc the tokens wait on. */
  radius: number;
  slots: Pt[];
}

export interface BoardGeometry {
  arms: number;
  cells: Cell[];
  /** Centre of each main-track square, by shared track index. */
  track: Pt[];
  /** Centres of each arm's home column, entrance first. */
  homeColumn: Pt[][];
  /** Distance from the centre to the inner end of the arms. */
  apothem: number;
  yards: Yard[];
  /** The centre polygon, one triangle per arm. */
  triangles: Pt[][];
  outline: Pt[];
  /** Unit vector pointing outward along each arm. */
  armDirection: Pt[];
  viewBox: { x: number; y: number; w: number; h: number };
}

const ARM_LENGTH = 6;
/** Radius used to round the corners of the board and the yards. */
export const BOARD_ROUNDING = 0.5;
export const YARD_ROUNDING = 0.4;

/** Move every edge of a convex polygon inward by `distance` (outward when negative). */
export function inset(polygon: Pt[], distance: number): Pt[] {
  const n = polygon.length;
  const cx = polygon.reduce((s, p) => s + p.x, 0) / n;
  const cy = polygon.reduce((s, p) => s + p.y, 0) / n;

  // Each edge as a point and a direction, shifted toward the centroid.
  const edges = polygon.map((a, i) => {
    const b = polygon[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = Math.hypot(dx, dy);
    let nx = -dy / length;
    let ny = dx / length;
    if ((cx - a.x) * nx + (cy - a.y) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    return { x: a.x + nx * distance, y: a.y + ny * distance, dx, dy };
  });

  return edges.map((edge, i) => {
    const prev = edges[(i + n - 1) % n];
    const cross = prev.dx * edge.dy - prev.dy * edge.dx;
    const t = ((edge.x - prev.x) * edge.dy - (edge.y - prev.y) * edge.dx) / cross;
    return { x: prev.x + prev.dx * t, y: prev.y + prev.dy * t };
  });
}

/**
 * @param arms      4 or 6
 * @param rotation  direction of arm 0 in degrees (0 = right, 90 = down)
 */
export function buildBoard(arms: number, rotation: number): BoardGeometry {
  const half = Math.PI / arms;
  const apothem = 1.5 / Math.tan(half); // centre polygon: middle of an edge
  const corner = 1.5 / Math.sin(half); // centre polygon: a corner
  const reach = apothem + ARM_LENGTH; // outer end of the arms

  const angle = (k: number) => (rotation * Math.PI) / 180 + k * 2 * half;
  const polar = (a: number, distance: number): Pt => ({
    x: Math.cos(a) * distance,
    y: Math.sin(a) * distance,
  });
  /** A point `along` an arm and `across` it (positive = clockwise side). */
  const onArm = (k: number, along: number, across: number): Pt => {
    const a = angle(k);
    return {
      x: Math.cos(a) * along - Math.sin(a) * across,
      y: Math.sin(a) * along + Math.cos(a) * across,
    };
  };
  /** Cell centre: column -1/0/1 across the arm, row 0 (inner) to 5 (outer). */
  const cellAt = (k: number, column: number, row: number): Pt =>
    onArm(k, apothem + 0.5 + row, column);

  const length = trackLength(arms);
  const track: Pt[] = new Array(length);
  const cells: Cell[] = [];
  const homeColumn: Pt[][] = [];
  const yards: Yard[] = [];
  const triangles: Pt[][] = [];
  const armDirection: Pt[] = [];

  for (let k = 0; k < arms; k++) {
    const rot = (angle(k) * 180) / Math.PI;
    const prev = ((k - 1 + arms) % arms) * SEGMENT;
    armDirection.push(polar(angle(k), 1));

    for (let column = -1; column <= 1; column++) {
      for (let row = 0; row < ARM_LENGTH; row++) {
        const point = cellAt(k, column, row);
        const outer = row === ARM_LENGTH - 1;

        if (column === 0 && !outer) {
          cells.push({ key: `h${k}-${row}`, ...point, rot, arm: k, kind: 'home' });
          continue;
        }

        // Index of this square on the shared track. The 13 squares counted
        // from arm k's start run down its right column, then out the next
        // arm's left column and across its end.
        let index: number;
        if (column === 1 && !outer) index = k * SEGMENT + (4 - row);
        else if (column === 1) index = prev + 12;
        else if (column === 0) index = prev + 11;
        else index = prev + 5 + row;
        index %= length;

        track[index] = point;
        const within = index % SEGMENT;
        const kind =
          within === 0 ? 'start' : within === STAR_OFFSET ? 'star' : column === 0 ? 'gate' : 'track';
        cells.push({ key: `t${index}`, ...point, rot, arm: k, kind });
      }
    }

    // Home column, from the entrance inward.
    homeColumn.push(Array.from({ length: HOME_COLUMN }, (_, i) => cellAt(k, 0, 4 - i)));

    const a0 = angle(k) - half;
    const a1 = angle(k) + half;
    triangles.push([{ x: 0, y: 0 }, polar(a0, corner), polar(a1, corner)]);

    // The yard fills the wedge between this arm and the next one.
    const bisector = angle(k) + half;
    const wedge = [
      polar(bisector, corner),
      onArm(k, reach, 1.5),
      polar(bisector, reach / Math.cos(half)),
      onArm((k + 1) % arms, reach, -1.5),
    ];
    // Largest circle that fits the wedge: it is two right triangles with
    // legs 6 and `side`.
    const side = reach * Math.tan(half) - 1.5;
    const fit = (ARM_LENGTH * side) / (ARM_LENGTH + side);
    const center = polar(bisector, corner + fit / Math.sin(half));
    const spread = fit * 0.42;
    const across = bisector + Math.PI / 2;
    const offset = (a: number, d: number): Pt => ({
      x: center.x + Math.cos(a) * d,
      y: center.y + Math.sin(a) * d,
    });
    yards.push({
      shape: inset(wedge, 0.1 + YARD_ROUNDING),
      center,
      radius: fit * 0.78,
      slots: [
        offset(across, -spread),
        offset(bisector, -spread),
        offset(bisector, spread),
        offset(across, spread),
      ],
    });
  }

  const edge = reach + 0.2;
  const outline = Array.from({ length: arms }, (_, k) => polar(angle(k) + half, edge / Math.cos(half)));
  const pad = BOARD_ROUNDING + 0.35;
  const xs = outline.map((p) => p.x);
  const ys = outline.map((p) => p.y);
  const minX = Math.min(...xs) - pad;
  const minY = Math.min(...ys) - pad;
  const viewBox = {
    x: minX,
    y: minY,
    w: Math.max(...xs) + pad - minX,
    h: Math.max(...ys) + pad - minY,
  };

  return { arms, cells, track, homeColumn, apothem, yards, triangles, outline, armDirection, viewBox };
}

/**
 * Finished tokens line up inside their arm's triangle of the centre, along
 * its outer edge. `index` of `count` keeps the row centred as it fills.
 */
export function homePoint(board: BoardGeometry, seat: number, index: number, count: number): Pt {
  const out = board.armDirection[seat];
  const along = board.apothem - 0.42;
  const across = (index - (count - 1) / 2) * 0.48;
  return { x: out.x * along - out.y * across, y: out.y * along + out.x * across };
}

/**
 * Where a token at `step` is drawn. `slot` is the token's own number, which
 * picks its place in the yard.
 */
export function tokenPoint(board: BoardGeometry, seat: number, step: number, slot: number): Pt {
  const last = lastTrackStep(board.arms);
  if (step === YARD) return board.yards[seat].slots[slot];
  if (isOnTrack(board.arms, step)) return board.track[trackIndex(board.arms, seat, step)];
  if (step < homeStep(board.arms)) return board.homeColumn[seat][step - last - 1];
  return homePoint(board, seat, 0, 1);
}

/** Tokens on the same square share it; this identifies the square. */
export function squareKey(arms: number, seat: number, step: number): string | null {
  if (step === YARD || step >= homeStep(arms)) return null;
  if (isOnTrack(arms, step)) return `t${trackIndex(arms, seat, step)}`;
  return `h${seat}-${step}`;
}

export const points = (polygon: Pt[]): string =>
  polygon.map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`).join(' ');
