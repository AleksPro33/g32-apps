#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -n "${G32_PREVIEW:-}" ]]; then mkdir -p "$G32_PREVIEW"; fi
for app in zf8hp brake_test; do
    python3 kit/tools/build.py "$app" --language ru --preview-only
    node "kit/tools/test_$app.js"
    node tests-vehicle/check.js "$app"
done
