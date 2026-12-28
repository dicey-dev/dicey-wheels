import type {
  GpsSample,
  ObdSnapshot,
  PidReading,
  RideStats,
  RideSummary,
  TelemetrySample,
} from '@/types';
import { DEFAULT_CALIBRATION_OFFSETS as BASE, GRAVITY_MS2, SCRAMBLER_400X_PROFILE as BIKE } from '@/config/bikeProfile';
import { decodeHeartRate, decodeHeartRateMeasurement, formatWatchNotification, WatchWindow } from '../watchMetrics';
import { generateSampleNandiHillsRide } from '@/storage/sampleRideSeeder';
import {
  AccelEstimator,
  buildRoutePreview,
  computeBearingDeg,
  computeElevationGainLoss,
  computeRideStats,
  detectBestSprints,
  expectedRpmForGear,
  hasMeasuredObdSpeed,
  haversineDistanceKm,
  RideRecorder,
  RideStore,
  SensorFusionEngine,
} from '..';

const T0 = 1_760_000_000_000;

function sample(overrides: Partial<TelemetrySample> = {}): TelemetrySample {
  const elapsedMs = overrides.elapsedMs ?? 0;
  return {
    rideId: 'r1',
    timestamp: T0 + elapsedMs,
    elapsedMs,
    latitude: null,
    longitude: null,
    altitudeM: null,
    gpsAccuracyM: null,
    headingDeg: null,
    speedKmh: 0,
    obdSpeedKmh: null,
    gpsSpeedKmh: null,
    rpm: null,
    gear: null,
    throttlePct: null,
    engineLoadPct: null,
    coolantTempC: null,
    intakeTempC: null,
    oilTempC: null,
    batteryVoltage: null,
    mapKpa: null,
    timingAdvanceDeg: null,
    fuelLevelPct: null,
    fuelRateLph: null,
    accelMs2: 0,
    accelG: 0,
    lateralG: 0,
    leanAngleDeg: 0,
    distanceKm: 0,
    ...overrides,
  };
}

function reading(pid: string, shortName: string, value: number | string, timestamp = T0): PidReading {
  return {
    pid,
    name: shortName,
    shortName,
    value,
    numericValue: typeof value === 'number' ? value : null,
    unit: '',
    category: 'other',
    rawHex: '',
    timestamp,
    minSeen: null,
    maxSeen: null,
  };
}

function obd(overrides: Partial<ObdSnapshot> = {}): ObdSnapshot {
  return {
    timestamp: T0,
    connected: true,
    transport: 'ble',
    rpm: null,
    speedKmh: null,
    throttlePct: null,
    engineLoadPct: null,
    coolantTempC: null,
    intakeTempC: null,
    oilTempC: null,
    ambientTempC: null,
    mapKpa: null,
    mafGs: null,
    timingAdvanceDeg: null,
    fuelLevelPct: null,
    fuelRateLph: null,
    shortTermFuelTrimPct: null,
    longTermFuelTrimPct: null,
    lambda: null,
    batteryVoltage: null,
    barometricKpa: null,
    runTimeSec: null,
    o2Voltage: null,
    catalystTempC: null,
    rawReadings: {},
    ...overrides,
  };
}

function gps(overrides: Partial<GpsSample> = {}): GpsSample {
  return {
    latitude: 13.36,
    longitude: 77.69,
    altitudeM: 950,
    speedKmh: 50,
    headingDeg: 90,
    accuracyM: 5,
    timestamp: T0,
    ...overrides,
  };
}

describe('geodesy', () => {
  it('computes haversine distance', () => {
    expect(haversineDistanceKm(13, 77, 14, 77)).toBeCloseTo(111.195, 2);
    // Bengaluru to Mumbai
    expect(haversineDistanceKm(12.9716, 77.5946, 19.076, 72.8777)).toBeCloseTo(845, -1);
    expect(haversineDistanceKm(13.37, 77.68, 13.37, 77.68)).toBe(0);
  });

  it('computes bearings', () => {
    expect(computeBearingDeg(13, 77, 14, 77)).toBeCloseTo(0);
    expect(computeBearingDeg(0, 77, 0, 78)).toBeCloseTo(90);
    expect(computeBearingDeg(14, 77, 13, 77)).toBeCloseTo(180);
    expect(computeBearingDeg(0, 78, 0, 77)).toBeCloseTo(270);
  });
});

describe('AccelEstimator', () => {
  it('uses the poll interval, ignores repeated measurements and resets after a gap', () => {
    const accel = new AccelEstimator();
    expect(accel.update(36, T0).accelMs2).toBe(0);
    expect(accel.update(45, T0 + 500).accelMs2).toBe(5);
    expect(accel.update(45, T0 + 500).accelMs2).toBe(0);
    expect(accel.update(27, T0 + 1500).accelG).toBeCloseTo(-5 / GRAVITY_MS2);
    expect(accel.update(0, T0 + 10_000).accelMs2).toBe(0);
    accel.reset();
    expect(accel.update(72, T0 + 11_000).accelMs2).toBe(0);
  });
});

describe('computeElevationGainLoss', () => {
  const alt = (...values: Array<number | null>) => values.map((altitudeM) => ({ altitudeM }));

  it('ignores noise inside the deadband', () => {
    const noisy = Array.from({ length: 500 }, (_, i) => 900 + (i % 2 ? 1.1 : -1.1));
    expect(computeElevationGainLoss(alt(...noisy))).toEqual({
      elevationGainM: 0,
      elevationLossM: 0,
    });
  });

  it('measures a noisy climb and descent without inflating it', () => {
    const up = Array.from({ length: 101 }, (_, i) => 900 + i + (i % 2 ? 0.8 : -0.8));
    const down = Array.from({ length: 41 }, (_, i) => 1000 - i);
    const { elevationGainM, elevationLossM } = computeElevationGainLoss(alt(...up, null, ...down));
    expect(Math.abs(elevationGainM - 100)).toBeLessThan(2);
    expect(Math.abs(elevationLossM - 40)).toBeLessThan(2);
  });

  it('handles missing altitude', () => {
    expect(computeElevationGainLoss(alt(null, null)).elevationGainM).toBe(0);
  });
});

