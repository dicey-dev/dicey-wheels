package com.diceydev.obdbluetooth

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.media.ExifInterface
import android.net.Uri
import android.text.TextPaint
import android.text.TextUtils
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import kotlin.math.max
import kotlin.math.min

/**
 * Renders high-resolution Obsidian Ice Strava-style share cards (1080x1920 IG Story &
 * 1200x675 X Post) in obsidian, photo-overlay, or transparent sticker modes.
 */
object RideShareCardRenderer {
  private const val BG_OBSIDIAN = 0xFF080A0F.toInt()
  private const val SURFACE_CARD = 0xDC11141C.toInt()
  private const val SURFACE_PILL = 0xE61A1F2B.toInt()
  private const val BORDER_SUBTLE = 0xFF242B3A.toInt()
  private const val TEXT_PRIMARY = 0xFFF4F6FA.toInt()
  private const val TEXT_SECONDARY = 0xFFA0AABF.toInt()
  private const val TEXT_MUTED = 0xFF8190A8.toInt()
  private const val ACCENT_CYAN = 0xFF38BDF8.toInt()
  private const val ACCENT_RED = 0xFFF43F5E.toInt()
  private const val ACCENT_GREEN = 0xFF22C55E.toInt()
  private const val ACCENT_GOLD = 0xFFFACC15.toInt()
  private const val ACCENT_PURPLE = 0xFF818CF8.toInt()

  data class RoutePoint(
    val x: Float,
    val y: Float,
    val color: Int,
    val segment: Int,
    val highlight: Boolean
  )

  data class CardStat(
    val label: String,
    val value: String,
    val unit: String,
    val accentColor: Int?
  )

  fun renderToCacheFile(context: Context, specJson: String): File {
    val spec = JSONObject(specJson)
    val format = spec.optString("format", "ig_story")
    val style = spec.optString("style", "obsidian")
    val width = spec.optInt("width", if (format == "x_post") 1200 else 1080).coerceIn(320, 2160)
    val height = spec.optInt("height", if (format == "x_post") 675 else 1920).coerceIn(320, 2400)
    val title = spec.optString("title", "Motorcycle Ride")
    val dateLabel = spec.optString("dateLabel", "")
    val bikeLabel = spec.optString("bikeLabel", "Triumph Scrambler 400X")
    val brandLabel = spec.optString("brandLabel", "DICEY WHEELS")
    val isSimulated = spec.optBoolean("isSimulated", false)
    val photoUri = spec.optString("backgroundPhotoUri", "").takeIf { it.isNotBlank() && it != "null" }

    val routePoints = parseRoutePoints(spec.optJSONArray("routePoints"))
    val primaryStats = parseStats(spec.optJSONArray("stats"))
    val secondaryPills = parseStats(spec.optJSONArray("secondaryPills"))

    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    val isTransparent = style == "transparent"

    when (style) {
      "transparent" -> canvas.drawColor(Color.TRANSPARENT)
      "photo" -> {
        val drewPhoto = photoUri != null && drawPhotoBackground(context, canvas, width, height, photoUri)
        if (!drewPhoto) drawObsidianBackground(canvas, width, height, format)
        else drawPhotoScrim(canvas, width, height, format)
      }
      else -> drawObsidianBackground(canvas, width, height, format)
    }

    if (format == "x_post") {
      drawXPostLayout(
        canvas, width, height, isTransparent, title, dateLabel, bikeLabel, brandLabel,
        isSimulated, routePoints, primaryStats, secondaryPills
      )
    } else {
      drawIgStoryLayout(
        canvas, width, height, isTransparent, title, dateLabel, bikeLabel, brandLabel,
        isSimulated, routePoints, primaryStats, secondaryPills
      )
    }

    val dir = File(context.cacheDir, "share_cards").apply { mkdirs() }
    cleanupOldCards(dir)
    val outFile = File(dir, "dicey-wheels-${format}-${System.currentTimeMillis()}.png")
    FileOutputStream(outFile).use { fos ->
      bitmap.compress(Bitmap.CompressFormat.PNG, 100, fos)
    }
    bitmap.recycle()
    return outFile
  }

