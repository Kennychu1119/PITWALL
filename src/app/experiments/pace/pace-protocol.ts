import type { PaceMode } from "@/domain/simulation";
import type { PaceEntry, paceTelemetry } from "@/simulation/dynamics/pace-heat";
import type { TyreConfig, tyreTelemetry } from "@/simulation/dynamics/tyre-heat";
import type { HeatSetup, heatClassification } from "@/simulation/dynamics/physical-heat";
import type { Stats } from "../recovery/recovery-protocol";
import type { hybridTelemetry } from "@/simulation/dynamics/hybrid-heat";
import type { EnergyMode } from "@/simulation/dynamics/hybrid-energy";
import type { TyreCompound } from "@/domain/simulation";
import type { physicalPitTelemetry, PitPerformance } from "@/simulation/dynamics/physical-pit-heat";
import type { EventFixture } from "@/simulation/dynamics/dynamic-race-control";
import type { dynamicTelemetry, EventPerformance, DynamicVersion } from "@/simulation/dynamics/dynamic-race-heat";
import type { UnifiedRaceView } from "./unified-timing";

export type PaceBoot = { geometry: string; setup: HeatSetup; teamId: string; slot: string; tyres?: Partial<TyreConfig>; hybrid?: boolean;
  hybridRecovery?: boolean; physicalPit?: boolean; events?: { fixture: EventFixture; seed: number; version?: DynamicVersion }; unified?: boolean };
export type PlaybackMode = "Live" | "Replay" | "Branch";
export type ArchiveAction = "Save" | "Load" | "Load branch" | "Replay" | "Replay branch" | "Branch" | "Verify" | "Restart race";
export type PaceRequest =
  | ({ type: "init" } & PaceBoot)
  | { type: "pace"; requestId: number; driverId: string; pace: PaceMode }
  | { type: "energy"; driverId: string; mode: EnergyMode }
  | { type: "pit"; driverId: string; compound: TyreCompound | null }
  | { type: "play"; rate: number; limit: number }
  | { type: "pause" }
  | { type: "archive"; action: ArchiveAction };

export type PaceView = {
  tick: number; finished: boolean; mode: PlaybackMode; replayEnd: number | null;
  drivers: (ReturnType<typeof paceTelemetry>[number] & {
    tyre?: ReturnType<typeof tyreTelemetry>[number]["tyre"];
    energy?: ReturnType<typeof hybridTelemetry>[number]["energy"];
  })[];
  rows: (ReturnType<typeof heatClassification>[number] & { retired?: boolean })[];
  cars?: { id: string; x: number; y: number; headingRad?: number }[];
  recovery?: { id: string; phase: string }[];
  pit?: ReturnType<typeof physicalPitTelemetry>;
  raceControl?: ReturnType<typeof dynamicTelemetry>;
  unified?: UnifiedRaceView;
  sentAt?: number;
};
export type PlaybackMeasurement = {
  rate: number; startTick: number; endTick: number; elapsedMs: number; backlog: number; ticks: Stats;
  resource?: { ms: number; cars: number; viewBytes: number };
  pit?: Omit<PitPerformance, "clock">;
  events?: Omit<EventPerformance, "clock">;
};
export type PaceReply =
  | { type: "ready" | "view"; view: PaceView }
  | { type: "receipt"; requestId: number; entry: PaceEntry; processingMs: number }
  | { type: "stopped"; view: PaceView; measurement: PlaybackMeasurement }
  | { type: "archive"; action: ArchiveAction; tick: number; digest?: string; elapsedMs: number; view?: PaceView }
  | { type: "error"; message: string; requestId?: number; archive?: ArchiveAction };
