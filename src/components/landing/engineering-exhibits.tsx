"use client";

import { useState, type CSSProperties } from "react";

// Source-pixel coordinates on the two registered 1536 × 1024 plates.
const plate = { width: 1536, height: 1024 };
const frame = { width: 864, height: 486 };
const parts = [
  {
    name: "Front tyre",
    left: 600,
    top: 428,
    x: 66,
    y: 65,
    title: "Contact patch",
    copy: "The slick is the last link between the chassis and the road. Temperature and wear change the grip available to the driver.",
  },
  {
    name: "Nose",
    left: 5,
    top: 525,
    x: 27,
    y: 76,
    title: "Nose assembly",
    copy: "Follow the nose down to the front wing. The surface drawing picks out each change in contour.",
  },
  {
    name: "Rear wing",
    left: 672,
    top: 0,
    x: 81,
    y: 10,
    title: "Rear wing",
    copy: "The broad rear plane sits above the bodywork. Its edges are easier to read in the registered engineering drawing.",
  },
];

export function MachineBench() {
  const [index, setIndex] = useState(0),
    [drawing, setDrawing] = useState(false),
    [inspectLines, setInspectLines] = useState(false);
  const part = parts[index];
  return (
    <section
      id="materials"
      className="bench materials"
      data-scene="Inspection"
      aria-labelledby="bench-title"
    >
      <div className="bench-intro">
        <div className="ls-kicker">
          <i /> Chassis inspection
        </div>
        <h2 id="bench-title">
          <span className="bench-mask">
            <span className="bench-ink">Inside</span>
          </span>{" "}
          <span className="bench-mask bench-phrase">
            <em className="bench-ink">the machine.</em>
          </span>
        </h2>
      </div>
      <div className="bench-layout">
        <div className="bench-figure">
          <div className="bench-car">
            <picture>
              <source
                media="(max-width:700px)"
                srcSet="/landing/chassis-768.webp"
              />
              <img
                loading="lazy"
                width="1536"
                height="1024"
                src="/landing/chassis-1536.webp"
                alt="Three selectable inspection points on the concept chassis"
              />
            </picture>
            {parts.map((item, i) => (
              <button
                key={item.name}
                className="part-pin"
                style={{ left: item.x + "%", top: item.y + "%" }}
                aria-pressed={index === i}
                aria-label={"Inspect " + item.name.toLowerCase()}
                onClick={() => setIndex(i)}
              >
                <span aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
              </button>
            ))}
          </div>
          <div
            className="bench-legend"
            role="group"
            aria-label="Chassis components"
          >
            {parts.map((item, i) => (
              <button
                key={item.name}
                aria-pressed={index === i}
                onClick={() => setIndex(i)}
              >
                {item.name}
              </button>
            ))}
          </div>
        </div>
        <figure
          className="detail-window"
          data-drawing={drawing}
          style={
            {
              "--plate-width": (100 * plate.width) / frame.width + "%",
              "--pan-x": (-100 * part.left) / plate.width + "%",
              "--pan-y": (-100 * part.top) / plate.height + "%",
              "--detail-x":
                (part.x * plate.width - 100 * part.left) / frame.width + "%",
              "--detail-y":
                (part.y * plate.height - 100 * part.top) / frame.height + "%",
            } as CSSProperties
          }
        >
          <div className="part-crop" aria-hidden="true">
            <picture>
              <img
                width={plate.width}
                height={plate.height}
                loading="lazy"
                decoding="async"
                src="/landing/inspection-carbon-hd.webp"
                alt=""
              />
            </picture>
            {inspectLines && (
              <picture className="part-lines">
                <img
                  width={plate.width}
                  height={plate.height}
                  loading="lazy"
                  decoding="async"
                  src="/landing/inspection-1536.webp"
                  alt=""
                />
              </picture>
            )}
            <span className="part-reticle" />
          </div>
          <figcaption>
            <small>Concept study / {String(index + 1).padStart(2, "0")}</small>
            <h3>{part.title}</h3>
            <p>{part.copy}</p>
            <button
              onPointerEnter={() => setInspectLines(true)}
              onFocus={() => setInspectLines(true)}
              onClick={() => {
                setInspectLines(true);
                setDrawing(!drawing);
              }}
              aria-pressed={drawing}
            >
              {drawing ? "Show carbon surface" : "Show construction lines"}{" "}
              <span aria-hidden="true">↗</span>
            </button>
          </figcaption>
        </figure>
      </div>
    </section>
  );
}

