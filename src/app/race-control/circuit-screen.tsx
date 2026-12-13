import { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Crosshair,
  Flag,
  Minus,
  Plus,
  RotateCcw,
  ScanLine,
} from "lucide-react";
import type { PaceView } from "../experiments/pace/pace-protocol";
import {
  pitSeparation,
  type PitFacilityGeometry,
} from "./pit-facility-geometry";
import {
  PitFacility,
  ServiceMarkers,
  garageTeams,
  pitStatus,
} from "./pit-facility";
import { VehicleLayer, identities, type DisplayMode } from "./vehicle-layer";
import { LiveTelemetry } from "./live-telemetry";
import type { TelemetryHistory } from "./telemetry-history";
import type { paceTeams } from "@/simulation/dynamics/pace-heat";
export { identities } from "./vehicle-layer";
import {
  bounds,
  fitMap,
  type Point,
  type MonitorGeometry,
} from "./monitor-geometry";
import s from "./command-center.module.css";

const Track = memo(function Track({
  g,
  angle,
  width,
  markerScale,
  pitFocus,
  roadClip,
}: {
  g: MonitorGeometry;
  angle: number;
  width: number;
  markerScale: number;
  pitFocus: boolean;
  roadClip: string;
}) {
  const asphalt = pitFocus ? "#28363a" : "#34474f";
  const edge = pitFocus ? "#46575a" : "#80959a";
  return (
    <g>
      <g clipPath={roadClip}>
        <path
          d={g.surface}
          fill={edge}
          fillRule="evenodd"
          stroke={edge}
          strokeWidth="3"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={g.center}
          fill="none"
          stroke={edge}
          strokeWidth={width + 3}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d={g.center}
          fill="none"
          stroke={asphalt}
          strokeWidth={width}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
        <path d={g.surface} fill={asphalt} fillRule="evenodd" />
        <path
          d={g.line ?? g.center}
          fill="none"
          stroke={pitFocus ? "#587176" : "#7f979c"}
          strokeWidth="1"
          strokeDasharray="6 7"
          vectorEffect="non-scaling-stroke"
        />
      </g>
      <g
        transform={`translate(${g.points[0].join(" ")}) rotate(${g.heading}) scale(${markerScale})`}
      >
        <rect
          x="-3"
          y={-width / 2}
          width="6"
          height={width}
          fill="url(#finish-grid)"
        />
      </g>
      {g.sectors.map(([x, y], i) => (
        <text
          key={i}
          transform={`translate(${x},${y}) rotate(${-angle}) scale(${markerScale})`}
          x={6}
          y={-width / 2 - 6}
          fill="#c5d7d6"
          stroke="#101713"
          strokeWidth="3"
          paintOrder="stroke"
          fontSize="10"
          fontFamily="monospace"
        >
          S{i + 1}
        </text>
      ))}
    </g>
  );
});
type Camera = "Full track" | "Follow driver" | "Race battle" | "Pit lane" | "Pit follow";
type Props = {
  history: TelemetryHistory;
  drivers: ReturnType<typeof paceTeams>[number]["drivers"];
  geometry: MonitorGeometry;
  facility: PitFacilityGeometry;
  view: PaceView;
  name: string;
  focused: string;
  select: (id: string) => void;
  teamId: string;
};
export function CircuitScreen({
  history,
  drivers,
  geometry: g,
  facility,
  view,
  name,
  focused,
  select,
  teamId,
}: Props) {
  const [display, setDisplay] = useState<DisplayMode>("Minimal"),
    [hover, setHover] = useState<string | null>(null);
  const [maximized, maximize] = useState(false);
  useEffect(() => {
    if (!maximized) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") maximize(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [maximized]);
  const hitRegionsRef = useRef<
    { id: string; x: number; y: number; width: number; height: number }[]
  >([]);
  function hit(e: React.PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect(),
      x = e.clientX - rect.left,
      y = e.clientY - rect.top;
    let best: string | null = null,
      dist = Infinity;
    for (const h of hitRegionsRef.current) {
      const dx = x - h.x,
        dy = y - h.y;
      if (Math.abs(dx) > h.width / 2 + 2 || Math.abs(dy) > h.height / 2 + 2)
        continue;
      const d = dx * dx + dy * dy;
      if (d <= dist) {
        dist = d;
        best = h.id;
      }
    }
    return best;
  }
  const [camera, setCamera] = useState<Camera>("Full track");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<Point>([0, 0]);
  const drag = useRef<{ x: number; y: number; pan: Point } | null>(null);
  const car = view.cars?.find((c) => c.id === focused);
  const battles = view.raceControl?.battles;
  const battle = camera === "Race battle" ? battles?.find(pair =>
    pair.alongside && (pair.driver === focused || pair.rival === focused)) ??
    battles?.[0] : undefined;
  const battleIds = battle && [battle.driver, battle.rival];
  const battleCars = battleIds && view.cars?.filter(car => battleIds.includes(car.id));
  const row = view.rows.find((r) => r.id === focused);
  const plot = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 900, height: 520 });
  useEffect(() => {
    if (!plot.current) return;
    const observer = new ResizeObserver(([entry]) =>
      setSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      }),
    );
    observer.observe(plot.current);
    return () => observer.disconnect();
  }, []);
  const pitFocus = camera === "Pit lane" || camera === "Pit follow";
  const pitCar = view.pit?.find((c) => c.id === focused);
  const inLane =
    pitCar && pitCar.phase !== "track" && pitCar.phase !== "requested";
  const width = Math.max(1, size.width);
  const height = Math.max(1, size.height);
  const framing = useMemo(
    () =>
      fitMap(
        pitFocus ? facility.footprint : g.points,
        width,
        height,
        !pitFocus && name === "Monza" ? 65 : 0,
      ),
    [pitFocus, facility, g.points, width, height, name],
  );

  const nearby = car
    ? (view.cars ?? []).filter(
        (other) =>
          other.id !== car.id &&
          Math.hypot(other.x - car.x, other.y - car.y) < 125000,
      )
    : [];
  const follow =
    car &&
    bounds(
      [
        [car.x / 1000, -car.y / 1000],
        [
          car.x / 1000 + 45 * Math.cos(car.headingRad ?? 0),
          -car.y / 1000 - 45 * Math.sin(car.headingRad ?? 0),
        ],
        ...nearby.map((p) => [p.x / 1000, -p.y / 1000] as Point),
      ],
      45,
    );
  const battleFrame = battleCars?.length === 2 && bounds(
    battleCars.map(vehicle => [vehicle.x / 1000, -vehicle.y / 1000] as Point), 17,
  );
  const following = battleFrame || ((camera === "Follow driver" || camera === "Race battle") && follow);
  const box = following || framing.box;
  const angle = following ? 0 : framing.angle;
  const scale =
    zoom *
    (following ? Math.min(width / box.w, height / box.h) : framing.scale);
  const chasing = camera === "Pit follow" && inLane && car;
  const renderScale = chasing
    ? Math.max(scale, zoom * Math.min(width / 160, height / 90))
    : scale;
  const rad = (angle * Math.PI) / 180;
  const w = width / renderScale,
    h = height / renderScale,
    cx =
      (chasing
        ? (car.x * Math.cos(rad) + car.y * Math.sin(rad)) / 1000
        : box.x + box.w / 2) + pan[0],
    cy =
      (chasing
        ? (car.x * Math.sin(rad) - car.y * Math.cos(rad)) / 1000
        : box.y + box.h / 2) + pan[1];
  const vb = [cx - w / 2, cy - h / 2, w, h].join(" ");
  const projection = {
    cx,
    cy,
    angle,
    width: size.width,
    height: size.height,
    scale: renderScale,
  };
  const markerLength = battleFrame ? Math.max(24, Math.min(60, 4.9 * renderScale)) : Math.min(
    29,
    (camera === "Full track" ? (size.width < 500 ? 18 : 21) : 24) *
      Math.pow(zoom, 0.14),
  );
  const marker = 1 / renderScale;
  // Keep the close approaches around Suzuka's crossing readable.
  const roadWidth = Math.min(
    name === "Suzuka" ? 22 : 30,
    Math.max(16, width * 0.038),
  );

  const control = view.raceControl;
  const clipId = useId();
  const surfaceWidth = pitFocus ? 9 : roadWidth;
  const { mainCut, laneCut } = useMemo(
    () => pitSeparation(facility, renderScale, surfaceWidth, pitFocus),
    [facility, renderScale, surfaceWidth, pitFocus],
  );
  const { x, y, w: mapWidth, h: mapHeight } = g.bounds;
  const clipField = `M${x},${y}h${mapWidth}v${mapHeight}h-${mapWidth}Z`;
  function reset(next: Camera) {
    setPan([0, 0]);
    setZoom(1);
    setCamera(next);
  }

  return (
    <section
      className={s.monitor}
      id="circuit-monitor"
      tabIndex={-1}
      data-maximized={maximized}
      aria-label="Circuit monitor"
    >
      <header className={s.sectionHead}>
        <span>
          <ScanLine size={15} /> Circuit monitor
        </span>
        <button
          className={s.maxMap}
          aria-pressed={maximized}
          onClick={() => maximize(!maximized)}
        >
          {maximized ? "Restore workspace" : "Maximize map"}
        </button>
      </header>
      <div className={s.mapStage}>
        <div className={s.mapHeading}>
          <h1>
            {name}
            <i>.</i>
          </h1>
          <p>{(g.length / 1000).toFixed(3)} KM</p>
          <div className={s.mapDrivers}>
            {drivers.map((d) => (
              <button
                key={d.driverId}
                style={{ borderLeftColor: identities.get(d.driverId)?.color }}
                aria-pressed={focused === d.driverId}
                onClick={() => select(d.driverId)}
              >
                {d.abbreviation} · P
                {view.rows.findIndex((r) => r.id === d.driverId) + 1}
              </button>
            ))}
          </div>
        </div>
        <div ref={plot} className={s.plot}>
          <svg className={s.baseMap} aria-hidden="true" viewBox={vb}>
            <defs>
              <clipPath id={`${clipId}-main`}>
                <path d={clipField + mainCut} clipRule="evenodd" />
              </clipPath>
              <clipPath id={`${clipId}-pit`}>
                <path d={clipField + laneCut} clipRule="evenodd" />
              </clipPath>
              <pattern
                id="finish-grid"
                x="-3"
                width="6"
                height="6"
                patternUnits="userSpaceOnUse"
              >
                <rect width="6" height="6" fill="#e1ebdf" />
                <path d="M0 0H3V3H0ZM3 3H6V6H3Z" fill="#161c19" />
              </pattern>
            </defs>
            <g transform={`rotate(${angle})`}>
              <Track
                g={g}
                angle={angle}
                width={surfaceWidth}
                markerScale={marker}
                pitFocus={pitFocus}
                roadClip={`url(#${clipId}-main)`}
              />
              <PitFacility
                model={facility}
                scale={renderScale}
                angle={angle}
                detail={pitFocus}
                roadClip={`url(#${clipId}-pit)`}
              />
            </g>
          </svg>
          <svg
            className={s.map}
            aria-label="Live physical vehicle positions"
            viewBox={vb}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = { x: e.clientX, y: e.clientY, pan };
            }}
            onPointerUp={(e) => {
              const d = drag.current;
              if (d && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) {
                const id = hit(e);
                if (id) select(id);
              }
              drag.current = null;
            }}
            onPointerCancel={() => {
              drag.current = null;
            }}
            onPointerLeave={() => setHover(null)}
            onPointerMove={(e) => {
              if (!drag.current) setHover(hit(e));
              const d = drag.current,
                scale = e.currentTarget.getScreenCTM()?.a;
              if (d && scale)
                setPan([
                  d.pan[0] - (e.clientX - d.x) / scale,
                  d.pan[1] - (e.clientY - d.y) / scale,
                ]);
            }}
          >
            <g transform={`rotate(${angle})`}>
              <ServiceMarkers
                poses={view.cars}
                cars={view.pit ?? []}
                scale={renderScale}
                angle={angle}
              />
              {control?.flags.map((f) => {
                const parts = g.points.map(([x, y], i) => {
                  const t = i * g.sampleStep;
                  const marked = (n: number) =>
                    f.fromMm <= f.toMm
                      ? n >= f.fromMm && n <= f.toMm
                      : n >= f.fromMm || n <= f.toMm;
                  return marked(t)
                    ? `${i && marked(t - g.sampleStep) ? "L" : "M"}${x},${y}`
                    : "";
                });
                return (
                  <path
                    key={f.id}
                    d={parts.join(" ")}
                    fill="none"
                    stroke="#ffd44e"
                    strokeWidth="5"
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
              {control?.sc && (
                <g
                  aria-label="Safety Car marker"
                  transform={`translate(${control.sc.x / 1000} ${-control.sc.y / 1000}) scale(${marker})`}
                >
                  <circle r="7" fill="#ffc642" />
                  <text x="9" fill="#ffc642" fontSize="13">
                    SC
                  </text>
                </g>
              )}
            </g>
          </svg>
          {view.cars && (
            <VehicleLayer
              cars={view.cars}
              projection={projection}
              teamId={teamId}
              focused={focused}
              hover={hover}
              battle={battleIds}
              mode={display}
              size={markerLength}
              hitRegionsRef={hitRegionsRef}
            />
          )}
        </div>
        <div className={s.mapCredit}>© OpenStreetMap contributors · TUM</div>
      </div>
      <div className={s.camera}>
        <Crosshair size={15} />
        <select
          aria-label="Camera"
          value={camera}
          onChange={(e) => reset(e.target.value as Camera)}
        >
          {["Full track", "Follow driver", ...(battles ? ["Race battle"] : []), "Pit lane", "Pit follow"].map(
            (v) => (
              <option key={v}>{v}</option>
            ),
          )}
        </select>
        <select
          aria-label="Map display"
          value={display}
          onChange={(e) => setDisplay(e.target.value as DisplayMode)}
        >
          {["Cars", "Timing", "Minimal"].map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
        <button
          aria-label="Zoom out"
          disabled={zoom <= 0.65}
          onClick={() => setZoom(Math.max(0.65, zoom / 1.35))}
        >
          <Minus size={15} />
        </button>
        <button
          aria-label="Zoom in"
          disabled={zoom >= 8}
          onClick={() => setZoom(Math.min(8, zoom * 1.35))}
        >
          <Plus size={15} />
        </button>
        <button aria-label="Reset camera" onClick={() => reset("Full track")}>
          <RotateCcw size={15} />
        </button>
      </div>
      {camera === "Race battle" && (
        <p className={s.battleStatus}>
          {battle ? `${identities.get(battle.driver)?.abbreviation ?? battle.driver} ${battle.side} of ${identities.get(battle.rival)?.abbreviation ?? battle.rival} · ${battle.alongside ? "Side by side" : "Pulling out"} · ${(battle.lateralMm / 1000).toFixed(1)} m lateral`
            : "Waiting for an on-track battle"}
        </p>
      )}
      {pitFocus && (
        <div className={s.pitBoard} aria-label="Pit wall">
          <div className={s.garageRoster} aria-label="Team pit boxes">
            {facility.bays.map((b) => {
              const team = garageTeams.get(b.team)!;
              const occupants = (view.pit ?? []).filter(
                (c) => c.team === b.team,
              );
              const active =
                occupants.find((c) => c.phase === "service") ??
                occupants.find((c) => c.phase === "queue");
              return (
                <button
                  key={b.team}
                  title={team.name}
                  style={{ borderTopColor: team.color }}
                  aria-label={`Inspect ${team.name} pit box`}
                  aria-pressed={pitCar?.team === b.team}
                  onClick={() => {
                    const target =
                      active ??
                      occupants.find((c) => c.phase !== "track") ??
                      occupants[0];
                    if (target) select(target.id);
                  }}
                >
                  {String(b.number).padStart(2, "0")} {team.code}
                </button>
              );
            })}
          </div>
          <output data-pit-phase={pitCar?.phase}>
            {identities.get(focused)?.abbreviation} · {pitStatus(pitCar)}
            {pitCar &&
              view.pit
                ?.filter(
                  (c) =>
                    c.team === pitCar.team &&
                    c.id !== focused &&
                    c.phase !== "track",
                )
                .map((c) => (
                  <span key={c.id}>
                    {" "}
                    / {identities.get(c.id)?.abbreviation} · {pitStatus(c)}
                  </span>
                ))}
          </output>
        </div>
      )}
      <div className={s.focus}>
        <Flag size={18} />
        <label>
          DRIVER FOCUS
          <select
            aria-label="Focused driver"
            value={focused}
            onChange={(e) => select(e.target.value)}
          >
            {view.rows.map((r, i) => (
              <option key={r.id} value={r.id}>
                P{i + 1} · {identities.get(r.id)?.name}
              </option>
            ))}
          </select>
        </label>
        <span>
          {row?.retired ? "RETIRED" : `${row?.laps ?? 0} LAPS COMPLETE`}
        </span>
      </div>
      <p className={s.mapNote}>
        Road widths are enlarged for readability. S1–S3 mark model distance
        thirds. Pit lane and Safety Car routes are synthetic.
      </p>
      {!maximized && <LiveTelemetry drivers={drivers} history={history} />}
    </section>
  );
}
