package com.diceydev.obdbluetooth;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

public class RideShareSpecTest {
  @Test
  public void buildsExpectedFileProviderAuthorityAndSafeFilenames() {
    assertEquals(
      "com.diceydev.diceywheels.share.fileprovider",
      RideShareManager.INSTANCE.fileProviderAuthority("com.diceydev.diceywheels")
    );
    assertEquals(
      "nandi-hills-dawn-run",
      RideShareManager.INSTANCE.sanitizeFilename("Nandi Hills Dawn Run! 🏍️")
    );
    assertEquals(
      "dicey-wheels-ride",
      RideShareManager.INSTANCE.sanitizeFilename("   !!!   ")
    );
  }

  @Test
  public void validatesFacebookAppIdAndComputesPhotoSampleSize() {
    assertNull(RideShareManager.INSTANCE.normalizeFacebookAppId(null));
    assertNull(RideShareManager.INSTANCE.normalizeFacebookAppId(""));
    assertNull(RideShareManager.INSTANCE.normalizeFacebookAppId("com.diceydev.diceywheels"));
    assertEquals("123456789012345", RideShareManager.INSTANCE.normalizeFacebookAppId(" 123456789012345 "));

    assertEquals(1, RideShareCardRenderer.INSTANCE.computeInSampleSize(1080, 1920, 1920));
    assertEquals(2, RideShareCardRenderer.INSTANCE.computeInSampleSize(4000, 3000, 1200));
    assertEquals(1, RideShareCardRenderer.INSTANCE.computeInSampleSize(0, 0, 1920));
  }
}
