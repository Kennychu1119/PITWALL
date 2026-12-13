import { APEX_TOP_SPEED_MPS, brakeAccel, cornerSpeed, dragAccel, driveAccel, lateralAccel } from "./apex-envelope.ts";
import { CURVATURE_SCALE, fingerprintIntegers, wrapStation } from "./circuit-pack.ts";
import { maxSampleCurvature, samplePhysicalTrack, type PhysicalTrack } from "./physical-track.ts";
import { compileReachablePath, REACHABLE_SOLO_VERSION, reachableSpeedAt, type ReachableModel } from "./reachable-solo.ts";
import { hybridFlow, hybridPower, HYBRID_PROFILE, type EnergyFlow, type EnergyForecast } from "./hybrid-energy.ts";

export const HEAT_TICK_SECONDS = 0.1;
export const HEAT_LENGTH_M = 4.9;
export const HEAT_WIDTH_M = 1.9;
export const HEAT_RESERVATION_TICKS = 95;

export interface HeatPose {
  readonly sMm: number;
  readonly dMm: number;
  readonly speedMmps: number;
  readonly slopePpm: number;
}

export interface HeatVehicle {
  readonly id: string;
  readonly powerPpm: number;
  readonly throttlePpm: number;
  readonly gripPpm?: number;
  readonly canDefend: boolean;
  readonly initial: HeatPose;
  readonly energy?: EnergyForecast;
  readonly control?: {
    cap(pose: HeatPose, tick: number): number;
    nominalPower?: number;
    inhibitsDeployment(pose: HeatPose): boolean;
    followsAcrossLanes(pose: HeatPose): boolean;
  };
}

interface RoadCell {
  readonly left: number;
  readonly right: number;
  readonly curvature: number;
}

const BODY_RADIUS_M = Math.hypot(HEAT_LENGTH_M, HEAT_WIDTH_M) / 2;

function footprintWindows(track: PhysicalTrack) {
  const { samples } = track.geometry;
  const single = samples.map((row): RoadCell => ({
    curvature: Math.abs(row[3]) / 1e8, left: row[6]! / 1000, right: row[7]! / 1000,
  }));
  // Power-of-two windows preserve the exact extrema of any swept interval.
  // Two overlapping windows cover a query without walking its sample rows.
  const windows = [single];
  for (let half = 1; half < single.length; half *= 2) {
    const previous = windows[windows.length - 1];
    windows.push(previous.map((first, index) => {
      const second = previous[(index + half) % single.length];
      return {
        curvature: Math.max(first.curvature, second.curvature),
        left: Math.min(first.left, second.left),
        right: Math.min(first.right, second.right),
      };
    }));
  }
  return windows;
}

export function prepareHeatRoad(track: PhysicalTrack) {
  const { geometry } = track;
  if (geometry.boundaryStatus !== "source-consistent") throw new Error("Heat requires source-consistent road edges");
  const stepMm = geometry.lengthMm / geometry.samples.length;
  const lapMm = geometry.lengthMm;
  const road = geometry.samples.map((_, i): RoadCell => {
    // Cover the body behind the anchor and the longest permitted step ahead.
    let left = Infinity, right = Infinity, curvature = 0;
    for (let j = i - Math.ceil(8000 / stepMm); j <= i + Math.ceil(23000 / stepMm); j++) {
      const row = geometry.samples[wrapStation(j, geometry.samples.length)];
      left = Math.min(left, row[6]! / 1000);
      right = Math.min(right, row[7]! / 1000);
      curvature = Math.max(curvature, Math.abs(row[3]) / 1e8);
    }
    return { left, right, curvature };
  });
  // Use the same backwards solver as the solo prototype, with a conservative
  // road tube instead of a single path. This propagates early braking for
  // tighter inside lines and the swept body window.
  const values = road.map(c => c.curvature * 1.72e8);
  const solver = compileReachablePath(geometry.id, track.sha256 + ":heat-tube", lapMm,
    (a, b) => maxSampleCurvature(values, lapMm, a, b));
  // At a tight radius the conservative swept tube can narrow sharply. Taper
  // the usable offset upstream so a stopped backup remains able to merge.
  // Preserve the source edges. Limit offsets further where the steering
  // taper and full-body reserve require a merge.
  const steer = road.map(c => {
    if (c.curvature >= .045) return 0.7;
    const projectedHalfLength = HEAT_LENGTH_M / 2 / (1 - c.curvature * 6);
    const sweptWidth = HEAT_WIDTH_M / 2 + .36 + c.curvature * projectedHalfLength ** 2 / 2;
    return Math.max(.7, Math.min(3.35, Math.min(c.left, c.right) - sweptWidth));
  });
  for (let i = steer.length * 2 - 1; i >= 0; i--) {
    const j = i % steer.length;
    steer[j] = Math.min(steer[j], steer[(j + 1) % steer.length] + stepMm / 1000 * .028);
  }
  return { track, road, stepMm, lapMm, solver, steer, footprintWindows: footprintWindows(track) };
}

