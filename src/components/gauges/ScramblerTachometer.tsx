import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { G, Line, Path, Text as SvgText } from 'react-native-svg';
import { colors } from '@/theme/colors';
import { numeral } from '@/theme/typography';
import { convertSpeed, SCRAMBLER_400X_PROFILE, speedUnitLabel } from '@/config/bikeProfile';
import { UnitSystem } from '@/types';

export interface ScramblerTachometerProps {
  /** Null shows a dash: a missing reading is not zero. */
  rpm: number | null;
  speedKmh: number | null;
  throttlePct?: number | null;
  redlineRpm?: number;
  /** Where the red band starts. */
  redZoneRpm?: number;
  /** Null keeps the RPM number on screen instead of the shift call. */
  shiftLightRpm?: number | null;
  units?: UnitSystem;
  size?: number;
}

const START_DEG = 135;
const SWEEP_DEG = 270;

function pointAt(c: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: c + r * Math.cos(rad), y: c + r * Math.sin(rad) };
}

function arc(c: number, r: number, from: number, to: number): string {
  const start = pointAt(c, r, from);
  const end = pointAt(c, r, to);
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${to - from > 180 ? 1 : 0} 1 ${end.x} ${end.y}`;
}

/** Live OBD speed inside a rev arc that ends exactly at the redline. */
export const ScramblerTachometer: React.FC<ScramblerTachometerProps> = ({
  rpm,
  speedKmh,
  throttlePct = null,
  redlineRpm = SCRAMBLER_400X_PROFILE.redlineRpm,
  redZoneRpm = SCRAMBLER_400X_PROFILE.shiftLightRpm,
  shiftLightRpm = SCRAMBLER_400X_PROFILE.shiftLightRpm,
  units = 'metric',
  size = 240,
}) => {
  const angleOf = (value: number) =>
    START_DEG + SWEEP_DEG * Math.max(0, Math.min(1, value / redlineRpm));
  const shifting = rpm !== null && shiftLightRpm !== null && rpm >= shiftLightRpm;

  const scale = size / 240;
  const c = size / 2;
  const stroke = 12 * scale;
  const radius = c - stroke / 2 - 2;
  const throttle = Math.min(1, Math.max(0, (throttlePct ?? 0) / 100));
  const speedText = speedKmh === null ? '—' : String(Math.round(convertSpeed(speedKmh, units)));
  const rpmText = rpm === null ? '—' : Math.round(rpm).toLocaleString('en-US');
  const ring = (path: string, color: string, width = stroke) => (
    <Path d={path} stroke={color} strokeWidth={width} fill="none" />
  );

  return (
    <View
      style={{ width: size, height: size }}
      accessible
      accessibilityLabel={`${speedText} ${speedUnitLabel(units)}, ${rpmText} RPM`}
    >
      <Svg width={size} height={size}>
        {ring(arc(c, radius, START_DEG, angleOf(redZoneRpm)), colors.surfaceHighlight)}
        {ring(arc(c, radius, angleOf(redZoneRpm), START_DEG + SWEEP_DEG), 'rgba(244, 63, 94, 0.35)')}
        {rpm !== null && rpm > 50 && ring(arc(c, radius, START_DEG, angleOf(Math.min(rpm, redZoneRpm))), colors.accent)}
        {rpm !== null && rpm > redZoneRpm && ring(arc(c, radius, angleOf(redZoneRpm), angleOf(rpm)), colors.red)}

        {/* One tick and one number per thousand; at 28° apart they never touch. */}
        {Array.from({ length: Math.floor(redlineRpm / 1000) + 1 }, (_, k) => {
          const deg = angleOf(k * 1000);
          const outer = pointAt(c, radius - stroke / 2 - 3 * scale, deg);
          const inner = pointAt(c, radius - stroke / 2 - 9 * scale, deg);
          const text = pointAt(c, radius - stroke / 2 - 19 * scale, deg);
          const color = k * 1000 >= redZoneRpm ? colors.red : colors.textMuted;
          return (
            <G key={k}>
              <Line x1={inner.x} y1={inner.y} x2={outer.x} y2={outer.y} stroke={color} strokeWidth={1.5} />
              <SvgText
                x={text.x}
                y={text.y + 4 * scale}
                fill={color}
                fontSize={11 * scale}
                fontWeight="600"
                textAnchor="middle"
              >
                {k}
              </SvgText>
            </G>
          );
        })}

        {/* Throttle completes the ring in the gap at the bottom, filling left to right. */}
        {throttlePct !== null && (
          <>
            {ring(arc(c, radius, 64, 116), colors.surfaceHighlight, 4 * scale)}
            {throttle > 0.01 && ring(arc(c, radius, 116 - 52 * throttle, 116), colors.accentBright, 4 * scale)}
            <SvgText
              x={c}
              y={c + radius - 10 * scale}
              fill={colors.textMuted}
              fontSize={10 * scale}
              fontWeight="600"
              textAnchor="middle"
            >
              Throttle
            </SvgText>
          </>
        )}
      </Svg>

      <View style={styles.center} pointerEvents="none">
        <Text
          allowFontScaling={false}
          style={[
            styles.speed,
            { fontSize: 72 * scale, lineHeight: 78 * scale },
            speedKmh === null && [styles.missing, { fontSize: 40 * scale }],
          ]}
        >
          {speedText}
        </Text>
        <Text allowFontScaling={false} style={[styles.unit, { fontSize: 13 * scale }]}>
          {speedUnitLabel(units)}
        </Text>
        <Text
          allowFontScaling={false}
          style={[styles.rpm, { fontSize: 20 * scale, marginTop: 8 * scale }, shifting && styles.shift]}
        >
          {shifting ? 'SHIFT' : rpmText}
          {shifting ? null : <Text style={[styles.unit, { fontSize: 12 * scale }]}> rpm</Text>}
        </Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  center: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  speed: { ...numeral, fontWeight: '800', letterSpacing: -1 },
  missing: { color: colors.textMuted, fontWeight: '500' },
  unit: { color: colors.textSecondary, fontWeight: '600' },
  rpm: { ...numeral, color: colors.accentBright },
  shift: { color: colors.red, letterSpacing: 1 },
});
