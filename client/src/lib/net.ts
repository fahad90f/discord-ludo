/**
 * The WebSocket connection to the game server.
 *
 * It reconnects by itself after a drop. On hosts that cut connections off
 * after a fixed time the server also asks for a planned handover: a second
 * connection is opened and joins the room while the first is still in use,
 * and takes over once it is ready, so the player never sees a gap.
 */

import type { ClientMessage, ServerMessage } from '../../../shared/protocol';
import { type Identity, apiBase } from './discord';
import { getState, receive, setState } from './store';

/** The connection in use. */
let socket: WebSocket | null = null;
/** Its replacement during a handover, until the server has welcomed it. */
let spare: WebSocket | null = null;
let identity: Identity | null = null;
let attempts = 0;
let stopped = false;
/** The newest room change received (RoomSnapshot.seq). */
let seq = -1;
let handover: ReturnType<typeof setTimeout> | undefined;

export function connect(who: Identity): void {
  identity = who;
  stopped = false;
  open(false);
}

function open(asSpare: boolean): void {
  const who = identity;
  if (!who || stopped) return;
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${scheme}://${location.host}${apiBase}/api/ws`);
  if (asSpare) spare = ws;
  else socket = ws;

  ws.onopen = () => {
    ws.send(JSON.stringify({ type: 'join', ...who } satisfies ClientMessage));
  };

  ws.onmessage = (event) => {
    let message: ServerMessage;
    try {
      message = JSON.parse(event.data as string);
    } catch {
      return;
    }
    hear(ws, message);
  };

  ws.onclose = () => {
    if (ws === spare) {
      // The replacement did not make it. Try again while the old one lasts.
      spare = null;
      if (socket && !stopped) handover = setTimeout(startHandover, 5000);
      return;
    }
    if (ws !== socket) return;
    clearTimeout(handover);
    if (spare) {
      // Cut off in the middle of a handover: the replacement simply becomes
      // the connection, and its welcome is treated as any reconnect's.
      socket = spare;
      spare = null;
      return;
    }
    socket = null;
    if (stopped) return;
    // Before the first welcome this is still "connecting"; after it, a drop.
    if (getState().room) setState({ status: 'offline' });
    attempts++;
    if (attempts > 8 && !getState().room) {
      setState({ status: 'error', error: 'Could not reach the game server.' });
      return;
    }
    setTimeout(() => open(false), Math.min(5000, 400 * 2 ** Math.min(attempts, 4)));
  };
}

function hear(ws: WebSocket, message: ServerMessage): void {
  if (message.type === 'error') {
    if (message.fatal) {
      stopped = true;
      clearTimeout(handover);
      setState({ status: 'error', error: message.message });
    }
    return;
  }
  // A connection that has been replaced may still have messages in flight.
  if (ws !== socket && ws !== spare) return;

  if (message.type === 'welcome') {
    attempts = 0;
    const takingOver = ws === spare;
    if (takingOver) {
      const old = socket;
      socket = ws;
      spare = null;
      old?.close();
    }
    clearTimeout(handover);
    if (message.renew) handover = setTimeout(startHandover, message.renew);
    // After a handover the old connection has usually delivered everything
    // already, and the game on screen carries on untouched.
    if (takingOver && message.room.seq <= seq) return;
    seq = message.room.seq;
    receive(message);
    return;
  }

  // During a handover both connections deliver the same changes.
  if (message.room.seq <= seq) return;
  seq = message.room.seq;
  receive(message);
}

function startHandover(): void {
  if (stopped || !socket || spare) return;
  open(true);
}

export function send(message: ClientMessage): void {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

/** Try again after a fatal error. */
export function retry(): void {
  attempts = 0;
  stopped = false;
  setState({ status: 'connecting', error: null });
  if (!socket) open(false);
}
