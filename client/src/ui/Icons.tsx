/** Small line icons, drawn inline so nothing is fetched from outside. */

const base = {
  viewBox: '0 0 24 24',
  width: '1em',
  height: '1em',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

export const CrownIcon = () => (
  <svg {...base} fill="currentColor" stroke="none">
    <path d="M3 8.5l4.2 3.6L12 5l4.8 7.1L21 8.5l-1.6 9.2a1.5 1.5 0 0 1-1.5 1.3H6.1a1.5 1.5 0 0 1-1.5-1.3z" />
  </svg>
);

export const SoundIcon = ({ off }: { off: boolean }) => (
  <svg {...base}>
    <path d="M4 9.5v5h3.5L12 18V6L7.5 9.5z" fill="currentColor" stroke="none" />
    {off ? <path d="M16 9.5l5 5M21 9.5l-5 5" /> : <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" />}
  </svg>
);

export const HelpIcon = () => (
  <svg {...base}>
    <circle cx="12" cy="12" r="9" />
    <path d="M9.6 9.4a2.5 2.5 0 1 1 3.6 2.3c-.8.4-1.2 1-1.2 1.8" />
    <circle cx="12" cy="16.8" r="0.6" fill="currentColor" />
  </svg>
);

export const ExitIcon = () => (
  <svg {...base}>
    <path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M15 8l4 4-4 4M19 12H9" />
  </svg>
);

export const CloseIcon = () => (
  <svg {...base}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);

export const PlusIcon = () => (
  <svg {...base}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);

export const EyeIcon = () => (
  <svg {...base}>
    <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
    <circle cx="12" cy="12" r="2.6" />
  </svg>
);

export const CheckIcon = () => (
  <svg {...base} strokeWidth={3}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);

/** Switches boards: a cube when the 3D board is on offer, a flat tile otherwise. */
export const CubeIcon = ({ flat }: { flat: boolean }) => (
  <svg {...base}>
    {flat ? (
      <rect x="4.5" y="4.5" width="15" height="15" rx="3" />
    ) : (
      <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12L4 7.5M12 12v9" />
    )}
  </svg>
);

export const LockIcon = () => (
  <svg {...base}>
    <rect x="5" y="10.5" width="14" height="10" rx="2.2" fill="currentColor" stroke="none" />
    <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
  </svg>
);

export const SwordIcon = () => (
  <svg {...base}>
    <path d="M19.5 4.5l-9 9M19.5 4.5h-4l-7 7 4 4 7-7zM7 13l4 4M4.5 19.5l3-3" />
  </svg>
);
