import type { CircuitId } from "../../domain/circuits.ts";
import { APEX_TOP_SPEED_MPS, brakeAccel, cornerSpeed, driveAccel, lateralAccel } from "./apex-envelope.ts";
import {
  CURVATURE_SCALE, DYNAMICS_CIRCUITS, dynamicsCircuit, fingerprintIntegers, sampleDynamicsCircuit, stationInterval, wrapStation,
  type CircuitPack,
} from "./circuit-pack.ts";

export const SOLO_DYNAMICS_VERSION = "frenet-solo-1.0.0";
export const DYNAMICS_TICK_MS = 100;
const SUBSTEP_MS = 50;
const MAX_TICK = 1_000_000;
const MAX_STATION_MM = 16_000_000_000;
const DISTANCE_DENOMINATOR = 2_000;
const PPM = 1_000_000;

export interface SoloVehicleConfig {
  readonly powerPermille: number;
  readonly dragPermille: number;
  readonly gripPermille: number;
  readonly topSpeedMmps: number;
  readonly lateralMm: number;
}

export const DEFAULT_SOLO_VEHICLE: SoloVehicleConfig = Object.freeze({
  powerPermille: 1000, dragPermille: 1000, gripPermille: 1000,
  topSpeedMmps: APEX_TOP_SPEED_MPS * 1000, lateralMm: 0,
});

export interface SoloDynamics {
  readonly version: typeof SOLO_DYNAMICS_VERSION;
  readonly circuit: CircuitPack;
  readonly vehicle: SoloVehicleConfig;
  readonly cornerLimitsMmps: readonly number[];
  readonly brakingLimitsMmps: readonly number[];
  readonly fingerprint: string;
}

export interface SoloState {
  readonly modelFingerprint: string;
  readonly tick: number;
  readonly stationMm: number;
  readonly lateralMm: number;
  readonly speedMmps: number;
  readonly accelerationMmps2: number; // mean over most recent authoritative tick
  readonly sectionIndex: number;
  readonly completedLaps: number;
  readonly distanceRemainder: number; // fractional mm in units of 1/2000 mm
  readonly lastCrossingUs: number | null;
  readonly lastLapUs: number | null;
}

export interface SoloControl {
  readonly throttlePpm: number;
  readonly speedLimitMmps?: number;
}

export const FULL_THROTTLE: SoloControl = Object.freeze({ throttlePpm: PPM });

function validInt(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}

function sameKeys(value: object, expected: readonly string[]): boolean {
  return Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));
}

function pathGeometry(curvature: number, lateralMm: number) {
  const k = curvature / CURVATURE_SCALE;
  const pathRatio = 1 - k * lateralMm / 1000;
  return { pathRatio, curvature: k / pathRatio };
}

export function createSoloDynamics(id: CircuitId, config: SoloVehicleConfig = DEFAULT_SOLO_VEHICLE): SoloDynamics {
  const circuit = dynamicsCircuit(id);
  const { powerPermille, dragPermille, gripPermille, topSpeedMmps, lateralMm } = config;
  if (!validInt(powerPermille, 450, 1700) || !validInt(dragPermille, 600, 1400) ||
    !validInt(gripPermille, 550, 1150) || !validInt(topSpeedMmps, 35_000, 98_000) ||
    !validInt(lateralMm, -5000, 5000) || circuit.stations.some(s => Math.abs(lateralMm) + 1000 > s.halfWidthMm)) {
    throw new Error("Invalid solo vehicle or fixed lateral envelope");
  }
  const vehicle = Object.freeze({ powerPermille, dragPermille, gripPermille, topSpeedMmps, lateralMm });
  const grip = gripPermille / 1000;
  const cornerLimitsMmps = circuit.stations.map(s => {
    const geometry = pathGeometry(s.curvature, lateralMm);
    // Retain combined-force headroom for trail braking at a tight entry.
    const raw = cornerSpeed(geometry.curvature, grip, topSpeedMmps / 1000);
    return Math.min(topSpeedMmps, Math.floor(raw * 1000 * (raw * 1000 < topSpeedMmps ? 0.93 : 1)));
  });
  const brakingLimitsMmps = [...cornerLimitsMmps];
  const n = brakingLimitsMmps.length;
  // Closed-loop backward reachable-speed pass. Independent PITWALL implementation.
  for (let t = 2 * n - 1; t >= 0; t--) {
    const i = t % n;
    const next = (i + 1) % n;
    const from = circuit.stations[i];
    const distance = (next === 0 ? circuit.lapLengthMm : circuit.stations[next].sMm) - from.sMm;
    const ratio = pathGeometry(from.curvature, lateralMm).pathRatio;
    const vNext = brakingLimitsMmps[next];
    const deceleration = brakeAccel(vNext / 1000, grip) * 0.48 * 1000;
    brakingLimitsMmps[i] = Math.min(brakingLimitsMmps[i],
      Math.floor(Math.sqrt(vNext * vNext + 2 * deceleration * distance * ratio)));
  }
  const fingerprint = fingerprintIntegers([
    Number.parseInt(circuit.fingerprint, 16), powerPermille, dragPermille, gripPermille, topSpeedMmps, lateralMm,
    ...cornerLimitsMmps, ...brakingLimitsMmps,
  ]);
  return Object.freeze({ version: SOLO_DYNAMICS_VERSION, circuit, vehicle, fingerprint,
    cornerLimitsMmps: Object.freeze(cornerLimitsMmps), brakingLimitsMmps: Object.freeze(brakingLimitsMmps) });
}

