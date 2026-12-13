import type { SeasonRoster } from "../../domain/roster.ts";
import type { RaceScenario } from "../../domain/simulation.ts";

// Arithmetic safety / resource bounds, not claims about realistic motorsport.
export const MODEL_LIMITS = {
  maxDrivers: 20,
  maxRaceLaps: 1000,
  minLapTimeMs: 100,
  maxLapTimeMs: 3_600_000,
  maxTimingGates: 20,
} as const;

function requireCondition(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(`Invalid race scenario: ${message}`);
}

function integerBetween(value: number, min: number, max: number): boolean {
  return Number.isSafeInteger(value) && value >= min && value <= max;
}

export function validateScenario(scenario: RaceScenario): void {
  requireCondition(scenario.schemaVersion === 1, "unsupported schema version");
  requireCondition(scenario.modelVersion === "constant-pace-v1", "unsupported model version");
  requireCondition(scenario.timestepMs === 100 && scenario.lapUnits === 1_000_000, "fixed units or timestep changed");
  requireCondition(scenario.finishRule === "next-line-after-chequered", "unsupported finish rule");
  requireCondition(scenario.dataStatus === "fictional", "Phase 2A scenarios must be explicitly fictional");
  requireCondition(Boolean(scenario.id.trim() && scenario.version.trim()), "missing scenario identity/version");
  requireCondition(Boolean(scenario.roster.id.trim() && scenario.roster.version.trim()), "missing roster reference");
  const context = scenario.roster.context;
  requireCondition(context.kind === "fictional" || context.kind === "season", "unknown roster context");
  if (context.kind === "fictional") requireCondition(Boolean(context.label.trim()), "missing fictional roster label");
  else requireCondition(Boolean(context.seriesId.trim()) && integerBetween(context.year, 1, 9999), "invalid season reference");
  requireCondition(integerBetween(scenario.raceLaps, 1, MODEL_LIMITS.maxRaceLaps), "invalid race distance");
  // Historical scenarios retain their original resource bound. The explicitly
  // versioned engineering/local roster family opts into the larger field.
  const fullGrid = ["development-grid-12", "development-grid-22", "season-2026-11-07", "f1-2026-brazil-race", "f1-2026-lite-12"].includes(scenario.roster.id);
  requireCondition(integerBetween(scenario.entries.length, 1, fullGrid ? 22 : MODEL_LIMITS.maxDrivers), "invalid field size");
  requireCondition(integerBetween(scenario.timingGates.length, 1, MODEL_LIMITS.maxTimingGates), "invalid gate count");
  scenario.timingGates.forEach((gate, index) => {
    requireCondition(integerBetween(gate, 1, scenario.lapUnits), "invalid gate distance");
    requireCondition(index === 0 || gate > scenario.timingGates[index - 1], "gates must be strictly ascending");
  });
  requireCondition(scenario.timingGates.at(-1) === scenario.lapUnits, "last gate must be the finish line");
  const ids = new Set<string>();
  const grid = new Set<number>();
  for (const entry of scenario.entries) {
    requireCondition(Boolean(entry.driverId.trim() && entry.teamId.trim()), "missing driver or team ID");
    requireCondition(!ids.has(entry.driverId), "duplicate driver ID");
    requireCondition(!grid.has(entry.gridPosition) && integerBetween(entry.gridPosition, 1, scenario.entries.length), "invalid/duplicate grid position");
    requireCondition(integerBetween(entry.baselineLapTimeMs, MODEL_LIMITS.minLapTimeMs, MODEL_LIMITS.maxLapTimeMs), "invalid baseline lap time");
    requireCondition(["soft", "medium", "hard"].includes(entry.startingCompound), "unknown tyre compound");
    const provenance = entry.performanceProvenance;
    requireCondition(["fictional", "measured", "derived"].includes(provenance.kind), "unknown parameter provenance");
    requireCondition(Boolean(provenance.source.trim() && provenance.version.trim() && provenance.notes.trim()), "missing parameter provenance");
    ids.add(entry.driverId);
    grid.add(entry.gridPosition);
  }
}

/** Optional data-boundary check. The engine itself never consumes presentation metadata. */
export function validateScenarioRoster(scenario: RaceScenario, roster: SeasonRoster): void {
  validateScenario(scenario);
  requireCondition(scenario.roster.id === roster.id && scenario.roster.version === roster.version, "roster version mismatch");
  const expected = scenario.roster.context;
  const actual = roster.context;
  requireCondition(expected.kind === actual.kind && (expected.kind === "fictional"
    ? actual.kind === "fictional" && expected.label === actual.label
    : actual.kind === "season" && expected.year === actual.year && expected.seriesId === actual.seriesId), "roster context mismatch");
  const teams = new Set(roster.teams.map((team) => team.teamId));
  const drivers = new Map(roster.drivers.map((driver) => [driver.driverId, driver]));
  requireCondition(teams.size === roster.teams.length && drivers.size === roster.drivers.length, "duplicate roster identity");
  for (const driver of roster.drivers) requireCondition(teams.has(driver.teamId), "roster driver references unknown team");
  for (const entry of scenario.entries) {
    requireCondition(drivers.get(entry.driverId)?.teamId === entry.teamId && teams.has(entry.teamId), "entry does not match roster membership");
  }
}
