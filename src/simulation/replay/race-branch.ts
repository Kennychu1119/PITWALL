import type { RaceRuntime } from "../runtime/race-runtime.ts";
import { createRaceSave, parseRaceSave, serializeRaceSave, type RaceSave } from "../persistence/race-save.ts";
import { restoreRaceSaveAsync, RaceRestoreCancelled } from "../persistence/race-replay.ts";
import { ReplayController, type ReplayOptions } from "./replay-controller.ts";
import { parseReplayRecord, serializeReplayRecord, MAX_REPLAY_BYTES, type ReplayRecord } from "./replay-record.ts";
import { stableJson } from "../strategy-lab/comparison-config.ts";
import { getRaceOrder } from "../engine/selectors.ts";
import { strategyAtTick } from '../runtime/team-strategy.ts';

export const BRANCH_BOUNDARY = "POST_TICK_AFTER_RECORDED_INPUTS" as const;
export const MAX_BRANCH_BYTES = MAX_REPLAY_BYTES * 2 + 4096;
export const BRANCH_SLOT = "pitwall.branch.v1";
export interface BranchPoint {
  readonly tick: number;
  readonly boundary: typeof BRANCH_BOUNDARY;
  readonly parentId: string;
  readonly stateHash: string;
  readonly commandHistoryHash: string;
}
/** Self-contained: parent owns scenario/manifest/fork evidence; continuation owns
 * the branch journal/checkpoint. Inherited prefixes are checked, never trusted. */
export interface BranchRecord {
  readonly kind: "pitwall-race-branch";
  readonly schemaVersion: 1;
  readonly parent: ReplayRecord;
  readonly fork: BranchPoint;
  readonly continuation: RaceSave;
}
export interface RaceBranch { readonly parent: ReplayRecord; readonly fork: BranchPoint; readonly runtime: RaceRuntime }
export async function fingerprint(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(stableJson(value)));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}
function parentIdentity(parent: ReplayRecord) {
  const { view: _view, ...authority } = parent.source; void _view;
  return authority;
}
/** Caller supplies a verified historical controller, never a rendered snapshot.
 * Capture before awaiting hashes: ongoing replay cannot move the fork boundary. */
