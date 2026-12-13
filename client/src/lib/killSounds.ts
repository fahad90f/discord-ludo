/**
 * The joke that plays when a token is captured: a spoken line.
 *
 * Every audio file in client/src/assets/kill-sounds/ is bundled with the game
 * and one of them plays per capture. captions.json beside them holds the words
 * to show on screen for a file, where it has any.
 *
 * Everyone at the table hears the same line: which one plays is worked out
 * from the capture itself, not from a random number.
 */

import { audio } from './sound';
import { getState } from './store';

const files = import.meta.glob('../assets/kill-sounds/*.{mp3,ogg,oga,opus,wav,m4a,aac,webm,flac}', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

// Looked up rather than imported, so the game still builds if the file is deleted.
const captions: Record<string, string> =
  Object.values(
    import.meta.glob('../assets/kill-sounds/captions.json', { eager: true, import: 'default' }) as Record<string, Record<string, string>>,
  )[0] ?? {};

export interface KillLine {
  url: string;
  /** The words, for the screen; null for a file that captions.json does not list. */
  caption: string | null;
}

/** The lines in the folder, in file-name order. */
export const LINES: KillLine[] = Object.keys(files)
  .sort()
  .map((path) => {
    const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
    return { url: files[path], caption: captions[name] ?? null };
  });

/** A clip longer than this is faded out, so one joke does not run into the next. */
const MAX_CLIP = 7;
const VOLUME = 0.9;

// ----- playing --------------------------------------------------------------------

const buffers = new Map<string, Promise<AudioBuffer | null>>();

function load(ctx: AudioContext, url: string): Promise<AudioBuffer | null> {
  let pending = buffers.get(url);
  if (!pending) {
    pending = fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return response.arrayBuffer();
      })
      .then((data) => ctx.decodeAudioData(data))
      .catch((error) => {
        console.warn('Kill sound could not be loaded', url, error);
        return null;
      });
    buffers.set(url, pending);
  }
  return pending;
}

/** Fetch the lines ahead of the first capture, so it does not have to wait. */
export function warmKillSounds(): void {
  const ctx = audio();
  if (!ctx) return;
  for (const line of LINES) void load(ctx, line.url);
}

let playing: { gain: GainNode; stop: (at: number) => void } | null = null;
let lastIndex = -1;

/** Cut off whatever joke is still playing. */
export function hushKillSound(): void {
  const current = playing;
  playing = null;
  if (!current) return;
  try {
    const now = current.gain.context.currentTime;
    current.gain.gain.cancelScheduledValues(now);
    current.gain.gain.setValueAtTime(current.gain.gain.value, now);
    current.gain.gain.linearRampToValueAtTime(0, now + 0.08);
    current.stop(now + 0.1);
  } catch {
    // Already finished.
  }
}

/**
 * Play the line for a capture and return its words, if it has any. `pick` is
 * any whole number worked out from the capture, the same for everyone watching.
 * Lines whose words match `avoid` are passed over: the card game has no tokens
 * to joke about.
 */
export function playKillSound(pick: number, avoid?: RegExp): string | null {
  if (LINES.length === 0) return null;
  let index = Math.abs(pick) % LINES.length;
  for (let tries = 0; tries < LINES.length; tries++) {
    const words = LINES[index].caption;
    // Never the same line twice running.
    const fine = (index !== lastIndex || LINES.length === 1) && !(avoid && words && avoid.test(words));
    if (fine) break;
    index = (index + 1) % LINES.length;
  }
  lastIndex = index;
  const line = LINES[index];

  // With the sound off the words are still shown.
  const ctx = audio();
  if (!ctx) return line.caption;
  hushKillSound();

  const gain = ctx.createGain();
  gain.connect(ctx.destination);
  const mine = { gain, stop: (_at: number) => {} };
  playing = mine;
  void load(ctx, line.url).then((buffer) => {
    // Muted, or overtaken by the next capture, while it was loading.
    if (playing !== mine || getState().muted) return;
    if (!buffer) {
      playing = null;
      return;
    }
    // Clips come at any loudness; a limiter keeps the loud ones in check.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -16;
    limiter.ratio.value = 10;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.2;
    limiter.connect(gain);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(limiter);

    // A beat after the hit, so the line is not buried under it.
    const start = ctx.currentTime + 0.12;
    const length = Math.min(buffer.duration, MAX_CLIP);
    gain.gain.setValueAtTime(VOLUME, start);
    if (buffer.duration > MAX_CLIP) {
      gain.gain.setValueAtTime(VOLUME, start + length - 0.6);
      gain.gain.linearRampToValueAtTime(0, start + length);
    }
    source.start(start);
    source.stop(start + length + 0.02);
    mine.stop = (at) => source.stop(at);
    source.onended = () => {
      if (playing === mine) playing = null;
      gain.disconnect();
    };
  });
  return line.caption;
}
