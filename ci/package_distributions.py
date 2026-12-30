"""Independent release archives, preserving the existing verified source files."""
import ast
import hashlib
import json
import os
import re
import subprocess
import sys
import zipfile
from pathlib import Path

web = Path("configurator")
def sha(data):
    return hashlib.sha256(data).hexdigest()

def checksum(path):
    path.with_name(path.name + ".sha256").write_text(f"{sha(path.read_bytes())}  {path.name}\n")

def version(path):
    v = path.read_text().strip()
    if not re.fullmatch(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)", v):
        raise ValueError("invalid version")
    return v

def firmware(out):
    v = version(Path("VERSION"))
    if os.environ.get("RELEASE_TAG", "firmware-v" + v) != "firmware-v" + v:
        raise ValueError("firmware tag mismatch")
    from validate_c6 import catalog
    catalog(release_only=True)
    images = []
    for kind in ("main", "service"):
        p = web / "firmware" / v / (kind + ".bin")
        if p.is_symlink() or not p.is_file():
            raise ValueError("missing staged image")
        dest = out / f"MQDR_Plane-v{v}-esp32c6-{kind}.bin"
        data = p.read_bytes()
        dest.write_bytes(data)
        checksum(dest)
        images.append(dict(role=kind, file=dest.name, size=len(data), sha256=sha(data)))
    (out / "firmware-manifest.json").write_text(json.dumps(dict(schema=1, version=v,
        target="esp32c6", qualification="bench-software-verified", images=images,
        commit=subprocess.check_output(["git","rev-parse","HEAD"],text=True).strip()), indent=2)+"\n")

def configurator(out):
    v = version(web / "VERSION")
    if os.environ.get("RELEASE_TAG", "configurator-v" + v) != "configurator-v" + v:
        raise ValueError("configurator tag mismatch")
    files = ast.literal_eval(re.search(r"^const files = (\[.*?\])", (web/"sw.js").read_text(), re.M|re.S)[1])
    expected = {"index.html","style.css","bench.js","calibration.js","limits.js","protocol.js",
        "device_state.js","diagnostics_report.js","app.js","update.js","firmware_catalog.js",
        "vendor/esptool-0.8.0.js","app.webmanifest","192.png","512.png"}
    if set(files)-{"./"} != expected:
        raise ValueError("public shell allowlist mismatch")
    if f">Конфигуратор {v}</span>" not in (web/"index.html").read_text():
        raise ValueError("configurator footer version mismatch")
    paths = sorted(expected|{"sw.js","vendor/esptool-LICENSE.txt","VERSION"})
    target=out / f"MQDR_Plane-configurator-v{v}.zip"
    with zipfile.ZipFile(target,"w",compression=zipfile.ZIP_DEFLATED) as z:
        for name in paths:
            p=web/name
            if not p.is_file() or p.is_symlink() or ".." in p.parts:
                raise ValueError("missing or unsafe file")
            info=zipfile.ZipInfo(name,date_time=(2020,1,1,0,0,0))
            info.compress_type=zipfile.ZIP_DEFLATED
            z.writestr(info,p.read_bytes())
    checksum(target)
    with zipfile.ZipFile(target) as z:
        if z.testzip() or set(z.namelist())!=set(paths):
            raise ValueError("archive error")
    print("PASS configurator package",target)

if __name__=="__main__":
    mode=sys.argv[1]
    out=Path(sys.argv[2] if len(sys.argv)>2 else "build-release")
    out.mkdir(parents=True,exist_ok=True)
    {"firmware":firmware,"configurator":configurator}[mode](out)
