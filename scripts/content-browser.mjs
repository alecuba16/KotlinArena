// Replays every program of the lessons, drills and projects in the browser engine (headless Chromium, the built site's
// own worker code) and compares with the reference JDK's results, which scripts/build-content.mjs
// wrote to fidelity/out/content-checks.json: every solution on every test input (a project's model
// solutions on the earlier milestones' visible tests too), every example,
// and javac's exact message for every example that must not compile. Where a test checks the
// files a program writes, every file the run leaves in its folder is compared too, and a JavaFX
// program's window (.arena/window.json, after a test's clicks and typing or an example's events
// block) is compared byte for byte. An image of content/assets that a test or an example gives the
// program is fetched from the built site, as the grader fetches it.
// Usage: npm run build && node scripts/content-browser.mjs
// CONTENT_ONLY=<regular expression> replays only the programs whose place matches (while working on something).
// CONTENT_SHARD=k/n replays only the k-th of n shards (CI runs the shards side by side): the programs
// are dealt out in order, each to exactly one shard (scripts/content/shard.mjs). Both can be set.
// A program whose runs with frames (a game) take more than 3 seconds each is listed as SLOW at the end, without failing.
// Fails on places in fidelity/content-fails.txt are the known long tail and print as BASELINE; only
// new fails exit 1. CONTENT_UPDATE_BASELINE=1 rewrites that file from this run's full fail list
// (run it without CONTENT_SHARD, so the file covers every program).
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { launchChromium } from "./browser.mjs";
import { serve } from "./serve.mjs";
import { normalizeOutput, kotlinCheckSource, CHECK_FILE } from "../src/grader/assemble.js";
import { WINDOW_FILE, withoutArenaFiles } from "../src/grader/javafx.js";
import { librariesFor } from "../src/grader/libraries.js";
import { TEST_FRAMES_WARN, framesInEvents, withEventsFile } from "../src/grader/window.ts";
import { stderrKey } from "./fidelity/suite.mjs";
import { parseShard, shardOf } from "./content/shard.mjs";

const file = new URL("../fidelity/out/content-checks.json", import.meta.url).pathname;
if (!existsSync(file)) {
  console.error("content-browser: run scripts/build-content.mjs first");
  process.exit(1);
}
// The known-fail baseline: the engine-vs-JDK differences the minikotlin fidelity work has not
// burned down yet (fidelity/content-fails.txt, one `where` per line, kept sorted). A fail on a
// baseline line is the long tail, reported as BASELINE so a shard log stays readable; a fail
// on anything else is new and fails the run. CONTENT_UPDATE_BASELINE=1 writes the full fail
// list back (anyone who lands fixes reruns the census and regenerates it in one step; the
// reviewer checks the diff, since the file shrinks as work lands and grows only for new holes).
const baselineFile = new URL("../fidelity/content-fails.txt", import.meta.url).pathname;
const BASELINE = new Set(readFileSync(baselineFile, "utf8").split("\n").map((s) => s.trim()).filter(Boolean));
const all = JSON.parse(readFileSync(file, "utf8"));
const only = process.env.CONTENT_ONLY ? new RegExp(process.env.CONTENT_ONLY, "i") : null;
const { jdk } = all;
const shard = parseShard(process.env.CONTENT_SHARD);
const checks = shardOf(only ? all.checks.filter((c) => only.test(c.where)) : all.checks, shard);
const ofShard = shard ? ` (shard ${shard.index} of ${shard.count}, out of ${all.checks.length})` : "";

