import type { StrategyScenario, StrategyState } from "../../domain/strategy.ts";
import { createRace } from "../engine/create-race.ts";
import { stepStrategyRace } from "../engine/step-strategy-race.ts";
import { submitRaceCommand } from "../engine/strategy-commands.ts";
import type { PlayerSubmission } from "../runtime/race-runtime.ts";

export interface RecordedCursor { readonly state: StrategyState; readonly nextInput: number }
/** A tick checkpoint includes inputs inserted AFTER that tick, in original order.
 * AI inputs are generated only by the engine, never injected from event timestamps. */
export function insertRecordedInputs<T extends RecordedCursor>(cursor: T, journal: readonly PlayerSubmission[]): T {
  let { state, nextInput } = cursor;
  while (nextInput < journal.length && journal[nextInput].afterTick === state.tick) {
    state = submitRaceCommand(state, journal[nextInput++].command);
  }
  return { ...cursor, state, nextInput };
}
export function initialRecordedCursor(scenario: StrategyScenario, journal: readonly PlayerSubmission[]): RecordedCursor {
  return insertRecordedInputs({ state: createRace(scenario), nextInput: 0 }, journal);
}
export function stepRecordedCursor(cursor: RecordedCursor, journal: readonly PlayerSubmission[]): RecordedCursor {
  return insertRecordedInputs({ ...cursor, state: stepStrategyRace(cursor.state) }, journal);
}
