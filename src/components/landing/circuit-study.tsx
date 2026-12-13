"use client";
import { useState, type PointerEvent } from "react";
import circuits from "./circuits.json";

const route = (p: number[][]) =>
  "M" + p.map(([x, y]) => x + " " + y).join("L") + "Z";
const routes = circuits.map((c) => route(c.points));
export function CircuitStudy() {
  const [selected, select] = useState(0),
    [station, seek] = useState(0);
  const circuit = circuits[selected],
    n = circuit.points.length,
    point = circuit.points[station % n];
  function inspect(e: PointerEvent<SVGSVGElement>) {
    if (e.pointerType === "touch" && e.type === "pointermove") return;
    const m = e.currentTarget.getScreenCTM();
    if (!m) return;
    const xy = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    let closest = 0,
      dist = Infinity;
    circuit.points.forEach(([x, y], i) => {
      const d = (x - xy.x) ** 2 + (y - xy.y) ** 2;
      if (d < dist) {
        dist = d;
        closest = i;
      }
    });
    if (dist < 46 ** 2) seek(closest);
  }
  return (
    <section
      className="atlas chapter"
      id="circuits"
      data-scene="Circuit atlas"
      aria-labelledby="atlas-title"
    >
      <div className="ls-kicker">
        <i /> Circuit atlas
      </div>
      <div className="atlas-layout">
        <div>
          <h2 id="atlas-title">
            Read the
            <br />
            <em>circuit.</em>
          </h2>
          <div
            className="track-list"
            role="group"
            aria-label="Select a circuit"
          >
            {circuits.map((c, i) => (
              <button
                key={c.name}
                aria-pressed={i === selected}
                onClick={() => {
                  select(i);
                  seek(0);
                }}
              >
                <span>{c.name}</span>
                <span aria-hidden="true">{i === selected ? "↗" : "＋"}</span>
              </button>
            ))}
          </div>
        </div>
        <figure className="atlas-map">
          <div className="atlas-location">
            <span>Physical road / plan view</span>
            <strong key={circuit.name}>{circuit.country}</strong>
          </div>
          <svg
            viewBox="0 0 500 280"
            onPointerMove={inspect}
            onPointerDown={inspect}
            data-cursor="TRACE"
            role="img"
            aria-label={circuit.name + " route and inspection station"}
          >
            <defs>
              <pattern
                id="mapgrid"
                width="20"
                height="20"
                patternUnits="userSpaceOnUse"
              >
                <path
                  d="M0 3V0H3"
                  fill="none"
                  stroke="#627058"
                  strokeWidth=".9"
                />
              </pattern>
            </defs>
            <rect width="500" height="280" fill="url(#mapgrid)" />
            <path
              id="atlas-line"
              d={routes[selected]}
              style={{ d: 'path("' + routes[selected] + '")' }}
              pathLength="100"
              fill="none"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinejoin="round"
            />
            <use
              href="#atlas-line"
              className="atlas-trace"
              strokeDasharray={(station / n) * 100 + " 101"}
            />
            <g
              className="atlas-probe"
              key={circuit.name}
              transform={"translate(" + point[0] + " " + point[1] + ")"}
            >
              <circle r="10" fill="#162210" stroke="#c6f447" />
              <circle r="3.5" fill="#c6f447" />
            </g>
          </svg>
          <label className="lap-dial">
            <span>Inspect lap distance</span>
            <output>{((station / n) * circuit.km).toFixed(2)} km</output>
            <input
              aria-label="Inspect lap distance"
              type="range"
              min={0}
              max={n}
              value={station}
              onChange={(e) => seek(+e.target.value)}
            />
          </label>
          <figcaption>
            <span>
              <b>{circuit.km.toFixed(2)}</b> km / lap
            </span>
            <span>
              <b>{circuit.laps}</b> GP laps
            </span>
            <span>
              <b>{(circuit.roadWidthDm[station % n] / 10).toFixed(1)}</b> m road
              width*
            </span>
          </figcaption>
          <small>
            * Width sampled from the model. Geometry · TUM /{" "}
            <a href="https://www.openstreetmap.org/copyright">
              © OpenStreetMap contributors
            </a>
          </small>
        </figure>
      </div>
    </section>
  );
}
