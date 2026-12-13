import { type CSSProperties, useMemo, useState } from 'react';
import { type BhabhiRules, DECK_SIZE } from '../../../shared/bhabhi';
import { MAX_PLAYERS, MIN_PLAYERS, YARD, armsFor, seatsFor } from '../../../shared/board';
import { COLOR_IDS, type GameKind, type Member, type RoomSnapshot } from '../../../shared/protocol';
import type { Mode, Rules } from '../../../shared/rules';
import type { BoardToken } from '../board/Board';
import { BoardView } from '../board/BoardView';
import { PlayingCard } from '../cards/PlayingCard';
import '../cards/cards.css';
import { PALETTE } from '../lib/colors';
import { send } from '../lib/net';
import { useApp } from '../lib/store';
import { useTall } from '../lib/useTall';
import { Avatar } from './Avatar';
import { CheckIcon, CloseIcon, CrownIcon, EyeIcon, HelpIcon, PlusIcon } from './Icons';
import { BhabhiRulesSheet, RulesSheet } from './RulesSheet';

const GAMES: { id: GameKind; title: string }[] = [
  { id: 'ludo', title: 'Ludo' },
  { id: 'bhabhi', title: 'Bhabhi' },
];

const BHABHI_OPTIONS: { key: keyof BhabhiRules; title: string; detail: string }[] = [
  { key: 'powerDraws', title: 'No escape on top', detail: 'Last card wins the round? Draw one and lead it' },
];

type Switch = Exclude<keyof Rules, 'mode'>;

// One short line each: five of them have to fit beside the board without scrolling.
const RULE_OPTIONS: { key: Switch; title: string; detail: string }[] = [
  { key: 'killToHome', title: 'Kill to go home', detail: 'No capture, no way into home' },
  { key: 'safeSquares', title: 'Safe squares', detail: 'Stars and starts are safe' },
  { key: 'blockades', title: 'Blocks', detail: 'A pair cannot be captured' },
  { key: 'sixesUndo', title: 'Three sixes undo', detail: 'Third six takes back the run' },
  { key: 'bonusRolls', title: 'Bonus rolls', detail: 'For a capture or a token home' },
];

const MODES: { id: Mode; title: string; detail: string }[] = [
  { id: 'classic', title: 'Classic', detail: 'Bring all four tokens home' },
  { id: 'arrow', title: 'Arrow', detail: 'First token home wins' },
];

