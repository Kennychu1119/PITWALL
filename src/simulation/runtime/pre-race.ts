import { fictionalDynamicModel } from "../engine/dynamic-inputs.ts";
import { cautionManifest } from "../engine/race-control.ts";
import type { SeasonRoster } from "../../domain/roster.ts";
import type { TyreCompound } from "../../domain/simulation.ts";
import type { StrategyScenario } from "../../domain/strategy.ts";
import { validateScenarioRoster } from "../engine/validate-scenario.ts";
import { validateStrategyScenario } from "../engine/strategy-scenario.ts";
import { registeredScenarioForFormat, scenarioForRaceFormat, type RaceFormatId } from "../scenarios/fictional-race-formats.ts";

export interface RaceSetup {
  readonly eventSeed?: number;
  readonly formatId: RaceFormatId;
  readonly managedTeamId: string | null;
  readonly startingTyres: Readonly<Record<string, TyreCompound>>;
}

export const emptyRaceSetup: RaceSetup = { formatId: "quick-sprint", managedTeamId: null, startingTyres: {} };
const COMPOUNDS: readonly TyreCompound[] = ["soft", "medium", "hard"];

export function selectRaceFormat(setup: RaceSetup, formatId: RaceFormatId): RaceSetup {
  scenarioForRaceFormat(formatId); // validates the stable configuration ID
  return { ...setup, formatId };
}

/** Team membership comes from the scenario; the roster supplies presentation names only. */
export function availableRaceTeams(scenario: StrategyScenario, roster: SeasonRoster) {
  validateScenarioRoster({ ...scenario, modelVersion: "constant-pace-v1" }, roster);
  return roster.teams.filter((team) => scenario.entries.some((entry) => entry.teamId === team.teamId)).map((team) => ({
    ...team,
    drivers: scenario.entries.filter((entry) => entry.teamId === team.teamId).map((entry) => ({
      ...entry,
      identity: roster.drivers.find((driver) => driver.driverId === entry.driverId)!,
    })),
  }));
}

export function selectRaceTeam(scenario: StrategyScenario, setup: RaceSetup, teamId: string): RaceSetup {
  const entries = scenario.entries.filter((entry) => entry.teamId === teamId);
  if (!entries.length) throw new Error("Invalid race setup: unknown team ID");
  return {
    ...setup,
    managedTeamId: teamId,
    startingTyres: { ...setup.startingTyres, ...Object.fromEntries(entries.map((entry) => [entry.driverId,
      setup.startingTyres[entry.driverId] ?? entry.startingCompound])) },
  };
}

export function selectStartingTyre(scenario: StrategyScenario, setup: RaceSetup, driverId: string, compound: TyreCompound): RaceSetup {
  if (!COMPOUNDS.includes(compound)) throw new Error("Invalid race setup: unsupported compound");
  if (!scenario.entries.some((entry) => entry.driverId === driverId && entry.teamId === setup.managedTeamId)) {
    throw new Error("Invalid race setup: driver outside selected team");
  }
  return { ...setup, startingTyres: { ...setup.startingTyres, [driverId]: compound } };
}

export function raceSetupReady(scenario: StrategyScenario, setup: RaceSetup): boolean {
  const entries = scenario.entries.filter((entry) => entry.teamId === setup.managedTeamId);
  return entries.length > 0 && entries.every((entry) => COMPOUNDS.includes(setup.startingTyres[entry.driverId]));
}

/** Builds a replayable, versioned scenario before tick zero; never edits a running state. */
export function configureRaceScenario(scenario: StrategyScenario, setup: RaceSetup): StrategyScenario {
  if (scenario.id !== registeredScenarioForFormat(setup.formatId, scenario.modelVersion, undefined, scenario.id).id) {
    throw new Error("Invalid race setup: format and scenario do not match");
  }
  if (!raceSetupReady(scenario, setup)) throw new Error("Invalid race setup: select a team and starting tyres");
  const entries = scenario.entries.map((entry) => entry.teamId === setup.managedTeamId
    ? { ...entry, startingCompound: setup.startingTyres[entry.driverId] }
    : entry);
  // The fictional scenario uses one uniform, current-state opponent rule. Rebuild
  // its target list when team ownership changes so former player drivers gain AI.
  const policyTemplate = scenario.opponentPolicies[0];
  if (!policyTemplate) throw new Error("Invalid race setup: missing opponent strategy template");
  const eventSeed = setup.eventSeed ?? scenario.raceControlModel?.eventSeed;
  if (eventSeed !== undefined && (!Number.isSafeInteger(eventSeed) || eventSeed < 0 || eventSeed > 0xffffffff)) throw new Error("Invalid event seed");
  const configured: StrategyScenario = {
    ...scenario,
    ...(scenario.raceControlModel ? { raceControlModel: { ...scenario.raceControlModel, eventSeed: eventSeed!,
      manifest: scenario.raceControlModel.mode === "DYNAMIC" ? cautionManifest(eventSeed!, scenario.raceLaps) : [] } } : {}),
    ...(scenario.dynamicModel ? { dynamicModel: fictionalDynamicModel(entries.map(e => e.driverId), eventSeed!, scenario.dynamicModel.mode === "DYNAMIC") } : {}),
    controlledTeamId: setup.managedTeamId!,
    entries,
    opponentPolicies: entries.filter((entry) => entry.teamId !== setup.managedTeamId).map((entry) =>
      scenario.opponentPolicyTemplates?.find((policy) => policy.driverId === entry.driverId) ?? {
        driverId: entry.driverId,
        triggerWearLaps: policyTemplate.triggerWearLaps,
        nextCompound: entry.startingCompound === "soft" ? "hard" : "medium",
        maxStops: policyTemplate.maxStops,
        minRemainingLaps: policyTemplate.minRemainingLaps,
      }),
  };
  validateStrategyScenario(configured);
  return configured;
}
