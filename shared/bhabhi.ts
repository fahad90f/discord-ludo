/**
 * The rules of Bhabhi (also called Thulla or Get Away), for 2 to 10 players
 * with one 52-card pack.
 *
 * Everyone tries to get rid of their cards; the last player left holding any
 * is the Bhabhi. Each round one player leads a card and the others follow in
 * turn with a card of the same suit. If everyone follows, the cards are thrown
 * away and whoever played the highest leads the next round. A player with no
 * card of that suit throws any other card instead, a "thulla": the round stops
 * there and whoever has played the highest card of the suit led so far picks
 * up everything on the table and leads again.
 *
 * Like shared/rules.ts this file is pure: no randomness and no clocks. The
 * caller supplies the shuffled pack and the random numbers.
 */

/** A card is a number from 0 to 51: thirteen cards a suit, two low, ace high. */
export type Card = number;

export const SUITS = ['spades', 'hearts', 'clubs', 'diamonds'] as const;
export type SuitName = (typeof SUITS)[number];

export const DECK_SIZE = 52;
export const BHABHI_MIN_PLAYERS = 2;
export const BHABHI_MAX_PLAYERS = 10;

export const suitOf = (card: Card): number => Math.floor(card / 13);
/** 0 for a two up to 12 for an ace. */
export const rankOf = (card: Card): number => card % 13;
export const ACE_OF_SPADES: Card = 12;

const RANK_NAMES = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
export const rankName = (card: Card): string => RANK_NAMES[rankOf(card)];
export const suitName = (card: Card): SuitName => SUITS[suitOf(card)];

export interface BhabhiRules {
  /**
   * A player whose last card wins a clean round cannot get away with it: they
   * draw a card from the thrown-away pile and lead it. When off, they are
   * safe and the next player leads.
   */
  powerDraws: boolean;
}

export const DEFAULT_BHABHI_RULES: BhabhiRules = { powerDraws: true };

export function readBhabhiRules(value: unknown): BhabhiRules | null {
  if (typeof value !== 'object' || value === null) return null;
  const rules = value as Record<string, unknown>;
  return { powerDraws: typeof rules.powerDraws === 'boolean' ? rules.powerDraws : DEFAULT_BHABHI_RULES.powerDraws };
}

export interface BhabhiPlayer {
  id: string;
  color: string;
  /** Cards in hand, lowest number first. */
  hand: Card[];
  /** 0 while still playing; otherwise the order of getting away, 1 first. */
  place: number;
}

export interface Played {
  p: number;
  card: Card;
}

export interface BhabhiState {
  rules: BhabhiRules;
  /** In clockwise order, which is also the order of play. */
  players: BhabhiPlayer[];
  /** Index of the player to play a card. */
  turn: number;
  phase: 'play' | 'over';
  /** Rounds finished so far. The first round has rules of its own. */
  round: number;
  /** Cards on the table in this round, in the order they were played. */
  trick: Played[];
  /** The thrown-away cards. */
  waste: Card[];
  /** Index of the player left holding cards, once the game is over. */
  bhabhi: number | null;
}

export type BhabhiEvent =
  /** The cards were dealt; `first` holds the ace of spades. */
  | { t: 'deal'; first: number }
  /** A card goes on the table. `thulla` marks one of another suit that stops the round. */
  | { t: 'play'; p: number; card: Card; thulla?: true }
  /** Everyone followed: the cards are thrown away. `top` played the highest. */
  | { t: 'clear'; top: number; count: number }
  /** A thulla by `by`: `p` picks up every card on the table. */
  | { t: 'pickup'; p: number; by: number; cards: Card[] }
  /** Out of cards but due to lead: `p` takes a card from the thrown-away pile. */
  | { t: 'draw'; p: number; card: Card }
  /** `p` is out of cards and safe. */
  | { t: 'away'; p: number; place: number }
  | { t: 'turn'; p: number }
  | { t: 'over'; bhabhi: number };

