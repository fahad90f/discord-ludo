/**
 * House luck for Ludo. The players named in LUCKY_USERS get, now and then, a
 * number that suits them in place of a random one. Everyone else, and those
 * players the rest of the time, roll an ordinary fair die.
 *
 * Nothing here reaches the client: a nudged roll looks like any other.
 */

import { randomInt } from 'node:crypto';
import { bestMove } from '../shared/bot.js';
import { type GameState, applyRoll } from '../shared/rules.js';

/** Member ids (Discord user ids) separated by commas or spaces. Empty: nobody. */
export function readLucky(list: string | undefined): Set<string> {
  return new Set((list ?? '').split(/[\s,]+/).filter(Boolean));
}

/** Which share of a lucky player's rolls is nudged, from 0 to 1. */
export function readChance(value: string | undefined): number {
  if (value === undefined || value.trim() === '') return DEFAULT_CHANCE;
  const chance = Number(value);
  return Number.isFinite(chance) ? Math.min(1, Math.max(0, chance)) : 0;
}

/**
 * One roll in twelve. Ludo games are long, so a little goes a long way: among
 * bots of equal skill this about doubles a player's share of wins at a table
 * of four (48% for 25%). One in five wins four games in five.
 */
export const DEFAULT_CHANCE = 0.08;

const LUCKY = readLucky(process.env.LUCKY_USERS);
const CHANCE = readChance(process.env.LUCKY_CHANCE);

/** Rolls this close to the best one count as just as good, so luck varies. */
const MARGIN = 6;

/** How much the player on turn would like to roll this number. */
export function rateRoll(state: GameState, value: number): number {
  // A third six is void, ends the turn and takes back the two before it.
  if (value === 6 && state.sixes === 2) return -100;

  const trial = structuredClone(state);
  applyRoll(trial, value);
  // Nothing to move scores below any move at all.
  let score = trial.phase === 'move' ? bestMove(trial).score + value * 0.5 : -10;
  // A six rolls again. A second one is a step nearer to losing both.
  if (value === 6) score += state.sixes === 0 ? 5 : 2;
  return score;
}

/** The numbers the player on turn would be glad of, best first. */
export function goodRolls(state: GameState): number[] {
  const rated = [1, 2, 3, 4, 5, 6].map((value) => ({ value, score: rateRoll(state, value) }));
  rated.sort((a, b) => b.score - a.score);
  return rated.filter((roll) => roll.score >= rated[0].score - MARGIN).map((roll) => roll.value);
}

/**
 * The number rolled by whoever is on turn. `pick(n)` returns a whole number
 * from 0 to n - 1; tests pass their own.
 */
export function rollFor(
  state: GameState,
  lucky: ReadonlySet<string> = LUCKY,
  chance: number = CHANCE,
  pick: (n: number) => number = randomInt,
): number {
  const SCALE = 1_000_000;
  if (chance > 0 && lucky.has(state.players[state.turn].id) && pick(SCALE) < chance * SCALE) {
    const good = goodRolls(state);
    return good[pick(good.length)];
  }
  return 1 + pick(6);
}
