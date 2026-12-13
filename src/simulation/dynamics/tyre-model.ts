import type { TyreCompound } from "../../domain/simulation.ts";
import type { CircuitId } from "../../domain/circuits.ts";
import { dragAccel, lateralAccel } from "./apex-envelope.ts";
import { HEAT_RESERVATION_TICKS, HEAT_TICK_SECONDS, type HeatPose } from "./heat-motion.ts";
import { samplePhysicalTrack, type PhysicalTrack } from "./physical-track.ts";

export const TYRE_COMPOUNDS = ["hard", "medium", "soft"] as const satisfies readonly TyreCompound[];
export type CompoundCode = "C1" | "C2" | "C3" | "C4" | "C5";
export type TyreCalibration = "rc6b";
export const TYRE_NOMINATIONS = {
  monza: { hard: "C3", medium: "C4", soft: "C5" },
  suzuka: { hard: "C1", medium: "C2", soft: "C3" },
  silverstone: { hard: "C1", medium: "C2", soft: "C3" },
} as const satisfies Partial<Record<CircuitId, Record<TyreCompound, CompoundCode>>>;

export function tyreNomination(circuit: CircuitId) {
  if (circuit === "monza" || circuit === "suzuka" || circuit === "silverstone") return TYRE_NOMINATIONS[circuit];
  throw new Error("Tyre model requires a qualified circuit");
}

// Provisional PITWALL parameters, independent of the manufacturer's nominations.
const compounds = {
  C1: { peak: .995, low: 87, high: 106, wearPerKm: 1450, heatRate: .93, thermalLoss: .0014, gripWear: .126, cliffLoss: 0 },
  C2: { peak: 1.005, low: 85, high: 105, wearPerKm: 1750, heatRate: .97, thermalLoss: .0014, gripWear: .134, cliffLoss: 0 },
  C3: { peak: 1.015, low: 83, high: 103, wearPerKm: 2150, heatRate: 1, thermalLoss: .0015, gripWear: .145, cliffLoss: 0 },
  C4: { peak: 1.028, low: 81, high: 101, wearPerKm: 2700, heatRate: 1.04, thermalLoss: .0016, gripWear: .157, cliffLoss: 0 },
  C5: { peak: 1.042, low: 78, high: 99, wearPerKm: 3500, heatRate: 1.07, thermalLoss: .0018, gripWear: .17, cliffLoss: 0 },
} as const;

const rc6bCompounds = {
  C1: { peak: .992, low: 87, high: 106, wearPerKm: 3900, heatRate: .97, thermalLoss: .0015, gripWear: .118, cliffLoss: .25 },
  C2: { peak: 1.006, low: 85, high: 105, wearPerKm: 4850, heatRate: 1.02, thermalLoss: .0016, gripWear: .130, cliffLoss: .29 },
  C3: { peak: 1.020, low: 83, high: 103, wearPerKm: 5450, heatRate: 1.06, thermalLoss: .0018, gripWear: .142, cliffLoss: .32 },
  C4: { peak: 1.034, low: 81, high: 101, wearPerKm: 6450, heatRate: 1.05, thermalLoss: .0020, gripWear: .152, cliffLoss: .35 },
  C5: { peak: 1.048, low: 78, high: 99, wearPerKm: 8200, heatRate: 1.11, thermalLoss: .0023, gripWear: .166, cliffLoss: .38 },
} as const;

const compoundSpec = (code: CompoundCode, calibration?: TyreCalibration) =>
  calibration === "rc6b" ? rc6bCompounds[code] : compounds[code];

export function tyreThermalBounds(code: CompoundCode, calibration?: TyreCalibration) {
  const { low, high } = compoundSpec(code, calibration);
  return { low, high };
}

export const MIN_TYRE_GRIP_PPM = 820_000;
export const MAX_TYRE_GRIP_DROP_PER_TICK = 80;
const GRIP_BUCKET_PPM = 5_000;
export const DEFAULT_TYRE_ENVIRONMENT = { trackTempMilliC: 36_000, initialTempMilliC: 85_000 } as const;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export interface TyreSetSpec {
  readonly code: CompoundCode;
  readonly temperatureMilliC: number;
  readonly wearPpb: number;
}

export interface TyreSetState extends TyreSetSpec {
  readonly distanceMm: number;
  readonly gripPpm: number;
}

export function tyreThermalStatus(tyre: TyreSetSpec, calibration?: TyreCalibration) {
  const { low, high } = compoundSpec(tyre.code, calibration), degrees = tyre.temperatureMilliC / 1000;
  return degrees < low ? "cold" : degrees > high ? "hot" : "in window";
}

export function tyreEquilibriumGripPpm(tyre: TyreSetSpec, calibration?: TyreCalibration) {
  const { peak, low, high, thermalLoss, gripWear, cliffLoss } = compoundSpec(tyre.code, calibration);
  const degrees = tyre.temperatureMilliC / 1000;
  const wear = tyre.wearPpb / 1e9;
  if (calibration === "rc6b") {
    const thermalDelta = Math.max(0, low - degrees) * .9 + Math.max(0, degrees - high);
    const cliff = Math.max(0, wear - .58);
    const abrasion = gripWear * wear ** 1.22 + cliffLoss * cliff * cliff;
    return Math.round(1e6 * Math.max(MIN_TYRE_GRIP_PPM / 1e6, peak - abrasion - Math.min(.125, thermalDelta * thermalLoss)));
  }
  const thermalDelta = Math.max(0, low - degrees) * .8 + Math.max(0, degrees - high);
  const abrasion = gripWear * wear ** 1.18;
  return Math.round(1e6 * Math.max(MIN_TYRE_GRIP_PPM / 1e6, peak - abrasion - Math.min(.105, thermalDelta * thermalLoss)));
}

