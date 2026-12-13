/**
 * Plays the card game's events one after another, the way lib/store.ts does
 * for Ludo: the table on screen (`table`) lags behind the server's
 * (`room.bhabhi`) while each card is seen to land, be swept away or picked up.
 *
 * The durations come from shared/bhabhi.ts, where the server reads them too,
 * so a bot never plays before the previous card has landed.
 */

import {
  ACE_OF_SPADES,
  type BhabhiEvent,
  type BhabhiSeat,
  type BhabhiView,
  CARD_TIMING,
} from '../../../shared/bhabhi';
import type { RoomSnapshot } from '../../../shared/protocol';
import { playKillSound, warmKillSounds } from '../lib/killSounds';
import { sfx } from '../lib/sound';
import { getState, setState, toast } from '../lib/store';

interface Batch {
  room: RoomSnapshot;
  events: BhabhiEvent[];
  receivedAt: number;
}

const queue: Batch[] = [];
let draining = false;
/** Bumped on every reset so a running drain loop knows to stop. */
let generation = 0;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function resetCards(): void {
  generation++;
  queue.length = 0;
  draining = false;
}

/** Show the server's table as it is, without animating. */
export function settleCards(room: RoomSnapshot, receivedAt: number): void {
  setState({
    table: room.bhabhi,
    tableNo: room.gameNo,
    animating: false,
    sweep: null,
    thullaBy: null,
    deadline: room.turnTimeLeft === null ? null : receivedAt + room.turnTimeLeft,
  });
}

export function receiveCards(room: RoomSnapshot, events: BhabhiEvent[], receivedAt: number): void {
  queue.push({ room, events, receivedAt });
  if (!draining) void drain();
}

async function drain(): Promise<void> {
  draining = true;
  const mine = generation;
  while (queue.length > 0) {
    const batch = queue.shift()!;
    const view = batch.room.bhabhi;
    const fresh = batch.room.gameNo !== getState().tableNo || getState().table === null;
    // Catch up instantly when the tab was in the background or we fell behind.
    const skip = document.hidden || queue.length > 2 || !view || batch.events.length === 0;
    if (!skip) {
      const deal = batch.events.find((event) => event.t === 'deal');
      if (fresh && !deal) {
        settleCards(batch.room, batch.receivedAt);
        continue;
      }
      // A new game arrives with the ace of spades already led: put it back
      // in its holder's hand so it can be seen to be played.
      if (deal) setState({ table: beforeLead(view, deal.first), tableNo: batch.room.gameNo, sweep: null, thullaBy: null });
      setState({ animating: true });
      for (const event of batch.events) {
        await play(event);
        if (generation !== mine) return;
      }
    }
    settleCards(batch.room, batch.receivedAt);
  }
  draining = false;
}

function beforeLead(view: BhabhiView, first: number): BhabhiView {
  return {
    ...view,
    trick: [],
    turn: first,
    players: view.players.map((seat, p) =>
      p === first
        ? { ...seat, count: seat.count + 1, hand: seat.hand ? [...seat.hand, ACE_OF_SPADES].sort((a, b) => a - b) : null }
        : seat,
    ),
  };
}

// ----- helpers ----------------------------------------------------------------

function nameOf(p: number): string {
  const state = getState();
  const id = state.table?.players[p]?.id;
  if (id && id === state.meId) return 'You';
  return state.room?.members.find((m) => m.id === id)?.name ?? 'Player';
}

const colorOf = (p: number): string | null => getState().table?.players[p]?.color ?? null;
const isMe = (p: number): boolean => {
  const state = getState();
  return !!state.meId && state.table?.players[p]?.id === state.meId;
};

/** Change the table on screen. */
function change(update: (table: BhabhiView) => BhabhiView): void {
  const table = getState().table;
  if (table) setState({ table: update(table) });
}

const withSeat = (table: BhabhiView, p: number, update: (seat: BhabhiSeat) => BhabhiSeat): BhabhiSeat[] =>
  table.players.map((seat, i) => (i === p ? update(seat) : seat));

