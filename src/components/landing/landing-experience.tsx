"use client";
import Link from "next/link";
import { ArrowDown, ArrowUpRight, Crosshair } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { BrandColophon, BrandSignature } from "@/components/brand-credit";
import { FeedbackAction } from "@/components/pitwall-feedback";
import { CircuitStudy } from "./circuit-study";
import { useLandingMotion } from "./use-landing-motion";
import { MachineBench, LoadExhibit } from "./engineering-exhibits";
import { StrategyExhibit } from "./strategy-exhibit";
import { ChapterMenu } from "./chapter-menu";
import "./landing.css";
import "./motion.css";

function Mark() {
  return (
    <span className="wordmark">
      <span className="brand-mark" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      PITWALL
    </span>
  );
}
function RaceEntry({
  href,
  compact = false,
}: {
  href: string;
  compact?: boolean;
}) {
  return (
    <Link
      onNavigate={() =>
        document.getElementById("top")?.setAttribute("data-entering", "true")
      }
      prefetch={false}
      className={compact ? "ls-entry compact" : "ls-entry"}
      href={href}
    >
      Enter Race Control <ArrowUpRight size={17} aria-hidden="true" />
    </Link>
  );
}
const links = [
  ["machine", "The machine"],
  ["strategy", "Strategy"],
  ["circuits", "Circuits"],
];
export function LandingExperience({ raceControl }: { raceControl: string }) {
  const root = useRef<HTMLElement>(null);
  useLandingMotion(root);
  const [scan, setScan] = useState(false);
  useEffect(() => {
    const clear = () => root.current?.removeAttribute("data-entering");
    window.addEventListener("pageshow", clear);
    clear();
    return () => window.removeEventListener("pageshow", clear);
  }, []);
  return (
    <main ref={root} className="ls" id="top">
      <a href="#machine" className="skip-link">
        Skip to the machine
      </a>
      <header className="ls-header">
        <div className="header-brand">
          <a href="#top" aria-label="PITWALL home">
            <Mark />
          </a>
          <BrandSignature variant="landing" className="header-credit" />
        </div>
        <nav className="quick-chapters" aria-label="Experience chapters">
          {links.map(([id, label]) => (
            <a key={id} href={"#" + id}>
              {label}
            </a>
          ))}
        </nav>
        <div>
          <RaceEntry href={raceControl} compact />
          <ChapterMenu href={raceControl} />
        </div>
        <div className="chapter-progress" aria-hidden="true">
          <i />
        </div>
      </header>
      <div className="scene-cursor" aria-hidden="true" />
      <section
        className="machine-run"
        data-scene="The machine"
        id="machine"
        aria-labelledby="ls-title"
      >
        <div className="wind-tunnel">
          <div className="tunnel-lines" aria-hidden="true" />
          <div className="lead-copy">
            <div className="ls-kicker">
              <i /> Interactive race strategy
            </div>
            <h1 id="ls-title">
              <span>Behind</span>
              <em>the wall.</em>
            </h1>
            <p>
              Two drivers. One pit wall. Read the race, manage the tyres and
              choose the lap that changes everything.
            </p>
            <div className="hero-actions">
              <RaceEntry href={raceControl} />
              <a className="ls-explore" href="#materials">
                Explore <ArrowDown size={15} />
              </a>
            </div>
          </div>
          <div className="machine-stage">
            <div className="plate-tag">
              <span className="reg-cross" /> Concept chassis <b>/</b> Surface
              study
            </div>
            <div className="machine-plate" data-scan={scan}>
              {/* The renderer uploads this exact responsive image to keep both plates registered. */}
              <picture>
                <source
                  media="(max-width:700px)"
                  srcSet="/landing/chassis-768.webp"
                />
                <img
                  className="body-plate"
                  src="/landing/chassis-1536.webp"
                  srcSet="/landing/chassis-768.webp 768w, /landing/chassis-1536.webp 1536w"
                  sizes="(max-width: 700px) 100vw, 67vw"
                  width="1536"
                  height="1024"
                  fetchPriority="high"
                  alt="Original carbon-fibre open-wheel concept car with acid-lime aerodynamic surfaces"
                />
              </picture>
              {scan && (
                <picture>
                  <source
                    media="(max-width:700px)"
                    srcSet="/landing/inspection-768.webp"
                  />
                  <img
                    className="still-scan"
                    src="/landing/inspection-1536.webp"
                    alt=""
                    width="1536"
                    height="1024"
                  />
                </picture>
              )}
              <canvas aria-hidden="true" />
            </div>
            <div className="scan-controls">
              <button onClick={() => setScan(!scan)} aria-pressed={scan}>
                <Crosshair size={16} />
                {scan ? "Show exterior" : "Inspect surface"}
              </button>
              <span className="mouse-hint">or sweep across the car</span>
            </div>
          </div>
          <div className="grid-strip">
            <span className="grid-label">
              <i /> On the grid
            </span>
            <div>
              <b>22</b> Drivers
            </div>
            <div>
              <b>11</b> Teams
            </div>
            <a href="#circuits">
              <b>03</b> Featured circuits
            </a>
            <a href="#materials" className="scroll-line">
              Scroll to explore <ArrowDown size={14} />
            </a>
          </div>
        </div>
      </section>
      <MachineBench />
      <LoadExhibit />
      <StrategyExhibit />
      <CircuitStudy />
      <footer className="ls-finish" id="finish" data-scene="Your pit wall">
        <div className="ls-kicker">
          <i /> Race Control
        </div>
        <h2>
          Your wall.
          <br />
          <em>Your call.</em>
        </h2>
        <RaceEntry href={raceControl} />
        <a
          className="finish-word"
          aria-label="PITWALL back to the grid"
          href="#top"
          data-cursor="GRID"
        >
          {Array.from("PITWALL").map((c, i) => (
            <span aria-hidden="true" key={i}>
              {c}
            </span>
          ))}
        </a>
        <div className="finish-line">
          <a href="#top" aria-label="PITWALL back to top">
            <Mark />
          </a>
          <nav aria-label="Race tools">
            <Link prefetch={false} href="/historical-tools">
              Historical Tools
            </Link>
          </nav>
          <a href="#top">Back to grid ↑</a>
          <BrandColophon />
        </div>
      </footer>
      <FeedbackAction floating />
    </main>
  );
}
