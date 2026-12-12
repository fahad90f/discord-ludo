import type { Rules } from '../../../shared/rules';
import { CloseIcon } from './Icons';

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
