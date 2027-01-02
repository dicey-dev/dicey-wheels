package com.diceydev.diceywheels.watch

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.BlurMaskFilter
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import android.os.SystemClock
import android.view.MotionEvent
import android.view.View
import com.diceydev.diceywheels.watch.WatchState.Issue
import com.diceydev.diceywheels.watch.WatchState.Link
import java.util.Locale
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * The whole watch UI: a bezel-hugging gauge, one large number and glove-sized buttons on true black.
 * Geometry comes from [CockpitLayout], so 432 px and 480 px displays look the same.
 */
@SuppressLint("ViewConstructor")
class ObsidianCockpitView(context: Context, private val actions: Actions) : View(context) {

    interface Actions {
        fun startBroadcast()
        fun stopBroadcast()
        fun resolve(prompt: Prompt)
        /** Returns false when no phone is listening. */
        fun ride(code: Byte): Boolean
        fun haptic(pattern: Haptics.Pattern)
    }

    /** Something only the rider can fix, on the watch itself. */
    enum class Prompt(val title: String, val lines: List<String>, val button: String) {
        PERMISSIONS("Allow access", listOf("Dicey needs Sensors", "and Nearby devices"), "ALLOW"),
        PERMISSIONS_BLOCKED("Access blocked", listOf("Turn on Sensors and", "Nearby devices"), "SETTINGS"),
        BLUETOOTH_OFF("Bluetooth is off", listOf("Turn it on to reach", "your phone"), "TURN ON")
    }

    private enum class Icon { HEART, STAR, PAUSE, PLAY, STOP }

    private class Button(
        val id: String,
        val box: Box,
        val label: String? = null,
        val icon: Icon? = null,
        val color: Int = TEXT,
        val fill: Int = SURFACE,
        val border: Int = BORDER,
        val onTap: () -> Unit
    )

    private var state = WatchState()
    private var prompt: Prompt? = null
    private var buttons: List<Button> = emptyList()
    private var pressedId: String? = null
    private val finishGuard = FinishGuard()
    private var feedback: String? = null
    private var shownFraction = 0f
    private var lastFrameMs = 0L

    private val clearFeedback = Runnable { showFeedback(null) }
    private val startTimeout = Runnable {
        if (state.link == Link.COMPANION && !state.riding) {
            actions.haptic(Haptics.Pattern.ERROR)
            showFeedback("Open app on phone", 4_000L)
        }
    }
    private val disarmFinish = Runnable {
        finishGuard.disarm()
        rebuild()
    }

