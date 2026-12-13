import { useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  ArrowUpRight,
  ChevronRight,
  CirclePause,
  Ellipsis,
  Flag,
  Gauge,
  ListOrdered,
  Pause,
  Play,
  Radio,
  Save,
  X,
} from "lucide-react";
import { BrandLockup } from "@/components/brand-credit";
import { FeedbackAction, RaceRating } from "@/components/pitwall-feedback";
import type { DiagnosticContext } from "@/lib/feedback";
import type { paceTeams } from "@/simulation/dynamics/pace-heat";
import type {
  ArchiveAction,
  PaceRequest,
  PaceView,
} from "../experiments/pace/pace-protocol";
import type { RequestState } from "../experiments/pace/pace-lab";
import type { PaceMode } from "@/domain/simulation";
import {
  UnifiedTimingTower,
  RaceReview,
} from "../experiments/pace/unified-race-view";
import { RaceControlPanel } from "../experiments/pace/team-telemetry";
import type { TelemetryHistory } from "./telemetry-history";
import { CircuitScreen, identities } from "./circuit-screen";
import { DriverConsole } from "./driver-console";
import type { PitFacilityGeometry } from "./pit-facility-geometry";
import type { MonitorGeometry } from "./monitor-geometry";
import { RaceFinish } from "./race-finish";
import type { raceFinish } from "./race-finish-model";
import s from "./command-center.module.css";

