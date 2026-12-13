import type { RealCircuitId } from "../../domain/circuits.ts";
import { REAL_CIRCUIT_IDS } from "../../domain/circuits.ts";
import { wrapStation } from "./circuit-pack.ts";

export const PHYSICAL_TRACK_VERSION = "physical-road-1.0.0";
const MICRO = 1_000_000;
const TAU = 2 * Math.PI * MICRO;

// Arc station is implicit: index * lengthMm / samples.length. XY is metric
// east/north (orientation immaterial); positive d is the driver's left.
type PhysicalSample = readonly [
  xMm: number, yMm: number, headingUrad: number, curvatureE8: number, nxPpm: number, nyPpm: number,
  leftMm: number | null, rightMm: number | null, lineOffsetMm: number | null,
];
interface SourceIdentity {
  readonly repository: string;
  readonly revision: string;
  readonly path: string;
  readonly url: string;
  readonly sha256: string;
}

export interface PhysicalGeometry {
  readonly version: typeof PHYSICAL_TRACK_VERSION;
  readonly id: RealCircuitId;
  readonly drivingDirection: "source-forward" | "reversed";
  readonly source: readonly SourceIdentity[];
  readonly originReference: {
    readonly kind: "estimated-control-line";
    readonly originalStationMm: number;
    readonly anchorLonLat: readonly [number, number];
  };
  readonly lengthMm: number;
  readonly spacingMm: number;
  readonly widthStatus: "imagery-derived" | "unavailable";
  readonly boundaryStatus: "source-consistent" | "provisional" | "unavailable";
  readonly elevationStatus: "unavailable";
  readonly topology: readonly { readonly firstMm: number; readonly secondMm: number; readonly kind: "grade-separated" }[];
  readonly samples: readonly PhysicalSample[];
  readonly referenceLine: { readonly lengthMm: number; readonly curvature: readonly number[] } | null;
}

export interface PhysicalTrack {
  readonly sha256: string;
  readonly geometry: PhysicalGeometry;
}

const hex = /^[a-f0-9]{64}$/;

/** Read a static experimental artifact. Works in Chromium and Node. */
export async function readPhysicalTrack(text: string, expectedHash?: string): Promise<PhysicalTrack> {
  if (text.length > 500_000) throw new Error("Physical track file too large");
  const pack = JSON.parse(text) as PhysicalTrack;
  const g = pack?.geometry;
  if (!g || g.version !== PHYSICAL_TRACK_VERSION || !REAL_CIRCUIT_IDS.includes(g.id) ||
    !hex.test(pack.sha256) || (expectedHash !== undefined && pack.sha256 !== expectedHash)) {
    throw new Error("Incompatible physical track");
  }
  const bytes = new TextEncoder().encode(JSON.stringify(g));
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    x => x.toString(16).padStart(2, "0")).join("");
  if (hash !== pack.sha256) throw new Error("Physical track checksum mismatch");
  if (!Number.isSafeInteger(g.lengthMm) || g.lengthMm < 1_000_000 || g.lengthMm > 20_000_000 ||
    !Array.isArray(g.samples) || g.samples.length < 200 || g.samples.length > 10_000 ||
    g.spacingMm !== Math.round(g.lengthMm / g.samples.length) || g.spacingMm < 1000 || g.spacingMm > 5000 ||
    !["source-consistent", "provisional", "unavailable"].includes(g.boundaryStatus) ||
    g.elevationStatus !== "unavailable" ||
    g.widthStatus !== (g.boundaryStatus === "unavailable" ? "unavailable" : "imagery-derived") ||
    g.samples.some(row => !Array.isArray(row) || row.length !== 9 ||
      !row.slice(0, 6).every(Number.isSafeInteger) ||
      (g.widthStatus === "unavailable" ? row.slice(6).some(x => x !== null)
        : !row.slice(6).every(Number.isSafeInteger) || (row[6] ?? 0) <= 0 || (row[7] ?? 0) <= 0))) {
    throw new Error("Invalid physical track samples");
  }
  if (!["source-forward", "reversed"].includes(g.drivingDirection) ||
    g.originReference?.kind !== "estimated-control-line" ||
    !Number.isSafeInteger(g.originReference.originalStationMm) ||
    !Array.isArray(g.originReference.anchorLonLat) || g.originReference.anchorLonLat.length !== 2 ||
    !g.originReference.anchorLonLat.every(Number.isFinite) ||
    !Array.isArray(g.source) || g.source.length < 1 || g.source.some(source =>
      !/^[a-f0-9]{40}$/.test(source?.revision) || !hex.test(source.sha256)) ||
    !Array.isArray(g.topology) || g.topology.length !== (g.id === "suzuka" ? 1 : 0) ||
    g.topology.some(x => x.kind !== "grade-separated" || !Number.isSafeInteger(x.firstMm) ||
      !Number.isSafeInteger(x.secondMm) || x.firstMm < 0 || x.secondMm >= g.lengthMm || x.firstMm >= x.secondMm)) {
    throw new Error("Invalid physical track metadata");
  }
  if (g.referenceLine && (g.widthStatus === "unavailable" || !Number.isSafeInteger(g.referenceLine.lengthMm) ||
    g.referenceLine.lengthMm < 1_000_000 || g.referenceLine.lengthMm > 20_000_000 ||
    !Array.isArray(g.referenceLine.curvature) || g.referenceLine.curvature.length < 200 ||
    g.referenceLine.curvature.length > 10_000 || !g.referenceLine.curvature.every(Number.isSafeInteger))) {
    throw new Error("Invalid physical racing line");
  }
  for (const source of g.source) Object.freeze(source);
  for (const crossing of g.topology) Object.freeze(crossing);
  for (const row of g.samples) Object.freeze(row);
  if (g.referenceLine) Object.freeze(Object.freeze(g.referenceLine).curvature);
  Object.freeze(g.originReference.anchorLonLat);
  Object.freeze(g.originReference);
  Object.freeze(g.source);
  Object.freeze(g.topology);
  Object.freeze(g.samples);
  Object.freeze(g);
  return Object.freeze(pack);
}