  private fun cleanupOldCards(dir: File) {
    val files = dir.listFiles { f -> f.name.startsWith("dicey-wheels-") && f.name.endsWith(".png") }
      ?.sortedByDescending { it.lastModified() } ?: return
    files.drop(6).forEach { runCatching { it.delete() } }
  }

  private fun parseColorSafe(hex: String?, fallback: Int): Int {
    if (hex.isNullOrBlank() || hex == "null") return fallback
    return runCatching { Color.parseColor(hex) }.getOrDefault(fallback)
  }

  private fun parseRoutePoints(arr: JSONArray?): List<RoutePoint> {
    if (arr == null) return emptyList()
    val list = ArrayList<RoutePoint>(arr.length())
    for (i in 0 until arr.length()) {
      val obj = arr.optJSONObject(i) ?: continue
      list.add(
        RoutePoint(
          x = obj.optDouble("x", 0.5).toFloat().coerceIn(0f, 1f),
          y = obj.optDouble("y", 0.5).toFloat().coerceIn(0f, 1f),
          color = parseColorSafe(obj.optString("color"), ACCENT_CYAN),
          segment = obj.optInt("segment", 0),
          highlight = obj.optBoolean("highlight", false)
        )
      )
    }
    return list
  }

  private fun parseStats(arr: JSONArray?): List<CardStat> {
    if (arr == null) return emptyList()
    val list = ArrayList<CardStat>(arr.length())
    for (i in 0 until arr.length()) {
      val obj = arr.optJSONObject(i) ?: continue
      val accentStr = obj.optString("accentColor", "")
      list.add(
        CardStat(
          label = obj.optString("label", ""),
          value = obj.optString("value", "—"),
          unit = obj.optString("unit", ""),
          accentColor = accentStr.takeIf { it.isNotBlank() && it != "null" }?.let { parseColorSafe(it, TEXT_PRIMARY) }
        )
      )
    }
    return list
  }

  private fun drawObsidianBackground(canvas: Canvas, w: Int, h: Int, format: String) {
    canvas.drawColor(BG_OBSIDIAN)

    // Subtle radial glacial cyan glow centered behind the route area
    val cx = if (format == "x_post") w * 0.28f else w * 0.5f
    val cy = if (format == "x_post") h * 0.50f else h * 0.42f
    val radius = max(w, h) * 0.55f
    val glow = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      shader = RadialGradient(
        cx, cy, radius,
        intArrayOf(0x2838BDF8, 0x10818CF8, 0x00080A0F),
        floatArrayOf(0f, 0.48f, 1f),
        Shader.TileMode.CLAMP
      )
    }
    canvas.drawRect(0f, 0f, w.toFloat(), h.toFloat(), glow)

    // Ultra-subtle dark grid lines for technical map-sheet texture
    val grid = Paint().apply {
      color = 0x1A242B3A
      strokeWidth = 1.5f
    }
    val step = if (format == "x_post") 64f else 90f
    var x = step
    while (x < w) {
      canvas.drawLine(x, 0f, x, h.toFloat(), grid)
      x += step
    }
    var y = step
    while (y < h) {
      canvas.drawLine(0f, y, w.toFloat(), y, grid)
      y += step
    }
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

    val degrees = when (orientation) {
      ExifInterface.ORIENTATION_ROTATE_90 -> 90f
      ExifInterface.ORIENTATION_ROTATE_180 -> 180f
      ExifInterface.ORIENTATION_ROTATE_270 -> 270f
      else -> 0f
    }
    if (degrees == 0f) return decoded
    val rotated = Bitmap.createBitmap(
      decoded, 0, 0, decoded.width, decoded.height,
      Matrix().apply { postRotate(degrees) }, true
    )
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

  private fun drawPhotoScrim(canvas: Canvas, w: Int, h: Int, format: String) {
    val paint = Paint()
    if (format == "x_post") {
      paint.shader = LinearGradient(
        0f, 0f, w.toFloat(), 0f,
        intArrayOf(0x99080A0F.toInt(), 0x80080A0F.toInt(), 0xD8080A0F.toInt()),
        floatArrayOf(0f, 0.45f, 1f),
        Shader.TileMode.CLAMP
      )
    } else {
      paint.shader = LinearGradient(
        0f, 0f, 0f, h.toFloat(),
        intArrayOf(0xC8080A0F.toInt(), 0x38080A0F, 0x48080A0F, 0xE6080A0F.toInt()),
        floatArrayOf(0f, 0.25f, 0.58f, 1f),
        Shader.TileMode.CLAMP
      )
    }
    canvas.drawRect(0f, 0f, w.toFloat(), h.toFloat(), paint)
  }

