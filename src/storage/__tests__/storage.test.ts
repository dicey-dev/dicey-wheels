import { DatabaseSync } from 'node:sqlite';
import type { RideSummary, TelemetrySample } from '@/types';
import { DEFAULT_APP_SETTINGS, SCRAMBLER_400X_PROFILE as BIKE } from '@/config/bikeProfile';
import { generateJson } from '@/export';
import { WatchWindow } from '@/telemetry/watchMetrics';
import { ObdManager } from '@/obd';
import { haversineDistanceKm, MAX_PLAUSIBLE_ACCEL_MS2, RideRecorder } from '@/telemetry';
import {
  generateSampleNandiHillsRide,
  initializeSchema,
  RideRepository,
  SAMPLE_RIDE_ID,
  seedSampleRideIfEmpty,
  SettingsRepository,
  SqlExecutor,
  SqlValue,
  writeAppValue,
} from '..';

/** Runs the repositories' SQL against a real in-memory SQLite database. */
class MemoryExecutor implements SqlExecutor {
  readonly db = new DatabaseSync(':memory:');
  failOn: RegExp | null = null;

  async execAsync(sql: string): Promise<void> {
    this.db.exec(sql);
  }
  async runAsync(sql: string, params: SqlValue[] = []): Promise<{ changes: number }> {
    if (this.failOn?.test(sql)) throw new Error('write failed');
    return { changes: Number(this.db.prepare(sql).run(...params).changes) };
  }
  async getAllAsync<T>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    return this.db.prepare(sql).all(...params).map((row) => ({ ...row }) as T);
  }
  async getFirstAsync<T>(sql: string, params: SqlValue[] = []): Promise<T | null> {
    return (await this.getAllAsync<T>(sql, params))[0] ?? null;
  }
}

let executor: MemoryExecutor;
let rides: RideRepository;
let settings: SettingsRepository;

beforeEach(async () => {
  executor = new MemoryExecutor();
  await initializeSchema(executor);
  rides = new RideRepository(async () => executor);
  settings = new SettingsRepository(async () => executor);
});

afterEach(() => executor.db.close());

const sampleRide = generateSampleNandiHillsRide();

function summary(overrides: Partial<RideSummary> = {}): RideSummary {
  const { samples: _samples, ...rest } = sampleRide;
  return { ...rest, id: 'r1', isDemo: false, isSample: false, endedAt: null, ...overrides };
}

function samplesFor(rideId: string, count: number): TelemetrySample[] {
  return sampleRide.samples.slice(0, count).map((s) => ({ ...s, rideId }));
}

const withoutIds = (samples: TelemetrySample[]) => samples.map(({ id: _id, ...rest }) => ({ ...rest, segmentIndex: rest.segmentIndex ?? 0 }));

