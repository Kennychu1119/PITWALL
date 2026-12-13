import { clamp, LATERAL_PAD_MM, LONGITUDINAL_PAD_MM, tacticalTargets, type PlannerIntent } from "./planner-motion.ts";
import { sweptOverlapEntry } from "./planner-sweep.ts";
import { localPlannerStation } from "./physical-planner-adapter.ts";
import { samplePhysicalTrack, signedTrackGap, type PhysicalTrack } from "./physical-track.ts";
import { HEAT_LENGTH_M, HEAT_RESERVATION_TICKS, competitiveSolver, heatFootprint, heatMotion, heatOffsetLimit, prepareHeatRoad, type HeatPose, type HeatRoad, type HeatSpan, type HeatVehicle } from "./heat-motion.ts";
import { adaptiveTailOffset } from "./competitive-geometry.ts";
import type { MotionRejection } from "./heat-motion.ts";
import { settleForecast } from "./hybrid-energy.ts";
import { heatTickLimit, LEGACY_HEAT_TICK_LIMIT, FULL_HEAT_DISTANCES, type FullHeatDistance } from "./heat-distance.ts";
import { reachableSpeedAt } from "./reachable-solo.ts";
import { arrivalEstimate, competitiveNextCornerExit, extrapolateToGate, nextCornerExit } from "./predictive-exit.ts";

export const PHYSICAL_HEAT_VERSION = "frenet-physical-heat-1.0.0";
const DRIVE_TICKS = 26;
const MIN_APPROACH_GAIN_S = .08;
const REPLAN_TICKS = 4;
// 9.5 s × 93.5 m/s divided by the smallest allowed 0.5 path metric,
// plus a conservative swept-body margin.
const NEIGHBOR_MM = 1_800_000;

export interface HeatSetup {
  readonly seed: number;
  readonly laps: number;
  readonly vehicles: readonly HeatVehicle[];
  readonly endurance?: FullHeatDistance["id"];
}

export interface HeatPlan {
  readonly tick: number;
  readonly initial: HeatPose;
  readonly spans: readonly HeatSpan[];
  readonly still: HeatSpan;
  readonly targetMm: number;
  readonly intent: PlannerIntent;
  readonly score: number;
  readonly maxHalfS: number;
  readonly withdrawn?: true;
}

export interface HeatDriver {
  readonly pose: HeatPose;
  readonly plan: HeatPlan;
  readonly accelerationMmps2: number;
  readonly crossedLaps: number;
  readonly finishUs: number | null;
  readonly target: number | null;
}

export interface HeatEvent {
  readonly tick: number;
  readonly driver: string;
  readonly rival: string;
  readonly action: "attack" | "pass" | "abort" | "defend";
  readonly reason?: "returned-to-follow" | "road-or-braking" | "reserved-occupancy";
}

export interface PhysicalHeat {
  readonly control?: HeatControl;
  readonly road: HeatRoad;
  readonly setup: HeatSetup;
  readonly tick: number;
  readonly drivers: readonly HeatDriver[];
  readonly clear: readonly number[];
  readonly events: readonly HeatEvent[];
}

/** Transient authority supplied only by the independently versioned event heat. */
export interface HeatControl {
  readonly vehicle: (slot: number) => HeatVehicle["control"];
  readonly restricted: (stationMm: number, previewMm?: number, slot?: number) => boolean;
  readonly external?: HeatPlan;
}

export interface HeatMetrics {
  candidates: number;
  allocatedSpans: number;
  pairIntervals: number;
  roadRejections: number;
  occupancyRejections: number;
  carriedPlans: number;
}

export function newHeatMetrics(): HeatMetrics {
  return { candidates: 0, allocatedSpans: 0, pairIntervals: 0, roadRejections: 0, occupancyRejections: 0, carriedPlans: 0 };
}

export function edgeAt(plan: HeatPlan, tick: number): HeatSpan {
  return plan.spans[tick - plan.tick] ?? plan.still;
}

export function poseAt(plan: HeatPlan, tick: number): HeatPose {
  return tick === plan.tick ? plan.initial : edgeAt(plan, tick - 1).end;
}

export function compatible(road: HeatRoad, a: HeatPlan, b: HeatPlan, tick: number, metrics?: HeatMetrics) {
  if (a.withdrawn || b.withdrawn) return true;
  let p = poseAt(a, tick), q = poseAt(b, tick);
  const neighbor = localPlannerStation(road.track, p.sMm, q.sMm, NEIGHBOR_MM);
  if (neighbor === null) return true;
  const shift = neighbor - q.sMm;
  const clearance = a.maxHalfS + b.maxHalfS + LONGITUDINAL_PAD_MM;
  if (a.still.end.sMm + clearance < q.sMm + shift || b.still.end.sMm + shift + clearance < p.sMm) return true;
  const endTick = Math.max(a.tick + a.spans.length, b.tick + b.spans.length, tick + 1);
  for (let t = tick; t < endTick; t++) {
    const ae = edgeAt(a, t), be = edgeAt(b, t);
    const s0 = p.sMm - q.sMm - shift, s1 = ae.end.sMm - be.end.sMm - shift;
    const hs = ae.halfS + be.halfS + LONGITUDINAL_PAD_MM;
    if (!((s0 > hs && s1 > hs) || (s0 < -hs && s1 < -hs))) {
      if (metrics) metrics.pairIntervals++;
      if (sweptOverlapEntry(s0, s1, p.dMm - q.dMm, ae.end.dMm - be.end.dMm,
        hs, ae.halfD + be.halfD + LATERAL_PAD_MM) !== null) return false;
    }
    p = ae.end;
    q = be.end;
  }
  return true;
}

/** In addition to swept collision freedom, ensure staggered side-by-side
 * stops keep enough lateral clearance for the front car to restart forward. */