/** The 52 cards in order. Shuffle a copy before dealing. */
export const freshDeck = (): Card[] => Array.from({ length: DECK_SIZE }, (_, card) => card);

/**
 * Deal the whole pack, one card at a time, starting with the player at
 * `firstCard`. With most player counts some hands are a card longer.
 * The holder of the ace of spades leads it at once, as the rules demand.
 */
export function createBhabhi(
  players: { id: string; color: string }[],
  rules: BhabhiRules,
  deck: Card[],
  firstCard = 0,
): { state: BhabhiState; events: BhabhiEvent[] } {
  const count = players.length;
  if (count < BHABHI_MIN_PLAYERS || count > BHABHI_MAX_PLAYERS) throw new Error('Bhabhi is for 2 to 10 players');
  if (deck.length !== DECK_SIZE) throw new Error('A full pack is needed');

  const hands: Card[][] = players.map(() => []);
  deck.forEach((card, i) => hands[(firstCard + i) % count].push(card));
  const state: BhabhiState = {
    rules: { ...rules },
    players: players.map((player, p) => ({ ...player, hand: hands[p].sort((a, b) => a - b), place: 0 })),
    turn: 0,
    phase: 'play',
    round: 0,
    trick: [],
    waste: [],
    bhabhi: null,
  };
  const first = state.players.findIndex((player) => player.hand.includes(ACE_OF_SPADES));
  state.turn = first;
  const events: BhabhiEvent[] = [{ t: 'deal', first }];
  events.push(...playCard(state, ACE_OF_SPADES, () => 0));
  return { state, events };
}

/** The suit that was led, or null before the first card of a round. */
export const ledSuit = (state: Pick<BhabhiState, 'trick'>): number | null =>
  state.trick.length > 0 ? suitOf(state.trick[0].card) : null;

/** Which of a hand's cards may be played now. */
export function playable(hand: Card[], led: number | null): Card[] {
  if (led === null) return hand;
  const following = hand.filter((card) => suitOf(card) === led);
  // No card of the suit: anything goes.
  return following.length > 0 ? following : hand;
}

/** The cards the player whose turn it is may play. */
export function legalCards(state: BhabhiState): Card[] {
  if (state.phase !== 'play') return [];
  return playable(state.players[state.turn].hand, ledSuit(state));
}

/** Who has played the highest card of the suit led, so far. */
export function topOf(trick: Played[]): number {
  const led = suitOf(trick[0].card);
  let best = trick[0];
  for (const played of trick) {
    if (suitOf(played.card) === led && rankOf(played.card) > rankOf(best.card)) best = played;
  }
  return best.p;
}

const stillIn = (state: BhabhiState): number[] =>
  state.players.flatMap((player, p) => (player.place === 0 ? [p] : []));

/** The next player clockwise after `from` who is still in and passes `test`. */
function nextPlayer(state: BhabhiState, from: number, test: (p: number) => boolean): number {
  const count = state.players.length;
  for (let step = 1; step <= count; step++) {
    const p = (from + step) % count;
    if (state.players[p].place === 0 && test(p)) return p;
  }
  return -1;
}

/**
 * Play a card for the player whose turn it is. Returns no events, and changes
 * nothing, if the card may not be played. `random` returns a number in [0, 1)
 * and is only used to draw from the thrown-away pile.
 */
export function playCard(state: BhabhiState, card: Card, random: () => number): BhabhiEvent[] {
  if (!legalCards(state).includes(card)) return [];
  const p = state.turn;
  const player = state.players[p];
  const led = ledSuit(state);
  player.hand = player.hand.filter((held) => held !== card);
  state.trick.push({ p, card });

  // In the first round a card of another suit stops nothing.
  const thulla = led !== null && suitOf(card) !== led && state.round > 0;
  const events: BhabhiEvent[] = [thulla ? { t: 'play', p, card, thulla } : { t: 'play', p, card }];

  if (!thulla) {
    const played = new Set(state.trick.map((entry) => entry.p));
    const next = nextPlayer(state, p, (other) => !played.has(other));
    if (next >= 0) {
      state.turn = next;
      events.push({ t: 'turn', p: next });
      return events;
    }
  }
  events.push(...endRound(state, thulla ? p : null, random));
  return events;
}

