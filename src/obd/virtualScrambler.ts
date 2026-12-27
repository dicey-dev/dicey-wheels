import { SCRAMBLER_400X_PROFILE as bike } from '@/config/bikeProfile';
import { expectedRpmForGear } from '@/telemetry/gearEstimator';
import type { GpsSample } from '@/types';
import type { ElmTransport } from './elm327';
import { hex, toHex } from './frames';
import { nandiHills } from './nandiHills';

const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));
const byte = (n: number) => Math.round(clamp(n, 0, 255));
const word = (n: number) => {
  const value = Math.round(clamp(n, 0, 65535));
  return [value >> 8, value & 255];
};
const pct = (n: number) => byte(n * 2.55);

// Seconds and km/h. Integrate the same speed curve for both ECU and GPS,
// independent of the number of commands or how often the UI reads the GPS.
const ride = [
  [0, 0], [2, 0], [6, 49], [10, 83], [16, 115], [20, 124], [23, 118],
  [30, 46], [34, 39], [40, 79], [44, 81], [49, 30], [52, 26], [59, 76],
  [63, 44], [66, 40], [72, 92], [78, 33], [81, 29], [88, 68], [94, 0],
];
const period = ride[ride.length - 1][0];
const distances = [0];
for (let i = 1; i < ride.length; i++) {
  const [t, v] = ride[i], [t0, v0] = ride[i - 1];
  distances.push(distances[i - 1] + (v0 + v) * (t - t0) / 7.2);
}
function motion(seconds: number) {
  const t = seconds % period;
  const i = ride.findIndex(([end]) => end > t);
  const [start, from] = ride[i - 1], [end, to] = ride[i];
  const slope = (to - from) / (end - start);
  const speed = from + slope * (t - start);
  const distance = Math.floor(seconds / period) * distances[distances.length - 1] +
    distances[i - 1] + (from + speed) * (t - start) / 7.2;
  // Short-shift into top gear as acceleration tapers off.
  const shiftRpm = slope > 4 ? bike.shiftLightRpm : slope > 1 ? 8000 : 5600;
  let gear = 1;
  while (gear < bike.gearRatios.length && expectedRpmForGear(speed, gear, bike) > shiftRpm) {
    gear++;
  }
  const rpm = clamp(expectedRpmForGear(speed, gear, bike), bike.idleRpm, bike.redlineRpm);
  const shifting = slope > 1 && gear > 1 && expectedRpmForGear(speed - 1.5, gear - 1, bike) <= shiftRpm;
  const throttle = slope < -1 || shifting || !speed ? 0 : clamp(9 + speed / 6 + slope * 6 + 3 * Math.sin(t), 0, 100);
  return { distance, speed, rpm, throttle };
}

const route = [...nandiHills, ...nandiHills.slice(0, -1).reverse()];
const offsets = [0];
for (let i = 1; i < route.length; i++) {
  const [lat, lon] = route[i], [prevLat, prevLon] = route[i - 1];
  offsets.push(offsets[i - 1] + Math.hypot((lat - prevLat) * 111195, (lon - prevLon) * 108200));
}

function gpsAt(distance: number, speedKmh: number, timestamp: number): GpsSample {
  const length = offsets[offsets.length - 1];
  const d = distance % length;
  const i = offsets.findIndex(end => end > d);
  const f = (d - offsets[i - 1]) / (offsets[i] - offsets[i - 1]);
  const [lat, lon] = route[i - 1], [lat1, lon1] = route[i];
  const heading = Math.atan2((lon1 - lon) * 108200, (lat1 - lat) * 111195) * 180 / Math.PI;
  return {
    latitude: lat + (lat1 - lat) * f, longitude: lon + (lon1 - lon) * f,
    headingDeg: (heading + 360) % 360, accuracyM: 3, speedKmh, timestamp,
    altitudeM: 956 + 466 * Math.pow(Math.min(d, length - d) * 2 / length, 1.7),
  };
}

function mode09(pid: string, value: string): string {
  const data = '49' + pid + '01' + toHex(Array.from(value, ch => ch.charCodeAt(0)));
  const lines = [data.slice(0, 12), ...data.slice(12).match(/.{1,14}/g) ?? []];
  return hex(data.length / 2).padStart(3, '0') + '\n' + lines.map((line, i) => i + ':' + line).join('\n');
}

export class VirtualScramblerTransport implements ElmTransport {
  private started = Date.now();
  private connected = true;

  async connect(): Promise<void> {
    this.started = Date.now();
    this.connected = true;
  }

