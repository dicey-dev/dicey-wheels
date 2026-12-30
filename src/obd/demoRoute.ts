// Procedurally generated synthetic mountain-pass coordinates for the offline simulator.
// Original mathematical curve; not derived from any external map or routing dataset.
const ORIGIN_LAT = 13.352;
const ORIGIN_LNG = 77.668;
const POINT_COUNT = 96;

export const demoRoute: [number, number][] = Array.from({ length: POINT_COUNT }, (_, i) => {
  const t = i / (POINT_COUNT - 1);
  // Sweeping valley approach transitioning into tighter upper-pass switchbacks.
  const northDeg = 0.024 * t + 0.0022 * Math.sin(t * Math.PI * 3);
  const switchbackAmp = 0.0025 + 0.0045 * t * t;
  const eastDeg = 0.014 * t + switchbackAmp * Math.sin(t * Math.PI * 8);
  return [
    Number((ORIGIN_LAT + northDeg).toFixed(5)),
    Number((ORIGIN_LNG + eastDeg).toFixed(5)),
  ];
});
