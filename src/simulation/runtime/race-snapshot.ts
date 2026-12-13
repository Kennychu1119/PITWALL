import { yellowInterval } from "../engine/race-control.ts";
import { getBattleTelemetry, type BattleTelemetry } from "../engine/battle-telemetry.ts";
import type { PaceMode, RaceEvent, RaceGap, TyreCompound } from "../../domain/simulation.ts";
import type { CommandResult, PitModel, PitPhase, RaceCommand, StrategyDriverState, StrategyEvent, StrategyState } from "../../domain/strategy.ts";
import { rosterFor } from "../../data/rosters/registry.ts";
import { drivers as visualDrivers } from "../../data/demo.ts";
import { DISTANCE_SCALE } from "../engine/fixed-progress.ts";
import { getGapToAhead, getGapToLeader, getRaceOrder } from "../engine/selectors.ts";
import { effectiveLapTimeMs, modeledWearPerLapSubunits } from "../engine/pace-model.ts";
import { getDriverStrategyTelemetry, type DriverStrategyTelemetry } from "../engine/strategy-telemetry.ts";

export interface SnapshotDriver {
  readonly corridor?: StrategyDriverState["corridor"];
  readonly condition: StrategyDriverState["condition"] | null;
  readonly racecraft: StrategyDriverState["racecraft"] | null;
  readonly driverId: string;
  readonly teamId: string;
  readonly name: string;
  readonly abbreviation: string;
  readonly raceNumber?: number;
  readonly teamName: string;
  readonly color: string;
  readonly gridPosition: number;
  readonly position: number;
  readonly completedLaps: number;
  readonly lapProgressUnits: number;
  readonly progressSubunits: number;
  readonly totalProgressUnits: number;
  readonly gap: RaceGap;
  readonly gapAhead: ReturnType<typeof getGapToAhead>;
  readonly paceDeltaMs: number;
  readonly wearPerLap: number;
  readonly compound: TyreCompound;
  readonly tyreAgeLaps: number;
  readonly tyreWearLaps: number;
  readonly wearLimitLaps: number;
  readonly effectiveLapTimeMs: number;
  readonly paceMode: PaceMode;
  readonly pitWaitMs: number;
  readonly pitPhase: PitPhase;
  readonly pitTargetLap: number | null;
  readonly pitTargetCompound: TyreCompound | null;
  readonly pitServiceRemainingMs: number;
  readonly pitStops: number;
  readonly followingDriverId: string | null;
  readonly lastPitPhase: { readonly phase: PitPhase; readonly atUs: number } | null;
  readonly lastTyreFit: {
    readonly from: TyreCompound;
    readonly to: TyreCompound;
    readonly atUs: number;
  } | null;
  readonly status: "running" | "finished" | "retired";
  readonly finishAtUs: number | null;
  readonly lapTimesUs: readonly number[];
}

export interface RaceSnapshot {
  readonly circuit?: StrategyState["scenario"]["circuit"];
  readonly dynamic: StrategyState["dynamic"];
  readonly competition: BattleTelemetry;
  readonly outputKind: "simplified-simulation";
  readonly scenarioId: string;
  readonly scenarioVersion: string;
  readonly raceControl: StrategyState["raceControl"];
  readonly yellowZone: { readonly from: number; readonly to: number } | null;
  readonly modelVersion: StrategyState["scenario"]["modelVersion"];
  readonly tick: number;
  readonly simulationTimeMs: number;
  readonly raceLaps: number;
  readonly lapUnits: number;
  /** Authoritative fictional pit-section boundaries used by presentation adapters. */
  readonly pitBoxes?: StrategyState["pitBoxes"];
  readonly sharedPitApproachUnits?: number;
  readonly sharedPitClearanceUnits?: number;
  readonly pitModel: Readonly<PitModel>;
  readonly leaderLap: number;
  readonly phase: "running" | "chequered" | "completed";
  readonly managedTeamId: string;
  readonly managedTeamName: string;
  readonly controlledDriverIds: readonly string[];
  readonly selectedDriverId: string;
  readonly selectedDriver: SnapshotDriver;
  readonly runningOrder: readonly SnapshotDriver[];
  readonly latestRaceEvents: readonly RaceEvent[];
  readonly latestStrategyEvents: readonly StrategyEvent[];
  readonly pitHistory: readonly Extract<StrategyEvent, { type: "tyre-fitted" }>[];
  readonly trafficEvents: readonly Extract<StrategyEvent, { type: "traffic-entered" | "traffic-cleared" | "overtake-opportunity" | "overtake-completed" }>[];
  readonly positionEvents: readonly Extract<StrategyEvent, { type: "position-change" }>[];
  readonly playerCommands: readonly { readonly command: RaceCommand; readonly result: CommandResult }[];
  readonly telemetryByDriver: Readonly<Record<string, DriverStrategyTelemetry>>;
}

