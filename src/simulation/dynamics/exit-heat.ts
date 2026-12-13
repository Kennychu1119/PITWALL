import { compatible, consumeForecast, edgeAt, poseAt, rollout, type AttackFallback, type HeatAudit, type HeatMetrics, type HeatPlan,
  type HeatSetup, type Neighbor, type PhysicalHeat } from "./physical-heat.ts";
import { HEAT_RESERVATION_TICKS, heatOffsetLimit, type HeatRoad, type HeatVehicle } from "./heat-motion.ts";
import { mergeCorridorOpen } from "./competitive-geometry.ts";
import { localPlannerStation } from "./physical-planner-adapter.ts";
import { advanceRacecraftHeat, createRacecraftHeat, saveRacecraftHeat,
  type RacecraftCost, type RacecraftHeat } from "./racecraft-heat.ts";
import type { PhysicalTrack } from "./physical-track.ts";

export const EXIT_HEAT_VERSION = "frenet-physical-heat-4.0.0";
const MERGE_TICKS = 44;
const CENTER_MM = 700;
const MAX_PEERS = 3;

export interface ExitLease {
  readonly owner: number;
  readonly slots: readonly number[];
  readonly startsAt: number;
  readonly exitAt: number;
}

export interface ExitHeat extends RacecraftHeat {
  readonly model: typeof EXIT_HEAT_VERSION;
  readonly leases: readonly ExitLease[];
  readonly waitingSince: readonly (number | null)[];
}

export interface ExitAudit {
  admissionDenied?: number;
  considered?: number;
  checkedPairs?: number;
  rejectedForSpace?: number;
  rejectedForRoad?: number;
  coordinationMs?: number;
  reservations?: ExitLease[];
  waitingTicks?: number[];
}

/** The center has the ordinary following contract. Only an off-line stop
 * approaching a narrower usable corridor needs a separately scheduled exit. */
export function needsExit(road: HeatRoad, plan: HeatPlan, early = false, adaptive = false): boolean {
  const end = plan.still.end, offset = Math.abs(end.dMm) / 1000;
  if (offset <= (adaptive ? .70 : 1.25)) return false;
  // RC.6C: the corridor required is the real restart-and-merge profile of a
  // parked car, not a fixed 75 m / 130 m window held at the full offset.
  if (adaptive && !mergeCorridorOpen(road, end.sMm, offset, early)) return true;
  // Monza's abrupt single-file taper needs the additional fixed look-ahead.
  // The adaptive profile alone admitted two stops that could not restart there.
  if (adaptive && road.track.geometry.id !== "monza") return false;
  // Reserve the merge before braking traffic occupies the available gap.
  // A safe stop alongside another car does not imply either car can restart.
  const horizon = early ? 130_000 : 75_000;
  const margin = early ? .18 : .06;
  for (let ahead = 0; ahead <= horizon; ahead += 5000) {
    if (heatOffsetLimit(road, end.sMm + ahead) < offset + margin) return true;
  }
  return false;
}

export function activeExitLeases(leases: readonly ExitLease[], tick: number) {
  return leases.filter(lease => lease.exitAt > tick);
}

/** RC.6C attack contingency. Recompute only the emergency braking tail so it
 *  steers to the centre line while braking, carrying the energy forecast over
 *  the retained drive prefix. The caller still applies exit admission and the
 *  full swept-body compatibility check to the repaired plan. */
export function competitiveBrakingTail(road: HeatRoad, car: HeatVehicle, plan: HeatPlan, driveTicks: number,
  metrics?: HeatMetrics): HeatPlan | null {
  if (driveTicks > plan.spans.length || !car.energy?.competitiveRacecraft) return null;
  let forecast = car, pose = plan.initial;
  for (let i = 0; i < driveTicks; i++) {
    forecast = consumeForecast(forecast, pose, plan.spans[i], road.lapMm);
    pose = plan.spans[i].end;
  }
  const at = plan.tick + driveTicks;
  for (const holdMm of [-Infinity, pose.sMm + 9_000] as const) {
    const tail = rollout(road, forecast, pose, [], at, "abort", 0, metrics, 0, false, undefined, true, Infinity, holdMm);
    if (!tail || driveTicks + tail.spans.length > HEAT_RESERVATION_TICKS || Math.abs(tail.still.end.dMm) > CENTER_MM) continue;
    return { ...plan, spans: [...plan.spans.slice(0, driveTicks), ...tail.spans],
      still: tail.still, maxHalfS: Math.max(plan.maxHalfS, tail.maxHalfS) };
  }
  return null;
}

