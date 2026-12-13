import type { PaceMode, RaceGap, TyreCompound } from "../../domain/simulation.ts";
import type { StrategyEvent, StrategyState } from "../../domain/strategy.ts";
import { DISTANCE_SCALE } from "./fixed-progress.ts";
import { effectiveLapTimeMs, modeledWearPerLapSubunits, tyreDegradationMs } from "./pace-model.ts";

type EventOf<T extends StrategyEvent["type"]> = Extract<StrategyEvent, { type: T }>;

export interface PaceImpact {
  readonly event: EventOf<"pace-applied">;
  readonly lapTimeDeltaMs: number;
  /** Change in capped wear over one lap-equivalent distance, expressed in lap equivalents. */
  readonly beforeWearLapsPerLap: number;
  readonly afterWearLapsPerLap: number;
}

export interface PitImpact {
  readonly fit: EventOf<"tyre-fitted">;
  readonly committedAt: EventOf<"pit-phase"> | null;
  readonly entryAt: EventOf<"pit-phase"> | null;
  readonly serviceAt: EventOf<"pit-phase"> | null;
  readonly returnAt: EventOf<"pit-phase"> | null;
  readonly oldTyreAgeLaps: number;
  readonly serviceDurationUs: number | null;
  /** Observed pit-section elapsed time; never a counterfactual time loss. */
  readonly entryToReturnUs: number | null;
  readonly positionAtCommitTick: number | null;
  readonly positionAtReturnTick: number | null;
  readonly pitLapTimeUs: number | null;
}

export interface GapTrendSegment {
  readonly aheadDriverId: string;
  readonly samples: readonly EventOf<"gap-sample">[];
}

export interface DriverStrategyTelemetry {
  readonly driverId: string;
  readonly startingCompound: TyreCompound;
  readonly model: {
    readonly baselineLapTimeMs: number;
    readonly compoundOffsetMs: number;
    readonly degradationPenaltyMs: number;
    readonly paceOffsetMs: number;
    readonly effectiveLapTimeMs: number;
    readonly wearLapsPerLap: number;
    readonly wearLimitLaps: number;
    readonly degradationMsPerWearLap: number;
    readonly compoundWearSensitivityPpm: number;
    readonly paceWearMultiplierPpm: number;
    readonly paceMode: PaceMode;
  };
  readonly paceImpacts: readonly PaceImpact[];
  readonly laps: readonly EventOf<"lap-time">[];
  readonly lapAgeLaps: Readonly<Record<number, number>>;
  readonly sectors: readonly { readonly lap: number; readonly gateIndex: number; readonly durationUs: number; readonly atUs: number }[];
  readonly gapSamples: readonly EventOf<"gap-sample">[];
  readonly gapSegments: readonly GapTrendSegment[];
  readonly pits: readonly PitImpact[];
  readonly positionChanges: readonly EventOf<"position-change">[];
}

/** Separate lines whenever the ahead car changes or the gate gap is unavailable. */
export function segmentGapTrend(samples: readonly EventOf<"gap-sample">[]): readonly GapTrendSegment[] {
  const segments: GapTrendSegment[] = [];
  let previousValidIndex = -2;
  for (let index = 0; index < samples.length; index++) {
    const sample = samples[index];
    if (sample.gap.kind !== "time" || sample.aheadDriverId === null) continue;
    const previous = segments.at(-1);
    if (!previous || previous.aheadDriverId !== sample.aheadDriverId
      || index !== previousValidIndex + 1) {
      segments.push({ aheadDriverId: sample.aheadDriverId, samples: [sample] });
    } else {
      segments[segments.length - 1] = { ...previous, samples: [...previous.samples, sample] };
    }
    previousValidIndex = index;
  }
  return segments;
}

