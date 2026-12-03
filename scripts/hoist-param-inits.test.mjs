// Tests of hoistParamInits (src/engine/minikotlin.ts): the pass that moves a class-level property
// initializer reading a ctor param through a collection call into `init { NAME = EXPR }`, which the
// vendored compiler lowers correctly. The probed triggers: 2+ construction sites of the class in
// the unit, or a bare param in a class with an init block. Locals in member funs, string braces and
// nested classes are the shapes the pass must not corrupt. Run: npm run test:unit
import test from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";

// minikotlin.ts is TypeScript: bundle it into one module to import concatKt here.
const bundle = buildSync({ entryPoints: [new URL("../src/engine/minikotlin.ts", import.meta.url).pathname], bundle: true, format: "esm", platform: "node", write: false, logLevel: "silent" });
const { concatKt } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString("base64")}`);

/** concatKt of one file: the pass chain's output source. */
const out = (text) => concatKt([{ path: "Main.kt", text }]).source;
const has = (source, needle) => source.includes(needle);

test("two construction sites hoist the param-collection init", () => {
  const r = out(`class Plan(guests: MutableList<String>) {
    private var order = guests.toMutableList()
}
fun main() {
    val a = Plan(mutableListOf("x"))
    val b = Plan(mutableListOf("y"))
    println(a)
}`);
  assert.ok(has(r, "private var order: MutableList<String>"), "typed declaration emitted");
  assert.ok(has(r, "init { order = guests.toMutableList() }"), "init assignment carries the expression");
});

test("one site without an init block stays untouched", () => {
  const r = out(`class Plan(guests: MutableList<String>) {
    private var order = guests.toMutableList()
}
fun main() {
    val a = Plan(mutableListOf("x"))
    println(a)
}`);
  assert.ok(has(r, "private var order = guests.toMutableList()"), "no hoist outside the triggers");
});

test("bare param with an init block hoists", () => {
  const r = out(`class Hat(names: MutableList<String>) {
    val drawn = names.toMutableList()
    init { println("start") }
}
fun main() {
    val a = Hat(mutableListOf("x"))
    println(a)
}`);
  assert.ok(has(r, "val drawn: MutableList<String>"), "bare-param class hoists");
  assert.ok(has(r, "init { drawn = names.toMutableList() }"), "assignment before the original init");
});

test("init after the property also triggers the bare-param hoist", () => {
  const r = out(`class Hat(names: MutableList<String>) {
    val drawn = names.toMutableList()
    init { println("later") }
}
fun main() {
    val a = Hat(mutableListOf("x"))
    println(a)
}`);
  assert.ok(has(r, "init { drawn = names.toMutableList() }"), "prescan finds the later init");
});

test("local val in a member fun is never hoisted", () => {
  const r = out(`class Member(val src: List<String>) {
    fun work(): Int {
        val m = src.toMutableList()
        return m.size
    }
}
fun main() {
    val a = Member(listOf("a"))
    val b = Member(listOf("b"))
    println(a.work())
    println(b.work())
}`);
  assert.ok(has(r, "val m = src.toMutableList()"), "fun local stays a local");
  assert.ok(!has(r, "init { m ="), "no init inside the function");
});

test("braces in string and char literals do not corrupt the class scan", () => {
  const r = out(`class Quote(val s: String) {
    val text = "a } b { c"
    val c = '}'
    val data = s.toList()
    fun dump() { println(data) }
}
fun main() {
    val q1 = Quote("ab")
    val q2 = Quote("cd")
    q1.dump()
    q2.dump()
}`);
  assert.ok(has(r, 'val text = "a } b { c"'), "string literal kept");
  assert.ok(has(r, "val data = s.toList()"), "property kept when only Quote sites exist");
});

test("nested class gets its own frame and hoists its own param init", () => {
  const r = out(`class Outer(val innerSrc: List<String>) {
    class Inner(val src: List<String>) {
        val data = src.toMutableList()
    }
    val one = Inner(innerSrc)
    val two = Inner(innerSrc)
}
fun main() {
    val o = Outer(listOf("a"))
    println(o.one.data)
    println(o.two.data)
}`);
  assert.ok(has(r, "class Inner(val src: List<String>) {"), "inner class declaration kept");
  assert.ok(has(r, "init { data = src.toMutableList() }"), "inner property hoists");
});

test("initializer on the next line hoists with the declaration", () => {
  const r = out(`class Box(val items: List<String>) {
    val copy =
        items.toMutableList()
}
fun main() {
    val x = Box(listOf("a"))
    val y = Box(listOf("b"))
    println(x.copy)
    println(y.copy)
}`);
  assert.ok(has(r, "val copy: MutableList<String>"), "two-line declaration typed");
  assert.ok(has(r, "init { copy = items.toMutableList() }"), "next-line expression moved into the init");
  assert.ok(!has(r, "val copy ="), "the old declaration shape is gone");
});

test("trailing comment on the initializer line is preserved", () => {
  const r = out(`class Keep(val src: List<String>) {
    val data = src.toMutableList() // keep me
}
fun main() {
    val a = Keep(listOf("a"))
    val b = Keep(listOf("b"))
    println(a.data)
    println(b.data)
}`);
  assert.ok(has(r, "// keep me"), "comment survives the hoist");
});

test("direct copy and scalar call shapes stay untouched", () => {
  const r = out(`class Immune(val seed: Int, val name: String) {
    val copy = seed
    val upper = name.uppercase()
}
fun main() {
    val a = Immune(1, "a")
    val b = Immune(2, "b")
    println(a.copy)
    println(b.upper)
}`);
  assert.ok(has(r, "val copy = seed"), "direct copy untouched");
  assert.ok(has(r, "val upper = name.uppercase()"), "scalar call untouched");
});