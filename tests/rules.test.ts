import { describe, expect, it } from 'vitest';
import {
  LAP,
  YARD,
  armsFor,
  homeStep,
  isOnTrack,
  isSafeIndex,
  lastTrackStep,
  seatsFor,
  trackIndex,
  trackLength,
  walk,
} from '../shared/board';
import { chooseMove } from '../shared/bot';
import {
  DEFAULT_RULES,
  type GameEvent,
  type GameState,
  type Rules,
  applyMove,
  applyRoll,
  capturesAt,
  createGame,
  destination,
  distinctMoves,
  legalMoves,
  mustKill,
  readRules,
} from '../shared/rules';

const COLORS = ['red', 'blue', 'green', 'yellow', 'purple', 'orange'];

function game(playerCount: number, rules: Partial<Rules> = {}): GameState {
  const seats = seatsFor(playerCount);
  return createGame(
    seats.map((seat, i) => ({ id: `p${i}`, seat, color: COLORS[i] })),
    armsFor(playerCount),
    { ...DEFAULT_RULES, ...rules },
  );
}

/** Put player p's tokens on the given steps. */
function place(state: GameState, p: number, steps: number[]): void {
  state.players[p].tokens = [...steps];
}

/** The step at which player p stands on the same square as player q at `step`. */
function sameSquare(state: GameState, p: number, q: number, step: number): number {
  const length = trackLength(state.arms);
  const index = trackIndex(state.arms, state.players[q].seat, step);
  return (index - state.players[p].seat * 13 + length) % length;
}

const types = (events: GameEvent[]) => events.map((e) => e.t);

describe('board', () => {
  it('uses the classic numbers on a four-arm board', () => {
    expect(trackLength(4)).toBe(52);
    expect(lastTrackStep(4)).toBe(50);
    expect(homeStep(4)).toBe(56);
  });

  it('scales to six arms', () => {
    expect(trackLength(6)).toBe(78);
    expect(lastTrackStep(6)).toBe(76);
    expect(homeStep(6)).toBe(82);
  });

  it('has a start square and a star square per arm', () => {
    for (const arms of [4, 6]) {
      const safe = Array.from({ length: trackLength(arms) }, (_, i) => i).filter(isSafeIndex);
      expect(safe).toHaveLength(arms * 2);
    }
  });

  it('seats two players opposite each other and picks the board by head count', () => {
    expect(seatsFor(2)).toEqual([0, 2]);
    expect(seatsFor(5)).toEqual([0, 1, 2, 3, 4]);
    expect([2, 3, 4, 5, 6].map(armsFor)).toEqual([4, 4, 4, 6, 6]);
  });
});

describe('leaving the yard', () => {
  it('needs a six', () => {
    const state = game(2);
    for (let die = 1; die <= 5; die++) expect(legalMoves(state, 0, die)).toEqual([]);
    expect(legalMoves(state, 0, 6)).toEqual([0, 1, 2, 3]);
  });

  it('passes the turn when nothing can move', () => {
    const state = game(2);
    const events = applyRoll(state, 3);
    expect(types(events)).toEqual(['roll', 'nomove', 'turn']);
    expect(state.turn).toBe(1);
    expect(state.phase).toBe('roll');
  });

  it('puts the token on the start square and rolls again', () => {
    const state = game(2);
    applyRoll(state, 6);
    expect(state.phase).toBe('move');
    const events = applyMove(state, 2);
    expect(state.players[0].tokens).toEqual([YARD, YARD, 0, YARD]);
    expect(types(events)).toEqual(['move', 'bonus']);
    expect(state.turn).toBe(0);
    expect(state.phase).toBe('roll');
  });
});

