import type { PaceMode, TyreCompound } from "../../domain/simulation.ts";
import type { StrategyDriverState, StrategyScenario } from "../../domain/strategy.ts";
import { DISTANCE_SCALE } from "./fixed-progress.ts";

const PPM = 1_000_000;

/** Wear is an effective distance, independent of actual tyre age. */
export function wearForDistance(
  scenario: StrategyScenario, compound: TyreCompound, pace: PaceMode, distanceSubunits: number,
): number {
  const compoundPpm = scenario.compoundModel[compound].wearSensitivityPpm;
  const pacePpm = scenario.paceModel[pace].wearMultiplierPpm;
  return Number(BigInt(distanceSubunits) * BigInt(compoundPpm) * BigInt(pacePpm) / BigInt(PPM * PPM));
}

export function tyreDegradationMs(driver: StrategyDriverState, scenario: StrategyScenario): number {
  const tyre = scenario.compoundModel[driver.compound];
  const wearCap = tyre.maxModeledWearLaps * scenario.lapUnits * DISTANCE_SCALE;
  return Number(
    BigInt(Math.min(driver.tyreWearSubunits, wearCap)) * BigInt(tyre.degradationMsPerWearLap) /
    BigInt(scenario.lapUnits * DISTANCE_SCALE),
  );
}

export function effectiveLapTimeMs(driver: StrategyDriverState, scenario: StrategyScenario): number {
  const tyre = scenario.compoundModel[driver.compound];
  const degradation = tyreDegradationMs(driver, scenario);
  const base = driver.baselineLapTimeMs + tyre.freshOffsetMs + degradation + scenario.paceModel[driver.paceMode].lapOffsetMs;
  return scenario.dynamicModel ? Math.max(100, base + (driver.condition?.variationMs ?? 0) + (driver.condition?.active.reduce((sum, effect) => sum + effect.lapPenaltyMs, 0) ?? 0)) : base;
}

/** Wear added over one lap-equivalent distance at current tyre wear, respecting the model cap. */
export function modeledWearPerLapSubunits(driver: StrategyDriverState, scenario: StrategyScenario, pace: PaceMode): number {
  const lapSubunits = scenario.lapUnits * DISTANCE_SCALE;
  const cap = scenario.compoundModel[driver.compound].maxModeledWearLaps * lapSubunits;
  return Math.min(Math.max(0, cap - driver.tyreWearSubunits),
    wearForDistance(scenario, driver.compound, pace, lapSubunits));
}
