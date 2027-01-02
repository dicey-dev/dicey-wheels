package com.diceydev.diceywheels.watch

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.TextView
import androidx.wear.protolayout.DeviceParametersBuilders
import androidx.wear.protolayout.LayoutElementBuilders
import androidx.wear.tiles.renderer.TileRenderer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowLooper
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], qualifiers = "w203dp-h203dp-round-watch-xhdpi")
class DiceyTileServiceTest {
    private val context: Context = RuntimeEnvironment.getApplication()

    private val device = DeviceParametersBuilders.DeviceParameters.Builder()
        .setScreenWidthDp(203).setScreenHeightDp(203).setScreenDensity(2f)
        .setScreenShape(DeviceParametersBuilders.SCREEN_SHAPE_ROUND)
        .setDevicePlatform(DeviceParametersBuilders.DEVICE_PLATFORM_WEAR_OS)
        .build()

    @Suppress("DEPRECATION")
    private fun inflate(model: TileModel): View {
        val parent = FrameLayout(context)
        val done = TileRenderer(context, { it.run() }, { }).inflateAsync(
            LayoutElementBuilders.Layout.fromLayoutElement(DiceyTileLayout.layout(context, model, device)),
            DiceyTileLayout.resources(), parent
        )
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
        while (!done.isDone && System.nanoTime() < deadline) {
            ShadowLooper.idleMainLooper()
            Thread.sleep(5)
        }
        done.get(0, TimeUnit.SECONDS)
        ShadowLooper.idleMainLooper()
        return parent
    }

    private fun texts(view: View): List<String> = when (view) {
        is TextView -> listOf(view.text.toString())
        is ViewGroup -> (0 until view.childCount).flatMap { texts(view.getChildAt(it)) }
        else -> emptyList()
    }

    @Test
    fun rendersEveryStateWithItsOneButton() {
        val ride = KnownRide(BleProtocol.STATE_RECORDING, 1_458, 0L)
        fun shown(snapshot: WatchTileSnapshot) = texts(inflate(TileModel.resolve(snapshot, true, 150_000L)))
        assertEquals(
            listOf("Bike ready", "Last: 1h 12m", "START RIDE"),
            shown(WatchTileSnapshot(phoneLinked = true, bikeConnected = true, lastRideSec = 4_320))
        )
        assertEquals(
            listOf("Starting ride", "Connecting to phone…", "Open"), shown(WatchTileSnapshot(starting = true))
        )
        assertEquals(
            listOf("REC", "24:18", "138", "Open cockpit"),
            shown(WatchTileSnapshot(ride = ride, phoneLinked = true, bpm = 138))
        )
        assertEquals(
            listOf("Paused", "24:18", "Open cockpit"),
            shown(WatchTileSnapshot(ride = ride.copy(rideState = BleProtocol.STATE_MANUAL_PAUSED), phoneLinked = true))
        )
        assertEquals(
            listOf("Phone lost", "24:18", "Last REC · 2m ago", "Reconnect"), shown(WatchTileSnapshot(ride = ride))
        )
    }

    /** The launch extras are what makes START RIDE one tap. */
    @Test
    fun buttonsLaunchTheCockpitWithTheirIntent() {
        fun proto(snapshot: WatchTileSnapshot) =
            DiceyTileLayout.layout(context, TileModel.resolve(snapshot, true, 0L), device).toString()
        val start = proto(WatchTileSnapshot())
        assertTrue(start, MainActivity.EXTRA_AUTO_START_RIDE in start && MainActivity::class.java.name in start)
        val ride = KnownRide(BleProtocol.STATE_RECORDING, 1_458, 0L)
        assertTrue(MainActivity.EXTRA_RECONNECT in proto(WatchTileSnapshot(ride = ride)))
        val open = proto(WatchTileSnapshot(ride = ride, phoneLinked = true))
        assertTrue(MainActivity::class.java.name in open)
        assertTrue("just opening must never start a ride", MainActivity.EXTRA_AUTO_START_RIDE !in open)
    }

    @Test
    fun isDeclaredAsATile() {
        val packages = context.packageManager
        val service = packages.getServiceInfo(
            ComponentName(context, DiceyTileService::class.java), PackageManager.GET_META_DATA
        )
        assertTrue(service.exported)
        assertEquals("com.google.android.wearable.permission.BIND_TILE_PROVIDER", service.permission)
        assertEquals("Dicey Wheels", service.loadLabel(packages).toString())
        assertEquals(R.drawable.tile_preview_dicey, service.metaData.getInt("androidx.wear.tiles.PREVIEW"))
        val bind = Intent("androidx.wear.tiles.action.BIND_TILE_PROVIDER").setPackage(context.packageName)
        assertEquals(1, packages.queryIntentServices(bind, 0).size)
    }
}