describe('RideRepository', () => {
  it('round-trips a ride with all sample fields', async () => {
    const samples = samplesFor('r1', 80);
    const { extraPids: _extraPids, ...bare } = samples[79];
    samples[79] = { ...bare, latitude: null, longitude: null, rpm: null, gear: null };
    await rides.createRide(summary({ title: `Rider's "run"`, notes: 'नंदी 🏍️' }));
    await rides.appendSamples(samples);

    const detail = await rides.getRideDetail('r1');
    expect(detail).toMatchObject(summary({ title: `Rider's "run"`, notes: 'नंदी 🏍️' }));
    expect(withoutIds(detail?.samples ?? [])).toEqual(samples);
    expect(detail?.samples[0].id).toEqual(expect.any(Number));
  });

  it('returns null for an unknown ride and accepts an empty batch', async () => {
    expect(await rides.getRideDetail('nope')).toBeNull();
    await expect(rides.appendSamples([])).resolves.toBeUndefined();
  });

  it('lists newest first', async () => {
    await rides.createRide(summary({ id: 'old', startedAt: 1000 }));
    await rides.createRide(summary({ id: 'new', startedAt: 3000 }));
    await rides.createRide(summary({ id: 'mid', startedAt: 2000 }));
    expect((await rides.listRides()).map((r) => r.id)).toEqual(['new', 'mid', 'old']);
  });

  it('finalizes, keeping the title unless one is given', async () => {
    await rides.createRide(summary({ title: 'Original', routePreview: [] }));
    await rides.finalizeRide('r1', 5000, { ...sampleRide.stats, distanceKm: 42 }, [[13, 77]]);
    expect(await rides.getRideDetail('r1')).toMatchObject({
      title: 'Original', endedAt: 5000, stats: { distanceKm: 42 }, routePreview: [[13, 77]],
    });
    await rides.finalizeRide('r1', 6000, sampleRide.stats, [], 'Renamed');
    expect((await rides.listRides())[0]).toMatchObject({ title: 'Renamed', endedAt: 6000 });
  });

  it('updates title and notes independently, including clearing notes', async () => {
    await rides.createRide(summary({ title: 'A', notes: 'n' }));
    await rides.updateRideMeta('r1', { title: 'B' });
    expect((await rides.listRides())[0]).toMatchObject({ title: 'B', notes: 'n' });
    await rides.updateRideMeta('r1', { notes: '' });
    expect((await rides.listRides())[0]).toMatchObject({ title: 'B', notes: '' });
  });

  it('deletes only the given ride and its samples', async () => {
    for (const id of ['r1', 'r2']) {
      await rides.createRide(summary({ id }));
      await rides.appendSamples(samplesFor(id, 5));
    }
    await rides.deleteRide('r1');
    expect(await rides.getRideDetail('r1')).toBeNull();
    expect((await rides.getRideDetail('r2'))?.samples).toHaveLength(5);
    const row = await executor.getFirstAsync<{ n: number }>(
      'SELECT COUNT(*) AS n FROM telemetry_samples'
    );
    expect(row?.n).toBe(5);
  });

  it('round-trips packet timestamps, beats and exact pause times without counting a watch as OBD', async () => {
    const recorder = new RideRecorder(rides);
    const id = await recorder.startRide({ nowMs: 1000 });
    const watch = new WatchWindow();
    const packets = [
      { bpm: 102, timestamp: 1250, rrIntervalsMs: [580, 590] },
      { bpm: 104, timestamp: 1900, rrIntervalsMs: [578] },
    ];
    packets.forEach(packet => watch.push(packet));
    recorder.recordTick(null, null, null, 2000, watch.read(2000));
    await recorder.pauseRide(2200);
    recorder.resumeRide(9200);
    recorder.recordTick(null, null, null, 10_000, watch.read(10_000));
    await recorder.stopRide(undefined, 10_000);
    const detail = await rides.getRideDetail(id);
    const saved = JSON.parse(generateJson(detail!));
    expect(saved.stats).toMatchObject({ hasObdData: false, hasRrData: true, durationMs: 2000 });
    expect(saved.samples[0]).toMatchObject({ watchMeasurements: packets, hrvRrMs: 578, rrIntervalsMs: [580, 590, 578] });
    expect(saved.samples[1]).toMatchObject({ segmentIndex: 1, hrvRrMs: null, rrIntervalsMs: [] });
    expect(saved.pauseEvents).toEqual([{ reason: 'manual', startedAt: 2200, elapsedMs: 1200, resumedAt: 9200 }]);
  });

  it('recovers a ride interrupted by a crash', async () => {
    const recorder = new RideRecorder(rides);
    const id = await recorder.startRide({ nowMs: 1_760_000_000_000 });
    const snapshot = new ObdManager().getSnapshot();
    for (let i = 0; i < 12; i++) {
      const timestamp = 1_760_000_000_000 + i * 1000;
      recorder.recordTick(
        { ...snapshot, connected: true, transport: 'ble', speedKmh: 40, timestamp },
        {
          latitude: 13.36 + i * 1e-4, longitude: 77.69, altitudeM: 900, speedKmh: 92,
          headingDeg: 0, accuracyM: 4, timestamp,
        },
        null,
        timestamp
      );
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 20));

    // The process dies here: stopRide never runs, and a new launch opens the same database.
    const relaunched = new RideRepository(async () => executor);
    expect(await relaunched.recoverUnfinishedRides(id)).toEqual([]);
    expect(await relaunched.recoverUnfinishedRides()).toEqual([id]);
    const detail = await relaunched.getRideDetail(id);
    expect(detail?.samples.length).toBeGreaterThanOrEqual(10);
    expect(detail?.stats.topSpeedKmh).toBe(40);
    expect(detail?.endedAt).toBe(detail?.samples[detail.samples.length - 1].timestamp);
    expect(await relaunched.recoverUnfinishedRides()).toEqual([]);
  });

  it('derives legacy hasObdSpeed from recorded 010D samples instead of trusting GPS-derived summary peaks', async () => {
    const { hasObdSpeed: _omitted, ...legacyStats } = sampleRide.stats;
    const legacySummary = { ...legacyStats, hasObdData: true, topSpeedKmh: 95 };

    // Legacy RPM-only ride with GPS speed peak in stats_json and no 010D sample rows
    await rides.createRide(summary({ id: 'legacy-rpm', startedAt: 1000, stats: legacySummary }));
    await rides.appendSamples([
      { ...samplesFor('legacy-rpm', 1)[0], obdSpeedKmh: null, speedKmh: 95, rpm: 5200 },
    ]);

    // Legacy ride that actually recorded 010D speed samples
    await rides.createRide(summary({ id: 'legacy-obd', startedAt: 2000, stats: legacySummary }));
    await rides.appendSamples([
      { ...samplesFor('legacy-obd', 1)[0], obdSpeedKmh: 62, speedKmh: 62, rpm: 4500 },
    ]);

    const listed = await rides.listRides();
    expect(listed.find((r) => r.id === 'legacy-rpm')?.stats.hasObdSpeed).toBe(false);
    expect(listed.find((r) => r.id === 'legacy-obd')?.stats.hasObdSpeed).toBe(true);
    expect((await rides.getRideDetail('legacy-rpm'))?.stats.hasObdSpeed).toBe(false);
    expect((await rides.getRideDetail('legacy-obd'))?.stats.hasObdSpeed).toBe(true);
  });
});

