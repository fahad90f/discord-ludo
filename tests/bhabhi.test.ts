import { describe, expect, it } from 'vitest';
import {
  ACE_OF_SPADES,
  type BhabhiEvent,
  type BhabhiState,
  type Card,
  DEFAULT_BHABHI_RULES,
  cardAnimationTime,
  chooseCard,
  createBhabhi,
  freshDeck,
  legalCards,
  playCard,
  playable,
  rankOf,
  suitOf,
  topOf,
  viewFor,
} from '../shared/bhabhi';

const SUIT = { S: 0, H: 1, C: 2, D: 3 } as const;
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

/** 'AS' is the ace of spades, '10H' the ten of hearts. */
function c(name: string): Card {
  const suit = SUIT[name.slice(-1) as keyof typeof SUIT];
  return suit * 13 + RANKS.indexOf(name.slice(0, -1));
}
const cards = (names: string): Card[] => names.split(' ').filter(Boolean).map(c);

/** A seeded random number source, so a failing game can be replayed. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function shuffled(random: () => number): Card[] {
  const deck = freshDeck();
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

const people = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `p${i}`, color: 'red' }));

/** A game in the middle, with exactly these hands. `round` 1 is past the first round. */
function staged(hands: string[], options: Partial<BhabhiState> = {}): BhabhiState {
  return {
    rules: { ...DEFAULT_BHABHI_RULES },
    players: hands.map((hand, p) => ({ id: `p${p}`, color: 'red', hand: cards(hand).sort((a, b) => a - b), place: 0 })),
    turn: 0,
    phase: 'play',
    round: 1,
    trick: [],
    waste: [],
    bhabhi: null,
    ...options,
  };
}

const never = () => 0;
const kinds = (events: BhabhiEvent[]) => events.map((event) => event.t);

describe('the deal', () => {
  it('gives out all 52 cards as evenly as they go, for 2 to 10 players', () => {
    for (let count = 2; count <= 10; count++) {
      const { state } = createBhabhi(people(count), DEFAULT_BHABHI_RULES, shuffled(seeded(count)), count % 3);
      // The ace of spades is on the table already.
      const held = state.players.flatMap((player) => player.hand);
      const all = [...held, ...state.trick.map((entry) => entry.card)];
      expect(new Set(all).size).toBe(52);
      const sizes = state.players.map((player, p) => player.hand.length + (state.trick[0].p === p ? 1 : 0));
      expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
      expect(Math.min(...sizes)).toBe(Math.floor(52 / count));
    }
  });

  it('rejects fewer than 2 or more than 10 players', () => {
    expect(() => createBhabhi(people(1), DEFAULT_BHABHI_RULES, freshDeck())).toThrow();
    expect(() => createBhabhi(people(11), DEFAULT_BHABHI_RULES, freshDeck())).toThrow();
  });

  it('has the holder of the ace of spades lead it at once', () => {
    const { state, events } = createBhabhi(people(4), DEFAULT_BHABHI_RULES, shuffled(seeded(7)));
    const first = (events[0] as Extract<BhabhiEvent, { t: 'deal' }>).first;
    expect(events[1]).toEqual({ t: 'play', p: first, card: ACE_OF_SPADES });
    expect(state.trick).toEqual([{ p: first, card: ACE_OF_SPADES }]);
    expect(state.turn).toBe((first + 1) % 4);
    expect(events.at(-1)).toEqual({ t: 'turn', p: state.turn });
  });
});

