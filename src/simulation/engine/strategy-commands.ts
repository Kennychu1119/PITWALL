import type { RaceCommand, StrategyState } from "../../domain/strategy.ts";

/** Submission is pure. An accepted command takes effect at its effective tick boundary. */
export function submitRaceCommand(state: StrategyState, command: RaceCommand): StrategyState {
  const driver = state.drivers.find((candidate) => candidate.driverId === command.targetDriverId);
  let reason: string | null = null;
  const finishingAiRecovery = state.status === "chequered" && !!state.scenario.racecraftPolicy
    && command.source === "opponent" && command.type === "SET_PACE" && command.pace === "BALANCED";
  if (state.status !== "running" && !finishingAiRecovery) reason = "race-not-running";
  else if (typeof command.id !== "string" || !command.id.trim() || state.submittedCommands.some((candidate) => candidate.id === command.id)) reason = "duplicate-or-empty-id";
  else if (!driver) reason = "unknown-driver";
  else if (driver.status === "retired") reason = "driver-not-running";
  else if (command.type !== "SET_PACE" && command.type !== "REQUEST_PIT") reason = "invalid-command-type";
  else if (command.source !== "player" && command.source !== "opponent") reason = "invalid-command-source";
  else if ((command.source === "player") !== (driver.teamId === state.scenario.controlledTeamId)) reason = "source-not-authorized";
  else if (!Number.isSafeInteger(command.issuedTick) || command.issuedTick !== state.tick || !Number.isSafeInteger(command.effectiveTick) || command.effectiveTick < state.tick + 1) reason = "invalid-command-tick";
  else if (command.type === "SET_PACE" && !["PUSH", "BALANCED", "MANAGE"].includes(command.pace)) reason = "invalid-pace";
  else if (command.type === "REQUEST_PIT" && !["soft", "medium", "hard"].includes(command.compound)) reason = "invalid-compound";
  else if (command.type === "REQUEST_PIT" && (driver.pit.phase !== "ON_TRACK" || state.commands.some((candidate) => candidate.type === "REQUEST_PIT" && candidate.targetDriverId === command.targetDriverId && !state.commandResults.some((result) => result.commandId === candidate.id && result.status === "executed")))) reason = "pit-request-already-active";
  const atUs = state.elapsedMs * 1000;
  const submittedCommands = [...state.submittedCommands, structuredClone(command)];
  if (reason) return {
    ...state, submittedCommands,
    commandResults: [...state.commandResults, { commandId: command.id, status: "rejected", reason, atTick: state.tick }],
    strategyEvents: [...state.strategyEvents, { type: "command-rejected", commandId: command.id, driverId: command.targetDriverId, reason, tick: state.tick, atUs }],
  };
  return {
    ...state, submittedCommands, commands: [...state.commands, structuredClone(command)],
    commandResults: [...state.commandResults, { commandId: command.id, status: "accepted", reason: null, atTick: state.tick }],
    strategyEvents: [...state.strategyEvents, { type: "command-accepted", commandId: command.id, driverId: command.targetDriverId, tick: state.tick, atUs }],
  };
}
