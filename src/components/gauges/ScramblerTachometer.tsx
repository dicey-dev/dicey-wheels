import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Text as SvgText } from 'react-native-svg';
import { colors, fontMono } from '@/theme/colors';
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
  const rpmRatio = safeRpm / maxRpm;
  const activeEndDeg = START_DEG + SWEEP_DEG * rpmRatio;
  const redlineStartDeg = START_DEG + SWEEP_DEG * (shiftLightRpm / maxRpm);
  const isShiftZone = safeRpm >= shiftLightRpm;

  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.41;
  const strokeWidth = size * 0.068;

  const ticks = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const displaySpeed = Math.round(convertSpeed(Math.max(0, speedKmh), units));
  const activeColor = isShiftZone
    ? colors.red
    : safeRpm > redlineRpm * 0.72
      ? colors.gold
      : colors.accent;

  const scale = size / 240;
  return (
    <View style={[styles.wrapper, { width: size, height: size }]}>
      <Svg width={size} height={size}>
        {/* Outer dial bezel */}
        <Circle
          cx={cx}
          cy={cy}
          r={radius + strokeWidth * 0.75}
          fill={colors.surface}
          stroke={isShiftZone ? colors.red : colors.border}
          strokeWidth={isShiftZone ? 2.5 : 1.5}
        />

        {/* Background track */}
        <Path
          d={describeArc(cx, cy, radius, START_DEG, START_DEG + SWEEP_DEG)}
          stroke={colors.surfaceHighlight}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          fill="none"
        />

        {/* Redline zone indicator */}
        <Path
          d={describeArc(cx, cy, radius, redlineStartDeg, START_DEG + SWEEP_DEG)}
          stroke="rgba(239, 68, 68, 0.35)"
          strokeWidth={strokeWidth}
          strokeLinecap="butt"
          fill="none"
        />

        {/* Active RPM fill */}
        {rpmRatio > 0.01 && (
          <Path
            d={describeArc(cx, cy, radius, START_DEG, activeEndDeg)}
            stroke={activeColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            fill="none"
          />
        )}

        {/* Major tick marks & labels (x1000 RPM) */}
        <G>
          {ticks.map((k) => {
            const frac = (k * 1000) / maxRpm;
            if (frac > 1.001) return null;
            const deg = START_DEG + SWEEP_DEG * frac;
            const outer = polarToCartesian(cx, cy, radius - strokeWidth * 0.65, deg);
            const inner = polarToCartesian(cx, cy, radius - strokeWidth * 1.15, deg);
            const labelPt = polarToCartesian(cx, cy, radius - strokeWidth * 1.65, deg);
            const isRedTick = k * 1000 >= shiftLightRpm;
            return (
              <G key={k}>
                <Line
                  x1={inner.x}
                  y1={inner.y}
                  x2={outer.x}
                  y2={outer.y}
                  stroke={isRedTick ? colors.red : colors.textSecondary}
                  strokeWidth={2}
                />
                <SvgText
                  x={labelPt.x}
                  y={labelPt.y + 3.5}
                  fill={isRedTick ? colors.red : colors.textSecondary}
                  fontSize={10}
                  fontWeight="700"
                  textAnchor="middle"
                >
                  {k}
                </SvgText>
              </G>
            );
          })}
        </G>

        {/* Throttle inner mini-arc at bottom */}
        {throttlePct !== null && (
          <>
            <Path
              d={describeArc(cx, cy, radius - strokeWidth * 1.25, 58, 122)}
              stroke={colors.surfaceHighlight}
              strokeWidth={4}
              strokeLinecap="round"
              fill="none"
            />
            {throttlePct > 1 && (
              <Path
                d={describeArc(
                  cx,
                  cy,
                  radius - strokeWidth * 1.25,
                  58,
                  58 + 64 * Math.min(1, Math.max(0, throttlePct / 100))
                )}
                stroke={colors.cyan}
                strokeWidth={4}
                strokeLinecap="round"
                fill="none"
              />
            )}
          </>
        )}
      </Svg>

      {/* Center Digital Readout */}
      <View style={[styles.centerOverlay, { paddingBottom: Math.round(14 * scale) }]} pointerEvents="none">
        {isShiftZone && (
          <View style={styles.shiftPill}>
            <Text style={[styles.shiftText, { fontSize: Math.max(8, Math.round(9 * scale)) }]}>SHIFT</Text>
          </View>
        )}
        <Text
          style={[
            styles.speedValue,
            {
              fontSize: Math.round(42 * scale),
              lineHeight: Math.round(44 * scale),
            },
          ]}
        >
          {displaySpeed}
        </Text>
        <Text style={[styles.speedUnit, { fontSize: Math.max(9, Math.round(10 * scale)) }]}>
          {speedUnitLabel(units).toUpperCase()}
        </Text>
        <View style={styles.bottomRow}>
          <View style={styles.gearBadge}>
            <Text style={[styles.gearLabel, { fontSize: Math.max(8, Math.round(9 * scale)) }]}>G</Text>
            <Text style={[styles.gearValue, { fontSize: Math.max(10, Math.round(12 * scale)) }]}>
              {formatGear(gear)}
            </Text>
          </View>
          <View style={styles.rpmPill}>
            <Text style={[styles.rpmValue, { fontSize: Math.max(10, Math.round(11 * scale)) }]}>
              {rpm !== null ? Math.round(rpm).toLocaleString() : '—'}
            </Text>
            <Text style={[styles.rpmUnit, { fontSize: Math.max(8, Math.round(9 * scale)) }]}>RPM</Text>
          </View>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  centerOverlay: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 6,
  },
  shiftPill: {
    backgroundColor: colors.red,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    marginBottom: 2,
  },
  shiftText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 1.2,
  },
  speedValue: {
    color: colors.text,
    fontSize: 44,
    fontWeight: '800',
    fontFamily: fontMono,
    fontVariant: ['tabular-nums'],
    lineHeight: 46,
  },
  speedUnit: {
    color: colors.textSecondary,
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.4,
    marginBottom: 6,
  },
  bottomRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  gearBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.accentMuted,
    borderWidth: 1,
    borderColor: colors.accent,
    borderRadius: 7,
    paddingHorizontal: 6,
    paddingVertical: 2,
    gap: 3,
  },
  gearLabel: {
    color: colors.accentBright,
    fontSize: 9,
    fontWeight: '700',
  },
  gearValue: {
    color: colors.text,
    fontSize: 12,
    fontWeight: '900',
    fontFamily: fontMono,
  },
  rpmPill: {
    flexDirection: 'row',
    alignItems: 'baseline',
    backgroundColor: colors.surfaceElevated,
    borderRadius: 7,
    paddingHorizontal: 6,
    paddingVertical: 3,
    gap: 3,
  },
  rpmValue: {
    color: colors.text,
    fontSize: 11,
    fontWeight: '700',
    fontFamily: fontMono,
    fontVariant: ['tabular-nums'],
  },
  rpmUnit: {
    color: colors.textMuted,
    fontSize: 9,
    fontWeight: '700',
  },
});
