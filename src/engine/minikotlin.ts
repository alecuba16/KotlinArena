// The minikotlin engine's Kotlin-facing pieces: how several .kt files become the single source
// string its one-shot compiler takes, and how its diagnostics come back to the site's shapes.
// Everything here runs only while the kotlin-engine flag is on (compile.worker.ts).

import type { Diagnostic, SourceFile } from "./types";
import { textOrBytes } from "../grader/assets";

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
  const out: string[] = [];
  const lineMap: ConcatLine[] = [];
  for (const imp of importLines) {
    out.push(imp);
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
