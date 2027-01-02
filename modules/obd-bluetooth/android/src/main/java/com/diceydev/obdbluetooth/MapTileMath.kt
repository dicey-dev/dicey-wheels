package com.diceydev.obdbluetooth

import kotlin.math.PI
import kotlin.math.atan
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.log2
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sinh
import kotlin.math.tan

/** A latitude/longitude box. [maxLon] may exceed 180 when the box crosses the antimeridian. */
data class GeoBounds(val minLat: Double, val maxLat: Double, val minLon: Double, val maxLon: Double) {
  val isValid: Boolean
    get() = minLat.isFinite() && maxLat.isFinite() && minLon.isFinite() && maxLon.isFinite() &&
      minLat <= maxLat && minLon <= maxLon && minLat >= -90.0 && maxLat <= 90.0 && minLon >= -180.0

  fun union(other: GeoBounds) = GeoBounds(
    min(minLat, other.minLat), max(maxLat, other.maxLat), min(minLon, other.minLon), max(maxLon, other.maxLon)
  )
}

/** The slippy tiles covering a map area. [xMin]..[xMax] may run past the world edge; wrap before fetching. */
data class TilePlan(val zoom: Int, val xMin: Int, val xMax: Int, val yMin: Int, val yMax: Int) {
  val count: Int get() = (xMax - xMin + 1) * (yMax - yMin + 1)
  fun wrappedX(x: Int): Int = Math.floorMod(x, 1 shl zoom)
}

/** Maps coordinates to canvas pixels: the whole Mercator world is [worldPx] wide, shifted by the origin. */
class MapViewport(val worldPx: Double, val originX: Double, val originY: Double) {
  fun x(lon: Double): Double = MapTileMath.worldX(lon) * worldPx - originX
  fun y(lat: Double): Double = MapTileMath.worldY(lat) * worldPx - originY

  /** Canvas position of a tile's left edge. The next tile starts exactly where this one ends. */
  fun tileLeft(x: Int, zoom: Int): Int = (x * worldPx / (1 shl zoom) - originX).roundToInt()
  fun tileTop(y: Int, zoom: Int): Int = (y * worldPx / (1 shl zoom) - originY).roundToInt()
}

/** Web Mercator projection and tile selection. Pure math, free of Android types. */
object MapTileMath {
  const val MIN_ZOOM = 8
  const val MAX_ZOOM = 16
  const val MAX_TILES = 16
  /** Pixel size of an @2x tile. */
  const val TILE_PX = 512
  private const val MAX_LAT = 85.05112878
  /** Very short rides stop magnifying here, so street tiles are never blurred more than 1.5x. */
  private const val MAX_WORLD_PX = TILE_PX * 1.5 * (1 shl MAX_ZOOM)

  fun worldX(lon: Double): Double = (lon + 180.0) / 360.0

  fun worldY(lat: Double): Double {
    val rad = Math.toRadians(lat.coerceIn(-MAX_LAT, MAX_LAT))
    return (1.0 - ln(tan(rad) + 1.0 / kotlin.math.cos(rad)) / PI) / 2.0
  }

  fun latitudeAt(worldY: Double): Double = Math.toDegrees(atan(sinh(PI * (1.0 - 2.0 * worldY))))

  fun tileX(lon: Double, zoom: Int): Int =
    floor(worldX(lon) * (1 shl zoom)).toInt().coerceIn(0, (1 shl zoom) - 1)

  fun tileY(lat: Double, zoom: Int): Int =
    floor(worldY(lat) * (1 shl zoom)).toInt().coerceIn(0, (1 shl zoom) - 1)

  /** Shifts western longitudes past 180 when a ride crosses the antimeridian, keeping it in one piece. */
  fun unwrapLongitudes(lons: DoubleArray): DoubleArray {
    val lo = lons.minOrNull() ?: return lons
    val hi = lons.maxOrNull() ?: return lons
    if (hi - lo <= 180.0) return lons
    return DoubleArray(lons.size) { if (lons[it] < 0.0) lons[it] + 360.0 else lons[it] }
  }

  fun boundsOf(lats: DoubleArray, lons: DoubleArray): GeoBounds? {
    if (lats.isEmpty() || lats.size != lons.size) return null
    return GeoBounds(lats.minOrNull()!!, lats.maxOrNull()!!, lons.minOrNull()!!, lons.maxOrNull()!!)
      .takeIf { it.isValid }
  }

  /** Centres [bounds] in the target rectangle at the largest scale that fits it whole. */
  fun fit(bounds: GeoBounds, left: Double, top: Double, right: Double, bottom: Double): MapViewport {
    val x0 = worldX(bounds.minLon)
    val x1 = worldX(bounds.maxLon)
    val y0 = worldY(bounds.maxLat)
    val y1 = worldY(bounds.minLat)
    val scaleX = if (x1 > x0) (right - left) / (x1 - x0) else MAX_WORLD_PX
    val scaleY = if (y1 > y0) (bottom - top) / (y1 - y0) else MAX_WORLD_PX
    val worldPx = min(MAX_WORLD_PX, min(scaleX, scaleY))
    return MapViewport(
      worldPx,
      (x0 + x1) / 2.0 * worldPx - (left + right) / 2.0,
      (y0 + y1) / 2.0 * worldPx - (top + bottom) / 2.0
    )
  }

  /**
   * Picks the zoom whose tiles land closest to their native size, stepping out while the area needs more
   * than [MAX_TILES]. Returns null when even [MIN_ZOOM] needs too many, as for a ride across a country.
   */
  fun plan(view: MapViewport, left: Double, top: Double, right: Double, bottom: Double): TilePlan? {
    if (!view.worldPx.isFinite() || view.worldPx <= 0.0 || right <= left || bottom <= top) return null
    var zoom = log2(view.worldPx / TILE_PX).roundToInt().coerceIn(MIN_ZOOM, MAX_ZOOM)
    while (true) {
      val n = 1 shl zoom
      val tilePx = view.worldPx / n
      val plan = TilePlan(
        zoom,
        floor((left + view.originX) / tilePx).toInt(),
        lastTile((right + view.originX) / tilePx),
        floor((top + view.originY) / tilePx).toInt().coerceIn(0, n - 1),
        lastTile((bottom + view.originY) / tilePx).coerceIn(0, n - 1)
      )
      if (plan.count <= MAX_TILES) return plan
      if (zoom == MIN_ZOOM) return null
      zoom--
    }
  }

  /** An area ending exactly on a tile edge does not need the tile beyond it. */
  private fun lastTile(edge: Double): Int = kotlin.math.ceil(edge).toInt() - 1
}
