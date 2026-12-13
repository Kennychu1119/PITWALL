import { DYNAMICS_TICK_MS } from "./solo-dynamics.ts";

export const PLANNING_TICKS = 30;
export const TICKS_PER_SECOND = 1000 / DYNAMICS_TICK_MS;
export const MAX_LATERAL_SPEED = 3_000;
export const LATERAL_ACCEL = 6_000;
export const TRACK_EDGE_PAD_MM = 100;
export const LONGITUDINAL_PAD_MM = 550;
export const LATERAL_PAD_MM = 325;
const STRIDE = 4;
const LANE_OFFSET_MM = 3_000;

export type PlannerPace = "PUSH" | "BALANCED" | "MANAGE";
export type PlannerIntent = "follow" | "close" | "attack-left" | "attack-right" |
  "defend-inside" | "defend-outside" | "yield" | "abort";

export interface RoadSection {
  readonly startMm: number;
  readonly halfWidthMm: number;
  readonly speedLimitMmps: number;
  readonly inside: -1 | 1;
}

export interface PlannerPose {
  readonly stationMm: number;
  readonly lateralMm: number;
  readonly speedMmps: number;
  readonly lateralMmps: number;
}

export interface PlannerVehicle {
  readonly slot: number;
  readonly initial: PlannerPose;
  readonly pace: PlannerPace;
  readonly cruiseMmps: number;
  readonly driveMmps2: number;
  readonly brakeMmps2: number;
  readonly lengthMm: number;
  readonly widthMm: number;
  readonly canDefend: boolean;
}

export interface MotionPath {
  readonly intent: PlannerIntent;
  readonly targetMm: number;
  readonly points: Float64Array;
  readonly roadLegal: boolean;
  readonly score: number;
  readonly fromMm: number;
  readonly toMm: number;
  readonly minLateralMm: number;
  readonly maxLateralMm: number;
}

interface IntentTarget {
  readonly intent: PlannerIntent;
  readonly targetMm: number;
}

export const station = (path: MotionPath, tick: number): number => path.points[tick * STRIDE];
export const lateral = (path: MotionPath, tick: number): number => path.points[tick * STRIDE + 1];
export const speed = (path: MotionPath, tick: number): number => path.points[tick * STRIDE + 2];

export function poseAt(path: MotionPath, tick: number): PlannerPose {
  return { stationMm: station(path, tick), lateralMm: lateral(path, tick),
    speedMmps: speed(path, tick), lateralMmps: path.points[tick * STRIDE + 3] };
}

export const clamp = (x: number, low: number, high: number): number => Math.max(low, Math.min(high, x));
const halfLength = (vehicle: PlannerVehicle) => Math.ceil(vehicle.lengthMm / 2);
const halfWidth = (vehicle: PlannerVehicle) => Math.ceil(vehicle.widthMm / 2);
export const longitudinalPad = (a: PlannerVehicle, b: PlannerVehicle) =>
  Math.ceil((a.lengthMm + b.lengthMm) / 2) + LONGITUDINAL_PAD_MM;

export function sectionIndex(road: readonly RoadSection[], s: number): number {
  let low = 0, high = road.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >>> 1;
    if (road[mid].startMm <= s) low = mid;
    else high = mid - 1;
  }
  return low;
}

export function tacticalTargets(
  pose: PlannerPose, track: RoadSection, lastTarget: number, committed: boolean, canDefend: boolean,
): readonly IntentTarget[] {
  // One offset layer per side. Successive 100 ms edges carry longitudinal and
  // lateral velocity rather than attaching cars directly to a lane.
  return [
    { intent: "follow", targetMm: lastTarget },
    { intent: "close", targetMm: lastTarget },
    { intent: "attack-left", targetMm: LANE_OFFSET_MM },
    { intent: "attack-right", targetMm: -LANE_OFFSET_MM },
    ...(canDefend ? [
      { intent: "defend-inside" as const, targetMm: track.inside * LANE_OFFSET_MM },
      { intent: "defend-outside" as const, targetMm: -track.inside * LANE_OFFSET_MM },
    ] : []),
    { intent: "yield", targetMm: pose.lateralMm },
    ...(committed ? [{ intent: "abort" as const, targetMm: 0 }] : []),
  ];
}

export function paceTarget(vehicle: PlannerVehicle, pace: PlannerPace): number {
  const delta = pace === "PUSH" ? 1200 : pace === "MANAGE" ? -1200 : 0;
  return vehicle.cruiseMmps + delta;
}

/** Road limits apply over the entire swept body, including an interior width
 * change between knots. Lower speed sections are previewed upstream. */
function roadTarget(road: readonly RoadSection[], vehicle: PlannerVehicle, s: number, v: number) {
  const leadingEdge = s + halfLength(vehicle) + 20 + Math.ceil(v / TICKS_PER_SECOND);
  let index = sectionIndex(road, leadingEdge);
  let limit = road[index].speedLimitMmps;
  const fullStop = v * v / (2 * vehicle.brakeMmps2 * 0.72);
  while (++index < road.length && road[index].startMm <= leadingEdge + fullStop) {
    const section = road[index];
    limit = Math.min(limit, Math.floor(Math.sqrt(section.speedLimitMmps ** 2 +
      2 * vehicle.brakeMmps2 * 0.72 * (section.startMm - leadingEdge))));
  }
  return limit;
}

