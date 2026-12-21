#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
node --version
for suite in tools/bmrmodz-car-equipment/{test,cache.test,one-shot.test,health.test,retry.test}.js; do
    "${HOST_NODE:-node}" "$suite"
done
node tools/bmrmodz-notification/test.js
for suite in apps/dpf/{notification-preview,regen-message,dde-profiles,distance-record,translations}.test.js; do
    "${HOST_NODE:-node}" "$suite"
done
python3 kits/dzooky/tools/build.py dpf --preview-only
node tests-dpf/g32.js
node tests-dpf/g32.js --unknown
node tests-dpf/g32.js --parked
node tests-dpf/g32.js --b47
