import type { DynamicModel, DynamicState, DynamicCondition } from "./dynamic-events.ts";
import type { RaceControlModel, RaceControlState } from "./race-control.ts";
import type { RacecraftEvent, RacecraftPolicy, RacecraftState } from "./racecraft.ts";
import type { PaceMode, RaceGap, RaceScenario, SimDriverState, SimulationState, TyreCompound } from "./simulation.ts";
import type { CorridorBattle, CorridorEvent, CorridorModel, CorridorModelVersion, DriverCorridor } from "./corridors.ts";

/** All values are invented scenario parameters, never measured F1 performance. */
export interface CompoundModel {
  readonly freshOffsetMs: number;
  readonly degradationMsPerWearLap: number;
  readonly wearSensitivityPpm: number;
  readonly maxModeledWearLaps: number;
}

export interface PaceModel {
  readonly lapOffsetMs: number;
  readonly wearMultiplierPpm: number;
}

export interface PitModel {
  readonly decisionUnits: number;
  readonly entryUnits: number;
  readonly serviceUnits: number;
  readonly exitUnits: number;
  readonly laneSpeedPpm: number;
  readonly serviceMs: number;
}

export interface OpponentPolicy {
  readonly driverId: string;
  readonly triggerWearLaps: number;
  readonly nextCompound: TyreCompound;
  readonly maxStops: number;
  readonly minRemainingLaps: number;
  /** Optional long-race, current-state cost comparison. Absent in the unchanged 8-lap model. */
  readonly longRace?: {
    readonly minimumStintLaps: number;
    readonly estimatedPitLossMs: number;
    readonly minimumGainMs: number;
    readonly preferredCompoundBiasMs: number;
  };
}

export interface StrategyScenario extends Omit<RaceScenario, "modelVersion"> {
  readonly circuit?: import("../data/circuits/registry.ts").CircuitReference;
  readonly corridorModel?: CorridorModel;
  readonly sharedPitModel?: { readonly approachUnits: number; readonly clearanceUnits: number; readonly version: 1 };
  readonly modelVersion: "variable-pace-v2" | "traffic-v3" | "competition-v4" | "race-control-v5" | "race-control-dynamic-v5" | "racecraft-v6" | "racecraft-dynamic-v6" | "dynamic-events-v7" | "dynamic-events-controlled-v7" | "dynamic-events-grid12-v7" | "dynamic-events-grid12-controlled-v7" | "dynamic-events-grid22-v7" | "dynamic-events-grid22-controlled-v7" | "dynamic-events-local22-v7" | "dynamic-events-local22-controlled-v7" | "dynamic-events-grid22-calibrated-v7" | "dynamic-events-grid22-shared-v7" | "dynamic-events-grid22-calibrated-controlled-v7" | "dynamic-events-grid22-shared-controlled-v7" | "dynamic-events-local22-calibrated-v7" | "dynamic-events-local22-shared-v7" | "dynamic-events-local22-calibrated-controlled-v7" | "dynamic-events-local22-shared-controlled-v7" | "dynamic-events-grid22-team-v8" | "dynamic-events-grid22-team-controlled-v8" | "dynamic-events-local22-team-v8" | "dynamic-events-local22-team-controlled-v8" | CorridorModelVersion;
  readonly teamPitPolicy?: { readonly version: 1; readonly decisionCooldownTicks: number; readonly deferTicks: number; readonly maximumDeferrals: number; readonly urgentWearRatioPpm: number };
  readonly dynamicModel?: DynamicModel;
  readonly racecraftPolicy?: RacecraftPolicy;
  readonly trafficModel?: TrafficModel;
  readonly raceControlModel?: RaceControlModel;
  readonly startingGrid?: StartingGridModel;
  readonly seed: number;
  readonly controlledTeamId: string;
  readonly compoundModel: Readonly<Record<TyreCompound, CompoundModel>>;
  readonly paceModel: Readonly<Record<PaceMode, PaceModel>>;
  readonly pitModel: PitModel;
  readonly opponentPolicies: readonly OpponentPolicy[];
  /** Per-driver templates allow team selection without erasing fictional strategy diversity. */
  readonly opponentPolicyTemplates?: readonly OpponentPolicy[];
}

/** Fictional qualifying data is independent of race baseline pace. */
export type StartingGridModel = {
  readonly mode: "qualifying";
  readonly qualifyingLapTimeMs: Readonly<Record<string, number>>;
  readonly variationMs: number;
  readonly spacingUnits: number;
  readonly provenance: "fictional";
} | {
  readonly mode: "explicit";
  readonly positions: Readonly<Record<string, number>>;
  readonly spacingUnits: number;
  readonly provenance: "fictional";
};

/** Fictional abstract-track units and milliseconds; never measured F1 values. */
export interface TrafficModel {
  readonly followingUnits: number;
  readonly minimumGapUnits: number;
  readonly followingPenaltyMs: number;
  readonly passingAdvantageMs: number;
  readonly defendingPaceMs: number;
  readonly zones: readonly { readonly fromUnits: number; readonly toUnits: number; readonly difficultyMs: number }[];
}

export type PitPhase = "ON_TRACK" | "PIT_REQUESTED" | "PIT_COMMITTED" | "PIT_ENTRY" | "PIT_LANE" | "PIT_WAIT" | "PIT_APPROACH" | "PIT_CLEARANCE" | "PIT_SERVICE" | "PIT_EXIT";

export interface PitStatus {
  readonly arrivalAtUs?: number;
  readonly waitingUs?: number;
  readonly operation?: Readonly<Partial<Record<"requested" | "entry" | "approach" | "queued" | "released" | "service" | "fitted" | "clearance" | "rejoin", number>>>;
  readonly phase: PitPhase;
  readonly targetCompound: TyreCompound | null;
  /** Zero-based lap index whose pit entry is assigned to the request. */
  readonly targetLap: number | null;
  readonly serviceRemainingUs: number;
  readonly stops: number;
}

