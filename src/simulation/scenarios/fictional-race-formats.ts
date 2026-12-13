import { currentCircuitReference, realCircuit } from "../../data/circuits/real-circuits.ts";
import { isDevelopmentCompetitionModel, isDevelopmentCompetitionV12Model, isRealCircuitModel, realCircuitIdForModel, type CircuitId, type DevelopmentCompetitionModelVersion, type RealCircuitId, type RealCircuitModelVersion } from "../../domain/circuits.ts";
import { f12026Brazil, f12026Lite12 } from "../../data/rosters/f1-2026-brazil.ts";
import type { SeasonRoster } from "../../domain/roster.ts";
import { isRacecraft2026Model } from "../../domain/circuits.ts";

import { developmentRoster, rosterFor } from "../../data/rosters/registry.ts";

import { dynamicDraw, fictionalDynamicModel } from "../engine/dynamic-inputs.ts";

import type { StrategyScenario, OpponentPolicy } from "../../domain/strategy.ts";

import { fictionalRacePreviewV2 } from "./fictional-race-preview-v2.ts";

import { generateStartingGrid } from "./starting-grid.ts";

import { cautionManifest } from "../engine/race-control.ts";

import { fictionalRacecraftPolicy } from "../engine/racecraft-policy.ts";

import { isCalibratedCorridorModel, isCorridorModel, type CorridorModelVersion } from "../../domain/corridors.ts";

import { bellaraCorridorModel, calibratedBellaraCorridorModel } from "./bellara-corridors.ts";



export type RaceFormatId = "quick-sprint" | "strategy-sprint" | "extended-race";



export const RACE_FORMATS: readonly { readonly id: RaceFormatId; readonly name: string; readonly laps: number; readonly description: string }[] = [

  { id: "quick-sprint", name: "QUICK SPRINT", laps: 8, description: "A concise race with immediate strategy decisions." },

  { id: "strategy-sprint", name: "STRATEGY SPRINT", laps: 15, description: "Longer stints make tyre choices and timing matter." },

  { id: "extended-race", name: "EXTENDED RACE", laps: 25, description: "A multi-stint test of pace, wear and pit decisions." },

];



const longRaceSettings = {

  // All numbers are invented Bellara scenario assumptions. The high wear cap

  // prevents the 8-lap tyre model from flatlining across a 25-lap no-stop run.

  compoundModel: {

    soft: { ...fictionalRacePreviewV2.compoundModel.soft, maxModeledWearLaps: 50 },

    medium: { ...fictionalRacePreviewV2.compoundModel.medium, degradationMsPerWearLap: 210, maxModeledWearLaps: 50 },

    hard: { ...fictionalRacePreviewV2.compoundModel.hard, degradationMsPerWearLap: 180, maxModeledWearLaps: 50 },

  },

} as const;



function policyForDriver(driverId: string, index: number, startingCompound: OpponentPolicy["nextCompound"]): OpponentPolicy {

  return {

    driverId, triggerWearLaps: 2, nextCompound: startingCompound === "soft" ? "hard" : "medium",

    maxStops: 4, minRemainingLaps: 2,

    longRace: {

      minimumStintLaps: 2 + index % 4,

      estimatedPitLossMs: 11_500 + index % 3 * 800,

      minimumGainMs: 600 + index % 4 * 450,

      preferredCompoundBiasMs: index % 2 === 0 ? 300 : 1_100,

    },

  };

}



function longScenario(id: RaceFormatId, laps: number): StrategyScenario {

  const opponentPolicyTemplates = fictionalRacePreviewV2.entries.map((entry, index) =>

    policyForDriver(entry.driverId, index, entry.startingCompound));

  return {

    ...fictionalRacePreviewV2,

    id: `fictional-bellara-${id}`,

    version: "3.1.0",

    raceLaps: laps,

    compoundModel: longRaceSettings.compoundModel,

    opponentPolicyTemplates,

    opponentPolicies: opponentPolicyTemplates.filter((policy) =>

      fictionalRacePreviewV2.entries.find((entry) => entry.driverId === policy.driverId)?.teamId !== fictionalRacePreviewV2.controlledTeamId),

  };

}



export const fictionalStrategySprintV3 = longScenario("strategy-sprint", 15);

export const fictionalExtendedRaceV3 = longScenario("extended-race", 25);



/** Quick sprint returns the original object to retain all Phase 2/3A regression results. */

export function scenarioForRaceFormat(id: RaceFormatId): StrategyScenario {

  if (id === "quick-sprint") return fictionalRacePreviewV2;

  if (id === "strategy-sprint") return fictionalStrategySprintV3;

  if (id === "extended-race") return fictionalExtendedRaceV3;

  throw new Error("Invalid race format ID");

}



