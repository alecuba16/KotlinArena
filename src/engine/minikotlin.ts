// The minikotlin engine's Kotlin-facing pieces: how several .kt files become the single source
// string its one-shot compiler takes, and how its diagnostics come back to the site's shapes.
// Everything here runs only while the kotlin-engine flag is on (compile.worker.ts).

import type { Diagnostic, SourceFile } from "./types";
import { textOrBytes } from "../grader/assets";
import { CHECK_FILE } from "../grader/assemble.js";

// Structural shape of the vendored js-runtime.mjs pieces the run path uses. The module itself is
// plain JavaScript (no types), dynamically imported only while the kotlin-engine flag is on.
export type IoRuntime = {
  jsIoFileNew(path: string): unknown;
  jsIoFilePath(file: unknown): string;
  jsIoFileExists(file: unknown): number;
  jsIoFileIsDirectory(file: unknown): number;
  jsIoFileDelete(file: unknown): void;
  jsIoFileListChildren(file: unknown): unknown[];
  jsIoFileReadText(file: unknown): string;
  jsIoFileWriteText(file: unknown, text: string): void;
  jsIoFileReadBytes(file: unknown): Uint8Array;
  jsIoFileMkdirs(file: unknown): void;
  jsIoListAll(): string[];
  jsIoListDirs(): string[];
};

// One line of the concatenated source: which file it came from and its line there, or null for a
// line the concatenation itself added (an hoisted import, a blank separator).
export type ConcatLine = { file: string; line: number } | null;

// The compiler takes ONE source string, so a program of several files is compiled with its
// import and package lines hoisted to the top (duplicates dropped) and the file that declares
// fun main() placed last, so top-level declarations see each other — Kotlin's whole-file model.
// lineMap[i] says where concatenated line i+1 came from, so a diagnostic's line can go home.
// stdin: the engine has no stdin plumbing in its ABI and its builtin `readln` returns only "",
// so a program that reads input gets a prelude (STDIN_PRELUDE below) backed by the VFS-seeded
// .stdin file, plus a rename of every call site. Content data: 0 readln definitions and 0
// string-literal mentions in blocks.jsonl (abi/m5 mining), so only call sites exist. The names
// cannot be backed by a declaration alone: readln is a compiler builtin that always wins over
// any source-level definition (probed in abi/m5-probe1.mjs, A1 vs B1), so the transform also
// rewrites the call sites to the prelude's arenaStdin/arenaStdinOrNull. Renaming both sides
// makes the builtin unreachable and collisions impossible by construction.
// Prelude pieces are one string per line so the injection points stay readable. Both carry their
// own marker writes; neither carries an import: concatKt emits ONE `import java.io.File` into the
// hoisted import block when either fires (a duplicate import the learner also wrote is dropped by
// the same dedup set), because an import after a declaration is a compile error in this compiler.
const STDIN_PRELUDE = [
  "var arenaStdinPos = 0",
  "fun arenaStdinOrNull(): String? {",
  "    arenaAck()",
  '    val text = File(".stdin").readText()',
  "    if (arenaStdinPos >= text.length) return null",
  "    return arenaStdin()",
  "}",
  "fun arenaStdin(): String {",
  "    arenaAck()",
  '    val text = File(".stdin").readText()',
  "    if (arenaStdinPos >= text.length) {",
  '        File(".arena/eof.marker").writeText("eof")',
  "        throw IllegalStateException(\"readln at end of input\")",
  "    }",
  '    var end = text.indexOf("\\n", arenaStdinPos)',
  "    if (end < 0) end = text.length",
  "    val line = text.substring(arenaStdinPos, end)",
  "    arenaStdinPos = if (end < text.length) end + 1 else text.length",
  "    return line",
  "}",
];

// The list out-of-bounds prelude: a bounds-checked get. The compiler has no usable trap line info
// (a trap crosses the wasm boundary with no name or line), so the crash is a catchable throw the
// run worker can attribute through the marker. This prelude fires only when the concatenated
// source has a `.get(` call site to wrap (rewriteListGets below).
const OOB_PRELUDE = [
  "fun arenaAck(): Boolean {",
  '    File(".arena/oob.marker").writeText("")',
  '    File(".arena/eof.marker").writeText("")',
  "    return true",
  "}",
  "fun arenaInBounds(i: Int, n: Int): Boolean {",
  "    arenaAck()",
  "    return i >= 0 && i < n",
  "}",
  "fun arenaOob(i: Int, n: Int): Nothing {",
  '    File(".arena/oob.marker").writeText(i.toString() + "/" + n.toString())',
  "    throw IllegalStateException(\"index out of bounds\")",
  "}",
];

