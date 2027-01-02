package com.diceydev.obdbluetooth

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic as Characteristic
import android.bluetooth.BluetoothGattDescriptor as Descriptor
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.util.UUID

private fun watchUuid(id: String) = UUID.fromString("0000$id-0000-1000-8000-00805f9b34fb")
private val heartService = watchUuid("180d")
private val measurement = watchUuid("2a37")
private val cccd = watchUuid("2902")
private val batteryService = watchUuid("180f")
private val batteryLevel = watchUuid("2a19")
internal val companionService = UUID.fromString("d1c30001-7e1e-4b0a-9f4e-d1ce70000001")
internal val companionTelemetryChar = UUID.fromString("d1c30002-7e1e-4b0a-9f4e-d1ce70000001")
internal val companionActionChar = UUID.fromString("d1c30003-7e1e-4b0a-9f4e-d1ce70000001")
private val watchName = Regex("dicey|watch|wear|heart|hr|band|strap|pulse", RegexOption.IGNORE_CASE)

private fun scaled(value: Double?, factor: Double, range: IntRange): Int =
  Math.round((value ?: 0.0) * factor).coerceIn(range.first.toLong(), range.last.toLong()).toInt()

/**
 * Little-endian ride frame, mirrored by BleProtocol.decodeTelemetry in wear-app. It stays within
 * the 20 bytes a default 23-byte ATT MTU carries. Missing values are flagged, never sent as zero.
 */
internal fun encodeRideTelemetryFrame(
  obdConnected: Boolean,
  imperial: Boolean,
  rideState: Int,
  speedDisplay: Double?,
  rpm: Int?,
  redlineRpm: Int,
  coolantDisplay: Double?,
  accelG: Double?,
  durationSec: Int,
  shiftRpm: Int?
): ByteArray {
  var flags = 0
  if (obdConnected) flags = flags or (1 shl 0)
  if (imperial) flags = flags or (1 shl 1)
  if (speedDisplay?.isFinite() == true) flags = flags or (1 shl 2)
  if (rpm != null) flags = flags or (1 shl 3)
  if (coolantDisplay?.isFinite() == true) flags = flags or (1 shl 4)
  if (accelG?.isFinite() == true) flags = flags or (1 shl 5)

  val speedTenth = scaled(speedDisplay, 10.0, 0..65535)
  val rpmVal = (rpm ?: 0).coerceIn(0, 65535)
  val redlineVal = redlineRpm.coerceIn(3000, 20000)
  val shiftVal = shiftRpm?.coerceIn(1000, redlineVal) ?: 0 // 0: shift light off
  val coolantTenth = scaled(coolantDisplay, 10.0, -32768..32767)
  val accelMilliG = scaled(accelG, 1000.0, -32768..32767)
  val durVal = durationSec.coerceIn(0, 0xFFFFFF)

  val out = ByteArray(18)
  out[0] = 1 // frame version
  out[1] = (flags and 0xFF).toByte()
  out[2] = (rideState and 0xFF).toByte()
  out[3] = (speedTenth and 0xFF).toByte()
  out[4] = ((speedTenth ushr 8) and 0xFF).toByte()
  out[5] = (rpmVal and 0xFF).toByte()
  out[6] = ((rpmVal ushr 8) and 0xFF).toByte()
  out[7] = (redlineVal and 0xFF).toByte()
  out[8] = ((redlineVal ushr 8) and 0xFF).toByte()
  out[9] = (coolantTenth and 0xFF).toByte()
  out[10] = ((coolantTenth ushr 8) and 0xFF).toByte()
  out[11] = (accelMilliG and 0xFF).toByte()
  out[12] = ((accelMilliG ushr 8) and 0xFF).toByte()
  out[13] = (durVal and 0xFF).toByte()
  out[14] = ((durVal ushr 8) and 0xFF).toByte()
  out[15] = ((durVal ushr 16) and 0xFF).toByte()
  out[16] = (shiftVal and 0xFF).toByte()
  out[17] = ((shiftVal ushr 8) and 0xFF).toByte()
  return out
}

internal fun decodeWatchAction(value: ByteArray): Pair<String, Int>? {
  if (value.isEmpty()) return null
  val action = when (value[0].toInt() and 0xFF) {
    1 -> "start"
    2 -> "pause_resume"
    3 -> "stay_paused"
    4 -> "highlight"
    5 -> "stop"
    else -> return null
  }
  val seq = if (value.size >= 2) value[1].toInt() and 0xFF else -1
  return action to seq
}

