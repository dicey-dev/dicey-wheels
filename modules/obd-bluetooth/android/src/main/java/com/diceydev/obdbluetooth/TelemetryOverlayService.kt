package com.diceydev.obdbluetooth

import android.Manifest.permission
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.view.WindowInsets
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import kotlin.math.roundToInt

class TelemetryOverlayService : Service() {
  private val windows by lazy { getSystemService(WINDOW_SERVICE) as WindowManager }
  private lateinit var params: WindowManager.LayoutParams
  private lateinit var pill: LinearLayout
  private lateinit var speed: TextView
  private lateinit var unit: TextView
  private lateinit var gear: TextView
  private lateinit var dot: TextView
  private lateinit var timer: TextView
  private lateinit var rpmBar: ProgressBar
  private lateinit var coolant: TextView
  private lateinit var accel: TextView
  private val copper = Color.parseColor("#E87A24")
  private val crimson = Color.parseColor("#EF4444")
  private val muted = Color.parseColor("#AEB6C3")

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
    val type = if (Build.VERSION.SDK_INT >= 26) WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
      else WindowManager.LayoutParams.TYPE_PHONE
    params = WindowManager.LayoutParams(
      WRAP_CONTENT, WRAP_CONTENT, type,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT
    ).apply {
      gravity = Gravity.TOP or Gravity.LEFT
      x = dp(16)
      y = dp(96)
    }
    pill = buildPill()
    try {
      windows.addView(pill, params)
      instance = this
      main.post(pulse)
    } catch (_: RuntimeException) {
      // Permission or display can go away between the settings check and addView.
      stopSelf()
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
    if (instance === this) {
      instance = null
      runCatching { windows.removeView(pill) }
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
      description = "Keeps the floating speed, gear, and RPM overlay active over navigation apps."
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
      .setContentTitle("Dicey Wheels HUD Active")
      .setContentText("Floating telemetry overlay running")
      .setSmallIcon(iconRes)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setCategory(Notification.CATEGORY_SERVICE)
      .apply { if (pendingIntent != null) setContentIntent(pendingIntent) }
      .build()
  }

  private fun dp(value: Int) = (value * resources.displayMetrics.density).roundToInt()

  private fun label(value: String, sp: Int, color: Int = Color.WHITE) = TextView(this).apply {
    text = value
    textSize = sp.toFloat()
    setTextColor(color)
    setTypeface(Typeface.MONOSPACE, Typeface.BOLD)
    gravity = Gravity.CENTER
    isSingleLine = true
    includeFontPadding = false
  }

  private fun row() = LinearLayout(this).apply {
    orientation = LinearLayout.HORIZONTAL
    gravity = Gravity.CENTER_VERTICAL
  }

  private fun buildPill(): LinearLayout {
    speed = label("—", 29).apply { minWidth = dp(52) }
    unit = label("km/h", 11, muted)
    gear = label("G —", 15, copper).apply {
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#24E87A24"))
        cornerRadius = dp(8).toFloat()
      }
      setPadding(dp(7), dp(4), dp(7), dp(4))
    }
    dot = label("●", 11, muted)
    timer = label("00:00", 13)
    val close = label("×", 23, muted).apply {
      contentDescription = "Close telemetry"
      setOnClickListener { stopSelf() }
    }
    val mainRow = row().apply {
      addView(speed)
      addView(unit)
      addView(gear, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply {
        setMargins(dp(10), 0, dp(10), 0)
      })
      addView(dot, dp(16), WRAP_CONTENT)
      addView(timer)
      addView(close, dp(36), dp(40))
    }
    rpmBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
      progressBackgroundTintList = ColorStateList.valueOf(Color.parseColor("#33FFFFFF"))
      progressTintList = ColorStateList.valueOf(copper)
    }
    coolant = label("—", 13)
    accel = label("—", 13)
    val open = label("Open App", 13, copper).apply {
      setOnClickListener {
        packageManager.getLaunchIntentForPackage(packageName)?.let {
          startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
        }
      }
    }
    val details = row().apply {
      visibility = View.GONE
      addView(coolant, LinearLayout.LayoutParams(0, dp(38), 1f))
      addView(accel, LinearLayout.LayoutParams(0, dp(38), 1f))
      addView(open, LinearLayout.LayoutParams(0, dp(38), 1f))
    }
    return LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(10), dp(4), dp(6), dp(9))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#E6101319"))
        setStroke(dp(1), Color.parseColor("#33E87A24"))
        cornerRadius = dp(18).toFloat()
      }
      addView(mainRow)
      addView(rpmBar, LinearLayout.LayoutParams(MATCH_PARENT, dp(4)).apply {
        setMargins(dp(5), dp(1), dp(9), 0)
      })
      addView(details, MATCH_PARENT, WRAP_CONTENT)
      setOnClickListener {
        details.visibility = if (details.visibility == View.VISIBLE) View.GONE else View.VISIBLE
      }
      setOnTouchListener(DragListener())
      addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> moveTo(params.x, params.y) }
    }
  }

  private inner class DragListener : View.OnTouchListener {
    private val slop = ViewConfiguration.get(this@TelemetryOverlayService).scaledTouchSlop
    private var downX = 0f
    private var downY = 0f
    private var startX = 0
    private var startY = 0
    private var dragged = false

    override fun onTouch(view: View, event: MotionEvent): Boolean {
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          startX = params.x
          startY = params.y
          downX = event.rawX
          downY = event.rawY
          dragged = false
        }
        MotionEvent.ACTION_MOVE -> {
          val dx = event.rawX - downX
          val dy = event.rawY - downY
          if (dx * dx + dy * dy > slop * slop) dragged = true
          if (dragged) moveTo(startX + dx.roundToInt(), startY + dy.roundToInt())
        }
        MotionEvent.ACTION_UP -> if (!dragged) view.performClick()
        MotionEvent.ACTION_CANCEL -> dragged = false
      }
      return true
    }
  }

  private fun moveTo(x: Int, y: Int) {
    if (instance !== this) return
    val bounds = if (Build.VERSION.SDK_INT >= 30) {
      val metrics = windows.currentWindowMetrics
      val insets = metrics.windowInsets.getInsetsIgnoringVisibility(
        WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout()
      )
      Rect(insets.left, insets.top, metrics.bounds.width() - insets.right, metrics.bounds.height() - insets.bottom)
    } else {
      val display = resources.displayMetrics
      Rect(0, 0, display.widthPixels, display.heightPixels)
    }
    val nextX = x.coerceIn(bounds.left, maxOf(bounds.left, bounds.right - pill.width))
    val nextY = y.coerceIn(bounds.top, maxOf(bounds.top, bounds.bottom - pill.height))
    if (nextX == params.x && nextY == params.y) return
    params.x = nextX
    params.y = nextY
    runCatching { windows.updateViewLayout(pill, params) }.onFailure { stopSelf() }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    if (instance === this) pill.post { moveTo(params.x, params.y) }
  }

  private fun render(data: Map<String, Any?>) {
    speed.text = data["speedText"] as? String ?: "—"
    unit.text = data["speedUnit"] as? String ?: "km/h"
    gear.text = "G ${data["gearText"] ?: "—"}"
    val paused = data["autoPaused"] == true || data["durationText"] == "PAUSED"
    timer.text = if (paused) "PAUSED" else data["durationText"] as? String ?: "00:00"
    dot.setTextColor(when {
      paused -> copper
      data["recording"] == true -> crimson
      data["connected"] == true -> Color.parseColor("#34D399")
      else -> muted
    })
    val rpm = (data["rpm"] as? Number)?.toInt() ?: 0
    val shift = (data["shiftLightRpm"] as? Number)?.toInt() ?: 8500
    rpmBar.max = (data["redlineRpm"] as? Number)?.toInt() ?: 9500
    rpmBar.progressTintList = ColorStateList.valueOf(if (rpm >= shift) crimson else copper)
    rpmBar.progress = rpm
    coolant.text = data["coolantText"] as? String ?: "—"
    accel.text = data["accelText"] as? String ?: "—"
  }

  companion object {
    private const val OVERLAY_CHANNEL_ID = "dicey_floating_hud"
    private const val OVERLAY_NOTIFICATION_ID = 4003
    private val main = Handler(Looper.getMainLooper())
    @Volatile private var instance: TelemetryOverlayService? = null
    @Volatile var onPulseCallback: ((Long, Boolean) -> Unit)? = null
    @Volatile var onClosedCallback: (() -> Unit)? = null
    val isVisible: Boolean get() = instance != null

    fun update(payload: Map<String, Any?>) {
      val target = instance ?: return
      main.post { if (instance === target) target.render(payload) }
    }
  }
}
