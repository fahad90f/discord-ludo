/**
 * Where rooms live between messages.
 *
 * On a serverless host two players in the same room can be connected to two
 * different server instances, and an instance can disappear at any time. So
 * a room is not kept in a server's memory: it is loaded from a shared store,
 * changed, and saved back, and the store tells every server that is watching
 * the room what changed.
 */

export interface Stored {
  /** Changes on every save; `save` only succeeds against the version it read. */
  version: number;
  data: string;
}

export interface Store {
  readonly kind: 'memory' | 'redis';

  load(roomId: string): Promise<Stored | null>;

  /**
   * Save the room if it is still at `version` (0 = it did not exist), and in
   * the same step tell everyone watching it `message`. `data: null` removes
   * the room. Returns false when someone else saved first; the caller then
   * loads again and retries.
   *
   * @param ttlMs the room is forgotten if nothing saves it again in this time
   */
  save(
    roomId: string,
    version: number,
    data: string | null,
    ttlMs: number,
    message: string | null,
  ): Promise<boolean>;

  /** Watch a room. Resolves once listening, with the function that stops it. */
  watch(roomId: string, listener: (message: string) => void): Promise<() => void>;

  /**
   * Called when messages may have been missed (the connection to the store
   * dropped and came back), so watchers know to load their rooms again.
   */
  onGap(listener: () => void): void;

  close(): Promise<void>;
}

interface Entry extends Stored {
  expires: number;
}

/**
 * Keeps rooms in this process. Right for local development and for a single
 * long-running server; useless across several instances, which each get
 * their own.
 */
export class MemoryStore implements Store {
  readonly kind = 'memory';
  private readonly rooms = new Map<string, Entry>();
  private readonly watchers = new Map<string, Set<(message: string) => void>>();

  async load(roomId: string): Promise<Stored | null> {
    return this.read(roomId);
  }

  private read(roomId: string): Stored | null {
    const entry = this.rooms.get(roomId);
    if (!entry) return null;
    if (entry.expires <= Date.now()) {
      this.rooms.delete(roomId);
      return null;
    }
    return { version: entry.version, data: entry.data };
  }

  async save(
    roomId: string,
    version: number,
    data: string | null,
    ttlMs: number,
    message: string | null,
  ): Promise<boolean> {
    // No await between the check and the write: that is what makes it atomic.
    if ((this.read(roomId)?.version ?? 0) !== version) return false;
    if (data === null) this.rooms.delete(roomId);
    else this.rooms.set(roomId, { version: version + 1, data, expires: Date.now() + ttlMs });
    this.sweep();
    if (message !== null) {
      for (const listener of this.watchers.get(roomId) ?? []) listener(message);
    }
    return true;
  }

  async watch(roomId: string, listener: (message: string) => void): Promise<() => void> {
    let set = this.watchers.get(roomId);
    if (!set) this.watchers.set(roomId, (set = new Set()));
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0 && this.watchers.get(roomId) === set) this.watchers.delete(roomId);
    };
  }

  onGap(): void {
    // Nothing between this store and its watchers can drop a message.
  }

  async close(): Promise<void> {
    this.rooms.clear();
    this.watchers.clear();
  }

  /** Rooms nobody loads again would otherwise stay forever. */
  private sweep(): void {
    if (this.rooms.size < 200) return;
    const now = Date.now();
    for (const [id, entry] of this.rooms) if (entry.expires <= now) this.rooms.delete(id);
  }
}
