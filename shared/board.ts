/**
 * Board topology shared by the server (rules) and the client (drawing).
 *
 * The board is a ring of "arms" around a centre: the classic 4-arm cross for
 * 2-4 players, and a 6-arm star for 5-6 players. Every arm adds 13 squares to
 * the main track and one 5-square home column, so everything below is written
 * in terms of the number of arms.
 *
 * A token's position is a single number, its "step", counted from its own
 * start square:
 *
 *   -1                        in the yard
 *   0 .. 13*arms - 2          on the main track (0 is the player's start square)
 *   13*arms - 1 .. 13*arms+3  in the player's home column (5 squares)
 *   13*arms + 4               home
 *
 * On the classic board that is 0-50 on the track, 51-55 in the home column and
 * 56 for home: a token needs 56 steps to finish.
 *
 * One track square is never part of that walk: the corner between the square
 * where a token turns for home and its own start square. A token that is not
 * allowed home yet (see the "kill to go home" rule) walks on over it and
 * starts another lap, and while it stands there its step is LAP.
 */

export type Arms = 4 | 6;

export const TOKENS_PER_PLAYER = 4;
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;

/** Track squares contributed by each arm. */
export const SEGMENT = 13;
/** Offset of the star square inside each 13-square segment. */
export const STAR_OFFSET = 8;
export const HOME_COLUMN = 5;

export const YARD = -1;
/** On the corner square just before the token's own start square. */
export const LAP = -2;

export const trackLength = (arms: number): number => arms * SEGMENT;
/** Last main-track step before a token turns into its home column. */
export const lastTrackStep = (arms: number): number => arms * SEGMENT - 2;
export const homeStep = (arms: number): number => arms * SEGMENT + HOME_COLUMN - 1;

export const isOnTrack = (arms: number, step: number): boolean =>
  step === LAP || (step >= 0 && step <= lastTrackStep(arms));

/** Shared index of the track square a seat's token stands on at `step`. */
export const trackIndex = (arms: number, seat: number, step: number): number =>
  (seat * SEGMENT + (step === LAP ? trackLength(arms) - 1 : step)) % trackLength(arms);

/**
 * Where a token that walks past its turn for home ends up after `count`
 * squares: on the corner square, or on the track at the start of a new lap.
 */
export function lapStep(arms: number, from: number, count: number): number {
  const offset = (from === LAP ? trackLength(arms) - 1 : from) + count;
  if (offset === trackLength(arms) - 1) return LAP;
  return offset % trackLength(arms);
}

/** The squares a token steps on, one by one, on its way from `from` to `to`. */
export function walk(arms: number, from: number, to: number): number[] {
  const last = lastTrackStep(arms);
  const laps = from !== LAP && (to === LAP || to < from);
  const path: number[] = [];
  let step = from;
  // A move is six squares at most; the bound only guards against bad input.
  while (step !== to && path.length < 12) {
    if (step === LAP) step = 0;
    else if (laps && step === last) step = LAP;
    else step++;
    path.push(step);
  }
  return path;
}

export const isStartIndex = (index: number): boolean => index % SEGMENT === 0;
export const isStarIndex = (index: number): boolean => index % SEGMENT === STAR_OFFSET;
/** Start squares and star squares are the safe squares. */
export const isSafeIndex = (index: number): boolean => isStartIndex(index) || isStarIndex(index);

/** Classic board up to four players, six-arm board for five and six. */
export const armsFor = (playerCount: number): Arms => (playerCount <= 4 ? 4 : 6);

/** Which arms the players sit at. Two players face each other. */
export function seatsFor(playerCount: number): number[] {
  if (playerCount === 2) return [0, 2];
  return Array.from({ length: playerCount }, (_, i) => i);
}
