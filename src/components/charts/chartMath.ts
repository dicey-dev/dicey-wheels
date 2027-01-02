import type { TelemetrySample } from '@/types';

/**
 * Everything the ride chart computes before it draws. Display values are smoothed so the curve
 * reads as one movement; readouts never come from here, they use the recorded sample itself.
 */

export interface PlotPoint {
  x: number;
  y: number;
}

/** One unbroken stretch of recording: display points plus the slope at each, for an exact curve. */
export interface CurveRun {
  points: PlotPoint[];
  slopes: number[];
}

export interface ChartScale {
  low: number;
  high: number;
  ticks: number[];
}

export interface ScaleOptions {
  /** Anchors the axis at zero, for quantities where zero means none. */
  fromZero?: boolean;
  /** Equal headroom on both sides of zero. */
  signed?: boolean;
  /** Smallest span, so sensor noise on a flat reading does not fill the plot. */
  minSpan?: number;
}

function niceStep(rough: number): number {
  const power = 10 ** Math.floor(Math.log10(rough));
  const fraction = rough / power;
  return (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 2.5 ? 2.5 : fraction <= 5 ? 5 : 10) * power;
}

/** Axis limits with a little headroom, and about three round gridlines inside them. */
export function niceScale(min: number, max: number, options: ScaleOptions = {}): ChartScale {
  const { fromZero = false, signed = false, minSpan = 1 } = options;
  if (signed) {
    const reach = Math.max(Math.abs(min), Math.abs(max), minSpan / 2) * 1.08;
    const step = niceStep(reach / 1.9);
    return { low: -reach, high: reach, ticks: [-step, 0, step] };
  }
  let low = fromZero ? Math.min(0, min) : min;
  let high = max;
  if (high - low < minSpan) {
    const middle = (low + high) / 2;
    low = fromZero ? low : middle - minSpan / 2;
    high = fromZero ? low + minSpan : middle + minSpan / 2;
  }
  const span = high - low;
  if (!fromZero) low -= span * 0.06;
  high += span * 0.08;
  // The step that lands closest to three lines.
  let ticks: number[] = [];
  for (const divisor of [1.6, 2.2, 3, 4]) {
    const step = niceStep((high - low) / divisor);
    const candidate: number[] = [];
    for (let i = Math.ceil(low / step - 1e-9); i * step <= high + step * 1e-9; i++) {
      candidate.push(Number((i * step).toPrecision(12)));
    }
    if (!ticks.length || Math.abs(candidate.length - 3) < Math.abs(ticks.length - 3)) ticks = candidate;
  }
  return { low, high, ticks };
}

/** Lowest and highest reading with their sample indices. Null when nothing was recorded. */
export function findExtremes(values: ReadonlyArray<number | null>) {
  let minIndex = -1;
  let maxIndex = -1;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (value === null) continue;
    if (minIndex < 0 || value < values[minIndex]!) minIndex = i;
    if (maxIndex < 0 || value > values[maxIndex]!) maxIndex = i;
  }
  return minIndex < 0 ? null : { minIndex, maxIndex, min: values[minIndex]!, max: values[maxIndex]! };
}

/** Indices where the reading turns by at least `threshold`: summits and stops, not jitter. */
export function turningPoints(values: ReadonlyArray<number | null>, threshold: number): number[] {
  const found: number[] = [];
  let low = -1;
  let high = -1;
  let rising: boolean | null = null;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (value === null) continue;
    if (low < 0 || value < values[low]!) low = i;
    if (high < 0 || value > values[high]!) high = i;
    if (rising !== false && values[high]! - value >= threshold) {
      found.push(high);
      rising = false;
      low = i;
    } else if (rising !== true && value - values[low]! >= threshold) {
      found.push(low);
      rising = true;
      high = i;
    }
    // While climbing only a new high matters, and the other way round.
    if (rising === true) low = i;
    else if (rising === false) high = i;
  }
  return found;
}

/** More than this and the curve would be all turning points again. */
const MAX_ANCHORS = 28;

