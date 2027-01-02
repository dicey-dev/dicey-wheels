package com.diceydev.diceywheels.watch

import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.sqrt

/** Finishing a ride takes two deliberate taps within 3.5 seconds. */
class FinishGuard {
    private var armedAtMs: Long? = null

    fun isArmed(nowMs: Long): Boolean = armedAtMs?.let { nowMs - it < WINDOW_MS } == true

    /** Returns true when this tap confirms the finish. */
    fun tap(nowMs: Long): Boolean {
        val armedAt = armedAtMs
        if (armedAt == null || nowMs - armedAt >= WINDOW_MS) {
            armedAtMs = nowMs
            return false
        }
        // Vibration or a wet glove can register twice; that is not a second tap.
        if (nowMs - armedAt < BOUNCE_MS) return false
        armedAtMs = null
        return true
    }

    fun disarm() {
        armedAtMs = null
    }

    companion object {
        const val WINDOW_MS = 3_500L
        const val BOUNCE_MS = 150L
    }
}

/** A box in units of the display diameter, measured from the display centre. */
data class Box(val left: Float, val top: Float, val right: Float, val bottom: Float) {
    val radius: Float get() = minOf(right - left, bottom - top) / 2f

    fun contains(x: Float, y: Float) = x in left..right && y in top..bottom

    /** Distance from the display centre to the farthest point of this fully rounded pill. */
    val reach: Float
        get() {
            val dx = max(kotlin.math.abs(left + radius), kotlin.math.abs(right - radius))
            val dy = max(kotlin.math.abs(top + radius), kotlin.math.abs(bottom - radius))
            return hypot(dx, dy) + radius
        }
}

/** Where a control is drawn, and the larger area that answers to a glove. */
data class Slot(val box: Box, val hit: Box = box, val edge: Boolean = false)

/**
 * Round-display geometry shared by the 40 mm (432 px) and 44 mm (480 px) Galaxy Watch 7.
 * Everything is proportional, so one set of numbers covers both.
 */
object CockpitLayout {
    const val ARC_START = 150f
    const val ARC_SWEEP = 240f
    const val ARC_STROKE = 0.034f
    /** Centre line of the RPM arc. */
    const val ARC_RADIUS = 0.474f
    const val TICK_OUTER = 0.449f
    const val TICK_INNER = 0.436f
    const val TICK_INNER_MAJOR = 0.426f

    /** Content beside the arc stays inside the ticks. */
    const val SAFE_RADIUS = 0.415f
    /** Below the open ends of the arc content may approach the bezel. */
    const val SAFE_RADIUS_BOTTOM = 0.485f

    val STATUS = Box(-0.22f, -0.355f, 0.22f, -0.262f)
    const val DOTS_Y = -0.392f

    /** Speed owns the centre. Unit and heart rate share the line below, each at a fixed place. */
    const val SPEED_BASELINE = 0.055f
    const val SPEED_SIZE = 0.34f
    const val SLOT_BASELINE = 0.160f
    const val UNIT_CENTER = -0.135f
    const val HEART_CENTER = 0.060f
    const val BPM_LEFT = 0.105f

    /** Curved shapes that run out to the bezel are clipped to this circle. */
    const val EDGE_RADIUS = 0.475f

    private val PILL = Slot(Box(-0.33f, 0.085f, 0.33f, 0.285f), Box(-0.5f, 0.06f, 0.5f, 0.30f))
    private val FOOTER = Slot(Box(-0.21f, 0.325f, 0.21f, 0.43f), Box(-0.5f, 0.30f, 0.5f, 0.5f))
    private val WEDGE = Slot(Box(-0.36f, 0.215f, 0.36f, 0.5f), Box(-0.5f, 0.20f, 0.5f, 0.5f), edge = true)
    private val LEFT = Slot(Box(-0.5f, -0.215f, -0.022f, 0.215f), edge = true)
    private val RIGHT = Slot(Box(0.022f, -0.215f, 0.5f, 0.215f), edge = true)

