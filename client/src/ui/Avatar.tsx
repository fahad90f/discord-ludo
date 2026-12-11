import { useState } from 'react';
import type { Member } from '../../../shared/protocol';
import { paletteOf } from '../lib/colors';

interface AvatarProps {
  member: Pick<Member, 'name' | 'avatar' | 'isBot'> | undefined;
  color: string | null;
}

/** A player's picture: their Discord avatar, a bot face, or their initial. */
export function Avatar({ member, color }: AvatarProps) {
  const [broken, setBroken] = useState(false);
  const palette = paletteOf(color);

  if (member?.avatar && !broken) {
    return (
      <img
        className="avatar"
        src={member.avatar}
        alt=""
        draggable={false}
        onError={() => setBroken(true)}
      />
    );
  }

  return (
    <span className="avatar avatar-drawn" style={{ background: palette.main }} aria-hidden="true">
      {member?.isBot ? (
        <svg viewBox="0 0 24 24" width="62%" height="62%" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="4" y="8" width="16" height="11" rx="3.5" />
          <path d="M12 8V4.5M9 13.5v1M15 13.5v1" />
          <circle cx="12" cy="3.6" r="1" fill="#fff" stroke="none" />
        </svg>
      ) : (
        (member?.name.trim()[0] ?? '?').toUpperCase()
      )}
    </span>
  );
}
