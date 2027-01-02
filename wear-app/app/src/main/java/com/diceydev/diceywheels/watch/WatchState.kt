package com.diceydev.diceywheels.watch

/** The ride the phone last told us about, kept until the phone itself says it is over. */
data class KnownRide(val rideState: Int, val durationSec: Int, val seenAtMs: Long) {
    /** A phone that never came back must not block the next ride for good. */
    fun expired(nowMs: Long) = nowMs - seenAtMs > MAX_AGE_MS

    companion object {
        const val MAX_AGE_MS = 12L * 60L * 60L * 1000L
    }
}

/** Everything the cockpit draws. Published by [WatchTelemetryService] on the main thread. */
data class WatchState(
    val broadcasting: Boolean = false,
    val discoverable: Boolean = false,
    val link: Link = Link.NONE,
    val issue: Issue? = null,
    val issueCode: Int = 0,
    val heartSensorAvailable: Boolean = true,
    val bpm: Int? = null,
    val latestRrMs: Int? = null,
    val batteryPct: Int = 100,
    val telemetry: BleProtocol.RideTelemetryFrame = BleProtocol.RideTelemetryFrame(),
    /** The phone was sending telemetry but has gone quiet; its readings have been cleared. */
    val telemetryStale: Boolean = false,
    val start: RideStart.Phase = RideStart.Phase.NONE,
    val lastKnownRide: KnownRide? = null,
    /** Riding time of the last ride this watch saw finish, or 0. */
    val lastRideSec: Int = 0
) {
    /**
     * Based on subscriptions, not on the raw connection. The watch's system link to its paired
     * phone also reaches our GATT server, whether or not Dicey Wheels is listening.
     */
    enum class Link { NONE, HEART_RATE_ONLY, COMPANION }

    enum class Issue { BLUETOOTH_OFF, PERMISSIONS, ADVERTISING, GATT }

    val riding: Boolean get() = telemetry.rideState != BleProtocol.STATE_IDLE

    /** A ride was under way and the phone has not confirmed since that it is, or that it ended. */
    val phoneLost: Boolean get() = lastKnownRide != null && !riding

    val lastKnownRideState: Int get() = lastKnownRide?.rideState ?: BleProtocol.STATE_IDLE

    val starting: Boolean
        get() = start == RideStart.Phase.WAITING_FOR_PHONE || start == RideStart.Phase.REQUESTED

    fun withFrame(frame: BleProtocol.RideTelemetryFrame, nowMs: Long): WatchState {
        val active = frame.rideState != BleProtocol.STATE_IDLE
        return copy(
            telemetry = frame,
            telemetryStale = false,
            lastKnownRide = if (active) KnownRide(frame.rideState, frame.durationSec, nowMs) else null,
            // A ride that ended while we were out of touch has a length only the phone knows.
            lastRideSec = if (!active && riding) telemetry.durationSec else lastRideSec
        )
    }

    /** Losing the phone clears its readings, but never the fact that a ride was under way. */
    fun withLink(next: Link): WatchState =
        if (next == Link.COMPANION) copy(link = next)
        else copy(link = next, telemetry = BleProtocol.RideTelemetryFrame(), telemetryStale = false)

    /** One line for the ongoing notification and the watch-face chip. */
    val summary: String
        get() = when {
            issue == Issue.BLUETOOTH_OFF -> "Bluetooth is off"
            issue == Issue.PERMISSIONS -> "Permission needed"
            phoneLost -> "Phone lost · last ${rideLabel(lastKnownRideState)}"
            issue != null -> "Bluetooth problem"
            starting -> "Connecting to phone…"
            link == Link.NONE -> if (discoverable) "Ready to connect" else "Starting"
            link == Link.HEART_RATE_ONLY -> "Sharing heart rate"
            telemetry.rideState == BleProtocol.STATE_RECORDING -> "Recording ride"
            telemetry.rideState == BleProtocol.STATE_AUTO_PAUSED -> "Waiting for bike"
            telemetry.rideState == BleProtocol.STATE_MANUAL_PAUSED -> "Ride paused"
            else -> "Connected to phone"
        }
}

fun rideLabel(rideState: Int) = if (rideState == BleProtocol.STATE_RECORDING) "REC" else "paused"

/**
 * One tap on START, carried through until the phone confirms it is recording.
 *
 * The rider may tap long before the phone has found the watch. The request waits for the phone for
 * [TIMEOUT_MS], then gives up for good, so a ride never starts by surprise minutes later.
 */
class RideStart {
    enum class Phase { NONE, WAITING_FOR_PHONE, REQUESTED, FAILED }

    var phase = Phase.NONE
        private set
    private var deadlineMs = 0L

    val pending: Boolean get() = phase == Phase.WAITING_FOR_PHONE || phase == Phase.REQUESTED

    fun arm(nowMs: Long) {
        phase = Phase.WAITING_FOR_PHONE
        deadlineMs = nowMs + TIMEOUT_MS
    }

    /** Sends the start as soon as the phone listens. Returns true when it went out just now. */
    fun onLink(companion: Boolean, nowMs: Long, send: () -> Boolean): Boolean {
        if (!companion) {
            // Unconfirmed and cut off: ask again on reconnecting. The phone ignores a repeat.
            if (phase == Phase.REQUESTED) phase = Phase.WAITING_FOR_PHONE
            return false
        }
        if (phase != Phase.WAITING_FOR_PHONE || nowMs >= deadlineMs || !send()) return false
        phase = Phase.REQUESTED
        deadlineMs = nowMs + TIMEOUT_MS
        return true
    }

    /** The phone reports a ride. Returns true when that answers our request. */
    fun onRiding(): Boolean {
        val answered = pending
        phase = Phase.NONE
        return answered
    }

    /** Returns true when the request has just run out of time. */
    fun expire(nowMs: Long): Boolean {
        if (!pending || nowMs < deadlineMs) return false
        phase = Phase.FAILED
        return true
    }

    fun cancel() {
        phase = Phase.NONE
    }

    companion object {
        /** Covers a full phone scan, connection and service discovery. */
        const val TIMEOUT_MS = 15_000L
    }
}
