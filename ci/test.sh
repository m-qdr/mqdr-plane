#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p build-host
export TMPDIR="$PWD/build-host" PYTHONDONTWRITEBYTECODE=1
python3 -B ci/board_c6.py
python3 -B ci/validate_c6.py --catalog
sh bridge/test.sh
python3 -B bridge/test_calibration.py
sh radio/models/check.sh
python3 -B ci/test_package.py
