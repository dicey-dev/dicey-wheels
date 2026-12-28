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
}