describe('sixes', () => {
  it('voids the third six in a row and takes back the first two', () => {
    const state = game(2);
    applyRoll(state, 6);
    applyMove(state, 0);
    applyRoll(state, 6);
    applyMove(state, 0);
    expect(state.players[0].tokens[0]).toBe(6);
    const events = applyRoll(state, 6);
    expect(types(events)).toEqual(['roll', 'sixes', 'turn']);
    expect(events[1]).toEqual({ t: 'sixes', p: 0, undone: [{ p: 0, token: 0, from: 6, to: YARD }] });
    expect(state.players[0].tokens).toEqual([YARD, YARD, YARD, YARD]);
    expect(state.turn).toBe(1);
    expect(state.sixes).toBe(0);
    expect(state.rewind).toBeNull();
  });

  it('keeps the moves when the undo rule is off', () => {
    const state = game(2, { sixesUndo: false });
    applyRoll(state, 6);
    applyMove(state, 0);
    applyRoll(state, 6);
    applyMove(state, 0);
    const events = applyRoll(state, 6);
    expect(events[1]).toEqual({ t: 'sixes', p: 0, undone: [] });
    expect(state.players[0].tokens[0]).toBe(6);
    expect(state.turn).toBe(1);
  });

  it('gives back a token captured with one of the sixes', () => {
    const state = game(2);
    place(state, 0, [4, 20, YARD, YARD]);
    const victim = sameSquare(state, 1, 0, 10);
    place(state, 1, [victim, YARD, YARD, YARD]);
    applyRoll(state, 6);
    applyMove(state, 0); // 4 -> 10, captures
    expect(state.players[1].tokens[0]).toBe(YARD);
    applyRoll(state, 6);
    applyMove(state, 1); // 20 -> 26
    applyRoll(state, 6);
    expect(state.players[0].tokens).toEqual([4, 20, YARD, YARD]);
    expect(state.players[1].tokens[0]).toBe(victim);
  });

  it('only takes back the sixes, not what came before them', () => {
    const state = game(2);
    place(state, 0, [4, YARD, YARD, YARD]);
    place(state, 1, [sameSquare(state, 1, 0, 7), YARD, YARD, YARD]);
    applyRoll(state, 3);
    applyMove(state, 0); // 4 -> 7, captures, earns a roll
    applyRoll(state, 6);
    applyMove(state, 0);
    applyRoll(state, 6);
    applyMove(state, 0);
    applyRoll(state, 6);
    expect(state.players[0].tokens[0]).toBe(7);
    expect(state.players[1].tokens[0]).toBe(YARD);
  });

  it('resets the count on any other number', () => {
    const state = game(2);
    applyRoll(state, 6);
    applyMove(state, 0);
    applyRoll(state, 6);
    applyMove(state, 0);
    applyRoll(state, 2);
    expect(state.sixes).toBe(0);
  });
});

describe('capturing', () => {
  it('sends a lone opponent back to its yard and earns a roll', () => {
    const state = game(2);
    place(state, 1, [5, YARD, YARD, YARD]);
    const target = sameSquare(state, 0, 1, 5);
    place(state, 0, [target - 3, YARD, YARD, YARD]);
    applyRoll(state, 3);
    const events = applyMove(state, 0);
    expect(state.players[1].tokens[0]).toBe(YARD);
    expect(events[0]).toMatchObject({ t: 'move', captures: [{ p: 1, token: 0, from: 5 }] });
    // A first capture also opens the way home.
    expect(types(events)).toEqual(['move', 'unlock', 'bonus']);
    expect(state.turn).toBe(0);
  });

  it('gives no extra roll when bonus rolls are off', () => {
    const state = game(2, { bonusRolls: false });
    place(state, 1, [5, YARD, YARD, YARD]);
    place(state, 0, [sameSquare(state, 0, 1, 5) - 3, YARD, YARD, YARD]);
    applyRoll(state, 3);
    const events = applyMove(state, 0);
    expect(state.players[1].tokens[0]).toBe(YARD);
    expect(types(events)).toEqual(['move', 'unlock', 'turn']);
  });

  it('does not capture on a star square', () => {
    const state = game(2);
    place(state, 1, [8, YARD, YARD, YARD]); // step 8 is a star
    const target = sameSquare(state, 0, 1, 8);
    place(state, 0, [target - 2, YARD, YARD, YARD]);
    applyRoll(state, 2);
    const events = applyMove(state, 0);
    expect(state.players[1].tokens[0]).toBe(8);
    expect(events[0]).toMatchObject({ captures: [] });
  });

  it('does not capture on a start square', () => {
    const state = game(2);
    place(state, 1, [sameSquare(state, 1, 0, 0), YARD, YARD, YARD]);
    applyRoll(state, 6);
    applyMove(state, 0);
    expect(state.players[1].tokens[0]).not.toBe(YARD);
  });

  it('captures on a star square when safe squares are off', () => {
    const state = game(2, { safeSquares: false });
    place(state, 1, [8, YARD, YARD, YARD]);
    place(state, 0, [sameSquare(state, 0, 1, 8) - 2, YARD, YARD, YARD]);
    applyRoll(state, 2);
    applyMove(state, 0);
    expect(state.players[1].tokens[0]).toBe(YARD);
  });

  it('never captures inside a home column', () => {
    const state = game(4);
    const last = lastTrackStep(4);
    place(state, 0, [last + 2, YARD, YARD, YARD]);
    place(state, 1, [last + 1, YARD, YARD, YARD]);
    state.turn = 1;
    applyRoll(state, 1);
    applyMove(state, 0);
    expect(state.players[0].tokens[0]).toBe(last + 2);
  });
});

