package com.diceydev.obdbluetooth;

import org.junit.Test;

import static org.junit.Assert.*;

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

  @Test
  public void parsesMapAndProfileFields() {
    ShareCardSpec spec = ShareCardSpec.Companion.parse("{\"format\":\"wide_16_9\",\"style\":\"obsidian\","
      + "\"routePoints\":[{\"x\":0.1,\"y\":0.2,\"color\":\"#EF4444\",\"segment\":2,\"highlight\":true,"
      + "\"lat\":13.37,\"lon\":77.68},{\"x\":1,\"y\":1,\"color\":\"#8034D399\",\"lat\":13.38,\"lon\":77.69}],"
      + "\"mapBounds\":{\"minLat\":13.3,\"maxLat\":13.4,\"minLon\":77.6,\"maxLon\":77.7},"
      + "\"profileBars\":[{\"norm\":0.4,\"color\":\"#F59E0B\"},{\"norm\":7}],\"profileLabel\":\"PACE PROFILE\"}");
    assertTrue(spec.isWide());
    assertEquals(1200, spec.getWidth());
    assertTrue(spec.getHasGeoRoute());
    RoutePoint first = spec.getRoutePoints().get(0);
    assertEquals(13.37, first.getLat(), 0);
    assertEquals(77.68, first.getLon(), 0);
    assertEquals(0xFFEF4444, first.getColor());
    assertEquals(2, first.getSegment());
    assertTrue(first.getHighlight());
    assertEquals(0x8034D399, spec.getRoutePoints().get(1).getColor());
    assertEquals(new GeoBounds(13.3, 13.4, 77.6, 77.7), spec.getMapBounds());
    assertEquals(2, spec.getProfileBars().size());
    assertEquals(0.4f, spec.getProfileBars().get(0).getNorm(), 0);
    assertEquals(1f, spec.getProfileBars().get(1).getNorm(), 0);
    assertEquals(0xFF34D399, spec.getProfileBars().get(1).getColor());
    assertEquals("PACE PROFILE", spec.getProfileLabel());
  }

  @Test
  public void stillReadsCardsWithoutMapFields() {
    ShareCardSpec spec = ShareCardSpec.Companion.parse("{\"format\":\"story_9_16\",\"style\":\"photo\","
      + "\"width\":1080,\"height\":1920,\"title\":\"Dawn\",\"backgroundPhotoUri\":null,\"routeAspect\":1,"
      + "\"routePoints\":[{\"x\":0,\"y\":0,\"color\":\"#38BDF8\"},{\"x\":1,\"y\":1,\"color\":\"#38BDF8\"}],"
      + "\"stats\":[{\"key\":\"d\",\"label\":\"TIME\",\"value\":\"1h\"}],\"secondaryPills\":[]}");
    assertFalse(spec.getHasGeoRoute());
    assertEquals(2, spec.getRoutePoints().size());
    assertNull(spec.getRoutePoints().get(0).getLat());
    assertNull(spec.getMapBounds());
    assertNull(spec.getPhotoUri());
    assertNull(spec.getProfileLabel());
    assertTrue(spec.getProfileBars().isEmpty());
    assertEquals(new CardStat("TIME", "1h", "", null), spec.getStats().get(0));

    ShareCardSpec empty = ShareCardSpec.Companion.parse("{}");
    assertEquals("obsidian", empty.getStyle());
    assertEquals(1920, empty.getHeight());
    assertTrue(empty.getRoutePoints().isEmpty());
  }

  @Test
  public void ignoresUnusableCoordinatesAndExtraBars() {
    StringBuilder bars = new StringBuilder();
    for (int i = 0; i < 60; i++) bars.append(i == 0 ? "" : ",").append("{\"norm\":0.5,\"color\":\"nope\"}");
    ShareCardSpec spec = ShareCardSpec.Companion.parse("{\"routePoints\":[{\"lat\":13.3,\"lon\":77.6},"
      + "{\"lat\":null,\"lon\":77.6},{\"lat\":95,\"lon\":77.6},{\"lat\":13.3}],"
      + "\"mapBounds\":{\"minLat\":13.4,\"maxLat\":13.3,\"minLon\":77.6,\"maxLon\":77.7},"
      + "\"profileBars\":[" + bars + "]}");
    assertFalse(spec.getHasGeoRoute());
    for (int i = 1; i < 4; i++) {
      assertNull(spec.getRoutePoints().get(i).getLat());
      assertNull(spec.getRoutePoints().get(i).getLon());
    }
    assertNull(spec.getMapBounds());
    assertEquals(48, spec.getProfileBars().size());
    assertEquals(0xFF34D399, spec.getProfileBars().get(0).getColor());
  }
}
