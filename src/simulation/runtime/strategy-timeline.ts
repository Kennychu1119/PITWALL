import type { RaceSnapshot } from "./race-snapshot.ts";

export interface StrategyTimelineItem {
  readonly key: string;
  readonly atUs: number;
  readonly tick: number;
  readonly category: string;
  readonly text: string;
}

/** Recorded facts only. Position changes are separate from command rows. */
export function timelineForDriver(snapshot: RaceSnapshot, driverId: string): readonly StrategyTimelineItem[] {
  const telemetry = snapshot.telemetryByDriver[driverId];
  if (!telemetry) throw new Error(`Unknown driver ID: ${driverId}`);
  const startingPace = telemetry.paceImpacts[0]?.event.from ?? telemetry.model.paceMode;
  const items: StrategyTimelineItem[] = [{ key: "start", atUs: 0, tick: 0, category: "START", text: `${telemetry.startingCompound.toUpperCase()} tyres · ${startingPace} pace` }];
  for (const { command, result } of snapshot.playerCommands.filter((item) => item.command.targetDriverId === driverId)) {
    items.push({ key: `command-${command.id}`, atUs: command.issuedTick * 100_000, tick: command.issuedTick,
      category: result.status === "rejected" ? "REJECTED" : "PLAYER CALL",
      text: `${command.type === "SET_PACE" ? `SET ${command.pace}` : `BOX FOR ${command.compound.toUpperCase()}`} · ${result.status === "rejected" ? result.reason : result.status === "accepted" ? `pending T${command.effectiveTick}` : `effective T${result.atTick}`}` });
  }
  for (const impact of telemetry.paceImpacts) items.push({ key: `pace-${impact.event.commandId}`, atUs: impact.event.atUs,
    tick: impact.event.tick, category: "PACE APPLIED", text: `${impact.event.from} → ${impact.event.to} · modeled ${impact.lapTimeDeltaMs > 0 ? "+" : ""}${(impact.lapTimeDeltaMs / 1000).toFixed(3)} s / lap-equivalent` });
  for (const pit of telemetry.pits) items.push({ key: `fit-${pit.fit.tick}-${pit.fit.atUs}`, atUs: pit.fit.atUs,
    tick: pit.fit.tick, category: `PIT · L${pit.fit.lap}`,
    text: `${pit.fit.from.toUpperCase()} → ${pit.fit.to.toUpperCase()} · service ${pit.serviceDurationUs === null ? "unavailable" : `${(pit.serviceDurationUs / 1_000_000).toFixed(3)} s`}${pit.positionAtCommitTick && pit.positionAtReturnTick ? ` · recorded P${pit.positionAtCommitTick} → P${pit.positionAtReturnTick}` : ""}` });
  for (const [index, lap] of telemetry.laps.entries()) {
    const prior = telemetry.laps[index - 1];
    const delta = prior ? lap.durationUs - prior.durationUs : null;
    items.push({ key: `lap-${lap.lap}`, atUs: lap.atUs, tick: lap.tick, category: `LAP ${lap.lap}`,
      text: `Actual ${(lap.durationUs / 1_000_000).toFixed(3)} s · ${lap.compound.toUpperCase()} at line${delta === null ? "" : ` · ${delta > 0 ? "+" : ""}${(delta / 1_000_000).toFixed(3)} s vs previous lap`}` });
  }
  for (const change of telemetry.positionChanges) items.push({ key: `position-${change.tick}`, atUs: change.atUs,
    tick: change.tick, category: "POSITION", text: `P${change.from} → P${change.to} in recorded running order; cause not attributed to one command` });
  for (const event of snapshot.trafficEvents) if (event.driverId === driverId && event.type === "overtake-completed")
    items.push({ key: `pass-${event.tick}-${event.aheadDriverId}`, atUs: event.atUs, tick: event.tick,
      category: "ON-TRACK PASS", text: `Passed ${snapshot.runningOrder.find((driver) => driver.driverId === event.aheadDriverId)?.abbreviation ?? event.aheadDriverId}${event.positionGained ? " · gained a classified place" : " · lapping pass; position unchanged"}` });
  return items.sort((a, b) => a.atUs - b.atUs || a.key.localeCompare(b.key));
}
