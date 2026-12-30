#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
sh research/check.sh
export TMPDIR="$PWD/build-host" PYTHONDONTWRITEBYTECODE=1
pkg="${PLATFORMIO_PACKAGES_DIR:-$HOME/.platformio/packages}"
prefix="$pkg/toolchain-riscv32-esp/bin/riscv32-esp-elf"
rom="$pkg/framework-espidf/components/esp_rom/esp32c6/ld/esp32c6.rom.ld"
src=.cache/ChiplessLRS/esp-sdr-main/main/targets/esp32s3
out=build-c6-ram
mkdir -p "$out"
"$prefix-gcc" -Os -march=rv32imac -mabi=ilp32 -ffreestanding -nostdlib \
  -fno-builtin -msmall-data-limit=0 -ffunction-sections -fdata-sections \
  -Wl,--gc-sections,--no-relax,-Map="$out/probe.map" -T research/ram/c6.ld -T "$rom" \
  -I"$src" -Imain research/ram/start.S research/ram/probe.c main/gate.c \
  "$src/elrs_link.c" -lgcc -o "$out/probe.elf"
"$prefix-size" "$out/probe.elf"
esptool --chip esp32c6 elf2image --flash-size 4MB -o "$out/probe.bin" "$out/probe.elf"
esptool --chip esp32c6 image-info "$out/probe.bin"
