#!/usr/bin/env bash
# Prints the folder of Kotlin's compiler distribution for the content build
# (scripts/build-content.mjs), downloading it first if needed: the official self-contained
# kotlin-compiler-<version>.zip release (its kotlinc/lib/*.jar is the whole compiler, the
# same jars the kotlinc command runs with), SHA-256 checked. CI, the content build and any
# local machine all use one Kotlin build. Cache folder: ARENA_KOTLIN_CACHE (default
# ~/.cache/java-arena, next to the reference JDK).
set -euo pipefail
VERSION=2.4.21
ZIP_URL="https://github.com/JetBrains/kotlin/releases/download/v$VERSION/kotlin-compiler-$VERSION.zip"
ZIP_SHA256=7cc140e76daf416a0424a5557f99afd7ca89ebd463ea1101261e3e01c33e75cd
DIR=${ARENA_KOTLIN_CACHE:-$HOME/.cache/java-arena}
KOTLIN="$DIR/kotlin-$VERSION"
if [ ! -d "$KOTLIN/kotlinc/lib" ]; then
  mkdir -p "$DIR"
  if [ ! -f "$DIR/kotlin-compiler-$VERSION.zip" ] || ! echo "$ZIP_SHA256  $DIR/kotlin-compiler-$VERSION.zip" | sha256sum -c - >/dev/null 2>&1; then
    curl -fsSL --retry 3 -o "$DIR/kotlin-compiler-$VERSION.zip" "$ZIP_URL"
    echo "$ZIP_SHA256  $DIR/kotlin-compiler-$VERSION.zip" | sha256sum -c - >&2
  fi
  unzip -q -o "$DIR/kotlin-compiler-$VERSION.zip" -d "$KOTLIN"
fi
echo "$KOTLIN/kotlinc"