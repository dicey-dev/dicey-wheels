import React, { memo, useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View } from 'react-native';
import Svg, {
  Circle, Defs, G, Line, LinearGradient, Path, RadialGradient, Rect, Stop, Text as SvgText,
} from 'react-native-svg';
import { convertSpeed, DEFAULT_BIKE_PROFILE, formatGear, speedUnitLabel } from '@/config/bikeProfile';
import { colors } from '@/theme/colors';
import { fonts, numeral } from '@/theme/typography';
import type { UnitSystem } from '@/types';
import {
  arcPath, DIAL_START_DEG, DIAL_STOP_DEG, DIAL_SWEEP_DEG, dialMaxThousands, needleAngle, polar,
  redZoneStartRpm, shiftPips,
} from './dialMath';

export interface TachometerGaugeProps {
  /** Null shows a dash and rests the pointer on its stop: a missing reading is not zero. */
  rpm: number | null;
  speedKmh: number | null;
  /** Estimated gear, null whenever it is not known. */
  gear?: number | null;
  redlineRpm?: number;
  /** Null turns the shift light off. */
  shiftLightRpm?: number | null;
  units?: UnitSystem;
  size?: number;
  /** Replaces the speed while the ride is paused. */
  pausedHint?: string | null;
}

/** The dial is drawn on a 296-unit square whose edge is the edge of the bezel. */
const BOX = 296;
const C = BOX / 2;
const SWEEP_R = 136;
const SWEEP_LENGTH = (Math.PI * 2 * SWEEP_R * DIAL_SWEEP_DEG) / 360;
const PIP_X = [C - 15, C, C + 15] as const;
const PIP_Y = 90;
const GEAR = { x: C - 18, y: 236, width: 36, height: 41 } as const;

const AnimatedPath = Animated.createAnimatedComponent(Path);
const wholeNumber = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });

