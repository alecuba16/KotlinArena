// Per-module engine routing. The "kotlin-engine" flag alone no longer switches the whole site to
// minikotlin: with the flag on, only the modules whose ids are in routing.json compile and run
// with it; modules outside the list, and the flag off, keep javac. Every module's lessons are
// Kotlin now, so the list holds all 59 ids; it stays a JSON file so the e2e suite (a plain .mjs,
// no TypeScript) reads the same list instead of a second copy drifting away. Modules the
// conformance audit marked engine-blocked still route here: their failures are honest compile
// errors, the GUI guard, or the compile timeout instead of javac's noise on Kotlin code.
import ids from "./routing.json";

/** The module ids whose lessons use minikotlin while the kotlin-engine flag is on. */
export const KOTLIN_FLIPPED_MODULES: ReadonlySet<string> = new Set(ids);

/** Whether a module compiles with minikotlin: the flag must be on and the module must be flipped. */
export function kotlinEngineFor(moduleId: string | null | undefined, flagOn: boolean): boolean {
  return flagOn && !!moduleId && KOTLIN_FLIPPED_MODULES.has(moduleId);
}