/** Readings the smoothed curve must still show exactly. The ride's own extremes always come first. */
export function curveAnchors(values: ReadonlyArray<number | null>): number[] {
  const extremes = findExtremes(values);
  if (!extremes) return [];
  const range = extremes.max - extremes.min;
  const anchors = [extremes.maxIndex, extremes.minIndex];
  if (range <= 0) return anchors.slice(0, 1);
  let threshold = range * 0.25;
  let turns = turningPoints(values, threshold);
  while (turns.length > MAX_ANCHORS) {
    threshold *= 1.25;
    turns = turningPoints(values, threshold);
  }
  return [...new Set([...anchors, ...turns])];
}

/** Mean over time: each reading counts for as long as it held, and gaps and pauses count for nothing. */
export function timeWeightedAverage(
  samples: ReadonlyArray<Pick<TelemetrySample, 'elapsedMs' | 'segmentIndex'>>,
  values: ReadonlyArray<number | null>
): number | null {
  let sum = 0;
  let weight = 0;
  let plainSum = 0;
  let plainCount = 0;
  for (let i = 0; i < values.length; i++) {
    const value = values[i];
    if (value === null) continue;
    plainSum += value;
    plainCount++;
    const previous = i > 0 ? values[i - 1] : null;
    if (previous === null || segmentOf(samples[i]) !== segmentOf(samples[i - 1])) continue;
    const dt = samples[i].elapsedMs - samples[i - 1].elapsedMs;
    if (dt <= 0) continue;
    sum += ((value + previous) / 2) * dt;
    weight += dt;
  }
  if (weight > 0) return sum / weight;
  return plainCount ? plainSum / plainCount : null;
}

function segmentOf(sample: Pick<TelemetrySample, 'segmentIndex'>): number {
  return sample.segmentIndex ?? 0;
}

/** Index ranges [from, to] of continuous readings. Missing values and pauses end a run. */
export function splitRuns(
  samples: ReadonlyArray<Pick<TelemetrySample, 'segmentIndex'>>,
  values: ReadonlyArray<number | null>
): Array<[number, number]> {
  const runs: Array<[number, number]> = [];
  let from = -1;
  for (let i = 0; i < values.length; i++) {
    const paused = i > 0 && segmentOf(samples[i]) !== segmentOf(samples[i - 1]);
    if (from >= 0 && (values[i] === null || paused)) {
      runs.push([from, i - 1]);
      from = -1;
    }
    if (values[i] !== null && from < 0) from = i;
  }
  if (from >= 0) runs.push([from, values.length - 1]);
  return runs;
}

/** Triangular rolling mean. The window shrinks at the ends, so a run starts and stops where it did. */
export function smoothSeries(values: number[], radius = 2): number[] {
  return values.map((_, i) => {
    const reach = Math.min(radius, i, values.length - 1 - i);
    let sum = 0;
    let weight = 0;
    for (let offset = -reach; offset <= reach; offset++) {
      const w = reach + 1 - Math.abs(offset);
      sum += values[i + offset] * w;
      weight += w;
    }
    return sum / weight;
  });
}

/** Display points per run at most; about one every 3 px on a phone. */
const MAX_POINTS = 120;
/** How far a restored peak blends into its neighbours, in display points. */
const PEAK_SPREAD = 3;

/**
 * Smoothed display values for one run. `anchors` are sample indices whose exact reading the curve
 * must still pass through (the ride's real peaks); the lift fades out over the neighbouring points
 * so a peak stays a summit instead of turning into a needle.
 */
