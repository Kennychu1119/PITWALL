export type Compound = "soft" | "medium" | "hard";
export type ViewMode = "explore" | "engineer";
export type Strategy = "balanced" | "early" | "long";
export interface Driver {
  id: string;
  name: string;
  team: string;
  color: string;
  gap: number;
  compound: Compound;
  age: number;
}
export interface RaceState {
  lap: number;
  playing: boolean;
  speed: number;
  selectedDriver: string;
  mode: ViewMode;
  strategy: Strategy;
  pitLaps: number[];
  pitActive: boolean;
  pitRequestLap: number | null;
}
export type RaceAction =
  | { type: "tick" }
  | { type: "toggle" }
  | { type: "seek"; lap: number }
  | { type: "speed"; speed: number }
  | { type: "select"; id: string }
  | { type: "mode"; mode: ViewMode }
  | { type: "strategy"; strategy: Strategy }
  | { type: "pit" }
  | { type: "pit-complete" }
  | { type: "reset" };