const compounds = [
  { name: "Soft", code: "C3", lo: 83, hi: 103, peak: 1.015 },
  { name: "Medium", code: "C2", lo: 85, hi: 105, peak: 1.005 },
  { name: "Hard", code: "C1", lo: 87, hi: 106, peak: 0.995 },
];
const wears = [
  ["PUSH", 6.71],
  ["BALANCED", 6.21],
  ["MANAGE", 5.89],
] as const;

const energyRuns = {
  BOOST: {
    deployed: 5.474649,
    recovered: 6.974648,
    desc: "BOOST was effective for 50 ticks. Total deployment matched AUTO in this run.",
  },
  RECHARGE: {
    deployed: 0.052498,
    recovered: 1.552497,
    desc: "RECHARGE stayed effective after the command. Deployment fell to 0.052 MJ over the race.",
  },
};
function EnergyFlow({
  mode,
  finish,
}: {
  mode: keyof typeof energyRuns;
  finish: boolean;
}) {
  const reversed = mode === "RECHARGE";
  return (
    <svg
      viewBox="0 0 360 220"
      className="flow-diagram"
      role="img"
      aria-label={
        reversed
          ? "Recovery request from wheels to battery"
          : "Deployment request from battery to wheels"
      }
    >
      <g fill="none" stroke="#64705e" strokeWidth="2">
        <rect x="27" y="62" width="91" height="89" rx="5" />
        <path d="M55 62v-7h33v7M118 95h57l35-25h43M118 118h56l37 25h42" />
        <path d="M277 50v111M261 101h33" strokeWidth="4" />
        <rect x="254" y="39" width="47" height="41" rx="12" />
        <rect x="254" y="133" width="47" height="41" rx="12" />
      </g>
      {[0, 1, 2, 3, 4].map((i) => (
        <rect
          key={i}
          x={35 + i * 15}
          y={finish ? 73 : 98.125}
          width="10"
          height={finish ? 67 : 41.875}
          fill="#c6f447"
        />
      ))}
      <g
        key={mode}
        className={reversed ? "flow-pulse return" : "flow-pulse"}
        fill="none"
        stroke="#e4ff8c"
        strokeWidth="4"
        strokeDasharray="8 16"
      >
        <path d="M118 95h57l35-25h43" />
        <path d="M118 118h56l37 25h42" />
      </g>
      <text x="28" y="195">
        {finish ? "FINISH / 4.00 MJ" : "START / 2.50 MJ"}
      </text>
      <text x="235" y="195">
        REAR AXLE
      </text>
    </svg>
  );
}

function markWheelLoaded(image: HTMLImageElement | null) {
  if (image?.complete && image.naturalWidth && image.parentElement) {
    image.parentElement.dataset.loaded = "true";
  }
}

