import { buildMapPoints, getMetricColor, getMetricLegend } from '../heatmapUtils';
import { TelemetrySample } from '@/types';

function makeSample(overrides: Partial<TelemetrySample> = {}): TelemetrySample {
  return {
    rideId: 'ride-1',
    timestamp: 1000,
    elapsedMs: 0,
    latitude: 13.37,
    longitude: 77.68,
    altitudeM: 920,
    gpsAccuracyM: 5,
    headingDeg: 45,
    speedKmh: 60,
    obdSpeedKmh: 60,
    gpsSpeedKmh: 59,
    rpm: 4800,
    gear: 4,
    throttlePct: 40,
    engineLoadPct: 55,
    coolantTempC: 88,
    intakeTempC: 32,
    oilTempC: 92,
    batteryVoltage: 14.1,
    mapKpa: 68,
    timingAdvanceDeg: 22,
    fuelLevelPct: 78,
    fuelRateLph: 2.8,
    accelMs2: 0.5,
    accelG: 0.05,
    lateralG: 0.1,
    leanAngleDeg: 12,
    distanceKm: 1.2,
    ...overrides,
  };
}

describe('heatmapUtils', () => {
  it('interpolates distinct colors across speed and accel ranges', () => {
    expect(getMetricColor(0, 'speed')).toBe('#22c55e');
    expect(getMetricColor(140, 'speed')).toBe('#ef4444');
    expect(getMetricColor(-6, 'accel')).toBe('#ef4444');
    expect(getMetricColor(0, 'accel')).toBe('#64748b');
    expect(getMetricColor(6, 'accel')).toBe('#22c55e');
  });

  it('decimates large route arrays while keeping start and end', () => {
    const samples = Array.from({ length: 1500 }, (_, i) =>
      makeSample({
        elapsedMs: i * 1000,
        latitude: 13.0 + i * 0.0001,
        longitude: 77.5 + i * 0.0001,
        speedKmh: 20 + (i % 100),
      })
    );
    const pts = buildMapPoints(samples, 'speed', 300);
    expect(pts.length).toBeLessThanOrEqual(302);
    expect(pts[0].idx).toBe(0);
    expect(pts[pts.length - 1].idx).toBe(1499);
  });

  it('skips samples without valid GPS coordinates', () => {
    const samples = [
      makeSample({ latitude: null, longitude: null }),
      makeSample({ latitude: 13.1, longitude: 77.6 }),
    ];
    const pts = buildMapPoints(samples, 'rpm');
    expect(pts).toHaveLength(1);
    expect(pts[0].idx).toBe(1);
  });

  it('builds unit-aware metric legends', () => {
    const metricLegend = getMetricLegend('speed', 'metric');
    const imperialLegend = getMetricLegend('speed', 'imperial');
    expect(metricLegend.unit).toBe('km/h');
    expect(imperialLegend.unit).toBe('mph');
  });
});
