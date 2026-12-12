/**
 * Where each token stands, shared by the flat board and the 3D one.
 */

import { homeStep } from '../../../shared/board';
import { type BoardGeometry, type Pt, homePoint, squareKey, tokenPoint } from './geometry';

export interface BoardToken {
  id: string;
  seat: number;
  /** The token's own number, 0-3: picks its yard slot and home spot. */
  slot: number;
  step: number;
  color: string;
}

export interface Placement extends Pt {
  scale: number;
}

/** Offsets for tokens sharing one square, so every one stays visible. */
function stackSpot(count: number, i: number): Placement {
  if (count === 2) return { x: i === 0 ? -0.2 : 0.2, y: 0, scale: 0.78 };
  if (count === 3) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / 3;
    return { x: Math.cos(a) * 0.23, y: Math.sin(a) * 0.23, scale: 0.7 };
  }
  if (count === 4) return { x: i % 2 === 0 ? -0.21 : 0.21, y: i < 2 ? -0.21 : 0.21, scale: 0.66 };
  const a = (i * 2 * Math.PI) / count;
  return { x: Math.cos(a) * 0.27, y: Math.sin(a) * 0.27, scale: 0.58 };
}

export function placeTokens(
  board: BoardGeometry,
  tokens: BoardToken[],
  moving: string | null | undefined,
): Map<string, Placement> {
  const home = homeStep(board.arms);
  const squares = new Map<string, string[]>();
  for (const token of tokens) {
    // A token in mid-walk passes over squares without disturbing them.
    if (token.id === moving) continue;
    const key = squareKey(board.arms, token.seat, token.step);
    if (!key) continue;
    const list = squares.get(key);
    if (list) list.push(token.id);
    else squares.set(key, [token.id]);
  }

  // Finished tokens of a colour sit side by side, centred as a group.
  const finished = new Map<number, string[]>();
  for (const token of tokens) {
    if (token.step !== home) continue;
    const list = finished.get(token.seat);
    if (list) list.push(token.id);
    else finished.set(token.seat, [token.id]);
  }

  const placed = new Map<string, Placement>();
  for (const token of tokens) {
    if (token.step === home) {
      const group = finished.get(token.seat)!;
      const spot = homePoint(board, token.seat, group.indexOf(token.id), group.length);
      placed.set(token.id, { ...spot, scale: 0.6 });
      continue;
    }
    const base = tokenPoint(board, token.seat, token.step, token.slot);
    const key = token.id === moving ? null : squareKey(board.arms, token.seat, token.step);
    const sharing = key ? squares.get(key)! : null;
    if (sharing && sharing.length > 1) {
      const spot = stackSpot(sharing.length, sharing.indexOf(token.id));
      placed.set(token.id, { x: base.x + spot.x, y: base.y + spot.y, scale: spot.scale });
    } else {
      placed.set(token.id, { ...base, scale: 1 });
    }
  }
  return placed;
}
