import { advancePhysicalHeat, compatible, createPhysicalHeat, edgeAt, poseAt, restartCompatible, rollout, saveHeat, tacticalPlans,
  type AttackFallback, type CandidateAudit, type DecisionAudit, type HeatAdmission, type HeatAudit, type HeatMetrics, type HeatPlan, type HeatRevision,
  type HeatSetup, type Neighbor, type PhysicalHeat } from "./physical-heat.ts";
import { HEAT_LENGTH_M, heatOffsetLimit } from "./heat-motion.ts";
import { mergeCorridorOpen } from "./competitive-geometry.ts";
import { wrapStation } from "./circuit-pack.ts";
import type { HeatRoad } from "./heat-motion.ts";
import { localPlannerStation } from "./physical-planner-adapter.ts";
import { samplePhysicalTrack, signedTrackGap, type PhysicalTrack } from "./physical-track.ts";
import type { PlannerIntent } from "./planner-motion.ts";

export const RACECRAFT_HEAT_VERSION = "frenet-physical-heat-2.0.0";
const CADENCE = 4;
const DRIVE_TICKS = 28;
const NEIGHBOR_MM = 1_800_000;
const SIDE_GAP_MM = 2550;
const RANKING_MARGIN_MM = 1600;
const openDistances = new WeakMap<HeatRoad, Int32Array>();

function runningRoom(road: HeatRoad, sMm: number) {
  let distances = openDistances.get(road);
  const n = road.steer.length;
  if (!distances) {
    distances = new Int32Array(n);
    let clear = 0;
    for (let k = n * 2 - 1; k >= 0; k--) {
      const i = k % n;
      clear = road.steer[i] < 2.35 ? 0 : Math.min(n, clear + 1);
      distances[i] = clear;
    }
    openDistances.set(road, distances);
  }
  const u = wrapStation(sMm, road.lapMm) / road.stepMm;
  const i = Math.min(n - 1, Math.floor(u));
  return Math.max(0, (distances[i] - (u - i)) * road.stepMm);
}

interface Commitment {
  readonly rival: number;
  readonly offsetMm: number;
  readonly started: number;
}

export interface RacecraftHeat {
  readonly heat: PhysicalHeat;
  readonly commitments: readonly (Commitment | null)[];
}

export interface RacecraftCost {
  proposals: number;
  reservations: number;
  pairsTried: number;
  pairsAccepted: number;
  reservationChecks: number;
  arbitrationMs: number;
  clock(): number;
}

export function newRacecraftCost(clock: () => number): RacecraftCost {
  return { proposals: 0, reservations: 0, pairsTried: 0, pairsAccepted: 0, reservationChecks: 0, arbitrationMs: 0, clock };
}

interface Proposal {
  readonly plan: HeatPlan;
  readonly score: number;
  readonly rival: number | null;
  readonly defended: number | null;
  readonly audit?: CandidateAudit;
}

interface Choices {
  readonly slot: number;
  readonly rival: number | null;
  readonly logs?: CandidateAudit[];
  readonly plans: readonly Proposal[];
  readonly opportunity: boolean;
}

const isAttack = (intent: PlannerIntent) => intent === "attack-left" || intent === "attack-right";
const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x));

function localBank(run: PhysicalHeat, retained: readonly HeatPlan[], slot: number): Neighbor[] {
  const pose = run.drivers[slot].pose;
  return retained.flatMap((plan, i) => i !== slot &&
    localPlannerStation(run.road.track, pose.sMm, run.drivers[i].pose.sMm, NEIGHBOR_MM) !== null
    ? [{ slot: i, plan }] : []);
}

