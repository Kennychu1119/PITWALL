"use client";
import { createContext, useContext, type ReactNode } from "react";
import type { RaceSnapshot } from "@/simulation/runtime/race-snapshot";
import type { ViewMode } from "@/domain/race";

/** Read-only view contract shared by live and replay. No command or load API. */
export interface RacePresentation {
  snapshot: RaceSnapshot;
  playing: boolean;
  mode: ViewMode;
  runtimeRevision: number;
  commandTargetId: string;
  selectDriver: (id: string) => void;
}
const Context = createContext<RacePresentation | null>(null);
export function RacePresentationProvider({ value, children }: { value: RacePresentation; children: ReactNode }) {
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useRacePresentation() {
  const value = useContext(Context);
  if (!value) throw new Error("Race presentation provider required");
  return value;
}