    fun slot(action: CockpitAction): Slot = when (action) {
        CockpitAction.START_RIDE, CockpitAction.RESOLVE -> PILL
        CockpitAction.SHARE_HEART_RATE, CockpitAction.STOP_SHARING -> FOOTER
        // Below the middle of START, so a double tap on that does not cancel it.
        CockpitAction.CANCEL_START -> Slot(Box(-0.17f, 0.305f, 0.17f, 0.42f), Box(-0.5f, 0.26f, 0.5f, 0.5f))
        CockpitAction.HIGHLIGHT, CockpitAction.OPEN_CONTROLS, CockpitAction.RECONNECT -> WEDGE
        CockpitAction.PAUSE, CockpitAction.RESUME, CockpitAction.STAY_PAUSED -> LEFT
        CockpitAction.FINISH -> RIGHT
        CockpitAction.FORGET_RIDE -> Slot(Box(-0.36f, -0.13f, 0.36f, 0.09f), Box(-0.5f, -0.2f, 0.5f, 0.2f))
        CockpitAction.OPEN_GAUGE -> Slot(Box(-0.24f, 0.26f, 0.24f, 0.40f), Box(-0.5f, 0.23f, 0.5f, 0.5f))
        CockpitAction.FLIP_PAGE -> Slot(Box(-0.25f, -0.5f, 0.25f, -0.24f))
    }

    /** Widest text that fits between the ticks for a line spanning [top]..[bottom]. */
    fun chord(top: Float, bottom: Float): Float {
        val y = max(kotlin.math.abs(top), kotlin.math.abs(bottom))
        return 2f * sqrt((SAFE_RADIUS * SAFE_RADIUS - y * y).coerceAtLeast(0f))
    }
}

fun formatRideDuration(totalSec: Int): String {
    val s = totalSec.coerceAtLeast(0)
    val h = s / 3600
    val mm = ((s % 3600) / 60).toString().padStart(2, '0')
    val ss = (s % 60).toString().padStart(2, '0')
    return if (h > 0) "$h:$mm:$ss" else "$mm:$ss"
}

/** "1h 12m", "42m" or "35s". */
fun formatRideLength(totalSec: Int): String {
    val s = totalSec.coerceAtLeast(0)
    return when {
        s >= 3600 -> "${s / 3600}h ${(s % 3600) / 60}m"
        s >= 60 -> "${s / 60}m"
        else -> "${s}s"
    }
}

fun formatAge(ageMs: Long): String {
    val minutes = ageMs.coerceAtLeast(0L) / 60_000L
    return when {
        minutes < 1 -> "just now"
        minutes < 60 -> "${minutes}m ago"
        else -> "${minutes / 60}h ago"
    }
}

enum class CockpitScreen { PROMPT, ISSUE, LOST, RIDING, STARTING, IDLE }

enum class CockpitPage { GAUGE, CONTROLS }

enum class CockpitAction {
    RESOLVE, START_RIDE, CANCEL_START, SHARE_HEART_RATE, STOP_SHARING,
    HIGHLIGHT, OPEN_CONTROLS, OPEN_GAUGE, FLIP_PAGE,
    PAUSE, RESUME, STAY_PAUSED, FINISH, RECONNECT, FORGET_RIDE
}

data class StatusPill(val label: String, val color: Int)

/** Every decision the cockpit makes about what to show, kept apart from how it is drawn. */
object CockpitLogic {
    const val NO_VALUE = "—"
    /** A drag this far across the display, in diameters, changes page. */
    const val SWIPE_DISTANCE = 0.18f

    fun screen(state: WatchState, needsRider: Boolean): CockpitScreen = when {
        needsRider -> CockpitScreen.PROMPT
        state.riding -> CockpitScreen.RIDING
        state.phoneLost -> CockpitScreen.LOST
        state.issue != null -> CockpitScreen.ISSUE
        state.starting -> CockpitScreen.STARTING
        else -> CockpitScreen.IDLE
    }

    fun hasPages(screen: CockpitScreen) = screen == CockpitScreen.RIDING || screen == CockpitScreen.LOST

    /** The centre only ever holds speed. Without one it holds a dash, never another reading. */
    fun speedText(state: WatchState): String =
        state.telemetry.speedDisplay?.roundToInt()?.toString() ?: NO_VALUE

    fun heartText(state: WatchState): String = state.bpm?.toString() ?: NO_VALUE

