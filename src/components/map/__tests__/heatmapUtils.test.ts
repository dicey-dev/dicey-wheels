import {
  buildMapPoints,
  getMetricColor,
  getMetricLegend,
  getMetricValue,
  MISSING_DATA_COLOR,
} from '../heatmapUtils';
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
    gpsSpeedKmh: null,
    rpm: 4800,
    gear: null,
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
    lateralG: 0,
    leanAngleDeg: 0,
    distanceKm: 1.2,
    segmentIndex: 0,
    heartRateBpm: 128,
    hrvRrMs: 510,
    ...overrides,
  };
}

describe('heatmapUtils (Carbon Chrono)', () => {
  it('interpolates emerald to gold to crimson across speed, accel, hr and returns muted slate for missing values', () => {
    expect(getMetricColor(0, 'speed')).toBe('#34d399');
    expect(getMetricColor(140, 'speed')).toBe('#ef4444');
    expect(getMetricColor(-6, 'accel')).toBe('#ef4444');
    expect(getMetricColor(0, 'accel')).toBe('#64748b');
    expect(getMetricColor(6, 'accel')).toBe('#34d399');
    expect(getMetricColor(null, 'coolant')).toBe(MISSING_DATA_COLOR);
    expect(getMetricColor(null, 'hr')).toBe(MISSING_DATA_COLOR);
  });

  it('never fabricates fallback values when sensor readings are missing', () => {
    const empty = makeSample({
      obdSpeedKmh: null,
      rpm: null,
      throttlePct: null,
      coolantTempC: null,
      heartRateBpm: null,
      hrvRrMs: null,
    });
    expect(getMetricValue(empty, 'speed')).toBeNull();
    expect(getMetricValue(empty, 'rpm')).toBeNull();
    expect(getMetricValue(empty, 'accel')).toBeNull();
    expect(getMetricValue(empty, 'throttle')).toBeNull();
    expect(getMetricValue(empty, 'coolant')).toBeNull();
    expect(getMetricValue(empty, 'hr')).toBeNull();
    expect(getMetricValue(empty, 'hrv')).toBeNull();
  });

  it('decimates large route arrays while keeping start, end, highlights and segment breaks', () => {
    const samples = Array.from({ length: 1500 }, (_, i) =>
      makeSample({
        elapsedMs: i * 1000,
        latitude: 13.0 + i * 0.0001,
        longitude: 77.5 + i * 0.0001,
        obdSpeedKmh: 20 + (i % 100),
        segmentIndex: i >= 750 ? 1 : 0,
        isHighlight: i === 500,
      })
    );
    const pts = buildMapPoints(samples, 'speed', 300);
    expect(pts.length).toBeLessThanOrEqual(308);
    expect(pts[0].idx).toBe(0);
    expect(pts[pts.length - 1].idx).toBe(1499);
    expect(pts.some((p) => p.idx === 500 && p.highlight)).toBe(true);
    expect(pts.some((p) => p.segment === 1)).toBe(true);
  });

  it('skips samples without valid GPS coordinates', () => {
    const samples = [
      makeSample({ latitude: null, longitude: null }),
      makeSample({ latitude: 13.1, longitude: 77.6 }),
    ];
    const pts = buildMapPoints(samples, 'hr');
    expect(pts).toHaveLength(1);
    expect(pts[0].idx).toBe(1);
  });

  it('requires measured 010D speed for speed and accel even when RPM is present, and preserves inter-tick speed peaks', () => {
    const rpmOnly = makeSample({
      obdSpeedKmh: null,
      speedKmh: 0,
      rpm: 4200,
      accelMs2: 0,
    });
    expect(getMetricValue(rpmOnly, 'speed')).toBeNull();
    expect(getMetricValue(rpmOnly, 'accel')).toBeNull();
    expect(getMetricValue(rpmOnly, 'rpm')).toBe(4200);

    const interTickPeak = makeSample({
      obdSpeedKmh: 80,
      speedKmh: 110,
    });
    expect(getMetricValue(interTickPeak, 'speed')).toBe(110);
  });

  it('colors elevation against the range of the ride, and keeps a flat ride calm', () => {
    const climb = [900, 1150, 1400].map((altitudeM, i) => makeSample({ altitudeM, latitude: 13 + i * 0.01 }));
    const colors = buildMapPoints(climb, 'elevation').map((p) => p.color);
    expect(colors[0]).toBe('#34d399');
    expect(colors[2]).toBe('#ef4444');
    const flat = [900, 902, 901].map((altitudeM, i) => makeSample({ altitudeM, latitude: 13 + i * 0.01 }));
    expect(buildMapPoints(flat, 'elevation').every((p) => p.color.startsWith('#3') || p.color.startsWith('#4'))).toBe(true);
  });

  it('builds unit-aware metric legends including HR and HRV', () => {
    expect(getMetricLegend('speed', 'metric').unit).toBe('km/h');
    expect(getMetricLegend('speed', 'imperial').unit).toBe('mph');
    expect(getMetricLegend('hr', 'metric').unit).toBe('bpm');
    expect(getMetricLegend('hrv', 'metric').unit).toBe('ms');
  });
});
