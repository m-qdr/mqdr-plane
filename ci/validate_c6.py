"""Local C6 checks, invoked from the repository root by validate_c6.sh."""
import ast
import json
import os
import re
import signal
import subprocess
import sys
import threading
import time
from contextlib import suppress
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from package import app, boot, check, image, part, partition_size, sha

web = Path("configurator")
base = Path("VERSION").read_text().strip()


def artifacts(root):
    table = None
    for mode in ("unified", "service"):
        directory = root / ("esp32c6-" + mode)
        data = (directory / app).read_bytes()
        loader = (directory / boot).read_bytes()
        layout = (directory / part).read_bytes()
        capacity = partition_size(layout)
        check(table is None or layout == table, "Main/Service partition mismatch")
        table = layout
        check(len(loader) <= 0x8000, f"{mode}: bootloader overflow")
        check(len(data) <= capacity == 0x100000, f"{mode}: invalid app size or partition")
        image(loader, "esp32c6")
        image(data, "esp32c6")
        # esp_app_desc.version starts 16 bytes into the first segment.
        version = data[48:80].split(b"\0")[0].decode()
        suffix = "-service-bench" if mode == "service" else "-bench"
        check(version == base + suffix, f"{mode}: {version}")
        print(mode, version, f"{len(data)}/{capacity} bytes", sha(data))
        if mode == "service":
            embedded(data)


def embedded(data):
    for path in [Path("bridge/main/service_wifi.html"), web / "bench.js",
                 web / "calibration.js", web / "limits.js", web / "protocol.js", web / "device_state.js"]:
        source = path.read_bytes()
        check(source and source + b"\0" in data, f"Service: missing or stale {path}")
        print("PASS embedded", path)


def catalog(release_only=False):
    manifest = json.loads((web / "firmware/local-catalog.json").read_text())
    check(manifest["schema"] == 1, "local catalog schema")
    if not release_only:
        config_version = (web / "VERSION").read_text().strip()
        check(f">Конфигуратор {config_version}</span>" in (web/"index.html").read_text(), "configurator footer version")
        sw = (web / "sw.js").read_text()
        files = ast.literal_eval(re.search(r"^const files = (\[.*?\])", sw, re.M | re.S)[1])
        check(not any(p.startswith("firmware/") for p in files), "public cache contains firmware")
        check("firmware_catalog.js" in files, "catalog script absent from PWA")
    check(f">Конфигуратор Service Wi-Fi {base}</span>" in Path("bridge/main/service_wifi.html").read_text(), "Service footer version")
    expected = set()
    for entry in manifest["images"]:
        version, kind, size, digest = (entry[key] for key in ("version","kind","size","sha256"))
        if release_only and version != base:
            continue
        check(re.fullmatch(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)", version) and kind in ("main","service"), "catalog entry")
        path = f"firmware/{version}/{kind}.bin"
        check(path not in expected, "duplicated catalog entry")
        data = (web / path).read_bytes()
        image(data, "esp32c6")
        if kind == "service" and version == base:
            embedded(data)
        suffix = "-service-bench" if kind == "service" else "-bench"
        check(data[48:80].split(b"\0")[0].decode() == version + suffix, f"descriptor: {path}")
        check(len(data) == size and sha(data) == digest, f"size or SHA-256: {path}")
        expected.add(path)
    disk = {str(p.relative_to(web)) for p in (web / "firmware").rglob("*.bin")
            if not p.name.startswith("._")}
    required = {f"firmware/{base}/{r}.bin" for r in ("main","service")}
    check(expected == required if release_only else (expected == disk and required <= expected), "local catalog mismatch")
    print(f"PASS local catalog: {len(expected)} sizes and SHA-256; public cache contains no firmware")


def run(*cmd):
    print("+", *cmd, flush=True)
    # Each fixture owns its disposable muted headless Chrome. Reap the entire
    # group even on a timeout, signal or early Node failure.
    child = subprocess.Popen(cmd, start_new_session=True)
    try:
        if child.wait(timeout=180):
            raise subprocess.CalledProcessError(child.returncode, cmd)
    finally:
        with suppress(ProcessLookupError):
            os.killpg(child.pid, signal.SIGTERM)
            time.sleep(0.5)
            child.poll()  # Reap the leader before checking for surviving children.
            os.killpg(child.pid, signal.SIGKILL)
        child.wait()


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args):
        super().__init__(*args, directory=str(web))

    def log_message(self, *args):
        pass


def browser(directory):
    os.environ.update(MQDR_TEST_BUILD=str(directory.resolve()),
                      MONITOR_FIXTURE=str(Path("build-host/monitor-fixture").resolve()))
    os.environ.pop("MQDR_SHOTS", None)
    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        os.environ["TEST_PORT"] = str(server.server_port)
        print("Serving configurator on", server.server_address)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            run("node", "tests/service_wifi.mjs")
            for args in [[], ["--onboarding-only"], ["--monitor-only"],
                         ["--status-only"], ["--bench-only"], ["--update-only"]]:
                run("node", "tests/configurator.mjs", *args)
            if Path("tests/diagnostics_report.mjs").is_file():
                fixture = Path("tests/configurator.mjs").read_text()
                check("--report-only" in fixture and "diagnostics_report.mjs" in fixture,
                      "diagnostics_report requires --report-only in configurator.mjs")
                run("node", "tests/configurator.mjs", "--report-only")
            else:
                print("SKIP absent tests/diagnostics_report.mjs")
        finally:
            server.shutdown()
            thread.join()


def main(root):
    artifacts(root)
    catalog()
    run("sh", "test.sh")
    run("sh", "bridge/test.sh")
    run("python3", "-B", "bridge/test_calibration.py")
    run("python3", "-B", "ci/test_package.py")
    run("python3", "-B", "ci/board_c6.py")
    run("python3", "-B", "tests/test_board_c6.py")
    suites = ["tests/bench_regressions.mjs", "tests/limits_regressions.mjs", "tests/protocol_regressions.mjs", "tests/device_state_regressions.mjs"]
    if Path("tests/device_model.mjs").is_file():
        suites.append("tests/device_model.mjs")
    else:
        print("SKIP absent tests/device_model.mjs")
    run("node", "--test", *suites)
    browser(root / "esp32c6-unified")
    print("PASS required C6 software checks")


if __name__ == "__main__":
    def interrupt(signum, frame):
        raise SystemExit(128 + signum)

    for sig in (signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, interrupt)
    try:
        if sys.argv[1:] == ["--catalog"]:
            catalog()
        else:
            main(Path(sys.argv[1]))
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        sys.exit(f"FAIL C6: {error}")