/** Separate version preserves all historical v2 outputs and replay contracts. */

export function trafficScenarioForRaceFormat(id: RaceFormatId): StrategyScenario {

  const base = scenarioForRaceFormat(id);

  return {

    ...base, id: `${base.id}-traffic`, version: "4.0.0", modelVersion: "traffic-v3",

    trafficModel: {

      followingUnits: 26_000, minimumGapUnits: 650, followingPenaltyMs: 650,

      passingAdvantageMs: 180, defendingPaceMs: 120,

      zones: [

        { fromUnits: 80_000, toUnits: 240_000, difficultyMs: 80 },

        { fromUnits: 370_000, toUnits: 540_000, difficultyMs: 110 },

        { fromUnits: 930_000, toUnits: 999_000, difficultyMs: 70 },

      ],

    },

  };

}



/** A new fictional competition configuration; historical traffic-v3 stays intact. */

export function competitionScenarioForRaceFormat(id: RaceFormatId): StrategyScenario {

  const base = trafficScenarioForRaceFormat(id);

  const startingGrid = {

    mode: "qualifying" as const, provenance: "fictional" as const,

    // Qualifying-style scores intentionally differ from race baselines.

    // No variation in the default product scenario; the seed option is available for other fixtures.

    qualifyingLapTimeMs: Object.fromEntries(base.entries.map((entry, index) =>

      [entry.driverId, 60_000 + [0, 240, 600, 120, 360, 720, 840, 480][index]])),

    variationMs: 0, spacingUnits: 2_500,

  };

  return { ...base, id: `${base.id}-competition`, version: "5.0.0", modelVersion: "competition-v4",

    startingGrid, entries: generateStartingGrid(base.entries, startingGrid, base.seed) };

}



/** Small versioned headless fixture: a faster Veloce car must catch the slower Nord car. */

export function fictionalOvertakeTestV4(): StrategyScenario {

  const base = competitionScenarioForRaceFormat("quick-sprint");

  const entries = base.entries.filter((entry) => ["driver-003", "driver-006"].includes(entry.driverId));

  const startingGrid = { mode: "explicit" as const, provenance: "fictional" as const,

    positions: { "driver-006": 1, "driver-003": 2 }, spacingUnits: 5_000 };

  return { ...base, id: "fictional-bellara-overtake-test", version: "5.0.0", raceLaps: 3,

    controlledTeamId: "team-veloce", startingGrid,

    entries: generateStartingGrid(entries, startingGrid, base.seed),

    opponentPolicies: base.opponentPolicies.filter((policy) => policy.driverId === "driver-006"),

    opponentPolicyTemplates: base.opponentPolicyTemplates?.filter((policy) =>

      entries.some((entry) => entry.driverId === policy.driverId)) };

}



