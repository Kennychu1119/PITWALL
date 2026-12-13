import type { Point } from "./bellara-pit-layout.ts";

export const BELLARA_GEOMETRY_VERSION = "bellara-monitor-2.0.0";
export const MONITOR_VIEW = {
  width: 1040,
  height: 650,
  cx: 520,
  cy: 325,
} as const;
export interface CurveSample extends Point {
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  angle: number;
}
type Cubic = readonly [Point, Point, Point, Point];
const point = (x: number, y: number): Point => ({ x, y });
const wrap = (n: number, length: number) => ((n % length) + length) % length;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Immutable, CPU-only arc-length lookup. SVG and sampler share cubic controls.
 * 192 subdivisions per cubic; measured chord approximation, never physics data. */
export function sampledCurve(curves: readonly Cubic[], closed = false, subdivisions = 192) {
  const nodes: (CurveSample & { distance: number })[] = [];
  let length = 0;
  curves.forEach(([a, b, c, d], segment) => {
    for (let i = segment ? 1 : 0; i <= subdivisions; i++) {
      const t = i / subdivisions,
        u = 1 - t;
      const x =
        u * u * u * a.x +
        3 * u * u * t * b.x +
        3 * u * t * t * c.x +
        t * t * t * d.x;
      const y =
        u * u * u * a.y +
        3 * u * u * t * b.y +
        3 * u * t * t * c.y +
        t * t * t * d.y;
      const dx =
        3 * u * u * (b.x - a.x) +
        6 * u * t * (c.x - b.x) +
        3 * t * t * (d.x - c.x);
      const dy =
        3 * u * u * (b.y - a.y) +
        6 * u * t * (c.y - b.y) +
        3 * t * t * (d.y - c.y);
      const norm = Math.hypot(dx, dy) || 1,
        tx = dx / norm,
        ty = dy / norm;
      const previous = nodes.at(-1);
      if (previous) length += Math.hypot(x - previous.x, y - previous.y);
      nodes.push({
        x,
        y,
        tx,
        ty,
        nx: -ty,
        ny: tx,
        angle: (Math.atan2(ty, tx) * 180) / Math.PI,
        distance: length,
      });
    }
  });
  const path =
    `M ${curves[0][0].x} ${curves[0][0].y} ` +
    curves
      .map(([, b, c, d]) => `C ${b.x} ${b.y} ${c.x} ${c.y} ${d.x} ${d.y}`)
      .join(" ") +
    (closed ? " Z" : "");
  function sample(distance: number): CurveSample {
    if (!Number.isFinite(distance)) throw Error("Invalid visual distance");
    const s = closed
      ? wrap(distance, length)
      : Math.max(0, Math.min(length, distance));
    let lo = 0,
      hi = nodes.length - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (nodes[mid].distance <= s) lo = mid;
      else hi = mid;
    }
    const a = nodes[lo],
      b = nodes[hi],
      t = (s - a.distance) / (b.distance - a.distance || 1);
    const dx = mix(a.tx, b.tx, t),
      dy = mix(a.ty, b.ty, t),
      norm = Math.hypot(dx, dy) || 1,
      tx = dx / norm,
      ty = dy / norm;
    return {
      x: mix(a.x, b.x, t),
      y: mix(a.y, b.y, t),
      tx,
      ty,
      nx: -ty,
      ny: tx,
      angle: (Math.atan2(ty, tx) * 180) / Math.PI,
    };
  }
  return { path, length, sample };
}
// Original fictional layout. Start/finish at the first knot, travel toward +X.
const knots = [
  point(800, 465),
  point(945, 465),
  point(975, 400),
  point(955, 290),
  point(855, 245),
  point(835, 145),
  point(740, 88),
  point(590, 125),
  point(490, 82),
  point(360, 100),
  point(300, 205),
  point(170, 190),
  point(100, 290),
  point(88, 395),
  point(130, 465),
  point(330, 465),
  point(580, 465),
];
const curves: Cubic[] = knots.map((a, i) => {
  const prev = knots[(i + knots.length - 1) % knots.length],
    b = knots[(i + 1) % knots.length],
    next = knots[(i + 2) % knots.length];
  return [
    a,
    point(a.x + (b.x - prev.x) / 6, a.y + (b.y - prev.y) / 6),
    point(b.x - (next.x - a.x) / 6, b.y - (next.y - a.y) / 6),
    b,
  ];
});
export const BELLARA_MONITOR = sampledCurve(curves, true);
export const monitorTrackPoint = (fraction: number) =>
  BELLARA_MONITOR.sample(fraction * BELLARA_MONITOR.length);

/** Entry/merge are sampled at engine-defined fractions, not authored approximations. */
export function monitorPitLayout(
  teamIds: readonly string[],
  entryFraction = 0.78,
  exitFraction = 0.93,
) {
  const teams = [...new Set(teamIds)].sort();
  if (!teams.length) throw Error("Missing pit teams");
  const entry = monitorTrackPoint(entryFraction),
    exit = monitorTrackPoint(exitFraction);
  const laneY = 555,
    start = point(entry.x + 55, laneY),
    end = point(exit.x - 55, laneY);
  if (end.x - start.x < 140)
    throw Error("Unsupported pit anchors for Bellara monitor geometry");
  const incoming = sampledCurve([
    [
      entry,
      point(entry.x + entry.tx * 45, entry.y + entry.ty * 45),
      point(start.x - 35, laneY),
      start,
    ],
  ]);
  const outgoing = sampledCurve([
    [
      end,
      point(end.x + 35, laneY),
      point(exit.x - exit.tx * 45, exit.y - exit.ty * 45),
      exit,
    ],
  ]);
  const middle = end.x - start.x,
    length = incoming.length + middle + outgoing.length;
  const boxes = teams.map((teamId, i) => {
    const x = start.x + 10 + ((middle - 20) * (i + 0.5)) / teams.length;
    return {
      teamId,
      label: `${String(i + 1).padStart(2, "0")}`,
      x,
      y: laneY,
      distance: incoming.length + x - start.x,
    };
  });
  function sample(distance: number): CurveSample {
    const s = Math.max(0, Math.min(length, distance));
    if (s <= incoming.length) return incoming.sample(s);
    if (s <= incoming.length + middle)
      return {
        x: start.x + s - incoming.length,
        y: laneY,
        tx: 1,
        ty: 0,
        nx: 0,
        ny: 1,
        angle: 0,
      };
    return outgoing.sample(s - incoming.length - middle);
  }
  return {
    entry,
    exit,
    boxes,
    length,
    sample,
    path:
      incoming.path +
      ` L ${end.x} ${end.y} ` +
      outgoing.path.replace(/^M [\d.-]+ [\d.-]+ /, ""),
    laneY,
  };
}
export type MonitorPitLayout = ReturnType<typeof monitorPitLayout>;
