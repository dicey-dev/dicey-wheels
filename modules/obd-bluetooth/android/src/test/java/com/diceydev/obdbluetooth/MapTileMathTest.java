package com.diceydev.obdbluetooth;

import static org.junit.Assert.*;

import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.junit.Test;

public class MapTileMathTest {
  private static final MapTileMath MATH = MapTileMath.INSTANCE;
  private static final GeoBounds NANDI = new GeoBounds(13.20, 13.40, 77.60, 77.75);

  @Test public void findsPublishedTileNumbers() {
    // Worked example from the OpenStreetMap wiki (Slippy map tilenames): Tokyo at zoom 18.
    assertEquals(232798, MATH.tileX(139.7006793, 18));
    assertEquals(103246, MATH.tileY(35.6590699, 18));
    assertEquals(0, MATH.tileX(-180, 8));
    assertEquals(255, MATH.tileX(180, 8));
    assertEquals(0, MATH.tileY(90, 8));
    assertEquals(255, MATH.tileY(-90, 8));
  }

  @Test public void projectsWorldCornersAndRoundTripsLatitude() {
    assertEquals(0.5, MATH.worldX(0), 1e-12);
    assertEquals(0.5, MATH.worldY(0), 1e-12);
    assertEquals(0.0, MATH.worldY(85.05112878), 1e-9);
    assertEquals(1.0, MATH.worldY(-85.05112878), 1e-9);
    for (double lat = -80; lat <= 80; lat += 7.3) assertEquals(lat, MATH.latitudeAt(MATH.worldY(lat)), 1e-9);
  }

  @Test public void fitsTheWholeBoxCentredInTheTarget() {
    MapViewport view = MATH.fit(NANDI, 100, 300, 980, 900);
    double left = view.x(77.60), right = view.x(77.75), top = view.y(13.40), bottom = view.y(13.20);
    assertEquals(540, (left + right) / 2, 1e-4);
    assertEquals(600, (top + bottom) / 2, 1e-4);
    assertTrue(left >= 100 - 1e-4 && right <= 980 + 1e-4);
    assertEquals(300, top, 1e-4);
    assertEquals(900, bottom, 1e-4);
  }

  @Test public void pointsLandOnTheSamePixelOfTheirTile() {
    MapViewport view = MATH.fit(NANDI, 100, 300, 980, 900);
    TilePlan plan = MATH.plan(view, 0, 0, 1080, 1350);
    double lat = 13.3702, lon = 77.6835;
    int n = 1 << plan.getZoom();
    int x = MATH.tileX(lon, plan.getZoom()), y = MATH.tileY(lat, plan.getZoom());
    double insideX = MATH.worldX(lon) * n - x, insideY = MATH.worldY(lat) * n - y;
    int l = view.tileLeft(x, plan.getZoom()), r = view.tileLeft(x + 1, plan.getZoom());
    int t = view.tileTop(y, plan.getZoom()), b = view.tileTop(y + 1, plan.getZoom());
    assertEquals(l + insideX * (r - l), view.x(lon), 1.0);
    assertEquals(t + insideY * (b - t), view.y(lat), 1.0);
  }

  @Test public void plansCoverTheAreaWithinTheCapAtEveryRideSize() {
    for (double span = 0.0005; span < 3; span *= 1.13) {
      MapViewport view = MATH.fit(new GeoBounds(13, 13 + span, 77, 77 + span), 150, 350, 930, 800);
      for (double[] area : new double[][] {{1080, 1350}, {1200, 675}, {452, 330}}) {
        TilePlan plan = MATH.plan(view, 0, 0, area[0], area[1]);
        if (plan == null) {
          assertTrue("span " + span, span > 1);
          continue;
        }
        assertTrue(plan.getZoom() >= 8 && plan.getZoom() <= 16);
        assertTrue("count " + plan.getCount(), plan.getCount() <= 16);
        assertTrue(view.tileLeft(plan.getXMin(), plan.getZoom()) <= 0);
        assertTrue(view.tileLeft(plan.getXMax() + 1, plan.getZoom()) >= area[0]);
        assertTrue(view.tileTop(plan.getYMin(), plan.getZoom()) <= 0);
        assertTrue(view.tileTop(plan.getYMax() + 1, plan.getZoom()) >= area[1]);
      }
    }
  }

  @Test public void handlesAStandstillAndGivesUpOnAContinent() {
    MapViewport still = MATH.fit(new GeoBounds(13, 13, 77, 77), 0, 0, 1000, 1000);
    assertEquals(500, still.x(77), 1e-3);
    assertEquals(16, MATH.plan(still, 0, 0, 1000, 1000).getZoom());
    MapViewport huge = MATH.fit(new GeoBounds(8, 35, 68, 97), 0, 0, 1000, 1000);
    assertNull(MATH.plan(huge, 0, 0, 1000, 1000));
  }

  @Test public void keepsRidesAcrossTheAntimeridianInOnePiece() {
    double[] lons = MATH.unwrapLongitudes(new double[] {179.9, -179.9});
    assertArrayEquals(new double[] {179.9, 180.1}, lons, 1e-9);
    TilePlan plan = new TilePlan(8, 255, 256, 100, 100);
    assertEquals(255, plan.wrappedX(255));
    assertEquals(0, plan.wrappedX(256));
    double[] local = {77.1, 77.2};
    assertSame(local, MATH.unwrapLongitudes(local));
  }

  @Test public void downloadsTilesButRejectsKeyPlaceholdersAndErrors() throws Exception {
    assertArrayEquals("tile".getBytes(StandardCharsets.UTF_8), serve("200 OK", "\"abc\""));
    assertNull(serve("200 OK", "\"wm-da89c20e77c1-dark\""));
    assertNull(serve("200 OK", "W/\"wm-da89c20e77c1-dark\""));
    assertNull(serve("404 Not Found", "\"abc\""));
  }

  private static byte[] serve(String status, String etag) throws Exception {
    try (ServerSocket server = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) {
      Thread reply = new Thread(() -> {
        try (Socket socket = server.accept()) {
          socket.getInputStream().read(new byte[2048]);
          OutputStream out = socket.getOutputStream();
          out.write(("HTTP/1.1 " + status + "\r\nETag: " + etag
            + "\r\nContent-Length: 4\r\nConnection: close\r\n\r\ntile").getBytes(StandardCharsets.UTF_8));
          out.flush();
        } catch (Exception ignored) { }
      });
      reply.start();
      byte[] body = MapTileFetcherKt.downloadTile(new URL("http://127.0.0.1:" + server.getLocalPort() + "/t.png"));
      reply.join(3000);
      return body;
    }
  }
}
