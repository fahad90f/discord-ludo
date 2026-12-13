/**
 * Client state, and the queue that turns server events into animation.
 *
 * The server sends the new game state together with the list of events that
 * led to it. The state shown on screen (`game`) lags behind the latest state
 * from the server (`room.game`) while those events are played one by one.
 *
 * The card game has a queue of its own, in cards/queue.ts, which works the
 * same way on `table` and `room.bhabhi`.
 */

import { useSyncExternalStore } from 'react';
import type { BhabhiView } from '../../../shared/bhabhi';
import { LAP, YARD, homeStep, lastTrackStep } from '../../../shared/board';
import type { RoomSnapshot, ServerMessage } from '../../../shared/protocol';
import type { GameEvent, GameState } from '../../../shared/rules';
import { TIMING } from '../../../shared/timing';
import { receiveCards, resetCards, settleCards } from '../cards/queue';
import { graphics } from './graphics';
import { hushKillSound, playKillSound, warmKillSounds } from './killSounds';
import { sfx } from './sound';

export interface Effect {
  id: number;
  kind: 'capture' | 'home';
  seat: number;
  step: number;
  color: string;
}

export interface Toast {
  id: number;
  text: string;
  /** Colour id of the player it is about. */
  color: string | null;
}

export interface AppState {
  status: 'boot' | 'connecting' | 'online' | 'offline' | 'error';
  error: string | null;
  meId: string | null;
  /** Latest state from the server: members, rules, host. */
  room: RoomSnapshot | null;
  /** The game as currently shown, possibly mid-animation. */
  game: GameState | null;
  /** Which game of this room `game` is; changes on every new game. */
  gameNo: number;
  /** The card game as currently shown; null in the lobby and during Ludo. */
  table: BhabhiView | null;
  /** Which game of this room `table` is. */
  tableNo: number;
  /** The cards on the table are on their way to the pile, or to a player's hand. */
  sweep: { kind: 'clear' | 'pickup'; to: number } | null;
  /** The player whose thulla has just stopped the round. */
  thullaBy: number | null;
  animating: boolean;
  /** Id of the token that is walking right now. */
  moving: string | null;
  /** That token is jumping out of its yard rather than walking. */
  leaping: boolean;
  /** Captured tokens on their way back to the yard. */
  flying: string[];
  /** A roll or move was sent and the server has not answered yet. */
  pending: boolean;
  /** Token ids in drawing order; the last one is on top. */
  order: string[];
  /** Duration of each token's current glide, in ms. */
  glide: Record<string, number>;
  dice: { value: number | null; rolls: number };
  /** Local time at which the current player's turn timer runs out. */
  deadline: number | null;
  effects: Effect[];
  toasts: Toast[];
  /** Bumped whenever confetti should fly. */
  celebrations: number;
  muted: boolean;
  /** Which board is drawn: the 3D scene or the flat one. */
  view: BoardView;
}

export type BoardView = '3d' | '2d';

function readMuted(): boolean {
  try {
    return localStorage.getItem('ludo.muted') === '1';
  } catch {
    return false;
  }
}

/** The player's own choice if they made one; otherwise 3D wherever it runs well. */
function readView(): BoardView {
  try {
    const stored = localStorage.getItem('ludo.view');
    if (stored === '3d' || stored === '2d') return graphics() === 'none' ? '2d' : stored;
  } catch {
    // Fall through to the default.
  }
  return graphics() === 'fast' ? '3d' : '2d';
}

let state: AppState = {
  status: 'boot',
  error: null,
  meId: null,
  room: null,
  game: null,
  gameNo: -1,
  table: null,
  tableNo: -1,
  sweep: null,
  thullaBy: null,
  animating: false,
  moving: null,
  leaping: false,
  flying: [],
  pending: false,
  order: [],
  glide: {},
  dice: { value: null, rolls: 0 },
  deadline: null,
  effects: [],
  toasts: [],
  celebrations: 0,
  muted: readMuted(),
  view: readView(),
};

const listeners = new Set<() => void>();

export const getState = (): AppState => state;