export function registeredScenarioForFormat(id: RaceFormatId, modelVersion: StrategyScenario["modelVersion"], seed?: number, scenarioId?: string): StrategyScenario {
  if (modelVersion === "dynamic-events-grid12-v7" || modelVersion === "dynamic-events-grid12-controlled-v7") {
    const dynamic = modelVersion === "dynamic-events-grid12-v7";
    if (scenarioId === officialLiteScenarioId(id, dynamic)) return officialLiteScenario(id, dynamic);
  }
  if (isRacecraft2026Model(modelVersion)) {
    if (modelVersion.endsWith("-v15")) {
      return paceStrategyScenario(modelVersion.split("-")[3] as CircuitId, id, !modelVersion.includes("-controlled"));
    }
    if (modelVersion.endsWith("-v14")) {
      return fullFieldRacecraftScenario(modelVersion.split("-")[3] as CircuitId, id, !modelVersion.includes("-controlled"));
    }
    return racecraft2026Scenario(modelVersion.split("-")[3] as CircuitId, id,
      !modelVersion.includes("-controlled"), modelVersion.startsWith("dynamic-events-f122-"), seed);
  }

  if (isDevelopmentCompetitionV12Model(modelVersion)) {
    return mappedDevelopmentScenario(modelVersion.split("-")[3] as RealCircuitId, id, !modelVersion.includes("controlled"), seed);
  }

  if (isDevelopmentCompetitionModel(modelVersion)) {
    return developmentCompetitionScenario(modelVersion.split("-")[3] as CircuitId, id, !modelVersion.includes("controlled"), seed);
  }

  if (isRealCircuitModel(modelVersion)) {
    return realCircuitScenario(realCircuitIdForModel(modelVersion), id, !modelVersion.includes("controlled"), modelVersion.includes("f122"));
  }
  if (isCalibratedCorridorModel(modelVersion) && modelVersion.includes("-monza-")) return monzaScenario(id, !modelVersion.includes("controlled"), modelVersion.includes("f122"));
  if (modelVersion === "dynamic-events-f122-corridor-v10" || modelVersion === "dynamic-events-f122-corridor-controlled-v10") return f1BellaraScenario(id, !modelVersion.includes("controlled"));

  if (isCalibratedCorridorModel(modelVersion)) return calibratedCorridorScenario(id, !modelVersion.includes("controlled"), modelVersion.includes("local22"));

  if (isCorridorModel(modelVersion)) return corridorScenario(id, !modelVersion.includes("controlled"), modelVersion.includes("local22"));

  if (/^dynamic-events-(grid22|local22)-team(-controlled)?-v8$/.test(modelVersion))

    return teamPitScenario(id, !modelVersion.includes("controlled"), modelVersion.includes("local22"));

  if (/^dynamic-events-(grid22|local22)-shared(-controlled)?-v7$/.test(modelVersion))

    return sharedPitScenario(id, !modelVersion.includes("controlled"), modelVersion.includes("local22"));

  if (/^dynamic-events-(grid22|local22)-calibrated(-controlled)?-v7$/.test(modelVersion))

    return calibratedFullGridScenario(id, !modelVersion.includes("controlled"), modelVersion.includes("local22"));

  if (/^dynamic-events-(grid12|grid22|local22)(-controlled)?-v7$/.test(modelVersion)) return fullGridScenario(id, modelVersion.includes("grid12") ? 12 : 22, !modelVersion.includes("controlled"), modelVersion.includes("local22"));

  if (modelVersion.startsWith("dynamic-events-")) return dynamicScenarioForFormat(id, modelVersion !== "dynamic-events-controlled-v7");

  if (modelVersion === "racecraft-v6" || modelVersion === "racecraft-dynamic-v6") return racecraftScenarioForFormat(id, modelVersion === "racecraft-dynamic-v6");

  if (modelVersion === "race-control-v5" || modelVersion === "race-control-dynamic-v5") return raceControlScenarioForFormat(id, modelVersion === "race-control-dynamic-v5");

  if (modelVersion === "competition-v4") return competitionScenarioForRaceFormat(id);

  return modelVersion === "traffic-v3" ? trafficScenarioForRaceFormat(id) : scenarioForRaceFormat(id);

}



/** Fictional v6 scenario; historical competition-v4 registration is unchanged. */

export function raceControlScenarioForFormat(id: RaceFormatId, dynamic = false): StrategyScenario {

  const base = competitionScenarioForRaceFormat(id);

  return { ...base, id: `${base.id}-${dynamic ? "dynamic" : "controlled"}`, version: "6.0.0",

    modelVersion: dynamic ? "race-control-dynamic-v5" : "race-control-v5",

    raceControlModel: { manifestVersion: 1, mode: dynamic ? "DYNAMIC" : "CONTROLLED", eventSeed: 2026,

      manifest: dynamic ? cautionManifest(2026, base.raceLaps) : [],

      yellowPacePpm: 1500000, vscPacePpm: 1600000, scLapTimeMs: 120000,

      catchupLapTimeMs: 90000, deploymentTicks: 100, restartTicks: 30, queueUnits: 4000 } };

}



/** AI policy revision only: inherited tyre, traffic, pit and caution physics. */

export function racecraftScenarioForFormat(id: RaceFormatId, dynamic = false): StrategyScenario {

  const base = raceControlScenarioForFormat(id, dynamic);

  return { ...base, id: `${base.id}-racecraft`, version: "7.0.0",

    modelVersion: dynamic ? "racecraft-dynamic-v6" : "racecraft-v6", racecraftPolicy: fictionalRacecraftPolicy };

}



/** Opt-in fictional revision. Historical model factories remain unchanged. */

export function dynamicScenarioForFormat(id: RaceFormatId, enabled = true): StrategyScenario {

  const base = racecraftScenarioForFormat(id, enabled);

  return { ...base, id: `${base.id}-events`, version: "8.0.0",

    modelVersion: enabled ? "dynamic-events-v7" : "dynamic-events-controlled-v7",

    dynamicModel: fictionalDynamicModel(base.entries.map(e => e.driverId), base.raceControlModel!.eventSeed, enabled) };

}



/** New configuration only; pace values are fictional slot parameters, never driver ratings. */

