import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Link2, Play, RotateCcw } from "lucide-react";
import FilesEditor from "../components/FilesEditor";
import SymbolBar from "../components/SymbolBar";
import { DiagnosticList, WrittenFiles } from "../components/Results";
import { DownloadCard, EngineErrorCard, UnsupportedCard, useEngineAutoload, useEngineStatus } from "../components/Engine";
import { engineSupported } from "../engine/client";
import { runOnly, type FreeRun } from "../grader/grade";
import { WindowPanel, useWindowSession } from "../components/WindowView";
import SampleImages, { sampleAssets, sampleFiles } from "../components/SampleImages";
import { decodeShare, encodeShare } from "../lib/share";
import { useTitle } from "../lib/title";
import { useT } from "../i18n";
import { PLAYGROUND_KEY as KEY } from "../state/store";

const EXAMPLE = `import java.util.Scanner;

public class Main {
    public static void main(String[] args) {
        Scanner scanner = new Scanner(System.in);
        System.out.println("What is your name?");
        String name = scanner.nextLine();
        System.out.println("Hello, " + name + "!");
    }
}
`;

/** `samples`: the sample images (content/assets) in the program's folder, by name. */
type Saved = { code: string; stdin: string; samples: string[] };

/** The names of known sample images, from saved or shared data. */
const knownSamples = (v: unknown) => (Array.isArray(v) ? v.filter((n): n is string => typeof n === "string" && sampleAssets.has(n)) : []);

function loadSaved(): Saved {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (s && typeof s.code === "string") return { code: s.code, stdin: typeof s.stdin === "string" ? s.stdin : "", samples: knownSamples(s.samples) };
  } catch {
    /* ignore */
  }
  return { code: EXAMPLE, stdin: "Ada\n", samples: [] };
}

function save(s: Saved) {
  try {
    // savedAt: a transfer keeps the program saved later (src/lib/transfer.ts).
    localStorage.setItem(KEY, JSON.stringify({ ...s, savedAt: Date.now() }));
  } catch {
    /* storage full or blocked */
  }
}

function announce(r: FreeRun, T: (k: string, v?: Record<string, string | number>) => string): string {
  if (r.status === "compile-error") return T("pg_ann_no_compile");
  if (r.status === "internal-error") return r.assetError ?? T("pg_ann_engine_fail");
  const files = r.written?.length ? T("pg_ann_files", { n: r.written.length, file_files: T(r.written.length === 1 ? "pg_file" : "pg_files") }) : "";
  if (!r.note) return T("pg_ann_finished", { files, is_are: files ? T("pg_are") : T("pg_is") });
  // It ended normally but printed an error (an event handler's exception, or on System.err).
  if (r.run && r.run.exitCode === 0 && !r.run.timedOut && !r.run.truncated) return T("pg_ann_finished_err", { files });
  return T("pg_ann_stopped", { files });
}

