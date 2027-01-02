/**
 * Dicey Wheels: Carbon Chrono design system (v0.4.0).
 *
 * One colour, one meaning, on the phone, the floating HUD and the watch:
 *   emerald   the bike is live, or this control is on
 *   crimson   recording, redline, braking, destructive
 *   gold      highlights, and nothing else
 *   orange    warnings, always next to words
 *   slate     paused. Paused is a calm state, not a warning.
 *   rose      heart rate
 */
export const colors = {
  // Surfaces
  bg: '#07080A',
  surface: '#0E1115',
  surfaceElevated: '#161B22',
  surfaceHighlight: '#222932',
  /** Neutral control background; sits cleanly on canvas and cards alike. */
  fill: 'rgba(255, 255, 255, 0.055)',
  /** Controls floating over map tiles. */
  scrim: 'rgba(7, 8, 10, 0.86)',
  /** Specular hairline. */
  border: 'rgba(255, 255, 255, 0.08)',
  borderSubtle: 'rgba(255, 255, 255, 0.05)',
  /** Brighter machined edge for floating bars. */
  edge: 'rgba(255, 255, 255, 0.12)',
  dock: '#12161E',

  // Primary accent: electric emerald
  accent: '#34D399',
  accentBright: '#6EE7B7',
  accentMuted: 'rgba(52, 211, 153, 0.14)',

  // Live and healthy share the accent
  green: '#34D399',
  greenMuted: 'rgba(52, 211, 153, 0.14)',

  // Recording, redline, braking, danger
  red: '#EF4444',
  redSoft: '#F1A3A3',
  redMuted: 'rgba(239, 68, 68, 0.14)',
  redBorder: 'rgba(239, 68, 68, 0.38)',

  // Highlights
  gold: '#F59E0B',
  goldBright: '#FBBF24',
  goldText: '#FBEFD5',
  goldMuted: 'rgba(245, 158, 11, 0.13)',
  goldBorder: 'rgba(245, 158, 11, 0.42)',

  // Warnings: hot coolant, low battery, lost link, faults
  warning: '#F97316',
  warningText: '#FED7AA',
  warningMuted: 'rgba(249, 115, 22, 0.15)',
  warningBorder: 'rgba(249, 115, 22, 0.55)',

  // Paused, simulated and other neutral states
  paused: '#8E98A8',
  pausedMuted: 'rgba(142, 152, 168, 0.14)',

  // Heart rate
  hr: '#F43F5E',
  hrMuted: 'rgba(244, 63, 94, 0.15)',
  hrBorder: 'rgba(244, 63, 94, 0.45)',

  // Modal backdrop
  backdrop: 'rgba(3, 4, 6, 0.74)',

  // Typography
  text: '#FFFFFF',
  textSecondary: '#A5ACB8',
  textMuted: '#7D8594',
  textInverse: '#06140E',
  /** Text and icons on a filled emerald control. */
  primaryText: '#06140E',
} as const;

/** Drawn height of the ride dock. Its touch area reaches well past it, down to the screen edge. */
export const DOCK_HEIGHT = 54;
/** Side margin shared by the dial, the trip tray and the dock, so their edges line up. */
export const RIDE_MARGIN = 12;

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
  lg: 16,
  xl: 22,
  pill: 999,
} as const;

export const fontMono = 'monospace';
