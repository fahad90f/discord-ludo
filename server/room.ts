/**
 * The rules of a room: the lobby, the running game (Ludo or the card game
 * Bhabhi), its turn clock and its bots. A room maps to one Discord Activity instance (everyone who opened the
 * activity in the same channel shares it).
 *
 * Everything here works on a plain RoomState that is stored as JSON, because
 * on a serverless host any server instance may handle the next message. This
 * file keeps no timers and talks to nothing: each function changes the state
 * it is given and returns the game events that resulted. The hub loads the
 * state, calls one of these, and saves it.
 */

import { randomInt } from 'node:crypto';
import {
  BHABHI_MAX_PLAYERS,
  BHABHI_MIN_PLAYERS,
  type BhabhiEvent,
  type BhabhiRules,
  type BhabhiState,
  DEFAULT_BHABHI_RULES,
  cardAnimationTime,
  chooseCard,
  createBhabhi,
  freshDeck,
  legalCards,
  playCard,
  readBhabhiRules,
  viewFor,
} from '../shared/bhabhi.js';
import { MAX_PLAYERS, MIN_PLAYERS, armsFor, seatsFor } from '../shared/board.js';
import { chooseMove } from '../shared/bot.js';
import { COLOR_IDS, type ClientMessage, type ColorId, GAME_KINDS, type GameKind, type RoomSnapshot } from '../shared/protocol.js';
import {
  DEFAULT_RULES,
  type GameEvent,
  type GameState,
  type Rules,
  applyMove,
  applyRoll,
  createGame,
  distinctMoves,
  readRules,
} from '../shared/rules.js';
import { animationTime } from '../shared/timing.js';
import { rollFor } from './luck.js';

/** Time a player has for each roll or move before it is played for them. */
export const TURN_MS = 20_000;
/** After this many timeouts in a row a player is switched to auto-play. */
const AUTO_AFTER_MISSES = 2;
const BOT_ROLL_MS = 650;
const BOT_MOVE_MS = 550;
/** A bot's pause before it plays a card. */
const BOT_CARD_MS = 650;
/** How long an abandoned game is kept so players can come back to it. */
export const ABANDONED_GAME_MS = 5 * 60_000;
/** How long an empty lobby is kept, so a dropped connection does not reset it. */
export const EMPTY_LOBBY_MS = 60_000;
/**
 * A connection no server has vouched for in this long is taken to be gone.
 * Servers vouch for theirs every HEARTBEAT_MS, so this allows two misses.
 */
export const STALE_MS = 70_000;
export const HEARTBEAT_MS = 25_000;
const MAX_MEMBERS = 40;

const BOT_NAMES = ['Pip', 'Dot', 'Ace', 'Juno', 'Miso', 'Rook', 'Nova', 'Bolt', 'Kiwi', 'Zed'];

/** What happened in a game of either kind. */
export type RoomEvent = GameEvent | BhabhiEvent;

/** A number in [0, 1) from the system's random source. */
const random = (): number => randomInt(0x40000000) / 0x40000000;

export interface Profile {
  id: string;
  name: string;
  avatar: string | null;
}

export interface MemberState extends Profile {
  color: ColorId;
  isBot: boolean;
  seated: boolean;
  auto: boolean;
  /** Turn timeouts in a row. */
  missed: number;
  /** Open connections: connection id -> when its server last vouched for it. */
  conns: Record<string, number>;
}

export interface RoomState {
  id: string;
  /** When this room was created. Tells a room apart from a later one with the same id. */
  born: number;
  /** Counts the changes players were told about; see RoomSnapshot.seq. */
  seq: number;
  hostId: string;
  /** The game picked in the lobby. Rooms saved before there were two lack these three. */
  kind?: GameKind;
  bhabhiRules?: BhabhiRules;
  /** The card game in progress, with every hand. Never sent to players as it is. */
  bhabhi?: BhabhiState | null;
  rules: Rules;
  /** The Ludo game in progress. */
  game: GameState | null;
  gameNo: number;
  botCount: number;
  members: MemberState[];
  /**
   * When the next automatic action is due: a bot's move, or the end of a
   * player's turn timer (`timeout`). null while nothing is waiting, which
   * includes the whole time nobody is connected.
   */
  due: { at: number; timeout: boolean } | null;
}

