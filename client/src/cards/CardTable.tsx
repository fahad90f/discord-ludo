import { type CSSProperties, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type BhabhiSeat, type Card, SUITS, playable, suitOf, topOf } from '../../../shared/bhabhi';
import type { Member } from '../../../shared/protocol';
import { paletteOf } from '../lib/colors';
import { send } from '../lib/net';
import { markPending, toggleMuted, useApp } from '../lib/store';
import { Avatar } from '../ui/Avatar';
import { Confetti } from '../ui/Confetti';
import { TimerRing, Toasts } from '../ui/Game';
import { ExitIcon, HelpIcon, SoundIcon } from '../ui/Icons';
import { BhabhiRulesSheet } from '../ui/RulesSheet';
import { CardResults } from './CardResults';
import { CardBack, PlayingCard, SuitMark, cardName } from './PlayingCard';
import './cards.css';

/** How far from the middle of the table the seats are, in percent of its box. */
const REACH_X = 43;
const REACH_Y = 39;

/**
 * Where a seat is. Slot 0 is the viewer's own, at the bottom; the others
 * follow clockwise, which is also the order of play. `reach` below 1 gives a
 * point on the way to the middle: that is where a seat's card lands.
 */
function seatPoint(slot: number, count: number, reach = 1): { x: number; y: number } {
  const angle = (2 * Math.PI * slot) / count;
  return { x: 50 - REACH_X * reach * Math.sin(angle), y: 50 + REACH_Y * reach * Math.cos(angle) };
}

