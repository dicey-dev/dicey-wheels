/**
 * Dicey Wheels cockpit design system.
 * Deep obsidian canvas, matte cards, hairline separators. Heritage copper marks the primary
 * action and the active state only, so it always means "this one".
 */
export const colors = {
  // Surfaces
  bg: '#090B0E',
  surface: '#12161D',
  surfaceElevated: '#191F28',
  surfaceHighlight: '#232B36',
  /** Neutral control background; sits on the canvas and on cards alike. */
  fill: 'rgba(255, 255, 255, 0.07)',
  /** Controls floating over map tiles. */
  scrim: 'rgba(12, 15, 20, 0.9)',
  border: 'rgba(255, 255, 255, 0.08)',
  borderSubtle: 'rgba(255, 255, 255, 0.05)',

  // Triumph Scrambler Brand Accents
  accent: '#E87A24', // Heritage copper
  accentBright: '#FF9442',
  accentMuted: 'rgba(232, 122, 36, 0.14)',
  gold: '#F5A623',

  // Telemetry Status Colors
  green: '#2FCB6B',
  greenMuted: 'rgba(47, 203, 107, 0.14)',
  cyan: '#4CC2FA',
  cyanMuted: 'rgba(76, 194, 250, 0.14)',
  amber: '#F7AE2B',
  amberMuted: 'rgba(247, 174, 43, 0.14)',
  red: '#F4524D',
  redMuted: 'rgba(244, 82, 77, 0.16)',
  purple: '#B06BF8',

  // Typography. Muted text still clears 4.5:1 on cards so it survives sunlight.
  text: '#F5F6F8',
  textSecondary: '#A9B2BF',
  textMuted: '#7F8998',
  textInverse: '#090B0E',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
  xxxl: 32,
} as const;

export const radii = {
  sm: 8,
  md: 12,
  lg: 18,
  xl: 24,
  pill: 999,
} as const;

export const fontMono = 'monospace';
