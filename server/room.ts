/**
 * One game room: the lobby, the running game, its turn timer and its bots.
 * A room maps to one Discord Activity instance (everyone who opened the
 * activity in the same channel shares it).
 */

import { randomInt } from 'node:crypto';
import type { WebSocket } from 'ws';
import { MAX_PLAYERS, MIN_PLAYERS, armsFor, seatsFor } from '../shared/board';
import { chooseMove } from '../shared/bot';
import {
  COLOR_IDS,
  type ClientMessage,
  type ColorId,
  type Member,
  type RoomSnapshot,
  type ServerMessage,
} from '../shared/protocol';
import {
  DEFAULT_RULES,
  type GameEvent,
  type GameState,
  type Rules,
  applyMove,
  applyRoll,
  createGame,
  distinctMoves,
} from '../shared/rules';
import { animationTime } from '../shared/timing';

/** Time a player has for each roll or move before it is played for them. */
const TURN_MS = 20_000;
/** After this many timeouts in a row a player is switched to auto-play. */
const AUTO_AFTER_MISSES = 2;
const BOT_ROLL_MS = 650;
const BOT_MOVE_MS = 550;
/** How long an abandoned game is kept so players can come back to it. */
const ABANDONED_GAME_MS = 5 * 60_000;
const MAX_MEMBERS = 40;

const BOT_NAMES = ['Pip', 'Dot', 'Ace', 'Juno', 'Miso', 'Rook'];

export interface Profile {
  id: string;
  name: string;
  avatar: string | null;
}

interface MemberState extends Profile {
  color: ColorId;
  isBot: boolean;
  seated: boolean;
  auto: boolean;
  /** Turn timeouts in a row. */
  missed: number;
  sockets: Set<WebSocket>;
}

export function send(ws: WebSocket, message: ServerMessage): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
}

export class Room {
  private readonly members = new Map<string, MemberState>();
  private hostId = '';
  private rules: Rules = { ...DEFAULT_RULES };
  private game: GameState | null = null;
  private gameNo = 0;
  private turnTimer: NodeJS.Timeout | null = null;
  private turnDeadline: number | null = null;
  private closeTimer: NodeJS.Timeout | null = null;
  private botCount = 0;

  constructor(
    readonly id: string,
    private readonly onEmpty: () => void,
  ) {}

  // ----- membership ---------------------------------------------------------

  join(profile: Profile, ws: WebSocket): boolean {
    let member = this.members.get(profile.id);
    if (!member) {
      if (this.members.size >= MAX_MEMBERS) return false;
      member = {
        ...profile,
        color: this.freeColor() ?? COLOR_IDS[0],
        isBot: false,
        // Newcomers take a seat if one is free; otherwise they watch.
        seated: this.seated().length < MAX_PLAYERS,
        auto: false,
        missed: 0,
        sockets: new Set(),
      };
      this.members.set(profile.id, member);
    } else {
      member.name = profile.name;
      member.avatar = profile.avatar;
    }
    const wasAway = member.sockets.size === 0;
    member.sockets.add(ws);

    if (this.closeTimer) {
      clearTimeout(this.closeTimer);
      this.closeTimer = null;
    }
    this.ensureHost();
    // The game is paused while nobody is connected, and an absent player's
    // turn is played for them: either way the turn clock starts afresh.
    if (this.game && (!this.turnTimer || (wasAway && this.isCurrent(member.id)))) this.schedule([]);

    send(ws, { type: 'welcome', you: member.id, room: this.snapshot() });
    this.broadcast([], ws);
    return true;
  }

  leave(memberId: string, ws: WebSocket): void {
    const member = this.members.get(memberId);
    if (!member) return;
    member.sockets.delete(ws);
    if (member.sockets.size > 0) return;

    // Players stay listed until the game is over so they can reconnect and so
    // the result screen can still name them. Everyone else just leaves.
    const inGame = this.game?.players.some((p) => p.id === memberId) ?? false;
    if (!inGame) this.members.delete(memberId);

    if (!this.hasConnectedHuman()) {
      this.clearTurnTimer();
      const wait = this.game && this.game.phase !== 'over' ? ABANDONED_GAME_MS : 0;
      this.closeTimer = setTimeout(() => this.onEmpty(), wait);
      return;
    }

    this.ensureHost();
    if (this.isCurrent(memberId)) this.schedule([]);
    this.broadcast();
  }