export type HeatRoad = ReturnType<typeof prepareHeatRoad>;

const gripSolvers = new WeakMap<HeatRoad, Map<number, HeatRoad["solver"]>>();

function gripSolver(road: HeatRoad, gripPpm: number) {
  if (gripPpm === 1_000_000) return road.solver;
  let byGrip = gripSolvers.get(road);
  if (!byGrip) {
    byGrip = new Map();
    gripSolvers.set(road, byGrip);
  }
  let solver = byGrip.get(gripPpm);
  if (!solver) {
    const values = road.road.map(cell => cell.curvature * 1.72e8);
    solver = compileReachablePath(road.track.geometry.id, road.track.sha256 + ":grip-" + gripPpm, road.lapMm,
      (a, b) => maxSampleCurvature(values, road.lapMm, a, b), undefined, undefined, gripPpm / 1e6);
    byGrip.set(gripPpm, solver);
  }
  return solver;
}

/** RC.6C refines the conservative swept-corridor curvature multiplier (1.72 -> 1.58,
 *  still strictly bounding worst-case legal inside offsets) and removes the
 *  artificial 0.90 factor from the straight-line speed ceiling so straights are
 *  governed by engine/hybrid power, slipstream drag, and APEX_TOP_SPEED_MPS. */
const COMPETITIVE_CEILING_MPS = 92.8;
const COMPETITIVE_TUBE_CURVATURE = 1.58e8;
const competitiveSolvers = new WeakMap<HeatRoad, Map<number, ReachableModel>>();

function compileCompetitiveEnvelope(road: HeatRoad, gripPpm: number): ReachableModel {
  const meshMm = 2000 as const, spanUs = 50_000 as const;
  const lapLengthMm = road.lapMm, grip = gripPpm / 1e6;
  const values = road.road.map(cell => cell.curvature * COMPETITIVE_TUBE_CURVATURE);
  const n = Math.ceil(lapLengthMm / meshMm);
  const curvature = Array.from({ length: n }, (_, i) =>
    maxSampleCurvature(values, lapLengthMm, i * meshMm, Math.min((i + 1) * meshMm, lapLengthMm)) / CURVATURE_SCALE);
  // True physical speed envelope in mm/s: uncapped up to 92.8 m/s on straights,
  // with steering-reserve lateral headroom in corners.
  const trueMmps = curvature.map((k, i) => {
    const cellK = Math.max(k, curvature[(i + n - 1) % n]);
    return Math.floor(1000 * Math.min(COMPETITIVE_CEILING_MPS, .915 * cornerSpeed(cellK, .95 * grip, 105)));
  });
  const steerReserve = 2.6 * grip;
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const next = trueMmps[(i + 1) % n];
      let low = Math.min(trueMmps[i], next);
      let high = trueMmps[i];
      const distance = Math.min(meshMm, lapLengthMm - i * meshMm) / 1000;
      const k = curvature[i];
      while (low < high) {
        const mid = Math.floor((low + high + 1) / 2);
        const fast = Math.min(APEX_TOP_SPEED_MPS, mid / 1000 + .981 * Math.max(1, grip));
        const slow = Math.max(0, next / 1000 - 3.8);
        const load = Math.min(1, (k * fast * fast + steerReserve) / lateralAccel(fast, grip));
        const share = Math.sqrt(1 - load * load);
        const available = brakeAccel(slow, grip) * share * .88;
        const requiredBrake = (mid * mid - next * next) / (2_000_000 * distance);
        if (requiredBrake <= available) low = mid;
        else high = mid - 1;
      }
      trueMmps[i] = low;
    }
  }
  // Store trueMmps / 0.90 so existing 0.90 * reachableSpeedAt(...) callers
  // (heatMotion, tacticalPlans, extrapolateToGate) read the exact true envelope.
  const speedMmps = trueMmps.map(v => Math.floor(v / .90));
  const pathFingerprint = road.track.sha256 + ":rc6c-grip-" + gripPpm;
  const digest = fingerprintIntegers([parseInt(pathFingerprint.slice(0, 8), 16), meshMm, spanUs, ...speedMmps]);
  return Object.freeze({
    version: REACHABLE_SOLO_VERSION,
    circuitId: road.track.geometry.id,
    circuitFingerprint: pathFingerprint,
    lapUm: lapLengthMm * 1000,
    meshMm,
    spanUs,
    fingerprint: `${pathFingerprint}:${digest}`,
    speedMmps: Object.freeze(speedMmps),
    curvature: Object.freeze(curvature),
  });
}