function interval(length: number, count: number, station: number) {
  const u = wrapStation(station, length) * count / length;
  const i = Math.min(count - 1, Math.floor(u));
  return { i, j: (i + 1) % count, t: u - i };
}

export function samplePhysicalTrack(track: PhysicalTrack, stationMm: number) {
  const { lengthMm, samples } = track.geometry;
  const { i, j, t } = interval(lengthMm, samples.length, stationMm);
  const a = samples[i], b = samples[j];
  const mix = (x: number, y: number) => x + (y - x) * t;
  const optional = (key: 6 | 7 | 8) => a[key] === null || b[key] === null ? null : mix(a[key], b[key]);
  const turn = wrapStation(b[2] - a[2] + TAU / 2, TAU) - TAU / 2;
  const nx = mix(a[4], b[4]), ny = mix(a[5], b[5]);
  const norm = Math.hypot(nx, ny);
  return {
    segment: i, xMm: mix(a[0], b[0]), yMm: mix(a[1], b[1]),
    headingRad: (a[2] + turn * t) / MICRO, curvatureE8: mix(a[3], b[3]),
    nx: nx / norm, ny: ny / norm, leftMm: optional(6), rightMm: optional(7), lineOffsetMm: optional(8),
  };
}

export function physicalPosition(track: PhysicalTrack, sMm: number, dMm = 0) {
  const position = samplePhysicalTrack(track, sMm);
  return { xMm: position.xMm + position.nx * dMm, yMm: position.yMm + position.ny * dMm };
}

/** The caller supplies the route branch. XY alone is ambiguous at Suzuka. */
export function projectNearStation(track: PhysicalTrack, xMm: number, yMm: number, hintMm: number, searchMm = 30_000) {
  const { lengthMm, samples } = track.geometry;
  if (!(searchMm > 0 && searchMm <= 200_000)) throw new Error("Projection requires a local station hint");
  const step = lengthMm / samples.length;
  const from = Math.floor((hintMm - searchMm) / step);
  const to = Math.ceil((hintMm + searchMm) / step);
  let best = { stationMm: hintMm, errorMm: Infinity };
  for (let i = from; i < to; i++) {
    const a = samples[wrapStation(i, samples.length)], b = samples[wrapStation(i + 1, samples.length)];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((xMm - a[0]) * dx + (yMm - a[1]) * dy) / (dx * dx + dy * dy)));
    const errorMm = Math.hypot(xMm - a[0] - t * dx, yMm - a[1] - t * dy);
    if (errorMm < best.errorMm) best = { stationMm: (i + t) * step, errorMm };
  }
  const s = samplePhysicalTrack(track, best.stationMm);
  return { ...best, lateralMm: (xMm - s.xMm) * s.nx + (yMm - s.yMm) * s.ny };
}

/** Pairs on separate topological routes cannot interact merely from an XY hit. */
export function signedTrackGap(track: PhysicalTrack, aMm: number, bMm: number) {
  const lap = track.geometry.lengthMm;
  return wrapStation(bMm - aMm + lap / 2, lap) - lap / 2;
}

export function maxSampleCurvature(values: readonly number[], lengthMm: number, fromMm: number, toMm: number) {
  const scaled = (s: number) => s * values.length / lengthMm;
  const from = scaled(fromMm), to = scaled(toMm);
  const value = (u: number) => values[wrapStation(u, values.length)];
  const at = (u: number) => {
    const i = Math.floor(u);
    const t = u - i;
    return (1 - t) * value(i) + t * value(i + 1);
  };
  let max = Math.max(Math.abs(at(from)), Math.abs(at(to)));
  for (let i = Math.ceil(from); i <= Math.floor(to); i++) max = Math.max(max, Math.abs(value(i)));
  return max;
}
