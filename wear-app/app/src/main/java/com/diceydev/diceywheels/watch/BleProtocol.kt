package com.diceydev.diceywheels.watch

import java.util.UUID
import kotlin.math.roundToInt

/**
 * Shared Bluetooth LE GATT contract between Dicey Wheels (phone) and Dicey Watch (Wear OS).
 *
 * Uses standard Bluetooth SIG Heart Rate (0x180D / 0x2A37) and Battery (0x180F / 0x2A19)
 * services alongside a compact binary companion service. Every payload stays within the 20 bytes
 * a default 23-byte ATT MTU can carry, so nothing depends on MTU negotiation.
 */
object BleProtocol {
    val HEART_RATE_SERVICE_UUID: UUID = UUID.fromString("0000180d-0000-1000-8000-00805f9b34fb")
    val HEART_RATE_MEASUREMENT_UUID: UUID = UUID.fromString("00002a37-0000-1000-8000-00805f9b34fb")
    val BATTERY_SERVICE_UUID: UUID = UUID.fromString("0000180f-0000-1000-8000-00805f9b34fb")
    val BATTERY_LEVEL_UUID: UUID = UUID.fromString("00002a19-0000-1000-8000-00805f9b34fb")
    val CCCD_UUID: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")

    val COMPANION_SERVICE_UUID: UUID = UUID.fromString("d1c30001-7e1e-4b0a-9f4e-d1ce70000001")
    val TELEMETRY_WRITE_UUID: UUID = UUID.fromString("d1c30002-7e1e-4b0a-9f4e-d1ce70000001")
    val ACTION_NOTIFY_UUID: UUID = UUID.fromString("d1c30003-7e1e-4b0a-9f4e-d1ce70000001")

    const val TELEMETRY_FRAME_VERSION = 1
    /** Fields every v1 frame carries. */
    const val TELEMETRY_FRAME_MIN_BYTES = 16
    /** v1 frame including the rider's shift-light RPM. */
    const val TELEMETRY_FRAME_BYTES = 18
    const val MAX_ATT_PAYLOAD_BYTES = 20
    /** Two header bytes plus nine 16-bit intervals fill one default-MTU notification. */
    const val MAX_RR_PER_PACKET = 9
    const val DEFAULT_SHIFT_RPM = 8500

    const val FLAG_OBD_CONNECTED = 1 shl 0
    const val FLAG_IMPERIAL = 1 shl 1
    const val FLAG_HAS_SPEED = 1 shl 2
    const val FLAG_HAS_RPM = 1 shl 3
    const val FLAG_HAS_COOLANT = 1 shl 4
    const val FLAG_HAS_ACCEL = 1 shl 5

    const val STATE_IDLE = 0
    const val STATE_RECORDING = 1
    const val STATE_AUTO_PAUSED = 2
    const val STATE_MANUAL_PAUSED = 3

    const val ACTION_START: Byte = 1
    const val ACTION_PAUSE_RESUME: Byte = 2
    const val ACTION_STAY_PAUSED: Byte = 3
    const val ACTION_HIGHLIGHT: Byte = 4
    const val ACTION_STOP: Byte = 5

    data class RideTelemetryFrame(
        val obdConnected: Boolean = false,
        val imperial: Boolean = false,
        val rideState: Int = STATE_IDLE,
        val speedDisplay: Float? = null,
        val rpm: Int? = null,
        val redlineRpm: Int = 9500,
        /** Null when the rider has turned the shift light off. */
        val shiftRpm: Int? = DEFAULT_SHIFT_RPM,
        val coolantDisplay: Float? = null,
        val accelG: Float? = null,
        val durationSec: Int = 0
    ) {
        val speedUnit: String get() = if (imperial) "mph" else "km/h"
        val tempUnit: String get() = if (imperial) "°F" else "°C"
        val shiftLight: Boolean get() = rpm != null && shiftRpm != null && rpm >= shiftRpm

        /** Keeps the ride state but drops every live reading once the phone stops sending. */
        fun withoutReadings() = copy(
            obdConnected = false, speedDisplay = null, rpm = null, coolantDisplay = null, accelG = null
        )
    }

