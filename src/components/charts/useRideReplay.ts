import { useCallback, useEffect, useRef, useState } from 'react';
import type { TelemetrySample } from '@/types';
import { nearestSampleIndex, replayDurationMs, replayElapsedAt } from './chartMath';

/** About 20 steps a second: fluid on the chart, and light enough for the map in its web view. */
const FRAME_MS = 50;

/** Plays the ride back through one shared sample index, so map, chart and readout stay in step. */
export function useRideReplay(
  samples: TelemetrySample[],
  activeIndex: number | null,
  onSeek: (index: number) => void
) {
  const [playing, setPlaying] = useState(false);
  const frame = useRef<number | null>(null);
  const position = useRef(activeIndex);
  position.current = activeIndex;

  const stop = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    setPlaying(false);
  }, []);

  const toggle = useCallback(() => {
    if (frame.current !== null) {
      stop();
      return;
    }
    if (samples.length < 2) return;
    const last = samples.length - 1;
    const startMs = samples[0].elapsedMs;
    const endMs = samples[last].elapsedMs;
    const durationMs = replayDurationMs(samples.length);
    // Continues from the cursor; starts over from the finish.
    const from = position.current !== null && position.current < last ? samples[position.current].elapsedMs : startMs;
    let began: number | null = null;
    let shownAt = -Infinity;
    const tick = (now: number) => {
      began ??= now;
      const elapsed = replayElapsedAt(now - began, from, startMs, endMs, durationMs);
      const done = elapsed >= endMs;
      if (done || now - shownAt >= FRAME_MS) {
        shownAt = now;
        onSeek(done ? last : nearestSampleIndex(samples, elapsed));
      }
      if (done) stop();
      else frame.current = requestAnimationFrame(tick);
    };
    setPlaying(true);
    frame.current = requestAnimationFrame(tick);
  }, [samples, onSeek, stop]);

  useEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
  }, [samples]);

  return { playing, toggle, stop };
}
