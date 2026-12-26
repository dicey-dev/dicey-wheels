package com.diceydev.obdbluetooth

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic as Characteristic
import android.bluetooth.BluetoothGattDescriptor as Descriptor
import android.bluetooth.BluetoothProfile
import android.content.Context
import android.os.Build
import android.os.SystemClock
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

private fun uuid16(id: String): UUID = UUID.fromString("0000$id-0000-1000-8000-00805f9b34fb")
private val cccd = uuid16("2902")
private val knownServices = listOf(
  uuid16("fff0"), uuid16("ffe0"), uuid16("18f0"),
  UUID.fromString("e7810a71-73ae-499d-8c15-faa9aef0c3f2"),
  UUID.fromString("6e400001-b5a3-f393-e0a9-e50e24dcca9e")
)
private val preferredTx = setOf(uuid16("fff2"), uuid16("ffe1"), uuid16("2af1"),
  UUID.fromString("6e400002-b5a3-f393-e0a9-e50e24dcca9e"))
private val preferredRx = setOf(uuid16("fff1"), uuid16("ffe1"), uuid16("2af0"),
  UUID.fromString("6e400003-b5a3-f393-e0a9-e50e24dcca9e"))

private fun Characteristic.supports(flags: Int) = properties and flags != 0

@SuppressLint("MissingPermission")
@Suppress("DEPRECATION")
internal class BleUart(
  private val receive: (ByteArray) -> Unit,
  private val lost: (String) -> Unit
) : BluetoothGattCallback() {
  private var gatt: BluetoothGatt? = null
  private var tx: Characteristic? = null
  private var rx: Characteristic? = null
  private val ready = CountDownLatch(1)
  private val writes = LinkedBlockingQueue<Int>()
  @Volatile private var closed = false
  @Volatile private var subscribed = false
  @Volatile private var chunkSize = 20

  fun open(context: Context, device: BluetoothDevice) {
    synchronized(this) {
      check(!closed)
      gatt = checkNotNull(device.connectGatt(context, false, this, BluetoothDevice.TRANSPORT_LE))
    }
    check(ready.await(15, TimeUnit.SECONDS)) { "BLE service discovery timed out" }
    check(!closed && tx != null) { "BLE connection failed" }
  }

  private inline fun guarded(block: () -> Unit) {
    if (closed) return
    try {
      block()
    } catch (e: Exception) {
      if (!closed) lost(e.message ?: "GATT operation failed")
    }
  }

  override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) = guarded {
    check(status == BluetoothGatt.GATT_SUCCESS && newState != BluetoothProfile.STATE_DISCONNECTED) {
      "BLE disconnected ($status)"
    }
    if (newState == BluetoothProfile.STATE_CONNECTED) {
      check(gatt.discoverServices()) { "Cannot start GATT discovery" }
    }
  }

  override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) = guarded {
    check(status == BluetoothGatt.GATT_SUCCESS) { "GATT discovery failed ($status)" }
    val services = gatt.services.sortedBy { knownServices.indexOf(it.uuid).takeIf { i -> i >= 0 } ?: Int.MAX_VALUE }
    for (service in services) {
      val output = service.characteristics.filter {
        it.supports(Characteristic.PROPERTY_WRITE or Characteristic.PROPERTY_WRITE_NO_RESPONSE)
      }.maxByOrNull { if (it.uuid in preferredTx) 1 else 0 } ?: continue
      val input = service.characteristics.filter {
        it.supports(Characteristic.PROPERTY_NOTIFY or Characteristic.PROPERTY_INDICATE) &&
          it.getDescriptor(cccd) != null
      }.maxByOrNull { if (it.uuid in preferredRx) 1 else 0 } ?: continue
      tx = output
      rx = input
      check(gatt.setCharacteristicNotification(input, true)) { "Cannot enable BLE notifications" }
      val descriptor = checkNotNull(input.getDescriptor(cccd))
      val value = if (input.supports(Characteristic.PROPERTY_NOTIFY)) Descriptor.ENABLE_NOTIFICATION_VALUE
        else Descriptor.ENABLE_INDICATION_VALUE
      val started = if (Build.VERSION.SDK_INT >= 33) {
        gatt.writeDescriptor(descriptor, value) == BluetoothGatt.GATT_SUCCESS
      } else {
        descriptor.value = value
        gatt.writeDescriptor(descriptor)
      }
      check(started) { "Cannot write BLE notification descriptor" }
      return@guarded
    }
    error("No compatible ELM327 UART service")
  }

  override fun onDescriptorWrite(gatt: BluetoothGatt, descriptor: Descriptor, status: Int) = guarded {
    if (descriptor.uuid != cccd) return@guarded
    check(status == BluetoothGatt.GATT_SUCCESS) { "BLE subscription failed ($status)" }
    // Android allows only one outstanding GATT operation at a time.
    subscribed = true
    if (!gatt.requestMtu(512)) ready.countDown()
  }

  override fun onMtuChanged(gatt: BluetoothGatt, mtu: Int, status: Int) {
    if (status == BluetoothGatt.GATT_SUCCESS) chunkSize = (mtu - 3).coerceIn(20, 512)
    // A peripheral may initiate an MTU change before discovery completes.
    if (subscribed) ready.countDown()
  }

  @Deprecated("Used before API 33")
  override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: Characteristic) {
    if (characteristic == rx) characteristic.value?.let(receive)
  }

  override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: Characteristic, value: ByteArray) {
    if (characteristic == rx) receive(value)
  }

  override fun onCharacteristicWrite(gatt: BluetoothGatt, characteristic: Characteristic, status: Int) {
    if (characteristic == tx) writes.offer(status)
  }

  fun write(bytes: ByteArray, deadline: Long) {
    val client = checkNotNull(gatt)
    val characteristic = checkNotNull(tx)
    val type = if (characteristic.supports(Characteristic.PROPERTY_WRITE)) Characteristic.WRITE_TYPE_DEFAULT
      else Characteristic.WRITE_TYPE_NO_RESPONSE
    var offset = 0
    while (offset < bytes.size) {
      check(!closed) { "BLE disconnected" }
      val end = minOf(bytes.size, offset + chunkSize)
      val chunk = bytes.copyOfRange(offset, end)
      val started = if (Build.VERSION.SDK_INT >= 33) {
        client.writeCharacteristic(characteristic, chunk, type) == BluetoothGatt.GATT_SUCCESS
      } else {
        characteristic.writeType = type
        characteristic.value = chunk
        client.writeCharacteristic(characteristic)
      }
      check(started) { "Cannot start BLE write" }
      val status = writes.poll(deadline - SystemClock.elapsedRealtime(), TimeUnit.MILLISECONDS)
      check(status == BluetoothGatt.GATT_SUCCESS) { "BLE write failed or timed out ($status)" }
      offset = end
    }
  }

  @Synchronized
  fun close() {
    closed = true
    ready.countDown()
    writes.offer(-1)
    runCatching { gatt?.disconnect() }
    runCatching { gatt?.close() }
  }
}
