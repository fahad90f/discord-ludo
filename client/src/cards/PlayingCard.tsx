import { type CSSProperties, memo } from 'react';
import { type Card, type SuitName, rankName, suitName, suitOf } from '../../../shared/bhabhi';

/** Suit marks drawn here, so they look the same on every device. */
export function SuitMark({ suit }: { suit: SuitName }) {
  switch (suit) {
    case 'hearts':
      return (
        <svg className="suit" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 21.2S3.9 16.300 2.300 11.300C1.200 7.700 3.100 4.300 6.600 4.300c2.200 0 4 1.300 5.400 3.500 1.400-2.200 3.200-3.500 5.400-3.500 3.500 0 5.400 3.400 4.300 7C20.100 16.300 12 21.200 12 21.200z" />
        </svg>
      );
    case 'diamonds':
      return (
        <svg className="suit" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 2.2c2 3.600 4.500 6.800 7.600 9.800-3.100 3-5.600 6.200-7.600 9.800-2-3.600-4.500-6.800-7.600-9.800 3.100-3 5.600-6.200 7.600-9.800z" />
        </svg>
      );
    case 'spades':
      return (
        <svg className="suit" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M12 2.200c2.400 4.200 8.900 6.900 8.900 11.800 0 2.500-1.900 4.300-4.300 4.300-1.300 0-2.500-.5-3.300-1.500.2 1.900.9 3.500 2.300 5H8.400c1.400-1.500 2.100-3.100 2.300-5-.8 1-2 1.500-3.300 1.500-2.400 0-4.300-1.800-4.300-4.300 0-4.900 6.500-7.600 8.900-11.800z" />
        </svg>
      );
    case 'clubs':
      return (
        <svg className="suit" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="7" r="4.5" />
          <circle cx="6.500" cy="13.800" r="4.500" />
          <circle cx="17.500" cy="13.800" r="4.500" />
          <path d="M12 11.500c.2 4.300.9 7.300 2.700 10.300H9.300c1.800-3 2.500-6 2.700-10.300z" />
          <circle cx="12" cy="12" r="2.400" />
        </svg>
      );
  }
}

const SUIT_WORD: Record<SuitName, string> = { spades: 'spades', hearts: 'hearts', clubs: 'clubs', diamonds: 'diamonds' };
const RANK_WORD: Record<string, string> = { A: 'Ace', K: 'King', Q: 'Queen', J: 'Jack' };

/** "Ace of spades", "10 of hearts". */
export function cardName(card: Card): string {
  const rank = rankName(card);
  return `${RANK_WORD[rank] ?? rank} of ${SUIT_WORD[suitName(card)]}`;
}

interface PlayingCardProps {
  card: Card;
  className?: string;
  style?: CSSProperties;
}

/** The face of a card: its rank and suit in the corner, the suit large in the middle. */
export const PlayingCard = memo(function PlayingCard({ card, className, style }: PlayingCardProps) {
  const suit = suitName(card);
  const red = suitOf(card) % 2 === 1;
  return (
    <span className={`pcard${red ? ' is-red' : ''}${className ? ` ${className}` : ''}`} style={style} role="img" aria-label={cardName(card)}>
      <span className="pcard-index">
        <b>{rankName(card)}</b>
        <SuitMark suit={suit} />
      </span>
      <span className="pcard-pip">
        <SuitMark suit={suit} />
      </span>
    </span>
  );
});

/** A card face down. */
export function CardBack({ className, style }: { className?: string; style?: CSSProperties }) {
  return <span className={`pcard pcard-back${className ? ` ${className}` : ''}`} style={style} aria-hidden="true" />;
}
