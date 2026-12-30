#!/bin/sh
set -eu
cd "$(dirname "$0")"
export TMPDIR="$PWD/build-host" CLANG_MODULE_CACHE_PATH="$PWD/.cache/clang"
mkdir -p "$TMPDIR" "$CLANG_MODULE_CACHE_PATH"
cc -std=c11 -Wall -Wextra -Werror -Imain main/main.c main/gate.c tests/test.c -o build-host/test
./build-host/test
