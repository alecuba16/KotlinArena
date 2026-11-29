// Pure helpers shared by the browser grader and the Node content build (scripts/build-content.mjs).
import { baseName, declaredPackage } from "./files.js";

/** Blanks in fill-in templates look like [[answer]] or [[answer‖alt1‖alt2]] (U+2016 separates accepted alternatives). */
export const BLANK_RE = /\[\[(?!\[)(.*?)\]\]/g;

/** Split a fill template into text parts and blank answers. */
export function parseTemplate(template) {
  const parts = [];
  const blanks = [];
  let last = 0;
  for (const m of template.matchAll(BLANK_RE)) {
    parts.push(template.slice(last, m.index));
    const alts = m[1].split("‖");
    blanks.push({ answer: alts[0], accept: alts });
    last = m.index + m[0].length;
  }
  parts.push(template.slice(last));
  return { parts, blanks };
}

/** Rebuild source from a template and the learner's blank values. */
export function fillTemplate(template, values) {
  const { parts } = parseTemplate(template);
  let out = parts[0];
  for (let i = 1; i < parts.length; i++) out += (values[i - 1] ?? "") + parts[i];
  return out;
}

/** The reference solution of a fill template (the first alternative of each blank). */
export function templateSolution(template) {
  const { blanks } = parseTemplate(template);
  return fillTemplate(template, blanks.map((b) => b.answer));
}

/** Whether a typed blank matches one of its accepted answers (spaces don't matter). */
export function blankMatches(blank, value) {
  const squash = (s) => s.replace(/\s+/g, "");
  return blank.accept.some((a) => squash(a) === squash(value ?? ""));
}

/**
 * Normalise program output for comparison: unify line endings, drop spaces at line ends and
 * blank lines at the very end. Everything else (capitals, spaces inside lines) must match.
 */
export function normalizeOutput(s) {
  return s
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/\n+$/, "");
}

/** Blanks one string literal, which starts at src[i] with a quote: what a ${...} template in it
 * interpolates stays as code, and so do templates in a string inside that code, and so on. The
 * literal's own text becomes blanks (newlines stay, for line numbers). Returns the blanked text and
 * the index just past the closing quote, or at the line's end when the string never closes. */
function blankStringLiteral(src, i, n) {
  const c = src[i];
  const triple = c === '"' && src.startsWith('"""', i);
  let out = triple ? '"""' : c;
  let j = i + (triple ? 3 : 1);
  let depth = 0;
  while (j < n) {
    if (depth === 0) {
      const endsHere = triple ? src.startsWith('"""', j) : src[j] === c;
      if (endsHere) return [out + (triple ? '"""' : c), j + (triple ? 3 : 1)];
      if (!triple && src[j] === "\n") return [out, j];
      if (!triple && src[j] === "\\") {
        out += " ";
        j += 2;
      } else if (src[j] === "$" && src[j + 1] === "{") {
        depth = 1;
        out += "${";
        j += 2;
      } else {
        out += src[j] === "\n" ? "\n" : " ";
        j++;
      }
    } else if (src[j] === '"' || src[j] === "'") {
      const [nested, stop] = blankStringLiteral(src, j, n);
      out += nested;
      j = stop;
    } else if (src[j] === "{" || src[j] === "}") {
      depth += src[j] === "{" ? 1 : -1;
      out += src[j];
      j++;
    } else {
      out += src[j];
      j++;
    }
  }
  return [out, j];
}

/** Comments and string literals with their contents removed, so require/forbid rules and style
 * checks look at code only, not at words inside a string. Line breaks are kept, so line numbers
 * stay the same. What a Kotlin ${...} template interpolates is code, and stays (see
 * blankStringLiteral); Java content has no templates, so it is unaffected. */