export function setState(patch: Partial<AppState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Subscribe a component to one field (or derived primitive) of the state. */
export function useApp<T>(selector: (s: AppState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}

export function toggleMuted(): void {
  const muted = !state.muted;
  setState({ muted });
  if (muted) hushKillSound();
  try {
    localStorage.setItem('ludo.muted', muted ? '1' : '0');
  } catch {
    // Storage can be unavailable inside the Discord iframe; the toggle still works.
  }
}

/** Switch boards because the player asked to. */
export function toggleView(): void {
  const view: BoardView = state.view === '3d' ? '2d' : '3d';
  setState({ view });
  try {
    localStorage.setItem('ludo.view', view);
  } catch {
    // As above.
  }
}

/** The 3D board could not run here: fall back to the flat one for this visit. */
export function leave3d(reason: 'unsupported' | 'slow' | 'lost'): void {
  if (state.view !== '3d') return;
  setState({ view: '2d' });
  if (reason === 'slow') toast('3D was running slowly here, so the flat board is on', null, 4200);
}

export const tokenId = (p: number, token: number): string => `${p}:${token}`;

let pendingTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Lock the controls after sending a roll or a move, until the server answers.
 * If no answer comes (the request crossed with a turn timeout, say) the lock
 * lifts by itself so the player is never stuck.
 */
export function markPending(): void {
  setState({ pending: true });
  clearTimeout(pendingTimer);
  pendingTimer = setTimeout(() => setState({ pending: false }), 2500);
}

// ----- toasts and effects -----------------------------------------------------

let nextId = 1;

export function toast(text: string, color: string | null = null, life = 1900): void {
  const id = nextId++;
  setState({ toasts: [...state.toasts.slice(-2), { id, text, color }] });
  setTimeout(() => setState({ toasts: state.toasts.filter((t) => t.id !== id) }), life);
}

function effect(kind: Effect['kind'], seat: number, step: number, color: string): void {
  const id = nextId++;
  setState({ effects: [...state.effects, { id, kind, seat, step, color }] });
  setTimeout(() => setState({ effects: state.effects.filter((e) => e.id !== id) }), 900);
}

// ----- the animation queue ----------------------------------------------------

interface Batch {
  room: RoomSnapshot;
  events: GameEvent[];
  receivedAt: number;
}

const queue: Batch[] = [];
let draining = false;
/** Bumped on every full reset so a running drain loop knows to stop. */
let generation = 0;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

const reducedMotion =
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function initialOrder(game: GameState | null): string[] {
  if (!game) return [];
  return game.players.flatMap((player, p) => player.tokens.map((_, t) => tokenId(p, t)));
}

function deadlineOf(room: RoomSnapshot, receivedAt: number): number | null {
  return room.turnTimeLeft === null ? null : receivedAt + room.turnTimeLeft;
}

/**
 * Show a server state as it is, without animating. `room` itself is not
 * touched here: the latest one was stored the moment it arrived.
 */
function settle(batch: Batch): void {
  const game = batch.room.game;
  const fresh = batch.room.gameNo !== state.gameNo;
  setState({
    game,
    gameNo: batch.room.gameNo,
    animating: false,
    moving: null,
    leaping: false,
    flying: [],
    order: fresh || state.order.length === 0 ? initialOrder(game) : state.order,
    glide: fresh ? {} : state.glide,
    dice: { value: game?.die ?? null, rolls: fresh || !game ? 0 : state.dice.rolls },
    deadline: deadlineOf(batch.room, batch.receivedAt),
  });
}

function reset(): void {
  generation++;
  queue.length = 0;
  draining = false;
}

export function receive(message: ServerMessage): void {
  const batch: Batch = {
    room: (message as { room: RoomSnapshot }).room,
    events: message.type === 'state' ? message.events : [],
    receivedAt: Date.now(),
  };
  if (message.type === 'welcome') {
    reset();
    resetCards();
    setState({
      meId: message.you,
      status: 'online',
      error: null,
      room: message.room,
      pending: false,
      gameNo: -1,
      tableNo: -1,
      effects: [],
      toasts: [],
    });
    settle(batch);
    settleCards(message.room, batch.receivedAt);
    return;
  }
  if (message.type === 'state') {
    // Lobby details update at once; the game itself waits for its animation.
    setState({ room: message.room, pending: false });
    if (message.room.bhabhi) {
      // A card game: the board is put away and the cards have their own queue.
      if (state.game) {
        reset();
        setState({ game: null, animating: false, moving: null, flying: [] });
      }
      receiveCards(message.room, message.cards ?? [], batch.receivedAt);
      return;
    }
    if (state.table) {
      resetCards();
      settleCards(message.room, batch.receivedAt);
    }
    if (message.room.game === null) {
      // Back in the lobby: drop whatever was still playing.
      reset();
      settle(batch);
      return;
    }
    queue.push(batch);
    if (!draining) void drain();
  }
}

async function drain(): Promise<void> {
  draining = true;
  const mine = generation;
  while (queue.length > 0) {
    const batch = queue.shift()!;
    const fresh = batch.room.gameNo !== state.gameNo;
    // Catch up instantly when the tab was in the background or we fell behind.
    const skip = document.hidden || queue.length > 2 || state.game === null;
    if (fresh) {
      // A new game: lay the board out first, then announce who starts.
      settle(batch);
      const first = batch.events.find((e) => e.t === 'turn');
      if (first) toast(`${nameOf(first.p)} ${nameOf(first.p) === 'You' ? 'go' : 'goes'} first`, colorOf(first.p), 2400);
      sfx.turn();
      warmKillSounds();
      continue;
    }
    if (batch.events.length > 0 && !skip) {
      setState({ animating: true });
      for (const event of batch.events) {
        await play(event);
        if (generation !== mine) return;
      }
    } else if (batch.events.some((e) => e.t === 'finish')) {
      setState({ celebrations: state.celebrations + 1 });
    }
    settle(batch);
  }
  draining = false;
}

function nameOf(p: number): string {
  const id = state.game?.players[p]?.id;
  if (id && id === state.meId) return 'You';
  return state.room?.members.find((m) => m.id === id)?.name ?? 'Player';
}

const colorOf = (p: number): string | null => state.game?.players[p]?.color ?? null;

function setToken(p: number, token: number, step: number, glideMs: number): void {
  const game = state.game;
  if (!game) return;
  const players = game.players.map((player, i) =>
    i === p ? { ...player, tokens: player.tokens.map((s, t) => (t === token ? step : s)) } : player,
  );
  setState({
    game: { ...game, players },
    glide: { ...state.glide, [tokenId(p, token)]: glideMs },
  });
}

function raise(id: string): void {
  setState({ order: [...state.order.filter((other) => other !== id), id] });
}

const ORDINAL = ['', '1st', '2nd', '3rd', '4th', '5th', '6th'];

/**
 * Which joke to play for a capture: a number made from the capture itself, so
 * every player hears the same one.
 */
function jokeFor(event: Extract<GameEvent, { t: 'move' }>): number {
  const victim = event.captures[0];
  let hash = 2166136261;
  for (const n of [state.gameNo, event.p, event.token, event.from, event.to, victim.p, victim.token, victim.from]) {
    hash = Math.imul(hash ^ (n + 0x9e3779b9), 16777619);
  }
  return (hash >>> 0) % 1009;
}

async function play(event: GameEvent): Promise<void> {
  const game = state.game;
  if (!game) return;
  const speed = reducedMotion ? 0.5 : 1;
  const isMe = (p: number) => game.players[p]?.id === state.meId;

  switch (event.t) {
    case 'roll': {
      setState({ dice: { value: event.value, rolls: state.dice.rolls + 1 } });
      sfx.roll();
      await sleep(TIMING.roll);
      return;
    }

    case 'move': {
      const id = tokenId(event.p, event.token);
      const seat = game.players[event.p].seat;
      // Bring the token to the top a frame before it starts, so re-ordering
      // the element does not interrupt its first glide.
      raise(id);
      setState({ moving: id, leaping: event.from === YARD });
      await nextFrame();

      if (event.from === YARD) {
        sfx.leave();
        setToken(event.p, event.token, event.to, TIMING.leave * speed);
        await sleep(TIMING.leave);
      } else {
        // Normally one square after another; a token kept out of its home
        // column brings its own list, over the corner and round again.
        const path = event.lap ?? Array.from({ length: event.to - event.from }, (_, i) => event.from + 1 + i);
        if (event.lap && event.from !== LAP) {
          toast(`No kill yet: ${nameOf(event.p)} ${isMe(event.p) ? 'go' : 'goes'} round again`, colorOf(event.p), 2600);
        }
        for (let i = 0; i < path.length; i++) {
          setToken(event.p, event.token, path[i], TIMING.step * speed);
          sfx.step(i + 1);
          await sleep(TIMING.step);
        }
      }
      setState({ moving: null });

      if (event.captures.length > 0) {
        effect('capture', seat, event.to, colorOf(event.p) ?? '');
        sfx.capture();
        const said = playKillSound(jokeFor(event));
        const victims = event.captures.map((capture) => tokenId(capture.p, capture.token));
        victims.forEach(raise);
        await nextFrame();
        setState({ flying: victims });
        for (const capture of event.captures) {
          setToken(capture.p, capture.token, YARD, TIMING.capture * speed);
        }
        const victim = event.captures[0].p;
        toast(`${nameOf(event.p)} captured ${nameOf(victim) === 'You' ? 'you' : nameOf(victim)}`, colorOf(event.p));
        if (said) toast(`\u201c${said}\u201d`, colorOf(event.p), 2800);
        await sleep(TIMING.capture);
        setState({ flying: [] });
      }

      if (event.to === homeStep(game.arms)) {
        effect('home', seat, event.to, colorOf(event.p) ?? '');
        sfx.home();
      }
      await sleep(TIMING.land);
      return;
    }

    case 'unlock': {
      // The board in front of the player lags the server's: open their way home now.
      const current = state.game;
      if (current) {
        const players = current.players.map((player, p) => (p === event.p ? { ...player, kills: Math.max(1, player.kills ?? 0) } : player));
        setState({ game: { ...current, players } });
      }
      toast(`${nameOf(event.p)} can go home now`, colorOf(event.p), 2200);
      effect('home', game.players[event.p].seat, lastTrackStep(game.arms) + 1, colorOf(event.p) ?? '');
      sfx.unlock();
      await sleep(TIMING.unlock);
      return;
    }

    case 'nomove': {
      toast(`${nameOf(event.p)} ${isMe(event.p) ? 'have' : 'has'} no move`, colorOf(event.p), TIMING.notice + 400);
      await sleep(TIMING.notice);
      return;
    }

    case 'sixes': {
      // Older servers do not send the list.
      const undone = event.undone ?? [];
      const loses = nameOf(event.p) === 'You' ? 'you lose' : `${nameOf(event.p)} loses`;
      const taken = undone.length > 0 ? ' and both sixes are taken back' : '';
      toast(`Three sixes — ${loses} the turn${taken}`, colorOf(event.p), TIMING.notice + (undone.length > 0 ? TIMING.undo : 0) + 600);
      sfx.lose();
      if (undone.length === 0) {
        await sleep(TIMING.notice);
        return;
      }
      await sleep(TIMING.notice * 0.4);
      // Everything the two sixes moved, captured tokens included, goes back.
      const ids = undone.map((entry) => tokenId(entry.p, entry.token));
      ids.forEach(raise);
      await nextFrame();
      setState({ flying: ids });
      for (const entry of undone) setToken(entry.p, entry.token, entry.to, TIMING.undo * speed);
      await sleep(TIMING.undo);
      setState({ flying: [] });
      await sleep(TIMING.notice * 0.6);
      return;
    }

    case 'bonus': {
      // A capture has just been announced; a second notice would only repeat it.
      if (event.reason !== 'capture') {
        const why = event.reason === 'six' ? 'Six!' : 'Home!';
        toast(`${why} ${nameOf(event.p)} ${isMe(event.p) ? 'roll' : 'rolls'} again`, colorOf(event.p), 1400);
      }
      await sleep(TIMING.bonus);
      return;
    }

    case 'turn': {
      const current = state.game;
      if (current) setState({ game: { ...current, turn: event.p, phase: 'roll', movable: [] } });
      if (isMe(event.p)) sfx.turn();
      await sleep(TIMING.turn);
      return;
    }

    case 'finish': {
      toast(`${nameOf(event.p)} finished ${ORDINAL[event.place] ?? ''}`, colorOf(event.p), 2600);
      setState({ celebrations: state.celebrations + 1 });
      sfx.win();
      await sleep(TIMING.finish);
      return;
    }

    case 'over':
      return;
  }
}
