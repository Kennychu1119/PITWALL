import { isRacecraft2026Model, isRealCircuitModel, type CircuitReference } from "../../domain/circuits.ts";
import type { RaceCommand, StrategyScenario, StrategyState } from "../../domain/strategy.ts";

import type { TyreCompound } from "../../domain/simulation.ts";

import type { RaceSetup } from "../runtime/pre-race.ts";

import { configureRaceScenario } from "../runtime/pre-race.ts";

import type { PlayerSubmission, RaceRuntime, PlaybackSpeed } from "../runtime/race-runtime.ts";

import { isOfficialLiteScenarioId, RACE_FORMATS, registeredScenarioForFormat } from "../scenarios/fictional-race-formats.ts";

import { stableJson } from "../strategy-lab/comparison-config.ts";

import { validateTeamSchedule, type TeamStrategyHistory, type TeamAction } from '../runtime/team-strategy.ts';

import { isCalibratedCorridorModel, isCorridorModel } from "../../domain/corridors.ts";



export const RACE_SAVE_ENGINE_VERSION = "pitwall-strategy-engine-2.0.0";

export const TRAFFIC_SAVE_ENGINE_VERSION = "pitwall-traffic-engine-3.0.0";

export const CAUTION_SAVE_ENGINE_VERSION = "pitwall-race-control-engine-5.0.0";

export const COMPETITION_SAVE_ENGINE_VERSION = "pitwall-competition-engine-4.0.0";

export const RACECRAFT_SAVE_ENGINE_VERSION = "pitwall-racecraft-engine-6.0.0";

export const DYNAMIC_SAVE_ENGINE_VERSION = "pitwall-dynamic-events-engine-7.0.0";

export const TEAM_SAVE_ENGINE_VERSION = "pitwall-team-pit-engine-8.0.0";

export const CORRIDOR_SAVE_ENGINE_VERSION = "pitwall-corridor-engine-9.0.0";

export const CALIBRATED_CORRIDOR_SAVE_ENGINE_VERSION = "pitwall-corridor-engine-10.0.0";
export const PACK_RACING_SAVE_ENGINE_VERSION = "pitwall-corridor-engine-11.0.0";

export const MAX_SAVE_BYTES = 12 * 1024 * 1024;

const LEGACY_SAVE_BYTES = 4 * 1024 * 1024;

export const MAX_SAVE_COMMANDS = 2048;

export const MAX_SAVE_TICK = 60_000;

export interface RaceSaveView {

  readonly selectedDriverId: string;

  readonly commandTargetId: string;

  readonly mode: "explore" | "engineer";

  readonly speed: PlaybackSpeed;

}

export type RaceCheckpoint = Omit<StrategyState, "scenario">;

export interface RaceSave {

  readonly kind: "pitwall-race-save";

  readonly schemaVersion: 1 | 2;

  readonly teamStrategy?: TeamStrategyHistory;

  readonly engineVersion: typeof RACE_SAVE_ENGINE_VERSION | typeof TRAFFIC_SAVE_ENGINE_VERSION | typeof COMPETITION_SAVE_ENGINE_VERSION | typeof CAUTION_SAVE_ENGINE_VERSION | typeof RACECRAFT_SAVE_ENGINE_VERSION | typeof DYNAMIC_SAVE_ENGINE_VERSION | typeof TEAM_SAVE_ENGINE_VERSION | typeof CORRIDOR_SAVE_ENGINE_VERSION | typeof CALIBRATED_CORRIDOR_SAVE_ENGINE_VERSION | typeof PACK_RACING_SAVE_ENGINE_VERSION;

  readonly scenario: { readonly id: string; readonly version: string; readonly modelVersion: StrategyScenario["modelVersion"]; readonly circuit?: CircuitReference; readonly roster?: { readonly id: string; readonly version: string } };

  readonly initial: { readonly setup: RaceSetup; readonly seed: number; readonly controlledDriverIds: readonly string[] };

  readonly playerJournal: readonly PlayerSubmission[];

