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
}