/** A connection held by one server, as it reports it when vouching. */
export interface Held {
  memberId: string;
  conn: string;
  born: number;
}

export function createRoom(id: string, now: number): RoomState {
  return {
    id,
    born: now,
    seq: 0,
    hostId: '',
    kind: 'ludo',
    bhabhiRules: { ...DEFAULT_BHABHI_RULES },
    bhabhi: null,
    rules: { ...DEFAULT_RULES },
    game: null,
    gameNo: 0,
    botCount: 0,
    members: [],
    due: null,
  };
}

// ----- membership -------------------------------------------------------------

/** Add a connection for this person. False if the room is full. */
export function join(room: RoomState, profile: Profile, conn: string, now: number): boolean {
  let member = find(room, profile.id);
  if (!member) {
    if (room.members.length >= MAX_MEMBERS) return false;
    member = {
      ...profile,
      color: freeColor(room) ?? COLOR_IDS[0],
      isBot: false,
      // Newcomers take a seat if one is free; otherwise they watch.
      seated: seated(room).length < limits(room).max,
      auto: false,
      missed: 0,
      conns: {},
    };
    room.members.push(member);
  } else {
    member.name = profile.name;
    member.avatar = profile.avatar;
  }
  attach(room, member, conn, now);
  return true;
}

function attach(room: RoomState, member: MemberState, conn: string, now: number): void {
  const wasAway = !online(member);
  member.conns[conn] = now;
  ensureHost(room);
  // The game is paused while nobody is connected, and an absent player's
  // turn is played for them: either way the turn clock starts afresh.
  if (table(room) && (!room.due || (wasAway && isCurrent(room, member.id)))) schedule(room, [], now);
}

export function leave(room: RoomState, memberId: string, conn: string, now: number): void {
  const member = find(room, memberId);
  if (!member || !(conn in member.conns)) return;
  delete member.conns[conn];
  if (!online(member)) departed(room, member, now);
}

/** A member's last connection is gone. */
function departed(room: RoomState, member: MemberState, now: number): void {
  // Players stay listed until the game is over so they can reconnect and so
  // the result screen can still name them. Everyone else just leaves.
  const inGame = table(room)?.players.includes(member.id) ?? false;
  if (!inGame) room.members = room.members.filter((m) => m !== member);

  if (!hasHuman(room)) {
    room.due = null;
    return;
  }
  ensureHost(room);
  if (isCurrent(room, member.id)) schedule(room, [], now);
}

/**
 * Drop connections whose server stopped vouching for them: it crashed, or was
 * shut down without a chance to say goodbye.
 */
export function prune(room: RoomState, now: number): void {
  for (const member of [...room.members]) {
    let dropped = false;
    for (const [conn, seen] of Object.entries(member.conns)) {
      if (now - seen > STALE_MS) {
        delete member.conns[conn];
        dropped = true;
      }
    }
    if (dropped && !online(member)) departed(room, member, now);
  }
}

/**
 * A server vouches for the connections it holds. Returns the ones that no
 * longer belong here (the room was lost, or their member is gone): those
 * clients have to join again.
 */
export function touch(room: RoomState, held: Held[], now: number): string[] {
  const orphans: string[] = [];
  for (const { memberId, conn, born } of held) {
    const member = born === room.born ? find(room, memberId) : undefined;
    if (!member) orphans.push(conn);
    else if (conn in member.conns) member.conns[conn] = now;
    else attach(room, member, conn, now);
  }
  return orphans;
}

// ----- messages ---------------------------------------------------------------

