package com.diceydev.obdbluetooth

import android.Manifest.permission
import android.animation.ValueAnimator
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.content.res.Configuration
import android.graphics.PixelFormat
import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.Toast
import kotlin.math.roundToInt

class TelemetryOverlayService : Service() {
  private val windows by lazy { getSystemService(WINDOW_SERVICE) as WindowManager }
  private val position by lazy { getSharedPreferences("hud_position", MODE_PRIVATE) }
  private lateinit var params: WindowManager.LayoutParams
  private lateinit var capsule: HudCapsuleView
  private lateinit var hideTarget: HideHudTargetView
  private var targetAdded = false
  private var settle: ValueAnimator? = null
  private var toast: Toast? = null
  /** True once this ride has had a bike link, so that losing it can be shown. */
  private var hadBike = false

  // React Native timers can stop while another app is in front. Keep OBD polling
  // and the preview clock alive when the ride service isn't already driving them.
  private val pulse = object : Runnable {
    private var lastTick = 0L
    override fun run() {
      if (instance !== this@TelemetryOverlayService) return
      if (RideRecordingService.onTickCallback == null) {
        val now = System.currentTimeMillis()
        val tick = now - lastTick >= 1000
        if (tick) lastTick = now
        onPulseCallback?.invoke(now, tick)
      }
      main.postDelayed(this, 350L)
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  @Suppress("DEPRECATION")
  override fun onCreate() {
    super.onCreate()
    if (Build.VERSION.SDK_INT >= 23 && !Settings.canDrawOverlays(this)) {
      stopSelf()
      return
    }
    capsule = HudCapsuleView(this, gestures)
    params = overlayParams(dp(HudCapsuleView.WIDTH), dp(HudCapsuleView.HEIGHT)).apply {
      gravity = Gravity.TOP or Gravity.LEFT
      x = position.getInt("x", dp(16f))
      y = position.getInt("y", dp(96f))
      keepInside(this, safeArea())
    }
    hideTarget = HideHudTargetView(this).apply { visibility = View.GONE }
    try {
      // Later windows stack on top, so the target goes first to stay beneath the dragged capsule.
      windows.addView(hideTarget, targetParams())
      targetAdded = true
      windows.addView(capsule, params)
      instance = this
      main.post(pulse)
    } catch (_: RuntimeException) {
      // Permission or display can go away between the settings check and addView.
      stopSelf()
    }
  }

  @Suppress("DEPRECATION")
  private fun overlayParams(width: Int, height: Int) = WindowManager.LayoutParams(
    width, height,
    if (Build.VERSION.SDK_INT >= 26) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    else WindowManager.LayoutParams.TYPE_PHONE,
    WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
    PixelFormat.TRANSLUCENT
  ).apply {
    if (Build.VERSION.SDK_INT >= 30) {
      // Positions are measured from the screen corner. safeArea() keeps clear of bars and cutouts.
      fitInsetsTypes = 0
      layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
    }
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    ensureOverlayChannel()
    val notification = buildOverlayNotification()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      startForeground(OVERLAY_NOTIFICATION_ID, notification, resolveOverlayServiceTypes())
    } else {
      startForeground(OVERLAY_NOTIFICATION_ID, notification)
    }
    if (Build.VERSION.SDK_INT >= 23 && !Settings.canDrawOverlays(this)) {
      stopSelf()
      return START_NOT_STICKY
    }
    return START_STICKY
  }

  override fun onDestroy() {
    main.removeCallbacks(pulse)
    settle?.cancel()
    if (targetAdded) runCatching { windows.removeView(hideTarget) }
    if (instance === this) {
      instance = null
      runCatching { windows.removeView(capsule) }
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } else {
      @Suppress("DEPRECATION")
      stopForeground(true)
    }
    onClosedCallback?.invoke()
    super.onDestroy()
  }

  private fun resolveOverlayServiceTypes(): Int {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return 0
    val hasBtConnect = Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
      checkSelfPermission(permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED
    return if (hasBtConnect) ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
      else ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
  }

  private fun ensureOverlayChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(NotificationManager::class.java) ?: return
    if (manager.getNotificationChannel(OVERLAY_CHANNEL_ID) != null) return
    val channel = NotificationChannel(
      OVERLAY_CHANNEL_ID,
      "Floating Telemetry HUD",
      NotificationManager.IMPORTANCE_LOW
    ).apply {
      description = "Keeps the floating speed and RPM overlay active over navigation apps."
      setShowBadge(false)
    }
    manager.createNotificationChannel(channel)
  }

  @Suppress("DEPRECATION")
  private fun buildOverlayNotification(): Notification {
    val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
    val pendingIntent = launchIntent?.let {
      PendingIntent.getActivity(
        this, 10, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
    }
    val iconRes = applicationInfo.icon.takeIf { it != 0 } ?: android.R.drawable.ic_menu_compass
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(this, OVERLAY_CHANNEL_ID)
    } else {
      Notification.Builder(this)
    }
    return builder
      .setColor(CarbonChrono.EMERALD)
      .setContentTitle("Dicey Wheels HUD Active")
      .setContentText("Floating telemetry overlay running")
      .setSmallIcon(iconRes)
      .setOngoing(true)
      .setLocalOnly(true)
      .setOnlyAlertOnce(true)
      .setCategory(Notification.CATEGORY_SERVICE)
      .apply { if (pendingIntent != null) setContentIntent(pendingIntent) }
      .build()
  }

  private fun dp(value: Float) = (value * resources.displayMetrics.density).roundToInt()

  private val gestures = object : HudCapsuleView.Listener {
    private var startX = 0
    private var startY = 0

    override fun onSpeedTap() {
      val launch = packageManager.getLaunchIntentForPackage(packageName) ?: return
      runCatching {
        startActivity(launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
      }
    }

    override fun onStarTap() {
      capsule.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
      if (!capsule.state.canHighlight) {
        showToast("Highlights work while a ride is recording")
        return
      }
      capsule.flashStar()
      showToast("Highlight marked")
      onHighlightCallback?.invoke()
    }

    override fun onDragStart() {
      settle?.cancel()
      startX = params.x
      startY = params.y
      showHideTarget()
    }

    override fun onDrag(dx: Int, dy: Int, rawX: Float, rawY: Float) {
      moveTo(startX + dx, startY + dy)
      val over = isOverTarget(rawX, rawY)
      if (over == hideTarget.armed) return
      if (over) capsule.performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
      hideTarget.armed = over
      capsule.alpha = if (over) 0.45f else 1f // Keeps "Hide HUD" readable underneath.
    }

    override fun onDragEnd(rawX: Float, rawY: Float, cancelled: Boolean) {
      val hide = !cancelled && isOverTarget(rawX, rawY)
      dismissHideTarget()
      if (hide) {
        // The next time the HUD opens it returns to where the drag began, not to the bottom edge.
        remember(startX, startY)
        capsule.visibility = View.GONE
        stopSelf() // Only the HUD. onDestroy reports onOverlayClosed and the ride keeps recording.
      } else {
        settleInside()
      }
    }
  }

  private fun showToast(message: String) {
    toast?.cancel()
    toast = Toast.makeText(this, message, Toast.LENGTH_SHORT).also { it.show() }
  }

  private fun targetParams(): WindowManager.LayoutParams {
    val area = safeArea()
    return overlayParams(dp(HideHudTargetView.WIDTH), dp(HideHudTargetView.HEIGHT)).apply {
      flags = flags or WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE
      gravity = Gravity.TOP or Gravity.LEFT
      x = area.centerX() - width / 2
      y = area.bottom - height - dp(28f)
    }
  }

  private fun showHideTarget() {
    // Measured afresh because the screen may have rotated since the last drag.
    runCatching { windows.updateViewLayout(hideTarget, targetParams()) }
    hideTarget.visibility = View.VISIBLE
  }

  private fun dismissHideTarget() {
    hideTarget.visibility = View.GONE
    hideTarget.armed = false
    capsule.alpha = 1f
  }

  private fun isOverTarget(rawX: Float, rawY: Float): Boolean {
    val spot = hideTarget.layoutParams as? WindowManager.LayoutParams ?: return false
    val reach = dp(22f)
    return rawX >= spot.x - reach && rawX <= spot.x + spot.width + reach &&
      rawY >= spot.y - reach && rawY <= spot.y + spot.height + reach
  }

  private fun safeArea(): Rect {
    if (Build.VERSION.SDK_INT >= 30) {
      val metrics = windows.currentWindowMetrics
      val insets = metrics.windowInsets.getInsetsIgnoringVisibility(
        WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()
      )
      return Rect(
        insets.left, insets.top, metrics.bounds.width() - insets.right, metrics.bounds.height() - insets.bottom
      )
    }
    val display = resources.displayMetrics
    return Rect(0, 0, display.widthPixels, display.heightPixels)
  }

  private fun keepInside(spot: WindowManager.LayoutParams, area: Rect) {
    spot.x = spot.x.coerceIn(area.left, maxOf(area.left, area.right - spot.width))
    spot.y = spot.y.coerceIn(area.top, maxOf(area.top, area.bottom - spot.height))
  }

  private fun moveTo(x: Int, y: Int) {
    if (instance !== this) return
    val oldX = params.x
    val oldY = params.y
    params.x = x
    params.y = y
    keepInside(params, safeArea())
    if (params.x == oldX && params.y == oldY) return
    runCatching { windows.updateViewLayout(capsule, params) }.onFailure { stopSelf() }
  }

  /** Eases the released capsule a small margin in from any edge it touches, then remembers the spot. */
  private fun settleInside() {
    val area = safeArea().apply { inset(dp(8f), dp(8f)) }
    val fromX = params.x
    val fromY = params.y
    val toX = fromX.coerceIn(area.left, maxOf(area.left, area.right - params.width))
    val toY = fromY.coerceIn(area.top, maxOf(area.top, area.bottom - params.height))
    remember(toX, toY)
    if (toX == fromX && toY == fromY) return
    settle = ValueAnimator.ofFloat(0f, 1f).apply {
      duration = 160L
      addUpdateListener {
        val t = it.animatedFraction
        moveTo(fromX + ((toX - fromX) * t).roundToInt(), fromY + ((toY - fromY) * t).roundToInt())
      }
      start()
    }
  }

  private fun remember(x: Int, y: Int) = position.edit().putInt("x", x).putInt("y", y).apply()

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    if (instance === this) capsule.post { moveTo(params.x, params.y) }
  }

  private fun render(data: Map<String, Any?>) {
    if (data["connected"] == true) hadBike = true
    else if (data["recording"] != true) hadBike = false
    capsule.state = HudState.from(data, hadBike)
  }

  companion object {
    private const val OVERLAY_CHANNEL_ID = "dicey_floating_hud"
    private const val OVERLAY_NOTIFICATION_ID = 4003
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var instance: TelemetryOverlayService? = null
    @Volatile var onPulseCallback: ((Long, Boolean) -> Unit)? = null
    @Volatile var onHighlightCallback: (() -> Unit)? = null
    @Volatile var onClosedCallback: (() -> Unit)? = null
    val isVisible: Boolean get() = instance != null

    fun update(payload: Map<String, Any?>) {
      val target = instance ?: return
      main.post { if (instance === target) target.render(payload) }
    }
  }
}
