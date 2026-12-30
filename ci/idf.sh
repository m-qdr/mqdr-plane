#!/usr/bin/env bash
set -eo pipefail
case "$1" in
  esp32c6|esp32c5|esp32c3) ref=25fe69f946311abdaf9ad56591f25fedbc20ac98 ;;
  esp32|esp32s2|esp32s3) ref=67c1de1eebe095d554d281952fde63c16ee2dca0 ;; # v5.4
  *) exit 2 ;;
esac
: "${RUNNER_TEMP:?GitHub runner required}"
export IDF_TOOLS_PATH="$RUNNER_TEMP/tools"
sdk="$RUNNER_TEMP/idf"
git init "$sdk"
git -C "$sdk" remote add origin https://github.com/espressif/esp-idf.git
git -C "$sdk" fetch --depth 1 origin "$ref"
git -C "$sdk" checkout --detach FETCH_HEAD
test "$(git -C "$sdk" rev-parse HEAD)" = "$ref"
git -C "$sdk" submodule update --init --recursive --depth 1 --jobs 4
"$sdk/install.sh" "$1"
source "$sdk/export.sh"
python3 -B ci/package.py --build "$1"