describe('detectBestSprints', () => {
  const series = (...speeds: number[]) =>
    speeds.map((speedKmh, i) => ({ speedKmh, timestamp: T0 + i * 1000 }));

  it('times 0-60 and 0-100 with interpolation', () => {
    const result = detectBestSprints(series(0, 0, 20, 40, 55, 65, 80, 90, 110));
    expect(result.bestZeroToSixtySec).toBeCloseTo(3.5);
    expect(result.bestZeroToHundredSec).toBeCloseTo(6.5);
  });

  it('keeps the fastest of several runs', () => {
    const result = detectBestSprints(series(0, 15, 30, 45, 60, 20, 0, 30, 60, 50, 0));
    expect(result.bestZeroToSixtySec).toBeCloseTo(2);
    expect(result.bestZeroToHundredSec).toBeNull();
  });

  it('tolerates the small dip of a gear change', () => {
    expect(detectBestSprints(series(0, 30, 28, 60)).bestZeroToSixtySec).toBeCloseTo(3);
  });

  it('rejects rolling starts, lift-offs, data gaps and GPS jumps', () => {
    expect(detectBestSprints(series(20, 40, 60, 80, 105)).bestZeroToSixtySec).toBeNull();
    expect(detectBestSprints(series(0, 40, 20, 45, 65)).bestZeroToSixtySec).toBeNull();
    expect(detectBestSprints(series(0, 100)).bestZeroToHundredSec).toBeNull();
    expect(
      detectBestSprints([
        { speedKmh: 0, timestamp: T0 },
        { speedKmh: 70, timestamp: T0 + 20_000 },
      ]).bestZeroToSixtySec
    ).toBeNull();
  });
});

describe('watch telemetry', () => {
  it.each([
    [[0, 26], 26],
    [[0x1e, 210, 1, 0, 0x80, 0x03], 210],
    [[0x01, 240, 0], 240],
    [[0x19, 124, 0, 0xff, 0xff], 124],
    [[1, 120, 1], null],
    [[0, 25], null],
    [[0, 241], null],
    [[0], null],
    [[1, 110], null],
    [[], null],
  ] as const)('decodes 0x2A37 packet %j', (bytes, expected) => {
    expect(decodeHeartRate(Uint8Array.from(bytes))).toBe(expected);
  });

  it('expires readings by measurement time, clears on disconnect and resets for a new ride', () => {
    const engine = new SensorFusionEngine(BIKE);
    engine.updateHeartRate(136, T0);
    engine.markNextSampleHighlight();
    expect(engine.tick(T0 + 1000)).toMatchObject({ heartRateBpm: 136, isHighlight: true });
    const boundary = engine.tick(T0 + 10_000);
    expect(boundary.heartRateBpm).toBe(136);
    expect(boundary.isHighlight).toBeFalsy();
    expect(engine.tick(T0 + 10_001).heartRateBpm).toBeNull();
    engine.updateHeartRate(145, T0 + 11_000);
    engine.updateHeartRate(null);
    expect(engine.tick(T0 + 11_000).heartRateBpm).toBeNull();
    engine.updateHeartRate(250, T0 + 12_000);
    expect(engine.tick(T0 + 12_000).heartRateBpm).toBeNull();
    engine.updateHeartRate(142, T0 + 13_000);
    engine.markNextSampleHighlight();
    engine.start('new', T0 + 13_000);
    const first = engine.tick(T0 + 14_000);
    expect(first.heartRateBpm).toBeNull();
    expect(first.isHighlight).toBeFalsy();
  });

  it('parses every LE RR pair after 8/16-bit BPM and optional energy and rejects corrupt intervals', () => {
    expect(decodeHeartRateMeasurement([0x10, 100, 0, 2, 0, 3, 1])).toEqual({
      bpm: 100, rrIntervalsMs: [500, 750], latestRrMs: 750,
    });
    expect(decodeHeartRateMeasurement([0x19, 120, 0, 1, 2, 0, 0, 0xff, 0xff, 0x67, 2])).toEqual({
      bpm: 120, rrIntervalsMs: [601], latestRrMs: 601,
    });
    for (const packet of [[0, 120], [0x08, 120, 0, 1, 0, 2], [0x10, 120, 1]]) {
      expect(decodeHeartRateMeasurement(packet)).toEqual({ bpm: 120, rrIntervalsMs: [], latestRrMs: null });
    }
  });

  it('consumes all fresh beats once and never infers a missing interval from BPM', () => {
    const window = new WatchWindow();
    window.push({ bpm: 110, timestamp: T0, rrIntervalsMs: [] });
    expect(window.hasRrData).toBe(false);
    expect(window.read(T0)?.rrIntervalsMs).toEqual([]);
    window.push({ bpm: 110, timestamp: T0 + 20, rrIntervalsMs: [550, 520] });
    window.push({ bpm: 112, timestamp: T0 + 800, rrIntervalsMs: [538, -10, 3001] });
    const packet = window.read(T0 + 1000)!;
    const engine = new SensorFusionEngine(BIKE);
    engine.updateHeartRate(packet.bpm, packet.timestamp, packet.rrIntervalsMs);
    expect(engine.tick(T0 + 1000)).toMatchObject({ heartRateBpm: 112, hrvRrMs: 538, rrIntervalsMs: [550, 520, 538] });
    expect(window.read(T0 + 2000)?.rrIntervalsMs).toEqual([]);
    expect(engine.tick(T0 + 2000)).toMatchObject({ heartRateBpm: 112, hrvRrMs: null, rrIntervalsMs: [] });
    window.push({ bpm: 130, timestamp: T0 + 3000, rrIntervalsMs: [460] });
    expect(window.read(T0 + 15_000)).toBeNull();
    expect(engine.tick(T0 + 15_000).heartRateBpm).toBeNull();
  });

  it('defers packets newer than a delayed heartbeat and aggregates multiple updates directly', () => {
    const engine = new SensorFusionEngine(BIKE);
    engine.updateHeartRate(90, T0 - 20, [653]);
    engine.updateHeartRate(91, T0, [660]);
    engine.updateHeartRate(92, T0 + 100, [650]);
    expect(engine.tick(T0)).toMatchObject({ heartRateBpm: 91, hrvRrMs: 660, rrIntervalsMs: [653, 660] });
    expect(engine.tick(T0 + 1000)).toMatchObject({ heartRateBpm: 92, hrvRrMs: 650, rrIntervalsMs: [650] });
  });

  it('weights RR by beats, counts highlights, and retains the real HR peak context', () => {
    const samples = [
      sample({ heartRateBpm: 100, isHighlight: true, rrIntervalsMs: [550, 650], hrvRrMs: 650 }),
      sample({ elapsedMs: 60_000, heartRateBpm: null }),
      sample({ elapsedMs: 120_000, heartRateBpm: 241 }),
      sample({ elapsedMs: 180_000, heartRateBpm: Number.NaN }),
      sample({ elapsedMs: 600_000, timestamp: T0 + 900_000, heartRateBpm: 140, isHighlight: true,
        latitude: 12, longitude: 77, speedKmh: 82, rpm: 6000, hrvRrMs: 450 }),
    ];
    expect(computeRideStats(samples)).toMatchObject({
      avgHeartRateBpm: 120, maxHeartRateBpm: 140, highlightCount: 2,
      caloriesKcal: null, estimatedCalories: null, hasRrData: true, avgRrMs: 550, minRrMs: 450, maxRrMs: 650,
      maxHrEvent: { value: 140, timestamp: T0 + 900_000, elapsedMs: 600_000, latitude: 12,
        longitude: 77, speedKmh: 82, rpm: 6000, gear: null },
    });
    expect(computeRideStats([sample({ heartRateBpm: 119 })])).toMatchObject({
      hasRrData: false, avgRrMs: null, minRrMs: null, maxRrMs: null, maxHrEvent: { latitude: null },
    });
  });

  it('keeps HR and calories unavailable on empty and GPS-only rides', () => {
    for (const samples of [[], [sample(), sample({ elapsedMs: 60_000, speedKmh: 50 })]]) {
      expect(computeRideStats(samples)).toMatchObject({
        avgHeartRateBpm: null, maxHeartRateBpm: null, caloriesKcal: null, highlightCount: 0,
      });
    }
  });

  it('formats the wrist notification with measured speed or a dash and the correct pause state', () => {
    const live = sample({ speedKmh: 84, obdSpeedKmh: 84, gear: 4, rpm: 6120, coolantTempC: 88, heartRateBpm: 124 });
    const stats = { distanceKm: 14.2, durationMs: 754_000 };
    expect(formatWatchNotification(live, stats, null)).toEqual({
      title: 'Recording · 84 km/h · 6,120 RPM', subtitle: '14.2 km · 12:34 · 88°C · ♥ 124 bpm',
    });
    expect(formatWatchNotification(live, stats, null, 'imperial')).toEqual({
      title: 'Recording · 52 mph · 6,120 RPM', subtitle: '8.8 mi · 12:34 · 190°F · ♥ 124 bpm',
    });
    expect(formatWatchNotification(sample(), stats, null).title).toBe('Recording · — km/h');
    expect(formatWatchNotification(live, stats, 'auto').title).toBe('Auto-paused · Waiting for bike');
    expect(formatWatchNotification(sample(), stats, 'manual').title).toBe('Paused');
  });
});

