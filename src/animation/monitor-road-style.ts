import { MONITOR_VIEW, type CurveSample, type MonitorPitLayout } from "./bellara-monitor-geometry.ts";
import { MONITOR_VISUAL } from "./monitor-visual-style.ts";

type RoadGeometry = {
  version: string;
  curve: { path: string; length: number };
  point: (fraction: number) => CurveSample;
};
type RoadSample = CurveSample & { fraction: number };
type Point = { x: number; y: number };
const cache = new WeakMap<RoadGeometry['curve'], MonitorRoadStyle>();
const clamp = (value: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, value));
const wrap = (f: number) => ((f % 1) + 1) % 1;
const distance = (a: CurveSample, b: CurveSample) => Math.hypot(a.x - b.x, a.y - b.y);

function edgeIntersection(a: Point, b: Point, c: Point, d: Point) {
  const x = b.x - a.x, y = b.y - a.y, u = d.x - c.x, v = d.y - c.y;
  const denominator = x * v - y * u;
  if (Math.abs(denominator) < 1e-8) return null;
  const offsetX = c.x - a.x, offsetY = c.y - a.y;
  const t = (offsetX * v - offsetY * u) / denominator;
  const s = (offsetX * y - offsetY * x) / denominator;
  return t > 0 && t < 1 && s > 0 && s < 1 ? { x: a.x + t * x, y: a.y + t * y } : null;
}

/** The inside offset of a corner can fold over itself when the artwork is
 * wider than its radius. Cut only the small local loop, preserving the road
 * sampled on either side and the grade-separated Suzuka crossing. */
function trimInsideLoops(points: Point[], window: number): Point[] {
  const edge = [...points];
  for (let i = 0; i < edge.length; i++) {
    for (let delta = Math.min(window, edge.length - 2); delta >= 2; delta--) {
      const j = (i + delta) % edge.length;
      const join = edgeIntersection(edge[i], edge[(i + 1) % edge.length], edge[j], edge[(j + 1) % edge.length]);
      if (!join) continue;
      if (j > i) edge.splice(i + 1, delta, join);
      else {
        edge.splice(i + 1);
        edge.splice(0, j + 1, join);
        i = -1;
      }
      break;
    }
  }
  return edge;
}

// The later arc is the bridge. Both fractions reference the existing lap.
const SUZUKA_BRIDGE = { under: 0.45154, over: 0.85937 };

export interface MonitorRoadStyle {
  nominalWidth: number;
  pitWidth: number;
  widthAt: (fraction: number) => number;
  edgeAt: (fraction: number, side: 1 | -1) => number;
  asphalt: string | null;
  bridge: string | null;
  bridgeRails: string | null;
  bridgeLine: string | null;
}

/** A screen-independent illustration in the common monitor viewBox. The
 * centerline and lateral corridor definitions are never written by this code. */
