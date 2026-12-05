// Tests of fixSemicolons (src/engine/minikotlin.ts): the concatKt pass that repairs the two
// semicolon shapes legal in Kotlin but rejected by the vendored compiler: a `;` between an if
// branch and its else ("unresolved identifier 'else'"), and a `;` standing as a whole statement
// ("expected expression"). Semicolons that separate two real statements, end a line, or sit in
// strings and comments stay untouched (those compile fine, probed against the wasm). Run: npm run test:unit
import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";

// minikotlin.ts is TypeScript: bundle it into one module to import concatKt here.
const bundle = buildSync({ entryPoints: [new URL("../src/engine/minikotlin.ts", import.meta.url).pathname], bundle: true, format: "esm", platform: "node", write: false, logLevel: "silent" });
const { concatKt } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);

/** concatKt of one file: the pass chain's output source. */
const out = (text) => concatKt([{ path: "Main.kt", text }]).source;
const has = (source, needle) => source.includes(needle);
const no = (source, needle) => !source.includes(needle);

test("a semicolon between an if branch and its else drops", () => {
  const r = out(`fun main() {
    if (1 > 0) print("pos"); else print("neg")
}`);
  assert.ok(has(r, 'if (1 > 0) print("pos") else print("neg")'), "the else joins the if");
});

test("a semicolon after a block body before else drops", () => {
  const r = out(`fun main() {
    if (1 > 0) { print("pos") }; else { print("neg") }
}`);
  assert.ok(has(r, 'if (1 > 0) { print("pos") } else { print("neg") }'), "block else joins the if");
});

test("a trailing semicolon before an else on the next line drops", () => {
  const r = out(`fun main() {
    val x = 1
    if (x > 0) print("pos");
    else print("neg")
}`);
  assert.ok(has(r, 'if (x > 0) print("pos")\n    else print("neg")'), "the if line loses its semicolon");
});

test("a chain of semicolons before an else all drop", () => {
  const r = out(`fun main() {
    if (1 > 0) print("a");; else print("b")
}`);
  assert.ok(has(r, 'if (1 > 0) print("a") else print("b")'), "every semicolon before else goes");
});

test("an else-if chain keeps its shape, semicolons dropped", () => {
  const r = out(`fun main() {
    val x = 3
    if (x == 1) print("one"); else if (x == 2) print("two"); else print("many")
}`);
  assert.ok(has(r, 'if (x == 1) print("one") else if (x == 2) print("two") else print("many")'), "chain stays one statement");
});

test("a lone semicolon line becomes empty", () => {
  const r = out(`fun main() {
    ;
    println("x")
}`);
  assert.ok(no(r.replace("println", "X"), ";"), "no semicolon statement left");
  assert.ok(has(r, "\n    \n"), "the line itself stays blank");
});

test("a lone semicolon line keeps its comment", () => {
  const r = out(`fun main() {
    ; // nothing here
    println("x")
}`);
  assert.ok(has(r, "// nothing here"), "the comment survives");
  assert.ok(no(r.replace("// nothing here", ""), ";\n"), "only the semicolons go");
});

test("lone semicolons between top-level declarations clear", () => {
  const r = out(`fun a() = 1;
;
;
fun main() {
    println(a())
}`);
  assert.ok(no(r, "\n;"), "no semicolon-only lines left");
  assert.ok(has(r, "fun a() = 1"), "the declaration itself survives");
});

test("a semicolon between two statements stays", () => {
  const r = out(`fun main() {
    print("a"); print("b")
}`);
  assert.ok(has(r, 'print("a"); print("b")'), "a real separator is kept");
});

test("a trailing semicolon with no else after it stays", () => {
  const r = out(`fun main() {
    val x = 1;
    println(x)
}`);
  assert.ok(has(r, "val x = 1;"), "the line keeps its semicolon");
});

test("semicolons inside strings and comments stay", () => {
  const r = out(`fun main() {
    println("; else")
}
// ;;; trailing comment`);
  assert.ok(has(r, 'println("; else")'), "string literal untouched");
  assert.ok(has(r, "// ;;; trailing comment"), "comment untouched");
});

test("a line ending in a semicolon before an unrelated line keeps it", () => {
  const r = out(`fun main() {
    val x = 1;
    println(x);
}`);
  assert.ok(has(r, "val x = 1;"), "semicolon kept without an else following");
  assert.ok(has(r, "println(x);"), "last line's semicolon kept too");
});

test("an else inside a string is not touched", () => {
  const r = out(`fun main() {
    println("a; else b")
}`);
  assert.ok(has(r, '"a; else b"'), "the ; else inside the literal survives");
});

test("a semicolon line whose next line is a comment then else joins", () => {
  const r = out(`fun main() {
    if (1 > 0) print("pos");
    // which branch
    else print("neg")
}`);
  assert.ok(has(r, 'if (1 > 0) print("pos")\n    // which branch\n    else print("neg")'), "the if line's semicolon drops across the comment");
});