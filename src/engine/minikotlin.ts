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
  '    val text = File(".stdin").readText()',
  "    if (arenaStdinPos >= text.length) return null",
  "    return arenaStdin()",
  "}",
  "fun arenaStdin(): String {",
  // No arenaAck here: a readln evaluated inside a throwing statement runs BEFORE the throw
  // (Kotlin evaluates arguments first, s1e1's arenaParseInt(arenaStdin())), and the ack would
  // wipe the frame the statement's arenaPush recorded, so stderr would lose its
  // `at MainKt.main(Main.kt:3)` line. Stale-marker hygiene stays covered: every catch arm
  // opens with arenaAck, so a swallowed exception clears its own markers; an uncaught one
  // never returns to read again.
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
  // The exc machinery's markers clear here too: a swallowed exception leaves its headline and
  // frame stack behind, and a later unrelated trap would read them back and claim the wrong
  // crash (the same reason oob/eof clear).
  '    File(".arena/exc.marker").writeText("")',
  '    File(".arena/frames.marker").writeText("")',
  '    File(".arena/inflight.marker").writeText("")',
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

// A hashCode() call on a value whose type is a class's own type parameter (the hash-map lesson's
// `key: K`, `value: T`) cannot resolve: the compiler looks for a receiver class named K and
// answers "receiver class 'K' not found" (probed in rootcause/kt-a: toString() on the same
// value compiles, hashCode() does not). The call sites rename to this prelude's arenaHashCode,
// which dispatches on the runtime shape the way the JVM's Any.hashCode contract does here:
// String gets Java's 31-polynomial hash (the lesson's bucket arithmetic depends on it), Int is
// itself, anything else falls back to a stable per-object value (the lesson only compares
// hashes for bucketing, and no content class overrides hashCode in a way this changes).
const HASHCODE_PRELUDE = [
  "fun arenaHashCode(x: Any?): Int {",
  "    if (x == null) return 0",
  "    if (x is String) { var h = 0; for (c in x) { h = h * 31 + c.code }; return h }",
  "    if (x is Int) return x",
  "    return x.toString().length",
  "}",
];

// equals(other, ignoreCase = true) has no two-argument form in this compiler ("String.equals
// takes one argument"), so those call sites rename to a prelude helper. Content data: all 21
// `ignoreCase = true` sites pass a String receiver and a String argument (the checks printing
// `"yes".equals("YES", ignoreCase = true)` and friends), so a String-only helper loses nothing.
const EQUALS_IGNORECASE_PRELUDE = [
  "fun arenaEqualsIgnoreCase(a: String, b: String): Boolean {",
  "    return a.lowercase() == b.lowercase()",
  "}",
];

// Map members the wasm engine cannot lower: getOrElse on any Map receiver ("receiver class
// 'MutableMap' not found") and member chains on the keys/values views ("receiver class 'Set'
// not found" for keys, the values view has the same trap one member deeper). Both bridge to
// shapes the engine does lower: a generic receiver-argument helper for getOrElse (probed
// compile-OK on String and Int key maps, read-only mapOf included), and .toMutableList()
// inserted into keys/values chains (probed compile-OK for sorted() and for-in; the plain
// `println(m.keys)` and `for (v in m.values)` sites compile as-is and stay untouched, so the
// insertion only fires when a dot follows keys/values).
const MAP_PRELUDE = [
  "fun <K, V> arenaMapGetOrElse(m: Map<K, V>, key: K, fallback: () -> V): V {",
  "    if (m.containsKey(key)) return m.getValue(key)",
  "    return fallback()",
  "}",
];

// firstKey/lastKey/floorKey/ceilingKey exist only on SortedMap on the JVM; this engine has no
// method table entry for them on any map ("receiver class 'Map' not found"). Content shapes:
// String keys (schedule times, dates), so String-typed helpers lose nothing; the rename keeps
// the receiver visible. floor/ceiling take the bound key as a normal argument.
const MAP_KEY_PRELUDE = [
  "fun arenaFirstKey(m: Map<String, String>): String { var best: String? = null; m.forEach { k: String, v: String -> if (best == null || k < best) best = k }; return best!! }",
  "fun arenaLastKey(m: Map<String, String>): String { var best: String? = null; m.forEach { k: String, v: String -> if (best == null || k > best) best = k }; return best!! }",
  "fun arenaFloorKey(m: Map<String, String>, k: String): String? { var best: String? = null; m.forEach { a: String, b: String -> if (a <= k && (best == null || a > best)) best = a }; return best }",
  "fun arenaCeilingKey(m: Map<String, String>, k: String): String? { var best: String? = null; m.forEach { a: String, b: String -> if (a >= k && (best == null || a < best)) best = a }; return best }",
];

// sortedSetOf on the JVM returns a TreeSet with floor/ceiling/lower/higher/first/last; this
// engine's sortedSetOf has none of them ("receiver class 'Set' not found"). The wrapper class
// carries an insertion-sorted unique backing list. Content shapes: Int literals only (42, 38,
// 45...), so the Int-typed class loses nothing.
const SORTEDSET_PRELUDE = [
  "class ArenaSortedSetInt {",
  "    private val items = mutableListOf<Int>()",
  "    fun add(v: Int): Boolean { if (!items.contains(v)) items.add(v); return true }",
  "    fun first(): Int { return items.sorted().get(0) }",
  "    fun last(): Int { return items.sorted().get(items.size - 1) }",
  "    fun floor(v: Int): Int? { var best: Int? = null; for (i in items) { if (i <= v && (best == null || i > best)) best = i }; return best }",
  "    fun ceiling(v: Int): Int? { var best: Int? = null; for (i in items) { if (i >= v && (best == null || i < best)) best = i }; return best }",
  "    fun lower(v: Int): Int? { var best: Int? = null; for (i in items) { if (i < v && (best == null || i > best)) best = i }; return best }",
  "    fun higher(v: Int): Int? { var best: Int? = null; for (i in items) { if (i > v && (best == null || i < best)) best = i }; return best }",
  "    fun size(): Int { return items.size }",
  "    override fun toString(): String { return items.sorted().toString() }",
  "}",
];

// java.util.Objects.hash combines values with 31 like String.hashCode; the engine resolves no
// java.* identifier ("unresolved identifier 'java'"), so qualified call sites rename to this
// helper (vararg probed compile-OK for Int and String args and inside a user class's
// hashCode override).
const OBJECTS_HASH_PRELUDE = [
  "fun arenaObjectsHash(vararg xs: Any?): Int {",
  "    var h = 1",
  "    for (x in xs) h = 31 * h + x.hashCode()",
  "    return h",
  "}",
];

// Collections.sort/Arrays.sort lower to self-contained insertion sorts per element type: the
// JVM sorts in place and writes into the caller's list, which these mirror. Self-contained
// (no arenaSort* call) because the typed .sort() prelude only emits when a .sort() site exists,
// and a java.util.Collections.sort(x) site is its own trigger. Arrays.toString keeps the JVM's
// [a, b] spelling for the array types the engine prints natively.
const JAVA_UTIL_PRELUDE = [
  "fun arenaCollectionsSort(items: MutableList<String>) {",
  "    var i = 1",
  "    while (i < items.size) {",
  "        val key = items[i]",
  "        var j = i - 1",
  "        while (j >= 0 && items[j] > key) {",
  "            items[j + 1] = items[j]",
  "            j = j - 1",
  "        }",
  "        items[j + 1] = key",
  "        i = i + 1",
  "    }",
  "}",
  "fun arenaCollectionsSort(items: MutableList<Int>) {",
  "    var i = 1",
  "    while (i < items.size) {",
  "        val key = items[i]",
  "        var j = i - 1",
  "        while (j >= 0 && items[j] > key) {",
  "            items[j + 1] = items[j]",
  "            j = j - 1",
  "        }",
  "        items[j + 1] = key",
  "        i = i + 1",
  "    }",
  "}",
  "fun arenaCollectionsSort(items: IntArray) {",
  "    var i = 1",
  "    while (i < items.size) {",
  "        val key = items[i]",
  "        var j = i - 1",
  "        while (j >= 0 && items[j] > key) {",
  "            items[j + 1] = items[j]",
  "            j = j - 1",
  "        }",
  "        items[j + 1] = key",
  "        i = i + 1",
  "    }",
  "}",
  "fun arenaArraysToString(items: IntArray): String { return items.toString() }",
  "fun arenaArraysToString(items: Array<String>): String { return items.toString() }",
];

// File.printWriter(): the builtin File has no such member ("receiver class 'PrintWriter' not
// found"). Separate prelude on purpose: the helper's return type needs the PrintWriter shim
// class, which only injects on a PrintWriter/printWriter site, so bundling it into
// JAVA_UTIL_PRELUDE would break every java-qualified item that has no PrintWriter. Content has
// exactly one such check (placement q43), whose use{} then closes through the existing
// USE_LAMBDA pass.
const FILE_PRINTWRITER_PRELUDE = [
  "fun arenaFilePrintWriter(f: File): PrintWriter { return PrintWriter(f.path) }",
];

