import type { RideDetail, TelemetrySample } from '@/types';
import { GRAVITY_MS2, SCRAMBLER_400X_PROFILE } from '@/config/bikeProfile';
import { SimulatedWatch } from '@/obd/simulator';
import { expectedRpmForGear } from '@/telemetry/gearEstimator';
import { computeBearingDeg, haversineDistanceKm } from '@/telemetry/kinematics';
import { buildRoutePreview, computeRideStats } from '@/telemetry/rideStats';
import { RideRepository, rideRepository } from './rideRepository';

export const SAMPLE_RIDE_ID = 'sample-nandi-hills-dawn';

/** 16 Nov 2025, 06:05 IST. Fixed so the sample is identical on every install. */
const SAMPLE_STARTED_AT = Date.UTC(2025, 10, 16, 0, 35, 0);

// ---------------------------------------------------------------------------
// Route. Metres east / north of the origin. The area, elevations and character match the
// Nandi Hills climb; the line itself is illustrative, not a survey of the actual road.
// ---------------------------------------------------------------------------

const ORIGIN = { lat: 13.35, lng: 77.67 };
const M_PER_DEG_LAT = 110_640;
const M_PER_DEG_LNG = 111_320 * Math.cos((13.365 * Math.PI) / 180);

const WAYPOINTS: ReadonlyArray<readonly [number, number]> = [
  // Valley approach, heading west
  [3720, 210], [3400, 240], [2900, 150], [2250, 320], [1600, 190], [950, 310], [430, 300],
  // Foothill sweepers
  [190, 640], [420, 1080], [1000, 1010], [1600, 1210], [2200, 1050], [2800, 1250], [3400, 1090],
  [3900, 1260], [4130, 1700], [3920, 2180], [4060, 2700], [3720, 3090], [3200, 2920], [2700, 3090],
  [2250, 2900], [1850, 3080],
  // Ghat hairpins up to the summit car park
  [1450, 3130], [1000, 3080], [760, 3110], [715, 3085], [760, 3055], [1050, 3010], [1450, 3040],
  [1640, 3000], [1675, 2970], [1640, 2940], [1400, 2940], [1160, 2890], [980, 2905], [945, 2875],
  [980, 2845], [1200, 2820], [1400, 2790], [1435, 2760], [1400, 2735], [1200, 2720], [1110, 2650],
  [1190, 2560], [1370, 2430], [1462, 2247],
];

const GRID_M = 2;
const SUMMIT_ALTITUDE_M = 1440;
const BASE_ALTITUDE_M = 920;

interface RoutePoint {
  x: number;
  y: number;
  /** Signed curvature in 1/m; positive bends right. */
  curvature: number;
}

