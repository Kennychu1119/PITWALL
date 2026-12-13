/** Label placement only. Car coordinates are never adjusted by this module. */
export interface LabelAnchor {
  readonly driverId: string;
  readonly gridPosition: number;
  readonly x: number;
  readonly y: number;
}
export interface LabelPosition { readonly x: number; readonly y: number }

const WIDTH = 36;
const HEIGHT = 18;
const GAP = 3;
// Interior of the default 108% camera framing, including label extents.
const BOUNDS = { left: 126, right: 565, top: 46, bottom: 281 };

function overlaps(a: LabelPosition, b: LabelPosition) {
  return Math.abs(a.x - b.x) < WIDTH + GAP && Math.abs(a.y - b.y) < HEIGHT + GAP;
}

/** Stable grid priority keeps overtakes from swapping label slots. */
export function layoutTrackLabels(anchors: readonly LabelAnchor[]): ReadonlyMap<string, LabelPosition> {
  const placed = new Map<string, LabelPosition>();
  const sorted = [...anchors].sort((a, b) => a.gridPosition - b.gridPosition || a.driverId.localeCompare(b.driverId));
  for (const anchor of sorted) {
    const preferredY = anchor.y > 165 ? -1 : 1;
    const candidates: LabelPosition[] = [];
    for (const row of [19, 41, 63, 85]) {
      for (const direction of [preferredY, -preferredY]) {
        for (const x of [25, -25, 65, -65, 105, -105]) {
          const candidate = { x: anchor.x + x, y: anchor.y + row * direction };
          if (candidate.x - WIDTH / 2 >= BOUNDS.left && candidate.x + WIDTH / 2 <= BOUNDS.right
            && candidate.y - HEIGHT / 2 >= BOUNDS.top && candidate.y + HEIGHT / 2 <= BOUNDS.bottom) candidates.push(candidate);
        }
      }
    }
    // Least-conflicted fallback keeps very dense groups usable without moving cars.
    const score = (candidate: LabelPosition) => [...placed.values()].filter((label) => overlaps(candidate, label)).length * 1000
      + anchors.filter((car) => Math.abs(car.x - candidate.x) < WIDTH / 2 + 6 && Math.abs(car.y - candidate.y) < HEIGHT / 2 + 6).length * 250
      + Math.hypot(candidate.x - anchor.x, candidate.y - anchor.y);
    let best = candidates[0] ?? { x: anchor.x + 25, y: anchor.y - 19 };
    let bestScore = score(best);
    for (const candidate of candidates.slice(1)) {
      const candidateScore = score(candidate);
      if (candidateScore < bestScore) { best = candidate; bestScore = candidateScore; }
    }
    placed.set(anchor.driverId, best);
  }
  return placed;
}
