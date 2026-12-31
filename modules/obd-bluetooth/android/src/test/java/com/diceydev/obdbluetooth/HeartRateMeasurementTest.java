package com.diceydev.obdbluetooth;

import static org.junit.Assert.*;
import java.util.Arrays;
import org.junit.Test;

public class HeartRateMeasurementTest {
  private static HeartRateMeasurement decode(int... bytes) {
    byte[] value = new byte[bytes.length];
    for (int i = 0; i < bytes.length; i++) value[i] = (byte) bytes[i];
    return WatchHeartRateClientKt.decodeHeartRate(value);
  }

  @Test public void preservesEveryBeatAndIgnoresAnOddTail() {
    HeartRateMeasurement packet = decode(0x10, 124, 0x00, 0x02, 0x67, 0x02, 0xff);
    assertEquals(124, packet.getBpm());
    assertEquals(Arrays.asList(500, 601), packet.getRrIntervalsMs());
    assertEquals(Integer.valueOf(601), packet.getLatestRrMs());
  }

  @Test public void skipsWideBpmAndEnergyAndFiltersCorruptBeats() {
    HeartRateMeasurement packet = decode(0x19, 128, 0, 0x00, 0x02, 0, 0, 0xff, 0xff, 0, 3, 0, 12);
    assertEquals(128, packet.getBpm());
    assertEquals(Arrays.asList(750, 3000), packet.getRrIntervalsMs());
  }

  @Test public void requiresRrFlagAndACompletePair() {
    for (HeartRateMeasurement packet : Arrays.asList(decode(0, 100), decode(8, 120, 1, 2, 0, 3),
        decode(0x10, 100, 1), decode(0x18, 100, 1))) {
      assertTrue(packet.getRrIntervalsMs().isEmpty());
      assertNull(packet.getLatestRrMs());
    }
  }

  @Test public void rejectsBadOrTruncatedHeartRate() {
    assertNull(decode());
    assertNull(decode(1, 120));
    assertNull(decode(1, 70, 1));
    assertNull(decode(0, 0));
  }

  @Test public void encodesCompanionTelemetryFrameWithinTheDefaultMtu() {
    byte[] frame = WatchHeartRateClientKt.encodeRideTelemetryFrame(
      true, false, 1, 118.4, 6420, 9500, 88.5, -0.65, 882, 8500
    );
    assertEquals(18, frame.length);
    assertEquals(1, frame[0] & 0xFF);
    assertEquals(0x3D, frame[1] & 0xFF); // obd|speed|rpm|coolant|accel
    assertEquals(1, frame[2] & 0xFF);
    assertEquals(1184, (frame[3] & 0xFF) | ((frame[4] & 0xFF) << 8));
    assertEquals(6420, (frame[5] & 0xFF) | ((frame[6] & 0xFF) << 8));
    assertEquals(9500, (frame[7] & 0xFF) | ((frame[8] & 0xFF) << 8));
    assertEquals(885, (frame[9] & 0xFF) | ((frame[10] & 0xFF) << 8));
    short accel = (short) ((frame[11] & 0xFF) | ((frame[12] & 0xFF) << 8));
    assertEquals(-650, accel);
    int dur = (frame[13] & 0xFF) | ((frame[14] & 0xFF) << 8) | ((frame[15] & 0xFF) << 16);
    assertEquals(882, dur);
    assertEquals(8500, (frame[16] & 0xFF) | ((frame[17] & 0xFF) << 8));
  }

  @Test public void decodesCompanionWristActionPackets() {
    kotlin.Pair<String, Integer> start = WatchHeartRateClientKt.decodeWatchAction(new byte[]{1, 7});
    assertNotNull(start);
    assertEquals("start", start.getFirst());
    assertEquals(Integer.valueOf(7), start.getSecond());
    kotlin.Pair<String, Integer> star = WatchHeartRateClientKt.decodeWatchAction(new byte[]{4, 8});
    assertEquals("highlight", star.getFirst());
    assertNull(WatchHeartRateClientKt.decodeWatchAction(new byte[]{99, 1}));
  }

  @Test public void flagsMissingValuesInsteadOfSendingThemAsReadings() {
    byte[] frame = WatchHeartRateClientKt.encodeRideTelemetryFrame(
      false, true, 0, null, null, 9500, null, Double.NaN, 0, null
    );
    assertEquals(0x02, frame[1] & 0xFF); // imperial only
    assertEquals(0, (frame[16] & 0xFF) | ((frame[17] & 0xFF) << 8)); // shift light off
  }

  @Test public void clampsOutOfRangeTelemetry() {
    byte[] frame = WatchHeartRateClientKt.encodeRideTelemetryFrame(
      true, false, 1, 1e12, 99_999, 500, -1e12, 1e12, Integer.MAX_VALUE, 20_000
    );
    assertEquals(65535, (frame[3] & 0xFF) | ((frame[4] & 0xFF) << 8));
    assertEquals(65535, (frame[5] & 0xFF) | ((frame[6] & 0xFF) << 8));
    assertEquals(3000, (frame[7] & 0xFF) | ((frame[8] & 0xFF) << 8));
    assertEquals(-32768, (short) ((frame[9] & 0xFF) | ((frame[10] & 0xFF) << 8)));
    assertEquals(32767, (short) ((frame[11] & 0xFF) | ((frame[12] & 0xFF) << 8)));
    assertEquals(0xFFFFFF, (frame[13] & 0xFF) | ((frame[14] & 0xFF) << 8) | ((frame[15] & 0xFF) << 16));
    assertEquals(3000, (frame[16] & 0xFF) | ((frame[17] & 0xFF) << 8)); // never above redline
  }

  @Test public void decodesEveryWristActionAndToleratesAMissingSequence() {
    String[] names = {"start", "pause_resume", "stay_paused", "highlight", "stop"};
    for (int i = 0; i < names.length; i++) {
      assertEquals(names[i], WatchHeartRateClientKt.decodeWatchAction(new byte[]{(byte) (i + 1), 0}).getFirst());
    }
    assertEquals(Integer.valueOf(255), WatchHeartRateClientKt.decodeWatchAction(new byte[]{1, -1}).getSecond());
    assertEquals(Integer.valueOf(-1), WatchHeartRateClientKt.decodeWatchAction(new byte[]{1}).getSecond());
    assertNull(WatchHeartRateClientKt.decodeWatchAction(new byte[0]));
    assertNull(WatchHeartRateClientKt.decodeWatchAction(new byte[]{0, 1}));
  }

  @Test public void ignoresAnOffWristPacket() {
    assertNull(decode(0x04, 0));
    assertNull(decode(0x06, 25));
  }
}
