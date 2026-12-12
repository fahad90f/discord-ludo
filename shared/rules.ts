/**
 * The Ludo rules engine. Pure functions over a plain-JSON game state, so the
 * server can run it authoritatively and tests can replay any position.
 *
 * Rules implemented (the classic game):
 *  - Four tokens each. A 6 is needed to bring a token out of the yard.
 *  - A 6 earns another roll. A third 6 in a row is void and ends the turn,
 *    and takes back the moves made with the two sixes before it.
 *  - Tokens move clockwise by exactly the number rolled; if a move is
 *    possible it must be made.
 *  - Landing on an opponent sends it back to its yard.
 *  - Start squares and star squares are safe: nothing is captured there.
 *  - Two tokens of one colour on a square form a block that cannot be
 *    captured. Other tokens may pass it, and may stop beside it.
 *  - Home must be reached by exact count.
 *  - Capturing a token or bringing one home earns another roll.
 *  - The first player with all four tokens home wins; the rest play on for
 *    the remaining places.
 *  - Arrow mode: the first player to bring a single token home wins.
 *  - Kill to go home: until a player has captured a token, theirs may not turn
 *    into the home column. They walk past it and go round the board again.
 */

import {
  type Arms,
  LAP,
  TOKENS_PER_PLAYER,
  YARD,
  homeStep,
  isOnTrack,
  isSafeIndex,
  lapStep,
  lastTrackStep,
  trackIndex,
  walk,
} from './board.js';

/** 'arrow': the first player to bring one token home wins the game. */
export type Mode = 'classic' | 'arrow';

export interface Rules {
  mode: Mode;
  /** Start squares and star squares protect tokens from capture. */
  safeSquares: boolean;
  /** Two tokens of one colour on a square cannot be captured. */
  blockades: boolean;
  /** Capturing a token or reaching home earns another roll. */
  bonusRolls: boolean;
  /** A third six in a row also takes back the moves made with the first two. */
  sixesUndo: boolean;
  /** A player must capture a token before any of their own may go home. */
  killToHome: boolean;
}

export const DEFAULT_RULES: Rules = {
  mode: 'classic',
  safeSquares: true,
  blockades: true,
  bonusRolls: true,
  sixesUndo: true,
  killToHome: true,
};

const SWITCHES = ['safeSquares', 'blockades', 'bonusRolls', 'sixesUndo', 'killToHome'] as const;

/**
 * Check rules that came from outside (a message, or a room saved by an older
 * version). Anything missing takes its default; null if something is wrong.
 */
export function readRules(input: unknown): Rules | null {
  if (typeof input !== 'object' || input === null) return null;
  const given = input as Record<string, unknown>;
  const rules: Rules = { ...DEFAULT_RULES };
  for (const key of SWITCHES) {
    const value = given[key];
    if (value === undefined) continue;
    if (typeof value !== 'boolean') return null;
    rules[key] = value;
  }
  if (given.mode !== undefined) {
    if (given.mode !== 'classic' && given.mode !== 'arrow') return null;
    rules.mode = given.mode;
  }
  return rules;
}

