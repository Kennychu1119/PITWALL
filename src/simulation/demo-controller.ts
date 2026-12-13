import type { RaceState, RaceAction, Driver } from "@/domain/race";
import { TOTAL_LAPS, strategies } from "../data/demo.ts";
// Scripted interface playback only. No racing physics or forecast model.
export const initialState: RaceState = {
  lap: 18,
  playing: false,
  speed: 1,
  selectedDriver: "KAI",
  mode: "explore",
  strategy: "balanced",
  pitLaps: [],
  pitActive: false,
  pitRequestLap: null,
};
export function raceReducer(state: RaceState, action: RaceAction): RaceState {
  switch (action.type) {
    case "tick":
      return {
        ...state,
        lap: Math.min(TOTAL_LAPS, state.lap + 1),
        playing: state.lap + 1 < TOTAL_LAPS,
      };
    case "toggle":
      return { ...state, playing: state.lap < TOTAL_LAPS && !state.playing };
    case "seek":
      return {
        ...state,
        lap: Math.max(1, Math.min(TOTAL_LAPS, Math.round(action.lap))),
        playing: false,
        pitActive: false,
        pitRequestLap: null,
      };
    case "speed":
      return { ...state, speed: action.speed };
    case "select":
      return { ...state, selectedDriver: action.id };
    case "mode":
      return { ...state, mode: action.mode };
    case "strategy":
      return { ...state, strategy: action.strategy };
    case "pit":
      return state.pitActive || state.lap === TOTAL_LAPS
        ? state
        : { ...state, pitActive: true, pitRequestLap: state.lap };
    case "pit-complete":
      return state.pitActive && state.pitRequestLap !== null
        ? {
            ...state,
            pitLaps: [...state.pitLaps, state.pitRequestLap],
            pitActive: false,
            pitRequestLap: null,
          }
        : state;
    case "reset":
      return { ...initialState, mode: state.mode };
  }
}
export function driverSnapshot(driver: Driver, state: RaceState) {
  const visibleStops = visiblePitStops(state);
  const stopped = driver.id === "KAI" && visibleStops.length > 0;
  const latestStop = visibleStops.at(-1);
  return {
    ...driver,
    compound: stopped ? ("hard" as const) : driver.compound,
    age: stopped
      ? state.lap - latestStop!
      : Math.max(0, driver.age + state.lap - 18),
    gap: driver.gap + (stopped ? 22 * visibleStops.length : 0),
  };
}

export function visiblePitStops(state: RaceState) {
  return state.pitLaps.filter((lap) => lap <= state.lap).sort((a, b) => a - b);
}

export function shouldStartPlannedStop(state: RaceState) {
  return (
    state.playing &&
    !state.pitActive &&
    state.lap === strategies[state.strategy].pit &&
    !state.pitLaps.includes(state.lap)
  );
}