export function restartCompatible(road: HeatRoad, a: HeatPlan, b: HeatPlan, tick: number, metrics?: HeatMetrics,
  sweptRestart = false) {
  if (!compatible(road, a, b, tick, metrics)) return false;
  const x = a.still.end, y = b.still.end;
  const gap = signedTrackGap(road.track, x.sMm, y.sMm);
  if (Math.abs(gap) > 8500 || Math.abs(x.dMm - y.dMm) < 1900) return true;
  // A positive signed gap puts y ahead. Explicitly retain the original
  // ordering for historical models and their signed checkpoints.
  const firstIsFront = sweptRestart ? gap <= 0 : gap >= 0;
  const front = firstIsFront ? x : y, rear = firstIsFront ? y : x;
  const fAhead = heatFootprint(road, { ...front, sMm: front.sMm + 3000 });
  const rNow = heatFootprint(road, rear);
  if (!fAhead || !rNow || Math.abs(x.dMm - y.dMm) <= fAhead.halfD + rNow.halfD + LATERAL_PAD_MM)
    return false;
  if (!sweptRestart) return true;
  // Keep a lane-holding restart available before reserving adjacent stops.
  // The body window can grow in the first step, before the cars separate.
  for (let offset = 0; offset < HEAT_LENGTH_M * 1000 + 2000; offset += 1000) {
    const start = { ...front, sMm: front.sMm + offset };
    const advance = { ...start, sMm: start.sMm + 1000 };
    const launch = heatFootprint(road, start, advance);
    if (!launch || sweptOverlapEntry(Math.abs(gap) + offset, Math.abs(gap) + offset + 1000,
      front.dMm - rear.dMm, front.dMm - rear.dMm,
      launch.halfS + rNow.halfS + LONGITUDINAL_PAD_MM,
      launch.halfD + rNow.halfD + LATERAL_PAD_MM) !== null) return false;
  }
  return true;
}

export interface Neighbor {
  slot: number;
  plan: HeatPlan;
}

export function followLimit(road: HeatRoad, pose: HeatPose, bank: readonly Neighbor[], tick: number, headway: number, acrossLanes = false, reserveRestart = false, clearing = false) {
  let limit = Infinity;
  let own: ReturnType<typeof heatFootprint> | undefined;
  for (const other of bank) {
    if (other.plan.withdrawn) continue;
    const p = poseAt(other.plan, tick);
    const lateralMm = Math.abs(p.dMm - pose.dMm);
    if (clearing && lateralMm > 2025 && !acrossLanes) continue;
    if (lateralMm > 2175 && (!acrossLanes || Math.abs(p.dMm) > 5200)) continue;
    const delta = p.sMm - pose.sMm;
    const halfLap = road.lapMm / 2;
    const gap = delta >= -halfLap && delta < halfLap ? delta : signedTrackGap(road.track, pose.sMm, p.sMm);
    if (gap <= 0 || gap > 90_000) continue;
    let standstillM = 6.15;
    if (reserveRestart && gap < 20000 && p.speedMmps < 8000 && pose.speedMmps < 12000) {
      // A stopped rival needs room for its first swept step, especially when
      // that step enters a tighter curvature cell. Reserve a half metre of
      // restart travel in addition to the projected bodies and ordinary pad.
      if (own === undefined) own = heatFootprint(road, pose);
      const leader = heatFootprint(road, { ...p, sMm: p.sMm + 500 });
      if (own && leader) standstillM = Math.max(standstillM, (own.halfS + leader.halfS + LONGITUDINAL_PAD_MM) / 1000) + .5;
    }
    const reserveM = standstillM + pose.speedMmps / 1000 * headway;
    let allowed = Math.max(0, p.speedMmps / 1000 + (gap / 1000 - reserveM) * 1.05);
    if (clearing) {
      // RC.6C attack: while pulling out of the wake into an adjacent lane,
      // fade longitudinal headway with lateral clearance so initial turn-out
      // does not force unnecessary braking. Full 95-tick swept collision checks
      // continue to govern admission.
      if (gap > 6200) {
        const overlapFrac = Math.max(0, (2025 - lateralMm) / 2025);
        const pulloutReserveM = 5.65 + .50 * overlapFrac + pose.speedMmps / 1000 * headway * (.36 + .52 * overlapFrac);
        allowed = Math.max(allowed, p.speedMmps / 1000 + (gap / 1000 - pulloutReserveM) * 1.15);
      }
      const awayRate = (pose.dMm - p.dMm) * pose.slopePpm > 0 ? Math.abs(pose.slopePpm) / 1e6 * pose.speedMmps / 1000 : 0;
      if (awayRate > 0) {
        const timeToClearS = Math.max(.40, (2175 - lateralMm) / 1000 / Math.max(.4, awayRate));
        const relaxed = p.speedMmps / 1000 + Math.max(0, gap / 1000 - 7.4) / Math.max(.85, timeToClearS);
        allowed = Math.max(allowed, relaxed);
      }
    }
    limit = Math.min(limit, allowed);
  }
  return limit;
}

function wakeDragReduction(road: HeatRoad, pose: HeatPose, neighbors: readonly Neighbor[], tick: number, spreads = false) {
  let reduction = 0;
  for (const other of neighbors) {
    if (other.slot < 0 || other.plan.withdrawn) continue;
    const leader = poseAt(other.plan, tick);
    if (leader.speedMmps < 30_000) continue;
    const gap = signedTrackGap(road.track, pose.sMm, leader.sMm);
    if (gap <= 5_000 || gap >= 130_000) continue;
    const wakeWidthMm = spreads ? 2500 + Math.min(3000, gap * .05) : 3100;
    const alignment = Math.max(0, 1 - Math.abs(pose.dMm - leader.dMm) / wakeWidthMm);
    // Use the strongest single wake. A queue cannot compound the tow.
    reduction = Math.max(reduction, .33 * (130_000 - gap) / 125_000 * alignment);
  }
  return reduction;
}

