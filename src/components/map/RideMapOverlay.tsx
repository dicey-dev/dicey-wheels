import React, { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import { HeatmapMetric, PeakEvent, TelemetrySample, UnitSystem } from '@/types';
import { colors, radii, spacing } from '@/theme/colors';
import { buildMapPoints, getMetricLegend } from './heatmapUtils';
import { convertSpeed, speedUnitLabel } from '@/config/bikeProfile';

export interface RideMapPin {
  id: string;
  lat: number;
  lng: number;
  label: string;
  sublabel?: string;
  color: string;
}

export interface RideMapOverlayProps {
  samples: TelemetrySample[];
  metric?: HeatmapMetric;
  units?: UnitSystem;
  activeSampleIndex?: number | null;
  followLatest?: boolean;
  height?: number;
  topSpeedEvent?: PeakEvent | null;
  maxAccelEvent?: PeakEvent | null;
  maxDecelEvent?: PeakEvent | null;
  showLegend?: boolean;
  onSelectSampleIndex?: (index: number) => void;
}

const MAP_HTML = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; user-select: none; -webkit-user-select: none; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: #0B0D10; touch-action: none; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  canvas { display: block; width: 100%; height: 100%; }
  .hud-btn {
    position: absolute; right: 10px; top: 10px;
    background: rgba(18, 22, 28, 0.88); color: #F3F4F6;
    border: 1px solid #2A3444; border-radius: 10px;
    padding: 6px 10px; font-size: 11px; font-weight: 700;
    letter-spacing: 0.4px; cursor: pointer;
  }
  .hud-btn:active { background: #E87A24; color: #0B0D10; }
  .attr {
    position: absolute; left: 8px; bottom: 4px;
    font-size: 9px; color: rgba(156,163,175,0.65); pointer-events: none;
  }
</style>
</head>
<body>
<canvas id="map"></canvas>
<button id="fitBtn" class="hud-btn">FIT</button>
<div class="attr">© OpenStreetMap contributors</div>
<script>
(function() {
  const canvas = document.getElementById('map');
  const ctx = canvas.getContext('2d');
  const fitBtn = document.getElementById('fitBtn');

  let dpr = Math.min(window.devicePixelRatio || 1, 2);
  let width = window.innerWidth;
  let height = window.innerHeight;

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.max(1, Math.floor(width * dpr));
    canvas.height = Math.max(1, Math.floor(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    render();
  }
  window.addEventListener('resize', resize);

  // Web Mercator projection helpers
  const TILE_SIZE = 256;
  function lngToX(lng, z) { return ((lng + 180) / 360) * TILE_SIZE * Math.pow(2, z); }
  function latToY(lat, z) {
    const rad = Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI / 180;
    return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * TILE_SIZE * Math.pow(2, z);
  }
  function xToLng(x, z) { return (x / (TILE_SIZE * Math.pow(2, z))) * 360 - 180; }
  function yToLat(y, z) {
    const n = Math.PI - (2 * Math.PI * y) / (TILE_SIZE * Math.pow(2, z));
    return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  }

  let state = {
    points: [],
    pins: [],
    activeIdx: null,
    activeMarker: null,
    followLatest: false,
    centerLat: 13.3702,
    centerLng: 77.6835,
    zoom: 13,
    hasFitted: false,
    userPanned: false
  };

  // Tile cache with CartoDB Dark Matter + offline fallback
  const tileCache = new Map();
  const MAX_TILES = 160;
  function getTile(z, x, y) {
    const n = Math.pow(2, z);
    const wrappedX = ((x % n) + n) % n;
    if (y < 0 || y >= n) return null;
    const key = z + '/' + wrappedX + '/' + y;
    const existing = tileCache.get(key);
    if (existing) return existing;
    if (tileCache.size > MAX_TILES) {
      const firstKey = tileCache.keys().next().value;
      tileCache.delete(firstKey);
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const entry = { img, loaded: false, failed: false };
    tileCache.set(key, entry);
    img.onload = () => { entry.loaded = true; render(); };
    img.onerror = () => { entry.failed = true; };
    img.src = 'https://tile.openstreetmap.org/' + z + '/' + wrappedX + '/' + y + '.png';
    return entry;
  }

  function worldToScreen(lat, lng) {
    const cx = lngToX(state.centerLng, state.zoom);
    const cy = latToY(state.centerLat, state.zoom);
    return {
      x: width / 2 + (lngToX(lng, state.zoom) - cx),
      y: height / 2 + (latToY(lat, state.zoom) - cy)
    };
  }

  function fitBounds(force) {
    if (!state.points.length) return;
    if (!force && state.hasFitted) return;
    let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
    for (const p of state.points) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    }
    state.centerLat = (minLat + maxLat) / 2;
    state.centerLng = (minLng + maxLng) / 2;
    const padX = Math.max(46, width * 0.16);
    const padTop = Math.max(72, height * 0.24);
    const padBottom = Math.max(42, height * 0.16);
    const spanW = Math.max(1, width - padX * 2);
    const spanH = Math.max(1, height - padTop - padBottom);
    let bestZ = 15;
    for (let z = 17; z >= 3; z -= 0.25) {
      const dx = Math.abs(lngToX(maxLng, z) - lngToX(minLng, z));
      const dy = Math.abs(latToY(minLat, z) - latToY(maxLat, z));
      if (dx <= spanW && dy <= spanH) {
        bestZ = z;
        break;
      }
    }
    state.zoom = Math.max(4, Math.min(16.5, bestZ));
    // Offset vertical center slightly downward so top legend/pins have breathing room
    const centerY = (latToY(minLat, state.zoom) + latToY(maxLat, state.zoom)) / 2 - (padTop - padBottom) / 2;
    state.centerLat = Math.max(-85, Math.min(85, yToLat(centerY, state.zoom)));
    state.hasFitted = true;
    state.userPanned = false;
    render();
  }

  function drawDarkGrid() {
    ctx.fillStyle = '#0B0D10';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = 'rgba(38, 47, 61, 0.45)';
    ctx.lineWidth = 1;
    const step = 40;
    for (let x = 0; x < width; x += step) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
    }
    for (let y = 0; y < height; y += step) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
    }
  }

  function drawTiles() {
    const zInt = Math.max(2, Math.min(18, Math.round(state.zoom)));
    const scale = Math.pow(2, state.zoom - zInt);
    const tilePx = TILE_SIZE * scale;
    const cx = lngToX(state.centerLng, zInt) * scale;
    const cy = latToY(state.centerLat, zInt) * scale;
    const left = cx - width / 2;
    const top = cy - height / 2;
    const startX = Math.floor(left / tilePx);
    const endX = Math.floor((left + width) / tilePx);
    const startY = Math.floor(top / tilePx);
    const endY = Math.floor((top + height) / tilePx);
    ctx.save();
    ctx.filter = 'invert(100%) hue-rotate(180deg) brightness(86%) contrast(94%) saturate(60%)';
    for (let tx = startX; tx <= endX; tx++) {
      for (let ty = startY; ty <= endY; ty++) {
        const entry = getTile(zInt, tx, ty);
        if (entry && entry.loaded) {
          const sx = tx * tilePx - left;
          const sy = ty * tilePx - top;
          ctx.drawImage(entry.img, sx, sy, tilePx + 0.5, tilePx + 0.5);
        }
      }
    }
    ctx.restore();
  }

  function drawRoute() {
    const pts = state.points;
    if (!pts.length) {
      ctx.fillStyle = 'rgba(156, 163, 175, 0.85)';
      ctx.font = '600 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Waiting for GPS lock or start a ride...', width / 2, height / 2);
      return;
    }

    const screenPts = pts.map(p => ({ ...p, ...worldToScreen(p.lat, p.lng) }));

    // Dark outer casing for road contrast
    if (screenPts.length > 1) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(11, 13, 16, 0.85)';
      ctx.lineWidth = 8.5;
      ctx.beginPath();
      ctx.moveTo(screenPts[0].x, screenPts[0].y);
      for (let i = 1; i < screenPts.length; i++) {
        ctx.lineTo(screenPts[i].x, screenPts[i].y);
      }
      ctx.stroke();

      // Colored heatmap segments
      ctx.lineWidth = 4.5;
      for (let i = 1; i < screenPts.length; i++) {
        ctx.strokeStyle = screenPts[i].color;
        ctx.beginPath();
        ctx.moveTo(screenPts[i - 1].x, screenPts[i - 1].y);
        ctx.lineTo(screenPts[i].x, screenPts[i].y);
        ctx.stroke();
      }
    }

    // Start & Finish badges
    const startPt = screenPts[0];
    const endPt = screenPts[screenPts.length - 1];
    drawCircleBadge(startPt.x, startPt.y, '#22C55E', 'S');
    if (screenPts.length > 1 && !state.followLatest) {
      drawCircleBadge(endPt.x, endPt.y, '#E87A24', 'F');
    }

    // Peak event pins
    for (const pin of state.pins) {
      const sp = worldToScreen(pin.lat, pin.lng);
      drawPinTag(sp.x, sp.y, pin.color, pin.label);
    }

    // Active scrubbed marker (exact sample coords) or live rider position
    let marker = null;
    if (state.activeMarker) {
      marker = worldToScreen(state.activeMarker.lat, state.activeMarker.lng);
    } else if (state.activeIdx !== null) {
      let best = screenPts[0];
      let bestDist = Infinity;
      for (const sp of screenPts) {
        const d = Math.abs(sp.idx - state.activeIdx);
        if (d < bestDist) { bestDist = d; best = sp; }
      }
      marker = best;
    } else if (state.followLatest) {
      marker = endPt;
    }

    if (marker) {
      ctx.beginPath();
      ctx.arc(marker.x, marker.y, 14, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(232, 122, 36, 0.28)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(marker.x, marker.y, 7, 0, Math.PI * 2);
      ctx.fillStyle = '#FF9442';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();
    }
  }

  function drawCircleBadge(x, y, bg, text) {
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, Math.PI * 2);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#0B0D10';
    ctx.stroke();
    ctx.fillStyle = '#0B0D10';
    ctx.font = '800 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y + 0.5);
  }

  function drawPinTag(x, y, color, label) {
    ctx.save();
    ctx.font = '700 10px monospace';
    const padX = 6;
    const textW = ctx.measureText(label).width;
    const boxW = textW + padX * 2;
    const boxH = 19;
    const bx = x - boxW / 2;
    const by = y - boxH - 10;

    // Stem
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, by + boxH);
    ctx.stroke();

    // Dot
    ctx.beginPath();
    ctx.arc(x, y, 4, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();

    // Pill
    ctx.fillStyle = 'rgba(11, 13, 16, 0.92)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    roundRect(ctx, bx, by, boxW, boxH, 6);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#F3F4F6';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x, by + boxH / 2 + 0.5);
    ctx.restore();
  }

  function roundRect(c, x, y, w, h, r) {
    c.beginPath();
    c.moveTo(x + r, y);
    c.lineTo(x + w - r, y);
    c.quadraticCurveTo(x + w, y, x + w, y + r);
    c.lineTo(x + w, y + h - r);
    c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    c.lineTo(x + r, y + h);
    c.quadraticCurveTo(x, y + h, x, y + h - r);
    c.lineTo(x, y + r);
    c.quadraticCurveTo(x, y, x + r, y);
    c.closePath();
  }

  function render() {
    drawDarkGrid();
    drawTiles();
    drawRoute();
  }

  // Touch pan & pinch zoom + tap-to-scrub
  let pointers = new Map();
  let lastDist = null;
  let lastMid = null;
  let moved = false;
  let downPos = null;

  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      moved = false;
      downPos = { x: e.clientX, y: e.clientY };
    }
    lastDist = null;
    lastMid = null;
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    const prev = pointers.get(e.pointerId);
    const curr = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, curr);

    if (pointers.size === 1) {
      const dx = curr.x - prev.x;
      const dy = curr.y - prev.y;
      if (downPos && Math.hypot(curr.x - downPos.x, curr.y - downPos.y) > 6) {
        moved = true;
      }
      if (moved) {
        state.userPanned = true;
        const cx = lngToX(state.centerLng, state.zoom) - dx;
        const cy = latToY(state.centerLat, state.zoom) - dy;
        state.centerLng = xToLng(cx, state.zoom);
        state.centerLat = Math.max(-85, Math.min(85, yToLat(cy, state.zoom)));
        render();
      }
    } else if (pointers.size === 2) {
      moved = true;
      state.userPanned = true;
      const pts = Array.from(pointers.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
      if (lastDist && dist > 10) {
        const dz = Math.log2(dist / lastDist);
        state.zoom = Math.max(3, Math.min(18, state.zoom + dz));
      }
      if (lastMid) {
        const dx = mid.x - lastMid.x;
        const dy = mid.y - lastMid.y;
        const cx = lngToX(state.centerLng, state.zoom) - dx;
        const cy = latToY(state.centerLat, state.zoom) - dy;
        state.centerLng = xToLng(cx, state.zoom);
        state.centerLat = Math.max(-85, Math.min(85, yToLat(cy, state.zoom)));
      }
      lastDist = dist;
      lastMid = mid;
      render();
    }
  });

  function onPointerEnd(e) {
    const wasSingleTap = !moved && pointers.size === 1 && downPos;
    pointers.delete(e.pointerId);
    lastDist = null;
    lastMid = null;
    if (wasSingleTap && state.points.length > 0) {
      let nearest = null;
      let bestD = 36;
      for (const p of state.points) {
        const sp = worldToScreen(p.lat, p.lng);
        const d = Math.hypot(sp.x - e.clientX, sp.y - e.clientY);
        if (d < bestD) { bestD = d; nearest = p; }
      }
      if (nearest && window.ReactNativeWebView) {
        window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'selectSample', idx: nearest.idx }));
      }
    }
  }
  canvas.addEventListener('pointerup', onPointerEnd);
  canvas.addEventListener('pointercancel', onPointerEnd);

  fitBtn.addEventListener('click', () => {
    state.userPanned = false;
    fitBounds(true);
  });

  window.__UPDATE_MAP__ = function(payload) {
    const prevCount = state.points.length;
    state.points = payload.points || [];
    state.pins = payload.pins || [];
    state.activeIdx = payload.activeIdx !== undefined ? payload.activeIdx : null;
    state.activeMarker = payload.activeMarker || null;
    state.followLatest = !!payload.followLatest;

    if (state.points.length > 0) {
      if (state.followLatest && !state.userPanned) {
        const last = state.points[state.points.length - 1];
        state.centerLat = last.lat;
        state.centerLng = last.lng;
        if (!state.hasFitted) {
          state.zoom = 15.5;
          state.hasFitted = true;
        }
      } else if (!state.hasFitted || (prevCount === 0 && state.points.length > 0)) {
        fitBounds(true);
        return;
      }
    }
    render();
  };

  resize();
})();
</script>
</body>
</html>`;

export const RideMapOverlay: React.FC<RideMapOverlayProps> = ({
  samples,
  metric = 'speed',
  units = 'metric',
  activeSampleIndex = null,
  followLatest = false,
  height = 280,
  topSpeedEvent = null,
  maxAccelEvent = null,
  maxDecelEvent = null,
  showLegend = true,
  onSelectSampleIndex,
}) => {
  const webViewRef = useRef<WebView>(null);
  const readyRef = useRef(false);

  const points = useMemo(() => buildMapPoints(samples, metric), [samples, metric]);
  const legend = useMemo(() => getMetricLegend(metric, units), [metric, units]);

  const pins = useMemo<RideMapPin[]>(() => {
    const list: RideMapPin[] = [];
    if (
      topSpeedEvent &&
      topSpeedEvent.latitude !== null &&
      topSpeedEvent.longitude !== null
    ) {
      list.push({
        id: 'topSpeed',
        lat: topSpeedEvent.latitude,
        lng: topSpeedEvent.longitude,
        label: `TOP ${Math.round(convertSpeed(topSpeedEvent.value, units))} ${speedUnitLabel(units)}`,
        color: colors.accentBright,
      });
    }
    if (
      maxAccelEvent &&
      maxAccelEvent.latitude !== null &&
      maxAccelEvent.longitude !== null &&
      maxAccelEvent.value > 0.5
    ) {
      list.push({
        id: 'maxAccel',
        lat: maxAccelEvent.latitude,
        lng: maxAccelEvent.longitude,
        label: `▲ +${maxAccelEvent.value.toFixed(1)} m/s²`,
        color: colors.green,
      });
    }
    if (
      maxDecelEvent &&
      maxDecelEvent.latitude !== null &&
      maxDecelEvent.longitude !== null &&
      maxDecelEvent.value > 0.5
    ) {
      list.push({
        id: 'maxDecel',
        lat: maxDecelEvent.latitude,
        lng: maxDecelEvent.longitude,
        label: `▼ -${maxDecelEvent.value.toFixed(1)} m/s²`,
        color: colors.red,
      });
    }
    return list;
  }, [topSpeedEvent, maxAccelEvent, maxDecelEvent, units]);

  const activeMarker = useMemo(() => {
    if (activeSampleIndex === null) return null;
    const s = samples[activeSampleIndex];
    if (
      s &&
      s.latitude !== null &&
      s.longitude !== null &&
      Number.isFinite(s.latitude) &&
      Number.isFinite(s.longitude)
    ) {
      return { lat: s.latitude, lng: s.longitude };
    }
    return null;
  }, [samples, activeSampleIndex]);

  const pushState = () => {
    if (!readyRef.current || !webViewRef.current) return;
    const payload = JSON.stringify({
      points,
      pins,
      activeIdx: activeSampleIndex,
      activeMarker,
      followLatest,
    });
    webViewRef.current.injectJavaScript(`window.__UPDATE_MAP__(${payload}); true;`);
  };

  useEffect(() => {
    pushState();
  }, [points, pins, activeSampleIndex, activeMarker, followLatest]);

  const handleMessage = (event: WebViewMessageEvent) => {
    if (!onSelectSampleIndex) return;
    try {
      const msg = JSON.parse(event.nativeEvent.data);
      if (msg.type === 'selectSample' && typeof msg.idx === 'number') {
        onSelectSampleIndex(msg.idx);
      }
    } catch {
      // ignore malformed messages
    }
  };

  return (
    <View style={[styles.container, { height }]}>
      <WebView
        ref={webViewRef}
        source={{ html: MAP_HTML }}
        style={styles.webview}
        originWhitelist={['*']}
        javaScriptEnabled
        domStorageEnabled
        scrollEnabled={false}
        bounces={false}
        onLoadEnd={() => {
          readyRef.current = true;
          pushState();
        }}
        onMessage={handleMessage}
      />
      {showLegend && (
        <View style={styles.legendBar} pointerEvents="none">
          <Text style={styles.legendTitle}>{legend.label.toUpperCase()}</Text>
          <View style={styles.legendStops}>
            {legend.stops.map((stop, i) => (
              <View key={i} style={styles.legendStop}>
                <View style={[styles.legendDot, { backgroundColor: stop.color }]} />
                <Text style={styles.legendText}>{stop.label}</Text>
              </View>
            ))}
          </View>
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: '100%',
    borderRadius: radii.lg,
    overflow: 'hidden',
    backgroundColor: colors.bg,
    borderWidth: 1,
    borderColor: colors.border,
  },
  webview: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  legendBar: {
    position: 'absolute',
    left: spacing.sm,
    top: spacing.sm,
    backgroundColor: 'rgba(11, 13, 16, 0.86)',
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.sm,
    paddingVertical: 5,
    gap: 3,
  },
  legendTitle: {
    color: colors.textSecondary,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  legendStops: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  legendStop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  legendDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  legendText: {
    color: colors.text,
    fontSize: 10,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
});
