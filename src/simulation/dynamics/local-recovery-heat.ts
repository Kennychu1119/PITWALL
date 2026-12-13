import { advanceContinuationHeat, CONTINUATION_HEAT_VERSION, restoreContinuationHeat, type ContinuationHeat }
  from "./continuation-heat.ts";
import { activeExitLeases, advanceExitHeat, createExitHeat, needsExit, restoreExitHeat, saveExitHeat, type ExitAudit,
  type ExitHeat, type ExitLease } from "./exit-heat.ts";
import { compatible, edgeAt, poseAt, rollout, type HeatAudit, type HeatMetrics, type HeatPlan, type HeatSetup,
  type Neighbor, type PhysicalHeat } from "./physical-heat.ts";
import { HEAT_LENGTH_M, heatOffsetLimit } from "./heat-motion.ts";
import { signedTrackGap, type PhysicalTrack } from "./physical-track.ts";
import { restoreRacecraftHeat, type RacecraftCost } from "./racecraft-heat.ts";

export const LOCAL_RECOVERY_VERSION = "frenet-local-recovery-1.0.0";
const MAX_SPANS = 95;
const RECOVERY_DRIVE_TICKS = 44;
const MAX_START_DELAY = 24;
const REVIEW_TICKS = 4;

export interface LocalRecoveryAudit extends ExitAudit {
  proposed?: number;
  pairChecks?: number;
  unavailable?: number;
  localMs?: number;
  grants?: (ExitLease & { requestedAt: number; assignedAt: number })[];
}

interface LocalGrant {
  readonly lease: ExitLease;
  readonly plans: ReadonlyMap<number, HeatPlan>;
}

function note(audit: LocalRecoveryAudit | undefined, field: "proposed" | "pairChecks" | "unavailable") {
  if (audit) audit[field] = (audit[field] ?? 0) + 1;
}

/** Verify a complete continuation. Delayed/staged edges reserve real body
 * sweeps, as do the center run and the terminal braking contingency. */