/** Centripetal Catmull-Rom through the waypoints, resampled to an even GRID_M spacing. */
function buildRoute(): RoutePoint[] {
  const dense: Array<[number, number]> = [];
  const last = WAYPOINTS.length - 1;
  const mirror = (a: readonly [number, number], b: readonly [number, number]) =>
    [2 * a[0] - b[0], 2 * a[1] - b[1]] as const;
  for (let i = 0; i < last; i++) {
    const p1 = WAYPOINTS[i];
    const p2 = WAYPOINTS[i + 1];
    const p0 = WAYPOINTS[i - 1] ?? mirror(p1, p2);
    const p3 = WAYPOINTS[i + 2] ?? mirror(p2, p1);
    const knot = (a: readonly [number, number], b: readonly [number, number]) =>
      Math.sqrt(Math.hypot(b[0] - a[0], b[1] - a[1]));
    const t1 = knot(p0, p1);
    const t2 = t1 + knot(p1, p2);
    const t3 = t2 + knot(p2, p3);
    const steps = Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]));
    for (let s = 0; s < steps; s++) {
      const t = t1 + ((t2 - t1) * s) / steps;
      const axis = (k: 0 | 1): number => {
        const a1 = ((t1 - t) * p0[k] + t * p1[k]) / t1;
        const a2 = ((t2 - t) * p1[k] + (t - t1) * p2[k]) / (t2 - t1);
        const a3 = ((t3 - t) * p2[k] + (t - t2) * p3[k]) / (t3 - t2);
        const b1 = ((t2 - t) * a1 + t * a2) / t2;
        const b2 = ((t3 - t) * a2 + (t - t1) * a3) / (t3 - t1);
        return ((t2 - t) * b1 + (t - t1) * b2) / (t2 - t1);
      };
      dense.push([axis(0), axis(1)]);
    }
  }
  dense.push([WAYPOINTS[last][0], WAYPOINTS[last][1]]);

  const line: Array<[number, number]> = [dense[0]];
  let travelled = 0;
  for (let i = 1; i < dense.length; i++) {
    const [ax, ay] = dense[i - 1];
    const [bx, by] = dense[i];
    const length = Math.hypot(bx - ax, by - ay);
    while (travelled + length >= line.length * GRID_M) {
      const f = (line.length * GRID_M - travelled) / length;
      line.push([ax + (bx - ax) * f, ay + (by - ay) * f]);
    }
    travelled += length;
  }

  // Heading change over +/-8 m, i.e. the smooth line a rider takes rather than every kink.
  const reach = 4;
  return line.map(([x, y], i) => {
    const a = line[Math.max(0, i - reach)];
    const b = line[Math.min(line.length - 1, i + reach)];
    const into = Math.atan2(x - a[0], y - a[1]);
    const out = Math.atan2(b[0] - x, b[1] - y);
    const isEnd = i < reach || i >= line.length - reach;
    const turn = Math.atan2(Math.sin(out - into), Math.cos(out - into));
    return { x, y, curvature: isEnd ? 0 : turn / (reach * GRID_M) };
  });
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Gentle through the valley, then a steady climb with one short dip before the ghat section. */
function altitudeAt(progress: number): number {
  const climb = 0.1 * smoothstep(0, 0.3, progress) + 0.9 * smoothstep(0.22, 1.02, progress);
  const total = 0.1 + 0.9 * smoothstep(0.22, 1.02, 1);
  const dip = 14 * Math.exp(-(((progress - 0.33) / 0.018) ** 2));
  return BASE_ALTITUDE_M + ((SUMMIT_ALTITUDE_M - BASE_ALTITUDE_M) * climb) / total - dip;
}

// ---------------------------------------------------------------------------
// Riding model
// ---------------------------------------------------------------------------

const TOP_SPEED_MS = 118 / 3.6;
const MIN_CORNER_SPEED_MS = 23 / 3.6;
/** Lateral grip used in the tightest bends, equal to a 34 degree lean. */
const MAX_LATERAL_MS2 = GRAVITY_MS2 * Math.tan((33.6 * Math.PI) / 180);

/** Halts along the way, as metres from the start: a junction, then a chai-stall viewpoint. */
const STOPS = [
  { atM: 700, dwellSec: 9 },
  { atM: 7300, dwellSec: 14 },
];
const START_IDLE_SEC = 6;
const END_IDLE_SEC = 5;

/** Full-throttle acceleration at the rear wheel for the 400X with a rider aboard. */
function fullThrottleAccel(v: number): number {
  return Math.min(5.3, 64 / Math.max(v, 0.1));
}

/** Rider's pace by section: how fast, and how hard on the throttle and brakes. */
function ridingStyle(distanceM: number): { cruise: number; drive: number; brake: number } {
  // Nobody holds a constant speed on a road like this; let the pace ebb and flow.
  const flow = 1 + 0.12 * Math.sin(distanceM / 145) + 0.08 * Math.sin(distanceM / 57 + 1);
  if (distanceM < 700) return { cruise: (52 * flow) / 3.6, drive: 0.4, brake: 2.4 };
  if (distanceM < 1250) return { cruise: TOP_SPEED_MS, drive: 1, brake: 4.2 };
  if (distanceM < 7300) return { cruise: (74 * flow) / 3.6, drive: 0.6, brake: 3.6 };
  if (distanceM < 8300) return { cruise: 108 / 3.6, drive: 0.95, brake: 5.2 };
  return { cruise: (70 * flow) / 3.6, drive: 0.85, brake: 6.4 };
}

interface Motion {
  /** Metres along the route, m/s and m/s^2 at a given time in seconds. */
  at(timeSec: number): { distanceM: number; speed: number; accel: number };
  totalSec: number;
}

