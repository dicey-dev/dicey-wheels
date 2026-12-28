import type { RideDetail } from '@/types';
import { generateSampleNandiHillsRide } from '@/storage/sampleRideSeeder';
import { exportAndShareRide, exportFileName, generateCsv, generateGpx, generateJson } from '..';

const mockWrite = jest.fn(async (_uri: string, _contents: string) => undefined);
const mockShare = jest.fn(async (_uri: string, _options?: object) => undefined);
const mockIsAvailable = jest.fn(async () => true);

jest.mock('expo-file-system', () => ({
  cacheDirectory: 'file:///cache/',
  writeAsStringAsync: (uri: string, contents: string) => mockWrite(uri, contents),
}));
jest.mock('expo-sharing', () => ({
  isAvailableAsync: () => mockIsAvailable(),
  shareAsync: (uri: string, options?: object) => mockShare(uri, options),
}));

const base = generateSampleNandiHillsRide();

function ride(overrides: Partial<RideDetail> = {}): RideDetail {
  return { ...base, samples: base.samples.slice(0, 5), ...overrides };
}

/** Throws unless every tag is closed in order and no bare markup characters remain in text. */
function assertWellFormed(xml: string): void {
  const stack: string[] = [];
  const body = xml.replace(/^<\?xml [^?]*\?>/, '');
  const leftover = body.replace(
    /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+="[^"<&]*")*)\s*(\/?)>/g,
    (_match, close: string, name: string, _attributes: string, selfClose: string) => {
      if (close) expect(stack.pop()).toBe(name);
      else if (!selfClose) stack.push(name);
      return '';
    }
  );
  expect(stack).toEqual([]);
  expect(leftover).not.toMatch(/[<>]/);
  expect(leftover).not.toMatch(/&(?!(amp|lt|gt|quot|apos);)/);
}

describe('generateGpx', () => {
  it('produces well-formed GPX 1.1 with telemetry extensions', () => {
    const gpx = generateGpx(ride());
    assertWellFormed(gpx);
    expect(gpx).toMatch(/^<\?xml version="1\.0" encoding="UTF-8"\?>\n<gpx version="1\.1"/);
    expect(gpx).toContain('xmlns="http://www.topografix.com/GPX/1/1"');
    expect(gpx.match(/<trkpt /g)).toHaveLength(5);
    expect(gpx).toContain('<time>2025-11-16T00:35:00.000Z</time>');
    for (const tag of ['rpm', 'throttle', 'accel', 'coolant', 'hr']) {
      expect(gpx.match(new RegExp(`<dw:${tag}>-?[\\d.]+</dw:${tag}>`, 'g'))).toHaveLength(5);
    }
  });

  it('splits pauses and exports measured beats, including multiple RR fields per point', () => {
    const gpx = generateGpx(base);
    expect(gpx.match(/<trkseg>/g)).toHaveLength(2);
    expect(gpx.match(/<\/trkseg>/g)).toHaveLength(2);
    expect(gpx.match(/<dw:rr_ms>/g)).toHaveLength(base.samples.flatMap(s => s.rrIntervalsMs).length);
    expect(gpx.match(/<dw:highlight>/g)).toHaveLength(3);
    expect(gpx).not.toMatch(/dw:(gear|lean|calories)/);
    const noBike = { ...base.samples[0], obdSpeedKmh: null, hrvRrMs: null, rrIntervalsMs: [] };
    expect(generateGpx(ride({ samples: [noBike] }))).not.toMatch(/dw:(speed|accel|rr_ms)/);
  });

  it('escapes text and strips characters XML forbids', () => {
    const gpx = generateGpx(ride({ title: `<Tom & "Jo's">\u0007 🏍️`, notes: 'a < b && c\uD800' }));
    assertWellFormed(gpx);
    expect(gpx).toContain('<name>&lt;Tom &amp; &quot;Jo&apos;s&quot;&gt; 🏍️</name>');
    expect(gpx).toContain('<desc>a &lt; b &amp;&amp; c</desc>');
  });

  it('skips samples without a fix and omits missing values', () => {
    const samples = ride().samples;
    samples[0] = { ...samples[0], latitude: null };
    samples[1] = { ...samples[1], rpm: null, altitudeM: null };
    const gpx = generateGpx(ride({ samples }));
    assertWellFormed(gpx);
    expect(gpx.match(/<trkpt /g)).toHaveLength(4);
    expect(gpx.match(/<dw:rpm>/g)).toHaveLength(3);
    expect(gpx.match(/<ele>/g)).toHaveLength(3);
    assertWellFormed(generateGpx(ride({ samples: [] })));
  });
});

