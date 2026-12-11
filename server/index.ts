import 'dotenv/config';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { type WebSocket, WebSocketServer } from 'ws';
import type { ClientMessage } from '../shared/protocol';
import { type DiscordUser, exchangeCode, fetchUser } from './discord';
import { type Profile, Room, send } from './room';

const PORT = Number(process.env.PORT ?? 3001);
const CLIENT_ID = process.env.VITE_DISCORD_CLIENT_ID ?? '';
const CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET ?? '';
const DISCORD_READY = CLIENT_ID !== '' && CLIENT_SECRET !== '';
// Guests make local development possible without Discord. Once the app has
// real credentials they are off unless asked for.
const ALLOW_GUESTS = process.env.ALLOW_GUESTS
  ? process.env.ALLOW_GUESTS === 'true'
  : !DISCORD_READY;

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '10kb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, rooms: rooms.size, discord: DISCORD_READY, guests: ALLOW_GUESTS });
});

// Step two of the Activity sign-in: the client sends the code it got from
// discordSdk.commands.authorize() and gets an access token back. The client
// secret never leaves the server.
app.post('/api/token', async (req, res) => {
  const code: unknown = req.body?.code;
  if (!DISCORD_READY) {
    res.status(503).json({ error: 'Discord credentials are not configured on the server' });
    return;
  }
  if (typeof code !== 'string' || code.length === 0 || code.length > 512) {
    res.status(400).json({ error: 'Missing code' });
    return;
  }
  try {
    res.json({ access_token: await exchangeCode(CLIENT_ID, CLIENT_SECRET, code) });
  } catch (error) {
    console.error('[token]', error instanceof Error ? error.message : error);
    res.status(502).json({ error: 'Could not sign in with Discord' });
  }
});

// The built client, when there is one (`npm run build`). In development Vite
// serves the client and proxies /api here.
const here = path.dirname(fileURLToPath(import.meta.url));
const clientDir = [path.resolve(here, '../client'), path.resolve(here, '../dist/client')].find((dir) =>
  existsSync(path.join(dir, 'index.html')),
);
if (clientDir) {
  app.use(
    express.static(clientDir, {
      setHeaders(res, file) {
        // Hashed bundles never change; the page itself must always be fresh.
        const hashed = file.includes(`${path.sep}assets${path.sep}`);
        res.setHeader('Cache-Control', hashed ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    }),
  );
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(clientDir, 'index.html'));
  });
}

// ----- rooms ------------------------------------------------------------------

const rooms = new Map<string, Room>();

function roomFor(id: string): Room {
  let room = rooms.get(id);
  if (!room) {
    room = new Room(id, () => {
      rooms.get(id)?.dispose();
      rooms.delete(id);
    });
    rooms.set(id, room);
  }
  return room;
}

// Reconnects re-send the same token; no need to ask Discord every time.
const userCache = new Map<string, { user: DiscordUser; at: number }>();
const USER_CACHE_MS = 10 * 60_000;

async function identify(message: Extract<ClientMessage, { type: 'join' }>): Promise<Profile | null> {
  if (typeof message.accessToken === 'string' && message.accessToken.length < 512) {
    const cached = userCache.get(message.accessToken);
    if (cached && Date.now() - cached.at < USER_CACHE_MS) return cached.user;
    const user = await fetchUser(message.accessToken);
    if (userCache.size > 5000) userCache.clear();
    userCache.set(message.accessToken, { user, at: Date.now() });
    return user;
  }
  if (ALLOW_GUESTS && message.guest) {
    const id = String(message.guest.id ?? '').replace(/[^\w-]/g, '').slice(0, 40);
    const name = cleanName(String(message.guest.name ?? ''));
    if (id.length < 8) return null;
    return { id: `guest:${id}`, name: name || 'Guest', avatar: null };
  }
  return null;
}

function cleanName(name: string): string {
  // Drop control and invisible formatting characters, collapse whitespace.
  return name
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
}

const cleanRoomId = (id: unknown): string =>
  typeof id === 'string' ? id.replace(/[^\w.:-]/g, '').slice(0, 96) : '';

// ----- sockets ----------------------------------------------------------------

const server = createServer(app);
const wss = new WebSocketServer({ server, path: '/api/ws', maxPayload: 4 * 1024 });

interface Session {
  room: Room;
  memberId: string;
}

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
      if (message.type !== 'join') session.room.handle(session.memberId, message);
      return;
    }
    if (message.type !== 'join' || joining) return;

    joining = true;
    try {
      const profile = await identify(message);
      const isGuest = profile?.id.startsWith('guest:') ?? false;
      // Guests get their own namespace so they can never enter a Discord room.
      const roomId = (isGuest ? 'guest:' : '') + cleanRoomId(message.room);
      if (!profile || roomId === '' || roomId === 'guest:') {
        send(ws, { type: 'error', message: 'Could not sign you in.', fatal: true });
        ws.close();
        return;
      }
      if (ws.readyState !== ws.OPEN) return;
      const room = roomFor(roomId);
      if (!room.join(profile, ws)) {
        send(ws, { type: 'error', message: 'This room is full.', fatal: true });
        ws.close();
        return;
      }
      session = { room, memberId: profile.id };
    } catch (error) {
      console.error('[join]', error instanceof Error ? error.message : error);
      send(ws, { type: 'error', message: 'Could not sign you in.', fatal: true });
      ws.close();
    } finally {
      joining = false;
    }
  });

  ws.on('close', () => {
    clearInterval(refill);
    session?.room.leave(session.memberId, ws);
    session = null;
  });
  ws.on('error', () => ws.close());
});

// Drop connections that stopped answering, and keep proxies from idling out.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!alive.has(ws)) {
      ws.terminate();
      continue;
    }
    alive.delete(ws);
    ws.ping();
  }
}, 25_000);

server.listen(PORT, () => {
  console.log(`Ludo server on http://localhost:${PORT}`);
  console.log(`  Discord sign-in: ${DISCORD_READY ? 'configured' : 'not configured'}`);
  console.log(`  Guests: ${ALLOW_GUESTS ? 'allowed' : 'off'}`);
  if (!clientDir) console.log('  No built client found; run the Vite dev server or `npm run build`.');
});
