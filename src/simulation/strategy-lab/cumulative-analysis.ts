import type { StrategyComparison, StrategyOutcome } from "./compare-strategies.ts";

export interface CumulativeCheckpoint {
  readonly lap: number;
  readonly aElapsedUs: number | null;
  readonly bElapsedUs: number | null;
  /** B minus A at the SAME driver's own finish-line crossing number. */
  readonly deltaUs: number | null;
  readonly aPit: boolean;
  readonly bPit: boolean;
}

/** Actual event timestamps from race start, including pit travel and service.
 * Never aligns by leader lap, extrapolates missing laps, or joins gate-gap references.
 */
export function cumulativeCheckpoints({ a, b }: Pick<StrategyComparison, "a" | "b">): readonly CumulativeCheckpoint[] {
  const checkpoint = (outcome: StrategyOutcome, lap: number) => outcome.laps.find((event) => event.lap === lap)?.atUs ?? null;
  const count = Math.max(a.completedLaps, b.completedLaps);
  return Array.from({ length: count }, (_, i) => {
    const lap = i + 1;
    const aElapsedUs = checkpoint(a, lap);
    const bElapsedUs = checkpoint(b, lap);
    return { lap, aElapsedUs, bElapsedUs,
      deltaUs: aElapsedUs !== null && bElapsedUs !== null ? bElapsedUs - aElapsedUs : null,
      aPit: a.pitLaps.includes(lap), bPit: b.pitLaps.includes(lap) };
  });
}