export async function forkReplay(replay: ReplayController, signal?: AbortSignal): Promise<RaceBranch> {
  const state = structuredClone(replay.state), parent = structuredClone(replay.record);
  if (state.status === "completed") throw new Error("Race already completed. Seek to an earlier tick to branch.");
  const playerJournal = parent.source.playerJournal.filter(input => input.afterTick <= state.tick);
  const fork: BranchPoint = { tick: state.tick, boundary: BRANCH_BOUNDARY,
    parentId: await fingerprint(parentIdentity(parent)), stateHash: await fingerprint(state), commandHistoryHash: await fingerprint(playerJournal) };
  if (signal?.aborted) throw new RaceRestoreCancelled();
  const inheritedPlan=strategyAtTick(parent.source.teamStrategy,state.tick);
  const lastPlan=inheritedPlan?.revisions.at(-1);
  const teamStrategy=inheritedPlan&&lastPlan?{...inheritedPlan,revisions:[...inheritedPlan.revisions,{...lastPlan,afterTick:state.tick,active:false,reason:'Branch: activate future plan explicitly'}]}:inheritedPlan;
  return { parent, fork, runtime: { state, playerJournal: structuredClone(playerJournal), playing: false, accumulatorMs: 0, speed: 1,
    ...(teamStrategy?{teamStrategy}:{}) } };
}
export function captureBranch(branch: RaceBranch): BranchRecord {
  return { kind: "pitwall-race-branch", schemaVersion: 1, parent: branch.parent, fork: branch.fork,
    continuation: createRaceSave(branch.runtime, branch.parent.source.view) };
}
export function serializeBranch(record: BranchRecord): string { return stableJson(record); }
function exactKeys(value: unknown, keys: string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).sort().join() !== keys.sort().join()) throw new Error("Invalid branch object structure");
}
export async function restoreBranch(json: string, options: ReplayOptions = {}): Promise<RaceBranch> {
  const check = () => { if (options.signal?.aborted) throw new RaceRestoreCancelled(); };
  check();
  if (json.length > MAX_BRANCH_BYTES || new TextEncoder().encode(json).length > MAX_BRANCH_BYTES) throw new Error("Branch file exceeds size limit");
  const raw = JSON.parse(json) as BranchRecord;
  exactKeys(raw, ["kind", "schemaVersion", "parent", "fork", "continuation"]);
  if (raw.kind !== "pitwall-race-branch" || raw.schemaVersion !== 1) throw new Error("Unsupported branch schema version");
  exactKeys(raw.fork, ["tick", "boundary", "parentId", "stateHash", "commandHistoryHash"]);
  if (raw.fork.boundary !== BRANCH_BOUNDARY || !Number.isSafeInteger(raw.fork.tick) || raw.fork.tick < 0) throw new Error("Invalid fork boundary");
  if ([raw.fork.parentId, raw.fork.stateHash, raw.fork.commandHistoryHash].some(value => typeof value !== "string" || !/^[a-f0-9]{64}$/.test(value))) throw new Error("Invalid branch fingerprint");
  const parent = parseReplayRecord(JSON.stringify(raw.parent));
  const continuation = parseRaceSave(JSON.stringify(raw.continuation));
  if (stableJson(continuation.scenario) !== stableJson(parent.source.scenario) || stableJson(continuation.initial) !== stableJson(parent.source.initial)
    || continuation.engineVersion !== parent.source.engineVersion || continuation.checkpoint.tick < raw.fork.tick) throw new Error("Branch model/setup differs from its parent");
  const inherited = parent.source.playerJournal.filter(input => input.afterTick <= raw.fork.tick);
  const inheritedPlans=strategyAtTick(parent.source.teamStrategy,raw.fork.tick)?.revisions??[];
  if(stableJson(continuation.teamStrategy?.revisions.slice(0,inheritedPlans.length)??[])!==stableJson(inheritedPlans))throw Error('Branch changed historical planning records');
  if (stableJson(continuation.playerJournal.slice(0, inherited.length)) !== stableJson(inherited)
    || continuation.playerJournal.slice(inherited.length).some(input => input.afterTick < raw.fork.tick)) throw new Error("Branch changed pre-fork command history");
  const replay = await ReplayController.open(serializeReplayRecord(parent), options);
  try {
    await replay.seek(raw.fork.tick, options);
    const expected = await forkReplay(replay, options.signal);
    if (stableJson(expected.fork) !== stableJson(raw.fork)) throw new Error("Branch parent/fork fingerprint mismatch");
    const restored = await restoreRaceSaveAsync(serializeRaceSave(continuation), options);
    check();
    return { parent, fork: expected.fork, runtime: restored.runtime };
  } finally { replay.dispose(); }
}

/** Completed-lap comparisons only; missing/lapped samples remain null. */
export function compareBranch(branch: RaceBranch, driverId: string) {
  const original = branch.parent.source.checkpoint;
  const alternative = branch.runtime.state;
  const a = original.drivers.find(driver => driver.driverId === driverId);
  const b = alternative.drivers.find(driver => driver.driverId === driverId);
  if (!a || !b) throw new Error("Unknown comparison driver");
  const complete = original.status === "completed" && alternative.status === "completed";
  const originalState = { ...alternative, ...original, scenario: alternative.scenario };
  return { complete, originalPosition: complete ? getRaceOrder(originalState).findIndex(d => d.driverId === driverId) + 1 : null,
    alternativePosition: complete ? getRaceOrder(alternative).findIndex(d => d.driverId === driverId) + 1 : null,
    originalFinishUs: a.finishAtUs, alternativeFinishUs: b.finishAtUs,
    finishDeltaUs: complete && a.completedLaps === b.completedLaps && a.finishAtUs !== null && b.finishAtUs !== null ? b.finishAtUs - a.finishAtUs : null,
    lapsComparable: a.completedLaps === b.completedLaps && a.status !== "retired" && b.status !== "retired",
    laps: Array.from({ length: Math.max(a.lapTimesUs.length, b.lapTimesUs.length) }, (_, i) => ({ lap: i + 1, originalUs: a.lapTimesUs[i] ?? null, alternativeUs: b.lapTimesUs[i] ?? null })),
    originalEvents: original.strategyEvents.filter(e => e.driverId === driverId && !["gap-sample", "traffic-entered", "traffic-cleared"].includes(e.type)),
    alternativeEvents: alternative.strategyEvents.filter(e => e.driverId === driverId && !["gap-sample", "traffic-entered", "traffic-cleared"].includes(e.type)),
    originalControl: original.raceControl?.history ?? [], alternativeControl: alternative.raceControl?.history ?? [] };
}
