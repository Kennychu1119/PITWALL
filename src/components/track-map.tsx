"use client";
import { useEffect, useRef, useState } from "react";
import { Maximize2, Minimize2, Navigation } from "lucide-react";
import { BELLARA_TRACK_PATH } from "@/animation/bellara-track-geometry";
import { drivers, strategies } from "@/data/demo";
import { DEMO_LAP_DURATION_MS } from "@/simulation/playback-clock";
import {
  PIT_ENTRY_DISTANCE,
  trackDistanceAt,
} from "@/animation/track-position";
import {
  pitJourneyDurations,
  pitJourneyAt,
} from "@/simulation/pit-journey";
import { useRace } from "./race-provider";
export const trackPath = BELLARA_TRACK_PATH;
export const pitLanePath = "M 420 265 L 438 242 L 466 242 L 484 242 L 503 244";

function nearestDistance(path: SVGPathElement, x: number, y: number) {
  const length = path.getTotalLength();
  let bestDistance = 0;
  let bestError = Infinity;
  for (let i = 0; i <= 300; i++) {
    const distance = (i / 300) * length;
    const point = path.getPointAtLength(distance);
    const error = (point.x - x) ** 2 + (point.y - y) ** 2;
    if (error < bestError) {
      bestDistance = distance;
      bestError = error;
    }
  }
  return bestDistance;
}

