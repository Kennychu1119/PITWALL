"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  Film,
  ArrowUpRight,
  ChartNoAxesCombined,
  Flag,
  FlaskConical,
  Gauge,
  HelpCircle,
} from "lucide-react";
import { useState } from "react";
import { BrandColophon, BrandLockup } from "./brand-credit";
import { InfoDialog } from "./ui";
import { useEngineRace } from "./engine-race-provider";
const links = [
  { href: "/race-control", label: "Race Control", icon: Gauge },
  { href: "/strategy-lab", label: "Strategy Lab", icon: FlaskConical },
  { href: "/analysis", label: "Post-Race Analysis", icon: ChartNoAxesCombined },
  { href: "/replay", label: "Replay", icon: Film },
];
export function Shell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const historicalRace = pathname === "/race-control/historical";
  const [help, setHelp] = useState(false);
  const { snapshot, setup, teams, lifecycle } = useEngineRace();
  const managedTeamName = lifecycle === "PREPARING" || lifecycle === "READY"
    ? teams.find((team) => team.teamId === setup.managedTeamId)?.name
    : snapshot.managedTeamName;
  return (
    <>
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header className="topbar">
        <BrandLockup>
          <Link href="/" className="wordmark" aria-label="Pitwall home">
            <span className="brand-mark" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            PITWALL
          </Link>
        </BrandLockup>
        <nav className="topnav" aria-label="Main navigation">
          {links.map(({ href, label, icon: Icon }) => (
            <Link
              key={href}
              href={href}
              aria-current={pathname === href ? "page" : undefined}
            >
              <Icon size={16} />
              <span>{label}</span>
            </Link>
          ))}
        </nav>
        <div className="topbar-end">
          <span className="demo-label">
            <span />
            HISTORICAL ENGINE
          </span>
          <button
            className="avatar"
            onClick={() => setHelp(true)}
            aria-label="Open race guide"
          >
            ?
          </button>
        </div>
      </header>
      <aside className="rail" aria-label="Quick navigation">
        <Link
          href="/race-control"
          className={pathname === "/race-control" ? "rail-active" : undefined}
          aria-label="Race Control"
        >
          <Activity size={21} />
        </Link>
        <Link
          href="/strategy-lab"
          aria-label="Strategy Lab"
          className={pathname === "/strategy-lab" ? "rail-active" : undefined}
        >
          <FlaskConical size={20} />
        </Link>
        <Link
          href="/analysis"
          aria-label="Post-Race Analysis"
          className={pathname === "/analysis" ? "rail-active" : undefined}
        >
          <Flag size={20} />
        </Link>
        <div className="rail-bottom">
          <button onClick={() => setHelp(true)} aria-label="How to use Pitwall">
            <HelpCircle size={20} />
          </button>
          <span className="rail-version">V.01</span>
        </div>
      </aside>
      <main id="main" className="workspace">
        {!historicalRace && (
          <p className="notice">
            This tool uses the historical race engine and its archives.{" "}
            <Link className="underline" href="/race-control/historical">
              Open Historical Race Control
            </Link>
          </p>
        )}
        {children}
        <footer className="page-footer">
          <span>
            Deterministic race output. Circuit drawing illustrative. No real-world forecast.
          </span>
          <Link href="/">
            Think like a race engineer <ArrowUpRight size={12} />
          </Link>
          {!historicalRace && <BrandColophon />}
        </footer>
      </main>
      {help && (
        <InfoDialog
          title="Your first day on the pit wall"
          onClose={() => setHelp(false)}
        >
          <p>
            Start with Explore mode. Select a driver in the timing tower to
            inspect their tyres and gap to the leader.
          </p>
          <ol>
            <><li>{lifecycle === "PREPARING" || lifecycle === "READY" ? "Choose a team and starting tyres, then start the race." : "Pause or change playback speed without changing the fixed-step race rules."}</li><li>Select any driver to inspect them. {managedTeamName ? `Your command target remains on ${managedTeamName}.` : "Choose a team to establish command authority."}</li><li>Restart repeats this setup; New Race returns to preparation.</li></>
          </ol>
          <p>
            The 2026 grid uses the São Paulo event roster. Pace, tyre wear and incidents use fictional simulation parameters.
          </p>
        </InfoDialog>
      )}
    </>
  );
}
