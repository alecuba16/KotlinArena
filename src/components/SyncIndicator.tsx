import { useSyncExternalStore } from "react";
import { Link } from "react-router-dom";
import { gistConfig, syncStatus } from "../lib/sync";
import { subscribe } from "../state/store";
import { useT } from "../i18n";

/** The GitHub mark, drawn inline (lucide dropped its brand icons, so the panel and the
 * header share this copy of the standard 16x16 path). */
function GitHubMark() {
  return (
    <svg className="icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.4 7.86 10.91.58.11.79-.25.79-.56v-2.07c-3.2.7-3.87-1.36-3.87-1.36-.53-1.33-1.28-1.68-1.28-1.68-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.18 1.18a11.1 11.1 0 0 1 5.78 0c2.21-1.49 3.18-1.18 3.18-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.09 0 4.42-2.7 5.4-5.26 5.68.41.36.78 1.05.78 2.12v3.15c0 .31.21.68.8.56A11.52 11.52 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
    </svg>
  );
}

// Bumped by emitChange() whenever the gist config (or any store state) changes,
// so useSyncExternalStore re-renders and the fresh gistConfig() is read.
let version = 0;
const bump = () => version++;

/**
 * A shared hook for the header indicator and the sync panel: true when a gist
 * token is stored. Login, disconnect and every gist write notify store
 * subscribers, so both views re-read localStorage and stay in step.
 */
export function useGistToken(): boolean {
  useSyncExternalStore(
    (onStoreChange) => subscribe(() => { bump(); onStoreChange(); }),
    () => version,
    () => version,
  );
  return !!gistConfig();
}

/** The GitHub mark with a status dot in the top bar: green when a token is stored
 * and sync is fine, amber while syncing, red when the last sync failed. Hidden when logged out. */
export default function SyncIndicator() {
  const T = useT();
  const connected = useGistToken();
  const status = useSyncExternalStore(syncStatus.subscribe, syncStatus.get);

  if (!connected) return null; // logged out: no icon, the sync panel invites login instead

  const tone = status.state === "error" ? "err" : status.state === "syncing" ? "busy" : "ok";
  const label =
    status.state === "error"
      ? T("si_sync_problem", { message: status.message })
      : status.state === "syncing"
        ? status.message || T("si_syncing")
        : T("si_logged_in");
  return (
    <Link to="/settings#sync" className="icon-btn sync-ind" data-tone={tone} title={label} aria-label={label}>
      <GitHubMark />
      <span className="sync-dot" aria-hidden="true" />
    </Link>
  );
}
