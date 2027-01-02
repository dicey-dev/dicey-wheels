package com.diceydev.obdbluetooth

import android.animation.ArgbEvaluator
import android.annotation.SuppressLint
import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.widget.FrameLayout
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.min
import kotlin.math.roundToInt

/** What the capsule shows. Parsed from the JS overlay payload. */
internal data class HudState(
  val speed: String = "—",
  val unit: String = "km/h",
  val rpmFraction: Float = 0f,
  val shifting: Boolean = false,
  val light: Light = Light.IDLE,
  val canHighlight: Boolean = false,
  val highlightCount: Int = 0
) {
  enum class Light { IDLE, RECORDING, ALERT }

  companion object {
    fun from(data: Map<String, Any?>, hadBike: Boolean): HudState {
      val recording = data["recording"] == true && data["autoPaused"] != true && data["manualPaused"] != true
      val rpm = number(data["rpm"])
      val redline = number(data["redlineRpm"]).takeIf { it > 0f } ?: 9_500f
      val shiftAt = number(data["shiftLightRpm"])
      // Riding on without a bike link is normal for GPS-only rides, so only losing one is an alert.
      val alert = data["alert"] == true || (recording && hadBike && data["connected"] == false)
      return HudState(
        speed = data["speedText"] as? String ?: "—",
        unit = data["speedUnit"] as? String ?: "km/h",
        rpmFraction = (rpm / redline).coerceIn(0f, 1f),
        shifting = shiftAt > 0f && rpm >= shiftAt,
        light = if (alert) Light.ALERT else if (recording) Light.RECORDING else Light.IDLE,
        canHighlight = recording,
        highlightCount = number(data["highlightCount"]).toInt()
      )
    }

    private fun number(value: Any?): Float = (value as? Number)?.toFloat()?.takeIf { it.isFinite() } ?: 0f
  }
}

/**
 * The 158 x 54 dp floating capsule: speed on the left, highlight star on the right. It tells taps from
 * drags itself, and the two child views exist so TalkBack can find and press each side.
 */
@SuppressLint("ViewConstructor")
internal class HudCapsuleView(context: Context, private val listener: Listener) : FrameLayout(context) {
  interface Listener {
    fun onSpeedTap()
    fun onStarTap()
    fun onDragStart()
    fun onDrag(dx: Int, dy: Int, rawX: Float, rawY: Float)
    fun onDragEnd(rawX: Float, rawY: Float, cancelled: Boolean)
  }

  private val density = resources.displayMetrics.density
  private val fonts = BarlowFonts(context)
  private val blend = ArgbEvaluator()
  private val slop = ViewConfiguration.get(context).scaledTouchSlop

  private val speedZone = View(context).apply { setOnClickListener { listener.onSpeedTap() } }
  private val starZone = View(context).apply { setOnClickListener { listener.onStarTap() } }

  var state = HudState()
    set(value) {
      if (field == value) return
      field = value
      speedZone.contentDescription = "${value.speed} ${value.unit}. Open Dicey Wheels"
      starZone.contentDescription = "Mark highlight, ${value.highlightCount} saved"
      invalidate()
    }

  // Eased towards the state on every frame.
  private var bar = 0f
  private var heat = 0f
  private var frameAt = 0L
  private var flashAt = -FLASH_MS

