import type { PaceMode } from "./simulation.ts";

export type RacecraftMode = "CRUISE" | "ATTACK" | "DEFEND" | "CONSERVE" | "RECOVER" | "COUNTERATTACK";

/** Fictional policy v1; decision thresholds, never additional performance bonuses. */
export interface RacecraftPolicy {
  readonly version: 1;
  readonly provenance: "fictional";
  readonly evaluationTicks: number;
  readonly minimumActionTicks: number;
  readonly maximumPushTicks: number;
  readonly cooldownTicks: number;
  readonly attackGapUnits: number;
  readonly defendGapUnits: number;
  readonly disengageGapUnits: number;
  readonly zoneApproachUnits: number;
  readonly minimumAdvantageMs: number;
  readonly defendThreatMs: number;
  readonly maximumAttackDegradationMs: number;
  readonly conserveEntryDegradationMs: number;
  readonly conserveExitDegradationMs: number;
  readonly extraWearBudgetPpm: number;
  readonly counterattackTicks: number;
}

/** Only present on autonomous drivers in v6. All timers use simulation ticks. */
export interface RacecraftState {
  readonly mode: RacecraftMode;
  readonly sinceTick: number;
  readonly lastDecisionTick: number;
  readonly cooldownUntilTick: number;
  readonly targetDriverId: string | null;
  readonly startingAgeSubunits: number;
  readonly startingWearSubunits: number;
  readonly reason: string;
}

export interface RacecraftEvent {
  readonly type: "ai-decision";
  readonly driverId: string;
  readonly from: RacecraftMode;
  readonly to: RacecraftMode;
  readonly pace: PaceMode;
  readonly targetDriverId: string | null;
  readonly reason: string;
  readonly commandId: string | null;
  readonly gapUnits: number | null;
  readonly advantageMs: number | null;
  readonly tick: number;
  readonly atUs: number;
}
