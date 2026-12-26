/**
 * Triumph Scrambler 400X Cockpit Design System
 * Obsidian carbon surfaces, heritage Triumph copper-amber accents,
 * high-contrast sunlight-readable telemetry typography.
 */
export const colors = {
  // Surfaces
  bg: '#0B0D10',
  surface: '#12161C',
  surfaceElevated: '#1A2029',
  surfaceHighlight: '#232B37',
  border: '#262F3D',
  borderSubtle: '#1C222D',

  // Triumph Scrambler Brand Accents
  accent: '#E87A24', // Scrambler Copper / Burnt Orange
  accentBright: '#FF9442',
  accentMuted: 'rgba(232, 122, 36, 0.16)',
  gold: '#F5A623',

  // Telemetry Status Colors
  green: '#22C55E',
  greenMuted: 'rgba(34, 197, 94, 0.16)',
  cyan: '#38BDF8',
  cyanMuted: 'rgba(56, 189, 248, 0.16)',
  amber: '#F59E0B',
  amberMuted: 'rgba(245, 158, 11, 0.16)',
  red: '#EF4444',
  redMuted: 'rgba(239, 68, 68, 0.18)',
  purple: '#A855F7',

  // Typography
  text: '#F3F4F6',
  textSecondary: '#9CA3AF',
  textMuted: '#6B7280',
  textInverse: '#0B0D10',
} as const;

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;

export const radii = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 22,
  pill: 999,
} as const;

export const fontMono = 'monospace';