  /** Evidence to verify by replay. NEVER hydrated directly into an engine runtime. */

  readonly checkpoint: RaceCheckpoint;

  readonly view: RaceSaveView;

}



export function raceCheckpoint(state: StrategyState): RaceCheckpoint {

  const { scenario: _scenario, ...checkpoint } = state;

  void _scenario;

  return checkpoint;

}



function saveEngineVersion(model: string | undefined): RaceSave["engineVersion"] {
  if (model && isRacecraft2026Model(model)) return PACK_RACING_SAVE_ENGINE_VERSION;

  if (model && isCalibratedCorridorModel(model)) return CALIBRATED_CORRIDOR_SAVE_ENGINE_VERSION;

  if (model && isCorridorModel(model)) return CORRIDOR_SAVE_ENGINE_VERSION;

  if (model?.endsWith("-team-v8") || model?.endsWith("-team-controlled-v8")) return TEAM_SAVE_ENGINE_VERSION;

  if (model?.startsWith("dynamic-events-")) return DYNAMIC_SAVE_ENGINE_VERSION;

  if (model?.startsWith("racecraft-")) return RACECRAFT_SAVE_ENGINE_VERSION;

  if (model?.startsWith("race-control-")) return CAUTION_SAVE_ENGINE_VERSION;

  if (model === "competition-v4") return COMPETITION_SAVE_ENGINE_VERSION;

  return model === "traffic-v3" ? TRAFFIC_SAVE_ENGINE_VERSION : RACE_SAVE_ENGINE_VERSION;

}



/** Full authoritative equality, including scenario, every driver, all events,

 * submitted/accepted commands, rejections, pending commands and timing history. */

export function authoritativeStateJson(state: StrategyState): string { return stableJson(state); }

export function authoritativeStatesEqual(a: StrategyState, b: StrategyState): boolean {

  return authoritativeStateJson(a) === authoritativeStateJson(b);

}



