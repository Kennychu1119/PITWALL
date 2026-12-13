import { advanceContinuationHeat, CONTINUATION_HEAT_VERSION } from "./continuation-heat.ts";
import { activeExitLeases, advanceExitHeat, saveExitHeat, type ExitAudit, type ExitHeat, type ExitLease } from "./exit-heat.ts";
import { createLocalRecoveryHeat, forkLocalRecovery, localRejoin, type LocalRecoveryAudit, type LocalRecoveryHeat } from "./local-recovery-heat.ts";
import { compatible, edgeAt, poseAt, rollout, type HeatAudit, type HeatMetrics, type HeatPlan, type HeatSetup, type PhysicalHeat } from "./physical-heat.ts";
import type { PhysicalTrack } from "./physical-track.ts";
import type { RacecraftCost } from "./racecraft-heat.ts";

export const OFFLINE_RECOVERY_VERSION = "frenet-offline-recovery-1.0.0";
const REVIEW_TICKS = 4;
const STALL_TICKS = 3;
const MAX_STALL_SPEED = 100;
const MAX_PROGRESS_MM = 10;
const DISPLACED_MM = 1250;
const CENTER_MM = 700;

type Waiting = { readonly phase: "observing" | "eligible"; readonly since: number; readonly reviewed: number | null };
type Commitment = { readonly since: number; readonly lease: ExitLease; readonly assignedAt: number; readonly backup: HeatPlan };
type RecoveryState = Waiting | (Commitment & { readonly phase: "waiting" }) | (Commitment & { readonly phase: "executing" }) | null;
type RecoveryChange = "observing" | "eligible" | "searching" | "deferred" | "waiting" | "executing" | "completed" | "aborted";
export interface OfflineRecoveryAudit extends ExitAudit {
  transitions?: { tick: number; driver: string; change: RecoveryChange; reason: string }[];
  searches?: { tick: number; driver: string; since: number; candidates: number; sweeps: number; ms: number;
    lease: ExitLease | null }[];
}

export interface OfflineRecoveryHeat {
  readonly model: typeof OFFLINE_RECOVERY_VERSION;
  readonly core: ExitHeat;
  readonly recovery: readonly RecoveryState[];
  readonly origin?: LocalRecoveryHeat["origin"];
}

const verifiedOrigins = new WeakMap<PhysicalTrack, OfflineRecoveryHeat>();

function start({ core, origin }: LocalRecoveryHeat): OfflineRecoveryHeat {
  return { model: OFFLINE_RECOVERY_VERSION, core, recovery: core.heat.drivers.map(() => null), origin };
}

export function createOfflineRecoveryHeat(track: PhysicalTrack, setup: HeatSetup) {
  if (!["monza", "suzuka", "silverstone"].includes(track.geometry.id)) throw new Error("Unsupported recovery circuit");
  return start(createLocalRecoveryHeat(track, setup));
}

export function forkOfflineRecoveryHeat(track: PhysicalTrack, checkpoint: string, model: "D" | "F" | "G") {
  if (!["monza", "suzuka", "silverstone"].includes(track.geometry.id)) throw new Error("Unsupported recovery circuit");
  const prior = verifiedOrigins.get(track);
  if (prior?.origin?.model === model && prior.origin.checkpoint === checkpoint) return prior;
  const run = start(forkLocalRecovery(track, checkpoint, model));
  verifiedOrigins.set(track, run);
  return run;
}

function isStranded(heat: PhysicalHeat, slot: number, hasLease: boolean) {
  const { pose, plan, target, finishUs } = heat.drivers[slot];
  const { initial } = heat.setup.vehicles[slot];
  if (finishUs !== null || hasLease || target !== null || Math.abs(pose.dMm) <= DISPLACED_MM ||
    (initial.sMm < 0 && pose.sMm <= initial.sMm)) return false;
  if (pose.speedMmps >= MAX_STALL_SPEED || Math.abs(pose.slopePpm) > 1000) return false;
  // Require the retained maneuver itself to offer no meaningful immediate progress.
  for (let t = heat.tick + 1; t <= heat.tick + STALL_TICKS; t++) {
    const forecast = poseAt(plan, t);
    if (forecast.speedMmps >= MAX_STALL_SPEED || forecast.sMm - pose.sMm > MAX_PROGRESS_MM ||
      Math.abs(forecast.dMm - pose.dMm) > MAX_PROGRESS_MM) return false;
  }
  return true;
}

