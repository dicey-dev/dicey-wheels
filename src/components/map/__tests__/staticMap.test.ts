import { darkTileSource, fitStaticMap, TILE_PX } from '../staticMap';

const insets = { top: 20, right: 30, bottom: 40, left: 30 };
const route = [{ lat: 13.37, lon: 77.68 }, { lat: 13.41, lon: 77.72 }, { lat: 13.35, lon: 77.75 }];

describe('fitStaticMap', () => {
  it('frames the whole route clear of the insets', () => {
    const view = fitStaticMap(route, 360, 200, insets)!;
    for (const point of route) {
      const { x, y } = view.project(point);
      expect(x).toBeGreaterThanOrEqual(30 - 0.01);
      expect(x).toBeLessThanOrEqual(330.01);
      expect(y).toBeGreaterThanOrEqual(20 - 0.01);
      expect(y).toBeLessThanOrEqual(160.01);
    }
    // North is up.
    expect(view.project(route[1]).y).toBeLessThan(view.project(route[2]).y);
  });

  it('covers every corner with a modest number of tiles', () => {
    const { tiles } = fitStaticMap(route, 360, 200, insets)!;
    for (const [x, y] of [[0, 0], [359, 0], [0, 199], [359, 199]]) {
      expect(tiles.some((t) => x >= t.left && x < t.left + t.size && y >= t.top && y < t.top + t.size)).toBe(true);
    }
    expect(tiles.length).toBeLessThanOrEqual(12);
  });

  it('survives a single fix and an empty route', () => {
    const view = fitStaticMap([route[0]], 100, 100, { top: 0, right: 0, bottom: 0, left: 0 })!;
    expect(view.project(route[0])).toEqual({ x: expect.closeTo(50, 3), y: expect.closeTo(50, 3) });
    expect(view.tiles[0].size).toBeLessThanOrEqual(TILE_PX * 2);
    expect(fitStaticMap([], 100, 100, insets)).toBeNull();
  });

  it('asks CARTO only when there is a key, because it answers without one too', () => {
    const open = darkTileSource('');
    expect(open.url(12, 2932, 1895)).toBe('https://tile.openstreetmap.org/12/2932/1895.png');
    expect(open.light).toBe(true);
    expect(open.attribution).not.toContain('CARTO');
    const keyed = darkTileSource('a b');
    expect(keyed.url(12, 2932, 1895)).toMatch(/^https:\/\/[abcd]\.basemaps\.cartocdn\.com\/dark_all\/12\/2932\/1895@2x\.png\?key=a%20b$/);
    expect(keyed.attribution).toContain('CARTO');
    // Smaller tiles come from deeper zooms, so both sources look equally sharp.
    const size = (source: typeof open) => fitStaticMap(route, 360, 200, insets, source)!.tiles[0].size;
    expect(size(open)).toBeLessThanOrEqual(size(keyed));
  });
});
