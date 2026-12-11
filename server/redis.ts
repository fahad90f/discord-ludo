/** Rooms in Redis, so every server instance sees the same game. */

import { Redis } from 'ioredis';
import type { Store, Stored } from './store.js';

/**
 * Compare-and-save plus the announcement, as one atomic step. Because Redis
 * runs it in one go, announcements reach watchers in the order of the saves.
 *
 * KEYS[1] room   KEYS[2] channel
 * ARGV: expected version, next version, data ('' = delete), ttl ms, message ('' = none)
 */
const SAVE = `
local version = redis.call('HGET', KEYS[1], 'v')
if (version or '0') ~= ARGV[1] then return 0 end
if ARGV[3] == '' then
  redis.call('DEL', KEYS[1])
else
  redis.call('HSET', KEYS[1], 'v', ARGV[2], 'd', ARGV[3])
  redis.call('PEXPIRE', KEYS[1], ARGV[4])
end
if ARGV[5] ~= '' then redis.call('PUBLISH', KEYS[2], ARGV[5]) end
return 1
`;

type Commands = Redis & {
  ludoSave(
    room: string,
    channel: string,
    version: string,
    next: string,
    data: string,
    ttl: string,
    message: string,
  ): Promise<number>;
};

// The braces keep a room's key and channel together on a clustered Redis.
const roomKey = (id: string) => `ludo:{${id}}:room`;
const channelOf = (id: string) => `ludo:{${id}}:events`;

export class RedisStore implements Store {
  readonly kind = 'redis';
  private readonly redis: Commands;
  /** Redis needs a connection of its own for listening. */
  private readonly listening: Redis;
  private readonly watchers = new Map<string, Set<(message: string) => void>>();
  private readonly gapListeners: Array<() => void> = [];
  private wasReady = false;

  constructor(url: string) {
    const options = {
      // Fail a command after a few tries rather than queueing it forever
      // while Redis is unreachable: the player gets an error and retries.
      maxRetriesPerRequest: 3,
      connectTimeout: 10_000,
      retryStrategy: (attempt: number) => Math.min(200 * attempt, 2000),
    };
    this.redis = new Redis(url, options) as Commands;
    this.redis.defineCommand('ludoSave', { numberOfKeys: 2, lua: SAVE });
    this.listening = new Redis(url, options);

    const report = (error: Error) => console.error('[redis]', error.message);
    this.redis.on('error', report);
    this.listening.on('error', report);

    this.listening.on('message', (channel: string, message: string) => {
      for (const listener of this.watchers.get(channel) ?? []) listener(message);
    });
    // ioredis subscribes again by itself after a reconnect, but whatever was
    // announced in between is lost.
    this.listening.on('ready', () => {
      if (this.wasReady) for (const listener of this.gapListeners) listener();
      this.wasReady = true;
    });
  }

  async load(roomId: string): Promise<Stored | null> {
    const [version, data] = await this.redis.hmget(roomKey(roomId), 'v', 'd');
    if (version === null || data === null) return null;
    return { version: Number(version), data };
  }

  async save(
    roomId: string,
    version: number,
    data: string | null,
    ttlMs: number,
    message: string | null,
  ): Promise<boolean> {
    const saved = await this.redis.ludoSave(
      roomKey(roomId),
      channelOf(roomId),
      String(version),
      String(version + 1),
      data ?? '',
      String(Math.max(1, Math.round(ttlMs))),
      message ?? '',
    );
    return saved === 1;
  }

  async watch(roomId: string, listener: (message: string) => void): Promise<() => void> {
    const channel = channelOf(roomId);
    let set = this.watchers.get(channel);
    if (!set) this.watchers.set(channel, (set = new Set()));
    set.add(listener);
    try {
      await this.listening.subscribe(channel);
    } catch (error) {
      this.drop(channel, set, listener);
      throw error;
    }
    return () => this.drop(channel, set, listener);
  }

  private drop(channel: string, set: Set<(message: string) => void>, listener: (message: string) => void): void {
    set.delete(listener);
    if (set.size > 0 || this.watchers.get(channel) !== set) return;
    this.watchers.delete(channel);
    this.listening.unsubscribe(channel).catch(() => undefined);
  }

  onGap(listener: () => void): void {
    this.gapListeners.push(listener);
  }

  async close(): Promise<void> {
    this.redis.disconnect();
    this.listening.disconnect();
  }
}
