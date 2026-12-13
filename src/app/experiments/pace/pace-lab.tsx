"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { f12026Brazil } from "@/data/rosters/f1-2026-brazil";
import type { PaceMode } from "@/domain/simulation";
import type { paceTeams } from "@/simulation/dynamics/pace-heat";
import { stats } from "../recovery/recovery-protocol";
import type { ArchiveAction, PaceBoot, PaceReply, PaceRequest, PaceView } from "./pace-protocol";
import { ENERGY_MODES } from "@/simulation/dynamics/hybrid-energy";
import { RaceControlPanel, PitControls } from "./team-telemetry";
import { TelemetryHistory } from "../../race-control/telemetry-history";
import { CommandCenter, type DeskConfig } from "../../race-control/command-center";
import type { pitMap } from "@/simulation/dynamics/physical-pit-route";
import { RaceReview, UnifiedTimingTower } from "./unified-race-view";
import { heatTickLimit } from "@/simulation/dynamics/heat-distance";
import { raceFinish } from "../../race-control/race-finish-model";

const modes = ["PUSH", "BALANCED", "MANAGE"] as const satisfies readonly PaceMode[];
const labels = new Map<string, string>(f12026Brazil.drivers.map(driver => [driver.driverId, driver.abbreviation]));
const colours = new Map<string, string | undefined>(f12026Brazil.drivers.map(driver => [
  driver.driverId, f12026Brazil.teams.find(team => team.teamId === driver.teamId)?.color,
]));
const button = "min-h-10 rounded border border-slate-600 bg-slate-900 px-3 py-1.5 text-sm hover:border-lime-300 disabled:opacity-45";
type Receipt = Extract<PaceReply, { type: "receipt" }>["entry"];
export type RequestState = { id: number; submitted: number; driverId: string; mode: PaceMode; receipt?: Receipt; error?: string };
type Capture = { last?: number; intervals: number[]; deliveries: number[]; commits: number; max: number;
  frames: number; over50: number; over250: number; over1000: number };
