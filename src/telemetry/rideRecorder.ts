import type {
  BikeProfile,
  CalibrationOffsets,
  PauseReason,
  GpsSample,
  ImuSample,
  ObdSnapshot,
  RideDetail,
  RideStats,
  RideSummary,
  TelemetrySample,
} from '@/types';
import { DEFAULT_APP_SETTINGS, SCRAMBLER_400X_PROFILE } from '@/config/bikeProfile';
import { buildRoutePreview, computeRideStats, createEmptyRideStats } from './rideStats';
import { SensorFusionEngine } from './sensorFusion';

export type RideRecorderState = 'idle' | 'recording' | 'paused';

/** Persistence the recorder needs; implemented by RideRepository. */
export interface RideStore {
  createRide(ride: RideSummary): Promise<void>;
  appendSamples(samples: TelemetrySample[]): Promise<void>;
  finalizeRide(
    rideId: string,
    endedAt: number,
    stats: RideStats,
    routePreview: Array<[number, number]>,
    title?: string
  ): Promise<void>;
}

export interface StartRideOptions {
  title?: string;
  notes?: string;
  bikeProfile?: BikeProfile;
  calibration?: CalibrationOffsets;
  autoPauseEnabled?: boolean;
  autoPauseSpeedKmh?: number;
  autoPauseDelaySec?: number;
  riderWeightKg?: number;
  isDemo?: boolean;
  rideId?: string;
  nowMs?: number;
}

export interface RideRecorderOptions {
  /** Flush once this many samples are waiting. */
  flushEverySamples?: number;
  /** Flush once this long has passed since the previous flush. */
  flushIntervalMs?: number;
  /** Background write failures. The samples stay queued and are retried on the next flush. */
  onFlushError?: (error: unknown) => void;
}

/** Small enough for the store to write each batch as one atomic statement. */
const MAX_WRITE_BATCH = 25;

