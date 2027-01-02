package com.diceydev.diceywheels.watch

import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.MotionEvent
import android.view.View
import com.diceydev.diceywheels.watch.ObsidianCockpitView.Prompt
import com.diceydev.diceywheels.watch.WatchState.Link
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import org.robolectric.shadows.ShadowLooper
import org.robolectric.shadows.ShadowSystemClock
import java.time.Duration

/** Drives the real view with touches and looks at the pixels it draws. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ObsidianCockpitViewTest {
    private val log = mutableListOf<String>()
    private val actions = object : ObsidianCockpitView.Actions {
        override fun startRide() { log += "startRide" }
        override fun cancelStart() { log += "cancelStart" }
        override fun shareHeartRate() { log += "shareHeartRate" }
        override fun stopBroadcast() { log += "stopBroadcast" }
        override fun reconnect() { log += "reconnect" }
        override fun forgetRide() { log += "forgetRide" }
        override fun resolve(prompt: Prompt) { log += "resolve $prompt" }
        override fun ride(code: Byte): Boolean { log += "ride $code"; return true }
        override fun haptic(pattern: Haptics.Pattern) = Unit
    }
    private val size = 480
    private val view = ObsidianCockpitView(RuntimeEnvironment.getApplication(), actions).apply {
        val exactly = View.MeasureSpec.makeMeasureSpec(size, View.MeasureSpec.EXACTLY)
        measure(exactly, exactly)
        layout(0, 0, size, size)
    }
    private val frame = BleProtocol.RideTelemetryFrame(
        obdConnected = true, rideState = BleProtocol.STATE_RECORDING, speedDisplay = 79f, rpm = 6_500,
        redlineRpm = 10_000, durationSec = 1_458
    )
    private val riding = WatchState(broadcasting = true, link = Link.COMPANION, bpm = 138)
        .withFrame(frame, System.currentTimeMillis())

    private fun touch(action: Int, x: Float, y: Float) =
        MotionEvent.obtain(0L, 0L, action, (x + 0.5f) * size, (y + 0.5f) * size, 0).let {
            view.onTouchEvent(it)
            it.recycle()
        }

    private fun tap(x: Float, y: Float) {
        touch(MotionEvent.ACTION_DOWN, x, y)
        touch(MotionEvent.ACTION_UP, x, y)
    }

    private fun swipe(from: Float, to: Float) {
        touch(MotionEvent.ACTION_DOWN, from, 0f)
        for (step in 1..4) touch(MotionEvent.ACTION_MOVE, from + (to - from) * step / 4f, 0f)
        touch(MotionEvent.ACTION_UP, to, 0f)
        ShadowLooper.idleMainLooper(400, java.util.concurrent.TimeUnit.MILLISECONDS)
    }

    private fun draw(): Bitmap {
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        // The arc eases towards its value over a few frames.
        repeat(30) {
            ShadowSystemClock.advanceBy(Duration.ofMillis(40))
            view.draw(Canvas(bitmap))
        }
        return bitmap
    }

    private fun Bitmap.count(color: Int, box: Box): Int {
        var found = 0
        for (x in ((box.left + 0.5f) * size).toInt() until ((box.right + 0.5f) * size).toInt())
            for (y in ((box.top + 0.5f) * size).toInt() until ((box.bottom + 0.5f) * size).toInt())
                if (getPixel(x, y) == color) found++
        return found
    }

    private val speedSlot = Box(-0.3f, -0.22f, 0.3f, 0.075f)
    private val heartSlot = Box(0.02f, 0.10f, 0.30f, 0.18f)
    private val wedge = Box(-0.35f, 0.22f, 0.35f, 0.47f)

    @Test
    fun highlightWorksOnTheGaugeAndNothingDestructiveIsNearIt() {
        view.render(riding, null)
        for (x in listOf(-0.3f, 0f, 0.3f)) tap(x, 0.35f)
        tap(-0.25f, 0f)
        tap(0.25f, 0f)
        assertEquals(List(3) { "ride ${BleProtocol.ACTION_HIGHLIGHT}" }, log)
    }

    @Test
    fun swipingShowsTheControlsAndBack() {
        view.render(riding, null)
        assertTrue("left swipe is ours", view.canScrollHorizontally(1))
        assertFalse("right swipe still closes the app", view.canScrollHorizontally(-1))
        swipe(0.2f, -0.2f)
        assertEquals(CockpitPage.CONTROLS, view.page)
        assertTrue("right swipe now goes back to the gauge", view.canScrollHorizontally(-1))
        assertTrue("a swipe over buttons presses none", log.isEmpty())
        tap(-0.25f, 0f)
        assertEquals(listOf("ride ${BleProtocol.ACTION_PAUSE_RESUME}"), log)
        swipe(-0.2f, 0.2f)
        assertEquals(CockpitPage.GAUGE, view.page)
        tap(0f, -0.4f)
        assertEquals("the dots flip the page too", CockpitPage.CONTROLS, view.page)
    }

    @Test
    fun finishNeedsTwoTapsAndForgetsTheFirst() {
        view.render(riding, null)
        swipe(0.2f, -0.2f)
        tap(0.25f, 0f)
        assertTrue(log.isEmpty())
        assertTrue(draw().count(CarbonChrono.CRIMSON_FILL, CockpitLayout.slot(CockpitAction.FINISH).box) > 1_000)
        ShadowLooper.idleMainLooper(4, java.util.concurrent.TimeUnit.SECONDS)
        tap(0.25f, 0f)
        assertTrue("the first tap had lapsed", log.isEmpty())
        ShadowSystemClock.advanceBy(Duration.ofMillis(600))
        tap(0.25f, 0f)
        assertEquals(listOf("ride ${BleProtocol.ACTION_STOP}"), log)
    }

    @Test
    fun leavingTheControlsDisarmsFinish() {
        view.render(riding, null)
        swipe(0.2f, -0.2f)
        tap(0.25f, 0f)
        swipe(-0.2f, 0.2f)
        swipe(0.2f, -0.2f)
        ShadowSystemClock.advanceBy(Duration.ofMillis(300))
        tap(0.25f, 0f)
        assertTrue(log.isEmpty())
    }

    @Test
    fun aPauseUnderTheFingerDoesNotTurnAHighlightIntoSomethingElse() {
        view.render(riding, null)
        touch(MotionEvent.ACTION_DOWN, 0f, 0.35f)
        view.render(riding.withFrame(frame.copy(rideState = BleProtocol.STATE_AUTO_PAUSED), 0L), null)
        touch(MotionEvent.ACTION_UP, 0f, 0.35f)
        assertTrue(log.isEmpty())
        tap(0f, 0.35f)
        assertEquals(CockpitPage.CONTROLS, view.page)
        assertTrue(log.isEmpty())
    }

    @Test
    fun idleIsOneTapFromARide() {
        view.render(WatchState(), null)
        tap(0f, 0.18f)
        tap(0f, 0.40f)
        assertEquals(listOf("startRide", "shareHeartRate"), log)
        log.clear()
        view.render(WatchState(broadcasting = true, start = RideStart.Phase.WAITING_FOR_PHONE), null)
        tap(0f, 0.18f)
        tap(0f, 0.38f)
        assertEquals(listOf("cancelStart"), log)
    }

    @Test
    fun heartRateKeepsItsSlotWhenSpeedGoesAway() {
        view.render(riding, null)
        val live = draw()
        assertTrue(live.count(CarbonChrono.TEXT, speedSlot) > 2_000)
        assertTrue(live.count(CarbonChrono.HEART, heartSlot) > 100)
        assertEquals(0, live.count(CarbonChrono.HEART, speedSlot))

        view.render(riding.withFrame(frame.copy(speedDisplay = null), 0L), null)
        val blind = draw()
        assertEquals("only a grey dash is left", 0, blind.count(CarbonChrono.TEXT, speedSlot))
        assertTrue(blind.count(CarbonChrono.PAUSED, speedSlot) > 100)
        assertEquals(live.count(CarbonChrono.HEART, heartSlot), blind.count(CarbonChrono.HEART, heartSlot))
        assertEquals(live.count(CarbonChrono.TEXT, heartSlot), blind.count(CarbonChrono.TEXT, heartSlot))
    }

    @Test
    fun coloursKeepTheirMeaning() {
        view.render(riding, null)
        val recording = draw()
        val all = Box(-0.5f, -0.5f, 0.5f, 0.5f)
        assertTrue(recording.count(CarbonChrono.GOLD, wedge) > 5_000)
        assertTrue(recording.count(CarbonChrono.EMERALD, all) > 2_000)
        assertTrue(recording.count(CarbonChrono.CRIMSON, CockpitLayout.STATUS) > 50)
        assertEquals(0, recording.count(CarbonChrono.ORANGE, all))

        view.render(riding.withLink(Link.NONE), null)
        val lost = draw()
        assertTrue(lost.count(CarbonChrono.ORANGE, CockpitLayout.STATUS) > 50)
        assertEquals(0, lost.count(CarbonChrono.GOLD, all))
        assertEquals(0, lost.count(CarbonChrono.EMERALD, all))
        tap(0f, 0.35f)
        assertEquals(listOf("reconnect"), log)
    }
}
