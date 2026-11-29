// Friendly sentences for the minikotlin engine (kotlin-engine flag). javac's rule table in
// friendly.ts keys on javac diagnostic codes and JVM stack traces; minikotlin reports neither.
// Its messages are plain strings (catalogued in abi/m4-catalog.mjs on the vendored 0.1.0 build),
// and semantic errors carry line 0 col 0, so a sentence must not promise a line unless the
// diagnostic has one (parser errors do: "expected '}' for block end" came with a real line).
import type { Diagnostic } from "./types";

type MiniRule = {
  when: RegExp;
  explain: (d: Diagnostic) => string | null;
};

const nameAfter = (m: RegExpMatchArray | null) => (m ? m[1] : null);

/** The line as a sentence part, only when the engine actually reported one (grade.ts prints it too). */
function atLine(d: Diagnostic): string {
  return d.line > 0 ? ` Line ${d.line} of your program is where it stopped making sense.` : "";
}

const RULES: MiniRule[] = [
  {
    when: /^unresolved identifier '([^']+)'/,
    explain: (d) => {
      const name = nameAfter(/^unresolved identifier '([^']+)'/.exec(d.message));
      return `The compiler doesn't know the name ${name}. Check its spelling, and that it's declared before you use it (a variable, function or class you wrote, with no typo).${atLine(d)}`;
    },
  },
  {
    when: /^callee '([^']+)' is not a function or class/,
    explain: (d) => {
      const name = nameAfter(/^callee '([^']+)' is not a function or class/.exec(d.message));
      return `You tried to call ${name} like a function or use it like a class, but the compiler can't find anything callable with that name.${atLine(d)}`;
    },
  },
  {
    when: /^expected '}' for block end/,
    explain: (d) => `A block was opened with { but never closed with }. Count your braces: every { needs its own }, and they pair inside-out.${atLine(d)}`,
  },
  {
    when: /^expected '\)' for call/,
    explain: (d) => `A call's parentheses don't match: you opened ( but the compiler couldn't find the closing ).${atLine(d)}`,
  },
  {
    when: /^expected expression/,
    explain: (d) => `The compiler expected a value here and found none. Look for something left out or half-written: an empty pair of parentheses, a missing value after a comma or an operator.${atLine(d)}`,
  },
  {
    when: /^redeclaration: top-level (class|val|fun) '([^']+)'/,
    explain: (d) => {
      const m = /^redeclaration: top-level (class|val|fun) '([^']+)'/.exec(d.message);
      const kind = m ? (m[1] === "class" ? "class" : m[1] === "val" ? "variable" : "function") : "name";
      const name = m ? m[2] : "it";
      return `You declared the ${kind} ${name} more than once at the top level. Give one of them a different name, or delete the extra declaration.${atLine(d)}`;
    },
  },
  {
    when: /^for-loop iterable must be a range, List, or Set/,
    explain: (d) => `What comes after "in" in a for loop must be a range (like 1..10), a List, or a Set. A single number doesn't work: write a range, for example "for (i in 1..n)".${atLine(d)}`,
  },
  {
    when: /^expected identifier for property name|^expected identifier for class name/,
    explain: (d) => `You used a word the language keeps for itself where a name was needed. Names of variables, functions and classes can't be keywords like class, fun or val.${atLine(d)}`,
  },
  {
    when: /^WASM emit failed/,
    explain: () => `Two things ended up with the same name in a way the Kotlin engine can't compile. Check that you don't declare the same function (with the same parameters) twice.`,
  },
  {
    when: /^source exceeds the token limit/,
    explain: () => `Your program is too large for the browser's Kotlin engine. Split it into smaller files or remove what you don't need.`,
  },
  {
    when: /^cannot resolve receiver class for method call/,
    explain: (d) => `You called a method on something, but what comes before the dot isn't a value the compiler knows with that method. Check what the dot is attached to.${atLine(d)}`,
  },
];

/** A sentence about a minikotlin diagnostic, or null when no rule fits (the raw message then stands alone). */
export function explainMini(d: Diagnostic): string | null {
  if (d.code !== "minikotlin") return null;
  if (!d.message.trim()) return `The compiler gave up without a message; your program may be too large for the browser's Kotlin engine. Try making it smaller.`;
  for (const r of RULES) {
    if (!r.when.test(d.message)) continue;
    const note = r.explain(d);
    if (note != null) return note;
  }
  return null;
}