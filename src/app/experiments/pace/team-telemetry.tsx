import { useState } from "react";
import type { PaceView } from "./pace-protocol";
import type { TyreCompound } from "@/domain/simulation";
import { TYRE_COMPOUNDS } from "@/simulation/dynamics/tyre-model";
import { f12026Brazil } from "@/data/rosters/f1-2026-brazil";
const labels = new Map<string, string>(
  f12026Brazil.drivers.map((driver) => [driver.driverId, driver.abbreviation]),
);
const button =
  "min-h-10 rounded border border-slate-600 bg-slate-900 px-3 py-1.5 text-sm hover:border-lime-300 disabled:opacity-45";
type PitCar = NonNullable<PaceView["pit"]>[number];
const pitLabels = {
  track: "On track",
  requested: "Pit requested",
  entry: "Entering pits",
  lane: "In pit lane",
  queue: "Waiting for teammate",
  service: "Changing tyres",
  release: "Waiting for release",
  exit: "Pit exit",
  merge: "Rejoining",
} satisfies Record<PitCar["phase"], string>;

export function RaceControlPanel({
  control,
}: {
  control: NonNullable<PaceView["raceControl"]>;
}) {
  const caution = control.phase !== "GREEN" || control.flags.length > 0;
  return (
    <section
      className="space-y-2 rounded border border-slate-700 bg-slate-950 p-4"
      aria-label="Race Control events"
      data-phase={control.phase}
    >
      <h2
        className={
          caution
            ? "font-semibold text-amber-200"
            : "font-semibold text-lime-200"
        }
        aria-live="polite"
      >
        {control.label}
        {control.phase === "GREEN" &&
          control.flags.length > 0 &&
          " · local restrictions"}
      </h2>
      <p className="text-sm text-slate-300">
        Pit entry{" "}
        {control.entryOpen ? "open" : "held for Safety Car deployment"} · Pit
        exit {control.exitOpen ? "open" : "held through restart"}
      </p>
      {control.flags.map((flag) => (
        <p key={flag.id} className="text-sm text-amber-200">
          {flag.double ? "Double yellow" : "Yellow"} ·{" "}
          {Math.round(flag.fromMm / 1000)}–{Math.round(flag.toMm / 1000)} m
        </p>
      ))}
      {control.sc && (
        <p className="text-sm tabular-nums text-slate-300">
          Safety Car · {(control.sc.speed * 0.0036).toFixed(0)} km/h ·{" "}
          {control.sc.phase}
        </p>
      )}
      {control.latestDecision && caution && (
        <p className="text-sm text-slate-300">
          {labels.get(control.latestDecision.id) ?? control.latestDecision.id} ·{" "}
          {control.latestDecision.action === "pit"
            ? "Plans to pit"
            : "Stays out"}
          {" · "}
          {control.latestDecision.reason}
        </p>
      )}
      {control.messages.length > 0 && (
        <ol
          aria-label="Event timeline"
          className="max-h-32 space-y-1 overflow-auto text-sm text-slate-300"
        >
          {control.messages.map((entry, index) => (
            <li key={entry.tick + ":" + index}>
              <span className="mr-2 tabular-nums text-slate-400">
                T{entry.tick}
              </span>
              {entry.text.replace(
                /f1-driver-[a-z_]+/g,
                (id) => labels.get(id) ?? id,
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function PitControls({
  car,
  disabled,
  order,
  withdrawing,
}: {
  car: PitCar;
  disabled: boolean;
  order: (compound: TyreCompound | null) => void;
  withdrawing?: boolean;
}) {
  const [compound, select] = useState<TyreCompound>("hard");
  const pending = car.receipt?.result === "queued";
  const canOrder = car.phase === "track" || car.phase === "requested";
  const last = car.history.at(-1);
  const entryMissed = car.feedback === "entry-missed" || car.receipt?.result === "too-late";
  const cancelled = car.receipt?.result === "cancelled";
  const tyresFitted = last && (
    car.phase === "release" || car.phase === "exit" || car.phase === "merge" ||
    (car.phase === "track" && last.rejoinedTick &&
      (car.receipt?.issuedTick ?? 0) <= last.servicedTick && !entryMissed && !cancelled)
  );
  return (
    <section
      className="space-y-2 border-t border-slate-700 pt-2"
      aria-label="Pit strategy"
      data-phase={car.phase}
      data-receipt={car.receipt?.result}
      data-service={car.serviceRemaining}
    >
      <h4 className="text-sm font-semibold">
        Pit strategy · Tyre set {last?.set ?? 1}
      </h4>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm">
          Next tyre
          <select
            className={button + " capitalize"}
            value={compound}
            disabled={disabled || !canOrder || pending}
            onChange={(event) => select(event.target.value as TyreCompound)}
          >
            {TYRE_COMPOUNDS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
        <button
          className={button}
          type="button"
          disabled={disabled || !canOrder || pending}
          onClick={() => order(compound)}
        >
          Pit this lap
        </button>
        <button
          className={button}
          type="button"
          disabled={disabled || (!pending && car.phase !== "requested")}
          onClick={() => order(null)}
        >
          Cancel pit
        </button>
      </div>
      <p className="text-sm text-lime-200" aria-live="polite">
        {pending
          ? `Command pending · T${car.receipt?.effectiveTick}`
          : entryMissed
            ? "No eligible entry remains"
            : cancelled
              ? "Request cancelled"
              : car.heldAtExit
                ? "Waiting for a safe gap"
                : withdrawing && car.phase === "service"
                  ? "Clearing team bay"
                  : car.phase === "track" && tyresFitted
                    ? "Pit complete"
                    : pitLabels[car.phase]}
        {tyresFitted && ` · New ${last.compound} tyres fitted`}
        {car.requested && !tyresFitted && ` · ${car.requested}`}
        {car.targetLap !== undefined &&
          ` · lap ${Math.max(1, car.targetLap)} entry`}
        {car.feedback === "deferred" && " · Entry passed, rescheduled"}
        {car.receipt?.result === "duplicate" && " · Request already active"}
        {car.receipt?.result === "locked" && " · Entry already committed"}
      </p>
      {car.phase === "service" && (
        <label className="block text-sm text-slate-300">
          {withdrawing ? "Clearance time remaining" : "Service time remaining"}{" "}
          · {(car.serviceRemaining / 10).toFixed(1)} s
          <progress
            className="ml-2 w-20 accent-lime-300"
            max={28}
            value={28 - car.serviceRemaining}
          />
        </label>
      )}
      {(car.phase === "exit" ||
        car.phase === "lane" ||
        car.phase === "merge" ||
        car.phase === "release") && (
        <p className="text-sm text-slate-400">
          80 km/h limiter · Electrical deployment inhibited
        </p>
      )}
      {car.history.length > 0 && (
        <ol
          className="space-y-1 text-sm text-slate-300"
          aria-label="Pit-stop history"
        >
          {car.history.map((stop) => (
            <li key={stop.set} className="capitalize">
              Set {stop.set} · {stop.compound} · fitted T{stop.servicedTick}
              {stop.queuedTicks
                ? ` · ${(stop.queuedTicks / 10).toFixed(1)} s queued`
                : ""}
              {stop.rejoinedTick ? ` · rejoined T${stop.rejoinedTick}` : ""}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function DriverReadings({
  car,
  pit,
}: {
  car: PaceView["drivers"][number];
  pit?: PitCar;
}) {
  return (
    <>
      {car && (
        <dl className="grid grid-cols-2 gap-x-2 gap-y-1 text-sm tabular-nums text-slate-300">
          <dt>Effective mode</dt>
          <dd>
            {car.mode}
            {car.effectiveTick !== null && ` · T${car.effectiveTick}`}
          </dd>
          <dt>Requested throttle</dt>
          <dd>{(car.throttlePpm / 10_000).toFixed(1)}%</dd>
          <dt>Speed</dt>
          <dd>{(car.speedMmps * 0.0036).toFixed(1)} km/h</dd>
          <dt>Acceleration</dt>
          <dd>{(car.accelerationMmps2 / 1000).toFixed(2)} m/s²</dd>
          <dt>Gap ahead</dt>
          <dd>
            {car.gapMm === null ? "—" : `${(car.gapMm / 1000).toFixed(1)} m`}
          </dd>
          <dt>Trajectory</dt>
          <dd>
            {car.intent}
            {car.held ? " · reserved" : ""} · T{car.planTick}
          </dd>
        </dl>
      )}
      {car?.tyre && (
        <dl
          aria-label="Tyre state"
          className="grid grid-cols-2 gap-x-2 gap-y-1 border-t border-slate-700 pt-2 text-sm tabular-nums text-slate-300"
        >
          <dt>Compound</dt>
          <dd className="capitalize">
            {pit?.compound ?? car.tyre.label} · {car.tyre.code}
          </dd>
          <dt>Tyre age</dt>
          <dd>{car.tyre.ageLaps.toFixed(2)} lap eq.</dd>
          <dt>Condition index</dt>
          <dd>{(100 - car.tyre.wearPpb / 1e7).toFixed(1)}%</dd>
          <dt>Temperature</dt>
          <dd>
            {(car.tyre.temperatureMilliC / 1000).toFixed(1)} °C ·{" "}
            {car.tyre.thermal}
          </dd>
          <dt>Model grip</dt>
          <dd>{(car.tyre.gripPpm / 10_000).toFixed(1)}% of reference</dd>
        </dl>
      )}
      {car.energy && (
        <>
          <dl className="grid grid-cols-2 gap-1 text-sm tabular-nums text-slate-300">
            <dt>Battery</dt>
            <dd>{car.energy.percent.toFixed(1)}%</dd>
            <dt>Deployment (DC)</dt>
            <dd>
              {((car.energy.lastFlow?.dcDeployJ ?? 0) / 100).toFixed(1)} kW
            </dd>
            {car.energy.strategyPace && <>
              <dt>Committed motion</dt>
              <dd>{car.energy.trafficLimited ? "Following speed limit" : car.intent}</dd>
              <dt>Permitted (DC)</dt>
              <dd>{((car.energy.lastFlow?.permittedDcW ?? 0) / 1000).toFixed(1)} kW</dd>
            </>}
            <dt>Requested (DC)</dt>
            <dd>
              {((car.energy.lastFlow?.requestedDcW ?? 0) / 1000).toFixed(1)} kW
            </dd>
            <dt>Recharge (DC)</dt>
            <dd>
              {((car.energy.lastFlow?.dcRegenJ ?? 0) / 100).toFixed(1)} kW
            </dd>
            <dt>Lap recharge allowance</dt>
            <dd>{(car.energy.rechargeRemainingJ / 1e6).toFixed(2)} MJ</dd>
            <dt>Overtake Mode</dt>
            <dd>Unavailable in this profile</dd>
          </dl>
          {car.energy.mode === "BOOST" && (
            <p className="text-sm text-slate-300">
              {car.energy.balance.storedJ < 1000
                ? "Charge depleted"
                : car.energy.lastFlow?.dcDeployJ
                  ? "Deploying"
                  : "Awaiting a feasible deployment edge"}{" "}
              · Auto resumes after T{car.energy.boostUntilTick}
            </p>
          )}
        </>
      )}
    </>
  );
}
