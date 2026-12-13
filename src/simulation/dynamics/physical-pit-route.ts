import { brakeAccel, dragAccel, lateralAccel } from "./apex-envelope.ts";
import { HEAT_LENGTH_M, HEAT_TICK_SECONDS, HEAT_WIDTH_M, type HeatPose, type HeatRoad, type HeatSpan } from "./heat-motion.ts";
import { hybridFlow, hybridPower, HYBRID_PROFILE, settleForecast, type EnergyForecast } from "./hybrid-energy.ts";
import { compatible, type HeatPlan } from "./physical-heat.ts";
import { samplePhysicalTrack, type PhysicalTrack } from "./physical-track.ts";

export const SYNTHETIC_MONZA_PIT = Object.freeze({
  id: "monza-synthetic-pit-1.0.0", entryStartMm: -340_000, entryDeadlineMm: -280_000,
  laneStartMm: -115_000, holdMm: 365_000, exitMm: 495_000, laneOffsetMm: 14_000,
  limitMmps: 22_222, serviceTicks: 28, bayOffsetMm: 3_800,
});
export type PhysicalPitRoute = { readonly [K in keyof typeof SYNTHETIC_MONZA_PIT]: (typeof SYNTHETIC_MONZA_PIT)[K] extends number ? number : string }
  & { readonly anchorMm?: number };
const regionalRoutes = {
  silverstone: Object.freeze({ ...SYNTHETIC_MONZA_PIT, id: "silverstone-synthetic-pit-1.0.0", anchorMm: 4_300_000 }),
  suzuka: Object.freeze({ ...SYNTHETIC_MONZA_PIT, id: "suzuka-synthetic-pit-1.0.0", anchorMm: 180_000 }),
} satisfies Record<string, PhysicalPitRoute>;
const regionalGeometry = {
  silverstone: "0cb2c3087569bd09da4ec6a7b68409e95f562dd536d3d3379427d9331c0c07ce",
  suzuka: "5c545b3dda42df13213c9c0eef9594ca57ff3c1a7964b30113bac39eeff8b46a",
};

export function physicalPitRoute(track: PhysicalTrack): PhysicalPitRoute {
  const { id, boundaryStatus } = track.geometry;
  if (boundaryStatus === "source-consistent") {
    if (id === "monza") return SYNTHETIC_MONZA_PIT;
    if ((id === "silverstone" || id === "suzuka") && track.sha256 === regionalGeometry[id]) return regionalRoutes[id];
  }
  throw new Error("Physical pit lane requires a supported circuit with source-consistent edges");
}

export function pitRouteOpportunity(station: number, lap: number, route: PhysicalPitRoute) {
  const anchor = route.anchorMm ?? 0;
  return (Math.floor((station - anchor - route.entryDeadlineMm) / lap) + 1) * lap + anchor;
}

export function pitRouteLap(origin: number, lap: number, route: PhysicalPitRoute) {
  return route.anchorMm === undefined ? origin / lap : Math.ceil((origin + route.entryDeadlineMm) / lap);
}

export function canFinishPitVisit(origin: number, goal: number, route: PhysicalPitRoute) {
  return (route.anchorMm === undefined ? origin : origin + route.exitMm) < goal;
}
export const PIT_BOX_ORDER = ["cadillac", "alpine", "audi", "haas", "aston_martin", "rb", "williams",
  "ferrari", "red_bull", "mercedes", "mclaren"].map(team => `f1-team-${team}`);
export const pitBoxMm = (team: string) => -35_000 + 32_000 * PIT_BOX_ORDER.indexOf(team);
export interface PitConnector { readonly start: number; readonly d: number; readonly slope: number }

function smooth(station: number, start: number, end: number, from: number, to: number, slope = 0) {
  const length = end - start;
  const u = Math.max(0, Math.min(1, (station - start) / length));
  return { d: from + (to - from) * u * u * (3 - 2 * u) + slope * length * u * (1 - u) ** 2,
    slope: (to - from) / length * 6 * u * (1 - u) + slope * (1 - u) * (1 - 3 * u) };
}

