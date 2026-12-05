# Command surface matrix

Every runnable command in this repository, in one table: what to type, what it does, what arguments and environment variables it takes, and what it needs before it will run. The narrative descriptions live in [`development.md`](development.md); this file is the reference matrix.

Legend: an argument is a CLI flag unless "env" is noted. "Needs" = required before the command works.

## npm run commands

| Command | Purpose | Arguments / env | Needs | Writes |
| --- | --- | --- | --- | --- |
| `npm run dev` | Checks lessons (`predev` = `npm run content`), serves the site at `http://localhost:5173/` | Vite flags | Node >= 22.18 | - |
| `npm run build` | Checks lessons, type-checks (`tsc --noEmit`), builds `dist/`, pre-renders pages, finishing step | env `SITE_URL` (default `https://alecuba16.github.io/KotlinArena`), `BASE_PATH` (default `/`), `REPORT_URL`, `CI` (copy-engine hard-fails there) | Node >= 22.18 | `dist/`, `src/generated/`, `public/lessons/` |
| `npm run preview` | Serves `dist/` | - | a prior build | - |
| `npm run content` | Checks every lesson on the reference JDK and writes generated files | `--no-cache`, `--dry`, `--drill-file <f>`, `--module-file <f.yaml>`, `--project-file <f.yaml>` | JDK 21 (`JAVA_HOME`, else `scripts/get-jdk.sh` fetches Temurin 21.0.10+7) | `src/generated/`, `public/lessons/` |
| `npm run content:browser` | Replays every lesson in the built site's engine (headless Chromium) and compares with the JDK | env `CONTENT_ONLY` (regex filter), `CONTENT_SHARD` (`n/m`), `CONTENT_JAVA=1` (use Java engine instead of Kotlin) | a prior build | - |
| `npm run fidelity:jdk` | Fidelity suite on the local JDK | env `JAVA_TOOL_OPTIONS` (cleared), `FIDELITY_ONLY` (regex) | JDK 21 | `fidelity/out/jdk.json` |
| `npm run fidelity:browser` | Fidelity suite through the built site's engine (headless Chromium), compares | env `FIDELITY_ONLY` (regex) | a prior build | `fidelity/out/report.md` |
| `npm run fidelity` | `fidelity:jdk` then `fidelity:browser` | (union of both) | both | both |
| `npm run fx-check` | JavaFX programs on real OpenJFX 21 (headless) vs Kotlin Arena's JavaFX: output, windows, canvas pixels | env `FX_CHECK_CACHE` (jar/cache dir), `FX_CHECK_CHECKS` (checks json path, default `fidelity/out/content-checks.json`), `FX_CHECK_ONLY` (regex), `FX_CHECK_SAVE` (dir: saves `-real/-ours.png`, `.rgba`, `.json` per check), `FX_CHECK_VERBOSE`, `FX_CHECK_CANVAS_STATS`, `FX_CHECK_CANVAS_SELFTEST` | `npm run content` first; downloads pinned OpenJFX jars once | console; `FX_CHECK_SAVE` dir if set |
| `npm run pro-track-check` | Pro Track projects with real Maven: starters compile + fail tests, model solutions pass | `[id...]` (one or more project ids), `--offline`; env `MVN` (maven binary path, else PATH/`/opt/maven/bin/mvn`) | Maven + JDK 21 | console |
| `npm run check-links` | After a build: every internal link resolves, every external link is to an allowed host | env `BASE_PATH` (default `/`) | a prior build | console |
| `npm run test:e2e` | Browser tests of the built site (pages, lessons, engine, errors, loops, offline, transfer, projects, record, Pro Track, topics, phone pass with axe at 320/360/390/412 px) | `-- --shots <dir>` (screenshots); env `E2E_ONLY`, `E2E_SKIP` (regexes), `BASE_PATH`, `REPORT_URL`, `PLAYWRIGHT_BROWSERS_PATH` (default `/opt/pw-browsers`) | a prior build | screenshots dir if requested |
| `npm run test:unit` | Unit tests, no browser (`scripts/**/*.test.mjs`) | node test runner args | Node >= 22.18 | - |

## Direct node script invocations

| Command | Purpose | Arguments / env | Needs |
| --- | --- | --- | --- |
| `node scripts/serve.mjs` | Static server for `dist/` | env `PORT` (default 4173), `BASE_PATH` | a prior build |
| `node scripts/assets/make-images.mjs` | Draws lesson images into `content/assets/` | `--check` (only verify up to date) | - |
| `node scripts/build-content.mjs` | Same as `npm run content` (what it wraps) | see above | JDK 21 |
| `node scripts/fx-check/fx-check.mjs` | Same as `npm run fx-check` | see above | content build |
| `node scripts/fidelity/jdk.mjs` / `browser.mjs` | Same as the `fidelity:*` wrappers | see above | JDK 21 / build |
| `node scripts/npm-licenses.mjs` | Regenerates `THIRD_PARTY_NOTICES.md` | - | npm install done |
| `scripts/get-jdk.sh` / `scripts/get-kotlin.sh` | Fetch the pinned JDK / Kotlin compiler used by the checks | - | network (proxy-aware) |

## Internal (imported, not run directly)

`scripts/copy-engine.mjs` (postinstall), `scripts/browser.mjs`, `scripts/kotlin.mjs`, `scripts/libraries.mjs`, `scripts/serve.mjs` (also importable), `scripts/pro-track/{project,site,vite-plugin}.mjs`, `scripts/fidelity/suite.mjs`, `scripts/prerender.mjs` + `scripts/finish-build.mjs` (build steps).

## CI (`.github/workflows/deploy.yml`)

| Job | Commands |
| --- | --- |
| `build` | `npm ci`, `npm run test:unit`, fidelity on reference JDK, `npm run build`, `npm run check-links` |
| `pro-track` | `npm run pro-track-check` (JDK 21 + runner Maven, repo cached) |