export function CardTable() {
  const table = useApp((s) => s.table)!;
  const room = useApp((s) => s.room)!;
  const meId = useApp((s) => s.meId);
  const animating = useApp((s) => s.animating);
  const pending = useApp((s) => s.pending);
  const deadline = useApp((s) => s.deadline);
  const muted = useApp((s) => s.muted);
  const sweep = useApp((s) => s.sweep);
  const thullaBy = useApp((s) => s.thullaBy);
  const [showRules, setShowRules] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);

  const members = useMemo(() => new Map(room.members.map((m) => [m.id, m])), [room.members]);
  const count = table.players.length;
  const me = table.players.findIndex((p) => p.id === meId);
  const isHost = room.hostId === meId;
  const over = table.phase === 'over';
  const current = table.players[table.turn];
  const myTurn = me === table.turn && !over;
  const canPlay = myTurn && !animating && !pending;
  const myMember = meId ? members.get(meId) : undefined;
  const watchers = room.members.filter((m) => !table.players.some((p) => p.id === m.id)).length;

  // The viewer sits at the bottom; someone only watching sees seat one there.
  const slotOf = useCallback((p: number) => (p - Math.max(me, 0) + count) % count, [me, count]);

  const led = table.trick.length > 0 ? suitOf(table.trick[0].card) : null;
  const hand = me >= 0 ? (table.players[me].hand ?? []) : [];
  const legal = useMemo(() => new Set(canPlay ? playable(hand, led) : []), [canPlay, hand, led]);
  const top = table.trick.length > 0 ? topOf(table.trick) : -1;

  const play = useCallback(
    (card: Card) => {
      if (!legal.has(card)) return;
      markPending();
      send({ type: 'play', card });
    },
    [legal],
  );

  const currentName = members.get(current.id)?.name ?? 'Player';
  const who = over ? 'Game over' : myTurn ? 'Your turn' : `${currentName}'s turn`;
  let hint = ' ';
  if (!over && !animating && !pending) {
    if (!myTurn) hint = 'Choosing a card…';
    else if (led === null) hint = 'Lead any card';
    else if (hand.some((card) => suitOf(card) === led)) hint = `Follow with a ${SUITS[led].slice(0, -1)}`;
    else hint = table.round === 0 ? `No ${SUITS[led]}: throw any card` : `No ${SUITS[led]}: throw a thulla!`;
  }

  const sweepTo = sweep?.kind === 'pickup' ? seatPoint(slotOf(sweep.to), count, 0.9) : null;
  const style = {
    '--turn': over ? 'var(--muted)' : paletteOf(current.color).main,
    ...(sweepTo ? { '--to-x': `${sweepTo.x}%`, '--to-y': `${sweepTo.y}%` } : {}),
  } as CSSProperties;

  return (
    <div className="cardgame" style={style}>
      <header className="cg-bar">
        <Toasts />
        <div className="turn" aria-live="polite">
          <span className="turn-who">
            <i className="turn-dot" />
            {who}
          </span>
          <span className="turn-hint">{hint}</span>
        </div>
        <div className="cg-chips">
          {led !== null && (
            <span className={`cg-chip cg-suit${led % 2 === 1 ? ' is-red' : ''}`} title={`${SUITS[led]} were led`}>
              <SuitMark suit={SUITS[led]} /> led
            </span>
          )}
          {watchers > 0 && <span className="cg-chip">{watchers} watching</span>}
        </div>
        <div className="dock-tools">
          <button type="button" className="icon-button" onClick={toggleMuted} aria-label={muted ? 'Turn sound on' : 'Turn sound off'}>
            <SoundIcon off={muted} />
          </button>
          <button type="button" className="icon-button" onClick={() => setShowRules(true)} aria-label="How to play">
            <HelpIcon />
          </button>
          {isHost && !over && (
            <button type="button" className="icon-button" onClick={() => setConfirmEnd(true)} aria-label="End game">
              <ExitIcon />
            </button>
          )}
        </div>
      </header>

      <main className="cg-table">
        <div className="cg-ring">
        <div className="felt" aria-hidden="true" />

        <div className={`waste${table.waste === 0 ? ' is-empty' : ''}`} aria-label={`${table.waste} cards thrown away`}>
          <span className="waste-stack">
            {Array.from({ length: Math.min(3, table.waste) }, (_, i) => (
              <CardBack key={i} />
            ))}
          </span>
          <span className="waste-count">{table.waste > 0 ? `${table.waste} out` : 'Pile'}</span>
        </div>

        <div className={`trick${sweep ? ` is-${sweep.kind}` : ''}`}>
          {table.trick.map(({ p, card }, i) => {
            const slot = slotOf(p);
            const at = seatPoint(slot, count, 0.5);
            const from = seatPoint(slot, count, 0.9);
            const thulla = thullaBy === p && i === table.trick.length - 1;
            return (
              <PlayingCard
                key={card}
                card={card}
                className={`tcard${thulla ? ' is-thulla' : ''}${p === top && !thulla && table.trick.length > 1 ? ' is-top' : ''}`}
                style={
                  {
                    left: `${at.x}%`,
                    top: `${at.y}%`,
                    zIndex: i + 1,
                    '--from-x': `${from.x}%`,
                    '--from-y': `${from.y}%`,
                    // A little disorder, the same every time for the same card.
                    '--tilt': `${((card * 37) % 15) - 7}deg`,
                  } as CSSProperties
                }
              />
            );
          })}
        </div>

        {thullaBy !== null && (
          <div className="thulla-flash" role="status">
            Thulla!
          </div>
        )}

        {table.players.map((seat, p) => {
          const at = seatPoint(slotOf(p), count);
          return (
            <Seat
              key={seat.id}
              seat={seat}
              member={members.get(seat.id)}
              x={at.x}
              y={at.y}
              isMe={p === me}
              isTurn={p === table.turn && !over}
              isBhabhi={over && table.bhabhi === p}
              threw={thullaBy === p}
              // The countdown is only shown once the table has caught up.
              deadline={p === table.turn && !animating && !over ? deadline : null}
              turnTime={room.turnTime}
            />
          );
        })}
        </div>
      </main>

      <footer className="cg-hand">
        {me < 0 ? (
          <p className="hand-note">You are watching this game</p>
        ) : table.players[me].place > 0 && !over ? (
          <p className="hand-note is-safe">You got away. Sit back and watch who ends up the Bhabhi.</p>
        ) : (
          <Hand cards={hand} legal={legal} active={canPlay} onPlay={play} />
        )}
        {myMember?.auto && !over && (
          <button type="button" className="resume cg-resume" onClick={() => send({ type: 'resume' })}>
            Auto-play is on. Tap to take over
          </button>
        )}
      </footer>

      <Confetti />
      {over && !animating && <CardResults table={table} members={members} isHost={isHost} meId={meId} />}
      {showRules && <BhabhiRulesSheet rules={table.rules} onClose={() => setShowRules(false)} />}
      {confirmEnd && (
        <div className="overlay" onClick={() => setConfirmEnd(false)}>
          <div className="sheet sheet-small" role="alertdialog" aria-modal="true" aria-label="End game" onClick={(e) => e.stopPropagation()}>
            <h2>End this game?</h2>
            <p>Everyone goes back to the lobby and the cards are cleared away.</p>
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

interface SeatProps {
  seat: BhabhiSeat;
  member: Member | undefined;
  x: number;
  y: number;
  isMe: boolean;
  isTurn: boolean;
  isBhabhi: boolean;
  threw: boolean;
  deadline: number | null;
  turnTime: number;
}

function Seat({ seat, member, x, y, isMe, isTurn, isBhabhi, threw, deadline, turnTime }: SeatProps) {
  const palette = paletteOf(seat.color);
  const safe = seat.place > 0 && !isBhabhi;
  const away = !!member && !member.connected;

  let status: string;
  if (isBhabhi) status = 'Bhabhi';
  else if (safe) status = 'Safe';
  else if (away) status = 'Away';
  else status = String(seat.count);

  const classes = ['cseat'];
  if (isTurn) classes.push('is-turn');
  if (safe) classes.push('is-safe');
  if (isBhabhi) classes.push('is-bhabhi');
  if (away) classes.push('is-away');
  if (threw) classes.push('is-thrower');
  if (isMe) classes.push('is-me');

  return (
    <div className={classes.join(' ')} style={{ left: `${x}%`, top: `${y}%`, '--c': palette.main } as CSSProperties}>
      <span className="cseat-avatar">
        <Avatar member={member} color={seat.color} />
        {isTurn && deadline !== null && <TimerRing key={deadline} deadline={deadline} total={turnTime} />}
      </span>
      <span className="cseat-name">{isMe ? 'You' : (member?.name ?? 'Player')}</span>
      <span className="cseat-count" aria-label={safe || isBhabhi || away ? status : `${seat.count} cards`}>
        {!safe && !isBhabhi && !away && <i />}
        {status}
        {member?.auto && !safe && !isBhabhi ? ' · auto' : ''}
      </span>
    </div>
  );
}

interface HandProps {
  cards: Card[];
  legal: Set<Card>;
  /** It is this player's turn and the table is waiting for them. */
  active: boolean;
  onPlay: (card: Card) => void;
}

/**
 * The viewer's cards, overlapping as much as it takes to fit and spilling
 * onto a second or third row when a hand grows large after picking up.
 */
function Hand({ cards, legal, active, onPlay }: HandProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  /** On a touch screen the first tap lifts a card and the second plays it. */
  const [armed, setArmed] = useState<Card | null>(null);
  const touch = useRef(false);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => setBox({ width: element.clientWidth, height: window.innerHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  useEffect(() => {
    if (!active) setArmed(null);
  }, [active]);

  const layout = useMemo(() => {
    const total = cards.length;
    const width = Math.round(Math.max(36, Math.min(86, box.width / 7.5, box.height * 0.125)));
    const height = Math.round(width * 1.42);
    const tightest = Math.max(18, width * 0.36);
    const perRow = Math.max(1, Math.floor((box.width - width) / tightest) + 1);
    const rows = Math.max(1, Math.min(3, Math.ceil(total / perRow)));
    const rowSize = Math.ceil(total / rows);
    const rise = height * 0.56;
    const places = cards.map((_, i) => {
      const row = Math.floor(i / rowSize);
      const inRow = Math.min(rowSize, total - row * rowSize);
      const step = inRow > 1 ? Math.min(width + 6, (box.width - width) / (inRow - 1)) : 0;
      const start = (box.width - (width + step * (inRow - 1))) / 2;
      return { left: start + step * (i - row * rowSize), top: row * rise };
    });
    return { width, height: height + (rows - 1) * rise, places };
  }, [cards, box.width, box.height]);

  return (
    <div
      ref={ref}
      className={`hand${active ? ' is-active' : ''}`}
      style={{ height: layout.height, '--cw': `${layout.width}px` } as CSSProperties}
      role="group"
      aria-label="Your cards"
    >
      {box.width > 0 &&
        cards.map((card, i) => {
          const ok = legal.has(card);
          return (
            <button
              key={card}
              type="button"
              className={`hcard${active ? (ok ? ' is-legal' : ' is-dim') : ''}${armed === card ? ' is-armed' : ''}`}
              style={{ left: layout.places[i].left, top: layout.places[i].top, zIndex: i + 1 }}
              disabled={!ok}
              aria-label={cardName(card)}
              onPointerDown={(event) => {
                touch.current = event.pointerType === 'touch';
              }}
              onClick={() => {
                if (touch.current && armed !== card) setArmed(card);
                else onPlay(card);
              }}
            >
              <PlayingCard card={card} />
            </button>
          );
        })}
    </div>
  );
}
