/**
 * How long each animation takes, in milliseconds. The client plays events with
 * these durations and the server uses the same numbers to wait for the
 * animation before starting a turn timer or letting a bot act.
 */

import { YARD } from './board.js';
import type { GameEvent } from './rules.js';

export const TIMING = {
  /** The dice tumbling, plus a beat to read the result. */
  roll: 1000,
  /** One square of a token's walk. */
  step: 170,
  /** Yard to start square. */
  leave: 420,
  /** Settling after a move, while a stack rearranges. */
  land: 200,
  /** A captured token flying back to its yard. */
  capture: 560,
  /** A token arriving home. */
  home: 500,
  /** "No move" and "three sixes" notices. */
  notice: 1000,
  /** Tokens going back to where they stood before a run of three sixes. */
  undo: 800,
  /** "May go home now", after a first capture. */
  unlock: 500,
  bonus: 350,
  turn: 300,
  finish: 1400,
} as const;

export function eventTime(event: GameEvent): number {
  switch (event.t) {
    case 'roll':
      return TIMING.roll;
    case 'move': {
      const squares = event.lap?.length ?? event.to - event.from;
      const walk = event.from === YARD ? TIMING.leave : squares * TIMING.step;
      return walk + TIMING.land + (event.captures.length > 0 ? TIMING.capture : 0);
    }
    case 'nomove':
      return TIMING.notice;
    case 'sixes':
      return TIMING.notice + (event.undone?.length ? TIMING.undo : 0);
    case 'unlock':
      return TIMING.unlock;
    case 'bonus':
      return TIMING.bonus;
    case 'turn':
      return TIMING.turn;
    case 'finish':
      return TIMING.finish;
    case 'over':
      return 0;
  }
}

export const animationTime = (events: GameEvent[]): number =>
  events.reduce((total, event) => total + eventTime(event), 0);
