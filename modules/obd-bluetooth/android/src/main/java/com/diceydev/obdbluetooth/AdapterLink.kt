package com.diceydev.obdbluetooth

import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothSocket
import android.content.Context
import android.os.SystemClock
import java.io.IOException
import java.io.OutputStream
import java.util.UUID
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import kotlin.concurrent.thread

/** A single connection owns its reader and reply queue, including during reconnect. */
@SuppressLint("MissingPermission")
internal class AdapterLink(
  private val log: (String) -> Unit,
  private val lost: (AdapterLink, String) -> Unit
) {
  private val incoming = LinkedBlockingQueue<String>(512)
  @Volatile private var closed = false
  @Volatile var connected = false
    private set
  private var socket: BluetoothSocket? = null
  private var output: OutputStream? = null
  private var uart: BleUart? = null

  fun connect(context: Context, device: BluetoothDevice, transport: String) {
    when (transport) {
      "classic" -> openClassic(device)
      "ble" -> {
        val ble = BleUart(::receive) { lost(this, it) }
        synchronized(this) {
          check(!closed)
          uart = ble
        }
        ble.open(context, device)
      }
      else -> error("Unknown transport: $transport")
    }
    synchronized(this) {
      check(!closed) { "Adapter disconnected" }
      connected = true
    }
  }

  private fun openClassic(device: BluetoothDevice) {
    val spp = UUID.fromString("00001101-0000-1000-8000-00805f9b34fb")
    val factories = listOf<() -> BluetoothSocket>(
      { device.createRfcommSocketToServiceRecord(spp) },
      { device.createInsecureRfcommSocketToServiceRecord(spp) },
      { device.javaClass.getMethod("createRfcommSocket", Int::class.javaPrimitiveType)
          .invoke(device, 1) as BluetoothSocket }
    )
    for ((index, factory) in factories.withIndex()) {
      check(!closed) { "Connection cancelled" }
      var candidate: BluetoothSocket? = null
      try {
        val channel = factory()
        candidate = channel
        synchronized(this) {
          check(!closed) { "Connection cancelled" }
          socket = channel
        }
        channel.connect()
        val input = channel.inputStream
        output = channel.outputStream
        thread(name = "OBD-SPP", isDaemon = true) {
          try {
            val bytes = ByteArray(1024)
            while (!closed) {
              val count = input.read(bytes)
              if (count < 0) throw IOException("Adapter disconnected")
              if (count > 0) receive(bytes.copyOf(count))
            }
          } catch (e: Exception) {
            if (!closed) lost(this, e.message ?: "SPP read failed")
          }
        }
        return
      } catch (e: Exception) {
        runCatching { candidate?.close() }
        if (closed || e is SecurityException || index == factories.lastIndex) throw e
        log("RFCOMM attempt ${index + 1} failed, trying fallback")
      }
    }
  }

  private fun receive(bytes: ByteArray) {
    if (!closed && bytes.isNotEmpty() && !incoming.offer(String(bytes, Charsets.US_ASCII))) {
      lost(this, "Bluetooth input overflow")
    }
  }

  // The module's single IO executor serializes the entire write-to-prompt
  // exchange. close() remains independent so it can interrupt a blocked read.
  fun command(command: String, timeoutMs: Int): String {
    val cmd = command.trim()
    require(cmd.isNotEmpty() && '\r' !in cmd && '\n' !in cmd && timeoutMs > 0) { "Invalid command or timeout" }
    incoming.clear()
    check(connected && !closed) { "Adapter disconnected" }
    val deadline = SystemClock.elapsedRealtime() + timeoutMs
    val bytes = (cmd + "\r").toByteArray(Charsets.US_ASCII)
    val stream = output
    if (stream != null) {
      stream.write(bytes)
      stream.flush()
    } else {
      checkNotNull(uart).write(bytes, deadline)
    }
    val reply = StringBuilder()
    while (true) {
      val remaining = deadline - SystemClock.elapsedRealtime()
      if (remaining <= 0) break
      val part = incoming.poll(remaining, TimeUnit.MILLISECONDS) ?: break
      check(part.isNotEmpty()) { "Adapter disconnected" }
      reply.append(part.substringBefore('>'))
      check(reply.length < 65536) { "OBD adapter reply too large" }
      if ('>' in part) {
        val lines = reply.toString().lineSequence().map { it.trim() }.filter { it.isNotEmpty() }
        return lines.dropWhile { it.equals(cmd, ignoreCase = true) }.joinToString("\n")
      }
    }
    // A late prompt cannot safely be attributed to a subsequent command.
    throw TimeoutException("Timed out waiting for OBD adapter prompt")
  }

  @Synchronized
  fun close() {
    if (closed) return
    closed = true
    connected = false
    incoming.clear()
    incoming.offer("")
    runCatching { socket?.close() }
    uart?.close()
  }
}