export function TrackMap({ hero = false }: { hero?: boolean }) {
  const { state, dispatch, clockRef, pitVisualRef } = useRace();
  const pathRef = useRef<SVGPathElement>(null);
  const pitPathRef = useRef<SVGPathElement>(null);
  const kaiDistanceRef = useRef<number | null>(null);
  const [points, setPoints] = useState<{ x: number; y: number }[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [pitStage, setPitStage] = useState("none");
  const pitShown = state.pitActive;
  const plan = strategies[state.strategy];
  useEffect(() => {
    const path = pathRef.current;
    const pitPath = pitPathRef.current;
    if (!path || !pitPath) return;
    let frame: number;
    const length = path.getTotalLength();
    const pitLength = pitPath.getTotalLength();
    const serviceDistance = nearestDistance(pitPath, 466, 242);
    const exitDistance = nearestDistance(path, 503, 244);
    let lastStage = "none";
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const update = () => {
      const markerDistance = (
        index: number,
        elapsedMs = clockRef.current.elapsedMs,
      ) => trackDistanceAt(length, elapsedMs, index);
      const visual = pitVisualRef.current;
      if (state.pitActive && visual && visual.startDistance === undefined) {
        const start = kaiDistanceRef.current ?? markerDistance(2, visual.clockAtCall);
        const remaining = (PIT_ENTRY_DISTANCE - start + length) % length;
        visual.startDistance = start;
        visual.durations = pitJourneyDurations(
          length,
          remaining,
          serviceDistance,
          pitLength - serviceDistance,
          visual.speedAtCall,
        );
        if (reduceMotion) visual.durations.total = 0;
        // Begin only after the SVG path and starting position are known. Starting
        // at the click would make the first rendered frame catch up and surge.
        visual.startedAt = performance.now();
      }
      const journey =
        visual?.durations && visual.startedAt !== undefined
          ? pitJourneyAt(
              reduceMotion ? Infinity : performance.now() - visual.startedAt,
              visual.durations,
            )
          : null;
      const nextStage = pitShown ? (journey?.stage ?? "complete") : "none";
      if (nextStage !== lastStage) {
        lastStage = nextStage;
        setPitStage(nextStage);
      }
      setPoints(
        drivers.map((_, index) => {
          let distance = markerDistance(index);
          let point = path.getPointAtLength(distance);
          // Keep KAI continuous from pit exit after the active status clears.
          // This branch affects only the managed car; every rival remains tied
          // exclusively to the shared playback clock above.
          if (index === 2 && visual?.durations) {
            if (visual && journey && journey.stage !== "complete") {
              if (journey.stage === "approaching") {
                const start = visual.startDistance!;
                const remaining = (PIT_ENTRY_DISTANCE - start + length) % length;
                distance = (start + remaining * journey.progress) % length;
                point = path.getPointAtLength(distance);
              } else if (journey.stage === "entering") {
                point = pitPath.getPointAtLength(
                  serviceDistance * journey.progress,
                );
              } else if (journey.stage === "servicing") {
                point = pitPath.getPointAtLength(serviceDistance);
              } else {
                point = pitPath.getPointAtLength(
                  serviceDistance +
                    (pitLength - serviceDistance) * journey.progress,
                );
              }
            } else {
              if (visual && visual.exitClockAt === undefined) {
                visual.exitClockAt = clockRef.current.elapsedMs;
              }
              const anchor = visual?.exitClockAt ?? 0;
              const elapsedAfterExit =
                ((((clockRef.current.elapsedMs - anchor) /
                  DEMO_LAP_DURATION_MS) %
                  1) +
                  1) %
                1;
              distance = (exitDistance + elapsedAfterExit * length) % length;
              point = path.getPointAtLength(distance);
            }
          }
          if (index === 2 && (!journey || journey.stage === "approaching" || journey.stage === "complete")) {
            kaiDistanceRef.current = distance;
          }
          return { x: point.x, y: point.y };
        }),
      );
      const inJourney =
        !reduceMotion &&
        state.pitActive &&
        visual &&
        visual.durations &&
        visual.startedAt !== undefined &&
        performance.now() - visual.startedAt < visual.durations.total;
      if ((state.playing && !reduceMotion) || inJourney)
        frame = requestAnimationFrame(update);
    };
    frame = requestAnimationFrame(update);
    return () => cancelAnimationFrame(frame);
  }, [clockRef, pitVisualRef, pitShown, state.lap, state.playing, state.pitActive]);
  return (
    <section
      className={`panel track-panel ${expanded ? "track-expanded" : ""} ${hero ? "hero-track" : ""}`}
      aria-label="Fictional circuit map"
    >
      <div className="panel-heading">
        <h2>
          <span className="status-dot" /> CIRCUIT OVERVIEW
        </h2>
        <div className="panel-tools">
          <span>ILLUSTRATIVE MAP</span>
          <button
            className="icon-button"
            onClick={() => setExpanded(!expanded)}
            aria-label={
              expanded ? "Collapse circuit map" : "Expand circuit map"
            }
          >
            {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
          </button>
        </div>
      </div>
      <div className="map-canvas">
        <div className="map-caption">
          <span>ROUND 01</span>
          <strong>Autodromo di Bellara</strong>
          <span>
            5.79 KM <b>·</b> 11 TURNS <b>·</b> ITALY
          </span>
        </div>
        <svg
          viewBox="65 20 570 310"
          role="group"
          aria-label="Fictional Bellara circuit with eight selectable driver markers"
        >
          <defs>
            <pattern
              id={hero ? "hero-grid" : "map-grid"}
              width="24"
              height="24"
              patternUnits="userSpaceOnUse"
            >
              <circle cx="1" cy="1" r=".65" fill="#35403b" />
            </pattern>
          </defs>
          <rect
            x="65"
            y="20"
            width="570"
            height="310"
            fill={`url(#${hero ? "hero-grid" : "map-grid"})`}
          />
          <path
            d="M 102 294 L 581 294 M 110 35 L 110 311 M 590 36 L 590 280"
            stroke="#26312d"
            fill="none"
            strokeDasharray="4 7"
          />
          <path
            d={trackPath}
            stroke="#212a27"
            strokeWidth="24"
            fill="none"
            strokeLinejoin="round"
          />
          <path
            d={trackPath}
            stroke="#6e7d74"
            strokeWidth="11"
            fill="none"
            strokeLinejoin="round"
          />
          <path
            ref={pathRef}
            d={trackPath}
            stroke="#161e1a"
            strokeWidth="7"
            fill="none"
            strokeLinejoin="round"
          />
          <path
            d="M 188 265 L 320 265"
            stroke="#b9ef60"
            strokeWidth="3"
            fill="none"
          />
          <path
            ref={pitPathRef}
            d={pitLanePath}
            stroke={pitShown ? "#c1f27b" : "#91a48a"}
            strokeWidth={pitShown ? 4 : 2}
            fill="none"
            strokeDasharray={pitShown ? undefined : "4 3"}
          />
          <rect
            x="459"
            y="237"
            width="15"
            height="10"
            rx="2"
            fill={pitShown ? "#344b26" : "#253128"}
            stroke={pitShown ? "#c1f27b" : "#748a6e"}
            strokeWidth="1.5"
          />
          <path
            d="M 344 255 L 344 276"
            stroke="#e7eee8"
            strokeWidth="3"
            strokeDasharray="3 3"
          />
          <g fill="#7d8c82" fontSize="10" fontFamily="monospace">
            <text x="255" y="290">
              SECTOR 1
            </text>
            <text x="483" y="118">
              SECTOR 2
            </text>
            <text x="173" y="96">
              SECTOR 3
            </text>
            <text x="405" y="235">
              PIT LANE
            </text>
            <text x="340" y="294">
              START / FINISH
            </text>
            <text x="546" y="205">
              T1
            </text>
            <text x="376" y="48">
              T5
            </text>
            <text x="112" y="199">
              T9
            </text>
          </g>
          {points.map((point, i) => (
            <g
              key={drivers[i].id}
              className="car-marker"
              style={{ cursor: "pointer" }}
              onClick={() => dispatch({ type: "select", id: drivers[i].id })}
              role="button"
              tabIndex={0}
              aria-label={`Select ${drivers[i].name}`}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  dispatch({ type: "select", id: drivers[i].id });
                }
              }}
            >
              <title>{drivers[i].name}</title>
              <circle cx={point.x} cy={point.y} r="15" fill="transparent" />
              {state.selectedDriver === drivers[i].id && (
                <circle
                  cx={point.x}
                  cy={point.y}
                  r="11"
                  fill="none"
                  stroke={drivers[i].color}
                  opacity=".4"
                />
              )}
              <circle
                cx={point.x}
                cy={point.y}
                r="5.5"
                fill={drivers[i].color}
                stroke="#101612"
                strokeWidth="2"
              />
              <text
                x={point.x + 11}
                y={point.y - 11}
                fontSize="10"
                fontWeight="600"
                fill={
                  state.selectedDriver === drivers[i].id ? "#d3fda0" : "#b6c0b9"
                }
              >
                {drivers[i].id}
              </text>
            </g>
          ))}
        </svg>
        <div className="map-compass">
          <Navigation size={16} />
          <span>N</span>
        </div>
        <div
          className={`map-pit-plan ${pitShown ? "map-pit-active" : ""}`}
          role="status"
          aria-live="polite"
        >
          <span>{pitShown ? "KAI · PIT SEQUENCE" : "KAI · PIT PLAN"}</span>
          <strong>
            {pitShown
              ? (
                  {
                    approaching: "APPROACHING",
                    entering: "IN PIT LANE",
                    servicing: "AT PIT BOX",
                    exiting: "PIT EXIT",
                    complete: "BACK ON TRACK",
                    none: "BOX CALLED",
                  } as Record<string, string>
                )[pitStage]
              : `LAP ${plan.pit}`}
          </strong>
          <small>{pitShown ? "Scripted demonstration" : plan.name}</small>
        </div>
        <div className="track-insight">
          <span className="status-dot" />
          <span>Long straights. Small margins.</span>
          <span className="muted">Every pit stop counts.</span>
        </div>
      </div>
      <div className="map-legend">
        <span>
          <i className="legend-dot lime" /> Your team
        </span>
        <span>
          <i className="legend-dot gray" /> Other drivers
        </span>
        <span className="map-state">
          {state.playing ? "PLAYBACK RUNNING" : "PLAYBACK PAUSED"}
        </span>
      </div>
    </section>
  );
}