    fun rideStatus(state: WatchState): StatusPill {
        val ride = state.telemetry
        return when {
            // Link restored, first frame still on its way.
            state.phoneLost && state.link == WatchState.Link.COMPANION ->
                StatusPill("RECONNECTING", CarbonChrono.ORANGE)
            state.phoneLost -> StatusPill("PHONE LOST", CarbonChrono.ORANGE)
            // While paused the phone may send nothing for minutes, so silence means nothing there.
            ride.rideState == BleProtocol.STATE_AUTO_PAUSED -> StatusPill("WAITING FOR BIKE", CarbonChrono.PAUSED)
            ride.rideState == BleProtocol.STATE_MANUAL_PAUSED -> StatusPill("PAUSED", CarbonChrono.PAUSED)
            state.telemetryStale -> StatusPill("NO SIGNAL", CarbonChrono.ORANGE)
            !ride.obdConnected && ride.speedDisplay == null -> StatusPill("NO BIKE", CarbonChrono.ORANGE)
            else -> StatusPill("REC ${formatRideDuration(ride.durationSec)}", CarbonChrono.CRIMSON)
        }
    }

    fun readiness(state: WatchState): StatusPill {
        val companion = state.link == WatchState.Link.COMPANION
        return when {
            state.start == RideStart.Phase.FAILED ->
                StatusPill(if (companion) "Phone did not start" else "Phone not reached", CarbonChrono.ORANGE)
            companion && state.telemetry.obdConnected -> StatusPill("Bike ready", CarbonChrono.EMERALD)
            companion -> StatusPill("Phone linked", CarbonChrono.EMERALD)
            state.link == WatchState.Link.HEART_RATE_ONLY -> StatusPill("Sharing heart rate", CarbonChrono.HEART)
            state.broadcasting -> StatusPill("Looking for phone", CarbonChrono.PAUSED)
            else -> StatusPill("Tap to ride", CarbonChrono.PAUSED)
        }
    }

    fun actions(screen: CockpitScreen, page: CockpitPage, state: WatchState): List<CockpitAction> = when (screen) {
        CockpitScreen.PROMPT ->
            if (state.broadcasting) listOf(CockpitAction.RESOLVE, CockpitAction.STOP_SHARING)
            else listOf(CockpitAction.RESOLVE)
        CockpitScreen.ISSUE -> listOf(CockpitAction.STOP_SHARING)
        CockpitScreen.STARTING -> listOf(CockpitAction.CANCEL_START)
        CockpitScreen.IDLE -> listOf(
            CockpitAction.START_RIDE,
            if (state.broadcasting) CockpitAction.STOP_SHARING else CockpitAction.SHARE_HEART_RATE
        )
        CockpitScreen.LOST ->
            if (page == CockpitPage.GAUGE) listOf(CockpitAction.FLIP_PAGE, CockpitAction.RECONNECT)
            else listOf(CockpitAction.FLIP_PAGE, CockpitAction.FORGET_RIDE, CockpitAction.OPEN_GAUGE)
        CockpitScreen.RIDING -> {
            val rideState = state.telemetry.rideState
            if (page == CockpitPage.GAUGE) listOf(
                CockpitAction.FLIP_PAGE,
                // A highlight tap that lands just after an auto-pause must do nothing to the ride.
                if (rideState == BleProtocol.STATE_RECORDING) CockpitAction.HIGHLIGHT else CockpitAction.OPEN_CONTROLS
            ) else listOf(
                CockpitAction.FLIP_PAGE,
                when (rideState) {
                    BleProtocol.STATE_AUTO_PAUSED -> CockpitAction.STAY_PAUSED
                    BleProtocol.STATE_MANUAL_PAUSED -> CockpitAction.RESUME
                    else -> CockpitAction.PAUSE
                },
                CockpitAction.FINISH,
                CockpitAction.OPEN_GAUGE
            )
        }
    }

    /** [dragged] is in display diameters, positive to the right. */
    fun pageAfterSwipe(from: CockpitPage, dragged: Float): CockpitPage = when {
        dragged <= -SWIPE_DISTANCE -> CockpitPage.CONTROLS
        dragged >= SWIPE_DISTANCE -> CockpitPage.GAUGE
        else -> from
    }
}
