import {
  compileReachablePath, startReachableSolo, stepReachableSolo,
  type CalibrationMeshMm, type IntegrationSpanUs, type ReachableModel, type ReachableState,
} from "./reachable-solo.ts";
import { maxSampleCurvature, type PhysicalTrack } from "./physical-track.ts";

export const PHYSICAL_SOLO_VERSION = "frenet-physical-solo-1.0.0";
export type PhysicalPath = "center" | "racing-line";

export function compilePhysicalSolo(track: PhysicalTrack, path: PhysicalPath = "center",
  meshMm: CalibrationMeshMm = 2000, spanUs: IntegrationSpanUs = 50_000) {
  const { geometry, sha256 } = track;
  const line = path === "racing-line" ? geometry.referenceLine : null;
  if (path !== "center" && (!line || path !== "racing-line")) throw new Error("No qualified reference racing line");
  const lapLength = line?.lengthMm ?? geometry.lengthMm;
  const values = line?.curvature ?? geometry.samples.map(sample => sample[3]);
  const model = compileReachablePath(geometry.id, `${sha256}:${path}`, lapLength,
    (a, b) => maxSampleCurvature(values, lapLength, a, b), meshMm, spanUs);
  return Object.freeze({ model, geometryHash: sha256, path });
}

type PhysicalSolo = ReturnType<typeof compilePhysicalSolo>;

export function savePhysicalSolo(solo: PhysicalSolo, state: ReachableState) {
  if (state.fingerprint !== solo.model.fingerprint) throw new Error("Incompatible physical solo state");
  const { circuitId, meshMm, spanUs, version } = solo.model;
  return JSON.stringify({ version: PHYSICAL_SOLO_VERSION, solver: version, circuitId,
    geometryHash: solo.geometryHash, path: solo.path, meshMm, spanUs, state });
}

export function restorePhysicalSolo(json: string, track: PhysicalTrack): { model: ReachableModel; state: ReachableState } {
  if (json.length > 2500) throw new Error("Physical solo checkpoint size exceeded");
  const data = JSON.parse(json);
  if (data?.version !== PHYSICAL_SOLO_VERSION || data.geometryHash !== track.sha256 ||
    data.circuitId !== track.geometry.id || !Number.isSafeInteger(data.state?.tick) ||
    data.state.tick < 0 || data.state.tick > 100_000) throw new Error("Invalid physical solo checkpoint");
  const solo = compilePhysicalSolo(track, data.path, data.meshMm, data.spanUs);
  let state = startReachableSolo(solo.model);
  while (state.tick < data.state.tick) state = stepReachableSolo(solo.model, state);
  if (savePhysicalSolo(solo, state) !== JSON.stringify(data)) throw new Error("Physical solo checkpoint mismatch");
  return { model: solo.model, state };
}
