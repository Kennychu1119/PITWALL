import type { CautionEvent } from "./race-control.ts";

export type IncidentKind = "SMALL_ERROR" | "MODERATE_ERROR" | "TEMPORARY_FAULT" | "PERSISTENT_FAULT" | "RETIREMENT";
export interface IncidentInput {
  readonly id: string;
  readonly driverId: string;
  readonly kind: IncidentKind;
  readonly tick: number;
  readonly durationTicks: number | null;
  readonly lapPenaltyMs: number;
}
export interface DynamicModel {
  readonly version: 1;
  readonly mode: "CONTROLLED" | "DYNAMIC";
  readonly seed: number;
  readonly exposureTicks: number;
  readonly variationTicks: number;
  readonly variationMs: number;
  readonly consistencyPpm: Readonly<Record<string, number>>;
  readonly ratesPerVehicleHourPpm: Readonly<Record<IncidentKind, number>>;
  readonly effects: Readonly<Record<IncidentKind, { readonly lapPenaltyMs: number; readonly durationTicks: number | null }>>;
  readonly hazards: readonly { readonly fromUnits: number; readonly toUnits: number; readonly response: "LOCAL_YELLOW" | "VSC" | "SC"; readonly clearanceTicks: number }[];
  readonly manifest: readonly IncidentInput[];
  readonly provenance: "fictional";
}
export interface DynamicCondition {
  readonly variationMs: number;
  readonly variationIndex: number;
  readonly active: readonly (IncidentInput & { readonly endTick: number | null })[];
  readonly retiredTick: number | null;
}
export interface DynamicEvent {
  readonly id: string;
  readonly inputId: string;
  readonly tick: number;
  readonly driverId: string;
  readonly kind: IncidentKind;
  readonly transition: "ACTIVE" | "RESOLVED" | "INELIGIBLE" | "HAZARD_CLEARED";
  readonly lapPenaltyMs: number;
  readonly endTick: number | null;
  readonly locationUnits: number;
  readonly cautionId: string | null;
}
export interface DynamicState {
  readonly nextInput: number;
  readonly events: readonly DynamicEvent[];
  readonly cautions: readonly CautionEvent[];
}
