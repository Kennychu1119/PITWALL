import { monzaPoints } from "./monza-path.ts";
import {
  sampledCurve,
  monitorPitLayout,
  monitorTrackPoint,
  BELLARA_MONITOR,
  type CurveSample,
} from "../../animation/bellara-monitor-geometry.ts";
import { bellaraCorridorSection } from "../../simulation/scenarios/bellara-corridors.ts";
import type { CircuitReference } from "../../domain/circuits.ts";
import { realCircuit } from "./real-circuits.ts";
export type { CircuitReference } from "../../domain/circuits.ts";
const knots = monzaPoints.slice(0, -1).map(([x, y]) => ({ x, y }));
const curve = sampledCurve(
  knots.map((a, i) => {
    const prev = knots[(i + knots.length - 1) % knots.length],
      b = knots[(i + 1) % knots.length],
      next = knots[(i + 2) % knots.length];
    return [
      a,
      { x: a.x + (b.x - prev.x) / 10, y: a.y + (b.y - prev.y) / 10 },
      { x: b.x - (next.x - a.x) / 10, y: b.y - (next.y - a.y) / 10 },
      b,
    ];
  }),
  true,
);
const monzaPoint = (fraction: number) => curve.sample(fraction * curve.length);
export function circuitGeometry(ref?: CircuitReference) {
  if (!ref)
    return {
      name: "Autodromo di Bellara",
      label: "BELLARA",
      version: "bellara-monitor-2.0.0",
      curve: BELLARA_MONITOR,
      point: monitorTrackPoint,
    };
  if (ref.geometryVersion !== "monza-1.0.0") return realCircuit(ref.id, ref.geometryVersion);
  if (ref.id !== "monza") throw Error("Unsupported circuit geometry");
  return {
    name: "Autodromo Nazionale Monza",
    label: "MONZA",
    version: ref.geometryVersion,
    curve,
    point: monzaPoint,
  };
}
export function circuitSection(
  units: number,
  lapUnits: number,
  ref?: CircuitReference,
) {
  if (!ref) return bellaraCorridorSection(units, lapUnits);
  if (ref.geometryVersion !== "monza-1.0.0") return realCircuit(ref.id, ref.geometryVersion).section(units / lapUnits);
  const f = units / lapUnits,
    a = monzaPoint(f - 0.003),
    b = monzaPoint(f + 0.003);
  const turn = a.tx * b.ty - a.ty * b.tx;
  return {
    kind:
      Math.abs(turn) > 0.2
        ? "APEX"
        : Math.abs(turn) > 0.06
          ? "CORNER_ENTRY"
          : "STRAIGHT",
    inside: Math.sign(turn),
    limit: Math.abs(turn) > 0.2 ? 4500 : 6500,
  };
}
export function circuitPitLayout(
  teamIds: readonly string[],
  entry: number,
  exit: number,
  ref?: CircuitReference,
) {
  if (!ref) return monitorPitLayout(teamIds, entry, exit);
  if (ref.geometryVersion !== "monza-1.0.0") return realCircuit(ref.id, ref.geometryVersion).pitLayout(teamIds);
  const main = circuitGeometry(ref).point;
  // Sample the right-hand pit road beside the main straight. Entry and merge
  // offsets taper to zero; service positions share the same continuous route.
  const points = Array.from({ length: 41 }, (_, i) => {
    const t = i / 40,
      p = main(entry + (exit - entry) * t),
      offset = 18 * Math.sin(Math.PI * t);
    return { x: p.x + p.nx * offset, y: p.y + p.ny * offset };
  });
  const road = sampledCurve(
    points.slice(0, -1).map((a, i) => {
      const b = points[i + 1];
      return [
        a,
        { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 },
        { x: a.x + (2 * (b.x - a.x)) / 3, y: a.y + (2 * (b.y - a.y)) / 3 },
        b,
      ];
    }),
  );
  const teams = [...new Set(teamIds)].sort();
  const boxes = teams.map((teamId, i) => {
    const distance = road.length * (0.2 + (0.6 * (i + 0.5)) / teams.length),
      p = road.sample(distance);
    return {
      teamId,
      label: String(i + 1).padStart(2, "0"),
      x: p.x,
      y: p.y,
      distance,
    };
  });
  return {
    entry: main(entry),
    exit: main(exit),
    boxes,
    length: road.length,
    sample: (s: number): CurveSample => road.sample(s),
    path: road.path,
    laneY: boxes[0].y,
  };
}