export function displayRun(
  samples: ReadonlyArray<Pick<TelemetrySample, 'elapsedMs'>>,
  values: ReadonlyArray<number | null>,
  [from, to]: [number, number],
  anchors: ReadonlyArray<number>,
  maxPoints = MAX_POINTS
): Array<{ t: number; v: number }> {
  const length = to - from + 1;
  const bucket = Math.max(1, Math.ceil(length / maxPoints));
  const inRun = anchors.filter((index) => index >= from && index <= to);
  const times: number[] = [];
  const means: number[] = [];
  const anchorAt = new Map<number, number>();
  for (let start = from; start <= to; start += bucket) {
    const end = Math.min(to, start + bucket - 1);
    let sum = 0;
    for (let i = start; i <= end; i++) sum += values[i]!;
    const slot = means.length;
    means.push(sum / (end - start + 1));
    const anchor = inRun.find((index) => index >= start && index <= end);
    if (anchor !== undefined) {
      anchorAt.set(slot, values[anchor]!);
      times.push(samples[anchor].elapsedMs);
    } else {
      times.push((samples[start].elapsedMs + samples[end].elapsedMs) / 2);
    }
  }
  // Buckets are averaged first; the ends still belong exactly where the recording starts and stops.
  const last = means.length - 1;
  if (!anchorAt.has(0)) {
    times[0] = samples[from].elapsedMs;
    means[0] = values[from]!;
  }
  if (last > 0 && !anchorAt.has(last)) {
    times[last] = samples[to].elapsedMs;
    means[last] = values[to]!;
  }
  const smooth = smoothSeries(means, 2);
  for (const [slot, exact] of anchorAt) {
    const lift = exact - smooth[slot];
    for (let offset = -PEAK_SPREAD; offset <= PEAK_SPREAD; offset++) {
      const i = slot + offset;
      if (i < 0 || i > last) continue;
      const fade = 0.5 + 0.5 * Math.cos((Math.PI * offset) / (PEAK_SPREAD + 1));
      const lifted = smooth[i] + lift * fade;
      // A neighbour may approach the peak but never pass it.
      smooth[i] = lift >= 0 ? Math.min(exact, lifted) : Math.max(exact, lifted);
    }
  }
  for (const [slot, exact] of anchorAt) smooth[slot] = exact;
  return smooth.map((v, i) => ({ t: times[i], v }));
}

/** Monotone cubic slopes (Fritsch and Carlson): fluid, and never above a real peak or below zero. */
export function monotoneSlopes(points: PlotPoint[]): number[] {
  const n = points.length;
  if (n < 2) return points.map(() => 0);
  const secants: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = points[i + 1].x - points[i].x;
    secants.push(dx > 0 ? (points[i + 1].y - points[i].y) / dx : 0);
  }
  const slopes = points.map((_, i) => {
    if (i === 0) return secants[0];
    if (i === n - 1) return secants[n - 2];
    return secants[i - 1] * secants[i] <= 0 ? 0 : (secants[i - 1] + secants[i]) / 2;
  });
  for (let i = 0; i < n - 1; i++) {
    if (secants[i] === 0) {
      slopes[i] = 0;
      slopes[i + 1] = 0;
      continue;
    }
    const a = slopes[i] / secants[i];
    const b = slopes[i + 1] / secants[i];
    const reach = a * a + b * b;
    if (reach > 9) {
      const scale = 3 / Math.sqrt(reach);
      slopes[i] = scale * a * secants[i];
      slopes[i + 1] = scale * b * secants[i];
    }
  }
  return slopes;
}

export interface CurveInput {
  samples: ReadonlyArray<TelemetrySample>;
  values: ReadonlyArray<number | null>;
  toX: (elapsedMs: number) => number;
  toY: (value: number) => number;
  /** Sample indices the curve must hit exactly. */
  anchors?: ReadonlyArray<number>;
}

export function buildCurve({ samples, values, toX, toY, anchors = [] }: CurveInput): CurveRun[] {
  const runs = splitRuns(samples, values);
  // Long rides share the point budget between runs by length, so many short stops stay cheap.
  const total = runs.reduce((sum, [from, to]) => sum + to - from + 1, 0);
  return runs.map((run) => {
    const share = Math.max(8, Math.round((MAX_POINTS * (run[1] - run[0] + 1)) / total));
    const points = displayRun(samples, values, run, anchors, share).map(({ t, v }) => ({ x: toX(t), y: toY(v) }));
    return { points, slopes: monotoneSlopes(points) };
  });
}

const f = (n: number) => n.toFixed(1);

function runSegments({ points, slopes }: CurveRun): string {
  let path = '';
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const third = (b.x - a.x) / 3;
    path += `C${f(a.x + third)} ${f(a.y + slopes[i] * third)} ${f(b.x - third)} ${f(b.y - slopes[i + 1] * third)} ${f(b.x)} ${f(b.y)}`;
  }
  return path;
}

/** Bezier stroke through every run. A lone reading becomes a dot through its round cap. */
export function curveLine(runs: CurveRun[]): string {
  return runs
    .map((run) => {
      const [start] = run.points;
      return `M${f(start.x)} ${f(start.y)}${run.points.length > 1 ? runSegments(run) : 'h0.1'}`;
    })
    .join('');
}

