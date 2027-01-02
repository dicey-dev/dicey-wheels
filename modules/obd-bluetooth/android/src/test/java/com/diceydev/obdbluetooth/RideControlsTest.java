package com.diceydev.obdbluetooth;

import static org.junit.Assert.*;

import java.util.HashMap;
import java.util.Map;
import org.junit.Test;

public class RideControlsTest {
  @Test public void mirrorsControlsOnlyWithoutTheWatchApp() {
    assertTrue(RideRecordingServiceKt.shouldMirrorToWatch(true, false));
    assertFalse(RideRecordingServiceKt.shouldMirrorToWatch(true, true));
    assertFalse(RideRecordingServiceKt.shouldMirrorToWatch(false, false));
    assertFalse(RideRecordingServiceKt.shouldMirrorToWatch(false, true));
  }

  private static HudState hud(boolean hadBike, Object... pairs) {
    Map<String, Object> data = new HashMap<>();
    data.put("speedText", "148");
    data.put("recording", true);
    data.put("connected", true);
    data.put("redlineRpm", 10000.0);
    data.put("shiftLightRpm", 8500.0);
    for (int i = 0; i < pairs.length; i += 2) data.put((String) pairs[i], pairs[i + 1]);
    return HudState.Companion.from(data, hadBike);
  }

  @Test public void hudTurnsCrimsonOnlyAtAnEnabledShiftPoint() {
    assertFalse(hud(true, "rpm", 8499.0).getShifting());
    assertTrue(hud(true, "rpm", 8500.0).getShifting());
    assertEquals(0.85f, hud(true, "rpm", 8500.0).getRpmFraction(), 1e-4);
    assertFalse(hud(true, "rpm", 9900.0, "shiftLightRpm", 0.0).getShifting());
    assertFalse(hud(true, "rpm", null, "shiftLightRpm", null).getShifting());
    assertEquals(1f, hud(true, "rpm", 12000.0).getRpmFraction(), 0);
  }

  @Test public void hudLightFollowsTheRide() {
    assertEquals(HudState.Light.RECORDING, hud(true).getLight());
    assertEquals(HudState.Light.IDLE, hud(true, "autoPaused", true).getLight());
    assertEquals(HudState.Light.IDLE, hud(true, "manualPaused", true).getLight());
    assertFalse(hud(true, "manualPaused", true).getCanHighlight());
    assertEquals(HudState.Light.ALERT, hud(true, "connected", false).getLight());
    assertEquals(HudState.Light.RECORDING, hud(false, "connected", false).getLight());
    assertEquals(HudState.Light.ALERT, hud(false, "alert", true).getLight());
  }
}
