/**
 * Move choice for bots, and for humans whose turn timer ran out or who are
 * disconnected. A simple scoring of each legal move; not a search.
 */

import { YARD, homeStep, isSafeIndex, lastTrackStep, trackIndex, trackLength } from './board.js';
import { type GameState, destination } from './rules.js';

/** Number of opposing tokens that could reach `index` with one roll. */
function threats(state: GameState, p: number, index: number): number {
  const length = trackLength(state.arms);
  const last = lastTrackStep(state.arms);
  let count = 0;
  state.players.forEach((other, q) => {
    if (q === p) return;
    for (const step of other.tokens) {
      if (step < 0 || step > last) continue;
      const behind = (index - trackIndex(state.arms, other.seat, step) + length) % length;
      // It must also still be on the main track when it gets here.
      if (behind >= 1 && behind <= 6 && step + behind <= last) count++;
    }
  });
  return count;
}

export function chooseMove(state: GameState): number {
  const p = state.turn;
  const player = state.players[p];
  const die = state.die ?? 0;
  const home = homeStep(state.arms);
  const last = lastTrackStep(state.arms);
  const safe = (index: number) => state.rules.safeSquares && isSafeIndex(index);

  let best = state.movable[0];
  let bestScore = -Infinity;

  for (const token of state.movable) {
    const from = player.tokens[token];
    const to = destination(state, p, token, die);
    if (to === null) continue;

    let score = to / home; // prefer advancing the front runner a little

    if (to === home) score += 40;
    if (from === YARD) score += 25;

    if (to <= last) {
      const index = trackIndex(state.arms, player.seat, to);
      if (!safe(index)) {
        // Capture, worth more the further the victim has travelled.
        state.players.forEach((other, q) => {
          if (q === p) return;
          for (const step of other.tokens) {
            if (step >= 0 && step <= last && trackIndex(state.arms, other.seat, step) === index) {
              score += 50 + (step / home) * 30;
            }
          }
        });
        const joinsOwn = player.tokens.some((step, t) => t !== token && step === to);
        if (joinsOwn && state.rules.blockades) score += 12;
        else score -= threats(state, p, index) * 8;
      } else {
        score += 10;
      }
    } else if (from <= last) {
      score += 14; // entering the home column gets the token out of danger
    }

    // Moving away from a square where the token is currently exposed.
    if (from >= 0 && from <= last) {
      const index = trackIndex(state.arms, player.seat, from);
      if (!safe(index)) score += threats(state, p, index) * 6;
    }

    if (score > bestScore) {
      bestScore = score;
      best = token;
    }
  }
  return best;
}
