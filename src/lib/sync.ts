// Backup and sync of progress through a private GitHub Gist, using the OAuth
// login (ghOAuth/ghDevice) or a token the learner creates. The gist holds the
// same JSON as a progress file (lib/transfer's fileText/parseFile), so a gist
// backup and a file backup are interchangeable.
import { emitChange, getState, importProgress, readPlayground, subscribe, type State } from "../state/store";
import { encodeTransfer, fileText, makeTransfer, mergeTransfer, parseFile, type Transfer } from "./transfer";
import { publicLink, SITE_URL } from "./site";

// ------------------------------------------------------------ helpers

/** What the connected account's gist holds: everything, including saved code and the Playground program. */
function backupTransfer(): Transfer {
  return makeTransfer(getState(), readPlayground(), true, Date.now());
}

/** The gist's file: the progress-file JSON, tagged with the site's address. */
export function gistFileText(): string {
  return fileText(backupTransfer(), SITE_URL);
}

/** The summary shown in the sync panel: what this browser's progress holds. */
export function progressSummary(s: State): string {
  const steps = Object.values(s.steps).filter((x) => x.done).length;
  return `${steps} lesson step${steps === 1 ? "" : "s"}, ${s.dm.kills} Deathmatch kills, best streak ${s.dm.best.deathmatch}`;
}

/** Merges gist or file progress text into this browser. Throws TransferError when it isn't progress JSON. */
export function mergeFromTransferText(text: string): void {
  const t = parseFile(text);
  const m = mergeTransfer(getState(), readPlayground(), t);
  importProgress(m.state, m.playground);
}

/** A progress-only transfer link to this browser's current progress. */
export async function makeTransferLink(): Promise<string> {
  const t = makeTransfer(getState(), readPlayground(), false, Date.now());
  return publicLink("transfer/") + "#" + (await encodeTransfer(t));
}

// ------------------------------------------------------------ GitHub Gist
const GIST_KEY = "kotlin-arena-gist";
/** Pre-rebrand key: read for learners who saved a token before the rename, then dropped. */
const GIST_KEY_OLD = "javaarena-gist";
const FILE = "kotlin-arena-progress.json";
type GistConfig = { token: string; id?: string; auto: boolean; last?: number };

export function gistConfig(): GistConfig | null {
  try {
    const raw = localStorage.getItem(GIST_KEY) ?? localStorage.getItem(GIST_KEY_OLD);
    if (raw === null) return null;
    const cfg = JSON.parse(raw) as GistConfig;
    // Move the config to the new key once, so the old one stops shadowing future saves.
    if (localStorage.getItem(GIST_KEY) === null) localStorage.setItem(GIST_KEY, raw);
    localStorage.removeItem(GIST_KEY_OLD);
    return cfg;
  } catch {
    return null;
  }
}
function setConfig(c: GistConfig | null) {
  try {
    if (c) localStorage.setItem(GIST_KEY, JSON.stringify(c));
    else {
      localStorage.removeItem(GIST_KEY);
      localStorage.removeItem(GIST_KEY_OLD);
    }
  } catch {
    /* storage blocked */
  }
  // The header indicator reads this config; without the nudge it would keep a
  // stale green dot after connect/disconnect until the next unrelated change.
  emitChange();
}
export function setGistToken(token: string, auto: boolean) {
  const prev = gistConfig();
  setConfig({ token: token.trim(), id: prev?.token === token.trim() ? prev.id : undefined, auto });
}
export function setGistAuto(auto: boolean) {
  const c = gistConfig();
  if (c) setConfig({ ...c, auto });
}
export function forgetGist() {
  setConfig(null);
}

async function api(path: string, token: string, init: RequestInit = {}) {
  const r = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "X-GitHub-Api-Version": "2022-11-28", ...(init.body ? { "Content-Type": "application/json" } : {}) },
  });
  if (r.status === 401) throw new Error("GitHub rejected the token. Check it hasn't expired and has the gist permission.");
  if (r.status === 403 || r.status === 404) throw new Error("The token can't reach your gists. Make sure it has the gist permission.");
  if (!r.ok) throw new Error(`GitHub answered ${r.status}.`);
  return r.json();
}

async function findGist(c: GistConfig): Promise<string | undefined> {
  if (c.id) return c.id;
  for (let page = 1; page <= 5; page++) {
    const list = (await api(`/gists?per_page=100&page=${page}`, c.token)) as { id: string; files: Record<string, unknown> }[];
    const hit = list.find((g) => FILE in g.files);
    if (hit) return hit.id;
    if (list.length < 100) break;
  }
  return undefined;
}

/** Download the saved progress (if any) and merge it into this browser. Returns false when nothing was saved yet. */
export async function loadFromGist(): Promise<boolean> {
  const c = gistConfig();
  if (!c) throw new Error("Add a GitHub token first.");
  const id = await findGist(c);
  if (!id) return false;
  const g = (await api(`/gists/${id}`, c.token)) as { files: Record<string, { content?: string; truncated?: boolean; raw_url: string }> };
  const f = g.files[FILE];
  if (!f) return false;
  const text = f.truncated || f.content == null ? await (await fetch(f.raw_url)).text() : f.content;
  mergeFromTransferText(text);
  setConfig({ ...c, id, last: Date.now() });
  return true;
}

/** Upload this browser's progress to the private gist (creating it the first time). */
export async function saveToGist(): Promise<void> {
  const c = gistConfig();
  if (!c) throw new Error("Add a GitHub token first.");
  const id = await findGist(c);
  const body = JSON.stringify({ description: "Kotlin Arena progress", files: { [FILE]: { content: gistFileText() } }, ...(id ? {} : { public: false }) });
  const g = (await api(id ? `/gists/${id}` : "/gists", c.token, { method: id ? "PATCH" : "POST", body })) as { id: string };
  setConfig({ ...c, id: g.id, last: Date.now() });
}

export type SyncStatus = { state: "idle" | "syncing" | "ok" | "error"; message: string };
let status: SyncStatus = { state: "idle", message: "" };
const statusListeners = new Set<() => void>();
function setStatus(s: SyncStatus) {
  status = s;
  statusListeners.forEach((l) => l());
}
export const syncStatus = {
  get: () => status,
  subscribe: (fn: () => void) => {
    statusListeners.add(fn);
    return () => statusListeners.delete(fn);
  },
};

let started = false;
/**
 * With automatic sync on: merge from the gist when the site opens, then save a
 * minute after progress changes (and when the tab is hidden).
 */
export function startAutoSync() {
  if (started) return;
  started = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let dirty = false;
  const save = async () => {
    if (!dirty || !gistConfig()?.auto) return;
    dirty = false;
    try {
      setStatus({ state: "syncing", message: "Saving to your gist" });
      await saveToGist();
      setStatus({ state: "ok", message: "Saved to your gist" });
    } catch (e) {
      setStatus({ state: "error", message: (e as Error).message });
    }
  };
  const c = gistConfig();
  if (c?.auto) {
    setStatus({ state: "syncing", message: "Loading from your gist" });
    loadFromGist()
      .then(() => setStatus({ state: "ok", message: "Up to date with your gist" }))
      .catch((e) => setStatus({ state: "error", message: (e as Error).message }));
  }
  subscribe(() => {
    if (!gistConfig()?.auto) return;
    dirty = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(save, 60_000);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") void save();
  });
}