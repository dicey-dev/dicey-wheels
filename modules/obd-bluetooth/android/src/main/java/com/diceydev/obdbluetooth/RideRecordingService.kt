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
import android.graphics.Color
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
 * The Dicey Watch app already has its own ride controls, so bridging the same ones as a phone notification
 * would show them twice. Watches without the app still get the notification.
 */
internal fun shouldMirrorToWatch(requested: Boolean, companionReady: Boolean): Boolean = requested && !companionReady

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
  private var session = System.currentTimeMillis()
  private var mode = "recording"
  private var lastHighlightAt = -1000L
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
      ACTION_WATCH_PAUSE_RESUME, ACTION_WATCH_STAY_PAUSED, ACTION_WATCH_HIGHLIGHT, ACTION_WATCH_STOP -> {
        if (!running) {
          stopSelf(startId)
          return START_NOT_STICKY
        }
        // PendingIntents from another ride or an earlier pause state are obsolete.
        if (mirrorEnabled && intent.getLongExtra(EXTRA_SESSION, -1) == session) {
          val action = when (intent.action) {
            ACTION_WATCH_PAUSE_RESUME -> "pause_resume"
            ACTION_WATCH_STAY_PAUSED -> "stay_paused"
            ACTION_WATCH_HIGHLIGHT -> "highlight"
            else -> "stop"
          }
          val now = android.os.SystemClock.elapsedRealtime()
          if (action != "highlight" || now - lastHighlightAt >= 700L) {
            if (action == "highlight") lastHighlightAt = now else session++
            onWatchActionCallback?.invoke(action, mode)
          }
        }
        return START_STICKY
      }
    }

    instance = this
    val title = intent?.getStringExtra(EXTRA_TITLE) ?: "Recording Ride"
    val subtitle = intent?.getStringExtra(EXTRA_SUBTITLE) ?: "Capturing GPS & OBD-II bike telemetry"

    ensureNotificationChannel()
    val notification = buildNotification(title, subtitle)

    var locationAllowed = true
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      val types = resolveForegroundServiceTypes()
      try {
        startForeground(NOTIFICATION_ID, notification, types)
      } catch (e: SecurityException) {
        // Android 14 refuses the location type to a ride started from the watch while the phone
        // app is in the background. Record without GPS; updateMirror() adds it once allowed.
        val fallback = types and ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION.inv()
        if (fallback == 0 || fallback == types) throw e
        locationAllowed = false
        startForeground(NOTIFICATION_ID, notification, fallback)
      }
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }

    acquireWakeLock()
    if (locationAllowed) startNativeLocationUpdates()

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
    if (instance === this) instance = null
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
    ensureChannels(this)
  }

  private fun watchAction(action: String, label: String, icon: Int): Notification.Action {
    val intent = Intent(this, RideRecordingService::class.java).setAction(action)
      .putExtra(EXTRA_SESSION, session)
    val pending = PendingIntent.getService(this, session.toInt(), intent, PendingIntent.FLAG_IMMUTABLE)
    return Notification.Action.Builder(Icon.createWithResource(this, icon), label, pending).build()
  }

  // Watch notification bridges exclude ongoing foreground-service notifications. Keep the
  // service notification local and update a separate, clearable notification in place.
  @SuppressLint("MissingPermission")
  private fun updateMirror(title: String, subtitle: String, state: String, mirror: Boolean) {
    if (mode != state || mirrorEnabled != mirror) session++
    mode = state
    mirrorEnabled = mirror
    val local = buildNotification(title, subtitle)
    notifications?.notify(NOTIFICATION_ID, local)
    // The rider may grant GPS after recording has already begun. Add the location
    // service type before subscribing, keeping OBD active if Android defers access.
    if (locationManager == null && (hasPerm(permission.ACCESS_FINE_LOCATION) || hasPerm(permission.ACCESS_COARSE_LOCATION))) {
      runCatching {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          startForeground(NOTIFICATION_ID, local, resolveForegroundServiceTypes())
        }
        startNativeLocationUpdates()
      }
    }
    if (!mirror) {
      notifications?.cancel(MIRROR_ID)
      return
    }
    val id = if (state == "saved") SAVED_ID else MIRROR_ID
    notifications?.notify(id, buildNotification(title, subtitle, watchMirror = true))
  }

  /** Obsolete wrist buttons stop working with [mirrorEnabled], so a late tap cannot act twice. */
  private fun removeMirror() {
    mirrorEnabled = false
    notifications?.cancel(MIRROR_ID)
    notifications?.cancel(SAVED_ID)
  }

  private fun buildNotification(
    title: String, subtitle: String, watchMirror: Boolean = false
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
    val channelId = if (watchMirror) WATCH_CHANNEL_ID else CHANNEL_ID
    @Suppress("DEPRECATION")
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(this, channelId)
    } else {
      Notification.Builder(this)
    }
    if (watchMirror) {
      when (mode) {
        "recording" -> {
          builder.addAction(watchAction(ACTION_WATCH_PAUSE_RESUME, "Pause", android.R.drawable.ic_media_pause))
          builder.addAction(watchAction(ACTION_WATCH_HIGHLIGHT, "Highlight ★", android.R.drawable.btn_star_big_on))
        }
        "auto" -> builder.addAction(watchAction(ACTION_WATCH_STAY_PAUSED, "Stay paused", android.R.drawable.ic_media_pause))
        "manual" -> builder.addAction(watchAction(ACTION_WATCH_PAUSE_RESUME, "Resume", android.R.drawable.ic_media_play))
      }
      if (mode != "saving" && mode != "saved") {
        val label = if (mode == "failed") "Retry save" else "Finish"
        builder.addAction(watchAction(ACTION_WATCH_STOP, label, android.R.drawable.ic_menu_save))
      }
      if (Build.VERSION.SDK_INT >= 26) builder.setTimeoutAfter(30_000L)
    }
    return builder
      .setColor(Color.parseColor(if (mode == "auto") "#FACC15" else "#38BDF8"))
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
    const val WATCH_CHANNEL_ID = "dicey_watch_controls"
    const val NOTIFICATION_ID = 4001

    /**
     * Registers both channels on app launch so Dicey Wheels appears immediately in
     * Android notification settings and smartwatch companion apps, and uses a silent
     * IMPORTANCE_DEFAULT channel for watch bridging (IMPORTANCE_LOW is suppressed on many watches).
     */
    fun ensureChannels(context: Context) {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
      val manager = context.getSystemService(NotificationManager::class.java) ?: return
      if (manager.getNotificationChannel(CHANNEL_ID) == null) {
        val recording = NotificationChannel(
          CHANNEL_ID,
          "Active Ride Recording",
          NotificationManager.IMPORTANCE_LOW
        ).apply {
          description = "Keeps GPS and OBD-II telemetry recording while riding with the screen locked."
          setShowBadge(false)
        }
        manager.createNotificationChannel(recording)
      }
      if (manager.getNotificationChannel(WATCH_CHANNEL_ID) == null) {
        val watch = NotificationChannel(
          WATCH_CHANNEL_ID,
          "Watch Ride Controls",
          NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
          description = "Bridges live ride status and wrist actions (Pause, Highlight, Finish) to connected smartwatches."
          setSound(null, null)
          enableVibration(false)
          setShowBadge(false)
        }
        manager.createNotificationChannel(watch)
      }
    }
    private const val MIRROR_ID = 4002
    private const val EXTRA_SESSION = "rideSession"
    const val ACTION_WATCH_STAY_PAUSED = "com.diceydev.obdbluetooth.ACTION_WATCH_STAY_PAUSED"
    const val ACTION_WATCH_PAUSE_RESUME = "com.diceydev.obdbluetooth.ACTION_WATCH_PAUSE_RESUME"
    const val ACTION_WATCH_HIGHLIGHT = "com.diceydev.obdbluetooth.ACTION_WATCH_HIGHLIGHT"
    const val ACTION_WATCH_STOP = "com.diceydev.obdbluetooth.ACTION_WATCH_STOP"
    const val ACTION_START = "com.diceydev.obdbluetooth.ACTION_START_RIDE"
    const val ACTION_STOP = "com.diceydev.obdbluetooth.ACTION_STOP_RIDE"
    const val EXTRA_TITLE = "title"
    const val EXTRA_SUBTITLE = "subtitle"

    private const val SAVED_ID = 4004
    private var instance: RideRecordingService? = null

    // Called on the main queue so a final save confirmation precedes service teardown.
    fun update(title: String, subtitle: String, state: String, mirror: Boolean) {
      instance?.updateMirror(title, subtitle, state, mirror)
    }

    /** Takes down bridged controls the moment the watch app connects, without waiting for an update. */
    fun dropWatchMirror() {
      instance?.removeMirror()
    }

    @Volatile var onWatchActionCallback: ((String, String) -> Unit)? = null
    @Volatile var onLocationCallback: ((Map<String, Any?>) -> Unit)? = null
    @Volatile var onTickCallback: ((Long) -> Unit)? = null
    @Volatile var onObdPollCallback: ((Long) -> Unit)? = null
  }
}
