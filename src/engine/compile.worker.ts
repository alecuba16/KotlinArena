/// <reference lib="webworker" />
// Persistent worker that owns javac. Downloads the whole engine once (kept in Cache Storage),
// starts javac, compiles the runner's WebAssembly modules, and hands those modules, the JDK image
// and the manifest it used to the page, so every run worker starts fast without fetching.
// @ts-ignore - plain JavaScript module without types
import { createJavac } from "../../engine/dist/compiler/javac-host.mjs";
// @ts-ignore - TeaVM's runtime loader, plain JavaScript
import * as teavmRuntime from "../../engine/dist/compiler/javac.wasm-runtime.js";
// @ts-ignore - minikotlin's Emscripten glue, plain JavaScript; only started while the kotlin-engine flag is on
import createMinikotlin from "../../engine/dist/minikotlin/minikotlin.js";
import { downloadSize, fetchCached, fetchManifest, saveManifest, type Manifest } from "./manifest";
import { engineSupported } from "./support";
import { concatKt, toDiagnostics } from "./minikotlin";
import type { CompileResult, Diagnostic, SourceFile } from "./types";

type Javac = {
  compile(files: SourceFile[], options?: { libraries?: string[] }): { success: boolean; crashed?: boolean; classes: { path: string; bytes: Uint8Array }[]; diagnostics: any[]; output?: string; timeMs: number };
  loadLibrary(name: string, bytes: Uint8Array): Promise<number>;
  recover(): Promise<void>;
  broken: boolean;
};

// minikotlin, when the kotlin-engine flag is on: the Emscripten module and its cwrap'd mkc_* calls.
type Minikotlin = {
  _malloc(n: number): number;
  _free(n: number): void;
  getValue(ptr: number, type: "*" | "i32"): number;
  HEAPU8: Uint8Array;
  cwrap(name: string, ret: string, args: string[]): (...a: unknown[]) => unknown;
};

let javac: Javac | null = null;
/** Whether this worker compiles Kotlin with minikotlin instead of Java with javac (kotlin-engine flag). */
let kotlinEngine = false;
let mini: Minikotlin | null = null;
let miniCompile: ((...a: unknown[]) => number) | null = null;
let miniResultFree: ((r: number) => void) | null = null;
let miniErrorCount: ((r: number) => number) | null = null;
let miniErrorMessage: ((r: number, i: number) => string) | null = null;
let miniErrorLine: ((r: number, i: number) => number) | null = null;
let miniErrorCol: ((r: number, i: number) => number) | null = null;
let readyKt: Promise<void> | null = null;
let readyPromise: Promise<void> | null = null;
let manifest: Manifest | null = null;
let engineBase = "";
let failed = false;
/** Libraries loaded into javac (such as junit4), by name. */
const libraries = new Map<string, Promise<number>>();

/** Loads a library into javac the first time a compile needs it (downloaded once, then cached). */
function loadLibrary(name: string): Promise<number> {
  let p = libraries.get(name);
  if (!p) {
    p = fetchCached(engineBase, manifest!, `${name}.bin`, () => {}).then(async (bytes) => {
      const n = await javac!.loadLibrary(name, bytes);
      // The page keeps a copy for the run workers.
      post({ type: "library", name, bytes: bytes.slice() });
      return n;
    });
    p.catch(() => libraries.delete(name));
    libraries.set(name, p);
  }
  return p;
}
const progress: Record<string, number> = {};
const fromCache: Record<string, boolean> = {};

function post(msg: unknown, transfer: Transferable[] = []) {
  (self as unknown as Worker).postMessage(msg, transfer);
}

function reportProgress() {
  if (!manifest || failed) return;
  const files = [...manifest.compiler, ...manifest.runner];
  const total = files.reduce((a, f) => a + downloadSize(manifest!, f), 0);
  const loaded = files.reduce((a, f) => a + Math.min(progress[f] || 0, downloadSize(manifest!, f)), 0);
  const stage = files.every((f) => fromCache[f] !== false) ? "cache" : "download";
  post({ type: "progress", loaded, total, stage });
}

