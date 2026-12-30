package com.diceydev.obdbluetooth;

import org.junit.Test;

import static org.junit.Assert.assertEquals;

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
  public void computesPhotoSampleSize() {
    assertEquals(1, RideShareCardRenderer.INSTANCE.computeInSampleSize(1080, 1920, 1920));
    assertEquals(2, RideShareCardRenderer.INSTANCE.computeInSampleSize(4000, 3000, 1200));
    assertEquals(1, RideShareCardRenderer.INSTANCE.computeInSampleSize(0, 0, 1920));
  }
}
