/**
 * Sound effects, synthesised with Web Audio so there are no files to load
 * (and nothing for Discord's content policy to block). The joke played on a
 * capture is in killSounds.ts.
 */

import { getState } from './store';

let context: AudioContext | null = null;

/** The shared audio context, or null while the sound is switched off. */
export function audio(): AudioContext | null {
  if (getState().muted) return null;
  try {
    context ??= new AudioContext();
    if (context.state === 'suspended') void context.resume();
    return context;
  } catch {
    return null;
  }
}

interface Note {
  freq: number;
  /** Seconds from now. */
  at?: number;
  length?: number;
  volume?: number;
  type?: OscillatorType;
  /** Glide to this frequency over the note. */
  to?: number;
}

function play(notes: Note[]): void {
  const ctx = audio();
  if (!ctx) return;
  for (const { freq, at = 0, length = 0.12, volume = 0.07, type = 'sine', to } of notes) {
    const start = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, start + length);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + length + 0.02);
  }
}

export const sfx = {
  /** A handful of clicks, slowing down like a die coming to rest. */
  roll(): void {
    const clicks = [0, 0.07, 0.15, 0.24, 0.35, 0.48, 0.63];
    play(
      clicks.map((at, i) => ({
        freq: 420 - i * 28 + (i % 2) * 60,
        at,
        length: 0.045,
        volume: 0.05,
        type: 'triangle' as const,
      })),
    );
  },
  /** Each square of a walk is a little higher than the last. */
  step(n: number): void {
    play([{ freq: 520 + n * 38, length: 0.07, volume: 0.045, type: 'triangle' }]);
  },
  leave(): void {
    play([{ freq: 380, to: 760, length: 0.22, volume: 0.06 }]);
  },
  capture(): void {
    play([
      { freq: 520, to: 140, length: 0.32, volume: 0.08, type: 'sawtooth' },
      { freq: 180, at: 0.05, length: 0.2, volume: 0.05, type: 'square' },
    ]);
  },
  home(): void {
    play([
      { freq: 660, length: 0.12 },
      { freq: 880, at: 0.09, length: 0.12 },
      { freq: 1320, at: 0.18, length: 0.24 },
    ]);
  },
  /** A bolt sliding back: the way home has opened. */
  unlock(): void {
    play([
      { freq: 300, length: 0.05, volume: 0.06, type: 'square' },
      { freq: 523, at: 0.07, length: 0.1 },
      { freq: 784, at: 0.15, length: 0.1 },
      { freq: 1047, at: 0.23, length: 0.22 },
    ]);
  },
  lose(): void {
    play([
      { freq: 330, length: 0.16, type: 'triangle' },
      { freq: 247, at: 0.14, length: 0.26, type: 'triangle' },
    ]);
  },
  turn(): void {
    play([
      { freq: 784, length: 0.1, volume: 0.05 },
      { freq: 1047, at: 0.09, length: 0.16, volume: 0.05 },
    ]);
  },
  win(): void {
    const tune = [523, 659, 784, 1047, 784, 1047];
    play(tune.map((freq, i) => ({ freq, at: i * 0.11, length: i === 5 ? 0.5 : 0.14, volume: 0.07 })));
  },
  /** A card slapped onto the table. */
  card(): void {
    play([
      { freq: 1500, to: 320, length: 0.05, volume: 0.05, type: 'triangle' },
      { freq: 190, at: 0.02, length: 0.07, volume: 0.06, type: 'sine' },
    ]);
  },
  /** The pack being dealt round the table. */
  deal(): void {
    play(
      Array.from({ length: 9 }, (_, i) => ({
        freq: 1300 - (i % 3) * 140,
        to: 380,
        at: i * 0.11,
        length: 0.045,
        volume: 0.04,
        type: 'triangle' as const,
      })),
    );
  },
  /** A card of the wrong suit: the round stops dead. */
  thulla(): void {
    play([
      { freq: 440, to: 110, length: 0.36, volume: 0.09, type: 'sawtooth' },
      { freq: 233, at: 0.04, length: 0.3, volume: 0.06, type: 'square' },
      { freq: 92, at: 0.1, length: 0.34, volume: 0.08, type: 'sine' },
    ]);
  },
  /** Cards swept off the table. */
  sweep(): void {
    play([{ freq: 300, to: 900, length: 0.2, volume: 0.035, type: 'triangle' }]);
  },
};
