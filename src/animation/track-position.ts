import { DEMO_LAP_DURATION_MS } from "../simulation/playback-clock.ts";

// The SVG path begins at x=174 on the lower straight. The drawn finish line is x=344.
export const FINISH_LINE_DISTANCE = 170;
export const PIT_ENTRY_DISTANCE = 246;
export const DRIVER_SPACING = 0.042;

export function trackDistanceAt(
  pathLength: number,
  elapsedMs: number,
  driverIndex = 0,
) {
  const fraction =
    FINISH_LINE_DISTANCE / pathLength +
    elapsedMs / DEMO_LAP_DURATION_MS -
    driverIndex * DRIVER_SPACING;
  return (((fraction % 1) + 1) % 1) * pathLength;
}
