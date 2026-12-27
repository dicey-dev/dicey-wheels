package com.diceydev.obdbluetooth

import android.Manifest.permission
import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager

/**
 * Foreground service that keeps GPS acquisition, Bluetooth OBD-II I/O, and the 1 Hz
 * ride recording heartbeat active when the rider locks the screen or backgrounds the app.
 */
class RideRecordingService : Service() {
  private var wakeLock: PowerManager.WakeLock? = null
  private var locationManager: LocationManager? = null
  private val handler = Handler(Looper.getMainLooper())
  private var running = false
  private var mirrorEnabled = false
  private val session = System.currentTimeMillis()
  private val notifications by lazy { getSystemService(NotificationManager::class.java) }

  private val tickRunnable = object : Runnable {
    override fun run() {
      if (!running) return
      onTickCallback?.invoke(System.currentTimeMillis())
      handler.postDelayed(this, 1000L)
    }
  }

  private val obdPollRunnable = object : Runnable {
    override fun run() {
      if (!running) return
      onObdPollCallback?.invoke(System.currentTimeMillis())
      handler.postDelayed(this, 350L)
    }
  }

  private val locationListener = object : LocationListener {
    override fun onLocationChanged(location: Location) {
      onLocationCallback?.invoke(
        mapOf(
          "latitude" to location.latitude,
          "longitude" to location.longitude,
          "altitudeM" to if (location.hasAltitude()) location.altitude else null,
          "speedKmh" to if (location.hasSpeed() && location.speed >= 0f) (location.speed * 3.6) else null,
          "headingDeg" to if (location.hasBearing() && location.bearing >= 0f) location.bearing.toDouble() else null,
          "accuracyM" to if (location.hasAccuracy()) location.accuracy.toDouble() else null,
          "timestamp" to if (location.time > 0L) location.time.toDouble() else System.currentTimeMillis().toDouble()
        )
      )
    }

    @Deprecated("Deprecated in Android API 29")
    override fun onStatusChanged(provider: String?, status: Int, extras: Bundle?) {}
    override fun onProviderEnabled(provider: String) {}
    override fun onProviderDisabled(provider: String) {}
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_STOP -> {
        stopSelf()
        return START_NOT_STICKY
      }
      ACTION_UPDATE, ACTION_WATCH_PAUSE_RESUME, ACTION_WATCH_HIGHLIGHT, ACTION_WATCH_STOP -> {
        // A late wrist action must never restart recording or affect a subsequent ride.
        if (!running) {
          stopSelf(startId)
          return START_NOT_STICKY
        }
        if (intent.action == ACTION_UPDATE) {
          updateMirror(intent)
        } else if (mirrorEnabled && intent.getLongExtra(EXTRA_SESSION, -1) == session) {
          val action = when (intent.action) {
            ACTION_WATCH_PAUSE_RESUME -> "pause_resume"
            ACTION_WATCH_HIGHLIGHT -> "highlight"
            else -> "stop"
          }
          onWatchActionCallback?.invoke(action)
        }
        return START_STICKY
      }
    }

    val title = intent?.getStringExtra(EXTRA_TITLE) ?: "Recording Ride"
    val subtitle = intent?.getStringExtra(EXTRA_SUBTITLE) ?: "Capturing GPS & OBD-II bike telemetry"

