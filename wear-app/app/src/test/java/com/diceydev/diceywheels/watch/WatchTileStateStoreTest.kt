package com.diceydev.diceywheels.watch

import android.content.Context
import com.diceydev.diceywheels.watch.TileModel.Action
import com.diceydev.diceywheels.watch.TileModel.Kind
import com.diceydev.diceywheels.watch.WatchState.Link
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class WatchTileStateStoreTest {
    private val context: Context = RuntimeEnvironment.getApplication()
    private val now = 1_800_000_000_000L
    private val frame = BleProtocol.RideTelemetryFrame(
        obdConnected = true, rideState = BleProtocol.STATE_RECORDING, durationSec = 1_458
    )
    private val riding = WatchState(broadcasting = true, link = Link.COMPANION, bpm = 138).withFrame(frame, now)

    private fun tile(state: WatchState, live: Boolean = true, at: Long = now) =
        TileModel.resolve(WatchTileSnapshot.of(state), live, at)

    @Test
    fun snapshotsSurviveTheProcess() {
        assertEquals(WatchTileSnapshot(), WatchTileStateStore(context).read())
        for (snapshot in listOf(
            WatchTileSnapshot(
                ride = KnownRide(BleProtocol.STATE_AUTO_PAUSED, 1_458, now), phoneLinked = true, bikeConnected = true,
                starting = true, bpm = 138, lastRideSec = 4_320
            ),
            WatchTileSnapshot(lastRideSec = 60)
        )) {
            WatchTileStateStore(context).write(snapshot)
            assertEquals(snapshot, WatchTileStateStore(context).read())
        }
    }

    @Test
    fun idleOffersOneTapStart() {
        val fresh = tile(WatchState(), live = false)
        assertEquals(Kind.IDLE, fresh.kind)
        assertEquals("Tap to ride", fresh.status)
        assertEquals("Ready to ride", fresh.headline)
        assertEquals("START RIDE", fresh.button)
        assertEquals(Action.START_RIDE, fresh.action)

        val linked = WatchState(broadcasting = true, link = Link.COMPANION, lastRideSec = 4_320)
        assertEquals("Phone linked", tile(linked).status)
        assertEquals("Last: 1h 12m", tile(linked).headline)
        val bike = linked.copy(telemetry = BleProtocol.RideTelemetryFrame(obdConnected = true))
        assertEquals("Bike ready", tile(bike).status)
        assertEquals("nothing is linked once the service is gone", "Tap to ride", tile(bike, live = false).status)
    }

    @Test
    fun startingWaitsVisibly() {
        val starting = WatchState(broadcasting = true, start = RideStart.Phase.WAITING_FOR_PHONE)
        assertEquals(Kind.CONNECTING, tile(starting).kind)
        assertEquals("Connecting to phone…", tile(starting).headline)
        assertEquals(Action.OPEN, tile(starting).action)
        assertEquals(Kind.IDLE, tile(starting, live = false).kind)
        assertEquals(Kind.IDLE, tile(starting.copy(start = RideStart.Phase.FAILED)).kind)
    }

    @Test
    fun recordingShowsASnapshot() {
        val model = tile(riding)
        assertEquals(Kind.RECORDING, model.kind)
        assertEquals("REC", model.status)
        assertEquals(CarbonChrono.CRIMSON, model.accent)
        assertEquals("24:18", model.headline)
        assertEquals(138, model.bpm)
        assertEquals("Open cockpit", model.button)
    }

    @Test
    fun pausesAreCalm() {
        val manual = tile(riding.withFrame(frame.copy(rideState = BleProtocol.STATE_MANUAL_PAUSED), now))
        val auto = tile(riding.withFrame(frame.copy(rideState = BleProtocol.STATE_AUTO_PAUSED), now))
        assertEquals("Paused", manual.status)
        assertEquals("Waiting for bike", auto.status)
        for (model in listOf(manual, auto)) {
            assertEquals(Kind.PAUSED, model.kind)
            assertEquals(CarbonChrono.PAUSED, model.accent)
        }
    }

    @Test
    fun aLostRideIsNeverShownAsIdle() {
        val later = now + 150_000L
        for (model in listOf(
            tile(riding.withLink(Link.NONE), at = later),
            tile(riding.withLink(Link.HEART_RATE_ONLY), at = later),
            tile(riding.withLink(Link.NONE).withLink(Link.COMPANION), at = later),
            // The process died without a goodbye, so the snapshot still claims a link.
            tile(riding, live = false, at = later)
        )) {
            assertEquals(Kind.LOST, model.kind)
            assertEquals("Phone lost", model.status)
            assertEquals(CarbonChrono.ORANGE, model.accent)
            assertEquals("Last REC · 2m ago", model.detail)
            assertEquals(Action.RECONNECT, model.action)
        }
        val nextDay = now + KnownRide.MAX_AGE_MS + 1
        assertEquals(Kind.IDLE, tile(riding.withLink(Link.NONE), at = nextDay).kind)
    }

    @Test
    fun onlyRealChangesRefreshTheTile() {
        val saved = WatchTileSnapshot.of(riding)
        assertTrue(saved.differsFrom(null))
        val ticking = riding.copy(bpm = 140).withFrame(frame.copy(durationSec = 1_459), now + 1_000L)
        assertFalse(WatchTileSnapshot.of(ticking).differsFrom(saved))
        assertTrue(WatchTileSnapshot.of(riding.withLink(Link.NONE)).differsFrom(saved))
        val paused = riding.withFrame(frame.copy(rideState = BleProtocol.STATE_MANUAL_PAUSED), now)
        assertTrue(WatchTileSnapshot.of(paused).differsFrom(saved))
        val ended = riding.withFrame(BleProtocol.RideTelemetryFrame(), now)
        assertTrue(WatchTileSnapshot.of(ended).differsFrom(saved))
        assertNull(WatchTileSnapshot.of(ended).ride)
    }
}
