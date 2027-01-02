import { memo } from 'react';
import Svg, { Circle, Defs, Ellipse, G, LinearGradient, Path, Stop } from 'react-native-svg';
import { colors } from '@/theme/colors';

const GROUND = 94;
const at = (cx: number, r: number, degrees: number) => {
  const a = (degrees * Math.PI) / 180;
  return `${(cx + r * Math.cos(a)).toFixed(2)} ${(r * Math.sin(a)).toFixed(2)}`;
};
const spokes = (r: number) => Array.from({ length: 18 }, (_, i) =>
  `M${at(0, 3.5, i * 20 + (i % 2 ? 24 : -24))}L${at(0, r - 6, i * 20)}`).join('');

function Wheel({ x, r }: { x: number; r: number }) {
  return (
    <G x={x} y={GROUND - r}>
      <Circle r={r - 2.5} stroke="#202429" strokeWidth={5} />
      <Circle r={r} stroke="#515761" strokeWidth={0.7} />
      <Circle r={r - 5.5} stroke="#646B76" strokeWidth={1} />
      <Path d={spokes(r)} stroke="#40464F" strokeWidth={0.5} />
      <Circle r={8} stroke="#3E434A" strokeWidth={1.2} />
      <Circle r={3} fill="#646B76" />
    </G>
  );
}

/** Side profile of an unbranded single-cylinder roadster, lit from above. The headlight is on while the bike is live. */
export const MotorcycleArt = memo(function MotorcycleArt({ lit }: { lit: boolean }) {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 200 100" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <Defs>
        <LinearGradient id="body" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#40464F" /><Stop offset="0.35" stopColor="#262A31" /><Stop offset="1" stopColor="#16191D" />
        </LinearGradient>
        <LinearGradient id="metal" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#616871" /><Stop offset="1" stopColor="#2A2E34" />
        </LinearGradient>
      </Defs>
      <Ellipse cx={100} cy={95} rx={88} ry={3} fill="#000000" fillOpacity={0.55} />
      <Wheel x={38} r={22} />
      <Wheel x={162} r={23.5} />
      {/* Swingarm, shock and frame */}
      <Path d="M38 72L88 66" stroke="#40464F" strokeWidth={4} />
      <Path d="M54 42L50 68" stroke="#5D6570" strokeWidth={2} />
      <Path d="M137 27L112 66 86 74M134 32L92 40 52 38M92 40L84 70" stroke="#30353C" strokeWidth={3.2} />
      {/* Crankcase and cylinder */}
      <Path d="M84 60h26l6 8-3 12q-1 3-5 3H86q-5 0-6-5l-1-10q0-6 5-8z" fill="url(#body)" stroke="#515761" strokeWidth={0.6} />
      <Circle cx={93} cy={71} r={6.5} fill="#1E2227" stroke="#5D6570" strokeWidth={0.8} />
      <Path d="M96 60l5-20 15 4-5 19z" fill="url(#metal)" />
      <Path d="M100.5 43.5l15 4M99.5 47.5l15 4M98.5 51.5l15 4M97.5 55.5l15 4" stroke="#15171B" strokeWidth={1} />
      {/* Exhaust */}
      <Path d="M114 48q9 3 5 13-4 11-16 12-22 1-36-7" stroke="#727984" strokeWidth={2.6} />
      <Path d="M68 66L32 54" stroke="#515761" strokeWidth={6.5} />
      <Path d="M68 64L33 52.5" stroke="#959CA7" strokeWidth={0.8} />
      {/* Side panel, tank and seat */}
      <Path d="M66 44L90 42 86 56 70 55Z" fill="#1E2227" stroke="#3E434A" strokeWidth={0.6} />
      <Path d="M88 41C89 30 99 23 116 23c11 0 19 4 20 9-1 5-10 9-24 10z" fill="url(#body)" />
      <Path d="M89 37C92 28 101 23.5 116 23.5c10 0 17 3 19.5 7.5" stroke="#B0B7C1" strokeWidth={1} />
      <Path d="M95 36q14 2 34-4" stroke={colors.accent} strokeWidth={1} strokeOpacity={0.8} />
      <Path d="M46 36c10-3 18-1 26 0s12-1 17 1l1 5c-14 3-30 2-45-1z" fill="#2B3036" />
      <Path d="M46 36c10-3 18-1 26 0s12-1 17 1" stroke="#959CA7" strokeWidth={0.9} />
      {/* Tail */}
      <Path d="M47 40L28 41q-5 1-7 5" stroke="#3E434A" strokeWidth={2.6} />
      <Path d="M24 41.5h6" stroke={lit ? colors.red : '#5B2A2C'} strokeWidth={2} />
      {/* Fork, fender, bars and mirror */}
      <Path d="M140 21L162 70.5" stroke="#646B76" strokeWidth={3.6} />
      <Path d="M141.5 21L163 69" stroke="#B0B7C1" strokeWidth={0.7} />
      <Path d="M137 62q12-20 38-9" stroke="#3E434A" strokeWidth={3} />
      <Path d="M139 21l-4-9-11 1" stroke="#646B76" strokeWidth={2.2} />
      <Path d="M124 13l-5 .5" stroke="#2B3036" strokeWidth={3.6} />
      <Path d="M136 12l3-7" stroke="#646B76" strokeWidth={1} />
      <Ellipse cx={140} cy={4.5} rx={4.5} ry={2.2} fill="#30353C" />
      {/* Headlight */}
      <Circle cx={149} cy={27} r={7} fill="#1E2227" stroke="#727984" strokeWidth={1} />
      {lit && <Circle cx={154} cy={27} r={11} fill="#E9FFF6" fillOpacity={0.07} />}
      <Path d="M153 21.5a7 7 0 0 1 0 11" stroke={lit ? '#E9FFF6' : '#727984'} strokeWidth={1.8} />
    </Svg>
  );
});
