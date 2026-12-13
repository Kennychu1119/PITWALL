export type ControlPhase = "GREEN" | "LOCAL_YELLOW" | "VSC_ACTIVE" | "SC_DEPLOYING" | "SC_ACTIVE" | "SC_ENDING" | "RESTART";
export interface CautionEvent {
  readonly id: string;
  readonly type: "LOCAL_YELLOW" | "VSC" | "SC";
  readonly triggerTick: number;
  readonly durationTicks: number;
  readonly interval: { readonly from: number; readonly to: number } | null;
  readonly description: string;
}
export interface RaceControlModel {
  readonly manifestVersion: 1;
  readonly mode: "CONTROLLED" | "DYNAMIC";
  readonly eventSeed: number;
  readonly manifest: readonly CautionEvent[];
  readonly yellowPacePpm: number;
  readonly vscPacePpm: number;
  readonly scLapTimeMs: number;
  readonly catchupLapTimeMs: number;
  readonly deploymentTicks: number;
  readonly restartTicks: number;
  readonly queueUnits: number;
}
export interface RaceControlState {
  readonly phase: ControlPhase;
  readonly activeEventId: string | null;
  readonly sinceTick: number;
  readonly restartLeaderId: string | null;
  readonly restartAtUnits: number | null;
  readonly history: readonly { readonly tick: number; readonly phase: ControlPhase; readonly eventId: string | null }[];
}