export function handle(room: RoomState, memberId: string, message: ClientMessage, now: number): RoomEvent[] {
  const member = find(room, memberId);
  if (!member) return [];
  const isHost = memberId === room.hostId;
  const inLobby = table(room) === null;

  switch (message.type) {
    case 'roll': {
      if (!room.game || room.game.phase !== 'roll' || !isCurrent(room, memberId)) return [];
      active(member);
      return roll(room, now);
    }
    case 'move': {
      const game = room.game;
      if (!game || game.phase !== 'move' || !isCurrent(room, memberId)) return [];
      if (!game.movable.includes(message.token)) return [];
      active(member);
      return advance(room, applyMove(game, message.token), now);
    }
    case 'play': {
      const game = room.bhabhi;
      if (!game || game.phase !== 'play' || !isCurrent(room, memberId)) return [];
      const events = playCard(game, message.card, random);
      if (events.length === 0) return [];
      active(member);
      return advance(room, events, now);
    }
    case 'resume': {
      if (!member.auto && member.missed === 0) return [];
      active(member);
      if (isCurrent(room, memberId)) schedule(room, [], now);
      return [];
    }
    case 'color': {
      if (!inLobby || !member.seated || !COLOR_IDS.includes(message.color)) return [];
      if (seated(room).some((m) => m !== member && m.color === message.color)) return [];
      member.color = message.color;
      return [];
    }
    case 'seat': {
      const want = message.seated === true;
      if (!inLobby || member.seated === want) return [];
      if (want) {
        if (seated(room).length >= limits(room).max) return [];
        const taken = seated(room).some((m) => m.color === member.color);
        if (taken) member.color = freeColor(room) ?? member.color;
      }
      member.seated = want;
      return [];
    }
    case 'rules': {
      if (!isHost || !inLobby) return [];
      const rules = readRules(message.rules);
      if (!rules) return [];
      room.rules = rules;
      return [];
    }
    case 'game': {
      if (!isHost || !inLobby || !GAME_KINDS.includes(message.kind)) return [];
      room.kind = message.kind;
      // Ludo seats fewer: whoever does not fit watches, and spare bots go.
      const spare = new Set(seated(room).slice(limits(room).max));
      for (const extra of spare) extra.seated = false;
      room.members = room.members.filter((m) => !(m.isBot && spare.has(m)));
      return [];
    }
    case 'bhabhiRules': {
      if (!isHost || !inLobby) return [];
      const rules = readBhabhiRules(message.rules);
      if (!rules) return [];
      room.bhabhiRules = rules;
      return [];
    }
    case 'addBot': {
      if (!isHost || !inLobby || seated(room).length >= limits(room).max) return [];
      const color = freeColor(room);
      if (!color) return [];
      const used = new Set(room.members.map((m) => m.name));
      const name = BOT_NAMES.find((n) => !used.has(n)) ?? `Bot ${room.botCount + 1}`;
      room.members.push({
        id: `bot:${++room.botCount}`,
        name,
        avatar: null,
        color,
        isBot: true,
        seated: true,
        auto: false,
        missed: 0,
        conns: {},
      });
      return [];
    }
    case 'removeBot': {
      const bot = find(room, message.id);
      if (!isHost || !inLobby || !bot?.isBot) return [];
      room.members = room.members.filter((m) => m !== bot);
      return [];
    }
    case 'start': {
      // From the lobby, or straight from the result screen for a rematch.
      const playing = table(room);
      if (!isHost || (playing && !playing.over)) return [];
      return start(room, now);
    }
    case 'lobby': {
      if (!isHost || inLobby) return [];
      room.due = null;
      room.game = null;
      room.bhabhi = null;
      dropDisconnected(room);
      return [];
    }
    default:
      return [];
  }
}

// ----- game flow --------------------------------------------------------------

