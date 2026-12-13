import {
  DYNAMICS_TICK_MS, soloMotionLimits, stepSoloDynamics,
  type SoloControl, type SoloDynamics, type SoloState,
} from "./solo-dynamics.ts";

export interface TrajectoryKnot {
  readonly atMs: number;
  readonly stationMm: number;
  readonly lateralMm: number;
  readonly speedMmps: number;
  readonly accelerationMmps2: number;
  readonly availableDriveMmps2: number;
  readonly availableBrakeMmps2: number;
  readonly curvaturePerMetre: number;
  readonly halfWidthMm: number;
  readonly cornerLimitMmps: number;
}

export type CandidateIntent = "follow" | "attack-left" | "attack-right" | "defend" | "yield" | "abort";

/** Stable slot is identity-independent and supplies the final arbitration tie-break. */
export interface PlanningVehicle {
  readonly stableSlot: number;
  readonly model: SoloDynamics;
  readonly state: SoloState;
  readonly lengthMm: number;
  readonly widthMm: number;
}

export interface CandidateTrajectory {
  readonly stableSlot: number;
  readonly intent: CandidateIntent;
  readonly knots: readonly TrajectoryKnot[]; // common clock, unwrapped station
}

export interface PlanningSnapshot {
  readonly tick: number;
  readonly vehicles: readonly PlanningVehicle[];
  readonly previousPredictions: readonly CandidateTrajectory[];
}

export interface TrajectorySafetyResult {
  readonly safe: boolean;
  readonly firstUnsafeAtMs: number | null;
  readonly reason: "track-bounds" | "combined-force" | "vehicle-overlap" | "no-safe-continuation" | null;
}

/** Phase 5D.2 implementations shall operate on a shared start-of-tick snapshot. */
export interface CandidateGenerator {
  candidates(snapshot: PlanningSnapshot, vehicle: PlanningVehicle, horizonMs: number): readonly CandidateTrajectory[];
}

export interface PredictedOccupancyCheck {
  verify(candidate: CandidateTrajectory, vehicle: PlanningVehicle,
    neighbours: readonly { vehicle: PlanningVehicle; prediction: CandidateTrajectory }[]): TrajectorySafetyResult;
}

/** The real 5D.1 implementation: repeat the kernel at fixed d for a short horizon. */
export function forecastSoloHold(model: SoloDynamics, start: SoloState, controls: readonly SoloControl[]): readonly TrajectoryKnot[] {
  if (controls.length > 30) throw new Error("Solo forecast exceeds three seconds");
  let state = start;
  const knots: TrajectoryKnot[] = [];
  function sample(atMs: number) {
    const limits = soloMotionLimits(model, state.stationMm, state.speedMmps);
    knots.push({
      atMs, stationMm: state.stationMm, lateralMm: state.lateralMm, speedMmps: state.speedMmps,
      accelerationMmps2: state.accelerationMmps2, availableDriveMmps2: limits.availableDriveMmps2,
      availableBrakeMmps2: limits.availableBrakeMmps2, curvaturePerMetre: limits.curvature,
      halfWidthMm: limits.halfWidthMm, cornerLimitMmps: limits.cornerLimitMmps,
    });
  }
  sample(0);
  controls.forEach((control, index) => {
    state = stepSoloDynamics(model, state, control);
    sample((index + 1) * DYNAMICS_TICK_MS);
  });
  return knots;
}
