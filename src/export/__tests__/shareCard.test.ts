import { generateSampleNandiHillsRide } from '@/storage/sampleRideSeeder';
import { computeRideStats } from '@/telemetry/rideStats';
import type { RideDetail, TelemetrySample } from '@/types';
import {
  buildNormalizedRoute,
  buildShareCaption,
  buildShareCardSpec,
  type ShareCardOptions,
} from '../shareCard';

const sampleRide = generateSampleNandiHillsRide();

const DEFAULT_OPTS: ShareCardOptions = {
  format: 'story_9_16',
  style: 'obsidian',
  routeColorMode: 'heatmap',
  units: 'metric',
  hideTopSpeed: false,
  showHeartRate: true,
  showDynamics: true,
};

function makeRouteOnlyRide(): RideDetail {
  const samples: TelemetrySample[] = sampleRide.samples.slice(0, 30).map((s) => ({
    ...s,
    obdSpeedKmh: null,
    speedKmh: 0,
    rpm: 3800,
    accelMs2: 0,
    accelG: 0,
    heartRateBpm: null,
    hrvRrMs: null,
    rrIntervalsMs: undefined,
  }));
  return {
    ...sampleRide,
    id: 'route-only-1',
    title: 'Morning Coffee Loop',
    isSample: false,
    isDemo: false,
    samples,
    stats: computeRideStats(samples),
  };
}

describe('shareCard', () => {
  it('builds a 1080x1920 9:16 vertical card with direct-only OBD + Watch metrics and normalized route', () => {
    const spec = buildShareCardSpec(sampleRide, DEFAULT_OPTS);
    expect(spec.width).toBe(1080);
    expect(spec.height).toBe(1920);
    expect(spec.title).toBe(sampleRide.title);
    expect(spec.bikeLabel).toBe(sampleRide.bikeName);
    expect(spec.isSimulated).toBe(true);
    expect(spec.routePoints.length).toBeGreaterThan(20);
    expect(spec.routePoints.length).toBeLessThanOrEqual(250);
    for (const p of spec.routePoints) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(1);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(1);
    }
    // Preserves segment breaks and highlights from sample ride
    expect(spec.routePoints.some((p) => p.segment === 1)).toBe(true);
    expect(spec.routePoints.some((p) => p.highlight)).toBe(true);

    const keys = spec.stats.map((s) => s.key);
    expect(keys).toEqual(['distance', 'duration', 'topSpeed', 'avgSpeed']);
    expect(spec.secondaryPills.map((p) => p.key)).toContain('accel');
    expect(spec.secondaryPills.map((p) => p.key)).toContain('brake');
    expect(spec.secondaryPills.map((p) => p.key)).toContain('hr');
  });

  it('builds a 1200x675 16:9 widescreen card and respects hideTopSpeed privacy toggle', () => {
    const spec = buildShareCardSpec(sampleRide, {
      ...DEFAULT_OPTS,
      format: 'wide_16_9',
      hideTopSpeed: true,
    });
    expect(spec.width).toBe(1200);
    expect(spec.height).toBe(675);
    expect(spec.stats.some((s) => s.key === 'topSpeed')).toBe(false);
    expect(spec.stats.some((s) => s.key === 'avgSpeed')).toBe(true);
    expect(spec.caption).not.toContain('top');
    expect(spec.caption).toContain('avg');
    expect(spec.caption).toContain('#DiceyWheels');
  });

  it('omits OBD speed and acceleration stats on rides without 010D speed measurements', () => {
    const routeOnly = makeRouteOnlyRide();
    expect(routeOnly.stats.hasObdData).toBe(true);
    expect(routeOnly.stats.hasObdSpeed).toBe(false);

    const spec = buildShareCardSpec(routeOnly, DEFAULT_OPTS);
    expect(spec.stats.some((s) => s.key === 'topSpeed')).toBe(false);
    expect(spec.stats.some((s) => s.key === 'avgSpeed')).toBe(false);
    expect(spec.secondaryPills.some((s) => s.key === 'accel' || s.key === 'brake')).toBe(false);
    // Heatmap gracefully falls back to glacial cyan when speed is unmeasured
    expect(spec.routePoints.every((p) => p.color === '#38BDF8')).toBe(true);
    expect(spec.caption).not.toContain('km/h');
  });

  it('converts metrics cleanly for imperial units and hides HR when toggled off', () => {
    const spec = buildShareCardSpec(sampleRide, {
      ...DEFAULT_OPTS,
      units: 'imperial',
      showHeartRate: false,
      showDynamics: false,
    });
    expect(spec.stats.find((s) => s.key === 'distance')?.unit).toBe('mi');
    expect(spec.stats.find((s) => s.key === 'topSpeed')?.unit).toBe('mph');
    expect(spec.secondaryPills.some((p) => p.key === 'hr')).toBe(false);
    expect(spec.secondaryPills.some((p) => p.key === 'accel')).toBe(false);
    expect(buildShareCaption(sampleRide, { units: 'imperial', hideTopSpeed: false, showHeartRate: false }))
      .toContain('mph top');
  });

  it('handles rides without GPS fixes without crashing', () => {
    const noGps: RideDetail = {
      ...sampleRide,
      samples: sampleRide.samples.slice(0, 10).map((s) => ({ ...s, latitude: null, longitude: null })),
    };
    const { points } = buildNormalizedRoute(noGps.samples, 'white', true);
    expect(points).toEqual([]);
    const spec = buildShareCardSpec(noGps, { ...DEFAULT_OPTS, style: 'transparent' });
    expect(spec.routePoints).toEqual([]);
    expect(spec.backgroundPhotoUri).toBeNull();
  });
});
