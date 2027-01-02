package com.diceydev.diceywheels.watch

import android.content.Context
import android.content.SharedPreferences

/** What the Tile needs to draw itself after the app's process has gone. */
data class WatchTileSnapshot(
    val ride: KnownRide? = null,
    val phoneLinked: Boolean = false,
    val bikeConnected: Boolean = false,
    val starting: Boolean = false,
    val bpm: Int? = null,
    val lastRideSec: Int = 0
) {
    /** True when the Tile would look different, apart from readings that change all the time. */
    fun differsFrom(other: WatchTileSnapshot?) = other == null || settled() != other.settled()

    private fun settled() = copy(ride = ride?.copy(durationSec = 0, seenAtMs = 0L), bpm = null)

    companion object {
        fun of(state: WatchState) = WatchTileSnapshot(
            ride = state.lastKnownRide,
            phoneLinked = state.link == WatchState.Link.COMPANION && !state.phoneLost,
            bikeConnected = state.telemetry.obdConnected,
            starting = state.starting,
            bpm = state.bpm,
            lastRideSec = state.lastRideSec
        )
    }
}

class WatchTileStateStore(private val preferences: SharedPreferences) {
    constructor(context: Context) : this(context.getSharedPreferences("tile", Context.MODE_PRIVATE))

    fun read(): WatchTileSnapshot {
        val rideState = preferences.getInt(RIDE_STATE, BleProtocol.STATE_IDLE)
        return WatchTileSnapshot(
            ride = if (rideState == BleProtocol.STATE_IDLE) null
            else KnownRide(rideState, preferences.getInt(DURATION, 0), preferences.getLong(SEEN_AT, 0L)),
            phoneLinked = preferences.getBoolean(PHONE, false),
            bikeConnected = preferences.getBoolean(BIKE, false),
            starting = preferences.getBoolean(STARTING, false),
            bpm = preferences.getInt(BPM, 0).takeIf { it > 0 },
            lastRideSec = preferences.getInt(LAST_RIDE, 0)
        )
    }

    fun write(snapshot: WatchTileSnapshot) {
        preferences.edit()
            .putInt(RIDE_STATE, snapshot.ride?.rideState ?: BleProtocol.STATE_IDLE)
            .putInt(DURATION, snapshot.ride?.durationSec ?: 0)
            .putLong(SEEN_AT, snapshot.ride?.seenAtMs ?: 0L)
            .putBoolean(PHONE, snapshot.phoneLinked)
            .putBoolean(BIKE, snapshot.bikeConnected)
            .putBoolean(STARTING, snapshot.starting)
            .putInt(BPM, snapshot.bpm ?: 0)
            .putInt(LAST_RIDE, snapshot.lastRideSec)
            .apply()
    }

    private companion object {
        const val RIDE_STATE = "rideState"
        const val DURATION = "durationSec"
        const val SEEN_AT = "seenAtMs"
        const val PHONE = "phoneLinked"
        const val BIKE = "bikeConnected"
        const val STARTING = "starting"
        const val BPM = "bpm"
        const val LAST_RIDE = "lastRideSec"
    }
}

/** What the Tile says. Resolved without Android so every state can be tested. */
data class TileModel(
    val kind: Kind,
    /** Short status with its dot, e.g. "REC". */
    val status: String,
    val accent: Int,
    val headline: String,
    val detail: String? = null,
    val bpm: Int? = null,
    val button: String,
    val action: Action
) {
    enum class Kind { IDLE, CONNECTING, RECORDING, PAUSED, LOST }
    enum class Action { START_RIDE, OPEN, RECONNECT }

    companion object {
        /** [live] is whether the service behind the snapshot still runs; without it no link is current. */
        fun resolve(snapshot: WatchTileSnapshot, live: Boolean, nowMs: Long): TileModel {
            val ride = snapshot.ride?.takeUnless { it.expired(nowMs) }
            val linked = live && snapshot.phoneLinked
            return when {
                ride != null && !linked -> TileModel(
                    Kind.LOST, "Phone lost", CarbonChrono.ORANGE,
                    headline = formatRideDuration(ride.durationSec),
                    detail = "Last ${rideLabel(ride.rideState)} · ${formatAge(nowMs - ride.seenAtMs)}",
                    button = "Reconnect", action = Action.RECONNECT
                )
                ride != null && ride.rideState == BleProtocol.STATE_RECORDING -> TileModel(
                    Kind.RECORDING, "REC", CarbonChrono.CRIMSON,
                    headline = formatRideDuration(ride.durationSec), bpm = snapshot.bpm,
                    button = "Open cockpit", action = Action.OPEN
                )
                ride != null -> TileModel(
                    Kind.PAUSED,
                    if (ride.rideState == BleProtocol.STATE_AUTO_PAUSED) "Waiting for bike" else "Paused",
                    CarbonChrono.PAUSED,
                    headline = formatRideDuration(ride.durationSec), bpm = snapshot.bpm,
                    button = "Open cockpit", action = Action.OPEN
                )
                live && snapshot.starting -> TileModel(
                    Kind.CONNECTING, "Starting ride", CarbonChrono.EMERALD,
                    headline = "Connecting to phone…",
                    button = "Open", action = Action.OPEN
                )
                else -> TileModel(
                    Kind.IDLE,
                    when {
                        linked && snapshot.bikeConnected -> "Bike ready"
                        linked -> "Phone linked"
                        else -> "Tap to ride"
                    },
                    if (linked) CarbonChrono.EMERALD else CarbonChrono.PAUSED,
                    headline = lastRideLine(snapshot.lastRideSec),
                    button = "START RIDE", action = Action.START_RIDE
                )
            }
        }
    }
}

fun lastRideLine(lastRideSec: Int) =
    if (lastRideSec > 0) "Last: ${formatRideLength(lastRideSec)}" else "Ready to ride"