describe('SettingsRepository', () => {
  it('returns defaults, then what was saved', async () => {
    expect(await settings.getSettings()).toEqual(DEFAULT_APP_SETTINGS);
    const changed = {
      ...DEFAULT_APP_SETTINGS,
      unitSystem: 'imperial' as const,
      lastDeviceId: 'AA:BB',
      bikeProfile: { ...BIKE, redlineRpm: 9000 },
    };
    await settings.saveSettings(changed);
    expect(await settings.getSettings()).toEqual(changed);
  });

  it('migrates early ratios and retains custom calibration and pause settings', async () => {
    await writeAppValue(executor, 'app_settings', JSON.stringify({
      bikeProfile: { id: BIKE.id, primaryRatio: 2.517, gearRatios: [3, 2], finalDriveRatio: 3.5 },
      calibration: { speedScalePct: -4, speedSource: 'gps' },
      autoPauseDelaySec: 15,
    }));
    expect(await settings.getSettings()).toEqual({
      ...DEFAULT_APP_SETTINGS,
      bikeProfile: BIKE,
      calibration: { ...DEFAULT_APP_SETTINGS.calibration, speedScalePct: -4, speedSource: 'gps' },
      autoPauseDelaySec: 15,
    });
  });

  it('fills gaps in older data and survives corrupt data', async () => {
    await writeAppValue(
      executor,
      'app_settings',
      JSON.stringify({ autoReconnect: false, bikeProfile: { name: 'Mine' } })
    );
    expect(await settings.getSettings()).toEqual({
      ...DEFAULT_APP_SETTINGS,
      autoReconnect: false,
      bikeProfile: { ...BIKE, name: 'Mine' },
    });
    await writeAppValue(executor, 'app_settings', '{oops');
    expect(await settings.getSettings()).toEqual(DEFAULT_APP_SETTINGS);
  });
});

