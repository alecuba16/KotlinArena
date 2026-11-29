// The minikotlin engine's Kotlin-facing pieces: how several .kt files become the single source
// string its one-shot compiler takes, and how its diagnostics come back to the site's shapes.
// Everything here runs only while the kotlin-engine flag is on (compile.worker.ts).

import type { Diagnostic, SourceFile } from "./types";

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

// minikotlin's errors as the site's diagnostics: a parser error carries a real line and column,
// a semantic one has neither (line 0, column 0), so a line that maps nowhere keeps the message
// alone rather than a wrong position.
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