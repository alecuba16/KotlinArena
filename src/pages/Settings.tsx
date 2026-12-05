import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { clearEngineCache, downloadMegabytes, engineCached, engineSupported, ensureEngine } from "../engine/client";
import { patchSettings, resetProgress, useStore, type Lang, type Theme } from "../state/store";
import { challengesDone, stepsDone } from "../state/derived";
import { TEXT_SIZES } from "../lib/appearance";
import { useTitle } from "../lib/title";
import { useEngineStatus } from "../components/Engine";
import { ProgressTransfer } from "../components/Transfer";
import SyncPanel from "../components/SyncPanel";
import { useT } from "../i18n";

const THEMES: { value: Theme; key: string }[] = [
  { value: "system", key: "set_theme_system" },
  { value: "light", key: "set_theme_light" },
  { value: "dark", key: "set_theme_dark" },
];

const LANGS: { value: Lang; label: string }[] = [
  { value: "en", label: "English" },
  { value: "es", label: "Español" },
];

export default function Settings() {
  const T = useT();
  useTitle(T("footer_settings"));
  const s = useStore((x) => x);
  const status = useEngineStatus();
  const [mb, setMb] = useState<number | null>(null);
  const [cached, setCached] = useState<boolean | null>(null);
  const [message, setMessage] = useState("");
  useEffect(() => {
    downloadMegabytes().then(setMb);
    engineCached().then(setCached);
  }, [status.state]);

  return (
    <div className="narrow settings">
      <div className="page-head">
        <h1>{T("footer_settings")}</h1>
        <p className="muted">{T("set_lead")}</p>
      </div>

      <section className="card" aria-labelledby="look-h">
        <h2 id="look-h" className="h3">
          {T("set_appearance")}
        </h2>
        <fieldset className="radio-row">
          <legend>{T("app_theme")}</legend>
          {THEMES.map((t) => (
            <label key={t.value}>
              <input type="radio" name="theme" value={t.value} checked={s.settings.theme === t.value} onChange={() => patchSettings({ theme: t.value })} /> {T(t.key)}
            </label>
          ))}
        </fieldset>
        <fieldset className="radio-row">
          <legend>{T("set_text_size")}</legend>
          {TEXT_SIZES.map((t) => (
            <label key={t.value}>
              <input type="radio" name="size" value={t.value} checked={s.settings.textScale === t.value} onChange={() => patchSettings({ textScale: t.value })} /> {T("set_size_" + t.value)}
            </label>
          ))}
        </fieldset>
        <fieldset className="radio-row">
          <legend>Language / Idioma</legend>
          {LANGS.map((l) => (
            <label key={l.value}>
              <input type="radio" name="lang" value={l.value} checked={s.settings.lang === l.value} onChange={() => patchSettings({ lang: l.value })} /> {l.label}
            </label>
          ))}
        </fieldset>
      </section>

      <section className="card" aria-labelledby="engine-h">
        <h2 id="engine-h" className="h3">
          {T("set_engine")}
        </h2>
        {!engineSupported() ? (
          <p>{T("set_engine_unsupported")}</p>
        ) : (
          <>
            <p>
              {T("set_engine_dl", { mb: mb ? `${mb} MB` : T("set_about_15") })}{" "}
              {status.state === "ready" ? T("set_engine_running") : cached ? T("set_engine_saved") : cached === false ? T("set_engine_not_dl") : ""}
            </p>
            <label className="inline-check">
              <input type="checkbox" checked={s.settings.mobileData} onChange={(e) => patchSettings({ mobileData: e.target.checked })} /> {T("set_mobile_data")}
            </label>
            <div className="actions">
              {status.state !== "ready" && status.state !== "loading" && (
                <button type="button" className="btn" onClick={() => ensureEngine()}>
                  {T("set_download_now")}
                </button>
              )}
              {cached && (
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={async () => {
                    await clearEngineCache();
                    setCached(false);
                    setMessage(T("set_engine_removed"));
                  }}
                >
                  {T("set_remove_engine")}
                </button>
              )}
            </div>
            <p className="muted small">
              <a href={import.meta.env.BASE_URL + "bench/"}>{T("set_bench")}</a>{T("set_bench_p")}
            </p>
          </>
        )}
      </section>

      <section className="card" aria-labelledby="progress-h" id="your-progress">
        <h2 id="progress-h" className="h3">
          {T("set_your_progress")}
        </h2>
        <p>
          {T("set_progress_stats", { steps: stepsDone(s), step_steps: T(stepsDone(s) === 1 ? "set_step" : "set_steps"), ch: challengesDone(s), challenge_challenges: T(challengesDone(s) === 1 ? "set_challenge" : "set_challenges") })}
        </p>
        <p>
          <Link to="/record/">{T("about_record_link")}</Link>{T("record_p_settings")}
        </p>
        <ProgressTransfer />
        <h3 className="h4">{T("set_start_over")}</h3>
        <div className="actions">
          <button
            type="button"
            className="btn btn-danger"
            onClick={() => {
              if (!confirm(T("set_confirm_reset"))) return;
              resetProgress();
              setMessage(T("set_reset_done"));
            }}
          >
            {T("set_delete_all")}
          </button>
        </div>
      </section>

      {/* The header's sync indicator deep-links here (#sync). */}
      <div id="sync">
        <SyncPanel onMessage={setMessage} />
      </div>
      <p role="status" className="small">
        {message}
      </p>
    </div>
  );
}
