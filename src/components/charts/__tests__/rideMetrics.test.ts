import { DEFAULT_BIKE_PROFILE } from '@/config/bikeProfile';
import { generateSampleNandiHillsRide } from '@/storage/sampleRideSeeder';
import { expectedRpmForGear } from '@/telemetry/gearEstimator';
import { getMetricColor } from '@/components/map/heatmapUtils';
import { niceScale } from '../chartMath';
import { curveGradient, metricAverage, metricSpec, momentReadout, RIDE_METRICS } from '../rideMetrics';

const ride = generateSampleNandiHillsRide();
const moment = {
  ...ride.samples[0], elapsedMs: 34_000, speedKmh: 86, obdSpeedKmh: 86,
  rpm: Math.round(expectedRpmForGear(86, 4, DEFAULT_BIKE_PROFILE)), heartRateBpm: 142, throttlePct: 40,
};

describe('momentReadout', () => {
  it('reads like one sentence of instruments', () => {
    expect(momentReadout(moment, 'speed', 'metric', DEFAULT_BIKE_PROFILE).join(' · '))
      .toBe(`00:34 · 86 km/h · ${moment.rpm.toLocaleString('en-US')} rpm · ♥ 142 · 4th`);
  });

  it('leaves out what was not recorded', () => {
    const quiet = { ...moment, obdSpeedKmh: null, rpm: null, heartRateBpm: null };
    expect(momentReadout(quiet, 'speed', 'metric', DEFAULT_BIKE_PROFILE)).toEqual(['00:34']);
  });

  it('swaps in the channel on the chart', () => {
    expect(momentReadout(moment, 'throttle', 'imperial', DEFAULT_BIKE_PROFILE).slice(1, 3)).toEqual(['53 mph', '40 %']);
  });
});

describe('metric specs', () => {
  it('uses the saved ride average, so chart and stats agree', () => {
    const shown = ride.samples.map((s) => s.speedKmh);
    expect(metricAverage(metricSpec('speed', 'metric'), ride.stats, ride.samples, shown)).toBe(ride.stats.avgSpeedKmh);
    expect(metricAverage(metricSpec('speed', 'metric'), ride.stats, ride.samples, [null])).toBeNull();
    expect(metricAverage(metricSpec('accel', 'metric'), ride.stats, ride.samples, [1, 2])).toBeNull();
  });

  it('shows signs on acceleration and grouped thousands on revs', () => {
    const accel = metricSpec('accel', 'metric');
    expect([2.34, -4, 0.01].map(accel.format)).toEqual(['+2.3', '−4.0', '0']);
    expect(metricSpec('rpm', 'metric').format(6500)).toBe('6,500');
    expect([0, 2500, 8000].map(metricSpec('rpm', 'metric').tick)).toEqual(['0', '2.5k', '8k']);
  });

  it('paints the curve in the colours of the map, in any unit', () => {
    const spec = metricSpec('speed', 'imperial');
    const scale = niceScale(0, spec.convert(104), spec.scale);
    const stops = curveGradient(spec, scale);
    expect(stops[0].offset).toBe(0);
    expect(stops[stops.length - 1]).toEqual({ offset: 1, color: getMetricColor(0, 'speed') });
    expect(stops[0].color).toBe(getMetricColor(scale.high / spec.convert(1), 'speed'));
  });

  it('offers the five main channels first', () => {
    expect(RIDE_METRICS.slice(0, 5).map(({ label }) => label)).toEqual(['Speed', 'RPM', 'Heart', 'Accel', 'Elev']);
  });
});
