import { memo, useMemo, useState, useSyncExternalStore } from "react";
import { Activity, ChevronDown, ChevronUp } from "lucide-react";
import {
  TelemetryHistory,
  metrics,
  phases,
  type Metric,
} from "./telemetry-history";
import type { paceTeams } from "@/simulation/dynamics/pace-heat";
import s from "./command-center.module.css";
type Drivers = ReturnType<typeof paceTeams>[number]["drivers"];
type Point = {
  t: number;
  v: number | null;
  segment?: string | number;
  note?: string;
};
const colors = ["#c6f447", "#84d8ff"];
const seconds = (t: number) => (t / 10).toFixed(t % 10 ? 1 : 0) + " s";
function format(k: Metric, v: number | null | undefined) {
  if (v == null) return "—";
  return k === "pit"
    ? phases[v]
    : k === "position"
      ? "P" + v
      : v.toFixed(k === "gap" || k === "age" ? 2 : 1) + " " + metrics[k][1];
}

const Plot = memo(function Plot({
  history,
  drivers,
  height,
}: {
  history: TelemetryHistory;
  drivers: Drivers;
  height: number;
}) {
  const version = useSyncExternalStore(
    history.subscribe,
    history.getVersion,
    history.getVersion,
  );
  const [metric, setMetric] = useState<Metric>("speed"),
    [windowTicks, setWindow] = useState(600);
  const [cursor, setCursor] = useState<number | null>(null);
  const [only, setOnly] = useState("both");
  const data = useMemo(() => {
    const frames = history.samples(),
      end = frames.at(-1)?.tick ?? 0,
      isLine = metric === "lap" || metric === "age";
    const lines: Point[][] = drivers.map((d, i) => {
      if (isLine)
        return (history.lines.get(d.driverId) ?? []).map((e) => ({
          t: e.tick,
          v: metric === "lap" ? e.seconds : e.age,
          note: "L" + e.lap,
        }));
      return frames.map((f) => {
        const c = f.cars[i];
        return {
          t: f.tick,
          v: c?.values[metric] ?? null,
          segment:
            metric === "gap"
              ? c?.ahead
              : metric === "condition" || metric === "temperature"
                ? c?.set
                : undefined,
          note:
            metric === "gap"
              ? c?.ahead?.replace("f1-driver-", "")
              : metric === "pit"
                ? c?.compound
                : undefined,
        };
      });
    });
    const start = windowTicks
      ? Math.max(0, end - windowTicks)
      : Math.min(...lines.map((l) => l[0]?.t ?? end));
    const visible = lines.map((l, i) =>
      only === "both" || only === drivers[i].driverId
        ? l.filter((p) => p.t >= start)
        : [],
    );
    const values = visible.flatMap((series) =>
      series.flatMap((p) => (p.v === null ? [] : [p.v])),
    );
    let lo = values.length ? Math.min(...values) : 0,
      hi = values.length ? Math.max(...values) : 1;
    if (metric === "pit") {
      lo = 0;
      hi = phases.length - 1;
    } else if (hi === lo) {
      lo -= 1;
      hi += 1;
    }
    return {
      start,
      end,
      visible,
      lo,
      hi,
      isLine,
      has: !!values.length,
      version,
    };
  }, [drivers, history, version, metric, only, windowTicks]);
  const { lo, hi, start, end, visible } = data;
  const x = (t: number) => 3 + (994 * (t - start)) / Math.max(1, end - start);
  const y = (v: number) =>
    metric === "position"
      ? 7 + (86 * (v - lo)) / (hi - lo)
      : 93 - (86 * (v - lo)) / (hi - lo);
  const cursorTick = cursor === null ? end : start + (end - start) * cursor;
  const nearest = (line: Point[]) =>
    line.length
      ? line.reduce((a, b) =>
          Math.abs(b.t - cursorTick) < Math.abs(a.t - cursorTick) ? b : a,
        )
      : undefined;
  return (
    <>
      <div className={s.traceControls}>
        <select
          aria-label="Telemetry metric"
          value={metric}
          onChange={(e) => {
            setMetric(e.target.value as Metric);
            setCursor(null);
          }}
        >
          {Object.entries(metrics).map(([k, [n]]) => (
            <option key={k} value={k}>
              {n}
            </option>
          ))}
        </select>
        <select
          aria-label="Compare drivers"
          value={only}
          onChange={(e) => setOnly(e.target.value)}
        >
          <option value="both">Both drivers</option>
          {drivers.map((d) => (
            <option key={d.driverId} value={d.driverId}>
              {d.abbreviation}
            </option>
          ))}
        </select>
        <select
          aria-label="Telemetry time window"
          value={windowTicks}
          onChange={(e) => {
            setWindow(Number(e.target.value));
            setCursor(null);
          }}
        >
          {[
            [300, "30 s"],
            [600, "60 s"],
            [6000, "10 min"],
            [0, "Recorded"],
          ].map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      </div>
      <div className={s.traceLegend} aria-live="off">
        {drivers.map((d, i) => {
          if (only !== "both" && only !== d.driverId) return null;
          const p = nearest(visible[i]);
          return (
            <span key={d.driverId} style={{ color: colors[i] }}>
              {i ? "┄" : "━"} {d.abbreviation} <b>{format(metric, p?.v)}</b>
              {p?.note && " · " + p.note}
              {cursor !== null && p && " @ " + seconds(p.t)}
            </span>
          );
        })}
      </div>
      <div
        className={s.traceBody}
        style={{ height }}
        data-end-tick={end}
        data-start-tick={start}
        data-samples={visible[0].length + visible[1].length}
      >
        <div className={s.traceAxis}>
          <span>
            {data.has ? format(metric, metric === "position" ? lo : hi) : "—"}
          </span>
          <span>
            {data.has ? format(metric, metric === "position" ? hi : lo) : "—"}
          </span>
        </div>
        <div
          className={s.tracePlot}
          tabIndex={0}
          role="group"
          aria-label={metrics[metric][0] + " trace. Use arrow keys to inspect."}
          onKeyDown={(e) => {
            if (e.key === "Escape") setCursor(null);
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              setCursor(
                Math.max(
                  0,
                  Math.min(
                    1,
                    (cursor ?? 1) +
                      ((e.key === "ArrowLeft" ? -1 : 1) * 5) /
                        Math.max(5, end - start),
                  ),
                ),
              );
            }
          }}
          onBlur={() => setCursor(null)}
          onPointerLeave={() => setCursor(null)}
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setCursor(Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)));
          }}
        >
          <svg
            role="img"
            aria-label={metrics[metric][0] + " · " + metrics[metric][1]}
            viewBox="0 0 1000 100"
            preserveAspectRatio="none"
          >
            {[7, 50, 93].map((v) => (
              <path
                key={v}
                d={`M0 ${v}H1000`}
                stroke="#38423c"
                strokeDasharray="2 4"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {visible.map((series, i) => {
              let prev: Point | undefined;
              const path = series
                .map((p) => {
                  if (p.v === null) {
                    prev = undefined;
                    return "";
                  }
                  const join = prev && prev.segment === p.segment;
                  const coords = x(p.t).toFixed(1) + " " + y(p.v).toFixed(1);
                  const part = join
                    ? metric === "position" || metric === "pit"
                      ? `H${x(p.t)}V${y(p.v)}`
                      : "L" + coords
                    : "M" + coords + "l0.01 0";
                  prev = p;
                  return part;
                })
                .join(" ");
              return (
                <g key={i}>
                  <path
                    d={path}
                    stroke={colors[i]}
                    strokeWidth="2"
                    strokeDasharray={i ? "5 3" : undefined}
                    strokeLinecap="round"
                    fill="none"
                    vectorEffect="non-scaling-stroke"
                  />
                  {data.isLine &&
                    series.map(
                      (p) =>
                        p.v !== null && (
                          <path
                            key={p.t}
                            d={`M${x(p.t)} ${y(p.v)}h.01`}
                            stroke={colors[i]}
                            strokeWidth="5"
                            strokeLinecap="round"
                            vectorEffect="non-scaling-stroke"
                          />
                        ),
                    )}
                </g>
              );
            })}
            {cursor !== null && (
              <path
                d={`M${x(cursorTick)} 0V100`}
                stroke="#eceede"
                vectorEffect="non-scaling-stroke"
              />
            )}
          </svg>
          {!data.has && (
            <small>
              {metric === "lap"
                ? "Awaiting two observed lap crossings"
                : metric === "age"
                  ? "Awaiting a lap crossing"
                  : metric === "gap"
                    ? "Awaiting a shared timing point"
                    : "Awaiting samples"}
            </small>
          )}
        </div>
      </div>
      {metric === "pit" && (
        <div className={s.pitVisits} aria-label="Recorded pit visits">
          {drivers
            .filter((d) => only === "both" || only === d.driverId)
            .map((d) => {
              const visits = history.stops.get(d.driverId) ?? [];
              return (
                <div key={d.driverId}>
                  <b>{d.abbreviation}</b>{" "}
                  {visits.length
                    ? visits.map((stop) => (
                        <span key={stop.set}>
                          Set {stop.set} · {stop.compound} · entry{" "}
                          {seconds(stop.enteredTick)} · fitted{" "}
                          {seconds(stop.servicedTick)}
                          {stop.rejoinedTick !== undefined &&
                            " · rejoined " + seconds(stop.rejoinedTick)}{" "}
                        </span>
                      ))
                    : "No recorded fitting"}
                </div>
              );
            })}
        </div>
      )}
      <div className={s.timeAxis}>
        <span>{seconds(start)}</span>
        <span>Session time</span>
        <span>{seconds(end)}</span>
      </div>
    </>
  );
});

export const LiveTelemetry = memo(function LiveTelemetry({
  history,
  drivers,
}: {
  history: TelemetryHistory;
  drivers: Drivers;
}) {
  const [open, setOpen] = useState(true),
    [height, setHeight] = useState(76);
  return (
    <section className={s.telemetry} aria-label="Live team telemetry">
      <header>
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          <Activity size={14} /> Live telemetry{" "}
          {open ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
        </button>
        {open && (
          <label>
            Height{" "}
            <input
              type="range"
              aria-label="Telemetry chart height"
              min={46}
              max={168}
              step={2}
              value={height}
              onChange={(e) => setHeight(Number(e.target.value))}
            />
          </label>
        )}
      </header>
      {open && <Plot history={history} drivers={drivers} height={height} />}
    </section>
  );
});
