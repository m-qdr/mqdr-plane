#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
export IDF_PATH="$PWD/.sdk/idf" IDF_TOOLS_PATH="$PWD/.tools"
export PATH="$PWD/.tools/riscv32-esp-elf/bin:$PWD/.tools/py/cmake/data/bin:$PWD/.tools/py/bin:$PATH"
export PYTHONPATH="$PWD/.tools/py:$PWD/.tools/esptool-5.7.0" PYTHONDONTWRITEBYTECODE=1
export IDF_SKIP_CHECK_SUBMODULES=1 IDF_COMPONENT_MANAGER=0 TMPDIR="$PWD/build-host"
mkdir -p build-host
python3.13 research/sdr/prepare.py
cmake -S build-sdr-src -B build-sdr -G Ninja -DIDF_TARGET=esp32c6 -DPYTHON="$(command -v python3.13)" -DPYTHON_DEPS_CHECKED=1 -DSDKCONFIG="$PWD/build-sdr/sdkconfig" -DSDKCONFIG_DEFAULTS="$PWD/build-sdr-src/sdkconfig.defaults.esp32c6"
cmake --build build-sdr -j 6
python3.13 -m esptool --chip esp32c6 image-info build-sdr/esp_sdr.bin
