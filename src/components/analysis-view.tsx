"use client";
import Link from "next/link";
import { ArrowRight, Flag } from "lucide-react";
import { useRace } from "./race-provider";
import { strategies } from "@/data/demo";
import { visiblePitStops } from "@/simulation/demo-controller";
import { useEngineRace } from "./engine-race-provider";
import { EngineAnalysisView } from "./engine-analysis-view";
export function AnalysisView() {
  const { enabled } = useEngineRace();
  return enabled ? <EngineAnalysisView /> : <DemoAnalysisView />;
}
function DemoAnalysisView() {
  const { state } = useRace();
  const stops = visiblePitStops(state);
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">THERE’S ALWAYS ANOTHER SECOND TO FIND</div>
          <h1>
            Post-Race Analysis<span className="heading-dot">.</span>
          </h1>
          <p>Every call has a story.</p>
        </div>
        <span className="outlined-badge">EXAMPLE DEBRIEF</span>
      </div>
      <section className="debrief-hero">
        <div className="debrief-flag">
          <Flag size={55} strokeWidth={1} />
        </div>
        <div>
          <span className="eyebrow">BELLARA / FICTIONAL EXHIBITION</span>
          <h2>The decisions behind the drive.</h2>
          <p>
            This debrief reflects your current demo inputs. It is not a
            simulated race result.
          </p>
        </div>
      </section>
      <div className="debrief-stats">
        <article className="panel">
          <span>CURRENT PLAYBACK</span>
          <strong>
            {state.lap}
            <small> / 53 laps</small>
          </strong>
        </article>
        <article className="panel">
          <span>SELECTED PLAN</span>
          <strong className="text-stat">
            {strategies[state.strategy].name}
          </strong>
        </article>
        <article className="panel">
          <span>RECORDED PIT STOPS</span>
          <strong>
            {stops.length === 0 ? "—" : stops.map((lap) => `L${lap}`).join(" · ")}
            <small>
              {stops.length === 0 ? "No stop recorded" : `${stops.length} completed demo stop${stops.length === 1 ? "" : "s"}`}
            </small>
          </strong>
        </article>
      </div>
      <section className="panel debrief-story">
        <div>
          <span className="eyebrow">THE ENGINEER’S NOTEBOOK</span>
          <h2>
            What can you learn
            <br />
            from a single stop?
          </h2>
          <Link href="/strategy-lab" className="text-button">
            Explore another approach <ArrowRight size={15} />
          </Link>
        </div>
        <ol>
          <li>
            <span>01</span>
            <div>
              <h3>Track position has value.</h3>
              <p>
                A pit stop trades time now for a fresh set of tyres. The demo
                illustrates that immediate cost with a fixed 22-second addition
                to Ren Kai’s gap.
              </p>
            </div>
          </li>
          <li>
            <span>02</span>
            <div>
              <h3>Timing changes the tyre balance.</h3>
              <p>
                An earlier stop means more laps on the second set. The strategy
                timeline makes that tradeoff visible, without estimating
                performance.
              </p>
            </div>
          </li>
          <li>
            <span>03</span>
            <div>
              <h3>A good answer needs a model.</h3>
              <p>
                Actual strategy comparisons need validated lap-time, tyre and
                traffic models. Those belong to a later milestone.
              </p>
            </div>
          </li>
        </ol>
      </section>
      <div className="lab-disclaimer">
        <p>
          <strong>Your next race starts with a question.</strong>
          <br />
          What would happen if you waited four more laps?
        </p>
        <Link href="/race-control/historical" className="primary-button">
          Back to the pit wall <ArrowRight size={16} />
        </Link>
      </div>
    </>
  );
}
