import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView, WebViewMessageEvent } from 'react-native-webview';
import {
  HeatmapMetric,
  MapStyleId,
  PeakEvent,
  TelemetrySample,
  UnitSystem,
} from '@/types';
import { colors, radii, spacing } from '@/theme/colors';
import { buildMapPoints, getMetricLegend } from './heatmapUtils';
import { convertSpeed, speedUnitLabel } from '@/config/bikeProfile';
import { ExpandMapIcon, MapLayersIcon } from '@/components/icons/DiceyIcons';

export interface RideMapPin {
  id: string;
  lat: number;
  lng: number;
  label: string;
  color: string;
}

export interface RideMapOverlayProps {
  samples: TelemetrySample[];
  metric?: HeatmapMetric;
  units?: UnitSystem;
  mapStyle?: MapStyleId;
  onChangeMapStyle?: (style: MapStyleId) => void;
  activeSampleIndex?: number | null;
  followLatest?: boolean;
  height?: number | '100%';
  borderless?: boolean;
  topSpeedEvent?: PeakEvent | null;
  maxAccelEvent?: PeakEvent | null;
  maxDecelEvent?: PeakEvent | null;
  maxHrEvent?: PeakEvent | null;
  showLegend?: boolean;
  showStylePicker?: boolean;
  topControlsOffset?: number;
  onExpandPress?: () => void;
  onSelectSampleIndex?: (index: number) => void;
}

const STYLE_OPTIONS: ReadonlyArray<{ id: MapStyleId; label: string }> = [
  { id: 'dark', label: 'Dark' },
  { id: 'streets', label: 'Streets' },
  { id: 'satellite', label: 'Satellite' },
  { id: 'terrain', label: 'Terrain' },
];

