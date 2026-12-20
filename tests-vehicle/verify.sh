#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -n "${G32_PREVIEW:-}" ]]; then mkdir -p "$G32_PREVIEW"; fi
for app in zf8hp brake_test; do
    python3 kit/tools/build.py "$app" --language ru --preview-only
    # Source harnesses use modern Node assertions and fs.rmSync for temporary files.
    # Run the built app separately with the target Node on PATH.
    "${HOST_NODE:-node}" "kit/tools/test_$app.js"
    node tests-vehicle/check.js "$app"
done
