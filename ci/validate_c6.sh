#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
export PYTHONDONTWRITEBYTECODE=1 TMPDIR="$PWD/build-host"
mkdir -p "$TMPDIR"
root=${MQDR_BUILD_ROOT:-build-validate-c6}
skip=no
case "${1:-}" in
  --skip-build) skip=yes; echo "SKIP C6 compilation"; shift ;;
  --help|-h) echo "Usage: sh ci/validate_c6.sh [--skip-build [BUILD_ROOT]]"; exit 0 ;;
  "") ;;
  *) echo "Unknown option: $1" >&2; exit 2 ;;
esac
if [ "$#" -gt 1 ]; then exit 2; fi
if [ "$#" = 1 ]; then root=$1; fi
if [ "$skip" = no ]; then
  (
    # Worktrees on exFAT cannot symlink the local SDK and toolchain.
    if [ -n "${MQDR_SDK_ROOT:-}" ] && [ ! -d .tools/py ]; then
      base=$(cd "$MQDR_SDK_ROOT" && pwd)
      export IDF_PATH="$base/.sdk/idf" IDF_TOOLS_PATH="$base/.tools" IDF_SKIP_CHECK_SUBMODULES=1
      export PYTHONPATH="$IDF_TOOLS_PATH/py:$IDF_TOOLS_PATH/esptool-5.7.0"
      mkdir -p "$TMPDIR/c6-bin"
      printf '%s\n' '#!/bin/sh' 'exec python3.13 "$@"' > "$TMPDIR/c6-bin/python"
      chmod +x "$TMPDIR/c6-bin/python"
      export PATH="$TMPDIR/c6-bin:$IDF_TOOLS_PATH/riscv32-esp-elf/bin:$IDF_TOOLS_PATH/py/cmake/data/bin:$IDF_TOOLS_PATH/py/bin:$PATH"
    fi
    export MQDR_BUILD_ROOT="$root"
    for mode in unified service; do
      sh bridge/build.sh esp32c6 "$mode"
    done
  )
fi
exec python3 -B ci/validate_c6.py "$root"