function neighbors(bank: readonly HeatPlan[], slot: number): Neighbor[] {
  return bank.flatMap((plan, i) => slot === i ? [] : [{ slot: i, plan }]);
}

function joinPlan(prefix: HeatPlan, next: HeatPlan, tick: number): HeatPlan | null {
  const length = next.tick - tick;
  if (length + next.spans.length > HEAT_RESERVATION_TICKS) return null;
  if (length === 0) return next;
  const first = Array.from({ length }, (_, i) => edgeAt(prefix, tick + i));
  return { ...next, tick, initial: poseAt(prefix, tick), spans: [...first, ...next.spans],
    maxHalfS: Math.max(prefix.maxHalfS, next.maxHalfS) };
}

function record(audit: ExitAudit | undefined, key: "admissionDenied" | "considered" | "checkedPairs" |
  "rejectedForSpace" | "rejectedForRoad") {
  if (audit) audit[key] = (audit[key] ?? 0) + 1;
}

interface Schedule {
  lease: ExitLease;
  replacements: ReadonlyMap<number, HeatPlan>;
}

/** Search a bounded local timing window. A replacement is atomic over the
 * actual timed body sweeps and their brake tails, even at the lap seam. */
export function scheduleExit(run: PhysicalHeat, bank: readonly HeatPlan[], slot: number, held: ReadonlySet<number>,
  metrics?: HeatMetrics, audit?: ExitAudit): Schedule | null {
  const { road, tick, drivers, setup: { vehicles } } = run;
  const start = drivers[slot].pose;
  const others = neighbors(bank, slot);
  const safe = (a: HeatPlan, b: HeatPlan) => {
    record(audit, "checkedPairs");
    return compatible(road, a, b, tick, metrics);
  };
  const local = others.filter(n => localPlannerStation(road.track, start.sMm, drivers[n.slot].pose.sMm, 100_000) !== null);
  for (const wait of [0, 8, 16, 24]) {
    const startsAt = tick + wait;
    const staged = poseAt(bank[slot], startsAt);
    let stagedCar = vehicles[slot];
    if (stagedCar.energy) {
      for (let t = tick; t < startsAt; t++) {
        stagedCar = consumeForecast(stagedCar, poseAt(bank[slot], t), edgeAt(bank[slot], t), road.lapMm);
      }
    }
    for (const cap of [Infinity, 12, 7]) {
      record(audit, "considered");
      const window = rollout(road, stagedCar, staged, local, startsAt, "close", 0,
        metrics, MERGE_TICKS, true, undefined, true, cap);
      const path = window && joinPlan(bank[slot], window, tick);
      const exitIndex = path?.spans.findIndex((span, i) => i >= wait && Math.abs(span.end.dMm) <= CENTER_MM &&
        span.end.sMm >= staged.sMm + 6500 && span.end.speedMmps >= 1000) ?? -1;
      if (!path || exitIndex < 0 || needsExit(road, path, stagedCar.energy?.earlyExitReservation, stagedCar.energy?.competitiveRacecraft)) {
        record(audit, "rejectedForRoad");
        continue;
      }
      const blockers = others.filter(n => !safe(path, n.plan));
      if (blockers.length > MAX_PEERS || blockers.some(n => held.has(n.slot) || Math.abs(drivers[n.slot].pose.dMm) > 1000 ||
        localPlannerStation(road.track, start.sMm, drivers[n.slot].pose.sMm, 45_000) === null)) {
        record(audit, "rejectedForSpace");
        continue;
      }
      const replacements = new Map<number, HeatPlan>([[slot, path]]);
      const affected = new Set(blockers.map(n => n.slot));
      const retained = others.filter(n => !affected.has(n.slot)).concat({ slot, plan: path });
      for (const peer of blockers.sort((a, b) => drivers[b.slot].pose.sMm - drivers[a.slot].pose.sMm)) {
        const i = peer.slot, p = drivers[i].pose;
        for (const limit of [Infinity, p.speedMmps * .00075, p.speedMmps * .00045, 0]) {
          const candidate = rollout(road, vehicles[i], p, retained, tick, "follow", 0, metrics, MERGE_TICKS,
            false, undefined, true, limit);
          if (!candidate || !retained.every(n => safe(candidate, n.plan))) continue;
          retained.push({ slot: i, plan: candidate });
          replacements.set(i, candidate);
          break;
        }
      }
      if (replacements.size !== blockers.length + 1) {
        record(audit, "rejectedForSpace");
        continue;
      }
      return { lease: { owner: slot, slots: [...replacements.keys()], startsAt, exitAt: tick + exitIndex + 1 }, replacements };
    }
  }
  return null;
}

