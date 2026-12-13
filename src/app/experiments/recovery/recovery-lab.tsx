"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { f12026Brazil } from "@/data/rosters/f1-2026-brazil";
import { stats, type CheckpointAction, type LabBoot, type LabReply, type LabRequest, type LabView } from "./recovery-protocol";

const LEGACY_KEY = "pitwall.offline-recovery-experiment.v1";
const drivers = new Map<string, string>(f12026Brazil.drivers.map(driver => [driver.driverId, driver.abbreviation]));
const circuits: Record<string, string> = { monza: "Monza", suzuka: "Suzuka" };
const clock = () => performance.now();
type RecoveryDiagnostics = {
  received: Array<Record<string, number>>; commits: Array<Record<string, number>>;
  frames: Array<Record<string, number>>; rafCallbacks: Array<Record<string, number>>;
  visibility: Array<Record<string, string | number>>;
  commands: Array<Record<string, string | number>>; mutations: Array<Record<string, number>>;
  renderCount: number; superseded: number; runs: Array<Record<string, unknown>>;
};
type LabWindow = Window & { pitwallRecoveryTrace?: { frameMs: number[]; tickMs: number[]; tickReads: number[] };
  pitwallRecoveryDiagnostics?: RecoveryDiagnostics };

export function RecoveryLab({ geometry, boot, slot, diagnostics = false }: {
  geometry: string; boot: LabBoot; slot: string; diagnostics?: boolean;
}) {
  const worker = useRef<Worker | null>(null);
  const seek = useRef(0);
  const capture = useRef<{ frames: number[]; last?: number } | null>(null);
  const commandSequence = useRef(0);
  const diagnosticState = useRef<RecoveryDiagnostics>({ received: [], commits: [], frames: [],
    rafCallbacks: [], visibility: [], commands: [], mutations: [], renderCount: 0, superseded: 0, runs: [] });
  const [visible, setVisible] = useState<LabView | null>(null);
  const latestVisible = useRef<LabView | null>(null);
  const [rate, setRate] = useState(1);
  const [limit, setLimit] = useState(slot === "incident" ? 10481 : 30000);
  const [playing, setPlaying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState("Live");
  const [circuit, setCircuit] = useState("");
  const [message, setMessage] = useState("Loading the experimental heat");
  const [digest, setDigest] = useState("");
  const [measurements, setMeasurements] = useState("");
  const [restore, setRestore] = useState("");

  function send(command: LabRequest, inputAt = clock()) {
    if (!worker.current) return;
    if (command.type === "init") {
      worker.current.postMessage({ ...command, diagnostics } satisfies LabRequest);
      return;
    }
    const commandId = ++commandSequence.current;
    if (diagnostics) diagnosticState.current.commands.push({ commandId, inputAt, sentAt: clock(), command: command.type });
    worker.current.postMessage({ ...command, commandId } as LabRequest);
  }

  useEffect(() => {
    const begin = clock();
    const simulation = new Worker(new URL("./recovery.worker.ts", import.meta.url), { type: "module" });
    worker.current = simulation;
    let next: LabView | null = null, publish = 0, nextReceivedAt = 0, nextScheduledAt = 0;
    let visibility: (() => void) | undefined, observer: MutationObserver | undefined;
    function cancelView() {
      cancelAnimationFrame(publish);
      publish = 0;
      next = null;
    }
    simulation.onmessage = ({ data }: MessageEvent<LabReply>) => {
      const receivedAt = clock();
      if (diagnostics && "view" in data && diagnosticState.current.received.length < 120_000)
        diagnosticState.current.received.push({ sequence: data.view.sequence, tick: data.view.tick,
          receivedAt, payloadApproxBytes: new TextEncoder().encode(JSON.stringify(data.view)).byteLength,
          messageType: data.type === "view" ? 1 : 0 });
      switch (data.type) {
        case "view":
          if (publish && diagnostics) diagnosticState.current.superseded++;
          next = data.view;
          nextReceivedAt = receivedAt;
          if (!publish) {
            nextScheduledAt = clock();
            publish = requestAnimationFrame(() => {
            if (diagnostics && next && diagnosticState.current.frames.length < 120_000)
              diagnosticState.current.frames.push({ sequence: next.sequence, tick: next.tick,
                callbackAt: clock(), receivedAt: nextReceivedAt, scheduledAt: nextScheduledAt,
                receiveToCallbackMs: clock() - nextReceivedAt });
            if (diagnostics && next) performance.mark("pitwall-snapshot-raf", { detail: { sequence: next.sequence, tick: next.tick } });
            publish = 0;
            setVisible(next);
            });
          }
          break;
        case "ready":
          setVisible(data.view);
          setCircuit(circuits[data.circuit] ?? data.circuit);
          setMessage(`Heat ready in ${Math.round(clock() - begin)} ms`);
          setRestore(JSON.stringify({ action: "Initial", totalMs: clock() - begin, ...data.stages }));
          break;
        case "stopped": {
          cancelView();
          const frames = capture.current?.frames ?? [];
          capture.current = null;
          (window as LabWindow).pitwallRecoveryTrace = { frameMs: frames, tickMs: data.rawTickMs, tickReads: data.tickReads };
          if (diagnostics) diagnosticState.current.runs.push({ startTick: data.startTick, endTick: data.view.tick,
            rate: data.rate, elapsedMs: data.elapsedMs, backlog: data.backlog, tickCount: data.ticks.count,
            workerTickStarts: data.tickStarts, workerEvents: data.diagnosticEvents, commandQueueDepth: data.commandQueueDepth });
          setVisible(data.view);
          setPlaying(false);
          setMeasurements(JSON.stringify({ rate: data.rate, startTick: data.startTick, endTick: data.view.tick,
            elapsedMs: data.elapsedMs, backlog: data.backlog, frames: stats(frames), ticks: data.ticks,
            over16: frames.filter(t => t > 16.7).length, over33: frames.filter(t => t > 33.3).length,
            over50: frames.filter(t => t > 50).length }));
          break;
        }
        case "checkpoint":
          cancelView();
          setVisible(data.view);
          setBusy(false);
          if (data.action !== "Save") setMode(data.action === "Load" ? "Live" : data.action);
          setMessage(`${data.action} at tick ${data.view.tick}`);
          setRestore(JSON.stringify({ action: data.action, totalMs: clock() - seek.current, ...data.stages }));
          break;
        case "digest":
          setDigest(data.digest);
          break;
        case "ack": {
          const row = diagnosticState.current.commands.find(item => item.commandId === data.commandId);
          if (row) Object.assign(row, { acknowledgedAt: receivedAt, workerAt: data.workerAt,
            effectiveTick: data.effectiveTick ?? data.tick, acknowledgedCommand: data.command });
          break;
        }
        case "clock-sync": {
          const row = diagnosticState.current.commands.find(item => item.commandId === data.commandId);
          if (row) Object.assign(row, { acknowledgedAt: receivedAt,
            workerReceivedAt: data.workerReceivedAt, workerSentAt: data.workerSentAt,
            clockOffsetEstimate: ((data.workerReceivedAt - data.mainSentAt) + (data.workerSentAt - receivedAt)) / 2,
            clockUncertaintyMs: Math.max(0, (receivedAt - data.mainSentAt - (data.workerSentAt - data.workerReceivedAt)) / 2) });
          break;
        }
        case "error":
          setMessage(data.message);
          setBusy(false);
          setPlaying(false);
          break;
      }
    };
    simulation.onerror = event => {
      setBusy(false);
      setPlaying(false);
      setMessage(event.message || "The simulation worker could not start");
    };
    if (diagnostics) {
      const state = diagnosticState.current;
      state.visibility.push({ time: clock(), state: document.visibilityState });
      Object.defineProperty(window, "pitwallRecoveryDiagnostics", { value: state, configurable: true });
      visibility = () => state.visibility.push({ time: clock(), state: document.visibilityState });
      document.addEventListener("visibilitychange", visibility);
      observer = new MutationObserver(() => state.mutations.push({ time: clock(),
        sequence: Number(document.querySelector("output[aria-label='Simulation status']")?.getAttribute("data-sequence") ?? 0) }));
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    }
    simulation.postMessage({ type: "init", geometry, boot, slot, diagnostics } satisfies LabRequest);
    return () => {
      if (visibility) document.removeEventListener("visibilitychange", visibility);
      observer?.disconnect();
      cancelView();
      simulation.terminate();
      worker.current = null;
    };
  }, [geometry, boot, slot, diagnostics]);

  useLayoutEffect(() => {
    latestVisible.current = visible;
    diagnosticState.current.renderCount++;
    if (diagnostics && visible) {
      diagnosticState.current.commits.push({ sequence: visible.sequence, tick: visible.tick, commitAt: clock() });
      performance.mark("pitwall-snapshot-react-commit", { detail: { sequence: visible.sequence, tick: visible.tick } });
    }
  }, [visible, diagnostics]);

  useEffect(() => {
    if (!playing) return;
    let request = 0;
    function frame(now: number) {
      const sample = capture.current;
      if (!sample) return;
      if (sample.last !== undefined && sample.frames.length < 120_000) sample.frames.push(now - sample.last);
      if (diagnostics && diagnosticState.current.frames.length < 120_000)
        diagnosticState.current.rafCallbacks.push({ sequence: latestVisible.current?.sequence ?? 0,
          tick: latestVisible.current?.tick ?? 0, callbackAt: now });
      sample.last = now;
      request = requestAnimationFrame(frame);
    }
    request = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(request);
  }, [playing, diagnostics]);

  useEffect(() => {
    if (!playing || !diagnostics) return;
    const timer = setInterval(() => {
      const commandId = ++commandSequence.current, mainSentAt = clock();
      diagnosticState.current.commands.push({ commandId, inputAt: mainSentAt, sentAt: mainSentAt, command: "clock-sync" });
      worker.current?.postMessage({ type: "clock-sync", commandId, mainSentAt } satisfies LabRequest);
    }, 250);
    return () => clearInterval(timer);
  }, [playing, diagnostics]);

  function playback(inputAt = clock()) {
    if (playing) { send({ type: "pause" }, inputAt); return; }
    setDigest("");
    setMeasurements("");
    capture.current = { frames: [] };
    setPlaying(true);
    send({ type: "play", rate, limit }, inputAt);
  }

  function checkpoint(action: CheckpointAction, requestedAt: number) {
    let legacy = null;
    if (slot === "incident" && action !== "Save") {
      try { legacy = localStorage.getItem(LEGACY_KEY); } catch { /* The new slot may still be available. */ }
    }
    setBusy(true);
    setMeasurements("");
    setDigest("");
    setRestore("");
    seek.current = requestedAt;
    send({ type: "checkpoint", action, legacy }, requestedAt);
  }

  return (
    <main className="mx-auto max-w-4xl px-4 py-8">
      <h1 className="text-2xl font-semibold">PITWALL Recovery Experiment</h1>
      <p className="mt-2">{circuit} · 22 cars · {mode}</p>
      <p role="status" className="mt-2">{message}</p>
      <div className="mt-6 flex flex-wrap items-end gap-3">
        <label className="grid gap-1">Playback rate
          <select value={rate} disabled={playing || busy} onChange={e => setRate(Number(e.target.value))}>
            {[1, 2, 4].map(speed => <option key={speed} value={speed}>{speed}×</option>)}
          </select>
        </label>
        <label className="grid gap-1">Stop at tick
          <input className="w-28" type="number" value={limit} disabled={playing || busy} onChange={e => setLimit(Number(e.target.value))} />
        </label>
        <button type="button" className="border px-3 py-1" disabled={!visible || busy || (!playing && (limit <= visible.tick || visible.finished))}
          onClick={event => playback(event.timeStamp)}>{playing ? "Pause" : "Play"}</button>
        {(["Save", "Load", "Replay", "Branch"] as const).map(action => (
          <button type="button" className="border px-3 py-1" key={action} disabled={!visible || busy || playing || (mode === "Replay" && action === "Save")}
            onClick={event => checkpoint(action, event.timeStamp)}>{action}</button>
        ))}
        <button type="button" className="border px-3 py-1" disabled={!visible || busy || playing}
          onClick={() => send({ type: "digest" })}>Verify snapshot</button>
      </div>
      <output className="mt-5 block" aria-label="Simulation status" data-sequence={visible?.sequence}
        data-tick={visible?.tick} data-phase={visible?.phase} data-mode={mode}>
        {visible ? `Tick ${visible.tick} · Recovery ${visible.phase}` : "Loading"}
      </output>
      <output className="block break-all" aria-label="Checkpoint hash">{digest}</output>
      <output hidden aria-label="Playback measurements">{measurements}</output>
      <output hidden aria-label="Restore measurements">{restore}</output>
      {visible && (
        <ol className="mt-5 grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-3" aria-label="Timing tower">
          {visible.rows.map((row, index) => (
            <li key={row.id} className="flex justify-between gap-2 border-b pb-1">
              <span>{index + 1} · {drivers.get(row.id) ?? row.id}</span><span>Lap {row.laps}</span>
            </li>
          ))}
        </ol>
      )}
    </main>
  );
}
