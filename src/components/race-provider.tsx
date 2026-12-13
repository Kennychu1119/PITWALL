"use client";
import {
  createContext,
  useContext,
  useEffect,
  useReducer,
  useRef,
  useCallback,
  type Dispatch,
  type ReactNode,
} from "react";
import {
  initialState,
  raceReducer,
  shouldStartPlannedStop,
} from "@/simulation/demo-controller";
import type { RaceState, RaceAction } from "@/domain/race";
import { advancePlaybackClock } from "@/simulation/playback-clock";
import type { PitJourneyDurations } from "@/simulation/pit-journey";
import { EngineRaceProvider, useEngineRace } from "./engine-race-provider";
export interface PitVisual {
  /** Set by the circuit map when its path measurements are ready. */
  startedAt?: number;
  clockAtCall: number;
  speedAtCall: number;
  startDistance?: number;
  durations?: PitJourneyDurations;
  exitClockAt?: number;
}
const RaceContext = createContext<{
  state: RaceState;
  dispatch: Dispatch<RaceAction>;
  clockRef: React.RefObject<{ elapsedMs: number }>;
  pitVisualRef: React.RefObject<PitVisual | null>;
} | null>(null);
export function RaceProvider({ children }: { children: ReactNode }) {
  return <EngineRaceProvider><DemoRaceProvider>{children}</DemoRaceProvider></EngineRaceProvider>;
}

function DemoRaceProvider({ children }: { children: ReactNode }) {
  const { enabled: engineEnabled } = useEngineRace();
  const [state, reducerDispatch] = useReducer(raceReducer, initialState);
  const clockRef = useRef({ elapsedMs: 0 });
  const pitVisualRef = useRef<PitVisual | null>(null);
  const dispatch = useCallback<Dispatch<RaceAction>>((action) => {
    if (action.type === "pit") {
      pitVisualRef.current = {
        clockAtCall: clockRef.current.elapsedMs,
        speedAtCall: state.playing ? state.speed : 1,
      };
    }
    if (action.type === "seek" || action.type === "reset") {
      clockRef.current.elapsedMs = 0;
      pitVisualRef.current = null;
    }
    reducerDispatch(action);
  }, [state.playing, state.speed]);
  useEffect(() => {
    if (!state.playing || engineEnabled) return;
    let frame: number;
    let lastFrame = 0;
    const advance = (now: number) => {
      if (lastFrame) {
        // A hidden tab or suspended computer freezes this visual demo instead of jumping.
        const delta = Math.min(now - lastFrame, 250);
        const next = advancePlaybackClock(
          clockRef.current.elapsedMs,
          delta,
          state.speed,
        );
        clockRef.current.elapsedMs = next.elapsedMs;
        for (let i = 0; i < next.lapsCompleted; i++) {
          reducerDispatch({ type: "tick" });
        }
      }
      lastFrame = now;
      frame = requestAnimationFrame(advance);
    };
    frame = requestAnimationFrame(advance);
    return () => cancelAnimationFrame(frame);
  }, [state.playing, state.speed, engineEnabled]);
  useEffect(() => {
    if (engineEnabled) return;
    if (shouldStartPlannedStop(state)) dispatch({ type: "pit" });
  }, [dispatch, state, engineEnabled]);
  useEffect(() => {
    if (!state.pitActive || engineEnabled) return;
    let frame: number;
    const finish = () => {
      const visual = pitVisualRef.current;
      if (
        visual?.durations &&
        visual.startedAt !== undefined &&
        performance.now() - visual.startedAt >= visual.durations.total
      ) {
        reducerDispatch({ type: "pit-complete" });
        return;
      }
      frame = requestAnimationFrame(finish);
    };
    frame = requestAnimationFrame(finish);
    return () => cancelAnimationFrame(frame);
  }, [state.pitActive, engineEnabled]);
  return (
    <RaceContext.Provider value={{ state, dispatch, clockRef, pitVisualRef }}>
      {children}
    </RaceContext.Provider>
  );
}
export function useRace() {
  const context = useContext(RaceContext);
  if (!context) throw new Error("RaceProvider required");
  return context;
}
