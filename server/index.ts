/**
 * The game server as one ordinary Node process: used by `npm run dev` and
 * `npm start`. On Vercel the same code runs as the functions in /api instead.
 */

import 'dotenv/config';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { ALLOW_GUESTS, DISCORD_READY, signIn } from './auth.js';
import { serve, status } from './sockets.js';

const PORT = Number(process.env.PORT ?? 3001);

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '10kb' }));

app.get('/api/health', (_req, res) => {
  res.json(status());
});

app.post('/api/token', async (req, res) => {
  const { status: code, body } = await signIn(req.body?.code);
  res.status(code).json(body);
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

const server = createServer(app);
serve(new WebSocketServer({ server, path: '/api/ws', maxPayload: 4 * 1024 }));

server.listen(PORT, () => {
  console.log(`Ludo server on http://localhost:${PORT}`);
  console.log(`  Rooms: ${status().store === 'redis' ? 'Redis' : 'in memory (this process only)'}`);
  console.log(`  Discord sign-in: ${DISCORD_READY ? 'configured' : 'not configured'}`);
  console.log(`  Guests: ${ALLOW_GUESTS ? 'allowed' : 'off'}`);
  if (!clientDir) console.log('  No built client found; run the Vite dev server or `npm run build`.');
});
