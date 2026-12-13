"use client";
import Link from "next/link";
import { ArrowRight, Check, FlaskConical } from "lucide-react";
import { strategies } from "@/data/demo";
import type { Strategy } from "@/domain/race";
import { useRace } from "./race-provider";
import { Tyre } from "./ui";
import { useEngineRace } from "./engine-race-provider";
import { EngineStrategyLab } from "./engine-strategy-lab";
export function StrategyLab() {
  const { enabled } = useEngineRace();
  return enabled ? <EngineStrategyLab /> : <DemoStrategyLab />;
}
function DemoStrategyLab() {
  const { state, dispatch } = useRace();
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">THINK A FEW LAPS AHEAD</div>
          <h1>
            Strategy Lab<span className="heading-dot">.</span>
          </h1>
          <p>One race. Three ways to approach it.</p>
        </div>
        <span className="outlined-badge">
          <FlaskConical size={15} /> DEMO PRESETS
        </span>
      </div>
      <div className="lab-banner">
        <div>
          <span className="eyebrow">BELLARA GRAND PRIX / REN KAI</span>
          <h2>When would you make the switch?</h2>
          <p>
            Compare three authored pit-stop plans. Your selected plan triggers
            an illustrated stop when that lap arrives in playback.
          </p>
        </div>
        <span className="lab-lap">
          53<span>LAPS</span>
        </span>
      </div>
      <div className="strategy-cards">
        {(
          Object.entries(strategies) as [Strategy, typeof strategies.balanced][]
        ).map(([id, plan], i) => (
          <article
            key={id}
            className={`panel plan-card ${state.strategy === id ? "active-plan" : ""}`}
          >
            <div className="plan-top">
              <span>PLAN 0{i + 1}</span>
              {state.strategy === id && (
                <span>
                  <Check size={13} /> SELECTED
                </span>
              )}
            </div>
            <h2>{plan.name}</h2>
            <p>{plan.description}</p>
            <div className="plan-lap">
              <span>BOX ON LAP</span>
              <strong>{plan.pit}</strong>
            </div>
            <div className="compound-flow">
              <Tyre compound="medium" />
              <span>{plan.pit} laps</span>
              <ArrowRight size={16} />
              <Tyre compound="hard" />
              <span>{53 - plan.pit} laps</span>
            </div>
            <div className="mini-stint">
              <span style={{ width: `${(plan.pit / 53) * 100}%` }} />
              <span />
            </div>
            <div className="tradeoff">
              <span>THE TRADEOFF</span>
              <p>{plan.tradeoff}</p>
            </div>
            <button
              className={
                state.strategy === id ? "secondary-button" : "primary-button"
              }
              onClick={() => dispatch({ type: "strategy", strategy: id })}
            >
              {state.strategy === id ? (
                <>
                  <Check size={16} /> Plan selected
                </>
              ) : (
                <>
                  Choose this plan <ArrowRight size={16} />
                </>
              )}
            </button>
          </article>
        ))}
      </div>
      <div className="lab-disclaimer">
        <p>
          <strong>Strategy intuition, with transparent limits.</strong>
          <br />
          These are illustrative plans, not calculated recommendations. No
          finish-time estimates, win probabilities, or performance forecasts are
          produced.
        </p>
        <Link href="/race-control/historical" className="primary-button">
          Return to Historical Race Control <ArrowRight size={16} />
        </Link>
      </div>
      <section className="panel assumptions-panel">
        <h2>What a future model will need to consider</h2>
        <div>
          <p>
            <strong>Tyre behaviour</strong>
            <span>How compound, age, and conditions affect lap time.</span>
          </p>
          <p>
            <strong>Time in the pit lane</strong>
            <span>Travel time, the stationary stop, and the rejoin.</span>
          </p>
          <p>
            <strong>The race around you</strong>
            <span>Traffic, track position, and other drivers’ strategies.</span>
          </p>
        </div>
        <span className="tiny">
          ROADMAP ONLY · NOT IMPLEMENTED IN THIS PROTOTYPE
        </span>
      </section>
    </>
  );
}
