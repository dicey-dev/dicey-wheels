package com.diceydev.obdbluetooth

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.media.ExifInterface
import android.net.Uri
import android.text.TextPaint
import android.text.TextUtils
import java.io.File
import java.io.FileOutputStream
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/**
 * Renders Carbon Chrono ride share cards (1080x1920 vertical 9:16 and 1200x675 widescreen 16:9) over a real
 * street map, over the rider's photo, or as a transparent sticker. See [ShareCardSpec] for the input.
 */
object RideShareCardRenderer {
  fun renderToCacheFile(context: Context, specJson: String): File {
    val spec = ShareCardSpec.parse(specJson)
    val bitmap = Bitmap.createBitmap(spec.width, spec.height, Bitmap.Config.ARGB_8888)
    try {
      val canvas = Canvas(bitmap)
      // Layouts are measured on the standard card sizes and scaled to whatever was asked for.
      val scale = if (spec.isWide) min(spec.width / 1200f, spec.height / 675f)
        else min(spec.width / 1080f, spec.height / 1920f)
      val w = spec.width / scale
      val h = spec.height / scale
      canvas.scale(scale, scale)

      val hasPhoto = spec.style == "photo" && spec.photoUri != null &&
        drawPhotoBackground(context, canvas, w.toInt(), h.toInt(), spec.photoUri)
      val painter = CardPainter(context, canvas, spec, w, h, sticker = spec.style == "transparent")
      when {
        hasPhoto && spec.isWide -> painter.widePhoto()
        hasPhoto -> painter.storyPhoto()
        spec.isWide -> painter.wide()
        else -> painter.story()
      }

      val dir = File(context.cacheDir, "share_cards").apply { mkdirs() }
      cleanupOldCards(dir)
      val outFile = File(dir, "dicey-wheels-${spec.format}-${System.currentTimeMillis()}.png")
      FileOutputStream(outFile).use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
      return outFile
    } finally {
      bitmap.recycle()
    }
  }

  private fun cleanupOldCards(dir: File) {
    val files = dir.listFiles { f -> f.name.startsWith("dicey-wheels-") && f.name.endsWith(".png") }
      ?.sortedByDescending { it.lastModified() } ?: return
    files.drop(6).forEach { runCatching { it.delete() } }
  }

  private fun drawPhotoBackground(
    context: Context,
    canvas: Canvas,
    w: Int,
    h: Int,
    uriString: String
  ): Boolean {
    val raw = decodeOrientedBitmap(context, uriString, max(w, h)) ?: return false
    return try {
      val scale = max(w.toFloat() / raw.width, h.toFloat() / raw.height)
      val drawW = raw.width * scale
      val drawH = raw.height * scale
      val dx = (w - drawW) / 2f
      val dy = (h - drawH) / 2f
      val matrix = Matrix().apply {
        postScale(scale, scale)
        postTranslate(dx, dy)
      }
      val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)
      canvas.drawBitmap(raw, matrix, paint)
      true
    } finally {
      raw.recycle()
    }
  }

  private fun decodeOrientedBitmap(context: Context, uriString: String, maxDim: Int): Bitmap? {
    val uri = Uri.parse(uriString)
    val openStream = {
      if (uri.scheme == "file" || uri.scheme == null) {
        File(uri.path ?: uriString).inputStream()
      } else {
        context.contentResolver.openInputStream(uri)
      }
    }
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    val boundsStream = openStream() ?: return null
    boundsStream.use { BitmapFactory.decodeStream(it, null, bounds) }
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null

    val sampleSize = computeInSampleSize(bounds.outWidth, bounds.outHeight, maxDim)
    val opts = BitmapFactory.Options().apply {
      inSampleSize = sampleSize
      inPreferredConfig = Bitmap.Config.ARGB_8888
    }
    val decoded = openStream()?.use { BitmapFactory.decodeStream(it, null, opts) } ?: return null

    val orientation = runCatching {
      openStream()?.use { ExifInterface(it).getAttributeInt(ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL) }
    }.getOrDefault(ExifInterface.ORIENTATION_NORMAL) ?: ExifInterface.ORIENTATION_NORMAL

    val matrix = Matrix()
    when (orientation) {
      ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> matrix.setScale(-1f, 1f)
      ExifInterface.ORIENTATION_ROTATE_180 -> matrix.setRotate(180f)
      ExifInterface.ORIENTATION_FLIP_VERTICAL -> matrix.setScale(1f, -1f)
      ExifInterface.ORIENTATION_TRANSPOSE -> { matrix.setRotate(90f); matrix.postScale(-1f, 1f) }
      ExifInterface.ORIENTATION_ROTATE_90 -> matrix.setRotate(90f)
      ExifInterface.ORIENTATION_TRANSVERSE -> { matrix.setRotate(270f); matrix.postScale(-1f, 1f) }
      ExifInterface.ORIENTATION_ROTATE_270 -> matrix.setRotate(270f)
      else -> return decoded
    }
    val rotated = Bitmap.createBitmap(decoded, 0, 0, decoded.width, decoded.height, matrix, true)
    if (rotated !== decoded) decoded.recycle()
    return rotated
  }

  fun computeInSampleSize(outWidth: Int, outHeight: Int, maxDim: Int): Int {
    if (outWidth <= 0 || outHeight <= 0 || maxDim <= 0) return 1
    var sampleSize = 1
    while (outWidth / (sampleSize * 2) >= maxDim && outHeight / (sampleSize * 2) >= maxDim) {
      sampleSize *= 2
    }
    return sampleSize
  }
}

