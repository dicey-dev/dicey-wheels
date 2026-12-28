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
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Rect
import android.graphics.Typeface
import android.graphics.drawable.ClipDrawable
import android.graphics.drawable.GradientDrawable
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.view.Gravity
import android.view.HapticFeedbackConstants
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
  private lateinit var star: TextView
  private lateinit var rpmLabel: TextView
  private lateinit var heart: TextView
  private lateinit var waiting: TextView
  private val position by lazy { getSharedPreferences("hud_position", MODE_PRIVATE) }
  private lateinit var dot: TextView
  private lateinit var timer: TextView
  private lateinit var rpmBar: ProgressBar
  private lateinit var coolant: TextView
  private lateinit var accel: TextView
  private val cyan = Color.parseColor("#38BDF8")
  private val crimson = Color.parseColor("#F43F5E")
  private val green = Color.parseColor("#22C55E")
  private val yellow = Color.parseColor("#FACC15")
  private val muted = Color.parseColor("#A0AABF")
  private val border = Color.parseColor("#242B3A")
  private val primary = Color.parseColor("#F4F6FA")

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
      x = position.getInt("x", dp(16))
      y = position.getInt("y", dp(96))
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
      .setColor(cyan)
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

  private fun label(value: String, sp: Int, color: Int = primary) = TextView(this).apply {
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
    speed = label("—", 29).apply { minWidth = dp(54) }
    unit = label("km/h", 11, muted)
    waiting = label("Ⅱ Waiting for bike", 13, yellow).apply { visibility = View.GONE }
    dot = label("●", 12, muted)
    timer = label("00:00", 12)
    star = label("★", 28, muted).apply {
      contentDescription = "Mark highlight"
      setOnClickListener {
        performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY)
        onHighlightCallback?.invoke()
      }
      isEnabled = false
    }
    val close = label("×", 24, muted).apply {
      contentDescription = "Close telemetry"
      setOnClickListener { stopSelf() }
    }
    val body = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      addView(row().apply {
        addView(speed)
        addView(unit)
        addView(waiting)
      })
      addView(row().apply {
        addView(dot, dp(20), WRAP_CONTENT)
        addView(timer)
      })
    }
    val mainRow = row().apply {
      addView(body, LinearLayout.LayoutParams(0, dp(64), 1f))
      addView(star, dp(64), dp(64))
      addView(close, LinearLayout.LayoutParams(dp(48), dp(48)).apply { marginStart = dp(8) })
    }
    rpmBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
      setBackgroundColor(border)
      progressDrawable = ClipDrawable(
        GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT, intArrayOf(cyan, cyan, cyan, crimson)),
        Gravity.LEFT, ClipDrawable.HORIZONTAL
      )
      contentDescription = "Engine speed"
    }
    rpmLabel = label("— RPM", 13, cyan)
    coolant = label("—", 13)
    accel = label("—", 13)
    heart = label("", 13, Color.parseColor("#FB7185")).apply { visibility = View.GONE }
    val open = label("Open App", 14, cyan).apply {
      setOnClickListener {
        packageManager.getLaunchIntentForPackage(packageName)?.let {
          startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT))
        }
      }
    }
    val details = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      visibility = View.GONE
      setBackgroundColor(Color.parseColor("#E6080A0F"))
      addView(row().apply {
        addView(rpmLabel, LinearLayout.LayoutParams(0, dp(36), 1f))
        addView(heart, LinearLayout.LayoutParams(0, dp(36), 1f))
      })
      addView(row().apply {
        addView(coolant, LinearLayout.LayoutParams(0, dp(32), 1f))
        addView(accel, LinearLayout.LayoutParams(0, dp(32), 1f))
      })
      addView(open, MATCH_PARENT, dp(48))
    }
    return LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      setPadding(dp(10), dp(2), dp(10), dp(10))
      background = GradientDrawable().apply {
        setColor(Color.parseColor("#F211141C"))
        setStroke(dp(1), border)
        cornerRadius = dp(18).toFloat()
      }
      addView(mainRow, dp(282), WRAP_CONTENT)
      addView(rpmBar, MATCH_PARENT, dp(4))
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
        MotionEvent.ACTION_UP -> if (!dragged) view.performClick() else {
          position.edit().putInt("x", params.x).putInt("y", params.y).apply()
        }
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
    val auto = data["autoPaused"] == true
    val paused = auto || data["manualPaused"] == true
    val recording = data["recording"] == true && !paused
    waiting.visibility = if (auto) View.VISIBLE else View.GONE
    speed.visibility = if (auto) View.GONE else View.VISIBLE
    unit.visibility = speed.visibility
    timer.text = data["durationText"] as? String ?: "00:00"
    dot.text = if (paused) "Ⅱ" else "●"
    dot.setTextColor(when {
      paused -> yellow
      recording -> crimson
      data["connected"] == true -> green
      else -> muted
    })
    star.isEnabled = recording
    star.setTextColor(if (recording) cyan else border)
    star.contentDescription = "Mark highlight, ${data["highlightCount"] ?: 0} saved"
    val rpm = (data["rpm"] as? Number)?.toInt() ?: 0
    val shift = (data["shiftLightRpm"] as? Number)?.toInt() ?: 8500
    rpmBar.max = (data["redlineRpm"] as? Number)?.toInt() ?: 9500
    rpmLabel.text = "${data["rpmText"] ?: "—"} RPM"
    rpmLabel.setTextColor(if (rpm >= shift) crimson else cyan)
    rpmBar.progress = rpm
    coolant.text = data["coolantText"] as? String ?: "—"
    val acceleration = data["accelText"] as? String ?: "—"
    accel.text = acceleration
    accel.setTextColor(when {
      acceleration.startsWith("-") -> crimson
      acceleration.startsWith("+") -> green
      else -> primary
    })
    val hr = data["hrText"] as? String
    heart.visibility = if (hr.isNullOrBlank()) View.GONE else View.VISIBLE
    heart.text = "♥ $hr bpm"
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
