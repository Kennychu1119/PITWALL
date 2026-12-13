"use client";
import { DynamicRaceStatus } from "./dynamic-race-status";
import Link from "next/link";
import { RaceBranchView } from "./race-branch-view";
import { forkReplay, restoreBranch, BRANCH_SLOT, MAX_BRANCH_BYTES, type RaceBranch } from "@/simulation/replay/race-branch";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, RotateCcw, Download, FolderOpen, Film } from "lucide-react";
import { useEngineRace } from "./engine-race-provider";
import { RacePresentationProvider } from "./race-presentation";
import { EngineTrackMap } from "./engine-track-map";
import { EngineTimingTower } from "./engine-timing-tower";
import { EngineBattleSpotlight } from "./engine-battle-spotlight";
import { EngineStrategyImpact } from "./engine-strategy-impact";
import { makeRaceSnapshot } from "@/simulation/runtime/race-snapshot";
import { ReplayController, type ReplaySpeed } from "@/simulation/replay/replay-controller";
import { serializeReplayRecord, type ReplayRecord } from "@/simulation/replay/replay-record";
import { battlePreroll, groupReplayMarkers, replayEvents, type ReplayEvent, type ReplayFilter } from "@/simulation/replay/replay-events";
import { serializeRaceSave } from "@/simulation/persistence/race-save";
import { RaceRestoreCancelled } from "@/simulation/persistence/race-replay";
import { readRaceSlot } from "@/simulation/persistence/local-race-slot";
import { assertImportSize } from "@/simulation/persistence/import-size";
import { browserFrameScheduler, createPlaybackRateMeter, MAX_BROWSER_TICKS_PER_FRAME, startRaceFrameLoop } from "@/simulation/runtime/race-frame-loop";
import { rosterFor } from "@/data/rosters/registry";
import type { StrategyState } from "@/domain/strategy";

const filters: ReplayFilter[] = ["ALL", "BATTLES", "PIT STOPS", "RACE CONTROL", "AI TACTICS"];
const NO_FOCUS: readonly string[] = [];
const replaySizeError = "Replay or branch exceeds size limit";

