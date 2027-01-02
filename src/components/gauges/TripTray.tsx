import React, { memo, useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import { convertDistance, distanceUnitLabel, formatDuration } from '@/config/bikeProfile';
import { colors, radii } from '@/theme/colors';
import { fonts, label, numeral } from '@/theme/typography';
import type { UnitSystem } from '@/types';
import { odometerDrums } from './dialMath';

const DRUM_W = 18.4;
const DRUM_H = 32;
const DIGITS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

/** One odometer wheel. It always rolls forward: 9 carries on to 0 instead of spinning back. */
const Drum = memo(function Drum({ digit, tenth, dim }: { digit: number; tenth: boolean; dim: boolean }) {
  const roll = useRef(new Animated.Value(-digit * DRUM_H)).current;
  const shown = useRef(digit);
  useEffect(() => {
    if (shown.current === digit) return;
    const target = digit < shown.current ? digit + 10 : digit;
    shown.current = digit;
    const animation = Animated.timing(roll, {
      toValue: -target * DRUM_H, duration: 320, easing: Easing.inOut(Easing.cubic), useNativeDriver: true,
    });
    // Settle on the first copy of the digit, which looks the same, ready for the next roll.
    animation.start(() => roll.setValue(-digit * DRUM_H));
  }, [digit, roll]);
  const id = tenth ? 'tenthDrum' : 'drum';
  return (
    <View style={styles.drum}>
      <Svg width={DRUM_W} height={DRUM_H} style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            {(tenth
              ? [['0', '#8E96A2'], ['0.3', '#E6ECF2'], ['0.62', '#E6ECF2'], ['1', '#8E96A2']]
              : [['0', '#08090C'], ['0.4', '#20252D'], ['0.6', '#151920'], ['1', '#08090C']]
            ).map(([offset, color]) => <Stop key={offset} offset={offset} stopColor={color} />)}
          </LinearGradient>
        </Defs>
        <Rect width={DRUM_W} height={DRUM_H} fill={`url(#${id})`} />
      </Svg>
      <Animated.View style={{ transform: [{ translateY: roll }] }}>
        {DIGITS.map((value, index) => (
          <Text key={index} allowFontScaling={false}
            style={[styles.digit, tenth ? styles.tenthDigit : dim && styles.dimDigit]}>
            {value}
          </Text>
        ))}
      </Animated.View>
    </View>
  );
});

export interface TripTrayProps {
  durationMs: number;
  distanceKm: number;
  /** Null keeps the slot and shows a dash, so nothing shifts when the watch links up. */
  heartRateBpm: number | null;
  units: UnitSystem;
}

/** Time, distance and pulse, each in a slot of its own, on a plate as wide as the dial. */
export const TripTray = memo(function TripTray({ durationMs, distanceKm, heartRateBpm, units }: TripTrayProps) {
  const distance = convertDistance(distanceKm, units);
  const { digits, leading } = odometerDrums(distance);
  const unit = distanceUnitLabel(units);
  const time = formatDuration(durationMs);
  const pulse = heartRateBpm === null ? '—' : String(Math.round(heartRateBpm));
  return (
    <View style={styles.tray}>
      <View style={styles.slot} accessible accessibilityLabel={`Ride time ${time}`}>
        <Text style={styles.label} allowFontScaling={false}>Time</Text>
        <View style={styles.reading}>
          <Text style={[styles.value, time.length > 5 && styles.longValue]} allowFontScaling={false}>{time}</Text>
        </View>
      </View>
      <View style={styles.odometer} accessible accessibilityLabel={`Distance ${distance.toFixed(1)} ${unit}`}>
        <Text style={styles.label} allowFontScaling={false}>Dist {unit}</Text>
        <View style={styles.drums}>
          {digits.map((digit, index) => (
            <Drum key={index} digit={digit} tenth={index === 4} dim={index < leading} />
          ))}
        </View>
      </View>
      <View style={styles.slot} accessible
        accessibilityLabel={heartRateBpm === null ? 'Heart rate not available' : `Heart rate ${pulse}`}>
        <Text style={styles.label} allowFontScaling={false}>Pulse</Text>
        <View style={styles.reading}>
          <Ionicons name="heart" size={14} color={heartRateBpm === null ? colors.textMuted : colors.hr} />
          <Text style={[styles.value, styles.pulse, heartRateBpm === null && styles.missing]} allowFontScaling={false}>
            {pulse}
          </Text>
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  tray: {
    flexDirection: 'row', alignItems: 'center', height: 80, borderRadius: radii.md, borderWidth: 1,
    borderColor: colors.border, backgroundColor: colors.surface,
  },
  slot: { flex: 1, alignItems: 'center', gap: 6 },
  odometer: { alignItems: 'center', gap: 6 },
  label: { ...label, lineHeight: 13 },
  reading: { height: 36, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  value: { ...numeral, fontSize: 25, includeFontPadding: false },
  longValue: { fontSize: 21 },
  pulse: { minWidth: 40 },
  missing: { color: colors.textMuted, textAlign: 'center' },
  drums: {
    flexDirection: 'row', gap: 1, padding: 2, height: 36, borderRadius: 4, backgroundColor: '#020304',
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(255,255,255,0.13)',
  },
  drum: { width: DRUM_W, height: DRUM_H, overflow: 'hidden', borderRadius: 1.5 },
  digit: {
    height: DRUM_H, lineHeight: DRUM_H, width: DRUM_W, textAlign: 'center', fontSize: 21, color: colors.text,
    fontFamily: fonts.semibold, fontVariant: ['tabular-nums'], includeFontPadding: false,
  },
  dimDigit: { color: '#525B6B', fontFamily: fonts.medium },
  tenthDigit: { color: '#0A0D12' },
});
