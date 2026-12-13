import { DISTANCE_SCALE } from "../simulation/engine/fixed-progress.ts";

/** Presentation-only fractional circuit position from authoritative distance. */
export function engineTrackFraction(progressSubunits: number, lapUnits: number): number {
  if (!Number.isFinite(progressSubunits) || progressSubunits < 0 || !Number.isSafeInteger(lapUnits) || lapUnits <= 0) throw new Error("Invalid simulated track progress");
  const lapSubunits = lapUnits * DISTANCE_SCALE;
  return (progressSubunits % lapSubunits) / lapSubunits;
}

export function illustratedPathDistance(pathLength: number, finishLineOffset: number, lapFraction: number): number {
  if (!Number.isFinite(pathLength) || pathLength <= 0 || !Number.isFinite(finishLineOffset)
    || !Number.isFinite(lapFraction) || lapFraction < 0 || lapFraction >= 1) throw new Error("Invalid illustrated track mapping");
  return ((finishLineOffset + lapFraction * pathLength) % pathLength + pathLength) % pathLength;
}

/**
 * Maps normalized engine progress uniformly around the complete illustrated
 * circuit. This keeps the marker's visual pixels-per-lap-fraction consistent;
 * SVG distance remains presentation-only and never feeds back into physics.
 */
export function uniformCircuitDistance(pathLength: number, finishLineOffset: number, lapFraction: number): number {
  return illustratedPathDistance(pathLength, finishLineOffset, lapFraction);
}
