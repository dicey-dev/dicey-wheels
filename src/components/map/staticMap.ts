/** Web Mercator maths for drawing real map tiles without a WebView. */

export const TILE_PX = 256;
const MAX_ZOOM = 17;
const MAX_LAT = 85.0511;

export interface LatLon {
  lat: number;
  lon: number;
}

export interface MapTile {
  key: string;
  url: string;
  left: number;
  top: number;
  size: number;
}

export interface StaticMapView {
  tiles: MapTile[];
  project: (point: LatLon) => { x: number; y: number };
}

export interface MapInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * CARTO's dark street tiles need an API key, free for modest use (https://carto.com/basemaps/apikey).
 * Without one it answers with an ordinary image that says "API KEY REQUIRED", so a missing key cannot be
 * noticed by a failed request. Set EXPO_PUBLIC_CARTO_KEY, for example in .env.local, to use them; the
 * native share card reads the same key from the Gradle property `diceyCartoKey`.
 */
export const CARTO_KEY = (process.env.EXPO_PUBLIC_CARTO_KEY ?? '').trim();

export interface TileSource {
  url: (z: number, x: number, y: number) => string;
  attribution: string;
  /** Light tiles that have to be darkened while drawing. */
  light: boolean;
  /** Pixels per tile edge. Smaller tiles are drawn from one zoom level deeper, so they stay sharp. */
  pixels: 256 | 512;
}

/** Dark streets from CARTO with a key, otherwise OpenStreetMap's own tiles, darkened on the phone. */
export function darkTileSource(key: string = CARTO_KEY): TileSource {
  return key ? {
    url: (z, x, y) =>
      `https://${'abcd'[(x + y) % 4]}.basemaps.cartocdn.com/dark_all/${z}/${x}/${y}@2x.png?key=${encodeURIComponent(key)}`,
    attribution: '© OpenStreetMap © CARTO', light: false, pixels: 512,
  } : {
    url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    attribution: '© OpenStreetMap contributors', light: true, pixels: 256,
  };
}

export const DARK_TILES = darkTileSource();

/** Position on a world that is 1 unit wide at zoom 0. */
function toWorld({ lat, lon }: LatLon): { x: number; y: number } {
  const rad = (Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * Math.PI) / 180;
  return {
    x: (lon + 180) / 360,
    y: (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2,
  };
}

/**
 * Frames a route inside `width` by `height`, keeping it clear of `insets`, and lists the tiles that
 * cover the view. Null without any point to frame.
 */
export function fitStaticMap(
  points: LatLon[],
  width: number,
  height: number,
  insets: MapInsets,
  source: TileSource = DARK_TILES
): StaticMapView | null {
  if (!points.length || width <= 0 || height <= 0) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    const { x, y } = toWorld(point);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const innerWidth = Math.max(1, width - insets.left - insets.right);
  const innerHeight = Math.max(1, height - insets.top - insets.bottom);
  const worldPx = Math.min(
    innerWidth / Math.max(maxX - minX, 1e-12),
    innerHeight / Math.max(maxY - minY, 1e-12),
    TILE_PX * 2 ** MAX_ZOOM
  );
  const left = ((minX + maxX) / 2) * worldPx - (insets.left + innerWidth / 2);
  const top = ((minY + maxY) / 2) * worldPx - (insets.top + innerHeight / 2);

  // Round down: a slightly enlarged tile is still sharp, and fewer of them load.
  const deeper = source.pixels === 256 ? 0.85 : 0.35;
  const zoom = Math.max(0, Math.min(MAX_ZOOM, Math.floor(Math.log2(worldPx / TILE_PX) + deeper)));
  const count = 2 ** zoom;
  const size = worldPx / count;
  const tiles: MapTile[] = [];
  for (let ty = Math.max(0, Math.floor(top / size)); ty <= Math.min(count - 1, Math.floor((top + height) / size)); ty++) {
    for (let tx = Math.floor(left / size); tx <= Math.floor((left + width) / size); tx++) {
      const wrapped = ((tx % count) + count) % count;
      tiles.push({
        key: `${zoom}/${tx}/${ty}`,
        url: source.url(zoom, wrapped, ty),
        left: tx * size - left,
        top: ty * size - top,
        size,
      });
    }
  }
  return {
    tiles,
    project: (point) => {
      const { x, y } = toWorld(point);
      return { x: x * worldPx - left, y: y * worldPx - top };
    },
  };
}