    ensureNotificationChannel()
    val notification = buildNotification(title, subtitle)

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(NOTIFICATION_ID, notification, resolveForegroundServiceTypes())
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }

    acquireWakeLock()
    startNativeLocationUpdates()

    if (!running) {
      running = true
      handler.removeCallbacks(tickRunnable)
      handler.removeCallbacks(obdPollRunnable)
      handler.postDelayed(tickRunnable, 1000L)
      handler.postDelayed(obdPollRunnable, 350L)
    }

    return START_STICKY
  }

  override fun onDestroy() {
    running = false
    notifications?.cancel(MIRROR_ID)
    handler.removeCallbacks(tickRunnable)
    handler.removeCallbacks(obdPollRunnable)
    stopNativeLocationUpdates()
    releaseWakeLock()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } else {
      @Suppress("DEPRECATION")
      stopForeground(true)
    }
    super.onDestroy()
  }

  private fun resolveForegroundServiceTypes(): Int {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return 0
    var mask = 0
    val hasLocation = hasPerm(permission.ACCESS_FINE_LOCATION) || hasPerm(permission.ACCESS_COARSE_LOCATION)
    if (hasLocation) {
      mask = mask or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
    }
    val hasBtConnect = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || hasPerm(permission.BLUETOOTH_CONNECT)
    if (hasBtConnect && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      mask = mask or ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
    }
    if (mask == 0) {
      mask = ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
    }
    return mask
  }

  private fun hasPerm(name: String): Boolean =
    checkSelfPermission(name) == PackageManager.PERMISSION_GRANTED

  private fun ensureNotificationChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(NotificationManager::class.java) ?: return
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return
    val channel = NotificationChannel(
      CHANNEL_ID,
      "Active Ride Recording",
      NotificationManager.IMPORTANCE_LOW
    ).apply {
      description = "Keeps GPS and OBD-II telemetry recording while riding with the screen locked."
      setShowBadge(false)
    }
    manager.createNotificationChannel(channel)
  }

  private fun watchAction(action: String, label: String, icon: Int): Notification.Action {
    val intent = Intent(this, RideRecordingService::class.java).setAction(action)
      .putExtra(EXTRA_SESSION, session)
    val pending = PendingIntent.getService(this, session.toInt(), intent, PendingIntent.FLAG_IMMUTABLE)
    return Notification.Action.Builder(Icon.createWithResource(this, icon), label, pending).build()
  }

  // Wear OS excludes ongoing foreground-service notifications from bridging. Keep the
  // service notification local and update a separate, clearable notification in place.
  @SuppressLint("MissingPermission")
  private fun updateMirror(intent: Intent) {
    mirrorEnabled = intent.getBooleanExtra(EXTRA_WATCH_MIRROR, false)
    if (!mirrorEnabled) {
      notifications?.cancel(MIRROR_ID)
      return
    }
    val notification = buildNotification(
      intent.getStringExtra(EXTRA_TITLE) ?: "Recording Ride",
      intent.getStringExtra(EXTRA_SUBTITLE).orEmpty(),
      watchMirror = true,
      paused = intent.getBooleanExtra(EXTRA_PAUSED, false)
    )
    notifications?.notify(MIRROR_ID, notification)
  }

  private fun buildNotification(
    title: String, subtitle: String, watchMirror: Boolean = false, paused: Boolean = false
  ): Notification {
    val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
    val pendingIntent = launchIntent?.let {
      PendingIntent.getActivity(
        this,
        0,
        it,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
    }
    val iconRes = applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.ic_menu_compass
    @Suppress("DEPRECATION")
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(this, CHANNEL_ID)
    } else {
      Notification.Builder(this)
    }
    if (watchMirror) {
      builder.addAction(watchAction(
        ACTION_WATCH_PAUSE_RESUME, if (paused) "Resume" else "Pause",
        if (paused) android.R.drawable.ic_media_play else android.R.drawable.ic_media_pause
      ))
      builder.addAction(watchAction(ACTION_WATCH_HIGHLIGHT, "Highlight", android.R.drawable.btn_star_big_on))
      builder.addAction(watchAction(ACTION_WATCH_STOP, "Stop & Save", android.R.drawable.ic_menu_save))
      if (Build.VERSION.SDK_INT >= 26) builder.setTimeoutAfter(30_000L)
    }
    return builder
      .setContentTitle(title)
      .setContentText(subtitle)
      .setSmallIcon(iconRes)
      .setOngoing(!watchMirror)
      .setLocalOnly(!watchMirror)
      .setOnlyAlertOnce(true)
      .setCategory(if (watchMirror) Notification.CATEGORY_STATUS else Notification.CATEGORY_SERVICE)
      .apply { if (pendingIntent != null) setContentIntent(pendingIntent) }
      .build()
  }

  @SuppressLint("WakelockTimeout")
  private fun acquireWakeLock() {
    if (wakeLock?.isHeld == true) return
    val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "DiceyWheels:RideRecording").apply {
      setReferenceCounted(false)
      // Cap at 8 hours as a safety backstop if the process is killed abruptly.
      acquire(8L * 60L * 60L * 1000L)
    }
  }

  private fun releaseWakeLock() {
    runCatching {
      if (wakeLock?.isHeld == true) wakeLock?.release()
    }
    wakeLock = null
  }

  @SuppressLint("MissingPermission")
  private fun startNativeLocationUpdates() {
    if (!hasPerm(permission.ACCESS_FINE_LOCATION) && !hasPerm(permission.ACCESS_COARSE_LOCATION)) return
    val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return
    locationManager = lm
    runCatching { lm.removeUpdates(locationListener) }
    val providers = buildList {
      if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) add(LocationManager.GPS_PROVIDER)
      if (lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) add(LocationManager.NETWORK_PROVIDER)
    }
    for (provider in providers) {
      runCatching {
        lm.requestLocationUpdates(provider, 1000L, 0f, locationListener, Looper.getMainLooper())
      }
    }
  }

  private fun stopNativeLocationUpdates() {
    runCatching { locationManager?.removeUpdates(locationListener) }
    locationManager = null
  }

  companion object {
    const val CHANNEL_ID = "dicey_ride_recording"
    const val NOTIFICATION_ID = 4001
    private const val MIRROR_ID = 4002
    private const val EXTRA_SESSION = "rideSession"
    const val ACTION_UPDATE = "com.diceydev.obdbluetooth.ACTION_UPDATE_RIDE"
    const val ACTION_WATCH_PAUSE_RESUME = "com.diceydev.obdbluetooth.ACTION_WATCH_PAUSE_RESUME"
    const val ACTION_WATCH_HIGHLIGHT = "com.diceydev.obdbluetooth.ACTION_WATCH_HIGHLIGHT"
    const val ACTION_WATCH_STOP = "com.diceydev.obdbluetooth.ACTION_WATCH_STOP"
    const val EXTRA_PAUSED = "paused"
    const val EXTRA_WATCH_MIRROR = "watchMirror"
    const val ACTION_START = "com.diceydev.obdbluetooth.ACTION_START_RIDE"
    const val ACTION_STOP = "com.diceydev.obdbluetooth.ACTION_STOP_RIDE"
    const val EXTRA_TITLE = "title"
    const val EXTRA_SUBTITLE = "subtitle"

    @Volatile var onWatchActionCallback: ((String) -> Unit)? = null
    @Volatile var onLocationCallback: ((Map<String, Any?>) -> Unit)? = null
    @Volatile var onTickCallback: ((Long) -> Unit)? = null
    @Volatile var onObdPollCallback: ((Long) -> Unit)? = null
  }
}
