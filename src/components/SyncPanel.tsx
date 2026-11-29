import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getState } from "../state/store";
import { forgetGist, gistConfig, loadFromGist, progressSummary, saveToGist, setGistAuto, setGistToken, syncStatus } from "../lib/sync";
import { useGistToken } from "./SyncIndicator";
import { loginWithGitHub, ghClientId, setGhClientId, type DeviceLoginInfo } from "../lib/ghDevice";
import { startOAuthLogin } from "../lib/ghOAuth";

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
  useGistToken(); // re-render this panel when login/logout happens elsewhere (the header indicator)
  const [cfg, setCfg] = useState(gistConfig());
  const [token, setToken] = useState("");
  const [clientInput, setClientInput] = useState(() => {
    try {
      return localStorage.getItem("javaarena-gh-client-id") ?? "";
    } catch {
      return "";
    }
  });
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
          onMessage(`Enter this code at github.com/login/device: ${info.userCode}`);
        },
        abort.signal
      );
      setGistToken(tok, true);
      setGhState({ phase: "idle" });
      setCfg(gistConfig());
      onMessage("Logged in with GitHub. Syncing your gist.");
      await gist("load");
      await gist("save");
    } catch (e) {
      if ((e as Error).name === "AbortError") {
        setGhState({ phase: "idle" });
        onMessage("GitHub login cancelled.");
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
        onMessage("Saved to your private gist.");
      } else {
        const found = await loadFromGist();
        onMessage(found ? "Loaded from your gist and merged: " + progressSummary(getState()) + "." : "No saved progress in your gists yet. Press Save to create it.");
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
        GitHub backup and sync
      </h2>
      <p className="muted small">
        Progress is saved in this browser. A private gist in your GitHub account keeps a backup with your saved code and moves it between your devices on its own.
      </p>

      {ghState.phase === "waiting" && ghState.info && (
        <div className="transfer">
          <p className="small">
            <label htmlFor="gh-user-code">
              Enter this code at{" "}
              <a href={ghState.info.verificationUrl} target="_blank" rel="noopener noreferrer">
                github.com/login/device<span className="visually-hidden"> (opens in a new tab)</span>
              </a>
              , then come back here:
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
                onMessage("Code copied. Paste it at github.com/login/device.");
              }}
            >
              Copy code
            </button>
            <button className="btn btn-ghost" onClick={() => ghAbort.current?.abort()}>
              Cancel
            </button>
          </div>
          <p className="small muted" role="status">
            Waiting for GitHub…
          </p>
        </div>
      )}
      {ghState.phase === "error" && ghState.message && (
        <p className="small bad" role="status">
          {ghState.message}{" "}
          <button className="btn" onClick={() => setGhState({ phase: "idle" })}>
            Try again
          </button>
        </p>
      )}
      {cfg ? (
        <>
          <p className="small">
            Connected{ghName ? ` as @${ghName}` : ""}. Progress is stored in a secret gist in your GitHub account, including your saved code.
            {cfg.last ? ` Last synced ${new Date(cfg.last).toLocaleString()}.` : ""}
          </p>
          <div className="actions">
            <button className="btn" onClick={() => gist("save")} disabled={busy}>
              Save now
            </button>
            <button className="btn" onClick={() => gist("load")} disabled={busy}>
              Load and merge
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
              Sync automatically
            </label>
            <button
              className="btn btn-ghost"
              onClick={() => {
                forgetGist();
                setCfg(null);
                onMessage("Token removed from this browser. Your gist is still on GitHub.");
              }}
            >
              Disconnect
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
                  Log in with GitHub
                </button>
              </div>
              <p className="muted small" role="status">
                One tap: GitHub opens, approve there, and you are back. No tokens to copy.
              </p>
              <details className="small">
                <summary>Login without leaving this screen</summary>
                <div className="actions">
                  <button className="btn" onClick={ghLoginDevice} disabled={busy || ghState.phase === "asking"}>
                    {ghState.phase === "asking" ? "Contacting GitHub…" : "Use a device code"}
                  </button>
                </div>
                <p className="muted small">Shows a code to type at github.com/login/device from any device.</p>
              </details>
            </>
          )}
          {!ghClientIdNow && !hasBundledId && (
            <div className="gh-client-setup">
              <div className="actions">
                <button className="btn btn-primary" onClick={() => setClientSetupOpen(true)}>
                  Log in with GitHub
                </button>
              </div>
              <p className="muted small">One tap once set up: GitHub opens, approve there, and you are back.</p>
              <details className="small" open={clientSetupOpen} onToggle={(e) => setClientSetupOpen((e.currentTarget as HTMLDetailsElement).open)}>
                <summary>Set it up first (one paste, once)</summary>
                <p className="muted small">
                  Paste the client id of a GitHub OAuth app (github.com → Settings → Developer settings → OAuth Apps). It is not a secret; it just identifies this app to GitHub.
                </p>
                <form
                  className="actions"
                  onSubmit={(e) => {
                    e.preventDefault();
                    setGhClientId(clientInput);
                    setClientSaved(true);
                    onMessage(clientInput.trim() ? "Client id saved. You can log in with GitHub now." : "Client id cleared.");
                  }}
                >
                  <input
                    className="answer-input"
                    type="text"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Ov23li…"
                    aria-label="GitHub OAuth app client id"
                    value={clientInput}
                    onChange={(e) => {
                      setClientInput(e.target.value);
                      setClientSaved(false);
                    }}
                  />
                  <button className="btn btn-primary" disabled={!clientInput.trim() || clientInput.trim() === ghClientIdNow}>
                    Save
                  </button>
                </form>
                {clientSaved && (
                  <p className="small" role="status">
                    Saved in this browser. Clear the field and save again to remove it.
                  </p>
                )}
              </details>
            </div>
          )}
          {!ghClientIdNow && (
            <ol className="small steps-ol">
              <li>
                <a href={TOKEN_URL} target="_blank" rel="noopener noreferrer">
                  Create a GitHub token<span className="visually-hidden"> (opens in a new tab)</span>
                </a>{" "}
                with only the <b>gist</b> box ticked. Pick an expiry you're happy with.
              </li>
              <li>Paste it below and connect. Do the same on your other devices with the same token.</li>
            </ol>
          )}
          <details className="small">
            <summary>{ghClientIdNow ? "Use a token instead" : "Paste a token"}</summary>
            {ghClientIdNow && (
              <ol className="small steps-ol">
                <li>
                  <a href={TOKEN_URL} target="_blank" rel="noopener noreferrer">
                    Create a GitHub token<span className="visually-hidden"> (opens in a new tab)</span>
                  </a>{" "}
                  with only the <b>gist</b> box ticked. Pick an expiry you're happy with.
                </li>
                <li>Paste it below and connect. Do the same on your other devices with the same token.</li>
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
              <input className="answer-input" type="password" autoComplete="off" placeholder="ghp_..." aria-label="GitHub token with the gist permission" value={token} onChange={(e) => setToken(e.target.value)} />
              <button className="btn btn-primary" disabled={!token.trim() || busy}>
                Connect
              </button>
            </form>
          </details>
          <p className="muted small">The token stays in this browser and is only sent to GitHub. It is never included in exports or transfer links.</p>
        </>
      )}
    </section>
  );
}