export function localRejoin(heat: PhysicalHeat, owner: number, held: ReadonlySet<number>,
  metrics?: HeatMetrics, audit?: LocalRecoveryAudit): LocalGrant | null {
  const { tick, road, drivers, setup: { vehicles } } = heat;
  if (held.has(owner)) return null;
  const { pose, plan: retained } = drivers[owner];
  const peers = drivers.flatMap(({ plan }, slot): Neighbor[] => slot === owner ? [] : [{ slot, plan }]);
  const requiresMerge = (slot: number, plan: HeatPlan) =>
    needsExit(road, plan, vehicles[slot].energy?.earlyExitReservation, vehicles[slot].energy?.competitiveRacecraft);
  const sweep = (a: HeatPlan, b: HeatPlan) => {
    note(audit, "pairChecks");
    return compatible(road, a, b, tick, metrics);
  };
  if (vehicles[owner].energy?.stalledRejoin) {
    // A stationary car alongside a stationary rival cannot turn across it.
    // Reserve one full car of straight travel, merge, and a braking tail
    // as a single motion. Every peer keeps its current reservation.
    const clearanceStation = pose.sMm + (HEAT_LENGTH_M + 2) * 1000;
    const escape = rollout(road, vehicles[owner], pose, peers, tick, "close", 0,
      metrics, RECOVERY_DRIVE_TICKS, true, undefined, true, 12, clearanceStation);
    const at = escape?.spans.findIndex(edge => edge.end.sMm >= clearanceStation &&
      Math.abs(edge.end.dMm) <= 700 && edge.end.speedMmps >= 1000) ?? -1;
    if (escape && at >= 0 && !requiresMerge(owner, escape) && peers.every(peer => sweep(escape, peer.plan))) {
      return { lease: { owner, slots: [owner], startsAt: tick, exitAt: tick + at + 1 }, plans: new Map([[owner, escape]]) };
    }
    if (vehicles[owner].energy?.deadlockRecovery) {
      const centerline = Math.abs(pose.dMm) <= 700;
      let stationaryAheadMm = 0;
      let rivalSideSum = 0;
      for (const other of peers) {
        const peerPose = drivers[other.slot].pose;
        if (peerPose.speedMmps >= 100) continue;
        const gap = signedTrackGap(road.track, pose.sMm, peerPose.sMm);
        if (gap >= -8000 && gap < 35_000) {
          rivalSideSum += peerPose.dMm - pose.dMm;
          if (gap > stationaryAheadMm && Math.abs(peerPose.dMm - pose.dMm) < 2300) stationaryAheadMm = gap;
        }
      }
      const clearDistMm = Math.max((HEAT_LENGTH_M + 2) * 1000, stationaryAheadMm + (HEAT_LENGTH_M + 2.5) * 1000);
      const escapeStation = pose.sMm + clearDistMm;
      const limitMm = Math.max(700, Math.round((heatOffsetLimit(road, escapeStation) - 0.12) * 1000));
      const away = rivalSideSum > 0 ? -1 : rivalSideSum < 0 ? 1 : pose.dMm >= 0 ? 1 : -1;
      const rawTargets = centerline
        ? [away * 2500, -away * 2500, away * 2800, -away * 2800]
        : [pose.dMm + away * 450, pose.dMm + away * 900, away * limitMm, pose.dMm - away * 450, -away * limitMm];
      const targets = [...new Set(rawTargets.map(v => Math.round(Math.max(-limitMm, Math.min(limitMm, v)))))];
      for (const cap of [12, 8]) {
        for (const offset of targets) {
          const lateral = rollout(road, vehicles[owner], pose, peers, tick, "close", 0,
            metrics, RECOVERY_DRIVE_TICKS, true, undefined, true, cap, escapeStation, offset);
          const idx = lateral?.spans.findIndex(edge => edge.end.sMm >= escapeStation &&
            Math.abs(edge.end.dMm) <= 700 && edge.end.speedMmps >= 1000) ?? -1;
          if (lateral && idx >= 0 && !requiresMerge(owner, lateral) && peers.every(peer => sweep(lateral, peer.plan))) {
            return { lease: { owner, slots: [owner], startsAt: tick, exitAt: tick + idx + 1 }, plans: new Map([[owner, lateral]]) };
          }
        }
      }
    }
  }
  // The normal F crawl is a *prefix* here. Its terminal stop never earns admission.
  const creep = rollout(road, vehicles[owner], pose, peers, tick, "yield", pose.dMm, metrics, 8);
  const singleConflicts: { path: HeatPlan; exitAt: number; startsAt: number; peer: number }[] = [];
  for (let delay = 0; delay <= MAX_START_DELAY; delay += REVIEW_TICKS) {
    const prefixes = delay > 0 && creep ? [retained, creep] : [retained];
    for (const prefix of prefixes) {
      const startsAt = tick + delay;
      const stage = poseAt(prefix, startsAt);
      note(audit, "proposed");
      const continuation = rollout(road, vehicles[owner], stage, peers, startsAt, "close", 0,
        metrics, RECOVERY_DRIVE_TICKS, true, undefined, true);
      if (!continuation || delay + continuation.spans.length > MAX_SPANS) continue;
      const index = continuation.spans.findIndex(s => Math.abs(s.end.dMm) <= 700 &&
        s.end.sMm >= pose.sMm + 6500 && s.end.speedMmps >= 1000);
      if (index < 0 || requiresMerge(owner, continuation)) continue;
      const path = delay === 0 ? continuation : { ...continuation, tick, initial: pose,
        spans: [...Array.from({ length: delay }, (_, i) => edgeAt(prefix, tick + i)), ...continuation.spans],
        maxHalfS: Math.max(prefix.maxHalfS, continuation.maxHalfS) };
      const exitAt = startsAt + index + 1;
      const blockers = peers.filter(peer => !sweep(path, peer.plan));
      if (blockers.length === 0) return { lease: { owner, slots: [owner], startsAt, exitAt }, plans: new Map([[owner, path]]) };
      if (blockers.length === 1 && !held.has(blockers[0].slot)) {
        singleConflicts.push({ path, startsAt, exitAt, peer: blockers[0].slot });
      }
    }
  }
  // A verified future sweep, not today's longitudinal distance, selects the
  // one eligible peer. Reforecast its ordinary following against the new
  // bank. No other lease, car or fallback is relaxed.
  for (const { peer, path, startsAt, exitAt } of singleConflicts) {
    const current = drivers[peer];
    if (current.finishUs !== null || current.target !== null || Math.abs(current.pose.dMm) > 700) continue;
    const bank = peers.filter(n => n.slot !== peer).concat({ slot: owner, plan: path });
    const response = rollout(road, vehicles[peer], current.pose, bank, tick, "follow", 0, metrics, RECOVERY_DRIVE_TICKS);
    if (!response || requiresMerge(peer, response) ||
      poseAt(response, tick + 26).sMm + HEAT_LENGTH_M * 1000 < poseAt(current.plan, tick + 26).sMm ||
      !bank.every(n => sweep(response, n.plan))) continue;
    return { lease: { owner, slots: [owner, peer], startsAt, exitAt }, plans: new Map([[owner, path], [peer, response]]) };
  }
  note(audit, "unavailable");
  return null;
}

export interface LocalRecoveryHeat {
  readonly model: typeof LOCAL_RECOVERY_VERSION;
  readonly core: ExitHeat;
  readonly waitingSince: readonly (number | null)[];
  readonly lastReviewed: readonly (number | null)[];
  readonly origin?: { readonly model: "D" | "F" | "G"; readonly checkpoint: string };
}

function start(core: ExitHeat, origin?: LocalRecoveryHeat["origin"]): LocalRecoveryHeat {
  return { model: LOCAL_RECOVERY_VERSION, core, waitingSince: core.heat.drivers.map(() => null),
    lastReviewed: core.heat.drivers.map(() => null), origin };
}