function samePose(a: ReturnType<typeof poseAt>, b: ReturnType<typeof poseAt>) {
  return a.sMm === b.sMm && a.dMm === b.dMm && a.speedMmps === b.speedMmps && a.slopePpm === b.slopePpm;
}

// A previously reserved merge must remain compatible at its handoff. The incumbent
// bank is checked again, and a backup is accepted only if it starts at the actual pose.
export function recheckOfflineWindow(heat: PhysicalHeat, slot: number, backup: HeatPlan, metrics?: HeatMetrics) {
  const { tick, road } = heat, { plan, pose } = heat.drivers[slot];
  const peers = heat.drivers.flatMap(({ plan }, i) => i === slot ? [] : [{ slot: i, plan }]);
  const clear = (candidate: HeatPlan) => samePose(pose, poseAt(candidate, tick)) &&
    peers.every(peer => compatible(road, candidate, peer.plan, tick, metrics));
  if (clear(plan)) return { valid: true as const, plan };
  if (clear(backup)) return { valid: false as const, plan: backup };
  const stop = rollout(road, heat.setup.vehicles[slot], pose, peers, tick, "abort", pose.dMm, metrics, 0);
  if (stop && clear(stop)) return { valid: false as const, plan: stop };
  throw new Error("Recovery handoff lost both its committed sweep and safe fallback");
}

export function advanceOfflineRecoveryHeat(run: OfflineRecoveryHeat, metrics?: HeatMetrics, observe?: HeatAudit,
  cost?: RacecraftCost, audit?: OfflineRecoveryAudit): OfflineRecoveryHeat {
  const { heat } = run.core, { tick } = heat;
  if (heat.drivers.every(d => d.finishUs !== null)) return run;
  const leases = activeExitLeases(run.core.leases, tick);
  const held = new Set(leases.flatMap(lease => lease.slots));
  let drivers = heat.drivers;
  const recovery = [...run.recovery];
  const record = (i: number, change: RecoveryChange, reason: string, at = tick) =>
    audit?.transitions?.push({ tick: at, driver: heat.setup.vehicles[i].id, change, reason });
  const requests: { slot: number; state: Waiting }[] = [];
  const install = (slot: number, plan: HeatPlan) => {
    drivers = drivers.map((driver, i) => i === slot ? { ...driver, plan } : driver);
  };
  for (const [i, state] of recovery.entries()) {
    if (state?.phase === "executing") continue;
    if (state?.phase === "waiting") {
      if (tick < state.lease.startsAt) continue;
      const checked = recheckOfflineWindow({ ...heat, drivers }, i, state.backup, metrics);
      if (!checked.valid) {
        install(i, checked.plan);
        const index = leases.indexOf(state.lease);
        if (index < 0) throw new Error("Recovery lease was lost before its recheck");
        leases.splice(index, 1);
        held.delete(i);
        recovery[i] = null;
        record(i, "aborted", "merge-window-invalidated");
      } else {
        recovery[i] = { ...state, phase: "executing" };
        record(i, "executing", "swept-window-validated");
      }
      continue;
    }
    if (!isStranded(heat, i, held.has(i))) {
      if (state) record(i, "aborted", "ordinary-motion-or-commitment");
      recovery[i] = null;
      continue;
    }
    if (!state) {
      recovery[i] = { phase: "observing", since: tick, reviewed: null };
      record(i, "observing", "off-line-retained-hold");
      continue;
    }
    if (state.phase === "observing" && tick - state.since + 1 < STALL_TICKS) continue;
    const queued = state.phase === "eligible" ? state : { ...state, phase: "eligible" as const };
    if (queued !== state) record(i, "eligible", "three-consecutive-stalled-observations");
    recovery[i] = queued;
    if (tick % REVIEW_TICKS === 0) requests.push({ slot: i, state: queued });
  }

  requests.sort((a, b) => (a.state.reviewed ?? -1) - (b.state.reviewed ?? -1) || a.state.since - b.state.since ||
    drivers[b.slot].pose.sMm - drivers[a.slot].pose.sMm ||
    (tick % 8 === 0 ? 1 : -1) * (drivers[b.slot].pose.dMm - drivers[a.slot].pose.dMm));
  const chosen = requests[0];
  if (chosen) {
    const { slot, state } = chosen;
    record(slot, "searching", "scheduled-bounded-review");
    const started = cost?.clock() ?? 0, details: LocalRecoveryAudit = {};
    // The archived search treats held peers as immutable. Giving it every
    // other slot enables its existing solo search and excludes peer revisions.
    const immutable = new Set(drivers.flatMap((_, i) => i === slot ? [] : [i]));
    const grant = localRejoin({ ...heat, drivers }, slot, immutable, metrics, details);
    const { proposed = 0, pairChecks = 0 } = details;
    audit?.searches?.push({ tick, driver: heat.setup.vehicles[slot].id, since: state.since, candidates: proposed,
      sweeps: pairChecks, ms: (cost?.clock() ?? 0) - started, lease: grant?.lease ?? null });
    if (grant) {
      const { lease } = grant;
      const phase = lease.startsAt === tick ? "executing" : "waiting";
      recovery[slot] = { phase, since: state.since, lease, assignedAt: tick, backup: drivers[slot].plan };
      install(slot, grant.plans.get(slot)!);
      leases.push(lease);
      record(slot, phase, "complete-exit-and-braking-tail");
    } else {
      recovery[slot] = { ...state, reviewed: tick };
      record(slot, "deferred", "no-compatible-solo-exit");
    }
  }

  const core = drivers === heat.drivers ? run.core : { ...run.core, heat: { ...heat, drivers }, leases };
  const next = run.origin?.model === "G"
    ? advanceContinuationHeat({ model: CONTINUATION_HEAT_VERSION, exit: core }, metrics, observe, cost, audit).exit
    : advanceExitHeat(core, metrics, observe, cost, audit);
  for (const [slot, state] of recovery.entries()) {
    if (state?.phase !== "waiting" && state?.phase !== "executing") continue;
    const expected = edgeAt(drivers[slot].plan, tick);
    const actual = next.heat.drivers[slot];
    if (!samePose(actual.pose, expected.end) || actual.accelerationMmps2 !== expected.aMmps2) {
      throw new Error("Recovery executor diverged from committed edge");
    }
    if (next.heat.tick !== state.lease.exitAt) continue;
    if (Math.abs(actual.pose.dMm) > CENTER_MM || actual.pose.speedMmps < 1000) throw new Error("Recovery exit was not reached");
    recovery[slot] = null;
    record(slot, "completed", "actual-edge-reached-center", next.heat.tick);
  }
  return { ...run, core: next, recovery };
}

