package com.diceydev.diceywheels.watch

import android.Manifest
import android.app.Application
import android.bluetooth.BluetoothManager
import android.content.Intent
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.android.controller.ServiceController
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLooper
import java.util.concurrent.TimeUnit

/** From the Tile's launch intent to a running, waiting service. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class OneTapStartTest {
    private val app: Application = RuntimeEnvironment.getApplication()
    private val fromTile = Intent(app, MainActivity::class.java).putExtra(MainActivity.EXTRA_AUTO_START_RIDE, true)
    private var service: ServiceController<WatchTelemetryService>? = null

    @Before
    fun setUp() {
        WatchTelemetryService.restore(app)
        shadowOf(app.getSystemService(BluetoothManager::class.java).adapter).setEnabled(true)
    }

    @After
    fun tearDown() {
        service?.destroy()
    }

    private fun grant() = shadowOf(app).grantPermissions(
        Manifest.permission.BODY_SENSORS, *WatchTelemetryService.bluetoothPermissions().toTypedArray()
    )

    private fun run(intent: Intent) {
        service = Robolectric.buildService(WatchTelemetryService::class.java, intent).create().startCommand(0, 1)
    }

    @Test
    fun theTileStartsTheServiceWithoutAnotherTap() {
        grant()
        val screen = Robolectric.buildActivity(MainActivity::class.java, fromTile).setup()
        val started = shadowOf(app).nextStartedService
        assertEquals(WatchTelemetryService::class.java.name, started.component?.className)
        assertNotNull(started.action)
        screen.pause().resume()
        assertNull("coming back to the screen does not start again", shadowOf(app).nextStartedService)
        screen.newIntent(Intent(fromTile)).pause().resume()
        assertNotNull("a second Tile tap does", shadowOf(app).nextStartedService)
    }

    @Test
    fun openingTheAppOrReplayingFromRecentsStartsNothing() {
        grant()
        Robolectric.buildActivity(MainActivity::class.java, Intent(app, MainActivity::class.java)).setup()
        val replay = Intent(fromTile).addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)
        Robolectric.buildActivity(MainActivity::class.java, replay).setup()
        assertNull(shadowOf(app).nextStartedService)
    }

    @Test
    fun permissionsComeFirstAndTheStartCarriesOn() {
        val screen = Robolectric.buildActivity(MainActivity::class.java, fromTile).setup()
        assertNull(shadowOf(app).nextStartedService)
        val asked = shadowOf(screen.get()).lastRequestedPermission
        assertTrue(Manifest.permission.BODY_SENSORS in asked.requestedPermissions)
        grant()
        screen.get().onRequestPermissionsResult(
            asked.requestCode, asked.requestedPermissions, IntArray(asked.requestedPermissions.size)
        )
        assertNotNull(shadowOf(app).nextStartedService)
    }

    @Test
    fun theServiceWaitsFifteenSecondsThenGivesUp() {
        grant()
        Robolectric.buildActivity(MainActivity::class.java, fromTile).setup()
        run(shadowOf(app).nextStartedService)
        assertTrue(WatchTelemetryService.state.starting)
        assertTrue("the Tile says so", WatchTileStateStore(app).read().starting)
        ShadowLooper.idleMainLooper(13, TimeUnit.SECONDS)
        assertTrue(WatchTelemetryService.state.starting)
        ShadowLooper.idleMainLooper(4, TimeUnit.SECONDS)
        assertEquals(RideStart.Phase.FAILED, WatchTelemetryService.state.start)
        assertFalse(WatchTileStateStore(app).read().starting)
    }

    @Test
    fun aRideLostWithTheProcessComesBackAsLost() {
        grant()
        val ride = KnownRide(BleProtocol.STATE_RECORDING, 1_458, System.currentTimeMillis())
        WatchTileStateStore(app).write(WatchTileSnapshot(ride = ride, phoneLinked = true, lastRideSec = 60))
        Robolectric.buildActivity(MainActivity::class.java, fromTile).setup()
        run(shadowOf(app).nextStartedService)
        assertTrue(WatchTelemetryService.state.phoneLost)
        assertFalse("a second ride is not started on top", WatchTelemetryService.state.starting)
        service?.destroy()
        service = null
        assertEquals(ride, WatchTileStateStore(app).read().ride)

        WatchTelemetryService.forgetRide(app)
        assertFalse(WatchTelemetryService.state.phoneLost)
        assertNull(WatchTileStateStore(app).read().ride)
        assertEquals(60, WatchTileStateStore(app).read().lastRideSec)
    }
}
