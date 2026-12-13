import { advancePaceHeat, createPaceHeat, paceTelemetry, replayPaceInputs, savePaceHeat, submitPace,
  type PaceHeat, type PaceReplay } from "./pace-heat.ts";
import type { PaceMode, TyreCompound } from "../../domain/simulation.ts";
import { edgeAt, type HeatAudit, type HeatMetrics, type HeatSetup } from "./physical-heat.ts";
import type { PhysicalTrack } from "./physical-track.ts";
import type { EnergyForecast } from "./hybrid-energy.ts";
import { advanceTyreSet, DEFAULT_TYRE_ENVIRONMENT, initializeTyreSet, measuredTyreDemand, TYRE_COMPOUNDS,
  tyreNomination, tyreReservationGripPpm, tyreThermalStatus, type TyreCalibration, type TyreSetState } from "./tyre-model.ts";

export const TYRE_HEAT_VERSION = "frenet-physical-heat-tyre-1.0.0";

export interface TyreStart {
  readonly compound: TyreCompound;
  readonly temperatureMilliC?: number;
  readonly wearPpb?: number;
}

export interface TyreConfig {
  readonly trackTempMilliC: number;
  readonly starts: Readonly<Record<string, TyreStart>>;
  readonly calibration?: TyreCalibration;
}

export interface TyreHeat {
  readonly model: typeof TYRE_HEAT_VERSION;
  readonly pace: PaceHeat;
  readonly config: TyreConfig;
  readonly tyres: readonly TyreSetState[];
}

export interface TyrePerformance {
  readonly clock: () => number;
  resourceMs: number;
  carsUpdated: number;
}

export function createTyreHeat(track: PhysicalTrack, setup: HeatSetup, teamId: string, options: Partial<TyreConfig> = {}): TyreHeat {
  const nomination = tyreNomination(track.geometry.id);
  const trackTempMilliC = options.trackTempMilliC ?? DEFAULT_TYRE_ENVIRONMENT.trackTempMilliC;
  const calibration = options.calibration;
  if (calibration !== undefined && calibration !== "rc6b") throw new Error("Unknown tyre calibration");
  if (!Number.isSafeInteger(trackTempMilliC) || trackTempMilliC < 0 || trackTempMilliC > 70_000)
    throw new Error("Invalid experimental track temperature");
  const starts: Record<string, TyreStart> = {};
  const initialized = new Map<string, TyreSetState>();
  for (const car of [...setup.vehicles].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)) {
    const input = options.starts && Object.hasOwn(options.starts, car.id) ? options.starts[car.id] : undefined;
    const compound = input?.compound ?? "medium";
    if (!TYRE_COMPOUNDS.includes(compound)) throw new Error("Invalid weekend tyre choice");
    const temperatureMilliC = input?.temperatureMilliC ?? DEFAULT_TYRE_ENVIRONMENT.initialTempMilliC;
    const wearPpb = input?.wearPpb ?? 0;
    initialized.set(car.id, initializeTyreSet({ code: nomination[compound], temperatureMilliC, wearPpb }, calibration));
    Object.defineProperty(starts, car.id, { value: { compound, temperatureMilliC, wearPpb }, enumerable: true });
  }
  const grip = new Map(Array.from(initialized, ([id, tyre]) => [id, tyreReservationGripPpm(tyre)] as const));
  const pace = createPaceHeat(track, setup, teamId, grip);
  return { model: TYRE_HEAT_VERSION, pace, config: { trackTempMilliC, starts, ...(calibration && { calibration }) },
    tyres: pace.core.heat.setup.vehicles.map(car => initialized.get(car.id)!) };
}

export function submitTyrePace(run: TyreHeat, id: string, mode: PaceMode): TyreHeat {
  return { ...run, pace: submitPace(run.pace, id, mode) };
}

export function advanceTyreHeat(run: TyreHeat, metrics?: HeatMetrics, audit?: HeatAudit, timing?: TyrePerformance,
  energy?: readonly EnergyForecast[]): TyreHeat {
  const { heat } = run.pace.core;
  if (heat.drivers.every(driver => driver.finishUs !== null)) return run;
  const pace = advancePaceHeat(run.pace, metrics, audit, run.tyres.map(tyreReservationGripPpm), energy);
  const start = timing?.clock() ?? 0;
  const tyres = pace.core.heat.drivers.map((driver, slot) => {
    const previous = heat.drivers[slot], tyre = run.tyres[slot];
    const edge = edgeAt(driver.plan, heat.tick);
    // The check includes a carried or stitched edge. A terminal stationary
    // hold has zero demand and no grip requirement.
    const stationary = previous.pose.speedMmps === 0 && edge.end.speedMmps === 0 &&
      edge.end.sMm === previous.pose.sMm && edge.end.dMm === previous.pose.dMm;
    if ((edge.gripPpm ?? 0) > tyre.gripPpm || (edge.gripPpm === undefined && !stationary)) {
      throw new Error(`Tyre reservation invariant at T${heat.tick}, slot ${slot}`);
    }
    if (previous.finishUs !== null) return tyre;
    if (timing) timing.carsUpdated++;
    const demand = measuredTyreDemand(heat.road.track, previous.pose, edge.end, edge.aMmps2);
    return advanceTyreSet(tyre, demand, run.config.trackTempMilliC, run.config.calibration);
  });
  if (timing) timing.resourceMs += timing.clock() - start;
  return { ...run, pace, tyres };
}

export function tyreTelemetry(run: TyreHeat) {
  const { heat } = run.pace.core;
  return paceTelemetry(run.pace).map(row => {
    const slot = heat.setup.vehicles.findIndex(car => car.id === row.id);
    const tyre = run.tyres[slot];
    return { ...row, tyre: { ...tyre, label: run.config.starts[row.id].compound,
      thermal: tyreThermalStatus(tyre, run.config.calibration), ageLaps: tyre.distanceMm / heat.road.lapMm } };
  });
}

export function saveTyreHeat(run: TyreHeat) {
  return JSON.stringify({ version: TYRE_HEAT_VERSION, config: run.config, tyres: run.tyres, pace: JSON.parse(savePaceHeat(run.pace)) });
}

export function replayTyreInputs(run: TyreHeat, source: PaceReplay) {
  const pace = replayPaceInputs(run.pace, source);
  return pace === run.pace ? run : { ...run, pace };
}
