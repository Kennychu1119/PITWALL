import type { RaceGap } from "../../domain/simulation.ts";
import type { RaceCommand, StrategyEvent, StrategyScenario, StrategyState } from "../../domain/strategy.ts";
import { createRace } from "../engine/create-race.ts";
import { DISTANCE_SCALE } from "../engine/fixed-progress.ts";
import { getClassification } from "../engine/selectors.ts";
import { tyreDegradationMs } from "../engine/pace-model.ts";
import { stepStrategyRace } from "../engine/step-strategy-race.ts";
import { submitRaceCommand } from "../engine/strategy-commands.ts";
import { getDriverStrategyTelemetry } from "../engine/strategy-telemetry.ts";
import { validateStrategyPlan, type StrategyPlan } from "./strategy-plan.ts";

type LapEvent = Extract<StrategyEvent, { type: "lap-time" }>;
type FitEvent = Extract<StrategyEvent, { type: "tyre-fitted" }>;
type GapEvent = Extract<StrategyEvent, { type: "gap-sample" }>;

export interface StrategyLapMetric {
  readonly lap: number;
  readonly tyreAgeLapsAtLine: number;
  readonly tyreWearLapsAtLine: number;
  readonly modeledDegradationMsAtLine: number;
}

export interface ComparisonRun {
  readonly plan: StrategyPlan;
  readonly state: StrategyState;
  readonly scheduledIds: readonly string[];
  readonly issues: readonly string[];
}

export interface StrategyOutcome {
  readonly outputKind: "simplified-simulation";
  readonly plan: StrategyPlan;
  readonly scenarioId: string;
  readonly scenarioVersion: string;
  readonly modelVersion: StrategyScenario["modelVersion"];
  readonly seed: number;
  readonly performanceProvenance: StrategyScenario["entries"][number]["performanceProvenance"];
  readonly startingCompound: StrategyScenario["entries"][number]["startingCompound"];
  readonly state: StrategyState;
  readonly position: number;
  readonly completedLaps: number;
  readonly finishAtUs: number | null;
  readonly pitLaps: readonly number[];
  readonly tyreFittings: readonly FitEvent[];
  readonly stopExecutions: readonly StopExecution[];
  readonly laps: readonly LapEvent[];
  readonly lapMetrics: readonly StrategyLapMetric[];
  readonly gapSamples: readonly GapEvent[];
  readonly positionChanges: readonly Extract<StrategyEvent, { type: "position-change" }>[];
  readonly commandLog: readonly RaceCommand[];
  readonly issues: readonly string[];
}

export interface StopExecution {
  readonly stopIndex: number;
  readonly commandId: string;
  readonly plannedLap: number;
  readonly issuedTick: number | null;
  readonly effectiveTick: number | null;
  readonly actualFit: FitEvent | null;
  readonly status: "verified" | "mismatch";
}

export interface StrategyComparison {
  readonly a: StrategyOutcome;
  readonly b: StrategyOutcome;
  /** Null if completed lap counts differ; elapsed times would not be comparable. */
  readonly timeDeltaUs: number | null;
  readonly positionDelta: number;
}

export function startComparisonRun(scenario: StrategyScenario, plan: StrategyPlan): ComparisonRun {
  validateStrategyPlan(plan, scenario);
  return { plan: structuredClone(plan), state: createRace(scenario), scheduledIds: [], issues: [] };
}