async function init(base: string) {
  if (!engineSupported()) throw new Error("unsupported browser");
  engineBase = base;
  const manifestUrl = new URL("manifest.json", base).href;
  manifest = await fetchManifest(manifestUrl);
  if (!manifest) throw new Error("couldn't download the Java engine (check your connection)");
  reportProgress();
  // Everything is fetched now, including the runner's files, so the engine also works offline later.
  const files = [...manifest.compiler, ...manifest.runner];
  const bytes = Object.fromEntries(
    await Promise.all(
      files.map(async (f) => [
        f,
        await fetchCached(base, manifest!, f, (n, cached) => {
          progress[f] = n;
          fromCache[f] = cached;
          reportProgress();
        }),
      ]),
    ),
  ) as Record<string, Uint8Array>;
  await saveManifest(manifestUrl, manifest);
  post({ type: "progress", loaded: 1, total: 1, stage: "start" });
  const wasmFiles = manifest.runner.filter((f) => f.endsWith(".wasm"));
  const [instance, modules] = await Promise.all([
    createJavac({ wasm: bytes["javac.wasm"], sdk: bytes["java-base-sdk.bin"], runtime: teavmRuntime }) as Promise<Javac>,
    Promise.all(wasmFiles.map(async (f) => [f, await WebAssembly.compile(bytes[f] as Uint8Array<ArrayBuffer>)] as const)),
  ]);
  javac = instance;
  // Warm up, so the learner's first compile is as fast as the later ones.
  javac.compile([{ path: "Main.java", text: 'public class Main { public static void main(String[] a) { System.out.println("ok"); } }' }]);
  const jdk = bytes["jdk.zip"];
  post({ type: "ready", runnerModules: Object.fromEntries(modules), manifest, jdkZip: jdk }, [jdk.buffer]);
}

// minikotlin's own artifacts (engine/dist/minikotlin) sit in the manifest's minikotlin list,
// fetched only when a routed page compiles Kotlin (a javac page never downloads them; the flag's
// opt-out "0" does the same). The two runtime wasm modules (run.worker.ts) come along too: without
// them a first offline visit would start the compiler but be unable to run anything.
const KT_FILES = ["minikotlin.wasm", "kotlin_math_rt.wasm", "kotlin_char_rt.wasm"];

/** Starts minikotlin: fetches the compiler's wasm (its glue is bundled with this worker),
 * instantiates it, and warms it up. */
async function initKotlin(base: string) {
  miniKotlinBase = base;
  await startMini();
}

let miniKotlinBase = "";
/** The engine's bytes, kept after the first fetch so a recycle needs no Cache Storage round trip. */
let miniBytes: Record<string, Uint8Array> | null = null;
/** A second instance, created while the current one compiles or runs, so a swap costs no wait. */
let spareMini: Promise<void> | null = null;

/** Creates a fresh minikotlin instance (fetches once, then instantiates from the cached bytes) and
 * wires the cwrap'd calls to it. No warmup: see startMini (any prior compile poisons the arena). */
async function makeMini(): Promise<void> {
  const base = miniKotlinBase;
  const m = await fetchManifest(new URL("manifest.json", base).href);
  if (!m) throw new Error("couldn't download the Kotlin engine (check your connection)");
  if (!miniBytes)
    miniBytes = Object.fromEntries(
      await Promise.all(KT_FILES.map(async (f) => [f, await fetchCached(base, m, f, () => {})] as const)),
    ) as Record<string, Uint8Array>;
  mini = (await (createMinikotlin as unknown as (arg: { wasmBinary: Uint8Array }) => Promise<Minikotlin>)({
    wasmBinary: miniBytes["minikotlin.wasm"],
  })) as Minikotlin;
  miniCompile = mini.cwrap("mkc_compile_buffer", "number", ["string", "string", "number", "number", "number"]) as (...a: unknown[]) => number;
  miniResultFree = mini.cwrap("mkc_result_free", undefined as unknown as string, ["number"]) as (r: number) => void;
  miniErrorCount = mini.cwrap("mkc_error_count", "number", ["number"]) as (r: number) => number;
  miniErrorMessage = mini.cwrap("mkc_error_message", "string", ["number", "number"]) as (r: number, i: number) => string;
  miniErrorLine = mini.cwrap("mkc_error_line", "number", ["number", "number"]) as (r: number, i: number) => number;
  miniErrorCol = mini.cwrap("mkc_error_col", "number", ["number", "number"]) as (r: number, i: number) => number;
}

