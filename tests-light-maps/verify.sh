#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
for app in ambient_config g32_maps; do
    python3 kit/tools/build.py "$app" --language ru --preview-only
done
if [[ -n "${G32_PREVIEW:-}" ]]; then mkdir -p "$G32_PREVIEW"; fi
node tests-light-maps/comfort.js
node tests-light-maps/maps.js
node tests-light-maps/cockpit.js
node tests-light-maps/rhmi.js
if [[ "${1:-}" = --full ]]; then
    for f in kit/tools/test_ambient_*.js; do node "$f"; done
fi
