"use client";

import Link from "next/link";
import { ArrowDown, ArrowUpRight, ChevronDown } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type ReactNode,
} from "react";
import { BrandColophon, BrandLockup } from "@/components/brand-credit";
import type { TyreCompound } from "@/domain/simulation";
import { FINAL_ENGINE_MODEL } from "@/simulation/dynamics/final-engine";
import type { paceTeams } from "@/simulation/dynamics/pace-heat";
import { tyreNomination } from "@/simulation/dynamics/tyre-model";
import { unifiedDistances, type UnifiedCircuit } from "./capabilities";
import { CircuitFields, garageRoads } from "./circuit-fields";
import { RaceTools } from "../race-tools";
import { TeamCar } from "./team-car";
import { TyreCard } from "./tyre-card";
import styles from "./garage.module.css";

type Team = ReturnType<typeof paceTeams>[number];
type GarageProps = {
  route: string;
  candidate?: { model: string; version: string };
  teams: readonly Team[];
  events: readonly { value: string; label: string }[];
  initial: {
    circuit: UnifiedCircuit;
    laps: number;
    team: string;
    first: TyreCompound;
    second: TyreCompound;
    event: string;
    seed: number;
  };
  children: ReactNode;
};

const compounds = ["soft", "medium", "hard"] as const;

const raceModelOptions = [
  {
    value: FINAL_ENGINE_MODEL,
    label: "PITWALL 1.0 · Default",
    description: "The final race engine, qualified from RC.6C.1. Existing saves use their original race model.",
  },
  {
    value: "qualified",
    label: "Qualified Race Control",
    description: "The baseline race model with tyre wear, hybrid energy, pit stops and race events.",
  },
  {
    value: "strategy",
    label: "Racecraft 1.3 · Pack racing",
    description: "Varied AI starting tyres, slipstream and closer following shape battles in traffic.",
  },
  {
    value: "release-1.0",
    label: "Competitive 1.0 RC.4 · Energy tactics",
    description: "Looks ahead to corner exits and adjusts AUTO energy deployment to traffic and upcoming braking.",
  },
  {
    value: "competitive-rc5",
    label: "Competitive 1.0 RC.5",
    description: "Helps cars close the gap before a pass at Monza and plans merges earlier at Suzuka to reduce gridlock.",
  },
  {
    value: "competitive-rc6c",
    label: "Competitive 1.0 RC.6C · Archive",
    description: "For stabilized RC.6C checkpoints. Earlier RC.6C checkpoints may require their original build.",
  },
  {
    value: "strategy-1.4",
    label: "Racecraft 1.4 · Corner exits",
    description: "Uses exit speed to judge attacks and lets a car hold its line after a pass until it can safely merge.",
  },
] as const;

