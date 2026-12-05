import { useCallback, useEffect, useRef, useState } from "react";
import { Maximize2, Minimize2, Play } from "lucide-react";
import type { Exercise } from "../content/types";
import { grade, runOnly, type FreeRun, type GradeResult } from "../grader/grade";
import { blankMatches, fillTemplate, parseTemplate } from "../grader/assemble.js";
import type { ChallengeProgress } from "../state/store";
import { useT, tt } from "../i18n";
import type { ReportInfo } from "../lib/site";
import FilesEditor from "./FilesEditor";
import FillCode from "./FillCode";
import LineCode from "./LineCode";
import Results, { DiagnosticList, WrittenFiles } from "./Results";
import { CodeView } from "./highlight";
import SymbolBar from "./SymbolBar";
import HintsPanel from "./HintsPanel";
import { DownloadCard, EngineErrorCard, UnsupportedCard, useEngineAutoload, useEngineStatus } from "./Engine";
import { WindowPanel, useWindowSession } from "./WindowView";
import { engineSupported } from "../engine/client";

type Props = {
  ex: Exercise;
  progress?: ChallengeProgress;
  onChange: (patch: Partial<ChallengeProgress>) => void;
  /** Called when a check passes, with the source that was graded (not what the editor holds by then). */
  onPass: (info: { hintsUsed: number; sawSolution: boolean; code: string }) => void;
  /** What a "Report a problem" issue says (the code and last result are added). */
  report: Omit<ReportInfo, "code" | "result">;
};

/** A short summary of a result for screen readers; the results panel has the details. */
function announce(r: GradeResult): string {
  if (r.status === "pass") return tt("wb_announce_pass");
  if (r.status === "compile-error") return tt("wb_announce_compile");
  if (r.status === "call-error") return tt("wb_announce_call");
  if (r.status === "internal-error") return r.assetError ?? tt("wb_announce_engine");
  const failed = r.tests.filter((t) => !t.pass).length;
  const rules = r.ruleProblems.length ? tt(r.ruleProblems.length > 1 ? "wb_announce_rule_n" : "wb_announce_rule_1", { n: r.ruleProblems.length }) : "";
  const style = r.styleProblems.length ? tt("wb_announce_style") : "";
  return `${failed ? tt("wb_announce_fail", { n: failed, m: r.tests.length }) : tt("wb_announce_pass")}${rules}${style}${tt("wb_announce_details")}`;
}

function announceRun(r: FreeRun): string {
  if (r.status === "compile-error") return tt("wb_run_announce_compile");
  if (r.status === "internal-error") return r.assetError ?? tt("wb_run_announce_engine");
  const files = r.written?.length ? tt(r.written.length === 1 ? "wb_run_files_1" : "wb_run_files_n") : "";
  if (!r.note) return tt("wb_run_announce_done", { files, is_are: files ? "are" : "is" });
  // It ended normally but printed an error (an event handler's exception, or on System.err).
  if (r.run && r.run.exitCode === 0 && !r.run.timedOut && !r.run.truncated) return tt("wb_run_announce_error", { files });
  return tt("wb_run_announce_problem", { files });
}