export function initializeTyreSet(spec: TyreSetSpec, calibration?: TyreCalibration): TyreSetState {
  if (!Object.hasOwn(compounds, spec.code) || !Number.isSafeInteger(spec.temperatureMilliC) ||
    spec.temperatureMilliC < 0 || spec.temperatureMilliC > 145_000 ||
    !Number.isSafeInteger(spec.wearPpb) || spec.wearPpb < 0 || spec.wearPpb > 1e9) throw new Error("Invalid tyre set");
  return { code: spec.code, temperatureMilliC: spec.temperatureMilliC, wearPpb: spec.wearPpb,
    distanceMm: 0, gripPpm: tyreEquilibriumGripPpm(spec, calibration) };
}

export function tyreReservationGripPpm(tyre: TyreSetState) {
  const reserve = MAX_TYRE_GRIP_DROP_PER_TICK * HEAT_RESERVATION_TICKS;
  return Math.max(MIN_TYRE_GRIP_PPM, Math.floor((tyre.gripPpm - reserve) / GRIP_BUCKET_PPM) * GRIP_BUCKET_PPM);
}

export interface ExecutedTyreDemand {
  readonly distanceMm: number;
  readonly speedMps: number;
  readonly longitudinal: number;
  readonly lateral: number;
}

export function measuredTyreDemand(track: PhysicalTrack, from: HeatPose, to: HeatPose, aMmps2: number): ExecutedTyreDemand {
  const stationDelta = to.sMm - from.sMm;
  const path = samplePhysicalTrack(track, Math.round((from.sMm + to.sMm) / 2));
  const curvature = path.curvatureE8 / 1e8;
  const lateralOffsetM = (from.dMm + to.dMm) / 2000;
  const metric = Math.max(.3, 1 - curvature * lateralOffsetM);
  const slope = (from.slopePpm + to.slopePpm) / 2e6;
  const distanceMm = Math.max(0, Math.round(stationDelta * Math.hypot(metric, slope)));
  const speedMps = (from.speedMmps + to.speedMmps) / 2000;
  // Remove drag from the longitudinal tyre-force estimate. This keeps high
  // speed coasting distinct from actual braking and power on the contact patch.
  const tyreAccel = aMmps2 / 1000 + dragAccel(speedMps);
  const longitudinal = clamp(Math.abs(tyreAccel) / (tyreAccel < 0 ? 28 : 9.81), 0, 1.6);
  const yawDelta = curvature * stationDelta / 1000 +
    Math.atan2(to.slopePpm / 1e6, metric) - Math.atan2(from.slopePpm / 1e6, metric);
  const lateral = clamp(Math.abs(yawDelta * speedMps / HEAT_TICK_SECONDS) / lateralAccel(speedMps, 1), 0, 1.6);
  return { distanceMm, speedMps, longitudinal, lateral };
}

export function advanceTyreSet(tyre: TyreSetState, demand: ExecutedTyreDemand, trackTempMilliC: number, calibration?: TyreCalibration): TyreSetState {
  const spec = compoundSpec(tyre.code, calibration);
  const metres = demand.distanceMm / 1000;
  const lon = demand.longitudinal ** 2, lat = demand.lateral ** 2;
  // Distance converts a dimensionless strain/slip proxy to work. Cooling
  // remains time-based, and the exchange grows with airflow.
  const heatingC = calibration === "rc6b"
    ? metres * spec.heatRate * (.0092 + .018 * lon + .255 * lat)
    : metres * spec.heatRate * (.007 + .034 * lon + .024 * lat);
  const coolingC = ((tyre.temperatureMilliC - trackTempMilliC) / 1000) *
    (calibration === "rc6b" ? (.0026 + .00046 * demand.speedMps) : (.006 + .00020 * demand.speedMps)) * HEAT_TICK_SECONDS;
  const temperatureMilliC = clamp(tyre.temperatureMilliC + Math.round((heatingC - coolingC) * 1000), 0, 145_000);
  const avgTempC = (tyre.temperatureMilliC + temperatureMilliC) / 2000;
  const overheat = Math.max(0, (avgTempC - spec.high) / (calibration === "rc6b" ? 15 : 20));
  const tempWearScale = calibration === "rc6b" ? Math.max(.74, 1 + .018 * (avgTempC - 92)) : 1;
  const wearPpb = Math.min(1e9, tyre.wearPpb + (calibration === "rc6b"
    ? Math.round(metres * spec.wearPerKm * (.04 + .10 * lon + 12.0 * lat) * tempWearScale * (1 + 1.15 * overheat ** 2))
    : Math.round(metres * spec.wearPerKm * (.43 + 1.15 * lon + .77 * lat) * (1 + .65 * overheat ** 2))));
  const next = { code: tyre.code, temperatureMilliC, wearPpb, distanceMm: tyre.distanceMm + demand.distanceMm };
  const target = tyreEquilibriumGripPpm(next, calibration);
  // Rate-limited grip bounds the possible loss during any retained reservation.
  const gripPpm = clamp(target, tyre.gripPpm - MAX_TYRE_GRIP_DROP_PER_TICK, tyre.gripPpm + 160);
  return { ...next, gripPpm };
}