internal data class HeartRateMeasurement(val bpm: Int, val rrIntervalsMs: List<Int>) {
  val latestRrMs: Int? get() = rrIntervalsMs.lastOrNull()
}

internal fun decodeHeartRate(value: ByteArray): HeartRateMeasurement? {
  if (value.size < 2) return null
  fun byte(i: Int) = value[i].toInt() and 0xff
  fun word(i: Int) = byte(i) or (byte(i + 1) shl 8)
  val flags = byte(0)
  val wide = flags and 1 != 0
  if (wide && value.size < 3) return null
  val bpm = if (wide) word(1) else byte(1)
  if (bpm !in 26..240) return null

  val intervals = mutableListOf<Int>()
  if (flags and 0x10 != 0) {
    var offset = if (wide) 3 else 2
    if (flags and 0x08 != 0) offset += 2 // Energy Expended
    while (offset + 1 < value.size) {
      val ms = Math.round(word(offset) * 1000.0 / 1024.0).toInt()
      if (ms in 1..3000) intervals.add(ms)
      offset += 2
    }
  }
  return HeartRateMeasurement(bpm, intervals)
}

/** What each step of setting up a watch link asks the GATT stack for. */
internal enum class SetupStep { DISCOVER, HEART_RATE, ACTIONS, BATTERY, BATTERY_UPDATES, READY }

/**
 * Order of the link setup. Android runs one GATT operation at a time and drops any other request
 * made meanwhile, so each step starts only after the previous one has finished. Ride telemetry is
 * held back until [READY][SetupStep.READY].
 */
internal class WatchSetup(private val begin: (SetupStep) -> Boolean) {
  var step = SetupStep.DISCOVER
    private set
  val ready: Boolean get() = step == SetupStep.READY

  /** Ignores callbacks for any step other than the current one. */
  fun finished(done: SetupStep) {
    if (done != step || ready) return
    var next = step
    do {
      next = SetupStep.values()[next.ordinal + 1]
      step = next
      // A step that a plain heart rate strap does not offer reports false and is skipped.
    } while (!begin(next) && next != SetupStep.READY)
  }

  fun restart() {
    step = SetupStep.DISCOVER
  }
}

/**
 * Lets one write be outstanding and keeps only the newest frame waiting behind it, so a slow link
 * shows current data instead of working through a backlog.
 */
internal class LatestFrameWriter(private val write: (ByteArray) -> Boolean) {
  private var sentAtMs: Long? = null
  private var waiting: ByteArray? = null

  fun offer(frame: ByteArray, nowMs: Long) {
    val sentAt = sentAtMs
    if (sentAt != null && nowMs - sentAt in 0 until STUCK_MS) {
      waiting = frame
      return
    }
    waiting = null
    sentAtMs = if (write(frame)) nowMs else null
  }

  fun onWritten(nowMs: Long) {
    sentAtMs = null
    waiting?.let { offer(it, nowMs) }
  }

  fun reset() {
    sentAtMs = null
    waiting = null
  }

  private companion object {
    const val STUCK_MS = 2_000L
  }
}

/** A Dicey Watch does not advertise its name (it could overflow the packet), so supply one. */
internal fun watchDisplayName(advertised: String?, cached: String?, companion: Boolean): String {
  val names = listOfNotNull(cached, advertised).filter(String::isNotBlank)
  return names.firstOrNull(watchName::containsMatchIn) ?: names.firstOrNull()
    ?: if (companion) "Dicey Watch" else "Heart rate sensor"
}