export function Garage({
  route,
  candidate,
  teams,
  events,
  initial,
  children,
}: GarageProps) {
  const [teamId, setTeam] = useState(initial.team);
  const [circuit, setCircuit] = useState(initial.circuit);
  const [laps, setLaps] = useState(initial.laps);
  const [first, setFirst] = useState(initial.first);
  const [second, setSecond] = useState(initial.second);
  const [model, setModel] = useState(candidate?.model ?? "qualified");
  const modelDescription = raceModelOptions.find(option => option.value === model)?.description;
  const experimentalOvertake = model === "overtake" || model === "overtake-0.1";
  const [launch, setLaunch] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const confirmed = useRef(false);

  const team = teams.find((item) => item.teamId === teamId)!;
  const road = garageRoads[circuit];
  const nomination = tyreNomination(circuit);

  function chooseCircuit(next: UnifiedCircuit) {
    const current = unifiedDistances(circuit).find(
      (option) => option.laps === laps,
    );
    const options = unifiedDistances(next);
    const equivalent = current?.endurance
      ? options.find((option) => option.endurance)
      : options.find((option) => option.laps === laps);
    setLaps((equivalent ?? options[0]).laps);
    setCircuit(next);
    if (experimentalOvertake && next !== "suzuka") setModel("strategy");
  }

  const enterRace = useCallback(
    (href: string) => {
      if (confirmed.current) return;
      confirmed.current = true;
      setPending(true);
      // The race owns a separate document so browser Back can warn about unsaved progress.
      window.location.assign(href);
    },
    [],
  );

  useEffect(() => {
    function restoreGarage(event: PageTransitionEvent) {
      if (!event.persisted) return;
      confirmed.current = false;
      setPending(false);
      setLaunch(null);
    }
    window.addEventListener("pageshow", restoreGarage);
    return () => window.removeEventListener("pageshow", restoreGarage);
  }, []);

  useEffect(() => {
    const lights = dialog.current;
    if (!launch || !lights) return;
    lights.showModal();
    const timer = window.setTimeout(() => enterRace(launch), 780);
    return () => {
      window.clearTimeout(timer);
      lights.close();
    };
  }, [enterRace, launch]);

  function startRace(event: FormEvent<HTMLFormElement>) {
    if (
      matchMedia("(prefers-reduced-motion: reduce)").matches ||
      typeof dialog.current?.showModal !== "function"
    )
      return;
    event.preventDefault();
    if (launch) return;
    const search = new URLSearchParams();
    new FormData(event.currentTarget).forEach((value, key) =>
      search.set(key, String(value)),
    );
    setLaunch(route + "?" + search.toString());
  }

  return (
    <main className={styles.garage} translate="no">
      <header className={styles.header}>
        <BrandLockup variant="garage">
          <Link
            className={styles.brand}
            href="/"
            aria-label="PITWALL home"
            prefetch={false}
          >
            <span className="brand-mark" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            PITWALL
          </Link>
        </BrandLockup>
        <RaceTools className={styles.tools} />
      </header>
      <form action={route} method="get" onSubmit={startRace}>
        <input type="hidden" name="start" value="1" />
        <section className={styles.teamSection} aria-labelledby="garage-title">
          <div
            className={styles.hero}
            style={{ "--team": team.color } as CSSProperties}
          >
            <div className={styles.intro}>
              <p className={styles.kicker}>Formula 1 2026 · Brazil roster</p>
              <h1 id="garage-title">
                The <em>garage.</em>
              </h1>
              <div className={styles.lineup} aria-live="polite">
                <h2>{team.name}</h2>
                <ul>
                  {team.drivers.map((driver) => (
                    <li key={driver.driverId}>
                      <span aria-label={"Car number " + driver.raceNumber}>
                        {driver.raceNumber}
                      </span>
                      {driver.name}
                    </li>
                  ))}
                </ul>
              </div>
              <a className={styles.jump} href="#garage-circuit">
                Circuit setup <ArrowDown size={15} aria-hidden="true" />
              </a>
            </div>
            <TeamCar teamId={team.teamId} name={team.name} color={team.color} />
          </div>
          <fieldset className={styles.teams}>
            <legend>Choose a team</legend>
            <div className={styles.teamGrid}>
              {teams.map((option) => (
                <label
                  className={styles.teamOption}
                  key={option.teamId}
                  style={{ "--team": option.color } as CSSProperties}
                >
                  <input
                    type="radio"
                    name="team"
                    value={option.teamId}
                    checked={teamId === option.teamId}
                    onChange={() => setTeam(option.teamId)}
                  />
                  <span>
                    <i aria-hidden="true" />
                    {option.name}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        </section>

        <CircuitFields
          circuit={circuit}
          laps={laps}
          onCircuit={chooseCircuit}
          onLaps={setLaps}
          experimentalOvertake={experimentalOvertake}
        />

        <section className={styles.modelSetup} aria-labelledby="garage-model-title">
          <div className={styles.modelHeading}>
            <div>
              <p className={styles.modelEyebrow}>PITWALL ENGINEERING / BUILT IN HOUSE</p>
              <h2 id="garage-model-title">Hand made <em>race models by Kenny Chu</em></h2>
            </div>
            <p>Every profile is tuned in-house for a different kind of race — traffic, tyre life, energy and corner exits are part of the model.</p>
          </div>
          <div className={styles.modelControl}>
            <label htmlFor="garage-race-model">Choose a race model</label>
            <select id="garage-race-model" name="model" value={model} onChange={event => setModel(event.target.value)}
              aria-describedby={modelDescription ? "race-model-description" : undefined}>
              {raceModelOptions.map(({ value, label }) => (
                <option key={value} value={value}>{label}</option>
              ))}
              <option value="overtake" disabled={circuit !== "suzuka"}>Suzuka Overtake prototype</option>
              {candidate && candidate.model !== "overtake" && !raceModelOptions.some(option => option.value === candidate.model) && (
                <option value={candidate.model} disabled={candidate.model === "overtake-0.1" && circuit !== "suzuka"}>{candidate.version}</option>
              )}
            </select>
            <p id="race-model-description" className={styles.modelDescription} aria-live="polite">
              {modelDescription}
            </p>
            {candidate?.model === model && <p className={styles.modelVersion}>{candidate.version}</p>}
          </div>
        </section>

        <section className={styles.strategy} aria-labelledby="garage-strategy">
          <div className={styles.strategyHeading}>
            <h2 id="garage-strategy">
              Starting <em>tyres.</em>
            </h2>
            <p><strong>{road.name} compounds</strong><span>Ratings compare the available tyres. More wear means faster degradation.</span></p>
          </div>
          <div className={styles.drivers}>
            {team.drivers.map((driver, index) => {
              const tyre = index === 0 ? first : second;
              const setTyre = index === 0 ? setFirst : setSecond;
              return (
                <fieldset
                  key={driver.driverId}
                  className={styles.driver}
                  style={{ "--team": team.color } as CSSProperties}
                >
                  <legend>
                    <span>
                      {driver.abbreviation} / {driver.raceNumber}
                    </span>{" "}
                    {driver.name}
                  </legend>
                  <div className={styles.compounds}>
                    {compounds.map((compound) => (
                      <TyreCard key={compound} name={index === 0 ? "first" : "second"} compound={compound}
                        code={nomination[compound]} checked={tyre === compound} onSelect={() => setTyre(compound)} />
                    ))}
                  </div>
                </fieldset>
              );
            })}
          </div>
          <details className={styles.advanced}>
            <summary>
              <span>More race settings<small>Race events and incident seed</small></span>
              <ChevronDown size={17} aria-hidden="true" />
            </summary>
            <div className={styles.advancedFields}>
              <label>
                Race events
                <select key={String(experimentalOvertake)} name="event" defaultValue={experimentalOvertake ? "green" : initial.event}>
                  {events.filter(event => !experimentalOvertake || event.value === "green").map((event) => (
                    <option key={event.value} value={event.value}>
                      {event.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Incident seed
                <input
                  name="seed"
                  type="number"
                  min={0}
                  max={4294967295}
                  step={1}
                  defaultValue={initial.seed}
                  required
                  onInvalid={(event) =>
                    event.currentTarget
                      .closest("details")
                      ?.setAttribute("open", "")
                  }
                />
              </label>
            </div>
          </details>
        </section>

        <div className={styles.checkout}>
          <p>
            <strong>
              {team.name} / {road.name}
            </strong>
            <span>
              {laps} laps · {team.drivers[0].abbreviation} {first} ·{" "}
              {team.drivers[1].abbreviation} {second}
            </span>
          </p>
          <button type="submit" className={styles.start}>
            Start race <ArrowUpRight size={18} aria-hidden="true" />
          </button>
        </div>
      </form>
      <aside
        className={styles.notes}
        aria-label="Race guide and circuit capabilities"
      >
        {children}
      </aside>
      <footer className={styles.garageFooter}><BrandColophon /></footer>
      <dialog
        className={styles.lights}
        ref={dialog}
        aria-labelledby="garage-lights"
        onCancel={(event) => {
          event.preventDefault();
          if (launch) enterRace(launch);
        }}
      >
        <p className={styles.kicker}>
          {road.name} · {team.name} · {laps} laps
        </p>
        <h2 id="garage-lights">Lights out.</h2>
        <div className={styles.lamps} aria-hidden="true">
          {[0, 1, 2, 3, 4].map((light) => (
            <i key={light} style={{ "--lamp": light } as CSSProperties} />
          ))}
        </div>
        <button
          type="button"
          className={styles.secondary}
          disabled={pending}
          onClick={() => launch && enterRace(launch)}
        >
          {pending ? "Opening Race Control…" : "Skip lights"}{" "}
          <ArrowUpRight size={16} aria-hidden="true" />
        </button>
      </dialog>
    </main>
  );
}
