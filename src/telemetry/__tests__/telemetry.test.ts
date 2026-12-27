import type {
  GpsSample,
  ObdSnapshot,
  PidReading,
  RideStats,
  RideSummary,
  TelemetrySample,
} from '@/types';
import { DEFAULT_CALIBRATION_OFFSETS as BASE, GRAVITY_MS2, SCRAMBLER_400X_PROFILE as BIKE } from '@/config/bikeProfile';
import { decodeHeartRate, formatWatchNotification, simulatedWatchBpm } from '../watchMetrics';
import { generateSampleNandiHillsRide } from '@/storage/sampleRideSeeder';
import {
  AccelEstimator,
  buildRoutePreview,
  computeBearingDeg,
  computeElevationGainLoss,
  computeRideStats,
  detectBestSprints,
  estimateGear,
  expectedRpmForGear,
  GearEstimator,
  haversineDistanceKm,
  LeanAngleEstimator,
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

describe('gear estimation', () => {
  it.each([
    [1, 30, 6084], [2, 45, 6226], [3, 60, 6103],
    [4, 75, 6136], [5, 90, 6165], [6, 100, 6010],
  ])('matches factory gear %i at %i km/h and %i RPM', (gear, speed, rpm) => {
    expect(estimateGear(rpm, speed, BIKE)).toBe(gear);
    expect(Math.abs(expectedRpmForGear(speed, gear, BIKE) - rpm)).toBeLessThan(5);
  });

  it.each([
    [1, 30],
    [2, 45],
    [3, 60],
    [4, 75],
    [5, 90],
    [6, 110],
  ])('identifies gear %i at %i km/h, including a 5%% rpm error', (gear, speed) => {
    const rpm = expectedRpmForGear(speed, gear, BIKE);
    expect(estimateGear(rpm, speed, BIKE)).toBe(gear);
    expect(estimateGear(rpm * 1.05, speed, BIKE)).toBe(gear);
    expect(estimateGear(rpm * 0.95, speed, BIKE)).toBe(gear);
  });

  it('reports neutral when stationary with the engine running', () => {
    expect(estimateGear(BIKE.idleRpm, 0, BIKE)).toBe(0);
  });

  it('reports unknown for clutch pulled, free-revving, engine off and missing data', () => {
    expect(estimateGear(BIKE.idleRpm, 60, BIKE)).toBeNull();
    expect(estimateGear(8000, 15, BIKE)).toBeNull();
    expect(estimateGear(0, 0, BIKE)).toBeNull();
    expect(estimateGear(null, 60, BIKE)).toBeNull();
    expect(estimateGear(4000, null, BIKE)).toBeNull();
    expect(estimateGear(NaN, 60, BIKE)).toBeNull();
  });

  it('holds the gear through a shift and then settles on the new one', () => {
    const estimator = new GearEstimator(BIKE);
    const in2 = expectedRpmForGear(50, 2, BIKE);
    const in3 = expectedRpmForGear(50, 3, BIKE);
    expect(estimator.update(in2, 50, 0)).toBe(2);
    expect(estimator.update(1500, 50, 100)).toBe(2); // clutch in
    expect(estimator.update(1500, 50, 200)).toBe(2);
    expect(estimator.update(in3, 50, 300)).toBe(2); // first glimpse of 3rd
    expect(estimator.update(in3, 50, 400)).toBe(2);
    expect(estimator.update(in3, 50, 550)).toBe(3);
  });

  it('reports unknown once the clutch stays pulled', () => {
    const estimator = new GearEstimator(BIKE);
    estimator.update(expectedRpmForGear(50, 3, BIKE), 50, 0);
    for (let t = 100; t <= 600; t += 100) expect(estimator.update(1500, 50, t)).toBe(3);
    expect(estimator.update(1500, 50, 700)).toBeNull();
  });

  it('does not flicker between gears when the ratio sits on the boundary', () => {
    const estimator = new GearEstimator(BIKE);
    estimator.update(expectedRpmForGear(100, 5, BIKE), 100, 0);
    const boundary =
      (expectedRpmForGear(100, 5, BIKE) + expectedRpmForGear(100, 6, BIKE)) / 2;
    for (let t = 100; t <= 3000; t += 100) {
      const jitter = t % 200 === 0 ? 1.008 : 0.992;
      expect(estimator.update(boundary * jitter, 100, t)).toBe(5);
    }
  });

  it('follows gear changes without lag at 1 Hz', () => {
    const estimator = new GearEstimator(BIKE);
    [1, 2, 3, 4, 5, 6].forEach((gear, i) => {
      const speed = 25 + i * 12;
      expect(estimator.update(expectedRpmForGear(speed, gear, BIKE), speed, i * 1000)).toBe(gear);
    });
  });
});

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
  /** Feeds a constant acceleration and returns the final estimate. */
  function run(estimator: AccelEstimator, v0Kmh: number, a: number, count: number, stepMs: number) {
    let last = estimator.getReading();
    for (let i = 0; i <= count; i++) {
      last = estimator.update(v0Kmh + a * 3.6 * ((i * stepMs) / 1000), T0 + i * stepMs);
    }
    return last;
  }

  it('measures steady acceleration and braking at 1 Hz and 10 Hz', () => {
    expect(run(new AccelEstimator(), 0, 4, 4, 1000).accelMs2).toBeCloseTo(4, 1);
    expect(run(new AccelEstimator(), 100, -6, 4, 1000).accelMs2).toBeCloseTo(-6, 1);
    const fast = run(new AccelEstimator(), 0, 4, 40, 100);
    expect(fast.accelMs2).toBeCloseTo(4, 1);
    expect(fast.accelG).toBeCloseTo(fast.accelMs2 / GRAVITY_MS2);
  });

  it('rejects a single speed spike', () => {
    const estimator = new AccelEstimator();
    estimator.update(50, T0);
    estimator.update(50, T0 + 1000);
    expect(estimator.update(200, T0 + 2000).accelMs2).toBe(0);
    expect(estimator.update(50, T0 + 3000).accelMs2).toBeCloseTo(0);
  });

  it('recovers when the baseline itself was the spike', () => {
    const estimator = new AccelEstimator();
    estimator.update(200, T0);
    for (let i = 1; i <= 6; i++) estimator.update(20 + i * 7.2, T0 + i * 1000);
    expect(estimator.getReading().accelMs2).toBeCloseTo(2, 1);
  });

  it('restarts after a gap and ignores a repeated reading', () => {
    const estimator = new AccelEstimator();
    run(estimator, 0, 4, 4, 1000);
    const before = estimator.getReading().accelMs2;
    expect(estimator.update(57.6, T0 + 4000).accelMs2).toBe(before);
    expect(estimator.update(100, T0 + 60_000).accelMs2).toBe(0);
  });

  it('fuses the IMU while cancelling gravity leaking in through mounting tilt', () => {
    const tilt = 3.2;
    const estimator = new AccelEstimator();
    for (let i = 0; i < 10; i++) estimator.update(50, T0 + i * 1000, tilt);
    expect(estimator.getReading().accelMs2).toBeCloseTo(0, 5);
    const boosted = estimator.update(50 + 2 * 3.6, T0 + 10_000, tilt + 4).accelMs2;
    expect(boosted).toBeGreaterThan(2);
    expect(boosted).toBeLessThan(4);
  });
});

