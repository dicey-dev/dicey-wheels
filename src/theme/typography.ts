import type { TextStyle } from 'react-native';
import { colors, fontMono } from './colors';

/**
 * Barlow, SIL Open Font License 1.1. Each weight is its own family: Android looks for a matching
 * bold file when a custom family is combined with `fontWeight`, and falls back to the system font
 * when there is none. So styles pick a family here and never set `fontWeight`.
 */
export const fonts = {
  regular: 'Barlow_400',
  medium: 'Barlow_500',
  semibold: 'Barlow_600',
  bold: 'Barlow_700',
} as const;

/** A handful of text roles covers the whole app; screens only vary size and colour. */

/** Micro label above a value. */
export const label: TextStyle = {
  color: colors.textMuted,
  fontFamily: fonts.medium,
  fontSize: 11,
  letterSpacing: 1.1,
  textTransform: 'uppercase',
};

/** Any live or recorded number. Tabular figures keep digits from shifting as they change. */
export const numeral: TextStyle = {
  color: colors.text,
  fontFamily: fonts.medium,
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
  fontFamily: fonts.semibold,
  fontSize: 18,
  letterSpacing: -0.1,
};

export const screenTitle: TextStyle = {
  color: colors.text,
  fontFamily: fonts.medium,
  fontSize: 30,
  letterSpacing: -0.4,
};

export const body: TextStyle = {
  color: colors.textSecondary,
  fontFamily: fonts.regular,
  fontSize: 14,
  lineHeight: 20,
};
