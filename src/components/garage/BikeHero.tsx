import { memo } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { colors, radii, spacing } from '@/theme/colors';
import { fonts, numeral } from '@/theme/typography';
import type { BikeHealth } from './bikeHealth';
import { MotorcycleArt } from './MotorcycleArt';

const TONES = { good: colors.accent, warning: colors.warning, neutral: colors.textMuted };

export interface HeroCell {
  label: string;
  value: string | null;
  unit?: string;
  warning?: boolean;
  onPress?: () => void;
}

/** The bike itself: its name, its condition in one line, and three numbers. */
export const BikeHero = memo(function BikeHero({ name, healthText, tone, simulated, live, cells, onPressHealth }: {
  name: string;
  healthText: string;
  tone: BikeHealth['tone'];
  simulated: boolean;
  live: boolean;
  cells: HeroCell[];
  /** Set while there is something to look into. */
  onPressHealth?: () => void;
}) {
  return (
    <View style={styles.card}>
      <Svg width="100%" height="100%" style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id="hero" x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor="#11151C" />
            <Stop offset="1" stopColor="#0A0D12" />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#hero)" />
      </Svg>
      <Pressable style={styles.top} disabled={!onPressHealth} onPress={onPressHealth}
        accessibilityRole={onPressHealth ? 'button' : 'text'} accessibilityLabel={`${name}. ${healthText}`}>
        <Text style={styles.name} numberOfLines={1}>{name}</Text>
        <View style={styles.health} accessibilityLiveRegion="polite">
          <View style={[styles.dot, { backgroundColor: TONES[tone] }]} />
          <Text style={[styles.healthText, tone === 'warning' && styles.warning]} numberOfLines={1}>
            {healthText}{simulated ? ' · Simulated' : ''}
          </Text>
        </View>
      </Pressable>
      <View style={styles.art} importantForAccessibility="no-hide-descendants"><MotorcycleArt lit={live} /></View>
      <View style={styles.cells}>
        {cells.map(({ label, value, unit, warning, onPress }, index) => (
          <Pressable key={label} disabled={!onPress} onPress={onPress} accessibilityRole={onPress ? 'button' : 'text'}
            accessibilityLabel={`${label} ${value ?? 'unknown'} ${unit ?? ''}`}
            style={({ pressed }) => [styles.cell, index > 0 && styles.divided, pressed && styles.pressed]}>
            <Text style={[styles.value, value === null && styles.missing, warning && styles.warning]} numberOfLines={1}
              adjustsFontSizeToFit maxFontSizeMultiplier={1.2}>
              {value ?? '—'}{value !== null && unit ? <Text style={styles.unit}> {unit}</Text> : null}
            </Text>
            <Text style={styles.label} maxFontSizeMultiplier={1.2}>{label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  card: { borderRadius: radii.xl, borderWidth: 1, borderColor: colors.edge, overflow: 'hidden', backgroundColor: '#0A0D12' },
  top: { paddingHorizontal: spacing.xl, paddingTop: spacing.xl, gap: 3 },
  name: { color: colors.text, fontFamily: fonts.medium, fontSize: 23, letterSpacing: -0.2 },
  health: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  healthText: { flexShrink: 1, color: colors.textSecondary, fontFamily: fonts.regular, fontSize: 14.5 },
  warning: { color: colors.warning },
  art: { aspectRatio: 2.02, marginHorizontal: spacing.lg, marginTop: 2, marginBottom: spacing.md },
  cells: { flexDirection: 'row', marginHorizontal: spacing.xl, borderTopWidth: 1, borderTopColor: colors.border },
  cell: { flex: 1, paddingVertical: 14, gap: 1 },
  divided: { paddingLeft: 14, borderLeftWidth: 1, borderLeftColor: colors.border },
  pressed: { opacity: 0.6 },
  value: { ...numeral, fontSize: 21 },
  missing: { color: colors.textMuted },
  unit: { color: colors.textSecondary, fontFamily: fonts.regular, fontSize: 13 },
  label: { color: colors.textMuted, fontFamily: fonts.regular, fontSize: 13 },
});
