import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { finishOAuthLogin, oauthReturnPath } from "../lib/ghOAuth";
import { setGistToken, loadFromGist, saveToGist, gistConfig } from "../lib/sync";
import { useTitle } from "../lib/title";

// GitHub sends the learner back here with ?code=... after they approve.
// We exchange the code for a token right away (it expires in ~10 minutes and
// can only be used once), save it, sync the gist, and go back where they came from.
export default function OAuthCallback() {
  useTitle("GitHub login");
  const [state, setState] = useState<"working" | "done" | "error">("working");
  const [message, setMessage] = useState("");
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const run = async () => {
      const code = params.get("code");
      const ghError = params.get("error_description") ?? params.get("error");
      if (!code) {
        setState("error");
        setMessage(ghError || "GitHub did not send a login code back. Start the login again.");
        return;
      }
      const result = await finishOAuthLogin(code);
      if (!result.ok) {
        setState("error");
        setMessage(result.error);
        return;
      }
      setGistToken(result.token, true);
      try {
        await loadFromGist();
        await saveToGist();
      } catch {
        /* the token works; the sync itself can fail offline, that is fine here */
      }
      if (!gistConfig()) {
        setState("error");
        setMessage("The login worked but the token could not be saved in this browser.");
        return;
      }
      setState("done");
      window.setTimeout(() => navigate(oauthReturnPath(), { replace: true }), 1200);
    };
    run();
  }, [params, navigate]);

  return (
    <section className="card" aria-labelledby="oauth-cb-h">
      <h2 className="h3" id="oauth-cb-h">
        GitHub login
      </h2>
      {state === "working" && (
        <p className="small" role="status">
          Finishing the GitHub login…
        </p>
      )}
      {state === "done" && (
        <p className="small" role="status">
          Logged in. Your progress is syncing. Going back…
        </p>
      )}
      {state === "error" && (
        <>
          <p className="small bad" role="alert">
            {message}
          </p>
          <div className="actions">
            <Link className="btn" to="/settings">
              Back to sync settings
            </Link>
          </div>
        </>
      )}
    </section>
  );
}