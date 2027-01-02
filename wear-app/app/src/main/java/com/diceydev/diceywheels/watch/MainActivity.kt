package com.diceydev.diceywheels.watch

import android.Manifest
import android.app.Activity
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.view.WindowManager
import com.diceydev.diceywheels.watch.ObsidianCockpitView.Prompt
import com.diceydev.diceywheels.watch.WatchState.Issue

/**
 * Shows the cockpit and settles permissions. The broadcast lives in [WatchTelemetryService], so
 * Back or a swipe only closes this screen; the ongoing notification brings it back.
 */
class MainActivity : Activity(), ObsidianCockpitView.Actions {
    private lateinit var cockpit: ObsidianCockpitView
    private val preferences by lazy { getSharedPreferences("watch", MODE_PRIVATE) }

    /** Set once the rider has asked to go live, so the first launch opens on a clean screen. */
    private var wantsLive = false
    private var startAfterFix = false

    private val stateListener: (WatchState) -> Unit = ::render

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        wantsLive = savedInstanceState?.getBoolean(KEY_WANTS_LIVE) == true
        startAfterFix = savedInstanceState?.getBoolean(KEY_START_AFTER_FIX) == true
        cockpit = ObsidianCockpitView(this, this)
        setContentView(cockpit)
    }

    /** Android may drop this screen while the rider is away in Settings. */
    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(KEY_WANTS_LIVE, wantsLive)
        outState.putBoolean(KEY_START_AFTER_FIX, startAfterFix)
    }

    override fun onStart() {
        super.onStart()
        WatchTelemetryService.addListener(stateListener)
    }

    override fun onResume() {
        super.onResume()
        // Back from a permission, Bluetooth or settings screen.
        if (startAfterFix && missingPermissions().isEmpty() && bluetoothOn()) startBroadcast()
        else render(WatchTelemetryService.state)
    }

    override fun onStop() {
        WatchTelemetryService.removeListener(stateListener)
        super.onStop()
    }

    private fun render(state: WatchState) {
        // Stay lit on the handlebars while live, but never keep an idle screen on.
        val keepOn = WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
        if (state.broadcasting) window.addFlags(keepOn) else window.clearFlags(keepOn)
        cockpit.render(state, promptFor(state))
    }

    private fun promptFor(state: WatchState): Prompt? = when {
        state.broadcasting && state.issue == Issue.BLUETOOTH_OFF -> Prompt.BLUETOOTH_OFF
        !state.broadcasting && !wantsLive -> null
        missingPermissions().isNotEmpty() ->
            if (preferences.getBoolean(KEY_BLOCKED, false)) Prompt.PERMISSIONS_BLOCKED else Prompt.PERMISSIONS
        !state.broadcasting && !bluetoothOn() -> Prompt.BLUETOOTH_OFF
        else -> null
    }

    private fun missingPermissions() =
        (listOf(Manifest.permission.BODY_SENSORS) + WatchTelemetryService.bluetoothPermissions()).filter {
            checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED
        }

    private fun bluetoothOn() =
        getSystemService(BluetoothManager::class.java)?.adapter?.isEnabled == true

    override fun startBroadcast() {
        haptic(Haptics.Pattern.TAP)
        wantsLive = true
        val missing = missingPermissions()
        if (missing.isNotEmpty()) {
            requestAccess(missing)
            return
        }
        preferences.edit().remove(KEY_BLOCKED).apply()
        if (!bluetoothOn()) {
            startAfterFix = true
            render(WatchTelemetryService.state)
            return
        }
        startAfterFix = false
        WatchTelemetryService.start(this)
    }

    override fun stopBroadcast() {
        haptic(Haptics.Pattern.TAP)
        wantsLive = false
        startAfterFix = false
        WatchTelemetryService.stop(this)
    }

    override fun ride(code: Byte) = WatchTelemetryService.sendAction(code)

    override fun haptic(pattern: Haptics.Pattern) = Haptics.play(this, pattern)

    override fun resolve(prompt: Prompt) {
        haptic(Haptics.Pattern.TAP)
        startAfterFix = true
        when (prompt) {
            Prompt.PERMISSIONS -> requestAccess(missingPermissions())
            Prompt.PERMISSIONS_BLOCKED -> open(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))
            )
            Prompt.BLUETOOTH_OFF ->
                if (!open(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE))) open(Intent(Settings.ACTION_BLUETOOTH_SETTINGS))
        }
    }

    private fun open(intent: Intent) = runCatching { startActivity(intent) }.isSuccess

    private fun requestAccess(missing: List<String>) {
        // Notifications are asked for alongside but are optional: declining must not stop a ride.
        val optional = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            listOf(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            emptyList()
        }
        requestPermissions((missing + optional).toTypedArray(), REQUEST_ACCESS)
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        // An empty result means the dialog was interrupted, not refused.
        if (requestCode != REQUEST_ACCESS || grantResults.isEmpty()) return
        val missing = missingPermissions()
        if (missing.isEmpty()) {
            startBroadcast()
            return
        }
        // Android stops showing the dialog after repeated refusals; only Settings helps then.
        val blocked = missing.none(::shouldShowRequestPermissionRationale)
        preferences.edit().putBoolean(KEY_BLOCKED, blocked).apply()
        haptic(Haptics.Pattern.ERROR)
        render(WatchTelemetryService.state)
    }

    private companion object {
        const val REQUEST_ACCESS = 6101
        const val KEY_WANTS_LIVE = "wantsLive"
        const val KEY_START_AFTER_FIX = "startAfterFix"
        const val KEY_BLOCKED = "permissionsBlocked"
    }
}
