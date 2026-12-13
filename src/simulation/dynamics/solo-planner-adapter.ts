import { brakingLimitAt, soloMotionLimits, type SoloControl } from "./solo-dynamics.ts";
import { forecastSoloHold, type PlanningVehicle } from "./trajectory-contract.ts";
import type { PlannerPose } from "./planner-motion.ts";

/** Read-only integration seam. V1 solo can forecast one fixed-offset line.
 * Variable-offset rollout and executing the planner's controls are 5D.2B work. */
export function adaptSoloForPlanner({ stableSlot, model, state, lengthMm, widthMm }: PlanningVehicle) {
  if (state.modelFingerprint !== model.fingerprint) throw new Error("Incompatible solo planner input");
  function toReferencePose(stationMm: number, lateralMm: number, groundSpeedMmps: number): PlannerPose {
    const { pathRatio } = soloMotionLimits(model, stationMm, groundSpeedMmps);
    return { stationMm, lateralMm, speedMmps: Math.round(groundSpeedMmps / pathRatio), lateralMmps: 0 };
  }
  return {
    slot: stableSlot, tick: state.tick, lengthMm, widthMm, dynamicsFingerprint: model.fingerprint,
    pose: toReferencePose(state.stationMm, state.lateralMm, state.speedMmps),
    limitsAt(stationMm: number, groundSpeedMmps: number) {
      return { ...soloMotionLimits(model, stationMm, groundSpeedMmps),
        reachableGroundSpeedMmps: brakingLimitAt(model, stationMm) };
    },
    predictHold(controls: readonly SoloControl[]) {
      return forecastSoloHold(model, state, controls).map(knot => ({
        ...toReferencePose(knot.stationMm, knot.lateralMm, knot.speedMmps),
        tick: state.tick + knot.atMs / 100,
        groundSpeedMmps: knot.speedMmps,
      }));
    },
  };
}
