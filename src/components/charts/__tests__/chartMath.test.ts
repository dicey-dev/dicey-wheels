import { generateSampleNandiHillsRide } from '@/storage/sampleRideSeeder';
import type { TelemetrySample } from '@/types';
import {
  buildCurve, curveAnchors, curveArea, curveLine, curveYAt, displayRun, elevationBackdrop, findExtremes,
  highlightMarkers, monotoneSlopes, nearestSampleIndex, niceScale, replayDurationMs, replayElapsedAt, smoothSeries,
  splitRuns, timeWeightedAverage, turningPoints,
} from '../chartMath';

const ride = generateSampleNandiHillsRide();
const base = ride.samples[0];
const sample = (elapsedMs: number, patch: Partial<TelemetrySample> = {}): TelemetrySample => ({
  ...base, elapsedMs, timestamp: elapsedMs, segmentIndex: 0, isHighlight: false, altitudeM: null, ...patch,
});
const series = (values: Array<number | null>, patch: (i: number) => Partial<TelemetrySample> = () => ({})) =>
  values.map((_, i) => sample(i * 1000, patch(i)));

describe('smoothing', () => {
  it('takes the jitter out of a noisy reading and keeps its level', () => {
    const noisy = Array.from({ length: 60 }, (_, i) => 50 + (i % 2 ? 4 : -4));
    const smooth = smoothSeries(noisy);
    const wobble = (v: number[]) => v.slice(1).reduce((sum, x, i) => sum + Math.abs(x - v[i]), 0);
    expect(wobble(smooth)).toBeLessThan(wobble(noisy) / 4);
    expect(smooth.reduce((a, b) => a + b) / 60).toBeCloseTo(50, 0);
  });

  it('starts and ends where the recording does, and never leaves its range', () => {
    const values = [0, 30, 10, 60, 20, 80];
    const smooth = smoothSeries(values);
    expect(smooth[0]).toBe(0);
    expect(smooth[5]).toBe(80);
    expect(Math.min(...smooth)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...smooth)).toBeLessThanOrEqual(80);
  });

  it('shows the real peak exactly even when samples are bucketed', () => {
    const values = Array.from({ length: 2000 }, (_, i) => (i === 977 ? 104 : 50));
    const run = displayRun(series(values), values, [0, 1999], curveAnchors(values), 100);
    expect(run.length).toBeLessThanOrEqual(100);
    expect(Math.max(...run.map(({ v }) => v))).toBe(104);
    expect(run.find(({ v }) => v === 104)?.t).toBe(977_000);
  });

  it('never overshoots between points', () => {
    const points = [0, 0, 100, 100, 20, 90].map((y, i) => ({ x: i * 10, y }));
    const run = { points, slopes: monotoneSlopes(points) };
    for (let x = 0; x <= 50; x += 0.25) {
      const y = curveYAt([run], x)!;
      const i = Math.min(4, Math.floor(x / 10));
      expect(y).toBeGreaterThanOrEqual(Math.min(points[i].y, points[i + 1].y) - 1e-6);
      expect(y).toBeLessThanOrEqual(Math.max(points[i].y, points[i + 1].y) + 1e-6);
    }
  });
});

describe('curve', () => {
  const identity = { toX: (ms: number) => ms / 1000, toY: (v: number) => v };

  it('breaks at missing readings and at pauses instead of bridging them', () => {
    const values = [10, 20, null, 30, 40, 50];
    const samples = series(values, (i) => ({ segmentIndex: i >= 5 ? 1 : 0 }));
    expect(splitRuns(samples, values)).toEqual([[0, 1], [3, 4], [5, 5]]);
    const runs = buildCurve({ samples, values, ...identity });
    expect(curveLine(runs).match(/M/g)).toHaveLength(3);
    // A lone reading has no area, but still leaves a dot.
    expect(curveArea(runs, 0).match(/Z/g)).toHaveLength(2);
    expect(curveYAt(runs, 2)).toBeNull();
    expect(curveYAt(runs, 4)).toBeCloseTo(40);
  });

  it('passes through every recorded summit of the sample ride', () => {
    const values = ride.samples.map((s) => s.speedKmh);
    const anchors = curveAnchors(values);
    const runs = buildCurve({
      samples: ride.samples, values, toX: (ms) => ms, toY: (v) => v, anchors: anchors.slice(0, 1),
    });
    const { maxIndex, max } = findExtremes(values)!;
    expect(anchors[0]).toBe(maxIndex);
    expect(curveYAt(runs, ride.samples[maxIndex].elapsedMs)).toBeCloseTo(max, 5);
  });

  it('finds real turns and ignores jitter', () => {
    expect(turningPoints([0, 1, 0, 1, 50, 49, 50, 49, 2, 3, 2, 60], 20)).toEqual([0, 4, 8]);
    expect(curveAnchors([null, null])).toEqual([]);
    expect(curveAnchors([5, 5, 5])).toHaveLength(1);
  });
});

