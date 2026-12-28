import type { PauseReason, RideStats, TelemetrySample, UnitSystem } from '@/types';
import {
  convertDistance, convertSpeed, convertTemp, distanceUnitLabel, formatDuration,
  speedUnitLabel, tempUnitLabel,
} from '@/config/bikeProfile';

export const HEART_RATE_FRESH_MS = 10_000;

export function isHeartRate(bpm: number | null | undefined): bpm is number {
  return bpm != null && Number.isInteger(bpm) && bpm > 25 && bpm <= 240;
}

export function isRrInterval(value: number | null | undefined): value is number {
  return value != null && Number.isInteger(value) && value > 0 && value <= 3000;
}

/** Bluetooth SIG 0x2A37. RR is optional even when BPM and energy are present. */
export function decodeHeartRateMeasurement(packet: Uint8Array | readonly number[]) {
  if (packet.length < 2) return null;
  const flags = packet[0];
  const wide = (flags & 1) !== 0;
  if (wide && packet.length < 3) return null;
  const bpm = packet[1] + (wide ? packet[2] * 256 : 0);
  if (!isHeartRate(bpm)) return null;
  const rrIntervalsMs: number[] = [];
  if (flags & 0x10) {
    const start = (wide ? 3 : 2) + (flags & 8 ? 2 : 0);
    for (let i = start; i + 1 < packet.length; i += 2) {
      const ms = Math.round((packet[i] + packet[i + 1] * 256) * 1000 / 1024);
      if (isRrInterval(ms)) rrIntervalsMs.push(ms);
    }
  }
  return { bpm, rrIntervalsMs, latestRrMs: rrIntervalsMs[rrIntervalsMs.length - 1] ?? null };
}

export function decodeHeartRate(packet: Uint8Array | readonly number[]): number | null {
  return decodeHeartRateMeasurement(packet)?.bpm ?? null;
}

export interface WatchPacket {
  bpm: number;
  timestamp: number;
  rrIntervalsMs: number[];
}

export interface WatchBatch extends WatchPacket {
  packets: WatchPacket[];
}

/** Hold BPM while fresh, but consume measured beats exactly once, in arrival order. */
export class WatchWindow {
  private latest: WatchPacket | null = null;
  private pending: WatchPacket[] = [];
  hasRrData = false;

  push(packet: WatchPacket): void {
    if (!isHeartRate(packet.bpm)) return;
    const rrIntervalsMs = packet.rrIntervalsMs.filter(isRrInterval);
    if (rrIntervalsMs.length) this.hasRrData = true;
    this.pending.push({ bpm: packet.bpm, timestamp: packet.timestamp, rrIntervalsMs });
  }

  clearBeats(): void {
    this.pending = [];
  }

  read(now: number): WatchBatch | null {
    const packets: WatchPacket[] = [];
    const rrIntervalsMs: number[] = [];
    const future: WatchPacket[] = [];
    for (const packet of this.pending) {
      if (packet.timestamp > now) {
        future.push(packet);
      } else if (now - packet.timestamp <= HEART_RATE_FRESH_MS) {
        this.latest = packet;
        packets.push(packet);
        rrIntervalsMs.push(...packet.rrIntervalsMs);
      }
    }
    this.pending = future;
    const age = this.latest ? now - this.latest.timestamp : Infinity;
    return this.latest && age >= 0 && age <= HEART_RATE_FRESH_MS
      ? { ...this.latest, rrIntervalsMs, packets } : null;
  }
}

export function formatWatchNotification(
  sample: Pick<TelemetrySample, 'speedKmh' | 'obdSpeedKmh' | 'rpm' | 'coolantTempC' | 'heartRateBpm'>,
  stats: Pick<RideStats, 'durationMs' | 'distanceKm'>,
  pauseReason: PauseReason,
  units: UnitSystem = 'metric'
): { title: string; subtitle: string } {
  const distance = `${convertDistance(stats.distanceKm, units).toFixed(1)} ${distanceUnitLabel(units)}`;
  const { rpm, coolantTempC, heartRateBpm } = sample;
  const speed = sample.obdSpeedKmh === null ? '—' : Math.round(convertSpeed(sample.speedKmh, units));
  const title = ['Recording', `${speed} ${speedUnitLabel(units)}`];
  if (rpm !== null) title.push(`${Math.round(rpm).toLocaleString('en-US')} RPM`);
  const subtitle = [distance];
  subtitle.push(formatDuration(stats.durationMs));
  if (coolantTempC !== null) {
    subtitle.push(`${Math.round(convertTemp(coolantTempC, units))}${tempUnitLabel(units)}`);
  }
  if (isHeartRate(heartRateBpm)) subtitle.push(`♥ ${heartRateBpm} bpm`);
  return {
    title: pauseReason === 'auto' ? 'Auto-paused · Waiting for bike' : pauseReason ? 'Paused' : title.join(' · '),
    subtitle: subtitle.join(' · '),
  };
}
