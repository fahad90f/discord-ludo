/**
 * The joke that plays when a token is captured.
 *
 * Any audio file put in client/src/assets/kill-sounds/ is bundled with the
 * game and played here, one per capture. While that folder holds none, a set
 * of built-in comic stingers plays instead; they are synthesised, like the
 * rest of the sound, so there is nothing to load.
 *
 * Everyone at the table hears the same one: which sound plays is worked out
 * from the capture itself, not from a random number.
 */

import { audio } from './sound';
import { getState } from './store';

const files = import.meta.glob('../assets/kill-sounds/*.{mp3,ogg,oga,opus,wav,m4a,aac,webm,flac}', {
  eager: true,
  query: '?url',
  import: 'default',
}) as Record<string, string>;

/** The clips in the folder, in file-name order. */
export const CLIPS: string[] = Object.keys(files)
  .sort()
  .map((key) => files[key]);

/** A clip longer than this is faded out, so one joke does not run into the next. */
const MAX_CLIP = 7;
const CLIP_VOLUME = 0.85;
const STINGER_VOLUME = 0.9;

// ----- building blocks ----------------------------------------------------------

type Ctx = BaseAudioContext;

interface Tone {
  at: number;
  length: number;
  freq: number;
  /** Glide to this frequency over the note. */
  to?: number;
  type?: OscillatorType;
  volume?: number;
  attack?: number;
  release?: number;
  /** Wobble: times a second, and how many Hz either way. */
  vibrato?: [rate: number, depth: number];
}

function envelope(gain: AudioParam, start: number, length: number, volume: number, attack = 0.012, release = 0.05): void {
  const rise = Math.min(attack, length / 2);
  const fall = Math.min(release, length / 2);
  gain.setValueAtTime(0, start);
  gain.linearRampToValueAtTime(volume, start + rise);
  gain.setValueAtTime(volume, start + length - fall);
  gain.linearRampToValueAtTime(0, start + length);
}

function tone(ctx: Ctx, out: AudioNode, t0: number, note: Tone): void {
  const start = t0 + note.at;
  const osc = ctx.createOscillator();
  osc.type = note.type ?? 'sine';
  osc.frequency.setValueAtTime(note.freq, start);
  if (note.to) osc.frequency.exponentialRampToValueAtTime(note.to, start + note.length);
  if (note.vibrato) {
    const lfo = ctx.createOscillator();
    const depth = ctx.createGain();
    lfo.frequency.value = note.vibrato[0];
    depth.gain.value = note.vibrato[1];
    lfo.connect(depth).connect(osc.frequency);
    lfo.start(start);
    lfo.stop(start + note.length + 0.05);
  }
  const gain = ctx.createGain();
  envelope(gain.gain, start, note.length, note.volume ?? 0.15, note.attack, note.release);
  osc.connect(gain).connect(out);
  osc.start(start);
  osc.stop(start + note.length + 0.05);
}

const noiseBuffers = new WeakMap<Ctx, AudioBuffer>();

function noiseOf(ctx: Ctx): AudioBuffer {
  let buffer = noiseBuffers.get(ctx);
  if (!buffer) {
    buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // A fixed sequence, so a stinger sounds the same every time.
    let seed = 22222;
    for (let i = 0; i < data.length; i++) {
      seed = (seed * 16807) % 2147483647;
      data[i] = (seed / 2147483647) * 2 - 1;
    }
    noiseBuffers.set(ctx, buffer);
  }
  return buffer;
}

function noise(ctx: Ctx, out: AudioNode, t0: number, at: number, length: number, volume: number, attack = 0.004, release = 0.05): void {
  const start = t0 + at;
  const source = ctx.createBufferSource();
  source.buffer = noiseOf(ctx);
  source.loop = true;
  const gain = ctx.createGain();
  envelope(gain.gain, start, length, volume, attack, release);
  source.connect(gain).connect(out);
  source.start(start);
  source.stop(start + length + 0.05);
}

/** A filter feeding `out`; play notes into what this returns. */
function filter(ctx: Ctx, out: AudioNode, type: BiquadFilterType, freq: number, q = 1): BiquadFilterNode {
  const node = ctx.createBiquadFilter();
  node.type = type;
  node.frequency.value = freq;
  node.Q.value = q;
  node.connect(out);
  return node;
}

/** One hit of a two-headed drum: `bass` is the deep side, otherwise the tight one. */
function drum(ctx: Ctx, out: AudioNode, t0: number, at: number, bass: boolean, volume = 1): void {
  if (bass) {
    tone(ctx, out, t0, { at, length: 0.3, freq: 150, to: 52, volume: 0.5 * volume, attack: 0.003, release: 0.2 });
    noise(ctx, filter(ctx, out, 'lowpass', 500), t0, at, 0.05, 0.25 * volume);
  } else {
    tone(ctx, out, t0, { at, length: 0.07, freq: 520, to: 330, type: 'triangle', volume: 0.22 * volume, attack: 0.002, release: 0.05 });
    noise(ctx, filter(ctx, out, 'bandpass', 2400, 1.2), t0, at, 0.045, 0.3 * volume, 0.002, 0.035);
  }
}