  private fun drawIgStoryLayout(
    canvas: Canvas,
    w: Int,
    h: Int,
    isTransparent: Boolean,
    title: String,
    dateLabel: String,
    bikeLabel: String,
    brandLabel: String,
    isSimulated: Boolean,
    routePoints: List<RoutePoint>,
    primaryStats: List<CardStat>,
    secondaryPills: List<CardStat>
  ) {
    val padX = 76f
    val contentW = w - padX * 2f

    // Top badge row (kept below IG Story top header safe zone ~140px)
    var cursorY = 158f
    var pillX = padX
    pillX = drawBadgePill(canvas, pillX, cursorY, bikeLabel.uppercase(), ACCENT_CYAN, isTransparent, 22f)
    if (isSimulated) {
      drawBadgePill(canvas, pillX + 16f, cursorY, "SAMPLE", ACCENT_PURPLE, isTransparent, 22f)
    }

    // Ride title
    cursorY += 102f
    val titlePaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
      color = TEXT_PRIMARY
      textSize = 62f
      typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
      if (isTransparent) setShadowLayer(12f, 0f, 4f, 0xCC000000.toInt())
    }
    val clippedTitle = TextUtils.ellipsize(title, titlePaint, contentW, TextUtils.TruncateAt.END).toString()
    canvas.drawText(clippedTitle, padX, cursorY, titlePaint)

