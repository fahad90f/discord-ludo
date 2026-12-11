import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import { Room } from '../server/room';
import type { ClientMessage, RoomSnapshot, ServerMessage } from '../shared/protocol';

/** Just enough of a socket for the room: it records what it is sent. */
class FakeSocket {
  readonly OPEN = 1;
  readyState = 1;
  messages: ServerMessage[] = [];
  send(data: string): void {
    this.messages.push(JSON.parse(data));
  }
  /** The most recent room snapshot this socket received. */
  get room(): RoomSnapshot {
    for (let i = this.messages.length - 1; i >= 0; i--) {
      const message = this.messages[i];
      if (message.type !== 'error') return message.room;
    }
    throw new Error('No snapshot received');
  }
}

function setup() {
  const closed = vi.fn();
  const room = new Room('test', closed);
  const join = (id: string) => {
    const socket = new FakeSocket();
    room.join({ id, name: id, avatar: null }, socket as unknown as WebSocket);
    return socket;
  };
  const leave = (id: string, socket: FakeSocket) => room.leave(id, socket as unknown as WebSocket);
  const act = (id: string, message: ClientMessage) => room.handle(id, message);
  return { room, closed, join, leave, act };
}

/** Let timers run until the game ends, however long the dice make it. */
function runToEnd(socket: FakeSocket): void {
  for (let i = 0; i < 20_000 && socket.room.game?.phase !== 'over'; i++) {
    vi.advanceTimersByTime(30_000);
  }
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('lobby', () => {
  it('seats players, gives them distinct colours and makes the first one host', () => {
    const { join } = setup();
    const ann = join('ann');
    join('bob');
    const { members, hostId } = ann.room;
    expect(hostId).toBe('ann');
    expect(members.map((m) => m.seated)).toEqual([true, true]);
    expect(new Set(members.map((m) => m.color)).size).toBe(2);
  });

  it('refuses a colour that is taken', () => {
    const { join, act } = setup();
    const ann = join('ann');
    join('bob');
    const taken = ann.room.members[0].color;
    act('bob', { type: 'color', color: taken });
    expect(ann.room.members[1].color).not.toBe(taken);
  });

  it('seats at most six and lets the rest watch', () => {
    const { join } = setup();
    const first = join('p0');
    for (let i = 1; i < 8; i++) join(`p${i}`);
    expect(first.room.members.filter((m) => m.seated)).toHaveLength(6);
    expect(first.room.members).toHaveLength(8);
  });

  it('only lets the host start, add bots and change rules', () => {
    const { join, act } = setup();
    const ann = join('ann');
    join('bob');
    act('bob', { type: 'addBot' });
    act('bob', { type: 'rules', rules: { safeSquares: false, blockades: false, bonusRolls: false } });
    act('bob', { type: 'start' });
    expect(ann.room.members).toHaveLength(2);
    expect(ann.room.rules.safeSquares).toBe(true);
    expect(ann.room.game).toBeNull();

    act('ann', { type: 'start' });
    expect(ann.room.game).not.toBeNull();
  });

  it('needs two players', () => {
    const { join, act } = setup();
    const ann = join('ann');
    act('ann', { type: 'start' });
    expect(ann.room.game).toBeNull();
    act('ann', { type: 'addBot' });
    act('ann', { type: 'start' });
    expect(ann.room.game?.players).toHaveLength(2);
  });

  it('uses the classic board up to four players and six arms beyond', () => {
    const { join, act } = setup();
    const ann = join('ann');
    for (let i = 0; i < 3; i++) act('ann', { type: 'addBot' });
    act('ann', { type: 'start' });
    expect(ann.room.game?.arms).toBe(4);

    act('ann', { type: 'lobby' });
    act('ann', { type: 'addBot' });
    act('ann', { type: 'start' });
    expect(ann.room.game?.arms).toBe(6);
    expect(ann.room.game?.players).toHaveLength(5);
  });

  it('passes the host on and closes when the last person leaves', () => {
    const { join, leave, closed } = setup();
    const ann = join('ann');
    const bob = join('bob');
    leave('ann', ann);
    expect(bob.room.hostId).toBe('bob');
    expect(bob.room.members.map((m) => m.id)).toEqual(['bob']);
    leave('bob', bob);
    vi.advanceTimersByTime(1);
    expect(closed).toHaveBeenCalled();
  });
});

describe('playing', () => {
  function twoPlayerGame() {
    const ctx = setup();
    const ann = ctx.join('ann');
    const bob = ctx.join('bob');
    ctx.act('ann', { type: 'start' });
    const current = () => {
      const game = ann.room.game!;
      return game.players[game.turn].id;
    };
    const other = () => (current() === 'ann' ? 'bob' : 'ann');
    return { ...ctx, ann, bob, current, other };
  }

  it('ignores a roll from whoever is not on turn', () => {
    const { ann, act, other } = twoPlayerGame();
    const before = ann.messages.length;
    act(other(), { type: 'roll' });
    expect(ann.messages.length).toBe(before);
  });

  it('rolls for the player on turn and reports it to everyone', () => {
    const { ann, bob, act, current } = twoPlayerGame();
    act(current(), { type: 'roll' });
    for (const socket of [ann, bob]) {
      const last = socket.messages.at(-1)!;
      expect(last.type).toBe('state');
      if (last.type === 'state') expect(last.events[0].t).toBe('roll');
    }
  });

  it('gives the player on turn a countdown', () => {
    const { ann } = twoPlayerGame();
    expect(ann.room.turnTimeLeft).toBeGreaterThan(19_000);
  });

  it('plays for someone who runs out of time, then switches them to auto-play', () => {
    const { ann, act } = twoPlayerGame();
    const isAuto = (id: string) => ann.room.members.find((m) => m.id === id)!.auto;
    // Nobody touches anything: both players time out again and again.
    for (let i = 0; i < 40 && !(isAuto('ann') && isAuto('bob')); i++) vi.advanceTimersByTime(25_000);
    expect(isAuto('ann')).toBe(true);
    expect(isAuto('bob')).toBe(true);

    act('ann', { type: 'resume' });
    expect(isAuto('ann')).toBe(false);
  });

  it('keeps a disconnected player in the game and lets them back in', () => {
    const { ann, bob, join, leave } = twoPlayerGame();
    leave('bob', bob);
    expect(ann.room.members.find((m) => m.id === 'bob')?.connected).toBe(false);
    expect(ann.room.game?.players).toHaveLength(2);

    const back = join('bob');
    expect(back.messages[0].type).toBe('welcome');
    expect(ann.room.members.find((m) => m.id === 'bob')?.connected).toBe(true);
  });

  it('pauses while everyone is away and keeps the game for their return', () => {
    const { ann, bob, join, leave, closed } = twoPlayerGame();
    leave('ann', ann);
    leave('bob', bob);
    vi.advanceTimersByTime(60_000);
    expect(closed).not.toHaveBeenCalled();
    const back = join('ann');
    expect(back.room.game).not.toBeNull();
  });

  it('forgets an abandoned game after a while', () => {
    const { ann, bob, leave, closed } = twoPlayerGame();
    leave('ann', ann);
    leave('bob', bob);
    vi.advanceTimersByTime(10 * 60_000);
    expect(closed).toHaveBeenCalled();
  });

  it('lets the host end the game', () => {
    const { ann, act } = twoPlayerGame();
    act('bob', { type: 'lobby' });
    expect(ann.room.game).not.toBeNull();
    act('ann', { type: 'lobby' });
    expect(ann.room.game).toBeNull();
  });

  for (const bots of [1, 3, 5]) {
    it(`runs a whole game by itself with ${bots + 1} players`, () => {
      const { join, act } = setup();
      const ann = join('ann');
      for (let i = 0; i < bots; i++) act('ann', { type: 'addBot' });
      act('ann', { type: 'start' });
      runToEnd(ann);

      const game = ann.room.game!;
      expect(game.phase).toBe('over');
      expect(game.players.map((p) => p.place).sort()).toEqual(
        Array.from({ length: bots + 1 }, (_, i) => i + 1),
      );

      // A rematch starts a fresh game with a new number.
      const before = ann.room.gameNo;
      act('ann', { type: 'start' });
      expect(ann.room.gameNo).toBe(before + 1);
      expect(ann.room.game?.phase).toBe('roll');
    });
  }
});
