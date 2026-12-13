import { HEAT_TICK_SECONDS } from "@/simulation/dynamics/heat-motion";
import { heatTickLimit } from "@/simulation/dynamics/heat-distance";
import { f12026Brazil } from "@/data/rosters/f1-2026-brazil";
import { advancePaceHeat, createPaceHeat, paceTelemetry, replayPaceInputs, savePaceHeat, submitPace,
  type PaceHeat } from "@/simulation/dynamics/pace-heat";
import { loadPaceSnapshot, PACE_SNAPSHOT_FORMAT, signPaceSnapshot, type SignedPaceSnapshot } from "@/simulation/dynamics/pace-snapshot";
import { advanceTyreHeat, createTyreHeat, replayTyreInputs, saveTyreHeat, submitTyrePace, tyreTelemetry,
  type TyreHeat, type TyrePerformance } from "@/simulation/dynamics/tyre-heat";
import { loadTyreSnapshot, signTyreSnapshot, TYRE_SNAPSHOT_FORMAT, type SignedTyreSnapshot } from "@/simulation/dynamics/tyre-snapshot";
import { heatClassification } from "@/simulation/dynamics/physical-heat";
import { heatGeometryAt } from "@/simulation/dynamics/heat-motion";
import { advanceHybridHeat, createHybridHeat, HYBRID_SNAPSHOT_FORMAT, hybridTelemetry, loadHybridSnapshot, replayHybridInputs,
  saveHybridHeat, signHybridSnapshot, submitEnergy, type HybridHeat, type HybridReplay, type SignedHybridSnapshot } from "@/simulation/dynamics/hybrid-heat";
import { readPhysicalTrack } from "@/simulation/dynamics/physical-track";
import { advanceHybridRecoveryHeat, createHybridRecoveryHeat, type HybridRecoveryHeat } from "@/simulation/dynamics/hybrid-recovery-heat";
import { HYBRID_RECOVERY_SNAPSHOT_FORMAT, loadHybridRecoverySnapshot, saveHybridRecoveryHeat, signHybridRecoverySnapshot,
  type SignedHybridRecoverySnapshot } from "@/simulation/dynamics/hybrid-recovery-snapshot";
import { recoveryDigest } from "@/simulation/dynamics/recovery-snapshot";
import { advancePhysicalPitHeat, createPhysicalPitHeat, physicalPitTelemetry, replayPhysicalPitInputs, submitPhysicalPit,
  type PhysicalPitHeat, type PitPerformance } from "@/simulation/dynamics/physical-pit-heat";
import { loadPhysicalPitSnapshot, PHYSICAL_PIT_SNAPSHOT_FORMAT, savePhysicalPitHeat, signPhysicalPitSnapshot,
  type SignedPhysicalPitSnapshot } from "@/simulation/dynamics/physical-pit-snapshot";
import { stats } from "../recovery/recovery-protocol";
import { experimentalStorage } from "../recovery/recovery-storage";
import type { PaceReply, PaceRequest, PaceView, PlaybackMode } from "./pace-protocol";
import { createUnifiedTiming } from "./unified-timing";
import { FINAL_ENGINE_VERSION } from "@/simulation/dynamics/final-engine";
import { advanceDynamicRaceHeat, createDynamicRaceHeat, dynamicClassification, dynamicTelemetry,
  type DynamicRaceHeat, type EventPerformance } from "@/simulation/dynamics/dynamic-race-heat";
import { DYNAMIC_RACE_SNAPSHOT_FORMAT, loadDynamicRaceSnapshot, saveDynamicRaceHeat, signDynamicRaceSnapshot,
  type SignedDynamicRaceSnapshot } from "@/simulation/dynamics/dynamic-race-snapshot";

const tickMs = HEAT_TICK_SECONDS * 1000;
type Heat = PaceHeat | TyreHeat | HybridHeat | HybridRecoveryHeat | PhysicalPitHeat | DynamicRaceHeat;
const isDynamicRace = (state: Heat): state is DynamicRaceHeat => "dynamicRace" in state;
type Snapshot = SignedPaceSnapshot | SignedTyreSnapshot | SignedHybridSnapshot | SignedHybridRecoverySnapshot | SignedPhysicalPitSnapshot
  | (SignedDynamicRaceSnapshot & { roster?: { id: string; version: string } });
let initial: Heat, run: Heat, slot: string;
let timing: ReturnType<typeof createUnifiedTiming> | undefined;
let mode: PlaybackMode = "Live";
type ArchiveReplay = HybridReplay & { exact: string; pitJournal?: PhysicalPitHeat["pitJournal"] };
let replay: ArchiveReplay | undefined;
let store: ReturnType<typeof experimentalStorage<Snapshot>> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let playing: { start: number; startTick: number; rate: number; limit: number; backlog: number; costs: number[];
  resource?: TyrePerformance; pit?: PitPerformance; events?: EventPerformance } | undefined;
