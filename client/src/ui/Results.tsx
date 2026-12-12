import type { CSSProperties } from 'react';
import type { Member } from '../../../shared/protocol';
import type { GameState } from '../../../shared/rules';
import { paletteOf } from '../lib/colors';
import { send } from '../lib/net';
import { Avatar } from './Avatar';
import { ORDINAL } from './Game';
import { CrownIcon, SwordIcon } from './Icons';

interface ResultsProps {
  game: GameState;
  members: Map<string, Member>;
  isHost: boolean;
  meId: string | null;
}

export function Results({ game, members, isHost, meId }: ResultsProps) {
  const ranked = [...game.players].sort((a, b) => (a.place ?? 99) - (b.place ?? 99));
  const winner = ranked[0];
  const winnerName = winner.id === meId ? 'You' : (members.get(winner.id)?.name ?? 'Player');

  return (
    <div className="overlay overlay-results">
      <div className="sheet results" role="dialog" aria-modal="true" aria-label="Results">
        <span className="results-crown" style={{ color: paletteOf(winner.color).main }}>
          <CrownIcon />
        </span>
        <h2>
          {winnerName} {winner.id === meId ? 'win' : 'wins'}!
        </h2>
        {game.rules.mode === 'arrow' && <p className="results-mode">Arrow mode: first token home</p>}
        <ol className="ranking">
          {ranked.map((player) => {
            const member = members.get(player.id);
            return (
              <li key={player.id} style={{ '--c': paletteOf(player.color).main } as CSSProperties}>
                <span className="rank">{ORDINAL[player.place ?? 0]}</span>
                <span className="rank-avatar">
                  <Avatar member={member} color={player.color} />
                </span>
                <span className="rank-name">{player.id === meId ? 'You' : (member?.name ?? 'Player')}</span>
                {player.kills !== undefined && (
                  <span className="rank-kills" aria-label={`${player.kills} captured`}>
                    <SwordIcon /> {player.kills}
                  </span>
                )}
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
