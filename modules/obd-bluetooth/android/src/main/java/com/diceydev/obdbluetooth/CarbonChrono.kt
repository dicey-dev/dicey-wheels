package com.diceydev.obdbluetooth

import android.content.Context
import android.graphics.Path
import android.graphics.Typeface
import androidx.core.content.res.ResourcesCompat
import kotlin.math.cos
import kotlin.math.sin

/** Carbon Chrono colours shared by the floating HUD and the ride share cards. */
internal object CarbonChrono {
  const val OBSIDIAN = 0xFF0D1117.toInt()
  const val CASING = 0xFF05070A.toInt()
  const val WHITE = 0xFFFFFFFF.toInt()
  const val EMERALD = 0xFF34D399.toInt()
  const val GOLD = 0xFFF59E0B.toInt()
  const val GOLD_BRIGHT = 0xFFFBBF24.toInt()
  const val CRIMSON = 0xFFEF4444.toInt()
  const val ORANGE = 0xFFF97316.toInt()
  const val SLATE = 0xFF8E98A8.toInt()
  const val SLATE_LIGHT = 0xFFAEB7C4.toInt()

  fun withAlpha(color: Int, alpha: Float): Int =
    (color and 0x00FFFFFF) or ((alpha.coerceIn(0f, 1f) * 255f + 0.5f).toInt() shl 24)

  /** A five-point star with softly tucked inner corners, centred on ([cx], [cy]). */
  fun starPath(cx: Float, cy: Float, radius: Float): Path {
    val path = Path()
    for (i in 0 until 10) {
      val r = if (i % 2 == 0) radius else radius * 0.46f
      val angle = Math.PI * (i / 5.0 - 0.5)
      val x = cx + r * cos(angle).toFloat()
      val y = cy + r * sin(angle).toFloat()
      if (i == 0) path.moveTo(x, y) else path.lineTo(x, y)
    }
    path.close()
    return path
  }
}

/** Barlow (SIL OFL 1.1), falling back to the system sans when resources are unavailable. */
internal class BarlowFonts(context: Context) {
  val regular: Typeface = load(context, R.font.barlow_regular, Typeface.NORMAL)
  val medium: Typeface = load(context, R.font.barlow_medium, Typeface.NORMAL)
  val semibold: Typeface = load(context, R.font.barlow_semibold, Typeface.BOLD)
  val bold: Typeface = load(context, R.font.barlow_bold, Typeface.BOLD)

  private fun load(context: Context, id: Int, fallbackStyle: Int): Typeface =
    runCatching { ResourcesCompat.getFont(context, id) }.getOrNull()
      ?: Typeface.create(Typeface.SANS_SERIF, fallbackStyle)
}
