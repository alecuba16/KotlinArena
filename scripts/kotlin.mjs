// The Kotlin compiler distribution for scripts that compile lesson programs: scripts/get-kotlin.sh
// downloads and caches it (the official self-contained zip, whose kotlinc/lib/*.jar is the whole
// compiler); Homebrew's same-version Kotlin is a local fallback. The paths: KOTLIN_CP is the one
// -cp entry that runs the embeddable compiler (scripts/content/KotlinCompile.java), STDLIB_JAR the
// pinned kotlin-stdlib every compiled program needs on its run class path.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const BREW_KOTLIN = "/opt/homebrew/Cellar/kotlin/2.4.21/libexec";
const marker = (home) => existsSync(join(home, "lib", "kotlin-compiler.jar"));

/** The Kotlin home: the folder scripts/get-kotlin.sh prints, or Homebrew's on a dev machine. Exits when neither is there. */
export function kotlinHome(root) {
  const r = spawnSync("bash", [join(root, "scripts", "get-kotlin.sh")], { encoding: "utf8", maxBuffer: 1 << 20 });
  if (r.status === 0 && r.stdout.trim() && marker(r.stdout.trim())) return r.stdout.trim();
  if (marker(BREW_KOTLIN)) return BREW_KOTLIN;
  console.error(`kotlin: 2.4.21 not found (scripts/get-kotlin.sh: ${r.status ?? "?"} ${(r.stderr || "").trim()}).`);
  process.exit(1);
}

/** The compiler class path (one glob entry) and the pinned stdlib jar for the home `kotlinHome()` returns. */
export function kotlinPaths(root) {
  const lib = join(kotlinHome(root), "lib");
  return { KOTLIN_CP: join(lib, "*"), STDLIB_JAR: join(lib, "kotlin-stdlib.jar") };
}