describe('computeRideStats', () => {
  it('returns empty stats for no samples', () => {
    const stats = computeRideStats([]);
    expect(stats.sampleCount).toBe(0);
    expect(stats.topSpeedEvent).toBeNull();
    expect(stats.maxRpm).toBeNull();
  });

  it('computes every field', () => {
    const samples = [
      sample({
        elapsedMs: 0, speedKmh: 0, rpm: 1500, gear: 0, throttlePct: 0, engineLoadPct: 20,
        coolantTempC: 60, oilTempC: 50, batteryVoltage: 12.4, altitudeM: 900,
        latitude: 13.36, longitude: 77.68,
      }),
      sample({
        elapsedMs: 10_000, speedKmh: 72, obdSpeedKmh: 72, rpm: 6000, gear: 3, throttlePct: 90, engineLoadPct: 80,
        coolantTempC: 80, oilTempC: 70, batteryVoltage: 14.2, altitudeM: 910, accelMs2: 4,
        leanAngleDeg: -22, distanceKm: 0.1, latitude: 13.361, longitude: 77.681,
        extraPids: { Lambda: 1, Baro: 91 },
      }),
      sample({
        elapsedMs: 20_000, speedKmh: 90, obdSpeedKmh: 90, rpm: 7500, gear: 4, throttlePct: 40, engineLoadPct: 50,
        coolantTempC: 90, oilTempC: 85, batteryVoltage: 14.1, altitudeM: 920, accelMs2: 0.5,
        leanAngleDeg: 31, distanceKm: 0.3, latitude: 13.362, longitude: 77.682,
        extraPids: { Lambda: 0.9 },
      }),
      sample({
        elapsedMs: 30_000, speedKmh: 0, obdSpeedKmh: 0, rpm: 1000, gear: 0, throttlePct: 0, engineLoadPct: 10,
        coolantTempC: 88, oilTempC: 84, batteryVoltage: 13.9, altitudeM: 915, accelMs2: -7,
        distanceKm: 0.4, latitude: 13.363, longitude: 77.683,
      }),
      sample({ elapsedMs: 40_000, speedKmh: 0, distanceKm: 0.4 }),
    ];
    const stats = computeRideStats(samples);

    expect(stats).toMatchObject({
      distanceKm: 0.4,
      durationMs: 40_000,
      movingTimeMs: 20_000,
      topSpeedKmh: 90,
      maxAccelMs2: 4,
      maxDecelMs2: 7,
      maxRpm: 7500,
      avgRpm: 4000,
      maxThrottlePct: 90,
      avgEngineLoadPct: 40,
      maxCoolantTempC: 90,
      maxOilTempC: 85,
      minBatteryVoltage: 12.4,
      maxBatteryVoltage: 14.2,
      maxLeanLeftDeg: 0,
      maxLeanRightDeg: 0,
      elevationGainM: 20,
      elevationLossM: 5,
      minAltitudeM: 900,
      maxAltitudeM: 920,
      sampleCount: 5,
      hasObdData: true,
      discoveredPidCount: 9, // seven columns + Lambda + Baro
    } satisfies Partial<RideStats>);
    expect(stats.avgSpeedKmh).toBeCloseTo(36);
    expect(stats.movingAvgSpeedKmh).toBeCloseTo(72);
    expect(stats.maxAccelG).toBeCloseTo(4 / GRAVITY_MS2);
    expect(stats.maxDecelG).toBeCloseTo(7 / GRAVITY_MS2);
    expect(stats.topSpeedEvent).toEqual({
      value: 90, timestamp: T0 + 20_000, elapsedMs: 20_000, latitude: 13.362, longitude: 77.682,
      speedKmh: 90, rpm: 7500, gear: null,
    });
    expect(stats.maxAccelEvent?.elapsedMs).toBe(10_000);
    expect(stats.maxDecelEvent).toMatchObject({ value: 7, elapsedMs: 30_000 });
  });

  it('does not convert idle GPS drift, segment gaps or missing bike data into peaks', () => {
    const samples = [0, 1, 2].map(i => sample({
      elapsedMs: i * 1000, latitude: 13 + i * 0.001, longitude: 77,
      altitudeM: i === 0 ? 100 : 900, segmentIndex: i === 0 ? 0 : 1,
    }));
    expect(computeRideStats(samples)).toMatchObject({
      elevationGainM: 0, distanceKm: 0, maxAccelEvent: null, topSpeedEvent: null, movingTimeMs: 0,
    });
  });
});

