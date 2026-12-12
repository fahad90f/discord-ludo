import { Suspense, lazy } from 'react';
import { leave3d, useApp } from '../lib/store';
import { Board, type BoardProps } from './Board';

// The 3D scene and its library are a separate download, fetched when first needed.
const Board3D = lazy(() => import('../board3d/Board3D'));

interface BoardViewProps extends BoardProps {
  dice?: { value: number | null; rolls: number };
  /** Colour id of the player whose turn it is. */
  turnColor?: string | null;
  /** Lobby preview: in 3D the camera circles the board. */
  showcase?: boolean;
}

/** The board, in 3D or flat, whichever the player has on. */
export function BoardView({ dice, turnColor, showcase, ...board }: BoardViewProps) {
  const view = useApp((s) => s.view);
  if (view === '2d') return <Board {...board} />;
  return (
    <Suspense fallback={null}>
      <Board3D {...board} dice={dice} turnColor={turnColor} showcase={showcase} onFail={leave3d} />
    </Suspense>
  );
}