type ForecastFailure = (reason: MotionRejection | "terminal-footprint" | "stop-horizon", offset: number, stopping: boolean) => void;

export function consumeForecast(car: HeatVehicle, start: HeatPose, span: HeatSpan, lapMm: number): HeatVehicle {
  if (!car.energy || !span.energyFlow) return car;
  return { ...car, energy: settleForecast(car.energy, span.energyFlow, start.sMm, span.end.sMm, lapMm) };
}

export function rollout(road: HeatRoad, car: HeatVehicle, start: HeatPose, neighbors: readonly Neighbor[],
  tick: number, intent: PlannerIntent, targetMm: number, metrics?: HeatMetrics, driveTicks = DRIVE_TICKS,
  mergeCrawl = false, failure?: ForecastFailure, centerStop = false, capMps = Infinity, holdOffsetUntilMm = -Infinity,
  clearanceTargetMm?: number): HeatPlan | null {
  if (metrics) metrics.candidates++;
  const spans: HeatSpan[] = [];
  const competitive = Boolean(car.energy?.competitiveRacecraft);
  let pose = start, score = 0, maxHalfS = 0;
  let forecastCar = car;
  // A separate stop tail holds the last lane while catching steering slope.
  let stoppingTarget = targetMm;
  let index = 0;
  let rejection: MotionRejection | "terminal-footprint" | "stop-horizon" = "stop-horizon";
  const audit = failure && { rejected(reason: MotionRejection) { rejection = reason; } };
  for (let i = 0; i < HEAT_RESERVATION_TICKS; i++) {
    index = i;
    const stopping = i >= driveTicks;
    if (i === driveTicks) stoppingTarget = centerStop ? 0 : competitive ? adaptiveTailOffset(road, pose) : pose.dMm;
    if (stopping && pose.speedMmps === 0) {
      const still = heatFootprint(road, pose);
      if (!still) {
        rejection = "terminal-footprint";
        break;
      }
      return { tick, initial: start, spans, still: { end: pose, ...still, aMmps2: 0 }, intent, targetMm, score,
        maxHalfS: Math.max(maxHalfS, still.halfS) };
    }
    const neutral = car.control?.followsAcrossLanes(pose);
    const pressing = car.energy?.continuousRacecraft && (intent === "close" || intent.startsWith("attack"));
    const headway = pressing ? .10 : intent === "close" ? .12 : .18;
    const following = stopping ? Infinity : followLimit(road, pose, neighbors, tick + i + 1, neutral ? .34 : headway, neutral, car.energy?.queueClearance, competitive && intent.startsWith("attack"));
    const request = stopping ? Infinity : Math.min(capMps, car.control?.cap(pose, tick + i) ?? Infinity, following,
      intent === "yield" ? Math.max(6, start.speedMmps / 1000 * .82) : Infinity);
    const wake = car.energy?.slipstream && !stopping && !neutral && pose.speedMmps > 35_000
      ? wakeDragReduction(road, pose, neighbors, tick + i, car.energy.considersExit) : 0;
    const laneTarget = stopping ? stoppingTarget : pose.sMm < holdOffsetUntilMm ? (clearanceTargetMm ?? start.dMm) : targetMm;
    // Ease back toward the centre before a taper. The motion step still has
    // to keep the entire vehicle inside the physical road at every station.
    const available = competitive
      ? ((stopping && laneTarget !== 0)
        ? Math.max(0, 1000 * heatOffsetLimit(road, pose.sMm + Math.max(8_000, pose.speedMmps * .35)) - 15)
        : pressing && !stopping && pose.sMm >= holdOffsetUntilMm
          ? 1000 * Math.min(
            heatOffsetLimit(road, pose.sMm + Math.max(16_000, pose.speedMmps * .65)),
            road.track.geometry.id === "monza"
              ? heatOffsetLimit(road, pose.sMm + Math.max(8_000, pose.speedMmps * .35)) : Infinity,
          )
          : Infinity)
      : (pressing && !stopping && pose.sMm >= holdOffsetUntilMm
        ? 1000 * heatOffsetLimit(road, pose.sMm + Math.max(16_000, pose.speedMmps * .65)) : Infinity);
    const span = heatMotion(road, forecastCar, pose, clamp(laneTarget, -available, available), request,
      stopping, mergeCrawl, audit, tick + i, following, wake);
    if (!span) break;
    forecastCar = consumeForecast(forecastCar, pose, span, road.lapMm);
    spans.push(span);
    maxHalfS = Math.max(maxHalfS, span.halfS);
    if (metrics) metrics.allocatedSpans++;
    pose = span.end;
    if (i === driveTicks - 1) {
      score = (pose.sMm - start.sMm) + pose.speedMmps * .30 - Math.abs(targetMm - start.dMm) * .27;
    }
  }
  failure?.(rejection, index, index >= driveTicks);
  if (metrics) metrics.roadRejections++;
  return null;
}

const integer = (value: number, min: number, max: number) =>
  Number.isSafeInteger(value) && value >= min && value <= max;