/** The previous engines always use their original tactical acceptance path.
 * Only the V4 wrapper supplies admission, temporary commitments and age. */
export function advanceExitHeat(run: ExitHeat, metrics?: HeatMetrics, observe?: HeatAudit, cost?: RacecraftCost,
  audit?: ExitAudit, attackFallback?: AttackFallback): ExitHeat {
  const { tick, road, drivers } = run.heat;
  const leases = activeExitLeases(run.leases, tick);
  const held = new Set(leases.flatMap(lease => lease.slots));
  const waitingSince = [...run.waitingSince];
  const requiresMerge = (slot: number, plan: HeatPlan) =>
    needsExit(road, plan, run.heat.setup.vehicles[slot].energy?.earlyExitReservation,
      run.heat.setup.vehicles[slot].energy?.competitiveRacecraft);
  // RC.6C only: every other model keeps its original tactical acceptance path.
  const competitiveFallback: AttackFallback = (slot, plan, drive) =>
    competitiveBrakingTail(road, run.heat.setup.vehicles[slot], plan, drive, metrics);
  const next = advanceRacecraftHeat(run, metrics, observe, cost, {
    held,
    attackFallback: attackFallback ?? competitiveFallback,
    admit(slot, plan) {
      if (run.heat.control?.external && !compatible(road, plan, run.heat.control.external, tick, metrics)) return false;
      if (!requiresMerge(slot, plan)) return true;
      record(audit, "admissionDenied");
      return false;
    },
    afterReservations(state, bank, revisions, due) {
      const started = cost?.clock() ?? 0;
      const candidates = due.filter(i => {
        if (drivers[i].finishUs === null && requiresMerge(i, bank[i]) && Math.abs(drivers[i].pose.dMm) > CENTER_MM) {
          waitingSince[i] ??= tick;
          return true;
        }
        waitingSince[i] = null;
        return false;
      });
      candidates.sort((a, b) => waitingSince[a]! - waitingSince[b]! || drivers[b].pose.sMm - drivers[a].pose.sMm ||
        (Math.floor(tick / 4) % 2 ? 1 : -1) * (drivers[b].pose.dMm - drivers[a].pose.dMm));
      for (const i of candidates) {
        if (held.has(i)) continue;
        const schedule = scheduleExit(state, bank, i, held, metrics, audit);
        if (!schedule || (state.control?.external && [...schedule.replacements.values()].some(plan =>
          !compatible(road, plan, state.control!.external!, tick, metrics)))) continue;
        leases.push(schedule.lease);
        audit?.reservations?.push(schedule.lease);
        audit?.waitingTicks?.push(tick - waitingSince[i]!);
        waitingSince[i] = null;
        for (const [slot, plan] of schedule.replacements) {
          held.add(slot);
          bank[slot] = plan;
          revisions[slot] = { plan, target: null, reason: "reserved-occupancy", defended: null };
        }
      }
      if (cost && audit) audit.coordinationMs = (audit.coordinationMs ?? 0) + cost.clock() - started;
    },
  });
  return next === run ? run : { ...next, model: EXIT_HEAT_VERSION,
    leases: activeExitLeases(leases, next.heat.tick), waitingSince };
}

export function createExitHeat(track: PhysicalTrack, setup: HeatSetup, initialGrip?: ReadonlyMap<string, number>): ExitHeat {
  const state = createRacecraftHeat(track, setup, initialGrip);
  return { ...state, model: EXIT_HEAT_VERSION, leases: [], waitingSince: state.heat.drivers.map(() => null) };
}

export function saveExitHeat(run: ExitHeat): string {
  return JSON.stringify({ version: EXIT_HEAT_VERSION, state: JSON.parse(saveRacecraftHeat(run)),
    leases: run.leases, waitingSince: run.waitingSince });
}

export function restoreExitHeat(track: PhysicalTrack, json: string): ExitHeat {
  if (json.length > 2_000_000) throw new Error("Exit checkpoint size exceeded");
  const data = JSON.parse(json);
  const heat = data?.state?.heat;
  if (data?.version !== EXIT_HEAT_VERSION || heat?.geometryHash !== track.sha256 ||
    !Number.isSafeInteger(heat?.tick) || heat.tick < 0 || heat.tick > 60_000) throw new Error("Incompatible exit checkpoint");
  let run = createExitHeat(track, heat.setup);
  while (run.heat.tick < heat.tick) {
    const next = advanceExitHeat(run);
    if (next === run) throw new Error("Exit checkpoint extends past completion");
    run = next;
  }
  if (saveExitHeat(run) !== JSON.stringify(data)) throw new Error("Exit checkpoint mismatch");
  return run;
}
