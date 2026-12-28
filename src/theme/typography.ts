import type { TextStyle } from 'react-native';
import { colors, fontMono } from './colors';

/** A handful of text roles covers the whole app; screens only vary size and colour. */

/** Micro label above a value. */
export const label: TextStyle = {
  color: colors.textSecondary,
  fontSize: 11,
  fontWeight: '600',
  letterSpacing: 0.8,
  textTransform: 'uppercase',
};

/** Any live or recorded number. Tabular figures keep digits from shifting as they change. */
export const numeral: TextStyle = {
  color: colors.text,
  fontWeight: '700',
  fontVariant: ['tabular-nums'],
};

/** Raw protocol text: PID codes, hex replies, terminal traffic. */
export const code: TextStyle = {
  color: colors.textMuted,
  fontFamily: fontMono,
  fontSize: 12,
};

export const heading: TextStyle = {
  color: colors.text,
  fontSize: 18,
  fontWeight: '700',
  letterSpacing: -0.3,
};

export const screenTitle: TextStyle = {
  color: colors.text,
  fontSize: 32,
  fontWeight: '800',
  letterSpacing: -0.9,
};

export const body: TextStyle = {
  color: colors.textSecondary,
  fontSize: 13,
  lineHeight: 19,
};