export function fullGridScenario(id: RaceFormatId, size: 12 | 22, enabled=false, real=false): StrategyScenario {
 if (real && size !== 22) throw new Error("The local November roster requires the complete 22-car grid");
 const roster=real
   ? rosterFor({id:"season-2026-11-07",version:"1.0.0",context:{kind:"season",seriesId:"formula-one",year:2026}})
   : developmentRoster(size);
 const family = real ? "local22" : size === 12 ? "grid12" : "grid22";
 return gridScenario(id, size, enabled, roster, `bellara-${id}-${family}-${enabled ? "dynamic" : "controlled"}`,
   `dynamic-events-${family}${enabled ? "" : "-controlled"}-v7`, "9.0.0");
}

function officialLiteScenarioId(id: RaceFormatId, enabled: boolean): string {
  return `bellara-${id}-official-lite12-${enabled ? "dynamic" : "controlled"}`;
}

export function isOfficialLiteScenarioId(id: string): boolean {
  return RACE_FORMATS.some(format => id === officialLiteScenarioId(format.id, false) || id === officialLiteScenarioId(format.id, true));
}

/** The official subset uses its own scenario identity and the historical 12-car equations. */
export function officialLiteScenario(id: RaceFormatId, enabled = false): StrategyScenario {
  return gridScenario(id, 12, enabled, f12026Lite12, officialLiteScenarioId(id, enabled),
    enabled ? "dynamic-events-grid12-v7" : "dynamic-events-grid12-controlled-v7", "10.0.0");
}

function gridScenario(id: RaceFormatId, size: 12 | 22, enabled: boolean, roster: SeasonRoster,
  scenarioId: string, modelVersion: StrategyScenario["modelVersion"], version: string): StrategyScenario {
  const base = dynamicScenarioForFormat(id, enabled);
  const entries = roster.drivers.map((driver, index) => ({
    ...base.entries[0],
    driverId: driver.driverId, teamId: driver.teamId, gridPosition: index + 1,
    baselineLapTimeMs: 62000 + (index * 7 % size) * 70,
    startingCompound: (["soft", "medium", "hard"] as const)[index % 3],
    performanceProvenance: {
      kind: "fictional" as const,
      source: "PITWALL balanced slot parameters; no real performance calibration",
      version: "1.0.0",
      notes: "Identity does not determine skill; authored abstract performance.",
    },
  }));
  const startingGrid = {
    mode: "qualifying" as const, provenance: "fictional" as const,
    spacingUnits: 2500, variationMs: 0,
    qualifyingLapTimeMs: Object.fromEntries(entries.map((entry, index) => [entry.driverId, 60000 + (index * 5 % size) * 80])),
  };
  const templates = entries.map((entry, index) => policyForDriver(entry.driverId, index, entry.startingCompound));
  const controlledTeamId = entries[0].teamId;
  return {
    ...base, id: scenarioId, version, modelVersion,
    roster: { id: roster.id, version: roster.version, context: roster.context },
    entries: generateStartingGrid(entries, startingGrid, base.seed), startingGrid, controlledTeamId,
    opponentPolicyTemplates: templates,
    opponentPolicies: templates.filter(policy => entries.find(entry => entry.driverId === policy.driverId)!.teamId !== controlledTeamId),
    dynamicModel: fictionalDynamicModel(entries.map(entry => entry.driverId), base.raceControlModel!.eventSeed, enabled),
  };
}



/** Fictional 22-car density calibration. The historical 9.0.0 scenarios stay

 * byte-for-byte unchanged; the fixed-step engine and all tyre/pit equations are

 * reused. Slot scores, not driver identity, determine the independent race pace.

 * At a 62.735 s population mean, the pace range grows from 1.470 to 2.646 s.

 * The 15,000-unit following window is ~0.93 s at the mean lap pace. */

export function calibratedFullGridScenario(id: RaceFormatId, enabled=false, real=false): StrategyScenario {

  const base = fullGridScenario(id, 22, enabled, real);

  const center = 62_735;

  const entries = base.entries.map((entry) => ({

    ...entry,

    baselineLapTimeMs: Math.round(center + (entry.baselineLapTimeMs - center) * 1.8),

    performanceProvenance: { ...entry.performanceProvenance, version: "2.0.0",

      notes: "Fictional slot pace spread calibrated for a 22-car field; no real driver or vehicle performance inference." },

  }));

  return { ...base, id: `${base.id}-calibrated`, version: "10.0.0",

    modelVersion: `dynamic-events-${real ? "local22" : "grid22"}-calibrated${enabled ? "" : "-controlled"}-v7` as StrategyScenario["modelVersion"],

    entries,

    trafficModel: { ...base.trafficModel!, followingUnits: 15_000, followingPenaltyMs: 400 } };

}



