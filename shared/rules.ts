/**
 * The Ludo rules engine. Pure functions over a plain-JSON game state, so the
 * server can run it authoritatively and tests can replay any position.
 *
 * Rules implemented (the classic game):
 *  - Four tokens each. A 6 is needed to bring a token out of the yard.
 *  - A 6 earns another roll. A third 6 in a row is void and ends the turn.
 *  - Tokens move clockwise by exactly the number rolled; if a move is
 *    possible it must be made.
 *  - Landing on an opponent sends it back to its yard.
 *  - Start squares and star squares are safe: nothing is captured there.
 *  - Two tokens of one colour on a square form a block that opponents can
 *    neither capture nor pass.
 *  - Home must be reached by exact count.
 *  - Capturing a token or bringing one home earns another roll.
 *  - The first player with all four tokens home wins; the rest play on for
 *    the remaining places.
 */

import {
  type Arms,
  TOKENS_PER_PLAYER,
  YARD,
  homeStep,
  isSafeIndex,
  lastTrackStep,
  trackIndex,
} from './board.js';

export interface Rules {
  /** Start squares and star squares protect tokens from capture. */
  safeSquares: boolean;
  /** Two tokens of one colour block the square for opponents. */
  blockades: boolean;
  /** Capturing a token or reaching home earns another roll. */
  bonusRolls: boolean;
}

export const DEFAULT_RULES: Rules = {
  safeSquares: true,
  blockades: true,
  bonusRolls: true,
};

export interface PlayerState {
  /** Member id (Discord user id, guest id or bot id). */
  id: string;
  /** The arm this player sits at; turn order follows the seats clockwise. */
  seat: number;
  color: string;
  /** Step of each of the four tokens, see shared/board.ts. */
  tokens: number[];
  /** Finishing position (1 = winner), or null while still playing. */
  place: number | null;
}

export type Phase = 'roll' | 'move' | 'over';

export interface GameState {
  arms: Arms;
  rules: Rules;
  /** Sorted by seat, which is the turn order. */
  players: PlayerState[];
  /** Index into `players` of whoever is to act. */
  turn: number;
  phase: Phase;
  /** The last number rolled, or null before the first roll of a turn. */
  die: number | null;
  /** Sixes rolled in a row during the current turn. */
  sixes: number;
  /** Tokens of the current player that may move with `die`. */
  movable: number[];
  /** How many players have finished so far. */
  finished: number;
}

export interface Capture {
  p: number;
  token: number;
  from: number;
}

export type BonusReason = 'six' | 'capture' | 'home';

/** What happened, in order, so clients can animate it. `p` indexes players. */
export type GameEvent =
  | { t: 'roll'; p: number; value: number }
  | { t: 'move'; p: number; token: number; from: number; to: number; captures: Capture[] }
  | { t: 'nomove'; p: number }
  | { t: 'sixes'; p: number }
  | { t: 'bonus'; p: number; reason: BonusReason }
  | { t: 'turn'; p: number }
  | { t: 'finish'; p: number; place: number }
  | { t: 'over' };

export interface NewPlayer {
  id: string;
  seat: number;
  color: string;
}

export function createGame(
  players: NewPlayer[],
  arms: Arms,
  rules: Rules,
  firstTurn = 0,
): GameState {
  const sorted = [...players].sort((a, b) => a.seat - b.seat);
  return {
    arms,
    rules: { ...rules },
    players: sorted.map((p) => ({
      id: p.id,
      seat: p.seat,
      color: p.color,
      tokens: Array(TOKENS_PER_PLAYER).fill(YARD),
      place: null,
    })),
    turn: firstTurn % sorted.length,
    phase: 'roll',
    die: null,
    sixes: 0,
    movable: [],
    finished: 0,
  };
}

const isSafe = (state: GameState, index: number): boolean =>
  state.rules.safeSquares && isSafeIndex(index);

/** Does any player other than `p` hold a block on this track square? */
function opposingBlockAt(state: GameState, p: number, index: number): boolean {
  const last = lastTrackStep(state.arms);
  for (let q = 0; q < state.players.length; q++) {
    if (q === p) continue;
    const other = state.players[q];
    let count = 0;
    for (const step of other.tokens) {
      if (step >= 0 && step <= last && trackIndex(state.arms, other.seat, step) === index) {
        count++;
      }
    }
    if (count >= 2) return true;
  }
  return false;
}

/** Where a token would land with this roll, or null if it cannot move. */
export function destination(state: GameState, p: number, token: number, die: number): number | null {
  const player = state.players[p];
  const from = player.tokens[token];
  const home = homeStep(state.arms);
  const last = lastTrackStep(state.arms);

  if (from === home) return null;
  if (from === YARD && die !== 6) return null;

  const to = from === YARD ? 0 : from + die;
  if (to > home) return null; // home needs an exact roll

  if (state.rules.blockades) {
    // A block cannot be passed...
    for (let step = from + 1; step < to && from !== YARD; step++) {
      if (step > last) break;
      if (opposingBlockAt(state, p, trackIndex(state.arms, player.seat, step))) return null;
    }
    // ...or landed on, unless the square is safe and therefore shared.
    if (to <= last) {
      const index = trackIndex(state.arms, player.seat, to);
      if (!isSafe(state, index) && opposingBlockAt(state, p, index)) return null;
    }
  }
  return to;
}

