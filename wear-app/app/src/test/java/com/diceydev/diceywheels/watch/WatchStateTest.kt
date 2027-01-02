package com.diceydev.diceywheels.watch

import com.diceydev.diceywheels.watch.RideStart.Phase
import com.diceydev.diceywheels.watch.WatchState.Link
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class WatchStateTest {
    private val recording = BleProtocol.RideTelemetryFrame(
        obdConnected = true, rideState = BleProtocol.STATE_RECORDING, speedDisplay = 79f, rpm = 6_500, durationSec = 1_458
    )
    private val idle = BleProtocol.RideTelemetryFrame()
    private val linked = WatchState(broadcasting = true, discoverable = true, link = Link.COMPANION)

    @Test
    fun losingThePhoneMidRideKeepsTheLastKnownRide() {
        val lost = linked.withFrame(recording, 1_000L).withLink(Link.NONE)
        assertTrue(lost.phoneLost)
        assertEquals(BleProtocol.STATE_RECORDING, lost.lastKnownRideState)
        assertEquals(KnownRide(BleProtocol.STATE_RECORDING, 1_458, 1_000L), lost.lastKnownRide)
        assertEquals("Phone lost · last REC", lost.summary)
        assertNull("old readings are not shown as current", lost.telemetry.speedDisplay)
    }

    @Test
    fun onlyThePhoneCanEndALostRide() {
        val back = linked.withFrame(recording, 1_000L).withLink(Link.NONE).withLink(Link.COMPANION)
        assertTrue("still unconfirmed until the first frame", back.phoneLost)
        assertFalse(back.withFrame(recording, 2_000L).phoneLost)
        val ended = back.withFrame(idle, 2_000L)
        assertFalse(ended.phoneLost)
        assertNull(ended.lastKnownRide)
        assertEquals("its length is unknown to us", 0, ended.lastRideSec)
    }

    @Test
    fun disconnectingWhileIdleIsNotALoss() {
        assertFalse(linked.withFrame(idle, 1_000L).withLink(Link.NONE).phoneLost)
    }

    @Test
    fun remembersTheRideItSawFinish() {
        val done = linked.withFrame(recording, 1_000L).withFrame(idle, 2_000L)
        assertEquals(1_458, done.lastRideSec)
        assertEquals("kept across later idle frames", 1_458, done.withFrame(idle, 3_000L).lastRideSec)
    }

    @Test
    fun startWaitsForThePhoneAndIsSentOnce() {
        val start = RideStart()
        var sent = 0
        val send = { sent++; true }
        assertFalse("nothing was asked for", start.onLink(true, 0L, send))
        start.arm(0L)
        assertFalse(start.onLink(false, 9_000L, send))
        assertFalse("still waiting past the old six seconds", start.expire(14_999L))
        assertTrue(start.onLink(true, 14_999L, send))
        assertFalse(start.onLink(true, 15_000L, send))
        assertEquals(1, sent)
        assertEquals(Phase.REQUESTED, start.phase)
        assertTrue(start.onRiding())
        assertEquals(Phase.NONE, start.phase)
        assertFalse("a later ride is not our doing", start.onRiding())
    }

    @Test
    fun anExpiredStartNeverFiresLater() {
        val start = RideStart()
        start.arm(0L)
        assertFalse("too late even before the next tick", start.onLink(true, 15_000L) { true })
        assertTrue(start.expire(15_000L))
        assertFalse(start.expire(16_000L))
        assertEquals(Phase.FAILED, start.phase)
        assertFalse(start.onLink(true, 17_000L) { error("must not send") })
    }

    @Test
    fun aRefusedOrInterruptedStartIsTriedAgain() {
        val start = RideStart()
        start.arm(0L)
        assertFalse(start.onLink(true, 1_000L) { false })
        assertTrue(start.onLink(true, 2_000L) { true })
        start.onLink(false, 3_000L) { true }
        assertEquals(Phase.WAITING_FOR_PHONE, start.phase)
        assertTrue(start.onLink(true, 4_000L) { true })
        start.cancel()
        assertFalse(start.onLink(true, 5_000L) { true })
    }
}