export function saveOfflineRecoveryHeat(run: OfflineRecoveryHeat) {
  return JSON.stringify({ version: OFFLINE_RECOVERY_VERSION, origin: run.origin,
    exit: JSON.parse(saveExitHeat(run.core)), recovery: run.recovery });
}

export function restoreOfflineRecoveryHeat(track: PhysicalTrack, json: string) {
  if (json.length > 2_000_000) throw new Error("Recovery checkpoint size exceeded");
  const data = JSON.parse(json);
  const heat = data?.exit?.state?.heat;
  if (data?.version !== OFFLINE_RECOVERY_VERSION || heat?.geometryHash !== track.sha256 ||
    !Number.isSafeInteger(heat.tick) || heat.tick < 0 || heat.tick > 60_000) throw new Error("Incompatible recovery checkpoint");
  const origin = data.origin;
  if (origin && (!["D", "F", "G"].includes(origin.model) || typeof origin.checkpoint !== "string")) {
    throw new Error("Incompatible recovery origin");
  }
  let run = origin ? forkOfflineRecoveryHeat(track, origin.checkpoint, origin.model)
    : createOfflineRecoveryHeat(track, heat.setup);
  if (run.core.heat.tick > heat.tick) throw new Error("Recovery checkpoint precedes its origin");
  while (run.core.heat.tick < heat.tick) {
    const next = advanceOfflineRecoveryHeat(run);
    if (next === run) throw new Error("Recovery checkpoint extends past completion");
    run = next;
  }
  if (saveOfflineRecoveryHeat(run) !== JSON.stringify(data)) throw new Error("Recovery checkpoint mismatch");
  return run;
}