    // Date subtitle
    cursorY += 48f
    val datePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = if (isTransparent) 0xFFE2E8F0.toInt() else TEXT_SECONDARY
      textSize = 30f
      typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.NORMAL)
      if (isTransparent) setShadowLayer(8f, 0f, 2f, 0xCC000000.toInt())
    }
    canvas.drawText(dateLabel, padX, cursorY, datePaint)

    // Center hero route box
    val routeRect = RectF(padX, 370f, w - padX, 1140f)
    drawRouteHero(canvas, routeRect, routePoints, isTransparent, strokeScale = 1.0f)

    // Bottom stats container (kept above IG Story reply bar safe zone ~180px from bottom)
    val cardTop = 1190f
    val cardBottom = 1715f
    val cardRect = RectF(padX, cardTop, w - padX, cardBottom)
    if (!isTransparent) {
      val cardPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = SURFACE_CARD }
      val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = BORDER_SUBTLE
        style = Paint.Style.STROKE
        strokeWidth = 2f
      }
      canvas.drawRoundRect(cardRect, 36f, 36f, cardPaint)
      canvas.drawRoundRect(cardRect, 36f, 36f, borderPaint)
    }

    // Primary 2x2 stat grid
    val innerPadX = if (isTransparent) 0f else 48f
    val innerTop = cardTop + (if (isTransparent) 20f else 48f)
    val gridW = cardRect.width() - innerPadX * 2f
    val colW = gridW / 2f
    val rowH = 166f
    primaryStats.take(4).forEachIndexed { idx, stat ->
      val col = idx % 2
      val row = idx / 2
      val x = cardRect.left + innerPadX + col * colW
      val y = innerTop + row * rowH
      drawStatCell(canvas, x, y, colW - 20f, stat, valueSize = 72f, labelSize = 23f, isTransparent = isTransparent)
    }

    // Divider + secondary pills row
    if (secondaryPills.isNotEmpty()) {
      val pillRowY = innerTop + rowH * (if (primaryStats.size > 2) 2 else 1) + 18f
      if (!isTransparent) {
        val divPaint = Paint().apply {
          color = BORDER_SUBTLE
          strokeWidth = 1.5f
        }
        canvas.drawLine(cardRect.left + innerPadX, pillRowY - 20f, cardRect.right - innerPadX, pillRowY - 20f, divPaint)
      }
      drawSecondaryRow(canvas, cardRect.left + innerPadX, pillRowY + 12f, gridW, secondaryPills, fontSize = 26f, isTransparent = isTransparent)
    }

    // Footer brand mark
    drawBrandFooter(canvas, padX, 1796f, brandLabel, isTransparent, scale = 1.0f)
  }

  private fun drawXPostLayout(
    canvas: Canvas,
    w: Int,
    h: Int,
    isTransparent: Boolean,
    title: String,
    dateLabel: String,
    bikeLabel: String,
    brandLabel: String,
    isSimulated: Boolean,
    routePoints: List<RoutePoint>,
    primaryStats: List<CardStat>,
    secondaryPills: List<CardStat>
  ) {
    val pad = 48f
    val leftBox = RectF(pad, pad, w * 0.48f, h - pad)
    if (!isTransparent) {
      val panelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xB811141C.toInt() }
      val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = BORDER_SUBTLE
        style = Paint.Style.STROKE
        strokeWidth = 1.5f
      }
      canvas.drawRoundRect(leftBox, 28f, 28f, panelPaint)
      canvas.drawRoundRect(leftBox, 28f, 28f, borderPaint)
    }
    val insetRoute = RectF(leftBox.left + 32f, leftBox.top + 32f, leftBox.right - 32f, leftBox.bottom - 32f)
    drawRouteHero(canvas, insetRoute, routePoints, isTransparent, strokeScale = 0.82f)

    // Right column: metadata + stats + footer
    val rx = w * 0.525f
    val rw = w - rx - pad

    var cy = pad + 8f
    val nextX = drawBadgePill(canvas, rx, cy, bikeLabel.uppercase(), ACCENT_CYAN, isTransparent, 17f)
    if (isSimulated) {
      drawBadgePill(canvas, nextX + 12f, cy, "SAMPLE", ACCENT_PURPLE, isTransparent, 17f)
    }

    cy += 76f
    val titlePaint = TextPaint(Paint.ANTI_ALIAS_FLAG).apply {
      color = TEXT_PRIMARY
      textSize = 44f
      typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
      if (isTransparent) setShadowLayer(10f, 0f, 3f, 0xCC000000.toInt())
    }
    val clippedTitle = TextUtils.ellipsize(title, titlePaint, rw, TextUtils.TruncateAt.END).toString()
    canvas.drawText(clippedTitle, rx, cy, titlePaint)

    cy += 34f
    val datePaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = if (isTransparent) 0xFFE2E8F0.toInt() else TEXT_SECONDARY
      textSize = 21f
      if (isTransparent) setShadowLayer(6f, 0f, 2f, 0xCC000000.toInt())
    }
    canvas.drawText(dateLabel, rx, cy, datePaint)

    // 2x2 Primary Stats
    val gridTop = cy + 44f
    val colW = rw / 2f
    val rowH = 124f
    primaryStats.take(4).forEachIndexed { idx, stat ->
      val col = idx % 2
      val row = idx / 2
      drawStatCell(
        canvas,
        rx + col * colW,
        gridTop + row * rowH,
        colW - 12f,
        stat,
        valueSize = 52f,
        labelSize = 17f,
        isTransparent = isTransparent
      )
    }

    // Secondary pills
    if (secondaryPills.isNotEmpty()) {
      val pillY = gridTop + rowH * (if (primaryStats.size > 2) 2 else 1) + 12f
      drawSecondaryRow(canvas, rx, pillY, rw, secondaryPills, fontSize = 19f, isTransparent = isTransparent)
    }

    // Brand footer aligned bottom right/left of right column
    drawBrandFooter(canvas, rx, h - pad - 8f, brandLabel, isTransparent, scale = 0.78f)
  }

  private fun drawRouteHero(
    canvas: Canvas,
    bounds: RectF,
    points: List<RoutePoint>,
    isTransparent: Boolean,
    strokeScale: Float
  ) {
    if (points.size < 2) {
      val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = TEXT_MUTED
        textSize = 28f * strokeScale
        textAlign = Paint.Align.CENTER
      }
      canvas.drawText("TELEMETRY RIDE", bounds.centerX(), bounds.centerY(), paint)
      return
    }

    val pad = 34f * strokeScale
    val boxSize = min(bounds.width() - pad * 2f, bounds.height() - pad * 2f)
    val left = bounds.centerX() - boxSize / 2f
    val top = bounds.centerY() - boxSize / 2f

    fun sx(p: RoutePoint) = left + p.x * boxSize
    fun sy(p: RoutePoint) = top + p.y * boxSize

    // Build whole-route path respecting segmentIndex breaks for glow & casing passes
    val fullPath = Path()
    for (i in points.indices) {
      val px = sx(points[i])
      val py = sy(points[i])
      if (i == 0 || points[i].segment != points[i - 1].segment) {
        fullPath.moveTo(px, py)
      } else {
        fullPath.lineTo(px, py)
      }
    }

    // Ambient glow pass
    val glowPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeCap = Paint.Cap.ROUND
      strokeJoin = Paint.Join.ROUND
      strokeWidth = 28f * strokeScale
      color = 0x3038BDF8
    }
    canvas.drawPath(fullPath, glowPaint)

    // Dark outer casing for maximum contrast over photos or transparent backdrops
    val casingPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeCap = Paint.Cap.ROUND
      strokeJoin = Paint.Join.ROUND
      strokeWidth = 17f * strokeScale
      color = if (isTransparent) 0xB8080A0F.toInt() else 0xDC080A0F.toInt()
    }
    canvas.drawPath(fullPath, casingPaint)

    // Colored speed-heatmap / cyan / white segments
    val segPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeCap = Paint.Cap.ROUND
      strokeJoin = Paint.Join.ROUND
      strokeWidth = 10.5f * strokeScale
    }
    for (i in 1 until points.size) {
      val a = points[i - 1]
      val b = points[i]
      if (a.segment != b.segment) continue
      segPaint.color = b.color
      canvas.drawLine(sx(a), sy(a), sx(b), sy(b), segPaint)
    }

    // Highlight dots
    val dotStroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = 3.5f * strokeScale
      color = BG_OBSIDIAN
    }
    val dotFill = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }
    for (p in points) {
      if (!p.highlight) continue
      val px = sx(p)
      val py = sy(p)
      dotFill.color = ACCENT_GOLD
      canvas.drawCircle(px, py, 9f * strokeScale, dotFill)
      canvas.drawCircle(px, py, 9f * strokeScale, dotStroke)
    }

    // Start (green) & finish (cyan) markers
    val start = points.first()
    val end = points.last()
    dotFill.color = ACCENT_GREEN
    canvas.drawCircle(sx(start), sy(start), 11f * strokeScale, dotFill)
    canvas.drawCircle(sx(start), sy(start), 11f * strokeScale, dotStroke)

    dotFill.color = ACCENT_CYAN
    canvas.drawCircle(sx(end), sy(end), 12.5f * strokeScale, dotFill)
    canvas.drawCircle(sx(end), sy(end), 12.5f * strokeScale, dotStroke)
  }

  private fun drawBadgePill(
    canvas: Canvas,
    x: Float,
    topY: Float,
    text: String,
    accent: Int,
    isTransparent: Boolean,
    textSizePx: Float
  ): Float {
    val tp = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = accent
      textSize = textSizePx
      typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
      letterSpacing = 0.08f
    }
    val bounds = Rect()
    tp.getTextBounds(text, 0, text.length, bounds)
    val padH = textSizePx * 0.9f
    val pillH = textSizePx * 2.15f
    val pillW = bounds.width() + padH * 2f
    val rect = RectF(x, topY, x + pillW, topY + pillH)

    val bg = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = if (isTransparent) 0xB8080A0F.toInt() else SURFACE_PILL
    }
    val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = (accent and 0x00FFFFFF) or 0x77000000
      style = Paint.Style.STROKE
      strokeWidth = 2f
    }
    canvas.drawRoundRect(rect, pillH / 2f, pillH / 2f, bg)
    canvas.drawRoundRect(rect, pillH / 2f, pillH / 2f, stroke)

    val textY = rect.centerY() - (tp.descent() + tp.ascent()) / 2f
    canvas.drawText(text, x + padH, textY, tp)
    return x + pillW
  }

  private fun drawStatCell(
    canvas: Canvas,
    x: Float,
    topY: Float,
    maxWidth: Float,
    stat: CardStat,
    valueSize: Float,
    labelSize: Float,
    isTransparent: Boolean
  ) {
    val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = if (isTransparent) 0xFFCBD5E1.toInt() else TEXT_MUTED
      textSize = labelSize
      typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
      letterSpacing = 0.09f
      if (isTransparent) setShadowLayer(8f, 0f, 2f, 0xCC000000.toInt())
    }
    canvas.drawText(stat.label, x, topY + labelSize, labelPaint)

    val valPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = stat.accentColor ?: TEXT_PRIMARY
      textSize = valueSize
      typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
      fontFeatureSettings = "tnum"
      if (isTransparent) setShadowLayer(12f, 0f, 4f, 0xDD000000.toInt())
    }
    val unitPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = if (isTransparent) 0xFFE2E8F0.toInt() else TEXT_SECONDARY
      textSize = valueSize * 0.38f
      typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
      if (isTransparent) setShadowLayer(8f, 0f, 2f, 0xCC000000.toInt())
    }

    val unitWidth = if (stat.unit.isNotBlank()) unitPaint.measureText(" ${stat.unit}") else 0f
    var currentSize = valueSize
    while (valPaint.measureText(stat.value) + unitWidth > maxWidth && currentSize > valueSize * 0.62f) {
      currentSize -= 3f
      valPaint.textSize = currentSize
    }

    val baseY = topY + labelSize + currentSize + 14f
    canvas.drawText(stat.value, x, baseY, valPaint)
    if (stat.unit.isNotBlank()) {
      canvas.drawText(" ${stat.unit}", x + valPaint.measureText(stat.value), baseY - 2f, unitPaint)
    }
  }

  private fun drawSecondaryRow(
    canvas: Canvas,
    startX: Float,
    topY: Float,
    maxWidth: Float,
    pills: List<CardStat>,
    fontSize: Float,
    isTransparent: Boolean
  ) {
    var cx = startX
    val gap = fontSize * 0.9f
    for (pill in pills) {
      val labelPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = if (isTransparent) 0xFFCBD5E1.toInt() else TEXT_MUTED
        textSize = fontSize * 0.72f
        typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        letterSpacing = 0.06f
        if (isTransparent) setShadowLayer(6f, 0f, 2f, 0xCC000000.toInt())
      }
      val valPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        color = pill.accentColor ?: TEXT_PRIMARY
        textSize = fontSize
        typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        fontFeatureSettings = "tnum"
        if (isTransparent) setShadowLayer(8f, 0f, 3f, 0xCC000000.toInt())
      }
      val valueText = if (pill.unit.isNotBlank()) "${pill.value} ${pill.unit}" else pill.value
      val blockW = max(labelPaint.measureText(pill.label), valPaint.measureText(valueText))
      if (cx > startX && cx + blockW > startX + maxWidth) break
      canvas.drawText(pill.label, cx, topY + fontSize * 0.72f, labelPaint)
      canvas.drawText(valueText, cx, topY + fontSize * 1.95f, valPaint)
      cx += blockW + gap * 1.6f
    }
  }

  private fun drawBrandFooter(
    canvas: Canvas,
    x: Float,
    baselineY: Float,
    brandLabel: String,
    isTransparent: Boolean,
    scale: Float
  ) {
    // Minimal tachometer arc emblem matching the Obsidian Ice icon
    val r = 17f * scale
    val cx = x + r
    val cy = baselineY - r * 0.55f
    val arcRect = RectF(cx - r, cy - r, cx + r, cy + r)
    val arcPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeWidth = 4.5f * scale
      strokeCap = Paint.Cap.ROUND
      color = ACCENT_CYAN
    }
    canvas.drawArc(arcRect, 145f, 185f, false, arcPaint)
    arcPaint.color = ACCENT_RED
    canvas.drawArc(arcRect, 342f, 48f, false, arcPaint)

    val textPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = if (isTransparent) 0xFFE2E8F0.toInt() else TEXT_SECONDARY
      textSize = 25f * scale
      typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
      letterSpacing = 0.16f
      if (isTransparent) setShadowLayer(8f, 0f, 2f, 0xCC000000.toInt())
    }
    canvas.drawText(brandLabel, x + r * 2f + 16f * scale, baselineY, textPaint)
  }
}
