import type { PaceMode, TyreCompound } from "../../domain/simulation.ts";
import type { StrategyScenario } from "../../domain/strategy.ts";

export interface LegacyStrategyPlan {
  readonly schemaVersion: 1;
  readonly driverId: string;
  /** Starting compound is inherited from the configured scenario, never copied into a mutable plan. */
  readonly startingPace: PaceMode;
  readonly paceChanges: readonly { readonly lap: number; readonly pace: PaceMode }[];
  /** One stop is supported in v1; an array leaves room for later versions. */
  readonly pitStops: readonly { readonly lap: number; readonly compound: TyreCompound }[];
}

export interface PlannedStop {
  readonly targetDriverId: string;
  readonly lap: number;
  readonly compound: TyreCompound;
}

export interface StrategyPlan extends Omit<LegacyStrategyPlan, "schemaVersion" | "pitStops"> {
  readonly schemaVersion: 2;
  /** Ordered, never silently sorted. This editor supports at most two stops. */
  readonly pitStops: readonly PlannedStop[];
}

/** Explicit, non-mutating migration. Version 1 retains its one-stop constraint. */
export function migrateStrategyPlan(plan: LegacyStrategyPlan): StrategyPlan {
  if (plan.schemaVersion !== 1 || !Array.isArray(plan.pitStops) || plan.pitStops.length > 1) {
    throw new Error("Plan version 1 supports at most one planned stop");
  }
  return { ...structuredClone(plan), schemaVersion: 2,
    pitStops: plan.pitStops.map((stop) => ({ ...stop, targetDriverId: plan.driverId })) };
}

const PACES: readonly PaceMode[] = ["PUSH", "BALANCED", "MANAGE"];
const COMPOUNDS: readonly TyreCompound[] = ["soft", "medium", "hard"];

export function defaultStrategyPlan(driverId: string, raceLaps: number, pitLap: number | null): StrategyPlan {
  return { schemaVersion: 2, driverId, startingPace: "BALANCED", paceChanges: [],
    pitStops: pitLap === null ? [] : [{ targetDriverId: driverId, lap: Math.max(1, Math.min(raceLaps - 1, pitLap)), compound: "hard" }] };
}

/** All validation is against the exact configured race scenario used by both alternatives. */
export function validateStrategyPlan(plan: StrategyPlan, scenario: StrategyScenario): void {
  if (plan.schemaVersion !== 2) throw new Error("Unsupported strategy plan version; migrate version 1 explicitly");
  const driver = scenario.entries.find((entry) => entry.driverId === plan.driverId);
  if (!driver) throw new Error("Strategy driver is absent from this scenario");
  if (driver.teamId !== scenario.controlledTeamId) throw new Error("Strategy driver is outside the managed team");
  if (!PACES.includes(plan.startingPace)) throw new Error("Invalid starting pace");
  if (!Array.isArray(plan.paceChanges) || !Array.isArray(plan.pitStops)) throw new Error("Invalid strategy schedule");
  if (plan.pitStops.length > 2) throw new Error("Plan version 2 supports at most two planned stops");
  const usedLaps = new Set<number>();
  for (const change of plan.paceChanges) {
    if (!Number.isSafeInteger(change.lap) || change.lap < 2 || change.lap > scenario.raceLaps) {
      throw new Error(`Pace-change lap must be between 2 and ${scenario.raceLaps}`);
    }
    if (!PACES.includes(change.pace)) throw new Error("Invalid pace change");
    if (usedLaps.has(change.lap)) throw new Error("Duplicate pace-change lap");
    usedLaps.add(change.lap);
  }
  let previousLap = 0;
  for (const stop of plan.pitStops) {
    if (!Number.isSafeInteger(stop.lap) || stop.lap < 1 || stop.lap >= scenario.raceLaps) {
      throw new Error(`Pit lap must be between 1 and ${scenario.raceLaps - 1}`);
    }
    if (!COMPOUNDS.includes(stop.compound)) throw new Error("Invalid replacement compound");
    if (stop.targetDriverId !== plan.driverId) throw new Error("Stop target must match the selected managed driver");
    if (stop.lap <= previousLap) throw new Error("Pit stops must have unique, ascending laps");
    previousLap = stop.lap;
  }
}
