import { type CSSProperties, memo, useId, useMemo } from 'react';
import { homeStep } from '../../../shared/board';
import { TIMING } from '../../../shared/timing';
import { paletteOf } from '../lib/colors';
import type { Effect } from '../lib/store';
import {
  BOARD_ROUNDING,
  type BoardGeometry,
  type Pt,
  YARD_ROUNDING,
  buildBoard,
  homePoint,
  points,
  squareKey,
  tokenPoint,
} from './geometry';

export interface BoardToken {
  id: string;
  seat: number;
  /** The token's own number, 0-3: picks its yard slot and home spot. */
  slot: number;
  step: number;
  color: string;
}

interface BoardProps {
  arms: number;
  /** The seat drawn nearest the viewer. */
  homeSeat: number;
  /** Portrait layout: the six-arm board is turned to stand on a point. */
  tall: boolean;
  /** Colour id of each arm, null for arms nobody sits at. */
  seatColors: (string | null)[];
  tokens: BoardToken[];
  /** Token ids in drawing order, last on top. */
  order?: string[];
  moving?: string | null;
  leaping?: boolean;
  flying?: string[];
  glide?: Record<string, number>;
  movable?: ReadonlySet<string>;
  onPick?: (id: string) => void;
  activeSeat?: number | null;
  /** Draw the star squares (off when safe squares are disabled). */
  stars: boolean;
  effects?: Effect[];
}

const STAR = (() => {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 0.3 : 0.125;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    pts.push(`${(Math.cos(a) * r).toFixed(3)},${(Math.sin(a) * r).toFixed(3)}`);
  }
  return pts.join(' ');
})();

// ----- the board itself: drawn once per layout ---------------------------------

interface BaseProps {
  board: BoardGeometry;
  seatColors: (string | null)[];
  stars: boolean;
  /** Id of the drop-shadow filter for the board's base. */
  shadow: string;
}

const BoardBase = memo(function BoardBase({ board, seatColors, stars, shadow }: BaseProps) {
  const palette = (arm: number) => paletteOf(seatColors[arm]);

  return (
    <g>
      <polygon
        className="board-base"
        filter={`url(#${shadow})`}
        points={points(board.outline)}
        strokeWidth={BOARD_ROUNDING * 2}
        strokeLinejoin="round"
      />

      {board.yards.map((yard, arm) => {
        const p = palette(arm);
        const taken = seatColors[arm] !== null;
        return (
          <g key={arm}>
            <polygon
              points={points(yard.shape)}
              fill={p.main}
              stroke={p.main}
              strokeWidth={YARD_ROUNDING * 2}
              strokeLinejoin="round"
            />
            <circle cx={yard.center.x} cy={yard.center.y} r={yard.radius} fill="#fff" opacity={taken ? 1 : 0.7} />
            {yard.slots.map((slot, i) => (
              <circle
                key={i}
                cx={slot.x}
                cy={slot.y}
                r={0.43}
                fill={p.soft}
                stroke={p.main}
                strokeOpacity={0.35}
                strokeWidth={0.05}
              />
            ))}
          </g>
        );
      })}

      {board.cells.map((cell) => {
        const p = palette(cell.arm);
        const filled = cell.kind === 'start' || cell.kind === 'home';
        return (
          <g key={cell.key} transform={`translate(${cell.x.toFixed(3)} ${cell.y.toFixed(3)}) rotate(${cell.rot.toFixed(2)})`}>
            <rect
              className={filled ? 'cell-filled' : 'cell'}
              x={-0.46}
              y={-0.46}
              width={0.92}
              height={0.92}
              rx={0.17}
              fill={filled ? p.main : undefined}
            />
            {stars && (cell.kind === 'star' || cell.kind === 'start') && (
              <polygon
                points={STAR}
                transform={`rotate(${(-cell.rot).toFixed(2)})`}
                className={cell.kind === 'start' ? 'star star-on-colour' : 'star'}
              />
            )}
            {cell.kind === 'gate' && (
              // Points down the home column this square leads into.
              <path d="M0.2 -0.2 L-0.16 0 L0.2 0.2" className="gate" stroke={p.main} />
            )}
          </g>
        );
      })}

      {board.triangles.map((triangle, arm) => (
        <polygon key={arm} className="centre" points={points(triangle)} fill={palette(arm).main} />
      ))}
      <circle className="centre-dot" r={0.36} />
    </g>
  );
});