/** Version 11 adds team service capacity; every v10 racing parameter is inherited. */

export function sharedPitScenario(id: RaceFormatId, enabled=false, real=false): StrategyScenario {

  const base = calibratedFullGridScenario(id, enabled, real);

  return { ...base, id: `${base.id}-shared`, version: "11.0.0",

    modelVersion: base.modelVersion.replace("-calibrated", "-shared") as StrategyScenario["modelVersion"],

    sharedPitModel: { version: 1, approachUnits: 1000, clearanceUnits: 3000 } };

}



/** Version 12 changes only autonomous pit-command selection. The v10 pace,

 * v11 shared service resource and all older scenario factories remain intact. */

export function teamPitScenario(id: RaceFormatId, enabled=false, real=false): StrategyScenario {

  const base = sharedPitScenario(id, enabled, real);

  return { ...base, id: `${base.id}-team`, version: "12.0.0",

    modelVersion: base.modelVersion.replace("-shared", "-team").replace("-v7", "-v8") as StrategyScenario["modelVersion"],

    teamPitPolicy: { version: 1, decisionCooldownTicks: 10, deferTicks: 200,

      maximumDeferrals: 2, urgentWearRatioPpm: 2_500_000 } };

}



/** Version 13 adds bounded racing corridors to the existing traffic step. */

export function corridorScenario(id: RaceFormatId, enabled = false, real = false): StrategyScenario {

  const base = teamPitScenario(id, enabled, real);

  const modelVersion: CorridorModelVersion = `dynamic-events-${real ? "local22" : "grid22"}-corridor${enabled ? "" : "-controlled"}-v9`;

  return { ...base, id: `${base.id}-corridors`, version: "13.0.0", modelVersion,

    corridorModel: bellaraCorridorModel,

    trafficModel: { ...base.trafficModel!, minimumGapUnits: bellaraCorridorModel.clearanceUnits } };

}



/** Version 14 checks whether a two-car attack has space to finish in traffic. */

export function calibratedCorridorScenario(id: RaceFormatId, enabled = false, real = false): StrategyScenario {

  const base = corridorScenario(id, enabled, real);

  const modelVersion: CorridorModelVersion = `dynamic-events-${real ? "local22" : "grid22"}-corridor${enabled ? "" : "-controlled"}-v10`;

  return { ...base, id: `${base.id}-traffic`, version: "14.0.0", modelVersion,

    corridorModel: calibratedBellaraCorridorModel };

}



/** Pinned event identities with separately labelled fictional performance.

 * This new scenario reuses the complete v14 engine and Bellara geometry. */

export function f1BellaraScenario(id: RaceFormatId, enabled = false): StrategyScenario {

  const base = calibratedCorridorScenario(id, enabled);

  const identities = f12026Brazil.teams.flatMap(team => f12026Brazil.drivers.filter(d => d.teamId === team.teamId));

  const slots = [...base.entries].sort((a,b) => a.driverId.localeCompare(b.driverId, "en"));

  const entries = identities.map((driver,index) => ({

    ...slots[index], driverId:driver.driverId, teamId:driver.teamId,

    performanceProvenance:{kind:"fictional" as const,source:"PITWALL v14 slot calibration",version:"f1-bellara-1.0.0",

      notes:"Authored race and qualifying profiles. No inference from real driver reputation or event finishing order."},

  }));

  const grid = base.startingGrid;

  if (!grid || grid.mode !== "qualifying") throw Error("Expected qualifying calibration");

  const startingGrid = {...grid, qualifyingLapTimeMs:Object.fromEntries(entries.map((driver,index) =>

    [driver.driverId,grid.qualifyingLapTimeMs[slots[index].driverId]]))};

  const templates=entries.map((driver,index)=>policyForDriver(driver.driverId,index,driver.startingCompound));

  const controlledTeamId=identities[0].teamId;

  return {...base,id:`bellara-${id}-f1-2026-brazil-${enabled ? "dynamic" : "controlled"}`,version:"15.0.0",

    modelVersion:enabled ? "dynamic-events-f122-corridor-v10" : "dynamic-events-f122-corridor-controlled-v10",

    roster:{id:f12026Brazil.id,version:f12026Brazil.version,context:f12026Brazil.context},

    controlledTeamId,startingGrid,entries:generateStartingGrid(entries,startingGrid,base.seed),

    opponentPolicyTemplates:templates,opponentPolicies:templates.filter(p=>entries.find(d=>d.driverId===p.driverId)!.teamId!==controlledTeamId),

    dynamicModel:fictionalDynamicModel(entries.map(d=>d.driverId),base.raceControlModel!.eventSeed,enabled)};

}


