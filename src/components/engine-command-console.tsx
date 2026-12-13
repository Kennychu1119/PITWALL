"use client";
import { useEngineRace } from "./engine-race-provider";
import type { PaceMode, TyreCompound } from "@/domain/simulation";
import type { PitPhase } from "@/domain/strategy";
import { formatGap, type RaceSnapshot, type SnapshotDriver } from "@/simulation/runtime/race-snapshot";

const PACE_MODES: readonly PaceMode[] = ["PUSH", "BALANCED", "MANAGE"];
const COMPOUNDS: readonly TyreCompound[] = ["soft", "medium", "hard"];
const REASONS: Record<string, string> = {
  "race-not-running": "Race is no longer accepting commands.",
  "source-not-authorized": "This driver is outside your managed team.",
  "pit-request-already-active": "A pit request is already active for this driver.",
  "driver-not-running": "This driver has finished or retired; commands cannot execute.",
  "invalid-command-tick": "The requested effective tick is invalid.",
};

function pitLabel(phase: PitPhase, stops: number): string {
  switch (phase) {
    case "PIT_REQUESTED": return "BOX REQUESTED";
    case "PIT_COMMITTED": return "PIT COMMITTED";
    case "PIT_ENTRY":
    case "PIT_LANE": return "IN PIT LANE";
    case "PIT_WAIT": return "WAITING FOR TEAM BOX";
    case "PIT_APPROACH": return "APPROACHING TEAM BOX";
    case "PIT_SERVICE": return "TYRE SERVICE";
    case "PIT_CLEARANCE": return "CLEARING TEAM BOX";
    case "PIT_EXIT": return "PIT EXIT";
    default: return stops > 0 ? "BACK ON TRACK" : "ON TRACK";
  }
}

function PaceReadout({ snapshot, driver }: { snapshot: RaceSnapshot; driver: SnapshotDriver }) {
  const telemetry = snapshot.telemetryByDriver[driver.driverId];
  const commands = snapshot.playerCommands.filter(({ command }) =>
    command.targetDriverId === driver.driverId && command.type === "SET_PACE");
  const pending = commands.filter(({ result }) => result.status === "accepted");
  const applied = commands.findLast(({ result }) => result.status === "executed");
  const { aheadDriverId, gap } = driver.gapAhead;
  const segment = telemetry.gapSegments.at(-1);
  const previous = segment?.samples.at(-2)?.gap;
  const latest = segment?.samples.at(-1)?.gap;
  const comparable = gap.kind === "time" && segment?.aheadDriverId === aheadDriverId
    && latest?.kind === "time" && latest.gateSequence === gap.gateSequence && previous?.kind === "time";
  const trend = comparable ? gap.deltaUs - previous.deltaUs : null;
  const following = snapshot.runningOrder.find(other => other.driverId === driver.followingDriverId);
  const caution = snapshot.raceControl?.phase;
  const inYellow = caution === "LOCAL_YELLOW" && snapshot.yellowZone
    && driver.lapProgressUnits >= snapshot.yellowZone.from && driver.lapProgressUnits < snapshot.yellowZone.to;
  const limited = caution && caution !== "GREEN" && (caution !== "LOCAL_YELLOW" || inYellow);

  return <article className="pace-readout" aria-label={`${driver.name} pace telemetry`}>
    <strong><span style={{ color: driver.color }}>{driver.abbreviation}</span> · {driver.paceMode}</strong>
    {pending.map(({ command }) => command.type === "SET_PACE" &&
      <span key={command.id}>{command.pace} pending · effective T{command.effectiveTick}</span>)}
    {applied && <span>Last pace call applied T{applied.result.atTick}</span>}
    <span>{driver.paceDeltaMs === 0 ? "BALANCED reference" : `${(Math.abs(driver.paceDeltaMs) / 1000).toFixed(3)} s/lap ${driver.paceDeltaMs < 0 ? "quicker" : "slower"} than BALANCED on tyres in the same condition`}</span>
    <span>{driver.compound.toUpperCase()} · {driver.tyreWearLaps.toFixed(2)} wear laps · +{driver.wearPerLap.toFixed(2)} modeled per lap</span>
    <span>Tyre wear cost · +{(telemetry.model.degradationPenaltyMs / 1000).toFixed(3)} s/lap vs fresh tyres</span>
    <span>Gap ahead (timing gate) · {formatGap(gap)}{trend === null ? "" : ` · ${trend === 0 ? "steady" : `${trend < 0 ? "closing" : "opening"} ${(Math.abs(trend) / 1e6).toFixed(3)} s`}`}</span>
    {driver.status === "running" && (limited
      ? <span>Race control restricts pace and passing.</span>
      : following && <span>Following {following.abbreviation} · traffic can limit the pace you gain.</span>)}
  </article>;
}