export function competitiveSolver(road: HeatRoad, gripPpm = 1_000_000) {
  let byGrip = competitiveSolvers.get(road);
  if (!byGrip) {
    byGrip = new Map();
    competitiveSolvers.set(road, byGrip);
  }
  let solver = byGrip.get(gripPpm);
  if (!solver) {
    solver = compileCompetitiveEnvelope(road, gripPpm);
    byGrip.set(gripPpm, solver);
  }
  return solver;
}

export interface HeatSpan {
  readonly trafficLimited?: true;
  readonly end: HeatPose;
  readonly aMmps2: number;
  readonly halfS: number;
  readonly halfD: number;
  readonly gripPpm?: number;
  readonly energyFlow?: EnergyFlow;
}

function cellAt(road: HeatRoad, sMm: number) {
  return road.road[Math.min(road.road.length - 1, Math.floor(wrapStation(sMm, road.lapMm) / road.stepMm))];
}

export function heatOffsetLimit(road: HeatRoad, sMm: number) {
  const i = Math.min(road.steer.length - 1, Math.floor(wrapStation(sMm, road.lapMm) / road.stepMm));
  return Math.min(road.steer[i], road.steer[(i + 1) % road.steer.length]);
}

function signedCurvature(road: HeatRoad, sMm: number) {
  const u = wrapStation(sMm, road.lapMm) / road.stepMm;
  const rows = road.track.geometry.samples;
  const i = Math.min(rows.length - 1, Math.floor(u));
  const a = rows[i][3], b = rows[(i + 1) % rows.length][3];
  return (a + (b - a) * (u - i)) / 1e8;
}

export function heatGeometryAt(road: HeatRoad, pose: HeatPose) {
  const p = samplePhysicalTrack(road.track, pose.sMm);
  const metric = 1 - p.curvatureE8 / 1e8 * pose.dMm / 1000;
  return { headingRad: p.headingRad + Math.atan2(pose.slopePpm / 1e6, metric),
    xMm: p.xMm + p.nx * pose.dMm, yMm: p.yMm + p.ny * pose.dMm };
}

