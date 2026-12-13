import { memo } from "react";
import type { TyreCompound } from "@/domain/simulation";
import { f12026Brazil } from "@/data/rosters/f1-2026-brazil";
import { Tyre } from "@/components/ui";
import type { PaceView } from "./pace-protocol";
import type { RaceGap } from "./unified-timing";

const identities = new Map<
  string,
  { name: string; abbr: string; team?: string; color?: string }
>(
  f12026Brazil.drivers.map((driver) => {
    const team = f12026Brazil.teams.find(
      (item) => item.teamId === driver.teamId,
    );
    return [
      driver.driverId,
      {
        name: driver.name,
        abbr: driver.abbreviation,
        team: team?.name,
        color: team?.color,
      },
    ];
  }),
);

function gap(value: RaceGap | undefined) {
  if (!value) return "—";
  if (value.kind === "laps") return `+${value.amount}L`;
  if (value.kind === "distance") return `+${value.amount.toFixed(1)} m`;
  return `+${value.amount.toFixed(value.kind === "finish" ? 3 : 2)} s`;
}

// Split times stay fixed between timing gates. Avoid rebuilding unchanged rows on every map sample.
const TimingRow = memo(function TimingRow({
  id,
  position,
  laps,
  state,
  owned,
  selected,
  onFocus,
  compound,
  interval,
  leader,
}: {
  id: string;
  position: number;
  laps: number;
  state: string;
  owned: boolean;
  selected: boolean;
  onFocus?: (id: string) => void;
  compound?: TyreCompound;
  interval: string;
  leader: string;
}) {
  const driver = identities.get(id);
  return (
    <tr
      data-driver={id}
      data-status={state}
      data-owned={owned}
      data-focus={selected}
      className={"border-b border-[#243640]" + (owned ? " bg-lime-300/10" : "")}
    >
      <td className="py-1.5 pr-1 text-slate-400">{position}</td>
      <th scope="row" className="py-1.5 pr-1 font-normal" title={driver?.name}>
        <span
          className="block whitespace-nowrap border-l-2 pl-1.5 font-semibold"
          style={{ borderColor: driver?.color }}
        >
          {onFocus ? (
            <button
              aria-label={"Focus " + driver?.name}
              aria-pressed={selected}
              onClick={() => onFocus(id)}
            >
              {driver?.abbr ?? id}
            </button>
          ) : (
            (driver?.abbr ?? id)
          )}{" "}
          <span className="text-[10px] font-normal text-slate-400">
            {state}
          </span>
        </span>
        <span className="block text-[10px] text-slate-400">
          {laps}L{owned && " · Your team"}
        </span>
      </th>
      <td className="whitespace-nowrap px-1 text-right">{interval}</td>
      <td className="whitespace-nowrap pl-1 text-right">{leader}</td>
      <td className="pl-1 text-right">
        {compound && <Tyre compound={compound} />}
      </td>
    </tr>
  );
});