describe('blocks', () => {
  it('can be passed, and stood beside, but not captured', () => {
    const state = game(2);
    place(state, 1, [5, 5, YARD, YARD]);
    const block = sameSquare(state, 0, 1, 5);
    place(state, 0, [block - 3, YARD, YARD, YARD]);
    expect(destination(state, 0, 0, 5)).toBe(block + 2); // jumping over it
    expect(destination(state, 0, 0, 3)).toBe(block); // stopping on it
    applyRoll(state, 3);
    const events = applyMove(state, 0);
    expect((events[0] as Extract<GameEvent, { t: 'move' }>).captures).toEqual([]);
    expect(state.players[1].tokens).toEqual([5, 5, YARD, YARD]);
    expect(state.players[0].tokens[0]).toBe(block);
    expect(state.turn).toBe(1); // no capture, so no extra roll
  });

  it('protects only the colour that has two there', () => {
    const state = game(3);
    place(state, 1, [5, 5, YARD, YARD]);
    const index = trackIndex(state.arms, state.players[1].seat, 5);
    place(state, 2, [sameSquare(state, 2, 1, 5), YARD, YARD, YARD]);
    expect(capturesAt(state, 0, index)).toEqual([{ p: 2, token: 0, from: state.players[2].tokens[0] }]);
  });

  it('does not stop the owner', () => {
    const state = game(2);
    place(state, 0, [10, 10, 4, YARD]);
    expect(destination(state, 0, 2, 6)).toBe(10);
    expect(destination(state, 0, 2, 5)).toBe(9);
  });

  it('are captured together when blockades are off', () => {
    const state = game(2, { blockades: false });
    place(state, 1, [5, 5, YARD, YARD]);
    place(state, 0, [sameSquare(state, 0, 1, 5) - 3, YARD, YARD, YARD]);
    applyRoll(state, 3);
    const events = applyMove(state, 0);
    expect(state.players[1].tokens).toEqual([YARD, YARD, YARD, YARD]);
    expect(events[0]).toMatchObject({ t: 'move' });
    expect((events[0] as Extract<GameEvent, { t: 'move' }>).captures).toHaveLength(2);
  });
});