describe('generateCsv', () => {
  it('has a column for every sample field plus sorted extra PIDs', () => {
    const lines = generateCsv(ride()).trimEnd().split('\n');
    const header = lines[0].split(',');
    expect(lines).toHaveLength(6);
    const extras = Object.keys(base.samples[0].extraPids ?? {}).sort();
    expect(header).toEqual(expect.arrayContaining([
      'time', 'timestamp', 'elapsed_ms', 'speed_kmh', 'obd_speed_kmh', 'gps_speed_kmh',
      'segment_index', 'heart_rate_bpm', 'hrv_rr_ms', 'rr_intervals_ms', 'is_highlight',
    ]));
    expect(header).not.toContain('gear');
    expect(header).not.toContain('lateral_g');
    expect(header).not.toContain('lean_angle_deg');
    expect(lines[2].split(',')[header.indexOf('rr_intervals_ms')]).toBe(base.samples[1].rrIntervalsMs!.join('|'));
    expect(header.slice(-extras.length)).toEqual(extras);
    for (const line of lines) expect(line.split(',')).toHaveLength(header.length);
    expect(lines[1].split(',')[header.indexOf('rpm')]).toBe(String(base.samples[0].rpm));
  });

  it('escapes delimiters and leaves missing values empty', () => {
    const samples = ride().samples.slice(0, 2);
    samples[0] = { ...samples[0], rpm: null, extraPids: { 'A, "B"': 'x\ny', Z: 1 } };
    samples[1] = { ...samples[1], extraPids: { M: 0 } };
    const csv = generateCsv(ride({ samples }));
    expect(csv.split('\n')[0]).toMatch(/,"A, ""B""",M,Z$/);
    expect(csv).toContain(',"x\ny",,1\n');
    expect(csv).toMatch(/,,0,\n$/);
  });
});

describe('generateJson', () => {
  it('retains direct measurements and peak context without deprecated fields', () => {
    const json = generateJson(base);
    const saved = JSON.parse(json);
    expect(saved.samples[0]).toMatchObject({ segmentIndex: 0, hrvRrMs: base.samples[0].hrvRrMs,
      rrIntervalsMs: base.samples[0].rrIntervalsMs });
    expect(saved.samples.at(-1).segmentIndex).toBe(1);
    expect(saved.pauseEvents[0].reason).toBe('auto');
    expect(saved.pauseEvents[0].resumedAt - saved.pauseEvents[0].startedAt).toBe(300_000);
    expect(saved.stats).toMatchObject({ hasRrData: true, avgRrMs: base.stats.avgRrMs,
      minRrMs: base.stats.minRrMs, maxRrMs: base.stats.maxRrMs, maxHrEvent: { value: base.stats.maxHeartRateBpm } });
    expect(json).not.toMatch(/"(gear|leanAngleDeg|lateralG|maxLeanLeftDeg|maxLeanRightDeg|caloriesKcal|estimatedCalories)"/);
  });
});

describe('exportAndShareRide', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each([
    ['gpx', 'application/gpx+xml', generateGpx],
    ['csv', 'text/csv', generateCsv],
    ['json', 'application/json', generateJson],
  ] as const)('writes and shares %s', async (format, mimeType, generate) => {
    const uri = await exportAndShareRide(ride(), format);
    expect(uri).toBe(`file:///cache/nandi-hills-dawn-run-2025-11-16.${format}`);
    expect(mockWrite).toHaveBeenCalledWith(uri, generate(ride()));
    expect(mockShare).toHaveBeenCalledWith(uri, expect.objectContaining({ mimeType }));
  });

  it('prevents sharing an empty GPX without blocking other formats', async () => {
    await expect(exportAndShareRide(ride({ samples: [] }), 'gpx')).rejects.toThrow('No route');
    expect(mockWrite).not.toHaveBeenCalled();
    await expect(exportAndShareRide(ride({ samples: [] }), 'csv')).resolves.toContain('.csv');
  });

  it('rejects when sharing is unavailable', async () => {
    mockIsAvailable.mockResolvedValueOnce(false);
    await expect(exportAndShareRide(ride(), 'gpx')).rejects.toThrow('not available');
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it('builds safe file names from any title', () => {
    expect(exportFileName(ride({ title: '../../etc/passwd' }), 'csv')).toBe(
      'etc-passwd-2025-11-16.csv'
    );
    expect(exportFileName(ride({ title: 'नंदी' }), 'csv')).toBe('ride-2025-11-16.csv');
  });
});