    private val bounds = RectF()
    private val path = Path()
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
    }
    private val glow = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
    }
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textAlign = Paint.Align.CENTER
        typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        fontFeatureSettings = "tnum"
    }

    init {
        setBackgroundColor(Color.BLACK)
        rebuild()
    }

    fun render(next: WatchState, nextPrompt: Prompt?) {
        if (state.telemetry.rideState != next.telemetry.rideState) {
            removeCallbacks(startTimeout)
            showFeedback(null)
            if (!next.riding) finishGuard.disarm()
        }
        state = next
        prompt = nextPrompt
        rebuild()
    }

    private fun showFeedback(message: String?, durationMs: Long = 1_800L) {
        removeCallbacks(clearFeedback)
        feedback = message
        if (message != null) postDelayed(clearFeedback, durationMs)
        invalidate()
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(clearFeedback)
        removeCallbacks(startTimeout)
        removeCallbacks(disarmFinish)
        super.onDetachedFromWindow()
    }

    // Controls

    private fun rebuild() {
        buttons = buildButtons()
        contentDescription = listOfNotNull(
            prompt?.title ?: state.summary, state.bpm?.let { "Heart rate $it" }
        ).joinToString(". ")
        invalidate()
    }

    private fun buildButtons(): List<Button> {
        val fix = prompt
        if (!state.broadcasting) {
            return listOf(
                if (fix != null) primary(fix.name, CockpitLayout.BUTTON_FULL, fix.button) { actions.resolve(fix) }
                else primary("live", CockpitLayout.BUTTON_FULL, "START LIVE") { actions.startBroadcast() }
            )
        }
        val off = Button("off", CockpitLayout.BUTTON_SMALL, "OFF", color = TEXT_SECONDARY) { actions.stopBroadcast() }
        if (fix != null) {
            return listOf(primary(fix.name, CockpitLayout.BUTTON_WIDE, fix.button) { actions.resolve(fix) }, off)
        }
        if (state.link != Link.COMPANION) {
            return listOf(Button("off", CockpitLayout.BUTTON_FULL, "STOP") { actions.stopBroadcast() })
        }
        return when (state.telemetry.rideState) {
            BleProtocol.STATE_RECORDING -> listOf(
                Button("pause", CockpitLayout.BUTTON_LEFT, icon = Icon.PAUSE) {
                    send(BleProtocol.ACTION_PAUSE_RESUME, Haptics.Pattern.TAP, null)
                },
                Button("star", CockpitLayout.BUTTON_MIDDLE, icon = Icon.STAR, color = AMBER, fill = AMBER_FILL, border = AMBER) {
                    send(BleProtocol.ACTION_HIGHLIGHT, Haptics.Pattern.HIGHLIGHT, "Highlight sent")
                },
                finish(CockpitLayout.BUTTON_RIGHT)
            )
            BleProtocol.STATE_AUTO_PAUSED -> listOf(
                Button("stay", CockpitLayout.BUTTON_WIDE, "STAY", color = AMBER, fill = AMBER_FILL, border = AMBER) {
                    send(BleProtocol.ACTION_STAY_PAUSED, Haptics.Pattern.TAP, null)
                },
                finish(CockpitLayout.BUTTON_SMALL)
            )
            BleProtocol.STATE_MANUAL_PAUSED -> listOf(
                primary("resume", CockpitLayout.BUTTON_WIDE, "RESUME", Icon.PLAY) {
                    send(BleProtocol.ACTION_PAUSE_RESUME, Haptics.Pattern.TAP, null)
                },
                finish(CockpitLayout.BUTTON_SMALL)
            )
            else -> listOf(
                primary("start", CockpitLayout.BUTTON_WIDE, "START") {
                    if (send(BleProtocol.ACTION_START, Haptics.Pattern.TAP, "Starting…", START_TIMEOUT_MS)) {
                        removeCallbacks(startTimeout)
                        postDelayed(startTimeout, START_TIMEOUT_MS)
                    }
                },
                off
            )
        }
    }

    private fun primary(id: String, box: Box, label: String, icon: Icon? = null, onTap: () -> Unit) =
        Button(id, box, label, icon, color = ON_CYAN, fill = CYAN, border = CYAN, onTap = onTap)

    private fun finish(box: Box): Button {
        val armed = finishGuard.isArmed(SystemClock.elapsedRealtime())
        return if (armed) Button("finish", box, "END", color = TEXT, fill = RED, border = RED, onTap = ::tapFinish)
        else Button("finish", box, icon = Icon.STOP, color = RED, fill = RED_FILL, border = RED, onTap = ::tapFinish)
    }

    private fun tapFinish() {
        if (finishGuard.tap(SystemClock.elapsedRealtime())) {
            removeCallbacks(disarmFinish)
            send(BleProtocol.ACTION_STOP, Haptics.Pattern.TAP, "Saving…", 6_000L)
        } else {
            actions.haptic(Haptics.Pattern.ARMED)
            showFeedback("Tap END to finish", FinishGuard.WINDOW_MS)
            removeCallbacks(disarmFinish)
            postDelayed(disarmFinish, FinishGuard.WINDOW_MS + 20L)
        }
        rebuild()
    }

    private fun send(code: Byte, haptic: Haptics.Pattern, message: String?, durationMs: Long = 1_800L): Boolean {
        val sent = actions.ride(code)
        actions.haptic(if (sent) haptic else Haptics.Pattern.ERROR)
        showFeedback(if (sent) message else "Phone not reached", durationMs.takeIf { sent } ?: 1_800L)
        return sent
    }

    /** Hit areas run to the bezel and to the middle of each gap, well past the drawn shapes. */
    private fun buttonAt(px: Float, py: Float): Button? {
        val size = min(width, height).toFloat()
        val x = (px - width / 2f) / size
        val y = (py - height / 2f) / size
        if (y < buttons.minOf { it.box.top } - 0.025f) return null
        return buttons.minByOrNull { button ->
            maxOf(button.box.left - x, x - button.box.right, 0f)
        }?.takeIf { x > it.box.left - 0.08f && x < it.box.right + 0.08f }
    }

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> pressedId = buttonAt(event.x, event.y)?.id
            MotionEvent.ACTION_UP -> {
                // Ids guard against a control changing meaning under the finger, e.g. on auto-pause.
                val pressed = pressedId
                pressedId = null
                buttonAt(event.x, event.y)?.takeIf { it.id == pressed }?.onTap?.invoke()
            }
            MotionEvent.ACTION_CANCEL -> pressedId = null
            else -> return true
        }
        invalidate()
        return true
    }

    // Drawing. Coordinates are display diameters from the centre until scaled by [size].

    private var size = 0f

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        size = min(w, h).toFloat()
        glow.maskFilter = if (size > 0f) BlurMaskFilter(size * 0.035f, BlurMaskFilter.Blur.NORMAL) else null
    }

    override fun onDraw(canvas: Canvas) {
        if (size <= 0f) return
        canvas.save()
        canvas.translate(width / 2f, height / 2f)
        val now = SystemClock.elapsedRealtime()
        val speed = state.telemetry.speedDisplay
        val shifting = state.broadcasting && state.telemetry.shiftLight
        // Under three flashes per second, to stay clear of photosensitive triggers.
        val flash = shifting && (now / 170L) % 2L == 0L

        drawGauge(canvas, now, shifting, flash)
        when {
            prompt != null -> prompt!!.let { drawMessage(canvas, it.title, it.lines) }
            !state.broadcasting -> drawMessage(canvas, "Dicey Watch", listOf("Live heart rate and", "ride controls"), Icon.HEART)
            state.issue != null -> drawMessage(canvas, "Bluetooth trouble", issueLines())
            state.link == Link.COMPANION && speed != null -> drawSpeed(canvas, speed, flash)
            else -> drawHeartRate(canvas)
        }
        drawStatus(canvas)
        buttons.forEach { drawButton(canvas, it) }
        canvas.restore()
        if (shifting) postInvalidateDelayed(40L)
    }

    private fun issueLines(): List<String> {
        val what = if (state.issue == Issue.ADVERTISING) "Cannot broadcast" else "Service not ready"
        return listOf(if (state.issueCode != 0) "$what (${state.issueCode})" else what, "Trying again…")
    }

    private fun drawGauge(canvas: Canvas, now: Long, shifting: Boolean, flash: Boolean) {
        val r = CockpitLayout.ARC_RADIUS * size
        bounds.set(-r, -r, r, r)
        stroke.strokeWidth = CockpitLayout.ARC_STROKE * size
        stroke.color = TRACK
        canvas.drawArc(bounds, CockpitLayout.ARC_START, CockpitLayout.ARC_SWEEP, false, stroke)

        val ride = state.telemetry
        val rpmMode = state.link == Link.COMPANION && ride.speedDisplay != null || ride.rpm != null
        val redline = ride.redlineRpm.toFloat()
        val redZone = (ride.shiftRpm ?: ride.redlineRpm).toFloat()
        val bpm = state.bpm
        val target = when {
            !state.broadcasting -> 0f
            rpmMode -> (ride.rpm ?: 0) / redline
            bpm != null -> (bpm - HR_MIN) / HR_SPAN
            else -> 0f
        }.coerceIn(0f, 1f)

        if (rpmMode && redZone < redline) {
            val from = (redZone / redline).coerceIn(0f, 1f)
            stroke.color = RED_TRACK
            canvas.drawArc(
                bounds, CockpitLayout.ARC_START + CockpitLayout.ARC_SWEEP * from,
                CockpitLayout.ARC_SWEEP * (1f - from), false, stroke
            )
        }

        // Ease between the phone's updates. Only the arc is smoothed; numbers are always as received.
        val elapsed = (now - lastFrameMs).coerceIn(0L, 100L)
        lastFrameMs = now
        shownFraction += (target - shownFraction) * (elapsed / 110f).coerceAtMost(1f)
        if (abs(target - shownFraction) < 0.002f) shownFraction = target else postInvalidateOnAnimation()

        if (shownFraction > 0.004f) {
            val color = when {
                shifting -> if (flash) RED else RED_DIM
                !rpmMode -> HEART
                ride.rideState == BleProtocol.STATE_AUTO_PAUSED -> AMBER
                else -> CYAN
            }
            val sweep = CockpitLayout.ARC_SWEEP * shownFraction
            if (flash) {
                glow.color = RED
                glow.strokeWidth = CockpitLayout.ARC_STROKE * size * 1.9f
                canvas.drawArc(bounds, CockpitLayout.ARC_START, sweep, false, glow)
            }
            stroke.color = color
            canvas.drawArc(bounds, CockpitLayout.ARC_START, sweep, false, stroke)
        }

        // One tick per 1,000 rpm, or per 20 bpm while the arc shows heart rate.
        val step = if (rpmMode) 1000f / redline else 20f / HR_SPAN
        stroke.strokeWidth = size * 0.005f
        var tick = 0
        while (tick * step <= 1.0001f) {
            val share = tick * step
            val angle = Math.toRadians((CockpitLayout.ARC_START + CockpitLayout.ARC_SWEEP * share).toDouble())
            val inner = if (tick % 2 == 0) CockpitLayout.TICK_INNER_MAJOR else CockpitLayout.TICK_INNER
            stroke.color = if (rpmMode && share * redline >= redZone) RED_DIM else TICK
            val x = cos(angle).toFloat() * size
            val y = sin(angle).toFloat() * size
            canvas.drawLine(
                x * inner, y * inner, x * CockpitLayout.TICK_OUTER, y * CockpitLayout.TICK_OUTER, stroke
            )
            tick++
        }
    }

    private fun drawStatus(canvas: Canvas) {
        if (!state.broadcasting) return
        val message = feedback
        val ride = state.telemetry.rideState
        val (label, color) = when {
            message != null -> message to AMBER
            prompt != null || state.issue != null -> "OFFLINE" to TEXT_MUTED
            state.link == Link.NONE -> (if (state.discoverable) "LIVE" else "STARTING") to HEART
            state.link == Link.HEART_RATE_ONLY -> "HR LINKED" to HEART
            state.telemetryStale && state.riding -> "NO SIGNAL" to AMBER
            ride == BleProtocol.STATE_AUTO_PAUSED -> "WAIT BIKE" to AMBER
            ride == BleProtocol.STATE_MANUAL_PAUSED -> "PAUSED" to TEXT_SECONDARY
            ride == BleProtocol.STATE_RECORDING -> "REC ${formatRideDuration(state.telemetry.durationSec)}" to GREEN
            else -> "PHONE" to CYAN
        }
        val withBattery = message == null && ride == BleProtocol.STATE_IDLE
        val shown = if (withBattery) "$label · ${state.batteryPct}%" else label
        val box = CockpitLayout.STATUS
        pill(canvas, box, if (message != null) AMBER_FILL else SURFACE_LOW, color)
        line(canvas, shown, centerBaseline(box, 0.044f), 0.044f, color, box.right - box.left - 0.05f)
    }

    private fun drawSpeed(canvas: Canvas, speed: Float, flash: Boolean) {
        val ride = state.telemetry
        line(canvas, speed.roundToInt().toString(), CockpitLayout.HERO_BASELINE, HERO_SIZE, if (flash) RED else TEXT)
        val rpm = ride.rpm?.let { String.format(Locale.US, "  ·  %,d rpm", it) }.orEmpty()
        line(canvas, ride.speedUnit + rpm, CockpitLayout.CAPTION_BASELINE, 0.050f, if (ride.shiftLight) RED else CYAN)
        val extra = when {
            ride.rideState == BleProtocol.STATE_RECORDING && ride.accelG != null ->
                String.format(Locale.US, "%+.2f G", ride.accelG)
            ride.coolantDisplay != null -> "${ride.coolantDisplay.roundToInt()}${ride.tempUnit}"
            else -> null
        }
        drawHeartLine(canvas, extra)
    }

    /** Live heart rate beside one bike value, centred as a pair. */
    private fun drawHeartLine(canvas: Canvas, extra: String?) {
        val bpm = state.bpm
        val textSize = 0.062f
        text.textSize = textSize * size
        val heart = bpm?.toString() ?: "—"
        val heartWidth = text.measureText(heart) / size
        val extraWidth = extra?.let { text.measureText(it) / size + 0.055f } ?: 0f
        val icon = 0.052f
        var x = -(icon + 0.014f + heartWidth + extraWidth) / 2f
        val y = CockpitLayout.DETAIL_BASELINE
        val color = if (bpm != null) HEART else TEXT_MUTED
        drawIcon(canvas, Icon.HEART, x + icon / 2f, y - textSize * 0.36f, icon, color)
        x += icon + 0.014f
        textAt(canvas, heart, x + heartWidth / 2f, y, textSize, color)
        if (extra != null) {
            val left = x + heartWidth + 0.055f
            textAt(canvas, extra, left + (extraWidth - 0.055f) / 2f, y, textSize, TEXT_SECONDARY)
        }
    }

    private fun drawHeartRate(canvas: Canvas) {
        val bpm = state.bpm
        val caption = when {
            bpm != null -> "BPM"
            !state.heartSensorAvailable -> "NO HEART SENSOR"
            else -> "WAITING FOR PULSE"
        }
        val rr = state.latestRrMs
        val detail = when {
            state.link == Link.NONE -> if (state.discoverable) "Scan in phone Garage" else "Starting broadcast…"
            state.telemetryStale -> "No data from phone"
            state.link == Link.COMPANION && !state.telemetry.obdConnected -> "Bike not connected"
            rr != null -> "RR $rr ms"
            else -> null
        }
        line(canvas, bpm?.toString() ?: "—", CockpitLayout.HERO_BASELINE, HERO_SIZE, if (bpm != null) HEART else TEXT_MUTED)
        line(canvas, caption, CockpitLayout.CAPTION_BASELINE, 0.050f, TEXT_SECONDARY)
        if (detail != null) line(canvas, detail, CockpitLayout.DETAIL_BASELINE, 0.048f, TEXT_SECONDARY)
    }

    private fun drawMessage(canvas: Canvas, title: String, lines: List<String>, icon: Icon? = null) {
        if (icon != null) drawIcon(canvas, icon, 0f, -0.225f, 0.13f, HEART)
        line(canvas, title, -0.055f, 0.078f, TEXT)
        lines.forEachIndexed { i, value -> line(canvas, value, 0.035f + i * 0.068f, 0.052f, TEXT_SECONDARY) }
    }

    private fun drawButton(canvas: Canvas, button: Button) {
        val box = button.box
        pill(canvas, box, button.fill, button.border)
        val cx = (box.left + box.right) / 2f
        val cy = (box.top + box.bottom) / 2f
        val label = button.label
        val icon = button.icon
        if (label == null) {
            if (icon != null) drawIcon(canvas, icon, cx, cy, 0.078f, button.color)
        } else {
            val iconSpace = if (icon != null) 0.06f else 0f
            val room = box.right - box.left - 0.05f - iconSpace
            text.textSize = 0.054f * size
            val used = min(text.measureText(label) / size, room)
            if (icon != null) drawIcon(canvas, icon, cx - used / 2f - 0.008f, cy, 0.045f, button.color)
            textAt(canvas, label, cx + iconSpace / 2f, centerBaseline(box, 0.054f), 0.054f, button.color, room)
        }
        if (button.id == pressedId) pill(canvas, box, PRESSED, Color.TRANSPARENT)
    }

    private fun pill(canvas: Canvas, box: Box, background: Int, border: Int) {
        bounds.set(box.left * size, box.top * size, box.right * size, box.bottom * size)
        val radius = box.radius * size
        fill.color = background
        canvas.drawRoundRect(bounds, radius, radius, fill)
        if (border == Color.TRANSPARENT) return
        stroke.color = border
        stroke.strokeWidth = size * 0.005f
        canvas.drawRoundRect(bounds, radius, radius, stroke)
    }

    private fun centerBaseline(box: Box, textSize: Float): Float {
        text.textSize = textSize * size
        return (box.top + box.bottom) / 2f - (text.ascent() + text.descent()) / 2f / size
    }

    /** A centred line that shrinks rather than touching the gauge or the bezel. */
    private fun line(
        canvas: Canvas, value: String, baseline: Float, textSize: Float, color: Int,
        maxWidth: Float = CockpitLayout.chord(baseline - textSize * 0.72f, baseline)
    ) = textAt(canvas, value, 0f, baseline, textSize, color, maxWidth)

    private fun textAt(
        canvas: Canvas, value: String, x: Float, baseline: Float, textSize: Float, color: Int,
        maxWidth: Float = Float.MAX_VALUE
    ) {
        text.color = color
        text.textSize = textSize * size
        val measured = text.measureText(value)
        if (measured > maxWidth * size) text.textSize *= maxWidth * size / measured
        canvas.drawText(value, x * size, baseline * size, text)
    }

    /** Drawn as shapes because fonts may swap ♥ ★ ▶ for colour emoji. */
    private fun drawIcon(canvas: Canvas, icon: Icon, cx: Float, cy: Float, extent: Float, color: Int) {
        val x = cx * size
        val y = cy * size
        val h = extent * size / 2f
        path.rewind()
        when (icon) {
            Icon.HEART -> {
                path.moveTo(x, y + h * 0.9f)
                path.cubicTo(x - h * 1.6f, y - h * 0.15f, x - h * 0.75f, y - h * 1.35f, x, y - h * 0.4f)
                path.cubicTo(x + h * 0.75f, y - h * 1.35f, x + h * 1.6f, y - h * 0.15f, x, y + h * 0.9f)
            }
            Icon.STAR -> for (i in 0 until 10) {
                val r = if (i % 2 == 0) h else h * 0.42f
                val angle = Math.PI * i / 5 - Math.PI / 2
                val px = x + (cos(angle) * r).toFloat()
                val py = y + (sin(angle) * r).toFloat()
                if (i == 0) path.moveTo(px, py) else path.lineTo(px, py)
            }
            Icon.PAUSE -> {
                path.addRect(x - h * 0.62f, y - h * 0.8f, x - h * 0.18f, y + h * 0.8f, Path.Direction.CW)
                path.addRect(x + h * 0.18f, y - h * 0.8f, x + h * 0.62f, y + h * 0.8f, Path.Direction.CW)
            }
            Icon.PLAY -> {
                path.moveTo(x - h * 0.6f, y - h * 0.85f)
                path.lineTo(x + h * 0.85f, y)
                path.lineTo(x - h * 0.6f, y + h * 0.85f)
            }
            Icon.STOP -> path.addRect(x - h * 0.65f, y - h * 0.65f, x + h * 0.65f, y + h * 0.65f, Path.Direction.CW)
        }
        path.close()
        fill.color = color
        canvas.drawPath(path, fill)
    }

    private companion object {
        const val HERO_SIZE = 0.27f
        const val START_TIMEOUT_MS = 6_000L
        const val HR_MIN = 40f
        const val HR_SPAN = 160f

        const val TEXT = 0xFFF4F6FA.toInt()
        const val TEXT_SECONDARY = 0xFFA0AABF.toInt()
        const val TEXT_MUTED = 0xFF6E7A91.toInt()
        const val SURFACE_LOW = 0xFF11141C.toInt()
        const val SURFACE = 0xFF1A1F2B.toInt()
        const val BORDER = 0xFF2F3A4F.toInt()
        const val TRACK = 0xFF1A2233.toInt()
        const val TICK = 0xFF3A465C.toInt()
        const val CYAN = 0xFF38BDF8.toInt()
        const val ON_CYAN = 0xFF07131C.toInt()
        const val GREEN = 0xFF22C55E.toInt()
        const val AMBER = 0xFFFACC15.toInt()
        const val AMBER_FILL = 0xFF221E10.toInt()
        const val RED = 0xFFF43F5E.toInt()
        const val RED_DIM = 0xFF8E2A3C.toInt()
        const val RED_TRACK = 0xFF3A1822.toInt()
        const val RED_FILL = 0xFF25141A.toInt()
        const val HEART = 0xFFFB7185.toInt()
        const val PRESSED = 0x40FFFFFF
    }
}