    /**
     * Encodes a Bluetooth SIG 0x2A37 Heart Rate Measurement payload.
     * Bit 4 (RR-Interval present) is set ONLY when real measured RR intervals are supplied.
     */
    fun encodeHeartRateMeasurement(bpm: Int, rrIntervalsMs: List<Int> = emptyList()): ByteArray {
        val clampedBpm = bpm.coerceIn(0, 255)
        val validRr = rrIntervalsMs.filter { it in 250..2500 }.takeLast(MAX_RR_PER_PACKET)
        val flags = if (validRr.isNotEmpty()) 0x10 else 0x00
        val out = ByteArray(2 + validRr.size * 2)
        out[0] = flags.toByte()
        out[1] = (clampedBpm and 0xFF).toByte()
        var offset = 2
        for (ms in validRr) {
            val ticks1024 = ((ms * 1024.0) / 1000.0).roundToInt().coerceIn(1, 0xFFFF)
            out[offset] = (ticks1024 and 0xFF).toByte()
            out[offset + 1] = ((ticks1024 ushr 8) and 0xFF).toByte()
            offset += 2
        }
        return out
    }

    fun decodeTelemetry(bytes: ByteArray): RideTelemetryFrame? {
        if (bytes.size < TELEMETRY_FRAME_MIN_BYTES) return null
        val version = bytes[0].toInt() and 0xFF
        if (version != TELEMETRY_FRAME_VERSION) return null

        val flags = bytes[1].toInt() and 0xFF
        val rideState = bytes[2].toInt() and 0xFF
        if (rideState > STATE_MANUAL_PAUSED) return null
        val speedTenth = readUInt16LE(bytes, 3)
        val rpmRaw = readUInt16LE(bytes, 5)
        val redline = readUInt16LE(bytes, 7).coerceIn(3000, 20000)
        val shift = if (bytes.size >= TELEMETRY_FRAME_BYTES) readUInt16LE(bytes, 16) else DEFAULT_SHIFT_RPM
        val coolantTenth = readInt16LE(bytes, 9)
        val accelMilliG = readInt16LE(bytes, 11)
        val durationSec =
            (bytes[13].toInt() and 0xFF) or
                ((bytes[14].toInt() and 0xFF) shl 8) or
                ((bytes[15].toInt() and 0xFF) shl 16)

        return RideTelemetryFrame(
            obdConnected = (flags and FLAG_OBD_CONNECTED) != 0,
            imperial = (flags and FLAG_IMPERIAL) != 0,
            rideState = rideState,
            speedDisplay = if ((flags and FLAG_HAS_SPEED) != 0) speedTenth / 10f else null,
            rpm = if ((flags and FLAG_HAS_RPM) != 0) rpmRaw else null,
            redlineRpm = redline,
            shiftRpm = if (shift == 0) null else shift.coerceIn(1000, redline),
            coolantDisplay = if ((flags and FLAG_HAS_COOLANT) != 0) coolantTenth / 10f else null,
            accelG = if ((flags and FLAG_HAS_ACCEL) != 0) accelMilliG / 1000f else null,
            durationSec = durationSec
        )
    }

    fun encodeAction(actionCode: Byte, seq: Int): ByteArray =
        byteArrayOf(actionCode, (seq and 0xFF).toByte())

    private fun readUInt16LE(b: ByteArray, offset: Int): Int =
        (b[offset].toInt() and 0xFF) or ((b[offset + 1].toInt() and 0xFF) shl 8)

    private fun readInt16LE(b: ByteArray, offset: Int): Int {
        val raw = readUInt16LE(b, offset)
        return if (raw >= 0x8000) raw - 0x10000 else raw
    }
}
