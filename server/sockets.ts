/**
 * The WebSocket side of the server: signs each connection in, hands its
 * messages to the hub, and keeps connections and their rooms alive. Shared by
 * the standalone server (server/index.ts) and the Vercel function (api/ws.ts).
 */

import type { WebSocket, WebSocketServer } from 'ws';
import type { ClientMessage, ServerMessage } from '../shared/protocol.js';
import { ALLOW_GUESTS, DISCORD_READY, identify, roomIdFor } from './auth.js';
import { Hub, type Session } from './hub.js';
import { RedisStore } from './redis.js';
import { HEARTBEAT_MS } from './room.js';
import { MemoryStore, type Store } from './store.js';

const ON_VERCEL = process.env.VERCEL === '1';
const REDIS_URL = process.env.REDIS_URL || process.env.KV_URL || '';

/**
 * Vercel closes a WebSocket when its function reaches the maximum duration
 * (300 s by default). Clients are asked to open a fresh connection well
 * before that, which they do without the player noticing.
 */
const RENEW_SECONDS = Number(process.env.SOCKET_RENEW_SECONDS ?? (ON_VERCEL ? 220 : 0));

/**
 * Rooms kept in memory only work when there is exactly one server. On Vercel
 * there can be several at any moment, so there the game insists on Redis.
 */
export const STORE_MISSING = ON_VERCEL && REDIS_URL === '';

const store: Store = REDIS_URL ? new RedisStore(REDIS_URL) : new MemoryStore();
const hub = new Hub(store, { renewMs: RENEW_SECONDS > 0 ? RENEW_SECONDS * 1000 : undefined });

export function status() {
  return { ok: !STORE_MISSING, store: store.kind, discord: DISCORD_READY, guests: ALLOW_GUESTS };
}

function send(ws: WebSocket, message: ServerMessage): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
}

function refuse(ws: WebSocket, message: string): void {
  console.log('[join] refused:', message);
  send(ws, { type: 'error', message, fatal: true });
  ws.close();
}

const logError = (where: string) => (error: unknown) =>
  console.error(`[${where}]`, error instanceof Error ? error.message : error);

export function serve(wss: WebSocketServer): void {
  const alive = new WeakSet<WebSocket>();

  wss.on('connection', (ws) => {
    let session: Session | null = null;
    let joining = false;
    // A simple budget against message floods: 40 messages per 5 seconds.
    let budget = 40;
    const refill = setInterval(() => (budget = 40), 5000);

    alive.add(ws);
    ws.on('pong', () => alive.add(ws));

    ws.on('message', async (data) => {
      if (--budget < 0) return;
      let message: ClientMessage;
      try {
        message = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (typeof message !== 'object' || message === null || typeof message.type !== 'string') return;

      if (session) {
        if (message.type !== 'join') hub.handle(session, message).catch(logError(message.type));
        return;
      }
      if (message.type !== 'join' || joining) return;

      joining = true;
      try {
        if (STORE_MISSING) {
          refuse(ws, 'The game server has no database yet. Add Redis to the Vercel project (REDIS_URL).');
          return;
        }
        if (!ALLOW_GUESTS && typeof message.accessToken !== 'string') {
          // Opened in a plain browser tab while only Discord sign-in is allowed.
          refuse(ws, 'This game opens inside Discord. Start it from the Activities button in a voice channel.');
          return;
        }
        const profile = await identify(message);
        const roomId = profile ? roomIdFor(profile, message.room) : '';
        if (!profile || roomId === '') {
          refuse(ws, 'Could not sign you in.');
          return;
        }
        if (ws.readyState !== ws.OPEN) return;

        let joined: Awaited<ReturnType<Hub['join']>>;
        try {
          joined = await hub.join(roomId, profile, ws);
        } catch (error) {
          // The store is unreachable. Closing without a fatal error makes the
          // client try again by itself.
          logError('join')(error);
          ws.close(1013, 'try again');
          return;
        }
        if (joined === 'full') refuse(ws, 'This room is full.');
        else if (joined !== 'closed') {
          session = joined;
          console.log('[join] a player joined a room');
        }
      } catch (error) {
        logError('join')(error);
        refuse(ws, 'Could not sign you in.');
      } finally {
        joining = false;
      }
    });

    ws.on('close', () => {
      clearInterval(refill);
      if (session) hub.leave(session).catch(logError('leave'));
      session = null;
    });
    ws.on('error', () => ws.close());
  });

  setInterval(() => {
    // Drop connections that stopped answering, and keep proxies from idling out.
    for (const ws of wss.clients) {
      if (!alive.has(ws)) {
        ws.terminate();
        continue;
      }
      alive.delete(ws);
      ws.ping();
    }
    // Tell the other instances that this one and its players are still here.
    hub.beat().catch(logError('beat'));
  }, HEARTBEAT_MS);
}
