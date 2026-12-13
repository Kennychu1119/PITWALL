export const REAL_CIRCUIT_IDS = ["monza", "suzuka", "silverstone", "spa", "monaco"] as const;
export type RealCircuitId = typeof REAL_CIRCUIT_IDS[number];
export type CircuitId = "bellara" | RealCircuitId;
export type Racecraft2026ModelVersion =
  `dynamic-events-${"f122" | "grid22"}-${CircuitId}-racecraft${"" | "-controlled"}-v13`
  | `dynamic-events-f122-${CircuitId}-racecraft${"" | "-controlled"}-${"v14" | "v15"}`;

export const RACECRAFT_2026_MODELS: readonly Racecraft2026ModelVersion[] =
  (["bellara", ...REAL_CIRCUIT_IDS] as const).flatMap(circuit =>
    (["", "-controlled"] as const).flatMap(mode => [
      `dynamic-events-f122-${circuit}-racecraft${mode}-v13` as const,
      `dynamic-events-grid22-${circuit}-racecraft${mode}-v13` as const,
      `dynamic-events-f122-${circuit}-racecraft${mode}-v14` as const,
      `dynamic-events-f122-${circuit}-racecraft${mode}-v15` as const,
    ]));

export function isRacecraft2026Model(version: string): version is Racecraft2026ModelVersion {
  return (RACECRAFT_2026_MODELS as readonly string[]).includes(version);
}
export type CurrentCircuitReference = {
  readonly id: RealCircuitId;
  readonly geometryVersion: "monza-2.0.0" | "suzuka-1.0.0" | "silverstone-1.0.0" | "spa-1.0.0" | "monaco-1.0.0";
};
export type CircuitReference = CurrentCircuitReference | {
  readonly id: "monza";
  readonly geometryVersion: "monza-1.0.0";
};

export type RealCircuitModelVersion =
  | `dynamic-events-${"f122" | "grid22"}-${RealCircuitId}-mapped-corridor${"" | "-controlled"}-v10`
  | `dynamic-events-grid22-${RealCircuitId}-balance${"" | "-controlled"}-v11`
  | DevelopmentCompetitionV12ModelVersion;

export type DevelopmentCompetitionV12ModelVersion =
  `dynamic-events-grid22-${RealCircuitId}-balance${"" | "-controlled"}-v12`;

export type DevelopmentCompetitionModelVersion =
  | `dynamic-events-grid22-${CircuitId}-balance${"" | "-controlled"}-v11`
  | DevelopmentCompetitionV12ModelVersion;

const DEVELOPMENT_COMPETITION_V12_MODELS: readonly DevelopmentCompetitionV12ModelVersion[] =
  REAL_CIRCUIT_IDS.flatMap(id =>
    (["", "-controlled"] as const).map(mode => `dynamic-events-grid22-${id}-balance${mode}-v12` as const));

export const DEVELOPMENT_COMPETITION_MODELS: readonly DevelopmentCompetitionModelVersion[] =
  [...(["bellara", ...REAL_CIRCUIT_IDS] as const).flatMap(id =>
    (["", "-controlled"] as const).map(mode => `dynamic-events-grid22-${id}-balance${mode}-v11` as const)),
  ...DEVELOPMENT_COMPETITION_V12_MODELS];

export function isDevelopmentCompetitionModel(version: string): version is DevelopmentCompetitionModelVersion {
  return (DEVELOPMENT_COMPETITION_MODELS as readonly string[]).includes(version);
}

export function isDevelopmentCompetitionV12Model(version: string): version is DevelopmentCompetitionV12ModelVersion {
  return (DEVELOPMENT_COMPETITION_V12_MODELS as readonly string[]).includes(version);
}

export const REAL_CIRCUIT_MODELS: readonly RealCircuitModelVersion[] = [
  ...REAL_CIRCUIT_IDS.flatMap(
    id => [...(["f122", "grid22"] as const).flatMap(
      roster => (["", "-controlled"] as const).map(
        mode => `dynamic-events-${roster}-${id}-mapped-corridor${mode}-v10` as const,
      ),
    ), `dynamic-events-grid22-${id}-balance-v11`, `dynamic-events-grid22-${id}-balance-controlled-v11`] as const,
  ),
  ...DEVELOPMENT_COMPETITION_V12_MODELS,
];

export function isRealCircuitModel(version: string): version is RealCircuitModelVersion {
  return (REAL_CIRCUIT_MODELS as readonly string[]).includes(version);
}

export function realCircuitIdForModel(version: RealCircuitModelVersion): RealCircuitId {
  return version.split("-")[3] as RealCircuitId;
}