// ----- the built-in stingers ------------------------------------------------------

/** Draws one stinger starting at `t0` and returns how long it lasts, in seconds. */
export type Stinger = (ctx: Ctx, out: AudioNode, t0: number) => number;

/** The sad trombone: three notes down and a long one that sags. */
const wahWah: Stinger = (ctx, out, t0) => {
  const notes = [233, 220, 208];
  notes.forEach((freq, i) => {
    const mouth = filter(ctx, out, 'lowpass', 1500, 4);
    mouth.frequency.setValueAtTime(1500, t0 + i * 0.3);
    mouth.frequency.exponentialRampToValueAtTime(420, t0 + i * 0.3 + 0.26);
    tone(ctx, mouth, t0, { at: i * 0.3, length: 0.27, freq, to: freq * 0.97, type: 'sawtooth', volume: 0.2 });
  });
  const mouth = filter(ctx, out, 'lowpass', 1500, 4);
  mouth.frequency.setValueAtTime(1500, t0 + 0.9);
  mouth.frequency.exponentialRampToValueAtTime(300, t0 + 1.9);
  tone(ctx, mouth, t0, { at: 0.9, length: 1.05, freq: 196, to: 138, type: 'sawtooth', volume: 0.22, release: 0.3, vibrato: [5.5, 7] });
  return 2;
};

/** A slide whistle falling, a thud, and a spring. */
const slideAndSplat: Stinger = (ctx, out, t0) => {
  tone(ctx, out, t0, { at: 0, length: 0.6, freq: 1500, to: 240, volume: 0.2, vibrato: [9, 14], release: 0.03 });
  tone(ctx, out, t0, { at: 0.6, length: 0.22, freq: 130, to: 44, volume: 0.5, attack: 0.003, release: 0.15 });
  noise(ctx, filter(ctx, out, 'lowpass', 1100), t0, 0.6, 0.12, 0.4);
  tone(ctx, out, t0, { at: 0.74, length: 0.5, freq: 170, to: 320, type: 'triangle', volume: 0.16, vibrato: [21, 60], release: 0.3 });
  return 1.3;
};

/** A cartoon spring, twice, the second one higher. */
const boing: Stinger = (ctx, out, t0) => {
  tone(ctx, out, t0, { at: 0, length: 0.55, freq: 120, to: 260, type: 'triangle', volume: 0.26, vibrato: [24, 70], release: 0.35 });
  tone(ctx, out, t0, { at: 0.42, length: 0.7, freq: 180, to: 420, type: 'triangle', volume: 0.24, vibrato: [27, 95], release: 0.5 });
  return 1.2;
};

/** A dhol fill that ends on a big hit and a whoop. */
const dholFill: Stinger = (ctx, out, t0) => {
  const beat = 0.105;
  // dha - na - dha dha - na | tirakita DHA
  const pattern: [number, boolean, number][] = [
    [0, true, 1],
    [1, false, 0.8],
    [2, false, 0.6],
    [3, true, 0.9],
    [4, true, 0.7],
    [5, false, 0.9],
    [6, false, 0.6],
    [7, false, 0.7],
    [7.5, false, 0.8],
    [8, false, 0.9],
    [8.5, false, 1],
    [9.5, true, 1.3],
  ];
  for (const [step, bass, volume] of pattern) drum(ctx, out, t0, step * beat, bass, volume);
  const end = 9.5 * beat;
  drum(ctx, out, t0, end, false, 1.2);
  noise(ctx, filter(ctx, out, 'highpass', 5000), t0, end, 0.5, 0.14, 0.004, 0.45);
  tone(ctx, out, t0, { at: end + 0.16, length: 0.2, freq: 520, to: 1250, volume: 0.13 });
  tone(ctx, out, t0, { at: end + 0.4, length: 0.26, freq: 620, to: 1500, volume: 0.13 });
  return end + 0.75;
};

/** The playground taunt, through a nose. */
const nyahNyah: Stinger = (ctx, out, t0) => {
  const nose = filter(ctx, out, 'bandpass', 1150, 2.2);
  const G = 392;
  const E = 330;
  const A = 440;
  const tune: [number, number, number][] = [
    [0, 0.2, G],
    [0.22, 0.2, G],
    [0.44, 0.2, E],
    [0.66, 0.11, A],
    [0.78, 0.2, G],
    [1.0, 0.42, E],
  ];
  for (const [at, length, freq] of tune) {
    tone(ctx, nose, t0, { at, length, freq: freq * 0.94, to: freq, type: 'square', volume: 0.3, vibrato: [6, 5], release: 0.04 });
    tone(ctx, nose, t0, { at, length, freq: freq * 1.88, to: freq * 2, type: 'sawtooth', volume: 0.1, release: 0.04 });
  }
  return 1.5;
};

