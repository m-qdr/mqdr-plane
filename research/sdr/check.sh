#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
export TMPDIR="$PWD/build-host" CLANG_MODULE_CACHE_PATH="$PWD/.cache/clang"
python3.13 research/sdr/capture.py
cc -std=c11 -O2 -Ibuild-sdr-src/main research/sdr/noise.c build-sdr-src/main/lora_rx.c -lm -o build-host/noise
build-host/noise
grep -q '^CONFIG_ESPTOOLPY_FLASHSIZE_4MB=y' build-sdr/sdkconfig
for setting in ESP_WIFI_NVS_ENABLED ESP_PHY_CALIBRATION_AND_DATA_STORAGE ESP_SDR_UART_ENABLED; do
    grep -q "^# CONFIG_${setting} is not set" build-sdr/sdkconfig
done
.tools/riscv32-esp-elf/bin/riscv32-esp-elf-nm build-sdr/esp_sdr.elf > build-sdr/symbols.txt
grep ' T lora_rx_decode$' build-sdr/symbols.txt
if grep -E ' (nvs_flash_erase|burst_gpio_init|s3_fft2r_sc16_rnd)$' build-sdr/symbols.txt; then exit 1; fi
for image in build-sdr/esp_sdr.bin build-sdr/bootloader/bootloader.bin; do
    esptool --chip esp32c6 image-info "$image" > "$image.info"
    grep 'Chip ID: 13 (ESP32-C6)' "$image.info"
    grep 'Checksum: .* (valid)' "$image.info"
    grep 'Validation hash: .* (valid)' "$image.info"
done
