"use client";

import { ArrowUpRight } from "lucide-react";
import circuits from "@/components/landing/circuits.json";
import {
  CIRCUIT_CAPABILITIES,
  unifiedDistances,
  type UnifiedCircuit,
} from "./capabilities";
import styles from "./garage.module.css";

export const garageRoads = {
  monza: circuits.find((item) => item.name === "Monza")!,
  silverstone: circuits.find((item) => item.name === "Silverstone")!,
  suzuka: circuits.find((item) => item.name === "Suzuka")!,
};
const circuitIds = Object.keys(garageRoads) as UnifiedCircuit[];
const profiles = {
  monza: {
    summary: "Long straights reward a clean exit. Set up the pass before the heavy braking zones.",
    passing: "Tow into chicanes",
    tyres: "Braking and traction",
    energy: "Heavy stops, long deployment",
    position: "More passing windows",
  },
  silverstone: {
    summary: "Fast, linked corners reward a stable tyre stint and momentum onto Hangar Straight.",
    passing: "Exit speed onto straights",
    tyres: "Sustained lateral load",
    energy: "Recovery at slower corners",
    position: "Clean air matters",
  },
  suzuka: {
    summary: "The Esses put a premium on clean air. Build a run out of Spoon or into the final chicane.",
    passing: "Fewer clear windows",
    tyres: "Repeated direction changes",
    energy: "Hairpin and chicane braking",
    position: "Higher sensitivity",
  },
} satisfies Record<UnifiedCircuit, Record<string, string>>;

const outlines = Object.fromEntries(circuitIds.map(id => {
  const points = garageRoads[id].points;
  const x = points.map(([value]) => value), y = points.map(([, value]) => value);
  const left = Math.min(...x), top = Math.min(...y);
  const padding = 18;
  return [id, {
    path: "M" + points.map(point => point.join(" ")).join("L") + "Z",
    viewBox: [left - padding, top - padding, Math.max(...x) - left + 2 * padding,
      Math.max(...y) - top + 2 * padding].join(" "),
  }];
})) as Record<UnifiedCircuit, { path: string; viewBox: string }>;

export function CircuitFields({
  circuit,
  laps,
  onCircuit,
  onLaps,
  experimentalOvertake,
}: {
  circuit: UnifiedCircuit;
  laps: number;
  onCircuit: (value: UnifiedCircuit) => void;
  onLaps: (value: number) => void;
  experimentalOvertake: boolean;
}) {
  const road = garageRoads[circuit];
  const capability = CIRCUIT_CAPABILITIES.find((item) => item.id === circuit)!;
  const profile = profiles[circuit];
  const { path } = outlines[circuit];
  const routeStyle = { d: `path("${path}")` };
  const startPoint = road.points[0];

  return (
    <section
      className={styles.circuitSection}
      id="garage-circuit"
      aria-labelledby="garage-circuit-title"
    >
      <div className={styles.circuitControls}>
        <h2 id="garage-circuit-title">
          Choose the <em>circuit.</em>
        </h2>
        <fieldset className={styles.circuitChoices}>
          <legend>Choose a circuit</legend>
          {circuitIds.map((option) => (
            <label className={styles.choice} key={option}>
              <input
                type="radio"
                name="circuit"
                value={option}
                checked={circuit === option}
                onChange={() => onCircuit(option)}
              />
              <span>
                <svg aria-hidden="true" viewBox={outlines[option].viewBox}>
                  <path d={outlines[option].path} fill="none" vectorEffect="non-scaling-stroke" />
                </svg>
                <span><strong>{garageRoads[option].name}</strong><small>{garageRoads[option].country}</small></span>
                <ArrowUpRight size={15} aria-hidden="true" />
              </span>
            </label>
          ))}
        </fieldset>
        <fieldset className={styles.distanceChoices}>
          <legend>Race distance</legend>
          <div className={styles.distanceGrid}>
            {unifiedDistances(circuit).map((option) => (
              <label className={styles.choice} key={option.laps}>
                <input
                  type="radio"
                  name="laps"
                  value={option.laps}
                  checked={laps === option.laps}
                  onChange={() => onLaps(option.laps)}
                />
                <span>
                  <b>{option.laps}</b>{" "}
                  {option.endurance ? "Full distance" : "Laps"}
                </span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      <figure className={styles.map}>
        <div className={styles.mapStage}>
          <div className={styles.mapHeader} aria-live="polite">
            <div key={circuit}>
              <span>{road.country}</span>
              <strong>{road.name}</strong>
            </div>
          </div>
          <svg viewBox="0 0 500 280" role="img" aria-label={road.name + " circuit outline"}>
            <path className={styles.road} d={path} style={routeStyle} fill="none" vectorEffect="non-scaling-stroke" />
            <path className={styles.trace} d={path} style={routeStyle} fill="none" />
            <circle r="3.6" style={{ transform: `translate(${startPoint[0]}px, ${startPoint[1]}px)` }} />
          </svg>
        </div>
        <figcaption>
          <dl className={styles.mapDistance}>
            <div>
              <dt>Modelled lap</dt>
              <dd>{road.km.toFixed(3)} km</dd>
            </div>
            <div>
              <dt>Race distance</dt>
              <dd>{(laps * road.km).toFixed(1)} km</dd>
            </div>
            <div>
              <dt>Selected laps</dt>
              <dd>{laps} <small>/ {road.laps} full</small></dd>
            </div>
          </dl>
          <div className={styles.mapBrief} key={circuit}>
            <p>{profile.summary}</p>
            <dl className={styles.mapProfile}>
              <div><dt>Overtaking</dt><dd>{profile.passing}</dd></div>
              <div><dt>Tyre stress</dt><dd>{profile.tyres}</dd></div>
              <div><dt>Energy recovery</dt><dd>{profile.energy}</dd></div>
              <div><dt>Track position</dt><dd>{profile.position}</dd></div>
            </dl>
          </div>
          {experimentalOvertake && <p className={styles.mapDisclosure}>Overtake Mode · provisional Suzuka timing lines.</p>}
          <p className={styles.mapDisclosure}>
            Pit &amp; Safety Car · {capability.pit} / {capability.safetyCar} · TUM /{" "}
            <a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a>
          </p>
        </figcaption>
      </figure>
    </section>
  );
}
