package com.diceydev.diceywheels.watch

import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.sqrt

/** Finishing a ride takes two deliberate taps within three seconds. */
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
        const val WINDOW_MS = 3_000L
        const val BOUNCE_MS = 150L
    }
}

/** A box in units of the display diameter, measured from the display centre. */
data class Box(val left: Float, val top: Float, val right: Float, val bottom: Float) {
    val radius: Float get() = minOf(right - left, bottom - top) / 2f

    /** Distance from the display centre to the farthest point of this fully rounded pill. */
    val reach: Float
        get() {
            val dx = max(kotlin.math.abs(left + radius), kotlin.math.abs(right - radius))
            val dy = max(kotlin.math.abs(top + radius), kotlin.math.abs(bottom - radius))
            return hypot(dx, dy) + radius
        }
}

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
    val BUTTON_FULL = Box(-0.27f, 0.245f, 0.27f, 0.415f)
    val BUTTON_WIDE = Box(-0.30f, 0.245f, 0.055f, 0.415f)
    val BUTTON_SMALL = Box(0.09f, 0.245f, 0.30f, 0.415f)
    val BUTTON_LEFT = Box(-0.29f, 0.245f, -0.12f, 0.415f)
    val BUTTON_MIDDLE = Box(-0.085f, 0.245f, 0.085f, 0.415f)
    val BUTTON_RIGHT = Box(0.12f, 0.245f, 0.29f, 0.415f)

    const val HERO_BASELINE = 0.035f
    const val CAPTION_BASELINE = 0.108f
    const val DETAIL_BASELINE = 0.190f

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