export function EngineCommandConsole() {
  const { snapshot, commandTargetId, selectCommandTarget, pitTyres, choosePitTyre,
    sendPace, requestPit } = useEngineRace();
  const teammates = snapshot.controlledDriverIds.map((id) => snapshot.runningOrder.find((driver) => driver.driverId === id)!);
  const target = teammates.find((driver) => driver.driverId === commandTargetId) ?? teammates[0];
  const targetCommands = snapshot.playerCommands.filter(({ command }) => command.targetDriverId === target.driverId);
  const latest = targetCommands.at(-1);
  const pending = targetCommands.filter(({ result }) => result.status === "accepted");
  const canCommand = snapshot.phase === "running" && target.status === "running";
  const targetTyre = pitTyres[target.driverId] ?? "hard";
  const scheduled = target.pitTargetLap === null ? null : target.pitTargetLap === target.completedLaps
    ? `THIS LAP · L${target.pitTargetLap + 1}` : `NEXT ELIGIBLE LAP · L${target.pitTargetLap + 1}`;
  const feedback = target.status === "retired" ? "DNF · RETIRED · strategy commands unavailable." : !latest ? "No player command sent for this driver."
    : latest.result.status === "rejected" ? `COMMAND REJECTED · ${REASONS[latest.result.reason ?? ""] ?? latest.result.reason}`
    : latest.result.status === "accepted" ? `COMMAND SENT · pending tick ${latest.command.effectiveTick}`
    : latest.command.type === "REQUEST_PIT" ? `COMMAND CONFIRMED · tick ${latest.result.atTick} · ${pitLabel(target.pitPhase, target.pitStops)}`
    : `COMMAND CONFIRMED · tick ${latest.result.atTick}`;

  return <section className="decision-panel engine-command-panel" data-sim-tick={snapshot.tick} data-command-target={target.driverId} aria-label={`${snapshot.managedTeamName} live strategy commands`}>
    <div className="engine-command-heading">
      <div className="eyebrow">{snapshot.managedTeamName.toUpperCase()} <span> / LIVE STRATEGY</span></div>
      <h2>Call the race.</h2>
      <p>Commands take effect at the next 100 ms simulation tick. While paused, they wait for the next tick.</p>
      <div className="engine-command-drivers" aria-label="Command target">
        {teammates.map((driver) => <button key={driver.driverId} type="button" aria-pressed={target.driverId === driver.driverId}
          onClick={() => selectCommandTarget(driver.driverId)}>{driver.abbreviation}<small>P{driver.position} · {driver.pitPhase.replaceAll("_", " ")}</small></button>)}
      </div>
      <span className="engine-command-target">COMMAND TARGET <strong>{target.name} · {target.abbreviation}{target.raceNumber === undefined ? "" : ` · #${target.raceNumber}`}</strong></span>
      {snapshot.selectedDriverId !== target.driverId && <small className="engine-command-viewing">Viewing {snapshot.selectedDriver.name}; command target stays {target.abbreviation}.</small>}
    </div>
    <div className="engine-command-actions">
      {snapshot.pitBoxes && <div className="engine-command-feedback" role="status"><strong>TEAM PIT BOX</strong><span>{snapshot.pitBoxes[target.teamId]?.occupantId ? `Reserved / servicing: ${snapshot.runningOrder.find(d=>d.driverId===snapshot.pitBoxes?.[target.teamId]?.occupantId)?.abbreviation}` : "FREE"} · queue: {snapshot.pitBoxes[target.teamId]?.queue.map(id=>snapshot.runningOrder.find(d=>d.driverId===id)?.abbreviation).join(", ") || "none"}</span><small>{target.abbreviation} recorded allocation wait {(target.pitWaitMs/1000).toFixed(2)} s. Two pending stops may overlap; arrival determines actual waiting. Double-stacking is permitted.</small></div>}
      <div className="engine-command-group"><div className="engine-command-meta"><span>PACE · CONFIRMED {target.paceMode}</span><span>{pending.some(({ command }) => command.type === "SET_PACE") ? "PACE COMMAND PENDING" : "ENGINE STATE"}</span></div>
        <div className="engine-command-options">{PACE_MODES.map((pace) => <button key={pace} type="button" aria-pressed={target.paceMode === pace} disabled={!canCommand}
          onClick={() => sendPace(pace)}>{pace}</button>)}</div></div>
      <div className="pace-readouts">{teammates.map(driver => <PaceReadout key={driver.driverId} snapshot={snapshot} driver={driver} />)}</div>
      <div className="engine-command-group"><div className="engine-command-meta"><span>NEXT TYRE · {targetTyre.toUpperCase()}</span><span>{pitLabel(target.pitPhase, target.pitStops)}</span></div>
        <div className="engine-command-options compound-options">{COMPOUNDS.map((compound) => <button key={compound} type="button" aria-pressed={targetTyre === compound} disabled={!canCommand}
          onClick={() => choosePitTyre(compound)}>{compound.toUpperCase()}</button>)}
          <button className="engine-box-button" type="button" disabled={!canCommand} onClick={requestPit}>BOX {target.abbreviation}</button></div>
        <small className="engine-command-schedule">{scheduled ? `${scheduled} · ${target.pitTargetCompound?.toUpperCase() ?? targetTyre.toUpperCase()} requested` : `Current tyres: ${target.compound.toUpperCase()} · ${target.tyreAgeLaps.toFixed(1)} laps`}</small>
      </div>
      <div className={`engine-command-feedback ${latest?.result.status === "rejected" ? "is-rejected" : ""}`} role="status" aria-live="polite">
        <strong>{target.abbreviation}</strong><span>{feedback}</span>
        {pending.length > 0 && <small>{pending.map(({ command }) => `${command.type === "SET_PACE" ? command.pace : `BOX ${command.compound.toUpperCase()}`} → T${command.effectiveTick}`).join(" · ")}</small>}
      </div>
    </div>
  </section>;
}