export function scheduleAtOwnLap(run: ComparisonRun, namespace = ""): ComparisonRun {
  let { state } = run;
  const scheduledIds = [...run.scheduledIds];
  const issues = [...run.issues];
  const driver = state.drivers.find((item) => item.driverId === run.plan.driverId)!;
  if (driver.status !== "running" || state.status === "completed") return run;
  const ownLap = driver.completedLaps + 1;
  const events: { id: string; action: Pick<RaceCommand, "type"> & Record<string, string> }[] = [];
  // BALANCED is already the engine's documented grid state; avoid recording a no-op command.
  if (state.tick === 0 && run.plan.startingPace !== "BALANCED") {
    events.push({ id: "whatif:pace:lap:1", action: { type: "SET_PACE", pace: run.plan.startingPace } });
  }
  for (const change of run.plan.paceChanges) if (change.lap === ownLap) {
    events.push({ id: `whatif:pace:lap:${change.lap}`, action: { type: "SET_PACE", pace: change.pace } });
  }
  for (const stop of run.plan.pitStops) if (stop.lap === ownLap) {
    events.push({ id: `whatif:pit:lap:${stop.lap}`, action: { type: "REQUEST_PIT", compound: stop.compound } });
  }
  for (const rawEvent of events) {
    const event = { ...rawEvent, id: namespace + rawEvent.id };
    if (scheduledIds.includes(event.id)) continue;
    const lapPosition = driver.progressSubunits % (state.scenario.lapUnits * DISTANCE_SCALE);
    if (event.action.type === "REQUEST_PIT" && lapPosition >= state.scenario.pitModel.decisionUnits * DISTANCE_SCALE) {
      issues.push(`L${ownLap}: command reached the pit decision boundary too late`);
      scheduledIds.push(event.id);
      continue;
    }
    // A previous service must finish before requesting another stop. Wait only
    // within this lap's legal decision window; never bypass engine eligibility.
    if (event.action.type === "REQUEST_PIT" && driver.pit.phase !== "ON_TRACK") continue;
    const command = { ...event.action, id: event.id, targetDriverId: driver.driverId, source: "player" as const,
      issuedTick: state.tick, effectiveTick: state.tick + 1 } as RaceCommand;
    state = submitRaceCommand(state, command);
    const response = state.commandResults.at(-1)!;
    if (response.status === "rejected") issues.push(`${event.id}: ${response.reason}`);
    scheduledIds.push(event.id);
  }
  return { ...run, state, scheduledIds, issues };
}

/** Pure bounded advancement. A UI can yield between batches or abandon a run without changing physics. */
export function advanceComparisonRun(input: ComparisonRun, maxTicks: number): ComparisonRun {
  if (!Number.isSafeInteger(maxTicks) || maxTicks < 1) throw new Error("maxTicks must be a positive integer");
  let run = input;
  for (let i = 0; i < maxTicks && run.state.status !== "completed"; i++) {
    run = scheduleAtOwnLap(run);
    run = { ...run, state: stepStrategyRace(run.state) };
  }
  return run;
}

