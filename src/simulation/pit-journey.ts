import { DEMO_LAP_DURATION_MS } from "./playback-clock.ts";

// Distances follow the illustrative SVG. The pit lane runs at half the map's
// normal track speed; the stationary stop lasts two real seconds at any speed.
export const PIT_SERVICE_DURATION_MS = 2000;
export const PIT_LANE_SPEED_RATIO = 0.5;

export function pitJourneyDurations(
  trackLength: number,
  approachDistance: number,
  entryDistance: number,
  exitDistance: number,
  playbackSpeed: number,
) {
  const trackMsPerUnit = DEMO_LAP_DURATION_MS / trackLength / playbackSpeed;
  const laneMsPerUnit = trackMsPerUnit / PIT_LANE_SPEED_RATIO;
  const approach = approachDistance * trackMsPerUnit;
  const entry = entryDistance * laneMsPerUnit;
  const service = PIT_SERVICE_DURATION_MS;
  const exit = exitDistance * laneMsPerUnit;
  return { approach, entry, service, exit, total: approach + entry + service + exit };
}

export type PitJourneyDurations = ReturnType<typeof pitJourneyDurations>;

export function pitJourneyAt(elapsedMs: number, durations: PitJourneyDurations) {
  const time = Math.max(0, elapsedMs);
  if (time < durations.approach) {
    return { stage: "approaching" as const, progress: time / durations.approach };
  }
  if (time < durations.approach + durations.entry) {
    return {
      stage: "entering" as const,
      progress: (time - durations.approach) / durations.entry,
    };
  }
  if (time < durations.approach + durations.entry + durations.service) {
    return { stage: "servicing" as const, progress: 0 };
  }
  if (time < durations.total) {
    return {
      stage: "exiting" as const,
      progress:
        (time - durations.approach - durations.entry - durations.service) /
        durations.exit,
    };
  }
  return { stage: "complete" as const, progress: 1 };
}