// roundToInt on the JVM rounds ties toward positive infinity (2.5 -> 3, -2.5 -> -2); this
// compiler lowers it to the wasm nearest-even instruction instead (2.5 -> 2, so the lesson's
// `2.5.roundToInt() == 3` prints false). One content program uses it (an interview-basics
// predict drill), so the fix takes the stdin prelude's shape: call sites rename to
// arenaRoundToInt, and floor(this + 0.5) - the Math.round formula - gives the half-up answer.
// The learner's `import kotlin.math.roundToInt` line stays: the drill compiles today (wrong
// numbers, not errors), so the import already passes the compiler untouched.
const ROUNDING_PRELUDE = [
  "fun Double.arenaRoundToInt(): Int {",
  "    return floor(this + 0.5).toInt()",
  "}",
];

// Rewrites the input-reading calls on one line (a space may sit between name and paren, matching
// the detection regex above), leaving string literals alone (a learner
// printing "call readln()" must not have their words edited; Kotlin has no char literals that
// would collide here, and content carries no such strings, but the guard is cheap).
function renameReadlns(line: string): string {
  const mask = (s: string) => s.replace(/\breadlnOrNull\s*\(/g, "arenaStdinOrNull(").replace(/\breadln\s*\(/g, "arenaStdin(");
  let out = "";
  let i = 0;
  while (i < line.length) {
    const q = line.indexOf('"', i);
    if (q < 0) return out + mask(line.slice(i));
    out += mask(line.slice(i, q)) + '"';
    i = q + 1;
    // skip the literal (escape pairs included) and carry it over untouched
    while (i < line.length) {
      if (line[i] === "\\") { out += line.slice(i, i + 2); i += 2; continue; }
      const c = line[i++];
      out += c;
      if (c === '"') break;
    }
  }
  return out;
}

// Rewrites roundToInt call sites to the prelude's arenaRoundToInt, the same string-literal
// guard as the readln rename (a learner printing "roundToInt()" keeps their words).
function renameRoundings(line: string): string {
  const mask = (s: string) => s.replace(/\broundToInt\s*\(/g, "arenaRoundToInt(");
  let out = "";
  let i = 0;
  while (i < line.length) {
    const q = line.indexOf('"', i);
    if (q < 0) return out + mask(line.slice(i));
    out += mask(line.slice(i, q)) + '"';
    i = q + 1;
    // skip the literal (escape pairs included) and carry it over untouched
    while (i < line.length) {
      if (line[i] === "\\") { out += line.slice(i, i + 2); i += 2; continue; }
      const c = line[i++];
      out += c;
      if (c === '"') break;
    }
  }
  return out;
}

// Rewrites `xs.get(i)` call sites to the checked form
// `(if (arenaInBounds(i, xs.size)) xs.get(i) else arenaOob(i, xs.size))`, so an out-of-bounds read
// throws with a marker the run worker can attribute (line info never crosses the wasm trap
// boundary). Arg and receiver each appear twice in the splice: every arg in content is a pure
// identifier or size-minus-one arithmetic (verified across all 18 flipped modules), and a String
// receiver would trip the gate for every index (String.size is 0), so content's zero String
// receivers are a hard fact, and a learner's String.get is the known tail. String templates
// recurse, because the lists lesson's crash site is `"${menu.get(index)}"`; a receiver preceded
// by `.` (a member chain, none in content) is left untouched: its gate name would not resolve and
// a compiling program would stop compiling.
function rewriteListGets(line: string): string {
  let out = "";
  let i = 0;
  while (i < line.length) {
    const q = line.indexOf('"', i);
    if (q < 0) return out + rewritePlainGets(line.slice(i));
    out += rewritePlainGets(line.slice(i, q)) + '"';
    i = q + 1;
    // carry the literal untouched, except template interiors, which are code
    while (i < line.length) {
      if (line[i] === "\\") { out += line.slice(i, i + 2); i += 2; continue; }
      if (line[i] === "$" && line[i + 1] === "{") {
        let depth = 1;
        let j = i + 2;
        while (j < line.length && depth > 0) {
          if (line[j] === "{") depth++;
          else if (line[j] === "}") depth--;
          j++;
        }
        out += "${" + rewriteListGets(line.slice(i + 2, j - 1)) + "}";
        i = j;
        continue;
      }
      const c = line[i++];
      out += c;
      if (c === '"') break;
    }
  }
  return out;
}

// The quote-free stretches: find identifier `.get(` sites and splice the checked form.
function rewritePlainGets(s: string): string {
  let out = "";
  let i = 0;
  for (;;) {
    const rest = s.slice(i);
    const m = /([A-Za-z_][A-Za-z0-9_]*)\.get\(/.exec(rest);
    if (!m) return out + rest;
    const start = i + m.index;
    // `foo.bar.get(...)`: no list identifier to gate on, so the site stays as it is. The scan
    // continues right after the `get(`, so gets inside the skipped call's own argument still wrap.
    if (s[start - 1] === ".") {
      out += s.slice(i, start + m[0].length);
      i = start + m[0].length;
      continue;
    }
    const recv = m[1];
    const argStart = start + m[0].length;
    let depth = 1;
    let j = argStart;
    while (j < s.length && depth > 0) {
      if (s[j] === "(") depth++;
      else if (s[j] === ")") depth--;
      j++;
    }
    const arg = rewritePlainGets(s.slice(argStart, j - 1));
    out += s.slice(i, start);
    out += `(if (arenaInBounds(${arg}, ${recv}.size)) ${recv}.get(${arg}) else arenaOob(${arg}, ${recv}.size))`;
    i = j;
  }
}

// A catch opener line: `} catch (e: X) {` with the try block's brace, or `catch (e: X) {` when
// the brace closed the previous line. The inserted ack shares the catch's own indentation.
const CATCH_LINE = /^(\s*)(?:\}\s*)?catch\s*\([^)]*\)\s*\{/;

export function concatKt(files: SourceFile[]): { source: string; lineMap: ConcatLine[]; filename: string } {
  const importLines: string[] = [];
  const seen = new Set<string>();
  const bodies = files.map((f) => {
    const body: { text: string; line: number }[] = [];
    f.text.split("\n").forEach((text, i) => {
      const trimmed = text.trimStart();
      if (trimmed.startsWith("import ") || trimmed.startsWith("package ")) {
        const key = trimmed.replace(/;\s*$/, "").trim();
        if (!seen.has(key)) {
          seen.add(key);
          importLines.push(key);
        }
        return;
      }
      body.push({ text, line: i + 1 });
    });
    return { name: f.path, body };
  });
  const entry = bodies.findIndex((b) => b.body.some((l) => /\bfun\s+main\s*\(/.test(l.text)));
  const order = bodies.map((_, i) => i);
  if (entry >= 0) {
    order.splice(order.indexOf(entry), 1);
    order.push(entry);
  }
  // The prelude sits before every file, so a learner's own definition of the same names (however
  // unlikely: none in content) would win by Kotlin's last-declaration-wins, probed in abi/m5-probe2.mjs P1.
  const usesStdin = bodies.some((b) => b.body.some((l) => /\breadln(?:OrNull)?\b/.test(l.text)));
  if (usesStdin) for (const b of bodies) {
    for (const l of b.body) l.text = renameReadlns(l.text);
  }
  // roundToInt sites rename to the prelude's extension (nameRounding below). Content data: the
  // only use is interview-basics drill 7's predict, a learner-visible lesson program, so the
  // detection cannot lean on the check file's generated body (which never calls it).
  const usesRounding = bodies.some((b) => b.body.some((l) => /\broundToInt\s*\(/.test(l.text)));
  if (usesRounding) for (const b of bodies) {
    for (const l of b.body) l.text = renameRoundings(l.text);
  }
  // The check file's bodies are engine-generated; the rewrite pass skips them so a check call
  // never gains crash attribution of its own.
  const usesGet = bodies.some((b) => b.name !== CHECK_FILE && b.body.some((l) => /\.get\(/.test(l.text)));
  if (usesGet) for (const b of bodies) {
    if (b.name === CHECK_FILE) continue;
    for (const l of b.body) l.text = rewriteListGets(l.text);
  }
  // A swallowed exception leaves its marker behind, and a later unrelated trap would read the
  // marker back and claim the wrong crash, so every learner catch block starts with arenaAck.
  // Only when a prelude fired (a marker can only exist then: without one the call would not even
  // resolve); no flipped module has a try/catch, so this is tail coverage, skipped for the check
  // file like every other rewrite.
  const usesCatch = (usesGet || usesStdin) &&
    bodies.some((b) => b.name !== CHECK_FILE && b.body.some((l) => CATCH_LINE.test(l.text)));
  if (usesCatch) for (const b of bodies) {
    if (b.name === CHECK_FILE) continue;
    const withAck: { text: string; line: number }[] = [];
    for (const l of b.body) {
      withAck.push(l);
      const m = CATCH_LINE.exec(l.text);
      if (m) withAck.push({ text: m[1] + "    arenaAck()", line: l.line });
    }
    b.body = withAck;
  }
  // Both preludes read and write files, so the import they need goes through the same dedup set
  // as the learner's own imports: once, at the top, before any declaration.
  if (usesGet || usesStdin) {
    const key = "import java.io.File";
    if (!seen.has(key)) {
      seen.add(key);
      importLines.push(key);
    }
  }
  const out: string[] = [];
  const lineMap: ConcatLine[] = [];
  // Imports must precede every declaration: the compiler rejects an import after one, so both
  // preludes go after the hoisted import block.
  for (const imp of importLines) {
    out.push(imp);
    lineMap.push(null);
  }
  // The oob prelude comes first: the stdin prelude calls its arenaAck. Both sit before every file
  // body, so a learner's own definition of the same names (however unlikely: none in content)
  // would win by Kotlin's last-declaration-wins, probed in abi/m5-probe2.mjs P1.
  if (usesGet || usesStdin) for (const l of OOB_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  if (usesStdin) for (const l of STDIN_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  // The rounding prelude carries no import and no marker: it is pure arithmetic, and floor is
  // this compiler's own builtin (a bare name, no kotlin.math prefix).
  if (usesRounding) for (const l of ROUNDING_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  for (const idx of order) {
    for (const l of bodies[idx].body) {
      out.push(l.text);
      lineMap.push({ file: bodies[idx].name, line: l.line });
    }
    out.push("");
    lineMap.push(null);
  }
  return { source: out.join("\n") + "\n", lineMap, filename: files.length > 1 ? "program.kt" : (files[0]?.path ?? "program.kt") };
}

// Parser errors carry a real line/column; semantic ones carry neither (0/0).
export function toDiagnostics(
  errors: { message: string; line: number; col: number }[],
  lineMap: ConcatLine[],
): Diagnostic[] {
  return errors.map((e) => {
    // A parser error can land one past the last line ("expected '}'" at end of file), so a line
    // beyond the map walks back to the nearest mapped line instead of losing its file.
    let i = Math.min(e.line, lineMap.length) - 1;
    while (i >= 0 && !lineMap[i]) i--;
    const from = i >= 0 ? lineMap[i] : null;
    return {
      kind: "error",
      code: "minikotlin",
      file: from ? from.file : "",
      line: from ? from.line : e.line,
      column: e.col,
      message: e.message,
      formatted: e.message,
    };
  });
}
// ---- run path (run.worker's Kotlin mode) -------------------------------------
// Everything below runs only under the kotlin-engine flag. The glue modules are plain vendored
// JavaScript; this dynamic import is what Vite code-splits, so flag-off learners never download
// them. Once loaded, the modules stay: the per-test VFS reset (below) replaces re-importing them,
// which cannot isolate anyway (host-imports.mjs statically binds js-runtime.mjs, so every
// query-string realm still shares one VFS) and costs ~1 ms per fresh import vs ~0.1 ms per reset.

/** The whole minikotlin runtime glue: env bridge plus the shared js-runtime (VFS) module. */
export type KotlinRuntime = {
  makeHostEnv(options: Record<string, unknown>): Record<string, unknown>;
  makeMathImports(bytes: Uint8Array): Promise<Record<string, unknown>>;
  makeCharImports(bytes: Uint8Array): Promise<Record<string, unknown>>;
  io: IoRuntime;
};

let runtimePromise: Promise<KotlinRuntime> | null = null;

/** Loads the vendored runtime glue once (flag path only). */
export function kotlinRuntime(): Promise<KotlinRuntime> {
  if (!runtimePromise) {
    runtimePromise = (async () => {
      const host = await import("../../engine/dist/minikotlin/host-imports.mjs");
      const math = await import("../../engine/dist/minikotlin/math-runtime.mjs");
      const char = await import("../../engine/dist/minikotlin/char-runtime.mjs");
      const io = (await import("../../engine/dist/minikotlin/js-runtime.mjs")) as unknown as IoRuntime;
      const h = host as unknown as KotlinRuntime;
      return {
        makeHostEnv: h.makeHostEnv,
        makeMathImports: (b: Uint8Array) => math.makeMathImports(b) as Promise<Record<string, unknown>>,
        makeCharImports: (b: Uint8Array) => char.makeCharImports(b) as Promise<Record<string, unknown>>,
        io,
      };
    })() as Promise<KotlinRuntime>;
  }
  return runtimePromise;
}

/**
 * Clears the runtime's module-global VFS (js-runtime.mjs's vfsFiles/vfsDirs) between two tests in
 * one worker, using only the module's public exports. jsIoListAll (the vendored patch) is needed
 * here: VFS paths are stored as given, so a program that wrote "out.txt" (relative) is invisible
 * to a directory walk from "/", and a "/"-walk reset would silently leave such files behind.
 * R1 probe (abi/r1-probe.mjs): contamination is real without this; reset costs ~0.09 ms.
 */
export function vfsReset(io: IoRuntime) {
  for (const path of io.jsIoListAll()) io.jsIoFileDelete(io.jsIoFileNew(path));
  // Empty directories are not graded content but a stale File(dir).exists() would read true in
  // the next test, so the directory set goes too (it has no other listing API; see the patch).
  for (const dir of io.jsIoListDirs()) io.jsIoFileDelete(io.jsIoFileNew(dir));
}

/**
 * Seeds the test's given files into the VFS (plain text via writeText; binary content such as a
 * PNG through readBytes' inverse, so byte round-trips survive). Returns the paths seeded.
 */
export function vfsSeed(io: IoRuntime, files: Record<string, string | Uint8Array>): string[] {
  const seeded: string[] = [];
  for (const [name, content] of Object.entries(files)) {
    // jsIoFileMkdirs marks the path itself as a directory, so only the file's PARENT may go
    // through it; mkdirs on the file's own path would make it read back as a dir.
    const parent = name.replace(/\\/g, "/").split("/").slice(0, -1).join("/");
    if (parent) io.jsIoFileMkdirs(io.jsIoFileNew(parent));
    const file = io.jsIoFileNew(name);
    if (typeof content === "string") io.jsIoFileWriteText(file, content);
    else io.jsIoFileWriteText(file, String.fromCharCode(...bytesWindow(content)));
    seeded.push(io.jsIoFilePath(file));
  }
  return seeded;
}

/** The VFS is text-only, so bytes are stored as latin-1 chars; window to avoid spread limits. */
function bytesWindow(bytes: Uint8Array): number[] {
  const out: number[] = [];
  for (let i = 0; i < bytes.length; i += 4096) out.push(...bytes.subarray(i, i + 4096));
  return out;
}

/**
 * Reads every file the program left in the VFS: the grader expects "all files in the working
 * folder" (types.ts). jsIoListAll covers relative-path files a "/" walk can't see (the same
 * reason the vendored patch exists); non-text content round-trips as bytes via readBytes.
 */
export function vfsReadAll(io: IoRuntime): Record<string, string | Uint8Array> {
  const files: Record<string, string | Uint8Array> = {};
  for (const path of io.jsIoListAll()) {
    const bytes = io.jsIoFileReadBytes(io.jsIoFileNew(path));
    files[path.replace(/^\//, "")] = textOrBytes(bytes);
  }
  return files;
}