export function brakingLimitAt(model: SoloDynamics, sMm: number): number {
  const { index, nextIndex, distance, span } = stationInterval(model.circuit, sMm);
  const a = model.brakingLimitsMmps[index];
  const b = model.brakingLimitsMmps[nextIndex];
  return a + Math.floor((b - a) * distance / span);
}

export function createSoloState(model: SoloDynamics, stationMm = 0, speedMmps = 0): SoloState {
  if (!validInt(stationMm, 0, model.circuit.lapLengthMm - 1) ||
      !validInt(speedMmps, 0, brakingLimitAt(model, stationMm))) throw new Error("Invalid solo start state");
  return {
    modelFingerprint: model.fingerprint, tick: 0, stationMm, lateralMm: model.vehicle.lateralMm,
    speedMmps, accelerationMmps2: 0, sectionIndex: stationInterval(model.circuit, stationMm).index,
    completedLaps: 0, distanceRemainder: 0, lastCrossingUs: stationMm === 0 ? 0 : null, lastLapUs: null,
  };
}

export function soloMotionLimits(model: SoloDynamics, stationMm: number, speedMmps: number, throttlePpm = PPM) {
  const { curvature, halfWidthMm } = sampleDynamicsCircuit(model.circuit, stationMm);
  const path = pathGeometry(curvature, model.vehicle.lateralMm);
  const v = speedMmps / 1000;
  const grip = model.vehicle.gripPermille / 1000;
  const lateralDemand = Math.abs(path.curvature) * v * v;
  const load = Math.min(1, lateralDemand / lateralAccel(v, grip));
  const longitudinalShare = Math.sqrt(1 - load * load);
  const drive = driveAccel(v, grip, throttlePpm / PPM,
    model.vehicle.powerPermille / 1000, model.vehicle.dragPermille / 1000);
  return {
    pathRatio: path.pathRatio, halfWidthMm, curvature: path.curvature,
    cornerLimitMmps: Math.floor(1000 * cornerSpeed(path.curvature, grip, model.vehicle.topSpeedMmps / 1000)),
    availableDriveMmps2: Math.floor(1000 * (drive > 0 ? drive * longitudinalShare : drive)),
    availableBrakeMmps2: Math.floor(1000 * brakeAccel(v, grip) * longitudinalShare),
  };
}

/** Crossing of the accepted span, at the first whole microsecond. */
function crossingOffsetUs(fromSpeed: number, toSpeed: number, distanceNumerator: number): number {
  const durationUs = SUBSTEP_MS * 1000;
  let low = 0;
  let high = durationUs;
  const target = distanceNumerator * durationUs * 1000;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    const travelled = 2 * fromSpeed * durationUs * mid + (toSpeed - fromSpeed) * mid * mid;
    if (travelled < target) low = mid + 1;
    else high = mid;
  }
  return low;
}