  async disconnect(): Promise<void> { this.connected = false; }
  async isConnected(): Promise<boolean> { return this.connected; }

  getSimulatedGps(): GpsSample {
    const now = Date.now();
    const { speed, distance } = motion(Math.max(0, now - this.started) / 1000);
    return gpsAt(distance, speed, now);
  }

  private sensors(t: number): Record<number, number[]> {
    const { rpm, speed, throttle, distance } = motion(t);
    const load = clamp(11 + throttle * 0.91 + rpm / 1300, 0, 99);
    const baro = 101.3 * Math.exp(-gpsAt(distance, speed, 0).altitudeM! / 8400);
    const map = baro * (0.21 + 0.78 * load / 100);
    const airflow = bike.displacementCc / 1000 * rpm / 120 * map / 100;
    const lambda = 1 + 0.019 * Math.sin(t * 3.4) - Math.max(0, throttle - 65) * 0.005;
    const fuelRate = throttle === 0 && rpm > 2500 ? 0 : Math.max(0.46, airflow * 3.6 / (14.7 * lambda * 0.745));
    const coolant = 58 + 33 * (1 - Math.exp(-t / 72));
    const ambient = 26 - (90 - baro) * 0.5;
    return {
      0x01: [0, 7, 0x65, 0], 0x03: [2, 0], 0x04: [pct(load)], 0x05: [byte(coolant + 40)],
      0x06: [byte(128 + 5 * Math.sin(t * 2))], 0x07: [126], 0x0b: [byte(map)], 0x0c: word(rpm * 4),
      0x0d: [byte(speed)], 0x0e: [byte(128 + 2 * (7 + rpm / 265 - load / 8))],
      0x0f: [byte(ambient + 46 + 4 * Math.cos(t / 26))], 0x10: word(airflow * 100),
      0x11: [pct(throttle)], 0x13: [1], 0x14: [byte(91 + 75 * Math.sin(t * 3.4)), 128],
      0x1c: [6], 0x1f: word(t), 0x21: [0, 0], 0x24: [...word(lambda * 32768), ...word(2.5 * 8192)],
      0x2f: [pct(78 - distance / 3600)], 0x30: [32], 0x31: word(624 + distance / 1000),
      0x33: [byte(baro)], 0x3c: word(10 * (246 + 370 * (1 - Math.exp(-t / 43)) + load * 1.3)),
      0x42: word(14100 + 60 * Math.sin(t)), 0x43: word(load * 2.55), 0x44: word(Math.min(1, lambda) * 32768),
      0x45: [pct(throttle)], 0x46: [byte(ambient + 40)], 0x49: [pct(throttle)], 0x4a: [pct(throttle / 2)],
      0x4c: [pct(throttle)], 0x51: [1], 0x5c: [byte(93 + 46 * (1 - Math.exp(-t / 105)))],
      0x5e: word(fuelRate * 20), 0x61: [byte(125 + throttle)], 0x62: [byte(125 + load - 12)],
      0x63: word(37), 0xa6: [0, 0, ...word(14850 + distance / 100)],
    };
  }

  async sendCommand(command: string, _timeoutMs?: number): Promise<string> {
    if (!this.connected) throw new Error('Simulator disconnected');
    const cmd = command.toUpperCase().replace(/\s/g, '');
    switch (cmd) {
      case 'ATZ': case 'ATI': return 'ELM327 v2.2 (Virtual Scrambler)';
      case 'ATDP': return 'AUTO, ISO 15765-4 (CAN 11/500)';
      case 'ATRV': return '14.1V';
      case '0902': return mode09('02', 'SMTTMD40X5S00400X');
      case '0904': return mode09('04', 'TR400X-EU5-2025');
      case '090A': return mode09('0A', 'TRIUMPH TR400X');
      case '03': return '4300';
      case '07': return '4700';
      case '04': return '44';
    }
    if (cmd.startsWith('AT')) return 'OK';
    if (!/^01[\dA-F]{2}$/.test(cmd)) return 'NO DATA';
    const data = this.sensors(Math.max(0, Date.now() - this.started) / 1000);
    const code = parseInt(cmd.slice(2), 16);
    const prefix = '41' + hex(code);
    if (code % 32 === 0 && code <= 0xa0) {
      const mask = [0, 0, 0, 0];
      for (const key of Object.keys(data)) {
        const bit = Math.min(Number(key) - code - 1, 31);
        if (bit >= 0) mask[bit >> 3] |= 0x80 >> (bit % 8);
      }
      return prefix + toHex(mask);
    }
    return data[code] ? prefix + toHex(data[code]) : 'NO DATA';
  }
}
