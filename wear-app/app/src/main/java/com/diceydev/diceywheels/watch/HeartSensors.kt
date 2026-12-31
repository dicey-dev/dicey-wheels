package com.diceydev.diceywheels.watch

import kotlin.math.roundToInt

/**
 * Turns raw heart sensor events into what may honestly be broadcast.
 *
 * RR intervals only ever come from the spacing of two consecutive, confident TYPE_HEART_BEAT
 * events. They are never derived from BPM.
 */
class HeartTracker {
    var bpm: Int? = null
        private set
    var latestRrMs: Int? = null
        private set
    private var bpmAtMs = 0L
    private var rrAtMs = 0L
    private var lastBeatNs = 0L
    private val pendingRr = ArrayDeque<Int>()

    /** Returns true when a valid reading was accepted. Anything else clears the previous one. */
    fun onHeartRate(value: Float?, accuracy: Int, nowMs: Long): Boolean {
        val reading = value?.takeIf { it.isFinite() }?.roundToInt() ?: 0
        if (accuracy <= ACCURACY_UNRELIABLE || reading !in 26..240) {
            clear()
            return false
        }
        bpm = reading
        bpmAtMs = nowMs
        return true
    }

    fun onAccuracy(accuracy: Int) {
        if (accuracy <= ACCURACY_UNRELIABLE) clear()
    }

    fun onBeat(timestampNs: Long, confidence: Float, nowMs: Long) {
        if (confidence < MIN_BEAT_CONFIDENCE) {
            // A doubtful beat breaks the chain; measuring across it would report two beats as one.
            lastBeatNs = 0L
            return
        }
        val previous = lastBeatNs
        lastBeatNs = timestampNs
        if (previous <= 0L || timestampNs <= previous) return
        val ms = ((timestampNs - previous) / 1_000_000.0).roundToInt()
        if (ms !in 260..2400) return
        if (pendingRr.size == BleProtocol.MAX_RR_PER_PACKET) pendingRr.removeFirst()
        pendingRr.addLast(ms)
        latestRrMs = ms
        rrAtMs = nowMs
    }

    /** Each measured interval is broadcast exactly once. */
    fun drainRr(): List<Int> = pendingRr.toList().also { pendingRr.clear() }

    /** Drops readings the sensor has stopped refreshing. Returns true if anything changed. */
    fun expire(nowMs: Long): Boolean {
        val before = bpm to latestRrMs
        if (bpm != null && nowMs - bpmAtMs > FRESH_MS) clear()
        if (latestRrMs != null && nowMs - rrAtMs > FRESH_MS) latestRrMs = null
        return before != (bpm to latestRrMs)
    }

    /** Off the wrist: nothing measured before this moment may be shown or sent. */
    fun clear() {
        bpm = null
        latestRrMs = null
        lastBeatNs = 0L
        pendingRr.clear()
    }

    companion object {
        /** SENSOR_STATUS_UNRELIABLE; SENSOR_STATUS_NO_CONTACT is -1. */
        const val ACCURACY_UNRELIABLE = 0
        /** TYPE_HEART_RATE is an on-change sensor, so a steady pulse may be silent for a while. */
        const val FRESH_MS = 10_000L
        private const val MIN_BEAT_CONFIDENCE = 0.5f
    }
}
