import type { HeatSetup } from "@/simulation/dynamics/physical-heat";

export type LabBoot = { readonly state: string; readonly digest: string } | { readonly setup: HeatSetup };
export type CheckpointAction = "Save" | "Load" | "Replay" | "Branch";
export type LabRequest =
  | { type: "init"; geometry: string; boot: LabBoot; slot: string; diagnostics?: boolean }
  | { type: "play"; rate: number; limit: number; commandId?: number }
  | { type: "pause" | "digest"; commandId?: number }
  | { type: "clock-sync"; commandId: number; mainSentAt: number }
  | { type: "checkpoint"; action: CheckpointAction; legacy: string | null; commandId?: number };
export type LabView = {
  sequence: number;
  tick: number;
  laps: number;
  phase: string;
  finished: boolean;
  rows: { id: string; laps: number }[];
};
export type Stats = { count: number; mean: number; p50: number; p95: number; p99: number; max: number };
export type LabReply =
  | { type: "view"; view: LabView }
  | { type: "ready"; circuit: string; view: LabView; stages: Record<string, number> }
  | { type: "stopped"; view: LabView; startTick: number; rate: number; elapsedMs: number;
    backlog: number; ticks: Stats; rawTickMs: number[]; tickReads: number[];
    diagnosticEvents?: Array<Record<string, string | number | null>>; tickStarts?: number[]; commandQueueDepth?: number }
  | { type: "checkpoint"; view: LabView; action: CheckpointAction; stages: Record<string, number> }
  | { type: "digest"; digest: string }
  | { type: "ack"; commandId: number; command: LabRequest["type"]; tick: number; workerAt: number; effectiveTick: number | null }
  | { type: "clock-sync"; commandId: number; mainSentAt: number; workerReceivedAt: number; workerSentAt: number }
  | { type: "error"; message: string };

export function stats(samples: number[]): Stats {
  const values = [...samples].sort((a, b) => a - b);
  const quantile = (p: number) => values[Math.max(0, Math.ceil(p * values.length) - 1)] ?? 0;
  return { count: values.length, mean: values.reduce((a, b) => a + b, 0) / Math.max(1, values.length),
    p50: quantile(.50), p95: quantile(.95), p99: quantile(.99), max: values.at(-1) ?? 0 };
}
