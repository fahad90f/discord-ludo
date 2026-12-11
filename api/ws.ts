/**
 * Vercel Function: the game's WebSocket endpoint, /api/ws.
 *
 * Vercel accepts a Node HTTP server as a function's default export and passes
 * WebSocket upgrades on to it. A connection stays on the instance that
 * accepted it; other players in the room may be on other instances, which is
 * why rooms live in Redis (see server/hub.ts).
 */

import { createServer } from 'node:http';
import { WebSocketServer } from 'ws';
import { serve } from '../server/sockets.js';

const server = createServer((_request, response) => {
  response.writeHead(426, { 'Content-Type': 'text/plain', Upgrade: 'websocket' });
  response.end('This endpoint only speaks WebSocket.');
});

serve(new WebSocketServer({ server, maxPayload: 4 * 1024 }));

export default server;
