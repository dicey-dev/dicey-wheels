package com.diceydev.obdbluetooth

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.ColorMatrix
import android.graphics.ColorMatrixColorFilter
import android.graphics.Paint
import android.graphics.Rect
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * Fetches dark street tiles and composites them under a ride route.
 *
 * Uses CARTO Dark Matter when the Gradle property `diceyCartoKey` is set; otherwise fetches standard
 * OpenStreetMap tiles and darkens them on Canvas with a Carbon Chrono color matrix so real roads render
 * without requiring an API key. Falls back to [TopoBackdrop] when offline.
 */
internal class MapTileFetcher(private val context: Context) {
  private val dir = File(context.cacheDir, "map_tiles")

  /**
   * Draws every tile of [plan], or nothing at all: a half-covered map looks broken.
   * Returns the required map attribution string if tiles were drawn, or null on failure/offline.
   */
  fun draw(canvas: Canvas, view: MapViewport, plan: TilePlan): String? {
    val key = context.getString(R.string.dicey_carto_key).trim()
    val useCarto = key.isNotEmpty()
    val tiles = fetch(plan, key.takeIf { useCarto }) ?: return null
    val paint = Paint(Paint.FILTER_BITMAP_FLAG).apply {
      if (!useCarto) colorFilter = ColorMatrixColorFilter(osmDarkMatrix())
    }
    val dst = Rect()
    try {
      for ((tile, bitmap) in tiles) {
        val (x, y) = tile
        dst.set(
          view.tileLeft(x, plan.zoom), view.tileTop(y, plan.zoom),
          view.tileLeft(x + 1, plan.zoom), view.tileTop(y + 1, plan.zoom)
        )
        canvas.drawBitmap(bitmap, null, dst, paint)
      }
    } finally {
      tiles.values.forEach(Bitmap::recycle)
    }
    return if (useCarto) ATTRIBUTION_CARTO else ATTRIBUTION_OSM
  }

  private fun fetch(plan: TilePlan, cartoKey: String?): Map<Pair<Int, Int>, Bitmap>? {
    pruneCache()
    val wanted = (plan.yMin..plan.yMax).flatMap { y -> (plan.xMin..plan.xMax).map { x -> x to y } }
    // Be polite to tile.openstreetmap.org (2 concurrent connections); CARTO allows higher concurrency.
    val pool = Executors.newFixedThreadPool(if (cartoKey != null) PARALLEL_CARTO else PARALLEL_OSM)
    val tiles = HashMap<Pair<Int, Int>, Bitmap>()
    try {
      val jobs = wanted.map { (x, y) -> Callable { load(plan.zoom, plan.wrappedX(x), y, cartoKey) } }
      // Tiles that did arrive stay cached, so trying again after a slow connection picks up from there.
      val results = pool.invokeAll(jobs, TOTAL_TIMEOUT_MS, TimeUnit.MILLISECONDS)
      for ((tile, result) in wanted.zip(results)) {
        val bytes = if (result.isCancelled) null else runCatching { result.get() }.getOrNull()
        val bitmap = bytes?.let { BitmapFactory.decodeByteArray(it, 0, it.size) }
        if (bitmap == null) {
          tiles.values.forEach(Bitmap::recycle)
          return null
        }
        tiles[tile] = bitmap
      }
      return tiles
    } finally {
      pool.shutdownNow()
    }
  }

  private fun load(z: Int, x: Int, y: Int, cartoKey: String?): ByteArray? {
    val prefix = if (cartoKey != null) "carto" else "osm"
    val name = "${prefix}_${z}_${x}_$y.png"
    synchronized(memory) { memory[name] }?.let { return it }
    val file = File(dir, name)
    val bytes = runCatching { file.readBytes() }.getOrNull()?.takeIf { it.isNotEmpty() }
      ?: download(z, x, y, cartoKey)?.also { store(file, it) }
      ?: return null
    synchronized(memory) { memory[name] = bytes }
    return bytes
  }

  private fun download(z: Int, x: Int, y: Int, cartoKey: String?): ByteArray? {
    if (cartoKey != null) {
      for (attempt in 0..1) {
        val host = "abc"[Math.floorMod(x + y + attempt, 3)]
        val url = URL("https://$host.basemaps.cartocdn.com/dark_all/$z/$x/$y@2x.png?key=$cartoKey")
        runCatching { downloadTile(url) }.getOrNull()?.let { return it }
      }
      return null
    }
    val url = URL("https://tile.openstreetmap.org/$z/$x/$y.png")
    return runCatching { downloadTile(url) }.getOrNull()
  }

