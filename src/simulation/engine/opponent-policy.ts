import type { OpponentPolicy, RaceCommand, StrategyDriverState, StrategyScenario, StrategyState } from "../../domain/strategy.ts";
import type { TyreCompound } from "../../domain/simulation.ts";
import { DISTANCE_SCALE } from "./fixed-progress.ts";
import { cautionLapTime } from "./race-control.ts";
import { effectiveLapTimeMs } from "./pace-model.ts";

const COMPOUNDS: readonly TyreCompound[] = ["soft", "medium", "hard"];

/** Fictional current-state, one-stop comparison. This is an AI decision heuristic, not a forecast. */
function stintCostMs(scenario: StrategyScenario, compound: TyreCompound, initialWearLaps: number, laps: number): number {
  const tyre = scenario.compoundModel[compound];
  const wearPerLap = tyre.wearSensitivityPpm * scenario.paceModel.BALANCED.wearMultiplierPpm / 1_000_000_000_000;
  const cap = tyre.maxModeledWearLaps;
  // Integrate the same linear, capped degradation law used by the engine over
  // each remaining lap. A midpoint sample avoids assuming future race events.
  let cost = 0;
  for (let lap = 0; lap < laps; lap += 1) {
    const fraction = Math.min(1, laps - lap);
    const wear = Math.min(cap, initialWearLaps + (lap + fraction / 2) * wearPerLap);
    cost += fraction * (tyre.freshOffsetMs + wear * tyre.degradationMsPerWearLap);
  }
  return cost;
}

function longRaceChoice(driver: StrategyDriverState, scenario: StrategyScenario, policy: OpponentPolicy, remainingLaps: number): TyreCompound | null {
  const settings = policy.longRace;
  if (!settings) return null;
  const lapSubunits = scenario.lapUnits * DISTANCE_SCALE;
  if (driver.tyreAgeSubunits / lapSubunits < settings.minimumStintLaps) return null;
  const horizon = Math.floor(remainingLaps);
  if (horizon <= policy.minRemainingLaps) return null;
  const wear = driver.tyreWearSubunits / lapSubunits;
  const stay = stintCostMs(scenario, driver.compound, wear, horizon);
  let best: { compound: TyreCompound; cost: number } | null = null;
  for (const compound of COMPOUNDS) {
    const preference = compound === policy.nextCompound ? 0 : settings.preferredCompoundBiasMs;
    const cost = settings.estimatedPitLossMs + stintCostMs(scenario, compound, 0, horizon) + preference;
    if (!best || cost < best.cost) best = { compound, cost };
  }
  return best && stay - best.cost >= settings.minimumGainMs ? best.compound : null;
}

/** Observes only the current snapshot. No future events or hidden outcomes. */
export function chooseOpponentCommands(state: StrategyState): readonly RaceCommand[] {
  if (state.status !== "running") return [];
  const commands: RaceCommand[] = [];
  for (const policy of state.scenario.opponentPolicies) {
    const driver = state.drivers.find((candidate) => candidate.driverId === policy.driverId);
    if (!driver || driver.status !== "running" || driver.pit.phase !== "ON_TRACK" || driver.pit.stops >= policy.maxStops) continue;
    const remainingLaps = state.scenario.raceLaps - driver.progressSubunits / (state.scenario.lapUnits * DISTANCE_SCALE);
    const wearLaps = driver.tyreWearSubunits / (state.scenario.lapUnits * DISTANCE_SCALE);
    if (remainingLaps <= policy.minRemainingLaps) continue;
    const caution = state.raceControl && !["GREEN", "LOCAL_YELLOW"].includes(state.raceControl.phase);
    const greenMs = effectiveLapTimeMs(driver, state.scenario);
    const section = (state.scenario.pitModel.exitUnits - state.scenario.pitModel.entryUnits) / state.scenario.lapUnits;
    const opportunityCost = Math.max(0, Math.ceil(state.scenario.pitModel.serviceMs + section *
      (greenMs * 1000000 / state.scenario.pitModel.laneSpeedPpm - cautionLapTime(state, driver, greenMs))));
    const evaluatedPolicy = caution ? { ...policy, longRace: { minimumStintLaps: 2, minimumGainMs: 600,
      preferredCompoundBiasMs: 300, ...policy.longRace, estimatedPitLossMs: opportunityCost } } : policy;
    const compound = evaluatedPolicy.longRace
      ? longRaceChoice(driver, state.scenario, evaluatedPolicy, remainingLaps)
      : wearLaps >= policy.triggerWearLaps ? policy.nextCompound : null;
    if (!compound) continue;
    // New policy only: defer a non-urgent green stop while the teammate is
    // committed to the shared box. Caution opportunities and worn tyres may
    // justify a double-stack; no future arrivals or events are inspected.
    if (state.scenario.sharedPitModel && !state.scenario.teamPitPolicy && !caution && wearLaps < policy.triggerWearLaps * 1.5
      && state.drivers.some(other => other.teamId === driver.teamId && other.driverId !== driver.driverId
        && other.status === "running" && other.pit.phase !== "ON_TRACK")) continue;
    if (state.commands.some((candidate) => candidate.type === "REQUEST_PIT" && candidate.targetDriverId === driver.driverId
      && !state.commandResults.some((result) => result.commandId === candidate.id && result.status === "executed"))) continue;
    commands.push({
      type: "REQUEST_PIT", id: `opponent:${driver.driverId}:stop:${driver.pit.stops + 1}`,
      targetDriverId: driver.driverId, issuedTick: state.tick, effectiveTick: state.tick + 1,
      source: "opponent", compound,
    });
  }
  return commands;
}