describe('average', () => {
  it('weights readings by how long they held', () => {
    const samples = [sample(0), sample(1000), sample(11_000)];
    expect(timeWeightedAverage(samples, [0, 100, 100])).toBeCloseTo((50 + 1000) / 11);
  });

  it('does not count a pause or a gap', () => {
    const samples = [sample(0), sample(1000), sample(600_000, { segmentIndex: 1 }), sample(601_000, { segmentIndex: 1 })];
    expect(timeWeightedAverage(samples, [60, 60, 20, 20])).toBe(40);
    expect(timeWeightedAverage([sample(0), sample(1), sample(2)], [null, 7, null])).toBe(7);
    expect(timeWeightedAverage([sample(0)], [null])).toBeNull();
  });
});

describe('scale', () => {
  it.each([[0, 104], [0, 12], [0, 9400], [620, 1478], [72, 168]])('puts about three round gridlines on %p to %p', (min, max) => {
    const { low, high, ticks } = niceScale(min, max);
    expect(ticks.length).toBeGreaterThanOrEqual(2);
    expect(ticks.length).toBeLessThanOrEqual(5);
    expect(low).toBeLessThanOrEqual(min);
    expect(high).toBeGreaterThan(max);
    ticks.forEach((tick) => expect(tick).toBeLessThanOrEqual(high));
  });

  it('centres signed acceleration on zero', () => {
    const { low, high, ticks } = niceScale(-6, 3, { signed: true });
    expect(low).toBe(-high);
    expect(high).toBeGreaterThan(6);
    expect(ticks[1]).toBe(0);
    expect(ticks[0]).toBe(-ticks[2]);
  });

  it('keeps sensor noise on a flat reading small', () => {
    const { low, high } = niceScale(88, 89, { minSpan: 20 });
    expect(high - low).toBeGreaterThanOrEqual(20);
  });
});

describe('highlights', () => {
  it('lists starred samples in ride order with where they happened', () => {
    const samples = [sample(0), sample(1000, { isHighlight: true, distanceKm: 1.5 }), sample(2000),
      sample(3000, { isHighlight: true, distanceKm: 4 })];
    expect(highlightMarkers(samples)).toEqual([
      { index: 1, elapsedMs: 1000, distanceKm: 1.5 }, { index: 3, elapsedMs: 3000, distanceKm: 4 },
    ]);
    expect(highlightMarkers(ride.samples)).toHaveLength(ride.samples.filter((s) => s.isHighlight).length);
  });
});

describe('elevation backdrop', () => {
  const ys = (path: string) => [...path.matchAll(/-?\d+\.\d [-\d]+\.\d/g)].map(([pair]) => Number(pair.split(' ')[1]));
  const toX = (ms: number) => ms / 100;

  it('closes on the plot floor and stays in its lower part', () => {
    const samples = Array.from({ length: 50 }, (_, i) => sample(i * 1000, { altitudeM: 600 + i * 15 }));
    const path = elevationBackdrop(samples, toX, 20, 180)!;
    expect(path.startsWith('M0.0 200.0')).toBe(true);
    expect(path.endsWith('Z')).toBe(true);
    expect(Math.max(...ys(path))).toBe(200);
    expect(Math.min(...ys(path))).toBeGreaterThan(20 + 180 * 0.3);
  });

  it('keeps a flat road flat and needs altitude at all', () => {
    const flat = Array.from({ length: 50 }, (_, i) => sample(i * 1000, { altitudeM: 900 + (i % 2) * 2 }));
    expect(Math.min(...ys(elevationBackdrop(flat, toX, 0, 100)!))).toBeGreaterThan(85);
    expect(elevationBackdrop(series([1, 2, 3]), toX, 0, 100)).toBeNull();
  });
});

describe('scrubbing and replay', () => {
  it('finds the nearest sample from either side', () => {
    const samples = [0, 1000, 2000, 9000].map((ms) => sample(ms));
    expect([-5, 400, 600, 5000, 6000, 99_999].map((ms) => nearestSampleIndex(samples, ms))).toEqual([0, 0, 1, 2, 3, 3]);
  });

  it('plays every ride within a watchable time and lands exactly on the finish', () => {
    expect(replayDurationMs(10)).toBe(8000);
    expect(replayDurationMs(100_000)).toBe(40_000);
    expect(replayElapsedAt(0, 30, 0, 100, 10)).toBe(30);
    expect(replayElapsedAt(5, 0, 0, 100, 10)).toBe(50);
    expect(replayElapsedAt(50, 30, 0, 100, 10)).toBe(100);
  });
});
