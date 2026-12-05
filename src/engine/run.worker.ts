/// <reference lib="webworker" />
// Short-lived worker that runs compiled classes on the JVM (Ristretto), one test case after
// another, each on a fresh JVM. It starts the JVM's WebAssembly as soon as it is created ("init"),
// so the page can keep one ready in advance. Output is sent to the page as it is printed, so a
// program that runs too long still shows what it printed before the page killed this worker.
// @ts-ignore - plain JavaScript module without types
import { createRunner as createRunnerJs } from "../../engine/dist/runner/runner-host.mjs";
import { fetchCached, libraryClasses, type Manifest } from "./manifest";
import { kotlinRuntime, vfsReadAll, vfsReset, vfsSeed, type KotlinRuntime } from "./minikotlin";
import type { RunInput, RunResult } from "./types";
import { textOrBytes } from "../grader/assets";

// runner-host.mjs is plain JavaScript; its options are documented at the top of the file.
const createRunner = createRunnerJs as (options: { fetchAsset: (name: string) => Promise<Uint8Array>; modules?: Record<string, WebAssembly.Module> }) => Promise<any>;
const post = (msg: unknown) => (self as unknown as Worker).postMessage(msg);

/** Runs one compiled Kotlin program (classes = [{ path: "main.wasm", bytes }]) against
 * minikotlin's runtime glue. Streams output as it is printed (same messages as the Java path),
 * drains coroutines, and reports the VFS contents as the test's files. */
