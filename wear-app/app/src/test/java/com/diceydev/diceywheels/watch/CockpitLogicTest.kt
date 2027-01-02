package com.diceydev.diceywheels.watch

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CockpitLogicTest {
    @Test
    fun finishNeedsASecondTapWithinThreeAndAHalfSeconds() {
        val guard = FinishGuard()
        assertFalse(guard.tap(0))
        assertTrue(guard.isArmed(3_499))
        assertFalse(guard.isArmed(3_500))
        assertTrue(guard.tap(3_499))
        assertFalse("a finish does not stay armed", guard.isArmed(3_499))

        assertFalse(guard.tap(10_000))
        assertFalse("too late, arms again", guard.tap(13_500))
        assertTrue(guard.tap(14_500))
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

    /** Every set of controls that can be on screen together. */
    private fun layouts(): List<List<CockpitAction>> = CockpitScreen.entries.flatMap { screen ->
        CockpitPage.entries.flatMap { page ->
            (0..3).flatMap { ride ->
                listOf(true, false).map { live ->
                    CockpitLogic.actions(
                        screen, page,
                        WatchState(broadcasting = live, telemetry = BleProtocol.RideTelemetryFrame(rideState = ride))
                    )
                }
            }
        }
    }.distinct()

    @Test
    fun controlsStayInsideTheRoundDisplay() {
        with(CockpitLayout) {
            assertTrue("status ${STATUS.reach}", STATUS.reach <= SAFE_RADIUS)
            // Edge shapes are clipped to the circle instead.
            for (slot in CockpitAction.entries.map(::slot).filter { !it.edge && it.box != it.hit }) {
                assertTrue("$slot reaches ${slot.box.reach}", slot.box.reach <= SAFE_RADIUS_BOTTOM)
            }
            assertTrue(EDGE_RADIUS < 0.5f)
            assertTrue(SAFE_RADIUS < TICK_INNER_MAJOR)
            assertTrue(TICK_OUTER < ARC_RADIUS - ARC_STROKE / 2)
            assertTrue(ARC_RADIUS + ARC_STROKE / 2 < 0.5f)
        }
    }

    @Test
    fun touchAreasAreGloveSizedOnBothWatchesAndNeverOverlap() {
        // 40 mm is about 203 dp across and 44 mm about 225 dp. The secondary footer may be slimmer.
        val footer = CockpitLayout.slot(CockpitAction.STOP_SHARING)
        for (dp in listOf(203, 225)) for (action in CockpitAction.entries) {
            val slot = CockpitLayout.slot(action)
            val minimum = if (slot == footer) 40 else 48
            assertTrue("$action is ${slot.hit}", (slot.hit.bottom - slot.hit.top) * dp >= minimum)
            assertTrue("$action is ${slot.hit}", (slot.hit.right - slot.hit.left) * dp >= 48)
        }
        for (actions in layouts()) {
            val hits = actions.map { CockpitLayout.slot(it).hit }
            for (i in hits.indices) for (j in 0 until i) {
                val a = hits[i]
                val b = hits[j]
                assertFalse(
                    "${actions[i]} overlaps ${actions[j]}",
                    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
                )
            }
        }
    }

    @Test
    fun textRoomShrinksTowardsTheEdge() {
        assertTrue(CockpitLayout.chord(-0.15f, 0.035f) > 0.7f)
        assertTrue(CockpitLayout.chord(-0.35f, -0.26f) < CockpitLayout.chord(-0.1f, 0f))
        assertEquals(0f, CockpitLayout.chord(-0.45f, 0f), 0f)
    }

    private fun riding(
        rideState: Int = BleProtocol.STATE_RECORDING, speed: Float? = 79f, obd: Boolean = true
    ) = WatchState(
        broadcasting = true, link = WatchState.Link.COMPANION, bpm = 138,
        telemetry = BleProtocol.RideTelemetryFrame(
            obdConnected = obd, rideState = rideState, speedDisplay = speed, durationSec = 1_458
        )
    )

    @Test
    fun heartRateNeverTakesTheSpeedSlot() {
        assertEquals("79", CockpitLogic.speedText(riding()))
        for (state in listOf(
            riding(speed = null),
            riding(speed = null, obd = false),
            riding().copy(telemetry = riding().telemetry.withoutReadings(), telemetryStale = true),
            riding().withFrame(riding().telemetry, 0L).withLink(WatchState.Link.NONE)
        )) {
            assertEquals("—", CockpitLogic.speedText(state))
            assertEquals("138", CockpitLogic.heartText(state))
        }
        assertEquals("—", CockpitLogic.heartText(riding().copy(bpm = null)))
    }

    @Test
    fun ridePillSaysWhatIsHappening() {
        fun pill(state: WatchState) = CockpitLogic.rideStatus(state)
        assertEquals(StatusPill("REC 24:18", CarbonChrono.CRIMSON), pill(riding()))
        assertEquals(StatusPill("NO BIKE", CarbonChrono.ORANGE), pill(riding(speed = null, obd = false)))
        assertEquals("GPS alone is enough to record", "REC 24:18", pill(riding(obd = false)).label)
        assertEquals(StatusPill("NO SIGNAL", CarbonChrono.ORANGE), pill(riding().copy(telemetryStale = true)))
        val manual = riding(BleProtocol.STATE_MANUAL_PAUSED)
        assertEquals(StatusPill("PAUSED", CarbonChrono.PAUSED), pill(manual))
        assertEquals("a quiet phone is normal while paused", "PAUSED", pill(manual.copy(telemetryStale = true)).label)
        assertEquals(StatusPill("WAITING FOR BIKE", CarbonChrono.PAUSED), pill(riding(BleProtocol.STATE_AUTO_PAUSED)))
    }

    @Test
    fun gaugePageOffersOnlyTheHighlightAndControlsPageOnlyTheRide() {
        fun on(page: CockpitPage, ride: Int) =
            CockpitLogic.actions(CockpitScreen.RIDING, page, riding(ride)) - CockpitAction.FLIP_PAGE
        val gauge = CockpitPage.GAUGE
        val controls = CockpitPage.CONTROLS
        assertEquals(listOf(CockpitAction.HIGHLIGHT), on(gauge, BleProtocol.STATE_RECORDING))
        // A late highlight tap must not reach the ride once it has paused.
        assertEquals(listOf(CockpitAction.OPEN_CONTROLS), on(gauge, BleProtocol.STATE_AUTO_PAUSED))
        assertEquals(listOf(CockpitAction.OPEN_CONTROLS), on(gauge, BleProtocol.STATE_MANUAL_PAUSED))
        for ((ride, first) in listOf(
            BleProtocol.STATE_RECORDING to CockpitAction.PAUSE,
            BleProtocol.STATE_AUTO_PAUSED to CockpitAction.STAY_PAUSED,
            BleProtocol.STATE_MANUAL_PAUSED to CockpitAction.RESUME
        )) assertEquals(listOf(first, CockpitAction.FINISH, CockpitAction.OPEN_GAUGE), on(controls, ride))
    }

    @Test
    fun swipesChangePageOnlyWhenDeliberate() {
        val gauge = CockpitPage.GAUGE
        val controls = CockpitPage.CONTROLS
        assertEquals(controls, CockpitLogic.pageAfterSwipe(gauge, -0.3f))
        assertEquals(gauge, CockpitLogic.pageAfterSwipe(gauge, -0.1f))
        assertEquals(gauge, CockpitLogic.pageAfterSwipe(controls, 0.3f))
        assertEquals(controls, CockpitLogic.pageAfterSwipe(controls, 0.1f))
        assertEquals(controls, CockpitLogic.pageAfterSwipe(controls, -0.3f))
    }

    @Test
    fun screensFollowTheRideBeforeAnythingElse() {
        fun screen(state: WatchState) = CockpitLogic.screen(state, needsRider = false)
        val idle = WatchState(broadcasting = true)
        assertEquals(CockpitScreen.IDLE, screen(idle))
        assertEquals(CockpitScreen.STARTING, screen(idle.copy(start = RideStart.Phase.WAITING_FOR_PHONE)))
        assertEquals(CockpitScreen.IDLE, screen(idle.copy(start = RideStart.Phase.FAILED)))
        assertEquals(CockpitScreen.ISSUE, screen(idle.copy(issue = WatchState.Issue.GATT)))
        assertEquals(CockpitScreen.RIDING, screen(riding()))
        val lost = riding().withFrame(riding().telemetry, 0L).withLink(WatchState.Link.NONE)
        assertEquals(CockpitScreen.LOST, screen(lost))
        assertEquals(CockpitScreen.LOST, screen(lost.copy(issue = WatchState.Issue.ADVERTISING)))
        assertEquals(CockpitScreen.PROMPT, CockpitLogic.screen(riding(), needsRider = true))
    }

    @Test
    fun readinessNamesTheBikeOnlyWhenItIsThere() {
        val linked = WatchState(broadcasting = true, link = WatchState.Link.COMPANION)
        assertEquals("Phone linked", CockpitLogic.readiness(linked).label)
        val bike = linked.copy(telemetry = BleProtocol.RideTelemetryFrame(obdConnected = true))
        assertEquals(StatusPill("Bike ready", CarbonChrono.EMERALD), CockpitLogic.readiness(bike))
        assertEquals("Tap to ride", CockpitLogic.readiness(WatchState()).label)
        val failed = WatchState(broadcasting = true, start = RideStart.Phase.FAILED)
        assertEquals(StatusPill("Phone not reached", CarbonChrono.ORANGE), CockpitLogic.readiness(failed))
    }

    @Test
    fun formatsLengthsAndAges() {
        assertEquals("1h 12m", formatRideLength(4_320))
        assertEquals("42m", formatRideLength(2_520))
        assertEquals("35s", formatRideLength(35))
        assertEquals("just now", formatAge(-10))
        assertEquals("2m ago", formatAge(150_000))
        assertEquals("3h ago", formatAge(3 * 3_600_000L + 5))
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