function propose(run: PhysicalHeat, retained: readonly HeatPlan[], slot: number, lease: Commitment | null,
  metrics?: HeatMetrics, audit?: HeatAudit, reaction = false, defense = true): Choices {
  const { road, drivers, tick, setup: { vehicles } } = run;
  const car = vehicles[slot], { pose } = drivers[slot];
  const neighbors = localBank(run, retained, slot);
  let ahead: number | null = null, threat: number | null = null;
  let aheadGap = 57_000, rearGap = -35_000;
  for (const other of neighbors) {
    const peer = drivers[other.slot].pose;
    const gap = signedTrackGap(road.track, pose.sMm, peer.sMm);
    if (gap > 0 && gap < aheadGap && Math.abs(pose.dMm - peer.dMm) < 2900) {
      ahead = other.slot;
      aheadGap = gap;
    }
    if (gap < -6200 && gap > rearGap && peer.speedMmps - pose.speedMmps > 1800 &&
      (Math.abs(peer.dMm - pose.dMm) > 750 || isAttack(other.plan.intent))) {
      threat = other.slot;
      rearGap = gap;
    }
  }
  const active = lease && drivers[lease.rival].finishUs === null &&
    Math.abs(signedTrackGap(road.track, pose.sMm, drivers[lease.rival].pose.sMm)) < 62_000 ? lease : null;
  const rival = active?.rival ?? ahead;
  const opportunity = ahead !== null && pose.speedMmps > 12_000 &&
    (aheadGap < 23_000 || pose.speedMmps - drivers[ahead].pose.speedMmps > 1100);
  const logs = audit && rival !== null ? [] as CandidateAudit[] : undefined;
  const candidates: Proposal[] = [];
  const preview = pose.sMm + 55_000 + pose.speedMmps * 1.20;
  const edges = samplePhysicalTrack(road.track, preview);
  const room = 1000 * heatOffsetLimit(road, preview);
  const left = Math.round(Math.min(room, edges.leftMm! - 1120));
  const right = -Math.round(Math.min(room, edges.rightMm! - 1120));

  const attempt = (intent: PlannerIntent, offsetMm: number, target: number | null,
    defending: number | null = null, drive = DRIVE_TICKS, crawl = false) => {
    const auditItem: CandidateAudit | undefined = logs && { intent, offsetMm, result: "road" };
    if (auditItem) logs?.push(auditItem);
    let tailFailure = false;
    const failure = (reason: string, forecastAt: number, stopTail: boolean) => {
      tailFailure = stopTail;
      if (auditItem) Object.assign(auditItem, { reason, forecastAt, stopTail });
    };
    let plan = rollout(road, car, pose, neighbors, tick, intent, offsetMm, metrics, drive, crawl, failure);
    // A center-seeking emergency tail can keep a route to the next corner
    // available. It is a candidate and still reserves its actual swept path.
    if (!plan && isAttack(intent) && tailFailure) {
      plan = rollout(road, car, pose, neighbors, tick, intent, offsetMm, metrics, drive, crawl, failure, true);
    }
    if (!plan) return;
    if (auditItem) {
      auditItem.forecast = poseAt(plan, tick + drive);
      delete auditItem.reason;
      delete auditItem.forecastAt;
      delete auditItem.stopTail;
      auditItem.result = "lower-score";
    }
    const continuous = active && isAttack(intent) && Math.abs(offsetMm - active.offsetMm) < 900;
    const cover = defending !== null && Math.sign(offsetMm - pose.dMm) === Math.sign(drivers[defending].pose.dMm - pose.dMm);
    const progress = poseAt(plan, tick + DRIVE_TICKS).sMm - pose.sMm;
    const safetyReserve = cover ? 1100 : 0;
    const continuity = continuous ? RANKING_MARGIN_MM : 0;
    candidates.push({ plan, rival: target, defended: defending, audit: auditItem,
      score: (drive === DRIVE_TICKS ? plan.score : progress) + continuity + safetyReserve });
  };

  attempt("follow", 0, null);
  const hold = Math.round(clamp(pose.dMm, right, left));
  if (reaction && Math.abs(hold) > 320) attempt("follow", hold, null);
  if (reaction && car.energy?.competitiveRacecraft) {
    for (const roomOffset of [680, -680] as const) {
      const shifted = Math.round(clamp(roomOffset, right, left));
      if (Math.abs(shifted) >= 450 && Math.abs(shifted - hold) >= 240) attempt("follow", shifted, null);
    }
  }
  if (!reaction && ahead !== null) attempt("close", 0, null);
  if (!reaction && rival !== null && (opportunity || active)) {
    const peer = drivers[rival].pose;
    for (const sign of [1, -1] as const) {
      const intent = sign > 0 ? "attack-left" : "attack-right";
      const preferred = peer.dMm + sign * SIDE_GAP_MM;
      const target = active && Math.sign(active.offsetMm - peer.dMm) === sign ? active.offsetMm : preferred;
      const offset = Math.round(clamp(target, right, left));
      if ((offset - peer.dMm) * sign < 2300) {
        logs?.push({ intent, offsetMm: offset, result: "preview" });
        continue;
      }
      attempt(intent, offset, rival);
    }
  }
  if (defense && car.canDefend && threat !== null && !active && room >= 2400 && Math.abs(pose.dMm) < 1000) {
    const sign = Math.sign(drivers[threat].pose.dMm - pose.dMm);
    const offset = Math.round(clamp(sign * 1650, right, left));
    if (Math.abs(offset - pose.dMm) >= 700) attempt(sign === Math.sign(edges.curvatureE8) ? "defend-inside" : "defend-outside", offset, null, threat);
  }
  if (!reaction) {
    if (active && Math.abs(pose.dMm) > 800) attempt("abort", 0, null);
    if (candidates.length === 0 || pose.speedMmps <= 8000) {
      attempt("yield", 0, null, null, 8, pose.speedMmps <= 8000);
      // A side-by-side pair stopped at the discretionary taper can
      // advance in single file by retaining lateral clearance at crawl
      // speed. The original swept road and occupancy checks still bind.
      if (Math.abs(pose.dMm) > 320) attempt("yield", pose.dMm, null, null, 8, pose.speedMmps <= 8000);
      if (pose.speedMmps < 1200) attempt("yield", 0, null, null, 3, true);
    }
  }
  return { slot, rival, logs, opportunity, plans: candidates.sort((a, b) => b.score - a.score) };
}

