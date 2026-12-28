import type { RideDetail, TelemetrySample } from '@/types';
import { hasValidPosition } from '@/telemetry/rideStats';

export type RideExportFormat = 'gpx' | 'csv' | 'json';

const FORMAT_INFO: Record<RideExportFormat, { mimeType: string; uti: string }> = {
  gpx: { mimeType: 'application/gpx+xml', uti: 'com.topografix.gpx' },
  csv: { mimeType: 'text/csv', uti: 'public.comma-separated-values-text' },
  json: { mimeType: 'application/json', uti: 'public.json' },
};

const TELEMETRY_NAMESPACE = 'urn:dicey-wheels:telemetry:1';

type ScalarField = Exclude<keyof TelemetrySample, 'id' | 'rideId' | 'extraPids' | 'rrIntervalsMs'>;

const CSV_COLUMNS: readonly ScalarField[] = [
  'timestamp',
  'elapsedMs',
  'latitude',
  'longitude',
  'altitudeM',
  'gpsAccuracyM',
  'headingDeg',
  'speedKmh',
  'obdSpeedKmh',
  'gpsSpeedKmh',
  'rpm',
  'gear',
  'throttlePct',
  'engineLoadPct',
  'coolantTempC',
  'intakeTempC',
  'oilTempC',
  'batteryVoltage',
  'mapKpa',
  'timingAdvanceDeg',
  'fuelLevelPct',
  'fuelRateLph',
  'accelMs2',
  'accelG',
  'lateralG',
  'leanAngleDeg',
  'distanceKm',
  'heartRateBpm',
  'isHighlight',
];

const GPX_EXTENSIONS: ReadonlyArray<{ tag: string; field: ScalarField; digits: number }> = [
  { tag: 'speed', field: 'speedKmh', digits: 1 },
  { tag: 'rpm', field: 'rpm', digits: 0 },
  { tag: 'gear', field: 'gear', digits: 0 },
  { tag: 'throttle', field: 'throttlePct', digits: 1 },
  { tag: 'accel', field: 'accelMs2', digits: 2 },
  { tag: 'lean', field: 'leanAngleDeg', digits: 1 },
  { tag: 'coolant', field: 'coolantTempC', digits: 1 },
  { tag: 'hr', field: 'heartRateBpm', digits: 0 },
];

function escapeXml(text: string): string {
  return (
    text
      // Control characters and lone surrogates are illegal in XML 1.0 even when escaped.
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDFFF]/gu, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;')
  );
}

function trackPoint(sample: TelemetrySample & { latitude: number; longitude: number }): string {
  const lines = [
    `      <trkpt lat="${sample.latitude.toFixed(7)}" lon="${sample.longitude.toFixed(7)}">`,
  ];
  if (sample.altitudeM !== null) lines.push(`        <ele>${sample.altitudeM.toFixed(1)}</ele>`);
  lines.push(`        <time>${new Date(sample.timestamp).toISOString()}</time>`);
  lines.push('        <extensions>');
  for (const { tag, field, digits } of GPX_EXTENSIONS) {
    const value = sample[field];
    if (typeof value === 'number' && Number.isFinite(value)) {
      lines.push(`          <dw:${tag}>${value.toFixed(digits)}</dw:${tag}>`);
    }
  }
  lines.push('        </extensions>', '      </trkpt>');
  return lines.join('\n');
}

/** GPX 1.1 track. Samples without a GPS fix cannot be represented and are omitted. */
export function generateGpx(ride: RideDetail): string {
  const points = ride.samples.flatMap((sample) =>
    hasValidPosition(sample)
      ? [trackPoint(sample as TelemetrySample & { latitude: number; longitude: number })]
      : []
  );
  const title = escapeXml(ride.title);
  const description = escapeXml(ride.notes);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Dicey Wheels" xmlns="http://www.topografix.com/GPX/1/1"' +
      ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"' +
      ' xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd"' +
      ` xmlns:dw="${TELEMETRY_NAMESPACE}">`,
    '  <metadata>',
    `    <name>${title}</name>`,
    ...(description ? [`    <desc>${description}</desc>`] : []),
    `    <time>${new Date(ride.startedAt).toISOString()}</time>`,
    '  </metadata>',
    '  <trk>',
    `    <name>${title}</name>`,
    ...(description ? [`    <desc>${description}</desc>`] : []),
    `    <src>${escapeXml(ride.bikeName)}</src>`,
    '    <type>motorcycling</type>',
    '    <trkseg>',
    ...points,
    '    </trkseg>',
    '  </trk>',
    '</gpx>',
    '',
  ].join('\n');
}

function csvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** One row per sample: ISO time, the core columns, then every extra PID seen, sorted by name. */
export function generateCsv(ride: RideDetail): string {
  const extraKeys = [
    ...new Set(ride.samples.flatMap((sample) => Object.keys(sample.extraPids ?? {}))),
  ].sort();
  const rows = ride.samples.map((sample) => [
    new Date(sample.timestamp).toISOString(),
    ...CSV_COLUMNS.map((field) => sample[field]),
    ...extraKeys.map((key) => sample.extraPids?.[key]),
  ]);
  return (
    [['time', ...CSV_COLUMNS, ...extraKeys], ...rows]
      .map((row) => row.map(csvCell).join(','))
      .join('\n') + '\n'
  );
}

export function generateJson(ride: RideDetail): string {
  return JSON.stringify(ride, null, 2);
}

const GENERATORS: Record<RideExportFormat, (ride: RideDetail) => string> = {
  gpx: generateGpx,
  csv: generateCsv,
  json: generateJson,
};

export function exportFileName(ride: RideDetail, format: RideExportFormat): string {
  const slug = ride.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const date = new Date(ride.startedAt).toISOString().slice(0, 10);
  return `${slug || 'ride'}-${date}.${format}`;
}

/** Writes the export to the cache directory and opens the share sheet. Resolves to the file URI. */
export async function exportAndShareRide(
  ride: RideDetail,
  format: RideExportFormat
): Promise<string> {
  const [FileSystem, Sharing] = await Promise.all([
    import('expo-file-system'),
    import('expo-sharing'),
  ]);
  if (!FileSystem.cacheDirectory) throw new Error('No cache directory is available for exports');
  if (!(await Sharing.isAvailableAsync())) {
    throw new Error('Sharing is not available on this device');
  }

  const uri = `${FileSystem.cacheDirectory}${exportFileName(ride, format)}`;
  await FileSystem.writeAsStringAsync(uri, GENERATORS[format](ride));
  const { mimeType, uti } = FORMAT_INFO[format];
  await Sharing.shareAsync(uri, { mimeType, UTI: uti, dialogTitle: `Export ${ride.title}` });
  return uri;
}
