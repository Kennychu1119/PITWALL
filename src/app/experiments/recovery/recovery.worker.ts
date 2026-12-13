import { HEAT_TICK_SECONDS } from "@/simulation/dynamics/heat-motion";
import { advanceOfflineRecoveryHeat, createOfflineRecoveryHeat, restoreOfflineRecoveryHeat, saveOfflineRecoveryHeat,
  type OfflineRecoveryHeat } from "@/simulation/dynamics/offline-recovery-heat";
import { heatClassification } from "@/simulation/dynamics/physical-heat";
import { readPhysicalTrack } from "@/simulation/dynamics/physical-track";
import { recoveryDigest, restorePinnedRecoverySnapshot, restoreSignedRecoverySnapshot,
  signRecoverySnapshot } from "@/simulation/dynamics/recovery-snapshot";
import { stats, type LabReply, type LabRequest } from "./recovery-protocol";
import { recoveryStorage } from "./recovery-storage";

const tickMs = HEAT_TICK_SECONDS * 1000;
let run: OfflineRecoveryHeat | undefined, slot: string, timer: ReturnType<typeof setTimeout> | undefined;
let storage: ReturnType<typeof recoveryStorage> | undefined;
let sequence = 0, diagnostics = false, commandQueueDepth = 0;
const diagnosticEvents: Array<Record<string, string | number | null>> = [];
let playing: { start: number; startTick: number; rate: number; limit: number; backlog: number;
  ticks: number[]; tickReads: number[]; tickStarts: number[] } | undefined;
const send = (message: LabReply) => {
  const start = diagnostics ? performance.now() : 0;
  self.postMessage(message);
  if (diagnostics) diagnosticEvents.push({ type: "postMessage", reply: message.type,
    sequence: "view" in message ? message.view.sequence : null,
    tick: "view" in message ? message.view.tick : run?.core.heat.tick ?? null,
    workerAt: performance.now(), callMs: performance.now() - start,
    bytes: new TextEncoder().encode(JSON.stringify(message)).byteLength });
};

function view(state: OfflineRecoveryHeat) {
  const { heat } = state.core;
  const active = state.recovery.find(x => x?.phase === "waiting" || x?.phase === "executing");
  return { sequence: ++sequence, tick: heat.tick, laps: heat.setup.laps, phase: active?.phase ?? "inactive",
    finished: heat.drivers.every(d => d.finishUs !== null),
    rows: heatClassification(heat).map(row => ({ id: row.id, laps: row.laps })) };
}

function stop() {
  clearTimeout(timer);
  if (!playing || !run) return;
  const { start, startTick, rate, backlog, ticks, tickReads, tickStarts } = playing;
  playing = undefined;
  send({ type: "stopped", view: view(run), startTick, rate, elapsedMs: performance.now() - start, backlog,
    ticks: stats(ticks), rawTickMs: ticks, tickReads,
    ...(diagnostics ? { diagnosticEvents: diagnosticEvents.splice(0), tickStarts, commandQueueDepth } : {}) });
}

function handleError(error: unknown) {
  stop();
  send({ type: "error", message: error instanceof Error ? error.message : String(error) });
}

function advance() {
  if (!run || !playing) return;
  try {
    const { start, startTick, limit, rate, ticks, tickReads, tickStarts } = playing;
    const actualAt = performance.now();
    const deadline = start + (run.core.heat.tick - startTick + 1) * tickMs / rate;
    const target = Math.min(limit, startTick + Math.floor((actualAt - start) * rate / tickMs));
    const current = run.core.heat.tick;
    playing.backlog = Math.max(playing.backlog, target - current);
    const beforeCount = ticks.length;
    for (let i = 0; i < 4 && run.core.heat.tick < target; i++) {
      const now = performance.now();
      if (diagnostics && tickStarts.length < 100_000) tickStarts.push(now - start);
      const next = advanceOfflineRecoveryHeat(run);
      if (next === run) break;
      ticks.push(performance.now() - now);
      tickReads.push(performance.now() - start);
      run = next;
    }
    if (run.core.heat.tick >= limit || run.core.heat.drivers.every(driver => driver.finishUs !== null)) stop();
    else {
      if (diagnostics && diagnosticEvents.length < 150_000) diagnosticEvents.push({ type: "scheduler",
        tickBefore: current, tickAfter: run.core.heat.tick, targetTick: target,
        actualAt, deadline, schedulingDelayMs: Math.max(0, actualAt - deadline),
        batchTicks: ticks.length - beforeCount, queueDepth: commandQueueDepth });
      if (run.core.heat.tick > current) send({ type: "view", view: view(run) });
      const nextDeadline = start + (run.core.heat.tick - startTick + 1) * tickMs / rate;
      timer = setTimeout(advance, Math.max(0, nextDeadline - performance.now()));
    }
  } catch (error) {
    handleError(error);
  }
}