/** Pure projection of recorded race events and the current engine state. */
export function getDriverStrategyTelemetry(state: StrategyState, driverId: string,
  events: readonly StrategyEvent[] = state.strategyEvents.filter(event => event.driverId === driverId),
): DriverStrategyTelemetry {
  const driver = state.drivers.find((item) => item.driverId === driverId);
  if (!driver) throw new Error(`Unknown driver ID: ${driverId}`);
  const lapSubunits = state.scenario.lapUnits * DISTANCE_SCALE;
  const tyre = state.scenario.compoundModel[driver.compound];
  const model = {
    baselineLapTimeMs: driver.baselineLapTimeMs,
    compoundOffsetMs: tyre.freshOffsetMs,
    degradationPenaltyMs: tyreDegradationMs(driver, state.scenario),
    paceOffsetMs: state.scenario.paceModel[driver.paceMode].lapOffsetMs,
    effectiveLapTimeMs: effectiveLapTimeMs(driver, state.scenario),
    wearLapsPerLap: modeledWearPerLapSubunits(driver, state.scenario, driver.paceMode) / lapSubunits,
    wearLimitLaps: tyre.maxModeledWearLaps,
    degradationMsPerWearLap: tyre.degradationMsPerWearLap,
    compoundWearSensitivityPpm: tyre.wearSensitivityPpm,
    paceWearMultiplierPpm: state.scenario.paceModel[driver.paceMode].wearMultiplierPpm,
    paceMode: driver.paceMode,
  };
  const paceImpacts = events.filter((event): event is EventOf<"pace-applied"> => event.type === "pace-applied").map((event) => ({
    event, lapTimeDeltaMs: event.afterLapTimeMs - event.beforeLapTimeMs,
    beforeWearLapsPerLap: event.beforeWearPerLapSubunits / lapSubunits,
    afterWearLapsPerLap: event.afterWearPerLapSubunits / lapSubunits,
  }));
  const laps = events.filter((event): event is EventOf<"lap-time"> => event.type === "lap-time");
  const gapSamples = events.filter((event): event is EventOf<"gap-sample"> => event.type === "gap-sample");
  const phases = events.filter((event): event is EventOf<"pit-phase"> => event.type === "pit-phase");
  const fits = events.filter((event): event is EventOf<"tyre-fitted"> => event.type === "tyre-fitted");
  const pits = fits.map((fit, index): PitImpact => {
    const afterPrevious = fits[index - 1]?.atUs ?? -1;
    const beforeFit = phases.filter((event) => event.atUs > afterPrevious && event.atUs <= fit.atUs);
    const committedAt = beforeFit.findLast((event) => event.phase === "PIT_COMMITTED") ?? null;
    const entryAt = beforeFit.findLast((event) => event.phase === "PIT_ENTRY") ?? null;
    const serviceAt = beforeFit.findLast((event) => event.phase === "PIT_SERVICE") ?? null;
    const returnAt = phases.find((event) => event.phase === "ON_TRACK" && event.atUs > fit.atUs
      && event.atUs < (fits[index + 1]?.atUs ?? Infinity)) ?? null;
    return {
      fit, committedAt, entryAt, serviceAt, returnAt,
      oldTyreAgeLaps: fit.oldTyreAgeSubunits / lapSubunits,
      serviceDurationUs: serviceAt ? fit.atUs - serviceAt.atUs : null,
      entryToReturnUs: entryAt && returnAt ? returnAt.atUs - entryAt.atUs : null,
      positionAtCommitTick: committedAt?.positionAtTickEnd ?? null,
      positionAtReturnTick: returnAt?.positionAtTickEnd ?? null,
      pitLapTimeUs: laps.find((lap) => lap.lap === fit.lap && lap.atUs >= fit.atUs)?.durationUs ?? null,
    };
  });
  return {
    driverId, startingCompound: state.scenario.entries.find((entry) => entry.driverId === driverId)!.startingCompound,
    model, paceImpacts, laps,
    lapAgeLaps: Object.fromEntries(laps.map((lap) => [lap.lap, lap.tyreAgeSubunits / lapSubunits])),
    sectors: driver.timing.map((crossing) => ({ lap: crossing.lap, gateIndex: crossing.gateIndex,
      durationUs: crossing.sectorTimeUs, atUs: crossing.atUs })),
    gapSamples, gapSegments: segmentGapTrend(gapSamples), pits,
    positionChanges: events.filter((event): event is EventOf<"position-change"> => event.type === "position-change"),
  };
}

export function gapTrendLabel(gap: RaceGap): string {
  if (gap.kind === "leader") return "LEADER";
  if (gap.kind === "laps") return `+${gap.laps} LAP${gap.laps === 1 ? "" : "S"}`;
  if (gap.kind === "unavailable") return "UNAVAILABLE";
  return `≈+${(gap.deltaUs / 1_000_000).toFixed(3)} S`;
}