async function startMini() {
  await makeMini();
  // No warmup compile: the internal arena minikotlin allocates from never resets between
  // mkc_compile_buffer calls on one instance, so any prior compile (even this tiny one) leaves
  // the next arena-hungry compile to die with a wasm OOB trap (probed in caps/co3.mjs: warmup
  // + the streams drill 6 program OOBs, the same program on a never-compiled instance compiles
  // fine, and fresh-instance-per-compile passes every time, caps/co4.mjs). A swapped-in spare
  // was never compiled on either; the first compile pays the JIT warmup instead.
}

/** A Kotlin compile crashed inside the compiler's wasm (a trap such as "memory access out of
 * bounds"): the instance is suspect, so it is re-created from the cached wasm and the client is
 * told, so it can restart this worker if the fresh instance dies too. */
async function recoverMini(): Promise<void> {
  mini = null;
  miniCompile = null;
  // A trap makes any in-flight spare moot (both would be fresh; one suffices): drop it so
  // its late assignment can't clobber the instance recoverMini installs.
  spareMini = null;
  readyKt = startMini().catch((err: any) => {
    readyKt = null;
    throw err;
  });
  await readyKt;
}

/** Recycles the compiler instance after a compile: minikotlin's internal arena never resets
 * between mkc_compile_buffer calls on one instance, so a second compile on it dies with a wasm
 * trap ("memory access out of bounds") on programs a fresh instance compiles fine - probed in
 * the real dist worker: warmup + rooms then exits OOBs, exits first compiles green, HEAPU8
 * never grows, so it is stale internal state, not capacity. A fresh instance per compile makes
 * every compile like a first one. The next instance is created in advance (spareMini), so the
 * swap at the next compile needs no wait; if the worker is busy and the spare isn't ready yet,
 * the compile's own await joins it. */
function recycleMini(): void {
  if (!mini && spareMini) return;
  mini = null;
  miniCompile = null;
  spareMini = makeMini().then(
    () => {
      spareMini = null;
    },
    (err: any) => {
      spareMini = null;
      readyKt = null;
      throw err;
    },
  );
  readyKt = spareMini;
}

/** Compiles .kt files with minikotlin: one concatenated source in, one main.wasm out. */
function compileKotlin(files: SourceFile[], filename: string): { ok: boolean; diagnostics: Diagnostic[]; wasm: Uint8Array | null; lineMap: ({ file: string; line: number } | null)[] } {
  const m = mini!;
  const { source, lineMap } = concatKt(files);
  // Two heap slots: mkc_compile_buffer writes the wasm's pointer and length into them.
  const ptrSlot = m._malloc(4);
  const lenSlot = m._malloc(4);
  let result = 0;
  try {
    result = miniCompile!(source, filename, 0, ptrSlot, lenSlot) as number;
    const count = miniErrorCount!(result);
    const errors: { message: string; line: number; col: number }[] = [];
    for (let i = 0; i < count; i++)
      errors.push({ message: miniErrorMessage!(result, i), line: miniErrorLine!(result, i), col: miniErrorCol!(result, i) });
    const diagnostics = toDiagnostics(errors, lineMap);
    if (diagnostics.length > 0) return { ok: false, diagnostics, wasm: null, lineMap };
    const ptr = m.getValue(ptrSlot, "*");
    const len = m.getValue(lenSlot, "i32");
    // Copy the bytes out before anything else touches the compiler's heap.
    const wasm = new Uint8Array(m.HEAPU8.buffer, ptr, len).slice();
    return { ok: true, diagnostics: [], wasm, lineMap };
  } finally {
    m._free(ptrSlot);
    m._free(lenSlot);
    if (result) miniResultFree!(result);
  }
}

function toDiagnostic(d: any): Diagnostic {
  return { kind: d.kind, code: d.code, file: d.file ?? "", line: d.line, column: d.column, message: d.message, formatted: d.formatted };
}