/** The same curve closed down (or up) to a baseline, for the gradient fill. */
export function curveArea(runs: CurveRun[], baselineY: number): string {
  return runs
    .filter((run) => run.points.length > 1)
    .map((run) => {
      const start = run.points[0];
      const end = run.points[run.points.length - 1];
      return `M${f(start.x)} ${f(baselineY)}L${f(start.x)} ${f(start.y)}${runSegments(run)}L${f(end.x)} ${f(baselineY)}Z`;
    })
    .join('');
}

/** Height of the drawn curve at `x`, so the scrubbing puck rides the line. Null inside a gap. */
export function curveYAt(runs: CurveRun[], x: number): number | null {
  for (const { points, slopes } of runs) {
    const last = points.length - 1;
    if (x < points[0].x - 0.5 || x > points[last].x + 0.5) continue;
    if (last === 0) return points[0].y;
    let low = 0;
    let high = last - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (points[middle].x <= x) low = middle;
      else high = middle - 1;
    }
    const a = points[low];
    const b = points[low + 1];
    const width = b.x - a.x;
    if (width <= 0) return a.y;
    const t = Math.max(0, Math.min(1, (x - a.x) / width));
    const t2 = t * t;
    const t3 = t2 * t;
    return (
      (2 * t3 - 3 * t2 + 1) * a.y +
      (t3 - 2 * t2 + t) * width * slopes[low] +
      (3 * t2 - 2 * t3) * b.y +
      (t3 - t2) * width * slopes[low + 1]
    );
  }
  return null;
}

/** Terrain behind the curve only informs when the road really climbs. */
const MIN_TERRAIN_SPAN_M = 40;

/** Elevation silhouette for the lower part of the plot, or null without altitude. */
export function elevationBackdrop(
  samples: ReadonlyArray<TelemetrySample>,
  toX: (elapsedMs: number) => number,
  top: number,
  height: number
): string | null {
  const values = samples.map((s) => (s.altitudeM !== null && Number.isFinite(s.altitudeM) ? s.altitudeM : null));
  const extremes = findExtremes(values);
  if (!extremes) return null;
  const span = Math.max(MIN_TERRAIN_SPAN_M, extremes.max - extremes.min);
  const bottom = top + height;
  // The lowest road keeps a sliver of ground, and the summit stays below the busy top of the plot.
  const toY = (m: number) => bottom - height * (0.08 + (0.6 * (m - extremes.min)) / span);
  const path = curveArea(buildCurve({ samples, values, toX, toY, anchors: [extremes.maxIndex] }), bottom);
  return path || null;
}

export interface HighlightMarker {
  index: number;
  elapsedMs: number;
  distanceKm: number;
}

/** Starred samples in ride order. */
export function highlightMarkers(samples: ReadonlyArray<TelemetrySample>): HighlightMarker[] {
  return samples.flatMap((sample, index) =>
    sample.isHighlight ? [{ index, elapsedMs: sample.elapsedMs, distanceKm: sample.distanceKm }] : []
  );
}

/** Sample recorded closest to an elapsed time; elapsed time never decreases within a ride. */
export function nearestSampleIndex(
  samples: ReadonlyArray<Pick<TelemetrySample, 'elapsedMs'>>,
  elapsedMs: number
): number {
  let low = 0;
  let high = samples.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (samples[middle].elapsedMs < elapsedMs) low = middle + 1;
    else high = middle;
  }
  const before = low - 1;
  return before >= 0 && elapsedMs - samples[before].elapsedMs < samples[low].elapsedMs - elapsedMs
    ? before
    : low;
}

/** A replay lasts long enough to follow and never outstays its welcome. */
export function replayDurationMs(sampleCount: number): number {
  return Math.max(8_000, Math.min(40_000, sampleCount * 40));
}

/** Ride time reached after `playedMs` of a replay that began at `fromMs`. */
export function replayElapsedAt(playedMs: number, fromMs: number, startMs: number, endMs: number, durationMs: number): number {
  return Math.min(endMs, fromMs + (playedMs / durationMs) * (endMs - startMs));
}
