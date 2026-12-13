"use client";
import { ListOrdered } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { useRacePresentation } from "./race-presentation";
import { formatGap, gapDescription } from "@/simulation/runtime/race-snapshot";
import { Tyre } from "./ui";

export function EngineTimingTower() {
  const { snapshot, selectDriver, playing, runtimeRevision } = useRacePresentation();
  const listRef = useRef<HTMLDivElement>(null);
  const previousTops = useRef(new Map<string, number>());
  const previousRevision = useRef(runtimeRevision);
  const orderKey = snapshot.runningOrder.map(driver => driver.driverId).join("/");
  useLayoutEffect(() => {
    const reset = previousRevision.current !== runtimeRevision;
    previousRevision.current = runtimeRevision;
    if (reset) previousTops.current.clear();
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-driver-id]") ?? [])];
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const row of rows) {
      const id = row.dataset.driverId!;
      const top = row.offsetTop;
      const before = previousTops.current.get(id);
      if (before !== undefined && before !== top && playing && !reduced) {
        row.getAnimations().forEach(animation => animation.cancel());
        row.animate([{ transform: `translateY(${before - top}px)` }, { transform: "translateY(0)" }], { duration: 320, easing: "ease-out" });
      }
      previousTops.current.set(id, top);
    }
    if (!playing || reset) rows.forEach(row => row.getAnimations().forEach(animation => animation.cancel()));
  }, [orderKey, playing, runtimeRevision]);
  return (
    <section className="panel timing-panel" aria-label={`Timing tower at simulation tick ${snapshot.tick}`}>
      <div className="panel-heading"><h2><ListOrdered size={15} /> TIMING TOWER</h2><span className="tiny">{snapshot.runningOrder.length} DRIVERS</span></div>
      <div className="tower-labels"><span>POS / DRIVER</span><span>GAP</span><span>TYRE</span></div>
      <div className="driver-list" ref={listRef}>
        {snapshot.runningOrder.map((driver) => {
          const change = snapshot.positionEvents.findLast(e => e.driverId === driver.driverId && snapshot.tick - e.tick <= 100);
          const pass = change && snapshot.competition.events.find(e => e.tick === change.tick && ["OVERTAKE_COMPLETED", "LEAD_CHANGE"].includes(e.kind) && e.driverIds.includes(driver.driverId));
          return <button key={driver.driverId} data-driver-id={driver.driverId} className={`driver-row ${snapshot.selectedDriverId === driver.driverId ? "selected" : ""} ${change ? change.to < change.from ? "position-gained" : "position-lost" : ""}`}
            onClick={() => selectDriver(driver.driverId)} aria-pressed={snapshot.selectedDriverId === driver.driverId}
            title={`${driver.name}${driver.raceNumber === undefined ? "" : ` · #${driver.raceNumber}`} · ${driver.teamName}`}
            aria-label={`Select ${driver.name}, position ${driver.position}. ${gapDescription(driver.gap)}`}>
            <span className="position">{String(driver.position).padStart(2, "0")}</span>
            <span className="team-stripe" style={{ background: driver.color }} />
            <span className="driver-name"><strong>{driver.abbreviation}
              {snapshot.controlledDriverIds.includes(driver.driverId) && <span className="you-tag">TEAM</span>}
            </strong><small>{change ? `${change.to < change.from ? "↑" : "↓"} ${Math.abs(change.to - change.from)} · ${pass ? "ON-TRACK PASS" : "CLASSIFICATION CHANGE"}` : driver.teamName}</small></span>
            <span className="gap" title={gapDescription(driver.gap)}>{driver.status === "retired" ? "DNF" : formatGap(driver.gap)}</span>
            <Tyre compound={driver.compound} small />
          </button>;
        })}
      </div>
      <div className="tower-note"><span className="status-dot" /><span>One race state.<br /><strong>Every position earned.</strong></span></div>
      <div className="tower-footer"><span>GAP TO LEADER</span><span className="tiny">GATE-SAMPLED · APPROX.</span></div>
    </section>
  );
}