describe('buildRoutePreview', () => {
  it('drops invalid fixes, decimates and keeps both ends', () => {
    const samples = Array.from({ length: 1000 }, (_, i) =>
      sample({ latitude: 13 + i * 1e-4, longitude: 77 })
    );
    const invalid = [
      sample({ latitude: 0, longitude: 0 }),
      sample({ latitude: NaN, longitude: 77 }),
      sample({ latitude: 95, longitude: 77 }),
      sample(),
    ];
    const preview = buildRoutePreview([...invalid, ...samples, ...invalid], 50);
    expect(preview).toHaveLength(50);
    expect(preview[0]).toEqual([13, 77]);
    expect(preview[49]).toEqual([samples[999].latitude, 77]);
    expect(buildRoutePreview(invalid)).toEqual([]);
    expect(buildRoutePreview(samples.slice(0, 3), 50)).toHaveLength(3);
  });
});

describe('SensorFusionEngine', () => {
  it('keeps GPS diagnostic-only when OBD becomes stale', () => {
    const engine = new SensorFusionEngine(BIKE, 'ride-a');
    engine.updateObd(obd({ speedKmh: 53, rpm: expectedRpmForGear(53, 3, BIKE) }));
    engine.updateGps(gps());
    expect(engine.tick(T0)).toMatchObject({
      rideId: 'ride-a', speedKmh: 53, obdSpeedKmh: 53, gpsSpeedKmh: 50, gear: null,
      latitude: 13.36, altitudeM: 950, headingDeg: 90, gpsAccuracyM: 5,
    });

    engine.updateGps(gps({ timestamp: T0 + 4000 }));
    expect(engine.tick(T0 + 4000)).toMatchObject({
      speedKmh: 0, obdSpeedKmh: null, rpm: null, gear: null, accelMs2: 0,
    });
  });

  it('ignores a stalled speed PID even while other PIDs keep the snapshot fresh', () => {
    const engine = new SensorFusionEngine(BIKE);
    engine.updateObd(
      obd({
        timestamp: T0 + 9000, speedKmh: 80, rpm: 4000,
        rawReadings: { '010D': reading('010D', 'Speed', 80, T0) },
      })
    );
    engine.updateGps(gps({ timestamp: T0 + 9000, speedKmh: 20 }));
    expect(engine.tick(T0 + 9000)).toMatchObject({ speedKmh: 0, obdSpeedKmh: null, rpm: 4000 });
  });

  it('ignores OBD when disconnected and yields zero speed with no source', () => {
    const engine = new SensorFusionEngine(BIKE);
    engine.updateObd(obd({ connected: false, speedKmh: 53 }));
    expect(engine.tick(T0)).toMatchObject({ speedKmh: 0, obdSpeedKmh: null, gpsSpeedKmh: null });
  });

  it('discards stale or very inaccurate positions and invalid GPS values', () => {
    const engine = new SensorFusionEngine(BIKE);
    engine.updateGps(gps({ accuracyM: 400, headingDeg: -1, speedKmh: -1 }));
    expect(engine.tick(T0)).toMatchObject({
      latitude: null, gpsAccuracyM: 400, headingDeg: null, gpsSpeedKmh: null,
    });
    engine.updateGps(gps());
    expect(engine.tick(T0 + 30_000)).toMatchObject({ latitude: null, gpsSpeedKmh: null });
  });

  it('measures route-only distance without fabricating bike or GPS speed', () => {
    const engine = new SensorFusionEngine(BIKE);
    engine.updateGps(gps({ speedKmh: null }));
    engine.tick(T0);
    engine.updateGps(gps({ speedKmh: null, latitude: 13.3601, timestamp: T0 + 1000 }));
    const point = engine.tick(T0 + 1000);
    expect(point).toMatchObject({ speedKmh: 0, gpsSpeedKmh: null, accelMs2: 0, accelG: 0 });
    expect(point.distanceKm).toBeCloseTo(0.01112, 4);
  });

  it('rejects low-accuracy GPS fixes when deriving speed so bogus spikes do not inflate distance', () => {
    const engine = new SensorFusionEngine(BIKE);
    engine.updateGps(gps({ speedKmh: null, accuracyM: 400, latitude: 13.36, timestamp: T0 }));
    engine.tick(T0);
    // 0.002 deg latitude (~222 m) in 1 s would be ~800 km/h if not rejected
    engine.updateGps(gps({ speedKmh: null, accuracyM: 400, latitude: 13.362, timestamp: T0 + 1000 }));
    const sample = engine.tick(T0 + 1000);
    expect(sample.latitude).toBeNull();
    expect(sample.longitude).toBeNull();
    expect(sample.gpsSpeedKmh).toBeNull();
    expect(sample.speedKmh).toBe(0);
    expect(sample.distanceKm).toBe(0);
  });

  it('clears stale RPM when 010C reading is older than OBD freshness threshold', () => {
    const engine = new SensorFusionEngine(BIKE);
    engine.updateObd(
      obd({
        timestamp: T0 + 9000,
        speedKmh: 0,
        rpm: 4000,
        rawReadings: { '010C': reading('010C', 'RPM', 4000, T0) },
      })
    );
    expect(engine.tick(T0 + 9000).rpm).toBeNull();
  });

  it('applies tier-appropriate freshness TTLs to fallback throttle (0145) and load (0143) PIDs', () => {
    const engine = new SensorFusionEngine(BIKE);
    engine.updateObd(
      obd({
        timestamp: T0 + 5000,
        speedKmh: 60,
        throttlePct: 42,
        engineLoadPct: 68,
        rawReadings: {
          '0145': reading('0145', 'Rel Throttle', 42, T0),
          '0143': reading('0143', 'Abs Load', 68, T0),
        },
      })
    );
    const sample = engine.tick(T0 + 5000);
    expect(sample.throttlePct).toBe(42);
    expect(sample.engineLoadPct).toBe(68);
  });

  it('keeps every parameter that has no column of its own', () => {
    const engine = new SensorFusionEngine(BIKE);
    engine.updateObd(
      obd({
        rpm: 4000, speedKmh: 40, batteryVoltage: 14.1, lambda: 0.98, mafGs: 7.5,
        rawReadings: {
          '010C': reading('010C', 'RPM', 4000),
          '010D': reading('010D', 'Speed', 40),
          '0105': reading('0105', 'Coolant', 88), // column is empty, so it must not be lost
          '0110': reading('0110', 'Air Flow', 7.5),
          '0133': reading('0133', 'Baro', 91),
          '0142': reading('0142', 'ECU Voltage', 13.6), // column holds the adapter's 14.1
          '0145': reading('0145', 'Throttle', 12),
          '0147': reading('0147', 'Throttle', 13),
          '0151': reading('0151', 'Fuel Type', 'Gasoline'),
        },
      })
    );
    expect(engine.tick(T0).extraPids).toEqual({
      Coolant: 88, 'Air Flow': 7.5, Baro: 91, 'ECU Voltage': 13.6, Throttle: 12,
      'Throttle (0147)': 13, 'Fuel Type': 'Gasoline', Lambda: 0.98,
    });
  });

  it('integrates OBD distance without following GPS drift, phone motion or heading', () => {
    const engine = new SensorFusionEngine(BIKE);
    for (let sec = 0; sec <= 60; sec++) {
      const timestamp = T0 + sec * 1000;
      engine.updateObd(obd({ speedKmh: 60, timestamp }));
      engine.updateGps(gps({ headingDeg: (sec * 75) % 360, speedKmh: 120, timestamp }));
      engine.updateImu({ accelX: 5, accelY: -12, accelZ: 5, gyroZ: 2, gyroX: 1, gyroY: 4, timestamp });
      const point = engine.tick(timestamp);
      expect(point).toMatchObject({ gear: null, leanAngleDeg: 0, lateralG: 0, accelMs2: 0, speedKmh: 60 });
      expect(point.distanceKm).toBeCloseTo(sec / 60, 6);
    }
    engine.updateObd(obd({ timestamp: T0 + 200_000, speedKmh: 0 }));
    engine.updateGps(gps({ latitude: 13.38, timestamp: T0 + 200_000 }));
    expect(engine.tick(T0 + 200_000).distanceKm).toBeCloseTo(1, 6);
  });

  it('reproduces a known ride from its raw sensor values', () => {
    const { samples } = generateSampleNandiHillsRide();
    const engine = new SensorFusionEngine(BIKE);
    const fused = samples.map((s) => {
      engine.updateObd(obd({ timestamp: s.timestamp, speedKmh: s.obdSpeedKmh, rpm: s.rpm }));
      engine.updateGps({
        latitude: s.latitude as number,
        longitude: s.longitude as number,
        altitudeM: s.altitudeM,
        speedKmh: s.gpsSpeedKmh,
        headingDeg: s.headingDeg,
        accuracyM: s.gpsAccuracyM,
        timestamp: s.timestamp,
      });
      return engine.tick(s.timestamp);
    });
    const actual = computeRideStats(fused);
    const truth = computeRideStats(samples);

    expect(Math.abs(actual.distanceKm / truth.distanceKm - 1)).toBeLessThan(0.01);
    expect(Math.abs(actual.maxAccelMs2 - truth.maxAccelMs2)).toBeLessThan(1);
    expect(Math.abs(actual.maxDecelMs2 - truth.maxDecelMs2)).toBeLessThan(1);
    expect(fused.every(s => s.gear === null && s.leanAngleDeg === 0 && s.lateralG === 0)).toBe(true);
  });
});

