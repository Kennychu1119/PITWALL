import { useLayoutEffect, useRef } from "react";
import type { PaceView } from "../experiments/pace/pace-protocol";
import { f12026Brazil } from "@/data/rosters/f1-2026-brazil";
import s from "./command-center.module.css";

export const identities = new Map<
  string,
  (typeof f12026Brazil.drivers)[number] & { color?: string }
>(
  f12026Brazil.drivers.map((d) => [
    d.driverId,
    {
      ...d,
      color: f12026Brazil.teams.find((t) => t.teamId === d.teamId)?.color,
    },
  ]),
);
export type DisplayMode = "Cars" | "Timing" | "Minimal";
type Hit = { id: string; x: number; y: number; width: number; height: number };
type Marker = {
  id: string;
  x: number;
  y: number;
  heading: number;
  color: string;
  name: string;
  owned: boolean;
  focus: boolean;
  hover: boolean;
};
type Projection = {
  cx: number;
  cy: number;
  scale: number;
  angle: number;
  width: number;
  height: number;
};
const rectOverlap = (a: Hit, b: Hit) =>
  Math.abs(a.x - b.x) * 2 < a.width + b.width &&
  Math.abs(a.y - b.y) * 2 < a.height + b.height;
const bodyPath =
  "M-7.4 -2.9H-5V-2L0 -2.9L4.5 -1.2L8.2 -.65V.65L4.5 1.2L0 2.9L-5 2H-7.4Z";
let body: Path2D | undefined;
function drawCar(
  c: CanvasRenderingContext2D,
  m: Marker,
  size: number,
  mode: DisplayMode,
) {
  c.save();
  c.translate(m.x, m.y);
  c.rotate(m.heading);
  c.scale(size / 17, size / 17);
  if (mode === "Cars") {
    c.fillStyle = "#0a0c0a";
    c.strokeStyle = "#d0d8ce";
    c.lineWidth = 0.55;
    for (const x of [-6, 4])
      for (const y of [-4.25, 2]) {
        c.fillRect(x, y, 3, 2.25);
        c.strokeRect(x, y, 3, 2.25);
      }
    c.fillStyle = m.color;
    c.lineWidth = 0.85;
    body ??= new Path2D(bodyPath);
    c.fill(body);
    c.stroke(body);
    c.fillRect(-8, -3.8, 1.7, 7.6);
    c.fillRect(6.7, -4.1, 1.8, 8.2);
    c.fillStyle = "#132019";
    c.beginPath();
    c.ellipse(-0.6, 0, 1.65, 1.2, 0, 0, Math.PI * 2);
    c.fill();
  } else {
    c.fillStyle = m.color;
    c.strokeStyle = "#eef1df";
    c.lineWidth = 0.8;
    c.beginPath();
    c.arc(0, 0, mode === "Timing" ? 3.1 : 2.4, 0, Math.PI * 2);
    c.fill();
    c.stroke();
  }
  if (m.owned || m.focus || m.hover) {
    c.strokeStyle = m.focus ? "#d1ff54" : m.owned ? "#f5f5e4" : "#fff";
    c.lineWidth = 1.15;
    c.strokeRect(-9.8, -5.8, 19.6, 11.6);
  }
  c.restore();
}
function badge(
  c: CanvasRenderingContext2D,
  m: Marker,
  marks: Hit[],
  labels: Hit[],
  width: number,
  height: number,
  required: boolean,
) {
  const w = 38,
    h = 17;
  let best: Hit | undefined;
  for (const radius of [22, 40, 60, 84, 110, 145, 180]) {
    for (const dir of [
      -0.8,
      -2.35,
      0.8,
      2.35,
      0,
      Math.PI,
      -Math.PI / 2,
      Math.PI / 2,
    ]) {
      const p = {
        id: m.id,
        x: Math.min(
          width - w / 2 - 2,
          Math.max(w / 2 + 2, m.x + Math.cos(dir) * radius),
        ),
        y: Math.min(
          height - h / 2 - 2,
          Math.max(h / 2 + 2, m.y + Math.sin(dir) * radius),
        ),
        width: w + 4,
        height: h + 4,
      };
      if (
        labels.some((l) => rectOverlap(p, l)) ||
        marks.some((l) => rectOverlap(p, l))
      )
        continue;
      best = p;
      break;
    }
    if (best || (!required && radius >= 40)) break;
  }
  if (!best) return;
  const { x, y } = best;
  labels.push(best);
  c.strokeStyle = m.focus ? "#c7f649" : m.owned ? "#f2f2e7" : "#76847c";
  c.lineWidth = 1;
  c.beginPath();
  c.moveTo(m.x, m.y);
  c.lineTo(x, y);
  c.stroke();
  c.fillStyle = m.focus ? "#c6f447" : "#111913";
  c.fillRect(x - w / 2, y - h / 2, w, h);
  c.strokeRect(x - w / 2, y - h / 2, w, h);
  c.fillStyle = m.color;
  c.fillRect(x - w / 2 + 1, y - h / 2 + 1, 3, h - 2);
  c.font = "bold 11px Consolas, monospace";
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillStyle = m.focus ? "#101511" : "#f4f5ed";
  c.fillText(m.name, x + 1.5, y + 0.5);
}

