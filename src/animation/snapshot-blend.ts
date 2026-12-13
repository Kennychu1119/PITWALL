export interface SnapshotBlend {
  readonly from: number;
  readonly target: number;
  readonly startedAt: number;
}

/** Repeated stationary snapshots must not restart an unfinished visual blend. */
export function nextSnapshotBlend(previous: SnapshotBlend | undefined, target: number,
  rendered: number | undefined, now: number, animate: boolean): SnapshotBlend {
  if (!animate) return { from: target, target, startedAt: now };
  if (previous?.target === target) return previous;
  return { from: Math.min(rendered ?? target, target), target, startedAt: now };
}

/** Render time only samples known endpoints; it never advances race state. */
export function snapshotBlendAlpha(blend: SnapshotBlend, now: number, durationMs: number) {
  return blend.from === blend.target ? 1 : Math.max(0, Math.min(1, (now - blend.startedAt) / durationMs));
}