export function stripForRules(src) {
  let out = "";
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const next = src[i + 1];
    if (c === "/" && next === "/") {
      while (i < n && src[i] !== "\n") i++;
      out += " ";
    } else if (c === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end < 0 ? n : end + 2;
      out += " " + src.slice(i, stop).replace(/[^\n]/g, "");
      i = stop;
    } else if (c === '"' || c === "'") {
      const [blanked, stop] = blankStringLiteral(src, i, n);
      out += blanked;
      i = stop;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/**
 * Checks require/forbid rules. A rule is { pattern, flags?, message, min?, max?, raw? }: a require
 * rule needs at least one match (or between min and max matches when either is given); a forbid
 * rule needs none. Patterns see the code without comments and with empty strings, unless `raw` is
 * set (for rules about comments or string contents). Returns the messages of the rules that fail.
 */
export function checkRules(src, require = [], forbid = []) {
  const code = stripForRules(src);
  const count = (r) => [...(r.raw ? src : code).matchAll(new RegExp(r.pattern, "g" + (r.flags ?? "").replace("g", "")))].length;
  const problems = [];
  for (const r of require) {
    const k = count(r);
    const ok = r.min == null && r.max == null ? k > 0 : k >= (r.min ?? 0) && k <= (r.max ?? Infinity);
    if (!ok) problems.push(r.message);
  }
  for (const r of forbid) if (count(r) > 0) problems.push(r.message);
  return problems;
}

/** A complete program around statements, for ```java main examples in lessons. */
export function mainProgram(statements, imports = "") {
  const body = statements
    .replace(/\s+$/, "")
    .split("\n")
    .map((l) => (l ? "        " + l : l))
    .join("\n");
  return `${imports}public class Main {\n    public static void main(String[] args) {\n${body}\n    }\n}\n`;
}

/** The same for Kotlin lessons: the statements are the body of a top-level fun main (no wrapper class). */
export function kotlinMainProgram(statements, imports = "") {
  const body = statements
    .replace(/\s+$/, "")
    .split("\n")
    .map((l) => (l ? "    " + l : l))
    .join("\n");
  return `${imports}fun main() {\n${body}\n}\n`;
}

/** The hidden class that calls the learner's methods in tests with a `call`. */
export const CHECK_CLASS = "ArenaCheck";
export const CHECK_FILE = "ArenaCheck.kt";

// Names the check program itself uses (and System, which every test's code does), which an import
// of a learner's class must not take over.
const CHECK_NAMES = new Set(["Main", CHECK_CLASS, "String", "Throwable", "RuntimeException", "SuppressWarnings", "System"]);

/**
 * Imports that let a test's code name the learner's classes in packages by their simple names, as
 * Main would after importing them: `import library.domain.Book;` for each public class of a file with
 * a package line (a single-type import each, so nothing is ambiguous). A name that two packages
 * share, or that a class in no package also has, gets no import: a test names such a class in full
 * (`new library.domain.Book(...)`). A program without packages gets none.
 */
export function checkImports(files = []) {
  const inNoPackage = new Set();
  const found = new Map();
  for (const f of files) {
    const code = stripForRules(String(f.text));
    const pkg = declaredPackage(code);
    if (pkg === "") for (const m of code.matchAll(/\b(?:class|interface|enum|record)\s+([A-Za-z_$][\w$]*)/g)) inNoPackage.add(m[1]);
    const name = baseName(f.path).replace(/\.(?:java|kt)$/, "");
    if (!pkg || !new RegExp(`\\b(?:(?:public|final|abstract|sealed|non-sealed|strictfp|open|data|value|inner)\\s+)*(?:class|interface|object|enum\\s+class|record)\\s+${name.replace(/\$/g, "\\$")}\\b`).test(code)) continue;
    found.set(name, found.has(name) ? null : `${pkg}.${name}`);
  }
  return [...found].filter(([name, full]) => full && !inNoPackage.has(name) && !CHECK_NAMES.has(name)).map(([, full]) => `import ${full};`);
}

/**
 * The same check for the minikotlin engine (kotlin-engine flag): a program's wasm exports its
 * top-level functions by name and takes no arguments from the host (a `fun main(args)` is a
 * TypeError at the JS boundary, probed in abi/m3-check-probe.mjs), so the entry is a top-level
 * `fun arenaCheckRun()` of this file and the test's number crosses through `.arena/args.txt` in
 * the VFS (readText: readLines() is unsupported by the runtime glue, probed in abi/m3-fileargs.mjs).
 * A test without a call runs the learner's own main, as the Java version's Main fallback does.
 */
export function kotlinCheckSource(tests, files = []) {
  const lines = ["import java.io.File", ...checkImports(files).map((i) => i.replace(/;$/, "")), "", "fun arenaCheckRun() {", '    val n = File(".arena/args.txt").readText()', "    when (n) {"];
  const ranges = [];
  const mainCall = files.some((f) => /^fun main\s*\(\s*\)\s*\{/m.test(String(f.text ?? ""))) ? "main()" : files.some((f) => /^fun main\s*\(/m.test(String(f.text ?? ""))) ? "main(args)" : "Main.main(args)";
  tests.forEach((t, i) => {
    lines.push(`        "${i}" -> {`);
    const from = lines.length + 1;
    const body = t.call == null ? mainCall : String(t.call).replace(/\s+$/, "");
    for (const l of body.split("\n")) lines.push(l ? "            " + l : l);
    ranges.push({ from, to: lines.length });
    lines.push("        }");
  });
  lines.push("        else -> {", "        }", "    }", "}", "");
  return { text: lines.join("\n"), ranges };
}

/**
 * The check program for a challenge whose tests call methods: `ArenaCheck extends Main`, so a call
 * reads exactly as it would inside Main (`printStars(3);`). It runs with the test's number as its
 * only argument; a test without a call runs Main's own main method. An exception from the
 * learner's code, checked or not, leaves unchanged, as it would from Main itself. `files` are the
 * learner's files, whose classes in packages are imported (see checkImports). Returns the
 * source and, for each test, the lines its code is on (to tell which call a compile error
 * belongs to).
 */
export function checkSource(tests, files = []) {
  // java.util.* lets a test's code use ArrayList, Arrays and friends as a learner's code would; an
  // on-demand import never clashes with the learner's own classes (theirs win).
  // A JVM entry point must be static, so the check class's main sits in its companion object
  // (@JvmStatic): `java ArenaCheck` runs it as it ran the Java version. The test bodies don't go
  // there: inside the companion, a bare `main()` would be the companion's own main, so they sit in
  // a top-level function of this file (a name a learner's code never declares), where a bare call
  // reaches the learner's top-level declarations (K2 sees those across files, but not another
  // file's MainKt facade class).
  const lines = ["import java.util.*", ...checkImports(files).map((i) => i.replace(/;$/, "")), "", "fun arenaCheckRun(args: Array<String>) {", "    when (args[0]) {"];
  const ranges = [];
  // The program's entry point: a top-level fun main is called as a function (K2 can't see another
  // file's MainKt facade class until it's compiled), with or without an args parameter as declared.
  // Any file may hold it (a multi-file program's Main.kt need not be the first file).
  const mainCall = files.some((f) => /^fun main\s*\(\s*\)\s*\{/m.test(String(f.text ?? ""))) ? "main()" : files.some((f) => /^fun main\s*\(/m.test(String(f.text ?? ""))) ? "main(args)" : "Main.main(args)";
  tests.forEach((t, i) => {
    lines.push(`        "${i}" -> {`);
    const from = lines.length + 1;
    const body = t.call == null ? mainCall : String(t.call).replace(/\s+$/, "");
    for (const l of body.split("\n")) lines.push(l ? "            " + l : l);
    ranges.push({ from, to: lines.length });
    lines.push("        }");
  });
  lines.push(
    "        else -> {",
    "        }",
    "    }",
    "}",
    "",
    `class ${CHECK_CLASS} {`,
    "    companion object {",
    "        @JvmStatic",
    "        fun main(args: Array<String>) {",
    "            arenaCheckRun(args)",
    "        }",
    "    }",
    "}",
    "",
  );
  return { text: lines.join("\n"), ranges };
}