export function Lobby() {
  const room = useApp((s) => s.room)!;
  const meId = useApp((s) => s.meId);
  const [showRules, setShowRules] = useState(false);

  const me = room.members.find((m) => m.id === meId);
  const isHost = room.hostId === meId;
  const host = room.members.find((m) => m.id === room.hostId);
  const seated = room.members.filter((m) => m.seated);
  const watching = room.members.filter((m) => !m.seated);
  const takenColors = new Set(seated.map((m) => m.color));
  const canStart = seated.length >= MIN_PLAYERS;
  const cards = room.kind === 'bhabhi';
  const maxPlayers = room.maxPlayers ?? MAX_PLAYERS;

  let about: string;
  if (cards) {
    const each = Math.floor(DECK_SIZE / Math.max(seated.length, MIN_PLAYERS));
    const even = DECK_SIZE % Math.max(seated.length, MIN_PLAYERS) === 0;
    about = `${even ? each : `${each}–${each + 1}`} cards each`;
  } else {
    about = armsFor(Math.max(seated.length, MIN_PLAYERS)) === 4 ? 'four-arm board' : 'six-arm board';
  }

  return (
    <div className={`lobby${cards ? ' is-cards' : ''}`}>
      <section className="lobby-panel">
        <header className="lobby-head">
          <Logo />
          <div>
            {isHost ? (
              <div className="game-tabs" role="radiogroup" aria-label="Game">
                {GAMES.map((game) => (
                  <button
                    key={game.id}
                    type="button"
                    role="radio"
                    aria-checked={room.kind === game.id}
                    className={`game-tab${room.kind === game.id ? ' is-on' : ''}`}
                    onClick={() => room.kind !== game.id && send({ type: 'game', kind: game.id })}
                  >
                    {game.title}
                  </button>
                ))}
              </div>
            ) : (
              <h1>{cards ? 'Bhabhi' : 'Ludo'}</h1>
            )}
            <p>
              {seated.length}/{maxPlayers} players · {about}
            </p>
          </div>
          <button type="button" className="icon-button" onClick={() => setShowRules(true)} aria-label="How to play">
            <HelpIcon />
          </button>
        </header>

        <div className="lobby-body">
        <ul className="seats">
          {Array.from({ length: maxPlayers }, (_, i) => {
            const member = seated[i];
            if (!member) {
              // The host can fill the next free seat with a bot.
              if (isHost && i === seated.length) {
                return (
                  <li key={`empty-${i}`} className="seat seat-empty seat-add">
                    <button type="button" onClick={() => send({ type: 'addBot' })}>
                      <PlusIcon /> Add a bot
                    </button>
                  </li>
                );
              }
              return (
                <li key={`empty-${i}`} className="seat seat-empty">
                  <span className="seat-avatar seat-avatar-empty" />
                  <span className="seat-name">Open seat</span>
                </li>
              );
            }
            return (
              <SeatRow
                key={member.id}
                member={member}
                isMe={member.id === meId}
                isHost={member.id === room.hostId}
                canRemove={isHost && member.isBot}
              />
            );
          })}
        </ul>

        <div className="lobby-note">
          {me?.seated ? (
            <span className="swatches" role="radiogroup" aria-label="Your colour">
              <span className="swatches-label">Colour</span>
              {COLOR_IDS.map((color) => {
                const mine = color === me.color;
                const taken = takenColors.has(color) && !mine;
                return (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={mine}
                    aria-label={PALETTE[color].name}
                    title={taken ? `${PALETTE[color].name} is taken` : PALETTE[color].name}
                    className={`swatch${mine ? ' is-mine' : ''}`}
                    style={{ background: PALETTE[color].main }}
                    disabled={taken}
                    onClick={() => send({ type: 'color', color })}
                  >
                    {mine && <CheckIcon />}
                  </button>
                );
              })}
            </span>
          ) : (
            <span>
              <EyeIcon /> You are watching
            </span>
          )}
          {me?.seated ? (
            <button type="button" className="link-button" onClick={() => send({ type: 'seat', seated: false })}>
              Just watch
            </button>
          ) : (
            seated.length < maxPlayers && (
              <button type="button" className="link-button" onClick={() => send({ type: 'seat', seated: true })}>
                Take a seat
              </button>
            )
          )}
        </div>
        {watching.length > 0 && (
          <p className="lobby-watching">
            <EyeIcon /> Watching: {watching.map((m) => m.name).join(', ')}
          </p>
        )}

        {cards ? (
          <div className="rules-card">
            <h2 className="label">
              Rules{!isHost && host ? <small>set by {host.name}</small> : null}
            </h2>
            <div className="rules is-single">
              {BHABHI_OPTIONS.map((option) => {
                const on = room.bhabhiRules[option.key];
                return (
                  <label key={option.key} className={`rule${isHost ? '' : ' is-locked'}`}>
                    <span className="rule-text">
                      <b>{option.title}</b>
                      <span>{option.detail}</span>
                    </span>
                    <input
                      type="checkbox"
                      className="switch"
                      checked={on}
                      disabled={!isHost}
                      onChange={() => send({ type: 'bhabhiRules', rules: { ...room.bhabhiRules, [option.key]: !on } })}
                    />
                  </label>
                );
              })}
            </div>
            <p className="rules-brief">
              Follow suit. No card of the suit? Throw a <b>thulla</b> and the highest card picks everything up. Last
              one holding cards is the Bhabhi.
            </p>
          </div>
        ) : (
        <div className="rules-card">
          <h2 className="label">
            Mode{!isHost && host ? <small>set by {host.name}</small> : null}
          </h2>
          <div className="modes" role="radiogroup" aria-label="Game mode">
            {MODES.map((mode) => {
              const on = room.rules.mode === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className={`mode${on ? ' is-on' : ''}`}
                  disabled={!isHost}
                  onClick={() => send({ type: 'rules', rules: { ...room.rules, mode: mode.id } })}
                >
                  <b>{mode.title}</b>
                  <span>{mode.detail}</span>
                </button>
              );
            })}
          </div>
          <h2 className="label">Rules</h2>
          <div className="rules">
          {RULE_OPTIONS.map((option) => {
            const on = room.rules[option.key];
            return (
              <label key={option.key} className={`rule${isHost ? '' : ' is-locked'}`}>
                <span className="rule-text">
                  <b>{option.title}</b>
                  <span>{option.detail}</span>
                </span>
                <input
                  type="checkbox"
                  className="switch"
                  checked={on}
                  disabled={!isHost}
                  onChange={() => send({ type: 'rules', rules: { ...room.rules, [option.key]: !on } })}
                />
              </label>
            );
          })}
          </div>
        </div>
        )}

        </div>

        <footer className="lobby-foot">
          {isHost ? (
            <>
              <button type="button" className="primary" disabled={!canStart} onClick={() => send({ type: 'start' })}>
                Start game
              </button>
              {!canStart && <p>Two players are needed. Invite a friend or add a bot.</p>}
            </>
          ) : (
            <p className="waiting">Waiting for {host?.name ?? 'the host'} to start…</p>
          )}
        </footer>
      </section>

      <section className="lobby-preview" aria-hidden="true">
        {cards ? <CardPreview /> : <BoardPreview room={room} seated={seated} me={me} />}
      </section>

      {showRules &&
        (cards ? (
          <BhabhiRulesSheet rules={room.bhabhiRules} onClose={() => setShowRules(false)} />
        ) : (
          <RulesSheet rules={room.rules} onClose={() => setShowRules(false)} />
        ))}
    </div>
  );
}

