import type { StrategyScenario } from "../../domain/strategy.ts";
import { fictionalSprintV1 } from "./fictional-sprint-v1.ts";

/** Fictional model values for engine verification, not calibrated racing data. */
export const fictionalStrategyV2: StrategyScenario = {
  ...fictionalSprintV1,
  modelVersion: "variable-pace-v2",
  id: "fictional-strategy-test",
  version: "2.0.0",
  raceLaps: 8,
  seed: 2026,
  controlledTeamId: "team-vertex",
  entries: fictionalSprintV1.entries.map((entry) => ({
    ...entry,
    performanceProvenance: {
      kind: "fictional" as const, source: "PITWALL Phase 2B authored test scenario",
      version: "2.0.0", notes: "Invented baseline lap performance; not measured race data.",
    },
  })),
  compoundModel: {
    soft: { freshOffsetMs: -800, degradationMsPerWearLap: 470, wearSensitivityPpm: 1_350_000, maxModeledWearLaps: 16 },
    medium: { freshOffsetMs: 0, degradationMsPerWearLap: 240, wearSensitivityPpm: 1_000_000, maxModeledWearLaps: 16 },
    hard: { freshOffsetMs: 650, degradationMsPerWearLap: 120, wearSensitivityPpm: 750_000, maxModeledWearLaps: 16 },
  },
  paceModel: {
    PUSH: { lapOffsetMs: -500, wearMultiplierPpm: 1_400_000 },
    BALANCED: { lapOffsetMs: 0, wearMultiplierPpm: 1_000_000 },
    MANAGE: { lapOffsetMs: 450, wearMultiplierPpm: 720_000 },
  },
  pitModel: {
    decisionUnits: 600_000,
    entryUnits: 780_000,
    serviceUnits: 850_000,
    exitUnits: 930_000,
    laneSpeedPpm: 500_000,
    serviceMs: 2_400,
  },
  opponentPolicies: fictionalSprintV1.entries
    .filter((entry) => entry.teamId !== "team-vertex")
    .map((entry) => ({ driverId: entry.driverId, triggerWearLaps: 2,
      nextCompound: entry.startingCompound === "soft" ? "hard" as const : "medium" as const,
      maxStops: 1, minRemainingLaps: 2 })),
};