self.onmessage = async (e: MessageEvent) => {
  const msg = e.data;
  if (msg.type === "init") {
    kotlinEngine = !!msg.kotlinEngine;
    if (kotlinEngine) {
      // Flag on: only minikotlin is downloaded and started; javac, the runner wasm and the JDK
      // stay untouched (the Kotlin run path never uses them).
      if (!readyKt)
        readyKt = initKotlin(msg.base).then(async () => {
          const m = await fetchManifest(new URL("manifest.json", msg.base).href);
          post({ type: "ready", runnerModules: null, manifest: m, jdkZip: null });
        }).catch((err: any) => {
          readyKt = null;
          post({ type: "error", message: String(err?.message ?? err) });
        });
      return;
    }
    if (!readyPromise) {
      failed = false;
      readyPromise = init(msg.base).catch((err) => {
        failed = true;
        readyPromise = null;
        post({ type: "error", message: String(err?.message ?? err) });
        throw err;
      });
      readyPromise.catch(() => {});
    }
    return;
  }
  if (msg.type === "compile") {
    const t = performance.now();
    let result: CompileResult;
    if (kotlinEngine) {
      // The Kotlin path. There are no libraries yet, so a program that wants JUnit or JavaFX
      // fails with a message that says so, rather than an unresolved-identifier cascade.
      try {
        if (!readyKt) {
          // A recycled spare died (its rejection clears readyKt): try once more before
          // telling the page the engine is down; a persistent failure then surfaces honestly.
          if (!mini) throw new Error("the Kotlin engine hasn't started");
          readyKt = Promise.resolve();
        }
        await readyKt;
        if (msg.libraries?.length)
          throw new Error(`the Kotlin engine doesn't have the ${msg.libraries.join(" and ")} library yet`);
        const r = compileKotlin(msg.files, `${(msg.files[0]?.path ?? "Main.kt").split("/").pop()}`);
        result = {
          ok: r.ok,
          diagnostics: r.diagnostics,
          classes: r.wasm ? [{ path: "main.wasm", bytes: r.wasm }] : [],
          ms: performance.now() - t,
          output: "",
          lineMap: r.lineMap,
        };
        // The instance has now compiled once: recycle it (see recycleMini) so the next check
        // starts from a fresh instance instead of the poisoned arena. Not awaited: the next
        // compile's `await readyKt` joins it, and its own failure paths handle a broken engine.
        recycleMini();
      } catch (err: any) {
        const message = String(err?.message ?? err);
        result = { ok: false, diagnostics: [], classes: [], ms: performance.now() - t, internalError: message };
        // A trap inside the compiler's wasm ("memory access out of bounds", a WebAssembly
        // exception) leaves the instance poisoned: every later compile would die the same way.
        // Re-create it now, so the next check works; if that fails, the "error" post fails the
        // engine and the page says to reload.
        if (/memory access out of bounds|WebAssembly|wasm trap/i.test(message)) {
          try {
            await recoverMini();
          } catch {
            post({ type: "error", message: "the Kotlin engine broke on this program; reload the page" });
          }
        }
      }
      post({ type: "compiled", id: msg.id, result }, result.classes.map((c) => c.bytes.buffer));
      return;
    }
    try {
      if (!readyPromise) throw new Error("the engine hasn't started");
      await readyPromise;
      const wanted: string[] = msg.libraries ?? [];
      try {
        await Promise.all(wanted.map(loadLibrary));
      } catch (err: any) {
        throw new Error(`couldn't download the ${wanted.join(" and ")} library (${err?.message ?? err})`);
      }
      if (javac!.broken) await javac!.recover();
      const r = javac!.compile(msg.files, { libraries: wanted });
      if (r.crashed) {
        // javac itself failed (for example extremely deep nesting overflowed its stack); the next
        // compile gets a fresh compiler.
        result = { ok: false, diagnostics: [], classes: [], ms: r.timeMs, internalError: r.diagnostics[0]?.message ?? "the compiler crashed" };
      } else {
        result = { ok: r.success, diagnostics: r.diagnostics.map(toDiagnostic), classes: r.classes, ms: r.timeMs, output: r.output ?? "" };
      }
    } catch (err: any) {
      result = { ok: false, diagnostics: [], classes: [], ms: performance.now() - t, internalError: String(err?.message ?? err) };
    }
    post({ type: "compiled", id: msg.id, result }, result.classes.map((c) => c.bytes.buffer));
  }
};
