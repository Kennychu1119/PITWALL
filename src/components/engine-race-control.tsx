"use client";
import { DynamicRaceStatus } from "./dynamic-race-status";
import { TeamStrategyPanel } from './team-strategy-panel';
import Link from "next/link";
import { useState } from "react";
import { ArrowRight, CircleHelp, Flag, Pause, Play, RotateCcw, SlidersHorizontal, Wind } from "lucide-react";
import { useEngineRace } from "./engine-race-provider";
import { EngineBattleSpotlight, EngineBroadcastEvents } from "./engine-battle-spotlight";
import { EngineTimingTower } from "./engine-timing-tower";
import { EngineTrackMap } from "./engine-track-map";
import { EngineCommandConsole } from "./engine-command-console";
import { EngineStrategyImpact } from "./engine-strategy-impact";
import { EnginePreRace } from "./engine-pre-race";
import { EngineRacePersistence } from "./engine-race-persistence";
import { formatGap, gapDescription } from "@/simulation/runtime/race-snapshot";
import { circuitGeometry } from "@/data/circuits/registry";
import { DISTANCE_SCALE } from "@/simulation/engine/fixed-progress";
import type { PlaybackSpeed } from "@/simulation/runtime/race-runtime";
import { InfoDialog, Tyre } from "./ui";

export function EngineRaceControl() {
  const { lifecycle } = useEngineRace();
  return <><EngineRacePersistence />{lifecycle === "PREPARING" || lifecycle === "READY" ? <EnginePreRace /> : <EngineLiveRaceControl />}</>;
}