  /** Renamed into place so an interrupted write never leaves a broken tile behind. */
  private fun store(file: File, bytes: ByteArray) {
    runCatching {
      dir.mkdirs()
      val partial = File.createTempFile("tile", ".part", dir)
      partial.writeBytes(bytes)
      if (!partial.renameTo(file)) partial.delete()
    }
  }

  private fun pruneCache() {
    val files = dir.listFiles() ?: return
    val oldest = System.currentTimeMillis() - MAX_AGE_MS
    val (expired, fresh) = files.partition { it.lastModified() < oldest }
    val surplus = fresh.sortedByDescending { it.lastModified() }.drop(MAX_FILES)
    if (expired.isNotEmpty()) synchronized(memory) { memory.clear() }
    (expired + surplus).forEach { it.delete() }
  }

  private companion object {
    const val PARALLEL_CARTO = 6
    const val PARALLEL_OSM = 2
    const val TOTAL_TIMEOUT_MS = 6_000L
    const val MAX_FILES = 240
    /** Keep tiles for up to 7 days locally. */
    const val MAX_AGE_MS = 7L * 24 * 60 * 60 * 1000
    const val ATTRIBUTION_CARTO = "© OpenStreetMap contributors, © CARTO"
    const val ATTRIBUTION_OSM = "© OpenStreetMap contributors"

    /**
     * Converts light OSM tiles into deep Carbon Chrono obsidian-slate tiles:
     * invert luminance (~95%), rotate hue 180 deg (preserving dark ocean blues & forest greens),
     * desaturate to 42%, and subtly dim.
     */
    fun osmDarkMatrix(): ColorMatrix {
      val invert = ColorMatrix(
        floatArrayOf(
          -0.95f, 0f, 0f, 0f, 245f,
          0f, -0.95f, 0f, 0f, 245f,
          0f, 0f, -0.95f, 0f, 245f,
          0f, 0f, 0f, 1f, 0f
        )
      )
      // 180-degree hue rotation matrix around the luminance axis.
      val hue180 = ColorMatrix(
        floatArrayOf(
          -0.574f, 1.430f, 0.144f, 0f, 0f,
          0.426f, 0.430f, 0.144f, 0f, 0f,
          0.426f, 1.430f, -0.856f, 0f, 0f,
          0f, 0f, 0f, 1f, 0f
        )
      )
      val desat = ColorMatrix().apply { setSaturation(0.42f) }
      val dim = ColorMatrix(
        floatArrayOf(
          0.82f, 0f, 0f, 0f, -6f,
          0f, 0.85f, 0f, 0f, -4f,
          0f, 0f, 0.90f, 0f, 0f,
          0f, 0f, 0f, 1f, 0f
        )
      )
      return ColorMatrix().apply {
        postConcat(invert)
        postConcat(hue180)
        postConcat(desat)
        postConcat(dim)
      }
    }

    /** Encoded tiles, least recently used first. At roughly 30 kB each this stays near 1 MB. */
    val memory = object : LinkedHashMap<String, ByteArray>(32, 0.75f, true) {
      override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, ByteArray>) = size > 40
    }
  }
}

/** Returns the tile image, or null for an error or for the placeholder CARTO serves without a valid key. */
internal fun downloadTile(url: URL): ByteArray? {
  val connection = url.openConnection() as HttpURLConnection
  try {
    connection.connectTimeout = 2_500
    connection.readTimeout = 2_500
    connection.setRequestProperty("User-Agent", "DiceyWheels/0.4.0")
    if (connection.responseCode != HttpURLConnection.HTTP_OK) return null
    // "API KEY REQUIRED" images arrive as ordinary 200s. Only their ETag sets them apart.
    if (isPlaceholderTile(connection.getHeaderField("ETag"))) return null
    return connection.inputStream.use { it.readBytes() }.takeIf { it.isNotEmpty() }
  } finally {
    connection.disconnect()
  }
}

internal fun isPlaceholderTile(etag: String?): Boolean =
  etag?.removePrefix("W/")?.trim('"')?.startsWith("wm-") == true