export function createPhysicalHeat(track: PhysicalTrack, input: HeatSetup, initialGrip?: ReadonlyMap<string, number>): PhysicalHeat {
  const road = prepareHeatRoad(track);
  const distance = FULL_HEAT_DISTANCES[track.geometry.id as keyof typeof FULL_HEAT_DISTANCES];
  const distanceValid = input.endurance === undefined ? integer(input.laps, 1, 25)
    : !!distance && input.endurance === distance.id && input.laps === distance.laps;
  if (!integer(input.seed, 0, 0xffffffff) || !distanceValid ||
    !Array.isArray(input.vehicles) || input.vehicles.length < 1 || input.vehicles.length > 22) {
    throw new Error("Invalid heat setup");
  }
  const vehicles = [...input.vehicles].sort((a, b) => b.initial.sMm - a.initial.sMm || b.initial.dMm - a.initial.dMm)
    .map(car => {
      const p = car.initial;
      if (typeof car.id !== "string" || car.id.length === 0 || car.id.length > 80 ||
        !integer(car.powerPpm, 800_000, 1_200_000) || !integer(car.throttlePpm, 800_000, 1_000_000) ||
        typeof car.canDefend !== "boolean" ||
        !integer(p.sMm, -450_000, road.lapMm - 1) || !integer(p.dMm, -5000, 5000) ||
        !integer(p.speedMmps, 0, 90_000) || !integer(p.slopePpm, -64_000, 64_000)) throw new Error("Invalid heat vehicle");
      return { id: car.id, powerPpm: car.powerPpm, throttlePpm: car.throttlePpm, canDefend: car.canDefend,
        initial: { sMm: p.sMm, dMm: p.dMm, speedMmps: p.speedMmps, slopePpm: p.slopePpm } };
    });
  if (new Set(vehicles.map(v => v.id)).size !== vehicles.length) throw new Error("Duplicate heat driver");
  const drivers = vehicles.map((v, i): HeatDriver => {
    const gripPpm = initialGrip?.get(v.id);
    const plan = rollout(road, gripPpm === undefined ? v : { ...v, gripPpm }, v.initial, [], 0, "yield", v.initial.dMm, undefined, 0);
    if (!plan) throw new Error(`No physical stop plan for grid position ${i}`);
    return { pose: v.initial, plan, accelerationMmps2: 0, crossedLaps: 0, finishUs: null, target: null };
  });
  const clear: number[] = [];
  for (let i = 0; i < drivers.length; i++) {
    const a = drivers[i];
    for (let j = i + 1; j < drivers.length; j++) {
      const b = drivers[j];
      if (!compatible(road, a.plan, b.plan, 0)) throw new Error("Initial grid lacks compatible stop trajectories");
      clear.push(clearOrder(a.pose, b.pose, heatFootprint(road, a.pose)!.halfS + heatFootprint(road, b.pose)!.halfS));
    }
  }
  return { road, setup: { seed: input.seed, laps: input.laps, vehicles,
    ...(input.endurance && { endurance: input.endurance }) }, drivers, tick: 0, clear, events: [] };
}

function clearOrder(a: HeatPose, b: HeatPose, length: number) {
  const gap = a.sMm - b.sMm;
  return Math.abs(gap) > length + LONGITUDINAL_PAD_MM ? Math.sign(gap) : 0;
}

export interface CandidateAudit {
  intent: PlannerIntent;
  offsetMm: number;
  result: "preview" | "target-spacing" | "road" | "lower-score" | "occupied" | "compatible";
  reason?: string;
  forecastAt?: number;
  stopTail?: boolean;
  conflictSlot?: number;
  forecast?: HeatPose;
}

export interface DecisionAudit {
  readonly slot: number;
  readonly rival: number;
  readonly opportunity: boolean;
  readonly candidates: readonly CandidateAudit[];
  readonly selected: HeatPlan;
  readonly revised: boolean;
  readonly joint?: boolean;
}

export type HeatAudit = (decision: DecisionAudit) => void;
export type HeatAdmission = (slot: number, plan: HeatPlan) => boolean;
export type AttackFallback = (slot: number, plan: HeatPlan, driveTicks: number) => HeatPlan | null;