function EngineLiveRaceControl() {
  const { snapshot, scenario, playing, speed, achievedSpeed, mode, setMode, commandTargetId, togglePlaying, changeSpeed, restart, newRace } = useEngineRace();
  const [dialog, setDialog] = useState<"terms" | "model" | null>(null);
  const [battleFocus, setBattleFocus] = useState<string | null>(null);
  const [autoBattleCamera, setAutoBattleCamera] = useState(false);
  const selected = snapshot.selectedDriver;
  const corridorBattle = selected.corridor && snapshot.competition.battles.find(battle =>
    [battle.attackerId, battle.defenderId].includes(selected.driverId)
    && ["ATTACKING", "SIDE_BY_SIDE", "ATTACK_ABORTED", "PASS_COMPLETED"].includes(battle.status));
  const physicalAhead = snapshot.runningOrder.find((driver) => driver.driverId === selected.followingDriverId);
  const lappedTraffic = physicalAhead && Math.abs(selected.progressSubunits - physicalAhead.progressSubunits) >= snapshot.lapUnits * DISTANCE_SCALE;
  const managed = snapshot.runningOrder.find((driver) => driver.driverId === commandTargetId)!;
  const managedStops = snapshot.pitHistory.filter((stop) => stop.driverId === managed.driverId);
  const raceProgress = Math.min(100, managed.totalProgressUnits / (snapshot.raceLaps * 1_000_000) * 100);
  const raceName = snapshot.circuit ? circuitGeometry(snapshot.circuit).name : "Bellara Grand Prix";
  const runtimeDiagnostic = process.env.NODE_ENV === "development" ? JSON.stringify({
    engine: snapshot.modelVersion,
    scenario: `${snapshot.scenarioId}@${snapshot.scenarioVersion}`,
    geometry: snapshot.circuit?.geometryVersion ?? "bellara-monitor-2.0.0",
    roster: `${scenario.roster.id}@${scenario.roster.version}`,
    movement: snapshot.modelVersion.includes("racecraft") ? "abstract-progress+traffic-corridors" : "abstract-progress",
    overtaking: scenario.corridorModel ? `corridor-v${scenario.corridorModel.version}` : "scenario-defined",
    tyres: "fictional-distance-wear",
    importedPhysicalGeometry: "inactive-in-production",
  }) : undefined;

  return (
    <>
      <div className="page-heading"><div><div className="eyebrow">THE PIT WALL IS YOURS</div><h1>Race Control<span className="heading-dot">.</span></h1><p>Read one authoritative fictional race.</p></div>
        <div className="mode-switch" aria-label="Experience mode">{(["explore", "engineer"] as const).map((item) => <button key={item} aria-pressed={mode === item} onClick={() => setMode(item)}>{item === "explore" ? <span className="mode-orbit">◎</span> : <SlidersHorizontal size={15} />}{item === "explore" ? "Explore" : "Engineer"}</button>)}</div>
      </div>
      <div className="race-banner" data-sim-tick={snapshot.tick} data-pitwall-runtime={runtimeDiagnostic}>
        <div className="race-identity"><div className="flag-icon"><Flag size={22} /></div><div><h2>{raceName}{!snapshot.circuit && <> <span className="italian-flag" aria-label="Italy" /></>}</h2><p>STRATEGY SIMULATION · FICTIONAL PERFORMANCE</p></div></div>
        <div className="race-condition"><span className="status-dot" /> {snapshot.phase === "completed" ? "RACE COMPLETE" : snapshot.phase === "chequered" ? "CHEQUERED" : (snapshot.raceControl?.phase ?? "GREEN").replaceAll("_", " ")}<small>Engine state · tick {snapshot.tick}</small></div>
        <div className="weather"><Wind size={23} /><span><strong>—</strong><small>WEATHER NOT MODELLED</small></span></div>
        <div className="lap-counter"><span>LEADER LAP</span><strong>{String(snapshot.leaderLap).padStart(2, "0")}<small> / {snapshot.raceLaps}</small></strong></div>
      </div>
      <EngineBattleSpotlight focusId={battleFocus} onFocus={setBattleFocus} />
      <div className="race-grid engine-race-grid">
        <EngineTimingTower />
        <EngineTrackMap battleId={battleFocus} autoBattle={autoBattleCamera} onAutoBattle={() => { setBattleFocus(null); setAutoBattleCamera(value => !value); }} onOverview={() => { setBattleFocus(null); setAutoBattleCamera(false); }} />
        <section className="panel driver-panel" data-sim-tick={snapshot.tick}>
          <div className="panel-heading"><h2>DRIVER FOCUS</h2><span className="tiny">{snapshot.raceControl?.phase.replaceAll("_", " ")}</span><span className="tiny">{snapshot.controlledDriverIds.includes(selected.driverId) ? "YOUR TEAM" : "SELECTED DRIVER"}</span></div>
          <div className="driver-profile"><div className="driver-monogram" style={{ borderColor: selected.color }}>{selected.abbreviation}<span style={{ background: selected.color }} /></div><div><h2>{selected.name}</h2><p>{selected.teamName}</p></div></div>
          <div className="driver-stats"><div><span>POSITION</span><strong>P{selected.position}<small> / {snapshot.runningOrder.length}</small></strong></div><div><span>TO LEADER</span><strong title={gapDescription(selected.gap)}>{selected.status === "retired" ? "DNF" : formatGap(selected.gap)}<small>{selected.gap.kind === "time" ? " approx." : ""}</small></strong></div></div>
          <div className="tyre-detail"><Tyre compound={selected.compound} /><div><strong>{selected.compound} compound</strong><span>{selected.tyreAgeLaps.toFixed(1)} laps on this set · {selected.paceMode}</span></div><button className="icon-button" onClick={() => setDialog("terms")} aria-label="Explain tyre compounds"><CircleHelp size={16} /></button></div>
          <div className="wear-label"><span>MODELLED TYRE WEAR</span><span>{selected.tyreWearLaps.toFixed(1)} <span className="muted">/ {selected.wearLimitLaps} LAPS</span></span></div>
          <div className="wear-bar"><span style={{ width: `${Math.min(100, selected.tyreWearLaps / selected.wearLimitLaps * 100)}%` }} /></div>
          <p className="driver-note">{corridorBattle
            ? `${corridorBattle.status === "ATTACKING" && corridorBattle.defenderId === selected.driverId ? "DEFENDING" : corridorBattle.status.replaceAll("_", " ")} · ${selected.corridor!.target.replaceAll("_", " ")}`
            : selected.corridor?.target === "RACING_LINE" && selected.corridor.offset !== 0 && selected.status === "running" ? "RETURNING TO RACING LINE"
            : selected.pitPhase === "ON_TRACK" ? selected.followingDriverId
            ? `${lappedTraffic ? "LAPPED TRAFFIC" : "IN TRAFFIC"} · following ${physicalAhead?.abbreviation ?? selected.followingDriverId}.`
            : `${selected.completedLaps} completed laps · ${Math.round(selected.lapProgressUnits / 10_000)}% of current lap · CLEAR AIR.`
            : `${selected.pitPhase.replaceAll("_", " ")} · pit movement and service come from the race engine.`}</p>
          {selected.racecraft && <p className="battle-detail">AI {selected.racecraft.mode} · {selected.paceMode} confirmed at T{selected.racecraft.lastDecisionTick}{mode === "engineer" && <><br />{selected.racecraft.reason.replaceAll("-", " ")} · cooldown until T{selected.racecraft.cooldownUntilTick}</>}</p>}
          {mode === "engineer" && <div className="technical-readout"><span>Clear-air model lap time <b>{(selected.effectiveLapTimeMs / 1000).toFixed(3)} s</b></span><span>Latest completed lap <b>{selected.lapTimesUs.length ? `${(selected.lapTimesUs.at(-1)! / 1_000_000).toFixed(3)} s` : "—"}</b></span><span>Pit stops <b>{selected.pitStops}</b></span><small>Fictional parameter model · no calibrated forecast</small></div>}
          <button className="text-button driver-link" onClick={() => setDialog("model")}>View model assumptions <ArrowRight size={14} /></button>
        </section>
        <section className="panel strategy-panel" data-sim-tick={snapshot.tick}>
          <div className="panel-heading"><h2>TYRE STRATEGY <span className="subtle-badge">{managed.abbreviation}</span></h2><Link href="/strategy-lab" className="text-button">Strategy Lab <ArrowRight size={13} /></Link></div>
          <div className="strategy-summary"><div><span className="tiny">MANAGED TEAM · RECORDED STATE</span><div className="compound-flow"><Tyre compound={managed.compound} small /><span>{managed.compound.toUpperCase()} · {managed.tyreAgeLaps.toFixed(1)} LAPS</span></div></div><div className="pit-window"><span>COMPLETED STOPS</span><strong>{managedStops.length}</strong></div></div>
          <div className="engine-race-progress" role="meter" aria-label="Managed driver race distance" aria-valuemin={0} aria-valuemax={snapshot.raceLaps} aria-valuenow={Math.min(snapshot.raceLaps, managed.totalProgressUnits / 1_000_000)}><span style={{ width: `${raceProgress}%` }} /></div>
          <div className="stint-axis"><span>START</span><span>RACE DISTANCE {raceProgress.toFixed(0)}%</span><span>L{snapshot.raceLaps}</span></div>
          <div className="strategy-footnote"><span className="legend-dot lime" />{managedStops.length ? managedStops.map((stop) => `L${stop.lap} ${stop.from} → ${stop.to}`).join(" · ") : `No stop completed · ${managed.pitPhase.replaceAll("_", " ")}`}</div>
        </section>
        <EngineBroadcastEvents />
      </div>
      {snapshot.raceControl && <section className="notice" aria-label="Race control status" style={{ color: snapshot.raceControl.phase === "GREEN" ? "var(--lime)" : "#e9c65b" }}><strong>{snapshot.raceControl.phase.replaceAll("_", " ")}</strong> · {snapshot.raceControl.phase === "GREEN" ? "Racing permitted" : snapshot.raceControl.phase === "LOCAL_YELLOW" ? `No overtaking in yellow interval ${snapshot.yellowZone?.from}–${snapshot.yellowZone?.to}` : "On-track overtaking prohibited"}<div>{snapshot.raceControl.history.slice(-6).map((event) => <span key={event.tick}>T{event.tick} {event.phase.replaceAll("_", " ")} · </span>)}</div></section>}
      <EngineCommandConsole />
      <TeamStrategyPanel />
      <DynamicRaceStatus /><EngineStrategyImpact />
      <div className="notice" role="status">Fictional mathematical model. Gap values are gate-sampled approximations or unavailable; no probability forecast is shown.</div>
      <section className="playback-panel" aria-label="Simulation playback controls" data-sim-tick={snapshot.tick}>
        <button className="play-button" aria-label={playing ? "Pause simulation" : "Play simulation"} onClick={togglePlaying} disabled={snapshot.phase === "completed"}>{playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}</button>
        <button className="icon-button" aria-label="Restart simulation with the same scenario and seed" onClick={restart}><RotateCcw size={16} /></button>
        <button className="engine-new-race" type="button" onClick={newRace}>NEW RACE</button>
        <div className="playback-speed"><label htmlFor="engine-speed" className="sr-only">Playback speed</label><select id="engine-speed" value={speed} onChange={(event) => changeSpeed(Number(event.target.value) as PlaybackSpeed)}><option value="1">1×</option><option value="2">2×</option><option value="4">4×</option></select></div>
        <div className="playback-timeline"><div><span>SIMULATION TIMELINE</span><span>{playing ? achievedSpeed === null ? "RUNNING" : `${achievedSpeed.toFixed(1)}× ACTUAL` : "PAUSED"} <b>·</b> {(snapshot.simulationTimeMs / 1000).toFixed(1)} S <b>·</b> LAP {snapshot.leaderLap} OF {snapshot.raceLaps}</span></div><input aria-label="Race progress, read only" type="range" min="0" max={snapshot.raceLaps} step="0.001" value={Math.min(snapshot.raceLaps, snapshot.runningOrder[0].totalProgressUnits / 1_000_000)} readOnly disabled style={{ "--progress": `${Math.min(100, snapshot.runningOrder[0].totalProgressUnits / (snapshot.raceLaps * 1_000_000) * 100)}%` } as React.CSSProperties} /></div>
        <span className="finish-flag"><Flag size={19} /></span>
      </section>
      <div className="control-bottom"><span><CircleHelp size={13} /> Viewing <strong>{selected.name}</strong> does not change managed team ownership.</span><button onClick={() => setDialog("model")}>About this simulation <ArrowRight size={12} /></button></div>
      {dialog && <InfoDialog title={dialog === "terms" ? "Tyres and pace" : "About this simplified simulation"} onClose={() => setDialog(null)}>
        {dialog === "terms" ? <><p>Soft, medium and hard use different fictional fresh pace and wear settings. Tyre age is distance since the last fitting; modelled wear also depends on driving pace.</p><p>PUSH gains short-term pace but wears tyres faster. MANAGE slows the car and reduces wear. These are model assumptions, not measured F1 values.</p></> : <><p>This race advances in fixed 100 ms simulated steps. All positions, laps, tyre states, pit phases and classified results come from one deterministic engine state.</p><p>The circuit shape and pit-road drawing are illustrative. Pit markers follow engine phases along a presentation route; the drawing does not control race timing.</p><p>Player commands submitted while paused wait for the next simulated tick. Timing-gate gaps are approximate. Traffic uses fictional abstract-distance rules in v4 scenarios. Weather and probabilistic forecasts are unavailable.</p></>}
      </InfoDialog>}
    </>
  );
}
