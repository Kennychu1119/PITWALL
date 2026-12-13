import { MONITOR_VIEW } from "./bellara-monitor-geometry.ts";
import { MONITOR_CAR } from "./monitor-visual-style.ts";

export type MonitorPackCar = {
  id: string; x: number; y: number; angle: number; scale: number; priority: number;
};
type RoadPosition = { route: string; progressSubunits: number };
export type MonitorCamera = { x: number; y: number; zoom: number };
type Rect = { x: number; y: number; w: number; h: number };
const collides = (a: Rect, b: Rect) => Math.abs(a.x - b.x) < a.w + b.w && Math.abs(a.y - b.y) < a.h + b.h;
const LABEL_WIDTH = 30;
const LABEL_HEIGHT = 16;

function roadDistance(a: number, b: number, lap: number) {
  const delta = Math.abs(a - b) % lap;
  return Math.min(delta, lap - delta);
}

export function monitorRoadNeighbors(a: RoadPosition, b: RoadPosition, lap: number) {
  return a.route === b.route && roadDistance(a.progressSubunits, b.progressSubunits, lap) <= lap * .035;
}

export function monitorPackLayout(cars: readonly MonitorPackCar[], camera: MonitorCamera, viewScale: number, mobile: boolean) {
  const unit = viewScale * camera.zoom;
  const frameWidth = MONITOR_VIEW.width * viewScale;
  const frameHeight = MONITOR_VIEW.height * viewScale;
  const shown = cars.map(car => {
    const x = (car.x - camera.x) * unit + frameWidth / 2;
    const y = (car.y - camera.y) * unit + frameHeight / 2;
    const a = car.angle * Math.PI / 180;
    const long = (MONITOR_CAR.length + 1.5) * car.scale * unit / 2;
    const wide = (MONITOR_CAR.width + 1.2) * car.scale * unit / 2;
    return { ...car, rect: {
      x, y,
      w: long * Math.abs(Math.cos(a)) + wide * Math.abs(Math.sin(a)),
      h: long * Math.abs(Math.sin(a)) + wide * Math.abs(Math.cos(a)),
    } };
  });
  const dense = new Set<string>();
  for (let i = 0; i < shown.length; i++) {
    const a = shown[i];
    for (let j = i + 1; j < shown.length; j++) {
      const b = shown[j];
      if (Math.abs(a.rect.x - b.rect.x) > a.rect.w + b.rect.w + 5 || Math.abs(a.rect.y - b.rect.y) > a.rect.h + b.rect.h + 5) continue;
      dense.add(a.id);
      dense.add(b.id);
    }
  }
  const labels = new Map<string, { x: number; y: number }>();
  const occupied: Rect[] = [];
  const eligible = shown.filter(car => car.priority > 0 || (camera.zoom >= 1.7 && !dense.has(car.id)));
  eligible.sort((a, b) => b.priority - a.priority || (a.id < b.id ? -1 : 1));
  const baseLimit = mobile ? 2 : 4;
  const limit = camera.zoom >= 1.7 ? baseLimit + 1 : baseLimit;
  for (const car of eligible) {
    if (labels.size >= limit) break;
    if (dense.has(car.id) && car.priority === 0) continue;
    const { x, y, w, h } = car.rect;
    if (x < 0 || x > frameWidth || y < 0 || y > frameHeight) continue;
    const labelW = LABEL_WIDTH / 2 + 1, labelH = LABEL_HEIGHT / 2 + 1;
    const dx = w + labelW + 4, dy = h + labelH + 4;
    const candidates = [[0, -dy], [0, dy], [dx, 0], [-dx, 0], [dx, -dy], [-dx, dy]];
    // The selected label may try a second, still-local row if the pack fills
    // all first choices. Never place a floating tag over another car.
    if (car.priority === 4) candidates.push([0, -dy - 10], [0, dy + 10], [-dx - 8, 0], [dx + 8, 0]);
    for (const [offsetX, offsetY] of candidates) {
      const box = { x: x + offsetX, y: y + offsetY, w: labelW, h: labelH };
      if (box.x - box.w < 3 || box.x + box.w > frameWidth - 3 || box.y - box.h < 3 || box.y + box.h > frameHeight - 3) continue;
      if (occupied.some(a => collides(a, box)) || shown.some(a => collides(a.rect, box))) continue;
      occupied.push(box);
      labels.set(car.id, { x: offsetX / unit, y: offsetY / unit });
      break;
    }
  }
  return { labels, dense };
}

/** Nearby road positions for the explicitly opened pack inspector. Progress
 * wraps at the line, while different pit and main routes stay separate. */
export function monitorPackNeighbors<T extends { driverId: string; progressSubunits: number; pitPhase: string; status: string }>(
  cars: readonly T[], selected: T, lap: number,
) {
  const inPits = (car: T) => car.pitPhase.startsWith("PIT_") && !["PIT_REQUESTED", "PIT_COMMITTED"].includes(car.pitPhase);
  const route = inPits(selected);
  return cars.flatMap(car => {
    if (car.driverId === selected.driverId) return [{ car, distance: 0 }];
    if (car.status !== "running" || inPits(car) !== route) return [];
    const distance = roadDistance(car.progressSubunits, selected.progressSubunits, lap);
    return distance <= lap * .035 ? [{ car, distance }] : [];
  }).sort((a, b) => a.distance - b.distance).slice(0, 8).map(({ car }) => car);
}