/** Speed limited by bends, engine and brakes, integrated into motion over time. */
function simulateMotion(route: RoutePoint[]): Motion {
  const speed = route.map(({ curvature }, i) => {
    const corner = Math.sqrt(MAX_LATERAL_MS2 / Math.max(Math.abs(curvature), 1e-6));
    return Math.min(ridingStyle(i * GRID_M).cruise, Math.max(corner, MIN_CORNER_SPEED_MS));
  });
  const stopAt = new Map(STOPS.map(({ atM, dwellSec }) => [Math.round(atM / GRID_M), dwellSec]));
  speed[0] = 0;
  speed[speed.length - 1] = 0;
  for (const index of stopAt.keys()) speed[index] = 0;

  for (let i = 1; i < speed.length; i++) {
    const v = speed[i - 1];
    const a = fullThrottleAccel(v) * ridingStyle(i * GRID_M).drive;
    speed[i] = Math.min(speed[i], Math.sqrt(v * v + 2 * a * GRID_M));
  }
  for (let i = speed.length - 2; i >= 0; i--) {
    const v = speed[i + 1];
    speed[i] = Math.min(speed[i], Math.sqrt(v * v + 2 * ridingStyle(i * GRID_M).brake * GRID_M));
  }

  // arrive/depart differ only where the bike stands still.
  const arrive: number[] = [0];
  const depart: number[] = [START_IDLE_SEC];
  for (let i = 1; i < speed.length; i++) {
    arrive[i] = depart[i - 1] + (2 * GRID_M) / (speed[i - 1] + speed[i]);
    depart[i] = arrive[i] + (stopAt.get(i) ?? 0);
  }

  let cursor = 0;
  return {
    totalSec: arrive[arrive.length - 1] + END_IDLE_SEC,
    at(timeSec) {
      while (cursor > 0 && arrive[cursor] > timeSec) cursor--;
      while (cursor + 1 < arrive.length && arrive[cursor + 1] <= timeSec) cursor++;
      const next = cursor + 1;
      if (timeSec <= depart[cursor] || next >= speed.length) {
        return { distanceM: cursor * GRID_M, speed: speed[cursor], accel: 0 };
      }
      const t = timeSec - depart[cursor];
      const accel = (speed[next] - speed[cursor]) / (arrive[next] - depart[cursor]);
      return {
        distanceM: cursor * GRID_M + speed[cursor] * t + (accel * t * t) / 2,
        speed: speed[cursor] + accel * t,
        accel,
      };
    },
  };
}

/** Deterministic noise in -1..1 (mulberry32). */
function createNoise(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  };
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  // Adding 0 turns -0 into 0, which would otherwise be displayed as "-0".
  return Math.round(value * factor) / factor + 0;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Gear a rider would choose: revs it out when driving hard, short-shifts when cruising. */
function chooseGear(current: number, speedKmh: number, demand: number): number {
  const profile = SCRAMBLER_400X_PROFILE;
  if (speedKmh < 3) return 0;
  const upshiftRpm = 5200 + (profile.shiftLightRpm - 5200) * clamp(demand, 0, 1);
  const downshiftRpm = 3000 + 900 * clamp(demand, 0, 1);
  let gear = Math.max(1, current);
  while (
    gear < profile.gearRatios.length &&
    expectedRpmForGear(speedKmh, gear, profile) > upshiftRpm
  ) {
    gear++;
  }
  while (gear > 1 && expectedRpmForGear(speedKmh, gear, profile) < downshiftRpm) gear--;
  return gear;
}

