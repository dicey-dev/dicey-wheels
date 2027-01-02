package com.diceydev.obdbluetooth;

import static org.junit.Assert.*;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.EnumSet;
import java.util.List;
import org.junit.Test;

public class WatchLinkTest {
  private final List<SetupStep> begun = new ArrayList<>();

  private WatchSetup setup(EnumSet<SetupStep> offered) {
    return new WatchSetup(step -> {
      begun.add(step);
      return offered.contains(step) || step == SetupStep.READY;
    });
  }

  @Test public void companionSetupRunsOneStepAtATime() {
    WatchSetup setup = setup(EnumSet.allOf(SetupStep.class));
    SetupStep[] order = {SetupStep.DISCOVER, SetupStep.HEART_RATE, SetupStep.ACTIONS, SetupStep.BATTERY,
      SetupStep.BATTERY_UPDATES};
    for (int i = 0; i < order.length; i++) {
      assertEquals(order[i], setup.getStep());
      assertEquals(i, begun.size());
      assertFalse(setup.getReady());
      setup.finished(order[i]);
    }
    assertTrue(setup.getReady());
    assertEquals(Arrays.asList(SetupStep.HEART_RATE, SetupStep.ACTIONS, SetupStep.BATTERY,
      SetupStep.BATTERY_UPDATES, SetupStep.READY), begun);
  }

  @Test public void plainHeartRateStrapSkipsWhatItLacks() {
    WatchSetup withBattery = setup(EnumSet.of(SetupStep.HEART_RATE, SetupStep.BATTERY));
    withBattery.finished(SetupStep.DISCOVER);
    withBattery.finished(SetupStep.HEART_RATE);
    assertEquals(SetupStep.BATTERY, withBattery.getStep());
    withBattery.finished(SetupStep.BATTERY);
    assertTrue(withBattery.getReady());

    WatchSetup bare = setup(EnumSet.of(SetupStep.HEART_RATE));
    bare.finished(SetupStep.DISCOVER);
    bare.finished(SetupStep.HEART_RATE);
    assertTrue(bare.getReady());
  }

  @Test public void lateOrRepeatedCallbacksDoNotAdvanceSetup() {
    WatchSetup setup = setup(EnumSet.allOf(SetupStep.class));
    setup.finished(SetupStep.DISCOVER);
    setup.finished(SetupStep.DISCOVER);
    setup.finished(SetupStep.BATTERY);
    assertEquals(SetupStep.HEART_RATE, setup.getStep());
    setup.restart();
    setup.finished(SetupStep.HEART_RATE);
    assertEquals(SetupStep.DISCOVER, setup.getStep());
  }

  private final List<Integer> written = new ArrayList<>();
  private boolean accept = true;
  private final LatestFrameWriter writer = new LatestFrameWriter(frame -> {
    written.add((int) frame[0]);
    return accept;
  });

  @Test public void keepsOnlyTheNewestFrameWhileAWriteIsOutstanding() {
    for (int i = 1; i <= 4; i++) writer.offer(new byte[]{(byte) i}, i);
    assertEquals(Arrays.asList(1), written);
    writer.onWritten(10);
    writer.onWritten(20);
    assertEquals(Arrays.asList(1, 4), written);
  }

  @Test public void recoversFromRefusedWritesLostCallbacksAndDisconnects() {
    accept = false;
    writer.offer(new byte[]{1}, 0);
    accept = true;
    writer.offer(new byte[]{2}, 1);
    writer.offer(new byte[]{3}, 1_000);
    writer.offer(new byte[]{4}, 2_001);
    assertEquals(Arrays.asList(1, 2, 4), written);
    writer.offer(new byte[]{5}, 2_002);
    writer.reset();
    writer.onWritten(2_003);
    assertEquals(Arrays.asList(1, 2, 4), written);
  }

  @Test public void namesDevicesThatAdvertiseNoName() {
    assertEquals("Dicey Watch", WatchHeartRateClientKt.watchDisplayName(null, null, true));
    assertEquals("Dicey Watch", WatchHeartRateClientKt.watchDisplayName("", " ", true));
    assertEquals("Galaxy Watch7 (A1B2)", WatchHeartRateClientKt.watchDisplayName(null, "Galaxy Watch7 (A1B2)", true));
    assertEquals("Polar H10", WatchHeartRateClientKt.watchDisplayName("Polar H10", null, false));
    assertEquals("Heart rate sensor", WatchHeartRateClientKt.watchDisplayName(null, null, false));
  }
}
