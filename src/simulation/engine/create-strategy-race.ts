import { CORRIDOR_MODEL_VERSIONS } from "../../domain/corridors.ts";
import { initialRaceControl } from "./race-control.ts";
import { initialRacecraft } from "./racecraft-policy.ts";
import { initialAiTeamPit } from "./team-pit-policy.ts";
import { initialCorridor } from "./corridors.ts";
import type { StrategyScenario, StrategyState } from "../../domain/strategy.ts";
import { validateStrategyScenario } from "./strategy-scenario.ts";

export function createStrategyRace(input: StrategyScenario): StrategyState {
  validateStrategyScenario(input);
  const scenario = structuredClone(input);
  return {
    ...(scenario.corridorModel ? { corridorBattles: [] } : {}),
    ...(scenario.teamPitPolicy ? { aiTeamPit: initialAiTeamPit({ scenario }) } : {}),
    ...(scenario.sharedPitModel ? { pitBoxes: Object.fromEntries([...new Set(scenario.entries.map(e=>e.teamId))].sort().map(id=>[id,{occupantId:null,queue:[]}])) } : {}),
    ...(scenario.raceControlModel ? { raceControl: initialRaceControl() } : {}),
    ...(scenario.dynamicModel ? { dynamic: { nextInput: 0, events: [], cautions: [] } } : {}),
    outputKind: "simplified-simulation", scenario, tick: 0, elapsedMs: 0,
    status: "running", chequeredAtUs: null, winnerId: null, completedAtUs: null,
    drivers: [...scenario.entries].sort((a, b) => a.gridPosition - b.gridPosition).map((entry) => {
      // Competition grids have physical slots; historic v2/v3 still begin at zero.
      // The slot offset is an initial condition, not a classification swap.
      const gridUnits = ["competition-v4", "race-control-v5", "race-control-dynamic-v5", "racecraft-v6", "racecraft-dynamic-v6", "dynamic-events-v7", "dynamic-events-controlled-v7", "dynamic-events-grid12-v7", "dynamic-events-grid12-controlled-v7", "dynamic-events-grid22-v7", "dynamic-events-grid22-controlled-v7", "dynamic-events-local22-v7", "dynamic-events-local22-controlled-v7", "dynamic-events-grid22-calibrated-v7", "dynamic-events-grid22-shared-v7", "dynamic-events-grid22-calibrated-controlled-v7", "dynamic-events-grid22-shared-controlled-v7", "dynamic-events-local22-calibrated-v7", "dynamic-events-local22-shared-v7", "dynamic-events-local22-calibrated-controlled-v7", "dynamic-events-local22-shared-controlled-v7", "dynamic-events-grid22-team-v8", "dynamic-events-grid22-team-controlled-v8", "dynamic-events-local22-team-v8", "dynamic-events-local22-team-controlled-v8", ...CORRIDOR_MODEL_VERSIONS].includes(scenario.modelVersion)
        ? (scenario.entries.length - entry.gridPosition) * scenario.startingGrid!.spacingUnits : 0;
      return {
      ...(scenario.corridorModel ? { corridor: initialCorridor() } : {}),
      ...(scenario.racecraftPolicy && entry.teamId !== scenario.controlledTeamId ? { racecraft: initialRacecraft() } : {}),
      ...(scenario.dynamicModel ? { condition: { variationMs: 0, variationIndex: -1, active: [], retiredTick: null } } : {}),
      driverId: entry.driverId, teamId: entry.teamId, gridPosition: entry.gridPosition,
      baselineLapTimeMs: entry.baselineLapTimeMs, completedLaps: 0,
      lapProgressUnits: gridUnits, totalProgressUnits: gridUnits,
      progressRemainder: 0, progressSubunits: gridUnits * 1_000_000,
      sectorIndex: 0, timing: [], compound: entry.startingCompound,
      tyreAgeUnits: 0, tyreAgeSubunits: 0, tyreWearSubunits: 0,
      paceMode: "BALANCED" as const, status: "running" as const, finishAtUs: null,
      pit: { phase: "ON_TRACK" as const, targetCompound: null, targetLap: null, serviceRemainingUs: 0, stops: 0 },
      lapStartedAtUs: 0, lapTimesUs: [],
      ...(["traffic-v3", "competition-v4", "race-control-v5", "race-control-dynamic-v5", "racecraft-v6", "racecraft-dynamic-v6", "dynamic-events-v7", "dynamic-events-controlled-v7", "dynamic-events-grid12-v7", "dynamic-events-grid12-controlled-v7", "dynamic-events-grid22-v7", "dynamic-events-grid22-controlled-v7", "dynamic-events-local22-v7", "dynamic-events-local22-controlled-v7", "dynamic-events-grid22-calibrated-v7", "dynamic-events-grid22-shared-v7", "dynamic-events-grid22-calibrated-controlled-v7", "dynamic-events-grid22-shared-controlled-v7", "dynamic-events-local22-calibrated-v7", "dynamic-events-local22-shared-v7", "dynamic-events-local22-calibrated-controlled-v7", "dynamic-events-local22-shared-controlled-v7", "dynamic-events-grid22-team-v8", "dynamic-events-grid22-team-controlled-v8", "dynamic-events-local22-team-v8", "dynamic-events-local22-team-controlled-v8", ...CORRIDOR_MODEL_VERSIONS].includes(scenario.modelVersion) ? { followingDriverId: null } : {}),
    }; }),
    events: [{ type: "race-started", sequence: 0, tick: 0, atUs: 0 }],
    submittedCommands: [], commands: [], commandResults: [], strategyEvents: [],
  };
}