export interface StrategyDriverState extends SimDriverState {
  readonly corridor?: DriverCorridor;
  readonly condition?: DynamicCondition;
  readonly racecraft?: RacecraftState;
  /** Authoritative distance in 1/1,000,000 abstract track units. */
  readonly progressSubunits: number;
  readonly tyreAgeSubunits: number;
  readonly tyreWearSubunits: number;
  readonly pit: PitStatus;
  readonly lapStartedAtUs: number;
  readonly lapTimesUs: readonly number[];
  /** Absent from historical v2 states, retained in v3 checkpoints. */
  readonly followingDriverId?: string | null;
}

export interface CommandBase {
  readonly id: string;
  readonly targetDriverId: string;
  readonly issuedTick: number;
  readonly effectiveTick: number;
  readonly source: "player" | "opponent";
}

export type RaceCommand =
  | (CommandBase & { readonly type: "SET_PACE"; readonly pace: PaceMode })
  | (CommandBase & { readonly type: "REQUEST_PIT"; readonly compound: TyreCompound });

export type AiTeamPitMode = "INDEPENDENT" | "PIT_PRIORITY" | "STAGGER_STOPS" | "ACCEPT_DOUBLE_STACK";
export interface AiTeamPitState {
  readonly mode: AiTeamPitMode;
  readonly lastDecisionTick: number;
  readonly deferredDriverId: string | null;
  readonly deferUntilTick: number;
  readonly deferrals: number;
}

export interface CommandResult {
  readonly commandId: string;
  readonly status: "accepted" | "executed" | "rejected";
  readonly reason: string | null;
  readonly atTick: number;
}

export type StrategyEvent =
  | CorridorEvent
  | { readonly type: "ai-team-pit"; readonly teamId: string; readonly driverId: string; readonly teammateId: string; readonly mode: AiTeamPitMode; readonly reason: string; readonly commandId: string | null; readonly tick: number; readonly atUs: number }
  | { readonly type: "pit-box"; readonly action: "occupied" | "queued" | "service-start" | "service-complete" | "released" | "double-stack-completed"; readonly driverId: string; readonly teamId: string; readonly tick: number; readonly atUs: number; readonly waitingUs: number }
  | RacecraftEvent
  | { readonly type: "command-accepted" | "command-executed"; readonly commandId: string; readonly driverId: string; readonly tick: number; readonly atUs: number }
  | { readonly type: "command-rejected"; readonly commandId: string; readonly driverId: string; readonly reason: string; readonly tick: number; readonly atUs: number }
  | { readonly type: "pace-applied"; readonly commandId: string; readonly driverId: string; readonly from: PaceMode; readonly to: PaceMode; readonly compound: TyreCompound; readonly tyreWearSubunits: number; readonly beforeLapTimeMs: number; readonly afterLapTimeMs: number; readonly beforeWearPerLapSubunits: number; readonly afterWearPerLapSubunits: number; readonly tick: number; readonly atUs: number }
  | { readonly type: "pit-phase"; readonly driverId: string; readonly phase: PitPhase; readonly tick: number; readonly atUs: number; readonly positionAtTickEnd?: number }
  | { readonly type: "tyre-fitted"; readonly driverId: string; readonly from: TyreCompound; readonly to: TyreCompound; readonly lap: number; readonly oldTyreAgeSubunits: number; readonly oldTyreWearSubunits: number; readonly beforeLapTimeMs: number; readonly afterLapTimeMs: number; readonly tick: number; readonly atUs: number }
  | { readonly type: "lap-time"; readonly driverId: string; readonly lap: number; readonly durationUs: number; readonly compound: TyreCompound; readonly paceMode: PaceMode; readonly tyreAgeSubunits: number; readonly tyreWearSubunits: number; readonly tick: number; readonly atUs: number }
  | { readonly type: "gap-sample"; readonly driverId: string; readonly aheadDriverId: string | null; readonly gap: RaceGap; readonly gateSequence: number; readonly tick: number; readonly atUs: number }
  | { readonly type: "position-change"; readonly driverId: string; readonly from: number; readonly to: number; readonly tick: number; readonly atUs: number }
  | { readonly type: "traffic-entered" | "traffic-cleared"; readonly driverId: string; readonly aheadDriverId: string; readonly gapSubunits: number; readonly tick: number; readonly atUs: number }
  | { readonly type: "overtake-opportunity" | "overtake-completed"; readonly driverId: string; readonly aheadDriverId: string; readonly gapSubunits: number; readonly attackerLapTimeMs: number; readonly defenderLapTimeMs: number; readonly positionGained: boolean; readonly tick: number; readonly atUs: number };

export interface StrategyState extends Omit<SimulationState, "scenario" | "drivers"> {
  readonly corridorBattles?: readonly CorridorBattle[];
  readonly aiTeamPit?: Readonly<Record<string, AiTeamPitState>>;
  readonly pitBoxes?: Readonly<Record<string, { readonly occupantId: string | null; readonly queue: readonly string[] }>>;
  readonly scenario: StrategyScenario;
  readonly dynamic?: DynamicState;
  readonly raceControl?: RaceControlState;
  readonly drivers: readonly StrategyDriverState[];
  /** Every submission, including rejected payloads, in original order for replay/audit. */
  readonly submittedCommands: readonly RaceCommand[];
  /** Accepted commands in execution order. */
  readonly commands: readonly RaceCommand[];
  readonly commandResults: readonly CommandResult[];
  readonly strategyEvents: readonly StrategyEvent[];
}