function buildSamples(): TelemetrySample[] {
  const profile = SCRAMBLER_400X_PROFILE;
  const route = buildRoute();
  const routeLengthM = (route.length - 1) * GRID_M;
  const motion = simulateMotion(route);
  const noise = createNoise(400);
  const samples: TelemetrySample[] = [];

  const pointAt = (distanceM: number) => {
    const position = clamp(distanceM / GRID_M, 0, route.length - 1);
    const i = Math.min(Math.floor(position), route.length - 2);
    const f = position - i;
    const lerp = (a: number, b: number) => a + (b - a) * f;
    return {
      latitude: ORIGIN.lat + lerp(route[i].y, route[i + 1].y) / M_PER_DEG_LAT,
      longitude: ORIGIN.lng + lerp(route[i].x, route[i + 1].x) / M_PER_DEG_LNG,
      curvature: lerp(route[i].curvature, route[i + 1].curvature),
    };
  };

  let gear = 0;
  let distanceKm = 0;
  const watch = new SimulatedWatch();
  let heat = 0;
  let oilHeat = 0;
  let fuelUsedL = 0;
  let previousFix: { latitude: number; longitude: number } | null = null;

  const count = Math.ceil(motion.totalSec) + 1;
  for (let sec = 0; sec < count; sec++) {
    const { distanceM, speed } = motion.at(sec);
    // Average over the surrounding second, which is what the live estimator resolves.
    const before = motion.at(Math.max(0, sec - 0.5)).speed;
    const after = motion.at(sec + 0.5).speed;
    const accelMs2 = after - before;
    const speedKmh = speed * 3.6;
    const moving = speedKmh >= 3;

    const point = pointAt(distanceM);
    const ahead = pointAt(distanceM + 4);
    const behind = pointAt(distanceM - 4);
    const progress = distanceM / routeLengthM;
    const altitude = altitudeAt(progress);
    const grade =
      (altitudeAt(Math.min(1, progress + 0.002)) - altitudeAt(Math.max(0, progress - 0.002))) /
      (routeLengthM * 0.004);

    // Engine: force needed for acceleration, gradient and drag relative to what is available.
    const required = accelMs2 + GRAVITY_MS2 * grade + 0.12 + 0.0011 * speed * speed;
    const demand = clamp(required / (fullThrottleAccel(speed) + 0.6), 0, 1);
    gear = chooseGear(gear, speedKmh, demand);
    const engaged = gear > 0 ? expectedRpmForGear(speedKmh, gear, profile) : 0;
    const slipping = 1900 + 2400 * demand;
    const rpm = moving ? Math.max(engaged, slipping * (gear === 1 ? 1 : 0)) : profile.idleRpm;
    const throttlePct = moving ? 100 * demand ** 0.85 : 0;
    const overrun = moving && required < -0.3;
    const loadPct = moving ? (overrun ? 11 : 20 + 72 * demand) : 24;

    // Thermals approach a load-dependent operating point.
    heat += (1 - heat) / 150;
    oilHeat += (1 - oilHeat) / 280;
    const coolantTempC = 27 + 58 * heat + 9 * smoothstep(0.45, 0.95, progress) + 1.4 * noise();
    const oilTempC = 25 + 68 * oilHeat + 9 * smoothstep(0.5, 1, progress) + 0.4 * noise();
    const ambientTempC = 19.5 - 3.4 * ((altitude - BASE_ALTITUDE_M) / 520);
    const barometricKpa = 101.325 * (1 - 2.25577e-5 * altitude) ** 5.25588;
    const mapKpa = overrun ? 27 + noise() : 34 + (barometricKpa - 38) * demand + noise();
    const fuelRateLph = overrun ? 0.05 : 0.45 + (rpm / profile.redlineRpm) * (loadPct / 100) * 10.5;
    fuelUsedL += fuelRateLph / 3600;
    const lambda = overrun ? 1.32 : demand > 0.85 ? 0.89 + 0.01 * noise() : 1 + 0.02 * noise();

    if (previousFix) {
      distanceKm += haversineDistanceKm(
        previousFix.latitude,
        previousFix.longitude,
        point.latitude,
        point.longitude
      );
    }
    previousFix = point;

    // The chai stop adds five minutes of wall time without stretching the active timeline.
    const segmentIndex = distanceM >= STOPS[1].atM ? 1 : 0;
    const timestamp = SAMPLE_STARTED_AT + sec * 1000 + segmentIndex * 300_000;
    const { bpm, rrIntervalsMs } = watch.read(timestamp, speedKmh, rpm, throttlePct);
    const previous = samples[samples.length - 1];
    const acceleration = previous && previous.segmentIndex === segmentIndex
      ? (Math.round(speedKmh) - previous.speedKmh) / 3.6 : 0;
    samples.push({
      rideId: SAMPLE_RIDE_ID,
      timestamp,
      segmentIndex,
      elapsedMs: sec * 1000,
      latitude: round(point.latitude, 7),
      longitude: round(point.longitude, 7),
      altitudeM: round(altitude + 0.4 * noise(), 1),
      gpsAccuracyM: round(3.8 + 0.9 * noise(), 1),
      headingDeg: round(
        computeBearingDeg(behind.latitude, behind.longitude, ahead.latitude, ahead.longitude),
        1
      ),
      speedKmh: Math.round(speedKmh),
      obdSpeedKmh: Math.round(speedKmh),
      gpsSpeedKmh: round(moving ? Math.max(0, speedKmh + 0.7 * noise()) : 0, 1),
      rpm: Math.round(rpm + (moving ? 25 : 40) * noise()),
      gear: null,
      throttlePct: round(throttlePct, 1),
      engineLoadPct: round(loadPct + 1.5 * noise(), 1),
      coolantTempC: Math.round(coolantTempC),
      intakeTempC: Math.round(ambientTempC + (moving ? 6 : 13)),
      oilTempC: round(oilTempC, 1),
      batteryVoltage: round((moving ? 14.15 : 13.75) + 0.08 * noise(), 2),
      mapKpa: Math.round(mapKpa),
      timingAdvanceDeg: round(
        moving ? clamp(14 + (rpm / profile.redlineRpm) * 24 - 9 * demand, 8, 38) : 10 + noise(),
        1
      ),
      fuelLevelPct: round(78 - (fuelUsedL / profile.fuelTankLiters) * 100, 1),
      fuelRateLph: round(fuelRateLph, 2),
      accelMs2: acceleration,
      accelG: acceleration / GRAVITY_MS2,
      lateralG: 0,
      leanAngleDeg: 0,
      distanceKm: round(distanceKm, 4),
      heartRateBpm: bpm,
      rrIntervalsMs,
      hrvRrMs: rrIntervalsMs[rrIntervalsMs.length - 1] ?? null,
      ...([0.12, 0.58, 0.86].some(f => sec === Math.floor(count * f)) ? { isHighlight: true } : {}),
      extraPids: {
        STFT: round(2.4 * noise(), 1),
        LTFT: round(1.6 + 0.3 * noise(), 1),
        Lambda: round(lambda, 3),
        'O2 Voltage': round(overrun ? 0.08 : demand > 0.85 ? 0.84 : 0.45 + 0.32 * noise(), 2),
        MAF: round((fuelRateLph * 745 * 14.7 * lambda) / 3600, 2),
        Baro: Math.round(barometricKpa),
        'Run Time': 35 + sec,
        'Ambient Temp': Math.round(ambientTempC),
        'Catalyst Temp': Math.round(340 + 290 * heat + 90 * demand),
      },
    });
  }
  return samples;
}