/** Everything that never moves: bezel, face, ticks, numbers and the red band. */
const DialFace = memo(function DialFace({ size, redlineRpm }: { size: number; redlineRpm: number }) {
  const thousands = dialMaxThousands(redlineRpm);
  const maxRpm = thousands * 1000;
  const redZone = redZoneStartRpm(redlineRpm);
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${BOX} ${BOX}`}>
      <Defs>
        <LinearGradient id="bezel" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#6F7785" />
          <Stop offset="0.3" stopColor="#252A32" />
          <Stop offset="0.55" stopColor="#4A515E" />
          <Stop offset="0.8" stopColor="#171A20" />
          <Stop offset="1" stopColor="#6F7785" />
        </LinearGradient>
        <LinearGradient id="chamfer" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#FFFFFF" stopOpacity="0.7" />
          <Stop offset="0.45" stopColor="#FFFFFF" stopOpacity="0.1" />
          <Stop offset="1" stopColor="#FFFFFF" stopOpacity="0.16" />
        </LinearGradient>
        <RadialGradient id="face" cx="50%" cy="50%" r="50%">
          <Stop offset="0.5" stopColor="#15181D" />
          <Stop offset="0.82" stopColor="#0E1115" />
          <Stop offset="1" stopColor="#08090C" />
        </RadialGradient>
      </Defs>
      <Circle cx={C} cy={C} r={147.5} fill="#050608" />
      <Circle cx={C} cy={C} r={145.5} fill="none" stroke="url(#bezel)" strokeWidth={5} />
      {/* Brushed metal: fine radial scratches around the ring. */}
      <Circle cx={C} cy={C} r={145.5} fill="none" stroke="#FFFFFF" strokeOpacity={0.1} strokeWidth={5}
        strokeDasharray="0.6 1.685" />
      <Circle cx={C} cy={C} r={147.4} fill="none" stroke="url(#chamfer)" strokeWidth={0.9} />
      <Circle cx={C} cy={C} r={142.2} fill="none" stroke="#000000" strokeWidth={1.6} />
      <Circle cx={C} cy={C} r={141.4} fill="url(#face)" />
      <Circle cx={C} cy={C} r={141} fill="none" stroke="#FFFFFF" strokeOpacity={0.09} strokeWidth={0.75} />
      <Path d={arcPath(C, SWEEP_R, needleAngle(redZone, maxRpm) + 0.3, DIAL_START_DEG + DIAL_SWEEP_DEG)}
        stroke={colors.red} strokeWidth={5} fill="none" />
      {Array.from({ length: thousands * 4 + 1 }, (_, i) => {
        const rpm = i * 250;
        const angle = needleAngle(rpm, maxRpm);
        const major = i % 4 === 0;
        const half = i % 2 === 0;
        const red = rpm >= redZone;
        const outer = polar(C, 131.5, angle);
        const inner = polar(C, major ? 119 : half ? 124 : 127, angle);
        const number = polar(C, 104.5, angle);
        return (
          <G key={i}>
            <Line x1={outer.x} y1={outer.y} x2={inner.x} y2={inner.y}
              stroke={red ? (major ? '#FF8080' : '#D65252') : major ? colors.text : half ? '#C9CED6' : '#8A92A0'}
              strokeWidth={major ? 2.1 : half ? 1.2 : 0.9} />
            {major && (
              <SvgText x={number.x} y={number.y + 7} textAnchor="middle" fontFamily={fonts.medium}
                fontSize={thousands > 12 ? 17 : 20} fill={red ? '#FF8080' : colors.text}>
                {i / 4}
              </SvgText>
            )}
          </G>
        );
      })}
    </Svg>
  );
});

/** A faceted pointer: one lit side, one shaded side and a bright ridge. Points straight up at 0°. */
const Needle = memo(function Needle({ size, hot }: { size: number; hot: boolean }) {
  const [lit, shaded, ridge] = hot ? ['#FF6B6B', '#D42F2F', '#FFD0D0'] : ['#5BE3B1', '#1FB980', '#D6FBEC'];
  const at = (y: number) => C + y;
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${BOX} ${BOX}`}>
      <Path d={`M${C - 9} ${at(-70)}L${C - 3.5} ${at(-130)}L${C} ${at(-136)}L${C + 3.5} ${at(-130)}L${C + 9} ${at(-70)}Z`}
        fill={hot ? colors.red : colors.accent} fillOpacity={0.16} />
      <Path d={`M${C - 4.3} ${at(-70)}L${C - 1.3} ${at(-130.5)}L${C} ${at(-133.5)}L${C + 1.3} ${at(-130.5)}L${C + 4.3} ${at(-70)}Z`}
        fill="#050608" stroke="#050608" strokeWidth={1.6} strokeLinejoin="round" />
      <Path d={`M${C} ${at(-70)}V${at(-133.5)}L${C - 1.3} ${at(-130.5)}L${C - 4.3} ${at(-70)}Z`} fill={lit} />
      <Path d={`M${C} ${at(-70)}V${at(-133.5)}L${C + 1.3} ${at(-130.5)}L${C + 4.3} ${at(-70)}Z`} fill={shaded} />
      <Path d={`M${C} ${at(-70)}V${at(-131)}`} stroke={ridge} strokeWidth={0.7} />
    </Svg>
  );
});

