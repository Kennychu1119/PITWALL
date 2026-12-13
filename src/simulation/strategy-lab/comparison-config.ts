import type { TyreCompound } from "../../domain/simulation.ts";
import type { StrategyScenario } from "../../domain/strategy.ts";
import { configureRaceScenario } from "../runtime/pre-race.ts";
import { RACE_FORMATS, registeredScenarioForFormat, type RaceFormatId } from "../scenarios/fictional-race-formats.ts";
import { validateStrategyPlan, type StrategyPlan } from "./strategy-plan.ts";

export const COMPARISON_RUNNER_VERSION = "driver-lap-scheduler-v2";
export interface ComparisonConfig {
  readonly schemaVersion: 1;
  readonly planSchemaVersion: 2;
  readonly runnerVersion: typeof COMPARISON_RUNNER_VERSION;
  readonly scenarioId: string;
  readonly scenarioVersion: string;
  readonly modelVersion: StrategyScenario["modelVersion"];
  readonly formatId: RaceFormatId;
  readonly driverId: string;
  readonly seed: number;
  readonly initialConditions: {
    readonly eventSeed?: number;
    readonly managedTeamId: string;
    readonly startingTyres: Readonly<Record<string, TyreCompound>>;
  };
  readonly a: StrategyPlan;
  readonly b: StrategyPlan;
}

/** Canonical keys, full numeric precision, no timestamps or UI state. */
export function stableJson(value: unknown): string {
  const canonical = (item: unknown): unknown => Array.isArray(item) ? item.map(canonical)
    : item !== null && typeof item === "object" ? Object.fromEntries(Object.entries(item)
      .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, child]) => [key, canonical(child)])) : item;
  return JSON.stringify(canonical(value), null, 2);
}

function object(value: unknown, keys: readonly string[], name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${name}: expected object`);
  const record = value as Record<string, unknown>;
  if (Object.keys(record).length !== keys.length || keys.some((key) => !Object.hasOwn(record, key))
    || Object.keys(record).some((key) => !keys.includes(key))) throw new Error(`${name}: unexpected or missing properties`);
  return record;
}

function parsePlan(value: unknown, scenario: StrategyScenario): StrategyPlan {
  const plan = object(value, ["schemaVersion", "driverId", "startingPace", "paceChanges", "pitStops"], "Plan");
  if (!Array.isArray(plan.pitStops) || !Array.isArray(plan.paceChanges) || plan.paceChanges.length > scenario.raceLaps) throw new Error("Invalid plan schedule");
  for (const stop of plan.pitStops) object(stop, ["targetDriverId", "lap", "compound"], "Stop");
  for (const change of plan.paceChanges) object(change, ["lap", "pace"], "Pace change");
  const typed = plan as unknown as StrategyPlan;
  validateStrategyPlan(typed, scenario);
  return structuredClone(typed);
}

/** Only the registered numerical scenario is used. Imported JSON cannot supply physics or executable code. */
export function parseComparisonConfig(json: string): { config: ComparisonConfig; scenario: StrategyScenario } {
  if (json.length > 32_768) throw new Error("Comparison JSON exceeds 32 KiB limit");
  const raw = object(JSON.parse(json), ["schemaVersion", "planSchemaVersion", "runnerVersion", "scenarioId", "scenarioVersion",
    "modelVersion", "formatId", "driverId", "seed", "initialConditions", "a", "b"], "Comparison");
  if (raw.schemaVersion !== 1 || raw.planSchemaVersion !== 2 || raw.runnerVersion !== COMPARISON_RUNNER_VERSION) throw new Error("Unsupported comparison or plan version");
  if (!Number.isSafeInteger(raw.seed) || (raw.seed as number) < 0 || (raw.seed as number) > 0xffffffff) throw new Error("Invalid seed");
  const base = registeredScenarioForFormat(raw.formatId as RaceFormatId, raw.modelVersion as StrategyScenario["modelVersion"], raw.seed as number, raw.scenarioId as string);
  if (raw.scenarioId !== base.id || raw.scenarioVersion !== base.version || raw.modelVersion !== base.modelVersion) throw new Error("Scenario/model version is unavailable in this build");
  const initial = object(raw.initialConditions, ["managedTeamId", "startingTyres", ...(base.raceControlModel ? ["eventSeed"] : [])], "Initial conditions");
  const drivers = base.entries.filter((entry) => entry.teamId === initial.managedTeamId);
  if (!drivers.length) throw new Error("Unknown managed team");
  const tyres = object(initial.startingTyres, drivers.map((entry) => entry.driverId), "Starting tyres") as Record<string, TyreCompound>;
  const scenario = configureRaceScenario({ ...base, seed: raw.seed as number }, {
    ...(base.raceControlModel ? { eventSeed: initial.eventSeed as number } : {}),
    formatId: raw.formatId as RaceFormatId, managedTeamId: initial.managedTeamId as string, startingTyres: tyres,
  });
  const a = parsePlan(raw.a, scenario);
  const b = parsePlan(raw.b, scenario);
  if (a.driverId !== b.driverId || a.driverId !== raw.driverId) throw new Error("Comparison driver and plan targets differ");
  return { config: structuredClone({ ...raw, a, b }) as unknown as ComparisonConfig, scenario };
}

export function createComparisonConfig(scenario: StrategyScenario, a: StrategyPlan, b: StrategyPlan): ComparisonConfig {
  const format = RACE_FORMATS.find((item) => registeredScenarioForFormat(item.id, scenario.modelVersion, undefined, scenario.id).id === scenario.id);
  if (!format) throw new Error("Scenario is not registered for export");
  const config: ComparisonConfig = { schemaVersion: 1, planSchemaVersion: 2, runnerVersion: COMPARISON_RUNNER_VERSION,
    scenarioId: scenario.id, scenarioVersion: scenario.version, modelVersion: scenario.modelVersion,
    formatId: format.id, driverId: a.driverId, seed: scenario.seed,
    initialConditions: { ...(scenario.raceControlModel ? { eventSeed: scenario.raceControlModel.eventSeed } : {}), managedTeamId: scenario.controlledTeamId, startingTyres: Object.fromEntries(scenario.entries
      .filter((entry) => entry.teamId === scenario.controlledTeamId).map((entry) => [entry.driverId, entry.startingCompound])) }, a, b };
  const restored = parseComparisonConfig(stableJson(config));
  if (stableJson(restored.scenario) !== stableJson(scenario)) throw new Error("Scenario differs from its registered numerical configuration; export refused");
  return restored.config;
}