describe('LeanAngleEstimator', () => {
  /** Rides a constant-rate turn for five seconds using GPS heading. */
  function turn(speedKmh: number, degPerSec: number, startHeading = 0): number {
    const estimator = new LeanAngleEstimator();
    let lean = 0;
    for (let i = 0; i <= 5; i++) {
      lean = estimator.update({
        speedKmh,
        timestampMs: T0 + i * 1000,
        headingDeg: (startHeading + degPerSec * i + 360) % 360,
      });
    }
    return lean;
  }

  it('matches atan(v * omega / g), positive to the right and negative to the left', () => {
    const expected =
      (Math.atan(((60 / 3.6) * ((20 * Math.PI) / 180)) / GRAVITY_MS2) * 180) / Math.PI;
    expect(turn(60, 20)).toBeCloseTo(expected, 0);
    expect(turn(60, -20)).toBeCloseTo(-expected, 0);
  });

  it('handles heading wrapping through north', () => {
    expect(turn(60, 20, 340)).toBeCloseTo(turn(60, 20, 90), 5);
  });

  it('clamps to 55 degrees and stays upright at walking pace', () => {
    expect(turn(120, 80)).toBeLessThanOrEqual(55);
    expect(turn(120, 80)).toBeGreaterThan(54);
    expect(turn(5, 60)).toBe(0);
  });

  it('falls back to the gyro when there is no heading', () => {
    const estimator = new LeanAngleEstimator();
    expect(estimator.update({ speedKmh: 60, timestampMs: T0, gyroZ: -0.3 })).toBeGreaterThan(20);
    estimator.reset();
    expect(estimator.update({ speedKmh: 60, timestampMs: T0, gyroZ: 0.3 })).toBeLessThan(-20);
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

  it('uses only valid HR samples, counts marked samples and estimates calories over active time', () => {
    const samples = [
      sample({ heartRateBpm: 100, isHighlight: true }),
      sample({ elapsedMs: 60_000, heartRateBpm: null }),
      sample({ elapsedMs: 120_000, heartRateBpm: 241 }),
      sample({ elapsedMs: 180_000, heartRateBpm: Number.NaN }),
      sample({ elapsedMs: 600_000, timestamp: T0 + 900_000, heartRateBpm: 140, isHighlight: true }),
    ];
    const stats = computeRideStats(samples);
    expect(stats).toMatchObject({
      avgHeartRateBpm: 120, maxHeartRateBpm: 140, highlightCount: 2,
      hasObdData: false, caloriesKcal: 82,
    });
    expect(computeRideStats(samples, 75)).toEqual(stats);
    expect(computeRideStats(samples, 95).caloriesKcal).toBeGreaterThan(stats.caloriesKcal!);
    expect(computeRideStats(samples, NaN).caloriesKcal).toEqual(stats.caloriesKcal);
    expect(computeRideStats([samples[0], sample({ elapsedMs: 300_000, heartRateBpm: 140 })])
      .caloriesKcal).toBe(Math.round(stats.caloriesKcal! / 2));
  });

  it('keeps HR and calories unavailable on empty and GPS-only rides', () => {
    for (const samples of [[], [sample(), sample({ elapsedMs: 60_000, speedKmh: 50 })]]) {
      expect(computeRideStats(samples)).toMatchObject({
        avgHeartRateBpm: null, maxHeartRateBpm: null, caloriesKcal: null, highlightCount: 0,
      });
    }
  });

  it('formats live telemetry, hiding absent fields and switching units for the wrist', () => {
    const live = sample({ speedKmh: 84, gear: 4, rpm: 6120, coolantTempC: 88, heartRateBpm: 124 });
    const stats = { distanceKm: 14.2, durationMs: 754_000 };
    expect(formatWatchNotification(live, stats, null)).toEqual({
      title: '84 km/h · G4 · 6,120 RPM', subtitle: '14.2 km · 12:34 · 88°C · ♥ 124 bpm',
    });
    expect(formatWatchNotification(live, stats, null, 'imperial')).toEqual({
      title: '52 mph · G4 · 6,120 RPM', subtitle: '8.8 mi · 12:34 · 190°F · ♥ 124 bpm',
    });
    expect(formatWatchNotification(sample(), stats, null)).toEqual({
      title: '0 km/h', subtitle: '14.2 km · 12:34',
    });
    expect(formatWatchNotification(sample({ gear: 0 }), stats, null).title).toBe('0 km/h · N');
    expect(formatWatchNotification(live, stats, 'auto')).toEqual({
      title: 'AUTO-PAUSED · 14.2 km', subtitle: '12:34 · 88°C · ♥ 124 bpm',
    });
    expect(formatWatchNotification(sample(), { ...stats, durationMs: 3601000 }, 'manual')).toEqual({
      title: 'PAUSED · 14.2 km', subtitle: '1:00:01',
    });
  });

  it('bounds and smooths the simulated watch response to speed, RPM and cornering', () => {
    const idle = simulatedWatchBpm(0, null, 0, 0, null);
    expect(idle).toBe(92);
    const cruise = simulatedWatchBpm(70, 4500, 0, 0, null);
    expect(cruise).toBeGreaterThan(idle);
    const turn = simulatedWatchBpm(70, 4500, -30, 0, null);
    expect(turn).toBeGreaterThan(cruise);
    expect(simulatedWatchBpm(70, 4500, 30, 0, cruise)).toBeLessThan(turn);
    expect(simulatedWatchBpm(180, 10000, 45, 0, null)).toBe(154);
  });

  it('seeds two route highlights, realistic watch data and calories', () => {
    const { samples, stats } = generateSampleNandiHillsRide();
    expect(samples.filter(point => point.isHighlight)).toHaveLength(2);
    expect(samples.every(point => point.heartRateBpm! >= 104 && point.heartRateBpm! <= 152)).toBe(true);
    expect(stats.maxHeartRateBpm).toBeGreaterThan(140);
    expect(stats.highlightCount).toBe(2);
    expect(stats.caloriesKcal).toBeGreaterThan(0);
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
        elapsedMs: 10_000, speedKmh: 72, rpm: 6000, gear: 3, throttlePct: 90, engineLoadPct: 80,
        coolantTempC: 80, oilTempC: 70, batteryVoltage: 14.2, altitudeM: 910, accelMs2: 4,
        leanAngleDeg: -22, distanceKm: 0.1, latitude: 13.361, longitude: 77.681,
        extraPids: { Lambda: 1, Baro: 91 },
      }),
      sample({
        elapsedMs: 20_000, speedKmh: 90, rpm: 7500, gear: 4, throttlePct: 40, engineLoadPct: 50,
        coolantTempC: 90, oilTempC: 85, batteryVoltage: 14.1, altitudeM: 920, accelMs2: 0.5,
        leanAngleDeg: 31, distanceKm: 0.3, latitude: 13.362, longitude: 77.682,
        extraPids: { Lambda: 0.9 },
      }),
      sample({
        elapsedMs: 30_000, speedKmh: 0, rpm: 1000, gear: 0, throttlePct: 0, engineLoadPct: 10,
        coolantTempC: 88, oilTempC: 84, batteryVoltage: 13.9, altitudeM: 915, accelMs2: -7,
        distanceKm: 0.4, latitude: 13.363, longitude: 77.683,
      }),
      sample({ elapsedMs: 40_000, speedKmh: 0, distanceKm: 0.4 }),
    ];
    const stats = computeRideStats(samples);

    expect(stats).toMatchObject({
      distanceKm: 0.4,
      durationMs: 40_000,
      movingTimeMs: 30_000,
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
      maxLeanLeftDeg: 22,
      maxLeanRightDeg: 31,
      elevationGainM: 20,
      elevationLossM: 5,
      minAltitudeM: 900,
      maxAltitudeM: 920,
      sampleCount: 5,
      hasObdData: true,
      discoveredPidCount: 8, // six columns + Lambda + Baro
    } satisfies Partial<RideStats>);
    expect(stats.avgSpeedKmh).toBeCloseTo(36);
    expect(stats.movingAvgSpeedKmh).toBeCloseTo(48);
    expect(stats.maxAccelG).toBeCloseTo(4 / GRAVITY_MS2);
    expect(stats.maxDecelG).toBeCloseTo(7 / GRAVITY_MS2);
    expect(stats.topSpeedEvent).toEqual({
      value: 90, timestamp: T0 + 20_000, elapsedMs: 20_000, latitude: 13.362, longitude: 77.682,
      speedKmh: 90, rpm: 7500, gear: 4,
    });
    expect(stats.maxAccelEvent?.elapsedMs).toBe(10_000);
    expect(stats.maxDecelEvent).toMatchObject({ value: 7, elapsedMs: 30_000 });
  });

  it('derives distance from GPS, then speed, when none was recorded', () => {
    const north = [0, 1, 2].map((i) =>
      sample({ elapsedMs: i * 1000, speedKmh: 40, latitude: 13 + i * 0.001, longitude: 77 })
    );
    expect(computeRideStats(north).distanceKm).toBeCloseTo(0.2224, 3);

    const speedOnly = [0, 1, 2].map((i) => sample({ elapsedMs: i * 60_000, speedKmh: 60 }));
    const stats = computeRideStats(speedOnly);
    expect(stats.distanceKm).toBeCloseTo(2);
    expect(stats.hasObdData).toBe(false);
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
  it('prefers fresh OBD speed, keeps both speeds, and falls back to GPS', () => {
    const engine = new SensorFusionEngine(BIKE, 'ride-a');
    engine.updateObd(obd({ speedKmh: 53, rpm: expectedRpmForGear(53, 3, BIKE) }));
    engine.updateGps(gps());
    expect(engine.tick(T0)).toMatchObject({
      rideId: 'ride-a', speedKmh: 53, obdSpeedKmh: 53, gpsSpeedKmh: 50, gear: 3,
      latitude: 13.36, altitudeM: 950, headingDeg: 90, gpsAccuracyM: 5,
    });

    engine.updateGps(gps({ timestamp: T0 + 4000 }));
    expect(engine.tick(T0 + 4000)).toMatchObject({
      speedKmh: 50, obdSpeedKmh: null, rpm: null, gear: null, accelMs2: 0,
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
    expect(engine.tick(T0 + 9000)).toMatchObject({ speedKmh: 20, obdSpeedKmh: null, rpm: 4000 });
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

  it('derives GPS speed from movement when the receiver omits it', () => {
    const engine = new SensorFusionEngine(BIKE);
    engine.updateGps(gps({ speedKmh: null }));
    engine.tick(T0);
    engine.updateGps(gps({ speedKmh: null, latitude: 13.3601, timestamp: T0 + 1000 }));
    expect(engine.tick(T0 + 1000).speedKmh).toBeCloseTo(40, 0);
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

  it('integrates distance and bridges a long gap using GPS', () => {
    const engine = new SensorFusionEngine(BIKE);
    let last = engine.tick(T0);
    for (let i = 1; i <= 61; i++) {
      const t = T0 + i * 1000;
      engine.updateGps(gps({ speedKmh: 60, timestamp: t }));
      last = engine.tick(t);
    }
    expect(last.distanceKm).toBeCloseTo(1, 1);

    engine.updateGps(gps({ latitude: 13.38, timestamp: T0 + 200_000 }));
    const resumed = engine.tick(T0 + 200_000);
    expect(resumed.distanceKm - last.distanceKm).toBeCloseTo(2.224, 2);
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
    expect(actual.maxLeanLeftDeg).toBeGreaterThan(20);
    expect(actual.maxLeanRightDeg).toBeGreaterThan(20);
    const agreeing = fused.filter((s, i) => s.gear === samples[i].gear).length;
    expect(agreeing / fused.length).toBeGreaterThan(0.95);
    const sameSide = fused.filter(
      (s, i) =>
        Math.abs(samples[i].leanAngleDeg) < 8 || s.leanAngleDeg * samples[i].leanAngleDeg > 0
    ).length;
    expect(sameSide / fused.length).toBeGreaterThan(0.95);
  });
});

describe('calibrated fusion', () => {
  it('switches speed sources while calibrating raw readings exactly once', () => {
    const cal = { ...BASE, speedScalePct: -10, speedOffsetKmh: 2, rpmOffset: 50,
      coolantOffsetC: -2, voltageOffsetV: 0.5 };
    const engine = new SensorFusionEngine(BIKE, 'ride', cal);
    const raw = obd({ speedKmh: 100, rpm: 6000, coolantTempC: 88, batteryVoltage: 14, throttlePct: 25 });
    engine.updateObd(raw);
    engine.updateGps(gps());
    expect(engine.tick(T0)).toMatchObject({ speedKmh: 92, obdSpeedKmh: 92, gpsSpeedKmh: 50,
      coolantTempC: 86, batteryVoltage: 14.5, rpm: 6050 });
    engine.setCalibration({ ...cal, speedSource: 'gps' });
    expect(engine.tick(T0 + 1000)).toMatchObject({ speedKmh: 50, rpm: 6050, throttlePct: 25 });
    engine.setCalibration({ ...cal, speedSource: 'obd' });
    expect(engine.tick(T0 + 4000).speedKmh).toBe(0);
    engine.setCalibration(cal);
    expect(engine.tick(T0 + 4000).speedKmh).toBe(50);
    expect(raw.speedKmh).toBe(100);
  });

  it('rejects a 50 -> 165 km/h GPS spike across a 2-second interval and accepts a confirmed increase', () => {
    const engine = new SensorFusionEngine(BIKE);
    engine.updateGps(gps({ speedKmh: 50, timestamp: T0 }));
    expect(engine.tick(T0).speedKmh).toBe(50);

    // 2s later: +115 km/h jump exceeds plausible acceleration (~56 km/h over 2s) -> rejected
    engine.updateGps(gps({ speedKmh: 165, timestamp: T0 + 2000 }));
    expect(engine.tick(T0 + 2000).speedKmh).toBe(50);

    // Back to normal speed
    engine.updateGps(gps({ speedKmh: 54, timestamp: T0 + 4000 }));
    expect(engine.tick(T0 + 4000).speedKmh).toBe(54);

    // Confirmed jump over 2s: first fix held, second fix within 4s confirms it
    engine.updateGps(gps({ speedKmh: 120, timestamp: T0 + 6000 }));
    expect(engine.tick(T0 + 6000).speedKmh).toBe(54);
    engine.updateGps(gps({ speedKmh: 124, timestamp: T0 + 8000 }));
    expect(engine.tick(T0 + 8000).speedKmh).toBe(124);
  });

  it('rejects a GPS spike even if the same fix is replayed and accepts a confirmed increase', () => {
    const engine = new SensorFusionEngine(BIKE);
    const speeds = [50, 165, 52, 100, 102];
    const samples = speeds.map((speedKmh, i) => {
      const timestamp = T0 + 1000 * i;
      engine.updateGps(gps({ speedKmh, timestamp }));
      engine.updateGps(gps({ speedKmh, timestamp }));
      return engine.tick(timestamp);
    });
    expect(samples.map(s => s.speedKmh)).toEqual([50, 50, 52, 52, 102]);
    expect(computeRideStats(samples.slice(0, 3)).topSpeedKmh).toBe(52);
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

  it('keeps OBD peaks out of GPS-only speed and expires peaks after a tick', () => {
    const engine = new SensorFusionEngine(BIKE, 'ride', { ...BASE, speedSource: 'gps' });
    engine.updateGps(gps());
    engine.updateObd(obd({ speedKmh: 110, rpm: 6600 }));
    engine.updateObd(obd({ speedKmh: 80, rpm: 4800, timestamp: T0 + 500 }));
    expect(engine.tick(T0 + 1000)).toMatchObject({ speedKmh: 50, rpm: 6600 });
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
      null,
      gps({ speedKmh, latitude: 13.36 + sec * 1e-4, timestamp: T0 + sec * 1000 }),
      null,
      T0 + sec * 1000
    );

  it('persists one highlight per tick, HR freshness and rider weight through pause and save', async () => {
    const store = new MemoryStore();
    const recorder = new RideRecorder(store);
    recorder.markHighlight();
    await recorder.startRide({ nowMs: T0, riderWeightKg: 100 });
    expect(recorder.recordTick(null, null, null, T0, 120)?.isHighlight).toBeFalsy();
    recorder.markHighlight();
    recorder.markHighlight();
    expect(tick(recorder, 1)).toMatchObject({ isHighlight: true, heartRateBpm: 120 });
    expect(recorder.getLiveStats().highlightCount).toBe(1);
    await recorder.pauseRide(T0 + 2000);
    recorder.markHighlight();
    expect(tick(recorder, 10)).toBeNull();
    recorder.resumeRide(T0 + 62_000);
    expect(tick(recorder, 63)).toMatchObject({ isHighlight: true, heartRateBpm: null });
    expect(recorder.recordTick(null, null, null, T0 + 660_000, 140)?.isHighlight).toBeFalsy();
    const live = recorder.getLiveStats();
    expect(live).toMatchObject({ avgHeartRateBpm: (120 + 120 + 140) / 3, maxHeartRateBpm: 140, highlightCount: 2 });
    const ride = await recorder.stopRide(undefined, T0 + 660_000);
    expect(store.saved).toEqual(ride?.samples);
    expect(ride?.stats).toEqual(live);
    expect(store.finalized[0].stats).toEqual(computeRideStats(store.saved, 100));
    expect(live.caloriesKcal).toBeGreaterThan(computeRideStats(store.saved).caloriesKcal!);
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

  it('only auto-pauses after movement, flushes, then resumes on two consecutive moving ticks', async () => {
    const store = new MemoryStore();
    const recorder = new RideRecorder(store, { flushEverySamples: 99, flushIntervalMs: 60000 });
    await recorder.startRide({ nowMs: T0, autoPauseEnabled: true, autoPauseDelaySec: 2 });
    [0, 0, 0, 0, 10, 0, 4, 0, 1].forEach((speed, i) => tick(recorder, i, speed));
    expect(recorder.getState()).toBe('recording');
    tick(recorder, 9, 0);
    expect(recorder.getPauseReason()).toBe('auto');
    expect(recorder.getState()).toBe('paused');
    await settle();
    expect(store.saved).toHaveLength(10);
    [0, 8, 4, 5].forEach((speed, i) => expect(tick(recorder, i + 10, speed)).toBeNull());
    expect(tick(recorder, 14, 7)).toMatchObject({ elapsedMs: 9000, speedKmh: 7 });
    expect(recorder.getSamples()).toHaveLength(11);
    expect(recorder.getPauseReason()).toBeNull();
    expect(recorder.getState()).toBe('recording');
    await recorder.pauseRide(T0 + 15000);
    expect(tick(recorder, 16, 15)).toBeNull();
    expect(tick(recorder, 17, 20)).toBeNull();
    expect(recorder.getPauseReason()).toBe('manual');
  });

  it('applies mid-ride settings and ignores OBD while waiting for GPS resume', async () => {
    const recorder = new RideRecorder(new MemoryStore());
    await recorder.startRide({ nowMs: T0, autoPauseEnabled: false });
    tick(recorder, 0, 12);
    recorder.setAutoPauseConfig({ enabled: true, speedKmh: 4, delaySec: 0 });
    recorder.setCalibration({ ...BASE, speedSource: 'gps', speedOffsetKmh: 2 });
    tick(recorder, 1, 0);
    for (const sec of [2, 3]) {
      const timestamp = T0 + sec * 1000;
      expect(recorder.recordTick(obd({ speedKmh: 60, timestamp }), null, null, timestamp)).toBeNull();
    }
    expect(tick(recorder, 4, 6)).toBeNull();
    expect(tick(recorder, 5, 6)?.speedKmh).toBe(6);
  });

  it('does not auto-pause when both OBD and GPS speed sources expire (signal outage)', async () => {
    const recorder = new RideRecorder(new MemoryStore());
    await recorder.startRide({
      nowMs: T0,
      autoPauseEnabled: true,
      autoPauseSpeedKmh: 3,
      autoPauseDelaySec: 8,
    });
    // Initial valid moving fix at 60 km/h
    const fix = gps({ speedKmh: 60, timestamp: T0 });
    expect(recorder.recordTick(null, fix, null, T0)?.speedKmh).toBe(60);

    // Next 20 seconds: no new GPS or OBD updates (tunnel / disconnect) -> must NOT auto-pause
    for (let sec = 1; sec <= 20; sec++) {
      recorder.recordTick(null, fix, null, T0 + sec * 1000);
    }
    expect(recorder.getState()).toBe('recording');
    expect(recorder.getPauseReason()).toBeNull();

    // Actual measured standstill (0 km/h) for 8s DOES auto-pause
    for (let sec = 21; sec <= 29; sec++) {
      const ts = T0 + sec * 1000;
      recorder.recordTick(null, gps({ speedKmh: 0, timestamp: ts }), null, ts);
    }
    expect(recorder.getState()).toBe('paused');
    expect(recorder.getPauseReason()).toBe('auto');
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
    expect(live.distanceKm).toBeCloseTo((19.5 * 60) / 3600, 2);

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
