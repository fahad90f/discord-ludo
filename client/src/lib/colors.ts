import type { ColorId } from '../../../shared/protocol';

export interface Palette {
  name: string;
  /** The colour itself: tokens, yards, home columns. */
  main: string;
  /** A darker shade for rims and details on top of `main`. */
  deep: string;
  /** A pale tint for backgrounds. */
  soft: string;
}

export const PALETTE: Record<ColorId, Palette> = {
  red: { name: 'Red', main: '#EB4B52', deep: '#B92C36', soft: '#FCDCDD' },
  blue: { name: 'Blue', main: '#3D8BF7', deep: '#1D62C9', soft: '#D9E8FE' },
  green: { name: 'Green', main: '#34B866', deep: '#1E8A47', soft: '#D5F2DF' },
  yellow: { name: 'Yellow', main: '#F9C22E', deep: '#C48E08', soft: '#FDF0C6' },
  purple: { name: 'Purple', main: '#9661E8', deep: '#6E3BC2', soft: '#E8DCFB' },
  orange: { name: 'Orange', main: '#F98A2B', deep: '#C5600F', soft: '#FDE2C8' },
  pink: { name: 'Pink', main: '#F45FA6', deep: '#C2377C', soft: '#FDDCEB' },
  teal: { name: 'Teal', main: '#1FC4BC', deep: '#12928C', soft: '#D0F3F0' },
  lime: { name: 'Lime', main: '#A6D63B', deep: '#75A319', soft: '#EAF6CC' },
  brown: { name: 'Brown', main: '#B07A52', deep: '#825534', soft: '#EEDDCF' },
};

/** Used for arms of the board that nobody sits at. */
export const NEUTRAL: Palette = { name: 'Empty', main: '#C9CFDB', deep: '#A3ABBB', soft: '#E9ECF2' };

export const paletteOf = (color: string | null | undefined): Palette =>
  (color && PALETTE[color as ColorId]) || NEUTRAL;