function coordinatedRevisions(run: PhysicalHeat, retained: readonly HeatPlan[], commitments: RacecraftHeat["commitments"],
  metrics?: HeatMetrics, audit?: HeatAudit, cost?: RacecraftCost, policy?: RacecraftPolicy): (HeatRevision | undefined)[] {
  const { drivers, tick, road } = run;
  const bank = [...retained];
  const decisions: (HeatRevision | undefined)[] = Array.from({ length: drivers.length });
  const provisional = new Map<number, DecisionAudit>();
  const order = drivers.map((_, i) => i).sort((a, b) => drivers[b].pose.sMm - drivers[a].pose.sMm ||
    (tick % 2 ? -1 : 1) * (drivers[b].pose.dMm - drivers[a].pose.dMm));
  const held = policy?.held;
  const admit = policy?.admit;
  const due = order.filter(i => !held?.has(i) && (tick === 0 || (tick + i) % CADENCE === 0));
  for (const i of due) {
    const restricted = run.control?.restricted(drivers[i].pose.sMm, 125_000, i);
    const base = tacticalPlans(run, i, bank, metrics, audit && (decision => provisional.set(i, decision)),
      restricted ? false : policy?.tactics, admit, policy?.attackFallback);
    decisions[i] = base;
    bank[i] = base.plan;
  }
  // This compatible reference bank also supplies the narrow-road fallback.
  // The overlay searches only where a car is closing and has usable road
  // beyond the planned manoeuvre and its brake-to-rest contingency.
  const reference = [...bank];
  const choices: Choices[] = [];
  for (const slot of policy?.referenceOnly ? [] : due) {
    const state = drivers[slot];
    const pose = state.pose;
    const competitive = Boolean(run.setup.vehicles[slot].energy?.competitiveRacecraft);
    const minRoom = competitive
      ? (commitments[slot] ? 22_000 : Math.max(60_000, pose.speedMmps * 1.35))
      : 90_000 + pose.speedMmps * 2.1;
    if (state.finishUs !== null || run.control?.restricted(pose.sMm, 125_000, slot) || pose.speedMmps < 12_000 ||
      runningRoom(road, pose.sMm) < minRoom) continue;
    const closing = drivers.some((d, i) => {
      if (i === slot || d.finishUs !== null || Math.abs(pose.dMm - d.pose.dMm) > (competitive ? 3200 : 2700)) return false;
      const gap = signedTrackGap(road.track, pose.sMm, d.pose.sMm);
      if (gap <= 0 || gap >= 54_000) return false;
      return (competitive && gap < 24_000) || pose.speedMmps - d.pose.speedMmps >= (competitive ? 600 : 850);
    });
    if (closing || commitments[slot]) choices.push(propose(run, reference, slot, commitments[slot], metrics, audit,
      false, policy?.tactics !== "no-defense"));
  }
  const occupiedAttacks = new Set<number>();
  // Oldest active reservation first. Remaining ties follow the road order,
  // alternating the lateral tie direction. IDs have no role.
  const mirrorPriority = Math.floor(tick / 64) % 2 === 1;
  choices.sort((a, b) => (commitments[a.slot]?.started ?? Infinity) - (commitments[b.slot]?.started ?? Infinity) ||
    (mirrorPriority ? -1 : 1) * (drivers[b.slot].pose.sMm - drivers[a.slot].pose.sMm) ||
    (tick % 2 ? -1 : 1) * (drivers[b.slot].pose.dMm - drivers[a.slot].pose.dMm));
  const started = cost?.clock() ?? 0;
  const pairCheck = run.setup.vehicles.some(v => v.energy?.deadlockRecovery) ? restartCompatible : compatible;
  const anyCompetitive = run.setup.vehicles.some(v => v.energy?.competitiveRacecraft);
  const earlyMerge = run.setup.vehicles.some(v => v.energy?.earlyExitReservation);
  const pairSafe = (a: HeatPlan, b: HeatPlan) => {
    if (cost) cost.reservationChecks++;
    if (!pairCheck(road, a, b, tick, metrics, anyCompetitive)) return false;
    const x = a.still.end, y = b.still.end;
    const gap = signedTrackGap(road.track, x.sMm, y.sMm);
    if (Math.abs(gap) > 8500 || Math.abs(x.dMm - y.dMm) < 2000) return true;
    // Do not reserve a pair of staggered emergency stops immediately
    // upstream of a single-file taper unless they leave a merge gap.
    const first = gap >= 0 ? y.sMm : x.sMm;
    return anyCompetitive
      ? mergeCorridorOpen(road, first + 12_000, Math.max(1.5, Math.max(Math.abs(x.dMm), Math.abs(y.dMm)) / 1000), earlyMerge)
      : heatOffsetLimit(road, first + 70_000) >= 1.5;
  };
  const accept = (slot: number, candidate: Proposal) => {
    bank[slot] = candidate.plan;
    const previous = commitments[slot];
    const rivalGap = previous && signedTrackGap(road.track, drivers[slot].pose.sMm, drivers[previous.rival].pose.sMm);
    const stillTogether = previous && rivalGap !== null && rivalGap > -10_000 && rivalGap < 52_000 &&
      Math.abs(drivers[slot].pose.dMm - drivers[previous.rival].pose.dMm) >= 1000;
    const target = candidate.rival ?? (stillTogether ? previous.rival : null);
    const reason = occupiedAttacks.has(slot) ? "reserved-occupancy" : "returned-to-follow";
    decisions[slot] = { plan: candidate.plan, target, defended: candidate.defended, reason };
    if (candidate.audit) candidate.audit.result = "compatible";
    if (cost) cost.reservations++;
  };
  const joint = new Set<number>();
  const replaced = new Set<number>();

  for (const choice of choices) {
    const { slot } = choice;
    if (replaced.has(slot)) continue;
    const initial = drivers[slot].pose;
    const referenceEnd = poseAt(reference[slot], tick + DRIVE_TICKS);
    const competitive = Boolean(run.setup.vehicles[slot].energy?.competitiveRacecraft);
    for (let candidate of choice.plans) {
      const rival = candidate.rival;
      if (!isAttack(candidate.plan.intent) || rival === null ||
        drivers[rival].finishUs !== null) continue;
      if (admit && !admit(slot, candidate.plan)) {
        const repaired = competitive ? policy?.attackFallback?.(slot, candidate.plan, DRIVE_TICKS) : null;
        if (!repaired || !admit(slot, repaired)) continue;
        candidate = { ...candidate, plan: repaired };
      }
      const end = poseAt(candidate.plan, tick + DRIVE_TICKS);
      const rivalEnd = poseAt(reference[rival], tick + DRIVE_TICKS);
      const gapBefore = signedTrackGap(road.track, initial.sMm, drivers[rival].pose.sMm);
      const gapAfter = signedTrackGap(road.track, end.sMm, rivalEnd.sMm);
      const commitmentAge = commitments[slot] ? tick - commitments[slot]!.started : 0;
      const stalledAttack = competitive && commitmentAge > 56 && gapBefore > 3500 && gapAfter >= gapBefore - 300;
      const keepsLane = !stalledAttack && commitments[slot] && Math.abs(candidate.plan.targetMm - commitments[slot]!.offsetMm) < 800;
      // A car may prepare the neighbouring lane one review horizon early if
      // its reserved exit velocity closes the gap and improves on following.
      const horizonS = DRIVE_TICKS / 10;
      const preparing = run.setup.vehicles[slot].energy?.strategyPace &&
        end.speedMmps > rivalEnd.speedMmps + (competitive ? 500 : 0) && gapAfter < gapBefore &&
        gapAfter - (end.speedMmps - rivalEnd.speedMmps) * (competitive ? horizonS * 1.45 : horizonS) < (competitive ? 6800 : 6500) &&
        end.sMm + (end.speedMmps - referenceEnd.speedMmps) * horizonS > referenceEnd.sMm + (competitive ? 500 : 1500);
      const overlapEntry = competitive && gapAfter <= HEAT_LENGTH_M * 1000 + 800 &&
        gapAfter < gapBefore - 900 && end.sMm + 350 >= referenceEnd.sMm;
      if ((!keepsLane && !preparing && !overlapEntry && (end.sMm < referenceEnd.sMm + (competitive ? 900 : 1500) || gapAfter > 6500)) ||
        (keepsLane && end.sMm + RANKING_MARGIN_MM < referenceEnd.sMm) ||
        (gapAfter > gapBefore - (competitive ? 900 : 1400) && (!keepsLane || gapAfter > gapBefore + 600)) ||
        Math.abs(end.dMm - rivalEnd.dMm) < 2225 ||
        (!competitive && runningRoom(road, candidate.plan.still.end.sMm) < 125_000 &&
          Math.abs(candidate.plan.still.end.dMm) > 1000)) continue;
      if (cost) cost.proposals++;
      let blocker = -1, multiple = false;
      for (const [i, occupied] of bank.entries()) {
        if (i === slot || pairSafe(candidate.plan, occupied)) continue;
        if (blocker >= 0) {
          multiple = true;
          break;
        }
        blocker = i;
      }
      if (blocker < 0) {
        accept(slot, candidate);
        replaced.add(slot);
        break;
      }
      if (candidate.audit) Object.assign(candidate.audit, { result: "occupied", conflictSlot: blocker });
      if (isAttack(candidate.plan.intent)) occupiedAttacks.add(slot);
      if (metrics) metrics.occupancyRejections++;
      if (policy?.singleOnly || multiple || replaced.has(blocker) || held?.has(blocker) ||
        commitments[blocker] || drivers[blocker].finishUs !== null) continue;
      if (cost) cost.pairsTried++;
      const peer = propose(run, reference, blocker, null, metrics, undefined, true, policy?.tactics !== "no-defense");
      const old = poseAt(bank[blocker], tick + DRIVE_TICKS);
      for (const response of peer.plans.slice(0, competitive ? 5 : 3)) {
        const alternative = poseAt(response.plan, tick + DRIVE_TICKS);
        // A participant may choose a different compatible path if its
        // projected forward progress is within one metre of its reservation.
        if (alternative.sMm + 1000 < old.sMm || (admit && !admit(blocker, response.plan)) ||
          !pairSafe(candidate.plan, response.plan)) continue;
        const safe = bank.every((p, i) => i === slot || i === blocker || pairSafe(response.plan, p));
        if (!safe) continue;
        accept(blocker, response);
        accept(slot, candidate);
        replaced.add(slot);
        replaced.add(blocker);
        joint.add(slot);
        joint.add(blocker);
        if (cost) cost.pairsAccepted++;
        break;
      }
      if (replaced.has(slot)) break;
    }
  }
  if (cost) cost.arbitrationMs += cost.clock() - started;
  policy?.afterReservations?.(run, bank, decisions, due, metrics);
  if (audit) {
    const overlays = new Map(choices.map(choice => [choice.slot, choice]));
    for (const slot of order) {
      const base = provisional.get(slot), choice = overlays.get(slot);
      const rival = choice?.rival ?? base?.rival;
      if (rival === undefined || rival === null) continue;
      audit({ slot, rival, opportunity: Boolean(choice?.opportunity || base?.opportunity),
        candidates: [...(base?.candidates ?? []), ...(choice?.logs ?? [])], selected: bank[slot],
        revised: bank[slot] !== retained[slot], joint: joint.has(slot) });
    }
  }
  return decisions;
}