export function UnifiedTimingTower({
  view,
  focused,
  onFocus,
}: {
  view: PaceView;
  focused?: string;
  onFocus?: (id: string) => void;
}) {
  if (!view.unified) return null;
  const { lap, laps, gaps, result } = view.unified;
  return (
    <section
      id="timing-tower"
      className="min-w-0 rounded border border-[#38515b] bg-[#0d1920] p-3"
      aria-label={result ? "Final classification" : "Timing tower"}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-semibold">
          {result ? "Final classification" : "Timing tower"}
        </h2>
        <span className="whitespace-nowrap text-sm tabular-nums text-lime-200">
          {result ? `${laps} laps` : `Lap ${lap} / ${laps}`}
        </span>
      </div>
      <div className={result ? undefined : "max-h-[440px] overflow-auto"}>
        <table className="w-full text-left text-xs tabular-nums sm:text-sm">
          <thead className="sticky top-0 bg-[#0d1920] text-[11px] uppercase text-slate-400">
            <tr>
              <th scope="col">Pos</th>
              <th scope="col">Driver</th>
              <th scope="col" className="text-right">
                Interval
              </th>
              <th scope="col" className="text-right">
                Leader
              </th>
              <th scope="col" className="text-right">
                Tyre
              </th>
            </tr>
          </thead>
          <tbody>
            {view.rows.map((row, index) => {
              const pit = view.pit?.find((car) => car.id === row.id);
              const state = row.retired
                ? "RET"
                : row.finishUs !== null
                  ? "FIN"
                  : pit && pit.phase !== "track" && pit.phase !== "requested"
                    ? "PIT"
                    : pit?.phase === "requested"
                      ? "BOX"
                      : "";
              const owned = view.drivers.some((car) => car.id === row.id);
              return (
                <TimingRow
                  key={row.id}
                  id={row.id}
                  position={index + 1}
                  laps={row.laps}
                  state={state}
                  owned={owned}
                  selected={row.id === focused}
                  onFocus={onFocus}
                  compound={pit?.compound}
                  interval={gap(gaps[index]?.interval)}
                  leader={index === 0 ? "Leader" : gap(gaps[index]?.leader)}
                />
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-slate-400">
        {result
          ? "Seconds are measured finish gaps."
          : "Seconds use the last shared 100 m timing point. Metres show live distance when a split is unavailable."}
      </p>
    </section>
  );
}

export function RaceReview({ view, detailed = true }: { view: PaceView; detailed?: boolean }) {
  const result = view.unified?.result;
  if (!result) return null;
  const fastest = result.fastest.toSorted((a, b) => a.seconds - b.seconds)[0];
  const winner = view.rows[0];
  return (
    <section
      id="race-results"
      aria-label="Race results"
      className="space-y-4 rounded border border-lime-300/50 bg-[#101e25] p-4"
    >
      <div>
        <h3 className="text-xl font-semibold">Chequered flag</h3>
        {winner && !winner.retired && winner.finishUs !== null && <p className="text-sm text-slate-300">
          Winner · {identities.get(winner.id)?.name ?? winner.id}
        </p>}
        {fastest && (
          <p className="text-sm text-slate-300">
            Fastest observed lap · {identities.get(fastest.id)?.name} ·{" "}
            {fastest.seconds.toFixed(1)} s
          </p>
        )}
      </div>
      <div className="grid min-w-0 gap-3 lg:grid-cols-2">
        {result.team.map((car) => {
          const place = view.rows.findIndex((row) => row.id === car.id);
          const grid = result.grid.indexOf(car.id) + 1;
          const retired = view.rows[place]?.retired;
          const gained = grid - place - 1;
          return (
            <article
              key={car.id}
              className="min-w-0 space-y-2 rounded border border-slate-700 p-3 text-sm"
            >
              <h3 className="font-semibold">
                P{place + 1} · {identities.get(car.id)?.name} ·{" "}
                {retired ? "Retired" : "Finished"}
              </h3>
              <p>Started P{grid} · {retired ? "DNF" : `Finished P${place + 1}`}</p>
              {!retired && <p>{gained === 0 ? "Grid position held" :
                `${Math.abs(gained)} ${Math.abs(gained) === 1 ? "position" : "positions"} ${gained > 0 ? "gained" : "lost"}`}</p>}
              {result.fastest.find(lap => lap.id === car.id) && (
                <p>Best observed lap · {result.fastest.find(lap => lap.id === car.id)?.seconds.toFixed(1)} s</p>
              )}
              <p className="capitalize">
                Stints ·{" "}
                {[car.start, ...car.stops.map((stop) => stop.compound)].join(
                  " → ",
                )}
              </p>
              <p>
                {car.stops.length} {car.stops.length === 1 ? "stop" : "stops"} ·
                Final battery {(car.chargeJ / 1e6).toFixed(2)} MJ
              </p>
              <ol className="space-y-1 text-slate-300">
                {car.stops.map((stop) => (
                  <li key={stop.set}>
                    Set {stop.set} · {stop.compound} ·{" "}
                    {((stop.servicedTick - stop.serviceTick) / 10).toFixed(1)} s
                    service
                    {` · ${(stop.queuedTicks / 10).toFixed(1)} s queue`}
                    {stop.releaseTicks !== undefined &&
                      ` · ${(stop.releaseTicks / 10).toFixed(1)} s in release phase`}
                    {stop.rejoinedTick !== undefined &&
                      ` · ${((stop.rejoinedTick - stop.enteredTick) / 10).toFixed(1)} s entry to rejoin`}
                  </li>
                ))}
              </ol>
              {detailed && (car.pace.length > 0 || car.energy.length > 0) && (
                <details>
                  <summary className="cursor-pointer">
                    Executed commands
                  </summary>
                  <ol className="max-h-32 overflow-auto text-slate-300">
                    {[
                      ...car.pace.map(({ command, result }) => ({
                        id: `pace-${command.id}`,
                        label: command.pace,
                        tick: result.status === "executed" ? result.atTick : 0,
                      })),
                      ...car.energy.map(({ command, result }) => ({
                        id: `energy-${command.id}`,
                        label: command.mode,
                        tick: result.status === "executed" ? result.atTick : 0,
                      })),
                    ]
                      .sort((a, b) => a.tick - b.tick)
                      .map((entry) => (
                        <li key={entry.id}>
                          T{entry.tick} · {entry.label}
                        </li>
                      ))}
                  </ol>
                </details>
              )}
            </article>
          );
        })}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-left text-sm">
          <caption className="mb-2 text-left font-semibold">Final classification</caption>
          <thead className="text-[#bec9b9]"><tr>
            <th scope="col" className="pr-3">Pos</th><th scope="col" className="pr-3">Driver</th>
            <th scope="col" className="pr-3">Grid</th><th scope="col" className="pr-3">Laps</th>
            <th scope="col">{detailed ? "Best lap" : "Result"}</th>
          </tr></thead>
          <tbody>
            {view.rows.map((car, index) => {
              const best = result.fastest.find(lap => lap.id === car.id);
              return (
                <tr key={car.id} className={result.team.some(driver => driver.id === car.id) ? "border-t border-[#424d43] bg-[#c6f447]/10" : "border-t border-[#424d43]"}>
                  <td className="py-1.5 pr-3">{index + 1}</td>
                  <th scope="row" className="pr-3 font-medium">{identities.get(car.id)?.name ?? car.id}</th>
                  <td className="pr-3">{result.grid.indexOf(car.id) + 1}</td>
                  <td className="pr-3">{car.laps}</td>
                  <td>{detailed ? best ? `${best.seconds.toFixed(1)} s` : "—" : car.retired ? "DNF" : "Finished"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {detailed && result.passes.length > 0 && (
        <details>
          <summary className="cursor-pointer font-semibold">Recorded overtakes ({result.passes.length})</summary>
          <ol className="mt-2 max-h-48 space-y-1 overflow-auto text-sm text-slate-300">
            {result.passes.map((pass, index) => (
              <li key={index}>T{pass.tick} · {identities.get(pass.driver)?.name ?? pass.driver} passed {identities.get(pass.rival)?.name ?? pass.rival}</li>
            ))}
          </ol>
        </details>
      )}
      {detailed && result.events.length > 0 && (
        <details open>
          <summary className="cursor-pointer font-semibold">
            Race Control review
          </summary>
          <ol className="mt-2 max-h-48 space-y-1 overflow-auto text-sm text-slate-300">
            {result.events.map((entry, index) => (
              <li key={index}>
                T{entry.tick} ·{" "}
                {entry.text.replace(
                  /f1-driver-[a-z_]+/g,
                  (id) => identities.get(id)?.abbr ?? id,
                )}
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