export interface PlayerState {
  /** Member id (Discord user id, guest id or bot id). */
  id: string;
  /** The arm this player sits at; turn order follows the seats clockwise. */
  seat: number;
  color: string;
  /** Step of each of the four tokens, see shared/board.ts. */
  tokens: number[];
  /** Tokens this player has captured. Absent in a game begun by an older version. */
  kills?: number;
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
  /**
   * Everyone's tokens as they stood before the first six of the current run,
   * kept so a third six can put them back.
   */
  rewind?: number[][] | null;
  /** Everyone's capture counts at that same moment. */
  rewindKills?: number[] | null;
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

/** A token put back where it stood by a third six. `p` may be any player. */
export interface Undone {
  p: number;
  token: number;
  from: number;
  to: number;
}

export type BonusReason = 'six' | 'capture' | 'home';

/** What happened, in order, so clients can animate it. `p` indexes players. */
export type GameEvent =
  | { t: 'roll'; p: number; value: number }
  | {
      t: 'move';
      p: number;
      token: number;
      from: number;
      to: number;
      captures: Capture[];
      /**
       * The squares stepped on, one by one. Given only when the token went
       * round again instead of turning for home; otherwise it is from+1 .. to.
       */
      lap?: number[];
    }
  /** This player has made their first capture and may now bring tokens home. */
  | { t: 'unlock'; p: number }
  | { t: 'nomove'; p: number }
  | { t: 'sixes'; p: number; undone: Undone[] }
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
      kills: 0,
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

/** Whether this player still has to capture a token before theirs may go home. */
export const mustKill = (state: GameState, p: number): boolean =>
  Boolean(state.rules.killToHome) && (state.players[p].kills ?? 0) === 0;

/**
 * The opposing tokens that player `p` sends back to their yards by landing on
 * this track square. Two or more of one colour stand as a block and stay.
 */
export function capturesAt(state: GameState, p: number, index: number): Capture[] {
  if (isSafe(state, index)) return [];
  const captures: Capture[] = [];
  state.players.forEach((other, q) => {
    if (q === p) return;
    const here: Capture[] = [];
    other.tokens.forEach((step, token) => {
      if (isOnTrack(state.arms, step) && trackIndex(state.arms, other.seat, step) === index) {
        here.push({ p: q, token, from: step });
      }
    });
    if (state.rules.blockades && here.length >= 2) return;
    captures.push(...here);
  });
  return captures;
}

/** Where a token would land with this roll, or null if it cannot move. */
export function destination(state: GameState, p: number, token: number, die: number): number | null {
  const player = state.players[p];
  const from = player.tokens[token];
  const home = homeStep(state.arms);

  if (from === home) return null;
  if (from === YARD) return die === 6 ? 0 : null;

  // From the corner square the only way on is round the track again, and a
  // player without a capture walks past the turn for home onto that corner.
  if (from === LAP) return lapStep(state.arms, from, die);
  const last = lastTrackStep(state.arms);
  if (from <= last && from + die > last && mustKill(state, p)) return lapStep(state.arms, from, die);

  const to = from + die;
  if (to > home) return null; // home needs an exact roll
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
  state.rewind = null;
  state.rewindKills = null;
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
    if (state.sixes === 1 && state.rules.sixesUndo) {
      state.rewind = state.players.map((player) => [...player.tokens]);
      state.rewindKills = state.players.map((player) => player.kills ?? 0);
    }
    if (state.sixes === 3) {
      // Third six in a row: the roll is void, the turn is lost, and whatever
      // the first two sixes did (captures included) is taken back.
      const undone: Undone[] = [];
      const before = state.rules.sixesUndo ? state.rewind : null;
      if (before) {
        // A capture that is taken back no longer counts towards going home.
        const kills = state.rewindKills;
        if (kills) state.players.forEach((player, q) => (player.kills = kills[q]));
        state.players.forEach((player, q) => {
          player.tokens.forEach((step, token) => {
            const was = before[q][token];
            if (was === step) return;
            undone.push({ p: q, token, from: step, to: was });
            player.tokens[token] = was;
          });
        });
      }
      events.push({ t: 'sixes', p, undone });
      nextTurn(state, events);
      return events;
    }
  } else {
    state.sixes = 0;
    state.rewind = null;
    state.rewindKills = null;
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
  const from = player.tokens[token];
  const to = destination(state, p, token, die);
  if (to === null) throw new Error('That token cannot move');
  const events: GameEvent[] = [];

  player.tokens[token] = to;

  const captures = isOnTrack(state.arms, to) ? capturesAt(state, p, trackIndex(state.arms, player.seat, to)) : [];
  for (const capture of captures) state.players[capture.p].tokens[capture.token] = YARD;
  // Round again rather than up the home column: say which squares it crossed.
  const lapped = from !== YARD && (from === LAP || to === LAP || to < from);
  events.push({ t: 'move', p, token, from, to, captures, ...(lapped ? { lap: walk(state.arms, from, to) } : {}) });
  if (captures.length > 0) {
    const locked = mustKill(state, p);
    player.kills = (player.kills ?? 0) + captures.length;
    if (locked) events.push({ t: 'unlock', p });
  }
  state.movable = [];

  if (state.rules.mode === 'arrow' && to === home) {
    // Arrow mode: the first token home wins. The others are placed by how far
    // their tokens have travelled.
    player.place = ++state.finished;
    events.push({ t: 'finish', p, place: player.place });
    const others = state.players
      .map((_, q) => q)
      .filter((q) => state.players[q].place === null)
      .sort((a, b) => progress(state, b) - progress(state, a) || a - b);
    for (const q of others) state.players[q].place = ++state.finished;
    state.phase = 'over';
    events.push({ t: 'over' });
    return events;
  }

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
  const total = state.players[p].tokens.reduce((sum, step) => sum + (step < 0 ? 0 : step + 1), 0);
  return total / ((home + 1) * TOKENS_PER_PLAYER);
}
