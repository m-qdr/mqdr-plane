#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
chip=${1:-esp32c6}
case "$chip" in
 esp32c[356]) isa=riscv32; sdk="$PWD/.sdk/idf";;
 esp32|esp32s2|esp32s3) isa=xtensa; sdk="$HOME/.platformio/packages/framework-espidf";;
 *) echo "Unknown profile" >&2; exit 1;;
esac
export TMPDIR="$PWD/build-host" PYTHONDONTWRITEBYTECODE=1 IDF_COMPONENT_MANAGER=0 SOURCE_DATE_EPOCH=1798243200
mkdir -p build-host
if [ -d .tools/py ]; then
 export IDF_PATH="$sdk" IDF_TOOLS_PATH="$PWD/.tools" IDF_SKIP_CHECK_SUBMODULES=1
 export PATH="$PWD/.tools/$isa-esp-elf/bin:$HOME/.platformio/packages/toolchain-xtensa-esp-elf/bin:$PWD/.tools/py/cmake/data/bin:$PWD/.tools/py/bin:$PATH"
 export PYTHONPATH="$PWD/.tools/py:$PWD/.tools/esptool-5.7.0"
 py=python3.13
else
 : "${IDF_PATH:?Activate ESP-IDF first}"
 py=python
fi
mode=${2:-base}
build_root=${MQDR_BUILD_ROOT:-build-matrix}
case "$build_root" in build-*[!a-zA-Z0-9._-]*|*/*|*..*) echo "Invalid build root" >&2; exit 2;; build-*) ;; *) exit 2;; esac
out="$build_root/$chip"
adc=OFF
points=0,0,0,0
case "$mode" in
 base) ;;
 service|unified|telemetry)
    test "$chip" = esp32c6 || exit 2
    adc=ON
    out="build-c6-$mode"
    if [ -n "${MQDR_BUILD_ROOT:-}" ]; then out="$build_root/$chip-$mode"; fi
    if [ "$mode" = telemetry ]; then
        points=$(python3 bridge/calibration.py --mode telemetry --file private/c6-calibration.csv)
    fi ;;
 *) exit 2 ;;
esac
defaults="$PWD/bridge/defaults"
case "$chip" in esp32|esp32s2) ;; *) defaults="$defaults;$PWD/bridge/usb.defaults";; esac
if [ "$mode" = service ]; then defaults="$defaults;$PWD/bridge/service_wifi.defaults"; fi
cmake -DMQDR_ADC="$adc" -DMQDR_ADC_MODE="$mode" -DCAL_POINTS="$points" -S bridge -B "$out" -G Ninja -DIDF_TARGET="$chip" -DPYTHON="$(command -v "$py")" -DPYTHON_DEPS_CHECKED=1 -DSDKCONFIG="$PWD/$out/sdkconfig" -DSDKCONFIG_DEFAULTS="$defaults"
cmake --build "$out" -j 4
