import type { StrategyScenario } from "../../domain/strategy.ts";
import { fictionalStrategyV2 } from "./fictional-strategy-v2.ts";

/**
 * Balanced fictional values for the visible Race Control preview. The Phase 2A
 * fixture keeps its intentionally extreme ITO pace for lapped-car tests; that
 * test-only outlier must not define the normal product demonstration.
 */
export const fictionalRacePreviewV2: StrategyScenario = {
  ...fictionalStrategyV2,
  id: "fictional-bellara-race-preview",
  version: "2.1.0",
  entries: fictionalStrategyV2.entries.map((entry) => entry.driverId === "driver-008"
    ? {
      ...entry,
      baselineLapTimeMs: 64_400,
      performanceProvenance: {
        kind: "fictional" as const,
        source: "PITWALL balanced fictional Race Control preview parameters",
        version: "2.1.0",
        notes: "Invented demonstration pace; not measured or calibrated racing data.",
      },
    }
    : entry),
};
