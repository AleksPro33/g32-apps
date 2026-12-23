#!/bin/bash
# Offline G32 integration. IPC tests use temporary local sockets only.
set -euo pipefail
cd "$(dirname "$0")/.."
node tools/g32-suite.js
if [[ -n "${G32_PREVIEW:-}" ]]; then mkdir -p "$G32_PREVIEW"; fi
python3 kit/tools/build.py g32_lab --language ru --preview-only
for f in tests-lab/{catalog,driving,link-state,model,passive,receiver,recorder,gaps,suite,health-signals,health,health-diag,brakes,targets,battery,expanded,background,preview,button-light,outbox,sync-screen}.js; do
    echo "$f"
    node "$f"
done
node tests-lab/no-data.js "${G32_PREVIEW:-}"
for f in tools/iteriodev-comfort/test-*.js; do echo "$f"; node "$f"; done
bash tools/verify-g32.sh --ipc
bash tools/verify-g32-2.sh
bash tools/verify-g32-3.sh
node kit/tools/test_ambient_others.js
node tools/bimmervision-recorder/queue.test.js
node tools/bmrmodz-car-equipment/queue.test.js
node tools/bmrmodz-car-equipment/queue-integration.test.js
bash tests-recorder/verify.sh
bash tests-dpf/verify.sh
node tests-vehicle/first-frame.js
node tests-lab/queue.js
node tools/g32-suite.js
