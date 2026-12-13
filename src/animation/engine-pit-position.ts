import type { PitModel, PitPhase } from "../domain/strategy.ts";
import type { TyreCompound } from "../domain/simulation.ts";
import { DISTANCE_SCALE } from "../simulation/engine/fixed-progress.ts";
import { BELLARA_PIT_LENGTH, bellaraTeamBox } from "./bellara-pit-layout.ts";

export type PitVisualRoute = "main" | "pit";
export type PitVisualSegment = "entry-to-box" | "service" | "box-to-exit" | null;
export type PitVisualIndicator = "BOX" | "PIT" | "SERVICE" | "TRACK" | null;

export interface PitVisualDriver {
  readonly progressSubunits: number;
  readonly teamId: string;
  readonly pitPhase: PitPhase;
  readonly pitTargetLap: number | null;
  readonly compound: TyreCompound;
  readonly lastPitPhase: { readonly phase: PitPhase; readonly atUs: number } | null;
  readonly lastTyreFit: {
    readonly from: TyreCompound;
    readonly to: TyreCompound;
    readonly atUs: number;
  } | null;
}

export interface PitVisualProjection {
  readonly route: PitVisualRoute;
  readonly segment: PitVisualSegment;
  /** Fraction through the current illustrated pit segment, never race physics. */
  readonly segmentProgress: number;
  readonly routeDistance: number | null;
  readonly phaseStartedAtUs: number | null;
  readonly indicator: PitVisualIndicator;
  readonly tyreChange: { readonly from: TyreCompound; readonly to: TyreCompound } | null;
}

const REJOIN_INDICATOR_US = 2_000_000;
const TYRE_CHANGE_INDICATOR_US = 3_000_000;

function clamp01(value: number) {
  return Math.max(0, Math.min(1, value));
}

/**
 * Pure presentation projection of authoritative engine state.
 *
 * The pit SVG is illustrative. Segment progress comes only from engine distance,
 * pit phase and event time; calling this function cannot advance the race.
 */
export function projectPitVisual(
  driver: PitVisualDriver,
  lapUnits: number,
  pitModel: Readonly<PitModel>,
  simulationTimeMs: number,
): PitVisualProjection {
  if (!Number.isSafeInteger(lapUnits) || lapUnits <= 0 || !Number.isFinite(simulationTimeMs) || simulationTimeMs < 0) {
    throw new Error("Invalid pit presentation input");
  }
  const lapSubunits = lapUnits * DISTANCE_SCALE;
  const lapPosition = driver.progressSubunits % lapSubunits;
  const entry = pitModel.entryUnits * DISTANCE_SCALE;
  const service = pitModel.serviceUnits * DISTANCE_SCALE;
  const exit = pitModel.exitUnits * DISTANCE_SCALE;
  const serviceDistance = bellaraTeamBox(driver.teamId).distance;
  const phaseStartedAtUs = driver.lastPitPhase?.phase === driver.pitPhase ? driver.lastPitPhase.atUs : null;
  const tyreChange = driver.lastTyreFit && simulationTimeMs * 1000 - driver.lastTyreFit.atUs <= TYRE_CHANGE_INDICATOR_US
    ? { from: driver.lastTyreFit.from, to: driver.lastTyreFit.to }
    : null;

  if (driver.pitPhase === "PIT_ENTRY") {
    const segmentProgress = clamp01((lapPosition - entry) / (service - entry));
    return { route: "pit", segment: "entry-to-box", segmentProgress,
      routeDistance: segmentProgress * serviceDistance, phaseStartedAtUs, indicator: "PIT", tyreChange };
  }
  if (driver.pitPhase === "PIT_LANE") {
    const segmentProgress = clamp01((lapPosition - entry) / (service - entry));
    return {
      route: "pit",
      segment: "entry-to-box",
      segmentProgress,
      routeDistance: segmentProgress * serviceDistance,
      phaseStartedAtUs,
      indicator: "PIT",
      tyreChange,
    };
  }
  if (driver.pitPhase === "PIT_SERVICE") {
    return { route: "pit", segment: "service", segmentProgress: 1,
      routeDistance: serviceDistance, phaseStartedAtUs, indicator: "SERVICE", tyreChange };
  }
  if (driver.pitPhase === "PIT_EXIT") {
    const segmentProgress = clamp01((lapPosition - service) / (exit - service));
    return {
      route: "pit",
      segment: "box-to-exit",
      segmentProgress,
      routeDistance: serviceDistance + (BELLARA_PIT_LENGTH - serviceDistance) * segmentProgress,
      phaseStartedAtUs,
      indicator: "PIT",
      tyreChange,
    };
  }

  let indicator: PitVisualIndicator = null;
  if (driver.pitPhase === "PIT_REQUESTED" || driver.pitPhase === "PIT_COMMITTED") indicator = "BOX";
  else if (driver.lastPitPhase?.phase === "ON_TRACK"
    && simulationTimeMs * 1000 - driver.lastPitPhase.atUs <= REJOIN_INDICATOR_US) indicator = "TRACK";
  return { route: "main", segment: null, segmentProgress: 0,
    routeDistance: null, phaseStartedAtUs, indicator, tyreChange };
}

