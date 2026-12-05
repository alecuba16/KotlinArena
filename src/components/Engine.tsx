// The in-browser engine's status in the header, and the card that asks before downloading it.
import { useEffect, useState, useSyncExternalStore } from "react";
import { CircleCheck, Download, TriangleAlert } from "lucide-react";
import { downloadMegabytes, engineSupported, ensureEngine, getEngineStatus, mayAutoDownload, mobileData, subscribeEngine, type EngineStatus } from "../engine/client";
import { patchSettings, useStore } from "../state/store";
import { useT } from "../i18n";

export function useEngineStatus(): EngineStatus {
  return useSyncExternalStore(subscribeEngine, getEngineStatus, getEngineStatus);
}

const percent = (s: Extract<EngineStatus, { state: "loading" }>) => Math.round((s.loaded / Math.max(s.total, 1)) * 100);

/** A small status pill: shown once the engine starts loading. */
export function EngineBadge() {
  const T = useT();
  const s = useEngineStatus();
  if (s.state === "idle") return null;
  if (s.state === "ready")
    return (
      <span className="pill pill-ready" title={T("eng_pill_ready_title")}>
        <span className="live-dot" aria-hidden="true" /> {T("eng_pill_ready")}
      </span>
    );
  if (s.state === "error")
    return (
      <span className="pill pill-error" title={s.message}>
        <TriangleAlert className="icon" aria-hidden="true" /> {T("eng_pill_error")}
      </span>
    );
  const p = s.stage === "start" ? 100 : percent(s);
  return (
    <span className="pill pill-loading">
      <span className="pill-bar" style={{ width: `${p}%` }} aria-hidden="true" />
      <span className="pill-text">{s.stage === "start" ? T("eng_pill_starting") : T("eng_pill_loading", { n: p })}</span>
    </span>
  );
}

/** Resolves once the page has loaded and the browser is idle, so the engine download doesn't slow the page down. */
function afterLoad(): Promise<void> {
  return new Promise((resolve) => {
    const idle = () => ("requestIdleCallback" in window ? requestIdleCallback(() => resolve(), { timeout: 2000 }) : setTimeout(resolve, 200));
    if (document.readyState === "complete") idle();
    else window.addEventListener("load", idle, { once: true });
  });
}

/**
 * Starts the engine download, after the page has loaded, when that can't cost mobile data (or the
 * learner allowed it). Returns true while the page should ask first instead.
 */
export function useEngineAutoload(): boolean {
  const allow = useStore((s) => s.settings.mobileData);
  const status = useEngineStatus();
  const [ask, setAsk] = useState(false);
  useEffect(() => {
    if (status.state !== "idle") {
      setAsk(false);
      return;
    }
    let live = true;
    afterLoad()
      .then(() => mayAutoDownload(allow))
      .then((ok) => {
        if (!live) return;
        if (ok) ensureEngine();
        else setAsk(engineSupported());
      });
    return () => {
      live = false;
    };
  }, [allow, status.state]);
  return ask;
}

/** Starts the engine and moves focus to the Check button, since the pressed button goes away. */
function startAndFocusCheck() {
  ensureEngine();
  requestAnimationFrame(() => document.getElementById("check")?.focus());
}

/** Asks before the one-time download when the learner may be on mobile data. */
export function DownloadCard({ what, now = "read the lesson now", button = "Check" }: { what: string; now?: string; button?: string }) {
  const T = useT();
  const allow = useStore((s) => s.settings.mobileData);
  const [mb, setMb] = useState<number | null>(null);
  useEffect(() => {
    downloadMegabytes().then(setMb);
  }, []);
  const size = mb ? `${mb} MB` : T("set_about_15");
  const data = mobileData();
  return (
    <section className="card data-card" aria-labelledby="dl-h">
      <h2 id="dl-h" className="h3">
        <Download className="icon" aria-hidden="true" /> {T("eng_dl_title")}
      </h2>
      <p>
        {T("eng_dl_p1", { what, size })}
      </p>
      <p className="muted small">{data === "yes" ? T("eng_mobile_yes") : T("eng_mobile_unsure")} {T("eng_you_can", { now, button })}</p>
      <div className="actions">
        <button type="button" className="btn btn-primary" onClick={startAndFocusCheck}>
          {T("set_download_now")} ({size})
        </button>
        <label className="inline-check small">
          <input type="checkbox" checked={allow} onChange={(e) => patchSettings({ mobileData: e.target.checked })} /> {T("eng_always_dl")}
        </label>
      </div>
    </section>
  );
}

/** Shown instead of the editor's buttons when this browser can't run the engine. */
export function UnsupportedCard() {
  const T = useT();
  return (
    <section className="card data-card" aria-labelledby="unsup-h">
      <h2 id="unsup-h" className="h3">
        <TriangleAlert className="icon" aria-hidden="true" /> {T("eng_unsup_title")}
      </h2>
      <p>{T("eng_unsup_p")}</p>
    </section>
  );
}

export function EngineErrorCard({ message }: { message: string }) {
  const T = useT();
  return (
    <div className="banner banner-fail" role="alert">
      <span>{T("eng_couldnt_start", { message })}</span>
      <button type="button" className="btn" onClick={startAndFocusCheck}>
        {T("eng_try_again")}
      </button>
    </div>
  );
}

export function EngineReadyNote() {
  const T = useT();
  return (
    <span className="muted small">
      <CircleCheck className="icon ic-good" aria-hidden="true" /> {T("eng_ready_note")}
    </span>
  );
}
