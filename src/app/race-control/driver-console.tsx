import { useState, type CSSProperties } from "react";
import { BatteryCharging, CircleDot, Thermometer } from "lucide-react";
import { ENERGY_MODES } from "@/simulation/dynamics/hybrid-energy";
import { Tyre } from "@/components/ui";
import type { PaceMode } from "@/domain/simulation";
import {
  DriverReadings,
  PitControls,
} from "../experiments/pace/team-telemetry";
import type { PaceRequest, PaceView } from "../experiments/pace/pace-protocol";
import type { RequestState } from "../experiments/pace/pace-lab";
import { identities } from "./circuit-screen";
import s from "./command-center.module.css";

type Props = {
  id: string;
  view: PaceView;
  locked: boolean;
  request?: RequestState;
  order: (id: string, pace: PaceMode) => void;
  send: (message: PaceRequest) => void;
  focus: () => void;
};
export function DriverConsole({
  id,
  view,
  locked,
  request,
  order,
  send,
  focus,
}: Props) {
  const [readingsOpen, setReadingsOpen] = useState(false);
  const driver = identities.get(id),
    car = view.drivers.find((c) => c.id === id),
    pit = view.pit?.find((c) => c.id === id);
  if (!driver || !car) return null;
  const tyre = car.tyre,
    energy = car.energy;
  const position = view.rows.findIndex((c) => c.id === id) + 1;
  const oversight = view.raceControl?.deltas.find((c) => c.id === id);
  const disabled = locked || car.finished || oversight?.condition === "retired";
  const last =
    request?.receipt && request.receipt.command.id !== car.last?.command.id
      ? request.receipt
      : car.last;
  const status = request?.error
    ? `Rejected · ${request.error}`
    : request && !request.receipt
      ? `Requested · ${request.mode}`
      : last?.result.status === "accepted"
        ? `Pending · ${last.command.pace} at T${last.command.effectiveTick}`
        : last?.result.status === "executed"
          ? `Effective · ${last.command.pace} at T${last.result.atTick}`
          : last
            ? `Rejected · ${last.result.reason}`
            : null;
  const condition = tyre ? 100 - tyre.wearPpb / 1e7 : 0;
  const life = condition.toFixed(1);
  const energyLast = energy?.last;
  const flow = energy?.lastFlow;
  const overtake = view.raceControl?.overtake?.find(driver => driver.id === id);
  const batteryFlow =
    flow &&
    (flow.dcDeployJ > 0
      ? `Deploy ${(flow.dcDeployJ / 100).toFixed(1)} kW`
      : flow.dcRegenJ > 0
        ? `Regen ${(flow.dcRegenJ / 100).toFixed(1)} kW`
        : "0 kW");
  return (
    <article
      className={s.driver}
      style={{ "--team": driver.color } as CSSProperties}
      data-driver={id}
      data-mode={car.mode}
      data-compound={tyre?.code}
      data-plan={car.planTick}
      data-speed={car.speedMmps}
      data-wear={tyre?.wearPpb}
    >
      <header>
        <div>
          <small>
            #{driver.raceNumber} <i>/</i> {driver.abbreviation}
          </small>
          <h3>
            <button onClick={focus} title="Focus on circuit">
              {driver.name}
            </button>
          </h3>
        </div>
        <strong>P{position}</strong>
      </header>
      <div className={s.meters}>
        {tyre && pit && (
          <div>
            <small>
              <CircleDot /> Tyre life
            </small>
            <b>
              <Tyre compound={pit.compound} small /> {life === "100.0" ? "100" : life}%
            </b>
            <progress aria-label="Tyre condition" value={condition} max={100} />
          </div>
        )}
        {tyre && (
          <div>
            <small>
              <Thermometer /> Temp
            </small>
            <b>
              {(tyre.temperatureMilliC / 1000).toFixed(1)}
              <em> °C</em>
            </b>
            <span>{tyre.thermal}</span>
          </div>
        )}
        {energy && (
          <div>
            <small>
              <BatteryCharging /> Battery
            </small>
            <b>{energy.percent.toFixed(1)}%</b>
            <progress
              aria-label="Battery charge"
              value={energy.percent}
              max={100}
            />
            {batteryFlow && <span>{batteryFlow}</span>}
          </div>
        )}
      </div>
      {energy?.strategicEnergy && <p>{(car.speedMmps * .0036).toFixed(0)} km/h · {energy.trafficLimited ? "Following speed limit" : car.intent}</p>}
      {oversight && oversight.condition !== "normal" && (
        <p className={s.alert}>
          {oversight.condition === "derated"
            ? "Reduced propulsion"
            : oversight.condition}
        </p>
      )}
      {oversight && view.raceControl?.phase.startsWith("VSC") && (
        <p>VSC delta · {oversight.delta.toFixed(2)} s</p>
      )}
      <div className={s.commands}>
        <h4>
          Pace <span>{car.mode}</span>
        </h4>
        <div className={s.segment}>
          {(["PUSH", "BALANCED", "MANAGE"] as const).map((m) => (
            <button
              key={m}
              disabled={disabled}
              aria-pressed={m === car.mode}
              onClick={() => order(id, m)}
            >
              {m}
            </button>
          ))}
        </div>
        {status && <p aria-live="polite">{status}</p>}
      </div>
      {energy && (
        <div
          className={s.commands}
          aria-label={driver.name + " energy control"}
        >
          <h4>
            Energy <span>{energy.mode}</span>
          </h4>
          <div className={s.segment}>
            {ENERGY_MODES.map((m) => (
              <button
                key={m}
                disabled={disabled}
                aria-pressed={m === energy.mode}
                onClick={() => send({ type: "energy", driverId: id, mode: m })}
              >
                {m}
              </button>
            ))}
          </div>
          {energyLast && (
            <p aria-live="polite">
              {energyLast.command.mode} ·{" "}
              {energyLast.result.status === "accepted"
                ? "pending · T" + energyLast.command.effectiveTick
                : energyLast.result.status + " · T" + energyLast.result.atTick}
            </p>
          )}
          {overtake && (
            <p>
              Overtake · {overtake.active ? "Active" : overtake.pendingAtMm !== null ? "Eligible · awaiting line" : "Standby"}
              {overtake.gapUs !== null && (overtake.gapUs >= 10_000_000
                ? " · no nearby crossing at detection"
                : ` · detection ${(overtake.gapUs / 1e6).toFixed(3)} s`)}
              {overtake.active && ` · above base ${((flow?.overtakeExtraDcJ ?? 0) / 100).toFixed(1)} kW`}
            </p>
          )}
        </div>
      )}
      {pit && (
        <PitControls
          car={pit}
          disabled={disabled || oversight?.condition === "retiring"}
          withdrawing={oversight?.condition === "retiring"}
          order={(compound) => send({ type: "pit", driverId: id, compound })}
        />
      )}
      <details
        className={s.readings}
        onToggle={(e) => setReadingsOpen(e.currentTarget.open)}
      >
        <summary>Advanced telemetry</summary>
        {readingsOpen && <DriverReadings car={car} pit={pit} />}
      </details>
    </article>
  );
}