/** One immutable projection of exactly one authoritative engine state. */
export function makeRaceSnapshot(state: StrategyState, selectedDriverId: string): RaceSnapshot {
  const fictionalRoster = rosterFor(state.scenario.roster);
  const order = getRaceOrder(state) as readonly StrategyDriverState[];
  const rawGaps = order.map((driver) => getGapToLeader(state, driver.driverId, order));
  const eventsByDriver = new Map<string, StrategyEvent[]>();
  for (const event of state.strategyEvents) {
    const events = eventsByDriver.get(event.driverId);
    if (events) events.push(event);
    else eventsByDriver.set(event.driverId, [event]);
  }
  let furthestGapUs = -Infinity;
  const displayGaps: RaceGap[] = rawGaps.map(gap => {
    if (gap.kind !== "time") return gap;
    // Gate measurements can predate a pit or overtake. Do not show a lower-ranked
    // car with a smaller sampled gap than a car currently ahead of it.
    if (furthestGapUs > gap.deltaUs) return { kind: "unavailable", reason: "order-changed-since-gate" };
    furthestGapUs = gap.deltaUs;
    return gap;
  });
  const runningOrder: SnapshotDriver[] = order.map((driver, index) => {
    const identity = fictionalRoster.drivers.find((item) => item.driverId === driver.driverId);
    const team = fictionalRoster.teams.find((item) => item.teamId === driver.teamId);
    const visual = visualDrivers.find((item) => item.id === identity?.abbreviation);
    const lapSubunits = state.scenario.lapUnits * DISTANCE_SCALE;
    const events = eventsByDriver.get(driver.driverId) ?? [];
    const lastPitPhaseEvent = events.findLast((event) => event.type === "pit-phase");
    const lastTyreFitEvent = events.findLast((event) => event.type === "tyre-fitted");
    return {
      ...(driver.corridor ? { corridor: driver.corridor } : {}),
      condition: driver.condition ?? null,
      racecraft: driver.racecraft ?? null,
      driverId: driver.driverId, teamId: driver.teamId,
      name: identity?.name ?? driver.driverId,
      abbreviation: identity?.abbreviation ?? driver.driverId,
      ...(identity?.raceNumber === undefined ? {} : { raceNumber: identity.raceNumber }),
      teamName: team?.name ?? driver.teamId,
      color: team?.color ?? visual?.color ?? `hsl(${Math.max(0, fictionalRoster.teams.findIndex(t => t.teamId === driver.teamId)) * 137.5 % 360} 55% 65%)`,
      gridPosition: driver.gridPosition,
      position: index + 1, completedLaps: driver.completedLaps,
      lapProgressUnits: driver.lapProgressUnits,
      progressSubunits: driver.progressSubunits,
      totalProgressUnits: driver.totalProgressUnits,
      gap: displayGaps[index],
      gapAhead: getGapToAhead(state, driver.driverId, order),
      paceDeltaMs: effectiveLapTimeMs(driver, state.scenario) - effectiveLapTimeMs({ ...driver, paceMode: "BALANCED" }, state.scenario),
      wearPerLap: modeledWearPerLapSubunits(driver, state.scenario, driver.paceMode) / lapSubunits,
      compound: driver.compound, tyreAgeLaps: driver.tyreAgeSubunits / lapSubunits,
      tyreWearLaps: driver.tyreWearSubunits / lapSubunits,
      wearLimitLaps: state.scenario.compoundModel[driver.compound].maxModeledWearLaps,
      effectiveLapTimeMs: effectiveLapTimeMs(driver, state.scenario),
      paceMode: driver.paceMode,
      pitWaitMs: (driver.pit.waitingUs ?? 0) / 1000,
      pitPhase: driver.pit.phase,
      pitTargetLap: driver.pit.targetLap,
      pitTargetCompound: driver.pit.targetCompound,
      pitServiceRemainingMs: driver.pit.serviceRemainingUs / 1000,
      pitStops: driver.pit.stops,
      followingDriverId: driver.followingDriverId ?? null,
      lastPitPhase: lastPitPhaseEvent?.type === "pit-phase"
        ? { phase: lastPitPhaseEvent.phase, atUs: lastPitPhaseEvent.atUs }
        : null,
      lastTyreFit: lastTyreFitEvent?.type === "tyre-fitted"
        ? { from: lastTyreFitEvent.from, to: lastTyreFitEvent.to, atUs: lastTyreFitEvent.atUs }
        : null,
      status: driver.status, finishAtUs: driver.finishAtUs, lapTimesUs: driver.lapTimesUs,
    };
  });
  const selectedDriver = runningOrder.find((driver) => driver.driverId === selectedDriverId) ?? runningOrder[0];
  const telemetryByDriver: Record<string, DriverStrategyTelemetry> = {};
  for (const { driverId } of state.drivers) {
    // A snapshot stays immutable, but a detail panel generally reads just one
    // driver. Keep the enumerable snapshot contract for analysis and exports.
    let telemetry: DriverStrategyTelemetry | undefined;
    Object.defineProperty(telemetryByDriver, driverId, { enumerable: true,
      get: () => telemetry ??= getDriverStrategyTelemetry(state, driverId, eventsByDriver.get(driverId) ?? []) });
  }
  return {
    ...(state.scenario.circuit ? {circuit:state.scenario.circuit} : {}),
    dynamic: state.dynamic,
    competition: getBattleTelemetry(state, order),
    outputKind: "simplified-simulation", scenarioId: state.scenario.id,
    raceControl: state.raceControl, yellowZone: yellowInterval(state),
    scenarioVersion: state.scenario.version, modelVersion: state.scenario.modelVersion, tick: state.tick,
    simulationTimeMs: state.elapsedMs, raceLaps: state.scenario.raceLaps,
    lapUnits: state.scenario.lapUnits,
    pitModel: state.scenario.pitModel,
    ...(state.scenario.sharedPitModel ? { pitBoxes: state.pitBoxes, sharedPitApproachUnits: state.scenario.sharedPitModel.approachUnits, sharedPitClearanceUnits: state.scenario.sharedPitModel.clearanceUnits } : {}),
    leaderLap: state.status === "completed" && state.winnerId !== null ? state.scenario.raceLaps : Math.min(state.scenario.raceLaps, order[0].completedLaps + 1),
    phase: state.status, managedTeamId: state.scenario.controlledTeamId,
    managedTeamName: fictionalRoster.teams.find((team) => team.teamId === state.scenario.controlledTeamId)?.name ?? state.scenario.controlledTeamId,
    controlledDriverIds: state.drivers.filter((driver) => driver.teamId === state.scenario.controlledTeamId).map((driver) => driver.driverId),
    selectedDriverId: selectedDriver.driverId, selectedDriver, runningOrder,
    latestRaceEvents: state.events.slice(-12),
    latestStrategyEvents: state.strategyEvents.filter((event) => event.type !== "gap-sample" && event.type !== "position-change").slice(-12),
    pitHistory: state.strategyEvents.filter((event): event is Extract<StrategyEvent, { type: "tyre-fitted" }> => event.type === "tyre-fitted"),
    trafficEvents: state.strategyEvents.filter((event): event is Extract<StrategyEvent, { type: "traffic-entered" | "traffic-cleared" | "overtake-opportunity" | "overtake-completed" }> =>
      ["traffic-entered", "traffic-cleared", "overtake-opportunity", "overtake-completed"].includes(event.type)),
    positionEvents: state.strategyEvents.filter((event): event is Extract<StrategyEvent, { type: "position-change" }> => event.type === "position-change"),
    playerCommands: state.submittedCommands.filter((command) => command.source === "player").map((command) => ({
      command,
      result: state.commandResults.findLast((result) => result.commandId === command.id)!,
    })),
    telemetryByDriver,
  };
}

export function formatGap(gap: RaceGap): string {
  if (gap.kind === "leader") return "LEADER";
  if (gap.kind === "laps") return `+${gap.laps} LAP${gap.laps === 1 ? "" : "S"}`;
  if (gap.kind === "unavailable") return "—";
  return `≈+${(gap.deltaUs / 1_000_000).toFixed(3)}`;
}

export function gapDescription(gap: RaceGap): string {
  if (gap.kind === "unavailable" && gap.reason === "retired") return "Retired; no running time gap or finish time";
  if (gap.kind === "time") return "Approximate gap at the last common timing gate";
  if (gap.kind === "unavailable") return "Gap unavailable until a valid common timing gate";
  if (gap.kind === "laps") return "Completed-lap deficit to the leader";
  return "Race leader";
}
