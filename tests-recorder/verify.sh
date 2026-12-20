#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
node tests-recorder/service.js
for file in bootstrap main tailscale-access; do
    node --check "tools/bimmervision-recorder/files/$file.js"
done
python3 tests-recorder/build.py "$(command -v node)"