/** Main-thread owned. Only this client's scanner callback and GATT are ever stopped. */
@SuppressLint("MissingPermission")
@Suppress("DEPRECATION")
internal class WatchHeartRateClient(
  private val onFound: (Map<String, Any>) -> Unit,
  private val onState: (String, String?) -> Unit,
  private val onHeartRate: (HeartRateMeasurement, Long) -> Unit,
  private val onBattery: (Int) -> Unit,
  private val onCompanionReady: () -> Unit,
  private val onCompanionAction: (String) -> Unit
) : BluetoothGattCallback() {
  private val main = Handler(Looper.getMainLooper())
  private var scan: WatchScan? = null
  private var active: BluetoothGatt? = null
  private var connecting: ((String?) -> Unit)? = null
  private var linked = false
  private var retriesLeft = 0
  private var reopen: Runnable? = null
  private var refreshed = false
  private var lastActionSeq = -1
  /** The watch only accepts telemetry from a phone that listens for its buttons. */
  private var actionsSubscribed = false
  private val setup = WatchSetup(::begin)
  /** True while the Dicey Watch app is connected and listening, not for a plain heart rate strap. */
  val isCompanionReady: Boolean get() = setup.ready && actionsSubscribed
  private val writer = LatestFrameWriter(::writeTelemetry)
  private val timeout = Runnable { close("error", "Watch connection timed out") }

  /** Optional steps must not hold up telemetry if their callback never arrives. */
  private val stepTimeout = Runnable { setup.finished(setup.step) }

  private inner class WatchScan(
    val scanner: BluetoothLeScanner,
    val complete: (String?) -> Unit
  ) : ScanCallback() {
    val end = Runnable { if (scan === this) stopScan() }
    /** Address to whether it was reported as a companion. */
    private val seen = mutableMapOf<String, Boolean>()

    override fun onScanResult(callbackType: Int, result: ScanResult) {
      if (scan !== this) return
      val address = result.device.address
      val record = result.scanRecord
      val offered = record?.serviceUuids.orEmpty().map { it.uuid } + record?.serviceData?.keys.orEmpty().map { it.uuid }
      val companion = companionService in offered
      // The companion UUID is in the scan response, which can trail the first packet. Report again then.
      if (seen[address] == true || (seen[address] == false && !companion)) return
      val advertised = record?.deviceName
      val cached = runCatching { result.device.name }.getOrNull()
      val named = listOfNotNull(advertised, cached).any(watchName::containsMatchIn)
      if (!named && !companion && heartService !in offered) return
      seen[address] = companion
      onFound(mapOf(
        "id" to address, "address" to address, "rssi" to result.rssi,
        "name" to watchDisplayName(advertised, cached, companion), "companion" to companion
      ))
    }

    override fun onScanFailed(errorCode: Int) {
      if (scan === this) stopScan("Watch scan failed ($errorCode)")
    }
  }

  fun startScan(adapter: BluetoothAdapter, durationMs: Int, complete: (String?) -> Unit) {
    stopScan()
    val scanner = checkNotNull(adapter.bluetoothLeScanner) { "BLE scanning unavailable" }
    val session = WatchScan(scanner, complete)
    scan = session
    try {
      // The default low-power mode listens a tenth of the time and can miss a watch in ten seconds.
      val settings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
      scanner.startScan(null, settings, session)
      main.postDelayed(session.end, durationMs.toLong())
    } catch (e: Exception) {
      stopScan(e.message ?: "Cannot start watch scan")
    }
  }

  fun stopScan(error: String? = null) {
    val session = scan ?: return
    scan = null
    main.removeCallbacks(session.end)
    runCatching { session.scanner.stopScan(session) }
    session.complete(error)
  }

  fun connect(context: Context, device: BluetoothDevice, complete: (String?) -> Unit) {
    disconnect()
    connecting = complete
    retriesLeft = 2
    onState("connecting", null)
    main.postDelayed(timeout, 20_000L)
    open(context.applicationContext, device)
  }

  private fun open(context: Context, device: BluetoothDevice) {
    // First connections often fail outright with status 133. Trying again usually works.
    reopen = Runnable { open(context, device) }
    refreshed = false
    setup.restart()
    try {
      active = checkNotNull(device.connectGatt(context, false, this, BluetoothDevice.TRANSPORT_LE)) {
        "Cannot open watch connection"
      }
    } catch (e: Exception) {
      close("error", e.message ?: "Cannot connect to watch")
    }
  }

  fun disconnect() {
    stopScan()
    if (active != null || connecting != null) close("disconnected", null)
  }

  /** Every path out of a connection ends here, so no GATT client is ever left registered. */
  private fun release() {
    main.removeCallbacks(stepTimeout)
    reopen?.let(main::removeCallbacks)
    val gatt = active
    active = null
    linked = false
    resetSetup()
    runCatching { gatt?.disconnect() }
    runCatching { gatt?.close() }
  }

  private fun resetSetup() {
    actionsSubscribed = false
    lastActionSeq = -1
    writer.reset()
    setup.restart()
  }

  private fun close(state: String, message: String?) {
    main.removeCallbacks(timeout)
    release()
    reopen = null
    val pending = connecting
    connecting = null
    onState(state, message)
    pending?.invoke(message ?: "Watch connection cancelled")
  }

  fun sendTelemetry(data: Map<String, Any?>) {
    if (!isCompanionReady) return
    fun number(key: String) = data[key] as? Number
    writer.offer(encodeRideTelemetryFrame(
      obdConnected = data["obdConnected"] == true,
      imperial = data["imperial"] == true,
      rideState = when (data["rideState"]) {
        "recording" -> 1
        "auto" -> 2
        "manual" -> 3
        else -> 0
      },
      speedDisplay = number("speedDisplay")?.toDouble(),
      rpm = number("rpm")?.toDouble()?.let { Math.round(it).toInt() },
      redlineRpm = number("redlineRpm")?.toInt() ?: 9500,
      coolantDisplay = number("coolantDisplay")?.toDouble(),
      accelG = number("accelG")?.toDouble(),
      durationSec = number("durationSec")?.toInt() ?: 0,
      shiftRpm = number("shiftRpm")?.toInt()
    ), SystemClock.elapsedRealtime())
  }

  private fun writeTelemetry(frame: ByteArray): Boolean {
    val gatt = active ?: return false
    return runCatching {
      val target = gatt.getService(companionService)?.getCharacteristic(companionTelemetryChar) ?: return false
      if (Build.VERSION.SDK_INT >= 33) {
        gatt.writeCharacteristic(target, frame, Characteristic.WRITE_TYPE_NO_RESPONSE) == BluetoothStatusCodes.SUCCESS
      } else {
        target.writeType = Characteristic.WRITE_TYPE_NO_RESPONSE
        target.value = frame
        gatt.writeCharacteristic(target)
      }
    }.getOrDefault(false)
  }

  // Binder callbacks can arrive after disconnect or after a new watch has been selected.
  private fun dispatch(gatt: BluetoothGatt, block: () -> Unit) {
    main.post {
      if (gatt !== active) return@post
      try {
        block()
      } catch (e: Exception) {
        close("error", e.message ?: "Watch GATT operation failed")
      }
    }
  }

  override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) = dispatch(gatt) {
    if (status != BluetoothGatt.GATT_SUCCESS || newState == BluetoothProfile.STATE_DISCONNECTED) {
      val retry = reopen
      if (connecting != null && !linked && retriesLeft > 0 && retry != null) {
        retriesLeft--
        release()
        main.postDelayed(retry, 500L)
      } else {
        close(if (connecting == null) "disconnected" else "error", "Watch disconnected ($status)")
      }
    } else if (newState == BluetoothProfile.STATE_CONNECTED) {
      linked = true
      check(gatt.discoverServices()) { "Cannot discover watch services" }
    }
  }

  override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) = dispatch(gatt) {
    check(status == BluetoothGatt.GATT_SUCCESS) { "Watch service discovery failed ($status)" }
    if (gatt.getService(heartService) == null && !refreshed) {
      // A bonded watch can answer from a service list cached before Dicey Watch was opened.
      refreshed = true
      val cleared = runCatching { gatt.javaClass.getMethod("refresh").invoke(gatt) == true }.getOrDefault(false)
      if (cleared) {
        main.postDelayed({
          dispatch(gatt) { check(gatt.discoverServices()) { "Cannot discover watch services" } }
        }, 600L)
        return@dispatch
      }
    }
    setup.finished(SetupStep.DISCOVER)
  }

  /** The watch app was restarted while the link stayed up: its old subscriptions are gone. */
  override fun onServiceChanged(gatt: BluetoothGatt) = dispatch(gatt) {
    if (setup.step == SetupStep.DISCOVER) return@dispatch
    main.removeCallbacks(stepTimeout)
    main.removeCallbacks(timeout)
    main.postDelayed(timeout, 20_000L)
    refreshed = false
    resetSetup()
    check(gatt.discoverServices()) { "Cannot discover watch services" }
  }

  /** Starts one setup step. Returns false when this device has nothing to do for it. */
  private fun begin(step: SetupStep): Boolean {
    val gatt = active ?: return false
    main.removeCallbacks(stepTimeout)
    val companion = gatt.getService(companionService)
    val started = when (step) {
      SetupStep.DISCOVER -> true
      SetupStep.HEART_RATE -> {
        val hr = checkNotNull(gatt.getService(heartService)?.getCharacteristic(measurement)) {
          "Heart rate service unavailable. Enable Bluetooth heart rate broadcasting on your watch."
        }
        checkNotNull(hr.getDescriptor(cccd)) { "Missing heart rate notification descriptor" }
        check(subscribe(gatt, hr)) { "Cannot subscribe to heart rate" }
        return true // Mandatory, so covered by the connection timeout instead.
      }
      SetupStep.ACTIONS -> companion?.getCharacteristic(companionActionChar)?.let { subscribe(gatt, it) } == true
      SetupStep.BATTERY -> runCatching {
        batteryCharacteristic(gatt)?.let(gatt::readCharacteristic) == true
      }.getOrDefault(false)
      // Some straps answer this with a pairing prompt, so only the companion is asked.
      SetupStep.BATTERY_UPDATES -> companion != null &&
        batteryCharacteristic(gatt)?.let { subscribe(gatt, it) } == true
      SetupStep.READY -> {
        if (actionsSubscribed) onCompanionReady()
        return true
      }
    }
    if (started) main.postDelayed(stepTimeout, 4_000L)
    return started
  }

  private fun batteryCharacteristic(gatt: BluetoothGatt) =
    gatt.getService(batteryService)?.getCharacteristic(batteryLevel)

  private fun subscribe(gatt: BluetoothGatt, characteristic: Characteristic): Boolean = runCatching {
    val descriptor = characteristic.getDescriptor(cccd) ?: return false
    if (!gatt.setCharacteristicNotification(characteristic, true)) return false
    val value = Descriptor.ENABLE_NOTIFICATION_VALUE
    if (Build.VERSION.SDK_INT >= 33) {
      gatt.writeDescriptor(descriptor, value) == BluetoothStatusCodes.SUCCESS
    } else {
      descriptor.value = value
      gatt.writeDescriptor(descriptor)
    }
  }.getOrDefault(false)

  override fun onDescriptorWrite(gatt: BluetoothGatt, descriptor: Descriptor, status: Int) = dispatch(gatt) {
    if (descriptor.uuid != cccd) return@dispatch
    when (descriptor.characteristic.uuid) {
      measurement -> {
        // Ignore an answer from before the services changed.
        if (setup.step != SetupStep.HEART_RATE) return@dispatch
        check(status == BluetoothGatt.GATT_SUCCESS) { "Heart rate subscription failed ($status)" }
        main.removeCallbacks(timeout)
        onState("connected", null)
        connecting?.invoke(null)
        connecting = null
        setup.finished(SetupStep.HEART_RATE)
      }
      companionActionChar -> {
        if (setup.step == SetupStep.ACTIONS) actionsSubscribed = status == BluetoothGatt.GATT_SUCCESS
        setup.finished(SetupStep.ACTIONS)
      }
      batteryLevel -> setup.finished(SetupStep.BATTERY_UPDATES)
    }
  }

  override fun onCharacteristicWrite(gatt: BluetoothGatt, characteristic: Characteristic, status: Int) = dispatch(gatt) {
    if (characteristic.uuid == companionTelemetryChar) writer.onWritten(SystemClock.elapsedRealtime())
  }

  @Deprecated("Used before API 33")
  override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: Characteristic) {
    // The value is shared and mutable on these versions, so copy it before leaving the callback.
    characteristic.value?.let { onCharacteristicChanged(gatt, characteristic, it.copyOf()) }
  }

  override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: Characteristic, value: ByteArray) {
    val timestamp = System.currentTimeMillis()
    when (characteristic.uuid) {
      measurement -> decodeHeartRate(value)?.let { dispatch(gatt) { onHeartRate(it, timestamp) } }
      batteryLevel -> reportBattery(gatt, value)
      companionActionChar -> decodeWatchAction(value)?.let { (action, seq) ->
        dispatch(gatt) {
          if (seq >= 0 && seq == lastActionSeq) return@dispatch
          lastActionSeq = seq
          onCompanionAction(action)
        }
      }
    }
  }

  @Deprecated("Used before API 33")
  override fun onCharacteristicRead(gatt: BluetoothGatt, characteristic: Characteristic, status: Int) {
    onCharacteristicRead(gatt, characteristic, characteristic.value?.copyOf() ?: ByteArray(0), status)
  }

  override fun onCharacteristicRead(
    gatt: BluetoothGatt, characteristic: Characteristic, value: ByteArray, status: Int
  ) {
    if (characteristic.uuid != batteryLevel) return
    if (status == BluetoothGatt.GATT_SUCCESS) reportBattery(gatt, value)
    // A refused read still has to let the next step run.
    dispatch(gatt) { setup.finished(SetupStep.BATTERY) }
  }

  private fun reportBattery(gatt: BluetoothGatt, value: ByteArray) {
    val pct = value.firstOrNull()?.toInt()?.and(0xff) ?: return
    if (pct <= 100) dispatch(gatt) { onBattery(pct) }
  }
}
