"use client";

import { usePathname } from "next/navigation";

import { RacePresentationProvider } from "./race-presentation";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import type { ViewMode } from "@/domain/race";

import type { PaceMode, TyreCompound } from "@/domain/simulation";

import type { StrategyScenario, StrategyState } from "@/domain/strategy";


import type { CircuitId } from "@/domain/circuits";
import { calibratedCorridorScenario, paceStrategyScenario, racecraft2026Scenario, officialLiteScenario, dynamicScenarioForFormat, racecraftScenarioForFormat, type RaceFormatId } from "@/simulation/scenarios/fictional-race-formats";

import { availableRaceTeams, configureRaceScenario, emptyRaceSetup, raceSetupReady, selectRaceFormat, selectRaceTeam, selectStartingTyre, type RaceSetup } from "@/simulation/runtime/pre-race";

import { rosterFor, installLocalRoster } from "@/data/rosters/registry";

import { advanceRuntime, createRuntime, restartRuntime, setRuntimePlaying, setRuntimeSpeed, submitPlayerAction, type PlaybackSpeed, type RaceRuntime } from "@/simulation/runtime/race-runtime";

import { makeRaceSnapshot, type RaceSnapshot } from "@/simulation/runtime/race-snapshot";

import { createRaceSave, type RaceSave } from "@/simulation/persistence/race-save";

import type { RestoredRace } from "@/simulation/persistence/race-replay";

import { browserFrameScheduler, createPlaybackRateMeter, MAX_BROWSER_TICKS_PER_FRAME, startRaceFrameLoop } from "@/simulation/runtime/race-frame-loop";

import { reviseTeamStrategy, cancelTeamActions, teamConflict, type TeamSchedulePlan, type TeamStrategyHistory } from '@/simulation/runtime/team-strategy';



interface EngineRaceContextValue {

  readonly teamStrategy: TeamStrategyHistory | undefined;

  readonly planConflict: ReturnType<typeof teamConflict>;

  readonly saveTeamPlan: (plan:TeamSchedulePlan,activate:boolean)=>void;

  readonly cancelTeamPlan: ()=>void;

  readonly circuitId: CircuitId;
  readonly chooseCircuit: (id:CircuitId)=>void;
  readonly useSeasonRoster: boolean;

  readonly chooseSeasonRoster: () => void;

  readonly gridSize: 8 | 12 | 22;

  readonly chooseGrid: (size: 8 | 12 | 22) => void;

  readonly loadLocalRoster: (json: string) => void;

  readonly enabled: boolean;

  readonly setEnabled: (enabled: boolean) => void;

  readonly snapshot: RaceSnapshot;

  readonly lifecycle: "PREPARING" | "READY" | "RUNNING" | "COMPLETE";

  readonly setup: RaceSetup;

  readonly scenario: StrategyScenario;

  readonly teams: ReturnType<typeof availableRaceTeams>;

  readonly chooseTeam: (teamId: string) => void;

  readonly chooseEventSeed: (seed: number) => void;
  readonly chooseRaceSeed: (seed: number) => void;

  readonly reliabilityEnabled: boolean;

  readonly chooseReliability: (enabled: boolean) => void;

  readonly dynamicEvents: boolean;

  readonly chooseDynamicEvents: (enabled: boolean) => void;

  readonly chooseFormat: (formatId: RaceFormatId) => void;

  readonly chooseStartingTyre: (driverId: string, compound: TyreCompound) => void;

  readonly startRace: () => void;

  readonly newRace: () => void;

  readonly playing: boolean;

  readonly speed: PlaybackSpeed;

  readonly achievedSpeed: number | null;

  readonly mode: ViewMode;

  readonly setMode: (mode: ViewMode) => void;

  readonly selectDriver: (driverId: string) => void;

  readonly commandTargetId: string;

  readonly selectCommandTarget: (driverId: string) => void;

  readonly pitTyres: Readonly<Record<string, TyreCompound>>;

  readonly choosePitTyre: (compound: TyreCompound) => void;

  readonly sendPace: (pace: PaceMode) => void;

  readonly requestPit: () => void;

  readonly togglePlaying: () => void;

  readonly changeSpeed: (speed: PlaybackSpeed) => void;

  readonly restart: () => void;

  readonly runtimeRevision: number;

  readonly captureRaceSave: () => RaceSave;