/** Recessed centre and gear window. It sits over the pointer and hides its hub. */
const DialWell = memo(function DialWell({ size }: { size: number }) {
  return (
    <Svg width={size} height={size} viewBox={`0 0 ${BOX} ${BOX}`}>
      <Defs>
        <LinearGradient id="recess" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#000000" />
          <Stop offset="0.55" stopColor="#15181D" />
          <Stop offset="1" stopColor="#4A515E" />
        </LinearGradient>
        <RadialGradient id="well" cx="50%" cy="62%" r="62%">
          <Stop offset="0" stopColor="#101317" />
          <Stop offset="0.75" stopColor="#0A0C0F" />
          <Stop offset="1" stopColor="#050608" />
        </RadialGradient>
        <LinearGradient id="gearDrum" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#08090C" />
          <Stop offset="0.4" stopColor="#20252D" />
          <Stop offset="0.6" stopColor="#151920" />
          <Stop offset="1" stopColor="#08090C" />
        </LinearGradient>
      </Defs>
      <Circle cx={C} cy={C} r={78.5} fill="#050608" />
      <Circle cx={C} cy={C} r={77.5} fill="none" stroke="url(#recess)" strokeWidth={2} />
      <Circle cx={C} cy={C} r={76.5} fill="url(#well)" />
      <Circle cx={C} cy={C} r={74.8} fill="none" stroke="#000000" strokeOpacity={0.55} strokeWidth={3.4} />
      {PIP_X.map((x) => (
        <G key={x}>
          <Circle cx={x} cy={PIP_Y} r={4.5} fill="#050608" stroke="#3B424D" strokeWidth={0.9} />
          <Circle cx={x} cy={PIP_Y} r={3.3} fill="#1B2027" />
        </G>
      ))}
      <Rect {...GEAR} rx={6.5} fill="#050608" />
      <Rect x={GEAR.x + 1.5} y={GEAR.y + 1.5} width={GEAR.width - 3} height={GEAR.height - 3} rx={5}
        fill="url(#gearDrum)" stroke="#FFFFFF" strokeOpacity={0.16} strokeWidth={1} />
    </Svg>
  );
});

/** Lit jewels. At the shift point all three flash, on the native side so a busy JS thread cannot stall them. */
const ShiftJewels = memo(function ShiftJewels({ size, lit, flash }: { size: number; lit: number; flash: boolean }) {
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!flash) {
      opacity.setValue(1);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.15, duration: 70, useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 1, duration: 70, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [flash, opacity]);
  if (lit === 0) return null;
  const color = flash ? '#FF4D4D' : colors.accent;
  return (
    <Animated.View style={[StyleSheet.absoluteFill, { opacity }]}>
      <Svg width={size} height={size} viewBox={`0 0 ${BOX} ${BOX}`}>
        {PIP_X.slice(0, lit).map((x) => (
          <G key={x}>
            <Circle cx={x} cy={PIP_Y} r={7} fill={color} fillOpacity={0.22} />
            <Circle cx={x} cy={PIP_Y} r={3.4} fill={color} />
            <Path d={`M${x - 1.9} ${PIP_Y - 1.1}a2.2 2.2 0 0 1 2.6 -1.1`} stroke="#FFFFFF" strokeOpacity={0.6}
              strokeWidth={0.8} strokeLinecap="round" fill="none" />
          </G>
        ))}
      </Svg>
    </Animated.View>
  );
});

