import { memo } from "react";
import { f12026Brazil } from "@/data/rosters/f1-2026-brazil";
import {
  pitRoadWidth,
  type PitFacilityGeometry,
} from "./pit-facility-geometry";
import type { PaceView } from "../experiments/pace/pace-protocol";
import { identities } from "./vehicle-layer";

const codes: Record<string, string> = {
  cadillac: "CAD",
  alpine: "ALP",
  audi: "AUD",
  haas: "HAA",
  aston_martin: "AMR",
  rb: "VCARB",
  williams: "WIL",
  ferrari: "FER",
  red_bull: "RBR",
  mercedes: "MER",
  mclaren: "MCL",
};
export const garageTeams = new Map(
  f12026Brazil.teams.map((t) => [
    t.teamId as string,
    { ...t, code: codes[t.teamId.slice(8)] },
  ]),
);
type PitCar = NonNullable<PaceView["pit"]>[number];

export function pitStatus(car?: PitCar) {
  if (!car) return "No pit data";
  if (car.phase === "service")
    return `Tyre service · ${(car.serviceRemaining / 10).toFixed(1)} s`;
  if (car.heldAtExit) return "Holding at exit";
  if (car.phase === "track" && car.history.at(-1)?.rejoinedTick != null)
    return `Rejoined · ${car.compound}`;
  return {
    track: "On track",
    requested: "Stop requested",
    entry: "Pit entry",
    lane: "Fast lane",
    queue: "Queued for box",
    release: "Leaving box",
    exit: "Pit exit",
    merge: "Rejoining track",
  }[car.phase];
}

export const PitFacility = memo(function PitFacility({
  model,
  scale,
  angle,
  detail,
  roadClip,
}: {
  model: PitFacilityGeometry;
  scale: number;
  angle: number;
  detail: boolean;
  roadClip: string;
}) {
  const road = pitRoadWidth(scale, detail);
  const roofOffset = Math.max(0, road / 2 - 10);
  return (
    <g aria-label="Synthetic pit facility">
      <g clipPath={roadClip}>
        {model.roads.map((d, i) => (
          <g
            key={i}
            data-pit-road={["entry", "fast", "exit"][i]}
            fill="none"
            strokeLinejoin="round"
          >
            <path d={d} stroke="#101b20" strokeWidth={road + 3 / scale} />
            <path d={d} stroke="#abc8bf" strokeWidth={road + 1.4 / scale} />
            <path
              d={d}
              stroke={i === 1 ? "#316762" : "#3c5555"}
              strokeWidth={road}
            />
          </g>
        ))}
      </g>
      {model.bays.map((b) => {
        const team = garageTeams.get(b.team)!;
        const [x, y] = b.point;
        const tx = Math.cos(b.heading),
          ty = Math.sin(b.heading);
        const transform = `matrix(${tx} ${ty} ${b.nx} ${b.ny} ${x} ${y})`;
        const rotation =
          (((((b.heading * 180) / Math.PI + angle + 270) % 180) + 180) % 180) -
          90;
        return (
          <g key={b.team} data-team-garage={b.team}>
            <title>
              {b.number} · {team.name}
            </title>
            {detail && (
              <path
                d={b.approach}
                fill="none"
                stroke="#536b69"
                strokeWidth="4"
              />
            )}
            <g transform={transform}>
              <rect
                x="-14.5"
                y={1.7 + roofOffset}
                width="29"
                height="34"
                fill="#2c3b39"
              />
              <path
                d="M-3 -2h-3v4h3m6-4h3v4H3M6 0h2"
                fill="none"
                stroke="#e5d27d"
                strokeWidth="0.8"
              />
              <g transform={`translate(0 ${roofOffset})`}>
                <path d="M-13 4h26v4h-26z" fill="#47514c" />
                <path
                  d="M-12 7l2-2m19 2 2-2"
                  stroke="#ded59c"
                  strokeWidth=".9"
                />
                <rect
                  x="-13.5"
                  y="9"
                  width="27"
                  height="24"
                  rx="1"
                  fill="#172224"
                  stroke={team.color}
                  strokeWidth="1.6"
                />
                <path d="M-12 11h24" stroke={team.color} strokeWidth="3" />
                <path
                  d="M-11 29h22m-22 2h22"
                  stroke="#657372"
                  strokeWidth=".8"
                />
              </g>
            </g>
            {scale >= 0.4 && (
              <text
                transform={`translate(${x + (21 + roofOffset) * b.nx} ${y + (21 + roofOffset) * b.ny}) rotate(${rotation - angle})`}
                textAnchor="middle"
                dominantBaseline="central"
                fontFamily="monospace"
                fontWeight="bold"
                fontSize={Math.min(9, 12 / scale)}
                fill="#f3f2df"
              >
                {scale >= 0.78 ? team.code : String(b.number).padStart(2, "0")}
              </text>
            )}
          </g>
        );
      })}
      {model.arrows.map(({ point, heading }, i) => (
        <path
          key={i}
          transform={`translate(${point.join(" ")}) rotate(${(heading * 180) / Math.PI})`}
          d="M-4 -2.2L0 0l-4 2.2m5-4.4L5 0 1 2.2"
          stroke="#daf2d9"
          fill="none"
          strokeWidth="1.25"
        />
      ))}
      {detail &&
        model.gates.map(({ point }, i) => (
          <text
            key={i}
            transform={`translate(${point.join(" ")}) rotate(${-angle}) scale(${1 / scale})`}
            y="-10"
            textAnchor="middle"
            fill="#c5ede1"
            stroke="#0f1918"
            strokeWidth="3"
            paintOrder="stroke"
            fontFamily="monospace"
            fontSize="10"
          >
            {i ? "PIT OUT" : "PIT IN"}
          </text>
        ))}
    </g>
  );
});

export function ServiceMarkers({
  poses,
  cars,
  scale,
  angle,
}: {
  poses: PaceView["cars"];
  cars: readonly PitCar[];
  scale: number;
  angle: number;
}) {
  return (
    <g aria-label="Synthetic pit lane">
      {cars
        .filter((c) => c.phase === "service" || c.phase === "queue")
        .map((c) => {
          const car = poses?.find((p) => p.id === c.id);
          if (!car) return null;
          return (
            <g
              key={c.id}
              transform={`translate(${car.x / 1000} ${-car.y / 1000}) rotate(${-angle}) scale(${1 / scale})`}
            >
              <circle r="10" fill="none" stroke="#f8d06e" strokeWidth="1.5" />
              <text
                y="-16"
                textAnchor="middle"
                fontFamily="monospace"
                fontSize="11"
                fontWeight="bold"
                stroke="#101812"
                strokeWidth="3"
                paintOrder="stroke"
                fill="#ffdf7d"
              >
                {identities.get(c.id)?.abbreviation} ·{" "}
                {c.phase === "queue"
                  ? "QUEUE"
                  : `${(c.serviceRemaining / 10).toFixed(1)}s`}
              </text>
            </g>
          );
        })}
    </g>
  );
}
