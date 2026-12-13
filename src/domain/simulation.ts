import type { RosterReference } from "./roster.ts";

export type TyreCompound = "soft" | "medium" | "hard";
export type PaceMode = "PUSH" | "BALANCED" | "MANAGE";

export interface PerformanceProvenance {
  readonly kind: "fictional" | "measured" | "derived";
  readonly source: string;
  readonly version: string;
  readonly notes: string;
}

export interface ScenarioEntry {
  readonly driverId: string;
  readonly teamId: string;
  readonly gridPosition: number;
  readonly baselineLapTimeMs: number;
  readonly startingCompound: TyreCompound;
  readonly performanceProvenance: PerformanceProvenance;
}

export interface RaceScenario {
  readonly schemaVersion: 1;
  readonly modelVersion: "constant-pace-v1";
  readonly id: string;
  readonly version: string;
  readonly dataStatus: "fictional";
  readonly roster: RosterReference;
  readonly raceLaps: number;
  readonly timestepMs: 100;
  readonly lapUnits: 1000000;
  /** Ascending gate distances, with the last gate at lapUnits (the finish line). */
  readonly timingGates: readonly number[];
  readonly finishRule: "next-line-after-chequered";
  readonly entries: readonly ScenarioEntry[];
}

export interface GateCrossing {
  /** Absolute gate number: 1..N; never wraps with the lap. */
  readonly sequence: number;
  readonly gateIndex: number;
  readonly lap: number;
  readonly atUs: number;
  readonly sectorTimeUs: number;
}

export interface SimDriverState {
  readonly driverId: string;
  readonly teamId: string;
  readonly gridPosition: number;
  readonly baselineLapTimeMs: number;
  readonly completedLaps: number;
  readonly lapProgressUnits: number;
  readonly totalProgressUnits: number;
  /** Remainder numerator with baselineLapTimeMs as denominator. */
  readonly progressRemainder: number;
  /** Zero-based sector currently occupied; resets to zero at the finish line. */
  readonly sectorIndex: number;
  readonly timing: readonly GateCrossing[];
  readonly compound: TyreCompound;
  readonly tyreAgeUnits: number;
  readonly paceMode: PaceMode;
  readonly status: "running" | "finished" | "retired";
  readonly finishAtUs: number | null;
}

export type RaceEventPayload =
  | { readonly type: "race-started" }
  | { readonly type: "timing-gate"; readonly driverId: string; readonly crossing: GateCrossing }
  | { readonly type: "lap-completed"; readonly driverId: string; readonly completedLaps: number }
  | { readonly type: "chequered"; readonly driverId: string }
  | { readonly type: "driver-finished"; readonly driverId: string; readonly completedLaps: number }
  | { readonly type: "race-completed"; readonly classification: readonly string[] };

export type RaceEvent = RaceEventPayload & {
  readonly sequence: number;
  readonly tick: number;
  readonly atUs: number;
};

export interface SimulationState {
  readonly outputKind: "simplified-simulation";
  readonly scenario: RaceScenario;
  readonly tick: number;
  readonly elapsedMs: number;
  readonly status: "running" | "chequered" | "completed";
  readonly chequeredAtUs: number | null;
  readonly winnerId: string | null;
  readonly completedAtUs: number | null;
  readonly drivers: readonly SimDriverState[];
  readonly events: readonly RaceEvent[];
}

export type RaceGap =
  | { readonly kind: "leader" }
  | { readonly kind: "laps"; readonly laps: number }
  | {
      readonly kind: "time";
      readonly deltaUs: number;
      readonly gateSequence: number;
      readonly leaderCrossedAtUs: number;
      readonly driverCrossedAtUs: number;
      readonly source: "timing-gate";
      /** A historical gate measurement, only an approximation of the current gap. */
      readonly approximate: true;
    }
  | { readonly kind: "unavailable"; readonly reason: "no-common-gate" | "order-changed-since-gate" | "retired" };

export interface ClassifiedDriver {
  readonly position: number;
  readonly driverId: string;
  readonly teamId: string;
  readonly completedLaps: number;
  readonly lapsDown: number;
  readonly finishAtUs: number | null;
  readonly gapToWinnerUs: number | null;
}
