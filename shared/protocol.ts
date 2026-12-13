/** Messages exchanged over the WebSocket, as JSON. */

import type { BhabhiEvent, BhabhiRules, BhabhiView } from './bhabhi.js';
import type { GameEvent, GameState, Rules } from './rules.js';

/** Ten colours: Ludo seats six players at most, the card game ten. */
export const COLOR_IDS = ['red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'teal', 'lime', 'brown'] as const;
export type ColorId = (typeof COLOR_IDS)[number];

/** The games a room can play. The host picks one in the lobby. */
export const GAME_KINDS = ['ludo', 'bhabhi'] as const;
export type GameKind = (typeof GAME_KINDS)[number];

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
  /** Which game the next start begins. */
  kind: GameKind;
  /** How many players that game seats. */
  maxPlayers: number;
  rules: Rules;
  bhabhiRules: BhabhiRules;
  /** The Ludo game in progress; null in the lobby and during a card game. */
  game: GameState | null;
  /**
   * The card game in progress, as the receiver may see it: every player gets
   * their own hand and only a count of everyone else's.
   */
  bhabhi: BhabhiView | null;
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
  /** Host: pick the game to play. */
  | { type: 'game'; kind: GameKind }
  | { type: 'bhabhiRules'; rules: BhabhiRules }
  | { type: 'addBot' }
  | { type: 'removeBot'; id: string }
  | { type: 'start' }
  | { type: 'roll' }
  | { type: 'move'; token: number }
  /** Play a card in the card game. */
  | { type: 'play'; card: number }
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
  /**
   * The room changed. `events` describe Ludo actions since the last message
   * and `cards` those of the card game; only one of the two has any.
   */
  | { type: 'state'; room: RoomSnapshot; events: GameEvent[]; cards?: BhabhiEvent[] }
  | { type: 'error'; message: string; fatal?: boolean };
