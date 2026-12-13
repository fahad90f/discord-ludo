import { describe, expect, it } from 'vitest';
import { YARD, armsFor, homeStep, seatsFor } from '../shared/board';
import { chooseMove } from '../shared/bot';
import { DEFAULT_RULES, type GameState, type Rules, applyMove, applyRoll, createGame } from '../shared/rules';
import { DEFAULT_CHANCE, goodRolls, rateRoll, readChance, readLucky, rollFor } from '../server/luck';

function game(playerCount: number, rules: Partial<Rules> = {}): GameState {
  const seats = seatsFor(playerCount);
  return createGame(
    seats.map((seat, i) => ({ id: `p${i}`, seat, color: `c${i}` })),
    armsFor(playerCount),
    { ...DEFAULT_RULES, ...rules },
  );
}

/** A repeatable stand-in for the random source: a whole number below n. */
function seeded(seed: number): (n: number) => number {
  let a = seed >>> 0;
  return (n) => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n);
  };
}

const ME = new Set(['p0']);

describe('the settings', () => {
  it('reads a list of ids', () => {
    expect([...readLucky('123, 456  789')]).toEqual(['123', '456', '789']);
    expect(readLucky(undefined).size).toBe(0);
    expect(readLucky('').size).toBe(0);
  });

  it('reads how often, and keeps it between never and always', () => {
    expect(readChance(undefined)).toBe(DEFAULT_CHANCE);
    expect(readChance('')).toBe(DEFAULT_CHANCE);
    expect(readChance('0.2')).toBe(0.2);
    expect(readChance('7')).toBe(1);
    expect(readChance('-1')).toBe(0);
    expect(readChance('often')).toBe(0);
  });
});

describe('a good roll', () => {
  it('is a six while every token waits in the yard', () => {
    expect(goodRolls(game(4))).toEqual([6]);
  });

  it('is never a third six', () => {
    const state = game(4);
    state.players[0].tokens = [10, YARD, YARD, YARD];
    state.sixes = 2;
    expect(rateRoll(state, 6)).toBeLessThan(rateRoll(state, 1));
    expect(goodRolls(state)).not.toContain(6);
  });

  it('is the number that captures', () => {
    const state = game(4);
    state.players[0].tokens = [3, YARD, YARD, YARD];
    // Player 1 starts 13 squares on, so their step 46 is square 7: four ahead.
    state.players[1].tokens = [46, YARD, YARD, YARD];
    expect(goodRolls(state)).toEqual([4]);
  });

  it('is the exact number for home', () => {
    const state = game(4);
    const home = homeStep(state.arms);
    state.players[0].tokens = [home - 3, home, home, home];
    state.players[0].kills = 1;
    expect(goodRolls(state)).toEqual([3]);
  });

  it('is worked out without touching the game', () => {
    const state = game(4);
    state.players[0].tokens = [3, 20, YARD, YARD];
    state.players[1].tokens = [46, YARD, YARD, YARD];
    const before = JSON.stringify(state);
    for (let value = 1; value <= 6; value++) rateRoll(state, value);
    goodRolls(state);
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe('the die', () => {
  it('is fair for a player who is not named', () => {
    const asked: number[] = [];
    const value = rollFor(game(4), new Set(['someone-else']), 1, (n) => {
      asked.push(n);
      return 2;
    });
    expect(value).toBe(3);
    expect(asked).toEqual([6]);
  });

  it('is fair for everyone when the chance is nought', () => {
    const pick = seeded(1);
    const counts = [0, 0, 0, 0, 0, 0];
    for (let i = 0; i < 12000; i++) counts[rollFor(game(4), ME, 0, pick) - 1]++;
    for (const count of counts) expect(count / 12000).toBeGreaterThan(0.15);
    for (const count of counts) expect(count / 12000).toBeLessThan(0.185);
  });

  it('always gives a named player a good roll when the chance is one', () => {
    const pick = seeded(2);
    for (let i = 0; i < 200; i++) expect(rollFor(game(4), ME, 1, pick)).toBe(6);
  });

  it('nudges a named player only as often as it is told to', () => {
    const pick = seeded(3);
    let sixes = 0;
    const rolls = 30000;
    for (let i = 0; i < rolls; i++) if (rollFor(game(4), ME, 0.08, pick) === 6) sixes++;
    // 8% nudged to the six they need, the rest fair: 0.08 + 0.92 / 6 = 23.3%.
    expect(sixes / rolls).toBeGreaterThan(0.22);
    expect(sixes / rolls).toBeLessThan(0.247);
  });

  it('only helps on the named player\'s own turn', () => {
    const state = game(4);
    state.turn = 1;
    const asked: number[] = [];
    rollFor(state, ME, 1, (n) => {
      asked.push(n);
      return 0;
    });
    expect(asked).toEqual([6]);
  });

  it('wins games for the named player', () => {
    const pick = seeded(4);
    const games = 120;
    let wins = 0;
    for (let g = 0; g < games; g++) {
      const state = game(2);
      state.turn = pick(2);
      let guard = 0;
      while (state.phase !== 'over' && guard++ < 20000) {
        if (state.phase === 'roll') applyRoll(state, rollFor(state, ME, 1 / 3, pick));
        else applyMove(state, chooseMove(state));
      }
      expect(state.phase).toBe('over');
      if (state.players[0].place === 1) wins++;
    }
    // Even at two it would be about half; a nudge on one roll in three takes nearly all.
    expect(wins / games).toBeGreaterThan(0.8);
  });
});
