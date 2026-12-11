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

export const trackLength = (arms: number): number => arms * SEGMENT;
/** Last main-track step before a token turns into its home column. */
export const lastTrackStep = (arms: number): number => arms * SEGMENT - 2;
export const homeStep = (arms: number): number => arms * SEGMENT + HOME_COLUMN - 1;

export const isOnTrack = (arms: number, step: number): boolean =>
  step >= 0 && step <= lastTrackStep(arms);

/** Shared index of the track square a seat's token stands on at `step`. */
export const trackIndex = (arms: number, seat: number, step: number): number =>
  (seat * SEGMENT + step) % trackLength(arms);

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
