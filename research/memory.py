"""Check the unmodified, pinned ESP-SDR SRAM reservations against IDF 5.4."""
import os
import re
from pathlib import Path

root = Path(__file__).resolve().parents[1]
pkg = Path(os.getenv("PLATFORMIO_PACKAGES_DIR", Path.home()/".platformio/packages"))
main = root/".cache/ChiplessLRS/esp-sdr-main/main/targets/esp32s3"
wide = int(re.search(r'f->wide = heap_caps_malloc\((\d+),', (main/"elrs_follow.h").read_text())[1])
for chip in ("esp32c6", "esp32c5"):
    soc = (pkg/f"framework-espidf/components/soc/{chip}/include/soc/soc.h").read_text()
    low, high = [int(re.search(r"#define SOC_DRAM_"+key+r"\s+(0x\w+)", soc)[1],16)
                 for key in ("LOW","HIGH")]
    header = (root/f".cache/esp-sdr/main/targets/{chip}/chip.h").read_text()
    start, end = map(lambda x:int(x,16), re.search(
        r"SOC_RESERVE_MEMORY_REGION\((0x\w+), (0x\w+),", header).groups())
    assert low < start < end < high
    spans = (start-low, high-end)
    print(chip, "unreserved spans", spans, "wide", wide, "fits", max(spans)>=wide)
