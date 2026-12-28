package com.diceydev.obdbluetooth

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic as Characteristic
import android.bluetooth.BluetoothGattDescriptor as Descriptor
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.BluetoothLeScanner
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.content.Context
import android.os.Build
import android.os.Handler
import android.os.Looper
import java.util.UUID

private fun watchUuid(id: String) = UUID.fromString("0000$id-0000-1000-8000-00805f9b34fb")
private val heartService = watchUuid("180d")
private val measurement = watchUuid("2a37")
private val cccd = watchUuid("2902")
private val batteryService = watchUuid("180f")
private val batteryLevel = watchUuid("2a19")
private val watchName = Regex("watch|wear|garmin|polar|wahoo|amazfit|suunto|coros", RegexOption.IGNORE_CASE)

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

/** Main-thread owned. Only this client's scanner callback and GATT are ever stopped. */
@SuppressLint("MissingPermission")
@Suppress("DEPRECATION")
internal class WatchHeartRateClient(
  private val onFound: (Map<String, Any>) -> Unit,
  private val onState: (String, String?) -> Unit,
  private val onHeartRate: (HeartRateMeasurement, Long) -> Unit,
  private val onBattery: (Int) -> Unit
) : BluetoothGattCallback() {
  private val main = Handler(Looper.getMainLooper())
  private var scan: WatchScan? = null
  private var active: BluetoothGatt? = null
  private var connecting: ((String?) -> Unit)? = null
  private val timeout = Runnable { close("error", "Watch connection timed out") }

  private inner class WatchScan(
    val scanner: BluetoothLeScanner,
    val complete: (String?) -> Unit
  ) : ScanCallback() {
    val end = Runnable { if (scan === this) stopScan() }
    private val seen = mutableSetOf<String>()

    override fun onScanResult(callbackType: Int, result: ScanResult) {
      if (scan !== this) return
      val address = result.device.address
      if (address in seen) return
      val record = result.scanRecord
      val advertised = record?.deviceName
      val cached = runCatching { result.device.name }.getOrNull()
      val name = listOfNotNull(advertised, cached).firstOrNull(watchName::containsMatchIn)
      val hasHeartRate = record?.serviceUuids?.any { it.uuid == heartService } == true ||
        record?.serviceData?.keys?.any { it.uuid == heartService } == true
      if (name == null && !hasHeartRate) return
      seen.add(address)
      onFound(mapOf(
        "id" to address, "address" to address, "rssi" to result.rssi,
        "name" to (name ?: advertised ?: cached ?: "Heart rate sensor")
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
      scanner.startScan(session)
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
    onState("connecting", null)
    try {
      active = checkNotNull(device.connectGatt(context, false, this, BluetoothDevice.TRANSPORT_LE)) {
        "Cannot open watch connection"
      }
      main.postDelayed(timeout, 20_000L)
    } catch (e: Exception) {
      close("error", e.message ?: "Cannot connect to watch")
    }
  }

  fun disconnect() {
    stopScan()
    if (active != null) close("disconnected", null)
  }

  private fun close(state: String, message: String?) {
    main.removeCallbacks(timeout)
    val gatt = active
    active = null
    runCatching { gatt?.disconnect() }
    runCatching { gatt?.close() }
    onState(state, message)
    connecting?.invoke(message ?: "Watch connection cancelled")
    connecting = null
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
      close(if (connecting == null) "disconnected" else "error", "Watch disconnected ($status)")
    } else if (newState == BluetoothProfile.STATE_CONNECTED) {
      check(gatt.discoverServices()) { "Cannot discover watch services" }
    }
  }

  override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) = dispatch(gatt) {
    check(status == BluetoothGatt.GATT_SUCCESS) { "Watch service discovery failed ($status)" }
    val hr = checkNotNull(gatt.getService(heartService)?.getCharacteristic(measurement)) {
      "Heart rate service unavailable. Enable Bluetooth heart rate broadcasting on your watch."
    }
    val descriptor = checkNotNull(hr.getDescriptor(cccd)) { "Missing heart rate notification descriptor" }
    check(gatt.setCharacteristicNotification(hr, true)) { "Cannot enable heart rate notifications" }
    val value = Descriptor.ENABLE_NOTIFICATION_VALUE
    val started = if (Build.VERSION.SDK_INT >= 33) {
      gatt.writeDescriptor(descriptor, value) == BluetoothGatt.GATT_SUCCESS
    } else {
      descriptor.value = value
      gatt.writeDescriptor(descriptor)
    }
    check(started) { "Cannot subscribe to heart rate" }
  }

  override fun onDescriptorWrite(gatt: BluetoothGatt, descriptor: Descriptor, status: Int) = dispatch(gatt) {
    if (descriptor.uuid != cccd || descriptor.characteristic.uuid != measurement) return@dispatch
    check(status == BluetoothGatt.GATT_SUCCESS) { "Heart rate subscription failed ($status)" }
    main.removeCallbacks(timeout)
    onState("connected", null)
    connecting?.invoke(null)
    connecting = null
    // Serialize GATT operations. Battery support is optional and must never break HR.
    runCatching { gatt.getService(batteryService)?.getCharacteristic(batteryLevel)?.let(gatt::readCharacteristic) }
  }

  @Deprecated("Used before API 33")
  override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: Characteristic) {
    characteristic.value?.let { onCharacteristicChanged(gatt, characteristic, it.copyOf()) }
  }

  override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: Characteristic, value: ByteArray) {
    if (characteristic.uuid != measurement) return
    val packet = decodeHeartRate(value) ?: return
    val timestamp = System.currentTimeMillis()
    dispatch(gatt) { onHeartRate(packet, timestamp) }
  }

  @Deprecated("Used before API 33")
  override fun onCharacteristicRead(gatt: BluetoothGatt, characteristic: Characteristic, status: Int) {
    characteristic.value?.let { onCharacteristicRead(gatt, characteristic, it, status) }
  }

  override fun onCharacteristicRead(
    gatt: BluetoothGatt, characteristic: Characteristic, value: ByteArray, status: Int
  ) {
    if (status != BluetoothGatt.GATT_SUCCESS || characteristic.uuid != batteryLevel || value.isEmpty()) return
    val pct = value[0].toInt() and 0xff
    if (pct <= 100) dispatch(gatt) { onBattery(pct) }
  }
}