const MAP_HTML = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; user-select: none; -webkit-user-select: none; }
  html, body { width: 100%; height: 100%; overflow: hidden; background: #080A0F; touch-action: none; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  canvas { display: block; width: 100%; height: 100%; }
  .controls {
    position: absolute; right: 12px; bottom: 26px;
    display: flex; flex-direction: column; gap: 8px; z-index: 5;
  }
  .hud-btn {
    width: 40px; height: 40px;
    display: flex; align-items: center; justify-content: center;
    background: rgba(17, 20, 28, 0.9); color: #F4F6FA;
    border: 1px solid #242B3A; border-radius: 12px;
    font-size: 17px; font-weight: 700; cursor: pointer;
    box-shadow: 0 4px 14px rgba(0,0,0,0.45);
  }
  .hud-btn.text-btn { font-size: 10px; letter-spacing: 0.5px; font-weight: 800; }
  .hud-btn:active { background: #38BDF8; color: #07131C; border-color: #38BDF8; }
  .attr {
    position: absolute; left: 10px; bottom: 5px;
    font-size: 9px; color: rgba(160, 170, 191, 0.72);
    text-shadow: 0 1px 3px rgba(0,0,0,0.85); pointer-events: none;
  }
</style>
</head>
<body>
<canvas id="map"></canvas>
<div class="controls">
  <button id="zoomInBtn" class="hud-btn">+</button>
  <button id="zoomOutBtn" class="hud-btn">−</button>
  <button id="fitBtn" class="hud-btn text-btn">FIT</button>
</div>
<div id="attr" class="attr">© OpenStreetMap contributors</div>
<script>
(function() {
  const canvas = document.getElementById('map');
  const ctx = canvas.getContext('2d');
  const fitBtn = document.getElementById('fitBtn');
  const zoomInBtn = document.getElementById('zoomInBtn');
  const zoomOutBtn = document.getElementById('zoomOutBtn');
  const attrEl = document.getElementById('attr');

  let dpr = Math.min(window.devicePixelRatio || 1, 2.5);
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
    mapStyle: 'dark',
    centerLat: 13.3702,
    centerLng: 77.6835,
    zoom: 13.5,
    hasFitted: false,
    userPanned: false
  };

  function tileUrl(style, z, x, y) {
    if (style === 'satellite') {
      return 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/' + z + '/' + y + '/' + x + '.jpg';
    }
    if (style === 'terrain') {
      return 'https://tile.opentopomap.org/' + z + '/' + x + '/' + y + '.png';
    }
    return 'https://tile.openstreetmap.org/' + z + '/' + x + '/' + y + '.png';
  }

  function fallbackTileUrl(style, z, x, y) {
    if (style === 'satellite' || style === 'terrain') {
      return 'https://tile.openstreetmap.org/' + z + '/' + x + '/' + y + '.png';
    }
    return null;
  }

  function attributionFor(style) {
    if (style === 'satellite') return 'Sentinel-2 cloudless by EOX (CC BY 4.0)';
    if (style === 'terrain') return '© OpenStreetMap contributors · OpenTopoMap (CC-BY-SA)';
    return '© OpenStreetMap contributors';
  }

  const tileCache = new Map();
  const MAX_TILES = 220;
  function getTile(style, z, x, y) {
    const n = Math.pow(2, z);
    const wrappedX = ((x % n) + n) % n;
    if (y < 0 || y >= n) return null;
    const key = style + ':' + z + '/' + wrappedX + '/' + y;
    const existing = tileCache.get(key);
    if (existing) return existing;
    if (tileCache.size > MAX_TILES) {
      const firstKey = tileCache.keys().next().value;
      tileCache.delete(firstKey);
    }
    const img = new Image();
    const entry = { img, loaded: false, triedFallback: false };
    tileCache.set(key, entry);
    img.onload = () => { entry.loaded = true; render(); };
    img.onerror = () => {
      if (!entry.triedFallback) {
        entry.triedFallback = true;
        const fallback = fallbackTileUrl(style, z, wrappedX, y);
        if (fallback) img.src = fallback;
      }
    };
    img.src = tileUrl(style, z, wrappedX, y);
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
    if (state.points.length === 1) {
      state.centerLat = state.points[0].lat;
      state.centerLng = state.points[0].lng;
      state.zoom = 15.5;
      state.hasFitted = true;
      state.userPanned = false;
      render();
      return;
    }
    let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
    for (const p of state.points) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    }
    state.centerLat = (minLat + maxLat) / 2;
    state.centerLng = (minLng + maxLng) / 2;
    const padX = Math.max(48, width * 0.16);
    const padTop = Math.max(78, height * 0.22);
    const padBottom = Math.max(48, height * 0.16);
    const spanW = Math.max(1, width - padX * 2);
    const spanH = Math.max(1, height - padTop - padBottom);
    let bestZ = 15;
    for (let z = 18; z >= 3; z -= 0.25) {
      const dx = Math.abs(lngToX(maxLng, z) - lngToX(minLng, z));
      const dy = Math.abs(latToY(minLat, z) - latToY(maxLat, z));
      if (dx <= spanW && dy <= spanH) {
        bestZ = z;
        break;
      }
    }
    state.zoom = Math.max(4, Math.min(17.5, bestZ));
    const centerY = (latToY(minLat, state.zoom) + latToY(maxLat, state.zoom)) / 2 - (padTop - padBottom) / 2;
    state.centerLat = Math.max(-85, Math.min(85, yToLat(centerY, state.zoom)));
    state.hasFitted = true;
    state.userPanned = false;
    render();
  }

  function drawBackground() {
    const isLight = state.mapStyle === 'streets' || state.mapStyle === 'terrain';
    ctx.fillStyle = isLight ? '#E5E7EB' : '#080A0F';
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = isLight ? 'rgba(148, 163, 184, 0.25)' : 'rgba(36, 43, 58, 0.45)';
    ctx.lineWidth = 1;
    const step = 44;
    for (let x = 0; x < width; x += step) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height); ctx.stroke();
    }
    for (let y = 0; y < height; y += step) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
    }
  }

  function drawTiles() {
    const maxZ = state.mapStyle === 'satellite' || state.mapStyle === 'terrain' ? 17 : 19;
    const zInt = Math.max(2, Math.min(maxZ, Math.round(state.zoom)));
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
    if (state.mapStyle === 'dark') {
      ctx.filter = 'invert(96%) hue-rotate(180deg) brightness(82%) contrast(96%) saturate(65%)';
    }
    for (let tx = startX; tx <= endX; tx++) {
      for (let ty = startY; ty <= endY; ty++) {
        const entry = getTile(state.mapStyle, zInt, tx, ty);
        if (entry && entry.loaded) {
          const sx = tx * tilePx - left;
          const sy = ty * tilePx - top;
          ctx.drawImage(entry.img, sx, sy, tilePx + 0.6, tilePx + 0.6);
        }
      }
    }
    ctx.restore();
  }

  function drawRoute() {
    const pts = state.points;
    if (!pts.length) {
      ctx.fillStyle = state.mapStyle === 'streets' || state.mapStyle === 'terrain'
        ? 'rgba(30, 41, 59, 0.8)'
        : 'rgba(160, 170, 191, 0.85)';
      ctx.font = '600 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Waiting for GPS fix…', width / 2, height / 2);
      return;
    }

    const screenPts = pts.map(p => ({ ...p, ...worldToScreen(p.lat, p.lng) }));

    if (screenPts.length > 1) {
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      // Dark outer casing broken cleanly across pause segment boundaries
      ctx.strokeStyle = 'rgba(8, 10, 15, 0.88)';
      ctx.lineWidth = 9.5;
      ctx.beginPath();
      for (let i = 0; i < screenPts.length; i++) {
        if (i === 0 || screenPts[i].segment !== screenPts[i - 1].segment) {
          ctx.moveTo(screenPts[i].x, screenPts[i].y);
        } else {
          ctx.lineTo(screenPts[i].x, screenPts[i].y);
        }
      }
      ctx.stroke();

      // Colored heatmap segments (breaking cleanly across pause segments)
      ctx.lineWidth = 5;
      for (let i = 1; i < screenPts.length; i++) {
        if (screenPts[i].segment !== screenPts[i - 1].segment) continue;
        ctx.strokeStyle = screenPts[i].color;
        ctx.beginPath();
        ctx.moveTo(screenPts[i - 1].x, screenPts[i - 1].y);
        ctx.lineTo(screenPts[i].x, screenPts[i].y);
        ctx.stroke();
      }
    }

    // Highlight dots along route
    for (const sp of screenPts) {
      if (sp.highlight) {
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = '#FACC15';
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = '#080A0F';
        ctx.stroke();
      }
    }

    const startPt = screenPts[0];
    const endPt = screenPts[screenPts.length - 1];
    drawCircleBadge(startPt.x, startPt.y, '#22C55E', 'S');
    if (screenPts.length > 1 && !state.followLatest) {
      drawCircleBadge(endPt.x, endPt.y, '#38BDF8', 'F');
    }

    for (const pin of state.pins) {
      const sp = worldToScreen(pin.lat, pin.lng);
      drawPinTag(sp.x, sp.y, pin.color, pin.label);
    }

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
      ctx.arc(marker.x, marker.y, 16, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.28)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(marker.x, marker.y, 8, 0, Math.PI * 2);
      ctx.fillStyle = '#38BDF8';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = '#FFFFFF';
      ctx.stroke();
    }
  }

  function drawCircleBadge(x, y, bg, text) {
    ctx.beginPath();
    ctx.arc(x, y, 9.5, 0, Math.PI * 2);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#080A0F';
    ctx.stroke();
    ctx.fillStyle = '#07131C';
    ctx.font = '800 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y + 0.5);
  }

  function drawPinTag(x, y, color, label) {
    ctx.save();
    ctx.font = '700 10px monospace';
    const padX = 7;
    const textW = ctx.measureText(label).width;
    const boxW = textW + padX * 2;
    const boxH = 20;
    const bx = x - boxW / 2;
    const by = y - boxH - 10;

    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, by + boxH);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(x, y, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();

    ctx.fillStyle = 'rgba(8, 10, 15, 0.92)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    roundRect(ctx, bx, by, boxW, boxH, 7);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#F4F6FA';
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
    drawBackground();
    drawTiles();
    drawRoute();
  }

  let pointers = new Map();
  let lastDist = null;
  let lastMid = null;
  let moved = false;
  let downPos = null;
  let lastTapAt = 0;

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
        state.zoom = Math.max(3, Math.min(19, state.zoom + dz));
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
    if (wasSingleTap) {
      const now = Date.now();
      if (now - lastTapAt < 280) {
        state.userPanned = true;
        state.zoom = Math.min(19, state.zoom + 1.2);
        render();
        lastTapAt = 0;
        return;
      }
      lastTapAt = now;
      if (state.points.length > 0) {
        let nearest = null;
        let bestD = 38;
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
  }
  canvas.addEventListener('pointerup', onPointerEnd);
  canvas.addEventListener('pointercancel', onPointerEnd);

  fitBtn.addEventListener('click', () => {
    state.userPanned = false;
    if (state.followLatest && state.points.length > 0) {
      const last = state.points[state.points.length - 1];
      state.centerLat = last.lat;
      state.centerLng = last.lng;
      state.zoom = Math.max(state.zoom, 15.8);
      render();
    } else {
      fitBounds(true);
    }
  });
  zoomInBtn.addEventListener('click', () => {
    state.userPanned = true;
    state.zoom = Math.min(19, state.zoom + 1);
    render();
  });
  zoomOutBtn.addEventListener('click', () => {
    state.userPanned = true;
    state.zoom = Math.max(3, state.zoom - 1);
    render();
  });

  window.__UPDATE_MAP__ = function(payload) {
    const prevCount = state.points.length;
    const prevActiveIdx = state.activeIdx;
    state.points = payload.points || [];
    state.pins = payload.pins || [];
    state.activeIdx = payload.activeIdx !== undefined ? payload.activeIdx : null;
    state.activeMarker = payload.activeMarker || null;
    state.followLatest = !!payload.followLatest;
    if (payload.mapStyle && payload.mapStyle !== state.mapStyle) {
      state.mapStyle = payload.mapStyle;
    }
    attrEl.textContent = attributionFor(state.mapStyle);

    if (state.points.length > 0) {
      if (state.followLatest && !state.userPanned) {
        const last = state.points[state.points.length - 1];
        state.centerLat = last.lat;
        state.centerLng = last.lng;
        if (!state.hasFitted) {
          state.zoom = 16;
          state.hasFitted = true;
        }
      } else if (!state.hasFitted || (prevCount === 0 && state.points.length > 0)) {
        fitBounds(true);
        return;
      } else if (
        !state.followLatest &&
        state.activeMarker &&
        state.activeIdx !== null &&
        state.activeIdx !== prevActiveIdx
      ) {
        const sp = worldToScreen(state.activeMarker.lat, state.activeMarker.lng);
        const padX = Math.min(48, width * 0.14);
        const padY = Math.min(48, height * 0.14);
        if (sp.x < padX || sp.x > width - padX || sp.y < padY || sp.y > height - padY) {
          state.centerLat = state.activeMarker.lat;
          state.centerLng = state.activeMarker.lng;
        }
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
  mapStyle = 'dark',
  onChangeMapStyle,
  activeSampleIndex = null,
  followLatest = false,
  height = 280,
  borderless = false,
  topSpeedEvent = null,
  maxAccelEvent = null,
  maxDecelEvent = null,
  maxHrEvent = null,
  showLegend = true,
  showStylePicker = true,
  topControlsOffset = 10,
  onExpandPress,
  onSelectSampleIndex,
}) => {
  const webViewRef = useRef<WebView>(null);
  const readyRef = useRef(false);
  const [localStyle, setLocalStyle] = useState<MapStyleId>(mapStyle);
  const [styleMenuOpen, setStyleMenuOpen] = useState(false);

  useEffect(() => {
    setLocalStyle(mapStyle);
  }, [mapStyle]);

  const effectiveStyle = onChangeMapStyle ? mapStyle : localStyle;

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
        color: colors.accent,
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
    if (
      maxHrEvent &&
      maxHrEvent.latitude !== null &&
      maxHrEvent.longitude !== null &&
      (metric === 'hr' || metric === 'hrv')
    ) {
      list.push({
        id: 'maxHr',
        lat: maxHrEvent.latitude,
        lng: maxHrEvent.longitude,
        label: `♥ ${Math.round(maxHrEvent.value)} bpm`,
        color: colors.hr,
      });
    }
    return list;
  }, [topSpeedEvent, maxAccelEvent, maxDecelEvent, maxHrEvent, units, metric]);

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
      mapStyle: effectiveStyle,
    });
    webViewRef.current.injectJavaScript(`window.__UPDATE_MAP__(${payload}); true;`);
  };

  useEffect(() => {
    pushState();
  }, [points, pins, activeSampleIndex, activeMarker, followLatest, effectiveStyle]);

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

  const selectStyle = (next: MapStyleId) => {
    setLocalStyle(next);
    onChangeMapStyle?.(next);
    setStyleMenuOpen(false);
  };

  return (
    <View
      style={[
        styles.container,
        borderless && styles.borderless,
        height === '100%' ? styles.fillHeight : { height },
      ]}
    >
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

      {(showStylePicker || onExpandPress) && (
        <View style={[styles.topRightActions, { top: topControlsOffset }]}>
          {showStylePicker && (
            <Pressable
              onPress={() => setStyleMenuOpen((o) => !o)}
              style={({ pressed }) => [
                styles.mapActionBtn,
                styleMenuOpen && styles.mapActionBtnActive,
                pressed && styles.pressed,
              ]}
              accessibilityLabel="Switch map style"
            >
              <MapLayersIcon
                size={16}
                color={styleMenuOpen ? colors.textInverse : colors.text}
              />
            </Pressable>
          )}
          {onExpandPress && (
            <Pressable
              onPress={onExpandPress}
              style={({ pressed }) => [styles.mapActionBtn, pressed && styles.pressed]}
              accessibilityLabel="Open full-screen map"
            >
              <ExpandMapIcon size={16} color={colors.text} />
            </Pressable>
          )}
        </View>
      )}

      {styleMenuOpen && (
        <View style={[styles.stylePopover, { top: topControlsOffset + 46 }]}>
          {STYLE_OPTIONS.map((opt) => {
            const active = effectiveStyle === opt.id;
            return (
              <Pressable
                key={opt.id}
                onPress={() => selectStyle(opt.id)}
                style={[styles.styleOption, active && styles.styleOptionActive]}
              >
                <Text
                  style={[
                    styles.styleOptionText,
                    active && styles.styleOptionTextActive,
                  ]}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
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
  fillHeight: {
    flex: 1,
  },
  borderless: {
    borderRadius: 0,
    borderWidth: 0,
  },
  webview: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  legendBar: {
    position: 'absolute',
    left: spacing.sm + 2,
    top: spacing.sm + 2,
    backgroundColor: colors.scrim,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 6,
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
  topRightActions: {
    position: 'absolute',
    right: 12,
    top: 10,
    flexDirection: 'row',
    gap: 8,
  },
  mapActionBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.scrim,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mapActionBtnActive: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  pressed: {
    opacity: 0.8,
  },
  stylePopover: {
    position: 'absolute',
    right: 12,
    top: 56,
    backgroundColor: colors.surface,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 4,
    gap: 2,
    minWidth: 120,
  },
  styleOption: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: radii.sm,
  },
  styleOptionActive: {
    backgroundColor: colors.accentMuted,
  },
  styleOptionText: {
    color: colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  styleOptionTextActive: {
    color: colors.accent,
    fontWeight: '700',
  },
});