const send = (message: PaceReply) => self.postMessage(message);
const paceOf = (state: Heat) => "pace" in state ? state.pace : state;
const save = (state: Heat) => "dynamicRace" in state ? saveDynamicRaceHeat(state) : "physicalPit" in state ? savePhysicalPitHeat(state)
  : "hybridRecovery" in state ? saveHybridRecoveryHeat(state)
  : "hybrid" in state ? saveHybridHeat(state) : "pace" in state ? saveTyreHeat(state) : savePaceHeat(state);
const replayInputs = (state: Heat, source: ArchiveReplay) => "physicalPit" in state
  ? replayPhysicalPitInputs(replayHybridInputs(state, source), source.pitJournal ?? [])
  : "hybrid" in state ? replayHybridInputs(state, source)
  : "pace" in state ? replayTyreInputs(state, source) : replayPaceInputs(state, source);

function view(): PaceView {
  const { heat } = paceOf(run).core;
  const finished = heat.drivers.every(driver => driver.finishUs !== null);
  const dynamicRows = "dynamicRace" in run ? dynamicClassification(run) : undefined;
  return { tick: heat.tick, finished, sentAt: performance.timeOrigin + performance.now(),
    mode, replayEnd: replay?.endTick ?? null,
    drivers: "hybrid" in run ? hybridTelemetry(run) : "pace" in run ? tyreTelemetry(run) : paceTelemetry(run),
    rows: dynamicRows ?? heatClassification(heat),
    ...("dynamicRace" in run && { raceControl: dynamicTelemetry(run),
      ...(timing && dynamicRows && { unified: timing.view(run, dynamicRows, finished) }) }),
    ...("physicalPit" in run && { pit: physicalPitTelemetry(run) }),
    ...("hybridRecovery" in run && { recovery: run.recovery.flatMap((state, slot) => state
      ? [{ id: heat.setup.vehicles[slot].id, phase: state.phase }] : []) }),
    ...("hybrid" in run && { cars: heat.drivers.flatMap((driver, slot) => {
      if ("dynamicRace" in run && run.condition[slot] === "retired") return [];
      const pose = heatGeometryAt(heat.road, driver.pose);
      return [{ id: heat.setup.vehicles[slot].id, x: pose.xMm, y: pose.yMm, ...(timing && { headingRad: pose.headingRad }) }];
    }) }),
  };
}

function stop() {
  clearTimeout(timer);
  if (!playing) return;
  const { start, startTick, rate, backlog, costs, resource, pit, events } = playing;
  playing = undefined;
  const snapshot = view(), endTick = snapshot.tick;
  send({ type: "stopped", view: snapshot, measurement: { rate, startTick, endTick, backlog,
    elapsedMs: performance.now() - start, ticks: stats(costs),
    ...(pit && { pit: { overheadMs: pit.overheadMs, routeMs: pit.routeMs, collisionMs: pit.collisionMs,
      arbitrationMs: pit.arbitrationMs, candidates: pit.candidates } }),
    ...(events && { events: { authorityMs: events.authorityMs, safetyCarMs: events.safetyCarMs, aiMs: events.aiMs } }),
    ...(resource && { resource: { ms: resource.resourceMs, cars: resource.carsUpdated,
      viewBytes: new TextEncoder().encode(JSON.stringify(snapshot)).length } }) } });
}

function advance() {
  if (!playing) return;
  try {
    const { start, startTick, rate, limit, costs } = playing;
    const target = Math.min(limit, startTick + Math.floor((performance.now() - start) * rate / tickMs));
    const current = paceOf(run).core.heat.tick;
    playing.backlog = Math.max(playing.backlog, target - current);
    for (let i = 0; i < 4 && paceOf(run).core.heat.tick < target; i++) {
      const begin = performance.now();
      const next = "dynamicRace" in run ? advanceDynamicRaceHeat(run, playing.resource, playing.pit, playing.events)
        : "physicalPit" in run ? advancePhysicalPitHeat(run, playing.resource, playing.pit)
        : "hybridRecovery" in run ? advanceHybridRecoveryHeat(run, undefined, undefined, playing.resource)
        : "hybrid" in run ? advanceHybridHeat(run, undefined, undefined, playing.resource)
        : "pace" in run ? advanceTyreHeat(run, undefined, undefined, playing.resource) : advancePaceHeat(run);
      if (next === run) break;
      run = replay ? replayInputs(next, replay) : next;
      if (timing && isDynamicRace(run)) timing.observe(run);
      costs.push(performance.now() - begin);
    }
    const { tick, drivers } = paceOf(run).core.heat;
    if (replay && tick === replay.endTick && save(run) !== replay.exact) throw new Error("Pace replay mismatch");
    if (tick >= limit || drivers.every(driver => driver.finishUs !== null)) stop();
    else {
      if (tick > current) send({ type: "view", view: view() });
      timer = setTimeout(advance, Math.max(0, start + (tick - startTick + 1) * tickMs / rate - performance.now()));
    }
  } catch (error) {
    stop();
    send({ type: "error", message: error instanceof Error ? error.message : String(error) });
  }
}