/** A wedding-band flourish on a reedy horn, ending in a trill and a droop. */
const bandBaaja: Stinger = (ctx, out, t0) => {
  const reed = filter(ctx, out, 'bandpass', 1500, 1.4);
  const run = [523, 587, 659, 784, 1047];
  run.forEach((freq, i) => {
    tone(ctx, reed, t0, { at: i * 0.085, length: 0.08, freq, type: 'sawtooth', volume: 0.22, attack: 0.005, release: 0.02 });
  });
  tone(ctx, reed, t0, { at: 0.44, length: 0.55, freq: 1047, type: 'sawtooth', volume: 0.24, vibrato: [11, 55], release: 0.05 });
  tone(ctx, reed, t0, { at: 0.99, length: 0.4, freq: 1047, to: 392, type: 'sawtooth', volume: 0.22, release: 0.2 });
  drum(ctx, out, t0, 0.44, true, 0.9);
  return 1.45;
};

/** A truck's two-tone air horn bearing down, then the bump. */
const truckHorn: Stinger = (ctx, out, t0) => {
  const horn = filter(ctx, out, 'lowpass', 1800, 1.5);
  const blast = (at: number, length: number) => {
    for (const freq of [311, 370, 466]) {
      tone(ctx, horn, t0, { at, length, freq, to: freq * 0.985, type: 'sawtooth', volume: 0.1, attack: 0.03, release: 0.06 });
    }
  };
  blast(0, 0.16);
  blast(0.24, 0.62);
  tone(ctx, out, t0, { at: 0.9, length: 0.25, freq: 120, to: 40, volume: 0.5, attack: 0.003, release: 0.18 });
  noise(ctx, filter(ctx, out, 'lowpass', 2600), t0, 0.9, 0.3, 0.3, 0.004, 0.26);
  return 1.25;
};

/** Ha ha ha ha haa: a cackle that runs downhill. */
const cackle: Stinger = (ctx, out, t0) => {
  const mouth = ctx.createGain();
  mouth.connect(filter(ctx, out, 'bandpass', 850, 3));
  mouth.connect(filter(ctx, out, 'bandpass', 1350, 4));
  const breath = filter(ctx, out, 'bandpass', 1700, 1);
  const pitches = [470, 430, 390, 350, 300];
  pitches.forEach((freq, i) => {
    const at = i * 0.17;
    const length = i === pitches.length - 1 ? 0.34 : 0.11;
    noise(ctx, breath, t0, at, 0.035, 0.12, 0.004, 0.02);
    tone(ctx, mouth, t0, { at: at + 0.025, length, freq, to: freq * 0.8, type: 'sawtooth', volume: 0.5, attack: 0.008, release: 0.05 });
  });
  return 1.15;
};

/** The same stinger, louder or quieter. */
function at(level: number, draw: Stinger): Stinger {
  return (ctx, out, t0) => {
    const gain = ctx.createGain();
    gain.gain.value = level;
    gain.connect(out);
    return draw(ctx, gain, t0);
  };
}

// Levels measured from a render of each, so that no joke is much louder than the next.
export const STINGERS: Stinger[] = [
  at(1.6, wahWah),
  at(0.75, dholFill),
  at(2, nyahNyah),
  slideAndSplat,
  at(1.15, bandBaaja),
  at(1.8, cackle),
  truckHorn,
  at(1.3, boing),
];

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

/** Fetch the clips ahead of the first capture, so it does not have to wait. */
export function warmKillSounds(): void {
  if (CLIPS.length === 0) return;
  const ctx = audio();
  if (!ctx) return;
  for (const url of CLIPS) void load(ctx, url);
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
 * Play the joke for a capture. `pick` is any whole number worked out from the
 * capture, the same for everyone watching it.
 */
export function playKillSound(pick: number): void {
  const ctx = audio();
  if (!ctx) return;
  hushKillSound();

  const count = CLIPS.length > 0 ? CLIPS.length : STINGERS.length;
  let index = Math.abs(pick) % count;
  // Never the same joke twice running.
  if (index === lastIndex && count > 1) index = (index + 1) % count;
  lastIndex = index;

  const gain = ctx.createGain();
  gain.connect(ctx.destination);

  if (CLIPS.length === 0) {
    gain.gain.value = STINGER_VOLUME;
    const start = ctx.currentTime + 0.14;
    const length = STINGERS[index](ctx, gain, start);
    const mine = { gain, stop: () => {} };
    playing = mine;
    setTimeout(() => {
      if (playing === mine) playing = null;
      gain.disconnect();
    }, (0.14 + length + 0.3) * 1000);
    return;
  }

  const mine = { gain, stop: (_at: number) => {} };
  playing = mine;
  void load(ctx, CLIPS[index]).then((buffer) => {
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

    const start = ctx.currentTime + 0.05;
    const length = Math.min(buffer.duration, MAX_CLIP);
    gain.gain.setValueAtTime(CLIP_VOLUME, start);
    if (buffer.duration > MAX_CLIP) {
      gain.gain.setValueAtTime(CLIP_VOLUME, start + length - 0.6);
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
}
