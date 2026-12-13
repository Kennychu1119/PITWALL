import { circuitGeometry } from "../../data/circuits/registry.ts";
import { realCircuit } from "../../data/circuits/real-circuits.ts";
import { REAL_CIRCUIT_IDS, type CircuitId, type CurrentCircuitReference, type RealCircuitId } from "../../domain/circuits.ts";

export const DYNAMICS_CIRCUITS = ["bellara", ...REAL_CIRCUIT_IDS] as const;
export const CIRCUIT_PACK_VERSION = "planar-centerline-1.0.0";
export const STATION_STEP_MM = 4_000;
export const CURVATURE_SCALE = 100_000_000;

const CURVATURE_WINDOW_MM = 12_000;
const SOURCE_VERSIONS = {
  monza: "monza-2.0.0", suzuka: "suzuka-1.0.0", silverstone: "silverstone-1.0.0",
  spa: "spa-1.0.0", monaco: "monaco-1.0.0",
} satisfies Record<RealCircuitId, CurrentCircuitReference["geometryVersion"]>;
const AUTHORED_HALF_WIDTH_MM = {
  bellara: 5_500, monza: 5_750, suzuka: 5_000, silverstone: 5_500,
  spa: 5_250, monaco: 3_600,
} satisfies Record<CircuitId, number>;

export interface CircuitStation {
  readonly sMm: number;
  readonly xMm: number;
  readonly yMm: number;
  readonly curvature: number;  // signed inverse metres × CURVATURE_SCALE
  readonly halfWidthMm: number; // authored usable corridor, not surveyed track edges
}

export interface CircuitPack {
  readonly id: CircuitId;
  readonly version: typeof CIRCUIT_PACK_VERSION;
  readonly sourceVersion: string;
  readonly fingerprint: string;
  readonly lapLengthMm: number;
  readonly stations: readonly CircuitStation[];
}

export function wrapStation(sMm: number, lapLengthMm: number): number {
  const remainder = sMm % lapLengthMm;
  return remainder < 0 ? remainder + lapLengthMm : remainder || 0;
}

/** Small stable compatibility fingerprint for non-adversarial experimental checkpoints. */
export function fingerprintIntegers(values: Iterable<number>): string {
  let hash = 0x811c9dc5;
  for (const value of values) {
    hash = Math.imul(hash ^ value, 0x01000193);
    hash = Math.imul(hash ^ Math.floor(value / 0x100000000), 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

const packs = new Map<CircuitId, CircuitPack>();

export function dynamicsCircuit(id: CircuitId): CircuitPack {
  const cached = packs.get(id);
  if (cached) return cached;
  const mapped = id === "bellara" ? null : realCircuit(id, SOURCE_VERSIONS[id]);
  const source = mapped ?? circuitGeometry();
  if (mapped === null && source.version !== "bellara-monitor-2.0.0") {
    throw new Error("Unsupported Bellara geometry for the solo dynamics pack");
  }
  const lapLengthMm = (mapped?.lapMeters ?? 5_000) * 1000;
  const mmPerViewUnit = lapLengthMm / source.curve.length;
  const origin = source.point(0);
  const point = (s: number) => {
    const p = source.point(wrapStation(s, lapLengthMm) / lapLengthMm);
    return { x: (p.x - origin.x) * mmPerViewUnit, y: (origin.y - p.y) * mmPerViewUnit };
  };
  const stations: CircuitStation[] = [];
  for (let sMm = 0; sMm < lapLengthMm; sMm += STATION_STEP_MM) {
    const p = point(sMm);
    const prior = point(sMm - CURVATURE_WINDOW_MM);
    const next = point(sMm + CURVATURE_WINDOW_MM);
    const ax = p.x - prior.x, ay = p.y - prior.y;
    const bx = next.x - p.x, by = next.y - p.y;
    // Signed deflection between chord centres, separated by one window length.
    const curvature = Math.round(Math.atan2(ax * by - ay * bx, ax * bx + ay * by) *
      CURVATURE_SCALE * 1000 / CURVATURE_WINDOW_MM);
    // Bound the offset coordinate away from a Frenet singularity at tight turns.
    const halfWidthMm = Math.min(AUTHORED_HALF_WIDTH_MM[id],
      Math.floor(0.35 * CURVATURE_SCALE * 1000 / Math.max(1, Math.abs(curvature))));
    stations.push(Object.freeze({ sMm, xMm: Math.round(p.x), yMm: Math.round(p.y), curvature, halfWidthMm }));
  }
  const fingerprint = fingerprintIntegers([lapLengthMm, ...stations.flatMap(
    ({ sMm, xMm, yMm, curvature, halfWidthMm }) => [sMm, xMm, yMm, curvature, halfWidthMm],
  )]);
  const pack = Object.freeze({ id, version: CIRCUIT_PACK_VERSION, sourceVersion: source.version,
    lapLengthMm, fingerprint, stations: Object.freeze(stations) });
  packs.set(id, pack);
  return pack;
}

export function stationInterval(pack: CircuitPack, sMm: number) {
  const wrapped = wrapStation(sMm, pack.lapLengthMm);
  const index = Math.floor(wrapped / STATION_STEP_MM);
  const nextIndex = (index + 1) % pack.stations.length;
  const from = pack.stations[index];
  const to = pack.stations[nextIndex];
  const distance = wrapped - from.sMm;
  const span = (nextIndex === 0 ? pack.lapLengthMm : to.sMm) - from.sMm;
  return { index, nextIndex, from, to, distance, span };
}

export function sampleDynamicsCircuit(pack: CircuitPack, sMm: number): CircuitStation {
  const { from, to, distance, span } = stationInterval(pack, sMm);
  const mix = (a: number, b: number) => a + Math.round((b - a) * distance / span);
  return { sMm: from.sMm + distance, xMm: mix(from.xMm, to.xMm), yMm: mix(from.yMm, to.yMm),
    curvature: mix(from.curvature, to.curvature), halfWidthMm: mix(from.halfWidthMm, to.halfWidthMm) };
}