export type DeskConfig = {
  name: string;
  setupUrl: string;
  geometry: MonitorGeometry;
  facility: PitFacilityGeometry;
  laps: number;
};
type Props = {
  history:TelemetryHistory;
  desk: DeskConfig;
  team: ReturnType<typeof paceTeams>[number];
  view: PaceView | null;
  finish: ReturnType<typeof raceFinish>;
  clearFinish: () => void;
  diagnosticContext: Omit<DiagnosticContext, "appVersion" | "device">;
  playing: boolean;
  busy: boolean;
  dirty: boolean;
  notice: string;
  rate: number;
  setRate: (r: number) => void;
  play: () => void;
  canPlay: boolean;
  limit: number;
  tickLimit: number;
  setLimit: (n: number) => void;
  archive: (a: ArchiveAction) => Promise<boolean>;
  order: (id: string, m: PaceMode) => void;
  send: (m: PaceRequest) => void;
  requests: RequestState[];
  measurement: string;
  archiveMeasurement: string;
  receiptMetrics: string;
  children?: ReactNode;
};
type LeaveIntent = { href: string } | { action: ArchiveAction };
function clock(tick: number) {
  const seconds = Math.floor(tick / 10);
  return [
    Math.floor(seconds / 3600),
    Math.floor(seconds / 60) % 60,
    seconds % 60,
  ]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
}
export function CommandCenter(p: Props) {
  const { view, desk, team, playing, busy } = p;
  const [focus, setFocus] = useState<string>(team.drivers[0].driverId);
  const [panel, setPanel] = useState<
    "Session" | "Race messages" | "Race results" | "Race analysis"
  >("Session");
  const [panelOpen, setPanelOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [ratingOpen, setRatingOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const leaveDialog = useRef<HTMLDialogElement>(null);
  const [leave, setLeave] = useState<LeaveIntent | null>(null);
  const [savingToLeave, setSavingToLeave] = useState(false);
  const [leaveFailed, setLeaveFailed] = useState(false);
  const router = useRouter();
  const control = view?.raceControl,
    replay = view?.mode === "Replay";
  const caution =
    control && (control.phase !== "GREEN" || control.flags.length > 0);
  const message = control?.messages.at(-1);
  const latestPass = control?.trackPasses?.at(-1);
  const showPass = view && latestPass && !caution && view.tick - latestPass.tick <= 120;
  function open(next: typeof panel) {
    setPanel(next);
    setPanelOpen(true);
    dialog.current?.showModal();
  }
  function presentFinishResults() {
    p.clearFinish();
    open("Race results");
    setRatingOpen(true);
  }
  useEffect(() => {
    if (!p.dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [p.dirty]);

  function confirmLeave(intent: LeaveIntent) {
    setLeaveFailed(false);
    setLeave(intent);
    leaveDialog.current?.showModal();
  }
  function guardLink(event: { preventDefault: () => void }, href: string) {
    if (!p.dirty) return;
    event.preventDefault();
    confirmLeave({ href });
  }
  function archive(action: ArchiveAction) {
    if (p.dirty && ["Restart race", "Load", "Load branch", "Replay"].includes(action)) {
      confirmLeave({ action });
    } else {
      void p.archive(action);
    }
  }
  async function completeLeave(save: boolean) {
    if (!leave || busy || savingToLeave) return;
    setLeaveFailed(false);
    setSavingToLeave(true);
    try {
      if (save) {
        if (playing) p.send({ type: "pause" });
        if (!(await p.archive("Save"))) {
          setLeaveFailed(true);
          return;
        }
      }
      if ("action" in leave) {
        if (!(await p.archive(leave.action))) {
          setLeaveFailed(true);
          return;
        }
      } else {
        router.push(leave.href);
      }
      leaveDialog.current?.close();
    } finally {
      setSavingToLeave(false);
    }
  }
  async function watchReplay() {
    if (busy || (p.dirty && !(await p.archive("Save")))) return;
    if (await p.archive(view?.mode === "Branch" ? "Replay branch" : "Replay")) dialog.current?.close();
  }
  function disabled(a: ArchiveAction) {
    return (
      !view ||
      busy ||
      (playing && a !== "Save" && a !== "Verify") ||
      (a === "Save" && replay) ||
      (a === "Branch" && !replay)
    );
  }
  return (
    <div className={s.desk}>
      <header className={s.top}>
        <BrandLockup>
          <Link href="/" className={s.brand} aria-label="PITWALL home" onNavigate={event => guardLink(event, "/")}>
            <span className="brand-mark" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            PITWALL
          </Link>
        </BrandLockup>
        <span className={s.title}>Race Control</span>
        <div className={s.topLinks}>
          <Link href={desk.setupUrl} onNavigate={event => guardLink(event, desk.setupUrl)}>
            New race setup <ArrowUpRight size={14} />
          </Link>
          <button onClick={() => open("Session")}>
            <Ellipsis size={17} /> Session
          </button>
        </div>
      </header>
      <div className={s.toolbar} aria-label="Simulation controls">
        <div className={s.venue}>
          <Flag size={18} />
          <strong>{desk.name}</strong>
        </div>
        <div className={s.stat}>
          <small>LAP</small>
          <b>
            {String(view?.unified?.lap ?? 1).padStart(2, "0")}{" "}
            <i>/ {desk.laps}</i>
          </b>
        </div>
        <div className={s.stat}>
          <small>SESSION TIME</small>
          <b>{clock(view?.tick ?? 0)}</b>
        </div>
        <span className={s.flag} data-caution={!!caution}>
          {view?.finished
            ? "Chequered flag"
            : caution && control.phase === "GREEN"
              ? "Local yellow"
              : (control?.label ?? "Connecting")}
        </span>
        <div className={s.transport}>
          {view?.finished ? (
            <button className={s.play} onClick={() => p.finish ? presentFinishResults() : open("Race results")}>
              <Flag size={15} /> Race results
            </button>
          ) : <button
            className={s.play}
            disabled={busy || (!playing && !p.canPlay)}
            onClick={p.play}
          >
            {playing ? <Pause /> : <Play />}
            {playing ? "Pause" : "Play"}
          </button>}
          <select
            aria-label="Playback rate"
            value={p.rate}
            disabled={playing}
            onChange={(e) => p.setRate(Number(e.target.value))}
          >
            {[1, 2, 4].map((n) => (
              <option value={n} key={n}>
                {n}×
              </option>
            ))}
          </select>
          <button disabled={disabled("Save")} onClick={() => archive("Save")}>
            <Save />
            Save
          </button>
        </div>
      </div>
      <nav className={s.mobileShortcuts} aria-label="Race panels">
        <a href="#circuit-monitor">Circuit monitor</a>
        <a href="#race-timing-panel">Timing tower</a>
        <a href="#team-strategy">Team strategy</a>
        <button onClick={() => open("Race messages")}>Race messages</button>
      </nav>
      <div className={s.body}>
        <section className={s.tower} id="race-timing-panel" aria-label="Timing panel" tabIndex={-1}>
          <header className={s.sectionHead}>
            <span>
              <ListOrdered size={16} />{" "}
              {view?.finished ? "Final classification" : "Live timing"}
            </span>
            <small>{view?.rows.length ?? 0} DRIVERS</small>
          </header>
          {view && (
            <UnifiedTimingTower
              view={view}
              focused={focus}
              onFocus={setFocus}
            />
          )}
        </section>
        {view ? (
          <CircuitScreen
            history={p.history}
            drivers={team.drivers}
            geometry={desk.geometry}
            name={desk.name}
            facility={desk.facility}
            view={view}
            focused={focus}
            select={setFocus}
            teamId={team.teamId}
          />
        ) : (
          <div className={s.monitor} id="circuit-monitor">Connecting to circuit…</div>
        )}
        <section
          className={s.team}
          id="team-strategy"
          aria-label="Team strategy"
          tabIndex={-1}
        >
          <header className={s.sectionHead}>
            <span>
              <Gauge size={16} /> Team strategy
            </span>
            <small>{team.name}</small>
          </header>
          {view &&
            team.drivers.map((d) => (
              <DriverConsole
                key={d.driverId}
                id={d.driverId}
                view={view}
                locked={view.finished || !!replay || (busy && !playing)}
                request={p.requests.findLast((r) => r.driverId === d.driverId)}
                order={p.order}
                send={p.send}
                focus={() => setFocus(d.driverId)}
              />
            ))}
        </section>
      </div>
      <footer className={s.feed}>
        <button onClick={() => open("Race messages")}>
          <Radio size={16} />
          Race messages <ChevronRight size={14} />
        </button>
        <p>
          {showPass
            ? `${identities.get(latestPass.driver)?.abbreviation ?? latestPass.driver} passed ${identities.get(latestPass.rival)?.abbreviation ?? latestPass.rival} on track`
            : message
            ? message.text.replace(
                /f1-driver-[a-z_]+/g,
                (id) => identities.get(id)?.abbreviation ?? id,
              )
            : control
              ? `Pit entry ${control.entryOpen ? "open" : "held"} · Pit exit ${control.exitOpen ? "open" : "held"}`
              : "Connecting"}
        </p>
        <span role="status">{p.notice}</span>
        <output
          aria-label="Simulation status"
          data-tick={view?.tick}
          data-mode={view?.mode}
        >
          {playing ? <Activity size={12} /> : <CirclePause size={12} />}{" "}
          {view?.mode ?? "Loading"} · T{view?.tick ?? 0}
          {replay && ` / T${view?.replayEnd}`}
        </output>
      </footer>
      <dialog
        className={`${s.dialog} ${panel.startsWith("Race ") && panel !== "Race messages" ? s.resultsDialog : ""}`}
        ref={dialog}
        onClose={event => { if (event.target === event.currentTarget) setPanelOpen(false); }}
        aria-labelledby="desk-dialog-title"
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current?.close();
        }}
      >
        <header>
          <h2 id="desk-dialog-title">{panel}</h2>
          <button
            aria-label="Close panel"
            onClick={() => dialog.current?.close()}
          >
            <X size={18} />
          </button>
        </header>
        {panelOpen &&
          (panel === "Session" ? (
            <>
              <div className={s.actions}>
                {(
                  [
                    "Save",
                    "Load",
                    "Replay",
                    "Branch",
                    "Load branch",
                    "Restart race",
                  ] as const
                ).map((a) => (
                  <button
                    key={a}
                    disabled={disabled(a)}
                    onClick={() => archive(a)}
                  >
                    {a}
                  </button>
                ))}
                <FeedbackAction context={p.diagnosticContext} onVisibilityChange={setFeedbackOpen} />
              </div>
              <p role="status">{p.notice}</p>
              <details>
                <summary>Simulation diagnostics</summary>
                <label>
                  Stop at tick{" "}
                  <input
                    type="number"
                    min={1}
                    max={p.tickLimit}
                    disabled={playing}
                    value={p.limit}
                    onChange={(e) => p.setLimit(Number(e.target.value))}
                  />
                </label>
                <button
                  disabled={disabled("Verify")}
                  onClick={() => archive("Verify")}
                >
                  Verify
                </button>
                {view?.recovery?.map((c) => (
                  <p key={c.id}>
                    {identities.get(c.id)?.name} ·{" "}
                    {c.phase === "executing"
                      ? "Rejoining"
                      : "Waiting to rejoin"}
                  </p>
                ))}
              </details>
              {p.children}
            </>
          ) : (panel === "Race results" || panel === "Race analysis") && view ? (
            <>
              <div className={s.actions} aria-label="Race result actions">
                <button onClick={() => open(panel === "Race analysis" ? "Race results" : "Race analysis")}>
                  {panel === "Race analysis" ? "Back to results" : "View race analysis"}
                </button>
                {!replay && <>
                  <button disabled={busy || playing} onClick={() => void watchReplay()}>
                    {p.dirty ? "Save and watch replay" : "Watch replay"}
                  </button>
                  <button disabled={disabled("Save")} onClick={() => archive("Save")}>Save race</button>
                </>}
                <Link href={desk.setupUrl} onNavigate={event => guardLink(event, desk.setupUrl)}>Start a new race</Link>
                <FeedbackAction label="Share feedback" context={p.diagnosticContext} onVisibilityChange={setFeedbackOpen} />
              </div>
              <p role="status">{p.notice}</p>
              <RaceReview view={view} detailed={panel === "Race analysis"} />
            </>
          ) : (
            control && <>
              <RaceControlPanel control={control} />
              {!!control.trackPasses?.length && <section>
                <h3>Recent on-track passes</h3>
                <ul>
                  {control.trackPasses.toReversed().map(pass => (
                    <li key={`${pass.tick}-${pass.driver}-${pass.rival}`}>
                      {clock(pass.tick)} · {identities.get(pass.driver)?.abbreviation ?? pass.driver} passed {identities.get(pass.rival)?.abbreviation ?? pass.rival}
                    </li>
                  ))}
                </ul>
              </section>}
            </>
          ))}
      </dialog>
      <dialog
        className={s.dialog}
        ref={leaveDialog}
        aria-labelledby="leave-race-title"
        onCancel={event => { if (savingToLeave) event.preventDefault(); }}
        onClose={() => setLeave(null)}
      >
        <header><h2 id="leave-race-title">Unsaved race progress</h2></header>
        <p>Save this race before {leave && "action" in leave ? "replacing the current session" : "leaving Race Control"}?</p>
        {leave && "action" in leave && ["Load", "Load branch", "Replay"].includes(leave.action) && (
          <p>Saving updates this session’s save slot. To open an earlier save without replacing it, choose Leave without saving.</p>
        )}
        <div className={s.actions}>
          <button disabled={busy || savingToLeave} onClick={() => void completeLeave(true)}>Save and leave</button>
          <button disabled={busy || savingToLeave} onClick={() => void completeLeave(false)}>Leave without saving</button>
          <button autoFocus disabled={savingToLeave} onClick={() => leaveDialog.current?.close()}>Continue race</button>
        </div>
        {(savingToLeave || leaveFailed) && <p role="status">{savingToLeave ? "Working…" : p.notice}</p>}
      </dialog>
      {p.finish && !feedbackOpen && !leave && <RaceFinish result={p.finish} team={team} circuit={desk.name}
        onComplete={presentFinishResults} />}
      {ratingOpen && <RaceRating onDismiss={() => setRatingOpen(false)} />}
      <output hidden aria-label="Playback measurements">
        {p.measurement}
      </output>
      <output hidden aria-label="Archive measurements">
        {p.archiveMeasurement}
      </output>
      <output hidden aria-label="Command measurements">
        {p.receiptMetrics}
      </output>
    </div>
  );
}
