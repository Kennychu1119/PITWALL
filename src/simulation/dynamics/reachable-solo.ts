import type { CircuitId } from "../../domain/circuits.ts";
import { APEX_TOP_SPEED_MPS, brakeAccel, cornerSpeed, driveAccel, lateralAccel } from "./apex-envelope.ts";
import { CURVATURE_SCALE, DYNAMICS_CIRCUITS, dynamicsCircuit, fingerprintIntegers, sampleDynamicsCircuit } from "./circuit-pack.ts";

export const REACHABLE_SOLO_VERSION = "frenet-reachable-solo-2.0.0";
const TICK_US = 100_000;
const MAX_TICKS = 100_000;
const UM_PER_M = 1_000_000;
const BRAKE_NUMERICAL_RESERVE = 0.999;
// A lateral-load reserve keeps force available for braking and turn-in.
const LATERAL_GRIP_RESERVE = 0.95;
const TOP_MPS = APEX_TOP_SPEED_MPS;

export type CalibrationMeshMm = 1000 | 2000 | 4000;
export type IntegrationSpanUs = 25_000 | 50_000 | 100_000;

export interface ReachableModel {
  readonly version: typeof REACHABLE_SOLO_VERSION;
  readonly circuitId: CircuitId;
  readonly circuitFingerprint: string;
  readonly fingerprint: string;
  readonly lapUm: number;
  readonly meshMm: CalibrationMeshMm;
  readonly spanUs: IntegrationSpanUs;
  readonly speedMmps: readonly number[];
  readonly curvature: readonly number[]; // max absolute curvature in each mesh cell, 1/m
}

export interface ReachableState {
  readonly fingerprint: string;
  readonly tick: number;
  readonly stationUm: number;
  readonly speedUmps: number;
  readonly accelerationUmps2: number;
  readonly laps: number;
  readonly lastCrossingUs: number;
  readonly lastLapUs: number;
}

export interface ExecutedCalibrationSpan {
  readonly cell: number;
  readonly fromStationM: number;
  readonly toStationM: number;
  readonly fromSpeedMps: number;
  readonly toSpeedMps: number;
  readonly accelerationMps2: number;
  readonly brakingBudgetMps2: number;
  readonly driveBudgetMps2: number;
}

function longitudinalShare(k: number, v: number, grip = 1): number {
  const usage = Math.min(1, k * v * v / lateralAccel(v, grip));
  return Math.sqrt(1 - usage * usage);
}

function brakeBound(k: number, slow: number, fast: number, grip = 1): number {
  return brakeAccel(slow, grip) * longitudinalShare(k, fast, grip);
}

/** Closed-loop reachability from the same force law used during execution.
 * Each edge assumes the largest curvature and smallest available brake along it. */
export function compileReachableSolo(circuitId: CircuitId, meshMm: CalibrationMeshMm = 2000,
  spanUs: IntegrationSpanUs = 50_000): ReachableModel {
  const circuit = dynamicsCircuit(circuitId);
  // Each legacy mesh divides the source step, so maximum absolute linear
  // curvature is at an endpoint, including the periodic seam.
  return compileReachablePath(circuitId, circuit.fingerprint, circuit.lapLengthMm,
    (from, to) => Math.max(Math.abs(sampleDynamicsCircuit(circuit, from).curvature),
      Math.abs(sampleDynamicsCircuit(circuit, to).curvature)), meshMm, spanUs);
}

/** Compile a supplied path without changing the solo vehicle or integration law.
 * The callback supplies the maximum absolute scaled curvature over each cell. */