export function monitorRoadStyle(geometry: RoadGeometry): MonitorRoadStyle {
  const known = cache.get(geometry.curve);
  if (known) return known;
  const bellara = geometry.version.startsWith("bellara-");
  const legacyMonza = geometry.version === "monza-1.0.0";
  const nominalWidth = bellara ? MONITOR_VISUAL.trackSurface : legacyMonza ? 29 :
    clamp(28 * Math.sqrt(geometry.curve.length / 2400), 24, 32);
  const pitWidth = bellara ? MONITOR_VISUAL.pitSurface : clamp(nominalWidth * .46, 11, 15);
  if (bellara) {
    const style = { nominalWidth, pitWidth, widthAt: () => nominalWidth, edgeAt: () => nominalWidth / 2, asphalt: null, bridge: null, bridgeRails: null, bridgeLine: null };
    cache.set(geometry.curve, style);
    return style;
  }

  const count = Math.ceil(geometry.curve.length / 2.75);
  const step = geometry.curve.length / count;
  const samples: RoadSample[] = Array.from({ length: count }, (_, i) => ({ ...geometry.point(i / count), fraction: i / count }));
  const bridge = geometry.version.startsWith("suzuka-") ? SUZUKA_BRIDGE : null;
  const near = (fraction: number, anchor: number) => Math.abs(fraction - anchor) * geometry.curve.length < nominalWidth * 1.7;
  const edge = samples.map(p => {
    const padding = Math.min(p.x, MONITOR_VIEW.width - p.x, p.y, MONITOR_VIEW.height - p.y);
    return Math.min(nominalWidth / 2, padding - 9);
  });
  const edges: [number[], number[]] = [[...edge], [...edge]];
  const localSamples = Math.ceil((nominalWidth + 9) / step);
  for (let i = 0; i < count; i++) {
    const a = samples[i];
    for (let j = i + localSamples; j < Math.min(count, count + i - localSamples + 1); j++) {
      const b = samples[j];
      if (Math.abs(a.x - b.x) > nominalWidth + 5 || Math.abs(a.y - b.y) > nominalWidth + 5) continue;
      if (bridge && near(a.fraction, bridge.under) && near(b.fraction, bridge.over)) continue;
      const cap = (distance(a, b) - 3.6) / 2;
      const sideA = (b.x - a.x) * a.nx + (b.y - a.y) * a.ny >= 0 ? 0 : 1;
      const sideB = (a.x - b.x) * b.nx + (a.y - b.y) * b.ny >= 0 ? 0 : 1;
      edges[sideA][i] = Math.min(edges[sideA][i], cap);
      edges[sideB][j] = Math.min(edges[sideB][j], cap);
    }
  }
  // Propagate each restriction outward. Widening is limited to 0.26 units per
  // unit of centerline so nearby hairpins blend back into the full road.
  for (const widths of edges) {
    for (const direction of [1, -1]) {
      for (let k = 0; k < count * 2; k++) {
        const i = direction === 1 ? k % count : count - 1 - k % count;
        widths[i] = Math.min(widths[i], widths[(i - direction + count) % count] + step * .26);
      }
    }
  }
  const edgeAt = (fraction: number, side: 1 | -1) => {
    const widths = edges[side === 1 ? 0 : 1];
    const index = wrap(fraction) * count;
    const i = Math.floor(index);
    return widths[i] + (widths[(i + 1) % count] - widths[i]) * (index - i);
  };
  const widthAt = (fraction: number) => edgeAt(fraction, 1) + edgeAt(fraction, -1);
  const coords = (p: Point) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
  const path = (points: readonly Point[]) => `M${points.map(coords).join("L")}`;
  const ring = (points: readonly RoadSample[], side: 1 | -1) => points.map(p => {
    const r = side * edgeAt(p.fraction, side);
    return { x: p.x + p.nx * r, y: p.y + p.ny * r };
  });
  const trimWindow = Math.ceil(nominalWidth * 2 / step);
  const asphalt = `${path(trimInsideLoops(ring(samples, 1), trimWindow))}Z${path(trimInsideLoops(ring(samples, -1), trimWindow).reverse())}Z`;
  const bridgeSamples = bridge ? samples.filter(p => near(p.fraction, bridge.over)) : [];
  const leftRail = ring(bridgeSamples, 1), rightRail = ring(bridgeSamples, -1);
  const deck = bridgeSamples.length ? `${path([...leftRail, ...[...rightRail].reverse()])}Z` : null;
  const bridgeRails = bridgeSamples.length ? path(leftRail) + path(rightRail) : null;
  const bridgeLine = bridgeSamples.length ? path(bridgeSamples) : null;
  const style = { nominalWidth, pitWidth, widthAt, edgeAt, asphalt, bridge: deck, bridgeRails, bridgeLine };
  cache.set(geometry.curve, style);
  return style;
}

/** The short mapped garage strips need narrower, locally spaced box graphics. */
export function monitorGarageWidth(box: MonitorPitLayout['boxes'][number], pit: MonitorPitLayout) {
  const i = pit.boxes.indexOf(box);
  const ahead = pit.boxes[i + 1], behind = pit.boxes[i - 1];
  const gap = Math.min(ahead ? ahead.distance - box.distance : Infinity, behind ? box.distance - behind.distance : Infinity);
  return Math.min(11, gap * .74);
}
