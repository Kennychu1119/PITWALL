"use client";
import { DynamicRaceStatus } from "./dynamic-race-status";
import { TeamPlanEditor } from './team-strategy-panel';
import { reviseTeamStrategy, cancelTeamActions } from '@/simulation/runtime/team-strategy';
import { useEffect, useMemo, useRef, useState } from "react";
import { advanceRuntime, submitPlayerAction, type PlayerAction, type PlaybackSpeed } from "@/simulation/runtime/race-runtime";
import { captureBranch, compareBranch, serializeBranch, BRANCH_SLOT, type RaceBranch } from "@/simulation/replay/race-branch";
import { browserFrameScheduler, MAX_BROWSER_TICKS_PER_FRAME, startRaceFrameLoop } from "@/simulation/runtime/race-frame-loop";
import { makeRaceSnapshot } from "@/simulation/runtime/race-snapshot";
import { RacePresentationProvider } from "./race-presentation";
import { EngineTrackMap } from "./engine-track-map";
import { EngineTimingTower } from "./engine-timing-tower";
import { EngineBattleSpotlight } from "./engine-battle-spotlight";
import { EngineStrategyImpact } from "./engine-strategy-impact";
import type { TyreCompound } from "@/domain/simulation";
import type { RaceSave } from "@/simulation/persistence/race-save";

