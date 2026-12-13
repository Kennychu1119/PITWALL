import { activeExitLeases, type ExitLease } from "./exit-heat.ts";
import { compatible, edgeAt, poseAt, type HeatAudit, type HeatMetrics, type HeatPlan, type HeatSetup, type PhysicalHeat } from "./physical-heat.ts";
import { localRejoin, type LocalRecoveryAudit } from "./local-recovery-heat.ts";
import { advanceHybridHeat, createHybridHeat, type HybridHeat } from "./hybrid-heat.ts";
import { signedTrackGap, type PhysicalTrack } from "./physical-track.ts";
import type { TyreConfig, TyrePerformance } from "./tyre-heat.ts";
import { tyreReservationGripPpm } from "./tyre-model.ts";

export const HYBRID_RECOVERY_VERSION = "frenet-physical-heat-hybrid-recovery-1.0.0";

type WaitingState = { readonly phase: "observing" | "eligible"; readonly since: number; readonly reviewed: number | null };
type LeaseState = { readonly phase: "waiting" | "executing"; readonly since: number; readonly lease: ExitLease; readonly assignedAt: number; readonly backup: HeatPlan };
type RecoveryState = WaitingState | LeaseState | null;

export interface HybridRecoveryHeat extends HybridHeat {
  readonly hybridRecovery: typeof HYBRID_RECOVERY_VERSION;
  readonly recovery: readonly RecoveryState[];
}
export interface HybridRecoveryAudit extends LocalRecoveryAudit {
  transitions?: { tick: number; driver: string; change: string; reason: string }[];
}

const REVIEW_TICKS = 4;
const STALL_TICKS = 3;
const MAX_STALL_SPEED = 100;
const MAX_PROGRESS_MM = 10;
const DISPLACED_MM = 1250;
const CENTER_MM = 700;

const samePose = (a: ReturnType<typeof poseAt>, b: ReturnType<typeof poseAt>) =>
  a.sMm === b.sMm && a.dMm === b.dMm && a.speedMmps === b.speedMmps && a.slopePpm === b.slopePpm;

function energySetup(run: HybridRecoveryHeat): HeatSetup {
  const setup = run.pace.core.heat.setup;
  const control = run.pace.core.heat.control;
  return { ...setup, vehicles: setup.vehicles.map((car, slot) => ({ ...car, gripPpm: tyreReservationGripPpm(run.tyres[slot]), energy: run.energy[slot],
    ...(control && { control: control.vehicle(slot) }) })) };
}

function recoveryCore(run: HybridRecoveryHeat): PhysicalHeat {
  const heat = run.pace.core.heat;
  return { ...heat, setup: energySetup(run) };
}

function stranded(heat: PhysicalHeat, slot: number, held: boolean, rejoin: boolean) {
  const { pose, plan, target, finishUs } = heat.drivers[slot];
  const initial = heat.setup.vehicles[slot].initial;
  const deadlockRecovery = !!heat.setup.vehicles[slot].energy?.deadlockRecovery;
  if (finishUs !== null || held || (!rejoin && target !== null) || (initial.sMm < 0 && pose.sMm <= initial.sMm)) return false;
  const displaced = Math.abs(pose.dMm) > (rejoin ? CENTER_MM : DISPLACED_MM);
  if (!displaced) {
    if (!deadlockRecovery) return false;
    const blocked = heat.drivers.some((other, i) => {
      if (i === slot || other.finishUs !== null || other.plan.withdrawn || other.pose.speedMmps >= MAX_STALL_SPEED) return false;
      const gap = signedTrackGap(heat.road.track, pose.sMm, other.pose.sMm);
      return gap > 0 && gap < 35_000;
    });
    if (!blocked) return false;
  }
  if (pose.speedMmps >= MAX_STALL_SPEED || Math.abs(pose.slopePpm) > 1000) return false;
  for (let t = heat.tick + 1; t <= heat.tick + STALL_TICKS; t++) {
    const forecast = poseAt(plan, t);
    if (forecast.speedMmps >= MAX_STALL_SPEED || forecast.sMm - pose.sMm > MAX_PROGRESS_MM || Math.abs(forecast.dMm - pose.dMm) > MAX_PROGRESS_MM) return false;
  }
  return true;
}

export function createHybridRecoveryHeat(track: PhysicalTrack, setup: HeatSetup, team: string, config?: Partial<TyreConfig>): HybridRecoveryHeat {
  const base = createHybridHeat(track, setup, team, config);
  return { ...base, hybridRecovery: HYBRID_RECOVERY_VERSION, recovery: base.pace.core.heat.drivers.map(() => null) };
}

function install(run: HybridRecoveryHeat, slot: number, plan: HeatPlan, leases: readonly ExitLease[]) {
  const core = run.pace.core;
  return { ...run, pace: { ...run.pace, core: { ...core, leases, heat: { ...core.heat, drivers: core.heat.drivers.map((d, i) => i === slot ? { ...d, plan } : d) } } } };
}

