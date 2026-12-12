import { useEffect, useLayoutEffect, useRef } from 'react';
import type { BoardProps } from '../board/Board';
import { Stage, type StageProps, type Target } from './stage';

export interface Board3DProps extends BoardProps {
  dice?: { value: number | null; rolls: number };
  /** Colour id of the player whose turn it is. */
  turnColor?: string | null;
  /** Lobby preview: the camera circles the board. */
  showcase?: boolean;
  /** The scene could not start, or cannot keep up. */
  onFail: (reason: 'unsupported' | 'slow' | 'lost') => void;
}

/**
 * The board as a 3D scene. The canvas fills the whole window, behind the rest
 * of the page; this component's own box says where on it the board should sit.
 */
export default function Board3D(props: Board3DProps) {
  const { onPick, onFail, movable } = props;
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<Stage | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const fail = useRef(onFail);
  fail.current = onFail;

  useEffect(() => {
    const boxEl = box.current!;
    const canvasEl = canvas.current!;
    let made: Stage;
    try {
      made = new Stage(canvasEl, {
        onTargets(targets: Target[]) {
          // Runs every frame: move the buttons directly, without a render.
          for (const target of targets) {
            const button = buttons.current.get(target.id);
            if (!button) continue;
            const size = Math.max(44, target.r * 2.3);
            button.style.width = button.style.height = `${size}px`;
            button.style.transform = `translate(${target.x - size / 2}px, ${target.y - size / 2}px)`;
          }
        },
        onFail: (reason) => fail.current(reason),
      });
    } catch (error) {
      console.warn('3D board unavailable', error);
      fail.current('unsupported');
      return;
    }
    stage.current = made;

    const measure = () => {
      const rect = boxEl.getBoundingClientRect();
      const frame = canvasEl.getBoundingClientRect();
      made.setViewport(frame.width, frame.height, {
        left: rect.left - frame.left,
        top: rect.top - frame.top,
        width: rect.width,
        height: rect.height,
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(boxEl);
    observer.observe(canvasEl);
    window.addEventListener('resize', measure);
    measure();

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
      stage.current = null;
      made.dispose();
    };
  }, []);

  // Hand every change to the scene. Runs after the effect above on mount.
  const stageProps: StageProps = {
    arms: props.arms,
    homeSeat: props.homeSeat,
    tall: props.tall,
    seatColors: props.seatColors,
    tokens: props.tokens,
    moving: props.moving,
    leaping: props.leaping,
    flying: props.flying,
    glide: props.glide,
    movable: props.movable,
    activeSeat: props.activeSeat,
    stars: props.stars,
    locked: props.locked,
    effects: props.effects,
    dice: props.dice,
    turnColor: props.turnColor,
    showcase: props.showcase,
  };
  useLayoutEffect(() => {
    stage.current?.setProps(stageProps);
  });
  useEffect(() => {
    // The scene is created in an effect, so the first props go in here.
    stage.current?.setProps(stageProps);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="board3d" ref={box}>
      <canvas ref={canvas} className="board3d-canvas" role="img" aria-label={`Ludo board with ${props.arms} arms`} />
      {movable && onPick && (
        <div className="board3d-picks">
          {props.tokens
            .filter((token) => movable.has(token.id))
            .map((token) => (
              <button
                key={token.id}
                type="button"
                className="board3d-pick"
                aria-label={`Move token ${token.slot + 1}`}
                ref={(element) => {
                  if (element) buttons.current.set(token.id, element);
                  else buttons.current.delete(token.id);
                }}
                onClick={() => onPick(token.id)}
              />
            ))}
        </div>
      )}
    </div>
  );
}
