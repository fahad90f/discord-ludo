import { afterAll, describe, expect, it } from 'vitest';
import { Hub, type Socket } from '../server/hub';
import { RedisStore } from '../server/redis';
import { MemoryStore, type Store } from '../server/store';
import type { RoomSnapshot, ServerMessage } from '../shared/protocol';

/**
 * The Redis half runs only when a server is given:
 *   TEST_REDIS_URL=redis://localhost:6379 npm test
 */
const REDIS = process.env.TEST_REDIS_URL;

const stores: Array<[string, () => Store]> = [['memory', () => new MemoryStore()]];
if (REDIS) stores.push(['redis', () => new RedisStore(REDIS)]);

const unique = (name: string) => `${name}-${Math.random().toString(36).slice(2, 10)}`;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(condition: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (condition()) return;
    await sleep(10);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

describe.each(stores)('%s store', (_name, make) => {
  const store = make();
  afterAll(() => store.close());

  it('has nothing for a room nobody saved', async () => {
    expect(await store.load(unique('none'))).toBeNull();
  });

  it('saves only against the version it read', async () => {
    const id = unique('versions');
    expect(await store.save(id, 0, 'one', 60_000, null)).toBe(true);
    const first = await store.load(id);
    expect(first?.data).toBe('one');

    // Two servers read the same version; only the first to save wins.
    expect(await store.save(id, first!.version, 'two', 60_000, null)).toBe(true);
    expect(await store.save(id, first!.version, 'three', 60_000, null)).toBe(false);
    expect(await store.save(id, 0, 'four', 60_000, null)).toBe(false);

    const second = await store.load(id);
    expect(second?.data).toBe('two');
    expect(second!.version).not.toBe(first!.version);
  });

  it('announces saves to watchers in order, and only successful ones', async () => {
    const id = unique('watch');
    const heard: string[] = [];
    const unwatch = await store.watch(id, (message) => heard.push(message));

    let version = 0;
    for (const message of ['a', 'b', 'c']) {
      expect(await store.save(id, version, message, 60_000, message)).toBe(true);
      version = (await store.load(id))!.version;
    }
    await store.save(id, 0, 'stale', 60_000, 'never');
    await store.save(id, version, 'quiet', 60_000, null);
    await until(() => heard.length >= 3, 'announcements');
    await sleep(30);
    expect(heard).toEqual(['a', 'b', 'c']);

    unwatch();
    await sleep(30);
    await store.save(id, (await store.load(id))!.version, 'd', 60_000, 'd');
    await sleep(30);
    expect(heard).toEqual(['a', 'b', 'c']);
  });

  it('keeps rooms apart', async () => {
    const [one, two] = [unique('one'), unique('two')];
    const heard: string[] = [];
    const unwatch = await store.watch(one, (message) => heard.push(message));
    await store.save(two, 0, 'x', 60_000, 'for two');
    await store.save(one, 0, 'y', 60_000, 'for one');
    await until(() => heard.length >= 1, 'an announcement');
    expect(heard).toEqual(['for one']);
    expect((await store.load(two))?.data).toBe('x');
    unwatch();
  });

  it('removes a room', async () => {
    const id = unique('remove');
    await store.save(id, 0, 'here', 60_000, null);
    const stored = await store.load(id);
    expect(await store.save(id, stored!.version + 5, null, 0, null)).toBe(false);
    expect(await store.save(id, stored!.version, null, 0, null)).toBe(true);
    expect(await store.load(id)).toBeNull();
    // Gone means version 0 again.
    expect(await store.save(id, 0, 'again', 60_000, null)).toBe(true);
  });

  it('forgets a room after its time', async () => {
    const id = unique('ttl');
    await store.save(id, 0, 'brief', 60, null);
    expect(await store.load(id)).not.toBeNull();
    await sleep(150);
    expect(await store.load(id)).toBeNull();
  });
});

describe.skipIf(!REDIS)('two servers sharing Redis', () => {
  class FakeSocket implements Socket {
    readonly OPEN = 1;
    readyState = 1;
    messages: ServerMessage[] = [];
    send(data: string): void {
      this.messages.push(JSON.parse(data));
    }
    close(): void {
      this.readyState = 3;
    }
    get room(): RoomSnapshot {
      const last = this.messages.at(-1)!;
      if (last.type === 'error') throw new Error(last.message);
      return last.room;
    }
  }

  const stores = [new RedisStore(REDIS!), new RedisStore(REDIS!)];
  const hubs = stores.map((store) => new Hub(store));
  afterAll(async () => {
    hubs.forEach((hub) => hub.close());
    await Promise.all(stores.map((store) => store.close()));
  });

  it('plays the start of a game across both', async () => {
    const roomId = unique('game');
    const ann = new FakeSocket();
    const bob = new FakeSocket();
    const a = await hubs[0].join(roomId, { id: 'ann', name: 'Ann', avatar: null }, ann);
    const b = await hubs[1].join(roomId, { id: 'bob', name: 'Bob', avatar: null }, bob);
    if (typeof a === 'string' || typeof b === 'string') throw new Error('Could not join');

    await until(() => ann.room.members.length === 2, 'Ann to see Bob');
    expect(bob.room.hostId).toBe('ann');

    // Both at once, on different servers: neither change may be lost.
    await Promise.all([
      hubs[0].handle(a, { type: 'color', color: 'purple' }),
      hubs[1].handle(b, { type: 'color', color: 'orange' }),
    ]);
    const colours = (socket: FakeSocket) => socket.room.members.map((m) => m.color).join();
    await until(() => colours(ann) === 'purple,orange' && colours(bob) === 'purple,orange', 'both colours');
    expect(ann.room.seq).toBe(bob.room.seq);

    await hubs[0].handle(a, { type: 'start' });
    await until(() => bob.room.game !== null, 'the game to reach Bob');

    const game = bob.room.game!;
    const [hub, session] = game.players[game.turn].id === 'ann' ? [hubs[0], a] : [hubs[1], b];
    await hub.handle(session, { type: 'roll' });
    await until(() => ann.room.game?.die != null && bob.room.game?.die != null, 'the roll');
    expect(bob.room.game).toEqual(ann.room.game);

    const seqs = (socket: FakeSocket) => socket.messages.flatMap((m) => (m.type === 'error' ? [] : [m.room.seq]));
    for (const list of [seqs(ann), seqs(bob)]) {
      for (let i = 1; i < list.length; i++) expect(list[i]).toBe(list[i - 1] + 1);
    }

    await hubs[0].leave(a);
    await until(() => bob.room.members.find((m) => m.id === 'ann')?.connected === false, 'Ann to be seen leaving');
    await hubs[1].leave(b);
  });
});
