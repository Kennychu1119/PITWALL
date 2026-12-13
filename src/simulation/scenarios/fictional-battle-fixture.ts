import { fictionalOvertakeTestV4 } from "./fictional-race-formats.ts";
import type { StrategyScenario } from "../../domain/strategy.ts";

/** Verification-only initial conditions. No scheduled pass, pace switch or new physics.
 * Fresh soft tyres permit an initial attack; their existing wear curve reverses
 * the advantage later in the same stint. Opponent stops disabled for this probe. */
export function fictionalBattleReversalFixture(): StrategyScenario {
  const base = fictionalOvertakeTestV4();
  return { ...base, id: "fictional-bellara-tyre-reversal", version: "5.0.1", raceLaps: 6,
    startingGrid: { ...base.startingGrid!, spacingUnits: 700 }, opponentPolicies: [],
    entries: base.entries.map(entry => ({ ...entry, baselineLapTimeMs: entry.gridPosition === 1 ? 60_000 : 60_800,
      startingCompound: entry.gridPosition === 1 ? "hard" : "soft",
      performanceProvenance: { kind: "fictional", version: "5.0.1", source: "PITWALL tyre reversal acceptance fixture", notes: "Authored initial pace; unchanged v4 tyre and traffic rules." } })) };
}