export function spanWithinRoad(road: readonly RoadSection[], vehicle: PlannerVehicle,
  s: number, nextS: number, d: number, nextD: number, v: number, nextV: number): boolean {
  if (nextS < s) return false;
  const from = s - halfLength(vehicle) - 20;
  const to = nextS + halfLength(vehicle) + 20;
  const width = Math.max(Math.abs(d), Math.abs(nextD)) + halfWidth(vehicle) + TRACK_EDGE_PAD_MM;
  for (let i = sectionIndex(road, from); i < road.length && road[i].startMm <= to; i++) {
    if (width > road[i].halfWidthMm || Math.max(v, nextV) > road[i].speedLimitMmps) return false;
  }
  return true;
}

function followingTarget(vehicle: PlannerVehicle, neighbours: readonly Prediction[], s: number, d: number,
  nextD: number, v: number, tick: number, assertive: boolean) {
  let limit = Infinity;
  for (const other of neighbours) {
    const gap = station(other.path, tick) - s;
    if (gap <= 0 || gap > 40_000) continue;
    const otherD = lateral(other.path, tick);
    const width = Math.ceil((other.vehicle.widthMm + vehicle.widthMm) / 2) + LATERAL_PAD_MM;
    const front = longitudinalPad(vehicle, other.vehicle);
    // Start from a projected line, with close-range protection for cars whose
    // lateral sweep has not finished separating them.
    if (Math.abs(nextD - otherD) > width &&
        (Math.abs(d - otherD) > width || gap > front + 3500)) continue;
    const otherSpeed = speed(other.path, tick);
    const reserve = front + (assertive ? 700 : Math.max(1800, Math.floor(v * .052)));
    limit = Math.min(limit, Math.max(0, otherSpeed + Math.floor((gap - reserve) * 1.25)));
  }
  return limit;
}

export interface Prediction {
  readonly vehicle: PlannerVehicle;
  readonly path: MotionPath;
}

export function rollout(
  road: readonly RoadSection[], vehicle: PlannerVehicle, start: PlannerPose, pace: PlannerPace,
  action: IntentTarget, tailEnd: number, neighbours: readonly Prediction[], stopNow = false,
): MotionPath {
  let { stationMm: s, lateralMm: d, speedMmps: v, lateralMmps: u } = start;
  let minLateralMm = d, maxLateralMm = d, roadLegal = true;
  const points = new Float64Array((tailEnd + 1) * STRIDE);
  let tacticalDistance = 0, tacticalSpeed = 0;
  let lateralCost = 0, brakingCost = 0;
  const targetSpeed = paceTarget(vehicle, pace);
  for (let tick = 0; tick <= tailEnd; tick++) {
    const offset = tick * STRIDE;
    points[offset] = s; points[offset + 1] = d; points[offset + 2] = v; points[offset + 3] = u;
    if (tick === tailEnd) break;
    const braking = stopNow || tick >= PLANNING_TICKS;
    const error = action.targetMm - d;
    const requestedRate = braking || Math.abs(error) <= 2 ? 0 : clamp(error * 3, -MAX_LATERAL_SPEED, MAX_LATERAL_SPEED);
    const lateralDelta = LATERAL_ACCEL / TICKS_PER_SECOND;
    const previewRate = u + clamp(clamp(requestedRate, -Math.floor(v / 5), Math.floor(v / 5)) - u,
      -lateralDelta, lateralDelta);
    let requested = 0;
    if (!braking) {
      const nominal = action.intent === "yield" ? Math.max(0, targetSpeed - 8000) : targetSpeed;
      requested = Math.min(nominal, roadTarget(road, vehicle, s, v),
        followingTarget(vehicle, neighbours, s, d,
          // One discrete lateral-velocity lookahead helps stage a lane move.
          d + Math.round((u + previewRate) * 3 / (2 * TICKS_PER_SECOND)), v, tick, action.intent !== "follow"));
    }
    const nextV = Math.max(0, v + clamp(requested - v,
      -Math.floor(vehicle.brakeMmps2 / TICKS_PER_SECOND), Math.floor(vehicle.driveMmps2 / TICKS_PER_SECOND)));
    const lateralSpeedLimit = Math.floor(nextV / 5);
    const nextRate = clamp(requestedRate, -lateralSpeedLimit, lateralSpeedLimit);
    const nextU = u + clamp(nextRate - u, -lateralDelta, lateralDelta);
    const nextD = d + Math.round((u + nextU) / (2 * TICKS_PER_SECOND));
    const nextS = s + Math.round((v + nextV) / (2 * TICKS_PER_SECOND));
    roadLegal &&= spanWithinRoad(road, vehicle, s, nextS, d, nextD, v, nextV);
    if (!braking) {
      tacticalDistance = nextS - start.stationMm;
      tacticalSpeed = nextV;
      lateralCost += Math.abs(nextU - u) / 10;
      brakingCost += Math.max(0, v - nextV) / 10;
    }
    minLateralMm = Math.min(minLateralMm, nextD);
    maxLateralMm = Math.max(maxLateralMm, nextD);
    s = nextS; d = nextD; v = nextV; u = nextU;
  }
  const score = tacticalDistance + Math.round(tacticalSpeed * .28) -
    Math.round(lateralCost + brakingCost) - Math.floor(Math.abs(action.targetMm - start.lateralMm) * .65);
  return { intent: action.intent, targetMm: action.targetMm, points, roadLegal: roadLegal && v === 0 && u === 0,
    score, fromMm: start.stationMm, toMm: s, minLateralMm, maxLateralMm };
}

export function shiftedStop(path: MotionPath): MotionPath {
  const points = new Float64Array(path.points.length);
  points.set(path.points.subarray(STRIDE));
  points.set(path.points.subarray(path.points.length - STRIDE), points.length - STRIDE);
  return { ...path, points, fromMm: points[0] };
}