export function finishComparisonRun(run: ComparisonRun): StrategyOutcome {
  const { state, plan } = run;
  if (state.status !== "completed") throw new Error("Comparison race has not completed");
  const driver = state.drivers.find((item) => item.driverId === plan.driverId)!;
  const classified = getClassification(state).find((item) => item.driverId === plan.driverId)!;
  const telemetry = getDriverStrategyTelemetry(state, plan.driverId);
  const tyreFittings = state.strategyEvents.filter((event): event is FitEvent => event.type === "tyre-fitted" && event.driverId === plan.driverId);
  const issues = [...run.issues];
  const matchedFits = new Set<FitEvent>();
  const stopExecutions = plan.pitStops.map((stop, stopIndex): StopExecution => {
    const commandId = `whatif:pit:lap:${stop.lap}`;
    const command = state.submittedCommands.find((item) => item.id === commandId);
    const executed = state.commandResults.some((item) => item.commandId === commandId && item.status === "executed");
    const nextRequest = state.strategyEvents.find((event) => event.type === "pit-phase"
      && event.driverId === plan.driverId && event.phase === "PIT_REQUESTED" && event.tick > (command?.effectiveTick ?? Infinity));
    const fit = command && executed ? tyreFittings.find((event) => !matchedFits.has(event)
      && event.tick >= command.effectiveTick && (!nextRequest || event.atUs < nextRequest.atUs)) ?? null : null;
    if (fit) matchedFits.add(fit);
    const verified = fit?.lap === stop.lap && fit.to === stop.compound;
    if (!verified) {
      issues.push(`Planned pit on L${stop.lap} (${stop.compound}) did not occur as requested; actual: ${tyreFittings.map((fit) => `L${fit.lap} ${fit.to}`).join(", ") || "none"}`);
    }
    return { stopIndex, commandId, plannedLap: stop.lap, issuedTick: command?.issuedTick ?? null,
      effectiveTick: command?.effectiveTick ?? null, actualFit: fit, status: verified ? "verified" : "mismatch" };
  });
  if (matchedFits.size !== tyreFittings.length) issues.push("Unplanned tyre fitting detected");
  for (const change of plan.paceChanges) {
    const id = `whatif:pace:lap:${change.lap}`;
    if (!state.strategyEvents.some((event) => event.type === "pace-applied" && event.commandId === id && event.to === change.pace)) {
      issues.push(`Planned pace change on L${change.lap} did not execute`);
    }
  }
  if (plan.startingPace !== "BALANCED" && !state.strategyEvents.some((event) => event.type === "pace-applied" && event.commandId === "whatif:pace:lap:1")) {
    issues.push("Starting pace command did not execute");
  }
  const entry = state.scenario.entries.find((item) => item.driverId === plan.driverId)!;
  const lapSubunits = state.scenario.lapUnits * DISTANCE_SCALE;
  const lapMetrics = telemetry.laps.map((lap): StrategyLapMetric => {
    const degradationMs = tyreDegradationMs({ ...driver, compound: lap.compound,
      tyreWearSubunits: lap.tyreWearSubunits, paceMode: lap.paceMode }, state.scenario);
    return { lap: lap.lap, tyreAgeLapsAtLine: lap.tyreAgeSubunits / lapSubunits,
      tyreWearLapsAtLine: lap.tyreWearSubunits / lapSubunits,
      modeledDegradationMsAtLine: degradationMs };
  });
  return { outputKind: "simplified-simulation", plan, scenarioId: state.scenario.id,
    scenarioVersion: state.scenario.version, modelVersion: state.scenario.modelVersion,
    seed: state.scenario.seed, performanceProvenance: entry.performanceProvenance,
    startingCompound: entry.startingCompound, state, position: classified.position,
    completedLaps: classified.completedLaps, finishAtUs: driver.finishAtUs,
    pitLaps: tyreFittings.map((fit) => fit.lap), tyreFittings, stopExecutions,
    laps: telemetry.laps, lapMetrics, gapSamples: telemetry.gapSamples,
    positionChanges: telemetry.positionChanges, commandLog: state.submittedCommands, issues };
}

export function runPlanToCompletion(scenario: StrategyScenario, plan: StrategyPlan): StrategyOutcome {
  let run = startComparisonRun(scenario, plan);
  const limit = scenario.raceLaps * 2_000;
  while (run.state.status !== "completed" && run.state.tick < limit) run = advanceComparisonRun(run, 100);
  if (run.state.status !== "completed") throw new Error("Comparison exceeded tick safety limit");
  return finishComparisonRun(run);
}

export function compareStrategyPlans(scenario: StrategyScenario, a: StrategyPlan, b: StrategyPlan): StrategyComparison {
  if (a.driverId !== b.driverId) throw new Error("Both strategies must target the same managed driver");
  const first = runPlanToCompletion(scenario, a);
  const second = runPlanToCompletion(scenario, b);
  return combineStrategyOutcomes(first, second);
}

export function combineStrategyOutcomes(a: StrategyOutcome, b: StrategyOutcome): StrategyComparison {
  if (a.scenarioId !== b.scenarioId || a.scenarioVersion !== b.scenarioVersion || a.seed !== b.seed
    || a.plan.driverId !== b.plan.driverId || JSON.stringify(a.state.scenario) !== JSON.stringify(b.state.scenario)) {
    throw new Error("Strategy outcomes use different initial conditions");
  }
  return { a, b, timeDeltaUs: a.finishAtUs !== null && b.finishAtUs !== null && !a.issues.length && !b.issues.length && a.completedLaps === b.completedLaps ? b.finishAtUs - a.finishAtUs : null,
    positionDelta: b.position - a.position };
}

export function sampledGapLabel(gap: RaceGap): string {
  if (gap.kind === "time") return `≈${(gap.deltaUs / 1_000_000).toFixed(3)} s`;
  if (gap.kind === "laps") return `+${gap.laps} lap${gap.laps === 1 ? "" : "s"}`;
  return gap.kind === "leader" ? "Leader" : "Unavailable";
}
