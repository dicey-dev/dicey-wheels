import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { G, Line, Path, Text as SvgText } from 'react-native-svg';
import { colors } from '@/theme/colors';
import { numeral } from '@/theme/typography';
import {
  convertSpeed,
  formatGear,
  SCRAMBLER_400X_PROFILE,
  speedUnitLabel,
} from '@/config/bikeProfile';
import { UnitSystem } from '@/types';

export interface ScramblerTachometerProps {
  rpm: number | null;
  speedKmh: number;
  gear: number | null;
  throttlePct?: number | null;
  redlineRpm?: number;
  shiftLightRpm?: number;
  units?: UnitSystem;
  size?: number;
}

const START_DEG = 135;
const SWEEP_DEG = 270;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function describeArc(
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number
): string {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${largeArcFlag} 0 ${end.x} ${end.y}`;
}

export const ScramblerTachometer: React.FC<ScramblerTachometerProps> = ({
  rpm,
  speedKmh,
  gear,
  throttlePct = null,
  redlineRpm = SCRAMBLER_400X_PROFILE.redlineRpm,
  shiftLightRpm = SCRAMBLER_400X_PROFILE.shiftLightRpm,
  units = 'metric',
  size = 240,
}) => {
  const maxRpm = Math.max(redlineRpm + 500, 10000);
  const safeRpm = Math.max(0, Math.min(maxRpm, rpm ?? 0));
  const angleOf = (value: number) => START_DEG + (SWEEP_DEG * Math.min(value, maxRpm)) / maxRpm;
  const shifting = safeRpm >= shiftLightRpm;
  const activeColor = shifting ? colors.red : colors.accent;

  const scale = size / 240;
  const cx = size / 2;
  const cy = size / 2;
  const stroke = 11 * scale;
  const radius = size / 2 - stroke / 2 - 2;
  const throttle = Math.min(1, Math.max(0, (throttlePct ?? 0) / 100));
  const displaySpeed = Math.round(convertSpeed(Math.max(0, speedKmh), units));
  const rpmText = rpm === null ? '—' : Math.round(rpm).toLocaleString('en-US');

  return (
    <View
      style={{ width: size, height: size }}
      accessible
      accessibilityLabel={`${displaySpeed} ${speedUnitLabel(units)}, gear ${formatGear(gear)}, ${rpmText} RPM`}
    >
      <Svg width={size} height={size}>
        <Path
          d={describeArc(cx, cy, radius, START_DEG, START_DEG + SWEEP_DEG)}
          stroke={colors.surfaceHighlight}
          strokeWidth={stroke}
          strokeLinecap="round"
          fill="none"
        />
        {shiftLightRpm < maxRpm && (
          <Path
            d={describeArc(cx, cy, radius, angleOf(shiftLightRpm), START_DEG + SWEEP_DEG)}
            stroke="rgba(244, 82, 77, 0.4)"
            strokeWidth={stroke}
            strokeLinecap="round"
            fill="none"
          />
        )}
        {safeRpm > 100 && (
          <Path
            d={describeArc(cx, cy, radius, START_DEG, angleOf(safeRpm))}
            stroke={activeColor}
            strokeWidth={stroke}
            strokeLinecap="round"
            fill="none"
          />
        )}

        {/* Scale in thousands of RPM; only even marks carry a number. */}
        {Array.from({ length: Math.floor(maxRpm / 1000) + 1 }, (_, k) => {
          const deg = angleOf(k * 1000);
          const major = k % 2 === 0;
          const outer = polarToCartesian(cx, cy, radius - stroke, deg);
          const inner = polarToCartesian(cx, cy, radius - stroke - (major ? 7 : 4) * scale, deg);
          const text = polarToCartesian(cx, cy, radius - stroke - 17 * scale, deg);
          const color = k * 1000 >= shiftLightRpm ? colors.red : colors.textMuted;
          return (
            <G key={k}>
              <Line
                x1={inner.x}
                y1={inner.y}
                x2={outer.x}
                y2={outer.y}
                stroke={color}
                strokeWidth={1.5}
              />
              {major && (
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
              )}
            </G>
          );
        })}

        {/* Throttle completes the ring in the gap at the bottom, filling left to right. */}
        {throttlePct !== null && (
          <>
            <Path
              d={describeArc(cx, cy, radius, 62, 118)}
              stroke={colors.surfaceHighlight}
              strokeWidth={4 * scale}
              strokeLinecap="round"
              fill="none"
            />
            {throttle > 0.01 && (
              <Path
                d={describeArc(cx, cy, radius, 118 - 56 * throttle, 118)}
                stroke={colors.cyan}
                strokeWidth={4 * scale}
                strokeLinecap="round"
                fill="none"
              />
            )}
            <SvgText
              x={cx}
              y={cy + radius - 9 * scale}
              fill={colors.textMuted}
              fontSize={9 * scale}
              fontWeight="600"
              textAnchor="middle"
            >
              THROTTLE
            </SvgText>
          </>
        )}
      </Svg>

      <View style={[styles.center, { paddingBottom: 6 * scale }]} pointerEvents="none">
        <Text
          allowFontScaling={false}
          style={[styles.speed, { fontSize: 64 * scale, lineHeight: 70 * scale }]}
        >
          {displaySpeed}
        </Text>
        <Text allowFontScaling={false} style={[styles.unit, { fontSize: 12 * scale }]}>
          {speedUnitLabel(units)}
        </Text>
        <View style={[styles.readouts, { marginTop: 10 * scale, gap: 10 * scale }]}>
          <Text allowFontScaling={false} style={[styles.gear, { fontSize: 26 * scale }]}>
            {formatGear(gear)}
          </Text>
          <View style={[styles.divider, { height: 18 * scale }]} />
          <Text
            allowFontScaling={false}
            style={[styles.rpm, { fontSize: 14 * scale }, shifting && styles.shift]}
          >
            {shifting ? 'SHIFT' : rpmText}
          </Text>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  center: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  speed: { ...numeral, fontWeight: '800', letterSpacing: -2 },
  unit: { color: colors.textSecondary, fontWeight: '600', letterSpacing: 0.5 },
  readouts: { flexDirection: 'row', alignItems: 'center' },
  gear: { ...numeral, color: colors.accentBright, fontWeight: '800' },
  divider: { width: 1, backgroundColor: colors.border },
  rpm: { ...numeral, color: colors.textSecondary },
  shift: { color: colors.red, letterSpacing: 1 },
});
