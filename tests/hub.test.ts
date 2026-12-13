import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Hub, type Session, type Socket } from '../server/hub';
import { HEARTBEAT_MS, STALE_MS } from '../server/room';
import { MemoryStore } from '../server/store';
import type { ClientMessage, RoomSnapshot, ServerMessage } from '../shared/protocol';
import { DEFAULT_RULES } from '../shared/rules';

/** Just enough of a socket for the hub: it records what it is sent. */
class FakeSocket implements Socket {
  readonly OPEN = 1;
  readyState = 1;
  messages: ServerMessage[] = [];
  closeCode: number | null = null;
  send(data: string): void {
    this.messages.push(JSON.parse(data));
  }
  close(code = 1000): void {
    this.readyState = 3;
    this.closeCode = code;
  }
  /** The most recent room snapshot this socket received. */
  get room(): RoomSnapshot {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const message = this.messages[i];
      if (message.type !== 'error') return message.room;
    }
    throw new Error('No snapshot received');
  }
  member(id: string) {
    return this.room.members.find((m) => m.id === id);
  }
}

/**
 * One store with any number of server instances on it, each with the
 * heartbeat a real server runs.
 */
function setup(instances = 1) {
  const store = new MemoryStore();
  const hubs = Array.from({ length: instances }, () => new Hub(store));
  const beating = hubs.map(() => true);
  setInterval(() => hubs.forEach((hub, i) => beating[i] && void hub.beat()), HEARTBEAT_MS);

  const sessions = new Map<FakeSocket, { hub: Hub; session: Session }>();
  const join = async (id: string, on = 0) => {
    const socket = new FakeSocket();
    const session = await hubs[on].join('test', { id, name: id, avatar: null }, socket);
    if (typeof session === 'string') throw new Error(`Could not join: ${session}`);
    sessions.set(socket, { hub: hubs[on], session });
    return socket;
  };
  const leave = (socket: FakeSocket) => {
    const { hub, session } = sessions.get(socket)!;
    return hub.leave(session);
  };
  const act = (socket: FakeSocket, message: ClientMessage) => {
    const { hub, session } = sessions.get(socket)!;
    return hub.handle(session, message);
  };
  /** An instance vanishes without a word: no goodbyes, no more heartbeats. */
  const crash = (index: number) => {
    beating[index] = false;
    hubs[index].close();
  };
  const exists = async () => (await store.load('test')) !== null;
  return { store, hubs, join, leave, act, crash, exists };
}

