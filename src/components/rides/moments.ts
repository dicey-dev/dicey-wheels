import type { IconName } from '@/components/live/shared';
import { getMetricValue } from '@/components/map/heatmapUtils';
import { convertSpeed, GRAVITY_MS2, speedUnitLabel } from '@/config/bikeProfile';
import { colors } from '@/theme/colors';
import type { HeatmapMetric, PeakEvent, RideStats, TelemetrySample, UnitSystem } from '@/types';

/** A point in the ride worth jumping to. `index` is into the ride's samples. */
export interface Moment {
  key: string;
  label: string;
  value: string;
  icon: IconName;
  color: string;
  index: number;
  /** Metric that explains this moment; highlights keep whatever is selected. */
  metric?: HeatmapMetric;
}

/** Locates a recorded peak. Never guesses: a peak whose sample is gone is not offered. */
function sampleIndexOf(samples: TelemetrySample[], event: PeakEvent | null | undefined): number {
  if (!event) return -1;
  return samples.findIndex(
    (s) => s.timestamp === event.timestamp && s.elapsedMs === event.elapsedMs
  );
}

/** First sample carrying the highest measured heart rate, for rides saved without that event. */
function maxHeartRateIndex(samples: TelemetrySample[]): number {
  let best = -1;
  let bestBpm = 0;
  samples.forEach((sample, index) => {
    const bpm = getMetricValue(sample, 'hr');
    if (bpm !== null && bpm > bestBpm) {
      best = index;
      bestBpm = bpm;
    }
  });
  return best;
}

export function buildPeaks(
  samples: TelemetrySample[],
  stats: RideStats,
  units: UnitSystem
): Moment[] {
  const peaks: Moment[] = [];
  const add = (index: number, moment: Omit<Moment, 'index'>) => {
    // Bike peaks count only where the bike itself was measured.
    if (index >= 0 && getMetricValue(samples[index], moment.metric!) !== null) {
      peaks.push({ ...moment, index });
    }
  };
  add(sampleIndexOf(samples, stats.topSpeedEvent), {
    key: 'topSpeed',
    label: 'Top speed',
    value: `${Math.round(convertSpeed(stats.topSpeedKmh, units))} ${speedUnitLabel(units)}`,
    icon: 'speedometer-outline',
    color: colors.accent,
    metric: 'speed',
  });
  add(sampleIndexOf(samples, stats.maxDecelEvent), {
    key: 'braking',
    label: 'Peak braking',
    value: `−${(stats.maxDecelMs2 / GRAVITY_MS2).toFixed(2)} G`,
    icon: 'arrow-down',
    color: colors.red,
    metric: 'accel',
  });
  add(sampleIndexOf(samples, stats.maxAccelEvent), {
    key: 'accel',
    label: 'Peak accel',
    value: `+${(stats.maxAccelMs2 / GRAVITY_MS2).toFixed(2)} G`,
    icon: 'arrow-up',
    color: colors.green,
    metric: 'accel',
  });
  const hrEvent = sampleIndexOf(samples, stats.maxHrEvent);
  const hrIndex = hrEvent >= 0 ? hrEvent : maxHeartRateIndex(samples);
  if (hrIndex >= 0) {
    add(hrIndex, {
      key: 'maxHr',
      label: 'Max HR',
      value: `${Math.round(samples[hrIndex].heartRateBpm ?? 0)} bpm`,
      icon: 'heart',
      color: colors.hr,
      metric: 'hr',
    });
  }
  return peaks;
}