export function RaceReplayView() {
  const live = useEngineRace();
  const [branch, setBranch] = useState<RaceBranch | null>(null);
  const controller = useRef<ReplayController | null>(null);
  const loading = useRef<AbortController | null>(null);
  const seekGeneration = useRef(0);
  const [record, setRecord] = useState<ReplayRecord | null>(null);
  const endTick = record?.source.checkpoint.tick ?? 0;
  const [state, setState] = useState<StrategyState | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<ReplaySpeed>(1);
  const [achievedSpeed, setAchievedSpeed] = useState<number | null>(null);
  const [revision, setRevision] = useState(0);
  const [recordRevision, setRecordRevision] = useState(0);
  const [selected, setSelected] = useState("driver-001");
  const [mode, setMode] = useState<"explore" | "engineer">("explore");
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState("Live race held while this page is open. Replay never submits race commands.");
  const [importOpen, setImportOpen] = useState(false);
  const [json, setJson] = useState("");
  const [exported, setExported] = useState<string | null>(null);
  const [filter, setFilter] = useState<ReplayFilter>("ALL");
  const [page, setPage] = useState(0);
  const [tickInput, setTickInput] = useState("0");
  const [lapInput, setLapInput] = useState("1");
  const [scrubTick, setScrubTick] = useState<number | null>(null);
  const [focusIds, setFocusIds] = useState<readonly string[]>(NO_FOCUS);
  const [battleId, setBattleId] = useState<string | null>(null);
  const [cameraFollow, setCameraFollow] = useState(false);
  const [overviewVersion, setOverviewVersion] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const reportError = useCallback((cause: unknown) => setError(cause instanceof Error ? cause.message : "Replay operation failed"), []);
  const resetCamera = useCallback(() => { setCameraFollow(false); setFocusIds(NO_FOCUS); setBattleId(null); }, []);
  useEffect(() => () => { loading.current?.abort(); seekGeneration.current++; controller.current?.dispose(); }, []);

  const open = async (text: string) => {
    try { assertImportSize(text, MAX_BRANCH_BYTES, replaySizeError); }
    catch (cause) { reportError(cause); return; }
    loading.current?.abort(); controller.current?.cancelSeek(); controller.current?.pause();
    seekGeneration.current++;
    const abort = new AbortController(); loading.current = abort;
    setPlaying(false); setError(null); setProgress("Validating complete authoritative history…");
    try {
      if (JSON.parse(text)?.kind === "pitwall-race-branch") {
        const loaded = await restoreBranch(text, { signal: abort.signal, onProgress: (t, end) => setProgress(`Verifying branch T${t} / ${end}`) });
        if (!abort.signal.aborted && loading.current === abort) setBranch(loaded);
        return;
      }
      let lastProgressAt = -Infinity;
      const candidate = await ReplayController.open(text, { signal: abort.signal,
        onProgress: (tick, end) => {
          const now = performance.now();
          if (!abort.signal.aborted && now - lastProgressAt >= 100) {
            lastProgressAt = now;
            setProgress(`Verifying T${tick} / T${end}`);
          }
        } });
      if (abort.signal.aborted || loading.current !== abort) return;
      controller.current?.dispose(); controller.current = candidate;
      setRecord(candidate.record); setState(candidate.state); setSelected(candidate.record.source.view.selectedDriverId); setSpeed(1);
      setRevision(value => value + 1); setRecordRevision(value => value + 1);
      setPage(0); setFilter("ALL"); setScrubTick(null); setExported(null); resetCamera(); setImportOpen(false);
      setNotice(`VERIFIED · ${candidate.record.source.scenario.modelVersion} / ${candidate.record.source.scenario.version} · ${candidate.endTick} recorded ticks. ${candidate.record.source.checkpoint.status === "completed" ? "Complete race." : "Partial recording: future racing is not included."}`);
    } catch (cause) { if (!abort.signal.aborted) reportError(cause); }
    finally { if (loading.current === abort) { loading.current = null; setProgress(null); } }
  };
  const seek = useCallback(async (tick: number, preserveFocus = false) => {
    const runtime = controller.current;
    if (!runtime) return;
    const request = ++seekGeneration.current;
    runtime.cancelSeek();
    runtime.pause();
    setState(runtime.state);
    setPlaying(false); setError(null); setProgress(`Seeking T${tick}…`); setScrubTick(null);
    if (!preserveFocus) resetCamera();
    try {
      const next = await runtime.seek(tick);
      if (request !== seekGeneration.current || runtime !== controller.current) return;
      setState(next); setRevision(value => value + 1);
    } catch (cause) { if (request === seekGeneration.current && !(cause instanceof RaceRestoreCancelled)) reportError(cause); }
    finally { if (request === seekGeneration.current) setProgress(null); }
  }, [reportError, resetCamera]);
  const togglePlay = useCallback(() => {
    const runtime = controller.current;
    if (!runtime || runtime.seeking || loading.current) return;
    if (runtime.playing) runtime.pause(); else runtime.play();
    setAchievedSpeed(null);
    setPlaying(runtime.playing); setState(runtime.state);
  }, []);
  useEffect(() => {
    if (!playing) return;
    const runtime = controller.current!;
    let publishedAt = 0;
    let publishedTick = runtime.state.tick;
    const measureRate = createPlaybackRateMeter(publishedTick);
    const stop = startRaceFrameLoop(browserFrameScheduler(window), () => controller.current === runtime && runtime.playing, (elapsed, now) => {
      try { runtime.advance(elapsed, MAX_BROWSER_TICKS_PER_FRAME); }
      catch (cause) { runtime.pause(); setPlaying(false); reportError(cause); return false; }
      const tick = runtime.state.tick;
      const rate = measureRate(tick, elapsed);
      if ((tick !== publishedTick && now - publishedAt >= 200) || !runtime.playing) {
        setState(runtime.state);
        setAchievedSpeed(rate);
        publishedAt = now;
        publishedTick = tick;
      }
      if (!runtime.playing) { setPlaying(false); return false; }
      return true;
    });
    const hide = () => { if (document.hidden) { runtime.pause(); setPlaying(false); setState(runtime.state); } };
    document.addEventListener("visibilitychange", hide);
    return () => { stop(); document.removeEventListener("visibilitychange", hide); };
  }, [playing, revision, reportError]);

  const snapshot = useMemo(() => state ? makeRaceSnapshot(state, selected) : null, [state, selected]);
  const scenario = state?.scenario;
  const roster = useMemo(() => scenario ? rosterFor(scenario.roster) : null, [scenario]);
  const events = useMemo(() => record ? replayEvents(record.source,
    id => roster?.teams.find(team => team.teamId === id)?.name ?? id) : [], [record, roster]);
  const filtered = useMemo(() => events.filter(event => filter === "ALL" || event.category === filter), [events, filter]);
  const markers = useMemo(() => groupReplayMarkers(filtered, endTick), [filtered, endTick]);
  const names = useMemo(() => new Map(roster?.drivers.map(driver => [driver.driverId, driver.abbreviation])), [roster]);
  const name = useCallback((id: string) => names.get(id) ?? id, [names]);
  const pageEvents = useMemo(() => filtered.slice(page * 24, page * 24 + 24), [filtered, page]);
  const watch = useCallback((event: ReplayEvent) => {
    if (!record) return;
    const start = battlePreroll(record.source, event);
    setFocusIds(start.driverIds); setSelected(start.driverIds[0]); setBattleId(null); setCameraFollow(true);
    setNotice(`WATCH BATTLE · ${start.driverIds.map(name).join(" / ")} · ${start.basis} at T${start.evidenceTick}. Paused at T${start.tick}; press Play. Recorded pass T${event.tick}. Sequence does not prove tactical causation.`);
    void seek(start.tick, true);
  }, [record, name, seek]);
  const jumpToEvent = useCallback((event: ReplayEvent) => {
    if (event.driverIds[0]) setSelected(event.driverIds[0]);
    void seek(event.tick);
  }, [seek]);
  const markerButtons = useMemo(() => markers.map(group => <button key={group.bin} style={{ left: `${group.tick / Math.max(1, endTick) * 100}%` }} title={`${group.events.length} event(s) · T${group.tick}`} aria-label={`${group.events.length} events starting at tick ${group.tick}`} onClick={() => { setPage(Math.floor(filtered.indexOf(group.events[0]) / 24)); void seek(group.tick); }}><i /></button>), [markers, filtered, endTick, seek]);
  const exportRecord = () => {
    if (!record) return;
    const text = serializeReplayRecord(record); setExported(text);
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = `pitwall-replay-${record.source.scenario.modelVersion}-T${record.source.checkpoint.tick}.json`; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice("Replay exported. Contains original setup, recorded command ordering and verified checkpoint. Local save slot unchanged.");
  };
  const cancel = () => { loading.current?.abort(); loading.current = null; seekGeneration.current++; controller.current?.cancelSeek(); setProgress(null); setNotice("Operation cancelled. Existing historical frame and live race preserved."); };
  const followIds = useMemo(() => cameraFollow ? focusIds.length ? focusIds : [selected] : undefined, [cameraFollow, focusIds, selected]);

  if (branch) return <RaceBranchView key={branch.fork.parentId + branch.fork.tick} initial={branch} onClose={() => { const parent = branch.parent; setBranch(null); if (record?.source !== parent.source) void open(serializeReplayRecord(parent)); }} onReplay={save => { setBranch(null); void open(serializeRaceSave(save)).then(() => setNotice("ALTERNATIVE BRANCH REPLAY · independently computed continuation. Original parent remains in the branch export.")); }} />;
  return <div className="replay-page" data-replay-tick={snapshot?.tick ?? "empty"} data-record-revision={recordRevision}>
    <header className="replay-heading"><div><span className="eyebrow">PITWALL / RACE ARCHIVE</span><h1><Film size={26} /> Race Replay</h1><p>Return to the decisions. Watch the race as it happened.</p></div><Link className="text-button" href="/race-control/historical">Return to Historical Race Control →</Link></header>
    <section className="panel replay-source" aria-label="Open race replay">
      <div className="replay-actions">
        <button className="primary-button" disabled={!!progress || live.lifecycle === "PREPARING" || live.lifecycle === "READY"} onClick={() => { try { void open(serializeRaceSave(live.captureRaceSave())); } catch (cause) { reportError(cause); } }}>Open current race</button>
        <button className="secondary-button" onClick={() => { try { const text = readRaceSlot(window.localStorage); if (!text) throw new Error("No local race save found"); void open(text); } catch (cause) { reportError(cause); } }}><FolderOpen size={15} /> Open local save</button>
        <button className="secondary-button" onClick={() => setImportOpen(value => !value)}>Import replay / save</button>
        <button className="secondary-button" onClick={() => { try { const saved = localStorage.getItem(BRANCH_SLOT); if (!saved) throw Error("No alternative branch saved"); void open(saved); } catch (cause) { reportError(cause); } }}>Load alternative branch</button>
        <button className="secondary-button" disabled={!record || !!progress || snapshot?.phase === "completed"} onClick={async () => { const replay = controller.current; if (!replay) return; replay.pause(); setPlaying(false); setState(replay.state); if (!window.confirm(`Create an independent branch AFTER T${replay.state.tick}, including all original inputs already submitted at this tick? Pending commands remain. Later original inputs are discarded. To change a command already issued, seek to an earlier tick. Original and live races are preserved.`)) return; const abort = new AbortController(); loading.current = abort; setProgress("Creating exact branch…"); try { const next = await forkReplay(replay, abort.signal); if (!abort.signal.aborted && loading.current === abort) setBranch(next); } catch(cause) { if (!abort.signal.aborted) reportError(cause); } finally { if (loading.current === abort) { loading.current = null; setProgress(null); } } }}>BRANCH FROM HERE</button>
        <button className="secondary-button" onClick={exportRecord} disabled={!record}><Download size={15} /> Export replay</button>
      </div>
      <p role="status" className="replay-notice">{notice}</p>
      {error && <p role="alert" className="replay-error">{error}</p>}
      {progress && <div className="replay-progress" role="status"><span>{progress}</span><button className="text-button" onClick={cancel}>Cancel</button></div>}
      {importOpen && <div className="replay-import">
        <label htmlFor="replay-json">Validated ReplayRecord or RaceSave JSON</label>
        <textarea wrap="off" id="replay-json" onPaste={event => {
          const text = event.clipboardData.getData("text");
          if (text.length <= 32768) return;
          event.preventDefault();
          try {
            assertImportSize(text, MAX_BRANCH_BYTES, replaySizeError);
            setJson(text); setError(null);
          } catch (cause) { reportError(cause); }
        }} value={json.length > 32768 ? json.slice(0, 8192) : json} readOnly={json.length > 32768} onChange={event => setJson(event.target.value)} maxLength={MAX_BRANCH_BYTES} spellCheck={false} />
        {json.length > 32768 && <p>Large input loaded; displaying a read-only preview. Reconstruction uses the complete record.</p>}
        <button className="text-button" onClick={() => setJson("")}>Clear imported JSON</button>
        <div className="replay-actions"><button className="primary-button" onClick={() => void open(json)}>Validate and open replay</button><button className="secondary-button" onClick={() => fileRef.current?.click()}>Choose JSON file</button></div>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={async event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          try {
            assertImportSize(file, MAX_BRANCH_BYTES, replaySizeError);
            const text = await file.text();
            assertImportSize(text, MAX_BRANCH_BYTES, replaySizeError);
            setJson(text);
            void open(text);
          } catch (cause) { reportError(cause); }
        }} />
      </div>}
      {exported && <details className="replay-export"><summary>Exported JSON · portable, no account required</summary><p>Preview limited to 8,192 characters; the downloaded file contains the complete record.</p><textarea wrap="off" aria-label="Exported replay JSON" value={exported.slice(0, 8192)} readOnly /></details>}
    </section>
    {snapshot && record && <RacePresentationProvider value={{ snapshot, playing, mode, runtimeRevision: revision, commandTargetId: snapshot.selectedDriverId, selectDriver: setSelected }}>
      <div className={`replay-status ${(snapshot.raceControl?.phase ?? "GREEN") !== "GREEN" ? "is-caution" : ""}`} data-sim-tick={snapshot.tick}><span>HISTORICAL · {(snapshot.raceControl?.phase ?? "GREEN").replaceAll("_", " ")}</span><strong>LAP {snapshot.leaderLap} / {snapshot.raceLaps}</strong><span data-testid="replay-clock">T{snapshot.tick} · {(snapshot.simulationTimeMs / 1000).toFixed(1)} s</span><span>{snapshot.phase === "completed" ? "FINAL CLASSIFICATION" : "RECORDED RACE STATE"}</span></div>
      <div className="replay-stage" key={recordRevision}>
        <EngineTimingTower />
        <div className="replay-circuit"><EngineTrackMap key={`map-${revision}-${overviewVersion}`} historical focusDriverIds={followIds} battleId={battleId} onOverview={resetCamera} />
          <div className="replay-actions replay-camera"><button className="text-button" aria-pressed={cameraFollow} onClick={() => setCameraFollow(value => !value)}>Follow {focusIds.length ? "battle" : name(snapshot.selectedDriverId)}</button><button className="text-button" onClick={() => { resetCamera(); setOverviewVersion(value => value + 1); }}>Full-track overview</button><button className="text-button" onClick={() => setMode(value => value === "explore" ? "engineer" : "explore")}>{mode === "explore" ? "Engineer detail" : "Explore view"}</button></div>
        </div>
      </div>
      <section className="panel replay-transport" aria-label="Replay playback controls">
        <div className="replay-actions"><button className="primary-button" aria-label={playing ? "Pause replay" : "Play replay"} onClick={togglePlay} disabled={!!progress || snapshot.tick === endTick}>{playing ? <Pause size={16} /> : <Play size={16} />}{playing ? "Pause" : "Play"}</button><button className="secondary-button" onClick={() => void seek(0)}><RotateCcw size={15} /> Restart replay</button><div className="replay-speeds" aria-label="Replay playback speed">{([0.5, 1, 2, 4] as const).map(value => <button key={value} aria-pressed={speed === value} onClick={() => { controller.current?.setSpeed(value); setSpeed(value); }}>{value}×</button>)}</div><span className="tiny">{record.source.checkpoint.status === "completed" ? "FULL RACE" : "PARTIAL RECORDING"} · T0–T{endTick}</span></div>
        <label className="replay-scrub-label" htmlFor="replay-scrubber">Race timeline <span>{scrubTick === null ? `T${snapshot.tick}${playing && achievedSpeed !== null ? ` · ${achievedSpeed.toFixed(1)}× actual` : ""}` : `Preview T${scrubTick} · release to seek`}</span></label>
        <input id="replay-scrubber" type="range" min="0" max={endTick} value={scrubTick ?? snapshot.tick} onPointerDown={() => { controller.current?.pause(); setPlaying(false); setState(controller.current!.state); resetCamera(); }} onChange={event => setScrubTick(Number(event.target.value))} onPointerUp={event => void seek(Number(event.currentTarget.value))} onKeyUp={event => { if (["ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(event.key)) void seek(Number(event.currentTarget.value)); }} onBlur={() => { if (scrubTick !== null) void seek(scrubTick); }} aria-label="Seek race timeline" />
        <div className="replay-markers" aria-label="Grouped timeline events">{markerButtons}</div>
        <div className="replay-actions replay-jumps"><label>Tick<input aria-label="Target replay tick" type="number" min="0" max={endTick} value={tickInput} onChange={event => setTickInput(event.target.value)} /></label><button className="secondary-button" onClick={() => void seek(Number(tickInput))}>Seek tick</button><label>Leader lap<input aria-label="Target replay lap" type="number" min="1" max={snapshot.raceLaps} value={lapInput} onChange={event => setLapInput(event.target.value)} /></label><button className="secondary-button" onClick={() => { try { void seek(controller.current!.tickForLap(Number(lapInput))); } catch (cause) { reportError(cause); } }}>Seek lap</button></div>
      </section>
      <div className="replay-detail-grid">
        {record.source.teamStrategy&&<section className="panel replay-source" aria-label="Historical team plans"><h2>Recorded team planning · through T{snapshot.tick}</h2>{record.source.teamStrategy.revisions.filter(r=>r.afterTick<=snapshot.tick).slice(-12).map((r,i)=><details key={i}><summary>T{r.afterTick} · {r.reason} · {r.active?'ACTIVE':'INACTIVE'}</summary>{r.actions.map(a=><p key={a.id}>{name(a.driverId)} · L{a.fromLap}–{a.toLap} · {a.compound??a.pace} · {a.status} {a.commandId}</p>)}</details>)}</section>}
        <section className="panel replay-events" aria-label="Historical event timeline"><div className="panel-heading"><h2>RECORDED EVENT TIMELINE</h2><span className="tiny">{filtered.length} EVENTS</span></div><div className="replay-filters">{filters.map(value => <button key={value} aria-pressed={filter === value} onClick={() => { setFilter(value); setPage(0); }}>{value}</button>)}</div>
          <ReplayEventRows events={pageEvents} recordedCount={pageEvents.filter(event => event.tick <= snapshot.tick).length} name={name} onJump={jumpToEvent} onWatch={watch} />
          <div className="replay-actions replay-pagination"><button className="text-button" disabled={page === 0} onClick={() => setPage(value => value - 1)}>← Earlier</button><span>{page + 1} / {Math.max(1, Math.ceil(filtered.length / 24))}</span><button className="text-button" disabled={(page + 1) * 24 >= filtered.length} onClick={() => setPage(value => value + 1)}>Later →</button></div>
        </section>
        <div className="replay-inspection"><section className="panel replay-driver" aria-label="Historical driver telemetry" data-driver={snapshot.selectedDriverId} data-sim-tick={snapshot.tick}><span className="eyebrow">HISTORICAL DRIVER / T{snapshot.tick}</span><h2 style={{ color: snapshot.selectedDriver.color }}>{snapshot.selectedDriver.name} <small>P{snapshot.selectedDriver.position}</small></h2><div className="replay-metrics"><span>Pace <b>{snapshot.selectedDriver.paceMode}</b></span><span>Model pace <b>{(snapshot.selectedDriver.effectiveLapTimeMs / 1000).toFixed(3)} s/lap</b></span><span>Tyres <b>{snapshot.selectedDriver.compound.toUpperCase()}</b></span><span>Age / wear <b>{snapshot.selectedDriver.tyreAgeLaps.toFixed(3)} / {snapshot.selectedDriver.tyreWearLaps.toFixed(3)} laps</b></span><span>Pit state <b>{snapshot.selectedDriver.pitPhase}</b></span><span>AI intent <b>{snapshot.selectedDriver.racecraft?.mode ?? (snapshot.controlledDriverIds.includes(snapshot.selectedDriverId) ? "PLAYER CONTROLLED" : "NO TACTICAL POLICY")}</b></span></div><p className="tiny">Modeled effective pace is not a completed lap. Timing gaps are gate estimates.</p>{mode === "engineer" && <details><summary>Exact authoritative fields</summary><pre>{JSON.stringify({ tick: snapshot.tick, progressSubunits: snapshot.selectedDriver.progressSubunits, driver: state?.drivers.find(driver => driver.driverId === snapshot.selectedDriverId), raceControl: state?.raceControl }, null, 2)}</pre></details>}</section>
          <EngineBattleSpotlight focusId={battleId} onFocus={id => { setFocusIds(NO_FOCUS); setCameraFollow(false); setBattleId(id); }} />
        </div>
      </div>
      <DynamicRaceStatus /><EngineStrategyImpact historical />
      <p className="replay-disclosure">{record.source.scenario.id} · {record.source.engineVersion} · seed {record.source.initial.seed} · event seed {record.source.initial.setup.eventSeed ?? "none"}. Simplified fictional simulation. Full checkpoint verified against deterministic reconstruction. No historical branching.</p>
    </RacePresentationProvider>}
    {!snapshot && <section className="panel replay-empty"><Film size={38} /><h2>Every decision has a history.</h2><p>Open your completed race, a local save, or a portable replay file.<br />The original model, command order and caution schedule will be verified before playback.</p></section>}
  </div>;
}

const ReplayEventRows = memo(function ReplayEventRows({ events, recordedCount, name, onJump, onWatch }: {
  events: readonly ReplayEvent[];
  recordedCount: number;
  name: (id: string) => string;
  onJump: (event: ReplayEvent) => void;
  onWatch: (event: ReplayEvent) => void;
}) {
  return <ol>{events.map((event, index) => <li key={event.id} className={index < recordedCount ? "is-recorded" : "is-future"} data-event-id={event.id}>
    <button className="replay-event-jump" onClick={() => onJump(event)}><span className="replay-event-tick">T{event.tick}</span><span><strong>{event.title}</strong><b>{event.driverIds.map(name).join(" / ")}</b><small>{event.detail}</small></span></button>
    {event.canWatch && <button className="replay-watch" onClick={() => onWatch(event)}>WATCH BATTLE →</button>}
  </li>)}</ol>;
});