function start(room: RoomState, now: number): RoomEvent[] {
  dropDisconnected(room);
  const players = seated(room);
  const { min, max } = limits(room);
  if (players.length < min || players.length > max) return [];

  for (const member of players) active(member);
  room.gameNo++;
  room.game = null;
  room.bhabhi = null;

  if (kindOf(room) === 'bhabhi') {
    // Shuffle, then deal the whole pack starting at a random seat.
    const deck = freshDeck();
    for (let i = deck.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    const { state, events } = createBhabhi(
      players.map((m) => ({ id: m.id, color: m.color })),
      readBhabhiRules(room.bhabhiRules) ?? DEFAULT_BHABHI_RULES,
      deck,
      randomInt(players.length),
    );
    room.bhabhi = state;
    return advance(room, events, now);
  }

  const seats = seatsFor(players.length);
  room.game = createGame(
    players.map((m, i) => ({ id: m.id, seat: seats[i], color: m.color })),
    armsFor(players.length),
    readRules(room.rules) ?? DEFAULT_RULES,
    randomInt(players.length),
  );
  return advance(room, [{ t: 'turn', p: room.game.turn } satisfies GameEvent], now);
}

function roll(room: RoomState, now: number): GameEvent[] {
  const game = room.game;
  if (!game) return [];
  const events = applyRoll(game, rollFor(game));
  // With only one possible move there is nothing to choose: play it.
  if (game.phase === 'move' && distinctMoves(game).length === 1) {
    events.push(...applyMove(game, game.movable[0]));
  }
  return advance(room, events, now);
}

/** Play the current action for a bot, an absent player or a timed-out one. */
function autoAct(room: RoomState, now: number): RoomEvent[] {
  const cards = room.bhabhi;
  if (cards) {
    if (cards.phase === 'over') return [];
    return advance(room, playCard(cards, chooseCard(cards, random), random), now);
  }
  const game = room.game;
  if (!game || game.phase === 'over') return [];
  if (game.phase === 'roll') return roll(room, now);
  return advance(room, applyMove(game, chooseMove(game)), now);
}

/**
 * Carry out whatever is due: a bot's action, or a turn that ran out of time.
 * Does nothing when called early, so several servers can safely race to it.
 */
export function tick(room: RoomState, now: number): RoomEvent[] {
  const due = room.due;
  if (!due || now < due.at) return [];
  const playing = table(room);
  if (!playing || playing.over) {
    room.due = null;
    return [];
  }
  if (due.timeout) {
    const member = find(room, playing.current);
    if (member && !member.isBot) {
      member.missed++;
      if (member.missed >= AUTO_AFTER_MISSES) member.auto = true;
    }
  }
  return autoAct(room, now);
}

/** The game moved on: restart the turn clock. */
function advance<E extends RoomEvent>(room: RoomState, events: E[], now: number): E[] {
  schedule(room, events, now);
  return events;
}

function schedule(room: RoomState, events: RoomEvent[], now: number): void {
  room.due = null;
  const playing = table(room);
  if (!playing || playing.over || !hasHuman(room)) return;

  // Clients are still animating `events`; nothing should happen before that.
  const cards = room.bhabhi;
  const wait = cards ? cardAnimationTime(events as BhabhiEvent[]) : animationTime(events as GameEvent[]);
  const member = find(room, playing.current);
  // A single playable card leaves nothing to decide: it is played for them.
  const forced = !!cards && legalCards(cards).length === 1;
  const automated = !member || member.isBot || !online(member) || member.auto || forced;
  const pause = cards ? BOT_CARD_MS : room.game?.phase === 'roll' ? BOT_ROLL_MS : BOT_MOVE_MS;

  room.due = automated ? { at: now + wait + pause, timeout: false } : { at: now + wait + TURN_MS, timeout: true };
}

// ----- helpers ----------------------------------------------------------------

function find(room: RoomState, id: string): MemberState | undefined {
  return room.members.find((m) => m.id === id);
}

function online(member: MemberState): boolean {
  for (const _ in member.conns) return true;
  return false;
}

function active(member: MemberState): void {
  member.auto = false;
  member.missed = 0;
}

function isCurrent(room: RoomState, memberId: string): boolean {
  const playing = table(room);
  return !!playing && !playing.over && playing.current === memberId;
}

const kindOf = (room: RoomState): GameKind => (room.kind === 'bhabhi' ? 'bhabhi' : 'ludo');

/** How many players the game picked in the lobby takes. */
function limits(room: RoomState): { min: number; max: number } {
  return kindOf(room) === 'bhabhi'
    ? { min: BHABHI_MIN_PLAYERS, max: BHABHI_MAX_PLAYERS }
    : { min: MIN_PLAYERS, max: MAX_PLAYERS };
}

/** The game in progress, whichever kind it is: who plays, whose turn, whether it has ended. */
function table(room: RoomState): { over: boolean; current: string; players: string[] } | null {
  const game = room.bhabhi ?? room.game;
  if (!game) return null;
  return {
    over: game.phase === 'over',
    current: game.players[game.turn].id,
    players: game.players.map((player) => player.id),
  };
}

function seated(room: RoomState): MemberState[] {
  return room.members.filter((m) => m.seated);
}

function freeColor(room: RoomState): ColorId | null {
  const taken = new Set(seated(room).map((m) => m.color));
  return COLOR_IDS.find((c) => !taken.has(c)) ?? null;
}

function hasHuman(room: RoomState): boolean {
  return room.members.some(online);
}

/** The host is always someone who is actually here. */
function ensureHost(room: RoomState): void {
  const host = find(room, room.hostId);
  if (host && online(host)) return;
  const next = room.members.find(online);
  if (next) room.hostId = next.id;
}

function dropDisconnected(room: RoomState): void {
  room.members = room.members.filter((m) => m.isBot || online(m));
}

// ----- what the outside sees --------------------------------------------------

/**
 * The room as `viewer` may see it. In a card game that means their own hand
 * and nobody else's; leave the viewer out for someone who is only watching.
 */
export function snapshot(room: RoomState, now: number, viewer: string | null = null): RoomSnapshot {
  return {
    id: room.id,
    seq: room.seq,
    hostId: room.hostId,
    members: room.members.map((m) => ({
      id: m.id,
      name: m.name,
      avatar: m.avatar,
      color: m.color,
      isBot: m.isBot,
      connected: m.isBot || online(m),
      seated: m.seated,
      auto: m.auto,
    })),
    kind: kindOf(room),
    maxPlayers: limits(room).max,
    // A room saved by an older version lacks the newer settings.
    rules: readRules(room.rules) ?? DEFAULT_RULES,
    bhabhiRules: readBhabhiRules(room.bhabhiRules) ?? DEFAULT_BHABHI_RULES,
    game: room.game,
    bhabhi: room.bhabhi ? viewFor(room.bhabhi, viewer) : null,
    gameNo: room.gameNo,
    turnTimeLeft: room.due?.timeout ? Math.max(0, room.due.at - now) : null,
    turnTime: TURN_MS,
  };
}

/**
 * Everything players and other servers act on, as a string. When it differs
 * before and after a change, the change has to be announced; when only
 * bookkeeping moved (a heartbeat, a second connection of someone already
 * here), it does not.
 */
export function view(room: RoomState): string {
  return JSON.stringify({
    ...room,
    seq: 0,
    members: room.members.map((m) => ({ ...m, conns: online(m) })),
  });
}

/** How long to keep the room if nothing more is written; 0 once it is empty. */
export function lifetime(room: RoomState): number {
  if (room.members.length === 0) return 0;
  if (hasHuman(room)) return ABANDONED_GAME_MS;
  const playing = table(room);
  return playing && !playing.over ? ABANDONED_GAME_MS : EMPTY_LOBBY_MS;
}