export function tacticalPlans(run: PhysicalHeat, slot: number, plans: readonly HeatPlan[], metrics?: HeatMetrics,
  audit?: HeatAudit, tactics: boolean | "no-defense" = true, admit?: HeatAdmission, attackFallback?: AttackFallback): HeatRevision {
  const { road, tick, drivers, setup: { vehicles } } = run;
  const { pose, plan, target: priorTarget } = drivers[slot];
  const car = vehicles[slot];
  const competitive = Boolean(car.energy?.competitiveRacecraft);
  const opponents: Neighbor[] = [];
  let ahead: Neighbor | null = null, aheadGap = Infinity;
  let threat: Neighbor | null = null;
  let alongsidePeer = false;
  for (let i = 0; i < plans.length; i++) {
    if (i === slot || plans[i].withdrawn) continue;
    const p = drivers[i].pose;
    const s = localPlannerStation(road.track, pose.sMm, p.sMm, NEIGHBOR_MM);
    if (s === null) continue;
    const gap = s - pose.sMm;
    const other = { slot: i, plan: plans[i] };
    opponents.push(other);
    if (competitive && Math.abs(gap) < 7600 && Math.abs(p.dMm - pose.dMm) >= 1700) alongsidePeer = true;
    if (gap > 0 && gap < aheadGap && gap < (car.energy?.tacticalStint ? Math.max(55000, Math.min(110000, pose.speedMmps * 1.3)) : 55000) && Math.abs(p.dMm - pose.dMm) < 2450) {
      ahead = other;
      aheadGap = gap;
    }
    if (gap < -6500 && gap > -33_000 && p.speedMmps > pose.speedMmps + (competitive ? 1600 : 2200) &&
      Math.abs(p.dMm - pose.dMm) > (competitive ? 850 : 1000)) threat = other;
  }
  if (run.control?.external) opponents.push({ slot: -1, plan: run.control.external });
  let rivalRef = ahead;
  let rivalGap = aheadGap;
  if (competitive && priorTarget !== null && drivers[priorTarget].finishUs === null && !plans[priorTarget].withdrawn) {
    const priorS = localPlannerStation(road.track, pose.sMm, drivers[priorTarget].pose.sMm, NEIGHBOR_MM);
    const priorGap = priorS === null ? Infinity : priorS - pose.sMm;
    if (priorGap > -7500 && priorGap < 46_000 && (!ahead || ahead.slot === priorTarget || priorGap < aheadGap + 8000)) {
      rivalRef = { slot: priorTarget, plan: plans[priorTarget] };
      rivalGap = priorGap;
    }
  }
  const k = samplePhysicalTrack(road.track, pose.sMm + 12_000).curvatureE8;
  const baseTargets = tacticalTargets({ stationMm: pose.sMm, lateralMm: pose.dMm, speedMmps: pose.speedMmps,
    lateralMmps: Math.round(pose.speedMmps * pose.slopePpm / 1e6) },
  { startMm: 0, halfWidthMm: 1, speedLimitMmps: 1, inside: k < 0 ? -1 : 1 },
  0, Math.abs(pose.dMm) > 1200, car.canDefend && threat !== null && Math.abs(pose.dMm) < (competitive ? 900 : 700));
  const targets = competitive && alongsidePeer && priorTarget === null && Math.abs(pose.dMm) > 650
    ? [baseTargets[0], { intent: "close" as const, targetMm: Math.round(clamp(pose.dMm, -3000, 3000)) }, ...baseTargets.slice(1)]
    : baseTargets;
  let best: HeatPlan | null = null;
  let followingPlan: HeatPlan | null = null;
  let attackTarget: number | null = null;
  let attackRoadDenied = false, attackOccupied = false;
  const ownSolver = competitive ? competitiveSolver(road, car.gripPpm ?? 1_000_000) : road.solver;
  const chasing = rivalRef !== null && pose.speedMmps > 12_000 &&
    (rivalGap < (car.energy?.considersExit ? 48_000 : car.energy?.slipstream ? 33_000 : 21_000) ||
      pose.speedMmps > drivers[rivalRef.slot].pose.speedMmps + 1100);
  const logs: CandidateAudit[] | undefined = audit && [];
  for (let target of targets) {
    const { intent } = target;
    const attack = intent.startsWith("attack");
    const defend = intent.startsWith("defend");
    if (!tactics && (attack || defend)) continue;
    if (tactics === "no-defense" && defend) continue;
    if ((attack && !chasing && priorTarget === null && !plan.intent.startsWith("attack")) ||
      (defend && !threat) || (intent === "close" && !rivalRef && !(competitive && alongsidePeer && target.targetMm !== 0)) ||
      (intent === "abort" && !plan.intent.startsWith("attack"))) continue;
    // In the new model the rollout tests the whole road, including the stop
    // tail. Sample where the driver would actually begin moving out of line.
    const alreadyDisplaced = competitive && attack && rivalRef !== null && priorTarget === rivalRef.slot &&
      Math.abs(pose.dMm - drivers[rivalRef.slot].pose.dMm) >= 1800;
    const previewDistance = alreadyDisplaced
      ? pose.speedMmps * .48 + 14_000
      : attack && car.energy?.slipstream
        ? pose.speedMmps * .8 + 18_000 : pose.speedMmps * 1.5 + 60_000;
    const previewStation = pose.sMm + previewDistance;
    let preview = (attack || defend) ? heatOffsetLimit(road, previewStation) : Infinity;
    if (attack && car.energy?.considersExit)
      preview = Math.max(preview, heatOffsetLimit(road, previewStation + pose.speedMmps * .6));
    const attackRival = competitive ? rivalRef : ahead;
    if (attack && car.energy?.strategyPace && attackRival) {
      // Place the candidate relative to the rival in the usable road strip.
      // The rollout, swept body, stop tail and exit admission still decide.
      const side = Math.sign(target.targetMm);
      const rivalD = drivers[attackRival.slot].pose.dMm;
      const minSpacing = competitive ? 2225 : 2250;
      const originalLaneFits = preview >= 3.2 && (target.targetMm - rivalD) * side >= minSpacing;
      const desired = car.energy.pursuit && originalLaneFits ? target.targetMm : rivalD + side * 2550;
      const offset = Math.round(clamp(desired, -preview * 1000, preview * 1000));
      if ((offset - rivalD) * side < minSpacing) {
        logs?.push({ intent, offsetMm: offset, result: "preview" });
        continue;
      }
      target = { ...target, targetMm: offset };
    } else if ((attack || defend) && preview < 3.2) {
      if (attack) attackRoadDenied = true;
      logs?.push({ intent, offsetMm: target.targetMm, result: "preview" });
      continue;
    }
    if (attack && attackRival && Math.abs(target.targetMm - drivers[attackRival.slot].pose.dMm) < (competitive ? 2225 : 2250)) {
      logs?.push({ intent, offsetMm: target.targetMm, result: "target-spacing" });
      continue;
    }
    const entry: CandidateAudit | undefined = logs && { intent, offsetMm: target.targetMm, result: "road" };
    if (entry) logs?.push(entry);
    const candidate = rollout(road, car, pose, opponents, tick, intent, target.targetMm, metrics, DRIVE_TICKS, false,
      entry && ((reason, forecastAt, stopTail) => Object.assign(entry, { reason, forecastAt, stopTail })));
    if (!candidate) {
      if (attack) attackRoadDenied = true;
      continue;
    }
    let exitGainS = 0;
    let approachOnly = false;
    let tacticalBonus = 0;
    if (attack && car.energy?.pursuit && attackRival && (competitive || priorTarget === null)) {
      const end = poseAt(candidate, tick + DRIVE_TICKS);
      const peer = drivers[attackRival.slot].pose;
      const activeGap = competitive ? rivalGap : aheadGap;
      const rivalSolver = competitive
        ? competitiveSolver(road, vehicles[attackRival.slot].gripPpm ?? 1_000_000)
        : road.solver;
      // A rival's retained brake-to-rest tail is a contingency, not evidence
      // that it intends to park. Compare against its continuing road speed too.
      const horizonS = DRIVE_TICKS / 10;
      const rivalEnd = poseAt(attackRival.plan, tick + DRIVE_TICKS);
      const nominalEndSpeed = car.energy.slipstream
        ? Math.min(peer.speedMmps, 900 * reachableSpeedAt(rivalSolver, (peer.sMm + peer.speedMmps * horizonS) / 1000))
        : peer.speedMmps;
      const midSpeed = car.energy.continuousRacecraft
        ? Math.min(peer.speedMmps, 900 * reachableSpeedAt(rivalSolver, (peer.sMm + peer.speedMmps * horizonS / 2) / 1000))
        : (peer.speedMmps + nominalEndSpeed) * .5;
      const rivalTravel = Math.max(rivalEnd.sMm - peer.sMm, midSpeed * horizonS);
      const gapAtEnd = activeGap + rivalTravel - (end.sMm - pose.sMm);
      const closing = end.speedMmps - Math.max(nominalEndSpeed, rivalEnd.speedMmps);
      const minLatSep = competitive ? 2225 : 2250;
      const committedSide = competitive && priorTarget === attackRival.slot
        ? (Math.sign(plan.targetMm - peer.dMm) || Math.sign(pose.dMm - peer.dMm)) : 0;
      const continuingAttack = committedSide !== 0 && Math.sign(target.targetMm - peer.dMm) === committedSide;
      const horizonCanClose = competitive
        ? (gapAtEnd <= HEAT_LENGTH_M * 1000 + Math.max(0, closing) * (continuingAttack ? horizonS * 1.4 : horizonS * 1.1) &&
          (continuingAttack || gapAtEnd <= 6000 || closing >= 900))
        : (gapAtEnd <= HEAT_LENGTH_M * 1000 + Math.max(0, closing) * horizonS);
      const gainsOnFollowing = car.energy.continuousRacecraft && best &&
        end.sMm > poseAt(best, tick + DRIVE_TICKS).sMm + (competitive ? 550 : 750) && closing > (competitive ? 900 : 1000) &&
        Math.abs(end.dMm - rivalEnd.dMm) >= minLatSep;
      const preparesExit = car.energy.considersExit && best && gapAtEnd < activeGap &&
        closing > (competitive ? 800 : 900) && end.speedMmps > poseAt(best, tick + DRIVE_TICKS).speedMmps + (competitive ? 750 : 900) &&
        Math.abs(end.dMm - rivalEnd.dMm) >= minLatSep && gapAtEnd < 6500 + closing * (competitive ? 4.5 : 4.2);
      const achievesOverlap = competitive && Math.abs(end.dMm - rivalEnd.dMm) >= minLatSep &&
        gapAtEnd <= HEAT_LENGTH_M * 1000 + 750 && (gapAtEnd < activeGap - 850 || activeGap <= HEAT_LENGTH_M * 1000 + 1400);
      const tooFarToCommit = (!horizonCanClose || (gapAtEnd >= activeGap && !gainsOnFollowing)) && !preparesExit && !achievesOverlap;
      if (tooFarToCommit || car.energy.rollingApproach || (competitive && continuingAttack)) {
        if (car.energy.predictiveExit && followingPlan && activeGap <= 45000 &&
          Math.abs(end.dMm - rivalEnd.dMm) >= minLatSep && (gapAtEnd < activeGap || continuingAttack)) {
          let gate = competitive ? competitiveNextCornerExit(road, pose.sMm) : nextCornerExit(road, pose.sMm);
          // On an open straight, compare at the end of the next second of
          // acceleration. The candidate must actually catch the rival there.
          if (gate === null && car.energy.tacticalStint && closing > 0 && nominalEndSpeed >= peer.speedMmps) {
            gate = end.sMm + Math.min(competitive ? 120_000 : 100_000, Math.round(end.speedMmps * (competitive ? 1.25 : 1)));
          }
          if (gate !== null && gate > peer.sMm && (gate > end.sMm || car.energy.rollingApproach || competitive) && heatOffsetLimit(road, gate) >= 2.25) {
            const extrapRange = competitive ? 205 : 135;
            const followingTime = arrivalEstimate(road, pose, followingPlan.spans, gate, ownSolver, extrapRange);
            const attackingTime = arrivalEstimate(road, pose, candidate.spans, gate, ownSolver, extrapRange);
            const minGain = competitive ? .055 : MIN_APPROACH_GAIN_S;
            if (followingTime !== null && attackingTime !== null && followingTime - attackingTime >= minGain) {
              const acceleration = clamp(drivers[attackRival.slot].accelerationMmps2 / 1000, -7, 5);
              const rivalTime = extrapolateToGate(road, peer, gate, acceleration, competitive ? 310 : 275, rivalSolver);
              const oneCarTime = (HEAT_LENGTH_M + (competitive ? 1.6 : 0)) / Math.max(12, end.speedMmps / 1000);
              if (rivalTime !== null && attackingTime <= rivalTime + oneCarTime)
                exitGainS = Math.min(competitive ? .42 : .4, followingTime - attackingTime);
              // Reward a near-centre approach only when the time gain
              // persists beyond the exit, even if overlap is still out of reach.
              if (car.energy.rollingApproach && Math.abs(pose.dMm) < 700 &&
                heatOffsetLimit(road, gate + 30_000) >= 2.25) {
                const followingDownstream = arrivalEstimate(road, pose, followingPlan.spans, gate + 30_000, ownSolver, extrapRange);
                const attackingDownstream = arrivalEstimate(road, pose, candidate.spans, gate + 30_000, ownSolver, extrapRange);
                if (followingDownstream !== null && attackingDownstream !== null &&
                  followingDownstream - attackingDownstream >= minGain) {
                  const downstreamGain = Math.min(competitive ? .32 : .3,
                    followingDownstream - attackingDownstream, followingTime - attackingTime);
                  exitGainS = competitive ? Math.max(exitGainS, downstreamGain) : downstreamGain;
                  if (!competitive || activeGap > 30_000) approachOnly = true;
                }
              }
            }
          }
        }
        if (competitive && continuingAttack) {
          const viableContinuation = activeGap <= 8200 || achievesOverlap || gapAtEnd < activeGap - 200 || closing > 200 || exitGainS > 0;
          if (!viableContinuation) {
            if (entry) Object.assign(entry, { result: "lower-score", reason: "insufficient-closing" });
            continue;
          }
        } else if (tooFarToCommit && !exitGainS) {
          if (entry) Object.assign(entry, { result: "lower-score", reason: "insufficient-closing" });
          continue;
        }
      }
      if (competitive) {
        if (continuingAttack) tacticalBonus += 1650;
        if (followingPlan && (continuingAttack || achievesOverlap || closing >= 900) &&
          (followingPlan.spans.some(sp => sp.trafficLimited) || activeGap < 15_500)) {
          const followEnd = poseAt(followingPlan, tick + DRIVE_TICKS);
          tacticalBonus += (achievesOverlap ? 850 : 0) +
            Math.max(0, Math.min(900, Math.round((end.speedMmps - followEnd.speedMmps) * .36)));
        }
      }
    }
    const covering = defend && threat && Math.sign(target.targetMm) === Math.sign(drivers[threat.slot].pose.dMm);
    let next = covering ? { ...candidate, score: candidate.score + 1800 } : candidate;
    if (exitGainS || tacticalBonus) next = { ...next, score: next.score + exitGainS * pose.speedMmps + tacticalBonus };
    if (entry) entry.forecast = poseAt(next, tick + DRIVE_TICKS);
    if (best && next.score <= best.score) {
      if (entry) entry.result = "lower-score";
      continue;
    }
    if (admit && !admit(slot, next)) {
      const repaired = attack && attackFallback?.(slot, next, DRIVE_TICKS);
      if (!repaired || !admit(slot, repaired)) {
        if (entry) Object.assign(entry, { result: "road", reason: "exit-unreserved" });
        if (attack) attackRoadDenied = true;
        continue;
      }
      next = repaired;
    }
    const checkPair = car.energy?.deadlockRecovery ? restartCompatible : compatible;
    const blocker = opponents.find(other => !checkPair(road, next, other.plan, tick, metrics, competitive));
    if (blocker) {
      if (entry) Object.assign(entry, { result: "occupied", conflictSlot: blocker.slot });
      if (attack) attackOccupied = true;
      if (metrics) metrics.occupancyRejections++;
      continue;
    }
    if (entry) entry.result = "compatible";
    best = approachOnly ? { ...next, intent: "close" } : next;
    if ((intent === "follow" || intent === "close") && target.targetMm === 0) followingPlan = next;
    attackTarget = attack && !approachOnly
      ? (competitive ? attackRival?.slot ?? priorTarget ?? null : priorTarget ?? ahead?.slot ?? null)
      : null;
  }
  if (car.energy?.considersExit && tactics && Math.abs(pose.dMm) > 1250 && (!best || best.intent === "yield")) {
    // On completing an overtake the centre may remain occupied. Let the
    // driver continue at racing speed in the existing lane while the taper,
    // swept checks and the braking reservation still allow that route.
    let hold = rollout(road, car, pose, opponents, tick, "close", pose.dMm, metrics);
    if (hold && admit && !admit(slot, hold)) hold = attackFallback?.(slot, hold, DRIVE_TICKS) ?? null;
    const availableHold = hold;
    const checkPair = car.energy?.deadlockRecovery ? restartCompatible : compatible;
    if (availableHold && (!best || availableHold.score > best.score) && (!admit || admit(slot, availableHold)) &&
      opponents.every(other => checkPair(road, availableHold, other.plan, tick, metrics, competitive))) {
      best = availableHold;
      attackTarget = null;
    }
  }
  if (!best || best.score < 2500) {
    const checkYield = car.energy?.deadlockRecovery ? restartCompatible : compatible;
    for (const target of [0, pose.dMm]) {
      const crawl = rollout(road, car, pose, opponents, tick, "yield", target, metrics, 8,
        target === 0 && pose.speedMmps <= 8000);
      if (crawl && (!best || crawl.score > best.score) && (!admit || admit(slot, crawl)) &&
        opponents.every(other => checkYield(road, crawl, other.plan, tick, metrics, competitive))) {
        best = crawl;
        attackTarget = null;
      }
    }
    // An emergency crawl can help a stationary car, but a moving RC.6C car
    // must retain its previously reserved stop before creating a blocked pair.
    if (!best && car.energy?.deadlockRecovery && (!competitive || pose.speedMmps < 100)) {
      for (const target of [0, pose.dMm]) {
        const crawl = rollout(road, car, pose, opponents, tick, "yield", target, metrics, 8,
          target === 0 && pose.speedMmps <= 8000);
        if (crawl && (!best || crawl.score > best.score) && (!admit || admit(slot, crawl)) &&
          opponents.every(other => compatible(road, crawl, other.plan, tick, metrics))) {
          best = crawl;
          attackTarget = null;
        }
      }
    }
  }
  if (!best && metrics) metrics.carriedPlans++;
  if (priorTarget !== null && (!run.control || tactics)) {
    const rival = drivers[priorTarget].pose;
    const gap = signedTrackGap(road.track, pose.sMm, rival.sMm);
    // A lane change can leave following range before either car has fully
    // cleared. Keep the same rival while that physical interaction persists.
    if (!best || (gap > -10_000 && gap < 48_000 && Math.abs(pose.dMm - rival.dMm) > 1100)) attackTarget = priorTarget;
  }
  const reason: HeatEvent["reason"] = attackOccupied ? "reserved-occupancy"
    : attackRoadDenied ? "road-or-braking" : "returned-to-follow";
  const rival = priorTarget ?? ahead?.slot;
  if (audit && rival !== undefined) audit({ slot, rival, opportunity: chasing, candidates: logs!,
    selected: best ?? plan, revised: best !== null });
  return { plan: best ?? plan, target: attackTarget, reason,
    defended: best?.intent.startsWith("defend") ? (threat?.slot ?? null) : null };
}