describe('sample ride', () => {
  const { samples, stats } = sampleRide;

  it('has the expected identity and is deterministic', () => {
    expect(sampleRide).toMatchObject({ id: SAMPLE_RIDE_ID, isSample: true, isDemo: true });
    expect(generateSampleNandiHillsRide()).toEqual(sampleRide);
  });

  it('covers the Nandi Hills climb', () => {
    for (const s of samples) {
      expect(s.latitude).toBeGreaterThanOrEqual(13.35);
      expect(s.latitude).toBeLessThanOrEqual(13.38);
      expect(s.longitude).toBeGreaterThanOrEqual(77.67);
      expect(s.longitude).toBeLessThanOrEqual(77.71);
    }
    expect(stats.distanceKm).toBeGreaterThan(15.5);
    expect(stats.distanceKm).toBeLessThan(16.6);
    expect(stats.minAltitudeM).toBeCloseTo(920, -1);
    expect(stats.maxAltitudeM).toBeCloseTo(1440, -1);
    expect(stats.elevationGainM).toBeGreaterThan(510);
  });

  it('has a chai break, measured demo beats, and three highlights without estimates', () => {
    expect(new Set(samples.map(s => s.segmentIndex))).toEqual(new Set([0, 1]));
    expect(samples.find(s => s.segmentIndex === 1)?.accelMs2).toBe(0);
    expect(samples.every(s => s.gear === null && s.lateralG === 0 && s.leanAngleDeg === 0)).toBe(true);
    expect(samples.every(s => s.hrvRrMs === s.rrIntervalsMs?.at(-1))).toBe(true);
    expect(samples.some(s => s.rrIntervalsMs!.length > 1)).toBe(true);
    expect(stats).toMatchObject({ maxLeanLeftDeg: 0, maxLeanRightDeg: 0, caloriesKcal: null,
      hasRrData: true, highlightCount: 3 });
  });

  it('is an eventful ride', () => {
    expect(stats.topSpeedKmh).toBeCloseTo(118, 0);
    expect(stats.bestZeroToSixtySec).toBeGreaterThan(3);
    expect(stats.bestZeroToSixtySec).toBeLessThan(5);
    expect(stats.bestZeroToHundredSec).toBeGreaterThan(6.5);
    expect(stats.bestZeroToHundredSec).toBeLessThan(10);
    expect(stats.maxDecelMs2).toBeGreaterThan(5);
    expect(samples[0].coolantTempC).toBeLessThan(35);
    expect(stats.maxCoolantTempC).toBeGreaterThan(85);
    expect(stats.maxRpm).toBeLessThan(BIKE.redlineRpm);
  });

  it('is sampled at 1 Hz with position, speed and acceleration in agreement', () => {
    for (let i = 1; i < samples.length; i++) {
      const [a, b] = [samples[i - 1], samples[i]];
      expect(b.timestamp - a.timestamp).toBe(a.segmentIndex === b.segmentIndex ? 1000 : 301_000);
      expect(b.elapsedMs - a.elapsedMs).toBe(1000);
      expect(Math.abs(b.accelMs2)).toBeLessThan(MAX_PLAUSIBLE_ACCEL_MS2);
      const gpsKmh =
        haversineDistanceKm(
          a.latitude as number, a.longitude as number, b.latitude as number, b.longitude as number
        ) * 3600;
      expect(Math.abs(gpsKmh - (a.speedKmh + b.speedKmh) / 2)).toBeLessThan(8);
    }
  });

  it('fills every bike channel with finite values', () => {
    for (const s of samples) {
      for (const [key, value] of Object.entries({ ...s, ...s.extraPids })) {
        if (typeof value === 'number' && !Number.isFinite(value)) throw new Error(`bad ${key}`);
        if (value === null && key !== 'gear') throw new Error(`missing ${key}`);
      }
      expect(s.throttlePct).toBeGreaterThanOrEqual(0);
      expect(s.throttlePct).toBeLessThanOrEqual(100);
    }
    expect(Object.keys(samples[0].extraPids ?? {})).toEqual(
      expect.arrayContaining(['STFT', 'LTFT', 'Lambda', 'O2 Voltage', 'MAF'])
    );
  });
});

describe('seedSampleRideIfEmpty', () => {
  it('seeds once, even when called concurrently', async () => {
    expect(await Promise.all([seedSampleRideIfEmpty(rides), seedSampleRideIfEmpty(rides)])).toEqual([
      true,
      true,
    ]);
    expect(await seedSampleRideIfEmpty(rides)).toBe(false);
    expect(await rides.listRides()).toHaveLength(1);
    const detail = await rides.getRideDetail(SAMPLE_RIDE_ID);
    expect(withoutIds(detail?.samples ?? [])).toEqual(sampleRide.samples);
  });

  it('does not come back after being deleted', async () => {
    await seedSampleRideIfEmpty(rides);
    await rides.deleteRide(SAMPLE_RIDE_ID);
    expect(await seedSampleRideIfEmpty(rides)).toBe(false);
    expect(await rides.listRides()).toEqual([]);
  });

  it('is skipped when the rider already has rides', async () => {
    await rides.createRide(summary());
    expect(await seedSampleRideIfEmpty(rides)).toBe(false);
  });

  it('leaves nothing behind when it fails, and can be retried', async () => {
    executor.failOn = /INSERT INTO telemetry_samples/;
    await expect(seedSampleRideIfEmpty(rides)).rejects.toThrow('write failed');
    executor.failOn = null;
    expect(await rides.listRides()).toEqual([]);
    expect(await seedSampleRideIfEmpty(rides)).toBe(true);
  });
});
