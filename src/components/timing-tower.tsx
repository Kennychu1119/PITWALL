"use client";
import { ListOrdered } from "lucide-react";
import { drivers } from "@/data/demo";
import { driverSnapshot } from "@/simulation/demo-controller";
import { useRace } from "./race-provider";
import { Tyre } from "./ui";
export function TimingTower() {
  const { state, dispatch } = useRace();
  const sorted = drivers
    .map((d) => driverSnapshot(d, state))
    .sort((a, b) => a.gap - b.gap);
  return (
    <section className="panel timing-panel">
      <div className="panel-heading">
        <h2>
          <ListOrdered size={15} /> TIMING TOWER
        </h2>
        <span className="tiny">8 DRIVERS</span>
      </div>
      <div className="tower-labels">
        <span>POS / DRIVER</span>
        <span>GAP</span>
        <span>TYRE</span>
      </div>
      <div className="driver-list">
        {sorted.map((driver, index) => (
          <button
            key={driver.id}
            className={`driver-row ${state.selectedDriver === driver.id ? "selected" : ""}`}
            onClick={() => dispatch({ type: "select", id: driver.id })}
            aria-pressed={state.selectedDriver === driver.id}
            aria-label={`Select ${driver.name}, position ${index + 1}`}
          >
            <span className="position">
              {String(index + 1).padStart(2, "0")}
            </span>
            <span
              className="team-stripe"
              style={{ background: driver.color }}
            />
            <span className="driver-name">
              <strong>
                {driver.id}
                {driver.id === "KAI" && <span className="you-tag">YOU</span>}
              </strong>
              <small>{driver.team}</small>
            </span>
            <span className="gap">
              {index === 0 ? "LEADER" : `+${driver.gap.toFixed(3)}`}
            </span>
            <Tyre compound={driver.compound} small />
          </button>
        ))}
      </div>
      <div className="tower-note">
        <span className="status-dot" />
        <span>
          Follow the race.
          <br />
          <strong>Find your opportunity.</strong>
        </span>
      </div>
      <div className="tower-footer">
        <span>INTERVAL TO LEADER</span>
        <span className="tiny">DEMO</span>
      </div>
    </section>
  );
}