/** Monza geometry and authored circuit calibration, separate from Bellara archives. */
export function monzaScenario(id:RaceFormatId, enabled=false, real=true):StrategyScenario {
 const base=real?f1BellaraScenario(id,enabled):calibratedCorridorScenario(id,enabled);
 return {...base,id:`monza-${id}-${real?'f122':'grid22'}-${enabled?'dynamic':'controlled'}`,version:'16.0.0',
  modelVersion:`dynamic-events-${real?'f122':'grid22'}-monza-corridor${enabled?'':'-controlled'}-v10`,
  circuit:{id:'monza',geometryVersion:'monza-1.0.0'},
  entries:base.entries.map(d=>({...d,baselineLapTimeMs:Math.round(d.baselineLapTimeMs*1.4)})),
  corridorModel:{...calibratedBellaraCorridorModel,geometry:'monza-1.0.0',attackOffset:6000,defendOffset:3000,separation:4800,shiftPerTick:600},
  trafficModel:{...base.trafficModel!,zones:[{fromUnits:0,toUnits:100000,difficultyMs:60},{fromUnits:500000,toUnits:600000,difficultyMs:80},{fromUnits:850000,toUnits:970000,difficultyMs:60}]},
  pitModel:{...base.pitModel,decisionUnits:910000,entryUnits:940000,serviceUnits:1008000,exitUnits:1060000},
  raceControlModel:{...base.raceControlModel!,scLapTimeMs:168000,catchupLapTimeMs:126000}};
}


/** New numerical scenarios pinned independently of the v14 engine and event roster. */
export function realCircuitScenario(circuitId: RealCircuitId, format: RaceFormatId, dynamic = false, realRoster = true): StrategyScenario {
  const base = realRoster ? f1BellaraScenario(format, dynamic) : calibratedCorridorScenario(format, dynamic);
  const track = realCircuit(circuitId);
  const modelVersion: RealCircuitModelVersion =
    `dynamic-events-${realRoster ? "f122" : "grid22"}-${circuitId}-mapped-corridor${dynamic ? "" : "-controlled"}-v10`;
  const attackOffset = Math.round(track.lateral * 950);
  // Spacing thresholds are specified in normalized lap units in the shared
  // engine. Convert the historical nominal distance to this circuit length.
  const relativeDistance = 5000 / track.lapMeters;
  const scale = (units: number) => Math.round(units * relativeDistance);
  const corridor = calibratedBellaraCorridorModel;
  return {
    ...base, id: `${circuitId}-${format}-${realRoster ? "f122" : "grid22"}-${dynamic ? "dynamic" : "controlled"}-mapped`,
    version: "17.0.0", modelVersion,
    circuit: currentCircuitReference(circuitId),
    entries: base.entries.map(entry => ({ ...entry, baselineLapTimeMs: Math.round(entry.baselineLapTimeMs * track.lapTimeScale) })),
    timingGates: [...track.sectors.map(f => Math.round(f * base.lapUnits)), base.lapUnits],
    corridorModel: {
      ...corridor, geometry: track.geometryVersion, attackOffset,
      defendOffset: Math.round(attackOffset * .48), separation: Math.round(attackOffset * .77),
      shiftPerTick: Math.round(attackOffset / 10), overlapUnits: scale(corridor.overlapUnits),
      attackGapUnits: scale(corridor.attackGapUnits), clearanceUnits: scale(corridor.clearanceUnits),
    },
    trafficModel: {
      ...base.trafficModel!,
      minimumGapUnits: scale(base.trafficModel!.minimumGapUnits),
      followingUnits: scale(base.trafficModel!.followingUnits),
      zones: track.passing.map(([start, end]) => ({
        fromUnits: Math.round(start * base.lapUnits), toUnits: Math.round(end * base.lapUnits),
        difficultyMs: circuitId === "monaco" ? 130 : 60,
      })),
    },
    pitModel: { ...base.pitModel, ...track.pit },
    raceControlModel: {
      ...base.raceControlModel!,
      scLapTimeMs: Math.round(base.raceControlModel!.scLapTimeMs * track.lapTimeScale),
      catchupLapTimeMs: Math.round(base.raceControlModel!.catchupLapTimeMs * track.lapTimeScale),
      queueUnits: scale(base.raceControlModel!.queueUnits),
    },
  };
}

