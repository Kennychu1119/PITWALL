import { isDevelopmentCompetitionModel, isDevelopmentCompetitionV12Model, isRacecraft2026Model, isRealCircuitModel, realCircuitIdForModel, type RealCircuitId } from "../../domain/circuits.ts";
import { currentCircuitReference } from "../../data/circuits/real-circuits.ts";
import { CORRIDOR_MODEL_VERSIONS, isCalibratedCorridorModel, isCorridorModel } from "../../domain/corridors.ts";

import { validateDynamicModel } from "./dynamic-inputs.ts";

import { validateRaceControl } from "./race-control.ts";

import { validateRacecraftPolicy } from "./racecraft-policy.ts";

import type { StrategyScenario } from "../../domain/strategy.ts";

import { validateScenario } from "./validate-scenario.ts";

import { generateStartingGrid } from "../scenarios/starting-grid.ts";



function validInteger(value: number, min: number, max: number): boolean {

  return Number.isSafeInteger(value) && value >= min && value <= max;

}



/** Reject unsafe or ambiguous fictional parameters before a race begins. */

export function validateStrategyScenario(scenario: StrategyScenario): void {

  const corridorVersion = isCorridorModel(scenario.modelVersion);

  const calibrated = isCalibratedCorridorModel(scenario.modelVersion);
  const balanced = isDevelopmentCompetitionModel(scenario.modelVersion);
  const closing = isDevelopmentCompetitionV12Model(scenario.modelVersion);
  const racecraft2026 = isRacecraft2026Model(scenario.modelVersion);
  const strategyRacecraft = racecraft2026 && scenario.modelVersion.endsWith("-v15");
  const fullFieldRacecraft = strategyRacecraft || (racecraft2026 && scenario.modelVersion.endsWith("-v14"));

  const corridor = scenario.corridorModel;
  const circuitId = racecraft2026 ? scenario.modelVersion.split("-")[3] : undefined;
  const mapped = circuitId && circuitId !== "bellara" ? currentCircuitReference(circuitId as RealCircuitId)
    : isRealCircuitModel(scenario.modelVersion) ? currentCircuitReference(realCircuitIdForModel(scenario.modelVersion)) : undefined;
  if (mapped && (scenario.circuit?.id !== mapped.id || scenario.circuit.geometryVersion !== mapped.geometryVersion)) {
    throw new Error("Mapped scenario circuit/version mismatch");
  }

  if (circuitId === "bellara" && scenario.circuit) throw new Error("Unexpected mapped circuit");
  if (corridorVersion !== !!corridor || (corridor && (scenario.version !== (strategyRacecraft ? "22.0.0" : fullFieldRacecraft ? "21.0.0" : racecraft2026 ? "20.0.0" : closing ? "19.0.0" : balanced ? "18.0.0" : mapped ? "17.0.0" : scenario.modelVersion.includes("-monza-") ? "16.0.0" : scenario.modelVersion.startsWith("dynamic-events-f122-") ? "15.0.0" : calibrated ? "14.0.0" : "13.0.0")

    || corridor.version !== (fullFieldRacecraft ? 5 : racecraft2026 ? 4 : balanced ? 3 : calibrated ? 2 : 1) || corridor.geometry !== (scenario.circuit?.geometryVersion ?? "bellara-monitor-2.0.0")

    || (corridor.version !== 1 && !validInteger(corridor.blockedOverlapTicks, 1, corridor.maximumAttackTicks))

    || !validInteger(corridor.attackOffset, 1, 14_000)

    || !validInteger(corridor.defendOffset, 0, corridor.attackOffset)

    || !validInteger(corridor.shiftPerTick, 1, corridor.attackOffset)

    || !validInteger(corridor.separation, 1, corridor.attackOffset)

    || !validInteger(corridor.overlapUnits, 1, corridor.clearanceUnits)

    || !validInteger(corridor.clearanceUnits, 1, scenario.trafficModel?.minimumGapUnits ?? 0)

    || !validInteger(corridor.clearanceGainUnitsPerTick, 1, Math.min(100, corridor.clearanceUnits))

    || !validInteger(corridor.attackGapUnits, corridor.clearanceUnits, scenario.trafficModel?.followingUnits ?? 0)

    || !validInteger(corridor.maximumAttackTicks, 1, 600)

    || !validInteger(corridor.cooldownTicks, 1, 600)))) throw new Error("Invalid corridor model");

  if (scenario.sharedPitModel && (!((scenario.version === "11.0.0" && scenario.modelVersion.includes("-shared"))

    || (scenario.version === "12.0.0" && scenario.modelVersion.includes("-team")) || corridorVersion) || scenario.sharedPitModel.version !== 1 || !validInteger(scenario.sharedPitModel.clearanceUnits, 1, scenario.pitModel.exitUnits - scenario.pitModel.serviceUnits - 1)

    || !validInteger(scenario.sharedPitModel.approachUnits, 1, scenario.pitModel.serviceUnits - scenario.pitModel.entryUnits - 1))) throw new Error("Invalid shared pit model");

  if ((scenario.modelVersion.includes("-shared") || scenario.modelVersion.includes("-team") || corridorVersion) && !scenario.sharedPitModel) throw new Error("Missing shared pit model");

  const teamModel = corridorVersion || /^dynamic-events-(grid22|local22)-team(-controlled)?-v8$/.test(scenario.modelVersion);

  if (teamModel !== !!scenario.teamPitPolicy) throw new Error("Team pit policy/model mismatch");

  if (scenario.teamPitPolicy && (scenario.teamPitPolicy.version !== 1 || (!corridorVersion && scenario.version !== "12.0.0")

    || !validInteger(scenario.teamPitPolicy.decisionCooldownTicks, 1, 100)

    || !validInteger(scenario.teamPitPolicy.deferTicks, 1, 1000)

    || !validInteger(scenario.teamPitPolicy.maximumDeferrals, 0, 10)

    || !validInteger(scenario.teamPitPolicy.urgentWearRatioPpm, 1_000_000, 3_000_000))) throw new Error("Invalid team pit policy");

  if (scenario.dynamicModel) { if (!scenario.modelVersion.startsWith("dynamic-events-")) throw Error("Historical model cannot contain dynamic events"); validateDynamicModel(scenario.dynamicModel, scenario.entries.map(e => e.driverId)); }

  else if (scenario.modelVersion.startsWith("dynamic-events-")) throw Error("Missing dynamic model");

  if (scenario.modelVersion.startsWith("race-control-") || (scenario.modelVersion.startsWith("racecraft-") || scenario.modelVersion.startsWith("dynamic-events-"))) {

    if (!scenario.raceControlModel) throw new Error("Missing race-control model");

    validateRaceControl(scenario.raceControlModel);

  } else if (scenario.raceControlModel) throw new Error("Historical model cannot contain caution settings");

  if ((scenario.modelVersion.startsWith("racecraft-") || scenario.modelVersion.startsWith("dynamic-events-"))) {

    if (!scenario.racecraftPolicy) throw new Error("Missing racecraft policy");

    validateRacecraftPolicy(scenario.racecraftPolicy);

  } else if (scenario.racecraftPolicy) throw new Error("Historical model cannot contain racecraft policy");

  validateScenario({ ...scenario, modelVersion: "constant-pace-v1" });

  if (!["variable-pace-v2", "traffic-v3", "competition-v4", "race-control-v5", "race-control-dynamic-v5", "racecraft-v6", "racecraft-dynamic-v6", "dynamic-events-v7", "dynamic-events-controlled-v7", "dynamic-events-grid12-v7", "dynamic-events-grid12-controlled-v7", "dynamic-events-grid22-v7", "dynamic-events-grid22-controlled-v7", "dynamic-events-local22-v7", "dynamic-events-local22-controlled-v7", "dynamic-events-grid22-calibrated-v7", "dynamic-events-grid22-shared-v7", "dynamic-events-grid22-calibrated-controlled-v7", "dynamic-events-grid22-shared-controlled-v7", "dynamic-events-local22-calibrated-v7", "dynamic-events-local22-shared-v7", "dynamic-events-local22-calibrated-controlled-v7", "dynamic-events-local22-shared-controlled-v7", "dynamic-events-grid22-team-v8", "dynamic-events-grid22-team-controlled-v8", "dynamic-events-local22-team-v8", "dynamic-events-local22-team-controlled-v8", ...CORRIDOR_MODEL_VERSIONS].includes(scenario.modelVersion) || !validInteger(scenario.seed, 0, 0xffffffff)) throw new Error("Invalid strategy version or seed");

  if (["competition-v4", "race-control-v5", "race-control-dynamic-v5", "racecraft-v6", "racecraft-dynamic-v6", "dynamic-events-v7", "dynamic-events-controlled-v7", "dynamic-events-grid12-v7", "dynamic-events-grid12-controlled-v7", "dynamic-events-grid22-v7", "dynamic-events-grid22-controlled-v7", "dynamic-events-local22-v7", "dynamic-events-local22-controlled-v7", "dynamic-events-grid22-calibrated-v7", "dynamic-events-grid22-shared-v7", "dynamic-events-grid22-calibrated-controlled-v7", "dynamic-events-grid22-shared-controlled-v7", "dynamic-events-local22-calibrated-v7", "dynamic-events-local22-shared-v7", "dynamic-events-local22-calibrated-controlled-v7", "dynamic-events-local22-shared-controlled-v7", "dynamic-events-grid22-team-v8", "dynamic-events-grid22-team-controlled-v8", "dynamic-events-local22-team-v8", "dynamic-events-local22-team-controlled-v8", ...CORRIDOR_MODEL_VERSIONS].includes(scenario.modelVersion)) {

    const grid = scenario.startingGrid;

    if (!grid || !validInteger(grid.spacingUnits, 1, 20_000) || grid.provenance !== "fictional") throw new Error("Invalid competition grid");

    const generated = generateStartingGrid(scenario.entries, grid, scenario.seed);

    if (generated.some((entry, index) => entry.gridPosition !== scenario.entries[index].gridPosition)

      || (scenario.entries.length - 1) * grid.spacingUnits >= scenario.lapUnits) throw new Error("Competition grid does not match qualifying configuration");

  } else if (scenario.startingGrid !== undefined) throw new Error("Historical scenario cannot contain competition grid");

  if (scenario.modelVersion === "traffic-v3" || ["competition-v4", "race-control-v5", "race-control-dynamic-v5", "racecraft-v6", "racecraft-dynamic-v6", "dynamic-events-v7", "dynamic-events-controlled-v7", "dynamic-events-grid12-v7", "dynamic-events-grid12-controlled-v7", "dynamic-events-grid22-v7", "dynamic-events-grid22-controlled-v7", "dynamic-events-local22-v7", "dynamic-events-local22-controlled-v7", "dynamic-events-grid22-calibrated-v7", "dynamic-events-grid22-shared-v7", "dynamic-events-grid22-calibrated-controlled-v7", "dynamic-events-grid22-shared-controlled-v7", "dynamic-events-local22-calibrated-v7", "dynamic-events-local22-shared-v7", "dynamic-events-local22-calibrated-controlled-v7", "dynamic-events-local22-shared-controlled-v7", "dynamic-events-grid22-team-v8", "dynamic-events-grid22-team-controlled-v8", "dynamic-events-local22-team-v8", "dynamic-events-local22-team-controlled-v8", ...CORRIDOR_MODEL_VERSIONS].includes(scenario.modelVersion)) {

    const model = scenario.trafficModel;

    if (!model || !validInteger(model.followingUnits, 1, 100_000) || !validInteger(model.minimumGapUnits, 1, model.followingUnits)

      || !validInteger(model.followingPenaltyMs, 0, 10_000) || !validInteger(model.passingAdvantageMs, 0, 10_000)

      || !validInteger(model.defendingPaceMs, 0, 10_000) || !Array.isArray(model.zones) || !model.zones.length

      || model.zones.some((zone) => !validInteger(zone.fromUnits, 0, scenario.lapUnits - 1)

        || !validInteger(zone.toUnits, zone.fromUnits + 1, scenario.lapUnits)

        || !validInteger(zone.difficultyMs, 0, 10_000))

      || model.zones.some((zone, index) => index > 0 && zone.fromUnits < model.zones[index - 1].toUnits)) throw new Error("Invalid fictional traffic model");

  } else if (scenario.trafficModel !== undefined) throw new Error("Historical v2 scenario cannot contain traffic parameters");

  if (!scenario.entries.some((entry) => entry.teamId === scenario.controlledTeamId)) throw new Error("Controlled team has no driver");

  const pit = scenario.pitModel;

  if (!(0 < pit.decisionUnits && pit.decisionUnits < pit.entryUnits && pit.entryUnits < pit.serviceUnits && pit.serviceUnits < pit.exitUnits && pit.exitUnits < scenario.lapUnits * (scenario.circuit ? 2 : 1))) throw new Error("Invalid pit boundaries");

  if (!validInteger(pit.laneSpeedPpm, 100_000, 1_000_000) || !validInteger(pit.serviceMs, 100, 120_000)) throw new Error("Invalid pit timing");

  for (const compound of ["soft", "medium", "hard"] as const) {

    const model = scenario.compoundModel[compound];

    if (!model || !validInteger(model.freshOffsetMs, -100_000, 100_000) || !validInteger(model.degradationMsPerWearLap, 0, 10_000)

      || !validInteger(model.wearSensitivityPpm, 1, 4_000_000) || !validInteger(model.maxModeledWearLaps, 1, 100)) throw new Error(`Invalid ${compound} model`);

  }

  for (const pace of ["PUSH", "BALANCED", "MANAGE"] as const) {

    const model = scenario.paceModel[pace];

    if (!model || !validInteger(model.lapOffsetMs, -100_000, 100_000) || !validInteger(model.wearMultiplierPpm, 1, 4_000_000)) throw new Error(`Invalid ${pace} model`);

  }

  for (const entry of scenario.entries) {

    if (entry.performanceProvenance.kind !== "fictional") throw new Error("Variable-pace scenario performance must be fictional");

    for (const compound of ["soft", "medium", "hard"] as const) for (const pace of ["PUSH", "BALANCED", "MANAGE"] as const) {

      const time = entry.baselineLapTimeMs + scenario.compoundModel[compound].freshOffsetMs + scenario.paceModel[pace].lapOffsetMs;

      if (time < 100 || time > 3_600_000) throw new Error("Effective lap time outside safe range");

    }

  }

  const validatePolicies = (policies: typeof scenario.opponentPolicies, allowControlled: boolean) => {

    const policyIds = new Set<string>();

    for (const policy of policies) {

    const entry = scenario.entries.find((candidate) => candidate.driverId === policy.driverId);

    if (!entry || (!allowControlled && entry.teamId === scenario.controlledTeamId) || policyIds.has(policy.driverId)) throw new Error("Invalid opponent policy target");

    if (!validInteger(policy.triggerWearLaps, 1, 1000) || !validInteger(policy.maxStops, 0, 20) || !validInteger(policy.minRemainingLaps, 0, scenario.raceLaps)

      || !["soft", "medium", "hard"].includes(policy.nextCompound)) throw new Error("Invalid opponent policy");

    if (policy.longRace && (!validInteger(policy.longRace.minimumStintLaps, 1, scenario.raceLaps)

      || !validInteger(policy.longRace.estimatedPitLossMs, 0, 120_000)

      || !validInteger(policy.longRace.minimumGainMs, 0, 120_000)

      || !validInteger(policy.longRace.preferredCompoundBiasMs, 0, 120_000))) throw new Error("Invalid long-race opponent policy");

    policyIds.add(policy.driverId);

    }

  };

  validatePolicies(scenario.opponentPolicies, false);

  if (scenario.opponentPolicyTemplates) {

    validatePolicies(scenario.opponentPolicyTemplates, true);

    if (scenario.opponentPolicyTemplates.length !== scenario.entries.length) throw new Error("Missing long-race opponent policy template");

  }

}

