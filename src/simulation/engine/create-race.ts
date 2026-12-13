import { CORRIDOR_MODEL_VERSIONS } from "../../domain/corridors.ts";
import type { RaceScenario, SimulationState } from "../../domain/simulation.ts";
import type { StrategyScenario, StrategyState } from "../../domain/strategy.ts";
import { validateScenario } from "./validate-scenario.ts";
import { createStrategyRace } from "./create-strategy-race.ts";

export function createRace(input: StrategyScenario): StrategyState;
export function createRace(input: RaceScenario): SimulationState;
export function createRace(input: RaceScenario | StrategyScenario): SimulationState | StrategyState {
  if (!["constant-pace-v1", "variable-pace-v2", "traffic-v3", "competition-v4", "race-control-v5", "race-control-dynamic-v5", "racecraft-v6", "racecraft-dynamic-v6", "dynamic-events-v7", "dynamic-events-controlled-v7", "dynamic-events-grid12-v7", "dynamic-events-grid12-controlled-v7", "dynamic-events-grid22-v7", "dynamic-events-grid22-controlled-v7", "dynamic-events-local22-v7", "dynamic-events-local22-controlled-v7", "dynamic-events-grid22-calibrated-v7", "dynamic-events-grid22-shared-v7", "dynamic-events-grid22-calibrated-controlled-v7", "dynamic-events-grid22-shared-controlled-v7", "dynamic-events-local22-calibrated-v7", "dynamic-events-local22-shared-v7", "dynamic-events-local22-calibrated-controlled-v7", "dynamic-events-local22-shared-controlled-v7", "dynamic-events-grid22-team-v8", "dynamic-events-grid22-team-controlled-v8", "dynamic-events-local22-team-v8", "dynamic-events-local22-team-controlled-v8", ...CORRIDOR_MODEL_VERSIONS].includes(input.modelVersion)) throw new Error("Invalid race scenario: model version");
  if (input.modelVersion !== "constant-pace-v1") return createStrategyRace(input);
  validateScenario(input);
  // Own the configuration so later edits to the caller's scenario cannot affect a run.
  const scenario = structuredClone(input);
  return {
    outputKind: "simplified-simulation",
    scenario,
    tick: 0,
    elapsedMs: 0,
    status: "running",
    chequeredAtUs: null,
    winnerId: null,
    completedAtUs: null,
    drivers: [...scenario.entries].sort((a, b) => a.gridPosition - b.gridPosition).map((entry) => ({
      driverId: entry.driverId,
      teamId: entry.teamId,
      gridPosition: entry.gridPosition,
      baselineLapTimeMs: entry.baselineLapTimeMs,
      completedLaps: 0,
      lapProgressUnits: 0,
      totalProgressUnits: 0,
      progressRemainder: 0,
      sectorIndex: 0,
      timing: [],
      compound: entry.startingCompound,
      tyreAgeUnits: 0,
      paceMode: "BALANCED",
      status: "running",
      finishAtUs: null,
    })),
    events: [{ type: "race-started", sequence: 0, tick: 0, atUs: 0 }],
  };
}
