"use client";
import { useRacePresentation } from "./race-presentation";
export function DynamicRaceStatus() {
  const { snapshot, selectDriver } = useRacePresentation();
  if (!snapshot.dynamic) return null;
  const recent = snapshot.dynamic.events.filter(e => e.transition !== "INELIGIBLE").slice(-8).reverse();
  return <section className="panel dynamic-conditions" aria-label="Dynamic race conditions" data-sim-tick={snapshot.tick}>
    <div className="panel-heading"><h2>VEHICLE CONDITIONS</h2><span className="tiny">V7 · FICTIONAL MODEL · T{snapshot.tick}</span></div>
    <div className="dynamic-condition-grid">{snapshot.runningOrder.map(d => <button type="button" onClick={() => selectDriver(d.driverId)} data-condition-driver={d.driverId} data-condition-status={d.status} aria-pressed={snapshot.selectedDriverId === d.driverId} key={d.driverId} title="Inspect driver. Instantaneous model offsets, not observed time loss">
      {d.abbreviation} · {d.status === "retired" ? "DNF / RETIRED" : d.status === "finished" ? "FINISHED" : d.condition?.active.length ? "PERFORMANCE LIMITED" : "RUNNING"}
      <small> variation {d.condition?.variationMs ?? 0} ms/lap · issues +{d.condition?.active.reduce((n,e) => n + e.lapPenaltyMs,0) ?? 0} ms/lap</small>
    </button>)}</div>
    <p className="tiny">Offsets change modeled pace, not measured lap loss. Standard tyre service does not repair technical faults. Retired markers remain at their last position and are excluded from traffic.</p>
    <ol>{recent.map(e => <li key={e.id} data-incident-id={e.inputId} data-incident-tick={e.tick}><strong>{e.kind === "RETIREMENT" ? "CRITICAL" : e.kind.endsWith("FAULT") ? "IMPORTANT" : "INFO"} · {snapshot.runningOrder.find(d => d.driverId === e.driverId)?.abbreviation}</strong> · T{e.tick} · {e.kind.replaceAll("_", " ")} · {e.transition} {e.endTick !== null && e.transition === "ACTIVE" ? `until T${e.endTick}` : ""} {e.cautionId ? "· modeled track hazard" : ""}</li>)}</ol>
    {!recent.length && <p className="tiny">No recorded incidents. Variation affects modeled pace; incidents are never guaranteed.</p>}
  </section>;
}
