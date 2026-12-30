#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
export TMPDIR="$PWD/build-host" CLANG_MODULE_CACHE_PATH="$PWD/.cache/clang"
if [ -d .tools/py ]; then export PYTHONPATH="$PWD/.tools/py"; fi
src=.cache/etx/edgetx-2.12.6/radio/src/storage/yaml
mkdir -p build-host/etx
echo '#define TRACE_YAML(...) ((void)0)' > build-host/etx/debug.h
c++ -std=c++17 -Ibuild-host/etx -I"$src" radio/models/parser.cpp "$src/yaml_parser.cpp" -o build-host/etx/parser
if [ -d .tools/py ]; then py=python3.13; else py=python3; fi
"$py" -B radio/models/check.py