/** The round is complete, or a thulla stopped it. */
function endRound(state: BhabhiState, thullaBy: number | null, random: () => number): BhabhiEvent[] {
  const events: BhabhiEvent[] = [];
  const top = topOf(state.trick);
  const cards = state.trick.map((entry) => entry.card);
  const drawable = state.waste.length;

  if (thullaBy !== null) {
    const taker = state.players[top];
    taker.hand = [...taker.hand, ...cards].sort((a, b) => a - b);
    events.push({ t: 'pickup', p: top, by: thullaBy, cards });
  } else {
    state.waste.push(...cards);
    events.push({ t: 'clear', top, count: cards.length });
  }
  // Only those who played in this round can have run out, in that order.
  const order = state.trick.map((entry) => entry.p);
  state.trick = [];
  state.round++;

  // Everyone out of cards has got away, except the player due to lead.
  let place = state.players.filter((player) => player.place > 0).length;
  for (const p of order) {
    if (p === top || state.players[p].hand.length > 0) continue;
    state.players[p].place = ++place;
    events.push({ t: 'away', p, place });
  }

  const leader = state.players[top];
  const others = stillIn(state).filter((p) => p !== top);
  if (others.length === 0) return [...events, ...finish(state, top)];

  if (leader.hand.length === 0) {
    if (state.rules.powerDraws && drawable > 0) {
      // No getting away while holding the lead: take a card and lead it.
      const index = Math.min(drawable - 1, Math.floor(random() * drawable));
      const [card] = state.waste.splice(index, 1);
      leader.hand = [card];
      state.turn = top;
      events.push({ t: 'draw', p: top, card }, { t: 'turn', p: top });
      events.push(...playCard(state, card, random));
      return events;
    }
    leader.place = ++place;
    events.push({ t: 'away', p: top, place });
    if (others.length === 1) return [...events, ...finish(state, others[0])];
    state.turn = nextPlayer(state, top, () => true);
    events.push({ t: 'turn', p: state.turn });
    return events;
  }

  state.turn = top;
  events.push({ t: 'turn', p: top });
  return events;
}

function finish(state: BhabhiState, bhabhi: number): BhabhiEvent[] {
  state.players[bhabhi].place = state.players.length;
  state.phase = 'over';
  state.bhabhi = bhabhi;
  return [{ t: 'over', bhabhi }];
}

// ----- what each player may see -------------------------------------------------

export interface BhabhiSeat {
  id: string;
  color: string;
  /** How many cards this player holds. */
  count: number;
  /** The cards themselves: only the viewer's own, and everyone's at the end. */
  hand: Card[] | null;
  place: number;
}

/** The game as one person is allowed to see it. */
export interface BhabhiView {
  rules: BhabhiRules;
  players: BhabhiSeat[];
  turn: number;
  phase: 'play' | 'over';
  round: number;
  trick: Played[];
  /** How many cards have been thrown away. */
  waste: number;
  bhabhi: number | null;
}

/** Hide every hand but the viewer's. Pass null for someone only watching. */
export function viewFor(state: BhabhiState, viewerId: string | null): BhabhiView {
  return {
    rules: state.rules,
    players: state.players.map((player) => ({
      id: player.id,
      color: player.color,
      count: player.hand.length,
      hand: player.id === viewerId || state.phase === 'over' ? player.hand : null,
      place: player.place,
    })),
    turn: state.turn,
    phase: state.phase,
    round: state.round,
    trick: state.trick,
    waste: state.waste.length,
    bhabhi: state.bhabhi,
  };
}

// ----- timing -------------------------------------------------------------------

/** How long the client takes to show each event; the server waits as long. */
export const CARD_TIMING = {
  deal: 1300,
  play: 430,
  /** A beat to see the thulla before the cards move. */
  thulla: 900,
  clear: 750,
  pickup: 1100,
  draw: 800,
  away: 900,
  turn: 120,
  over: 600,
} as const;