/** Draws one card. [w] and [h] are layout units: 1080x1920 for a story, 1200x675 for a wide card. */
private class CardPainter(
  private val context: Context,
  private val canvas: Canvas,
  private val spec: ShareCardSpec,
  private val w: Float,
  private val h: Float,
  private val sticker: Boolean
) {
  private val fonts = BarlowFonts(context)
  // A sticker can land on any photo, so its quiet text has to be brighter.
  private val labelColor = if (sticker) 0xFFE2E8F0.toInt() else 0xFFA3ADBB.toInt()
  private val metaColor = if (sticker) 0xFFF1F5F9.toInt() else 0xFFC3CAD4.toInt()
  private val title = spec.title.uppercase()
  private val meta = listOf(spec.dateLabel, spec.bikeLabel).filter(String::isNotBlank).joinToString("  ·  ")

  // ───────── Layouts ─────────

  /** Type stays between y=220 and y=1660, clear of the Stories header and reply bar. */
  fun story() {
    val margin = 72f
    val statsSize = Stats(valueSize = if (spec.stats.size > 3) 66f else 82f, columns = spec.stats.size.coerceIn(1, 4))
    val inset = if (sticker) 0f else 36f
    val innerW = w - margin * 2 - inset * 2
    val profileH = if (spec.profileBars.isEmpty()) 0f else 148f
    val plateBottom = h - 268f
    val plateTop = plateBottom - (36f + profileH + statsSize.height() + 32f)

    val lines = wrapTitle(w - margin * 2, maxSize = 132f, minSize = 104f)
    val titleTop = plateTop - 40f - lines.height - 62f

    val routeArea = RectF(150f, 350f, w - 150f, titleTop - 70f)
    val tileCredit = if (sticker) null else drawMap(RectF(0f, 0f, w, min(h, plateTop + 150f)), routeArea)
    if (!sticker) {
      scrim(0f, 0f, 0f, 300f, 0.80f to 0f, 0f to 1f)
      scrim(0f, titleTop - 190f, 0f, plateTop + 150f, 0f to 0f, 0.80f to 0.42f, 0.94f to 0.72f, 1f to 1f)
      fill(RectF(0f, plateTop + 149f, w, h), INK)
    }
    drawRoute(routeArea, stroke = 12f)

    brand(margin + 24f, 272f, 1.12f)
    if (spec.isSimulated) badge("SAMPLE", w - margin, 248f, 24f)
    if (tileCredit != null) attribution(tileCredit, w - margin, titleTop - 26f, 21f)
    text(ellipsize(meta, innerW + inset * 2, 36f, fonts.medium), margin, titleTop + 34f, 36f, fonts.medium, metaColor)
    drawTitle(lines, margin, titleTop + 62f)

    if (!sticker) plate(RectF(margin, plateTop, w - margin, plateBottom), 44f)
    var y = plateTop + 36f
    if (profileH > 0f) {
      profile(margin + inset, y, innerW, barHeight = 72f, labelSize = 23f)
      y += profileH
    }
    statsSize.draw(margin + inset, y, innerW)
  }

  fun wide() {
    val margin = 56f
    val colW = 430f
    val routeArea = RectF(560f, 90f, w - 80f, h - 90f)
    val tileCredit = if (sticker) null else drawMap(RectF(0f, 0f, w, h), routeArea)
    if (!sticker) {
      scrim(0f, 0f, w * 0.62f, 0f, 0.95f to 0f, 0.88f to 0.5f, 0.45f to 0.76f, 0f to 1f)
      scrim(0f, h - 130f, 0f, h, 0f to 0f, 0.45f to 1f)
    }
    drawRoute(routeArea, stroke = 8f)
    brand(margin + 18f, 74f, 0.82f)
    if (spec.isSimulated) badge("SAMPLE", w - margin, 54f, 18f)
    if (tileCredit != null) attribution(tileCredit, w - 24f, h - 22f, 16f)

    val lines = wrapTitle(colW + 60f, maxSize = 76f, minSize = 60f)
    val stats = Stats(valueSize = 50f, columns = 2)
    val profileH = if (spec.profileBars.isEmpty()) 0f else 92f
    var y = h - 48f - stats.height() - profileH - 24f - lines.height - 36f
    text(ellipsize(meta, colW + 60f, 23f, fonts.medium), margin, y + 20f, 23f, fonts.medium, metaColor)
    y += 36f
    drawTitle(lines, margin, y)
    y += lines.height + 24f
    if (profileH > 0f) {
      profile(margin, y, colW, barHeight = 42f, labelSize = 15f)
      y += profileH
    }
    stats.draw(margin, y, colW)
  }

  fun storyPhoto() {
    scrim(0f, 0f, 0f, h * 0.5f, 0.72f to 0f, 0.12f to 0.6f, 0f to 1f)
    scrim(0f, h * 0.36f, 0f, h, 0f to 0f, 0.74f to 0.62f, 0.94f to 1f)
    brand(96f, 272f, 1.12f)
    if (spec.isSimulated) badge("SAMPLE", w - 72f, 248f, 24f)

    val inset = 44f
    val stats = Stats(valueSize = if (spec.stats.size > 3) 62f else 76f, columns = spec.stats.size.coerceIn(1, 4))
    val mapH = if (spec.routePoints.size >= 2) 430f else 0f
    val profileH = if (spec.profileBars.isEmpty()) 0f else 142f
    val card = RectF(66f, 0f, w - 66f, h - 268f)
    card.top = card.bottom - (mapH + 168f + profileH + stats.height() + 32f)
    val innerW = card.width() - inset * 2
    val mapArea = RectF(card.left, card.top, card.right, card.top + mapH)
    glass(card, 54f) { mapCard(mapArea, stroke = 9f, attributionSize = 19f) }

    var y = card.top + mapH
    text(ellipsize(title, innerW, 68f, fonts.semibold), card.left + inset, y + 82f, 68f, fonts.semibold)
    text(ellipsize(meta, innerW, 34f, fonts.regular), card.left + inset, y + 132f, 34f, fonts.regular, metaColor)
    y += 168f
    if (profileH > 0f) {
      profile(card.left + inset, y, innerW, barHeight = 64f, labelSize = 22f)
      y += profileH
    }
    stats.draw(card.left + inset, y, innerW)
  }

  fun widePhoto() {
    scrim(0f, 0f, 0f, h * 0.45f, 0.6f to 0f, 0f to 1f)
    scrim(0f, h * 0.34f, 0f, h, 0f to 0f, 0.55f to 0.45f, 0.9f to 1f)
    val margin = 56f
    brand(margin + 18f, 74f, 0.82f)
    if (spec.isSimulated) badge("SAMPLE", 620f, 54f, 18f)

    val card = RectF(w - 500f, 48f, w - 48f, h - 48f)
    val stats = Stats(valueSize = 44f, columns = 2)
    val statsTop = card.bottom - stats.height() - 20f
    val hasRoute = spec.routePoints.size >= 2
    if (!hasRoute) card.top = statsTop - 28f
    glass(card, 36f) {
      if (hasRoute) mapCard(RectF(card.left, card.top, card.right, statsTop - 22f), stroke = 7f, attributionSize = 14f)
    }
    stats.draw(card.left + 32f, statsTop, card.width() - 64f)

    val colW = card.left - margin - 48f
    val lines = wrapTitle(colW, maxSize = 76f, minSize = 58f)
    val profileH = if (spec.profileBars.isEmpty()) 0f else 100f
    val y = h - 52f - profileH - lines.height
    text(ellipsize(meta, colW, 25f, fonts.medium), margin, y - 16f, 25f, fonts.medium, 0xFFD3D9E1.toInt())
    drawTitle(lines, margin, y)
    if (profileH > 0f) profile(margin, y + lines.height + 24f, colW, barHeight = 46f, labelSize = 16f)
  }

  // ───────── Map and route ─────────

  /** Fills [area] with street tiles, or invented terrain when offline. Returns attribution when real tiles drew. */
  private fun drawMap(area: RectF, routeArea: RectF): String? {
    canvas.save()
    canvas.clipRect(area)
    try {
      val view = geoViewport(routeArea)
      val plan = view?.let {
        MapTileMath.plan(it, area.left.toDouble(), area.top.toDouble(), area.right.toDouble(), area.bottom.toDouble())
      }
      val credit = if (view != null && plan != null) MapTileFetcher(context).draw(canvas, view, plan) else null
      if (credit != null) {
        // Settles the tiles into the obsidian palette.
        fill(area, 0x3A060B14)
      } else {
        canvas.translate(area.left, area.top)
        TopoBackdrop.draw(canvas, area.width(), area.height(), spec.title.hashCode())
      }
      return credit
    } finally {
      canvas.restore()
    }
  }

  private fun geoViewport(target: RectF): MapViewport? {
    if (!spec.hasGeoRoute) return null
    val lats = DoubleArray(spec.routePoints.size) { spec.routePoints[it].lat!! }
    val raw = DoubleArray(spec.routePoints.size) { spec.routePoints[it].lon!! }
    val lons = MapTileMath.unwrapLongitudes(raw)
    val route = MapTileMath.boundsOf(lats, lons) ?: return null
    // Bounds from the spec describe the unwrapped world, so they no longer apply across the antimeridian.
    val bounds = spec.mapBounds?.takeIf { lons === raw }?.union(route) ?: route
    return MapTileMath.fit(
      bounds, target.left.toDouble(), target.top.toDouble(), target.right.toDouble(), target.bottom.toDouble()
    )
  }

  /** Route positions inside [area]: on the map when placed, otherwise from the normalised x/y square. */
  private fun project(area: RectF): List<Pair<Float, Float>> {
    val view = geoViewport(area)
    if (view != null) {
      val lons = MapTileMath.unwrapLongitudes(DoubleArray(spec.routePoints.size) { spec.routePoints[it].lon!! })
      return spec.routePoints.mapIndexed { i, p -> view.x(lons[i]).toFloat() to view.y(p.lat!!).toFloat() }
    }
    val size = min(area.width(), area.height())
    val left = area.centerX() - size / 2f
    val top = area.centerY() - size / 2f
    return spec.routePoints.map { left + it.x * size to top + it.y * size }
  }

  private fun drawRoute(area: RectF, stroke: Float) {
    val points = spec.routePoints
    if (points.size < 2) {
      if (!sticker) text("TELEMETRY RIDE", area.centerX(), area.centerY(), stroke * 2.6f, fonts.medium, labelColor,
        align = Paint.Align.CENTER, spacing = 0.14f)
      return
    }
    val at = project(area)
    val whole = Path()
    for (i in points.indices) {
      if (i == 0 || points[i].segment != points[i - 1].segment) whole.moveTo(at[i].first, at[i].second)
      else whole.lineTo(at[i].first, at[i].second)
    }
    // Neighbouring steps of one colour become a single stroke.
    val runs = ArrayList<Pair<Int, Path>>()
    for (i in 1 until points.size) {
      if (points[i].segment != points[i - 1].segment) continue
      val joins = i > 1 && points[i - 1].segment == points[i - 2].segment && points[i].color == points[i - 1].color
      if (!joins || runs.isEmpty()) {
        runs.add(points[i].color to Path().apply { moveTo(at[i - 1].first, at[i - 1].second) })
      }
      runs.last().second.lineTo(at[i].first, at[i].second)
    }

    val line = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeCap = Paint.Cap.ROUND
      strokeJoin = Paint.Join.ROUND
    }
    if (sticker) {
      line.color = 0x99000000.toInt()
      line.strokeWidth = stroke * 2.1f
      line.maskFilter = BlurMaskFilter(stroke * 1.1f, BlurMaskFilter.Blur.NORMAL)
      canvas.save()
      canvas.translate(0f, stroke * 0.5f)
      canvas.drawPath(whole, line)
      canvas.restore()
    }
    // The glow sits in its own layer so overlapping runs do not bead where they meet.
    canvas.saveLayerAlpha(null, if (sticker) 70 else 105)
    line.maskFilter = BlurMaskFilter(stroke * 1.9f, BlurMaskFilter.Blur.NORMAL)
    line.strokeWidth = stroke * 2.8f
    for ((color, path) in runs) {
      line.color = color
      canvas.drawPath(path, line)
    }
    canvas.restore()
    line.maskFilter = null
    line.color = CarbonChrono.withAlpha(CarbonChrono.CASING, 0.9f)
    line.strokeWidth = stroke * 1.9f
    canvas.drawPath(whole, line)
    line.strokeWidth = stroke
    for ((color, path) in runs) {
      line.color = color
      canvas.drawPath(path, line)
    }
    drawMarkers(at, stroke)
  }

  private fun drawMarkers(at: List<Pair<Float, Float>>, stroke: Float) {
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    val r = stroke * 1.25f
    spec.routePoints.forEachIndexed { i, point ->
      if (!point.highlight) return@forEachIndexed
      val (x, y) = at[i]
      paint.color = CarbonChrono.withAlpha(CarbonChrono.GOLD, 0.45f)
      paint.maskFilter = BlurMaskFilter(r, BlurMaskFilter.Blur.NORMAL)
      canvas.drawCircle(x, y, r * 2f, paint)
      paint.maskFilter = null
      paint.color = CarbonChrono.GOLD
      canvas.drawCircle(x, y, r * 1.6f, paint)
      paint.color = 0xFF14100A.toInt()
      canvas.drawCircle(x, y, r * 1.38f, paint)
      paint.color = CarbonChrono.GOLD_BRIGHT
      canvas.drawPath(CarbonChrono.starPath(x, y + r * 0.06f, r), paint)
    }

    var (ax, ay) = at.first()
    var (bx, by) = at.last()
    // A loop starts and ends in one place, so nudge the two markers apart.
    if (hypot(ax - bx, ay - by) < r * 2.4f) {
      ax -= r * 1.25f; bx += r * 1.25f
    }
    paint.color = CarbonChrono.CASING
    canvas.drawCircle(ax, ay, r * 1.3f, paint)
    paint.color = CarbonChrono.EMERALD
    canvas.drawCircle(ax, ay, r * 1.1f, paint)
    paint.color = 0xFF07120E.toInt()
    canvas.drawCircle(ax, ay, r * 0.62f, paint)

    paint.color = CarbonChrono.CASING
    canvas.drawCircle(bx, by, r * 1.4f, paint)
    paint.color = CarbonChrono.WHITE
    canvas.drawCircle(bx, by, r * 1.18f, paint)
    canvas.save()
    canvas.clipPath(Path().apply { addCircle(bx, by, r * 0.92f, Path.Direction.CW) })
    paint.color = 0xFF0A0D12.toInt()
    val cell = r * 0.5f
    for (row in -2..1) for (col in -2..1) {
      if ((row + col) and 1 == 0) {
        canvas.drawRect(bx + col * cell, by + row * cell, bx + (col + 1) * cell, by + (row + 1) * cell, paint)
      }
    }
    canvas.restore()
  }

  private fun mapCard(area: RectF, stroke: Float, attributionSize: Float) {
    if (area.height() <= 0f) return
    val pad = stroke * 6f
    val routeArea = RectF(area.left + pad, area.top + pad, area.right - pad, area.bottom - pad)
    val credit = drawMap(area, routeArea)
    drawRoute(routeArea, stroke)
    scrim(0f, area.bottom - 60f, 0f, area.bottom, 0f to 0f, 0.9f to 1f, x0 = area.left, x1 = area.right)
    if (credit != null) attribution(credit, area.right - stroke * 2.2f, area.top + attributionSize * 1.9f, attributionSize)
  }

  /** Tile providers require a readable credit on every image that shows their map. */
  private fun attribution(credit: String, right: Float, baseline: Float, size: Float) {
    text(credit, right, baseline, size, fonts.medium, labelColor,
      align = Paint.Align.RIGHT, halo = true)
  }

  // ───────── Surfaces ─────────

  private fun fill(rect: RectF, color: Int) = canvas.drawRect(rect, Paint().apply { this.color = color })

  /** A gradient of ink from ([x], [y]) to ([toX], [toY]), given as alpha-to-position stops. */
  private fun scrim(
    x: Float, y: Float, toX: Float, toY: Float, vararg stops: Pair<Float, Float>, x0: Float = 0f, x1: Float = w
  ) {
    val paint = Paint(Paint.DITHER_FLAG)
    paint.shader = LinearGradient(
      x, y, toX, toY,
      IntArray(stops.size) { CarbonChrono.withAlpha(INK, stops[it].first) },
      FloatArray(stops.size) { stops[it].second },
      Shader.TileMode.CLAMP
    )
    if (toY > y) canvas.drawRect(x0, y, x1, toY, paint) else canvas.drawRect(x, 0f, toX, h, paint)
  }

  private fun plate(rect: RectF, radius: Float) {
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    paint.color = CarbonChrono.withAlpha(CarbonChrono.OBSIDIAN, 0.84f)
    canvas.drawRoundRect(rect, radius, radius, paint)
    rim(rect, radius)
  }

  private fun rim(rect: RectF, radius: Float) {
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = 2f
    paint.color = CarbonChrono.withAlpha(CarbonChrono.WHITE, 0.14f)
    val edge = RectF(rect).apply { inset(1f, 1f) }
    canvas.drawRoundRect(edge, radius - 1f, radius - 1f, paint)
  }

  private fun glass(rect: RectF, radius: Float, content: () -> Unit) {
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    paint.color = 0x80000000.toInt()
    paint.maskFilter = BlurMaskFilter(40f, BlurMaskFilter.Blur.NORMAL)
    canvas.drawRoundRect(RectF(rect).apply { offset(0f, 18f) }, radius, radius, paint)
    paint.maskFilter = null
    canvas.save()
    canvas.clipPath(Path().apply { addRoundRect(rect, radius, radius, Path.Direction.CW) })
    fill(rect, CarbonChrono.withAlpha(CarbonChrono.OBSIDIAN, 0.86f))
    content()
    canvas.restore()
    rim(rect, radius)
  }

  // ───────── Type ─────────

  private fun textPaint(size: Float, face: Typeface, color: Int = CarbonChrono.WHITE, spacing: Float = 0f) =
    TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
      textSize = size
      typeface = face
      this.color = color
      letterSpacing = spacing
      fontFeatureSettings = "tnum"
    }

  private fun text(
    value: String, x: Float, baseline: Float, size: Float, face: Typeface, color: Int = CarbonChrono.WHITE,
    align: Paint.Align = Paint.Align.LEFT, spacing: Float = 0f, halo: Boolean = sticker
  ) {
    val paint = textPaint(size, face, color, spacing)
    paint.textAlign = align
    if (halo) paint.setShadowLayer(size * 0.16f + 3f, 0f, size * 0.05f, 0xD9000000.toInt())
    canvas.drawText(value, x, baseline, paint)
  }

  private fun ellipsize(value: String, width: Float, size: Float, face: Typeface): String =
    TextUtils.ellipsize(value, textPaint(size, face), width, TextUtils.TruncateAt.END).toString()

  private class TitleLines(val lines: List<String>, val size: Float) {
    val leading: Float get() = size * 0.94f
    val height: Float get() = leading * lines.size
  }

  /** One line when it fits at [minSize] or larger, otherwise two balanced lines. */
  private fun wrapTitle(width: Float, maxSize: Float, minSize: Float): TitleLines {
    fun measure(value: String, size: Float) = textPaint(size, fonts.semibold, spacing = TITLE_SPACING).measureText(value)
    val single = min(maxSize, maxSize * width / measure(title, maxSize))
    if (single >= minSize) return TitleLines(listOf(title), single)
    val words = title.split(' ').filter(String::isNotEmpty)
    val split = (1 until words.size).minByOrNull { i ->
      max(measure(words.take(i).joinToString(" "), minSize), measure(words.drop(i).joinToString(" "), minSize))
    }
    val paint = textPaint(minSize * 0.72f, fonts.semibold, spacing = TITLE_SPACING)
    if (split != null) {
      val lines = listOf(words.take(split).joinToString(" "), words.drop(split).joinToString(" "))
      val size = min(maxSize * 0.86f, lines.minOf { maxSize * width / measure(it, maxSize) })
      if (size >= paint.textSize) return TitleLines(lines, size)
    }
    // Too long even for two small lines: fill the first, then cut the second short.
    val first = (words.size - 1 downTo 1).map { words.take(it).joinToString(" ") }
      .firstOrNull { paint.measureText(it) <= width }
    val rest = if (first == null) title else words.drop(first.count { it == ' ' } + 1).joinToString(" ")
    val cut = TextUtils.ellipsize(rest, paint, width, TextUtils.TruncateAt.END).toString()
    return TitleLines(listOfNotNull(first, cut), paint.textSize)
  }

  private fun drawTitle(title: TitleLines, x: Float, top: Float) {
    title.lines.forEachIndexed { i, line ->
      text(line, x, top + title.size * 0.80f + title.leading * i, title.size, fonts.semibold, spacing = TITLE_SPACING)
    }
  }

  /** Tachometer mark and wordmark. [x] is the centre of the dial. */
  private fun brand(x: Float, y: Float, scale: Float) {
    val r = 21f * scale
    val dial = RectF(x - r, y - r, x + r, y + r)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeCap = Paint.Cap.ROUND
      strokeWidth = 5.4f * scale
      if (sticker) setShadowLayer(8f, 0f, 2f, 0xCC000000.toInt())
    }
    paint.color = CarbonChrono.withAlpha(CarbonChrono.WHITE, 0.38f)
    canvas.drawArc(dial, 140f, 260f, false, paint)
    paint.color = CarbonChrono.EMERALD
    canvas.drawArc(dial, 140f, 155f, false, paint)
    paint.color = CarbonChrono.WHITE
    paint.strokeWidth = 4.6f * scale
    canvas.drawLine(x, y, x + 10f * scale, y - 13.6f * scale, paint)
    paint.style = Paint.Style.FILL
    canvas.drawCircle(x, y, 4.6f * scale, paint)
    text(spec.brandLabel, x + 40f * scale, y + 11f * scale, 31f * scale, fonts.semibold, spacing = 0.17f)
  }

  private fun badge(label: String, right: Float, top: Float, size: Float) {
    val width = textPaint(size, fonts.semibold, spacing = 0.1f).measureText(label) + size * 1.5f
    val rect = RectF(right - width, top, right, top + size * 1.9f)
    val radius = rect.height() / 2f
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    paint.color = CarbonChrono.withAlpha(CarbonChrono.OBSIDIAN, 0.84f)
    canvas.drawRoundRect(rect, radius, radius, paint)
    rim(rect, radius)
    text(label, rect.centerX(), rect.centerY() + size * 0.35f, size, fonts.semibold, metaColor,
      align = Paint.Align.CENTER, spacing = 0.1f)
  }

  private fun profile(x: Float, top: Float, width: Float, barHeight: Float, labelSize: Float) {
    val label = spec.profileLabel
    val barsTop = if (label == null) top else top + labelSize * 1.5f
    if (label != null) {
      text(ellipsize(label, width, labelSize, fonts.medium), x, top + labelSize * 0.8f, labelSize, fonts.medium,
        labelColor, spacing = 0.08f)
    }
    val bars = spec.profileBars
    val pitch = width / bars.size
    val barW = min(pitch * 0.56f, barHeight * 0.5f)
    val paint = Paint(Paint.ANTI_ALIAS_FLAG)
    if (sticker) paint.setShadowLayer(6f, 0f, 2f, 0xB3000000.toInt())
    bars.forEachIndexed { i, bar ->
      val tall = barHeight * (0.1f + 0.9f * bar.norm)
      val left = x + i * pitch
      paint.color = bar.color
      canvas.drawRoundRect(
        RectF(left, barsTop + barHeight - tall, left + barW, barsTop + barHeight), barW * 0.36f, barW * 0.36f, paint
      )
    }
  }

  /** Up to four headline numbers, with the quieter secondary readings beneath them. */
  private inner class Stats(private val valueSize: Float, private val columns: Int) {
    private val labelSize = valueSize * 0.34f
    private val rowH = valueSize * 1.72f
    private val shown = spec.stats.take(4)
    private val rows = (shown.size + columns - 1) / columns
    private val extras = spec.secondaryPills.take(4)
    private val extraSize = valueSize * 0.5f

    fun height(): Float = rows * rowH + if (extras.isEmpty()) 0f else valueSize * 0.3f + extraSize * 1.45f

    fun draw(x: Float, top: Float, width: Float) {
      val colW = width / columns
      shown.forEachIndexed { i, stat ->
        cell(stat, x + (i % columns) * colW, top + (i / columns) * rowH, colW - valueSize * 0.28f)
      }
      if (extras.isEmpty()) return
      val lineY = top + rows * rowH + valueSize * 0.04f
      if (!sticker) fill(RectF(x, lineY, x + width, lineY + 1.6f), CarbonChrono.withAlpha(CarbonChrono.WHITE, 0.1f))
      extras(x, lineY + valueSize * 0.26f + extraSize * 0.9f, width)
    }

    private fun cell(stat: CardStat, x: Float, top: Float, width: Float) {
      val unit = if (stat.unit.isBlank()) "" else " ${stat.unit}"
      fun span(size: Float) = textPaint(size, fonts.semibold).measureText(stat.value) +
        textPaint(size * 0.46f, fonts.medium).measureText(unit)
      val size = min(valueSize, valueSize * width / span(valueSize)).coerceAtLeast(valueSize * 0.5f)
      val baseline = top + valueSize * 0.8f
      text(stat.value, x, baseline, size, fonts.semibold, stat.accentColor ?: CarbonChrono.WHITE)
      if (unit.isNotEmpty()) {
        text(unit, x + textPaint(size, fonts.semibold).measureText(stat.value), baseline, size * 0.46f, fonts.medium, metaColor)
      }
      text(ellipsize(stat.label, width, labelSize, fonts.medium), x, baseline + labelSize * 1.45f, labelSize,
        fonts.medium, labelColor, spacing = 0.05f)
    }

    /** Shrinks the whole row when it runs long, so no reading the rider asked for goes missing. */
    private fun extras(x: Float, baseline: Float, width: Float) {
      fun valueOf(stat: CardStat) = if (stat.unit.isBlank()) stat.value else "${stat.value} ${stat.unit}"
      fun labelW(stat: CardStat, size: Float) =
        textPaint(size * 0.72f, fonts.medium, spacing = 0.05f).measureText(stat.label) + size * 0.4f
      fun valueW(stat: CardStat, size: Float) =
        textPaint(size, fonts.semibold).measureText(valueOf(stat)) + size * 1.1f
      val needed = extras.sumOf { (labelW(it, extraSize) + valueW(it, extraSize)).toDouble() }.toFloat() - extraSize * 1.1f
      val size = min(extraSize, extraSize * width / needed)
      var left = x
      for (stat in extras) {
        text(stat.label, left, baseline, size * 0.72f, fonts.medium, labelColor, spacing = 0.05f)
        left += labelW(stat, size)
        text(valueOf(stat), left, baseline, size, fonts.semibold, stat.accentColor ?: CarbonChrono.WHITE)
        left += valueW(stat, size)
      }
    }
  }

  private companion object {
    const val INK = 0xFF07080A.toInt()
    const val TITLE_SPACING = -0.02f
  }
}
