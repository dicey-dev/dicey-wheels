import type { TextStyle } from 'react-native';
import { colors, fontMono } from './colors';

/** Four text roles cover the whole app; screens only vary size and colour. */

/** Micro label above a value. */
export const label: TextStyle = {
  color: colors.textSecondary,
  fontSize: 11,
  fontWeight: '600',
  letterSpacing: 0.8,
  textTransform: 'uppercase',
};

/** Any live or recorded number. */
export const numeral: TextStyle = {
  color: colors.text,
  fontFamily: fontMono,
  fontWeight: '700',
  fontVariant: ['tabular-nums'],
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