export function createLocalRecoveryHeat(track: PhysicalTrack, setup: HeatSetup) {
  return start(createExitHeat(track, setup));
}

export function forkLocalRecovery(track: PhysicalTrack, checkpoint: string, model: "D" | "F" | "G") {
  if (model === "D") {
    const older = restoreRacecraftHeat(track, checkpoint);
    return start({ ...createExitHeat(track, older.heat.setup), ...older }, { model, checkpoint });
  }
  const core = model === "F" ? restoreExitHeat(track, checkpoint) : restoreContinuationHeat(track, checkpoint).exit;
  return start(core, { model, checkpoint });
}

export function advanceLocalRecoveryHeat(run: LocalRecoveryHeat, metrics?: HeatMetrics, observe?: HeatAudit,
  cost?: RacecraftCost, audit?: LocalRecoveryAudit): LocalRecoveryHeat {
  const { heat } = run.core, { tick } = heat;
  const active = activeExitLeases(run.core.leases, tick);
  const held = new Set(active.flatMap(n => n.slots));
  const waitingSince = heat.drivers.map((d, i) => d.finishUs === null &&
    Math.abs(d.pose.dMm) > (heat.setup.vehicles[i].energy?.competitiveRacecraft ? 700 : 1250) &&
    d.pose.sMm > heat.setup.vehicles[i].initial.sMm && d.pose.speedMmps < 100 &&
    edgeAt(d.plan, tick).end.speedMmps < 100 && !held.has(i)
    ? (run.waitingSince[i] ?? tick) : null);
  const lastReviewed = run.lastReviewed.map((t, i) => waitingSince[i] === null ? null : t);
  let core = run.core;
  if (tick % REVIEW_TICKS === 0) {
    const requested = waitingSince.flatMap((t, i) => t === null ? [] : [{ i, t }]);
    requested.sort((a, b) => (lastReviewed[a.i] ?? -1) - (lastReviewed[b.i] ?? -1) || a.t - b.t ||
      heat.drivers[b.i].pose.sMm - heat.drivers[a.i].pose.sMm ||
      (tick % 8 === 0 ? 1 : -1) * (heat.drivers[b.i].pose.dMm - heat.drivers[a.i].pose.dMm));
    // Give each waiting request a turn before revisiting one that failed.
    const request = requested[0];
    if (request) {
      lastReviewed[request.i] = tick;
      const before = cost?.clock() ?? 0;
      const grant = localRejoin(heat, request.i, held, metrics, audit);
      if (cost && audit) audit.localMs = (audit.localMs ?? 0) + cost.clock() - before;
      if (grant) {
        const drivers = heat.drivers.map((d, i) => grant.plans.has(i) ? { ...d, plan: grant.plans.get(i)! } : d);
        core = { ...core, heat: { ...heat, drivers }, leases: [...active, grant.lease] };
        audit?.grants?.push({ ...grant.lease, requestedAt: request.t, assignedAt: tick });
        waitingSince[request.i] = null;
        lastReviewed[request.i] = null;
      }
    }
  }
  const next = run.origin?.model === "G"
    ? advanceContinuationHeat({ model: CONTINUATION_HEAT_VERSION, exit: core } satisfies ContinuationHeat, metrics, observe, cost, audit).exit
    : advanceExitHeat(core, metrics, observe, cost, audit);
  return next === run.core ? run : { ...run, core: next, waitingSince, lastReviewed };
}

export function saveLocalRecoveryHeat(run: LocalRecoveryHeat): string {
  return JSON.stringify({ version: LOCAL_RECOVERY_VERSION, origin: run.origin,
    exit: JSON.parse(saveExitHeat(run.core)), waitingSince: run.waitingSince, lastReviewed: run.lastReviewed });
}

export function restoreLocalRecoveryHeat(track: PhysicalTrack, json: string): LocalRecoveryHeat {
  if (json.length > 2_000_000) throw new Error("Local recovery checkpoint size exceeded");
  const data = JSON.parse(json);
  const heat = data?.exit?.state?.heat;
  if (data?.version !== LOCAL_RECOVERY_VERSION || heat?.geometryHash !== track.sha256 ||
    !Number.isSafeInteger(heat?.tick) || heat.tick < 0 || heat.tick > 60_000) throw new Error("Incompatible local recovery checkpoint");
  if (data.origin && (!["D", "F", "G"].includes(data.origin.model) || typeof data.origin.checkpoint !== "string")) {
    throw new Error("Incompatible local recovery origin");
  }
  let run = data.origin ? forkLocalRecovery(track, data.origin.checkpoint, data.origin.model) : createLocalRecoveryHeat(track, heat.setup);
  while (run.core.heat.tick < heat.tick) {
    const next = advanceLocalRecoveryHeat(run);
    if (next === run) throw new Error("Local recovery checkpoint extends past completion");
    run = next;
  }
  if (saveLocalRecoveryHeat(run) !== JSON.stringify(data)) throw new Error("Local recovery checkpoint mismatch");
  return run;
}
