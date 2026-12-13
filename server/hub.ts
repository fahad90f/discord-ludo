/**
 * One server instance's share of the work: the sockets connected to it, the
 * rooms those sockets are in, and the turn clocks of those rooms.
 *
 * Any number of instances can run side by side on one store. Each change to a
 * room is "load, change, save if nobody else saved first" and the store
 * announces it to every instance watching the room, which passes it on to its
 * own sockets. Every instance with a socket in a room also runs that room's
 * clock; whichever gets to a due action first carries it out and the others
 * find nothing left to do.
 */

import { randomUUID } from 'node:crypto';
import type { ClientMessage, ServerMessage } from '../shared/protocol.js';
import type { BhabhiEvent } from '../shared/bhabhi.js';
import type { GameEvent } from '../shared/rules.js';
import {
  type Held,
  type Profile,
  type RoomEvent,
  type RoomState,
  createRoom,
  handle,
  join,
  leave,
  lifetime,
  prune,
  snapshot,
  tick,
  touch,
  view,
} from './room.js';
import type { Store } from './store.js';

/** The part of a WebSocket the hub uses. */
export interface Socket {
  readonly readyState: number;
  readonly OPEN: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

/** What a socket needs to keep to talk to the hub after joining. */
export interface Session {
  roomId: string;
  memberId: string;
  conn: string;
}

interface Conn {
  id: string;
  memberId: string;
  ws: Socket;
  /** False until the welcome has gone out; nothing else is sent before it. */
  ready: boolean;
  /** Which room (see RoomState.born) and which change this socket is up to. */
  born: number;
  seq: number;
}

/** A room as this instance knows it. */
interface Local {
  id: string;
  conns: Map<string, Conn>;
  /** Changes this instance makes to the room run one after another. */
  tail: Promise<unknown>;
  watching: Promise<void>;
  unwatch: (() => void) | null;
  /** The newest state seen, from an announcement or from the store. */
  latest: RoomState | null;
  timer: ReturnType<typeof setTimeout> | null;
  closed: boolean;
}

/** What the store announces when a room changes. */
interface Announcement {
  room: RoomState;
  events: RoomEvent[];
}

interface Outcome<T> {
  room: RoomState;
  result: T;
  /** False when the change turned out to be nothing. */
  saved: boolean;
}

type Change<T> = (room: RoomState, now: number) => { events: RoomEvent[]; result: T };

/**
 * The message telling `viewer` about a change. The room held here has every
 * hand of a card game in it; what goes out has only the viewer's own.
 */
function stateFor(room: RoomState, events: RoomEvent[], viewer: string): ServerMessage {
  const snap = snapshot(room, Date.now(), viewer);
  return room.bhabhi
    ? { type: 'state', room: snap, events: [], cards: events as BhabhiEvent[] }
    : { type: 'state', room: snap, events: events as GameEvent[] };
}

/** Two instances rarely collide more than once; this is a backstop. */
const MAX_ATTEMPTS = 8;
/** Close code telling a client its seat in the room is gone and to join again. */
const REJOIN = 4000;

export interface HubOptions {
  /** Ask clients to reconnect after this long (see ServerMessage 'welcome'). */
  renewMs?: number;
}

export class Hub {
  private readonly rooms = new Map<string, Local>();

  constructor(
    private readonly store: Store,
    private readonly options: HubOptions = {},
  ) {
    // Announcements may have been lost: check every room against the store.
    store.onGap(() => void this.beat());
  }

  // ----- sockets --------------------------------------------------------------

