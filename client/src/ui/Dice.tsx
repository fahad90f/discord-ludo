import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { paletteOf } from '../lib/colors';

/** Which grid cells (0-8, row by row) carry a pip on each face. */
const PIPS: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

/** Cube rotation (x, y in degrees) that turns each face toward the viewer. */
const FACING: Record<number, [number, number]> = {
  1: [0, 0],
  2: [0, -90],
  3: [-90, 0],
  4: [90, 0],
  5: [0, 90],
  6: [0, 180],
};

interface DiceProps {
  value: number | null;
  /** Changes on every roll, including repeats of the same number. */
  rolls: number;
  /** Colour id of the player whose turn it is. */
  color: string | null;
  /** The viewer may roll now. */
  ready: boolean;
  /** A roll was requested and has not come back yet. */
  waiting: boolean;
  onRoll: () => void;
}

export function Dice({ value, rolls, color, ready, waiting, onRoll }: DiceProps) {
  // Whole turns are added on every roll so the cube always tumbles forward,
  // even when the same number comes up twice.
  const turns = useRef({ x: 0, y: 0, rolls });
  const [spin, setSpin] = useState<[number, number]>(() => FACING[value ?? 1]);

  useEffect(() => {
    const [fx, fy] = FACING[value ?? 1];
    if (rolls !== turns.current.rolls) {
      turns.current = { x: turns.current.x + 2, y: turns.current.y + 1 + (rolls % 2), rolls };
    }
    setSpin([fx + turns.current.x * 360, fy + turns.current.y * 360]);
  }, [value, rolls]);

  const palette = paletteOf(color);
  const style = { '--pip': palette.deep, '--glow': palette.main } as CSSProperties;

  return (
    <button
      type="button"
      className={`dice${ready ? ' is-ready' : ''}${waiting ? ' is-waiting' : ''}`}
      style={style}
      disabled={!ready}
      onClick={onRoll}
      aria-label={ready ? 'Roll the dice' : value ? `Dice shows ${value}` : 'Dice'}
    >
      <span className="dice-scene">
        <span className="dice-tilt">
          <span className="dice-cube" style={{ transform: `rotateX(${spin[0]}deg) rotateY(${spin[1]}deg)` }}>
            {[1, 2, 3, 4, 5, 6].map((face) => (
              <span key={face} className={`dice-side dice-side-${face}`}>
                <span className="dice-face">
                  {Array.from({ length: 9 }, (_, i) => (
                    <i key={i} className={PIPS[face].includes(i) ? 'pip' : undefined} />
                  ))}
                </span>
              </span>
            ))}
          </span>
        </span>
      </span>
    </button>
  );
}
