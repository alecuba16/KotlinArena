# Kotlin engine research: compile/run Kotlin in the browser

Date: 2026-11-29. Context: KotlinArena is a fork of Java-Arena whose engine compiles and runs learner code fully in the browser with `javac.wasm` (OpenJDK javac transpiled to WebAssembly by TeaVM, via the teavm-javac project), a stripped `java.base` SDK bin, and a JVM-in-wasm runtime (Ristretto, theseus-rs). Question: what replaces that stack for Kotlin.

## Options considered

### 1. kotlinc transpiled to wasm with TeaVM (mirror of the current javac path)

kotlinc is a large JVM program; TeaVM itself documents that it compiles Kotlin-compiled bytecode, so transpiling the Kotlin compiler jar with TeaVM is conceivable. But no public prior art of kotlinc running in a browser exists; the teavm-javac project works because javac is a comparatively small, self-contained frontend over java.base. kotlinc depends on the Kotlin JVM backend, intellij-core analysis APIs and a big stdlib, so the wasm bundle would be several times javac.wasm and high risk. Not recommended as the first path.

### 2. Kotlin to JVM bytecode, reuse the existing Ristretto runner

kotlinc emits standard `.class` files targeting java.base plus `kotlin-stdlib`. The existing runner (`runner.core*.wasm` + stripped `java.base`) could run Kotlin-compiled classes nearly unchanged: only kotlin-stdlib classes need to be present in the runtime image (the engine already packs JUnit and JavaFX bins the same way, `engine/libraries/build.mjs`). The missing piece is still the in-browser compiler (option 1's risk), but the run side is basically free. This is the natural architecture IF a wasm kotlinc ever lands: same shape as today (compiler wasm + libraries bin + existing runner).

### 3. Kotlin/JS

Kotlin compiles to JS with `kotlin-js-store`/kotlinc-js, but the compiler is still a JVM program, so it does not give an in-browser compiler for free. Grading stdout from Kotlin/JS is awkward (console capture, exceptions as JS). Weaker fit for the grader architecture (which reads program output and windows).

### 4. Kotlin/Wasm (Kotlin 2.x WasmGC target)

Same problem: great target for learner programs, but does not provide a browser-resident compiler. Needs the compile step somewhere; remote compile violates the site's fully-in-browser principle.

### 5. minikotlin (https://minikotlin.run)

A Kotlin compiler written from scratch in C, compiled to WASM itself, that compiles `.kt` source to WASM-GC entirely in the browser tab. No JVM, no server, 0 runtime deps. Supports a substantial Kotlin subset: classes/inheritance, interfaces with defaults, data classes, enums, sealed + exhaustive when, smart casts, null safety, generics, operator overloading, extensions, coroutines, hand-written stdlib (String/Char, list higher-order functions, kotlin.math, scope functions). 657 frontend tests, 366 end-to-end tests. This is the only existing fully-client-side Kotlin compiler found.

Risks: it is a subset, not full Kotlin (no Java interop, no reflection, no JavaFX); the MOOC's GUI modules would need a Kotlin-facing practice GUI API instead of the current JavaFX-practice classes; maturity and maintenance are single-author.

## Recommendation

Two-track:

- Primary for the site's architecture: minikotlin-style fully-in-tab compile-to-WasmGC. Either adopt minikotlin (license to be checked; single author) or keep it as proof of feasibility for a from-scratch frontend. It removes the JVM runner entirely; grader integration would read wasm output streams.
- Pragmatic fallback: keep the existing Ristretto runner unchanged, pack kotlin-stdlib as another libraries bin (pattern already exists for JUnit/JavaFX), and get a wasm kotlinc working via TeaVM. High effort, unknown feasibility, but the run side reuses everything.

Decision needed before GUI modules' code blocks are finalized: with minikotlin there is no JVM, so the JavaFX-practice approach cannot carry over; a wasm-side drawing/event API must be designed.

Sources:
- minikotlin: https://minikotlin.run/
- Kotlin/Wasm docs: https://kotlinlang.org/docs/wasm-overview.html
- TeaVM front page (Kotlin/Scala bytecode supported as input): https://teavm.org/
- engine/SOURCES.md (current engine build provenance)