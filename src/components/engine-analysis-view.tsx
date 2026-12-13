"use client";
import { DynamicRaceStatus } from "./dynamic-race-status";
import Link from "next/link";
import { ArrowRight, Flag } from "lucide-react";
import { circuitGeometry } from "@/data/circuits/registry";
import { useEngineRace } from "./engine-race-provider";
import { EnginePreparationNotice } from "./engine-pre-race";
import { EngineStrategyTimeline } from "./engine-strategy-timeline";
import { EngineBroadcastEvents } from "./engine-battle-spotlight";

export function EngineAnalysisView() {
  const { lifecycle } = useEngineRace();
  return lifecycle === "PREPARING" || lifecycle === "READY" ? <EnginePreparationNotice page="Post-Race Analysis" /> : <EngineLiveAnalysisView />;
}

function EngineLiveAnalysisView() {
  const { snapshot } = useEngineRace();
  const complete = snapshot.phase === "completed";
  return (
    <div data-sim-tick={snapshot.tick}>
      <div className="page-heading"><div><div className="eyebrow">EVERY SECOND HAS A SOURCE</div><h1>Post-Race Analysis<span className="heading-dot">.</span></h1><p>{complete ? "Final classification from the engine." : "Live race state; final classification unavailable until the finish."}</p></div><span className="outlined-badge">{complete ? "SIMULATED RESULT" : "RACE IN PROGRESS"}</span></div>
      <section className="debrief-hero"><div className="debrief-flag"><Flag size={55} strokeWidth={1} /></div><div><span className="eyebrow">{circuitGeometry(snapshot.circuit).label} / STRATEGY SIMULATION</span><h2>{complete ? "The result follows the race." : "The story is still running."}</h2><p>Simplified mathematical model using fictional parameters; no measured-race accuracy claim.</p></div></section>
      <div className="debrief-stats"><article className="panel"><span>SIMULATION CLOCK</span><strong>{(snapshot.simulationTimeMs / 1000).toFixed(1)}<small> seconds</small></strong></article><article className="panel"><span>LEADER LAP</span><strong>{snapshot.leaderLap}<small> / {snapshot.raceLaps}</small></strong></article><article className="panel"><span>RECORDED TYRE FITTINGS</span><strong>{snapshot.pitHistory.length}<small> across all teams</small></strong></article></div>
      <section className="panel debrief-story"><div><span className="eyebrow">{complete ? "FINAL ORDER" : "CURRENT RUNNING ORDER"}</span><h2>One state.<br />One classification.</h2><Link href="/race-control/historical" className="text-button">Return to Historical Race Control <ArrowRight size={15} /></Link></div><ol>{snapshot.runningOrder.map((driver) => <li key={driver.driverId}><span>{String(driver.position).padStart(2, "0")}</span><div><h3>{driver.name} · {driver.teamName}</h3><p>{driver.status === "retired" ? "DNF · " : ""}{driver.completedLaps} laps {complete && driver.finishAtUs !== null ? `· finished at ${(driver.finishAtUs / 1_000_000).toFixed(3)} s${snapshot.runningOrder[0].completedLaps > driver.completedLaps ? ` · ${snapshot.runningOrder[0].completedLaps - driver.completedLaps} ${snapshot.runningOrder[0].completedLaps - driver.completedLaps === 1 ? "lap" : "laps"} down` : ""}` : `· ${driver.pitPhase.replaceAll("_", " ")}`}</p></div></li>)}</ol></section>
      {snapshot.raceControl && <section className="panel"><div className="panel-heading"><h2>RACE CONTROL HISTORY</h2></div><ol>{snapshot.raceControl.history.map((event) => <li key={event.tick}>T{event.tick} · {event.phase.replaceAll("_", " ")}</li>)}</ol></section>}
      <Link href="/replay" className="primary-button">Open Race Replay <ArrowRight size={15} /></Link>
      <DynamicRaceStatus /><EngineStrategyTimeline />
      <EngineBroadcastEvents archive />
      <div className="lab-disclaimer"><p><strong>Forecasts unavailable.</strong><br />This page shows recorded engine results only. Recorded on-track passes appear in the strategy timeline for traffic-enabled races. Probability and weather analysis have not been implemented.</p><Link href="/race-control/historical" className="primary-button">Back to the pit wall <ArrowRight size={16} /></Link></div>
    </div>
  );
}
