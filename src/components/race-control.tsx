"use client";
import Link from "next/link";
import { useState } from "react";
import {
  ArrowRight,
  ChevronDown,
  CircleHelp,
  CloudSun,
  Flag,
  Headphones,
  Pause,
  Play,
  Radio,
  RotateCcw,
  SlidersHorizontal,
  Thermometer,
  Wind,
} from "lucide-react";
import { drivers, strategies, TOTAL_LAPS } from "@/data/demo";
import { driverSnapshot, visiblePitStops } from "@/simulation/demo-controller";
import { useRace } from "./race-provider";
import { TrackMap } from "./track-map";
import { TimingTower } from "./timing-tower";
import { TyreAgeChart } from "./tyre-age-chart";
import { InfoDialog, Tyre } from "./ui";
import type { Strategy } from "@/domain/race";
import { useEngineRace } from "./engine-race-provider";
import { EngineRaceControl } from "./engine-race-control";
export function RaceControl() {
  const { enabled } = useEngineRace();
  return enabled ? <EngineRaceControl /> : <DemoRaceControl />;
}
function DemoRaceControl() {
  const { state, dispatch } = useRace();
  const [dialog, setDialog] = useState<"terms" | "model" | null>(null);
  const [notice, setNotice] = useState("");
  const selected = driverSnapshot(
    drivers.find((d) => d.id === state.selectedDriver)!,
    state,
  );
  const sorted = drivers
    .map((d) => driverSnapshot(d, state))
    .sort((a, b) => a.gap - b.gap);
  const position = sorted.findIndex((d) => d.id === selected.id) + 1;
  const plan = strategies[state.strategy];
  const stops = visiblePitStops(state);
  const pitted = stops.length > 0;
  const lastStop = stops.at(-1);
  function chooseStrategy(strategy: Strategy) {
    dispatch({ type: "strategy", strategy });
    setNotice(
      `${strategies[strategy].name} selected for Ren Kai. Planned stop: lap ${strategies[strategy].pit}.`,
    );
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">THE PIT WALL IS YOURS</div>
          <h1>
            Race Control<span className="heading-dot">.</span>
          </h1>
          <p>Read the race. Make the call.</p>
        </div>
        <div className="mode-switch" aria-label="Experience mode">
          {(["explore", "engineer"] as const).map((mode) => (
            <button
              key={mode}
              aria-pressed={state.mode === mode}
              onClick={() => dispatch({ type: "mode", mode })}
            >
              {mode === "explore" ? (
                <span className="mode-orbit">◎</span>
              ) : (
                <SlidersHorizontal size={15} />
              )}
              {mode === "explore" ? "Explore" : "Engineer"}
            </button>
          ))}
        </div>
      </div>
      <div className="race-banner">
        <div className="race-identity">
          <div className="flag-icon">
            <Flag size={22} />
          </div>
          <div>
            <h2>
              Bellara Grand Prix{" "}
              <span className="italian-flag" aria-label="Italy" />
            </h2>
            <p>
              ROUND 01 <span> / </span> SIMULATION · FICTIONAL RACE
            </p>
          </div>
        </div>
        <div className="race-condition">
          <span className="status-dot" /> GREEN FLAG{" "}
          <small>Scripted conditions</small>
        </div>
        <div className="weather">
          <CloudSun size={25} />
          <span>
            <strong>
              24°<small>C</small>
            </strong>
            <small>AMBIENT</small>
          </span>
          <span className="track-temp">
            <Thermometer size={14} /> 36°C track
          </span>
        </div>
        <div className="lap-counter">
          <span>LEADER LAP</span>
          <strong>
            {String(state.lap).padStart(2, "0")}
            <small> / {TOTAL_LAPS}</small>
          </strong>
        </div>
      </div>
      <div className="race-grid">
        <TimingTower />
        <TrackMap />
        <section className="panel driver-panel">
          <div className="panel-heading">
            <h2>DRIVER FOCUS</h2>
            <span className="tiny">
              {selected.id === "KAI" ? "YOUR DRIVER" : "SELECTED DRIVER"}
            </span>
          </div>
          <div className="driver-profile">
            <div
              className="driver-monogram"
              style={{ borderColor: selected.color }}
            >
              {selected.id}
              <span style={{ background: selected.color }} />
            </div>
            <div>
              <h2>{selected.name}</h2>
              <p>{selected.team}</p>
            </div>
          </div>
          <div className="driver-stats">
            <div>
              <span>POSITION</span>
              <strong>
                P{position}
                <small> / 8</small>
              </strong>
            </div>
            <div>
              <span>TO LEADER</span>
              <strong>
                {selected.gap === 0 ? "—" : `+${selected.gap.toFixed(3)}`}
                <small>s</small>
              </strong>
            </div>
          </div>
          <div className="tyre-detail">
            <Tyre compound={selected.compound} />
            <div>
              <strong>{selected.compound} compound</strong>
              <span>{selected.age} laps on this set</span>
            </div>
            <button
              className="icon-button"
              onClick={() => setDialog("terms")}
              aria-label="Explain tyre compounds"
            >
              <CircleHelp size={16} />
            </button>
          </div>
          <div className="wear-label">
            <span>TYRE AGE</span>
            <span>
              {selected.age} <span className="muted">LAPS</span>
            </span>
          </div>
          <div className="wear-bar">
            <span
              style={{ width: `${Math.min(100, (selected.age / 35) * 100)}%` }}
            />
          </div>
          <p className="driver-note">
            {selected.age < 20
              ? "Settled into the stint. Keep an eye on tyre age."
              : "A longer stint. Consider when to change tyres."}
          </p>
          {state.mode === "engineer" && (
            <div className="technical-readout">
              <span>
                Example degradation <b>0.06 s/lap</b>
              </span>
              <span>
                Fixed pit-stop loss <b>22.0 s</b>
              </span>
              <span>
                Tyre age scale <b>0–35 laps</b>
              </span>
              <small>Illustrative inputs · not a tyre model</small>
              <TyreAgeChart
                driver={drivers.find((d) => d.id === state.selectedDriver)!}
                state={state}
              />
            </div>
          )}
          <button
            className="text-button driver-link"
            onClick={() => setDialog("model")}
          >
            View demo assumptions <ArrowRight size={14} />
          </button>
        </section>
        <section className="panel strategy-panel">
          <div className="panel-heading">
            <h2>
              TYRE STRATEGY <span className="subtle-badge">KAI</span>
            </h2>
            <Link href="/strategy-lab" className="text-button">
              Strategy Lab <ArrowRight size={13} />
            </Link>
          </div>
          <div className="strategy-summary">
            <div>
              <span className="tiny">
                {state.pitActive ? "PIT STOP UNDERWAY" : pitted ? "RECORDED DEMO STOP" : "PLANNED ONE-STOP"}
              </span>
              <div className="compound-flow">
                <Tyre compound="medium" small />
                <span>Medium</span>
                <ArrowRight size={15} />
                <Tyre compound="hard" small />
                <span>Hard</span>
              </div>
            </div>
            <div className="pit-window">
              <span>{pitted ? "LAST STOP" : "PLANNED STOP"}</span>
              <strong>LAP {lastStop ?? plan.pit}</strong>
            </div>
          </div>
          <div className="stint-track">
            <div
              className="stint medium-stint"
              style={{
                width: `${(((lastStop ?? plan.pit) / 53) * 100)}%`,
              }}
            >
              MEDIUM
            </div>
            <div className="stint hard-stint">HARD</div>
            <div
              className="lap-needle"
              style={{ left: `${(state.lap / 53) * 100}%` }}
            >
              <span>L{state.lap}</span>
            </div>
          </div>
          <div className="stint-axis">
            <span>1</span>
            <span>10</span>
            <span>20</span>
            <span>30</span>
            <span>40</span>
            <span>53</span>
          </div>
          <div className="strategy-footnote">
            <span className="legend-dot lime" />
            {state.pitActive
              ? "Kai is heading to the pit box; timing updates after the stop."
              : pitted
                ? `${stops.length} demo stop${stops.length === 1 ? "" : "s"} recorded. Selected plan: lap ${plan.pit}.`
                : `Planned stop triggers on lap ${plan.pit} during playback.`}
          </div>
        </section>
        <section className="panel radio-panel">
          <div className="panel-heading">
            <h2>
              <Headphones size={15} /> TEAM RADIO
            </h2>
            <span className="radio-status">
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
          </div>
          <div className="radio-message">
            <span className="tiny">
              RACE ENGINEER <b>·</b> LAP {state.lap}
            </span>
            <p>
              “
              {state.pitActive
                ? "Box, box. Approach the pit entry at race pace."
                : pitted
                ? "New hard tyres fitted. Settle into the next stint, Ren."
                : state.lap >= plan.pit
                  ? "We’ve reached our planned stop. Your call, Ren."
                  : "Pace looks steady, Ren. Let’s stay focused on the next stop."}
              ”
            </p>
          </div>
          <div className="radio-footer">
            <Radio size={13} />
            <span>Scripted radio · Vertex Motorsport</span>
          </div>
        </section>
      </div>
      <section className="decision-panel">
        <div className="decision-intro">
          <span className="decision-icon">
            <Wind size={23} />
          </span>
          <div>
            <div className="eyebrow">
              YOUR CALL <span> / REN KAI</span>
            </div>
            <h2>
              {state.pitActive
                ? "Box called. Watch the stop."
                : pitted
                ? "A fresh set. A new chapter."
                : state.lap === TOTAL_LAPS
                  ? "That’s the chequered flag."
                  : "The right stop changes everything."}
            </h2>
            <p>
              {state.pitActive
                ? "Kai will hold in the pit box for two seconds. The timing change appears when he exits."
                : pitted
                ? "The demo applied a fixed 22-second gap change per stop. You can plan or call another stop."
                : "Fresh tyres or track position? Choose the balance for your next stint."}
            </p>
          </div>
        </div>
        <div className="decision-actions">
          {state.lap === TOTAL_LAPS ? (
            <Link href="/analysis" className="primary-button">
              View example debrief <ArrowRight size={15} />
            </Link>
          ) : (
            <>
              <label className="strategy-select">
                <span className="sr-only">Planned strategy for Ren Kai</span>
                <select
                  value={state.strategy}
                  onChange={(e) => chooseStrategy(e.target.value as Strategy)}
                >
                  <option value="balanced">Stay on plan · L24</option>
                  <option value="early">Pit early · L20</option>
                  <option value="long">Extend stint · L28</option>
                </select>
                <ChevronDown size={15} />
              </label>
              <button
                className="primary-button"
                disabled={state.pitActive}
                onClick={() => {
                  dispatch({ type: "pit" });
                  setNotice("");
                }}
              >
                <Flag size={16} />
                {state.pitActive ? "Pit stop underway" : "Box this lap"}
                {!state.pitActive && <ArrowRight size={15} />}
              </button>
            </>
          )}
        </div>
      </section>
      <div className="notice" role="status">
        {state.pitActive
          ? "Kai is completing the illustrated stop; the other cars keep their playback pace."
          : pitted
            ? `Kai completed ${stops.length} demo stop${stops.length === 1 ? "" : "s"}. You can choose another plan or call Box again.`
            : notice || "Demo decisions update the interface. Strategy outcomes are not predicted."}
      </div>
      <section className="playback-panel" aria-label="Race playback controls">
        <button
          className="play-button"
          aria-label={state.playing ? "Pause playback" : "Play demo"}
          onClick={() => dispatch({ type: "toggle" })}
          disabled={state.lap === TOTAL_LAPS}
        >
          {state.playing ? (
            <Pause size={18} fill="currentColor" />
          ) : (
            <Play size={18} fill="currentColor" />
          )}
        </button>
        <button
          className="icon-button"
          aria-label="Reset demonstration"
          onClick={() => {
            dispatch({ type: "reset" });
            setNotice("Demo reset to lap 18.");
          }}
        >
          <RotateCcw size={16} />
        </button>
        <div className="playback-speed">
          <label htmlFor="speed" className="sr-only">
            Playback speed
          </label>
          <select
            id="speed"
            value={state.speed}
            onChange={(e) =>
              dispatch({ type: "speed", speed: Number(e.target.value) })
            }
          >
            <option value="1">1×</option>
            <option value="2">2×</option>
            <option value="4">4×</option>
          </select>
        </div>
        <div className="playback-timeline">
          <div>
            <span>RACE TIMELINE</span>
            <span>
              {state.playing ? "PLAYING" : "PAUSED"} <b>·</b> LEADER LAP{" "}
              {state.lap} OF 53
            </span>
          </div>
          <input
            aria-label="Race lap"
            type="range"
            min="1"
            max="53"
            value={state.lap}
            onChange={(e) =>
              dispatch({ type: "seek", lap: Number(e.target.value) })
            }
            style={
              {
                "--progress": `${((state.lap - 1) / 52) * 100}%`,
              } as React.CSSProperties
            }
          />
        </div>
        <span className="finish-flag">
          <Flag size={19} />
        </span>
      </section>
      <div className="control-bottom">
        <span>
          <CircleHelp size={13} /> New to the pit wall?{" "}
          <button onClick={() => setDialog("terms")}>
            Learn the essentials
          </button>
        </span>
        <button onClick={() => setDialog("model")}>
          About this simulation <ArrowRight size={12} />
        </button>
      </div>
      {dialog && (
        <InfoDialog
          title={
            dialog === "terms"
              ? "A few things to know"
              : "A transparent demonstration"
          }
          onClose={() => setDialog(null)}
        >
          {dialog === "terms" ? (
            <>
              <p>
                <strong>Tyre compounds:</strong> soft (red), medium (yellow),
                and hard (white). In racing, these describe different balances
                of grip and durability. Here, the colors and ages illustrate the
                interface.
              </p>
              <p>
                <strong>Box:</strong> the radio instruction to enter the pit
                lane for a tyre change.
              </p>
              <p>
                <strong>Undercut:</strong> stopping earlier than a rival to try
                to gain time on fresh tyres.
              </p>
              <p>
                <strong>Gap:</strong> seconds behind the leader. A smaller
                number means a closer race.
              </p>
              <p>
                <strong>Stint:</strong> the laps between tyre changes. Begin
                with “Stay on plan,” then experiment.
              </p>
            </>
          ) : (
            <>
              <p>
                <strong>
                  This is a visual prototype using fictional demonstration data.
                </strong>{" "}
                Drivers, teams, circuit, weather, timings and radio messages are
                authored examples.
              </p>
              <p>
                One playback lap advances every six seconds at 1×. Driver gaps
                remain fixed until Ren Kai completes a pit stop; each completed
                stop adds exactly 22 seconds and changes the compound to hard.
                Scrubbing to before the stop shows the earlier state.
              </p>
              <p>
                Map markers follow an illustrative animation, not a physical
                position model. Tyre age increases with the lap counter; the age
                bar uses a fixed 35-lap scale and does not estimate remaining
                grip.
              </p>
              <p>
                A selected plan triggers an illustrated stop during playback
                when its lap arrives. “Box this lap” triggers it earlier. No
                real racing physics, probabilistic forecasts, live data, traffic
                model, fuel model, or weather model is implemented.
              </p>
            </>
          )}
        </InfoDialog>
      )}
    </>
  );
}