export function VehicleLayer({
  cars,
  projection,
  teamId,
  focused,
  hover,
  battle,
  mode,
  size,
  hitRegionsRef,
}: {
  cars: NonNullable<PaceView["cars"]>;
  projection: Projection;
  teamId: string;
  focused: string;
  hover: string | null;
  battle?: readonly string[];
  mode: DisplayMode;
  size: number;
  hitRegionsRef: React.RefObject<Hit[]>;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const el = canvas.current,
      ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const { width, height, cx, cy, scale, angle } = projection,
      dpr = window.devicePixelRatio || 1;
    if (width < 1 || height < 1) return;
    if (
      el.width !== Math.round(width * dpr) ||
      el.height !== Math.round(height * dpr)
    ) {
      el.width = Math.round(width * dpr);
      el.height = Math.round(height * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const rad = (angle * Math.PI) / 180,
      c = Math.cos(rad),
      s = Math.sin(rad);
    const markers: Marker[] = cars
      .map((car) => {
        const x = car.x / 1000,
          y = -car.y / 1000,
          driver = identities.get(car.id);
        return {
          id: car.id,
          x: width / 2 + (x * c - y * s - cx) * scale,
          y: height / 2 + (x * s + y * c - cy) * scale,
          heading: rad - (car.headingRad ?? 0),
          owned: driver?.teamId === teamId,
          focus: car.id === focused,
          hover: car.id === hover || !!battle?.includes(car.id),
          color: driver?.color ?? "#c7ccc7",
          name: driver?.abbreviation ?? car.id,
        };
      })
      .filter((m) => m.x >= 0 && m.x <= width && m.y >= 0 && m.y <= height);
    const priority = (m: Marker) =>
      Number(m.owned) * 4 + Number(m.focus) * 2 + Number(m.hover);
    markers.sort((a, b) => priority(a) - priority(b));
    const marks = markers.map((m) => ({
      id: m.id,
      x: m.x,
      y: m.y,
      width: size,
      height: size * 0.68,
    }));
    markers.forEach((m) => drawCar(ctx, m, size, mode));
    const labels: Hit[] = [];
    for (const m of markers.reverse()) {
      const required = m.owned || m.focus || m.hover;
      if (required || mode === "Timing")
        badge(ctx, m, marks, labels, width, height, required);
    }
    hitRegionsRef.current = [...marks, ...labels];
  }, [cars, projection, teamId, focused, hover, battle, mode, size, hitRegionsRef]);
  return (
    <canvas
      className={s.vehicles}
      ref={canvas}
      aria-hidden="true"
      data-marker-length={size}
    />
  );
}
