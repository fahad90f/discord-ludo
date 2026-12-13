/**
 * Move choice for bots, and for humans whose turn timer ran out or who are
 * disconnected. A simple scoring of each legal move; not a search.
 */

import { YARD, homeStep, isOnTrack, isSafeIndex, trackIndex, trackLength } from './board.js';
import { type GameState, capturesAt, destination, mustKill } from './rules.js';

/** Number of opposing tokens that could land on `index` with one roll. */
function threats(state: GameState, p: number, index: number): number {
  let count = 0;
  state.players.forEach((other, q) => {
    if (q === p) return;
    other.tokens.forEach((step, token) => {
      if (!isOnTrack(state.arms, step)) return;
      for (let die = 1; die <= 6; die++) {
        const to = destination(state, q, token, die);
        if (to !== null && isOnTrack(state.arms, to) && trackIndex(state.arms, other.seat, to) === index) {
          count++;
          return;
        }
      }
    });
  });
  return count;
}

/** Number of opposing tokens within one roll ahead of `index` that could be captured there. */
function prey(state: GameState, p: number, index: number): number {
  const length = trackLength(state.arms);
  let count = 0;
  for (let ahead = 1; ahead <= 6; ahead++) {
    count += capturesAt(state, p, (index + ahead) % length).length;
  }
  return count;
}

/** The move a bot would make, and how much it likes it. */
export function bestMove(state: GameState): { token: number; score: number } {
  const p = state.turn;
  const player = state.players[p];
  const die = state.die ?? 0;
  const home = homeStep(state.arms);
  const safe = (index: number) => state.rules.safeSquares && isSafeIndex(index);
  // In arrow mode one token home wins, so the front runner matters most.
  const arrow = state.rules.mode === 'arrow';
  // No token may go home before a capture, so a capture comes before all else.
  const hunting = mustKill(state, p);

  let best = state.movable[0];
  let bestScore = -Infinity;

  for (const token of state.movable) {
    const from = player.tokens[token];
    const to = destination(state, p, token, die);
    if (to === null) continue;

    // Prefer advancing the front runner. Going round again scores as the
    // step it restarts from, which is next to nothing.
    let score = (Math.max(0, to) / home) * (arrow ? 30 : 1);

    if (to === home) score += 40;
    if (from === YARD) score += 25;

    if (isOnTrack(state.arms, to)) {
      const index = trackIndex(state.arms, player.seat, to);
      if (!safe(index)) {
        // Capture, worth more the further the victim has travelled.
        for (const capture of capturesAt(state, p, index)) {
          score += 50 + (Math.max(0, capture.from) / home) * (arrow ? 70 : 30) + (hunting ? 60 : 0);
        }
        const joinsOwn = player.tokens.some((step, t) => t !== token && step === to);
        if (joinsOwn && state.rules.blockades) score += 12;
        else score -= threats(state, p, index) * 8;
      } else {
        score += 10;
      }
      if (hunting) score += prey(state, p, index) * 9;
    } else if (isOnTrack(state.arms, from)) {
      score += 14; // entering the home column gets the token out of danger
    }

    // Moving away from a square where the token is currently exposed.
    if (isOnTrack(state.arms, from)) {
      const index = trackIndex(state.arms, player.seat, from);
      if (!safe(index)) score += threats(state, p, index) * 6;
    }

    if (score > bestScore) {
      bestScore = score;
      best = token;
    }
  }
  return { token: best, score: bestScore };
}

export function chooseMove(state: GameState): number {
  return bestMove(state).token;
}
