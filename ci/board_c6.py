"""Render or check the C6 documentation against the existing build inputs."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
DOC = ROOT / "docs/BOARD_C6.md"


def one(pattern, text):
    matches = re.findall(pattern, text, re.MULTILINE)
    if len(matches) != 1:
        raise ValueError(f"Expected one source match for {pattern}, got {len(matches)}")
    return matches[0]


def render(root=ROOT):
    def read(path):
        return (root / path).read_text(encoding="utf-8")

    board = json.loads(read("config/board_c6.json"))
    target = board["target"]
    if target != "esp32c6" or board["hardware_verified"] is not False:
        raise ValueError("Expected unverified C6 hardware")
    bridge = Path("bridge")
    main = bridge / "main"
    if board["profile"] != "bridge/profiles.json":
        raise ValueError("Expected the bridge profile")
    raw = json.loads(read(board["profile"]))[target]
    mapping = subprocess.check_output(
        [sys.executable, "-B", root / bridge / "profile.py", target], text=True
    ).strip()
    pins = {k: int(v) for k, v in (pair.split("=") for pair in mapping.split(","))}
    signals = board["signals"]
    if list(pins.values()) != raw or list(pins) != [k for k in signals if "source" not in signals[k]]:
        raise ValueError("Profile order differs from bridge/profile.py")

    builds = board["builds"]
    modes = one(r'^\s*([a-z|]+)\)\s+test "\$chip" = esp32c6', read(bridge / "build.sh"))
    cmake = read(main / "CMakeLists.txt")
    allowed = one(r'if\(NOT MQDR_ADC_MODE MATCHES "\^\(([a-z|]+)\)\$"\)', cmake)
    if set(builds) != {"base", *modes.split("|")} or set(modes.split("|")) != set(allowed.split("|")):
        raise ValueError("Build modes differ from build.sh or CMake")
    versions = re.findall(r'set\(PROJECT_VER "([^"]+)"\)', read(bridge / "CMakeLists.txt"))
    base = read("VERSION").strip()
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", base):
        raise ValueError("Invalid VERSION")
    service, other = (v.replace("${MQDR_VERSION}", base) for v in versions)
    if service != base + "-service-bench" or other != base + "-bench":
        raise ValueError("Unexpected PROJECT_VER")
    headers = [f"{name} (`{key}`)" for key, name in builds.items()]
    lines = [
        f'**{board["board"]}** · `{target}` · {board["receiver"]}',
        "",
        f"PROJECT_VER для Service — `{service}`, для остальных режимов — `{other}`.",
        "",
        "| Символ | GPIO | Назначение | " + " | ".join(headers) + " |",
        "|" + "---|" * (3 + len(builds)),
    ]
    outputs = [key for key, item in signals.items() if item.get("group") == "outputs"]
    if set(signals) != set(pins) | {"ADC_C6", "TX_C6", "SERVICE_LED_GPIO"}:
        raise ValueError("Incomplete C6 mapping")
    adc = read(main / "adc_c6.c")
    if int(one(r"ADC1_CHANNEL_1_GPIO_NUM\s*==\s*(\d+)", adc)) != int(one(r"ADC_C6\s*=\s*(\d+)", adc)):
        raise ValueError("ADC mapping differs from the GPIO assertion")
    for file in ("app.c", "profile.c"):
        order = one(r'const int pins\[\]\s*=\s*\{([^}]+)\}', read(main / file))
        if order.replace(" ", "").split(",") != outputs:
            raise ValueError(f"Output order differs from {file}")
    receiver = read(main / "receiver.c")
    for key, item in signals.items():
        role = item["role"]
        if "source" in item:
            source = read(main / item["source"])
            pattern = rf'\b{key}\s*=\s*(\d+)\s*[,}}]' if key != "SERVICE_LED_GPIO" else rf'^#define\s+{key}\s+(\d+)$'
            pins[key] = int(one(pattern, source))
        if key in outputs:
            index = outputs.index(key)
            channel = int(one(rf'r->us\[{index}\]=[^;]*?ch\[(\d+)\]', receiver)) + 1
            if channel != item["channel"]:
                raise ValueError(f"{key} differs from receiver.c")
            role += f" · CH{channel}"
            usage = board["outputs"]
        else:
            usage = item["modes"]
        if usage.keys() - builds.keys():
            raise ValueError(f"Unknown build for {key}")
        cells = [f"`{key}`", str(pins[key]), role] + [usage.get(mode, "—") for mode in builds]
        lines.append("| " + " | ".join(cells) + " |")
    if len(set(pins.values())) != len(pins):
        raise ValueError("Duplicate GPIO")
    return "\n".join(lines) + "\n"


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true", help="replace generated table")
    args = parser.parse_args()
    before, marker, current = DOC.read_text(encoding="utf-8").partition("<!-- board_c6 -->\n")
    if not marker:
        parser.error("Missing board_c6 marker")
    expected = render()
    if args.write:
        DOC.write_text(before + marker + expected, encoding="utf-8")
    elif expected != current:
        parser.error("Stale BOARD_C6.md. Run python3 ci/board_c6.py --write")


if __name__ == "__main__":
    main()
