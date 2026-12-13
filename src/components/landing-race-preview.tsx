"use client";
import { useEngineRace } from "./engine-race-provider";
import { EngineTrackMap } from "./engine-track-map";
import { TrackMap } from "./track-map";
import { circuitGeometry } from "@/data/circuits/registry";

export function LandingRacePreview() {
  const { enabled, snapshot } = useEngineRace();
  return <div className="hero-map-wrap"><div className="hero-map-label">CIRCUIT MONITOR <span>{circuitGeometry(snapshot.circuit).label}</span></div>
    {enabled ? <EngineTrackMap hero /> : <TrackMap hero />}
    <div className="hero-race-caption"><span>{enabled ? snapshot.raceLaps : 53} LAPS</span><span>{enabled ? snapshot.runningOrder.length : 8} DRIVERS</span><span>RACE CONTROL</span></div>
  </div>;
}
