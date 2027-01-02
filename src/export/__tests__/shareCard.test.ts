import { generateSampleNandiHillsRide } from '@/storage/sampleRideSeeder';
import { computeRideStats } from '@/telemetry/rideStats';
import type { RideDetail, TelemetrySample } from '@/types';
import {
  buildNormalizedRoute,
  buildProfileBars,
  buildShareCaption,
  buildShareCardSpec,
  PROFILE_BAR_COUNT,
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
    // Heatmap gracefully falls back to emerald when speed is unmeasured
    expect(spec.routePoints.every((p) => p.color === '#34D399')).toBe(true);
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

  it('places every route point on the real map and frames them all', () => {
    const { routePoints, mapBounds } = buildShareCardSpec(sampleRide, DEFAULT_OPTS);
    expect(mapBounds).not.toBeNull();
    for (const { lat, lon } of routePoints) {
      expect(lat).toBeGreaterThanOrEqual(mapBounds!.minLat);
      expect(lat).toBeLessThanOrEqual(mapBounds!.maxLat);
      expect(lon).toBeGreaterThanOrEqual(mapBounds!.minLon);
      expect(lon).toBeLessThanOrEqual(mapBounds!.maxLon);
    }
    const first = sampleRide.samples.find((s) => s.latitude !== null)!;
    expect(routePoints[0].lat).toBeCloseTo(first.latitude!, 4);
    expect(routePoints[0].lon).toBeCloseTo(first.longitude!, 4);
    expect(buildShareCardSpec({ ...sampleRide, samples: [] }, DEFAULT_OPTS).mapBounds).toBeNull();
  });

  it('draws 42 pace bars, and elevation instead once top speed is hidden', () => {
    const pace = buildShareCardSpec(sampleRide, DEFAULT_OPTS);
    expect(pace.profileBars).toHaveLength(PROFILE_BAR_COUNT);
    expect(PROFILE_BAR_COUNT).toBe(42);
    expect(pace.profileLabel).toBe('PACE PROFILE');
    expect(Math.max(...pace.profileBars!.map((b) => b.norm))).toBe(1);
    for (const { norm, color } of pace.profileBars!) {
      expect(norm).toBeGreaterThanOrEqual(0);
      expect(norm).toBeLessThanOrEqual(1);
      expect(color).toMatch(/^#[0-9a-f]{6}$/i);
    }

    const hidden = buildShareCardSpec(sampleRide, { ...DEFAULT_OPTS, hideTopSpeed: true });
    expect(hidden.profileBars).toHaveLength(42);
    expect(hidden.profileLabel).toBe('ELEVATION PROFILE');
    expect(hidden.profileBars!.map((b) => b.norm)).not.toEqual(pace.profileBars!.map((b) => b.norm));
  });

  it('gives each bar an equal share of the distance, not of the time', () => {
    const at = (distanceKm: number, speedKmh: number, i: number): TelemetrySample => ({
      ...sampleRide.samples[0], distanceKm, speedKmh, obdSpeedKmh: speedKmh, elapsedMs: i * 1000,
    });
    // Nine samples crawling through the first kilometre, one at speed in the second.
    const samples = [...Array.from({ length: 9 }, (_, i) => at(i / 9, 20, i)), at(2, 80, 9)];
    const { bars } = buildProfileBars(samples, 'heatmap', true, 2);
    expect(bars.map((b) => b.norm)).toEqual([0.25, 1]);
  });

  it('falls back to elevation without bike speed, and to no strip without either', () => {
    expect(buildShareCardSpec(makeRouteOnlyRide(), DEFAULT_OPTS).profileLabel).toBe('ELEVATION PROFILE');
    const bare = sampleRide.samples.map((s) => ({ ...s, altitudeM: null }));
    expect(buildProfileBars(bare, 'heatmap', false)).toEqual({ bars: [] });
  });

  it('keeps the bars in the chosen route colour', () => {
    const colors = (routeColorMode: ShareCardOptions['routeColorMode']) => new Set(
      buildShareCardSpec(sampleRide, { ...DEFAULT_OPTS, routeColorMode }).profileBars!.map((b) => b.color));
    expect([...colors('cyan')]).toEqual(['#34D399']);
    expect([...colors('white')]).toEqual(['#F8FAFC']);
    expect(colors('heatmap').size).toBeGreaterThan(3);
  });
});
