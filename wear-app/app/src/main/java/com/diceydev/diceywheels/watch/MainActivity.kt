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
import android.os.SystemClock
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

    private enum class Goal { SHARE_HEART_RATE, START_RIDE, RECONNECT }

    /** What the rider last asked for. Null on first launch, so that opens on a clean screen. */
    private var goal: Goal? = null
    /** Carry on with [goal] once the rider is back from a permission or settings screen. */
    private var startAfterFix = false
    private var askedAtMs = 0L
    /** Asked for by the Tile; runs when the screen is in front, where Android allows dialogs and services. */
    private var launchGoal: Goal? = null

    private val stateListener: (WatchState) -> Unit = ::render

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        goal = savedInstanceState?.getString(KEY_GOAL)?.let(Goal::valueOf)
        startAfterFix = savedInstanceState?.getBoolean(KEY_START_AFTER_FIX) == true
        askedAtMs = savedInstanceState?.getLong(KEY_ASKED_AT) ?: 0L
        WatchTelemetryService.restore(this)
        // A recreated screen still carries the intent that first opened it.
        if (savedInstanceState == null) readLaunchGoal(intent)
        cockpit = ObsidianCockpitView(this, this)
        setContentView(cockpit)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        readLaunchGoal(intent)
    }

    private fun readLaunchGoal(intent: Intent) {
        // Reopening from recents replays the old intent, which must not start another ride.
        if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
        launchGoal = when {
            intent.getBooleanExtra(EXTRA_AUTO_START_RIDE, false) -> Goal.START_RIDE
            intent.getBooleanExtra(EXTRA_RECONNECT, false) -> Goal.RECONNECT
            else -> null
        }
    }

    /** Android may drop this screen while the rider is away in Settings. */
    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(KEY_GOAL, goal?.name)
        outState.putBoolean(KEY_START_AFTER_FIX, startAfterFix)
        outState.putLong(KEY_ASKED_AT, askedAtMs)
    }

    override fun onStart() {
        super.onStart()
        WatchTelemetryService.addListener(stateListener)
    }

    override fun onResume() {
        super.onResume()
        val asked = launchGoal
        launchGoal = null
        when {
            asked != null -> pursue(asked)
            // Back from a permission, Bluetooth or settings screen.
            startAfterFix && missingPermissions().isEmpty() && bluetoothOn() -> pursue(goalAfterFix())
            else -> render(WatchTelemetryService.state)
        }
    }

    /** Coming back from Settings much later must not start a ride nobody expects any more. */
    private fun goalAfterFix(): Goal {
        val stale = SystemClock.elapsedRealtime() - askedAtMs > ASK_EXPIRES_MS
        return goal?.takeUnless { it == Goal.START_RIDE && stale } ?: Goal.SHARE_HEART_RATE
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
        !state.broadcasting && goal == null -> null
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

    override fun startRide() = pursue(Goal.START_RIDE)

    override fun shareHeartRate() = pursue(Goal.SHARE_HEART_RATE)

    override fun reconnect() = pursue(Goal.RECONNECT)

    private fun pursue(next: Goal) {
        haptic(Haptics.Pattern.TAP)
        goal = next
        askedAtMs = SystemClock.elapsedRealtime()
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
        when (next) {
            Goal.START_RIDE -> WatchTelemetryService.startRide(this)
            Goal.SHARE_HEART_RATE -> WatchTelemetryService.start(this)
            Goal.RECONNECT -> WatchTelemetryService.reconnect(this)
        }
        render(WatchTelemetryService.state)
    }

    override fun cancelStart() {
        standDown()
        WatchTelemetryService.cancelStart(this)
    }

    override fun stopBroadcast() {
        standDown()
        WatchTelemetryService.stop(this)
    }

    override fun forgetRide() {
        standDown()
        WatchTelemetryService.forgetRide(this)
    }

    private fun standDown() {
        haptic(Haptics.Pattern.TAP)
        goal = null
        startAfterFix = false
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
            pursue(goal ?: Goal.SHARE_HEART_RATE)
            return
        }
        // Android stops showing the dialog after repeated refusals; only Settings helps then.
        val blocked = missing.none(::shouldShowRequestPermissionRationale)
        preferences.edit().putBoolean(KEY_BLOCKED, blocked).apply()
        haptic(Haptics.Pattern.ERROR)
        render(WatchTelemetryService.state)
    }

    companion object {
        const val EXTRA_AUTO_START_RIDE = "com.diceydev.diceywheels.watch.EXTRA_AUTO_START_RIDE"
        const val EXTRA_RECONNECT = "com.diceydev.diceywheels.watch.EXTRA_RECONNECT"

        private const val REQUEST_ACCESS = 6101
        private const val KEY_GOAL = "goal"
        private const val KEY_ASKED_AT = "askedAt"
        private const val ASK_EXPIRES_MS = 120_000L
        private const val KEY_START_AFTER_FIX = "startAfterFix"
        private const val KEY_BLOCKED = "permissionsBlocked"
    }
}