export interface HeatRevision {
  readonly plan: HeatPlan;
  readonly target: number | null;
  readonly reason: HeatEvent["reason"];
  readonly defended: number | null;
}

export type HeatCoordinator = (run: PhysicalHeat, retained: readonly HeatPlan[], metrics?: HeatMetrics, audit?: HeatAudit)
  => readonly (HeatRevision | undefined)[];

export function advancePhysicalHeat(run: PhysicalHeat, metrics?: HeatMetrics, audit?: HeatAudit,
  coordinator?: HeatCoordinator): PhysicalHeat {
  const { road, setup, drivers, tick } = run;
  if (drivers.every(x => x.finishUs !== null)) return run;
  if (tick >= heatTickLimit(setup)) throw new Error("Heat failed to complete before tick bound");
  const plans = drivers.map(d => d.plan);
  const targets = drivers.map(d => d.target);
  const events: HeatEvent[] = [];
  const record = (slot: number, target: number, action: HeatEvent["action"], reason?: HeatEvent["reason"]) => {
    if (drivers[slot].finishUs === null && drivers[target].finishUs === null) {
      events.push({ tick: tick + 1, driver: setup.vehicles[slot].id, rival: setup.vehicles[target].id,
        action, ...(reason ? { reason } : {}) });
    }
  };
  const priority = drivers.map((_, i) => i).sort((i, j) =>
    drivers[j].pose.sMm - drivers[i].pose.sMm ||
    (tick % 2 === 0 ? 1 : -1) * (drivers[j].pose.dMm - drivers[i].pose.dMm));
  const revisedPlans = coordinator?.(run, plans, metrics, audit);
  for (const i of priority) {
    if (!revisedPlans && tick !== 0 && (tick + i) % REPLAN_TICKS !== 0) continue;
    const revised = revisedPlans ? revisedPlans[i] : tacticalPlans(run, i, plans, metrics, audit);
    if (!revised) continue;
    if (revised.target !== targets[i]) {
      if (targets[i] !== null) record(i, targets[i]!, "abort", revised.reason);
      if (revised.target !== null) record(i, revised.target, "attack");
    }
    if (revised.defended !== null && !plans[i].intent.startsWith("defend")) {
      record(i, revised.defended, "defend");
    }
    plans[i] = revised.plan;
    targets[i] = revised.target;
  }
  const goal = setup.laps * road.lapMm;
  const after = drivers.map((driver, i): HeatDriver => {
    const executed = edgeAt(plans[i], tick);
    const pose = executed.end;
    const next = pose.sMm;
    const finishUs = driver.finishUs ?? (next >= goal
      ? tick * 100_000 + Math.round((goal - driver.pose.sMm) / (next - driver.pose.sMm) * 100_000) : null);
    return { pose, plan: plans[i], accelerationMmps2: executed.aMmps2,
      crossedLaps: setup.endurance && driver.finishUs !== null ? driver.crossedLaps
        : clamp(Math.floor(next / road.lapMm), 0, setup.laps), finishUs, target: targets[i] };
  });
  const clear = [...run.clear];
  let pair = 0;
  for (let i = 0; i < after.length; i++) {
    for (let j = i + 1; j < after.length; j++, pair++) {
      const a = edgeAt(plans[i], tick), b = edgeAt(plans[j], tick);
      const order = clearOrder(a.end, b.end, a.halfS + b.halfS);
      if (!order) continue;
      if (clear[pair] && clear[pair] !== order) {
        const [passer, passed] = order > 0 ? [i, j] : [j, i];
        record(passer, passed, "pass");
        if (after[passer].target === passed) after[passer] = { ...after[passer], target: null };
      }
      clear[pair] = order;
    }
  }
  return { ...run, tick: tick + 1, drivers: after, clear, events: events.length ? [...run.events, ...events] : run.events };
}

