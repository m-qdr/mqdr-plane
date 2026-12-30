#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
sh test.sh
repo=.cache/ChiplessLRS
rev=4bc68f3bd149d2d458c58d5184c8b6714aebbc8f
if [ ! -d "$repo" ]; then
    git init "$repo"
    git -C "$repo" fetch --depth 1 https://github.com/HoarderSam/ChiplessLRS.git "$rev"
    git -C "$repo" checkout --detach "$rev"
fi
test "$(git -C "$repo" rev-parse HEAD)" = "$rev"
src="$repo/esp-sdr-main/main"
for file in families/c5_c6_c61/receiver.c targets/esp32c6/sram_guard.ld; do
    test -f "$src/$file" || echo "C6 RF build blocked: missing $file"
done
dir="$src/targets/esp32s3"
export TMPDIR="$PWD/build-host" CLANG_MODULE_CACHE_PATH="$PWD/.cache/clang"
cc -std=c11 -Wall -Wextra -Werror -I"$dir" "$dir/elrs_link.c" research/link_test.c -o build-host/link_test
./build-host/link_test