/** Write and run any program, with your own input; share it as a link. */
export default function Playground() {
  const T = useT();
  useTitle(T("pg_title"));
  const [code, setCode] = useState(() => loadSaved().code);
  const [stdin, setStdin] = useState(() => loadSaved().stdin);
  const [samples, setSamples] = useState(() => loadSaved().samples);
  // Opened from a share link: the learner's own saved program stays untouched until they edit.
  const [shared, setShared] = useState(false);
  const [shareError, setShareError] = useState("");
  const [result, setResult] = useState<FreeRun | null>(null);
  const [busy, setBusy] = useState(false);
  // Run was pressed while the window ran the program again for a click: it runs once that run ends.
  const [queued, setQueued] = useState(false);
  const [runs, setRuns] = useState(0);
  const [link, setLink] = useState("");
  const [status, setStatus] = useState("");
  // What screen readers hear; the region is always on the page so every change is announced.
  const [live, setLive] = useState("");
  const engine = useEngineStatus();
  const askFirst = useEngineAutoload();
  const { hash, pathname, search } = useLocation();
  const navigate = useNavigate();
  const boxRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const busyRef = useRef(false);
  const sharedRef = useRef(false);
  sharedRef.current = shared;
  // A JavaFX program's window: each click in it runs the program again (the output below is the latest run's).
  const showReplay = useCallback((r: FreeRun) => {
    setResult(r);
    setRuns((n) => n + 1);
  }, []);
  const fx = useWindowSession(busyRef, showReplay);
  const { eventsFor, took, reset: forgetWindow, stamp, isCurrent } = fx;
  // Another program in the editor: its window, and a Run waiting for the window's run, are forgotten.
  const resetWindow = useCallback(() => {
    forgetWindow();
    setQueued(false);
    setStatus("");
  }, [forgetWindow]);

  const showOwn = useCallback(() => {
    const s = loadSaved();
    setCode(s.code);
    setStdin(s.stdin);
    setSamples(s.samples);
    setShared(false);
  }, []);

  // A share link can arrive at any time: on load, pasted into this tab, or with Back and Forward.
  // Without one, the learner's own program is shown (for example after "Playground" in the menu).
  useEffect(() => {
    setShareError("");
    if (!hash || hash === "#") {
      if (sharedRef.current) showOwn();
      return;
    }
    let current = true;
    decodeShare(hash).then(
      (p) => {
        if (!current || !p) return;
        setCode(p.code);
        setStdin(p.stdin);
        setSamples(knownSamples(p.samples));
        setShared(true);
        setResult(null);
        resetWindow();
        setLive(T("pg_live_shared"));
      },
      () => current && setShareError(T("pg_share_damaged")),
    );
    return () => {
      current = false;
    };
  }, [hash, showOwn, resetWindow]);

  const dropHash = () => navigate({ pathname, search }, { replace: true });

  const edit = (next: Partial<Saved>) => {
    const s = { code, stdin, samples, ...next };
    if (next.code !== undefined) setCode(next.code);
    if (next.stdin !== undefined) setStdin(next.stdin);
    if (next.samples !== undefined) setSamples(next.samples);
    // Editing a shared program makes it this learner's own.
    if (shared) {
      setShared(false);
      dropHash();
    }
    save(s);
  };

  const run = useCallback(async () => {
    if (busyRef.current) {
      // The window is running the program again for a click: Run waits for it (the effect below).
      if (fx.replaying && !queued) {
        setQueued(true);
        setStatus(T("pg_queued"));
        setLive(T("pg_queued"));
      }
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setStatus("");
    setLive(T("pg_running"));
    const g = stamp();
    try {
      // A JavaFX program keeps its clicks and typing while its code stays the same.
      // The sample images in its folder come from the site (the grader fetches them).
      const r = await runOnly(code, stdin, sampleFiles(samples), { events: eventsFor(code) });
      // Example, a share link or "Back to my program" while it ran: this result is the old program's.
      if (!isCurrent(g)) return;
      took(code, r);
      setResult(r);
      setRuns((n) => n + 1);
      setLive(announce(r, T));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [code, stdin, samples, eventsFor, took, stamp, isCurrent, fx.replaying, queued, T]);

  // A Run that waited: once the window's run is drawn (and no click of it took the lock again).
  useEffect(() => {
    if (!queued || fx.replaying || busyRef.current) return;
    setQueued(false);
    void run();
  }, [queued, fx.replaying, run]);

  const tell = (msg: string) => {
    setStatus(msg);
    setLive(msg);
  };

  const share = async () => {
    const url = new URL(location.pathname, location.origin).href + "#" + (await encodeShare({ code, stdin, samples }));
    setLink(url);
    if (navigator.share && matchMedia("(pointer: coarse)").matches) {
      try {
        await navigator.share({ title: T("pg_share_title"), url });
        tell(T("pg_shared"));
        return;
      } catch {
        /* cancelled: the link is still shown below */
      }
    }
    const what = samples.length ? T("pg_what_with_images") : T("pg_what");
    try {
      await navigator.clipboard.writeText(url);
      tell(T("pg_link_copied", { what }));
    } catch {
      tell(T("pg_copy_below", { what }));
    }
  };

  const waiting = engine.state !== "ready";
  const unsupported = !engineSupported();
  // What the program printed and its error messages, in the order it wrote them.
  const out = result?.status === "ran" ? (result.run?.output ?? "") : "";

  return (
    <div className="playground">
      <div className="page-head">
        <h1 ref={headingRef} tabIndex={-1}>
          {T("pg_title")}
        </h1>
        <p className="muted">{T("pg_lead")}</p>
      </div>
      {shared && (
        <div className="banner banner-info">
          <span>{T("pg_banner_shared")}</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              showOwn();
              setResult(null);
              resetWindow();
              dropHash();
              // The banner (and this button) goes away: keep the keyboard focus on the page.
              headingRef.current?.focus();
              setLive(T("pg_own_back"));
            }}
          >
            {T("pg_back_to_mine")}
          </button>
        </div>
      )}
      {shareError && (
        <p className="banner banner-fail" role="alert">
          {shareError}
        </p>
      )}
      <div className="workbench" ref={boxRef} data-checks={runs}>
        {unsupported ? <UnsupportedCard /> : askFirst && <DownloadCard what={T("pg_dc_what")} now={T("pg_dc_now")} button={T("pg_dc_button")} />}
        {engine.state === "error" && !unsupported && <EngineErrorCard message={engine.message} />}
        <FilesEditor value={code} onChange={(v) => edit({ code: v })} onRun={run} diagnostics={result?.status === "compile-error" ? result.diagnostics : undefined} minHeight="16rem" label={T("pg_code_editor")} runAction={T("pg_runs_program")} canAddFiles />
        <SymbolBar container={boxRef} />
        <label className="lbl" htmlFor="pg-stdin">
          {T("pg_input")}
        </label>
        <textarea id="pg-stdin" className="stdin" rows={3} value={stdin} onChange={(e) => edit({ stdin: e.target.value })} spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="off" />
        <SampleImages names={samples} onChange={(names) => edit({ samples: names })} say={setLive} />
        <div className="actions">
          <button type="button" className="btn btn-primary" id="check" onClick={run} aria-busy={busy || queued || undefined} aria-keyshortcuts="Control+Enter Meta+Enter" disabled={unsupported}>
            {queued && !busy ? (
              T("pg_waiting")
            ) : busy ? (
              waiting ? (
                T("pg_starting_engine")
              ) : (
                T("pg_running_dots")
              )
            ) : (
              <>
                <Play className="icon" aria-hidden="true" /> {T("pg_run")} <kbd aria-hidden="true">Ctrl ↵</kbd>
              </>
            )}
          </button>
          <button type="button" className="btn" onClick={share}>
            <Link2 className="icon" aria-hidden="true" /> {T("pg_share")}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              if (!confirm(T("pg_confirm_example"))) return;
              edit({ code: EXAMPLE, stdin: "Ada\n" });
              setResult(null);
              resetWindow();
            }}
          >
            <RotateCcw className="icon" aria-hidden="true" /> {T("pg_example")}
          </button>
        </div>
        {link && (
          <div className="share-box">
            <label className="lbl" htmlFor="pg-link">
              {T("pg_share_link")}
            </label>
            <input id="pg-link" className="share-link" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
          </div>
        )}
        <p className="visually-hidden" role="status" aria-live="polite">
          {live}
        </p>
        {status && <p className="small muted">{status}</p>}
        {result && (
          <div className="results">
            {result.status === "internal-error" ? (
              <div className="banner banner-fail">{result.assetError ?? T("pg_engine_err", { err: result.internalError })}</div>
            ) : result.status === "compile-error" ? (
              <>
                <div className="banner banner-fail">
                  <span>{T("pg_didnt_compile")}</span>
                </div>
                <DiagnosticList diagnostics={result.diagnostics} raw={result.javacOutput} multiFile={result.multiFile} />
              </>
            ) : null}
            {fx.session && <WindowPanel session={fx.session} replaying={fx.replaying} replay={fx.replay} codeChanged={fx.session.code !== code} />}
            {result.status === "ran" && (
              <>
                <span className="lbl">{T("pg_output")}</span>
                <pre tabIndex={0} className="console">
                  {out || T("pg_no_output")}
                </pre>
                {result.note && <div className="t-note">{result.note}</div>}
                {result.run && <div className="muted small">{T("pg_exit_code", { code: result.run.exitCode ?? T("pg_none") })}</div>}
                <WrittenFiles files={result.written} />
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