export function heatClassification(run: PhysicalHeat) {
  return run.drivers.map((driver, i) => ({ id: run.setup.vehicles[i].id, sMm: driver.pose.sMm,
    finishUs: driver.finishUs, laps: driver.crossedLaps }))
    .sort((a, b) => (a.finishUs ?? Infinity) - (b.finishUs ?? Infinity) || b.sMm - a.sMm);
}

export function saveHeat(run: PhysicalHeat) {
  return JSON.stringify({ version: PHYSICAL_HEAT_VERSION, geometryHash: run.road.track.sha256, setup: run.setup,
    tick: run.tick, drivers: run.drivers, clear: run.clear, events: run.events });
}

export function restoreHeat(track: PhysicalTrack, json: string) {
  if (json.length > 2_000_000) throw new Error("Heat checkpoint size exceeded");
  const data = JSON.parse(json);
  if (data?.version !== PHYSICAL_HEAT_VERSION || data.geometryHash !== track.sha256 ||
    !integer(data.tick, 0, LEGACY_HEAT_TICK_LIMIT)) throw new Error("Incompatible heat checkpoint");
  let run = createPhysicalHeat(track, data.setup);
  while (run.tick < data.tick) {
    const next = advancePhysicalHeat(run);
    if (next === run) throw new Error("Heat checkpoint extends past completion");
    run = next;
  }
  if (saveHeat(run) !== JSON.stringify(data)) throw new Error("Heat checkpoint mismatch");
  return run;
}
