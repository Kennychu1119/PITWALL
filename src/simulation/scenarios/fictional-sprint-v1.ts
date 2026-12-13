import type { PerformanceProvenance, RaceScenario, ScenarioEntry, TyreCompound } from "../../domain/simulation.ts";

const provenance: PerformanceProvenance = {
  kind: "fictional",
  source: "PITWALL Phase 2A authored constant-pace test parameters",
  version: "1.0.0",
  notes: "Not measured racing data. The slowest entry deliberately exercises lapped-car classification. Compounds do not affect speed in model v1.",
};

function entry(driverId: string, teamId: string, gridPosition: number, baselineLapTimeMs: number, startingCompound: TyreCompound): ScenarioEntry {
  return { driverId, teamId, gridPosition, baselineLapTimeMs, startingCompound, performanceProvenance: provenance };
}

/** All numerical race assumptions are versioned here, independent of UI demo values. */
export const fictionalSprintV1: RaceScenario = {
  schemaVersion: 1,
  modelVersion: "constant-pace-v1",
  id: "fictional-sprint",
  version: "1.0.0",
  dataStatus: "fictional",
  roster: {
    id: "pitwall-fictional-roster",
    version: "1.0.0",
    context: { kind: "fictional", label: "PITWALL test roster v1" },
  },
  raceLaps: 3,
  timestepMs: 100,
  lapUnits: 1_000_000,
  timingGates: [333_333, 666_667, 1_000_000],
  finishRule: "next-line-after-chequered",
  entries: [
    entry("driver-001", "team-vertex", 1, 61_000, "medium"),
    entry("driver-002", "team-apex", 2, 60_600, "medium"),
    entry("driver-003", "team-veloce", 3, 60_000, "soft"),
    entry("driver-004", "team-elan", 4, 61_600, "hard"),
    entry("driver-005", "team-solara", 5, 62_400, "medium"),
    entry("driver-006", "team-nord", 6, 63_800, "hard"),
    entry("driver-007", "team-apex", 7, 64_500, "soft"),
    entry("driver-008", "team-vertex", 8, 93_000, "hard"),
  ],
};
