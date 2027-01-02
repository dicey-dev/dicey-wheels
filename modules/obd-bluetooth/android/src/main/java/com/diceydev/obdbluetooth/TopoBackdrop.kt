package com.diceydev.obdbluetooth

import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Shader
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.sin

/** Invented contour lines and lanes, drawn when no street tiles are available. Not real geography. */
internal object TopoBackdrop {
  private const val CELL = 15f
  private const val LEVELS = 15

  fun draw(canvas: Canvas, w: Float, h: Float, seed: Int) {
    canvas.drawColor(0xFF0B0F14.toInt())
    val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    fill.shader = RadialGradient(
      w * 0.62f, h * 0.3f, max(w, h) * 0.6f, intArrayOf(0x3A1E3A3A, 0x140F2630, 0), null, Shader.TileMode.CLAMP
    )
    canvas.drawRect(0f, 0f, w, h, fill)
    drawContours(canvas, w, h, seed)
    drawLanes(canvas, w, h, seed)
  }

  private fun drawContours(canvas: Canvas, w: Float, h: Float, seed: Int) {
    val cols = (w / CELL).toInt() + 2
    val rows = (h / CELL).toInt() + 2
    val height = Array(rows) { r -> FloatArray(cols) { c -> terrain(c * CELL / 330f, r * CELL / 330f, seed) } }
    val minor = Path()
    val index = Path()
    for (level in 1 until LEVELS) {
      val target = level / LEVELS.toFloat()
      val path = if (level % 4 == 0) index else minor
      for (r in 0 until rows - 1) for (c in 0 until cols - 1) {
        traceCell(path, c, r, height[r][c], height[r][c + 1], height[r + 1][c + 1], height[r + 1][c], target)
      }
    }
    val line = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    line.color = 0x12FFFFFF
    line.strokeWidth = 1.6f
    canvas.drawPath(minor, line)
    line.color = 0x21FFFFFF
    line.strokeWidth = 2f
    canvas.drawPath(index, line)
  }

  /** Marching squares: joins the points where the cell's edges cross [target]. */
  private fun traceCell(path: Path, c: Int, r: Int, a: Float, b: Float, d: Float, e: Float, target: Float) {
    val x = c * CELL
    val y = r * CELL
    var open = false
    fun cross(from: Float, to: Float, x0: Float, y0: Float, dx: Float, dy: Float) {
      if ((from < target) == (to < target)) return
      val t = (target - from) / (to - from) * CELL
      if (open) path.lineTo(x0 + dx * t, y0 + dy * t) else path.moveTo(x0 + dx * t, y0 + dy * t)
      open = !open
    }
    cross(a, b, x, y, 1f, 0f)
    cross(b, d, x + CELL, y, 0f, 1f)
    cross(d, e, x + CELL, y + CELL, -1f, 0f)
    cross(e, a, x, y + CELL, 0f, -1f)
  }

  private fun drawLanes(canvas: Canvas, w: Float, h: Float, seed: Int) {
    val lanes = Path()
    val roads = Path()
    val phase = (seed and 0xFF) / 40f
    fun lane(path: Path, across: Boolean, at: Float, bend: Float) {
      val length = if (across) w else h
      var t = -40f
      var started = false
      while (t <= length + 40f) {
        val drift = at + t * 0.16f + bend * sin(t / 210f + phase + at / 170f)
        val px = if (across) t else drift
        val py = if (across) drift else t
        if (started) path.lineTo(px, py) else path.moveTo(px, py)
        started = true
        t += 24f
      }
    }
    var at = -h * 0.1f
    var i = 0
    while (at < h) {
      lane(if (i++ % 3 == 1) roads else lanes, true, at, 26f)
      at += 158f
    }
    at = -w * 0.2f
    i = 0
    while (at < w) {
      lane(if (i++ % 3 == 2) roads else lanes, false, at, 34f)
      at += 176f
    }
    val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      style = Paint.Style.STROKE
      strokeJoin = Paint.Join.ROUND
    }
    fun paint(path: Path, color: Int, width: Float) {
      stroke.color = color
      stroke.strokeWidth = width
      canvas.drawPath(path, stroke)
    }
    paint(lanes, 0xFF18202A.toInt(), 3f)
    paint(roads, 0xFF07090C.toInt(), 11f)
    paint(roads, 0xFF1F2935.toInt(), 6.5f)
  }

  /** Three octaves of value noise in 0..1. */
  private fun terrain(x: Float, y: Float, seed: Int): Float =
    (noise(x, y, seed) * 0.62f + noise(x * 2.1f, y * 2.1f, seed + 17) * 0.27f +
      noise(x * 4.3f, y * 4.3f, seed + 41) * 0.11f)

  private fun noise(x: Float, y: Float, seed: Int): Float {
    val xi = floor(x).toInt()
    val yi = floor(y).toInt()
    fun ease(t: Float) = t * t * (3f - 2f * t)
    val u = ease(x - xi)
    val v = ease(y - yi)
    val top = corner(xi, yi, seed) * (1 - u) + corner(xi + 1, yi, seed) * u
    val bottom = corner(xi, yi + 1, seed) * (1 - u) + corner(xi + 1, yi + 1, seed) * u
    return top * (1 - v) + bottom * v
  }

  private fun corner(x: Int, y: Int, seed: Int): Float {
    var n = x * 374761393 + y * 668265263 + seed * 1274126177
    n = (n xor (n ushr 13)) * 1274126177
    return ((n xor (n ushr 16)) and 0xFFFF) / 65535f
  }
}