function footprint(road: HeatRoad, start: HeatPose, end: HeatPose) {
  const first = Math.floor((start.sMm - 8000) / road.stepMm);
  const last = Math.ceil((end.sMm + 8000) / road.stepMm);
  const samples = road.road.length;
  const span = Math.min(last - first + 1, samples);
  const level = 31 - Math.clz32(span);
  const windows = road.footprintWindows[level];
  const a = windows[wrapStation(first, samples)];
  const b = windows[wrapStation(first + span - (1 << level), samples)];
  const k = Math.max(a.curvature, b.curvature);
  const left = Math.min(a.left, b.left), right = Math.min(a.right, b.right);
  const lo = Math.min(start.dMm, end.dMm) / 1000;
  const hi = Math.max(start.dMm, end.dMm) / 1000;
  const offset = Math.max(-lo, hi);
  const metric = 1 - k * (offset + BODY_RADIUS_M);
  if (metric < 0.3) return null;
  const slope = Math.max(Math.abs(start.slopePpm), Math.abs(end.slopePpm)) / 1e6;
  const yaw = Math.atan(slope / metric);
  const halfLength = HEAT_LENGTH_M / 2, halfWidth = HEAT_WIDTH_M / 2;
  const halfS = (halfLength + halfWidth * yaw) / metric;
  // Rotation relative to the strip and chord sagitta over the projected body.
  // Include rounding and the maximum lateral interpolation residual.
  const halfD = halfWidth + halfLength * yaw + k * halfS * halfS / 2 + 0.03;
  if (lo - halfD - 0.1 < -right || hi + halfD + 0.1 > left) return null;
  const ds = (end.sMm - start.sMm) / 1000;
  // The midpoint update has a varying local metric. Expand the interval
  // sweep by a bound from the reachable metric ratio over the body window.
  const metricError = ds * k * (offset + 0.15) / (2 * metric);
  return { halfS: Math.ceil((halfS + metricError + 0.05) * 1000),
    halfD: Math.ceil(halfD * 1000) };
}

export function heatFootprint(road: HeatRoad, pose: HeatPose, end = pose) {
  return footprint(road, pose, end);
}

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

export type MotionRejection = "offset-metric" | "braking-envelope" | "merge-taper" | "footprint";
export interface MotionAudit {
  budget?(driveMps2: number, brakeMps2: number): void;
  rejected?(reason: MotionRejection): void;
}

/** One deterministic 100 ms edge. Forecast and commitment share this edge.
 * v is ground-path speed. Account for center-to-path metric in station motion. */
