import type { RideDetail, RideStats, RideSummary, TelemetrySample } from '@/types';
import { buildRoutePreview, computeRideStats, createEmptyRideStats } from '@/telemetry/rideStats';
import type { RideStore } from '@/telemetry/rideRecorder';
import {
  getDatabase,
  parseJson,
  readAppValue,
  SqlExecutor,
  SqlExecutorProvider,
  SqlValue,
  writeAppValue,
} from './database';

const SAMPLE_SEEDED_KEY = 'sample_ride_seeded';

type SampleColumnField = Exclude<
  keyof TelemetrySample,
  'id' | 'rideId' | 'extraPids' | 'rrIntervalsMs'
>;

/** Column for every scalar TelemetrySample field; the type makes a forgotten field an error. */
const SAMPLE_COLUMNS: Record<SampleColumnField, string> = {
  timestamp: 'timestamp',
  elapsedMs: 'elapsed_ms',
  latitude: 'latitude',
  longitude: 'longitude',
  altitudeM: 'altitude_m',
  gpsAccuracyM: 'gps_accuracy_m',
  headingDeg: 'heading_deg',
  speedKmh: 'speed_kmh',
  obdSpeedKmh: 'obd_speed_kmh',
  gpsSpeedKmh: 'gps_speed_kmh',
  rpm: 'rpm',
  gear: 'gear',
  throttlePct: 'throttle_pct',
  engineLoadPct: 'engine_load_pct',
  coolantTempC: 'coolant_temp_c',
  intakeTempC: 'intake_temp_c',
  oilTempC: 'oil_temp_c',
  batteryVoltage: 'battery_voltage',
  mapKpa: 'map_kpa',
  timingAdvanceDeg: 'timing_advance_deg',
  fuelLevelPct: 'fuel_level_pct',
  fuelRateLph: 'fuel_rate_lph',
  accelMs2: 'accel_ms2',
  accelG: 'accel_g',
  lateralG: 'lateral_g',
  leanAngleDeg: 'lean_angle_deg',
  distanceKm: 'distance_km',
  segmentIndex: 'segment_index',
  heartRateBpm: 'heart_rate_bpm',
  hrvRrMs: 'hrv_rr_ms',
  isHighlight: 'is_highlight',
};

const SAMPLE_FIELDS = Object.keys(SAMPLE_COLUMNS) as SampleColumnField[];
const INSERT_COLUMNS = [
  'ride_id',
  ...SAMPLE_FIELDS.map((field) => SAMPLE_COLUMNS[field]),
  'rr_intervals_json',
  'extra_pids_json',
];
const ROW_PLACEHOLDER = `(${INSERT_COLUMNS.map(() => '?').join(', ')})`;
const SELECT_SAMPLES_SQL = `SELECT id, ride_id AS rideId, ${SAMPLE_FIELDS.map(
  (field) => `${SAMPLE_COLUMNS[field]} AS ${field}`
).join(', ')}, rr_intervals_json AS rrIntervalsJson, extra_pids_json AS extraPidsJson
  FROM telemetry_samples WHERE ride_id = ? ORDER BY elapsed_ms, id`;

/** Keeps each statement under SQLite's historical limit of 999 bound parameters. */
const ROWS_PER_INSERT = Math.floor(999 / INSERT_COLUMNS.length);

interface RideRow {
  id: string;
  title: string;
  notes: string;
  started_at: number;
  ended_at: number | null;
  bike_id: string;
  bike_name: string;
  is_demo: number;
  is_sample: number;
  stats_json: string;
  route_preview_json: string;
  has_obd_speed_sample?: number;
}

const SELECT_RIDES_SQL = `SELECT r.*,
  EXISTS (
    SELECT 1 FROM telemetry_samples s
    WHERE s.ride_id = r.id AND s.obd_speed_kmh IS NOT NULL
  ) AS has_obd_speed_sample
  FROM rides r`;

type SampleRow = Record<SampleColumnField, number | null> & {
  id: number;
  rideId: string;
  rrIntervalsJson: string | null;
  extraPidsJson: string | null;
};

function toRideSummary(row: RideRow): RideSummary {
  const parsedStats = parseJson<Partial<RideStats>>(row.stats_json, {});
  const stats: RideStats = {
    ...createEmptyRideStats(),
    ...parsedStats,
    ...(parsedStats.hasObdSpeed === undefined && row.has_obd_speed_sample !== undefined
      ? { hasObdSpeed: row.has_obd_speed_sample === 1 }
      : {}),
  };
  return {
    id: row.id,
    title: row.title,
    notes: row.notes,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    bikeId: row.bike_id,
    bikeName: row.bike_name,
    isDemo: row.is_demo === 1,
    isSample: row.is_sample === 1,
    stats,
    routePreview: parseJson<Array<[number, number]>>(row.route_preview_json, []),
  };
}

function toSample({
  rrIntervalsJson,
  extraPidsJson,
  ...columns
}: SampleRow): TelemetrySample {
  const rrIntervalsMs = parseJson<number[] | null>(rrIntervalsJson, null);
  const extraPids = parseJson<Record<string, number | string> | null>(extraPidsJson, null);
  // NOT NULL constraints in the schema guarantee the non-nullable fields.
  const { heartRateBpm, hrvRrMs, segmentIndex, isHighlight, ...rest } = columns;
  const sample = rest as unknown as TelemetrySample;
  return {
    ...sample,
    ...(segmentIndex !== null && segmentIndex !== undefined && segmentIndex > 0
      ? { segmentIndex }
      : {}),
    ...(heartRateBpm !== null && heartRateBpm !== undefined ? { heartRateBpm } : {}),
    ...(hrvRrMs !== null && hrvRrMs !== undefined ? { hrvRrMs } : {}),
    ...(rrIntervalsMs && rrIntervalsMs.length > 0 ? { rrIntervalsMs } : {}),
    ...(isHighlight === 1 ? { isHighlight: true } : {}),
    ...(extraPids ? { extraPids } : {}),
  };
}

