/** Virtual Watch only. Model a beat clock with a ~4.5 s respiratory cycle.
 * The watch reports a smoothed rate and every beat since the last read. */
export class SimulatedWatch {
  private nextBeatMs: number | null = null;
  private periodMs = 580;

  read(now: number, speedKmh: number, rpm: number | null, throttlePct: number | null) {
    const target = 615 - speedKmh * 1.25 - (rpm ?? 0) / 120 - (throttlePct ?? 0) * 0.42;
    this.periodMs += (Math.max(390, target) - this.periodMs) * 0.25;
    if (this.nextBeatMs === null || now - this.nextBeatMs > 2500) this.nextBeatMs = now;
    const rrIntervalsMs: number[] = [];
    while (this.nextBeatMs <= now) {
      const beat = this.nextBeatMs;
      const interval = Math.round(this.periodMs + 28 * Math.sin(beat / 720) + 6 * Math.sin(beat / 190));
      rrIntervalsMs.push(interval);
      this.nextBeatMs += interval;
    }
    return { bpm: Math.round(60_000 / this.periodMs), timestamp: now, rrIntervalsMs };
  }
}