async function runKotlin(classes: { path: string; bytes: Uint8Array }[], t: RunInput, mainClass: string): Promise<RunResult> {
  const rt = ktRuntime!;
  const io = rt.io;
  // Per-test state: the VFS must not leak between cases in this worker (R1).
  vfsReset(io);
  vfsSeed(io, t.files ?? {});
  // The program's stdin, which the stdin prelude in concatKt reads back through File(".stdin")
  // (see minikotlin.ts); deleted before the VFS readback so it never counts as a written file.
  if (t.stdin) io.jsIoFileWriteText(io.jsIoFileNew(".stdin"), t.stdin);
  // The check program's test number: the wasm boundary passes no arguments (a `fun main(args)`
  // is a TypeError there, probed in abi/m3-check-probe.mjs), so it crosses through this file
  // and kotlinCheckSource's readText. The grader compares all VFS files, so it goes before readback.
  if (t.args?.length) io.jsIoFileWriteText(io.jsIoFileNew(".arena/args.txt"), String(t.args[0]));
  const stdinFile = t.stdin ? ".stdin" : null;
  const argsFile = t.args?.length ? ".arena/args.txt" : null;
  let memory: WebAssembly.Memory | null = null;
  let inst: WebAssembly.Instance | null = null;
  let stdout = "";
  let stderr = "";
  let output = "";
  let truncated = false;
  let trapped = false;
  let exit1 = false;
  let pendingTimers = 0;
  const emit = (stream: "stdout" | "stderr", text: string) => {
    if (truncated) return;
    const room = KT_OUTPUT_LIMIT - output.length;
    const part = text.length > room ? text.slice(0, room) : text;
    truncated = part.length < text.length;
    if (stream === "stdout") stdout += part;
    else stderr += part;
    output += part;
    if (part) post({ type: "output", index: current, stream, text: part });
  };
  const env = rt.makeHostEnv({
    getMemory: () => memory,
    write: (s: string) => emit("stdout", String(s)),
    getResume: () => (inst?.exports as any)?.__co_resume,
    onTimerScheduled: () => pendingTimers++,
    onTimerFired: () => pendingTimers--,
  });
  Object.assign(env, ktModules!.math);
  Object.assign(env, ktModules!.char);
  const wasm = classes.find((c) => c.path.endsWith(".wasm"))?.bytes;
  if (!wasm) return { stdout, stderr, output, exitCode: null, timedOut: false, truncated, ms: 0, files: {}, internalError: "no main.wasm to run" };
  try {
    const compiled = await WebAssembly.compile(wasm as Uint8Array<ArrayBuffer>);
    inst = (await WebAssembly.instantiate(compiled, { env: env as Record<string, any> })) as unknown as WebAssembly.Instance;
    memory = (inst.exports as any).memory;
    (inst.exports as any).__mk_init?.();
    // The entry: the check program's exported top-level function, or the learner's main. Any
    // `fun main(args)` traps at this boundary (no host-to-wasm arguments); its test then fails
    // with the trap sentence, never a false pass.
    const entry = (inst.exports as any)[mainClass === "Main" ? "main" : mainClass];
    if (!entry) {
      // Compiled, but nothing to start: a misspelled `fun mian()` is legal Kotlin that exports
      // mian, and the boundary can't guess. Real kotlinc refuses to start such a program too;
      // this is the engine's own wording (the wasm genuinely has no main export), which
      // friendly.ts reads as a launcher error. Nothing ran, so there are no files to report.
      emit("stderr", "Error: no exported main function: the program has no function main\n");
      return { stdout, stderr, output, exitCode: null, timedOut: false, truncated, ms: 0, files: {} };
    }
    entry();
    // Coroutine drain: a test is done only once every timer/fetch callback has fired and no new
    // one was scheduled; bounded so a program that keeps scheduling can't hang the worker past
    // the page's kill timer.
    const drainStart = performance.now();
    while (pendingTimers > 0 && performance.now() - drainStart < 30000) await new Promise((r) => setTimeout(r, 10));
  } catch (err: any) {
    // Traps cross the boundary as opaque WebAssembly.Exception, so the crash is attributed through
    // the marker the prelude wrote before throwing (see minikotlin.ts): the index asked for and
    // the list's size, or that the input ran out. The stderr line is the real JVM's shape, so
    // grade.ts explains it exactly like a Java crash. No stack frames cross the boundary, so none
    // are invented: the note names the index and the size (or the missing input) instead of a line.
    const marker = (p: string) => {
      const f = io.jsIoFileNew(p);
      return io.jsIoFileExists(f) ? io.jsIoFileReadText(f) : "";
    };
    const oob = /^(-?\d+)\/(\d+)$/.exec(marker(".arena/oob.marker"));
    if (oob) {
      emit("stderr", `Exception in thread "main" java.lang.IndexOutOfBoundsException: Index ${oob[1]} out of bounds for length ${oob[2]}\n`);
      exit1 = true;
    } else if (marker(".arena/eof.marker") === "eof") {
      emit("stderr", "Exception in thread \"main\" kotlin.io.ReadAfterEOFException: EOF has already been reached\n");
      exit1 = true;
    } else {
      const exc = marker(".arena/exc.marker");
      if (exc && marker(".arena/inflight.marker")) {
        // The shadow family's crash (minikotlin.ts): the throwing helper recorded the JVM's
        // headline text and the in-flight flag before throwing, and the frame-pair pass left
        // the stack of the statements the throw unwound through. No stack crosses the wasm
        // boundary, so the worker rebuilds the JVM's stderr byte for byte: the headline, then
        // one tab-prefixed `at` line per frame innermost first (frames.marker is innermost-
        // last), then the unnumbered main frame from bottom.marker, which arenaAck never
        // clears. Every uncaught exception ends a JVM run with exit code 1.
        emit("stderr", `Exception in thread "main" ${exc}\n`);
        for (const fr of marker(".arena/frames.marker").split("\n").filter(Boolean).reverse()) emit("stderr", `\tat ${fr}\n`);
        const bottom = marker(".arena/bottom.marker");
        if (bottom) emit("stderr", `\tat ${bottom}\n`);
        exit1 = true;
      } else {
        // No attribution (a division by zero, say): one fixed sentence. The trap flag lets grade.ts
        // say it plainly, and exitCode stays null: grade.ts would name it a System.exit otherwise,
        // which a trap never is.
        trapped = true;
        emit("stderr", "The program stopped with an error (uncaught exception).\n");
      }
    }
  }
  // .stdin, .arena/args.txt and the crash markers are this host's bookkeeping, not program
  // output; the grader compares all files.
  if (stdinFile) io.jsIoFileDelete(io.jsIoFileNew(stdinFile));
  if (argsFile) io.jsIoFileDelete(io.jsIoFileNew(argsFile));
  for (const p of [".arena/oob.marker", ".arena/eof.marker", ".arena/exc.marker", ".arena/frames.marker", ".arena/inflight.marker", ".arena/bottom.marker"]) {
    const f = io.jsIoFileNew(p);
    if (io.jsIoFileExists(f)) io.jsIoFileDelete(f);
  }
  const files = vfsReadAll(io);
  return { stdout, stderr, output, exitCode: exit1 ? 1 : stderr ? null : 0, timedOut: false, truncated, ms: 0, files, ...(trapped ? { trap: true } : {}) };
}

/** The run case being worked on, for output messages routed with its index. */
let current = 0;

let runnerPromise: Promise<any> | null = null;
let assetBase = "";
let assetManifest: Manifest | null = null;
const libraryCache = new Map<string, Promise<{ path: string; bytes: Uint8Array }[]>>();

// Kotlin mode (kotlin-engine flag): the classes are one main.wasm from the compile worker, and
// the "runner" is this file itself instantiating it against minikotlin's runtime glue.
let kotlinMode = false;
let ktRuntime: KotlinRuntime | null = null;
let ktModules: { math: Record<string, unknown>; char: Record<string, unknown> } | null = null;
let ktBytes: Record<string, Uint8Array> = {};
// The pending-timer counter mirrors studio.js's drain: a resumed continuation can schedule more
// timers, so a test is done only once the count has fallen back to zero.
const KT_OUTPUT_LIMIT = 64 * 1024;