/** Let timers run until the game ends, however long the dice make it. */
async function runToEnd(socket: FakeSocket): Promise<void> {
  for (let i = 0; i < 20_000 && socket.room.game?.phase !== 'over'; i++) {
    await vi.advanceTimersByTimeAsync(30_000);
  }
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('lobby', () => {
  it('seats players, gives them distinct colours and makes the first one host', async () => {
    const { join } = setup();
    const ann = await join('ann');
    await join('bob');
    const { members, hostId } = ann.room;
    expect(hostId).toBe('ann');
    expect(members.map((m) => m.seated)).toEqual([true, true]);
    expect(new Set(members.map((m) => m.color)).size).toBe(2);
  });

  it('starts every socket off with a welcome', async () => {
    const { join } = setup();
    const ann = await join('ann');
    const bob = await join('bob');
    expect(ann.messages[0].type).toBe('welcome');
    expect(bob.messages[0].type).toBe('welcome');
    expect(bob.messages).toHaveLength(1);
    expect(ann.messages.at(-1)!.type).toBe('state');
  });

  it('refuses a colour that is taken', async () => {
    const { join, act } = setup();
    const ann = await join('ann');
    const bob = await join('bob');
    const taken = ann.room.members[0].color;
    await act(bob, { type: 'color', color: taken });
    expect(ann.room.members[1].color).not.toBe(taken);
  });

  it('seats at most six and lets the rest watch', async () => {
    const { join } = setup();
    const first = await join('p0');
    for (let i = 1; i < 8; i++) await join(`p${i}`);
    expect(first.room.members.filter((m) => m.seated)).toHaveLength(6);
    expect(first.room.members).toHaveLength(8);
  });

  it('only lets the host start, add bots and change rules', async () => {
    const { join, act } = setup();
    const ann = await join('ann');
    const bob = await join('bob');
    await act(bob, { type: 'addBot' });
    await act(bob, { type: 'rules', rules: { ...DEFAULT_RULES, safeSquares: false, blockades: false, bonusRolls: false } });
    await act(bob, { type: 'start' });
    expect(ann.room.members).toHaveLength(2);
    expect(ann.room.rules.safeSquares).toBe(true);
    expect(ann.room.game).toBeNull();

    await act(ann, { type: 'start' });
    expect(ann.room.game).not.toBeNull();
  });

  it('needs two players', async () => {
    const { join, act } = setup();
    const ann = await join('ann');
    await act(ann, { type: 'start' });
    expect(ann.room.game).toBeNull();
    await act(ann, { type: 'addBot' });
    await act(ann, { type: 'start' });
    expect(ann.room.game?.players).toHaveLength(2);
  });

  it('uses the classic board up to four players and six arms beyond', async () => {
    const { join, act } = setup();
    const ann = await join('ann');
    for (let i = 0; i < 3; i++) await act(ann, { type: 'addBot' });
    await act(ann, { type: 'start' });
    expect(ann.room.game?.arms).toBe(4);

    await act(ann, { type: 'lobby' });
    await act(ann, { type: 'addBot' });
    await act(ann, { type: 'start' });
    expect(ann.room.game?.arms).toBe(6);
    expect(ann.room.game?.players).toHaveLength(5);
  });

  it('passes the host on, and forgets the room when the last person leaves', async () => {
    const { join, leave, exists } = setup();
    const ann = await join('ann');
    const bob = await join('bob');
    await leave(ann);
    expect(bob.room.hostId).toBe('bob');
    expect(bob.room.members.map((m) => m.id)).toEqual(['bob']);
    await leave(bob);
    expect(await exists()).toBe(false);
  });

  it('keeps a lobby with bots for a moment, so a dropped connection does not reset it', async () => {
    const { join, leave, act, exists } = setup();
    const ann = await join('ann');
    await act(ann, { type: 'addBot' });
    await leave(ann);
    const back = await join('ann');
    expect(back.room.members.filter((m) => m.isBot)).toHaveLength(1);

    await leave(back);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(await exists()).toBe(false);
  });
});

describe('playing', () => {
  async function twoPlayerGame(instances = 1) {
    const ctx = setup(instances);
    const ann = await ctx.join('ann', 0);
    const bob = await ctx.join('bob', instances - 1);
    await ctx.act(ann, { type: 'start' });
    const sockets = { ann, bob };
    const current = () => {
      const game = ann.room.game!;
      return sockets[game.players[game.turn].id as 'ann' | 'bob'];
    };
    const other = () => (current() === ann ? bob : ann);
    return { ...ctx, ann, bob, current, other };
  }

  it('ignores a roll from whoever is not on turn', async () => {
    const { ann, act, other } = await twoPlayerGame();
    const before = ann.messages.length;
    await act(other(), { type: 'roll' });
    expect(ann.messages.length).toBe(before);
  });

  it('rolls for the player on turn and reports it to everyone', async () => {
    const { ann, bob, act, current } = await twoPlayerGame();
    await act(current(), { type: 'roll' });
    for (const socket of [ann, bob]) {
      const last = socket.messages.at(-1)!;
      expect(last.type).toBe('state');
      if (last.type === 'state') expect(last.events[0].t).toBe('roll');
    }
  });

  it('gives the player on turn a countdown', async () => {
    const { ann } = await twoPlayerGame();
    expect(ann.room.turnTimeLeft).toBeGreaterThan(19_000);
  });

  it('plays for someone who runs out of time, then switches them to auto-play', async () => {
    const { ann, act } = await twoPlayerGame();
    const isAuto = (id: string) => ann.member(id)!.auto;
    // Nobody touches anything: both players time out again and again.
    for (let i = 0; i < 40 && !(isAuto('ann') && isAuto('bob')); i++) {
      await vi.advanceTimersByTimeAsync(25_000);
    }
    expect(isAuto('ann')).toBe(true);
    expect(isAuto('bob')).toBe(true);

    await act(ann, { type: 'resume' });
    expect(isAuto('ann')).toBe(false);
  });

  it('keeps a disconnected player in the game and lets them back in', async () => {
    const { ann, bob, join, leave } = await twoPlayerGame();
    await leave(bob);
    expect(ann.member('bob')?.connected).toBe(false);
    expect(ann.room.game?.players).toHaveLength(2);

    const back = await join('bob');
    expect(back.messages[0].type).toBe('welcome');
    expect(ann.member('bob')?.connected).toBe(true);
  });

  it('pauses while everyone is away and keeps the game for their return', async () => {
    const { ann, bob, join, leave } = await twoPlayerGame();
    await leave(ann);
    await leave(bob);
    await vi.advanceTimersByTimeAsync(60_000);
    const back = await join('ann');
    expect(back.room.game).not.toBeNull();
    // The clock starts again for whoever is on turn.
    const before = back.messages.length;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(back.messages.length).toBeGreaterThan(before);
  });

  it('forgets an abandoned game after a while', async () => {
    const { ann, bob, join, leave, exists } = await twoPlayerGame();
    await leave(ann);
    await leave(bob);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(await exists()).toBe(false);
    const back = await join('ann');
    expect(back.room.game).toBeNull();
  });

  it('lets the host end the game', async () => {
    const { ann, bob, act } = await twoPlayerGame();
    await act(bob, { type: 'lobby' });
    expect(ann.room.game).not.toBeNull();
    await act(ann, { type: 'lobby' });
    expect(ann.room.game).toBeNull();
  });

  for (const bots of [1, 3, 5]) {
    it(`runs a whole game by itself with ${bots + 1} players`, async () => {
      const { join, act } = setup();
      const ann = await join('ann');
      for (let i = 0; i < bots; i++) await act(ann, { type: 'addBot' });
      await act(ann, { type: 'start' });
      await runToEnd(ann);

      const game = ann.room.game!;
      expect(game.phase).toBe('over');
      expect(game.players.map((p) => p.place).sort()).toEqual(
        Array.from({ length: bots + 1 }, (_, i) => i + 1),
      );
      expect(ann.member('ann')?.connected).toBe(true);

      // A rematch starts a fresh game with a new number.
      const before = ann.room.gameNo;
      await act(ann, { type: 'start' });
      expect(ann.room.gameNo).toBe(before + 1);
      expect(ann.room.game?.phase).toBe('roll');
    });
  }

  describe('across several server instances', () => {
    /** Every change reaches a socket once, in order, whoever made it. */
    const expectInOrder = (socket: FakeSocket) => {
      const seqs = socket.messages.flatMap((m) => (m.type === 'error' ? [] : [m.room.seq]));
      for (let i = 1; i < seqs.length; i++) expect(seqs[i]).toBe(seqs[i - 1] + 1);
    };

    it('shows players on different instances the same room', async () => {
      const { ann, bob, act, current } = await twoPlayerGame(2);
      expect(bob.room.game).toEqual(ann.room.game);

      await act(current(), { type: 'roll' });
      expect(bob.room.game).toEqual(ann.room.game);
      expect(bob.room.seq).toBe(ann.room.seq);
      const last = bob.messages.at(-1)!;
      if (last.type === 'state') expect(last.events[0].t).toBe('roll');
    });

    it('applies two changes made at the same moment on different instances', async () => {
      const { join, act } = setup(2);
      const ann = await join('ann', 0);
      const bob = await join('bob', 1);
      await Promise.all([
        act(ann, { type: 'color', color: 'purple' }),
        act(bob, { type: 'color', color: 'orange' }),
      ]);
      for (const socket of [ann, bob]) {
        expect(socket.member('ann')?.color).toBe('purple');
        expect(socket.member('bob')?.color).toBe('orange');
        expectInOrder(socket);
      }
    });

    it('plays a whole game, each action carried out exactly once', async () => {
      const { join, act } = setup(3);
      const ann = await join('ann', 0);
      const bob = await join('bob', 1);
      const cat = await join('cat', 2);
      await act(ann, { type: 'addBot' });
      await act(ann, { type: 'start' });
      await runToEnd(ann);

      expect(ann.room.game?.phase).toBe('over');
      for (const socket of [ann, bob, cat]) {
        expect(socket.room).toEqual(ann.room);
        expectInOrder(socket);
        expect(socket.member('ann')?.connected).toBe(true);
        expect(socket.member('cat')?.connected).toBe(true);
      }
      // The same story everywhere: nobody saw a roll twice or missed one.
      const rolls = (socket: FakeSocket) =>
        socket.messages.flatMap((m) => (m.type === 'state' ? m.events.filter((e) => e.t === 'roll') : []));
      expect(rolls(bob)).toEqual(rolls(ann));
      expect(rolls(cat)).toEqual(rolls(ann));
    });

    it('hands a player over to a new connection without anyone noticing', async () => {
      const { ann, bob, join, leave } = await twoPlayerGame(2);
      const before = ann.messages.length;
      // What the client does when the server asks it to renew its connection.
      const fresh = await join('bob', 0);
      await leave(bob);

      expect(fresh.messages[0].type).toBe('welcome');
      expect(fresh.room.seq).toBe(ann.room.seq);
      expect(ann.messages.length).toBe(before);
      expect(ann.member('bob')?.connected).toBe(true);
    });

    it('notices when an instance dies and plays on for its players', async () => {
      const { ann, crash } = await twoPlayerGame(2);
      crash(1);
      await vi.advanceTimersByTimeAsync(STALE_MS + 2 * HEARTBEAT_MS);
      expect(ann.member('bob')?.connected).toBe(false);
      expect(ann.member('ann')?.connected).toBe(true);

      // The game goes on without him.
      const before = ann.messages.length;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(ann.messages.length).toBeGreaterThan(before);
    });

    it('tells a socket to join again when its room is gone from the store', async () => {
      const { store, hubs, ann } = await twoPlayerGame();
      const stored = await store.load('test');
      await store.save('test', stored!.version, null, 0, null);
      await hubs[0].beat();
      expect(ann.closeCode).toBe(4000);
    });
  });
});

describe('the card game', () => {
  /** Three people at a Bhabhi table and a fourth who only watches. */
  async function cardTable(instances = 1) {
    const kit = setup(instances);
    const ann = await kit.join('ann');
    await kit.act(ann, { type: 'game', kind: 'bhabhi' });
    const bob = await kit.join('bob', instances - 1);
    const cat = await kit.join('cat');
    const dan = await kit.join('dan', instances - 1);
    await kit.act(dan, { type: 'seat', seated: false });
    await kit.act(ann, { type: 'start' });
    return { ...kit, ann, bob, cat, dan };
  }

  const hands = (socket: FakeSocket) => socket.room.bhabhi!.players.map((player) => player.hand);

  it('is picked by the host and seats up to ten', async () => {
    const { join, act } = setup();
    const ann = await join('ann');
    const bob = await join('bob');
    await act(bob, { type: 'game', kind: 'bhabhi' });
    expect(ann.room.kind).toBe('ludo');
    await act(ann, { type: 'game', kind: 'bhabhi' });
    expect(ann.room.kind).toBe('bhabhi');
    expect(ann.room.maxPlayers).toBe(10);

    for (let i = 0; i < 12; i++) await act(ann, { type: 'addBot' });
    const seated = ann.room.members.filter((m) => m.seated);
    expect(seated).toHaveLength(10);
    expect(new Set(seated.map((m) => m.color)).size).toBe(10);
    expect(new Set(seated.map((m) => m.name)).size).toBe(10);
  });

  it('sends the spare players to watch when the host goes back to Ludo', async () => {
    const { join, act } = setup();
    const ann = await join('ann');
    await act(ann, { type: 'game', kind: 'bhabhi' });
    for (let i = 1; i < 8; i++) await join(`p${i}`);
    await act(ann, { type: 'addBot' });
    expect(ann.room.members.filter((m) => m.seated)).toHaveLength(9);

    await act(ann, { type: 'game', kind: 'ludo' });
    expect(ann.room.maxPlayers).toBe(6);
    expect(ann.room.members.filter((m) => m.seated)).toHaveLength(6);
    // The people stay, the bot that no longer fits goes.
    expect(ann.room.members.filter((m) => !m.isBot)).toHaveLength(8);
    expect(ann.room.members.some((m) => m.isBot)).toBe(false);
  });

  it('deals the pack and shows each player only their own hand', async () => {
    const { ann, bob, cat, dan } = await cardTable();
    expect(ann.room.game).toBeNull();
    const table = ann.room.bhabhi!;
    expect(table.players.map((player) => player.id)).toEqual(['ann', 'bob', 'cat']);
    // The ace of spades has been led; the other 51 cards are in three hands.
    expect(table.trick).toHaveLength(1);
    expect(table.players.reduce((sum, player) => sum + player.count, 0)).toBe(51);

    expect(hands(ann).map((hand) => hand !== null)).toEqual([true, false, false]);
    expect(hands(bob).map((hand) => hand !== null)).toEqual([false, true, false]);
    expect(hands(cat).map((hand) => hand !== null)).toEqual([false, false, true]);
    expect(hands(dan)).toEqual([null, null, null]);
    expect(hands(ann)[0]).toHaveLength(table.players[0].count);

    // Between them the three hands are 51 different cards.
    const all = [...hands(ann)[0]!, ...hands(bob)[1]!, ...hands(cat)[2]!];
    expect(new Set(all).size).toBe(51);
  });

  it('never sends anyone a card they may not see', async () => {
    const { ann, bob, cat, dan } = await cardTable(2);
    for (let i = 0; i < 40 && ann.room.bhabhi?.phase === 'play'; i++) await vi.advanceTimersByTimeAsync(30_000);
    for (const [socket, seat] of [[ann, 0], [bob, 1], [cat, 2], [dan, -1]] as const) {
      for (const message of socket.messages) {
        if (message.type === 'error' || !message.room.bhabhi || message.room.bhabhi.phase === 'over') continue;
        message.room.bhabhi.players.forEach((player, p) => {
          if (p !== seat) expect(player.hand).toBeNull();
        });
        // The room as the server keeps it, with every hand, is never sent.
        expect(JSON.stringify(message)).not.toContain('"waste":[');
      }
    }
  });

  it('accepts a card only from the player on turn, and only one that follows suit', async () => {
    const { ann, bob, cat, act } = await cardTable();
    const table = ann.room.bhabhi!;
    const sockets = [ann, bob, cat];
    const onTurn = sockets[table.turn];
    const other = sockets[(table.turn + 1) % 3];
    const count = table.players[table.turn].count;

    await act(other, { type: 'play', card: hands(other)[(table.turn + 1) % 3]![0] });
    expect(ann.room.bhabhi!.trick).toHaveLength(1);

    const mine = hands(onTurn)[table.turn]!;
    const spades = mine.filter((card) => card < 13);
    const wrong = mine.find((card) => card >= 13);
    if (spades.length > 0 && wrong !== undefined) {
      await act(onTurn, { type: 'play', card: wrong });
      expect(ann.room.bhabhi!.trick).toHaveLength(1);
    }
    await act(onTurn, { type: 'play', card: spades[0] ?? mine[0] });
    expect(ann.room.bhabhi!.trick).toHaveLength(2);
    expect(ann.room.bhabhi!.players[table.turn].count).toBe(count - 1);

    // Everyone was told which card it was.
    const last = bob.messages.at(-1)!;
    expect(last.type === 'state' && last.cards?.[0]).toEqual({ t: 'play', p: table.turn, card: spades[0] ?? mine[0] });
  });

  it('plays on by the clock to the end and names one Bhabhi', async () => {
    const { ann, act } = await cardTable();
    for (let i = 0; i < 400 && ann.room.bhabhi?.phase === 'play'; i++) await vi.advanceTimersByTimeAsync(30_000);
    const table = ann.room.bhabhi!;
    expect(table.phase).toBe('over');
    expect(table.bhabhi).not.toBeNull();
    expect(table.players.map((player) => player.place).sort()).toEqual([1, 2, 3]);
    // At the end the cards the Bhabhi is left with are shown.
    expect(table.players[table.bhabhi!].hand).toHaveLength(table.players[table.bhabhi!].count);

    await act(ann, { type: 'start' });
    expect(ann.room.bhabhi!.phase).toBe('play');
    await act(ann, { type: 'lobby' });
    expect(ann.room.bhabhi).toBeNull();
    expect(ann.room.kind).toBe('bhabhi');
  });

  it('gives a reconnecting player their hand back', async () => {
    const { ann, bob, join, leave } = await cardTable();
    const before = hands(bob)[1];
    await leave(bob);
    expect(ann.member('bob')?.connected).toBe(false);
    const again = await join('bob');
    expect(again.messages[0].type).toBe('welcome');
    const now = hands(again);
    expect(now[0]).toBeNull();
    expect(now[1]).not.toBeNull();
    expect(now[1]!.every((card) => before!.includes(card))).toBe(true);
  });
});
