"use client";
import { Crosshair, ArrowRight } from "lucide-react";
import { useRacePresentation } from "./race-presentation";
import { formatGap } from "@/simulation/runtime/race-snapshot";
import { Tyre } from "./ui";

export function EngineBattleSpotlight({ focusId, onFocus }: { focusId: string | null; onFocus: (id: string) => void }) {
  const { snapshot, mode } = useRacePresentation();
  const battles = snapshot.competition.battles;
  const lastPass = snapshot.competition.events.findLast(e => e.kind === "OVERTAKE_COMPLETED" || e.kind === "LEAD_CHANGE");
  const recent = lastPass && snapshot.tick - lastPass.tick <= 100 ? lastPass : null;
  const ended = lastPass && !battles.some(b => lastPass.driverIds.includes(b.attackerId) && lastPass.driverIds.includes(b.defenderId)) && snapshot.tick - lastPass.tick > 100 && snapshot.tick - lastPass.tick <= 200;
  const abbreviation = (id: string) => snapshot.runningOrder.find(d => d.driverId === id)?.abbreviation ?? id;
  return <section className="battle-spotlight panel" aria-label="Full-field battle spotlight" data-sim-tick={snapshot.tick}>
    <div className="battle-heading"><span className="eyebrow">BATTLE SPOTLIGHT / FULL FIELD</span><span className="tiny">{battles.length} ACTIVE · T{snapshot.tick}</span></div>
    {snapshot.runningOrder.some(d => d.racecraft) && <div className="battle-tactics" aria-label="Confirmed AI tactical decisions">
      {snapshot.runningOrder.filter(d => d.racecraft && d.status === "running").map(d => <span key={d.driverId} data-ai-driver={d.driverId} data-ai-mode={d.racecraft!.mode}>
        <b style={{ color: d.color }}>{d.abbreviation}</b> {d.racecraft!.mode === "ATTACK" ? "AI ATTACKING" : d.racecraft!.mode === "DEFEND" ? "AI DEFENDING" : d.racecraft!.mode === "CONSERVE" ? "AI MANAGING TYRES" : d.racecraft!.mode === "COUNTERATTACK" ? "COUNTERATTACK" : d.racecraft!.mode === "RECOVER" ? "RETURN TO BALANCED" : "AI CRUISE"}
        <small>{d.paceMode} · T{d.racecraft!.lastDecisionTick}</small>
      </span>)}
    </div>}
    {recent && <div className="battle-result" key={recent.id}><b>{recent.kind.replaceAll("_", " ")}</b><span>{abbreviation(recent.driverIds[0])} <ArrowRight size={12} /> {abbreviation(recent.driverIds[1])} · {recent.detail} · T{recent.tick}</span></div>}
    {ended && <p className="battle-empty">BATTLE ENDED · {lastPass.driverIds.map(abbreviation).join(" / ")} are no longer in a detected position battle. Recorded pass T{lastPass.tick}.</p>}
    {battles.length ? <div className="battle-cards">{battles.map(b => {
      const attacker = snapshot.runningOrder.find(d => d.driverId === b.attackerId)!;
      const defender = snapshot.runningOrder.find(d => d.driverId === b.defenderId)!;
      return <button type="button" key={b.id} className={`battle-card ${focusId === b.id ? "is-focused" : ""}`} onClick={() => onFocus(b.id)} aria-label={`Focus battle ${attacker.abbreviation} against ${defender.abbreviation}`} data-battle-status={b.status}>
        <div className="battle-card-top"><strong>{b.lapped ? "LAPPED TRAFFIC" : `BATTLE FOR P${b.position}`}</strong><Crosshair size={14} /></div>
        <div className="battle-pair"><b style={{ color: attacker.color }}>{attacker.abbreviation}</b><span>→</span><b style={{ color: defender.color }}>{defender.abbreviation}</b>{b.thirdDriverId && <small>+ {abbreviation(b.thirdDriverId)}</small>}</div>
        <span className="battle-status">{b.thirdDriverId ? "THREE-CAR BATTLE · " : ""}{b.status === "DEFENDING" ? "DEFENDING POSITION" : b.status.replaceAll("_", " ")}</span>
        <div className="battle-tyres"><span><Tyre compound={attacker.compound} small />{attacker.tyreAgeLaps.toFixed(1)} laps</span><span><Tyre compound={defender.compound} small />{defender.tyreAgeLaps.toFixed(1)} laps</span></div>
        <div className="battle-measures"><span>Gap <b>{formatGap(b.gap)}</b><small>gate estimate / unavailable</small></span><span>Model advantage <b>{(b.advantageMs / 1000).toFixed(3)} s/lap</b><small>clear-air pace, not a lap result</small></span></div>
        {mode === "engineer" && <small className="battle-detail">Physical gap {(b.gapUnits / snapshot.lapUnits * 100).toFixed(2)}% lap · {attacker.corridor && defender.corridor ? `${attacker.corridor.target.replaceAll("_", " ")} / ${defender.corridor.target.replaceAll("_", " ")}` : b.followingSinceTick !== null ? `following since T${b.followingSinceTick}` : "outside following range"}<br />Model pace {(attacker.effectiveLapTimeMs / 1000).toFixed(3)} / {(defender.effectiveLapTimeMs / 1000).toFixed(3)} s</small>}
      </button>;
    })}</div> : <p className="battle-empty">{snapshot.phase === "completed" ? "Race complete · recorded battles remain in the event history." : snapshot.raceControl && snapshot.raceControl.phase !== "GREEN" ? "Caution restrictions active · no eligible position battle detected." : "No sustained position battle in range · watching all drivers."}</p>}
  </section>;
}

export function EngineBroadcastEvents({ archive = false }: { archive?: boolean }) {
  const { snapshot } = useRacePresentation();
  const events = snapshot.competition.events;
  const visible = [...events].reverse().slice(0, archive ? events.length : 12);
  return <section className={`panel broadcast-events ${archive ? "broadcast-archive" : "radio-panel"}`} data-sim-tick={snapshot.tick} aria-label="Race headlines">
    <div className="panel-heading"><h2>RACE HEADLINES</h2><span className="tiny">ENGINE EVENTS · T{snapshot.tick}</span></div>
    <div className="broadcast-list">{visible.length ? visible.map(e => <article key={e.id} className={`broadcast-event priority-${e.priority.toLowerCase()} event-${e.kind.toLowerCase()}`}>
      <div><strong>{e.kind.replaceAll("_", " ")}</strong><time>T{e.tick}</time></div>
      <b>{e.driverIds.map(id => snapshot.runningOrder.find(d => d.driverId === id)?.abbreviation ?? id).join(" → ")}</b>
      <p>{e.detail}</p>
    </article>) : <p className="battle-empty">Awaiting a recorded race event.</p>}</div>
    <div className="radio-footer">{events.length} recorded highlights · {archive ? "full event history" : "latest 12 shown; full history in analysis"}</div>
  </section>;
}
