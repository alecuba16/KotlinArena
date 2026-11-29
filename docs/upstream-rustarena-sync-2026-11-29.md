# Upstream RustArena updates to port - 2026-11-29

Notes for the Java-Arena session. RustArena (`alecuba16/RustArena`, all
deployed live at https://alecuba16.github.io/RustArena/) shipped three changes
today. This file is the complete porting brief; reference files are on GitHub
in the repo above, commits `c357fbb`, `1f172c5`, `c61418f`.

## 1. APK release pipeline removed (commit c357fbb)

GitHub Pages is now the only delivery channel for RustArena. Deleted:

- `.github/workflows/release.yml` (tag push built a debug APK + web zip into a
  GitHub release)
- `scripts/android/` entirely: `build-apk.sh`, `AndroidManifest.xml`,
  `MainActivity.java`, `BridgeProvider.java`, README, debug keystore
- the two `scripts/android` entries from `.gitignore`

Related source cleanup that shipped with it:

- `src/lib/platform.ts`: the `AndroidBridge` type is renamed `HostBridge`
  (the `window.RustArena` key itself is unchanged, only the type name and
  comments). Comments no longer mention the APK or MainActivity.
- `src/lib/ghOAuth.ts`, `src/lib/site.ts`: APK comment references removed,
  no logic changes.

**Java-Arena decision needed:** your migration renamed the Android package to
`app.javaarena` and kept the APK build. Ask the user whether Java-Arena
should also go Pages-only (then delete the same files the same way) or keep
its APK. The RustArena reasoning: the site is a static SPA, GitHub Pages
serves it free, the APK doubled the release work and CI time.

## 2. GitHub sync indicator in the header (commit 1f172c5)

The main feature to implement in the Java flavor.

New `src/components/SyncIndicator.tsx`: a GitHub mark (lucide-react `Github`
icon) in the `topbar-right` slot of the header, between the runner badge and
the arena switcher, with a small status dot pinned to the icon's corner.

- green (`--good`): gist token stored, sync fine
- amber (`--warn`): a sync is running
- red (`--bad`): the last sync failed (the icon itself also turns red-bordered)
- no icon at all when logged out
- clicking it opens `/profile#sync`: the SyncPanel on the Profile page is
  wrapped in `<div id="sync" className="scroll-target">`, and
  `.scroll-target { scroll-margin-top: calc(var(--header-h) + 0.75rem); }`
  makes the anchor land below the fixed header
- icon-only control done right: `title` + `aria-label` describing the current
  state, `cursor: pointer`, keyboard focusable, 47px tap target on phones,
  same spot on mobile as desktop

The file also exports `useGistToken()`, the shared hook both the indicator and
`SyncPanel` use to know whether a token is stored.

### Critical bug fix - do not skip

Disconnecting in the SyncPanel must update the header icon in the same session,
without a reload. Out of the box it does not: the gist config lives in
localStorage under `rustarena-gist`, and `forgetGist()`/`setConfig()` never
notify anyone, so anything reading `gistConfig()` stays stale. In RustArena:

- `src/state/store.ts` gained:

  ```ts
  /** Notify store subscribers that a localStorage-backed setting changed (gist token connect/disconnect), without touching progress state. */
  export function emitChange() {
    listeners.forEach((l) => l());
  }
  ```

- `src/lib/sync.ts` `setConfig()` calls `emitChange()` after every localStorage
  write (comment: "The header indicator reads this config; without the nudge
  it would keep a stale green dot after connect/disconnect until the next
  unrelated change.")

- the hook subscribes with a changing snapshot:

  ```ts
  let version = 0;
  const bump = () => version++;
  useSyncExternalStore(
    (onStoreChange) => subscribe(() => {
      bump();
      onStoreChange();
    }),
    () => version,
    () => version
  );
  return !!gistConfig();
  ```

  The trap: a constant snapshot like `() => 0` never changes, so
  `useSyncExternalStore` never re-renders. The version counter is what makes
  it work.

### CSS added (next to `.live-dot` in styles.css)

```css
/* GitHub sync indicator in the top bar: the mark plus a status dot pinned to
   its corner. Green = synced, amber = syncing, red = the last sync failed. */
.sync-ind { position: relative; }
.sync-dot { position: absolute; right: -3px; bottom: -3px; width: 0.55rem; height: 0.55rem; border-radius: 50%; background: var(--good); border: 2px solid var(--topbar-bg); }
.sync-ind[data-tone="busy"] .sync-dot { background: var(--warn); }
.sync-ind[data-tone="err"] .sync-dot { background: var(--bad); }
.sync-ind[data-tone="err"] { color: var(--bad); border-color: var(--fail-line); }
/* Anchors deep-linking into a page (the sync icon goes to /profile#sync) must
   land below the fixed header, not under it. */
.scroll-target { scroll-margin-top: calc(var(--header-h) + 0.75rem); }
```

### Component logic

Tone comes from the existing `syncStatus` store:
`useSyncExternalStore(syncStatus.subscribe, syncStatus.get)`.
`if (!connected) return null` first; then
`tone = status.state === "error" ? "err" : status.state === "syncing" ? "busy" : "ok"`.
Label text: error -> `Sync problem: ${status.message}`, syncing ->
`status.message || "Syncing with your gist"`, else "Logged in with GitHub.
Progress syncs to your private gist." (adapt the wording to Java-Arena).
Uses the existing `.icon-btn` class so it inherits the site's icon button
styling.

## 3. e2e regression test (commits 1f172c5 + c61418f)

`scripts/e2e.mjs` gained "sync: header shows the GitHub mark with a status
dot only while connected":

1. logged out: `.sync-ind` must not exist
2. `localStorage.setItem("rustarena-gist", JSON.stringify({ token: "ghp_e2e", auto: false }))`
   (`auto: false` so startAutoSync never phones GitHub with the fake token;
   the tone stays "ok" like a manual-sync session)
3. icon appears, `aria-label` matches `/Logged in with GitHub/`
4. href tail must match `/\/profile#sync$/` - NOT exact equality: on Pages
   the href carries the base path (`/RustArena/`, for you `/Java-Arena/`).
   That exact-equality mistake broke RustArena's CI once.
5. `data-tone` is `"ok"`, click opens `profile#sync`, `#sync` present
6. click Disconnect: icon disappears without reload, localStorage cleared
7. end with `page.evaluate(() => history.replaceState(null, "", location.pathname))`
   - a later test navigates with a bare `"#..."` link on the same path and a
   leftover `#sync` hash would keep it stuck on /profile

Local CI-replica runs: pass BOTH `BASE_PATH=/Java-Arena/` AND
`SITE_URL=https://<owner>.github.io/Java-Arena`, otherwise `publicLink()`
falls back to `location.origin` without the base path and the
playground/transfer tests fail for unrelated reasons.

## Verification bar (what RustArena passed before shipping)

- `npx tsc --noEmit`
- `npm run build`
- full e2e: 43 checks including axe WCAG 2.2 AA on every page type, phone
  width, light theme
- CDP browser checks of each indicator state (logged out, green, red, deep
  link, mobile 390px, disconnect)
- live deploy verified

Reference files on GitHub (alecuba16/RustArena, branch main):
`src/components/SyncIndicator.tsx`, `src/App.tsx` (Header), `src/components/SyncPanel.tsx`,
`src/lib/sync.ts`, `src/state/store.ts`, `src/pages/Profile.tsx`,
`src/styles.css`, `scripts/e2e.mjs`.
