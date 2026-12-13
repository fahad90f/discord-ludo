import type { BhabhiRules } from '../../../shared/bhabhi';
import type { Rules } from '../../../shared/rules';
import { CloseIcon } from './Icons';

/** How Bhabhi is played, with the rules of this table. */
export function BhabhiRulesSheet({ rules, onClose }: { rules: BhabhiRules; onClose: () => void }) {
  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Rules" onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <h2>How to play Bhabhi</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </header>
        <ol className="rule-list">
          <li>
            The whole pack is dealt out. Get rid of all your cards: the last player still holding any is the{' '}
            <b>Bhabhi</b>.
          </li>
          <li>
            Whoever holds the <b>ace of spades</b> leads it. In this first round everyone plays one card and all of
            them are thrown away.
          </li>
          <li>
            After that the leader plays any card and the others follow in turn, clockwise. You <b>must follow suit</b>{' '}
            if you can. Ace is high, two is low.
          </li>
          <li>
            If everyone follows, the cards are thrown away and whoever played the <b>highest card</b> leads next.
          </li>
          <li>
            No card of that suit? Throw any other card: a <b>thulla</b>. The round stops at once and whoever has
            played the highest card of the suit led <b>picks up every card</b> on the table, then leads.
          </li>
          <li>
            Run out of cards and you have <b>got away</b>: you are safe.
          </li>
          {rules.powerDraws ? (
            <li>
              You cannot get away on the highest card. If your last card wins a round, you take one card from the
              thrown-away pile and lead it.
            </li>
          ) : (
            <li>If your last card wins a round you are safe too, and the next player leads.</li>
          )}
          <li>A card you are forced to play, because it is the only one allowed, is played for you.</li>
        </ol>
      </div>
    </div>
  );
}

/** The rules of the game in progress, in plain words. */
export function RulesSheet({ rules, onClose }: { rules: Rules; onClose: () => void }) {
  return (
    <div className="overlay" onClick={onClose}>
      <div className="sheet" role="dialog" aria-modal="true" aria-label="Rules" onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <h2>How to play</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </header>
        <ol className="rule-list">
          <li>Roll a <b>6</b> to bring a token out of your yard onto your start square.</li>
          <li>Move one token clockwise by the number you rolled. If you can move, you must.</li>
          {rules.sixesUndo ? (
            <li>
              A <b>6</b> earns another roll. Roll three in a row and your turn ends, and the moves you made with the
              first two sixes are <b>taken back</b>.
            </li>
          ) : (
            <li>A <b>6</b> earns another roll. Roll three in a row and the third is void: your turn ends.</li>
          )}
          <li>Land on an opponent's token to send it back to its yard.</li>
          {rules.safeSquares && (
            <li>Start squares and <b>star squares</b> are safe. Nothing is captured there.</li>
          )}
          {rules.blockades ? (
            <li>
              Two of your tokens on one square form a <b>block</b> that cannot be captured. Opponents may pass it, or
              stop beside it.
            </li>
          ) : (
            <li>Tokens sharing a square are captured together.</li>
          )}
          {rules.bonusRolls && <li>Capturing a token or bringing one home earns another roll.</li>}
          <li>After a full lap, turn up your coloured column. You need the <b>exact</b> number to reach home.</li>
          {rules.killToHome && (
            <li>
              <b>Kill to go home:</b> until you have captured a token, yours may not turn up that column. They walk
              past it and go <b>round the board again</b>.
            </li>
          )}
          {rules.mode === 'arrow' ? (
            <li>
              <b>Arrow mode:</b> the first player to bring a single token home wins the game.
            </li>
          ) : (
            <li>The first player with all four tokens home wins. The others play on for the remaining places.</li>
          )}
        </ol>
      </div>
    </div>
  );
}
