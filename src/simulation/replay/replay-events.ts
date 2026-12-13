import type { RaceSave } from "../persistence/race-save.ts";

export type ReplayFilter = "ALL" | "BATTLES" | "PIT STOPS" | "RACE CONTROL" | "AI TACTICS";
export interface ReplayEvent {
  readonly id: string;
  readonly tick: number;
  readonly category: Exclude<ReplayFilter, "ALL"> | "LAPS" | "COMMANDS";
  readonly title: string;
  readonly detail: string;
  readonly driverIds: readonly string[];
  readonly canWatch: boolean;
}
/** Only call with a verified record. Source arrays remain complete and untouched. */
export function replayEvents(save: RaceSave, teamName: (teamId: string) => string = id => id): readonly ReplayEvent[] {
  const events: ReplayEvent[] = [{ id: "start", tick: 0, category: "RACE CONTROL", title: "RACE START", detail: "Recorded initial conditions", driverIds: [], canWatch: false }];
  let fastest = Infinity;
  save.checkpoint.strategyEvents.forEach((event, index) => {
    const base = { id: `strategy-${index}`, tick: event.tick, driverIds: [event.driverId], canWatch: false };
    if (event.type === "corridor-battle") {
      events.push({ ...base, category: "BATTLES", driverIds: [event.driverId, event.opponentId],
        title: event.action.replaceAll("_", " "), detail: event.reason.replaceAll("-", " ") });
    } else if (event.type === "overtake-completed") {
      const position = save.checkpoint.strategyEvents.find(item => item.tick === event.tick && item.type === "position-change" && item.driverId === event.driverId);
      events.push({ ...base, category: "BATTLES", driverIds: [event.driverId, event.aheadDriverId], canWatch: event.positionGained,
        title: event.positionGained ? position?.type === "position-change" && position.to === 1 ? "LEAD CHANGE" : "ON-TRACK OVERTAKE" : "LAPPED-CAR PASS",
        detail: `Model pace ${(event.attackerLapTimeMs / 1000).toFixed(3)} / ${(event.defenderLapTimeMs / 1000).toFixed(3)} s/lap · ${event.positionGained ? "position battle" : "not a direct position battle"}` });
    } else if (event.type === "ai-team-pit") {
      const command = event.commandId ? save.checkpoint.submittedCommands.find(item => item.id === event.commandId) : null;
      events.push({ ...base, category: "AI TACTICS", driverIds: [event.driverId, event.teammateId],
        title: `AI TEAM ${event.mode.replaceAll("_", " ")}`,
        detail: `${teamName(event.teamId)} · ${event.reason}${command ? ` · pit request issued T${command.issuedTick}, effective T${command.effectiveTick}` : " · no command issued"}` });
    } else if (event.type === "ai-decision") {
      const command = save.checkpoint.submittedCommands.find(item => item.id === event.commandId);
      events.push({ ...base, category: "AI TACTICS", driverIds: [event.driverId, ...(event.targetDriverId ? [event.targetDriverId] : [])],
        title: `AI ${event.to}`, detail: `${event.reason} · ${event.pace}${command ? ` · command issued T${command.issuedTick}, effective T${command.effectiveTick}` : " · no new pace command"}` });
    } else if (event.type === "pace-applied") events.push({ ...base, category: "COMMANDS", title: "PACE EXECUTED",
      detail: `${event.from} → ${event.to} · model ${(event.beforeLapTimeMs / 1000).toFixed(3)} → ${(event.afterLapTimeMs / 1000).toFixed(3)} s/lap · same tyre conditions` });
    else if (event.type === "pit-phase") events.push({ ...base, category: "PIT STOPS", title: event.phase === "ON_TRACK" ? "PIT STOP COMPLETED" : event.phase.replaceAll("_", " "), detail: "Authoritative pit-state transition" });
    else if (event.type === "pit-box") events.push({ ...base, category: "PIT STOPS", title: `PIT BOX ${event.action.replaceAll("-", " ").toUpperCase()}`, detail: `${teamName(event.teamId)} · allocation wait ${(event.waitingUs / 1e6).toFixed(6)} s` });
    else if (event.type === "tyre-fitted") events.push({ ...base, category: "PIT STOPS", title: "TYRES FITTED", detail: `${event.from.toUpperCase()} → ${event.to.toUpperCase()} · driver lap ${event.lap}` });
    else if (event.type === "lap-time" && event.durationUs < fastest) {
      fastest = event.durationUs;
      events.push({ ...base, category: "LAPS", title: "FASTEST COMPLETED LAP", detail: `Lap ${event.lap} · ${(event.durationUs / 1e6).toFixed(3)} s · actual simulated lap` });
    }
  });
  save.checkpoint.raceControl?.history.forEach((event, index) => events.push({ id: `control-${index}`, tick: event.tick,
    category: "RACE CONTROL", title: event.phase.replaceAll("_", " "), detail: event.eventId ?? "Race-control transition", driverIds: [], canWatch: false }));
  save.checkpoint.dynamic?.events.filter(e => e.transition !== "INELIGIBLE").forEach(event => events.push({
    id: event.id, tick: event.tick, category: "RACE CONTROL", title: `${event.kind.replaceAll("_", " ")} / ${event.transition}`,
    detail: `Model offset +${(event.lapPenaltyMs / 1000).toFixed(3)} s/lap while active; not measured time lost${event.cautionId ? ` · ${event.cautionId}` : ""}`,
    driverIds: [event.driverId], canWatch: false }));
  return events.sort((a, b) => a.tick - b.tick || a.id.localeCompare(b.id, "en"));
}