async function handle(command: LabRequest) {
  if (command.type === "init") {
    diagnostics = command.diagnostics === true;
    diagnosticEvents.length = 0;
    const begin = performance.now(), track = await readPhysicalTrack(command.geometry);
    const geometryMs = performance.now() - begin;
    let stages = {};
    if ("state" in command.boot) {
      const restored = await restorePinnedRecoverySnapshot(track, command.boot.state, command.boot.digest);
      run = restored.run;
      stages = restored.timings;
    } else run = createOfflineRecoveryHeat(track, command.boot.setup);
    slot = command.slot;
    send({ type: "ready", circuit: track.geometry.id, view: view(run),
      stages: { ...stages, geometryMs, workerTotalMs: performance.now() - begin } });
    return;
  }
  if (!run) throw new Error("Recovery experiment is still loading");
  switch (command.type) {
    case "play":
      if (playing || ![1, 2, 4].includes(command.rate) || !Number.isSafeInteger(command.limit) ||
        command.limit <= run.core.heat.tick) return;
      playing = { start: performance.now(), startTick: run.core.heat.tick, rate: command.rate,
        limit: command.limit, backlog: 0, ticks: [], tickReads: [], tickStarts: [] };
      advance();
      break;
    case "pause":
      stop();
      break;
    case "digest":
      send({ type: "digest", digest: await recoveryDigest(saveOfflineRecoveryHeat(run)) });
      break;
    case "checkpoint": {
      if (playing) throw new Error("Pause before using checkpoints");
      const begin = performance.now();
      storage ??= recoveryStorage().catch(error => { storage = undefined; throw error; });
      const local = await storage;
      let stages = {};
      if (command.action === "Save") {
        await local.write(slot, await signRecoverySnapshot(run, local.key));
      } else {
        const saved = await local.read(slot);
        let candidate: OfflineRecoveryHeat;
        if (saved) {
          const restored = await restoreSignedRecoverySnapshot(run.core.heat.road.track, saved, local.key);
          candidate = restored.run;
          stages = restored.timings;
        } else {
          if (!command.legacy) throw new Error("Save a checkpoint first");
          const t = performance.now();
          candidate = restoreOfflineRecoveryHeat(run.core.heat.road.track, command.legacy);
          stages = { legacyReplayMs: performance.now() - t };
        }
        if (JSON.stringify(candidate.core.heat.setup) !== JSON.stringify(run.core.heat.setup)) {
          throw new Error("Recovery snapshot belongs to a different heat");
        }
        run = candidate;
      }
      send({ type: "checkpoint", view: view(run), action: command.action,
        stages: { ...stages, workerTotalMs: performance.now() - begin } });
      break;
    }
  }
}

let commands = Promise.resolve();
self.addEventListener("message", (event: MessageEvent<LabRequest>) => {
  commandQueueDepth++;
  commands = commands.then(async () => {
    const command = event.data, receivedAt = performance.now();
    if (command.type === "clock-sync") {
      const workerSentAt = performance.now();
      send({ type: "clock-sync", commandId: command.commandId, mainSentAt: command.mainSentAt,
        workerReceivedAt: receivedAt, workerSentAt });
      return;
    }
    if (diagnostics && command.type !== "init") diagnosticEvents.push({ type: "command-received",
      commandId: command.commandId ?? null, command: command.type, workerAt: receivedAt,
      tick: run?.core.heat.tick ?? null, queueDepth: commandQueueDepth });
    await handle(command);
    if ("commandId" in command && command.commandId !== undefined) send({ type: "ack",
      commandId: command.commandId, command: command.type, tick: run?.core.heat.tick ?? -1,
      workerAt: performance.now(), effectiveTick: command.type === "play"
        ? playing?.startTick ?? run?.core.heat.tick ?? null : null });
  }).catch(handleError).finally(() => { commandQueueDepth = Math.max(0, commandQueueDepth - 1); });
});