function sampleParams(sample: TelemetrySample): SqlValue[] {
  return [
    sample.rideId,
    ...SAMPLE_FIELDS.map((field): SqlValue => {
      if (field === 'isHighlight') return sample.isHighlight ? 1 : 0;
      if (field === 'segmentIndex') return sample.segmentIndex ?? 0;
      const val = sample[field];
      return val === undefined ? null : (val as SqlValue);
    }),
    sample.rrIntervalsMs && sample.rrIntervalsMs.length > 0
      ? JSON.stringify(sample.rrIntervalsMs)
      : null,
    sample.extraPids ? JSON.stringify(sample.extraPids) : null,
  ];
}

export class RideRepository implements RideStore {
  constructor(private readonly getExecutor: SqlExecutorProvider = getDatabase) {}

  async createRide(ride: RideSummary): Promise<void> {
    const db = await this.getExecutor();
    await db.runAsync(
      `INSERT INTO rides (id, title, notes, started_at, ended_at, bike_id, bike_name,
         is_demo, is_sample, stats_json, route_preview_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        ride.id,
        ride.title,
        ride.notes,
        ride.startedAt,
        ride.endedAt,
        ride.bikeId,
        ride.bikeName,
        ride.isDemo ? 1 : 0,
        ride.isSample ? 1 : 0,
        JSON.stringify(ride.stats),
        JSON.stringify(ride.routePreview),
      ]
    );
  }

  /** Each chunk is a single INSERT, so a chunk is saved completely or not at all. */
  async appendSamples(samples: TelemetrySample[]): Promise<void> {
    if (samples.length === 0) return;
    const db = await this.getExecutor();
    for (let i = 0; i < samples.length; i += ROWS_PER_INSERT) {
      const chunk = samples.slice(i, i + ROWS_PER_INSERT);
      await db.runAsync(
        `INSERT INTO telemetry_samples (${INSERT_COLUMNS.join(', ')}) VALUES ${chunk
          .map(() => ROW_PLACEHOLDER)
          .join(', ')}`,
        chunk.flatMap(sampleParams)
      );
    }
  }

  async finalizeRide(
    rideId: string,
    endedAt: number,
    stats: RideStats,
    routePreview: Array<[number, number]>,
    title?: string
  ): Promise<void> {
    const db = await this.getExecutor();
    await db.runAsync(
      `UPDATE rides SET ended_at = ?, stats_json = ?, route_preview_json = ?,
         title = COALESCE(?, title) WHERE id = ?`,
      [endedAt, JSON.stringify(stats), JSON.stringify(routePreview), title ?? null, rideId]
    );
  }

  /** All rides, newest first. */
  async listRides(): Promise<RideSummary[]> {
    const db = await this.getExecutor();
    const rows = await db.getAllAsync<RideRow>(`${SELECT_RIDES_SQL} ORDER BY r.started_at DESC, r.id`);
    return rows.map(toRideSummary);
  }

  async getRideDetail(rideId: string): Promise<RideDetail | null> {
    const db = await this.getExecutor();
    const row = await db.getFirstAsync<RideRow>(`${SELECT_RIDES_SQL} WHERE r.id = ?`, [rideId]);
    if (!row) return null;
    return { ...toRideSummary(row), samples: await this.loadSamples(db, rideId) };
  }

  async updateRideMeta(rideId: string, patch: { title?: string; notes?: string }): Promise<void> {
    const db = await this.getExecutor();
    await db.runAsync(
      'UPDATE rides SET title = COALESCE(?, title), notes = COALESCE(?, notes) WHERE id = ?',
      [patch.title ?? null, patch.notes ?? null, rideId]
    );
  }

  async deleteRide(rideId: string): Promise<void> {
    const db = await this.getExecutor();
    await db.runAsync('DELETE FROM telemetry_samples WHERE ride_id = ?', [rideId]);
    await db.runAsync('DELETE FROM rides WHERE id = ?', [rideId]);
  }

  /**
   * Finalizes rides left open by a crash or force-quit, using the samples that were saved.
   * Call at launch, before recording starts, or pass the ride currently being recorded.
   *
   * @returns ids of the recovered rides
   */
  async recoverUnfinishedRides(activeRideId: string | null = null): Promise<string[]> {
    const db = await this.getExecutor();
    const rows = await db.getAllAsync<RideRow>('SELECT * FROM rides WHERE ended_at IS NULL');
    const recovered: string[] = [];
    for (const row of rows) {
      if (row.id === activeRideId) continue;
      const samples = await this.loadSamples(db, row.id);
      const endedAt = samples[samples.length - 1]?.timestamp ?? row.started_at;
      await this.finalizeRide(
        row.id,
        endedAt,
        computeRideStats(samples),
        buildRoutePreview(samples)
      );
      recovered.push(row.id);
    }
    return recovered;
  }

  /** Whether the sample ride was ever added; stays true after the user deletes it. */
  async hasSeededSampleRide(): Promise<boolean> {
    return (await readAppValue(await this.getExecutor(), SAMPLE_SEEDED_KEY)) !== null;
  }

  async markSampleRideSeeded(): Promise<void> {
    await writeAppValue(await this.getExecutor(), SAMPLE_SEEDED_KEY, '1');
  }

  private async loadSamples(db: SqlExecutor, rideId: string): Promise<TelemetrySample[]> {
    return (await db.getAllAsync<SampleRow>(SELECT_SAMPLES_SQL, [rideId])).map(toSample);
  }
}

export const rideRepository = new RideRepository();