export function RaceBranchView({ initial, onClose, onReplay }: { initial: RaceBranch; onClose: () => void; onReplay: (save: RaceSave) => void }) {
  const ref = useRef(initial.runtime);
  const [runtime, setRuntime] = useState(initial.runtime);
  const controlled = runtime.state.drivers.filter(d => d.teamId === runtime.state.scenario.controlledTeamId);
  const [target, setTarget] = useState(controlled[0].driverId);
  const [selected, setSelected] = useState(controlled[0].driverId);
  const [compound, setCompound] = useState<TyreCompound>("hard");
  const [message, setMessage] = useState(initial.runtime.state.status === "completed" ? "Alternative race complete. Verified results are shown below." : `Paused alternative at T${initial.runtime.state.tick}. Pending inherited commands remain scheduled.`);
  const [exported, setExported] = useState("");
  const [eventPage, setEventPage] = useState(0);
  const snapshot = useMemo(() => makeRaceSnapshot(runtime.state, selected), [runtime.state, selected]);
  const branch = { ...initial, runtime };
  const comparison = compareBranch(branch, target);
  const publish = () => setRuntime(ref.current);
  useEffect(() => {
    if (!runtime.playing) return;
    let last = 0;
    const stop = startRaceFrameLoop(browserFrameScheduler(window), () => ref.current.playing, (delta, now) => {
      ref.current = advanceRuntime(ref.current, delta, MAX_BROWSER_TICKS_PER_FRAME);
      if (now - last >= 200 || !ref.current.playing) { setRuntime(ref.current); last = now; }
      return ref.current.playing;
    });
    const hide = () => { if (document.hidden) { ref.current = { ...ref.current, playing: false }; setRuntime(ref.current); } };
    document.addEventListener("visibilitychange", hide);
    return () => { stop(); document.removeEventListener("visibilitychange", hide); };
  }, [runtime.playing]);
  const command = (action: PlayerAction) => {
    ref.current = submitPlayerAction(ref.current, target, action); publish();
    const result = ref.current.state.commandResults.at(-1);
    const driverName = snapshot.runningOrder.find(driver => driver.driverId === target)?.name ?? target;
    setMessage(`${driverName} · ${result?.status.toUpperCase()} · issued T${ref.current.state.tick}, effective T${ref.current.state.tick + 1}${result?.reason ? ` · ${result.reason}` : ""}. Paused commands wait for simulation ticks.`);
  };
  const save = (local: boolean) => {
    try {
      const record = captureBranch({ ...initial, runtime: ref.current }), json = serializeBranch(record);
      if (local) {
        const previous = localStorage.getItem(BRANCH_SLOT);
        if (previous && !window.confirm("Replace the existing alternative branch save? Original race save is unaffected.")) return;
        if (localStorage.getItem(BRANCH_SLOT) !== previous) throw Error("Branch slot changed. Try saving again.");
        localStorage.setItem(BRANCH_SLOT, json); setMessage(`BRANCH SAVED · T${record.continuation.checkpoint.tick}`);
      } else {
        setExported(json); const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
        const a = document.createElement("a"); a.href = url; a.download = `pitwall-branch-T${initial.fork.tick}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : "Save failed"); }
  };
  const time = (us: number | null) => us === null ? "Unavailable" : `${(us / 1e6).toFixed(3)} s`;
  return <RacePresentationProvider value={{ snapshot, playing: runtime.playing, mode: "engineer", runtimeRevision: 0, commandTargetId: target, selectDriver: setSelected }}>
    <div className="replay-page" data-branch-tick={snapshot.tick}>
      <header className="replay-heading"><div><span className="eyebrow">ALTERNATIVE BRANCH · SAME MODEL / SAME EXTERNAL MANIFEST</span><h1>A different decision.</h1><p>Shared history through T{initial.fork.tick}. Original future inputs replaced. No guaranteed advantage.</p></div><button className="text-button" onClick={() => { if (window.confirm("Close this branch view? Save or export first to retain unsaved progress.")) onClose(); }}>Return to original replay</button></header>
      <section className="panel replay-source"><div className="replay-actions"><button className="primary-button" disabled={snapshot.phase === "completed"} onClick={() => { ref.current = { ...ref.current, playing: !ref.current.playing }; publish(); }}>{runtime.playing ? "Pause branch" : "Resume branch"}</button>{([1, 2, 4] as PlaybackSpeed[]).map(speed => <button className="secondary-button" aria-pressed={runtime.speed === speed} key={speed} onClick={() => { ref.current = { ...ref.current, speed }; publish(); }}>{speed}×</button>)}<button className="secondary-button" onClick={() => save(true)}>Save alternative</button><button className="secondary-button" onClick={() => save(false)}>Export branch JSON</button><button className="secondary-button" disabled={snapshot.phase !== "completed"} onClick={() => onReplay(captureBranch({ ...initial, runtime: ref.current }).continuation)}>Replay alternative</button></div><p role="status">{message}</p>{exported && <details open><summary>Portable branch JSON · includes exact parent</summary><p>Preview limited to 8,192 characters. Download contains the complete branch and parent.</p><textarea wrap="off" aria-label="Exported branch JSON" value={exported.slice(0, 8192)} readOnly /></details>}</section>
      <section className="panel replay-source"><span className="eyebrow">COMMAND TARGET · independent of inspected driver</span><div className="replay-actions">{controlled.map(d => <button className="secondary-button" key={d.driverId} aria-pressed={target === d.driverId} onClick={() => setTarget(d.driverId)}>{snapshot.runningOrder.find(x => x.driverId === d.driverId)?.abbreviation}</button>)}{(["PUSH", "BALANCED", "MANAGE"] as const).map(pace => <button className="secondary-button" disabled={snapshot.phase === "completed"} key={pace} onClick={() => command({ type: "SET_PACE", pace })}>{pace}</button>)}<label>Next tyre <select aria-label="Branch next tyre" value={compound} onChange={e => setCompound(e.target.value as TyreCompound)}>{(["soft", "medium", "hard"] as const).map(c => <option key={c}>{c}</option>)}</select></label><button className="primary-button" disabled={snapshot.phase === "completed"} onClick={() => command({ type: "REQUEST_PIT", compound })}>BOX {snapshot.runningOrder.find(d => d.driverId === target)?.abbreviation}</button></div><p className="tiny">Confirmed: {snapshot.runningOrder.find(d => d.driverId === target)?.paceMode} · {snapshot.runningOrder.find(d => d.driverId === target)?.pitPhase} · pending requests execute at their recorded effective tick.</p><ul>{snapshot.playerCommands.slice(-6).map(({ command: c, result }) => <li key={c.id}>{snapshot.runningOrder.find(driver => driver.driverId === c.targetDriverId)?.abbreviation ?? c.targetDriverId} · {c.type} · {result.status} · effective T{c.effectiveTick} {result.reason}</li>)}</ul></section>
      <div className="replay-status">ALTERNATIVE · T{snapshot.tick} · LAP {snapshot.leaderLap}/{snapshot.raceLaps} · {snapshot.raceControl?.phase ?? "GREEN"}</div>
      <TeamPlanEditor scenario={runtime.state.scenario} history={runtime.teamStrategy} currentLap={snapshot.leaderLap} disabled={snapshot.phase==='completed'} onSave={(plan,active)=>{ref.current=reviseTeamStrategy(ref.current,plan,active);publish();}} onCancel={()=>{ref.current=cancelTeamActions(ref.current);publish();}} />
      <div className="replay-stage"><EngineTimingTower /><EngineTrackMap /></div>
      <EngineBattleSpotlight focusId={null} onFocus={() => {}} /><DynamicRaceStatus /><EngineStrategyImpact historical />
      <section className="panel replay-source"><h2>Original vs alternative · {snapshot.runningOrder.find(d => d.driverId === target)?.abbreviation}</h2><p>{comparison.complete ? `P${comparison.originalPosition} / P${comparison.alternativePosition} · ${time(comparison.originalFinishUs)} / ${time(comparison.alternativeFinishUs)} · alternative minus original: ${time(comparison.finishDeltaUs)}` : "Final comparison becomes available when both races are complete."}</p>{!comparison.lapsComparable && <p>A driver retired or completed a different distance: no finish-time delta is reported.</p>}<p className="tiny">Identical external schedule; AI responses and traffic may diverge. Observed sequence is not proof that one command alone caused a pass.</p><details><summary>Actual completed lap progression</summary><table><thead><tr><th>Lap</th><th>Original</th><th>Alternative</th></tr></thead><tbody>{comparison.laps.map(l => <tr key={l.lap}><td>{l.lap}</td><td>{time(l.originalUs)}</td><td>{time(l.alternativeUs)}</td></tr>)}</tbody></table></details><div className="replay-actions"><button className="text-button" disabled={eventPage === 0} onClick={() => setEventPage(p => p - 1)}>Earlier events</button><span>Event page {eventPage + 1} · 40 per history · full history retained in export</span><button className="text-button" disabled={(eventPage + 1) * 40 >= Math.max(comparison.originalEvents.length, comparison.alternativeEvents.length)} onClick={() => setEventPage(p => p + 1)}>Later events</button></div><div className="replay-detail-grid">{(["original", "alternative"] as const).map(side => <details key={side}><summary>{side.toUpperCase()} · pit / compound / pace / position / battles</summary><ol style={{ maxHeight: 400, overflow: "auto" }}>{comparison[`${side}Events`].slice(eventPage * 40, eventPage * 40 + 40).map((e, i) => <li key={i}>T{e.tick} · {e.tick < initial.fork.tick ? "SHARED HISTORY" : e.tick === initial.fork.tick ? "FORK INPUT BOUNDARY" : "POST-FORK"} · {e.type}<pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{JSON.stringify(e)}</pre></li>)}</ol><p>Race control</p><pre style={{ whiteSpace: "pre-wrap" }}>{JSON.stringify(comparison[`${side}Control`], null, 2)}</pre></details>)}</div></section>
    </div>
  </RacePresentationProvider>;
}
