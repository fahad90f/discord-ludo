/** The WebSocket connection to the game server, with automatic reconnects. */

import type { ClientMessage, ServerMessage } from '../../../shared/protocol';
import { type Identity, apiBase } from './discord';
import { getState, receive, setState } from './store';

let socket: WebSocket | null = null;
let identity: Identity | null = null;
let attempts = 0;
let stopped = false;

export function connect(who: Identity): void {
  identity = who;
  stopped = false;
  open();
}

function open(): void {
  const who = identity;
  if (!who || stopped) return;
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${scheme}://${location.host}${apiBase}/api/ws`);
  socket = ws;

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
    if (message.type === 'error') {
      if (message.fatal) {
        stopped = true;
        setState({ status: 'error', error: message.message });
      }
      return;
    }
    if (message.type === 'welcome') attempts = 0;
    receive(message);
  };

  ws.onclose = () => {
    if (socket !== ws) return;
    socket = null;
    if (stopped) return;
    // Before the first welcome this is still "connecting"; after it, a drop.
    if (getState().room) setState({ status: 'offline' });
    attempts++;
    if (attempts > 8 && !getState().room) {
      setState({ status: 'error', error: 'Could not reach the game server.' });
      return;
    }
    setTimeout(open, Math.min(5000, 400 * 2 ** Math.min(attempts, 4)));
  };
}

export function send(message: ClientMessage): void {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
}

/** Try again after a fatal error. */
export function retry(): void {
  attempts = 0;
  stopped = false;
  setState({ status: 'connecting', error: null });
  open();
}