describe('calibrated fusion', () => {
  it('ignores legacy speed preferences and calibrates raw readings exactly once', () => {
    const cal = { ...BASE, speedScalePct: -10, speedOffsetKmh: 2, rpmOffset: 50,
      coolantOffsetC: -2, voltageOffsetV: 0.5 };
    const engine = new SensorFusionEngine(BIKE, 'ride', cal);
    const raw = obd({ speedKmh: 100, rpm: 6000, coolantTempC: 88, batteryVoltage: 14, throttlePct: 25 });
    engine.updateObd(raw);
    engine.updateGps(gps());
    expect(engine.tick(T0)).toMatchObject({ speedKmh: 92, obdSpeedKmh: 92, gpsSpeedKmh: 50,
      coolantTempC: 86, batteryVoltage: 14.5, rpm: 6050 });
    engine.setCalibration({ ...cal, speedSource: 'gps' });
    expect(engine.tick(T0 + 1000)).toMatchObject({ speedKmh: 92, rpm: 6050, throttlePct: 25 });
    engine.setCalibration({ ...cal, speedSource: 'obd' });
    expect(engine.tick(T0 + 4000).speedKmh).toBe(0);
    engine.setCalibration(cal);
    expect(engine.tick(T0 + 4000).speedKmh).toBe(0);
    expect(raw.speedKmh).toBe(100);
  });

  it('uses PID timestamps for the calibrated derivative, resetting on missing 010D', () => {
    const engine = new SensorFusionEngine(BIKE, 'ride', { ...BASE, speedScalePct: -10, speedOffsetKmh: 2 });
    engine.updateObd(obd({ speedKmh: 40 }));
    expect(engine.tick(T0).extraPids).toMatchObject({ 'raw.speedKmh': 40, 'offset.speedScalePct': -10 });
    engine.updateGps(gps({ speedKmh: 190 }));
    engine.updateObd(obd({ speedKmh: 50, timestamp: T0 + 1000,
      rawReadings: { '010D': reading('010D', 'Speed', 50, T0 + 500) } }));
    expect(engine.tick(T0 + 1000)).toMatchObject({ speedKmh: 47, accelMs2: 5, accelG: 5 / GRAVITY_MS2 });
    engine.updateObd(obd({ speedKmh: null, timestamp: T0 + 2000 }));
    expect(engine.tick(T0 + 2000)).toMatchObject({ speedKmh: 0, accelMs2: 0, accelG: 0 });
    engine.updateObd(obd({ speedKmh: 110, timestamp: T0 + 3000 }));
    expect(engine.tick(T0 + 3000).accelMs2).toBe(0);
  });

  it.each([[51, 90], [5, 221]])('drops GPS with accuracy %i m and speed %i', (accuracyM, speedKmh) => {
    const engine = new SensorFusionEngine(BIKE);
    engine.updateGps(gps({ accuracyM, speedKmh }));
    expect(engine.tick(T0)).toMatchObject({ speedKmh: 0, gpsSpeedKmh: null });
  });

  it('captures a fresh PID delivered in a poll that finishes after the tick boundary', () => {
    const engine = new SensorFusionEngine(BIKE);
    engine.tick(T0);
    engine.updateObd(obd({
      timestamp: T0 + 100, speedKmh: 99, rpm: 6100,
      rawReadings: {
        '010D': reading('010D', 'Speed', 99, T0 - 50),
        '010C': reading('010C', 'RPM', 6100, T0 - 100),
      },
    }));
    engine.updateObd(obd({ timestamp: T0 + 800, speedKmh: 91, rpm: 5600 }));
    expect(engine.tick(T0 + 1000)).toMatchObject({ speedKmh: 99, rpm: 6100 });
    expect(engine.tick(T0 + 2000)).toMatchObject({ speedKmh: 91, rpm: 5600 });
  });

  it('keeps OBD peaks despite a legacy GPS setting and expires them after a tick', () => {
    const engine = new SensorFusionEngine(BIKE, 'ride', { ...BASE, speedSource: 'gps' });
    engine.updateGps(gps());
    engine.updateObd(obd({ speedKmh: 110, rpm: 6600 }));
    engine.updateObd(obd({ speedKmh: 80, rpm: 4800, timestamp: T0 + 500 }));
    expect(engine.tick(T0 + 1000)).toMatchObject({ speedKmh: 110, rpm: 6600 });
    expect(engine.tick(T0 + 2000).rpm).toBe(4800);
  });
});

