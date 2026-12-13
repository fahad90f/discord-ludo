import { type CSSProperties, useCallback, useEffect, useMemo, useState } from 'react';
import { homeStep } from '../../../shared/board';
import type { Member } from '../../../shared/protocol';
import { type GameState, type PlayerState, mustKill } from '../../../shared/rules';
import type { BoardToken } from '../board/Board';
import { BoardView } from '../board/BoardView';
import { paletteOf } from '../lib/colors';
import { send } from '../lib/net';
import { graphics } from '../lib/graphics';
import { markPending, toggleMuted, toggleView, tokenId, useApp } from '../lib/store';
import { useTall } from '../lib/useTall';
import { Avatar } from './Avatar';
import { Confetti } from './Confetti';
import { Dice } from './Dice';
import { CrownIcon, CubeIcon, ExitIcon, EyeIcon, HelpIcon, LockIcon, SoundIcon } from './Icons';
import { Results } from './Results';
import { RulesSheet } from './RulesSheet';

export const ORDINAL = ['', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th'];

export function Game() {
  const game = useApp((s) => s.game)!;
  const room = useApp((s) => s.room)!;
  const meId = useApp((s) => s.meId);
  const animating = useApp((s) => s.animating);
  const pending = useApp((s) => s.pending);
  const moving = useApp((s) => s.moving);
  const leaping = useApp((s) => s.leaping);
  const flying = useApp((s) => s.flying);
  const order = useApp((s) => s.order);
  const glide = useApp((s) => s.glide);
  const dice = useApp((s) => s.dice);
  const deadline = useApp((s) => s.deadline);
  const effects = useApp((s) => s.effects);
  const muted = useApp((s) => s.muted);
  const view = useApp((s) => s.view);
  const tall = useTall();
  const [showRules, setShowRules] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);

  const members = useMemo(() => new Map(room.members.map((m) => [m.id, m])), [room.members]);
  const me = game.players.findIndex((p) => p.id === meId);
  const isHost = room.hostId === meId;
  const over = game.phase === 'over';
  const current = game.players[game.turn];
  const currentMember = members.get(current.id);
  const myTurn = me === game.turn && !over;
  const idle = !animating && !pending;
  const canRoll = myTurn && game.phase === 'roll' && idle;
  const canMove = myTurn && game.phase === 'move' && idle;
  const myMember = meId ? members.get(meId) : undefined;
  const watchers = room.members.filter((m) => !game.players.some((p) => p.id === m.id)).length;

  const tokens = useMemo<BoardToken[]>(
    () =>
      game.players.flatMap((player, p) =>
        player.tokens.map((step, slot) => ({
          id: tokenId(p, slot),
          seat: player.seat,
          slot,
          step,
          color: player.color,
        })),
      ),
    [game.players],
  );

  const seatKey = game.players.map((p) => `${p.seat}:${p.color}`).join(',');
  const seatColors = useMemo(() => {
    const colors: (string | null)[] = Array(game.arms).fill(null);
    for (const player of game.players) colors[player.seat] = player.color;
    return colors;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seatKey, game.arms]);

  // Arms whose player has yet to capture a token: their way home is shut.
  const lockKey = game.players.map((player, p) => (!over && player.place === null && mustKill(game, p) ? player.seat : '')).join(',');
  const locked = useMemo(() => {
    const arms: boolean[] = Array(game.arms).fill(false);
    for (const seat of lockKey.split(',')) if (seat !== '') arms[Number(seat)] = true;
    return arms;
  }, [lockKey, game.arms]);

  const movable = useMemo(
    () => (canMove ? new Set(game.movable.map((token) => tokenId(me, token))) : undefined),
    [canMove, game.movable, me],
  );

  const roll = useCallback(() => {
    if (!canRoll) return;
    markPending();
    send({ type: 'roll' });
  }, [canRoll]);

  const pick = useCallback(
    (id: string) => {
      if (!canMove) return;
      markPending();
      send({ type: 'move', token: Number(id.split(':')[1]) });
    },
    [canMove],
  );

  // Space or Enter rolls, wherever the focus happens to be.
  useEffect(() => {
    if (!canRoll) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      if (event.target instanceof HTMLElement && event.target.closest('button, a, input, [role="button"]')) return;
      event.preventDefault();
      roll();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canRoll, roll]);

  const who = myTurn ? 'Your turn' : `${currentMember?.name ?? 'Player'}'s turn`;
  let hint: string;
  if (over) hint = 'Game over';
  else if (animating || pending) hint = ' ';
  else if (game.phase === 'roll') hint = myTurn ? 'Tap the dice to roll' : 'Rolling…';
  else hint = myTurn ? `Pick a token to move ${game.die}` : 'Choosing a token…';

  const currentPalette = paletteOf(current.color);

  return (
    <div className={`game${view === '3d' ? ' is-3d' : ''}`} style={{ '--turn': currentPalette.main } as CSSProperties}>
      <aside className="players" aria-label="Players">
        {game.players.map((player, p) => (
          <PlayerCard
            key={player.id}
            game={game}
            player={player}
            member={members.get(player.id)}
            isMe={p === me}
            isTurn={p === game.turn && !over}
            // The countdown is only shown once the board has caught up.
            deadline={p === game.turn && !animating ? deadline : null}
            turnTime={room.turnTime}
          />
        ))}
        {watchers > 0 && (
          <p className="watchers">
            <EyeIcon /> {watchers} watching
          </p>
        )}
      </aside>

      <main className="stage">
        <BoardView
          arms={game.arms}
          homeSeat={me >= 0 ? game.players[me].seat : game.players[0].seat}
          tall={tall}
          seatColors={seatColors}
          tokens={tokens}
          order={order}
          moving={moving}
          leaping={leaping}
          flying={flying}
          glide={glide}
          movable={movable}
          onPick={pick}
          activeSeat={over ? null : current.seat}
          stars={game.rules.safeSquares}
          locked={locked}
          effects={effects}
          dice={dice}
          turnColor={over ? null : current.color}
        />
        <Toasts />
      </main>

      <aside className="dock">
        <div className="turn" aria-live="polite">
          <span className="turn-who">
            <i className="turn-dot" />
            {over ? 'Finished' : who}
          </span>
          <span className="turn-hint">{hint}</span>
        </div>

        <Dice
          value={dice.value}
          rolls={dice.rolls}
          color={current.color}
          ready={canRoll}
          waiting={pending && myTurn && game.phase === 'roll'}
          onRoll={roll}
        />

        {game.rules.mode === 'arrow' && <p className="mode-chip">Arrow mode · first token home wins</p>}

        {myMember?.auto && !over ? (
          <button type="button" className="resume" onClick={() => send({ type: 'resume' })}>
            Auto-play is on. Tap to take over
          </button>
        ) : (
          me < 0 && <p className="spectating">You are watching this game</p>
        )}

        <div className="dock-tools">
          <button type="button" className="icon-button" onClick={toggleMuted} aria-label={muted ? 'Turn sound on' : 'Turn sound off'}>
            <SoundIcon off={muted} />
          </button>
          {graphics() !== 'none' && (
            <button
              type="button"
              className="icon-button"
              onClick={toggleView}
              aria-label={view === '3d' ? 'Switch to the flat board' : 'Switch to the 3D board'}
              title={view === '3d' ? 'Flat board' : '3D board'}
            >
              <CubeIcon flat={view === '3d'} />
            </button>
          )}
          <button type="button" className="icon-button" onClick={() => setShowRules(true)} aria-label="How to play">
            <HelpIcon />
          </button>
          {isHost && !over && (
            <button type="button" className="icon-button" onClick={() => setConfirmEnd(true)} aria-label="End game">
              <ExitIcon />
            </button>
          )}
        </div>
      </aside>

      <Confetti />
      {over && !animating && <Results game={game} members={members} isHost={isHost} meId={meId} />}
      {showRules && <RulesSheet rules={game.rules} onClose={() => setShowRules(false)} />}
      {confirmEnd && (
        <div className="overlay" onClick={() => setConfirmEnd(false)}>
          <div className="sheet sheet-small" role="alertdialog" aria-modal="true" aria-label="End game" onClick={(e) => e.stopPropagation()}>
            <h2>End this game?</h2>
            <p>Everyone goes back to the lobby and the board is cleared.</p>
            <div className="sheet-actions">
              <button type="button" className="secondary" onClick={() => setConfirmEnd(false)}>
                Keep playing
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => {
                  setConfirmEnd(false);
                  send({ type: 'lobby' });
                }}
              >
                End game
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface PlayerCardProps {
  game: GameState;
  player: PlayerState;
  member: Member | undefined;
  isMe: boolean;
  isTurn: boolean;
  deadline: number | null;
  turnTime: number;
}

function PlayerCard({ game, player, member, isMe, isTurn, deadline, turnTime }: PlayerCardProps) {
  const palette = paletteOf(player.color);
  const home = homeStep(game.arms);
  const done = player.tokens.filter((step) => step === home).length;
  const lead = Math.max(0, ...player.tokens) / home;
  const needsKill = game.phase !== 'over' && player.place === null && mustKill(game, game.players.indexOf(player));

  let status: string | null = null;
  if (player.place) status = ORDINAL[player.place];
  else if (member && !member.connected) status = 'Away';
  else if (member?.auto) status = 'Auto';
  else if (member?.isBot) status = 'Bot';

  return (
    <div
      className={`player${isTurn ? ' is-turn' : ''}${player.place ? ' is-done' : ''}${member && !member.connected ? ' is-away' : ''}`}
      style={{ '--c': palette.main, '--c-soft': palette.soft } as CSSProperties}
    >
      <span className="player-avatar">
        <Avatar member={member} color={player.color} />
        {isTurn && deadline !== null && <TimerRing key={deadline} deadline={deadline} total={turnTime} />}
      </span>
      <span className="player-info">
        <span className="player-name">
          <span className="player-name-text">{isMe ? 'You' : (member?.name ?? 'Player')}</span>
          {player.place === 1 && (
            <span className="tag tag-host">
              <CrownIcon />
            </span>
          )}
          {status && <span className="tag">{status}</span>}
          {needsKill && (
            <span className="tag tag-lock" title="Must capture a token before going home" aria-label="Must capture a token before going home">
              <LockIcon />
            </span>
          )}
        </span>
        {game.rules.mode === 'arrow' ? (
          // One token home wins, so show how far the leader has got.
          <span
            className="lead"
            role="img"
            aria-label={`Leading token ${Math.round(lead * 100)}% of the way home`}
            style={{ '--lead': `${lead * 100}%` } as CSSProperties}
          >
            <i />
          </span>
        ) : (
          <span className="pips" role="img" aria-label={`${done} of 4 tokens home`}>
            {player.tokens.map((_, i) => (
              <i key={i} className={i < done ? 'is-home' : undefined} />
            ))}
          </span>
        )}
      </span>
    </div>
  );
}

/** A ring around the avatar that empties as the turn timer runs down. */
export function TimerRing({ deadline, total }: { deadline: number; total: number }) {
  const left = Math.max(0, deadline - Date.now());
  const circumference = 2 * Math.PI * 46;
  const style = {
    '--from': `${circumference * (1 - Math.min(1, left / total))}`,
    '--to': `${circumference}`,
    animationDuration: `${left}ms, ${left}ms`,
    strokeDasharray: circumference,
  } as CSSProperties;
  return (
    <svg className="timer" viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r="46" style={style} />
    </svg>
  );
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className="toast" style={{ '--c': paletteOf(toast.color).main } as CSSProperties}>
          {toast.color && <i />}
          {toast.text}
        </div>
      ))}
    </div>
  );
}
