import { heatFootprint, type HeatPose, type HeatVehicle } from "./heat-motion.ts";
import { compatible, edgeAt, rollout, type HeatPlan, type PhysicalHeat } from "./physical-heat.ts";
import { initialEnergy, type EnergyForecast } from "./hybrid-energy.ts";
import { physicalPitRoute, pitPath, pitRouteOpportunity, reservePitPath, SYNTHETIC_MONZA_PIT,
  type PhysicalPitRoute, type PitConnector } from "./physical-pit-route.ts";
import { wrap } from "./dynamic-race-control.ts";

export const SAFETY_CAR_ROUTE = "monza-synthetic-safety-car-spur-1.0.0";
const parkMm = 365_000;
const bayMm = 21_000;
const mergeMm = 410_000;
const initial: HeatPose = { sMm: parkMm, dMm: bayMm, speedMmps: 0, slopePpm: 0 };
const vehicle: HeatVehicle = { id: "safety-car", initial, powerPpm: 880_000, throttlePpm: 900_000, canDefend: false };
const energy: EnergyForecast = { mode: "SAVE", reserveJ: 0, boostUntilTick: 0, balance: initialEnergy() };
export interface SafetyCar {
  readonly phase: "parked" | "deploying" | "track" | "returning";
  readonly pose: HeatPose;
  readonly plan: HeatPlan | null;
  readonly origin: number;
  readonly entry?: PitConnector;
}
export const initialSafetyCar: SafetyCar = { phase: "parked", pose: initial, plan: null, origin: 0 };

export function safetyCarStart(pit: PhysicalPitRoute): SafetyCar {
  if (pit.anchorMm === undefined) return initialSafetyCar;
  return { ...initialSafetyCar, origin: pit.anchorMm, pose: { ...initial, sMm: initial.sMm + pit.anchorMm } };
}

function connector(s: number, from: number, to: number, d0: number, d1: number) {
  const u = Math.max(0, Math.min(1, (s - from) / (to - from)));
  return { d: d0 + (d1 - d0) * u * u * (3 - 2 * u), slope: (d1 - d0) * 6 * u * (1 - u) / (to - from) };
}

export function safetyCarPlan(sc: SafetyCar, heat: PhysicalHeat, deploy: boolean, end: boolean, pickup: HeatPose | undefined): SafetyCar {
  const { road, tick, drivers } = heat;
  const pit = physicalPitRoute(road.track);
  const { pose } = sc;
  const s = pose.sMm - sc.origin;
  const bank = drivers.map((driver, slot) => ({ plan: driver.plan, slot }));
  const clear = (plan: HeatPlan | null): plan is HeatPlan => !!plan && bank.every(peer => compatible(road, plan, peer.plan, tick));
  const routePlan = (origin: number, sample: NonNullable<Parameters<typeof reservePitPath>[3]["sample"]>, stop: number, speedCap: number, driveTicks: number) =>
    reservePitPath(road, pose, tick, { route: pit, origin, sample, stop, speedCap, driveTicks, box: Infinity,
      entry: { start: 0, slope: 0, d: 0 }, merge: false, gripPpm: 920_000, powerPpm: vehicle.powerPpm, energy });
  if (sc.phase === "parked") {
    if (!deploy || !pickup) return sc;
    const gap = wrap(pose.sMm - pickup.sMm, road.lapMm);
    if (gap < 425_000 || gap > 720_000) return sc;
    const lane = (station: number) => station < mergeMm
      ? connector(station, s, mergeMm, pose.dMm, pit.laneOffsetMm)
      : connector(station, mergeMm, pit.exitMm, pit.laneOffsetMm, 0);
    const plan = routePlan(sc.origin, lane, pit.exitMm + 64_000, 22.222, 104);
    return clear(plan) && plan.still.end.sMm >= sc.origin + pit.exitMm ? { ...sc, phase: "deploying", plan } : sc;
  }
  if (sc.phase === "deploying") return sc;
  if (sc.phase === "returning") {
    if (s < pit.laneStartMm || tick % 4 !== 0) return sc;
    const sample = (station: number) => station <= 320_000 ? pitPath(station, Infinity, sc.entry, false, pit)
      : connector(station, 320_000, parkMm, pit.laneOffsetMm, bayMm);
    for (const horizon of [27, 14, 7]) {
      const plan = routePlan(sc.origin, sample, parkMm, s > 305_000 ? 12 : 22.222, horizon);
      if (clear(plan) && edgeAt(plan, tick).end.sMm > pose.sMm) return { ...sc, plan };
    }
    return sc;
  }
  const origin = pitRouteOpportunity(pose.sMm, road.lapMm, pit);
  const local = pose.sMm - origin;
  if (end && local >= pit.entryStartMm && local <= pit.entryDeadlineMm) {
    const entry = { start: local, d: pose.dMm, slope: pose.slopePpm / 1e6 };
    const plan = routePlan(origin, station => pitPath(station, Infinity, entry, false, pit), -64_000, 33, 105);
    if (clear(plan) && plan.still.end.sMm >= origin + pit.laneStartMm) return { ...sc, phase: "returning", origin, entry, plan };
  }
  if (tick % 3 !== 0 && pose.speedMmps > 0) return sc;
  for (const drive of [28, 15, 7]) {
    const plan = rollout(road, vehicle, pose, bank, tick, "follow", 0, undefined, drive, false, undefined, false, 29);
    if (clear(plan) && edgeAt(plan, tick).end.sMm > pose.sMm) return { ...sc, plan };
  }
  return sc;
}

export function advanceSafetyCar(sc: SafetyCar, tick: number, pit: PhysicalPitRoute = SYNTHETIC_MONZA_PIT): SafetyCar {
  if (!sc.plan || sc.phase === "parked") return sc;
  const { end: pose } = edgeAt(sc.plan, tick);
  if (sc.phase === "deploying" && pose.sMm >= sc.origin + pit.exitMm) return { ...sc, pose, phase: "track" };
  if (sc.phase === "returning" && pose.speedMmps === 0 && Math.abs(pose.sMm - sc.origin - parkMm) <= 30)
    return { phase: "parked", origin: sc.origin, pose, plan: null };
  return { ...sc, pose };
}

export function safetyCarStagingIsClear(heat: PhysicalHeat, sc: SafetyCar) {
  const { pose } = sc;
  const pit = physicalPitRoute(heat.road.track);
  return heatFootprint(heat.road, pose) === null && pose.dMm >= pit.laneOffsetMm + 6000;
}