export function compileReachablePath(circuitId: CircuitId, pathFingerprint: string, lapLengthMm: number,
  maxCurvature: (fromMm: number, toMm: number) => number, meshMm: CalibrationMeshMm = 2000,
  spanUs: IntegrationSpanUs = 50_000, grip = 1, topMps = TOP_MPS): ReachableModel {
  if (![1000, 2000, 4000].includes(meshMm) || ![25_000, 50_000, 100_000].includes(spanUs)) {
    throw new Error("Unsupported calibration mesh or integration span");
  }
  const n = Math.ceil(lapLengthMm / meshMm);
  const curvature = Array.from({ length: n }, (_, i) =>
    maxCurvature(i * meshMm, Math.min((i + 1) * meshMm, lapLengthMm)) / CURVATURE_SCALE);
  const speedMmps = curvature.map((k, i) =>
    Math.floor(1000 * cornerSpeed(Math.max(k, curvature[(i + n - 1) % n]), LATERAL_GRIP_RESERVE * grip, topMps)));
  for (let pass = 0; pass < 2; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const next = speedMmps[(i + 1) % n];
      let low = Math.min(speedMmps[i], next);
      let high = speedMmps[i];
      const distance = Math.min(meshMm, lapLengthMm - i * meshMm) / 1000;
      while (low < high) {
        const mid = Math.floor((low + high + 1) / 2);
        const requiredBrake = (mid * mid - next * next) / (2_000_000 * distance);
        const available = brakeBound(curvature[i], next / 1000, mid / 1000, grip) * BRAKE_NUMERICAL_RESERVE;
        if (requiredBrake <= available) low = mid;
        else high = mid - 1;
      }
      speedMmps[i] = low;
    }
  }
  const digest = fingerprintIntegers([parseInt(pathFingerprint.slice(0, 8), 16), meshMm, spanUs, ...speedMmps]);
  const fingerprint = pathFingerprint.length === 8 ? digest : `${pathFingerprint}:${digest}`;
  return Object.freeze({ version: REACHABLE_SOLO_VERSION, circuitId, circuitFingerprint: pathFingerprint,
    lapUm: lapLengthMm * 1000, meshMm, spanUs, fingerprint, speedMmps: Object.freeze(speedMmps),
    curvature: Object.freeze(curvature) });
}

export function startReachableSolo(model: ReachableModel): ReachableState {
  return { fingerprint: model.fingerprint, tick: 0, stationUm: 0, speedUmps: 0, accelerationUmps2: 0,
    laps: 0, lastCrossingUs: 0, lastLapUs: 0 };
}

function meshCell(model: ReachableModel, s: number) {
  const lapM = model.lapUm / UM_PER_M;
  let lap = Math.floor(s / lapM);
  // Compare against the reconstructed edge. Dividing a rounded metric lap
  // boundary by the fractional lap length can round to the wrong lap.
  if (s >= (lap + 1) * lapM) lap++;
  if (s < lap * lapM) lap--;
  const local = s - lap * lapM;
  const meshM = model.meshMm / 1000;
  const last = model.speedMmps.length - 1;
  let cell = Math.min(last, Math.floor(local / meshM));
  if (cell < last && s >= lap * lapM + (cell + 1) * meshM) cell++;
  const left = lap * lapM + cell * meshM;
  const right = cell === last ? (lap + 1) * lapM : lap * lapM + (cell + 1) * meshM;
  return { cell, left, right };
}

export function reachableSpeedAt(model: ReachableModel, s: number): number {
  const { cell, left, right } = meshCell(model, s);
  const enter = model.speedMmps[cell] / 1000;
  const leave = model.speedMmps[(cell + 1) % model.speedMmps.length] / 1000;
  return Math.sqrt(enter * enter + (leave * leave - enter * enter) * (s - left) / (right - left));
}

function integrateSpan(model: ReachableModel, start: { s: number; v: number; used: number }, available: number) {
  const { s, v, used } = start;
  const { cell, right } = meshCell(model, s);
  const distance = right - s;
  const target = model.speedMmps[(cell + 1) % model.speedMmps.length] / 1000;
  const k = model.curvature[cell];
  const peak = Math.max(v, Math.min(target, v + 9.81 * available));
  const rawDrive = driveAccel(peak, 1, 1, 1, 1);
  const drive = rawDrive > 0 ? rawDrive * longitudinalShare(k, peak) : rawDrive;
  const brake = brakeBound(k, Math.min(v, target), v);
  const required = (target * target - v * v) / (2 * distance);
  const a = Math.min(drive, required);
  if (a < -brake - 0.002) throw new Error(`Unreachable braking envelope at ${model.circuitId} station ${s}`);
  const edgeSpeed = Math.sqrt(Math.max(0, v * v + 2 * a * distance));
  const toEdge = 2 * distance / (v + edgeSpeed);
  const crosses = toEdge <= available;
  const t = crosses ? toEdge : available;
  const nextV = crosses ? edgeSpeed : Math.max(0, v + a * t);
  const nextS = crosses ? right : s + (v + nextV) * t / 2;
  if (!Number.isFinite(nextS) || nextS < s || nextV > cornerSpeed(k, 1, TOP_MPS) + 0.000_01) {
    throw new Error("Invalid reachable calibration motion");
  }
  return { s: nextS, v: nextV, used: used + t, atLine: crosses && (cell + 1 === model.speedMmps.length),
    evidence: { cell, fromStationM: s, toStationM: nextS, fromSpeedMps: v, toSpeedMps: nextV,
      accelerationMps2: a, brakingBudgetMps2: brake, driveBudgetMps2: drive } };
}

