"use client";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import traces from "./strategy-traces.json";

const branches = [
  {
    label: "Box this lap",
    series: traces.reference,
    finish: "26:08.731",
    loss: "34.026",
    entry: 5943,
    rejoin: 6427,
  },
  {
    label: "Stay out",
    series: traces.late,
    finish: "26:08.487",
    loss: "37.736",
    entry: 7810,
    rejoin: 8331,
  },
];
const end = 15827,
  x = (tick: number) => 36 + (tick / end) * 524,
  y = (pos: number) => 12 + (pos - 1) * 5.7;
const lines = branches.map((b) =>
  b.series
    .map(
      (row, i) =>
        (i ? "H" : "M") +
        x(Number(row[0])).toFixed(2) +
        (i ? "V" : " ") +
        y(Number(row[1])).toFixed(2),
    )
    .join(""),
);
export function StrategyExhibit() {
  const [branch, choose] = useState(0);
  const [transport, change] = useState({ sample: 24, playing: false });
  const section = useRef<HTMLElement>(null);
  const { sample, playing } = transport;
  const selected = branches[branch],
    row = selected.series[sample],
    last = selected.series.length - 1;
  const seek = (value: number) => change({ sample: value, playing: false });
  useEffect(() => {
    const scene = section.current!;
    const advance = () =>
      change((t) => {
        if (!t.playing) return t;
        const next = Math.min(last, t.sample + 1);
        return { sample: next, playing: next < last };
      });
    const pause = () =>
      change((t) => (t.playing ? { ...t, playing: false } : t));
    scene.addEventListener("trace-step", advance);
    scene.addEventListener("trace-pause", pause);
    return () => {
      scene.removeEventListener("trace-step", advance);
      scene.removeEventListener("trace-pause", pause);
    };
  }, [last]);
  function inspect(event: PointerEvent<SVGSVGElement>) {
    if (
      event.type === "pointermove" &&
      event.pointerType !== "mouse" &&
      !event.buttons
    )
      return;
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return;
    const coord = new DOMPoint(event.clientX, event.clientY).matrixTransform(
      matrix.inverse(),
    );
    const time = ((coord.x - 36) / 524) * end;
    const nearest = selected.series.reduce(
      (best, r, i) =>
        Math.abs(Number(r[0]) - time) <
        Math.abs(Number(selected.series[best][0]) - time)
          ? i
          : best,
      0,
    );
    seek(nearest);
  }
  return (
    <section
      ref={section}
      data-playing={playing}
      className="strategy chapter race-archive"
      id="strategy"
      data-scene="Strategy"
      aria-labelledby="strategy-title"
    >
      <div className="ls-kicker">
        <i /> Strategy replay / Suzuka
      </div>
      <div className="archive-heading">
        <h2 id="strategy-title">
          Make <em>the call.</em>
        </h2>
        <p>
          Leclerc is on mediums. Box for softs now, or give him one more lap?
        </p>
      </div>
      <div className="archive-console">
        <div className="archive-plot">
          <div className="plot-head">
            <span>Position throughout the race</span>
            <span>LEC / 8 laps</span>
          </div>
          <svg
            viewBox="0 0 580 150"
            data-cursor="SCRUB"
            role="img"
            aria-label="Recorded position in both Suzuka pit strategies"
            onPointerDown={inspect}
            onPointerMove={inspect}
          >
            {[1, 8, 15, 22].map((p) => (
              <g key={p}>
                <text x="0" y={y(p) + 3}>
                  P{p}
                </text>
                <path
                  d={"M32 " + y(p) + "h533"}
                  stroke="#424b40"
                  strokeDasharray="2 5"
                />
              </g>
            ))}
            {branches.map((b, i) => (
              <rect
                key={b.entry}
                x={x(b.entry)}
                width={x(b.rejoin) - x(b.entry)}
                y="6"
                height="133"
                fill={i ? "#dcb98e" : "#c6f447"}
                opacity=".13"
              />
            ))}
            {[1 - branch, branch].map((i) => (
              <path
                key={i}
                d={lines[i]}
                fill="none"
                stroke={i ? "#f4ba8b" : "#c6f447"}
                strokeDasharray={i ? "4 3" : undefined}
                strokeWidth={i === branch ? 3 : 1.4}
              />
            ))}
            <path
              d={"M" + x(Number(row[0])) + " 4V141"}
              stroke="#e5e8db"
              strokeWidth="1"
            />
            <circle
              cx={x(Number(row[0]))}
              cy={y(Number(row[1]))}
              r="4.5"
              fill="white"
              stroke="#141c14"
            />
          </svg>
          <div className="plot-key">
            <span>━ Early stop</span>
            <span>┄ Later stop</span>
            <span>▧ Pit visit</span>
          </div>
          <div className="trace-control">
            <button
              aria-pressed={playing}
              onClick={() =>
                change((t) => ({
                  sample: t.sample === last ? 0 : t.sample,
                  playing: !t.playing,
                }))
              }
            >
              {playing ? "Pause trace" : "Play trace"}
            </button>
            <span>25-second samples · both runs</span>
          </div>
          <label className="lap-dial">
            <span>Inspect race time</span>
            <output>{(Number(row[0]) / 10).toFixed(1)} s</output>
            <input
              aria-label="Inspect race time"
              type="range"
              value={sample}
              min={0}
              max={last}
              onChange={(e) => seek(+e.target.value)}
            />
          </label>
          <div className="sample-readout">
            <div>
              <span>Position</span>
              <b>P{row[1]}</b>
            </div>
            <div>
              <span>{row[3]} wear</span>
              <b>{Number(row[2]).toFixed(2)}%</b>
            </div>
            <div>
              <span>At sample</span>
              <b>
                {row[4]
                  ? "Pit lane"
                  : sample === last
                    ? "Finished"
                    : "On track"}
              </b>
            </div>
          </div>
        </div>
        <div className="call-result">
          <div
            className="call-options"
            role="group"
            aria-label="Choose pit strategy"
          >
            {branches.map((b, i) => (
              <button
                key={b.entry}
                aria-pressed={i === branch}
                onClick={() => choose(i)}
              >
                {b.label}
              </button>
            ))}
          </div>
          <div className="timing-slip" aria-live="polite">
            <span className="source-line">Race finish / P20</span>
            <strong key={branch}>{selected.finish}</strong>
            <dl>
              <div>
                <dt>Estimated pit loss</dt>
                <dd>{selected.loss} s</dd>
              </div>
              <div>
                <dt>Gap to earlier stop</dt>
                <dd>{branch ? "−0.244 s" : "Reference"}</dd>
              </div>
            </dl>
          </div>
          <p>
            Both calls finished P20. Drag the time control to see where the
            stops separated the two runs.
          </p>
        </div>
      </div>
    </section>
  );
}