// ----- tokens ------------------------------------------------------------------

interface Placement extends Pt {
  scale: number;
}

/** Offsets for tokens sharing one square, so every one stays visible. */
function stackSpot(count: number, i: number): Placement {
  if (count === 2) return { x: i === 0 ? -0.2 : 0.2, y: 0, scale: 0.78 };
  if (count === 3) {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / 3;
    return { x: Math.cos(a) * 0.23, y: Math.sin(a) * 0.23, scale: 0.7 };
  }
  if (count === 4) return { x: i % 2 === 0 ? -0.21 : 0.21, y: i < 2 ? -0.21 : 0.21, scale: 0.66 };
  const a = (i * 2 * Math.PI) / count;
  return { x: Math.cos(a) * 0.27, y: Math.sin(a) * 0.27, scale: 0.58 };
}

function placeTokens(
  board: BoardGeometry,
  tokens: BoardToken[],
  moving: string | null | undefined,
): Map<string, Placement> {
  const home = homeStep(board.arms);
  const squares = new Map<string, string[]>();
  for (const token of tokens) {
    // A token in mid-walk passes over squares without disturbing them.
    if (token.id === moving) continue;
    const key = squareKey(board.arms, token.seat, token.step);
    if (!key) continue;
    const list = squares.get(key);
    if (list) list.push(token.id);
    else squares.set(key, [token.id]);
  }

  // Finished tokens of a colour sit side by side, centred as a group.
  const finished = new Map<number, string[]>();
  for (const token of tokens) {
    if (token.step !== home) continue;
    const list = finished.get(token.seat);
    if (list) list.push(token.id);
    else finished.set(token.seat, [token.id]);
  }

  const placed = new Map<string, Placement>();
  for (const token of tokens) {
    if (token.step === home) {
      const group = finished.get(token.seat)!;
      const spot = homePoint(board, token.seat, group.indexOf(token.id), group.length);
      placed.set(token.id, { ...spot, scale: 0.6 });
      continue;
    }
    const base = tokenPoint(board, token.seat, token.step, token.slot);
    const key = token.id === moving ? null : squareKey(board.arms, token.seat, token.step);
    const sharing = key ? squares.get(key)! : null;
    if (sharing && sharing.length > 1) {
      const spot = stackSpot(sharing.length, sharing.indexOf(token.id));
      placed.set(token.id, { x: base.x + spot.x, y: base.y + spot.y, scale: spot.scale });
    } else {
      placed.set(token.id, { ...base, scale: 1 });
    }
  }
  return placed;
}

