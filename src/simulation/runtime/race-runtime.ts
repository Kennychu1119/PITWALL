import type { RaceCommand, StrategyScenario, StrategyState } from "../../domain/strategy.ts";
import type { PaceMode, TyreCompound } from "../../domain/simulation.ts";
import { createRace } from "../engine/create-race.ts";
import { stepStrategyRace } from "../engine/step-strategy-race.ts";
import { submitRaceCommand } from "../engine/strategy-commands.ts";
import { scheduleTeamStrategy, cancelTeamActions, type TeamStrategyHistory } from './team-strategy.ts';

export type PlaybackSpeed = 1 | 2 | 4;
/** External inputs inserted AFTER the named completed tick and BEFORE the next step.
 * Array order is significant, including multiple submissions while paused. */
export interface PlayerSubmission {
  readonly afterTick: number;
  readonly command: RaceCommand;
}
export interface RaceRuntime {
  readonly teamStrategy?: TeamStrategyHistory;
  readonly state: StrategyState;
  readonly accumulatorMs: number;
  readonly playing: boolean;
  readonly speed: PlaybackSpeed;
  readonly playerJournal: readonly PlayerSubmission[];
}

export function createRuntime(scenario: StrategyScenario): RaceRuntime {
  const state = createRace(scenario);
  return { state, accumulatorMs: 0, playing: false, speed: 1, playerJournal: [] };
}

export function setRuntimePlaying(runtime: RaceRuntime, playing: boolean): RaceRuntime {
  return { ...runtime, playing: playing && runtime.state.status !== "completed" };
}

export function setRuntimeSpeed(runtime: RaceRuntime, speed: PlaybackSpeed): RaceRuntime {
  if (![1, 2, 4].includes(speed)) throw new Error("Unsupported playback speed");
  return { ...runtime, speed };
}

/** Wall-clock input only determines how many fixed engine ticks to execute. */
export function advanceRuntime(runtime: RaceRuntime, wallDeltaMs: number, maxTicks = 100): RaceRuntime {
  if (!Number.isFinite(wallDeltaMs) || wallDeltaMs < 0) throw new Error("Invalid wall-clock delta");
  if (!runtime.playing || runtime.state.status === "completed") return runtime;
  let accumulatorMs = runtime.accumulatorMs + wallDeltaMs * runtime.speed;
  let state = runtime.state;
  let ticks = 0;
  // Carry any remaining wall-time debt into subsequent frames instead of altering physics.
  while (accumulatorMs >= 100 && state.status !== "completed" && ticks < maxTicks) {
    const scheduled = scheduleTeamStrategy({ ...runtime, state });
    runtime = scheduled;
    state = scheduled.state;
    state = stepStrategyRace(state);
    accumulatorMs -= 100;
    ticks++;
  }
  if (state.status === "completed") {
    accumulatorMs = 0;
    runtime=scheduleTeamStrategy({...runtime,state});
  }
  return { ...runtime, state, accumulatorMs,
    playing: state.status !== "completed" };
}

export function restartRuntime(runtime: RaceRuntime): RaceRuntime {
  return { ...createRuntime(runtime.state.scenario), speed: runtime.speed };
}

export type PlayerAction = { readonly type: "SET_PACE"; readonly pace: PaceMode }
  | { readonly type: "REQUEST_PIT"; readonly compound: TyreCompound };

/** Submission is an engine transition at the current tick; paused races do not advance. */
export function submitPlayerAction(runtime: RaceRuntime, targetDriverId: string, action: PlayerAction): RaceRuntime {
  if(runtime.state.scenario.entries.some(d=>d.driverId===targetDriverId&&d.teamId===runtime.state.scenario.controlledTeamId)) runtime=cancelTeamActions(runtime,targetDriverId,action.type);
  const state = runtime.state;
  const command: RaceCommand = {
    ...action, id: `player-${state.submittedCommands.filter((item) => item.source === "player").length + 1}`,
    targetDriverId, source: "player", issuedTick: state.tick, effectiveTick: state.tick + 1,
  };
  return recordPlayerSubmission(runtime, command);
}

/** Records real insertion time separately from the command's declared timing. */
export function recordPlayerSubmission(runtime: RaceRuntime, command: RaceCommand): RaceRuntime {
  if (command.source !== "player") throw new Error("Only external player inputs belong in the runtime journal");
  return { ...runtime, state: submitRaceCommand(runtime.state, command),
    playerJournal: [...runtime.playerJournal, { afterTick: runtime.state.tick, command: structuredClone(command) }] };
}