async function handle(request: PaceRequest) {
  if (request.type === "init") {
    if (run) throw new Error("Pace heat already initialized");
    const track = await readPhysicalTrack(request.geometry);
    run = initial = request.events ? createDynamicRaceHeat(track, request.setup, request.teamId, request.events.fixture, request.tyres, request.events.seed, request.events.version)
      : request.physicalPit ? createPhysicalPitHeat(track, request.setup, request.teamId, request.tyres)
      : request.hybridRecovery ? createHybridRecoveryHeat(track, request.setup, request.teamId, request.tyres)
      : request.hybrid ? createHybridHeat(track, request.setup, request.teamId, request.tyres)
      : request.tyres ? createTyreHeat(track, request.setup, request.teamId, request.tyres)
      : createPaceHeat(track, request.setup, request.teamId);
    slot = request.slot;
    if (request.unified && isDynamicRace(run)) {
      timing = createUnifiedTiming();
      timing.observe(run);
    }
    send({ type: "ready", view: view() });
    return;
  }
  if (!run) throw new Error("Pace experiment is loading");
  if (request.type === "pit") {
    if (replay || !("physicalPit" in run)) throw new Error("Pit commands require a live physical pit heat or branch");
    run = submitPhysicalPit(run, request.driverId, request.compound);
    send({ type: "view", view: view() });
    return;
  }
  if (request.type === "energy") {
    if (replay || !("hybrid" in run)) throw new Error("Energy controls require a live hybrid heat or branch");
    run = submitEnergy(run, request.driverId, request.mode);
    send({ type: "view", view: view() });
    return;
  }
  if (request.type === "pace") {
    if (replay) throw new Error("Branch from the replay to control a driver");
    const begin = performance.now();
    run = "hybrid" in run ? { ...run, ...submitTyrePace(run, request.driverId, request.pace) }
      : "pace" in run ? submitTyrePace(run, request.driverId, request.pace) : submitPace(run, request.driverId, request.pace);
    send({ type: "receipt", requestId: request.requestId, entry: paceOf(run).journal.at(-1)!,
      processingMs: performance.now() - begin });
    send({ type: "view", view: view() });
    return;
  }
  if (request.type === "pause") {
    stop();
    return;
  }
  if (request.type === "play") {
    const startTick = paceOf(run).core.heat.tick;
    const limit = Math.min(request.limit, replay?.endTick ?? heatTickLimit(paceOf(run).core.heat.setup));
    if (playing || ![1, 2, 4].includes(request.rate) || !Number.isSafeInteger(limit) || limit <= startTick)
      throw new Error("Invalid playback request");
    playing = { start: performance.now(), startTick, rate: request.rate, limit, backlog: 0, costs: [],
      ...("dynamicRace" in run && { events: { clock: () => performance.now(), authorityMs: 0, safetyCarMs: 0, aiMs: 0 } }),
      ...("physicalPit" in run && { pit: { clock: () => performance.now(), overheadMs: 0, routeMs: 0,
        collisionMs: 0, arbitrationMs: 0, candidates: 0 } }),
      ...("pace" in run && { resource: { clock: () => performance.now(), resourceMs: 0, carsUpdated: 0 } }) };
    advance();
    return;
  }
  const begin = performance.now();
  const { action } = request, captured = run;
  let digest: string | undefined;
  if (action === "Verify") {
    digest = await recoveryDigest(save(captured));
  } else if (action === "Restart race") {
    if (playing || !timing) throw new Error("Pause before restarting the race");
    run = initial;
    replay = undefined;
    mode = "Live";
    timing.clear();
    if ("dynamicRace" in run) timing.observe(run);
  } else if (action === "Branch") {
    if (playing || !replay) throw new Error("Pause a replay before branching");
    replay = undefined;
    mode = "Branch";
  } else {
    if (action !== "Save" && playing) throw new Error("Pause before opening a checkpoint");
    if (action === "Save" && replay) throw new Error("Branch before saving a replay");
    store ??= experimentalStorage<Snapshot>("dynamicRace" in initial ? "pitwall-dynamic-race-experiment" : "physicalPit" in initial ? "pitwall-physical-pit-experiment"
      : "hybridRecovery" in initial ? "pitwall-hybrid-recovery-experiment"
      : "hybrid" in initial ? "pitwall-hybrid-experiment"
      : "pace" in initial ? "pitwall-tyre-experiment" : "pitwall-pace-experiment").catch(error => {
      store = undefined;
      throw error;
    });
    const storage = await store;
    if (action === "Save") {
      const snapshot = "dynamicRace" in captured ? await signDynamicRaceSnapshot(captured, storage.key)
        : "physicalPit" in captured ? await signPhysicalPitSnapshot(captured, storage.key)
        : "hybridRecovery" in captured ? await signHybridRecoverySnapshot(captured, storage.key)
        : "hybrid" in captured ? await signHybridSnapshot(captured, storage.key)
        : "pace" in captured ? await signTyreSnapshot(captured, storage.key) : await signPaceSnapshot(captured, storage.key);
      const record = timing && snapshot.format === DYNAMIC_RACE_SNAPSHOT_FORMAT
        ? { ...snapshot, roster: { id: f12026Brazil.id, version: f12026Brazil.version } } : snapshot;
      await storage.write(slot + (mode === "Branch" ? ":branch" : ""), record);
    } else {
      const snapshot = await storage.read(slot + (action === "Load branch" || action === "Replay branch" ? ":branch" : ""));
      if (!snapshot) {
        if ("dynamicRace" in initial && initial.dynamicRace === FINAL_ENGINE_VERSION)
          throw new Error("No PITWALL 1.0 checkpoint for this setup. For an older save, select its original race model and setup in the Garage.");
        throw new Error("Save a checkpoint first");
      }
      let saved: Heat;
      if ("dynamicRace" in initial) {
        if (snapshot.format !== DYNAMIC_RACE_SNAPSHOT_FORMAT) throw new Error("Checkpoint belongs to a different model");
        if (timing && snapshot.roster && (snapshot.roster.id !== f12026Brazil.id || snapshot.roster.version !== f12026Brazil.version))
          throw new Error("Checkpoint belongs to a different roster version");
        saved = await loadDynamicRaceSnapshot(initial, snapshot, storage.key);
      } else if ("physicalPit" in initial) {
        if (snapshot.format !== PHYSICAL_PIT_SNAPSHOT_FORMAT) throw new Error("Checkpoint belongs to a different model");
        saved = await loadPhysicalPitSnapshot(initial, snapshot, storage.key);
      } else if ("hybridRecovery" in initial) {
        if (snapshot.format !== HYBRID_RECOVERY_SNAPSHOT_FORMAT) throw new Error("Checkpoint belongs to a different model");
        saved = await loadHybridRecoverySnapshot(initial, snapshot, storage.key);
      } else if ("hybrid" in initial && snapshot.format === HYBRID_SNAPSHOT_FORMAT) saved = await loadHybridSnapshot(initial, snapshot, storage.key);
      else if (!("hybrid" in initial) && "pace" in initial && snapshot.format === TYRE_SNAPSHOT_FORMAT) saved = await loadTyreSnapshot(initial, snapshot, storage.key);
      else if (!("pace" in initial) && snapshot.format === PACE_SNAPSHOT_FORMAT) saved = await loadPaceSnapshot(initial, snapshot, storage.key);
      else throw new Error("Checkpoint belongs to a different model");
      if (action === "Replay" || action === "Replay branch") {
        replay = { endTick: paceOf(saved).core.heat.tick, journal: paceOf(saved).journal, exact: snapshot.raw,
          ...("hybrid" in saved && { energyJournal: saved.energyJournal }),
          ...("physicalPit" in saved && { pitJournal: saved.pitJournal }) };
        run = replayInputs(initial, replay);
        mode = "Replay";
      } else {
        run = saved;
        replay = undefined;
        mode = action === "Load branch" ? "Branch" : "Live";
      }
      if (timing && "dynamicRace" in run) {
        timing.clear();
        timing.observe(run);
      }
    }
  }
  send({ type: "archive", action, tick: paceOf(action === "Save" || action === "Verify" ? captured : run).core.heat.tick,
    digest, elapsedMs: performance.now() - begin,
    ...(action === "Save" || action === "Verify" ? {} : { view: view() }) });
}

let commands = Promise.resolve();
self.addEventListener("message", (event: MessageEvent<PaceRequest>) => {
  const request = event.data;
  commands = commands.then(() => handle(request)).catch(error => {
    send({ type: "error", message: error instanceof Error ? error.message : String(error),
      requestId: request.type === "pace" ? request.requestId : undefined,
      archive: request.type === "archive" ? request.action : undefined });
  });
});