function createRideId(nowMs: number): string {
  return `ride-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function defaultRideTitle(startedAt: number): string {
  const hour = new Date(startedAt).getHours();
  if (hour >= 4 && hour < 11) return 'Morning Ride';
  if (hour >= 11 && hour < 16) return 'Afternoon Ride';
  if (hour >= 16 && hour < 20) return 'Evening Ride';
  return 'Night Ride';
}

/** Owns the lifecycle of one ride at a time and persists samples while it is in progress. */
export class RideRecorder {
  private readonly flushEverySamples: number;
  private readonly flushIntervalMs: number;
  private readonly onFlushError: (error: unknown) => void;

  private state: RideRecorderState = 'idle';
  private pauseReason: PauseReason = null;
  private hasMovedOnce = false;
  private stationarySinceMs: number | null = null;
  private movingTicks = 0;
  private autoPause = {
    enabled: DEFAULT_APP_SETTINGS.autoPauseEnabled,
    speedKmh: DEFAULT_APP_SETTINGS.autoPauseSpeedKmh,
    delaySec: DEFAULT_APP_SETTINGS.autoPauseDelaySec,
  };
  private riderWeightKg = DEFAULT_APP_SETTINGS.riderWeightKg;
  private starting = false;
  private stopping: Promise<RideDetail | null> | null = null;
  private ride: RideSummary | null = null;
  private engine: SensorFusionEngine | null = null;
  private samples: TelemetrySample[] = [];
  private pending: TelemetrySample[] = [];
  private lastFlushMs = 0;
  private flushing: Promise<void> | null = null;
  private statsCache: { sampleCount: number; stats: RideStats } | null = null;

  constructor(
    private readonly store: RideStore,
    options: RideRecorderOptions = {}
  ) {
    this.flushEverySamples = Math.max(1, options.flushEverySamples ?? 5);
    this.flushIntervalMs = options.flushIntervalMs ?? 5000;
    this.onFlushError =
      options.onFlushError ??
      ((error) => console.warn('[RideRecorder] Could not save samples, will retry', error));
  }

  /** Creates the ride in the store and starts recording. Resolves to the new ride's id. */
  async startRide(options: StartRideOptions = {}): Promise<string> {
    if (this.state !== 'idle' || this.starting) {
      throw new Error('A ride is already in progress');
    }
    this.starting = true;
    try {
      const startedAt = options.nowMs ?? Date.now();
      const bike = options.bikeProfile ?? SCRAMBLER_400X_PROFILE;
      const ride: RideSummary = {
        id: options.rideId ?? createRideId(startedAt),
        title: options.title?.trim() || defaultRideTitle(startedAt),
        notes: options.notes ?? '',
        startedAt,
        endedAt: null,
        bikeId: bike.id,
        bikeName: bike.name,
        isDemo: options.isDemo ?? false,
        isSample: false,
        stats: createEmptyRideStats(),
        routePreview: [],
      };
      await this.store.createRide(ride);

      this.ride = ride;
      this.riderWeightKg = options.riderWeightKg ?? DEFAULT_APP_SETTINGS.riderWeightKg;
      this.engine = new SensorFusionEngine(bike, ride.id, options.calibration);
      this.pauseReason = null;
      this.hasMovedOnce = false;
      this.setAutoPauseConfig({
        enabled: options.autoPauseEnabled ?? DEFAULT_APP_SETTINGS.autoPauseEnabled,
        speedKmh: options.autoPauseSpeedKmh ?? DEFAULT_APP_SETTINGS.autoPauseSpeedKmh,
        delaySec: options.autoPauseDelaySec ?? DEFAULT_APP_SETTINGS.autoPauseDelaySec,
      });
      this.engine.start(ride.id, startedAt);
      this.samples = [];
      this.pending = [];
      this.statsCache = null;
      this.lastFlushMs = startedAt;
      this.state = 'recording';
      return ride.id;
    } finally {
      this.starting = false;
    }
  }

  setCalibration(calibration: CalibrationOffsets): void {
    this.engine?.setCalibration(calibration);
    this.stationarySinceMs = null;
    this.movingTicks = 0;
  }

  setAutoPauseConfig(config: { enabled: boolean; speedKmh: number; delaySec: number }): void {
    this.autoPause = { ...config };
    this.stationarySinceMs = null;
    this.movingTicks = 0;
    if (!config.enabled && this.pauseReason === 'auto') this.resumeRide();
  }

  getPauseReason(): PauseReason {
    return this.pauseReason;
  }

  /** Feed fast polls between recording ticks, excluding all paused movement. */
  updateObd(obd: ObdSnapshot | null): void {
    if (this.state === 'recording') this.engine?.updateObd(obd);
  }

  private pause(reason: 'auto' | 'manual', nowMs: number): void {
    if (this.state === 'recording') this.engine?.pause(nowMs);
    this.pauseReason = reason;
    this.state = 'paused';
    this.stationarySinceMs = null;
    this.movingTicks = 0;
  }

  async pauseRide(nowMs: number = Date.now()): Promise<void> {
    if (this.state === 'idle' || this.stopping) return;
    this.pause('manual', nowMs);
    await this.flushInBackground(nowMs);
  }

  resumeRide(nowMs: number = Date.now()): void {
    if (this.state !== 'paused' || this.stopping) return;
    this.engine?.resume(nowMs);
    this.movingTicks = 0;
    this.pauseReason = null;
    this.state = 'recording';
  }

  /** Coalesce taps within a tick. Count only samples actually recorded. */
  markHighlight(): void {
    if (this.state !== 'idle' && !this.stopping) this.engine?.markNextSampleHighlight();
  }

  /** Fuses and stores one sample. Returns null (and records nothing) unless recording. */
  recordTick(
    obd: ObdSnapshot | null,
    gps: GpsSample | null,
    imu: ImuSample | null,
    nowMs: number = Date.now(),
    heartRateBpm?: number | null,
    heartRateTimestampMs = nowMs
  ): TelemetrySample | null {
    if (this.state === 'idle' || this.pauseReason === 'manual' || this.stopping || !this.engine) return null;

    this.engine.updateObd(obd);
    this.engine.updateGps(gps);
    this.engine.updateImu(imu);
    if (heartRateBpm !== undefined) this.engine.updateHeartRate(heartRateBpm, heartRateTimestampMs);
    const { enabled, speedKmh, delaySec } = this.autoPause;
    const resumeSpeed = Math.max(5, speedKmh + 2);
    const measuredSpeed = this.engine.currentMeasuredSpeedKmh(nowMs);
    if (this.pauseReason === 'auto') {
      this.movingTicks =
        measuredSpeed !== null && measuredSpeed >= resumeSpeed ? this.movingTicks + 1 : 0;
      if (this.movingTicks < 2) return null;
      this.resumeRide(nowMs);
    }

    const sample = this.engine.tick(nowMs);
    this.samples.push(sample);
    this.pending.push(sample);

    if (measuredSpeed !== null && sample.speedKmh >= resumeSpeed) this.hasMovedOnce = true;
    if (enabled && this.hasMovedOnce && measuredSpeed !== null && sample.speedKmh < speedKmh) {
      this.stationarySinceMs ??= nowMs;
      if (nowMs - this.stationarySinceMs >= delaySec * 1000) this.pause('auto', nowMs);
    } else {
      this.stationarySinceMs = null;
    }

    const sinceFlush = nowMs - this.lastFlushMs;
    if (
      this.state === 'paused' ||
      this.pending.length >= this.flushEverySamples ||
      sinceFlush >= this.flushIntervalMs ||
      sinceFlush < 0
    ) {
      void this.flushInBackground(nowMs);
    }
    return sample;
  }

  /**
   * Saves everything outstanding and finalizes the ride. If the store fails, this rejects and the
   * ride stays paused with its data in memory, so calling it again retries.
   */
  stopRide(titleOverride?: string, nowMs: number = Date.now()): Promise<RideDetail | null> {
    if (this.stopping) return this.stopping;
    if (this.state === 'idle') return Promise.resolve(null);
    this.stopping = this.finishRide(titleOverride, nowMs).finally(() => {
      this.stopping = null;
    });
    return this.stopping;
  }

  getState(): RideRecorderState {
    return this.state;
  }

  getCurrentRideId(): string | null {
    return this.ride?.id ?? null;
  }

  /** Snapshot copy of the samples recorded so far. */
  getSamples(): TelemetrySample[] {
    return [...this.samples];
  }

  getLiveStats(): RideStats {
    if (this.statsCache?.sampleCount !== this.samples.length) {
      this.statsCache = {
        sampleCount: this.samples.length,
        stats: computeRideStats(this.samples, this.riderWeightKg),
      };
    }
    return this.statsCache.stats;
  }

  private async finishRide(
    titleOverride: string | undefined,
    nowMs: number
  ): Promise<RideDetail | null> {
    const ride = this.ride;
    if (!ride) return null;
    this.pause('manual', nowMs);

    await this.flush();

    const samples = this.samples;
    const stats = computeRideStats(samples, this.riderWeightKg);
    const routePreview = buildRoutePreview(samples);
    const title = titleOverride?.trim() || ride.title;
    await this.store.finalizeRide(ride.id, nowMs, stats, routePreview, title);

    this.state = 'idle';
    this.pauseReason = null;
    this.ride = null;
    this.engine = null;
    this.samples = [];
    this.pending = [];
    this.statsCache = null;
    return { ...ride, title, endedAt: nowMs, stats, routePreview, samples };
  }

  private async flushInBackground(nowMs: number): Promise<void> {
    this.lastFlushMs = nowMs;
    try {
      await this.flush();
    } catch (error) {
      this.onFlushError(error);
    }
  }

  /** Writes all queued samples in order. Overlapping calls never write a sample twice. */
  private async flush(): Promise<void> {
    while (this.flushing) {
      // A failure is reported to whoever started that flush; this caller retries below.
      await this.flushing.catch(() => undefined);
    }
    if (this.pending.length === 0) return;
    this.flushing = this.drainPending();
    try {
      await this.flushing;
    } finally {
      this.flushing = null;
    }
  }

  private async drainPending(): Promise<void> {
    while (this.pending.length > 0) {
      const batch = this.pending.slice(0, MAX_WRITE_BATCH);
      await this.store.appendSamples(batch);
      this.pending.splice(0, batch.length);
    }
  }
}
