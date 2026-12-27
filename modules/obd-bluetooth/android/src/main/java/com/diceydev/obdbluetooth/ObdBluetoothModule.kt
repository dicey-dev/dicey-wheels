package com.diceydev.obdbluetooth

import android.Manifest.permission
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothManager
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicReference

@SuppressLint("MissingPermission")
class ObdBluetoothModule : Module() {
  private val context: Context get() = requireNotNull(appContext.reactContext).applicationContext
  private val adapter: BluetoothAdapter? get() = context.getSystemService(BluetoothManager::class.java)?.adapter
  private val main = Handler(Looper.getMainLooper())
  private val io = Executors.newSingleThreadExecutor()
  private val active = AtomicReference<AdapterLink?>()
  @Volatile private var scan: Discovery? = null

  private val watch = WatchHeartRateClient(
    onFound = { sendEvent("onWatchFound", it) },
    onState = { state, message -> sendEvent("onWatchState", mapOf("state" to state, "message" to message)) },
    onHeartRate = { bpm ->
      sendEvent("onHeartRate", mapOf("bpm" to bpm, "timestamp" to System.currentTimeMillis().toDouble()))
    },
    onBattery = { sendEvent("onWatchBattery", mapOf("pct" to it)) }
  )

  private var receiverContext: Context? = null
  private val bluetoothReceiver = object : BroadcastReceiver() {
    @Suppress("DEPRECATION")
    override fun onReceive(context: Context, intent: Intent) {
      when (intent.action) {
        BluetoothAdapter.ACTION_STATE_CHANGED -> {
          val state = intent.getIntExtra(BluetoothAdapter.EXTRA_STATE, BluetoothAdapter.ERROR)
          sendEvent("onBluetoothStateChanged", mapOf("enabled" to (state == BluetoothAdapter.STATE_ON)))
        }
        BluetoothDevice.ACTION_ACL_CONNECTED -> {
          val device = intent.getParcelableExtra<BluetoothDevice>(BluetoothDevice.EXTRA_DEVICE) ?: return
          val name = runCatching { device.name }.getOrNull()
          sendEvent("onBluetoothDeviceOnline", mapOf("address" to device.address, "name" to name))
        }
      }
    }
  }

  private fun canDrawOverlays() = Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(context)