  /**
   * Put a socket in a room and send it the welcome. Resolves to 'full' if the
   * room has no space and to 'closed' if the socket went away meanwhile.
   */
  async join(roomId: string, profile: Profile, ws: Socket): Promise<Session | 'full' | 'closed'> {
    const local = this.open(roomId);
    const conn: Conn = { id: randomUUID(), memberId: profile.id, ws, ready: false, born: 0, seq: -1 };
    // Registered before anything else so the room is not let go meanwhile.
    local.conns.set(conn.id, conn);
    const session: Session = { roomId, memberId: profile.id, conn: conn.id };
    try {
      await local.watching;
      const { room, result: joined } = await this.change(local, (state, now) => ({
        events: [],
        result: join(state, profile, conn.id, now),
      }));
      if (!joined) {
        local.conns.delete(conn.id);
        this.release(local);
        return 'full';
      }
      if (ws.readyState !== ws.OPEN) {
        await this.leave(session);
        return 'closed';
      }
      conn.born = room.born;
      conn.seq = room.seq;
      conn.ready = true;
      const renew = this.options.renewMs;
      ws.send(
        JSON.stringify({
          type: 'welcome',
          you: profile.id,
          room: snapshot(room, Date.now(), profile.id),
          ...(renew ? { renew } : {}),
        } satisfies ServerMessage),
      );
      // Whatever was announced while this socket was still joining.
      const latest = local.latest;
      if (latest && latest.born === room.born && latest.seq > room.seq) {
        conn.seq = latest.seq;
        ws.send(JSON.stringify(stateFor(latest, [], profile.id)));
      }
      return session;
    } catch (error) {
      local.conns.delete(conn.id);
      this.release(local);
      throw error;
    }
  }

  async handle(session: Session, message: ClientMessage): Promise<void> {
    const local = this.rooms.get(session.roomId);
    if (!local?.conns.has(session.conn)) return;
    await this.change(local, (room, now) => ({
      events: handle(room, session.memberId, message, now),
      result: undefined,
    }));
  }

  async leave(session: Session): Promise<void> {
    const local = this.rooms.get(session.roomId);
    if (!local?.conns.delete(session.conn)) return;
    try {
      await this.change(local, (room, now) => ({
        events: [],
        result: leave(room, session.memberId, session.conn, now),
      }));
    } catch (error) {
      // The connection will be noticed as stale by whoever looks next.
      console.error('[leave]', error instanceof Error ? error.message : error);
    }
    this.release(local);
  }

  /**
   * Vouch for this instance's connections, so that other instances do not
   * take them for dead, and catch up any socket that missed an announcement.
   * Call it every HEARTBEAT_MS.
   */
  async beat(): Promise<void> {
    await Promise.all([...this.rooms.values()].map((local) => this.vouch(local)));
  }

  private async vouch(local: Local): Promise<void> {
    const held: Held[] = [];
    for (const conn of local.conns.values()) {
      if (conn.ready) held.push({ memberId: conn.memberId, conn: conn.id, born: conn.born });
    }
    if (held.length === 0) return;
    try {
      const { room, result: orphans } = await this.change(local, (state, now) => ({
        events: [],
        result: touch(state, held, now),
      }));
      for (const id of orphans) {
        const conn = local.conns.get(id);
        if (!conn) continue;
        local.conns.delete(id);
        conn.ws.close(REJOIN, 'rejoin');
      }
      this.release(local);
      // An announcement that is merely on its way gets a moment to arrive;
      // after that, sockets still behind the store are brought up to date.
      setTimeout(() => {
        if (!local.closed && local.latest?.born === room.born) this.push(local, local.latest, []);
      }, 2000);
    } catch (error) {
      console.error('[beat]', error instanceof Error ? error.message : error);
    }
  }

  /** Stop all clocks. The sockets are the caller's to close. */
  close(): void {
    for (const local of [...this.rooms.values()]) {
      local.conns.clear();
      this.release(local);
    }
  }

  // ----- rooms on this instance -----------------------------------------------

  private open(roomId: string): Local {
    const existing = this.rooms.get(roomId);
    if (existing) return existing;
    const local: Local = {
      id: roomId,
      conns: new Map(),
      tail: Promise.resolve(),
      watching: Promise.resolve(),
      unwatch: null,
      latest: null,
      timer: null,
      closed: false,
    };
    local.watching = this.store
      .watch(roomId, (message) => this.hear(local, message))
      .then((unwatch) => {
        if (local.closed) unwatch();
        else local.unwatch = unwatch;
      });
    // join() awaits this and reports the failure; nobody else needs to.
    local.watching.catch(() => undefined);
    this.rooms.set(roomId, local);
    return local;
  }

