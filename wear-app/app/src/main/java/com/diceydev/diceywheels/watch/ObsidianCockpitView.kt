package com.diceydev.diceywheels.watch

import android.animation.ValueAnimator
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
import android.view.ViewConfiguration
import android.view.animation.DecelerateInterpolator
import androidx.core.content.res.ResourcesCompat
import com.diceydev.diceywheels.watch.WatchState.Issue
import kotlin.math.abs
import kotlin.math.cos
import kotlin.math.min
import kotlin.math.sin

/**
 * The whole watch UI. Riding has two pages, the gauge and the controls; everything else is one
 * calm screen with one primary action. [CockpitLogic] decides what is shown and [CockpitLayout]
 * where, so 432 px and 480 px displays look the same and this class only draws and listens.
 */
@SuppressLint("ViewConstructor")
class ObsidianCockpitView(context: Context, private val actions: Actions) : View(context) {

    interface Actions {
        /** Starts a ride, bringing up the broadcast and waiting for the phone as needed. */
        fun startRide()
        fun cancelStart()
        fun shareHeartRate()
        fun stopBroadcast()
        fun reconnect()
        fun forgetRide()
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

    private enum class Icon { HEART, STAR, PAUSE, PLAY, FLAG }

    private class Look(
        val label: String, val fill: Int, val color: Int, val icon: Icon? = null, val secondLine: String? = null
    )

    private var state = WatchState()
    private var prompt: Prompt? = null
    private val screen get() = CockpitLogic.screen(state, prompt != null)
    private val finishGuard = FinishGuard()
    private var feedback: StatusPill? = null
    private var shownFraction = 0f
    private var lastFrameMs = 0L

    internal var page = CockpitPage.GAUGE
        private set
    /** 0 shows the gauge, 1 the controls; in between while a finger or the animation moves it. */
    private var pageOffset = 0f
    private var pageAnimator: ValueAnimator? = null

    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private var pressed: CockpitAction? = null
    private var downX = 0f
    private var downY = 0f
    private var dragFrom: Float? = null

    private val clearFeedback = Runnable { showFeedback(null) }
    private val disarmFinish = Runnable {
        finishGuard.disarm()
        invalidate()
    }