export function legalMoves(state: GameState, p: number, die: number): number[] {
  const moves: number[] = [];
  for (let token = 0; token < state.players[p].tokens.length; token++) {
    if (destination(state, p, token, die) !== null) moves.push(token);
  }
  return moves;
}

/**
 * Movable tokens with duplicates removed: tokens standing on the same square
 * (or all waiting in the yard) make the same move, so only one is listed.
 */
export function distinctMoves(state: GameState): number[] {
  const tokens = state.players[state.turn].tokens;
  const seen = new Set<number>();
  return state.movable.filter((token) => {
    if (seen.has(tokens[token])) return false;
    seen.add(tokens[token]);
    return true;
  });
}

function nextTurn(state: GameState, events: GameEvent[]): void {
  const n = state.players.length;
  let turn = state.turn;
  do {
    turn = (turn + 1) % n;
  } while (state.players[turn].place !== null);
  state.turn = turn;
  state.phase = 'roll';
  state.sixes = 0;
  state.movable = [];
  events.push({ t: 'turn', p: turn });
}

function rollAgain(state: GameState, events: GameEvent[], reason: BonusReason): void {
  state.phase = 'roll';
  state.movable = [];
  events.push({ t: 'bonus', p: state.turn, reason });
}

/** Apply a die roll for the current player. `value` comes from the caller. */
export function applyRoll(state: GameState, value: number): GameEvent[] {
  if (state.phase !== 'roll') throw new Error('Not time to roll');
  if (!Number.isInteger(value) || value < 1 || value > 6) throw new Error('Bad die value');

  const p = state.turn;
  const events: GameEvent[] = [{ t: 'roll', p, value }];
  state.die = value;

  if (value === 6) {
    state.sixes++;
    if (state.sixes === 3) {
      // Third six in a row: the roll is void and the turn is lost.
      events.push({ t: 'sixes', p });
      nextTurn(state, events);
      return events;
    }
  } else {
    state.sixes = 0;
  }

  const movable = legalMoves(state, p, value);
  if (movable.length === 0) {
    events.push({ t: 'nomove', p });
    if (value === 6) rollAgain(state, events, 'six');
    else nextTurn(state, events);
    return events;
  }

  state.phase = 'move';
  state.movable = movable;
  return events;
}

/** Move one of the current player's movable tokens by the rolled number. */
export function applyMove(state: GameState, token: number): GameEvent[] {
  if (state.phase !== 'move' || state.die === null) throw new Error('Not time to move');
  if (!state.movable.includes(token)) throw new Error('That token cannot move');

  const p = state.turn;
  const player = state.players[p];
  const die = state.die;
  const home = homeStep(state.arms);
  const last = lastTrackStep(state.arms);
  const from = player.tokens[token];
  const to = from === YARD ? 0 : from + die;
  const events: GameEvent[] = [];

  player.tokens[token] = to;

  const captures: Capture[] = [];
  if (to <= last) {
    const index = trackIndex(state.arms, player.seat, to);
    if (!isSafe(state, index)) {
      state.players.forEach((other, q) => {
        if (q === p) return;
        other.tokens.forEach((step, t) => {
          if (step >= 0 && step <= last && trackIndex(state.arms, other.seat, step) === index) {
            captures.push({ p: q, token: t, from: step });
            other.tokens[t] = YARD;
          }
        });
      });
    }
  }
  events.push({ t: 'move', p, token, from, to, captures });
  state.movable = [];

  if (player.tokens.every((step) => step === home)) {
    player.place = ++state.finished;
    events.push({ t: 'finish', p, place: player.place });

    const remaining = state.players.filter((pl) => pl.place === null);
    if (remaining.length <= 1) {
      if (remaining.length === 1) remaining[0].place = ++state.finished;
      state.phase = 'over';
      events.push({ t: 'over' });
    } else {
      nextTurn(state, events);
    }
    return events;
  }

  if (die === 6) {
    rollAgain(state, events, 'six');
  } else if (state.rules.bonusRolls && captures.length > 0) {
    rollAgain(state, events, 'capture');
  } else if (state.rules.bonusRolls && to === home) {
    rollAgain(state, events, 'home');
  } else {
    nextTurn(state, events);
  }
  return events;
}

/** How far a player's tokens have travelled in total, for progress displays. */
export function progress(state: GameState, p: number): number {
  const home = homeStep(state.arms);
  const total = state.players[p].tokens.reduce((sum, step) => sum + (step === YARD ? 0 : step + 1), 0);
  return total / ((home + 1) * TOKENS_PER_PLAYER);
}