export function heatMotion(road: HeatRoad, car: HeatVehicle, start: HeatPose,
  targetMm: number, requestedMps: number, stopping = false, mergeCrawl = false, audit?: MotionAudit,
  tick = 0, followingMps = Infinity, wake = 0): HeatSpan | null {
  const dt = HEAT_TICK_SECONDS;
  const v = start.speedMmps / 1000;
  const d = start.dMm / 1000;
  const slope = start.slopePpm / 1e6;
  const k = cellAt(road, start.sMm).curvature;
  const offsetMetric = 1 - k * (Math.abs(d) + 0.55);
  if (offsetMetric < 0.5) {
    audit?.rejected?.("offset-metric");
    return null;
  }
  const competitive = Boolean(car.energy?.competitiveRacecraft);
  const grip = (car.gripPpm ?? 1_000_000) / 1e6;
  const effectivePower = car.powerPpm / 1e6 * (car.control?.nominalPower ?? 1);
  const aeroDeltaPpm = competitive
    ? Math.round(clamp((effectivePower - 1) * 150_000, -25_000, 25_000) / 5000) * 5000 : 0;
  const chassisGripPpm = Math.max(800_000, (car.gripPpm ?? 1_000_000) + aeroDeltaPpm);
  const chassisGrip = competitive ? chassisGripPpm / 1e6 : grip;
  const headroom = .981 * Math.max(1, chassisGrip);
  const preview = (v + headroom) * dt / offsetMetric;
  const vHigh = Math.min(APEX_TOP_SPEED_MPS, v + headroom);
  const aheadMm = start.sMm + Math.round((preview + 3) * 1000);
  const k0 = competitive ? signedCurvature(road, start.sMm) : 0;
  const k1 = competitive ? signedCurvature(road, aheadMm) : 0;
  const k2 = competitive ? signedCurvature(road, aheadMm + Math.max(12_000, Math.round(start.speedMmps * .45))) : 0;
  const minLineMetric = competitive ? Math.min(1 - k0 * d, 1 - k1 * d, 1 - k2 * d) : 1;
  const effectiveMetric = competitive && minLineMetric > 1
    ? clamp(Math.min(minLineMetric, 1 + k * Math.abs(d)) - k * .45, 0.5, 1.12)
    : offsetMetric;
  const localK = k / effectiveMetric;
  const lat = lateralAccel(vHigh, chassisGrip);
  const steerReserve = Math.min(2.6 * chassisGrip, Math.abs(targetMm - start.dMm) / 1000 + Math.abs(slope) * 10);
  const load = clamp((localK * vHigh * vHigh + steerReserve) / lat, 0, 1);
  const share = Math.sqrt(1 - load * load);
  const brake = brakeAccel(Math.max(0, v - 3.8), chassisGrip) * share;
  const throttle = car.throttlePpm / 1e6;
  const power = driveAccel(vHigh, grip, throttle, effectivePower, 1);
  const solver = competitive ? competitiveSolver(road, chassisGripPpm)
    : car.gripPpm === undefined ? road.solver : gripSolver(road, car.gripPpm);
  const strategicDepth = Boolean(car.energy?.strategicDepth);
  // Preview line radius across the upcoming braking window. Staying <= 1.00 of
  // the 0.90 backward braking envelope guarantees braking feasibility at 330+ km/h
  // while differentiating outside (1.000), centre (0.986), and inside (0.956) lines.
  const cornerLineFactor = competitive
    ? clamp(.986 + (minLineMetric >= 1 ? .18 * (minLineMetric - 1) : .32 * (minLineMetric - 1)), .954, 1.0)
    : 1;
  // Look one second into the existing braking envelope. Recovery requires
  // negative mechanical work and storage headroom on the committed edge.
  const nextLimit = car.energy?.strategicEnergy
    ? .90 * cornerLineFactor * reachableSpeedAt(solver, start.sMm / 1000 + v) : Infinity;
  const rechargeWindowLimit = strategicDepth && car.energy?.mode === "RECHARGE"
    ? .90 * cornerLineFactor * reachableSpeedAt(solver, start.sMm / 1000 + 1.65 * v) : nextLimit;
  const accelerationRoom = clamp((Math.min(nextLimit, followingMps) - v) / Math.max(1, power), 0, 1);
  const liftForRecovery = car.energy?.strategicEnergy && car.energy.mode === "RECHARGE"
    && car.energy.balance.storedJ < HYBRID_PROFILE.storeJ - HYBRID_PROFILE.maxDcW / 10
    && (strategicDepth ? rechargeWindowLimit < v - 1.8 : nextLimit < v - 2);
  const nominalTotalW = car.powerPpm / 1e6 * 760 * HYBRID_PROFILE.massKg * (car.control?.nominalPower ?? 1);
  const accelSection = strategicDepth ? (k < .0042 && share >= .72) : (k < .003 && Math.abs(targetMm - start.dMm) < 800);
  const demand = car.energy && hybridPower(car.energy, tick, vHigh,
    throttle * nominalTotalW, accelSection, start.sMm, accelerationRoom, nominalTotalW);
  const hybrid = demand && car.control?.inhibitsDeployment(start) ? { ...demand, permittedDcW: 0 } : demand;
  const boostActive = strategicDepth && Boolean(car.energy && car.energy.mode === "BOOST" && tick < car.energy.boostUntilTick && (hybrid?.permittedDcW ?? 0) > 0);
  const driveThrottle = boostActive ? Math.max(throttle, .99) : throttle;
  // Fade the straight-line tow in tight and slow corners.
  const tow = wake * clamp((v - 35) / 22, 0, 1) * clamp(1 - k / .006, 0, 1);
  const drag = hybrid ? dragAccel(vHigh) * (1 - tow) : 0;
  const engine = hybrid
    ? Math.min((hybrid.iceW + hybrid.permittedDcW * HYBRID_PROFILE.deploymentEfficiency)
      / (HYBRID_PROFILE.massKg * Math.max(vHigh, 8)), 9.81 * grip * driveThrottle) * share - drag
    : power < 0 ? power : power * share;
  audit?.budget?.(engine, brake);
  const ahead = (start.sMm / 1000) + preview + 3;
  const baseCap = 0.90 * reachableSpeedAt(solver, ahead);
  const cornerWeight = competitive ? clamp((COMPETITIVE_CEILING_MPS - baseCap) / 42, 0, 1) : 1;
  const lineScale = competitive ? 1 + (cornerLineFactor - 1) * cornerWeight : 1;
  const cap = competitive
    ? Math.min(COMPETITIVE_CEILING_MPS, baseCap)
    : baseCap;
  // Voluntary lift & line-radius target against the common backwards braking envelope.
  // Applying lineScale to approachCap differentiates inside/centre/outside speeds via
  // physical braking without creating discontinuous step rejections in `cap`.
  const approach = car.energy?.strategyPace;
  const lineCap = cap * lineScale;
  const approachCap = competitive
    ? (approach === "MANAGE" ? lineCap * (.993 - .022 * cornerWeight)
      : approach === "BALANCED" ? lineCap * (.996 - .009 * cornerWeight)
        : lineCap * .998)
    : (approach === "MANAGE" ? cap * .975 : approach === "BALANCED" ? cap * .99 : cap);
  const harvestTarget = strategicDepth
    ? Math.max(rechargeWindowLimit, v - Math.min(.55 * brake, drag + 280_000 / (HYBRID_PROFILE.massKg * Math.max(v, 18))) * dt)
    : v + (nextLimit - v) * dt;
  const target = Math.min(approachCap, requestedMps, liftForRecovery ? harvestTarget : Infinity);
  const a = stopping ? -brake : clamp((target - v) / dt, -brake, engine);
  const nextV = Math.floor(clamp(v + a * dt, 0, APEX_TOP_SPEED_MPS) * 1000);
  if (Math.max(v, nextV / 1000) > cornerSpeed(localK, chassisGrip) + 0.001 ||
    (!stopping && nextV / 1000 > cap + 0.08)) {
    audit?.rejected?.("braking-envelope");
    return null;
  }
  // Truncate the integration interval at a complete stop.
  const travelTime = nextV === 0 && a < 0 ? Math.min(dt, v / -a) : dt;
  const distance = (v + nextV / 1000) * travelTime / 2;
  const signedK = signedCurvature(road, start.sMm + Math.round(preview * 500));
  const metric = Math.hypot(1 - signedK * (d + slope * preview / 2), slope);
  const ds = distance / metric;
  const steering = Math.min(0.012, (2.6 * grip) / Math.max(1, vHigh * vHigh));
  const error = targetMm / 1000 - d;
  const aim = Math.sign(error) * Math.min(.064, Math.abs(error) / 14,
    .78 * Math.sqrt(2 * steering * Math.abs(error)));
  const nextSlope = slope + clamp(aim - slope, -ds * steering, ds * steering);
  const end = { sMm: start.sMm + Math.round(ds * 1000),
    dMm: start.dMm + Math.round((slope + nextSlope) * ds * 500),
    speedMmps: nextV, slopePpm: Math.round(nextSlope * 1e6) };
  // A slow return to the center may use the real source edges outside the
  // discretionary taper. The same body and occupancy checks still apply.
  if (!mergeCrawl && Math.abs(end.dMm) > 1000 * heatOffsetLimit(road, end.sMm) + 1) {
    audit?.rejected?.("merge-taper");
    return null;
  }
  const body = footprint(road, start, end);
  if (!body) audit?.rejected?.("footprint");
  if (!body) return null;
  const aMmps2 = (nextV - start.speedMmps) * 10;
  if (hybrid && car.energy) {
    const wheelWorkJ = stopping ? -brake * HYBRID_PROFILE.massKg * distance
      : (aMmps2 / 1000 + drag) * HYBRID_PROFILE.massKg * distance;
    const energyFlow = hybridFlow(car.energy, { ...hybrid, iceW: hybrid.iceW * share,
      ...(hybrid.crankW ? { crankW: hybrid.crankW * share } : {}) }, wheelWorkJ, distance, vHigh,
      aMmps2 / 1000 * HYBRID_PROFILE.massKg * distance, start.sMm);
    const limited = approach && !stopping && followingMps === requestedMps && followingMps < Math.min(approachCap, v + engine * dt);
    return { end, ...body, aMmps2, gripPpm: car.gripPpm, energyFlow, ...(limited && { trafficLimited: true as const }) };
  }
  return car.gripPpm === undefined ? { end, ...body, aMmps2 } : { end, ...body, aMmps2, gripPpm: car.gripPpm };
}