export function advanceHybridRecoveryHeat(run: HybridRecoveryHeat, metrics?: HeatMetrics, observe?: HeatAudit,
  timing?: TyrePerformance, audit?: HybridRecoveryAudit): HybridRecoveryHeat {
  const { heat } = run.pace.core;
  if (heat.drivers.every(d => d.finishUs !== null)) return run;
  const tick = heat.tick;
  let working = run;
  const leases = [...activeExitLeases(run.pace.core.leases, tick)];
  const held = new Set(leases.flatMap(lease => lease.slots));
  const states = [...run.recovery];
  const record = (slot: number, change: string, reason: string) => audit?.transitions?.push({ tick, driver: run.pace.core.heat.setup.vehicles[slot].id, change, reason });
  const requests: { slot: number; state: WaitingState & { readonly phase: "eligible" } }[] = [];
  for (const [slot, state] of states.entries()) {
    if (state?.phase === "executing") continue;
    if (state?.phase === "waiting") {
      if (tick < state.lease.startsAt) continue;
      const current = recoveryCore(working);
      const peers = current.drivers.flatMap((d, i) => i === slot ? [] : [{ slot: i, plan: d.plan }]);
      const clear = (candidate: HeatPlan) => samePose(current.drivers[slot].pose, poseAt(candidate, tick)) && peers.every(peer => compatible(current.road, candidate, peer.plan, tick, metrics));
      if (clear(current.drivers[slot].plan)) {
        states[slot] = { ...state, phase: "executing" };
        record(slot, "executing", "swept-window-validated");
        continue;
      }
      const fallback = clear(state.backup) ? state.backup : null;
      if (fallback) {
        working = install(working, slot, fallback, leases.filter(lease => lease !== state.lease));
        states[slot] = null;
        record(slot, "aborted", "merge-window-invalidated");
      } else {
        throw new Error("Hybrid recovery handoff lost both committed and safe fallback plans");
      }
      continue;
    }
    if (!stranded(working.pace.core.heat, slot, held.has(slot), !!working.energy[slot].stalledRejoin)) {
      if (state) record(slot, "aborted", "ordinary-motion-or-commitment");
      states[slot] = null;
      continue;
    }
    if (!state) {
      states[slot] = { phase: "observing", since: tick, reviewed: null };
      record(slot, "observing", "off-line-retained-hold");
      continue;
    }
    const waiting = state as WaitingState;
    const eligible = { phase: "eligible" as const, since: waiting.since, reviewed: waiting.phase === "eligible" ? waiting.reviewed : null };
    states[slot] = eligible;
    if (tick - eligible.since + 1 >= STALL_TICKS && tick % REVIEW_TICKS === 0) requests.push({ slot, state: eligible });
  }
  requests.sort((a, b) => (a.state.reviewed ?? -1) - (b.state.reviewed ?? -1) ||
    Number(Math.abs(working.pace.core.heat.drivers[a.slot].pose.dMm) <= CENTER_MM) - Number(Math.abs(working.pace.core.heat.drivers[b.slot].pose.dMm) <= CENTER_MM) ||
    a.state.since - b.state.since || recoveryCore(working).drivers[b.slot].pose.sMm - recoveryCore(working).drivers[a.slot].pose.sMm);
  const chosen = requests[0];
  if (chosen) {
    const core = recoveryCore(working);
    const immutable = new Set(core.drivers.flatMap((_, i) => i === chosen.slot ? [] : [i]));
    const details: LocalRecoveryAudit = audit ?? {};
    const grant = localRejoin(core, chosen.slot, immutable, metrics, details);
    if (grant && (!core.control?.external || [...grant.plans.values()].every(plan => compatible(core.road, plan, core.control!.external!, tick, metrics)))) {
      working = install(working, chosen.slot, grant.plans.get(chosen.slot)!, [...leases, grant.lease]);
      states[chosen.slot] = { phase: grant.lease.startsAt === tick ? "executing" : "waiting", since: chosen.state.since, lease: grant.lease, assignedAt: tick, backup: core.drivers[chosen.slot].plan };
      record(chosen.slot, grant.lease.startsAt === tick ? "executing" : "waiting", "complete-exit-and-braking-tail");
    } else { states[chosen.slot] = { ...chosen.state, reviewed: tick }; record(chosen.slot, "deferred", "no-compatible-solo-exit"); }
  }
  const next = advanceHybridHeat(working, metrics, observe, timing);
  for (const [slot, state] of states.entries()) {
    if (state?.phase !== "waiting" && state?.phase !== "executing") continue;
    const expected = edgeAt(working.pace.core.heat.drivers[slot].plan, tick).end;
    const actual = next.pace.core.heat.drivers[slot];
    if (!samePose(actual.pose, expected) || actual.accelerationMmps2 !== edgeAt(working.pace.core.heat.drivers[slot].plan, tick).aMmps2) throw new Error("Hybrid recovery executor diverged from committed edge");
    if (next.pace.core.heat.tick === state.lease.exitAt) {
      if (Math.abs(actual.pose.dMm) > CENTER_MM || actual.pose.speedMmps < 1000) throw new Error("Hybrid recovery exit was not reached");
      states[slot] = null;
      record(slot, "completed", "actual-edge-reached-center");
    }
  }
  return { ...next, hybridRecovery: run.hybridRecovery, recovery: states };
}
