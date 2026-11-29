# Java -> Kotlin content migration plan

Source of truth: the Java-Arena fork at the repo root. All content is rewritten in place, module by module. Nothing is added or removed: same structure, same step ids, same challenge counts, same YAML schema.

## Content inventory

- `content/modules/*.yaml` — 59 modules, numbered 01-59, ~139k lines total. Each has steps with `text` (markdown with fenced ```java run blocks and ```output blocks), `fill`, and `solution` plus challenges and hints.
- `content/drills/*.yaml` — 61 drill files, ~21k lines. Each drill: prompt, code, tests, solution.
- `content/course.yaml` (591 lines), `content/topics.yaml` (1627 lines), `content/placement.yaml`, `content/pro-track.yaml`, `content/projects/` — prose and code that mention Java.

## Translation rules

Keep: all YAML keys, ids, slugs, structure, challenge/test counts, expected-output shape.
Translate: lesson prose (Java -> Kotlin terminology), every code block to idiomatic Kotlin, expected outputs adjusted only where Kotlin output differs.

Kotlin idioms:
- `fun main() { ... }` replaces `public class Main { public static void main(String[] args) { ... } }`. Kotlin files don't need a wrapping class; mention that in module 01's text.
- `println("...")` / `print(...")` top-level.
- `var`/`val` instead of declared types; string templates `"$name"` / `"${a + b}"` instead of concatenation.
- `readLine()` or `Scanner`/`readln()` per what the engine supports (check engine notes before choosing; stay consistent across modules).
- Collections: `mutableListOf`, `listOf`, `MutableMap`/`mapOf`, ranges `1..n`, `for (i in 1..n)`.
- Classes: primary constructors, `init`, no `new`, properties instead of getters/setters, `override val`, `data class` for records module (56) and equals/hashcode (32), `sealed`/`when` for module 58, `object` for singletons.
- Generic prose: "compiler" stays, "JVM" stays where true, "javac" -> "the Kotlin compiler".

## Blocks (worker assignment)

Each block = disjoint module files plus its matching drill file(s). Worker edits only its files, then runs `node scripts/build-content.mjs` as proof, and reports outcome.

1. Block A — modules 01-08 (printing, reading-input, variables, calculating, conditionals, boolean-logic, problem-patterns, loops) + drills: printing, reading-input, variables, calculating, conditionals, boolean-logic, problem-patterns, loops (if present)
2. Block B — modules 09-16 (for-loops, methods, return-values, debugging, lists, list-methods, arrays, strings) + matching drills
3. Block C — modules 17-24 (classes, object-methods, lists-of-objects, reading-files, class-design, references, object-interaction, objects-with-lists) + matching drills
4. Block D — modules 25-32 (text-ui, unit-testing, paradigms, sorting-searching, larger-programs, recap, hash-maps, equals-hashcode) + matching drills
5. Block E — modules 33-40 (grouping, inheritance, interfaces, polymorphism, streams, sorting-objects, useful-techniques, class-diagrams) + matching drills
6. Block F — modules 41-47 (packages, exceptions, writing-files, generics, list-and-map-internals, randomness, multidimensional-arrays) + matching drills
7. Block G — modules 48-53 (gui-basics, gui-events, gui-views, charts, drawing-and-images, asteroids) + matching drills — GUI modules depend on the JavaFX-practice engine; coordinate with engine research before deep translation
8. Block H — modules 54-59 (libraries-and-tools, recursion, records, switch-and-text, sealed-and-patterns, linked-structures) + matching drills
9. Block I — course.yaml, topics.yaml, placement.yaml, pro-track.yaml, projects/
10. Deep check — after blocks land: full `node scripts/build-content.mjs`, spot-check outputs, no leftover `public class Main` / `System.out` in content/

## Engine dependency

GUI modules (48-53) and any drill using JavaFX must wait on the engine research outcome (how Kotlin compiles/runs in the browser) before their code blocks are finalized. Non-GUI blocks can start now; their code shape (plain main, collections, classes) is engine-independent as long as stdout is captured the same way.

## Proof commands per block

IMPORTANT dependency: `scripts/build-content.mjs` compiles every ```java run/main/error block with the reference JDK, so translated Kotlin code FAILS the current build. Until the pipeline gains a Kotlin checker (see kotlin-engine-research.md), per-block proof is:

- `node -e "require('yaml').parse(...)"` or any YAML parse: file still valid YAML, same step/challenge counts
- `grep -rn "System.out.println\|public class Main" content/<block files>` returns nothing
- keep the fence language as ```java for now: the app's renderer keys on it (scripts/build-content.mjs:553). A ```kotlin fence needs renderer changes; that is coordinator's call, not per-block.

Full `node scripts/build-content.mjs` only valid once engine work lands.

## Status

- Pilot done: content/modules/01-printing.yaml translated to idiomatic Kotlin (top-level fun main, println, no semicolons), same ids/slugs/challenge counts, zero leftover Java strings. Use it as the reference example for every other block.
- Blocks B-H and I pending: ~140k lines remaining. Worker spawn from this lane was blocked (recursive spawning disabled), so the coordinator must spawn block workers directly.