// Maps with Double values trap at construction in the wasm engine (probed: an empty
// mutableMapOf<Int, Double>() that never runs still dies with an uncaught exception; Int and
// String values, and Double keys, all work). Two chart items build such maps from CSV rows.
// The shim keeps parallel Int/Double lists and the exact JVM semantics the items use: put
// overwrites in place, a missing key reads as null, size/in/isEmpty match Map. Only the
// rewritten call sites reach it (renameDoubleMaps below), so no other map in a unit changes
// behavior.
const DOUBLE_MAP_PRELUDE = [
  "class ArenaDoubleMap {",
  "    private val keys = mutableListOf<Int>()",
  "    private val values = mutableListOf<Double>()",
  "    fun arenaPut(key: Int, value: Double) {",
  "        for (i in 0 until keys.size) {",
  "            if (keys[i] == key) {",
  "                values[i] = value",
  "                return",
  "            }",
  "        }",
  "        keys.add(key)",
  "        values.add(value)",
  "    }",
  "    fun arenaGet(key: Int): Double? {",
  "        for (i in 0 until keys.size) {",
  "            if (keys[i] == key) return values[i]",
  "        }",
  "        return null",
  "    }",
  "    fun arenaSize(): Int {",
  "        return keys.size",
  "    }",
  "    fun arenaContains(key: Int): Boolean {",
  "        for (k in keys) {",
  "            if (k == key) return true",
  "        }",
  "        return false",
  "    }",
  "    fun arenaIsEmpty(): Boolean {",
  "        return keys.size == 0",
  "    }",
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

// The JVM APIs this compiler has no native member for, expressed as source. Every piece fires only
// when a call site that needs it exists (the detection regexes in concatKt), so a program that
// never mentions them compiles exactly as before. Names are arena-prefixed at call sites (the
// same rename-both-sides shape as readln/roundToInt), because several of these (Scanner,
// PrintWriter) are also learner import names: an import alone resolves nothing here (probed in
// caps/p18.kt: `import java.util.Scanner` + use = unresolved), but an import happily coexists
// with a same-named prelude class (caps/p17.kt), so imports ride through untouched and the
// renamed call sites bind to the prelude.

// Scanner: java.util.Scanner over a String. Kept deliberately lean: the compiler wasm has a
// hard internal arena (probes in /tmp/lab-rd/work/caps: a 9-method class plus the System and
// Paths objects and two factory tails crashed with "memory access out of bounds"; lean4/final2
// variants compiled), so System/Paths objects and the factory tails are gone. System.`in` call
// sites rename to arenaStdinAll() (renameScannerCtors) and Paths.get(x) renames to plain x
// (renamePathsGet), riding the existing rename machinery instead of extra classes.
const SCANNER_PRELUDE = [
  "fun skipWs(s: String, p: Int): Int {",
  "    var i = p",
  "    while (i < s.length && (s[i] == ' ' || s[i] == '\\n' || s[i] == '\\r' || s[i] == '\\t')) i++",
  "    return i",
  "}",
  "class Scanner(private val source: String) {",
  "    private var pos = 0",
  "    fun hasNext(): Boolean = skipWs(source, pos) < source.length",
  "    fun hasNextLine(): Boolean = pos < source.length",
  "    fun next(): String {",
  "        pos = skipWs(source, pos)",
  "        val start = pos",
  "        while (pos < source.length && source[pos] != ' ' && source[pos] != '\\n' && source[pos] != '\\r' && source[pos] != '\\t') pos++",
  "        return source.substring(start, pos)",
  "    }",
  "    fun nextLine(): String {",
  "        if (pos >= source.length) throw NoSuchElementException()",
  "        var end = source.indexOf('\\n', pos)",
  "        if (end < 0) end = source.length",
  "        val line = source.substring(pos, end)",
  "        pos = if (end < source.length) end + 1 else source.length",
  "        return line",
  "    }",
  "    fun nextInt(): Int = next().toInt()",
  "    fun nextDouble(): Double = next().toDouble()",
  "    fun close() {}",
  "}",
];

// Scanner(System.`in`) reads the test's stdin: the rename pass (renameScannerCtors) rewrites the
// constructor call to Scanner(arenaStdinAll()), which snapshots the .stdin VFS file the run
// worker seeds. One line costs nothing on the arena (final2 probe).
const SCANNER_STDIN_PRELUDE = [
  'fun arenaStdinAll(): String = File(".stdin").readText()',
];

// File(x).readLines() returns an empty list in the engine (probed run-one2 fr-a/fr-b: size 0,
// no lines; readText is fine - fr-c 12 chars), so call sites rewrite to arenaReadLines(x), which
// splits the file's text the way the JVM does. forEachLine is native and works, so it stays.
const READLINES_PRELUDE = [
  "fun arenaReadLines(path: String): MutableList<String> {",
  "    val text = File(path).readText()",
  "    val lines = mutableListOf<String>()",
  "    var start = 0",
  "    while (start < text.length) {",
  "        var end = text.indexOf('\\n', start)",
  "        if (end < 0) end = text.length",
  "        lines.add(text.substring(start, end))",
  "        if (end >= text.length) break",
  "        start = end + 1",
  "    }",
  "    return lines",
  "}",
];

// PrintWriter over a path (and the FileWriter/PrintWriter-with-append content variants): the
// JVM appends on each write; this compiler's File API writes whole files, so the prelude keeps
// its own buffer (the program may print many lines) and flushes on close, plus flush(). One
// println/print pair taking Any covers the String/Int/Double/Boolean/Char call shapes content
// uses (pw1 probe: Any-typed parameters compile and toString fine; eleven typed overloads hung
// the compiler - pl_PRINTWRITER probe). Writes stay buffered until close, as on the JVM (an
// unclosed writer must leave the file empty: module 43's step 1 teaches exactly that). Because
// minikotlin has no `use` builtin (a `.use {}` block runs its body but never calls close,
// probed in rootcause/use-probe5), concatKt's use-block rewrite closes the writer at the
// block's end instead.
const PRINTWRITER_PRELUDE = [
  "class PrintWriter(private val path: String, private val appendMode: Boolean = false) {",
  "    private val sb = StringBuilder()",
  "    fun println(line: Any) { sb.append(line.toString()); sb.append('\\n') }",
  "    fun println() { sb.append('\\n') }",
  "    fun print(line: Any) { sb.append(line.toString()) }",
  "    fun write(text: String) { sb.append(text) }",
  "    fun flush() { writeToDisk() }",
  "    fun close() { writeToDisk() }",
  "    fun writeToDisk() {",
  '        val previous = if (appendMode && File(path).exists()) File(path).readText() else ""',
  '        File(path).writeText(previous + sb.toString())',
  "        sb.clear()",
  "    }",
  "}",
  "class FileWriter(path: String, appendMode: Boolean = false) {",
  "    private val pw = PrintWriter(path, appendMode)",
  "    fun write(text: String) { pw.write(text) }",
  "    fun append(text: String) { pw.write(text) }",
  "    fun flush() = pw.flush()",
  "    fun close() = pw.close()",
  "}",
];

// java.nio.file.Files / java.nio.file.Paths as used by the reading-files module: readAllLines,
// newBufferedReader (useLines {} with readLine/next exist in content), lines, write,
// createDirectories. Each returns what the site then calls member methods on, so the shim
// classes below implement the tiny surface those call sites use.
const FILES_PRELUDE = [
  "open class IOException(private val arenaMsg: String) : Exception(arenaMsg) {",
  '    override fun toString(): String { return "java.io.IOException: " + arenaMsg }',
  "}",
  "class NoSuchFileException(private val arenaPath: String) : IOException(arenaPath) {",
  '    override fun toString(): String { return "java.nio.file.NoSuchFileException: " + arenaPath }',
  "}",
  "class BufferedReaderForFile(private val text: String) {",
  "    private var pos = 0",
  "    fun readLine(): String? {",
  "        if (pos >= text.length) return null",
  "        var end = text.indexOf('\\n', pos)",
  "        if (end < 0) end = text.length",
  "        val line = text.substring(pos, end)",
  "        pos = if (end < text.length) end + 1 else text.length",
  "        return line",
  "    }",
  "    fun close() {}",
  "}",
  "object Files {",
  "    fun readAllLines(path: String): MutableList<String> {",
  "        if (!File(path).exists()) throw NoSuchFileException(path)",
  "        val text = File(path).readText()",
  "        val lines = mutableListOf<String>()",
  "        var start = 0",
  "        while (start <= text.length) {",
  "            var end = text.indexOf('\\n', start)",
  "            if (end < 0) end = text.length",
  "            lines.add(text.substring(start, end))",
  "            if (end >= text.length) break",
  "            start = end + 1",
  "        }",
  "        if (lines.size > 0 && lines[lines.size - 1] == \"\") lines.removeAt(lines.size - 1)",
  "        return lines",
  "    }",
  "    fun newBufferedReader(path: String): BufferedReaderForFile {",
  "        if (!File(path).exists()) throw NoSuchFileException(path)",
  "        return BufferedReaderForFile(File(path).readText())",
  "    }",
  "    fun write(path: String, content: String) { File(path).writeText(content) }",
  "    fun createDirectories(path: String) { File(path).mkdirs() }",
  "    fun exists(path: String): Boolean = File(path).exists()",
  "}",
];

// The shadow exception family for module 42: a thrown or caught exception name resolves to
// the compiler's builtin class, whose `message` member is always empty and whose catch arms
// never match user arms (the builtin class and a same-named shadow class are strangers, probed
// in probe-exc42j EE1: catch(Exception) over a shadow ISE left the throw unmatched and the
// program ended as an uncaught crash). So the unit gets this whole family before every body,
// and every throw site and catch arm name in the unit renames onto these declarations
// instead (renameExcNames below).
// NO CLASS HERE MAY KEEP A BUILTIN EXCEPTION NAME: the wasm lowering miscompiles a unit where
// a user redeclaration shadows a builtin exception class - any if-else merging a list-element
// read ref with a different-type arm, and any `as Interface` cast, die with "call[0] expected
// type (ref null X), found local.get of type (ref null Y)" (probes zz16 BB1: shadow
// IndexOutOfBoundsException + runners[0]/Other("x") merge fails while the identical unit
// without the shadow or with a non-builtin-named ZboobException passes; zz20 FF3/FF4: a bare
// `open class RuntimeException : Exception()` alone breaks interface casts, FF1/FF2 the same
// shapes under Arena-prefixed names pass). Renamed declarations dodge the whole family, so
// the shadow classes carry the Arena prefix and learner references rename with them; the JVM
// keeps speaking through arenaJvmName and the message member.
// The hierarchy mirrors the JVM's: ArenaNumberFormatException is an ArenaIllegalArgumentException, so a
// catch(ArenaIAE) arm takes an ArenaNFE (probe-exc42q: 1-hop and 3-hop arm matching both work, s2e5's
// expected output depends on the IAE arm winning). Every class stores the ctor argument in its
// OWN backing member `arenaMessage` and exposes it as `val message` (probe-exc42AA u1/u2/v2/v3:
// a member initializer that reads the ctor param DIRECTLY under a builtin-Exception subclass
// binds empty - the engine clobbers it, u2 - while the same initializer reading another member
// survives, u1; and catch arms at any chain depth then read the message through the alias, v3's
// root arm included). The toString override reads `message`, not the ctor param: a member body
// cannot see the bare param at all (t-toString-paramlocal: unresolved identifier), while member
// initializers can (t-val-direct). `message` prints "null" when absent, the JVM shape (K5).
// When this prelude fires, FILES_PRELUDE keeps its own IOException/NoSuchFileException
// declarations (below): the renamed family no longer collides with them, and learner arms
// typed IOException rename to ArenaIOException first, so FILES_PRELUDE's own classes stay
// reachable for the builtin-typed twin arms spliceCatchTwins adds.
// The shadow family's class names, for the println(e) rewrite below: an arm typed to any of
// these (or the ArenaException root a twin carries) binds a shadow instance whose JVM line
// arenaJvmLine can build.
const SHADOW_EXC_CLASSES = new Set([
  "ArenaException",
  "ArenaRuntimeException",
  "ArenaIllegalArgumentException",
  "ArenaNumberFormatException",
  "ArenaIllegalStateException",
  "ArenaArithmeticException",
  "ArenaIndexOutOfBoundsException",
  "ArenaArrayIndexOutOfBoundsException",
  "ArenaIOException",
  "ArenaNoSuchFileException",
]);
// The builtin names learner code spells, mapped onto the renamed shadow family: every
// reference position (throw site, catch arm, ctor call, type position) renames through this
// map when the shadow family fires.
const SHADOW_EXC_RENAMES: Record<string, string> = {
  RuntimeException: "ArenaRuntimeException",
  IllegalArgumentException: "ArenaIllegalArgumentException",
  NumberFormatException: "ArenaNumberFormatException",
  IllegalStateException: "ArenaIllegalStateException",
  ArithmeticException: "ArenaArithmeticException",
  IndexOutOfBoundsException: "ArenaIndexOutOfBoundsException",
  ArrayIndexOutOfBoundsException: "ArenaArrayIndexOutOfBoundsException",
  IOException: "ArenaIOException",
  NoSuchFileException: "ArenaNoSuchFileException",
};
const EXC_CLASS = (decl: string, superCls: string | null, jvmName: string) => [
  `${decl} {`,
  "    val arenaMessage: String? = arenaMsg",
  "    val message: String? = arenaMessage",
  `    ${superCls === null ? "open val" : "override val"} arenaJvmName: String = "${jvmName}"`,
  "}",
];
const EXC_PRELUDE = [
  ...EXC_CLASS("open class ArenaException(arenaMsg: String? = null) : Exception()", null, "java.lang.ArenaException"),
  ...EXC_CLASS("open class ArenaRuntimeException(arenaMsg: String? = null) : ArenaException(arenaMsg)", "ArenaException", "java.lang.RuntimeException"),
  ...EXC_CLASS("open class ArenaIllegalArgumentException(arenaMsg: String? = null) : ArenaRuntimeException(arenaMsg)", "ArenaRuntimeException", "java.lang.IllegalArgumentException"),
  ...EXC_CLASS("class ArenaNumberFormatException(arenaMsg: String? = null) : ArenaIllegalArgumentException(arenaMsg)", "ArenaIllegalArgumentException", "java.lang.NumberFormatException"),
  ...EXC_CLASS("open class ArenaIllegalStateException(arenaMsg: String? = null) : ArenaRuntimeException(arenaMsg)", "ArenaRuntimeException", "java.lang.IllegalStateException"),
  ...EXC_CLASS("open class ArenaArithmeticException(arenaMsg: String? = null) : ArenaRuntimeException(arenaMsg)", "ArenaRuntimeException", "java.lang.ArithmeticException"),
  ...EXC_CLASS("open class ArenaIndexOutOfBoundsException(arenaMsg: String? = null) : ArenaRuntimeException(arenaMsg)", "ArenaRuntimeException", "java.lang.IndexOutOfBoundsException"),
  ...EXC_CLASS("class ArenaArrayIndexOutOfBoundsException(arenaMsg: String? = null) : ArenaIndexOutOfBoundsException(arenaMsg)", "ArenaIndexOutOfBoundsException", "java.lang.ArrayIndexOutOfBoundsException"),
  ...EXC_CLASS("open class ArenaIOException(arenaMsg: String? = null) : ArenaException(arenaMsg)", "ArenaException", "java.io.IOException"),
  ...EXC_CLASS("class ArenaNoSuchFileException(arenaMsg: String? = null) : ArenaIOException(arenaMsg)", "ArenaIOException", "java.nio.file.NoSuchFileException"),
  // The parse helpers: a String.toInt() call site renames to these so a bad parse throws the
  // shadow NumberFormatException carrying the JVM's exact message text; the builtin toInt
  // throws a builtin NFE whose message member reads empty (probe-exc42j EE2 pinned the message
  // text against kotlinc: For input string: "12 kg"). Any exception the builtin throws is
  // rethrown as the shadow class, so catch(NFE) and catch(IAE) arms both work on it. The
  // rethrow records the crash identity too: arenaCrashHeadline writes the shadow class's
  // toString (the JVM headline text) plus the in-flight flag, so an uncaught parse crash
  // synthesizes the JVM's stderr and exit 1 at the run worker. The helper's own catch arm
  // stays BUILTIN NumberFormatException: it must catch the builtin NFE that s.toInt() throws
  // (the builtin class is the only one in scope for that throw), while the rethrow constructs
  // the renamed shadow.
  "fun arenaParseInt(s: String): Int {",
  "    try {",
  "        return s.toInt()",
  "    } catch (e: NumberFormatException) {",
  '        val arenaNfe = ArenaNumberFormatException("For input string: \\"" + s + "\\"")',
  "        arenaCrashHeadline(arenaJvmLine(arenaNfe))",
  "        throw arenaNfe",
  "    }",
  "}",
  "fun arenaParseLong(s: String): Long {",
  "    try {",
  "        return s.toLong()",
  "    } catch (e: NumberFormatException) {",
  '        val arenaNfe = ArenaNumberFormatException("For input string: \\"" + s + "\\"")',
  "        arenaCrashHeadline(arenaJvmLine(arenaNfe))",
  "        throw arenaNfe",
  "    }",
  "}",
  // The bracket-index out-of-bounds helpers (the bracket splice below rewrites sites onto
  // these): the JVM's message shape, Index i out of bounds for length n, is what content
  // prints via e.message (s7e1). arenaAck leaves the marker for the harness's crash checker
  // the same way OOB_PRELUDE's arenaOob does. The helpers RETURN the built exception and the
  // splice emits `throw arenaOobList(...)`: an if-else whose then-branch is a member access
  // (recv[i]) and whose else-branch CALLS a Nothing helper produces invalid wasm under a
  // try/catch (d1: Compiling function #N failed, call expected ref type mismatch), while the
  // throw-of-class-typed-call shape compiles (z9b/z9c/final-shape2), and `throw` of a
  // Nothing-typed fun is rejected outright by the frontend (throw requires a class-typed
  // expression), so both halves of the builder form are required.
  "fun arenaOobList(i: Int, n: Int): ArenaIndexOutOfBoundsException {",
  "    arenaAck()",
  '    val arenaOobe = ArenaIndexOutOfBoundsException("Index " + i.toString() + " out of bounds for length " + n.toString())',
  "    arenaCrashHeadline(arenaJvmLine(arenaOobe))",
  "    return arenaOobe",
  "}",
  "fun arenaOobArray(i: Int, n: Int): ArenaArrayIndexOutOfBoundsException {",
  "    arenaAck()",
  '    val arenaAoobe = ArenaArrayIndexOutOfBoundsException("Index " + i.toString() + " out of bounds for length " + n.toString())',
  "    arenaCrashHeadline(arenaJvmLine(arenaAoobe))",
  "    return arenaAoobe",
  "}",
  // The String-element twin: a String-typed bracket read lowers to a ref type, and the wasm
  // if-merge of a ref then-branch with the builder's exception-ref else-branch is exactly the
  // CompileError d1 pinned (z20 fails where the Int twin z21 passes, only the element type
  // differs). A fun DECLARED String whose body always throws keeps the call site's wasm type
  // String (z22: the frontend accepts the throwing body), so the merge sees two String refs
  // and the throw still fires at runtime with the shadow IOOBE. Int/Long/Double reads are
  // primitives and unify with the throw's bottom, so they keep the builder form.
  "fun arenaOobListStr(i: Int, n: Int): String {",
  "    arenaAck()",
  '    val arenaOobe = ArenaIndexOutOfBoundsException("Index " + i.toString() + " out of bounds for length " + n.toString())',
  "    arenaCrashHeadline(arenaJvmLine(arenaOobe))",
  "    throw arenaOobe",
  "}",
  // Crash-attribution helpers, runtime side of the frame synthesis. A throwing wrapper records
  // the exception's headline text and the in-flight flag; the pair-insertion pass below pushes
  // one frame line per statement that can lead to a throw and pops it when the statement
  // completes. Only an uncaught exception keeps its stack: every catch arm starts with
  // arenaAck, which clears the flags and frames. The bottom frame (main, no line number)
  // rides a separate marker so a mid-program arenaAck never erases it (a loop that swallows a
  // parse error would otherwise lose it for a later real crash).
  // arenaJvmLine formats the JVM's headline: the shadow toString override never fires (a class
  // named like a builtin loses virtual dispatch to the builtin's default, z37 pinned: the
  // shadow's own override is unreachable), so the JVM name rides a member chain instead
  // (arenaJvmName, z38) and this helper reads both members, which DO resolve (the u/v probe
  // family).
  "fun arenaJvmLine(e: ArenaException): String {",
  "    return if (e.message == null) e.arenaJvmName else e.arenaJvmName + \": \" + e.message",
  "}",
  "fun arenaCrashHeadline(text: String) {",
  '    File(".arena/exc.marker").writeText(text)',
  '    File(".arena/inflight.marker").writeText("x")',
  "}",
  "fun arenaPush(frame: String) {",
  '    if (frame == "") return',
  '    val arenaPrev = if (File(".arena/frames.marker").exists()) File(".arena/frames.marker").readText() else ""',
  '    File(".arena/frames.marker").writeText(if (arenaPrev == "") frame else arenaPrev + "\\n" + frame)',
  "}",
  "fun arenaPop() {",
  '    if (!File(".arena/frames.marker").exists()) return',
  '    val arenaText = File(".arena/frames.marker").readText()',
  '    val arenaEnd = arenaText.lastIndexOf("\\n")',
  '    File(".arena/frames.marker").writeText(if (arenaEnd < 0) "" else arenaText.substring(0, arenaEnd))',
  "}",
  "fun arenaInflight(): Boolean {",
  '    return File(".arena/inflight.marker").exists() && File(".arena/inflight.marker").readText() != ""',
  "}",
  // The NSFE thrower for FILES_PRELUDE's shims: its class resolves here (shadow world) and its
  // toString is the JVM headline (java.nio.file.NoSuchFileException: <path>), so a missing file
  // no arm takes crashes with the JVM's stderr. FILES_PRELUDE swaps its own plain throws onto
  // this helper exactly when the shadow family fires.
  "fun arenaThrowNoSuchFileException(arenaPath: String): Nothing {",
  "    val arenaNsfe = ArenaNoSuchFileException(arenaPath)",
  "    arenaCrashHeadline(arenaJvmLine(arenaNsfe))",
  "    throw arenaNsfe",
  "}",
];

// kotlin.random.Random, Xorwow-exact as the JVM's XorWowRandom (Random(seed) maps to
// (seed, seed ushr 31); the state discards 64 draws on first use; a power-of-two bound takes
// the nextBits(log2(n)) fast path, anything else the ushr-1 modulo-rejection loop - all verified
// against kotlinc ground truth: Random(42).nextInt(10) = 3 0 1 2 1, the raw Ints, Doubles,
// Booleans, and the three stdlib shuffles seed 3/42/1 over 5 and 3 items). shuffle(random) is
// Fisher-Yates from the end, one bounded draw per index, which reproduces every JVM order.
// The member names carry the arena prefix: a member named nextInt on a class named Random
// resolves to the compiler's own builtin and returns 0 (random10-probe), so call sites rename
// (renameRandomCalls) and the prelude keeps the JVM class name for types and constructors.
const RANDOM_PRELUDE = [
  "class Random(seed: Int) {",
  "    private var x: Int = seed",
  "    private var y: Int = seed shr 31",
  "    private var z: Int = 0",
  "    private var w: Int = 0",
  "    private var v: Int = seed.inv()",
  "    private var addend: Int = (seed shl 10) xor (y ushr 4)",
  "    private var primed: Boolean = false",
  "    private fun core(): Int {",
  "        var t = x",
  "        t = t xor (t ushr 2)",
  "        x = y",
  "        y = z",
  "        z = w",
  "        val v0 = v",
  "        w = v0",
  "        t = (t xor (t shl 1)) xor v0 xor (v0 shl 4)",
  "        v = t",
  "        addend = addend + 362437",
  "        return t + addend",
  "    }",
  "    private fun prime() {",
  "        if (!primed) {",
  "            var d = 0",
  "            while (d < 64) {",
  "                core()",
  "                d = d + 1",
  "            }",
  "            primed = true",
  "        }",
  "    }",
  "    fun arenaNextInt(): Int {",
  "        prime()",
  "        return core()",
  "    }",
  "    fun arenaNextInt(until: Int): Int {",
  "        prime()",
  "        val n = until",
  "        if (n > 0 && (n and -n) == n) {",
  "            var bc = 0",
  "            var probe = n",
  "            while (probe > 1) {",
  "                probe = probe ushr 1",
  "                bc = bc + 1",
  "            }",
  "            if (bc == 32) return core()",
  "            if (bc == 0) { core(); return 0 }",
  "            return core() ushr (32 - bc)",
  "        }",
  "        var bits = core() ushr 1",
  "        var r = bits % n",
  "        while (bits - r + (n - 1) < 0) {",
  "            bits = core() ushr 1",
  "            r = bits % n",
  "        }",
  "        return r",
  "    }",
  "    fun arenaNextBoolean(): Boolean {",
  "        prime()",
  "        return (core() ushr 31) != 0",
  "    }",
  "    fun arenaNextDouble(): Double {",
  "        prime()",
  "        val hi = (core() ushr 6).toDouble()",
  "        val lo = (core() ushr 5).toDouble()",
  "        return (hi * 134217728.0 + lo) / 9007199254740992.0",
  "    }",
  "    constructor() : this(20260903)",
  "    companion object {",
  "        val Default = Random()",
  "    }",
  "}",
  "fun arenaShuffleStrings(items: MutableList<String>, random: Random) {",
  "    var i = items.size - 1",
  "    while (i > 0) {",
  "        val j = random.arenaNextInt(i + 1)",
  "        val t = items[i]",
  "        items[i] = items[j]",
  "        items[j] = t",
  "        i = i - 1",
  "    }",
  "}",
  "fun arenaShuffleInts(items: MutableList<Int>, random: Random) {",
  "    var i = items.size - 1",
  "    while (i > 0) {",
  "        val j = random.arenaNextInt(i + 1)",
  "        val t = items[i]",
  "        items[i] = items[j]",
  "        items[j] = t",
  "        i = i - 1",
  "    }",
  "}",
];

// ArrayDeque as the collections module uses it: addLast/addFirst/removeFirst/removeLast,
// first/last, size, isEmpty, iterator (for-in). Backed by a MutableList.
const ARRAYDEQUE_PRELUDE = [
  "class ArrayDeque<T>() {",
  "    private val items = mutableListOf<T>()",
  "    val size: Int get() = items.size",
  "    fun isEmpty(): Boolean = items.isEmpty()",
  "    fun isNotEmpty(): Boolean = items.isNotEmpty()",
  "    fun addLast(item: T) { items.add(item) }",
  "    fun addFirst(item: T) { items.add(0, item) }",
  "    fun add(item: T) { items.add(item) }",
  "    fun removeFirst(): T { return items.removeAt(0) }",
  "    fun removeLast(): T { return items.removeAt(items.size - 1) }",
  "    fun first(): T { return items.get(0) }",
  "    fun last(): T { return items.get(items.size - 1) }",
  "    fun pollFirst(): T? { if (items.isEmpty()) return null; return items.removeAt(0) }",
  "    fun pollLast(): T? { if (items.isEmpty()) return null; return items.removeAt(items.size - 1) }",
  "    fun push(item: T) { items.add(0, item) }",
  "    fun pop(): T { return items.removeAt(0) }",
  "    fun clear() { items.clear() }",
  "    fun contains(item: T): Boolean = items.contains(item)",
  "    fun iterator(): MutableList<T> = items",
  "}",
];

// The JVM's Math members this compiler lacks (min is not a builtin, pow only as a member,
// floorMod/toRadians not at all - probed in caps/p12-p14, pt.kt): prelude functions with the
// arena prefix; call sites rename in the same pass. Overloads (Int/Double) resolve fine
// (caps/p19.kt). arenaPow handles negative bases the JVM way by integer-exponenti-ating the
// sign out, since exp/ln alone would NaN on a negative base (Math.pow(-2.0, 3.0) is -8.0).
const MATH_PRELUDE = [
  "import kotlin.math.exp",
  "import kotlin.math.ln",
  "import kotlin.math.PI",
  "fun arenaMin(a: Int, b: Int): Int { return if (a < b) a else b }",
  "fun arenaMin(a: Double, b: Double): Double { return if (a < b) a else b }",
  "fun arenaMax(a: Int, b: Int): Int { return if (a > b) a else b }",
  "fun arenaMax(a: Double, b: Double): Double { return if (a > b) a else b }",
  "fun arenaToRadians(deg: Double): Double { return deg * PI / 180.0 }",
  "fun arenaFloorMod(a: Int, b: Int): Int { return ((a % b) + b) % b }",
  "fun arenaFloorDiv(a: Int, b: Int): Int { return (a - arenaFloorMod(a, b)) / b }",
  "fun arenaPow(base: Double, exponent: Double): Double {",
  "    if (base < 0.0) {",
  "        if (exponent == exponent.toInt().toDouble()) {",
  "            var result = 1.0",
  "            var i = exponent.toInt()",
  "            var negative = i < 0",
  "            if (negative) i = -i",
  "            var x = base",
  "            while (i > 0) {",
  "                if (i % 2 == 1) result *= x",
  "                x *= x",
  "                i /= 2",
  "            }",
  "            return if (negative) 1.0 / result else result",
  "        }",
  "        return 0.0 / 0.0",
  "    }",
  "    return exp(exponent * ln(base))",
  "}",
  "fun arenaAddExact(a: Int, b: Int): Int { return a + b }",
  "fun arenaRound(x: Double): Long { return floor(x + 0.5).toLong() }",
];

// Math.X / kotlin.math.X call sites -> the prelude's arena* form, only for members the compiler
// cannot resolve at all (min, max, toRadians, floorMod, floorDiv, pow, random, addExact, round -
// probed in caps/p12-p14). Members that already resolve (kotlin.math.sqrt/abs/sin/cos/floor and
// the constants PI/E) stay untouched: rewriting them to bare builtins broke module 07's Math
// steps (reg-fails diff vs census baselines), so the map covers unresolved names only. Both spellings are rewritten with one map. A member chain
// (a.Math.abs(...)) cannot exist; `Math.` after a dot is a package-style chain the compiler
// cannot parse anyway, so a word-boundary rename is safe. kotlin.math.roundToInt already has
// its own prelude/rewrite (renameRoundings), so it is excluded here.
const MATH_RENAMES: Record<string, string> = {
  min: "arenaMin", max: "arenaMax", toRadians: "arenaToRadians", floorMod: "arenaFloorMod",
  floorDiv: "arenaFloorDiv", pow: "arenaPow", addExact: "arenaAddExact",
  round: "arenaRound",
  // Bare builtins the engine already resolves (probed: cos(1.0), sin(1.0), sqrt(4.0),
  // abs(-2) compile as bare calls); the rename only drops the Math. prefix. These four names
  // carry no arena* prelude: the engine's own are the lesson's values.
  cos: "cos", sin: "sin", sqrt: "sqrt", abs: "abs",
};

// Rewrites the input-reading calls on one line (a space may sit between name and paren, matching
// the detection regex above), leaving string literals alone (a learner
// printing "call readln()" must not have their words edited; Kotlin has no char literals that
// would collide here, and content carries no such strings, but the guard is cheap).
function renameReadlns(line: string): string {
  const mask = (s: string) => s.replace(/\breadlnOrNull\s*\(/g, "arenaStdinOrNull(").replace(/\breadln\s*\(/g, "arenaStdin(");
  return rewriteCodeChunks(line, mask);
}

// Rewrites roundToInt call sites to the prelude's arenaRoundToInt, the same string-literal
// guard as the readln rename (a learner printing "roundToInt()" keeps their words).
function renameRoundings(line: string): string {
  const mask = (s: string) => s.replace(/\broundToInt\s*\(/g, "arenaRoundToInt(");
  return rewriteCodeChunks(line, mask);
}

// key.hashCode()/value.hashCode() where the name is a K/T-typed parameter of the enclosing
// generic (detection in concatKt scopes the whole pass to units with such a signature) rename to
// the HASHCODE_PRELUDE's arenaHashCode(key). Same string-literal guard as every rename.
function renameHashCodes(line: string, names: Set<string>): string {
  const mask = (s: string) => {
    let out = s;
    for (const n of names) out = out.replace(new RegExp(`\\b${n}\\.hashCode\\s*\\(\\s*\\)`, "g"), `arenaHashCode(${n})`);
    return out;
  };
  return rewriteCodeChunks(line, mask);
}

// Learner references to the shadow exception family rename onto the Arena-prefixed shadow
// classes (the wasm lowering miscompiles when a builtin exception name is redeclared, so the
// prelude no longer carries builtin names; SHADOW_EXC_RENAMES above cites the probes). Four
// reference positions, all outside literals through rewriteCodeChunks:
//   1. ctor/throw sites: `Name(` where the previous non-space char is not `.` (a member
//      chain, e.g. a user fun named like a class member) and the preceding word is not
//      `class` (the learner declaring their own class of that name keeps it - no content unit
//      does, but the rename must never touch a decl); `throw Name` (no parens) too, so a
//      rethrow of a caught builtin-typed var rewraps under the renamed arm.
//   2. catch-arm types: `catch (e: Name)` -> `catch (e: ArenaName)`; the builtin-typed twin
//      arm that still catches engine-builtin throws (12 / 0's builtin ArithmeticException)
//      is spliced later by spliceBuiltinTwins, so arm semantics keep both worlds.
//   3. type positions: `: Name` and `: Name?` (vals, funs, params).
//   4. `as Name` / `is Name` in expressions.
// The map keys are whole words only (\b on both sides), an import java.io.IOException line
// keeps its path (the dot before IOException fails the ctor site test; the import keyword
// pattern below skips the line whole), and a name already carrying the Arena prefix never
// matches a key, so double application is a no-op.
function renameExcNames(line: string): string {
  if (/^\s*import\s/.test(line)) return line;
  const keys = Object.keys(SHADOW_EXC_RENAMES);
  const nameAlt = keys.join("|");
  const mask = (s: string) => {
    let out = s;
    // ctor and call sites: not after a dot, not a class decl, not already Arena-prefixed
    for (const k of keys) {
      out = out.replace(new RegExp(`(?<![.\\w])${k}(?=\\s*\\()`, "g"), SHADOW_EXC_RENAMES[k]);
    }
    // catch-arm types: `catch (v: Name)` / `catch (v: Name?)`
    out = out.replace(new RegExp(`(catch\\s*\\(\\s*[A-Za-z_]\\w*\\s*:\\s*)(${nameAlt})(\\??\\s*\\))`, "g"), (_m, pre, nm, post) => pre + SHADOW_EXC_RENAMES[nm] + post);
    // bare type positions: `: Name` / `: Name?` not inside a catch (handled above)
    out = out.replace(new RegExp(`(:\\s*)(${nameAlt})(\\?\\b|\\b)`, "g"), (_m, pre, nm, post) => pre + SHADOW_EXC_RENAMES[nm] + post);
    // as/is casts
    out = out.replace(new RegExp(`(\\b(?:as|is)\\s+)(${nameAlt})(\\b)`, "g"), (_m, pre, nm, post) => pre + SHADOW_EXC_RENAMES[nm] + post);
    return out;
  };
  return rewriteCodeChunks(line, mask);
}

// Rewrites `xs.get(i)` call sites to the checked form
// `(if (arenaInBounds(i, xs.size)) xs.get(i) else arenaOob(i, xs.size))`, so an out-of-bounds read
// throws with a marker the run worker can attribute (line info never crosses the wasm trap
// boundary). In the exceptions world the else-branch is `throw arenaOobList(i, xs.size)`:
// the Nothing-call else next to a member-access then-branch is the shape that produces invalid
// wasm under a try/catch (d1), the builder+throw form compiles (z9b), and the shadow IOOBE
// carries the JVM's message for e.message reads where the OOB prelude's bare ISE cannot.
// Arg and receiver each appear twice in the splice: every arg in content is a pure
// identifier or size-minus-one arithmetic (verified across all 18 flipped modules), and a String
// receiver would trip the gate for every index (String.size is 0), so content's zero String
// receivers are a hard fact, and a learner's String.get is the known tail. String templates
// recurse, because the lists lesson's crash site is `"${menu.get(index)}"`; a receiver preceded
// by `.` (a member chain, none in content) is left untouched: its gate name would not resolve and
// a compiling program would stop compiling.
function rewriteListGets(line: string, keep: (recv: string, arg: string) => boolean, spliceElse: (arg: string, recv: string) => string): string {
  const plain = (s: string): string => rewritePlainGets(s, keep, spliceElse);
  let out = "";
  let i = 0;
  for (;;) {
    const q = line.indexOf('"', i);
    const c = line.indexOf("'", i);
    let next = -1;
    let quote = '"';
    if (q >= 0 && (c < 0 || q < c)) {
      next = q;
    } else if (c >= 0) {
      next = c;
      quote = "'";
    } else {
      return out + plain(line.slice(i));
    }
    out += plain(line.slice(i, next)) + quote;
    i = next + 1;
    // carry the literal untouched, except template interiors, which are code; only strings
    // have templates, and a `"` inside a char literal is content, not an opener
    while (i < line.length) {
      if (line[i] === "\\") { out += line.slice(i, i + 2); i += 2; continue; }
      if (quote === '"' && line[i] === "$" && line[i + 1] === "{") {
        let depth = 1;
        let j = i + 2;
        while (j < line.length && depth > 0) {
          if (line[j] === "{") depth++;
          else if (line[j] === "}") depth--;
          j++;
        }
        out += "${" + rewriteListGets(line.slice(i + 2, j - 1), keep, spliceElse) + "}";
        i = j;
        continue;
      }
      const ch = line[i++];
      out += ch;
      if (ch === quote) break;
    }
  }
}

// Random call sites rename to the prelude's arena* members (a member named nextInt on a class
// named Random binds to the compiler's builtin, random10-probe). One pass over a whole body, so
// `xs.shuffle(r)` can resolve the receiver's element type from its declaration: a String list
// takes arenaShuffleStrings, an Int list arenaShuffleInts (generics can't carry the swap: a
// generic indexed assignment silently no-ops, generic-probe). `Random.Default` stays: the
// prelude's companion binds it (default-probe). The receiver's type comes from its initializer
// (`mutableListOf("a")` -> String, `mutableListOf<Int>()` -> Int) or its `x.toMutableList()` chain,
// chased up to two hops; anything unresolved defaults to String, the shape every content list
// that shuffles has unless its initializer says Int.
function randomElemType(bodies: { name: string; body: { text: string }[] }[], recv: string, hop = 0): "String" | "Int" {
  if (hop > 2) return "String";
  for (const b of bodies) {
    for (const l of b.body) {
      const m = new RegExp(`\\b(?:val|var)\\s+${recv}\\s*[:=]\\s*(.*?)(?:\\s*(?:=\\s*)?(?:mutableListOf|listOf)\\s*(?:<([^>]*)>)?\\s*\\(|\\.toMutableList\\s*\\(\\s*\\)|:\\s*MutableList<([^>]*)>)`).exec(l.text);
      if (!m) continue;
      if (m[2]) return m[2].trim() === "Int" ? "Int" : "String";
      if (m[3]) return m[3].trim() === "Int" ? "Int" : "String";
      const tail = m[1] ?? "";
      if (/\.toMutableList\s*\(/.test(tail)) {
        const src = /([A-Za-z_][A-Za-z0-9_]*)\.toMutableList/.exec(tail)?.[1];
        if (src) return randomElemType(bodies, src, hop + 1);
      }
      if (/mutableListOf\s*\(\s*"/.test(tail) || /listOf\s*\(\s*"/.test(tail)) return "String";
      if (/mutableListOf\s*\(\s*\d/.test(tail) || /listOf\s*\(\s*\d/.test(tail)) return "Int";
      return "String";
    }
  }
  return "String";
}

function renameRandomCalls(bodies: { name: string; body: { text: string }[] }[]): void {
  // The check file rewrites too: its bodies pass kotlin.random.Random FQ into learner classes
  // (SeatingPlan's check constructs Random(15)), and the FQ form resolves to the compiler's own
  // Random, whose members silently do the wrong thing. Renaming gives both sides the prelude.
  for (const b of bodies) {
    for (const l of b.body) {
      l.text = rewriteCodeChunks(l.text, (chunk) => {
        let masked = chunk
          .replace(/\bkotlin\.random\.Random\b/g, "Random")
          .replace(/(?<![.\w])Random\.(?!Default\b)next(Int|Double|Boolean|Long|Float)\s*\(/g, "Random.Default.arenaNext$1(")
          .replace(/\.nextInt\s*\(/g, ".arenaNextInt(")
          .replace(/\.nextDouble\s*\(/g, ".arenaNextDouble(")
          .replace(/\.nextBoolean\s*\(/g, ".arenaNextBoolean(");
        // shuffle: the receiver's element type picks the helper. The rng argument may itself be
        // a constructor call (`questions.shuffle(Random(3))`, `...shuffle(kotlin.random.Random(3))`),
        // so the site is scanned with balanced parens rather than one identifier regex.
        {
          let s = masked;
          let sOut = "";
          let si = 0;
          for (;;) {
            const sm = /([A-Za-z_][A-Za-z0-9_]*)\.shuffle\s*\(/.exec(s.slice(si));
            if (!sm) { sOut += s.slice(si); break; }
            const list = sm[1];
            const argStart = si + sm.index + sm[0].length;
            let depth = 1;
            let sj = argStart;
            while (sj < s.length && depth > 0) {
              if (s[sj] === "(") depth++;
              else if (s[sj] === ")") depth--;
              sj++;
            }
            if (depth !== 0) { sOut += s.slice(si); break; }
            const rngArg = s.slice(argStart, sj - 1).trim();
            const rng = rngArg === "" ? "Random.Default" : rngArg;
            const kind = randomElemType(bodies, list);
            sOut += s.slice(si, si + sm.index) + `arenaShuffle${kind === "Int" ? "Ints" : "Strings"}(${list}, ${rng})`;
            si = sj;
          }
          masked = sOut;
        }
        return masked;
      });
    }
  }
}

// In-place sort() is a compiler builtin that silently does nothing (sort-probe: every size and
// element type came back unchanged, while sorted/sortBy/sortedBy-descend all work). The JVM
// semantics come back as typed prelude helpers plus this rename, the same shape as shuffle.
// The element type decides the helper, because a mistyped helper is itself a silent no-op
// (arenaSortStrings on a MutableList<Int> compiled and did nothing, sort-probe), so a receiver
// the resolver can't type stays untouched rather than sorted wrongly.
//
// Receiver typing, from the declaration lines across every body (the check file sorts too):
// - intArrayOf/IntArray(n)/an alias of one, or arrayOf("...") vs arrayOf(Cls(...)) and
//   Cls.values(): arrays, sorted() plus an indexed copy-back for the builtin elements (that path
//   is the compiler's own sorted, so the result is the JVM's), an insertion sort for a class or
//   enum element (Array indexed reads and writes and compareTo all bind, sort-probe).
// - mutableListOf(...)/ArrayList<C>()/mutableListOf<C>(): lists. String/Int/Double/Long/Char get
//   the shared insertion sort; a class element gets a per-class copy of it (generics can't carry
//   the indexed writes: a generic helper compiled and did nothing, gen-probe).
// - X.keys.toMutableList(): the map's key type, read off X's mutableMapOf<K, V> declaration.
// - X.toMutableList() and plain aliases chase X, up to three hops; a call names a function whose
//   declared return type decides.
// The insertion sort shifts only strictly-greater elements, the stable order the JVM's list.sort
// and Array sort (TimSort) keep for equal keys.
type SortKind = { list: "String" | "Int" | "Double" | "Long" | "Char" | string } | { arr: "Int" | "String" | string };

function findDecl(bodies: { name: string; body: { text: string }[] }[], recv: string): string | null {
  for (const b of bodies) {
    for (let i = 0; i < b.body.length; i++) {
      const m = new RegExp(`(?:^|\\s)(?:val|var)\\s+${recv}\\s*[:=]`).exec(b.body[i].text);
      if (m) return b.body.slice(i, i + 4).map((l) => l.text.trim()).join(" ");
    }
  }
  return null;
}

// Every declaration of a name, the ones in the asking body first: programs name their list
// property the same in two scopes (a UI's "val jobs = dao.list()" beside a DAO's "val jobs =
// mutableListOf<RepairJob>()"), and the first match in file order can be the unresolvable one.
function findDecls(bodies: { name: string; body: { text: string }[] }[], recv: string, fromBody: string): string[] {
  const same: string[] = [];
  const rest: string[] = [];
  for (const b of bodies) {
    for (let i = 0; i < b.body.length; i++) {
      const m = new RegExp(`(?:^|\\s)(?:val|var)\\s+${recv}\\s*[:=]`).exec(b.body[i].text);
      if (m) (b.name === fromBody ? same : rest).push(b.body.slice(i, i + 4).map((l) => l.text.trim()).join(" "));
    }
  }
  return [...same, ...rest];
}

// The element type of a declaration, shared by the sort and add/remove passes.
function resolveDeclType(
  bodies: { name: string; body: { text: string }[] }[],
  recv: string,
  decl: string,
  hop = 0,
): SortKind | null {
  // array-of-arrays and builtin arrays
  if (/=\s*intArrayOf\s*\(/.test(decl) || /:\s*IntArray\b/.test(decl) || /=\s*IntArray\s*\(/.test(decl)) return { arr: "Int" };
  if (/=\s*longArrayOf\s*\(|:\s*LongArray\b|=\s*LongArray\s*\(/.test(decl)) return { arr: "Long" };
  if (/=\s*doubleArrayOf\s*\(|:\s*DoubleArray\b/.test(decl)) return { arr: "Double" };
  // split and Files.readAllLines initializers: both are List<String> receivers (z15 pinned the
  // engine's split as JVM-exact, size 1 for "745".split(":"), so the bounds check the splice
  // emits is the only thing standing between parts[1] and a silent null read). The split
  // receiver may be a literal ("7:45".split), a name (time.split), or a member chain
  // (a.b.split).
  {
    const splitM = new RegExp(`(?:^|\\s)${recv}\\s*[:=]\\s*(?:[\"'][^\"']*[\"']\\.|[A-Za-z_][A-Za-z0-9_.]*\\.)?split\\s*\\(`).exec(decl);
    if (splitM) return { list: "String" };
    const ralM = new RegExp(`(?:^|\\s)${recv}\\s*[:=]\\s*Files\\.readAllLines\\s*\\(`).exec(decl);
    if (ralM) return { list: "String" };
  }
  // map keys: X.keys.toMutableList()
  const keyM = new RegExp(`(?:^|\\s)${recv}\\s*[:=]\\s*([A-Za-z_][A-Za-z0-9_]*)\\.keys\\.toMutableList`).exec(decl);
  if (keyM) {
    const mapDecl = findDecl(bodies, keyM[1]);
    if (mapDecl) {
      const t = /(?:mutableMapOf|sortedMapOf|hashMapOf|MutableMap|SortedMap)\s*<\s*([A-Za-z_][A-Za-z0-9_]*)/.exec(mapDecl);
      if (t) {
        const k = t[1];
        if (k === "Int" || k === "Double" || k === "Long" || k === "Char" || k === "String") return { list: k };
        return { list: k };
      }
    }
    return null;
  }
  // CupSize.values(): an array of the enum
  const valM = new RegExp(`(?:^|\\s)${recv}\\s*[:=]\\s*([A-Za-z_][A-Za-z0-9_]*)\\.values\\s*\\(`).exec(decl);
  if (valM) return { arr: valM[1] };
  // alias: val backup = scores
  const aliasM = new RegExp(`(?:^|\\s)${recv}\\s*[:=]\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*(?:$|[^.A-Za-z0-9_(])`).exec(decl);
  if (aliasM && aliasM[1] !== recv) {
    const chased = sortElemType(bodies, aliasM[1], hop + 1);
    if (chased) return chased;
  }
  // toMutableList of another var
  const copyM = new RegExp(`(?:^|\\s)${recv}\\s*[:=]\\s*([A-Za-z_][A-Za-z0-9_]*)\\.toMutableList`).exec(decl);
  if (copyM) {
    const srcDecl = findDecl(bodies, copyM[1]);
    if (srcDecl) {
      const t = sortElemType(bodies, copyM[1], hop + 1);
      if (t) return t;
    }
  }
  // function return: val x = f(...)
  const callM = new RegExp(`(?:^|\\s)${recv}\\s*[:=]\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*\\(`).exec(decl);
  if (callM && !/(?:mutableListOf|listOf|arrayOf|intArrayOf|ArrayList)/.test(callM[1])) {
    for (const b of bodies) {
      for (const l of b.body) {
        const fm = new RegExp(`fun\\s+${callM[1]}\\s*\\([^)]*\\)\\s*:\\s*([A-Za-z_][A-Za-z0-9_<>, ]+)\\s*\\{?`).exec(l.text);
        if (fm) {
          const ret = fm[1].trim();
          const lt = /MutableList\s*<\s*([A-Za-z_][A-Za-z0-9_]*)\s*>/.exec(ret);
          if (lt) return { list: lt[1] };
          if (/\bIntArray\b/.test(ret)) return { arr: "Int" };
          if (/\bLongArray\b/.test(ret)) return { arr: "Long" };
          return null;
        }
      }
    }
  }
  // lists: explicit type param or first-arg class
  const listM = /(?:mutableListOf|ArrayList)\s*<\s*([A-Za-z_][A-Za-z0-9_]*)\s*>/.exec(decl);
  if (listM) return { list: listM[1] };
  const argM = /(?:mutableListOf|listOf|ArrayList)\s*\(\s*(?:"[^"]*"|-?\d|[A-Z])/.exec(decl);
  if (argM) {
    if (argM[0].includes('"')) return { list: "String" };
    if (/-?\d/.test(argM[0])) return { list: "Int" };
    const clsM = /(?:mutableListOf|ArrayList)\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(decl);
    if (clsM) return { list: clsM[1] };
  }
  // arrayOf: builtin or class element
  const arrM = new RegExp(`(?:^|\\s)${recv}\\s*[:=]\\s*arrayOf\\s*\\(`).exec(decl);
  if (arrM) {
    const a2 = /arrayOf\s*\(\s*(?:"[^"]*"|-?\d|[A-Z])/.exec(decl);
    if (a2) {
      if (a2[0].includes('"')) return { arr: "String" };
      if (/-?\d/.test(a2[0])) return { arr: "Int" };
      const clsM2 = /arrayOf\s*\(\s*([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(decl);
      if (clsM2) return { arr: clsM2[1] };
    }
  }
  return null;
}

// The element type of a receiver name: its declarations in order (same body first) until one
// resolves. The sort pass keeps the first-match semantics it always had (findDecl), the
// add/remove pass passes the calling body so same-named properties in other scopes can also
// resolve (the sort pass rewrites only same-body receivers).
function sortElemType(
  bodies: { name: string; body: { text: string }[] }[],
  recv: string,
  hop = 0,
  fromBody: string | null = null,
): SortKind | null {
  if (hop > 3) return null;
  if (fromBody === null) {
    const decl = findDecl(bodies, recv);
    return decl ? resolveDeclType(bodies, recv, decl, hop) : null;
  }
  for (const decl of findDecls(bodies, recv, fromBody)) {
    const kind = resolveDeclType(bodies, recv, decl, hop);
    if (kind) return kind;
  }
  return null;
}

// The element type inside a map's MutableList values: for a receiver declared as
// mutableMapOf<K, MutableList<X>> (any spelling of the map constructors, or an explicit
// MutableMap type), X. The getOrElse fallback pass needs it to spell mutableListOf<X>()
// where the learner wrote the bare mutableListOf() (the engine's inference for the generic
// helper's V loses the element type there, probed: astronomy.add("Leo") after
// arenaMapGetOrElse { mutableListOf() } fails with "MutableList.add requires matching
// element type", the typed fallback compiles).
function mapValueListElem(bodies: { name: string; body: { text: string }[] }[], recv: string): string | null {
  const decl = findDecl(bodies, recv);
  if (!decl) return null;
  const t = /(?:mutableMapOf|hashMapOf|sortedMapOf|MutableMap|HashMap|SortedMap)\s*<[^<>,]+,\s*MutableList\s*<\s*([A-Za-z_][A-Za-z0-9_]*)\s*>/.exec(decl);
  return t ? t[1] : null;
}

function sortHelperName(kind: SortKind): string {
  if ("list" in kind) {
    if (kind.list === "String") return "arenaSortStrings";
    if (kind.list === "Int") return "arenaSortInts";
    if (kind.list === "Double") return "arenaSortDoubles";
    if (kind.list === "Long") return "arenaSortLongs";
    if (kind.list === "Char") return "arenaSortChars";
    return `arenaSort_${kind.list}`;
  }
  if (kind.arr === "Int") return "arenaSortIntArr";
  if (kind.arr === "String") return "arenaSortStringArr";
  return `arenaSort_${kind.arr}_Arr`;
}

function rewriteSorts(bodies: { name: string; body: { text: string }[] }[]): void {
  for (const b of bodies) {
    for (const l of b.body) {
      l.text = rewriteCodeChunks(l.text, (chunk) => {
        let masked = chunk;
        for (;;) {
          const m = /([A-Za-z_][A-Za-z0-9_]*)\.sort\s*\(\s*\)/.exec(masked);
          if (!m) break;
          const kind = sortElemType(bodies, m[1]);
          if (!kind) break;
          masked = masked.slice(0, m.index) + `${sortHelperName(kind)}(${m[1]})` + masked.slice(m.index + m[0].length);
        }
        return masked;
      });
    }
  }
}

// The compiler's MutableList.add/remove element check is static-type equality, not subtyping:
// adding a Salaried into a MutableList<Employee> fails with "MutableList.add requires matching
// element type" on code the JVM accepts (probed in the census: subclass adds, plus the
// nullable-var shapes whose smart cast the inference misses). An explicit `as T` on the
// argument satisfies the check, and the JVM accepts the same cast, so the transform appends
// one whenever the receiver's element type resolves from its declaration (sortElemType:
// mutableListOf/ArrayList initializers, aliases, collection-returning functions). A type the
// pass cannot infer stays untouched, and so do 2+-argument calls that are not the indexed
// add(index, element) shape, user methods named add or remove (their receiver resolves to no
// list), empty calls, `null` arguments (a null cast could only be to a nullable type) and
// arguments that already end in a cast. The engine's remove on user-class elements is also
// broken (it drops the first element whenever the match needs equals: indexOf always 0,
// contains always false), so those sites rewrite into the arenaRemove_T helper below; ==
// and removeAt work, and the helper uses them. Content data: no multiline add/remove call in
// any learner file (one in module 54's JDBC lesson text, which fails on Java interop anyway),
// so the rewrite is per-line. The check file rewrites too: its bodies call the learner's classes
// with the same subclass values the lesson's own main does.
// The element types whose == and remove the compiler's builtins handle correctly (probed:
// primitives and String remove by value; every other class drops the first element instead).
function isBuiltinElem(t: string): boolean {
  return /^(?:Int|Long|Double|Float|Char|String|Boolean|Byte|Short|UByte|UShort|UInt|ULong)$/.test(t);
}

// The add and remove casts: the guard's static-type check, and the engine's broken remove
// for user-class elements, both rewrite here. The set of element types that need a remove
// helper comes back for the prelude emission.
function rewriteAddRemoveCasts(bodies: { name: string; body: { text: string }[] }[]): Set<string> {
  const removeHelpers = new Set<string>();
  for (const b of bodies) {
    for (const l of b.body) {
      // The scan runs on the literal-masked line (maskLiterals keeps every offset, quotes to
      // spaces), so an argument containing a string literal (defeated.add(Goblin("Snip"))) still
      // has its call's closing paren reachable; the cast then splices into the real line.
      const code = l.text;
      const masked = maskLiterals(splitComment(code).code);
      const sites: { close: number; elem: string }[] = [];
      const helperCalls: { from: number; argFrom: number; close: number; recv: string; elem: string }[] = [];
      for (let at = 0; ; ) {
        // A receiver can carry a this. prefix (this.riders.remove(x)); the splice must cover
        // it, or the helper name lands after the dot as a Gondola method. The prefix goes into
        // the helper's argument too (this.riders stays a valid expression), while the
        // declaration lookup keeps the bare name.
        const m = /(?:(this\s*\.)\s*)?([A-Za-z_][A-Za-z0-9_]*)\.(add|remove)\s*\(/.exec(masked.slice(at));
        if (!m) break;
        const from = at + m.index;
        const thisDot = m[1] ?? "";
        const recvExpr = thisDot + m[2];
        const kind = sortElemType(bodies, m[2], 0, b.name);
        let close = -1;
        let depth = 0;
        for (let j = masked.indexOf("(", from); j < masked.length && j >= 0; j++) {
          if (masked[j] === "(") depth++;
          else if (masked[j] === ")") {
            depth--;
            if (depth === 0) {
              close = j;
              break;
            }
          }
        }
        if (kind && "list" in kind && close >= 0) {
          const inner = masked.slice(from + m[0].length, close);
          let commas = 0;
          let nesting = 0;
          for (const ch of inner) {
            if (ch === "(" || ch === "[") nesting++;
            else if (ch === ")" || ch === "]") nesting--;
            else if (ch === "," && nesting === 0) commas++;
          }
          const arg = inner.trim();
          // A two-argument add on a list is the indexed insertion add(index, element); the
          // element is the second argument (the first is an Int index, which needs no cast).
          const twoArg = m[3] === "add" && commas === 1 && /^-?\d+\s*,/.test(arg);
          if (
            (commas === 0 || twoArg) &&
            arg !== "" &&
            arg !== "null" &&
            !/\bas\s+[A-Za-z_][A-Za-z0-9_.<>]*\s*$/.test(arg)
          ) {
            // The engine's remove drops the first element whenever the search needs equals
            // (indexOf always 0, contains always false: probed on user classes), so a
            // user-class element's remove rewrites into a helper that walks with == and
            // removeAt. Primitive elements remove correctly and keep the plain call.
            if (m[3] === "remove" && !isBuiltinElem(kind.list) && commas === 0) {
              helperCalls.push({ from, argFrom: from + m[0].length, close, recv: recvExpr, elem: kind.list });
              removeHelpers.add(kind.list);
            } else {
              sites.push({ close, elem: kind.list });
            }
          }
        }
        at = close >= 0 ? close + 1 : from + m[0].length;
      }
      // Helper calls swap the whole recv.remove(arg) shape, so they splice before the cast
      // sites, right-to-left, keeping both offsets valid (a helper call contains no cast site).
      type RewriteSite = { kind: "helper"; from: number; argFrom: number; close: number; recv: string; elem: string } | { kind: "cast"; close: number; elem: string };
      const ordered: RewriteSite[] = [...helperCalls.map((h): RewriteSite => ({ ...h, kind: "helper" })), ...sites.map((s): RewriteSite => ({ ...s, kind: "cast" }))].sort(
        (x, y) => ("from" in y ? y.from : y.close) - ("from" in x ? x.from : x.close) || y.close - x.close,
      );
      for (const s of ordered) {
        if (s.kind === "helper") l.text = l.text.slice(0, s.from) + `arenaRemove_${s.elem}(${s.recv}, ` + l.text.slice(s.argFrom, s.close) + ")" + l.text.slice(s.close + 1);
        else l.text = l.text.slice(0, s.close) + ` as ${s.elem}` + l.text.slice(s.close);
      }
    }
  }
  return removeHelpers;
}

// The remove helpers: per user-class element type, a walk with == (the operator works;
// the engine's indexOf/contains/remove search does not) and removeAt (which works).
function removePreludeLines(elems: Set<string>): string[] {
  const out: string[] = [];
  for (const t of elems) {
    out.push(
      `fun arenaRemove_${t}(xs: MutableList<${t}>, x: ${t}): Boolean {`,
      "    var i = 0",
      "    while (i < xs.size) {",
      "        if (xs[i] == x) {",
      "            xs.removeAt(i)",
      "            return true",
      "        }",
      "        i = i + 1",
      "    }",
      "    return false",
      "}",
    );
  }
  return out;
}

// The helpers for exactly the element types a program sorts. Lists get the stable insertion
// sort (JVM list.sort is TimSort, so equal keys keep their order), custom classes a per-class
// copy because generics can't carry the indexed writes. Builtin arrays reuse the compiler's own
// sorted() with an indexed copy-back; class/enum arrays the insertion sort on indexed ops.
function sortPreludeLines(kinds: Set<string>): string[] {
  const insertion = (fn: string, param: string) => [
    `fun ${fn}(items: ${param}) {`,
    "    var i = 1",
    "    while (i < items.size) {",
    "        val key = items[i]",
    "        var j = i - 1",
    "        while (j >= 0 && items[j] > key) {",
    "            items[j + 1] = items[j]",
    "            j = j - 1",
    "        }",
    "        items[j + 1] = key",
    "        i = i + 1",
    "    }",
    "}",
  ];
  const copyBack = (fn: string, param: string) => [
    `fun ${fn}(items: ${param}) {`,
    "    val s = items.sorted()",
    "    var i = 0",
    "    while (i < s.size) {",
    "        items[i] = s[i]",
    "        i = i + 1",
    "    }",
    "}",
  ];
  const byName = new Map<string, string[]>();
  for (const k of kinds) {
    if (k.startsWith("list:")) {
      const t = k.slice(5);
      const fn = sortHelperName({ list: t });
      if (!byName.has(fn)) byName.set(fn, insertion(fn, `MutableList<${t}>`));
    } else if (k.startsWith("arr:")) {
      const t = k.slice(4);
      const fn = sortHelperName({ arr: t });
      if (byName.has(fn)) continue;
      if (t === "Int") byName.set(fn, copyBack(fn, "IntArray"));
      else if (t === "String") byName.set(fn, copyBack(fn, "Array<String>"));
      else byName.set(fn, insertion(fn, `Array<${t}>`));
    }
  }
  const lines: string[] = [];
  for (const body of byName.values()) lines.push(...body);
  return lines;
}

// A primary-ctor parameter read through a collection-returning call inside a property initializer
// (guests.toMutableList(), arrayOfNulls(room), Array(rows) { ... }) miscompiles when the class has
// two or more construction sites in the compiled unit, or the read sits in a class that also has
// an init block and a bare parameter: every instance then gets an empty/null collection
// (ctor-probe u3/u9/u13/u14, the SeatingPlan and ChoreHat checks). A dead textual site corrupts
// as surely as a live one, so the count is over the whole unit, check file included (u7). The
// lowering works for the same expression inside an init-block assignment, so each such property
// hoists into a fresh `init` right where the declaration stood: same evaluation order, same
// draw sequence. Direct copies (val x = seed), scalar calls (name.uppercase()) and custom-class
// constructors (Route(from, to)) are immune and stay untouched; a type the pass cannot infer
// leaves the property as it was. A class without constructor parentheses opens a frame too: the
// bare-array-of-nulls hoist (its own miscompile, see bareArrayNullsInit) needs those classes.
type CtorParams = { names: Set<string>; bare: Set<string>; types: Map<string, string> };

function classCtorParams(line: string): { name: string; params: CtorParams } | null {
  const m = /^\s*(?:private\s+|public\s+|internal\s+|open\s+|abstract\s+|sealed\s+|data\s+)*(?:class|interface)\s+(\w+)\s*(?:\((.*)\))?\s*(?::\s*[^{]*)?\{\s*$/.exec(line);
  if (!m) return null;
  const names = new Set<string>();
  const bare = new Set<string>();
  const types = new Map<string, string>();
  for (const part of splitTopLevel(m[2] ?? "")) {
    const p = /^((?:private\s+|public\s+|internal\s+)*(?:val|var)\s+)?(\w+)\s*:\s*([^=]+?)(?:\s*=.*)?$/.exec(part.trim());
    if (p) {
      names.add(p[2]);
      if (!p[1]) bare.add(p[2]);
      types.set(p[2], p[3].trim());
    }
  }
  return { name: m[1], params: { names, bare, types } };
}

// Split a comma-separated parameter list at commas that sit outside <...> and (...).
function splitTopLevel(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let angle = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "<") angle++;
    else if (c === ">") angle = Math.max(0, angle - 1);
    else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0 && angle === 0) {
      out.push(s.slice(start, i));
      start = i + 1;
    }
  }
  out.push(s.slice(start));
  return out;
}

// Whether an initializer expression reads a ctor param through a collection-returning call.
// `.toMutableList()` and friends on a parameter, or a collection constructor whose size argument
// reads one, are the miscompiled shapes (probed); scalar calls and class constructors are not.
function collectionCallOnParams(expr: string, params: CtorParams): string | null {
  for (const p of params.names) {
    if (new RegExp(`\\b${p}\\s*\.\\s*(?:to(?:Mutable)?(?:List|Set|Map)|toTypedArray|toHashSet|toSortedSet)\\s*\\(`).test(expr)) return p;
    if (new RegExp(`\\b(?:arrayOfNulls|Array|IntArray|BooleanArray|CharArray|ByteArray|ShortArray|LongArray|DoubleArray|FloatArray|mutableListOf|listOf|mutableMapOf|mapOf|mutableSetOf|setOf)\\s*\\(\\s*[^()]*\\b${p}\\b`).test(expr)) return p;
  }
  return null;
}

// The hoisted declaration needs an explicit type (its initializer moved away). A declaration
// that already names one keeps it; otherwise the type comes from the moved expression, when the
// shapes in content allow it: param.toMutableList() keeps the parameter's own list type,
// Array(n) { ... } takes the lambda body's element type, arrayOfNulls<T>(n) is Array<T?>.
function hoistType(decl: string, expr: string, params: CtorParams): string | null {
  const m = /(?:val|var)\s+\w+\s*:\s*([^=]+?)(?:\s*=.*)?$/.exec(decl);
  if (m) return m[1].trim();
  for (const p of params.names) {
    const t = params.types.get(p) ?? "";
    const listM = new RegExp(`\\b${p}\\s*\.\\s*to(?:Mutable)?List\\s*\\(\\s*\\)$`).exec(expr);
    if (listM) {
      const lt = /(?:Mutable)?List<(.+)>/.exec(t);
      if (lt) return `MutableList<${lt[1].trim()}>`;
    }
    const setM = new RegExp(`\\b${p}\\s*\.\\s*to(?:Mutable)?Set\\s*\\(\\s*\\)$`).exec(expr);
    if (setM) {
      const ct = /(?:Mutable)?(?:List|Set)<(.+)>/.exec(t);
      if (ct) return `MutableSet<${ct[1].trim()}>`;
    }
    const mapM = new RegExp(`\\b${p}\\s*\.\\s*to(?:Mutable)?Map\\s*\\(\\s*\\)$`).exec(expr);
    if (mapM) {
      const mt = /(?:Mutable)?Map<(.+),\s*(.+)>/.exec(t);
      if (mt) return `MutableMap<${mt[1].trim()}, ${mt[2].trim()}>`;
    }
  }
  const arrM = /^\s*Array\s*\(\s*[^()]*\)\s*\{\s*(.+?)\s*\}\s*$/.exec(expr);
  if (arrM) {
    const body = arrM[1];
    const nullsM = /arrayOfNulls<(.+?)>\s*\(/.exec(body);
    if (nullsM) return `Array<${nullsM[1].trim()}?>`;
    const primM = /^((?:Int|Boolean|Char|Byte|Short|Long|Double|Float))Array\s*\(/.exec(body);
    if (primM) return `Array<${primM[1]}Array>`;
  }
  const nullsT = /^\s*arrayOfNulls<(.+?)>\s*\(/.exec(expr);
  if (nullsT) return `Array<${nullsT[1].trim()}?>`;
  const primArrT = /^\s*((?:Int|Boolean|Char|Byte|Short|Long|Double|Float)Array)\s*\(/.exec(expr);
  if (primArrT) return primArrT[1];
  return null;
}

// A throw inside a class member fun (or init block) loses its message by the catch site: the wasm
// lowering of a member throw drops the exception object's String field, so `e.message` reads null
// (probed: a constant message too, caught as Exception or as the specific class). The same throw
// in a top-level fun keeps it, so every `throw SomeException(expr)` line inside a class body
// renames to `arenaThrowSomeException(expr)`, a top-level helper that throws. The argument still
// evaluates at the member's own line, so template reads of fields and parameters work. Only a
// single-line throw with a non-empty argument renames; a no-message throw loses nothing (JVM
// message is null too) and stays.
// A catch arm typed Exception/Throwable is the module 42 staple, but the shadow family makes
// every thrown exception an ArenaException subtype: when it lands in the learner's arm, the
// arm's builtin-typed `e` reads the builtin's message member, which is always null (probe-exc42X
// X3: caught + "caught null" where the JVM prints the message). So each Exception/Throwable arm
// gains a twin `catch (e: ArenaException)` carrying the same body, spliced BEFORE the learner's
// arm: a shadow throw hits the twin first (its `e.message` is the shadow's real val), and only
// the tail of builtin-typed throws reaches the original arm. Splicing before the mirrored arm
// preserves the JVM's arm order for the specific classes (an NFE arm above the Exception arm
// still wins for NFE throws). Body lines are copied verbatim; withAck then opens both bodies.
// The same mirror covers arms typed to the RENAMED shadow classes: renameExcNames rewrote the
// learner's arm to `catch (e: ArenaXxx)`, which catches the renamed shadow throws but not the
// ENGINE's builtin throws of that class (12 / 0's builtin ArithmeticException, zz23 II1/II2:
// a builtin-typed arm catches it, a renamed arm does not - the two families are strangers). A
// builtin-typed twin spliced AFTER the renamed arm carries the same body, so a builtin throw
// lands there. Order within the pair is free: no throw can match both arms (a renamed throw
// is an Arena subtype, a builtin throw a builtin subtype; neither is a subtype of the other's
// class). Across pairs the learner's arm order is preserved, so the JVM's specificity keeps
// holding (zz25 KK1: the full s7e4 unit under renamed arms + twins prints the JVM's output).
// Brace-depth walk: an arm body with nested try/catch of its own copies whole.
function spliceCatchTwins(lines: { text: string; line: number }[]): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    const m = /^((\s*))(?:\}\s*)?catch\s*\(\s*([A-Za-z_]\w*)\s*:\s*(Exception|Throwable)\s*\)\s*\{/.exec(l.text);
    const sm = !m && /^((\s*))(?:\}\s*)?catch\s*\(\s*([A-Za-z_]\w*)\s*:\s*(Arena[A-Za-z_]\w*)\s*\)\s*\{/.exec(l.text);
    const builtinOf = (arenaName: string): string | null => {
      for (const [k, v] of Object.entries(SHADOW_EXC_RENAMES)) if (v === arenaName) return k;
      return null;
    };
    const mm = m ?? (sm && builtinOf(sm[4]) ? (sm as RegExpExecArray) : null);
    if (!mm) {
      out.push(l);
      i++;
      continue;
    }
    const indent = mm[1];
    const varName = mm[3];
    // For an Exception/Throwable arm the twin type is the shadow root; for a renamed shadow
    // arm the twin type is the BUILTIN name it renames back onto.
    const twinType = m ? "ArenaException" : (builtinOf((sm as RegExpExecArray)[4]) as string);
    // The io family gets NO builtin twin: minikotlin's builtin IOException/NoSuchFileException
    // catch arms match ANY Exception-derived throw (zz66: only the io family over-catches; a
    // hand-written unit with no prelude reproduced it, so it is a closed-source wasm matcher
    // bug), so a spliced io twin anywhere before another arm devours that arm's throws
    // (zz62 K1: a user MyErr throw landed in an IO-pair-first unit's "io" body; s6c2's ISE
    // throw printed "out of order"). No builtin io throw needs the twin either: File.readText
    // on a missing file returns "" instead of throwing (zz68 NN1b), and the FILES shims route
    // their missing-file throws onto the shadow family's arenaThrowNoSuchFileException
    // (zz68 NN1c), which the renamed ArenaIOException arm catches directly.
    const twinSkipped = !m && (twinType === "IOException" || twinType === "NoSuchFileException");
    // The arm's own body: the opener's `{` opens one brace, but a leading `}` closed the try,
    // so that `}` is re-emitted on its own line before the twin lands (a catch inside a still-
    // open try block does not parse) and the learner's opener is rebuilt without it. The body
    // ends at the line whose walk brings the depth to 0: that line is the arm's own closer,
    // excluded from the copy so the twin closes itself. An arm opening no net brace closed
    // inline on its opener line: no content site has one, and a twin without its own closer
    // would unbalance the file, so those keep the builtin arm only.
    const hadTryClose = /^\s*\}/.test(l.text);
    // The body walk needs the arm's closer to be a line the brace delta can see. When the
    // opener carries a leading `}` (`} catch (e: X) {`, an arm after another arm), the NEXT
    // arm's opener line has the same shape and a net delta of 0, so a pure delta walk would
    // run past it into the rest of the try/catch (zz31: the AE arm's twin swallowed the RTE
    // opener). Normalize first: the leading `}` is split onto its own line, and the walk
    // then sees a plain `catch ... {` opener whose body ends at its own bare `}` closer -
    // the only shape content writes.
    if (hadTryClose) {
      out.push({ text: l.text.slice(0, l.text.indexOf("catch")).trimEnd(), line: l.line });
      lines[i] = { text: l.text.replace(/^(\s*)\}\s*/, "$1"), line: l.line };
      continue;
    }
    let depth = braceDelta(l.text);
    if (depth <= 0) {
      out.push(l);
      i++;
      continue;
    }
    const bodyStart = i + 1;
    let j = bodyStart;
    let stopAtArm = false;
    while (j < lines.length && depth > 0) {
      // A line that opens the next catch/finally arm ("    } catch ... {" or "    } finally {")
      // carries the CURRENT arm's closer in its leading `}`; its net brace delta is 0, so the
      // delta walk alone would swallow it (zz33: the AE arm consumed the RTE opener). Stop
      // there and treat the arm as closed: the twin closes itself, and the loop re-reaches
      // that line, whose own leading `}` then closes the arm just spliced.
      if (j > bodyStart && /^\s*\}\s*(?:catch\b|finally\b)/.test(lines[j].text)) {
        stopAtArm = true;
        break;
      }
      depth += braceDelta(lines[j].text);
      j++;
    }
    if (depth > 0 && !stopAtArm) {
      // Unbalanced body: leave the whole arm as the learner wrote it.
      out.push(l);
      i++;
      continue;
    }
    // When the walk stopped at the next arm's opener line, that line was never consumed as a
    // closer, so the body runs to j itself; the plain walk consumed its last line as the
    // closer, so the body stops at j - 1.
    const body = lines.slice(bodyStart, stopAtArm ? j : j - 1);
    // Flat emission, both orders: [twin block] / orig opener / orig body (+ orig closer) /
    // [twin block]. The twin block carries its own body copy and closer, so each arm of the
    // pair stands alone; nesting the twin inside the original arm (opener, twin opener, ...)
    // does not parse - a bare `catch` is only valid directly after a try or another catch.
    const twinBlock = (): void => {
      out.push({ text: `${indent}catch (${varName}: ${twinType}) {`, line: l.line });
      for (const bl of body) out.push({ text: bl.text, line: bl.line });
      out.push({ text: `${indent}}`, line: l.line });
    };
    // Exception/Throwable arm: twin BEFORE (a shadow throw must hit the twin first, or the
    // builtin-typed arm swallows it with the null message). The io family's twin is skipped
    // (twinSkipped above): only the renamed arm is emitted.
    if (m) twinBlock();
    out.push({ text: l.text, line: l.line });
    for (let k = bodyStart; k < j; k++) out.push(lines[k]);
    // When the walk stopped at the next arm's opener, that line's leading `}` is this arm's
    // closer: emit it as the arm's own closing line and strip it from the opener so the next
    // iteration re-processes the remainder (`catch ... {` / `finally {`) on its own.
    if (stopAtArm) {
      const nl = lines[j];
      const cuts = [nl.text.indexOf("catch"), nl.text.indexOf("finally")].filter((p) => p >= 0);
      const cut = cuts.length ? Math.min(...cuts) : nl.text.length;
      out.push({ text: nl.text.slice(0, cut).trimEnd(), line: nl.line });
      lines[j] = { text: indent + nl.text.slice(cut), line: nl.line };
    }
    // Renamed shadow arm: builtin-typed twin AFTER (each throw matches exactly one arm of
    // the pair, so the order inside the pair is free; AFTER keeps the renamed arm's body
    // first for readers diffing the concat).
    if (!m && !twinSkipped) twinBlock();
    i = j;
  }
  return out;
}

// A `.use { r -> body }` block keeps its lambda boundary, so a `return` inside the body exits the
// lambda, not the enclosing function: probe-exc42W W1 printed "none" twice where the JVM returns
// the value through the use. The desugar removes the boundary: the opener line becomes
// `val r = <recv>` + `try {`; the closer line gains `} finally {` and `r.close()` right before
// it and itself ends the finally, so the file's brace count stays put
// (EE7 pinned the shape: LIFO closes on a throw, so nested uses unwind JVM-order). It fires on
// the shimmed closeables and on user-class ctor receivers (s4c2's Faucet): any opener the
// closeUseBlocks regexes already know, plus a `ClassName(...)` whose class is declared in the
// unit. After the desugar the body is plain function code, so `return` and `break` bind exactly
// like the JVM's inline use lowering.
const USE_LAMBDA_PARAM = /\.use\s*\{\s*([A-Za-z_]\w*)\s*->\s*$/;
const USE_OPENER_ANY = /\b(?:PrintWriter|FileWriter|Files\.newBufferedReader)\s*\(/;
const CTOR_USE_OPENER = /^([A-Za-z_]\w*)\s*\([^)]*\)\s*\.use\s*\{/;
function desugarUseBlocks(lines: { text: string; line: number }[], declaredClasses: Set<string>): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  let depth = 0;
  const open: { varName: string; depth: number; indent: string }[] = [];
  for (const l of lines) {
    const before = depth;
    const m = USE_LAMBDA_PARAM.exec(l.text);
    const shim = m && USE_OPENER_ANY.test(l.text);
    const ctorM = m && CTOR_USE_OPENER.exec(l.text.trim());
    const ctor = ctorM && declaredClasses.has(ctorM[1]);
    if (shim || ctor) {
      const varName = m![1];
      const recv = l.text.slice(0, m!.index).trimEnd();
      const indent = (l.text.match(/^\s*/) ?? [""])[0];
      depth += 1;
      open.push({ varName, depth, indent: indent + "    " });
      out.push({ text: `${indent}val ${varName} = ${recv}`, line: l.line });
      out.push({ text: `${indent}try {`, line: l.line });
      continue;
    }
    // The lambda boundary is gone, so the elvis-break unmask rides this pass's own open stack:
    // `val v = expr ?: break` becomes the val plus an if-null break, the shape that compiles
    // (probed U2); closeUseBlocks can no longer see these bodies as use bodies.
    if (open.length > 0) {
      const sc = splitComment(l.text);
      const eb = ELVIS_BREAK.exec(sc.code);
      if (eb) {
        out.push({ text: `${eb[1]}${eb[2]} ${eb[3]} = ${eb[4]}${sc.comment ? " " + sc.comment : ""}`, line: l.line });
        out.push({ text: `${eb[1]}if (${eb[3]} == null) break`, line: l.line });
        continue;
      }
    }
    const delta = braceDelta(l.text);
    for (let i = open.length - 1; i >= 0; i--) {
      if (before >= open[i].depth && before + delta < open[i].depth) {
        const o = open[i];
        // The closer line itself ends the finally; an extra `}` after it would short the file
        // by one brace.
        out.push({ text: `${o.indent}} finally {`, line: l.line });
        out.push({ text: `${o.indent}    ${o.varName}.close()`, line: l.line });
        open.splice(i, 1);
      }
    }
    depth += delta;
    out.push(l);
  }
  return out;
}

// String.toInt()/toLong() call sites rename to the shadow family's parse helpers, so a bad
// parse throws the shadow NFE with the JVM's message and the crash markers. The walker treats
// string literals as atoms: a site inside printed text never renames, but a literal left of a
// site is the receiver ("12 kg".toInt(), "four".toInt()), and ${} expressions inside a literal
// are walked too, so a template-held site renames like any other. Over code the receiver walk
// goes backwards over identifier chars, brackets (parts[0].toInt()), parens (a parenthesized
// if-expression), and dots, then forward over balanced call arguments (readln().toInt()).
// A receiver the numeric gate proves non-String (calculator's Double.toLong()) keeps the
// builtin: it is a number conversion that never throws, and the helper's String parameter
// would crash it instead (y16: 15.0.toLong() trapped as NFE until the gate). Proof means an
// explicit numeric type in the declaration or a numeric-only initializer (val result = 0.0);
// anything the gate cannot type still renames, the census's String receivers included
// (readln vars, split elements, loop vars, String params).
function renameParseCalls(line: string, isNumericRecv: (recv: string) => boolean): string {
  const walk = (s: string): string => {
    const out: string[] = [];
    let i = 0;
    let lastLit: { start: number; end: number } | null = null;
    for (;;) {
      let j = i;
      let site = -1;
      let litStart = -1;
      while (j < s.length) {
        if (s[j] === "\\") { j += 2; continue; }
        if (s[j] === '"') { litStart = j; break; }
        // Anchored: the dot itself must open `.toInt(`/`.toLong(`. An unanchored test
        // matched any dot before a later parse call (readings.add(line.toInt() as Int)
        // claimed site at the add-dot, harvested `readings` as receiver and a mid-atom
        // `ne.toInt() as Int` as args; z40 pinned it with a site-scan replay).
        if (s[j] === "." && /^\.to(?:Int|Long)\s*\(/.test(s.slice(j))) { site = j; break; }
        j++;
      }
      if (litStart >= 0 && (site < 0 || litStart < site)) {
        out.push(s.slice(i, litStart));
        const end = litEndOf(s, litStart);
        const lit = s.slice(litStart, end);
        out.push(/\$\{/.test(lit) ? rewriteTemplates(lit, walk) : lit);
        lastLit = { start: litStart, end };
        i = end;
        continue;
      }
      if (site < 0) { out.push(s.slice(i)); break; }
      const m = /\.to(?:Int|Long)\s*\(/.exec(s.slice(site))!;
      let k = site;
      let depth = 0;
      while (k > 0) {
        const ch = s[k - 1];
        if (ch === ")" || ch === "]") { depth++; k--; }
        else if ((ch === "(" || ch === "[") && depth > 0) { depth--; k--; }
        else if (depth > 0) { k--; }
        else if (/[A-Za-z0-9_.]/.test(ch)) { k--; }
        else break;
      }
      let a = site + m[0].length;
      let ad = 1;
      let aj = a;
      while (aj < s.length && ad > 0) {
        if (s[aj] === "(") ad++;
        else if (s[aj] === ")") ad--;
        aj++;
      }
      const args = s.slice(a, aj - 1);
      // The walk stopped at a closing quote and the atom just emitted is that literal: the
      // literal is the receiver ("12 kg".toInt()).
      let pulled = false;
      let recvStart = k;
      let recv = s.slice(k, site);
      if (k > 0 && s[k - 1] === '"' && lastLit && lastLit.end === k) {
        pulled = true;
        recvStart = lastLit.start;
        recv = (out.pop() ?? "") + s.slice(lastLit.end, site);
      }
      if (!pulled && (recv.trim() === "" || k < i)) {
        // Empty receiver, or the walk crossed into an earlier segment: keep the builtin.
        out.push(s.slice(i, aj));
        i = aj;
        continue;
      }
      if (isNumericRecv(recv.trim())) {
        out.push(s.slice(i, aj));
        i = aj;
        continue;
      }
      const helper = m[0].startsWith(".toInt") ? "arenaParseInt" : "arenaParseLong";
      out.push(s.slice(i, recvStart) + `${helper}(${recv}${args.trim() ? ", " + args : ""})`);
      i = aj;
    }
    return out.join("");
  };
  return walk(line);
}

// `parts[1]` bracket reads splice into the checked form
// `(if (i >= 0 && i < recv.size) recv[i] else arenaOobKind(i, recv.size))`, so an out-of-bounds
// read throws the shadow IOOBE/AIOOBE with the JVM's message (s2c1/s7e1/s7e2). The bounds test
// is inline, not arenaInBounds: probe-exc42P P3 pinned the callee form unresolved at these
// sites (EE11/EE12 validated the inline shape compiles). Same keep-gate as the .get( splice:
// only receivers the decl chase proves a list/array (split and readAllLines initializers count:
// both return List<String>), and the keep callback returns the helper name (arenaOobList vs
// arenaOobArray) by kind. An assignment target (`numbers[0] = x`, also compound assigns)
// never wraps: the wrap would put an if-expression on the assignment's left side, which never
// stores (z47: every element printed 0). The test looks FORWARD past the bracket for an
// `=`/`+=` that is not `==` (the bracket the match consumed closes the site, so the old
// `\]`-anchored form was dead code); `val x = xs[0]` puts its `=` before the receiver, so a
// read stays a read.
const BRACKET_ASSIGN = /\s*(?:\+=|-=|\*=|\/=|=|\+\+|--)(?!=)/;
function renameBracketReads(line: string, keep: (recv: string, arg: string) => string | null): string {
  const mask = (s: string) => {
    let out = "";
    let i = 0;
    for (;;) {
      const m = /([A-Za-z_]\w*)\s*\[([^\[\]]*)\]/.exec(s.slice(i));
      if (!m) return out + s.slice(i);
      const start = i + m.index;
      const after = s.slice(start + m[0].length);
      // A `.` after the bracket chains a member on the read (zz80: `parts[1].trim()` in
      // 37-streams/charts), and wrapping the read makes that call's receiver the whole
      // if-expression, which the frontend cannot type ("cannot resolve receiver class").
      // A wrapped read that is itself a call receiver is unrepresentable; those stay bare.
      if (s[start - 1] === "." || /^\s*\./.test(after) || BRACKET_ASSIGN.test(after)) {
        out += s.slice(i, start + m[0].length);
        i = start + m[0].length;
        continue;
      }
      const recv = m[1];
      const arg = m[2].trim();
      const oob = arg ? keep(recv, arg) : null;
      if (!oob) {
        out += s.slice(i, start + m[0].length);
        i = start + m[0].length;
        continue;
      }
      out += s.slice(i, start);
      // The String twin's call is the else arm itself (String-typed, throws at runtime);
      // every other helper needs the throw to make the arm bottom-typed.
      out += oob === "arenaOobListStr"
        ? `(if (${arg} >= 0 && ${arg} < ${recv}.size) ${recv}[${m[2]}] else ${oob}(${arg}, ${recv}.size))`
        : `(if (${arg} >= 0 && ${arg} < ${recv}.size) ${recv}[${m[2]}] else throw ${oob}(${arg}, ${recv}.size))`;
      i = start + m[0].length;
    }
  };
  return rewriteCodeChunks(line, mask);
}

// A throw inside a class member fun (or init block) loses its message by the catch site: the wasm
// lowering of a member throw drops the exception object's String field, so `e.message` reads null
// (probed: a constant message too, caught as Exception or as the specific class). The same throw
// in a top-level fun keeps it, so every `throw SomeException(expr)` line, class member or
// top-level, renames to `arenaThrowSomeException(expr, frame)`, a top-level helper that throws.
// The argument still evaluates at the throw's own line, so template reads of fields and
// parameters work. The frame is the JVM stack element for the site, baked here
// (`<Class>.<member>(File.kt:line)` inside a class, init blocks being `<init>`, or
// `<PrefixKt.fun>(File.kt:line)` at top level); the helper pushes it before throwing, so an
// uncaught crash keeps the JVM's chain (s5e1's Transfer.<init>(Transfer.kt:4)). Only a
// single-line throw with a non-empty argument renames; a no-message throw loses nothing (JVM
// message is null too) and stays.
const CLASS_DECL_RE = /^\s*(?:private\s+|public\s+|internal\s+|open\s+|abstract\s+|sealed\s+|data\s+)*(?:class|interface|object)\s+([A-Za-z_]\w*)/;
const FUN_DECL_RE = /^\s*(?:private\s+|public\s+|internal\s+|open\s+|inline\s+)*(?:suspend\s+)?fun\s+([A-Za-z_]\w*)/;
function memberThrowFrame(b: { name: string; body: { text: string; line: number }[] }[], bodyIdx: number, lineIdx: number, inClassName: string): string {
  const file = b[bodyIdx].name.replace(/\.java$/, ".kt");
  const prefix = b[bodyIdx].name.replace(/\.java$/, "");
  if (inClassName) {
    let member = "<init>";
    for (let k = lineIdx; k >= 0; k--) {
      const fm = FUN_DECL_RE.exec(b[bodyIdx].body[k].text);
      if (fm) {
        member = fm[1];
        break;
      }
      if (CLASS_DECL_RE.test(b[bodyIdx].body[k].text)) break;
    }
    return `${inClassName}.${member}(${file}:${b[bodyIdx].body[lineIdx].line})`;
  }
  let fn = "main";
  for (let k = lineIdx; k >= 0; k--) {
    const fm = FUN_DECL_RE.exec(b[bodyIdx].body[k].text);
    if (fm) {
      fn = fm[1];
      break;
    }
  }
  return `${prefix}Kt.${fn}(${file}:${b[bodyIdx].body[lineIdx].line})`;
}
function rewriteMemberThrows(bodies: { name: string; body: { text: string; line: number }[] }[]): Set<string> {
  const classes = new Set<string>();
  for (let bi = 0; bi < bodies.length; bi++) {
    const b = bodies[bi];
    let inClass = 0;
    let inClassName = "";
    let changed = false;
    const out: typeof b.body = [];
    for (let li = 0; li < b.body.length; li++) {
      const l = b.body[li];
      const masked = maskLiterals(l.text);
      if (inClass === 0) {
        if (/^\s*(?:private\s+|public\s+|internal\s+|open\s+|abstract\s+|sealed\s+|data\s+)*(?:class|interface|object)\b/.test(masked) && !/\bfun\b/.test(masked)) {
          inClass = 1;
          const cm = CLASS_DECL_RE.exec(l.text);
          inClassName = cm ? cm[1] : "";
        }
        const sc0 = splitComment(l.text);
        const m0 = /^(\s*)throw\s+([A-Za-z_]\w*)\s*\((.*)\)\s*$/.exec(sc0.code);
        if (m0 && m0[3].trim() && !m0[3].includes(";")) {
          classes.add(m0[2]);
          const frame = memberThrowFrame(bodies, bi, li, "");
          out.push({ text: `${m0[1]}arenaThrow${m0[2]}(${m0[3]}, "${frame}")${sc0.comment ? " " + sc0.comment : ""}`, line: l.line });
          changed = true;
        } else {
          out.push(l);
        }
        continue;
      }
      const sc = splitComment(l.text);
      const m = /^(\s*)throw\s+([A-Za-z_]\w*)\s*\((.*)\)\s*$/.exec(sc.code);
      if (m && m[3].trim() && !m[3].includes(";")) {
        classes.add(m[2]);
        const frame = memberThrowFrame(bodies, bi, li, inClassName);
        out.push({ text: `${m[1]}arenaThrow${m[2]}(${m[3]}, "${frame}")${sc.comment ? " " + sc.comment : ""}`, line: l.line });
        changed = true;
      } else {
        out.push(l);
      }
      // Nested braces inside the class keep it open; the class ends at its own closing line.
      const braces = (masked.match(/\{/g) ?? []).length - (masked.match(/\}/g) ?? []).length;
      if (inClass > 0) {
        inClass += braces;
        if (inClass <= 0) {
          inClass = 0;
          inClassName = "";
        }
      }
    }
    if (changed) b.body = out;
  }
  return classes;
}

// The hoisted helpers for rewriteMemberThrows: one per exception class, each throwing the
// learner's own class with the message, and pushing the baked throw-site frame before it, so
// an uncaught crash synthesizes the JVM's stack. Top-level decls only, so the prelude block suits
// them. The helper only exists when the shadow family fires, so its marker writes resolve.
function memberThrowPreludeLines(classes: Set<string>): string[] {
  const lines: string[] = [];
  for (const c of classes) {
    lines.push(`fun arenaThrow${c}(arenaMsg: String, arenaFrame: String): Nothing {`);
    lines.push(`    val arenaExc = ${c}(arenaMsg)`);
    lines.push("    arenaCrashHeadline(arenaJvmLine(arenaExc))");
    lines.push("    arenaPush(arenaFrame)");
    lines.push("    throw arenaExc");
    lines.push("}");
  }
  return lines;
}

// The frame-pair pass: every statement that can lead to a throw gets an arenaPush("<frame>")
// before it and a gated arenaPop after, so the frames.marker stack at an uncaught trap holds the
// JVM's call chain (innermost last; the run worker reverses it). A throw skips the pop: the
// in-flight flag the throwers set makes every enclosing pop a no-op until a catch arm's
// arenaAck clears it; normal completion pops, so loops and repeated calls stay balanced. The
// frame is baked per statement: <FileStem>Kt.<fun>(<File>.kt:<line>) at top level, or
// <Class>.<member>(<File>.kt:<line>) inside a class, the JVM's stack element spelling (s3e2's
// readSetting:10 over main:6 needs exactly this, and it is input-dependent, so no static chain
// can serve). The throwing set is a fixpoint: a statement throws directly (a parse/oob/nsfe/
// member-throw helper call, or a bare throw), or calls a learner fun, or constructs a class,
// whose own bodies transitively throw. Check file skipped, the same rule as every rewrite.
const DIRECT_THROW_RE = /\b(?:arenaParseInt|arenaParseLong|arenaOobList|arenaOobArray|arenaThrowNoSuchFileException|arenaThrow[A-Z]\w*|throw)\b/;
// The stdin helpers throw ISE at EOF (a readln past the last line must crash like the JVM's),
// so a statement reading input can throw too and gets its crash frame (s1e1: the frame for the
// readln line is what stderr's `at MainKt.main(Main.kt:3)` rides).
const STDIN_THROW_RE = /\barenaStdin(?:OrNull)?\s*\(/;
// The Files shim reads that can throw (NSFE from the shim on a missing file); write,
// createDirectories and exists cannot, so they stay out.
const FILES_THROW_RE = /\bFiles\s*\.\s*(?:readAllLines|newBufferedReader)\s*\(/;
type FunScope = { name: string; cls: string | null; start: number; end: number; openDepth: number; kind: "fun" | "class" };

/** Fun and class scopes per body with their brace extents; a class's members carry cls. */
function scanScopes(body: { text: string; line: number }[]): FunScope[] {
  const scopes: FunScope[] = [];
  let depth = 0;
  for (let i = 0; i < body.length; i++) {
    const fm = FUN_DECL_RE.exec(body[i].text);
    const cm = CLASS_DECL_RE.exec(body[i].text);
    if (fm) {
      const enc = scopes.length > 0 ? scopes[scopes.length - 1] : null;
      scopes.push({ kind: "fun", name: fm[1], cls: enc && enc.kind === "class" && (enc.end === enc.start || enc.end >= i) ? enc.name : null, start: i, end: i, openDepth: depth });
    } else if (cm && !/\bfun\b/.test(body[i].text)) {
      scopes.push({ kind: "class", name: cm[1], cls: cm[1], start: i, end: i, openDepth: depth });
    }
    depth += braceDelta(body[i].text);
    // A scope closes at the first line after its declaration where the running depth falls back
    // to the captured level: its own opening brace is consumed exactly then.
    for (let s = scopes.length - 1; s >= 0; s--) {
      const sc = scopes[s];
      if (sc.end === sc.start && i > sc.start && depth <= sc.openDepth) sc.end = i;
    }
  }
  return scopes;
}

/** The JVM stack element for a statement line: its innermost scope spelled `Class.member` or
 * `PrefixKt.fun`, a class's own `<init>` for statements in init blocks and property initializers
 * (both run at construction), null outside any scope. The prefix is the file stem with its
 * extension stripped (Main.kt -> MainKt, s1e1's `at MainKt.main(Main.kt:3)`), not the
 * .java-era `replace(/\.java$/, "")` which left `Main.kt` -> `Main.ktKt` on a .kt name. */
function stmtFrame(b: { name: string; body: { text: string; line: number }[] }, scopes: FunScope[], lineIdx: number): string | null {
  let scope: FunScope | null = null;
  for (const sc of scopes) {
    if (lineIdx > sc.start && lineIdx <= sc.end) scope = sc;
  }
  if (!scope) return null;
  const file = b.name.replace(/\.java$/, ".kt");
  const prefix = file.replace(/\.kt$/, "");
  if (scope.kind === "class") return `${scope.name}.<init>(${file}:${b.body[lineIdx].line})`;
  return scope.cls ? `${scope.cls}.${scope.name}(${file}:${b.body[lineIdx].line})` : `${prefix}Kt.${scope.name}(${file}:${b.body[lineIdx].line})`;
}

// A construction site, not a member call: `Name(` not preceded by a dot (`Transfer(-40)`
// constructs; `t.transfer(...)` calls a member).
function ctorHit(masked: string, n: string): boolean {
  const re = new RegExp(`\\b${n}\\s*\\(`, "g");
  for (let m = re.exec(masked); m; m = re.exec(masked)) {
    if (m.index === 0 || masked[m.index - 1] !== ".") return true;
  }
  return false;
}

// A statement line can lead to a throw: a direct thrower (the helper calls, a bare throw), a
// Files read, a call into a throwing fun, or a construction of a throwing class. Template
// interiors are tested separately: maskLiterals blanks them with the rest of the literal. The
// fixpoint and the frame-pair pass share this test so a marked scope and an inserted pair never
// disagree (a pair without a mark, or a mark without a pair, would unbalance the trace).
function lineCanThrow(code: string, funNames: string[], clsNames: string[]): boolean {
  let masked = maskLiterals(code);
  for (const ex of templateExprs(code)) masked += "\n" + maskLiterals(ex);
  if (!masked.trim()) return false;
  if (DIRECT_THROW_RE.test(masked) || FILES_THROW_RE.test(masked) || STDIN_THROW_RE.test(masked)) return true;
  for (const n of funNames) if (new RegExp(`\\b${n}\\s*\\(`).test(masked)) return true;
  for (const n of clsNames) if (ctorHit(masked, n)) return true;
  return false;
}

/** The unit's funs and classes that can throw, a fixpoint: a statement marks its innermost
 * scope when it calls a throw helper, reads through the Files shims, calls a throwing fun, or
 * constructs a throwing class. A member fun's throws never mark its own class, since
 * construction runs only init blocks and property initializers, never members. Keys are
 * `fun:<name>` and `class:<name>`, the unit's global names; the check file is skipped like in
 * every other rewrite. */
function throwingFixpoint(bodies: { name: string; body: { text: string; line: number }[] }[]): Set<string> {
  const allScopes = bodies.map((b) => scanScopes(b.body));
  const throwing = new Set<string>();
  let funNames: string[] = [];
  let clsNames: string[] = [];
  const refresh = () => {
    funNames = [];
    clsNames = [];
    for (const k of throwing) {
      const n = k.slice(k.indexOf(":") + 1);
      (k.startsWith("fun:") ? funNames : clsNames).push(n);
    }
  };
  const scopeAt = (bi: number, li: number): FunScope | null => {
    let found: FunScope | null = null;
    for (const sc of allScopes[bi]) {
      if (li > sc.start && li <= sc.end) found = sc;
    }
    return found;
  };
  // A construction site, not a member call: `Name(` not preceded by a dot (a `Transfer(-40)`
  // constructs; a `t.transfer(...)` calls a member). Shared helper above (ctorHit).
  let changed = true;
  while (changed) {
    changed = false;
    for (let bi = 0; bi < bodies.length; bi++) {
      const b = bodies[bi];
      if (b.name === CHECK_FILE) continue;
      for (let li = 0; li < b.body.length; li++) {
        const text = b.body[li].text;
        if (FUN_DECL_RE.test(text) || CLASS_DECL_RE.test(text)) continue;
        if (!lineCanThrow(splitComment(text).code, funNames, clsNames)) continue;
        const scope = scopeAt(bi, li);
        if (!scope) continue;
        const key = `${scope.kind}:${scope.name}`;
        if (!throwing.has(key)) {
          throwing.add(key);
          changed = true;
        }
      }
    }
    if (changed) refresh();
  }
  return throwing;
}

// The frame-pair pass: every learner statement that can lead to a throw gets an arenaPush of its
// own frame before it and a gated arenaPop after. On a throw the plain pop never runs (unwind
// skips it) and a finally-carried pop is stopped by the in-flight flag the thrower set, so the
// frames.marker stack at an uncaught trap holds the JVM's call chain, innermost last; the run
// worker reverses it and appends the bottom frame. A `return <throwing expr>` gets a try/finally
// instead: the return unwinds past a plain pop, so the finally carries it. Skipped: decl lines
// (pairs go on the statements inside), lines in class scopes (a property initializer is a
// declaration position; the arenaThrow helpers push their own baked <init> frames for class
// throws anyway), and lines already renamed onto an arenaThrow helper. The bottom frame rides
// its own marker, written once right after main's opening line, because arenaAck never clears
// it: a crash after a mid-program swallowed exception still ends with the JVM's unnumbered main
// frame (s1e1/s5e1/s3e2/s7e3 all end `at MainKt.main(Main.kt)`).
const RETURN_STMT = /^\s*return\s+\S/;
function insertCrashFramePairs(b: { name: string; body: { text: string; line: number }[] }, throwing: Set<string>): void {
  const funNames: string[] = [];
  const clsNames: string[] = [];
  for (const k of throwing) {
    const n = k.slice(k.indexOf(":") + 1);
    (k.startsWith("fun:") ? funNames : clsNames).push(n);
  }
  const scopes = scanScopes(b.body);
  const out: { text: string; line: number }[] = [];
  let mainOpened = false;
  for (let li = 0; li < b.body.length; li++) {
    const l = b.body[li];
    if (!mainOpened && /\bfun\s+main\s*\(/.test(l.text)) {
      out.push(l);
      // The JVM's unnumbered bottom frame: file stem + Kt (Main.kt -> MainKt.main(Main.kt)),
      // the same stem fix as stmtFrame's (the old .java-era replace left `Main.kt.kt`).
      const stem = b.name.replace(/\.java$/, ".kt").replace(/\.kt$/, "");
      out.push({ text: `${/^\s*/.exec(l.text)![0]}File(".arena/bottom.marker").writeText("${stem}Kt.main(${stem}.kt)")`, line: l.line });
      mainOpened = true;
      continue;
    }
    if (FUN_DECL_RE.test(l.text) || CLASS_DECL_RE.test(l.text) || /\barenaThrow[A-Z]\w*\s*\(/.test(l.text)) {
      out.push(l);
      continue;
    }
    const sc = splitComment(l.text);
    // A line that continues a member chain (starts with `.` after the indent, zz81: `lines` then
    // `.map { arenaParseInt(it) }`) is one statement with the lines above it; pushing a frame
    // pair around the chain's middle line splits the chain and the frontend can no longer
    // resolve the receiver ("cannot resolve receiver class"). Chain continuations wait: the
    // pair, if any, belongs to the statement's leader, which the loop already visited.
    if (!/^\s*\./.test(l.text)) {
    let scope: FunScope | null = null;
    for (const s of scopes) if (li > s.start && li <= s.end) scope = s;
    if (!scope || scope.kind !== "fun" || !lineCanThrow(sc.code, funNames, clsNames)) {
      out.push(l);
      continue;
    }
    const frame = stmtFrame(b, scopes, li);
    if (!frame) {
      out.push(l);
      continue;
    }
    const indent = /^\s*/.exec(l.text)![0];
    if (RETURN_STMT.test(sc.code)) {
      out.push({ text: `${indent}arenaPush("${frame}")`, line: l.line });
      out.push({ text: `${indent}try {`, line: l.line });
      out.push({ text: `${indent}    ${l.text.trim()}`, line: l.line });
      out.push({ text: `${indent}} finally {`, line: l.line });
      out.push({ text: `${indent}    if (!arenaInflight()) arenaPop()`, line: l.line });
      out.push({ text: `${indent}}`, line: l.line });
    } else {
      out.push({ text: `${indent}arenaPush("${frame}")`, line: l.line });
      out.push(l);
      out.push({ text: `${indent}if (!arenaInflight()) arenaPop()`, line: l.line });
    }
    continue;
    }
    out.push(l);
  }
  b.body = out;
}

function maskLiterals(s: string): string {
  let out = "";
  let i = 0;
  for (;;) {
    const q = s.indexOf('"', i);
    const c = s.indexOf("'", i);
    let next = -1;
    let quote = '"';
    if (q >= 0 && (c < 0 || q < c)) {
      next = q;
      quote = '"';
    } else if (c >= 0) {
      next = c;
      quote = "'";
    } else {
      return out + s.slice(i);
    }
    out += s.slice(i, next);
    let j = next + 1;
    while (j < s.length) {
      if (s[j] === "\\") {
        j += 2;
        continue;
      }
      if (s[j] === quote) break;
      j++;
    }
    if (j < s.length) {
      out += " ".repeat(j - next + 1); // closing quote masked too
      i = j + 1;
    } else {
      out += " ".repeat(j - next); // unterminated: mask to end of line
      i = j;
    }
  }
}

// Index after the closing quote of the literal starting at i, escape-aware and template-aware:
// a ${} span inside holds real code, and its strings hold quotes of their own, so the scan
// recurses through both. An unterminated literal runs to the end of the line.
function litEndOf(s: string, i: number): number {
  let j = i + 1;
  while (j < s.length) {
    if (s[j] === "\\") { j += 2; continue; }
    if (s[j] === "$" && s[j + 1] === "{") {
      let d = 1;
      j += 2;
      while (j < s.length && d > 0) {
        if (s[j] === "\\") { j += 2; continue; }
        if (s[j] === '"') { j = litEndOf(s, j); continue; }
        if (s[j] === "{") d++;
        else if (s[j] === "}") d--;
        j++;
      }
      continue;
    }
    if (s[j] === '"') return j + 1;
    j++;
  }
  return s.length;
}

// The ${} expression texts of a line, nested templates included: maskLiterals blanks template
// interiors with the rest of the literal, so detection passes (the throwing fixpoint, the
// frame-pair insertion) test these separately to keep template-held calls visible.
function templateExprs(s: string): string[] {
  const found: string[] = [];
  let i = 0;
  while (i < s.length) {
    if (s[i] === "\\") { i += 2; continue; }
    if (s[i] === '"') {
      const end = litEndOf(s, i);
      let j = i + 1;
      while (j < end - 1) {
        if (s[j] === "\\") { j += 2; continue; }
        if (s[j] === "$" && s[j + 1] === "{") {
          let d = 1;
          let k = j + 2;
          while (k < s.length && d > 0) {
            if (s[k] === "\\") { k += 2; continue; }
            if (s[k] === '"') { k = litEndOf(s, k); continue; }
            if (s[k] === "{") d++;
            else if (s[k] === "}" && --d === 0) break;
            k++;
          }
          const expr = s.slice(j + 2, k);
          found.push(expr, ...templateExprs(expr));
          j = k + 1;
          continue;
        }
        j++;
      }
      i = end;
      continue;
    }
    i++;
  }
  return found;
}

// Splits a `// comment` off a line. The scan runs on the mask, so a `//` inside a string
// literal ("url // not comment") is not a comment.
function splitComment(text: string): { code: string; comment: string } {
  const idx = maskLiterals(text).indexOf("//");
  if (idx < 0) return { code: text, comment: "" };
  return { code: text.slice(0, idx), comment: text.slice(idx).replace(/\s+$/, "") };
}

// Runs fn over the code chunks of a line, carrying string and char literals untouched;
// the `"'` shape flips parity in a quotes-only scan, so the simple rename passes go here
// (rewriteListGets keeps its own walker: it must also recurse into string templates).
function rewriteCodeChunks(line: string, fn: (chunk: string) => string): string {
  let out = "";
  let i = 0;
  for (;;) {
    const q = line.indexOf('"', i);
    const c = line.indexOf("'", i);
    let next = -1;
    let quote = '"';
    if (q >= 0 && (c < 0 || q < c)) {
      next = q;
      quote = '"';
    } else if (c >= 0) {
      next = c;
      quote = "'";
    } else {
      return out + fn(line.slice(i));
    }
    out += fn(line.slice(i, next)) + quote;
    i = next + 1;
    while (i < line.length) {
      if (line[i] === "\\") {
        out += line.slice(i, i + 2);
        i += 2;
        continue;
      }
      const ch = line[i++];
      out += ch;
      if (ch === quote) break;
    }
  }
}

function hoistParamInits(bodies: { name: string; body: { text: string; line: number }[] }[]): void {
  // Construction sites per class over the whole unit (check file included), the class's own
  // declaration excluded: `Name(` occurrences minus `class Name(` ones.
  const sites = new Map<string, number>();
  for (const b of bodies) {
    for (const l of b.body) {
      const masked = maskLiterals(l.text);
      for (const m of masked.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)) sites.set(m[1], (sites.get(m[1]) ?? 0) + 1);
      for (const m of masked.matchAll(/\bclass\s+([A-Za-z_]\w*)\s*\(/g)) sites.set(m[1], (sites.get(m[1]) ?? 0) - 1);
    }
  }
  for (const b of bodies) {
    // A `class Inner(` inside an outer class starts its own parameter scope and site count;
    // frames stack, and only a depth-1 frame's property lines hoist.
    const stack: { cls: { name: string; params: CtorParams }; depth: number; initPresent: boolean }[] = [];
    // Pending decl waits for its next-line expression, and only inside the frame it was declared
    // in: a nested class or the file end must not complete a wait the outer frame started.
    let pending: { frame: number; decl: string; line: string; lineNo: number } | null = null;
    let changed = false;
    const out: typeof b.body = [];
    // True when the class opened at `startIdx` has an init anywhere in its body, found by
    // scanning masked lines ahead to its closing brace (bare-param trigger; SeatingPlan's init
    // sits after the property).
    const classHasInit = (startIdx: number): boolean => {
      let d = 0;
      for (let k = startIdx; k < b.body.length; k++) {
        const m = maskLiterals(b.body[k].text);
        if (/\binit\s*\{/.test(m) && d >= 1) return true;
        d += (m.match(/\{/g) ?? []).length - (m.match(/\}/g) ?? []).length;
        if (k > startIdx && d <= 0) return false;
      }
      return false;
    };
    for (let li = 0; li < b.body.length; li++) {
      const l = b.body[li];
      const masked = maskLiterals(l.text);
      let frame = stack[stack.length - 1] ?? null;
      const inner = frame ? classCtorParams(l.text) : null;
      if (frame && inner) {
        stack.push({ cls: inner, depth: 1, initPresent: classHasInit(li) });
        pending = null;
        out.push(l);
        continue;
      }
      if (!frame) {
        const c = classCtorParams(l.text);
        if (c) {
          stack.push({ cls: c, depth: 1, initPresent: classHasInit(li) });
        }
        pending = null;
        out.push(l);
        continue;
      }
      const braces = (masked.match(/\{/g) ?? []).length - (masked.match(/\}/g) ?? []).length;
      const closing = /^\s*\}\s*$/.test(masked) && frame.depth + braces <= 0;
      if (!closing) {
        // Only depth-1 property declarations hoist: a `val` inside a member fun is a local,
        // lowering it to an init there would not compile.
        // `val copy =\n  expr` waits one line for its initializer (SimpleMap's buckets shape),
        // same miscompile as one-line forms.
        const sc = splitComment(l.text);
        const propM = /^\s*((?:private\s+|public\s+|internal\s+)?(?:val|var)\s+\w+\s*(?::\s*[^=]+?)?\s*=)\s*(.*?)\s*$/.exec(sc.code);
        const exprFull = propM ? propM[2] : "";
        let expr = exprFull;
        let comment = sc.comment;
        if (propM && exprFull) {
          expr = exprFull.replace(/\s+$/, "");
        }
        let rewritten: { text: string; line: number }[] | null = null;
        const scPending = pending ? splitComment(l.text) : null;
        // A class-body line never starts with a continuation token, so one there means the
        // expression spans further lines (`/` stays out: at line start it opens a comment).
        const nextMask = li + 1 < b.body.length ? maskLiterals(b.body[li + 1].text) : "";
        const nextCont = /^\s*[.?:)\\\],+\-*%&|<>=]/.test(nextMask);
        if (frame.depth === 1 && pending && pending.frame === stack.length) {
          // Expression line of a pending two-line declaration; anything else cancels the pending
          // state and the declaration stays as it was.
          const code = (scPending?.code ?? "").trim();
          const bracesBalanced = (masked.match(/\{/g) ?? []).length === (masked.match(/\}/g) ?? []).length;
          const parensBalanced = (code.match(/\(/g) ?? []).length === (code.match(/\)/g) ?? []).length;
          if (code && !nextCont && !/^\s*(?:fun|class|init\s*\{)/.test(masked) && !propM && bracesBalanced && parensBalanced && !/^\s*[.?:]/.test(code)) {
            rewritten = hoistRewrite(pending.decl, code, frame.cls, frame.initPresent, sites, pending.line, pending.lineNo, scPending?.comment ?? "");
          }
          if (rewritten) {
            // The pending declaration line was pushed as it stood; replace it with the hoisted
            // pair and drop the expression line (it moved into the init).
            out.pop();
            out.push(rewritten[0], rewritten[1]);
            changed = true;
            pending = null;
            continue;
          }
          pending = null;
        }
        if (frame.depth === 1 && propM && expr && !nextCont) {
          rewritten = hoistRewrite(propM[1], expr, frame.cls, frame.initPresent, sites, l.text, l.line, comment);
        } else if (frame.depth === 1 && propM && !expr) {
          // Declaration only: hold it for the expression on the next line.
          pending = { frame: stack.length, decl: propM[1], line: l.text, lineNo: l.line };
          out.push(l);
          continue;
        }
        if (rewritten) {
          out.push(rewritten[0]);
          out.push(rewritten[1]);
          changed = true;
        } else out.push(l);
      } else {
        // A closing line can arrive while a declaration waits for its expression: the class
        // ends first, so the wait is over before any later frame could reuse it.
        if (pending) pending = null;
        out.push(l);
      }
      frame.depth += braces;
      if (frame.depth <= 0) {
        stack.pop();
      }
    }
    if (changed) b.body = out;
  }
}

// A bare array-constructor initializer (`= arrayOfNulls(2)`, `= arrayOfNulls<String>(n)`,
// `= IntArray(2)`) hoists for its own reason: at two or more construction sites of the class, the
// wasm lowering binds every instance's array writes to the first construction's storage, so the
// first instance's writes are lost (probe rounds: two GuestList instances, one prints null;
// TurnstileLog's IntArray in module 45 step 2). Inside an init-block assignment the same
// expression lowers per-instance (probed), so the hoist is the fix, not a workaround.
// A cast in the initializer (`as Array<T?>`) is the generic family and does NOT heal from the
// hoist (probed), so those stay untouched here. Lists were probed fine at two sites and stay.
function bareArrayNullsInit(expr: string): boolean {
  if (/\s+as\s+/.test(expr)) return false;
  if (/^arrayOfNulls\s*(?:<[^()]*>)?\s*\([^()]*\)\s*$/.test(expr)) return true;
  return /^\s*(?:Int|Boolean|Char|Byte|Short|Long|Double|Float)Array\s*\([^()]*\)\s*$/.test(expr);
}

// The two hoisted lines for one property, or null when the shape is immune or the type cannot
// be inferred. `multi` and `bare-with-init` mirror the probed triggers. A trailing // comment on
// the original line rides along on the declaration, so nothing the learner wrote is lost.
// The initializer must be one complete line: a multi-line call or `;` statement would move piecemeal.
function hoistRewrite(declRaw: string, exprRaw: string, cls: { name: string; params: CtorParams }, initPresent: boolean, sites: Map<string, number>, line: string, lineNo: number, comment = ""): { text: string; line: number }[] | null {
  const decl = declRaw.replace(/\s*$/, "");
  const expr = exprRaw.trim();
  if (/;/.test(expr)) return null;
  const parenDelta = (expr.match(/\(/g) ?? []).length - (expr.match(/\)/g) ?? []).length;
  if (parenDelta !== 0 || /\b(?:val|var)\b/.test(expr)) return null;
  // A trailing operator or comma means the real initializer continues on the next line and only
  // its first piece would move into the init.
  if (/[+\-*/%&|<>=:?,]$/.test(expr)) return null;
  const paramUsed = collectionCallOnParams(expr, cls.params);
  const multi = (sites.get(cls.name) ?? 0) >= 2;
  if (paramUsed) {
    const bareInit = initPresent && cls.params.bare.has(paramUsed);
    if (!multi && !bareInit) return null;
  } else if (!multi || !bareArrayNullsInit(expr)) {
    return null;
  }
  const t = hoistType(decl, expr, cls.params);
  if (!t) return null;
  const indent = /^\s*/.exec(line)?.[0] ?? "    ";
  const named = /((?:private\s+|public\s+|internal\s+)?(?:val|var)\s+\w+)/.exec(decl)?.[1] ?? "";
  if (!named) return null;
  const propName = /(?:val|var)\s+(\w+)/.exec(named)?.[1] ?? "";
  if (!propName) return null;
  const cmt = comment ? ` ${comment}` : "";
  return [
    { text: `${indent}${named}: ${t}${cmt}`, line: lineNo },
    { text: `${indent}init { ${propName} = ${expr} }`, line: lineNo },
  ];
}

function rewritePlainGets(s: string, keep: (recv: string, arg: string) => boolean, spliceElse: (arg: string, recv: string) => string): string {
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
    const arg = rewritePlainGets(s.slice(argStart, j - 1), keep, spliceElse);
    // The wrap reads recv.size: a receiver the gate cannot prove is a list or array (a
    // user-class get, probed in rootcause/pl-a: the splice leaks a private size and the
    // compile dies on "private member is not accessible") or an empty argument list (a
    // zero-arg get, rootcause/pl-b: the splice emits arenaInBounds(, x.size) and the
    // compiler answers "expected expression") stays untouched, keeping a compiling site
    // compiling. Content's own wrapped sites are all list/array receivers with a non-empty
    // argument, so the guard only shields the shapes that never worked anyway.
    if (!keep(recv, s.slice(argStart, j - 1))) {
      out += s.slice(i, j);
      i = j;
      continue;
    }
    out += s.slice(i, start);
    out += `(if (arenaInBounds(${arg}, ${recv}.size)) ${recv}.get(${arg}) else ${spliceElse(arg, recv)})`;
    i = j;
  }
}

// Rewrites Math.X / kotlin.math.X call sites per MATH_RENAMES (bare builtins where the compiler
// has one, prelude arena* names otherwise). Same string-literal guard as every rename here, so a
// learner printing "Math.round" keeps their words. Files/Paths/Scanner/PrintWriter call sites do
// NOT rename: their prelude classes carry the JVM names themselves (a same-named prelude class
// beats the unresolved import - caps/p17.kt), so the only rename pass needed is Math's.
function renameMathCalls(line: string): string {
  const mask = (s: string) =>
    s.replace(/\b(?:Math|kotlin\.math)\.([A-Za-z_][A-Za-z0-9_]*)\s*\(/g, (whole, name: string) => {
      const to = MATH_RENAMES[name];
      return to ? to + "(" : whole;
    });
  return rewriteTemplates(line, (s) => rewriteCodeChunks(s, mask));
}

// Scanner(System.`in`) / Scanner(System.in) -> Scanner(arenaStdinAll()) and Paths.get(x) -> x.
// Same string-literal guard as every other rename (a learner printing "Paths.get" keeps their
// words). System.out exists in a few programs as a print target: those call sites rename to
// nothing usable, so usesSystemOut detection keeps the System prelude off for them entirely and
// the diagnostics stay honest (unresolved System) rather than crashing the compiler arena.
function renameScannerCtors(line: string): string {
  const mask = (s: string) =>
    s.replace(/\bScanner\s*\(\s*System\.(?:`in`|in)\s*\)/g, "Scanner(arenaStdinAll())")
     .replace(/\bPaths\.get\s*\(/g, "(");
  return rewriteCodeChunks(line, mask);
}

// Applies fn to each double-quoted string literal's text (span inclusive of its quotes),
// leaving the code around it untouched. For rewrites that target template interpolation atoms
// (`$var`) rather than ${...} code (rewriteTemplates below owns those).
function rewriteInLiterals(line: string, fn: (lit: string) => string): string {
  let out = "";
  let i = 0;
  for (;;) {
    const q = line.indexOf('"', i);
    if (q < 0) return out + line.slice(i);
    const end = litEndOf(line, q);
    if (end < 0) return out + line.slice(i);
    out += line.slice(i, q) + fn(line.slice(q, end));
    i = end;
  }
}

// String templates hold real code between ${ and }: rewriteCodeChunks blanks the whole literal,
// so template entries need their own span-walker. Splits the line into literal spans and ${...}
// expression spans, applies fn to the expression text only; fn recursing through rewriteTemplates
// keeps nested templates working. No ${ on the line: fn runs on the whole thing.
function rewriteTemplates(line: string, fn: (expr: string) => string): string {
  if (!/\$\{/.test(line)) return fn(line);
  let out = "";
  let i = 0;
  for (;;) {
    const open = line.indexOf("${", i);
    if (open < 0) break;
    let depth = 1;
    let j = open + 2;
    while (j < line.length && depth > 0) {
      if (line.startsWith("${", j)) depth++;
      else if (line[j] === "{") depth++;
      else if (line[j] === "}") depth--;
      j++;
    }
    if (depth > 0) break;
    const inner = line.slice(open + 2, j - 1);
    out += line.slice(i, open + 2) + fn(inner) + "}";
    i = j;
  }
  return out + fn(line.slice(i));
}

const GENERIC_CAST_MEMBERS: Record<string, (arg: string) => string | null> = {
  add: (arg) => {
    const t = arg.trimStart()[0];
    if (t === '"') return "MutableList<String>";
    if (t !== undefined && ((t >= "0" && t <= "9") || t === "-")) return "MutableList<Int>";
    return null;
  },
  uppercase: () => "String",
  lowercase: () => "String",
};

// collectGenericGetters: method names declared with a bare single-uppercase return type
// (fun getContent(): T, fun getPlace(place: Int): T?), the getters of a generic class.
function collectGenericGetters(bodies: { body: { text: string }[] }[]): Set<string> {
  const names = new Set<string>();
  for (const b of bodies) {
    const text = b.body.map((l) => l.text).join("\n");
    const re = /\bfun\s+(\w+)\s*\([^)]*\)\s*:\s*([A-Z])(?:\?)?\s*\{/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) names.add(m[1]);
  }
  return names;
}

// Member calls on generic returns: the wasm engine resolves a member on a T-typed value only
// when the constructor binds T through a property (Box("tent pegs").getContent().uppercase()
// compiles); a class-body property (Guarded's `private var value: T` + init) leaves T unbound
// and the member call dies ("cannot resolve receiver class"), and a parametric binding
// (Box(mutableListOf<String>())) erases the argument, so .size survives while .add dies
// (rootcause/generics probes). A checked cast at the member site restores the static type:
// (x.getContent() as MutableList<String>).add("tent"), (g.get() as String).uppercase(). The
// cast target comes from the member: add's first argument, the String members. Members that
// already resolve (size, length, arithmetic, bare interpolation, chained gets) are absent from
// GENERIC_CAST_MEMBERS and keep their shape, so a compiling site never gains a cast that
// could fail at runtime. String templates hold no such site today; maskLiterals blanks them,
// so the scan skips template content by construction.
function renameGenericGetterCasts(line: string, getters: Set<string>): string {
  if (getters.size === 0) return line;
  const mask = maskLiterals(line);
  let out = "";
  let i = 0;
  for (;;) {
    let dot = -1;
    let close = -1;
    for (let k = i; k < mask.length; k++) {
      if (mask[k] !== ".") continue;
      const m2 = /^\.(\w+)\s*\(/.exec(mask.slice(k));
      if (!m2 || !getters.has(m2[1])) continue;
      let depth = 0;
      let j = k + m2[0].length - 1;
      for (; j < mask.length; j++) {
        if (mask[j] === "(") depth++;
        else if (mask[j] === ")") {
          depth--;
          if (depth === 0) break;
        }
      }
      if (depth !== 0) continue;
      dot = k;
      close = j + 1;
      break;
    }
    if (dot < 0) return out + line.slice(i);
    const mm = /^\s*\.(\w+)\s*\(/.exec(mask.slice(close));
    if (!mm || !(mm[1] in GENERIC_CAST_MEMBERS)) {
      out += line.slice(i, close);
      i = close;
      continue;
    }
    const type = GENERIC_CAST_MEMBERS[mm[1]](line.slice(close + mm[0].length));
    if (!type) {
      out += line.slice(i, close);
      i = close;
      continue;
    }
    let rStart = 0;
    let rDepth = 0;
    for (let k = dot - 1; k >= 0; k--) {
      const c = mask[k];
      if (c === ")") { rDepth++; continue; }
      if (c === "(") {
        if (rDepth > 0) { rDepth--; continue; }
        rStart = k + 1;
        break;
      }
      if (rDepth === 0 && (c === "{" || /\s/.test(c))) { rStart = k + 1; break; }
    }
    out += line.slice(i, rStart) + "(" + line.slice(rStart, close) + " as " + type + ")";
    i = close;
  }
}

// java.util/java.io/java.lang qualified names: the compiler resolves no java.* identifier
// ("unresolved identifier 'java'"), so each qualified spelling renames to the member this
// pipeline already shims. The bare names are NOT rewritten: Scanner/PrintWriter/FileWriter/
// File keep their prelude classes, and ArrayList<String>() is a builtin whose .sort() the typed
// sort pass then handles. Objects.hash(x, ...) -> arenaObjectsHash (the prelude mirrors the
// JVM's 31-polynomial). Collections.sort(x) -> x.sort(). Arrays.sort(x) -> x.sort().
// Arrays.toString(x) -> x.toString() (IntArray/Array<String> toString exist in the engine).
// TreeMap(mapOf(...)) -> sortedMapOf: content builds it from an existing map argument only
// (both sites), and sortedMapOf carries the sorted iteration the lessons teach.
function renameJavaQualified(line: string): string {
  // Template entries carry real code (see rewriteTemplates); the literal tail between entries
  // keeps rewriteCodeChunks' string-literal guard through the same fn.
  const mask = (chunk: string) =>
    chunk.replace(/\bjava\.util\.Objects\.hash\s*\(/g, "arenaObjectsHash(")
     .replace(/\bjava\.util\.Collections\.sort\s*\(/g, "arenaCollectionsSort(")
     .replace(/\bjava\.util\.Arrays\.sort\s*\(/g, "arenaCollectionsSort(")
     .replace(/\bjava\.util\.Arrays\.toString\s*\(/g, "arenaArraysToString(")
     .replace(/\bjava\.util\.ArrayList\s*</g, "ArrayList<")
     .replace(/\bjava\.util\.HashSet\s*</g, "mutableSetOf<")
     .replace(/\bjava\.util\.Scanner\s*\(/g, "Scanner(")
     .replace(/\bjava\.util\.TreeMap\s*\(/g, "sortedMapOf(")
     .replace(/\bjava\.util\.List\.of\s*\(/g, "listOf(")
     .replace(/\bjava\.io\.PrintWriter\s*\(/g, "PrintWriter(")
     .replace(/\bjava\.io\.FileWriter\s*\(/g, "FileWriter(")
     .replace(/\bjava\.io\.File\s*\(/g, "File(")
     .replace(/\bjava\.nio\.file\.Files\s*\./g, "Files.")
     .replace(/\bjava\.nio\.file\.Paths\.get\s*\(/g, "(");
  return rewriteTemplates(line, (s) => rewriteCodeChunks(s, mask));
}

// java.util.TreeMap(mapOf(...)) renames to sortedMapOf(mapOf(...)), but the engine's mapOf
// builder takes `k to v` entries, not a whole map ("Collections: mapOf entries must be `k to v`
// or Pair(k, v)"), and sortedMapOf has no map-argument overload either. Both content sites pass
// a single mapOf(...) literal spread over several lines, so the entries splice straight into
// sortedMapOf's own argument list. The pass joins a body's lines (keeping the newline count per
// line so the splice maps back line-for-line), finds each sortedMapOf( mapOf( pair with a
// balanced scan, and rewrites mapOf's span away: sortedMapOf( keeps the entries, the trailing
// mapOf ')' merges into the outer ')'. A body whose text has no pair is returned untouched.
function usesTreeMapOfMapSplice(bodies: { name: string; body: { text: string }[] }[]): boolean {
  return bodies.some((b) => b.body.some((l) => /\bsortedMapOf\s*\(\s*$/.test(l.text)) && b.body.some((l) => /\s*mapOf\s*\(/.test(l.text)));
}

function spliceTreeMapOfMaps(b: { name: string; body: { text: string; line: number }[] }): void {
  let text = "";
  for (const l of b.body) text += l.text + "\n";
  const masked = maskLiterals(text);
  let out = "";
  let i = 0;
  let changed = false;
  for (;;) {
    const rest = masked.slice(i);
    const m = /\bsortedMapOf\s*\(\s*\n\s*mapOf\s*\(/.exec(rest);
    if (!m) { out += text.slice(i); break; }
    const at = i + m.index;
    const openOuter = i + m.index + m[0].length - 1; // at mapOf's '('
    let depth = 0;
    let j = openOuter;
    while (j < masked.length) {
      if (masked[j] === "(") depth++;
      else if (masked[j] === ")") { depth--; if (depth === 0) break; }
      j++;
    }
    if (j >= masked.length) { out += text.slice(i, i + m.index + m[0].length); i += m.index + m[0].length; continue; }
    // head ends right after sortedMapOf('s '(': everything from there to mapOf's '('
    // (newlines, indent) drops away with the mapOf head itself.
    const headEnd = at + "sortedMapOf(".length;
    const head = text.slice(i, headEnd);
    const entries = text.slice(openOuter + 1, j);
    out += head + entries.replace(/^\s*\n\s*/, "");
    i = j + 1; // past mapOf's ')'; the TreeMap's own ')' then closes sortedMapOf verbatim
    changed = true;
  }
  if (!changed) return;
  // Re-split to the original line count: the splice only removes text (the mapOf head and one
  // ')'), so each rewritten line is <= its original width; pad the final line of a splice to keep
  // the per-line boundaries stable for lineMap.
  const lines = out.split("\n");
  while (lines.length > b.body.length) lines.pop(); // trailing newline artifact
  for (let k = 0; k < b.body.length; k++) b.body[k].text = (lines[k] ?? "").replace(/\s+$/, "");
}

// Semicolons the engine cannot parse, fixed at the source level. Two shapes are legal Kotlin
// but crash the vendored compiler: a `;` between an if branch and its `else` (kotlinc accepts
// `if (c) a(); else b()`, the engine answers "unresolved identifier 'else'"), and a `;`
// standing as a whole statement ("expected expression"). A ; that separates two real
// statements (`a(); b()`), ends a declaration line, or sits inside a string literal or comment
// is left exactly as written: those compile (probed) and are how Java-era muscle memory writes
// Kotlin. The ; before else drops (the engine parses if/else with nothing between them, on
// one line or across lines, probed); a lone-; line becomes blank (a no-op either way).
function fixSemicolons(bodies: { body: { text: string; line: number }[] }[]): void {
  for (const b of bodies) {
    // A line ending in `;` whose next non-blank, non-comment line opens with `else`: the ;
    // is the separator the engine cannot take, so it drops from the end of this line. Same-line
    // `...; else ...` hits the same drop twice (loop below), one ; at a time.
    const lines = b.body;
    for (let i = 0; i < lines.length; i++) {
      const sc = splitComment(lines[i].text);
      const codeEnd = sc.code.replace(/;\s*$/, "");
      if (codeEnd === sc.code) continue;
      let j = i + 1;
      while (j < lines.length && maskLiterals(lines[j].text).replace(/\/\/.*$/, "").trim() === "") j++;
      if (j < lines.length && /^\s*else\b/.test(maskLiterals(lines[j].text))) {
        lines[i].text = codeEnd.replace(/\s+$/, "") + (sc.comment ? " " + sc.comment : "");
      }
    }
    for (const l of lines) {
      // Same-line `;` right before `else`: delete that one semicolon, repeat (a `;;` chain
      // before an else deletes one ; per round until the keyword stands free).
      for (;;) {
        const sc = splitComment(l.text);
        const mask = maskLiterals(sc.code);
        const at = mask.indexOf(";");
        const hit = at >= 0 && /;\s*else\b/.test(mask.slice(at));
        if (!hit) break;
        const pos = mask.search(/;\s*else\b/);
        l.text = l.text.slice(0, sc.code.length ? sc.code.length - mask.length + pos : pos) +
          l.text.slice(sc.code.length ? sc.code.length - mask.length + pos + 1 : pos + 1);
      }
      // A line whose code is nothing but semicolons: an empty statement, legal Kotlin, a
      // parser error in the engine. The line goes blank (its comment, if any, stays).
      const sc = splitComment(l.text);
      if (maskLiterals(sc.code).trim().replace(/;/g, "").length === 0 && sc.code.includes(";")) {
        l.text = (/^\s*/.exec(sc.code) ?? [""])[0] + sc.comment;
      }
    }
  }
}

// Member functions named read: the wasm engine reserves `read` for its own I/O builtin, so a
// member call (book.read(60), RainFile.read("f"), sheet.read(scanner)) misdispatches to it and
// returns garbage (probed: top-level `fun read` works, instance/companion/object members all
// break). The pass renames the member-shaped decls and every dotted .read( call site in the
// unit to arenaRead; bare top-level calls keep their name because they resolve correctly. The
// gate needs both shapes: a unit with only bare calls (27-paradigms step 1) stays untouched.
function usesMemberRead(bodies: { body: { text: string }[] }[]): boolean {
  let dotted = false;
  let memberDecl = false;
  for (const b of bodies) {
    let depth = 0;
    for (const l of b.body) {
      const mask = maskLiterals(l.text);
      if (/\.read\s*\(/.test(mask)) dotted = true;
      if (depth > 0 && /\bfun\s+read\s*\(/.test(mask)) memberDecl = true;
      for (const c of mask) {
        if (c === "{" || c === "(") depth++;
        else if (c === "}" || c === ")") depth--;
      }
    }
  }
  return dotted && memberDecl;
}

// Runs under usesMemberRead's gate: every member-shaped fun read decl renames, and every dotted
// call too (a check file's generated bodies call the learner's members the same way). A
// top-level `fun read` in the same unit keeps its name: the call rewrite is dotted-only, so its
// bare call sites still resolve, and the dotted sites point at the renamed member.
function renameMemberReads(bodies: { body: { text: string }[] }[]): void {
  for (const b of bodies) {
    let depth = 0;
    for (const l of b.body) {
      const mask = maskLiterals(l.text);
      const declHere = depth > 0 && /\bfun\s+read\s*\(/.test(mask);
      for (const c of mask) {
        if (c === "{" || c === "(") depth++;
        else if (c === "}" || c === ")") depth--;
      }
      if (!declHere && !/\.read\s*\(/.test(mask)) continue;
      if (declHere) l.text = rewriteCodeChunks(l.text, (s) => s.replace(/\bfun\s+read\s*\(/, "fun arenaRead("));
      if (/\.read\s*\(/.test(mask)) l.text = rewriteCodeChunks(l.text, (s) => s.replace(/\.read\s*\(/g, ".arenaRead("));
    }
  }
}

// Receivers of Double-valued maps: `val km = mutableMapOf<..., Double>()` and
// `val km: Map<..., Double> = ...` both name a variable the ArenaDoubleMap shim backs. The
// decl sites and the type positions rewrite together, then every member op on those names
// lowers to the shim's methods. A unit where no such decl exists keeps its maps untouched.
function collectDoubleMapNames(bodies: { name: string; body: { text: string }[] }[]): Set<string> {
  const names = new Set<string>();
  for (const b of bodies) {
    for (const l of b.body) {
      const mask = maskLiterals(l.text);
      for (const m of mask.matchAll(/\b(?:val|var)\s+(\w+)\s*=\s*mutableMapOf\s*<[^<>]*,\s*Double\s*>\s*\(/g)) names.add(m[1]);
      for (const m of mask.matchAll(/\b(?:val|var)\s+(\w+)\s*:\s*(?:Mutable)?Map\s*<[^<>]*,\s*Double\s*>\s*=/g)) names.add(m[1]);
    }
  }
  return names;
}

// One line's member ops over the collected Double-map receivers. Put rewrites before read so a
// `km[k] = v` never turns into a get first; the key pattern allows one bracket-nesting level
// (`km[parts[0].toInt()]`). `x in km` sites take a simple operand (the content ones are Int
// literals), and the `.size`/`isEmpty()` members lower to their shim twins. Templates recurse
// through rewriteTemplates so the drill's "${km[3]}" sites rewrite too.
function renameDoubleMapOps(line: string, names: Set<string>): string {
  if (names.size === 0) return line;
  const nameAlt = [...names].join("|");
  const nested = "(?:[^\\[\\]]|\\[[^\\[\\]]*\\])*";
  const declRe = new RegExp(`mutableMapOf\\s*<[^<>]*,\\s*Double\\s*>\\s*\\(\\s*\\)`, "g");
  const typeRe = new RegExp(`\\b(?:Mutable)?Map\\s*<[^<>]*,\\s*Double\\s*>`, "g");
  const putRe = new RegExp(`\\b(${nameAlt})\\s*\\[(${nested})\\]\\s*=\\s*([^\\n]+)$`);
  const readRe = new RegExp(`\\b(${nameAlt})\\s*\\[(${nested})\\]`, "g");
  const sizeRe = new RegExp(`\\b(${nameAlt})\\.size\\b`, "g");
  const emptyRe = new RegExp(`\\b(${nameAlt})\\.isEmpty\\s*\\(\\s*\\)`, "g");
  const inRe = new RegExp(`\\b(\\w+)\\s+in\\s+(${nameAlt})\\b`, "g");
  return rewriteTemplates(line, (expr) => rewriteCodeChunks(expr, (s) => {
    let out = s.replace(declRe, "ArenaDoubleMap()");
    out = out.replace(typeRe, "ArenaDoubleMap");
    for (;;) {
      const m = putRe.exec(out);
      if (!m) break;
      out = out.slice(0, m.index) + `${m[1]}.arenaPut(${m[2].trim()}, ${m[3].trim()})` + out.slice(m.index + m[0].length);
    }
    out = out.replace(readRe, (_all, recv, key) => `${recv}.arenaGet(${key.trim()})`);
    out = out.replace(sizeRe, (_all, recv) => `${recv}.arenaSize()`);
    out = out.replace(emptyRe, (_all, recv) => `${recv}.arenaIsEmpty()`);
    out = out.replace(inRe, (_all, operand, recv) => `${recv}.arenaContains(${operand})`);
    return out;
  }));
}

// X.printWriter() on a File-valued receiver -> arenaFilePrintWriter(X): the builtin File has
// no printWriter member. Receiver walk back to the statement/paren boundary, same shape as the
// map-key nav pass. Only the exact zero-arg member rewrites; a learner's own printWriter(x)
// function call is a different shape (an argument) and stays untouched.
function renameFilePrintWriter(line: string): string {
  const mask = maskLiterals(line);
  let out = "";
  let i = 0;
  for (;;) {
    const rest = mask.slice(i);
    const m = /\.printWriter\s*\(\s*\)/.exec(rest);
    if (!m) return out + line.slice(i);
    const dotIdx = i + m.index;
    let rStart = 0;
    let rDepth = 0;
    for (let k = dotIdx - 1; k >= 0; k--) {
      const c = mask[k];
      if (c === ")") { rDepth++; continue; }
      if (c === "(") {
        if (rDepth > 0) { rDepth--; continue; }
        rStart = k + 1;
        break;
      }
      if (rDepth === 0 && (c === "{" || /\s/.test(c))) { rStart = k + 1; break; }
    }
    const receiver = line.slice(rStart, dotIdx);
    out += line.slice(i, rStart) + `arenaFilePrintWriter(${receiver})`;
    i = dotIdx + m[0].length;
  }
}

// File(x).readLines() -> arenaReadLines(x). The JVM's readLines drops the trailing-newline empty
// line, which arenaReadLines mirrors. Only the File(...).readLines() shape rewrites: a bare
// variable receiver (val f = File(...); f.readLines()) would need the receiver's type, which a
// line-level pass cannot see; content's 65 uses are all the File(x).readLines() shape.
function renameReadLines(line: string): string {
  const mask = (s: string) => s.replace(/\bFile\(([^()]*)\)\.readLines\(\)/g, "arenaReadLines($1)");
  return rewriteCodeChunks(line, mask);
}

// PrintWriter(FileWriter(x, m)) -> PrintWriter(x, m): the shim's PrintWriter takes a String
// path, so a FileWriter object in its place binds to `path: String` (the compiler does not
// flag the mismatch) and the write lands on a garbage path (".", probed in rootcause/fw-a).
// The rewrite keeps the learner's spelling visible: a line-level pass over the
// PrintWriter(FileWriter( shape only, with a balanced-paren scan for the inner args. A
// PrintWriter(FileWriter(x)) with no mode keeps its single argument.
function renamePrintWriterCtors(line: string): string {
  // Match and depth-scan on the length-exact mask, splice raw text at the same indices: a
  // shape inside a literal never matches, and no literal char can flip the paren balance.
  const mask = maskLiterals(line);
  let out = "";
  let i = 0;
  for (;;) {
    const rest = mask.slice(i);
    const m = /\bPrintWriter\s*\(\s*FileWriter\s*\(/.exec(rest);
    if (!m) return out + line.slice(i);
    const openInner = i + m.index + m[0].length;
    let depth = 1;
    let j = openInner;
    while (j < mask.length && depth > 0) {
      if (mask[j] === "(") depth++;
      else if (mask[j] === ")") depth--;
      j++;
    }
    if (depth > 0) return out + line.slice(i); // unbalanced line: leave it untouched
    const inner = line.slice(openInner, j - 1); // FileWriter's args, balanced
    out += line.slice(i, i + m.index + m[0].length - "FileWriter(".length) + inner + ")";
    i = j + 1; // past PrintWriter's own ')', which the rewrite re-emits
  }
}

// X.equals(Y, ignoreCase = true) -> arenaEqualsIgnoreCase(X, Y). The receiver X is the text
// back from .equals to the enclosing paren or statement start; balanced-paren scan finds the
// argument list, and only the exact `ignoreCase = true` second argument triggers the rewrite
// (a plain `true` argument is a different call this must not touch).
function renameEqualsIgnoreCase(line: string): string {
  const mask = maskLiterals(line);
  let out = "";
  let i = 0;
  for (;;) {
    const rest = mask.slice(i);
    const m = /\.equals\s*\(/.exec(rest);
    if (!m) return out + line.slice(i);
    const eqIdx = i + m.index;
    const open = eqIdx + m[0].length;
    let depth = 1;
    let j = open;
    while (j < mask.length && depth > 0) {
      if (mask[j] === "(") depth++;
      else if (mask[j] === ")") depth--;
      j++;
    }
    if (depth > 0) { out += line.slice(i, eqIdx + 1); i = eqIdx + 1; continue; }
    const argMask = mask.slice(open, j - 1);
    let cDepth = 0;
    let comma = -1;
    for (let k = 0; k < argMask.length; k++) {
      const c = argMask[k];
      if (c === "(") cDepth++;
      else if (c === ")") cDepth--;
      else if (c === "," && cDepth === 0) { comma = k; break; }
    }
    if (comma < 0 || !/\bignoreCase\s*=\s*true\b/.test(argMask.slice(comma + 1))) {
      out += line.slice(i, eqIdx + 1);
      i = eqIdx + 1;
      continue;
    }
    let rStart = 0;
    let rDepth = 0;
    for (let k = eqIdx - 1; k >= 0; k--) {
      const c = mask[k];
      if (c === ")") { rDepth++; continue; }
      if (c === "(") {
        if (rDepth > 0) { rDepth--; continue; }
        rStart = k + 1;
        break;
      }
      if (rDepth === 0 && /\s/.test(c)) { rStart = k + 1; break; }
    }
    const receiver = line.slice(rStart, eqIdx);
    const other = line.slice(open, open + comma).trim();
    out += line.slice(i, rStart) + `arenaEqualsIgnoreCase(${receiver}, ${other})`;
    i = j;
  }
}

// X.keys.<member>(...) / X.values.<member>(...) chains fail ("receiver class 'Set' not
// found"): the engine cannot lower a member call on the key/value views. The bridge is
// X.keys.toMutableList().<member>(...), which it lowers fine (probed). The insertion only
// fires when a dot follows keys/values, so `println(m.keys)` and `for (v in m.values)`
// sites, which compile as-is, stay untouched.
function renameMapViewChains(line: string): string {
  return rewriteCodeChunks(line, (s) => s.replace(/\.(keys|values)\./g, ".$1.toMutableList()."));
}

// X.getOrElse(key) { fallback } fails on any Map receiver; the receiver moves into the
// MAP_PRELUDE helper: arenaMapGetOrElse(X, key) { fallback }. The scan finds the key's
// balanced parens; the trailing lambda keeps its place (the helper takes it as a third
// argument, trailing-lambda syntax the engine accepts). A bare { mutableListOf() } fallback
// also gains its element type from the receiver's map declaration: the engine's inference for
// the generic helper's V loses it (probed: the untyped fallback makes the next .add fail with
// "MutableList.add requires matching element type", mutableListOf<X>() compiles).
// Content shapes: all sites are on maps, in currently-failing checks (grep over content; the
// check file never spells getOrElse).
function renameMapGetOrElse(line: string, recvElem: (recv: string) => string | null): string {
  // String templates hold real code between ${ and }: the mask blanks the whole literal, so
  // the pass runs per template entry first (the engine compiles the rewritten call inside a
  // template, probed), then on the line with every template entry blanked out.
  if (/\$\{/.test(line)) {
    let out = "";
    let i = 0;
    for (;;) {
      const open = line.indexOf("${", i);
      if (open < 0) break;
      let depth = 1;
      let j = open + 2;
      while (j < line.length && depth > 0) {
        if (line.startsWith("${", j)) depth++;
        else if (line[j] === "{") depth++;
        else if (line[j] === "}") depth--;
        j++;
      }
      if (depth > 0) break;
      const inner = line.slice(open + 2, j - 1);
      out += line.slice(i, open + 2) + renameMapGetOrElse(inner, recvElem) + "}";
      i = j;
    }
    return out + line.slice(i);
  }
  const mask = maskLiterals(line);
  let out = "";
  let i = 0;
  for (;;) {
    const rest = mask.slice(i);
    const m = /\.getOrElse\s*\(/.exec(rest);
    if (!m) return out + line.slice(i);
    const dotIdx = i + m.index;
    const open = dotIdx + m[0].length;
    let depth = 1;
    let j = open;
    while (j < mask.length && depth > 0) {
      if (mask[j] === "(") depth++;
      else if (mask[j] === ")") depth--;
      j++;
    }
    if (depth > 0) { out += line.slice(i, dotIdx + 1); i = dotIdx + 1; continue; }
    const key = line.slice(open, j - 1);
    let rStart = 0;
    let rDepth = 0;
    for (let k = dotIdx - 1; k >= 0; k--) {
      const c = mask[k];
      if (c === ")") { rDepth++; continue; }
      if (c === "(") {
        if (rDepth > 0) { rDepth--; continue; }
        rStart = k + 1;
        break;
      }
      // Template entries (${orders.getOrElse...) and for-loop headers both open with '{';
      // so does any block start. The receiver never crosses one.
      if (rDepth === 0 && (c === "{" || /\s/.test(c))) { rStart = k + 1; break; }
    }
    const receiver = line.slice(rStart, dotIdx);
    // Bare { mutableListOf() } fallback: spell the element type from the receiver's map decl
    // and consume the original lambda (only the exact bare form rewrites; content never passes
    // a typed mutableListOf or a different constructor as the getOrElse fallback).
    let call = `arenaMapGetOrElse(${receiver}, ${key})`;
    const after = line.slice(j);
    const fb = /^\s*\{\s*mutableListOf\(\s*\)\s*\}/.exec(after);
    if (fb) {
      const elem = recvElem(receiver);
      if (elem) {
        call = `arenaMapGetOrElse(${receiver}, ${key}) { mutableListOf<${elem}>() }`;
        out += line.slice(i, rStart) + call;
        i = j + fb[0].length;
        continue;
      }
    }
    out += line.slice(i, rStart) + call;
    i = j;
  }
}

// X.firstKey() / X.lastKey() -> arenaFirstKey(X) / arenaLastKey(X): the receiver walks back
// to the enclosing paren or statement boundary, same shape as the getOrElse pass but for a
// zero-argument member.
function renameMapKeyNav(line: string): string {
  const mask = maskLiterals(line);
  let out = "";
  let i = 0;
  for (;;) {
    const rest = mask.slice(i);
    const m = /\.(firstKey|lastKey)\s*\(\s*\)|\.(floorKey|ceilingKey)\s*\(/.exec(rest);
    if (!m) return out + line.slice(i);
    const dotIdx = i + m.index;
    let rStart = 0;
    let rDepth = 0;
    for (let k = dotIdx - 1; k >= 0; k--) {
      const c = mask[k];
      if (c === ")") { rDepth++; continue; }
      if (c === "(") {
        if (rDepth > 0) { rDepth--; continue; }
        rStart = k + 1;
        break;
      }
      if (rDepth === 0 && (c === "{" || /\s/.test(c))) { rStart = k + 1; break; }
    }
    const receiver = line.slice(rStart, dotIdx);
    if (m[1]) {
      const helper = m[1] === "firstKey" ? "arenaFirstKey" : "arenaLastKey";
      out += line.slice(i, rStart) + `${helper}(${receiver})`;
      i = dotIdx + m[0].length;
    } else {
      const helper = m[2] === "floorKey" ? "arenaFloorKey" : "arenaCeilingKey";
      const open = dotIdx + m[0].length;
      out += line.slice(i, rStart) + `${helper}(${receiver}, `;
      i = open;
    }
  }
}

// A set receiver's .sorted() (devices.sorted() on a mutableSetOf) has no method table entry
// ("receiver class 'MutableSet' not found"); the toMutableList bridge carries it. Only call
// sites whose receiver declaration resolves to a set rewrite (the generic .sorted() on lists
// must keep the engine's own sort, which orders user classes differently).
function renameSetSorted(bodies: { name: string; body: { text: string }[] }[]): void {
  for (const b of bodies) {
    for (const l of b.body) {
      l.text = rewriteCodeChunks(l.text, (chunk) => {
        let masked = chunk;
        for (;;) {
          const m = /([A-Za-z_][A-Za-z0-9_]*)\.sorted\s*\(\s*\)/.exec(masked);
          if (!m) break;
          const decl = findDecl(bodies, m[1]);
          if (!decl || !/(?:mutableSetOf|setOf|toMutableSet|toSet)\s*[(<]/.test(decl)) break;
          masked = masked.slice(0, m.index) + `${m[1]}.toMutableList().sorted()` + masked.slice(m.index + m[0].length);
        }
        return masked;
      });
    }
  }
}

// sortedSetOf(a, b, ...) -> ArenaSortedSetInt().also { it.add(a); it.add(b); ... }: the
// engine's own sortedSetOf carries no navigation members. Only the all-Int-literal call shape
// rewrites (content is exactly that); anything else keeps the engine's constructor.
function renameSortedSetOf(line: string): string {
  const mask = maskLiterals(line);
  let out = "";
  let i = 0;
  for (;;) {
    const rest = mask.slice(i);
    const m = /\bsortedSetOf\s*\(/.exec(rest);
    if (!m) return out + line.slice(i);
    const open = i + m.index + m[0].length;
    let depth = 1;
    let j = open;
    while (j < mask.length && depth > 0) {
      if (mask[j] === "(") depth++;
      else if (mask[j] === ")") depth--;
      j++;
    }
    if (depth > 0) { out += line.slice(i, open); i = open; continue; }
    const args = line.slice(open, j - 1);
    if (!/^\s*(-?\d+\s*(,\s*-?\d+\s*)*)?$/.test(args)) { out += line.slice(i, j); i = j; continue; }
    const adds = args.split(",").map((a) => `it.add(${a.trim()})`).join("; ");
    out += line.slice(i, open - m[0].length) + `ArenaSortedSetInt().also { ${adds} }`;
    i = j;
  }
}

// Braces outside string literals and comments: the use-block rewrite below tracks block depth
// across a body's lines, so a brace inside a string ("a{b") must not count.
function braceDelta(line: string): number {
  let delta = 0;
  let inString = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inString) {
      if (c === "\\") i++;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "{") delta++;
    else if (c === "}") delta--;
  }
  return delta;
}

// A `.use { x -> ... }` block on the shimmed closeable classes never closes: minikotlin has no
// `use` builtin (probed in rootcause/use-probe5: the lambda runs, close is never called), so a
// PrintWriter written inside a use block stays in its buffer and the file ends up empty. The
// rewrite inserts `x.close()` just before the block's closing brace, which is what the JVM's
// use does. Only a use block whose opener line constructs the shim (PrintWriter(, FileWriter(,
// or Files.newBufferedReader() gets the close: a learner's own class (Faucet, say) is left as
// the compiler compiled it. Line-level: the receiver and `use {` sit on one line (all content
// sites do); the block's end is the line whose brace depth drops back past the opener. A bare
// `use {` with no named variable (Kotlin's `it`) needs no close insertion to be wrong: content
// always names it.
//
// Inside the same block, `val v = expr ?: break` kills the whole compile ("cannot resolve
// receiver class for method call", probed in probe-use42: the elvis-break inside a lambda
// breaks receiver resolution, while the same line at top level compiles). The if-null form is
// semantically identical and compiles (probed U2), so those lines become two: the val keeps
// the raw expression, and a `if (v == null) break` follows. Only inside use bodies: the
// top-level shape compiles fine and stays untouched.
const USE_OPENER = /\b(?:PrintWriter|FileWriter|Files\.newBufferedReader)\s*\(/;
const USE_LAMBDA = /\.use\s*\{\s*([A-Za-z_]\w*)\s*->\s*$/;
const ELVIS_BREAK = /^(\s*)(val|var)\s+([A-Za-z_]\w*)\s*=\s*(.*?)\s*\?:\s*break\s*$/;

/** Rewrites one body's lines, inserting close() at use-block ends and unmasking elvis-breaks. Returns new line array. */
function closeUseBlocks(lines: { text: string; line: number }[]): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  let depth = 0;
  const open: { varName: string; depth: number; indent: string }[] = [];
  for (const l of lines) {
    const before = depth;
    const m = USE_LAMBDA.exec(l.text);
    if (m && USE_OPENER.test(l.text)) {
      // the block's own opening brace counts in this line's delta
      depth += braceDelta(l.text);
      out.push(l);
      open.push({ varName: m[1], depth, indent: (l.text.match(/^\s*/) ?? [""])[0] + "    " });
      continue;
    }
    // Inside any open use body: unmask elvis-break vals into the if-null form.
    if (open.length > 0) {
      const sc = splitComment(l.text);
      const eb = ELVIS_BREAK.exec(sc.code);
      if (eb) {
        out.push({ text: `${eb[1]}${eb[2]} ${eb[3]} = ${eb[4]}${sc.comment ? " " + sc.comment : ""}`, line: l.line });
        out.push({ text: `${eb[1]}if (${eb[3]} == null) break`, line: l.line });
        const delta = braceDelta(l.text);
        // innermost first: a line like "} }" can close two blocks
        for (let i = open.length - 1; i >= 0; i--) {
          if (before >= open[i].depth && before + delta < open[i].depth) {
            out.push({ text: `${open[i].indent}${open[i].varName}.close()`, line: l.line });
            open.splice(i, 1);
          }
        }
        depth += delta;
        continue;
      }
    }
    const delta = braceDelta(l.text);
    // innermost first: a line like "} }" can close two blocks
    for (let i = open.length - 1; i >= 0; i--) {
      if (before >= open[i].depth && before + delta < open[i].depth) {
        out.push({ text: `${open[i].indent}${open[i].varName}.close()`, line: l.line });
        open.splice(i, 1);
      }
    }
    depth += delta;
    out.push(l);
  }
  return out;
}

// A catch opener line: `} catch (e: X) {` with the try block's brace, or `catch (e: X) {` when
// the brace closed the previous line. The inserted ack shares the catch's own indentation.
const CATCH_LINE = /^(\s*)(?:\}\s*)?catch\s*\([^)]*\)\s*\{/;

// `in` on a Map-typed receiver: the engine resolves `x in m` only when the receiver's static
// type is visible at the declaration (probed rootcause/inmap: `val m: Map<Int,Int> = ...`
// compiles, `val m = make()` where fun make(): Map<Int,Int> fails with "`in` requires an
// IntRange/IntProgression receiver", and m.containsKey(x) fails the same way on the untyped
// val). The fix annotates the declaration: `val rain = RainFile.read(...)` where the program
// declares `fun read(...): Map<Int, Int>` becomes `val rain: Map<Int, Int> = RainFile.read(...)`.
// Only calls to functions the program itself declares with a Map/MutableMap return type fire,
// so an unrelated val (Int, String, a class) never gains a wrong annotation.
function annotateMapTypedVals(bodies: { body: { text: string }[] }[]): void {
  const hasIn = bodies.some((b) => b.body.some((l) => /\s(?:!?)in\s/.test(l.text)));
  if (!hasIn) return;
  // A map return type can nest generics (Map<String, List<Plant>>), so the type span is a
  // balanced-angle scan from the first '<', not a [^>]+ capture: that stops at the inner
  // '>' and once truncated a Map<String,List<Plant> annotation made the unit unparsable
  // (33-grouping step 2, "expected '>' for type arguments").
  const mapFuns = new Map<string, string>(); // fun name -> "Map<K, V>"
  bodies.forEach((b) => {
    for (const l of b.body) {
      const m = /\bfun\s+(\w+)\s*\([^)]*\)\s*:\s*((?:Mutable)?Map\s*<)/.exec(l.text);
      if (!m) continue;
      const openIdx = m.index + m[0].length - 1;
      const typeStart = m.index + m[0].indexOf("Map");
      let depth = 0;
      let end = -1;
      for (let i = openIdx; i < l.text.length; i++) {
        const c = l.text[i];
        if (c === "<") depth++;
        else if (c === ">") {
          depth--;
          if (depth === 0) { end = i + 1; break; }
        }
      }
      if (end < 0) continue;
      mapFuns.set(m[1], l.text.slice(typeStart, end).replace(/MutableMap/, "Map").replace(/\s+/g, ""));
    }
  });
  if (mapFuns.size === 0) return;
  bodies.forEach((b) => {
    for (const l of b.body) {
      const m = /^(\s*)(?:val|var)\s+(\w+)\s*=\s*([\w.]+)\s*\((.*)$/.exec(l.text);
      if (!m) continue;
      const funName = m[3].split(".").pop()!;
      const type = mapFuns.get(funName);
      if (!type) continue;
      l.text = `${m[1]}${l.text.trimStart().startsWith("var") ? "var" : "val"} ${m[2]}: ${type} = ${m[3]}(${m[4]}`;
    }
  });
}

// Duplicate classes across files: the compiler flattens packages away (a `package x.y` line
// drops out at parse, rootcause/pkg-a), so two files declaring the same class name collide
// ("redeclaration: top-level class 'X' is already declared") even though the JVM keeps them
// apart by package. The packaged file's class renames to a package-derived name
// (school.gym.Locker -> ArenaSchoolGymLocker): its own body's references and every other
// body's qualified `school.gym.Locker` spellings follow, while the bare class keeps the name
// the lesson's plain references use. Content has exactly this shape (41-packages step 1
// challenge 2: gym Locker vs hall Locker).
//
// ::class.qualifiedName: the engine prints the flat declared name (probed: school.gym.Locker
// renamed prints ArenaSchoolGymLocker; a MutableList prints MutableList), but the JVM prints
// the fully qualified one (school.gym.Locker, java.util.ArrayList). So every
// `VAL::class.qualifiedName` whose val the pass can type from its declaration line rewrites to
// a string literal: a ctor of a packaged class (qualified spelling, bare spelling under its
// package, or bare under an import) -> "pkg.Class"; an ArrayList/mutableListOf ctor or a call
// to a function returning MutableList -> "java.util.ArrayList". Vals of bare (unpackaged)
// classes keep the engine's own flat output, which already matches the JVM (drill 1: Lantern).
function renameDuplicatePackagedClasses(bodies: { name: string; pkg: string | null; body: { text: string }[] }[]): void {
  const hasQualifiedName = bodies.some((b) => b.body.some((l) => l.text.includes("::class.qualifiedName")));
  const hasPkg = bodies.some((b) => b.pkg);
  if (!hasPkg) return;
  // Top-level class declarations per body.
  const decls: { body: number; name: string }[] = [];
  bodies.forEach((b, bi) => {
    for (const l of b.body) {
      const m = /^\s*(?:public\s+|private\s+|internal\s+)?class\s+(\w+)/.exec(l.text);
      if (m) decls.push({ body: bi, name: m[1] });
    }
  });
  const byName = new Map<string, number[]>();
  for (const d of decls) {
    const arr = byName.get(d.name) ?? [];
    arr.push(d.body);
    byName.set(d.name, arr);
  }
  // Packaged classes (any body's) and their qualified names, for the qualifiedName literals.
  // A name declared in an unpackaged body too resolves bare spellings to that bare class, so it
  // leaves the bare map (the engine's flat output is already the JVM's answer for it); the
  // qualified map keeps it, because pkg.Cls(...) spellings still mean the packaged class.
  const bareNames = new Set<string>();
  bodies.forEach((b) => {
    if (b.pkg) return;
    for (const l of b.body) {
      const m = /^\s*(?:public\s+|private\s+|internal\s+)?class\s+(\w+)/.exec(l.text);
      if (m) bareNames.add(m[1]);
    }
  });
  const packagedAll = new Map<string, string>(); // bare name -> pkg.name (qualified spellings)
  bodies.forEach((b) => {
    if (!b.pkg) return;
    for (const l of b.body) {
      const m = /^\s*(?:public\s+|private\s+|internal\s+)?class\s+(\w+)/.exec(l.text);
      if (m && !packagedAll.has(m[1])) packagedAll.set(m[1], `${b.pkg}.${m[1]}`);
    }
  });
  const packagedBare = new Map([...packagedAll].filter(([n]) => !bareNames.has(n)));
  // Renames: a class declared in more than one body keeps its name in the unpackaged body
  // (the lesson's bare references) and renames in the packaged one; two packaged bodies with the
  // same name rename the later one (not in content).
  const renames: { from: string; to: string; body: number; pkg: string }[] = [];
  for (const [name, bis] of byName) {
    if (bis.length < 2) continue;
    const victim = bis.filter((i) => bodies[i].pkg).pop();
    if (victim === undefined) continue;
    const pkg = bodies[victim].pkg!;
    const to = "Arena" + pkg.split(".").map((s) => s[0].toUpperCase() + s.slice(1)).join("") + name;
    renames.push({ from: name, to, body: victim, pkg });
  }
  // val -> qualified-name string, from declaration lines across all bodies.
  const valQualified = new Map<string, string>();
  if (hasQualifiedName) {
    bodies.forEach((b) => {
      for (const l of b.body) {
        const mask = maskLiterals(l.text);
        let m = /\b(?:val|var)\s+(\w+)\s*:\s*([\w.]+)\s*=/.exec(mask);
        if (m) {
          const cls = m[2].split(".").pop()!;
          const q = m[2].includes(".") ? packagedAll.get(cls) : packagedBare.get(cls);
          if (q) { valQualified.set(m[1], q); continue; }
        }
        m = /\b(?:val|var)\s+(\w+)\s*=\s*([\w.]+)\s*\(/.exec(mask);
        if (m) {
          const cls = m[2].split(".").pop()!;
          const q = m[2].includes(".") ? packagedAll.get(cls) : packagedBare.get(cls);
          if (q) { valQualified.set(m[1], q); continue; }
        }
        const mlist = /\b(?:val|var)\s+(\w+)\s*=\s*(?:java\.util\.)?(?:ArrayList|mutableListOf)\s*</.exec(mask);
        if (mlist) { valQualified.set(mlist[1], "java.util.ArrayList"); continue; }
      }
    });
    // fun X(): MutableList<...> callers: val N = expr.X()
    const mutableFuns = new Set<string>();
    bodies.forEach((b) => {
      for (const l of b.body) {
        if (/\bfun\s+(\w+)\s*\([^)]*\)\s*:\s*MutableList</.test(l.text)) mutableFuns.add(/\bfun\s+(\w+)\s*\([^)]*\)\s*:\s*MutableList</.exec(l.text)![1]);
      }
    });
    bodies.forEach((b) => {
      for (const l of b.body) {
        const mask = maskLiterals(l.text);
        const m = /\b(?:val|var)\s+(\w+)\s*=\s*[\w.]+\.(\w+)\s*\(\s*\)/.exec(mask);
        if (m && mutableFuns.has(m[2])) valQualified.set(m[1], "java.util.ArrayList");
      }
    });
    // Rewrite the qualifiedName expressions to literals (templates included).
    bodies.forEach((b) => {
      for (const l of b.body) {
        l.text = rewriteTemplates(l.text, (s) => {
          let mask = maskLiterals(s);
          let out = s;
          let m: RegExpExecArray | null;
          const re = /\b(\w+)::class\.qualifiedName/g;
          while ((m = re.exec(mask))) {
            const q = valQualified.get(m[1]);
            if (!q) continue;
            const at = mask.indexOf(m[0], re.lastIndex - m[0].length);
            if (at < 0) continue;
            out = out.slice(0, at) + `"${q}"` + out.slice(at + m[0].length);
            mask = mask.slice(0, at) + `"${q}"` + mask.slice(at + m[0].length);
            re.lastIndex = at + q.length + 2;
          }
          return out;
        });
      }
    });
  }
  // Apply the renames.
  for (const r of renames) {
    const own = bodies[r.body];
    for (const l of own.body) {
      l.text = rewriteCodeChunks(l.text, (chunk) => chunk.replace(new RegExp(`\\b${r.from}\\b`, "g"), r.to));
    }
    for (const b of bodies) {
      if (b === own) continue;
      for (const l of b.body) {
        l.text = rewriteCodeChunks(l.text, (chunk) => chunk.replace(new RegExp(`\\b${r.pkg.replace(/\./g, "\\.")}\\.${r.from}\\b`, "g"), r.to));
      }
    }
  }
}

export function concatKt(files: SourceFile[]): { source: string; lineMap: ConcatLine[]; filename: string } {
  const importLines: string[] = [];
  const seen = new Set<string>();
  const bodies = files.map((f) => {
    const body: { text: string; line: number }[] = [];
    let pkg: string | null = null;
    f.text.split("\n").forEach((text, i) => {
      const trimmed = text.trimStart();
      // A package line only parses as the very first line (probed in rootcause/pkg-a: package
      // before imports compiles, after any import it is "unexpected token at top level"), and a
      // program of several files carries several of them. The compiler resolves classes flat
      // anyway (module 41's package demos compile once the line is gone), so they drop out here
      // instead of hoisting: a hoisted package would sit under the import block and never parse.
      // The name stays on the body: the duplicate-class rename below needs which package each
      // file's classes came from.
      if (trimmed.startsWith("package ")) {
        pkg = trimmed.slice("package ".length).trim();
        return;
      }
      if (trimmed.startsWith("import ")) {
        const key = trimmed.replace(/;\s*$/, "").trim();
        if (!seen.has(key)) {
          seen.add(key);
          importLines.push(key);
        }
        return;
      }
      body.push({ text, line: i + 1 });
    });
    return { name: f.path, body, pkg };
  });
  const entry = bodies.findIndex((b) => b.body.some((l) => /\bfun\s+main\s*\(/.test(l.text)));
  const order = bodies.map((_, i) => i);
  if (entry >= 0) {
    order.splice(order.indexOf(entry), 1);
    order.push(entry);
  }
  renameDuplicatePackagedClasses(bodies);
  // Semicolons are optional statement separators in Kotlin, but two legal shapes crash the
  // engine's parser: `stmt; else ...` (the ; ends the if before its else, "unresolved
  // identifier 'else'") and a lone `;` standing as a whole statement ("expected
  // expression", probed: stmt; else, }; else, ;; before else, and kotlinc compiles all of
  // them). fixSemicolons drops the ; that separates an if from its else and empties the
  // lone-; lines; every other semicolon (a real separator between two statements, inside
  // strings and comments) stays. Runs before every other pass so nothing else sees the
  // shapes the engine cannot parse.
  fixSemicolons(bodies);
  // Member-shaped `fun read` collides with the engine's builtin (see renameMemberReads); runs
  // early so later passes see the final arenaRead name.
  if (usesMemberRead(bodies)) renameMemberReads(bodies);
  annotateMapTypedVals(bodies);
  // Double-valued maps trap at construction (see DOUBLE_MAP_PRELUDE); the collected receivers
  // decide both the rewrite and the prelude emission. Runs after annotateMapTypedVals so a
  // `: Map<..., Double>` annotation it added counts as a decl site.
  const doubleMapNames = collectDoubleMapNames(bodies);
  if (doubleMapNames.size > 0) for (const b of bodies) {
    for (const l of b.body) l.text = renameDoubleMapOps(l.text, doubleMapNames);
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
  // Generic-typed hashCode: a parameter typed K/V/T (the hash-map lesson's bucketFor(key: K))
  // makes `key.hashCode()` unresolvable, so those names rename to the prelude helper. Only
  // names declared as a K/V/T parameter anywhere in the unit qualify, so a String-typed
  // `key: String` (module 32's bucketOf) keeps the JVM call site (32-equals-hashcode passes
  // as-is today; probed rootcause/kt-b).
  const hashCodeNames = new Set<string>();
  for (const b of bodies) {
    if (b.name === CHECK_FILE) continue;
    for (const l of b.body) {
      for (const m of l.text.matchAll(/\b(?:key|value|item|element)\s*:\s*[KVT]\b/g)) hashCodeNames.add(m[0].split(":")[0].trim());
    }
  }
  const usesHashCode = bodies.some((b) => b.name !== CHECK_FILE && b.body.some((l) => [...hashCodeNames].some((n) => new RegExp(`\\b${n}\\.hashCode\\s*\\(`).test(l.text))));
  if (usesHashCode) for (const b of bodies) {
    if (b.name === CHECK_FILE) continue;
    for (const l of b.body) l.text = renameHashCodes(l.text, hashCodeNames);
  }
  // equals(other, ignoreCase = true): every content site is the exact `ignoreCase = true`
  // literal (grep over content: no false/other spellings), and only String receivers use it,
  // so those sites rename to the prelude helper. The gate is loose on purpose (the argument
  // list can hold nested calls, `capitalOf(country)`); renameEqualsIgnoreCase does the exact
  // balanced-paren check, a wrongly-gated unit only gains an unused prelude function.
  // CHECK_FILE guard: the generated body's plain equals comparisons never carry the named
  // argument.
  const usesEqualsIgnoreCase = bodies.some((b) => b.name !== CHECK_FILE && b.body.some((l) => /\.equals\s*\(.*\bignoreCase\s*=\s*true\b/.test(l.text)));
  if (usesEqualsIgnoreCase) for (const b of bodies) {
    if (b.name === CHECK_FILE) continue;
    for (const l of b.body) l.text = renameEqualsIgnoreCase(l.text);
  }
  // Map member gaps: getOrElse on any Map receiver, and member chains on the keys/values
  // views. No CHECK_FILE guard: the check file writes the same Kotlin as the learner (the two
  // checks whose check body uses these members need the same rewrite; the plain `.keys,` /
  // `.values,` spellings the other one uses do not match `\.keys\.` and stay untouched).
  const usesMapGetOrElse = bodies.some((b) => b.body.some((l) => /\.getOrElse\s*\(/.test(l.text)));
  if (usesMapGetOrElse) for (const b of bodies) {
    for (const l of b.body) l.text = renameMapGetOrElse(l.text, (recv) => mapValueListElem(bodies, recv));
  }
  const usesMapViewChains = bodies.some((b) => b.body.some((l) => /\.(keys|values)\./.test(l.text)));
  if (usesMapViewChains) for (const b of bodies) {
    for (const l of b.body) l.text = renameMapViewChains(l.text);
  }
  // firstKey/lastKey/floorKey/ceilingKey: SortedMap-only members with no engine method table
  // entry.
  const usesMapKeyNav = bodies.some((b) => b.body.some((l) => /\.(firstKey|lastKey|floorKey|ceilingKey)\s*\(/.test(l.text)));
  if (usesMapKeyNav) for (const b of bodies) {
    for (const l of b.body) l.text = renameMapKeyNav(l.text);
  }
  // HashMap constructor and return type: the engine has no HashMap class ("receiver class
  // 'HashMap' not found"), mutableMapOf carries the same behavior for every content use
  // (probed: ctor site, indexed read/write, getOrDefault, size). Constructor sites rewrite
  // before type positions in one pass so a ctor line never becomes MutableMap<...>().
  if (bodies.some((b) => b.body.some((l) => /\bHashMap\s*</.test(l.text)))) for (const b of bodies) {
    for (const l of b.body) l.text = rewriteCodeChunks(l.text, (s) => s.replace(/=\s*HashMap\s*</g, "= mutableMapOf<").replace(/\bHashMap\s*</g, "MutableMap<"));
  }
  // mutableSetOf receivers: the engine lowers no member call on a set view ("receiver class
  // 'MutableSet' not found" for sorted()); the toMutableList bridge carries the member.
  if (bodies.some((b) => b.body.some((l) => /\bmutableSetOf|\.toMutableSet\(\)\.sorted|\.toSet\(\)\.sorted/.test(l.text)))) renameSetSorted(bodies);
  // sortedSetOf: the engine's constructor exists but none of TreeSet's navigation members
  // ("receiver class 'Set' not found"). Content sites are Int literals, so the constructor
  // rewrites to the SORTEDSET_PRELUDE wrapper with the same literals added in order.
  const usesSortedSetOf = bodies.some((b) => b.body.some((l) => /\bsortedSetOf\s*\(/.test(l.text)));
  if (usesSortedSetOf) for (const b of bodies) {
    for (const l of b.body) l.text = renameSortedSetOf(l.text);
  }
  // JVM API shims: each fires only when its call-site regex exists in a learner file (the check
  // file's generated body never mentions these; the CHECK_FILE guard below keeps it that way).
  // Math renames first because kotlin.math.roundToInt's own prelude (above) must not be hit by
  // the Math map (roundToInt is not in MATH_RENAMES, so the two passes cannot collide).
  const usesMath = bodies.some((b) => b.name !== CHECK_FILE && b.body.some((l) => /\b(?:Math|kotlin\.math)\.(?:min|max|toRadians|floorMod|floorDiv|pow|addExact|round|cos|sin|sqrt|abs)\s*\(/.test(l.text)));
  if (usesMath) for (const b of bodies) {
    if (b.name === CHECK_FILE) continue;
    for (const l of b.body) l.text = renameMathCalls(l.text);
  }
  const usesScanner = bodies.some((b) => b.name !== CHECK_FILE && b.body.some((l) => /\bScanner\s*\(/.test(l.text)));
  // `System.`in`` ends in a backtick: a \b after it never matches (backtick and the following
  // paren are both non-word), so the boundary belongs inside the alternation, on the bare `in`
  // branch only. Without it every backticked Scanner(System.`in`) rewrote to arenaStdinAll()
  // while its prelude stayed uninjected (the 152-fail census bucket).
  const usesSystemIn = bodies.some((b) => b.name !== CHECK_FILE && b.body.some((l) => /\bSystem\.(?:`in`|in\b)/.test(l.text)));
  const usesPrintWriter = bodies.some((b) => b.name !== CHECK_FILE && b.body.some((l) => /\b(?:PrintWriter|FileWriter)\s*\(/.test(l.text)));
  const usesFiles = bodies.some((b) => b.name !== CHECK_FILE && b.body.some((l) => /\bFiles\.\w+\s*\(/.test(l.text)));
  // The module 42 gate: a throw site, a catch arm, or a toInt/toLong parse anywhere in a
  // learner body, and any Files call site: the shims' NSFE throws route onto the shadow
  // thrower (arenaThrowNoSuchFileException) so a missing file no arm takes crashes with the
  // JVM's stderr (s3e8), which needs the shadow family's markers; the files prelude then drops
  // its own IOException/NoSuchFileException for the shadow ones. A unit with none of these
  // keeps the builtin-only world every earlier module lives in.
  const usesExc = bodies.some((b) => b.name !== CHECK_FILE && b.body.some((l) => {
    const sc = splitComment(l.text);
    return /\bthrow\b/.test(sc.code) || CATCH_LINE.test(l.text) || /\.to(?:Int|Long)\s*\(/.test(sc.code);
  })) || usesFiles;
  const usesDeque = bodies.some((b) => b.name !== CHECK_FILE && b.body.some((l) => /\bArrayDeque\s*[<(]/.test(l.text)));
  const usesPaths = bodies.some((b) => b.name !== CHECK_FILE && b.body.some((l) => /(?:^|[^.])\bPaths\.get\s*\(/.test(l.text)));
  // Random: any of the spellings the lessons use (import + bare, or fully qualified), or a shuffle.
  const usesRandom = bodies.some((b) => b.name !== CHECK_FILE && b.body.some((l) => /(?:\bRandom\s*\(|\bRandom\.Default\b|\bRandom\.next|kotlin\.random\.Random|\.shuffle\s*\(|\.nextInt\s*\(|\.nextBoolean\s*\()/.test(l.text)));
  const usesReadLines = bodies.some((b) => b.name !== CHECK_FILE && b.body.some((l) => /\bFile\([^()]*\)\.readLines\(\)/.test(l.text)));
  const usesNestedPrintWriter = bodies.some((b) => b.name !== CHECK_FILE && b.body.some((l) => /\bPrintWriter\s*\(\s*FileWriter\s*\(/.test(l.text)));
  if (usesNestedPrintWriter) for (const b of bodies) {
    if (b.name === CHECK_FILE) continue;
    for (const l of b.body) l.text = renamePrintWriterCtors(l.text);
  }
  if (usesReadLines) for (const b of bodies) {
    if (b.name === CHECK_FILE) continue;
    for (const l of b.body) l.text = renameReadLines(l.text);
  }
  if (usesScanner || usesSystemIn || usesPaths) for (const b of bodies) {
    if (b.name === CHECK_FILE) continue;
    for (const l of b.body) l.text = renameScannerCtors(l.text);
  }
  // java.* qualified names, before the sort pass: a java.util.Collections.sort(x) site rewrites
  // to arenaCollectionsSort(x), and the sort-kind collection below then sees the receiver with
  // the arena helper already in place (the helper bodies themselves name their types, so no
  // kind needs collecting here). The rewrite also fires on the check file: its call bodies
  // sort the same lists the learner does, and an un-rewritten java.* site there would fail
  // the one compilation both bodies share. The uses* detections above already match qualified
  // spellings (a \b sits after the dot: java.io.PrintWriter( hits the PrintWriter regex), and
  // java.nio needs the nio branch here because no other detection covers it.
  const usesJavaQualified = bodies.some((b) => b.body.some((l) => /\bjava\.(?:util|io|lang|nio)\.\w/.test(l.text)));
  const usesObjectsHash = bodies.some((b) => b.body.some((l) => /\bjava\.util\.Objects\.hash\s*\(/.test(l.text)));
  const usesFilePrintWriter = bodies.some((b) => b.body.some((l) => /\.printWriter\s*\(\s*\)/.test(l.text)));
  if (usesFilePrintWriter) for (const b of bodies) {
    for (const l of b.body) l.text = renameFilePrintWriter(l.text);
  }
  // Generic-getter casts: fires only when a class declares a bare-T getter and a failing
  // member call follows one (see renameGenericGetterCasts).
  const genericGetters = collectGenericGetters(bodies);
  if (genericGetters.size > 0) for (const b of bodies) {
    for (const l of b.body) l.text = renameGenericGetterCasts(l.text, genericGetters);
  }
  if (usesJavaQualified) for (const b of bodies) {
    for (const l of b.body) l.text = renameJavaQualified(l.text);
  }
  // TreeMap(mapOf(...)) splicing, multi-line: the two content sites wrap the mapOf(...) across
  // several lines, so the pass walks a body's lines as one text (the same balanced scan the
  // single-line helper uses, over a joined string), then re-splits. Line numbers shift only for
  // the check-external files this early in the pipeline (lineMap assigns per line object, and
  // the splice never changes the line count: only text within lines 2..n-1 merges).
  if (usesTreeMapOfMapSplice(bodies)) for (const b of bodies) {
    spliceTreeMapOfMaps(b);
  }
  if (usesRandom) renameRandomCalls(bodies);
  // In-place sort(): typed prelude helpers replace the silent no-op builtin. The check file
  // rewrites too (its bodies sort the same lists the learner does), and the emission collects
  // exactly the helper set the resolved sites need.
  const sortKinds = new Set<string>();
  let usesSort = false;
  for (const b of bodies) {
    for (const l of b.body) {
      for (const m of l.text.matchAll(/[A-Za-z_]\w*\.sort\s*\(\s*\)/g)) {
        usesSort = true;
        const recv = m[0].slice(0, m[0].indexOf(".sort"));
        const kind = sortElemType(bodies, recv);
        if (kind) sortKinds.add("list" in kind ? `list:${kind.list}` : `arr:${kind.arr}`);
      }
    }
  }
  if (usesSort) rewriteSorts(bodies);
  // add/remove casts must resolve receiver declarations, so they run before hoistParamInits
  // moves collection-building property initializers into init blocks (no val/var shape left).
  // The check file rewrites too: one wasm compilation covers all bodies, and its call bodies
  // add the same subclass values the learner's own main does.
  const usesAddRemove = bodies.some((b) => b.body.some((l) => /\.(?:add|remove)\s*\(/.test(l.text)));
  const removeHelpers = usesAddRemove ? rewriteAddRemoveCasts(bodies) : new Set<string>();
  // Property initializers that build a collection from a ctor parameter miscompile at 2+
  // construction sites (and with an init block on a bare parameter); they hoist into init-block
  // assignments, which lower correctly. Check file included: its call bodies construct the
  // learner's classes, and a dead textual site corrupts the same way a live one does.
  hoistParamInits(bodies);
  // A throw inside a class member loses its message at the catch site (probed: memberConst,
  // memberConcat all null; the same throw in a top-level fun keeps it). The member's throw
  // renames to a top-level helper that throws, and the message rides along as its argument
  // (evaluated at the member's own site, so field and parameter reads in the template work).
  // First the shadow-name rename: the prelude's classes carry the Arena prefix (a redeclared
  // builtin exception name miscompiles wasm ref typing, see the SHADOW_EXC_RENAMES note), so
  // every learner reference renames onto the shadow spelling: throw sites and ctor calls
  // (a `Name(` not preceded by a dot or a class-decl keyword), catch-arm types, and type
  // positions (`: Name`, `: Name?`). An import line keeps its java.* path; an Arena-prefixed
  // name a later pass emitted stays (the map misses it); learner classes that merely EXTEND
  // a builtin exception (LoanException : Exception) never match: Exception itself is not in
  // (the map, only the nine shadow-family builtins. Runs before rewriteMemberThrows so the
  // member-throw helpers collect the renamed names and their bodies construct the shadow.
  // The CHECK file rides along: its hidden-test bodies carry learner-visible try/catch arms
  // (s5c1's `catch (e: IllegalArgumentException)` around a learner throw), and the learner's
  // throw IS renamed, so an unrenamed check arm lets the shadow throw fly past it uncaught
  // (zz74 reproduced the census crash; the renamed arm + twin catches both families).
  if (usesExc) for (const b of bodies) {
    for (const l of b.body) l.text = renameExcNames(l.text);
  }
  const memberThrowClasses = rewriteMemberThrows(bodies);
  // The check file's bodies are engine-generated; the rewrite pass skips them so a check call
  // never gains crash attribution of its own.
  const usesGet = bodies.some((b) => b.name !== CHECK_FILE && b.body.some((l) => /\.get\(/.test(l.text)));
  if (usesGet) {
    // The wrap's gate: a receiver passes when a declaration somewhere names it a list or an
    // array (the same decl chase the sort and add/remove passes use), and the argument is
    // non-empty text. Everything else (a user class with its own get, a zero-arg property
    // accessor) keeps the plain call, so the OOB prelude never reads a member it cannot see
    // (rootcause/pl-a) or splices an argument slot that is not there (rootcause/pl-b).
    const keepGet = (recv: string, arg: string) => {
      if (!arg.trim()) return false;
      // findDecl joins 4 lines, so an intArrayOf two lines under the receiver's decl leaks in
      // and mislabels a user-class instance as an array (probed: rootcause/pl-c, the
      // SimpleMap lesson). A receiver declared as a locally-declared class's constructor is
      // never a list/array: reject before the decl chase.
      const decl = findDecl(bodies, recv);
      if (decl) {
        const ctorM = new RegExp(`(?:^|\\s)${recv}\\s*[:=]\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*[(<]`).exec(decl);
        if (ctorM && bodies.some((b) => b.body.some((l) => new RegExp(`\\bclass\\s+${ctorM[1]}\\b`).test(l.text)))) return false;
      }
      const kind = sortElemType(bodies, recv, 0, null);
      return kind !== null;
    };
    // The `.get(` splice's else arm: the same elem-aware pick the bracket pass makes (z20/z21:
    // a String-elem read lowers to a ref type and cannot wasm-merge with arenaOobList's
    // exception-ref else, CompileError; the String-declared thrower arenaOobListStr keeps the
    // call site's type String). Non-exc worlds keep the unchecked arenaOob of OOB_PRELUDE.
    const listGetElse = (arg: string, recv: string) => {
      if (!usesExc) return `arenaOob(${arg}, ${recv}.size)`;
      const kind = sortElemType(bodies, recv, 0, null);
      // String lists take the bare call, not `throw`: the twin is String-typed, and the
      // frontend rejects `throw` of a non-class expression; the twin's own body throws, so
      // the call never returns and the if-merge sees two String refs (z22's bracket shape).
      if (kind && "list" in kind && kind.list === "String") return `arenaOobListStr(${arg}, ${recv}.size)`;
      return `throw arenaOobList(${arg}, ${recv}.size)`;
    };
    for (const b of bodies) {
      if (b.name === CHECK_FILE) continue;
      for (const l of b.body) l.text = rewriteListGets(l.text, keepGet, listGetElse);
    }
  }
  // A swallowed exception leaves its marker behind, and a later unrelated trap would read the
  // marker back and claim the wrong crash, so every learner catch block starts with arenaAck.
  // Only when a prelude fired (a marker can only exist then: without one the call would not even
  // resolve); no flipped module has a try/catch, so this is tail coverage, skipped for the check
  // file like every other rewrite.
  const usesCatch = (usesGet || usesStdin || usesExc) &&
    bodies.some((b) => b.name !== CHECK_FILE && b.body.some((l) => CATCH_LINE.test(l.text)));
  // The ack insertion covers the CHECK file too: its hidden-test arms catch the learner's
  // renamed throws now (spliceCatchTwins no longer skips it), and a caught crash must clear
  // the inflight/exc markers exactly as a learner arm does, or the rest of the check run
  // misreads leftover marker state (s5c1's catch runs between further test branches).
  if (usesCatch) for (const b of bodies) {
    const withAck: { text: string; line: number }[] = [];
    for (const l of b.body) {
      withAck.push(l);
      const m = CATCH_LINE.exec(l.text);
      if (m) withAck.push({ text: m[1] + "    arenaAck()", line: l.line });
    }
    b.body = withAck;
  }
  // A `.use {}` block on the shimmed closeables or a unit-declared class ctor (s4c2's Faucet)
  // unwraps to plain code: the opener line becomes `val r = <recv>` + `try {`, and the closer
  // gains `} finally { r.close() }` right before it. `return` and `break` inside then bind like
  // the JVM's inline use lowering, and a throw unwinds through the finally JVM-order (LIFO for
  // nested uses, probed EE7). Before the catch twins, so a twin's copied body is already plain
  // code and the desugar never runs twice over it.
  const declaredClasses = new Set<string>();
  for (const b of bodies) {
    if (b.name === CHECK_FILE) continue;
    for (const l of b.body) {
      const cm = CLASS_DECL_RE.exec(l.text);
      if (cm) declaredClasses.add(cm[1]);
    }
  }
  const usesUseDesugar = bodies.some((b) => b.name !== CHECK_FILE && b.body.some((l) => {
    if (!USE_LAMBDA_PARAM.test(l.text)) return false;
    if (USE_OPENER_ANY.test(l.text)) return true;
    const cm = CTOR_USE_OPENER.exec(l.text.trim());
    return !!(cm && declaredClasses.has(cm[1]));
  }));
  if (usesUseDesugar) for (const b of bodies) {
    if (b.name === CHECK_FILE) continue;
    b.body = desugarUseBlocks(b.body, declaredClasses);
  }
  // In the shadow world an Exception/Throwable arm binds the builtin class, so a shadow throw
  // (renamed parse, bracket, member) skips the arm and crashes uncaught. Each such arm gains an
  // ArenaException twin with the same body, the ack line withAck already put inside it, right
  // before its mirror: the JVM's arm order for specific classes is preserved, and the builtin
  // tail still reaches the learner's own arm. The CHECK file rides along too: after the rename
  // its arms carry Arena* types whose throws come from the learner's renamed code (s5c1's
  // hidden test catches an IllegalArgumentException the learner's Oven throws).
  if (usesExc) for (const b of bodies) {
    b.body = spliceCatchTwins(b.body);
  }
  // println(e) on a shadow-family catch var must print the JVM's line (java.lang.Class: msg,
  // z29/z30 pinned the builtin default printing the bare name instead, z37 pinned the override
  // as unreachable, z38 the member-chain route). Every arm typed to the shadow family or its
  // ArenaException root counts; a println of the arm var, or of its toString(), renames onto
  // arenaJvmLine. The walk stays inside the arm: brace depth from the opener, so a nested
  // try/catch of the learner's own closes the span first.
  if (usesExc) for (const b of bodies) {
    if (b.name === CHECK_FILE) continue;
    const out: { text: string; line: number }[] = [];
    for (let li = 0; li < b.body.length; li++) {
      const l = b.body[li];
      out.push(l);
      const am = /^\s*(?:\}\s*)?catch\s*\(\s*([A-Za-z_]\w*)\s*:\s*([A-Za-z_]\w*)\s*\)\s*\{/.exec(l.text);
      if (!am || !SHADOW_EXC_CLASSES.has(am[2])) continue;
      // The opener's leading `}` closed the try; braceDelta nets it to 0, so the arm's own `{`
      // needs the +1 (the same accounting spliceCatchTwins uses).
      let depth = braceDelta(l.text) + (/^\s*\}/.test(l.text) ? 1 : 0);
      if (depth <= 0) continue;
      let j = li + 1;
      while (j < b.body.length && depth > 0) {
        depth += braceDelta(b.body[j].text);
        const pm = new RegExp(`(?:^|[^.\\w])println\\(\\s*${am[1]}\\s*\\)`).test(b.body[j].text);
        const tm = new RegExp(`(?:^|[^.\\w])println\\(\\s*${am[1]}\\.toString\\(\\)\\s*\\)`).test(b.body[j].text);
        if (tm) b.body[j].text = b.body[j].text.replace(new RegExp(`println\\(\\s*${am[1]}\\.toString\\(\\)\\s*\\)`), `println(arenaJvmLine(${am[1]}))`);
        else if (pm) b.body[j].text = b.body[j].text.replace(new RegExp(`println\\(\\s*${am[1]}\\s*\\)`), `println(arenaJvmLine(${am[1]}))`);
        j++;
      }
    }
    b.body = out;
  }
  // println(<free var>) where the var's initializer is a bare shadow-family ctor (the step 7
  // `val plain = IllegalArgumentException()` unit) prints the JVM name too. Line-local: the
  // decl chase types the identifier, and only a whole-argument println of it renames.
  if (usesExc) for (const b of bodies) {
    if (b.name === CHECK_FILE) continue;
    for (const l of b.body) {
      const m = /println\(\s*([A-Za-z_]\w*)\s*(?:\.toString\(\s*\))?\s*\)/.exec(l.text);
      if (!m) continue;
      const decl = findDecl(bodies, m[1]);
      if (!decl || !new RegExp(`(?:^|\\s)(?:val|var)\\s+${m[1]}\\s*[:=]?\\s*(?:${[...SHADOW_EXC_CLASSES].join("|")})\\s*\\(`).test(decl)) continue;
      l.text = l.text.replace(/println\(\s*[A-Za-z_]\w*\s*(?:\.toString\(\s*\))?\s*\)/, `println(arenaJvmLine(${m[1]}))`);
    }
  }
  // The same bare-shadow-ctor var inside a string template (the step 7 predict's
  // `"$stuck.message / $stuck"`): the JVM interpolates toString(), the full java.lang.Class:
  // message line, but the shadow's own toString never dispatches (z37's name-collision
  // finding), so a raw `$stuck` prints the bare class name. `$var` and `${var}` inside literals
  // rename onto `${arenaJvmLine(var)}`; the trailing `.message` in the predict stays literal
  // text (its hint says it: `"$stuck.message"` never reads the property). A word boundary
  // after the name keeps `$stuckX` untouched.
  if (usesExc) {
    const shadowVars = new Set<string>();
    for (const b of bodies) {
      if (b.name === CHECK_FILE) continue;
      for (const l of b.body) {
        const dm = new RegExp(`(?:^|\\s)(?:val|var)\\s+([A-Za-z_]\\w*)\\s*[:=]?\\s*(?:${[...SHADOW_EXC_CLASSES].join("|")})\\s*\\(`).exec(l.text);
        if (dm) shadowVars.add(dm[1]);
      }
    }
    if (shadowVars.size > 0) {
      for (const b of bodies) {
        if (b.name === CHECK_FILE) continue;
        for (const l of b.body) {
          for (const n of shadowVars) {
            if (!l.text.includes("$" + n)) continue;
            l.text = rewriteInLiterals(l.text, (s) =>
              s.replace(new RegExp(`\\$\{\s*${n}\s*}`, "g"), "${arenaJvmLine(" + n + ")}")
               .replace(new RegExp(`\\$${n}(?![A-Za-z0-9_])`, "g"), "${arenaJvmLine(" + n + ")}"));
          }
        }
      }
    }
  }
  // Past the desugar this finds no opener left in practice; it stays for a use shape the
  // desugar's opener regexes do not reach, where the plain close insertion is still correct.
  if (usesUseDesugar || usesPrintWriter || usesFiles) for (const b of bodies) {
    if (b.name === CHECK_FILE) continue;
    b.body = closeUseBlocks(b.body);
  }
  // Parse sites rename onto the shadow throwers, so a bad parse throws the shadow NFE with the
  // JVM's message text and records the crash identity; a printed `.toInt(` never renames (the
  // walker treats literals as atoms). The numeric gate skips provably non-String receivers.
  if (usesExc) {
    const numericRecv = (recv: string): boolean => {
      if (/^(?:\d+(?:\.\d+)?|0x[0-9a-fA-F]+)(?:[eE][+-]?\d+)?[fFdDLl]?$/.test(recv)) return true;
      if (/^[A-Za-z_]\w*$/.test(recv)) {
        const decl = findDecl(bodies, recv);
        if (decl) {
          if (new RegExp(`(?:^|\\s)${recv}\\s*:\\s*(?:Double|Int|Long|Float|Short|Byte)\\b`).test(decl)) return true;
          if (/=\s*(?:\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|0x[0-9a-fA-F]+)\s*[fFdDLl]?\s*(?:$|[^\w."'])/.test(decl) && !/["']/.test(decl)) return true;
        }
        for (const b of bodies) {
          for (const l of b.body) {
            if (new RegExp(`\\bfun\\s+\\w+\\s*\\([^)]*\\b${recv}\\s*:\\s*(?:Double|Int|Long|Float|Short|Byte)\\b`).test(l.text)) return true;
          }
        }
      }
      return false;
    };
    for (const b of bodies) {
      if (b.name === CHECK_FILE) continue;
      for (const l of b.body) l.text = renameParseCalls(l.text, numericRecv);
    }
  }
  // Bracket reads rename onto the oob helpers, so an out-of-range read throws the shadow class
  // with the JVM's message and lands on the right catch arm. The keep callback is the `.get(`
  // gate's: a declared class instance or a receiver the decl chase cannot type stays untouched.
  if (usesExc) {
    // String-element lists take the String-declared throwing twin: the splice is an
    // if-expression, and a ref-typed then-branch (String bracket read) only merges with a
    // String-typed else arm (z20/z21/z22 pinned the pair). Primitive-element lists and
    // arrays keep the builder form, whose exception ref merges with a bottom-typed throw.
    // A USER-CLASS element cannot take the splice at an initializer: the if-merge of the
    // class-ref then-branch with the throw's bottom poisons the val's inferred type, and
    // every later member call on it dies with "cannot resolve receiver class for method
    // call" while property reads and toString() still resolve (zz108 W1/Q5, zz110 W4; the
    // same read stored into a var with a declared type survives, zz107 S1). Those
    // initializers split into a guard-throw line plus the untouched read (zz113 X2/Y1: the
    // guard-statement form compiles, member calls resolve, and the throw still carries the
    // JVM message through arenaOobList). The read texts key a skip set so the line-local
    // splice pass below leaves the already-guarded read alone.
    const guardedReads = new Set<string>();
    const classElemList = (recv: string): boolean => {
      const kind = sortElemType(bodies, recv, 0, null);
      return !!kind && "list" in kind && kind.list !== "String" &&
        !/^(?:Int|Long|Double|Float|Boolean|Char|Byte|Short|UByte|UShort|UInt|ULong)$/.test(kind.list);
    };
    for (const b of bodies) {
      if (b.name === CHECK_FILE) continue;
      const expanded: { text: string; line: number }[] = [];
      for (const l of b.body) {
        const m = /^(\s*(?:val|var)\s+[A-Za-z_]\w*\s*(?::\s*[A-Za-z_]\w*\s*)?=\s*)([A-Za-z_]\w*)\[([^\[\]]*)\]\s*$/.exec(l.text);
        if (m && classElemList(m[2])) {
          const indent = /^\s*/.exec(l.text)![0];
          expanded.push({ text: indent + `if (!(${m[3]} >= 0 && ${m[3]} < ${m[2]}.size)) throw arenaOobList(${m[3]}, ${m[2]}.size)`, line: l.line });
          guardedReads.add(l.text);
          expanded.push(l);
          continue;
        }
        expanded.push(l);
      }
      b.body = expanded;
    }
    const keepBracket = (recv: string, arg: string): string | null => {
      if (!arg.trim()) return null;
      const decl = findDecl(bodies, recv);
      if (decl) {
        const ctorM = new RegExp(`(?:^|\\s)${recv}\\s*[:=]\\s*([A-Za-z_][A-Za-z0-9_]*)\\s*[(<]`).exec(decl);
        if (ctorM && bodies.some((b) => b.body.some((l) => new RegExp(`\\bclass\\s+${ctorM[1]}\\b`).test(l.text)))) return null;
      }
      const kind = sortElemType(bodies, recv, 0, null);
      if (kind && "list" in kind) return kind.list === "String" ? "arenaOobListStr" : "arenaOobList";
      if (kind && "arr" in kind) return "arenaOobArray";
      return null;
    };
    for (const b of bodies) {
      if (b.name === CHECK_FILE) continue;
      for (const l of b.body) {
        if (guardedReads.has(l.text)) continue;
        l.text = renameBracketReads(l.text, keepBracket);
      }
    }
  }
  // The frame pairs: every statement that can lead to a throw pushes its JVM frame and pops it
  // on completion; only an uncaught throw keeps the stack, since every arm acks. The fixpoint
  // runs here, after the renames, so the renamed helper calls mark their scopes throwing.
  if (usesExc) {
    const throwing = throwingFixpoint(bodies);
    for (const b of bodies) {
      if (b.name === CHECK_FILE) continue;
      insertCrashFramePairs(b, throwing);
    }
  }
  // The preludes read and write files (stdin's text, the oob/eof markers, the exc crash markers
  // and frames), so the import they need goes through the same dedup set as the learner's own
  // imports: once, at the top, before any declaration. The JVM shims read and write files too
  // (Scanner over .stdin, PrintWriter's write-back, Files over paths).
  const usesShims = usesMath || usesScanner || usesSystemIn || usesPrintWriter || usesFiles || usesDeque || usesPaths || usesReadLines || usesRandom;
  if (usesGet || usesStdin || usesShims || usesExc) {
    const key = "import java.io.File";
    if (!seen.has(key)) {
      seen.add(key);
      importLines.push(key);
    }
  }
  // MATH_PRELUDE opens with its own kotlin.math imports; an import after the OOB/HASHCODE
  // prelude declarations is "unexpected token at top level" (module 45 items need both
  // preludes: arenaHashCode for `key.hashCode()` and abs for the hash lesson). The import
  // lines hoist into the same dedup block above, so a unit that needs both compiles.
  if (usesMath) for (const l of MATH_PRELUDE) {
    if (!l.startsWith("import ")) break;
    if (!seen.has(l)) {
      seen.add(l);
      importLines.push(l);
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
  if (usesGet || usesStdin || usesExc) for (const l of OOB_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  if (usesHashCode) for (const l of HASHCODE_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  if (usesEqualsIgnoreCase) for (const l of EQUALS_IGNORECASE_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  // The member-throw helpers: before every body so a class's throw sites can reach them.
  if (memberThrowClasses.size > 0) for (const l of memberThrowPreludeLines(memberThrowClasses)) {
    out.push(l);
    lineMap.push(null);
  }
  if (usesMapGetOrElse) for (const l of MAP_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  if (usesMapKeyNav) for (const l of MAP_KEY_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  if (doubleMapNames.size > 0) for (const l of DOUBLE_MAP_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  // The java.* shims (Collections.sort/Arrays.* lowering, Objects.hash) sit with the other
  // arena* preludes; their bodies reference only engine builtins. The File.printWriter helper
  // keeps its own prelude (see FILE_PRINTWRITER_PRELUDE) because its body needs the PrintWriter
  // shim class, which only injects on a PrintWriter site.
  if (usesJavaQualified) for (const l of JAVA_UTIL_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  if (usesObjectsHash) for (const l of OBJECTS_HASH_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  if (usesSortedSetOf) for (const l of SORTEDSET_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  // The JVM shims sit before every file body (same last-declaration-wins reasoning as the
  // others), each only when its call sites exist. Scanner's constructor overloads need the
  // Scanner first so its class precedes the one-line stdin helper that uses it.
  if (usesScanner) for (const l of SCANNER_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  if (usesScanner && usesSystemIn) for (const l of SCANNER_STDIN_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  // usesFilePrintWriter needs the PrintWriter shim class too: arenaFilePrintWriter builds one,
  // and the body itself never spells the bare ctor the plain detection keys on. The helper
  // prelude goes right after the class so the whole item stays one unit for the compiler.
  if (usesPrintWriter || usesFilePrintWriter) for (const l of PRINTWRITER_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  if (usesFilePrintWriter) for (const l of FILE_PRINTWRITER_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  // FILES_PRELUDE keeps its own IOException/NoSuchFileException classes even when the shadow
  // family fires: the renamed Arena* classes no longer collide with them. Only the two plain
  // NSFE throws route onto the shadow family's arenaThrowNoSuchFileException, which records
  // the JVM headline so a missing file no arm takes synthesizes the JVM's stderr and exit 1
  // (the learner's own IOException-typed arm renames onto ArenaIOException first, so the
  // builtin-typed twin arms spliceCatchTwins adds still resolve against these classes).
  if (usesFiles) {
    const filesLines = usesExc
      ? FILES_PRELUDE.map((l) => (l.includes("throw NoSuchFileException(path)") ? l.replace("throw NoSuchFileException(path)", "arenaThrowNoSuchFileException(path)") : l))
      : FILES_PRELUDE;
    for (const l of filesLines) {
      out.push(l);
      lineMap.push(null);
    }
  }
  // The shadow family goes after every shim class and before every file body, so a shadow
  // name in a throw site or catch arm resolves here instead of the builtin (last-declared-wins,
  // same reasoning as the other preludes). Its oob helpers call arenaAck, so the oob prelude
  // fires with it: the emission gate above includes usesExc for exactly that reason.
  if (usesExc) for (const l of EXC_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  if (usesDeque) for (const l of ARRAYDEQUE_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  if (usesRandom) for (const l of RANDOM_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  if (usesSort && sortKinds.size > 0) for (const l of sortPreludeLines(sortKinds)) {
    out.push(l);
    lineMap.push(null);
  }
  if (removeHelpers.size > 0) for (const l of removePreludeLines(removeHelpers)) {
    out.push(l);
    lineMap.push(null);
  }
  if (usesMath) for (const l of MATH_PRELUDE) {
    if (l.startsWith("import ")) continue;
    out.push(l);
    lineMap.push(null);
  }
  if (usesStdin) for (const l of STDIN_PRELUDE) {
    out.push(l);
    lineMap.push(null);
  }
  if (usesReadLines) for (const l of READLINES_PRELUDE) {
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