/** The editor (or the fill-in code), Check, Run with my input, results, hints and the solution. */
export default function Workbench({ ex, progress, onChange, onPass, report }: Props) {
  const T = useT();
  const isFill = ex.kind === "fill";
  const blanksOf = parseTemplate(ex.seed).blanks as { answer: string; accept: string[] }[];
  const [code, setCode] = useState(progress?.code ?? ex.seed);
  const [blanks, setBlanks] = useState<string[]>(progress?.blanks ?? blanksOf.map(() => ""));
  const [busy, setBusy] = useState<"check" | "run" | null>(null);
  // Check or Run pressed while the window ran the program again for a click: done once that run ends.
  const [queued, setQueued] = useState<"check" | "run" | null>(null);
  const [result, setResult] = useState<GradeResult | null>(null);
  const [stdin, setStdin] = useState(ex.tests[0]?.stdin ?? "");
  const [freeRun, setFreeRun] = useState<FreeRun | null>(null);
  const [showConsole, setShowConsole] = useState(false);
  // Touch screens get the tap-to-edit line editor instead of the keyboard editor, unless the
  // learner asked for the keyboard (kept in localStorage so it survives the next step).
  const [coarse, setCoarse] = useState(() => window.matchMedia("(pointer: coarse)").matches);
  const [typeMode, setTypeMode] = useState(() => localStorage.getItem("kotlin-arena-typemode") === "1");
  const toTypeMode = () => {
    setTypeMode(true);
    localStorage.setItem("kotlin-arena-typemode", "1");
  };
  // The way back: typing was asked for, so it stays per-step only (the saved choice is dropped,
  // and the next exercise starts tapped again unless the learner types in it too).
  const toTapMode = () => {
    setTypeMode(false);
    localStorage.removeItem("kotlin-arena-typemode");
  };
  // Counts finished checks (the browser tests wait on it).
  const [checks, setChecks] = useState(0);
  const status = useEngineStatus();
  const askFirst = useEngineAutoload();
  const busyRef = useRef(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const hintsUsed = progress?.hintsUsed ?? 0;
  const attempts = progress?.attempts ?? 0;
  const sawSolution = !!progress?.sawSolution;

  const source = isFill ? fillTemplate(ex.seed, blanks) : code;
  // A challenge whose program reads files: "Run with my input" gets the same files as the first test.
  const inputFiles = ex.tests.find((t) => t.files)?.files;
  // Its checks give main command-line arguments, but "Run with my input" doesn't (so it shows what
  // the program does without them, as the lesson on them says): the run box says so.
  const checksGiveArgs = ex.tests.some((t) => t.args?.length);
  // A challenge about JUnit tests has no input to type: its run button runs the learner's tests.
  const testsOnly = ex.tests.some((t) => t.junit);
  // A JavaFX program's window: each click in it runs the program again (the output below is the latest run's).
  const showReplay = useCallback((r: FreeRun) => {
    setFreeRun(r);
    setChecks((n) => n + 1);
  }, []);
  const { session: windowSession, replaying, replay, eventsFor, took } = useWindowSession(busyRef, showReplay);
  /** A press while busy: while the window runs the program for a click, it waits for that run. */
  const wait = (what: "check" | "run") => {
    if (replaying) setQueued((q) => q ?? what);
  };

  const check = useCallback(async () => {
    if (busyRef.current) {
      if (replaying) setQueued((q) => q ?? "check");
      return;
    }
    busyRef.current = true;
    setBusy("check");
    // The window's clicks and typing are kept: the next Run of the same code starts with them.
    setFreeRun(null);
    try {
      const r = await grade(ex, source);
      setResult(r);
      setChecks((n) => n + 1);
      if (r.status !== "internal-error") onChange({ attempts: attempts + 1 });
      // On a desktop the editor fills the window, so bring the results into view.
      requestAnimationFrame(() =>
        boxRef.current?.querySelector(".results")?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }),
      );
      if (r.status === "pass") onPass({ hintsUsed, sawSolution, code: source });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }, [ex, source, onPass, onChange, hintsUsed, sawSolution, attempts, replaying]);

  const runFree = async () => {
    if (busyRef.current) return wait("run");
    busyRef.current = true;
    setBusy("run");
    try {
      // A JavaFX program keeps its clicks and typing while its code stays the same.
      const r = await runOnly(source, stdin, inputFiles, { events: eventsFor(source) });
      took(source, r);
      setFreeRun(r);
      setChecks((n) => n + 1);
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  // A press that waited: once the window's run is drawn (and no click of it took the lock again).
  useEffect(() => {
    if (!queued || replaying || busyRef.current) return;
    setQueued(null);
    void (queued === "check" ? check() : runFree());
  });

  const reset = () => {
    if (!confirm(T("wb_reset_confirm"))) return;
    setCode(ex.seed);
    setBlanks(blanksOf.map(() => ""));
    setResult(null);
    onChange({ code: ex.seed, blanks: blanksOf.map(() => "") });
  };

  // "Full window": the editor, its buttons and the results fill the window, for long programs (issue #27).
  const [wide, setWide] = useState(false);
  const expandRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!wide) return;
    const box = boxRef.current;
    // Everything else on the page can't be reached while the work fills the window.
    const behind: HTMLElement[] = [];
    for (let el: HTMLElement | null = box; el && el !== document.body; el = el.parentElement)
      for (const sib of el.parentElement?.children ?? [])
        if (sib !== el && sib instanceof HTMLElement && !sib.inert) {
          sib.inert = true;
          behind.push(sib);
        }
    box?.querySelector<HTMLElement>(".cm-content")?.focus();
    // Escape in the editor only lets the next Tab leave it, so there it doesn't close the window.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !(e.target instanceof Element && e.target.closest(".cm-editor"))) setWide(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      behind.forEach((el) => (el.inert = false));
      expandRef.current?.focus();
    };
  }, [wide]);

  const wrongBlanks = isFill && result && result.status !== "pass" ? blanksOf.map((b, i) => !blankMatches(b, blanks[i])) : [];

  // A phone rotated to a mouse or a tablet with a pointer flips mid-session; follow it.
  useEffect(() => {
    const mq = window.matchMedia("(pointer: coarse)");
    const onChange = (e: MediaQueryListEvent) => setCoarse(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const useSlots = !isFill && coarse && !typeMode;
  const waiting = status.state !== "ready";
  const unsupported = !engineSupported();
  const busyLabel = waiting ? (status.state === "loading" && status.stage !== "start" ? T("wb_loading_java", { n: Math.round((status.loaded / Math.max(status.total, 1)) * 100) }) : T("wb_starting_java")) : busy === "run" ? T("wb_running") : T("wb_checking");

  return (
    <div className={"workbench" + (wide ? " workbench-wide" : "")} ref={boxRef} data-checks={checks} role={wide ? "dialog" : undefined} aria-modal={wide || undefined} aria-label={wide ? T("wb_full_window") : undefined}>
      {unsupported ? <UnsupportedCard /> : askFirst && <DownloadCard what={T("wb_download_what")} />}
      {status.state === "error" && !unsupported && <EngineErrorCard message={status.message} />}
      {isFill ? (
        <FillCode
          template={ex.seed}
          values={blanks}
          wrong={wrongBlanks}
          fields={coarse && !typeMode}
          fieldKey={ex.seed}
          autoFocus={false}
          onTypeMode={toTypeMode}
          onChange={(v) => {
            setBlanks(v);
            onChange({ blanks: v });
          }}
          onSubmit={check}
        />
      ) : useSlots ? (
        <LineCode
          seed={ex.seed}
          solution={ex.solution}
          value={code}
          onChange={(v) => {
            setCode(v);
            onChange({ code: v });
          }}
          lineKey={ex.seed}
          onTypeMode={toTypeMode}
        />
      ) : (
        <FilesEditor
          value={code}
          onChange={(v) => {
            setCode(v);
            onChange({ code: v });
          }}
          onRun={check}
          diagnostics={result?.status === "compile-error" ? result.diagnostics : undefined}
        />
      )}
      {!isFill && <SymbolBar container={boxRef} />}
      {/* On a phone, the choice between tapping and typing stays open: after "Type instead"
          the offer to go back sits under the editor, so the tap editor is never a one-way door. */}
      {coarse && typeMode && (
        <button type="button" className="wb-tapmode" onClick={toTapMode}>
          {T("wb_tap_to_fill")}
        </button>
      )}

      <div className="actions">
        <button type="button" className="btn btn-primary" id="check" onClick={check} aria-busy={busy === "check" || queued === "check" || undefined} aria-keyshortcuts="Control+Enter Meta+Enter" disabled={unsupported}>
          {busy === "check" ? (
            busyLabel
          ) : queued === "check" ? (
            T("wb_waiting")
          ) : (
            <>
              {T("wb_check")} <kbd aria-hidden="true">Ctrl ↵</kbd>
            </>
          )}
        </button>
        {!isFill &&
          (testsOnly ? (
            <button
              type="button"
              className="btn"
              onClick={() => {
                setShowConsole(true);
                runFree();
              }}
              aria-busy={busy === "run" || queued === "run" || undefined}
              disabled={unsupported}
            >
              <Play className="icon" aria-hidden="true" /> {busy === "run" ? busyLabel : queued === "run" ? T("wb_waiting") : T("wb_run_my_tests")}
            </button>
          ) : (
            <button type="button" className="btn" aria-expanded={showConsole} onClick={() => setShowConsole(!showConsole)} disabled={unsupported}>
              {showConsole ? T("wb_hide_my_input") : T("wb_run_with_my_input")}
            </button>
          ))}
        <button type="button" className="btn btn-ghost" onClick={reset}>
          {T("wb_reset")}
        </button>
        {!isFill && (
          <button type="button" className="btn btn-ghost expand-btn" ref={expandRef} onClick={() => setWide(!wide)}>
            {wide ? <Minimize2 className="icon" aria-hidden="true" /> : <Maximize2 className="icon" aria-hidden="true" />} {wide ? T("wb_back_to_task") : T("wb_expand")}
          </button>
        )}
      </div>

      {showConsole && (
        <div className="freerun">
          {!testsOnly && (
            <>
              <label className="lbl" htmlFor="stdin">
                {T("wb_input_label")}
              </label>
              <textarea id="stdin" className="stdin" rows={3} value={stdin} onChange={(e) => setStdin(e.target.value)} spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="off" />
              {inputFiles && <p className="muted small">{T("wb_input_files", { names: Object.keys(inputFiles).join(" and ") })}</p>}
              {checksGiveArgs && <p className="muted small">{T("wb_run_no_args")}</p>}
              <button type="button" className="btn" onClick={runFree} aria-busy={busy === "run" || queued === "run" || undefined}>
                <Play className="icon" aria-hidden="true" /> {busy === "run" ? busyLabel : queued === "run" ? T("wb_waiting") : T("wb_run")}
              </button>
            </>
          )}
          {freeRun && (
            <div className="results">
              {freeRun.status === "internal-error" ? (
                <div className="banner banner-fail">{freeRun.assetError ?? T("wb_engine_run_error", { error: freeRun.internalError })}</div>
              ) : freeRun.status === "compile-error" ? (
                <DiagnosticList diagnostics={freeRun.diagnostics} raw={freeRun.javacOutput} multiFile={freeRun.multiFile} />
              ) : null}
              {windowSession && <WindowPanel session={windowSession} replaying={replaying} replay={replay} codeChanged={windowSession.code !== source} />}
              {freeRun.status === "ran" && (
                <>
                  <span className="lbl">{T("wb_output")}</span>
                  {/* What the program printed and its error messages, in the order it wrote them. */}
                  <pre tabIndex={0} className="console">
                    {freeRun.run?.output || T("wb_no_output")}
                  </pre>
                  {freeRun.note && <div className="t-note">{freeRun.note}</div>}
                  <WrittenFiles files={freeRun.written} />
                </>
              )}
            </div>
          )}
        </div>
      )}

      <p className="visually-hidden" role="status" aria-live="polite">
        {busy === "check" ? T("wb_sr_checking") : busy === "run" ? T("wb_sr_running") : queued ? T("wb_sr_queued", { which: queued === "check" ? T("wb_sr_queued_check") : T("wb_sr_queued_run") }) : freeRun ? announceRun(freeRun) : result ? announce(result) : ""}
      </p>
      {result && <Results result={result} />}

      <HintsPanel
        hints={ex.hints}
        hintsUsed={hintsUsed}
        attempts={attempts}
        failing={!!result && result.status !== "pass"}
        onHint={(n) => onChange({ hintsUsed: n })}
        onShowSolution={() => onChange({ sawSolution: true })}
        solution={
          <>
            <div className="lbl">{T("wb_solution_note")}</div>
            <CodeView code={ex.solution} label={T("wb_solution_label")} />
            {isFill && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  const answers = blanksOf.map((b) => b.answer);
                  setBlanks(answers);
                  onChange({ blanks: answers });
                }}
              >
                {T("wb_fill_for_me")}
              </button>
            )}
          </>
        }
        report={() => ({ ...report, code: source, result: result ? announce(result) : undefined })}
      />
    </div>
  );
}