/** Publish a 100 ms tick. Integration stops exactly at mesh boundaries and
 * obeys one constant, bounded acceleration on each accepted span. */
export function stepReachableSolo(model: ReachableModel, state: ReachableState,
  observe?: (span: ExecutedCalibrationSpan) => void): ReachableState {
  if (state.fingerprint !== model.fingerprint || state.tick >= MAX_TICKS) throw new Error("Incompatible calibration state");
  let pose = { s: state.stationUm / UM_PER_M, v: state.speedUmps / UM_PER_M, used: 0 };
  let { laps, lastCrossingUs, lastLapUs } = state;
  for (let end = model.spanUs; end <= TICK_US; end += model.spanUs) {
    let intervals = 0;
    while (end / 1e6 - pose.used > 1e-9) {
      if (++intervals > 15) throw new Error("Calibration integrator did not finish the span");
      const next = integrateSpan(model, pose, end / 1e6 - pose.used);
      if (next.atLine) {
        const crossing = state.tick * TICK_US + Math.round(next.used * 1e6);
        lastLapUs = crossing - lastCrossingUs;
        lastCrossingUs = crossing;
        laps++;
      }
      observe?.(next.evidence);
      pose = next;
    }
  }
  // Keep the published position on the correct side of the lap seam if the
  // last unconstrained span ended within half a micrometre of a crossing.
  const stationUm = Math.min(Math.round(pose.s * UM_PER_M), (laps + 1) * model.lapUm - 1);
  const snappedLimit = reachableSpeedAt(model, stationUm / UM_PER_M);
  // Rounding in station must not push a published pose across the reachable
  // envelope. Bound the correction to quantization noise (10 micrometres/s).
  if (pose.v > snappedLimit + 1e-5) throw new Error("Calibration pose exceeded its reachable envelope");
  const speedUmps = Math.floor(Math.min(pose.v, snappedLimit) * UM_PER_M);
  return { fingerprint: state.fingerprint, tick: state.tick + 1, stationUm, speedUmps,
    accelerationUmps2: (speedUmps - state.speedUmps) * 10, laps, lastCrossingUs, lastLapUs };
}

export function saveReachableCheckpoint(model: ReachableModel, state: ReachableState): string {
  if (state.fingerprint !== model.fingerprint) throw new Error("Incompatible calibration state");
  return JSON.stringify({
    version: model.version, circuitId: model.circuitId, circuitFingerprint: model.circuitFingerprint,
    meshMm: model.meshMm, spanUs: model.spanUs, state,
  });
}

/** The solo drive has no external inputs. Replaying tick zero is sufficient
 * to validate every authoritative field in the isolated checkpoint. */
export function restoreReachableCheckpoint(json: string): { model: ReachableModel; state: ReachableState } {
  if (json.length > 2048) throw new Error("Calibration checkpoint size exceeded");
  const data = JSON.parse(json);
  if (data?.version !== REACHABLE_SOLO_VERSION || !(DYNAMICS_CIRCUITS as readonly string[]).includes(data.circuitId) ||
    !Number.isSafeInteger(data.state?.tick) || data.state.tick < 0 || data.state.tick > MAX_TICKS) {
    throw new Error("Invalid calibration checkpoint");
  }
  const model = compileReachableSolo(data.circuitId, data.meshMm, data.spanUs);
  if (model.circuitFingerprint !== data.circuitFingerprint || data.state.fingerprint !== model.fingerprint) {
    throw new Error("Incompatible calibration pack");
  }
  let state = startReachableSolo(model);
  while (state.tick < data.state.tick) state = stepReachableSolo(model, state);
  if (saveReachableCheckpoint(model, state) !== JSON.stringify(data)) throw new Error("Calibration checkpoint mismatch");
  return { model, state };
}