/** The board the Ludo game will be played on, with everyone's tokens in their yards. */
function BoardPreview({ room, seated, me }: { room: RoomSnapshot; seated: Member[]; me: Member | undefined }) {
  const tall = useTall();
  const players = seated.slice(0, MAX_PLAYERS);
  const playerCount = Math.max(players.length, MIN_PLAYERS);
  const arms = armsFor(playerCount);
  const seats = seatsFor(playerCount);
  const colorKey = players.map((m) => m.color).join(',');
  const preview = useMemo(() => {
    const seatColors: (string | null)[] = Array(arms).fill(null);
    const tokens: BoardToken[] = [];
    players.forEach((member, i) => {
      const seat = seats[i];
      seatColors[seat] = member.color;
      for (let slot = 0; slot < 4; slot++) {
        tokens.push({ id: `${member.id}:${slot}`, seat, slot, step: YARD, color: member.color });
      }
    });
    return { seatColors, tokens };
    // The colours (in seat order) and the board size say everything.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colorKey, arms]);
  const mine = me ? players.indexOf(me) : -1;

  return (
    <BoardView
      arms={arms}
      homeSeat={mine >= 0 ? seats[mine] : seats[0]}
      tall={tall}
      seatColors={preview.seatColors}
      tokens={preview.tokens}
      stars={room.rules.safeSquares}
      showcase
    />
  );
}

/** Spades from the ten up, fanned out: the ace is the card that starts the game. */
const FAN = [8, 9, 10, 11, 12];

function CardPreview() {
  return (
    <div className="card-preview">
      <div className="card-fan">
        {FAN.map((card, i) => (
          <PlayingCard key={card} card={card} style={{ '--i': i - 2, '--lift': i === 4 ? 1 : 0 } as CSSProperties} />
        ))}
      </div>
      <p className="card-preview-note">Bhabhi Thulla · 2 to 10 players · one pack</p>
    </div>
  );
}

interface SeatRowProps {
  member: Member;
  isMe: boolean;
  isHost: boolean;
  canRemove: boolean;
}

function SeatRow({ member, isMe, isHost, canRemove }: SeatRowProps) {
  const palette = PALETTE[member.color];
  return (
    <li className={`seat${isMe ? ' seat-me' : ''}`} style={{ '--c': palette.main } as CSSProperties}>
      <span className="seat-avatar">
        <Avatar member={member} color={member.color} />
      </span>
      <span className="seat-name">
        <span className="seat-name-text">{isMe ? 'You' : member.name}</span>
        {isHost && (
          <span className="tag tag-host" title="Host">
            <CrownIcon />
          </span>
        )}
        {member.isBot && <span className="tag">Bot</span>}
      </span>
      {canRemove && (
        <button
          type="button"
          className="icon-button small"
          onClick={() => send({ type: 'removeBot', id: member.id })}
          aria-label={`Remove ${member.name}`}
        >
          <CloseIcon />
        </button>
      )}
    </li>
  );
}

export function Logo() {
  const colors = [PALETTE.red.main, PALETTE.green.main, PALETTE.blue.main, PALETTE.yellow.main];
  return (
    <svg className="logo" viewBox="0 0 40 40" aria-hidden="true">
      <path d="M9 1.5h29.5v29.5l-7.500 7.500H1.500V9z" fill="#070c1c" stroke="#2fe6ff" strokeWidth="1.2" strokeLinejoin="round" />
      {colors.map((fill, i) => (
        <rect key={fill} x={i % 2 === 0 ? 8.5 : 21} y={i < 2 ? 8.5 : 21} width="10.5" height="10.5" rx="2" fill={fill} />
      ))}
    </svg>
  );
}
