package com.diceydev.diceywheels.watch

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BleProtocolTest {
    @Test
    fun encodesHeartRateWithoutFabricatedRrIntervals() {
        val bytes = BleProtocol.encodeHeartRateMeasurement(142, emptyList())
        assertEquals(2, bytes.size)
        assertEquals(0x00, bytes[0].toInt() and 0xFF)
        assertEquals(142, bytes[1].toInt() and 0xFF)
    }

    @Test
    fun encodesHeartRateWithMeasuredRrIntervalsIn1024HzUnits() {
        val bytes = BleProtocol.encodeHeartRateMeasurement(120, listOf(500, 512))
        assertEquals(6, bytes.size)
        assertEquals(0x10, bytes[0].toInt() and 0xFF)
        assertEquals(120, bytes[1].toInt() and 0xFF)
        val rr0 = (bytes[2].toInt() and 0xFF) or ((bytes[3].toInt() and 0xFF) shl 8)
        val rr1 = (bytes[4].toInt() and 0xFF) or ((bytes[5].toInt() and 0xFF) shl 8)
        assertEquals(512, rr0) // 500ms * 1024 / 1000 = 512
        assertEquals(524, rr1) // 512ms * 1024 / 1000 = 524.288 -> 524
    }

    @Test
    fun decodesCompact16ByteTelemetryFrame() {
        val flags = BleProtocol.FLAG_OBD_CONNECTED or
            BleProtocol.FLAG_HAS_SPEED or
            BleProtocol.FLAG_HAS_RPM or
            BleProtocol.FLAG_HAS_COOLANT or
            BleProtocol.FLAG_HAS_ACCEL
        val frame = ByteArray(16)
        frame[0] = 1
        frame[1] = flags.toByte()
        frame[2] = BleProtocol.STATE_RECORDING.toByte()
        // speed = 118.4 km/h -> 1184 (0x04A0)
        frame[3] = 0xA0.toByte()
        frame[4] = 0x04
        // rpm = 6420 (0x1914)
        frame[5] = 0x14
        frame[6] = 0x19
        // redline = 9500 (0x251C)
        frame[7] = 0x1C
        frame[8] = 0x25
        // coolant = 88.5 C -> 885 (0x0375)
        frame[9] = 0x75
        frame[10] = 0x03
        // accel = -0.650 G -> -650 (0xFD76)
        frame[11] = 0x76
        frame[12] = 0xFD.toByte()
        // duration = 882s (14:42 = 0x000372)
        frame[13] = 0x72
        frame[14] = 0x03
        frame[15] = 0x00

        val decoded = BleProtocol.decodeTelemetry(frame)
        assertNotNull(decoded)
        assertTrue(decoded!!.obdConnected)
        assertFalse(decoded.imperial)
        assertEquals(BleProtocol.STATE_RECORDING, decoded.rideState)
        assertEquals(118.4f, decoded.speedDisplay!!, 0.01f)
        assertEquals(6420, decoded.rpm)
        assertEquals(9500, decoded.redlineRpm)
        assertEquals(88.5f, decoded.coolantDisplay!!, 0.01f)
        assertEquals(-0.65f, decoded.accelG!!, 0.001f)
        assertEquals(882, decoded.durationSec)
    }

    @Test
    fun rejectsMalformedOrUnknownVersionFrames() {
        assertNull(BleProtocol.decodeTelemetry(ByteArray(8)))
        val badVer = ByteArray(16).apply { this[0] = 9 }
        assertNull(BleProtocol.decodeTelemetry(badVer))
    }

    private fun frame(size: Int, vararg values: Pair<Int, Int>) = ByteArray(size).apply {
        this[0] = 1
        for ((index, value) in values) this[index] = value.toByte()
    }

    @Test
    fun readsTheRidersShiftLight() {
        // rpm 8500 (0x2134), redline 9500 (0x251C)
        val rpm = arrayOf(1 to BleProtocol.FLAG_HAS_RPM, 5 to 0x34, 6 to 0x21, 7 to 0x1C, 8 to 0x25)
        // Older 16-byte frames fall back to 8,500.
        val short = BleProtocol.decodeTelemetry(frame(16, *rpm))!!
        assertEquals(8500, short.shiftRpm)
        assertTrue(short.shiftLight)
        // 9000 (0x2328)
        val later = BleProtocol.decodeTelemetry(frame(18, *rpm, 16 to 0x28, 17 to 0x23))!!
        assertEquals(9000, later.shiftRpm)
        assertFalse(later.shiftLight)
        val off = BleProtocol.decodeTelemetry(frame(18, *rpm))!!
        assertNull(off.shiftRpm)
        assertFalse(off.shiftLight)
    }

    @Test
    fun missingReadingsStayMissing() {
        val decoded = BleProtocol.decodeTelemetry(frame(18))!!
        assertNull(decoded.speedDisplay)
        assertNull(decoded.rpm)
        assertNull(decoded.coolantDisplay)
        assertNull(decoded.accelG)
        assertFalse(decoded.shiftLight)
    }

    @Test
    fun staleFramesKeepTheRideButNotTheReadings() {
        val live = BleProtocol.RideTelemetryFrame(
            obdConnected = true, rideState = BleProtocol.STATE_RECORDING, speedDisplay = 90f, rpm = 5000,
            coolantDisplay = 88f, accelG = 0.2f, durationSec = 60
        )
        assertEquals(
            BleProtocol.RideTelemetryFrame(rideState = BleProtocol.STATE_RECORDING, durationSec = 60),
            live.withoutReadings()
        )
    }

    @Test
    fun rejectsUnknownRideStates() {
        assertNull(BleProtocol.decodeTelemetry(frame(18, 2 to 4)))
    }

    @Test
    fun actionsCarryAWrappingSequence() {
        assertEquals(listOf<Byte>(5, 0), BleProtocol.encodeAction(BleProtocol.ACTION_STOP, 256).toList())
        assertEquals(listOf<Byte>(1, -1), BleProtocol.encodeAction(BleProtocol.ACTION_START, 255).toList())
    }

    @Test
    fun everyPayloadFitsTheDefaultMtu() {
        assertTrue(BleProtocol.TELEMETRY_FRAME_BYTES <= BleProtocol.MAX_ATT_PAYLOAD_BYTES)
        val packed = BleProtocol.encodeHeartRateMeasurement(180, List(20) { 300 + it })
        assertEquals(BleProtocol.MAX_ATT_PAYLOAD_BYTES, packed.size)
        // The newest intervals are the ones kept: 319 ms -> 327 ticks.
        assertEquals(327, (packed[18].toInt() and 0xFF) or ((packed[19].toInt() and 0xFF) shl 8))
    }
}