export function PaceLab({ boot, team, map, pitRoute, desk, children }: {
  boot: PaceBoot; team: ReturnType<typeof paceTeams>[number]; map?: readonly (readonly [number, number])[];
  desk?: DeskConfig; children?: React.ReactNode;
  pitRoute?: ReturnType<typeof pitMap>;
}) {
  const [history] = useState(()=>new TelemetryHistory());
  const worker = useRef<Worker | null>(null);
  const serial = useRef(0);
  const revision = useRef(0);
  const [edited, setEdited] = useState(0);
  const [saved, setSaved] = useState({ tick: 0, revision: 0 });
  const pendingArchive = useRef<{
    action: ArchiveAction; revision: number; resolve: (success: boolean) => void;
  } | null>(null);
  const requests = useRef(new Map<number, RequestState>());
  const capture = useRef<Capture | null>(null);
  const [requestState, setRequestState] = useState<RequestState[]>([]);
  const [view, setView] = useState<PaceView | null>(null);
  const [finish, setFinish] = useState<ReturnType<typeof raceFinish>>(null);
  const [rate, setRate] = useState(4);
  const tickLimit = heatTickLimit(boot.setup);
  const [limit, setLimit] = useState(boot.unified ? tickLimit : 30_000);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("Loading heat");
  const [measurement, setMeasurement] = useState("");
  const [archive, setArchive] = useState("");
  const [receiptMetrics, setReceiptMetrics] = useState("");

  useEffect(() => {
    const simulation = new Worker(new URL("./pace.worker.ts", import.meta.url), { type: "module" });
    worker.current = simulation;
    let frame = 0, queued: PaceView | undefined;
    let finishPresented = false;
    let publishedAt = performance.now();
    function publish(next: PaceView) {
      cancelAnimationFrame(frame);
      frame = 0;
      queued = undefined;
      publishedAt = performance.now();
      setView(next);
    }
    function clearRequests() {
      requests.current.clear();
      setRequestState([]);
    }
    simulation.onmessage = ({ data }: MessageEvent<PaceReply>) => {
      if(data.type==="ready" || (data.type==="archive" && data.view))history.clear();
      if("view" in data && data.view)history.observe(data.view,data.type!=="view");
      switch (data.type) {
        case "view":
          if (capture.current && data.view.sentAt !== undefined && capture.current.deliveries.length < 60_000)
            capture.current.deliveries.push(Math.max(0, performance.timeOrigin + performance.now() - data.view.sentAt));
          // Worker messages can keep arriving while compositor frame callbacks pause.
          if (boot.setup.endurance && performance.now() - publishedAt >= 100) {
            publish(data.view);
            break;
          }
          queued = data.view;
          if (!frame) frame = requestAnimationFrame(() => { if (queued) publish(queued); });
          break;
        case "ready":
          publish(data.view);
          setNotice("Ready");
          break;
        case "receipt": {
          const request = requests.current.get(data.requestId);
          if (request) {
            requests.current.set(data.requestId, { ...request, receipt: data.entry });
            setRequestState([...requests.current.values()]);
            setReceiptMetrics(JSON.stringify({ ...data, elapsedMs: performance.now() - request.submitted }));
          }
          break;
        }
        case "stopped": {
          publish(data.view);
          setPlaying(false);
          if (boot.unified && !finishPresented) {
            const completion = raceFinish(data.view);
            if (completion) { finishPresented = true; setFinish(completion); }
          }
          const window = capture.current;
          capture.current = null;
          setMeasurement(JSON.stringify({ ...data.measurement,
            frames: { ...stats(window?.intervals ?? []), max: window?.max ?? 0 }, commits: window?.commits ?? 0,
            sampledFrames: window?.intervals.length ?? 0, totalFrames: window?.frames ?? 0,
            delivery: stats(window?.deliveries ?? []),
            over50: window?.over50 ?? 0, over250: window?.over250 ?? 0, over1000: window?.over1000 ?? 0 }));
          break;
        }
        case "archive":
          if (data.view) {
            publish(data.view);
            clearRequests();
            setFinish(null);
            if (data.action === "Restart race" || data.action === "Branch") finishPresented = false;
          }
          if (pendingArchive.current?.action === data.action) {
            const pending = pendingArchive.current;
            if (data.action === "Save") setSaved({ tick: data.tick, revision: pending.revision });
            else if (["Load", "Load branch", "Restart race"].includes(data.action))
              setSaved({ tick: data.tick, revision: pending.revision });
            pendingArchive.current = null;
            pending.resolve(true);
          }
          setBusy(false);
          setNotice(`${data.action} · T${data.tick}`);
          setArchive(JSON.stringify({ action: data.action, tick: data.tick, digest: data.digest, elapsedMs: data.elapsedMs }));
          break;
        case "error":
          if (data.requestId !== undefined) {
            const request = requests.current.get(data.requestId);
            if (request) {
              requests.current.set(data.requestId, { ...request, error: data.message });
              setRequestState([...requests.current.values()]);
            }
          } else if (data.archive) {
            pendingArchive.current?.resolve(false);
            pendingArchive.current = null;
            setBusy(false);
          }
          else {
            capture.current = null;
            setPlaying(false);
          }
          setNotice(data.message);
          break;
      }
    };
    simulation.onerror = () => {
      pendingArchive.current?.resolve(false);
      pendingArchive.current = null;
      setNotice("The simulation Worker failed");
      setPlaying(false);
      setBusy(false);
    };
    simulation.postMessage({ type: "init", ...boot } satisfies PaceRequest);
    return () => {
      pendingArchive.current?.resolve(false);
      pendingArchive.current = null;
      cancelAnimationFrame(frame);
      simulation.terminate();
      worker.current = null;
    };
  }, [boot,history]);

  useEffect(() => {
    if (!playing) return;
    let frame = requestAnimationFrame(function sample(time) {
      const window = capture.current;
      if (!window) return;
      if (window.last !== undefined) {
        const interval = time - window.last;
        if (window.frames % (boot.setup.endurance ? 3 : 1) === 0 && window.intervals.length < 150_000) window.intervals.push(interval);
        window.frames++;
        window.max = Math.max(window.max, interval);
        if (interval > 50) window.over50++;
        if (interval > 250) window.over250++;
        if (interval > 1000) window.over1000++;
      }
      window.last = time;
      frame = requestAnimationFrame(sample);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, boot.setup.endurance]);

  useLayoutEffect(() => { if (capture.current) capture.current.commits++; }, [view]);

  function send(request: PaceRequest) {
    if (request.type === "pace" || request.type === "energy" || request.type === "pit")
      setEdited(++revision.current);
    worker.current?.postMessage(request);
  }

  function order(driverId: string, pace: PaceMode) {
    const id = ++serial.current;
    requests.current.set(id, { id, driverId, mode: pace, submitted: performance.now() });
    if (requests.current.size > 32) requests.current.delete(requests.current.keys().next().value!);
    setRequestState([...requests.current.values()]);
    send({ type: "pace", requestId: id, driverId, pace });
  }

  function play() {
    if (playing) { send({ type: "pause" }); return; }
    capture.current = { intervals: [], deliveries: [], commits: 0, max: 0, frames: 0, over50: 0, over250: 0, over1000: 0 };
    setMeasurement("");
    setPlaying(true);
    send({ type: "play", rate, limit });
  }

  function requestArchive(action: ArchiveAction) {
    if (!worker.current || pendingArchive.current) return Promise.resolve(false);
    return new Promise<boolean>(resolve => {
      pendingArchive.current = { action, revision: revision.current, resolve };
      setBusy(true);
      setArchive("");
      send({ type: "archive", action });
    });
  }

  const replay = view?.mode === "Replay";
  const dirty = !!view && !replay &&
    (playing || view.tick !== saved.tick || edited !== saved.revision);
  const canPlay = view && !view.finished && view.tick < Math.min(limit, view.replayEnd ?? Infinity);
  const eventPanel = view?.raceControl && <RaceControlPanel control={view.raceControl} />;
  const monitor = map && view?.cars && <CircuitMonitor map={map} cars={view.cars} team={team} pitRoute={pitRoute} pitCars={view.pit}
    control={view.raceControl} unified={boot.unified} />;
  if (desk) return <CommandCenter history={history} desk={desk} team={team} view={view} playing={playing} dirty={dirty}
    finish={finish} clearFinish={() => setFinish(null)}
    diagnosticContext={{
      engine: boot.events?.version, circuit: desk.name, laps: desk.laps, lap: view?.unified?.lap,
      event: boot.events?.fixture, tyres: Object.values(boot.tyres?.starts ?? {}).map(start => start.compound).join(" / ") || undefined,
    }}
    busy={busy} notice={notice} rate={rate} setRate={setRate} play={play} canPlay={!!canPlay}
    limit={limit} tickLimit={tickLimit} setLimit={setLimit} archive={requestArchive}
    order={order} send={send} requests={requestState} measurement={measurement}
    archiveMeasurement={archive} receiptMetrics={receiptMetrics}>{children}</CommandCenter>;
  return (
    <>
      <section className="space-y-3 rounded border border-slate-700 bg-slate-950 p-4" aria-label="Simulation controls">
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-sm">Playback rate
            <select className={button} value={rate} disabled={playing} onChange={event => setRate(Number(event.target.value))}>
              {[1, 2, 4].map(value => <option value={value} key={value}>{value}×</option>)}
            </select>
          </label>
          {!boot.unified && <label className="grid gap-1 text-sm">Stop at tick
            <input className={button + " w-28"} type="number" min={1} max={60_000} value={limit} disabled={playing}
              onChange={event => setLimit(Number(event.target.value))} />
          </label>}
          <button className={button} type="button" disabled={busy || (!playing && !canPlay)} onClick={play}>{playing ? "Pause" : "Play"}</button>
          <div className="flex flex-wrap gap-2">
            {(boot.unified ? ["Save", "Load", "Replay", "Branch", "Load branch", "Restart race"] as const
              : ["Save", "Load", "Replay", "Branch", "Load branch", "Verify"] as const).map(action =>
              <button className={button} type="button" key={action} onClick={() => requestArchive(action)}
                disabled={!view || busy || (playing && action !== "Save" && action !== "Verify") ||
                  (action === "Save" && replay) || (action === "Branch" && !replay)}>{action}</button>)}
          </div>
        </div>
        <output aria-label="Simulation status" data-tick={view?.tick} data-mode={view?.mode} className="block text-sm text-slate-300">
          {view ? `${view.mode} · T${view.tick}${replay ? ` / T${view.replayEnd}` : ""}${view.finished ? " · Finished" : ""}` : "Initializing"}
        </output>
        {view?.recovery?.length ? <ul aria-label="Hybrid recovery" className="text-sm text-slate-300">
          {view.recovery.map(({ id, phase }) => <li key={id} data-driver={id} data-phase={phase}>
            {f12026Brazil.drivers.find(driver => driver.driverId === id)?.name ?? id} · {phase === "executing" ? "Rejoining" : "Waiting to rejoin"}
          </li>)}
        </ul> : null}
        <p role="status" className="text-sm text-slate-300">{notice}</p>
        {boot.unified && <>
          <div className="flex flex-wrap gap-4 text-sm text-lime-200">
            <a className="underline" href="#team-strategy">Team strategy</a>
            {view && <a className="underline" href="#timing-tower">Timing tower</a>}
            {view?.finished && <a className="underline" href="#race-results">Race results</a>}
          </div>
          <details className="text-sm text-slate-400">
            <summary className="cursor-pointer">Simulation diagnostics</summary>
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <label className="grid gap-1">Stop at tick<input className={button + " w-28"} type="number"
                min={1} max={tickLimit} value={limit} disabled={playing} onChange={event => setLimit(Number(event.target.value))} /></label>
              <button className={button} type="button" disabled={!view || busy} onClick={() => requestArchive("Verify")}>Verify</button>
            </div>
          </details>
        </>}
        <output hidden aria-label="Playback measurements">{measurement}</output>
        <output hidden aria-label="Archive measurements">{archive}</output>
        <output hidden aria-label="Command measurements">{receiptMetrics}</output>
      </section>
      {boot.unified ? <>
        {view?.finished && <RaceReview view={view} />}
        {eventPanel}
        {view && <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(330px,395px)]">
          {monitor}<UnifiedTimingTower view={view} />
        </div>}
      </> : <>{eventPanel}{monitor}</>}
      <section id={boot.unified ? "team-strategy" : undefined} className="space-y-3" aria-label="Team pace control">
        <h2 className="text-lg font-semibold" style={{ borderInlineStart: `4px solid ${team.color}`, paddingInlineStart: 10 }}>{team.name}</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {team.drivers.map(driver => {
            const car = view?.drivers.find(item => item.id === driver.driverId);
            const pit = view?.pit?.find(item => item.id === driver.driverId);
            const oversight = view?.raceControl?.deltas.find(item => item.id === driver.driverId);
            const request = requestState.findLast(item => item.driverId === driver.driverId);
            const last = request?.receipt && request.receipt.command.id !== car?.last?.command.id ? request.receipt : car?.last;
            const status = request?.error ? `Rejected · ${request.error}`
              : request && !request.receipt ? `Requested · ${request.mode}`
              : last?.result.status === "accepted" ? `Pending · ${last.command.pace} at T${last.command.effectiveTick}`
              : last?.result.status === "executed" ? `Effective · ${last.command.pace} at T${last.result.atTick}`
              : last ? `Rejected · ${last.result.reason}` : "No pace command";
            return (
              <article key={driver.driverId} data-driver={driver.driverId} data-mode={car?.mode} data-plan={car?.planTick}
                data-speed={car?.speedMmps} data-compound={car?.tyre?.code} data-wear={car?.tyre?.wearPpb}
                className="min-w-0 space-y-2 rounded border border-slate-700 bg-slate-950 p-4">
                <h3 className="font-semibold">{driver.name}</h3>
                {oversight?.condition && oversight.condition !== "normal" && <p className="text-sm text-amber-200">
                  {oversight.condition === "retired" ? "Retired" : oversight.condition === "retiring" ? "Withdrawing to team bay" : "Reduced propulsion"}
                </p>}
                {oversight && view?.raceControl?.phase.startsWith("VSC") && <p className="text-sm text-amber-200">
                  Model VSC delta · {oversight.delta >= 0 ? "+" : ""}{oversight.delta.toFixed(2)} s
                </p>}
                <div className="flex flex-wrap gap-2">
                  {modes.map(pace => <button type="button" key={pace} className={button} aria-pressed={car?.mode === pace}
                    disabled={!car || car.finished || replay || (busy && !playing)} onClick={() => order(driver.driverId, pace)}>{pace}</button>)}
                </div>
                <p className="text-sm text-lime-200" aria-live="polite">{status}</p>
                {car && <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-sm tabular-nums text-slate-300">
                  <dt>Effective mode</dt><dd>{car.mode}{car.effectiveTick !== null && ` · T${car.effectiveTick}`}</dd>
                  <dt>Requested throttle</dt><dd>{(car.throttlePpm / 10_000).toFixed(1)}%</dd>
                  <dt>Speed</dt><dd>{(car.speedMmps * .0036).toFixed(1)} km/h</dd>
                  <dt>Acceleration</dt><dd>{(car.accelerationMmps2 / 1000).toFixed(2)} m/s²</dd>
                  <dt>Gap ahead</dt><dd>{car.gapMm === null ? "—" : `${(car.gapMm / 1000).toFixed(1)} m`}</dd>
                  <dt>Trajectory</dt><dd>{car.intent}{car.held ? " · reserved" : ""} · T{car.planTick}</dd>
                </dl>}
                {car?.tyre && <dl aria-label="Tyre state" className="grid grid-cols-2 gap-x-2 gap-y-1 border-t border-slate-700 pt-2 text-sm tabular-nums text-slate-300">
                  <dt>Compound</dt><dd className="capitalize">{pit?.compound ?? car.tyre.label} · {car.tyre.code}</dd>
                  <dt>Tyre age</dt><dd>{car.tyre.ageLaps.toFixed(2)} lap eq.</dd>
                  <dt>Condition index</dt><dd>{(100 - car.tyre.wearPpb / 1e7).toFixed(1)}%</dd>
                  <dt>Temperature</dt><dd>{(car.tyre.temperatureMilliC / 1000).toFixed(1)} °C · {car.tyre.thermal}</dd>
                  <dt>Model grip</dt><dd>{(car.tyre.gripPpm / 10_000).toFixed(1)}% of reference</dd>
                </dl>}
                {pit && <PitControls car={pit} withdrawing={oversight?.condition === "retiring"}
                  disabled={!!car?.finished || replay || (busy && !playing) || oversight?.condition === "retiring"}
                  order={compound => send({ type: "pit", driverId: driver.driverId, compound })} />}
                {car?.energy && <section className="space-y-2 border-t border-slate-700 pt-2" aria-label={driver.name + " energy control"}>
                  <h4 className="text-sm font-semibold">Hybrid energy · {car.energy.mode}</h4>
                  <div className="flex flex-wrap gap-2">
                    {ENERGY_MODES.map(mode => <button key={mode} className={button} type="button"
                      aria-pressed={car.energy?.mode === mode} disabled={car.finished || replay || (busy && !playing)}
                      onClick={() => send({ type: "energy", driverId: driver.driverId, mode })}>{mode}</button>)}
                  </div>
                  {car.energy.last && <p className="text-sm text-lime-200">
                    {car.energy.last.result.status === "accepted"
                      ? `${car.energy.last.command.mode} pending · T${car.energy.last.command.effectiveTick}`
                      : `${car.energy.last.command.mode} · ${car.energy.last.result.status} · T${car.energy.last.result.atTick}`}
                  </p>}
                  <dl className="grid grid-cols-2 gap-1 text-sm tabular-nums text-slate-300">
                    <dt>Battery</dt><dd>{car.energy.percent.toFixed(1)}%</dd>
                    <dt>Deployment (DC)</dt><dd>{((car.energy.lastFlow?.dcDeployJ ?? 0) / 100).toFixed(1)} kW</dd>
                    <dt>Requested (DC)</dt><dd>{((car.energy.lastFlow?.requestedDcW ?? 0) / 1000).toFixed(1)} kW</dd>
                    <dt>Recharge (DC)</dt><dd>{((car.energy.lastFlow?.dcRegenJ ?? 0) / 100).toFixed(1)} kW</dd>
                    <dt>Lap recharge allowance</dt><dd>{(car.energy.rechargeRemainingJ / 1e6).toFixed(2)} MJ</dd>
                    <dt>Overtake Mode</dt><dd>Unavailable in this profile</dd>
                  </dl>
                  {car.energy.mode === "BOOST" && <p className="text-sm text-slate-300">
                    {car.energy.balance.storedJ < 1000 ? "Charge depleted" : car.energy.lastFlow?.dcDeployJ
                      ? "Deploying" : "Awaiting a feasible deployment edge"} · Auto resumes after T{car.energy.boostUntilTick}
                  </p>}
                </section>}
              </article>
            );
          })}
        </div>
        {boot.tyres && <p className="text-sm text-slate-400">Tyre condition and temperature are simulation estimates. Grip is relative to the reference physics envelope.</p>}
      </section>
      {view && !boot.unified && <section className="rounded border border-slate-700 bg-slate-950 p-4">
        <h2 className="text-lg font-semibold">Timing tower</h2>
        <ol className="mt-3 grid grid-cols-2 gap-x-5 gap-y-1 sm:grid-cols-3" aria-label="Timing tower">
          {view.rows.map((row, index) => {
            const pit = view.pit?.find(car => car.id === row.id);
            return <li key={row.id} className="flex justify-between border-b border-slate-800 text-sm tabular-nums">
              <span>{index + 1} · {labels.get(row.id) ?? row.id}{pit && pit.phase !== "track" && pit.phase !== "requested" && " · PIT"}</span>
              <span>{row.retired ? `RET · ${row.laps}L` : `${row.laps}L`}</span>
            </li>;
          })}
        </ol>
      </section>}
    </>
  );
}

function CircuitMonitor({ map, cars, team, pitRoute, pitCars, control, unified }: {
  map: readonly (readonly [number, number])[];
  cars: NonNullable<PaceView["cars"]>;
  team: ReturnType<typeof paceTeams>[number];
  pitRoute?: ReturnType<typeof pitMap>;
  pitCars?: PaceView["pit"];
  control?: PaceView["raceControl"];
  unified?: boolean;
}) {
  const [pitView, setPitView] = useState(false);
  const focus = pitView && pitRoute ? pitRoute.line : map;
  const x = focus.map(point => point[0]), y = focus.map(point => -point[1]);
  const margin = pitView ? 26 : 80;
  const width = Math.max(...x) - Math.min(...x) + margin * 2;
  const height = Math.max(...y) - Math.min(...y) + margin * 2;
  const bounds = [Math.min(...x) - margin, Math.min(...y) - margin, width, height].join(" ");
  const track = map.map(([a, b], i) => `${i ? "L" : "M"}${a} ${-b}`).join(" ") + " Z";
  return <section className={unified ? "min-w-0 rounded border border-[#38515b] bg-[#0d1920] p-3" : "rounded border border-slate-700 bg-slate-950 p-4"}>
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-lg font-semibold">Circuit monitor</h2>
      {pitRoute && <button className={button} type="button" aria-pressed={pitView} onClick={() => setPitView(!pitView)}>
        {pitView ? "Full circuit" : "Pit lane view"}
      </button>}
    </div>
    <svg role="img" aria-label={pitView ? "Pit lane close-up" : unified ? "Live physical vehicle positions" : "Live physical positions of all 22 cars"} viewBox={bounds}
      className={unified ? "mx-auto h-[300px] w-full sm:h-[420px] lg:h-[520px]" : "mx-auto h-80 w-full"}>
      <path d={track} fill="none" stroke="#334155" strokeWidth="14" />
      {control?.flags.map(flag => <path key={flag.id} fill="none" stroke={flag.double ? "#fb923c" : "#facc15"} strokeWidth="12"
        d={map.map(([a, b], i) => {
          const marked = (index: number) => {
            const station = index / map.length * control.lapMm;
            return flag.fromMm <= flag.toMm ? station >= flag.fromMm && station <= flag.toMm
              : station >= flag.fromMm || station <= flag.toMm;
          };
          return marked(i) ? `${i > 0 && marked(i - 1) ? "L" : "M"}${a} ${-b}` : "";
        }).join(" ")} />)}
      {pitRoute && <g aria-label="Synthetic pit lane">
        <polyline points={pitRoute.line.map(([a, b]) => `${a},${-b}`).join(" ")} fill="none" stroke="#67e8f9" strokeWidth="8" />
        {pitRoute.boxes.map(box => {
          const serviced = pitCars?.find(car => car.team === box.team && car.phase === "service");
          return <rect key={box.team} x={box.point[0] - 5} y={-box.point[1] - 5} width="10" height="10"
            fill={serviced ? "#fbbf24" : box.team === team.teamId ? "#bef264" : "#94a3b8"}>
            <title>{serviced ? (labels.get(serviced.id) ?? serviced.id) + " changing tyres" : box.team === team.teamId ? team.name + " pit box" : "Team pit box"}</title>
          </rect>;
        })}
      </g>}
      {cars.map(car => <circle key={car.id} cx={car.x / 1000} cy={-car.y / 1000} r={pitView ? 3.2 : unified ? 12 : 22}
        fill={colours.get(car.id) ?? "#94a3b8"} stroke={team.drivers.some(driver => driver.driverId === car.id) ? "#bef264" : "#0f172a"}
        strokeWidth={pitView ? 1.4 : 6}><title>{labels.get(car.id) ?? car.id}</title></circle>)}
      {control?.sc && <g aria-label="Safety Car marker">
        <circle cx={control.sc.x / 1000} cy={-control.sc.y / 1000} r={pitView ? 6 : 30} fill="#fbbf24" stroke="#422006" strokeWidth={pitView ? 2 : 6} />
        <text x={control.sc.x / 1000 + (pitView ? 10 : 35)} y={-control.sc.y / 1000} fill="#fbbf24" fontSize={pitView ? 15 : 36}>SC</text>
      </g>}
    </svg>
    {unified && <p className="text-xs text-slate-400">Markers show physical positions at an enlarged symbol scale. Cyan marks the synthetic pit lane.</p>}
  </section>;
}