describe('getting home', () => {
  it('needs an exact roll', () => {
    const state = game(2);
    const home = homeStep(4);
    place(state, 0, [home - 3, YARD, YARD, YARD]);
    expect(destination(state, 0, 0, 4)).toBeNull();
    expect(destination(state, 0, 0, 3)).toBe(home);
    expect(destination(state, 0, 0, 2)).toBe(home - 1);
  });

  it('turns into the home column after the last track square', () => {
    const state = game(4, { killToHome: false });
    const last = lastTrackStep(4);
    place(state, 0, [last, YARD, YARD, YARD]);
    applyRoll(state, 2);
    applyMove(state, 0);
    expect(state.players[0].tokens[0]).toBe(last + 2);
  });

  it('earns another roll', () => {
    const state = game(2);
    const home = homeStep(4);
    place(state, 0, [home - 3, 4, YARD, YARD]);
    applyRoll(state, 3);
    expect(state.movable).toEqual([0, 1]);
    const events = applyMove(state, 0);
    expect(types(events)).toEqual(['move', 'bonus']);
    expect(events[1]).toMatchObject({ reason: 'home' });
  });

  it('ends a two-player game when someone brings all four home', () => {
    const state = game(2);
    const home = homeStep(4);
    place(state, 0, [home, home, home, home - 1]);
    const roll = applyRoll(state, 1);
    expect(types(roll)).toEqual(['roll']);
    const events = applyMove(state, 3);
    expect(types(events)).toEqual(['move', 'finish', 'over']);
    expect(state.phase).toBe('over');
    expect(state.players.map((p) => p.place)).toEqual([1, 2]);
  });

  it('plays on for the remaining places with more players', () => {
    const state = game(3);
    const home = homeStep(4);
    place(state, 0, [home, home, home, home - 1]);
    applyRoll(state, 1);
    const events = applyMove(state, 3);
    expect(types(events)).toEqual(['move', 'finish', 'turn']);
    expect(state.phase).toBe('roll');
    expect(state.turn).toBe(1);

    // The finished player is skipped from now on.
    applyRoll(state, 1);
    expect(state.turn).toBe(2);
    applyRoll(state, 1);
    expect(state.turn).toBe(1);
  });
});

