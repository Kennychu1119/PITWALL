import type { AiTeamPitState, RaceCommand, StrategyDriverState, StrategyEvent, StrategyState } from "../../domain/strategy.ts";
import { DISTANCE_SCALE } from "./fixed-progress.ts";
import { chooseOpponentCommands } from "./opponent-policy.ts";
import { effectiveLapTimeMs } from "./pace-model.ts";
import { submitRaceCommand } from "./strategy-commands.ts";

const initial = (): AiTeamPitState => ({ mode: "INDEPENDENT", lastDecisionTick: -10_000,
  deferredDriverId: null, deferUntilTick: 0, deferrals: 0 });

export function initialAiTeamPit(state: Pick<StrategyState, "scenario">): Readonly<Record<string, AiTeamPitState>> {
  return Object.fromEntries([...new Set(state.scenario.entries.filter(e => e.teamId !== state.scenario.controlledTeamId)
    .map(e => e.teamId))].sort().map(teamId => [teamId, initial()]));
}

/** Evaluate the two current AI pit candidates together. Only visible tyre/garage/caution
 * state and accepted commands are read. This changes command timing, never pit physics. */
export function coordinateTeamPitRequests(input: StrategyState): StrategyState {
  const policy = input.scenario.teamPitPolicy;
  if (!policy || input.status !== "running") return input;
  const candidates = chooseOpponentCommands(input).filter(c => c.type === "REQUEST_PIT");
  if (!candidates.length) return input;
  let state = input;
  const controls = { ...input.aiTeamPit! };
  const events: StrategyEvent[] = [];
  const lap = input.scenario.lapUnits * DISTANCE_SCALE;
  const caution = !!input.raceControl && ["VSC_ACTIVE", "SC_DEPLOYING", "SC_ACTIVE", "SC_ENDING", "RESTART"].includes(input.raceControl.phase);
  const driver = (id: string) => input.drivers.find(d => d.driverId === id)!;
  const urgency = (car: StrategyDriverState) => {
    const own = input.scenario.opponentPolicies.find(p => p.driverId === car.driverId)!;
    return car.tyreWearSubunits / lap / own.triggerWearLaps;
  };
  const targetLap = (car: StrategyDriverState) => Math.floor(car.progressSubunits / lap)
    + (car.progressSubunits % lap < input.scenario.pitModel.decisionUnits * DISTANCE_SCALE ? 0 : 1);
  const teams = [...new Set(candidates.map(c => driver(c.targetDriverId).teamId))].sort();
  for (const teamId of teams) {
    const current = controls[teamId];
    if (!current || input.tick - current.lastDecisionTick < policy.decisionCooldownTicks) continue;
    const teammates = input.drivers.filter(d => d.teamId === teamId).sort((a,b) => a.driverId.localeCompare(b.driverId));
    if (teammates.length !== 2) throw new Error("Team pit coordination requires exactly two drivers");
    const box = input.pitBoxes?.[teamId];
    const available = candidates.filter(c => driver(c.targetDriverId).teamId === teamId)
      .filter(c => current.deferredDriverId !== c.targetDriverId || input.tick >= current.deferUntilTick)
      .sort((a,b) => urgency(driver(b.targetDriverId)) - urgency(driver(a.targetDriverId))
        || a.targetDriverId.localeCompare(b.targetDriverId));
    if (!available.length) continue;
    const otherCommitted = (id: string) => teammates.some(t => t.driverId !== id && t.status === "running"
      && (t.pit.phase !== "ON_TRACK" || input.commands.some(c => c.type === "REQUEST_PIT" && c.targetDriverId === t.driverId
        && !input.commandResults.some(r => r.commandId === c.id && r.status === "executed")))
      && (t.pit.targetLap ?? targetLap(t)) === targetLap(driver(id)));
    const send = (command: RaceCommand, mode: AiTeamPitState["mode"], reason: string) => {
      state = submitRaceCommand(state, command);
      events.push({ type: "ai-team-pit", teamId, driverId: command.targetDriverId,
        teammateId: teammates.find(t => t.driverId !== command.targetDriverId)!.driverId,
        mode, reason, commandId: command.id, tick: input.tick, atUs: input.elapsedMs * 1000 });
      controls[teamId] = { ...controls[teamId], mode, lastDecisionTick: input.tick,
        deferredDriverId: null, deferUntilTick: 0, deferrals: 0 };
    };
    const defer = (command: RaceCommand, reason: string) => {
      const count = current.deferredDriverId === command.targetDriverId ? current.deferrals + 1 : 1;
      const car = driver(command.targetDriverId);
      const remainingUnits = (input.scenario.pitModel.decisionUnits * DISTANCE_SCALE
        - car.progressSubunits % lap + lap) % lap;
      // A same-lap conflict is resolved only after the driver's own pit
      // decision line. The clear-air estimate is reevaluated after cooldown;
      // it never changes vehicle progress or pretends to know future traffic.
      const boundaryTicks = Math.ceil(remainingUnits / lap * effectiveLapTimeMs(car, input.scenario) / 100) + 1;
      controls[teamId] = { mode: "STAGGER_STOPS", lastDecisionTick: input.tick,
        deferredDriverId: command.targetDriverId,
        deferUntilTick: input.tick + Math.max(policy.deferTicks, boundaryTicks), deferrals: count };
      events.push({ type: "ai-team-pit", teamId, driverId: command.targetDriverId,
        teammateId: teammates.find(t => t.driverId !== command.targetDriverId)!.driverId,
        mode: "STAGGER_STOPS", reason, commandId: null, tick: input.tick, atUs: input.elapsedMs * 1000 });
    };
    if (available.length === 2 && !caution) {
      send(available[0], "PIT_PRIORITY", "higher-current-tyre-urgency");
      const later = available[1];
      if (urgency(driver(later.targetDriverId)) < policy.urgentWearRatioPpm / 1_000_000)
        defer(later, "teammate-committed-and-tyres-viable");
      else send(later, "ACCEPT_DOUBLE_STACK", "both-tyres-urgent");
    } else for (const command of available) {
      const car = driver(command.targetDriverId);
      const conflict = otherCommitted(car.driverId);
      if (conflict && !caution && urgency(car) < policy.urgentWearRatioPpm / 1_000_000
        && (current.deferredDriverId !== car.driverId || current.deferrals < policy.maximumDeferrals)) {
        defer(command, box?.occupantId ? "garage-occupied-and-tyres-viable" : "teammate-same-pit-lap-and-tyres-viable");
      } else send(command, conflict || available.length === 2 ? "ACCEPT_DOUBLE_STACK" : "INDEPENDENT",
        conflict ? (caution ? "caution-opportunity-with-teammate-pitting" : "tyre-need-outweighs-queue-risk") : "independent-tyre-need");
    }
  }
  return { ...state, aiTeamPit: controls, strategyEvents: [...state.strategyEvents, ...events] };
}