  dispose(): void {
    this.clearTurnTimer();
    if (this.closeTimer) clearTimeout(this.closeTimer);
  }

  // ----- messages -----------------------------------------------------------

  handle(memberId: string, message: ClientMessage): void {
    const member = this.members.get(memberId);
    if (!member) return;
    const isHost = memberId === this.hostId;
    const inLobby = this.game === null;

    switch (message.type) {
      case 'roll': {
        if (!this.game || this.game.phase !== 'roll' || !this.isCurrent(memberId)) return;
        this.active(member);
        this.roll();
        return;
      }
      case 'move': {
        const game = this.game;
        if (!game || game.phase !== 'move' || !this.isCurrent(memberId)) return;
        if (!game.movable.includes(message.token)) return;
        this.active(member);
        this.advance(applyMove(game, message.token));
        return;
      }
      case 'resume': {
        if (!member.auto && member.missed === 0) return;
        this.active(member);
        if (this.isCurrent(memberId)) this.schedule([]);
        this.broadcast();
        return;
      }
      case 'color': {
        if (!inLobby || !member.seated || !COLOR_IDS.includes(message.color)) return;
        if (this.seated().some((m) => m !== member && m.color === message.color)) return;
        member.color = message.color;
        this.broadcast();
        return;
      }
      case 'seat': {
        if (!inLobby || member.seated === message.seated) return;
        if (message.seated) {
          if (this.seated().length >= MAX_PLAYERS) return;
          const taken = this.seated().some((m) => m.color === member.color);
          if (taken) member.color = this.freeColor() ?? member.color;
        }
        member.seated = message.seated;
        this.broadcast();
        return;
      }
      case 'rules': {
        if (!isHost || !inLobby) return;
        const r = message.rules;
        if (
          typeof r?.safeSquares !== 'boolean' ||
          typeof r.blockades !== 'boolean' ||
          typeof r.bonusRolls !== 'boolean'
        ) {
          return;
        }
        this.rules = { safeSquares: r.safeSquares, blockades: r.blockades, bonusRolls: r.bonusRolls };
        this.broadcast();
        return;
      }
      case 'addBot': {
        if (!isHost || !inLobby || this.seated().length >= MAX_PLAYERS) return;
        const color = this.freeColor();
        if (!color) return;
        const used = new Set([...this.members.values()].map((m) => m.name));
        const name = BOT_NAMES.find((n) => !used.has(n)) ?? `Bot ${this.botCount + 1}`;
        const id = `bot:${++this.botCount}`;
        this.members.set(id, {
          id,
          name,
          avatar: null,
          color,
          isBot: true,
          seated: true,
          auto: false,
          missed: 0,
          sockets: new Set(),
        });
        this.broadcast();
        return;
      }
      case 'removeBot': {
        const bot = this.members.get(message.id);
        if (!isHost || !inLobby || !bot?.isBot) return;
        this.members.delete(bot.id);
        this.broadcast();
        return;
      }
      case 'start': {
        // From the lobby, or straight from the result screen for a rematch.
        if (!isHost || (this.game && this.game.phase !== 'over')) return;
        this.start();
        return;
      }
      case 'lobby': {
        if (!isHost || !this.game) return;
        this.clearTurnTimer();
        this.game = null;
        this.dropDisconnected();
        this.broadcast();
        return;
      }
    }
  }

  // ----- game flow ----------------------------------------------------------

  private start(): void {
    this.dropDisconnected();
    const players = this.seated();
    if (players.length < MIN_PLAYERS || players.length > MAX_PLAYERS) return;

    const seats = seatsFor(players.length);
    for (const member of players) {
      member.auto = false;
      member.missed = 0;
    }
    this.gameNo++;
    this.game = createGame(
      players.map((m, i) => ({ id: m.id, seat: seats[i], color: m.color })),
      armsFor(players.length),
      this.rules,
      randomInt(players.length),
    );
    this.advance([{ t: 'turn', p: this.game.turn }]);
  }

