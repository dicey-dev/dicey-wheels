package com.diceydev.diceywheels.watch

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class HeartTrackerTest {
    private val heart = HeartTracker()
    private fun beat(ms: Long, confidence: Float = 1f) = heart.onBeat(ms * 1_000_000L, confidence, ms)

    @Test
    fun losingContactClearsTheReadingAtOnce() {
        for ((value, accuracy) in listOf(72f to -1, 72f to 0, 0f to 3, -1f to 3, null to 3, Float.NaN to 3, 250f to 3)) {
            assertTrue(heart.onHeartRate(72f, 3, 0))
            assertEquals(72, heart.bpm)
            assertFalse(heart.onHeartRate(value, accuracy, 100))
            assertNull("$value/$accuracy", heart.bpm)
        }
        heart.onHeartRate(72f, 1, 0)
        heart.onAccuracy(-1)
        assertNull(heart.bpm)
    }

    @Test
    fun aSilentSensorExpires() {
        heart.onHeartRate(72f, 3, 0)
        assertFalse(heart.expire(HeartTracker.FRESH_MS))
        assertEquals(72, heart.bpm)
        assertTrue(heart.expire(HeartTracker.FRESH_MS + 1))
        assertNull(heart.bpm)
    }

    @Test
    fun rrIsNeverInventedFromBpm() {
        repeat(5) { heart.onHeartRate(60f, 3, it * 1000L) }
        assertNull(heart.latestRrMs)
        assertTrue(heart.drainRr().isEmpty())
    }

    @Test
    fun rrIsTheMeasuredGapAndIsSentOnce() {
        beat(1_000); beat(1_810); beat(2_600)
        assertEquals(790, heart.latestRrMs)
        assertEquals(listOf(810, 790), heart.drainRr())
        assertTrue(heart.drainRr().isEmpty())
    }

    @Test
    fun doubtfulBeatsAndLostContactBreakTheChain() {
        beat(1_000); beat(1_800, confidence = 0.2f); beat(2_600)
        assertTrue("1600 ms would be two beats reported as one", heart.drainRr().isEmpty())
        beat(3_400)
        assertEquals(listOf(800), heart.drainRr())
        heart.clear()
        beat(4_200)
        assertTrue(heart.drainRr().isEmpty())
    }

    @Test
    fun implausibleGapsAreDropped() {
        beat(1_000); beat(1_100); beat(5_000)
        assertTrue(heart.drainRr().isEmpty())
    }

    @Test
    fun pendingIntervalsStayWithinOnePacket() {
        for (i in 1L..20L) beat(i * 800)
        val payload = BleProtocol.encodeHeartRateMeasurement(75, heart.drainRr())
        assertEquals(BleProtocol.MAX_ATT_PAYLOAD_BYTES, payload.size)
    }
}