export function pitPath(station: number, box: number, entry?: PitConnector, merge = false, route: PhysicalPitRoute = SYNTHETIC_MONZA_PIT) {
  const { laneStartMm, laneOffsetMm, bayOffsetMm, holdMm, exitMm } = route;
  if (entry && station < laneStartMm) return smooth(station, entry.start, laneStartMm, entry.d, laneOffsetMm, entry.slope);
  if (merge && station >= holdMm) return smooth(station, holdMm, exitMm, laneOffsetMm, 0);
  if (station < box - 42_000 || station > box + 28_000) return { d: laneOffsetMm, slope: 0 };
  if (station < box - 17_000) return smooth(station, box - 42_000, box - 17_000, laneOffsetMm, laneOffsetMm + bayOffsetMm);
  return smooth(station, box, box + 28_000, laneOffsetMm + bayOffsetMm, laneOffsetMm);
}

export function pitMap(track: PhysicalTrack) {
  const route = physicalPitRoute(track);
  const { entryStartMm, laneStartMm, exitMm, anchorMm = 0 } = route;
  const entry = { start: entryStartMm, d: 0, slope: 0 };
  const point = (s: number, d: number) => {
    const p = samplePhysicalTrack(track, anchorMm + s);
    return [(p.xMm + d * p.nx) / 1000, (p.yMm + d * p.ny) / 1000] as const;
  };
  return {
    line: Array.from({ length: 169 }, (_, i) => {
      const s = entryStartMm + (exitMm - entryStartMm) * i / 168;
      return point(s, pitPath(s, Infinity, entry, true, route).d);
    }),
    boxes: PIT_BOX_ORDER.map(team => ({ team, point: point(pitBoxMm(team), pitPath(pitBoxMm(team), pitBoxMm(team), undefined, false, route).d) })),
    limitStart: point(laneStartMm, route.laneOffsetMm),
  };
}

interface PitPlanOptions {
  readonly route?: PhysicalPitRoute;
  readonly origin: number;
  readonly box: number;
  readonly stop: number;
  readonly entry: PitConnector;
  readonly merge: boolean;
  readonly speedCap: number;
  readonly gripPpm: number;
  readonly powerPpm: number;
  readonly energy: EnergyForecast;
  readonly driveTicks: number;
  readonly sample?: (station: number) => { d: number; slope: number };
}

/** Build a route reservation with a full braking tail. Both roads use a common
 * timing station and signed lateral coordinate, including across the lap seam. */
