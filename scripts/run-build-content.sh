#!/usr/bin/env bash
# Wrapper: run build-content.mjs with the Homebrew JDK 21 the content build requires.
# The agent tool-shell has no JAVA_HOME set, and get-jdk.sh downloads a Linux x64 build,
# which does not run on this Mac. This wrapper supplies the local mac JDK 21 instead.
cd "$(dirname "$0")/.." || exit 1
JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
export JAVA_HOME
exec node scripts/build-content.mjs "$@"