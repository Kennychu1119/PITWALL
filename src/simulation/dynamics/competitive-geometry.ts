import { brakeAccel } from "./apex-envelope.ts";
import { heatOffsetLimit, type HeatPose, type HeatRoad } from "./heat-motion.ts";
import { reachableSpeedAt } from "./reachable-solo.ts";

/** Pure geometric helpers used only by the RC.6C `competitiveRacecraft` model.
 *  None of them relax swept-body collision or road-boundary checks. */

// A stopped car restarts, builds steering slope, and then merges at a bounded
// lateral rate. These two numbers are the physical restart contract used to
// replace RC.6B's fixed 75 m / 130 m look-ahead.
const MERGE_DELAY_MM = 6000;
const MERGE_RATE = { normal: .045, early: .035 } as const;
const MERGE_MARGIN_M = { normal: .06, early: .18 } as const;
const CENTRE_M = .7;

/** Distance (mm) a car parked at |offset| needs in order to return to the
 *  centre band once it restarts. */
export function mergeDistanceMm(offsetM: number, early = false) {
  const rate = early ? MERGE_RATE.early : MERGE_RATE.normal;
  return MERGE_DELAY_MM + Math.max(0, offsetM - CENTRE_M) / rate * 1000;
}

/** True when a parked car at `offsetM` can restart and merge inside the usable
 *  road strip. The required offset shrinks along the real merge profile instead
 *  of being held for a fixed window. */
export function mergeCorridorOpen(road: HeatRoad, sMm: number, offsetM: number, early = false) {
  const rate = early ? MERGE_RATE.early : MERGE_RATE.normal;
  const margin = early ? MERGE_MARGIN_M.early : MERGE_MARGIN_M.normal;
  const span = mergeDistanceMm(offsetM, early);
  for (let ahead = 0; ahead <= span; ahead += 5000) {
    const required = ahead <= MERGE_DELAY_MM ? offsetM
      : Math.max(CENTRE_M, offsetM - (ahead - MERGE_DELAY_MM) / 1000 * rate);
    if (heatOffsetLimit(road, sMm + ahead) < required + margin) return false;
  }
  return true;
}

/** Lateral offset an emergency stop should drift to so that the stopping run
 *  stays inside the usable strip. If the held line already fits it is kept. */
export function adaptiveTailOffset(road: HeatRoad, pose: HeatPose, grip = .9) {
  const v = pose.speedMmps / 1000;
  const decel = brakeAccel(Math.max(0, v - 3.8), grip) * .6;
  const stopMm = v * v / (2 * Math.max(4, decel)) * 1000;
  let limit = Infinity;
  for (let ahead = 0; ahead <= stopMm + 10_000; ahead += 5000) {
    limit = Math.min(limit, heatOffsetLimit(road, pose.sMm + ahead));
  }
  const bound = Math.max(0, limit * 1000 - 120);
  return Math.max(-bound, Math.min(bound, pose.dMm));
}

/** Distance (mm) of unobstructed straight-line running before the speed
 *  envelope starts to fall (the braking point). */
export function straightRunwayMm(road: HeatRoad, solver: HeatRoad["solver"], sMm: number, maxMm = 900_000) {
  const here = reachableSpeedAt(solver, sMm / 1000);
  for (let ahead = 20_000; ahead <= maxMm; ahead += 20_000) {
    if (reachableSpeedAt(solver, (sMm + ahead) / 1000) < here * .93) return ahead;
  }
  return maxMm;
}