describe('RideRecorder', () => {
  class MemoryStore implements RideStore {
    rides: RideSummary[] = [];
    saved: TelemetrySample[] = [];
    finalized: Array<{ rideId: string; endedAt: number; stats: RideStats; title?: string }> = [];
    failing = false;

    async createRide(ride: RideSummary) {
      if (this.failing) throw new Error('disk full');
      this.rides.push(ride);
    }
    async appendSamples(samples: TelemetrySample[]) {
      await Promise.resolve();
      if (this.failing) throw new Error('disk full');
      this.saved.push(...samples);
    }
    async finalizeRide(
      rideId: string,
      endedAt: number,
      stats: RideStats,
      _route: Array<[number, number]>,
      title?: string
    ) {
      if (this.failing) throw new Error('disk full');
      this.finalized.push({ rideId, endedAt, stats, title });
    }
  }

  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  const tick = (recorder: RideRecorder, sec: number, speedKmh = 60) =>
    recorder.recordTick(
      obd({ speedKmh, timestamp: T0 + sec * 1000 }),
      gps({ speedKmh, latitude: 13.36 + sec * 1e-4, timestamp: T0 + sec * 1000 }),
      null,
      T0 + sec * 1000
    );

  it('persists one highlight per recording tick and HR freshness through pause and save', async () => {
    const store = new MemoryStore();
    const recorder = new RideRecorder(store);
    recorder.markHighlight();
    await recorder.startRide({ nowMs: T0 });
    expect(recorder.recordTick(null, null, null, T0, 120)?.isHighlight).toBeFalsy();
    recorder.markHighlight();
    recorder.markHighlight();
    expect(tick(recorder, 1)).toMatchObject({ isHighlight: true, heartRateBpm: 120 });
    expect(recorder.getLiveStats().highlightCount).toBe(1);
    await recorder.pauseRide(T0 + 2000);
    recorder.markHighlight();
    expect(tick(recorder, 10)).toBeNull();
    recorder.resumeRide(T0 + 62_000);
    expect(tick(recorder, 63)?.isHighlight).toBeFalsy();
    expect(recorder.recordTick(obd({ timestamp: T0 + 660_000 }), null, null, T0 + 660_000, 140)?.isHighlight).toBeFalsy();
    const live = recorder.getLiveStats();
    expect(live).toMatchObject({ avgHeartRateBpm: (120 + 120 + 140) / 3, maxHeartRateBpm: 140, highlightCount: 1 });
    const ride = await recorder.stopRide(undefined, T0 + 660_000);
    expect(store.saved).toEqual(ride?.samples);
    expect(ride?.stats).toEqual(live);
    expect(store.finalized[0].stats).toMatchObject({
      pauseEvents: [{ reason: 'manual', startedAt: T0 + 2000, elapsedMs: 2000, resumedAt: T0 + 62_000 }],
    });
    expect(live.caloriesKcal).toBeNull();
  });

  it('saves highlights immediately before a disconnect or finish and ignores paused taps', async () => {
    const store = new MemoryStore();
    const recorder = new RideRecorder(store);
    await recorder.startRide({ nowMs: T0 });
    tick(recorder, 0);
    recorder.markHighlight();
    recorder.updateObd(null, T0 + 200);
    await settle();
    expect(store.saved[1]).toMatchObject({ isHighlight: true, elapsedMs: 200, segmentIndex: 0 });
    recorder.markHighlight();
    expect(tick(recorder, 10)?.isHighlight).toBeFalsy();
    recorder.markHighlight();
    const ride = await recorder.stopRide(undefined, T0 + 10_100);
    expect(ride?.stats.highlightCount).toBe(2);
    expect(store.saved.at(-1)).toMatchObject({ isHighlight: true, elapsedMs: 300, segmentIndex: 1 });
  });

  it('persists measured beats without replaying them with the previous BPM', async () => {
    const store = new MemoryStore();
    const recorder = new RideRecorder(store);
    await recorder.startRide({ nowMs: T0 });
    recorder.recordTick(null, null, null, T0 + 1000, 120, T0 + 700, [495, 505]);
    recorder.recordTick(null, null, null, T0 + 2000);
    recorder.recordTick(null, null, null, T0 + 3000, 121);
    const ride = await recorder.stopRide(undefined, T0 + 3000);
    expect(store.saved.map(s => s.hrvRrMs)).toEqual([505, null, null]);
    expect(store.saved.flatMap(s => s.rrIntervalsMs)).toEqual([495, 505]);
    expect(ride?.stats).toMatchObject({ hasRrData: true, avgRrMs: 500, maxHeartRateBpm: 121 });
  });

  it('persists calibrated inter-tick peaks and resets the window', async () => {
    const store = new MemoryStore();
    const recorder = new RideRecorder(store);
    await recorder.startRide({ nowMs: T0, calibration: { ...BASE, speedOffsetKmh: -2, rpmOffset: 10 } });
    recorder.updateObd(obd({ speedKmh: 110, rpm: 6600, timestamp: T0 + 300 }));
    const latest = obd({ speedKmh: 80, rpm: 4800, timestamp: T0 + 900 });
    expect(recorder.recordTick(latest, null, null, T0 + 1000)).toMatchObject({ speedKmh: 108, rpm: 6610 });
    expect(recorder.recordTick(latest, null, null, T0 + 2000)).toMatchObject({ speedKmh: 78, rpm: 4810 });
    const ride = await recorder.stopRide();
    expect(ride?.stats).toMatchObject({ topSpeedKmh: 108, maxRpm: 6610 });
    expect(store.saved).toEqual(ride?.samples);
  });

  it('pauses and flushes immediately on disconnect, then resumes once with a fresh derivative', async () => {
    const store = new MemoryStore();
    const recorder = new RideRecorder(store);
    await recorder.startRide({ nowMs: T0 });
    expect(tick(recorder, 0, 60)?.segmentIndex).toBe(0);
    expect(tick(recorder, 1, 78)?.accelMs2).toBe(5);
    recorder.updateObd(obd({ connected: false, timestamp: T0 + 1250 }));
    expect(recorder.getState()).toBe('paused');
    expect(recorder.getPauseReason()).toBe('auto');
    await settle();
    expect(store.saved).toHaveLength(2);
    expect(recorder.recordTick(null, gps(), null, T0 + 20_000)).toBeNull();
    const frozen = recorder.getLiveStats();
    expect(frozen.durationMs).toBe(1250);
    expect(frozen.movingTimeMs).toBe(1250);
    recorder.updateObd(obd({ speedKmh: 0, timestamp: T0 + 61_250 }));
    expect(recorder.getState()).toBe('recording');
    expect(recorder.getPauseReason()).toBeNull();
    expect(tick(recorder, 62, 0)).toMatchObject({
      segmentIndex: 1, accelMs2: 0, accelG: 0, elapsedMs: 2000, distanceKm: frozen.distanceKm,
    });
    expect(tick(recorder, 63, 18)).toMatchObject({ segmentIndex: 1, accelMs2: 5 });
    recorder.updateObd(null, T0 + 63_000);
    const detail = await recorder.stopRide(undefined, T0 + 100_000);
    expect(detail?.stats).toMatchObject({
      hasObdData: true,
      hasObdSpeed: true,
      durationMs: 3000, movingTimeMs: 2250, maxDecelEvent: null,
      pauseEvents: [
        { reason: 'auto', startedAt: T0 + 1250, resumedAt: T0 + 61_250 },
        { reason: 'auto', startedAt: T0 + 63_000, resumedAt: null },
      ],
    });
    expect(store.saved).toEqual(detail?.samples);
  });

  it('tracks 010D speed availability separately from other OBD parameters', () => {
    const rpmOnly = computeRideStats([
      sample({ elapsedMs: 0, obdSpeedKmh: null, speedKmh: 0, rpm: 3200, batteryVoltage: 14.1 }),
      sample({ elapsedMs: 1000, obdSpeedKmh: null, speedKmh: 0, rpm: 3600, coolantTempC: 86 }),
    ]);
    expect(rpmOnly.hasObdData).toBe(true);
    expect(rpmOnly.hasObdSpeed).toBe(false);
    expect(hasMeasuredObdSpeed(rpmOnly)).toBe(false);

    const withSpeed = computeRideStats([
      sample({ elapsedMs: 0, obdSpeedKmh: 0, speedKmh: 0, rpm: 1450 }),
    ]);
    expect(withSpeed.hasObdData).toBe(true);
    expect(withSpeed.hasObdSpeed).toBe(true);
    expect(hasMeasuredObdSpeed(withSpeed)).toBe(true);
  });

  it('keeps a five-minute traffic light and stale speed recording with ignition on', async () => {
    const recorder = new RideRecorder(new MemoryStore());
    await recorder.startRide({ nowMs: T0 });
    tick(recorder, 0, 20);
    for (let i = 1; i <= 300; i++) tick(recorder, i, 0);
    expect(recorder.recordTick(obd(), null, null, T0 + 301_000)).not.toBeNull();
    expect(recorder.getState()).toBe('recording');
    expect(recorder.getLiveStats()).toMatchObject({ durationMs: 301_000, movingTimeMs: 0 });
    tick(recorder, 302, 1);
    expect(recorder.getLiveStats().movingTimeMs).toBe(1000);
  });

  it.each(['manual', 'stay_paused'])('honors %s across repeated reconnects', async action => {
    const recorder = new RideRecorder(new MemoryStore());
    await recorder.startRide({ nowMs: T0, obdConnected: true });
    if (action === 'manual') await recorder.pauseRide(T0 + 1000);
    recorder.updateObd(null, T0 + 2000);
    if (action === 'stay_paused') recorder.stayPaused();
    expect(tick(recorder, 10)).toBeNull();
    recorder.updateObd(null, T0 + 11_000);
    expect(tick(recorder, 12)).toBeNull();
    expect(recorder.getPauseReason()).toBe('manual');
    recorder.resumeRide(T0 + 13_000);
    expect(tick(recorder, 14)).toMatchObject({ segmentIndex: 1, accelMs2: 0 });
  });

  it('leaves route-only rides alone until a real link is lost and respects disabled automation', async () => {
    const recorder = new RideRecorder(new MemoryStore());
    await recorder.startRide({ nowMs: T0 });
    expect(recorder.recordTick(null, gps(), null, T0)).toMatchObject({ speedKmh: 0, gpsSpeedKmh: 50 });
    expect(recorder.recordTick(null, null, null, T0 + 60_000)).not.toBeNull();
    tick(recorder, 61);
    expect(recorder.recordTick(null, null, null, T0 + 62_000)).toBeNull();
    expect(recorder.getPauseReason()).toBe('auto');
    recorder.setAutoPauseConfig({ enabled: false });
    tick(recorder, 63);
    expect(recorder.recordTick(null, null, null, T0 + 64_000)).not.toBeNull();
    expect(recorder.getState()).toBe('recording');
  });

  it('runs a full ride, excluding paused time and distance', async () => {
    const store = new MemoryStore();
    const recorder = new RideRecorder(store);
    expect(recorder.getState()).toBe('idle');
    expect(tick(recorder, 0)).toBeNull();

    const id = await recorder.startRide({ title: 'Test', nowMs: T0 });
    expect(recorder.getState()).toBe('recording');
    expect(recorder.getCurrentRideId()).toBe(id);
    expect(store.rides[0]).toMatchObject({ id, title: 'Test', endedAt: null, bikeId: BIKE.id });

    for (let sec = 0; sec <= 10; sec++) tick(recorder, sec);
    await recorder.pauseRide(T0 + 10_000);
    expect(recorder.getState()).toBe('paused');
    expect(tick(recorder, 50)).toBeNull();
    recorder.resumeRide(T0 + 100_000);
    for (let sec = 101; sec <= 110; sec++) tick(recorder, sec);

    expect(recorder.getSamples()).toHaveLength(21);
    const live = recorder.getLiveStats();
    expect(live.durationMs).toBe(20_000);
    expect(live.distanceKm).toBeCloseTo((20 * 60) / 3600, 2);

    const detail = await recorder.stopRide('Renamed', T0 + 111_000);
    expect(detail).toMatchObject({ id, title: 'Renamed', endedAt: T0 + 111_000 });
    expect(detail?.samples).toHaveLength(21);
    expect(store.saved).toEqual(detail?.samples);
    expect(store.finalized).toHaveLength(1);
    expect(store.finalized[0]).toMatchObject({ rideId: id, title: 'Renamed' });
    expect(recorder.getState()).toBe('idle');
    expect(recorder.getCurrentRideId()).toBeNull();
    expect(await recorder.stopRide()).toBeNull();
  });

  it('saves every fifth sample, or after five seconds', async () => {
    const store = new MemoryStore();
    const recorder = new RideRecorder(store);
    await recorder.startRide({ nowMs: T0 });
    for (let i = 0; i < 4; i++) tick(recorder, i * 0.1);
    await settle();
    expect(store.saved).toHaveLength(0);
    tick(recorder, 0.4);
    await settle();
    expect(store.saved).toHaveLength(5);
    tick(recorder, 6);
    await settle();
    expect(store.saved).toHaveLength(6);
  });

  it('retries failed writes without losing, repeating or reordering samples', async () => {
    const store = new MemoryStore();
    const onFlushError = jest.fn();
    const recorder = new RideRecorder(store, { onFlushError });
    await recorder.startRide({ nowMs: T0 });
    store.failing = true;
    for (let sec = 0; sec < 60; sec++) tick(recorder, sec);
    await settle();
    expect(onFlushError).toHaveBeenCalled();

    await expect(recorder.stopRide(undefined, T0 + 60_000)).rejects.toThrow('disk full');
    expect(recorder.getState()).toBe('paused');

    store.failing = false;
    const [first, second] = await Promise.all([
      recorder.stopRide(undefined, T0 + 60_000),
      recorder.stopRide(undefined, T0 + 60_000),
    ]);
    expect(first).toBe(second);
    expect(store.finalized).toHaveLength(1);
    expect(store.saved.map((s) => s.elapsedMs)).toEqual(
      Array.from({ length: 60 }, (_, i) => i * 1000)
    );
  });

  it('refuses a second ride and stays idle if the ride cannot be created', async () => {
    const store = new MemoryStore();
    const recorder = new RideRecorder(store);
    store.failing = true;
    await expect(recorder.startRide()).rejects.toThrow('disk full');
    expect(recorder.getState()).toBe('idle');
    store.failing = false;
    const starting = recorder.startRide();
    await expect(recorder.startRide()).rejects.toThrow('already in progress');
    await starting;
    await expect(recorder.startRide()).rejects.toThrow('already in progress');
  });

  it('keeps elapsed time monotonic when the wall clock jumps back', async () => {
    const recorder = new RideRecorder(new MemoryStore());
    await recorder.startRide({ nowMs: T0 });
    tick(recorder, 10);
    expect(tick(recorder, 2)?.elapsedMs).toBe(10_000);
    expect(tick(recorder, 3)?.elapsedMs).toBe(11_000);
  });
});