/** Which joke a thulla gets: worked out from the thulla, so everyone hears the same one. */
function jokeFor(event: Extract<BhabhiEvent, { t: 'play' }>): number {
  let hash = 2166136261;
  for (const n of [getState().tableNo, getState().table?.round ?? 0, event.p, event.card]) {
    hash = Math.imul(hash ^ (n + 0x9e3779b9), 16777619);
  }
  return (hash >>> 0) % 1009;
}

/** Lines about Ludo tokens make no sense at a card table. */
const NOT_FOR_CARDS = /goti/i;

// ----- the events -------------------------------------------------------------

async function play(event: BhabhiEvent): Promise<void> {
  const table = getState().table;
  if (!table) return;

  switch (event.t) {
    case 'deal': {
      const holder = nameOf(event.first);
      toast(`${holder} ${holder === 'You' ? 'have' : 'has'} the ace of spades`, colorOf(event.first), 2400);
      sfx.deal();
      warmKillSounds();
      await sleep(CARD_TIMING.deal);
      return;
    }

    case 'play': {
      change((t) => ({
        ...t,
        trick: [...t.trick, { p: event.p, card: event.card }],
        players: withSeat(t, event.p, (seat) => ({
          ...seat,
          count: Math.max(0, seat.count - 1),
          hand: seat.hand ? seat.hand.filter((card) => card !== event.card) : null,
        })),
      }));
      sfx.card();
      await sleep(CARD_TIMING.play);
      if (event.thulla) {
        // The table shows who threw it; the only words are the joke's.
        setState({ thullaBy: event.p });
        sfx.thulla();
        const said = playKillSound(jokeFor(event), NOT_FOR_CARDS);
        if (said) toast(`“${said}”`, colorOf(event.p), 2800);
        await sleep(CARD_TIMING.thulla);
      }
      return;
    }

    case 'clear': {
      setState({ sweep: { kind: 'clear', to: event.top } });
      sfx.sweep();
      await sleep(CARD_TIMING.clear);
      change((t) => ({ ...t, trick: [], waste: t.waste + event.count, round: t.round + 1 }));
      setState({ sweep: null });
      return;
    }

    case 'pickup': {
      const count = event.cards.length;
      toast(`${nameOf(event.p)} ${isMe(event.p) ? 'pick' : 'picks'} up ${count} cards`, colorOf(event.p), 2400);
      setState({ sweep: { kind: 'pickup', to: event.p } });
      if (isMe(event.p)) sfx.lose();
      await sleep(CARD_TIMING.pickup);
      change((t) => ({
        ...t,
        trick: [],
        round: t.round + 1,
        players: withSeat(t, event.p, (seat) => ({
          ...seat,
          count: seat.count + count,
          hand: seat.hand ? [...seat.hand, ...event.cards].sort((a, b) => a - b) : null,
        })),
      }));
      setState({ sweep: null, thullaBy: null });
      return;
    }

    case 'draw': {
      const who = nameOf(event.p);
      toast(`${who} ${who === 'You' ? 'are' : 'is'} out of cards but must lead: one from the pile`, colorOf(event.p), 2600);
      change((t) => ({
        ...t,
        waste: Math.max(0, t.waste - 1),
        players: withSeat(t, event.p, (seat) => ({ ...seat, count: seat.count + 1, hand: seat.hand ? [event.card] : null })),
      }));
      sfx.card();
      await sleep(CARD_TIMING.draw);
      return;
    }

    case 'away': {
      change((t) => ({ ...t, players: withSeat(t, event.p, (seat) => ({ ...seat, place: event.place })) }));
      toast(`${nameOf(event.p)} got away`, colorOf(event.p), 2200);
      sfx.home();
      if (isMe(event.p)) setState({ celebrations: getState().celebrations + 1 });
      await sleep(CARD_TIMING.away);
      return;
    }

    case 'turn': {
      change((t) => ({ ...t, turn: event.p }));
      if (isMe(event.p)) sfx.turn();
      await sleep(CARD_TIMING.turn);
      return;
    }

    case 'over': {
      const who = nameOf(event.bhabhi);
      toast(`${who} ${who === 'You' ? 'are' : 'is'} the Bhabhi!`, colorOf(event.bhabhi), 3200);
      if (isMe(event.bhabhi)) sfx.lose();
      else sfx.win();
      await sleep(CARD_TIMING.over);
      return;
    }
  }
}
