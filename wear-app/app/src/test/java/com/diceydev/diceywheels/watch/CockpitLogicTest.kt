package com.diceydev.diceywheels.watch

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CockpitLogicTest {
    @Test
    fun finishNeedsASecondTapWithinThreeSeconds() {
        val guard = FinishGuard()
        assertFalse(guard.tap(0))
        assertTrue(guard.isArmed(2_999))
        assertTrue(guard.tap(2_999))
        assertFalse(guard.isArmed(3_000))

        assertFalse(guard.tap(10_000))
        assertFalse("too late, arms again", guard.tap(13_000))
        assertTrue(guard.tap(14_000))
    }

    @Test
    fun aGloveBounceOrDisarmDoesNotFinish() {
        val guard = FinishGuard()
        guard.tap(0)
        assertFalse(guard.tap(60))
        assertTrue(guard.isArmed(60))
        guard.disarm()
        assertFalse(guard.tap(500))
    }

    @Test
    fun controlsStayInsideTheRoundDisplay() {
        with(CockpitLayout) {
            assertTrue("status ${STATUS.reach}", STATUS.reach <= SAFE_RADIUS)
            for (box in listOf(BUTTON_FULL, BUTTON_WIDE, BUTTON_SMALL, BUTTON_LEFT, BUTTON_MIDDLE, BUTTON_RIGHT)) {
                assertTrue("$box reaches ${box.reach}", box.reach <= SAFE_RADIUS_BOTTOM)
            }
            assertTrue(SAFE_RADIUS < TICK_INNER_MAJOR)
            assertTrue(TICK_OUTER < ARC_RADIUS - ARC_STROKE / 2)
            assertTrue(ARC_RADIUS + ARC_STROKE / 2 < 0.5f)
        }
    }

    @Test
    fun buttonsAreGloveSizedOnBothWatches() {
        // 432 px and 480 px panels at 2 px per dp.
        for (px in listOf(432, 480)) {
            for (box in listOf(CockpitLayout.BUTTON_LEFT, CockpitLayout.BUTTON_MIDDLE, CockpitLayout.BUTTON_RIGHT)) {
                assertTrue((box.right - box.left) * px / 2 >= 36)
                // Including the hit area, which runs from just above the button to the bezel.
                assertTrue((0.5f - box.top) * px / 2 >= 48)
            }
        }
    }

    @Test
    fun textRoomShrinksTowardsTheEdge() {
        assertTrue(CockpitLayout.chord(-0.15f, 0.035f) > 0.7f)
        assertTrue(CockpitLayout.chord(-0.35f, -0.26f) < CockpitLayout.chord(-0.1f, 0f))
        assertEquals(0f, CockpitLayout.chord(-0.45f, 0f), 0f)
    }

    @Test
    fun formatsRideTime() {
        assertEquals("00:00", formatRideDuration(-5))
        assertEquals("14:42", formatRideDuration(882))
        assertEquals("1:02:03", formatRideDuration(3_723))
    }

    @Test
    fun summaryPutsProblemsFirst() {
        val live = WatchState(broadcasting = true, discoverable = true)
        assertEquals("Ready to connect", live.summary)
        assertEquals("Bluetooth is off", live.copy(issue = WatchState.Issue.BLUETOOTH_OFF).summary)
        val riding = BleProtocol.RideTelemetryFrame(rideState = BleProtocol.STATE_AUTO_PAUSED)
        assertEquals("Waiting for bike", live.copy(link = WatchState.Link.COMPANION, telemetry = riding).summary)
    }
}