export function reservePitPath(road: HeatRoad, start: HeatPose, tick: number, options: PitPlanOptions): HeatPlan | null {
  const { origin, box, stop, entry, merge, gripPpm, powerPpm, driveTicks, route = SYNTHETIC_MONZA_PIT } = options;
  const dt = HEAT_TICK_SECONDS, grip = gripPpm / 1e6;
  const spans: HeatSpan[] = [];
  let current = start, energy = options.energy, maxHalfS = 0;
  const path = options.sample ?? ((s: number) => pitPath(s, box, entry, merge, route));
  for (let i = 0; i < 120; i++) {
    const s = current.sMm - origin, v = current.speedMmps / 1000;
    const center = samplePhysicalTrack(road.track, current.sMm);
    const line = path(s), frame = Math.hypot(1 - center.curvatureE8 / 1e8 * line.d / 1000, line.slope);
    const probe = Math.max(1000, Math.round(v * 100));
    const turning = Math.abs(path(s + probe).slope - line.slope) / (probe / 1000) + Math.abs(center.curvatureE8 / 1e8);
    const lat = v ** 2 * turning;
    const share = Math.sqrt(Math.max(0, 1 - (lat / lateralAccel(v, grip)) ** 2));
    const brake = Math.min(12, brakeAccel(v, grip) * share);
    const drag = dragAccel(v);
    const power = hybridPower(energy, tick + i, v, powerPpm / 1e6 * 760 * HYBRID_PROFILE.massKg, false);
    const drive = Math.min(5, power.iceW / (HYBRID_PROFILE.massKg * Math.max(v, 8)), 9.81 * grip) * share - drag;
    const dist = Math.max(0, (stop - s) / 1000 * frame);
    const approach = Math.max(0, (route.laneStartMm - s) / 1000 * frame - v * dt);
    const stopCap = Math.sqrt(2 * 4 * Math.max(0, dist - dt * v / 2) + (4 * dt / 2) ** 2) - 4 * dt / 2;
    const cap = Math.min(options.speedCap, Math.sqrt((route.limitMmps / 1000) ** 2 + 14 * approach), stopCap);
    const accel = Math.max(-brake, Math.min(drive, ((i < driveTicks ? cap : 0) - v) / dt));
    if (lat > lateralAccel(v, grip) && v > 0) return null;
    const speedMmps = Math.max(0, Math.floor((v + accel * dt) * 1000 + 1e-7));
    const metres = (v + speedMmps / 1000) * (speedMmps === 0 && accel < 0 ? Math.min(dt, v / -accel) : dt) / 2;
    const nextS = current.sMm + Math.round(metres * 1000 / frame);
    if (nextS > origin + stop + 12 || (nextS >= origin + route.laneStartMm && speedMmps > route.limitMmps)) return null;
    const nextLine = path(nextS - origin);
    const end = { sMm: nextS, dMm: Math.round(nextLine.d), slopePpm: Math.round(nextLine.slope * 1e6), speedMmps };
    const aMmps2 = (speedMmps - current.speedMmps) * 10;
    // Electrical deployment is inhibited by the pit limiter. The ICE supplies
    // traction and regenerative braking uses the normal mechanical-work ledger.
    const flow = hybridFlow(energy, { ...power, requestedDcW: 0, permittedDcW: 0 },
      (aMmps2 / 1000 + drag) * HYBRID_PROFILE.massKg * metres, metres, v, 0, current.sMm);
    energy = settleForecast(energy, flow, current.sMm, end.sMm, road.lapMm);
    const midLine = path((s + nextS - origin) / 2);
    let curvature = 0;
    for (let check = current.sMm - 8000; check <= nextS + 8000 + road.stepMm; check += road.stepMm)
      curvature = Math.max(curvature, Math.abs(samplePhysicalTrack(road.track, check).curvatureE8) / 1e8);
    const metric = 1 - curvature * (Math.max(Math.abs(current.dMm), Math.abs(end.dMm)) / 1000 + 3);
    if (metric < .5) return null;
    const yaw = Math.atan(Math.max(Math.abs(line.slope), Math.abs(midLine.slope), Math.abs(nextLine.slope)) / metric);
    const halfS = (HEAT_LENGTH_M / 2 + HEAT_WIDTH_M / 2 * yaw) / metric;
    const halfD = HEAT_WIDTH_M / 2 + HEAT_LENGTH_M / 2 * yaw + curvature * halfS ** 2 / 2 + .06;
    const body = { halfS: Math.ceil((halfS + .1 + (nextS - current.sMm) / 1000 * (1 - metric) / (2 * metric)) * 1000),
      halfD: Math.ceil(halfD * 1000) };
    maxHalfS = Math.max(maxHalfS, body.halfS);
    if (v === 0 && end.speedMmps === 0 && current.sMm === end.sMm) {
      return { tick, initial: start, spans, still: { end: current, ...body, aMmps2: 0 },
        targetMm: end.dMm, intent: "yield", score: end.sMm - start.sMm, maxHalfS };
    }
    spans.push({ end, ...body, aMmps2, gripPpm, energyFlow: flow });
    current = end;
  }
  return null;
}

export function pitPathClear(road: HeatRoad, plan: HeatPlan, bank: readonly HeatPlan[], slot: number, tick: number) {
  return bank.every((other, index) => index === slot || compatible(road, plan, other, tick));
}
