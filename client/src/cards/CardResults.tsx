import type { CSSProperties } from 'react';
import type { BhabhiView } from '../../../shared/bhabhi';
import type { Member } from '../../../shared/protocol';
import { paletteOf } from '../lib/colors';
import { send } from '../lib/net';
import { Avatar } from '../ui/Avatar';
import { ORDINAL } from '../ui/Game';
import { PlayingCard } from './PlayingCard';

interface CardResultsProps {
  table: BhabhiView;
  members: Map<string, Member>;
  isHost: boolean;
  meId: string | null;
}

/** Who got away, in order, and who was left holding the cards. */
export function CardResults({ table, members, isHost, meId }: CardResultsProps) {
  const ranked = [...table.players].sort((a, b) => a.place - b.place);
  const loser = table.bhabhi === null ? ranked[ranked.length - 1] : table.players[table.bhabhi];
  const name = (id: string) => (id === meId ? 'You' : (members.get(id)?.name ?? 'Player'));
  const left = loser.hand ?? [];

  return (
    <div className="overlay overlay-results">
      <div className="sheet results card-results" role="dialog" aria-modal="true" aria-label="Results">
        <span className="bhabhi-stamp" style={{ '--c': paletteOf(loser.color).main } as CSSProperties}>
          Bhabhi
        </span>
        <h2>
          {name(loser.id)} {loser.id === meId ? 'are' : 'is'} the Bhabhi!
        </h2>
        <p className="results-mode">
          Left holding {loser.count} {loser.count === 1 ? 'card' : 'cards'}
        </p>
        {left.length > 0 && (
          <div className="leftover" aria-hidden="true">
            {left.slice(0, 16).map((card) => (
              <PlayingCard key={card} card={card} />
            ))}
            {left.length > 16 && <span className="leftover-more">+{left.length - 16}</span>}
          </div>
        )}
        <ol className={`ranking${ranked.length > 4 ? ' is-long' : ''}`}>
          {ranked.map((player) => {
            const lost = player === loser;
            return (
              <li key={player.id} className={lost ? 'is-bhabhi' : undefined} style={{ '--c': paletteOf(player.color).main } as CSSProperties}>
                <span className="rank">{lost ? 'Out' : ORDINAL[player.place]}</span>
                <span className="rank-avatar">
                  <Avatar member={members.get(player.id)} color={player.color} />
                </span>
                <span className="rank-name">{name(player.id)}</span>
                <span className="rank-kills">{lost ? 'Bhabhi' : 'Safe'}</span>
              </li>
            );
          })}
        </ol>
        {isHost ? (
          <div className="sheet-actions">
            <button type="button" className="secondary" onClick={() => send({ type: 'lobby' })}>
              Lobby
            </button>
            <button type="button" className="primary" onClick={() => send({ type: 'start' })}>
              Play again
            </button>
          </div>
        ) : (
          <p className="waiting">Waiting for the host…</p>
        )}
      </div>
    </div>
  );
}
