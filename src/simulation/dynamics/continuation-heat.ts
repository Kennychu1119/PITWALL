import { advanceExitHeat, createExitHeat, needsExit, saveExitHeat, type ExitAudit, type ExitHeat } from "./exit-heat.ts";
import { poseAt, rollout, type HeatAudit, type HeatMetrics, type HeatPlan, type HeatSetup } from "./physical-heat.ts";
import type { HeatRoad, HeatVehicle } from "./heat-motion.ts";
import type { PhysicalTrack } from "./physical-track.ts";
import type { RacecraftCost } from "./racecraft-heat.ts";

export const CONTINUATION_HEAT_VERSION = "frenet-physical-heat-5.0.0";

export interface ContinuationHeat {
  readonly model: typeof CONTINUATION_HEAT_VERSION;
  readonly exit: ExitHeat;
}

export interface ContinuationAudit extends ExitAudit {
  fallbackAttempts?: number;
  exitSafeFallbacks?: number;
  executedFallbacks?: number;
}

/** Recompute only the emergency braking tail of an otherwise admissible
 * attack prefix. The caller still checks exit admission and the whole sweep. */
export function centerBrakingTail(road: HeatRoad, car: HeatVehicle, plan: HeatPlan, driveTicks: number,
  metrics?: HeatMetrics): HeatPlan | null {
  if (driveTicks > plan.spans.length) return null;
  const at = plan.tick + driveTicks;
  const tail = rollout(road, car, poseAt(plan, at), [], at, "abort", 0, metrics, 0, false, undefined, true);
  if (!tail || driveTicks + tail.spans.length > 95 || Math.abs(tail.still.end.dMm) > 700) return null;
  return { ...plan, spans: [...plan.spans.slice(0, driveTicks), ...tail.spans],
    still: tail.still, maxHalfS: Math.max(plan.maxHalfS, tail.maxHalfS) };
}

export function advanceContinuationHeat(run: ContinuationHeat, metrics?: HeatMetrics, observe?: HeatAudit,
  cost?: RacecraftCost, audit?: ContinuationAudit): ContinuationHeat {
  const { road, setup } = run.exit.heat;
  const alternatives = audit && new Set<HeatPlan>();
  const exit = advanceExitHeat(run.exit, metrics, observe, cost, audit, (slot, plan, drive) => {
    if (audit) audit.fallbackAttempts = (audit.fallbackAttempts ?? 0) + 1;
    const repaired = centerBrakingTail(road, setup.vehicles[slot], plan, drive, metrics);
    if (repaired && !needsExit(road, repaired, setup.vehicles[slot].energy?.earlyExitReservation)) {
      alternatives?.add(repaired);
      if (audit) audit.exitSafeFallbacks = (audit.exitSafeFallbacks ?? 0) + 1;
    }
    return repaired;
  });
  if (audit && alternatives?.size) {
    const selected = exit.heat.drivers.filter(d => alternatives.has(d.plan)).length;
    audit.executedFallbacks = (audit.executedFallbacks ?? 0) + selected;
  }
  return exit === run.exit ? run : { model: CONTINUATION_HEAT_VERSION, exit };
}

export function createContinuationHeat(track: PhysicalTrack, setup: HeatSetup): ContinuationHeat {
  return { model: CONTINUATION_HEAT_VERSION, exit: createExitHeat(track, setup) };
}

export function saveContinuationHeat(run: ContinuationHeat): string {
  return JSON.stringify({ version: CONTINUATION_HEAT_VERSION, exit: JSON.parse(saveExitHeat(run.exit)) });
}

export function restoreContinuationHeat(track: PhysicalTrack, json: string): ContinuationHeat {
  if (json.length > 2_000_000) throw new Error("Continuation checkpoint size exceeded");
  const data = JSON.parse(json);
  const heat = data?.exit?.state?.heat;
  if (data?.version !== CONTINUATION_HEAT_VERSION || heat?.geometryHash !== track.sha256 ||
    !Number.isSafeInteger(heat?.tick) || heat.tick < 0 || heat.tick > 60_000) throw new Error("Incompatible continuation checkpoint");
  let run = createContinuationHeat(track, heat.setup);
  while (run.exit.heat.tick < heat.tick) {
    const next = advanceContinuationHeat(run);
    if (next === run) throw new Error("Continuation checkpoint extends past completion");
    run = next;
  }
  if (saveContinuationHeat(run) !== JSON.stringify(data)) throw new Error("Continuation checkpoint mismatch");
  return run;
}
