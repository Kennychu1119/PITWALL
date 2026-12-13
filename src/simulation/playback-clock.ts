// One illustrated circuit takes one playback lap. This is a UI clock, not a lap-time model.
export const DEMO_LAP_DURATION_MS = 6000;

export function advancePlaybackClock(
  elapsedMs: number,
  deltaMs: number,
  speed: number,
) {
  const total = elapsedMs + Math.max(0, deltaMs) * speed;
  return {
    elapsedMs: total % DEMO_LAP_DURATION_MS,
    lapsCompleted: Math.floor(total / DEMO_LAP_DURATION_MS),
  };
}