    private val bounds = RectF()
    private val path = Path()
    private val edgeCircle = Path()
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
    }
    private val glow = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
    }
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val regular = barlow(R.font.barlow_regular, Typeface.NORMAL)
    private val medium = barlow(R.font.barlow_medium, Typeface.NORMAL)
    private val semibold = barlow(R.font.barlow_semibold, Typeface.BOLD)
    private val text = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        textAlign = Paint.Align.CENTER
        typeface = semibold
        fontFeatureSettings = "tnum"
    }

    init {
        setBackgroundColor(CarbonChrono.CANVAS)
        describe()
    }

    private fun barlow(font: Int, fallbackStyle: Int): Typeface =
        runCatching { ResourcesCompat.getFont(context, font) }.getOrNull()
            ?: Typeface.create(Typeface.SANS_SERIF, fallbackStyle)

    fun render(next: WatchState, nextPrompt: Prompt?) {
        val before = screen
        if (state.telemetry.rideState != next.telemetry.rideState) {
            showFeedback(null)
            disarm()
        }
        state = next
        prompt = nextPrompt
        // Each ride, and each loss of the phone, opens on the gauge.
        if (screen != before) {
            disarm()
            showPage(CockpitPage.GAUGE, animate = false)
        }
        describe()
        invalidate()
    }

    private fun describe() {
        contentDescription = listOfNotNull(
            prompt?.title ?: if (state.broadcasting || state.phoneLost) state.summary else "Ready to ride",
            state.bpm?.let { "Heart rate $it" }
        ).joinToString(". ")
    }

    private fun showFeedback(message: StatusPill?, durationMs: Long = 1_800L) {
        removeCallbacks(clearFeedback)
        feedback = message
        if (message != null) postDelayed(clearFeedback, durationMs)
        invalidate()
    }

    private fun disarm() {
        removeCallbacks(disarmFinish)
        finishGuard.disarm()
    }

    override fun onDetachedFromWindow() {
        removeCallbacks(clearFeedback)
        disarm()
        pageAnimator?.cancel()
        super.onDetachedFromWindow()
    }

    // Pages

    private fun showPage(next: CockpitPage, animate: Boolean = true) {
        if (next != page) disarm()
        page = next
        val target = if (next == CockpitPage.GAUGE) 0f else 1f
        pageAnimator?.cancel()
        pageAnimator = null
        if (!animate || pageOffset == target) {
            pageOffset = target
        } else {
            pageAnimator = ValueAnimator.ofFloat(pageOffset, target).apply {
                duration = 180L
                interpolator = DecelerateInterpolator()
                addUpdateListener {
                    pageOffset = it.animatedValue as Float
                    invalidate()
                }
                start()
            }
        }
        invalidate()
    }

    /** Wear OS closes the screen on a swipe to the right unless the content can still scroll that way. */
    override fun canScrollHorizontally(direction: Int): Boolean =
        CockpitLogic.hasPages(screen) && if (direction < 0) pageOffset > 0f else pageOffset < 1f

    // Controls

    internal fun visibleActions() = CockpitLogic.actions(screen, page, state)

    private fun actionAt(px: Float, py: Float): CockpitAction? {
        if (size <= 0f) return null
        val x = (px - width / 2f) / size
        val y = (py - height / 2f) / size
        return visibleActions().firstOrNull { CockpitLayout.slot(it).hit.contains(x, y) }
    }

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                downX = event.x
                downY = event.y
                dragFrom = null
                pressed = actionAt(event.x, event.y)
            }
            MotionEvent.ACTION_MOVE -> {
                val dx = event.x - downX
                if (dragFrom == null && CockpitLogic.hasPages(screen) &&
                    abs(dx) > touchSlop && abs(dx) > abs(event.y - downY)
                ) {
                    pageAnimator?.cancel()
                    dragFrom = pageOffset
                    pressed = null
                    parent?.requestDisallowInterceptTouchEvent(true)
                }
                dragFrom?.let { pageOffset = (it - dx / size).coerceIn(0f, 1f) }
            }
            MotionEvent.ACTION_UP -> {
                val down = pressed
                pressed = null
                if (dragFrom != null) {
                    dragFrom = null
                    showPage(CockpitLogic.pageAfterSwipe(page, (event.x - downX) / size))
                } else if (down != null && actionAt(event.x, event.y) == down) {
                    // Matching the action guards against a control changing meaning under the finger.
                    perform(down)
                }
            }
            MotionEvent.ACTION_CANCEL -> {
                pressed = null
                if (dragFrom != null) {
                    dragFrom = null
                    showPage(page)
                }
            }
            else -> return true
        }
        invalidate()
        return true
    }

    private fun perform(action: CockpitAction) {
        when (action) {
            CockpitAction.RESOLVE -> prompt?.let(actions::resolve)
            CockpitAction.START_RIDE -> actions.startRide()
            CockpitAction.CANCEL_START -> actions.cancelStart()
            CockpitAction.SHARE_HEART_RATE -> actions.shareHeartRate()
            CockpitAction.STOP_SHARING -> actions.stopBroadcast()
            CockpitAction.RECONNECT -> {
                actions.reconnect()
                showFeedback(StatusPill("RECONNECTING", CarbonChrono.ORANGE), 4_000L)
            }
            CockpitAction.FORGET_RIDE -> actions.forgetRide()
            CockpitAction.HIGHLIGHT -> send(
                BleProtocol.ACTION_HIGHLIGHT, Haptics.Pattern.HIGHLIGHT, StatusPill("HIGHLIGHT SENT", CarbonChrono.GOLD)
            )
            CockpitAction.PAUSE, CockpitAction.RESUME ->
                send(BleProtocol.ACTION_PAUSE_RESUME, Haptics.Pattern.TAP, null)
            CockpitAction.STAY_PAUSED -> send(BleProtocol.ACTION_STAY_PAUSED, Haptics.Pattern.TAP, null)
            CockpitAction.FINISH -> tapFinish()
            CockpitAction.OPEN_CONTROLS, CockpitAction.OPEN_GAUGE, CockpitAction.FLIP_PAGE -> {
                actions.haptic(Haptics.Pattern.TAP)
                showPage(if (page == CockpitPage.GAUGE) CockpitPage.CONTROLS else CockpitPage.GAUGE)
            }
        }
    }

    private fun tapFinish() {
        removeCallbacks(disarmFinish)
        if (finishGuard.tap(SystemClock.elapsedRealtime())) {
            send(BleProtocol.ACTION_STOP, Haptics.Pattern.TAP, StatusPill("SAVING…", CarbonChrono.PAUSED), 6_000L)
        } else {
            actions.haptic(Haptics.Pattern.ARMED)
            postDelayed(disarmFinish, FinishGuard.WINDOW_MS + 20L)
        }
    }

    private fun send(code: Byte, haptic: Haptics.Pattern, message: StatusPill?, durationMs: Long = 1_800L) {
        val sent = actions.ride(code)
        actions.haptic(if (sent) haptic else Haptics.Pattern.ERROR)
        if (sent) showFeedback(message, durationMs)
        else showFeedback(StatusPill("PHONE NOT REACHED", CarbonChrono.ORANGE))
    }

    // Drawing. Coordinates are display diameters from the centre until scaled by [size].

    private var size = 0f

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        size = min(w, h).toFloat()
        glow.maskFilter = if (size > 0f) BlurMaskFilter(size * 0.035f, BlurMaskFilter.Blur.NORMAL) else null
        edgeCircle.rewind()
        edgeCircle.addCircle(0f, 0f, CockpitLayout.EDGE_RADIUS * size, Path.Direction.CW)
    }

    override fun onDraw(canvas: Canvas) {
        if (size <= 0f) return
        canvas.save()
        canvas.translate(width / 2f, height / 2f)
        val now = SystemClock.elapsedRealtime()
        when (val shown = screen) {
            CockpitScreen.PROMPT -> prompt?.let { drawMessage(canvas, it.title, it.lines) }
            CockpitScreen.ISSUE -> drawMessage(canvas, "Bluetooth trouble", issueLines())
            CockpitScreen.STARTING -> drawStarting(canvas, now)
            CockpitScreen.IDLE -> drawIdle(canvas)
            CockpitScreen.RIDING, CockpitScreen.LOST -> drawPages(canvas, now, shown)
        }
        if (!CockpitLogic.hasPages(screen)) visibleActions().forEach { drawAction(canvas, it, now) }
        canvas.restore()
    }

    private fun drawPages(canvas: Canvas, now: Long, shown: CockpitScreen) {
        for (each in CockpitPage.entries) {
            val shift = each.ordinal - pageOffset
            if (abs(shift) >= 1f) continue
            canvas.save()
            canvas.translate(shift * size, 0f)
            if (each == CockpitPage.GAUGE) drawGaugePage(canvas, now, shown)
            CockpitLogic.actions(shown, each, state).forEach { drawAction(canvas, it, now) }
            canvas.restore()
        }
        // Ride status and page dots belong to both pages, so they hold still.
        val status = feedback ?: CockpitLogic.rideStatus(state)
        pill(canvas, status)
        for (each in CockpitPage.entries) {
            fill.color = if (each == page) CarbonChrono.TEXT else CarbonChrono.TICK
            canvas.drawCircle((each.ordinal - 0.5f) * 0.04f * size, CockpitLayout.DOTS_Y * size, size * 0.0095f, fill)
        }
    }

    private fun drawGaugePage(canvas: Canvas, now: Long, shown: CockpitScreen) {
        val shifting = shown == CockpitScreen.RIDING && state.telemetry.shiftLight
        // Under three flashes per second, to stay clear of photosensitive triggers.
        val flash = shifting && (now / 170L) % 2L == 0L
        drawArc(canvas, now, shifting, flash)

        val speed = CockpitLogic.speedText(state)
        val known = speed != CockpitLogic.NO_VALUE
        line(
            canvas, speed, CockpitLayout.SPEED_BASELINE, CockpitLayout.SPEED_SIZE,
            when {
                flash -> CarbonChrono.CRIMSON
                known -> CarbonChrono.TEXT
                else -> CarbonChrono.PAUSED
            }
        )
        val ride = state.lastKnownRide
        if (shown == CockpitScreen.LOST && ride != null) {
            val age = formatAge(System.currentTimeMillis() - ride.seenAtMs)
            line(
                canvas, "last ${rideLabel(ride.rideState)} ${formatRideDuration(ride.durationSec)} · $age",
                0.045f, 0.054f, CarbonChrono.ORANGE, face = medium
            )
            postInvalidateDelayed(10_000L)
        }
        textAt(
            canvas, state.telemetry.speedUnit, CockpitLayout.UNIT_CENTER, CockpitLayout.SLOT_BASELINE, 0.060f,
            CarbonChrono.TEXT_SECONDARY, face = medium
        )
        drawIcon(canvas, Icon.HEART, CockpitLayout.HEART_CENTER, CockpitLayout.SLOT_BASELINE - 0.026f, 0.066f, heartColor())
        textAt(
            canvas, CockpitLogic.heartText(state), CockpitLayout.BPM_LEFT, CockpitLayout.SLOT_BASELINE, 0.076f,
            if (state.bpm != null) CarbonChrono.TEXT else CarbonChrono.PAUSED, align = Paint.Align.LEFT
        )
        if (shifting) postInvalidateDelayed(40L)
    }

    private fun heartColor() = if (state.bpm != null) CarbonChrono.HEART else CarbonChrono.PAUSED

    private fun issueLines(): List<String> {
        val what = if (state.issue == Issue.ADVERTISING) "Cannot broadcast" else "Service not ready"
        return listOf(if (state.issueCode != 0) "$what (${state.issueCode})" else what, "Trying again…")
    }

    /** The arc is engine speed and nothing else. */
    private fun drawArc(canvas: Canvas, now: Long, shifting: Boolean, flash: Boolean) {
        val r = CockpitLayout.ARC_RADIUS * size
        bounds.set(-r, -r, r, r)
        stroke.strokeWidth = CockpitLayout.ARC_STROKE * size
        stroke.color = CarbonChrono.BEZEL
        canvas.drawArc(bounds, CockpitLayout.ARC_START, CockpitLayout.ARC_SWEEP, false, stroke)

        val ride = state.telemetry
        val redline = ride.redlineRpm.toFloat()
        val redZone = (ride.shiftRpm ?: ride.redlineRpm).toFloat()
        if (redZone < redline) {
            val from = (redZone / redline).coerceIn(0f, 1f)
            stroke.color = CarbonChrono.CRIMSON_TRACK
            canvas.drawArc(
                bounds, CockpitLayout.ARC_START + CockpitLayout.ARC_SWEEP * from,
                CockpitLayout.ARC_SWEEP * (1f - from), false, stroke
            )
        }

        // Ease between the phone's updates. Only the arc is smoothed; numbers are always as received.
        val target = ((ride.rpm ?: 0) / redline).coerceIn(0f, 1f)
        val elapsed = (now - lastFrameMs).coerceIn(0L, 100L)
        lastFrameMs = now
        shownFraction += (target - shownFraction) * (elapsed / 110f).coerceAtMost(1f)
        if (abs(target - shownFraction) < 0.002f) shownFraction = target else postInvalidateOnAnimation()

        if (shownFraction > 0.004f) {
            val sweep = CockpitLayout.ARC_SWEEP * shownFraction
            if (flash) {
                glow.color = CarbonChrono.CRIMSON
                glow.strokeWidth = CockpitLayout.ARC_STROKE * size * 1.9f
                canvas.drawArc(bounds, CockpitLayout.ARC_START, sweep, false, glow)
            }
            stroke.color = when {
                shifting -> if (flash) CarbonChrono.CRIMSON else CarbonChrono.CRIMSON_DIM
                ride.rideState != BleProtocol.STATE_RECORDING -> CarbonChrono.PAUSED
                else -> CarbonChrono.EMERALD
            }
            canvas.drawArc(bounds, CockpitLayout.ARC_START, sweep, false, stroke)
        }

        // One tick per 1,000 rpm, leaving room for the page dots at the top.
        stroke.strokeWidth = size * 0.006f
        for (rpm in 0..ride.redlineRpm step 1000) {
            val sweep = CockpitLayout.ARC_SWEEP * rpm / redline
            if (abs(sweep - CockpitLayout.ARC_SWEEP / 2f) < 7f) continue
            val angle = Math.toRadians((CockpitLayout.ARC_START + sweep).toDouble())
            val inner = if (rpm % 2000 == 0) CockpitLayout.TICK_INNER_MAJOR else CockpitLayout.TICK_INNER
            stroke.color = if (rpm >= redZone) CarbonChrono.CRIMSON_DIM else CarbonChrono.TICK
            val x = cos(angle).toFloat() * size
            val y = sin(angle).toFloat() * size
            canvas.drawLine(
                x * inner, y * inner, x * CockpitLayout.TICK_OUTER, y * CockpitLayout.TICK_OUTER, stroke
            )
        }
    }

    private fun drawIdle(canvas: Canvas) {
        readiness(canvas, CockpitLogic.readiness(state))
        val ready = lastRideLine(state.lastRideSec)
        if (!state.broadcasting) {
            line(canvas, "Dicey Watch", -0.085f, 0.105f, CarbonChrono.TEXT)
            line(canvas, ready, 0.010f, 0.060f, CarbonChrono.TEXT_SECONDARY, face = regular)
            return
        }
        val value = CockpitLogic.heartText(state)
        text.typeface = semibold
        text.textSize = 0.150f * size
        val width = text.measureText(value) / size
        val left = -(0.100f + 0.025f + width) / 2f
        drawIcon(canvas, Icon.HEART, left + 0.050f, -0.118f, 0.100f, heartColor())
        textAt(
            canvas, value, left + 0.125f, -0.065f, 0.150f,
            if (state.bpm != null) CarbonChrono.TEXT else CarbonChrono.PAUSED, align = Paint.Align.LEFT
        )
        val note = when {
            state.start == RideStart.Phase.FAILED -> "Open the app on your phone"
            !state.heartSensorAvailable -> "No heart sensor"
            else -> ready
        }
        line(canvas, note, 0.020f, 0.056f, CarbonChrono.TEXT_SECONDARY, face = regular)
    }

    private fun readiness(canvas: Canvas, status: StatusPill) {
        val baseline = -0.255f
        text.typeface = medium
        text.textSize = 0.060f * size
        val textWidth = text.measureText(status.label) / size
        fill.color = status.color
        canvas.drawCircle(-(textWidth / 2f + 0.012f) * size, (baseline - 0.021f) * size, size * 0.014f, fill)
        val color = if (status.color == CarbonChrono.ORANGE) status.color else CarbonChrono.TEXT
        textAt(canvas, status.label, 0.022f, baseline, 0.060f, color, face = medium)
    }

    private fun drawStarting(canvas: Canvas, now: Long) {
        val r = CockpitLayout.ARC_RADIUS * size
        bounds.set(-r, -r, r, r)
        stroke.strokeWidth = CockpitLayout.ARC_STROKE * size * 0.7f
        stroke.color = CarbonChrono.BEZEL
        canvas.drawArc(bounds, 0f, 360f, false, stroke)
        stroke.color = CarbonChrono.EMERALD
        canvas.drawArc(bounds, (now % 1_400L) * 360f / 1_400f, 90f, false, stroke)
        val answered = state.start == RideStart.Phase.REQUESTED
        line(canvas, if (answered) "Starting…" else "Connecting…", -0.04f, 0.110f, CarbonChrono.TEXT)
        line(
            canvas, if (answered) "Phone answered" else "Waiting for your phone", 0.055f, 0.060f,
            CarbonChrono.TEXT_SECONDARY, face = regular
        )
        postInvalidateOnAnimation()
    }

    private fun drawMessage(canvas: Canvas, title: String, lines: List<String>) {
        line(canvas, title, -0.155f, 0.084f, CarbonChrono.TEXT)
        lines.forEachIndexed { i, value ->
            line(canvas, value, -0.065f + i * 0.068f, 0.058f, CarbonChrono.TEXT_SECONDARY, face = regular)
        }
    }

    private fun look(action: CockpitAction, now: Long): Look? = when (action) {
        CockpitAction.RESOLVE -> Look(prompt?.button.orEmpty(), CarbonChrono.EMERALD, CarbonChrono.ON_EMERALD)
        CockpitAction.START_RIDE -> Look("START RIDE", CarbonChrono.EMERALD, CarbonChrono.ON_EMERALD, Icon.PLAY)
        CockpitAction.CANCEL_START -> Look("Cancel", CarbonChrono.SURFACE, CarbonChrono.TEXT)
        CockpitAction.SHARE_HEART_RATE -> Look("Heart rate only", Color.TRANSPARENT, CarbonChrono.TEXT_SECONDARY)
        CockpitAction.STOP_SHARING -> Look("Stop sharing", Color.TRANSPARENT, CarbonChrono.TEXT_SECONDARY)
        CockpitAction.HIGHLIGHT -> Look("HIGHLIGHT", CarbonChrono.GOLD, CarbonChrono.ON_GOLD, Icon.STAR)
        CockpitAction.OPEN_CONTROLS -> Look(
            formatRideDuration(state.telemetry.durationSec), CarbonChrono.SURFACE, CarbonChrono.TEXT_SECONDARY, Icon.PAUSE
        )
        CockpitAction.RECONNECT -> Look("RECONNECT", CarbonChrono.SURFACE, CarbonChrono.TEXT)
        CockpitAction.PAUSE -> Look("Pause", CarbonChrono.SURFACE, CarbonChrono.TEXT, Icon.PAUSE)
        CockpitAction.RESUME -> Look("Resume", CarbonChrono.EMERALD, CarbonChrono.ON_EMERALD, Icon.PLAY)
        CockpitAction.STAY_PAUSED -> Look("Stay paused", CarbonChrono.SURFACE, CarbonChrono.TEXT, Icon.PAUSE)
        CockpitAction.FINISH ->
            if (finishGuard.isArmed(now)) Look("TAP AGAIN", CarbonChrono.CRIMSON_FILL, Color.WHITE, secondLine = "TO END")
            else Look("Finish", CarbonChrono.SURFACE, CarbonChrono.TEXT, Icon.FLAG)
        CockpitAction.FORGET_RIDE ->
            Look("Forget this ride", CarbonChrono.SURFACE, CarbonChrono.TEXT, secondLine = "It stays on your phone")
        CockpitAction.OPEN_GAUGE -> Look("Back to gauge", Color.TRANSPARENT, CarbonChrono.TEXT_SECONDARY)
        CockpitAction.FLIP_PAGE -> null
    }

    private fun drawAction(canvas: Canvas, action: CockpitAction, now: Long) {
        val look = look(action, now) ?: return
        val slot = CockpitLayout.slot(action)
        val box = slot.box
        shape(slot)
        if (look.fill != Color.TRANSPARENT) {
            fill.color = look.fill
            canvas.drawPath(path, fill)
        }
        if (action == pressed) {
            fill.color = PRESSED
            canvas.drawPath(path, fill)
        }
        when (action) {
            CockpitAction.PAUSE, CockpitAction.RESUME, CockpitAction.STAY_PAUSED, CockpitAction.FINISH -> {
                // Centred on what is left of the box inside the round display.
                val cx = (box.left + box.right) / 2f * 0.90f
                val second = look.secondLine
                if (second != null) {
                    textAt(canvas, look.label, cx, -0.008f, 0.064f, look.color, 0.38f)
                    textAt(canvas, second, cx, 0.066f, 0.064f, look.color, 0.38f)
                } else {
                    look.icon?.let { drawIcon(canvas, it, cx, -0.050f, 0.130f, look.color) }
                    textAt(canvas, look.label, cx, 0.100f, 0.070f, look.color, 0.38f)
                }
            }
            CockpitAction.FORGET_RIDE -> {
                textAt(canvas, look.label, 0f, -0.020f, 0.072f, look.color, 0.64f)
                textAt(canvas, look.secondLine.orEmpty(), 0f, 0.050f, 0.050f, CarbonChrono.TEXT_SECONDARY, 0.64f, medium)
            }
            else -> {
                val quiet = look.fill == Color.TRANSPARENT
                val textSize = if (quiet) 0.056f else 0.074f
                val cy = if (slot.edge) 0.318f else (box.top + box.bottom) / 2f
                labelled(canvas, look, cy, textSize, if (slot.edge) 0.56f else box.right - box.left - 0.06f, quiet)
            }
        }
    }

    /** An icon and a label, centred together. */
    private fun labelled(canvas: Canvas, look: Look, cy: Float, textSize: Float, room: Float, quiet: Boolean) {
        val face = if (quiet) medium else semibold
        text.typeface = face
        text.textSize = textSize * size
        val baseline = cy - (text.ascent() + text.descent()) / 2f / size
        val iconSize = if (look.icon != null) textSize else 0f
        val space = if (look.icon != null) iconSize + 0.022f else 0f
        val used = min(text.measureText(look.label) / size, room - space)
        look.icon?.let { drawIcon(canvas, it, -(space + used) / 2f + iconSize / 2f, cy, iconSize, look.color) }
        textAt(canvas, look.label, space / 2f, baseline, textSize, look.color, room - space, face)
    }

    private fun shape(slot: Slot) {
        val box = slot.box
        bounds.set(box.left * size, box.top * size, box.right * size, box.bottom * size)
        val radius = (if (slot.edge) 0.075f else min(box.radius, 0.100f)) * size
        path.rewind()
        path.addRoundRect(bounds, radius, radius, Path.Direction.CW)
        if (slot.edge) path.op(edgeCircle, Path.Op.INTERSECT)
    }

    private fun pill(canvas: Canvas, status: StatusPill) {
        val box = CockpitLayout.STATUS
        bounds.set(box.left * size, box.top * size, box.right * size, box.bottom * size)
        val radius = box.radius * size
        fill.color = CarbonChrono.BEZEL
        canvas.drawRoundRect(bounds, radius, radius, fill)
        stroke.color = status.color
        stroke.strokeWidth = size * 0.005f
        canvas.drawRoundRect(bounds, radius, radius, stroke)

        val textSize = 0.052f
        val room = box.right - box.left - 0.11f
        text.typeface = semibold
        text.textSize = textSize * size
        val baseline = (box.top + box.bottom) / 2f - (text.ascent() + text.descent()) / 2f / size
        val used = min(text.measureText(status.label) / size, room)
        fill.color = status.color
        canvas.drawCircle(-(used / 2f + 0.012f) * size, (box.top + box.bottom) / 2f * size, size * 0.012f, fill)
        textAt(canvas, status.label, 0.016f, baseline, textSize, status.color, room)
    }

    /** A centred line that shrinks rather than touching the gauge or the bezel. */
    private fun line(
        canvas: Canvas, value: String, baseline: Float, textSize: Float, color: Int, face: Typeface = semibold
    ) = textAt(
        canvas, value, 0f, baseline, textSize, color, CockpitLayout.chord(baseline - textSize * 0.72f, baseline), face
    )

    private fun textAt(
        canvas: Canvas, value: String, x: Float, baseline: Float, textSize: Float, color: Int,
        maxWidth: Float = Float.MAX_VALUE, face: Typeface = semibold, align: Paint.Align = Paint.Align.CENTER
    ) {
        text.typeface = face
        text.textAlign = align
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
            Icon.FLAG -> {
                path.addRect(x - h * 0.7f, y - h * 0.9f, x - h * 0.45f, y + h * 0.95f, Path.Direction.CW)
                path.moveTo(x - h * 0.45f, y - h * 0.9f)
                path.lineTo(x + h * 0.85f, y - h * 0.38f)
                path.lineTo(x - h * 0.45f, y + h * 0.15f)
            }
        }
        path.close()
        fill.color = color
        canvas.drawPath(path, fill)
    }

    private companion object {
        const val PRESSED = 0x40FFFFFF
    }
}
