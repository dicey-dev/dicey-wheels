package com.diceydev.diceywheels.watch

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
    val telemetryStale: Boolean = false
) {
    /**
     * Based on subscriptions, not on the raw connection. The watch's system link to its paired
     * phone also reaches our GATT server, whether or not Dicey Wheels is listening.
     */
    enum class Link { NONE, HEART_RATE_ONLY, COMPANION }

    enum class Issue { BLUETOOTH_OFF, PERMISSIONS, ADVERTISING, GATT }

    val riding: Boolean get() = telemetry.rideState != BleProtocol.STATE_IDLE

    /** One line for the ongoing notification and the watch-face chip. */
    val summary: String
        get() = when {
            issue == Issue.BLUETOOTH_OFF -> "Bluetooth is off"
            issue == Issue.PERMISSIONS -> "Permission needed"
            issue != null -> "Bluetooth problem"
            link == Link.NONE -> if (discoverable) "Ready to connect" else "Starting"
            link == Link.HEART_RATE_ONLY -> "Sharing heart rate"
            telemetry.rideState == BleProtocol.STATE_RECORDING -> "Recording ride"
            telemetry.rideState == BleProtocol.STATE_AUTO_PAUSED -> "Waiting for bike"
            telemetry.rideState == BleProtocol.STATE_MANUAL_PAUSED -> "Ride paused"
            else -> "Connected to phone"
        }
}