const { server, url } = await serve();
// The engine these lessons run under: the site's Kotlin engine (CONTENT_JAVA=1 keeps the old
// javac replay, for the modules javac can still parse).
const KOTLIN_ENGINE = process.env.CONTENT_JAVA !== "1";
const browser = await launchChromium();
const page = await browser.newPage();
page.on("console", (m) => m.type() === "error" && console.error("[page]", m.text()));
await page.goto(url + "harness/?nosw");
// The flag the site runs these lessons under (a flipped module's replay needs minikotlin). Set
// on the harness's own origin before any engine starts, exactly as a learner's page would read it.
if (KOTLIN_ENGINE) await page.evaluate(() => localStorage.setItem("kotlin-engine", "1"));
await page.evaluate(() => window.javaArena.engineReady());

let failures = 0;
// The new fails, absent from the known-fail baseline: only these exit 1. A baseline fail
// counts in the totals but keeps the run green, so the census's long tail does not block
// unrelated work (CI has been red on it for days while the count only moved down).
const failWheres = [];
let runs = 0;
/** Programs whose runs with frames took longer than a game's test should here (see "slow" below). */
const slow = [];
// A file's contents for a message: its text, or how many bytes a binary one has.
const shown = (v) => (typeof v === "string" ? v : `(${Buffer.from(v?.binary ?? "", "base64").length} bytes that aren't text)\n`);