export function cardEventTime(event: BhabhiEvent): number {
  switch (event.t) {
    case 'deal':
      return CARD_TIMING.deal;
    case 'play':
      return CARD_TIMING.play + (event.thulla ? CARD_TIMING.thulla : 0);
    case 'clear':
      return CARD_TIMING.clear;
    case 'pickup':
      return CARD_TIMING.pickup;
    case 'draw':
      return CARD_TIMING.draw;
    case 'away':
      return CARD_TIMING.away;
    case 'turn':
      return CARD_TIMING.turn;
    case 'over':
      return CARD_TIMING.over;
  }
}

export const cardAnimationTime = (events: BhabhiEvent[]): number =>
  events.reduce((total, event) => total + cardEventTime(event), 0);

// ----- a simple player ----------------------------------------------------------

/**
 * Pick a card for the player whose turn it is: used for bots and for players
 * who ran out of time. It only uses what that player could know: their own
 * hand, the table, and which cards have been thrown away.
 */
export function chooseCard(state: BhabhiState, random: () => number): Card {
  const legal = legalCards(state);
  if (legal.length <= 1) return legal[0];
  // Now and then anything goes, so that two bots cannot repeat a round forever.
  if (random() < 0.05) return legal[Math.floor(random() * legal.length)];

  const me = state.players[state.turn];
  const led = ledSuit(state);
  const highest = (cards: Card[]) => cards.reduce((a, b) => (rankOf(b) > rankOf(a) ? b : a));

  // Cards somebody else holds, by suit: everything not in this hand, not on
  // the table and not thrown away.
  const gone = new Set([...me.hand, ...state.waste, ...state.trick.map((entry) => entry.card)]);
  const elsewhere: Card[][] = [[], [], [], []];
  for (let card = 0; card < DECK_SIZE; card++) if (!gone.has(card)) elsewhere[suitOf(card)].push(card);
  const mine = [0, 1, 2, 3].map((suit) => me.hand.filter((card) => suitOf(card) === suit).length);

  if (led === null) {
    // Leading: a low card of a suit the others still hold plenty of, so that
    // someone else ends up with the highest card.
    const rivals = stillIn(state).length - 1;
    let best = legal[0];
    let bestScore = -Infinity;
    for (const card of legal) {
      const suit = suitOf(card);
      const held = elsewhere[suit].length;
      const above = elsewhere[suit].filter((other) => rankOf(other) > rankOf(card)).length;
      const score =
        (held === 0 ? -100 : 0) + (above > 0 ? 12 : 0) + above + Math.min(held, rivals * 2) - rankOf(card) * 0.2 + random() * 0.5;
      if (score > bestScore) {
        bestScore = score;
        best = card;
      }
    }
    return best;
  }

  if (suitOf(legal[0]) !== led) {
    // Nothing of the suit: throw the most awkward card, a high one from a
    // suit that is short in this hand or running out elsewhere.
    let best = legal[0];
    let bestScore = -Infinity;
    for (const card of legal) {
      const suit = suitOf(card);
      const score = rankOf(card) * 2 - mine[suit] - Math.min(elsewhere[suit].length, 6) * 0.5 + random() * 0.5;
      if (score > bestScore) {
        bestScore = score;
        best = card;
      }
    }
    return best;
  }

  // Following suit. In the first round, and when playing last, nothing can be
  // picked up: shed the highest card.
  const played = new Set(state.trick.map((entry) => entry.p));
  const toCome = stillIn(state).filter((p) => p !== state.turn && !played.has(p)).length;
  if (state.round === 0 || toCome === 0) return highest(legal);

  // Otherwise stay under the highest card on the table if possible.
  const top = state.trick.find((entry) => entry.p === topOf(state.trick))!.card;
  const under = legal.filter((card) => rankOf(card) < rankOf(top));
  return highest(under.length > 0 ? under : legal);
}