// Fictional team pace and qualifying offsets are in reference-lap ms.
// Stable entrant keys carry the profiles independently of roster ordering.
const developmentTeamPace = {
  "entrant-001": [165, -125], "entrant-002": [-560, 125],
  "entrant-003": [-785, -280], "entrant-004": [410, -360],
  "entrant-005": [635, 510], "entrant-006": [-290, -585],
  "entrant-007": [93, 205], "entrant-008": [795, 365],
  "entrant-009": [-690, -110], "entrant-010": [340, 585],
  "entrant-011": [-120, -445],
} as const;

/** A seeded fictional weekend for the development entrants. Event seed
 * continues to govern incidents and cautions on its separate stream. */
export function developmentCompetitionScenario(circuit: CircuitId, format: RaceFormatId, dynamic = false, seed = 2026): StrategyScenario {
  const base = circuit === "bellara" ? calibratedCorridorScenario(format, dynamic) : realCircuitScenario(circuit, format, dynamic, false);
  const scale = circuit === "bellara" ? 1 : realCircuit(circuit).lapTimeScale;
  const modelVersion: DevelopmentCompetitionModelVersion = `dynamic-events-grid22-${circuit}-balance${dynamic ? "" : "-controlled"}-v11`;
  const form = (stream: string, id: string, amplitude: number) =>
    Math.round((2 * dynamicDraw(seed, `development-weekend-v1/${stream}`, id, 0, 0) - 1) * amplitude);
  const entries = base.entries.map(entry => {
    const [race] = developmentTeamPace[entry.teamId as keyof typeof developmentTeamPace];
    return { ...entry,
      baselineLapTimeMs: Math.round(scale * (62_735 + race + form("team-setup", entry.teamId, 310) + form("driver-race", entry.driverId, 290))),
      performanceProvenance: { ...entry.performanceProvenance, kind: "fictional" as const,
        source: "PITWALL development weekend", version: "3.0.0",
        notes: "Authored team offsets plus bounded, independently seeded driver and setup form." },
    };
  });
  const startingGrid = {
    mode: "qualifying" as const, provenance: "fictional" as const,
    spacingUnits: base.startingGrid!.spacingUnits, variationMs: 0,
    qualifyingLapTimeMs: Object.fromEntries(entries.map(entry => {
      const [race, qualifying] = developmentTeamPace[entry.teamId as keyof typeof developmentTeamPace];
      return [entry.driverId, Math.round(scale * (60_850 + race * .26 + qualifying
        + form("team-qualifying", entry.teamId, 320) + form("driver-qualifying", entry.driverId, 480)))];
    })),
  };
  const corridor = base.corridorModel!;
  if (corridor.version === 1) throw new Error("Development weekend requires calibrated corridors");
  return { ...base, seed, id: `${base.id}-balance`, version: "18.0.0", modelVersion,
    entries: generateStartingGrid(entries, startingGrid, seed), startingGrid,
    corridorModel: { ...corridor, version: 3 },
  };
}

/** Keeps the v11 development grid, pace and events but scales the attack
 * commitment window to the circuit lap time. This is a separate scenario
 * version so historical v11 saves and replays keep their exact results. */
export function mappedDevelopmentScenario(circuit: RealCircuitId, format: RaceFormatId, dynamic = false, seed = 2026): StrategyScenario {
  const base = developmentCompetitionScenario(circuit, format, dynamic, seed);
  const corridor = base.corridorModel!;
  if (corridor.version !== 3) throw new Error("Mapped development race requires balance corridors");
  const maximumAttackTicks = Math.round(180 * realCircuit(circuit).lapTimeScale);
  return { ...base, id: `${base.id}-attack`, version: "19.0.0",
    modelVersion: `dynamic-events-grid22-${circuit}-balance${dynamic ? "" : "-controlled"}-v12`,
    corridorModel: { ...corridor, maximumAttackTicks },
  };
}

/** New racecraft uses the preceding roster-specific performance and grid. */
export function racecraft2026Scenario(circuit: CircuitId, format: RaceFormatId, dynamic = false, realRoster = true, seed = 2026): StrategyScenario {
  const base = realRoster
    ? circuit === "bellara" ? f1BellaraScenario(format, dynamic) : realCircuitScenario(circuit, format, dynamic)
    : circuit === "bellara" ? developmentCompetitionScenario(circuit, format, dynamic, seed)
      : mappedDevelopmentScenario(circuit, format, dynamic, seed);
  const lapTimeScale = circuit === "bellara" ? 1 : realCircuit(circuit).lapTimeScale;
  return {
    ...base,
    id: `${base.id}-racecraft-2026`,
    version: "20.0.0",
    modelVersion: `dynamic-events-${realRoster ? "f122" : "grid22"}-${circuit}-racecraft${dynamic ? "" : "-controlled"}-v13`,
    corridorModel: {
      ...base.corridorModel!,
      version: 4,
      blockedOverlapTicks: 40,
      maximumAttackTicks: Math.round(180 * lapTimeScale),
    },
    trafficModel: { ...base.trafficModel!, followingPenaltyMs: 220 },
  };
}