/** A library's class files (such as JUnit's): from the archive the page sent, or the engine cache. */
function library(name: string, archive?: Uint8Array) {
  let p = libraryCache.get(name);
  if (!p) {
    p = (archive ? Promise.resolve(archive) : fetchCached(assetBase, assetManifest!, `${name}.bin`, () => {})).then(libraryClasses);
    libraryCache.set(name, p);
  }
  return p;
}

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data;
  if (msg.type === "init") {
    const { base, manifest, modules, jdkZip, kotlinEngine } = msg as { base: string; manifest: Manifest; modules: Record<string, WebAssembly.Module> | null; jdkZip: Uint8Array | null; kotlinEngine?: boolean };
    kotlinMode = !!kotlinEngine;
    assetBase = base;
    assetManifest = manifest;
    if (kotlinMode) {
      // Only the two small runtime wasm modules are needed (the compile worker already compiled
      // the program); the javac/runner/JDK downloads belong to the Java path alone.
      const files = ["kotlin_math_rt.wasm", "kotlin_char_rt.wasm"];
      (async () => {
        try {
          const rt = await kotlinRuntime();
          ktRuntime = rt;
          ktBytes = Object.fromEntries(
            await Promise.all(files.map(async (f) => [f, await fetchCached(base, manifest, f, () => {})] as const)),
          ) as Record<string, Uint8Array>;
          ktModules = { math: await rt.makeMathImports(ktBytes["kotlin_math_rt.wasm"]), char: await rt.makeCharImports(ktBytes["kotlin_char_rt.wasm"]) };
          post({ type: "ready" });
        } catch (err: any) {
          post({ type: "fatal", message: String(err?.message ?? err) });
        }
      })();
      return;
    }
    // The JDK image comes from the page when it has one (no Cache Storage round trip, and no
    // download when the browser can't cache); the wasm modules come compiled.
    const fetchAsset = (name: string) => (name === "jdk.zip" && jdkZip ? Promise.resolve(jdkZip) : fetchCached(base, manifest, name, () => {}));
    runnerPromise = createRunner({ fetchAsset, modules: modules ?? undefined });
    runnerPromise.then(
      () => post({ type: "ready" }),
      (err) => post({ type: "fatal", message: String(err?.message ?? err) }),
    );
    return;
  }
  if (msg.type !== "run") return;
  const { mainClass, inputs, first, libraries = [], archives = {} } = msg as { classes: { path: string; bytes: Uint8Array }[]; mainClass: string; inputs: RunInput[]; first: number; libraries?: string[]; archives?: Record<string, Uint8Array> };
  let classes = msg.classes as { path: string; bytes: Uint8Array }[];
  let runner: any;
  if (kotlinMode) {
    if (!ktRuntime || !ktModules) {
      post({ type: "fatal", message: "the Kotlin runner wasn't started" });
      return;
    }
  } else {
    try {
      if (!runnerPromise) throw new Error("the runner wasn't started");
      runner = await runnerPromise;
      // The program's own classes win over a library's, as on a class path: the runner keeps the
      // last class it's given for a name, so the library's go first.
      for (const name of libraries) classes = [...(await library(name, archives[name])), ...classes];
    } catch (err: any) {
      post({ type: "fatal", message: String(err?.message ?? err) });
      return;
    }
  }
  for (let i = first; i < inputs.length; i++) {
    current = i;
    post({ type: "start", index: i });
    const t = performance.now();
    let result: RunResult;
    if (kotlinMode) {
      result = await runKotlin(classes, inputs[i], mainClass);
      result.ms = performance.now() - t;
    } else {
      try {
      const r = await runner.run({
        classes,
        mainClass,
        stdin: inputs[i].stdin ?? "",
        args: inputs[i].args ?? [],
        files: inputs[i].files ?? {},
        onOutput: (stream: "stdout" | "stderr", text: string) => post({ type: "output", index: i, stream, text }),
      });
      // Each file as text, or as its bytes when it isn't text (a PNG the program was given, say), which the page never shows as text.
      const files: Record<string, string | Uint8Array> = {};
      for (const [name, bytes] of Object.entries(r.files ?? {})) files[name] = textOrBytes(bytes as Uint8Array);
      result = { stdout: r.stdout, stderr: r.stderr, output: r.output ?? r.stdout + r.stderr, exitCode: r.exitCode, timedOut: false, truncated: !!r.outputTruncated, ms: r.durationMs ?? performance.now() - t, files, internalError: r.error ? String(r.error) : undefined };
    } catch (err: any) {
      result = { stdout: "", stderr: "", output: "", exitCode: null, timedOut: false, truncated: false, ms: performance.now() - t, files: {}, internalError: String(err?.message ?? err) };
    }
    }
    post({ type: "result", index: i, result });
  }
  post({ type: "done" });
};