export function stepSoloDynamics(model: SoloDynamics, input: SoloState, control = FULL_THROTTLE): SoloState {
  if (input.modelFingerprint !== model.fingerprint || !validInt(input.tick, 0, MAX_TICK - 1)) {
    throw new Error("Incompatible solo dynamics state");
  }
  const speedLimit = control.speedLimitMmps ?? model.vehicle.topSpeedMmps;
  if (!validInt(control.throttlePpm, 0, PPM) || !validInt(speedLimit, 0, model.vehicle.topSpeedMmps)) {
    throw new Error("Invalid solo control");
  }
  let { stationMm, speedMmps, distanceRemainder, lastCrossingUs, lastLapUs, completedLaps } = input;
  for (let offsetMs = 0; offsetMs < DYNAMICS_TICK_MS; offsetMs += SUBSTEP_MS) {
    const limits = soloMotionLimits(model, stationMm, speedMmps, control.throttlePpm);
    const furthestStation = stationMm + Math.ceil(
      (speedMmps + Math.max(0, limits.availableDriveMmps2) * SUBSTEP_MS / 1000) *
      SUBSTEP_MS / (1000 * limits.pathRatio),
    );
    const target = Math.min(speedLimit, brakingLimitAt(model, stationMm), brakingLimitAt(model, furthestStation));
    const driveDelta = Math.floor(limits.availableDriveMmps2 * SUBSTEP_MS / 1000);
    const brakeDelta = -Math.floor(limits.availableBrakeMmps2 * SUBSTEP_MS / 1000);
    const delta = Math.max(Math.min(brakeDelta, driveDelta), Math.min(driveDelta, target - speedMmps));
    const nextSpeed = Math.max(0, speedMmps + delta);
    const fromStationSpeed = Math.floor(speedMmps / limits.pathRatio);
    const toStationSpeed = Math.floor(nextSpeed / limits.pathRatio);
    const distance = (fromStationSpeed + toStationSpeed) * SUBSTEP_MS + distanceRemainder;
    const nextStation = stationMm + Math.floor(distance / DISTANCE_DENOMINATOR);
    const nextLine = (completedLaps + 1) * model.circuit.lapLengthMm;
    if (nextStation >= nextLine) {
      const atUs = (input.tick * DYNAMICS_TICK_MS + offsetMs) * 1000 +
        crossingOffsetUs(fromStationSpeed, toStationSpeed, (nextLine - stationMm) * DISTANCE_DENOMINATOR - distanceRemainder);
      lastLapUs = lastCrossingUs === null ? null : atUs - lastCrossingUs;
      lastCrossingUs = atUs;
      completedLaps++;
    }
    distanceRemainder = distance % DISTANCE_DENOMINATOR;
    stationMm = nextStation;
    speedMmps = nextSpeed;
  }
  return {
    modelFingerprint: model.fingerprint, tick: input.tick + 1, stationMm, lateralMm: input.lateralMm,
    speedMmps, accelerationMmps2: (speedMmps - input.speedMmps) * (1000 / DYNAMICS_TICK_MS),
    sectionIndex: stationInterval(model.circuit, stationMm).index, completedLaps, distanceRemainder, lastCrossingUs, lastLapUs,
  };
}

export function saveSoloCheckpoint(model: SoloDynamics, state: SoloState): string {
  if (state.modelFingerprint !== model.fingerprint) throw new Error("Incompatible solo dynamics state");
  return JSON.stringify({ version: model.version, circuitId: model.circuit.id,
    circuitVersion: model.circuit.version, modelFingerprint: model.fingerprint, vehicle: model.vehicle, state });
}

export function restoreSoloCheckpoint(json: string): { model: SoloDynamics; state: SoloState } {
  if (json.length > 2048) throw new Error("Solo checkpoint is too large");
  const data = JSON.parse(json);
  if (data === null || typeof data !== "object" ||
      !sameKeys(data, ["version", "circuitId", "circuitVersion", "modelFingerprint", "vehicle", "state"]) ||
      data.version !== SOLO_DYNAMICS_VERSION || !(DYNAMICS_CIRCUITS as readonly string[]).includes(data.circuitId) ||
      data.vehicle === null || typeof data.vehicle !== "object" ||
      !sameKeys(data.vehicle, ["powerPermille", "dragPermille", "gripPermille", "topSpeedMmps", "lateralMm"])) {
    throw new Error("Incompatible solo checkpoint");
  }
  const model = createSoloDynamics(data.circuitId, data.vehicle);
  if (data.circuitVersion !== model.circuit.version || data.modelFingerprint !== model.fingerprint) {
    throw new Error("Incompatible solo circuit or calibration fingerprint");
  }
  const state = data.state;
  if (state === null || typeof state !== "object" ||
      !sameKeys(state, ["modelFingerprint", "tick", "stationMm", "lateralMm", "speedMmps", "accelerationMmps2",
        "sectionIndex", "completedLaps", "distanceRemainder", "lastCrossingUs", "lastLapUs"]) ||
      state.modelFingerprint !== model.fingerprint || state.lateralMm !== model.vehicle.lateralMm ||
      !validInt(state.tick, 0, MAX_TICK) || !validInt(state.stationMm, 0, MAX_STATION_MM) ||
      !validInt(state.speedMmps, 0, model.vehicle.topSpeedMmps) ||
      !validInt(state.accelerationMmps2, -50_000, 15_000) ||
      !validInt(state.distanceRemainder, 0, DISTANCE_DENOMINATOR - 1) ||
      state.completedLaps !== Math.floor(state.stationMm / model.circuit.lapLengthMm) ||
      state.sectionIndex !== stationInterval(model.circuit, state.stationMm).index ||
      (state.lastCrossingUs === null ? state.completedLaps !== 0 :
        !validInt(state.lastCrossingUs, state.completedLaps === 0 ? 0 : 1, state.completedLaps === 0 ? 0 : state.tick * 100_000)) ||
      (state.lastLapUs === null ? state.completedLaps > 1 : state.completedLaps === 0 ||
        state.lastCrossingUs === null || !validInt(state.lastLapUs, 1, state.lastCrossingUs))) {
    throw new Error("Invalid solo checkpoint state");
  }
  return { model, state };
}

export function wrappedSoloStation(model: SoloDynamics, state: SoloState): number {
  return wrapStation(state.stationMm, model.circuit.lapLengthMm);
}
