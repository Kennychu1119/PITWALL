import type { StrategyState } from "../../domain/strategy.ts";
import { createRace } from "../engine/create-race.ts";
import { stepStrategyRace } from "../engine/step-strategy-race.ts";
import { insertRecordedInputs } from "./recorded-inputs.ts";
import type { RaceRuntime } from "../runtime/race-runtime.ts";
import { advanceRuntime } from '../runtime/race-runtime.ts';
import { MAX_SAVE_TICK, parseRaceSave, raceCheckpoint, scenarioFromRaceSave, type RaceSave } from "./race-save.ts";

export interface RaceRestoration {
  readonly save: RaceSave;
  readonly state: StrategyState;
  readonly nextInput: number;
  readonly verified: boolean;
}
export interface RestoredRace { readonly save: RaceSave; readonly runtime: RaceRuntime }

function insertInputs(session: RaceRestoration): RaceRestoration {
  return insertRecordedInputs(session, session.save.playerJournal);
}

/** Compare against validated JSON without allocating two canonical copies.
 * Object key order is irrelevant. JSON omits undefined object properties. */
export function matchesRecordedCheckpoint(actual: unknown, expected: unknown): boolean {
  if (actual === expected) return true;
  if (Array.isArray(actual)) {
    if (!Array.isArray(expected) || actual.length !== expected.length) return false;
    for (let i = 0; i < actual.length; i++) if (!matchesRecordedCheckpoint(actual[i] ?? null, expected[i])) return false;
    return true;
  }
  if (!actual || !expected || typeof actual !== "object" || typeof expected !== "object" || Array.isArray(expected)) return false;
  const left = actual as Record<string, unknown>;
  const right = expected as Record<string, unknown>;
  let keys = 0;
  for (const key of Object.keys(left)) {
    if (left[key] === undefined) continue;
    if (!Object.hasOwn(right, key) || !matchesRecordedCheckpoint(left[key], right[key])) return false;
    keys++;
  }
  return keys === Object.keys(right).length;
}
function verify(session: RaceRestoration): RaceRestoration {
  if (session.state.tick !== session.save.checkpoint.tick) return session;
  if (session.nextInput !== session.save.playerJournal.length || !matchesRecordedCheckpoint(raceCheckpoint(session.state), session.save.checkpoint)) {
    throw new Error(`Replay mismatch at tick ${session.state.tick}: authoritative state, commands or events differ. Race was not loaded.`);
  }
  return { ...session, verified: true };
}
export function beginRaceRestoration(json: string): RaceRestoration {
  return beginValidatedRaceRestoration(parseRaceSave(json));
}

/** The caller has parsed and validated the envelope. The checkpoint still
 * requires complete deterministic reconstruction before it can be used. */
export function beginValidatedRaceRestoration(save: RaceSave): RaceRestoration {
  return verify(insertInputs({ save, state: createRace(scenarioFromRaceSave(save)), nextInput: 0, verified: false }));
}
/** Independent fixed engine steps. No live runtime is accepted by this API. */
export function advanceRaceRestoration(input: RaceRestoration, ticks = 32): RaceRestoration {
  if (!Number.isSafeInteger(ticks) || ticks < 1 || ticks > MAX_SAVE_TICK) throw new Error("Invalid replay batch size");
  let session = input;
  for (let i = 0; i < ticks && !session.verified; i++) {
    if (session.state.status === "completed") throw new Error("Saved tick is beyond the race's deterministic completion");
    session = verify(insertInputs({ ...session, state: stepStrategyRace(session.state) }));
  }
  return session;
}
export function finishRaceRestoration(session: RaceRestoration): RestoredRace {
  if (!session.verified) throw new Error("Replay verification is not complete");
  return { save: session.save, runtime: { state: session.state, playerJournal: session.save.playerJournal,
    ...(session.save.teamStrategy?{teamStrategy:session.save.teamStrategy}:{}),
    accumulatorMs: 0, playing: false, speed: session.save.view.speed } };
}
export function restoreRaceSave(json: string): RestoredRace {
  let session = beginRaceRestoration(json);
  while (!session.verified) session = advanceRaceRestoration(session, 128);
  return finishRaceRestoration(session);
}

export class RaceRestoreCancelled extends Error {
  constructor() { super("Race restoration cancelled. Current race was not replaced."); this.name = "RaceRestoreCancelled"; }
}
/** Scheduler affects responsiveness only. Abort checked before parsing, each
 * batch, after every yield and before returning a verified candidate. */
export async function restoreRaceSaveAsync(json: string, options: {
  signal?: AbortSignal;
  onProgress?: (tick: number, target: number) => void;
  yieldControl?: () => Promise<void>;
} = {}): Promise<RestoredRace> {
  const check = () => { if (options.signal?.aborted) throw new RaceRestoreCancelled(); };
  check();
  let session = beginRaceRestoration(json);
  const yieldControl = options.yieldControl ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  while (!session.verified) {
    check();
    session = advanceRaceRestoration(session, 32);
    options.onProgress?.(session.state.tick, session.save.checkpoint.tick);
    await yieldControl();
  }
  check();
  return finishRaceRestoration(session);
}

/** First verifies the saved checkpoint. Earlier targets include all inputs
 * inserted after that tick; later targets continue with no new external inputs.
 * Future inputs beyond an intermediate target are intentionally NOT executed. */
export function replayRaceSave(json: string, target: number | "complete"): StrategyState {
  const restored = restoreRaceSave(json);
  if (target !== "complete" && (!Number.isSafeInteger(target) || target < 0 || target > MAX_SAVE_TICK)) throw new Error("Invalid replay target tick");
  let state = restored.runtime.state;
  if (target !== "complete" && target < state.tick) {
    let session = insertInputs({ save: restored.save, state: createRace(state.scenario), nextInput: 0, verified: false });
    while (session.state.tick < target) session = insertInputs({ ...session, state: stepStrategyRace(session.state) });
    return session.state;
  }
  let continuation:RaceRuntime={...restored.runtime,playing:true,speed:1};
  while (state.status !== "completed" && (target === "complete" || state.tick < target)) {
    if (state.tick >= MAX_SAVE_TICK) throw new Error("Replay exceeded tick limit");
    continuation=advanceRuntime(continuation,100);state=continuation.state;
  }
  if (target !== "complete" && state.tick !== target) throw new Error("Replay target is beyond race completion");
  return state;
}