/** Official full field races keep independent rules from saved v13 races. */
export function fullFieldRacecraftScenario(circuit: CircuitId, format: RaceFormatId, dynamic = false): StrategyScenario {
  const base = racecraft2026Scenario(circuit, format, dynamic);
  const corridor = base.corridorModel!;
  if (corridor.version !== 4) throw new Error("Expected baseline racecraft corridors");
  // Use the weekend's performance profiles for qualifying, with a separate
  // bounded lap variation. The old slot order could put one quick profile
  // ahead of several slow ones and bury the other quick profiles in traffic.
  const startingGrid = {
    mode: "qualifying" as const,
    provenance: "fictional" as const,
    spacingUnits: Math.max(base.startingGrid!.spacingUnits, base.trafficModel!.minimumGapUnits),
    variationMs: 450,
    qualifyingLapTimeMs: Object.fromEntries(base.entries.map(entry => [
      entry.driverId, entry.baselineLapTimeMs,
    ])),
  };
  return {
    ...base,
    id: `${base.id}-full-field`,
    version: "21.0.0",
    modelVersion: `dynamic-events-f122-${circuit}-racecraft${dynamic ? "" : "-controlled"}-v14`,
    startingGrid,
    entries: generateStartingGrid(base.entries, startingGrid, base.seed),
    corridorModel: { ...corridor, version: 5 },
  };
}

/** Pace and tyre calibration for newly started official 22-car races. */
export function paceStrategyScenario(circuit: CircuitId, format: RaceFormatId, dynamic = false): StrategyScenario {
  const base = fullFieldRacecraftScenario(circuit, format, dynamic);
  const corridor = base.corridorModel!;
  const traffic = base.trafficModel!;
  const lapTimeScale = circuit === "bellara" ? 1 : realCircuit(circuit).lapTimeScale;
  const scaleMs = (ms: number) => Math.round(ms * lapTimeScale);
  const scaleTyre = (tyre: StrategyScenario["compoundModel"]["medium"]) => ({
    ...tyre, degradationMsPerWearLap: scaleMs(tyre.degradationMsPerWearLap),
    // Keep degradation active through a full 25-lap stint, even on softs at PUSH.
    maxModeledWearLaps: 70,
  });
  const narrow = circuit === "monaco";
  return {
    ...base,
    id: `${base.id}-pace-strategy`,
    version: "22.0.0",
    modelVersion: `dynamic-events-f122-${circuit}-racecraft${dynamic ? "" : "-controlled"}-v15`,
    paceModel: {
      PUSH: { lapOffsetMs: scaleMs(-850), wearMultiplierPpm: 1_950_000 },
      BALANCED: base.paceModel.BALANCED,
      MANAGE: { lapOffsetMs: scaleMs(650), wearMultiplierPpm: 580_000 },
    },
    compoundModel: {
      soft: scaleTyre(base.compoundModel.soft),
      medium: scaleTyre(base.compoundModel.medium),
      hard: scaleTyre(base.compoundModel.hard),
    },
    trafficModel: { ...traffic, passingAdvantageMs: narrow ? traffic.passingAdvantageMs : 105 },
    corridorModel: {
      ...corridor,
      attackGapUnits: narrow ? corridor.attackGapUnits
        : Math.min(traffic.followingUnits, Math.round(corridor.attackGapUnits * 1.25)),
      cooldownTicks: narrow ? corridor.cooldownTicks : 32,
    },
    racecraftPolicy: {
      ...fictionalRacecraftPolicy,
      minimumAdvantageMs: scaleMs(narrow ? 400 : 300),
      extraWearBudgetPpm: 190_000,
      maximumAttackDegradationMs: scaleMs(fictionalRacecraftPolicy.maximumAttackDegradationMs),
      conserveEntryDegradationMs: scaleMs(fictionalRacecraftPolicy.conserveEntryDegradationMs),
      conserveExitDegradationMs: scaleMs(fictionalRacecraftPolicy.conserveExitDegradationMs),
    },
  };
}

