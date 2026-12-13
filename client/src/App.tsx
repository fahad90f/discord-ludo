import { CardTable } from './cards/CardTable';
import { retry } from './lib/net';
import { useApp } from './lib/store';
import { Game } from './ui/Game';
import { Lobby, Logo } from './ui/Lobby';

export function App() {
  const status = useApp((s) => s.status);
  const error = useApp((s) => s.error);
  const hasRoom = useApp((s) => s.room !== null);
  const inGame = useApp((s) => s.game !== null);
  const atCards = useApp((s) => s.table !== null);

  if (status === 'error') {
    return (
      <div className="splash">
        <Logo />
        <h1>Something went wrong</h1>
        <p>{error}</p>
        <button type="button" className="primary" onClick={hasRoom ? retry : () => location.reload()}>
          Try again
        </button>
      </div>
    );
  }

  if (!hasRoom) {
    return (
      <div className="splash">
        <Logo />
        <p className="waiting">Setting up the board…</p>
      </div>
    );
  }

  return (
    <>
      {atCards ? <CardTable /> : inGame ? <Game /> : <Lobby />}
      {status === 'offline' && <div className="banner">Connection lost. Reconnecting…</div>}
    </>
  );
}
