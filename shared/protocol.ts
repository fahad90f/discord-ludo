/** Messages exchanged over the WebSocket, as JSON. */

import type { GameEvent, GameState, Rules } from './rules.js';

export const COLOR_IDS = ['red', 'blue', 'green', 'yellow', 'purple', 'orange'] as const;
export type ColorId = (typeof COLOR_IDS)[number];

export interface Member {
  id: string;
  name: string;
  /** Avatar image URL, or null to draw initials. */
  avatar: string | null;
  color: ColorId;
  isBot: boolean;
  connected: boolean;
  /** Has a seat for the next game (false = watching). */
  seated: boolean;
  /** Turns are being played automatically after repeated timeouts. */
  auto: boolean;
}

export interface RoomSnapshot {
  id: string;
  /**
   * Counts the changes players were told about. Several server instances can
   * relay the same change, so clients drop any message that is not newer than
   * what they already have.
   */
  seq: number;
  hostId: string;
  members: Member[];
  rules: Rules;
  /** null while in the lobby. */
  game: GameState | null;
  /** Counts the games started in this room, so clients can tell them apart. */
  gameNo: number;
  /** Milliseconds the current player has left to act, null if untimed. */
  turnTimeLeft: number | null;
  /** Full length of that timer, for drawing the countdown. */
  turnTime: number;
}

export type ClientMessage =
  | {
      type: 'join';
      room: string;
      /** Discord OAuth access token; the server looks the user up with it. */
      accessToken?: string;
      /** Used only when the server allows guests. */
      guest?: { id: string; name: string };
    }
  | { type: 'color'; color: ColorId }
  | { type: 'seat'; seated: boolean }
  | { type: 'rules'; rules: Rules }
  | { type: 'addBot' }
  | { type: 'removeBot'; id: string }
  | { type: 'start' }
  | { type: 'roll' }
  | { type: 'move'; token: number }
  /** Take control back after auto-play kicked in. */
  | { type: 'resume' }
  /** Host: end the game and return everyone to the lobby. */
  | { type: 'lobby' };

export type ServerMessage =
  /**
   * First message after a successful join: a full reset of client state.
   * `renew` asks the client to open a fresh connection after that many
   * milliseconds, on hosts that cut connections off after a fixed time.
   */
  | { type: 'welcome'; you: string; room: RoomSnapshot; renew?: number }
  /** The room changed. `events` describe game actions since the last message. */
  | { type: 'state'; room: RoomSnapshot; events: GameEvent[] }
  | { type: 'error'; message: string; fatal?: boolean };