/** A ready-made ride so the map, charts and stats have something to show on first launch. */
export function generateSampleNandiHillsRide(): RideDetail {
  const samples = buildSamples();
  const restart = samples.find(sample => sample.segmentIndex === 1)!;
  const pauseEvents = [{
    reason: 'auto' as const, startedAt: restart.timestamp - 300_000,
    elapsedMs: restart.elapsedMs, resumedAt: restart.timestamp,
  }];
  return {
    id: SAMPLE_RIDE_ID,
    title: 'Nandi Hills Dawn Run',
    notes:
      'Sample ride with simulated data: a cool-morning climb with a couple of standing starts, sweepers and the summit hairpins.',
    startedAt: SAMPLE_STARTED_AT,
    endedAt: samples[samples.length - 1].timestamp,
    bikeId: SCRAMBLER_400X_PROFILE.id,
    bikeName: SCRAMBLER_400X_PROFILE.name,
    isDemo: true,
    isSample: true,
    stats: computeRideStats(samples, { pauseEvents }),
    routePreview: buildRoutePreview(samples),
    samples,
  };
}

const seedsInProgress = new WeakMap<RideRepository, Promise<boolean>>();

async function seed(repo: RideRepository): Promise<boolean> {
  if (await repo.hasSeededSampleRide()) return false;
  if ((await repo.listRides()).length > 0) return false;

  const { samples, ...summary } = generateSampleNandiHillsRide();
  try {
    await repo.createRide(summary);
    await repo.appendSamples(samples);
    await repo.markSampleRideSeeded();
  } catch (error) {
    // Leave nothing half-written, so the next launch can try again.
    await repo.deleteRide(summary.id).catch(() => undefined);
    throw error;
  }
  return true;
}

/**
 * Adds the sample ride on first launch. Does nothing once any ride exists, or if the sample was
 * added before (deleting it is final). Concurrent calls share one attempt.
 *
 * @returns whether the sample was added
 */
export function seedSampleRideIfEmpty(repo: RideRepository = rideRepository): Promise<boolean> {
  const running = seedsInProgress.get(repo);
  if (running) return running;
  const attempt = seed(repo).finally(() => seedsInProgress.delete(repo));
  seedsInProgress.set(repo, attempt);
  return attempt;
}