/** Mechanical rev counter with the road speed in its centre and the gear in a window below. */
export const TachometerGauge: React.FC<TachometerGaugeProps> = ({
  rpm,
  speedKmh,
  gear = null,
  redlineRpm = DEFAULT_BIKE_PROFILE.redlineRpm,
  shiftLightRpm = DEFAULT_BIKE_PROFILE.shiftLightRpm,
  units = 'metric',
  size = BOX,
  pausedHint = null,
}) => {
  const paused = pausedHint !== null;
  const shownRpm = paused ? null : rpm;
  const maxRpm = dialMaxThousands(redlineRpm) * 1000;
  const angle = needleAngle(shownRpm, maxRpm);
  const { lit, flash } = shiftPips(shownRpm, shiftLightRpm);

  // The pointer runs on the native driver; the sweep has to redraw a path, so it cannot.
  const pointer = useRef(new Animated.Value(DIAL_STOP_DEG)).current;
  const sweep = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const motion = { duration: 220, easing: Easing.out(Easing.quad) };
    const animation = Animated.parallel([
      Animated.timing(pointer, { toValue: angle, useNativeDriver: true, ...motion }),
      Animated.timing(sweep, {
        toValue: Math.max(0, (angle - DIAL_START_DEG) / DIAL_SWEEP_DEG), useNativeDriver: false, ...motion,
      }),
    ]);
    animation.start();
    return () => animation.stop();
  }, [angle, pointer, sweep]);
  const rotate = useMemo(
    () => pointer.interpolate({ inputRange: [0, 720], outputRange: ['90deg', '810deg'] }),
    [pointer]
  );
  const dashOffset = useMemo(
    () => sweep.interpolate({ inputRange: [0, 1], outputRange: [SWEEP_LENGTH, 0] }),
    [sweep]
  );

  const k = size / BOX;
  const speed = speedKmh === null ? '—' : String(Math.round(convertSpeed(speedKmh, units)));
  const unit = speedUnitLabel(units);
  const rpmText = shownRpm === null ? '—' : wholeNumber.format(shownRpm);
  const gearText = paused ? '—' : formatGear(gear);
  const spoken = paused
    ? `Paused. ${pausedHint}`
    : `Speed ${speedKmh === null ? 'not available' : `${speed} ${unit}`}, engine ${
      shownRpm === null ? 'not available' : `${rpmText} rpm`}${gear === null ? '' : `, gear ${gear}`}`;

  return (
    <View style={{ width: size, height: size }} accessible accessibilityRole="image" accessibilityLabel={spoken}>
      <DialFace size={size} redlineRpm={redlineRpm} />
      <Svg width={size} height={size} viewBox={`0 0 ${BOX} ${BOX}`} style={StyleSheet.absoluteFill}>
        <AnimatedPath d={arcPath(C, SWEEP_R, DIAL_START_DEG, DIAL_START_DEG + DIAL_SWEEP_DEG)} fill="none"
          stroke={flash ? colors.red : colors.accent} strokeWidth={3} strokeDasharray={`${SWEEP_LENGTH} ${SWEEP_LENGTH}`}
          strokeDashoffset={dashOffset} />
      </Svg>
      <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ rotate }] }]}>
        <Needle size={size} hot={flash} />
      </Animated.View>
      <View style={StyleSheet.absoluteFill}>
        <DialWell size={size} />
        <ShiftJewels size={size} lit={lit} flash={flash} />
      </View>

      {paused ? (
        <View style={[styles.center, { top: 104 * k, height: 92 * k }]}>
          <Text style={[styles.paused, { fontSize: 32 * k }]} allowFontScaling={false}>Paused</Text>
          <Text style={[styles.hint, { fontSize: 13 * k, lineHeight: 16 * k, width: 124 * k }]}
            allowFontScaling={false} numberOfLines={2}>
            {pausedHint}
          </Text>
        </View>
      ) : (
        <>
          <Text style={[styles.rpm, { top: 97 * k, fontSize: 13.5 * k }]} allowFontScaling={false}>
            {rpmText}<Text style={styles.rpmUnit}> rpm</Text>
          </Text>
          <Text style={[styles.speed, { top: 108 * k, fontSize: (speed.length > 2 ? 68 : 82) * k, lineHeight: 84 * k }]}
            allowFontScaling={false} numberOfLines={1}>
            {speed}
          </Text>
          <Text style={[styles.unit, { top: 188 * k, fontSize: 13 * k }]} allowFontScaling={false}>{unit}</Text>
        </>
      )}
      <Text style={[styles.gear, { top: GEAR.y * k, height: GEAR.height * k, lineHeight: GEAR.height * k, fontSize: 27 * k },
        gearText === '—' && styles.noGear]} allowFontScaling={false}>
        {gearText}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  center: { position: 'absolute', left: 0, right: 0, alignItems: 'center', justifyContent: 'center' },
  paused: { color: colors.text, fontFamily: fonts.medium },
  hint: { color: colors.textSecondary, fontFamily: fonts.regular, textAlign: 'center' },
  rpm: { ...numeral, position: 'absolute', left: 0, right: 0, textAlign: 'center' },
  rpmUnit: { color: colors.textSecondary, fontFamily: fonts.regular },
  speed: {
    ...numeral, position: 'absolute', left: 0, right: 0, textAlign: 'center', letterSpacing: -2,
    includeFontPadding: false,
  },
  unit: {
    position: 'absolute', left: 0, right: 0, textAlign: 'center', color: colors.textSecondary,
    fontFamily: fonts.regular,
  },
  gear: {
    ...numeral, position: 'absolute', left: 0, right: 0, textAlign: 'center', fontFamily: fonts.semibold,
    includeFontPadding: false,
  },
  noGear: { color: colors.textMuted },
});
