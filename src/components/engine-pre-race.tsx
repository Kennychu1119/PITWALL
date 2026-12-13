"use client";

import Link from "next/link";

import { ArrowRight, ChevronDown, Flag, Gauge, LockKeyhole, RotateCcw } from "lucide-react";

import { REAL_CIRCUIT_IDS, type CircuitId } from "@/domain/circuits";
import { circuitGeometry } from "@/data/circuits/registry";
import { realCircuit } from "@/data/circuits/real-circuits";
import type { TyreCompound } from "@/domain/simulation";

import { RACE_FORMATS } from "@/simulation/scenarios/fictional-race-formats";

import { useEngineRace } from "./engine-race-provider";

import { Tyre } from "./ui";

const COMPOUNDS: readonly TyreCompound[] = ["soft", "medium", "hard"];

export function EnginePreRace() {
  const {
    circuitId,
    chooseCircuit,
    useSeasonRoster,
    chooseSeasonRoster,
    gridSize,
    chooseGrid,
    lifecycle,
    setup,
    scenario,
    teams,
    reliabilityEnabled,
    chooseReliability,
    dynamicEvents,
    chooseDynamicEvents,
    chooseEventSeed,
    chooseRaceSeed,
    chooseFormat,
    chooseTeam,
    chooseStartingTyre,
    startRace,
  } = useEngineRace();

  const geometry = circuitGeometry(scenario.circuit);
  const track = circuitId === "bellara" ? undefined : realCircuit(circuitId);
  const selected = teams.find((team) => team.teamId === setup.managedTeamId);

  return (
    <div className="prerace" data-lifecycle={lifecycle} data-sim-tick="0">
      <section
        className="panel prerace-roster-panel"
        aria-label="Race roster"
      >
        <label className="prerace-selector">
          <span>GRID SIZE</span>
          <div className="prerace-select-wrap">
            <select
              className="prerace-select"
              aria-label="Grid size"
              value={useSeasonRoster ? "f1-2026" : gridSize}
              onChange={(e) =>
                e.target.value === "f1-2026"
                  ? chooseSeasonRoster()
                  : chooseGrid(Number(e.target.value) as 8 | 12 | 22)
              }
            >
              <option value="f1-2026">Formula 1 2026 official · 22 cars</option>
              <option value="8">Fictional Drivers, Hand-made · 8 cars</option>
              <option value="12">Lite version-Official · 12 cars</option>
            </select>
            <ChevronDown aria-hidden="true" size={17} />
          </div>
        </label>

        {useSeasonRoster && (
          <p>
            2026 Brazilian Grand Prix · 8 November race entrants · snapshot 13
            November 2026. Performance calibration is fictional.
          </p>
        )}

        <p>
          All performance parameters are fictional. Real names do not provide
          real performance calibration.
        </p>
      </section>

      <section className="panel prerace-circuit-panel">
        <label className="prerace-selector">
          <span>CIRCUIT</span>
          <div className="prerace-select-wrap">
            <select
              className="prerace-select"
              aria-label="Circuit"
              value={circuitId}
              onChange={(e) =>
                chooseCircuit(e.target.value as CircuitId)
              }
            >
              <option value="bellara">Bellara · fictional</option>
              {REAL_CIRCUIT_IDS.map(id => <option value={id} key={id}>{realCircuit(id).label}</option>)}
            </select>
            <ChevronDown aria-hidden="true" size={17} />
          </div>
        </label>
        <div className="prerace-circuit-preview">
          <svg viewBox="0 0 1040 650" role="img" aria-label={geometry.name + " circuit map"}>
            <path d={geometry.curve.path} fill="none" stroke="currentColor" strokeWidth="12" strokeLinejoin="round" />
            <circle cx={geometry.point(0).x} cy={geometry.point(0).y} r="18" fill="var(--acid, #d6ff72)" />
          </svg>
          <div>
            <strong>{geometry.name}</strong>
            <p>{track ? `${track.location} · ${(track.lapMeters / 1000).toFixed(3)} km` : "Fictional circuit"}</p>
            {track && <>
              <p>22 cars · mapped pit road · simulation model</p>
              <p><a href="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</a></p>
            </>}
          </div>
        </div>
      </section>
      <div className="page-heading">
        <div>
          <div className="eyebrow">BEFORE THE LIGHTS GO OUT</div>
          <h1>
            Prepare the race<span className="heading-dot">.</span>
          </h1>
          <p>
            Choose your team and starting tyres. The simulation remains at tick
            0 until you start.
          </p>
        </div>

        <span className="outlined-badge">
          <LockKeyhole size={15} />{" "}
          {lifecycle === "READY" ? "READY TO START" : "PREPARING"}
        </span>
      </div>

      <section className="prerace-hero" aria-label="Race information">
        <div className="prerace-hero-copy">
          <div className="eyebrow">PITWALL / FICTIONAL RACE WEEKEND</div>
          <h2>{geometry.name}</h2>
          <p>
            {scenario.raceLaps} laps with {scenario.entries.length} drivers.
            Choose a team to manage its two cars.
          </p>
          <div className="prerace-hero-meta">
            <span>
              <Flag size={14} /> {scenario.raceLaps} LAPS
            </span>
            <span>
              <Gauge size={14} /> {scenario.entries.length} DRIVERS
            </span>
            <span>SEED {scenario.seed}</span>
            <span>SCENARIO V{scenario.version}</span>
            <span>MODEL {scenario.modelVersion}</span>
          </div>
        </div>
        <div className="prerace-hero-number">
          01<span>RACE SETUP</span>
        </div>
      </section>

      <section
        className="panel prerace-format-panel"
        aria-label="Race dynamics"
      >
        <div className="panel-heading">
          <h2>RACE DYNAMICS</h2>
          <span className="tiny">FICTIONAL · EVENT STREAM</span>
        </div>
        <div className="prerace-compounds">
          <button
            type="button"
            aria-pressed={!dynamicEvents}
            onClick={() => chooseDynamicEvents(false)}
          >
            CONTROLLED
          </button>
          <button
            type="button"
            aria-pressed={dynamicEvents}
            onClick={() => chooseDynamicEvents(true)}
          >
            DYNAMIC
          </button>
        </div>
        <label>
          <input
            type="checkbox"
            disabled={gridSize !== 8}
            checked={gridSize !== 8 || reliabilityEnabled}
            onChange={(e) => chooseReliability(e.target.checked)}
          />{" "}
          Enable v7 driver variability and reliability model (opt-in)
        </label>
        {!useSeasonRoster && gridSize === 22 && <label>
          Race seed{" "}
          <input type="number" aria-label="Race seed" min="0" max="4294967295" value={scenario.seed}
            onChange={event => chooseRaceSeed(event.currentTarget.valueAsNumber)} />
        </label>}
        <label>
          Event seed{" "}
          <input
            type="number"
            min="0"
            max="4294967295"
            value={setup.eventSeed ?? 2026}
            onChange={(event) => chooseEventSeed(Number(event.target.value))}
          />
        </label>
        <p>
          CONTROLLED disables stochastic incidents and variation. DYNAMIC shares
          seeded external inputs across comparisons; v7 additionally enables
          bounded driver variation, occasional faults and rare DNF. A race
          without incidents is valid. Fictional parameters, not real-world
          reliability data.
        </p>
      </section>

      {scenario.racecraftPolicy && (
        <p className="prerace-format-note">
          AUTONOMOUS RACECRAFT V{scenario.racecraftPolicy.version} · Opponents
          can attack, defend and conserve using the same pace and tyre model as
          your drivers. Fictional decision thresholds; no extra speed bonus.
        </p>
      )}

      <section className="panel prerace-format-panel" aria-label="Race format">
        <div className="panel-heading">
          <h2>01 / RACE FORMAT</h2>
          <span className="tiny">{circuitId.toUpperCase()} / SIMULATION</span>
        </div>
        <div
          className="prerace-formats"
          role="group"
          aria-label="Select race format"
        >
          {RACE_FORMATS.map((format) => (
            <button
              key={format.id}
              type="button"
              className="prerace-format"
              aria-pressed={setup.formatId === format.id}
              onClick={() => chooseFormat(format.id)}
            >
              <span className="prerace-format-top">
                <strong>{format.name}</strong>
                <span>{format.laps} LAPS</span>
              </span>
              <small>{format.description}</small>
            </button>
          ))}
        </div>
        <p className="prerace-format-note">
          Fictional race distances and simplified mathematical tyre, pace and
          pit models. No measured F1 performance or strategy forecast.
        </p>
      </section>

      <div className="prerace-grid">
        <section className="panel prerace-team-panel">
          <div className="panel-heading">
            <h2>02 / SELECT YOUR TEAM</h2>
            <span className="tiny">
              {teams.length}{" "}
              {scenario.roster.context.kind === "season"
                ? "2026 EVENT TEAMS"
                : "FICTIONAL TEAMS"}
            </span>
          </div>
          <p className="prerace-panel-intro">
            Command authority follows the team ID. Driver Focus can still
            inspect the full field.
          </p>

          <div
            className="prerace-team-list"
            role="group"
            aria-label="Managed team"
          >
            {teams.map((team) => (
              <button
                className="prerace-team"
                type="button"
                key={team.teamId}
                aria-pressed={team.teamId === setup.managedTeamId}
                onClick={() => chooseTeam(team.teamId)}
              >
                <span className="prerace-team-index">
                  {String(teams.indexOf(team) + 1).padStart(2, "0")}
                </span>
                <span className="prerace-team-copy">
                  <strong>{team.name}</strong>
                  <small>
                    {team.drivers
                      .map(({ identity }) => identity.raceNumber === undefined
                        ? identity.name : `#${identity.raceNumber} ${identity.name}`)
                      .join(" / ")}{" "}
                    · {team.drivers.length}{" "}
                    {team.drivers.length === 1 ? "DRIVER" : "DRIVERS"}
                  </small>
                </span>
                <span className="prerace-team-choice" aria-hidden="true" />
              </button>
            ))}
          </div>
        </section>

        <section className="panel prerace-tyre-panel">
          <div className="panel-heading">
            <h2>03 / STARTING TYRES</h2>
            <span className="tiny">INDEPENDENT SETUP</span>
          </div>

          {selected ? (
            <>
              <div className="prerace-selected">
                <span>MANAGED TEAM</span>
                <strong>{selected.name}</strong>
                <small>
                  {selected.drivers.length === 1
                    ? "One driver is assigned to this team in the current fictional roster."
                    : "Two drivers · select a compound for each car."}
                </small>
              </div>

              <div className="prerace-driver-list">
                {selected.drivers.map((driver) => (
                  <div className="prerace-driver" key={driver.driverId}>
                    <div className="prerace-driver-heading">
                      <span className="prerace-driver-code">
                        {driver.identity.abbreviation}
                      </span>
                      <div>
                        <strong>
                          {driver.identity.name}
                          {driver.identity.raceNumber !== undefined &&
                            ` #${driver.identity.raceNumber}`}
                        </strong>
                        <small>
                          GRID P{driver.gridPosition} · FICTIONAL BASELINE{" "}
                          {(driver.baselineLapTimeMs / 1000).toFixed(1)} S
                        </small>
                      </div>
                      <Tyre
                        compound={setup.startingTyres[driver.driverId]}
                        small
                      />
                    </div>
                    <div
                      className="prerace-compounds"
                      role="group"
                      aria-label={`${driver.identity.name} starting tyre`}
                    >
                      {COMPOUNDS.map((compound) => (
                        <button
                          key={compound}
                          type="button"
                          aria-pressed={
                            setup.startingTyres[driver.driverId] === compound
                          }
                          onClick={() =>
                            chooseStartingTyre(driver.driverId, compound)
                          }
                        >
                          <span
                            className={`prerace-compound-dot ${compound}`}
                          />
                          {compound.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="prerace-empty">
              <RotateCcw size={21} />
              <strong>Choose a team to configure the grid.</strong>
              <p>
                Its assigned drivers and scenario starting compounds will appear
                here.
              </p>
            </div>
          )}

          <div className="prerace-model-note">
            <span>MODEL NOTE</span>
            <p>
              Compound pace and wear use versioned fictional parameters. Your
              selection is written into the race scenario before tick 0 and
              retained for deterministic replay.
            </p>
          </div>
        </section>
      </div>

      <div className="prerace-start">
        <div>
          <span className="eyebrow">RACE STATUS / {lifecycle}</span>
          <p>
            {selected
              ? `${scenario.raceLaps} laps · ${selected.name} · ${selected.drivers.map((driver) => `${driver.identity.abbreviation} ${setup.startingTyres[driver.driverId]?.toUpperCase()}`).join(" · ")}`
              : `${geometry.label} · ${scenario.raceLaps} laps · select a team to complete your race setup.`}
          </p>
        </div>
        <button
          className="primary-button"
          type="button"
          disabled={lifecycle !== "READY"}
          onClick={startRace}
        >
          START RACE <ArrowRight size={17} />
        </button>
      </div>
    </div>
  );
}

export function EnginePreparationNotice({ page }: { page: string }) {
  const { lifecycle } = useEngineRace();

  return (
    <div className="prerace" data-lifecycle={lifecycle} data-sim-tick="0">
      <div className="page-heading">
        <div>
          <div className="eyebrow">RACE SESSION / {lifecycle}</div>
          <h1>
            {page}
            <span className="heading-dot">.</span>
          </h1>
          <p>Your race remains at tick 0 while you prepare.</p>
        </div>
      </div>
      <section className="panel prerace-gate">
        <Flag size={34} />
        <div>
          <span className="eyebrow">THE GRID IS WAITING</span>
          <h2>Set the team. Set the tyres. Then race.</h2>
          <p>
            Strategy and results will use the exact race configuration you
            start.
          </p>
        </div>
        <Link href="/race-control/historical" className="primary-button">
          OPEN HISTORICAL RACE SETUP <ArrowRight size={16} />
        </Link>
      </section>
    </div>
  );
}