export function Board({
  arms,
  homeSeat,
  tall,
  seatColors,
  tokens,
  order,
  moving,
  leaping,
  flying,
  glide,
  movable,
  onPick,
  activeSeat,
  stars,
  effects,
}: BoardProps) {
  const shine = useId();
  const shadow = useId();
  // The viewer's own arm points down (so their yard is bottom-left). In
  // portrait the six-arm board is turned 30 degrees: it then stands taller
  // than wide, with the viewer's yard at the bottom.
  const rotation = (arms === 6 && tall ? 60 : 90) - homeSeat * (360 / arms);
  const board = useMemo(() => buildBoard(arms, rotation), [arms, rotation]);
  const placed = useMemo(() => placeTokens(board, tokens, moving), [board, tokens, moving]);

  const sorted = useMemo(() => {
    if (!order || order.length === 0) return tokens;
    const rank = new Map(order.map((id, i) => [id, i]));
    return [...tokens].sort((a, b) => (rank.get(a.id) ?? -1) - (rank.get(b.id) ?? -1));
  }, [tokens, order]);

  const { x, y, w, h } = board.viewBox;
  const active = activeSeat != null ? board.yards[activeSeat] : null;

  return (
    <svg
      className="board"
      viewBox={`${x.toFixed(3)} ${y.toFixed(3)} ${w.toFixed(3)} ${h.toFixed(3)}`}
      role="img"
      aria-label={`Ludo board with ${arms} arms`}
    >
      <defs>
        <radialGradient id={shine} cx="34%" cy="28%" r="75%">
          <stop offset="0" stopColor="#fff" stopOpacity="0.6" />
          <stop offset="0.55" stopColor="#fff" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.14" />
        </radialGradient>
        <filter id={shadow} x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="0.22" stdDeviation="0.32" floodColor="#000" floodOpacity="0.5" />
        </filter>
      </defs>

      <BoardBase board={board} seatColors={seatColors} stars={stars} shadow={shadow} />

      {active && (
        <circle
          key={activeSeat}
          className="yard-ring"
          cx={active.center.x}
          cy={active.center.y}
          r={active.radius + 0.16}
        />
      )}

      <g>
        {sorted.map((token) => {
          const spot = placed.get(token.id)!;
          const p = paletteOf(token.color);
          const isMoving = moving === token.id;
          const classes = [
            'token',
            isMoving && (leaping ? 'is-leaping' : 'is-walking'),
            flying?.includes(token.id) && 'is-flying',
            movable?.has(token.id) && 'is-movable',
          ]
            .filter(Boolean)
            .join(' ');
          const style = {
            transform: `translate(${spot.x.toFixed(3)}px, ${spot.y.toFixed(3)}px) scale(${spot.scale})`,
            '--glide': `${glide?.[token.id] ?? TIMING.land}ms`,
          } as CSSProperties;
          return (
            <g key={token.id} className={classes} style={style}>
              <g className="token-body">
                <ellipse className="token-shadow" cx={0.02} cy={0.08} rx={0.38} ry={0.36} />
                <circle className="token-rim" r={0.37} />
                <circle r={0.285} fill={p.main} />
                <circle r={0.285} fill={`url(#${shine})`} />
                <circle r={0.1} fill={p.deep} opacity={0.55} />
              </g>
              <circle className="token-ping" r={0.4} stroke={p.main} />
            </g>
          );
        })}
      </g>

      <g>
        {effects?.map((fx) => {
          const at = tokenPoint(board, fx.seat, fx.step, 1);
          const color = paletteOf(fx.color).main;
          return (
            <g key={fx.id} className={`fx fx-${fx.kind}`} transform={`translate(${at.x.toFixed(3)} ${at.y.toFixed(3)})`}>
              <circle className="fx-ring" r={0.5} stroke={color} />
              {Array.from({ length: 8 }, (_, i) => (
                <circle
                  key={i}
                  className="fx-dot"
                  r={0.09}
                  fill={i % 2 === 0 ? color : '#fff'}
                  style={{ '--angle': `${i * 45}deg` } as CSSProperties}
                />
              ))}
            </g>
          );
        })}
      </g>

      {movable && onPick && (
        <g>
          {tokens
            .filter((token) => movable.has(token.id))
            .map((token) => {
              const spot = placed.get(token.id)!;
              return (
                <circle
                  key={token.id}
                  className="token-hit"
                  cx={spot.x}
                  cy={spot.y}
                  r={0.62}
                  role="button"
                  tabIndex={0}
                  aria-label={`Move token ${token.slot + 1}`}
                  onClick={() => onPick(token.id)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onPick(token.id);
                    }
                  }}
                />
              );
            })}
        </g>
      )}
    </svg>
  );
}
