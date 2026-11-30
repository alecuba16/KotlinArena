// Per-module engine routing. The "kotlin-engine" flag alone no longer switches the whole site to
// minikotlin: with the flag on, only the modules whose ids are in routing.json (the ones the
// minikotlin conformance audit cleared) compile and run with it; every other module, and the flag
// off, keeps javac. The ids are in a JSON file so the e2e suite (a plain .mjs, no TypeScript) can
// read the same list instead of a second copy drifting away.
import ids from "./routing.json";

/** The module ids whose lessons use minikotlin while the kotlin-engine flag is on. */
export const KOTLIN_FLIPPED_MODULES: ReadonlySet<string> = new Set(ids);

/** Whether a module compiles with minikotlin: the flag must be on and the module must be flipped. */
export function kotlinEngineFor(moduleId: string | null | undefined, flagOn: boolean): boolean {
  return flagOn && !!moduleId && KOTLIN_FLIPPED_MODULES.has(moduleId);
}