export interface RacecraftPolicy {
  readonly held?: ReadonlySet<number>;
  readonly admit?: HeatAdmission;
  readonly attackFallback?: AttackFallback;
  readonly tactics?: boolean | "no-defense";
  readonly referenceOnly?: boolean;
  readonly singleOnly?: boolean;
  readonly afterReservations?: (
    run: PhysicalHeat, bank: HeatPlan[], revisions: (HeatRevision | undefined)[],
    due: readonly number[], metrics?: HeatMetrics,
  ) => void;
}

export function createRacecraftHeat(track: PhysicalTrack, setup: HeatSetup, initialGrip?: ReadonlyMap<string, number>): RacecraftHeat {
  const heat = createPhysicalHeat(track, setup, initialGrip);
  return { heat, commitments: heat.drivers.map(() => null) };
}

export function advanceRacecraftHeat(run: RacecraftHeat, metrics?: HeatMetrics, audit?: HeatAudit, cost?: RacecraftCost,
  policy?: RacecraftPolicy): RacecraftHeat {
  const heat = advancePhysicalHeat(run.heat, metrics, audit,
    (state, bank, counters, observe) => coordinatedRevisions(state, bank, run.commitments, counters, observe, cost, policy));
  if (heat === run.heat) return run;
  const commitments = heat.drivers.map((driver, i): Commitment | null => {
    const old = run.commitments[i];
    if (driver.target === null || heat.drivers[driver.target].finishUs !== null) return null;
    if (old?.rival === driver.target) return old;
    return { rival: driver.target, offsetMm: driver.plan.targetMm, started: heat.tick };
  });
  return { heat, commitments };
}