export function LoadExhibit() {
  const [finish, setFinish] = useState(true);
  const [energy, setEnergy] = useState(false),
    [compound, setCompound] = useState(0),
    [mode, setMode] = useState<keyof typeof energyRuns>("BOOST");
  const tyre = compounds[compound],
    run = energyRuns[mode];
  return (
    <section
      id="loads"
      data-scene="Tyres & energy"
      aria-labelledby="load-title"
      className="load-exhibit"
    >
      <div className="load-heading">
        <div>
          <div className="ls-kicker">
            <i /> Suzuka / race engineering
          </div>
          <h2 id="load-title">
            Under <em>load.</em>
          </h2>
        </div>
        <div
          className="ex-switch"
          role="group"
          aria-label="Choose engineering exhibit"
        >
          <button aria-pressed={!energy} onClick={() => setEnergy(false)}>
            Tyres
          </button>
          <button aria-pressed={energy} onClick={() => setEnergy(true)}>
            Energy
          </button>
        </div>
      </div>
      <div className="load-grid">
        <figure className="load-visual" data-energy={energy}>
          <div className="ex-frame">
            {energy ? (
              <EnergyFlow mode={mode} finish={finish} />
            ) : (
              <picture key={tyre.code} className="wheel-turn">
                <img
                  className="ex-wheel"
                  ref={markWheelLoaded}
                  onLoad={(event) => markWheelLoaded(event.currentTarget)}
                  width={720}
                  height={720}
                  loading="lazy"
                  decoding="async"
                  alt={tyre.code + " concept tyre section"}
                  src={"/landing/wheel-" + tyre.code.toLowerCase() + ".webp"}
                />
              </picture>
            )}
          </div>
          <figcaption>
            {energy
              ? "Requested flow direction · illustrated"
              : "Compound cross-section · illustrated"}
          </figcaption>
        </figure>
        <div className="load-details">
          {energy ? (
            <>
              <div className="ls-kicker">Requested energy mode</div>
              <div className="ex-buttons">
                {(["BOOST", "RECHARGE"] as const).map((m) => (
                  <button
                    key={m}
                    aria-pressed={m === mode}
                    onClick={() => setMode(m)}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <div className="load-result" aria-live="polite">
                <strong>
                  {run.deployed.toFixed(3)} <small>MJ</small>
                </strong>
                <span>Actually deployed · 8 laps</span>
                <p>{run.desc}</p>
              </div>
              <div className="ex-meter">
                <span>Energy recovered</span>
                <b>{run.recovered.toFixed(3)} MJ</b>
              </div>
              <div className="charge-track">
                <i style={{ width: (100 * run.recovered) / 7 + "%" }} />
              </div>
              <div className="ex-meter">
                <span>Inspect battery</span>
                <div className="battery-marks">
                  <button
                    aria-pressed={!finish}
                    onClick={() => setFinish(false)}
                  >
                    Start
                  </button>
                  <button aria-pressed={finish} onClick={() => setFinish(true)}>
                    Finish
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <div className="ls-kicker">Compound selection</div>
              <div className="ex-buttons">
                {compounds.map((t, i) => (
                  <button
                    key={t.code}
                    aria-pressed={i === compound}
                    onClick={() => setCompound(i)}
                  >
                    {t.name}
                  </button>
                ))}
              </div>
              <div className="load-result" aria-live="polite">
                <strong>
                  {tyre.lo}–{tyre.hi}
                  <small> °C</small>
                </strong>
                <span>
                  {tyre.code} model operating window · peak grip ×
                  {tyre.peak.toFixed(3)}
                </span>
              </div>
              <div className="thermal-scale" aria-hidden="true">
                <i
                  style={{
                    left: (tyre.lo - 75) * 2.5 + "%",
                    width: (tyre.hi - tyre.lo) * 2.5 + "%",
                  }}
                />
              </div>
              <div className="wear-chart">
                <h3>Final soft-set wear</h3>
                {wears.map(([name, value]) => (
                  <div key={name}>
                    <span>{name}</span>
                    <i>
                      <b style={{ width: (value / 8) * 100 + "%" }} />
                    </i>
                    <strong>{value.toFixed(2)}%</strong>
                  </div>
                ))}
              </div>
            </>
          )}
          <p className="source-line">Charles Leclerc · Suzuka · Seed 2718</p>
        </div>
      </div>
    </section>
  );
}
