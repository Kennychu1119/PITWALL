import { CORRIDOR_MODEL_VERSIONS } from "../../domain/corridors.ts";
import { cautionRestricted } from "./race-control.ts";
import type { StrategyDriverState, StrategyScenario, StrategyState } from "../../domain/strategy.ts";
import { DISTANCE_SCALE } from "./fixed-progress.ts";
import { effectiveLapTimeMs } from "./pace-model.ts";

export interface TrafficPlan {
  readonly aheadDriverId: string;
  readonly gapSubunits: number;
  readonly attackerLapTimeMs: number;
  readonly defenderLapTimeMs: number;
  readonly mayPass: boolean;
  readonly penaltyMs: number;
  readonly clearances?: readonly {
    readonly driverId: string;
    readonly gapSubunits: number;
  }[];
}

export function onMainRoute(driver: StrategyDriverState): boolean {
  return driver.status === "running" && ["ON_TRACK", "PIT_REQUESTED", "PIT_COMMITTED"].includes(driver.pit.phase);
}

/** Circular physical separation, independent of classification and lap deficit. */
export function physicalGapSubunits(behind: StrategyDriverState, ahead: StrategyDriverState, scenario: StrategyScenario): number {
  const lap = scenario.lapUnits * DISTANCE_SCALE;
  return ((ahead.progressSubunits - behind.progressSubunits) % lap + lap) % lap;
}

/** Decisions use the beginning of this fixed tick only. No future event access. */
export function trafficPlans(
  state: StrategyState,
  separated?: ReadonlyMap<string, string>,
  lanePeers?: ReadonlyMap<string, ReadonlySet<string>>,
): Readonly<Record<string, TrafficPlan>> {
  if (!["traffic-v3", "competition-v4", "race-control-v5", "race-control-dynamic-v5", "racecraft-v6", "racecraft-dynamic-v6", "dynamic-events-v7", "dynamic-events-controlled-v7", "dynamic-events-grid12-v7", "dynamic-events-grid12-controlled-v7", "dynamic-events-grid22-v7", "dynamic-events-grid22-controlled-v7", "dynamic-events-local22-v7", "dynamic-events-local22-controlled-v7", "dynamic-events-grid22-calibrated-v7", "dynamic-events-grid22-shared-v7", "dynamic-events-grid22-calibrated-controlled-v7", "dynamic-events-grid22-shared-controlled-v7", "dynamic-events-local22-calibrated-v7", "dynamic-events-local22-shared-v7", "dynamic-events-local22-calibrated-controlled-v7", "dynamic-events-local22-shared-controlled-v7", "dynamic-events-grid22-team-v8", "dynamic-events-grid22-team-controlled-v8", "dynamic-events-local22-team-v8", "dynamic-events-local22-team-controlled-v8", ...CORRIDOR_MODEL_VERSIONS].includes(state.scenario.modelVersion) || !state.scenario.trafficModel) return {};
  const model = state.scenario.trafficModel;
  const active = state.drivers.filter(onMainRoute);
  const plans: Record<string, TrafficPlan> = {};
  const corridorVersion = state.scenario.corridorModel?.version;
  const packRacing = corridorVersion === 4 || corridorVersion === 5;
  const balanced = packRacing || state.scenario.corridorModel?.version === 3;
  const phase = state.raceControl?.phase;
  const restrictedField = phase && phase !== "GREEN" && (!balanced || phase !== "LOCAL_YELLOW");
  const range = (restrictedField ? state.scenario.lapUnits : model.followingUnits) * DISTANCE_SCALE;
  const lapTimes = new Map(active.map(car => [car.driverId, effectiveLapTimeMs(car, state.scenario)]));
  const overlapOrder = state.corridorBattles && new Map(state.corridorBattles.map(pair => pair.outcome === "PASS"
    ? [pair.defenderId, pair.attackerId] : [pair.attackerId, pair.defenderId]));
  const aheadAtTie = (attacker: StrategyDriverState, other: StrategyDriverState) => {
    if (overlapOrder?.get(attacker.driverId) === other.driverId) return true;
    if (overlapOrder?.get(other.driverId) === attacker.driverId) return false;
    return other.gridPosition < attacker.gridPosition;
  };
  for (const attacker of active) {
    const partner = separated?.get(attacker.driverId);
    const peers = lanePeers?.get(attacker.driverId);
    let nearest: StrategyDriverState | undefined;
    let distance = range;
    for (const other of active) {
      if (other === attacker || other.driverId === partner || peers?.has(other.driverId)) continue;
      const gap = physicalGapSubunits(attacker, other, state.scenario);
      if (gap > distance || (gap === 0 && !aheadAtTie(attacker, other))) continue;
      if (nearest && gap === distance && (gap === 0
        ? other.gridPosition <= nearest.gridPosition : other.driverId.localeCompare(nearest.driverId) >= 0)) continue;
      nearest = other;
      distance = gap;
    }
    if (!nearest) continue;
    const own = lapTimes.get(attacker.driverId)!;
    const ahead = lapTimes.get(nearest.driverId)!;
    const progressUnits = attacker.lapProgressUnits;
    const zone = model.zones.find((item) => progressUnits >= item.fromUnits && progressUnits < item.toUnits);
    const restricted = cautionRestricted(state, attacker);
    const defending = !packRacing || state.scenario.circuit?.id === "monaco" || nearest.racecraft?.mode === "DEFEND";
    const threshold = model.passingAdvantageMs + (defending ? model.defendingPaceMs : 0);
    const mayPass = !separated && !restricted && !cautionRestricted(state, nearest) && !!zone && ahead - own >= threshold + zone.difficultyMs;
    // At the outer edge of the following window, a small speed difference
    // should still close in clear air. Full drag applies at the safety gap.
    const drag = balanced ? Math.round(model.followingPenaltyMs * Math.min(1, (range - distance)
      / (range - model.minimumGapUnits * DISTANCE_SCALE || 1))) : model.followingPenaltyMs;
    plans[attacker.driverId] = { aheadDriverId: nearest.driverId, gapSubunits: distance,
      attackerLapTimeMs: own, defenderLapTimeMs: ahead, mayPass,
      penaltyMs: mayPass || restricted ? 0 : drag,
      // In green traffic a slower, slightly farther car can become the stricter
      // constraint during the tick. Only the established lateral partner is exempt.
      ...(packRacing && separated && !restrictedField ? { clearances: active.flatMap(other => {
        if (other === attacker || other === nearest || other.driverId === partner || peers?.has(other.driverId)) return [];
        const gap = physicalGapSubunits(attacker, other, state.scenario);
        return gap <= range && (gap > 0 || aheadAtTie(attacker, other))
          ? [{ driverId: other.driverId, gapSubunits: gap }] : [];
      }) } : {}),
    };
  }
  return plans;
}
