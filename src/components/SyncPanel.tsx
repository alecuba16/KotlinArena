import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getState } from "../state/store";
import { forgetGist, gistConfig, loadFromGist, progressSummary, saveToGist, setGistAuto, setGistToken, syncStatus } from "../lib/sync";
import { useGistToken } from "./SyncIndicator";
import { loginWithGitHub, ghClientId, setGhClientId, type DeviceLoginInfo } from "../lib/ghDevice";
import { startOAuthLogin } from "../lib/ghOAuth";
import { useT } from "../i18n";

/** The GitHub login of the connected account, for display only. Errors ignored. */
async function ghLoginName(token: string): Promise<string | null> {
  try {
    const r = await fetch("https://api.github.com/user", { headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` } });
    if (!r.ok) return null;
    return ((await r.json()) as { login?: string }).login ?? null;
  } catch {
    return null;
  }
}

const TOKEN_URL = "https://github.com/settings/tokens/new?scopes=gist&description=Java%20Arena%20sync";

/**
 * Backup through a private GitHub Gist: log in with GitHub (or paste a token), and
 * the progress, including saved code, syncs between devices automatically. Sits under
 * Settings next to the transfer link and the progress file, which stay the offline options.
 */
export default function SyncPanel({ onMessage }: { onMessage: (m: string) => void }) {
  const T = useT();
  useGistToken(); // re-render this panel when login/logout happens elsewhere (the header indicator)
  const [cfg, setCfg] = useState(gistConfig());
  const [token, setToken] = useState("");
  const [clientInput, setClientInput] = useState(() => ghClientId());
  const [clientSaved, setClientSaved] = useState(false);
  const [clientSetupOpen, setClientSetupOpen] = useState(false);
  const ghClientIdNow = ghClientId();
  const hasBundledId = !!(import.meta.env.VITE_GH_CLIENT_ID as string | undefined)?.trim();
  const [busy, setBusy] = useState(false);
  const [ghState, setGhState] = useState<{ phase: "idle" | "asking" | "waiting" | "error"; info?: DeviceLoginInfo; message?: string }>({ phase: "idle" });
  const [ghName, setGhName] = useState<string | null>(null);
  const ghAbort = useRef<AbortController | null>(null);
  const status = useSyncExternalStore(syncStatus.subscribe, syncStatus.get);

  useEffect(() => {
    const c = gistConfig();
    if (c) ghLoginName(c.token).then(setGhName);
  }, [cfg]);

  const ghLogin = async () => {
    // The friendly path: redirect to GitHub, approve, land back with a token.
    try {
      await startOAuthLogin();
      return; // the browser is leaving; nothing after this runs
    } catch (e) {
      onMessage((e as Error).message);
    }
  };

  const ghLoginDevice = async () => {
    const abort = new AbortController();
    ghAbort.current = abort;
    setGhState({ phase: "asking" });
    try {
      const tok = await loginWithGitHub(
        (info) => {
          setGhState({ phase: "waiting", info });
          onMessage(T("sp_enter_code", { code: info.userCode }));
        },
        abort.signal
      );
      setGistToken(tok, true);
      setGhState({ phase: "idle" });
      setCfg(gistConfig());
      onMessage(T("sp_logged_in"));
      await gist("load");
      await gist("save");
    } catch (e) {
      if ((e as Error).name === "AbortError") {
        setGhState({ phase: "idle" });
        onMessage(T("sp_cancelled"));
        return;
      }
      setGhState({ phase: "error", message: (e as Error).message });
      onMessage((e as Error).message);
    } finally {
      ghAbort.current = null;
    }
  };

  const gist = async (what: "save" | "load") => {
    setBusy(true);
    try {
      if (what === "save") {
        await saveToGist();
        onMessage(T("sp_saved"));
      } else {
        const found = await loadFromGist();
        onMessage(found ? T("sp_loaded", { summary: progressSummary(getState()) }) : T("sp_no_progress"));
      }
      setCfg(gistConfig());
    } catch (e) {
      onMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="card sync-card" aria-labelledby="sync-h">
      <h2 className="h3" id="sync-h">
        {T("sp_title")}
      </h2>
      <p className="muted small">
        {T("sp_lead")}
      </p>

      {ghState.phase === "waiting" && ghState.info && (
        <div className="transfer">
          <p className="small">
            <label htmlFor="gh-user-code">
              {T("sp_enter_1")}{" "}
              <a href={ghState.info.verificationUrl} target="_blank" rel="noopener noreferrer">
                github.com/login/device<span className="visually-hidden">{T("app_opens_new_tab_paren")}</span>
              </a>
              {T("sp_enter_2")}
            </label>
          </p>
          <div id="gh-user-code" className="user-code" tabIndex={0} aria-readonly="true" onFocus={(e) => window.getSelection()?.selectAllChildren(e.currentTarget)}>
            {ghState.info.userCode}
          </div>
          <div className="actions">
            <button
              className="btn"
              onClick={async () => {
                await navigator.clipboard.writeText(ghState.info!.userCode);
                onMessage(T("sp_code_copied"));
              }}
            >
              {T("sp_copy_code")}
            </button>
            <button className="btn btn-ghost" onClick={() => ghAbort.current?.abort()}>
              {T("common_cancel")}
            </button>
          </div>
          <p className="small muted" role="status">
            {T("sp_waiting")}
          </p>
        </div>
      )}
      {ghState.phase === "error" && ghState.message && (
        <p className="small bad" role="status">
          {ghState.message}{" "}
          <button className="btn" onClick={() => setGhState({ phase: "idle" })}>
            {T("eng_try_again")}
          </button>
        </p>
      )}
      {cfg ? (
        <>
          <p className="small">
            {T("sp_connected", { as: ghName ? T("sp_as", { name: ghName }) : ""})}
            {cfg.last ? " " + T("sp_last_synced", { when: new Date(cfg.last).toLocaleString() }) : ""}
          </p>
          <div className="actions">
            <button className="btn" onClick={() => gist("save")} disabled={busy}>
              {T("sp_save_now")}
            </button>
            <button className="btn" onClick={() => gist("load")} disabled={busy}>
              {T("sp_load_merge")}
            </button>
            <label className="inline-check">
              <input
                type="checkbox"
                checked={cfg.auto}
                onChange={(e) => {
                  setGistAuto(e.target.checked);
                  setCfg(gistConfig());
                }}
              />{" "}
              {T("sp_sync_auto")}
            </label>
            <button
              className="btn btn-ghost"
              onClick={() => {
                forgetGist();
                setCfg(null);
                onMessage(T("sp_token_removed"));
              }}
            >
              {T("sp_disconnect")}
            </button>
          </div>
          {status.state !== "idle" && (
            <p className={"small " + (status.state === "error" ? "bad" : "muted")} role="status">
              {status.message}
            </p>
          )}
        </>
      ) : (
        <>
          {ghClientIdNow && ghState.phase !== "waiting" && (
            <>
              <div className="actions">
                <button className="btn btn-primary" onClick={ghLogin} disabled={busy || ghState.phase === "asking"}>
                  {T("sp_log_in")}
                </button>
              </div>
              <p className="muted small" role="status">
                {T("sp_one_tap")}
              </p>
              <details className="small">
                <summary>{T("sp_login_no_leave")}</summary>
                <div className="actions">
                  <button className="btn" onClick={ghLoginDevice} disabled={busy || ghState.phase === "asking"}>
                    {ghState.phase === "asking" ? T("sp_contacting") : T("sp_device_code")}
                  </button>
                </div>
                <p className="muted small">{T("sp_device_code_p")}</p>
              </details>
            </>
          )}
          {!ghClientIdNow && !hasBundledId && (
            <div className="gh-client-setup">
              <div className="actions">
                <button className="btn btn-primary" onClick={() => setClientSetupOpen(true)}>
                  {T("sp_log_in")}
                </button>
              </div>
              <p className="muted small">{T("sp_one_tap_setup")}</p>
              <details className="small" open={clientSetupOpen} onToggle={(e) => setClientSetupOpen((e.currentTarget as HTMLDetailsElement).open)}>
                <summary>{T("sp_setup_first")}</summary>
                <p className="muted small">
                  {T("sp_setup_p")}
                </p>
                <form
                  className="actions"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setGhClientId(clientInput);
                    setClientSaved(true);
                    onMessage(clientInput.trim() ? T("sp_client_saved") : T("sp_client_cleared"));
                  }}
                >
                  <input
                    className="answer-input"
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Ov23li…"
                    aria-label={T("sp_client_aria")}
                    value={clientInput}
                    onChange={(e) => {
                      setClientInput(e.target.value);
                      setClientSaved(false);
                    }}
                  />
                  <button className="btn btn-primary" disabled={!clientInput.trim() || clientInput.trim() === ghClientIdNow}>
                    {T("sp_save")}
                  </button>
                </form>
                {clientSaved && (
                  <p className="small" role="status">
                    {T("sp_client_in_browser")}
                  </p>
                )}
              </details>
            </div>
          )}
          {!ghClientIdNow && (
            <ol className="small steps-ol">
              <li>
                <a href={TOKEN_URL} target="_blank" rel="noopener noreferrer">
                  {T("sp_create_token")}<span className="visually-hidden">{T("app_opens_new_tab_paren")}</span>
                </a>{" "}
                {T("sp_token_gist")}
              </li>
              <li>{T("sp_paste_connect")}</li>
            </ol>
          )}
          <details className="small">
            <summary>{ghClientIdNow ? T("sp_token_instead") : T("sp_paste_token")}</summary>
            {ghClientIdNow && (
              <ol className="small steps-ol">
                <li>
                  <a href={TOKEN_URL} target="_blank" rel="noopener noreferrer">
                    {T("sp_create_token")}<span className="visually-hidden">{T("app_opens_new_tab_paren")}</span>
                  </a>{" "}
                  {T("sp_token_gist")}
                </li>
                <li>{T("sp_paste_connect")}</li>
              </ol>
            )}
            <form
              className="actions"
              onSubmit={async (e) => {
                e.preventDefault();
                if (!token.trim()) return;
                setGistToken(token, true);
                setCfg(gistConfig());
                setToken("");
                await gist("load");
                await gist("save");
              }}
            >
              <input className="answer-input" type="password" autoComplete="off" placeholder="ghp_..." aria-label={T("sp_token_aria")} value={token} onChange={(e) => setToken(e.target.value)} />
              <button className="btn btn-primary" disabled={!token.trim() || busy}>
                {T("sp_connect")}
              </button>
            </form>
          </details>
          <p className="muted small">{T("sp_token_note")}</p>
        </>
      )}
    </section>
  );
}