export interface BattlePreroll { tick: number; evidenceTick: number; basis: "recorded approach" | "fixed 10-second pre-roll"; driverIds: readonly string[] }
export function battlePreroll(save: RaceSave, event: ReplayEvent): BattlePreroll {
  if (!event.canWatch || event.driverIds.length !== 2 || !replayEvents(save).some(item => item.id === event.id && item.tick === event.tick && item.canWatch)) throw new Error("Watch Battle requires a recorded position-changing pass");
  const [attacker, defender] = event.driverIds;
  let approach: number | null = null;
  let committed: number | null = null;
  for (const item of save.checkpoint.strategyEvents) {
    if (item.tick >= event.tick) break;
    if (item.type === "corridor-battle" && item.driverId === attacker && item.opponentId === defender) {
      if (item.action === "ATTACK_LINE_COMMITTED") committed = item.tick;
      if (item.action === "BATTLE_RESOLVED") committed = null;
    }
    if (item.driverId === attacker && "aheadDriverId" in item && item.aheadDriverId === defender) {
      if (item.type === "traffic-entered" && approach === null) approach = item.tick;
      if (item.type === "traffic-cleared" || item.type === "overtake-completed") approach = null;
    }
    if (event.driverIds.includes(item.driverId) && item.type === "pit-phase" && item.phase === "PIT_ENTRY") approach = null;
  }
  approach = committed ?? approach;
  return approach === null
    ? { tick: Math.max(0, event.tick - 100), evidenceTick: event.tick, basis: "fixed 10-second pre-roll", driverIds: event.driverIds }
    : { tick: Math.max(0, approach - 10), evidenceTick: approach, basis: "recorded approach", driverIds: event.driverIds };
}
export function groupReplayMarkers(events: readonly ReplayEvent[], endTick: number, bins = 60) {
  const groups = new Map<number, ReplayEvent[]>();
  for (const event of events) {
    const bin = Math.min(bins - 1, Math.floor(event.tick / Math.max(1, endTick) * bins));
    groups.set(bin, [...(groups.get(bin) ?? []), event]);
  }
  return [...groups].map(([bin, items]) => ({ bin, events: items, tick: items[0].tick }));
}