export function saveRacecraftHeat(run: RacecraftHeat) {
  return JSON.stringify({ version: RACECRAFT_HEAT_VERSION, heat: JSON.parse(saveHeat(run.heat)), commitments: run.commitments });
}

export function restoreRacecraftHeat(track: PhysicalTrack, json: string) {
  if (json.length > 2_000_000) throw new Error("Racecraft checkpoint size exceeded");
  const data = JSON.parse(json);
  if (data?.version !== RACECRAFT_HEAT_VERSION || data.heat?.geometryHash !== track.sha256 ||
    !Number.isSafeInteger(data.heat.tick) || data.heat.tick < 0 || data.heat.tick > 60_000) throw new Error("Incompatible racecraft checkpoint");
  let run = createRacecraftHeat(track, data.heat.setup);
  while (run.heat.tick < data.heat.tick) {
    const next = advanceRacecraftHeat(run);
    if (next === run) throw new Error("Racecraft checkpoint extends past completion");
    run = next;
  }
  if (saveRacecraftHeat(run) !== JSON.stringify(data)) throw new Error("Racecraft checkpoint mismatch");
  return run;
}

export function committedEdge(run: RacecraftHeat, slot: number) {
  const { plan } = run.heat.drivers[slot];
  return edgeAt(plan, Math.max(plan.tick, run.heat.tick - 1));
}
