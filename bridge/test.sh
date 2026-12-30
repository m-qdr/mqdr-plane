#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
export TMPDIR="$PWD/build-host" CLANG_MODULE_CACHE_PATH="$PWD/.cache/clang"
mkdir -p "$TMPDIR"
for chip in esp32c6 esp32c5 esp32c3 esp32s3 esp32 esp32s2; do
    pins=$(python3 bridge/profile.py "$chip")
    echo "$chip $pins"
    cc -std=c11 -Wall -Wextra -Werror "-DBRIDGE_MAP=$pins" -Ibridge/main bridge/test.c bridge/main/receiver.c -o build-host/crsf
    build-host/crsf
done
cc -std=c11 -Wall -Wextra -Werror -Ibridge/main bridge/test_battery.c bridge/main/battery.c -o build-host/battery
build-host/battery
cc -std=c11 -Wall -Wextra -Werror "-DBRIDGE_MAP=$(python3 bridge/profile.py esp32c6)" -Ibridge/main bridge/test_monitor.c -o build-host/monitor-fixture
build-host/monitor-fixture >/dev/null
echo 'PASS monitor packet bounds, failure at each packet, full and compact'
cc -std=c11 -Wall -Wextra -Werror -Ibridge/main bridge/test_profile.c bridge/main/battery.c -o build-host/test-profile
build-host/test-profile
cc -std=c11 -Wall -Wextra -Werror -Ibridge/main bridge/test_service_gate.c -o build-host/test-service-gate
build-host/test-service-gate