  override fun definition() = ModuleDefinition {
    Name("ObdBluetooth")
    Events(
      "onDeviceFound", "onConnectionState", "onLog", "onBackgroundLocation", "onRideTick", "onObdPollTick",
      "onBluetoothStateChanged", "onBluetoothDeviceOnline", "onOverlayClosed",
      "onWatchFound", "onWatchState", "onHeartRate", "onWatchBattery", "onWatchRideAction"
    )

    OnCreate {
      val ctx = context
      val filter = IntentFilter().apply {
        addAction(BluetoothAdapter.ACTION_STATE_CHANGED)
        addAction(BluetoothDevice.ACTION_ACL_CONNECTED)
      }
      if (Build.VERSION.SDK_INT >= 33) ctx.registerReceiver(bluetoothReceiver, filter, Context.RECEIVER_EXPORTED)
      else ctx.registerReceiver(bluetoothReceiver, filter)
      receiverContext = ctx
      TelemetryOverlayService.onPulseCallback = { ts, tick ->
        val event = mapOf("timestamp" to ts.toDouble())
        sendEvent("onObdPollTick", event)
        if (tick) sendEvent("onRideTick", event)
      }
      TelemetryOverlayService.onClosedCallback = { sendEvent("onOverlayClosed", emptyMap<String, Any>()) }
    }

    AsyncFunction("canDrawOverlays") { canDrawOverlays() }

    AsyncFunction("requestOverlayPermission") {
      if (!canDrawOverlays()) {
        val uri = Uri.parse("package:${context.packageName}")
        context.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, uri).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        })
      }
    }

    AsyncFunction("showOverlay") {
      canDrawOverlays() && runCatching {
        val intent = Intent(context, TelemetryOverlayService::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          context.startForegroundService(intent) != null
        } else {
          context.startService(intent) != null
        }
      }.getOrDefault(false)
    }

    AsyncFunction("hideOverlay") {
      context.stopService(Intent(context, TelemetryOverlayService::class.java))
      Unit
    }

    AsyncFunction("isOverlayVisible") { TelemetryOverlayService.isVisible }

    AsyncFunction("updateOverlayData") { data: Map<String, Any?> ->
      TelemetryOverlayService.update(data)
    }

    AsyncFunction("startRideService") { title: String, subtitle: String ->
      RideRecordingService.onWatchActionCallback = { sendEvent("onWatchRideAction", mapOf("action" to it)) }
      RideRecordingService.onLocationCallback = { sample ->
        sendEvent("onBackgroundLocation", sample)
      }
      RideRecordingService.onTickCallback = { ts ->
        sendEvent("onRideTick", mapOf("timestamp" to ts.toDouble()))
      }
      RideRecordingService.onObdPollCallback = { ts ->
        sendEvent("onObdPollTick", mapOf("timestamp" to ts.toDouble()))
      }
      val intent = Intent(context, RideRecordingService::class.java).apply {
        action = RideRecordingService.ACTION_START
        putExtra(RideRecordingService.EXTRA_TITLE, title)
        putExtra(RideRecordingService.EXTRA_SUBTITLE, subtitle)
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.startForegroundService(intent)
      } else {
        context.startService(intent)
      }
      Unit
    }

    AsyncFunction("updateRideNotification") { title: String, subtitle: String, paused: Boolean, watchMirror: Boolean ->
      if (RideRecordingService.onTickCallback != null) {
        context.startService(Intent(context, RideRecordingService::class.java).apply {
          action = RideRecordingService.ACTION_UPDATE
          putExtra(RideRecordingService.EXTRA_TITLE, title)
          putExtra(RideRecordingService.EXTRA_SUBTITLE, subtitle)
          putExtra(RideRecordingService.EXTRA_PAUSED, paused)
          putExtra(RideRecordingService.EXTRA_WATCH_MIRROR, watchMirror)
        })
      }
      Unit
    }

    AsyncFunction("stopRideService") {
      RideRecordingService.onWatchActionCallback = null
      RideRecordingService.onLocationCallback = null
      RideRecordingService.onTickCallback = null
      RideRecordingService.onObdPollCallback = null
      runCatching { context.stopService(Intent(context, RideRecordingService::class.java)) }
      Unit
    }

    AsyncFunction("getPermissionStatus") {
      mapOf(
        "bluetoothScan" to canScan(),
        "bluetoothConnect" to canConnect(),
        "locationFine" to granted(permission.ACCESS_FINE_LOCATION),
        "bluetoothEnabled" to runCatching { adapter?.isEnabled == true }.getOrDefault(false)
      )
    }

    AsyncFunction("getPairedDevices") {
      if (!canConnect()) return@AsyncFunction emptyList<Map<String, Any?>>()
      try {
        adapter?.bondedDevices.orEmpty()
          .filter { it.type != BluetoothDevice.DEVICE_TYPE_LE }
          .map { info(it, "classic", null, true) }
      } catch (_: SecurityException) {
        emptyList()
      }
    }

    AsyncFunction("startWatchScan") { durationMs: Int, promise: Promise ->
      require(durationMs > 0) { "Scan duration must be positive" }
      check(canScan() && canConnect()) { "Bluetooth permission missing" }
      val radio = checkNotNull(adapter) { "Bluetooth unavailable" }
      check(radio.isEnabled) { "Bluetooth disabled" }
      watch.startScan(radio, durationMs) { error ->
        if (error == null) promise.resolve() else promise.reject("ERR_WATCH_SCAN", error, null)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("stopWatchScan") { watch.stopScan() }.runOnQueue(Queues.MAIN)

    AsyncFunction("connectWatch") { address: String, promise: Promise ->
      check(canConnect()) { "Bluetooth connect permission missing" }
      val radio = checkNotNull(adapter) { "Bluetooth unavailable" }
      check(radio.isEnabled) { "Bluetooth disabled" }
      watch.connect(context, radio.getRemoteDevice(address)) { error ->
        if (error == null) promise.resolve() else promise.reject("ERR_WATCH_CONNECT", error, null)
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("disconnectWatch") { watch.disconnect() }.runOnQueue(Queues.MAIN)

    AsyncFunction("startScan") { durationMs: Int ->
      require(durationMs > 0) { "Scan duration must be positive" }
      check(canScan() && canConnect()) { "Bluetooth scan/connect or location permission missing" }
      val radio = checkNotNull(adapter) { "Bluetooth unavailable" }
      check(radio.isEnabled) { "Bluetooth disabled" }
      stopScan()
      val discovery = Discovery(context, radio)
      scan = discovery
      try {
        discovery.start(durationMs)
      } catch (e: Exception) {
        stopScan()
        throw e
      }
    }

    AsyncFunction("stopScan") { stopScan() }

    AsyncFunction("connect") { address: String, transport: String, promise: Promise ->
      stopScan()
      val link = AdapterLink(::log, ::lost)
      active.getAndSet(link)?.close()
      state("connecting")
      io.execute {
        try {
          check(canConnect()) { "Bluetooth connect permission missing" }
          val radio = checkNotNull(adapter) { "Bluetooth unavailable" }
          check(radio.isEnabled) { "Bluetooth disabled" }
          runCatching { radio.cancelDiscovery() }
          link.connect(context, radio.getRemoteDevice(address), transport)
          check(active.get() === link && link.connected) { "Connection cancelled" }
          state("connected")
          promise.resolve()
        } catch (e: Exception) {
          lost(link, e.message ?: "Connection failed")
          promise.reject("ERR_OBD_CONNECT", e.message, e)
        }
      }
    }

    AsyncFunction("disconnect") {
      stopScan()
      active.getAndSet(null)?.close()
      state("disconnected")
    }

    AsyncFunction("isConnected") { active.get()?.connected == true }

    AsyncFunction("sendCommand") { command: String, timeoutMs: Int, promise: Promise ->
      val link = active.get()
      io.execute {
        try {
          check(link != null && active.get() === link && link.connected) { "Not connected" }
          promise.resolve(link.command(command, timeoutMs))
        } catch (e: Exception) {
          if (link != null && e !is IllegalArgumentException) lost(link, e.message ?: "Command failed")
          promise.reject("ERR_OBD_COMMAND", e.message, e)
        }
      }
    }

    OnDestroy {
      main.post { watch.disconnect() }
      TelemetryOverlayService.onPulseCallback = null
      TelemetryOverlayService.onClosedCallback = null
      receiverContext?.let { ctx ->
        runCatching { ctx.unregisterReceiver(bluetoothReceiver) }
        runCatching { ctx.stopService(Intent(ctx, TelemetryOverlayService::class.java)) }
      }
      receiverContext = null
      RideRecordingService.onWatchActionCallback = null
      RideRecordingService.onLocationCallback = null
      RideRecordingService.onTickCallback = null
      RideRecordingService.onObdPollCallback = null
      runCatching { context.stopService(Intent(context, RideRecordingService::class.java)) }
      stopScan()
      active.getAndSet(null)?.close()
      io.shutdownNow()
    }
  }

  private fun lost(link: AdapterLink, reason: String) {
    if (active.compareAndSet(link, null)) {
      link.close()
      state("disconnected", reason)
    }
  }

  private fun state(state: String, message: String? = null) {
    sendEvent("onConnectionState", mapOf("state" to state, "message" to message))
  }

  private fun log(message: String) = sendEvent("onLog", mapOf("message" to message))

  private fun granted(name: String) = context.checkSelfPermission(name) == PackageManager.PERMISSION_GRANTED
  private fun canConnect() = Build.VERSION.SDK_INT < 31 || granted(permission.BLUETOOTH_CONNECT)
  private fun canScan() = if (Build.VERSION.SDK_INT >= 31) granted(permission.BLUETOOTH_SCAN)
    else granted(permission.ACCESS_FINE_LOCATION)

  private fun info(device: BluetoothDevice, transport: String, rssi: Int?, paired: Boolean) = mapOf(
    "id" to "$transport:${device.address}", "address" to device.address,
    "name" to (device.name ?: device.address), "transport" to transport,
    "paired" to paired, "rssi" to rssi
  )

  @Synchronized
  private fun stopScan(expected: Discovery? = scan) {
    if (scan !== expected) return
    scan = null
    expected?.stop()
  }

  private inner class Discovery(private val ctx: Context, private val radio: BluetoothAdapter) {
    private val seen = mutableSetOf<String>()
    private val timeout = Runnable { stopScan(this) }
    private var scanner: BluetoothLeScanner? = null
    private var registered = false

    @Synchronized
    private fun found(device: BluetoothDevice, type: String, rssi: Int?) {
      if (scan !== this) return
      try {
        if (type == "classic" && device.type == BluetoothDevice.DEVICE_TYPE_LE) return
        if (seen.add("$type:${device.address}")) {
          sendEvent("onDeviceFound", info(device, type, rssi, device.bondState == BluetoothDevice.BOND_BONDED))
        }
      } catch (_: SecurityException) {
        stopScan(this)
      }
    }

    private val receiver = object : BroadcastReceiver() {
      @Suppress("DEPRECATION")
      override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != BluetoothDevice.ACTION_FOUND) return
        val device = intent.getParcelableExtra<BluetoothDevice>(BluetoothDevice.EXTRA_DEVICE) ?: return
        val rssi = intent.getShortExtra(BluetoothDevice.EXTRA_RSSI, Short.MIN_VALUE)
        found(device, "classic", rssi.takeUnless { it == Short.MIN_VALUE }?.toInt())
      }
    }

    private val callback = object : ScanCallback() {
      override fun onScanResult(callbackType: Int, result: ScanResult) {
        found(result.device, "ble", result.rssi)
      }

      override fun onScanFailed(errorCode: Int) {
        if (scan === this@Discovery) log("BLE scan failed ($errorCode)")
      }
    }

    fun start(durationMs: Int) {
      val filter = IntentFilter(BluetoothDevice.ACTION_FOUND)
      // Bluetooth broadcasts originate from the privileged Bluetooth process.
      if (Build.VERSION.SDK_INT >= 33) ctx.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED)
      else ctx.registerReceiver(receiver, filter)
      registered = true
      val classic = runCatching { radio.startDiscovery() }.getOrDefault(false)
      try {
        scanner = radio.bluetoothLeScanner?.also { it.startScan(callback) }
      } catch (e: RuntimeException) {
        if (!classic) throw e
        log("BLE scan unavailable: ${e.message}")
      }
      check(classic || scanner != null) { "Cannot start Bluetooth discovery" }
      main.postDelayed(timeout, durationMs.toLong())
    }

    fun stop() {
      main.removeCallbacks(timeout)
      if (registered) runCatching { ctx.unregisterReceiver(receiver) }
      runCatching { scanner?.stopScan(callback) }
      runCatching { radio.cancelDiscovery() }
    }
  }
}
