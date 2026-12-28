export type SqlValue = string | number | null;

/** The subset of expo-sqlite's async API the repositories depend on. */
export interface SqlExecutor {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params?: SqlValue[]): Promise<{ changes: number }>;
  getAllAsync<T>(sql: string, params?: SqlValue[]): Promise<T[]>;
  getFirstAsync<T>(sql: string, params?: SqlValue[]): Promise<T | null>;
}

export type SqlExecutorProvider = () => Promise<SqlExecutor>;

export const DATABASE_NAME = 'dicey_wheels.db';

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS rides (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  bike_id TEXT NOT NULL,
  bike_name TEXT NOT NULL,
  is_demo INTEGER NOT NULL DEFAULT 0,
  is_sample INTEGER NOT NULL DEFAULT 0,
  stats_json TEXT NOT NULL,
  route_preview_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS telemetry_samples (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ride_id TEXT NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
  timestamp INTEGER NOT NULL,
  elapsed_ms INTEGER NOT NULL,
  latitude REAL,
  longitude REAL,
  altitude_m REAL,
  gps_accuracy_m REAL,
  heading_deg REAL,
  speed_kmh REAL NOT NULL,
  obd_speed_kmh REAL,
  gps_speed_kmh REAL,
  rpm REAL,
  gear INTEGER,
  throttle_pct REAL,
  engine_load_pct REAL,
  coolant_temp_c REAL,
  intake_temp_c REAL,
  oil_temp_c REAL,
  battery_voltage REAL,
  map_kpa REAL,
  timing_advance_deg REAL,
  fuel_level_pct REAL,
  fuel_rate_lph REAL,
  accel_ms2 REAL NOT NULL,
  accel_g REAL NOT NULL,
  lateral_g REAL NOT NULL,
  lean_angle_deg REAL NOT NULL,
  distance_km REAL NOT NULL,
  segment_index INTEGER NOT NULL DEFAULT 0,
  heart_rate_bpm REAL,
  hrv_rr_ms REAL,
  rr_intervals_json TEXT,
  is_highlight INTEGER NOT NULL DEFAULT 0,
  extra_pids_json TEXT
);

CREATE INDEX IF NOT EXISTS idx_samples_ride_elapsed
  ON telemetry_samples (ride_id, elapsed_ms);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL
);
`;

/** Creates any missing tables. Safe to run on every launch. */
export async function initializeSchema(db: SqlExecutor): Promise<void> {
  // WAL keeps already-committed samples intact if the app is killed mid-ride.
  await db.execAsync('PRAGMA journal_mode = WAL;');
  await db.execAsync('PRAGMA foreign_keys = ON;');
  await db.execAsync(SCHEMA_SQL);
  // Idempotent V2 column migrations for existing v1.0 databases.
  const cols = await db.getAllAsync<{ name: string }>('PRAGMA table_info(telemetry_samples)');
  const colNames = new Set(cols.map((c) => c.name));
  if (!colNames.has('heart_rate_bpm')) {
    await db.execAsync('ALTER TABLE telemetry_samples ADD COLUMN heart_rate_bpm REAL');
  }
  if (!colNames.has('is_highlight')) {
    await db.execAsync(
      'ALTER TABLE telemetry_samples ADD COLUMN is_highlight INTEGER NOT NULL DEFAULT 0'
    );
  }
  if (!colNames.has('segment_index')) {
    await db.execAsync(
      'ALTER TABLE telemetry_samples ADD COLUMN segment_index INTEGER NOT NULL DEFAULT 0'
    );
  }
  if (!colNames.has('hrv_rr_ms')) {
    await db.execAsync('ALTER TABLE telemetry_samples ADD COLUMN hrv_rr_ms REAL');
  }
  if (!colNames.has('rr_intervals_json')) {
    await db.execAsync('ALTER TABLE telemetry_samples ADD COLUMN rr_intervals_json TEXT');
  }
}

let databasePromise: Promise<SqlExecutor> | null = null;

async function openDatabase(): Promise<SqlExecutor> {
  // Imported on demand so modules using the repositories also load outside a native runtime.
  const SQLite = await import('expo-sqlite');
  const db = await SQLite.openDatabaseAsync(DATABASE_NAME);
  const executor: SqlExecutor = {
    execAsync: (sql) => db.execAsync(sql),
    runAsync: (sql, params = []) => db.runAsync(sql, params),
    getAllAsync: <T>(sql: string, params: SqlValue[] = []) => db.getAllAsync<T>(sql, params),
    getFirstAsync: <T>(sql: string, params: SqlValue[] = []) => db.getFirstAsync<T>(sql, params),
  };
  await initializeSchema(executor);
  return executor;
}

/** The app-wide database, opened and initialized on first use. A failed open can be retried. */
export function getDatabase(): Promise<SqlExecutor> {
  if (!databasePromise) {
    databasePromise = openDatabase().catch((error) => {
      databasePromise = null;
      throw error;
    });
  }
  return databasePromise;
}

export async function readAppValue(db: SqlExecutor, key: string): Promise<string | null> {
  const row = await db.getFirstAsync<{ value: string }>(
    'SELECT value FROM app_settings WHERE key = ?',
    [key]
  );
  return row?.value ?? null;
}

export async function writeAppValue(db: SqlExecutor, key: string, value: string): Promise<void> {
  await db.runAsync('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)', [
    key,
    value,
  ]);
}

/** Parses stored JSON, falling back rather than making a whole record unreadable. */
export function parseJson<T>(json: string | null, fallback: T): T {
  if (!json) return fallback;
  try {
    return (JSON.parse(json) as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}