// Every lesson, drill and project program is Kotlin, and the lessons replay through the same
// engine the site picks for them: the flag on and the check's module routed with setEngineModule
// (a flipped module compiles with minikotlin, like the page the learner works on). The module a
// check belongs to is its place's file: a module is content/modules/<id>.yaml, a drill family
// content/drills/<id>.yaml (its topic, like the Reps page routes it), a placement question
// content/placement.yaml (its module is its question's topic in drills.json, the same
// module the quiz page routes), a project content/projects/<id>.yaml (routed like the project's
// after module, as ProjectPage routes it). The interview drill families' file ids
// (interview-basics, interview-objects) aren't in routing.json; the site routes the drill's
// topic itself, which is, so their boss checks compile with minikotlin there too. The replay's
// file ids aren't members, so they stand in (below); their programs are Kotlin like every other
// lesson's, and javac cannot parse a single one of them, so a javac replay would fail all 30
// replayable interview checks on syntax alone and say nothing. The replay is the regression net
// for the content, not a mirror of the page's routing.
const projectIdOf = (place) => /^content\/projects\/([\w-]+)\.yaml(?![\w-])/.exec(place)?.[1] ?? null;
const AFTER = new Map(JSON.parse(readFileSync(new URL("../src/generated/course.json", import.meta.url), "utf8")).projects?.map((p) => [p.id, p.after]) ?? []);
const FLIPPED = new Set(JSON.parse(readFileSync(new URL("../src/engine/routing.json", import.meta.url), "utf8")).map((id) => id));
const PLACEMENT = JSON.parse(readFileSync(new URL("../src/generated/drills.json", import.meta.url), "utf8")).placement ?? [];
const moduleIdOf = (c) => {
  const project = projectIdOf(c.where);
  if (project) return AFTER.get(project) ?? null;
  const question = /^content\/placement\.yaml question (\d+)$/.exec(c.where);
  if (question) return PLACEMENT[Number(question[1]) - 1]?.topic ?? null;
  // A module's file is content/modules/NN-<id>.yaml (NN is its course number); a drill family's
  // file keeps its topic. The id is the flipped module's own (content.ts moduleById), and an
  // interview topic routes to itself here: it is a drill family whose programs minikotlin plays.
  const topic = /^content\/(?:modules\/\d+-|drills\/)([\w-]+)\.yaml/.exec(c.where)?.[1] ?? null;
  return topic && (FLIPPED.has(topic) || topic.startsWith("interview-")) ? topic : null;
};
// The engine picks minikotlin by routing.json membership alone (kotlinEngineFor). The
// interview topic is a member, but the replay attributes its checks to the drill family's file
// id (interview-basics, interview-objects), which isn't: the replay passes a flipped module's id
// as their stand-in, so their checks still play through minikotlin (the comment at moduleIdOf).
// The id decides only which engine compiles; the module attribution stays moduleIdOf's answer.
const STANDIN = [...FLIPPED][0];
const engineModuleOf = (c) => {
  const id = moduleIdOf(c);
  return id !== null && id.startsWith("interview-") ? STANDIN : id;
};
// The checks minikotlin cannot replay: JavaFX programs (no GUI engine: the site says so, grade.ts
// fails them early), JUnit programs (the junit4 library is a jar javac loads; the Kotlin path has
// no libraries) and programs that must not compile (the build records kotlinc's exact message,
// which the Kotlin engine never prints: it returns diagnostics, not text). These keep their
// reference-JVM checks in the content build and fx-check runs them on real OpenJFX; the replay
// lists them as skipped, like a lesson whose engine the site doesn't have.
const unreplayable = (c) => c.kind === "error" || librariesFor(c.files).length > 0;
// The Kotlin replay of a check that calls the learner's code: the build stored the JUnit-era
// check program (a class with a main taking argv), which minikotlin can neither take arguments from
// nor a @JvmStatic companion of. The grader rebuilds it for this engine (kotlinCheckSource: a
// top-level arenaCheckRun that reads .arena/args.txt), and the replay compiles the same shape.
// The test bodies come from the stored check's when branches, one per test, in test order.
const callsOf = (c) => {
  const check = c.files.find((f) => f.path === CHECK_FILE);
  if (!check) return null;
  const branches = [...String(check.text).matchAll(/^ {8}"(\d+)" -> \{\n([\s\S]*?)\n {8}\}/gm)].sort((a, b) => Number(a[1]) - Number(b[1]));
  if (branches.length !== c.tests.length) return null;
  return branches.map((b) => b[2].replace(/^ {12}/gm, "").replace(/\s+$/, ""));
};
const kotlinFilesOf = (c) => {
  const own = c.files.filter((f) => f.path !== CHECK_FILE);
  const calls = callsOf(c);
  // No hidden check program (a plain example or challenge): the learner's own program runs, with
  // its stored tests. A null return says "not rebuilt" (an object here would truthy its way into
  // the replay branch with null inputs, and every test would report "engine error undefined").
  if (!calls) return null;
  const check = kotlinCheckSource(calls.map((call) => ({ call })), own);
  return {
    files: [...own, { path: CHECK_FILE, text: check.text }],
    mainClass: "arenaCheckRun",
    inputs: c.tests.map((t, i) => ({ stdin: t.stdin, args: [String(i)], ...(t.events ? { files: withEventsFile(t.files, t.events) } : t.files ? { files: t.files } : {}) })),
  };
};
const t0 = Date.now();
let skipped = 0;
for (const c of checks) {
  if (KOTLIN_ENGINE && unreplayable(c)) { skipped++; continue; }
  // The engine the site gives this check: its module's routing with the flag on. All the checks
  // of one module come and go together, so the worker is restarted only on a change of module
  // (setEngineModule's no-op when the module stays; interview topics share one stand-in, so they
  // restart once at the family switch and not per check).
  if (KOTLIN_ENGINE) await page.evaluate((id) => window.javaArena.setEngineModule(id), engineModuleOf(c));
  // The Kotlin path rebuilds the hidden check program for this engine (above); the Java path
  // replays the stored one as before.
  const replay = KOTLIN_ENGINE && c.kind === "run" ? kotlinFilesOf(c) : null;
  const files = replay ? replay.files : c.files;
  const mainClass = replay ? replay.mainClass : c.mainClass ?? "Main";
  const inputs = replay ? replay.inputs : c.kind === "run" ? c.tests.map((t) => ({ stdin: t.stdin, ...(t.args ? { args: t.args } : {}), ...(t.events ? { files: withEventsFile(t.files, t.events) } : t.files ? { files: t.files } : {}) })) : null;
  const got = await page.evaluate(async ({ files, mainClass, inputs, libraries, base }) => {
    const r = await window.javaArena.compile(files, { libraries });
    // The Kotlin engine reports its errors as diagnostics, not as printed text: fold them into
    // the same output string the census compares, so a fail block names the missing symbol.
    const compileOutput = r.output || (r.diagnostics ?? []).map((d) => `${d.file ?? ""}:${d.line ?? ""}:${d.col ?? ""} ${d.message ?? String(d)}`).join("\n");
    if (!r.ok || !inputs) return { compile: { ok: r.ok, output: compileOutput, internalError: r.internalError }, runs: [] };
    // An image (an AssetFile: { asset, url, ... }) is fetched from the site; text stays as it is.
    const bytes = async (v) => {
      const res = await fetch(base + v.url);
      if (!res.ok) throw new Error(`the image ${v.url} isn't on the built site (HTTP ${res.status})`);
      return new Uint8Array(await res.arrayBuffer());
    };
    const given = await Promise.all(inputs.map(async (input) => (input.files ? { ...input, files: Object.fromEntries(await Promise.all(Object.entries(input.files).map(async ([n, v]) => [n, typeof v === "string" ? v : await bytes(v)]))) } : input)));
    // Only the runs are timed (not the compile, the images' fetches or the way back to Node): that is what a test's frames cost.
    const runStarted = performance.now();
    const runs = await window.javaArena.runClasses(r.classes, mainClass, given, 30_000, { libraries });
    const runMs = performance.now() - runStarted;
    // A file that isn't text comes back as its bytes: as base64, which crosses to Node as text.
    const b64 = (u8) => {
      let s = "";
      for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
      return btoa(s);
    };
    const left = (fs) => fs && Object.fromEntries(Object.entries(fs).map(([n, v]) => [n, typeof v === "string" ? v : { binary: b64(v) }]));
    return { compile: { ok: r.ok, output: compileOutput }, runMs, runs: runs.map((x) => ({ stdout: x.stdout, stderr: x.stderr, exitCode: x.exitCode, timedOut: x.timedOut, internalError: x.internalError, files: left(x.files) })) };
  }, { files, mainClass, inputs, libraries: librariesFor(files), base: url });
  // A game's test runs in the learner's browser every time it's checked: its frames should take
  // seconds, not more (TEST_FRAMES_WARN frames of a small game take about 3 seconds here). Timed in
  // the page around the runs alone, so the compile (once per check) doesn't count.
  const frames = c.kind === "run" ? c.tests.reduce((n, t) => n + framesInEvents(t.events ?? []), 0) : 0;
  const seconds = (got.runMs ?? 0) / 1000;
  if (frames && seconds / c.tests.length > 3) slow.push(`${c.where}: ${c.tests.length} run${c.tests.length > 1 ? "s" : ""} with ${frames} frames in all took ${seconds.toFixed(1)}s, not counting the compile (keep a test to ${TEST_FRAMES_WARN} frames of a small game, about 3 seconds)`);
  const problems = [];
  if (got.compile.internalError) problems.push(`engine error: ${got.compile.internalError}`);
  else if (c.kind === "error") {
    if (got.compile.ok) problems.push("compiles in the browser, but not on the JDK");
    else if (got.compile.output !== c.javac) problems.push(`javac prints\n${c.javac}\nbut the browser compiler prints\n${got.compile.output}`);
  } else if (!got.compile.ok) problems.push(`does not compile in the browser:\n${got.compile.output}`);
  else if (c.kind === "compiles") {
    // Compiling is the whole check ("Will it compile?" drills whose answer is yes).
  } else {
    c.tests.forEach((t, i) => {
      const r = got.runs[i];
      runs++;
      if (!r || r.internalError) problems.push(`input ${i + 1}: engine error ${r?.internalError}`);
      else if (r.timedOut) problems.push(`input ${i + 1}: timed out`);
      else {
        if (r.exitCode !== t.exitCode) problems.push(`input ${i + 1}: exit code ${r.exitCode}, the JDK gives ${t.exitCode}`);
        if (r.stdout !== t.stdout) problems.push(`input ${i + 1}: output differs${normalizeOutput(r.stdout) === normalizeOutput(t.stdout) ? " (only in trailing spaces or blank lines)" : ""}\n--- JDK\n${t.stdout}--- browser\n${r.stdout}`);
        // A lesson example that crashes on purpose must crash the same way: the exception line and the program's own frames.
        if (t.stderrKey != null) {
          if (stderrKey(r.stderr) !== t.stderrKey) problems.push(`input ${i + 1}: crashes differently\n--- JDK\n${t.stderrKey}\n--- browser\n${stderrKey(r.stderr)}`);
        } else if (r.stderr) problems.push(`input ${i + 1}: printed an error in the browser:\n${r.stderr}`);
        // A JavaFX program's window, as the library wrote it (null: none), must be the same bytes.
        if (t.window !== undefined) {
          const got = r.files?.[WINDOW_FILE] ?? null;
          if (got !== t.window) problems.push(`input ${i + 1}: the window differs${t.events?.length ? ` (after ${t.events.length} event${t.events.length > 1 ? "s" : ""})` : ""}\n--- JDK\n${t.window}\n--- browser\n${got}`);
        }
        // A test that checks written files: the folder must hold the same files, with the same text
        // (not counting Java Arena's own files in .arena/, which are never compared as written files).
        if (t.written) {
          r.files = withoutArenaFiles(r.files ?? {});
          const want = Object.keys(t.written).sort();
          const have = Object.keys(r.files).sort();
          if (want.join("\n") !== have.join("\n")) problems.push(`input ${i + 1}: leaves the files ${have.join(", ") || "(none)"} in its folder, the JDK ${want.join(", ") || "(none)"}`);
          // Text as it is, and a file that isn't text as its bytes in base64 ({ binary }), on both sides.
          else for (const name of want) if (JSON.stringify(r.files[name]) !== JSON.stringify(t.written[name])) problems.push(`input ${i + 1}: the file ${name} differs\n--- JDK\n${shown(t.written[name])}--- browser\n${shown(r.files[name])}`);
        }
      }
    });
  }
  if (problems.length) {
    failures++;
    failWheres.push(c.where);
    const known = BASELINE.has(c.where);
    console.log(`${known ? "BASELINE" : "FAIL"} ${c.where}\n  ${problems.join("\n  ")}`);
  }
}
await browser.close();
server.close();
// Not a failure (a busy machine is slower), but worth a look.
for (const s of slow) console.log(`SLOW ${s}`);
if (skipped) console.log(`SKIP ${skipped} of ${checks.length} checks: JavaFX, JUnit or must-not-compile programs the Kotlin engine can't replay (checked on the JDK and OpenJFX instead)`);
console.log(`${checks.length - failures - skipped} of ${checks.length - skipped} replayable lesson programs${ofShard} (${runs} runs) behave the same in the browser engine as on ${jdk}, in ${((Date.now() - t0) / 1000).toFixed(1)}s; ${skipped} skipped as unreplayable.`);
const knownCount = failures - failWheres.filter((w) => !BASELINE.has(w)).length;
const newCount = failures - knownCount;
if (failures) console.log(`${failures} fail${failures === 1 ? "" : "s"}: ${knownCount} known (fidelity/content-fails.txt), ${newCount} new`);
if (process.env.CONTENT_UPDATE_BASELINE) {
  writeFileSync(baselineFile, failWheres.filter((w) => !failWheres.slice(0, failWheres.indexOf(w)).includes(w)).sort().join("\n") + "\n");
  console.log(`content-browser: wrote ${failWheres.length} fail${failWheres.length === 1 ? "" : "s"} to ${baselineFile} (CONTENT_UPDATE_BASELINE)`);
}
process.exit(newCount ? 1 : 0);