  private val body = Paint(Paint.ANTI_ALIAS_FLAG)
  private val rim = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    style = Paint.Style.STROKE
    strokeWidth = dp(1f)
  }
  private val digits = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
    typeface = fonts.semibold
    color = CarbonChrono.WHITE
    fontFeatureSettings = "tnum"
  }
  private val unitText = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
    typeface = fonts.medium
    color = CarbonChrono.SLATE_LIGHT
  }
  private val rect = RectF()
  private val star: Path = CarbonChrono.starPath(dp(STAR_X + STAR_W / 2f), dp(HEIGHT / 2f + 0.5f), dp(10f))

  init {
    setWillNotDraw(false)
    addView(speedZone, LayoutParams(dp(LEFT_W).roundToInt(), LayoutParams.MATCH_PARENT))
    addView(starZone, LayoutParams(dp(WIDTH - LEFT_W).roundToInt(), LayoutParams.MATCH_PARENT).apply {
      leftMargin = dp(LEFT_W).roundToInt()
    })
    speedZone.contentDescription = "Open Dicey Wheels"
    starZone.contentDescription = "Mark highlight"
  }

  private fun dp(value: Float) = value * density

  fun flashStar() {
    flashAt = SystemClock.uptimeMillis()
    invalidate()
  }

  override fun onDraw(canvas: Canvas) {
    val now = SystemClock.uptimeMillis()
    val settled = ease(now)

    rect.set(0f, 0f, width.toFloat(), height.toFloat())
    val radius = dp(18f)
    body.color = CarbonChrono.withAlpha(CarbonChrono.OBSIDIAN, 0.92f)
    canvas.drawRoundRect(rect, radius, radius, body)
    rect.inset(rim.strokeWidth / 2, rim.strokeWidth / 2)
    rim.color = CarbonChrono.withAlpha(CarbonChrono.WHITE, 0.12f)
    canvas.drawRoundRect(rect, radius - rim.strokeWidth / 2, radius - rim.strokeWidth / 2, rim)

    drawLight(canvas, now)
    drawSpeed(canvas)
    drawRpm(canvas)
    val flashing = drawStar(canvas, now)

    when {
      !settled || flashing -> postInvalidateOnAnimation()
      // A slow pulse needs few frames, which spares the battery on a long ride.
      state.light != HudState.Light.IDLE -> postInvalidateDelayed(66L)
    }
  }

  /** Returns true once the bar has caught up with the latest reading. */
  private fun ease(now: Long): Boolean {
    val elapsed = (now - frameAt).coerceIn(0L, 100L)
    frameAt = now
    val step = 1f - exp(-elapsed / 90f)
    val heatTarget = if (state.shifting) 1f else 0f
    bar += (state.rpmFraction - bar) * step
    heat += (heatTarget - heat) * step
    val done = kotlin.math.abs(state.rpmFraction - bar) < 0.003f && kotlin.math.abs(heatTarget - heat) < 0.01f
    if (done) {
      bar = state.rpmFraction
      heat = heatTarget
    }
    return done
  }

  private fun drawLight(canvas: Canvas, now: Long) {
    val color = when (state.light) {
      HudState.Light.IDLE -> CarbonChrono.SLATE
      HudState.Light.RECORDING -> CarbonChrono.CRIMSON
      HudState.Light.ALERT -> CarbonChrono.ORANGE
    }
    val x = dp(14.5f)
    val y = dp(22f)
    if (state.light != HudState.Light.IDLE) {
      val pulse = (0.5 - 0.5 * cos(now % PULSE_MS / PULSE_MS.toDouble() * 2 * PI)).toFloat()
      body.color = CarbonChrono.withAlpha(color, 0.34f * pulse)
      canvas.drawCircle(x, y, dp(3.2f + 3f * pulse), body)
    }
    body.color = color
    canvas.drawCircle(x, y, dp(3.2f), body)
  }

  private fun drawSpeed(canvas: Canvas) {
    val left = dp(SPEED_X)
    val room = dp(LEFT_W - 4f) - left
    val fontScale = resources.configuration.fontScale.coerceIn(1f, 1.15f)
    digits.textSize = dp(24f) * fontScale
    unitText.textSize = dp(11f) * fontScale
    val gap = dp(3f)
    // Three digits with a long unit shrink to stay clear of the star.
    val needed = digits.measureText(state.speed) + gap + unitText.measureText(state.unit)
    if (needed > room) {
      val squeeze = room / needed
      digits.textSize *= squeeze
      unitText.textSize *= squeeze
    }
    val baseline = dp(30.5f)
    canvas.drawText(state.speed, left, baseline, digits)
    canvas.drawText(state.unit, left + digits.measureText(state.speed) + gap, baseline, unitText)
  }

  private fun drawRpm(canvas: Canvas) {
    val left = dp(12f)
    val right = dp(LEFT_W - 5f)
    val r = dp(1.5f)
    rect.set(left, dp(41f), right, dp(44f))
    body.color = CarbonChrono.withAlpha(CarbonChrono.WHITE, 0.09f)
    canvas.drawRoundRect(rect, r, r, body)
    if (bar <= 0f) return
    rect.right = left + (right - left) * bar
    body.color = blend.evaluate(heat, CarbonChrono.EMERALD, CarbonChrono.CRIMSON) as Int
    canvas.drawRoundRect(rect, r, r, body)
  }

  private fun drawStar(canvas: Canvas, now: Long): Boolean {
    val flash = (1f - (now - flashAt) / FLASH_MS.toFloat()).coerceIn(0f, 1f)
    val dim = if (state.canHighlight) 1f else 0.45f
    val top = (HEIGHT - STAR_H) / 2f
    rect.set(dp(STAR_X), dp(top), dp(STAR_X + STAR_W), dp(top + STAR_H))
    val grow = dp(1.5f) * flash
    rect.inset(-grow, -grow)
    val radius = dp(12f)
    body.color = CarbonChrono.withAlpha(CarbonChrono.GOLD, 0.15f * dim + 0.6f * flash)
    canvas.drawRoundRect(rect, radius, radius, body)
    rect.inset(rim.strokeWidth / 2, rim.strokeWidth / 2)
    rim.color = CarbonChrono.withAlpha(CarbonChrono.GOLD, min(1f, 0.45f * dim + 0.55f * flash))
    canvas.drawRoundRect(rect, radius, radius, rim)
    body.color = blend.evaluate(flash, CarbonChrono.GOLD_BRIGHT, CarbonChrono.WHITE) as Int
    body.alpha = (255 * (if (state.canHighlight) 1f else 0.5f)).toInt()
    canvas.drawPath(star, body)
    return flash > 0f
  }

  private var downX = 0f
  private var downY = 0f
  private var dragging = false

  override fun onInterceptTouchEvent(event: MotionEvent) = true

  @SuppressLint("ClickableViewAccessibility") // Taps go through performClick on the zone that was pressed.
  override fun onTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        downX = event.rawX
        downY = event.rawY
        dragging = false
      }
      MotionEvent.ACTION_MOVE -> {
        val dx = event.rawX - downX
        val dy = event.rawY - downY
        if (!dragging && dx * dx + dy * dy > slop * slop) {
          dragging = true
          listener.onDragStart()
        }
        if (dragging) listener.onDrag(dx.roundToInt(), dy.roundToInt(), event.rawX, event.rawY)
      }
      MotionEvent.ACTION_UP -> {
        if (dragging) listener.onDragEnd(event.rawX, event.rawY, cancelled = false)
        else (if (event.x >= dp(LEFT_W)) starZone else speedZone).performClick()
        dragging = false
      }
      MotionEvent.ACTION_CANCEL -> {
        if (dragging) listener.onDragEnd(event.rawX, event.rawY, cancelled = true)
        dragging = false
      }
    }
    return true
  }

  companion object {
    const val WIDTH = 158f
    const val HEIGHT = 54f
    /** Everything right of this belongs to the star: 54 dp wide and the full height. */
    private const val LEFT_W = 104f
    private const val SPEED_X = 25f
    private const val STAR_X = 109f
    private const val STAR_W = 42f
    private const val STAR_H = 40f
    private const val FLASH_MS = 520L
    private const val PULSE_MS = 1_600L
  }
}