describe('kill to go home', () => {
  it('sends a token round the board again until its player has captured', () => {
    const state = game(4);
    const last = lastTrackStep(4);
    place(state, 0, [last - 2, YARD, YARD, YARD]);
    expect(mustKill(state, 0)).toBe(true);
    applyRoll(state, 5);
    const events = applyMove(state, 0);
    expect(state.players[0].tokens[0]).toBe(1);
    expect(events[0]).toMatchObject({ t: 'move', from: last - 2, to: 1, lap: [last - 1, last, LAP, 0, 1] });
    expect(types(events)).toEqual(['move', 'turn']);
  });

  it('can stop on the corner square before its start, and be captured there', () => {
    const state = game(4);
    const last = lastTrackStep(4);
    place(state, 0, [last, YARD, YARD, YARD]);
    applyRoll(state, 1);
    applyMove(state, 0);
    expect(state.players[0].tokens[0]).toBe(LAP);
    expect(trackIndex(4, 0, LAP)).toBe(trackLength(4) - 1);
    expect(isOnTrack(4, LAP)).toBe(true);

    place(state, 1, [sameSquare(state, 1, 0, LAP) - 3, YARD, YARD, YARD]);
    applyRoll(state, 3);
    const events = applyMove(state, 0);
    expect(types(events)).toEqual(['move', 'unlock', 'bonus']);
    expect(state.players[0].tokens[0]).toBe(YARD);
  });

  it('walks on from the corner square, capture or not', () => {
    for (const kills of [0, 2]) {
      const state = game(4);
      state.players[0].kills = kills;
      place(state, 0, [LAP, YARD, YARD, YARD]);
      applyRoll(state, 3);
      const events = applyMove(state, 0);
      expect(state.players[0].tokens[0]).toBe(2);
      expect(events[0]).toMatchObject({ lap: [0, 1, 2] });
    }
  });

  it('lets tokens turn for home after the first capture, and says so once', () => {
    const state = game(2);
    const last = lastTrackStep(4);
    place(state, 0, [3, last, 10, YARD]);
    place(state, 1, [sameSquare(state, 1, 0, 5), sameSquare(state, 1, 0, 12), YARD, YARD]);

    applyRoll(state, 2);
    expect(types(applyMove(state, 0))).toEqual(['move', 'unlock', 'bonus']);
    expect(state.players[0].kills).toBe(1);
    expect(mustKill(state, 0)).toBe(false);

    applyRoll(state, 2);
    expect(types(applyMove(state, 2))).toEqual(['move', 'bonus']);
    expect(state.players[0].kills).toBe(2);

    applyRoll(state, 2);
    applyMove(state, 1);
    expect(state.players[0].tokens[1]).toBe(last + 2);
  });

  it('never moves a token already in the home column back out', () => {
    const state = game(2);
    const home = homeStep(4);
    place(state, 0, [home - 4, YARD, YARD, YARD]);
    expect(mustKill(state, 0)).toBe(true);
    expect(destination(state, 0, 0, 3)).toBe(home - 1);
    expect(destination(state, 0, 0, 5)).toBeNull();
  });

  it('locks home again when three sixes take the capture back', () => {
    const state = game(2);
    const victim = sameSquare(state, 1, 0, 9);
    place(state, 0, [3, 20, YARD, YARD]);
    place(state, 1, [victim, YARD, YARD, YARD]);

    applyRoll(state, 6);
    applyMove(state, 0);
    expect(mustKill(state, 0)).toBe(false);
    applyRoll(state, 6);
    applyMove(state, 1);
    applyRoll(state, 6);

    expect(state.players[0].kills).toBe(0);
    expect(mustKill(state, 0)).toBe(true);
    expect(state.players[0].tokens).toEqual([3, 20, YARD, YARD]);
    expect(state.players[1].tokens[0]).toBe(victim);
  });

  it('keeps a capture made before the run of sixes', () => {
    const state = game(2);
    state.players[0].kills = 1;
    place(state, 0, [3, 20, YARD, YARD]);
    applyRoll(state, 6);
    applyMove(state, 0);
    applyRoll(state, 6);
    applyMove(state, 1);
    applyRoll(state, 6);
    expect(state.players[0].kills).toBe(1);
  });

  it('does nothing when the rule is off, or in a game saved before it existed', () => {
    const off = game(4, { killToHome: false });
    const last = lastTrackStep(4);
    expect(mustKill(off, 0)).toBe(false);
    expect(destination({ ...off, players: off.players.map((p) => ({ ...p, tokens: [last, YARD, YARD, YARD] })) }, 0, 0, 2)).toBe(last + 2);

    const old = game(4);
    delete (old.rules as Partial<Rules>).killToHome;
    for (const player of old.players) delete player.kills;
    expect(mustKill(old, 0)).toBe(false);
  });

  it('makes the bot take the capture rather than run for home', () => {
    const state = game(2, { safeSquares: false });
    const last = lastTrackStep(4);
    place(state, 0, [last - 1, 3, YARD, YARD]);
    place(state, 1, [sameSquare(state, 1, 0, 7), YARD, YARD, YARD]);
    applyRoll(state, 4);
    expect(chooseMove(state)).toBe(1);
  });

  it('lists the squares of a walk', () => {
    const last = lastTrackStep(4);
    expect(walk(4, 4, 7)).toEqual([5, 6, 7]);
    expect(walk(4, last, LAP)).toEqual([LAP]);
    expect(walk(4, last - 1, 3)).toEqual([last, LAP, 0, 1, 2, 3]);
    expect(walk(4, LAP, 5)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(walk(4, last, last + 3)).toEqual([last + 1, last + 2, last + 3]);
  });
});

describe('arrow mode', () => {
  it('is won by the first token home, and places the rest by distance', () => {
    const state = game(3, { mode: 'arrow' });
    const home = homeStep(state.arms);
    place(state, 0, [home - 2, YARD, YARD, YARD]);
    place(state, 1, [3, YARD, YARD, YARD]);
    place(state, 2, [30, 12, YARD, YARD]);
    applyRoll(state, 2);
    const events = applyMove(state, 0);
    expect(types(events)).toEqual(['move', 'finish', 'over']);
    expect(state.phase).toBe('over');
    expect(state.players.map((p) => p.place)).toEqual([1, 3, 2]);
  });

  it('does not end the classic game', () => {
    const state = game(2);
    const home = homeStep(state.arms);
    place(state, 0, [home - 2, YARD, YARD, YARD]);
    applyRoll(state, 2);
    applyMove(state, 0);
    expect(state.phase).toBe('roll');
    expect(state.players[0].place).toBeNull();
  });
});

describe('reading rules', () => {
  it('fills in settings an older room does not have', () => {
    expect(readRules({ safeSquares: false, blockades: true, bonusRolls: true })).toEqual({
      ...DEFAULT_RULES,
      safeSquares: false,
    });
    expect(readRules({ killToHome: false })?.killToHome).toBe(false);
  });

  it('refuses anything malformed', () => {
    expect(readRules(null)).toBeNull();
    expect(readRules({ mode: 'turbo' })).toBeNull();
    expect(readRules({ blockades: 'yes' })).toBeNull();
  });
});

describe('distinct moves', () => {
  it('treats tokens on the same square as one choice', () => {
    const state = game(2);
    applyRoll(state, 6);
    expect(state.movable).toHaveLength(4);
    expect(distinctMoves(state)).toHaveLength(1);
  });
});

describe('whole games', () => {
  // A small deterministic generator so failures can be reproduced.
  function rng(seed: number) {
    let s = seed >>> 0;
    return () => {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Plain throws rather than expect(): this runs after every action of
  // hundreds of games.
  function check(state: GameState): void {
    const home = homeStep(state.arms);
    const last = lastTrackStep(state.arms);
    const bySquare = new Map<number, Set<number>>();
    state.players.forEach((player, p) => {
      if (player.tokens.length !== 4) throw new Error('Wrong token count');
      for (const step of player.tokens) {
        if (step < LAP || step > home) throw new Error(`Step out of range: ${step}`);
        if (step === LAP && !state.rules.killToHome) throw new Error('Went round again without the rule');
        // Only a player who has captured may have tokens past the track.
        if (step > last && mustKill(state, p)) throw new Error('Went home without a capture');
        if (isOnTrack(state.arms, step)) {
          const index = trackIndex(state.arms, player.seat, step);
          if (!bySquare.has(index)) bySquare.set(index, new Set());
          bySquare.get(index)!.add(p);
        }
      }
    });
    // Without blocks, two colours can only ever share a safe square.
    for (const [index, owners] of bySquare) {
      if (state.rules.blockades) break;
      if (owners.size > 1 && !(state.rules.safeSquares && isSafeIndex(index))) {
        throw new Error(`Two colours share unsafe square ${index}`);
      }
    }
  }

  const rulesets: Partial<Rules>[] = [
    {},
    { blockades: false },
    { safeSquares: false },
    { bonusRolls: false, blockades: false, safeSquares: false },
    { sixesUndo: false },
    { mode: 'arrow' },
    { mode: 'arrow', blockades: false, sixesUndo: false },
    { killToHome: false },
    { killToHome: false, mode: 'arrow', safeSquares: false },
  ];

  for (const playerCount of [2, 3, 4, 5, 6]) {
    it(`finishes with ${playerCount} players under every rule set`, () => {
      rulesets.forEach((rules, r) => {
        for (let seed = 1; seed <= 15; seed++) {
          const random = rng(seed * 1000 + playerCount * 10 + r);
          const state = game(playerCount, rules);
          let actions = 0;
          while (state.phase !== 'over') {
            if (state.phase === 'roll') {
              applyRoll(state, 1 + Math.floor(random() * 6));
            } else {
              // Mix the bot's choice with random legal moves.
              const token =
                random() < 0.5
                  ? chooseMove(state)
                  : state.movable[Math.floor(random() * state.movable.length)];
              applyMove(state, token);
            }
            check(state);
            if (++actions > 200_000) throw new Error('Game did not finish');
          }
          const places = state.players.map((p) => p.place).sort();
          expect(places).toEqual(Array.from({ length: playerCount }, (_, i) => i + 1));
        }
      });
    });
  }
});