describe('following suit', () => {
  it('lets the leader play anything', () => {
    expect(playable(cards('2S 9H KD'), null)).toEqual(cards('2S 9H KD'));
  });

  it('demands the suit led from a hand that has it', () => {
    expect(playable(cards('2S 9H KH KD'), SUIT.H)).toEqual(cards('9H KH'));
  });

  it('lets a hand without the suit throw anything', () => {
    expect(playable(cards('2S KD'), SUIT.H)).toEqual(cards('2S KD'));
  });

  it('refuses a card that is not allowed, or not held, or out of turn', () => {
    const state = staged(['5H 2S', '9H KD', '3H'], { trick: [{ p: 0, card: c('4H') }], turn: 1 });
    const before = JSON.stringify(state);
    expect(playCard(state, c('KD'), never)).toEqual([]);
    expect(playCard(state, c('AH'), never)).toEqual([]);
    expect(playCard(state, c('3H'), never)).toEqual([]);
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe('a clean round', () => {
  it('throws the cards away and gives the lead to the highest card', () => {
    const state = staged(['5H 2S', '9H KD', '3H 4C']);
    playCard(state, c('5H'), never);
    playCard(state, c('9H'), never);
    const events = playCard(state, c('3H'), never);
    expect(events).toEqual([
      { t: 'play', p: 2, card: c('3H') },
      { t: 'clear', top: 1, count: 3 },
      { t: 'turn', p: 1 },
    ]);
    expect(state.waste).toEqual(cards('5H 9H 3H'));
    expect(state.trick).toEqual([]);
    expect(state.turn).toBe(1);
    expect(state.round).toBe(2);
  });

  it('only counts cards of the suit led as high', () => {
    expect(
      topOf([
        { p: 0, card: c('4H') },
        { p: 1, card: c('AS') },
        { p: 2, card: c('6H') },
      ]),
    ).toBe(2);
  });
});

describe('a thulla', () => {
  it('stops the round and hands every card to the highest card of the suit led', () => {
    const state = staged(['5H 2S', '9H KD', 'AC 4C', '2H 3D']);
    playCard(state, c('5H'), never);
    playCard(state, c('9H'), never);
    const events = playCard(state, c('AC'), never);
    expect(events).toEqual([
      { t: 'play', p: 2, card: c('AC'), thulla: true },
      { t: 'pickup', p: 1, by: 2, cards: cards('5H 9H AC') },
      { t: 'turn', p: 1 },
    ]);
    // The fourth player never got to play.
    expect(state.players[3].hand).toEqual(cards('2H 3D').sort((a, b) => a - b));
    expect(state.players[1].hand).toEqual(cards('5H 9H AC KD').sort((a, b) => a - b));
    expect(state.waste).toEqual([]);
    expect(state.turn).toBe(1);
  });

  it('comes back to the leader when nobody else followed', () => {
    const state = staged(['5D 2S', 'KS 4C', '2D 3D']);
    playCard(state, c('5D'), never);
    const events = playCard(state, c('KS'), never);
    expect(events[1]).toEqual({ t: 'pickup', p: 0, by: 1, cards: cards('5D KS') });
    expect(state.turn).toBe(0);
    expect(state.players[0].hand).toHaveLength(3);
  });

  it('counts for nothing in the first round: everyone plays and the cards are thrown away', () => {
    const state = staged(['AS 5H', 'KD 2C', '3S 4C'], { round: 0 });
    playCard(state, c('AS'), never);
    const off = playCard(state, c('KD'), never);
    expect(off).toEqual([
      { t: 'play', p: 1, card: c('KD') },
      { t: 'turn', p: 2 },
    ]);
    const events = playCard(state, c('3S'), never);
    expect(events).toEqual([
      { t: 'play', p: 2, card: c('3S') },
      { t: 'clear', top: 0, count: 3 },
      { t: 'turn', p: 0 },
    ]);
    expect(state.waste).toHaveLength(3);
    expect(state.turn).toBe(0);
  });
});

describe('getting away', () => {
  it('makes a player safe once their cards are gone', () => {
    const state = staged(['5H 2S', '9H KD', '3H']);
    playCard(state, c('5H'), never);
    playCard(state, c('9H'), never);
    const events = playCard(state, c('3H'), never);
    expect(events).toContainEqual({ t: 'away', p: 2, place: 1 });
    expect(state.players[2].place).toBe(1);
    expect(state.phase).toBe('play');
    // Two are left and the third is skipped from now on.
    playCard(state, c('KD'), never);
    expect(state.turn).toBe(0);
  });

  it('makes a player safe who throws their last card as a thulla', () => {
    const state = staged(['5H 2S', 'KD', '3H 4C']);
    playCard(state, c('5H'), never);
    const events = playCard(state, c('KD'), never);
    expect(kinds(events)).toEqual(['play', 'pickup', 'away', 'turn']);
    expect(state.players[1].place).toBe(1);
    expect(state.players[0].hand).toHaveLength(3);
  });

  it('does not let the highest card get away: its player draws from the pile and leads that', () => {
    const state = staged(['AH', '9H KD', '3H 4C'], { waste: cards('7C 8C 9C') });
    playCard(state, c('AH'), never);
    playCard(state, c('9H'), never);
    const events = playCard(state, c('3H'), () => 0.5);
    expect(events).toEqual([
      { t: 'play', p: 2, card: c('3H') },
      { t: 'clear', top: 0, count: 3 },
      { t: 'draw', p: 0, card: c('8C') },
      { t: 'turn', p: 0 },
      { t: 'play', p: 0, card: c('8C') },
      { t: 'turn', p: 1 },
    ]);
    // The card comes from what was thrown away before this round.
    expect(state.waste).toEqual(cards('7C 9C AH 9H 3H'));
    expect(state.players[0].place).toBe(0);
    expect(state.trick).toEqual([{ p: 0, card: c('8C') }]);
  });

  it('lets that player away after all when someone beats the card they drew', () => {
    const state = staged(['AH', '9H KC', '3H 4C'], { waste: cards('8C') });
    playCard(state, c('AH'), never);
    playCard(state, c('9H'), never);
    playCard(state, c('3H'), never);
    playCard(state, c('KC'), never);
    const events = playCard(state, c('4C'), never);
    expect(events).toContainEqual({ t: 'away', p: 0, place: 1 });
    // The third player ran out in the same round and the second is left alone.
    expect(state.phase).toBe('over');
    expect(state.bhabhi).toBe(1);
  });

  it('with the draw rule off, lets the highest card away and passes the lead on', () => {
    const state = staged(['AH', '9H KD', '3H 4C'], { rules: { powerDraws: false }, waste: cards('7C 8C') });
    playCard(state, c('AH'), never);
    playCard(state, c('9H'), never);
    const events = playCard(state, c('3H'), never);
    expect(events.slice(1)).toEqual([
      { t: 'clear', top: 0, count: 3 },
      { t: 'away', p: 0, place: 1 },
      { t: 'turn', p: 1 },
    ]);
    expect(state.turn).toBe(1);
  });
});

describe('the end', () => {
  it('names the last player holding cards the Bhabhi', () => {
    const state = staged(['5H', '9H KD']);
    playCard(state, c('5H'), never);
    const events = playCard(state, c('9H'), never);
    expect(events).toEqual([
      { t: 'play', p: 1, card: c('9H') },
      { t: 'clear', top: 1, count: 2 },
      { t: 'away', p: 0, place: 1 },
      { t: 'over', bhabhi: 1 },
    ]);
    expect(state.phase).toBe('over');
    expect(state.bhabhi).toBe(1);
    expect(state.players[1].place).toBe(2);
    expect(legalCards(state)).toEqual([]);
  });

  it('ends at once when a thulla leaves one player with everything', () => {
    const state = staged(['5H 2S', 'KD']);
    playCard(state, c('5H'), never);
    const events = playCard(state, c('KD'), never);
    expect(kinds(events)).toEqual(['play', 'pickup', 'away', 'over']);
    expect(state.bhabhi).toBe(0);
    expect(state.players[0].hand).toHaveLength(3);
  });

  it('gives it to the highest card when everybody runs out in the same round', () => {
    const state = staged(['5H', 'KH', '9H']);
    playCard(state, c('5H'), never);
    playCard(state, c('KH'), never);
    const events = playCard(state, c('9H'), never);
    expect(events.at(-1)).toEqual({ t: 'over', bhabhi: 1 });
    expect(state.players.map((player) => player.place)).toEqual([1, 3, 2]);
  });
});

describe('what a player is shown', () => {
  it('has their own cards and only a count of everyone else\'s', () => {
    const state = staged(['5H 2S', '9H KD 3C', '3H'], { waste: cards('7C 8C') });
    const view = viewFor(state, 'p1');
    expect(view.players.map((player) => player.count)).toEqual([2, 3, 1]);
    expect(view.players[1].hand).toEqual(state.players[1].hand);
    expect(view.players[0].hand).toBeNull();
    expect(view.players[2].hand).toBeNull();
    expect(view.waste).toBe(2);
    // Nothing in what is sent names a card the viewer does not hold.
    const sent = JSON.stringify(view);
    expect(sent).not.toContain(JSON.stringify(state.players[0].hand));
    expect(JSON.stringify(viewFor(state, null))).not.toMatch(/"hand":\[/);
  });

  it('shows the cards the Bhabhi is left with once the game is over', () => {
    const state = staged(['5H 2S', 'KD']);
    playCard(state, c('5H'), never);
    playCard(state, c('KD'), never);
    expect(viewFor(state, null).players[0].hand).toHaveLength(3);
  });
});

describe('whole games', () => {
  it('always end with exactly one Bhabhi, for every table size and both draw rules', () => {
    for (const powerDraws of [true, false]) {
      for (let count = 2; count <= 10; count++) {
        for (let game = 0; game < 40; game++) {
          const random = seeded(count * 1000 + game + (powerDraws ? 0 : 50_000));
          const { state } = createBhabhi(people(count), { powerDraws }, shuffled(random), game % count);
          let plays = 0;
          while (state.phase === 'play') {
            const card = chooseCard(state, random);
            expect(legalCards(state)).toContain(card);
            const events = playCard(state, card, random);
            expect(events.length).toBeGreaterThan(0);
            expect(cardAnimationTime(events)).toBeGreaterThan(0);
            // No card is ever lost or copied.
            if (plays % 25 === 0) {
              const everything = [...state.players.flatMap((player) => player.hand), ...state.waste, ...state.trick.map((e) => e.card)];
              expect(everything).toHaveLength(52);
              expect(new Set(everything).size).toBe(52);
            }
            if (++plays > 20_000) throw new Error(`A ${count}-player game never ended`);
          }
          const places = state.players.map((player) => player.place).sort((a, b) => a - b);
          expect(places).toEqual(Array.from({ length: count }, (_, i) => i + 1));
          expect(state.players[state.bhabhi!].place).toBe(count);
          // Everyone who got away is out of cards.
          for (const player of state.players) {
            if (player.place < count) expect(player.hand).toEqual([]);
          }
        }
      }
    }
  });

  it('never has the simple player break the suit', () => {
    const random = seeded(99);
    const { state } = createBhabhi(people(5), DEFAULT_BHABHI_RULES, shuffled(random));
    for (let plays = 0; state.phase === 'play' && plays < 5000; plays++) {
      const card = chooseCard(state, random);
      const led = state.trick.length > 0 ? suitOf(state.trick[0].card) : null;
      const hand = state.players[state.turn].hand;
      if (led !== null && hand.some((held) => suitOf(held) === led)) expect(suitOf(card)).toBe(led);
      expect(rankOf(card)).toBeGreaterThanOrEqual(0);
      playCard(state, card, random);
    }
    expect(state.phase).toBe('over');
  });
});
