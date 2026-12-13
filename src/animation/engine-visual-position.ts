import type { PitModel } from "../domain/strategy.ts";
import { DISTANCE_SCALE } from "../simulation/engine/fixed-progress.ts";
import {
  BELLARA_FINISH_DISTANCE, BELLARA_PIT_LENGTH,
  bellaraPitPoint, bellaraTeamBox, type Point,
} from "./bellara-pit-layout.ts";
import type { PitVisualDriver, PitVisualRoute, PitVisualSegment } from "./engine-pit-position.ts";
import { uniformCircuitDistance } from "./engine-track-position.ts";

export interface CircuitGeometry {
  readonly length: number;
  readonly pointAtDistance: (distance: number) => Point;
}

export interface DriverVisualPosition extends Point {
  readonly route: PitVisualRoute;
  readonly segment: PitVisualSegment;
  readonly routeDistance: number;
  readonly phaseProgress: number;
  readonly progressSubunits: number;
}

function clamp01(value: number) { return Math.max(0, Math.min(1, value)); }

/**
 * Samples a car between two authoritative snapshots along connected paths.
 * Alpha only smooths presentation. It cannot move the engine or complete a stop.
 */
export function getDriverVisualPosition(
  previous: PitVisualDriver | null,
  current: PitVisualDriver,
  lapUnits: number,
  pitModel: Readonly<PitModel>,
  geometry: CircuitGeometry,
  renderAlpha: number,
  fromProgressSubunits = previous?.progressSubunits ?? current.progressSubunits,
): DriverVisualPosition {
  if (!Number.isFinite(renderAlpha) || renderAlpha < 0 || renderAlpha > 1
    || !Number.isSafeInteger(lapUnits) || lapUnits <= 0 || geometry.length <= BELLARA_FINISH_DISTANCE
    || !Number.isFinite(fromProgressSubunits) || fromProgressSubunits < 0
    || current.progressSubunits < fromProgressSubunits) throw new Error("Invalid visual sample");
  // At the endpoint retain the engine's exact integer distance. A floating
  // interpolation can round a large subunit value a fraction above it.
  const progressSubunits = renderAlpha === 1 ? current.progressSubunits
    : fromProgressSubunits + (current.progressSubunits - fromProgressSubunits) * renderAlpha;
  const lapSubunits = lapUnits * DISTANCE_SCALE;
  const lap = Math.floor(progressSubunits / lapSubunits);
  const fraction = progressSubunits % lapSubunits / lapSubunits;
  const entryFraction = pitModel.entryUnits / lapUnits;
  const serviceFraction = pitModel.serviceUnits / lapUnits;
  const exitFraction = pitModel.exitUnits / lapUnits;
  const activePitLap = current.pitTargetLap ?? previous?.pitTargetLap ?? null;

  if (activePitLap === lap && fraction >= entryFraction && fraction < exitFraction) {
    const serviceDistance = bellaraTeamBox(current.teamId).distance;
    const approachingBox = fraction < serviceFraction;
    const phaseProgress = approachingBox
      ? clamp01((fraction - entryFraction) / (serviceFraction - entryFraction))
      : clamp01((fraction - serviceFraction) / (exitFraction - serviceFraction));
    const routeDistance = approachingBox
      ? serviceDistance * phaseProgress
      : serviceDistance + (BELLARA_PIT_LENGTH - serviceDistance) * phaseProgress;
    const segment: PitVisualSegment = current.pitPhase === "PIT_SERVICE"
      && progressSubunits === current.progressSubunits ? "service"
      : approachingBox ? "entry-to-box" : "box-to-exit";
    return { ...bellaraPitPoint(routeDistance), route: "pit", segment,
      routeDistance, phaseProgress, progressSubunits };
  }

  const routeDistance = uniformCircuitDistance(geometry.length, BELLARA_FINISH_DISTANCE, fraction);
  const point = geometry.pointAtDistance(routeDistance);
  return { x: point.x, y: point.y, route: "main", segment: null, routeDistance,
    phaseProgress: fraction, progressSubunits };
}
