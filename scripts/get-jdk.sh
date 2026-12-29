#!/usr/bin/env bash
# Prints the path of Java Arena's reference JDK, Eclipse Temurin 21.0.10+7, the build the
# engine's class library comes from, downloading it first (SHA-256 checked) if needed. CI, the
# fidelity scripts and the engine builds all use this one JDK, so expected outputs, the
# compiler's platform classes and the runner's class library come from the same build.
# The build is the one for this host: Linux x64 in CI, or the same Temurin for macOS, which
# unpacks into jdk-<version>/Contents/Home. Anywhere else, set JAVA_HOME to a JDK 21.
# Cache folder: ARENA_JDK_CACHE (default ~/.cache/java-arena).
set -euo pipefail
VERSION=21.0.10+7
BASE_URL="https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.10%2B7"
HOST="$(uname -s | tr '[:upper:]' '[:lower:]')-$(uname -m)"
case "$HOST" in
  linux-x86_64)
    FILE=OpenJDK21U-jdk_x64_linux_hotspot_21.0.10_7.tar.gz
    SHA256=ea3b9bd464d6dd253e9a7accf59f7ccd2a36e4aa69640b7251e3370caef896a4
    ;;
  darwin-arm64)
    FILE=OpenJDK21U-jdk_aarch64_mac_hotspot_21.0.10_7.tar.gz
    SHA256=01ca390455216ca27bdddf8cfad51aaedb4f90e1e23aad9bfd9e90caaa2c5f1b
    ;;
  darwin-x86_64)
    FILE=OpenJDK21U-jdk_x64_mac_hotspot_21.0.10_7.tar.gz
    SHA256=7484d5d4cdb02fc17a842ab86ddac2524a0365066659c46b2e258c64152379cd
    ;;
  *)
    echo "get-jdk.sh: no Temurin $VERSION tarball for $HOST; set JAVA_HOME to a JDK 21." >&2
    exit 1
    ;;
esac
URL="$BASE_URL/$FILE"
DIR=${ARENA_JDK_CACHE:-$HOME/.cache/java-arena}
JDK="$DIR/jdk-$VERSION"

# The Java home inside a folder, when its java starts on this host: a cached build for another
# platform (an ELF build on a Mac, say) is there, but its java doesn't start.
java_home_of() {
  if [ -x "$1/bin/java" ] && "$1/bin/java" -version >/dev/null 2>&1; then
    echo "$1"
  elif [ -x "$1/Contents/Home/bin/java" ] && "$1/Contents/Home/bin/java" -version >/dev/null 2>&1; then
    echo "$1/Contents/Home"
  fi
}

for CANDIDATE in "$JDK" "$JDK-$HOST"; do
  HOME_DIR=$(java_home_of "$CANDIDATE" || true)
  if [ -n "$HOME_DIR" ]; then echo "$HOME_DIR"; exit 0; fi
done

mkdir -p "$DIR"
# Unpacked away from the cache folders first, so a failure leaves no half-written JDK behind.
UNPACK="$DIR/.unpack-$VERSION-$$"
rm -rf "$UNPACK"
mkdir -p "$UNPACK"
curl -fsSL --retry 3 -o "$UNPACK/$FILE" "$URL"
if command -v sha256sum >/dev/null 2>&1; then
  echo "$SHA256  $UNPACK/$FILE" | sha256sum -c - >&2
else
  echo "$SHA256  $UNPACK/$FILE" | shasum -a 256 -c - >&2
fi
tar -xzf "$UNPACK/$FILE" -C "$UNPACK"
rm -f "$UNPACK/$FILE"
# Another host's build under the plain name: this host's goes beside it as jdk-<version>-<host>.
DEST="$JDK"
if [ -e "$DEST" ]; then DEST="$JDK-$HOST"; fi
rm -rf "$DEST"
mv "$UNPACK/jdk-$VERSION" "$DEST"
rm -rf "$UNPACK"
HOME_DIR=$(java_home_of "$DEST" || true)
if [ -z "$HOME_DIR" ]; then
  echo "get-jdk.sh: $DEST has no java that starts on $HOST; set JAVA_HOME to a JDK 21." >&2
  exit 1
fi
echo "$HOME_DIR"