  readonly installRestoredRace: (restored: RestoredRace, expectedRevision: number) => void;

}



const EngineRaceContext = createContext<EngineRaceContextValue | null>(null);

const DEV_MODE = process.env.NODE_ENV === "development";



function firstControlledDriverId(runtime: RaceRuntime): string {

  return runtime.state.drivers.find((driver) => driver.teamId === runtime.state.scenario.controlledTeamId)?.driverId ?? "";

}



function defaultPitTyres(runtime: RaceRuntime): Readonly<Record<string, TyreCompound>> {

  return Object.fromEntries(runtime.state.drivers

    .filter((driver) => driver.teamId === runtime.state.scenario.controlledTeamId)

    .map((driver) => [driver.driverId, "hard" as TyreCompound]));

}



export function EngineRaceProvider({ children }: { children: ReactNode }) {

  const pathname = usePathname();
  const replayOpen = pathname === "/replay";
  const unifiedOpen = pathname === "/race-control";

  const [initialRuntime] = useState(() => createRuntime(paceStrategyScenario("bellara", "quick-sprint")));

  const frameRef = useRef<RaceRuntime>(initialRuntime);

  const runtimeRevisionRef = useRef(0);

  const [runtimeRevision, setRuntimeRevision] = useState(0);

  const bumpRuntimeRevision = useCallback(() => {

    runtimeRevisionRef.current += 1;

    setRuntimeRevision(runtimeRevisionRef.current);

  }, []);

  const lastPublishedTickRef = useRef(0);

  const [publishedState, setPublishedState] = useState(() => initialRuntime.state);

  const [publishedTeamStrategy,setPublishedTeamStrategy]=useState<TeamStrategyHistory|undefined>();

  const publishState=useCallback((state:StrategyState)=>{setPublishedState(state);setPublishedTeamStrategy(frameRef.current.teamStrategy);},[]);

  const [circuitId,setCircuitId] = useState<CircuitId>("bellara");
  const [useSeasonRoster, setUseSeasonRoster] = useState(true);

  const [gridSize, setGridSize] = useState<8 | 12 | 22>(22);

  const [realRoster, setRealRoster] = useState<ReturnType<typeof installLocalRoster> | null>(null);

  const [reliabilityEnabled, setReliabilityEnabled] = useState(false);

  const [dynamicEvents, setDynamicEvents] = useState(false);
  const [raceSeed, setRaceSeed] = useState(2026);

  const [setup, setSetup] = useState<RaceSetup>(emptyRaceSetup);

  const [activeScenario, setActiveScenario] = useState<StrategyScenario | null>(null);

  const chooseDynamicEvents = useCallback((enabled: boolean) => { if (!activeScenario) setDynamicEvents(enabled); }, [activeScenario]);

  const chooseEventSeed = useCallback((seed: number) => { if (!activeScenario && Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff) setSetup((current) => ({ ...current, eventSeed: seed })); }, [activeScenario]);
  const chooseRaceSeed = useCallback((seed: number) => { if (!activeScenario && Number.isSafeInteger(seed) && seed >= 0 && seed <= 0xffffffff) setRaceSeed(seed); }, [activeScenario]);

  const [enabled, updateEnabled] = useState(true);

  const [playing, updatePlaying] = useState(false);

  const [speed, updateSpeed] = useState<PlaybackSpeed>(1);

  const [achievedSpeed, setAchievedSpeed] = useState<number | null>(null);

  const [mode, setMode] = useState<ViewMode>("explore");

  const [selectedDriverId, setSelectedDriverId] = useState(() => firstControlledDriverId(initialRuntime));

  const [commandTargetId, setCommandTargetId] = useState(() => firstControlledDriverId(initialRuntime));

  const [pitTyres, setPitTyres] = useState<Readonly<Record<string, TyreCompound>>>(() => defaultPitTyres(initialRuntime));

  const chooseReliability = useCallback((value: boolean) => { if (!activeScenario) setReliabilityEnabled(value); }, [activeScenario]);

  const chooseGrid = (size: 8 | 12 | 22) => { if(activeScenario) return; setGridSize(size); if(size !== 22)setCircuitId("bellara"); setUseSeasonRoster(false); setRealRoster(null); setSetup(current => ({...current,managedTeamId:null,startingTyres:{}})); };

  const loadLocalRoster = (json: string) => { if(activeScenario) throw Error("Start a New Race before importing a roster"); setUseSeasonRoster(false); setRealRoster(installLocalRoster(json)); setCircuitId("bellara"); setGridSize(22); setSetup(current => ({...current,managedTeamId:null,startingTyres:{}})); };

  const chooseSeasonRoster = () => {

    if (activeScenario) return;

    setUseSeasonRoster(true); setGridSize(22); setRealRoster(null);

    setSetup(current => ({...current,managedTeamId:null,startingTyres:{}}));

  };

  const chooseCircuit = (id: CircuitId) => {
    if (activeScenario || id === circuitId) return;
    setCircuitId(id);
    if (id !== "bellara") chooseSeasonRoster();
    else setSetup(current => ({ ...current, managedTeamId: null, startingTyres: {} }));
  };
  const preparationScenario = useMemo(() => useSeasonRoster
    ? paceStrategyScenario(circuitId, setup.formatId, dynamicEvents)
    : gridSize === 22 ? realRoster ? calibratedCorridorScenario(setup.formatId, dynamicEvents, true)
      : racecraft2026Scenario(circuitId, setup.formatId, dynamicEvents, false, raceSeed)

    : gridSize === 12 ? officialLiteScenario(setup.formatId, dynamicEvents)

    : reliabilityEnabled ? dynamicScenarioForFormat(setup.formatId, dynamicEvents) : racecraftScenarioForFormat(setup.formatId, dynamicEvents),

  [circuitId, useSeasonRoster, gridSize, setup.formatId, dynamicEvents, realRoster, reliabilityEnabled, raceSeed]);

  const teams = useMemo(() => availableRaceTeams(preparationScenario, rosterFor(preparationScenario.roster)), [preparationScenario]);

  const lifecycle = activeScenario === null

    ? raceSetupReady(preparationScenario, setup) ? "READY" : "PREPARING"

    : publishedState.status === "completed" ? "COMPLETE" : "RUNNING";



  const chooseTeam = useCallback((teamId: string) => {

    if (activeScenario) return;

    setSetup((current) => selectRaceTeam(preparationScenario, current, teamId));

  }, [activeScenario, preparationScenario]);

  const chooseFormat = useCallback((formatId: RaceFormatId) => {

    if (activeScenario) return;

    setSetup((current) => selectRaceFormat(current, formatId));

  }, [activeScenario]);

  const chooseStartingTyre = useCallback((driverId: string, compound: TyreCompound) => {

    if (activeScenario) return;

    setSetup((current) => selectStartingTyre(preparationScenario, current, driverId, compound));

  }, [activeScenario, preparationScenario]);

  const startRace = useCallback(() => {

    if (activeScenario) return;

    const scenario = configureRaceScenario(preparationScenario, setup);

    const runtime = setRuntimePlaying(createRuntime(scenario), true);

    bumpRuntimeRevision();

    frameRef.current = runtime;

    lastPublishedTickRef.current = 0;

    publishState(runtime.state);

    setActiveScenario(scenario);

    setSelectedDriverId(firstControlledDriverId(runtime));

    setCommandTargetId(firstControlledDriverId(runtime));

    setPitTyres(defaultPitTyres(runtime));

    updateSpeed(runtime.speed);

    updatePlaying(true);

  }, [activeScenario, setup, preparationScenario, bumpRuntimeRevision, publishState]);

  const newRace = useCallback(() => {

    bumpRuntimeRevision();

    frameRef.current = createRuntime(paceStrategyScenario("bellara", "quick-sprint"));

    lastPublishedTickRef.current = 0;

    publishState(frameRef.current.state);

    setActiveScenario(null);
    setUseSeasonRoster(true);
    setGridSize(22);
    setCircuitId("bellara");
    setRealRoster(null);

    setSetup(emptyRaceSetup);

    setSelectedDriverId(firstControlledDriverId(frameRef.current));

    setCommandTargetId(firstControlledDriverId(frameRef.current));

    setPitTyres(defaultPitTyres(frameRef.current));

    updateSpeed(frameRef.current.speed);

    updatePlaying(false);

  }, [bumpRuntimeRevision, publishState]);



  useEffect(() => {

    if (!DEV_MODE) return;

    const requested = new URLSearchParams(window.location.search).get("engine") === "1";

    let remembered = false;

    try {

      if (requested) window.sessionStorage.setItem("pitwall-engine-preview", "1");

      remembered = window.sessionStorage.getItem("pitwall-engine-preview") === "1";

    } catch { /* Preview still works when browser storage is unavailable. */ }

    if (requested || remembered) {

      const frame = requestAnimationFrame(() => updateEnabled(true));

      return () => cancelAnimationFrame(frame);

    }

  }, []);



  const setEnabled = useCallback((next: boolean) => {

    if (!DEV_MODE) return;

    updateEnabled(next);

    try { window.sessionStorage.setItem("pitwall-engine-preview", next ? "1" : "0"); }

    catch { /* This preference is optional; explicit race saves report storage failures. */ }

    const url = new URL(window.location.href);

    if (next) url.searchParams.set("engine", "1");

    else url.searchParams.delete("engine");

    window.history.replaceState(null, "", url);

    if (!next) {

      frameRef.current = setRuntimePlaying(frameRef.current, false);

      updatePlaying(false);

    }

  }, []);



  const togglePlaying = useCallback(() => {

    if (!activeScenario) return;

    const next = !frameRef.current.playing && frameRef.current.state.status !== "completed";

    frameRef.current = setRuntimePlaying(frameRef.current, next);

    updatePlaying(next);

    setAchievedSpeed(null);

    lastPublishedTickRef.current = frameRef.current.state.tick;

    publishState(frameRef.current.state);

  }, [activeScenario, publishState]);

  const changeSpeed = useCallback((next: PlaybackSpeed) => {

    frameRef.current = setRuntimeSpeed(frameRef.current, next);

    updateSpeed(next);

  }, []);

  const restart = useCallback(() => {

    if (!activeScenario) return;

    bumpRuntimeRevision();

    frameRef.current = restartRuntime(frameRef.current);

    updatePlaying(false);

    lastPublishedTickRef.current = 0;

    publishState(frameRef.current.state);

    setSelectedDriverId(firstControlledDriverId(frameRef.current));

    setCommandTargetId(firstControlledDriverId(frameRef.current));

    setPitTyres(defaultPitTyres(frameRef.current));

  }, [activeScenario, bumpRuntimeRevision, publishState]);

  const selectDriver = useCallback((driverId: string) => {

    if (frameRef.current.state.drivers.some((driver) => driver.driverId === driverId)) setSelectedDriverId(driverId);

  }, []);

  const selectCommandTarget = useCallback((driverId: string) => {

    if (frameRef.current.state.drivers.some((driver) => driver.driverId === driverId

      && driver.teamId === frameRef.current.state.scenario.controlledTeamId)) setCommandTargetId(driverId);

  }, []);

  const choosePitTyre = useCallback((compound: TyreCompound) => {

    setPitTyres((current) => ({ ...current, [commandTargetId]: compound }));

  }, [commandTargetId]);

  const submit = useCallback((action: { type: "SET_PACE"; pace: PaceMode } | { type: "REQUEST_PIT"; compound: TyreCompound }) => {

    if (!activeScenario) return;

    frameRef.current = submitPlayerAction(frameRef.current, commandTargetId, action);

    lastPublishedTickRef.current = frameRef.current.state.tick;

    publishState(frameRef.current.state);

  }, [activeScenario, commandTargetId, publishState]);

  const sendPace = useCallback((pace: PaceMode) => submit({ type: "SET_PACE", pace }), [submit]);

  const requestPit = useCallback(() => submit({ type: "REQUEST_PIT", compound: pitTyres[commandTargetId] ?? "hard" }),

    [submit, pitTyres, commandTargetId]);



  const captureRaceSave = useCallback(() => {

    // Capture the authoritative ref, which can be ahead of the 5 Hz rendered snapshot.

    const runtime = activeScenario ? frameRef.current : createRuntime(configureRaceScenario(preparationScenario, setup));

    return createRaceSave(runtime, { selectedDriverId: activeScenario ? selectedDriverId : firstControlledDriverId(runtime),

      commandTargetId: activeScenario ? commandTargetId : firstControlledDriverId(runtime), mode, speed: runtime.speed });

  }, [activeScenario, preparationScenario, setup, selectedDriverId, commandTargetId, mode]);



  const installRestoredRace = useCallback((restored: RestoredRace, expectedRevision: number) => {

    if (runtimeRevisionRef.current !== expectedRevision) throw new Error("Race changed during restoration. Load again to confirm the new replacement.");

    // Single atomic handover, after validation/replay and explicit user confirmation.

    // Generation guard invalidates an old animation callback before effect cleanup.

    bumpRuntimeRevision();

    frameRef.current = restored.runtime;

    lastPublishedTickRef.current = restored.runtime.state.tick;

    publishState(restored.runtime.state);

    setActiveScenario(restored.runtime.state.scenario);

    setSetup(restored.save.initial.setup);

    setSelectedDriverId(restored.save.view.selectedDriverId);

    setCommandTargetId(restored.save.view.commandTargetId);

    setMode(restored.save.view.mode);

    setPitTyres(defaultPitTyres(restored.runtime));

    updateSpeed(restored.runtime.speed);

    updatePlaying(false);

  }, [bumpRuntimeRevision, publishState]);



  useEffect(() => {

    if (!enabled || !playing || replayOpen || unifiedOpen) return;

    let lastPublishedAt = 0;

    const revision = runtimeRevisionRef.current;

    const measureRate = createPlaybackRateMeter(frameRef.current.state.tick);

    return startRaceFrameLoop(browserFrameScheduler(window),

      () => revision === runtimeRevisionRef.current, (elapsed, now) => {

        frameRef.current = advanceRuntime(frameRef.current, elapsed, MAX_BROWSER_TICKS_PER_FRAME);

        const rate = measureRate(frameRef.current.state.tick, elapsed);

        // Panels and track receive the same immutable snapshot at most 5 Hz.

        if (frameRef.current.state.tick !== lastPublishedTickRef.current && (now - lastPublishedAt >= 200 || !frameRef.current.playing)) {

          publishState(frameRef.current.state);

          setAchievedSpeed(rate);

          lastPublishedTickRef.current = frameRef.current.state.tick;

          lastPublishedAt = now;

        }

        if (!frameRef.current.playing) {

          updatePlaying(false);

          return false;

        }

        return true;

      });

  }, [enabled, playing, runtimeRevision, replayOpen, unifiedOpen, publishState]);



  useEffect(() => {

    if (!enabled || replayOpen || unifiedOpen) return;

    const hide = () => {

      if (!document.hidden) return;

      frameRef.current = setRuntimePlaying(frameRef.current, false);

      updatePlaying(false);

      lastPublishedTickRef.current = frameRef.current.state.tick;

      publishState(frameRef.current.state);

    };

    document.addEventListener("visibilitychange", hide);

    return () => document.removeEventListener("visibilitychange", hide);

  }, [enabled, replayOpen, unifiedOpen, publishState]);



  const snapshot = useMemo(() => makeRaceSnapshot(publishedState, selectedDriverId), [publishedState, selectedDriverId]);

  return (

    <EngineRaceContext.Provider value={{ circuitId, chooseCircuit, useSeasonRoster, chooseSeasonRoster, gridSize, chooseGrid, loadLocalRoster, enabled, setEnabled, snapshot, lifecycle, setup,

      scenario: activeScenario ?? preparationScenario, reliabilityEnabled, chooseReliability, dynamicEvents, chooseDynamicEvents, chooseEventSeed, chooseRaceSeed, teams, chooseTeam, chooseFormat, chooseStartingTyre, startRace, newRace, playing, speed, achievedSpeed,

      mode, setMode, selectDriver, commandTargetId, selectCommandTarget, pitTyres, choosePitTyre,

      teamStrategy:publishedTeamStrategy,planConflict:teamConflict({state:publishedState,teamStrategy:publishedTeamStrategy,playing,speed,accumulatorMs:0,playerJournal:[]}),

      saveTeamPlan:(plan,active)=>{frameRef.current=reviseTeamStrategy(frameRef.current,plan,active,active?'Plan explicitly activated':'Draft saved');publishState({...frameRef.current.state});},

      cancelTeamPlan:()=>{frameRef.current=cancelTeamActions(frameRef.current);publishState({...frameRef.current.state});},

      sendPace, requestPit, togglePlaying, changeSpeed, restart, runtimeRevision, captureRaceSave, installRestoredRace }}>

      <RacePresentationProvider value={{ snapshot, playing, mode, runtimeRevision, commandTargetId, selectDriver }}>{children}</RacePresentationProvider>

    </EngineRaceContext.Provider>

  );

}



export function useEngineRace() {

  const context = useContext(EngineRaceContext);

  if (!context) throw new Error("EngineRaceProvider required");

  return context;

}