function exact(value: unknown, keys: readonly string[], label: string): Record<string, unknown> {

  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${label}: expected object`);

  const item = value as Record<string, unknown>;

  if (Object.keys(item).length !== keys.length || keys.some((key) => !Object.hasOwn(item, key))) throw new Error(`${label}: unexpected or missing properties`);

  return item;

}

function integer(value: unknown, max: number, label: string): asserts value is number {

  if (!Number.isSafeInteger(value) || (value as number) < 0 || (value as number) > max) throw new Error(`${label}: invalid nonnegative integer`);

}

function safeId(value: unknown, label: string): asserts value is string {

  if (typeof value !== "string" || !value.trim() || value.length > 128) throw new Error(`${label}: invalid identifier`);

}



/** Bounded data-only JSON. Detailed checkpoint semantics are validated by exact

 * equality against the engine-generated state, not by trusting imported fields. */

function validateTree(root: unknown): void {

  let nodes = 0;

  const visit = (value: unknown, depth: number) => {

    if (++nodes > 900_000 || depth > 24) throw new Error("Save structure exceeds safety limits");

    if (typeof value === "number" && !Number.isSafeInteger(value)) throw new Error("Save contains a non-finite or unsafe number");

    if (typeof value === "string" && value.length > 4096) throw new Error("Save string exceeds safety limit");

    if (Array.isArray(value)) {

      if (value.length > 50_000) throw new Error("Save array exceeds safety limit");

      value.forEach((item) => visit(item, depth + 1));

    } else if (value && typeof value === "object") {

      for (const [key, child] of Object.entries(value)) {

        if (["__proto__", "constructor", "prototype"].includes(key)) throw new Error("Unsafe save property");

        visit(child, depth + 1);

      }

    }

  };

  visit(root, 0);

}



function savesRosterIdentity(scenario: { readonly id: string; readonly modelVersion: StrategyScenario["modelVersion"] }): boolean {
  return isRealCircuitModel(scenario.modelVersion) || isRacecraft2026Model(scenario.modelVersion) || isOfficialLiteScenarioId(scenario.id);
}

export function scenarioFromRaceSave(save: RaceSave): StrategyScenario {

  const base = registeredScenarioForFormat(save.initial.setup.formatId, save.scenario.modelVersion, save.initial.seed, save.scenario.id);

  if (save.scenario.id !== base.id || save.scenario.version !== base.version || save.scenario.modelVersion !== base.modelVersion) {

    throw new Error("Unsupported scenario/model version. No automatic migration is available.");

  }

  if (savesRosterIdentity(base)) {
    const roster = { id: base.roster.id, version: base.roster.version };
    if (stableJson(save.scenario.circuit ?? null) !== stableJson(base.circuit ?? null)
      || stableJson(save.scenario.roster) !== stableJson(roster)) {
      throw new Error("Saved circuit or roster does not match its registered version");
    }
  }
  return configureRaceScenario({ ...base, seed: save.initial.seed }, save.initial.setup);

}



/** Validates the envelope and replay inputs. Call restoreRaceSave to validate the

 * checkpoint itself. An imported checkpoint is NEVER accepted just by parsing. */

export function parseRaceSave(json: string): RaceSave {

  if (json.length > MAX_SAVE_BYTES) throw new Error("Race save exceeds 12 MiB limit");

  const bytes = new TextEncoder().encode(json).length;

  if (bytes > MAX_SAVE_BYTES) throw new Error("Race save exceeds 12 MiB limit");

  return validateParsedRaceSave(JSON.parse(json), bytes);

}



/** For decoded JSON envelopes that already measured the encoded source size. */

export function validateParsedRaceSave(raw: unknown, bytes: number): RaceSave {

  if (bytes > MAX_SAVE_BYTES) throw new Error("Race save exceeds 12 MiB limit");

  const largeGrid = typeof raw === "object" && raw !== null && "scenario" in raw && /dynamic-events-(grid12|grid22|local22|f122)/.test(String((raw as RaceSave).scenario?.modelVersion));

  if (!largeGrid && bytes > LEGACY_SAVE_BYTES) throw new Error("Race save exceeds legacy 4 MiB limit");

  validateTree(raw);

  const hasPlan=(raw as RaceSave)?.schemaVersion===2;

  const root = exact(raw, ["kind", "schemaVersion", "engineVersion", "scenario", "initial", "playerJournal", "checkpoint", "view", ...(hasPlan?['teamStrategy']:[])], "Race save");

  if (root.kind !== "pitwall-race-save" || ![1,2].includes(root.schemaVersion as number)

    || root.engineVersion !== saveEngineVersion((root.scenario as RaceSave["scenario"])?.modelVersion)) {

    throw new Error("Unsupported race-save schema/engine version. No automatic migration is available.");

  }

  const savedScenario = root.scenario as RaceSave["scenario"];
  const savedModel = savedScenario.modelVersion;
  const mapped = isRealCircuitModel(savedModel) || (isRacecraft2026Model(savedModel) && !savedModel.includes("-bellara-"));
  const savesRoster = savesRosterIdentity(savedScenario);
  exact(root.scenario, ["id", "version", "modelVersion", ...(mapped ? ["circuit"] : []), ...(savesRoster ? ["roster"] : [])], "Scenario");

  const initial = exact(root.initial, ["setup", "seed", "controlledDriverIds"], "Initial conditions");

  integer(initial.seed, 0xffffffff, "Seed");

  const modelVersion = (root.scenario as RaceSave["scenario"]).modelVersion;

  const setup = exact(initial.setup, ["formatId", "managedTeamId", "startingTyres", ...(modelVersion.startsWith("race-control-") || (modelVersion.startsWith("racecraft-") || modelVersion.startsWith("dynamic-events-")) ? ["eventSeed"] : [])], "Setup");

  const base = registeredScenarioForFormat(setup.formatId as RaceSetup["formatId"], modelVersion, initial.seed as number, savedScenario.id);

  const controlled = base.entries.filter((entry) => entry.teamId === setup.managedTeamId).map((entry) => entry.driverId);

  if (!controlled.length || stableJson(initial.controlledDriverIds) !== stableJson(controlled)) throw new Error("Invalid controlled driver/team references");

  const tyres = exact(setup.startingTyres, controlled, "Starting tyres");

  if (Object.values(tyres).some((compound) => !["soft", "medium", "hard"].includes(compound as string))) throw new Error("Invalid starting tyre compound");

  const cp = exact(root.checkpoint, ["outputKind", "tick", "elapsedMs", "status", "chequeredAtUs", "winnerId", "completedAtUs",

    "drivers", "events", "submittedCommands", "commands", "commandResults", "strategyEvents", ...(base.raceControlModel ? ["raceControl"] : []), ...(base.dynamicModel ? ["dynamic"] : []), ...(base.sharedPitModel ? ["pitBoxes"] : []), ...(base.teamPitPolicy ? ["aiTeamPit"] : []), ...(base.corridorModel ? ["corridorBattles"] : [])], "Checkpoint");

  integer(cp.tick, MAX_SAVE_TICK, "Saved tick");

  if (cp.elapsedMs !== cp.tick * 100 || !["running", "chequered", "completed"].includes(cp.status as string) || cp.outputKind !== "simplified-simulation") throw new Error("Invalid simulation clock/phase");

  for (const field of ["drivers", "events", "submittedCommands", "commands", "commandResults", "strategyEvents"]) {

    if (!Array.isArray(cp[field])) throw new Error(`Checkpoint ${field}: expected array`);

  }

  if (!Array.isArray(root.playerJournal) || root.playerJournal.length > MAX_SAVE_COMMANDS) throw new Error("Player journal exceeds 2048 commands or is not an array");

  let lastTick = 0;

  for (const value of root.playerJournal) {

    const insertion = exact(value, ["afterTick", "command"], "Command insertion");

    integer(insertion.afterTick, cp.tick, "Insertion tick");

    if (insertion.afterTick < lastTick) throw new Error("Player journal insertion order is invalid");

    lastTick = insertion.afterTick;

    const command = insertion.command as RaceCommand;

    if (!command || !["SET_PACE", "REQUEST_PIT"].includes(command.type)) throw new Error("Unsupported player command type");

    exact(command, ["id", "targetDriverId", "issuedTick", "effectiveTick", "source", "type", command.type === "SET_PACE" ? "pace" : "compound"], "Player command");

    safeId(command.id, "Command ID");

    if (command.source !== "player" || !base.entries.some((entry) => entry.driverId === command.targetDriverId)) throw new Error("Invalid command source/driver reference");

    integer(command.issuedTick, MAX_SAVE_TICK, "Issued tick");

    integer(command.effectiveTick, MAX_SAVE_TICK + 1, "Effective tick");

    if (command.type === "SET_PACE" && !["PUSH", "BALANCED", "MANAGE"].includes(command.pace)) throw new Error("Invalid command pace");

    if (command.type === "REQUEST_PIT" && !["soft", "medium", "hard"].includes(command.compound)) throw new Error("Invalid command compound");

    // A well-formed but unauthorized/duplicate/late command can be a legitimate

    // rejection in the history. Only engine replay can confirm that rejection.

  }

  const view = exact(root.view, ["selectedDriverId", "commandTargetId", "mode", "speed"], "Viewing preferences");

  if (!base.entries.some((entry) => entry.driverId === view.selectedDriverId) || !controlled.includes(view.commandTargetId as string)

    || !["explore", "engineer"].includes(view.mode as string) || ![1, 2, 4].includes(view.speed as number)) throw new Error("Invalid viewing preferences or command authority");

  const save = raw as RaceSave;

  scenarioFromRaceSave(save);

  if(hasPlan){

    const history=save.teamStrategy;

    if(!history||history.schemaVersion!==1||!Array.isArray(history.revisions)||history.revisions.length>256)throw Error('Invalid team strategy history');

    let tick=0;const submitted=new Map<string,string>();

    for(const revision of history.revisions){

      integer(revision.afterTick,save.checkpoint.tick,'Plan revision tick');

      if(revision.afterTick<tick||typeof revision.active!=='boolean'||typeof revision.reason!=='string'||revision.reason.length>128)throw Error('Invalid plan revision');tick=revision.afterTick;

      validateTeamSchedule(revision.plan,scenarioFromRaceSave(save));

      if(!Array.isArray(revision.actions)||revision.actions.length!==revision.plan.actions.length)throw Error('Invalid plan action state');

      if(new Set(revision.actions.map((a:{id:string})=>a.id)).size!==revision.actions.length)throw Error('Duplicate plan action state');

      for(const action of revision.actions){

        const planned=revision.plan.actions.find((a:TeamAction)=>a.id===action.id);

        const {status,commandId,...payload}=action;

        if(stableJson(payload)!==stableJson(planned)||!['planned','submitted','canceled','missed','retired'].includes(status))throw Error('Invalid planned action');

        if(submitted.has(action.id)&&(status!=='submitted'||commandId!==submitted.get(action.id)))throw Error('Submitted plan action was reset');

        if(status==='submitted'){

          const insertion=save.playerJournal.find(i=>i.command.id===commandId);

          if(!insertion||insertion.afterTick>revision.afterTick||insertion.command.targetDriverId!==action.driverId||insertion.command.type!==action.type|| (insertion.command.type==='REQUEST_PIT'?insertion.command.compound!==action.compound:insertion.command.pace!==action.pace))throw Error('Plan command link mismatch');

          submitted.set(action.id,commandId!);

        }else if(commandId!==undefined)throw Error('Unsubmitted action has command ID');

      }

    }

  }

  return save;

}



export function createRaceSave(runtime: RaceRuntime, view: RaceSaveView): RaceSave {

  const { state } = runtime;

  const format = RACE_FORMATS.find((format) => registeredScenarioForFormat(format.id, state.scenario.modelVersion, undefined, state.scenario.id).id === state.scenario.id);

  if (!format) throw new Error("Cannot save an unregistered scenario");

  const controlled = state.scenario.entries.filter((entry) => entry.teamId === state.scenario.controlledTeamId);

  const setup: RaceSetup = { ...(state.scenario.raceControlModel ? { eventSeed: state.scenario.raceControlModel.eventSeed } : {}), formatId: format.id, managedTeamId: state.scenario.controlledTeamId,

    startingTyres: Object.fromEntries(controlled.map((entry) => [entry.driverId, entry.startingCompound])) as Record<string, TyreCompound> };

  if (stableJson(runtime.playerJournal.map((insertion) => insertion.command)) !== stableJson(state.submittedCommands.filter((command) => command.source === "player"))) {

    throw new Error("Player journal is incomplete; this race cannot be saved reproducibly");

  }

  const save: RaceSave = { kind: "pitwall-race-save", schemaVersion: runtime.teamStrategy?2:1,

    ...(runtime.teamStrategy?{teamStrategy:runtime.teamStrategy}:{}),

    engineVersion: saveEngineVersion(state.scenario.modelVersion),

    scenario: {
      id: state.scenario.id, version: state.scenario.version, modelVersion: state.scenario.modelVersion,
      ...(savesRosterIdentity(state.scenario) ? {
        ...(state.scenario.circuit ? { circuit: state.scenario.circuit } : {}),
        roster: { id: state.scenario.roster.id, version: state.scenario.roster.version },
      } : {}),
    },

    initial: { setup, seed: state.scenario.seed, controlledDriverIds: controlled.map((entry) => entry.driverId) },

    playerJournal: runtime.playerJournal, checkpoint: raceCheckpoint(state), view };

  if (stableJson(scenarioFromRaceSave(save)) !== stableJson(state.scenario)) throw new Error("Numerical scenario differs from its registered version; save refused");

  return parseRaceSave(stableJson(save)); // Detached from future UI/runtime changes.

}



export function serializeRaceSave(save: RaceSave): string { return stableJson(save); }