/** The pill that appears while the capsule is dragged. Dropping the capsule on it hides the HUD. */
internal class HideHudTargetView(context: Context) : View(context) {
  private val density = resources.displayMetrics.density
  private val paint = Paint(Paint.ANTI_ALIAS_FLAG)
  private val label = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
    typeface = BarlowFonts(context).semibold
    textSize = 15f * density
    textAlign = Paint.Align.CENTER
  }
  private val rect = RectF()

  var armed = false
    set(value) {
      if (field == value) return
      field = value
      invalidate()
    }

  override fun onDraw(canvas: Canvas) {
    val inset = (if (armed) 0.5f else 4f) * density
    rect.set(inset, inset, width - inset, height - inset)
    val radius = rect.height() / 2f
    paint.style = Paint.Style.FILL
    paint.color = if (armed) 0xF23A1519.toInt() else CarbonChrono.withAlpha(CarbonChrono.OBSIDIAN, 0.78f)
    canvas.drawRoundRect(rect, radius, radius, paint)
    paint.style = Paint.Style.STROKE
    paint.strokeWidth = density
    rect.inset(density / 2f, density / 2f)
    paint.color = if (armed) CarbonChrono.CRIMSON else CarbonChrono.withAlpha(CarbonChrono.WHITE, 0.2f)
    canvas.drawRoundRect(rect, radius, radius, paint)
    label.color = if (armed) CarbonChrono.WHITE else 0xFFD3D7DE.toInt()
    canvas.drawText("Hide HUD", width / 2f, height / 2f - (label.ascent() + label.descent()) / 2f, label)
  }

  companion object {
    const val WIDTH = 132f
    const val HEIGHT = 52f
  }
}
