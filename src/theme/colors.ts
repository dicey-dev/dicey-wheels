/**
 * Dicey Wheels — Obsidian Ice Design System (v0.3.0 Alpha)
 * Deep OLED obsidian canvas (#080A0F), cool slate surfaces (#11141C / #1A1F2B),
 * razor-sharp glacial cyan primary (#38BDF8), emerald accel (#22C55E),
 * coral-red braking/danger (#F43F5E), and dedicated rose Watch HR (#FB7185).
 */
export const colors = {
  // Surfaces
  bg: '#080A0F',
  surface: '#11141C',
  surfaceElevated: '#1A1F2B',
  surfaceHighlight: '#242B3A',
  /** Neutral control background; sits cleanly on canvas and cards alike. */
  fill: 'rgba(244, 246, 250, 0.06)',
  /** Controls floating over map tiles. */
  scrim: 'rgba(8, 10, 15, 0.90)',
  border: '#242B3A',
  borderSubtle: 'rgba(255, 255, 255, 0.06)',

  // Obsidian Ice Primary Accent (Glacial Electric Sky)
  accent: '#38BDF8',
  accentBright: '#7DD3FC',
  accentMuted: 'rgba(56, 189, 248, 0.14)',
  gold: '#FACC15', // Warning / auto-pause

  // Telemetry & Watch Status Colors
  green: '#22C55E', // Connected / acceleration
  greenMuted: 'rgba(34, 197, 94, 0.14)',
  cyan: '#38BDF8',
  cyanMuted: 'rgba(56, 189, 248, 0.14)',
  amber: '#FACC15', // Warning / waiting for bike
  amberMuted: 'rgba(250, 204, 21, 0.14)',
  red: '#F43F5E', // Braking / redline / danger
  redMuted: 'rgba(244, 63, 94, 0.16)',
  hr: '#FB7185', // Dedicated Galaxy Watch 7 Heart Rate / HRV accent
  hrMuted: 'rgba(251, 113, 133, 0.16)',
  purple: '#818CF8',
  magenta: '#E879F9',

  // Modal backdrop
  backdrop: 'rgba(4, 6, 10, 0.72)',

  // Typography
  text: '#F4F6FA',
  textSecondary: '#A0AABF',
  textMuted: '#6E7A91',
  textInverse: '#07131C',
  /** Text and icons on a filled primary (glacial cyan) control. */
  primaryText: '#07131C',
} as const;

/** Vertical size of the controls a gloved rider uses while riding. */
export const RIDE_CONTROL_HEIGHT = 64;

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
  lg: 14,
  xl: 20,
  pill: 999,
} as const;

export const fontMono = 'monospace';