  /** Let go of a room once no socket here is in it. */
  private release(local: Local): void {
    if (local.conns.size > 0 || local.closed) return;
    local.closed = true;
    if (this.rooms.get(local.id) === local) this.rooms.delete(local.id);
    if (local.timer) clearTimeout(local.timer);
    local.timer = null;
    local.unwatch?.();
  }

  /** An announcement from the store: some instance (maybe this one) changed the room. */
  private hear(local: Local, message: string): void {
    if (local.closed) return;
    const { room, events } = JSON.parse(message) as Announcement;
    this.observe(local, room);
    this.push(local, room, events);
  }

  private observe(local: Local, room: RoomState): void {
    if (local.closed) return;
    const latest = local.latest;
    if (latest && latest.born === room.born && room.seq < latest.seq) return;
    local.latest = room;
    this.arm(local);
  }

  /** Send a state to every socket here that has not had it yet. */
  private push(local: Local, room: RoomState, events: RoomEvent[]): void {
    // Everyone gets the same message, except the players of a card game:
    // each of them is shown their own hand.
    const holders = new Set(room.bhabhi?.players.map((player) => player.id));
    const frames = new Map<string, string>();
    for (const conn of local.conns.values()) {
      if (!conn.ready || conn.born !== room.born || room.seq <= conn.seq) continue;
      conn.seq = room.seq;
      const viewer = holders.has(conn.memberId) ? conn.memberId : '';
      let frame = frames.get(viewer);
      if (frame === undefined) {
        frame = JSON.stringify(stateFor(room, events, viewer));
        frames.set(viewer, frame);
      }
      if (conn.ws.readyState === conn.ws.OPEN) conn.ws.send(frame);
    }
  }

  // ----- the clock ------------------------------------------------------------

  private arm(local: Local, atLeast = 0): void {
    if (local.timer) clearTimeout(local.timer);
    local.timer = null;
    const due = local.latest?.due;
    if (!due || local.closed || local.conns.size === 0) return;
    local.timer = setTimeout(() => this.fire(local), Math.max(atLeast, due.at - Date.now()));
  }

  private fire(local: Local): void {
    local.timer = null;
    this.change(local, (room, now) => ({ events: tick(room, now), result: undefined })).then(
      // Nothing to do means another instance was quicker or the clocks differ
      // slightly; look again shortly rather than at once.
      ({ saved }) => {
        if (!local.timer) this.arm(local, saved ? 0 : 250);
      },
      (error) => {
        console.error('[clock]', error instanceof Error ? error.message : error);
        if (!local.closed && !local.timer) local.timer = setTimeout(() => this.fire(local), 1000);
      },
    );
  }

  // ----- changing a room ------------------------------------------------------

  private change<T>(local: Local, fn: Change<T>): Promise<Outcome<T>> {
    const task = local.tail.then(() => this.mutate(local.id, fn));
    local.tail = task.catch(() => undefined);
    return task.then((outcome) => {
      this.observe(local, outcome.room);
      return outcome;
    });
  }

  private async mutate<T>(roomId: string, fn: Change<T>): Promise<Outcome<T>> {
    for (let attempt = 1; ; attempt++) {
      const stored = await this.store.load(roomId);
      const now = Date.now();
      const room: RoomState = stored ? JSON.parse(stored.data) : createRoom(roomId, now);
      const before = stored ? view(room) : null;

      prune(room, now);
      const { events, result } = fn(room, now);

      const keep = lifetime(room);
      if (!stored && keep === 0) return { room, result, saved: false };
      if (stored && events.length === 0 && JSON.stringify(room) === stored.data) {
        return { room, result, saved: false };
      }

      const announce = events.length > 0 || view(room) !== before;
      if (announce) room.seq++;
      const saved = await this.store.save(
        roomId,
        stored?.version ?? 0,
        keep > 0 ? JSON.stringify(room) : null,
        keep,
        announce ? JSON.stringify({ room, events } satisfies Announcement) : null,
      );
      if (saved) return { room, result, saved: true };
      if (attempt >= MAX_ATTEMPTS) throw new Error(`Room ${roomId} is too busy`);
    }
  }
}
