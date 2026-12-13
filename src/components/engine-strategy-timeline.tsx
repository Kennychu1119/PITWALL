"use client";
import { useState } from "react";
import { useEngineRace } from "./engine-race-provider";
import { timelineForDriver } from "@/simulation/runtime/strategy-timeline";

export function EngineStrategyTimeline() {
  const [showAll, setShowAll] = useState(false);
  const { snapshot, mode } = useEngineRace();
  return <section className="panel strategy-debrief" data-sim-tick={snapshot.tick} aria-label="Recorded player strategy timeline">
    <div className="panel-heading"><h2>STRATEGY TIMELINE</h2><span className="tiny">ACTUAL ENGINE RECORD · {snapshot.managedTeamName.toUpperCase()}</span></div>
    <p className="strategy-debrief-note">The timeline records commands, tyre fittings, completed laps and running-order changes. A position change may also reflect other cars and is not attributed to a single call.</p>
    <div className="strategy-debrief-grid">{snapshot.controlledDriverIds.map((driverId) => {
      const driver = snapshot.runningOrder.find((item) => item.driverId === driverId)!;
      const items = timelineForDriver(snapshot, driverId);
      const visible = showAll ? items : items.slice(-24);
      return <div className="strategy-debrief-driver" key={driverId}><div className="strategy-debrief-driver-title"><strong>{driver.abbreviation}</strong><span>{driver.name} · P{driver.position}</span></div>
        {items.length > 24 && <button type="button" className="strategy-debrief-more" onClick={() => setShowAll((current) => !current)}>{showAll ? "SHOW RECENT 24" : `SHOW ALL ${items.length} RECORDED EVENTS`}</button>}
        <ol>{visible.map((item) => <li key={item.key}><div><span>{item.category}</span><small>{mode === "engineer" ? `T${item.tick} · ${(item.atUs / 1_000_000).toFixed(3)} s` : `${(item.atUs / 1_000_000).toFixed(1)} s`}</small></div><p>{item.text}</p></li>)}</ol>
      </div>;
    })}</div>
  </section>;
}