  private roll(): void {
    const game = this.game;
    if (!game) return;
    const events = applyRoll(game, randomInt(1, 7));
    // With only one possible move there is nothing to choose: play it.
    if (game.phase === 'move' && distinctMoves(game).length === 1) {
      events.push(...applyMove(game, game.movable[0]));
    }
    this.advance(events);
  }

  /** Play the current action for a bot, an absent player or a timed-out one. */
  private autoAct(): void {
    const game = this.game;
    if (!game || game.phase === 'over') return;
    if (game.phase === 'roll') this.roll();
    else this.advance(applyMove(game, chooseMove(game)));
  }

  private onTurnTimeout(): void {
    const game = this.game;
    if (!game || game.phase === 'over') return;
    const member = this.members.get(game.players[game.turn].id);
    if (member && !member.isBot) {
      member.missed++;
      if (member.missed >= AUTO_AFTER_MISSES) member.auto = true;
    }
    this.autoAct();
  }

  /** The game moved on: restart the turn clock and tell everyone. */
  private advance(events: GameEvent[]): void {
    this.schedule(events);
    this.broadcast(events);
  }

  private schedule(events: GameEvent[]): void {
    this.clearTurnTimer();
    const game = this.game;
    if (!game || game.phase === 'over' || !this.hasConnectedHuman()) return;

    // Clients are still animating `events`; nothing should happen before that.
    const wait = animationTime(events);
    const member = this.members.get(game.players[game.turn].id);
    const automated = !member || member.isBot || member.sockets.size === 0 || member.auto;

    if (automated) {
      const think = game.phase === 'roll' ? BOT_ROLL_MS : BOT_MOVE_MS;
      this.turnTimer = setTimeout(() => this.autoAct(), wait + think);
    } else {
      this.turnDeadline = Date.now() + wait + TURN_MS;
      this.turnTimer = setTimeout(() => this.onTurnTimeout(), wait + TURN_MS);
    }
  }

  private clearTurnTimer(): void {
    if (this.turnTimer) clearTimeout(this.turnTimer);
    this.turnTimer = null;
    this.turnDeadline = null;
  }

  // ----- helpers ------------------------------------------------------------

  private active(member: MemberState): void {
    member.auto = false;
    member.missed = 0;
  }

  private isCurrent(memberId: string): boolean {
    const game = this.game;
    return !!game && game.phase !== 'over' && game.players[game.turn].id === memberId;
  }

  private seated(): MemberState[] {
    return [...this.members.values()].filter((m) => m.seated);
  }

  private freeColor(): ColorId | null {
    const taken = new Set(this.seated().map((m) => m.color));
    return COLOR_IDS.find((c) => !taken.has(c)) ?? null;
  }

  private hasConnectedHuman(): boolean {
    for (const m of this.members.values()) if (m.sockets.size > 0) return true;
    return false;
  }

  /** The host is always someone who is actually here. */
  private ensureHost(): void {
    const host = this.members.get(this.hostId);
    if (host && host.sockets.size > 0) return;
    for (const m of this.members.values()) {
      if (m.sockets.size > 0) {
        this.hostId = m.id;
        return;
      }
    }
  }

  private dropDisconnected(): void {
    for (const m of this.members.values()) {
      if (!m.isBot && m.sockets.size === 0) this.members.delete(m.id);
    }
  }

  private snapshot(): RoomSnapshot {
    const members: Member[] = [...this.members.values()].map((m) => ({
      id: m.id,
      name: m.name,
      avatar: m.avatar,
      color: m.color,
      isBot: m.isBot,
      connected: m.isBot || m.sockets.size > 0,
      seated: m.seated,
      auto: m.auto,
    }));
    return {
      id: this.id,
      hostId: this.hostId,
      members,
      rules: this.rules,
      game: this.game,
      gameNo: this.gameNo,
      turnTimeLeft: this.turnDeadline === null ? null : Math.max(0, this.turnDeadline - Date.now()),
      turnTime: TURN_MS,
    };
  }

  private broadcast(events: GameEvent[] = [], except?: WebSocket): void {
    const payload = JSON.stringify({
      type: 'state',
      room: this.snapshot(),
      events,
    } satisfies ServerMessage);
    for (const m of this.members.values()) {
      for (const ws of m.sockets) {
        if (ws !== except && ws.readyState === ws.OPEN) ws.send(payload);
      }
    }
  }
}
